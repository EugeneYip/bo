import { canvasTex } from './textures.js';
import { mulberry32 } from '../../core/rng.js';

// 200 Clarendon (Hancock Tower): 241 m mirror-glass rhomboid with V-notched short ends. The
// curtain wall is a metallic mirror (reflects the sky environment) with a mullion grid, subtle
// per-panel reflectance/roughness variation ("oil canning") and scattered lit floors at night.

export default function build(b) {
  const L = b.lib;
  const tex = curtainTextures();
  // reflective glass, not a mirror: ~20-30 % reflectance (darker base), panels slightly rougher and
  // each one tilted and bowed a little (oil canning) so the sun breaks into a scatter of glints
  // instead of one full-height white shaft, and the sky reflection never blows the tower out
  L.define('hk_glass', { color: 0x8a9db2, metal: 1, rough: 1, mapTex: tex.map, roughMap: tex.rough, normalTex: tex.normal, normalScale: 1, emissiveMap: tex.emissive, emissive: 0xffffff, emIntensity: 1.3, emDay: 0, scale: 32, envBoost: 1.05, macro: 0.03 });
  const H = 241;
  const plan = notchedRhombus();
  b.prism(plan, 0, H, 'hk_glass', { caps: 'none' });
  b.prism(plan.map(([x, z]) => [x * 0.985, z * 0.95]), H - 0.01, H + 0.6, 'steelDark', { caps: 'top' });
  // dark recessed lobby band and plaza
  b.prism(plan.map(([x, z]) => [x * 0.97, z * 0.92]), 0, 7, 'glassDark', { caps: 'none', tier: 'mid' });
  b.box(84, 0.2, 34, 'granite', { y0: 0 });
  // colliders along the parallelogram (approximate: three rotated boxes)
  b.collider(0, H / 2, 0, 30, H / 2, 12.5, 0);
  b.collider(30, 20, 0, 6, 20, 9, 0);
  b.collider(-30, 20, 0, 6, 20, 9, 0);
  return { lod: { near: 120, mid: 900, cull: 6000 } };
}

function notchedRhombus() {
  // parallelogram 76 x 26 sheared 6 m, with a 2.4 m V notch centred on each short end
  const A = [-38, 13], B2 = [32, 13], C = [38, -13], D = [-32, -13];
  const notch = (p, q) => {
    const mx = (p[0] + q[0]) / 2, mz = (p[1] + q[1]) / 2;
    const dx = q[0] - p[0], dz = q[1] - p[1];
    const len = Math.hypot(dx, dz);
    const ux = dx / len, uz = dz / len;
    // inward normal (toward the origin)
    let nx = -uz, nz = ux;
    if (nx * -mx + nz * -mz < 0) {
      nx = -nx;
      nz = -nz;
    }
    const hw = 2.6;
    return [[mx - ux * hw, mz - uz * hw], [mx + nx * 2.4, mz + nz * 2.4], [mx + ux * hw, mz + uz * hw]];
  };
  return [A, B2, ...notch(B2, C), C, D, ...notch(D, A)];
}

function curtainTextures() {
  const S = 1024, cols = 16, rows = 8; // 32 m tile: 2 m panels, 4 m floors
  const rnd = mulberry32(241);
  const shade = [], lit = [];
  for (let r = 0; r < rows; r++) {
    const floorLit = rnd() < 0.35;
    for (let c = 0; c < cols; c++) {
      shade.push(0.86 + rnd() * 0.14);
      lit.push(floorLit ? rnd() < 0.8 : rnd() < 0.08);
    }
  }
  const cw = S / cols, rh = S / rows;
  const map = canvasTex(S, S, (g) => {
    for (let r = 0; r < rows; r++) {
      for (let c = 0; c < cols; c++) {
        const k = shade[r * cols + c];
        g.fillStyle = `rgb(${Math.round(200 * k)},${Math.round(214 * k)},${Math.round(228 * k)})`;
        g.fillRect(c * cw, r * rh, cw, rh);
      }
    }
    g.fillStyle = '#4a5560';
    for (let c = 0; c <= cols; c++) g.fillRect(c * cw - 2, 0, 4, S);
    for (let r = 0; r <= rows; r++) {
      g.fillRect(0, r * rh - 3, S, 6);
      g.fillStyle = 'rgba(60,70,80,0.6)';
      g.fillRect(0, r * rh + rh * 0.78, S, rh * 0.22); // spandrel band
      g.fillStyle = '#4a5560';
    }
  });
  const rough = canvasTex(S, S, (g) => {
    for (let r = 0; r < rows; r++) {
      for (let c = 0; c < cols; c++) {
        const v = 18 + rnd() * 26;
        g.fillStyle = `rgb(${v},${v},${v})`;
        g.fillRect(c * cw, r * rh, cw, rh);
      }
    }
    g.fillStyle = '#909090';
    for (let c = 0; c <= cols; c++) g.fillRect(c * cw - 2, 0, 4, S);
    for (let r = 0; r <= rows; r++) g.fillRect(0, r * rh - 3, S, 6);
  }, { srgb: false });
  const emissive = canvasTex(S, S, (g) => {
    g.fillStyle = '#000';
    g.fillRect(0, 0, S, S);
    for (let r = 0; r < rows; r++) {
      for (let c = 0; c < cols; c++) {
        if (!lit[r * cols + c]) continue;
        g.fillStyle = rnd() < 0.7 ? '#e9f0ff' : '#ffe2b0';
        g.fillRect(c * cw + 3, r * rh + 4, cw - 6, rh * 0.74);
      }
    }
  });
  // oil canning: per-panel tilt (+-2 deg) plus a pillow bow, flat mullions
  const tilt = [];
  for (let i = 0; i < rows * cols; i++) tilt.push([(rnd() - 0.5) * 0.07, (rnd() - 0.5) * 0.07, 0.02 + rnd() * 0.035]);
  const normal = canvasTex(S, S, (g) => {
    const img = g.createImageData(S, S), d = img.data;
    for (let y = 0; y < S; y++) {
      const r = Math.floor(y / rh), v = (y - r * rh) / rh;
      for (let x = 0; x < S; x++) {
        const c = Math.floor(x / cw), u = (x - c * cw) / cw;
        const o = (y * S + x) * 4;
        let nx = 0, ny = 0;
        if (u > 0.04 && u < 0.96 && v > 0.03 && v < 0.97) {
          const [tx, ty, bow] = tilt[r * cols + c];
          nx = tx + (u - 0.5) * 2 * bow;
          ny = ty + (v - 0.5) * 2 * bow * 0.6;
        }
        const nz = Math.sqrt(Math.max(0, 1 - nx * nx - ny * ny));
        d[o] = Math.round((nx * 0.5 + 0.5) * 255);
        d[o + 1] = Math.round((0.5 - ny * 0.5) * 255);
        d[o + 2] = Math.round((nz * 0.5 + 0.5) * 255);
        d[o + 3] = 255;
      }
    }
    g.putImageData(img, 0, 0);
  }, { srgb: false });
  return { map, rough, emissive, normal };
}
