import { canvasTex, font } from './textures.js';
import { mulberry32 } from '../../core/rng.js';

// The Harvard Square kiosk: the small 1928 newsstand on the island where Massachusetts Ave, JFK St
// and Brattle St meet. A brick dado under a limestone cap, a glazed shop front all round in
// green-painted frames (the lit stand inside: racks of magazines and papers), a fascia with
// generic gilt signage (NEWS, MAGAZINES, MAPS: no brands), a flared copper hip roof with
// verdigris and a small louvred lantern with a finial. Paper bundles and a rack at the doors.
// Local +x along the island (10 x 5.5 site), +z / -z the two long fronts.

const W = 7.6, D = 3.4; // body plan
const Y0 = 0.16; // island paving
const DADO = 0.9, GT = 2.75, FT = 3.3; // dado top, glazing top, fascia top

export default function build(b) {
  const L = b.lib;
  L.define('hk_green', { color: 0x1e3b2c, rough: 0.5, metal: 0.1, macro: 0.06 });
  const st = standTex();
  // the stand is a real space behind the glass: racks of papers on the back wall 0.6 m in, a lit
  // ceiling and a counter, the glass in front reflecting the street (clear face-on, mirror-like at
  // grazing), so frames, glass and racks part as you walk past instead of reading as one picture
  L.define('hk_stand', { mapTex: st, emissiveMap: st, emissive: 0xffffff, emIntensity: 0.8, emDay: 0.18, color: 0x8a8a8a, rough: 0.7, metal: 0, uv: 'keep', vertexColors: false, macro: 0 });
  L.define('hk_ceil', { color: 0xf4efe2, emissive: 0xffe2b0, emIntensity: 0.9, emDay: 0.55, rough: 0.8, macro: 0, castShadow: false });
  L.define('hk_counter', { pbr: 'wood_planks', scale: 2, color: 0x6a4a30, rough: 0.6, macro: 0.1 });
  L.define('kq_glass', {
    color: 0x0b0e10, rough: 0.05, metal: 0, macro: 0, ao: false, uv: 'keep', vertexColors: false, transparent: true, opacity: 0.2, castShadow: false, skyGlass: true, skyF0: 0.06, shaderKey: 'hkglass',
    onShader: (sh) => {
      sh.fragmentShader = sh.fragmentShader.replace('#include <opaque_fragment>', `{
        vec3 nG = normalize(inverseTransformDirection(normalize(vNormal), viewMatrix));
        float g = pow(1.0 - clamp(abs(dot(nG, normalize(cameraPosition - vLmW))), 0.0, 1.0), 3.0);
        diffuseColor.a = mix(0.16, 0.88, g);
      }
      #include <opaque_fragment>`);
    },
  });
  L.define('hk_signL', { mapTex: signTex('NEWS  ·  MAGAZINES  ·  MAPS'), color: 0xffffff, rough: 0.45, metal: 0.2, uv: 'keep', vertexColors: false, macro: 0.04 });
  L.define('hk_signS', { mapTex: signTex('NEWS'), color: 0xffffff, rough: 0.45, metal: 0.2, uv: 'keep', vertexColors: false, macro: 0.04 });
  L.define('hk_paper', { color: 0xd9d5c8, rough: 0.9, macro: 0.2 });
  const brick = L.variant('brick', 'hk_brick', { rgb: [1.15, 0.96, 0.88], grime: 0.3, scale: 3.2 });
  const lime = L.variant('limestone', 'hk_lime', { grime: 0.3 });

  // granite plinth on the island, the brick dado and its cap
  b.box(W + 1.0, 0.18, D + 1.0, 'granite', { y0: Y0 - 0.1, tint: 0xd8d4cc });
  b.box(W, DADO - 0.1, D, brick, { y0: Y0 + 0.08 });
  b.box(W + 0.16, 0.12, D + 0.16, lime, { y0: Y0 + DADO - 0.02 });
  b.solid(W + 1, FT + 1.4, D + 1, { y0: 0 });
  // glazed shop fronts: the lit stand behind the glass on every face, frames over it
  const faces = [[0, D / 2, 0, W], [0, -D / 2, Math.PI, W], [W / 2, 0, Math.PI / 2, D], [-W / 2, 0, -Math.PI / 2, D]];
  let su = 0; // each front takes the next stretch of the stand strip (all four fit in it)
  const STRIP = 2 * (W - 1.2) + 2 * (D - 1.2);
  for (const [x, z, ry, len] of faces) {
    b.at({ x, z, ry }, () => {
      const gh = GT - DADO - 0.1, gy = Y0 + DADO + 0.1;
      b.quad(len - 1.2, gh, 'hk_stand', { y: gy + gh / 2, z: -0.6, uvRect: [su, 0, su + (len - 1.2) / STRIP, 1] });
      su += (len - 1.2) / STRIP;
      b.quad(len - 0.2, gh, 'kq_glass', { y: gy + gh / 2, z: -0.1 });
      const cl = len > 5 ? len - 0.2 : len - 1.2; // the long fronts' pieces run into the corners
      b.box(cl, 0.1, 0.5, 'hk_counter', { y0: gy - 0.08, z: -0.35 }); // counter inside the glass
      b.box(cl, 0.06, 0.52, 'hk_ceil', { y0: gy + gh - 0.02, z: -0.36 }); // lit ceiling
      const n = Math.max(2, Math.round(len / 1.25));
      for (let i = 0; i <= n; i++) b.box(i === 0 || i === n ? 0.22 : 0.09, gh + 0.1, 0.12, 'hk_green', { x: -len / 2 + 0.1 + ((len - 0.2) * i) / n, y0: gy - 0.05, z: -0.04 });
      b.box(len, 0.1, 0.14, 'hk_green', { y0: gy - 0.08, z: -0.03 });
      b.box(len, 0.07, 0.1, 'hk_green', { y0: gy + gh * 0.72, z: -0.03, tier: 'mid' }); // transom bar
      // fascia with the gilt lettering, a moulded cornice over it
      b.quad(len, FT - GT - 0.06, len > 5 ? 'hk_signL' : 'hk_signS', { y: (GT + FT) / 2 + Y0 - 0.03, z: 0.03, uvRect: [0, 0, 1, 1] });
      b.box(len + 0.1, 0.06, 0.1, 'gold', { y0: Y0 + GT - 0.04, z: 0.04, tier: 'mid' });
      b.aoStrip(len - 0.2, 0.5, { y: Y0 + GT, z: -0.1, k: 0.4 });
    });
  }
  b.box(W - 0.1, FT - GT + 0.05, D - 0.1, 'hk_green', { y0: Y0 + GT - 0.05 });
  for (const sx of [-1, 1]) for (const sz of [-1, 1]) b.box(0.26, FT - DADO, 0.26, 'hk_green', { x: (sx * W) / 2, y0: Y0 + DADO, z: (sz * D) / 2 }); // corner posts
  b.ring(W, D, [[0, 0], [0.12, 0.08], [0.22, 0.2], [0.22, 0.28], [0, 0.3]], 'hk_green', { y: Y0 + FT, out: true });
  // the flared copper roof: a shallow bellcast skirt, then the hipped roof, the lantern
  const RY = Y0 + FT + 0.3;
  b.box(W + 1.5, 0.08, D + 1.5, 'hk_green', { y0: RY - 0.06 }); // soffit
  b.frustum({ x: 0, z: 0, y: RY, w: W + 1.6, d: D + 1.6 }, { x: 0, z: 0, y: RY + 0.32, w: W + 0.7, d: D + 0.7 }, 'copper');
  b.hip(W + 0.7, D + 0.7, 1.35, 'copper', { y0: RY + 0.32, ridge: W - D - 0.6 });
  b.inTier('mid', () => {
    b.box(W - D - 0.4, 0.1, 0.16, 'copper', { y0: RY + 1.62 }); // ridge roll
    for (const sx of [-1, 1]) for (const sz of [-1, 1]) b.sphere(0.09, 'copper', { x: (sx * (W + 1.6)) / 2, y: RY + 0.02, z: (sz * (D + 1.6)) / 2, seg: 6, rings: 4 }); // eave corner knops
    // warm lamps under the eaves, one per long front
    for (const sz of [-1, 1]) for (const lx of [-2.4, 2.4]) b.sphere(0.12, 'lamp', { x: lx, y: RY - 0.22, z: (sz * (D + 0.9)) / 2, seg: 8, rings: 5 });
  });
  b.aoStrip(W, 0.6, { y: Y0 + FT, z: D / 2 + 0.03, k: 0.4 });
  // the ventilating lantern on the ridge: a copper-capped curb that runs down into the roof
  // slopes, corner posts with louvres set back between them, a cornice, a bellcast cap whose eave
  // is closed underneath (no sky through it from the street), a gilt ball and spike
  b.at({ y: RY + 1.55 }, () => {
    b.box(1.1, 0.55, 1.1, 'hk_green', { y0: -0.5 }); // curb, through the slopes
    b.frustum({ x: 0, z: 0, y: 0.02, w: 1.24, d: 1.24 }, { x: 0, z: 0, y: 0.1, w: 1.06, d: 1.06 }, 'copper'); // flashing cap
    b.box(0.84, 0.56, 0.84, 'hk_green', { y0: 0.1 }); // core
    for (const sx of [-1, 1]) for (const sz of [-1, 1]) b.box(0.13, 0.56, 0.13, 'hk_green', { x: sx * 0.465, y0: 0.1, z: sz * 0.465 });
    for (let k = 0; k < 4; k++) b.at({ ry: (k * Math.PI) / 2 }, () => b.box(0.8, 0.46, 0.02, 'louver', { y0: 0.15, z: 0.43 }));
    b.box(1.08, 0.08, 1.08, 'hk_green', { y0: 0.66 }); // frieze
    b.frustum({ x: 0, z: 0, y: 0.74, w: 1.1, d: 1.1 }, { x: 0, z: 0, y: 0.82, w: 1.3, d: 1.3 }, 'hk_green'); // cornice
    b.frustum({ x: 0, z: 0, y: 0.82, w: 1.34, d: 1.34 }, { x: 0, z: 0, y: 0.9, w: 1.16, d: 1.16 }, 'copper'); // bellcast eave
    b.hip(1.16, 1.16, 0.55, 'copper', { y0: 0.9 });
    b.cyl(0.06, 0.1, 'gold', { y0: 1.4, seg: 8 });
    b.sphere(0.11, 'gold', { y: 1.58, seg: 10, rings: 6 });
    b.cyl(0.022, 0.45, 'gold', { y0: 1.66, seg: 5 });
  });
  // stacked paper bundles and a wire rack by the doors at the ends
  b.inTier('near', () => {
    const rnd = mulberry32(1928);
    for (const sx of [-1, 1]) {
      for (let i = 0; i < 4; i++) {
        b.box(0.45, 0.18, 0.32, 'hk_paper', { x: sx * (W / 2 + 0.45), y0: Y0 + 0.08 + i * 0.18, z: -0.8 + rnd() * 0.1, ry: (rnd() - 0.5) * 0.3, tint: i % 2 ? 0xffffff : 0xeeeeee });
      }
      // a wire paper rack standing clear of the end, facing out: two uprights, three sloped
      // shelves with papers on them
      b.at({ x: sx * (W / 2 + 0.85), z: sx * 0.55, ry: (sx * Math.PI) / 2 }, () => {
        for (const ux of [-0.24, 0.24]) b.box(0.03, 1.15, 0.03, 'hk_green', { x: ux, y0: Y0, z: -0.12 });
        for (let k = 0; k < 3; k++) {
          b.box(0.5, 0.025, 0.24, 'hk_green', { y0: Y0 + 0.32 + k * 0.3, rx: 0.25 });
          b.box(0.4, 0.05 + 0.02 * k, 0.2, 'hk_paper', { y0: Y0 + 0.345 + k * 0.3, z: -0.005, rx: 0.25, tint: k % 2 ? 0xffffff : 0xece6d6 });
        }
      });
    }
  });
  b.aoShape('blob', W + 2.6, D + 2.6, { y: Y0 + 0.09, rx: -Math.PI / 2, k: 0.4 });
  return { lod: { near: 90, mid: 600, cull: 2200 } };
}

/** The stand seen through the glass, one strip (17.2 m) the four fronts take turns along, so no
 * two bays match. Every bay is full: shelves of face-out magazines (each cover its own layout of
 * masthead, picture and cover lines: a portrait, a landscape, a graphic or a product shot, plain
 * shapes, no titles), rows of spines, and racks where the covers stand shingled so only their
 * mastheads show; dark stained rack backs and uprights, warm light from above, the folded papers
 * along the counter. */
function standTex() {
  return standCache ||= canvasTex(2304, 256, (g, w, h) => {
    const rnd = mulberry32(4719);
    const bg = g.createLinearGradient(0, 0, 0, h);
    bg.addColorStop(0, '#4a3826');
    bg.addColorStop(1, '#22180f');
    g.fillStyle = bg;
    g.fillRect(0, 0, w, h);
    const COV = ['#c8372d', '#2f5fa8', '#e2b23a', '#2a8a5c', '#efe9dc', '#8e3a7a', '#1d1d1d', '#d9682a', '#5aa0c8', '#b8d04a', '#e0607e', '#3b3f8c', '#f2d7b0', '#147a7a', '#7a2a24', '#f4f1ea'];
    const SKIN = ['#efcfae', '#d9a77e', '#b07650', '#7c4c32', '#f3dcc4'];
    const SKY = ['#8ec3e6', '#f0a860', '#c9e0f0', '#e87a5a', '#a8d0c0'];
    const LAND = ['#3f7a3a', '#2a5d8a', '#8a6a40', '#d8c8a0', '#305848'];
    const pick = (a) => a[Math.floor(rnd() * a.length)];
    const lum = (hex) => { const n = parseInt(hex.slice(1), 16); return 0.3 * (n >> 16) + 0.59 * ((n >> 8) & 255) + 0.11 * (n & 255); };
    // one magazine cover, top-left at (x, y)
    const cover = (x, y, cw, ch) => {
      const base = pick(COV);
      g.fillStyle = base;
      g.fillRect(x, y, cw, ch);
      const ink = lum(base) > 150 ? '#1a1a1a' : '#f6f3ec';
      const r = rnd();
      const py = y + ch * 0.24, ph = ch * 0.76;
      if (r < 0.34) {
        // portrait: a head and shoulders on the cover colour
        const cx = x + cw * (0.4 + rnd() * 0.2), hr = cw * (0.17 + rnd() * 0.06);
        g.fillStyle = pick(COV);
        g.beginPath();
        g.ellipse(cx, y + ch, cw * 0.42, ph * 0.42, 0, Math.PI, 0);
        g.fill();
        g.fillStyle = pick(SKIN);
        g.beginPath();
        g.arc(cx, py + ph * 0.36, hr, 0, Math.PI * 2);
        g.fill();
        g.fillStyle = rnd() < 0.5 ? '#2a1c12' : rnd() < 0.5 ? '#8a5a2a' : '#d8b860';
        g.beginPath();
        g.arc(cx, py + ph * 0.33, hr * 1.05, Math.PI * 1.05, Math.PI * 1.95);
        g.fill();
      } else if (r < 0.56) {
        // landscape: sky over land or sea, a low sun
        const hy = py + ph * (0.4 + rnd() * 0.25);
        g.fillStyle = pick(SKY);
        g.fillRect(x, py, cw, hy - py);
        g.fillStyle = pick(LAND);
        g.fillRect(x, hy, cw, y + ch - hy);
        if (rnd() < 0.6) {
          g.fillStyle = 'rgba(255,240,200,0.9)';
          g.beginPath();
          g.arc(x + cw * (0.25 + rnd() * 0.5), hy - ph * 0.12, cw * 0.1, 0, Math.PI * 2);
          g.fill();
        }
      } else if (r < 0.78) {
        // graphic: a diagonal split and a disc
        g.fillStyle = pick(COV);
        g.beginPath();
        g.moveTo(x, y + ch);
        g.lineTo(x + cw, py + ph * rnd() * 0.5);
        g.lineTo(x + cw, y + ch);
        g.fill();
        g.fillStyle = pick(COV);
        g.beginPath();
        g.arc(x + cw * (0.3 + rnd() * 0.4), py + ph * (0.3 + rnd() * 0.3), cw * (0.12 + rnd() * 0.12), 0, Math.PI * 2);
        g.fill();
      } else {
        // product shot: an object and its shadow on a light ground
        g.fillStyle = rnd() < 0.5 ? '#f2efe8' : '#e8e0d0';
        g.fillRect(x, py, cw, ph);
        g.fillStyle = 'rgba(0,0,0,0.18)';
        g.fillRect(x + cw * 0.22, py + ph * 0.78, cw * 0.62, ph * 0.06);
        g.fillStyle = pick(COV);
        g.fillRect(x + cw * 0.28, py + ph * (0.25 + rnd() * 0.15), cw * 0.44, ph * 0.5);
      }
      // masthead: a solid band or a row of letter blocks, and the cover lines
      if (rnd() < 0.45) {
        g.fillStyle = pick(COV);
        g.fillRect(x, y, cw, ch * 0.2);
        g.fillStyle = 'rgba(255,255,255,0.85)';
      } else g.fillStyle = ink;
      const nL = 3 + Math.floor(rnd() * 4), lw = (cw - 4) / nL;
      for (let k = 0; k < nL; k++) g.fillRect(x + 2 + k * lw, y + ch * 0.05, lw - 1, ch * 0.11);
      g.fillStyle = ink;
      const nl = 1 + Math.floor(rnd() * 3);
      for (let k = 0; k < nl; k++) g.fillRect(x + 2, y + ch * (0.3 + k * 0.09), cw * (0.25 + rnd() * 0.3), 1.5);
      g.fillStyle = '#f4f1ea';
      g.fillRect(x + 2, y + ch - 6, 4, 4); // barcode corner
      g.fillStyle = 'rgba(0,0,0,0.25)';
      g.fillRect(x + cw - 1, y, 1, ch); // edge
    };
    const shelf = (x0, x1, y) => {
      g.fillStyle = '#20160e';
      g.fillRect(x0, y, x1 - x0, 5);
      g.fillStyle = '#7a6046';
      g.fillRect(x0, y, x1 - x0, 1);
    };
    const BAY = 168, TOP = 6, ROWS = 4, RH = 54;
    for (let bx = 0; bx < w; bx += BAY) {
      const x0 = bx + 6, x1 = Math.min(w, bx + BAY - 6);
      if (rnd() < 0.3) {
        // a cascade rack: courses of covers stepped up the bay, each overlapping the one behind it,
        // so only the mastheads show above the last full course
        const ch = 46, step = 19, yl = TOP + ROWS * RH - 5 - ch;
        for (let c = Math.floor((yl - TOP) / step); c >= 0; c--) {
          const yy = yl - c * step, off = (c % 2) * 16;
          for (let x = x0 + 1 - off; x < x1 - 8; x += 35) {
            const cx = Math.max(x0 + 1, x), cwc = Math.min(33, x1 - 1 - cx, x + 33 - cx);
            if (cwc > 8) cover(cx, yy, cwc, ch);
          }
          g.fillStyle = 'rgba(0,0,0,0.45)';
          if (c > 0) g.fillRect(x0, yy + step - 2, x1 - x0, 2); // the next course's wire rail
        }
        shelf(x0 - 2, x1 + 2, TOP + ROWS * RH - 5);
      } else {
        for (let row = 0; row < ROWS; row++) {
          const y0 = TOP + row * RH, yb = y0 + RH - 5;
          if (rnd() < 0.26) {
            for (let x = x0 + 1; x < x1 - 4; ) {
              const cw = 4 + Math.floor(rnd() * 6), ch = RH - 10 - rnd() * 8;
              g.fillStyle = pick(COV);
              g.fillRect(x, yb - ch, cw, ch);
              g.fillStyle = rnd() < 0.5 ? 'rgba(255,255,255,0.6)' : 'rgba(0,0,0,0.4)';
              g.fillRect(x + 1, yb - ch + 3, cw - 2, 3 + rnd() * 6);
              x += cw + (rnd() < 0.15 ? 1 : 0);
            }
          } else {
            let x = x0 + 1;
            while (x < x1 - 12) {
              const ch = RH - 9 - Math.floor(rnd() * 4), cw = Math.min(Math.round(ch * (0.7 + rnd() * 0.08)), x1 - 1 - x);
              if (cw < 12) break;
              cover(x, yb - ch, cw, ch);
              x += cw + 1 + Math.floor(rnd() * 2);
            }
          }
          shelf(x0 - 2, x1 + 2, yb);
        }
      }
      g.fillStyle = '#1a120b';
      g.fillRect(bx, 0, 6, TOP + ROWS * RH); // uprights between the bays
      g.fillStyle = '#5a4430';
      g.fillRect(bx + 1, 0, 1, TOP + ROWS * RH);
    }
    // the counter of folded papers along the bottom
    const cy = TOP + ROWS * RH;
    g.fillStyle = '#2a2018';
    g.fillRect(0, cy, w, h - cy);
    for (let x = 0; x < w; ) {
      const pw = 30 + rnd() * 14;
      g.fillStyle = rnd() < 0.7 ? '#e6e2d6' : '#efe0b8';
      g.fillRect(x, cy + 3, pw - 2, h - cy - 3);
      g.fillStyle = '#2a2a2a';
      g.fillRect(x + 3, cy + 6, pw * 0.7, 3); // masthead
      g.fillStyle = 'rgba(40,40,40,0.45)';
      for (let k = 0; k < 3; k++) g.fillRect(x + 3 + (k % 2) * pw * 0.4, cy + 12 + Math.floor(k / 2) * 5, pw * 0.36, 2);
      x += pw;
    }
    const glow = g.createLinearGradient(0, 0, 0, h * 0.45);
    glow.addColorStop(0, 'rgba(255,236,190,0.3)');
    glow.addColorStop(1, 'rgba(255,236,190,0)');
    g.fillStyle = glow;
    g.fillRect(0, 0, w, h);
  }, { repeat: true });
}
let standCache = null;

/** Gilt letters on the dark green fascia, with a fine gold line border. */
function signTex(text) {
  return canvasTex(1024, 96, (g, w, h) => {
    g.fillStyle = '#1e3b2c';
    g.fillRect(0, 0, w, h);
    g.strokeStyle = '#b8953f';
    g.lineWidth = 3;
    g.strokeRect(8, 8, w - 16, h - 16);
    g.fillStyle = '#d9b45a';
    g.font = font(58);
    g.textAlign = 'center';
    g.textBaseline = 'middle';
    g.fillText(text, w / 2, h / 2 + 3);
  });
}
