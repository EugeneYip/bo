import * as THREE from 'three';
import { smin, smax, sphere, ellipsoid, rcone, capsule, torus, noise3, clamp, smoothstep } from './sdf.js';
import { B, makeRig } from './skeleton.js';
import { RNG } from '../core/rng.js';
import { REGION, MAT, OPT, buildPart, pairWeights } from './humangeo.js';

// Procedural heads: sculpted skull/face (brow ridge, sockets, eyeballs, nose, lips, ears, jaw), neck,
// hair styles as SDF shells with a hairline mask, optional beard + glasses. Heads are authored in
// head-bone space of the canonical male rig and shared by every body archetype.

export const HAIR_STYLES = ['short', 'buzz', 'bald', 'balding', 'curly', 'long', 'ponytail', 'bun', 'bob', 'cap', 'beanie', 'quiff'];
let _canon = null;
export function canonicalRig() {
  return _canon || (_canon = makeRig('m'));
}

function hairlineY(x, z, style) {
  const a = Math.abs(Math.atan2(x, -z)); // 0 front .. PI back
  let y;
  if (a < 0.55) y = 0.146 - 0.034 * smoothstep(0, 0.55, a);
  else if (a < 1.35) y = 0.112 - 0.04 * smoothstep(0.55, 1.35, a); // temples -> sideburn
  else if (a < 1.75) y = 0.072 + 0.012 * smoothstep(1.35, 1.75, a); // over the ear
  else y = 0.084 - 0.095 * smoothstep(1.75, 2.6, a); // behind the ear -> nape
  if (style === 'balding') y = Math.max(y, a < 1.9 ? 0.155 - 0.05 * smoothstep(1.2, 1.9, a) : y);
  if (a < 1.3) y -= (0.0045 * Math.max(0, Math.sin(a * 11 + 0.7)) + 0.0025 * Math.max(0, Math.sin(a * 23 + 2.1))) * (1 - smoothstep(0.9, 1.3, a));
  else if (a > 2.0) y -= (0.009 * Math.max(0, Math.sin(a * 17 + 1.3)) + 0.005 * Math.max(0, Math.sin(a * 31))) * smoothstep(2.0, 2.4, a);
  return y;
}

/**
 * The hero's combed locks: ~80 tapered two-segment strands rooted in the hair shell and combed up
 * and back off the quiff, back over the top, back and down over the sides and down from the crown,
 * their tips lifting a few millimetres off the surface so the outline breaks up into separate locks
 * instead of reading as a smooth cap. base: the hair shell SDF (head-local).
 */
function hairTufts(base, style, S) {
  const rng = new RNG('hero-hair-locks');
  const c = [0, 0.1 * S, 0.006];
  const segs = []; // [ax, ay, az, bx, by, bz, ra, rb, cx, cy, cz, bound]
  const seg = (a, b, ra, rb) => {
    const m = [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2, (a[2] + b[2]) / 2];
    segs.push({ f: rcone(a, b, ra, rb), m, r: Math.hypot(b[0] - a[0], b[1] - a[1], b[2] - a[2]) / 2 + Math.max(ra, rb) });
  };
  const e = 0.0015;
  for (let i = 0; i < 150 && segs.length < 160; i++) {
    const az = rng.float(-Math.PI, Math.PI);
    const el = Math.asin(rng.float(0.12, 1));
    const dir = [Math.cos(el) * Math.sin(az), Math.sin(el), -Math.cos(el) * Math.cos(az)]; // az 0: the face (-z)
    let lo = 0.03, hi = 0.2;
    for (let k = 0; k < 22; k++) {
      const m = (lo + hi) / 2;
      if (base(c[0] + dir[0] * m, c[1] + dir[1] * m, c[2] + dir[2] * m) < 0) lo = m;
      else hi = m;
    }
    const R = [c[0] + dir[0] * lo, c[1] + dir[1] * lo, c[2] + dir[2] * lo];
    if (R[1] < hairlineY(R[0], R[2], style) + 0.014) continue;
    const g = (dx, dy, dz) => base(R[0] + dx, R[1] + dy, R[2] + dz);
    const n = [g(e, 0, 0) - g(-e, 0, 0), g(0, e, 0) - g(0, -e, 0), g(0, 0, e) - g(0, 0, -e)];
    const nl = Math.hypot(...n) || 1;
    n[0] /= nl; n[1] /= nl; n[2] /= nl;
    // combing direction: up and back off the quiff, back over the top, down behind the crown,
    // back and a little down over the sides
    const front = smoothstep(-0.02, -0.07, R[2]);
    const back = smoothstep(0.0, 0.07, R[2]);
    const side = smoothstep(0.035, 0.07, Math.abs(R[0]));
    const fl = [R[0] * 2.2 * (1 - front), 0.55 * front - 1.1 * back - 0.4 * side, 1 - 0.6 * back];
    const dn = fl[0] * n[0] + fl[1] * n[1] + fl[2] * n[2];
    for (let k = 0; k < 3; k++) fl[k] -= n[k] * dn;
    const fll = Math.hypot(...fl) || 1;
    for (let k = 0; k < 3; k++) fl[k] /= fll;
    const L = rng.float(0.026, 0.046) * (1 + 0.35 * front);
    const lift = rng.float(0.0015, 0.0065) * (1 + 0.6 * front + 0.4 * back * (1 - side));
    const sag = (l) => (l * l) / 0.2; // the head curves away under a straight chord
    const at = (l, up) => [R[0] + fl[0] * l + n[0] * up, R[1] + fl[1] * l + n[1] * up, R[2] + fl[2] * l + n[2] * up];
    const a = at(-0.004, -0.006);
    const mid = at(L * 0.5, 0.0012 + lift * 0.35 - sag(L * 0.5) * 0.6);
    const tip = at(L, lift - sag(L) * 0.7);
    const r0 = rng.float(0.0062, 0.0085);
    seg(a, mid, r0, r0 * 0.68);
    seg(mid, tip, r0 * 0.68, 0.0029);
  }
  return (x, y, z) => {
    let m = 0.02;
    for (const s of segs) {
      const dc = Math.hypot(x - s.m[0], y - s.m[1], z - s.m[2]) - s.r;
      if (dc < m) m = Math.min(m, s.f(x, y, z));
    }
    return m;
  };
}

/**
 * The hero's hair cards: a few hundred thin ribbons laid over the hair shell along the combing
 * flow, each carrying a handful of alpha-cut strands (see player.js), their tips lifting off the
 * shell so the outline breaks into locks and the strands catch an anisotropic highlight.
 * base: the hair shell SDF (head-local); H0 moves the result into the bind (model) space.
 * Returns flat arrays { position, normal, tangent, cuv (u across, v along, card id), index }.
 */
function heroHairCards(base, style, S, H0) {
  const rng = new RNG('hero-hair-cards');
  const c = [0, 0.1 * S, 0.006];
  const e = 0.0015;
  const grad = (P) => {
    const g = [base(P[0] + e, P[1], P[2]) - base(P[0] - e, P[1], P[2]), base(P[0], P[1] + e, P[2]) - base(P[0], P[1] - e, P[2]), base(P[0], P[1], P[2] + e) - base(P[0], P[1], P[2] - e)];
    const l = Math.hypot(...g) || 1;
    return [g[0] / l, g[1] / l, g[2] / l];
  };
  const onShell = (P) => {
    for (let k = 0; k < 2; k++) {
      const d = base(P[0], P[1], P[2]), n = grad(P);
      P = [P[0] - n[0] * d, P[1] - n[1] * d, P[2] - n[2] * d];
    }
    return P;
  };
  const cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
  const nrm = (a) => { const l = Math.hypot(...a) || 1; return [a[0] / l, a[1] / l, a[2] / l]; };
  const K = 4;
  const pos = [], nor = [], tan = [], cuv = [], idx = [];
  let cards = 0;
  for (let i = 0; i < 900 && cards < 460; i++) {
    const az = rng.float(-Math.PI, Math.PI);
    const el = Math.asin(rng.float(0.05, 1));
    const dir = [Math.cos(el) * Math.sin(az), Math.sin(el), -Math.cos(el) * Math.cos(az)];
    let lo = 0.03, hi = 0.2;
    for (let k = 0; k < 22; k++) {
      const m = (lo + hi) / 2;
      if (base(c[0] + dir[0] * m, c[1] + dir[1] * m, c[2] + dir[2] * m) < 0) lo = m;
      else hi = m;
    }
    const R = [c[0] + dir[0] * lo, c[1] + dir[1] * lo, c[2] + dir[2] * lo];
    if (R[1] < hairlineY(R[0], R[2], style) + 0.004) continue;
    const front = smoothstep(-0.02, -0.07, R[2]);
    const back = smoothstep(0.0, 0.07, R[2]);
    const side = smoothstep(0.035, 0.07, Math.abs(R[0]));
    const L = rng.float(0.026, 0.046) * (1 + 0.5 * front) * (1 - 0.35 * side * (1 - front));
    const lift = rng.float(0.001, 0.0055) * (1 + 0.9 * front + 0.5 * back * (1 - side));
    const w0 = rng.float(0.011, 0.017);
    const swirl = rng.float(-0.35, 0.35);
    let P = R, prev = null;
    const v0 = pos.length / 3;
    for (let j = 0; j <= K; j++) {
      const n = grad(P);
      // combing direction (as for the locks): up and back off the quiff, back over the top, down
      // behind the crown, back and a little down over the sides; a slight per-card swirl
      const fr = smoothstep(-0.02, -0.07, P[2]), bk = smoothstep(0.0, 0.07, P[2]), sd = smoothstep(0.035, 0.07, Math.abs(P[0]));
      let fl = [P[0] * 2.2 * (1 - fr) + swirl * 0.3, 0.55 * fr - 1.1 * bk - 0.4 * sd, 1 - 0.6 * bk];
      const dn = fl[0] * n[0] + fl[1] * n[1] + fl[2] * n[2];
      fl = nrm([fl[0] - n[0] * dn, fl[1] - n[1] * dn, fl[2] - n[2] * dn]);
      const t = j / K;
      const up = 0.0011 + lift * Math.pow(t, 1.6);
      const w = w0 * (1 - 0.5 * t) * 0.5;
      const bt = nrm(cross(n, fl));
      const Q = [P[0] + n[0] * up, P[1] + n[1] * up, P[2] + n[2] * up];
      for (const sgn of [-1, 1]) {
        pos.push(Q[0] + bt[0] * w * sgn + H0[0], Q[1] + bt[1] * w * sgn + H0[1], Q[2] + bt[2] * w * sgn + H0[2]);
        nor.push(n[0], n[1], n[2]);
        tan.push(fl[0], fl[1], fl[2], 1);
        cuv.push(sgn > 0 ? 1 : 0, t, cards);
      }
      if (j > 0) {
        const a = v0 + (j - 1) * 2;
        idx.push(a, a + 1, a + 3, a, a + 3, a + 2);
      }
      prev = P;
      if (j < K) P = onShell([P[0] + fl[0] * (L / K), P[1] + fl[1] * (L / K), P[2] + fl[2] * (L / K)]);
    }
    void prev;
    cards++;
  }
  return { position: new Float32Array(pos), normal: new Float32Array(nor), tangent: new Float32Array(tan), cuv: new Float32Array(cuv), index: new Uint16Array(idx) };
}

/**
 * spec: { sex:'m'|'f', hair: HAIR_STYLES, beard?:bool, glasses?:bool, pompom?:bool }
 * Returns parts bound to the canonical rig (head/neck/chest bones).
 */
export function buildHead(spec, lod = 0) {
  const rig = canonicalRig();
  const H0 = rig.v(B.head);
  let heroCards = null;
  const f = spec.sex === 'f';
  const hero = lod === 'hero';
  const h = hero ? 0.0042 : [0.0105, 0.02, 0.04][lod];
  const S = f ? 0.95 : 1;
  // ---- skull & face (head-local, metres)
  const P = [];
  const cranium = ellipsoid(0, 0.095 * S, 0.012 * S, 0.075 * S, 0.093 * S, 0.097 * S);
  const face = ellipsoid(0, 0.046 * S, -0.032 * S, 0.066 * S, 0.084 * S, 0.07 * S);
  const jaw = f ? ellipsoid(0, 0.006, -0.044, 0.051, 0.047, 0.055) : ellipsoid(0, 0.0, -0.045, 0.058, 0.052, 0.06);
  const jawA = f ? [sphere(-0.045, 0.014, -0.006, 0.016), sphere(0.045, 0.014, -0.006, 0.016)] : [sphere(-0.051, 0.008, -0.006, 0.023), sphere(0.051, 0.008, -0.006, 0.023)];
  const chin = f ? ellipsoid(0, -0.024, -0.077, 0.017, 0.016, 0.016) : ellipsoid(0, -0.029, -0.079, 0.021, 0.019, 0.019);
  const cheeks = [ellipsoid(-0.046 * S, 0.061 * S, -0.07 * S, 0.024, 0.014, 0.02), ellipsoid(0.046 * S, 0.061 * S, -0.07 * S, 0.024, 0.014, 0.02)];
  const brow = capsule([-0.04 * S, 0.098 * S, -0.086 * S], [0.04 * S, 0.098 * S, -0.086 * S], f ? 0.0075 : 0.0112);
  const sockets = [sphere(-0.031 * S, 0.077 * S, -0.097 * S, 0.0142 * S), sphere(0.031 * S, 0.077 * S, -0.097 * S, 0.0142 * S)];
  const eyes = [sphere(-0.031 * S, 0.077 * S, -0.0855 * S, 0.0118 * S), sphere(0.031 * S, 0.077 * S, -0.0855 * S, 0.0118 * S)];
  // eyelids: shells over the eyeball, cut to leave an almond-shaped opening
  const lidShell = [sphere(-0.031 * S, 0.077 * S, -0.0855 * S, 0.0135 * S), sphere(0.031 * S, 0.077 * S, -0.0855 * S, 0.0135 * S)];
  const lids = (x, y, z) => {
    const ax = Math.abs(x) - 0.031 * S;
    const ey = y - 0.077 * S;
    const e = 1 - (ax / (0.0148 * S)) ** 2;
    const upper = 0.0041 * S * e + ax * (f ? 0.05 : 0.02);
    const lower = -0.0052 * S * e + ax * 0.03;
    const open = Math.min(upper - ey, ey - lower); // > 0 inside the opening
    return Math.max(Math.min(lidShell[0](x, y, z), lidShell[1](x, y, z)), open);
  };
  const ns = f ? 0.9 : 1;
  const bridge = rcone([0, 0.088 * S, -0.096 * S], [0, 0.051 * S, -0.1135 * S], 0.0056 * ns, 0.0078 * ns);
  const tip = sphere(0, 0.048 * S, -0.115 * S, 0.0094 * ns);
  const alae = [sphere(-0.0122 * ns, 0.0452 * S, -0.1045 * S, 0.0074 * ns), sphere(0.0122 * ns, 0.0452 * S, -0.1045 * S, 0.0074 * ns)];
  const muzzle = ellipsoid(0, 0.021 * S, -0.083 * S, 0.034, 0.034, 0.028);
  const ul = ellipsoid(0, 0.0188 * S, -0.1022 * S, 0.0205, f ? 0.0084 : 0.0072, 0.0095);
  const ll = ellipsoid(0, 0.0042 * S, -0.0995 * S, 0.018, f ? 0.0092 : 0.0078, 0.0095);
  const slit = capsule([-0.021, 0.0115 * S, -0.111 * S], [0.021, 0.0115 * S, -0.111 * S], 0.0016);
  const ears = [ellipsoid(-0.075 * S, 0.066 * S, 0.012 * S, 0.011, 0.03 * S, 0.02 * S, 0, 0.25), ellipsoid(0.075 * S, 0.066 * S, 0.012 * S, 0.011, 0.03 * S, 0.02 * S, 0, -0.25)];
  const concha = [sphere(-0.0838 * S, 0.064 * S, 0.008 * S, 0.0085), sphere(0.0838 * S, 0.064 * S, 0.008 * S, 0.0085)];
  const neck = rcone([0, -0.215, 0.018], [0, 0.03, 0.022], f ? 0.056 : 0.066, f ? 0.043 : 0.05);
  const headSkin = (x, y, z) => {
    let d = smin(cranium(x, y, z), face(x, y, z), 0.04);
    d = smin(d, jaw(x, y, z), 0.03);
    d = smin(d, Math.min(jawA[0](x, y, z), jawA[1](x, y, z)), 0.025);
    d = smin(d, chin(x, y, z), 0.02);
    d = smin(d, Math.min(cheeks[0](x, y, z), cheeks[1](x, y, z)), 0.016);
    d = smin(d, brow(x, y, z), 0.02);
    d = smax(d, -Math.min(sockets[0](x, y, z), sockets[1](x, y, z)), 0.01);
    d = smin(d, lids(x, y, z), 0.003);
    d = smin(d, muzzle(x, y, z), 0.02);
    d = smin(d, smin(bridge(x, y, z), smin(tip(x, y, z), Math.min(alae[0](x, y, z), alae[1](x, y, z)), 0.006), 0.006), 0.008);
    d = smin(d, Math.min(ul(x, y, z), ll(x, y, z)), 0.005);
    d = smax(d, -slit(x, y, z), 0.003);
    d = smin(d, smax(Math.min(ears[0](x, y, z), ears[1](x, y, z)), -Math.min(concha[0](x, y, z), concha[1](x, y, z)), 0.004), 0.008);
    return d;
  };
  const eyeD = (x, y, z) => Math.min(eyes[0](x, y, z), eyes[1](x, y, z));
  const far = !hero;
  const skin0 = (x, y, z) => (y < -0.06 && Math.abs(x) < 0.08 ? Math.min(neck(x, y, z), headSkin(x, y, z)) : smin(headSkin(x, y, z), neck(x, y, z), 0.035));
  const skin = far ? (x, y, z) => Math.min(skin0(x, y, z), eyeD(x, y, z) - 0.001) : skin0;

  // ---- hair
  const style = spec.hair;
  const top = ellipsoid(0, 0.15 * S, -0.008, 0.068 * S, 0.05 * S, 0.084 * S);
  // the hero's hair: combed strand grooves and loose locks deep enough to break the silhouette
  const clumpAmp = hero ? 0.0042 : lod === 0 ? 0.0016 : 0;
  const lockAmp = hero ? 0.0055 : lod === 0 ? 0.0055 : lod === 1 ? 0.0065 : 0;
  const locks = (x, y, z) => {
    if (!lockAmp) return 0;
    const n = noise3(x * 34 + 3.1, y * 26, z * 34) * 0.7 + noise3(x * 71, y * 60 + 1.7, z * 71) * 0.3;
    return lockAmp * (0.35 - Math.max(-0.4, n)); // mostly outward bumps, a few dips
  };
  const clumps = (x, y, z, vertical) => {
    if (!clumpAmp) return 0;
    const u = vertical ? Math.atan2(x, z) * 30 : Math.atan2(x, y - 0.02) * 21;
    const w = u + 1.6 * noise3(x * 45, y * 45, z * 45);
    const r = 1 - Math.abs(Math.sin(w));
    return clumpAmp * (0.5 - r * r);
  };
  const shell = (o, vertical = false) => (x, y, z) => {
    const taper = smoothstep(0.0, 0.024, y - hairlineY(x, z, style));
    return smin(cranium(x, y, z), top(x, y, z), 0.04) - o * (0.25 + 0.75 * taper) + (clumps(x, y, z, vertical) + locks(x, y, z) * Math.min(1, o / 0.009)) * taper;
  };
  const mask = (x, y, z, st = style) => hairlineY(x, z, st) - y;
  const noisy = (x, y, z, amp, fq) => amp * noise3(x * fq, y * fq, z * fq);
  const hairLayers = [];
  const roots = (x, y, z, res) => {
    // roots and the hairline read darker; so does hair close to the scalp
    const up = y - hairlineY(x, z, style);
    const thick = smin(cranium(x, y, z), top(x, y, z), 0.04);
    res.shade = (0.72 + 0.28 * smoothstep(0.0, 0.03, up)) * (0.8 + 0.2 * smoothstep(0.003, 0.012, thick));
  };
  const add = (d, region = REGION.HAIR, mat = MAT.HAIR, extra = {}) => hairLayers.push({ d, region, mat, ...(region === REGION.HAIR && !extra.paint ? { paint: roots } : {}), ...extra });
  const shortShell = shell(hero && style === 'quiff' ? 0.013 : 0.009);
  const capMode = style === 'cap' || style === 'beanie';
  if (style === 'short' || style === 'quiff' || capMode) {
    const quiff = style === 'quiff' ? (hero ? ellipsoid(0, 0.176 * S, -0.046, 0.056, 0.036, 0.052, 0.25) : ellipsoid(0, 0.172 * S, -0.05, 0.05, 0.03, 0.045)) : null;
    const base = (x, y, z) => {
      let d = shortShell(x, y, z) + noisy(x, y, z, 0.0018, 140);
      if (quiff) d = smin(d, quiff(x, y, z), 0.03);
      return d;
    };
    const tufts = hero && quiff ? hairTufts(base, style, S) : null;
    if (hero && quiff) heroCards = heroHairCards(base, style, S, H0);
    add((x, y, z) => {
      const b = base(x, y, z), mk = mask(x, y, z);
      const d = Math.max(b, mk);
      // locks only matter in a thin band around the shell (and may hang a little past the hairline)
      if (!tufts || b > 0.014 || b < -0.008) return d;
      return smin(d, Math.max(tufts(x, y, z), mk - 0.006), 0.0035);
    });
  } else if (style === 'buzz') {
    add((x, y, z) => Math.max(shell(0.0035)(x, y, z), mask(x, y, z)));
  } else if (style === 'balding') {
    add((x, y, z) => Math.max(shell(0.005)(x, y, z) + noisy(x, y, z, 0.0015, 120), mask(x, y, z, 'balding')));
  } else if (style === 'curly') {
    const s2 = shell(0.022);
    add((x, y, z) => Math.max(s2(x, y, z) + noisy(x, y, z, 0.007, 60) + noisy(x, y, z, 0.003, 150), mask(x, y, z) - 0.012));
  } else if (style === 'long' || style === 'bob') {
    const len = style === 'long' ? 0.22 : 0.1;
    const back = ellipsoid(0, 0.07 - len * 0.5, 0.045, 0.085 * S, 0.12 + len * 0.5, 0.075 * S);
    const sides = [ellipsoid(-0.072 * S, 0.06 - len * 0.35, 0.0, 0.026, 0.09 + len * 0.4, 0.06), ellipsoid(0.072 * S, 0.06 - len * 0.35, 0.0, 0.026, 0.09 + len * 0.4, 0.06)];
    const s1 = shell(0.011, true);
    const bangs = style === 'bob' ? ellipsoid(0, 0.135, -0.075, 0.06, 0.028, 0.03) : null;
    add((x, y, z) => {
      let d = Math.max(s1(x, y, z), mask(x, y, z) - 0.008);
      let c = smin(back(x, y, z), Math.min(sides[0](x, y, z), sides[1](x, y, z)), 0.03);
      // keep the face clear and stay off the cheeks
      c = smax(c, -(z + 0.045 - Math.abs(x) * 0.25), 0.02);
      const ang = Math.atan2(x, z);
      c = Math.max(c, -0.21 - len * 0.35 - y + 0.018 * Math.max(0, Math.sin(ang * 13 + 0.4)) + 0.01 * Math.max(0, Math.sin(ang * 29 + 2.0)));
      d = smin(d, c, 0.03) + noisy(x, y, z, 0.002, 110);
      if (bangs) d = smin(d, bangs(x, y, z), 0.02);
      return d;
    }, REGION.HAIR, MAT.HAIR);
  } else if (style === 'ponytail' || style === 'bun') {
    const s1 = shell(0.006);
    const extra = style === 'ponytail'
      ? (() => {
        const tie = sphere(0, 0.1, 0.1, 0.019);
        const t1 = rcone([0, 0.098, 0.112], [0, 0.03, 0.14], 0.023, 0.017);
        const t2 = rcone([0, 0.03, 0.14], [0, -0.06, 0.13], 0.017, 0.008);
        return (x, y, z) => smin(tie(x, y, z), smin(t1(x, y, z), t2(x, y, z), 0.01), 0.01) + noisy(x, y, z, 0.0015, 150);
      })()
      : (() => {
        const bun = sphere(0, 0.168, 0.07, 0.036);
        return (x, y, z) => bun(x, y, z) + noisy(x, y, z, 0.003, 90);
      })();
    add((x, y, z) => smin(Math.max(s1(x, y, z) + noisy(x, y, z, 0.0012, 160), mask(x, y, z) - 0.004), extra(x, y, z), 0.012));
  }
  // headwear
  if (style === 'cap') {
    const crown = (x, y, z) => smin(cranium(x, y, z), top(x, y, z), 0.04) - 0.015;
    const brim = ellipsoid(0, 0.124 * S, -0.128 * S, 0.074, 0.0065, 0.068, 0.12);
    const capD = (x, y, z) => {
      const c = Math.max(crown(x, y, z), 0.104 - 0.2 * z - y);
      const b = Math.max(brim(x, y, z), z + 0.07);
      return smin(Math.min(c, b), sphere(0, 0.205 * S, 0.0, 0.008)(x, y, z), 0.004);
    };
    add(capD, REGION.ACC, MAT.COTTON, { paint: (x, y, z, res) => { if (y < 0.135 && z < -0.08) res.shade = 0.85; } });
  } else if (style === 'beanie') {
    const crown = (x, y, z) => smin(cranium(x, y, z), ellipsoid(0, 0.15, 0.01, 0.07, 0.07, 0.09)(x, y, z), 0.04) - 0.016 - 0.0018 * Math.sin(Math.atan2(x, z) * 34);
    const cuffY = (x, z) => 0.082 - 0.16 * z;
    const beanieD = (x, y, z) => {
      const cy = cuffY(x, z);
      let d = Math.max(crown(x, y, z), cy - y);
      const band = Math.max(crown(x, y, z) - 0.006, cy - y, y - (cy + 0.04));
      return Math.min(d, band);
    };
    add(beanieD, REGION.ACC, MAT.KNIT);
  }
  const hairD = hairLayers.length
    ? (x, y, z) => {
      let m = Infinity;
      for (const L of hairLayers) m = Math.min(m, L.d(x, y, z));
      return m;
    }
    : null;

  // ---- assemble (shift into model space of the canonical rig)
  const T = (fn) => (x, y, z) => fn(x - H0[0], y - H0[1], z - H0[2]);
  const layers = [
    { d: T(skin), region: REGION.SKIN, mat: far ? MAT.FACEFAR : MAT.FACE },
    ...(far ? [] : [{ d: T(eyeD), region: REGION.IRIS, mat: MAT.EYE }]),
    ...hairLayers.map((L) => ({ ...L, d: T(L.d), paint: L.paint ? (x, y, z, r) => L.paint(x - H0[0], y - H0[1], z - H0[2], r) : undefined })),
  ];
  const headSrc = T(headSkin);
  const neckSrc = T(neck);
  const sources = [
    { bone: B.head, d: headSrc },
    { bone: B.neck, d: neckSrc, bias: 0.006 },
  ];
  if (hairD) sources.push({ bone: B.head, d: T(hairD) });
  const postWeights = (x, y, z, out) => {
    const ly = y - H0[1];
    const lz = z - H0[2];
    // hair hanging below the skull follows the neck/chest
    if (ly < -0.03 && lz > 0.03 && hairD && hairD(x - H0[0], ly, lz) < 0.004 && headSkin(x - H0[0], ly, lz) > 0.006) {
      const t = clamp((-0.03 - ly) / 0.15, 0, 1);
      pairWeights([[B.head, 1 - t], [B.neck, t * 0.5], [B.chest, t * 0.5]], out);
      return;
    }
    if (ly < -0.1) {
      const t = smoothstep(-0.1, -0.17, ly);
      // shift neck influence to the chest deep in the collar
      const wN = out[4] * (out[0] === B.neck ? 1 : 0) + out[5] * (out[1] === B.neck ? 1 : 0);
      pairWeights([[B.neck, wN * (1 - t)], [B.chest, wN * t + (1 - wN)]], out);
    }
  };
  const bounds = { min: [H0[0] - 0.135, H0[1] - 0.16, H0[2] - 0.21], max: [H0[0] + 0.135, H0[1] + 0.265, H0[2] + 0.2] };
  if (style === 'long') bounds.min[1] = H0[1] - 0.36;
  const parts = [buildPart({ layers, sources, bounds, h, falloff: 0.016, aoScale: 0.008, postWeights })];
  // optional beard (male) and glasses
  if (!f && (hero || lod === 0)) {
    const beardD = (x, y, z) => {
      let d = smin(smin(jaw(x, y, z), chin(x, y, z), 0.02), Math.min(jawA[0](x, y, z), jawA[1](x, y, z)), 0.025);
      d = smin(d, muzzle(x, y, z), 0.02) - 0.006 + noisy(x, y, z, 0.0015, 160);
      d = Math.max(d, y - 0.045 + Math.abs(x) * 0.25, -z - 0.125, z - 0.03 + y * 0.2);
      // keep the lips clear
      const lips = Math.max(Math.abs(x) - 0.024, Math.abs(y - 0.011) - 0.011 + Math.abs(x) * 0.15);
      d = smax(d, -lips, 0.004);
      return d;
    };
    parts.push(buildPart({ layers: [{ d: T(beardD), region: REGION.HAIR, mat: MAT.HAIR }], sources, bounds: { min: [H0[0] - 0.09, H0[1] - 0.07, H0[2] - 0.14], max: [H0[0] + 0.09, H0[1] + 0.07, H0[2] + 0.04] }, h: Math.min(h, 0.008), opt: OPT.BEARD, rigid: B.head }));
  }
  if (hero || lod === 0) {
    const ez = -0.112 * S, ey = 0.078 * S;
    const rims = [torus([-0.031 * S, ey, ez], 0.0185, 0.0022, Math.PI / 2, 1.2, 1), torus([0.031 * S, ey, ez], 0.0185, 0.0022, Math.PI / 2, 1.2, 1)];
    const bridgeG = capsule([-0.011, ey + 0.004, ez], [0.011, ey + 0.004, ez], 0.0022);
    const temples = [capsule([-0.053 * S, ey + 0.004, ez + 0.004], [-0.074 * S, ey + 0.006, 0.0], 0.0022), capsule([0.053 * S, ey + 0.004, ez + 0.004], [0.074 * S, ey + 0.006, 0.0], 0.0022)];
    const gD = (x, y, z) => Math.min(rims[0](x, y, z), rims[1](x, y, z), bridgeG(x, y, z), temples[0](x, y, z), temples[1](x, y, z));
    parts.push(buildPart({ layers: [{ d: T(gD), region: REGION.BLACK, mat: MAT.PLASTIC }], sources, bounds: { min: [H0[0] - 0.09, H0[1] + 0.04, H0[2] - 0.14], max: [H0[0] + 0.09, H0[1] + 0.11, H0[2] + 0.02] }, h: Math.min(h * 0.5, 0.0028), opt: OPT.GLASSES, rigid: B.head }));
  }
  if (style === 'beanie' && (hero || lod === 0)) {
    const pom = (x, y, z) => sphere(0, 0.205, 0.012, 0.03)(x, y, z) + noisy(x, y, z, 0.004, 120);
    parts.push(buildPart({ layers: [{ d: T(pom), region: REGION.ACC, mat: MAT.KNIT, shade: 0.9 }], sources, bounds: { min: [H0[0] - 0.05, H0[1] + 0.16, H0[2] - 0.04], max: [H0[0] + 0.05, H0[1] + 0.25, H0[2] + 0.06] }, h: Math.min(h, 0.008), opt: OPT.POMPOM, rigid: B.head }));
  }
  return heroCards ? { parts, rig, cards: heroCards } : { parts, rig };
}

// ---------------------------------------------------------------- face texture
// 512x512, 2x2 variants: 0 male, 1 male stubble, 2 female, 3 elder. Front projection of head-local
// x in [-0.075, 0.075], y in [-0.045, 0.145].
//   R: skin darkening (lash lines, creases, nostrils, mouth line) / iris brightness on eyes
//   G: hair-colour mask (brows, stubble)   B: lip / blush mask   A: eye code (pupil .1, iris .5, sclera 1)
let _faceTex = null;
export function faceTexture() {
  if (_faceTex) return _faceTex;
  const N = 512, half = 256;
  const data = new Uint8Array(N * N * 4);
  const g = (v, s) => Math.exp(-(v * v) / (s * s));
  for (let variant = 0; variant < 4; variant++) {
    const ox = (variant % 2) * half, oy = Math.floor(variant / 2) * half;
    const fem = variant === 2, elder = variant === 3, stubble = variant === 1;
    for (let j = 0; j < half; j++) {
      for (let i = 0; i < half; i++) {
        const x = ((i + 0.5) / half) * 0.15 - 0.075;
        const y = ((j + 0.5) / half) * 0.19 - 0.045;
        const ax = Math.abs(x);
        let R = 0, G = 0, Bm = 0, A = 1;
        // eyes
        const dx = ax - 0.031, dy = y - 0.077;
        const r = Math.hypot(dx, dy);
        const ang = Math.atan2(dy, dx);
        if (r < 0.0025) A = 0.08;
        else if (r < 0.0063) {
          A = 0.5;
          R = 0.55 + 0.35 * Math.sin(ang * 23 + r * 900) * 0.5 + (r > 0.0055 ? -0.4 : 0); // fibres + limbal ring
        }
        // lash lines
        const w = 0.0148;
        if (Math.abs(dx) < w + 0.004) {
          const e = clamp(1 - (dx / w) ** 2, 0, 1);
          const yu = 0.077 + 0.004 * e + (fem ? 0.0006 : 0);
          const yl = 0.077 - 0.0054 * e;
          const fade = smoothstep(w + 0.004, w - 0.002, Math.abs(dx));
          R += (fem ? 1.0 : 0.95) * g(y - yu, fem ? 0.0019 : 0.0018) * fade;
          R += 0.3 * g(y - (yu + 0.0022), 0.0018) * fade; // upper-lid shadow
          if (fem) R += 0.6 * g(y - (yu - 0.0008 + (dx - w) * -0.25), 0.0012) * smoothstep(w - 0.004, w + 0.004, dx) * (dx > 0 ? 1 : 0);
          R += 0.28 * g(y - yl, 0.001) * fade;
          R += (elder ? 0.32 : 0.16) * g(y - (yu + 0.005), 0.0016) * fade;
          R += 0.04 * g(dx, 0.012) * g(y - (0.077 - 0.011), 0.005);
        }
        if (elder) {
          // crow's feet + forehead lines + under-eye bags
          if (dx > 0.012 && dx < 0.03) R += 0.18 * (0.5 + 0.5 * Math.sin((dy + dx * 0.4) * 900)) * g(dy, 0.008) * smoothstep(0.012, 0.018, dx);
          for (const fy of [0.114, 0.123, 0.132]) R += 0.2 * g(y - fy - ax * ax * 3, 0.0012) * smoothstep(0.05, 0.02, ax);
          R += 0.18 * g(dx, 0.01) * g(y - 0.064, 0.0025);
        }
        // eye sockets: a broad soft shadow so the eyes read as dark shapes from a distance
        R += 0.24 * g(dx + 0.001, 0.017) * g(dy + 0.0005, 0.0085);
        // nostrils + nose shading (sides of the bridge, shadow under the tip)
        R += 0.85 * g(ax - 0.0072, 0.003) * g(y - 0.0412, 0.0017);
        R += 0.16 * g(ax - 0.0135, 0.0035) * g(y - 0.064, 0.014);
        R += 0.26 * g(x, 0.011) * g(y - 0.0368, 0.0032);
        // cheekbone hollows, jawline and under-lip shadow give the face its planes
        R += 0.12 * g(ax - 0.05, 0.011) * g(y - 0.034, 0.011);
        R += 0.14 * g(y - (-0.031 + ax * 0.35), 0.0055) * smoothstep(0.026, 0.05, ax);
        R += 0.2 * g(ax, 0.013) * g(y + 0.0035, 0.0028);
        // mouth line & corners
        if (ax < 0.027) R += 0.75 * g(y - 0.0115, 0.0015) * smoothstep(0.027, 0.017, ax);
        R += 0.25 * g(ax - 0.022, 0.0025) * g(y - 0.011, 0.003);
        // nasolabial folds
        {
          const t = clamp((0.042 - y) / 0.034, 0, 1);
          const fx = 0.0175 + t * 0.0095;
          R += (elder ? 0.35 : 0.12) * g(ax - fx, 0.0018) * (y < 0.044 && y > 0.006 ? 1 : 0);
        }
        // brows
        {
          const bx = ax - 0.011;
          if (bx > -0.002 && bx < 0.043) {
            const tt = clamp(bx / 0.04, 0, 1);
            const yc = 0.0972 + (fem ? 0.009 : 0.006) * Math.sin(Math.PI * Math.min(tt * (fem ? 1.25 : 1.1), 1)) - tt * 0.002;
            const th = (fem ? 0.0036 : 0.0062) * (1 - 0.45 * tt) + 0.001;
            const hair = 0.75 + 0.25 * Math.sin(i * 1.7 + j * 0.9);
            G = Math.max(G, smoothstep(th, th * 0.55, Math.abs(y - yc)) * smoothstep(-0.002, 0.003, bx) * smoothstep(0.044, 0.036, bx) * hair * (elder ? 0.7 : 1));
          }
        }
        // stubble
        if (stubble || elder) {
          const jaw = smoothstep(0.042, 0.03, y + ax * 0.15) * smoothstep(-0.05, -0.035, y) * smoothstep(0.068, 0.05, ax);
          const lipHole = g(ax, 0.022) * g(y - 0.011, 0.007);
          const st = jaw * (1 - lipHole) * (0.75 + 0.25 * Math.sin(i * 12.9898 + j * 78.233));
          G = Math.max(G, st * (stubble ? 0.42 : 0.12));
        }
        // lips
        {
          const top = 0.0115 + (fem ? 0.0095 : 0.0082) * clamp(1 - (x / 0.021) ** 2, 0, 1) - 0.0012 * g(ax, 0.004);
          const bot = 0.0115 - (fem ? 0.0105 : 0.0092) * clamp(1 - (x / 0.0195) ** 2, 0, 1);
          const inLip = smoothstep(0.0012, -0.0008, Math.max(y - top, bot - y)) * smoothstep(0.023, 0.018, ax);
          Bm = Math.max(Bm, inLip);
          Bm = Math.max(Bm, (fem ? 0.17 : 0.08) * g(ax - 0.044, 0.02) * g(y - 0.047, 0.017));
          Bm = Math.max(Bm, 0.06 * g(x, 0.012) * g(y - 0.048, 0.008)); // nose tip warmth
        }
        const o = ((oy + j) * N + ox + i) * 4;
        data[o] = clamp(R, 0, 1) * 255;
        data[o + 1] = clamp(G, 0, 1) * 255;
        data[o + 2] = clamp(Bm, 0, 1) * 255;
        data[o + 3] = clamp(A, 0, 1) * 255;
      }
    }
  }
  const tex = new THREE.DataTexture(data, N, N, THREE.RGBAFormat);
  tex.magFilter = THREE.LinearFilter;
  tex.minFilter = THREE.LinearMipmapLinearFilter;
  tex.generateMipmaps = true;
  tex.wrapS = tex.wrapT = THREE.ClampToEdgeWrapping;
  tex.needsUpdate = true;
  _faceTex = tex;
  return tex;
}

// ---------------------------------------------------------------- fabric detail texture
// 256x256 tiling: R fibre noise, G twill (denim), B knit rib, A plain weave.
let _fabTex = null;
export function fabricTexture() {
  if (_fabTex) return _fabTex;
  const N = 256;
  const data = new Uint8Array(N * N * 4);
  const vn = (x, y, p) => {
    // periodic value noise
    const xi = Math.floor(x), yi = Math.floor(y);
    const xf = x - xi, yf = y - yi;
    const hsh = (a, b) => {
      a = ((a % p) + p) % p;
      b = ((b % p) + p) % p;
      let h = Math.imul(a, 374761393) ^ Math.imul(b, 668265263);
      h = Math.imul(h ^ (h >>> 13), 1274126177);
      return ((h ^ (h >>> 16)) >>> 0) / 4294967296;
    };
    const u = xf * xf * (3 - 2 * xf), v = yf * yf * (3 - 2 * yf);
    const a = hsh(xi, yi), b = hsh(xi + 1, yi), c = hsh(xi, yi + 1), d = hsh(xi + 1, yi + 1);
    return a + (b - a) * u + (c - a) * v + (a - b - c + d) * u * v;
  };
  for (let j = 0; j < N; j++) {
    for (let i = 0; i < N; i++) {
      let n = 0, amp = 0.5, f = 8, norm = 0;
      for (let o = 0; o < 5; o++) {
        n += amp * vn((i / N) * f, (j / N) * f, f);
        norm += amp;
        amp *= 0.5;
        f *= 2;
      }
      n /= norm;
      const tw = 0.5 + 0.5 * Math.sin(((i + j) / 4) * Math.PI * 2 + vn(i / 16, j / 16, 16) * 2.5);
      const twill = tw * (0.75 + 0.25 * vn(i / 2, j / 64 * 8, 128)) + (vn(i / 3, j / 1.5, 85) > 0.82 ? 0.25 : 0);
      const u = (i % 8) / 8, v = (j % 8) / 8;
      const rib = Math.pow(Math.sin(u * Math.PI), 0.7);
      const stitch = 0.6 + 0.4 * Math.sin((v + Math.abs(u - 0.5) * 0.6) * Math.PI * 2);
      const knit = rib * stitch;
      const weave = 0.5 + 0.25 * Math.sin((i / 3) * Math.PI) * Math.sign(Math.sin((j / 3) * Math.PI)) + 0.25 * Math.sin((j / 3) * Math.PI) * Math.sign(Math.sin((i / 3) * Math.PI + Math.PI / 2));
      const o = (j * N + i) * 4;
      data[o] = clamp(n, 0, 1) * 255;
      data[o + 1] = clamp(twill, 0, 1) * 255;
      data[o + 2] = clamp(knit, 0, 1) * 255;
      data[o + 3] = clamp(weave, 0, 1) * 255;
    }
  }
  const tex = new THREE.DataTexture(data, N, N, THREE.RGBAFormat);
  tex.wrapS = tex.wrapT = THREE.RepeatWrapping;
  tex.magFilter = THREE.LinearFilter;
  tex.minFilter = THREE.LinearMipmapLinearFilter;
  tex.generateMipmaps = true;
  tex.needsUpdate = true;
  _fabTex = tex;
  return tex;
}
