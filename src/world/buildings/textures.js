import * as THREE from 'three';
import { releaseAfterUpload } from '../../core/perf/texrelease.js';
import { hash2 } from '../../core/rng.js';

// Facade texture arrays.
//   photo array (1k, CC0 Poly Haven scans): 0 brick, 1 ashlar (brownstone/limestone), 2 granite, 3 concrete,
//                                           4..6 = layers 16..18 (dark plum, buff and bright red brick)
//   proc  array (512, generated here):      4.. see LAYER below
// Each array is a pair of DataArrayTextures:
//   A = albedo.rgb (sRGB) + ambient occlusion (a)
//   B = normal.xy (r,g) + roughness (b) + metalness (a)

export const LAYER = {
  BRICK: 0,
  ASHLAR: 1,
  GRANITE: 2,
  CONCRETE: 3,
  PAINT: 4,
  IRON: 5,
  SLATE: 6,
  TAR: 7,
  DOOR: 8,
  LOUVER: 9,
  PANEL: 10,
  FOLIAGE: 11,
  STUCCO: 12,
  WOOD: 13,
  POLISHED: 14,
  GRILLE: 15,
  // extra scanned layers appended after the procedural block (photo array slots 4..6)
  BRICK_DARK: 16,
  BRICK_BUFF: 17,
  BRICK_RED: 18,
  // procedural again (proc array slot 12): painted lap siding for the wood-frame houses
  CLAPBOARD: 19,
};
export const PHOTO_LAYERS = 4;
export const isBrick = (layer) => layer === 0 || layer === 16 || layer === 17 || layer === 18;

/** metres covered by one texture repeat, per layer (normalized-UV layers use 1). */
export const LAYER_METRES = [0.85, 2.0, 4.4, 3.6, 2, 1.5, 2.2, 4, 1, 1, 3, 0.8, 2.5, 1.2, 1.6, 1, 1.8, 1.65, 1.15, 1.2];

const PHOTO = [
  { id: 'red_brick_03', desat: 0, mean: null },
  { id: 'sandstone_blocks_08', desat: 1, mean: 0.66, contrast: 1.6 },
  { id: 'granite_wall', desat: 0.88, mean: 0.6, contrast: 1.0 },
  { id: 'concrete_wall_008', desat: 0.8, mean: 0.62, contrast: 1.1 },
  { id: 'brick_wall_10', desat: 0, mean: null },
  { id: 'brick_wall_003', desat: 0, mean: null },
  { id: 'brick_4', desat: 0, mean: null },
];

const BASE = `${(import.meta.env && import.meta.env.BASE_URL) || "./"}assets/tex/`;

async function loadImage(url) {
  const res = await fetch(url);
  if (!res.ok) throw new Error(`${res.status} ${url}`);
  const blob = await res.blob();
  return createImageBitmap(blob);
}

function pixels(img, size) {
  // (an OffscreenCanvas on procworker.js's thread: the same CPU-backed 2D canvas)
  const c = typeof document !== 'undefined' ? document.createElement('canvas') : new OffscreenCanvas(size, size);
  c.width = c.height = size;
  const g = c.getContext('2d', { willReadFrequently: true });
  // draw flipped so that row 0 = bottom of the image (GL texture convention)
  g.translate(0, size);
  g.scale(1, -1);
  g.drawImage(img, 0, 0, size, size);
  return g.getImageData(0, 0, size, size).data;
}

function makeArray(data, size, layers, srgb) {
  const t = new THREE.DataArrayTexture(data, size, size, layers);
  t.format = THREE.RGBAFormat;
  t.type = THREE.UnsignedByteType;
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.minFilter = THREE.LinearMipmapLinearFilter;
  t.magFilter = THREE.LinearFilter;
  t.generateMipmaps = true;
  t.colorSpace = srgb ? THREE.SRGBColorSpace : THREE.NoColorSpace;
  t.needsUpdate = true;
  // [perf] static layers: the Uint8Array copy (28 MB per photo array) is freed after the upload
  return releaseAfterUpload(t);
}

/** The scanned layers' pixels { A, B } (also run by procworker.js, with an absolute `base`). */
export async function photoArrayData(size = 1024, base = BASE) {
  const layerBytes = size * size * 4;
  const A = new Uint8Array(layerBytes * PHOTO.length);
  const B = new Uint8Array(layerBytes * PHOTO.length);
  await Promise.all(
    PHOTO.map(async (L, li) => {
      const [diff, nor, arm] = await Promise.all(['diff', 'nor_gl', 'arm'].map((m) => loadImage(`${base}${L.id}/${L.id}_${m}.webp`)));
      const d = pixels(diff, size), n = pixels(nor, size), r = pixels(arm, size);
      const o = li * layerBytes;
      // luminance statistics for normalization
      let mean = 0;
      if (L.mean != null) {
        for (let i = 0; i < layerBytes; i += 4) mean += 0.299 * d[i] + 0.587 * d[i + 1] + 0.114 * d[i + 2];
        mean /= (layerBytes / 4) * 255;
      }
      for (let i = 0; i < layerBytes; i += 4) {
        let R = d[i] / 255, G = d[i + 1] / 255, Bc = d[i + 2] / 255;
        if (L.mean != null) {
          const l = 0.299 * R + 0.587 * G + 0.114 * Bc;
          R += (l - R) * L.desat;
          G += (l - G) * L.desat;
          Bc += (l - Bc) * L.desat;
          const k = L.mean / Math.max(0.05, mean);
          const c = L.contrast || 1;
          R = (R - mean) * c + mean;
          G = (G - mean) * c + mean;
          Bc = (Bc - mean) * c + mean;
          R *= k;
          G *= k;
          Bc *= k;
        }
        A[o + i] = Math.max(0, Math.min(255, R * 255));
        A[o + i + 1] = Math.max(0, Math.min(255, G * 255));
        A[o + i + 2] = Math.max(0, Math.min(255, Bc * 255));
        A[o + i + 3] = r[i]; // AO
        B[o + i] = n[i];
        B[o + i + 1] = n[i + 1];
        B[o + i + 2] = r[i + 1]; // roughness
        B[o + i + 3] = r[i + 2]; // metalness
      }
      diff.close?.();
      nor.close?.();
      arm.close?.();
    }),
  );
  return { A, B, S: size, nLayers: PHOTO.length };
}

/** Load the four scanned PBR sets into texture arrays (size 1024 or 512). */
export async function loadPhotoArrays(size = 1024, anisotropy = 8) {
  return arrayTextures(await photoArrayData(size), anisotropy);
}

// ------------------------------------------------------------------------------------------------
// Procedural layers

function vnoise(x, y, period, salt) {
  // tileable value noise: x,y in cells, wraps at `period`
  const xi = Math.floor(x), yi = Math.floor(y);
  const xf = x - xi, yf = y - yi;
  const u = xf * xf * (3 - 2 * xf), v = yf * yf * (3 - 2 * yf);
  const x0 = ((xi % period) + period) % period, y0 = ((yi % period) + period) % period;
  const x1 = (x0 + 1) % period, y1 = (y0 + 1) % period;
  const a = hash2(x0, y0, salt), b = hash2(x1, y0, salt), c = hash2(x0, y1, salt), d = hash2(x1, y1, salt);
  return a + (b - a) * u + (c - a) * v + (a - b - c + d) * u * v;
}
function fbm(x, y, period, oct, salt) {
  let s = 0, amp = 0.5, n = 0, f = 1;
  for (let i = 0; i < oct; i++) {
    s += vnoise(x * f, y * f, period * f, salt + i * 31) * amp;
    n += amp;
    amp *= 0.5;
    f *= 2;
  }
  return s / n;
}

/** Each generator fills height H (0..1), albedo (linear-ish 0..1 sRGB) RGB, rough, metal, ao arrays. */
const GEN = {
  [LAYER.PAINT](S, p) {
    p.each((x, y) => {
      const n = fbm(x / 64, y / 64, S / 64, 4, 11);
      const brush = fbm(x / 128, y / 6, S / 128, 2, 12);
      return { h: n * 0.25 + brush * 0.1, c: [0.86 + (n - 0.5) * 0.06, 0.86 + (n - 0.5) * 0.06, 0.85 + (n - 0.5) * 0.06], r: 0.45 + n * 0.15 };
    });
  },
  [LAYER.IRON](S, p) {
    p.each((x, y) => {
      const n = fbm(x / 32, y / 32, S / 32, 4, 21);
      return { h: n * 0.2, c: [0.5 + n * 0.08, 0.5 + n * 0.08, 0.5 + n * 0.08], r: 0.38 + n * 0.2 };
    });
  },
  [LAYER.SLATE](S, p) {
    const rows = 12, rowH = S / rows;
    p.each((x, y) => {
      const row = Math.floor(y / rowH);
      const fy = (y - row * rowH) / rowH;
      const cols = 7;
      const tw = S / cols;
      const xs = x + (row % 2) * tw * 0.5 + hash2(row, 7, 3) * 13;
      const col = Math.floor(xs / tw) % cols;
      const fx = (xs % tw) / tw;
      const k = hash2(col, row, 5);
      const gap = fx < 0.03 || fx > 0.97 ? 1 : 0;
      const n = fbm(x / 24, y / 24, S / 24, 3, 9);
      const base = 0.3 + k * 0.12 + n * 0.06;
      const tintP = hash2(col, row, 8);
      const c = [base * (0.95 + tintP * 0.08), base * 0.98, base * (1.05 + (1 - tintP) * 0.08)];
      const edge = fy < 0.08 ? 0.75 : 1;
      return { h: gap ? 0 : 0.35 + (1 - fy) * 0.55 + n * 0.1, c: c.map((v) => v * (gap ? 0.4 : edge)), r: 0.55 + k * 0.2, ao: gap ? 0.5 : 1 - (fy < 0.06 ? 0.3 : 0) };
    });
  },
  [LAYER.TAR](S, p) {
    p.each((x, y) => {
      const n = fbm(x / 48, y / 48, S / 48, 4, 31);
      const g = hash2(x, y, 33);
      const patch = fbm(x / 160, y / 160, S / 160, 2, 35);
      const v = 0.26 + (g - 0.5) * 0.12 + n * 0.08 + (patch > 0.6 ? 0.06 : 0);
      return { h: g * 0.35 + n * 0.3, c: [v, v * 0.98, v * 0.95], r: 0.93 };
    });
  },
  [LAYER.DOOR](S, p) {
    // normalized door: 2 columns x 3 rows of raised-and-fielded panels (top row shorter), each with a
    // deep bevel and a quirk groove that catch the light, and a letter slot on a plate in the lock rail.
    // Heights are steep on purpose: they only feed the normal map, which mipmaps soften with distance.
    const stile = 0.13, rail = 0.07, AS = 2.0; // AS: door height / width, so bevels are even in metres
    const rowsY = [[0.07, 0.36], [0.44, 0.72], [0.78, 0.93]];
    const rects = [];
    for (const [a, b] of rowsY) {
      rects.push([stile, 0.5 - rail / 2, a * AS, b * AS]);
      rects.push([0.5 + rail / 2, 1 - stile, a * AS, b * AS]);
    }
    p.each((x, y) => {
      const u = x / S, v = y / S, vm = v * AS;
      let dIn = -1, dOut = 9;
      for (const [x0, x1, y0, y1] of rects) {
        const dx = Math.max(x0 - u, 0, u - x1), dy = Math.max(y0 - vm, 0, vm - y1);
        if (dx === 0 && dy === 0) dIn = Math.max(dIn, Math.min(u - x0, x1 - u, vm - y0, y1 - vm));
        else dOut = Math.min(dOut, Math.hypot(dx, dy));
      }
      const n = fbm(x / 40, y / 40, S / 40, 3, 41);
      const grain = fbm(x / 6, y / 90, S / 6, 2, 43); // brushed paint runs along the stiles
      let h, ao = 1, c = 0.84 + (grain - 0.5) * 0.06;
      if (dIn >= 0) {
        if (dIn < 0.009) { h = 0.2; ao = 0.42; c = 0.5; } // quirk groove
        else if (dIn < 0.05) { const t = (dIn - 0.009) / 0.041; h = 0.2 + t * 4.2; ao = 0.62 + 0.38 * t; c = 0.7 + 0.16 * t; } // bevel
        else { h = 4.4 + Math.min(dIn - 0.05, 0.04) * 6; c = 0.88 + (grain - 0.5) * 0.05; } // fielded panel
      } else {
        // stiles and rails with a small ovolo sticking at the panel edge
        h = 3.6 * Math.min(1, dOut / 0.014);
        ao = dOut < 0.014 ? 0.55 + 0.45 * (dOut / 0.014) : 1;
        if (dOut < 0.014) c = 0.62 + 0.22 * (dOut / 0.014);
      }
      // letter slot on its plate in the lock rail
      if (u > 0.33 && u < 0.67 && v > 0.382 && v < 0.418) {
        const inSlot = u > 0.36 && u < 0.64 && v > 0.393 && v < 0.407;
        h = inSlot ? 3.0 : 4.6;
        c = inSlot ? 0.05 : 0.95;
        ao = inSlot ? 0.3 : 1;
      }
      return { h: h + n * 0.06, c: [c, c, c], r: 0.3 + n * 0.1, ao };
    });
  },
  [LAYER.LOUVER](S, p) {
    const slats = 26;
    p.each((x, y) => {
      const u = x / S, v = y / S;
      const border = u < 0.1 || u > 0.9 || v < 0.05 || v > 0.95 || (v > 0.49 && v < 0.53);
      let h = 0.7, ao = 1, c = 0.82;
      if (!border) {
        const f = (v * slats) % 1;
        h = 0.25 + f * 0.6;
        ao = f < 0.15 ? 0.55 : 1;
        c = f < 0.12 ? 0.35 : 0.8;
      }
      return { h, c: [c, c, c], r: 0.45, ao };
    });
  },
  [LAYER.PANEL](S, p) {
    p.each((x, y) => {
      const pw = S / 2, ph = S / 4;
      const fx = (x % pw) / pw, fy = (y % ph) / ph;
      const seam = fx < 0.01 || fx > 0.99 || fy < 0.02 || fy > 0.98;
      const k = hash2(Math.floor(x / pw), Math.floor(y / ph), 51);
      const n = fbm(x / 64, y / 64, S / 64, 3, 52);
      const c = seam ? 0.25 : 0.72 + k * 0.08 + n * 0.04;
      return { h: seam ? 0.2 : 0.6, c: [c, c, c * 1.02], r: 0.3 + n * 0.15, m: 0.65, ao: seam ? 0.6 : 1 };
    });
  },
  [LAYER.FOLIAGE](S, p) {
    p.each((x, y) => {
      const n = fbm(x / 20, y / 20, S / 20, 4, 61);
      const leaf = fbm(x / 7, y / 7, S / 7, 2, 62);
      const fl = hash2(Math.floor(x / 9), Math.floor(y / 9), 63);
      const flk = hash2(Math.floor(x / 9), Math.floor(y / 9), 64);
      let c = [0.12 + leaf * 0.1, 0.28 + leaf * 0.18 + n * 0.08, 0.08 + leaf * 0.06];
      let h = n * 0.6 + leaf * 0.4;
      if (fl > 0.82 && n > 0.45) {
        const pal = [[0.85, 0.12, 0.12], [0.95, 0.5, 0.65], [0.95, 0.92, 0.85], [0.98, 0.75, 0.15], [0.7, 0.2, 0.55]];
        c = pal[Math.floor(flk * pal.length)];
        h += 0.2;
      }
      return { h, c, r: 0.75, ao: 0.6 + n * 0.4 };
    });
  },
  [LAYER.STUCCO](S, p) {
    p.each((x, y) => {
      const n = fbm(x / 16, y / 16, S / 16, 4, 71);
      const g = hash2(x, y, 72);
      const v = 0.8 + (n - 0.5) * 0.08 + (g - 0.5) * 0.03;
      return { h: n * 0.5 + g * 0.15, c: [v, v * 0.99, v * 0.97], r: 0.85 };
    });
  },
  [LAYER.WOOD](S, p) {
    p.each((x, y) => {
      const n = fbm(x / 8, y / 96, S / 8, 4, 81);
      const ring = Math.sin((x / S) * 60 + n * 8) * 0.5 + 0.5;
      const v = 0.42 + ring * 0.12 + n * 0.1;
      return { h: ring * 0.2, c: [v, v * 0.7, v * 0.48], r: 0.5 + ring * 0.1 };
    });
  },
  [LAYER.POLISHED](S, p) {
    p.each((x, y) => {
      const g = hash2(x, y, 91);
      const n = fbm(x / 10, y / 10, S / 10, 3, 92);
      const v = 0.32 + (g > 0.85 ? 0.25 : 0) + (g < 0.12 ? -0.12 : 0) + n * 0.1;
      const slab = (x % (S / 2)) < 2 || (y % (S / 2)) < 2;
      return { h: slab ? 0.3 : 0.6, c: [v, v * 0.98, v * 0.96], r: 0.18 + n * 0.08, ao: slab ? 0.7 : 1 };
    });
  },
  [LAYER.CLAPBOARD](S, p) {
    // eight 15 cm boards per 1.2 m repeat: each board thick at its butt edge and thinning upward
    // under the board above, with a shadow line beneath every lap and the odd staggered butt joint
    const rows = 8, rowH = S / rows;
    p.each((x, y) => {
      const row = Math.floor(y / rowH);
      const fy = (y - row * rowH) / rowH;
      const jx = (x + hash2(row, 3, 101) * S) % (S * 0.5);
      const joint = jx < 1.5;
      const n = fbm(x / 32, y / 32, S / 32, 3, 103);
      const k = hash2(row, Math.floor((x + hash2(row, 3, 101) * S) / (S * 0.5)), 105);
      const h = 0.22 + 0.7 * (1 - fy) + n * 0.03 - (joint ? 0.12 : 0);
      // the lap: a dark shadow line under each butt edge, and the board face lit a touch brighter
      // toward its thick lower edge, so the courses read as shadow lines from across the street
      const lap = Math.min(1, Math.max(0, (fy - 0.76) / 0.2));
      const v = 0.85 + (n - 0.5) * 0.05 + (k - 0.5) * 0.04 + 0.04 * (1 - fy) * (1 - lap) - 0.34 * lap * lap - (joint ? 0.08 : 0);
      return { h, c: [v, v * 0.995, v * 0.985], r: 0.5 + n * 0.12, ao: fy > 0.84 ? 0.45 : joint ? 0.75 : 1 };
    });
  },
  [LAYER.GRILLE](S, p) {
    p.each((x, y) => {
      const f = ((y / S) * 24) % 1;
      const v = f < 0.25 ? 0.18 : 0.62 + f * 0.1;
      return { h: f, c: [v, v, v], r: 0.5, m: 0.5, ao: f < 0.25 ? 0.5 : 1 };
    });
  },
};

/** The procedural layers' pixels: { A, B, S, nLayers } (pure, also run by procworker.js). */
export function procArrayData(size = 512) {
  const S = size;
  const nLayers = 16 - PHOTO_LAYERS + 1;
  const layerBytes = S * S * 4;
  const A = new Uint8Array(layerBytes * nLayers);
  const B = new Uint8Array(layerBytes * nLayers);
  const H = new Float32Array(S * S);
  for (let li = 0; li < nLayers; li++) {
    const gen = GEN[li < 16 - PHOTO_LAYERS ? li + PHOTO_LAYERS : li + 7];
    const o = li * layerBytes;
    const p = {
      each(fn) {
        for (let y = 0; y < S; y++) {
          for (let x = 0; x < S; x++) {
            const r = fn(x, y);
            const i = y * S + x;
            H[i] = r.h;
            const q = o + i * 4;
            A[q] = Math.max(0, Math.min(255, Math.pow(Math.max(0, r.c[0]), 1 / 2.2) * 255));
            A[q + 1] = Math.max(0, Math.min(255, Math.pow(Math.max(0, r.c[1]), 1 / 2.2) * 255));
            A[q + 2] = Math.max(0, Math.min(255, Math.pow(Math.max(0, r.c[2]), 1 / 2.2) * 255));
            A[q + 3] = Math.max(0, Math.min(255, (r.ao ?? 1) * 255));
            B[q + 2] = Math.max(0, Math.min(255, r.r * 255));
            B[q + 3] = Math.max(0, Math.min(255, (r.m || 0) * 255));
          }
        }
      },
    };
    if (gen) gen(S, p);
    // normals from height (tileable central differences)
    const strength = 2.5;
    for (let y = 0; y < S; y++) {
      for (let x = 0; x < S; x++) {
        const xl = (x + S - 1) % S, xr = (x + 1) % S, yd = (y + S - 1) % S, yu = (y + 1) % S;
        const dx = (H[y * S + xr] - H[y * S + xl]) * strength;
        const dy = (H[yu * S + x] - H[yd * S + x]) * strength;
        const L = Math.hypot(dx, dy, 1);
        const q = o + (y * S + x) * 4;
        B[q] = ((-dx / L) * 0.5 + 0.5) * 255;
        B[q + 1] = ((-dy / L) * 0.5 + 0.5) * 255;
      }
    }
  }
  return { A, B, S, nLayers };
}

function arrayTextures({ A, B, S, nLayers }, anisotropy) {
  const tA = makeArray(A, S, nLayers, true);
  const tB = makeArray(B, S, nLayers, false);
  tA.anisotropy = tB.anisotropy = anisotropy;
  return { A: tA, B: tB };
}

export function makeProcArrays(size = 512, anisotropy = 8) {
  return arrayTextures(procArrayData(size), anisotropy);
}

/** The array data of `kind` made on a worker thread; resolves null when workers are unavailable or fail. */
function workerArrayData(kind, size) {
  return new Promise((resolve) => {
    let w = null, done = false;
    const finish = (data) => {
      if (done) return;
      done = true;
      w?.terminate();
      resolve(data || null);
    };
    if (typeof Worker === 'undefined' || (kind === 'photo' && typeof OffscreenCanvas === 'undefined')) return finish(null);
    try {
      w = new Worker(new URL('./procworker.js', import.meta.url), { type: 'module' });
    } catch {
      return finish(null);
    }
    w.onmessage = (e) => finish(e.data && e.data.A ? e.data : null);
    w.onerror = (e) => {
      e.preventDefault?.();
      finish(null);
    };
    // the worker resolves URLs against its own script: hand it an absolute texture base
    w.postMessage({ kind, size, base: kind === 'photo' ? new URL(BASE, location.href).href : null });
  });
}

// [perf] start-up: worker runs started early in boot (prefetchArrays), by `${kind}:${size}`
const prefetched = new Map();

/**
 * [perf] Start making the array data of `kind` at `size` on a worker thread now (main.js calls this
 * at the start of boot through prefetchBuildingTextures), so it is ready when createBuildings asks
 * for it instead of being waited for there (2.5-6.5 s with nothing else to do, measured).
 */
export function prefetchArrays(kind, size) {
  const key = `${kind}:${size}`;
  if (!prefetched.has(key)) prefetched.set(key, workerArrayData(kind, size));
}

/**
 * [perf] The facade arrays generated on a worker thread while the main thread plans the buildings
 * (procedural layers 0.8-1.7 s and photo-layer processing 0.6-1.2 s of main-thread load time), or
 * earlier when prefetchArrays started them. The same functions run there, so the bytes are the
 * same; when workers are unavailable or fail, the arrays are made here as before.
 *   kind 'proc' -> makeProcArrays(size), 'photo' -> loadPhotoArrays(size)
 */
export function makeArraysAsync(kind, size, anisotropy = 8) {
  const key = `${kind}:${size}`;
  const data = prefetched.get(key) || workerArrayData(kind, size);
  // a run for another size (quality changed since boot) is not needed any more
  for (const k of [...prefetched.keys()]) if (k.startsWith(kind + ':')) prefetched.delete(k);
  return data.then((d) => (d ? arrayTextures(d, anisotropy) : kind === 'photo' ? loadPhotoArrays(size, anisotropy) : makeProcArrays(size, anisotropy)));
}
