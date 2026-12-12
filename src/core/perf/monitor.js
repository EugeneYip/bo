// Frame-time monitor: allocation-free ring buffers of frame deltas (rAF) and main-thread tick times.
// Feeds perf/adaptive.js (dynamic resolution) and window.__game.perf() for debugging.

const N = 600; // ~10 s at 60 fps

export class FrameMonitor {
  constructor() {
    this.dt = new Float32Array(N);
    this.cpuMs = new Float32Array(N);
    this.i = 0; // write index of dt
    this.n = 0; // filled
    this.ci = 0;
    this.cn = 0;
    this.scratch = new Float32Array(N);
    this.hitches = 0; // frames > 3x median and > 50 ms since start
    this.bigHitches = 0; // > 250 ms
    this.lastHitch = null; // { at, ms }
    this._med = 16.7;
  }

  frame(ms) {
    this.dt[this.i] = ms;
    this.i = (this.i + 1) % N;
    if (this.n < N) this.n++;
    // cheap running median estimate (for hitch counting without sorting every frame)
    this._med += (ms > this._med ? 0.05 : -0.05) * Math.min(this._med, 5);
    if (ms > 50 && ms > this._med * 3) {
      this.hitches++;
      if (ms > 250) this.bigHitches++;
      this.lastHitch = { at: performance.now(), ms: Math.round(ms) };
    }
  }

  cpu(ms) {
    this.cpuMs[this.ci] = ms;
    this.ci = (this.ci + 1) % N;
    if (this.cn < N) this.cn++;
  }

  /** Stats over the last `count` frames: { mean, p50, p90, p99, max, n } (trimmed mean drops the top 5%). */
  window(count = 120, src = 'dt') {
    const buf = src === 'cpu' ? this.cpuMs : this.dt;
    const filled = src === 'cpu' ? this.cn : this.n;
    const head = src === 'cpu' ? this.ci : this.i;
    const n = Math.min(count, filled);
    if (!n) return { n: 0, mean: 0, trimmed: 0, p50: 0, p90: 0, p99: 0, max: 0 };
    const s = this.scratch.subarray(0, n);
    for (let k = 0; k < n; k++) s[k] = buf[(head - 1 - k + N * 2) % N];
    s.sort();
    let sum = 0;
    for (let k = 0; k < n; k++) sum += s[k];
    const keep = Math.max(1, Math.floor(n * 0.95));
    let tsum = 0;
    for (let k = 0; k < keep; k++) tsum += s[k];
    const at = (p) => s[Math.min(n - 1, Math.floor(p * n))];
    return { n, mean: sum / n, trimmed: tsum / keep, p50: at(0.5), p90: at(0.9), p99: at(0.99), max: s[n - 1] };
  }

  /** Fraction of the last `count` samples above `ms` (no sort, no allocation). */
  over(count, src, ms) {
    const buf = src === 'cpu' ? this.cpuMs : this.dt;
    const filled = src === 'cpu' ? this.cn : this.n;
    const head = src === 'cpu' ? this.ci : this.i;
    const n = Math.min(count, filled);
    if (!n) return 0;
    let k = 0;
    for (let j = 0; j < n; j++) if (buf[(head - 1 - j + N * 2) % N] > ms) k++;
    return k / n;
  }

  reset() {
    this.n = 0;
    this.cn = 0;
  }
}
