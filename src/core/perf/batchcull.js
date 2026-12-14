// Grid pre-cull for per-object frustum-culled BatchedMeshes.
//
// three's BatchedMesh tests every instance against the camera of every pass it draws in (a matrix
// fetch, a sphere transform and six planes each). The tree batches hold every tree of the map and
// draw in the main pass and in each sun cascade and the far shadow map, so that loop ran over the
// whole map's trees ~10 times a frame (~3 ms of main-thread time, growing with the map's area).
//
// Here the instances of a batch are binned once into ground cells (local x/z) with a bounding sphere
// per cell that holds every instance's sphere whatever geometry it switches to. A pass tests the
// cells first and runs three's exact per-instance test only inside the cells it meets. An instance
// in a culled cell would have failed that test too (its sphere lies inside the cell's), so the same
// instances draw, emitted in the same (index) order: identical draw lists.
//
// The grid is rebuilt when the instance matrices, the instance or geometry count, or the batch's
// vertex data change; a batch whose matrices keep changing stays on three's own loop. Unsorted
// multi-draw batches of two or more instances only (the sorted and merged paths keep three's loop).
// three re-uploads the instance-id texture after every pass; here only a pass whose list differs
// from the one in the texture flags an upload. Off with ?perfdbg=nobatchgrid.
//
// A caller may also hand a pass a second, world-space sphere test (`mesh.wfbSphereTest`, an object
// with intersectsSphereFootprint(sphere): the sun cascades' light-space footprint in render/sky.js)
// that an instance must pass as well. Cells are tested against it too (it is monotone in the sphere:
// a cell whose sphere fails it holds no instance that passes), and the instances are tested with
// the same world sphere the caller's own filter used, so the draw list is the one that filter left.
// The call then returns true (false or undefined: the caller filters itself).
import * as THREE from 'three';
import { perfOn } from './switches.js';

const OFF = typeof location !== 'undefined' && (new URLSearchParams(location.search).get('perfdbg') || '').split(',').includes('nobatchgrid');
const CELL = 64; // metres (local units) per grid cell
const MIN_INSTANCES = 2; // a single instance keeps three's loop
const SETTLE = 60; // calls with unchanged matrices before a changed batch is re-binned

const _m = new THREE.Matrix4(), _f = new THREE.Frustum(), _s = new THREE.Sphere(), _cs = new THREE.Sphere(), _ws = new THREE.Sphere();
const _I = new THREE.Matrix4();

export function installBatchedGridCull() {
  const proto = THREE.BatchedMesh.prototype;
  const stock = proto._updateDrawParameters;
  if (OFF || proto._wfbGridCull || typeof stock !== 'function') return;
  proto._wfbGridCull = true;
  const states = new WeakMap();
  proto._updateDrawParameters = function (camera, geometry, material, drawFormat = 'multiDraw') {
    if (!perfOn.batchgrid || !this.perObjectFrustumCulled || this.sortObjects || drawFormat !== 'multiDraw' || material.wireframe || camera.isArrayCamera || this._instanceInfo.length < MIN_INSTANCES) {
      return stock.call(this, camera, geometry, material, drawFormat);
    }
    let st = states.get(this);
    if (!st) states.set(this, (st = { calls: 0, ver: -1, stable: 0, key: new Float64Array(5).fill(NaN), grid: null }));
    st.calls++;
    const mv = this._matricesTexture.version;
    if (mv !== st.ver) {
      st.ver = mv;
      st.stable = st.calls;
    }
    const K = st.key, pv = this.geometry.attributes.position?.version ?? -1, iv = this.geometry.index?.version ?? -1;
    if (K[0] !== mv || K[1] !== this._instanceInfo.length || K[2] !== this._geometryCount || K[3] !== pv || K[4] !== iv) {
      // first sight bins at once; later changes wait until the matrices settle
      if (st.grid && st.calls - st.stable < SETTLE) return stock.call(this, camera, geometry, material, drawFormat);
      st.grid = bin(this);
      K[0] = mv;
      K[1] = this._instanceInfo.length;
      K[2] = this._geometryCount;
      K[3] = pv;
      K[4] = iv;
    }
    return gridCull(this, st.grid, camera, geometry);
  };
}

/** cells over local x/z: instance lists (by index) and a sphere per cell holding every member's sphere */
function bin(mesh) {
  const info = mesh._instanceInfo, n = info.length, data = mesh._matricesTexture.image.data;
  // reach of any of the batch's geometries from its local origin (an instance may switch geometry)
  let reach = 0;
  for (let g = 0; g < mesh._geometryCount; g++) {
    const s = mesh.getBoundingSphereAt(g, _s);
    if (s && Number.isFinite(s.radius) && s.radius >= 0) reach = Math.max(reach, s.center.length() + s.radius);
  }
  const cellOf = new Int32Array(n), rad = new Float64Array(n), keys = new Map();
  for (let i = 0; i < n; i++) {
    const o = i * 16;
    // bound of the instance's linear part: the largest column for an orthogonal basis (compose:
    // rotation x scale), the Frobenius norm otherwise; three's sphere radius uses the largest column
    const a = data[o] * data[o] + data[o + 1] * data[o + 1] + data[o + 2] * data[o + 2];
    const b = data[o + 4] * data[o + 4] + data[o + 5] * data[o + 5] + data[o + 6] * data[o + 6];
    const c = data[o + 8] * data[o + 8] + data[o + 9] * data[o + 9] + data[o + 10] * data[o + 10];
    const ab = data[o] * data[o + 4] + data[o + 1] * data[o + 5] + data[o + 2] * data[o + 6];
    const ac = data[o] * data[o + 8] + data[o + 1] * data[o + 9] + data[o + 2] * data[o + 10];
    const bc = data[o + 4] * data[o + 8] + data[o + 5] * data[o + 9] + data[o + 6] * data[o + 10];
    const tol = 1e-6 * (a + b + c);
    const ortho = Math.abs(ab) <= tol && Math.abs(ac) <= tol && Math.abs(bc) <= tol;
    const norm = ortho ? Math.sqrt(Math.max(a, b, c)) : Math.sqrt(a + b + c);
    rad[i] = reach * norm * (1 + 1e-6) + 1e-3;
    const x = data[o + 12], z = data[o + 14];
    const k = Number.isFinite(x) && Number.isFinite(z) && Number.isFinite(rad[i]) ? `${Math.floor(x / CELL)},${Math.floor(z / CELL)}` : 'x';
    let id = keys.get(k);
    if (id === undefined) keys.set(k, (id = keys.size));
    cellOf[i] = id;
  }
  const nc = keys.size, start = new Int32Array(nc + 1);
  for (let i = 0; i < n; i++) start[cellOf[i] + 1]++;
  for (let c = 0; c < nc; c++) start[c + 1] += start[c];
  const idx = new Int32Array(n), fill = start.slice(0, nc);
  for (let i = 0; i < n; i++) idx[fill[cellOf[i]]++] = i; // ascending index within each cell
  const sph = new Float64Array(nc * 4), open = new Uint8Array(nc);
  const bad = keys.get('x');
  for (let c = 0; c < nc; c++) {
    if (c === bad) {
      open[c] = 1; // non-finite placements: always tested one by one
      continue;
    }
    let x0 = Infinity, y0 = Infinity, z0 = Infinity, x1 = -Infinity, y1 = -Infinity, z1 = -Infinity;
    for (let j = start[c]; j < start[c + 1]; j++) {
      const i = idx[j], o = i * 16, r = rad[i];
      x0 = Math.min(x0, data[o + 12] - r);
      x1 = Math.max(x1, data[o + 12] + r);
      y0 = Math.min(y0, data[o + 13] - r);
      y1 = Math.max(y1, data[o + 13] + r);
      z0 = Math.min(z0, data[o + 14] - r);
      z1 = Math.max(z1, data[o + 14] + r);
    }
    const cx = (x0 + x1) / 2, cy = (y0 + y1) / 2, cz = (z0 + z1) / 2;
    let R = 0;
    for (let j = start[c]; j < start[c + 1]; j++) {
      const i = idx[j], o = i * 16;
      R = Math.max(R, Math.hypot(data[o + 12] - cx, data[o + 13] - cy, data[o + 14] - cz) + rad[i]);
    }
    if (!Number.isFinite(R) || !Number.isFinite(cy)) open[c] = 1;
    sph[c * 4] = cx;
    sph[c * 4 + 1] = cy;
    sph[c * 4 + 2] = cz;
    sph[c * 4 + 3] = R * (1 + 1e-6) + 1e-3;
  }
  // the geometries' bounding spheres (three's cached ones; a geometry change re-bins, see the key)
  const gs = new Float64Array(mesh._geometryCount * 4).fill(NaN);
  for (let g = 0; g < mesh._geometryCount; g++) {
    const s = mesh.getBoundingSphereAt(g, _s);
    if (s) gs.set([s.center.x, s.center.y, s.center.z, s.radius], g * 4);
  }
  return { nc, start, idx, sph, open, gs, mark: new Uint32Array(n), stamp: 0 };
}

/** three's multi-draw parameter update (unsorted, not wireframe), with the cell pre-test */
function gridCull(mesh, G, camera, geometry) {
  const info = mesh._instanceInfo, n = info.length, data = mesh._matricesTexture.image.data;
  _m.multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse).multiply(mesh.matrixWorld);
  _f.setFromProjectionMatrix(_m, camera.coordinateSystem, camera.reversedDepth);
  if (++G.stamp > 0xfffffff0) {
    G.mark.fill(0);
    G.stamp = 1;
  }
  const stamp = G.stamp, mark = G.mark, sph = G.sph, start = G.start, idx = G.idx, open = G.open, gs = G.gs, ic = _s.center;
  // the caller's world-space test (sky.js: cascade footprint), on world spheres: local ones carried
  // through the batch's world matrix exactly as the caller's own filter did (skipped when identity)
  const fp = mesh.wfbSphereTest || null, mw = mesh.matrixWorld, mwI = fp !== null && mw.equals(_I);
  for (let c = 0; c < G.nc; c++) {
    if (!open[c]) {
      _cs.center.set(sph[c * 4], sph[c * 4 + 1], sph[c * 4 + 2]);
      _cs.radius = sph[c * 4 + 3];
      if (!_f.intersectsSphere(_cs)) continue;
      if (fp !== null && !fp.intersectsSphereFootprint(mwI ? _cs : _ws.copy(_cs).applyMatrix4(mw))) continue;
    }
    for (let j = start[c], e = start[c + 1]; j < e; j++) {
      const i = idx[j], inf = info[i];
      if (!inf.visible || !inf.active) continue;
      // three's own per-instance test (getBoundingSphereAt(...).applyMatrix4(instance matrix)),
      // written out on the matrix data: the same operations in the same order, so the same sphere
      const g = inf.geometryIndex * 4, o = i * 16;
      const x = gs[g], y = gs[g + 1], z = gs[g + 2];
      const e0 = data[o], e1 = data[o + 1], e2 = data[o + 2], e4 = data[o + 4], e5 = data[o + 5], e6 = data[o + 6], e8 = data[o + 8], e9 = data[o + 9], e10 = data[o + 10];
      const w = 1 / (data[o + 3] * x + data[o + 7] * y + data[o + 11] * z + data[o + 15]);
      ic.x = (e0 * x + e4 * y + e8 * z + data[o + 12]) * w;
      ic.y = (e1 * x + e5 * y + e9 * z + data[o + 13]) * w;
      ic.z = (e2 * x + e6 * y + e10 * z + data[o + 14]) * w;
      _s.radius = gs[g + 3] * Math.sqrt(Math.max(e0 * e0 + e1 * e1 + e2 * e2, e4 * e4 + e5 * e5 + e6 * e6, e8 * e8 + e9 * e9 + e10 * e10));
      if (!_f.intersectsSphere(_s)) continue;
      if (fp !== null && !fp.intersectsSphereFootprint(mwI ? _s : _ws.copy(_s).applyMatrix4(mw))) continue;
      mark[i] = stamp;
    }
  }
  const index = geometry.getIndex();
  const bpe = index === null ? 1 : index.array.BYTES_PER_ELEMENT;
  const starts = mesh._multiDrawStarts, counts = mesh._multiDrawCounts, gl = mesh._geometryInfo;
  const ind = mesh._indirectTexture.image.data, prevN = mesh._multiDrawCount;
  let k = 0, changed = false;
  for (let i = 0; i < n; i++) {
    if (mark[i] !== stamp) continue;
    const g = gl[info[i].geometryIndex];
    starts[k] = g.start * bpe;
    counts[k] = g.count;
    if (ind[k] !== i) {
      ind[k] = i;
      changed = true;
    }
    k++;
  }
  // the instance-id texture is uploaded again only when its list changed: the GPU copy is the array
  // as it stands, or an upload is pending (every writer of the array flags one when it changes it)
  if (changed || k !== prevN) mesh._indirectTexture.needsUpdate = true;
  mesh._multiDrawCount = k;
  mesh._mergedDrawCount = 0;
  mesh._multiDrawBytesPerElement = bpe;
  mesh._visibilityChanged = false;
  return fp !== null;
}
