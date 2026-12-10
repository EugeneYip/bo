import * as THREE from 'three';

// Widener Library (Harvard Yard, Tercentenary Theatre). Beaux-Arts: a broad red-brick block on a
// limestone basement, limestone giant pilasters and window frames, and on the Theatre front a
// colonnade of twelve Corinthian columns under a flat entablature and attic (no pediment) at the
// head of a wide, steep flight of steps. Phase 2 (Harvard Yard): nominal footprint w 64 x d 52,
// local +z = the steps (south, onto the Theatre), +x along the front.
// Not placed until layout publishes the site. Test-rendered (uncommitted) at the brief anchor as
// { id: 'widener', name: 'Widener Library', pos: { x: -1752.4, z: -1619.1 }, rot: 2.741, footprint: { w: 64, d: 52 } };
// re-fit pos / rot to the published lot and its front street before committing the entry.

const X = 31, ZF = 17, ZB = -25.5, H = 21; // main cornice top
const POD = 4.0; // landing / main floor
const CZ = ZF + 2.8; // column line

export default function build(b) {
  const L = b.lib;
  const brick = L.variant('brick', 'wl_brick', { rgb: [1.2, 1.0, 0.92], grime: 0.2 });
  const lime = L.variant('limestone', 'wl_lime', { color: 0xebe4d6, grime: 0.3, soilY: 0, soilH: 3, flood: { color: 0xffe6c4, intensity: 0.9, y0: 0, y1: 23, top: 0.3 } });
  const zc = (ZF + ZB) / 2, d = ZF - ZB;
  b.box(X * 2 - 1, H, d - 1, brick, { y0: 0, z: zc });
  b.solid(X * 2, H + 2, d, { y0: 0, z: zc });
  // limestone basement with dark basement lights, cornice, attic and the flat roof
  b.ring(X * 2, d, [[0.22, 0], [0.22, POD + 0.4], [0.05, POD + 0.75]], lime, { y: 0, z: zc });
  b.ring(X * 2, d, [[0, 0], [0.2, 0.2], [0.35, 0.5], [0.85, 0.95], [0.85, 1.25], [0, 1.3]], lime, { y: H - 1.3, z: zc });
  b.ring(X * 2 - 0.6, d - 0.6, [[0, 0], [0, 1.6], [0.12, 1.75], [0.12, 1.9], [-0.2, 1.95]], lime, { y: H, z: zc });
  b.box(X * 2 - 1, 0.3, d - 1, 'concrete', { y0: H + 0.6, z: zc, tint: 0x8e8e8c });
  // long sides and back: giant order of limestone pilasters, two tiers of windows per bay
  for (const s of [-1, 1]) b.at({ x: s * X, z: zc, ry: (s * Math.PI) / 2 }, () => order(b, brick, lime, d - 1, 9));
  b.at({ z: ZB, ry: Math.PI }, () => order(b, brick, lime, X * 2, 13, true));
  // front: end bays in the same order either side of the colonnade
  for (const s of [-1, 1]) b.at({ x: s * 27.5, z: ZF }, () => order(b, brick, lime, 7, 1));
  portico(b, brick, lime);
  return { lod: { near: 150, mid: 900, cull: 4000 } };
}

/** w-wide facade facing +z: n bays of a tall round-headed main-floor window and a mezzanine window. */
function order(b, brick, lime, w, n, back = false) {
  const bay = w / n, y0 = POD + 0.75;
  const xs = Array.from({ length: n }, (_, i) => -w / 2 + bay * (i + 0.5));
  const holes = xs.flatMap((x) => [{ x, y: 1.4, w: 2.4, h: 6.6, arch: true }, { x, y: 9.2, w: 2.2, h: 3.4 }]);
  b.at({ y: y0 }, () => {
    b.wall(w, H - 1.3 - y0, 0.5, holes, brick);
    b.glaze(holes, 'winSashDark', { recess: 0.35, aoTop: 0.45, litRatio: 0.35, trim: lime, keystone: true, paneTier: back ? 'mid' : undefined });
  });
  b.inTier('mid', () => {
    for (let i = 0; i <= n; i++) b.box(1.0, H - 1.3 - y0 - 0.2, 0.3, lime, { x: -w / 2 + bay * i, y0, z: 0.15 });
    for (const x of xs) {
      b.box(1.5, 1.0, 0.06, 'glassDark', { x, y0: 1.6, z: 0.25 }); // basement light
      b.box(bay - 1.2, 0.3, 0.2, lime, { x, y0: y0 + 8.5, z: 0.1 }); // panel between the tiers
    }
  });
  b.aoStrip(w, 1.2, { y: H - 1.3, z: 0.02, k: 0.4 });
}

/** Twelve Corinthian columns on a landing over the great flight of steps, entablature and attic. */
function portico(b, brick, lime) {
  // wall behind the colonnade: tall arched windows, three doors in the middle bays
  b.at({ z: ZF, y: POD }, () => {
    const xs = Array.from({ length: 11 }, (_, i) => -20 + i * 4);
    const holes = xs.flatMap((x) => (Math.abs(x) < 5 ? [{ x, y: 0.8, w: 2.2, h: 4.2, door: true }, { x, y: 5.6, w: 2.2, h: 2.4, arch: true }] : [{ x, y: 0.9, w: 2.2, h: 6.9, arch: true }]));
    holes.push(...xs.map((x) => ({ x, y: 9.6, w: 2.0, h: 2.8 })));
    b.wall(48, H - 1.3 - POD, 0.5, holes, brick);
    b.glaze(holes.filter((h) => h.door), 'door', { recess: 0.3 });
    b.glaze(holes.filter((h) => !h.door), 'winSashDark', { recess: 0.35, litRatio: 0.5, trim: lime, keystone: true, blinds: false });
    b.aoStrip(46, 2.0, { y: H - 1.3 - POD - 0.4, z: 0.02, k: 0.55 });
  });
  // landing and steps (the flight spans the colonnade)
  b.box(48, POD, CZ + 1.6 - ZF, lime, { y0: 0, z: (CZ + 1.6 + ZF) / 2, tint: 0xdcd5c6 });
  b.solid(48, POD, CZ + 1.6 - ZF, { y0: 0, z: (CZ + 1.6 + ZF) / 2 });
  const n = 13, run = 0.35, z0 = CZ + 1.6;
  for (let i = 0; i < n; i++) {
    const h = (POD * (i + 1)) / (n + 1), z = z0 + (n - 1 - i) * run + run / 2;
    b.box(46, h, run + 0.02, 'granite', { y0: 0, z, tint: 0xe4e0d8 });
    b.solid(46, h, run, { y0: 0, z });
  }
  for (const s of [-1, 1]) {
    b.box(2.2, POD + 0.9, n * run + 1.6, lime, { x: s * 24, y0: 0, z: z0 + (n * run) / 2 - 0.8 }); // cheek blocks
    b.solid(2.2, POD + 0.9, n * run + 1.6, { x: s * 24, y0: 0, z: z0 + (n * run) / 2 - 0.8 });
  }
  // columns, entablature, attic
  const CH = 13.6, EY = POD + CH;
  b.colonnade(12, -22, 22, CZ, POD, CH, 0.7, lime, { order: 'corinthian', deep: true });
  for (let i = 0; i < 12; i++) b.solid(1.4, CH, 1.4, { x: -22 + i * 4, y0: POD, z: CZ });
  b.box(46.4, H - EY, CZ + 1.0 - ZF, lime, { y0: EY, z: (CZ + 1.0 + ZF) / 2 });
  b.box(46.8, 0.5, CZ + 1.4 - ZF, lime, { y0: H - 0.5, z: (CZ + 1.4 + ZF) / 2, tier: 'mid' });
  b.box(46.0, 2.0, 2.6, lime, { y0: H, z: CZ - 0.4 }); // attic over the colonnade
  b.box(46.4, 0.3, 2.9, lime, { y0: H + 2.0, z: CZ - 0.4 });
  b.inTier('mid', () => {
    b.box(46.2, 0.35, 0.1, lime, { y0: EY + 0.6, z: CZ + 1.05, tint: 0xdcd5c6 }); // architrave fascia
    for (let i = 0; i < 45; i++) b.box(0.35, 0.3, 0.3, lime, { x: -22.4 + i * 1.02, y0: H - 0.9, z: CZ + 1.15 }); // modillions
  });
  b.aoStrip(46, 1.6, { y: EY, z: CZ + 1.02, k: 0.35 });
  for (let i = 0; i < 12; i++) b.aoShape('blob', 2.4, 2.4, { x: -22 + i * 4, y: POD + 0.012, z: CZ, rx: -Math.PI / 2, k: 0.5 });
}
