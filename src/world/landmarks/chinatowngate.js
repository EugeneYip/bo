import * as THREE from 'three';

// Chinatown gate: a paifang spanning the street — two granite-footed red columns on the sidewalks,
// carved beams, a blank decorative central panel and a green glazed-tile roof with upturned eaves,
// guardian lions at the feet. Clearance under the beams ≥ 6.5 m. Local x across the street.

export default function build(b) {
  const L = b.lib;
  L.define('cg_red', { color: 0xa3201b, rough: 0.55, flood: { color: 0xffd8b0, intensity: 1.2, y0: 0, y1: 12, top: 0.6 } });
  L.define('cg_tile', { color: 0x2e7a4f, rough: 0.4, metal: 0.1, side: 'double', flood: { color: 0xe0ffe8, intensity: 0.9, y0: 6, y1: 13, top: 0.9 } });
  L.define('cg_gold', { color: 0xd8a640, rough: 0.35, metal: 0.8, flood: { color: 0xfff0d0, intensity: 1.0, y0: 6, y1: 13, top: 0.6 } });
  const X = 7.2;
  for (const s of [-1, 1]) {
    b.at({ x: s * X }, () => {
      b.box(1.9, 1.0, 1.9, 'granite', { y0: 0 });
      b.box(1.5, 0.4, 1.5, 'granite', { y0: 1.0 });
      b.cyl(0.5, 9.6, 'cg_red', { y0: 1.4, seg: 16 });
      b.collider(0, 5.5, 0, 0.95, 5.5, 0.95);
      // braces (dougong-like) under the beam
      b.box(1.6, 0.5, 1.2, 'cg_red', { y0: 6.6, x: -s * 0.6 });
      // guardian lion on a plinth beside the column
      b.at({ z: 1.6 }, () => {
        b.box(1.0, 0.9, 1.4, 'granite', { y0: 0 });
        b.add(new THREE.SphereGeometry(0.45, 10, 8).scale(1, 1.2, 1.3), 'granite', { y: 1.4 });
        b.sphere(0.36, 'granite', { y: 2.0, z: 0.3 });
      });
    });
  }
  // beams and central panel
  b.box(2 * X + 2.4, 0.7, 0.8, 'cg_red', { y0: 7.0 });
  b.box(2 * X + 1.0, 0.5, 0.7, 'cg_tile', { y0: 7.7 });
  b.box(2 * X + 2.0, 0.8, 0.8, 'cg_red', { y0: 8.2 });
  b.box(4.6, 1.8, 0.3, 'cg_gold', { y0: 6.1 + 0.9, z: 0.45 });
  b.box(4.0, 1.4, 0.32, 'cg_red', { y0: 7.2, z: 0.47 });
  b.inTier('mid', () => {
    for (let i = 0; i < 9; i++) b.box(0.5, 0.4, 0.9, 'cg_gold', { x: -X + (i * X * 2) / 8, y0: 9.0 });
    for (const s of [-1, 1]) for (let i = 0; i < 3; i++) b.box(1.2, 0.5, 0.85, 'cg_tile', { x: s * (2.2 + i * 1.6), y0: 7.75, z: 0 });
  });
  // roof with upturned eaves + ridge with end ornaments
  b.add(roofGeo(2 * X + 4.4, 3.4, 2.2), 'cg_tile', { y: 9.4, uv: 'box' });
  b.box(2 * X + 1.4, 0.45, 0.5, 'cg_tile', { y0: 11.5 });
  for (const s of [-1, 1]) b.add(new THREE.ConeGeometry(0.35, 1.1, 6).rotateZ(s * 0.6), 'cg_gold', { x: s * (X + 0.6), y: 12.2 });
  b.sphere(0.4, 'cg_gold', { y: 12.2 });
  return { lod: { near: 90, mid: 600, cull: 1800 } };
}

/** Hipped roof whose eaves curve up at the corners: w along x, d along z, rise h. */
function roofGeo(w, d, h) {
  const nx = 16, nz = 6;
  const pos = [], idx = [];
  for (let j = 0; j <= nz; j++) {
    for (let i = 0; i <= nx; i++) {
      const u = i / nx * 2 - 1, v = j / nz * 2 - 1;
      const edge = Math.max(Math.abs(v), 0);
      const corner = Math.pow(Math.abs(u), 6);
      const y = h * (1 - Math.pow(edge, 0.7)) + corner * 0.9 + Math.pow(Math.abs(v), 4) * 0.25;
      pos.push((u * w) / 2, y, (v * d) / 2);
    }
  }
  for (let j = 0; j < nz; j++) for (let i = 0; i < nx; i++) {
    const a = j * (nx + 1) + i, c = a + nx + 1;
    idx.push(a, c, a + 1, a + 1, c, c + 1);
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setIndex(idx);
  g.computeVertexNormals();
  return g;
}
