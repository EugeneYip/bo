import * as THREE from 'three';
import { loadPBR } from '../core/assets.js';
import { TILE, DECAL } from './roadsConst.js';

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
  const tn = (x, y, per, salt) => {
    // tileable value noise via wrapped lattice
    const xi = Math.floor(x), yi = Math.floor(y);
    const xf = x - xi, yf = y - yi;
    const h = (a, b) => valueNoise2(((a % per) + per) % per, ((b % per) + per) % per, salt);
    const u = xf * xf * (3 - 2 * xf), v = yf * yf * (3 - 2 * yf);
    const a = h(xi, yi), b = h(xi + 1, yi), cc = h(xi, yi + 1), d = h(xi + 1, yi + 1);
    return a + (b - a) * u + (cc - a) * v + (a - b - cc + d) * u * v;
  };
  for (let y = 0; y < S; y++) {
    for (let x = 0; x < S; x++) {
      const u = (x / S) * P, v = (y / S) * P;
      let r = 0, amp = 0.5, f = 1, nrm = 0;
      for (let o = 0; o < 5; o++) {
        r += amp * tn(u * f, v * f, P * f, 11 + o);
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
        b += amp * tn(u * f, v * f, P * f, 41 + o);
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
  walk('rgb(0,255,0)', 4.5, 44, [12, 50]); // tar-sealed cracks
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
function makeGraniteTexture(aniso, { base = [150, 148, 144], blocks = false } = {}) {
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
  const rng = new RNG('decals');
  const noiseFill = (x, y, w, h, col, amt) => {
    for (let i = 0; i < (w * h) / 6; i++) {
      const v = rng.float(-amt, amt);
      g.fillStyle = `rgba(${col[0] + v},${col[1] + v},${col[2] + v},${rng.float(0.3, 0.9)})`;
      g.fillRect(x + rng.float(0, w), y + rng.float(0, h), rng.float(1, 3), rng.float(1, 3));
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
    g.fillStyle = '#5c5a56';
    g.fillRect(8, 60, C - 16, C - 120);
    g.fillStyle = '#121110';
    for (let x = 22; x < C - 22; x += 20) g.fillRect(x, 72, 10, C - 144);
    noiseFill(8, 60, C - 16, C - 120, [90, 80, 70], 30);
  });
  // utility patch: darker fresh asphalt with tar seam
  const patch = (k, tone) =>
    cell(k, (g) => {
      g.fillStyle = 'rgba(20,20,22,0.92)';
      g.fillRect(6, 6, C - 12, C - 12);
      g.fillStyle = `rgba(${tone},${tone},${tone + 2},0.9)`;
      g.fillRect(14, 14, C - 28, C - 28);
      noiseFill(14, 14, C - 28, C - 28, [tone + 10, tone + 10, tone + 10], 18);
    });
  patch(DECAL.patch, 34);
  patch(DECAL.patch2, 96);
  // arrows (white paint; tinted by vertex colour)
  const arrow = (k, kinds) =>
    cell(k, (g) => {
      g.fillStyle = '#fff';
      const m = C / 2;
      const shaft = () => g.fillRect(m - 9, 70, 18, 170);
      const head = (x, y, ang) => {
        g.save();
        g.translate(x, y);
        g.rotate(ang);
        g.beginPath();
        g.moveTo(0, -40);
        g.lineTo(28, 6);
        g.lineTo(-28, 6);
        g.closePath();
        g.fill();
        g.restore();
      };
      if (kinds.includes('S')) {
        shaft();
        head(m, 40, 0);
      }
      if (kinds.includes('L')) {
        if (!kinds.includes('S')) g.fillRect(m - 9, 120, 18, 120);
        g.beginPath();
        g.lineWidth = 18;
        g.strokeStyle = '#fff';
        g.moveTo(m, 150);
        g.quadraticCurveTo(m, 100, m - 50, 100);
        g.stroke();
        head(m - 62, 100, -Math.PI / 2);
      }
      if (kinds.includes('R')) {
        if (!kinds.includes('S')) g.fillRect(m - 9, 120, 18, 120);
        g.beginPath();
        g.lineWidth = 18;
        g.strokeStyle = '#fff';
        g.moveTo(m, 150);
        g.quadraticCurveTo(m, 100, m + 50, 100);
        g.stroke();
        head(m + 62, 100, Math.PI / 2);
      }
    });
  arrow(DECAL.arrowS, 'S');
  arrow(DECAL.arrowL, 'L');
  arrow(DECAL.arrowR, 'R');
  arrow(DECAL.arrowSL, 'SL');
  arrow(DECAL.arrowSR, 'SR');
  // tree pit: dark mulch with cast-iron grate ring
  cell(DECAL.treepit, (g) => {
    g.fillStyle = '#2a2018';
    g.fillRect(4, 4, C - 8, C - 8);
    noiseFill(4, 4, C - 8, C - 8, [70, 50, 34], 30);
    g.strokeStyle = '#1d1c1b';
    g.lineWidth = 14;
    g.strokeRect(12, 12, C - 24, C - 24);
    g.lineWidth = 5;
    g.strokeStyle = '#3a3734';
    for (let r = 40; r < 120; r += 16) {
      g.beginPath();
      g.arc(C / 2, C / 2, r, 0, Math.PI * 2);
      g.stroke();
    }
    g.fillStyle = '#2a2018';
    g.beginPath();
    g.arc(C / 2, C / 2, 34, 0, Math.PI * 2);
    g.fill();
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
  cell(DECAL.only, (g) => {
    g.fillStyle = '#fff';
    g.font = 'bold 120px sans-serif';
    g.textAlign = 'center';
    g.save();
    g.translate(C / 2, C / 2);
    g.scale(0.55, 1.6);
    g.fillText('ONLY', 0, 36);
    g.restore();
  });
  cell(DECAL.stain, (g) => {
    for (let k = 0; k < 30; k++) {
      const x = rng.float(60, 196), y = rng.float(60, 196), r = rng.float(8, 50);
      const gr = g.createRadialGradient(x, y, 1, x, y, r);
      gr.addColorStop(0, 'rgba(10,10,10,0.35)');
      gr.addColorStop(1, 'rgba(10,10,10,0)');
      g.fillStyle = gr;
      g.fillRect(0, 0, C, C);
    }
  });
  cell(DECAL.grate, (g) => {
    g.fillStyle = '#3e3c39';
    g.fillRect(10, 10, C - 20, C - 20);
    g.fillStyle = '#0d0c0b';
    for (let x = 24; x < C - 20; x += 18) for (let y = 24; y < C - 20; y += 18) g.fillRect(x, y, 10, 10);
  });
  cell(DECAL.hatch, (g) => {
    g.strokeStyle = '#fff';
    g.lineWidth = 22;
    for (let x = -C; x < C * 2; x += 64) {
      g.beginPath();
      g.moveTo(x, C);
      g.lineTo(x + C, 0);
      g.stroke();
    }
  });
  return canvasTexture(c, { srgb: true, repeat: false, aniso });
}

/** Freedom Trail: two courses of red brick with dark mortar, tiling along v. */
function makeTrailTexture(aniso) {
  // u: across the trail (two lengthwise brick rows), v: along it (one repeat = four brick lengths)
  const W = 128, H = 256;
  const c = canvas(W, H);
  const g = c.getContext('2d');
  g.fillStyle = '#5b4b43';
  g.fillRect(0, 0, W, H);
  const rng = new RNG('trail-bricks');
  const cols = 2, bw = W / cols, bl = 64;
  for (let r = 0; r < cols; r++) {
    const off = r % 2 ? bl / 2 : 0;
    for (let y = -bl + off; y < H; y += bl) {
      const t = rng.float(-22, 22);
      const x0 = r * bw + 3, y0 = y + 3, w = bw - 6, h = bl - 6;
      const draw = (yy) => {
        g.fillStyle = `rgb(${168 + t},${56 + t * 0.35},${42 + t * 0.25})`;
        g.beginPath();
        g.roundRect(x0, yy, w, h, 5);
        g.fill();
        // scuffed, lighter centre and darker worn arrises
        const gr = g.createRadialGradient(x0 + w / 2, yy + h / 2, 2, x0 + w / 2, yy + h / 2, h * 0.6);
        gr.addColorStop(0, 'rgba(205,120,100,0.22)');
        gr.addColorStop(1, 'rgba(60,20,15,0.25)');
        g.fillStyle = gr;
        g.fillRect(x0, yy, w, h);
        noiseFill2(g, rng, x0, yy, w, h);
      };
      draw(y0);
      if (y0 < 0) draw(y0 + H); // wrap so the texture tiles along v
      if (y0 + h > H) draw(y0 - H);
    }
  }
  return canvasTexture(c, { srgb: true, aniso });
}

/** Compacted stone dust (park and mall promenades): warm tan with grit and pebbles. */
function makeDustTexture(aniso) {
  const N = 512;
  const c = canvas(N);
  const g = c.getContext('2d');
  g.fillStyle = 'rgb(176,160,134)';
  g.fillRect(0, 0, N, N);
  const rng = new RNG('stone-dust');
  const dot = (x, y, r, col) => {
    g.fillStyle = col;
    for (const dx of [-N, 0, N]) for (const dy of [-N, 0, N]) {
      g.beginPath();
      g.arc(x + dx, y + dy, r, 0, Math.PI * 2);
      g.fill();
    }
  };
  // soft tonal blotches
  for (let i = 0; i < 60; i++) {
    const v = rng.float(-18, 14);
    dot(rng.float(0, N), rng.float(0, N), rng.float(20, 70), `rgba(${170 + v},${154 + v},${128 + v},0.18)`);
  }
  // grit
  for (let i = 0; i < 26000; i++) {
    const v = rng.float(-50, 45);
    g.fillStyle = `rgba(${170 + v},${152 + v * 0.95},${124 + v * 0.9},0.55)`;
    g.fillRect(rng.float(0, N), rng.float(0, N), rng.float(1, 2.2), rng.float(1, 2.2));
  }
  // pebbles with a lit top edge
  for (let i = 0; i < 900; i++) {
    const x = rng.float(0, N), y = rng.float(0, N), r = rng.float(1.2, 3.6), v = rng.float(-40, 50);
    dot(x, y + 0.8, r, 'rgba(70,60,48,0.45)');
    dot(x, y, r, `rgb(${150 + v},${140 + v},${124 + v})`);
  }
  return canvasTexture(c, { srgb: true, aniso });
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

const PAVER_RED = [
  [160, 76, 58], [146, 66, 52], [170, 90, 68], [134, 62, 50], [154, 82, 64], [124, 68, 56], [176, 100, 76], [140, 74, 60], [112, 62, 52], [158, 92, 76],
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
function brickUnits(W, H, bricks, { seed, palette = PAVER_RED, joint = [96, 88, 78], chamfer = 4, aniso }) {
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
    const t = rng.float(-10, 10);
    const dark = rng.bool(0.07) ? 0.78 : 1; // the odd burnt brick
    const col = [p[0] * dark + t, p[1] * dark + t * 0.6, p[2] * dark + t * 0.5].map((v) => Math.round(Math.max(0, Math.min(255, v))));
    for (const dx of [0, W, -W]) {
      const X = b.x + dx;
      if (X > W || X + b.w < 0) continue;
      g.fillStyle = `rgb(${col[0]},${col[1]},${col[2]})`;
      g.beginPath();
      g.roundRect(X, b.y, b.w, b.h, chamfer);
      g.fill();
      // worn face: slightly lighter centre, darker arrises
      const gr = g.createRadialGradient(X + b.w / 2, b.y + b.h / 2, 1, X + b.w / 2, b.y + b.h / 2, Math.max(b.w, b.h) * 0.62);
      gr.addColorStop(0, 'rgba(255,225,205,0.10)');
      gr.addColorStop(0.7, 'rgba(255,225,205,0.0)');
      gr.addColorStop(1, 'rgba(45,20,14,0.30)');
      g.fillStyle = gr;
      g.fillRect(X, b.y, b.w, b.h);
      for (let i = 0; i < (b.w * b.h) / 14; i++) {
        const v = rng.float(-34, 26);
        g.fillStyle = `rgba(${col[0] + v},${col[1] + v * 0.7},${col[2] + v * 0.6},${rng.float(0.25, 0.6)})`;
        g.fillRect(X + rng.float(1, b.w - 2), b.y + rng.float(1, b.h - 2), rng.float(1, 2.5), rng.float(1, 2.5));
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
  const map = canvasTexture(c, { srgb: true, aniso });
  const normal = canvasTexture(normalFromHeight(hgt, W, H, 1.6), { aniso });
  return { map, normal };
}

/** Clay pavers in running bond, 20 x 10 cm with ~8 mm joints: one repeat = 1.6 m (TILE.brick). */
function makePaverTextures(aniso) {
  const N = 1024, BL = N / 8, BW = N / 16, J = 5;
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
  const W = 1024, H = 128, BW = W / 16, J = 5;
  const bricks = [];
  for (let k = 0; k < 16; k++) bricks.push({ x: k * BW + J / 2, y: J / 2 + 2, w: BW - J, h: H - J - 4 });
  return brickUnits(W, H, bricks, { seed: 'soldier', aniso, palette: PAVER_RED.map((p) => p.map((v) => v * 0.92)) });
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
      for (let i = 0; i < 5; i++) {
        const gr = g.createRadialGradient(0, 0, 0, 0, 0, 1);
        gr.addColorStop(0, 'rgba(70,64,56,0.16)');
        gr.addColorStop(1, 'rgba(70,64,56,0)');
        g.save();
        g.translate(x0 + rng.float(40, S - 40), y0 + rng.float(40, S - 40));
        g.scale(rng.float(25, 90), rng.float(25, 90));
        g.fillStyle = gr;
        g.fillRect(-1, -1, 2, 2);
        g.restore();
      }
      // tooled margins (smooth, slightly lighter band) and the joint groove
      const M = 16;
      g.fillStyle = 'rgba(205,200,192,0.35)';
      g.fillRect(x0, y0, S, M);
      g.fillRect(x0, y0 + S - M, S, M);
      g.fillRect(x0, y0, M, S);
      g.fillRect(x0 + S - M, y0, M, S);
    }
  }
  // joints (shared, wrap around the tile edges)
  g.fillStyle = 'rgb(58,54,50)';
  for (const p of [0, S]) {
    g.fillRect(p - 3, 0, 6, N);
    g.fillRect(0, p - 3, N, 6);
  }
  g.fillRect(N - 3, 0, 3, N);
  g.fillRect(0, N - 3, N, 3);
  for (let y = 0; y < N; y++) {
    for (let x = 0; x < N; x++) {
      const dx = Math.min(Math.abs(x - 0), Math.abs(x - S), Math.abs(x - N)), dy = Math.min(Math.abs(y - 0), Math.abs(y - S), Math.abs(y - N));
      const d = Math.min(dx, dy);
      hgt[y * N + x] = d < 3 ? 0.2 : d < 7 ? 0.2 + ((d - 3) / 4) * 0.8 : 1;
    }
  }
  const map = canvasTexture(c, { srgb: true, aniso });
  const normal = canvasTexture(normalFromHeight(hgt, N, N, 1.4), { aniso });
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

function injectGround(mat, opts) {
  const { wear, crack, macroTint = [0.86, 1.1], lane = false, wetUniform, grass = false, crackAmt = 1, patchAmt = 1, puddles = 1, midVar = 0.1, brick = false, slabs = false, bias = 0, detail = null } = opts;
  mat.defines = mat.defines || {};
  if (lane) mat.defines.USE_LANE = '';
  if (grass) mat.defines.GRASS = '';
  if (brick) mat.defines.BRICK = '';
  if (slabs) mat.defines.SLABS = '';
  if (detail) mat.defines.DETAIL_N = '';
  mat.customProgramCacheKey = () => `wfb-ground-${lane}-${grass}-${brick}-${slabs}-${bias}-${!!detail}-${crackAmt}-${patchAmt}-${macroTint.join(',')}-${puddles}-${midVar}`;
  mat.onBeforeCompile = (sh) => {
    sh.uniforms.uWear = { value: wear };
    sh.uniforms.uCrack = { value: crack };
    sh.uniforms.uWet = wetUniform;
    if (detail) sh.uniforms.uDetailN = { value: detail };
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
        float wfbPuddle;`,
      )
      .replace(
        '#include <map_fragment>',
        `${bias ? THREE.ShaderChunk.map_fragment.replace('texture2D( map, vMapUv )', `texture2D( map, vMapUv, ${bias.toFixed(2)} )`) : '#include <map_fragment>'}
        #ifdef SLABS
        {
          // per-slab tone (2 x 2 slabs per texture repeat)
          vec2 sid = floor(vMapUv * 2.0);
          float hs = fract(sin(dot(sid, vec2(12.9898, 78.233))) * 43758.5453);
          float hs2 = fract(hs * 7.31);
          diffuseColor.rgb *= mix(0.86, 1.1, hs) * mix(vec3(1.03, 1.0, 0.95), vec3(0.97, 0.99, 1.03), hs2);
        }
        #endif
        {
          vec2 wp = vWPos.xz;
          vec4 w1 = texture2D(uWear, wp / 131.0);
          vec4 w2 = texture2D(uWear, wp / 37.0 + vec2(0.31, 0.77));
          float blot = w1.r * 0.65 + w2.r * 0.35;
          diffuseColor.rgb *= mix(${macroTint[0].toFixed(3)}, ${macroTint[1].toFixed(3)}, blot);
          // mid-scale variation (breaks texture repetition at 3-15 m), faded out once it would alias
          vec4 w3 = texture2D(uWear, wp / 5.3 + vec2(0.13, 0.57));
          vec4 w4 = texture2D(uWear, wp / 13.7 + vec2(0.71, 0.29));
          float midF = 1.0 - smoothstep(0.08, 0.5, length(fwidth(wp)));
          diffuseColor.rgb *= mix(1.0, mix(${(1 - midVar).toFixed(3)}, ${(1 + midVar).toFixed(3)}, w3.r * 0.6 + w4.g * 0.4), midF);
          #ifdef BRICK
            diffuseColor.rgb *= mix(vec3(1.07, 0.97, 0.9), vec3(0.9, 0.97, 1.05), w4.r);
            diffuseColor.rgb = mix(diffuseColor.rgb, diffuseColor.rgb * vec3(0.78, 0.8, 0.84) + vec3(0.03), smoothstep(0.62, 0.8, w3.b) * 0.5);
          #endif
          #ifdef GRASS
            // dry / trampled patches and darker lush areas
            vec3 dry = vec3(0.42, 0.36, 0.22);
            float dmask = smoothstep(0.55, 0.78, w2.b * 0.6 + w1.b * 0.5);
            diffuseColor.rgb = mix(diffuseColor.rgb, diffuseColor.rgb * 0.6 + dry * 0.3, dmask * 0.45);
            diffuseColor.rgb *= mix(0.8, 1.08, w1.b);
            // lawn variation: yellow-green vs blue-green drifts, clover patches, mowing bands
            diffuseColor.rgb *= mix(vec3(1.08, 1.02, 0.78), vec3(0.86, 1.0, 1.06), w4.g);
            diffuseColor.rgb *= mix(1.0, 0.8, smoothstep(0.6, 0.82, w2.g));
            float mow = step(0.5, fract(dot(wp, vec2(0.7071, 0.7071)) / 3.2));
            diffuseColor.rgb *= mix(1.0, mix(0.94, 1.05, mow), midF * 0.8);
          #else
            float patchM = w1.g * ${patchAmt.toFixed(2)};
            diffuseColor.rgb = mix(diffuseColor.rgb, diffuseColor.rgb * mix(0.55, 0.78, w2.r), smoothstep(0.33, 0.45, patchM));
            vec4 ck = texture2D(uCrack, wp / 23.0);
            vec4 ck2 = texture2D(uCrack, mat2(0.8, -0.6, 0.6, 0.8) * wp / 41.0 + vec2(0.5, 0.2));
            float crackM = max(ck.r, ck2.r * 0.8) * smoothstep(0.35, 0.65, w1.b) * ${crackAmt.toFixed(2)};
            diffuseColor.rgb *= 1.0 - crackM * 0.75;
            float seal = max(ck.g, ck2.g) * smoothstep(0.18, 0.42, w2.b) * ${crackAmt.toFixed(2)};
            diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.035, 0.035, 0.04), seal * 0.85);
            diffuseColor.rgb *= 1.0 - ck.b * 0.08;
          #endif
          #ifdef USE_LANE
            if (vLane.y > 0.5 && vLane.x > 0.0 && vLane.x < vLane.z) {
              float f = fract(vLane.x / vLane.y) - 0.5;
              float d = abs(f) * vLane.y;
              float oil = exp(-pow(d / 0.5, 2.0));
              float tyre = exp(-pow((d - 0.9) / 0.36, 2.0));
              // oil drips centred in the lane (blotchy along the lane), polished tyre tracks
              float drip = smoothstep(0.3, 0.7, texture2D(uWear, wp / 2.1 + vec2(0.4, 0.1)).b);
              diffuseColor.rgb *= 1.0 - oil * (0.28 + 0.42 * drip) * (0.7 + w2.b * 0.5);
              diffuseColor.rgb = mix(diffuseColor.rgb, diffuseColor.rgb * 1.38 + 0.03, tyre * 0.8);
              // tar-sealed longitudinal paving joint just off each lane line (wobbly, with gaps)
              float wob = (texture2D(uWear, wp / 6.0 + vec2(0.2, 0.9)).r - 0.5) * 0.2;
              float jd = abs(d - vLane.y * 0.5 + 0.16 + wob);
              float jw = 0.035 + fwidth(d) * 0.75;
              float joint = (1.0 - smoothstep(jw * 0.5, jw, jd)) * smoothstep(0.35, 0.6, w2.g * 0.8 + w1.r * 0.5);
              diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.028, 0.028, 0.032), joint * 0.85);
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
        `#include <roughnessmap_fragment>
        roughnessFactor = mix(roughnessFactor, roughnessFactor * 0.45, uWet);
        roughnessFactor = mix(roughnessFactor, 0.04, wfbPuddle);
        #ifdef USE_LANE
          if (vLane.y > 0.5 && vLane.x > 0.0 && vLane.x < vLane.z) {
            float f2 = abs(fract(vLane.x / vLane.y) - 0.5) * vLane.y;
            roughnessFactor *= 1.0 - 0.18 * exp(-pow((f2 - 0.9) / 0.32, 2.0));
          }
        #endif`,
      )
      .replace(
        '#include <normal_fragment_maps>',
        `${THREE.ShaderChunk.normal_fragment_maps
          .replace('texture2D( normalMap, vNormalMapUv )', bias ? `texture2D( normalMap, vNormalMapUv, ${(bias * 0.7).toFixed(2)} )` : 'texture2D( normalMap, vNormalMapUv )')
          .replace(
            'mapN.xy *= normalScale;',
            `mapN.xy *= normalScale;
            #ifdef DETAIL_N
            {
              float dnear = 1.0 - smoothstep(0.01, 0.06, length(fwidth(vWPos.xz)));
              mapN.xy += (texture2D(uDetailN, vWPos.xz / 0.45).xy * 2.0 - 1.0) * 0.35 * dnear;
            }
            #endif`,
          )}
        normal = normalize(mix(normal, nonPerturbedNormal, wfbPuddle));`,
      );
  };
}

// ---------------------------------------------------------------------------------------------

export function createMaterials(ctx) {
  const q = ctx.quality.settings;
  const maxA = ctx.engine.renderer.capabilities.getMaxAnisotropy?.() || 8;
  const aniso = Math.max(1, Math.min(q.anisotropy || 4, maxA));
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
  const decalAtlas = makeDecalAtlas(aniso);
  const trailTex = makeTrailTexture(aniso);
  const pavers = makePaverTextures(aniso);
  const soldierTex = makeSoldierTextures(aniso);
  const slabTex = makeSlabTextures(aniso);
  const tactileTex = makeTactileTexture(aniso);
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
  injectGround(asphalt, { wear, crack, lane: true, wetUniform, macroTint: [0.7, 1.16], midVar: 0.17 });
  const dust = makeDustTexture(aniso);
  const path = new THREE.MeshStandardMaterial({ map: dust, normalMap: asphaltSet.normalMap, normalScale: new THREE.Vector2(0.45, 0.45), roughness: 0.96, metalness: 0 });
  injectGround(path, { wear, crack, wetUniform, macroTint: [0.86, 1.08], crackAmt: 0, patchAmt: 0, puddles: 0.9, midVar: 0.08 });
  const parking = std(asphaltSet, { color: new THREE.Color(0.7, 0.7, 0.72) });
  injectGround(parking, { wear, crack, wetUniform, macroTint: [0.75, 1.12], patchAmt: 1.4 });
  const brick = new THREE.MeshStandardMaterial({ map: pavers.map, normalMap: pavers.normal, normalScale: new THREE.Vector2(1, 1), roughness: 0.84, metalness: 0, color: new THREE.Color(1.06, 1.02, 1.0) });
  injectGround(brick, { wear, crack, wetUniform, macroTint: [0.86, 1.1], crackAmt: 0, patchAmt: 0, puddles: 0.6, midVar: 0.12, brick: true, bias: -0.6, detail: asphaltSet.normalMap });
  const plaza = std(brickSet, { color: new THREE.Color(0.82, 0.62, 0.56), normalScale: new THREE.Vector2(1.0, 1.0) });
  injectGround(plaza, { wear, crack, wetUniform, macroTint: [0.85, 1.08], crackAmt: 0, patchAmt: 0, puddles: 0.6 });
  const concrete = new THREE.MeshStandardMaterial({ map: slabTex.map, normalMap: slabTex.normal, normalScale: new THREE.Vector2(0.9, 0.9), roughness: 0.9, metalness: 0, color: new THREE.Color(0.98, 0.97, 0.95) });
  injectGround(concrete, { wear, crack, wetUniform, macroTint: [0.82, 1.1], crackAmt: 0.35, patchAmt: 0, puddles: 0.5, slabs: true, bias: -0.5, detail: asphaltSet.normalMap });
  const yard = std(concreteSet, { color: new THREE.Color(0.7, 0.68, 0.64) });
  injectGround(yard, { wear, crack, wetUniform, macroTint: [0.7, 1.1], crackAmt: 0.6, patchAmt: 0.5 });
  const cobble = std(cobbleSet, { color: new THREE.Color(0.95, 0.92, 0.9), normalScale: new THREE.Vector2(1.3, 1.3) });
  injectGround(cobble, { wear, crack, wetUniform, macroTint: [0.8, 1.12], crackAmt: 0, patchAmt: 0, puddles: 0.8 });
  const grass = std(grassSet, { color: new THREE.Color(0.74, 0.96, 0.58), normalScale: new THREE.Vector2(1, 1) });
  injectGround(grass, { wear, crack, wetUniform, grass: true, macroTint: [0.82, 1.12], puddles: 0.3 });
  const terrain = std(grassSet, { color: new THREE.Color(0.7, 0.78, 0.62) });
  injectGround(terrain, { wear, crack, wetUniform, grass: true, macroTint: [0.7, 1.15], puddles: 0 });
  const curb = new THREE.MeshStandardMaterial({ map: granite, roughness: 0.72, metalness: 0, color: new THREE.Color(1.08, 1.07, 1.04), vertexColors: true });
  const gutter = std(concreteSet, { color: new THREE.Color(0.9, 0.88, 0.84), normalScale: new THREE.Vector2(0.6, 0.6), vertexColors: true });
  injectGround(gutter, { wear, crack, wetUniform, macroTint: [0.78, 1.08], crackAmt: 0.3, patchAmt: 0, puddles: 1.0, midVar: 0.08 });
  const wall = new THREE.MeshStandardMaterial({ map: ashlar, roughness: 0.9, metalness: 0 });
  const bridgeConcrete = new THREE.MeshStandardMaterial({ map: granite, color: new THREE.Color(0.9, 0.88, 0.84), roughness: 0.92 });
  const steel = new THREE.MeshStandardMaterial({ color: new THREE.Color(0.16, 0.2, 0.19), roughness: 0.55, metalness: 0.6 });
  const barrier = new THREE.MeshStandardMaterial({ map: granite, color: new THREE.Color(0.95, 0.94, 0.9), roughness: 0.85 });
  const riverbed = new THREE.MeshStandardMaterial({ color: new THREE.Color(0.11, 0.13, 0.1), roughness: 1 });
  const woodTex = makeWoodTexture(aniso);
  // soldier-course brick borders, tactile warning pads, soil / worn-turf bleed along path edges
  const soldier = new THREE.MeshStandardMaterial({ map: soldierTex.map, normalMap: soldierTex.normal, roughness: 0.84, metalness: 0, polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -6 });
  injectGround(soldier, { wear, crack, wetUniform, macroTint: [0.88, 1.08], crackAmt: 0, patchAmt: 0, puddles: 0.6, midVar: 0.1, brick: true, bias: -0.6 });
  const tactile = new THREE.MeshStandardMaterial({ map: tactileTex, roughness: 0.62, metalness: 0, polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -6 });
  const bleed = new THREE.MeshStandardMaterial({ color: new THREE.Color(0.075, 0.06, 0.035), alphaMap: bleedTex, vertexColors: true, transparent: true, depthWrite: false, roughness: 1, metalness: 0, polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -6 });
  const wood = new THREE.MeshStandardMaterial({ map: woodTex, roughness: 0.85, metalness: 0 });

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
          float chipRaw = smoothstep(0.12, 0.36, n1 * 0.7 + n2 * 0.5 - (1.0 - vColor.a) * 0.35);
          // coarse wear (metre scale, mip-safe) survives at distance: tyre-worn, uneven paint
          float coarse = mix(0.5, 1.0, smoothstep(0.2, 0.62, n1 - (1.0 - vColor.a) * 0.6 + texture2D(uWear, wp / 11.0 + 0.6).g * 0.3));
          float chip = mix(coarse * 0.92, chipRaw * mix(0.8, 1.0, coarse), near);
          float ck = texture2D(uCrack, wp / 23.0).r;
          diffuseColor.a = cov * chip * (1.0 - ck * 0.7 * near);
          diffuseColor.rgb = vColor.rgb * mix(0.86, 1.0, n1) * mix(1.0, mix(0.84, 1.0, n2), near);
        }`,
      )
      .replace('#include <roughnessmap_fragment>', '#include <roughnessmap_fragment>\nroughnessFactor = mix(roughnessFactor, 0.12, uWet);');
  };

  const decal = new THREE.MeshStandardMaterial({
    map: decalAtlas,
    vertexColors: true,
    roughness: 0.75,
    metalness: 0.05,
    transparent: true,
    depthWrite: false,
    polygonOffset: true,
    polygonOffsetFactor: -3,
    polygonOffsetUnits: -8,
  });
  const trail = new THREE.MeshStandardMaterial({
    map: trailTex,
    roughness: 0.8,
    transparent: true,
    depthWrite: false,
    polygonOffset: true,
    polygonOffsetFactor: -2,
    polygonOffsetUnits: -6,
  });
  // a soft edge alpha for the trail via vertex colour alpha
  trail.vertexColors = true;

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
  overlay(brick);
  overlay(concrete);
  overlay(plaza, -0.5, -1.5);
  overlay(yard, 1, 4); // block fill yields to parks / plazas drawn on top of it
  overlay(parking, -0.5, -1.5);
  overlay(curb, -1.5, -4);
  overlay(gutter, -1, -3);

  const all = { asphalt, path, parking, brick, plaza, concrete, yard, cobble, grass, terrain, curb, gutter, wall, bridgeConcrete, steel, barrier, riverbed, marks, decal, trail, groundBase, wood, soldier, tactile, bleed };
  for (const m of Object.values(all)) m.side = THREE.FrontSide;
  return {
    ...all,
    wetUniform,
    textures: { wear, crack, granite, ashlar, decalAtlas, trailTex, dust, woodTex, pavers: pavers.map, slabs: slabTex.map },
    linear: (r, g, b, a = 1) => [srgbToLinear(r), srgbToLinear(g), srgbToLinear(b), a],
    dispose() {
      for (const m of Object.values(all)) m.dispose();
      for (const t of [wear, crack, granite, ashlar, decalAtlas, trailTex, dust, woodTex, pavers.map, pavers.normal, soldierTex.map, soldierTex.normal, slabTex.map, slabTex.normal, tactileTex, bleedTex]) t.dispose();
    },
  };
}
