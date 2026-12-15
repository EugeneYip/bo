import * as THREE from 'three';
import fontUrl from '@fontsource/barlow-condensed/files/barlow-condensed-latin-700-normal.woff2?url';
import { mulberry32 } from '../../core/rng.js';

// Procedural canvas textures shared by the landmarks (built once, cached).

export const FONT = 'LMBarlow';
let fontReady = null;
/** Load the bundled condensed display font for canvas signage (deterministic across machines). */
export function loadFont() {
  if (fontReady) return fontReady;
  fontReady = (async () => {
    try {
      const face = new FontFace(FONT, `url(${fontUrl})`, { weight: '700' });
      await face.load();
      document.fonts.add(face);
    } catch {
      /* fall back to the platform sans-serif */
    }
  })();
  return fontReady;
}
export const font = (px) => `700 ${px}px ${FONT}, "Arial Narrow", sans-serif`;

export function canvasTex(w, h, draw, { srgb = true, repeat = false, aniso = 8, mips = true } = {}) {
  const c = document.createElement('canvas');
  c.width = w;
  c.height = h;
  const g = c.getContext('2d');
  draw(g, w, h);
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = srgb ? THREE.SRGBColorSpace : THREE.NoColorSpace;
  t.anisotropy = aniso;
  t.generateMipmaps = mips;
  if (repeat) t.wrapS = t.wrapT = THREE.RepeatWrapping;
  return t;
}

const cache = new Map();
function cached(key, fn) {
  if (!cache.has(key)) cache.set(key, fn());
  return cache.get(key);
}

// ---------------------------------------------------------------- windows
/**
 * Window atlas: left half = lit variant, right half = unlit. Returns {map, emissiveMap, roughnessMap}.
 * style: 'sash' (white 6-over-6), 'sashDark' (2-over-2 dark frames), 'fan' (round-headed with
 * fanlight), 'modern' (big panes, thin dark mullions), 'church' (leaded diamonds), 'office' (tinted).
 */
export function windowAtlas(style) {
  return cached(`win:${style}`, () => {
    const W = 512, H = 512;
    const S = {
      sash: { frame: '#f2efe6', cols: 3, rows: 2, sashes: 2, fw: 16, mw: 5 },
      sashDark: { frame: '#2a2622', cols: 1, rows: 2, sashes: 2, fw: 16, mw: 6 },
      steel: { frame: '#3a362f', cols: 4, rows: 3, sashes: 2, fw: 12, mw: 7, vary: true },
      fan: { frame: '#f2efe6', cols: 3, rows: 3, sashes: 2, fw: 14, mw: 5, fan: true },
      modern: { frame: '#3a3e44', cols: 2, rows: 1, sashes: 1, fw: 8, mw: 5 },
      office: { frame: '#5b6068', cols: 1, rows: 1, sashes: 2, fw: 10, mw: 6 },
      church: { frame: '#3b3530', cols: 1, rows: 1, sashes: 1, fw: 14, mw: 3, leaded: true },
      door: { frame: '#3b2a1f', door: true, fw: 18 },
    }[style];
    const rnd = mulberry32(style.length * 977);
    const drawHalf = (g, x0, lit, layer) => {
      const w = W / 2, h = H;
      // layer: 'albedo' | 'emissive' | 'rough'
      if (S.door) {
        if (layer === 'albedo') {
          g.fillStyle = '#2d1f17';
          g.fillRect(x0, 0, w, h);
          g.strokeStyle = '#1a120d';
          g.lineWidth = 10;
          for (const [px, py, pw, ph] of [[24, 30, 90, 190], [142, 30, 90, 190], [24, 260, 90, 220], [142, 260, 90, 220]]) g.strokeRect(x0 + px, py, pw, ph);
          g.fillStyle = '#c9a34a';
          g.fillRect(x0 + 118, 250, 20, 10);
        } else if (layer === 'emissive') {
          g.fillStyle = '#000';
          g.fillRect(x0, 0, w, h);
          if (lit) {
            const gr = g.createLinearGradient(0, 0, 0, 90);
            gr.addColorStop(0, '#3a2a10');
            gr.addColorStop(1, '#000');
            g.fillStyle = gr;
            g.fillRect(x0, 0, w, 60);
          }
        } else {
          g.fillStyle = '#b0b0b0';
          g.fillRect(x0, 0, w, h);
        }
        return;
      }
      const fw = S.fw;
      // frame base
      g.fillStyle = layer === 'albedo' ? S.frame : layer === 'emissive' ? '#000' : '#c8c8c8';
      g.fillRect(x0, 0, w, h);
      const glassRects = [];
      const sashH = (h - fw * 2) / S.sashes;
      for (let s = 0; s < S.sashes; s++) {
        const sy = fw + s * sashH;
        const iy0 = sy + (s === 0 ? 0 : fw * 0.4), iy1 = sy + sashH - (s === S.sashes - 1 ? 0 : fw * 0.4);
        const ix0 = x0 + fw, ix1 = x0 + w - fw;
        const cw = (ix1 - ix0) / S.cols, rh = (iy1 - iy0) / S.rows;
        for (let c = 0; c < S.cols; c++) {
          for (let r = 0; r < S.rows; r++) {
            glassRects.push([ix0 + c * cw + S.mw / 2, iy0 + r * rh + S.mw / 2, cw - S.mw, rh - S.mw]);
          }
        }
      }
      for (const [gx, gy, gw, gh] of glassRects) {
        if (layer === 'albedo') {
          const gr = g.createLinearGradient(gx, gy, gx + gw * 0.3, gy + gh);
          if (lit) {
            gr.addColorStop(0, '#4b4a48');
            gr.addColorStop(1, '#2a2622');
          } else {
            gr.addColorStop(0, '#5d6d7e');
            gr.addColorStop(0.45, '#2c3742');
            gr.addColorStop(1, '#12181e');
          }
          g.fillStyle = gr;
          g.fillRect(gx, gy, gw, gh);
          if (S.vary) {
            // per-pane variation: old glass, a few tilted-open lights catching the sky
            const v = rnd();
            g.fillStyle = v < 0.55 ? `rgba(0,0,0,${0.35 * v})` : v > 0.93 ? 'rgba(210,222,235,0.45)' : `rgba(190,205,220,${0.25 * (v - 0.55)})`;
            g.fillRect(gx, gy, gw, gh);
          }
          // diagonal sky highlight
          g.fillStyle = 'rgba(255,255,255,0.10)';
          g.beginPath();
          g.moveTo(gx + gw * 0.15, gy);
          g.lineTo(gx + gw * 0.45, gy);
          g.lineTo(gx + gw * 0.05, gy + gh * 0.7);
          g.lineTo(gx, gy + gh * 0.55);
          g.closePath();
          g.fill();
        } else if (layer === 'emissive') {
          if (lit) {
            const warm = rnd();
            const gr = g.createLinearGradient(gx, gy, gx, gy + gh);
            gr.addColorStop(0, warm > 0.3 ? '#ffe0a8' : '#e8f0ff');
            gr.addColorStop(1, warm > 0.3 ? '#f2a35a' : '#a8bce0');
            g.fillStyle = gr;
          } else g.fillStyle = '#0a0806';
          g.fillRect(gx, gy, gw, gh);
        } else {
          g.fillStyle = '#383838';
          g.fillRect(gx, gy, gw, gh);
        }
      }
      if (lit && layer === 'emissive') {
        // curtains / blinds shadows on the sides
        const cg = g.createLinearGradient(x0, 0, x0 + w, 0);
        cg.addColorStop(0, 'rgba(0,0,0,0.75)');
        cg.addColorStop(0.18, 'rgba(0,0,0,0.0)');
        cg.addColorStop(0.82, 'rgba(0,0,0,0.0)');
        cg.addColorStop(1, 'rgba(0,0,0,0.75)');
        g.fillStyle = cg;
        g.fillRect(x0 + fw, fw, w - fw * 2, h - fw * 2);
      }
      if (S.leaded && layer !== 'rough') {
        g.strokeStyle = layer === 'albedo' ? '#2b2620' : '#000';
        g.lineWidth = 3;
        for (let k = -h; k < w + h; k += 34) {
          g.beginPath();
          g.moveTo(x0 + k, 0);
          g.lineTo(x0 + k + h, h);
          g.moveTo(x0 + k + h, 0);
          g.lineTo(x0 + k, h);
          g.stroke();
        }
        if (layer === 'emissive' && lit) {
          // stained-glass tints
          for (let i = 0; i < 40; i++) {
            g.fillStyle = ['rgba(200,40,40,0.35)', 'rgba(40,80,200,0.35)', 'rgba(220,180,40,0.3)', 'rgba(40,150,80,0.3)'][i % 4];
            g.fillRect(x0 + fw + rnd() * (w - 2 * fw - 30), fw + rnd() * (h - 2 * fw - 30), 30, 30);
          }
        }
      }
      if (S.fan && layer !== 'rough') {
        // radial muntins in the top quarter (round heads map their arch into this band)
        g.strokeStyle = layer === 'albedo' ? S.frame : '#000';
        g.lineWidth = 5;
        const cx = x0 + w / 2, cy = h * 0.25;
        for (let k = 0; k <= 6; k++) {
          const a = Math.PI + (k / 6) * Math.PI;
          g.beginPath();
          g.moveTo(cx, cy);
          g.lineTo(cx + Math.cos(a) * w, cy + Math.sin(a) * w);
          g.stroke();
        }
        g.beginPath();
        g.arc(cx, cy, w * 0.18, Math.PI, 0);
        g.stroke();
        g.fillRect(x0, cy - 4, w, 8);
      }
    };
    const make = (layer, srgb) =>
      canvasTex(
        W,
        H,
        (g) => {
          drawHalf(g, 0, true, layer);
          drawHalf(g, W / 2, false, layer);
        },
        { srgb },
      );
    return { map: make('albedo', true), emissiveMap: make('emissive', true), roughnessMap: make('rough', false) };
  });
}

// ---------------------------------------------------------------- clock face
/** Stroke-drawn Roman numeral at (x, y), height h, rotated so the base points to the centre. */
function roman(g, n, h) {
  const map = { 1: 'I', 2: 'II', 3: 'III', 4: 'IIII', 5: 'V', 6: 'VI', 7: 'VII', 8: 'VIII', 9: 'IX', 10: 'X', 11: 'XI', 12: 'XII' };
  const s = map[n];
  const wI = h * 0.16, wV = h * 0.55, gap = h * 0.08;
  const widths = [...s].map((c) => (c === 'I' ? wI : wV));
  const total = widths.reduce((a, b) => a + b, 0) + gap * (s.length - 1);
  let x = -total / 2;
  g.lineWidth = h * 0.13;
  g.lineCap = 'butt';
  for (const c of s) {
    const cw = c === 'I' ? wI : wV;
    g.beginPath();
    if (c === 'I') {
      g.moveTo(x + cw / 2, -h / 2);
      g.lineTo(x + cw / 2, h / 2);
    } else if (c === 'V') {
      g.moveTo(x, -h / 2);
      g.lineTo(x + cw / 2, h / 2);
      g.lineTo(x + cw, -h / 2);
    } else {
      g.moveTo(x, -h / 2);
      g.lineTo(x + cw, h / 2);
      g.moveTo(x + cw, -h / 2);
      g.lineTo(x, h / 2);
    }
    g.stroke();
    x += cw + gap;
  }
}

/** Clock face: {map, emissiveMap}. hours/minutes = displayed time. */
export function clockFace({ face = '#f4efe2', ink = '#141414', ring = '#c9a24a', hours = 5, minutes = 52 } = {}) {
  return cached(`clock:${face}:${ring}:${hours}:${minutes}`, () => {
    const S = 512;
    const draw = (emissive) => (g) => {
      g.fillStyle = emissive ? '#000' : ring;
      g.fillRect(0, 0, S, S);
      g.translate(S / 2, S / 2);
      g.beginPath();
      g.arc(0, 0, S * 0.49, 0, Math.PI * 2);
      g.fillStyle = emissive ? '#000' : ring;
      g.fill();
      g.beginPath();
      g.arc(0, 0, S * 0.45, 0, Math.PI * 2);
      g.fillStyle = emissive ? '#fff1cf' : face;
      g.fill();
      g.strokeStyle = emissive ? '#2a2418' : ink;
      g.fillStyle = g.strokeStyle;
      for (let i = 0; i < 60; i++) {
        const a = (i / 60) * Math.PI * 2;
        g.save();
        g.rotate(a);
        g.fillRect(-1.5, -S * 0.43, 3, i % 5 === 0 ? 14 : 7);
        g.restore();
      }
      for (let n = 1; n <= 12; n++) {
        const a = (n / 12) * Math.PI * 2;
        g.save();
        g.rotate(a);
        g.translate(0, -S * 0.33);
        roman(g, n, S * 0.085);
        g.restore();
      }
      const hand = (a, len, w) => {
        g.save();
        g.rotate(a);
        g.beginPath();
        g.moveTo(-w / 2, S * 0.04);
        g.lineTo(-w * 0.2, -len);
        g.lineTo(0, -len - w);
        g.lineTo(w * 0.2, -len);
        g.lineTo(w / 2, S * 0.04);
        g.closePath();
        g.fill();
        g.restore();
      };
      hand(((hours % 12) / 12 + minutes / 720) * Math.PI * 2, S * 0.22, 14);
      hand((minutes / 60) * Math.PI * 2, S * 0.36, 9);
      g.beginPath();
      g.arc(0, 0, 12, 0, Math.PI * 2);
      g.fill();
    };
    return { map: canvasTex(S, S, draw(false)), emissiveMap: canvasTex(S, S, draw(true)) };
  });
}

// ---------------------------------------------------------------- generic helpers
/** Tileable fine noise normal map (hammered metal / gold leaf). */
export function noiseNormal(strength = 1, cell = 6, seed = 7) {
  return cached(`nn:${strength}:${cell}:${seed}`, () => {
    const S = 256;
    const rnd = mulberry32(seed);
    const hgt = new Float32Array(S * S);
    for (let k = 0; k < 900; k++) {
      const cx = rnd() * S, cy = rnd() * S, r = cell * (0.5 + rnd()), a = (rnd() - 0.5) * 2;
      for (let y = -r; y <= r; y++) {
        for (let x = -r; x <= r; x++) {
          const d = Math.hypot(x, y) / r;
          if (d > 1) continue;
          const xx = ((Math.floor(cx + x) % S) + S) % S, yy = ((Math.floor(cy + y) % S) + S) % S;
          hgt[yy * S + xx] += a * (1 - d * d);
        }
      }
    }
    return canvasTex(
      S,
      S,
      (g) => {
        const img = g.createImageData(S, S);
        for (let y = 0; y < S; y++) {
          for (let x = 0; x < S; x++) {
            const h = (xx, yy) => hgt[(((yy + S) % S) * S + ((xx + S) % S))];
            const dx = (h(x + 1, y) - h(x - 1, y)) * strength, dy = (h(x, y + 1) - h(x, y - 1)) * strength;
            const n = new THREE.Vector3(-dx, -dy, 1).normalize();
            const i = (y * S + x) * 4;
            img.data[i] = (n.x * 0.5 + 0.5) * 255;
            img.data[i + 1] = (n.y * 0.5 + 0.5) * 255;
            img.data[i + 2] = (n.z * 0.5 + 0.5) * 255;
            img.data[i + 3] = 255;
          }
        }
        g.putImageData(img, 0, 0);
      },
      { srgb: false, repeat: true },
    );
  });
}

/** Weathered copper patina albedo (tileable streaks). */
export function patinaMap() {
  // weathered copper: verdigris in soft blotches (lighter where rain washes it, darker and browner in
  // the sheltered patches), a few faint run-off streaks and a fine grain; no long hard lines, which
  // read as wood grain on a broad roof
  return cached('patina', () =>
    canvasTex(
      256,
      256,
      (g, w, h) => {
        const rnd = mulberry32(31);
        g.fillStyle = '#70a895';
        g.fillRect(0, 0, w, h);
        const blob = (x, y, r, col, a) => {
          for (const ox of [-w, 0, w]) for (const oy of [-h, 0, h]) {
            const gr = g.createRadialGradient(x + ox, y + oy, 0, x + ox, y + oy, r);
            gr.addColorStop(0, `rgba(${col},${a})`);
            gr.addColorStop(1, `rgba(${col},0)`);
            g.fillStyle = gr;
            g.fillRect(x + ox - r, y + oy - r, r * 2, r * 2);
          }
        };
        for (let i = 0; i < 70; i++) {
          const c = rnd();
          const col = c < 0.45 ? '86,140,124' : c < 0.85 ? '146,196,178' : '84,98,80';
          blob(rnd() * w, rnd() * h, 14 + rnd() * 46, col, 0.18 + rnd() * 0.22);
        }
        // faint run-off streaks, soft-edged and short
        for (let i = 0; i < 26; i++) {
          const x = rnd() * w, y = rnd() * h, len = 30 + rnd() * 60, lw = 3 + rnd() * 6;
          for (const oy of [-h, 0]) {
            const gr = g.createLinearGradient(0, y + oy, 0, y + oy + len);
            gr.addColorStop(0, 'rgba(66,96,84,0)');
            gr.addColorStop(0.3, `rgba(66,96,84,${0.07 + rnd() * 0.06})`);
            gr.addColorStop(1, 'rgba(66,96,84,0)');
            g.fillStyle = gr;
            g.fillRect(x - lw / 2, y + oy, lw, len);
          }
        }
        // fine grain
        const img = g.getImageData(0, 0, w, h), d = img.data;
        for (let i = 0; i < d.length; i += 4) {
          const n = (rnd() - 0.5) * 14;
          d[i] += n;
          d[i + 1] += n;
          d[i + 2] += n;
        }
        g.putImageData(img, 0, 0);
      },
      { repeat: true },
    ),
  );
}

/** Equirectangular gradient sky used as a fallback environment when atmosphere provides none. */
export function fallbackSkyEquirect() {
  return canvasTex(
    256,
    128,
    (g, w, h) => {
      const gr = g.createLinearGradient(0, 0, 0, h);
      gr.addColorStop(0, '#3d6fb0');
      gr.addColorStop(0.35, '#86aed6');
      gr.addColorStop(0.49, '#e8dccb');
      gr.addColorStop(0.51, '#8a8174');
      gr.addColorStop(1, '#3b3631');
      g.fillStyle = gr;
      g.fillRect(0, 0, w, h);
      // a bright warm sun region (west) and a few soft clouds
      const sg = g.createRadialGradient(w * 0.75, h * 0.4, 1, w * 0.75, h * 0.4, 40);
      sg.addColorStop(0, 'rgba(255,240,210,1)');
      sg.addColorStop(1, 'rgba(255,240,210,0)');
      g.fillStyle = sg;
      g.fillRect(0, 0, w, h);
      g.fillStyle = 'rgba(255,255,255,0.35)';
      for (let i = 0; i < 9; i++) {
        g.beginPath();
        g.ellipse((i * 47) % w, h * (0.22 + (i % 3) * 0.06), 26, 5, 0, 0, Math.PI * 2);
        g.fill();
      }
    },
    { mips: false },
  );
}

/** Dark wooden louvres for belfry openings (tileable vertically). */
/**
 * Window furnishings seen behind the glass, four cells of 256 x 256 (each the blind's width by 2 m
 * of drop, the hem at the bottom): 0 a roller shade (woven fabric, hem pocket, bottom bar and pull
 * ring), 1 a venetian blind (slats with their shadows, ladder tapes, the dark room in the gaps),
 * 2 curtains drawn to the sides (folds, the dim room between them), 3 a Roman shade (soft folds
 * stacked over the bottom bar). Pale and neutral: the per-window tint colours them.
 */
/** Roof-terrace paving: 4 x 4 square granite slabs per tile, each its own pale tone and grain,
 * open dark joints, a little weathering toward one corner (read from a tower or an upper floor,
 * where a photo set's joints are sub-pixel and only its dark average shows). */
/** Lead-coated roof deck (6 m tile): sheets between wood-cored rolls 0.75 m apart, a drip step
 *  every 3 m, a calm lead grey with faint mottling. */
export function leadDeck() {
  return cached('leadDeck', () =>
    canvasTex(512, 512, (g) => {
      const rnd = mulberry32(5150);
      const NX = 8, NY = 2, CW = 512 / NX, CH = 512 / NY;
      for (let j = 0; j < NY; j++) {
        for (let i = 0; i < NX; i++) {
          const l = 128 + Math.round((rnd() - 0.5) * 8);
          g.fillStyle = `rgb(${l - 3},${l},${l + 2})`;
          g.fillRect(i * CW, j * CH, CW, CH);
        }
      }
      // faint mottling and a little white oxidation bloom
      for (let k = 0; k < 700; k++) {
        const x = rnd() * 512, y = rnd() * 512, r = 3 + rnd() * 14;
        const gr = g.createRadialGradient(x, y, 0, x, y, r);
        const c = rnd() < 0.6 ? '70,72,74' : '214,216,214';
        gr.addColorStop(0, `rgba(${c},${0.03 + rnd() * 0.04})`);
        gr.addColorStop(1, `rgba(${c},0)`);
        g.fillStyle = gr;
        g.fillRect(x - r, y - r, 2 * r, 2 * r);
      }
      // rolls: a lit flank, the rounded top and a shadowed flank
      for (let i = 0; i < NX; i++) {
        const x = i * CW;
        g.fillStyle = 'rgba(40,42,44,0.45)';
        g.fillRect(x - 4, 0, 2, 512);
        g.fillStyle = 'rgba(150,152,152,1)';
        g.fillRect(x - 2, 0, 4, 512);
        g.fillStyle = 'rgba(222,224,224,0.4)';
        g.fillRect(x - 1, 0, 1, 512);
        g.fillStyle = 'rgba(40,42,44,0.3)';
        g.fillRect(x + 2, 0, 2, 512);
      }
      // drips across the sheets
      for (let j = 0; j < NY; j++) {
        g.fillStyle = 'rgba(36,38,40,0.5)';
        g.fillRect(0, j * CH, 512, 2);
        g.fillStyle = 'rgba(210,212,212,0.3)';
        g.fillRect(0, j * CH + 2, 512, 1);
      }
    }, { repeat: true })
  );
}

/**
 * Window furnishings atlas, 4 cells of 256 (roller shade, venetian blind, curtains drawn to the
 * sides, Roman shade) in two identical rows: v 0.5..1 for a window dark inside, v 0..0.5 for a lit
 * one, whose glow map (blindGlow) lights the fabric and the slats' gaps from behind after dark.
 */
export function blindAtlas() {
  return cached('blinds', () =>
    canvasTex(1024, 512, (g) => {
      const rnd = mulberry32(8821);
      const C = 256, GUT = 6;
      const weave = (ox, x0, x1, y0, y1, a) => {
        for (let k = 0; k < (x1 - x0) * (y1 - y0) * 0.08; k++) {
          g.fillStyle = rnd() < 0.5 ? `rgba(255,255,255,${a})` : `rgba(60,50,40,${a})`;
          g.fillRect(ox + x0 + rnd() * (x1 - x0), y0 + rnd() * (y1 - y0), 1 + (rnd() < 0.3 ? 1 : 0), 1);
        }
      };
      const sideShade = (ox) => {
        for (const [x, d] of [[0, 1], [C, -1]]) {
          const gr = g.createLinearGradient(ox + x, 0, ox + x + d * 18, 0);
          gr.addColorStop(0, 'rgba(40,32,24,0.35)');
          gr.addColorStop(1, 'rgba(40,32,24,0)');
          g.fillStyle = gr;
          g.fillRect(ox + Math.min(x, x + d * 18), 0, 18, C);
        }
      };
      const bar = (ox, y, h, col) => {
        g.fillStyle = col;
        g.fillRect(ox, y, C, h);
        g.fillStyle = 'rgba(255,255,255,0.35)';
        g.fillRect(ox, y, C, 1);
        g.fillStyle = 'rgba(0,0,0,0.3)';
        g.fillRect(ox, y + h - 1, C, 1);
      };
      // 0: roller shade
      {
        const ox = 0;
        const gr = g.createLinearGradient(0, 0, 0, C);
        gr.addColorStop(0, '#e2ddd3');
        gr.addColorStop(1, '#f2eee6');
        g.fillStyle = gr;
        g.fillRect(ox, 0, C, C);
        weave(ox, 0, C, 0, C, 0.08);
        for (let x = 0; x < C; x += 3) {
          g.fillStyle = `rgba(90,80,64,${0.03 + rnd() * 0.03})`;
          g.fillRect(ox + x, 0, 1, C);
        }
        sideShade(ox);
        g.fillStyle = 'rgba(80,70,56,0.18)';
        g.fillRect(ox, 228, C, 14); // hem pocket
        bar(ox, 242, 8, '#8a8070');
        g.fillStyle = '#5a5248';
        g.beginPath();
        g.arc(ox + C / 2, 252, 3.5, 0, Math.PI * 2);
        g.fill();
      }
      // 1: venetian blind
      {
        const ox = C;
        g.fillStyle = '#7a7266';
        g.fillRect(ox, 0, C, C);
        for (let y = 0; y < 240; y += 7) {
          const gr = g.createLinearGradient(0, y, 0, y + 5);
          gr.addColorStop(0, '#f6f2ea');
          gr.addColorStop(0.55, '#dcd6ca');
          gr.addColorStop(1, '#a8a296');
          g.fillStyle = gr;
          g.fillRect(ox + 2, y, C - 4, 5);
        }
        g.fillStyle = 'rgba(120,112,100,0.7)';
        for (const x of [40, 128, 216]) g.fillRect(ox + x, 0, 1, 244);
        sideShade(ox);
        bar(ox, 240, 10, '#d4cec2');
      }
      // 2: curtains drawn to the sides (glaze() draws only the two curtains, so the window's own
      // glazing bars and its room, lit or dark, show between them)
      {
        const ox = 2 * C;
        g.fillStyle = '#8a8478'; // (unused between the curtains: a fold tone, so mips do not fringe dark)
        g.fillRect(ox, 0, C, C);
        for (const [x0, x1, dir] of [[0, 70, 1], [186, C, -1]]) {
          for (let x = x0; x < x1; x++) {
            const f = Math.sin((x - x0) * 0.42 + (dir > 0 ? 0 : 1.3));
            const edge = dir > 0 ? (x1 - x) / 10 : (x - x0) / 10;
            const v = 0.74 + 0.22 * f * f - 0.25 * Math.max(0, 1 - edge);
            const c = Math.round(236 * v), c2 = Math.round(226 * v), c3 = Math.round(208 * v);
            g.fillStyle = `rgb(${c},${c2},${c3})`;
            g.fillRect(ox + x, 0, 1, C);
          }
        }
        weave(ox, 0, 70, 0, C, 0.05);
        weave(ox, 186, C, 0, C, 0.05);
        g.fillStyle = 'rgba(30,24,18,0.5)';
        g.fillRect(ox, 0, 70, 5); // the pole's shadow along the head
        g.fillRect(ox + 186, 0, C - 186, 5);
      }
      // 3: Roman shade: soft folds stacked above the bottom bar
      {
        const ox = 3 * C;
        g.fillStyle = '#eee9df';
        g.fillRect(ox, 0, C, C);
        weave(ox, 0, C, 0, C, 0.07);
        for (let y = 244; y > 120; y -= 30) {
          const gr = g.createLinearGradient(0, y - 30, 0, y);
          gr.addColorStop(0, 'rgba(255,255,255,0.18)');
          gr.addColorStop(0.7, 'rgba(0,0,0,0)');
          gr.addColorStop(1, 'rgba(60,48,36,0.32)');
          g.fillStyle = gr;
          g.fillRect(ox, y - 30, C, 30);
        }
        sideShade(ox);
        bar(ox, 244, 6, '#c6bfb2');
      }
      // gutters: repeat each cell's edge columns so mip levels do not bleed between cells
      for (let k = 0; k < 4; k++) {
        const ox = k * C;
        g.drawImage(g.canvas, ox + GUT, 0, 1, C, ox, 0, GUT, C);
        g.drawImage(g.canvas, ox + C - GUT - 1, 0, 1, C, ox + C - GUT, 0, GUT, C);
      }
      g.drawImage(g.canvas, 0, 0, 1024, C, 0, C, 1024, C); // the lit row, the same by day
    }),
  );
}

/** Glow map for blindAtlas: black in the dark row; in the lit row, the room's light through the
 * fabric (brightest through the venetian slats' gaps), the bars and hems dark. */
export function blindGlow() {
  return cached('blindGlow', () =>
    canvasTex(1024, 512, (g) => {
      const C = 256, Y = 256 + 4; // (4 px kept dark at the row's head: no mip bleed into the dark row)
      g.fillStyle = '#000';
      g.fillRect(0, 0, 1024, 512);
      const warm = (k) => `rgb(${Math.round(255 * k)},${Math.round(190 * k)},${Math.round(120 * k)})`;
      // roller shade: an even glow, a little stronger at the edges where the cloth is thinnest
      g.fillStyle = warm(0.5);
      g.fillRect(0, Y, C, 228 - 4);
      g.fillStyle = warm(0.62);
      g.fillRect(0, Y, 10, 224);
      g.fillRect(C - 10, Y, 10, 224);
      g.fillStyle = warm(0.3);
      g.fillRect(0, 256 + 228, C, 14); // hem pocket
      // venetian: light between the slats, the slats lit through dimly
      g.fillStyle = warm(0.3);
      g.fillRect(C, Y, C, 236);
      for (let y = 5; y < 240; y += 7) {
        g.fillStyle = warm(0.85);
        g.fillRect(C + 2, 256 + y, C - 4, 2);
      }
      // curtains: the cloth glows in its folds
      for (const [x0, x1] of [[0, 70], [186, C]]) {
        for (let x = x0; x < x1; x++) {
          const f = Math.sin((x - x0) * 0.42 + (x0 ? 1.3 : 0));
          g.fillStyle = warm(0.34 + 0.18 * f * f);
          g.fillRect(2 * C + x, Y, 1, C - 4);
        }
      }
      // Roman shade: glow, deeper in each fold's crease
      g.fillStyle = warm(0.5);
      g.fillRect(3 * C, Y, C, 244 - 4);
      for (let y = 244; y > 120; y -= 30) {
        g.fillStyle = warm(0.32);
        g.fillRect(3 * C, 256 + y - 4, C, 4);
      }
    }),
  );
}

export function louverTexture() {
  return cached('louver', () =>
    canvasTex(128, 256, (g, w, h) => {
      g.fillStyle = '#1b1c1e';
      g.fillRect(0, 0, w, h);
      for (let y = 0; y < h; y += 16) {
        const gr = g.createLinearGradient(0, y, 0, y + 16);
        gr.addColorStop(0, '#5a5c60');
        gr.addColorStop(0.7, '#2c2d30');
        gr.addColorStop(1, '#141416');
        g.fillStyle = gr;
        g.fillRect(4, y + 2, w - 8, 12);
      }
    }),
  );
}

// ---------------------------------------------------------------- procedural masonry
/** Height canvas -> tangent-space normal map (GL convention). */
function heightToNormal(hc, strength = 2.0) {
  const w = hc.width, h = hc.height;
  const src = hc.getContext('2d').getImageData(0, 0, w, h).data;
  const out = document.createElement('canvas');
  out.width = w;
  out.height = h;
  const og = out.getContext('2d');
  const img = og.createImageData(w, h);
  const d = img.data;
  const H = (x, y) => src[(((y + h) % h) * w + ((x + w) % w)) * 4] / 255;
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const dx = (H(x + 1, y) - H(x - 1, y)) * strength;
      const dy = (H(x, y + 1) - H(x, y - 1)) * strength;
      const len = Math.hypot(dx, dy, 1);
      const i = (y * w + x) * 4;
      d[i] = ((-dx / len) * 0.5 + 0.5) * 255;
      d[i + 1] = ((dy / len) * 0.5 + 0.5) * 255;
      d[i + 2] = ((1 / len) * 0.5 + 0.5) * 255;
      d[i + 3] = 255;
    }
  }
  og.putImageData(img, 0, 0);
  const t = new THREE.CanvasTexture(out);
  t.colorSpace = THREE.NoColorSpace;
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.anisotropy = 8;
  return t;
}

/**
 * Flemish-bond brick (Boston Federal style), tile = 4.2 m square: 64 courses, 14 stretcher+header
 * pairs per course, per-brick colour variation, darker burnt headers, speckle. {map, normalMap}.
 */
export function brickMaps() {
  return cached('brick', () => {
    const S = 2048, N = 512;
    const rnd = mulberry32(9127);
    const courses = 64, pairs = 14;
    const ch = S / courses, pw = S / pairs;
    const joint = 3;
    const bricks = [];
    for (let r = 0; r < courses; r++) {
      const off = r % 2 ? pw / 2 : 0;
      for (let p = -1; p < pairs; p++) {
        const x0 = p * pw + off;
        bricks.push({ x: x0, w: pw * (2 / 3), r, header: false });
        bricks.push({ x: x0 + pw * (2 / 3), w: pw / 3, r, header: true });
      }
    }
    const map = canvasTex(S, S, (g) => {
      g.fillStyle = '#9a9286';
      g.fillRect(0, 0, S, S);
      for (const b of bricks) {
        const burnt = b.header && rnd() < 0.45;
        const odd = rnd();
        const l = 28 + rnd() * 16 - (burnt ? 11 : 0) - (odd < 0.06 ? 8 : 0) + (odd > 0.95 ? 9 : 0);
        const hue = 9 + rnd() * 8;
        const sat = 45 + rnd() * 15 - (burnt ? 10 : 0);
        const y = b.r * ch;
        const draw = (xx) => {
          const grd = g.createLinearGradient(0, y, 0, y + ch);
          grd.addColorStop(0, `hsl(${hue},${sat}%,${l + 4}%)`);
          grd.addColorStop(1, `hsl(${hue},${sat}%,${l - 3}%)`);
          g.fillStyle = grd;
          g.fillRect(xx + joint / 2, y + joint / 2, b.w - joint, ch - joint);
        };
        draw(b.x);
        if (b.x < 0) draw(b.x + S);
        if (b.x + b.w > S) draw(b.x - S);
      }
      for (let i = 0; i < 45000; i++) {
        const v = rnd();
        g.fillStyle = v < 0.5 ? 'rgba(20,10,8,0.18)' : 'rgba(255,225,200,0.12)';
        g.fillRect(rnd() * S, rnd() * S, 1 + rnd() * 2, 1 + rnd() * 1.5);
      }
    }, { repeat: true });
    const hc = document.createElement('canvas');
    hc.width = hc.height = N;
    const hg = hc.getContext('2d');
    hg.fillStyle = '#000';
    hg.fillRect(0, 0, N, N);
    const k = N / S;
    for (const b of bricks) {
      const y = b.r * ch * k;
      const v = 200 + rnd() * 40;
      hg.fillStyle = `rgb(${v},${v},${v})`;
      for (const xx of [b.x, b.x + S, b.x - S]) hg.fillRect(xx * k + 1, y + 1, b.w * k - 2, ch * k - 2);
    }
    return { map, normalMap: heightToNormal(hc, 3.4) };
  });
}

/** Neutral ashlar stone (light, multiply with material colour), tile = 4.8 m: 8 courses.
 * Recessed mortar joints with arris highlights, per-block tone, soft weathering blotches. {map, normalMap} */
export function ashlarMap() {
  return cached('ashlar', () => {
    // drawn in 2048 space into a 1024 canvas (the same as the normal map): 9.4 mm a texel on the
    // 9.6 m tile, about one texel a pixel from 6 m, and 16 MB less than a 2048 canvas
    const S = 2048, T = 1024, N = 1024, rnd = mulberry32(5501);
    const courses = 16, ch = S / courses, J = 5;
    const blocks = [];
    for (let r = 0; r < courses; r++) {
      let x = -rnd() * 200;
      while (x < S) {
        const w = 240 + rnd() * 380;
        blocks.push({ x, w, r, v: rnd(), t: rnd(), h: rnd() });
        x += w;
      }
    }
    const wrap = (x, w, fn) => {
      fn(x);
      if (x < 0) fn(x + S);
      if (x + w > S) fn(x - S);
    };
    const map = canvasTex(T, T, (g) => {
      g.scale(T / S, T / S);
      g.fillStyle = '#9d968b';
      g.fillRect(0, 0, S, S);
      for (const b of blocks) {
        const v = 214 + b.v * 38;
        const warm = (b.t - 0.5) * 9;
        const y = b.r * ch;
        wrap(b.x, b.w, (xx) => {
          const grd = g.createLinearGradient(0, y, 0, y + ch);
          grd.addColorStop(0, `rgb(${(v + 4 + warm) | 0},${(v + 3) | 0},${(v + 1 - warm) | 0})`);
          grd.addColorStop(1, `rgb(${(v - 9 + warm) | 0},${(v - 10) | 0},${(v - 13 - warm) | 0})`);
          g.fillStyle = grd;
          g.fillRect(xx + J / 2, y + J / 2, b.w - J, ch - J);
          g.fillStyle = 'rgba(255,255,255,0.25)';
          g.fillRect(xx + J / 2, y + J / 2, b.w - J, 2);
          g.fillStyle = 'rgba(70,60,50,0.2)';
          g.fillRect(xx + J / 2, y + ch - J / 2 - 3, b.w - J, 3);
        });
      }
      // few, faint blotches: large-scale weathering comes from the non-repeating world-space shader noise
      for (let i = 0; i < 110; i++) {
        const x = rnd() * S, y = rnd() * S, r = 40 + rnd() * 220, a = (0.04 + rnd() * 0.07) * 0.35;
        for (const ox of [-S, 0, S]) for (const oy of [-S, 0, S]) {
          const gr = g.createRadialGradient(x + ox, y + oy, 0, x + ox, y + oy, r);
          gr.addColorStop(0, `rgba(85,75,62,${a})`);
          gr.addColorStop(1, 'rgba(85,75,62,0)');
          g.fillStyle = gr;
          g.fillRect(x + ox - r, y + oy - r, r * 2, r * 2);
        }
      }
      for (let i = 0; i < 30000; i++) {
        g.fillStyle = rnd() < 0.5 ? 'rgba(90,80,70,0.07)' : 'rgba(255,255,255,0.08)';
        g.fillRect(rnd() * S, rnd() * S, 1 + rnd() * 3, 1 + rnd() * 2);
      }
    }, { repeat: true });
    const hc = document.createElement('canvas');
    hc.width = hc.height = N;
    const hg = hc.getContext('2d');
    hg.fillStyle = '#000';
    hg.fillRect(0, 0, N, N);
    const k = N / S;
    for (const b of blocks) {
      const y = b.r * ch * k;
      const v = (205 + b.h * 40) | 0;
      hg.fillStyle = `rgb(${v},${v},${v})`;
      wrap(b.x, b.w, (xx) => hg.fillRect(xx * k + 1.5, y + 1.5, b.w * k - 3, ch * k - 3));
    }
    return { map, normalMap: heightToNormal(hc, 2.4) };
  });
}

/** Gold leaf: 16 x 16 leaves per tile, colour + roughness variation. {map, roughnessMap}. */
export function goldLeafMaps() {
  return cached('goldleaf', () => {
    const S = 512, n = 16, cs = S / n, rnd = mulberry32(777);
    const cells = [];
    for (let j = 0; j < n; j++) for (let i = 0; i < n; i++) cells.push({ i, j, v: rnd(), w: rnd(), r: rnd() });
    const fill = (g, c) => {
      const x = c.i * cs + (c.j % 2) * cs * 0.5;
      g.fillRect(x, c.j * cs, cs + 1, cs + 1);
      g.fillRect(x - S, c.j * cs, cs + 1, cs + 1);
    };
    const map = canvasTex(S, S, (g) => {
      for (const c of cells) {
        const l = 0.88 + c.v * 0.14;
        g.fillStyle = `rgb(${(255 * l) | 0},${((232 + c.w * 18) * l) | 0},${((196 + c.w * 34) * l) | 0})`;
        fill(g, c);
      }
      g.strokeStyle = 'rgba(120,80,30,0.2)';
      g.lineWidth = 1;
      for (let j = 0; j <= n; j++) {
        g.beginPath();
        g.moveTo(0, j * cs);
        g.lineTo(S, j * cs);
        g.stroke();
      }
    }, { repeat: true });
    const roughnessMap = canvasTex(S, S, (g) => {
      for (const c of cells) {
        const r = (40 + c.r * 75) | 0;
        g.fillStyle = `rgb(${r},${r},${r})`;
        fill(g, c);
      }
    }, { repeat: true, srgb: false });
    return { map, roughnessMap };
  });
}

/** Board-formed concrete with form-tie dots, panel joints and damp streaks; tile 6 m. {map, roughnessMap}. */
export function formConcreteMaps() {
  return cached('formconc', () => {
    const S = 1024, rnd = mulberry32(4242);
    const streaks = [];
    for (let i = 0; i < 95; i++) streaks.push({ x: rnd() * S, w: 2 + rnd() * 12, h: 120 + rnd() * 640, y: rnd() * S, a: 0.05 + rnd() * 0.12 });
    const streak = (g, s, col) => {
      const grd = g.createLinearGradient(0, s.y, 0, s.y + s.h);
      grd.addColorStop(0, col(1));
      grd.addColorStop(1, col(0));
      g.fillStyle = grd;
      g.fillRect(s.x, s.y, s.w, s.h);
      if (s.y + s.h > S) {
        const g2 = g.createLinearGradient(0, s.y - S, 0, s.y - S + s.h);
        g2.addColorStop(0, col(1));
        g2.addColorStop(1, col(0));
        g.fillStyle = g2;
        g.fillRect(s.x, s.y - S, s.w, s.h);
      }
    };
    const map = canvasTex(S, S, (g) => {
      g.fillStyle = '#e4e6e8';
      g.fillRect(0, 0, S, S);
      for (let i = 0; i < 90; i++) {
        const x = rnd() * S, y = rnd() * S, r = 60 + rnd() * 260, dark = rnd() < 0.6;
        for (const ox of [-S, 0, S]) for (const oy of [-S, 0, S]) {
          const gr = g.createRadialGradient(x + ox, y + oy, 0, x + ox, y + oy, r);
          gr.addColorStop(0, dark ? 'rgba(120,124,130,0.07)' : 'rgba(255,255,255,0.07)');
          gr.addColorStop(1, 'rgba(128,128,128,0)');
          g.fillStyle = gr;
          g.fillRect(x + ox - r, y + oy - r, r * 2, r * 2);
        }
      }
      // horizontal lift lines (one every 1.2 m at 6 m per tile) and faint board grain
      for (let j = 0; j < 5; j++) {
        g.fillStyle = 'rgba(80,84,92,0.3)';
        g.fillRect(0, (j * S) / 5, S, 3);
        g.fillStyle = 'rgba(255,255,255,0.14)';
        g.fillRect(0, (j * S) / 5 + 3, S, 2);
        // slight tone shift per pour
        g.fillStyle = `rgba(${rnd() < 0.5 ? '120,124,132' : '255,255,255'},${0.03 + rnd() * 0.04})`;
        g.fillRect(0, (j * S) / 5 + 5, S, S / 5 - 5);
      }
      // vertical formwork panel joints (1.5 m) and tie holes on a 0.6 m grid
      for (let i = 0; i < 4; i++) {
        g.fillStyle = 'rgba(90,94,100,0.14)';
        g.fillRect((i * S) / 4, 0, 2, S);
      }
      for (let i = 0; i < 10; i++) for (let j = 0; j < 10; j++) {
        g.fillStyle = 'rgba(70,72,78,0.28)';
        g.beginPath();
        g.arc(((i + 0.5) * S) / 10, ((j + 0.5) * S) / 10, 2.6, 0, Math.PI * 2);
        g.fill();
      }
      for (let y = 0; y < S; y += 9 + rnd() * 8) {
        g.fillStyle = `rgba(110,112,118,${0.015 + rnd() * 0.025})`;
        g.fillRect(0, y, S, 1 + rnd() * 2);
      }
      for (const s of streaks) streak(g, s, (k) => `rgba(60,64,70,${s.a * k})`);
      for (let i = 0; i < 12000; i++) {
        g.fillStyle = rnd() < 0.5 ? 'rgba(40,40,45,0.07)' : 'rgba(255,255,255,0.08)';
        g.fillRect(rnd() * S, rnd() * S, 1 + rnd() * 2, 1 + rnd() * 2);
      }
    }, { repeat: true });
    const roughnessMap = canvasTex(S, S, (g) => {
      g.fillStyle = 'rgb(205,205,205)';
      g.fillRect(0, 0, S, S);
      for (const s of streaks) streak(g, s, (k) => `rgba(70,70,70,${0.9 * k})`);
    }, { repeat: true, srgb: false });
    // grooves: lift lines, panel joints, tie holes
    const N = 512, k = N / S;
    const hc = document.createElement('canvas');
    hc.width = hc.height = N;
    const hg = hc.getContext('2d');
    hg.fillStyle = '#fff';
    hg.fillRect(0, 0, N, N);
    hg.fillStyle = '#555';
    for (let j = 0; j < 5; j++) hg.fillRect(0, ((j * S) / 5) * k, N, 2);
    hg.fillStyle = '#999';
    for (let i = 0; i < 4; i++) hg.fillRect(((i * S) / 4) * k, 0, 1, N);
    hg.fillStyle = '#444';
    for (let i = 0; i < 10; i++) for (let j = 0; j < 10; j++) hg.fillRect((((i + 0.5) * S) / 10) * k - 1, (((j + 0.5) * S) / 10) * k - 1, 2, 2);
    return { map, roughnessMap, normalMap: heightToNormal(hc, 1.8) };
  });
}

/** Column flutes for a shaft whose u runs 0..1 around: n scooped flutes separated by fillets.
 * Mipmapped normal + AO-darkened albedo, so fluting filters cleanly with distance (no moire). */
export function fluteMaps(n) {
  return cached(`flutes:${n}`, () => {
    const W = 1024, H = 8;
    const prof = (x) => {
      const f = ((x / W) * n) % 1;
      const q = (f - 0.5) / 0.37;
      return Math.abs(q) >= 1 ? 0 : Math.sqrt(1 - q * q);
    };
    const map = canvasTex(W, H, (g) => {
      for (let x = 0; x < W; x++) {
        const d = prof(x + 0.5);
        const v = (255 * (1 - 0.34 * d * d)) | 0;
        g.fillStyle = `rgb(${v},${v},${v})`;
        g.fillRect(x, 0, 1, H);
      }
    }, { repeat: true });
    const hc = document.createElement('canvas');
    hc.width = W;
    hc.height = H;
    const hg = hc.getContext('2d');
    for (let x = 0; x < W; x++) {
      const v = (255 * (1 - prof(x + 0.5))) | 0;
      hg.fillStyle = `rgb(${v},${v},${v})`;
      hg.fillRect(x, 0, 1, H);
    }
    return { map, normalMap: heightToNormal(hc, 7) };
  });
}

/** Carved inscription band: names spaced across n equal bays, engraved (V-cut) via a blurred
 * height map -> normal map, letters slightly darker in the albedo (shadowed cut). {map, normalMap} */
export function carvedTextMaps(names, { w = 4096, h = 160, base = '#ece6da', ink = '#a39a8a', fill = 0.8 } = {}) {
  return cached(`carved:${names.join(',')}:${w}x${h}`, () => {
    const n = names.length, bw = w / n;
    const rnd = mulberry32(names.length * 131 + w);
    const drawText = (g, color, dy = 0) => {
      g.font = font(Math.round(h * 0.64));
      g.textAlign = 'center';
      g.textBaseline = 'middle';
      g.fillStyle = color;
      for (let i = 0; i < n; i++) {
        const tw = g.measureText(names[i]).width;
        // one letterform for every panel: long names get smaller (a little condensed), short ones are not stretched
        const fit = (bw * fill) / tw, sx = Math.min(1.0, fit), sy = Math.min(1, Math.max(sx, 0.8));
        g.save();
        g.translate((i + 0.5) * bw, h * 0.54 + dy);
        g.scale(sx, sy);
        g.fillText(names[i], 0, 0);
        g.restore();
      }
    };
    const map = canvasTex(w, h, (g) => {
      g.fillStyle = base;
      g.fillRect(0, 0, w, h);
      for (let i = 0; i < 9000; i++) {
        g.fillStyle = rnd() < 0.5 ? 'rgba(90,80,70,0.07)' : 'rgba(255,255,255,0.08)';
        g.fillRect(rnd() * w, rnd() * h, 1 + rnd() * 3, 1 + rnd() * 2);
      }
      drawText(g, ink);
      drawText(g, 'rgba(40,34,28,0.45)', -2);
      drawText(g, 'rgba(255,252,244,0.35)', 2.5);
      drawText(g, ink);
    });
    const hc = document.createElement('canvas');
    hc.width = w;
    hc.height = h;
    const hg = hc.getContext('2d');
    hg.fillStyle = '#fff';
    hg.fillRect(0, 0, w, h);
    hg.filter = 'blur(1.4px)';
    drawText(hg, '#000');
    return { map, normalMap: heightToNormal(hc, 2.6) };
  });
}

/** Soft occlusion gradient (black, alpha 1 at the top edge falling to 0 at the bottom) for crease
 * darkening under cornices, entablatures and at contact lines. */
export function aoGradient() {
  return cached('aograd', () => canvasTex(4, 128, (g, w, h) => {
    const img = g.createImageData(w, h);
    for (let y = 0; y < h; y++) {
      const t = 1 - y / (h - 1);
      const a = Math.round(255 * Math.pow(t, 2.2));
      for (let x = 0; x < w; x++) {
        const i = (y * w + x) * 4;
        img.data[i] = img.data[i + 1] = img.data[i + 2] = 0;
        img.data[i + 3] = a;
      }
    }
    g.putImageData(img, 0, 0);
  }, { mips: true }));
}

/** Dome shell stone: 8 courses x 4 staggered blocks per tile, very low-contrast joints and per-block
 * tone (a subtle panel pattern, not an "igloo"). Multiply with the material colour. {map, normalMap} */
export function domeStoneMaps() {
  return cached('domestone', () => {
    const S = 1024, courses = 8, per = 4, ch = S / courses, bw = S / per, J = 3;
    const rnd = mulberry32(4242);
    const blocks = [];
    for (let r = 0; r < courses; r++) {
      const off = (r % 2) * bw * 0.5 + (rnd() - 0.5) * bw * 0.2;
      for (let i = -1; i <= per; i++) blocks.push({ x: off + i * bw, r, v: rnd() });
    }
    const map = canvasTex(S, S, (g) => {
      g.fillStyle = '#c9c4ba';
      g.fillRect(0, 0, S, S);
      for (const b of blocks) {
        const v = 236 + b.v * 14;
        g.fillStyle = `rgb(${v | 0},${(v - 3) | 0},${(v - 8) | 0})`;
        g.fillRect(b.x + J / 2, b.r * ch + J / 2, bw - J, ch - J);
        g.fillStyle = 'rgba(80,70,60,0.06)';
        g.fillRect(b.x + J / 2, b.r * ch + ch - J / 2 - 6, bw - J, 6);
      }
      for (let i = 0; i < 9000; i++) {
        g.fillStyle = rnd() < 0.5 ? 'rgba(90,80,70,0.05)' : 'rgba(255,255,255,0.06)';
        g.fillRect(rnd() * S, rnd() * S, 1 + rnd() * 3, 1 + rnd() * 2);
      }
    }, { repeat: true });
    const N = 512, k = N / S;
    const hc = document.createElement('canvas');
    hc.width = hc.height = N;
    const hg = hc.getContext('2d');
    hg.fillStyle = '#000';
    hg.fillRect(0, 0, N, N);
    hg.fillStyle = '#d8d8d8';
    for (const b of blocks) hg.fillRect(b.x * k + 1, b.r * ch * k + 1, bw * k - 2, ch * k - 2);
    return { map, normalMap: heightToNormal(hc, 1.6) };
  });
}

/** Flag cloth. kind 'us' = stars and stripes (public-domain national flag, stars as small dots);
 * 'state' = generic white state flag with a blue shield and a gold figure silhouette. */
export function flagTexture(kind) {
  return cached(`flag:${kind}`, () => canvasTex(256, 160, (g, w, h) => {
    if (kind === 'us') {
      for (let i = 0; i < 13; i++) {
        g.fillStyle = i % 2 ? '#f4f1ea' : '#b3202e';
        g.fillRect(0, (i * h) / 13, w, h / 13 + 1);
      }
      const cw = w * 0.4, ch = (h * 7) / 13;
      g.fillStyle = '#2a3266';
      g.fillRect(0, 0, cw, ch);
      g.fillStyle = '#f4f1ea';
      for (let r = 0; r < 9; r++) {
        const n = r % 2 ? 5 : 6;
        for (let c = 0; c < n; c++) {
          g.beginPath();
          g.arc(((c + (r % 2 ? 1 : 0.5)) * cw) / 6.2 + 1, ((r + 0.7) * ch) / 9.6, 2.1, 0, Math.PI * 2);
          g.fill();
        }
      }
    } else {
      g.fillStyle = '#f2efe8';
      g.fillRect(0, 0, w, h);
      const cx = w / 2, cy = h / 2;
      g.fillStyle = '#2b4c8c';
      g.beginPath();
      g.moveTo(cx - 34, cy - 44);
      g.lineTo(cx + 34, cy - 44);
      g.lineTo(cx + 34, cy + 6);
      g.quadraticCurveTo(cx + 30, cy + 34, cx, cy + 50);
      g.quadraticCurveTo(cx - 30, cy + 34, cx - 34, cy + 6);
      g.closePath();
      g.fill();
      g.fillStyle = '#d9b44a';
      g.fillRect(cx - 4, cy - 30, 8, 46);
      g.beginPath();
      g.arc(cx, cy - 34, 6, 0, Math.PI * 2);
      g.fill();
      g.fillRect(cx - 16, cy - 16, 32, 5);
    }
    // cloth folds: soft vertical shading bands
    for (let x = 0; x < w; x += 2) {
      const k = 0.5 + 0.5 * Math.sin(x * 0.07 + 0.6);
      g.fillStyle = `rgba(0,0,0,${0.12 * k})`;
      g.fillRect(x, 0, 2, h);
    }
  }));
}

/** Gilded copper sheathing, one tile = one dome gore: 8 x 3 staggered sheets with standing seams,
 * per-sheet tone and burnish (roughness), faint leaf squares and dull blotches, so the highlight
 * breaks up instead of sliding over a smooth shell. {map, roughnessMap, normalMap}. */
export function gildMaps() {
  return cached('gild', () => {
    const S = 1024, nx = 8, ny = 3, cw = S / nx, ch = S / ny, rnd = mulberry32(5151);
    const sheets = [];
    for (let j = 0; j < ny; j++) {
      const off = (j % 2) * cw * 0.5;
      for (let i = -1; i <= nx; i++) sheets.push({ x: i * cw + off, y: j * ch, v: rnd(), w: rnd(), r: rnd() });
    }
    const blots = [];
    for (let i = 0; i < 70; i++) blots.push({ x: rnd() * S, y: rnd() * S, r: 12 + rnd() * 60, a: rnd() });
    const leaf = S / 64;
    const map = canvasTex(S, S, (g) => {
      for (const s of sheets) {
        const l = 0.84 + s.v * 0.2;
        g.fillStyle = `rgb(${(255 * l) | 0},${((214 + s.w * 30) * l) | 0},${((150 + s.w * 48) * l) | 0})`;
        g.fillRect(s.x, s.y, cw + 1, ch + 1);
      }
      // individual leaves: faint squares, a few slightly brighter or redder
      for (let y = 0; y < S; y += leaf) {
        for (let x = 0; x < S; x += leaf) {
          const v = rnd();
          if (v < 0.3) g.fillStyle = 'rgba(120,70,20,0.06)';
          else if (v > 0.86) g.fillStyle = 'rgba(255,245,210,0.08)';
          else continue;
          g.fillRect(x, y, leaf, leaf);
        }
      }
      for (const b of blots) {
        const grd = g.createRadialGradient(b.x, b.y, 0, b.x, b.y, b.r);
        grd.addColorStop(0, `rgba(110,70,25,${0.05 + b.a * 0.09})`);
        grd.addColorStop(1, 'rgba(110,70,25,0)');
        g.fillStyle = grd;
        g.fillRect(b.x - b.r, b.y - b.r, b.r * 2, b.r * 2);
      }
      // standing seams: dark crease with a bright lip; vertical seams every sheet, laps between rows
      for (const s of sheets) {
        g.fillStyle = 'rgba(90,55,15,0.55)';
        g.fillRect(s.x - 1, s.y, 3, ch);
        g.fillStyle = 'rgba(255,240,200,0.35)';
        g.fillRect(s.x + 2, s.y, 2, ch);
      }
      for (let j = 0; j <= ny; j++) {
        g.fillStyle = 'rgba(90,55,15,0.4)';
        g.fillRect(0, j * ch - 2, S, 3);
      }
    }, { repeat: true });
    const roughnessMap = canvasTex(S, S, (g) => {
      for (const s of sheets) {
        const r = (34 + s.r * 70) | 0;
        g.fillStyle = `rgb(${r},${r},${r})`;
        g.fillRect(s.x, s.y, cw + 1, ch + 1);
      }
      for (const b of blots) {
        const grd = g.createRadialGradient(b.x, b.y, 0, b.x, b.y, b.r);
        grd.addColorStop(0, `rgba(170,170,170,${0.25 + b.a * 0.35})`);
        grd.addColorStop(1, 'rgba(170,170,170,0)');
        g.fillStyle = grd;
        g.fillRect(b.x - b.r, b.y - b.r, b.r * 2, b.r * 2);
      }
      for (let i = 0; i < 6000; i++) {
        const v = (rnd() * 120) | 0;
        g.fillStyle = `rgba(${v},${v},${v},0.25)`;
        g.fillRect(rnd() * S, rnd() * S, leaf, leaf);
      }
    }, { repeat: true, srgb: false });
    const N = 512, k = N / S;
    const hc = document.createElement('canvas');
    hc.width = hc.height = N;
    const hg = hc.getContext('2d');
    hg.fillStyle = '#808080';
    hg.fillRect(0, 0, N, N);
    hg.fillStyle = '#e8e8e8';
    for (const s of sheets) hg.fillRect(s.x * k - 1, s.y * k, 2, ch * k);
    hg.fillStyle = '#5a5a5a';
    for (let j = 0; j <= ny; j++) hg.fillRect(0, j * ch * k - 1, N, 2);
    return { map, roughnessMap, normalMap: heightToNormal(hc, 2.2) };
  });
}

/** Wash-down staining: separate drips hanging below a ledge (sills, cornices, copings), each with a
 * soft head a little below the edge, its own width, length and strength, tapering as it runs, over
 * a faint broken soot line that feathers in from the edge (no ruler-straight top). Alpha only
 * (black), tile 4 m wide, repeats horizontally. */
export function streakTex() {
  return cached('streaks2', () => canvasTex(256, 128, (g, w, h) => {
    const rnd = mulberry32(3131);
    const ss = (a, b, x) => { const t = Math.min(1, Math.max(0, (x - a) / (b - a))); return t * t * (3 - 2 * t); };
    const col = new Float32Array(w * h);
    // drip points come in loose clusters (joints and sill ends shed water together)
    const centres = [];
    for (let c = 0; c < 9; c++) centres.push(rnd() * w);
    for (let s = 0; s < 44; s++) {
      const x0 = centres[s % centres.length] + (rnd() - 0.5) * 26;
      const wd = 1.4 + rnd() * 6, len = 0.18 + rnd() * 0.8, a = 0.2 + rnd() * 0.8;
      const s0 = rnd() * 0.09, ramp = 0.03 + rnd() * 0.06, wob = rnd() * 6.28;
      for (let y = 0; y < h; y++) {
        const t = y / (h - 1);
        if (t > s0 + len) break;
        const head = ss(s0 - ramp, s0 + ramp, t);
        const u = Math.max(0, (t - s0) / len);
        const fall = Math.pow(1 - u, 1.5);
        const ww = wd * (1 - 0.45 * u);
        const xc = x0 + Math.sin(t * 9 + wob) * 1.2;
        for (let dx = -Math.ceil(ww * 1.6); dx <= Math.ceil(ww * 1.6); dx++) {
          const x = (Math.round(xc + dx) + w * 4) % w;
          const e = Math.exp(-((dx + Math.round(xc) - xc) ** 2) / (ww * ww * 0.35));
          col[y * w + x] = Math.max(col[y * w + x], a * head * fall * e);
        }
      }
    }
    // faint soot line along the ledge, broken up along its length (periodic noise so it tiles)
    const ph = [rnd() * 6.28, rnd() * 6.28, rnd() * 6.28];
    const img = g.createImageData(w, h);
    for (let y = 0; y < h; y++) {
      const t = y / (h - 1);
      const band = ss(0.0, 0.05, t) * (1 - ss(0.04, 0.28, t));
      for (let x = 0; x < w; x++) {
        const v = x / w * Math.PI * 2;
        const n = 0.5 + 0.22 * Math.sin(3 * v + ph[0]) + 0.17 * Math.sin(7 * v + ph[1]) + 0.11 * Math.sin(13 * v + ph[2]);
        const top = 0.16 * band * Math.max(0, Math.min(1, n));
        const i = (y * w + x) * 4;
        img.data[i] = img.data[i + 1] = img.data[i + 2] = 0;
        img.data[i + 3] = Math.round(255 * Math.min(1, col[y * w + x] * 0.75 + top));
      }
    }
    g.putImageData(img, 0, 0);
  }, { repeat: true, mips: true }));
}

/** Soft occlusion shapes (alpha only, black): 'band' = vertical band dark on the centre line (contact
 * shadow on a wall behind a column), 'blob' = radial (floor contact under columns, statues, posts). */
export function aoShapeTex(kind) {
  return cached('aoshape:' + kind, () => canvasTex(64, 64, (g, w, h) => {
    const img = g.createImageData(w, h);
    for (let y = 0; y < h; y++) {
      for (let x = 0; x < w; x++) {
        const u = (x + 0.5) / w - 0.5, v = (y + 0.5) / h - 0.5;
        let a;
        if (kind === 'band') a = Math.exp(-(u * u) / 0.022) * Math.min(1, (0.5 - Math.abs(v)) * 6);
        else a = Math.exp(-(u * u + v * v) / 0.03);
        const i = (y * w + x) * 4;
        img.data[i] = img.data[i + 1] = img.data[i + 2] = 0;
        img.data[i + 3] = Math.round(255 * Math.max(0, Math.min(1, a)));
      }
    }
    g.putImageData(img, 0, 0);
  }, { mips: true }));
}
