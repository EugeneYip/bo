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

// 3. Site batches. A material that several landmarks of one site all use draws as ONE BatchedMesh:
//    each landmark's ranged mesh becomes one instance of its own geometry in the batch, and the
//    landmark's tier state moves that geometry's draw range inside the batch (the same
//    far | base | mid | near ranges as applyRange) or hides the instance when the landmark is culled.
//    One draw per material per site, each landmark still frustum-culled on its own. The site is a
//    grid cell (cell metres) or, with cell 0 (the landmarks' default), the whole city: a view over
//    the skyline draws each shared material once however many landmarks show it.

const _sph = new THREE.Sphere();

// A material shared by a BatchedMesh and plain meshes (a landmark that moves, a lone user in
// another cell) flips the renderer's batching define between draws: three re-resolves the program
// for every such switch, every frame. Each batched material draws through a twin of its own, the
// same parameters and shader patch (so the same program, compiled once), and the twin follows the
// few properties the game changes at run time (syncBatchMaterials, once a frame).
const twins = new Map(); // source material -> { m: twin, v: source version last seen }
const SYNC = ['envMap', 'envMapIntensity', 'emissiveIntensity', 'opacity', 'visible'];
function batchMaterial(src) {
  let t = twins.get(src);
  if (t) return t.m;
  const ud = src.userData;
  src.userData = {}; // copy() deep-copies userData through JSON (textures, uniforms): share it instead
  const m = src.clone();
  src.userData = ud;
  m.userData = ud;
  m.onBeforeCompile = src.onBeforeCompile;
  m.customProgramCacheKey = src.customProgramCacheKey;
  twins.set(src, (t = { m, v: src.version }));
  return m;
}

/** Carries run-time changes of the source materials over to their batch twins (once a frame). */
export function syncBatchMaterials() {
  for (const [src, t] of twins) {
    const m = t.m;
    for (const k of SYNC) if (m[k] !== src[k]) m[k] = src[k];
    if (src.version !== t.v) {
      t.v = src.version; // the source recompiles (its envMap dropped, say): so does the twin
      m.needsUpdate = true;
    }
  }
}

/** The twins go with the landmarks. */
export function disposeBatchMaterials() {
  for (const t of twins.values()) t.m.dispose();
  twins.clear();
}

/**
 * entries: [{ center (world Vector3), ranged (meshes from rangedMesh), moves }]. Materials shared by
 * at least two landmarks of a cell move into BatchedMeshes added to root; their meshes leave the
 * entries' ranged lists (and are disposed) and each entry gets slots[] for applySlot. Returns the
 * batches.
 */
export function siteBatches(entries, root, { cell = 0 } = {}) {
  const groups = new Map();
  for (const e of entries) {
    e.slots = [];
    if (e.moves) continue;
    const site = cell > 0 ? `${Math.floor(e.center.x / cell)},${Math.floor(e.center.z / cell)}` : 'city';
    for (const m of e.ranged) {
      if (m.material.userData.lmNoBatch) continue;
      const k = `${site}|${m.material.uuid}`;
      let g = groups.get(k);
      if (!g) groups.set(k, (g = { site, list: [] }));
      g.list.push({ e, m });
    }
  }
  const out = [];
  for (const { site, list } of groups.values()) {
    if (new Set(list.map((x) => x.e)).size < 2) continue;
    let nv = 0, ni = 0;
    for (const { m } of list) {
      nv += m.geometry.attributes.position.count;
      ni += m.geometry.index.count;
    }
    const mat = batchMaterial(list[0].m.material);
    const bm = new THREE.BatchedMesh(list.length, nv, ni, mat);
    bm.name = `site ${site}:${mat.name.replace(/^lm:/, '')}:batch`;
    bm.castShadow = false; // the landmarks' shadow proxies cast
    bm.receiveShadow = list[0].m.receiveShadow;
    bm.perObjectFrustumCulled = true;
    bm.sortObjects = mat.transparent;
    for (const { e, m } of list) {
      m.updateWorldMatrix(true, false);
      let gid;
      try {
        gid = bm.addGeometry(m.geometry);
      } catch (err) {
        continue; // attribute layout differs: it stays a mesh of its own
      }
      const iid = bm.addInstance(gid);
      bm.setMatrixAt(iid, m.matrixWorld);
      // bounds over the whole geometry, before any draw range narrows it
      bm.getBoundingSphereAt(gid, _sph);
      const info = bm._geometryInfo[gid];
      e.slots.push({ bm, iid, info, base: info.start, counts: m.userData.lmCounts, state: -1, shown: true });
      e.ranged.splice(e.ranged.indexOf(m), 1);
      m.removeFromParent();
      m.geometry.dispose();
    }
    bm.computeBoundingBox();
    bm.computeBoundingSphere();
    bm.matrixAutoUpdate = false;
    root.add(bm);
    out.push(bm);
  }
  return out;
}

/** A landmark's instance in a site batch: shown or not, and its draw range for the tier state. */
export function applySlot(slot, state, shown) {
  if (shown && slot.state !== state) {
    slot.state = state;
    const [f, b, m, n] = slot.counts;
    slot.info.start = slot.base + (state === FAR ? 0 : f);
    slot.info.count = state === FAR ? f + b : state === MID ? b + m : b + m + n;
  }
  const vis = shown && slot.info.count > 0;
  if (vis !== slot.shown) {
    slot.shown = vis;
    slot.bm.setVisibleAt(slot.iid, vis);
  }
}
