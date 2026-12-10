import * as THREE from 'three';
import { Geo } from './geo.js';
import { LRV } from './corridors.js';
import { PANTO_BASE, PANTO_H0 } from './lines.js';
import { col } from './track.js';
import { RNG } from '../core/rng.js';

// Generic modern low-floor articulated light-rail vehicle (original design). A car is two body
// sections on a centre articulation; every section is the same instanced model:
//   section-local frame: x right, y up from the rail head, -z = the section's cab end (nose at
//   z = -11.3), articulation pivot at z = 0 (half a bellows from -0.32 to 0).
// LOD0 (hero): shell with real window and door openings, plug doors (animated), cab with console,
// lit interior (floor, linings, ceiling light strips, seats, stanchions, posters), up to 12
// passengers per section (occupancy bitmask), bogies with wheels, roof equipment, single-arm
// pantograph (height per instance), head / tail / marker lights, amber LED destination displays.
// LOD1: closed shell + painted windows, simplified bogies and pantograph. Shadows come from a box
// proxy per section (shadow pass only).
//
// Per-instance attributes: aI0 = (dissolve, doors open on local +x, doors open on local -x,
// pantograph head height above PANTO_BASE or -1), aI1 = (lights: 0 coupled / 1 leading / 2 trailing,
// destination row, passenger bitmask, number row).

const W = LRV.width / 2; // 1.345
const NOSE = -11.3, CAB = -9.75, END = -0.32;
const FLOOR = 0.36, WIN0 = 1.13, WIN1 = 2.33, CEIL = 2.62;
const DOORS = [[-9.5, -8.2], [-3.95, -2.65]];
const WINDOWS = [[-8.0, -6.2], [-6.0, -4.15], [-2.45, -0.55]];
const PANTO_Z = -5.3;

// cross-section half profile (x, y), bottom -> roof crown
const PROF0 = [[1.3, 0.3], [1.335, 0.36], [1.345, 0.6], [1.345, 0.9], [1.345, 1.13], [1.343, 1.18], [1.334, 1.7], [1.32, 2.33], [1.296, 2.7], [1.29, 2.75], [1.24, 2.95], [1.12, 3.12], [0.85, 3.23], [0.42, 3.28], [0, 3.29]];
const yIdx = (y) => PROF0.findIndex((p) => Math.abs(p[1] - y) < 1e-6);
// raked front: z of the nose face at height y
const ZF = [[0.3, -11.12], [0.36, -11.2], [0.6, -11.3], [0.9, -11.3], [1.13, -11.26], [1.18, -11.24], [1.7, -11.07], [2.33, -10.85], [2.7, -10.72], [2.75, -10.7], [2.95, -10.58], [3.12, -10.42], [3.23, -10.25], [3.28, -10.1], [3.29, -10.0]];
const zf = (y) => {
  for (let i = 1; i < ZF.length; i++) if (y <= ZF[i][0]) return ZF[i - 1][1] + ((ZF[i][1] - ZF[i - 1][1]) * (y - ZF[i - 1][0])) / (ZF[i][0] - ZF[i - 1][0]);
  return ZF[ZF.length - 1][1];
};
const NOSE_RINGS = [[0, 1], [0.4, 0.995], [0.65, 0.982], [0.82, 0.958], [0.92, 0.925], [0.975, 0.88], [1, 0.82]];

const ATTRS = ['aMat', 'aAnim'];
// aMat = (roughness, metalness, zone: 0 vertex colour / 1 livery / 3 atlas / 4 number / 5 interior-lit, glow type)
const LIV = [0.3, 0.12, 1, 0];
const paintM = (r = 0.5, m = 0.1, zone = 0, glow = 0) => [r, m, zone, glow];
const NOANIM = [0, 0, 0, 0];

/** Profile normal (right side) at index i. */
function profN(P, i) {
  const a = P[Math.max(0, i - 1)], b = P[Math.min(P.length - 1, i + 1)];
  const dx = b[0] - a[0], dy = b[1] - a[1], l = Math.hypot(dx, dy) || 1;
  return [dy / l, -dx / l];
}

/** Side wall panel between profile indices i0..i1 over z in [za, zb] on side sx (+1 / -1). */
function sidePanel(g, sx, i0, i1, za, zb, inset = 0) {
  for (let i = i0; i < i1; i++) {
    const p = PROF0[i], q = PROF0[i + 1];
    const np = profN(PROF0, i), nq = profN(PROF0, i + 1);
    const A = [sx * (p[0] - inset), p[1], za], B = [sx * (p[0] - inset), p[1], zb], C = [sx * (q[0] - inset), q[1], zb], D = [sx * (q[0] - inset), q[1], za];
    const NA = [sx * np[0], np[1], 0], NB = NA, NC = [sx * nq[0], nq[1], 0], ND = NC;
    g.quadN(A, B, C, D, NA, NB, NC, ND, [[za, p[1]], [zb, p[1]], [zb, q[1]], [za, q[1]]]);
  }
}

function buildShell(g, glass, { lod = 0 } = {}) {
  const sides = [1, -1];
  // ---------------------------------------------------------------- saloon (prismatic part)
  g.color(1, 1, 1).set('aMat', LIV).set('aAnim', NOANIM);
  const iW0 = yIdx(WIN0), iW1 = yIdx(WIN1), iTop = PROF0.length - 1;
  if (lod === 0) {
    const lower = [[CAB, DOORS[0][0]], [DOORS[0][1], DOORS[1][0]], [DOORS[1][1], END]];
    const pillars = [[CAB, DOORS[0][0]], [DOORS[0][1], WINDOWS[0][0]], [WINDOWS[0][1], WINDOWS[1][0]], [WINDOWS[1][1], DOORS[1][0]], [DOORS[1][1], WINDOWS[2][0]], [WINDOWS[2][1], END]];
    for (const sx of sides) {
      for (const [a, b] of lower) sidePanel(g, sx, 0, iW0, a, b);
      for (const [a, b] of pillars) sidePanel(g, sx, iW0, iW1, a, b);
      sidePanel(g, sx, iW1, iTop, CAB, END);
      // window glass (inset), with dark rubber reveals
      for (const [a, b] of WINDOWS) {
        glass.set('aAnim', NOANIM);
        sidePanel(glass, sx, iW0, iW1, a, b, 0.022);
        g.color(col(0.05, 0.05, 0.05)).set('aMat', paintM(0.6, 0));
        for (const z of [a, b]) {
          const x0 = sx * 1.3, x1 = sx * 1.345;
          g.quadN([x0, WIN0, z], [x1, WIN0, z], [x1, WIN1, z], [x0, WIN1, z], [0, 0, z === a ? 1 : -1]);
        }
        for (const y of [WIN0, WIN1]) {
          const x0 = sx * 1.3, x1 = sx * (y === WIN0 ? 1.345 : 1.32);
          g.quadN([x0, y, a], [x1, y, a], [x1, y, b], [x0, y, b], [0, y === WIN0 ? 1 : -1, 0]);
        }
        g.color(1, 1, 1).set('aMat', LIV);
      }
      // door frames (reveals)
      g.color(col(0.08, 0.08, 0.08)).set('aMat', paintM(0.55, 0.2));
      for (const [a, b] of DOORS) {
        for (const z of [a, b]) {
          const x0 = sx * 1.25, x1 = sx * 1.345;
          g.quadN([x0, FLOOR - 0.02, z], [x1, FLOOR - 0.02, z], [x1, WIN1, z], [x0, WIN1, z], [0, 0, z === a ? 1 : -1]);
        }
        g.quadN([sx * 1.25, WIN1, a], [sx * 1.32, WIN1, a], [sx * 1.32, WIN1, b], [sx * 1.25, WIN1, b], [0, -1, 0]);
        // threshold with a yellow edge
        g.color(col(0.75, 0.6, 0.08)).set('aMat', paintM(0.6, 0, 5));
        g.quadN([sx * 1.18, FLOOR, a], [sx * 1.33, FLOOR, a], [sx * 1.33, FLOOR, b], [sx * 1.18, FLOOR, b], [0, 1, 0]);
        g.color(col(0.08, 0.08, 0.08)).set('aMat', paintM(0.55, 0.2));
        g.quadN([sx * 1.33, FLOOR, a], [sx * 1.33, FLOOR, b], [sx * 1.33, 0.3, b], [sx * 1.33, 0.3, a], [sx, 0, 0]);
      }
      g.color(1, 1, 1).set('aMat', LIV);
    }
  } else {
    for (const sx of sides) sidePanel(g, sx, 0, iTop, CAB, END);
  }
  // underside
  g.color(col(0.08, 0.08, 0.09)).set('aMat', paintM(0.8, 0.2));
  g.quadN([-1.3, 0.3, CAB], [1.3, 0.3, CAB], [1.3, 0.3, END], [-1.3, 0.3, END], [0, -1, 0]);
  // body end at the articulation (dark, mostly hidden by the bellows)
  g.color(col(0.12, 0.12, 0.13)).set('aMat', paintM(0.7, 0.2));
  for (let i = 0; i < PROF0.length - 1; i++) {
    const p = PROF0[i], q = PROF0[i + 1];
    g.quadN([-p[0], p[1], END], [p[0], p[1], END], [q[0], q[1], END], [-q[0], q[1], END], [0, 0, 1]);
  }

  // ---------------------------------------------------------------- nose (loft + raked face)
  g.color(1, 1, 1).set('aMat', LIV);
  const ring = (e, w) => {
    const pts = [];
    for (let i = 0; i < PROF0.length; i++) {
      const [x, y] = PROF0[i];
      pts.push([-x * w, y, CAB + (zf(y) - CAB) * e]);
    }
    for (let i = PROF0.length - 2; i >= 0; i--) {
      const [x, y] = PROF0[i];
      pts.push([x * w, y, CAB + (zf(y) - CAB) * e]);
    }
    return pts;
  };
  const rings = NOSE_RINGS.map(([e, w]) => ring(e, w));
  g.grid(rings, [0, 1.7, -9.4]);
  // front face strips between profile rows; windscreen rows go to glass
  const wsA = yIdx(1.18), wsB = yIdx(2.7);
  const wF = NOSE_RINGS[NOSE_RINGS.length - 1][1];
  const fp = (i, sx) => [sx * PROF0[i][0] * wF, PROF0[i][1], zf(PROF0[i][1])];
  for (let i = 0; i < PROF0.length - 1; i++) {
    const A = fp(i, -1), B = fp(i, 1), C = fp(i + 1, 1), D = fp(i + 1, -1);
    // normal = (B - A) x (D - A), pointing forward (-z)
    const e1 = [B[0] - A[0], B[1] - A[1], B[2] - A[2]], e2 = [D[0] - A[0], D[1] - A[1], D[2] - A[2]];
    let n = [e1[1] * e2[2] - e1[2] * e2[1], e1[2] * e2[0] - e1[0] * e2[2], e1[0] * e2[1] - e1[1] * e2[0]];
    const nl = Math.hypot(...n) || 1;
    n = n.map((v) => v / nl);
    if (n[2] > 0) n = n.map((v) => -v);
    if (i >= wsA && i < wsB) {
      if (lod === 0) {
        glass.set('aAnim', NOANIM);
        glass.quadN(A, B, C, D, n);
        continue;
      }
      g.color(col(0.03, 0.04, 0.045)).set('aMat', paintM(0.08, 0.3));
      g.quadN(A, B, C, D, n);
      g.color(1, 1, 1).set('aMat', LIV);
      continue;
    }
    g.quadN(A, B, C, D, n);
  }
  // windscreen: black glazing frame (rubber gasket + bonded frit band), two-piece screen with a
  // centre pillar, two pantograph wipers parked at the bottom (LOD0)
  if (lod === 0) {
    const yA = 1.18, yB = 2.7;
    const fz = (y) => zf(y) - 0.012;
    const xw = (y) => PROF0[yIdx(y)] ? PROF0[yIdx(y)][0] * wF : 1.2;
    const strip = (x0, x1, y0, y1, dz = 0) => g.quadN([x0, y0, fz(y0) - dz], [x1, y0, fz(y0) - dz], [x1, y1, fz(y1) - dz], [x0, y1, fz(y1) - dz], [0, 0.35, -1]);
    g.color(col(0.025, 0.025, 0.028)).set('aMat', paintM(0.35, 0.05));
    // frit band along the bottom and the top of the glass, gasket down both sides
    strip(-xw(yA), xw(yA), yA, yA + 0.09);
    strip(-xw(yB), xw(yB), yB - 0.12, yB);
    for (const sx of [-1, 1]) {
      const rows = [];
      for (let i = yIdx(yA); i <= yIdx(yB); i++) rows.push(PROF0[i]);
      for (let k = 0; k < rows.length - 1; k++) {
        const [x0, y0] = rows[k], [x1, y1] = rows[k + 1];
        const o0 = sx * x0 * wF, o1 = sx * x1 * wF, i0 = o0 - sx * 0.075, i1 = o1 - sx * 0.075;
        const P = (x, y) => [x, y, fz(y)];
        if (sx > 0) g.quadN(P(i0, y0), P(o0, y0), P(o1, y1), P(i1, y1), [0, 0.35, -1]);
        else g.quadN(P(o0, y0), P(i0, y0), P(i1, y1), P(o1, y1), [0, 0.35, -1]);
      }
    }
    strip(-0.035, 0.035, yA, yB);
    // wipers: arm + blade from a spindle low on each half of the screen, parked leaning inboard
    g.color(col(0.04, 0.04, 0.045)).set('aMat', paintM(0.5, 0.3));
    for (const sx of [-1, 1]) {
      const px = sx * 0.62, py = yA + 0.06;
      g.cyl([px, py, fz(py) - 0.02], [px, py, fz(py) - 0.06], 0.03, 6); // spindle cap
      const ang = sx > 0 ? 2.55 : 0.59; // parked: arm along the bottom of its half, tip inboard
      const L = 0.62, tx = px + Math.cos(ang) * L, ty = py + Math.sin(ang) * L * 0.25 + 0.02;
      g.cyl([px, py, fz(py) - 0.035], [tx, ty, fz(ty) - 0.035], 0.012, 4, false);
      // blade
      g.cyl([px + (tx - px) * 0.15, py + 0.012, fz(py) - 0.025], [tx + (tx - px) * 0.08, ty + 0.012, fz(ty) - 0.025], 0.009, 4, false);
    }
    // exterior mirror / camera arms at the upper cab corners
    for (const sx of [-1, 1]) {
      const y = 2.38, z = -10.55;
      const xb = sx * 1.3;
      g.color(col(0.06, 0.06, 0.065)).set('aMat', paintM(0.4, 0.3));
      g.cyl([xb, y, z], [sx * 1.52, y + 0.05, z - 0.18], 0.022, 6);
      g.box(Math.min(sx * 1.49, sx * 1.6), y - 0.17, z - 0.27, Math.max(sx * 1.49, sx * 1.6), y + 0.15, z - 0.15); // housing
      g.color(col(0.25, 0.3, 0.32)).set('aMat', paintM(0.05, 0.9));
      g.quadN([sx * 1.495, y - 0.15, z - 0.14], [sx * 1.595, y - 0.15, z - 0.14], [sx * 1.595, y + 0.13, z - 0.14], [sx * 1.495, y + 0.13, z - 0.14], [0, 0, 1]); // glass (rear face)
    }
  }
  // headlights (glow 1), tail lights (glow 2), marker lights (glow 7), destination display (glow 4)
  const lamp = (x, y, w, h, glow, r = [0.12, 0]) => {
    const z = zf(y) - 0.008;
    g.color(col(0.9, 0.9, 0.88)).set('aMat', [r[0], r[1], 0, glow]);
    g.quadN([x - w, y - h, z + 0.004], [x + w, y - h, z + 0.004], [x + w, y + h, z - 0.004], [x - w, y + h, z - 0.004], [0, 0.25, -1]);
  };
  for (const sx of [-1, 1]) {
    lamp(sx * 0.86, 0.78, 0.13, 0.055, 1);
    lamp(sx * 1.06, 0.78, 0.05, 0.055, 2);
    lamp(sx * 0.78, 2.9, 0.05, 0.025, 7);
  }
  {
    const y0 = 2.77, y1 = 2.99, z0 = zf(y0) - 0.01, z1 = zf(y1) - 0.01;
    g.color(col(0.02, 0.02, 0.02)).set('aMat', [0.2, 0.1, 0, 4]);
    const n = [0, 0.4, -1];
    // uv 0..1 over the display (atlas row chosen per instance)
    g.quadN([0.62, y0, z0], [-0.62, y0, z0], [-0.62, y1, z1], [0.62, y1, z1], n, n, n, n, [[1, 0], [0, 0], [0, 1], [1, 1]].map(([u, v]) => [1 - u, v]));
  }
  // skirt, coupler cover and anticlimber
  g.color(col(0.09, 0.095, 0.1)).set('aMat', paintM(0.55, 0.3));
  const zs = zf(0.45);
  g.box(-1.1, 0.24, zs - 0.03, 1.1, 0.34, zs + 0.06); // skirt lip
  g.color(col(0.13, 0.135, 0.14)).set('aMat', paintM(0.45, 0.35));
  g.box(-0.62, 0.36, zs - 0.11, 0.62, 0.6, zs + 0.02); // coupler cover
  g.color(col(0.07, 0.07, 0.075)).set('aMat', paintM(0.5, 0.3));
  for (const y of [0.4, 0.47, 0.54]) g.box(-0.58, y, zs - 0.125, 0.58, y + 0.025, zs - 0.105); // anticlimber ribs
  g.color(col(0.85, 0.66, 0.05)).set('aMat', paintM(0.45, 0.2));
  for (const sx of [-1, 1]) g.box(sx > 0 ? 0.74 : -1.02, 0.36, zs - 0.035, sx > 0 ? 1.02 : -0.74, 0.44, zs - 0.025); // reflective chevrons
}

function buildInterior(g) {
  // floor, linings, ceiling, bulkhead, cab console
  g.set('aAnim', NOANIM);
  g.color(col(0.2, 0.22, 0.24)).set('aMat', paintM(0.75, 0, 5));
  g.quadN([-1.27, FLOOR, -9.62], [1.27, FLOOR, -9.62], [1.27, FLOOR, END], [-1.27, FLOOR, END], [0, 1, 0]);
  g.color(col(0.72, 0.73, 0.72)).set('aMat', paintM(0.6, 0, 5));
  for (const sx of [1, -1]) {
    g.quadN([sx * 1.29, FLOOR, -9.62], [sx * 1.29, FLOOR, END], [sx * 1.29, WIN0, END], [sx * 1.29, WIN0, -9.62], [-sx, 0, 0]);
    g.quadN([sx * 1.27, WIN1, -9.62], [sx * 1.27, WIN1, END], [sx * 1.1, CEIL, END], [sx * 1.1, CEIL, -9.62], [-sx * 0.8, -0.6, 0]);
  }
  g.color(col(0.86, 0.86, 0.84)).set('aMat', paintM(0.5, 0, 5));
  g.quadN([-1.1, CEIL, -9.62], [1.1, CEIL, -9.62], [1.1, CEIL, END], [-1.1, CEIL, END], [0, -1, 0]);
  // light strips (glow 3)
  g.color(col(1, 1, 1)).set('aMat', [0.3, 0, 5, 3]);
  for (const sx of [1, -1]) g.quadN([sx * 0.72, CEIL - 0.01, -9.4], [sx * 0.9, CEIL - 0.01, -9.4], [sx * 0.9, CEIL - 0.01, END - 0.1], [sx * 0.72, CEIL - 0.01, END - 0.1], [0, -1, 0]);
  // cab bulkhead (with a dark door) and console visible through the windscreen
  g.color(col(0.62, 0.63, 0.62)).set('aMat', paintM(0.55, 0, 5));
  g.quadN([-1.27, FLOOR, -9.62], [1.27, FLOOR, -9.62], [1.27, CEIL, -9.62], [-1.27, CEIL, -9.62], [0, 0, 1]);
  // cab side of the bulkhead: light panel with a darker door and its window
  g.color(col(0.2, 0.21, 0.215)).set('aMat', paintM(0.55, 0.05, 5));
  g.quadN([1.27, FLOOR, -9.64], [-1.27, FLOOR, -9.64], [-1.27, CEIL, -9.64], [1.27, CEIL, -9.64], [0, 0, -1]);
  g.color(col(0.2, 0.21, 0.22)).set('aMat', paintM(0.5, 0.1, 5));
  g.quadN([0.95, FLOOR, -9.65], [0.3, FLOOR, -9.65], [0.3, 2.15, -9.65], [0.95, 2.15, -9.65], [0, 0, -1]);
  g.color(col(0.06, 0.07, 0.07)).set('aMat', paintM(0.1, 0.2, 5));
  g.quadN([0.85, 1.3, -9.66], [0.4, 1.3, -9.66], [0.4, 1.95, -9.66], [0.85, 1.95, -9.66], [0, 0, -1]);
  // cab shell: floor, side linings and ceiling (the nose skin is single-sided)
  const zc0 = -11.0;
  g.color(col(0.16, 0.17, 0.18)).set('aMat', paintM(0.8, 0, 5));
  g.quadN([-1.25, FLOOR, zc0], [1.25, FLOOR, zc0], [1.25, FLOOR, -9.62], [-1.25, FLOOR, -9.62], [0, 1, 0]);
  g.color(col(0.22, 0.23, 0.235)).set('aMat', paintM(0.6, 0, 5));
  for (const sx of [1, -1]) g.quadN([sx * 1.26, FLOOR, -9.62], [sx * 1.2, FLOOR, zc0], [sx * 1.13, CEIL, -10.6], [sx * 1.2, CEIL, -9.62], [-sx, 0, 0]);
  g.color(col(0.3, 0.31, 0.31)).set('aMat', paintM(0.6, 0, 5));
  g.quadN([-1.13, CEIL, -10.6], [-1.2, CEIL, -9.62], [1.2, CEIL, -9.62], [1.13, CEIL, -10.6], [0, -1, 0]);
  g.quadN([-1.13, CEIL, -10.6], [1.13, CEIL, -10.6], [0.98, 2.75, zf(2.75) + 0.05], [-0.98, 2.75, zf(2.75) + 0.05], [0, -0.6, 0.8]);
  // sun visor and the driver's mirror housing
  g.color(col(0.08, 0.08, 0.09)).set('aMat', paintM(0.5, 0.1, 5));
  g.quadN([-1.1, 2.5, zf(2.5) + 0.1], [-0.2, 2.5, zf(2.5) + 0.1], [-0.2, 2.62, zf(2.62) + 0.15], [-1.1, 2.62, zf(2.62) + 0.15], [0, -1, 0]);
  // driver's desk: lower body, sloped instrument panel with two displays, master controller on
  // the left, a raised hood over the displays; driver's seat behind it
  g.color(col(0.07, 0.075, 0.08)).set('aMat', paintM(0.55, 0.15, 5));
  g.box(-1.1, FLOOR, -10.95, 1.1, 0.92, -10.45);
  const dash = (x0, x1, yA, zA, yB, zB) => g.quadN([x0, yA, zA], [x1, yA, zA], [x1, yB, zB], [x0, yB, zB], [0, 0.85, 0.5]);
  g.color(col(0.1, 0.105, 0.11)).set('aMat', paintM(0.6, 0.1, 5));
  dash(-1.1, 1.1, 0.92, -10.45, 1.12, -10.9);
  g.color(col(0.05, 0.05, 0.055)).set('aMat', paintM(0.4, 0.1, 5));
  g.box(-0.55, 1.08, -10.92, 0.45, 1.2, -10.78); // display hood
  g.color(col(0.25, 0.55, 0.75)).set('aMat', [0.3, 0, 0, 3]);
  dash(-0.5, -0.06, 0.985, -10.6, 1.07, -10.77); // displays
  g.color(col(0.35, 0.7, 0.4)).set('aMat', [0.3, 0, 0, 3]);
  dash(0.0, 0.4, 0.985, -10.6, 1.07, -10.77);
  g.color(col(0.12, 0.12, 0.13)).set('aMat', paintM(0.5, 0.4, 5));
  g.box(-0.95, 0.92, -10.62, -0.7, 0.99, -10.42); // controller quadrant
  g.cyl([-0.82, 0.99, -10.52], [-0.82, 1.1, -10.56], 0.014, 5);
  g.color(col(0.75, 0.1, 0.08)).set('aMat', paintM(0.4, 0.1, 5));
  g.cyl([-0.82, 1.1, -10.56], [-0.82, 1.13, -10.57], 0.028, 6); // knob
  g.color(col(0.1, 0.1, 0.11)).set('aMat', paintM(0.6, 0, 5));
  g.box(-0.35, 0.4, -10.25, 0.25, 0.72, -9.75); // driver seat base
  g.box(-0.3, 0.72, -9.88, 0.2, 1.5, -9.74); // backrest
  // the operator (drawn in the leading cab only: aAnim.z = 4)
  {
    g.set('aAnim', [0, 0, 4, 0]);
    const x = -0.05, skin = col(0.78, 0.58, 0.44), shirt = col(0.14, 0.2, 0.32), trousers = col(0.08, 0.09, 0.12), hair = col(0.12, 0.09, 0.07);
    g.set('aMat', paintM(0.85, 0, 5));
    g.color(trousers);
    for (const sx of [-1, 1]) {
      g.box(x + sx * 0.11 - 0.075, 0.72, -10.4, x + sx * 0.11 + 0.075, 0.86, -9.9); // thighs
      g.box(x + sx * 0.11 - 0.065, FLOOR, -10.5, x + sx * 0.11 + 0.065, 0.74, -10.36); // shins
    }
    g.color(shirt);
    g.cyl([x, 0.8, -9.97], [x, 1.32, -10.02], [0.17, 0.2], 8, false); // torso
    g.cyl([x, 1.32, -10.02], [x, 1.39, -10.02], [0.2, 0.08], 8, false); // shoulders
    for (const sx of [-1, 1]) {
      g.cyl([x + sx * 0.21, 1.3, -10.02], [x + sx * 0.22, 1.05, -10.2], [0.055, 0.047], 5, false); // upper arm
      g.cyl([x + sx * 0.22, 1.05, -10.2], [x + sx * 0.18, 1.04, -10.5], [0.047, 0.04], 5, false); // forearm
    }
    g.color(skin);
    for (const sx of [-1, 1]) g.cyl([x + sx * 0.18, 1.04, -10.5], [x + sx * 0.17, 1.03, -10.6], 0.04, 4, false);
    g.cyl([x, 1.36, -10.03], [x, 1.45, -10.04], 0.05, 6, false);
    g.cyl([x, 1.44, -10.05], [x, 1.54, -10.06], [0.075, 0.1], 8, false);
    g.cyl([x, 1.54, -10.06], [x, 1.66, -10.06], [0.1, 0.035], 8, true);
    g.color(hair);
    g.cyl([x, 1.57, -10.04], [x, 1.68, -10.04], [0.106, 0.04], 8, true);
    g.set('aAnim', NOANIM);
  }
  // seats (pairs facing each other), stanchions, grab rails
  const seat = (x0, x1, z, facing) => {
    g.color(col(0.12, 0.33, 0.27)).set('aMat', paintM(0.9, 0, 5));
    g.box(x0, 0.76, z - 0.22, x1, 0.84, z + 0.22);
    const bz = z + facing * 0.22;
    g.box(x0, 0.84, Math.min(bz, bz + facing * 0.07), x1, 1.42, Math.max(bz, bz + facing * 0.07));
    g.color(col(0.25, 0.26, 0.27)).set('aMat', paintM(0.5, 0.6, 5));
    g.box(x0 + 0.05, FLOOR, z - 0.12, x1 - 0.05, 0.76, z + 0.12);
  };
  const bays = [[-8.05, -4.2], [-2.45, -0.6]];
  for (const [a, b] of bays) {
    const n = Math.floor((b - a) / 0.86);
    for (let k = 0; k < n; k++) {
      const z = a + 0.43 + k * 0.86;
      const facing = k % 2 === 0 ? -1 : 1; // back to back pairs
      for (const sx of [1, -1]) seat(sx > 0 ? 0.38 : -1.25, sx > 0 ? 1.25 : -0.38, z, facing);
    }
  }
  g.color(col(0.92, 0.75, 0.1)).set('aMat', paintM(0.35, 0.3, 5));
  for (const z of [-8.1, -6.1, -4.1, -2.5, -1.2]) for (const x of [0.36, -0.36]) g.cyl([x, FLOOR, z], [x, CEIL, z], 0.018, 6, false);
  for (const x of [0.36, -0.36]) g.cyl([x, CEIL - 0.08, -9.4], [x, CEIL - 0.08, END - 0.1], 0.016, 5, false);
  // posters above the windows (atlas zone 3)
  for (const [i, z0] of [[0, -7.7], [1, -5.6], [2, -2.2], [3, -7.0]]) {
    const sx = i % 2 ? -1 : 1;
    const u0 = (i % 4) * 0.25;
    g.color(1, 1, 1).set('aMat', [0.6, 0, 3, 0]);
    g.quadN([sx * 1.255, 2.36, z0], [sx * 1.255, 2.36, z0 + 0.5], [sx * 1.15, 2.6, z0 + 0.5], [sx * 1.15, 2.6, z0], [-sx, -0.5, 0], [-sx, -0.5, 0], [-sx, -0.5, 0], [-sx, -0.5, 0], [[u0, 0.02], [u0 + 0.25, 0.02], [u0 + 0.25, 0.23], [u0, 0.23]]);
  }
}

/** Passenger slots (12 per section): standing near the doors, seated in the bays. */
function buildPassengers(g, rng) {
  const tones = [[0.93, 0.76, 0.62], [0.82, 0.6, 0.45], [0.62, 0.42, 0.3], [0.42, 0.28, 0.2], [0.95, 0.82, 0.7]];
  const cloth = [[0.12, 0.16, 0.3], [0.5, 0.1, 0.1], [0.15, 0.15, 0.15], [0.7, 0.68, 0.6], [0.2, 0.35, 0.25], [0.55, 0.42, 0.2], [0.3, 0.3, 0.38], [0.62, 0.3, 0.42]];
  const slots = [
    { x: 0.9, z: -7.6, seat: true, f: -1 }, { x: -0.8, z: -6.8, seat: true, f: 1 }, { x: 0.8, z: -5.2, seat: true, f: -1 }, { x: -0.9, z: -4.6, seat: true, f: 1 },
    { x: 0.85, z: -1.8, seat: true, f: -1 }, { x: -0.85, z: -0.9, seat: true, f: 1 },
    { x: 0.6, z: -8.85 }, { x: -0.5, z: -9.05 }, { x: 0.1, z: -6.5 }, { x: 0.55, z: -3.3 }, { x: -0.6, z: -3.1 }, { x: -0.05, z: -1.4 },
  ];
  slots.forEach((sl, k) => {
    g.set('aAnim', [0, 0, 0, k + 1]);
    const skin = col(...tones[rng.int(0, tones.length - 1)]);
    const top = col(...cloth[rng.int(0, cloth.length - 1)]);
    const legs = col(...cloth[rng.int(0, 3)]);
    const hair = col(...[[0.05, 0.04, 0.03], [0.25, 0.15, 0.08], [0.55, 0.45, 0.3], [0.12, 0.1, 0.09]][rng.int(0, 3)]);
    const h = rng.float(0.92, 1.06);
    g.set('aMat', paintM(0.85, 0, 5));
    // upper body shared by seated and standing figures: torso with rounded shoulders, arms, neck,
    // head (chin -> crown) and hair cap; `yh` = hip height, `hand` = where the hands rest
    const upper = (yh, len, hand) => {
      const ys = yh + len * h;
      const zf0 = sl.z + (sl.f || 0) * 0.04;
      g.color(top);
      g.cyl([sl.x, yh, zf0], [sl.x, ys, zf0], [0.155, 0.19], 8, false);
      g.cyl([sl.x, ys, zf0], [sl.x, ys + 0.07, zf0], [0.19, 0.08], 8, false);
      for (const sx of [-1, 1]) g.cyl([sl.x + sx * 0.2, ys - 0.02, zf0], [sl.x + sx * 0.19, hand[0], hand[1]], [0.055, 0.045], 5, false);
      g.color(skin);
      for (const sx of [-1, 1]) g.cyl([sl.x + sx * 0.19, hand[0], hand[1]], [sl.x + sx * 0.18, hand[0] - 0.08, hand[1]], 0.04, 4, false);
      g.cyl([sl.x, ys + 0.03, zf0], [sl.x, ys + 0.11, zf0], 0.05, 6, false);
      const yc = ys + 0.1;
      g.cyl([sl.x, yc, zf0], [sl.x, yc + 0.1, zf0], [0.07, 0.1], 8, false);
      g.cyl([sl.x, yc + 0.1, zf0], [sl.x, yc + 0.22, zf0], [0.1, 0.035], 8, true);
      g.color(hair);
      const zb = zf0 + (sl.f || 1) * 0.015;
      g.cyl([sl.x, yc + 0.13, zb], [sl.x, yc + 0.24, zb], [0.106, 0.04], 8, true);
    };
    if (sl.seat) {
      const y0 = 0.84;
      g.color(legs);
      const zk = sl.z - sl.f * 0.42; // knees
      g.box(sl.x - 0.16, FLOOR, zk - 0.07, sl.x + 0.16, y0 + 0.02, zk + 0.07); // shins
      g.box(sl.x - 0.17, y0, Math.min(sl.z - sl.f * 0.05, sl.z - sl.f * 0.42), sl.x + 0.17, y0 + 0.15, Math.max(sl.z - sl.f * 0.05, sl.z - sl.f * 0.42));
      upper(y0 + 0.1, 0.5, [y0 + 0.24, sl.z - sl.f * 0.3]);
    } else {
      const y0 = FLOOR;
      g.color(legs);
      for (const sx of [-1, 1]) g.cyl([sl.x + sx * 0.085, y0, sl.z], [sl.x + sx * 0.09, y0 + 0.84 * h, sl.z], [0.065, 0.085], 6, false);
      upper(y0 + 0.82 * h, 0.56, [y0 + 0.86 * h, sl.z]);
    }
  });
  g.set('aAnim', NOANIM);
}

/** Plug doors: two leaves per opening per side (aAnim: x side, y slide direction). */
function buildDoors(g, glass, lod) {
  for (const sx of [1, -1]) {
    for (const [a, b] of DOORS) {
      const m = (a + b) / 2;
      for (const [z0, z1, dir] of [[a, m - 0.01, -1], [m + 0.01, b, 1]]) {
        const anim = [sx, dir, 0, 0];
        g.set('aAnim', anim);
        // outer skin (livery) follows the body profile
        g.color(1, 1, 1).set('aMat', LIV);
        sidePanel(g, sx, 1, yIdx(WIN0), z0, z1, 0.005); // lower panel up to the window line
        // glass window in the leaf
        if (lod === 0) {
          glass.set('aAnim', anim);
          sidePanel(glass, sx, yIdx(WIN0), yIdx(WIN1), z0 + 0.06, z1 - 0.06, 0.012);
          g.color(col(0.06, 0.06, 0.06)).set('aMat', paintM(0.5, 0.2));
          // frame around the glass
          sidePanel(g, sx, yIdx(WIN0), yIdx(WIN1), z0, z0 + 0.06, 0.005);
          sidePanel(g, sx, yIdx(WIN0), yIdx(WIN1), z1 - 0.06, z1, 0.005);
        } else {
          g.color(col(0.05, 0.05, 0.06)).set('aMat', paintM(0.1, 0.3));
          sidePanel(g, sx, yIdx(WIN0), yIdx(WIN1), z0, z1, 0.005);
        }
        // inner face (grey) and the rubber leading edge
        g.color(col(0.55, 0.56, 0.56)).set('aMat', paintM(0.6, 0.1, 5));
        const xi = sx * 1.3;
        g.quadN([xi, 0.34, z0], [xi, 0.34, z1], [xi, WIN0, z1], [xi, WIN0, z0], [-sx, 0, 0]);
        g.color(col(0.03, 0.03, 0.03)).set('aMat', paintM(0.8, 0));
        const ze = dir < 0 ? z1 : z0;
        g.quadN([sx * 1.3, 0.34, ze], [sx * 1.345, 0.34, ze], [sx * 1.32, WIN1, ze], [sx * 1.3, WIN1, ze], [0, 0, -dir]);
      }
      // door indicator lights above the opening (glow 5 right / 6 left)
      g.set('aAnim', NOANIM);
      g.color(col(0.9, 0.6, 0.2)).set('aMat', [0.3, 0, 0, sx > 0 ? 5 : 6]);
      g.quadN([sx * 1.325, WIN1 + 0.06, m - 0.12], [sx * 1.325, WIN1 + 0.06, m + 0.12], [sx * 1.322, WIN1 + 0.11, m + 0.12], [sx * 1.322, WIN1 + 0.11, m - 0.12], [sx, 0, 0]);
    }
  }
  g.set('aAnim', NOANIM);
}

function buildRunningGear(g, lod) {
  const steel = col(0.2, 0.2, 0.21), dark = col(0.07, 0.07, 0.075), tread = col(0.55, 0.55, 0.56);
  const bogie = (zc, centre) => {
    g.set('aAnim', centre ? [0, 0, 3, 0] : NOANIM);
    g.color(dark).set('aMat', paintM(0.7, 0.4));
    g.box(-1.05, 0.22, zc - 1.25, -0.88, 0.5, zc + 1.25);
    g.box(0.88, 0.22, zc - 1.25, 1.05, 0.5, zc + 1.25);
    g.box(-0.88, 0.38, zc - 0.25, 0.88, 0.5, zc + 0.25);
    for (const dz of [-0.9, 0.9]) {
      for (const sx of [-1, 1]) {
        const x = sx * 0.75;
        g.color(steel).set('aMat', paintM(0.45, 0.85));
        g.cyl([x - sx * 0.06, 0.33, zc + dz], [x + sx * 0.07, 0.33, zc + dz], 0.33, lod === 0 ? 16 : 8);
        if (lod === 0) {
          g.color(tread).set('aMat', paintM(0.25, 0.95));
          g.cyl([x - sx * 0.065, 0.33, zc + dz], [x + sx * 0.075, 0.33, zc + dz], 0.335, 16, false);
          g.color(dark).set('aMat', paintM(0.7, 0.4));
          g.box(sx * 0.9, 0.2, zc + dz - 0.16, sx * 1.07, 0.46, zc + dz + 0.16); // axle box
        }
      }
    }
    if (lod === 0) {
      g.color(col(0.12, 0.12, 0.12)).set('aMat', paintM(0.85, 0));
      for (const sx of [-1, 1]) g.box(sx * 0.9 - 0.08, 0.5, zc - 0.5, sx * 0.9 + 0.08, 0.6, zc + 0.5); // secondary springs
    }
    g.set('aAnim', NOANIM);
  };
  bogie(-LRV.bogie, false);
  bogie(0, true);
  // skirt valances between the bogies (dark), cover the gap under the body sides
  g.color(dark).set('aMat', paintM(0.8, 0.2));
  for (const sx of [-1, 1]) g.quadN([sx * 1.29, 0.12, -6.2], [sx * 1.29, 0.12, -1.3], [sx * 1.29, 0.3, -1.3], [sx * 1.29, 0.3, -6.2], [sx, 0, 0]);
}

function buildRoof(g, lod) {
  // HVAC unit and converter box (rounded boxes), cables to the pantograph
  g.set('aAnim', NOANIM);
  g.color(col(0.62, 0.64, 0.64)).set('aMat', paintM(0.45, 0.4));
  g.box(-0.85, 3.25, -2.9, 0.85, 3.6, -0.9);
  g.box(-0.7, 3.25, -9.2, 0.7, 3.5, -7.4);
  if (lod === 0) {
    g.color(col(0.2, 0.21, 0.22)).set('aMat', paintM(0.6, 0.3));
    for (let k = 0; k < 4; k++) g.box(-0.62 + k * 0.32, 3.601, -2.6, -0.42 + k * 0.32, 3.605, -1.2); // grilles
    // roof fairing at the cab
    g.color(1, 1, 1).set('aMat', LIV);
    g.box(-0.95, 3.22, -10.3, 0.95, 3.36, -9.3);
  }
  // pantograph: base + insulators (fixed), arms (scaled), head (translated); collapsed on the
  // section without one (aI0.w < 0)
  const z0 = PANTO_Z;
  g.set('aAnim', [0, 0, 3, 0]);
  g.color(col(0.5, 0.25, 0.15)).set('aMat', paintM(0.4, 0.1));
  for (const x of [-0.45, 0.45]) for (const dz of [-0.55, 0.55]) g.cyl([x, 3.27, z0 + dz], [x, 3.46, z0 + dz], 0.05, 8);
  g.color(col(0.18, 0.19, 0.2)).set('aMat', paintM(0.5, 0.7));
  g.box(-0.55, 3.46, z0 - 0.65, 0.55, 3.52, z0 + 0.65);
  g.box(-0.3, 3.52, z0 - 0.62, 0.3, PANTO_BASE + 0.02, z0 - 0.45); // hinge block
  const hinge = [0, PANTO_BASE, z0 - 0.55];
  const knee = [0, PANTO_BASE + PANTO_H0 * 0.55, z0 + 0.85];
  const head = [0, PANTO_BASE + PANTO_H0 - 0.08, z0 - 0.15];
  g.set('aAnim', [0, 0, 1, 0]);
  g.color(col(0.2, 0.21, 0.22)).set('aMat', paintM(0.45, 0.6));
  for (const x of [-0.2, 0.2]) g.cyl([x, hinge[1], hinge[2]], [x * 0.4, knee[1], knee[2]], 0.05, 8);
  g.cyl([0, knee[1], knee[2]], [0, head[1], head[2]], 0.04, 8);
  for (const x of [-0.14, 0.14]) g.cyl([x * 1.4, hinge[1] + 0.02, hinge[2] + 0.2], [x * 0.5, knee[1] - 0.05, knee[2] - 0.08], 0.02, 5); // lower-arm brace
  if (lod === 0) g.cyl([0, PANTO_BASE + 0.05, z0 - 0.3], [0, knee[1] - 0.15, knee[2] - 0.1], 0.012, 5); // damper rod
  g.set('aAnim', [0, 0, 2, 0]);
  g.color(col(0.2, 0.21, 0.22)).set('aMat', paintM(0.45, 0.6));
  const yh = PANTO_BASE + PANTO_H0;
  g.cyl([-0.55, yh - 0.08, z0 - 0.15], [0.55, yh - 0.08, z0 - 0.15], 0.032, 6);
  for (const sx of [-1, 1]) g.cyl([sx * 0.5, yh - 0.08, z0 - 0.15], [sx * 0.55, yh - 0.02, z0 - 0.15], 0.025, 5); // head springs
  for (const dz of [-0.13, 0.13]) {
    g.color(col(0.1, 0.1, 0.1)).set('aMat', paintM(0.6, 0.2));
    g.box(-0.62, yh - 0.03, z0 - 0.15 + dz - 0.025, 0.62, yh, z0 - 0.15 + dz + 0.025); // carbon strips
    g.color(col(0.2, 0.21, 0.22)).set('aMat', paintM(0.45, 0.6));
    for (const sx of [-1, 1]) g.cyl([sx * 0.62, yh - 0.015, z0 - 0.15 + dz], [sx * 0.85, yh - 0.2, z0 - 0.15 + dz], 0.022, 5); // horns
  }
  g.set('aAnim', NOANIM);
}

function buildBellows(g) {
  g.set('aAnim', NOANIM);
  g.color(col(0.06, 0.06, 0.065)).set('aMat', paintM(0.85, 0));
  const rings = [];
  const n = 6;
  for (let k = 0; k <= n; k++) {
    const z = END + (-END * k) / n;
    const inset = k % 2 ? 0.05 : 0.0;
    const ring = [];
    for (const [x, y] of [[-1.22 + inset, 0.42], [-1.24 + inset, 2.7], [-1.0 + inset, 3.12 - inset], [1.0 - inset, 3.12 - inset], [1.24 - inset, 2.7], [1.22 - inset, 0.42]]) ring.push([x, y, z]);
    rings.push(ring);
  }
  g.grid(rings, [0, 1.7, -0.16]);
}

/** Build the section geometries: { lod0: { body, glass }, lod1: { body } }. */
export function buildLrvGeometry() {
  const rng = new RNG(0x7ea1);
  const body0 = new Geo(ATTRS), glass0 = new Geo(ATTRS);
  buildShell(body0, glass0, { lod: 0 });
  buildDoors(body0, glass0, 0);
  buildInterior(body0);
  buildPassengers(body0, rng);
  buildRunningGear(body0, 0);
  buildRoof(body0, 0);
  buildBellows(body0);
  // number decals (zone 4) on both cab sides
  for (const sx of [1, -1]) {
    body0.set('aAnim', NOANIM).color(1, 1, 1).set('aMat', [0.35, 0.1, 4, 0]);
    const x = sx * 1.348;
    const za = -9.62, zb = -9.02;
    // (u runs toward the viewer's right on each side: -z on the +x side, +z on the -x side)
    const A = [x, 0.62, sx > 0 ? zb : za], B = [x, 0.62, sx > 0 ? za : zb], C = [x, 0.77, sx > 0 ? za : zb], D = [x, 0.77, sx > 0 ? zb : za];
    body0.quadN(A, B, C, D, [sx, 0, 0], [sx, 0, 0], [sx, 0, 0], [sx, 0, 0], [[0, 0], [1, 0], [1, 1], [0, 1]]);
    // side destination display above the first door (glow 8)
    body0.color(col(0.02, 0.02, 0.02)).set('aMat', [0.2, 0.1, 0, 8]);
    const ya = 2.355, yb = 2.615, z0 = -8.1, z1 = -5.95;
    const xs = sx * 1.33;
    body0.color(col(0.05, 0.05, 0.05)).set('aMat', paintM(0.4, 0.2));
    body0.box(Math.min(xs, xs - sx * 0.02), ya - 0.03, z0 - 0.03, Math.max(xs, xs - sx * 0.02), yb + 0.03, z1 + 0.03, { skip: sx > 0 ? '-x' : '+x' }); // bezel
    body0.color(col(0.02, 0.02, 0.02)).set('aMat', [0.2, 0.1, 0, 8]);
    const xd = xs + sx * 0.003;
    body0.quadN([xd, ya, sx > 0 ? z1 : z0], [xd, ya, sx > 0 ? z0 : z1], [xd, yb, sx > 0 ? z0 : z1], [xd, yb, sx > 0 ? z1 : z0], [sx, 0, 0], [sx, 0, 0], [sx, 0, 0], [sx, 0, 0], [[0, 0], [1, 0], [1, 1], [0, 1]]);
  }
  const body1 = new Geo(ATTRS);
  const dummy = new Geo(ATTRS);
  buildShell(body1, dummy, { lod: 1 });
  buildDoors(body1, dummy, 1);
  buildRunningGear(body1, 1);
  buildRoof(body1, 1);
  buildBellows(body1);
  return { lod0: { body: body0.build(), glass: glass0.build() }, lod1: { body: body1.build() } };
}

/**
 * Instanced renderer for all sections of all trains.
 *   update(list, camera) with list = [{ m: Matrix4, i0: [4], i1: [4], far? }]
 */
export function createLrvRenderer(ctx, M, cap = 32) {
  const geo = buildLrvGeometry();
  const mk = (g, mat, name) => {
    const a0 = new THREE.InstancedBufferAttribute(new Float32Array(cap * 4), 4);
    const a1 = new THREE.InstancedBufferAttribute(new Float32Array(cap * 4), 4);
    a0.setUsage(THREE.DynamicDrawUsage);
    a1.setUsage(THREE.DynamicDrawUsage);
    g.setAttribute('aI0', a0);
    g.setAttribute('aI1', a1);
    const m = new THREE.InstancedMesh(g, mat, cap);
    m.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    m.count = 0;
    m.name = name;
    m.castShadow = false;
    m.receiveShadow = true;
    m.frustumCulled = false;
    return { m, a0, a1 };
  };
  // LOD0 body / glass share one instance order (separate attribute buffers, same contents)
  const b0 = mk(geo.lod0.body, M.lrvBody, 'transit-lrv-lod0');
  const g0 = mk(geo.lod0.glass, M.lrvGlass, 'transit-lrv-glass');
  g0.m.renderOrder = 3;
  const b1 = mk(geo.lod1.body, M.lrvBody, 'transit-lrv-lod1');
  // shadow proxy: one box per section (shadow pass only, layer 5)
  const pg = new THREE.BoxGeometry(LRV.width - 0.04, 3.0, -NOSE - 0.5);
  pg.translate(0, 1.8, NOSE / 2 + 0.1);
  const proxy = new THREE.InstancedMesh(pg, M.proxy, cap);
  proxy.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
  proxy.count = 0;
  proxy.castShadow = true;
  proxy.receiveShadow = false;
  proxy.frustumCulled = false;
  proxy.layers.set(5);
  proxy.userData.shadowClass = 'cascades';
  proxy.name = 'transit-lrv-shadow';
  const group = new THREE.Group();
  group.name = 'transit-lrv';
  group.add(b0.m, g0.m, b1.m, proxy);
  const _p = new THREE.Vector3();
  const LOD_D = 75;
  // per-section culling: the instanced meshes are drawn without frustum culling, so sections out of
  // view (or past FAR_D) are left out of the instance lists; the nearest are kept when over cap
  const FAR_D = 1400, SHADOW_D = 260;
  const _fr = new THREE.Frustum(), _pm = new THREE.Matrix4(), _sp = new THREE.Sphere(new THREE.Vector3(), 7.5);
  const _order = [];

  const write = (o, k, it) => {
    o.m.setMatrixAt(k, it.m);
    o.a0.array.set(it.i0, k * 4);
    o.a1.array.set(it.i1, k * 4);
  };
  const flush = (o, n) => {
    o.m.count = n;
    o.m.instanceMatrix.needsUpdate = true;
    o.a0.needsUpdate = true;
    o.a1.needsUpdate = true;
  };
  return {
    group,
    geometry: geo,
    meshes: [b0.m, g0.m, b1.m, proxy],
    update(list, camera) {
      let n0 = 0, n1 = 0, np = 0;
      const cp = camera.position;
      camera.updateMatrixWorld();
      _pm.multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse);
      _fr.setFromProjectionMatrix(_pm);
      _order.length = 0;
      for (const it of list) {
        // section centre: (0, 1.8, -5) in section space
        _sp.center.set(0, 1.8, -5).applyMatrix4(it.m);
        const d = _sp.center.distanceTo(cp);
        if (it.i0[0] < 0.5 && d < SHADOW_D && np < cap) proxy.setMatrixAt(np++, it.m);
        if (d > FAR_D || !_fr.intersectsSphere(_sp)) continue;
        it.d = d;
        _order.push(it);
      }
      if (_order.length > cap) _order.sort((a, b) => a.d - b.d);
      for (const it of _order) {
        if (n0 + n1 >= cap) break;
        const d = it.d;
        if (d < LOD_D) {
          write(b0, n0, it);
          write(g0, n0, it);
          n0++;
        } else {
          write(b1, n1, it);
          n1++;
        }
      }
      flush(b0, n0);
      flush(g0, n0);
      flush(b1, n1);
      proxy.count = np;
      proxy.instanceMatrix.needsUpdate = true;
    },
    dispose() {
      for (const m of [b0.m, g0.m, b1.m, proxy]) m.geometry.dispose();
    },
  };
}
