import * as THREE from 'three';

// Park Street Church: brick meeting house with the tall white Georgian steeple (≈66 m) rising in
// stages over a curved Ionic porch. Local facade +z (toward Tremont Street and the Common).

export default function build(b) {
  const L = b.lib;
  const brick = L.variant('brick', 'ps_brick', { flood: { color: 0xffd6a8, intensity: 0.8, y0: 0, y1: 22, top: 0.2 } });
  const white = L.variant('whitePaint', 'ps_white', { flood: { color: 0xfff4e0, intensity: 1.6, y0: 18, y1: 66, top: 0.8 } });

  // nave
  const NW = 19, NL = 22, NH = 15, NZ = -6;
  b.box(NW - 1.4, NH, NL, brick, { y0: 0, z: NZ });
  b.solid(NW, NH + 6, NL, { z: NZ });
  for (const s of [-1, 1]) {
    b.at({ x: (s * NW) / 2, z: NZ, ry: (s * Math.PI) / 2 }, () => {
      const holes = [];
      for (let i = 0; i < 4; i++) {
        const x = -NL / 2 + 3 + i * 5.3;
        holes.push({ x, y: 1.2, w: 1.6, h: 2.6 });
        holes.push({ x, y: 6.0, w: 2.0, h: 6.0, arch: true });
      }
      b.wall(NL, NH, 0.4, holes, brick);
      b.glaze(holes, 'winChurch', { trim: white, litRatio: 0.7 });
    });
  }
  b.ring(NW, NL, [[0, 0], [0.3, 0.3], [0.5, 0.6], [0.1, 0.7]], white, { y: NH, z: NZ, out: true });
  b.gable(NL + 0.6, NW + 1.0, 5.5, 'slate', { y0: NH + 0.6, z: NZ, ry: Math.PI / 2 });

  // tower: brick base with arched door, then white stages
  const TZ = 7.5, T = 8.4;
  b.box(T - 1.2, 19, T - 1.2, brick, { y0: 0, z: TZ });
  b.solid(T, 19, T, { z: TZ });
  b.at({ z: TZ + T / 2 }, () => {
    const holes = [{ x: 0, y: 0, w: 2.4, h: 4.4, arch: true }, { x: 0, y: 8.5, w: 1.8, h: 4.2, arch: true }, { x: 0, y: 15, w: 1.6, h: 1.6, arch: true }];
    b.wall(T, 19, 0.3, holes, brick, { z: 0.02 });
    b.glaze(holes, 'winChurch', { trim: white, keystone: true });
  });
  b.ring(T, T, [[0, 0], [0.3, 0.3], [0.5, 0.6], [0.1, 0.8]], white, { y: 18.4, z: TZ, out: true });
  // curved Ionic porch around the tower foot
  b.inTier('mid', () => {
    for (let i = 0; i < 7; i++) {
      const a = -Math.PI / 2 + (i / 6) * Math.PI;
      b.at({ x: Math.sin(a) * 6.2, z: TZ + 1.2 + Math.cos(a) * 3.8 }, () => b.colonnade(1, 0, 0, 0, 0.6, 4.6, 0.28, white, { order: 'ionic' }));
    }
  });
  b.add(halfDisc(6.9, 4.5, 0.7), white, { y: 5.2, z: TZ + 1.2 });
  b.add(halfDisc(6.9, 4.5, 0.6), 'granite', { y: 0, z: TZ + 1.2 });
  b.balustrade(8.0, 0.9, white, { y0: 5.9, z: TZ + 5.6 });

  // white steeple stages
  const stage = (y, w, h, cols) => {
    b.box(w, h, w, white, { y0: y, z: TZ });
    b.ring(w, w, [[0, 0], [0.25, 0.25], [0.35, 0.5], [0.05, 0.6]], white, { y: y + h - 0.6, z: TZ, out: true });
    b.inTier('mid', () => {
      for (let k = 0; k < 4; k++) {
        b.at({ z: TZ, ry: (k * Math.PI) / 2 }, () => {
          b.quad(w * 0.34, h * 0.6, 'louver', { y: y + h * 0.48, z: w / 2 + 0.02, uvRect: [0, 0, 1, 1] });
          for (const x of [-w / 2 + 0.3, w / 2 - 0.3]) b.box(0.4, h - 0.8, 0.3, white, { x, y0: y + 0.1, z: w / 2 + 0.1 });
          if (cols) for (const x of [-w * 0.3, w * 0.3]) b.cyl(0.2, h - 1.2, white, { x, y0: y + 0.4, z: w / 2 + 0.5, seg: 8 });
        });
      }
      for (const sx of [-1, 1]) for (const sz of [-1, 1]) b.lathe([[0.25, 0], [0.38, 0.3], [0.2, 0.8], [0.06, 1.1]], white, { x: (sx * w) / 2, y: y + h, z: TZ + (sz * w) / 2, seg: 8 });
    });
  };
  stage(19.2, 7.4, 6.6, true);
  stage(25.8, 6.0, 5.8, true);
  stage(31.6, 4.8, 5.2, false);
  // octagonal lantern + spire
  b.cyl(2.2, 4.4, white, { y0: 36.8, z: TZ, seg: 8 });
  b.cyl(2.5, 0.5, white, { y0: 41.2, z: TZ, seg: 8 });
  b.cyl(1.9, 22, white, { y0: 41.7, z: TZ, r2: 0.08, seg: 8 });
  b.cyl(0.05, 2.4, 'gold', { y0: 63.6, z: TZ, seg: 6 });
  b.sphere(0.22, 'gold', { y: 64.4, z: TZ });
  return { lod: { near: 120, mid: 800, cull: 3000 } };
}

function halfDisc(rx, rz, h) {
  const s = new THREE.Shape();
  s.moveTo(-rx, 0);
  for (let i = 0; i <= 16; i++) {
    const a = Math.PI - (i / 16) * Math.PI;
    s.lineTo(Math.cos(a) * rx, -Math.sin(a) * rz);
  }
  s.lineTo(-rx, 0);
  const g = new THREE.ExtrudeGeometry(s, { depth: h, bevelEnabled: false });
  g.rotateX(-Math.PI / 2);
  return g;
}
