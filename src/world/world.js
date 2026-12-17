import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { ROADS, ROAD_TYPES, DISTRICTS, PARKS, WATER, LANDMARKS, LANDMARK_SITES, FREEDOM_TRAIL, RAMPS, WORLD_BOUNDS } from './mapdata.js';
import { pointInPoly, polyBounds, closestOnPolylineInto, polyEdgeIndex, pointInPolyIndexed } from './geom.js';
import { addStaticBox, addStaticTrimesh } from '../core/physics.js';
import { buildRoadGraph, computeJunctions, assignSignals, buildLanes, signalState } from './roads.js';
import { buildBlocks, districtOf, footprintRect } from './blocks.js';
import { createMaterials } from './roadsMaterials.js';
import { Batcher, buildStreets, planCrosswalks, cutRects, CURB, TRAM_BED_Y } from './roadsMesh.js';
import { buildGround, WATER_Y, BED_Y, INNER, POND_Y, POND_BED_Y } from './ground.js';
import { buildBridges } from './roadsBridges.js';
import { buildPedGraph, buildSlots, buildFreedomTrail } from './roadsPed.js';
import { buildRaster, C_RAISED, C_WATER, C_POND, C_TRACK, F_BRIDGE, F_LOT, SURFACES, isApron } from './roadsRaster.js';
import { FRONT_NEED, TOWER_STYLES } from './buildings/lots.js';
import { planOutskirts, addOutskirtGeometry, buildOutskirtMasses } from './outskirts.js';

// City layout: road graph -> junction geometry -> blocks & lots -> street surfaces, sidewalks,
// curbs, markings, bridges, ground and water cut, pedestrian network, furniture slots.
//
// Contract: buildWorld(ctx, onProgress) resolves to ctx.world = {
//   roadGraph {nodes, edges, lanes, signalState(nodeId, t)}, lanes, blocks, lots, sidewalks (ped links,
//   .nodes = ped nodes), pedGraph, slots, parks, water {polys, loops, level, pondLevel}, waterLevel,
//   pondLevel, freedomTrail, districtAt, isWater, isWalkable, groundHeight(x, z, yHint?), surfaceAt,
//   streetInfo { tramways }, placeholderBuildings, removePlaceholderBuildings(), cutOpenings(rects),
//   update(dt), dispose() }
// streetInfo.tramways: surface tram reservations (ROADS entries with `tram`), chained per road, see
//   buildTramways in roadsMesh.js: centreline pts, width, bed height, track offset hint, curbed bed
//   spans, far-side platform stops and what lies past each end (ends: portal / hidden / terminus / open,
//   portal). Travel lanes never cross a reservation; the raster classes its
//   bed 'tram' (groundClassAt) at bedY, the platforms 'sidewalk' at curb height.

export { POND_Y };

export function districtAt(x, z) {
  return districtOf(DISTRICTS, x, z);
}

const DISTRICT_TINT = {
  brownstone: 0x8a5a44, highrise: 0x9aa3ad, brick_commercial: 0x8d4a3a, federal_brick: 0x9b4b37, midrise_modern: 0xb8b4aa,
  classic_commercial: 0xb3a58f, skyscraper: 0x7f8c99, civic: 0xa39a8c, tenement: 0x8f5440, glass_modern: 0x86a0b5, campus: 0xc2b8a3,
};

// the world-edge band's tree masses and placeholder masses, in chunks of their own, are drawn out to about
// this far from the camera (the chunks of a material share one multi-draw, but one far off-screen no
// longer drags in its neighbours' triangles; past these ranges the haze has them)
const TREE_MASS_CHUNK = 600, TREE_MASS_RANGE = 1800;
const BAND_MASS_CHUNK = 800, BAND_MASS_RANGE = 2600;
const COLLIDE_MATS = new Set(['brick', 'concrete', 'grass', 'yard', 'plaza', 'parking', 'path', 'ballast', 'curb', 'barrier', 'wall', 'bridgeConcrete', 'campusWall']);

const tick = () => new Promise((r) => setTimeout(r, 0));
const groupBy = (list, key) => {
  const out = new Map();
  for (const x of list) {
    const k = key(x);
    if (!out.has(k)) out.set(k, []);
    out.get(k).push(x);
  }
  return out;
};

const _bandBox = new THREE.Box3(), _bandSphere = new THREE.Sphere();
/**
 * [perf] The band's chunk meshes of one material (built in world space, identity matrices) as ONE
 * BatchedMesh: a single multi-draw for all of them, each chunk still frustum-culled on its own and
 * shown or hidden per instance by the range test (cull = { chunk, range }, or null: always drawn).
 * The chunk geometries are disposed. The batch keeps its arrays on the CPU: BatchedMesh reads its
 * index array every frame, and perf/georelease.js never hooks batched meshes.
 */
function bandBatch(list, name, cull) {
  let nv = 0, ni = 0;
  for (const m of list) {
    nv += m.geometry.attributes.position.count;
    ni += m.geometry.index.count;
  }
  const bm = new THREE.BatchedMesh(list.length, nv, ni, list[0].material);
  bm.name = name;
  bm.perObjectFrustumCulled = true;
  bm.sortObjects = false;
  bm.castShadow = false;
  bm.receiveShadow = false;
  const slots = [];
  for (const m of list) {
    const gid = bm.addGeometry(m.geometry);
    bm.getBoundingBoxAt(gid, _bandBox);
    bm.getBoundingSphereAt(gid, _bandSphere);
    slots.push({ iid: bm.addInstance(gid), cx: m.userData.chunk.cx, cz: m.userData.chunk.cz });
    m.geometry.dispose();
  }
  bm.computeBoundingBox();
  bm.computeBoundingSphere();
  bm.matrixAutoUpdate = false;
  bm.updateMatrix();
  bm.userData.band = { slots, cull };
  return bm;
}

export async function buildWorld(ctx, onProgress = () => {}) {
  const t0 = performance.now();
  const { scene } = ctx.engine;
  const q = ctx.quality.settings;
  const waterIx = WATER.map((w) => polyEdgeIndex(w.poly)); // [perf] same answers as pointInPoly, edges bucketed by z
  const isWater = (x, z) => waterIx.some((ix) => pointInPolyIndexed(x, z, ix));

  // --- graph + blocks ---
  const g = buildRoadGraph(ROADS, ROAD_TYPES);
  computeJunctions(g);
  assignSignals(g);
  buildLanes(g);
  planCrosswalks(g);
  for (const n of g.nodes) if (n.signal) n.signal.phase = n.signal.offset; // phase offset (s) for consumers
  // reserved landmark sites (layout) count as footprints until the landmarks agent lists them itself
  const sites = LANDMARK_SITES.filter((q) => !LANDMARKS.some((l) => l.id === q.id));
  const { blocks, lots } = buildBlocks(g, { districts: DISTRICTS, parks: PARKS, water: WATER, landmarks: [...LANDMARKS, ...sites] });
  // the world-edge band (outskirts.js): low-detail fabric on all the land round the built map
  const outskirts = planOutskirts({ g, blocks, parks: PARKS, water: WATER, landmarks: [...LANDMARKS, ...sites], districts: DISTRICTS });
  onProgress(0.15);
  await tick();

  // --- materials ---
  const mats = createMaterials(ctx);
  const low = (src, f = 1, u = 4) => {
    const m = src.clone();
    m.onBeforeCompile = src.onBeforeCompile;
    m.customProgramCacheKey = src.customProgramCacheKey;
    m.defines = { ...src.defines };
    m.polygonOffset = true;
    m.polygonOffsetFactor = f;
    m.polygonOffsetUnits = u;
    return m;
  };
  mats.grassLow = low(mats.grass);
  mats.plazaLow = low(mats.plaza);
  mats.parkingLow = low(mats.parking);
  mats.wood.polygonOffset = true;
  mats.wood.polygonOffsetFactor = -1;
  mats.wood.polygonOffsetUnits = -3;

  // raised-block lookup (for ground / path heights)
  const raisedBlocks = blocks.filter((b) => b.kind !== 'outer' && b.kind !== 'water').map((b) => ({ b, bb: polyBounds(b.prop) }));
  const raisedAt = (x, z) => raisedBlocks.some(({ b, bb }) => x >= bb.minX && x <= bb.maxX && z >= bb.minZ && z <= bb.maxZ && pointInPoly(x, z, b.prop) && !b.holes.some((h) => pointInPoly(x, z, h)));

  // --- geometry ---
  const bat = new Batcher(q.drawDistance > 1500 ? 700 : 500);
  const streetInfo = buildStreets(g, { blocks }, bat, { districtAt, mats, quality: q });
  onProgress(0.35);
  await tick();
  const bridgeInfo = buildBridges(g, bat, { isWater });
  const siteRects = [...LANDMARKS, ...sites].map(footprintRect);
  const groundInfo = buildGround({ bat, blocks, parks: PARKS, water: WATER, raisedAt, quality: q, ramps: RAMPS, decks: bridgeInfo.decks, sites: siteRects });
  // band streets in large chunks of their own (seen from far off: always drawn, frustum-culled); its tree
  // masses in chunks drawn out to TREE_MASS_RANGE from the camera (past that the haze has them)
  const obat = new Batcher(3000), tbat = new Batcher(TREE_MASS_CHUNK);
  addOutskirtGeometry(obat, outskirts, tbat);
  onProgress(0.5);
  await tick();
  const ped = buildPedGraph(g, streetInfo, bridgeInfo, groundInfo);
  const slots = buildSlots(g, streetInfo, bridgeInfo, { districtAt, isWater, blocks, parks: PARKS, groundInfo, lots, bat });
  mats.setLeafCanopy([...slots.tree, ...slots.parkTree]);
  const trail = buildFreedomTrail(ped, FREEDOM_TRAIL, bat);
  onProgress(0.6);
  await tick();

  // --- classification raster (0.5 m) for groundHeight / isWalkable / surfaceAt ---
  const raster = buildRaster(g, bat, lots, siteRects);
  for (const R of groundInfo.ramps) {
    const P = (o, u) => ({ x: R.bank.x + R.d.x * u + R.nrm.x * o, z: R.bank.z + R.d.z * u + R.nrm.z * o });
    raster.orPoly([P(-R.w / 2, 0), P(R.w / 2, 0), P(R.w / 2, R.len), P(-R.w / 2, R.len)], F_BRIDGE);
  }
  onProgress(0.7);
  await tick();

  // --- physics ---
  const bodies = [];
  const base = groundInfo.colliders.base;
  bodies.push(addStaticTrimesh(ctx.physics, base.pos, base.idx));
  const cp = [], ci = [];
  for (const b of bat.buckets.values()) {
    const mk = b.matKey.split(':')[0];
    if (!COLLIDE_MATS.has(mk) || isApron(b.matKey)) continue;
    const off = cp.length / 3;
    for (let i = 0; i < b.pos.length; i++) cp.push(b.pos[i]);
    for (let i = 0; i < b.idx.length; i++) ci.push(b.idx[i] + off);
  }
  if (ci.length) bodies.push(addStaticTrimesh(ctx.physics, new Float32Array(cp), new Uint32Array(ci)));
  if (bridgeInfo.collider.idx.length) bodies.push(addStaticTrimesh(ctx.physics, bridgeInfo.collider.pos, bridgeInfo.collider.idx));
  // campus railings: one flat panel per bay between the piers (ground.js campusFence)
  const fence = groundInfo.colliders.fence;
  if (fence && fence.idx.length) bodies.push(addStaticTrimesh(ctx.physics, new Float32Array(fence.pos), new Uint32Array(fence.idx)));
  bodies.push(addStaticBox(ctx.physics, { x: (INNER.minX + INNER.maxX) / 2, y: BED_Y - 0.5, z: (INNER.minZ + INNER.maxZ) / 2 }, { x: (INNER.maxX - INNER.minX) / 2, y: 0.5, z: (INNER.maxZ - INNER.minZ) / 2 }));
  // shallow pond basins: a floor at the visible bed (the box sits under the surrounding ground)
  for (const pb of groundInfo.pondBeds) bodies.push(addStaticBox(ctx.physics, { x: pb.x, y: POND_BED_Y - 0.5, z: pb.z }, { x: pb.hx, y: 0.5, z: pb.hz }));
  const colliderTris = ci.length / 3 + base.idx.length / 3 + bridgeInfo.collider.idx.length / 3 + (fence ? fence.idx.length / 3 : 0);
  onProgress(0.8);
  await tick();

  // --- meshes ---
  const group = new THREE.Group();
  group.name = 'layout';
  const meshes = bat.build(mats, {
    castShadow: new Set(['curb', 'barrier', 'bridgeConcrete', 'wall', 'timber', 'campusWall']),
    renderOrder: { marks: 1, decal: 2, trail: 2 },
  });
  for (const m of meshes) {
    const k = m.name.split(':')[1];
    if (k === 'groundBase' || k === 'terrain' || k === 'riverbed') m.userData.always = true;
    if (k === 'terrain' || k === 'riverbed') m.receiveShadow = k !== 'terrain';
    if (k === 'curb') m.userData.shadowClass = 'lowsun'; // [perf] curbs cast only under a low sun (sky.js)
    group.add(m);
  }
  // [perf] the band's streets and tree masses: one BatchedMesh per material (one multi-draw instead of
  // a call per chunk); the streets are always drawn, the tree masses out to TREE_MASS_RANGE
  const band = [];
  for (const [list, cull] of [[obat.build(mats), null], [tbat.build(mats), { chunk: tbat.chunk, range: TREE_MASS_RANGE }]]) {
    for (const [k, same] of groupBy(list, (m) => m.name.split(':')[1])) {
      const bm = bandBatch(same, `layout:${k}:band`, cull);
      band.push(bm);
      group.add(bm);
    }
  }
  scene.add(group);

  // --- placeholder buildings (removed by the buildings module) ---
  const placeholderGroup = new THREE.Group();
  placeholderGroup.name = 'placeholder-buildings';
  const placeholderBodies = [];
  const byStyle = new Map();
  for (const lot of lots) {
    const h = lot.floors * 3.4;
    const m = new THREE.Matrix4().makeRotationY(lot.yaw).setPosition(lot.center.x, CURB, lot.center.z);
    const geo = new THREE.BoxGeometry(lot.width, h, lot.depth).translate(0, h / 2, 0).applyMatrix4(m);
    if (!byStyle.has(lot.style)) byStyle.set(lot.style, []);
    byStyle.get(lot.style).push(geo);
    placeholderBodies.push(addStaticBox(ctx.physics, { x: lot.center.x, y: CURB + h / 2, z: lot.center.z }, { x: lot.width / 2, y: h / 2, z: lot.depth / 2 }, lot.yaw));
  }
  const phMats = [];
  for (const [style, geos] of byStyle) {
    const mat = new THREE.MeshStandardMaterial({ color: DISTRICT_TINT[style] || 0x999999, roughness: 0.85 });
    phMats.push(mat);
    const mesh = new THREE.Mesh(mergeGeometries(geos), mat);
    for (const gg of geos) gg.dispose();
    mesh.castShadow = true;
    mesh.receiveShadow = true;
    placeholderGroup.add(mesh);
  }
  scene.add(placeholderGroup);
  // placeholder masses on the band's lots (removeOutskirtMasses: the buildings module may replace them);
  // the ones a car can reach (inside the bounds) are solid
  const outskirtGroup = new THREE.Group();
  outskirtGroup.name = 'outskirt-masses';
  const massChunks = buildOutskirtMasses(outskirts, mats.outskirtMass, BAND_MASS_CHUNK);
  const massMeshes = massChunks.length ? [bandBatch(massChunks, 'layout:outskirtMass:band', { chunk: BAND_MASS_CHUNK, range: BAND_MASS_RANGE })] : [];
  for (const m of massMeshes) outskirtGroup.add(m);
  scene.add(outskirtGroup);
  const outskirtBodies = [];
  const WB = WORLD_BOUNDS;
  for (const l of outskirts.lots) {
    if (l.center.x < WB.minX - 60 || l.center.x > WB.maxX + 60 || l.center.z < WB.minZ - 60 || l.center.z > WB.maxZ + 60) continue;
    const h = l.floors * 3.1;
    outskirtBodies.push(addStaticBox(ctx.physics, { x: l.center.x, y: h / 2, z: l.center.z }, { x: l.width / 2, y: h / 2, z: l.depth / 2 }, l.yaw));
  }
  onProgress(1);

  // --- queries ---
  const decks = [
    ...bridgeInfo.decks,
    ...groundInfo.footbridges.map((f) => ({ pts: f.pts, ys: f.ys, hw: f.hw, swL: 0, swR: 0, surface: 'wood', footbridge: true })),
    ...groundInfo.ramps.map((R) => ({ pts: [R.bank, R.end], ys: [0, -R.drop], hw: R.w / 2, swL: 0, swR: 0, surface: 'granite', ramp: R.id })),
  ];
  // [perf] bounding box of each deck grown by its reach: groundHeight() runs many times per frame
  // (peds, cars, player) and the closest-point search allocated for every deck in the city
  for (const d of decks) {
    const lim = d.hw + Math.max(d.swL, d.swR) + 0.6;
    let x0 = Infinity, x1 = -Infinity, z0 = Infinity, z1 = -Infinity;
    for (const p of d.pts) {
      x0 = Math.min(x0, p.x);
      x1 = Math.max(x1, p.x);
      z0 = Math.min(z0, p.z);
      z1 = Math.max(z1, p.z);
    }
    d.bb = [x0 - lim, x1 + lim, z0 - lim, z1 + lim];
  }
  // [perf] the result is a shared scratch object (callers read it at once): no garbage per query
  const _deckHit = { y: 0, walk: false, dist: 0, edge: undefined, surface: undefined }, _cp = {};
  const deckAt = (x, z) => {
    let best = null;
    for (const d of decks) {
      const bb = d.bb;
      if (x < bb[0] || x > bb[1] || z < bb[2] || z > bb[3]) continue; // farther than lim: cannot match
      const c = closestOnPolylineInto(d.pts, x, z, _cp);
      const lim = d.hw + Math.max(d.swL, d.swR) + 0.6;
      if (c.d > lim || (best && c.d > best.dist)) continue;
      const y = d.ys[c.i] + (d.ys[Math.min(d.ys.length - 1, c.i + 1)] - d.ys[c.i]) * c.t;
      best = _deckHit;
      best.y = c.d > d.hw ? y + CURB : y;
      best.walk = c.d > d.hw;
      best.dist = c.d;
      best.edge = d.edge;
      best.surface = d.surface;
    }
    return best;
  };
  const groundHeight = (x, z, yHint) => {
    const c = raster.at(x, z);
    if (c & F_BRIDGE) {
      const d = deckAt(x, z);
      if (d && (yHint === undefined || yHint > d.y - 2.5)) return d.y;
    }
    switch (c & 7) {
      case C_RAISED:
        return CURB;
      case C_TRACK:
        return TRAM_BED_Y;
      case C_WATER:
        return WATER_Y;
      case C_POND:
        return POND_Y;
      default:
        return 0;
    }
  };
  /** Surface material for audio: 'asphalt'|'brick'|'cobble'|'granite'|'grass'|'water'|'wood'. */
  const surfaceAt = (x, z, yHint) => {
    const c = raster.at(x, z);
    if (c & F_BRIDGE) {
      const d = deckAt(x, z);
      if (d && (yHint === undefined || yHint > d.y - 2.5)) return d.walk ? 'granite' : d.surface || 'asphalt';
    }
    const k = c & 7;
    if (k === C_WATER || k === C_POND) return 'water';
    return SURFACES[c >> 5];
  };
  // Building-lot flags: until the buildings exist the whole lot counts; once they do, only the ground
  // each building really stands on (its footprint after any setback off the street, plus the stoop /
  // pier strip in front), so a set-back facade leaves its apron paving walkable as part of the walk.
  // FRONT_NEED / TOWER_STYLES are the front strip and pier margin of buildings/lots.js
  // fitToCorridors, imported so the two cannot drift apart (a style missing there takes 0.6 m).
  let lotsRefined = false;
  const refineLots = () => {
    const plans = ctx.buildings?.plans;
    if (!plans || !plans.length) return;
    lotsRefined = true;
    const polys = [];
    for (const p of plans) {
      const f = p.fp;
      if (!f || !(f.width > 0) || !(f.depth > 0)) continue;
      const need = FRONT_NEED[f.style] ?? 0.6, m = TOWER_STYLES.has(f.style) ? 0.45 : 0.12;
      const P = (u, v) => ({ x: f.ox + f.rx * u - f.nx * v, z: f.oz + f.rz * u - f.nz * v });
      polys.push([P(-m, -need), P(f.width + m, -need), P(f.width + m, f.depth + m), P(-m, f.depth + m)]);
    }
    // only ever narrows the lot flags: a stoop strip or tower pier margin never claims the public walk
    raster.narrowFlag(F_LOT, polys);
  };
  const lotAt = (x, z) => {
    if (!lotsRefined) refineLots();
    return raster.at(x, z);
  };
  /** Coarse class: 'road'|'sidewalk'|'tram'|'water'|'pond'|'bridge'|'ground'|'lot'. */
  const groundClassAt = (x, z) => {
    const c = lotAt(x, z);
    if (c & F_BRIDGE) return 'bridge';
    if (c & F_LOT) return 'lot';
    return ['ground', 'road', 'sidewalk', 'water', 'pond', 'tram', 'ground', 'ground'][c & 7];
  };
  const isWalkable = (x, z) => {
    const c = lotAt(x, z);
    if (c & F_BRIDGE) return true;
    const k = c & 7;
    return k !== C_WATER && k !== C_POND && !(c & F_LOT);
  };

  // --- per-frame: wetness + chunk distance culling ---
  let acc = 1;
  const camPos = new THREE.Vector3();
  const chunk = bat.chunk;
  // the band's chunks: drawn within their range of the camera. Its height counts four times over: from
  // an aerial view the whole band is in sight, and a range arc would cut the woods off and leave the
  // band's bare street grids standing in an empty field
  const ranged = (bm) => {
    const { slots, cull: c } = bm.userData.band;
    if (!c) return;
    const reach = c.range + c.chunk * 0.71 + Math.max(0, camPos.y) * 4;
    for (const s of slots) bm.setVisibleAt(s.iid, Math.hypot((s.cx + 0.5) * c.chunk - camPos.x, (s.cz + 0.5) * c.chunk - camPos.z) < reach);
  };
  // tram portals: once transit is up, the street is opened over each portal's trough (the openings
  // its cut shader is given, ctx.transit.materials.U uPortA / uPortB), so the ramp and the tunnel
  // mouth are seen through a real hole in the roadway, tram bed, curbs and the ground under them
  let portalsCut = false;
  const cutPortals = () => {
    portalsCut = true;
    const U = ctx.transit.materials?.U;
    if (!U?.uPortA || !U?.uPortB) return;
    const rects = [];
    for (let k = 0; k < U.uPortB.value.length; k++) {
      const A = U.uPortA.value[k], B = U.uPortB.value[k];
      if (B.w > 0.5 && B.x > 0 && B.y > 0) rects.push({ cx: A.x, cz: A.y, dx: A.z, dz: A.w, halfAlong: B.x, halfAcross: B.y });
    }
    if (rects.length) cutRects(meshes, rects, BED_Y - 0.5, 1.2);
  };
  const update = (dt) => {
    mats.wetUniform.value = ctx.weather?.wetness ?? 0;
    if (!portalsCut && ctx.transit) cutPortals();
    acc += dt;
    if (acc < 0.25) return;
    acc = 0;
    const cam = ctx.engine.camera;
    if (!cam) return;
    cam.getWorldPosition(camPos);
    const lim = (q.drawDistance || 1200) + chunk * 0.75;
    for (const m of massMeshes) ranged(m);
    for (const m of band) ranged(m);
    for (const m of meshes) {
      if (m.userData.always) continue;
      const { cx, cz } = m.userData.chunk;
      const dx = (cx + 0.5) * chunk - camPos.x, dz = (cz + 0.5) * chunk - camPos.z;
      m.visible = Math.hypot(dx, dz) < lim + Math.max(0, camPos.y);
    }
  };

  const stats = { buildMs: Math.round(performance.now() - t0), meshes: meshes.length, triangles: [...meshes, ...band].reduce((s, m) => s + m.geometry.index.count / 3, 0), colliderTris, nodes: g.nodes.length, edges: g.edges.length, lanes: g.lanes.length, lots: lots.length, blocks: blocks.length, trail: Math.round(trail.length), outskirts: outskirts.stats };
  if (ctx.debug || /[?&]debug/.test(globalThis.location?.search || '')) console.info('[layout] world built', stats);

  const sidewalks = ped.links;
  sidewalks.nodes = ped.nodes;
  const roadGraph = { nodes: g.nodes, edges: g.edges, lanes: g.lanes, signalState: (nodeId, t) => signalState(g, nodeId, t) };

  return {
    roadGraph,
    lanes: g.lanes,
    blocks,
    lots,
    sidewalks,
    pedGraph: ped,
    slots,
    streetInfo: { tramways: streetInfo.tramways },
    parks: PARKS,
    water: { polys: WATER, loops: groundInfo.loops, level: WATER_Y, pondLevel: POND_Y, bedLevel: BED_Y, pondBedLevel: POND_BED_Y },
    waterLevel: WATER_Y,
    pondLevel: POND_Y,
    freedomTrail: trail,
    materials: mats,
    stats,
    districtAt,
    isWater,
    isWalkable,
    groundHeight,
    surfaceAt,
    groundClassAt,
    riverbedLevel: BED_Y,
    ramps: groundInfo.ramps,
    placeholderBuildings: placeholderGroup,
    // the world-edge band: building footprints (lots), tree masses and streets beyond the built city
    // perf s10: lots and trees are for the load only: core/perf/plandrop.js empties them at the end of boot
    // (~8 MB; every reader today runs during the world build). A reader in play must remove that drop.
    outskirts: { lots: outskirts.lots, trees: outskirts.trees, streets: outskirts.streets, masses: outskirtGroup },
    /**
     * Opens the street over below-grade openings (a tram portal's trough): rects as transit/track.js
     * `portal` ({ cx, cz, dx, dz, halfAlong, halfAcross }). Every layout surface from the riverbed
     * plane up to street furniture height (roadway, tram bed, curbs, markings, the ground base and
     * riverbed under them) is cut exactly to each rectangle; the physics floor and the ground raster
     * stay as they were. The transit portals are cut by update() on its own. Returns the triangles
     * removed or split.
     */
    cutOpenings(rects) {
      return cutRects(meshes, rects, BED_Y - 0.5, 1.2);
    },
    removeOutskirtMasses() {
      scene.remove(outskirtGroup);
      massMeshes.length = 0;
      outskirtGroup.traverse((o) => (o.isBatchedMesh ? o.dispose() : o.geometry?.dispose()));
      for (const b of outskirtBodies) ctx.physics.world.removeRigidBody(b);
      outskirtBodies.length = 0;
    },
    removePlaceholderBuildings() {
      scene.remove(placeholderGroup);
      placeholderGroup.traverse((o) => o.geometry?.dispose());
      for (const m of phMats) m.dispose();
      for (const b of placeholderBodies) ctx.physics.world.removeRigidBody(b);
      placeholderBodies.length = 0;
      for (const lot of lots) lot.placeholder = false;
    },
    update,
    dispose() {
      scene.remove(group);
      for (const m of meshes) m.geometry.dispose();
      for (const m of band) m.dispose();
      mats.dispose();
      for (const k of ['grassLow', 'plazaLow', 'parkingLow']) mats[k].dispose();
      for (const b of bodies) ctx.physics.world.removeRigidBody(b);
      this.removePlaceholderBuildings();
    },
  };
}
