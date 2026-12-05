import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { ROADS, ROAD_TYPES, DISTRICTS, PARKS, WATER, WORLD_BOUNDS, LANDMARKS } from './mapdata.js';
import { pointInPoly, offsetPolyline, polylineLength, samplePolyline, segIntersect } from './geom.js';
import { addStaticBox } from '../core/physics.js';
import { RNG } from '../core/rng.js';

// PLACEHOLDER world builder. Each block below is replaced by a specialist module:
//   roads/sidewalks  -> world/roads.js         (city layout agent)
//   buildings        -> world/buildings/*      (buildings agent)
//   landmarks        -> world/landmarks/*      (landmarks agent)
//   parks/trees      -> world/vegetation.js    (atmosphere agent)
//   water            -> world/water.js         (atmosphere agent)
// Contract: buildWorld(ctx, onProgress) resolves to ctx.world =
//   { roadGraph?, blocks?, isWalkable(x,z), groundHeight(x,z), districtAt(x,z), colliders..., update?(dt) }

const DISTRICT_TINT = {
  brownstone: 0x8a5a44,
  highrise: 0x9aa3ad,
  brick_commercial: 0x8d4a3a,
  federal_brick: 0x9b4b37,
  midrise_modern: 0xb8b4aa,
  classic_commercial: 0xb3a58f,
  skyscraper: 0x7f8c99,
  civic: 0xa39a8c,
  tenement: 0x8f5440,
  glass_modern: 0x86a0b5,
  campus: 0xc2b8a3,
};

export function districtAt(x, z) {
  for (const d of DISTRICTS) if (pointInPoly(x, z, d.poly)) return d;
  return null;
}

function flatShape(poly, y) {
  const shape = new THREE.Shape(poly.map((p) => new THREE.Vector2(p.x, -p.z)));
  const g = new THREE.ShapeGeometry(shape);
  g.rotateX(-Math.PI / 2);
  g.translate(0, y, 0);
  return g;
}

function ribbon(pts, width, y) {
  const L = offsetPolyline(pts, -width / 2), R = offsetPolyline(pts, width / 2);
  const pos = [], idx = [];
  for (let i = 0; i < pts.length; i++) {
    pos.push(L[i].x, y, L[i].z, R[i].x, y, R[i].z);
    if (i > 0) {
      const a = (i - 1) * 2;
      idx.push(a, a + 2, a + 1, a + 1, a + 2, a + 3);
    }
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setIndex(idx);
  g.computeVertexNormals();
  return g;
}

export async function buildWorld(ctx, onProgress = () => {}) {
  const { scene } = ctx.engine;
  const rng = new RNG('boston-placeholder');
  const W = WORLD_BOUNDS;

  // Ground
  const ground = new THREE.Mesh(
    new THREE.PlaneGeometry(W.maxX - W.minX + 2000, W.maxZ - W.minZ + 2000),
    new THREE.MeshStandardMaterial({ color: 0x6f6a5f, roughness: 1 }),
  );
  ground.rotation.x = -Math.PI / 2;
  ground.position.set((W.minX + W.maxX) / 2, 0, (W.minZ + W.maxZ) / 2);
  ground.receiveShadow = true;
  scene.add(ground);
  addStaticBox(ctx.physics, { x: ground.position.x, y: -0.5, z: ground.position.z }, { x: 4000, y: 0.5, z: 4000 });
  onProgress(0.1);

  // Water & parks
  const waterGeo = mergeGeometries(WATER.map((w) => flatShape(w.poly, 0.03)));
  const water = new THREE.Mesh(waterGeo, new THREE.MeshStandardMaterial({ color: 0x2a4d66, roughness: 0.15, metalness: 0.1 }));
  water.receiveShadow = true;
  scene.add(water);
  const parkGeo = mergeGeometries(PARKS.filter((p) => p.kind !== 'plaza').map((p) => flatShape(p.poly, 0.02)));
  const parks = new THREE.Mesh(parkGeo, new THREE.MeshStandardMaterial({ color: 0x4f6b35, roughness: 1 }));
  parks.receiveShadow = true;
  scene.add(parks);
  const plazaGeo = mergeGeometries(PARKS.filter((p) => p.kind === 'plaza').map((p) => flatShape(p.poly, 0.025)));
  const plazas = new THREE.Mesh(plazaGeo, new THREE.MeshStandardMaterial({ color: 0xa69d90, roughness: 0.9 }));
  plazas.receiveShadow = true;
  scene.add(plazas);
  onProgress(0.2);

  // Roads + sidewalks
  const roadGeos = [], walkGeos = [];
  for (const r of ROADS) {
    const t = ROAD_TYPES[r.type];
    const y = r.bridge ? r.bridge.deck : 0.05;
    roadGeos.push(ribbon(r.pts, t.width, y));
    if (t.sidewalk) walkGeos.push(ribbon(r.pts, t.width + t.sidewalk * 2, y - 0.01 + 0.12));
  }
  const roads = new THREE.Mesh(mergeGeometries(roadGeos), new THREE.MeshStandardMaterial({ color: 0x2f3134, roughness: 0.92 }));
  roads.receiveShadow = true;
  roads.position.y = 0.06;
  const walks = new THREE.Mesh(mergeGeometries(walkGeos), new THREE.MeshStandardMaterial({ color: 0x9c978e, roughness: 0.95 }));
  walks.receiveShadow = true;
  scene.add(roads, walks);
  onProgress(0.35);

  // Occupancy grid (4 m cells) for placeholder building placement
  const CELL = 4;
  const gw = Math.ceil((W.maxX - W.minX) / CELL), gh = Math.ceil((W.maxZ - W.minZ) / CELL);
  const occ = new Uint8Array(gw * gh);
  const cellOf = (x, z) => {
    const i = Math.floor((x - W.minX) / CELL), j = Math.floor((z - W.minZ) / CELL);
    return i < 0 || j < 0 || i >= gw || j >= gh ? -1 : j * gw + i;
  };
  const mark = (x, z) => {
    const c = cellOf(x, z);
    if (c >= 0) occ[c] = 1;
  };
  for (const r of ROADS) {
    const t = ROAD_TYPES[r.type];
    const half = t.width / 2 + t.sidewalk - 0.5;
    const L = polylineLength(r.pts);
    for (let s = 0; s <= L; s += CELL * 0.5) {
      const p = samplePolyline(r.pts, s);
      for (let o = -half; o <= half; o += CELL * 0.5) mark(p.x - p.tz * o, p.z + p.tx * o);
    }
  }
  const blocked = (x, z) => {
    const c = cellOf(x, z);
    if (c < 0 || occ[c]) return true;
    for (const w of WATER) if (pointInPoly(x, z, w.poly)) return true;
    for (const p of PARKS) if (pointInPoly(x, z, p.poly)) return true;
    for (const l of LANDMARKS) {
      const fp = l.footprint || { w: 50, d: 50 };
      if (Math.abs(x - l.pos.x) < fp.w / 2 + 4 && Math.abs(z - l.pos.z) < fp.d / 2 + 4) return true;
    }
    return false;
  };
  const isWater = (x, z) => WATER.some((w) => pointInPoly(x, z, w.poly));

  // Placeholder lots: rectangles fronting each street. Format matches ARCHITECTURE.md:
  //   { poly:[4 x {x,z}], front:{a,b}, district, style, floors, width, depth, yaw }
  const lots = [];
  for (const r of ROADS) {
    if (r.bridge || r.type === 'highway') continue;
    const t = ROAD_TYPES[r.type];
    const L = polylineLength(r.pts);
    for (const side of [-1, 1]) {
      let s = 6;
      while (s < L - 6) {
        const p = samplePolyline(r.pts, s);
        const w = rng.float(9, 18);
        const depth = rng.float(14, 26);
        const setback = t.width / 2 + t.sidewalk + 1.5;
        const off = side * (setback + depth / 2);
        const cx = p.x - p.tz * off, cz = p.z + p.tx * off;
        const d = districtAt(cx, cz);
        let ok = !!d;
        const nx = -p.tz, nz = p.tx;
        if (ok) {
          for (const [a, b] of [[0, 0], [-0.5, -0.5], [0.5, -0.5], [-0.5, 0.5], [0.5, 0.5]]) {
            const qx = cx + p.tx * a * w + nx * b * depth, qz = cz + p.tz * a * w + nz * b * depth;
            if (blocked(qx, qz)) {
              ok = false;
              break;
            }
          }
        }
        if (ok) {
          const [f0, f1] = d.floors;
          const corner = (a, b) => ({ x: cx + p.tx * a * w + nx * b * depth, z: cz + p.tz * a * w + nz * b * depth });
          // front edge = the side facing the street (b = -side * 0.5)
          const fb = -side * 0.5;
          lots.push({
            poly: [corner(-0.5, -0.5), corner(0.5, -0.5), corner(0.5, 0.5), corner(-0.5, 0.5)],
            front: { a: corner(-0.5, fb), b: corner(0.5, fb) },
            center: { x: cx, z: cz },
            width: w - 0.4,
            depth,
            yaw: Math.atan2(p.tx, p.tz) - Math.PI / 2 + (side > 0 ? Math.PI : 0), // facade normal faces the street
            district: d.id,
            style: d.style,
            floors: rng.int(f0, f1),
            street: r.name,
          });
          for (let a = -0.5; a <= 0.5; a += 0.25) for (let b = -0.5; b <= 0.5; b += 0.25) mark(cx + p.tx * a * w + nx * b * depth, cz + p.tz * a * w + nz * b * depth);
        }
        s += w;
      }
    }
  }

  // Placeholder buildings (boxes) from the lots — removed by the buildings module via
  // ctx.world.removePlaceholderBuildings() once real buildings are generated.
  const placeholderGroup = new THREE.Group();
  placeholderGroup.name = 'placeholder-buildings';
  const placeholderBodies = [];
  const byStyle = new Map();
  for (const lot of lots) {
    const h = lot.floors * 3.4;
    const m = new THREE.Matrix4().makeRotationY(lot.yaw).setPosition(lot.center.x, 0, lot.center.z);
    const geo = new THREE.BoxGeometry(lot.width, h, lot.depth).translate(0, h / 2, 0).applyMatrix4(m);
    if (!byStyle.has(lot.style)) byStyle.set(lot.style, []);
    byStyle.get(lot.style).push(geo);
    placeholderBodies.push(addStaticBox(ctx.physics, { x: lot.center.x, y: h / 2, z: lot.center.z }, { x: lot.width / 2, y: h / 2, z: lot.depth / 2 }, lot.yaw));
  }
  for (const [style, geos] of byStyle) {
    const mesh = new THREE.Mesh(mergeGeometries(geos), new THREE.MeshStandardMaterial({ color: DISTRICT_TINT[style] || 0x999999, roughness: 0.85 }));
    mesh.castShadow = true;
    mesh.receiveShadow = true;
    placeholderGroup.add(mesh);
  }
  scene.add(placeholderGroup);

  // Placeholder driving lanes (right-hand traffic), sidewalks and furniture slots.
  const lanes = [];
  const sidewalks = [];
  const slots = { lamp: [], tree: [], hydrant: [], bench: [], signal: [], sign: [], bin: [], meter: [], bikeDock: [] };
  for (const r of ROADS) {
    const t = ROAD_TYPES[r.type];
    const y = r.bridge ? r.bridge.deck + 0.06 : 0.06;
    const perDir = Math.max(1, Math.floor(t.lanes / 2));
    const laneW = (t.width - (t.median || 0)) / Math.max(2, t.lanes);
    for (let k = 0; k < perDir; k++) {
      const off = (t.median || 0) / 2 + laneW * (k + 0.5);
      const fwd = offsetPolyline(r.pts, off).map((q) => ({ ...q, y }));
      lanes.push({ id: lanes.length, road: r.name, dir: 1, offset: off, pts: fwd, next: [], speed: t.speed });
      if (!r.oneway) {
        const back = offsetPolyline([...r.pts].reverse(), off).map((q) => ({ ...q, y }));
        lanes.push({ id: lanes.length, road: r.name, dir: -1, offset: off, pts: back, next: [], speed: t.speed });
      }
    }
    if (!t.sidewalk) continue;
    const L = polylineLength(r.pts);
    for (const side of [-1, 1]) {
      const swOff = side * (t.width / 2 + t.sidewalk / 2);
      sidewalks.push({ road: r.name, pts: offsetPolyline(r.pts, swOff), width: t.sidewalk, y: r.bridge ? r.bridge.deck : 0.15 });
      if (r.bridge) continue;
      const curbOff = side * (t.width / 2 + 0.6);
      let i = 0;
      for (let s = 8 + (side > 0 ? 12 : 0); s < L - 8; s += 12, i++) {
        const p = samplePolyline(r.pts, s);
        const x = p.x - p.tz * curbOff, z = p.z + p.tx * curbOff;
        if (blockedForProps(x, z)) continue;
        const rot = Math.atan2(p.tx, p.tz) + (side > 0 ? -Math.PI / 2 : Math.PI / 2); // faces the road
        if (i % 2 === 0) slots.lamp.push({ x, z, rot });
        else slots.tree.push({ x: p.x - p.tz * (curbOff + side * 0.4), z: p.z + p.tx * (curbOff + side * 0.4), rot });
        if (i % 9 === 4) slots.hydrant.push({ x, z, rot });
        if (i % 7 === 3) slots.bin.push({ x, z, rot });
        if (i % 11 === 6) slots.bench.push({ x, z, rot });
        if (i % 5 === 1 && t.lanes >= 2) slots.meter.push({ x, z, rot });
      }
    }
  }
  function blockedForProps(x, z) {
    return isWater(x, z) || x < W.minX || x > W.maxX || z < W.minZ || z > W.maxZ;
  }
  // Connect lanes end -> start by proximity (crude intersections) and drop signals at crossings.
  for (const a of lanes) {
    const end = a.pts[a.pts.length - 1];
    for (const b of lanes) {
      if (a === b || b.road === a.road) continue;
      const st = b.pts[0];
      if (Math.hypot(st.x - end.x, st.z - end.z) < 25) a.next.push(b.id);
    }
  }
  for (let i = 0; i < ROADS.length; i++) {
    for (let j = i + 1; j < ROADS.length; j++) {
      const A = ROADS[i], B = ROADS[j];
      if (A.bridge || B.bridge || A.type === 'highway' || B.type === 'highway' || A.type === 'lane' || B.type === 'lane') continue;
      for (let a = 1; a < A.pts.length; a++) {
        for (let b = 1; b < B.pts.length; b++) {
          const hit = segIntersect(A.pts[a - 1], A.pts[a], B.pts[b - 1], B.pts[b]);
          if (!hit) continue;
          const ta = ROAD_TYPES[A.type], tb = ROAD_TYPES[B.type];
          const ox = tb.width / 2 + 1.2, oz = ta.width / 2 + 1.2;
          for (const [sx, sz] of [[1, 1], [-1, 1], [1, -1], [-1, -1]]) slots.signal.push({ x: hit.x + sx * ox, z: hit.z + sz * oz, rot: 0, roads: [A.name, B.name] });
        }
      }
    }
  }

  onProgress(1);

  return {
    lots,
    lanes,
    roadGraph: { nodes: [], edges: [], lanes },
    sidewalks,
    slots,
    districtAt,
    isWater,
    groundHeight: () => 0,
    isWalkable: (x, z) => !blocked(x, z),
    placeholderBuildings: placeholderGroup,
    removePlaceholderBuildings() {
      scene.remove(placeholderGroup);
      placeholderGroup.traverse((o) => o.geometry?.dispose());
      for (const b of placeholderBodies) ctx.physics.world.removeRigidBody(b);
      placeholderBodies.length = 0;
    },
  };
}
