import * as THREE from 'three';
import { mulberry32 } from '../../core/rng.js';

// Per-building stone walling (procedural, tileable). One tile holds `courses` courses of blocks laid
// with broken joints; the material's scale is the tile size in metres. Each set has:
//   map        albedo: per-block tone, mottling, bedding, speckle; mortar close to the stone colour
//              (joints read through relief and shading, not paint)
//   normalMap  from a metric height field: recessed joints, chamfered arrises, tooled or rock faces
//   roughnessMap  G = roughness (per block, joints rougher)
//   idMap      nearest-filtered: R = block id, G = block start (fraction of the tile) so the shader
//              can give every block of every tile its own tint (no repeat at the tile period)
//
// Options: seed, courses, heights (relative course-height pattern), len [min, max] block length in
// course heights, joint (m), chamfer (m), depth (joint depth, m), face 'tooled' | 'rock' | 'smooth',
// rock (rock-face relief, m), tone [r, g, b] (0..255), toneVar, warm (warm/cool spread), mottle,
// speckle, bedding, mortar (multiplier of the tone), tile (m), res.

const cache = new Map();

// Cost accounting (read by QA probes): main-thread generation time per set and the GPU bytes of
// the textures as allocated (RGBA8; mip chains on the filtered maps).
export const stoneStats = { sets: [], ms: 0, bytes: 0 };
if (typeof globalThis !== 'undefined') (globalThis.__lmStats ??= {}).stone = stoneStats;

function tileNoise(rnd, p) {
  const v = new Float32Array(p * p);
  for (let i = 0; i < v.length; i++) v[i] = rnd();
  return (x, y) => {
    const xi = Math.floor(x), yi = Math.floor(y);
    const fx = x - xi, fy = y - yi;
    const sx = fx * fx * (3 - 2 * fx), sy = fy * fy * (3 - 2 * fy);
    const i0 = ((xi % p) + p) % p, j0 = ((yi % p) + p) % p, i1 = (i0 + 1) % p, j1 = (j0 + 1) % p;
    const a = v[j0 * p + i0], b = v[j0 * p + i1], c = v[j1 * p + i0], d = v[j1 * p + i1];
    return a + (b - a) * sx + (c - a) * sy + (a - b - c + d) * sx * sy;
  };
}

function toTex(canvas, { srgb, nearest = false }) {
  const t = new THREE.CanvasTexture(canvas);
  t.colorSpace = srgb ? THREE.SRGBColorSpace : THREE.NoColorSpace;
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  if (nearest) {
    t.magFilter = THREE.NearestFilter;
    t.minFilter = THREE.NearestFilter;
    t.generateMipmaps = false;
  } else t.anisotropy = 8;
  return t;
}

export function stoneMaps(key, o = {}) {
  if (cache.has(key)) return cache.get(key);
  const t0 = performance.now();
  const N = o.res || 512;
  const tile = o.tile || 4.8;
  const px = N / tile; // pixels per metre
  const rnd = mulberry32(o.seed || 7);
  const C = o.courses || 8;
  const pat = o.heights || [1];
  // course heights (px) summing to N; course joints fall on the tile edge
  let hs = [];
  for (let i = 0; i < C; i++) hs.push(pat[i % pat.length] * (1 + (o.hJit ?? 0.1) * (rnd() - 0.5)));
  const hsum = hs.reduce((a, b) => a + b, 0);
  hs = hs.map((h) => (h * N) / hsum);
  const ys = [0];
  for (let i = 0; i < C; i++) ys.push(i === C - 1 ? N : Math.round(ys[i] + hs[i]));
  const [lMin, lMax] = o.len || [1.6, 3.2];
  const blocks = [];
  let id = 0;
  for (let r = 0; r < C; r++) {
    const ch = ys[r + 1] - ys[r];
    const ws = [];
    let s = 0;
    while (s < N) {
      const w = ch * (lMin + rnd() * (lMax - lMin));
      ws.push(w);
      s += w;
    }
    if (ws.length > 1 && s - N > ws[ws.length - 1] * 0.5) {
      s -= ws.pop();
    }
    const k = N / s;
    // offset so that no block starts within 4 px of the tile seam (keeps the id lookup robust)
    let off = rnd() * N;
    for (let tries = 0; tries < 12; tries++) {
      let x = off, bad = false;
      for (const w of ws) {
        const xm = ((x % N) + N) % N;
        if (xm < 4 || xm > N - 4) bad = true;
        x += w * k;
      }
      if (!bad) break;
      off += 9;
    }
    let x = off;
    for (const w of ws) {
      const x0 = Math.round(x), x1 = Math.round(x + w * k);
      blocks.push({ r, y0: ys[r], y1: ys[r + 1], x0, x1, id: (id * 97 + 13) % 251, v: rnd(), t: rnd(), q: rnd(), nx: rnd() * 64, ny: rnd() * 64 });
      id++;
      x += w * k;
    }
  }

  const H = new Float32Array(N * N);
  const map = document.createElement('canvas');
  map.width = map.height = N;
  const rough = document.createElement('canvas');
  rough.width = rough.height = N;
  const idc = document.createElement('canvas');
  idc.width = idc.height = N;
  const mi = map.getContext('2d').createImageData(N, N), md = mi.data;
  const ri = rough.getContext('2d').createImageData(N, N), rd = ri.data;
  const ii = idc.getContext('2d').createImageData(N, N), id8 = ii.data;

  const n1 = tileNoise(rnd, 16), n2 = tileNoise(rnd, 64), n3 = tileNoise(rnd, 256), nr = tileNoise(rnd, 32);
  const tone = o.tone || [205, 198, 186];
  const toneVar = o.toneVar ?? 0.08, warm = o.warm ?? 0.04, mottle = o.mottle ?? 0.08, speckle = o.speckle ?? 0.04;
  const bedding = o.bedding ?? 0.03, mortar = o.mortar ?? 0.86;
  const J = Math.max(1, (o.joint ?? 0.008) * px) / 2; // half joint (px)
  const CH = Math.max(0.6, (o.chamfer ?? 0.012) * px);
  const face = o.face || 'tooled';
  const rockAmp = o.rock ?? 0.05; // metres of relief on rock faces
  const depth = o.depth ?? 0.015; // joint depth (m)
  const tool = o.tool ?? 0.0015; // tooling relief (m)

  for (const b of blocks) {
    const bw = b.x1 - b.x0, bh = b.y1 - b.y0;
    const shade = 1 + toneVar * (b.v - 0.5) * 2;
    const wv = warm * (b.t - 0.5) * 2;
    const cr = tone[0] * shade * (1 + wv), cg = tone[1] * shade, cb = tone[2] * shade * (1 - wv);
    const bs = Math.round((((b.x0 % N) + N) % N) / N * 255);
    const broughG = 0.78 + b.q * 0.18;
    for (let y = b.y0; y < b.y1; y++) {
      const dy = Math.min(y + 0.5 - b.y0, b.y1 - y - 0.5);
      const vy = (y + 0.5 - b.y0) / bh;
      for (let xx = b.x0; xx < b.x1; xx++) {
        const x = ((xx % N) + N) % N;
        const i = y * N + x;
        const dx = Math.min(xx + 0.5 - b.x0, b.x1 - xx - 0.5);
        const de = Math.min(dx, dy) - J; // px into the block from the joint edge
        const u = x / N, v = y / N;
        const m1 = n1(u * 16, v * 16), m2 = n2(u * 64, v * 64), m3 = n3(u * 256, v * 256);
        let h, r, g, bl, ro;
        if (de < 0) {
          // joint: recessed mortar, a little grain
          h = -depth + (m3 - 0.5) * 0.002;
          const mk = mortar * (0.94 + 0.12 * (m2 - 0.5));
          r = tone[0] * mk;
          g = tone[1] * mk;
          bl = tone[2] * mk;
          ro = 255;
        } else {
          const e = Math.min(1, de / CH);
          let f;
          if (face === 'rock') {
            // rock (pitched) face: bulging, irregular, falling away at the arris
            const lx = b.nx + ((xx - b.x0) / N) * 32, ly = b.ny + ((y - b.y0) / N) * 32;
            const rn = nr(lx, ly) * 0.65 + n2(u * 64 + b.nx, v * 64) * 0.35;
            const pitch = Math.min(1, de / (CH * 4));
            f = rockAmp * (0.35 + 0.65 * rn) * Math.sqrt(pitch) - (1 - e) * depth * 0.6;
          } else {
            f = -(1 - Math.sin((e * Math.PI) / 2)) * depth * 0.7;
            f += (face === 'smooth' ? 0.3 : 1) * tool * ((m3 - 0.5) * 1.4 + (m2 - 0.5) * 0.8);
          }
          h = f;
          const mot = 1 + mottle * ((m1 - 0.5) * 1.4 + (m2 - 0.5) * 0.9);
          const bed = 1 + bedding * Math.sin(vy * 9.0 + m1 * 6.0 + b.nx);
          const sp = 1 + speckle * ((rnd() - 0.5) * 2) ** 3 * 2.5;
          const cav = 0.86 + 0.14 * e;
          const k = mot * bed * sp * cav;
          r = cr * k;
          g = cg * k;
          bl = cb * k;
          ro = Math.round(255 * Math.min(1, broughG + (1 - e) * 0.08 + (m3 - 0.5) * 0.06));
        }
        H[i] = h;
        const o4 = i * 4;
        md[o4] = r;
        md[o4 + 1] = g;
        md[o4 + 2] = bl;
        md[o4 + 3] = 255;
        rd[o4] = 255;
        rd[o4 + 1] = ro;
        rd[o4 + 2] = 0;
        rd[o4 + 3] = 255;
        id8[o4] = b.id;
        id8[o4 + 1] = bs;
        id8[o4 + 2] = 0;
        id8[o4 + 3] = 255;
      }
    }
  }
  map.getContext('2d').putImageData(mi, 0, 0);
  rough.getContext('2d').putImageData(ri, 0, 0);
  idc.getContext('2d').putImageData(ii, 0, 0);

  // normal map from the metric height field
  const nc = document.createElement('canvas');
  nc.width = nc.height = N;
  const ni = nc.getContext('2d').createImageData(N, N), nd = ni.data;
  const k = px / 2; // central difference over 2 px, height in metres -> slope
  for (let y = 0; y < N; y++) {
    const ym = ((y - 1 + N) % N) * N, yp = ((y + 1) % N) * N;
    for (let x = 0; x < N; x++) {
      const xm = (x - 1 + N) % N, xp = (x + 1) % N;
      const dx = (H[y * N + xp] - H[y * N + xm]) * k;
      const dy = (H[yp + x] - H[ym + x]) * k;
      const len = Math.hypot(dx, dy, 1);
      const o4 = (y * N + x) * 4;
      nd[o4] = (-dx / len) * 127.5 + 127.5;
      nd[o4 + 1] = (dy / len) * 127.5 + 127.5;
      nd[o4 + 2] = (1 / len) * 127.5 + 127.5;
      nd[o4 + 3] = 255;
    }
  }
  nc.getContext('2d').putImageData(ni, 0, 0);
  const set = {
    map: toTex(map, { srgb: true }),
    normalMap: toTex(nc, { srgb: false }),
    roughnessMap: toTex(rough, { srgb: false }),
    idMap: toTex(idc, { srgb: false, nearest: true }),
    texels: N,
  };
  const ms = performance.now() - t0;
  const bytes = Math.round(N * N * 4 * (3 * (4 / 3) + 1));
  stoneStats.sets.push({ key, res: N, ms: Math.round(ms) });
  stoneStats.ms += ms;
  stoneStats.bytes += bytes;
  cache.set(key, set);
  return set;
}

/** Stone presets per building (tile metres in `tile`; pass the same value as the material scale). */
export const STONES = {
  // Marsh Chapel: pale buff limestone, random-coursed ashlar (high and low courses), tooled face
  marsh: { seed: 311, tile: 4.8, courses: 11, heights: [1, 0.62, 1, 0.8, 0.62, 1.15, 0.7], len: [1.4, 3.0], joint: 0.009, chamfer: 0.012, depth: 0.014, face: 'tooled', tool: 0.0016, tone: [220, 212, 196], toneVar: 0.05, warm: 0.03, mottle: 0.07, speckle: 0.03, bedding: 0.012, mortar: 0.9 },
  // MFA: pale grey granite in long, tall courses, fine joints, a fine even grain (no blotches)
  mfa: { seed: 523, tile: 6.0, courses: 8, heights: [1, 1, 0.7], len: [1.6, 3.4], joint: 0.006, chamfer: 0.01, depth: 0.012, face: 'smooth', tool: 0.0012, tone: [206, 204, 199], toneVar: 0.045, warm: 0.024, mottle: 0.04, speckle: 0.018, bedding: 0.01, mortar: 0.9 },
  // Trinity: rock-faced pinkish-buff granite, broken coursing, deep wide joints
  trinity: { seed: 877, tile: 3.6, courses: 9, heights: [1, 0.55, 0.8, 1.1, 0.6, 0.9], hJit: 0.25, len: [1.1, 2.6], joint: 0.022, chamfer: 0.02, depth: 0.03, face: 'rock', rock: 0.055, tone: [188, 156, 128], toneVar: 0.11, warm: 0.07, mottle: 0.09, speckle: 0.05, bedding: 0.0, mortar: 0.8 },
  // brownstone trim (Longmeadow sandstone): dressed, soft, warm
  brownstone: { seed: 919, tile: 3.2, courses: 6, heights: [1], len: [1.6, 3.0], joint: 0.008, chamfer: 0.012, depth: 0.012, face: 'tooled', tool: 0.002, tone: [146, 92, 72], toneVar: 0.08, warm: 0.04, mottle: 0.12, speckle: 0.05, bedding: 0.06, mortar: 0.86 },
  // Northeastern: smooth Indiana limestone base and trim
  neu: { seed: 1201, tile: 4.8, courses: 8, heights: [1, 1, 0.75], len: [1.6, 3.2], joint: 0.007, chamfer: 0.008, depth: 0.01, face: 'smooth', tool: 0.001, tone: [216, 209, 194], toneVar: 0.035, warm: 0.025, mottle: 0.045, speckle: 0.02, bedding: 0.0, mortar: 0.9 },
};
