// Harbor aquarium (generic): angular concrete-and-steel building on its pier — a base with a glazed
// entrance atrium, a faceted upper volume clad in blue wave-pattern panels, and a steel-clad
// theater box. Local +z = city side (entrance), deck top y = 0.25.

import { canvasTex } from './textures.js';

const DECK = 0.25;

export default function build(b) {
  const L = b.lib;
  L.define('aq_wave', { mapTex: waveTex(), color: 0xffffff, rough: 0.45, metal: 0.4, uv: 'box', scale: 24, flood: { color: 0xd8ecff, intensity: 0.8, y0: 0, y1: 24, top: 0.4 } });
  const conc = L.variant('concrete', 'aq_conc', { flood: { color: 0xe8f0ff, intensity: 0.6, y0: 0, y1: 24, top: 0.3 } });
  // pier
  b.box(46, 4.2, 66, 'graniteDark', { y0: DECK - 4.2 });
  b.box(45.4, 0.06, 65.4, 'concreteWarm', { y0: DECK - 0.02 });
  b.solid(46, 4.2, 66, { y0: DECK - 4.2 });
  // concrete base
  b.box(36, 9, 46, conc, { y0: DECK, z: -4 });
  b.solid(38, 24, 48, { y0: DECK, z: -4 });
  b.box(36.4, 0.6, 46.4, conc, { y0: DECK + 9, z: -4 });
  // faceted upper volume: skewed frustums clad in wave panels
  b.frustum({ x: -2, y: DECK + 9.6, z: -6, w: 34, d: 42 }, { x: 2, y: DECK + 21, z: -2, w: 30, d: 36 }, 'aq_wave');
  b.frustum({ x: 2, y: DECK + 21, z: -2, w: 30, d: 36 }, { x: 3, y: DECK + 22.5, z: -2, w: 28, d: 34 }, conc);
  b.inTier('mid', () => {
    for (let i = 0; i < 8; i++) b.box(0.4, 11, 0.6, 'steelDark', { x: -15 + i * 4.3, y0: DECK + 9.8, z: 15.4 - i * 0.05, rx: 0.1 });
  });
  // glass entrance atrium
  b.box(20, 12, 8, 'glassBlue', { x: -4, y0: DECK, z: 22 });
  b.box(21, 0.5, 9, 'steelDark', { x: -4, y0: DECK + 12, z: 22 });
  b.inTier('mid', () => {
    for (let i = 0; i <= 8; i++) b.box(0.2, 12, 0.2, 'steelDark', { x: -14 + i * 2.5, y0: DECK, z: 26.05 });
  });
  for (let i = 0; i < 4; i++) b.quad(2.6, 2.8, 'door', { x: -8.5 + i * 3, y: DECK + 1.4, z: 26.06, uvRect: [0, 0, 0.5, 1] });
  b.collider(-4, DECK + 6, 22, 10, 6, 4);
  // theater box
  b.box(14, 18, 20, 'steel', { x: 15, y0: DECK, z: 14 });
  b.solid(14, 18, 20, { x: 15, y0: DECK, z: 14 });
  b.box(14.4, 0.6, 20.4, 'steelDark', { x: 15, y0: DECK + 18 });
  // harbor seal pool by the entrance
  b.box(9, 1.0, 6, 'glassBlue', { x: -14, y0: DECK, z: 29 });
  b.box(8.4, 0.05, 5.4, 'water', { x: -14, y0: DECK + 0.9, z: 29 });
  return { lod: { near: 120, mid: 800, cull: 2600 } };
}

let _wave = null;
function waveTex() {
  return (_wave ||= canvasTex(512, 512, (g, w, h) => {
    g.fillStyle = '#1d4f86';
    g.fillRect(0, 0, w, h);
    for (let row = 0; row < 16; row++) {
      for (let col = 0; col < 8; col++) {
        const k = Math.sin(row * 0.6 + col * 0.9) * 0.5 + 0.5;
        g.fillStyle = `rgb(${30 + k * 40 | 0},${90 + k * 70 | 0},${150 + k * 70 | 0})`;
        g.fillRect(col * 64 + 2, row * 32 + 2, 60, 28);
      }
    }
  }, { repeat: true }));
}
