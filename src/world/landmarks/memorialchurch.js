import * as THREE from 'three';
import { belt, vane } from './georgian.js';

// Memorial Church (Harvard Yard, Tercentenary Theatre). Georgian Revival in red brick with white
// trim: a tall Doric portico with a pediment facing Widener across the Theatre, and above it the
// white steeple: a brick base, a square belfry with arched louvres and urns, two octagonal stages
// and a slender spire with a ball and an arrow vane. The nave has tall round-headed windows
// between brick pilasters under a slate roof. Phase 2 (Harvard Yard): nominal footprint
// w 28 x d 56, local +z = the portico (north, onto the Theatre), +x along the front.
// Not placed until layout publishes the site. Test-rendered (uncommitted) at the brief anchor as
// { id: 'memorialchurch', name: 'Memorial Church', pos: { x: -1717.8, z: -1700.8 }, rot: -0.401, footprint: { w: 28, d: 56 } };
// re-fit pos / rot to the published lot and its front street before committing the entry.

const W = 20, ZF = 14, ZB = -26, H = 14.3, RH = 5.0;
const POD = 1.2; // portico floor

export default function build(b) {
  const L = b.lib;
  const brick = L.variant('brick', 'mc2_brick', { rgb: [1.22, 1.02, 0.94], grime: 0.18 });
  const white = 'whitePaint';
  const len = ZF - ZB, zc = (ZF + ZB) / 2;
  b.box(W - 1, H, len - 1, brick, { y0: 0, z: zc });
  b.solid(W, H + RH, len, { y0: 0, z: zc });
  b.ring(W, len, [[0.14, 0], [0.14, 0.9], [0, 1.0]], 'granite', { y: 0, z: zc });
  b.ring(W, len, [[0, 0], [0.2, 0.1], [0.2, 0.75], [0.55, 1.05], [0.55, 1.3], [0, 1.35]], white, { y: H - 1.35, z: zc });
  b.gable(len - 0.9, W + 1.1, RH, 'slate', { y0: H - 0.05, z: zc - 0.15, ry: Math.PI / 2 }); // ends inside both gables
  // nave sides: six tall round-headed windows between pilasters
  for (const s of [-1, 1]) {
    b.at({ x: s * (W / 2), z: zc, ry: (s * Math.PI) / 2 }, () => {
      const n = 6, bay = (len - 6) / n;
      const holes = Array.from({ length: n }, (_, i) => ({ x: -len / 2 + 3 + bay * (i + 0.5), y: 3.4, w: 2.3, h: 7.0, arch: true }));
      holes.push({ x: -len / 2 + 1.6, y: 1.2, w: 1.1, h: 2.4 }, { x: len / 2 - 1.6, y: 1.2, w: 1.1, h: 2.4 });
      b.wall(len - 1, H - 1.35, 0.5, holes, brick);
      b.glaze(holes, 'winChurch', { recess: 0.3, aoTop: 0.45, litRatio: 0.6, trim: white, keystone: true, blinds: false });
      for (let i = 0; i <= n; i++) b.box(1.0, H - 1.35 - 0.9, 0.18, brick, { x: -len / 2 + 3 + bay * i, y0: 0.9, z: 0.09, tier: 'mid' });
      belt(b, len - 1, 2.6, white, 0.22, 0.1);
      b.aoStrip(len - 1, 1.0, { y: H - 1.35, z: 0.02, k: 0.35 });
    });
  }
  // east end: Palladian window
  b.at({ z: ZB, ry: Math.PI }, () => {
    const holes = [{ x: 0, y: 4.0, w: 3.2, h: 7.0, arch: true }, { x: -3.0, y: 4.0, w: 1.6, h: 4.8 }, { x: 3.0, y: 4.0, w: 1.6, h: 4.8 }];
    b.wall(W, H - 1.35, 0.5, holes, brick);
    b.glaze(holes, 'winChurch', { recess: 0.3, litRatio: 0.6, trim: white, blinds: false, paneTier: 'mid' });
    const g = new THREE.Shape();
    g.moveTo(-W / 2, 0).lineTo(W / 2, 0).lineTo(0, RH).lineTo(-W / 2, 0);
    b.extrude(g, 0.5, brick, { y: H - 0.05 });
  });
  front(b, brick, white);
  steeple(b, brick, white);
  return { lod: { near: 120, mid: 800, cull: 3200 } };
}

/** Front wall, Doric portico with pediment, podium and steps. */
function front(b, brick, white) {
  b.at({ z: ZF }, () => {
    const holes = [{ x: 0, y: POD, w: 2.6, h: 5.6, arch: true, door: true }, { x: -5.6, y: POD + 1.4, w: 1.8, h: 4.6, arch: true }, { x: 5.6, y: POD + 1.4, w: 1.8, h: 4.6, arch: true }, { x: 0, y: POD + 7.4, w: 1.6, h: 1.6, arch: true }];
    b.wall(W, H - 1.35, 0.5, holes, brick);
    b.glaze(holes.filter((h) => h.door), 'door', { recess: 0.35 });
    b.glaze(holes.filter((h) => !h.door), 'winChurch', { recess: 0.3, litRatio: 0.7, trim: white, keystone: true, blinds: false });
    const g = new THREE.Shape();
    g.moveTo(-W / 2, 0).lineTo(W / 2, 0).lineTo(0, RH).lineTo(-W / 2, 0);
    b.extrude(g, 0.5, brick, { y: H - 0.05 });
    b.box(3.4, 0.35, 0.3, white, { y0: POD + 5.9, z: 0.15, tier: 'mid' });
  });
  // portico: four Doric columns, entablature, pediment
  const PZ = ZF + 6.0, CH = 11.4, EY = POD + CH;
  b.box(W + 0.6, POD, PZ + 1.4 - ZF, 'granite', { y0: 0, z: (PZ + 1.4 + ZF) / 2, tint: 0xe6e2da });
  b.solid(W + 0.6, POD, PZ + 1.4 - ZF, { y0: 0, z: (PZ + 1.4 + ZF) / 2 });
  for (let i = 0; i < 4; i++) {
    const h = (POD * (i + 1)) / 5, z = PZ + 1.4 + (3.5 - i) * 0.55;
    b.box(W - 2, h, 0.57, 'granite', { y0: 0, z, tint: 0xe6e2da });
    b.solid(W - 2, h, 0.55, { y0: 0, z });
  }
  b.colonnade(4, -7.5, 7.5, PZ, POD, CH, 0.85, white, { order: 'doric' });
  for (let i = 0; i < 4; i++) b.solid(1.7, CH, 1.7, { x: -7.5 + i * 5, y0: POD, z: PZ });
  for (const s of [-1, 1]) {
    b.box(1.6, CH, 1.0, brick, { x: s * (W / 2 - 0.8), y0: POD, z: ZF + 0.5 }); // antae against the front
    b.box(1.8, 0.4, 1.2, white, { x: s * (W / 2 - 0.8), y0: EY - 0.4, z: ZF + 0.5, tier: 'mid' });
  }
  b.box(W + 0.4, 1.7, PZ - ZF + 1.2, white, { y0: EY, z: (PZ + 0.6 + ZF) / 2 }); // entablature over the portico
  b.box(W + 1.0, 0.3, PZ - ZF + 1.8, white, { y0: EY + 1.7, z: (PZ + 0.9 + ZF) / 2 });
  b.inTier('mid', () => {
    for (let i = 0; i < 11; i++) b.box(0.5, 0.75, 0.08, white, { x: -8.75 + i * 1.75, y0: EY + 0.5, z: PZ + 0.64, tint: 0xd9d9d6 }); // triglyphs
  });
  const ped = new THREE.Shape(), pw = W / 2 + 0.5, ph = 4.0;
  ped.moveTo(-pw, 0).lineTo(pw, 0).lineTo(0, ph).lineTo(-pw, 0);
  b.extrude(ped, PZ - ZF + 1.8, white, { y: EY + 2.0, z: PZ + 0.9 });
  const tym = new THREE.Shape();
  tym.moveTo(-pw + 1.2, 0).lineTo(pw - 1.2, 0).lineTo(0, ph - 0.7).lineTo(-pw + 1.2, 0);
  b.extrude(tym, 0.1, white, { y: EY + 2.2, z: PZ + 0.96, tint: 0xe9e8e4, tier: 'mid' });
  b.gable(PZ - ZF + 1.6, W + 1.4, ph + 0.1, 'slate', { y0: EY + 2.0, z: (PZ + ZF) / 2 - 0.05, ry: Math.PI / 2 }); // stops behind the pediment face
  b.aoStrip(W, 1.4, { y: EY, z: ZF + 0.02, k: 0.5 });
  b.aoShape('blob', 3.0, 3.0, { y: POD + 0.012, z: PZ, rx: -Math.PI / 2, k: 0.4 });
}

/** Steeple over the front: brick base, square white belfry, two octagonal stages, spire. */
function steeple(b, brick, white) {
  const TZ = ZF - 4.6;
  b.at({ z: TZ }, () => {
    b.box(7.4, 24.2, 7.4, brick, { y0: 0 });
    b.collider(0, 12.1, 0, 3.7, 12.1, 3.7);
    b.box(7.8, 0.6, 7.8, white, { y0: 23.6 });
    // square belfry: corner pilasters, arched louvred openings, cornice, urns
    b.box(6.4, 6.0, 6.4, white, { y0: 24.2 });
    for (let k = 0; k < 4; k++) {
      b.at({ ry: (k * Math.PI) / 2 }, () => {
        b.box(1.9, 4.2, 0.05, 'louver', { y0: 25.0, z: 3.22 });
        b.cyl(0.95, 0.05, 'louver', { y: 29.2, z: 3.22, rx: Math.PI / 2, seg: 12, thetaLength: Math.PI, thetaStart: Math.PI / 2, tier: 'mid' });
        for (const sx of [-1, 1]) b.box(0.6, 6.0, 0.3, white, { x: sx * 2.95, y0: 24.2, z: 3.2, tier: 'mid' });
      });
    }
    b.ring(6.4, 6.4, [[0, 0], [0.3, 0.2], [0.45, 0.5], [0, 0.6]], white, { y: 30.0 });
    for (const sx of [-1, 1]) for (const sz of [-1, 1]) b.lathe([[0, 0], [0.35, 0.1], [0.4, 0.5], [0.2, 0.9], [0.05, 1.2], [0, 1.25]], white, { x: sx * 2.8, y: 30.6, z: sz * 2.8, seg: 10, tier: 'mid' });
    // octagonal stages
    b.cyl(2.6, 4.6, white, { y0: 30.6, seg: 8 });
    b.inTier('mid', () => {
      for (let i = 0; i < 8; i++) {
        const a = (i / 8) * Math.PI * 2, f = a + Math.PI / 8; // corner, face centre
        b.cyl(0.18, 4.0, white, { x: Math.sin(a) * 2.75, y0: 30.6, z: Math.cos(a) * 2.75, seg: 8 });
        b.box(1.1, 2.6, 0.05, 'louver', { x: Math.sin(f) * 2.45, y0: 31.4, z: Math.cos(f) * 2.45, ry: f });
      }
    });
    b.cyl(3.0, 0.5, white, { y0: 35.2, seg: 8 });
    b.cyl(1.7, 3.0, white, { y0: 35.7, seg: 8 });
    b.cyl(1.95, 0.4, white, { y0: 38.7, seg: 8 });
    // spire
    b.cyl(1.55, 13.0, white, { y0: 39.1, seg: 8, r2: 0.08 });
    b.sphere(0.35, 'gold', { y: 52.3, seg: 10, rings: 6 });
    vane(b, 52.5, 1.2);
  });
}
