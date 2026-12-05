// Procedural sound bank: every sound in the game is synthesized here into Float32Arrays (no files).
// Pure JS DSP (deterministic noise, RBJ biquads, envelopes). Buffers are generated lazily on first
// use and cached, so startup cost is near zero.
import { mulberry32 } from '../core/rng.js';

export const SR = 44100;
const TAU = Math.PI * 2;

// ---- DSP helpers ---------------------------------------------------------------------------------
function biq(type, f, Q = 0.707, gainDb = 0) {
  const w = (TAU * Math.min(f, SR * 0.49)) / SR, c = Math.cos(w), s = Math.sin(w), al = s / (2 * Q);
  const A = Math.pow(10, gainDb / 40);
  let b0, b1, b2, a0, a1, a2;
  switch (type) {
    case 'lp': b0 = (1 - c) / 2; b1 = 1 - c; b2 = b0; a0 = 1 + al; a1 = -2 * c; a2 = 1 - al; break;
    case 'hp': b0 = (1 + c) / 2; b1 = -(1 + c); b2 = b0; a0 = 1 + al; a1 = -2 * c; a2 = 1 - al; break;
    case 'bp': b0 = al; b1 = 0; b2 = -al; a0 = 1 + al; a1 = -2 * c; a2 = 1 - al; break;
    case 'peak': b0 = 1 + al * A; b1 = -2 * c; b2 = 1 - al * A; a0 = 1 + al / A; a1 = -2 * c; a2 = 1 - al / A; break;
    default: throw new Error(type);
  }
  return { b0: b0 / a0, b1: b1 / a0, b2: b2 / a0, a1: a1 / a0, a2: a2 / a0, x1: 0, x2: 0, y1: 0, y2: 0 };
}
function run(f, x) {
  const y = f.b0 * x + f.b1 * f.x1 + f.b2 * f.x2 - f.a1 * f.y1 - f.a2 * f.y2;
  f.x2 = f.x1; f.x1 = x; f.y2 = f.y1; f.y1 = y;
  return y;
}
function filt(buf, type, f, Q, g) {
  const b = biq(type, f, Q, g);
  for (let i = 0; i < buf.length; i++) buf[i] = run(b, buf[i]);
  return buf;
}
const len = (sec) => Math.max(1, Math.round(sec * SR));
function white(n, seed) {
  const r = mulberry32(seed), out = new Float32Array(n);
  for (let i = 0; i < n; i++) out[i] = r() * 2 - 1;
  return out;
}
function brown(n, seed) {
  const r = mulberry32(seed), out = new Float32Array(n);
  let v = 0;
  for (let i = 0; i < n; i++) {
    v = (v + (r() * 2 - 1) * 0.02) * 0.998;
    out[i] = v * 3.5;
  }
  return out;
}
function pink(n, seed) {
  const r = mulberry32(seed), out = new Float32Array(n);
  let b0 = 0, b1 = 0, b2 = 0, b3 = 0, b4 = 0, b5 = 0, b6 = 0;
  for (let i = 0; i < n; i++) {
    const w = r() * 2 - 1;
    b0 = 0.99886 * b0 + w * 0.0555179; b1 = 0.99332 * b1 + w * 0.0750759; b2 = 0.969 * b2 + w * 0.153852;
    b3 = 0.8665 * b3 + w * 0.3104856; b4 = 0.55 * b4 + w * 0.5329522; b5 = -0.7616 * b5 - w * 0.016898;
    out[i] = (b0 + b1 + b2 + b3 + b4 + b5 + b6 + w * 0.5362) * 0.11;
    b6 = w * 0.115926;
  }
  return out;
}
function normalize(buf, peak = 0.9) {
  let m = 0;
  for (let i = 0; i < buf.length; i++) m = Math.max(m, Math.abs(buf[i]));
  if (m > 0) {
    const k = peak / m;
    for (let i = 0; i < buf.length; i++) buf[i] *= k;
  }
  return buf;
}
/** Add a damped sine (mode) into buf at sample offset. */
function mode(buf, at, f, amp, decay, opts = {}) {
  const n = Math.min(buf.length - at, len(decay * 6));
  const glide = opts.glide || 0, attack = len(opts.attack || 0.001);
  let ph = opts.phase || 0;
  if (!glide) {
    // recursive oscillator: no sin/exp per sample
    const w = (TAU * f) / SR, c = Math.cos(w), s = Math.sin(w), k = Math.exp(-1 / (decay * SR));
    let re = Math.cos(ph), im = Math.sin(ph), e = amp;
    for (let i = 0; i < n; i++) {
      buf[at + i] += im * e * (i < attack ? i / attack : 1);
      const nr = re * c - im * s;
      im = re * s + im * c;
      re = nr;
      e *= k;
    }
    return;
  }
  for (let i = 0; i < n; i++) {
    const t = i / SR;
    const ff = f * (1 + glide * Math.exp(-t * (opts.glideRate || 30)));
    ph += (TAU * ff) / SR;
    const env = Math.exp(-t / decay) * (i < attack ? i / attack : 1);
    buf[at + i] += Math.sin(ph) * amp * env;
  }
}
/** Add a filtered noise burst. */
function burst(buf, at, dur, amp, seed, type, f, Q = 1, attack = 0.002, curve = 1) {
  const n = Math.min(buf.length - at, len(dur));
  if (n <= 0) return;
  const nz = white(n, seed);
  filt(nz, type, f, Q);
  const a = len(attack);
  for (let i = 0; i < n; i++) {
    const t = i / n;
    const env = (i < a ? i / a : 1) * Math.pow(1 - t, curve * 3);
    buf[at + i] += nz[i] * amp * env;
  }
}
/** Make a buffer loop seamlessly by crossfading its tail into its head. */
function loopify(buf, fadeSec = 0.5) {
  const f = len(fadeSec), n = buf.length - f;
  const out = new Float32Array(n);
  out.set(buf.subarray(0, n));
  for (let i = 0; i < f; i++) {
    const k = i / f;
    out[i] = buf[i] * Math.sqrt(k) + buf[n + i] * Math.sqrt(1 - k);
  }
  return out;
}
function tone(buf, at, dur, f, amp, shape = 'sine', env = { a: 0.005, d: dur }) {
  const n = Math.min(buf.length - at, len(dur));
  let ph = 0;
  for (let i = 0; i < n; i++) {
    const t = i / SR;
    ph += f / SR;
    const p = ph % 1;
    let s = shape === 'square' ? (p < 0.5 ? 1 : -1) : shape === 'saw' ? 2 * p - 1 : shape === 'tri' ? 1 - 4 * Math.abs(p - 0.5) : Math.sin(TAU * p);
    const e = (t < env.a ? t / env.a : 1) * Math.exp(-(t - env.a) / (env.d || dur)) ;
    buf[at + i] += s * amp * e;
  }
}
/** Bell tone (inharmonic partials) — used for chimes, the shop door, the church bells. */
function bell(buf, at, f, amp, decay = 1.5, bright = 1) {
  const parts = [[0.5, 0.35, 2.2], [1, 0.6, 1.4], [1.19, 0.32, 1.0], [1.5, 0.22, 0.7], [2, 0.5, 0.9], [2.51, 0.18 * bright, 0.45], [3.01, 0.14 * bright, 0.35], [4.07, 0.08 * bright, 0.2]];
  for (const [r, a, d] of parts) mode(buf, at, f * r, amp * a, decay * d, { phase: r });
  burst(buf, at, 0.02, amp * 0.25 * bright, (f * 13) | 0, 'bp', Math.min(9000, f * 6), 1.2);
}

// ---- sound definitions ------------------------------------------------------------------------------
const FOOT = {
  brick: { f: 1500, q: 1.1, thump: 95, dec: 0.045, amp: 0.8, toe: 0.6, grit: 0.15 },
  stone: { f: 2300, q: 1.3, thump: 105, dec: 0.04, amp: 0.8, toe: 0.55, grit: 0.08 },
  asphalt: { f: 1100, q: 0.9, thump: 85, dec: 0.05, amp: 0.7, toe: 0.5, grit: 0.25 },
  cobble: { f: 2800, q: 1.6, thump: 110, dec: 0.035, amp: 0.9, toe: 0.9, grit: 0.3, clack: true },
  wood: { f: 900, q: 0.8, thump: 140, dec: 0.06, amp: 0.8, toe: 0.4, grit: 0.05, body: [180, 310, 520] },
  metal: { f: 3000, q: 2, thump: 120, dec: 0.03, amp: 0.6, toe: 0.4, grit: 0, ring: [820, 1260, 2130] },
};

function footstep(surface, v) {
  const seed = 1000 + v * 97 + surface.length * 13;
  const r = mulberry32(seed);
  const b = new Float32Array(len(0.32));
  if (surface === 'grass' || surface === 'snow') {
    burst(b, 0, 0.16, 0.5, seed, 'bp', 1800 + r() * 900, 0.6, 0.02, 0.6);
    for (let g = 0; g < 18; g++) burst(b, len(0.01 + r() * 0.1), 0.004, 0.25, seed + g, 'hp', 3000, 0.7);
    mode(b, 0, 70, 0.25, 0.03);
    return normalize(filt(b, 'lp', surface === 'snow' ? 2600 : 5200, 0.7), 0.5);
  }
  if (surface === 'gravel') {
    mode(b, 0, 80, 0.3, 0.03);
    for (let g = 0; g < 70; g++) burst(b, len(r() * 0.13), 0.002 + r() * 0.003, 0.4 + r() * 0.4, seed + g, 'bp', 2000 + r() * 3500, 1.4);
    return normalize(b, 0.6);
  }
  if (surface === 'water') {
    burst(b, 0, 0.18, 0.7, seed, 'bp', 1200 + r() * 600, 0.7, 0.01, 0.5);
    for (let g = 0; g < 6; g++) mode(b, len(0.02 + r() * 0.12), 500 + r() * 600, 0.15, 0.02, { glide: -0.5, glideRate: 60 });
    return normalize(b, 0.55);
  }
  const s = FOOT[surface] || FOOT.brick;
  const heel = 0;
  burst(b, heel, s.dec * 2.2, s.amp, seed, 'bp', s.f * (0.85 + r() * 0.3), s.q, 0.0015, 1.2);
  mode(b, heel, s.thump * (0.9 + r() * 0.2), 0.55, 0.035);
  const toe = len(0.03 + r() * 0.03);
  burst(b, toe, s.dec * 1.5, s.amp * s.toe, seed + 7, 'bp', s.f * 1.3, s.q, 0.001, 1.4);
  if (s.clack) burst(b, toe + len(0.006), 0.015, 0.5, seed + 9, 'bp', 4200, 3);
  if (s.grit) burst(b, len(0.04), 0.12, s.grit, seed + 3, 'hp', 2500, 0.7, 0.01, 0.8);
  if (s.body) for (const f of s.body) mode(b, heel, f * (0.95 + r() * 0.1), 0.18, 0.08);
  if (s.ring) for (const f of s.ring) mode(b, heel, f, 0.12, 0.22);
  return normalize(b, 0.6);
}

function chirp(v) {
  const r = mulberry32(500 + v);
  const b = new Float32Array(len(0.9));
  const notes = 2 + Math.floor(r() * 4);
  const base = 2400 + r() * 2200;
  let at = 0;
  for (let k = 0; k < notes; k++) {
    const d = 0.04 + r() * 0.07;
    const n = len(d);
    let ph = 0;
    const up = r() < 0.5;
    for (let i = 0; i < n && at + i < b.length; i++) {
      const t = i / n;
      const f = base * (up ? 0.8 + t * 0.5 : 1.25 - t * 0.45) + Math.sin(t * 60) * 120 * v;
      ph += (TAU * f) / SR;
      b[at + i] += Math.sin(ph) * Math.sin(Math.PI * t) * 0.5;
    }
    at += n + len(0.02 + r() * 0.08);
  }
  return normalize(b, 0.5);
}

function gull(v) {
  const r = mulberry32(900 + v);
  const b = new Float32Array(len(1.4));
  const calls = v === 2 ? 4 : v === 1 ? 1 : 2;
  let at = 0;
  for (let c = 0; c < calls; c++) {
    const d = v === 2 ? 0.16 : 0.42 + r() * 0.2;
    const n = len(d);
    let ph = 0;
    const f0 = 1050 + r() * 250;
    for (let i = 0; i < n && at + i < b.length; i++) {
      const t = i / n;
      const f = f0 * (t < 0.3 ? 1 + t * 1.4 : 1.42 - (t - 0.3) * 0.8) * (1 + Math.sin(i / SR * TAU * 28) * 0.03);
      ph += (TAU * f) / SR;
      let s = 0;
      for (let h = 1; h <= 6; h++) s += Math.sin(ph * h) * (h === 2 || h === 3 ? 0.5 : 0.25) / h;
      const env = Math.pow(Math.sin(Math.PI * Math.min(1, t * 1.1)), 0.7);
      b[at + i] += s * env;
    }
    at += n + len(0.07 + r() * 0.05);
  }
  filt(b, 'bp', 1900, 0.8);
  return normalize(b, 0.55);
}

function horn(kind, sec = 1.0) {
  const b = new Float32Array(len(sec));
  const freqs = { car: [415, 523], taxi: [466, 587], truck: [185, 233, 277], scooter: [620], sports: [392, 494] }[kind] || [415, 523];
  for (const f of freqs) tone(b, 0, sec, f, 0.35, 'square', { a: 0.01, d: 50 });
  filt(b, 'lp', kind === 'truck' ? 1400 : 2600, 0.9);
  filt(b, 'peak', kind === 'truck' ? 500 : 1500, 1.5, 6);
  return normalize(b, 0.7);
}

function quack() {
  const b = new Float32Array(len(0.42));
  const lobes = [[0, 0.07, 1], [0.1, 0.22, 0.85]];
  for (const [st, d, a] of lobes) {
    const at = len(st), n = len(d);
    let ph = 0;
    for (let i = 0; i < n; i++) {
      const t = i / n;
      ph += (420 - t * 140) / SR;
      const p = ph % 1;
      b[at + i] += (2 * p - 1) * a * Math.sin(Math.PI * Math.min(1, t * 1.3)) * (0.7 + 0.3 * Math.sin(i / 90));
    }
  }
  const x = b.slice();
  filt(b, 'bp', 1100, 2.2);
  filt(x, 'bp', 2600, 3);
  for (let i = 0; i < b.length; i++) b[i] = b[i] + x[i] * 0.6;
  return normalize(b, 0.8);
}

function collision(level) {
  const d = [0.35, 0.7, 1.3][level];
  const b = new Float32Array(len(d));
  mode(b, 0, 70 + level * 5, 0.9, 0.08 + level * 0.04, { glide: 0.8, glideRate: 25 });
  burst(b, 0, 0.12 + level * 0.05, 0.7, 31 + level, 'lp', 900, 0.8, 0.001, 1);
  if (level >= 1) {
    const r = mulberry32(77 + level);
    for (let g = 0; g < 26 * level; g++) burst(b, len(r() * (0.22 * level)), 0.01 + r() * 0.03, 0.35 + r() * 0.3, 90 + g, 'bp', 900 + r() * 2200, 2.2);
    for (const f of [430, 690, 1150]) mode(b, len(0.01), f * (0.9 + r() * 0.2), 0.12, 0.18);
  }
  if (level >= 2) {
    const r = mulberry32(5);
    for (let g = 0; g < 45; g++) mode(b, len(0.04 + r() * 0.6), 2800 + r() * 4500, 0.05 + r() * 0.06, 0.03 + r() * 0.06);
  }
  return normalize(b, 0.85);
}

function splash() {
  const b = new Float32Array(len(1.8));
  mode(b, 0, 55, 0.8, 0.18, { glide: 0.6 });
  const n = b.length;
  const nz = white(n, 404);
  const lp = biq('lp', 3000, 0.6);
  for (let i = 0; i < n; i++) {
    const t = i / SR;
    lp.b0 = lp.b0; // keep
    const env = (t < 0.03 ? t / 0.03 : 1) * Math.exp(-t * 2.2);
    b[i] += run(lp, nz[i]) * env * 0.9;
  }
  const r = mulberry32(8);
  for (let g = 0; g < 60; g++) mode(b, len(0.15 + r() * 1.4), 900 + r() * 2600, 0.04 + r() * 0.05, 0.015, { glide: 0.4, glideRate: 80 });
  return normalize(b, 0.85);
}

function train() {
  const d = 3.6, b = brown(len(d), 61);
  filt(b, 'lp', 260, 0.8);
  for (let k = 0; k < 8; k++) {
    const at = len(0.2 + k * 0.42);
    mode(b, at, 90, 0.5, 0.05);
    mode(b, at + len(0.12), 80, 0.45, 0.05);
    burst(b, at, 0.03, 0.25, 70 + k, 'bp', 2400, 2);
  }
  const n = b.length;
  let ph = 0;
  for (let i = 0; i < n; i++) {
    const t = i / SR;
    const sq = Math.max(0, Math.sin(Math.PI * Math.min(1, Math.max(0, (t - 1.2) / 1.4)))) * 0.12;
    ph += (2300 + Math.sin(t * 9) * 140) / SR;
    b[i] += Math.sin(TAU * ph) * sq;
    b[i] *= Math.min(1, t * 2) * Math.min(1, (d - t) * 1.5);
  }
  tone(b, len(2.75), 0.5, 659, 0.18, 'sine', { a: 0.005, d: 0.35 });
  tone(b, len(3.05), 0.5, 523, 0.18, 'sine', { a: 0.005, d: 0.4 });
  return normalize(b, 0.8);
}

function skidLoop() {
  const b = white(len(1.5), 222);
  filt(b, 'bp', 1700, 3.5);
  const n = b.length;
  let ph = 0;
  const r = mulberry32(3);
  let fm = 0;
  for (let i = 0; i < n; i++) {
    if (i % 400 === 0) fm = (r() - 0.5) * 120;
    ph += (950 + fm + Math.sin(i / 700) * 40) / SR;
    b[i] = b[i] * 1.6 + (1 - 4 * Math.abs((ph % 1) - 0.5)) * 0.35;
  }
  filt(b, 'lp', 4200, 0.7);
  return normalize(loopify(b, 0.3), 0.7);
}

function ambLoop(kind) {
  const D = 9;
  let b;
  switch (kind) {
    case 'traffic': {
      b = brown(len(D), 1);
      filt(b, 'lp', 420, 0.7);
      const swell = pink(len(D), 2);
      filt(swell, 'bp', 700, 0.6);
      const r = mulberry32(3);
      const cars = Array.from({ length: 7 }, () => ({ t: r() * D, w: 1.2 + r() * 2.5, a: 0.4 + r() * 0.6 }));
      let g = 0.25;
      for (let i = 0; i < b.length; i++) {
        const t = i / SR;
        if ((i & 63) === 0) {
          g = 0.25;
          for (const c of cars) g += c.a * Math.exp(-(((t - c.t) / c.w) ** 2) * 2);
        }
        b[i] = b[i] * 0.8 + swell[i] * g * 0.6;
      }
      break;
    }
    case 'wind': {
      b = pink(len(D), 11);
      const bp = biq('bp', 500, 0.9);
      for (let i = 0; i < b.length; i++) {
        const t = i / SR;
        if (i % 64 === 0) {
          const f = 380 + 260 * Math.sin(t * 0.7) + 140 * Math.sin(t * 1.9);
          const nb = biq('bp', f, 0.9);
          bp.b0 = nb.b0; bp.b1 = nb.b1; bp.b2 = nb.b2; bp.a1 = nb.a1; bp.a2 = nb.a2;
        }
        b[i] = run(bp, b[i]) * (0.55 + 0.45 * Math.sin(t * 0.9) * Math.sin(t * 0.37));
      }
      break;
    }
    case 'water': {
      b = brown(len(D), 21);
      filt(b, 'lp', 300, 0.7);
      for (let i = 0; i < b.length; i++) b[i] *= 0.3;
      const r = mulberry32(22);
      for (let t = 0.1; t < D - 0.8; t += 0.45 + r() * 0.9) {
        burst(b, len(t), 0.5 + r() * 0.3, 0.5 + r() * 0.4, (t * 1000) | 0, 'lp', 700 + r() * 700, 0.8, 0.08, 0.6);
        for (let k = 0; k < 4; k++) mode(b, len(t + 0.05 + r() * 0.3), 300 + r() * 500, 0.03, 0.02, { glide: 0.3 });
      }
      break;
    }
    case 'crowd': {
      b = new Float32Array(len(D));
      const r = mulberry32(31);
      for (let v = 0; v < 10; v++) {
        const nz = white(b.length, 40 + v);
        filt(nz, 'bp', 450 + r() * 1100, 2.5);
        const rate = 3 + r() * 3.5, ph0 = r() * 10, gap = r();
        const amp = 0.4 + r() * 0.6;
        let g = 0;
        for (let i = 0; i < b.length; i++) {
          if ((i & 63) === 0) {
            const t = i / SR;
            const syl = Math.max(0, Math.sin(TAU * rate * t + ph0)) ** 2;
            const phrase = Math.sin(TAU * 0.13 * t + v + gap * 6) > -0.3 ? 1 : 0.1;
            g = syl * phrase * amp;
          }
          b[i] += nz[i] * g;
        }
      }
      filt(b, 'lp', 2600, 0.7);
      break;
    }
    case 'leaves': {
      b = white(len(D), 51);
      filt(b, 'hp', 1600, 0.6);
      filt(b, 'lp', 7000, 0.6);
      for (let i = 0; i < b.length; i++) {
        const t = i / SR;
        b[i] *= 0.2 + 0.8 * Math.max(0, Math.sin(t * 0.8) * Math.sin(t * 2.3 + 1)) ** 2;
      }
      break;
    }
    case 'crickets': {
      b = new Float32Array(len(D));
      const r = mulberry32(61);
      for (let c = 0; c < 5; c++) {
        const f = 4200 + r() * 900, per = 0.55 + r() * 0.4, amp = 0.2 + r() * 0.4;
        for (let t = r() * per; t < D - 0.2; t += per) for (let p = 0; p < 3; p++) mode(b, len(t + p * 0.028), f, amp, 0.006, { attack: 0.002 });
      }
      break;
    }
    case 'rain': {
      b = white(len(D), 71);
      filt(b, 'hp', 600, 0.6);
      filt(b, 'lp', 6000, 0.6);
      for (let i = 0; i < b.length; i++) b[i] *= 0.4;
      const r = mulberry32(72);
      for (let k = 0; k < 900; k++) burst(b, len(r() * (D - 0.05)), 0.004, 0.3 + r() * 0.5, 100 + k, 'bp', 2500 + r() * 4000, 2);
      break;
    }
    case 'cafe': {
      // sidewalk cafe: close, brighter conversation than the street crowd + cups and cutlery
      b = new Float32Array(len(D));
      const r = mulberry32(81);
      for (let v = 0; v < 7; v++) {
        const nz = white(b.length, 90 + v);
        filt(nz, 'bp', 600 + r() * 1400, 3.2);
        const rate = 3.5 + r() * 3, ph0 = r() * 10, amp = 0.35 + r() * 0.5;
        let g = 0;
        for (let i = 0; i < b.length; i++) {
          if ((i & 63) === 0) {
            const t = i / SR;
            const syl = Math.max(0, Math.sin(TAU * rate * t + ph0)) ** 2;
            g = syl * (Math.sin(TAU * 0.17 * t + v * 1.7) > -0.2 ? 1 : 0.05) * amp;
          }
          b[i] += nz[i] * g;
        }
      }
      filt(b, 'lp', 3200, 0.7);
      for (let t = 0.2; t < D - 0.5; t += 0.25 + r() * 0.9) {
        const f = 2200 + r() * 2600, a = 0.12 + r() * 0.18;
        mode(b, len(t), f, a, 0.05 + r() * 0.06);
        mode(b, len(t), f * 1.47, a * 0.6, 0.03);
        if (r() < 0.3) mode(b, len(t + 0.06), f * 1.1, a * 0.5, 0.04);
      }
      for (const t0 of [2.1, 6.4]) for (let k = 0; k < 5; k++) burst(b, len(t0 + k * 0.13), 0.09, 0.3, (300 + k + t0 * 10) | 0, 'bp', 900 + k * 40, 4, 0.01, 0.8);
      break;
    }
    case 'stadium': {
      // a ballpark heard from outside: a broad murmuring roar that swells, with distant applause
      b = pink(len(D), 101);
      filt(b, 'bp', 600, 0.8);
      const sw = pink(len(D), 102);
      filt(sw, 'bp', 1150, 1.3);
      for (let i = 0; i < b.length; i++) {
        const t = i / SR;
        b[i] = b[i] * (0.65 + 0.35 * Math.sin((TAU * t * 2) / D + 1)) + sw[i] * 0.4 * (0.5 + 0.5 * Math.sin((TAU * t * 3) / D));
      }
      const r = mulberry32(103);
      for (let k = 0; k < 260; k++) {
        const t = 3.6 + r() * 2.2;
        burst(b, len(t), 0.012, 0.25 * Math.sin(Math.PI * ((t - 3.6) / 2.2)), 500 + k, 'bp', 1300 + r() * 1400, 1.4);
      }
      filt(b, 'lp', 1700, 0.7);
      break;
    }
    case 'roofrain': {
      // rain on roofs, awnings and car tops: low drumming patter + gutter drips
      b = brown(len(D), 111);
      filt(b, 'lp', 900, 0.7);
      for (let i = 0; i < b.length; i++) b[i] *= 0.5;
      const r = mulberry32(112);
      for (let k = 0; k < 700; k++) burst(b, len(r() * (D - 0.05)), 0.006, 0.25 + r() * 0.4, 200 + k, 'bp', 900 + r() * 1800, 1.5);
      for (let t = 0.1; t < D - 0.3; t += 0.18 + r() * 0.5) mode(b, len(t), 1400 + r() * 2200, 0.16 + r() * 0.2, 0.025, { glide: 0.4, glideRate: 60 });
      break;
    }
    default:
      b = new Float32Array(len(1));
  }
  return normalize(loopify(b, 0.8), 0.7);
}

// Engine cycle: one 4-stroke cycle (2 revolutions) at REF_RPM with `cyl` exhaust pulses.
export const REF_RPM = 3000;
export function engineCycle(cyl, irregular = 0.15, seed = 1, pulse = { f1: 160, f2: 420, decay: 0.006 }, firing = null) {
  const cycleSec = (2 * 60) / REF_RPM; // 0.04 s
  const reps = 8; // several cycles with variation so the loop doesn't buzz
  const n = len(cycleSec * reps);
  const b = new Float32Array(n);
  const r = mulberry32(seed);
  const amps = Array.from({ length: cyl }, () => 0.75 + r() * 0.25 * (1 + irregular * 3));
  for (let k = 0; k < reps; k++) {
    for (let c = 0; c < cyl; c++) {
      const frac = firing ? firing[c] : c / cyl;
      const jitter = (r() - 0.5) * irregular * 0.12 / cyl;
      const at = Math.round(((k + frac + jitter) * cycleSec) * SR) % n;
      const a = amps[c] * (1 - irregular * 0.3 * r());
      const m = len(pulse.decay * 5);
      for (let i = 0; i < m; i++) {
        const t = i / SR;
        const e = Math.exp(-t / pulse.decay);
        const v = (Math.sin(TAU * pulse.f1 * t) + 0.55 * Math.sin(TAU * pulse.f2 * t + 1) + 0.3 * (r() * 2 - 1)) * e * a;
        b[(at + i) % n] += v;
      }
    }
  }
  filt(b, 'hp', 25, 0.7);
  return normalize(b, 0.8);
}

const ONE_SHOTS = {
  click: () => { const b = new Float32Array(len(0.05)); burst(b, 0, 0.012, 0.8, 1, 'bp', 3200, 1.5); mode(b, 0, 900, 0.3, 0.01); return normalize(b, 0.5); },
  hover: () => { const b = new Float32Array(len(0.03)); burst(b, 0, 0.008, 0.6, 2, 'bp', 6000, 2); return normalize(b, 0.25); },
  back: () => { const b = new Float32Array(len(0.07)); burst(b, 0, 0.015, 0.8, 3, 'bp', 1800, 1.5); mode(b, 0, 500, 0.3, 0.015); return normalize(b, 0.45); },
  deny: () => { const b = new Float32Array(len(0.22)); tone(b, 0, 0.09, 150, 0.4, 'square', { a: 0.002, d: 0.08 }); tone(b, len(0.11), 0.1, 120, 0.4, 'square', { a: 0.002, d: 0.08 }); return normalize(filt(b, 'lp', 1500), 0.45); },
  blip: () => { const b = new Float32Array(len(0.12)); tone(b, 0, 0.12, 880, 0.3, 'sine', { a: 0.003, d: 0.04 }); tone(b, len(0.05), 0.07, 1320, 0.25, 'sine', { a: 0.003, d: 0.03 }); return normalize(b, 0.35); },
  tick: () => { const b = new Float32Array(len(0.06)); mode(b, 0, 1900, 0.6, 0.012); burst(b, 0, 0.006, 0.4, 4, 'hp', 3000); return normalize(b, 0.45); },
  beep: () => { const b = new Float32Array(len(0.25)); tone(b, 0, 0.18, 880, 0.5, 'sine', { a: 0.003, d: 0.2 }); tone(b, 0, 0.18, 1760, 0.12, 'sine', { a: 0.003, d: 0.1 }); return normalize(b, 0.6); },
  go: () => { const b = new Float32Array(len(0.6)); tone(b, 0, 0.55, 1760, 0.5, 'sine', { a: 0.003, d: 0.35 }); tone(b, 0, 0.55, 2640, 0.15, 'sine', { a: 0.003, d: 0.2 }); return normalize(b, 0.65); },
  objective: () => { const b = new Float32Array(len(0.7)); bell(b, 0, 880, 0.4, 0.5, 0.4); bell(b, len(0.11), 1318, 0.4, 0.6, 0.4); return normalize(b, 0.45); },
  checkpoint: () => { const b = new Float32Array(len(0.6)); bell(b, 0, 1320, 0.6, 0.4, 0.6); tone(b, 0, 0.3, 660, 0.2, 'tri', { a: 0.003, d: 0.12 }); return normalize(b, 0.6); },
  medallion: () => { const b = new Float32Array(len(1.4)); [1047, 1319, 1568, 2093].forEach((f, i) => bell(b, len(i * 0.07), f, 0.4, 0.8, 0.7)); return normalize(b, 0.6); },
  discover: () => { const b = new Float32Array(len(1.5)); [392, 523, 659].forEach((f, i) => { bell(b, len(i * 0.12), f, 0.45, 1.0, 0.3); tone(b, len(i * 0.12), 1.2, f, 0.12, 'tri', { a: 0.01, d: 0.5 }); }); return normalize(b, 0.55); },
  achievement: () => { const b = new Float32Array(len(1.8)); [784, 988, 1175, 1568].forEach((f, i) => bell(b, len(i * 0.09), f, 0.4, 0.9, 0.8)); for (let k = 0; k < 20; k++) mode(b, len(0.3 + k * 0.04), 3000 + ((k * 731) % 2500), 0.04, 0.08); return normalize(b, 0.6); },
  missionStart: () => {
    const b = pink(len(1.6), 9);
    const lp = biq('lp', 200, 0.8);
    for (let i = 0; i < b.length; i++) {
      const t = i / SR;
      if (i % 128 === 0) { const nb = biq('lp', 200 + 3000 * Math.sin(Math.PI * Math.min(1, t / 1.2)), 0.8); Object.assign(lp, { b0: nb.b0, b1: nb.b1, b2: nb.b2, a1: nb.a1, a2: nb.a2 }); }
      b[i] = run(lp, b[i]) * Math.sin(Math.PI * Math.min(1, t / 1.6)) * 0.6;
    }
    for (const f of [147, 220, 294, 370]) tone(b, len(0.3), 1.3, f, 0.12, 'tri', { a: 0.4, d: 0.7 });
    return normalize(b, 0.55);
  },
  fail: () => { const b = new Float32Array(len(1.3)); tone(b, 0, 0.5, 392, 0.3, 'tri', { a: 0.005, d: 0.3 }); tone(b, len(0.25), 1.0, 311, 0.3, 'tri', { a: 0.005, d: 0.5 }); mode(b, len(0.25), 60, 0.5, 0.2); return normalize(b, 0.6); },
  purchase: () => { const b = new Float32Array(len(0.9)); burst(b, 0, 0.03, 0.6, 12, 'bp', 2500, 2); mode(b, len(0.02), 300, 0.3, 0.03); bell(b, len(0.08), 2093, 0.5, 0.5, 0.8); bell(b, len(0.08), 2637, 0.3, 0.45, 0.6); return normalize(b, 0.6); },
  door: () => { const b = new Float32Array(len(1.0)); for (let k = 0; k < 4; k++) bell(b, len(k * 0.07), [1760, 2217, 1976, 2349][k], 0.3, 0.35, 0.9); return normalize(b, 0.45); },
  turnstile: () => { const b = new Float32Array(len(0.4)); mode(b, 0, 110, 0.7, 0.06); burst(b, 0, 0.05, 0.5, 13, 'bp', 1800, 1.5); mode(b, len(0.08), 1250, 0.15, 0.08); return normalize(b, 0.6); },
  engineStart: () => {
    const b = new Float32Array(len(1.2));
    let ph = 0;
    for (let i = 0; i < len(0.6); i++) { const t = i / SR; ph += (14 + t * 10) / SR; b[i] += Math.sin(TAU * ph * 7) * 0.3 * (0.6 + 0.4 * Math.sin(TAU * ph)); }
    burst(b, len(0.55), 0.5, 0.7, 14, 'lp', 400, 0.8, 0.01, 0.6);
    mode(b, len(0.55), 55, 0.6, 0.25, { glide: 0.5 });
    return normalize(filt(b, 'lp', 1800), 0.7);
  },
  splash,
  train,
  quack,
  crash0: () => collision(0),
  crash1: () => collision(1),
  crash2: () => collision(2),
  hornCar: () => horn('car'),
  hornTaxi: () => horn('taxi'),
  hornTruck: () => horn('truck'),
  hornScooter: () => horn('scooter'),
  hornSports: () => horn('sports'),
  hornDistant: () => { const b = horn('car', 0.6); filt(b, 'lp', 1100); return normalize(b, 0.6); },
  hornDistant2: () => { const b = new Float32Array(len(0.9)); const h = horn('truck', 0.35); b.set(h, 0); b.set(h, len(0.45)); return normalize(filt(b, 'lp', 900), 0.6); },
  siren: () => {
    const b = new Float32Array(len(4.5));
    let ph = 0;
    for (let i = 0; i < b.length; i++) { const t = i / SR; const f = 900 + 450 * Math.sin(TAU * t / 2.2); ph += f / SR; b[i] = (Math.sin(TAU * ph) + 0.3 * Math.sin(TAU * ph * 2)) * Math.min(1, t) * Math.min(1, 4.5 - t); }
    return normalize(filt(b, 'lp', 1600), 0.5);
  },
  foghorn: () => {
    // harbor diaphone: a buzzy high "bee" then a lower grunting "oh", with a long echo off the water
    const D = 3.8;
    const b = new Float32Array(len(D));
    for (const [t0, dur, f] of [[0, 1.4, 178], [1.4, 2.2, 139]]) {
      const n0 = len(t0), n = len(dur);
      let ph = 0;
      for (let i = 0; i < n && n0 + i < b.length; i++) {
        const t = i / SR;
        ph += (f * (1 + 0.004 * Math.sin(TAU * 5 * t))) / SR;
        const p = ph % 1;
        b[n0 + i] += (2 * p - 1) * Math.min(1, t / 0.22) * Math.min(1, (dur - t) / 0.3) * 0.5;
      }
    }
    filt(b, 'lp', 650, 1.1);
    filt(b, 'peak', 290, 2, 6);
    const out = new Float32Array(len(D + 2.4));
    out.set(b);
    for (const [dl, g] of [[0.42, 0.34], [1.05, 0.2], [1.9, 0.1]]) {
      const o = len(dl);
      for (let i = 0; i < b.length && i + o < out.length; i++) out[i + o] += b[i] * g;
    }
    return normalize(filt(out, 'lp', 900, 0.7), 0.8);
  },
  cheer: () => {
    // a distant ballpark cheer: crowd roar swelling over ~3 s, a couple of whistles
    const D = 3.4;
    const b = pink(len(D), 121);
    filt(b, 'bp', 900, 0.9);
    for (let i = 0; i < b.length; i++) {
      const t = i / SR;
      b[i] *= Math.min(1, t / 0.45) * Math.exp(-Math.max(0, t - 0.9) * 1.2);
    }
    mode(b, len(0.5), 2300, 0.1, 0.25, { glide: -0.15, glideRate: 4 });
    mode(b, len(1.1), 2050, 0.08, 0.3, { glide: 0.12, glideRate: 3 });
    return normalize(filt(b, 'lp', 2200, 0.7), 0.7);
  },
  payTick: () => { const b = new Float32Array(len(0.07)); mode(b, 0, 2637, 0.5, 0.018); mode(b, 0, 3951, 0.25, 0.012); burst(b, 0, 0.004, 0.2, 15, 'hp', 5000); return normalize(b, 0.4); },
  payDone: () => {
    // cash drawer: slide + bell chord
    const b = new Float32Array(len(1.4));
    burst(b, 0, 0.12, 0.5, 16, 'bp', 1400, 0.8, 0.01, 0.6);
    mode(b, len(0.1), 180, 0.4, 0.05);
    [2093, 2637, 3136].forEach((f, i) => bell(b, len(0.13 + i * 0.015), f, 0.45, 0.7, 0.8));
    return normalize(b, 0.62);
  },
  finish: () => {
    // final checkpoint: three rising chimes over a soft whoosh
    const b = new Float32Array(len(1.6));
    burst(b, 0, 0.5, 0.25, 17, 'bp', 2400, 0.7, 0.2, 0.5);
    [1320, 1760, 2637].forEach((f, i) => bell(b, len(i * 0.1), f, 0.5, 0.6, 0.7));
    return normalize(b, 0.62);
  },
  shift: () => { const b = new Float32Array(len(0.12)); mode(b, 0, 92, 0.6, 0.03); burst(b, 0, 0.03, 0.35, 18, 'lp', 700, 0.8); mode(b, len(0.01), 1150, 0.06, 0.012); return normalize(b, 0.45); },
  churchBell: () => { const b = new Float32Array(len(7)); bell(b, 0, 220, 0.8, 4.0, 0.7); return normalize(b, 0.8); },
  skid: skidLoop,
};
for (let s = 0; s < 4; s++) ONE_SHOTS[`chirp${s}`] = () => chirp(s);
for (let s = 0; s < 3; s++) ONE_SHOTS[`gull${s}`] = () => gull(s);
export const SURFACES = ['brick', 'stone', 'asphalt', 'cobble', 'wood', 'metal', 'grass', 'gravel', 'water', 'snow'];
for (const surf of SURFACES) for (let v = 0; v < 4; v++) ONE_SHOTS[`step_${surf}_${v}`] = () => footstep(surf, v);
export const AMBIENT_LOOPS = ['traffic', 'wind', 'water', 'crowd', 'leaves', 'crickets', 'rain', 'cafe', 'stadium', 'roofrain'];
for (const a of AMBIENT_LOOPS) ONE_SHOTS[`amb_${a}`] = () => ambLoop(a);

export const SOUND_NAMES = Object.keys(ONE_SHOTS);

/** Synthesize a named sound as a Float32Array at SR (throws on unknown names). */
export function synthesize(name) {
  const fn = ONE_SHOTS[name];
  if (!fn) throw new Error(`unknown sound ${name}`);
  return fn();
}

/** Lazily-filled cache of AudioBuffers usable by any (Offline)AudioContext. */
export function createBank() {
  const cache = new Map();
  return {
    has: (name) => cache.has(name) || !!ONE_SHOTS[name],
    get(name) {
      let b = cache.get(name);
      if (b) return b;
      const data = synthesize(name);
      b = new AudioBuffer({ length: data.length, sampleRate: SR, numberOfChannels: 1 });
      b.copyToChannel(data, 0);
      cache.set(name, b);
      return b;
    },
    put(name, data) {
      const b = new AudioBuffer({ length: data.length, sampleRate: SR, numberOfChannels: 1 });
      b.copyToChannel(data, 0);
      cache.set(name, b);
      return b;
    },
    size: () => cache.size,
  };
}
