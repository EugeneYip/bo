#!/usr/bin/env node
// Deterministic check of the BatchedMesh grid pre-cull (core/perf/batchcull.js) against three's own
// per-instance loop: identical draw lists (count, starts, counts, instance order) for 200 random
// perspective and orthographic cameras over a map-sized batch of 6000 instances, also after
// geometry swaps that do not re-bin; prints the time per pass of both.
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
let bad = 0, drawn = 0;
cams.forEach((cam, i) => {
  mesh._updateDrawParameters(cam, geometry, material);
  const a = snap(), b = ref[i];
  drawn += a.n;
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
const T = (f) => { const t = performance.now(); for (let r = 0; r < 5; r++) for (const cam of cams) f(cam); return (performance.now() - t) / (5 * cams.length); };
const tStock = T((cam) => stock.call(mesh, cam, geometry, material));
const tGrid = T((cam) => mesh._updateDrawParameters(cam, geometry, material));
console.log({ cams: cams.length, mismatches: bad, mismatchesAfterGeometrySwap: bad2, avgDrawn: Math.round(drawn / cams.length), stockMsPerPass: +tStock.toFixed(3), gridMsPerPass: +tGrid.toFixed(3) });
if (bad || bad2 || !mesh.constructor.prototype._wfbGridCull) {
  console.error('FAIL: the grid pre-cull changed a draw list');
  process.exit(1);
}
console.log('ok');
