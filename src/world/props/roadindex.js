import { ROADS, ROAD_TYPES } from '../mapdata.js';
import { segIntersect } from '../geom.js';

// Road lookup helpers for prop placement: nearest-road queries, intersections with their arms
// (outgoing road branches) and sidewalk corners. Built from ROADS / ROAD_TYPES (or
// world.roadGraph.edges when the layout provides them).

const CELL = 40;

export class RoadIndex {
  constructor(world) {
    const src = world?.roadGraph?.edges?.length ? edgesToRoads(world.roadGraph.edges) : ROADS;
    this.roads = src.map((r, i) => {
      const t = ROAD_TYPES[r.type] || ROAD_TYPES.street;
      const swL = r.swL ?? t.sidewalk ?? 0, swR = r.swR ?? t.sidewalk ?? 0;
      return {
        id: i,
        name: r.name,
        type: r.type,
        w: r.width ?? t.width,
        sw: Math.max(swL, swR),
        swL,
        swR,
        /** sidewalk width on side +1 (right of the polyline direction) or -1 */
        swAt: (side) => (side > 0 ? swR : swL),
        lanes: r.lanes ?? t.lanes,
        median: r.median ?? t.median ?? 0,
        parking: !!(r.parking ?? t.parking),
        oneway: !!r.oneway,
        bridge: !!r.bridge,
        pts: r.pts,
      };
    });
    this.segs = [];
    this.grid = new Map();
    for (const r of this.roads) {
      let s0 = 0;
      for (let i = 1; i < r.pts.length; i++) {
        const a = r.pts[i - 1], b = r.pts[i];
        const len = Math.hypot(b.x - a.x, b.z - a.z);
        if (len < 1e-3) continue;
        const seg = { r, i, ax: a.x, az: a.z, bx: b.x, bz: b.z, tx: (b.x - a.x) / len, tz: (b.z - a.z) / len, len, s0 };
        s0 += len;
        this.segs.push(seg);
        const pad = r.w / 2 + r.sw + 4;
        const x0 = Math.floor((Math.min(a.x, b.x) - pad) / CELL), x1 = Math.floor((Math.max(a.x, b.x) + pad) / CELL);
        const z0 = Math.floor((Math.min(a.z, b.z) - pad) / CELL), z1 = Math.floor((Math.max(a.z, b.z) + pad) / CELL);
        for (let gx = x0; gx <= x1; gx++) {
          for (let gz = z0; gz <= z1; gz++) {
            const k = gx * 100003 + gz;
            let c = this.grid.get(k);
            if (!c) this.grid.set(k, (c = []));
            c.push(seg);
          }
        }
      }
      r.length = s0;
    }
    this.intersections = this._intersections();
  }

  /** Nearest road centreline. filter(road) -> bool. Returns {road, d, px, pz, tx, tz, side, s} or null. */
  nearest(x, z, filter = null, maxD = 60) {
    let best = null, bd = maxD;
    const gx0 = Math.floor((x - maxD) / CELL), gx1 = Math.floor((x + maxD) / CELL);
    const gz0 = Math.floor((z - maxD) / CELL), gz1 = Math.floor((z + maxD) / CELL);
    const seen = new Set();
    for (let gx = gx0; gx <= gx1; gx++) {
      for (let gz = gz0; gz <= gz1; gz++) {
        const c = this.grid.get(gx * 100003 + gz);
        if (!c) continue;
        for (const s of c) {
          if (seen.has(s)) continue;
          seen.add(s);
          if (filter && !filter(s.r)) continue;
          let t = ((x - s.ax) * s.tx + (z - s.az) * s.tz) / s.len;
          t = Math.max(0, Math.min(1, t));
          const px = s.ax + (s.bx - s.ax) * t, pz = s.az + (s.bz - s.az) * t;
          const d = Math.hypot(x - px, z - pz);
          if (d < bd) {
            bd = d;
            const cross = (x - px) * -s.tz + (z - pz) * s.tx; // >0: right side (offsetPolyline convention)
            best = { road: s.r, seg: s, d, px, pz, tx: s.tx, tz: s.tz, side: cross >= 0 ? 1 : -1, s: s.s0 + t * s.len };
          }
        }
      }
    }
    return best;
  }

  /** Distance to the closest intersection centre (and the intersection). */
  nearestIntersection(x, z, maxD = 80) {
    let best = null, bd = maxD;
    for (const it of this.intersections) {
      const d = Math.hypot(it.x - x, it.z - z);
      if (d < bd) {
        bd = d;
        best = it;
      }
    }
    return best ? { it: best, d: bd } : null;
  }

  _intersections() {
    const out = [];
    const roads = this.roads.filter((r) => !r.bridge && r.type !== 'highway');
    const add = (x, z, road, dir, both) => {
      let it = out.find((o) => Math.hypot(o.x - x, o.z - z) < 9);
      if (!it) {
        it = { x, z, arms: [], roads: new Set() };
        out.push(it);
      }
      const pushArm = (dx, dz) => {
        if (it.arms.some((a) => a.road === road && a.dx * dx + a.dz * dz > 0.7)) return;
        it.arms.push({ road, dx, dz, ang: Math.atan2(dz, dx) });
      };
      pushArm(dir.x, dir.z);
      if (both) pushArm(-dir.x, -dir.z);
      it.roads.add(road);
    };
    // crossings
    for (let i = 0; i < roads.length; i++) {
      for (let j = i + 1; j < roads.length; j++) {
        const A = roads[i], B = roads[j];
        for (let a = 1; a < A.pts.length; a++) {
          for (let b = 1; b < B.pts.length; b++) {
            const hit = segIntersect(A.pts[a - 1], A.pts[a], B.pts[b - 1], B.pts[b]);
            if (!hit) continue;
            const dA = dirOf(A.pts[a - 1], A.pts[a]), dB = dirOf(B.pts[b - 1], B.pts[b]);
            const endA = isEnd(A, a, hit.t), endB = isEnd(B, b, hit.u);
            add(hit.x, hit.z, A, endA === -1 ? neg(dA) : dA, !endA);
            add(hit.x, hit.z, B, endB === -1 ? neg(dB) : dB, !endB);
          }
        }
      }
    }
    // T-junctions: a road ending on (or very near) another road
    for (const A of roads) {
      for (const endIdx of [0, A.pts.length - 1]) {
        const p = A.pts[endIdx];
        const q = A.pts[endIdx === 0 ? 1 : A.pts.length - 2];
        const inward = dirOf(p, q); // from the junction into road A
        const n = this.nearest(p.x, p.z, (r) => r !== A && !r.bridge && r.type !== 'highway', 16);
        if (!n || n.d > n.road.w / 2 + 6) continue;
        if (out.some((o) => Math.hypot(o.x - n.px, o.z - n.pz) < 9 && o.roads.has(A))) continue;
        add(n.px, n.pz, A, inward, false);
        add(n.px, n.pz, n.road, { x: n.tx, z: n.tz }, true);
      }
    }
    for (const it of out) {
      it.arms.sort((a, b) => a.ang - b.ang);
      it.roads = [...it.roads];
    }
    return out.filter((it) => it.roads.length >= 2);
  }
}

function dirOf(a, b) {
  const dx = b.x - a.x, dz = b.z - a.z, L = Math.hypot(dx, dz) || 1;
  return { x: dx / L, z: dz / L };
}
function neg(d) {
  return { x: -d.x, z: -d.z };
}
/** If the crossing sits at a polyline end, return +1 (road continues forward) / -1 (continues backward). */
function isEnd(R, segIdx, t) {
  const L = R.pts.length;
  const segLen = Math.hypot(R.pts[segIdx].x - R.pts[segIdx - 1].x, R.pts[segIdx].z - R.pts[segIdx - 1].z);
  if (segIdx === 1 && t * segLen < 3) return 1;
  if (segIdx === L - 1 && (1 - t) * segLen < 3) return -1;
  return 0;
}

function edgesToRoads(edges) {
  // Merge graph edges back into named roads (good enough for prop placement).
  return edges.map((e) => ({ name: e.name, type: e.type, pts: e.pts, width: e.width, lanes: e.lanes, oneway: e.oneway, bridge: e.bridge, parking: e.parking, median: e.median, swL: e.verge && !e.swL && !e.swR ? e.verge : e.swL, swR: e.verge && !e.swL && !e.swR ? e.verge : e.swR }));
}

/** Corners of an intersection: points on the sidewalk between consecutive arms. */
export function intersectionCorners(it, inset = 1.0) {
  const out = [];
  const n = it.arms.length;
  if (n < 2) return out;
  for (let i = 0; i < n; i++) {
    const a = it.arms[i], b = it.arms[(i + 1) % n];
    let da = b.ang - a.ang;
    if (i === n - 1) da += Math.PI * 2;
    if (da < 0.35 || da > Math.PI * 1.65) continue;
    const bis = a.ang + da / 2;
    const bx = Math.cos(bis), bz = Math.sin(bis);
    const w = Math.max(a.road.w, b.road.w);
    // point offset (half width + inset) from both arm centrelines
    const sd = Math.max(0.35, Math.sin(Math.min(da, Math.PI * 2 - da)));
    const al = (b.road.w / 2 + inset) / sd, be = (a.road.w / 2 + inset) / sd;
    const x = it.x + a.dx * al + b.dx * be, z = it.z + a.dz * al + b.dz * be;
    out.push({ x, z, bx, bz, a, b, da, w });
  }
  return out;
}

/** Sample points along a road side. cb({x, z, tx, tz, nx, nz, s}) where n points away from the road. */
export function walkRoadSide(road, side, spacing, offset, start, cb) {
  const pts = road.pts;
  let acc = 0, next = start;
  for (let i = 1; i < pts.length; i++) {
    const a = pts[i - 1], b = pts[i];
    const L = Math.hypot(b.x - a.x, b.z - a.z);
    if (L < 1e-3) continue;
    const tx = (b.x - a.x) / L, tz = (b.z - a.z) / L;
    const nx = -tz * side, nz = tx * side;
    while (next <= acc + L) {
      const t = next - acc;
      if (cb({ x: a.x + tx * t + nx * offset, z: a.z + tz * t + nz * offset, tx, tz, nx, nz, s: next }) === false) return;
      next += spacing;
    }
    acc += L;
  }
}
