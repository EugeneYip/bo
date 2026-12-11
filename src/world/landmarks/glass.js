import * as THREE from 'three';
import { mulberry32 } from '../../core/rng.js';

// Stained glass for church windows: one canvas per window layout, mapped over the whole opening (the
// stone tracery is real geometry in front of it). Small quarries in lead cames, a coloured border
// down each light, and a column of figurative medallions centred in every light. Used both as the
// albedo (dark, saturated: how stained glass reads from outside by day) and as the emissive map
// (it glows after dark, and a little by day where the sun is behind the glass).

const cache = new Map();

/** lights: centres of the lights as fractions of the window width; seed; palette 'gothic' | 'roman'. */
export function stainedGlass(key, { lights = [0.5], lightW = 0.2, seed = 11, palette = 'gothic', W = 256, H = 512 } = {}) {
  if (cache.has(key)) return cache.get(key);
  const rnd = mulberry32(seed);
  const P = palette === 'roman'
    ? { field: ['#5b2a1c', '#6e3a1e', '#3d2b4e', '#5a4a1e'], med: ['#c8902a', '#2c5f8c', '#8c2424', '#3f7a3a'], border: '#2a4a7c' }
    : { field: ['#1d3270', '#22388a', '#182a5e', '#2a2f7a'], med: ['#a3201e', '#c9952c', '#2f7a3e', '#6a2c7a'], border: '#8e1c1c' };
  const c = document.createElement('canvas');
  c.width = W;
  c.height = H;
  const g = c.getContext('2d');
  g.fillStyle = '#121212';
  g.fillRect(0, 0, W, H);
  // quarries (lead lines 2 px)
  const qw = 12, qh = 15;
  for (let y = 0; y < H; y += qh) {
    for (let x = 0; x < W; x += qw) {
      const f = P.field[Math.floor(rnd() * P.field.length)];
      g.fillStyle = f;
      g.fillRect(x + 1, y + 1, qw - 2, qh - 2);
      const l = rnd();
      if (l > 0.82) {
        g.fillStyle = `rgba(255,255,255,${0.06 + 0.1 * rnd()})`;
        g.fillRect(x + 1, y + 1, qw - 2, qh - 2);
      } else if (l < 0.2) {
        g.fillStyle = 'rgba(0,0,0,0.25)';
        g.fillRect(x + 1, y + 1, qw - 2, qh - 2);
      }
    }
  }
  // per light: border strips and a column of medallions
  for (const lu of lights) {
    const cx = lu * W, hw = (lightW * W) / 2;
    for (const sx of [-1, 1]) {
      const bx = cx + sx * (hw - 5);
      for (let y = 0; y < H; y += 9) {
        g.fillStyle = (y / 9) % 2 ? P.border : '#c9a43a';
        g.fillRect(bx - 3, y + 1, 6, 7);
      }
    }
    const r = Math.min(hw - 9, 30);
    for (let y = H * 0.16; y < H * 0.92; y += r * 2.6) {
      const col = P.med[Math.floor(rnd() * P.med.length)];
      g.fillStyle = '#121212';
      g.beginPath();
      g.arc(cx, y, r + 2, 0, Math.PI * 2);
      g.fill();
      g.fillStyle = col;
      g.beginPath();
      g.arc(cx, y, r, 0, Math.PI * 2);
      g.fill();
      // a figure in the medallion: robe, head, halo (simple, abstract)
      g.fillStyle = P.med[(P.med.indexOf(col) + 1) % P.med.length];
      g.beginPath();
      g.moveTo(cx - r * 0.42, y + r * 0.72);
      g.lineTo(cx + r * 0.42, y + r * 0.72);
      g.lineTo(cx + r * 0.16, y - r * 0.12);
      g.lineTo(cx - r * 0.16, y - r * 0.12);
      g.closePath();
      g.fill();
      g.fillStyle = '#e6cfa0';
      g.beginPath();
      g.arc(cx, y - r * 0.3, r * 0.17, 0, Math.PI * 2);
      g.fill();
      g.strokeStyle = '#e0b440';
      g.lineWidth = 2;
      g.beginPath();
      g.arc(cx, y - r * 0.3, r * 0.27, 0, Math.PI * 2);
      g.stroke();
      g.strokeStyle = '#121212';
      g.lineWidth = 2;
      g.beginPath();
      g.moveTo(cx - r, y);
      g.lineTo(cx - r * 0.45, y);
      g.moveTo(cx + r * 0.45, y);
      g.lineTo(cx + r, y);
      g.stroke();
    }
  }
  // the head of the window: radiating colour
  const gr = g.createRadialGradient(W / 2, H * 0.12, 4, W / 2, H * 0.12, W * 0.45);
  gr.addColorStop(0, 'rgba(230,180,60,0.45)');
  gr.addColorStop(1, 'rgba(230,180,60,0)');
  g.fillStyle = gr;
  g.fillRect(0, 0, W, H * 0.35);
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  t.anisotropy = 8;
  cache.set(key, t);
  return t;
}

/** Register a stained-glass window material on lib L (name), from a stainedGlass() layout. */
export function stainedMaterial(L, name, key, opts) {
  const tex = stainedGlass(key, opts);
  return L.define(name, { mapTex: tex, emissiveMap: tex, emissive: 0xffffff, emIntensity: 1.6, emDay: 0.22, color: 0xffffff, rough: 0.14, metal: 0.3, envBoost: 0.9, uv: 'keep', vertexColors: false, macro: 0 });
}

/** Clear window glass (dark interior, sky reflection rising toward grazing) and dark sash paint. */
export function windowMaterials(L) {
  L.define('lm_winGlass', { color: 0x262c31, rough: 0.05, metal: 0.12, envBoost: 1.6, macro: 0, uv: 'keep' });
  L.define('lm_sash', { color: 0x221f1b, rough: 0.55, metal: 0.2, macro: 0.04 });
}

/**
 * Glazed sash window set back in a wall() opening hl: a glass pane (per-window tone) behind real
 * frame members: stiles, rails, a meeting rail, glazing bars (cols x rows per sash) and a transom at
 * the springing of an arched head. o: recess, cols, rows, frame (material), glass (material).
 */
export function sashWindow(b, hl, openingPath, o = {}) {
  windowMaterials(b.lib);
  const recess = o.recess ?? 0.4;
  const fr = o.frame || 'lm_sash';
  const z = -recess;
  const tone = 0.75 + b.rand() * 0.7;
  b.pane(openingPath(hl, true), o.glass || 'lm_winGlass', { z, uvRect: [0, 0, 1, 1], tint: new THREE.Color(tone, tone, tone * 1.04), ao: false });
  const spring = hl.arch === true ? hl.y + hl.h - hl.w / 2 : hl.arch === 'seg' ? hl.y + hl.h - hl.w * 0.18 : hl.y + hl.h;
  const fw = o.fw ?? 0.09, bw = o.bw ?? 0.04, d = 0.06;
  b.inTier(o.tier || 'mid', () => {
    for (const s of [-1, 1]) b.box(fw, spring - hl.y, d, fr, { x: hl.x + s * (hl.w / 2 - fw / 2), y0: hl.y, z: z + d / 2 });
    b.box(hl.w, fw * 1.2, d, fr, { x: hl.x, y0: hl.y, z: z + d / 2 });
    b.box(hl.w, fw, d, fr, { x: hl.x, y0: spring - (hl.arch ? fw / 2 : fw), z: z + d / 2 });
    const mid = hl.y + (spring - hl.y) * 0.5;
    b.box(hl.w, fw * 0.9, d * 1.4, fr, { x: hl.x, y0: mid - fw * 0.45, z: z + d * 0.7 });
    const cols = o.cols ?? 2, rows = o.rows ?? 2;
    for (const [y0, y1] of [[hl.y, mid], [mid, spring]]) {
      for (let c = 1; c < cols; c++) b.box(bw, y1 - y0, d * 0.8, fr, { x: hl.x - hl.w / 2 + (hl.w * c) / cols, y0, z: z + d * 0.4 });
      for (let r = 1; r < rows; r++) b.box(hl.w, bw, d * 0.8, fr, { x: hl.x, y0: y0 + ((y1 - y0) * r) / rows - bw / 2, z: z + d * 0.4 });
    }
    if (hl.arch === true && o.fan !== false) {
      // glazing bars radiating in the round head
      const hr = hl.w / 2;
      for (const a of [-0.6, 0, 0.6]) b.box(bw, hr * 0.95, d * 0.8, fr, { x: hl.x + Math.sin(a) * hr * 0.48, y: spring + Math.cos(a) * hr * 0.48, z: z + d * 0.4, rz: -a });
    }
  });
  if (o.aoTop !== false) b.aoStrip(hl.w + 0.1, Math.min(1.2, hl.h * 0.3), { x: hl.x, y: hl.y + hl.h, z: z + 0.08, k: o.aoTop ?? 0.5 });
}
