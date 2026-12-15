import { lampPost } from './lamps.js';
import { vestibuleMaterial, glazedDoor } from './doors.js';

// Widener Library (Harvard Yard, Tercentenary Theatre). Beaux-Arts: a broad red-brick block on a
// limestone basement with limestone giant pilasters, window surrounds and cornice, and on the
// Theatre front a colonnade of twelve Corinthian columns under a full entablature and a plain
// attic (no pediment) at the head of a wide flight of steps between cheek blocks carrying bronze
// lanterns; end pavilions with rusticated quoins frame the colonnade. Three glazed bronze doors
// under the colonnade open on a lit vestibule. Fitted to the layout's site (48 x 38): local +z =
// the steps (north, onto the Theatre), +x along the front.

const X = 24, ZF = 10, ZB = -18.8, H = 18.5; // half width, front wall, back wall, main cornice top
const POD = 3.4; // landing / main floor
const CZ = ZF + 2.6; // column line
const NC = 12, CX0 = -18.7, CSTEP = 3.4; // columns

export default function build(b) {
  const L = b.lib;
  const brick = L.variant('brick', 'wl_brick', { rgb: [1.16, 0.98, 0.9], grime: 0.22, sat: 1.02, soilY: POD, soilH: 2 });
  const lime = L.variant('limestone', 'wl_lime', { color: 0xe9e2d3, grime: 0.32, soilY: 0, soilH: 3, macro: 0.16, flood: { color: 0xffe6c4, intensity: 0.9, y0: 0, y1: 23, top: 0.3 } });
  L.define('wl_bronze', { color: 0x3a3226, metal: 0.8, rough: 0.4, noise: 1.0, macro: 0.12, envBoost: 1.3, patina: { color: 0x5b8f7b, amount: 0.4 } });
  vestibuleMaterial(L, 'wl_vest');
  const zc = (ZF + ZB) / 2, d = ZF - ZB;
  b.box(X * 2 - 1, H, d - 1, brick, { y0: 0, z: zc });
  b.solid(X * 2, H + 2, d, { y0: 0, z: zc });
  // limestone basement with a moulded water table, the main cornice, the balustraded parapet and
  // the flat roof
  b.ring(X * 2, d, [[0.22, 0], [0.22, POD + 0.4], [0.05, POD + 0.75]], lime, { y: 0, z: zc });
  b.ring(X * 2 - 1, d - 1, [[0, 0], [0.2, 0.2], [0.35, 0.5], [0.85, 0.95], [0.85, 1.25], [0, 1.3]], lime, { y: H - 1.3, z: zc, out: true });
  b.ring(X * 2 - 0.6, d - 0.6, [[0, 0], [0, 1.4], [0.12, 1.55], [0.12, 1.7], [-0.2, 1.75]], lime, { y: H, z: zc, out: true });
  b.box(X * 2 - 1, 0.3, d - 1, 'concrete', { y0: H + 0.5, z: zc, tint: 0x8e8e8c });
  // long sides and back: giant order of limestone pilasters, two tiers of windows per bay
  for (const s of [-1, 1]) b.at({ x: s * X, z: zc, ry: (s * Math.PI) / 2 }, () => order(b, brick, lime, d - 1, 7, true));
  b.at({ z: ZB, ry: Math.PI }, () => order(b, brick, lime, X * 2, 11, true));
  // front: end pavilions (0.8 m proud, on their own basement) either side of the colonnade
  for (const s of [-1, 1]) {
    b.at({ x: s * 22, z: ZF + 0.8 }, () => order(b, brick, lime, 4, 1));
    b.box(4, H - 1.3, 0.8, brick, { x: s * 22, y0: 0, z: ZF - 0.1 });
    b.box(4.3, POD + 0.75, 1.1, lime, { x: s * 22, y0: 0, z: ZF + 0.45 });
    b.box(4.4, 0.3, 1.2, lime, { x: s * 22, y0: POD + 0.45, z: ZF + 0.5, tint: 0xf0ebe0, tier: 'mid' });
  }
  portico(b, brick, lime);
  return { lod: { near: 150, mid: 900, cull: 4000 } };
}

/** w-wide facade facing +z: n bays of a tall round-headed main-floor window and a mezzanine window. */
function order(b, brick, lime, w, n, far = false) {
  const bay = w / n, y0 = POD + 0.75;
  const xs = Array.from({ length: n }, (_, i) => -w / 2 + bay * (i + 0.5));
  const holes = xs.flatMap((x) => [{ x, y: 0.9, w: 1.9, h: 6.0, arch: true }, { x, y: 8.4, w: 1.8, h: 3.0 }]);
  b.at({ y: y0 }, () => {
    b.wall(w, H - 1.3 - y0, 0.5, holes, brick);
    b.glaze(holes, 'winSashDark', { recess: 0.35, aoTop: 0.5, litRatio: 0.35, trim: lime, keystone: true, paneTier: far ? 'mid' : undefined });
  });
  b.inTier('mid', () => {
    for (let i = 0; i <= n; i++) {
      const x = -w / 2 + bay * i;
      b.box(0.9, H - 1.3 - y0 - 0.9, 0.3, lime, { x, y0, z: 0.15 });
      b.box(1.15, 0.5, 0.42, lime, { x, y0: H - 1.3 - 0.9, z: 0.2 }); // capital block
      b.box(1.05, 0.35, 0.38, lime, { x, y0, z: 0.19 }); // base
    }
    for (const x of xs) {
      b.box(1.4, 0.9, 0.06, 'glassDark', { x, y0: 1.5, z: 0.24 }); // basement light
      b.box(bay - 1.1, 0.26, 0.18, lime, { x, y0: y0 + 7.75, z: 0.09 }); // panel between the tiers
    }
  });
  b.aoStrip(w, 1.2, { y: H - 1.3, z: 0.02, k: 0.45 });
  for (const x of xs) b.stain(bay - 1.2, 2.2, { x, y: H - 1.4, z: 0.02, k: 0.4 });
}

/** Twelve Corinthian columns on a landing over the great flight of steps, entablature and attic. */
function portico(b, brick, lime) {
  const xs = Array.from({ length: NC - 1 }, (_, i) => CX0 + CSTEP * (i + 0.5));
  // wall behind the colonnade: tall arched windows between the columns, three glazed bronze doors
  // with arched lights over them in the middle bays, a mezzanine row above
  b.at({ z: ZF, y: POD }, () => {
    const holes = xs.flatMap((x) => (Math.abs(x) < 4 ? [{ x, y: 0.15, w: 2.1, h: 4.6, door: true }, { x, y: 5.3, w: 2.0, h: 2.6, arch: true }] : [{ x, y: 0.7, w: 2.0, h: 6.6, arch: true }]));
    holes.push(...xs.map((x) => ({ x, y: 9.1, w: 1.8, h: 2.4 })));
    b.wall(40, H - 1.3 - POD, 0.6, holes, brick);
    for (const hl of holes.filter((h) => h.door)) {
      glazedDoor(b, hl, -0.45, { frame: 'wl_bronze', vest: 'wl_vest', transom: 1.2 });
      for (const sd of [-1, 1]) b.box(0.3, hl.h + 0.3, 0.16, lime, { x: hl.x + sd * (hl.w / 2 + 0.15), y0: 0, z: 0.08, tier: 'mid' });
      b.box(hl.w + 0.9, 0.42, 0.3, lime, { x: hl.x, y0: hl.h + 0.15, z: 0.15, tier: 'mid' }); // door cornice
    }
    b.glaze(holes.filter((h) => !h.door), 'winSashDark', { recess: 0.4, aoTop: 0.55, litRatio: 0.5, trim: lime, keystone: true, blinds: false });
    b.aoStrip(40, 2.4, { y: H - 1.3 - POD, z: 0.02, k: 0.6 });
  });
  // landing and steps (the flight spans the colonnade), cheek blocks with bronze lanterns
  // 19 risers of 17 cm on 28 cm treads (human scale; 12 of 26 cm read as bleachers)
  const n = 19, run = 0.28, z0 = CZ + 1.1;
  b.box(40.4, POD, z0 - ZF, lime, { y0: 0, z: (z0 + ZF) / 2, tint: 0xdcd5c6 });
  b.solid(40.4, POD, z0 - ZF, { y0: 0, z: (z0 + ZF) / 2 });
  b.box(40.4, 0.12, z0 - ZF, 'granite', { y0: POD - 0.1, z: (z0 + ZF) / 2, tint: 0xd8d4cc }); // landing paving
  // pale like the cheeks, with a deep nosing over each shaded riser (a crisp line per step) and no
  // course joints running along the steps
  b.flight(38, n, POD / (n + 1), run, lime, { z: z0 + n * run, tint: 0xf0ece4, ends: false, noseD: 0.05, lip: 0.05, riser: 0.82, courses: 16 });
  for (let i = 0; i < n; i++) {
    const h = (POD * (i + 1)) / (n + 1), z = z0 + (n - 1 - i) * run + run / 2;
    b.solid(38, h, run, { y0: 0, z });
  }
  for (const s of [-1, 1]) {
    const zc = z0 + (n * run) / 2 - 0.4, len = n * run + 0.8, x = s * 20.2;
    b.box(2.4, POD + 0.9, len, lime, { x, y0: 0, z: zc });
    b.box(2.6, 0.2, len + 0.2, lime, { x, y0: POD + 0.9, z: zc, tint: 0xf2efe8, tier: 'mid' }); // coping
    b.solid(2.4, POD + 0.9, len, { x, y0: 0, z: zc });
    // a pedestal and a tall bronze lantern at the foot of each cheek
    b.box(1.4, 0.8, 1.4, lime, { x, y0: POD + 1.1, z: z0 + n * run - 0.5 });
    lampPost(b, x, POD + 1.9, z0 + n * run - 0.5, { h: 3.6 });
    b.aoGround(len, 0.8, { x: s * 21.4, y: 0.02, z: zc, ry: (s * Math.PI) / 2, k: 0.45 });
  }
  b.aoGround(38, 0.6, { y: 0.02, z: z0 + n * run, k: 0.35 });
  // columns, entablature (architrave in fasciae, frieze, modillioned cornice), attic
  const CH = 12.0, EY = POD + CH;
  b.colonnade(NC, CX0, -CX0, CZ, POD, CH, 0.62, lime, { order: 'corinthian', deep: true });
  for (let i = 0; i < NC; i++) b.solid(1.3, CH, 1.3, { x: CX0 + i * CSTEP, y0: POD, z: CZ });
  for (let i = 0; i < NC; i++) b.aoShape('blob', 2.2, 2.2, { x: CX0 + i * CSTEP, y: POD + 0.012, z: CZ, rx: -Math.PI / 2, k: 0.5 });
  const zE = (CZ + 0.9 + ZF) / 2, dE = CZ + 0.9 - ZF;
  b.box(40.4, 0.45, dE, lime, { y0: EY, z: zE });
  b.box(40.5, 0.5, dE + 0.08, lime, { y0: EY + 0.45, z: zE + 0.04 });
  b.box(40.4, 1.1, dE, lime, { y0: EY + 0.95, z: zE, tint: 0xf0ebe0 }); // frieze
  b.box(40.8, 0.32, dE + 0.3, lime, { y0: EY + 2.05, z: zE + 0.15 }); // bed mould
  b.box(41.4, 0.55, dE + 0.9, lime, { y0: EY + 2.37, z: zE + 0.45, tint: 0xf2eee6 }); // corona
  b.box(41.6, 0.18, dE + 1.0, lime, { y0: EY + 2.92, z: zE + 0.5 });
  b.box(40.2, 0.3, 3.0, lime, { y0: EY - 0.02, z: ZF + 1.5, tint: 0xb9b2a4 }); // portico ceiling
  b.inTier('mid', () => {
    for (let x = -20.2; x <= 20.21; x += 0.9) b.box(0.32, 0.26, 0.55, lime, { x, y0: EY + 2.12, z: CZ + 1.2 }); // modillions
  });
  b.inTier('near', () => {
    for (let x = -20.2; x <= 20.21; x += 0.36) b.box(0.16, 0.18, 0.16, lime, { x, y0: EY + 1.88, z: CZ + 0.98 }); // dentils
  });
  b.aoStrip(40.4, 1.6, { y: EY, z: CZ + 0.92, k: 0.35 });
  b.aoStrip(40.8, 0.6, { y: EY + 2.37, z: CZ + 1.32, k: 0.4 });
  // attic over the colonnade: panelled, with a cornice and a blocking course
  const AY = EY + 3.1, AH = 2.4;
  b.box(41.0, AH, 2.6, lime, { y0: AY, z: CZ - 0.2 });
  b.box(41.4, 0.3, 2.9, lime, { y0: AY + AH, z: CZ - 0.2, tint: 0xf2eee6 });
  b.box(41.0, 0.5, 2.6, lime, { y0: AY + AH + 0.3, z: CZ - 0.2 });
  b.inTier('mid', () => {
    for (let i = 0; i < NC; i++) b.box(0.9, AH - 0.2, 0.18, lime, { x: CX0 + i * CSTEP, y0: AY + 0.1, z: CZ + 1.15 }); // pilaster blocks over the columns
    for (const x of xs) {
      for (const y of [AY + 0.45, AY + AH - 0.55]) b.box(2.0, 0.1, 0.1, lime, { x, y0: y, z: CZ + 1.12, tint: 0xd8d1c2 });
      for (const sd of [-1, 1]) b.box(0.1, AH - 0.9, 0.1, lime, { x: x + sd * 0.95, y0: AY + 0.45, z: CZ + 1.12, tint: 0xd8d1c2 });
    }
  });
  b.aoStrip(41, 0.6, { y: AY + AH, z: CZ + 1.11, k: 0.35 });
}
