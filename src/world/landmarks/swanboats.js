import * as THREE from 'three';

// Swan boats on the Public Garden lagoon: a small timber landing with a canopy and a few pedal
// pontoon boats, each carrying benches and a big white swan at the stern. Local +z = shore side.

let WL = -0.1; // pond surface; set from ctx.world.pondLevel at build time

export default function build(b, def, ctx) {
  WL = ctx?.world?.pondLevel ?? ctx?.world?.water?.pondLevel ?? WL;
  const L = b.lib;
  L.define('sw_swan', { color: 0xf7f5ef, rough: 0.55, flood: { color: 0xfff6e8, intensity: 0.8, y0: -2, y1: 4, top: 0.6 } });
  // landing with canopy at the shore edge
  b.box(12, 0.4, 5, 'wood', { y0: WL + 0.5, z: 8.5 });
  b.solid(12, 2, 5, { y0: WL - 1, z: 8.5 });
  b.inTier('mid', () => {
    for (const x of [-5.6, 5.6]) for (const z of [6.4, 10.6]) b.cyl(0.1, 3, 'whitePaint', { x, y0: WL + 0.9, z, seg: 6 });
    for (let x = -5.5; x <= 5.5; x += 1.1) b.cyl(0.18, 4.6, 'rope', { x, y: WL + 0.75, z: 8.5, rx: Math.PI / 2, seg: 6 });
  });
  b.gable(12.6, 5.6, 1.1, 'awnGreen', { y0: WL + 3.9, z: 8.5 });
  const boats = [[-6, -2.5, 0.2], [5.5, -1.0, -0.15], [-1, -8.5, 0.6], [9, -7, 0.9]];
  for (const [x, z, ry] of boats) boat(b, x, z, ry + b.rand() * 0.1);
  // gentle bobbing
  let root = null;
  return {
    lod: { near: 90, mid: 500, cull: 1200 },
    moves: true,
    update(t, night, entry) {
      if (!root) root = entry.object;
      root.position.y = (entry.baseY ?? (entry.baseY = root.position.y)) + Math.sin(t * 0.9) * 0.03;
    },
  };
}

function boat(b, x, z, ry) {
  b.at({ x, z, ry }, () => {
    // two pontoons
    for (const s of [-1, 1]) {
      b.add(new THREE.CapsuleGeometry(0.42, 5.6, 4, 10).rotateX(Math.PI / 2), 'whitePaint', { x: s * 1.0, y: WL + 0.05 });
    }
    b.box(2.8, 0.18, 6.0, 'woodDark', { y0: WL + 0.42 });
    b.inTier('mid', () => {
      for (let i = 0; i < 5; i++) {
        b.box(2.6, 0.12, 0.45, 'wood', { y0: WL + 0.95, z: -2.4 + i * 0.95 });
        b.box(2.6, 0.5, 0.08, 'wood', { y0: WL + 1.0, z: -2.62 + i * 0.95 });
        for (const s of [-1, 1]) b.box(0.08, 0.5, 0.45, 'woodDark', { x: s * 1.25, y0: WL + 0.6, z: -2.4 + i * 0.95 });
      }
    });
    // swan at the stern (+z), seat for the pedal driver inside
    b.at({ z: 2.6, y: WL + 0.6 }, () => {
      b.add(new THREE.SphereGeometry(1.0, 14, 10).scale(1.15, 0.85, 1.25), 'sw_swan', { y: 0.7 });
      for (const s of [-1, 1]) b.add(new THREE.SphereGeometry(0.8, 10, 8).scale(0.35, 0.75, 1.3), 'sw_swan', { x: s * 0.95, y: 1.15, z: 0.1, rz: s * 0.25 });
      b.add(new THREE.TubeGeometry(new THREE.CatmullRomCurve3([new THREE.Vector3(0, 1.1, -0.8), new THREE.Vector3(0, 1.9, -1.15), new THREE.Vector3(0, 2.6, -0.95), new THREE.Vector3(0, 2.9, -0.72)]), 10, 0.17, 8), 'sw_swan', { uv: 'keep' });
      b.sphere(0.24, 'sw_swan', { y: 2.96, z: -0.78 });
      b.cyl(0.08, 0.32, 'yellow', { y: 2.93, z: -1.08, rx: -Math.PI / 2, r2: 0.02, seg: 6 });
    });
  });
}
