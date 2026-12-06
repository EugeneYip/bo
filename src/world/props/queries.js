// Fast spatial queries over the street props for other systems.
//   obstaclesNear(x, z, r, out?) -> out: static props within r of (x, z). Each entry is a circle
//       { x, z, r } or a capsule { x, z, x2, z2, r } (fences, shelters, long benches). Entries are
//       shared objects: read them, do not modify or keep them.
//   parkingBlocked(x, z, halfLen = 2.4) -> true when a car centred at (x, z) would intrude on a
//       hydrant (3 m clear each side), bus stop, bike dock or cafe zone.
//   noParkingZones: [{ x, z, r, kind }]
// Both use 8 m hash grids; a query touches only a few cells.

const CELL = 8;
const key = (i, j) => i * 100003 + j;

function makeGrid() {
  const cells = new Map();
  return {
    cells,
    insert(o, x0, z0, x1, z1) {
      for (let i = Math.floor(x0 / CELL); i <= Math.floor(x1 / CELL); i++) {
        for (let j = Math.floor(z0 / CELL); j <= Math.floor(z1 / CELL); j++) {
          const k = key(i, j);
          let c = cells.get(k);
          if (!c) cells.set(k, (c = []));
          c.push(o);
        }
      }
    },
  };
}

/**
 * @param {object} plan  placement plan (colliders, noParking)
 * @param {Array} knock  [{ layer, id }] knockable instances
 * @param {object} layers PropLayers by name
 */
export function createPropQueries(plan, knock, layers) {
  const obst = makeGrid();
  let stamp = 0;
  const add = (o) => {
    o._s = 0;
    const r = o.r;
    const x0 = Math.min(o.x, o.x2 ?? o.x) - r, x1 = Math.max(o.x, o.x2 ?? o.x) + r;
    const z0 = Math.min(o.z, o.z2 ?? o.z) - r, z1 = Math.max(o.z, o.z2 ?? o.z) + r;
    obst.insert(o, x0, z0, x1, z1);
  };
  for (const c of plan.colliders) {
    if (c.kind === 'cyl') {
      add({ x: c.x, z: c.z, r: c.r });
      continue;
    }
    const rot = c.rot || 0;
    const ax = Math.cos(rot), az = -Math.sin(rot); // local +x in world
    if (Math.max(c.hx, c.hz) < 1.2) {
      add({ x: c.x, z: c.z, r: Math.hypot(c.hx, c.hz) });
    } else if (c.hx >= c.hz) {
      const L = c.hx - c.hz;
      add({ x: c.x - ax * L, z: c.z - az * L, x2: c.x + ax * L, z2: c.z + az * L, r: c.hz });
    } else {
      const L = c.hz - c.hx;
      const bx = Math.sin(rot), bz = Math.cos(rot); // local +z in world
      add({ x: c.x - bx * L, z: c.z - bz * L, x2: c.x + bx * L, z2: c.z + bz * L, r: c.hx });
    }
  }
  // knockable furniture as circles sized from each layer's footprint
  const radius = {};
  for (const k of knock) {
    const L = layers[k.layer];
    if (!L) continue;
    if (radius[k.layer] === undefined) {
      const bb = L.lods[0].geometry.boundingBox;
      radius[k.layer] = Math.max(0.15, Math.max(-bb.min.x, bb.max.x, -bb.min.z, bb.max.z) * 0.85);
    }
    const e = L.mats;
    const o = k.id * 16;
    add({ x: e[o + 12], z: e[o + 14], r: radius[k.layer] });
  }

  const park = makeGrid();
  for (const z of plan.noParking || []) park.insert(z, z.x - z.r, z.z - z.r, z.x + z.r, z.z + z.r);

  return {
    noParkingZones: plan.noParking || [],
    obstaclesNear(x, z, r, out = []) {
      out.length = 0;
      stamp++;
      for (let i = Math.floor((x - r) / CELL); i <= Math.floor((x + r) / CELL); i++) {
        for (let j = Math.floor((z - r) / CELL); j <= Math.floor((z + r) / CELL); j++) {
          const c = obst.cells.get(key(i, j));
          if (!c) continue;
          for (const o of c) {
            if (o._s === stamp) continue;
            o._s = stamp;
            let dx, dz;
            if (o.x2 === undefined) {
              dx = x - o.x;
              dz = z - o.z;
            } else {
              const sx = o.x2 - o.x, sz = o.z2 - o.z;
              const t = Math.max(0, Math.min(1, ((x - o.x) * sx + (z - o.z) * sz) / (sx * sx + sz * sz || 1)));
              dx = x - (o.x + sx * t);
              dz = z - (o.z + sz * t);
            }
            if (dx * dx + dz * dz < (r + o.r) * (r + o.r)) out.push(o);
          }
        }
      }
      return out;
    },
    parkingBlocked(x, z, halfLen = 2.4) {
      const ci = Math.floor(x / CELL), cj = Math.floor(z / CELL);
      for (let i = ci - 1; i <= ci + 1; i++) {
        for (let j = cj - 1; j <= cj + 1; j++) {
          const zs = park.cells.get(key(i, j));
          if (zs && zs.some((q) => Math.hypot(q.x - x, q.z - z) < q.r + halfLen)) return true;
        }
      }
      return false;
    },
  };
}
