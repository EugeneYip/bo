// Per-frame phase ring (no profiler): what every frame spent, by phase, so a single 100 ms freeze in
// a 10-minute drive can be attributed after the fact without a CPU profiler perturbing it.
//
// Off by default (zero cost). On with ?perfring, or engine.enableRing() (tools/perf_freeze.mjs).
// Each frame (one rAF callback that ticked) records a row:
//   t      callback start (performance.now() ms)      dt    rAF timestamp delta (the frame interval)
//   late   callback start - rAF timestamp (main thread busy elsewhere, or descheduled, before the frame)
//   tick   engine.tick ms                              steps fixed physics steps run this frame
//   physics  rapier world.step ms (all steps)          input  player + camera rig (control, follow)
//   traffic  vehicles, traffic, hazards, transit       peds   pedestrians
//   stream   world, buildings, landmarks, vegetation, props, water, street lights (streaming, LOD swaps)
//   env      sky, weather, post.update                 other  gameplay, audio, HUD, perf systems
//   shadow   shadow-map renders (inside render)        render renderFn minus shadow (scene + post)
//   heapMB   JS heap used after the frame (a drop between frames = a GC ran: the GC hint)
//   geo/tex/prog   renderer.info geometries / textures / programs added this frame (uploads, compiles)
//   calls, tris   draw calls and triangles (all passes: a spike is GPU work the frame interval cannot show
//                 when draw calls are stubbed, e.g. a far-shadow refresh)
// Frames over SLOW_MS (tick or interval) also keep their top per-system parts (name.phase -> ms).
// PerformanceObserver long tasks (>= 50 ms main-thread tasks, ours or not) are kept alongside.
//
//   engine.ring.drain()     rows since the last drain (tools poll this)
//   engine.ring.worst(10)   the 10 worst frames by interval, with phase breakdown (console.table-able)
//   engine.ring.mark(label) a labelled moment (teleport, vehicle enter): kept out of steady-state stats

export const RING_FIELDS = ['t', 'dt', 'late', 'tick', 'steps', 'physics', 'input', 'traffic', 'peds', 'stream', 'env', 'other', 'shadow', 'render', 'heapMB', 'geo', 'tex', 'prog', 'calls', 'tris'];
const F = RING_FIELDS.length;
const N = 8192; // rows (2-4 minutes); tools drain every few seconds, the console API reads what is left
const SLOW_MS = 40;
const GROUP = { physics: 5, input: 6, traffic: 7, peds: 8, stream: 9, env: 10, other: 11 };
const classify = (key) => {
  if (key === 'physics.step') return GROUP.physics;
  if (key === 'render') return -1;
  const sys = key.slice(0, key.lastIndexOf('.'));
  if (sys === 'player' || sys === 'cameraRig') return GROUP.input;
  if (/^(vehicles|vehicleHazards|vehicleRender|vehicleEffects|traffic|transit)$/.test(sys)) return GROUP.traffic;
  if (sys === 'peds') return GROUP.peds;
  if (/^(system@20|world|buildings|landmarks|vegetation|props|water|lights)$/.test(sys)) return GROUP.stream;
  if (/^(sky|weather|post)$/.test(sys)) return GROUP.env;
  return GROUP.other;
};

export class FrameRing {
  constructor(engine) {
    this.engine = engine;
    this.rows = new Float64Array(N * F);
    this.head = 0; // total rows written
    this.read = 0; // total rows drained
    this.parts = {}; // engine.profile: name.phase -> ms this frame
    this.keyGroup = new Map();
    this.slow = []; // { t, dt, tick, parts: [[key, ms]...] } (bounded)
    this.longtasks = []; // [start, duration] (bounded)
    this.marks = []; // [t, label]
    this.shadowMs = 0;
    this._prevTs = 0;
    this._prevHeap = 0;
    this._prevInfo = [0, 0, 0];
    engine.profile = this.parts;
    // shadow-map renders run inside renderer.render: timed separately from the scene and post passes
    const sm = engine.renderer.shadowMap;
    const smRender = sm.render;
    const ring = this;
    sm.render = function (...a) {
      const t0 = performance.now();
      try {
        return smRender.apply(this, a);
      } finally {
        ring.shadowMs += performance.now() - t0;
      }
    };
    try {
      this._lto = new PerformanceObserver((list) => {
        for (const e of list.getEntries()) {
          if (this.longtasks.length >= 4096) this.longtasks.splice(0, 1024);
          this.longtasks.push([e.startTime, e.duration]);
        }
      });
      this._lto.observe({ type: 'longtask', buffered: false });
    } catch {
      /* long tasks unsupported */
    }
  }

  /** Called by the engine after a ticked frame. ts: rAF timestamp, cb: callback start (performance.now()). */
  record(ts, cb) {
    const eng = this.engine;
    const r = this.rows;
    const o = (this.head % N) * F;
    for (let k = 0; k < F; k++) r[o + k] = 0;
    r[o] = cb;
    r[o + 1] = this._prevTs ? ts - this._prevTs : 0;
    this._prevTs = ts;
    r[o + 2] = cb - ts;
    r[o + 3] = eng.stats.cpuMs;
    r[o + 4] = eng.stats.steps;
    const parts = this.parts;
    let renderMs = 0;
    for (const key in parts) {
      const ms = parts[key];
      if (!ms) continue;
      let g = this.keyGroup.get(key);
      if (g === undefined) this.keyGroup.set(key, (g = classify(key)));
      if (g < 0) renderMs += ms;
      else r[o + g] += ms;
    }
    r[o + 12] = this.shadowMs;
    r[o + 13] = Math.max(0, renderMs - this.shadowMs);
    const mem = performance.memory;
    const heap = mem ? mem.usedJSHeapSize / 1048576 : 0;
    r[o + 14] = heap;
    const info = eng.renderer.info;
    const ng = info.memory.geometries, nt = info.memory.textures, np = info.programs ? info.programs.length : 0;
    r[o + 15] = ng - this._prevInfo[0];
    r[o + 16] = nt - this._prevInfo[1];
    r[o + 17] = np - this._prevInfo[2];
    this._prevInfo[0] = ng;
    this._prevInfo[1] = nt;
    this._prevInfo[2] = np;
    r[o + 18] = info.render.calls;
    r[o + 19] = info.render.triangles;
    if (r[o + 3] > SLOW_MS || r[o + 1] > SLOW_MS + 10) {
      const top = [];
      for (const key in parts) if (parts[key] > 0.5) top.push([key, Math.round(parts[key] * 10) / 10]);
      top.sort((a, b) => b[1] - a[1]);
      if (this.slow.length >= 2048) this.slow.splice(0, 512);
      this.slow.push({ t: cb, dt: r[o + 1], tick: r[o + 3], heapDelta: heap - this._prevHeap, parts: top.slice(0, 10) });
    }
    this._prevHeap = heap;
    for (const key in parts) parts[key] = 0;
    this.shadowMs = 0;
    this.head++;
  }

  mark(label) {
    if (this.marks.length >= 4096) this.marks.splice(0, 1024);
    this.marks.push([performance.now(), String(label)]);
  }

  _row(i) {
    const o = (i % N) * F;
    const row = {};
    for (let k = 0; k < F; k++) row[RING_FIELDS[k]] = Math.round(this.rows[o + k] * 100) / 100;
    return row;
  }

  /** Rows written since the last drain, as arrays in RING_FIELDS order (oldest first). */
  drain() {
    const from = Math.max(this.read, this.head - N);
    const dropped = from - this.read;
    const out = [];
    for (let i = from; i < this.head; i++) {
      const o = (i % N) * F;
      out.push(Array.from(this.rows.subarray(o, o + F), (v) => Math.round(v * 100) / 100));
    }
    this.read = this.head;
    return { fields: RING_FIELDS, rows: out, dropped, slow: this.slow.splice(0), longtasks: this.longtasks.splice(0), marks: this.marks.splice(0) };
  }

  /** The n worst frames still in the ring, by frame interval, with their phase breakdown. */
  worst(n = 10) {
    const from = Math.max(0, this.head - N);
    const idx = [];
    for (let i = from; i < this.head; i++) idx.push(i);
    idx.sort((a, b) => this.rows[(b % N) * F + 1] - this.rows[(a % N) * F + 1]);
    return idx.slice(0, n).map((i) => {
      const row = this._row(i);
      const s = this.slow.find((x) => Math.abs(x.t - row.t) < 0.01);
      if (s) row.parts = s.parts.map(([k, v]) => `${k} ${v}`).join(', ');
      return row;
    });
  }
}
