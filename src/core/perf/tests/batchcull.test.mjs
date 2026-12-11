#!/usr/bin/env node
// Deterministic check of the BatchedMesh grid pre-cull (core/perf/batchcull.js) against three's own
// per-instance loop: identical draw lists (count, starts, counts, instance order) for 200 random
// perspective and orthographic cameras over a map-sized batch of 6000 instances, also after
// geometry swaps that do not re-bin, and with a caller's footprint test fused in (vs the caller's own
// post-filter, moved and identity batch frames); prints the time per pass of both.
//   node src/core/perf/tests/batchcull.test.mjs
import * as THREE from 'three';
import { installBatchedGridCull } from '../batchcull.js';
const stock = THREE.BatchedMesh.prototype._updateDrawParameters;
let seed = 99;
const R = () => ((seed = (seed * 1103515245 + 12345) % 2147483648) / 2147483648);
const geos = [
  new THREE.CylinderGeometry(0.3, 0.4, 6, 8).translate(0, 3, 0),
  new THREE.SphereGeometry(4, 10, 8).translate(0, 9, 0),
  new THREE.SphereGeometry(6, 8, 6).translate(0.5, 12, -0.3),
  new THREE.ConeGeometry(3, 10, 8).translate(0, 7, 0),
];
let V = 0, I = 0;
for (const g of geos) { V += g.attributes.position.count; I += g.index.count; }
const N = 6000;
const mesh = new THREE.BatchedMesh(N, V, I, new THREE.MeshBasicMaterial());
mesh.sortObjects = false;
mesh.perObjectFrustumCulled = true;
const ids = geos.map((g) => mesh.addGeometry(g));
const q = new THREE.Quaternion(), e = new THREE.Euler(), m = new THREE.Matrix4(), p = new THREE.Vector3(), s = new THREE.Vector3();
for (let i = 0; i < N; i++) {
  const k = mesh.addInstance(ids[Math.floor(R() * 4)]);
  q.setFromEuler(e.set((R() - 0.5) * 0.15, R() * 6.28, (R() - 0.5) * 0.15, 'YXZ'));
  const sc = 0.8 + R() * 0.6, w = 0.76 + R() * 0.5;
  m.compose(p.set(-3100 + R() * 4450, R() * 4, -1950 + R() * 2950), q, s.set(sc * w, sc * (0.86 + R() * 0.3), sc * w));
  mesh.setMatrixAt(k, m);
  if (R() < 0.05) mesh.setVisibleAt(k, false);
}
mesh.position.set(3, 0, -2);
mesh.updateMatrixWorld();
const geometry = mesh.geometry, material = mesh.material;
const snap = () => ({ n: mesh._multiDrawCount, starts: Array.from(mesh._multiDrawStarts.slice(0, mesh._multiDrawCount)), counts: Array.from(mesh._multiDrawCounts.slice(0, mesh._multiDrawCount)), ind: Array.from(mesh._indirectTexture.image.data.slice(0, mesh._multiDrawCount)) });
const cams = [];
for (let c = 0; c < 200; c++) {
  let cam;
  if (c % 2) {
    cam = new THREE.PerspectiveCamera(50 + R() * 20, 16 / 9, 0.1, 300 + R() * 1500);
    cam.position.set(-3000 + R() * 4300, 1.7 + R() * 80, -1900 + R() * 2800);
    cam.lookAt(cam.position.x + R() - 0.5, cam.position.y - R() * 0.3, cam.position.z + R() - 0.5);
  } else {
    const r = 20 + R() * 600;
    cam = new THREE.OrthographicCamera(-r, r * (0.3 + R()), r, -r * (0.3 + R()), 1, 3000);
    cam.position.set(-3000 + R() * 4300, 800, -1900 + R() * 2800);
    cam.lookAt(cam.position.x + (R() - 0.5) * 600, 0, cam.position.z + (R() - 0.5) * 600);
  }
  cam.updateMatrixWorld();
  cam.updateProjectionMatrix();
  cams.push(cam);
}
const ref = cams.map((cam) => (stock.call(mesh, cam, geometry, material), snap()));
installBatchedGridCull();
let bad = 0, drawn = 0, badUpload = 0, prevList = null;
// each camera twice in a row: the instance-id texture is flagged for upload exactly when the list changed
cams.flatMap((c) => [c, c]).forEach((cam, j) => {
  const v0 = mesh._indirectTexture.version;
  mesh._updateDrawParameters(cam, geometry, material);
  const a = snap(), b = ref[j >> 1], list = JSON.stringify(a.ind);
  if ((mesh._indirectTexture.version > v0) !== (list !== prevList)) badUpload++;
  prevList = list;
  if (j % 2 === 0) drawn += a.n;
  if (JSON.stringify(a) !== JSON.stringify(b)) bad++;
});
// geometry swaps (LOD) without re-binning: still identical
for (let i = 0; i < N; i += 3) mesh.setGeometryIdAt(i, ids[(i / 3) % 4 | 0]);
let bad2 = 0;
cams.forEach((cam) => {
  stock.call(mesh, cam, geometry, material);
  const b = snap();
  mesh._updateDrawParameters(cam, geometry, material);
  if (JSON.stringify(snap()) !== JSON.stringify(b)) bad2++;
});
// a caller's world-space sphere test (sky.js hands the cascade footprint): a convex light-space hull
// in x/z grown by the sphere radius, and a depth limit that grows with it, like the footprint and its
// sun-side refinement. Grid result == three's loop + the caller's own post-filter, both world frames.
const _bm = new THREE.Matrix4(), _bs = new THREE.Sphere();
const postFilter = (fp) => {
  const starts = mesh._multiDrawStarts, counts = mesh._multiDrawCounts, ind = mesh._indirectTexture.image.data, info = mesh._instanceInfo;
  let w = 0;
  for (let k = 0, n = mesh._multiDrawCount; k < n; k++) {
    const i = ind[k];
    mesh.getMatrixAt(i, _bm);
    mesh.getBoundingSphereAt(info[i].geometryIndex, _bs).applyMatrix4(_bm).applyMatrix4(mesh.matrixWorld);
    if (!fp.intersectsSphereFootprint(_bs)) continue;
    starts[w] = starts[k];
    counts[w] = counts[k];
    ind[w] = i;
    w++;
  }
  mesh._multiDrawCount = w;
};
const footprint = (cam) => {
  // around the camera's ground point, so that it cuts the camera's draw list (not empties it)
  const cx = cam.position.x + (R() - 0.5) * 300, cz = cam.position.z + (R() - 0.5) * 300, n = 3 + Math.floor(R() * 6), a0 = R() * 6.28, edges = [];
  const pts = [];
  for (let k = 0; k < n; k++) {
    const a = a0 + (k / n) * 6.28, r = 40 + R() * 400;
    pts.push([cx + Math.cos(a) * r, cz + Math.sin(a) * r]);
  }
  for (let k = 0; k < n; k++) {
    const [px, pz] = pts[k], [qx, qz] = pts[(k + 1) % n], L = Math.hypot(qx - px, qz - pz), nx = (qz - pz) / L, nz = -(qx - px) / L;
    edges.push([nx, nz, nx * px + nz * pz]);
  }
  const yCut = R() * 12, margin = R() * 2;
  return {
    intersectsSphereFootprint(sp) {
      const c = sp.center, r = sp.radius + margin;
      for (const [nx, nz, o] of edges) if (nx * c.x + nz * c.z - o > r) return false;
      return c.y + sp.radius >= yCut;
    },
  };
};
let bad3 = 0, fpDrawn = 0, fpRef = 0;
for (const pos of [[3, 0, -2], [0, 0, 0]]) {
  mesh.position.set(...pos);
  mesh.updateMatrixWorld();
  cams.forEach((cam) => {
    const fp = footprint(cam);
    stock.call(mesh, cam, geometry, material);
    fpRef += mesh._multiDrawCount;
    postFilter(fp);
    const b = snap();
    mesh.wfbSphereTest = fp;
    const done = mesh._updateDrawParameters(cam, geometry, material);
    mesh.wfbSphereTest = null;
    if (done !== true) postFilter(fp);
    fpDrawn += mesh._multiDrawCount;
    if (done !== true || JSON.stringify(snap()) !== JSON.stringify(b)) bad3++;
  });
}
mesh.position.set(3, 0, -2);
mesh.updateMatrixWorld();
const T = (f) => { const t = performance.now(); for (let r = 0; r < 5; r++) for (const cam of cams) f(cam); return (performance.now() - t) / (5 * cams.length); };
const tStock = T((cam) => stock.call(mesh, cam, geometry, material));
const tGrid = T((cam) => mesh._updateDrawParameters(cam, geometry, material));
console.log({ cams: cams.length, mismatches: bad, uploadFlagErrors: badUpload, mismatchesAfterGeometrySwap: bad2, mismatchesWithFootprint: bad3, avgDrawn: Math.round(drawn / cams.length), avgFootprintKept: Math.round(fpDrawn / (2 * cams.length)), avgBeforeFootprint: Math.round(fpRef / (2 * cams.length)), stockMsPerPass: +tStock.toFixed(3), gridMsPerPass: +tGrid.toFixed(3) });
if (bad || bad2 || bad3 || badUpload || !mesh.constructor.prototype._wfbGridCull) {
  console.error('FAIL: the grid pre-cull changed a draw list');
  process.exit(1);
}
console.log('ok');
