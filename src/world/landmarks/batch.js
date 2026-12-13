import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';

// Draw-call batching for merged static geometry with distance tiers (the landmarks; written so the
// perf work can lift it to other systems).
//
// 1. LOD ranges. A material used in several detail tiers is ONE mesh whose index buffer runs
//    far | base | mid | near, and the tier state picks a contiguous draw range:
//      FAR  (beyond the mid distance)  far + base
//      MID  (within the mid distance)  base + mid
//      NEAR (within the near distance) base + mid + near
//    The same triangles as separate per-tier meshes in every state, with one draw instead of up to
//    three (and one bounding-sphere test). A state change only moves two numbers.
// 2. Shadow proxies. The casting triangles of every material of a tier, positions only, merged per
//    face side into one shadow-only mesh on layer 5 (drawn by the sun's cascades, never by the
//    camera; sky.js adds the far shadow map and splits big ones into cells). The same triangles with
//    the same side and the default depth material write the same shadow map as one caster per
//    material did, for a handful of draws per landmark.

export const RANGE_ORDER = ['far', 'base', 'mid', 'near'];
export const FAR = 0, MID = 1, NEAR = 2;
export const SHADOW_LAYER = 5; // the sun's cascades render layers 0 and 5 (render/sky.js)

const triCount = (g) => (g.index ? g.index.count : g.attributes.position.count) / 3;

/** Can a material's tiers share one mesh and cast through a position-only proxy? (Anything whose
 * depth pass reads more than positions keeps one mesh per tier and casts itself.) */
export function rangeable(mat) {
  if (!mat || Array.isArray(mat)) return false;
  if (mat.alphaTest > 0 || mat.alphaToCoverage || mat.alphaMap) return false;
  if (mat.displacementMap && mat.displacementScale !== 0) return false;
  if (mat.clippingPlanes && mat.clippingPlanes.length) return false;
  return true;
}

/**
 * One mesh from per-tier geometries { far, base, mid, near } (indexed, same attributes), merged in
 * RANGE_ORDER (a lone part is used as it is). Starts in the NEAR state. Null if they do not merge.
 */
export function rangedMesh(parts, material) {
  const list = [], counts = [];
  for (const t of RANGE_ORDER) {
    const g = parts[t];
    counts.push(g ? g.index.count : 0);
    if (g) list.push(g);
  }
  const geo = list.length === 1 ? list[0] : mergeGeometries(list, false);
  if (!geo) return null;
  const mesh = new THREE.Mesh(geo, material);
  mesh.userData.lmCounts = counts;
  mesh.userData.lmState = -1;
  applyRange(mesh, NEAR);
  return mesh;
}

/** Point a ranged mesh's draw range at a tier state (FAR, MID or NEAR); hidden when it is empty. */
export function applyRange(mesh, state) {
  if (mesh.userData.lmState === state) return;
  mesh.userData.lmState = state;
  const [f, b, m, n] = mesh.userData.lmCounts;
  const start = state === FAR ? 0 : f;
  const count = state === FAR ? f + b : state === MID ? b + m : b + m + n;
  mesh.geometry.setDrawRange(start, count);
  mesh.visible = count > 0;
}

/** Position-and-index copy of an indexed geometry (the shadow pass reads nothing else). */
export function positionsOnly(g) {
  const out = new THREE.BufferGeometry();
  out.setAttribute('position', g.attributes.position.clone());
  out.setIndex(g.index.clone());
  return out;
}

const proxyMats = new Map();
/** Shared stand-in material for shadow proxies: carries only what the depth pass reads (side). */
function proxyMaterial(side, shadowSide) {
  const key = `${side}|${shadowSide}`;
  let m = proxyMats.get(key);
  if (!m) {
    m = new THREE.MeshBasicMaterial({ side, colorWrite: false, depthWrite: false });
    m.shadowSide = shadowSide;
    m.name = `shadowProxy:${key}`;
    proxyMats.set(key, m);
  }
  return m;
}

/** Collects casting geometry by (side, shadowSide) and builds the shadow-only meshes. */
export class ShadowProxies {
  constructor() {
    this.groups = new Map();
  }
  add(geo, mat) {
    const key = `${mat.side}|${mat.shadowSide}`;
    let e = this.groups.get(key);
    if (!e) this.groups.set(key, (e = { side: mat.side, shadowSide: mat.shadowSide, geos: [] }));
    e.geos.push(positionsOnly(geo));
  }
  /** The proxies (castShadow, layer 5 only); the collected copies are released. */
  build(name) {
    const out = [];
    for (const { side, shadowSide, geos } of this.groups.values()) {
      const g = geos.length === 1 ? geos[0] : mergeGeometries(geos, false);
      if (g !== geos[0]) for (const x of geos) x.dispose();
      g.computeBoundingSphere();
      const mesh = new THREE.Mesh(g, proxyMaterial(side, shadowSide));
      mesh.name = `${name}:shadow${out.length ? out.length : ''}`;
      mesh.castShadow = true;
      mesh.receiveShadow = false;
      mesh.layers.set(SHADOW_LAYER);
      mesh.matrixAutoUpdate = false;
      mesh.userData.lmProxyTris = triCount(g);
      out.push(mesh);
    }
    this.groups.clear();
    return out;
  }
}
