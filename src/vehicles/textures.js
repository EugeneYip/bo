import * as THREE from 'three';
import { RNG } from '../core/rng.js';
import { T, LIVERY_BODY_V } from './loft.js';
import { monotone } from './curves.js';

// Procedural canvas textures for vehicles:
//   livery(type)  body paint map in (d, t) space; alpha = "takes the instance paint colour" mask
//   detail atlas  plates, grilles, tyres, rims, interior, flat material swatches (+ ORM companion)
//   lights atlas  lamp internals (base colour) + emissive pattern, one horizontal band per lamp type
//   blob / smoke  soft sprites

function canvas(w, h) {
  const c = document.createElement('canvas');
  c.width = w;
  c.height = h;
  return c;
}

const css = (rgb, a = 1) => `rgba(${Math.round(rgb[0] * 255)},${Math.round(rgb[1] * 255)},${Math.round(rgb[2] * 255)},${a})`;

// ---------------------------------------------------------------------------------------------
// Detail atlas layout (uv space, v up). Regions are [u0, v0, u1, v1].
export const DETAIL = {
  plate: [0, 0.75, 0.25, 0.875], // cell 0; 4 x 2 cells of 0.25 x 0.125
  plateCell: [0.25, 0.125],
  grille: { honey: [0, 0.5, 0.25, 0.75], slats: [0.25, 0.5, 0.5, 0.75], bars: [0.5, 0.5, 0.75, 0.75], mesh: [0.75, 0.5, 1, 0.75] },
  sidewall: [0, 0.25, 0.25, 0.5],
  tread: [0.25, 0.25, 0.5, 0.5],
  rim: [0.5, 0.25, 0.75, 0.5],
  disc: [0.75, 0.25, 1, 0.5],
  seat: [0, 0, 0.125, 0.25],
  dash: [0.125, 0, 0.25, 0.25],
  text: [0.25, 0, 0.5, 0.25], // misc decals (POLICE push bar etc.)
};
// flat swatches: 8 x 4 grid in u [0.5,1], v [0, 0.25]
const SW = ['chrome', 'blackMatte', 'blackGloss', 'rubber', 'alu', 'caliper', 'tan', 'fabric', 'white', 'amber', 'darkChrome', 'carpet', 'redPlastic', 'mirror', 'steel', 'yellow', 'interiorGray', 'gauge', 'woodDark', 'bedliner', 'orange', 'blue', 'green', 'red'];
export const DSW = {};
SW.forEach((n, i) => {
  const cx = i % 8, cy = Math.floor(i / 8);
  DSW[n] = [0.5 + (cx + 0.5) * 0.0625, (cy + 0.5) * 0.0625];
});
const SW_DEF = {
  chrome: [[0.92, 0.93, 0.95], 0.08, 1],
  blackMatte: [[0.035, 0.037, 0.04], 0.7, 0],
  blackGloss: [[0.02, 0.02, 0.025], 0.18, 0],
  rubber: [[0.07, 0.07, 0.074], 0.84, 0],
  alu: [[0.72, 0.74, 0.77], 0.3, 1],
  caliper: [[0.6, 0.06, 0.05], 0.4, 0],
  tan: [[0.45, 0.32, 0.2], 0.6, 0],
  fabric: [[0.09, 0.09, 0.1], 0.95, 0],
  white: [[0.9, 0.9, 0.88], 0.5, 0],
  amber: [[0.9, 0.5, 0.05], 0.3, 0],
  darkChrome: [[0.25, 0.26, 0.28], 0.25, 1],
  carpet: [[0.05, 0.05, 0.055], 1, 0],
  redPlastic: [[0.5, 0.03, 0.03], 0.3, 0],
  mirror: [[0.2, 0.215, 0.23], 0.03, 1],
  steel: [[0.42, 0.43, 0.45], 0.45, 1],
  yellow: [[0.95, 0.75, 0.05], 0.5, 0],
  interiorGray: [[0.16, 0.16, 0.17], 0.8, 0],
  gauge: [[0.02, 0.03, 0.04], 0.2, 0],
  woodDark: [[0.2, 0.11, 0.06], 0.4, 0],
  bedliner: [[0.045, 0.045, 0.05], 0.95, 0],
  orange: [[0.95, 0.4, 0.05], 0.5, 0],
  blue: [[0.06, 0.18, 0.5], 0.4, 0],
  green: [[0.05, 0.35, 0.18], 0.4, 0],
  red: [[0.65, 0.04, 0.05], 0.4, 0],
};

// Licence plates are composed per instance in the detail shader: cell 0 holds a blank
// Massachusetts-style plate, plate cells 1-2 hold the 31 glyphs (0-9 then PLATE_LETTERS, 8 x 2 per
// cell), and aMisc.x carries a plate code in [0, PLATE_CODES) that the shader decodes to 3 digits,
// 3 letters and one of 4 layouts. Codes come from a counter through a bijection, so no two live cars
// ever share a plate.
export const PLATE_LETTERS = 'ABCDEFGHJKLMNPRSTVWXY';
export const PLATE_CODES = 1000 * 21 * 21 * 21;
export const plateCode = (n) => (n * 7919 + 104729) % PLATE_CODES;

const _detail = {};
/** Detail atlas; K = 2 draws the same 1024-unit layout at 2048 px (crisper plates / tyre text on desktop). */
export function detailAtlas(K = 1) {
  if (_detail[K]) return _detail[K];
  const S = 1024;
  const c = canvas(S * K, S * K), o = canvas(S * K, S * K);
  const g = c.getContext('2d'), q = o.getContext('2d');
  g.setTransform(K, 0, 0, K, 0, 0);
  q.setTransform(K, 0, 0, K, 0, 0);
  const rect = (r) => [r[0] * S, (1 - r[3]) * S, (r[2] - r[0]) * S, (r[3] - r[1]) * S];
  const orm = (r, rough, metal) => {
    q.fillStyle = `rgb(255,${Math.round(rough * 255)},${Math.round(metal * 255)})`;
    q.fillRect(...rect(r));
  };
  g.fillStyle = '#222';
  g.fillRect(0, 0, S, S);
  q.fillStyle = 'rgb(255,200,0)';
  q.fillRect(0, 0, S, S);

  // --- plates (Massachusetts-style: white, red characters; invented numbers composed in the shader) ---
  for (let i = 0; i < 1; i++) {
    const cx = i % 4, cy = Math.floor(i / 4);
    const r = [cx * 0.25, 0.75 + cy * 0.125, cx * 0.25 + 0.25, 0.875 + cy * 0.125];
    const [x, y, w, h] = rect(r);
    g.save();
    g.fillStyle = '#f4f4ef';
    g.fillRect(x, y, w, h);
    const grad = g.createLinearGradient(0, y, 0, y + h);
    grad.addColorStop(0, 'rgba(0,0,0,0.0)');
    grad.addColorStop(1, 'rgba(0,0,0,0.12)');
    g.fillStyle = grad;
    g.fillRect(x, y, w, h);
    g.strokeStyle = '#9a9a96';
    g.lineWidth = 3;
    g.strokeRect(x + 3, y + 3, w - 6, h - 6);
    g.fillStyle = '#b3121c';
    g.font = `italic 600 ${Math.round(h * 0.19)}px Georgia, serif`;
    g.textAlign = 'center';
    g.textBaseline = 'middle';
    g.fillText('Massachusetts', x + w / 2, y + h * 0.2);
    g.fillStyle = '#4a4a4a';
    for (const bx of [0.2, 0.8]) {
      g.beginPath();
      g.arc(x + w * bx, y + h * 0.12, 3, 0, Math.PI * 2);
      g.fill();
    }
    g.restore();
    orm(r, 0.45, 0.15);
  }
  // glyph cells: 32 x 64 units each; the cell spans the plate's text band (0.35-0.89 of its height)
  for (let gi = 0; gi < 10 + PLATE_LETTERS.length; gi++) {
    const ch = gi < 10 ? String(gi) : PLATE_LETTERS[gi - 10];
    const cell = 1 + Math.floor(gi / 16), col = gi % 8, row = Math.floor((gi % 16) / 8);
    const x = (cell * 0.25 + col * 0.03125) * S, y = (1 - 0.875 + row * 0.0625) * S, w = 0.03125 * S, h = 0.0625 * S;
    g.save();
    g.beginPath();
    g.rect(x, y, w, h);
    g.clip();
    g.fillStyle = '#f4f4ef';
    g.fillRect(x, y, w, h);
    const grad = g.createLinearGradient(0, y, 0, y + h);
    grad.addColorStop(0, 'rgba(0,0,0,0.042)');
    grad.addColorStop(1, 'rgba(0,0,0,0.107)');
    g.fillStyle = grad;
    g.fillRect(x, y, w, h);
    g.font = `800 ${Math.round(h)}px "Barlow Condensed", "Arial Narrow", Arial, sans-serif`;
    g.textAlign = 'center';
    g.textBaseline = 'middle';
    g.fillStyle = 'rgba(60,0,0,0.35)';
    g.fillText(ch, x + w / 2 + 1.2, y + h * 0.5 + 1.2, w * 0.9);
    g.fillStyle = '#9c0d16';
    g.fillText(ch, x + w / 2, y + h * 0.5, w * 0.9);
    g.restore();
    orm([cell * 0.25 + col * 0.03125, 0.875 - (row + 1) * 0.0625, cell * 0.25 + (col + 1) * 0.03125, 0.875 - row * 0.0625], 0.45, 0.15);
  }

  // --- grilles ---
  {
    const [x, y, w, h] = rect(DETAIL.grille.honey);
    g.fillStyle = '#060606';
    g.fillRect(x, y, w, h);
    g.strokeStyle = '#2a2b2e';
    g.lineWidth = 3;
    const R = 9;
    for (let row = 0; row * R * 1.5 < h + R; row++) {
      for (let col = 0; col * R * 1.732 < w + R; col++) {
        const px = x + col * R * 1.732 + (row % 2) * R * 0.866, py = y + row * R * 1.5;
        g.beginPath();
        for (let k = 0; k < 6; k++) {
          const a = Math.PI / 6 + (k * Math.PI) / 3;
          g.lineTo(px + Math.cos(a) * R * 0.92, py + Math.sin(a) * R * 0.92);
        }
        g.closePath();
        g.stroke();
      }
    }
    orm(DETAIL.grille.honey, 0.5, 0.2);
  }
  {
    const [x, y, w, h] = rect(DETAIL.grille.slats);
    g.fillStyle = '#040404';
    g.fillRect(x, y, w, h);
    for (let k = 0; k < 9; k++) {
      const yy = y + 8 + k * (h - 16) / 9;
      const gr = g.createLinearGradient(0, yy, 0, yy + 14);
      gr.addColorStop(0, '#5d6066');
      gr.addColorStop(0.5, '#1b1c1f');
      gr.addColorStop(1, '#0a0a0b');
      g.fillStyle = gr;
      g.fillRect(x, yy, w, 14);
    }
    orm(DETAIL.grille.slats, 0.3, 0.6);
  }
  {
    const [x, y, w, h] = rect(DETAIL.grille.bars);
    g.fillStyle = '#050505';
    g.fillRect(x, y, w, h);
    for (let k = 0; k < 5; k++) {
      const yy = y + 14 + k * (h - 28) / 5;
      const gr = g.createLinearGradient(0, yy, 0, yy + 22);
      gr.addColorStop(0, '#d8dade');
      gr.addColorStop(0.45, '#7d8086');
      gr.addColorStop(1, '#2a2b2e');
      g.fillStyle = gr;
      g.fillRect(x, yy, w, 22);
    }
    g.fillStyle = '#9a9ca0';
    g.fillRect(x + w / 2 - 10, y, 20, h);
    orm(DETAIL.grille.bars, 0.2, 0.9);
  }
  {
    const [x, y, w, h] = rect(DETAIL.grille.mesh);
    g.fillStyle = '#0a0a0b';
    g.fillRect(x, y, w, h);
    g.strokeStyle = '#3b3d42';
    g.lineWidth = 4;
    for (let k = -h; k < w + h; k += 16) {
      g.beginPath();
      g.moveTo(x + k, y);
      g.lineTo(x + k + h, y + h);
      g.moveTo(x + k + h, y);
      g.lineTo(x + k, y + h);
      g.stroke();
    }
    orm(DETAIL.grille.mesh, 0.5, 0.5);
  }

  // --- tyre sidewall: radial gradient ring with subtle moulded blocks (u = angle, v = radius) ---
  {
    const [x, y, w, h] = rect(DETAIL.sidewall);
    const gr = g.createLinearGradient(0, y + h, 0, y);
    gr.addColorStop(0, '#1c1c1e');
    gr.addColorStop(0.25, '#353538');
    gr.addColorStop(0.5, '#2c2c2f');
    gr.addColorStop(0.8, '#3a3a3d');
    gr.addColorStop(1, '#19191b');
    g.fillStyle = gr;
    g.fillRect(x, y, w, h);
    // rim-protector ridge and bead ring (v ~ 0.08 / 0.16), shoulder ring (v ~ 0.9)
    g.fillStyle = 'rgba(80,80,86,0.55)';
    g.fillRect(x, y + h * (1 - 0.17), w, h * 0.03);
    g.fillStyle = 'rgba(55,55,60,0.6)';
    g.fillRect(x, y + h * (1 - 0.09), w, h * 0.02);
    g.fillRect(x, y + h * (1 - 0.92), w, h * 0.02);
    // moulded lettering wraps the circumference (u = angle): invented tyre brand + size, twice
    g.save();
    // u runs round the circumference (~19x the scale of v), so a word ~22 cm long spans ~12% of u
    g.font = `800 ${Math.round(h * 0.27)}px "Barlow Condensed", "Arial Narrow", Arial, sans-serif`;
    g.textBaseline = 'middle';
    g.textAlign = 'center';
    for (const k of [0.08, 0.58]) {
      g.fillStyle = 'rgba(0,0,0,0.7)';
      g.fillText('HARBORLINE', x + w * k + 0.6, y + h * (1 - 0.56) + 1.2, w * 0.12);
      g.fillStyle = 'rgba(176,176,182,0.95)';
      g.fillText('HARBORLINE', x + w * k, y + h * (1 - 0.56), w * 0.12);
    }
    g.font = `700 ${Math.round(h * 0.13)}px "Barlow Condensed", "Arial Narrow", Arial, sans-serif`;
    for (const k of [0.27, 0.77]) {
      g.fillStyle = 'rgba(0,0,0,0.55)';
      g.fillText('225/45 R18 94V', x + w * k + 0.5, y + h * (1 - 0.5) + 0.8, w * 0.09);
      g.fillStyle = 'rgba(128,128,134,0.9)';
      g.fillText('225/45 R18 94V', x + w * k, y + h * (1 - 0.5), w * 0.09);
    }
    // moulded sidewall ribs (fine radial lines) catch the light between the words
    for (let k = 0; k < 96; k++) {
      g.fillStyle = k % 2 ? 'rgba(70,70,76,0.35)' : 'rgba(10,10,12,0.35)';
      g.fillRect(x + (k * w) / 96, y + h * (1 - 0.86), w / 192, h * 0.08);
    }
    g.restore();
    orm(DETAIL.sidewall, 0.85, 0);
  }
  {
    const [x, y, w, h] = rect(DETAIL.tread);
    g.fillStyle = '#121213';
    g.fillRect(x, y, w, h);
    g.fillStyle = '#050505';
    for (let k = 0; k < 32; k++) {
      const yy = y + (k * h) / 32;
      g.fillRect(x + w * 0.08, yy, w * 0.06, h / 64);
      g.fillRect(x + w * 0.86, yy + h / 64, w * 0.06, h / 64);
      g.save();
      g.translate(x + w * 0.5, yy);
      g.rotate(0.5);
      g.fillRect(-w * 0.3, 0, w * 0.6, h / 96);
      g.restore();
    }
    g.fillRect(x + w * 0.3, y, w * 0.03, h);
    g.fillRect(x + w * 0.67, y, w * 0.03, h);
    orm(DETAIL.tread, 0.92, 0);
  }
  // rim face: u = angle, v = radius (0 centre .. 1 rim lip). Machined alloy with darker pockets.
  {
    const [x, y, w, h] = rect(DETAIL.rim);
    const gr = g.createLinearGradient(0, y + h, 0, y);
    gr.addColorStop(0, '#6d7076');
    gr.addColorStop(0.3, '#c9ccd2');
    gr.addColorStop(0.6, '#e6e8ec');
    gr.addColorStop(0.85, '#a7aab0');
    gr.addColorStop(1, '#d9dbe0');
    g.fillStyle = gr;
    g.fillRect(x, y, w, h);
    g.globalAlpha = 0.25;
    for (let k = 0; k < h; k += 3) {
      g.fillStyle = k % 6 ? '#ffffff' : '#7a7d84';
      g.fillRect(x, y + k, w, 1);
    }
    g.globalAlpha = 1;
    orm(DETAIL.rim, 0.22, 1);
  }
  {
    const [x, y, w, h] = rect(DETAIL.disc);
    const gr = g.createLinearGradient(0, y + h, 0, y);
    gr.addColorStop(0, '#3a3b3e');
    gr.addColorStop(0.5, '#77797e');
    gr.addColorStop(1, '#4b4c50');
    g.fillStyle = gr;
    g.fillRect(x, y, w, h);
    orm(DETAIL.disc, 0.45, 1);
  }
  // seat fabric + dashboard
  {
    const [x, y, w, h] = rect(DETAIL.seat);
    g.fillStyle = '#17171a';
    g.fillRect(x, y, w, h);
    g.fillStyle = '#222227';
    for (let k = 0; k < 8; k++) g.fillRect(x, y + (k * h) / 8, w, h / 20);
    orm(DETAIL.seat, 0.95, 0);
    const [dx, dy, dw, dh] = rect(DETAIL.dash);
    g.fillStyle = '#121214';
    g.fillRect(dx, dy, dw, dh);
    g.fillStyle = '#1d1e22';
    g.fillRect(dx, dy + dh * 0.6, dw, dh * 0.4);
    orm(DETAIL.dash, 0.75, 0);
  }
  // text decals strip (push bar / misc)
  {
    const [x, y, w, h] = rect(DETAIL.text);
    g.fillStyle = '#0b0b0c';
    g.fillRect(x, y, w, h);
    orm(DETAIL.text, 0.6, 0);
  }
  // swatches
  for (const n of SW) {
    const [u, v] = DSW[n];
    const r = [u - 0.03125, v - 0.03125, u + 0.03125, v + 0.03125];
    const [col, rough, metal] = SW_DEF[n];
    g.fillStyle = css(col);
    g.fillRect(...rect(r));
    if (n === 'chrome' || n === 'mirror') {
      const [x, y, w, h] = rect(r);
      const gr = g.createLinearGradient(0, y, 0, y + h);
      gr.addColorStop(0, '#ffffff');
      gr.addColorStop(1, '#b8bcc4');
      g.fillStyle = gr;
      g.fillRect(x, y, w, h);
    }
    orm(r, rough, metal);
  }
  const map = new THREE.CanvasTexture(c);
  map.colorSpace = THREE.SRGBColorSpace;
  map.anisotropy = 8;
  const ormT = new THREE.CanvasTexture(o);
  ormT.anisotropy = 8;
  _detail[K] = { map, orm: ormT };
  return _detail[K];
}

// ---------------------------------------------------------------------------------------------
// Lights atlas: 8 bands (band k covers v in [1-(k+1)/8, 1-k/8]).
export const LBAND = { head: 0, drl: 1, indF: 2, tail: 3, brake: 4, reverse: 5, indR: 6, special: 7 };
export function lightRect(band, u0 = 0, u1 = 1) {
  return [u0, 1 - (band + 1) / 8 + 0.004, u1, 1 - band / 8 - 0.004];
}
let _lights = null;
export function lightsAtlas() {
  if (_lights) return _lights;
  const W = 1024, H = 512, B = H / 8;
  const c = canvas(W, H), e = canvas(W, H);
  const g = c.getContext('2d'), q = e.getContext('2d');
  g.fillStyle = '#111';
  g.fillRect(0, 0, W, H);
  q.fillStyle = '#000';
  q.fillRect(0, 0, W, H);
  const band = (k) => [0, k * B, W, B];
  // head: chrome reflector bowls with projector lenses and an LED eyebrow
  {
    const [x, y, w, h] = band(0);
    const gr = g.createLinearGradient(0, y, 0, y + h);
    gr.addColorStop(0, '#d4d8de');
    gr.addColorStop(0.5, '#7d838c');
    gr.addColorStop(1, '#c4c8ce');
    g.fillStyle = gr;
    g.fillRect(x, y, w, h);
    for (let k = 0; k < 3; k++) {
      const cx = x + w * (0.22 + k * 0.28), cy = y + h * 0.55;
      const rg = g.createRadialGradient(cx, cy, 2, cx, cy, h * 0.42);
      rg.addColorStop(0, '#ffffff');
      rg.addColorStop(0.35, '#8b939e');
      rg.addColorStop(0.7, '#e9ecef');
      rg.addColorStop(1, '#5b616a');
      g.fillStyle = rg;
      g.beginPath();
      g.arc(cx, cy, h * 0.4, 0, Math.PI * 2);
      g.fill();
      const re = q.createRadialGradient(cx, cy, 1, cx, cy, h * 0.42);
      re.addColorStop(0, '#ffffff');
      re.addColorStop(0.5, '#cfe0ff');
      re.addColorStop(1, 'rgba(120,140,170,0.3)');
      q.fillStyle = re;
      q.beginPath();
      q.arc(cx, cy, h * 0.4, 0, Math.PI * 2);
      q.fill();
    }
    q.fillStyle = '#9fb0c8';
    q.fillRect(x, y + h * 0.1, w, h * 0.06);
    g.fillStyle = '#c9ced6';
    g.fillRect(x, y + h * 0.1, w, h * 0.06);
    // housing: a dark gloss shell frames the lens, so the lamp reads as set into the body
    g.fillStyle = '#0d0f12';
    g.fillRect(x, y, w, h * 0.08);
    g.fillRect(x, y + h * 0.9, w, h * 0.1);
    g.fillRect(x, y, w * 0.035, h);
    g.fillRect(x + w * 0.965, y, w * 0.035, h);
    q.fillStyle = '#000';
    q.fillRect(x, y, w, h * 0.08);
    q.fillRect(x, y + h * 0.9, w, h * 0.1);
    q.fillRect(x, y, w * 0.035, h);
    q.fillRect(x + w * 0.965, y, w * 0.035, h);
  }
  // DRL strip
  {
    const [x, y, w, h] = band(1);
    g.fillStyle = '#aab1ba';
    g.fillRect(x, y, w, h);
    q.fillStyle = '#ffffff';
    q.fillRect(x, y, w, h);
  }
  // shared helpers: dark bezel frame, reflector cups (base map) and glowing bulb cores (emissive)
  const bezel = (y, h) => {
    g.fillStyle = 'rgba(0,0,0,0.85)';
    g.fillRect(0, y, W, h * 0.07);
    g.fillRect(0, y + h * 0.93, W, h * 0.07);
  };
  const cups = (y, h, n, lens, rim) => {
    for (let k = 0; k < n; k++) {
      const cx = ((k + 0.5) / n) * W, cy = y + h * 0.5, r = Math.min(h * 0.36, (W / n) * 0.42);
      const rg = g.createRadialGradient(cx, cy, r * 0.1, cx, cy, r);
      rg.addColorStop(0, rim);
      rg.addColorStop(0.45, lens);
      rg.addColorStop(0.8, rim);
      rg.addColorStop(1, lens);
      g.fillStyle = rg;
      g.beginPath();
      g.arc(cx, cy, r, 0, Math.PI * 2);
      g.fill();
    }
  };
  const bulbs = (y, h, n, core, rr = 0.26) => {
    for (let k = 0; k < n; k++) {
      const cx = ((k + 0.5) / n) * W, cy = y + h * 0.5, r = Math.min(h * rr, (W / n) * 0.3);
      const rg = q.createRadialGradient(cx, cy, 0, cx, cy, r);
      rg.addColorStop(0, '#ffffff');
      rg.addColorStop(0.35, core);
      rg.addColorStop(1, 'rgba(0,0,0,0)');
      q.fillStyle = rg;
      q.beginPath();
      q.arc(cx, cy, r, 0, Math.PI * 2);
      q.fill();
    }
  };
  // front indicator: amber lens over a faceted reflector, one bulb
  {
    const [x, y, w, h] = band(2);
    g.fillStyle = '#9a5a10';
    g.fillRect(x, y, w, h);
    for (let k = 0; k < 40; k++) {
      g.fillStyle = k % 2 ? 'rgba(255,190,90,0.25)' : 'rgba(60,30,0,0.25)';
      g.fillRect((k * w) / 40, y, w / 80, h);
    }
    bezel(y, h);
    bulbs(y, h, 3, '#ff8a10', 0.4);
  }
  // tail: one continuous lens per lamp, no discrete bulbs. Deep red lens with fine optic ribs and
  // facets; lit, a closed light-guide contour (top + bottom guides, end caps at u = 0 / 1) glows over
  // an evenly lit lens. A round lamp (see lensDisc) maps the band radially: the guides become a halo.
  {
    const [x, y, w, h] = band(3);
    const gr = g.createLinearGradient(0, y, 0, y + h);
    gr.addColorStop(0, '#1a0103');
    gr.addColorStop(0.5, '#3c0205');
    gr.addColorStop(1, '#160103');
    g.fillStyle = gr;
    g.fillRect(x, y, w, h);
    for (let k = 0; k < 10; k++) {
      g.fillStyle = 'rgba(120,6,10,0.22)';
      g.fillRect(x, y + h * (0.1 + k * 0.085), w, h * 0.02);
    }
    for (let k = 0; k < 48; k++) {
      g.fillStyle = 'rgba(20,0,0,0.18)';
      g.fillRect((k * w) / 48, y, 2, h);
    }
    // light-guide channels read through the unlit lens as slightly richer red lines (never pale)
    g.fillStyle = 'rgba(150,8,12,0.45)';
    g.fillRect(x, y + h * 0.15, w, h * 0.09);
    g.fillRect(x, y + h * 0.76, w, h * 0.07);
    g.fillRect(x, y + h * 0.15, w * 0.03, h * 0.68);
    g.fillRect(x + w * 0.97, y + h * 0.15, w * 0.03, h * 0.68);
    // emissive: evenly lit lens, brighter towards the middle, plus the guide contour
    const eg = q.createLinearGradient(0, y + h * 0.08, 0, y + h * 0.92);
    eg.addColorStop(0, '#3a0604');
    eg.addColorStop(0.5, '#741008');
    eg.addColorStop(1, '#3a0604');
    q.fillStyle = eg;
    q.fillRect(x, y + h * 0.08, w, h * 0.84);
    q.fillStyle = '#ff3220';
    q.fillRect(x, y + h * 0.15, w, h * 0.09);
    q.fillStyle = '#e8261a';
    q.fillRect(x, y + h * 0.76, w, h * 0.07);
    q.fillRect(x, y + h * 0.15, w * 0.03, h * 0.68);
    q.fillRect(x + w * 0.97, y + h * 0.15, w * 0.03, h * 0.68);
    bezel(y, h);
  }
  // brake (centre high-mount): one continuous light guide behind a smoked lens
  {
    const [x, y, w, h] = band(4);
    g.fillStyle = '#2a0305';
    g.fillRect(x, y, w, h);
    g.fillStyle = '#6a0c0e';
    g.fillRect(x, y + h * 0.3, w, h * 0.4);
    const eg = q.createLinearGradient(0, y + h * 0.2, 0, y + h * 0.8);
    eg.addColorStop(0, 'rgba(255,30,20,0)');
    eg.addColorStop(0.5, '#ff2418');
    eg.addColorStop(1, 'rgba(255,30,20,0)');
    q.fillStyle = eg;
    q.fillRect(x, y + h * 0.2, w, h * 0.6);
  }
  // reverse: clear lens with a reflector bowl and one bulb
  {
    const [x, y, w, h] = band(5);
    g.fillStyle = '#9aa0a8';
    g.fillRect(x, y, w, h);
    cups(y, h, 2, '#c8ccd2', '#5a6068');
    bezel(y, h);
    bulbs(y, h, 2, '#e8eeff', 0.42);
  }
  // rear indicator
  {
    const [x, y, w, h] = band(6);
    g.fillStyle = '#7a4208';
    g.fillRect(x, y, w, h);
    cups(y, h, 3, '#8a4a0a', '#e0902a');
    bezel(y, h);
    bulbs(y, h, 3, '#ff8a10', 0.4);
  }
  // special: police red | police blue | taxi roof sign | bus destination sign
  {
    const [x, y, w, h] = band(7);
    g.fillStyle = '#7a0b0b';
    g.fillRect(x, y, w * 0.25, h);
    q.fillStyle = '#ff1a10';
    q.fillRect(x, y, w * 0.25, h);
    g.fillStyle = '#0b1f7a';
    g.fillRect(x + w * 0.25, y, w * 0.25, h);
    q.fillStyle = '#1a4dff';
    q.fillRect(x + w * 0.25, y, w * 0.25, h);
    // taxi sign
    g.fillStyle = '#f7f2d8';
    g.fillRect(x + w * 0.5, y, w * 0.25, h);
    g.fillStyle = '#111';
    g.font = `900 ${Math.round(h * 0.7)}px "Barlow Condensed", Arial, sans-serif`;
    g.textAlign = 'center';
    g.textBaseline = 'middle';
    g.fillText('TAXI', x + w * 0.625, y + h * 0.54);
    q.fillStyle = '#fff3c0';
    q.fillRect(x + w * 0.5, y, w * 0.25, h);
    q.fillStyle = '#201a00';
    q.font = g.font;
    q.textAlign = 'center';
    q.textBaseline = 'middle';
    q.fillText('TAXI', x + w * 0.625, y + h * 0.54);
    // bus destination sign: a dark LED panel here, the lit text comes from busSignTexture()
    g.fillStyle = '#0a0a0a';
    g.fillRect(x + w * 0.75, y, w * 0.25, h);
    q.fillStyle = '#000';
    q.fillRect(x + w * 0.75, y, w * 0.25, h);
  }
  const map = new THREE.CanvasTexture(c);
  map.colorSpace = THREE.SRGBColorSpace;
  const emissive = new THREE.CanvasTexture(e);
  emissive.colorSpace = THREE.SRGBColorSpace;
  _lights = { map, emissive };
  return _lights;
}

// ---------------------------------------------------------------------------------------------
// Bus destination signs (invented routes): 8 rows of amber dot-matrix text, each bus shows the row
// its instance seed picks, so two buses in one street never carry the same sign.
export const BUS_SIGNS = [['12', 'COPLEY SQ'], ['27', 'FOREST HILLS'], ['64', 'KENMORE'], ['8', 'CITY POINT'], ['31', 'HARVARD'], ['45', 'PARK ST'], ['19', 'BACK BAY STA'], ['', 'NOT IN SERVICE']];
let _signs = null;
export function busSignTexture() {
  if (_signs) return _signs;
  const W = 384, R = 64, H = R * BUS_SIGNS.length;
  const c = canvas(W, H), g = c.getContext('2d');
  g.fillStyle = '#000';
  g.fillRect(0, 0, W, H);
  g.textBaseline = 'middle';
  BUS_SIGNS.forEach(([num, dest], i) => {
    const y = i * R + R * 0.54;
    g.fillStyle = '#ffae1c';
    g.font = '800 46px "Barlow Condensed", Arial, sans-serif';
    if (num) {
      g.textAlign = 'left';
      g.fillText(num, 10, y, 70);
    }
    g.font = '700 36px "Barlow Condensed", Arial, sans-serif';
    g.textAlign = num ? 'left' : 'center';
    g.fillText(dest, num ? 88 : W / 2, y, num ? W - 98 : W - 20);
  });
  // dot matrix: dark gaps between the LED pixels
  g.fillStyle = 'rgba(0,0,0,0.78)';
  for (let x = 0; x < W; x += 3) g.fillRect(x, 0, 1, H);
  for (let y = 0; y < H; y += 3) g.fillRect(0, y, W, 1);
  _signs = new THREE.CanvasTexture(c);
  _signs.colorSpace = THREE.SRGBColorSpace;
  _signs.anisotropy = 4;
  return _signs;
}

// ---------------------------------------------------------------------------------------------
// Box-truck liveries (all invented). A type with `liveries` gets one texture cell per entry and each
// instance picks one, so two trucks in one street never read as clones. lod = the main colour as the
// far LOD's vertex colour (same convention as the parcel blue baked into the LOD1 mesh).
export const BOX_LIVERIES = {
  parcel: { main: '#1d4f9c', stripe: '#f08a12', ink: '#2a2c30', name: 'SWIFT PARCEL', line: 'NEXT-DAY ACROSS NEW ENGLAND', lod: [0.11, 0.31, 0.61] },
  movers: { main: '#1e6a3c', stripe: '#f2c230', ink: '#2a2c30', name: 'HARBORLINE MOVERS', line: 'LOCAL & LONG DISTANCE  \u00b7  617-555-0188', lod: [0.118, 0.416, 0.235] },
  bakery: { main: '#7d1d2c', stripe: '#e3c98f', ink: '#5a3a26', name: 'MILL POND BAKERY', line: 'FRESH BREAD & PASTRY EVERY MORNING', top: '#7d1d2c', lod: [0.49, 0.114, 0.173] },
  linen: { main: '#0f5a6b', stripe: '#9fb4ba', ink: '#ffffff', name: 'TIDEWATER LINEN', line: 'HOTEL  \u00b7  RESTAURANT  \u00b7  OFFICE', tall: true, lod: [0.059, 0.353, 0.42] },
};

// ---------------------------------------------------------------------------------------------
// Livery: body paint in (u = d/L, v = wrapped t) space. RGB = colour, A = paint mask (1 = takes the
// instance colour and metal flake, 0 = fixed trim/decal colour).
export function liveryTexture(spec, id, K = 1) {
  // K = 2 on high tiers: crisper seams, lettering and checker bands
  const W = 1024 * K, H = 512 * K;
  const col = canvas(W, H), msk = canvas(W, H);
  // a multi-livery type reads each canvas back once per cell: CPU-backed canvases for that (and no
  // repeated-readback warning)
  const rb = (spec.liveries || []).length > 1 ? { willReadFrequently: true } : undefined;
  const g = col.getContext('2d', rb), m = msk.getContext('2d', rb);
  const L = spec.L;
  const X = (d) => (d / L) * W;
  // canvas y for (t, side): texture v = 0 at canvas bottom
  const Y = (t, side) => {
    const v = (side < 0 ? t * 0.5 : 1 - t * 0.5) * LIVERY_BODY_V;
    return (1 - v) * H;
  };
  const paint = (fill, mask) => {
    g.fillStyle = fill;
    m.fillStyle = mask ? '#fff' : '#000';
  };
  const band = (d0, d1, t0, t1, fill, mask, sides = [-1, 1]) => {
    paint(fill, mask);
    for (const s of sides) {
      const ya = Y(t0, s), yb = Y(t1, s);
      const y = Math.min(ya, yb), h = Math.abs(yb - ya);
      g.fillRect(X(d0), y, X(d1) - X(d0), h);
      m.fillRect(X(d0), y, X(d1) - X(d0), h);
    }
  };
  // polygon in (d, t) for both sides
  const poly = (pts, fill, mask, sides = [-1, 1]) => {
    paint(fill, mask);
    for (const s of sides) {
      for (const ctx of [g, m]) {
        ctx.beginPath();
        pts.forEach(([d, t], i) => (i ? ctx.lineTo(X(d), Y(t, s)) : ctx.moveTo(X(d), Y(t, s))));
        ctx.closePath();
        ctx.fill();
      }
    }
  };
  const line = (d0, t0, d1, t1, color = 'rgba(8,8,10,0.9)', width = 2.2, sides = [-1, 1]) => {
    // albedo only: the mask stays "paint" so the seam keeps the clearcoat and reads as a dark
    // hairline instead of a matte (bright at grazing angles) stripe
    for (const s of sides) {
      g.strokeStyle = color;
      g.lineWidth = Math.min(width, 1.6) * K;
      g.beginPath();
      g.moveTo(X(d0), Y(t0, s));
      g.lineTo(X(d1), Y(t1, s));
      g.stroke();
    }
  };
  const bm = monotone(spec.body.belt), bo = monotone(spec.body.bottom);
  const sideH = Math.max(0.3, bm(L / 2) - bo(L / 2));
  // canvas pixels per metre up the side (t) and along the body (d) differ, so lettering is drawn
  // with a horizontal scale that gives it its natural shape on the body
  const vPxM = ((T.belt - T.side) * H * LIVERY_BODY_V * 0.5) / sideH;
  const sxText = (W / L) / vPxM;
  // size = canvas px at K = 1, or opts.emM = em height in metres; opts.fitM shrinks the whole font
  // (never squeezes the letters) until the line fits that many metres
  const text = (str, d, t, size, fill, opts = {}) => {
    const fam = opts.font || '"Barlow Condensed", "Arial Narrow", Arial, sans-serif';
    let px = opts.emM ? opts.emM * vPxM : size * K;
    if (opts.fitM) {
      g.font = `${opts.weight || 900} ${px}px ${fam}`;
      const wM = (g.measureText(str).width * sxText) / (W / L);
      if (wM > opts.fitM) px *= opts.fitM / wM;
    }
    for (const s of opts.sides || [-1, 1]) {
      for (const [ctx, f] of [[g, fill], [m, '#000']]) {
        ctx.save();
        ctx.translate(X(d), Y(t, s));
        if (s > 0) ctx.rotate(Math.PI);
        // the canvas maps d and t with different pixel densities: squash horizontally to keep letters square
        ctx.scale(sxText, 1);
        ctx.font = `${opts.weight || 900} ${px}px ${fam}`;
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        ctx.fillStyle = f;
        ctx.fillText(str, 0, 0, opts.maxW ? (opts.maxW * K) / sxText : undefined);
        ctx.restore();
      }
    }
  };

  // one full cell per livery, stacked in v (the paint shader offsets v by the instance's livery)
  const cells = spec.liveries || [spec.livery];
  const N = cells.length;
  const data = new Uint8Array(W * H * N * 4);
  for (let ci = 0; ci < N; ci++) {
    const liv = cells[ci];
    // base: everything is paint
    paint('#ffffff', true);
    g.fillRect(0, 0, W, H);
    m.fillRect(0, 0, W, H);
    // swatch strip (top 12.5%): primary | black gloss | secondary | dark
    const swY = 0, swH = H * (1 - LIVERY_BODY_V);
    paint('#ffffff', true);
    g.fillRect(0, swY, W * 0.25, swH);
    m.fillRect(0, swY, W * 0.25, swH);
    paint('#060607', false);
    g.fillRect(W * 0.25, swY, W * 0.25, swH);
    m.fillRect(W * 0.25, swY, W * 0.25, swH);
    const secondary = liv === 'police' ? '#13203d' : liv === 'bus' ? '#f2b705' : BOX_LIVERIES[liv] ? BOX_LIVERIES[liv].main : liv === 'duck' ? '#e6a400' : '#18191b';
    paint(secondary, false);
    g.fillRect(W * 0.5, swY, W * 0.25, swH);
    m.fillRect(W * 0.5, swY, W * 0.25, swH);
    paint('#0c0c0d', false);
    g.fillRect(W * 0.75, swY, W * 0.25, swH);
    m.fillRect(W * 0.75, swY, W * 0.25, swH);

    // underbody + wheel-well liners
    band(0, L, 0, T.rockerIn + 0.012, '#0e0e10', false);
    const cab = spec.cabin;
    // greenhouse (pillars/frames) black by default
    if (cab) {
      band(cab.cowl, cab.deck, T.gh0, T.gh1, '#050506', false);
      // C pillar / D pillar in body colour (follows the slanted rear edge of the last window)
      const last = spec.windows[spec.windows.length - 1];
      if (last && spec.kind !== 'truck') {
        const gt = (g01) => T.gh0 + (T.gh1 - T.gh0) * g01;
        poly([[last.d1[0] + 0.035, gt(0)], [cab.deck + 0.5, gt(0)], [cab.deck + 0.5, gt(1)], [last.d1[1] + 0.035, gt(1)]], '#ffffff', true);
      }
      // chrome window sill trim + roof drip
      for (const w of spec.windows) {
        band(Math.min(w.d0[0], w.d0[1]) - 0.02, Math.max(w.d1[0], w.d1[1]) + 0.02, T.gh0 - 0.01, T.gh0 + 0.004, '#141518', false);
      }
      // windscreen/backlight black frit frames on the top face
      band(cab.cowl - 0.02, cab.wsTop + 0.02, T.roof - 0.002, 1, '#050506', false);
      if (cab.deck > cab.roofEnd + 0.05) band(cab.roofEnd - 0.02, cab.deck + 0.02, T.roof - 0.002, 1, '#050506', false);
    }
    // panel seams: a dark gap with a faint catch-light on one lip (the paint shader also drops the
    // clear coat in the gap, so shut lines read as real breaks rather than pencil lines)
    const seam = 'rgba(0,0,0,0.95)';
    const lip = 'rgba(255,255,255,0.42)';
    const seamD = (d, t0, t1, w = 3.2) => {
      line(d + 0.006, t0, d + 0.006, t1, lip, 1);
      line(d, t0, d, t1, seam, w);
    };
    if (spec.doors) {
      for (const d of spec.doors) seamD(d, T.side + 0.01, T.gh0 - 0.01);
      if (spec.doors.length >= 2) line(spec.doors[0], T.side + 0.03, spec.doors[spec.doors.length - 1], T.side + 0.03, 'rgba(10,10,12,0.5)', 1.6);
    }
    if (spec.hood) {
      // the hood's front cut runs behind the headlamps (a seam across the lamp tops read as a crease)
      const h0 = spec.kind === 'car' ? Math.max(spec.hood[0], 0.46) : spec.hood[0], h1 = spec.hood[1];
      seamD(h0, T.belt - 0.005, 1, 2.2);
      line(h0, T.belt - 0.012, h1, T.belt - 0.012, lip, 1);
      line(h0, T.belt - 0.005, h1, T.belt - 0.005, seam, 2.2);
      seamD(h1, T.belt - 0.005, 1, 2.2);
      // front bumper / fender break below the headlamps
      line(0.02, T.side + 0.06, h0 + 0.12, T.side + 0.06, 'rgba(0,0,0,0.6)', 1.4);
    }
    if (spec.trunk && spec.trunk[1] > spec.trunk[0] + 0.05) {
      const [k0, k1] = spec.trunk;
      seamD(k0, T.belt, 1, 2.2);
      line(k0, T.belt, k1, T.belt, seam, 2);
      // rear bumper break
      line(k1 - 0.2, T.side + 0.06, spec.L - 0.02, T.side + 0.06, 'rgba(0,0,0,0.6)', 1.4);
    }
    // fuel door (right rear quarter)
    if (spec.axles && spec.kind === 'car') {
      const fd = spec.axles[1] - spec.wheelR - 0.28;
      poly([[fd - 0.09, 0.36], [fd + 0.09, 0.36], [fd + 0.09, 0.42], [fd - 0.09, 0.42]], 'rgba(0,0,0,0)', true, [1]);
      for (const [a, b, c, d] of [[fd - 0.09, 0.36, fd + 0.09, 0.36], [fd + 0.09, 0.36, fd + 0.09, 0.42], [fd + 0.09, 0.42, fd - 0.09, 0.42], [fd - 0.09, 0.42, fd - 0.09, 0.36]]) line(a, b, c, d, 'rgba(10,10,12,0.7)', 1.6, [1]);
    }
    // black lower cladding (SUV / pickup)
    if (spec.cladding) {
      band(0, L, 0, T.side + 0.045, '#141416', false);
      for (const a of spec.axles) band(a - spec.wheelR - 0.12, a + spec.wheelR + 0.12, 0, T.side + 0.06, '#141416', false);
    }

    // --- named liveries ---
    if (liv === 'taxi') {
      // checker band along the doors: square 5 cm cells (t per metre from the side height)
      const cell = 0.05, tPerM = (T.belt - T.side) / sideH;
      const t0 = 0.315, t1 = t0 + 2 * cell * tPerM;
      const dA = spec.doors[0] + 0.05, dB = spec.doors[spec.doors.length - 1] - 0.05;
      const n = Math.floor((dB - dA) / cell);
      for (let i = 0; i < n; i++) {
        const d0 = dA + i * cell, d1 = d0 + cell;
        band(d0, d1, t0, (t0 + t1) / 2, i % 2 ? '#111' : '#f4f4f0', false);
        band(d0, d1, (t0 + t1) / 2, t1, i % 2 ? '#f4f4f0' : '#111', false);
      }
      // door lettering at real decal sizes (~14 cm / 7 cm letters)
      text('TAXI', (spec.doors[0] + spec.doors[1]) / 2, 0.235, 16, '#111');
      text('HUB CAB CO.', (spec.doors[1] + spec.doors[2]) / 2, 0.245, 9, '#111', { weight: 700 });
      text('617-555-0142', (spec.doors[1] + spec.doors[2]) / 2, 0.205, 8, '#111', { weight: 700 });
      band(0, 0.35, T.side, T.belt, '#ffffff', true);
    } else if (liv === 'police') {
      band(0, L, T.side - 0.02, 0.27, '#13203d', false);
      band(0.4, L - 0.3, 0.272, 0.286, '#c9a227', false);
      band(0.4, L - 0.3, 0.29, 0.298, '#b3121c', false);
      text('POLICE', (spec.doors[0] + spec.doors[2]) / 2, 0.37, 46, '#13203d', { maxW: 300 });
      text('CITY OF BOSTON', (spec.doors[0] + spec.doors[2]) / 2, 0.205, 17, '#ffffff', { weight: 700 });
      text('911', spec.axles[1] + 0.02, 0.39, 26, '#13203d');
      // black hood/roof accent not used: keep a white roof for the light bar
    } else if (liv === 'bus') {
      band(0, L, T.side - 0.02, 0.2, '#2b2d31', false);
      band(0, L, 0.36, T.belt, '#f2b705', false);
      band(0, L, T.belt, T.gh0 + (T.gh1 - T.gh0) * 0.66, '#060607', false);
      text('BOSTON TRANSIT', L * 0.5, 0.28, 34, '#1d1f22', { weight: 800 });
      text('1742', 1.0, 0.28, 26, '#1d1f22', { weight: 700 });
      text('1742', L - 0.7, 0.86, 22, '#1d1f22', { weight: 700 });
    } else if (BOX_LIVERIES[liv]) {
      // colour bands low on the box, the name and a tag line on its flat side (t 0.46+ turns over the
      // roof edge), at real decal sizes (~45 cm capitals) and their natural letter shape
      const c = BOX_LIVERIES[liv], d0 = spec.box.d0, dm = (d0 + L) / 2, fit = (L - d0) * 0.86;
      const bTop = c.tall ? 0.255 : 0.2;
      band(d0, L, 0.14, bTop, c.main, false);
      band(d0, L, bTop, bTop + 0.022, c.stripe, false);
      if (c.top) band(d0, L, 0.428, 0.442, c.top, false);
      text(c.name, dm, 0.365, 0, c.main, { emM: 0.62, fitM: fit });
      text(c.line, dm, c.tall ? 0.198 : 0.285, 0, c.ink, { weight: 700, emM: 0.21, fitM: fit * 0.8 });
      band(0, d0 - 0.05, T.side - 0.02, 0.2, c.main, false);
      // rear door decal (swatch strip, u 0.59-0.78): the name on a main-colour panel over the stripe
      const rx = W * 0.59, rw = W * 0.19;
      paint(c.main, false);
      g.fillRect(rx, swY, rw, swH);
      m.fillRect(rx, swY, rw, swH);
      paint(c.stripe, false);
      g.fillRect(rx, swY + swH * 0.8, rw, swH * 0.1);
      g.fillStyle = c.ink === '#ffffff' ? '#ffffff' : '#f4f1ea';
      g.font = `900 ${Math.round(swH * 0.42)}px "Barlow Condensed", "Arial Narrow", Arial, sans-serif`;
      g.textAlign = 'center';
      g.textBaseline = 'middle';
      g.fillText(c.name, rx + rw / 2, swY + swH * 0.42, rw * 0.9);
    } else if (liv === 'duck') {
      band(0, L, T.rockerIn, 0.2, '#1b5fa8', false);
      band(0, L, 0.2, 0.235, '#ffffff', true);
      band(0, L, 0.36, T.belt + 0.01, '#e6a400', false);
      text('WICKED DUCK TOURS', L * 0.55, 0.29, 44, '#1b5fa8', { maxW: 560 });
      // cartoon duck badge near the bow
      for (const s of [-1, 1]) {
        const cx = X(1.25), cy = Y(0.3, s);
        for (const [ctx, isMask] of [[g, false], [m, true]]) {
          ctx.save();
          ctx.translate(cx, cy);
          if (s > 0) ctx.rotate(Math.PI);
          ctx.scale(K, K);
          ctx.fillStyle = isMask ? '#000' : '#ffcc1a';
          ctx.beginPath();
          ctx.ellipse(0, 6, 26, 15, 0, 0, Math.PI * 2);
          ctx.fill();
          ctx.beginPath();
          ctx.arc(-18, -10, 11, 0, Math.PI * 2);
          ctx.fill();
          ctx.fillStyle = isMask ? '#000' : '#f07a10';
          ctx.beginPath();
          ctx.moveTo(-28, -10);
          ctx.lineTo(-40, -6);
          ctx.lineTo(-28, -4);
          ctx.fill();
          ctx.restore();
        }
      }
    }

    // assemble RGBA (row-flipped so v=0 is the canvas bottom); cell ci fills rows [ci*H, (ci+1)*H)
    const a = g.getImageData(0, 0, W, H).data, b = m.getImageData(0, 0, W, H).data;
    for (let y = 0; y < H; y++) {
      const src = y * W * 4, dst = (ci * H + H - 1 - y) * W * 4;
      for (let x = 0; x < W * 4; x += 4) {
        data[dst + x] = a[src + x];
        data[dst + x + 1] = a[src + x + 1];
        data[dst + x + 2] = a[src + x + 2];
        data[dst + x + 3] = b[src + x];
      }
    }
  }
  const tex = new THREE.DataTexture(data, W, H * N, THREE.RGBAFormat);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.generateMipmaps = true;
  tex.minFilter = THREE.LinearMipmapLinearFilter;
  tex.magFilter = THREE.LinearFilter;
  tex.anisotropy = 8;
  tex.needsUpdate = true;
  tex.name = `livery-${id}`;
  tex.userData.cells = N;
  return tex;
}

let _blob = null;
export function blobTexture() {
  if (_blob) return _blob;
  const S = 128;
  const c = canvas(S, S), g = c.getContext('2d');
  const img = g.createImageData(S, S);
  for (let y = 0; y < S; y++) {
    for (let x = 0; x < S; x++) {
      // rounded-rectangle falloff (car footprint)
      const u = Math.abs((x + 0.5) / S - 0.5) * 2, v = Math.abs((y + 0.5) / S - 0.5) * 2;
      const dx = Math.max(0, u - 0.55) / 0.45, dy = Math.max(0, v - 0.7) / 0.3;
      const r = Math.min(1, Math.sqrt(dx * dx + dy * dy));
      let a = Math.pow(1 - r, 1.3) * 0.92;
      // tyre contact pads (wheel track ~0.7 of the blob half-width, axles ~0.53 of its half-length)
      const wx = u - 0.7, wy = v - 0.53;
      a = Math.min(1, a + 0.8 * Math.exp(-(wx * wx) / 0.009 - (wy * wy) / 0.03));
      const i = (y * S + x) * 4;
      img.data[i] = img.data[i + 1] = img.data[i + 2] = 0;
      img.data[i + 3] = Math.round(a * 255);
    }
  }
  g.putImageData(img, 0, 0);
  _blob = new THREE.CanvasTexture(c);
  return _blob;
}

let _beam = null;
/** Low-beam light pool on the road (additive; top row = far end): two lobes that spread and merge. */
export function beamTexture() {
  if (_beam) return _beam;
  const W = 64, H = 128;
  const c = canvas(W, H), g = c.getContext('2d');
  const img = g.createImageData(W, H);
  const sst = (a, b, x) => { const t = Math.min(1, Math.max(0, (x - a) / (b - a))); return t * t * (3 - 2 * t); };
  for (let y = 0; y < H; y++) {
    const t = 1 - (y + 0.5) / H; // 0 at the bumper, 1 far
    const along = sst(0, 0.1, t) * Math.pow(1 - t, 1.25) * (0.55 + 0.9 * Math.exp(-(((t - 0.28) / 0.2) ** 2)));
    const sg = 0.065 + 0.19 * t, off = 0.15 * (1 - 0.65 * t);
    for (let x = 0; x < W; x++) {
      const u = (x + 0.5) / W;
      const l1 = Math.exp(-(((u - 0.5 + off) / sg) ** 2)), l2 = Math.exp(-(((u - 0.5 - off) / sg) ** 2));
      const v = Math.min(1, along * (l1 + l2) * 0.8) * sst(0, 0.08, u) * sst(0, 0.08, 1 - u);
      const i = (y * W + x) * 4;
      img.data[i] = img.data[i + 1] = img.data[i + 2] = Math.round(Math.pow(v, 0.9) * 255);
      img.data[i + 3] = 255;
    }
  }
  g.putImageData(img, 0, 0);
  _beam = new THREE.CanvasTexture(c);
  _beam.colorSpace = THREE.SRGBColorSpace;
  return _beam;
}

let _smoke = null;
export function smokeTexture() {
  if (_smoke) return _smoke;
  const S = 128;
  const c = canvas(S, S), g = c.getContext('2d');
  const r = new RNG('smoke');
  for (let i = 0; i < 18; i++) {
    const x = S / 2 + r.normal() * 14, y = S / 2 + r.normal() * 14, rad = r.float(18, 40);
    const gr = g.createRadialGradient(x, y, 0, x, y, rad);
    gr.addColorStop(0, 'rgba(255,255,255,0.22)');
    gr.addColorStop(1, 'rgba(255,255,255,0)');
    g.fillStyle = gr;
    g.fillRect(0, 0, S, S);
  }
  _smoke = new THREE.CanvasTexture(c);
  _smoke.colorSpace = THREE.SRGBColorSpace;
  return _smoke;
}
