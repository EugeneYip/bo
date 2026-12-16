import * as THREE from 'three';
import { clockFace } from './textures.js';

// Old State House: 1713 brick town house with stepped gables, the gilded lion and silver unicorn on
// the east gable, a balcony and clock, and a white stepped tower with a bell-shaped cupola.
// Local +z = east facade (toward State Street); long axis along z.

export default function build(b) {
  const L = b.lib;
  const brick = L.variant('brickOld', 'os_brick', { flood: { color: 0xffd2a0, intensity: 1.0, y0: 0, y1: 16, top: 0.3 } });
  const white = L.variant('whitePaint', 'os_white', { flood: { color: 0xfff4e0, intensity: 1.5, y0: 10, y1: 34, top: 0.8 } });
  const cf = clockFace({ face: '#1b2a4a', ink: '#f4d27a', ring: '#f4d27a' });
  L.define('os_clock', { mapTex: cf.map, emissiveMap: cf.emissiveMap, emissive: 0xffe2a0, emIntensity: 1.2, emDay: 0, rough: 0.5, uv: 'keep' });
  const W = 13.5, D = 31, H = 13;
  b.box(W - 1.6, H, D - 1.6, brick, { y0: 0 });
  b.solid(W, H, D);
  // long sides
  for (const s of [-1, 1]) {
    b.at({ x: (s * W) / 2, ry: (s * Math.PI) / 2 }, () => {
      const holes = [];
      for (let i = 0; i < 7; i++) {
        const x = -D / 2 + 2.6 + i * ((D - 5.2) / 6);
        holes.push({ x, y: 1.0, w: 1.4, h: 2.6 });
        holes.push({ x, y: 5.4, w: 1.4, h: 2.6 });
        holes.push({ x, y: 9.4, w: 1.3, h: 2.2 });
      }
      b.wall(D, H, 0.45, holes, brick);
      b.glaze(holes, 'winSash', { trim: white, keystone: true, litRatio: 0.6 });
    });
  }
  // gable ends: stepped (curvilinear) brick gables
  for (const s of [-1, 1]) {
    b.at({ z: (s * D) / 2, ry: s > 0 ? 0 : Math.PI }, () => {
      const holes = s > 0
        ? [{ x: 0, y: 0, w: 2.2, h: 3.4 }, { x: -3.6, y: 1, w: 1.4, h: 2.6 }, { x: 3.6, y: 1, w: 1.4, h: 2.6 }, { x: 0, y: 5.4, w: 1.6, h: 3.0 }, { x: -3.6, y: 5.4, w: 1.4, h: 2.6 }, { x: 3.6, y: 5.4, w: 1.4, h: 2.6 }, { x: -3.6, y: 9.4, w: 1.3, h: 2.2 }, { x: 3.6, y: 9.4, w: 1.3, h: 2.2 }]
        : [{ x: 0, y: 0, w: 2.0, h: 3.2 }, { x: -3.6, y: 1, w: 1.4, h: 2.6 }, { x: 3.6, y: 1, w: 1.4, h: 2.6 }, { x: -3.6, y: 5.4, w: 1.4, h: 2.6 }, { x: 3.6, y: 5.4, w: 1.4, h: 2.6 }, { x: 0, y: 5.4, w: 1.4, h: 2.6 }];
      b.wall(W, H, 0.45, holes, brick);
      b.glaze(holes.filter((h) => h.y > 0), 'winSash', { trim: white, keystone: true });
      b.quad(holes[0].w, holes[0].h, 'door', { y: holes[0].h / 2, z: -0.2, uvRect: [0, 0, 0.5, 1] });
      // stepped gable
      const g = new THREE.Shape();
      g.moveTo(-W / 2, 0).lineTo(-W / 2, 1.4).lineTo(-W / 2 + 1.6, 1.4).lineTo(-W / 2 + 1.6, 3.2).lineTo(-2.4, 3.2).lineTo(-2.4, 5.6).lineTo(2.4, 5.6).lineTo(2.4, 3.2).lineTo(W / 2 - 1.6, 3.2).lineTo(W / 2 - 1.6, 1.4).lineTo(W / 2, 1.4).lineTo(W / 2, 0).lineTo(-W / 2, 0);
      b.extrude(g, 0.6, brick, { y: H, z: 0.1 });
      b.box(4.0, 0.3, 0.8, white, { y0: H + 5.6, z: -0.2 });
      if (s > 0) {
        // clock in the gable, balcony, lion & unicorn
        b.cyl(1.25, 0.2, white, { y: H + 3.0, z: 0.22, rx: Math.PI / 2, seg: 24 });
        b.add(new THREE.CircleGeometry(1.15, 24), 'os_clock', { y: H + 3.0, z: 0.33, uv: 'keep' });
        b.box(5.2, 0.25, 1.4, white, { y0: 5.0, z: 0.7 });
        b.inTier('near', () => {
          for (let x = -2.5; x <= 2.5; x += 0.2) b.box(0.05, 1.0, 0.05, 'iron', { x, y0: 5.25, z: 1.35 });
          b.box(5.2, 0.06, 0.06, 'iron', { y0: 6.25, z: 1.35 });
        });
        beast(b, -W / 2 + 0.9, H + 1.4, 'gold', false);
        beast(b, W / 2 - 0.9, H + 1.4, 'white', true);
      }
    });
  }
  b.ring(W, D, [[0, 0], [0.25, 0.3], [0.45, 0.55]], white, { y: H - 0.3, out: true });
  b.gable(D - 0.4, W + 0.8, 5.4, 'slate', { y0: H + 0.25, ry: Math.PI / 2 });
  // tower: square white base, octagonal stage, bell cupola
  const TZ = -3, ty = H + 4.6;
  b.box(5.4, 4.2, 5.4, white, { y0: ty - 1.2, z: TZ });
  b.ring(5.4, 5.4, [[0, 0], [0.3, 0.3], [0.1, 0.5]], white, { y: ty + 3.0, z: TZ, out: true });
  b.balustrade(5.2, 0.8, white, { y0: ty + 3.5, z: TZ + 2.5, tier: 'near' });
  b.cyl(2.0, 4.0, white, { y0: ty + 3.5, z: TZ, seg: 8 });
  b.inTier('mid', () => {
    for (let i = 0; i < 8; i++) {
      const a = (i / 8) * Math.PI * 2 + Math.PI / 8;
      b.box(0.7, 2.4, 0.08, 'louver', { x: Math.sin(a) * 1.88, y0: ty + 4.2, z: TZ + Math.cos(a) * 1.88, ry: a, uv: 'keep' });
    }
  });
  b.cyl(2.25, 0.4, white, { y0: ty + 7.5, z: TZ, seg: 8 });
  b.cyl(1.4, 2.4, white, { y0: ty + 7.9, z: TZ, seg: 8 });
  b.lathe([[1.6, 0], [1.5, 0.6], [1.0, 1.4], [0.5, 1.8], [0.2, 2.6], [0.08, 3.2]], 'copper', { y: ty + 10.3, z: TZ, seg: 16 });
  b.cyl(0.04, 1.6, 'gold', { y0: ty + 13.4, z: TZ, seg: 6 });
  b.box(0.9, 0.3, 0.04, 'gold', { y: ty + 14.6, z: TZ, tier: 'mid' });
  return { lod: { near: 110, mid: 700, cull: 2400 } };
}

/** Rampant lion / unicorn: stylised standing beast on the gable shoulder. */
function beast(b, x, y, mat, horn) {
  b.at({ x, y, z: -0.2 }, () => {
    b.box(0.9, 0.3, 0.9, 'whitePaint', { y0: 0 });
    b.add(new THREE.CapsuleGeometry(0.28, 0.9, 4, 8), mat, { y: 1.05, rz: x < 0 ? -0.3 : 0.3 });
    b.sphere(0.27, mat, { x: x < 0 ? 0.25 : -0.25, y: 1.85 });
    for (const s of [-1, 1]) b.add(new THREE.CapsuleGeometry(0.08, 0.55, 3, 6), mat, { x: (x < 0 ? 0.25 : -0.25) + s * 0.05, y: 1.4, z: s * 0.18, rz: x < 0 ? -1.1 : 1.1 });
    if (horn) b.cyl(0.05, 0.5, 'gold', { x: -0.4, y: 2.1, r2: 0.005, rz: 0.8, seg: 5 });
    else b.sphere(0.3, mat, { x: 0.2, y: 1.8, z: -0.08, seg: 8 });
  });
}
