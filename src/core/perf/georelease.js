// [perf] Drop the CPU-side copy of static geometry once it is on the GPU.
//
// Merged world geometry keeps its vertex and index arrays in the page's memory for as long as the mesh
// lives, although WebGL never reads them again after the upload. The outskirts band (layout phase 2:
// street ribbons, tree masses and placeholder masses out to 2.6 km) is geometry nothing reads on the
// CPU after the start of play (no raycasts, no rebuilds; its plan stays in ctx.world.outskirts), so
// its arrays go once uploaded. One reader comes first: the world's first update cuts the street open
// over the tram portals (world.js cutPortals -> roadsMesh.js cutRects), and that walks the vertex
// arrays of every layout mesh whose box meets a portal, band chunks included. So an upload only
// queues the attribute (BufferAttribute.onUpload), and the queue is emptied from the third frame on,
// for the geometry a band mesh still uses (a mesh the cut gave new geometry keeps its arrays).
//
//   releaseBandGeometry(ctx)   hooks every mesh of the band; returns the bytes its arrays hold

const BAND = /^layout:(outskirtRoad|treeMass|outskirtMass):/;

export function releaseBandGeometry(ctx) {
  const queued = [];
  function queue() {
    queued.push(this);
  }
  let bytes = 0;
  const band = [];
  ctx.engine.scene.traverse((o) => {
    // layout r10: a BatchedMesh / InstancedMesh reads its index array every frame (draw parameters), so it keeps it
    if (!o.isMesh || o.isBatchedMesh || o.isInstancedMesh || !BAND.test(o.name)) return;
    band.push(o);
    const g = o.geometry;
    if (!g || g.userData.wfbCpuRelease) return;
    g.userData.wfbCpuRelease = true;
    if (!g.boundingSphere) g.computeBoundingSphere();
    if (!g.boundingBox) g.computeBoundingBox();
    for (const a of [...Object.values(g.attributes), g.index]) {
      if (!a || a.isInterleavedBufferAttribute || !a.array) continue;
      bytes += a.array.byteLength;
      a.onUpload(queue);
    }
  });
  let frames = 0;
  ctx.engine.add(
    {
      name: 'perf.geoRelease',
      update() {
        if (++frames < 3 || !queued.length) return;
        const live = new Set();
        for (const m of band) for (const a of [...Object.values(m.geometry.attributes), m.geometry.index]) if (a) live.add(a);
        for (const a of queued.splice(0)) if (live.has(a)) a.array = null;
      },
    },
    995,
  );
  return bytes;
}
