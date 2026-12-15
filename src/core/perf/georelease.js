// [perf] Drop the CPU-side copy of static geometry once it is on the GPU.
//
// Merged world geometry keeps its vertex and index arrays in the page's memory for as long as the mesh
// lives, although WebGL never reads them again after the upload: hundreds of MB of array buffers next to
// the same data in GPU memory (GL buffer census, s9: layout 115 MB, building facades and windows 107,
// landmarks ~100, ...), each buffer one more item for the collector's array-buffer sweep. The owners
// below are released, whitelisted one by one after a check that nothing reads their arrays once they
// are uploaded:
//
//   band     layout phase 2's outskirts band (street ribbons, tree masses, placeholder masses)
//   layout   the streets, sidewalks, curbs, ground, terrain and riverbed chunks ('layout:<mat>:<cell>'),
//            but not the road paint (marks / decals / trails): transit's hideRoadPaint rewrites those
//            index arrays, and its restore() writes them back at dispose
//   transit  the line batches of transit/index.js mk() ('transit-<batch>-<line>[-<cell>]')
//
// What reads them, and why it is safe:
//   - world.js cutPortals (the tram portals cut into the street at the world's first update) walks the
//     vertex arrays of every layout mesh whose box meets a portal: an upload only queues the attribute
//     (BufferAttribute.onUpload) and the queue is emptied from the third frame on, for geometry its mesh
//     still uses (a mesh the cut gave new geometry keeps that geometry's arrays). world.cutOpenings()
//     does the same cut on demand: it has no caller; one after the release would need these arrays.
//   - bounds: computed here, before any release (sky.js casterPolicy, culling and the tools compute
//     them lazily when missing, which would read the arrays).
//   - Rapier colliders are built from the builders' own arrays at load (world.js, transit stops), not
//     from these; tools/road_audit.mjs reads building / landmark / placeholder triangles only; the duck
//     boat's water probe raycasts the scene only when the world has no water level (it has one).
//   - none of these meshes is disposed and shown again, updated (needsUpdate), instanced, batched,
//     skinned or morphed; an attribute any other object also uses is kept.
//   - BatchedMesh / InstancedMesh are never released, whatever their name: a BatchedMesh reads its index
//     array every frame for its draw ranges (layout r10's band batch crashed under the s8 band release,
//     which had no such guard); their attributes go to the kept set with everything they share.
// A WebGL context loss would need the arrays to upload again (no handler restores one today).
//
//   releaseStaticGeometry(ctx)   hooks the owners' meshes; returns { hooked: {owner: MB}, freed: {owner: MB} }
//                                (freed fills in as the uploads happen)

const BAND = /^layout:(outskirtRoad|treeMass|outskirtMass):/;
const TRANSIT = /^transit-(props|detail|over|ballast|concrete|slab|granite|signs|glass|deck|tactile)-/;
const PAINT = new Set(['wfb-marks', 'wfb-decal', 'wfb-trail']); // (transit/index.js hideRoadPaint KEYS)

function ownerOf(o, top) {
  if (BAND.test(o.name)) return 'band';
  if (top === 'layout' && o.name.startsWith('layout:')) {
    const m = o.material;
    if (!m || Array.isArray(m) || (m.customProgramCacheKey && PAINT.has(m.customProgramCacheKey()))) return null;
    return 'layout';
  }
  if (top === 'transit' && TRANSIT.test(o.name)) return 'transit';
  return null;
}

function attrsOf(g) {
  const list = Object.values(g.attributes);
  if (g.index) list.push(g.index);
  for (const v of Object.values(g.morphAttributes || {})) list.push(...v);
  return list;
}

export function releaseStaticGeometry(ctx) {
  const scene = ctx.engine.scene;
  const stats = { hooked: {}, freed: {} };
  const MB = (b) => Math.round((b / 1048576) * 10) / 10;
  // owner of every object, and the attributes of everything that is not released (kept whole)
  const hooked = [];
  const keep = new Set();
  for (const top of scene.children) {
    top.traverse((o) => {
      const g = o.geometry;
      if (!g || !g.isBufferGeometry) return;
      const plain = o.isMesh && !o.isInstancedMesh && !o.isBatchedMesh && !o.isSkinnedMesh && !Object.keys(g.morphAttributes).length;
      const owner = plain ? ownerOf(o, top.name) : null;
      if (owner) hooked.push({ o, g, owner });
      else for (const a of attrsOf(g)) keep.add(a);
    });
  }
  const queued = [];
  const home = new WeakMap(); // attribute -> { o, g, owner, bytes }
  function queue() {
    queued.push(this);
  }
  const seen = new Set();
  for (const h of hooked) {
    const { g } = h;
    if (seen.has(g)) continue;
    seen.add(g);
    if (!g.boundingSphere) g.computeBoundingSphere();
    if (!g.boundingBox) g.computeBoundingBox();
    for (const a of attrsOf(g)) {
      if (keep.has(a) || home.has(a) || a.isInterleavedBufferAttribute || !a.array) continue;
      const bytes = a.array.byteLength;
      home.set(a, { o: h.o, g, owner: h.owner, bytes });
      stats.hooked[h.owner] = (stats.hooked[h.owner] || 0) + bytes;
      a.onUpload(queue);
    }
  }
  const freed = {};
  for (const k in stats.hooked) {
    freed[k] = 0;
    stats.hooked[k] = MB(stats.hooked[k]);
    stats.freed[k] = 0;
  }
  let frames = 0;
  ctx.engine.add(
    {
      name: 'perf.geoRelease',
      update() {
        if (++frames < 3 || !queued.length) return;
        for (const a of queued.splice(0)) {
          const h = home.get(a);
          // only while its mesh still draws that geometry (the portal cut replaces some)
          if (!h || h.o.geometry !== h.g || !a.array) continue;
          a.array = null;
          freed[h.owner] += h.bytes;
          stats.freed[h.owner] = MB(freed[h.owner]);
        }
      },
    },
    995,
  );
  return stats;
}
