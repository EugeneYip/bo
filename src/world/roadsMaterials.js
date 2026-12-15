import * as THREE from 'three';
import { loadPBR } from '../core/assets.js';
import { TILE, DECAL, ARROW_W, ARROW_L } from './roadsConst.js';
import { WORLD_BOUNDS } from './mapdata.js';

export { TILE, DECAL };
import { RNG, fbm2, valueNoise2 } from '../core/rng.js';

// Materials for streets & ground: CC0 PBR sets (Poly Haven) + procedural canvas textures for
// wear, cracks, repair patches, paint, decals, granite curbs and the Freedom Trail brick line.
// All ground meshes carry UVs in metres / tile size, so one tiling texture serves every surface.
// Shader injections add world-space macro variation (breaks tiling), lane oil/tyre tracks and
// a wetness response driven by ctx.weather.wetness (puddles, darkening, gloss).


const srgbToLinear = (c) => (c <= 0.04045 ? c / 12.92 : Math.pow((c + 0.055) / 1.055, 2.4));

function canvas(w, h = w) {
  const c = document.createElement('canvas');
  c.width = w;
  c.height = h;
  return c;
}

function canvasTexture(c, { srgb = false, repeat = true, aniso = 8, mips = true } = {}) {
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = srgb ? THREE.SRGBColorSpace : THREE.NoColorSpace;
  t.wrapS = t.wrapT = repeat ? THREE.RepeatWrapping : THREE.ClampToEdgeWrapping;
  t.anisotropy = aniso;
  t.generateMipmaps = mips;
  t.minFilter = mips ? THREE.LinearMipmapLinearFilter : THREE.LinearFilter;
  t.needsUpdate = true;
  return t;
}

/** Tileable value-noise based wear map: R blotches, G repair patches, B grime. */
function makeWearTexture(aniso) {
  const S = 512;
  const c = canvas(S);
  const g = c.getContext('2d');
  const img = g.createImageData(S, S);
  const P = 8; // noise period in cells (tileable)
  // [perf] the wrapped lattice values are tabulated once per octave (the same valueNoise2 calls,
  // made once per lattice point instead of four times per sample: 9.4M calls -> 37k, same bits)
  const lattice = (per, salt) => {
    const t = new Float64Array(per * per);
    for (let j = 0; j < per; j++) for (let i = 0; i < per; i++) t[j * per + i] = valueNoise2(i, j, salt);
    return t;
  };
  const LR = [0, 1, 2, 3, 4].map((o) => lattice(P << o, 11 + o)), LB = [0, 1, 2, 3].map((o) => lattice(P << (o + 1), 41 + o));
  const tn = (x, y, per, T) => {
    // tileable value noise via wrapped lattice
    const xi = Math.floor(x), yi = Math.floor(y);
    const xf = x - xi, yf = y - yi;
    const h = (a, b) => T[(((b % per) + per) % per) * per + (((a % per) + per) % per)];
    const u = xf * xf * (3 - 2 * xf), v = yf * yf * (3 - 2 * yf);
    const a = h(xi, yi), b = h(xi + 1, yi), cc = h(xi, yi + 1), d = h(xi + 1, yi + 1);
    return a + (b - a) * u + (cc - a) * v + (a - b - cc + d) * u * v;
  };
  for (let y = 0; y < S; y++) {
    for (let x = 0; x < S; x++) {
      const u = (x / S) * P, v = (y / S) * P;
      let r = 0, amp = 0.5, f = 1, nrm = 0;
      for (let o = 0; o < 5; o++) {
        r += amp * tn(u * f, v * f, P * f, LR[o]);
        nrm += amp;
        amp *= 0.5;
        f *= 2;
      }
      r /= nrm;
      let b = 0;
      amp = 0.5;
      f = 2;
      nrm = 0;
      for (let o = 0; o < 4; o++) {
        b += amp * tn(u * f, v * f, P * f, LB[o]);
        nrm += amp;
        amp *= 0.5;
        f *= 2;
      }
      b /= nrm;
      const i = (y * S + x) * 4;
      img.data[i] = r * 255;
      img.data[i + 1] = 0;
      img.data[i + 2] = b * 255;
      img.data[i + 3] = 255;
    }
  }
  g.putImageData(img, 0, 0);
  // repair patches (G channel) — rectangles, trenches and utility cuts, wrapped for tiling
  const rng = new RNG('asphalt-patches');
  g.globalCompositeOperation = 'lighter';
  const rect = (x, y, w, h, val) => {
    g.fillStyle = `rgb(0,${val},0)`;
    for (const ox of [-S, 0, S]) for (const oy of [-S, 0, S]) g.fillRect(x + ox, y + oy, w, h);
  };
  for (let k = 0; k < 26; k++) {
    const w = rng.float(10, 46), h = rng.float(8, 30);
    rect(rng.float(0, S), rng.float(0, S), rng.bool() ? w : h, rng.bool() ? h : w, rng.int(110, 200));
  }
  for (let k = 0; k < 6; k++) {
    // long trench patches
    const horiz = rng.bool();
    rect(rng.float(0, S), rng.float(0, S), horiz ? rng.float(120, 300) : rng.float(5, 9), horiz ? rng.float(5, 9) : rng.float(120, 300), rng.int(120, 190));
  }
  g.globalCompositeOperation = 'source-over';
  return canvasTexture(c, { aniso });
}

/** Crack network + fine speckle: R = crack darkness, G = sealant (tar snakes), B = fine spots. */
function makeCrackTexture(aniso) {
  const S = 1024;
  const c = canvas(S);
  const g = c.getContext('2d');
  g.fillStyle = '#000';
  g.fillRect(0, 0, S, S);
  const rng = new RNG('asphalt-cracks');
  const walk = (style, width, n, len) => {
    g.strokeStyle = style;
    g.lineWidth = width;
    g.lineCap = 'round';
    for (let k = 0; k < n; k++) {
      let x = rng.float(0, S), y = rng.float(0, S);
      let a = rng.float(0, Math.PI * 2);
      const steps = rng.int(len[0], len[1]);
      const pts = [[x, y]];
      for (let s = 0; s < steps; s++) {
        a += rng.float(-0.6, 0.6);
        x += Math.cos(a) * rng.float(4, 10);
        y += Math.sin(a) * rng.float(4, 10);
        pts.push([x, y]);
        if (rng.bool(0.05)) {
          // branch
          let bx = x, by = y, ba = a + (rng.bool() ? 1 : -1) * rng.float(0.6, 1.4);
          const bp = [[bx, by]];
          for (let q = 0; q < rng.int(3, 9); q++) {
            ba += rng.float(-0.5, 0.5);
            bx += Math.cos(ba) * rng.float(3, 8);
            by += Math.sin(ba) * rng.float(3, 8);
            bp.push([bx, by]);
          }
          for (const ox of [-S, 0, S]) for (const oy of [-S, 0, S]) {
            g.beginPath();
            bp.forEach(([px, py], i) => (i ? g.lineTo(px + ox, py + oy) : g.moveTo(px + ox, py + oy)));
            g.stroke();
          }
        }
      }
      for (const ox of [-S, 0, S]) for (const oy of [-S, 0, S]) {
        g.beginPath();
        pts.forEach(([px, py], i) => (i ? g.lineTo(px + ox, py + oy) : g.moveTo(px + ox, py + oy)));
        g.stroke();
      }
    }
  };
  walk('rgb(255,0,0)', 1.6, 70, [10, 40]);
  walk('rgb(150,0,0)', 1.0, 120, [4, 16]);
  walk('rgb(0,255,0)', 2.6, 44, [12, 50]); // tar-sealed cracks
  // soften the strokes (crisp 1 px lines read as painted on)
  const soft = canvas(S);
  const sg = soft.getContext('2d');
  sg.filter = 'blur(1.1px)';
  sg.drawImage(c, 0, 0);
  g.drawImage(soft, 0, 0);
  const img = g.getImageData(0, 0, S, S);
  for (let i = 0; i < S * S; i++) {
    const x = i % S, y = (i / S) | 0;
    const sp = valueNoise2(x * 0.9, y * 0.9, 5);
    img.data[i * 4 + 2] = sp > 0.93 ? 255 : sp > 0.86 ? 120 : 0;
  }
  g.putImageData(img, 0, 0);
  return canvasTexture(c, { aniso });
}

/** Speckled granite (curbs, copings, walls). */
/**
 * Curb stone wear, painted into the rows the curb geometry samples (canvas y, flipY): the face
 * (v 0.47-0.64 -> y 182-276) gets grime rising from the gutter and splash streaks, the top
 * (v 0-0.17 -> y 425-512) a scuffed band, and both arrises get chips of lighter broken granite.
 */
function curbWear(g, S) {
  const rng = new RNG('curb-wear');
  const gr = g.createLinearGradient(0, 205, 0, 276);
  gr.addColorStop(0, 'rgba(40,36,30,0)');
  gr.addColorStop(1, 'rgba(40,36,30,0.5)');
  g.fillStyle = gr;
  g.fillRect(0, 205, S, 71);
  for (let i = 0; i < 420; i++) {
    const L = rng.float(8, 62);
    g.fillStyle = rng.bool(0.8) ? `rgba(38,34,28,${rng.float(0.06, 0.22)})` : `rgba(205,200,192,${rng.float(0.05, 0.16)})`;
    g.fillRect(rng.float(0, S), 276 - L, rng.float(1, 3.5), L);
  }
  const chips = (y0, y1, n, dy) => {
    for (let i = 0; i < n; i++) {
      const x = rng.float(0, S), y = rng.float(y0, y1), r = rng.float(2, 7), a = rng.float(-0.3, 0.3);
      g.fillStyle = 'rgba(52,48,44,0.55)';
      g.beginPath();
      g.ellipse(x + 1, y + dy, r * 1.6, r * 0.7, a, 0, Math.PI * 2);
      g.fill();
      const v = rng.int(-12, 12);
      g.fillStyle = `rgba(${200 + v},${196 + v},${188 + v},0.85)`;
      g.beginPath();
      g.ellipse(x, y, r * 1.4, r * 0.55, a, 0, Math.PI * 2);
      g.fill();
    }
  };
  chips(180, 191, 80, -1.5);
  chips(495, 508, 80, 1.5);
  g.fillStyle = 'rgba(235,232,226,0.06)';
  g.fillRect(0, 452, S, 40);
  // top: trodden grime blotches, a dirt line where the walk meets it, tyre scuffs on the arris
  for (let i = 0; i < 46; i++) {
    const x = rng.float(0, S), y = rng.float(430, 505), r = rng.float(10, 40);
    const gg = g.createRadialGradient(x, y, 1, x, y, r);
    gg.addColorStop(0, `rgba(58,54,48,${rng.float(0.12, 0.3)})`);
    gg.addColorStop(1, 'rgba(58,54,48,0)');
    g.fillStyle = gg;
    g.fillRect(x - r, Math.max(425, y - r), r * 2, Math.min(512, y + r) - Math.max(425, y - r));
  }
  const dl = g.createLinearGradient(0, 425, 0, 440);
  dl.addColorStop(0, 'rgba(48,42,36,0.5)');
  dl.addColorStop(1, 'rgba(48,42,36,0)');
  g.fillStyle = dl;
  g.fillRect(0, 425, S, 15);
  for (let i = 0; i < 30; i++) {
    g.fillStyle = `rgba(24,22,20,${rng.float(0.15, 0.35)})`;
    g.fillRect(rng.float(0, S), rng.float(498, 510), rng.float(20, 70), rng.float(1.5, 4));
  }
  for (let i = 0; i < 70; i++) {
    g.fillStyle = rng.bool(0.5) ? `rgba(120,70,40,${rng.float(0.1, 0.25)})` : `rgba(40,38,36,${rng.float(0.3, 0.6)})`;
    g.beginPath();
    g.arc(rng.float(0, S), rng.float(430, 500), rng.float(1, 3.5), 0, Math.PI * 2);
    g.fill();
  }
}

function makeGraniteTexture(aniso, { base = [150, 148, 144], blocks = false, joints = false } = {}) {
  const S = 512;
  const c = canvas(S);
  const g = c.getContext('2d');
  const img = g.createImageData(S, S);
  for (let y = 0; y < S; y++) {
    for (let x = 0; x < S; x++) {
      const n = fbm2(x * 0.02, y * 0.02, 3, 3);
      const s = valueNoise2(x * 1.3, y * 1.3, 9);
      const s2 = valueNoise2(x * 0.7 + 50, y * 0.7, 13);
      let v = 0.86 + n * 0.22;
      if (s > 0.86) v *= 0.55;
      else if (s2 > 0.9) v *= 1.18;
      const i = (y * S + x) * 4;
      img.data[i] = Math.min(255, base[0] * v);
      img.data[i + 1] = Math.min(255, base[1] * v);
      img.data[i + 2] = Math.min(255, base[2] * v);
      img.data[i + 3] = 255;
    }
  }
  g.putImageData(img, 0, 0);
  if (blocks) {
    // ashlar courses for embankment walls: 4 courses per tile, staggered joints
    g.strokeStyle = 'rgba(40,38,36,0.75)';
    g.lineWidth = 4;
    const rng = new RNG('ashlar');
    const rows = 4;
    for (let r = 0; r < rows; r++) {
      const y = (r * S) / rows;
      g.beginPath();
      g.moveTo(0, y + 2);
      g.lineTo(S, y + 2);
      g.stroke();
      let x = rng.float(0, 80);
      while (x < S) {
        g.beginPath();
        g.moveTo(x, y);
        g.lineTo(x, y + S / rows);
        g.stroke();
        x += rng.float(110, 220);
      }
    }
  }
  if (joints) {
    // curb stones: one butt joint per repeat (u), with chipped darker arrises either side
    g.fillStyle = 'rgba(30,28,26,0.92)';
    g.fillRect(0, 0, 4, S);
    g.fillRect(S - 4, 0, 4, S);
    g.fillStyle = 'rgba(60,56,52,0.4)';
    g.fillRect(4, 0, 10, S);
    g.fillRect(S - 14, 0, 10, S);
    curbWear(g, S);
  }
  return canvasTexture(c, { srgb: true, aniso });
}

/** Decal atlas (4x4 cells of 256px): manhole, drain, patch, arrows, tree pit, tactile, medallion... */
function makeDecalAtlas(aniso) {
  const C = 256, S = C * 4;
  const c = canvas(S);
  const g = c.getContext('2d');
  g.clearRect(0, 0, S, S);
  const cell = (k, fn) => {
    g.save();
    g.translate((k % 4) * C, Math.floor(k / 4) * C);
    g.beginPath();
    g.rect(0, 0, C, C);
    g.clip();
    fn(g);
    g.restore();
  };
  // optional explicit relief per cell (grey = height, alpha = how much it replaces the luminance relief)
  const hc = canvas(S);
  const hg = hc.getContext('2d');
  hg.clearRect(0, 0, S, S);
  const hcell = (k, fn) => {
    hg.save();
    hg.translate((k % 4) * C, Math.floor(k / 4) * C);
    hg.beginPath();
    hg.rect(0, 0, C, C);
    hg.clip();
    fn(hg);
    hg.restore();
  };
  const rng = new RNG('decals');
  const noiseFill = (x, y, w, h, col, amt) => {
    for (let i = 0; i < (w * h) / 6; i++) {
      const v = rng.float(-amt, amt);
      g.fillStyle = `rgba(${col[0] + v},${col[1] + v},${col[2] + v},${rng.float(0.3, 0.9)})`;
      g.fillRect(x + rng.float(0, w), y + rng.float(0, h), rng.float(1, 3), rng.float(1, 3));
    }
  };

  // fallen leaves strewn over a cell region (x0, y0, w, h), denser toward the region edges when edge > 0
  const strewLeaves = (g, x0, y0, w, h, n, edge = 0) => {
    const cols = [[150, 96, 40], [164, 88, 30], [182, 134, 50], [92, 58, 32], [128, 84, 44], [110, 80, 40]];
    for (let i = 0; i < n; i++) {
      let x = rng.float(0, 1), y = rng.float(0, 1);
      if (edge > 0 && rng.bool(edge)) (rng.bool() ? (x = rng.bool() ? rng.float(0, 0.12) : rng.float(0.88, 1)) : (y = rng.bool() ? rng.float(0, 0.12) : rng.float(0.88, 1)));
      const c = cols[rng.int(0, cols.length - 1)], t = rng.float(0.75, 1.1), L = rng.float(7, 13);
      g.save();
      g.translate(x0 + x * w, y0 + y * h);
      g.rotate(rng.float(0, Math.PI * 2));
      g.fillStyle = 'rgba(20,14,8,0.35)';
      g.beginPath();
      g.ellipse(1.5, 1.5, L, L * 0.5, 0, 0, Math.PI * 2);
      g.fill();
      g.fillStyle = `rgb(${c[0] * t},${c[1] * t},${c[2] * t})`;
      g.beginPath();
      g.ellipse(0, 0, L, L * 0.5, 0, 0, Math.PI * 2);
      g.fill();
      g.strokeStyle = `rgba(${c[0] * 0.6},${c[1] * 0.6},${c[2] * 0.6},0.7)`;
      g.lineWidth = 1;
      g.beginPath();
      g.moveTo(-L, 0);
      g.lineTo(L, 0);
      g.stroke();
      g.restore();
    }
  };
  // manhole cover: cast iron disc with radial/grid pattern and lettering ring
  cell(DECAL.manhole, (g) => {
    const m = C / 2;
    g.fillStyle = '#4a4744';
    g.beginPath();
    g.arc(m, m, 122, 0, Math.PI * 2);
    g.fill();
    g.fillStyle = '#2b2927';
    g.beginPath();
    g.arc(m, m, 112, 0, Math.PI * 2);
    g.fill();
    g.strokeStyle = '#575350';
    g.lineWidth = 7;
    for (let r = 30; r < 110; r += 22) {
      g.beginPath();
      g.arc(m, m, r, 0, Math.PI * 2);
      g.stroke();
    }
    for (let a = 0; a < 16; a++) {
      g.beginPath();
      g.moveTo(m + Math.cos((a * Math.PI) / 8) * 30, m + Math.sin((a * Math.PI) / 8) * 30);
      g.lineTo(m + Math.cos((a * Math.PI) / 8) * 108, m + Math.sin((a * Math.PI) / 8) * 108);
      g.stroke();
    }
    g.fillStyle = '#6a6460';
    g.font = 'bold 26px sans-serif';
    g.textAlign = 'center';
    g.fillText('BOSTON', m, m + 9);
    noiseFill(10, 10, C - 20, C - 20, [70, 60, 50], 25);
    g.globalCompositeOperation = 'destination-in';
    g.beginPath();
    g.arc(m, m, 123, 0, Math.PI * 2);
    g.fill();
    g.globalCompositeOperation = 'source-over';
  });
  // storm drain grate (rectangular, bars)
  cell(DECAL.drain, (g) => {
    // catch basin: grime halo, cast-iron frame set in a dished apron, bike-safe bars over a deep well
    const gh = g.createRadialGradient(C / 2, C / 2, 30, C / 2, C / 2, C * 0.72);
    gh.addColorStop(0, 'rgba(28,26,24,0.6)');
    gh.addColorStop(1, 'rgba(28,26,24,0)');
    g.fillStyle = gh;
    g.fillRect(0, 0, C, C);
    // dished apron: lit far rim, shaded near rim (reads as a shallow dip toward the grate)
    const dish = g.createLinearGradient(0, 4, 0, C - 4);
    dish.addColorStop(0, 'rgba(210,204,194,0.3)');
    dish.addColorStop(0.18, 'rgba(0,0,0,0)');
    dish.addColorStop(0.82, 'rgba(0,0,0,0)');
    dish.addColorStop(1, 'rgba(10,9,8,0.45)');
    g.fillStyle = dish;
    g.fillRect(12, 4, C - 24, C - 8);
    g.fillStyle = '#5e5b56';
    g.fillRect(22, 14, C - 44, C - 28);
    noiseFill(22, 14, C - 44, C - 28, [92, 84, 74], 26);
    noiseFill(22, 14, C - 44, C - 28, [112, 72, 44], 18);
    // worn bright arris all round the frame's inner edge
    g.strokeStyle = 'rgba(214,208,196,0.85)';
    g.lineWidth = 3;
    g.strokeRect(33, 25, C - 66, C - 50);
    // the well opening is left transparent: the decal shader looks down into a recessed box there
    g.clearRect(34, 26, C - 68, C - 52);
    // bike-safe bars across the opening, lit tops, a center spine
    for (let y = 30; y < C - 30; y += 15) {
      g.fillStyle = '#4c4741';
      g.fillRect(34, y, C - 68, 6);
      noiseFill(34, y, C - 68, 6, [96, 70, 48], 22);
      g.fillStyle = 'rgba(150,142,128,0.5)';
      g.fillRect(34, y, C - 68, 1.5);
    }
    g.fillStyle = '#4c4741';
    g.fillRect(C / 2 - 4, 26, 8, C - 52);
    // a few leaves and grit snagged on the bars
    g.save();
    g.beginPath();
    g.rect(22, 14, C - 44, C - 28);
    g.clip();
    strewLeaves(g, 30, 20, C - 60, C - 40, 6);
    g.restore();
    g.strokeStyle = 'rgba(14,13,12,0.9)';
    g.lineWidth = 3;
    g.strokeRect(22, 14, C - 44, C - 28);
  });
  // relief for the catch basin: apron dishes toward the frame, frame and bars proud, well deep
  hcell(DECAL.drain, (g) => {
    const dg = g.createRadialGradient(C / 2, C / 2, 60, C / 2, C / 2, C * 0.7);
    dg.addColorStop(0, 'rgb(96,96,96)');
    dg.addColorStop(1, 'rgb(128,128,128)');
    g.fillStyle = dg;
    g.fillRect(0, 0, C, C);
    g.fillStyle = 'rgb(150,150,150)';
    g.fillRect(22, 14, C - 44, C - 28);
    g.fillStyle = 'rgb(10,10,10)';
    g.fillRect(34, 26, C - 68, C - 52);
    g.fillStyle = 'rgb(120,120,120)';
    for (let y = 30; y < C - 30; y += 15) g.fillRect(34, y, C - 68, 6);
    g.fillRect(C / 2 - 4, 26, 8, C - 52);
  });
  // utility patch: re-laid asphalt close to the surrounding tone, saw-cut outline that wanders a little,
  // chipped corners, a raised tar sealing band over the cut and a sand-blinded fringe. `union` makes an
  // L-shaped repair: a second cut overlapping one corner of the first, sealed along the outer outline only
  const cutOutline = (cx, cy, rx, ry, jogs) => {
    const corners = [[-1, -1], [1, -1], [1, 1], [-1, 1]].map(([sx, sy]) => [cx + sx * rx * rng.float(0.86, 1.0), cy + sy * ry * rng.float(0.86, 1.0)]);
    const ol = [];
    for (let i = 0; i < 4; i++) {
      const [x0, y0] = corners[i], [x1, y1] = corners[(i + 1) % 4];
      const L = Math.hypot(x1 - x0, y1 - y0), nx = -(y1 - y0) / L, ny = (x1 - x0) / L;
      const ch = rng.float(6, 20) / L; // chipped / broken-out corner
      let wob = 0;
      const drift = rng.float(-4, 4);
      // a stepped jog part-way along an edge, where the cut was re-sawn
      const jog = jogs && rng.bool(0.55) ? { at: rng.float(0.3, 0.7), d: rng.float(8, 20) * (rng.bool() ? 1 : -1) } : null;
      for (let j = 0; j <= 12; j++) {
        const t = ch + ((1 - 2 * ch) * j) / 12;
        wob = j === 0 || j === 12 ? 0 : wob * 0.55 + rng.float(-3, 3) + drift * Math.sin(Math.PI * t);
        const jg = jog && t > jog.at ? jog.d * Math.min(1, (t - jog.at) * 40) * Math.min(1, (1 - t) * 8) : 0;
        ol.push([x0 + (x1 - x0) * t + nx * (wob + jg), y0 + (y1 - y0) * t + ny * (wob + jg)]);
      }
    }
    return ol;
  };
  const patch = (k, tone, aggr, union = false) => {
    const R = C / 2 - 20;
    const polys = [];
    if (!union) polys.push(cutOutline(C / 2, C / 2, R, R, true));
    else {
      const sx = rng.bool() ? 1 : -1, sy = rng.bool() ? 1 : -1;
      polys.push(cutOutline(C / 2 - sx * R * 0.18, C / 2 - sy * R * 0.14, R * 0.8, R * 0.84, false));
      polys.push(cutOutline(C / 2 + sx * R * 0.52, C / 2 + sy * R * 0.5, R * 0.46, R * 0.48, false));
    }
    const trace = (gg, ol) => ol.forEach(([px, py], i) => (i ? gg.lineTo(px, py) : gg.moveTo(px, py)));
    const union_ = (gg) => {
      gg.beginPath();
      for (const ol of polys) {
        trace(gg, ol);
        gg.closePath();
      }
    };
    const outline = (gg, ol) => {
      gg.beginPath();
      trace(gg, ol);
      gg.closePath();
    };
    // clip to everything outside the other cuts, so seams inside the union are not sealed
    const outsideOthers = (gg, i) => {
      gg.beginPath();
      gg.rect(0, 0, C, C);
      polys.forEach((ol, j) => {
        if (j === i) return;
        trace(gg, ol);
        gg.closePath();
      });
      gg.clip('evenodd');
    };
    // which runs of each cut outline still carry their tar band (it wears off / never ran in places)
    const sealOn = polys.map((ol) => {
      let on = rng.bool(0.75);
      return ol.map(() => {
        if (rng.bool(0.16)) on = !on;
        return on;
      });
    });
    cell(k, (g) => {
      // feathered fill: the new mix fades into the old surface over a few centimetres (raked joint),
      // not a stamped edge
      // (a wide feather and a part-transparent fill, so the old surface's own grain and wear still show
      // through: from any distance a patch reads as a tone step in the street, not a pasted-on sheet)
      g.save();
      g.filter = 'blur(13px)';
      union_(g);
      g.fillStyle = `rgba(${tone},${tone},${tone + 2},0.72)`;
      g.fill('nonzero');
      g.restore();
      g.save();
      union_(g);
      g.clip('nonzero');
      noiseFill(0, 0, C, C, [tone + 8, tone + 8, tone + 9], 18);
      // exposed aggregate (finer and denser in the fresh mix), a few raveled pits
      for (let i = 0; i < aggr; i++) {
        const v = rng.float(18, 70);
        g.fillStyle = `rgba(${tone + v},${tone + v},${tone + v - 4},${rng.float(0.25, 0.6)})`;
        g.fillRect(rng.float(0, C), rng.float(0, C), rng.float(1, 2.4), rng.float(1, 2));
      }
      for (let i = 0; i < 26; i++) {
        g.fillStyle = `rgba(${tone * 0.45},${tone * 0.45},${tone * 0.47},${rng.float(0.3, 0.6)})`;
        g.beginPath();
        g.arc(rng.float(20, C - 20), rng.float(20, C - 20), rng.float(1, 2.6), 0, Math.PI * 2);
        g.fill();
      }
      // roller-compacted, slightly darker band just inside the cut
      polys.forEach((ol) => {
        outline(g, ol);
        g.strokeStyle = `rgba(${tone * 0.7},${tone * 0.7},${tone * 0.72},0.16)`;
        g.lineWidth = 30;
        g.stroke();
      });
      g.restore();
      polys.forEach((ol, pi) => {
        g.save();
        outsideOthers(g, pi);
        // tar sealing band over the saw cut, only where it survives: ragged width, a thin glossy core
        g.lineCap = 'round';
        for (let i = 0; i < ol.length; i++) {
          if (!sealOn[pi][i]) continue;
          const [x0, y0] = ol[i], [x1, y1] = ol[(i + 1) % ol.length];
          g.strokeStyle = `rgba(24,23,24,${rng.float(0.12, 0.3)})`;
          g.lineWidth = rng.float(5, 11);
          g.beginPath();
          g.moveTo(x0 + rng.float(-1.5, 1.5), y0 + rng.float(-1.5, 1.5));
          g.lineTo(x1 + rng.float(-1.5, 1.5), y1 + rng.float(-1.5, 1.5));
          g.stroke();
          g.strokeStyle = `rgba(14,14,15,${rng.float(0.2, 0.42)})`;
          g.lineWidth = rng.float(1.6, 2.8);
          g.beginPath();
          g.moveTo(x0, y0);
          g.lineTo(x1, y1);
          g.stroke();
        }
        // raveled fringe where the cut is bare: loose aggregate and dark pits on both sides of the cut
        for (let i = 0; i < 260; i++) {
          const j = rng.int(0, ol.length - 1);
          const [x0, y0] = ol[j];
          const bare = !sealOn[pi][j];
          if (bare && rng.bool(0.5)) {
            g.fillStyle = `rgba(${tone * 0.4},${tone * 0.4},${tone * 0.42},${rng.float(0.3, 0.6)})`;
            g.beginPath();
            g.arc(x0 + rng.float(-7, 7), y0 + rng.float(-7, 7), rng.float(0.8, 2.2), 0, Math.PI * 2);
            g.fill();
          } else {
            g.fillStyle = `rgba(${rng.int(120, 170)},${rng.int(116, 160)},${rng.int(108, 150)},${rng.float(0.15, 0.4)})`;
            g.fillRect(x0 + rng.float(-13, 13), y0 + rng.float(-13, 13), rng.float(1, 3), rng.float(1, 3));
          }
        }
        g.restore();
      });
    });
    // relief: the patch has settled a few mm, the tar band stands proud of both surfaces
    hcell(k, (g) => {
      g.fillStyle = 'rgb(128,128,128)';
      g.fillRect(0, 0, C, C);
      union_(g);
      g.fillStyle = 'rgb(118,118,118)';
      g.fill('nonzero');
      g.lineJoin = 'round';
      polys.forEach((ol, pi) => {
        g.save();
        outsideOthers(g, pi);
        g.lineCap = 'round';
        for (const [w, v] of [[10, 138], [4, 150]]) {
          g.strokeStyle = `rgb(${v},${v},${v})`;
          g.lineWidth = w;
          for (let i = 0; i < ol.length; i++) {
            if (!sealOn[pi][i]) continue;
            const [x0, y0] = ol[i], [x1, y1] = ol[(i + 1) % ol.length];
            g.beginPath();
            g.moveTo(x0, y0);
            g.lineTo(x1, y1);
            g.stroke();
          }
        }
        g.restore();
      });
    });
  };
  // fresh mixes only a shade darker than the street around them (the old ones a shade paler); a
  // darker fresh slab reads as a missing tile from across the street
  patch(DECAL.patch, 92, 1700);
  patch(DECAL.patch2, 120, 1100);
  patch(DECAL.patch3, 96, 1500, true);
  // routed-and-sealed crack: a meandering tar band along the cell's length (canvas y), with a short
  // branch; across (canvas x) the cell spans about half a metre, so 1 px is ~2 mm there
  const seal = (k) => {
    const main = [];
    let x = C / 2 + rng.float(-20, 20), ang = 0;
    for (let y = -6; y <= C + 6; y += 7) {
      ang = ang * 0.82 + rng.float(-0.5, 0.5);
      x = Math.min(C - 60, Math.max(60, x + Math.sin(ang) * 14 + rng.float(-3, 3)));
      main.push([x, y]);
    }
    const lines = [main];
    for (let b = 0; b < rng.int(1, 2); b++) {
      const i0 = rng.int(6, main.length - 12);
      const br = [main[i0]];
      let [bx, by] = main[i0];
      const dir = rng.bool() ? 1 : -1;
      for (let n = 0; n < rng.int(5, 9); n++) {
        bx = Math.min(C - 24, Math.max(24, bx + dir * rng.float(4, 12)));
        by += rng.float(5, 9);
        br.push([bx, by]);
      }
      lines.push(br);
    }
    const stroke = (gg, ln, w, style) => {
      gg.strokeStyle = style;
      gg.lineWidth = w;
      gg.lineCap = 'round';
      gg.lineJoin = 'round';
      gg.beginPath();
      ln.forEach(([px, py], i) => (i ? gg.lineTo(px, py) : gg.moveTo(px, py)));
      gg.stroke();
    };
    // the sealant is broken: runs of tar with short gaps where it has worn off the open crack
    const runs = lines.map((ln) => {
      const out = [];
      let i = 0;
      while (i < ln.length - 1) {
        const n = rng.int(4, 9);
        out.push({ tar: true, pts: ln.slice(i, Math.min(ln.length, i + n + 1)) });
        i += n;
        const gp = rng.int(1, 3);
        if (i < ln.length - 1) out.push({ tar: false, pts: ln.slice(i, Math.min(ln.length, i + gp + 1)) });
        i += gp;
      }
      return out;
    });
    cell(k, (g) => {
      lines.forEach((ln, li) => {
        const s = li ? 0.6 : 1;
        for (const r of runs[li]) {
          if (!r.tar) {
            stroke(g, r.pts, 3 * s, 'rgba(24,24,24,0.5)');
            continue;
          }
          // overband squeegeed out to a ragged width, then the glossy core, then grit and tyre wear
          // (weathered tar: a few shades under the asphalt, not black)
          for (let i = 1; i < r.pts.length; i++) stroke(g, [r.pts[i - 1], r.pts[i]], rng.float(20, 30) * s, `rgba(38,37,36,${rng.float(0.2, 0.32)})`);
          stroke(g, r.pts, rng.float(8, 12) * s, 'rgba(26,26,26,0.58)');
        }
        for (let i = 0; i < 60 * s; i++) {
          const [px, py] = ln[rng.int(0, ln.length - 1)];
          g.fillStyle = `rgba(${rng.int(90, 140)},${rng.int(88, 134)},${rng.int(84, 128)},${rng.float(0.2, 0.5)})`;
          g.fillRect(px + rng.float(-16, 16), py + rng.float(-4, 4), rng.float(1.5, 4), rng.float(1, 2.5));
        }
      });
    });
    hcell(k, (g) => {
      g.fillStyle = 'rgb(128,128,128)';
      g.fillRect(0, 0, C, C);
      lines.forEach((ln, li) => {
        const s = li ? 0.6 : 1;
        for (const r of runs[li]) {
          if (!r.tar) {
            stroke(g, r.pts, 4 * s, 'rgb(96,96,96)');
            continue;
          }
          stroke(g, r.pts, 30 * s, 'rgb(140,140,140)');
          stroke(g, r.pts, 16 * s, 'rgb(152,152,152)');
        }
      });
    });
  };
  seal(DECAL.seal);
  seal(DECAL.seal2);
  // arrows (white paint; tinted by vertex colour), drawn in metres on the ARROW_W x ARROW_L quad
  // (roadsMesh): a 0.16 m shaft and a 0.56 m head, bold enough to stay crisp down the street
  const arrow = (k, kinds) =>
    cell(k, (g) => {
      g.scale(C / ARROW_W, C / ARROW_L);
      g.fillStyle = '#fff';
      g.strokeStyle = '#fff';
      const m = ARROW_W / 2, sw = 0.16;
      const head = (x, y, ang, hw = 0.28, hl = 0.62) => {
        g.save();
        g.translate(x, y);
        g.rotate(ang);
        g.beginPath();
        g.moveTo(0, -hl);
        g.lineTo(hw, 0);
        g.lineTo(-hw, 0);
        g.closePath();
        g.fill();
        g.restore();
      };
      const turns = kinds.replace('S', '');
      // the straight shaft; a turn-only arrow keeps the lower shaft up to the bend
      g.fillRect(m - sw / 2, kinds.includes('S') ? 0.66 : 1.7, sw, ARROW_L - 0.12 - (kinds.includes('S') ? 0.66 : 1.7));
      if (kinds.includes('S')) head(m, 0.7, 0);
      for (const t of turns) {
        const sx = t === 'L' ? -1 : 1;
        g.lineWidth = sw;
        g.lineCap = 'butt';
        g.beginPath();
        g.moveTo(m, 2.25);
        g.quadraticCurveTo(m, 1.5, m + sx * 0.3, 1.5);
        g.stroke();
        head(m + sx * 0.27, 1.5, (sx * Math.PI) / 2, 0.22, 0.36);
      }
    });
  arrow(DECAL.arrowS, 'S');
  arrow(DECAL.arrowSL, 'SL');
  arrow(DECAL.arrowSR, 'SR');
  // tree pit: granite setts around loose soil and mulch, root flare and fallen leaves
  cell(DECAL.treepit, (g) => {
    const m = C / 2, B = 22;
    // sett border with joints and a shadow inside the lip
    g.fillStyle = '#8f8a83';
    g.fillRect(0, 0, C, C);
    noiseFill(0, 0, C, C, [150, 146, 138], 30);
    g.fillStyle = 'rgba(40,36,32,0.8)';
    for (let k = 0; k <= C; k += 32) {
      g.fillRect(k - 1.5, 0, 3, B);
      g.fillRect(k - 1.5, C - B, 3, B);
      g.fillRect(0, k - 1.5, B, 3);
      g.fillRect(C - B, k - 1.5, B, 3);
    }
    g.fillStyle = '#4b3a2a';
    g.fillRect(B, B, C - 2 * B, C - 2 * B);
    noiseFill(B, B, C - 2 * B, C - 2 * B, [96, 74, 52], 40);
    noiseFill(B, B, C - 2 * B, C - 2 * B, [58, 44, 32], 30);
    // mulch chips
    for (let i = 0; i < 700; i++) {
      const v = rng.float(-30, 30);
      g.fillStyle = `rgba(${112 + v},${80 + v * 0.8},${50 + v * 0.6},${rng.float(0.5, 0.9)})`;
      g.save();
      g.translate(rng.float(B, C - B), rng.float(B, C - B));
      g.rotate(rng.float(0, 3.14));
      g.fillRect(-rng.float(2, 5), -1, rng.float(4, 10), rng.float(1.5, 3));
      g.restore();
    }
    // root flare: lumpy roots leaving the trunk
    for (let k = 0; k < 6; k++) {
      const a = (k / 6) * Math.PI * 2 + rng.float(-0.3, 0.3), L = rng.float(45, 80);
      g.strokeStyle = `rgba(${rng.int(70, 90)},${rng.int(58, 72)},${rng.int(46, 56)},0.9)`;
      g.lineCap = 'round';
      g.lineWidth = rng.float(10, 16);
      g.beginPath();
      g.moveTo(m, m);
      g.quadraticCurveTo(m + Math.cos(a + 0.3) * L * 0.5, m + Math.sin(a + 0.3) * L * 0.5, m + Math.cos(a) * L, m + Math.sin(a) * L);
      g.stroke();
    }
    g.fillStyle = '#4e4034';
    g.beginPath();
    g.arc(m, m, 30, 0, Math.PI * 2);
    g.fill();
    // contact shade under the sett lip, then leaves caught against the border
    const sh = 10;
    for (let i = 0; i < sh; i++) {
      g.strokeStyle = `rgba(18,12,8,${0.35 * (1 - i / sh)})`;
      g.lineWidth = 1;
      g.strokeRect(B + i, B + i, C - 2 * (B + i), C - 2 * (B + i));
    }
    strewLeaves(g, B, B, C - 2 * B, C - 2 * B, 46, 0.6);
    strewLeaves(g, 0, 0, C, C, 6);
  });
  // tactile warning pad: red truncated domes
  cell(DECAL.tactile, (g) => {
    g.fillStyle = '#9a2f22';
    g.fillRect(0, 0, C, C);
    for (let y = 16; y < C; y += 32)
      for (let x = 16; x < C; x += 32) {
        const gr = g.createRadialGradient(x - 3, y - 3, 1, x, y, 11);
        gr.addColorStop(0, '#d0604a');
        gr.addColorStop(1, '#6e1f16');
        g.fillStyle = gr;
        g.beginPath();
        g.arc(x, y, 10, 0, Math.PI * 2);
        g.fill();
      }
  });
  // Freedom Trail bronze medallion
  cell(DECAL.medallion, (g) => {
    const m = C / 2;
    const gr = g.createRadialGradient(m - 30, m - 30, 10, m, m, 120);
    gr.addColorStop(0, '#d9a85a');
    gr.addColorStop(0.6, '#9c6b2c');
    gr.addColorStop(1, '#5a3a16');
    g.fillStyle = gr;
    g.beginPath();
    g.arc(m, m, 118, 0, Math.PI * 2);
    g.fill();
    g.strokeStyle = '#4a2e10';
    g.lineWidth = 6;
    g.beginPath();
    g.arc(m, m, 104, 0, Math.PI * 2);
    g.stroke();
    g.fillStyle = '#3d250c';
    g.font = 'bold 30px serif';
    g.textAlign = 'center';
    g.fillText('BOSTON', m, m - 52);
    g.fillText('FREEDOM TRAIL', m, m + 80);
    g.font = 'bold 54px serif';
    g.fillText('★', m, m + 22);
  });
  cell(DECAL.stain, (g) => {
    // a soft, even soiling with a faint mottle: wide, low-alpha washes (overlapping hard blobs and drip
    // dots read as blotchy black stains on the asphalt)
    for (let k = 0; k < 9; k++) {
      const x = rng.float(84, 172), y = rng.float(84, 172), r = rng.float(46, 80);
      const gr = g.createRadialGradient(x, y, 1, x, y, r);
      gr.addColorStop(0, 'rgba(14,13,12,0.16)');
      gr.addColorStop(0.6, 'rgba(14,13,12,0.07)');
      gr.addColorStop(1, 'rgba(14,13,12,0)');
      g.fillStyle = gr;
      g.fillRect(0, 0, C, C);
    }
    // soaked into the aggregate unevenly: fine speckle lifted out of the wash
    g.globalCompositeOperation = 'destination-out';
    for (let i = 0; i < 1800; i++) {
      g.fillStyle = `rgba(0,0,0,${rng.float(0.1, 0.4)})`;
      g.fillRect(rng.float(0, C), rng.float(0, C), rng.float(1, 4), rng.float(1, 4));
    }
    g.globalCompositeOperation = 'source-over';
  });
  cell(DECAL.grate, (g) => {
    // cast-iron tree grate: soil and leaves showing through concentric slots, radial ribs, open centre
    const m = C / 2;
    g.fillStyle = '#6a645d';
    g.fillRect(4, 4, C - 8, C - 8);
    noiseFill(4, 4, C - 8, C - 8, [108, 100, 90], 24);
    noiseFill(4, 4, C - 8, C - 8, [126, 80, 48], 20);
    // rust stain bleeding from the slots, then the slots and the trunk opening cut clean through
    // (transparent: the decal shader shows the mulch bed a few cm below, with parallax)
    g.strokeStyle = 'rgba(120,70,36,0.45)';
    g.lineWidth = 9;
    for (let r = 46; r < 180; r += 13) {
      g.beginPath();
      g.arc(m, m, r, 0, Math.PI * 2);
      g.stroke();
    }
    g.globalCompositeOperation = 'destination-out';
    g.strokeStyle = '#000';
    g.lineWidth = 6;
    for (let r = 46; r < 180; r += 13) {
      g.beginPath();
      g.arc(m, m, r, 0, Math.PI * 2);
      g.stroke();
    }
    g.beginPath();
    g.arc(m, m, 40, 0, Math.PI * 2);
    g.fill();
    g.globalCompositeOperation = 'source-over';
    // a few leaves lying on the plate
    g.save();
    g.beginPath();
    g.rect(6, 6, C - 12, C - 12);
    g.clip();
    strewLeaves(g, 10, 10, C - 20, C - 20, 10);
    g.restore();
    g.strokeStyle = '#78716a';
    g.lineWidth = 8;
    for (let k = 0; k < 12; k++) {
      const a = (k * Math.PI) / 6 + 0.26;
      g.beginPath();
      g.moveTo(m + Math.cos(a) * 42, m + Math.sin(a) * 42);
      g.lineTo(m + Math.cos(a) * 190, m + Math.sin(a) * 190);
      g.stroke();
    }
    // worn bright iron on the rib tops, rust in the slots
    g.strokeStyle = 'rgba(170,160,148,0.35)';
    g.lineWidth = 2;
    for (let k = 0; k < 12; k++) {
      const a = (k * Math.PI) / 6 + 0.26;
      g.beginPath();
      g.moveTo(m + Math.cos(a) * 44, m + Math.sin(a) * 44 - 2);
      g.lineTo(m + Math.cos(a) * 188, m + Math.sin(a) * 188 - 2);
      g.stroke();
    }
    // frame: lit top edge, dark outer joint
    g.strokeStyle = '#7c766e';
    g.lineWidth = 9;
    g.strokeRect(6, 6, C - 12, C - 12);
    g.strokeStyle = 'rgba(18,14,10,0.8)';
    g.lineWidth = 3;
    g.strokeRect(2, 2, C - 4, C - 4);
  });
  cell(DECAL.leaves, (g) => {
    // fallen leaves drifted against an edge (dense toward the right of the cell); drawn squashed
    // along v because the decal is stretched ~1.6x along its length
    const cols = [[120, 72, 34], [168, 92, 30], [186, 140, 52], [96, 60, 34], [140, 52, 28], [74, 56, 38], [150, 116, 60]];
    const gs = g.createLinearGradient(C, 0, C * 0.55, 0);
    gs.addColorStop(0, 'rgba(36,28,18,0.32)');
    gs.addColorStop(1, 'rgba(36,28,18,0)');
    g.fillStyle = gs;
    g.fillRect(0, 8, C, C - 16);
    for (let i = 0; i < 90; i++) {
      const t = rng.float(0, 1);
      const x = C - 12 - t * t * (C - 30), y = rng.float(16, C - 16), r = rng.float(8, 16), a = rng.float(0, Math.PI * 2);
      const c = rng.pick(cols), v = rng.float(-16, 14);
      g.save();
      g.translate(x, y);
      g.scale(1, 0.62);
      g.rotate(a);
      g.fillStyle = 'rgba(20,16,10,0.4)';
      g.beginPath();
      g.ellipse(1.5, 2.2, r, r * 0.5, 0, 0, Math.PI * 2);
      g.fill();
      g.fillStyle = `rgb(${c[0] + v},${c[1] + v},${c[2] + v * 0.6})`;
      g.beginPath();
      g.ellipse(0, 0, r, r * 0.46, 0, 0, Math.PI * 2);
      g.fill();
      g.strokeStyle = 'rgba(48,30,16,0.55)';
      g.lineWidth = 1;
      g.beginPath();
      g.moveTo(-r * 1.15, 0);
      g.lineTo(r, 0);
      g.stroke();
      g.restore();
    }
  });
  // relief from luminance x alpha, softened once: grates, frames, seams and setts catch the light
  const img = g.getImageData(0, 0, S, S).data;
  const h0 = new Float32Array(S * S);
  const himg = hg.getImageData(0, 0, S, S).data;
  for (let i = 0; i < S * S; i++) {
    const lum = ((img[i * 4] * 0.3 + img[i * 4 + 1] * 0.59 + img[i * 4 + 2] * 0.11) / 255) * (img[i * 4 + 3] / 255);
    const ha = himg[i * 4 + 3] / 255;
    h0[i] = lum * (1 - ha) + (himg[i * 4] / 255) * ha;
  }
  const hgt = new Float32Array(S * S);
  for (let y = 0; y < S; y++)
    for (let x = 0; x < S; x++) {
      let a = 0;
      for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) a += h0[Math.min(S - 1, Math.max(0, y + dy)) * S + Math.min(S - 1, Math.max(0, x + dx))];
      hgt[y * S + x] = a / 9;
    }
  return { map: canvasTexture(c, { srgb: true, repeat: false, aniso }), normal: canvasTexture(normalFromHeight(hgt, S, S, 3.2), { repeat: false, aniso }) };
}

/** Freedom Trail: two courses of red brick with dark mortar, tiling along v. */
function makeTrailTexture(aniso) {
  // u: along the trail (one repeat = four brick lengths, 0.84 m), v: across it (two lengthwise rows
  // of weathered red brick set in a grey mortar bed, with the bed showing along both edges)
  const W = 512, H = 128, BL = W / 4, RW = 52, J = 8, E = (H - 2 * RW - J) / 2;
  const rng = new RNG('trail-layout');
  const bricks = [];
  for (let r = 0; r < 2; r++) {
    const off = r ? BL / 2 + rng.float(-6, 6) : rng.float(-4, 4);
    for (let k = -1; k < 4; k++) bricks.push({ x: k * BL + off + J / 2 + rng.float(-1.5, 1.5), y: E + r * (RW + J) + rng.float(-1, 1), w: BL - J + rng.float(-3, 1), h: RW + rng.float(-1.5, 1) });
  }
  const post = (g) => {
    const r2 = new RNG('trail-wear');
    // grime in the mortar bed along the edges, scuffed lighter centre line where shoes land
    for (const [y0, y1, col] of [[0, 2, 'rgba(52,46,40,0.4)'], [H - 2, H, 'rgba(52,46,40,0.4)'], [E + RW - 4, E + RW + J + 4, 'rgba(60,54,48,0.14)']]) {
      g.fillStyle = col;
      g.fillRect(0, y0, W, y1 - y0);
    }
    // chipped arrises and dirt-filled corners
    for (let i = 0; i < 60; i++) {
      const x = r2.float(0, W), y = r2.bool() ? E + r2.float(-2, 4) : H - E - r2.float(-2, 4);
      g.fillStyle = `rgba(${r2.int(50, 70)},${r2.int(44, 60)},${r2.int(38, 50)},${r2.float(0.35, 0.7)})`;
      g.beginPath();
      g.ellipse(x, y, r2.float(2, 7), r2.float(1.5, 4), 0, 0, Math.PI * 2);
      g.fill();
    }
    // dark blotches (gum, spills) and sun-bleached patches
    for (let i = 0; i < 14; i++) {
      g.fillStyle = r2.bool(0.6) ? `rgba(40,30,26,${r2.float(0.3, 0.6)})` : `rgba(190,160,140,${r2.float(0.1, 0.2)})`;
      g.beginPath();
      g.arc(r2.float(0, W), r2.float(E, H - E), r2.float(1.5, 5), 0, Math.PI * 2);
      g.fill();
    }
  };
  return brickUnits(W, H, bricks, { seed: 'trail-bricks', palette: TRAIL_RED, joint: [176, 170, 158], chamfer: 6, aniso, post });
}

/** Basket-weave clay pavers for plazas: 20 cm cells of two bricks, alternating direction (1.6 m repeat). */
function makeBasketTextures(aniso) {
  const N = 1024, C = 128, J = 7;
  const bricks = [];
  for (let j = 0; j < 8; j++) {
    for (let i = 0; i < 8; i++) {
      const x = i * C, y = j * C;
      if ((i + j) % 2 === 0) for (const k of [0, 1]) bricks.push({ x: x + J / 2, y: y + k * (C / 2) + J / 2, w: C - J, h: C / 2 - J });
      else for (const k of [0, 1]) bricks.push({ x: x + k * (C / 2) + J / 2, y: y + J / 2, w: C / 2 - J, h: C - J });
    }
  }
  return brickUnits(N, N, bricks, { seed: 'basket', aniso, palette: PAVER_RED.map((p) => [p[0] * 0.96, p[1] * 0.93, p[2] * 0.93]) });
}

/** Weathered timber decking (footbridges, boardwalks): boards run along v. */
function makeWoodTexture(aniso) {
  const W = 256, H = 512;
  const c = canvas(W, H);
  const g = c.getContext('2d');
  g.fillStyle = '#2e241c';
  g.fillRect(0, 0, W, H);
  const rng = new RNG('decking');
  const boards = 4, bw = W / boards;
  for (let b = 0; b < boards; b++) {
    const t = rng.float(-16, 16);
    g.fillStyle = `rgb(${128 + t},${104 + t},${80 + t * 0.8})`;
    g.fillRect(b * bw + 2, 0, bw - 4, H);
    for (let i = 0; i < 70; i++) {
      const v = rng.float(-30, 20);
      g.strokeStyle = `rgba(${90 + v},${70 + v},${50 + v},0.35)`;
      g.lineWidth = rng.float(0.5, 1.6);
      const x = b * bw + rng.float(4, bw - 4);
      g.beginPath();
      g.moveTo(x, 0);
      g.bezierCurveTo(x + rng.float(-3, 3), H * 0.33, x + rng.float(-3, 3), H * 0.66, x, H);
      g.stroke();
    }
    const joint = rng.float(40, H - 40);
    g.fillStyle = '#2e241c';
    g.fillRect(b * bw + 2, joint, bw - 4, 2);
  }
  return canvasTexture(c, { srgb: true, aniso });
}

// ---------------------------------------------------------------------------------------------
// Unit pavers: crisp procedural brick / slab textures with matching normal maps (joints stay
// readable at gameplay distance instead of mip-blurring into a smear).

// Freedom Trail bricks: redder than the sidewalk pavers but weathered and dark
const TRAIL_RED = [[150, 70, 54], [142, 64, 50], [156, 76, 58], [136, 62, 48], [148, 72, 56], [130, 60, 46], [152, 68, 52], [140, 70, 56]];
const PAVER_RED = [
  [140, 102, 86], [130, 92, 78], [136, 100, 86], [124, 88, 74], [134, 98, 84], [120, 86, 72], [142, 104, 88], [128, 94, 82], [116, 84, 72], [138, 100, 84], [126, 92, 82], [140, 102, 90],
];

/** Height field -> tangent-space normal map canvas (OpenGL convention, canvas y down). */
function normalFromHeight(hgt, W, H, strength) {
  const c = canvas(W, H);
  const g = c.getContext('2d');
  const img = g.createImageData(W, H);
  const d = img.data;
  for (let y = 0; y < H; y++) {
    const ym = ((y - 1 + H) % H) * W, yp = ((y + 1) % H) * W, y0 = y * W;
    for (let x = 0; x < W; x++) {
      const xm = (x - 1 + W) % W, xp = (x + 1) % W;
      const nx = (hgt[y0 + xm] - hgt[y0 + xp]) * strength;
      const ny = (hgt[yp + x] - hgt[ym + x]) * strength;
      const l = Math.hypot(nx, ny, 1);
      const k = (y0 + x) * 4;
      d[k] = (nx / l * 0.5 + 0.5) * 255;
      d[k + 1] = (ny / l * 0.5 + 0.5) * 255;
      d[k + 2] = (1 / l * 0.5 + 0.5) * 255;
      d[k + 3] = 255;
    }
  }
  g.putImageData(img, 0, 0);
  return c;
}

/**
 * Brick units drawn into a W x H tile: bricks = [{x, y, w, h}] in px (x wraps). Returns
 * { map, normal } textures. Per-brick colour from the palette, worn arrises, sand joints.
 */
function brickUnits(W, H, bricks, { seed, palette = PAVER_RED, joint = [52, 47, 42], chamfer = 5, aniso, post = null }) {
  const c = canvas(W, H);
  const g = c.getContext('2d');
  const rng = new RNG(seed);
  g.fillStyle = `rgb(${joint[0]},${joint[1]},${joint[2]})`;
  g.fillRect(0, 0, W, H);
  for (let i = 0; i < (W * H) / 25; i++) {
    const v = rng.float(-28, 22);
    g.fillStyle = `rgba(${joint[0] + v},${joint[1] + v},${joint[2] + v},0.55)`;
    g.fillRect(rng.float(0, W), rng.float(0, H), 1.5, 1.5);
  }
  const hgt = new Float32Array(W * H);
  for (const b of bricks) {
    const p = palette[rng.int(0, palette.length - 1)];
    const t = rng.float(-6, 6);
    const dark = rng.bool(0.04) ? 0.86 : 1; // the odd burnt brick
    const col = [p[0] * dark + t, p[1] * dark + t * 0.6, p[2] * dark + t * 0.5].map((v) => Math.round(Math.max(0, Math.min(255, v))));
    for (const dx of [0, W, -W]) {
      const X = b.x + dx;
      if (X > W || X + b.w < 0) continue;
      g.fillStyle = `rgb(${col[0]},${col[1]},${col[2]})`;
      g.beginPath();
      g.roundRect(X, b.y, b.w, b.h, chamfer);
      g.fill();
      // worn face: slightly lighter centre, darker arrises
      // (wear centre off-centre and of its own strength on every unit, so the faces never repeat)
      const gx = X + b.w * rng.float(0.3, 0.7), gy = b.y + b.h * rng.float(0.3, 0.7);
      const gr = g.createRadialGradient(gx, gy, 1, gx, gy, Math.max(b.w, b.h) * rng.float(0.5, 0.75));
      gr.addColorStop(0, `rgba(255,225,205,${rng.float(0.02, 0.14).toFixed(3)})`);
      gr.addColorStop(0.7, 'rgba(255,225,205,0.0)');
      gr.addColorStop(1, `rgba(45,20,14,${rng.float(0.14, 0.3).toFixed(3)})`);
      g.fillStyle = gr;
      g.fillRect(X, b.y, b.w, b.h);
      for (let i = 0; i < (b.w * b.h) / 24; i++) {
        const v = rng.float(-22, 16);
        g.fillStyle = `rgba(${col[0] + v},${col[1] + v * 0.7},${col[2] + v * 0.6},${rng.float(0.2, 0.45)})`;
        g.fillRect(X + rng.float(1, b.w - 2), b.y + rng.float(1, b.h - 2), rng.float(1, 2.5), rng.float(1, 2.5));
      }
      if (rng.bool(0.25)) {
        // a chipped corner, filled with joint grime
        const cx = X + (rng.bool() ? 0 : b.w), cy = b.y + (rng.bool() ? 0 : b.h);
        g.fillStyle = `rgba(${joint[0]},${joint[1]},${joint[2]},0.85)`;
        g.beginPath();
        g.ellipse(cx, cy, rng.float(3, 9), rng.float(2, 6), rng.float(0, 3), 0, Math.PI * 2);
        g.fill();
      }
      if (rng.bool(0.12)) {
        // pale efflorescence or dark tyre/soot smear across part of the face
        g.fillStyle = rng.bool(0.5) ? `rgba(225,215,200,${rng.float(0.08, 0.18)})` : `rgba(30,22,20,${rng.float(0.1, 0.22)})`;
        g.beginPath();
        g.ellipse(X + b.w * rng.float(0.2, 0.8), b.y + b.h * rng.float(0.2, 0.8), b.w * rng.float(0.2, 0.45), b.h * rng.float(0.25, 0.5), rng.float(-0.3, 0.3), 0, Math.PI * 2);
        g.fill();
      }
    }
    // height: flat top with a rounded chamfer down to the joint
    const x0 = Math.floor(b.x), y0 = Math.max(0, Math.floor(b.y));
    for (let y = y0; y < Math.min(H, b.y + b.h); y++) {
      for (let x = x0; x < b.x + b.w; x++) {
        const dd = Math.min(x - b.x, b.x + b.w - x, y - b.y, b.y + b.h - y);
        if (dd <= 0) continue;
        const v = Math.min(1, dd / (chamfer + 1));
        const xx = ((x % W) + W) % W;
        hgt[y * W + xx] = Math.max(hgt[y * W + xx], Math.sqrt(v));
      }
    }
  }
  if (post) post(g);
  const map = canvasTexture(c, { srgb: true, aniso });
  const normal = canvasTexture(normalFromHeight(hgt, W, H, 3.4), { aniso });
  return { map, normal };
}

/** Clay pavers in running bond, 20 x 10 cm with ~8 mm joints: one repeat = 1.6 m (TILE.brick). */
function makePaverTextures(aniso) {
  const N = 1024, BL = N / 8, BW = N / 16, J = 7;
  const rng = new RNG('paver-layout');
  const bricks = [];
  for (let r = 0; r < 16; r++) {
    const off = (r % 2) * (BL / 2) + rng.float(-4, 4);
    for (let k = -1; k < 8; k++) bricks.push({ x: k * BL + off + J / 2 + rng.float(-1, 1), y: r * BW + J / 2, w: BL - J + rng.float(-2, 1), h: BW - J });
  }
  return brickUnits(N, N, bricks, { seed: 'pavers', aniso });
}

/** Soldier course border: bricks across the band, 10 cm wide along u (16 per 1.6 m), 20 cm across v. */
function makeSoldierTextures(aniso) {
  const W = 1024, H = 128, BW = W / 16, J = 7;
  const bricks = [];
  for (let k = 0; k < 16; k++) bricks.push({ x: k * BW + J / 2, y: J / 2 + 2, w: BW - J, h: H - J - 4 });
  return brickUnits(W, H, bricks, { seed: 'soldier', aniso, palette: PAVER_RED.map((p) => p.map((v) => v * 0.98)) });
}

/** Broom-finished concrete slabs: 2 x 2 slabs of 1.5 m per 3 m repeat, tooled joints + margins. */
function makeSlabTextures(aniso) {
  const N = 1024, S = N / 2;
  const c = canvas(N);
  const g = c.getContext('2d');
  const rng = new RNG('slabs');
  const hgt = new Float32Array(N * N).fill(1);
  for (let sy = 0; sy < 2; sy++) {
    for (let sx = 0; sx < 2; sx++) {
      const x0 = sx * S, y0 = sy * S;
      const t = rng.float(-9, 9);
      g.fillStyle = `rgb(${172 + t},${168 + t},${160 + t})`;
      g.fillRect(x0, y0, S, S);
      // broom finish: fine streaks across the walking direction
      const across = (sx + sy) % 2 === 0;
      for (let i = 0; i < 1400; i++) {
        const v = rng.float(-26, 18);
        g.fillStyle = `rgba(${150 + v},${146 + v},${140 + v},${rng.float(0.08, 0.22)})`;
        const p = rng.float(0, S), q = rng.float(0, S), L = rng.float(20, 90);
        if (across) g.fillRect(x0 + p, y0 + q, 1.2, L);
        else g.fillRect(x0 + q, y0 + p, L, 1.2);
      }
      // speckle (aggregate) and soft stains
      for (let i = 0; i < 9000; i++) {
        const v = rng.float(-50, 40);
        g.fillStyle = `rgba(${165 + v},${160 + v},${152 + v},0.5)`;
        g.fillRect(x0 + rng.float(0, S), y0 + rng.float(0, S), rng.float(0.8, 2), rng.float(0.8, 2));
      }
      for (let i = 0; i < 11; i++) {
        const gr = g.createRadialGradient(0, 0, 0, 0, 0, 1);
        gr.addColorStop(0, i < 3 ? 'rgba(92,70,44,0.16)' : 'rgba(64,60,54,0.2)');
        gr.addColorStop(1, 'rgba(70,64,56,0)');
        g.save();
        g.translate(x0 + rng.float(40, S - 40), y0 + rng.float(40, S - 40));
        g.scale(rng.float(25, 90), rng.float(25, 90));
        g.fillStyle = gr;
        g.fillRect(-1, -1, 2, 2);
        g.restore();
      }
      // chewing gum, drips and hairline cracks
      for (let i = 0; i < 50; i++) {
        g.fillStyle = rng.bool(0.7) ? `rgba(46,43,40,${rng.float(0.45, 0.8)})` : `rgba(212,208,200,${rng.float(0.35, 0.6)})`;
        g.beginPath();
        g.arc(x0 + rng.float(6, S - 6), y0 + rng.float(6, S - 6), rng.float(1.2, 3.4), 0, Math.PI * 2);
        g.fill();
      }
      if (rng.bool(0.3)) {
        g.strokeStyle = 'rgba(50,46,42,0.5)';
        g.lineWidth = 1.2;
        let x = x0 + rng.float(30, S - 30), y = y0 + (rng.bool() ? 8 : S - 8), a = y < y0 + S / 2 ? Math.PI / 2 : -Math.PI / 2;
        g.beginPath();
        g.moveTo(x, y);
        for (let k = 0; k < 40; k++) {
          a += rng.float(-0.5, 0.5);
          x = Math.max(x0 + 6, Math.min(x0 + S - 6, x + Math.cos(a) * rng.float(6, 14)));
          y = Math.max(y0 + 6, Math.min(y0 + S - 6, y + Math.sin(a) * rng.float(6, 14)));
          g.lineTo(x, y);
        }
        g.stroke();
      }
      // tooled margins (smooth, slightly lighter band) and the joint groove
      const M = 16;
      g.fillStyle = 'rgba(205,200,192,0.25)';
      g.fillRect(x0, y0, S, M);
      g.fillRect(x0, y0 + S - M, S, M);
      g.fillRect(x0, y0, M, S);
      g.fillRect(x0 + S - M, y0, M, S);
    }
  }
  // joints (shared, wrap around the tile edges)
  // grime collected along the joints, then the tooled groove with a narrow dark core
  for (const [col, hw] of [['rgba(70,64,56,0.14)', 16], ['rgba(64,58,50,0.2)', 9], ['rgba(214,210,202,0.24)', 6.5], ['rgba(92,88,82,0.92)', 4.5], ['rgb(34,31,28)', 2.4]]) {
    g.fillStyle = col;
    for (const p of [0, S, N]) {
      g.fillRect(p - hw, 0, hw * 2, N);
      g.fillRect(0, p - hw, N, hw * 2);
    }
  }
  for (let y = 0; y < N; y++) {
    for (let x = 0; x < N; x++) {
      const dx = Math.min(Math.abs(x - 0), Math.abs(x - S), Math.abs(x - N)), dy = Math.min(Math.abs(y - 0), Math.abs(y - S), Math.abs(y - N));
      const d = Math.min(dx, dy);
      hgt[y * N + x] = d < 3 ? 0 : d < 12 ? Math.pow((d - 3) / 9, 0.55) : 1;
    }
  }
  const map = canvasTexture(c, { srgb: true, aniso });
  const normal = canvasTexture(normalFromHeight(hgt, N, N, 4.2), { aniso });
  return { map, normal };
}

/** Detectable warning pad: truncated domes on a safety-yellow field (one repeat = 0.6 m). */
function makeTactileTexture(aniso) {
  const N = 256, n = 8, st = N / n;
  const c = canvas(N);
  const g = c.getContext('2d');
  g.fillStyle = '#c9a032';
  g.fillRect(0, 0, N, N);
  const rng = new RNG('tactile');
  for (let i = 0; i < 2500; i++) {
    const v = rng.float(-40, 25);
    g.fillStyle = `rgba(${200 + v},${158 + v},${52 + v * 0.5},0.5)`;
    g.fillRect(rng.float(0, N), rng.float(0, N), 1.5, 1.5);
  }
  for (let y = st / 2; y < N; y += st) {
    for (let x = st / 2; x < N; x += st) {
      g.fillStyle = 'rgba(60,44,10,0.45)';
      g.beginPath();
      g.arc(x + 2, y + 2.5, st * 0.36, 0, Math.PI * 2);
      g.fill();
      const gr = g.createRadialGradient(x - 3, y - 3, 1, x, y, st * 0.36);
      gr.addColorStop(0, '#f2d27a');
      gr.addColorStop(0.6, '#d3aa3c');
      gr.addColorStop(1, '#94721e');
      g.fillStyle = gr;
      g.beginPath();
      g.arc(x, y, st * 0.34, 0, Math.PI * 2);
      g.fill();
    }
  }
  return canvasTexture(c, { srgb: true, aniso });
}

/** Soft blotchy alpha (green channel) for the soil / worn-turf bleed along path edges. */
function makeBleedTexture(aniso) {
  const N = 256;
  const c = canvas(N);
  const g = c.getContext('2d');
  g.fillStyle = 'rgb(150,150,150)';
  g.fillRect(0, 0, N, N);
  const rng = new RNG('bleed');
  for (let i = 0; i < 260; i++) {
    const x = rng.float(0, N), y = rng.float(0, N), r = rng.float(4, 22), v = rng.bool(0.5) ? 255 : 30;
    for (const dx of [-N, 0, N]) for (const dy of [-N, 0, N]) {
      const gr = g.createRadialGradient(x + dx, y + dy, 0, x + dx, y + dy, r);
      gr.addColorStop(0, `rgba(${v},${v},${v},0.5)`);
      gr.addColorStop(1, `rgba(${v},${v},${v},0)`);
      g.fillStyle = gr;
      g.fillRect(x + dx - r, y + dy - r, 2 * r, 2 * r);
    }
  }
  return canvasTexture(c, { aniso });
}

function noiseFill2(g, rng, x, y, w, h) {
  for (let i = 0; i < (w * h) / 20; i++) {
    const v = rng.float(-30, 20);
    g.fillStyle = `rgba(${120 + v},${40 + v * 0.3},${30 + v * 0.2},0.5)`;
    g.fillRect(x + rng.float(0, w), y + rng.float(0, h), 2, 2);
  }
}

// ---------------------------------------------------------------------------------------------
// Shader helpers

const COMMON_VERT = `
varying vec3 vWPos;
#ifdef USE_LANE
attribute vec3 aLane;
varying vec3 vLane;
#endif
`;

// canopy map shared by every littered material (set per createMaterials, filled by setLeafCanopy)
let canopyU = null;

function injectGround(mat, opts) {
  const { wear, crack, macroTint = [0.86, 1.1], lane = false, wetUniform, grass = false, crackAmt = 1, patchAmt = 1, puddles = 1, midVar = 0.1, brick = false, slabs = false, bias = 0, detail = null } = opts;
  mat.defines = mat.defines || {};
  if (lane) mat.defines.USE_LANE = '';
  if (grass) mat.defines.GRASS = '';
  if (brick) mat.defines.BRICK = '';
  if (slabs) mat.defines.SLABS = '';
  const shuf = opts.shuffle === 'basket' ? 'wfbBasket' : opts.shuffle === 'dust' ? 'wfbDust' : opts.shuffle ? 'wfbPaver' : null;
  if (shuf) mat.defines[{ wfbPaver: 'PAVER_SHUFFLE', wfbBasket: 'BASKET_SHUFFLE', wfbDust: 'DUST_SHUFFLE' }[shuf]] = '';
  const dual = !!opts.dual;
  if (dual) mat.defines.DUAL_SAMPLE = '';
  if (detail) mat.defines.DETAIL_N = '';
  // litter: [leaf cells always filled, extra in wind drifts, chewing gum] (fractions of cells)
  const litter = opts.litter || null;
  const cu = canopyU;
  if (litter) mat.defines.LITTER = '';
  if (opts.aggregate) mat.defines.AGGREGATE = '';
  if (opts.pebbles) mat.defines.PEBBLES = '';
  if (opts.nearAlbedo) mat.defines.NEAR_ALBEDO = '';
  const naS = typeof opts.nearAlbedo === 'number' ? opts.nearAlbedo : 0.83;
  if (opts.pathWear) mat.defines.PATH_WEAR = '';
  if (opts.spill) mat.defines.SPILL = '';
  // second, rotated and scaled sample of the albedo, blended by a noise mask: breaks the tile grid
  const blend2 = !!opts.blend2;
  const gs = Math.pow(2, bias).toFixed(3);
  const mapSample = slabs ? `textureGrad( map, wfbSlab( vMapUv ).xy, dFdx( vMapUv ) * ${gs}, dFdy( vMapUv ) * ${gs} )` : shuf ? `textureGrad( map, ${shuf}( vMapUv ), dFdx( vMapUv ) * ${gs}, dFdy( vMapUv ) * ${gs} )` : bias ? `texture2D( map, vMapUv, ${bias.toFixed(2)} )` : 'texture2D( map, vMapUv )';
  const nLine = slabs
    ? `vec4 wsl = wfbSlab( vNormalMapUv ); vec3 mapN = textureGrad( normalMap, wsl.xy, dFdx( vNormalMapUv ) * ${gs}, dFdy( vNormalMapUv ) * ${gs} ).xyz * 2.0 - 1.0; mapN.xy *= wsl.zw;`
    : shuf
      ? `vec3 mapN = textureGrad( normalMap, ${shuf}( vNormalMapUv ), dFdx( vNormalMapUv ) * ${gs}, dFdy( vNormalMapUv ) * ${gs} ).xyz * 2.0 - 1.0;`
      : dual
        ? `vec3 mapN = texture2D( normalMap, vNormalMapUv ).xyz * 2.0 - 1.0; vec3 mapN2 = texture2D( normalMap, mat2(0.8, -0.6, 0.6, 0.8) * vNormalMapUv * 0.37 + 0.31 ).xyz * 2.0 - 1.0; mapN2.xy = vec2(0.8 * mapN2.x - 0.6 * mapN2.y, 0.6 * mapN2.x + 0.8 * mapN2.y); mapN = normalize(mix(mapN, mapN2, 0.5));`
        : `vec3 mapN = texture2D( normalMap, vNormalMapUv${bias ? `, ${(bias * 0.7).toFixed(2)}` : ''} ).xyz * 2.0 - 1.0;`;
  mat.customProgramCacheKey = () => `wfb-ground-${lane}-${grass}-${brick}-${slabs}-${shuf}-${dual}-${bias}-${!!detail}-${crackAmt}-${patchAmt}-${macroTint.join(',')}-${puddles}-${midVar}-${litter ? litter.join(',') : ''}-${!!opts.aggregate}-${!!opts.pebbles}-${blend2}-${opts.nearAlbedo ? naS : 0}-${!!opts.pathWear}-${!!opts.spill}`;
  mat.onBeforeCompile = (sh) => {
    sh.uniforms.uWear = { value: wear };
    sh.uniforms.uCrack = { value: crack };
    sh.uniforms.uWet = wetUniform;
    if (detail) sh.uniforms.uDetailN = { value: detail };
    if (litter) {
      sh.uniforms.uCanopy = cu.map;
      sh.uniforms.uCanopyB = cu.bounds;
    }
    sh.vertexShader = sh.vertexShader
      .replace('#include <common>', `#include <common>\n${COMMON_VERT}`)
      .replace(
        '#include <project_vertex>',
        `#include <project_vertex>
        vWPos = (modelMatrix * vec4(transformed, 1.0)).xyz;
        #ifdef USE_LANE
        vLane = aLane;
        #endif`,
      );
    sh.fragmentShader = sh.fragmentShader
      .replace(
        '#include <common>',
        `#include <common>
        varying vec3 vWPos;
        #ifdef USE_LANE
        varying vec3 vLane;
        #endif
        uniform sampler2D uWear;
        uniform sampler2D uCrack;
        uniform float uWet;
        #ifdef DETAIL_N
        uniform sampler2D uDetailN;
        #endif
        #ifdef LITTER
        uniform sampler2D uCanopy;
        uniform vec4 uCanopyB;
        #endif
        float wfbPuddle;
        float wfbLeaf;
        float wfbUnd;
        float wfbSeal;
        float wfbRelief;
        // per-unit tilt (tangent space) of a laid brick or slab: neighbours catch the light differently
        vec2 wfbTilt = vec2(0.0);
        // height-field bump (world meters) from screen derivatives: sealant beads and open cracks catch light
        vec3 wfbBump(vec3 surfPos, vec3 surfNorm, float h) {
          vec3 sx = dFdx(surfPos), sy = dFdy(surfPos);
          vec3 r1 = cross(sy, surfNorm), r2 = cross(surfNorm, sx);
          float det = dot(sx, r1);
          vec3 grad = sign(det) * (dFdx(h) * r1 + dFdy(h) * r2);
          return normalize(abs(det) * surfNorm - grad);
        }
        #ifdef PAVER_SHUFFLE
        // running-bond pavers (8 bricks x 16 courses per repeat): every course segment between joints
        // takes a random same-parity source course and a whole-brick shift, so the bond never repeats
        vec2 wfbPaver(vec2 uv) {
          float course = floor(uv.y * 16.0);
          float par = mod(course, 2.0);
          float col = floor(uv.x - par / 16.0);
          float h = fract(sin(dot(vec3(course, col, floor(uv.y)), vec3(12.9898, 78.233, 37.719))) * 43758.5453);
          float src = floor(h * 8.0) * 2.0 + par;
          float shift = floor(fract(h * 7.13) * 8.0) / 8.0;
          return vec2(uv.x + shift, (src + fract(uv.y * 16.0)) / 16.0);
        }
        #endif
        #ifdef BASKET_SHUFFLE
        // basket weave (8 x 8 cells of 20 cm per repeat): each 40 cm block of 2 x 2 cells comes from a
        // random block of the tile, so the weave never repeats
        vec2 wfbBasket(vec2 uv) {
          vec2 b = floor(uv * 4.0);
          float h = fract(sin(dot(b, vec2(12.9898, 78.233))) * 43758.5453);
          vec2 src = floor(vec2(fract(h * 3.7), fract(h * 9.1)) * 4.0);
          return (src + fract(uv * 4.0)) * 0.25;
        }
        #endif
        #ifdef DUST_SHUFFLE
        // stone dust: each 1.5 m along the path samples a random window of the tile (ruts run along u
        // and stay continuous because v is untouched)
        vec2 wfbDust(vec2 uv) {
          float c = floor(uv.x * 2.0);
          float h = fract(sin(c * 12.9898 + floor(uv.y) * 78.233) * 43758.5453);
          return vec2(uv.x + h * 7.31, uv.y);
        }
        #endif
        #ifdef SLABS
        // per-slab variant: one of the four slabs in the texture, mirrored at random (no visible repeat)
        vec4 wfbSlab(vec2 uv) {
          vec2 sid = floor(uv * 2.0);
          vec2 lc = fract(uv * 2.0);
          float h = fract(sin(dot(sid, vec2(12.9898, 78.233))) * 43758.5453);
          vec2 sg = vec2(fract(h * 13.7) > 0.5 ? -1.0 : 1.0, fract(h * 5.3) > 0.5 ? -1.0 : 1.0);
          if (sg.x < 0.0) lc.x = 1.0 - lc.x;
          if (sg.y < 0.0) lc.y = 1.0 - lc.y;
          vec2 cell = floor(vec2(fract(h * 3.1), fract(h * 7.7)) * 2.0);
          return vec4((cell + lc) * 0.5, sg);
        }
        #endif`,
      )
      .replace(
        '#include <map_fragment>',
        `${blend2
          ? `#ifdef USE_MAP
          vec4 sampledDiffuseColor = ${mapSample};
          {
            vec4 s2 = texture2D( map, mat2(0.8, -0.6, 0.6, 0.8) * vMapUv * 0.37 + 0.31 );
            float bm = smoothstep(0.32, 0.68, texture2D(uWear, vWPos.xz / 9.0 + vec2(0.33, 0.71)).b * 0.7 + texture2D(uWear, vWPos.xz / 3.1 + vec2(0.6, 0.2)).r * 0.3);
            sampledDiffuseColor = mix(sampledDiffuseColor, s2, bm);
          }
          diffuseColor *= sampledDiffuseColor;
          #endif`
          : bias || slabs || shuf ? THREE.ShaderChunk.map_fragment.replace('texture2D( map, vMapUv )', mapSample) : '#include <map_fragment>'}
        #ifdef SLABS
        {
          // per-slab tone; a few replaced (newer, darker) and cracked slabs
          vec2 sid = floor(vMapUv * 2.0);
          float hs = fract(sin(dot(sid, vec2(12.9898, 78.233))) * 43758.5453);
          float hs2 = fract(hs * 7.31), hs3 = fract(hs * 17.3);
          // once a slab is down to a pixel or two (aerial views), its own tone, seams and stains give way
          // to their average: drawn slab by slab they shimmer into a salt-and-pepper speckle
          vec2 fsl = fwidth(vMapUv * 2.0);
          float sFar = smoothstep(0.18, 0.55, max(fsl.x, fsl.y));
          vec3 dc0 = diffuseColor.rgb;
          diffuseColor.rgb *= mix(0.82, 1.12, hs) * mix(vec3(1.05, 1.0, 0.94), vec3(0.95, 0.99, 1.05), hs2);
          vec2 lcs = fract(vMapUv * 2.0);
          if (hs3 < 0.08) diffuseColor.rgb *= vec3(0.8, 0.82, 0.85);
          else if (hs3 < 0.14) diffuseColor.rgb *= vec3(1.13, 1.12, 1.09);
          else if (hs3 < 0.27) diffuseColor.rgb *= 1.0 - texture2D(uCrack, lcs * 0.45 + sid * 0.31).r * 0.62;
          {
            // a tooled control joint across some slabs, so the grid is never one size
            float hj = fract(hs * 23.7);
            if (hj < 0.45) {
              float jc = hj < 0.22 ? lcs.x : lcs.y;
              float jd = abs(jc - mix(0.42, 0.58, fract(hs * 3.3)));
              float fwl = fwidth(jc);
              diffuseColor.rgb *= mix(0.5, 1.0, smoothstep(0.003, 0.004 + fwl * 1.5, jd)) * mix(0.9, 1.0, smoothstep(0.0, 0.03 + fwl, jd));
            }
            // each seam its own: grime band width and darkness vary slab to slab, edges and corners spalled
            vec2 ed2 = min(lcs, 1.0 - lcs);
            float ed = min(ed2.x, ed2.y);
            float fwe = fwidth(lcs.x) + fwidth(lcs.y);
            float gw = mix(0.008, 0.045, fract(hs * 31.1));
            diffuseColor.rgb *= mix(mix(0.58, 0.92, fract(hs * 41.3)), 1.0, smoothstep(0.0, gw + fwe, ed));
            float spn = texture2D(uWear, vWPos.xz / 0.6 + sid * 0.17).r;
            float cd = length(ed2);
            diffuseColor.rgb *= mix(1.0, 0.68, step(0.62, fract(hs * 57.3)) * (1.0 - smoothstep(0.015, 0.05, cd - (spn - 0.5) * 0.05)));
          }
          // world-space marks, so no two slabs carry the same stains: dark spills, drip rings, rust
          vec2 wq = vWPos.xz;
          float sp = texture2D(uWear, wq / 1.7 + vec2(0.41, 0.13)).b * 0.6 + texture2D(uWear, wq / 0.53 + vec2(0.8, 0.3)).r * 0.4;
          diffuseColor.rgb *= mix(1.0, 0.78, smoothstep(0.6, 0.78, sp) * step(0.4, fract(hs * 3.9)));
          float rs = texture2D(uWear, wq / 0.9 + vec2(0.13, 0.66)).b;
          diffuseColor.rgb = mix(diffuseColor.rgb, diffuseColor.rgb * vec3(0.9, 0.8, 0.66), smoothstep(0.7, 0.86, rs) * step(0.78, fract(hs * 11.3)) * 0.7);
          diffuseColor.rgb *= mix(1.0, mix(0.9, 1.06, texture2D(uWear, wq / 0.37 + vec2(0.5, 0.1)).r), 1.0 - smoothstep(0.01, 0.05, length(fwidth(wq))));
          diffuseColor.rgb = mix(diffuseColor.rgb, dc0 * 0.86, sFar);
          // frost-heaved slabs sit a degree or two out of level
          wfbTilt = (vec2(fract(hs * 2.71), fract(hs * 6.13)) - 0.5) * 0.07 * (1.0 - sFar);
        }
        #endif
        {
          vec2 wp = vWPos.xz;
          wfbSeal = 0.0;
          wfbRelief = 0.0;
          wfbLeaf = 0.0;
          wfbUnd = 0.0;
          vec4 w1 = texture2D(uWear, wp / 131.0);
          vec4 w2 = texture2D(uWear, wp / 37.0 + vec2(0.31, 0.77));
          float blot = w1.r * 0.65 + w2.r * 0.35;
          diffuseColor.rgb *= mix(${macroTint[0].toFixed(3)}, ${macroTint[1].toFixed(3)}, blot);
          // mid-scale variation (breaks texture repetition at 3-15 m), faded out once it would alias
          vec4 w3 = texture2D(uWear, wp / 5.3 + vec2(0.13, 0.57));
          vec4 w4 = texture2D(uWear, wp / 13.7 + vec2(0.71, 0.29));
          float midF = 1.0 - smoothstep(0.08, 0.5, length(fwidth(wp)));
          diffuseColor.rgb *= mix(1.0, mix(${(1 - midVar).toFixed(3)}, ${(1 + midVar).toFixed(3)}, w3.r * 0.6 + w4.b * 0.4 - 0.2), midF);
          #ifdef BRICK
            // the short-period grime and dishing samples below run through a slow domain warp, so their
            // 1-4 m repeat never lines up into a lattice across a long walk
            vec2 wpw = wp + (texture2D(uWear, wp / 19.0 + vec2(0.45, 0.15)).rg - 0.5) * 5.0;
            // macro layer (20-60 m): sun-faded vs. weathered darker areas, so the field never reads uniform
            diffuseColor.rgb *= mix(vec3(0.78, 0.78, 0.77), vec3(0.98, 0.95, 0.9), smoothstep(0.2, 0.8, texture2D(uWear, wp / 29.0 + vec2(0.37, 0.11)).r));
            diffuseColor.rgb *= mix(vec3(1.05, 0.98, 0.92), vec3(0.94, 0.95, 0.96), w4.r);
            diffuseColor.rgb *= mix(vec3(0.86, 0.88, 0.92), vec3(1.1, 1.03, 0.95), texture2D(uWear, wp / 7.3 + vec2(0.52, 0.18)).r) * mix(0.88, 1.08, texture2D(uWear, wp / 15.0 + vec2(0.07, 0.81)).b);
            diffuseColor.rgb = mix(diffuseColor.rgb, diffuseColor.rgb * vec3(0.78, 0.8, 0.84) + vec3(0.03), smoothstep(0.62, 0.8, w3.b) * 0.5);
            // (no world-aligned reset rectangles: across a narrow walk they read as a texture seam)
            {
              // weathered fired clay: less saturated than new brick, a trodden grey film, dark grime blotches
              float lumB = dot(diffuseColor.rgb, vec3(0.3, 0.59, 0.11));
              diffuseColor.rgb = mix(vec3(lumB), diffuseColor.rgb, 0.8);
              float grm = texture2D(uWear, wpw / 4.1 + vec2(0.29, 0.61)).b * 0.6 + texture2D(uWear, wpw / 1.3 + vec2(0.8, 0.2)).r * 0.4;
              diffuseColor.rgb = mix(diffuseColor.rgb, diffuseColor.rgb * vec3(0.64, 0.64, 0.66), smoothstep(0.5, 0.72, grm) * 0.7);
              diffuseColor.rgb = mix(diffuseColor.rgb, vec3(lumB) * vec3(0.96, 0.94, 0.92), smoothstep(0.5, 0.8, texture2D(uWear, wp / 9.0 + vec2(0.1, 0.33)).r) * 0.3);
            }
            #ifdef PAVER_SHUFFLE
            {
              // single units: sunken (damp, dirt-filled, darker) and replaced (fresher, redder) bricks
              float course = floor(vMapUv.y * 16.0);
              vec2 bid = vec2(floor(vMapUv.x * 8.0 - mod(course, 2.0) * 0.5), course);
              float bh = fract(sin(dot(bid, vec2(91.7, 37.3))) * 24634.6345);
              float cl = smoothstep(0.35, 0.65, texture2D(uWear, wp / 17.0 + vec2(0.83, 0.41)).r);
              // a unit under a pixel takes the field's average: drawn unit by unit it speckles from afar
              vec2 fbu = fwidth(vMapUv) * vec2(8.0, 16.0);
              float uFar = smoothstep(0.3, 0.9, max(fbu.x, fbu.y));
              vec3 dcB = diffuseColor.rgb;
              diffuseColor.rgb *= mix(vec3(0.88, 0.9, 0.96), vec3(1.1, 1.02, 0.94), fract(bh * 13.7)) * mix(0.84, 1.1, fract(bh * 5.31));
              // flashed (kiln-darkened, purple-brown) and pale salmon units mixed through the field
              float bk = fract(bh * 29.3);
              if (bk < 0.1) diffuseColor.rgb *= vec3(0.74, 0.68, 0.7);
              else if (bk > 0.93) diffuseColor.rgb *= vec3(1.14, 1.06, 0.98);
              if (bh < 0.035 + 0.05 * cl) diffuseColor.rgb *= vec3(0.66, 0.66, 0.7);
              else if (bh > 0.975) diffuseColor.rgb *= vec3(1.12, 1.0, 0.94);
              // each unit settled a little out of level; sunken ones tilt more
              wfbTilt = (vec2(fract(bh * 3.17), fract(bh * 7.93)) - 0.5) * mix(0.1, 0.2, step(bh, 0.035 + 0.05 * cl));
              // sand-faced grain and the odd pit at close range, a different patch of grain on every unit
              float pxB = length(fwidth(wp));
              float gB = 1.0 - smoothstep(0.003, 0.02, pxB);
              float grB = texture2D(uWear, wp / 0.11 + bid * 0.37).r * 0.6 + texture2D(uWear, wp / 0.29 + vec2(0.3, 0.7) + bid * 0.11).b * 0.4;
              diffuseColor.rgb *= mix(1.0, mix(0.8, 1.14, smoothstep(0.15, 0.85, grB)), gB);
              // grime worked into the joints: darker toward the edges of each unit
              vec2 bl = vec2(fract(vMapUv.x * 8.0 - mod(course, 2.0) * 0.5), fract(vMapUv.y * 16.0));
              float ed = min(min(bl.x, 1.0 - bl.x) * 2.0, min(bl.y, 1.0 - bl.y));
              diffuseColor.rgb *= mix(0.78, 1.0, smoothstep(0.02, 0.12, ed));
              diffuseColor.rgb = mix(diffuseColor.rgb, dcB * vec3(0.9, 0.87, 0.86), uFar);
              wfbTilt *= 1.0 - uFar;
            }
            #endif
          #endif
          #ifdef GRASS
            // dry / trampled patches and darker lush areas
            vec3 dry = vec3(0.42, 0.36, 0.22);
            float dmask = smoothstep(0.55, 0.78, w2.b * 0.6 + w1.b * 0.5);
            diffuseColor.rgb = mix(diffuseColor.rgb, diffuseColor.rgb * 0.7 + dry * 0.22, dmask * 0.32);
            diffuseColor.rgb *= mix(0.8, 1.08, w1.b);
            // lawn variation: yellow-green vs blue-green drifts, clover patches, mowing bands
            diffuseColor.rgb *= mix(vec3(1.1, 1.08, 0.88), vec3(0.8, 0.93, 0.9), smoothstep(0.34, 0.66, w4.b));
            diffuseColor.rgb *= mix(vec3(1.06, 1.04, 0.96), vec3(0.86, 0.94, 0.92), smoothstep(0.38, 0.62, texture2D(uWear, mat2(0.8, -0.6, 0.6, 0.8) * wp / 6.1 + vec2(0.31, 0.12)).b));
            diffuseColor.rgb *= mix(vec3(1.1, 1.05, 0.8), vec3(0.8, 1.0, 0.96), texture2D(uWear, wp / 47.0 + vec2(0.2, 0.6)).r);
            // large drifts (60-200 m): lusher low ground vs thinner, paler turf, so a lawn never reads as one tile
            diffuseColor.rgb *= mix(vec3(0.84, 0.96, 0.9), vec3(1.1, 1.06, 0.92), smoothstep(0.25, 0.75, texture2D(uWear, mat2(0.6, 0.8, -0.8, 0.6) * wp / 113.0 + vec2(0.1, 0.4)).r));
            diffuseColor.rgb *= mix(1.0, 0.84, smoothstep(0.6, 0.82, w2.b * 0.6 + w4.r * 0.5));
            {
              // past the city's edge the country opens into woods and fields (100 m - 1 km patches, the
              // woods thicker on the high ground), so the land out to the horizon is never one olive plane
              vec2 ob = max(vec2(${WORLD_BOUNDS.minX.toFixed(1)}, ${WORLD_BOUNDS.minZ.toFixed(1)}) - wp, wp - vec2(${WORLD_BOUNDS.maxX.toFixed(1)}, ${WORLD_BOUNDS.maxZ.toFixed(1)}));
              float landK = smoothstep(120.0, 600.0, max(ob.x, ob.y));
              if (landK > 0.0) {
                vec2 lr = mat2(0.6, -0.8, 0.8, 0.6) * wp;
                float wn = texture2D(uWear, lr / 1300.0 + vec2(0.27, 0.61)).r * 0.55 + texture2D(uWear, wp / 430.0 + vec2(0.71, 0.13)).b * 0.35 + texture2D(uWear, lr / 97.0 + vec2(0.4, 0.8)).r * 0.18;
                float woods = smoothstep(0.5, 0.56, wn + smoothstep(10.0, 100.0, vWPos.y) * 0.22);
                vec3 wc = vec3(0.46, 0.6, 0.5) * mix(0.75, 1.12, texture2D(uWear, wp / 31.0 + vec2(0.2, 0.3)).b);
                float fk = smoothstep(0.55, 0.61, texture2D(uWear, lr / 520.0 + vec2(0.55, 0.35)).g);
                vec3 field = mix(vec3(1.16, 1.06, 0.74), vec3(0.94, 1.07, 0.86), smoothstep(0.4, 0.6, texture2D(uWear, wp / 260.0 + vec2(0.1, 0.9)).r));
                vec3 land = mix(mix(vec3(1.0), field, fk), wc, woods);
                diffuseColor.rgb *= mix(vec3(1.0), land, landK);
              }
            }
            // thin, trampled turf with bare soil showing (2-8 m blotches): rotated, non-repeating
            // coordinates and a 40-130 m gate, so the blotches never line up on the tile grid
            vec2 wr = mat2(0.8, -0.6, 0.6, 0.8) * wp;
            float bareN = texture2D(uWear, wr / 6.7 + vec2(0.4, 0.15)).b * 0.55 + texture2D(uWear, wp / 17.3 + vec2(0.2, 0.9)).r * 0.35;
            float gate = smoothstep(0.45, 0.7, w1.r * 0.6 + texture2D(uWear, wr / 43.0 + vec2(0.7, 0.3)).b * 0.5);
            float bare = smoothstep(0.58, 0.8, bareN + dmask * 0.3) * gate;
            diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.16, 0.12, 0.075) * mix(0.8, 1.2, w3.b), bare * 0.6);
            // weed and clover patches (1-3 m): darker blue-green or yellowed
            float wd = texture2D(uWear, wr / 2.2 + vec2(0.15, 0.45)).b;
            float wk = smoothstep(0.35, 0.65, texture2D(uWear, wr / 7.9 + vec2(0.62, 0.08)).r);
            diffuseColor.rgb *= mix(vec3(1.0), mix(vec3(0.84, 0.95, 0.87), vec3(1.08, 1.03, 0.78), wk), smoothstep(0.6, 0.8, wd) * midF);
            // tufts (12 cm cells): lit blade tips over dark gaps, a hue shift per clump
            {
              float pxG = length(fwidth(wp));
              float gN = 1.0 - smoothstep(0.006, 0.03, pxG);
              if (gN > 0.0) {
                vec2 q = wp / 0.12;
                vec2 c = floor(q), f = fract(q);
                float md = 9.0, hh = 0.0;
                for (int j = -1; j <= 1; j++)
                  for (int i = -1; i <= 1; i++) {
                    vec2 o = vec2(float(i), float(j));
                    float h = fract(sin(dot(c + o, vec2(127.1, 311.7))) * 43758.5453);
                    float d = length(o + vec2(h, fract(h * 7.3)) - f);
                    if (d < md) { md = d; hh = h; }
                  }
                float tuft = 1.0 - smoothstep(0.05, 0.8, md);
                vec3 tint = mix(vec3(0.92, 1.03, 0.9), vec3(1.08, 1.02, 0.8), fract(hh * 13.1));
                diffuseColor.rgb *= mix(vec3(1.0), mix(0.72, 1.12, tuft) * tint, gN * 0.75 * (1.0 - bare * 0.7));
              }
            }
            // clumps (0.3-1 m): denser, darker tussocks and thinner, paler turf between them
            {
              float cF = 1.0 - smoothstep(0.02, 0.09, length(fwidth(wp)));
              float clq = texture2D(uWear, wr / 1.3 + vec2(0.13, 0.71)).r * 0.6 + texture2D(uWear, wr / 0.43 + vec2(0.52, 0.37)).b * 0.4;
              diffuseColor.rgb *= mix(vec3(1.0), mix(vec3(0.72, 0.82, 0.76), vec3(1.12, 1.1, 0.94), smoothstep(0.3, 0.72, clq)), cF * 0.8);
            }
            // rolling ground (metres): +-25 cm swells every few metres, read through the lighting
            wfbUnd = (texture2D(uWear, wp / 31.0 + vec2(0.45, 0.2)).r - 0.5) * 0.5 + (w4.r - 0.5) * 0.14;
          #else
            float patchM = w1.g * ${patchAmt.toFixed(2)};
            // overlay / resurfacing areas: a subtle tone step (the outlined repair cuts are decals)
            diffuseColor.rgb = mix(diffuseColor.rgb, diffuseColor.rgb * mix(0.8, 0.92, w2.r), smoothstep(0.33, 0.45, patchM));
            vec4 ck;
            {
              vec2 q1 = wp / 23.0, q2 = wp / 23.0 + 0.5;
              vec2 c1 = floor(q1), c2 = floor(q2);
              float r1 = fract(sin(dot(c1, vec2(27.17, 91.31))) * 43758.5), r2 = fract(sin(dot(c2, vec2(27.17, 91.31))) * 43758.5);
              vec2 f1 = abs(fract(q1) - 0.5), f2 = abs(fract(q2) - 0.5);
              float k1 = 1.0 - smoothstep(0.3, 0.48, max(f1.x, f1.y)), k2 = 1.0 - smoothstep(0.3, 0.48, max(f2.x, f2.y));
              vec2 g1 = vec2(fract(r1 * 5.1) > 0.5 ? -1.0 : 1.0, fract(r1 * 9.7) > 0.5 ? -1.0 : 1.0);
              vec2 g2 = vec2(fract(r2 * 4.3) > 0.5 ? -1.0 : 1.0, fract(r2 * 8.9) > 0.5 ? -1.0 : 1.0);
              bool t1 = fract(r1 * 3.9) > 0.5, t2 = fract(r2 * 6.7) > 0.5;
              vec2 dq1x = dFdx(q1), dq1y = dFdy(q1), dq2x = dFdx(q2), dq2y = dFdy(q2);
              vec2 u1 = (t1 ? q1.yx : q1) * g1, u2 = (t2 ? q2.yx : q2) * g2;
              vec4 A = textureGrad(uCrack, u1 + vec2(r1, fract(r1 * 7.3)), (t1 ? dq1x.yx : dq1x) * g1, (t1 ? dq1y.yx : dq1y) * g1);
              vec4 B = textureGrad(uCrack, u2 + vec2(fract(r2 * 3.7), r2), (t2 ? dq2x.yx : dq2x) * g2, (t2 ? dq2y.yx : dq2y) * g2);
              ck = max(A * k1, B * k2);
            }
            vec4 ck2 = texture2D(uCrack, mat2(0.8, -0.6, 0.6, 0.8) * wp / 41.0 + vec2(0.5, 0.2));
            float crackM = max(ck.r, ck2.r * 0.55) * smoothstep(0.36, 0.66, w1.b) * ${crackAmt.toFixed(2)};
            diffuseColor.rgb *= 1.0 - crackM * 0.42;
            float seal = ck.g * smoothstep(0.56, 0.8, w2.b * 0.7 + w1.b * 0.4) * smoothstep(0.32, 0.55, texture2D(uWear, wp / 1.9 + vec2(0.27, 0.6)).r) * ${crackAmt.toFixed(2)};
            wfbSeal = seal;
            wfbRelief = seal * 0.004 - crackM * 0.006;
            // tar-sealed crack runs: kept faint, as at a distance a dark band reads as a hole in the road
            diffuseColor.rgb = mix(diffuseColor.rgb, diffuseColor.rgb * 0.7 + 0.01, seal * 0.2);
            diffuseColor.rgb *= 1.0 - ck.b * 0.08;
          #endif
          #ifdef PAVER_SHUFFLE
          {
            // the walk has dished and settled over the years: shallow hollows that hold damp and grit
            vec2 wpd = wp + (texture2D(uWear, wp / 19.0 + vec2(0.45, 0.15)).rg - 0.5) * 5.0;
            float dish = texture2D(uWear, wpd / 2.3 + vec2(0.61, 0.27)).b * 0.6 + texture2D(uWear, wpd / 0.9 + vec2(0.1, 0.5)).r * 0.4;
            wfbRelief += (dish - 0.5) * 0.024;
            diffuseColor.rgb *= mix(1.0, 0.84, smoothstep(0.36, 0.22, dish));
          }
          #endif
          #ifdef USE_LANE
            if (vLane.y > 0.5 && vLane.x > 0.0 && vLane.x < vLane.z) {
              float f = fract(vLane.x / vLane.y) - 0.5;
              float d = abs(f) * vLane.y;
              float oil = exp(-pow(d / 0.5, 2.0));
              float tyre = exp(-pow((d - 0.9) / 0.36, 2.0));
              // oil drips centred in the lane (blotchy along the lane), polished tyre tracks
              float drip = smoothstep(0.58, 0.82, texture2D(uWear, wp / 2.1 + vec2(0.4, 0.1)).b) * smoothstep(0.35, 0.65, texture2D(uWear, wp / 9.0 + vec2(0.7, 0.3)).r);
              diffuseColor.rgb *= 1.0 - oil * (0.04 + 0.12 * drip) * (0.7 + w2.b * 0.5);
              // the wheel paths are worn a little paler, strongest where the traffic bunches (metre-scale
              // runs). Matte, not glossy: a sheen on them reads as a damp smear in dry weather
              float tRun = 0.75 + 0.5 * texture2D(uWear, wp / 7.0 + vec2(0.13, 0.66)).r;
              diffuseColor.rgb = mix(diffuseColor.rgb, diffuseColor.rgb * 1.2 + 0.012, clamp(tyre * tRun, 0.0, 1.0));
              // the paving-pass joint a hand's width off each lane line has opened into a crack,
              // sealed in runs: a wandering dark line that comes and goes
              float dl = vLane.y * 0.5 - d;
              float jwob = (texture2D(uWear, wp / 6.0 + vec2(0.2, 0.5)).r - 0.5) * 0.3 + (texture2D(uWear, wp / 1.3 + vec2(0.7, 0.4)).b - 0.5) * 0.05;
              float jcd = abs(dl - 0.22 + jwob);
              float jon = smoothstep(0.6, 0.72, texture2D(uWear, wp / 9.0 + vec2(0.5, 0.1)).b);
              float jpx = length(fwidth(wp));
              float jw = mix(0.015, 0.035, texture2D(uWear, wp / 2.2 + vec2(0.3, 0.3)).r);
              float jm = (1.0 - smoothstep(jw, jw + jpx * 1.2, jcd)) * jon;
              // tar overband squeegeed a few centimetres either side of the open crack
              float jb = (1.0 - smoothstep(jw * 2.4 + 0.03, jw * 2.4 + 0.03 + jpx * 1.5, jcd)) * jon;
              // (faint: seen down the street the runs blur into dark smears along the lanes)
              diffuseColor.rgb *= (1.0 - jb * 0.07) * (1.0 - jm * 0.3);
              wfbSeal = max(wfbSeal, max(jm, jb * 0.7) * 0.4);
            }
          #endif
          #if defined(NEAR_ALBEDO) && defined(USE_MAP)
          {
            // near-field detail: the asphalt photo again at 0.8 m, as a luminance ratio to its own
            // mean, so the foreground shows stones and binder instead of one magnified texel
            vec2 dq = mat2(0.6, -0.8, 0.8, 0.6) * wp / ${naS.toFixed(3)} + vec2(0.17, 0.41);
            vec3 dS = texture2D(map, dq).rgb;
            vec3 dM = texture2D(map, dq, 10.0).rgb;
            float dr = dot(dS, vec3(0.333)) / max(dot(dM, vec3(0.333)), 0.02);
            float nfA = 1.0 - smoothstep(0.004, 0.035, length(fwidth(wp)));
            diffuseColor.rgb *= mix(1.0, clamp(dr, 0.5, 1.7), nfA * 0.7);
          }
          #endif
          #ifdef SPILL
          {
            float spn = texture2D(uWear, wp / 0.43 + vec2(0.3, 0.6)).r * 0.55 + texture2D(uWear, wp / 0.09 + vec2(0.1, 0.2)).b * 0.55;
            if (vColor.a < smoothstep(0.3, 0.8, spn) * 0.92 + 0.04) discard;
          }
          #endif
          #if defined(PATH_WEAR) && defined(USE_MAP)
          {
            // stone-dust path: v is centred on the path axis. Maintenance carts compact two wheel
            // tracks, shoes a band down the middle; there the loose stones are gone and the fines show
            diffuseColor.rgb = mix(vec3(dot(diffuseColor.rgb, vec3(0.3, 0.59, 0.11))), diffuseColor.rgb, 0.62);
            float lat = (vMapUv.y - 4.0) * ${TILE.path.toFixed(2)};
            float wob = (texture2D(uWear, vec2(vMapUv.x * 0.06, 0.31)).r - 0.5) * 0.6;
            float trk = exp(-pow((abs(lat + wob) - 0.78) / 0.26, 2.0));
            float ctr = exp(-pow((lat + wob * 0.5) / 0.5, 2.0));
            float brk = smoothstep(0.1, 0.4, texture2D(uWear, wp / 3.3 + vec2(0.2, 0.8)).r);
            vec3 fines = diffuseColor.rgb / max(sampledDiffuseColor.rgb, vec3(0.02)) * texture2D(map, vMapUv, 7.0).rgb;
            diffuseColor.rgb = mix(diffuseColor.rgb, fines * vec3(0.52, 0.5, 0.47), trk * brk);
            diffuseColor.rgb = mix(diffuseColor.rgb, fines * vec3(1.12, 1.1, 1.05), ctr * 0.5);
            // damp, darker hollows and scattered loose stones heaped between the tracks
            float holN = texture2D(uWear, wp / 2.1 + vec2(0.7, 0.4)).b + trk * 0.12;
            float hol = smoothstep(0.6, 0.72, holN);
            // dried puddles: a crust of pale silt with a darker damp rim, sunk a little
            diffuseColor.rgb = mix(diffuseColor.rgb, fines * vec3(0.92, 0.86, 0.76), hol * 0.85);
            diffuseColor.rgb *= 1.0 - 0.4 * (hol * (1.0 - hol) * 4.0);
            wfbRelief = -trk * brk * 0.022 - ctr * 0.004 - hol * 0.012;
          }
          #endif
          #ifdef AGGREGATE
          {
            // exposed aggregate chips at close range; their average lifts the tone further out
            float pxA = length(fwidth(wp));
            float nearA = 1.0 - smoothstep(0.004, 0.016, pxA);
            vec2 qa = wp / 0.012;
            vec2 ca = floor(qa);
            float ha = fract(sin(dot(ca, vec2(12.9898, 78.233))) * 43758.5453);
            float chip = step(0.8, ha) * (1.0 - smoothstep(0.22, 0.42, length(fract(qa) - 0.5 - (vec2(fract(ha * 7.1), fract(ha * 3.3)) - 0.5) * 0.3)));
            diffuseColor.rgb = mix(diffuseColor.rgb, diffuseColor.rgb * mix(1.5, 2.3, fract(ha * 17.0)) + 0.008, chip * nearA * 0.75);
            diffuseColor.rgb *= mix(1.07, 1.0, nearA);
            // mid-close grain (2-20 cm): keeps the foreground from going soft between chips and texels
            float gF = 1.0 - smoothstep(0.01, 0.05, pxA);
            float gr1 = texture2D(uWear, wp / 0.41 + vec2(0.17, 0.53)).r, gr2 = texture2D(uWear, wp / 1.3 + vec2(0.61, 0.07)).b;
            diffuseColor.rgb *= mix(1.0, mix(0.82, 1.14, gr1 * 0.6 + gr2 * 0.4), gF);
            // 0.3-3 m mottling (binder-rich dark vs ravelled light areas), mip-safe out to ~40 m
            float mot = texture2D(uWear, wp / 2.3 + vec2(0.29, 0.83)).b * 0.55 + texture2D(uWear, wp / 0.83 + vec2(0.71, 0.11)).r * 0.45;
            diffuseColor.rgb *= mix(0.66, 0.96, smoothstep(0.2, 0.8, mot));
            // coarse stone speckle (3-4 cm), resolvable to ~12 m, then its mean lift
            float fS = 1.0 - smoothstep(0.012, 0.035, pxA);
            vec2 qs = wp / 0.034;
            vec2 cs = floor(qs);
            float hsk = fract(sin(dot(cs, vec2(39.3468, 11.135))) * 43758.5453);
            float st = step(0.84, hsk) * (1.0 - smoothstep(0.18, 0.36, length(fract(qs) - 0.5 - (vec2(fract(hsk * 5.7), fract(hsk * 9.3)) - 0.5) * 0.3)));
            diffuseColor.rgb = mix(diffuseColor.rgb, diffuseColor.rgb * mix(1.35, 1.9, fract(hsk * 23.0)), st * fS * 0.6);
            diffuseColor.rgb *= mix(1.04, 1.0, fS);
          }
          #endif
          #ifdef PEBBLES
          {
            // sorted pebbles (2-5 cm) and darker compacted / lighter loose areas at 0.5-3 m
            float pxP = length(fwidth(wp));
            float mp = texture2D(uWear, wp / 2.9 + vec2(0.37, 0.12)).r * 0.6 + texture2D(uWear, wp / 0.7 + vec2(0.05, 0.6)).b * 0.4;
            diffuseColor.rgb *= mix(0.9, 1.08, smoothstep(0.2, 0.8, mp));
            float fP = 1.0 - smoothstep(0.016, 0.055, pxP);
            {
              // coarse stones (6-8 cm), resolvable to ~15 m
              float fC = 1.0 - smoothstep(0.03, 0.09, pxP);
              vec2 qc = wp / 0.075 + 0.53;
              vec2 cc = floor(qc);
              float hc = fract(sin(dot(cc, vec2(41.7, 89.3))) * 43758.5453);
              vec2 fc = fract(qc) - 0.5 - (vec2(fract(hc * 2.3), fract(hc * 6.1)) - 0.5) * 0.3;
              float pc = step(0.68, hc) * (1.0 - smoothstep(0.22, 0.38, length(fc * vec2(1.0, mix(0.75, 1.25, fract(hc * 9.0))))));
              float litc = clamp(0.55 - dot(normalize(fc + 1e-4), vec2(0.6, 0.6)) * 0.8, 0.0, 1.0);
              diffuseColor.rgb = mix(diffuseColor.rgb, diffuseColor.rgb * mix(0.7, 1.45, fract(hc * 17.0)) * mix(0.78, 1.15, litc), pc * fC * 0.85);
            }
            for (int l = 0; l < 2; l++) {
              vec2 qp = wp / mix(0.045, 0.028, float(l)) + float(l) * 0.37;
              vec2 cp = floor(qp);
              float hp = fract(sin(dot(cp, vec2(71.3, 19.1))) * 43758.5453);
              vec2 fq = fract(qp) - 0.5 - (vec2(fract(hp * 3.3), fract(hp * 7.9)) - 0.5) * 0.35;
              float pb = step(0.55, hp) * (1.0 - smoothstep(0.24, 0.4, length(fq * vec2(1.0, mix(0.7, 1.3, fract(hp * 11.0))))));
              float lit = clamp(0.5 - dot(normalize(fq + 1e-4), vec2(0.6, 0.6)) * 0.8, 0.0, 1.0);
              vec3 pc = diffuseColor.rgb * mix(0.62, 1.42, fract(hp * 17.0)) * mix(0.8, 1.15, lit);
              diffuseColor.rgb = mix(diffuseColor.rgb, pc, pb * fP * 0.8);
            }
          }
          #endif
          #ifdef LITTER
          {
            float px = length(fwidth(wp));
            float lnear = 1.0 - smoothstep(0.014, 0.05, px);
            // fallen leaves: wind drifts plus a thin everywhere scatter
            float drift = smoothstep(0.6, 0.84, texture2D(uWear, wp / 8.0 + vec2(0.61, 0.17)).b * 0.75 + texture2D(uWear, wp / 2.7 + vec2(0.3, 0.8)).r * 0.45);
            float under = texture2D(uCanopy, clamp((wp - uCanopyB.xy) / uCanopyB.zw, 0.0, 1.0)).r;
            float dens = min(0.95, (${litter ? litter[0].toFixed(3) : '0.0'} + ${litter ? litter[1].toFixed(3) : '0.0'} * drift) * mix(0.3, 2.4, under) + under * 0.08);
            #ifdef USE_LANE
              // outside the travel lanes (parking lane / last metre before the curb) leaves pile up under trees
              float curbZ = vLane.y > 0.5 ? smoothstep(-0.5, 0.3, vLane.x - vLane.z) : 0.0;
              // traffic sweeps the travel lanes and the junction boxes clean: a lone red leaf out there
              // reads as a drip of blood, not as autumn
              dens = min(0.95, (dens + under * 0.6 + 0.02) * curbZ);
            #endif
            vec3 acc = diffuseColor.rgb;
            float lm = 0.0;
            // leaves gather in clumps (0.5-1 m) rather than an even sprinkle
            // (most of the surface nearly clean, the rest in overlapping piles a hand to a metre across)
            float clump = mix(${litter && litter[3] !== undefined ? litter[3].toFixed(3) : '0.05'}, 2.8, smoothstep(0.5, 0.74, texture2D(uWear, wp / 1.7 + vec2(0.5, 0.25)).b * 0.55 + texture2D(uWear, wp / 0.53 + vec2(0.2, 0.9)).r * 0.45));
            if (lnear > 0.0) {
              for (int l = 0; l < 3; l++) {
                float big = l == 2 ? 1.0 : 0.0;
                vec2 q = wp / mix(0.21, 0.29, big) + float(l) * vec2(0.37, 0.71);
                vec2 cid = floor(q);
                vec2 f = fract(q) - 0.5;
                float h = fract(sin(dot(cid, vec2(127.1, 311.7))) * 43758.5453);
                if (h < mix(dens, dens * drift * 1.1, big) * clump) {
                  float h2 = fract(h * 91.7), h3 = fract(h * 47.3), h4 = fract(h * 13.1);
                  float a = h2 * 6.2832;
                  vec2 r = mat2(cos(a), -sin(a), sin(a), cos(a)) * (f - (vec2(h3, h4) - 0.5) * 0.36);
                  float sz = mix(mix(0.11, 0.4, h4 * h4), mix(0.28, 0.48, h4), big);
                  vec2 rn = r / sz;
                  float lobed = step(0.45, h3);
                  float lobe = mix(1.0, 0.72 + 0.28 * abs(cos(2.5 * atan(rn.y, rn.x + 1e-5))), lobed);
                  float e = length(vec2(rn.x, rn.y / mix(0.56 * (1.05 - 0.45 * abs(rn.x)), 0.86, lobed))) / lobe;
                  float aa = fwidth(e) + 0.03;
                  float m = 1.0 - smoothstep(1.0 - aa, 1.0, e);
                  // stem
                  m = max(m, (1.0 - smoothstep(0.02, 0.05, abs(rn.y))) * step(-1.35, rn.x) * step(rn.x, -0.55) * 0.85);
                  // curled edge casts a soft shadow just outside the leaf
                  acc *= 1.0 - 0.28 * (1.0 - smoothstep(1.0, 1.35, e)) * (1.0 - m);
                  vec3 lc = h2 < 0.05 ? vec3(0.42, 0.1, 0.04) : h2 < 0.36 ? vec3(0.56, 0.3, 0.06) : h2 < 0.64 ? vec3(0.28, 0.16, 0.07) : h2 < 0.88 ? vec3(0.6, 0.45, 0.1) : vec3(0.44, 0.35, 0.19);
                  // no two leaves the same: hue, ripeness and dryness jitter, and older leaves gone grey-brown
                  lc *= mix(0.68, 1.08, fract(h3 * 3.7)) * vec3(mix(0.9, 1.1, fract(h * 7.7)), mix(0.84, 1.1, fract(h * 5.3)), mix(0.75, 1.2, fract(h * 3.1)));
                  lc = mix(lc, vec3(dot(lc, vec3(0.33))) * vec3(1.05, 0.95, 0.82), step(0.82, fract(h4 * 9.1)) * 0.6);
                  // curled half in its own shade, darker rim
                  lc *= mix(0.7, 1.0, smoothstep(-0.5, 0.5, rn.y)) * mix(1.0, 0.8, smoothstep(0.7, 1.0, e));
                  lc *= 1.0 - 0.3 * (1.0 - smoothstep(0.0, 0.05, abs(r.y))) * step(abs(r.x), sz * 0.9);
                  acc = mix(acc, lc, m);
                  lm = max(lm, m);
                }
              }
            }
            diffuseColor.rgb = mix(diffuseColor.rgb, acc, lnear);
            // beyond resolving range: the drift's average tint instead of shimmering specks
            diffuseColor.rgb = mix(diffuseColor.rgb, diffuseColor.rgb * 0.7 + vec3(0.07, 0.03, 0.008), min(dens * 0.32, 0.3) * (1.0 - lnear));
            wfbLeaf = lm * lnear;
            #if ${litter && litter[2] > 0 ? 1 : 0}
            {
              // flattened chewing gum: black fresh discs and pale old ones
              vec2 qg = wp / 0.29 + vec2(0.13, 0.57);
              vec2 cg = floor(qg);
              float hg = fract(sin(dot(cg, vec2(269.5, 183.3))) * 43758.5453);
              if (hg < ${litter ? litter[2].toFixed(3) : '0.0'}) {
                float rg = mix(0.035, 0.09, fract(hg * 31.7));
                float dg = length(fract(qg) - 0.5 - (vec2(fract(hg * 7.3), fract(hg * 5.1)) - 0.5) * 0.6) / rg;
                float mg = (1.0 - smoothstep(0.75, 1.0, dg)) * (1.0 - smoothstep(0.006, 0.02, px)) * (1.0 - wfbLeaf);
                vec3 gc = fract(hg * 53.1) < 0.65 ? vec3(0.03, 0.03, 0.032) : diffuseColor.rgb * 1.25 + 0.02;
                diffuseColor.rgb = mix(diffuseColor.rgb, gc, mg * 0.8);
              }
            }
            #endif
          }
          #endif
          float wet = uWet;
          wfbPuddle = wet * smoothstep(0.58, 0.72, w1.b * 0.7 + w2.b * 0.45) * ${puddles.toFixed(2)};
          diffuseColor.rgb *= mix(1.0, 0.58, wet);
          diffuseColor.rgb = mix(diffuseColor.rgb, diffuseColor.rgb * 0.7, wfbPuddle);
        }`,
      )
      .replace(
        '#include <roughnessmap_fragment>',
        `${dual ? THREE.ShaderChunk.roughnessmap_fragment.replace('vec4 texelRoughness = texture2D( roughnessMap, vRoughnessMapUv );', 'vec4 texelRoughness = mix( texture2D( roughnessMap, vRoughnessMapUv ), texture2D( roughnessMap, mat2(0.8, -0.6, 0.6, 0.8) * vRoughnessMapUv * 0.37 + 0.31 ), 0.5 );') : '#include <roughnessmap_fragment>'}
        #ifdef DUAL_SAMPLE
          roughnessFactor *= mix(0.86, 1.12, smoothstep(0.2, 0.8, texture2D(uWear, vWPos.xz / 53.0 + vec2(0.21, 0.63)).b));
        #endif
        #ifdef GRASS
          // turf scatters light: no dusty-concrete sheen when looking toward the sun
          roughnessFactor = max(roughnessFactor, 0.93);
        #endif
        #ifdef USE_LANE
          // dry asphalt is matte: below this the low sun off the sky reads as a wet film
          roughnessFactor = max(roughnessFactor, 0.9);
        #endif
        roughnessFactor = mix(roughnessFactor, roughnessFactor * 0.45, uWet);
        roughnessFactor = mix(roughnessFactor, 0.04, wfbPuddle);
        roughnessFactor = mix(roughnessFactor, 0.78, wfbLeaf);
        roughnessFactor = mix(roughnessFactor, 0.52, wfbSeal * 0.45);
        #ifdef USE_LANE
          if (vLane.y > 0.5 && vLane.x > 0.0 && vLane.x < vLane.z) {
            float f2 = abs(fract(vLane.x / vLane.y) - 0.5) * vLane.y;
            roughnessFactor *= 1.0 - 0.05 * exp(-pow((f2 - 0.9) / 0.32, 2.0));
          }
        #endif`,
      )
      .replace(
        '#include <normal_fragment_maps>',
        `${THREE.ShaderChunk.normal_fragment_maps
          .replace('vec3 mapN = texture2D( normalMap, vNormalMapUv ).xyz * 2.0 - 1.0;', nLine)
          .replace(
            'mapN.xy *= normalScale;',
            `mapN.xy *= normalScale;
            mapN.xy += wfbTilt;
            #ifdef DETAIL_N
            {
              float dnear = 1.0 - smoothstep(0.01, 0.06, length(fwidth(vWPos.xz)));
              mapN.xy += (texture2D(uDetailN, vWPos.xz / 0.45).xy * 2.0 - 1.0) * 0.35 * dnear;
            }
            #endif`,
          )}
        {
          // sealant / crack relief fades out with distance (derivatives get noisy past ~40 m)
          float rnear = 1.0 - smoothstep(0.02, 0.09, length(fwidth(vWPos.xz)));
          if (rnear > 0.0) normal = normalize(mix(normal, wfbBump(-vViewPosition, normal, wfbRelief * 3.0), rnear));
        }
        #ifdef GRASS
          normal = wfbBump(-vViewPosition, normal, wfbUnd);
        #endif
        normal = normalize(mix(normal, nonPerturbedNormal, wfbPuddle));`,
      );
  };
}

// ---------------------------------------------------------------------------------------------

export function createMaterials(ctx) {
  const blank = new THREE.DataTexture(new Uint8Array([0, 0, 0, 255]), 1, 1);
  blank.needsUpdate = true;
  const canopy = { map: { value: blank }, bounds: { value: new THREE.Vector4(0, 0, 1, 1) } };
  canopyU = canopy;
  const q = ctx.quality.settings;
  const maxA = ctx.engine.renderer.capabilities.getMaxAnisotropy?.() || 8;
  const aniso = Math.max(1, Math.min(q.anisotropy || 4, maxA));
  const anisoHi = (q.anisotropy || 4) >= 8 ? maxA : aniso; // walkable unit paving: full anisotropy
  const wetUniform = { value: 0 };

  const pbr = (id) => {
    const set = loadPBR(id);
    for (const k of ['map', 'normalMap', 'aoMap', 'roughnessMap', 'metalnessMap']) if (set[k]) set[k].anisotropy = aniso;
    return set;
  };
  const asphaltSet = pbr('asphalt_04');
  const brickSet = pbr('short_bricks_floor');
  const concreteSet = pbr('granite_tile_04');
  const cobbleSet = pbr('cobblestone_pavement');
  const grassSet = pbr('leafy_grass');

  const wear = makeWearTexture(aniso);
  const crack = makeCrackTexture(aniso);
  const granite = makeGraniteTexture(aniso);
  const ashlar = makeGraniteTexture(aniso, { base: [138, 134, 128], blocks: true });
  const decalSet = makeDecalAtlas(aniso);
  const decalAtlas = decalSet.map;
  const trailTex = makeTrailTexture(aniso);
  const pavers = makePaverTextures(anisoHi);
  const soldierTex = makeSoldierTextures(anisoHi);
  const slabTex = makeSlabTextures(anisoHi);
  const tactileTex = makeTactileTexture(anisoHi);
  const basket = makeBasketTextures(anisoHi);
  const curbGranite = makeGraniteTexture(anisoHi, { base: [158, 156, 152], joints: true });
  const bleedTex = makeBleedTexture(aniso);

  const std = (set, extra = {}) =>
    new THREE.MeshStandardMaterial({
      map: set.map,
      normalMap: set.normalMap,
      aoMap: set.aoMap,
      roughnessMap: set.roughnessMap,
      metalness: 0,
      roughness: 1,
      ...extra,
    });

  const asphalt = std(asphaltSet, { color: new THREE.Color(0.78, 0.78, 0.8), normalScale: new THREE.Vector2(0.9, 0.9) });
  injectGround(asphalt, { wear, crack, lane: true, wetUniform, macroTint: [0.78, 1.12], midVar: 0.13, dual: true, aggregate: true, litter: [0.0, 0.05, 0], detail: asphaltSet.normalMap, nearAlbedo: true });
  // pea gravel over stone dust (CC0 photo set, full anisotropy: it is walked on and seen close)
  const gravelSet = loadPBR('gravel_floor');
  for (const k of ['map', 'normalMap', 'aoMap', 'roughnessMap']) if (gravelSet[k]) gravelSet[k].anisotropy = anisoHi;
  const path = std(gravelSet, { color: new THREE.Color(0.95, 0.93, 0.9), normalScale: new THREE.Vector2(1.25, 1.25), metalnessMap: null });
  injectGround(path, { wear, crack, wetUniform, macroTint: [0.82, 1.1], crackAmt: 0, patchAmt: 0, puddles: 0.9, midVar: 0.12, bias: -0.2, shuffle: 'dust', litter: [0.015, 0.3, 0], pathWear: true });
  // the same stone dust spilled over the edging onto the lawn, discarded pebble by pebble
  const pathSpill = std(gravelSet, { color: new THREE.Color(0.95, 0.93, 0.9), normalScale: new THREE.Vector2(1.25, 1.25), metalnessMap: null });
  pathSpill.vertexColors = true;
  injectGround(pathSpill, { wear, crack, wetUniform, macroTint: [0.82, 1.1], crackAmt: 0, patchAmt: 0, puddles: 0, midVar: 0.12, bias: -0.2, shuffle: 'dust', spill: true });
  // tram track bed: dark crushed stone between the reservation curbs, dusty with brake grit. Seen along
  // the bed at grazing angles: soft normals and a slightly blurred lookup, or its highlights shimmer
  const ballast = std(gravelSet, { color: new THREE.Color(0.56, 0.58, 0.63), normalScale: new THREE.Vector2(0.75, 0.75), metalnessMap: null });
  injectGround(ballast, { wear, crack, wetUniform, macroTint: [0.68, 1.12], crackAmt: 0, patchAmt: 0, puddles: 0.3, midVar: 0.16, bias: 0.2, shuffle: 'dust' });
  const parking = std(asphaltSet, { color: new THREE.Color(0.7, 0.7, 0.72) });
  injectGround(parking, { wear, crack, wetUniform, macroTint: [0.75, 1.12], patchAmt: 1.4, dual: true, aggregate: true, litter: [0.01, 0.12, 0.02] });
  const brick = new THREE.MeshStandardMaterial({ map: pavers.map, normalMap: pavers.normal, normalScale: new THREE.Vector2(1, 1), roughness: 0.84, metalness: 0, color: new THREE.Color(1.02, 0.99, 0.98) });
  injectGround(brick, { wear, crack, wetUniform, macroTint: [0.86, 1.1], crackAmt: 0, patchAmt: 0, puddles: 0.6, midVar: 0.12, brick: true, bias: -0.25, detail: asphaltSet.normalMap, shuffle: true, litter: [0.05, 0.55, 0.04] });
  const plaza = new THREE.MeshStandardMaterial({ map: basket.map, normalMap: basket.normal, roughness: 0.84, metalness: 0, color: new THREE.Color(1.02, 0.98, 0.96) });
  injectGround(plaza, { wear, crack, wetUniform, macroTint: [0.85, 1.1], crackAmt: 0, patchAmt: 0, puddles: 0.6, midVar: 0.12, brick: true, bias: -0.25, detail: asphaltSet.normalMap, shuffle: 'basket', litter: [0.04, 0.4, 0.05] });
  const concrete = new THREE.MeshStandardMaterial({ map: slabTex.map, normalMap: slabTex.normal, normalScale: new THREE.Vector2(0.9, 0.9), roughness: 0.9, metalness: 0, color: new THREE.Color(0.98, 0.97, 0.95) });
  injectGround(concrete, { wear, crack, wetUniform, macroTint: [0.82, 1.1], crackAmt: 0.35, patchAmt: 0, puddles: 0.5, slabs: true, bias: -0.25, detail: asphaltSet.normalMap, litter: [0.06, 0.6, 0.06] });
  const yard = new THREE.MeshStandardMaterial({ map: slabTex.map, normalMap: slabTex.normal, normalScale: new THREE.Vector2(0.9, 0.9), roughness: 0.9, metalness: 0, color: new THREE.Color(0.92, 0.91, 0.89) });
  injectGround(yard, { wear, crack, wetUniform, macroTint: [0.76, 1.08], crackAmt: 0.4, patchAmt: 0, puddles: 0.5, slabs: true, bias: -0.25, detail: asphaltSet.normalMap, litter: [0.04, 0.4, 0.025] });
  const cobble = std(cobbleSet, { color: new THREE.Color(1.12, 1.07, 1.02), normalScale: new THREE.Vector2(1.7, 1.7) });
  injectGround(cobble, { wear, crack, wetUniform, macroTint: [0.8, 1.12], crackAmt: 0, patchAmt: 0, puddles: 0.8, litter: [0.03, 0.4, 0.02] });
  const grass = std(grassSet, { color: new THREE.Color(0.74, 0.96, 0.58), normalScale: new THREE.Vector2(1, 1) });
  injectGround(grass, { wear, crack, wetUniform, grass: true, macroTint: [0.82, 1.12], puddles: 0.3, blend2: true, dual: true, litter: [0.004, 0.2, 0], nearAlbedo: 0.31 });
  const terrain = std(grassSet, { color: new THREE.Color(0.7, 0.78, 0.62) });
  injectGround(terrain, { wear, crack, wetUniform, grass: true, macroTint: [0.7, 1.15], puddles: 0, blend2: true, dual: true });
  const curb = new THREE.MeshStandardMaterial({ map: curbGranite, roughness: 0.72, metalness: 0, color: new THREE.Color(1.0, 0.99, 0.97), vertexColors: true });
  curb.customProgramCacheKey = () => 'wfb-curb';
  curb.onBeforeCompile = (sh) => {
    sh.uniforms.uWear = { value: wear };
    sh.fragmentShader = sh.fragmentShader
      .replace('#include <common>', '#include <common>\nuniform sampler2D uWear;\nfloat wfbStone = 0.0;\nfloat wfbGroove = 0.0;')
      .replace(
        '#include <map_fragment>',
        `#ifdef USE_MAP
      {
        // one stone per repeat along u: mirror at random (joints sit at both ends), a different patch
        // of speckle on the top of every stone, and its own tone
        float sid = floor(vMapUv.x);
        float hs = fract(sin(sid * 12.9898 + 4.13) * 43758.5453);
        wfbStone = hs;
        vec2 cuv = vec2(hs > 0.5 ? sid + 1.0 - fract(vMapUv.x) : vMapUv.x, vMapUv.y);
        if (vMapUv.y < 0.45) cuv.y += fract(hs * 5.9) * 0.22;
        diffuseColor *= textureGrad(map, cuv, dFdx(vMapUv), dFdy(vMapUv));
        diffuseColor.rgb *= mix(0.8, 1.06, fract(hs * 7.31)) * mix(vec3(1.04, 1.0, 0.94), vec3(0.94, 0.98, 1.04), fract(hs * 3.71));
        // the joint between stones: an open gap (5-15 mm, its own width at every joint) between two
        // chamfered, chipped arrises, so the run breaks into separate stones even from a car
        float fu = fract(vMapUv.x);
        float jside = fu < 0.5 ? -1.0 : 1.0;
        float jid = floor(vMapUv.x + 0.5);
        float jh = fract(sin(jid * 41.17 + 2.3) * 24634.6345);
        float jx = min(fu, 1.0 - fu) * ${TILE.curb.toFixed(2)};
        float fwJ = fwidth(vMapUv.x) * ${TILE.curb.toFixed(2)};
        float gap = mix(0.003, 0.008, jh);
        float cham = mix(0.016, 0.03, fract(jh * 7.1));
        diffuseColor.rgb *= mix(0.12, 1.0, smoothstep(gap, gap + 0.002 + fwJ, jx));
        diffuseColor.rgb *= mix(0.7, 1.0, smoothstep(gap, gap + cham + fwJ, jx));
        wfbGroove = jside * (1.0 - smoothstep(gap, gap + cham + fwJ * 0.5, jx)) * step(gap * 0.7, jx);
        // spalls and chips along the arris and the joints (fresh, paler granite), rubber scuffs low on the face
        float chipN = texture2D(uWear, vec2(vMapUv.x * 0.83, vMapUv.y * 3.1) + vec2(0.37, 0.11)).b * 0.6 + texture2D(uWear, vec2(vMapUv.x * 2.9, vMapUv.y * 7.3) + 0.4).r * 0.5;
        float nearC = 1.0 - smoothstep(0.006, 0.02, fwJ);
        float chip = smoothstep(0.78, 0.86, chipN + (1.0 - smoothstep(0.0, 0.08, jx)) * 0.25);
        diffuseColor.rgb = mix(diffuseColor.rgb, diffuseColor.rgb * 1.22 + 0.04, chip * 0.6 * nearC);
        float face = step(0.5, vMapUv.y);
        float scuff = smoothstep(0.62, 0.8, texture2D(uWear, vec2(vMapUv.x * 0.31, vMapUv.y * 0.2) + vec2(0.71, 0.05)).r * 0.7 + texture2D(uWear, vec2(vMapUv.x * 3.7, 0.33)).b * 0.4);
        diffuseColor.rgb *= 1.0 - face * scuff * 0.5;
      }
      #endif`,
      )
      .replace(
        '#include <normal_fragment_maps>',
        `#include <normal_fragment_maps>
      {
        // each stone was set by hand: a slight tilt and roll of its own, so the run never reads as one extrusion
        vec3 tw = vec3(fract(wfbStone * 5.13) - 0.5, 0.0, fract(wfbStone * 9.71) - 0.5) * 0.12;
        normal = normalize(normal + (viewMatrix * vec4(tw, 0.0)).xyz);
        // chamfered arris either side of a joint: the faces slope down into the gap
        vec3 cpx = dFdx(-vViewPosition), cpy = dFdy(-vViewPosition);
        vec2 cdx = dFdx(vMapUv), cdy = dFdy(vMapUv);
        float cdet = cdx.x * cdy.y - cdy.x * cdx.y;
        vec3 tu = (cpx * cdy.y - cpy * cdx.y) * sign(cdet);
        tu = tu - normal * dot(tu, normal);
        if (dot(tu, tu) > 1e-12) normal = normalize(normal + normalize(tu) * wfbGroove * 0.9);
      }`,
      );
  };
  // gutter pan: warm poured concrete in 1.5 m bays, a mid tone between the asphalt and the granite
  // (darker and grimier than the walk slabs, so the pan reads as its own surface a step below the curb)
  const gutter = new THREE.MeshStandardMaterial({ map: slabTex.map, normalMap: slabTex.normal, normalScale: new THREE.Vector2(0.8, 0.8), roughness: 0.88, metalness: 0, color: new THREE.Color(0.97, 0.94, 0.89), vertexColors: true });
  injectGround(gutter, { wear, crack, wetUniform, macroTint: [0.68, 1.05], crackAmt: 0.3, patchAmt: 0, puddles: 1.0, midVar: 0.08, slabs: true, bias: -0.5, litter: [0.38, 0.62, 0.01, 0.45] });
  const wall = new THREE.MeshStandardMaterial({ map: ashlar, roughness: 0.9, metalness: 0, vertexColors: true });
  // campus walls (Harvard Yard, HBS): the clay paver units laid up as a running-bond brick wall
  const campusWall = new THREE.MeshStandardMaterial({ map: pavers.map, normalMap: pavers.normal, normalScale: new THREE.Vector2(0.9, 0.9), roughness: 0.86, metalness: 0, color: new THREE.Color(0.86, 0.79, 0.77) });
  const bridgeConcrete = new THREE.MeshStandardMaterial({ map: granite, color: new THREE.Color(0.9, 0.88, 0.84), roughness: 0.92 });
  const steel = new THREE.MeshStandardMaterial({ color: new THREE.Color(0.16, 0.2, 0.19), roughness: 0.55, metalness: 0.6 });
  const barrier = new THREE.MeshStandardMaterial({ map: granite, color: new THREE.Color(0.95, 0.94, 0.9), roughness: 0.85 });
  // pushed back in depth past the ground base (offset 2 / 8): the bed quads reach under the banks, and from
  // high up a shallow pond bed would otherwise win the depth test against the lawn above it
  const riverbed = new THREE.MeshStandardMaterial({ color: new THREE.Color(0.11, 0.13, 0.1), roughness: 1, polygonOffset: true, polygonOffsetFactor: 4, polygonOffsetUnits: 24 });
  const woodTex = makeWoodTexture(aniso);
  // soldier-course brick borders, tactile warning pads, soil / worn-turf bleed along path edges
  const soldier = new THREE.MeshStandardMaterial({ map: soldierTex.map, normalMap: soldierTex.normal, roughness: 0.84, metalness: 0, polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -6 });
  injectGround(soldier, { wear, crack, wetUniform, macroTint: [0.88, 1.08], crackAmt: 0, patchAmt: 0, puddles: 0.6, midVar: 0.1, brick: true, bias: -0.25 });
  const tactile = new THREE.MeshStandardMaterial({ map: tactileTex, roughness: 0.62, metalness: 0, polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -6 });
  const bleed = new THREE.MeshStandardMaterial({ color: new THREE.Color(0.075, 0.06, 0.035), alphaMap: bleedTex, vertexColors: true, transparent: true, depthWrite: false, roughness: 1, metalness: 0, polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -6 });
  const wood = new THREE.MeshStandardMaterial({ map: woodTex, roughness: 0.85, metalness: 0 });
  // harbor fender piles and wales: weathered timber, per-vertex tint
  const timber = new THREE.MeshStandardMaterial({ map: woodTex, roughness: 0.92, metalness: 0, vertexColors: true });

  // painted markings: analytic anti-aliased rectangles (no shimmer at any distance)
  const marks = new THREE.MeshStandardMaterial({
    vertexColors: true,
    roughness: 0.55,
    metalness: 0,
    transparent: true,
    depthWrite: false,
    polygonOffset: true,
    polygonOffsetFactor: -2,
    polygonOffsetUnits: -6,
  });
  marks.customProgramCacheKey = () => 'wfb-marks';
  marks.onBeforeCompile = (sh) => {
    sh.uniforms.uCrack = { value: crack };
    sh.uniforms.uWear = { value: wear };
    sh.uniforms.uWet = wetUniform;
    sh.vertexShader = sh.vertexShader
      .replace('#include <common>', '#include <common>\nattribute vec4 aMark;\nvarying vec4 vMark;\nvarying vec3 vWPos;')
      .replace('#include <project_vertex>', '#include <project_vertex>\nvMark = aMark;\nvWPos = (modelMatrix * vec4(transformed, 1.0)).xyz;');
    sh.fragmentShader = sh.fragmentShader
      .replace(
        '#include <common>',
        `#include <common>
        varying vec4 vMark;
        varying vec3 vWPos;
        uniform sampler2D uCrack;
        uniform sampler2D uWear;
        uniform float uWet;
        float wfbCov(float u, float hw) {
          float fw = max(fwidth(u), 1e-4);
          return clamp(min(u + fw * 0.5, hw) - max(u - fw * 0.5, -hw), 0.0, fw) / fw;
        }`,
      )
      .replace(
        '#include <color_fragment>',
        `#include <color_fragment>
        {
          float cov = wfbCov(vMark.x, vMark.y) * wfbCov(vMark.z, vMark.w);
          cov = pow(cov, 0.75);
          vec2 wp = vWPos.xz;
          float fp = length(fwidth(wp));
          float near = 1.0 - smoothstep(0.03, 0.12, fp);
          float n1 = texture2D(uWear, wp / 4.3).r;
          float n2 = texture2D(uWear, wp / 0.9 + 0.3).b;
          float chipRaw = smoothstep(0.08, 0.34, n1 * 0.7 + n2 * 0.5 - (1.0 - vColor.a) * 0.5);
          // coarse wear (metre scale, mip-safe) survives at distance: tyre-worn, uneven paint
          float coarse = mix(0.56, 1.0, smoothstep(0.2, 0.62, n1 - (1.0 - vColor.a) * 0.6 + (texture2D(uWear, wp / 11.0 + 0.6).b - 0.5) * 0.3));
          float chip = mix(coarse * 0.92, chipRaw * mix(0.8, 1.0, coarse), near);
          float ck = texture2D(uCrack, wp / 23.0).r;
          diffuseColor.a = cov * chip * (1.0 - ck * 0.7 * near);
          diffuseColor.rgb = vColor.rgb * mix(0.86, 1.0, n1) * mix(1.0, mix(0.84, 1.0, n2), near);
          diffuseColor.rgb *= mix(0.8, 1.0, smoothstep(0.25, 0.7, texture2D(uWear, wp / 2.7 + 0.4).b * 0.6 + n1 * 0.5));
          // tyre grime: brown-grey smears and streaks where wheels roll over the paint
          float tg = smoothstep(0.35, 0.75, (texture2D(uWear, wp / 1.6 + vec2(0.21, 0.66)).b - 0.25) * 0.6 + texture2D(uWear, vec2(wp.x * 0.9, wp.y * 0.25) + 0.13).r * 0.5);
          diffuseColor.rgb = mix(diffuseColor.rgb, diffuseColor.rgb * vec3(0.62, 0.6, 0.56), tg * 0.5);
        }`,
      )
      .replace('#include <roughnessmap_fragment>', '#include <roughnessmap_fragment>\nroughnessFactor = mix(roughnessFactor, 0.12, uWet);');
  };

  const decal = new THREE.MeshStandardMaterial({
    map: decalAtlas,
    normalMap: decalSet.normal,
    normalScale: new THREE.Vector2(1.3, 1.3),
    vertexColors: true,
    roughness: 0.75,
    metalness: 0.05,
    transparent: true,
    depthWrite: false,
    polygonOffset: true,
    polygonOffsetFactor: -3,
    polygonOffsetUnits: -8,
  });
  decal.customProgramCacheKey = () => 'wfb-decal';
  decal.onBeforeCompile = (sh) => {
    sh.uniforms.uWear = { value: wear };
    sh.vertexShader = sh.vertexShader
      .replace('#include <common>', '#include <common>\nvarying vec3 vWPos;')
      .replace('#include <project_vertex>', '#include <project_vertex>\nvWPos = (modelMatrix * vec4(transformed, 1.0)).xyz;');
    sh.fragmentShader = sh.fragmentShader.replace('#include <common>', '#include <common>\nvarying vec3 vWPos;\nuniform sampler2D uWear;').replace(
      '#include <map_fragment>',
      `#ifdef USE_MAP
      vec4 sampledDiffuseColor = texture2D( map, vMapUv );
      {
        // open slots of storm-drain and tree grates: march the view ray into a box below the surface
        // (interior mapping in cell space), so the well and the mulch bed sit below the bars with parallax
        vec2 cuv = vMapUv * 4.0;
        vec2 cid = floor(cuv);
        vec2 lc = cuv - cid;
        vec3 dpx = dFdx(-vViewPosition), dpy = dFdy(-vViewPosition);
        vec2 dux = dFdx(cuv), duy = dFdy(cuv);
        float isDrain = step(length(cid - vec2(1.0, 3.0)), 0.5);
        float isGrate = step(length(cid - vec2(2.0, 0.0)), 0.5);
        vec2 h0 = isDrain > 0.5 ? vec2(34.0, 26.0) / 256.0 : vec2(6.0) / 256.0;
        vec2 h1 = isDrain > 0.5 ? vec2(222.0, 230.0) / 256.0 : vec2(250.0) / 256.0;
        h0.y = 1.0 - h0.y;
        h1.y = 1.0 - h1.y;
        vec2 lo = min(h0, h1), hi = max(h0, h1);
        if (isDrain + isGrate > 0.5 && all(greaterThan(lc, lo)) && all(lessThan(lc, hi))) {
          float det = dux.x * duy.y - dux.y * duy.x;
          vec3 dpdu = (dpx * duy.y - dpy * dux.y) / det;
          vec3 dpdv = (dpy * dux.x - dpx * duy.x) / det;
          vec3 V = normalize(vViewPosition);
          vec3 Ng = normalize(cross(dpdu, dpdv));
          if (dot(Ng, V) < 0.0) Ng = -Ng;
          float nv = max(dot(V, Ng), 0.1);
          vec3 td = Ng - V / nv;
          vec2 dir = vec2(dot(td, dpdu) / dot(dpdu, dpdu), dot(td, dpdv) / dot(dpdv, dpdv));
          float D = isDrain > 0.5 ? 0.42 : 0.11;
          vec2 sd = vec2(dir.x >= 0.0 ? 1.0 : -1.0, dir.y >= 0.0 ? 1.0 : -1.0);
          vec2 tW = (mix(lo, hi, step(0.0, sd)) - lc) / (sd * max(abs(dir), vec2(1e-4)));
          float tw = min(tW.x, tW.y);
          // the grate sits in a seat below the frame top, its bars have depth: look for the bar top
          // at the seat, then for a bar side further down the ray, before falling into the well
          float Dg = isDrain > 0.5 ? 0.03 : 0.012, Db = isDrain > 0.5 ? 0.05 : 0.035;
          vec2 g0 = lc + dir * Dg, g1 = lc + dir * (Dg + Db);
          vec4 bt = textureGrad(map, (cid + clamp(g0, lo, hi)) * 0.25, dux * 0.25, duy * 0.25);
          vec4 bs = textureGrad(map, (cid + clamp(g1, lo, hi)) * 0.25, dux * 0.25, duy * 0.25);
          vec3 inner;
          float barA = 0.0;
          vec3 barC = vec3(0.0);
          if (tw < Dg) {
            // the seat's inner wall (cast iron), in shadow
            barA = 1.0;
            barC = vec3(0.045, 0.042, 0.04);
          } else if (bt.a > 0.55) {
            barA = smoothstep(0.55, 0.85, bt.a);
            barC = bt.rgb * 0.82;
          } else if (bs.a > 0.55 && tw >= Dg + Db * 0.5) {
            barA = smoothstep(0.55, 0.85, bs.a);
            barC = bs.rgb * 0.3;
          }
          if (tw >= D) {
            vec2 fl = clamp(lc + dir * D, lo, hi);
            if (isDrain > 0.5) {
              // standing water and leaf mush at the bottom of the basin
              vec4 lv = textureGrad(map, (vec2(3.0, 0.0) + fract(fl * 1.7)) * 0.25, dux * 0.425, duy * 0.425);
              inner = mix(vec3(0.004), lv.rgb * 0.1, lv.a * 0.7);
            } else {
              vec4 mu = textureGrad(map, (vec2(0.0, 1.0) + 0.1 + fl * 0.8) * 0.25, dux * 0.2, duy * 0.2);
              inner = mu.rgb * 0.8;
            }
          } else {
            // the box wall: brick or soil, darker with depth
            float dd = tw / D;
            inner = (isDrain > 0.5 ? vec3(0.05, 0.046, 0.042) : vec3(0.15, 0.11, 0.075)) * mix(1.0, isDrain > 0.5 ? 0.08 : 0.5, sqrt(dd));
          }
          sampledDiffuseColor = vec4(mix(inner, barC, barA), 1.0);
        }
        // painted arrows: tyre-worn and chipped like the line paint, grimed where wheels roll over them
        float isArrow = step(length(cid - vec2(3.0, 3.0)), 0.5) + step(length(cid - vec2(2.0, 2.0)), 0.5) + step(length(cid - vec2(3.0, 2.0)), 0.5);
        if (isArrow > 0.5) {
          vec2 wq = vWPos.xz;
          float n1 = texture2D(uWear, wq / 3.1 + vec2(0.4, 0.2)).r, n2 = texture2D(uWear, wq / 0.7 + 0.3).b;
          float nearW = 1.0 - smoothstep(0.03, 0.12, length(fwidth(wq)));
          float keep = mix(mix(0.68, 1.0, smoothstep(0.25, 0.65, n1)), mix(0.35, 1.0, smoothstep(0.16, 0.4, n1 * 0.7 + n2 * 0.5)), nearW);
          sampledDiffuseColor.a = mix(sampledDiffuseColor.a, smoothstep(0.35, 0.65, sampledDiffuseColor.a + (n2 - 0.5) * 0.3), nearW) * keep;
          float tg = smoothstep(0.5, 0.9, texture2D(uWear, wq / 1.6 + vec2(0.21, 0.66)).b * 0.6 + n2 * 0.5);
          sampledDiffuseColor.rgb *= mix(vec3(1.0), vec3(0.62, 0.6, 0.56), tg * 0.45) * mix(0.84, 0.98, n1);
        }
      }
      diffuseColor *= sampledDiffuseColor;
      #endif`,
    );
  };
  const trail = new THREE.MeshStandardMaterial({
    map: trailTex.map,
    normalMap: trailTex.normal,
    normalScale: new THREE.Vector2(0.8, 0.8),
    color: new THREE.Color(1.02, 0.94, 0.9),
    roughness: 0.86,
    transparent: true,
    depthWrite: false,
    polygonOffset: true,
    polygonOffsetFactor: -2,
    polygonOffsetUnits: -6,
  });
  // a soft edge alpha for the trail via vertex colour alpha
  trail.vertexColors = true;
  trail.customProgramCacheKey = () => 'wfb-trail';
  trail.onBeforeCompile = (sh) => {
    sh.uniforms.uWear = { value: wear };
    sh.vertexShader = sh.vertexShader
      .replace('#include <common>', '#include <common>\nvarying vec3 vWPos;')
      .replace('#include <project_vertex>', '#include <project_vertex>\nvWPos = (modelMatrix * vec4(transformed, 1.0)).xyz;');
    sh.fragmentShader = sh.fragmentShader.replace('#include <common>', '#include <common>\nvarying vec3 vWPos;\nuniform sampler2D uWear;').replace(
      '#include <map_fragment>',
      `#ifdef USE_MAP
      vec4 sampledDiffuseColor = texture2D( map, vMapUv );
      {
        // two centuries of feet: every brick its own tone, a trodden grey film and grime blotches,
        // dirt packed into the edges, faded (less saturated) where the sun and salt got at it
        vec2 wq = vWPos.xz;
        float row = step(0.5, vMapUv.y);
        float bidx = floor(vMapUv.x * 4.0 + row * 0.5);
        float bh = fract(sin(bidx * 12.9898 + row * 78.233) * 43758.5453);
        sampledDiffuseColor.rgb *= mix(0.74, 1.08, bh) * mix(vec3(1.05, 0.97, 0.95), vec3(0.9, 0.94, 1.0), fract(bh * 7.3));
        if (fract(bh * 13.1) < 0.08) sampledDiffuseColor.rgb *= vec3(0.62, 0.6, 0.62);
        float gN = texture2D(uWear, wq / 2.3 + vec2(0.3, 0.1)).b * 0.6 + texture2D(uWear, wq / 0.6 + vec2(0.2, 0.7)).r * 0.4;
        sampledDiffuseColor.rgb = mix(sampledDiffuseColor.rgb, sampledDiffuseColor.rgb * vec3(0.6, 0.58, 0.58), smoothstep(0.45, 0.75, gN) * 0.75);
        float lumT = dot(sampledDiffuseColor.rgb, vec3(0.3, 0.59, 0.11));
        sampledDiffuseColor.rgb = mix(vec3(lumT) * vec3(1.02, 0.97, 0.95), sampledDiffuseColor.rgb, mix(0.62, 0.9, texture2D(uWear, wq / 7.0 + vec2(0.5, 0.4)).r));
        float ed = min(vMapUv.y, 1.0 - vMapUv.y);
        float en = texture2D(uWear, wq / 0.8 + vec2(0.6, 0.2)).r;
        sampledDiffuseColor.rgb *= mix(0.5, 1.0, smoothstep(0.0, 0.05 + en * 0.12, ed));
      }
      diffuseColor *= sampledDiffuseColor;
      #endif`,
    );
  };

  // ground base below the street network: pushed back in depth so roads never fight it
  const groundBase = grass.clone();
  groundBase.polygonOffset = true;
  groundBase.polygonOffsetFactor = 2;
  groundBase.polygonOffsetUnits = 8;
  groundBase.onBeforeCompile = grass.onBeforeCompile;
  groundBase.customProgramCacheKey = grass.customProgramCacheKey;
  groundBase.defines = { ...grass.defines };

  // overlay surfaces (paths, sidewalks on block tops, curb tops) drawn coplanar on top
  const overlay = (m, f = -1, u = -3) => {
    m.polygonOffset = true;
    m.polygonOffsetFactor = f;
    m.polygonOffsetUnits = u;
    return m;
  };
  overlay(path);
  overlay(pathSpill, -1.5, -4);
  overlay(brick);
  overlay(concrete);
  overlay(plaza, -0.5, -1.5);
  overlay(yard, 1, 4); // block fill yields to parks / plazas drawn on top of it
  overlay(parking, -0.5, -1.5);
  overlay(curb, -1.5, -4);
  overlay(gutter, -1, -3);

  // world-edge band (outskirts.js): tree masses and placeholder building masses (vertex colours), band streets
  const treeMass = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.95, metalness: 0 });
  const outskirtMass = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.88, metalness: 0 });
  const outskirtRoad = parking;
  const all = { treeMass, outskirtMass, outskirtRoad, asphalt, path, pathSpill, ballast, parking, brick, plaza, concrete, yard, cobble, grass, terrain, curb, gutter, wall, campusWall, bridgeConcrete, steel, barrier, riverbed, marks, decal, trail, groundBase, wood, timber, soldier, tactile, bleed };
  for (const m of Object.values(all)) m.side = THREE.FrontSide;
  return {
    ...all,
    wetUniform,
    textures: { wear, crack, granite, ashlar, decalAtlas, trailTex: trailTex.map, woodTex, pavers: pavers.map, slabs: slabTex.map },
    linear: (r, g, b, a = 1) => [srgbToLinear(r), srgbToLinear(g), srgbToLinear(b), a],
    /** Tree positions [{x, z, empty?}] -> where fallen leaves pile up (a 2.5 m/px canopy map). */
    setLeafCanopy(trees) {
      const live = trees.filter((t) => !t.empty);
      if (!live.length) return;
      let x0 = Infinity, z0 = Infinity, x1 = -Infinity, z1 = -Infinity;
      for (const t of live) {
        x0 = Math.min(x0, t.x);
        z0 = Math.min(z0, t.z);
        x1 = Math.max(x1, t.x);
        z1 = Math.max(z1, t.z);
      }
      x0 -= 20;
      z0 -= 20;
      x1 += 20;
      z1 += 20;
      const W = Math.min(2048, Math.ceil((x1 - x0) / 2.5)), H = Math.min(2048, Math.ceil((z1 - z0) / 2.5));
      const c = canvas(W, H);
      const g = c.getContext('2d');
      g.fillStyle = '#000';
      g.fillRect(0, 0, W, H);
      g.globalCompositeOperation = 'lighter';
      const sx = W / (x1 - x0), sz = H / (z1 - z0);
      for (const t of live) {
        const px = (t.x - x0) * sx, pz = (t.z - z0) * sz, r = 7.5 * sx;
        const gr = g.createRadialGradient(px, pz, 0, px, pz, r);
        gr.addColorStop(0, 'rgb(150,150,150)');
        gr.addColorStop(1, 'rgb(0,0,0)');
        g.fillStyle = gr;
        g.fillRect(px - r, pz - r, 2 * r, 2 * r);
      }
      const tex = new THREE.CanvasTexture(c);
      tex.flipY = false;
      tex.colorSpace = THREE.NoColorSpace;
      tex.wrapS = tex.wrapT = THREE.ClampToEdgeWrapping;
      tex.needsUpdate = true;
      canopy.map.value.dispose();
      canopy.map.value = tex;
      canopy.bounds.value.set(x0, z0, x1 - x0, z1 - z0);
    },
    dispose() {
      canopy.map.value.dispose();
      for (const m of Object.values(all)) m.dispose();
      for (const t of [wear, crack, granite, ashlar, decalAtlas, decalSet.normal, trailTex.map, trailTex.normal, basket.map, basket.normal, curbGranite, woodTex, pavers.map, pavers.normal, soldierTex.map, soldierTex.normal, slabTex.map, slabTex.normal, tactileTex, bleedTex]) t.dispose();
    },
  };
}
