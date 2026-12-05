import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { ROADS, ROAD_TYPES, DISTRICTS, PARKS, WATER, WORLD_BOUNDS } from './mapdata.js';
import { pointInPoly, offsetPolyline, polylineLength, samplePolyline } from './geom.js';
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
    return false;
  };

  const byStyle = new Map();
  let count = 0;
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
        const off = side * (t.width / 2 + t.sidewalk + 1.5 + depth / 2);
        const cx = p.x - p.tz * off, cz = p.z + p.tx * off;
        const d = districtAt(cx, cz);
        let ok = !!d;
        // test footprint corners + centre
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
          const floors = rng.int(f0, f1);
          const h = floors * 3.4 + rng.float(0, 2);
          const yaw = Math.atan2(p.tx, p.tz);
          const m = new THREE.Matrix4().makeRotationY(yaw - Math.PI / 2).setPosition(cx, 0, cz);
          const geo = new THREE.BoxGeometry(w - 0.4, h, depth).translate(0, h / 2, 0).applyMatrix4(m);
          const key = d.style;
          if (!byStyle.has(key)) byStyle.set(key, []);
          byStyle.get(key).push(geo);
          addStaticBox(ctx.physics, { x: cx, y: h / 2, z: cz }, { x: (w - 0.4) / 2, y: h / 2, z: depth / 2 }, yaw - Math.PI / 2);
          for (let a = -0.5; a <= 0.5; a += 0.25) for (let b = -0.5; b <= 0.5; b += 0.25) mark(cx + p.tx * a * w + nx * b * depth, cz + p.tz * a * w + nz * b * depth);
          count++;
        }
        s += w;
      }
    }
  }
  for (const [style, geos] of byStyle) {
    const mesh = new THREE.Mesh(mergeGeometries(geos), new THREE.MeshStandardMaterial({ color: DISTRICT_TINT[style] || 0x999999, roughness: 0.85 }));
    mesh.castShadow = true;
    mesh.receiveShadow = true;
    scene.add(mesh);
  }
  onProgress(1);

  return {
    buildingCount: count,
    districtAt,
    groundHeight: () => 0,
    isWalkable: (x, z) => !blocked(x, z),
  };
}
