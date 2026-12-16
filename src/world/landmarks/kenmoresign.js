import * as THREE from 'three';
import { canvasTex, font } from './textures.js';

// Kenmore Square rooftop sign: a huge double-sided neon sign (generic design: red triangle with a
// white chevron over a blue "KENMORE SQ" band) on a steel lattice atop a six-storey brick building.
// The neon animates at night: border chase, triangle pulse, text steady.

const SW = 18, SH = 18; // sign size

export default function build(b) {
  const L = b.lib;
  const face = signTextures();
  L.define('kn_face', { mapTex: face.map, emissiveMap: face.emissive, emissive: 0xffffff, emIntensity: 2.4, emDay: 0.05, rough: 0.45, uv: 'keep', ao: false, vertexColors: false });
  L.define('kn_red', { color: 0xd01c1c, emissive: 0xff2414, emIntensity: 3.4, emDay: 0.06, rough: 0.4, uv: 'keep', ao: false });
  L.define('kn_chev', { color: 0xf5f5f5, emissive: 0xffffff, emIntensity: 2.6, emDay: 0.04, rough: 0.4, uv: 'keep', ao: false });
  const brick = L.variant('brickOld', 'kn_brick', { flood: { color: 0xffd0a0, intensity: 0.4, y0: 0, y1: 8, top: 0 } });

  // ---------------------------------------------------------------- building
  const BW = 30, BD = 20, BH = 22;
  b.box(BW - 1.6, BH, BD - 1.6, brick, { y0: 0 });
  b.solid(BW, BH, BD);
  for (const [w, ry, off] of [[BW, 0, BD / 2], [BW, Math.PI, BD / 2], [BD, Math.PI / 2, BW / 2], [BD, -Math.PI / 2, BW / 2]]) {
    b.at({ ry }, () => {
      b.at({ z: off }, () => {
        const holes = [];
        const cols = Math.round(w / 3.2);
        for (let r = 1; r < 6; r++) for (let c = 0; c < cols; c++) holes.push({ x: -w / 2 + (w / cols) * (c + 0.5), y: r * 3.6 + 0.8, w: 1.5, h: 2.2 });
        holes.push({ x: 0, y: 0.2, w: w * 0.7, h: 3.0 }); // storefront
        b.wall(w, BH, 0.5, holes, brick);
        b.glaze(holes.slice(0, -1), 'winSashDark', { trim: 'limestone', litRatio: 0.5 });
        b.glaze(holes.slice(-1), 'winModern', { recess: 0.3 });
        b.box(w * 0.74, 0.8, 0.5, 'iron', { y0: 3.3, z: 0.25, tier: 'mid' });
      });
    });
  }
  b.ring(BW, BD, [[0, 0], [0.3, 0.3], [0.5, 0.8], [0.1, 1.0]], 'limestone', { y: BH, out: true });
  b.box(BW - 1, 0.4, BD - 1, 'black', { y0: BH });

  // ---------------------------------------------------------------- lattice frame
  const fy = BH + 1.0;
  b.at({ y: fy, z: 0 }, () => {
    const cols = 6, rows = 6;
    const D = 2.2;
    for (let i = 0; i <= cols; i++) {
      const x = -SW / 2 + (SW / cols) * i;
      for (const z of [-D / 2, D / 2]) b.box(0.28, SH + 2, 0.28, 'steelDark', { x, y0: -1, z });
    }
    b.inTier('mid', () => {
      for (let r = 0; r <= rows; r++) {
        const y = (SH / rows) * r;
        for (const z of [-D / 2, D / 2]) b.box(SW, 0.2, 0.2, 'steelDark', { y0: y, z });
        for (let i = 0; i <= cols; i++) b.box(0.16, 0.16, D, 'steelDark', { x: -SW / 2 + (SW / cols) * i, y0: y });
      }
      for (let i = 0; i < cols; i++) {
        for (let r = 0; r < rows; r++) {
          const x0 = -SW / 2 + (SW / cols) * i, x1 = x0 + SW / cols, y0 = (SH / rows) * r, y1 = y0 + SH / rows;
          for (const z of [-D / 2, D / 2]) b.strut(new THREE.Vector3((i + r) % 2 ? x0 : x1, y0, z), new THREE.Vector3((i + r) % 2 ? x1 : x0, y1, z), 0.1, 'steelDark');
        }
      }
    });
    // catwalk
    b.box(SW + 1, 0.15, 1.2, 'steelDark', { y0: -0.4, z: D / 2 + 0.9, tier: 'mid' });
    // double-sided faces
    for (const s of [1, -1]) {
      b.at({ z: s * (D / 2 + 0.25), ry: s > 0 ? 0 : Math.PI }, () => {
        b.quad(SW, SH, 'kn_face', { y: SH / 2, z: 0 });
        // raised neon triangle + chevron
        const tri = new THREE.Shape();
        tri.moveTo(-6.6, 6.2).lineTo(6.6, 6.2).lineTo(0, 16.8).lineTo(-6.6, 6.2);
        b.extrude(tri, 0.18, 'kn_red', { z: 0.2 });
        const chev = new THREE.Shape();
        chev.moveTo(-4.4, 7.4).lineTo(0, 14.4).lineTo(4.4, 7.4).lineTo(3.0, 7.4).lineTo(0, 12.2).lineTo(-3.0, 7.4).lineTo(-4.4, 7.4);
        b.extrude(chev, 0.1, 'kn_chev', { z: 0.3 });
      });
    }
  });

  const red = L.get('kn_red'), chev = L.get('kn_chev'), faceM = L.get('kn_face');
  return {
    lod: { near: 140, mid: 1200, cull: 3000 },
    update(t) {
      // 14 s neon cycle: chevron sweeps in, triangle fills, everything flashes, brief dark beat
      const c = t % 14;
      const tri = c < 2 ? 0.25 : c < 4 ? 0.25 + ((c - 2) / 2) * 0.75 : c < 11 ? 1 : c < 12 ? (Math.floor(c * 6) % 2 ? 1 : 0.3) : c < 12.6 ? 0.12 : 1;
      const ch = c < 1.2 ? c / 1.2 : c < 12 ? 1 : c < 12.6 ? 0.1 : 1;
      red.emissiveIntensity = 3.4 * tri;
      chev.emissiveIntensity = 2.6 * ch;
      faceM.emissiveIntensity = c > 12 && c < 12.6 ? 0.8 : 2.4;
    },
  };
}

function signTextures() {
  const S = 1024;
  const draw = (emissive) => (g) => {
    g.fillStyle = emissive ? '#000' : '#f4f4f1';
    g.fillRect(0, 0, S, S);
    // neon border (white tubes) + inner blue rule
    g.strokeStyle = emissive ? '#ffffff' : '#d9d9d9';
    g.lineWidth = emissive ? 10 : 14;
    g.strokeRect(14, 14, S - 28, S - 28);
    g.strokeStyle = emissive ? '#3a6cff' : '#1f3d99';
    g.lineWidth = 8;
    g.strokeRect(40, 40, S - 80, S - 80);
    // blue band with lettering
    g.fillStyle = emissive ? '#000' : '#1d3a94';
    g.fillRect(60, S * 0.69, S - 120, S * 0.22);
    g.fillStyle = emissive ? '#bcd0ff' : '#ffffff';
    g.font = font(200);
    g.textAlign = 'center';
    g.textBaseline = 'middle';
    g.fillText('KENMORE', S / 2, S * 0.8 + 6);
    if (emissive) {
      // neon outline of the triangle region (glow halo on the panel)
      g.strokeStyle = '#ff3a2a';
      g.lineWidth = 12;
      g.beginPath();
      g.moveTo(S / 2 - 0.39 * S, S * 0.66);
      g.lineTo(S / 2 + 0.39 * S, S * 0.66);
      g.lineTo(S / 2, S * 0.05);
      g.closePath();
      g.stroke();
    }
  };
  return { map: canvasTex(S, S, draw(false)), emissive: canvasTex(S, S, draw(true)) };
}
