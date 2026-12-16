import * as THREE from 'three';
import { belt, vane } from './georgian.js';

// Memorial Church (Harvard Yard, Tercentenary Theatre). Georgian Revival in red brick with white
// trim: a tall Doric portico with a pediment facing Widener across the Theatre, and above it the
// white steeple: a brick base, a square belfry with arched louvres and urns, two octagonal stages
// and a slender spire with a ball and an arrow vane. The nave has tall round-headed windows
// between brick pilasters under a slate roof. Fitted to the layout's site (26 x 48): local +z =
// the portico (south, onto the Theatre and Widener), +x along the front.

const W = 20, ZF = 14, ZB = -23.5, H = 14.3, RH = 5.0;
const POD = 1.2; // portico floor

export default function build(b) {
  const L = b.lib;
  const brick = L.variant('brick', 'mc2_brick', { rgb: [1.18, 0.98, 0.9], grime: 0.2, sat: 1.02 });
  L.define('mc2_void', { color: 0x141210, rough: 1, macro: 0 });
  L.define('mc2_louvre', { color: 0xe6e4dd, rough: 0.7, macro: 0.08 }); // white-painted louvre boards
  const white = 'whitePaint';
  const len = ZF - ZB, zc = (ZF + ZB) / 2;
  b.box(W - 1, H, len - 1, brick, { y0: 0, z: zc });
  b.solid(W, H + RH, len, { y0: 0, z: zc });
  b.ring(W, len, [[0.14, 0], [0.14, 0.9], [0, 1.0]], 'granite', { y: 0, z: zc, out: true });
  b.ring(W, len, [[0, 0], [0.2, 0.1], [0.2, 0.75], [0.55, 1.05], [0.55, 1.3], [0, 1.35]], white, { y: H - 1.35, z: zc, out: true });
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

/** Steeple over the front: a short brick tower out of the roof, a square white belfry (corner
 * pilasters, louvred arched openings in real reveals, cornice, balustrade and urns), an open
 * octagonal lantern of columns, a smaller octagon with oculi, and the tall moulded spire with a
 * ball and an arrow vane: the Yard's white skyline mark. */
function steeple(b, brick, white) {
  const TZ = ZF - 4.6;
  b.at({ z: TZ }, () => {
    b.box(7.4, 24.2, 7.4, brick, { y0: 0 });
    b.collider(0, 12.1, 0, 3.7, 12.1, 3.7);
    b.ring(7.4, 7.4, [[0, 0], [0.2, 0.15], [0.2, 0.5], [0, 0.6]], white, { y: 23.6, out: true });
    // square belfry: four walls round a dark core, each with an arched louvred opening
    const BY = 24.2, BH = 6.0, BS = 6.4;
    b.box(BS - 1.0, BH, BS - 1.0, 'mc2_void', { y0: BY });
    for (let k = 0; k < 4; k++) {
      b.at({ ry: (k * Math.PI) / 2 }, () => {
        b.at({ y: BY, z: BS / 2 }, () => {
          const hl = { x: 0, y: 0.9, w: 2.1, h: 4.3, arch: true };
          b.wall(BS, BH, 0.5, [hl], white);
          b.inTier('mid', () => {
            for (let y = hl.y + 0.3; y < hl.y + hl.h - 1.0; y += 0.34) b.box(hl.w, 0.05, 0.34, 'mc2_louvre', { y, z: -0.3, rx: 0.7 });
            // archivolt, keystone, impost blocks, the sill
            const r = hl.w / 2, ring = new THREE.Shape();
            ring.absarc(0, 0, r + 0.25, 0, Math.PI, false);
            ring.lineTo(-r, 0);
            ring.absarc(0, 0, r, Math.PI, 0, true);
            ring.lineTo(r + 0.25, 0);
            b.extrude(ring, 0.14, white, { y: hl.y + hl.h - r, z: 0.14 });
            b.box(0.36, 0.55, 0.22, white, { y0: hl.y + hl.h - 0.05, z: 0.1 });
            for (const sd of [-1, 1]) b.box(0.4, 0.22, 0.2, white, { x: sd * (r + 0.12), y0: hl.y + hl.h - r - 0.22, z: 0.1 });
            b.box(hl.w + 0.5, 0.16, 0.3, white, { y0: hl.y - 0.16, z: 0.12 });
            // corner pilasters with capitals
            for (const sx of [-1, 1]) {
              b.box(0.6, BH - 0.3, 0.26, white, { x: sx * (BS / 2 - 0.3), y0: 0, z: 0.13 });
              b.box(0.78, 0.3, 0.38, white, { x: sx * (BS / 2 - 0.3), y0: BH - 0.6, z: 0.18 });
            }
          });
          b.aoStrip(hl.w, 1.4, { y: hl.y + hl.h, z: -0.48, k: 0.6 });
        });
      });
    }
    // cornice, balustrade and corner urns
    b.ring(BS, BS, [[0, 0], [0.25, 0.2], [0.45, 0.5], [0.45, 0.62], [0, 0.66]], white, { y: BY + BH - 0.3, out: true });
    const TY = BY + BH + 0.36;
    for (let k = 0; k < 4; k++) b.at({ ry: (k * Math.PI) / 2 }, () => b.balustrade(BS - 1.4, 0.95, white, { y0: TY, z: BS / 2 - 0.35, tier: 'mid' }));
    for (const sx of [-1, 1]) {
      for (const sz of [-1, 1]) {
        b.box(0.7, 1.0, 0.7, white, { x: sx * (BS / 2 - 0.35), y0: TY, z: sz * (BS / 2 - 0.35) });
        b.lathe([[0, 0], [0.3, 0.05], [0.34, 0.15], [0.2, 0.3], [0.38, 0.6], [0.4, 0.85], [0.22, 1.1], [0.08, 1.35], [0, 1.42]], white, { x: sx * (BS / 2 - 0.35), y: TY + 1.0, z: sz * (BS / 2 - 0.35), seg: 10, tier: 'mid' });
      }
    }
    // open octagonal lantern: columns round a louvred core, entablature
    const OY = TY + 0.2, OH = 4.4, OR = 2.6;
    b.cyl(OR + 0.3, 0.3, white, { y0: OY - 0.1, seg: 8 });
    b.cyl(OR - 0.75, OH, 'mc2_void', { y0: OY + 0.2, seg: 8 });
    b.inTier('mid', () => {
      for (let i = 0; i < 8; i++) {
        const a = (i / 8) * Math.PI * 2, f = a + Math.PI / 8;
        b.cyl(0.17, OH - 0.3, white, { x: Math.sin(a) * OR, y0: OY + 0.2, z: Math.cos(a) * OR, seg: 8 });
        b.box(0.42, 0.22, 0.42, white, { x: Math.sin(a) * OR, y0: OY + OH - 0.32, z: Math.cos(a) * OR, ry: a });
        b.at({ x: Math.sin(f) * (OR - 0.7), y: OY + 0.6, z: Math.cos(f) * (OR - 0.7), ry: f }, () => {
          for (let y = 0.2; y < 3.0; y += 0.34) b.box(1.2, 0.05, 0.3, 'mc2_louvre', { y, rx: 0.7 });
        });
      }
    });
    b.cyl(OR + 0.35, 0.6, white, { y0: OY + OH - 0.1, seg: 8 });
    b.cyl(OR + 0.5, 0.18, white, { y0: OY + OH + 0.5, seg: 8 });
    // smaller octagon with an oculus on every face
    const SY = OY + OH + 0.68;
    b.cyl(1.75, 3.0, white, { y0: SY, seg: 8 });
    b.inTier('mid', () => {
      for (let i = 0; i < 8; i++) {
        const f = (i / 8) * Math.PI * 2 + Math.PI / 8;
        b.at({ x: Math.sin(f) * 1.62, y: SY + 1.5, z: Math.cos(f) * 1.62, ry: f }, () => {
          b.cyl(0.36, 0.06, 'mc2_void', { rx: Math.PI / 2, seg: 14 });
          b.add(new THREE.TorusGeometry(0.42, 0.08, 5, 16), white, { z: 0.02 });
        });
      }
    });
    b.cyl(2.0, 0.4, white, { y0: SY + 3.0, seg: 8 });
    // spire: an octagonal needle with moulded bands, ball and vane
    const PY0 = SY + 3.4, PH = 16.5;
    b.cyl(1.6, PH, white, { y0: PY0, seg: 8, r2: 0.07 });
    b.inTier('mid', () => {
      for (const t of [0.04, 0.3, 0.62]) b.cyl(1.6 * (1 - t) + 0.07 * t + 0.08, 0.22, white, { y0: PY0 + PH * t, seg: 8, r2: 1.6 * (1 - t - 0.013) + 0.07 * (t + 0.013) + 0.06 });
    });
    b.sphere(0.38, 'gold', { y: PY0 + PH + 0.25, seg: 10, rings: 6 });
    vane(b, PY0 + PH + 0.45, 1.3);
  });
}
