import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { ROADS, ROAD_TYPES, DISTRICTS, PARKS, WATER, LANDMARKS, FREEDOM_TRAIL } from './mapdata.js';
import { pointInPoly, polyBounds, closestOnPolyline } from './geom.js';
import { addStaticBox, addStaticTrimesh } from '../core/physics.js';
import { buildRoadGraph, computeJunctions, assignSignals, buildLanes, signalState } from './roads.js';
import { buildBlocks, districtOf } from './blocks.js';
import { createMaterials } from './roadsMaterials.js';
import { Batcher, buildStreets, planCrosswalks, CURB } from './roadsMesh.js';
import { buildGround, WATER_Y, BED_Y, INNER } from './ground.js';
import { buildBridges } from './roadsBridges.js';
import { buildPedGraph, buildSlots, buildFreedomTrail } from './roadsPed.js';

// City layout: road graph -> junction geometry -> blocks & lots -> street surfaces, sidewalks,
// curbs, markings, bridges, ground and water cut, pedestrian network, furniture slots.
//
// Contract: buildWorld(ctx, onProgress) resolves to ctx.world = {
//   roadGraph {nodes, edges, lanes, signalState(nodeId, t)}, lanes, blocks, lots, sidewalks (ped links,
//   .nodes = ped nodes), pedGraph, slots, parks, water {polys, loops, level, pondLevel}, waterLevel,
//   pondLevel, freedomTrail, districtAt, isWater, isWalkable, groundHeight(x, z, yHint?), surfaceAt,
//   placeholderBuildings, removePlaceholderBuildings(), update(dt), dispose() }

export const POND_Y = -0.3;
const PONDS = new Set(['lagoon', 'frogpond']);

export function districtAt(x, z) {
  return districtOf(DISTRICTS, x, z);
}

const DISTRICT_TINT = {
  brownstone: 0x8a5a44, highrise: 0x9aa3ad, brick_commercial: 0x8d4a3a, federal_brick: 0x9b4b37, midrise_modern: 0xb8b4aa,
  classic_commercial: 0xb3a58f, skyscraper: 0x7f8c99, civic: 0xa39a8c, tenement: 0x8f5440, glass_modern: 0x86a0b5, campus: 0xc2b8a3,
};

// raster classes (low 3 bits) + flags
const C_BASE = 0, C_ROAD = 1, C_RAISED = 2, C_WATER = 3, C_POND = 4;
const F_BRIDGE = 8, F_LOT = 16;
const ROAD_MATS = new Set(['asphalt', 'cobble']);
const RAISED_MATS = new Set(['brick', 'concrete', 'grass', 'yard', 'plaza', 'parking', 'path', 'curb']);
const COLLIDE_MATS = new Set(['brick', 'concrete', 'grass', 'yard', 'plaza', 'parking', 'path', 'curb', 'barrier', 'wall', 'bridgeConcrete']);

const tick = () => new Promise((r) => setTimeout(r, 0));

export async function buildWorld(ctx, onProgress = () => {}) {
  const t0 = performance.now();
  const { scene } = ctx.engine;
  const q = ctx.quality.settings;
  const isWater = (x, z) => WATER.some((w) => pointInPoly(x, z, w.poly));

  // --- graph + blocks ---
  const g = buildRoadGraph(ROADS, ROAD_TYPES);
  computeJunctions(g);
  assignSignals(g);
  buildLanes(g);
  planCrosswalks(g);
  for (const n of g.nodes) if (n.signal) n.signal.phase = n.signal.offset; // phase offset (s) for consumers
  const { blocks, lots } = buildBlocks(g, { districts: DISTRICTS, parks: PARKS, water: WATER, landmarks: LANDMARKS });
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

  // raised-block lookup (for ground / path heights)
  const raisedBlocks = blocks.filter((b) => b.kind !== 'outer' && b.kind !== 'water').map((b) => ({ b, bb: polyBounds(b.prop) }));
  const raisedAt = (x, z) => raisedBlocks.some(({ b, bb }) => x >= bb.minX && x <= bb.maxX && z >= bb.minZ && z <= bb.maxZ && pointInPoly(x, z, b.prop) && !b.holes.some((h) => pointInPoly(x, z, h)));

  // --- geometry ---
  const bat = new Batcher(q.drawDistance > 1500 ? 700 : 500);
  const streetInfo = buildStreets(g, { blocks }, bat, { districtAt, mats, quality: q });
  onProgress(0.35);
  await tick();
  const bridgeInfo = buildBridges(g, bat);
  const groundInfo = buildGround({ bat, blocks, parks: PARKS, water: WATER, raisedAt, quality: q });
  onProgress(0.5);
  await tick();
  const ped = buildPedGraph(g, streetInfo, bridgeInfo, groundInfo);
  const slots = buildSlots(g, streetInfo, bridgeInfo, { districtAt, isWater, blocks, parks: PARKS, groundInfo, lots, bat });
  const trail = buildFreedomTrail(ped, FREEDOM_TRAIL, bat);
  onProgress(0.6);
  await tick();

  // --- classification raster (0.5 m) for groundHeight / isWalkable / surfaceAt ---
  const raster = buildRaster(g, bat, lots);
  onProgress(0.7);
  await tick();

  // --- physics ---
  const bodies = [];
  const base = groundInfo.colliders.base;
  bodies.push(addStaticTrimesh(ctx.physics, base.pos, base.idx));
  const cp = [], ci = [];
  for (const b of bat.buckets.values()) {
    const mk = b.matKey.split(':')[0];
    if (!COLLIDE_MATS.has(mk)) continue;
    const off = cp.length / 3;
    for (let i = 0; i < b.pos.length; i++) cp.push(b.pos[i]);
    for (let i = 0; i < b.idx.length; i++) ci.push(b.idx[i] + off);
  }
  if (ci.length) bodies.push(addStaticTrimesh(ctx.physics, new Float32Array(cp), new Uint32Array(ci)));
  if (bridgeInfo.collider.idx.length) bodies.push(addStaticTrimesh(ctx.physics, bridgeInfo.collider.pos, bridgeInfo.collider.idx));
  bodies.push(addStaticBox(ctx.physics, { x: (INNER.minX + INNER.maxX) / 2, y: BED_Y - 0.5, z: (INNER.minZ + INNER.maxZ) / 2 }, { x: (INNER.maxX - INNER.minX) / 2, y: 0.5, z: (INNER.maxZ - INNER.minZ) / 2 }));
  const colliderTris = ci.length / 3 + base.idx.length / 3 + bridgeInfo.collider.idx.length / 3;
  onProgress(0.8);
  await tick();

  // --- meshes ---
  const group = new THREE.Group();
  group.name = 'layout';
  const meshes = bat.build(mats, {
    castShadow: new Set(['curb', 'barrier', 'bridgeConcrete', 'wall']),
    renderOrder: { marks: 1, decal: 2, trail: 2 },
  });
  for (const m of meshes) {
    const k = m.name.split(':')[1];
    if (k === 'groundBase' || k === 'terrain' || k === 'riverbed') m.userData.always = true;
    if (k === 'terrain' || k === 'riverbed') m.receiveShadow = k !== 'terrain';
    group.add(m);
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
  onProgress(1);

  // --- queries ---
  const decks = bridgeInfo.decks;
  const deckAt = (x, z) => {
    let best = null;
    for (const d of decks) {
      const c = closestOnPolyline(d.pts, x, z);
      const lim = d.hw + Math.max(d.swL, d.swR) + 0.6;
      if (c.d > lim || (best && c.d > best.dist)) continue;
      const y = d.ys[c.i] + (d.ys[Math.min(d.ys.length - 1, c.i + 1)] - d.ys[c.i]) * c.t;
      best = { y: c.d > d.hw ? y + CURB : y, dist: c.d, edge: d.edge };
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
      case C_WATER:
        return WATER_Y;
      case C_POND:
        return POND_Y;
      default:
        return 0;
    }
  };
  const surfaceAt = (x, z) => {
    const c = raster.at(x, z);
    if (c & F_BRIDGE) return 'bridge';
    if (c & F_LOT) return 'lot';
    return ['ground', 'road', 'sidewalk', 'water', 'pond', 'ground', 'ground', 'ground'][c & 7];
  };
  const isWalkable = (x, z) => {
    const c = raster.at(x, z);
    if (c & F_BRIDGE) return true;
    const k = c & 7;
    return k !== C_WATER && k !== C_POND && !(c & F_LOT);
  };

  // --- per-frame: wetness + chunk distance culling ---
  let acc = 1;
  const camPos = new THREE.Vector3();
  const chunk = bat.chunk;
  const update = (dt) => {
    mats.wetUniform.value = ctx.weather?.wetness ?? 0;
    acc += dt;
    if (acc < 0.25) return;
    acc = 0;
    const cam = ctx.engine.camera;
    if (!cam) return;
    cam.getWorldPosition(camPos);
    const lim = (q.drawDistance || 1200) + chunk * 0.75;
    for (const m of meshes) {
      if (m.userData.always) continue;
      const { cx, cz } = m.userData.chunk;
      const dx = (cx + 0.5) * chunk - camPos.x, dz = (cz + 0.5) * chunk - camPos.z;
      m.visible = Math.hypot(dx, dz) < lim + Math.max(0, camPos.y);
    }
  };

  const stats = { buildMs: Math.round(performance.now() - t0), meshes: meshes.length, triangles: meshes.reduce((s, m) => s + m.geometry.index.count / 3, 0), colliderTris, nodes: g.nodes.length, edges: g.edges.length, lanes: g.lanes.length, lots: lots.length, blocks: blocks.length, trail: Math.round(trail.length) };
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
    parks: PARKS,
    water: { polys: WATER, loops: groundInfo.loops, level: WATER_Y, pondLevel: POND_Y },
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
    placeholderBuildings: placeholderGroup,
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
      mats.dispose();
      for (const k of ['grassLow', 'plazaLow', 'parkingLow']) mats[k].dispose();
      for (const b of bodies) ctx.physics.world.removeRigidBody(b);
      this.removePlaceholderBuildings();
    },
  };
}

/** 0.5 m classification raster over the street network (water tested analytically outside). */
function buildRaster(g, bat, lots) {
  const RES = 0.5;
  let minX = Infinity, minZ = Infinity, maxX = -Infinity, maxZ = -Infinity;
  for (const n of g.nodes) {
    minX = Math.min(minX, n.x);
    maxX = Math.max(maxX, n.x);
    minZ = Math.min(minZ, n.z);
    maxZ = Math.max(maxZ, n.z);
  }
  minX -= 60;
  minZ -= 60;
  maxX += 60;
  maxZ += 60;
  const W = Math.ceil((maxX - minX) / RES), H = Math.ceil((maxZ - minZ) / RES);
  const data = new Uint8Array(W * H);
  const fillTri = (ax, az, bx, bz, cx, cz, val, or) => {
    const x0 = (ax - minX) / RES, z0 = (az - minZ) / RES, x1 = (bx - minX) / RES, z1 = (bz - minZ) / RES, x2 = (cx - minX) / RES, z2 = (cz - minZ) / RES;
    const jz0 = Math.max(0, Math.ceil(Math.min(z0, z1, z2) - 0.5)), jz1 = Math.min(H - 1, Math.floor(Math.max(z0, z1, z2) - 0.5));
    const E = [[x0, z0, x1, z1], [x1, z1, x2, z2], [x2, z2, x0, z0]];
    for (let j = jz0; j <= jz1; j++) {
      const zc = j + 0.5;
      let lo = Infinity, hi = -Infinity;
      for (const [ex0, ez0, ex1, ez1] of E) {
        if ((ez0 <= zc && ez1 > zc) || (ez1 <= zc && ez0 > zc)) {
          const x = ex0 + ((zc - ez0) / (ez1 - ez0)) * (ex1 - ex0);
          if (x < lo) lo = x;
          if (x > hi) hi = x;
        }
      }
      if (lo > hi) continue;
      const i0 = Math.max(0, Math.ceil(lo - 0.5)), i1 = Math.min(W - 1, Math.floor(hi - 0.5));
      if (i1 < i0) continue;
      const row = j * W;
      if (or) for (let i = i0; i <= i1; i++) data[row + i] |= val;
      else data.fill(val, row + i0, row + i1 + 1);
    }
  };
  const pass = (pred, classify) => {
    for (const b of bat.buckets.values()) {
      const mk = b.matKey.split(':')[0];
      if (!pred(mk)) continue;
      const p = b.pos, idx = b.idx;
      for (let t = 0; t < idx.length; t += 3) {
        const a = idx[t] * 3, c = idx[t + 1] * 3, d = idx[t + 2] * 3;
        // skip vertical faces
        const ux = p[c] - p[a], uz = p[c + 2] - p[a + 2], vx = p[d] - p[a], vz = p[d + 2] - p[a + 2];
        if (Math.abs(ux * vz - uz * vx) < 1e-4) continue;
        const y = (p[a + 1] + p[c + 1] + p[d + 1]) / 3;
        const r = classify(mk, y);
        if (r === null) continue;
        fillTri(p[a], p[a + 2], p[c], p[c + 2], p[d], p[d + 2], r.v, r.or);
      }
    }
  };
  pass((mk) => RAISED_MATS.has(mk), (mk, y) => (y > 0.08 && y < 0.4 ? { v: C_RAISED, or: false } : null));
  pass((mk) => ROAD_MATS.has(mk), (mk, y) => (y < 0.08 ? { v: C_ROAD, or: false } : null));
  // water polygons (scanline, even-odd); do not cover road cells (flat bridges over channels)
  for (const w of WATER) {
    const code = PONDS.has(w.id) ? C_POND : C_WATER;
    const poly = w.poly.map((p) => ({ x: (p.x - minX) / RES, z: (p.z - minZ) / RES }));
    const bb = polyBounds(poly);
    const j0 = Math.max(0, Math.ceil(bb.minZ - 0.5)), j1 = Math.min(H - 1, Math.floor(bb.maxZ - 0.5));
    for (let j = j0; j <= j1; j++) {
      const zc = j + 0.5;
      const xs = [];
      for (let i = 0, k = poly.length - 1; i < poly.length; k = i++) {
        const a = poly[k], b = poly[i];
        if ((a.z <= zc && b.z > zc) || (b.z <= zc && a.z > zc)) xs.push(a.x + ((zc - a.z) / (b.z - a.z)) * (b.x - a.x));
      }
      xs.sort((a, b) => a - b);
      const row = j * W;
      for (let k = 0; k + 1 < xs.length; k += 2) {
        const i0 = Math.max(0, Math.ceil(xs[k] - 0.5)), i1 = Math.min(W - 1, Math.floor(xs[k + 1] - 0.5));
        for (let i = i0; i <= i1; i++) if ((data[row + i] & 7) !== C_ROAD) data[row + i] = (data[row + i] & ~7) | code;
      }
    }
  }
  // bridge decks (anything raised well above the street on deck materials)
  pass((mk) => mk === 'asphalt' || mk === 'concrete', (mk, y) => (y > 0.45 ? { v: F_BRIDGE, or: true } : null));
  // building lots
  for (const lot of lots) {
    const p = lot.poly;
    for (let k = 1; k + 1 < p.length; k++) fillTri(p[0].x, p[0].z, p[k].x, p[k].z, p[k + 1].x, p[k + 1].z, F_LOT, true);
  }
  const at = (x, z) => {
    const i = Math.floor((x - minX) / RES), j = Math.floor((z - minZ) / RES);
    if (i < 0 || j < 0 || i >= W || j >= H) {
      for (const w of WATER) if (pointInPoly(x, z, w.poly)) return PONDS.has(w.id) ? C_POND : C_WATER;
      return C_BASE;
    }
    return data[j * W + i];
  };
  return { at, W, H, minX, minZ, RES, data };
}
