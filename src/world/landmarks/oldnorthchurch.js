// Old North Church (1723): Georgian brick nave with round-headed windows and a brick tower carrying
// the white multi-tier wooden steeple (~58 m). Local facade +z faces Salem Street.

export default function build(b) {
  const L = b.lib;
  const brick = L.variant('brickOld', 'on_brick', { flood: { color: 0xffd7a6, intensity: 0.9, y0: 0, y1: 26, top: 0.3 } });
  const white = L.variant('whitePaint', 'on_white', { flood: { color: 0xfff2dc, intensity: 1.4, y0: 20, y1: 60, top: 0.8 } });

  // ---------------------------------------------------------------- nave
  const NW = 15, NL = 25, NH = 12.5;
  const nz = -4.5; // nave centre
  b.box(NW - 0.6, NH, NL - 0.6, brick, { y0: 0, z: nz });
  b.solid(NW, NH + 6, NL, { z: nz });
  for (const s of [-1, 1]) {
    b.at({ x: (s * NW) / 2, z: nz, ry: (s * Math.PI) / 2 }, () => {
      const holes = [];
      for (let i = 0; i < 5; i++) {
        const x = -9.6 + i * 4.8;
        holes.push({ x, y: 1.2, w: 1.5, h: 3.0, arch: true });
        holes.push({ x, y: 6.0, w: 1.7, h: 4.6, arch: true });
      }
      b.wall(NL, NH, 0.6, holes, brick);
      b.glaze(holes, 'winFan', { trim: white });
    });
  }
  // east end with Palladian window
  b.at({ z: nz - NL / 2, ry: Math.PI }, () => {
    const holes = [{ x: 0, y: 4.5, w: 2.4, h: 6, arch: true }, { x: -2.2, y: 4.5, w: 1.0, h: 4.0 }, { x: 2.2, y: 4.5, w: 1.0, h: 4.0 }];
    b.wall(NW, NH, 0.6, holes, brick);
    b.glaze(holes, 'winFan', { trim: white });
  });
  // modillion cornice + gable roof (slate) + pediment ends
  b.ring(NW, NL, [[0, 0], [0.25, 0.25], [0.45, 0.55], [0.15, 0.65]], white, { y: NH, z: nz });
  b.gable(NL + 0.6, NW + 1.0, 5.8, 'slate', { y0: NH + 0.55, z: nz, ry: Math.PI / 2 });
  b.inTier('mid', () => {
    for (let i = 0; i < 24; i++) for (const s of [-1, 1]) b.box(0.18, 0.18, 0.4, white, { x: s * (NW / 2 + 0.2), y: NH + 0.1, z: nz - NL / 2 + 0.6 + i * 1.03, ry: Math.PI / 2 });
  });

  // ---------------------------------------------------------------- brick tower
  const TW = 7.4;
  const tz = nz + NL / 2 + TW / 2 - 0.4;
  const TH = 26;
  b.box(TW, TH, TW, brick, { y0: 0, z: tz });
  b.solid(TW, TH, TW, { z: tz });
  for (let k = 0; k < 4; k++) {
    if (k === 2) continue;
    b.at({ z: tz, ry: (k * Math.PI) / 2 }, () => {
      b.at({ z: TW / 2 + 0.01 }, () => {
        const holes = k === 0 ? [{ x: 0, y: 0, w: 2.2, h: 4.0, arch: true, door: true }, { x: 0, y: 7, w: 1.6, h: 3.6, arch: true }, { x: 0, y: 13.5, w: 1.4, h: 3.0, arch: true }, { x: 0, y: 19.5, w: 1.5, h: 3.4, arch: true }] : [{ x: 0, y: 7, w: 1.4, h: 3.2, arch: true }, { x: 0, y: 13.5, w: 1.3, h: 2.9, arch: true }, { x: 0, y: 19.5, w: 1.5, h: 3.4, arch: true }];
        b.wall(TW, TH, 0.4, holes, brick);
        b.glaze(holes.filter((h) => !h.door), 'winFan', { trim: white });
        b.glaze(holes.filter((h) => h.door), 'door', { recess: 0.3, trim: white });
        // white quoin-like string courses
        for (const y of [6.2, 12.6, 18.6]) b.box(TW + 0.3, 0.3, 0.25, white, { y0: y, z: 0.05, tier: 'mid' });
      });
    });
  }
  b.ring(TW, TW, [[0, 0], [0.3, 0.3], [0.5, 0.6], [0.2, 0.75]], white, { y: TH, z: tz });

  // ---------------------------------------------------------------- white steeple
  b.at({ z: tz, y: TH + 0.75 }, () => {
    // stage 1: square belfry with arched louvres, pilasters, cornice and urns
    const s1 = 6.2, h1 = 6.4;
    b.box(s1, h1, s1, white, { y0: 0 });
    for (let k = 0; k < 4; k++) {
      b.at({ ry: (k * Math.PI) / 2 }, () => {
        b.pane(arch(1.7, 3.8), 'louver', { y: 1.4, z: s1 / 2 + 0.01 });
        for (const x of [-2.6, 2.6]) b.box(0.55, h1, 0.25, white, { x, y0: 0, z: s1 / 2 + 0.1, tier: 'mid' });
        b.balustrade(s1 + 0.6, 1.0, white, { y0: -0.75, z: s1 / 2 + 0.55 });
      });
    }
    b.ring(s1, s1, [[0, 0], [0.35, 0.3], [0.55, 0.6], [0.25, 0.75]], white, { y: h1 });
    for (const sx of [-1, 1]) for (const sz of [-1, 1]) b.lathe(urn(), white, { x: sx * 3.0, y: h1 + 0.75, z: sz * 3.0, seg: 10, tier: 'mid' });
    // stage 2: smaller square lantern with arched openings
    const y2 = h1 + 0.75, s2 = 4.4, h2 = 5.0;
    b.box(s2, h2, s2, white, { y0: y2 });
    for (let k = 0; k < 4; k++) {
      b.at({ ry: (k * Math.PI) / 2 }, () => {
        b.pane(arch(1.4, 3.2), 'louver', { y: y2 + 0.9, z: s2 / 2 + 0.01 });
        for (const x of [-1.8, 1.8]) b.box(0.4, h2, 0.2, white, { x, y0: y2, z: s2 / 2 + 0.08, tier: 'mid' });
      });
    }
    b.ring(s2, s2, [[0, 0], [0.3, 0.3], [0.45, 0.55], [0.2, 0.65]], white, { y: y2 + h2 });
    for (const sx of [-1, 1]) for (const sz of [-1, 1]) b.lathe(urn(0.7), white, { x: sx * 2.15, y: y2 + h2 + 0.65, z: sz * 2.15, seg: 10, tier: 'mid' });
    // stage 3: octagonal drum with openings
    const y3 = y2 + h2 + 0.65;
    b.cyl(1.9, 3.6, white, { y0: y3, seg: 8 });
    b.lathe([[2.05, y3 + 3.6], [2.2, y3 + 3.8], [1.8, y3 + 4.0]], white, { seg: 8 });
    // spire
    const y4 = y3 + 4.0;
    b.cyl(1.75, 14.5, white, { y0: y4, r2: 0.12, seg: 8 });
    b.cyl(0.08, 2.2, 'gold', { y0: y4 + 14.4, seg: 6 });
    b.sphere(0.32, 'gold', { y: y4 + 15.3 });
    b.box(1.4, 0.5, 0.06, 'gold', { y: y4 + 16.1, x: 0.45 });
  });
  // front steps
  b.box(4, 0.3, 1.2, 'granite', { y0: 0, z: tz + TW / 2 + 0.6 });
  return { lod: { near: 120, mid: 700, cull: 2400 } };
}

import * as THREE from 'three';
function arch(w, h) {
  const s = new THREE.Shape();
  const r = w / 2;
  s.moveTo(-r, 0).lineTo(r, 0).lineTo(r, h - r);
  s.absarc(0, h - r, r, 0, Math.PI, false);
  s.lineTo(-r, 0);
  return s;
}
function urn(k = 1) {
  return [[0.32 * k, 0], [0.42 * k, 0.3 * k], [0.3 * k, 0.8 * k], [0.14 * k, 1.0 * k], [0.2 * k, 1.15 * k], [0.02, 1.4 * k]];
}
