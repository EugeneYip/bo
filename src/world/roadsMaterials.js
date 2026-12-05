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
  walk('rgb(0,255,0)', 4.5, 22, [12, 50]); // tar-sealed cracks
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
  patch(DECAL.patch, 42);
  patch(DECAL.patch2, 58);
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
  const { wear, crack, macroTint = [0.86, 1.1], lane = false, wetUniform, grass = false, crackAmt = 1, patchAmt = 1, puddles = 1, midVar = 0.1, brick = false } = opts;
  mat.defines = mat.defines || {};
  if (lane) mat.defines.USE_LANE = '';
  if (grass) mat.defines.GRASS = '';
  if (brick) mat.defines.BRICK = '';
  mat.customProgramCacheKey = () => `wfb-ground-${lane}-${grass}-${brick}-${crackAmt}-${patchAmt}-${macroTint.join(',')}-${puddles}-${midVar}`;
  mat.onBeforeCompile = (sh) => {
    sh.uniforms.uWear = { value: wear };
    sh.uniforms.uCrack = { value: crack };
    sh.uniforms.uWet = wetUniform;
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
        float wfbPuddle;`,
      )
      .replace(
        '#include <map_fragment>',
        `#include <map_fragment>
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
            diffuseColor.rgb = mix(diffuseColor.rgb, diffuseColor.rgb * mix(0.62, 0.8, w2.r), smoothstep(0.35, 0.5, patchM));
            vec4 ck = texture2D(uCrack, wp / 23.0);
            vec4 ck2 = texture2D(uCrack, wp / 61.0 + vec2(0.5, 0.2));
            float crackM = max(ck.r, ck2.r * 0.8) * smoothstep(0.35, 0.65, w1.b) * ${crackAmt.toFixed(2)};
            diffuseColor.rgb *= 1.0 - crackM * 0.55;
            float seal = max(ck.g, ck2.g) * smoothstep(0.32, 0.6, w2.b) * ${crackAmt.toFixed(2)};
            diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.035, 0.035, 0.04), seal * 0.85);
            diffuseColor.rgb *= 1.0 - ck.b * 0.08;
          #endif
          #ifdef USE_LANE
            if (vLane.y > 0.5 && vLane.x > 0.0 && vLane.x < vLane.z) {
              float f = fract(vLane.x / vLane.y) - 0.5;
              float d = abs(f) * vLane.y;
              float oil = exp(-pow(d / 0.42, 2.0));
              float tyre = exp(-pow((d - 0.9) / 0.3, 2.0));
              // oil drips centred in the lane (blotchy along the lane), polished tyre tracks
              float drip = smoothstep(0.35, 0.75, texture2D(uWear, wp / 2.1 + vec2(0.4, 0.1)).b);
              diffuseColor.rgb *= 1.0 - oil * (0.18 + 0.32 * drip) * (0.7 + w2.b * 0.5);
              diffuseColor.rgb = mix(diffuseColor.rgb, diffuseColor.rgb * 1.2 + 0.018, tyre * 0.6);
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
        `#include <normal_fragment_maps>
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
  injectGround(asphalt, { wear, crack, lane: true, wetUniform, macroTint: [0.72, 1.15] });
  const dust = makeDustTexture(aniso);
  const path = new THREE.MeshStandardMaterial({ map: dust, normalMap: asphaltSet.normalMap, normalScale: new THREE.Vector2(0.45, 0.45), roughness: 0.96, metalness: 0 });
  injectGround(path, { wear, crack, wetUniform, macroTint: [0.86, 1.08], crackAmt: 0, patchAmt: 0, puddles: 0.9, midVar: 0.08 });
  const parking = std(asphaltSet, { color: new THREE.Color(0.7, 0.7, 0.72) });
  injectGround(parking, { wear, crack, wetUniform, macroTint: [0.75, 1.12], patchAmt: 1.4 });
  const brick = std(brickSet, { color: new THREE.Color(1.5, 1.28, 1.14), normalScale: new THREE.Vector2(0.8, 0.8), aoMapIntensity: 0.4 });
  injectGround(brick, { wear, crack, wetUniform, macroTint: [0.84, 1.12], crackAmt: 0, patchAmt: 0, puddles: 0.6, midVar: 0.16, brick: true });
  const plaza = std(brickSet, { color: new THREE.Color(0.82, 0.62, 0.56), normalScale: new THREE.Vector2(1.0, 1.0) });
  injectGround(plaza, { wear, crack, wetUniform, macroTint: [0.85, 1.08], crackAmt: 0, patchAmt: 0, puddles: 0.6 });
  const concrete = std(concreteSet, { color: new THREE.Color(1.05, 1.03, 1.0), normalScale: new THREE.Vector2(0.8, 0.8) });
  injectGround(concrete, { wear, crack, wetUniform, macroTint: [0.82, 1.1], crackAmt: 0.35, patchAmt: 0, puddles: 0.5 });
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
          float near = 1.0 - smoothstep(0.02, 0.09, fp);
          float n1 = texture2D(uWear, wp / 4.3).r;
          float n2 = texture2D(uWear, wp / 0.9 + 0.3).b;
          float chipRaw = smoothstep(0.12, 0.36, n1 * 0.7 + n2 * 0.5 - (1.0 - vColor.a) * 0.35);
          float chip = mix(0.9, chipRaw, near);
          float ck = texture2D(uCrack, wp / 23.0).r;
          diffuseColor.a = cov * chip * (1.0 - ck * 0.7 * near);
          diffuseColor.rgb = vColor.rgb * mix(1.0, mix(0.84, 1.0, n2), near);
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
  overlay(parking, -0.5, -1.5);
  overlay(curb, -1.5, -4);
  overlay(gutter, -1, -3);

  const all = { asphalt, path, parking, brick, plaza, concrete, yard, cobble, grass, terrain, curb, gutter, wall, bridgeConcrete, steel, barrier, riverbed, marks, decal, trail, groundBase, wood };
  for (const m of Object.values(all)) m.side = THREE.FrontSide;
  return {
    ...all,
    wetUniform,
    textures: { wear, crack, granite, ashlar, decalAtlas, trailTex, dust, woodTex },
    linear: (r, g, b, a = 1) => [srgbToLinear(r), srgbToLinear(g), srgbToLinear(b), a],
    dispose() {
      for (const m of Object.values(all)) m.dispose();
      for (const t of [wear, crack, granite, ashlar, decalAtlas, trailTex, dust, woodTex]) t.dispose();
    },
  };
}
