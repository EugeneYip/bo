import * as THREE from 'three';
import { hash2 } from '../core/rng.js';

// Deterministic, tileable noise textures shared by the sky (clouds), water, weather and foliage.
// Generated once on the CPU with core/rng.js hashing so every load is identical.

function tileNoise(x, y, period, salt) {
  const xi = Math.floor(x), yi = Math.floor(y);
  const xf = x - xi, yf = y - yi;
  const u = xf * xf * (3 - 2 * xf), v = yf * yf * (3 - 2 * yf);
  const x0 = ((xi % period) + period) % period, y0 = ((yi % period) + period) % period;
  const x1 = (x0 + 1) % period, y1 = (y0 + 1) % period;
  const a = hash2(x0, y0, salt), b = hash2(x1, y0, salt), c = hash2(x0, y1, salt), d = hash2(x1, y1, salt);
  return a + (b - a) * u + (c - a) * v + (a - b - c + d) * u * v;
}

function tileFbm(x, y, period, octaves, salt, gain = 0.5) {
  let amp = 0.5, sum = 0, norm = 0, f = 1;
  for (let o = 0; o < octaves; o++) {
    sum += amp * tileNoise(x * f, y * f, period * f, salt + o * 31);
    norm += amp;
    amp *= gain;
    f *= 2;
  }
  return sum / norm;
}

function tileWorley(x, y, period, salt) {
  const xi = Math.floor(x), yi = Math.floor(y);
  let best = 9;
  for (let j = -1; j <= 1; j++) {
    for (let i = -1; i <= 1; i++) {
      const cx = xi + i, cy = yi + j;
      const wx = ((cx % period) + period) % period, wy = ((cy % period) + period) % period;
      const px = cx + hash2(wx, wy, salt), py = cy + hash2(wx, wy, salt + 7);
      const d = (px - x) * (px - x) + (py - y) * (py - y);
      if (d < best) best = d;
    }
  }
  return Math.sqrt(best);
}

let _cloudTex = null;
/**
 * 256² RGBA tileable noise:
 *  R = billowy fbm (4 cells base), G = fbm (8 cells), B = inverted worley (6 cells), A = fine fbm (32 cells).
 */
export function getNoiseTexture() {
  if (_cloudTex) return _cloudTex;
  const N = 256;
  const data = new Uint8Array(N * N * 4);
  for (let y = 0; y < N; y++) {
    for (let x = 0; x < N; x++) {
      const u = x / N, v = y / N;
      const r = tileFbm(u * 4, v * 4, 4, 6, 11);
      const g = tileFbm(u * 8, v * 8, 8, 5, 101);
      const w = 1 - Math.min(1, tileWorley(u * 6, v * 6, 6, 202) * 1.1);
      const w2 = 1 - Math.min(1, tileWorley(u * 12, v * 12, 12, 303) * 1.1);
      const b = w * 0.7 + w2 * 0.3;
      const a = tileFbm(u * 32, v * 32, 32, 3, 404);
      const i = (y * N + x) * 4;
      data[i] = Math.round(THREE.MathUtils.clamp((r - 0.5) * 1.6 + 0.5, 0, 1) * 255);
      data[i + 1] = Math.round(THREE.MathUtils.clamp((g - 0.5) * 1.6 + 0.5, 0, 1) * 255);
      data[i + 2] = Math.round(THREE.MathUtils.clamp(b, 0, 1) * 255);
      data[i + 3] = Math.round(THREE.MathUtils.clamp((a - 0.5) * 1.5 + 0.5, 0, 1) * 255);
    }
  }
  const tex = new THREE.DataTexture(data, N, N, THREE.RGBAFormat, THREE.UnsignedByteType);
  tex.wrapS = tex.wrapT = THREE.RepeatWrapping;
  tex.magFilter = THREE.LinearFilter;
  tex.minFilter = THREE.LinearMipmapLinearFilter;
  tex.generateMipmaps = true;
  tex.colorSpace = THREE.NoColorSpace;
  tex.needsUpdate = true;
  tex.name = 'wfb-noise';
  _cloudTex = tex;
  return tex;
}

let _waveNormal = null;
/**
 * 256² tileable water normal map built from a sum of periodic directional waves plus fbm ripples.
 * RGB = tangent-space normal (x, y(up->z), packed), A = height/foam hint.
 */
export function getWaveNormalTexture() {
  if (_waveNormal) return _waveNormal;
  const N = 256;
  const h = new Float32Array(N * N);
  // integer wave vectors keep the field periodic over the tile
  // a broad directional spectrum (deterministic) instead of a few regular crests: many short
  // wave trains in scattered directions so the tile has no dominant, visibly repeating lines
  const waves = [];
  for (let k = 0; k < 26; k++) {
    const mag = 3 + Math.pow(hash2(k, 3, 901), 1.6) * 22;
    const ang = 0.35 + (hash2(k, 5, 902) - 0.5) * 2.6 + (k % 3 === 0 ? Math.PI * hash2(k, 7, 903) : 0);
    const kx = Math.round(Math.cos(ang) * mag), ky = Math.round(Math.sin(ang) * mag);
    if (kx === 0 && ky === 0) continue;
    waves.push([kx, ky, 0.9 * Math.pow(Math.hypot(kx, ky) / 3, -1.05) * (0.7 + 0.6 * hash2(k, 9, 904))]);
  }
  for (let y = 0; y < N; y++) {
    for (let x = 0; x < N; x++) {
      const u = x / N, v = y / N;
      let s = 0;
      for (let k = 0; k < waves.length; k++) {
        const [kx, ky, a] = waves[k];
        const ph = 2 * Math.PI * (kx * u + ky * v) + k * 1.7;
        // sharpened crests (trochoid-like)
        const c = Math.sin(ph);
        s += a * (c > 0 ? Math.pow(c, 1.4) : -Math.pow(-c, 0.8) * 0.8);
      }
      s += (tileFbm(u * 16, v * 16, 16, 4, 77) - 0.5) * 1.3 + (tileFbm(u * 32, v * 32, 32, 3, 78) - 0.5) * 0.35;
      h[y * N + x] = s;
    }
  }
  const data = new Uint8Array(N * N * 4);
  const strength = 2.2;
  let hmin = Infinity, hmax = -Infinity;
  for (let i = 0; i < h.length; i++) {
    hmin = Math.min(hmin, h[i]);
    hmax = Math.max(hmax, h[i]);
  }
  for (let y = 0; y < N; y++) {
    for (let x = 0; x < N; x++) {
      const l = h[y * N + ((x + N - 1) % N)], r = h[y * N + ((x + 1) % N)];
      const d = h[((y + N - 1) % N) * N + x], t = h[((y + 1) % N) * N + x];
      let nx = (l - r) * strength, ny = (d - t) * strength, nz = 1;
      const len = Math.hypot(nx, ny, nz);
      nx /= len;
      ny /= len;
      nz /= len;
      const i = (y * N + x) * 4;
      data[i] = Math.round((nx * 0.5 + 0.5) * 255);
      data[i + 1] = Math.round((ny * 0.5 + 0.5) * 255);
      data[i + 2] = Math.round((nz * 0.5 + 0.5) * 255);
      data[i + 3] = Math.round(((h[y * N + x] - hmin) / (hmax - hmin)) * 255);
    }
  }
  const tex = new THREE.DataTexture(data, N, N, THREE.RGBAFormat, THREE.UnsignedByteType);
  tex.wrapS = tex.wrapT = THREE.RepeatWrapping;
  tex.magFilter = THREE.LinearFilter;
  tex.minFilter = THREE.LinearMipmapLinearFilter;
  tex.generateMipmaps = true;
  tex.anisotropy = 8;
  tex.colorSpace = THREE.NoColorSpace;
  tex.needsUpdate = true;
  tex.name = 'wfb-waves';
  _waveNormal = tex;
  return tex;
}

export { tileFbm, tileNoise };
