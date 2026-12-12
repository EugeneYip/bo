// [perf] Drop the CPU-side copy of static geometry once it is on the GPU.
//
// Merged world geometry keeps its vertex and index arrays in the page's memory for as long as the mesh
// lives, although WebGL never reads them again after the upload. The outskirts band (layout phase 2:
// street ribbons, tree masses and placeholder masses out to 2.6 km) is geometry nothing reads on the
// CPU after load (no raycasts, no cutOpenings(), no rebuilds; its plan stays in ctx.world.outskirts),
// so its arrays go at their first upload (BufferAttribute.onUpload), wherever that happens: the
// warm-up, or the first frame that draws a chunk. Bounds are computed first (culling reads them).
//
//   releaseGeometryAfterUpload(mesh)   the first upload of each attribute frees its array
//   releaseBandGeometry(ctx)           the same for every mesh of the band; returns the bytes freed

function dropArray() {
  this.array = null;
}

export function releaseGeometryAfterUpload(mesh) {
  const g = mesh.geometry;
  if (!g || g.userData.wfbCpuRelease) return 0;
  g.userData.wfbCpuRelease = true;
  if (!g.boundingSphere) g.computeBoundingSphere();
  if (!g.boundingBox) g.computeBoundingBox();
  let bytes = 0;
  for (const a of [...Object.values(g.attributes), g.index]) {
    if (!a || a.isInterleavedBufferAttribute || !a.array) continue;
    bytes += a.array.byteLength;
    a.onUpload(dropArray);
  }
  return bytes;
}

const BAND = /^layout:(outskirtRoad|treeMass|outskirtMass):/;

export function releaseBandGeometry(ctx) {
  let bytes = 0;
  ctx.engine.scene.traverse((o) => {
    if (o.isMesh && BAND.test(o.name)) bytes += releaseGeometryAfterUpload(o);
  });
  return bytes;
}
