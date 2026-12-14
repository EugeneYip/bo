// Spatially chunked shadow casters for big merged meshes (landmarks).
//
// A landmark merges each material of a tier into one mesh that can span 100 m. A cascade either
// draws all of it or none of it, although its footprint (sky.js CascadeFrustum) often covers only
// part of the building. chunkCaster() moves the shadow casting of such a mesh to a shadow-only
// BatchedMesh child that holds the same triangles split into cells; the per-object footprint cull of
// batched casters then drops the cells a cascade cannot see. Same positions, same material (so the
// same depth material and side), identity batch matrices: the shadow map texels that receivers read
// are written by the same triangles with the same depth.
import * as THREE from 'three';

const CELL = 12; // m, world-space cell of a triangle's centroid
const MIN_TRIS = 2500;
const MIN_RADIUS = 14;

/** Can this mesh's shadow be drawn from a position-only batched copy without changing it? */
export function chunkable(o) {
  if (!o.isMesh || o.isInstancedMesh || o.isBatchedMesh || o.isSkinnedMesh || Array.isArray(o.material)) return false;
  const g = o.geometry, m = o.material;
  if (!g || !g.attributes.position || g.morphAttributes.position || o.customDepthMaterial || g.groups.length > 1) return false;
  // depth materials that read more than positions (alpha-tested maps, displacement, clipping)
  if (m.alphaTest > 0 || m.alphaToCoverage || (m.displacementMap && m.displacementScale !== 0) || (m.clippingPlanes && m.clippingPlanes.length)) return false;
  const tris = (g.index ? g.index.count : g.attributes.position.count) / 3;
  if (tris < MIN_TRIS) return false;
  if (!g.boundingSphere) g.computeBoundingSphere();
  return g.boundingSphere.radius >= MIN_RADIUS;
}

/**
 * Builds the chunked twin of `o` (a static mesh: its world matrix is read now), adds it as a child of
 * `o` (so it follows the mesh's tier visibility) and turns off `o`'s own casting. Returns the twin,
 * or null when the mesh does not split into at least two cells.
 */
export function chunkCaster(o, layers) {
  const g = o.geometry;
  const pos = g.attributes.position;
  const idx = g.index;
  const nTri = (idx ? idx.count : pos.count) / 3;
  o.updateWorldMatrix(true, false);
  const e = o.matrixWorld.elements;
  // [perf] flat array reads when the attribute is a plain xyz array (load time: this ran 0.4-0.7 s
  // over the landmarks with getX() and string cell keys); same values, same order either way
  const flat = !pos.isInterleavedBufferAttribute && pos.itemSize === 3 && !pos.normalized ? pos.array : null;
  const ia = idx && !idx.isInterleavedBufferAttribute ? idx.array : null;
  const vi = (t, k) => (idx ? (ia ? ia[t * 3 + k] : idx.getX(t * 3 + k)) : t * 3 + k);
  const px = flat ? (v) => flat[v * 3] : (v) => pos.getX(v);
  const py = flat ? (v) => flat[v * 3 + 1] : (v) => pos.getY(v);
  const pz = flat ? (v) => flat[v * 3 + 2] : (v) => pos.getZ(v);
  // bucket triangles by the cell of their world-space centroid (numeric keys within +-512 cells,
  // the string key beyond; cells keep their first-seen order)
  const cells = new Map();
  for (let t = 0; t < nTri; t++) {
    let x = 0, y = 0, z = 0;
    for (let k = 0; k < 3; k++) {
      const v = vi(t, k);
      const vx = px(v), vy = py(v), vz = pz(v);
      x += e[0] * vx + e[4] * vy + e[8] * vz + e[12];
      y += e[1] * vx + e[5] * vy + e[9] * vz + e[13];
      z += e[2] * vx + e[6] * vy + e[10] * vz + e[14];
    }
    const cx = Math.floor(x / 3 / CELL), cy = Math.floor(y / 3 / CELL), cz = Math.floor(z / 3 / CELL);
    const key = cx >= -512 && cx < 512 && cy >= -512 && cy < 512 && cz >= -512 && cz < 512 ? ((cx + 512) * 1024 + cy + 512) * 1024 + cz + 512 : `${cx},${cy},${cz}`;
    let c = cells.get(key);
    if (!c) cells.set(key, (c = []));
    c.push(t);
  }
  if (cells.size < 2) return null;
  // one position-only geometry per cell (vertices remapped in first-use order, triangle order kept)
  const geos = [];
  let nv = 0, ni = 0;
  const stamp = new Int32Array(pos.count), slot = new Int32Array(pos.count);
  let ci = 0;
  for (const tris of cells.values()) {
    ci++;
    const p = new Float32Array(tris.length * 9);
    const index = new Uint32Array(tris.length * 3);
    let w = 0, nr = 0;
    for (const t of tris) {
      for (let k = 0; k < 3; k++) {
        const v = vi(t, k);
        let r;
        if (stamp[v] === ci) r = slot[v];
        else {
          r = nr++;
          stamp[v] = ci;
          slot[v] = r;
          p[r * 3] = px(v);
          p[r * 3 + 1] = py(v);
          p[r * 3 + 2] = pz(v);
        }
        index[w++] = r;
      }
    }
    const cg = new THREE.BufferGeometry();
    cg.setAttribute('position', new THREE.BufferAttribute(p.slice(0, nr * 3), 3));
    cg.setIndex(new THREE.BufferAttribute(index, 1));
    geos.push(cg);
    nv += nr;
    ni += index.length;
  }
  const twin = new THREE.BatchedMesh(geos.length, nv, ni, o.material);
  for (const cg of geos) {
    const id = twin.addGeometry(cg);
    twin.addInstance(id); // identity matrix: the twin sits at the mesh's own transform
    cg.dispose();
  }
  twin.name = `${o.name}:chunks`;
  twin.castShadow = true;
  twin.receiveShadow = false;
  twin.sortObjects = false;
  twin.perObjectFrustumCulled = true;
  twin.layers.mask = layers;
  twin.matrixAutoUpdate = false; // identity
  twin.userData.wfbCaster = 'twin';
  o.add(twin);
  twin.updateMatrixWorld(true);
  o.castShadow = false;
  return twin;
}
