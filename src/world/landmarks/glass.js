import * as THREE from 'three';
import { mulberry32 } from '../../core/rng.js';

// Stained glass for church windows. One canvas holds `variants` designs side by side (pick one per
// window with variantRect), each mapped over the whole opening; the stone tracery is real geometry in
// front of it. Every light gets its own design (a canopied standing figure, a column of medallions of
// mixed shapes, or grisaille), all in lead cames with iron saddle bars, the edges of each light
// shaded by the reveal. Colours are deep and muted: by day, from outside, stained glass reads dark
// with hints of colour (the albedo); the same canvas is the emissive map, faint by day and glowing
// after dark.

const cache = new Map();

const PALETTES = {
  gothic: {
    field: ['#1c2747', '#202d52', '#1a2340', '#24284a'],
    alt: ['#4a1a1c', '#521f1f'],
    robe: ['#5a1d1f', '#1f3058', '#284a2e', '#3c2a4c', '#6a5422'],
    gold: '#7c6630',
    white: '#7d847c',
    flesh: '#8c7464',
    gris: ['#6f776d', '#67705f', '#747a6c'],
  },
  roman: {
    // opalescent glass: amber, olive, plum, opal
    field: ['#4a3a24', '#3e3420', '#433a2a', '#3a3226'],
    alt: ['#3a2a3c', '#2c3a3a'],
    robe: ['#6a3a1e', '#2c4658', '#4a5a2a', '#5a2a34', '#7a6228'],
    gold: '#86682c',
    white: '#857f70',
    flesh: '#8e7662',
    gris: ['#6e6a58', '#74705c', '#66644f'],
  },
  jewel: {
    // pot-metal glass at its deepest: cobalt and ruby grounds, emerald, violet, a dark amber canopy
    // (no pale glass to blow out against the sky)
    field: ['#121d48', '#16245a', '#0f183c', '#1a1d4a'],
    alt: ['#58121a', '#64181a'],
    robe: ['#6c141c', '#182a68', '#1a4a2a', '#3c1e58', '#7a5812'],
    gold: '#86661e',
    white: '#5c5a4c',
    canopy: '#5a4420',
    flesh: '#86664e',
    gris: ['#4e5a4c', '#4a5444', '#56584a'],
  },
};

/** Sub-rectangle of the canvas for variant i of n (pass as a pane's uvRect). */
export const variantRect = (i, n) => [(i % n) / n, 0, ((i % n) + 1) / n, 1];

/**
 * lights: centres of the lights as fractions of the window width; lightW: width of a light (fraction);
 * seed; palette 'gothic' | 'roman'; variants: designs side by side in one canvas; roundels: rosettes
 * behind tracery foils [{u, v, ru, rv, lobes, rot}] (centre and radii as fractions of the window).
 */
export function stainedGlass(key, { lights = [0.5], lightW = 0.2, seed = 11, palette = 'gothic', variants = 1, W = 256, H = 512, roundels = [], kinds = null, lightV = null, res = 1, label = null, antique = false, glow = true, came = 1 } = {}) {
  // kinds: design per light (0 canopied figure, 1 medallions, 2 grisaille), cycled; default random.
  // lightV: [bottom, top] of the lights as fractions of the window height (the rest is tracery
  // head): figures and medallions are laid out inside it, all lights on the same lines.
  // res: canvas resolution multiple (sharper cames); label: inscription band colour;
  // antique: streaky hand-made glass and a light that varies across the window (glow: false keeps
  // the streaks without the daylight blooms); came: lead width multiple
  if (cache.has(key)) return cache.get(key);
  const rnd = mulberry32(seed);
  const P = PALETTES[palette] || PALETTES.gothic;
  const pick = (a) => a[Math.floor(rnd() * a.length)];
  const c = document.createElement('canvas');
  c.width = W * variants * res;
  c.height = H * res;
  const g = c.getContext('2d');
  g.scale(res, res);
  const LY0 = lightV ? H * (1 - lightV[1]) : 0, LY1 = lightV ? H * (1 - lightV[0]) : H, LH = LY1 - LY0;
  const figTop = LY0 + LH * 0.08, figBot = LY0 + LH * 0.84;
  const LEAD = '#0b0b0b';
  const poly = (pts, fill, lw = 1.6) => {
    g.beginPath();
    g.moveTo(pts[0][0], pts[0][1]);
    for (let i = 1; i < pts.length; i++) g.lineTo(pts[i][0], pts[i][1]);
    g.closePath();
    g.fillStyle = fill;
    g.fill();
    g.strokeStyle = LEAD;
    g.lineWidth = lw * came;
    g.stroke();
  };
  const disc = (x, y, r, fill, lw = 1.6) => {
    g.beginPath();
    g.arc(x, y, r, 0, Math.PI * 2);
    g.fillStyle = fill;
    g.fill();
    g.strokeStyle = LEAD;
    g.lineWidth = lw * came;
    g.stroke();
  };
  // slight per-piece tone variation (hand-made glass)
  const vary = (hex, k = 0.12) => {
    const n = parseInt(hex.slice(1), 16);
    const f = 1 + (rnd() - 0.5) * 2 * k;
    const ch = (s) => Math.max(0, Math.min(255, Math.round(((n >> s) & 255) * f)));
    return `rgb(${ch(16)},${ch(8)},${ch(0)})`;
  };
  // lozenge quarries over a region
  const quarries = (x0, y0, x1, y1, cols, qw, qh) => {
    for (let j = -1, y = y0 - qh / 2; y < y1 + qh; j++, y += qh / 2) {
      for (let x = x0 + (j & 1 ? qw / 2 : 0) - qw; x < x1 + qw; x += qw) {
        poly([[x, y - qh / 2], [x + qw / 2, y], [x, y + qh / 2], [x - qw / 2, y]], vary(pick(cols)), 1.1);
      }
    }
  };
  for (let v = 0; v < variants; v++) {
    const X = v * W;
    g.save();
    g.beginPath();
    g.rect(X, 0, W, H);
    g.clip();
    // tracery lights and spandrels: small jewel pieces
    quarries(X, 0, X + W, H, [...P.field, ...P.alt], 14, 18);
    lights.forEach((lu, li) => {
      const cx = X + lu * W, hw = (lightW * W) / 2;
      const x0 = cx - hw, x1 = cx + hw;
      g.save();
      g.beginPath();
      g.rect(x0, 0, x1 - x0, H);
      g.clip();
      const kind = kinds ? kinds[(li + v * lights.length) % kinds.length] : (Math.floor(rnd() * 3) + li + v) % 3;
      if (kind === 2) {
        // grisaille: pale lozenges, a coloured border and a few bosses
        quarries(x0, 0, x1, H, P.gris, Math.max(10, hw * 0.55), Math.max(14, hw * 0.75));
        for (let y = H * 0.2; y < H * 0.9; y += hw * 2.2) disc(cx, y, hw * 0.32, vary(pick(P.robe)));
      } else {
        // diapered ground in alternating colours
        const ground = rnd() < 0.5 ? P.field : P.alt;
        quarries(x0, 0, x1, H, ground, Math.max(9, hw * 0.4), Math.max(12, hw * 0.52));
        if (kind === 0) {
          // a standing figure under a canopy, on a pedestal with an inscription band
          const top = lightV ? figTop : H * (0.14 + rnd() * 0.05), bot = lightV ? figBot : H * (0.8 + rnd() * 0.06), fh = bot - top;
          const can = top + fh * 0.2;
          poly([[x0 + 3, can], [cx, top - fh * 0.05], [x1 - 3, can]], vary(P.canopy || P.white, 0.08));
          for (const s of [-1, 1]) poly([[cx + s * hw * 0.62, can], [cx + s * hw * 0.5, top], [cx + s * hw * 0.38, can]], vary(P.gold, 0.08), 1.2);
          const robe = pick(P.robe), mantle = pick(P.robe);
          poly([[cx - hw * 0.5, bot], [cx + hw * 0.5, bot], [cx + hw * 0.2, can + fh * 0.2], [cx - hw * 0.2, can + fh * 0.2]], vary(robe));
          poly([[cx - hw * 0.44, bot - fh * 0.12], [cx - hw * 0.05, bot - fh * 0.3], [cx + hw * 0.24, can + fh * 0.24], [cx - hw * 0.22, can + fh * 0.22]], vary(mantle));
          disc(cx, can + fh * 0.12, hw * 0.38, vary(P.gold, 0.06));
          disc(cx, can + fh * 0.12, hw * 0.22, vary(P.flesh, 0.06));
          poly([[x0 + 2, bot], [x1 - 2, bot], [x1 - 2, bot + fh * 0.07], [x0 + 2, bot + fh * 0.07]], vary(label || P.white, 0.06));
          g.strokeStyle = label ? 'rgba(40,16,10,0.85)' : 'rgba(10,10,10,0.7)';
          g.lineWidth = 1;
          for (let x = x0 + 6; x < x1 - 6; x += 5) {
            g.beginPath();
            g.moveTo(x, bot + fh * 0.025);
            g.lineTo(x + 2, bot + fh * 0.045);
            g.stroke();
          }
          if (label) {
            // a ruby border round the inscription and a quarry base under it
            g.strokeStyle = '#4a1418';
            g.lineWidth = 2;
            g.strokeRect(x0 + 3, bot + 1, x1 - x0 - 6, fh * 0.07 - 2);
          }
        } else {
          // medallions of mixed shapes with simple scenes
          const r = Math.min(hw * 0.78, 34);
          let s = lightV ? 0 : Math.floor(rnd() * 3);
          const my0 = lightV ? LY0 + LH * 0.12 : H * 0.2, my1 = lightV ? LY1 - r : H * 0.9;
          for (let y = my0; y < my1; y += r * 2.5, s++) {
            const fill = vary(pick(P.robe)), inner = vary(pick(P.robe));
            if (s % 3 === 0) disc(cx, y, r, fill);
            else if (s % 3 === 1) poly([[cx, y - r * 1.1], [cx + r, y], [cx, y + r * 1.1], [cx - r, y]], fill);
            else for (const [dx, dy] of [[0, -0.45], [0.45, 0], [0, 0.45], [-0.45, 0]]) disc(cx + dx * r, y + dy * r, r * 0.55, fill);
            disc(cx - r * 0.2, y - r * 0.12, r * 0.18, vary(P.flesh, 0.06), 1.2);
            poly([[cx - r * 0.42, y + r * 0.5], [cx, y + r * 0.5], [cx - r * 0.1, y - r * 0.02], [cx - r * 0.3, y - r * 0.02]], inner, 1.2);
            poly([[cx + r * 0.05, y + r * 0.5], [cx + r * 0.45, y + r * 0.5], [cx + r * 0.3, y - r * 0.1]], vary(pick(P.robe)), 1.2);
          }
        }
        // border down each side of the light
        for (const sx of [x0 + 3.5, x1 - 3.5]) for (let y = 0; y < H; y += 10) poly([[sx - 3, y], [sx + 3, y], [sx + 3, y + 10], [sx - 3, y + 10]], vary(y % 20 ? P.gold : pick(P.alt), 0.08), 1);
      }
      // iron saddle bars and the reveal's shade at the jambs
      g.fillStyle = 'rgba(8,8,8,0.9)';
      for (let y = H * 0.12; y < H; y += H * 0.085) g.fillRect(x0, y - 1.2, x1 - x0, 2.4);
      for (const [xa, xb] of [[x0, x0 + hw * 0.5], [x1, x1 - hw * 0.5]]) {
        const sh = g.createLinearGradient(xa, 0, xb, 0);
        sh.addColorStop(0, 'rgba(0,0,0,0.45)');
        sh.addColorStop(1, 'rgba(0,0,0,0)');
        g.fillStyle = sh;
        g.fillRect(Math.min(xa, xb), 0, hw * 0.5, H);
      }
      g.restore();
    });
    if (antique) {
      // hand-made glass: faint vertical streaks and seeds, and the daylight behind the window
      // varying across it (brighter where the sky is open behind, dimmer behind the frame)
      for (let i = 0; i < 90; i++) {
        const x = X + rnd() * W, y = rnd() * H, len = 8 + rnd() * 30;
        g.strokeStyle = rnd() < 0.5 ? 'rgba(255,248,230,0.10)' : 'rgba(0,0,0,0.12)';
        g.lineWidth = 0.6 + rnd() * 1.2;
        g.beginPath();
        g.moveTo(x, y);
        g.lineTo(x + (rnd() - 0.5) * 2, y + len);
        g.stroke();
      }
      for (let i = 0; i < (glow ? 4 : 0); i++) {
        const gx = X + (0.15 + 0.7 * rnd()) * W, gy = (0.2 + 0.6 * rnd()) * H;
        const rg = g.createRadialGradient(gx, gy, 2, gx, gy, W * (0.35 + rnd() * 0.25));
        rg.addColorStop(0, 'rgba(255,240,200,0.16)');
        rg.addColorStop(1, 'rgba(255,240,200,0)');
        g.fillStyle = rg;
        g.fillRect(X, 0, W, H);
      }
    }
    const top = g.createLinearGradient(0, 0, 0, H * 0.3);
    top.addColorStop(0, 'rgba(0,0,0,0.35)');
    top.addColorStop(1, 'rgba(0,0,0,0)');
    g.fillStyle = top;
    g.fillRect(X, 0, W, H * 0.3);
    // tracery-head roundels (foils): a jewel rosette centred on each so the cusped openings read as
    // glazed tracery, not more diaper: a ruby ground, a blue petal in every lobe with a gold boss,
    // a pale centre, all leaded
    for (const r of roundels) {
      const cx = X + r.u * W, cy = (1 - r.v) * H, rx = r.ru * W, ry = r.rv * H;
      const el = (x, y, ax, ay, fill, lw = 1.6) => {
        g.beginPath();
        g.ellipse(x, y, ax, ay, 0, 0, Math.PI * 2);
        g.fillStyle = fill;
        g.fill();
        g.strokeStyle = LEAD;
        g.lineWidth = lw * came;
        g.stroke();
      };
      el(cx, cy, rx * 1.15, ry * 1.15, vary(r.ground || '#6a1e22', 0.08));
      const n = r.lobes || 4, rot = r.rot ?? 0;
      for (let k = 0; k < n; k++) {
        const a = rot + (k / n) * Math.PI * 2;
        const px = cx + Math.cos(a) * rx * 0.56, py = cy - Math.sin(a) * ry * 0.56;
        el(px, py, rx * 0.34, ry * 0.34, vary(k % 2 && n === 4 ? '#2a4c3a' : '#24407a', 0.1));
        el(px, py, rx * 0.14, ry * 0.14, vary(P.gold, 0.08), 1.1);
        // a small ruby or gold cusp piece between lobes
        const b2 = a + Math.PI / n;
        el(cx + Math.cos(b2) * rx * 0.62, cy - Math.sin(b2) * ry * 0.62, rx * 0.12, ry * 0.12, vary(P.gold, 0.1), 1.1);
      }
      el(cx, cy, rx * 0.26, ry * 0.26, vary(P.white, 0.06));
      el(cx, cy, rx * 0.12, ry * 0.12, vary('#7a2a24', 0.06), 1.1);
    }
    g.restore();
  }
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  t.anisotropy = 8;
  cache.set(key, t);
  return t;
}

/** Register a stained-glass window material on lib L (name), from a stainedGlass() layout. */
export function stainedMaterial(L, name, key, opts) {
  const tex = stainedGlass(key, opts);
  // tone: albedo scale (darker reads as glass seen from the lit side); skyF0: reflect the sky as
  // glass does, Fresnel rising toward grazing
  const sky = opts.skyF0 != null ? { skyGlass: true, skyF0: opts.skyF0 } : {};
  return L.define(name, { mapTex: tex, emissiveMap: tex, emissive: 0xffffff, emIntensity: 2.6, emDay: opts.emDay ?? 0.035, color: opts.tone ?? 0xc8c8c8, rough: 0.2, metal: 0.25, envBoost: 1.1, uv: 'keep', vertexColors: false, macro: 0, ...sky });
}

/** Clear window glass (dark interior, sky reflection rising toward grazing) and dark sash paint. */
export function windowMaterials(L) {
  L.define('lm_winGlass', { color: 0x262c31, rough: 0.05, metal: 0.12, envBoost: 1.6, macro: 0, uv: 'keep', skyGlass: true, skyF0: 0.24 });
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
  // rain wash from the sill down the wall face
  if (o.stain !== false && hl.y > 0.8) b.stain(hl.w * 0.9, Math.min(2.2, hl.y * 0.55), { x: hl.x, y: hl.y - (o.sillH ?? 0.12), z: (o.faceZ ?? 0) + 0.025, k: o.stain ?? 0.3 });
}
