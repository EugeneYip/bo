import * as THREE from 'three';
import { canvasTex } from './textures.js';
import { mulberry32 } from '../../core/rng.js';

// Prudential Tower: 228 m gridded slab (aluminium piers, dark glass), skywalk setback, crown,
// rooftop antenna masts, on a low shopping-centre podium.

export default function build(b) {
  const L = b.lib;
  const t = gridTextures();
  L.define('pru_facade', { mapTex: t.map, emissiveMap: t.emissive, emissive: 0xffffff, emIntensity: 1.25, emDay: 0, roughMap: t.rough, rough: 1, metal: 0.25, scale: 24, envBoost: 0.8, macro: 0.04 });
  const stone = L.variant('limestone', 'pru_stone', { flood: { color: 0xfff0dc, intensity: 0.6, y0: 0, y1: 16, top: 0.3 } });
  const W = 48;
  // ---------------------------------------------------------------- podium (shopping centre)
  b.box(118, 13, 82, stone, { y0: 0 });
  b.solid(118, 13, 82);
  // shopfront glazing + ledge on all four podium faces (rotate first, then step out to the face)
  for (let k = 0; k < 4; k++) {
    const w = k % 2 === 0 ? 118 : 82, off = k % 2 === 0 ? 41 : 59;
    b.at({ ry: (k * Math.PI) / 2 }, () => {
      b.at({ z: off + 0.02 }, () => {
        b.box(w - 4, 3.6, 0.3, 'glassDark', { y0: 1.0, z: 0.05 });
        b.box(w - 4, 2.6, 0.3, 'glassDark', { y0: 7.2, z: 0.05 });
        b.box(w, 0.6, 1.2, stone, { y0: 12.6, z: 0.3, tier: 'mid' });
      });
    });
  }
  // glazed entrance canopy facing Boylston (local -z = north), kept on the sidewalk
  b.box(30, 0.5, 7, 'steel', { y0: 5.5, z: -44.5 });
  for (const x of [-14, -7, 0, 7, 14]) b.cyl(0.25, 5.5, 'steel', { x, y0: 0, z: -47.5, seg: 8, tier: 'mid' });
  // ---------------------------------------------------------------- tower shaft
  const yS = 196;
  b.prism(sq(W), 13, yS, 'pru_facade', { caps: 'none' });
  b.solid(W, 215, W, { y0: 13 });
  // corner piers (solid, slightly proud) give the slab its crisp edges
  for (const sx of [-1, 1]) for (const sz of [-1, 1]) b.box(1.6, yS - 13, 1.6, 'steel', { x: sx * (W / 2 - 0.6), y0: 13, z: sz * (W / 2 - 0.6) });
  // skywalk setback (dark glazed band)
  b.prism(sq(W - 3), yS, yS + 9, 'glassDark', { caps: 'none' });
  b.ring(W, W, [[0, 0], [0.4, 0.3], [0.4, 0.9], [0, 1.2]], 'steel', { y: yS - 1.2 });
  // upper section + crown
  b.prism(sq(W - 2), yS + 9, 220, 'pru_facade', { caps: 'none' });
  b.ring(W - 2, W - 2, [[0, 0], [0.5, 0.6], [0.5, 2.2], [0, 2.6]], 'steel', { y: 220 });
  b.box(W - 3, 6, W - 3, 'steelDark', { y0: 222.6 });
  // ---------------------------------------------------------------- antennas
  b.at({ y: 228.6 }, () => {
    // main lattice mast
    const legs = [[-1, -1], [1, -1], [1, 1], [-1, 1]];
    for (const [lx, lz] of legs) b.strut(new THREE.Vector3(lx * 1.8 + 6, 0, lz * 1.8), new THREE.Vector3(lx * 0.35 + 6, 30, lz * 0.35), 0.22, 'red');
    b.inTier('mid', () => {
      for (let y = 0; y < 28; y += 2.8) {
        const k = 1.8 - (y / 30) * 1.45, k2 = 1.8 - ((y + 2.8) / 30) * 1.45;
        for (let i = 0; i < 4; i++) {
          const [ax, az] = legs[i], [bx, bz] = legs[(i + 1) % 4];
          b.strut(new THREE.Vector3(ax * k + 6, y, az * k), new THREE.Vector3(bx * k2 + 6, y + 2.8, bz * k2), 0.07, 'white');
        }
      }
    });
    b.cyl(0.18, 10, 'white', { x: 6, y0: 30, seg: 6 });
    b.sphere(0.4, 'lampRed', { x: 6, y: 40.2 });
    b.cyl(0.35, 18, 'steel', { x: -12, y0: 0, z: 8, seg: 8 });
    b.cyl(0.3, 12, 'steel', { x: -14, y0: 0, z: -10, seg: 8 });
    b.box(4, 3, 4, 'steelDark', { x: -6, y0: 0, z: -8 });
    b.sphere(0.3, 'lampRed', { x: -12, y: 18.3, z: 8 });
  });
  return { lod: { near: 120, mid: 900, cull: 6000 } };
}

const sq = (w) => [[-w / 2, w / 2], [w / 2, w / 2], [w / 2, -w / 2], [-w / 2, -w / 2]];

function gridTextures() {
  const S = 1024, bays = 16, floors = 6; // 24 m tile: 1.5 m bays, 4 m floors
  const bw = S / bays, fh = S / floors;
  const rnd = mulberry32(228);
  const lit = [];
  for (let i = 0; i < 64 * 24; i++) lit.push(rnd());
  const draw = (layer) => (g) => {
    g.fillStyle = layer === 'map' ? '#b9b7b0' : layer === 'rough' ? '#8a8a8a' : '#000';
    g.fillRect(0, 0, S, S);
    for (let f = 0; f < floors; f++) {
      for (let c = 0; c < bays; c++) {
        const x = c * bw + bw * 0.16, y = f * fh + fh * 0.12, w = bw * 0.68, h = fh * 0.62;
        if (layer === 'map') {
          const gr = g.createLinearGradient(x, y, x, y + h);
          gr.addColorStop(0, '#3e4c5a');
          gr.addColorStop(1, '#202830');
          g.fillStyle = gr;
        } else if (layer === 'rough') g.fillStyle = '#1e1e1e';
        else g.fillStyle = lit[f * bays + c] < 0.4 ? (lit[f * bays + c] < 0.3 ? '#ffe4b8' : '#dfe8ff') : '#050505';
        g.fillRect(x, y, w, h);
      }
      if (layer === 'map') {
        g.fillStyle = '#d6d3cb';
        g.fillRect(0, f * fh + fh * 0.8, S, fh * 0.06);
      }
    }
    if (layer === 'map') {
      g.fillStyle = '#d0cdc5';
      for (let c = 0; c <= bays; c++) g.fillRect(c * bw - bw * 0.07, 0, bw * 0.14, S);
    }
  };
  return { map: canvasTex(S, S, draw('map')), rough: canvasTex(S, S, draw('rough'), { srgb: false }), emissive: canvasTex(S, S, draw('em')) };
}
