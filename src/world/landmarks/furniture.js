import * as THREE from 'three';

// Plaza furniture shared by the landmark sites: clipped hedges that read as shrubs (a core with
// lumpy, overlapping crowns, never a grass cube), slatted benches on cast-iron standards, cast-iron
// bollards, stone planters with shrubs and tree pits with iron grilles. All pieces batch into a
// few shared materials.

export function furnitureMaterials(L) {
  if (L.defs.lm_shrub) return;
  L.define('lm_shrub', { pbr: 'leafy_grass', arm: true, scale: 0.9, rgb: [0.42, 0.58, 0.3], macro: 0.35, normalScale: 2.0 });
  L.define('lm_castIron', { color: 0x1c211d, metal: 0.55, rough: 0.5, macro: 0.05 });
  L.define('lm_slat', { pbr: 'wood_planks', scale: 1.2, color: 0x8a6a48, rough: 0.7, macro: 0.08 });
  L.define('lm_soil', { pbr: 'gravel_floor', scale: 1.5, color: 0x4a3c30, rough: 1, macro: 0.2, ao: false });
  L.define('lm_planter', { pbr: 'concrete_wall_008', arm: true, scale: 3, rgb: [1.3, 1.28, 1.22], macro: 0.06, grime: 0.12 });
}

/**
 * Clipped hedge, w (x) by d (z), h tall, standing on y0, centred at x, z (in the builder frame):
 * a clipped body with slightly bellied sides and rounded shoulders, broken up by leaf clumps
 * sunk into its top and flanks, so it reads as a sheared shrub, neither a grass cube nor a row of
 * balls.
 */
export function hedge(b, x, y0, z, w, h, d, o = {}) {
  furnitureMaterials(b.lib);
  const tier = o.tier || 'mid';
  const alongX = w >= d;
  const len = alongX ? w : d, wid = alongX ? d : w;
  const hw = wid / 2, rc = Math.min(0.32, wid * 0.22, h * 0.45);
  const sh = new THREE.Shape();
  sh.moveTo(-hw * 0.92, 0);
  sh.lineTo(hw * 0.92, 0);
  sh.quadraticCurveTo(hw * 1.02, h * 0.4, hw, h - rc);
  sh.quadraticCurveTo(hw, h, hw - rc, h);
  sh.quadraticCurveTo(0, h + Math.min(0.06, wid * 0.03), -hw + rc, h);
  sh.quadraticCurveTo(-hw, h, -hw, h - rc);
  sh.quadraticCurveTo(-hw * 1.02, h * 0.4, -hw * 0.92, 0);
  const frame = alongX ? { x: x + len / 2, y: y0, z, ry: Math.PI / 2 } : { x, y: y0, z: z + len / 2 };
  b.at(frame, () => b.extrude(sh, len, 'lm_shrub', { tier, curveSegments: 4, tint: 0xc4c4c4 }));
  // leaf clumps: small, squat and mostly sunk, so they only break the sheared surface
  const P = (l, c, y) => (alongX ? { x: x + l, y, z: z + c } : { x: x + c, y, z: z + l });
  const nTop = Math.round(len * wid * 0.9);
  for (let i = 0; i < nTop; i++) {
    const r = 0.2 + b.rand() * 0.16;
    const l = (b.rand() - 0.5) * (len - 0.4), c = (b.rand() - 0.5) * (wid - 0.5);
    b.sphere(r, 'lm_shrub', { ...P(l, c, y0 + h - r * 0.42), sy: 0.55, seg: 8, rings: 5, uv: 'box', tier });
  }
  const nSide = Math.round(len * 1.1);
  for (const sd of [-1, 1]) {
    for (let i = 0; i < nSide; i++) {
      const r = 0.18 + b.rand() * 0.14;
      const l = (b.rand() - 0.5) * (len - 0.4);
      const yy = y0 + h * (0.3 + b.rand() * 0.5);
      b.sphere(r, 'lm_shrub', { ...P(l, sd * (hw - r * 0.45), yy), [alongX ? 'sz' : 'sx']: 0.5, seg: 8, rings: 5, uv: 'box', tier, tint: 0xd8d8d8 });
    }
  }
}

/** Park bench (1.9 m) on two cast-iron standards, seat facing +z after ry. */
export function bench(b, x, y0, z, ry = 0, o = {}) {
  furnitureMaterials(b.lib);
  const tier = o.tier || 'near';
  b.at({ x, y: y0, z, ry }, () => {
    b.inTier(tier, () => {
      // standards: front leg, back leg running up into the back bearer, seat bearer, scrolled arm
      const V = (sx, y, z) => new THREE.Vector3(sx, y, z);
      for (const sx of [-0.85, 0.85]) {
        b.strut(V(sx, 0, 0.21), V(sx, 0.42, 0.18), 0.05, 'lm_castIron');
        b.strut(V(sx, 0, -0.24), V(sx, 0.44, -0.2), 0.05, 'lm_castIron');
        b.strut(V(sx, 0.44, -0.2), V(sx, 0.88, -0.3), 0.045, 'lm_castIron');
        b.strut(V(sx, 0.41, 0.25), V(sx, 0.42, -0.22), 0.045, 'lm_castIron');
        b.strut(V(sx, 0.42, 0.2), V(sx, 0.63, 0.25), 0.04, 'lm_castIron');
        b.strut(V(sx, 0.64, 0.27), V(sx, 0.66, -0.2), 0.05, 'lm_castIron');
        b.sphere(0.035, 'lm_castIron', { x: sx, y: 0.64, z: 0.28, seg: 8, rings: 5 });
      }
      // seat and back slats
      for (let i = 0; i < 4; i++) b.box(1.9, 0.035, 0.085, 'lm_slat', { y0: 0.43 + i * 0.006, z: 0.16 - i * 0.105 });
      for (let i = 0; i < 3; i++) b.box(1.9, 0.08, 0.03, 'lm_slat', { y: 0.56 + i * 0.11, z: -0.22 - i * 0.025, rx: -0.24 });
    });
  });
  b.solid(1.9, 0.9, 0.62, { x, y0, z, ry });
}

/** Cast-iron bollard (0.95 m) with a collar and a domed cap. */
export function bollard(b, x, y0, z, o = {}) {
  furnitureMaterials(b.lib);
  b.lathe([[0, 0], [0.13, 0], [0.13, 0.05], [0.1, 0.1], [0.085, 0.62], [0.11, 0.66], [0.11, 0.72], [0.085, 0.75], [0.085, 0.86], [0.06, 0.93], [0.02, 0.96], [0, 0.965]], 'lm_castIron', { x, y: y0, z, seg: 10, tier: o.tier || 'mid' });
}

/** Square stone planter (w x d, h) with soil and shrubs. */
export function planter(b, x, y0, z, w, d, h = 0.6, o = {}) {
  furnitureMaterials(b.lib);
  const t = 0.14;
  b.box(w, h, t, 'lm_planter', { x, y0, z: z - d / 2 + t / 2 });
  b.box(w, h, t, 'lm_planter', { x, y0, z: z + d / 2 - t / 2 });
  b.box(t, h, d - 2 * t, 'lm_planter', { x: x - w / 2 + t / 2, y0, z });
  b.box(t, h, d - 2 * t, 'lm_planter', { x: x + w / 2 - t / 2, y0, z });
  b.box(w + 0.06, 0.06, d + 0.06, 'lm_planter', { x, y0: y0 + h, z, tint: 0xeeeae4, tier: 'mid' });
  b.box(w - 2 * t, 0.04, d - 2 * t, 'lm_soil', { x, y0: y0 + h - 0.12, z, tier: 'mid' });
  if (o.shrub !== false) hedge(b, x, y0 + h - 0.1, z, w - 0.45, o.shrubH ?? 0.7, d - 0.45);
  b.solid(w, h, d, { x, y0, z });
}

/** Tree pit: a square iron grille with a ring round the trunk, flush with the paving at y. */
export function treePit(b, x, y, z, s = 1.6) {
  furnitureMaterials(b.lib);
  b.box(s + 0.16, 0.03, s + 0.16, 'graniteDark', { x, y0: y - 0.02, z, tier: 'mid' });
  b.box(s, 0.035, s, 'lm_soil', { x, y0: y - 0.015, z, tier: 'mid' });
  b.inTier('near', () => {
    for (let i = 1; i < 10; i++) b.box(0.035, 0.02, s, 'lm_castIron', { x: x - s / 2 + (s * i) / 10, y0: y, z });
    for (const sz of [-1, 1]) b.box(s, 0.025, 0.05, 'lm_castIron', { x, y0: y, z: z + sz * (s / 2 - 0.025) });
  });
  b.lathe([[0.3, 0], [0.36, 0], [0.36, 0.03], [0.3, 0.03]], 'lm_castIron', { x, y, z, seg: 16, tier: 'mid' });
}
