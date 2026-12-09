import * as THREE from 'three';
import { polygonize, sdfAO } from './sdf.js';
import { B, NB, PARENT } from './skeleton.js';

// Palette regions (per-instance colors) and material ids shared by geometry generation and shaders.
export const REGION = { SKIN: 0, HAIR: 1, TOP: 2, TOP2: 3, BOTTOM: 4, SHOES: 5, SOLE: 6, ACC: 7, IRIS: 8, LEG: 9, BLACK: 10, WHITE: 11, METAL: 12, SCREEN: 13 };
export const NPAL = 10; // palette entries stored per instance (regions 0..9)
export const MAT = { SKIN: 0, FACE: 1, HAIR: 2, EYE: 3, COTTON: 4, DENIM: 5, WOOL: 6, NYLON: 7, LEATHER: 8, RUBBER: 9, KNIT: 10, JACKET: 11, CANVAS: 12, PLASTIC: 13, METAL: 14, PAPER: 15, FACEFAR: 16, RIB: 17 };
// Optional sub-parts toggled per instance (bit = 1 << (opt - 1)).
export const OPT = { SCARF: 1, BEARD: 2, GLASSES: 3, BACKPACK: 4, BAG: 5, CAMERA: 6, CUP: 7, PHONE: 8, SHOPBAG: 9, BRIEFCASE: 10, POMPOM: 11, EARBUDS: 12 };

// Bones allowed to share influence with the nearest bone (prevents left/right leg bleeding etc).
const ADJ = (() => {
  const adj = [];
  for (let i = 0; i < NB; i++) {
    const s = new Set([i]);
    if (PARENT[i] >= 0) s.add(PARENT[i]);
    for (let j = 0; j < NB; j++) if (PARENT[j] === i) s.add(j);
    adj.push(s);
  }
  // torso chain: do not let the hips pull clavicles etc.
  adj[B.chest] = new Set([B.spine, B.chest, B.neck, B.clavicle_L, B.clavicle_R]);
  adj[B.hips] = new Set([B.hips, B.spine, B.thigh_L, B.thigh_R]);
  adj[B.upperarm_L].add(B.chest);
  adj[B.upperarm_R].add(B.chest);
  adj[B.clavicle_L].add(B.neck);
  adj[B.clavicle_R].add(B.neck);
  return adj;
})();

const acc = new Float32Array(NB);
/** Smooth skin weights from bone-bound distance sources. Returns [i0,i1,i2,i3,w0,w1,w2,w3]. */
export function sourceWeights(sources, x, y, z, falloff, out) {
  let best = Infinity, bb = 0;
  const n = sources.length;
  const ds = sourceWeights._ds || (sourceWeights._ds = new Float32Array(256));
  for (let i = 0; i < n; i++) {
    const d = sources[i].d(x, y, z) + (sources[i].bias || 0);
    ds[i] = d;
    if (d < best) {
      best = d;
      bb = sources[i].bone;
    }
  }
  acc.fill(0);
  const allowed = ADJ[bb];
  for (let i = 0; i < n; i++) {
    const b = sources[i].bone;
    if (!allowed.has(b)) continue;
    const w = Math.exp(-(ds[i] - best) / (sources[i].falloff || falloff));
    if (w > acc[b]) acc[b] = w; // max per bone so many sources on one bone don't dominate
  }
  return topWeights(acc, out);
}

export function topWeights(a, out) {
  const idx = [0, 0, 0, 0], w = [0, 0, 0, 0];
  for (let b = 0; b < NB; b++) {
    const v = a[b];
    if (v <= w[3]) continue;
    let k = 3;
    while (k > 0 && v > w[k - 1]) {
      w[k] = w[k - 1];
      idx[k] = idx[k - 1];
      k--;
    }
    w[k] = v;
    idx[k] = b;
  }
  // drop tiny influences
  for (let k = 0; k < 4; k++) if (w[k] < 0.03) w[k] = 0;
  const s = w[0] + w[1] + w[2] + w[3] || 1;
  for (let k = 0; k < 4; k++) {
    out[k] = idx[k];
    out[4 + k] = w[k] / s;
  }
  return out;
}

/** Explicit weights from a list of [bone, weight] pairs. */
export function pairWeights(pairs, out) {
  acc.fill(0);
  for (const [b, w] of pairs) acc[b] += w;
  return topWeights(acc, out);
}

/**
 * Build one polygonized part.
 *   layers:  [{ d(x,y,z), region, mat, shade?, paint?(x,y,z,res), weights?(x,y,z,out) }]
 *   sources: bone-bound distance sources for automatic weights
 *   bounds, h: polygonization box and cell size
 *   aoSDF:   optional SDF for occlusion (defaults to the part itself)
 */
export function buildPart({ layers, sources, bounds, h, aoSDF, opt = 0, falloff = 0.02, aoScale = 0.012, postWeights, rigid }) {
  const sdf = layers.length === 1 ? layers[0].d : (x, y, z) => {
    let m = Infinity;
    for (let i = 0; i < layers.length; i++) {
      const d = layers[i].d(x, y, z);
      if (d < m) m = d;
    }
    return m;
  };
  const mesh = polygonize(sdf, bounds, h);
  const nv = mesh.positions.length / 3;
  const skinIndex = new Uint16Array(nv * 4);
  const skinWeight = new Float32Array(nv * 4);
  const info = new Float32Array(nv * 4);
  const tmp = new Float32Array(8);
  const res = { region: 0, mat: 0, shade: 1 };
  const ao = aoSDF || sdf;
  for (let v = 0; v < nv; v++) {
    const x = mesh.positions[v * 3], y = mesh.positions[v * 3 + 1], z = mesh.positions[v * 3 + 2];
    let li = 0, m = Infinity;
    if (layers.length > 1) {
      for (let i = 0; i < layers.length; i++) {
        // the layer that defines the union surface has the smallest signed distance; a tiny
        // per-layer bias breaks ties toward outer garments (layers are listed outside-in)
        const d = layers[i].d(x, y, z) + i * 0.0004;
        if (d < m) {
          m = d;
          li = i;
        }
      }
    }
    const L = layers[li];
    res.region = L.region;
    res.mat = L.mat;
    res.shade = L.shade ?? 1;
    if (L.paint) L.paint(x, y, z, res);
    if (rigid != null) pairWeights([[rigid, 1]], tmp);
    else if (L.weights) L.weights(x, y, z, tmp);
    else sourceWeights(sources, x, y, z, falloff, tmp);
    if (postWeights) postWeights(x, y, z, tmp);
    for (let k = 0; k < 4; k++) {
      skinIndex[v * 4 + k] = tmp[k];
      skinWeight[v * 4 + k] = tmp[4 + k];
    }
    const nx = mesh.normals[v * 3], ny = mesh.normals[v * 3 + 1], nz = mesh.normals[v * 3 + 2];
    info[v * 4] = res.region;
    info[v * 4 + 1] = res.mat;
    info[v * 4 + 2] = sdfAO(ao, x, y, z, nx, ny, nz, aoScale);
    info[v * 4 + 3] = res.shade;
  }
  return { positions: mesh.positions, normals: mesh.normals, indices: mesh.indices, skinIndex, skinWeight, info, opt };
}

/** Hand-built (non-SDF) part from a THREE.BufferGeometry, rigidly bound to one bone. */
export function geometryPart(geo, { bone, region, mat, shade = 1, opt = 0, ao = 1 }) {
  const g = geo.index ? geo : geo;
  const pos = g.attributes.position.array;
  const nv = pos.length / 3;
  if (!g.attributes.normal) g.computeVertexNormals();
  const skinIndex = new Uint16Array(nv * 4);
  const skinWeight = new Float32Array(nv * 4);
  const info = new Float32Array(nv * 4);
  for (let v = 0; v < nv; v++) {
    skinIndex[v * 4] = bone;
    skinWeight[v * 4] = 1;
    info[v * 4] = region;
    info[v * 4 + 1] = mat;
    info[v * 4 + 2] = ao;
    info[v * 4 + 3] = shade;
  }
  const indices = g.index ? new Uint32Array(g.index.array) : new Uint32Array(Array.from({ length: nv }, (_, i) => i));
  return { positions: new Float32Array(pos), normals: new Float32Array(g.attributes.normal.array), indices, skinIndex, skinWeight, info, opt };
}

/** Merge part data into one BufferGeometry with skinning + human attributes. */
export function mergeParts(parts) {
  return rawGeometry(mergeRaw(parts));
}

/** Merge parts into plain typed arrays (worker-safe, transferable). */
export function mergeRaw(parts) {
  let nv = 0, ni = 0;
  for (const p of parts) {
    nv += p.positions.length / 3;
    ni += p.indices.length;
  }
  const position = new Float32Array(nv * 3), normal = new Float32Array(nv * 3);
  const skinIndex = new Uint16Array(nv * 4), skinWeight = new Float32Array(nv * 4), info = new Float32Array(nv * 4), opt = new Float32Array(nv);
  const index = new Uint32Array(ni);
  let vo = 0, io = 0;
  for (const p of parts) {
    const n = p.positions.length / 3;
    position.set(p.positions, vo * 3);
    normal.set(p.normals, vo * 3);
    skinIndex.set(p.skinIndex, vo * 4);
    skinWeight.set(p.skinWeight, vo * 4);
    info.set(p.info, vo * 4);
    opt.fill(p.opt || 0, vo, vo + n);
    for (let i = 0; i < p.indices.length; i++) index[io + i] = p.indices[i] + vo;
    vo += n;
    io += p.indices.length;
  }
  return { position, normal, skinIndex, skinWeight, info, opt, index: nv > 65535 ? index : new Uint16Array(index) };
}

/** Typed-array buffers of a raw mesh (for postMessage transfer lists). */
export function rawBuffers(raw) {
  const c = raw.cards;
  return [raw.position, raw.normal, raw.skinIndex, raw.skinWeight, raw.info, raw.opt, raw.index, ...(c ? [c.position, c.normal, c.tangent, c.cuv, c.index] : [])].map((a) => a.buffer);
}

export function rawGeometry(raw) {
  const { position, normal, skinIndex, skinWeight, info, opt, index } = raw;
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.BufferAttribute(position, 3));
  g.setAttribute('normal', new THREE.BufferAttribute(normal, 3));
  g.setAttribute('skinIndex', new THREE.BufferAttribute(skinIndex, 4));
  g.setAttribute('skinWeight', new THREE.BufferAttribute(skinWeight, 4));
  g.setAttribute('aInfo', new THREE.BufferAttribute(info, 4));
  g.setAttribute('aOpt', new THREE.BufferAttribute(opt, 1));
  g.setIndex(new THREE.BufferAttribute(index, 1));
  g.computeBoundingSphere();
  if (raw.cards) g.userData.cards = raw.cards;
  return g;
}

/** March along a ray until the surface; returns the hit distance (or max). */
export function marchTo(sdf, ox, oy, oz, dx, dy, dz, max = 1) {
  let t = 0;
  for (let i = 0; i < 96 && t < max; i++) {
    const d = sdf(ox + dx * t, oy + dy * t, oz + dz * t);
    if (d < 0.0005) return t;
    t += Math.max(d * 0.8, 0.002);
  }
  return max;
}
