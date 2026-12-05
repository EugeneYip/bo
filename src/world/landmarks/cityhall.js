import { canvasTex } from './textures.js';

// City Hall: brutalist inverted ziggurat — a brick-clad base with deep concrete piers, a middle
// band of projecting council chambers and the three cantilevered upper office floors with dense
// precast concrete fins. Local +z = south-west plaza facade.

export default function build(b) {
  const L = b.lib;
  const conc = L.variant('concreteWarm', 'ch_conc', { flood: { color: 0xffe9cc, intensity: 0.7, y0: 0, y1: 38, top: 0.5 } });
  L.define('ch_win', { mapTex: officeStrip(), emissiveMap: officeStrip(true), emissive: 0xffd9a8, emIntensity: 1.4, emDay: 0, rough: 0.25, metal: 0.2, uv: 'keep', ao: false });
  const brick = L.variant('brick', 'ch_brick', { flood: { color: 0xffd6a4, intensity: 0.5, y0: 0, y1: 12, top: 0.2 } });

  // base: brick podium mass with plaza steps and recessed glazing behind concrete piers
  b.box(46, 11, 38, brick, { y0: 0, z: -3 });
  b.solid(52, 38, 46, { y0: 0 });
  b.inTier('mid', () => {
    for (let k = 0; k < 4; k++) {
      const len = k % 2 ? 38 : 46;
      b.at({ z: -3, ry: (k * Math.PI) / 2 }, () => b.at({ z: (k % 2 ? 46 : 38) / 2 }, () => {
        for (let i = 0; i <= 8; i++) b.box(1.4, 11, 1.6, conc, { x: -len / 2 + (i * len) / 8, y0: 0, z: 0.8 });
        b.box(len - 1, 7, 0.1, 'glassDark', { y0: 0.3, z: 0.25 });
      }));
    }
  });
  for (let i = 0; i < 6; i++) b.box(30, 0.35, 1.2, 'brick', { y0: i * 0.35, z: 16 + 6.4 - i * 1.2 });
  // middle band (floors 4-5): larger mass with projecting chamber boxes
  b.box(56, 8, 48, conc, { y0: 11, z: 0 });
  b.box(14, 6, 6, conc, { x: -8, y0: 12, z: 26 });
  b.box(10, 5, 5, conc, { x: 14, y0: 13, z: 26.5 });
  b.box(6, 7, 12, conc, { x: 30, y0: 11.5, z: 6 });
  b.at({ y: 11 }, () => finRow(b, conc, 56, 48, 8, 3.2));
  // upper three office floors: cantilevered, dense vertical fins
  b.box(64, 3.0, 56, conc, { y0: 19, z: 0 });
  for (let f = 0; f < 3; f++) b.at({ y: 22 + f * 3.9 }, () => finRow(b, conc, 64 - f * 0.01, 56, 3.9, 1.6));
  b.box(64.4, 1.8, 56.4, conc, { y0: 33.6, z: 0 });
  b.ring(62, 54, [[0, 0], [0, 1.4]], conc, { y: 35.4, caps: 'none' });
  b.box(30, 3, 20, conc, { y0: 35.4, z: -6 });
  return { lod: { near: 140, mid: 900, cull: 3000 } };
}

/** A storey band of concrete fins with dark glazing behind: w x d plan, height h, fin pitch p. */
function finRow(b, conc, w, d, h, p) {
  b.box(w - 1.2, h, d - 1.2, 'glassDark', { y0: 0 });
  b.box(w, 0.6, d, conc, { y0: h - 0.6 });
  for (let k = 0; k < 4; k++) {
    const len = k % 2 ? d : w;
    const off = (k % 2 ? w : d) / 2;
    b.at({ ry: (k * Math.PI) / 2 }, () => {
      const n = Math.round(len / p);
      b.inTier(p < 2 ? 'mid' : 'base', () => {
        for (let i = 0; i <= n; i++) b.box(0.45, h - 0.6, 1.1, conc, { x: -len / 2 + (i * len) / n, y0: 0, z: off - 0.55 });
      });
      // window glow strip (lit offices at night)
      b.quad(len - 1.4, h * 0.55, 'ch_win', { y: h * 0.45, z: off - 0.58, uvRect: [0, 0, (len - 1.4) / 16, 1] });
    });
  }
}

const _strip = {};
function officeStrip(emissive = false) {
  const key = emissive ? 'e' : 'm';
  if (_strip[key]) return _strip[key];
  let seed = 7;
  const rnd = () => ((seed = (seed * 16807) % 2147483647) / 2147483647);
  return (_strip[key] = canvasTex(256, 32, (g, w, h) => {
    g.fillStyle = emissive ? '#000' : '#1c2026';
    g.fillRect(0, 0, w, h);
    for (let i = 0; i < 16; i++) {
      const lit = rnd() < 0.45;
      const v = 0.6 + rnd() * 0.4;
      g.fillStyle = lit ? `rgba(255,${200 + 40 * v | 0},${140 + 60 * v | 0},${emissive ? v : 0.35})` : emissive ? '#000' : '#2a3038';
      g.fillRect(i * 16 + 2, 3, 12, h - 6);
    }
  }, { repeat: true }));
}
