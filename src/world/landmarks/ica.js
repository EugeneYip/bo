// Waterfront contemporary art museum (generic): a glass-and-panel gallery box cantilevered out over
// the harborwalk, a stepped timber grandstand beneath it, a glass lobby, a frosted theater block and
// a glazed media room hanging from the cantilever's underside. Local +z = harbor (north).

export default function build(b) {
  const L = b.lib;
  L.define('ica_frost', { color: 0xd8e2e6, rough: 0.25, metal: 0.2, envBoost: 1.3, flood: { color: 0xe8f4ff, intensity: 0.8, y0: 0, y1: 26, top: 0.5 } });
  L.define('ica_panel', { color: 0xe9ecee, rough: 0.5, flood: { color: 0xeef6ff, intensity: 0.9, y0: 0, y1: 26, top: 0.5 } });
  // glass lobby (ground) + theater block (frosted)
  b.box(26, 6, 18, 'glassBlue', { x: 10, y0: 0, z: -12 });
  b.box(28, 13, 20, 'ica_frost', { x: -15, y0: 0, z: -11 });
  b.solid(56, 13, 22, { x: -2, z: -11 });
  b.inTier('mid', () => {
    for (let i = 0; i <= 10; i++) b.box(0.15, 6, 0.15, 'steelDark', { x: -3 + i * 2.6, y0: 0, z: -2.95 });
    for (let i = 0; i <= 14; i++) b.box(0.35, 13, 0.25, 'ica_panel', { x: -29 + i * 2, y0: 0, z: -0.9 });
  });
  // the gallery box, cantilevered toward the harbor
  const GY = 13.5, GH = 10, GZ0 = -20, GZ1 = 22;
  b.box(60, GH, GZ1 - GZ0, 'ica_frost', { y0: GY, z: (GZ0 + GZ1) / 2 });
  b.collider(0, GY + GH / 2, (GZ0 + GZ1) / 2, 30, GH / 2, (GZ1 - GZ0) / 2);
  b.box(60.4, 0.6, GZ1 - GZ0 + 0.4, 'ica_panel', { y0: GY + GH });
  // fully glazed harbor face of the gallery box
  b.box(59.6, GH - 0.6, 0.2, 'glassDark', { y0: GY + 0.3, z: GZ1 + 0.02 });
  b.box(60.4, 0.8, GZ1 - GZ0 + 0.4, 'ica_panel', { y0: GY - 0.8, z: (GZ0 + GZ1) / 2 });
  b.inTier('mid', () => {
    for (let i = 0; i <= 30; i++) {
      b.box(0.25, GH, 0.5, 'ica_panel', { x: -30 + i * 2, y0: GY, z: GZ1 + 0.1 });
    }
    for (let i = 0; i <= 21; i++) for (const s of [-1, 1]) b.box(0.5, GH, 0.25, 'ica_panel', { x: s * 30.1, y0: GY, z: GZ0 + i * 2 });
  });
  // glazed media room hanging beneath the cantilever, stepping down toward the water
  b.frustum({ x: 12, y: GY - 0.8, z: 12, w: 14, d: 12 }, { x: 12, y: GY - 7.5, z: 16, w: 12, d: 6 }, 'glassDark');
  // timber grandstand steps under the cantilever, down to the harborwalk
  for (let i = 0; i < 8; i++) b.box(30, 0.5, 1.2, 'wood', { x: -10, y0: i * 0.5, z: 18 - i * 1.2 });
  b.solid(30, 4, 10, { x: -10, z: 13 });
  // harborwalk deck and railing
  b.box(62, 0.2, 3.6, 'wood', { y0: 0, z: 20.2 });
  b.inTier('near', () => {
    for (let x = -30; x <= 30; x += 2) b.cyl(0.04, 1.1, 'steel', { x, y0: 0.2, z: 21.9, seg: 5 });
    b.box(60, 0.06, 0.08, 'steel', { y0: 1.3, z: 21.9 });
  });
  return { lod: { near: 120, mid: 800, cull: 2600 } };
}
