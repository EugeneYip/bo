import * as THREE from 'three';

// Faneuil Hall: Georgian brick market hall with white Doric pilasters, arched windows, slate gable
// roof and the open cupola crowned by the gilded grasshopper weathervane. Local facade +z = west
// (Dock Square), cupola near that end.

export default function build(b) {
  const L = b.lib;
  const brick = L.variant('brick', 'fh_brick', { flood: { color: 0xffd6a4, intensity: 1.0, y0: 0, y1: 20, top: 0.3 } });
  const white = L.variant('whitePaint', 'fh_white', { flood: { color: 0xfff0d6, intensity: 1.2, y0: 0, y1: 36, top: 0.7 } });
  const W = 22, D = 40, H = 16.5;
  b.box(W - 1.8, H, D - 1.8, brick, { y0: 0 });
  b.solid(W, H + 7, D);
  const facade = (w, nb, front) => {
    const step = w / nb;
    const holes = [];
    for (let i = 0; i < nb; i++) {
      const x = -w / 2 + step * (i + 0.5);
      holes.push({ x, y: 0.3, w: 2.2, h: 3.6, arch: true, ground: true });
      holes.push({ x, y: 5.6, w: 1.8, h: 4.0, arch: true });
      holes.push({ x, y: 11.2, w: 1.6, h: 2.6 });
    }
    b.wall(w, H, 0.6, holes, brick);
    b.glaze(holes.filter((h) => h.ground), 'winModern', { trim: white, recess: 0.3, litRatio: 0.8 });
    b.glaze(holes.filter((h) => !h.ground), 'winSash', { trim: white, keystone: true });
    // white pilasters, string course and ground floor base
    b.inTier('mid', () => {
      for (let i = 0; i <= nb; i++) b.box(0.7, H - 4.4, 0.25, white, { x: -w / 2 + step * i, y0: 4.4, z: 0.1 });
    });
    b.box(w + 0.2, 0.45, 0.3, white, { y0: 4.3, z: 0.1 });
    b.box(w + 0.1, 0.6, 0.2, 'granite', { y0: 0, z: 0.08 });
  };
  for (const [w, nb, ry, off] of [[W, 5, 0, D / 2], [W, 5, Math.PI, D / 2], [D, 9, Math.PI / 2, W / 2], [D, 9, -Math.PI / 2, W / 2]]) {
    b.at({ ry }, () => b.at({ z: off }, () => facade(w, nb, ry === 0)));
  }
  // cornice with modillions, slate gable roof, pedimented gable ends with lunettes
  b.ring(W, D, [[0, 0], [0.3, 0.3], [0.55, 0.6], [0.2, 0.75]], white, { y: H, out: true });
  b.gable(D + 0.8, W + 1.2, 7.0, 'slate', { y0: H + 0.7, ry: Math.PI / 2 });
  for (const s of [-1, 1]) {
    b.at({ z: s * (D / 2 + 0.05), y: H + 0.7, ry: s > 0 ? 0 : Math.PI }, () => {
      const t = new THREE.Shape();
      t.moveTo(-W / 2, 0).lineTo(W / 2, 0).lineTo(0, 6.6).lineTo(-W / 2, 0);
      b.extrude(t, 0.3, white, { z: 0.3 });
      b.pane(semi(2.2), 'winFan', { y: 1.2, z: 0.32, uvRect: [0, 0.75, 0.5, 1] });
    });
  }
  // dormers along the roof
  b.inTier('mid', () => {
    for (const s of [-1, 1]) for (let i = 0; i < 5; i++) {
      const z = -14 + i * 6.5;
      b.at({ x: s * 6.0, y: H + 2.8, z, ry: (s * Math.PI) / 2 }, () => {
        b.box(2.0, 2.2, 2.6, white, { y0: 0, z: -0.8 });
        b.gable(2.4, 3.0, 1.0, 'slate', { y0: 2.2, z: -0.8, ry: Math.PI / 2 });
        b.quad(1.2, 1.5, 'winSash', { y: 1.1, z: 0.52, uvRect: [0.5, 0, 1, 1] });
      });
    }
  });
  // ---------------------------------------------------------------- cupola + grasshopper
  b.at({ y: H + 7.2, z: D / 2 - 8 }, () => {
    b.box(4.4, 2.6, 4.4, white, { y0: -1.6 });
    b.ring(4.4, 4.4, [[0, 0], [0.3, 0.25], [0.15, 0.4]], white, { y: 1.0, out: true });
    for (let i = 0; i < 8; i++) {
      const a = (i / 8) * Math.PI * 2;
      b.cyl(0.13, 3.0, white, { x: Math.sin(a) * 1.6, y0: 1.4, z: Math.cos(a) * 1.6, seg: 8, tier: 'mid' });
    }
    b.cyl(1.25, 3.0, 'louver', { y0: 1.4, seg: 8 });
    b.cyl(2.0, 0.5, white, { y0: 4.4, seg: 8 });
    b.lathe([[1.9, 4.9], [1.7, 5.6], [1.1, 6.4], [0.3, 6.9], [0.12, 7.2]], 'copper', { seg: 16 });
    b.cyl(0.05, 1.6, 'gold', { y0: 7.1, seg: 6 });
    // grasshopper weathervane (stylised: body, head, legs)
    b.at({ y: 8.2 }, () => {
      b.add(new THREE.CapsuleGeometry(0.16, 1.1, 4, 8).rotateZ(Math.PI / 2), 'gold', { tier: 'base' });
      b.sphere(0.2, 'gold', { x: 0.75, y: 0.05 });
      for (const sz of [-1, 1]) {
        b.box(0.7, 0.06, 0.06, 'gold', { x: -0.3, y: -0.2, z: sz * 0.14, rz: 0.7 });
        b.box(0.5, 0.05, 0.05, 'gold', { x: 0.25, y: -0.25, z: sz * 0.12, rz: -0.6 });
      }
      b.box(0.9, 0.04, 0.3, 'gold', { x: -0.2, y: 0.18, rz: 0.12 });
    });
  });
  return { lod: { near: 120, mid: 700, cull: 2400 } };
}

function semi(w) {
  const s = new THREE.Shape();
  s.moveTo(-w / 2, 0).lineTo(w / 2, 0);
  s.absarc(0, 0, w / 2, 0, Math.PI, false);
  return s;
}
