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
            gr.addColorStop(0, '#7f93a8');
            gr.addColorStop(0.45, '#4a5a6c');
            gr.addColorStop(1, '#1f2832');
          }
          g.fillStyle = gr;
          g.fillRect(gx, gy, gw, gh);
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
          g.fillStyle = '#1c1c1c';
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
  return cached('patina', () =>
    canvasTex(
      256,
      256,
      (g, w, h) => {
        const rnd = mulberry32(31);
        g.fillStyle = '#76ae9c';
        g.fillRect(0, 0, w, h);
        for (let i = 0; i < 260; i++) {
          const x = rnd() * w, y = rnd() * h, len = 20 + rnd() * 90;
          const c = rnd();
          g.strokeStyle = c < 0.5 ? `rgba(70,120,105,${0.15 + rnd() * 0.2})` : c < 0.8 ? `rgba(150,200,185,${0.12 + rnd() * 0.15})` : `rgba(60,70,60,${0.1 + rnd() * 0.12})`;
          g.lineWidth = 1 + rnd() * 4;
          g.beginPath();
          g.moveTo(x, y);
          g.lineTo(x + (rnd() - 0.5) * 4, y + len);
          g.stroke();
          g.beginPath();
          g.moveTo(x, y - h);
          g.lineTo(x, y - h + len);
          g.stroke();
        }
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
