// Gameplay geometry helpers built on the static map data (world/mapdata.js). Pure functions,
// cheap enough to call a few times per second (brute force over ~250 road segments).
import { ROADS, ROAD_TYPES, PARKS, WATER, DISTRICTS, LANDMARKS, POIS } from '../world/mapdata.js';
import { pointInPoly, distToSegment, polyEdgeIndex, pointInPolyIndexed } from '../world/geom.js';

const SEGS = [];
for (const r of ROADS) {
  const t = ROAD_TYPES[r.type];
  for (let i = 1; i < r.pts.length; i++) {
    const a = r.pts[i - 1], b = r.pts[i];
    SEGS.push({
      road: r, type: r.type, ax: a.x, az: a.z, bx: b.x, bz: b.z,
      half: t.width / 2, walk: t.sidewalk || 0, bridge: !!r.bridge,
      minX: Math.min(a.x, b.x) - 40, maxX: Math.max(a.x, b.x) + 40,
      minZ: Math.min(a.z, b.z) - 40, maxZ: Math.max(a.z, b.z) + 40,
    });
  }
}

/** Nearest road segment to (x,z): { seg, d (from centerline), t, x, z } or null if > 40 m. */
export function nearestRoad(x, z) {
  let best = null;
  for (const s of SEGS) {
    if (x < s.minX || x > s.maxX || z < s.minZ || z > s.maxZ) continue;
    const r = distToSegment(x, z, s.ax, s.az, s.bx, s.bz);
    if (!best || r.d - s.half < best.d - best.seg.half) best = { seg: s, d: r.d, t: r.t, x: r.x, z: r.z };
  }
  return best;
}

export function inPark(x, z, includePlazas = false) {
  for (const p of PARKS) if ((includePlazas || p.kind !== 'plaza') && pointInPoly(x, z, p.poly)) return p;
  return null;
}
export function inPlaza(x, z) {
  for (const p of PARKS) if (p.kind === 'plaza' && pointInPoly(x, z, p.poly)) return p;
  return null;
}
let waterIx = null; // [perf] edges bucketed by z (pointInPolyIndexed: the same answer as pointInPoly)
export function inWater(x, z) {
  waterIx ||= WATER.map((w) => polyEdgeIndex(w.poly));
  for (let i = 0; i < WATER.length; i++) if (pointInPolyIndexed(x, z, waterIx[i])) return WATER[i];
  return null;
}
export function districtAt(x, z) {
  for (const d of DISTRICTS) if (pointInPoly(x, z, d.poly)) return d;
  return null;
}

/** Approximate distance to the nearest water body edge (coarse polygon edge distance). */
export function distToWater(x, z, ids = null) {
  let best = Infinity;
  for (const w of WATER) {
    if (ids && !ids.includes(w.id)) continue;
    const poly = w.poly;
    if (pointInPoly(x, z, poly)) return 0;
    for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
      const d = distToSegment(x, z, poly[j].x, poly[j].z, poly[i].x, poly[i].z).d;
      if (d < best) best = d;
    }
  }
  return best;
}

export function distToPark(x, z) {
  let best = Infinity;
  for (const p of PARKS) {
    if (p.kind === 'plaza') continue;
    if (pointInPoly(x, z, p.poly)) return 0;
    const poly = p.poly;
    for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
      const d = distToSegment(x, z, poly[j].x, poly[j].z, poly[i].x, poly[i].z).d;
      if (d < best) best = d;
    }
  }
  return best;
}

/**
 * Walking surface under (x,z): 'grass' | 'gravel' | 'cobble' | 'brick' | 'asphalt' | 'stone' | 'wood' | 'water'.
 * Boston sidewalks are mostly brick; Beacon Hill / North End lanes are cobbled; park paths are gravel.
 */
export function surfaceAt(x, z, world) {
  if (world?.surfaceAt) {
    try {
      const s = world.surfaceAt(x, z);
      if (s) return s;
    } catch { /* fall through */ }
  }
  const r = nearestRoad(x, z);
  if (r) {
    const edge = r.d - r.seg.half;
    if (edge < 0) {
      if (r.seg.bridge) return r.seg.type === 'bridge' && r.d < r.seg.half ? 'asphalt' : 'wood';
      return r.seg.type === 'lane' ? 'cobble' : 'asphalt';
    }
    if (edge < (r.seg.walk || 2.5) + 0.6) return r.seg.type === 'lane' ? 'cobble' : r.seg.bridge ? 'stone' : 'brick';
  }
  if (inWater(x, z)) return 'water';
  const park = inPark(x, z, true);
  if (park) {
    if (park.kind === 'plaza') return 'stone';
    return (Math.floor(x * 0.21) + Math.floor(z * 0.17)) % 7 === 0 ? 'gravel' : 'grass';
  }
  return 'brick';
}

/** A sidewalk point on a named road: fraction f along it, side +1/-1 (right/left of travel). */
export function sidewalkPoint(roadName, f, side = 1, extra = 0) {
  const r = ROADS.find((q) => q.name === roadName);
  if (!r) return null;
  const t = ROAD_TYPES[r.type];
  const off = side * (t.width / 2 + (t.sidewalk || 2) / 2 + extra);
  return alongPolyline(r.pts, f, off);
}

/** Centre of the outer driving lane of a named road at fraction f (side +1 = right-hand traffic). */
export function lanePoint(roadName, f, side = 1) {
  const r = ROADS.find((q) => q.name === roadName);
  if (!r) return null;
  const t = ROAD_TYPES[r.type];
  const perDir = Math.max(1, Math.floor(t.lanes / 2));
  const laneW = (t.width - (t.median || 0)) / Math.max(2, t.lanes);
  const off = (t.median || 0) / 2 + laneW * (perDir - 0.5);
  const p = alongPolyline(r.pts, f, side * off);
  if (side < 0) p.heading += Math.PI;
  return p;
}

/** Point at fraction f along a polyline with lateral offset (positive = right of travel). */
export function alongPolyline(pts, f, off = 0) {
  let L = 0;
  const seg = [];
  for (let i = 1; i < pts.length; i++) {
    const l = Math.hypot(pts[i].x - pts[i - 1].x, pts[i].z - pts[i - 1].z);
    seg.push(l);
    L += l;
  }
  let s = Math.max(0, Math.min(1, f)) * L, i = 0;
  while (i < seg.length - 1 && s > seg[i]) {
    s -= seg[i];
    i++;
  }
  const a = pts[i], b = pts[i + 1];
  const tx = (b.x - a.x) / (seg[i] || 1), tz = (b.z - a.z) / (seg[i] || 1);
  return { x: a.x + tx * s - tz * off, z: a.z + tz * s + tx * off, heading: Math.atan2(-tx, -tz), length: L };
}

export function polylineLength(pts) {
  let L = 0;
  for (let i = 1; i < pts.length; i++) L += Math.hypot(pts[i].x - pts[i - 1].x, pts[i].z - pts[i - 1].z);
  return L;
}

/** roadClearance(x, z) < T, without the full scan: a segment can only come closer than T when the
 *  point is inside its box (grown by 40 m, and T + half <= 40 here), so only the segments whose box
 *  covers the point's 64 m grid cell are tested. The same answer as roadClearance(x, z) < T. */
let segGrid = null;
const GRID = 64;
function buildSegGrid() {
  const cells = new Map();
  let maxHalf = 0;
  for (const s of SEGS) {
    if (s.bridge) continue;
    maxHalf = Math.max(maxHalf, s.half);
    for (let i = Math.floor(s.minX / GRID), i1 = Math.floor(s.maxX / GRID); i <= i1; i++) {
      for (let k = Math.floor(s.minZ / GRID), k1 = Math.floor(s.maxZ / GRID); k <= k1; k++) {
        const key = i * 65536 + k;
        let c = cells.get(key);
        if (!c) cells.set(key, (c = []));
        c.push(s);
      }
    }
  }
  return { cells, maxHalf };
}
export function roadClearanceBelow(x, z, T) {
  segGrid ||= buildSegGrid();
  if (!(T + segGrid.maxHalf <= 40)) return roadClearance(x, z) < T;
  const c = segGrid.cells.get(Math.floor(x / GRID) * 65536 + Math.floor(z / GRID));
  if (c) for (const s of c) if (!(x < s.minX || x > s.maxX || z < s.minZ || z > s.maxZ) && distToSegment(x, z, s.ax, s.az, s.bx, s.bz).d - s.half < T) return true;
  return false;
}

/** Clearance (m) from (x,z) to the nearest carriageway edge (negative = inside a road). */
export function roadClearance(x, z) {
  let best = Infinity;
  for (const s of SEGS) {
    if (s.bridge) continue;
    const d = distToSegment(x, z, s.ax, s.az, s.bx, s.bz).d - s.half;
    if (d < best) best = d;
  }
  return best;
}

export const landmarkById = (id) => LANDMARKS.find((l) => l.id === id) || null;
export const poiById = (id) => POIS.find((p) => p.id === id || p.name === id) || null;
export const stations = () => POIS.filter((p) => p.kind === 'tstation');

export function headingTo(ax, az, bx, bz) {
  return Math.atan2(-(bx - ax), -(bz - az));
}

export function fmtDistance(m) {
  if (m >= 1000) return `${(m / 1000).toFixed(m >= 10000 ? 0 : 1)} km`;
  return `${Math.max(0, Math.round(m))} m`;
}

export function fmtTime(sec) {
  const s = Math.max(0, sec);
  const m = Math.floor(s / 60);
  const r = s - m * 60;
  return `${m}:${r < 10 ? '0' : ''}${r.toFixed(1)}`;
}

export function fmtMoney(n) {
  return `$${Math.round(n).toLocaleString('en-US')}`;
}
