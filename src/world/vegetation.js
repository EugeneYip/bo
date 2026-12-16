import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { RNG, hash2 } from '../core/rng.js';
import { PARKS, ROADS, ROAD_TYPES, WATER, LANDMARKS } from './mapdata.js';
import { pointInPoly } from './geom.js';
import { tileFbm, getNoiseTexture } from '../render/noise.js';

// Fall-foliage vegetation: instanced 3D trees (several species, leaf-card crowns with procedural
// alpha-tested leaf atlas, bark-textured trunks/branches, wind sway, back-lit translucency, LOD),
// near-camera grass tufts and fallen-leaf litter, Public Garden hedges and mum flower beds.
// All placement is deterministic (core/rng.js). Exposes ctx.vegetation:
//   { treeCount, trees: [{x,z,species,scale}], setWind(strength), isTree(x,z,r) }

const TAU = Math.PI * 2;
const C = (hex) => new THREE.Color(hex);

// ----------------------------------------------------------------------------- species
const SPECIES = {
  redMaple: { tile: 0, shape: 'ellipsoid', trunkH: 2.6, trunkR: 0.24, cy: 7.0, rx: 3.6, ry: 3.7, clusters: 105, card: 1.75, branches: 6,
    palette: ['#b8241a', '#9c1d18', '#cf3f1a', '#d4561e', '#8f2a17', '#c23a1f'] },
  sugarMaple: { tile: 6, shape: 'ellipsoid', trunkH: 2.8, trunkR: 0.27, cy: 7.8, rx: 3.5, ry: 4.4, clusters: 110, card: 1.75, branches: 6,
    palette: ['#e0791a', '#e89a1f', '#d65d17', '#ebb02a', '#cf6a1a'] },
  oak: { tile: 1, shape: 'ellipsoid', trunkH: 2.9, trunkR: 0.36, cy: 7.6, rx: 5.0, ry: 3.7, clusters: 125, card: 1.85, branches: 7,
    palette: ['#8f3d1c', '#a5562a', '#7d4a22', '#6c6a2c', '#9b4720', '#5f6e2e'] },
  elm: { tile: 2, shape: 'vase', trunkH: 3.6, trunkR: 0.32, cy: 9.0, rx: 5.2, ry: 4.0, clusters: 120, card: 1.8, branches: 7,
    palette: ['#d8b22e', '#c9a530', '#b9a83a', '#e2bf35', '#a39a36'] },
  ginkgo: { tile: 5, shape: 'ellipsoid', trunkH: 2.4, trunkR: 0.2, cy: 7.0, rx: 2.5, ry: 4.6, clusters: 115, card: 1.6, branches: 5,
    palette: ['#eccb2a', '#f0d43a', '#e2c024', '#d8c43a'] },
  willow: { tile: 4, shape: 'willow', trunkH: 2.4, trunkR: 0.34, cy: 7.0, rx: 4.6, ry: 3.6, clusters: 90, card: 1.5, branches: 7,
    palette: ['#a8ad48', '#b9b44c', '#9aa443', '#c4b54e'] },
  pine: { tile: 3, shape: 'cone', trunkH: 2.0, trunkR: 0.26, cy: 7.0, rx: 3.3, ry: 6.0, clusters: 95, card: 1.8, branches: 0,
    palette: ['#2f4a2b', '#34502e', '#29432a', '#3a5531'] },
  green: { tile: 6, shape: 'ellipsoid', trunkH: 2.7, trunkR: 0.26, cy: 7.4, rx: 3.8, ry: 3.9, clusters: 105, card: 1.75, branches: 6,
    palette: ['#5f7c2f', '#6d8a36', '#7b8a32', '#8a8c34'] },
};
const SPECIES_IDS = Object.keys(SPECIES);

// ----------------------------------------------------------------------------- leaf atlas
function leafPath(g, type, s) {
  g.beginPath();
  if (type === 0 || type === 9) {
    // palmate maple leaf (9: the fallen leaf, with deeper, pointed lobes so it reads as a leaf
    // lying on the ground, not a round splat)
    const pts = 60;
    for (let i = 0; i <= pts; i++) {
      const a = (i / pts) * TAU;
      const lobe = Math.pow(Math.abs(Math.cos(2.5 * a)), type === 9 ? 0.45 : 0.7);
      const notch = type === 9 ? 0.28 + 0.72 * lobe : 0.42 + 0.58 * lobe;
      const r = s * notch * (a > Math.PI * 0.75 && a < Math.PI * 1.25 ? 0.75 : 1);
      const x = Math.sin(a) * r, y = -Math.cos(a) * r;
      i ? g.lineTo(x, y) : g.moveTo(x, y);
    }
  } else if (type === 1) {
    // lobed oak leaf along the midrib
    const n = 40;
    const side = [];
    for (let i = 0; i <= n; i++) {
      const t = i / n;
      const w = s * 0.42 * Math.sin(Math.PI * Math.pow(t, 0.8)) * (0.72 + 0.28 * Math.cos(t * 9 * Math.PI));
      side.push([w, -s + t * 2 * s]);
    }
    g.moveTo(0, -s);
    for (const [w, y] of side) g.lineTo(w, y);
    for (let i = side.length - 1; i >= 0; i--) g.lineTo(-side[i][0], side[i][1]);
  } else if (type === 2) {
    // small serrated oval (elm, linden)
    g.ellipse(0, 0, s * 0.45, s * 0.85, 0, 0, TAU);
  } else if (type === 4) {
    // narrow lanceolate willow leaf
    g.ellipse(0, 0, s * 0.14, s * 0.95, 0, 0, TAU);
  } else if (type === 5) {
    // ginkgo fan
    g.moveTo(0, s * 0.6);
    g.lineTo(-s * 0.75, -s * 0.45);
    g.quadraticCurveTo(0, -s * 0.85, s * 0.75, -s * 0.45);
    g.closePath();
  } else {
    // conifer needle tuft
    for (let k = 0; k < 9; k++) {
      const a = -0.9 + (k / 8) * 1.8;
      g.moveTo(0, s * 0.4);
      g.lineTo(Math.sin(a) * s * 1.1, s * 0.4 - Math.cos(a) * s * 1.2);
    }
  }
}

// 4 x 2 tiles of 512 px: 0 maple, 1 oak, 2 elm/linden, 3 pine needles, 4 willow, 5 ginkgo, 6 small maple
const ATLAS_COLS = 4, ATLAS_ROWS = 2;
function makeLeafAtlas() {
  const T = 512;
  const cv = document.createElement('canvas');
  cv.width = T * ATLAS_COLS;
  cv.height = T * ATLAS_ROWS;
  const g = cv.getContext('2d');
  g.clearRect(0, 0, cv.width, cv.height);
  const rng = new RNG('leaf-atlas');
  const CFG = [
    { type: 0, count: 150, size: 0.052, twigs: 7 },
    { type: 1, count: 130, size: 0.06, twigs: 7 },
    { type: 2, count: 230, size: 0.034, twigs: 8 },
    { type: 3, count: 120, size: 0.07, twigs: 9 },
    { type: 4, count: 260, size: 0.05, twigs: 9 },
    { type: 5, count: 170, size: 0.042, twigs: 7 },
    { type: 0, count: 230, size: 0.038, twigs: 8 },
  ];
  for (let tile = 0; tile < CFG.length; tile++) {
    const cfg = CFG[tile];
    const ox = (tile % ATLAS_COLS) * T, oy = Math.floor(tile / ATLAS_COLS) * T;
    const cx = ox + T / 2, cy = oy + T / 2;
    g.save();
    g.beginPath();
    g.rect(ox, oy, T, T);
    g.clip();
    g.strokeStyle = 'rgb(66,50,38)';
    g.lineCap = 'round';
    const tips = [];
    if (cfg.type === 4) {
      // willow: hanging strands from the top edge
      for (let k = 0; k < cfg.twigs; k++) {
        const x = ox + T * (0.1 + 0.8 * (k / (cfg.twigs - 1))) + rng.float(-12, 12);
        g.lineWidth = 2.5;
        g.beginPath();
        g.moveTo(x, oy + 8);
        const sway = rng.float(-30, 30);
        g.quadraticCurveTo(x + sway * 0.5, oy + T * 0.5, x + sway, oy + T * rng.float(0.82, 0.97));
        g.stroke();
        for (let t = 0.05; t <= 0.95; t += 0.04) tips.push([x + sway * t * t, oy + 8 + (T * 0.9) * t, Math.PI / 2]);
      }
    } else {
      for (let k = 0; k < cfg.twigs; k++) {
        const a = (k / cfg.twigs) * TAU + rng.float(-0.3, 0.3);
        const len = T * rng.float(0.3, 0.43);
        g.lineWidth = cfg.type === 3 ? 5 : 3.5;
        g.beginPath();
        g.moveTo(cx, cy);
        const mx = cx + Math.cos(a) * len * 0.5 + rng.float(-12, 12), my = cy + Math.sin(a) * len * 0.5 + rng.float(-12, 12);
        const ex = cx + Math.cos(a) * len, ey = cy + Math.sin(a) * len;
        g.quadraticCurveTo(mx, my, ex, ey);
        g.stroke();
        for (let t = 0.15; t <= 1.0; t += 0.12) tips.push([cx + (ex - cx) * t, cy + (ey - cy) * t, a]);
      }
    }
    const size = T * cfg.size;
    for (let i = 0; i < cfg.count; i++) {
      const tip = tips[Math.floor(rng.next() * tips.length)];
      const r = rng.float(0, cfg.type === 4 ? T * 0.02 : T * 0.07);
      const a = rng.float(0, TAU);
      const x = tip[0] + Math.cos(a) * r, y = tip[1] + Math.sin(a) * r;
      if (cfg.type !== 4 && Math.hypot(x - cx, y - cy) > T * 0.47) continue;
      const shade = rng.float(0.62, 1.0);
      const warm = rng.float(-0.08, 0.08);
      const rr = Math.round(255 * Math.min(1, shade * (1 + warm)));
      const gg = Math.round(255 * shade * 0.96);
      const bb = Math.round(255 * shade * (0.88 - warm));
      g.save();
      g.translate(x, y);
      g.rotate(tip[2] + Math.PI / 2 + rng.float(-0.8, 0.8) * (cfg.type === 4 ? 0.4 : 1));
      const sc = rng.float(0.7, 1.25);
      if (cfg.type === 3) {
        g.strokeStyle = `rgb(${rr},${gg},${bb})`;
        g.lineWidth = 2.2;
        leafPath(g, 3, size * sc);
        g.stroke();
      } else {
        g.fillStyle = `rgb(${rr},${gg},${bb})`;
        leafPath(g, cfg.type, size * sc);
        g.fill();
        if (size * sc > 14) {
          g.strokeStyle = `rgba(${Math.round(rr * 0.7)},${Math.round(gg * 0.62)},${Math.round(bb * 0.55)},0.7)`;
          g.lineWidth = 1.2;
          g.beginPath();
          g.moveTo(0, size * sc * 0.8);
          g.lineTo(0, -size * sc * 0.8);
          g.stroke();
        }
      }
      g.restore();
    }
    g.restore();
  }
  // (uploaded from the pixels, not the canvas: the canvas keeps no colour under zero alpha, and
  // bilinear and mip filtering at each leaf's cut-out edge blended in that black, so every leaf and
  // every spray had a dark outline)
  const px = bleedRGBA(g.getImageData(0, 0, cv.width, cv.height).data, cv.width, cv.height);
  const tex = new THREE.DataTexture(px, cv.width, cv.height, THREE.RGBAFormat, THREE.UnsignedByteType);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = 4;
  tex.generateMipmaps = true;
  tex.magFilter = THREE.LinearFilter;
  tex.minFilter = THREE.LinearMipmapLinearFilter;
  tex.wrapS = tex.wrapT = THREE.ClampToEdgeWrapping;
  tex.name = 'wfb-leaf-atlas';
  tex.needsUpdate = true;
  return tex;
}

// Push-pull fill: every texel with less than full alpha takes, under its own alpha, the colour of
// the coverage around it (premultiplied 2x2 pyramid down, then each level's empty share filled from
// the coarser level). Alpha is kept as drawn. Rows come out bottom-up (texture v up), as the
// canvas upload flipped them.
function bleedRGBA(src, W, H) {
  const lv = [];
  let w = W, h = H;
  let c = new Float32Array(W * H * 4);
  for (let i = 0; i < W * H; i++) {
    const a = src[i * 4 + 3] / 255;
    c[i * 4] = src[i * 4] * a;
    c[i * 4 + 1] = src[i * 4 + 1] * a;
    c[i * 4 + 2] = src[i * 4 + 2] * a;
    c[i * 4 + 3] = a;
  }
  lv.push({ w, h, c });
  while (w > 1 || h > 1) {
    const nw = Math.max(1, w >> 1), nh = Math.max(1, h >> 1);
    const n = new Float32Array(nw * nh * 4);
    for (let y = 0; y < nh; y++) {
      for (let x = 0; x < nw; x++) {
        const o = (y * nw + x) * 4;
        for (let dy = 0; dy < 2; dy++) {
          for (let dx = 0; dx < 2; dx++) {
            const q = (Math.min(h - 1, y * 2 + dy) * w + Math.min(w - 1, x * 2 + dx)) * 4;
            n[o] += c[q] * 0.25;
            n[o + 1] += c[q + 1] * 0.25;
            n[o + 2] += c[q + 2] * 0.25;
            n[o + 3] += c[q + 3] * 0.25;
          }
        }
      }
    }
    w = nw;
    h = nh;
    c = n;
    lv.push({ w, h, c });
  }
  for (let l = lv.length - 2; l >= 0; l--) {
    const L = lv[l], P = lv[l + 1];
    for (let y = 0; y < L.h; y++) {
      for (let x = 0; x < L.w; x++) {
        const o = (y * L.w + x) * 4;
        const k = 1 - L.c[o + 3];
        if (k <= 0) continue;
        const q = (Math.min(P.h - 1, y >> 1) * P.w + Math.min(P.w - 1, x >> 1)) * 4;
        L.c[o] += P.c[q] * k;
        L.c[o + 1] += P.c[q + 1] * k;
        L.c[o + 2] += P.c[q + 2] * k;
        L.c[o + 3] += P.c[q + 3] * k;
      }
    }
  }
  const out = new Uint8Array(W * H * 4);
  const c0 = lv[0].c;
  for (let y = 0; y < H; y++) {
    for (let x = 0; x < W; x++) {
      const i = (y * W + x) * 4, o = ((H - 1 - y) * W + x) * 4;
      const a = Math.max(c0[i + 3], 1e-6);
      out[o] = Math.min(255, Math.round(c0[i] / a));
      out[o + 1] = Math.min(255, Math.round(c0[i + 1] / a));
      out[o + 2] = Math.min(255, Math.round(c0[i + 2] / a));
      out[o + 3] = src[i + 3];
    }
  }
  return out;
}

// single leaf / grass / flower atlas for ground cover (256 x 64 strip: leaf, grass, mum, hedge)
function makeGroundAtlas() {
  const W = 512, H = 128;
  const cv = document.createElement('canvas');
  cv.width = W;
  cv.height = H;
  const g = cv.getContext('2d');
  const rng = new RNG('ground-atlas');
  // 0: single fallen maple leaf
  g.save();
  g.translate(64, 64);
  const lg = g.createRadialGradient(0, 4, 4, 0, 0, 58);
  lg.addColorStop(0, '#fff');
  lg.addColorStop(0.7, '#e8e0d6');
  lg.addColorStop(1, '#b9ab9c');
  g.fillStyle = lg;
  leafPath(g, 9, 54);
  g.fill();
  g.strokeStyle = 'rgba(120,90,70,0.75)';
  g.lineWidth = 2;
  g.beginPath();
  g.moveTo(0, 56);
  g.lineTo(0, -50);
  // palmate side veins
  for (const [ex, ey] of [[-34, -26], [34, -26], [-42, 6], [42, 6], [-22, 30], [22, 30]]) {
    g.moveTo(0, 10);
    g.quadraticCurveTo(ex * 0.4, ey * 0.4 + 6, ex, ey);
  }
  g.lineWidth = 1.4;
  g.stroke();
  g.restore();
  // 1: grass blades tuft
  for (let i = 0; i < 46; i++) {
    const x = 128 + 8 + rng.float(0, 112);
    const h = rng.float(60, 124);
    const lean = rng.float(-18, 18);
    const s = rng.float(0.6, 1.0);
    const yel = rng.float(0, 1) < 0.25;
    g.fillStyle = yel ? `rgb(${Math.round(230 * s)},${Math.round(215 * s)},${Math.round(150 * s)})` : `rgb(${Math.round(200 * s)},${Math.round(235 * s)},${Math.round(170 * s)})`;
    g.beginPath();
    g.moveTo(x - 2.6, 128);
    g.quadraticCurveTo(x + lean * 0.4, 128 - h * 0.6, x + lean, 128 - h);
    g.quadraticCurveTo(x + lean * 0.4 + 1.5, 128 - h * 0.6, x + 2.6, 128);
    g.fill();
  }
  // 2: chrysanthemum clump (flowers on foliage)
  g.save();
  g.translate(320, 64);
  for (let i = 0; i < 60; i++) {
    const a = rng.float(0, TAU), r = rng.float(0, 52);
    g.fillStyle = `rgb(${Math.round(rng.float(60, 90))},${Math.round(rng.float(95, 125))},${Math.round(rng.float(55, 75))})`;
    g.beginPath();
    g.ellipse(Math.cos(a) * r, Math.sin(a) * r, 9, 5, a, 0, TAU);
    g.fill();
  }
  for (let i = 0; i < 46; i++) {
    const a = rng.float(0, TAU), r = Math.sqrt(rng.next()) * 50;
    const x = Math.cos(a) * r, y = Math.sin(a) * r;
    g.fillStyle = '#fff';
    for (let p = 0; p < 10; p++) {
      const pa = (p / 10) * TAU;
      g.beginPath();
      g.ellipse(x + Math.cos(pa) * 4.5, y + Math.sin(pa) * 4.5, 4, 1.8, pa, 0, TAU);
      g.fill();
    }
    g.fillStyle = 'rgb(200,170,90)';
    g.beginPath();
    g.arc(x, y, 2.2, 0, TAU);
    g.fill();
  }
  g.restore();
  // 3: dense small-leaf hedge texture (opaque)
  g.fillStyle = 'rgb(58,82,44)';
  g.fillRect(384, 0, 128, 128);
  for (let i = 0; i < 900; i++) {
    const x = 384 + rng.float(0, 128), y = rng.float(0, 128);
    const s = rng.float(0.55, 1.25);
    g.fillStyle = `rgb(${Math.round(70 * s)},${Math.round(104 * s)},${Math.round(52 * s)})`;
    g.beginPath();
    g.ellipse(x, y, 3.2, 1.9, rng.float(0, TAU), 0, TAU);
    g.fill();
  }
  const tex = new THREE.CanvasTexture(cv);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = 4;
  tex.name = 'wfb-ground-atlas';
  return tex;
}

// ----------------------------------------------------------------------------- geometry builders
const _m = new THREE.Matrix4();
const _q = new THREE.Quaternion();
const _e = new THREE.Euler();
const _v1 = new THREE.Vector3();
const _v2 = new THREE.Vector3();
const _v3 = new THREE.Vector3();
const UP = new THREE.Vector3(0, 1, 0);

/** Tapered tube along a polyline of {p: Vector3, r} with parallel-transport frames. */
function tube(path, radial, out, vScale = 1.2) {
  const { pos, nor, uv, idx, tan } = out;
  const base = pos.length / 3;
  let n0 = new THREE.Vector3(1, 0, 0);
  let lenAcc = 0;
  // one bark tile count for the whole tube (from its median radius): a count that changed ring
  // to ring sheared and stretched the bark between them
  const rMed = path.map((e) => e.r).sort((x, y) => x - y)[path.length >> 1];
  const uTiles = Math.max(1, Math.round(rMed * 12));
  const tileW = (TAU * rMed) / uTiles;
  for (let i = 0; i < path.length; i++) {
    const p = path[i].p;
    const t = new THREE.Vector3().subVectors(path[Math.min(i + 1, path.length - 1)].p, path[Math.max(i - 1, 0)].p).normalize();
    if (i === 0) {
      n0 = Math.abs(t.y) < 0.9 ? new THREE.Vector3().crossVectors(t, UP).normalize() : new THREE.Vector3(1, 0, 0);
    } else {
      n0.sub(_v1.copy(t).multiplyScalar(n0.dot(t))).normalize();
      lenAcc += p.distanceTo(path[i - 1].p);
    }
    const b0 = new THREE.Vector3().crossVectors(t, n0).normalize();
    // optional buttress lobes: the ring swells into rounded ridges that run down into the roots
    const lobe = path[i].lobe || 0, nL = path[i].nL || 5, ph = path[i].ph || 0;
    for (let k = 0; k <= radial; k++) {
      const a = (k / radial) * TAU;
      const nx = n0.x * Math.cos(a) + b0.x * Math.sin(a);
      const ny = n0.y * Math.cos(a) + b0.y * Math.sin(a);
      const nz = n0.z * Math.cos(a) + b0.z * Math.sin(a);
      const r = path[i].r * (1 + lobe * Math.pow(0.5 + 0.5 * Math.cos(nL * a + ph), 3));
      pos.push(p.x + nx * r, p.y + ny * r, p.z + nz * r);
      nor.push(nx, ny, nz);
      // tangent along +u (around the ring); +v runs along the path, cross(normal, tangent)
      // (the normal map's frame from screen-space derivatives breaks down where a tube is seen
      // edge-on or meets another: there the bark normals swung down into the ground bounce and
      // drew black, scribbled lines along the trunks and limbs)
      tan.push(-n0.x * Math.sin(a) + b0.x * Math.cos(a), -n0.y * Math.sin(a) + b0.y * Math.cos(a), -n0.z * Math.sin(a) + b0.z * Math.cos(a), 1);
      // bark keeps its aspect: v advances at the same metres per tile as u
      uv.push((k / radial) * uTiles, lenAcc / Math.max(0.2, tileW * vScale * 0.9));
    }
  }
  for (let i = 0; i < path.length - 1; i++) {
    for (let k = 0; k < radial; k++) {
      const a = base + i * (radial + 1) + k, b = a + radial + 1;
      idx.push(a, b, a + 1, a + 1, b, b + 1);
    }
  }
}

// how far a limb from p along the unit direction d runs before it leaves the crown's ellipsoid
// scaled by f (0 if it never meets it)
function crownReach(sp, p, d, f) {
  const a = sp.rx * f, b = sp.ry * f;
  const px = p.x / a, py = (p.y - sp.cy) / b, pz = p.z / a;
  const dx = d.x / a, dy = d.y / b, dz = d.z / a;
  const A = dx * dx + dy * dy + dz * dz, B = 2 * (px * dx + py * dy + pz * dz), C = px * px + py * py + pz * pz - 1;
  const disc = B * B - 4 * A * C;
  return disc < 0 ? 0 : Math.max(0, (-B + Math.sqrt(disc)) / (2 * A));
}

// rs scales the radii only (the shadow caster's thinner twin; same seed, same path)
function buildTrunk(sp, rng, lod, rs = 1) {
  const out = { pos: [], nor: [], uv: [], idx: [], tan: [] };
  const radial = lod ? 6 : 12;
  const lean = new THREE.Vector3(rng.float(-0.25, 0.25), 0, rng.float(-0.25, 0.25));
  // the stem ends inside the crown's dense middle, tapered to a point: run up to a quarter of the
  // crown above its centre it came out of thin crown tops as a blunt, bare pole (and a cone's
  // stem stood out of its sparse tip as a spike)
  const top = sp.shape === 'cone' ? sp.trunkH + sp.ry * 1.25 : sp.cy - sp.ry * 0.1;
  const path = [];
  const segs = lod ? 3 : 6;
  const wob = rng.float(0, TAU);
  const nL = rng.int(4, 6), ph = rng.float(0, TAU);
  // the root flare gets its own closely spaced rings (a smooth swelling bole, not a cone), then
  // the stem rises in even segments
  const ys = lod ? [0, 0.35] : [0, 0.12, 0.3, 0.55, 0.85];
  for (let i = 1; i <= segs; i++) ys.push(Math.max(ys[ys.length - 1] + 0.2, (i / segs) * top));
  for (const y of ys) {
    const t = Math.min(1, y / top);
    const flare = 1 + Math.pow(1 - Math.min(1, y / 1.3), 3) * 1.25;
    // gentle sinuous wander so the bole is never a straight cylinder
    const wx = Math.sin(t * 4.1 + wob) * 0.05 * t, wz = Math.cos(t * 3.3 + wob) * 0.05 * t;
    const lobe = 0.55 * Math.pow(Math.max(0, 1 - y / 0.95), 2);
    const tip = 1 - 0.65 * Math.max(0, (t - 0.7) / 0.3);
    path.push({ p: new THREE.Vector3(lean.x * t * t * 2 + wx, y, lean.z * t * t * 2 + wz), r: sp.trunkR * (1 - t * 0.78) * tip * flare * rs, lobe, nL, ph });
  }
  // roots dip slightly below ground to avoid a floating look
  path[0].p.y = -0.15;
  tube(path, radial, out);
  // surface roots: low, thick and mostly buried, continuing the buttress lobes into the soil
  const nr = lod ? 2 : nL;
  for (let k = 0; k < nr; k++) {
    const a = ((k / nr) * TAU - ph / nL) + rng.float(-0.15, 0.15);
    const reach = sp.trunkR * rng.float(1.9, 2.8);
    // (ring angle a sits at (cos a, -sin a) in the tube frame of a vertical bole)
    const ca = Math.cos(a), sa = -Math.sin(a);
    tube([
      { p: new THREE.Vector3(ca * sp.trunkR * 0.7, 0.22, sa * sp.trunkR * 0.7), r: sp.trunkR * 0.36 * rs },
      { p: new THREE.Vector3(ca * reach * 0.6, 0.0, sa * reach * 0.6), r: sp.trunkR * 0.24 * rs },
      { p: new THREE.Vector3(ca * reach, -0.12, sa * reach), r: sp.trunkR * 0.1 * rs },
    ], lod ? 4 : 6, out, 0.6);
  }
  if (!lod) {
    const nb = sp.branches;
    // the first two limbs are thick scaffold leaders forking from the bole below the canopy
    const forkA = rng.float(0, TAU);
    for (let b = 0; b < nb; b++) {
      const major = b < 2 && sp.shape !== 'cone' && sp.shape !== 'willow';
      const a = major ? forkA + b * Math.PI + rng.float(-0.4, 0.4) : (b / nb) * TAU + rng.float(-0.4, 0.4);
      const h0 = major ? sp.trunkH * rng.float(0.8, 0.92) : sp.trunkH + rng.float(0, 1.2) + (sp.shape === 'vase' ? -0.6 : 0);
      const startT = h0 / top;
      const start = new THREE.Vector3(lean.x * startT * startT * 2, h0, lean.z * startT * startT * 2);
      const elev = major ? rng.float(0.95, 1.2) : sp.shape === 'vase' ? rng.float(0.75, 1.0) : sp.shape === 'willow' ? rng.float(0.5, 0.8) : rng.float(0.45, 0.85);
      const dir = new THREE.Vector3(Math.cos(a) * Math.cos(elev), Math.sin(elev), Math.sin(a) * Math.cos(elev));
      // (limbs stay well inside the crown: sized by its larger radius alone, they ran out of narrow
      // crowns such as the ginkgo's as bare poles)
      let len = Math.max(sp.rx, sp.ry) * rng.float(0.65, 0.95);
      // (a limb low under the crown that misses its inner part runs on through the leafy shell)
      if (sp.shape !== 'willow') len = Math.min(len, Math.max(1.2, crownReach(sp, start, dir, 0.74) || 0.8 * crownReach(sp, start, dir, 0.95)));
      const bp = [];
      const r0 = sp.trunkR * (major ? rng.float(0.56, 0.68) : rng.float(0.32, 0.45));
      for (let i = 0; i <= 4; i++) {
        const t = i / 4;
        const p = start.clone().addScaledVector(dir, len * t);
        p.y += Math.sin(t * Math.PI) * 0.4 + (sp.shape === 'willow' ? -t * t * 1.2 : t * 0.5);
        bp.push({ p, r: r0 * (1 - t * 0.85) });
      }
      tube(bp, 5, out);
      // a pair of twigs
      for (let k = 0; k < 2; k++) {
        const s = bp[2 + k].p;
        const a2 = a + rng.float(-1.2, 1.2);
        const d2 = new THREE.Vector3(Math.cos(a2), rng.float(0.3, 0.9), Math.sin(a2)).normalize();
        // (a twig ends inside the leaves: one running out of the crown floated against the sky as a
        // straight black stick; one with no room left in the crown is not grown, as clamped short it
        // made a fan of bare stubs under the leaves)
        const tl = sp.shape === 'willow' ? len * 0.4 : Math.min(len * 0.4, crownReach(sp, s, d2, 0.82));
        if (tl < 0.6) continue;
        tube([{ p: s.clone(), r: r0 * 0.35 }, { p: s.clone().addScaledVector(d2, tl), r: r0 * 0.08 }], 4, out);
      }
    }
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(out.pos, 3));
  g.setAttribute('normal', new THREE.Float32BufferAttribute(out.nor, 3));
  g.setAttribute('uv', new THREE.Float32BufferAttribute(out.uv, 2));
  g.setAttribute('tangent', new THREE.Float32BufferAttribute(out.tan, 4));
  g.setIndex(out.idx);
  return g;
}

function buildCrown(sp, rng, lod) {
  const pos = [], nor = [], uv = [], col = [], idx = [];
  const center = new THREE.Vector3(0, sp.cy, 0);
  // near crowns: more, smaller clusters (reads as foliage, not cardboard); far: few big cards
  const n = Math.round(sp.clusters * (lod === 2 ? 0.3 : lod ? 0.55 : 1.35));
  const cardScale = lod === 2 ? 1.55 : lod ? 1.12 : 0.8;
  const tw = 1 / ATLAS_COLS, th = 1 / ATLAS_ROWS;
  const tu = (sp.tile % ATLAS_COLS) * tw, tv = 1 - (Math.floor(sp.tile / ATLAS_COLS) + 1) * th; // canvas y down -> uv y up
  const pushCard = (p, normal, up, w, h, shade, outward) => {
    const right = _v1.crossVectors(up, normal).normalize();
    const u2 = _v2.crossVectors(normal, right).normalize();
    const b = pos.length / 3;
    const corners = [[-1, -1], [1, -1], [1, 1], [-1, 1]];
    const sn = outward;
    for (const [cx, cy] of corners) {
      pos.push(p.x + right.x * cx * w * 0.5 + u2.x * cy * h * 0.5, p.y + right.y * cx * w * 0.5 + u2.y * cy * h * 0.5, p.z + right.z * cx * w * 0.5 + u2.z * cy * h * 0.5);
      // spherical normals give soft volumetric crowns
      const nn = _v3.copy(normal).multiplyScalar(0.3).addScaledVector(sn, 0.7).normalize();
      nor.push(nn.x, nn.y, nn.z);
      uv.push(tu + (cx * 0.5 + 0.5) * tw, tv + (cy * 0.5 + 0.5) * th);
      col.push(shade[0], shade[1]);
    }
    idx.push(b, b + 1, b + 2, b, b + 2, b + 3);
  };
  const lobes = [];
  const nl = 3 + Math.floor(rng.next() * 3);
  for (let k = 0; k < nl; k++) {
    const a = rng.float(0, TAU), e = rng.float(-0.2, 0.9);
    lobes.push({ dir: new THREE.Vector3(Math.cos(a) * Math.cos(e), Math.sin(e), Math.sin(a) * Math.cos(e)), pull: rng.float(0.5, 1.2) });
  }
  const ga = rng.float(0, TAU), ge = rng.float(-0.3, 0.5);
  const gap = new THREE.Vector3(Math.cos(ga) * Math.cos(ge), Math.sin(ge), Math.sin(ga) * Math.cos(ge));
  let guard = 0;
  // the core: extra clusters through the crown's volume. On the shell alone a sparse crown read as a
  // hollow ring of leaves around open sky (a shell seen from the side is thickest at its rim);
  // taken from the shell instead (r19) they thinned the silhouette into wispy cards with sky holes
  const nCore = sp.shape === 'willow' || sp.shape === 'cone' ? 0 : Math.round(n * 0.3);
  for (let i = 0; i < n + nCore; i++) {
    const deep = i >= n;
    let p, outward;
    if (sp.shape === 'cone') {
      const t = Math.pow(rng.next(), 0.85);
      const y = sp.trunkH + t * sp.ry * 1.75;
      const rad = sp.rx * (1 - t) * rng.float(0.75, 1.05) + 0.3;
      const a = rng.float(0, TAU);
      p = new THREE.Vector3(Math.cos(a) * rad, y, Math.sin(a) * rad);
      outward = new THREE.Vector3(Math.cos(a), 0.45, Math.sin(a)).normalize();
    } else {
      // random direction, biased to the outer shell
      let d;
      do {
        d = new THREE.Vector3(rng.float(-1, 1), rng.float(-1, 1), rng.float(-1, 1));
      } while (d.lengthSq() > 1 || d.lengthSq() < 0.01);
      d.normalize();
      // pull clusters toward a few random lobes and leave gaps: irregular, individual silhouettes
      if (lobes.length && sp.shape !== 'willow') {
        let best = lobes[0], bd = -2;
        for (const L of lobes) {
          const dd = d.dot(L.dir);
          if (dd > bd) { bd = dd; best = L; }
        }
        d.lerp(best.dir, 0.35 * best.pull).normalize();
        // (a narrow, part-filled gap: wide and nearly empty, it left a near crown hollow, a ring of
        // leaves around the facade behind)
        if (!deep && d.dot(gap) > 0.88 && rng.next() < 0.7) { i--; guard++; if (guard < n * 3) continue; }
      }
      if (sp.shape === 'vase' && d.y < -0.2) d.y *= 0.5;
      const shell = deep ? 0.3 + 0.45 * Math.cbrt(rng.next()) : 0.62 + 0.38 * Math.sqrt(rng.next());
      let rx = sp.rx, ry = sp.ry;
      if (sp.shape === 'vase') rx *= 0.7 + 0.45 * (d.y * 0.5 + 0.5);
      p = new THREE.Vector3(d.x * rx * shell, d.y * ry * shell, d.z * rx * shell).add(center);
      outward = new THREE.Vector3(d.x / rx, d.y / ry, d.z / rx).normalize();
      if (sp.shape === 'willow') {
        // drooping curtain: push clusters down and outward
        p.y -= Math.max(0, -d.y) * 1.5 + 0.6;
        outward.y *= 0.5;
        outward.normalize();
      }
    }
    const inner = sp.shape === 'cone' ? 1 : p.distanceTo(center) / Math.max(sp.rx, sp.ry);
    // crown self-occlusion: deep inner and underside cards sit in the crown's own shade, so the
    // canopy reads as a volume even when the whole tree is in a building's shadow
    // (deeper than the card-to-card variation: a front-lit crown read as one flat, glowing cut-out)
    const ao = THREE.MathUtils.clamp(0.5 + 0.56 * (outward.y * 0.5 + 0.5), 0.5, 1.06) * THREE.MathUtils.clamp(0.5 + inner * 0.6, 0.5, 1.08);
    const v = rng.float(0.84, 1.1) * ao;
    // hue variation: lower / inner cards lag behind (less turned), a few run ahead
    // (the core keeps the shell's colour: lagging far behind, its cards read as a pale, washed-out
    // veil, as if the crown were see-through)
    const turn = THREE.MathUtils.clamp((1 - (deep ? Math.max(inner, 0.62) : inner)) * 0.9 + (outward.y < -0.2 ? 0.25 : 0) + (rng.next() < 0.2 ? rng.float(0.4, 0.9) : rng.float(0, 0.25)), 0, 1);
    const shade = [v, turn];
    const w = sp.card * rng.float(0.8, 1.2) * cardScale;
    if (sp.shape === 'willow') {
      // long hanging strands
      const hang = new THREE.Vector3(outward.x, 0, outward.z).normalize();
      pushCard(p.clone().add(new THREE.Vector3(0, -1.0, 0)), hang, UP, w * 0.9, w * 1.7, shade, outward);
      const side = new THREE.Vector3().crossVectors(UP, hang);
      pushCard(p.clone().add(new THREE.Vector3(0, -0.8, 0)), side, UP, w * 0.8, w * 1.5, shade, outward);
      continue;
    }
    // two crossed cards per cluster
    const rot = rng.float(0, TAU);
    const up0 = Math.abs(outward.y) > 0.95 ? new THREE.Vector3(1, 0, 0) : UP.clone();
    const tilt = new THREE.Vector3(rng.float(-0.4, 0.4), rng.float(-0.4, 0.4), rng.float(-0.4, 0.4));
    const nA = outward.clone().add(tilt).normalize();
    const upA = up0.clone().applyAxisAngle(nA, rot).normalize();
    pushCard(p, nA, upA, w, w, shade, outward);
    const nB = new THREE.Vector3().crossVectors(nA, upA).normalize().lerp(outward, 0.25).normalize();
    pushCard(p, nB, nA, w * 0.9, w * 0.9, [shade[0] * 0.93, shade[1]], outward);
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('normal', new THREE.Float32BufferAttribute(nor, 3));
  g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
  g.setAttribute('leafVar', new THREE.Float32BufferAttribute(col, 2));
  g.setIndex(idx);
  return g;
}

// ----------------------------------------------------------------------------- materials
function windVertex(isLeaf) {
  return /* glsl */ `
	#include <begin_vertex>
	{
		#ifdef USE_BATCHING
			vec3 wfbInst = batchingMatrix[3].xyz;
		#elif defined( USE_INSTANCING )
			vec3 wfbInst = instanceMatrix[3].xyz;
		#else
			vec3 wfbInst = modelMatrix[3].xyz;
		#endif
		float wfbPh = dot(wfbInst.xz, vec2(0.071, 0.113));
		float wfbH = max(transformed.y - 1.0, 0.0);
		float wfbS = sin(uWfbTime * 0.8 + wfbPh) * 0.6 + sin(uWfbTime * 1.9 + wfbPh * 1.7) * 0.25;
		transformed.x += wfbS * wfbH * wfbH * 0.0022 * uWfbWind;
		transformed.z += (wfbS * 0.6 + 0.3) * wfbH * wfbH * 0.0016 * uWfbWind;
		${isLeaf ? 'transformed += normal * sin(uWfbTime * 5.0 + dot(position, vec3(2.1, 1.7, 2.9)) + wfbPh * 3.0) * 0.05 * uWfbWind;' : ''}
	}`;
}

function patchWind(material, uniforms, isLeaf, extra) {
  material.onBeforeCompile = (shader) => {
    shader.uniforms.uWfbTime = uniforms.time;
    shader.uniforms.uWfbWind = uniforms.wind;
    shader.vertexShader = 'uniform float uWfbTime;\nuniform float uWfbWind;\n' + shader.vertexShader.replace('#include <begin_vertex>', windVertex(isLeaf));
    if (extra) extra(shader);
  };
  material.customProgramCacheKey = () => (isLeaf ? 'wfb-leaf' : 'wfb-bark') + (extra ? '-x3' : '');
}

// the key light for the crown's diffused glow (unshadowed, set each frame from the sky)
const LEAF_SUN = { dir: { value: new THREE.Vector3(0, 1, 0) }, col: { value: new THREE.Color(0, 0, 0) } };
// near and occluding trees fade out (set each frame): xyz the eye, w 1 while a third-person boom
// follows the player; the sight line ends at the followed point
const VEG_FADE = { cam: { value: new THREE.Vector4(0, 0, 0, 0) }, tgt: { value: new THREE.Vector3() } };
// crowns: leaf cards within about 3 m of the lens thin out, gone by 1 m, and so do those on the
// sight line between the eye and the player, up to half a metre short of them. The fade erodes
// each leaf spray from its own soft edge inward (a screen-door dither read as a raw stipple).
// Trunks fade the same way, per pixel, from the fade slots (see createVegetation), but only within
// about 2 m of the lens
const VEG_FADE_GLSL = /* glsl */ `
uniform vec4 uVegFadeCam;
uniform vec3 uVegFadeTgt;
float vegKeepW(float n0, float n1, float e0, float e1) {
	float k = smoothstep(n0, n1, length(vViewPosition));
	if (uVegFadeCam.w > 0.5) {
		// the player is a body, not a point: the sight wedge runs from the eye to their head and
		// down to their feet (a line to the head alone left a trunk across the player's legs)
		vec3 w = cameraPosition + (vec4(-vViewPosition, 0.0) * viewMatrix).xyz;
		vec3 c = uVegFadeCam.xyz;
		vec2 sh = uVegFadeTgt.xz - c.xz;
		float l = max(length(sh), 1e-3);
		float t = dot(w.xz - c.xz, sh) / (l * l);
		float tc = clamp(t, 0.0, 1.0);
		float latH = length(w.xz - c.xz - sh * tc);
		float lo = mix(c.y, uVegFadeTgt.y - 2.1, tc), hi = mix(c.y, uVegFadeTgt.y, tc);
		float lat = length(vec2(latH, max(max(lo - w.y, w.y - hi), 0.0)));
		float occ = (1.0 - smoothstep(0.7, 1.4, lat)) * step(0.0, t) * (1.0 - smoothstep(l - e0, l - e1, t * l));
		k = min(k, 1.0 - occ);
	}
	return k;
}
float vegKeepR(float n0, float n1) { return vegKeepW(n0, n1, 0.9, 0.5); }
float vegKeep() { return vegKeepR(1.0, 3.0); }
`;
function addVegFade(shader) {
  shader.uniforms.uVegFadeCam = VEG_FADE.cam;
  shader.uniforms.uVegFadeTgt = VEG_FADE.tgt;
  shader.fragmentShader = shader.fragmentShader.replace('void main() {', VEG_FADE_GLSL + 'void main() {');
}
// bark: where a limb or the bole turns away from the eye (tube silhouettes, limbs passing in front
// of the bole) the interpolated normal faces away from it, and the bark there was lit near black in
// thin lines along every limb. There the base normal is turned toward the eye and the bark relief
// moves with it; a mapped normal still facing away is only lifted to grazing. (Replacing the
// mapped normal itself by the eye vector wherever it faced off, as before, flattened every bark
// groove and lit backlit trunks as flat, pale cards.)
const BARK_FRAGMENT = (shader) => {
  shader.uniforms.uBarkSunDir = LEAF_SUN.dir;
  shader.fragmentShader = shader.fragmentShader.replace(
    '#include <normal_fragment_maps>',
    `#include <normal_fragment_maps>
	{
		// silhouette: the low-poly trunk's normal turns from the eye at its outline, so it is bent
		// toward the eye there, and the bark map's relief rides on the bent normal. (vViewPosition
		// points from the surface to the eye: with it negated, every bark normal was replaced by
		// one facing away from the eye, toward a low sun ahead, and trunks against the light lit
		// up as flat, self-lit cream with no bark relief)
		vec3 bkV = normalize(vViewPosition);
		float bkW = 1.0 - smoothstep(0.0, 0.3, dot(nonPerturbedNormal, bkV));
		vec3 bkN = normalize(mix(nonPerturbedNormal, bkV, bkW));
		normal = normalize(normal + bkN - nonPerturbedNormal);
		// (a bark normal turned away from the eye at the silhouette lit as a black speck)
		normal = normalize(normal + bkV * max(0.25 - dot(normal, bkV), 0.0));
	}`,
  ).replace(
    '#include <lights_fragment_maps>',
    `#include <lights_fragment_maps>
	{
		// backlit: the side of a trunk turned from a low sun sees the dark ground and the shaded
		// street, not the bright sky the irradiance probe averages in (pale, self-lit cream trunks
		// against the light); facing the sun, it keeps its fill
		vec3 bkL = normalize((viewMatrix * vec4(uBarkSunDir, 0.0)).xyz);
		float bkB = smoothstep(0.0, 0.7, dot(geometryViewDir, -bkL)) * smoothstep(0.05, -0.35, dot(geometryNormal, bkL))
			* smoothstep(-0.02, 0.06, uBarkSunDir.y);
		reflectedLight.indirectDiffuse *= 1.0 - 0.15 * bkB;
	}`,
  ).replace('void main() {', 'uniform vec3 uBarkSunDir;\nvoid main() {');
};

const LEAF_FRAGMENT = (shader) => {
	addVegFade(shader);
	shader.uniforms.uLeafSunDir = LEAF_SUN.dir;
	shader.uniforms.uLeafSunCol = LEAF_SUN.col;
  shader.vertexShader = shader.vertexShader
    .replace('void main() {', 'attribute vec2 leafVar;\nvarying vec2 vLeafVar;\nvoid main() {\n\tvLeafVar = leafVar;');
  shader.fragmentShader = shader.fragmentShader
    .replace('void main() {', 'varying vec2 vLeafVar;\nvec3 gLeafAlb;\nvoid main() {')
    .replace(
      '#include <color_fragment>',
      `#if defined( USE_COLOR ) || defined( USE_COLOR_ALPHA )
		vec3 leafBase = vColor.rgb;
	#else
		vec3 leafBase = vec3(1.0);
	#endif
	vec3 leafAlt = vec3(leafBase.r * 0.9 + leafBase.g * 0.25 + 0.03, max(leafBase.g * 1.05, leafBase.r * 0.6), leafBase.b * 0.6);
	// a pale autumn palette (ginkgo and elm gold, past 0.8 linear) is brighter than any leaf: the
	// crown glowed as flat cut-outs with no shading left under the tone curve's shoulder. The
	// brightest channel is eased above 0.5, and the crown's own occlusion deepens on the shaded
	// cards only (never brightens the lit ones)
	vec3 leafC = mix(leafBase, leafAlt, clamp(vLeafVar.y, 0.0, 1.0));
	float leafMx = max(leafC.r, max(leafC.g, leafC.b));
	leafC *= leafMx > 0.42 ? (0.42 + (leafMx - 0.42) * 0.4) / leafMx : 1.0;
	gLeafAlb = diffuseColor.rgb * leafC * min(vLeafVar.x * 1.6, 1.0);
	diffuseColor.rgb *= leafC * min(vLeafVar.x, pow(vLeafVar.x, 1.4));`,
    );
  // keep spherical normals on both faces
  shader.fragmentShader = shader.fragmentShader.replace(
    '#include <normal_fragment_begin>',
    THREE.ShaderChunk.normal_fragment_begin.replace('normal *= faceDirection;', ''),
  );
  // crisp, coverage-preserving alpha test
  shader.fragmentShader = shader.fragmentShader.replace(
    '#include <alphatest_fragment>',
    `#ifdef USE_MAP
	// keep coverage in the distance: mip-averaged alpha would otherwise thin crowns into noise
	vec2 leafTexel = vMapUv * vec2(2048.0, 1024.0);
	vec2 ldx = dFdx(leafTexel), ldy = dFdy(leafTexel);
	float leafMip = max(0.0, 0.5 * log2(max(dot(ldx, ldx), dot(ldy, ldy))));
	diffuseColor.a *= 1.0 + leafMip * 0.22;
	// the rim of each leaf spray darker (leaves overlapping at its edge, the crown's depth showing
	// between sprays): near crowns read as clustered foliage, not one flat lit cut-out
	// (at 0.6 each leaf's own cut-out edge read as a dark outline)
	diffuseColor.rgb *= mix(1.0, mix(0.8, 1.0, smoothstep(0.5, 0.95, diffuseColor.a)), 1.0 - smoothstep(30.0, 80.0, length(vViewPosition)));
	#endif
	// a near card seen edge-on squeezes its twig spray into thin radiating spikes (against the sky
	// a crossed pair read as a floating spiky starburst): near cards fade out toward grazing
	vec3 leafFaceN = normalize( cross( dFdx( vViewPosition ), dFdy( vViewPosition ) ) );
	float leafEdgeOn = abs( dot( leafFaceN, normalize( vViewPosition ) ) );
	diffuseColor.a *= mix( smoothstep( 0.12, 0.42, leafEdgeOn ), 1.0, smoothstep( 25.0, 60.0, length( vViewPosition ) ) );
	// a card right at the lens (a crown the camera stands in) or on the sight line to the player
	diffuseColor.a *= vegKeep();
	diffuseColor.a = clamp((diffuseColor.a - 0.5) / max(fwidth(diffuseColor.a) * 2.4, 1e-4) + 0.5, 0.0, 1.0);
	#ifdef ALPHA_TO_COVERAGE
	if (diffuseColor.a <= 0.01) discard;
	#else
	if (diffuseColor.a < 0.5) discard;
	#endif`,
  );
  // wrapped diffuse + back-lit translucency (glowing leaves against a low sun)
  shader.fragmentShader = shader.fragmentShader.replace(
    '#include <lights_physical_pars_fragment>',
    `#include <lights_physical_pars_fragment>
uniform vec3 uLeafSunDir;
uniform vec3 uLeafSunCol;
void RE_Direct_Leaf( const in IncidentLight directLight, const in vec3 geometryPosition, const in vec3 geometryNormal, const in vec3 geometryViewDir, const in vec3 geometryClearcoatNormal, const in PhysicalMaterial material, inout ReflectedLight reflectedLight ) {
	float wrapNL = saturate( ( dot( geometryNormal, directLight.direction ) + 0.35 ) / 1.35 );
	reflectedLight.directDiffuse += wrapNL * directLight.color * BRDF_Lambert( material.diffuseColor );
	// thin-leaf transmission: light through the canopy glows in a deeper, more saturated tint
	float back = pow( saturate( dot( geometryViewDir, - directLight.direction ) ), 2.2 );
	float thru = saturate( dot( geometryNormal, - directLight.direction ) * 0.5 + 0.5 );
	// (the transmission gain is held to 1: a pale yellow crown let more light through than it
	// reflected and glowed as a flat, unshaded cut-out)
	vec3 transTint = material.diffuseColor * min( material.diffuseColor * 2.2 + 0.25, vec3( 1.0 ) );
	reflectedLight.directDiffuse += directLight.color * transTint * ( back * 2.2 + 0.2 ) * ( 0.3 + 0.7 * thru );
	float dotNL = saturate( dot( geometryNormal, directLight.direction ) );
	reflectedLight.directSpecular += dotNL * directLight.color * BRDF_GGX( directLight.direction, geometryViewDir, geometryNormal, material ) * 0.25;
}
#undef RE_Direct
#define RE_Direct RE_Direct_Leaf`,
  );
  // skylight through the canopy: leaves in shade still glow with light transmitted from the sky
  // behind them (no flat near-black cut-outs under a building's shadow)
  shader.fragmentShader = shader.fragmentShader.replace(
    '#include <lights_fragment_maps>',
    `#include <lights_fragment_maps>
	#if defined( USE_ENVMAP ) && defined( RE_IndirectDiffuse )
	reflectedLight.indirectDiffuse += BRDF_Lambert( material.diffuseColor ) * min( material.diffuseColor * 2.0 + 0.55, vec3( 0.85 ) ) * getIBLIrradiance( - geometryNormal ) * 1.2;
	// light scattered inside the crown: every leaf also sees some of the open sky above (the
	// underside of a crown is never a crushed black mass)
	reflectedLight.indirectDiffuse += BRDF_Lambert( material.diffuseColor ) * getIBLIrradiance( normalize( ( viewMatrix * vec4( 0.0, 1.0, 0.0, 0.0 ) ).xyz ) ) * 0.3;
	#endif
	{
		// a low sun behind the crown: light diffused through several leaf layers (deep inside the
		// crown the shadow map blocks the direct term, but the canopy still glows against the sun)
		vec3 lsv = normalize( ( viewMatrix * vec4( uLeafSunDir, 0.0 ) ).xyz );
		float lb = pow( saturate( dot( geometryViewDir, - lsv ) ), 3.0 );
		reflectedLight.indirectDiffuse += uLeafSunCol * material.diffuseColor * min( material.diffuseColor * 2.2 + 0.25, vec3( 1.0 ) ) * lb * 0.35;
	}
	#if defined( USE_ENVMAP ) && defined( RE_IndirectDiffuse )
	{
		// a crown seen from below, against the sky: its undersides are thin leaves lit through by
		// the sky above them, not the crown's shaded core (darkened by the crown's own occlusion,
		// an overhead canopy read as a muddy, underexposed brown mass)
		vec3 lup = normalize( ( viewMatrix * vec4( 0.0, 1.0, 0.0, 0.0 ) ).xyz );
		float fromBelow = smoothstep( 0.15, 0.6, dot( - geometryViewDir, lup ) );
		reflectedLight.indirectDiffuse += BRDF_Lambert( gLeafAlb ) * min( gLeafAlb * 2.2 + 0.25, vec3( 1.0 ) ) * getIBLIrradiance( lup ) * 0.45 * fromBelow;
	}
	#endif`,
  ).replace(
    '#include <opaque_fragment>',
    `{
		// crowns in shade keep their autumn colour: under the cool sky fill alone, orange and red
		// leaves went a muddy, desaturated grey-brown
		float oL = dot( outgoingLight, vec3( 0.2126, 0.7152, 0.0722 ) );
		float dL = dot( reflectedLight.directDiffuse, vec3( 0.2126, 0.7152, 0.0722 ) );
		float shadeK = 1.0 - smoothstep( 0.1, 0.6, dL / max( oL, 1e-4 ) );
		outgoingLight = max( mix( vec3( oL ), outgoingLight, 1.0 + 0.28 * shadeK ), vec3( 0.0 ) );
	}
	#include <opaque_fragment>`,
  );
};

// ----------------------------------------------------------------------------- placement helpers
function buildRoadIndex() {
  const segs = [];
  for (const r of ROADS) {
    const t = ROAD_TYPES[r.type];
    const half = t.width / 2 + (t.sidewalk || 0);
    for (let i = 1; i < r.pts.length; i++) segs.push({ a: r.pts[i - 1], b: r.pts[i], half, road: t.width / 2, boulevard: r.type === 'boulevard', median: t.median || 0, bridge: !!r.bridge });
  }
  const CELL = 64;
  const grid = new Map();
  for (const s of segs) {
    const pad = s.half + 4;
    const x0 = Math.floor((Math.min(s.a.x, s.b.x) - pad) / CELL), x1 = Math.floor((Math.max(s.a.x, s.b.x) + pad) / CELL);
    const z0 = Math.floor((Math.min(s.a.z, s.b.z) - pad) / CELL), z1 = Math.floor((Math.max(s.a.z, s.b.z) + pad) / CELL);
    for (let x = x0; x <= x1; x++) for (let z = z0; z <= z1; z++) {
      const k = x * 73856093 ^ z * 19349663;
      if (!grid.has(k)) grid.set(k, []);
      grid.get(k).push(s);
    }
  }
  return {
    /** signed distance from the nearest curb line (negative = on the carriageway) */
    curb(x, z) {
      const k = Math.floor(x / CELL) * 73856093 ^ Math.floor(z / CELL) * 19349663;
      const list = grid.get(k);
      if (!list) return 1e9;
      let best = 1e9, bestAbs = 1e9;
      for (const s of list) {
        if (s.bridge) continue;
        const dx = s.b.x - s.a.x, dz = s.b.z - s.a.z;
        const L2 = dx * dx + dz * dz || 1;
        let t = ((x - s.a.x) * dx + (z - s.a.z) * dz) / L2;
        t = Math.max(0, Math.min(1, t));
        const c = Math.hypot(x - (s.a.x + dx * t), z - (s.a.z + dz * t)) - s.road;
        if (c < 0) return c;
        if (Math.abs(c) < bestAbs) { bestAbs = Math.abs(c); best = c; }
      }
      return best;
    },
    /** clearance from the nearest road edge (negative = on the road/sidewalk) */
    clearance(x, z) {
      const k = Math.floor(x / CELL) * 73856093 ^ Math.floor(z / CELL) * 19349663;
      const list = grid.get(k);
      if (!list) return 1e9;
      let best = 1e9;
      for (const s of list) {
        const dx = s.b.x - s.a.x, dz = s.b.z - s.a.z;
        const L2 = dx * dx + dz * dz || 1;
        let t = ((x - s.a.x) * dx + (z - s.a.z) * dz) / L2;
        t = Math.max(0, Math.min(1, t));
        const d = Math.hypot(x - (s.a.x + dx * t), z - (s.a.z + dz * t));
        let c = d - s.half;
        if (s.boulevard && d < s.median / 2 - 0.5) c = 1e9; // inside the Comm Ave mall
        if (c < best) best = c;
      }
      return best;
    },
  };
}

// [perf] each water body's bounds (outside them, inside-or-near is false: the river polygons run to
// hundreds of points and the leaf litter asks for every drift on each cover rebuild)
const _waterBox = new Map();
function inWater(x, z, margin = 0) {
  for (const w of WATER) {
    let b = _waterBox.get(w);
    if (!b) _waterBox.set(w, (b = polyBounds(w.poly)));
    const m = margin + 1e-6;
    if (x < b.minX - m || x > b.maxX + m || z < b.minZ - m || z > b.maxZ + m) continue;
    if (pointInPoly(x, z, w.poly)) return true;
    if (margin > 0) {
      const p = w.poly;
      for (let i = 0, j = p.length - 1; i < p.length; j = i++) {
        const ax = p[j].x, az = p[j].z, bx = p[i].x, bz = p[i].z;
        const dx = bx - ax, dz = bz - az;
        const L2 = dx * dx + dz * dz || 1;
        const t = Math.max(0, Math.min(1, ((x - ax) * dx + (z - az) * dz) / L2));
        if (Math.hypot(x - ax - dx * t, z - az - dz * t) < margin) return true;
      }
    }
  }
  return false;
}

function polyBounds(poly) {
  let minX = Infinity, maxX = -Infinity, minZ = Infinity, maxZ = -Infinity;
  for (const p of poly) {
    minX = Math.min(minX, p.x);
    maxX = Math.max(maxX, p.x);
    minZ = Math.min(minZ, p.z);
    maxZ = Math.max(maxZ, p.z);
  }
  return { minX, maxX, minZ, maxZ };
}

function distToSegment(x, z, a, b) {
  const dx = b.x - a.x, dz = b.z - a.z;
  const L2 = dx * dx + dz * dz || 1;
  const t = Math.max(0, Math.min(1, ((x - a.x) * dx + (z - a.z) * dz) / L2));
  return Math.hypot(x - a.x - dx * t, z - a.z - dz * t);
}

// park footpaths from the map data (layout paves them; trees keep clear): [a, b, width] segments
const PATHS = PARKS.flatMap((pk) => (pk.paths || []).flatMap((p) => p.pts.slice(1).map((pt, i) => [p.pts[i], pt, p.w ?? 3])));

const CLEARINGS = [
  { x: 110, z: 60, r: 26 }, // Soldiers and Sailors Monument hill
  { x: 40, z: 12, r: 46 }, // Frog Pond + surrounds
  { x: 215, z: -152, r: 16 }, // Park Street Church corner
  { x: -390, z: -60, r: 16 }, // Washington statue / Arlington gate
  { x: 290, z: -1000, r: 24 }, // Bunker Hill monument
  { x: -950, z: -660, r: 50 }, // Killian Court lawn centre
  { x: -330, z: 72, r: 16 }, // lagoon south lawn overlook
];

// view corridors kept as open lawn (a = viewer end, b = landmark end; half-width w0 -> w1)
const CORRIDORS = [
  { a: { x: 120, z: -30 }, b: { x: 75, z: -190 }, w0: 7, w1: 17 }, // across the Common to the State House
  { a: { x: 118, z: 108 }, b: { x: 155, z: 95 }, w0: 5, w1: 12 }, // Parkman Bandstand from the lawn
  { a: { x: 40, z: -30 }, b: { x: 62, z: -185 }, w0: 6, w1: 15 }, // Frog Pond lawn up the hill to the State House dome
];
function inCorridor(x, z) {
  for (const c of CORRIDORS) {
    const dx = c.b.x - c.a.x, dz = c.b.z - c.a.z, L2 = dx * dx + dz * dz;
    const t = ((x - c.a.x) * dx + (z - c.a.z) * dz) / L2;
    if (t < -0.05 || t > 1.05) continue;
    const tc = Math.min(1, Math.max(0, t));
    if (Math.hypot(x - c.a.x - dx * tc, z - c.a.z - dz * tc) < c.w0 + (c.w1 - c.w0) * tc) return true;
  }
  return false;
}

// ----------------------------------------------------------------------------- main
export function createVegetation(ctx) {
  const { scene, camera } = ctx.engine;
  const s = ctx.quality.settings;
  const density = s.treeDensity ?? 1;
  const roads = buildRoadIndex();
  const groundY = (x, z) => (ctx.world?.groundHeight ? ctx.world.groundHeight(x, z) : 0);
  const uniforms = { time: { value: 0 }, wind: { value: 1 } };
  const landmarkClear = LANDMARKS.filter((l) => l.id !== 'swanboats' && l.id !== 'acornstreet').map((l) => ({ x: l.pos.x, z: l.pos.z, r: (l.footprint ? Math.max(l.footprint.w, l.footprint.d) / 2 : 22) + 4 }));

  const trees = [];
  const occupied = new Map(); // coarse hash grid for spacing
  const OCC = 4;
  const okSpacing = (x, z, r) => {
    const cx = Math.floor(x / OCC), cz = Math.floor(z / OCC);
    const k = Math.ceil(r / OCC);
    for (let i = -k; i <= k; i++) for (let j = -k; j <= k; j++) {
      const list = occupied.get((cx + i) * 100003 + (cz + j));
      if (!list) continue;
      for (const t of list) if (Math.hypot(t.x - x, t.z - z) < Math.max(r, t.r)) return false;
    }
    return true;
  };
  const addTree = (x, z, species, scale, r, street = false) => {
    trees.push({ x, z, species, scale, r, street, seed: trees.length });
    const k = Math.floor(x / OCC) * 100003 + Math.floor(z / OCC);
    if (!occupied.has(k)) occupied.set(k, []);
    occupied.get(k).push({ x, z, r });
  };

  const rng = new RNG('vegetation');
  const pickWeighted = (pairs) => rng.weighted(pairs);

  // --- landmark plantings (def.plant: landmark-local [x, z, species] at def.plant.y, e.g. the
  // linden rows in the Paul Revere Mall tree pits)
  for (const l of LANDMARKS) {
    if (!l.plant?.trees) continue;
    const c = Math.cos(l.rot || 0), sn = Math.sin(l.rot || 0);
    for (const [lx, lz, sp] of l.plant.trees) {
      const x = l.pos.x + lx * c + lz * sn, z = l.pos.z - lx * sn + lz * c;
      addTree(x, z, SPECIES[sp] ? sp : 'green', 0.82 + hash2(Math.round(x), Math.round(z), 41) * 0.16, 3.5, true);
      trees[trees.length - 1].baseY = (l.y ?? 0) + (l.plant.y ?? 0);
    }
  }

  // --- Comm Ave mall: double row of elms (with some maples) along the median
  for (const r of ROADS) {
    if (r.type !== 'boulevard') continue;
    for (let i = 1; i < r.pts.length; i++) {
      const a = r.pts[i - 1], b = r.pts[i];
      const L = Math.hypot(b.x - a.x, b.z - a.z);
      const tx = (b.x - a.x) / L, tz = (b.z - a.z) / L;
      for (const side of [-1, 1]) {
        // each row is planted independently: uneven spacing, missing trees, young replacements
        for (let d = 4 + rng.float(0, 5); d < L - 4; d += (rng.float(7.5, 12.5)) / Math.sqrt(density)) {
          if (rng.bool(0.08)) continue;
          const off = side * (3.6 + rng.float(-0.7, 0.7));
          const x = a.x + tx * d - tz * off, z = a.z + tz * d + tx * off;
          if (inWater(x, z)) continue;
          const sp = pickWeighted([['elm', 6], ['redMaple', 2], ['sugarMaple', 1.5], ['green', 1.2], ['oak', 0.8]]);
          const young = rng.bool(0.15);
          addTree(x, z, sp, young ? rng.float(0.55, 0.72) : rng.float(0.82, 1.2), 3.8);
        }
      }
    }
  }

  // --- MIT Killian Court: a mature row along each long side of the lawn (inside the wings),
  // the central axis to the dome left open. Court frame from the landmark: local +z = south.
  const mit = LANDMARKS.find((l) => l.id === 'mitdome');
  if (mit) {
    const cr = Math.cos(mit.rot || 0), sr = Math.sin(mit.rot || 0);
    for (const side of [-1, 1]) {
      for (let i = 0; i < 8; i++) {
        const lx = side * (35.5 + rng.float(-0.5, 0.5)), lz = -14 + i * 9.2 + rng.float(-0.6, 0.6);
        const x = mit.pos.x + lx * cr + lz * sr, z = mit.pos.z - lx * sr + lz * cr;
        const sp = pickWeighted([['elm', 3], ['oak', 2], ['redMaple', 1.4], ['sugarMaple', 1.6]]);
        addTree(x, z, sp, rng.float(1.0, 1.2), 4.5);
        trees[trees.length - 1].baseY = 0.24; // on the court's raised lawn
      }
    }
  }

  // --- parks: Poisson-like dart throwing with paths and clearings
  const parkMix = {
    common: [['oak', 4], ['elm', 3], ['redMaple', 3], ['sugarMaple', 2.5], ['green', 2.5], ['ginkgo', 0.6]],
    publicgarden: [['redMaple', 3], ['sugarMaple', 2], ['ginkgo', 1.2], ['oak', 1.2], ['green', 2], ['elm', 1]],
    esplanade: [['redMaple', 3], ['sugarMaple', 3], ['oak', 2], ['green', 2], ['elm', 1]],
    greenway: [['ginkgo', 2], ['redMaple', 2], ['sugarMaple', 2], ['green', 1.5]],
    bunkerhill: [['oak', 2], ['redMaple', 2], ['sugarMaple', 1], ['green', 1]],
    killian: [['oak', 1], ['elm', 1], ['green', 1]],
  };
  const parkSpacing = { common: 11, publicgarden: 10.5, esplanade: 9.5, greenway: 9, bunkerhill: 10, killian: 13 };
  for (const park of PARKS) {
    if (park.kind === 'plaza') continue;
    const mix = parkMix[park.id] || parkMix.common;
    const spacing = (parkSpacing[park.id] || 11) / Math.sqrt(density);
    const bb = polyBounds(park.poly);
    const area = (bb.maxX - bb.minX) * (bb.maxZ - bb.minZ);
    const tries = Math.round((area / (spacing * spacing)) * 4);
    const prng = new RNG(`park-${park.id}`);
    for (let t = 0; t < tries; t++) {
      const x = prng.float(bb.minX, bb.maxX), z = prng.float(bb.minZ, bb.maxZ);
      if (!pointInPoly(x, z, park.poly)) continue;
      if (roads.clearance(x, z) < 2.5) continue;
      if (inWater(x, z, park.id === 'publicgarden' ? 2.5 : 6)) continue;
      if (PATHS.some((p) => distToSegment(x, z, p[0], p[1]) < p[2] * 0.5 + 2.2)) continue;
      if (CLEARINGS.some((c) => Math.hypot(x - c.x, z - c.z) < c.r)) continue;
      if (landmarkClear.some((c) => Math.hypot(x - c.x, z - c.z) < c.r)) continue;
      if (inCorridor(x, z)) continue;
      // lighter canopy around the bandstand lawn (keeps its views open and under budget)
      if (park.id === 'common' && Math.hypot(x - 155, z - 95) < 65 && hash2(Math.floor(x), Math.floor(z), 57) < 0.45) continue;
      // open lawns: smooth low-frequency noise opens glades (a hash per 40 m cell cut them along a
      // square grid, which lined the remaining trees up in rows)
      const lawn = tileFbm(x * 0.021 + 7.3, z * 0.021 + 2.9, 1024, 2, 8);
      if (park.id === 'common' && lawn < 0.37) continue;
      // smooth grove field: dense clumps and open glades
      const grove = tileFbm(x * 0.012 + 3.1, z * 0.012 - 1.7, 1024, 3, 8);
      if (prng.next() > THREE.MathUtils.smoothstep(grove, 0.3, 0.62)) continue;
      // (clumps: closer together inside a grove, wider apart toward its glades; an even minimum
      // spacing everywhere read as an orchard)
      const r = spacing * prng.float(0.45, 1.0) * (1.35 - grove * 0.7);
      if (!okSpacing(x, z, r)) continue;
      let sp = prng.weighted(mix);
      // weeping willows ring the Public Garden lagoon
      if (park.id === 'publicgarden' && inWater(x, z, 9)) sp = prng.bool(0.55) ? 'willow' : sp;
      addTree(x, z, sp, prng.float(0.82, 1.2), r);
    }
  }

  // --- Copley Square: trees along the plaza edges
  const copley = PARKS.find((p) => p.id === 'copleysq');
  if (copley) {
    const bb = polyBounds(copley.poly);
    for (let x = bb.minX + 4; x <= bb.maxX - 4; x += 9) {
      for (const z of [bb.minZ + 3.5, bb.maxZ - 3.5]) if (okSpacing(x, z, 5) && !landmarkClear.some((c) => Math.hypot(x - c.x, z - c.z) < c.r - 6)) addTree(x, z, rng.pick(['redMaple', 'sugarMaple', 'green']), rng.float(0.8, 1.0), 5);
    }
  }

  // --- street trees from the layout slots
  const slots = ctx.world?.slots?.tree || [];
  const streetMix = [['redMaple', 3], ['sugarMaple', 2], ['ginkgo', 2], ['elm', 2], ['oak', 1.4], ['green', 2.2]];
  for (let i = 0; i < slots.length; i++) {
    if (hash2(i, 3, 77) > density) continue;
    const sl = slots[i];
    if (sl.empty) continue; // layout's empty pits (layout already leaves ~8% of the slots empty)
    // trunks sit centred in the layout's tree grates (no jitter)
    const jx = 0, jz = 0;
    if (!okSpacing(sl.x + jx, sl.z + jz, 3.5)) continue;
    const sp = new RNG(1000 + i).weighted(streetMix);
    addTree(sl.x + jx, sl.z + jz, sp, 0.6 + hash2(i, 5, 1) * 0.42, 3.5, true);
  }

  // ------------------------------------------------------------------ geometry library
  const VARIANTS = 12;
  // grey-brown city bark (maple, oak, linden): the bark photo's own albedo is ~0.1 linear, and the
  // tint lifts it a little and cools it. (Tinted down to ~0.04, trunks lit the right way round read
  // as black cut-outs in the sun and crushed black in shade)
  const barkMat = new THREE.MeshStandardMaterial({ roughness: 0.95, metalness: 0 });
  barkMat.color.setRGB(1.1, 1.12, 1.3);
  {
    // CC0 Poly Haven bark (loaded directly so nothing uploads before the image exists)
    const loader = new THREE.TextureLoader();
    const base = `${import.meta.env.BASE_URL}assets/tex/bark_brown_02/bark_brown_02_`;
    const load = (m, srgb) => {
      const t = loader.load(base + m + '.webp');
      t.colorSpace = srgb ? THREE.SRGBColorSpace : THREE.NoColorSpace;
      t.wrapS = t.wrapT = THREE.RepeatWrapping;
      t.anisotropy = 8;
      return t;
    };
    barkMat.map = load('diff', true);
    barkMat.normalMap = load('nor_gl', false);
    barkMat.roughnessMap = load('arm', false);
    barkMat.normalScale.set(1.7, 1.7);
    // the ARM map's occlusion (red) darkens the fissures in the sky fill too: bark relief in shade
    barkMat.aoMap = barkMat.roughnessMap;
    barkMat.aoMapIntensity = 0.45;
  }
  patchWind(barkMat, uniforms, false, BARK_FRAGMENT);
  const leafTex = makeLeafAtlas();
  const leafMat = new THREE.MeshStandardMaterial({
    map: leafTex,
    alphaTest: 0.5,
    side: THREE.DoubleSide,
    vertexColors: false,
    roughness: 0.78,
    metalness: 0,
  });
  // smooth leaf-card edges via alpha-to-coverage on tiers that render with MSAA
  leafMat.alphaToCoverage = (s.msaa ?? (s.name === 'high' || s.name === 'ultra' ? 4 : 0)) > 0;
  patchWind(leafMat, uniforms, true, LEAF_FRAGMENT);
  const leafDepth = new THREE.MeshDepthMaterial({ map: leafTex, alphaTest: 0.5, side: THREE.DoubleSide });
  patchWind(leafDepth, uniforms, true);
  const barkDepth = new THREE.MeshDepthMaterial();
  patchWind(barkDepth, uniforms, false);

  const lib = {}; // species -> [{ trunk:[lod0,lod1], crown:[lod0,lod1] }]
  let barkVerts = 0, barkIdx = 0, leafVerts = 0, leafIdx = 0;
  for (const id of SPECIES_IDS) {
    lib[id] = [];
    for (let v = 0; v < VARIANTS; v++) {
      const vr = new RNG(`${id}-${v}`);
      // the coarse trunk (mid-distance LOD and every tree's shadow caster) starts from the same
      // seed, so its lean, wander and buttress lobes are those of the full trunk: with a seed of its
      // own it leaned another way, cut through the visible bole and shadowed it in black seams
      // the shadow caster is the coarse trunk at 80% radius: at full radius its six-sided, three-
      // ring bole stood out of the visible trunk (the chord across the root flare, the missed
      // wander) and shadowed its own sunlit side
      const entry = { trunk: [buildTrunk(SPECIES[id], vr, 0), buildTrunk(SPECIES[id], new RNG(`${id}-${v}`), 1)], trunkShadow: buildTrunk(SPECIES[id], new RNG(`${id}-${v}`), 1, 0.8), crown: [buildCrown(SPECIES[id], vr, 0), buildCrown(SPECIES[id], new RNG(`${id}-${v}-c`), 1), buildCrown(SPECIES[id], new RNG(`${id}-${v}-f`), 2)] };
      for (const g of entry.trunk) {
        barkVerts += g.attributes.position.count;
        barkIdx += g.index.count;
      }
      for (const g of entry.crown) {
        leafVerts += g.attributes.position.count;
        leafIdx += g.index.count;
      }
      lib[id].push(entry);
    }
  }
  const N = Math.max(1, trees.length);
  const barkMesh = new THREE.BatchedMesh(N, barkVerts, barkIdx, barkMat);
  const leafMesh = new THREE.BatchedMesh(N, leafVerts, leafIdx, leafMat);
  for (const m of [barkMesh, leafMesh]) {
    m.castShadow = false;
    m.receiveShadow = true;
    m.sortObjects = false;
    m.perObjectFrustumCulled = true;
  }
  barkMesh.customDepthMaterial = barkDepth;
  leafMesh.customDepthMaterial = leafDepth;
  barkMesh.userData.shadowClass = leafMesh.userData.shadowClass = 'all';
  barkMesh.name = 'trees-bark';
  leafMesh.name = 'trees-leaves';
  const gid = {};
  for (const id of SPECIES_IDS) {
    gid[id] = lib[id].map((e) => ({ trunk: e.trunk.map((g) => barkMesh.addGeometry(g)), crown: e.crown.map((g) => leafMesh.addGeometry(g)) }));
  }
  const col = new THREE.Color();
  const LAG_GREEN = new THREE.Color('#6f8a34'), PAST_BROWN = new THREE.Color('#6b4424');
  for (const t of trees) {
    const sp = SPECIES[t.species];
    const variant = t.seed % VARIANTS;
    const ids = gid[t.species][variant];
    t.variant = variant;
    t.bi = barkMesh.addInstance(ids.trunk[0]);
    t.li = leafMesh.addInstance(ids.crown[0]);
    t.lod = 0;
    const tr = new RNG(t.seed * 7 + 3);
    // random heading, a slight lean and an individually shaped crown (wide/narrow, tall/squat)
    const leanA = tr.float(0, TAU), leanAmt = tr.float(0, 0.075);
    _q.setFromEuler(_e.set(Math.cos(leanA) * leanAmt, tr.float(0, TAU), Math.sin(leanA) * leanAmt, 'YXZ'));
    // size classes: park groves mix a few big old trees among younger ones; street trees stay closer
    const sc = t.scale * (t.street ? tr.float(0.9, 1.1) : tr.float(0, 1) < 0.14 ? tr.float(1.18, 1.36) : tr.float(0.84, 1.08));
    t.scale = sc;
    const wide = tr.float(0.76, 1.26);
    _m.compose(_v1.set(t.x, t.baseY ?? 0, t.z), _q, _v2.set(sc * wide * tr.float(0.9, 1.1), sc * tr.float(0.86, 1.18), sc * wide * tr.float(0.9, 1.1)));
    barkMesh.setMatrixAt(t.bi, _m);
    leafMesh.setMatrixAt(t.li, _m);
    col.set(sp.palette[tr.int(0, sp.palette.length - 1)]);
    // individual trees vary in how far they have turned
    const hsl = {};
    col.getHSL(hsl);
    col.setHSL(hsl.h + tr.float(-0.05, 0.05), Math.min(1, hsl.s * tr.float(0.8, 1.12)), hsl.l * tr.float(0.82, 1.16));
    t.color = col.clone();
    const bt = tr.float(0.8, 1.06), btG = tr.float(0.95, 1.0), btB = tr.float(0.9, 0.98);
    // and the trees of a kind do not all turn together: in a row or a stand some lag, still half
    // green, and a few are past their peak and browning (the same few autumn colours down a row
    // read as one tree cloned). The litter keeps the turned colour
    if (t.species !== 'green' && t.species !== 'pine' && t.species !== 'willow') {
      const stage = tr.float(0, 1);
      if (stage < 0.2) col.lerp(LAG_GREEN, tr.float(0.3, 0.6));
      else if (stage > 0.9) col.lerp(PAST_BROWN, tr.float(0.25, 0.45));
    }
    leafMesh.setColorAt(t.li, col);
    barkMesh.setColorAt(t.bi, col.setRGB(bt, bt * btG, bt * btB));
    t.crownR = Math.max(sp.rx, sp.ry * 0.6) * sc;
  }
  scene.add(barkMesh, leafMesh);

  // ------------------------------------------------------------------ shadow proxies
  // Trees cast from twins that only exist on the shadow layers (5 = sun cascades, 6 = far map):
  // near trees cast their full crown (dappled light with real leaf breakup), the rest a coarse
  // far-LOD crown on a plain trunk.
  let pbV = 0, pbI = 0, plV = 0, plI = 0;
  for (const id of SPECIES_IDS) for (const e of lib[id]) {
    pbV += e.trunkShadow.attributes.position.count; pbI += e.trunkShadow.index.count;
    for (const c of [e.crown[0], e.crown[2]]) { plV += c.attributes.position.count; plI += c.index.count; }
  }
  const barkShadow = new THREE.BatchedMesh(N, pbV, pbI, barkMat);
  const leafShadow = new THREE.BatchedMesh(N, plV, plI, leafMat);
  barkShadow.customDepthMaterial = barkDepth;
  leafShadow.customDepthMaterial = leafDepth;
  const sgid = {};
  for (const id of SPECIES_IDS) sgid[id] = lib[id].map((e) => ({ trunk: barkShadow.addGeometry(e.trunkShadow), crown: leafShadow.addGeometry(e.crown[2]), crownNear: leafShadow.addGeometry(e.crown[0]) }));
  for (const t of trees) {
    const ids = sgid[t.species][t.variant];
    t.sbi = barkShadow.addInstance(ids.trunk);
    t.sli = leafShadow.addInstance(ids.crown);
    barkMesh.getMatrixAt(t.bi, _m);
    barkShadow.setMatrixAt(t.sbi, _m);
    leafShadow.setMatrixAt(t.sli, _m);
  }
  for (const m of [barkShadow, leafShadow]) {
    m.castShadow = true;
    m.receiveShadow = false;
    m.sortObjects = false;
    m.perObjectFrustumCulled = true;
    m.layers.set(5);
    m.layers.enable(6);
    m.userData.shadowClass = 'all';
    m.frustumCulled = false;
  }
  barkShadow.name = 'trees-bark-shadow';
  leafShadow.name = 'trees-leaves-shadow';
  scene.add(barkShadow, leafShadow);

  // ------------------------------------------------------------------ fading trunks
  // A trunk within ~2.5 m of the lens or near the sight line from the third-person camera to the
  // player is drawn from a fade slot instead of the batch: the same trunk as a plain mesh in a
  // copy of the bark material that is cut away per pixel, where the bark lies within ~2 m of the
  // lens (gone inside 1.4 m) or on the sight line (the crowns' wedge, vegKeepW). The base and the
  // upper bole stay, so the tree stays grounded and its crown stays on its trunk (culled whole, the
  // crown floated over an empty tree grate). No dither (it read as a raw stipple). The faded part
  // is discarded and the rest writes depth, so the AO sees the trunk it shades (writing none, the
  // trunk took the AO of whatever lay behind it: flat, with lighter patches along the horizon).
  // The cut is hard: bark is either solid or gone (blended over its last stretch, a trunk at the
  // player's feet read as a translucent brown ghost over the tree grate). On the sight line the
  // cut lies about a quarter metre short of the player, inside their silhouette.
  // One draw per trunk in a slot, only while one is near; its shadow still comes from the shadow twin
  const FADE_SLOTS = 3;
  const fadeSlots = [];
  const _fc = new THREE.Color();
  const TRUNK_FADE_FRAGMENT = (shader) => {
    BARK_FRAGMENT(shader);
    addVegFade(shader);
    shader.fragmentShader = shader.fragmentShader.replace('#include <alphamap_fragment>', `#include <alphamap_fragment>
	if (vegKeepW(1.4, 2.4, 0.4, 0.1) < 0.6) discard;`);
  };
  for (let i = 0; i < FADE_SLOTS; i++) {
    const m = barkMat.clone();
    patchWind(m, uniforms, false, TRUNK_FADE_FRAGMENT);
    m.customProgramCacheKey = () => 'wfb-bark-fade2';
    m.transparent = false;
    m.depthWrite = true;
    const mesh = new THREE.Mesh(undefined, m);
    mesh.matrixAutoUpdate = false;
    mesh.frustumCulled = false;
    mesh.visible = false;
    mesh.receiveShadow = true;
    mesh.castShadow = false;
    mesh.name = 'trees-bark-fade';
    scene.add(mesh);
    fadeSlots.push({ mesh, tree: null });
  }
  const fadeWant = new Map();
  const updateFade = (cp, fo, boomOn) => {
    fadeWant.clear();
    let x0 = cp.x - 4, x1 = cp.x + 4, z0 = cp.z - 4, z1 = cp.z + 4;
    if (boomOn) {
      x0 = Math.min(x0, fo.x - 2); x1 = Math.max(x1, fo.x + 2);
      z0 = Math.min(z0, fo.z - 2); z1 = Math.max(z1, fo.z + 2);
    }
    const sx = boomOn ? fo.x - cp.x : 0, sz = boomOn ? fo.z - cp.z : 0;
    const sl2 = sx * sx + sz * sz, sl = Math.sqrt(sl2);
    for (let a = Math.floor(x0 / TG); a <= Math.floor(x1 / TG); a++) {
      for (let b = Math.floor(z0 / TG); b <= Math.floor(z1 / TG); b++) {
        for (const t of treeGrid.get(a * 100003 + b) || []) {
          if (t.lod === 3 || t.bi == null) continue;
          const r = SPECIES[t.species].trunkR * 1.5 * t.scale;
          const dx = t.x - cp.x, dz = t.z - cp.z;
          // (k: how far the trunk is from needing its slot; the most affected get the slots)
          let k = THREE.MathUtils.smoothstep(Math.hypot(dx, dz) - r, 1.4, 2.5);
          if (boomOn && sl > 0.5) {
            const u = (dx * sx + dz * sz) / sl2;
            if (u > 0 && u * sl < sl - 0.5) {
              const lat = Math.hypot(dx - sx * u, dz - sz * u) - r;
              k = Math.min(k, THREE.MathUtils.smoothstep(lat, 0.4, 1.5));
            }
          }
          if (k < 0.995) fadeWant.set(t, k);
        }
      }
    }
    // the most faded first, if more than the slots want fading
    let list = null;
    if (fadeWant.size > FADE_SLOTS) {
      list = [...fadeWant].sort((p, q) => p[1] - q[1]).slice(0, FADE_SLOTS);
      fadeWant.clear();
      for (const [t, k] of list) fadeWant.set(t, k);
    }
    for (const sl0 of fadeSlots) {
      if (sl0.tree && !fadeWant.has(sl0.tree)) {
        barkMesh.setVisibleAt(sl0.tree.bi, sl0.tree.lod !== 3);
        sl0.tree = null;
        sl0.mesh.visible = false;
      }
    }
    for (const [t, k] of fadeWant) {
      let sl0 = fadeSlots.find((q) => q.tree === t);
      if (!sl0) {
        sl0 = fadeSlots.find((q) => !q.tree);
        if (!sl0) continue;
        sl0.tree = t;
        sl0.mesh.geometry = lib[t.species][t.variant].trunk[0];
        barkMesh.getMatrixAt(t.bi, sl0.mesh.matrix);
        sl0.mesh.matrixWorldNeedsUpdate = true;
        barkMesh.getColorAt(t.bi, _fc);
        sl0.mesh.material.color.copy(barkMat.color).multiply(_fc);
        barkMesh.setVisibleAt(t.bi, false);
      }
      sl0.mesh.visible = true;
    }
  };

  // ------------------------------------------------------------------ contact shadows
  // soft ambient occlusion on the ground: a tight dark ring at the trunk base plus a faint
  // pool under the crown, so trunks sit in the ground instead of floating on it
  const aoTex = (() => {
    const c = document.createElement('canvas');
    c.width = c.height = 128;
    const g = c.getContext('2d');
    const gr = g.createRadialGradient(64, 64, 0, 64, 64, 64);
    gr.addColorStop(0, 'rgba(0,0,0,1)');
    gr.addColorStop(0.3, 'rgba(0,0,0,0.62)');
    gr.addColorStop(0.65, 'rgba(0,0,0,0.2)');
    gr.addColorStop(1, 'rgba(0,0,0,0)');
    g.fillStyle = gr;
    g.fillRect(0, 0, 128, 128);
    return new THREE.CanvasTexture(c);
  })();
  const aoGeo = new THREE.PlaneGeometry(1, 1).rotateX(-Math.PI / 2);
  const mkAO = (opacity) => new THREE.MeshBasicMaterial({ map: aoTex, color: 0x000000, transparent: true, opacity, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -1, polygonOffsetUnits: -4 });
  const baseAO = new THREE.InstancedMesh(aoGeo, mkAO(0.65), N);
  // (kept faint: a black decal also dims direct sun, so a strong one reads as a mushy fake shadow)
  const crownAO = new THREE.InstancedMesh(aoGeo, mkAO(0.13), N);
  trees.forEach((t, i) => {
    const y = (t.baseY ?? groundY(t.x, t.z)) + 0.03;
    const rb = SPECIES[t.species].trunkR * t.scale * 10;
    _m.compose(_v1.set(t.x, y, t.z), _q.identity(), _v2.set(rb, 1, rb));
    baseAO.setMatrixAt(i, _m);
    const rc = t.crownR * 2.0;
    _m.compose(_v1.set(t.x, y + 0.003, t.z), _q.identity(), _v2.set(rc, 1, rc));
    crownAO.setMatrixAt(i, _m);
  });
  for (const im of [baseAO, crownAO]) {
    im.count = trees.length;
    im.renderOrder = 2;
    im.name = 'tree-contact-ao';
    scene.add(im);
  }

  // ------------------------------------------------------------------ park lawns
  // lush, slightly autumn-tinged turf over the park polygons: patchy colour, mowing stripes,
  // scattered fallen leaves and gravel paths (procedural, one draw call)
  // over layout's PBR grass we draw a translucent lush tint, masked to its grass surface;
  // each park sits at its own ground height (whole-block parks are raised to the curb)
  const lawnParts = [];
  for (const park of PARKS) {
    if (park.kind === 'plaza') continue;
    const shape = new THREE.Shape(park.poly.map((p) => new THREE.Vector2(p.x, -p.z)));
    for (const w of WATER) if (w.poly.every((p) => pointInPoly(p.x, p.z, park.poly))) shape.holes.push(new THREE.Path(w.poly.map((p) => new THREE.Vector2(p.x, -p.z))));
    let y = 0;
    if (ctx.world?.surfaceAt) {
      const bb = polyBounds(park.poly);
      for (let k = 0; k < 24; k++) {
        const x = bb.minX + (bb.maxX - bb.minX) * hash2(k, park.poly.length, 41), z = bb.minZ + (bb.maxZ - bb.minZ) * hash2(park.poly.length, k, 42);
        if (pointInPoly(x, z, park.poly) && ctx.world.surfaceAt(x, z) === 'grass') {
          y = groundY(x, z);
          break;
        }
      }
    }
    lawnParts.push(new THREE.ShapeGeometry(shape, 1).rotateX(-Math.PI / 2).translate(0, y + 0.03, 0));
  }
  const lawnGeo = mergeGeometries(lawnParts);
  const lawnMat = new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.95, metalness: 0, polygonOffset: true, polygonOffsetFactor: -1, polygonOffsetUnits: -2 });
  const pathU = PATHS.slice(0, 8).map((p) => new THREE.Vector4(p[0].x, p[0].z, p[1].x, p[1].z));
  while (pathU.length < 8) pathU.push(new THREE.Vector4(1e5, 1e5, 1e5, 1e5));
  let lawnMask = null;
  const maskRect = new THREE.Vector4(0, 0, 1, 1);
  if (ctx.world?.surfaceAt) {
    let x0 = 1e9, z0 = 1e9, x1 = -1e9, z1 = -1e9;
    for (const park of PARKS) {
      if (park.kind === 'plaza') continue;
      const bb = polyBounds(park.poly);
      x0 = Math.min(x0, bb.minX); z0 = Math.min(z0, bb.minZ); x1 = Math.max(x1, bb.maxX); z1 = Math.max(z1, bb.maxZ);
    }
    const RES = 2;
    const W = Math.ceil((x1 - x0) / RES), H = Math.ceil((z1 - z0) / RES);
    const data = new Uint8Array(W * H);
    // (2x2 supersampled coverage: a trail or edge narrower than a texel stays a continuous soft
    // line instead of point-sampled dashes of the base turf showing through)
    const sa = ctx.world.surfaceAt;
    for (let j = 0; j < H; j++) {
      for (let i = 0; i < W; i++) {
        const cx = x0 + (i + 0.5) * RES, cz = z0 + (j + 0.5) * RES;
        let g = 0;
        for (const [ox, oz] of [[-0.5, -0.5], [0.5, -0.5], [-0.5, 0.5], [0.5, 0.5]]) if (sa(cx + ox, cz + oz) === 'grass') g++;
        data[j * W + i] = Math.round((g / 4) * 255);
      }
    }
    lawnMask = new THREE.DataTexture(data, W, H, THREE.RedFormat, THREE.UnsignedByteType);
    lawnMask.magFilter = lawnMask.minFilter = THREE.LinearFilter;
    lawnMask.needsUpdate = true;
    maskRect.set(x0, z0, W * RES, H * RES);
    lawnMat.transparent = true;
    lawnMat.depthWrite = false;
    lawnMat.userData.noWet = true;
  }
  // canopy map over the parks (2 m texels): crown colour (rgb) and cover (a). Fallen leaves gather
  // under the trees in the colour of the crown above them, and the turf darkens and cools in the
  // shade of the crowns (no flat putting green under a grove)
  const canopyRect = new THREE.Vector4(0, 0, 1, 1);
  let canopyTex = null;
  {
    let x0 = 1e9, z0 = 1e9, x1 = -1e9, z1 = -1e9;
    for (const park of PARKS) {
      if (park.kind === 'plaza') continue;
      const bb = polyBounds(park.poly);
      x0 = Math.min(x0, bb.minX); z0 = Math.min(z0, bb.minZ); x1 = Math.max(x1, bb.maxX); z1 = Math.max(z1, bb.maxZ);
    }
    if (x1 > x0) {
      const RES = 2;
      const W = Math.ceil((x1 - x0) / RES), H = Math.ceil((z1 - z0) / RES);
      const acc = new Float32Array(W * H * 4);
      for (const t of trees) {
        if (t.species === 'pine' || !t.color || t.x < x0 - 12 || t.x > x1 + 12 || t.z < z0 - 12 || t.z > z1 + 12) continue;
        const R = (t.crownR || 4) * 1.25, r2 = R * R * 0.55;
        const i0 = Math.max(0, Math.floor((t.x - R - x0) / RES)), i1 = Math.min(W - 1, Math.floor((t.x + R - x0) / RES));
        const j0 = Math.max(0, Math.floor((t.z - R - z0) / RES)), j1 = Math.min(H - 1, Math.floor((t.z + R - z0) / RES));
        for (let j = j0; j <= j1; j++) {
          for (let i = i0; i <= i1; i++) {
            const dx = x0 + (i + 0.5) * RES - t.x, dz = z0 + (j + 0.5) * RES - t.z;
            const w = Math.exp(-(dx * dx + dz * dz) / r2);
            if (w < 0.02) continue;
            const o = (j * W + i) * 4;
            acc[o] += t.color.r * w; acc[o + 1] += t.color.g * w; acc[o + 2] += t.color.b * w; acc[o + 3] += w;
          }
        }
      }
      const data = new Uint8Array(W * H * 4);
      for (let k = 0; k < W * H; k++) {
        const w = acc[k * 4 + 3];
        if (w <= 0) { data[k * 4] = 120; data[k * 4 + 1] = 60; data[k * 4 + 2] = 20; continue; }
        // (sqrt-encoded linear colour: more precision in the darks)
        for (let c = 0; c < 3; c++) data[k * 4 + c] = Math.round(Math.sqrt(Math.min(1, acc[k * 4 + c] / w)) * 255);
        data[k * 4 + 3] = Math.round(Math.min(1, w) * 255);
      }
      canopyTex = new THREE.DataTexture(data, W, H, THREE.RGBAFormat, THREE.UnsignedByteType);
      canopyTex.magFilter = canopyTex.minFilter = THREE.LinearFilter;
      canopyTex.needsUpdate = true;
      canopyRect.set(x0, z0, W * RES, H * RES);
    }
  }
  lawnMat.onBeforeCompile = (shader) => {
    shader.uniforms.tLawnNoise = { value: getNoiseTexture() };
    shader.uniforms.tCanopy = { value: canopyTex };
    shader.uniforms.uCanopyRect = { value: canopyRect };
    if (canopyTex) shader.defines = { ...(shader.defines || {}), LAWN_CANOPY: 1 };
    shader.uniforms.tLawnMask = { value: lawnMask };
    shader.uniforms.uMaskRect = { value: maskRect };
    if (lawnMask) shader.defines = { ...(shader.defines || {}), LAWN_MASK: 1 };
    shader.uniforms.uPaths = { value: pathU };
    shader.vertexShader = shader.vertexShader
      .replace('void main() {', 'varying vec3 vLawnW;\nvoid main() {')
      .replace('#include <begin_vertex>', '#include <begin_vertex>\n\tvLawnW = (modelMatrix * vec4(transformed, 1.0)).xyz;');
    shader.fragmentShader = shader.fragmentShader
      .replace('void main() {', `uniform sampler2D tLawnNoise;
uniform sampler2D tLawnMask;
uniform vec4 uMaskRect;
uniform vec4 uPaths[8];
uniform sampler2D tCanopy;
uniform vec4 uCanopyRect;
varying vec3 vLawnW;
float lawnSeg(vec2 p, vec2 a, vec2 b) {
	vec2 pa = p - a, ba = b - a;
	float h = clamp(dot(pa, ba) / max(dot(ba, ba), 1e-3), 0.0, 1.0);
	return length(pa - ba * h);
}
void main() {`)
      .replace('#include <color_fragment>', `#include <color_fragment>
	vec2 lw = vLawnW.xz;
	float ln1 = texture2D(tLawnNoise, lw * 0.006).g;
	float ln2 = texture2D(tLawnNoise, lw * 0.031 + 0.4).r;
	float ln3 = texture2D(tLawnNoise, lw * 0.23).a;
	vec3 lawn = mix(vec3(0.1, 0.225, 0.048), vec3(0.2, 0.235, 0.075), smoothstep(0.45, 0.72, ln1) * 0.75);
	lawn = mix(lawn, vec3(0.045, 0.115, 0.03), smoothstep(0.55, 0.8, ln2) * 0.5);
	lawn *= 0.86 + 0.28 * ln3;
	// big, soft drifts of lighter and darker turf (wear, drainage, shade): the far field never reads
	// as one flat green plane
	float ln0 = texture2D(tLawnNoise, lw * 0.0017 + 0.27).r;
	lawn *= 0.8 + 0.4 * smoothstep(0.25, 0.75, ln0);
	// mid-scale turf variation: worn, drier and lusher patches between the trees
	lawn *= 0.9 + 0.2 * smoothstep(0.3, 0.7, texture2D(tLawnNoise, mat2(0.8, 0.6, -0.6, 0.8) * lw * 0.011 + 0.63).g);
	// faint mowing stripes, gone with distance (they read as hard bands across a far lawn)
	float lawnD = length(cameraPosition - vLawnW);
	float stripe = smoothstep(0.42, 0.58, abs(fract(dot(lw, vec2(0.83, 0.56)) / 10.0) * 2.0 - 1.0));
	lawn *= mix(1.0, mix(0.96, 1.04, stripe), 1.0 - smoothstep(25.0, 90.0, lawnD));
	// grazing sheen: seen low across a lawn, the blade sides and tips lift and cool the colour
	float lawnG = 1.0 - abs(normalize(cameraPosition - vLawnW).y);
	lawn = mix(lawn, lawn * vec3(1.2, 1.22, 1.15) + vec3(0.012, 0.016, 0.01), lawnG * lawnG * lawnG * 0.6);
	// fallen leaves: gathered under the crowns, in the crown's own colour (red under the red maples,
	// gold under the elms), browning with age
	#ifdef LAWN_CANOPY
	vec4 cano = texture2D(tCanopy, (lw - uCanopyRect.xy) / uCanopyRect.zw);
	cano.rgb *= cano.rgb;
	#else
	vec4 cano = vec4(0.4, 0.15, 0.03, 0.0);
	#endif
	// October: leaf-sized flecks (clumps of 10-25 cm), thick under the crowns, and over the open lawn a
	// thinner scatter that gathers in wind drifts. Where a pixel spans more than a few centimetres
	// the flecks would average away under their threshold (the litter vanished past ten metres and
	// the lawn read as one flat green), so there they fade into their mean cover instead
	float leafN = texture2D(tLawnNoise, lw * 0.6 + 0.13).b * (0.6 + ln1 * 0.8) * (0.55 + 0.9 * texture2D(tLawnNoise, mat2(0.6, -0.8, 0.8, 0.6) * lw * 0.137 + 0.41).r);
	float lfp = max(fwidth(lw.x), fwidth(lw.y));
	float ldrift = smoothstep(0.4, 0.75, texture2D(tLawnNoise, lw * 0.019 + 0.57).g);
	float lthr = 0.68 - 0.1 * ldrift - 0.18 * cano.a;
	float law = 2.5 * lfp;
	float lfine = smoothstep(lthr - law, lthr + 0.1 + law, leafN);
	// (the share of the flecks' noise above the threshold, fitted to the noise texture)
	float lo = 0.7 - lthr;
	float lmean = 0.139 + 0.9 * lo + 3.0 * lo * lo;
	float lleaf = mix(lfine, lmean, smoothstep(0.08, 0.3, lfp)) * (0.62 + 0.38 * cano.a);
	float lage = texture2D(tLawnNoise, lw * 0.53 + 0.71).g;
	// out in the open the litter is the mixed colour of the park (rust, orange, oak brown, gold). Dry
	// leaves are lighter than the turf they lie on: at the turf's own lightness they read as dirt
	vec3 openC = mix(vec3(0.42, 0.13, 0.03), vec3(0.55, 0.33, 0.06), texture2D(tLawnNoise, lw * 0.41 + 0.37).r);
	vec3 leafC = mix(mix(openC, cano.rgb * 0.78, smoothstep(0.05, 0.4, cano.a)), vec3(0.26, 0.15, 0.06), 0.1 + 0.4 * lage) * (0.8 + 0.4 * ln3);
	lleaf *= 0.78;
	lawn = mix(lawn, leafC, lleaf);
	// under the crowns the turf is shaded from the open sky: darker and cooler
	lawn *= mix(vec3(1.0), vec3(0.8, 0.84, 0.9), cano.a * 0.85);
	// gravel paths
	// (with layout's surface mask the real paths are already cut out of the tint: no phantom paths)
	float lpath = 0.0;
	#ifndef LAWN_MASK
	float pd = 1e5;
	for (int i = 0; i < 8; i++) pd = min(pd, lawnSeg(lw, uPaths[i].xy, uPaths[i].zw));
	lpath = 1.0 - smoothstep(1.15, 1.7, pd + (ln3 - 0.5) * 0.5);
	#endif
	lawn = mix(lawn, vec3(0.3, 0.26, 0.2) * (0.85 + 0.3 * ln3), lpath);
	diffuseColor.rgb *= lawn;
	#ifdef LAWN_MASK
	// translucent tint over layout's grass texture: its detail shows through, the colour reads lush
	// coverage varies at a scale far above the texture repeat, so the tiling of the base turf breaks up
	float lcov = mix(0.62, 0.92, smoothstep(0.3, 0.75, ln1 * 0.6 + ln2 * 0.4));
	// (fallen leaves lie on top of the grass: they are not thinned by the translucent tint)
	diffuseColor.a = texture2D(tLawnMask, (lw - uMaskRect.xy) / uMaskRect.zw).r * mix(lcov * mix(1.05, 0.9, ln3), 1.0, lleaf) * (1.0 - lpath);
	#endif`)
      .replace('#include <roughnessmap_fragment>', '#include <roughnessmap_fragment>\n\troughnessFactor = mix(0.97, 0.85, lpath) - stripe * 0.04;');
  };
  lawnMat.customProgramCacheKey = () => (lawnMask ? 'wfb-lawn-mask' : 'wfb-lawn');
  const lawnMesh = new THREE.Mesh(lawnGeo, lawnMat);
  lawnMesh.receiveShadow = true;
  lawnMesh.name = 'park-lawns';
  lawnMesh.renderOrder = 1;
  scene.add(lawnMesh);

  // ------------------------------------------------------------------ ground cover (near camera)
  const groundTex = makeGroundAtlas();
  const coverMat = new THREE.MeshStandardMaterial({ map: groundTex, alphaTest: 0.5, side: THREE.DoubleSide, vertexColors: false, roughness: 0.9 });
  patchWind(coverMat, uniforms, false, (shader) => {
    shader.fragmentShader = shader.fragmentShader.replace(
      '#include <normal_fragment_begin>',
      THREE.ShaderChunk.normal_fragment_begin.replace('normal *= faceDirection;', ''),
    );
  });
  // fallen leaf quad (flat), grass tuft (3 crossed quads), mum clump (dome of cards)
  // fallen leaf: folded along the midrib with curled tips (not a flat decal)
  const leafQuad = new THREE.PlaneGeometry(0.15, 0.15, 2, 2).rotateX(-Math.PI / 2);
  {
    const lp = leafQuad.attributes.position;
    for (let i = 0; i < lp.count; i++) {
      const x = lp.getX(i), z = lp.getZ(i);
      lp.setY(i, (0.075 - Math.abs(x)) * 0.16 + Math.abs(z) * Math.abs(z) * 2.2);
    }
    leafQuad.computeVertexNormals();
  }
  setUvRect(leafQuad, 0, 0, 0.25, 1);
  const tuft = makeBladeClump(new RNG('grass-blades'));
  const mum = makeMum();
  const coverCap = Math.round(14000 * (s.propDensity ?? 1));
  const leafCap = Math.round(24000 * (s.propDensity ?? 1));
  const grassIM = new THREE.InstancedMesh(tuft, makeGrassMaterial(uniforms), coverCap);
  const litterIM = new THREE.InstancedMesh(leafQuad, coverMat.clone(), leafCap);
  for (const im of [grassIM, litterIM]) {
    im.count = 0;
    im.frustumCulled = false;
    im.receiveShadow = true;
    im.castShadow = false;
    scene.add(im);
  }
  grassIM.name = 'grass-blades';
  litterIM.name = 'leaf-litter';
  const coverParks = PARKS.filter((p) => p.kind !== 'plaza');
  const groundClass = ctx.world?.groundClassAt;
  const surfaceAt = ctx.world?.surfaceAt;
  const treeGrid = new Map();
  const TG = 24;
  for (const t of trees) {
    const k = Math.floor(t.x / TG) * 100003 + Math.floor(t.z / TG);
    if (!treeGrid.has(k)) treeGrid.set(k, []);
    treeGrid.get(k).push(t);
  }
  const lastCover = new THREE.Vector3(1e9, 0, 0);
  const R_GRASS = 25, R_LEAF = 48;
  const EDGE_TAPS = [[0.9, 0], [-0.9, 0], [0, 0.9], [0, -0.9]];
const LITTER = ['#c8641e', '#c08a2a', '#d9a52a', '#7a4a26', '#a8763a', '#b05a22', '#8a5a2a', '#c9902e', '#9a6630', '#9c3b1a'].map((h) => new THREE.Color(h));
  const isStreetTree = new Set(trees.filter((t) => t.street));

  function nearTrunk(x, z) {
    const list = treeGrid.get(Math.floor(x / TG) * 100003 + Math.floor(z / TG));
    if (list) for (const t of list) if ((t.x - x) * (t.x - x) + (t.z - z) * (t.z - z) < 2.6) return true;
    return false;
  }
  function rebuildCover(focus) {
    lastCover.copy(focus);
    const solidAt = ctx.props?.solidAt?.bind(ctx.props);
    let gi = 0, li = 0;
    const CELL = 3;
    const cx0 = Math.floor((focus.x - R_GRASS) / CELL), cx1 = Math.floor((focus.x + R_GRASS) / CELL);
    const cz0 = Math.floor((focus.z - R_GRASS) / CELL), cz1 = Math.floor((focus.z + R_GRASS) / CELL);
    for (let cx = cx0; cx <= cx1; cx++) {
      for (let cz = cz0; cz <= cz1; cz++) {
        const mx = (cx + 0.5) * CELL, mz = (cz + 0.5) * CELL;
        const dc = Math.hypot(mx - focus.x, mz - focus.z);
        if (dc > R_GRASS) continue;
        if (surfaceAt) {
          if (surfaceAt(mx, mz) !== 'grass' && surfaceAt(mx + 1.2, mz + 1.2) !== 'grass') continue;
        } else if (!coverParks.some((p) => pointInPoly(mx, mz, p.poly))) continue;
        // dense right around the player, thinning out quickly (the lawn tint carries the distance)
        // (mown park turf: the lawn shader carries the open field, blade clumps stay short and
        // sparse there; taller, unmown fringes only along paths, paving and around tree trunks)
        const n = dc < 7 ? 52 : dc < 12 ? 26 : dc < 18 ? 12 : 5;
        for (let i = 0; i < n && gi < coverCap; i++) {
          const x = (cx + hash2(cx * 31 + i, cz, 11)) * CELL, z = (cz + hash2(cx, cz * 31 + i, 12)) * CELL;
          if (surfaceAt ? surfaceAt(x, z) !== 'grass' : inWater(x, z) || roads.clearance(x, z) < 0.3 || PATHS.some((p) => distToSegment(x, z, p[0], p[1]) < p[2] * 0.5 + 0.2)) continue;
          // no blades inside solid prop footprints (subway headhouse + apron and stair, statue plinths)
          if (solidAt?.(x, z)) continue;
          const fadeOut = THREE.MathUtils.smoothstep(R_GRASS - Math.hypot(x - focus.x, z - focus.z), 0, 6);
          // thin out toward paths and paving: the turf edge frays instead of stopping on a line
          let edge = 1;
          if (surfaceAt) for (const [ox, oz] of EDGE_TAPS) if (surfaceAt(x + ox, z + oz) !== 'grass') edge -= 0.3;
          if (edge < 1 && hash2(cx + 5 * i, cz - 2 * i, 22) > edge + 0.15) continue;
          const fringe = edge < 1 || nearTrunk(x, z);
          // (right at the feet the mown turf keeps most of its blades: a pile, not a flat carpet)
          if (!fringe && hash2(cx * 13 + i, cz * 7 - i, 23) > (dc < 7 ? 0.85 : 0.55)) continue;
          const mownH = fringe ? 1 : (dc < 7 ? 0.34 : 0.3) + hash2(cx - 7 * i, cz + 3 * i, 24) * 0.14;
          const sc = (0.75 + hash2(cx + i, cz - i, 13) * 0.6) * (dc < 10 ? 1 : 1.12) * (0.35 + 0.65 * fadeOut) * (0.55 + 0.45 * Math.max(edge, 0));
          // no two clumps alike: random heading, tilt, mirroring and footprint stretch
          _e.set((hash2(i, cz, 17) - 0.5) * 0.4, hash2(cx - i, cz + i, 14) * TAU, (hash2(cx, i, 18) - 0.5) * 0.4, 'YXZ');
          _q.setFromEuler(_e);
          const mir = hash2(cx + 3 * i, cz, 19) < 0.5 ? -1 : 1, st = 0.7 + hash2(cz, cx + i, 20) * 0.7;
          // farther clumps get broader, softer blades (thin sub-pixel blades alias into spikes)
          const wb = 1 + THREE.MathUtils.smoothstep(dc, 8, 22) * 0.8;
          _m.compose(_v1.set(x, groundY(x, z) + 0.01, z), _q, _v2.set(sc * st * mir * wb, sc * (0.55 + hash2(i, cx, 15) * 0.6) * mownH, (sc / st) * wb));
          grassIM.setMatrixAt(gi, _m);
          // patchy turf: drier straw clumps in sunny patches, lush deep green in others
          const dry = hash2(cx * 7 + i, cz * 3, 16), patch = hash2(Math.floor(x / 5), Math.floor(z / 5), 21);
          const d2 = dry * (0.25 + patch * 0.45);
          grassIM.setColorAt(gi, col.setRGB(0.5 + d2 * 0.42, 0.6 + d2 * 0.14 + (1 - patch) * 0.06, 0.4 + d2 * 0.06));
          gi++;
        }
      }
    }
    // leaf litter around nearby trees
    const tx0 = Math.floor((focus.x - R_LEAF) / TG), tx1 = Math.floor((focus.x + R_LEAF) / TG);
    const tz0 = Math.floor((focus.z - R_LEAF) / TG), tz1 = Math.floor((focus.z + R_LEAF) / TG);
    // nearest trees first so the instance budget is spent where the camera is
    const near = [];
    for (let a = tx0; a <= tx1; a++) {
      for (let b = tz0; b <= tz1; b++) {
        const list = treeGrid.get(a * 100003 + b);
        if (!list) continue;
        for (const t of list) {
          if (t.species === 'pine') continue;
          const d = Math.hypot(t.x - focus.x, t.z - focus.z);
          if (d <= R_LEAF) near.push([d, t]);
        }
      }
    }
    near.sort((p, q) => p[0] - q[0]);
    {
      {
        for (const [, t] of near) {
          const street = isStreetTree.has(t);
          const radius = street ? 2.6 : t.crownR * 1.2;
          const y = (t.baseY ?? groundY(t.x, t.z)) + 0.02;
          // leaves gather in drifts: a few cluster centres per tree, most leaves near them
          const nClusters = street ? 4 : 7;
          const perCluster = street ? 30 : 34;
          for (let c = 0; c < nClusters && li < leafCap; c++) {
            const hc1 = hash2(t.seed, c, 41), hc2 = hash2(t.seed, c, 42);
            let ccx = t.x + Math.cos(hc2 * TAU) * radius * Math.sqrt(hc1);
            let ccz = t.z + Math.sin(hc2 * TAU) * radius * Math.sqrt(hc1);
            let cy = y;
            let spread = 0.8 + hash2(t.seed, c, 43) * 1.4;
            let gut = null;
            if (street && c < 2) {
              // gutter drift: slide the cluster onto the road edge along the curb
              let best = null;
              for (let k = 0; k < 10; k++) {
                const a = hash2(t.seed + k, c, 44) * TAU, rr = 1.5 + hash2(t.seed, k + c, 45) * 3.5;
                const gx = t.x + Math.cos(a) * rr, gz = t.z + Math.sin(a) * rr;
                const cd = roads.curb(gx, gz);
                if (cd < -0.05 && cd > -0.7) { best = [gx, gz]; break; }
              }
              if (best) {
                ccx = best[0]; ccz = best[1]; cy = groundY(best[0], best[1]) + 0.02; spread = 0.45;
                // curb normal from the distance field: the drift runs along the curb line, packed against it
                const e = 0.25, cd0 = roads.curb(ccx, ccz);
                const nx = roads.curb(ccx + e, ccz) - roads.curb(ccx - e, ccz), nz = roads.curb(ccx, ccz + e) - roads.curb(ccx, ccz - e);
                const nl = Math.hypot(nx, nz);
                if (nl > 1e-4 && nl < 2) gut = { nx: nx / nl, nz: nz / nl, cd0 };
              }
            }
            for (let i = 0; i < perCluster && li < leafCap; i++) {
              const k = c * 64 + i;
              const h1 = hash2(t.seed, k, 21), h2 = hash2(t.seed, k, 22);
              const rr = spread * Math.sqrt(-2 * Math.log(Math.max(h1, 1e-3))) * 0.6;
              let x = ccx + Math.cos(h2 * TAU) * rr, z = ccz + Math.sin(h2 * TAU) * rr;
              if (gut) {
                // along the curb (tangent) up to ~2 m, across it only a hand's width from the kerb face
                const u = (h2 - 0.5) * 4.0 * (0.4 + h1 * 0.6), v = -0.05 - Math.pow(hash2(t.seed, k, 31), 2) * 0.35 - gut.cd0;
                x = ccx - gut.nz * u + gut.nx * v;
                z = ccz + gut.nx * u + gut.nz * v;
              }
              // park trees drop leaves on lawns and footpaths alike (only carriageways and water stay clear)
              if (!street && (inWater(x, z) || (groundClass ? groundClass(x, z) === 'road' || groundClass(x, z) === 'water' : roads.clearance(x, z) < 0.2))) continue;
              if (street && Math.abs(groundY(x, z) + 0.02 - cy) > 0.05) continue; // stay on the same surface
              if (solidAt?.(x, z)) continue;
              const sc = 0.6 + hash2(t.seed, k, 23) * 0.9;
              // lying flat (only a slight tilt), any heading
              _q.setFromEuler(_e.set((hash2(t.seed, k, 24) - 0.5) * 0.12, hash2(t.seed, k, 25) * TAU, (hash2(t.seed, k, 26) - 0.5) * 0.12));
              // (park and mall leaves sit on the ground under each leaf, not at the trunk's base height:
              // across a raised bed, path or slope they no longer float above the gravel)
              const ly = street || gut ? cy : groundY(x, z) + 0.02;
              _m.compose(_v1.set(x, ly + hash2(t.seed, k, 27) * 0.006, z), _q, _v2.set(sc, sc, sc));
              litterIM.setMatrixAt(li, _m);
              // October litter: orange, rust, yellow, brown (never green), nudged toward a warm parent crown
              const v = 0.55 + hash2(t.seed, k, 28) * 0.45;
              col.copy(LITTER[Math.floor(hash2(t.seed, k, 30) * LITTER.length)]);
              // (only a hint of a red crown: red splats read as a decal bug)
              if (t.color.r > t.color.g) col.lerp(t.color, 0.12);
              col.multiplyScalar(v * 0.72); // leaf albedo in line with the turf (no glowing stickers)
              const age = hash2(t.seed, k, 29);
              col.lerp(C('#5e4128'), age < 0.4 ? 0.55 : age * 0.2); // older, browned leaves
              litterIM.setColorAt(li, col);
              li++;
            }
          }
        }
      }
    }
    grassIM.count = gi;
    litterIM.count = li;
    for (const im of [grassIM, litterIM]) {
      im.instanceMatrix.needsUpdate = true;
      if (im.instanceColor) im.instanceColor.needsUpdate = true;
    }
  }

  // ------------------------------------------------------------------ Public Garden hedges + beds
  const garden = PARKS.find((p) => p.id === 'publicgarden');
  const extras = [baseAO, crownAO, lawnMesh, barkShadow, leafShadow];
  if (garden) {
    // hedges tile the last quarter of the ground atlas via a dedicated cropped texture
    const hedgeMat = new THREE.MeshStandardMaterial({ map: cropTexture(groundTex.image, 384, 0, 128, 128), roughness: 0.95 });
    // world-space leaf mapping: the 6 m hedge blocks no longer stretch one texture tile along their
    // length, and the foliage breaks up in light and dark clumps
    hedgeMat.onBeforeCompile = (sh) => {
      sh.vertexShader = sh.vertexShader.replace(
        '#include <begin_vertex>',
        `#include <begin_vertex>
	#ifdef USE_INSTANCING
	vec4 hedgeW = modelMatrix * instanceMatrix * vec4(transformed, 1.0);
	#else
	vec4 hedgeW = modelMatrix * vec4(transformed, 1.0);
	#endif
	vMapUv = vec2(hedgeW.x + hedgeW.z, hedgeW.y * 1.25) * 1.1;
	vHedgeC = 0.8 + 0.4 * fract(sin(dot(floor(hedgeW.xz * 1.7 + hedgeW.y * 2.3), vec2(12.9898, 78.233))) * 43758.5453);`,
      ).replace('void main() {', 'varying float vHedgeC;\nvoid main() {');
      sh.fragmentShader = sh.fragmentShader
        .replace('void main() {', 'varying float vHedgeC;\nvoid main() {')
        .replace('#include <map_fragment>', '#include <map_fragment>\n\tdiffuseColor.rgb *= vHedgeC;');
    };
    hedgeMat.customProgramCacheKey = () => 'wfb-hedge';
    const hedgeGeo = roundedHedge();
    const hedges = [];
    // low hedges lining the central east-west walk and the north-south walk
    for (let x = -385; x <= -175; x += 7) {
      if (Math.abs(x + 280) < 6 || Math.abs(x + 230) < 30) continue;
      for (const side of [-1, 1]) hedges.push([x, -12 + side * 3.2, 0, 6]);
    }
    for (let z = -150; z <= 125; z += 7) {
      if (Math.abs(z + 12) < 6 || inWater(-280, z, 3)) continue;
      for (const side of [-1, 1]) hedges.push([-280 + side * 3.2, z, Math.PI / 2, 6]);
    }
    const hedgeIM = new THREE.InstancedMesh(hedgeGeo, hedgeMat, hedges.length);
    hedges.forEach(([x, z, rot, len], i) => {
      _q.setFromAxisAngle(UP, rot);
      _m.compose(_v1.set(x, 0, z), _q, _v2.set(len, 1, 1));
      hedgeIM.setMatrixAt(i, _m);
    });
    hedgeIM.castShadow = hedgeIM.receiveShadow = true;
    hedgeIM.name = 'hedges';
    scene.add(hedgeIM);
    extras.push(hedgeIM);

    // flower beds: oval soil beds filled with chrysanthemum clumps
    const beds = [
      { x: -372, z: -12, rx: 9, rz: 4 }, { x: -330, z: -22, rx: 7, rz: 3 }, { x: -330, z: -2, rx: 7, rz: 3 },
      { x: -200, z: -22, rx: 7, rz: 3 }, { x: -200, z: -2, rx: 7, rz: 3 }, { x: -280, z: 100, rx: 4, rz: 8 },
      { x: -280, z: -120, rx: 4, rz: 8 }, { x: -380, z: -95, rx: 6, rz: 6 }, { x: -380, z: 75, rx: 6, rz: 6 },
    ];
    const soilMat = new THREE.MeshStandardMaterial({ color: 0x3b2a1f, roughness: 1 });
    const soilGeo = new THREE.CylinderGeometry(1, 1.05, 0.16, 32).translate(0, 0.06, 0);
    const soilIM = new THREE.InstancedMesh(soilGeo, soilMat, beds.length);
    const mumMax = 1600;
    const mumIM = new THREE.InstancedMesh(mum, coverMat, mumMax);
    let mi = 0;
    const mumColors = ['#d9761c', '#e7b52a', '#8e1f2c', '#c23a2a', '#efe0c0', '#b0306a'];
    beds.forEach((bd, i) => {
      _m.compose(_v1.set(bd.x, 0, bd.z), _q.identity(), _v2.set(bd.rx, 1, bd.rz));
      soilIM.setMatrixAt(i, _m);
      const brng = new RNG(`bed-${i}`);
      const ringCol = mumColors[i % mumColors.length], innerCol = mumColors[(i + 2) % mumColors.length];
      const n = Math.round(bd.rx * bd.rz * 3.2);
      for (let k = 0; k < n && mi < mumMax; k++) {
        const a = brng.float(0, TAU), r = Math.sqrt(brng.next()) * 0.92;
        const x = bd.x + Math.cos(a) * r * bd.rx, z = bd.z + Math.sin(a) * r * bd.rz;
        const sc = brng.float(0.8, 1.15);
        _q.setFromAxisAngle(UP, brng.float(0, TAU));
        _m.compose(_v1.set(x, 0.12, z), _q, _v2.set(sc, sc, sc));
        mumIM.setMatrixAt(mi, _m);
        mumIM.setColorAt(mi, col.set(r > 0.6 ? ringCol : innerCol).multiplyScalar(brng.float(0.85, 1.1)));
        mi++;
      }
    });
    mumIM.count = mi;
    for (const im of [soilIM, mumIM]) {
      im.receiveShadow = true;
      im.castShadow = im === mumIM;
      scene.add(im);
      extras.push(im);
    }
    soilIM.name = 'flower-beds';
    mumIM.name = 'mums';
  }

  // ------------------------------------------------------------------ LOD update
  const lastLod = new THREE.Vector3(1e9, 0, 0);
  function updateLod() {
    const cp = camera.position;
    lastLod.copy(cp);
    const s2 = ctx.quality.settings;
    const tier = s2.name;
    const near = tier === 'low' ? 32 : tier === 'medium' ? 45 : tier === 'ultra' ? 85 : 58;
    const mid = tier === 'low' ? 90 : tier === 'medium' ? 130 : tier === 'ultra' ? 240 : 170;
    const far = s2.drawDistance;
    // [perf] squared distances pick the band (no Math.hypot per tree: it allocates and is slow);
    // within a hair of a band edge, where rounding could differ, the original Math.hypot decides
    const n2 = near * near, m2 = mid * mid, f2 = far * far;
    for (const t of trees) {
      const dx = t.x - cp.x, dz = t.z - cp.z, q = dx * dx + dz * dz;
      let lod;
      if (Math.abs(q - n2) <= n2 * 1e-9 || Math.abs(q - m2) <= m2 * 1e-9 || Math.abs(q - f2) <= f2 * 1e-9) {
        const d = Math.hypot(dx, dz);
        lod = d < near ? 0 : d < mid ? 1 : d < far ? 2 : 3;
      } else lod = q < n2 ? 0 : q < m2 ? 1 : q < f2 ? 2 : 3;
      if (lod === t.lod) continue;
      if (lod === 3) {
        barkMesh.setVisibleAt(t.bi, false);
        leafMesh.setVisibleAt(t.li, false);
        barkShadow.setVisibleAt(t.sbi, false);
        leafShadow.setVisibleAt(t.sli, false);
      } else {
        const ids = gid[t.species][t.variant];
        if (t.lod === 3) {
          barkMesh.setVisibleAt(t.bi, true);
          leafMesh.setVisibleAt(t.li, true);
          barkShadow.setVisibleAt(t.sbi, true);
          leafShadow.setVisibleAt(t.sli, true);
        }
        barkMesh.setGeometryIdAt(t.bi, ids.trunk[Math.min(lod, 1)]);
        leafMesh.setGeometryIdAt(t.li, ids.crown[lod]);
        const sids = sgid[t.species][t.variant];
        leafShadow.setGeometryIdAt(t.sli, lod === 0 ? sids.crownNear : sids.crown);
      }
      t.lod = lod;
    }
  }

  const api = {
    name: 'vegetation',
    treeCount: trees.length,
    trees,
    barkMesh,
    leafMesh,
    uniforms,
    setWind(v) {
      uniforms.wind.value = v;
    },
    isTree(x, z, r = 1) {
      const k = Math.floor(x / TG) * 100003 + Math.floor(z / TG);
      return (treeGrid.get(k) || []).some((t) => Math.hypot(t.x - x, t.z - z) < r);
    },
    update() {
      uniforms.time.value = ctx.engine.time;
      const sky = ctx.sky;
      if (sky?.sun) {
        LEAF_SUN.dir.value.copy(sky.sun.position).normalize();
        LEAF_SUN.col.value.copy(sky.sun.color).multiplyScalar(sky.sun.intensity * (1 - (sky.weather?.overcast ?? 0)));
      }
      const cp = camera.position;
      // occluder fade toward the followed player or vehicle (third-person boom only)
      const fo = ctx.focus;
      const boom = fo && fo !== cp ? Math.hypot(fo.x - cp.x, fo.z - cp.z) : 0;
      VEG_FADE.cam.value.set(cp.x, cp.y, cp.z, boom > 0.8 && boom < 12 ? 1 : 0);
      if (VEG_FADE.cam.value.w) VEG_FADE.tgt.value.set(fo.x, (fo.y ?? 0) + 0.6, fo.z);
      if (cp.distanceToSquared(lastLod) > 64) updateLod();
      updateFade(cp, fo, VEG_FADE.cam.value.w > 0.5);
      const f = ctx.focus || cp;
      if (Math.hypot(f.x - lastCover.x, f.z - lastCover.z) > 12) rebuildCover(f);
    },
    dispose() {
      for (const o of [barkMesh, leafMesh, grassIM, litterIM, ...extras]) {
        scene.remove(o);
        o.dispose?.();
      }
      leafTex.dispose();
      groundTex.dispose();
    },
  };
  updateLod();
  return api;
}

// ----------------------------------------------------------------------------- small helpers
function setUvRect(geo, u0, v0, u1, v1) {
  const uv = geo.attributes.uv;
  for (let i = 0; i < uv.count; i++) uv.setXY(i, u0 + uv.getX(i) * (u1 - u0), v0 + uv.getY(i) * (v1 - v0));
}

/** A clump of curved, tapered grass blades (real geometry: no alpha cards, no shimmer). */
function makeBladeClump(rng) {
  const pos = [], nor = [], shade = [], idx = [];
  const blades = 11;
  for (let b = 0; b < blades; b++) {
    const a = rng.float(0, TAU), r = Math.sqrt(rng.next()) * 0.2;
    const bx = Math.cos(a) * r, bz = Math.sin(a) * r;
    const h = rng.float(0.08, 0.24), w = rng.float(0.013, 0.022);
    const face = rng.float(0, TAU);
    const fx = Math.cos(face), fz = Math.sin(face);
    const lean = rng.float(0.05, 0.4), la = a + rng.float(-0.6, 0.6);
    const lx = Math.cos(la) * lean * h, lz = Math.sin(la) * lean * h;
    const base = pos.length / 3;
    const rows = [[0, 1], [0.55, 0.7], [1, 0]];
    for (const [t, wk] of rows) {
      const cx = bx + lx * t * t, cz = bz + lz * t * t, cy = h * t;
      const ww = w * wk;
      if (wk > 0) {
        pos.push(cx - fx * ww, cy, cz - fz * ww, cx + fx * ww, cy, cz + fz * ww);
        nor.push(0, 1, 0, 0, 1, 0);
        shade.push(0.5 + t * 0.5, 0.5 + t * 0.5);
      } else {
        pos.push(cx, cy, cz);
        nor.push(0, 1, 0);
        shade.push(1.05);
      }
    }
    idx.push(base, base + 1, base + 2, base + 1, base + 3, base + 2, base + 2, base + 3, base + 4);
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('normal', new THREE.Float32BufferAttribute(nor, 3));
  g.setAttribute('bladeT', new THREE.Float32BufferAttribute(shade, 1));
  g.setIndex(idx);
  return g;
}

/** Grass blades: green/dry tint from instance colour, darker roots, rolling wind gusts. */
function makeGrassMaterial(uniforms) {
  const m = new THREE.MeshStandardMaterial({ color: 0x7fa04a, roughness: 0.85, metalness: 0, side: THREE.DoubleSide });
  m.onBeforeCompile = (shader) => {
    shader.uniforms.uWfbTime = uniforms.time;
    shader.uniforms.uWfbWind = uniforms.wind;
    shader.vertexShader = shader.vertexShader
      .replace('void main() {', 'uniform float uWfbTime;\nuniform float uWfbWind;\nattribute float bladeT;\nvarying float vBladeT;\nvoid main() {\n\tvBladeT = bladeT;')
      .replace('#include <begin_vertex>', `#include <begin_vertex>
	{
		vec3 gp = instanceMatrix[3].xyz;
		float gust = sin(dot(gp.xz, vec2(0.13, 0.07)) - uWfbTime * 1.9) * 0.5 + 0.5;
		float sway = (sin(uWfbTime * 2.6 + dot(gp.xz, vec2(1.7, 2.3))) * 0.35 + gust * 0.9) * uWfbWind;
		// blades bend in rolling gusts plus a quick per-blade flutter
		float k = transformed.y * transformed.y * 3.4;
		float flut = sin(uWfbTime * 7.0 + transformed.x * 53.0 + transformed.z * 41.0 + gp.x) * 0.25 * uWfbWind;
		transformed.x += (sway + flut) * k * 0.9;
		transformed.z += (sway * 0.5 - flut) * k * 0.5;
	}`);
    shader.fragmentShader = shader.fragmentShader
      .replace('void main() {', 'varying float vBladeT;\nvoid main() {')
      .replace('#include <color_fragment>', '#include <color_fragment>\n\tdiffuseColor.rgb *= vBladeT;')
      .replace('#include <normal_fragment_begin>', THREE.ShaderChunk.normal_fragment_begin.replace('normal *= faceDirection;', ''));
  };
  m.customProgramCacheKey = () => 'wfb-grass';
  return m;
}

function makeTuft() {
  const parts = [];
  for (let k = 0; k < 3; k++) {
    const p = new THREE.PlaneGeometry(0.55, 0.32).translate(0, 0.16, 0);
    setUvRect(p, 0.25, 0, 0.5, 1);
    p.rotateY((k / 3) * Math.PI);
    // normals point up so the tuft shades like the lawn
    const n = p.attributes.normal;
    for (let i = 0; i < n.count; i++) n.setXYZ(i, 0, 1, 0);
    parts.push(p);
  }
  return mergeGeometries(parts);
}

function makeMum() {
  const parts = [];
  for (let k = 0; k < 4; k++) {
    const p = new THREE.PlaneGeometry(0.5, 0.5).rotateX(-Math.PI / 2 + (k ? 0.9 : 0)).translate(0, k ? 0.14 : 0.3, k ? 0.12 : 0);
    p.rotateY((k / 4) * TAU);
    setUvRect(p, 0.5, 0, 0.75, 1);
    const n = p.attributes.normal;
    for (let i = 0; i < n.count; i++) n.setXYZ(i, 0, 1, 0);
    parts.push(p);
  }
  return mergeGeometries(parts);
}

function roundedHedge() {
  const g = new THREE.BoxGeometry(1, 0.9, 1.1, 6, 4, 4);
  const p = g.attributes.position;
  for (let i = 0; i < p.count; i++) {
    const x = p.getX(i), y = p.getY(i), z = p.getZ(i);
    // round the top edges and add leafy lumps
    const ry = y > 0 ? 1 - Math.pow(Math.abs(z) / 0.55, 4) * 0.25 : 1;
    const lump = 1 + (hash2(Math.round(x * 20), Math.round(y * 20 + z * 20), 5) - 0.5) * 0.08;
    p.setXYZ(i, x, (y * ry + 0.45) * lump, z * lump * (y > 0.3 ? 0.9 : 1));
  }
  g.computeVertexNormals();
  return g;
}

function cropTexture(img, x, y, w, h) {
  const cv = document.createElement('canvas');
  cv.width = w;
  cv.height = h;
  cv.getContext('2d').drawImage(img, x, y, w, h, 0, 0, w, h);
  const t = new THREE.CanvasTexture(cv);
  t.colorSpace = THREE.SRGBColorSpace;
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.repeat.set(3, 0.5);
  return t;
}
