import { WATER } from './mapdata.js';
import { pointInPoly, polyBounds } from './geom.js';

// Ground classification raster used by groundHeight / isWalkable / surfaceAt.

export const PONDS = new Set(['lagoon', 'frogpond']);
// raster classes (low 3 bits) + flags
export const C_BASE = 0, C_ROAD = 1, C_RAISED = 2, C_WATER = 3, C_POND = 4;
export const F_BRIDGE = 8, F_LOT = 16;
export const ROAD_MATS = new Set(['asphalt', 'cobble']);
/** Surface material codes (bits 5-7) for footstep / tire audio. */
export const SURFACES = ['grass', 'asphalt', 'brick', 'cobble', 'granite', 'grass', 'wood', 'water'];
export const MAT_OF = { asphalt: 1, cobble: 3, brick: 2, plaza: 2, concrete: 4, yard: 4, curb: 4, path: 1, grass: 5, parking: 1, grassLow: 5, plazaLow: 2, parkingLow: 1 };
const LOW_MATS = new Set(['grassLow', 'plazaLow', 'parkingLow']);
export const RAISED_MATS = new Set(['brick', 'concrete', 'grass', 'yard', 'plaza', 'parking', 'path', 'curb']);
/** Bucket key of the building-apron slabs (ground.js): drawn with the yard material and not collided
 * (world.js), exactly as the sett fill they replaced; here they only claim cells nothing else did. */
export const APRON_KEY = 'yard:apron';

/** 0.5 m classification raster over the street network (water tested analytically outside). */
export function buildRaster(g, bat, lots) {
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
  const fillTri = (ax, az, bx, bz, cx, cz, val, or, dst = data) => {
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
      if (or === 2) {
        for (let i = i0; i <= i1; i++) if (dst[row + i] === 0) dst[row + i] = val;
      } else if (or) for (let i = i0; i <= i1; i++) dst[row + i] |= val;
      else dst.fill(val, row + i0, row + i1 + 1);
    }
  };
  const pass = (pred, classify, apron = false) => {
    for (const b of bat.buckets.values()) {
      const mk = b.matKey.split(':')[0];
      if (!pred(mk) || (b.matKey === APRON_KEY) !== apron) continue;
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
  // roads first; raised surfaces (medians, islands) drawn over the carriageway win
  pass((mk) => ROAD_MATS.has(mk), (mk, y) => (y < 0.08 ? { v: C_ROAD | (MAT_OF[mk] << 5), or: false } : null));
  pass((mk) => RAISED_MATS.has(mk), (mk, y) => (y > 0.08 && y < 0.4 ? { v: C_RAISED | (MAT_OF[mk] << 5), or: false } : null));
  // ground-level parks / plazas outside blocks: material only, never over streets
  pass((mk) => LOW_MATS.has(mk), (mk, y) => (y < 0.08 ? { v: MAT_OF[mk] << 5, or: 2 } : null));
  // building aprons (paving between the property line and set-back facades, gaps between buildings):
  // walk height and a slab surface, but only in cells no street, walk or park surface claimed
  pass((mk) => mk === 'yard', (mk, y) => (y > 0.08 && y < 0.4 ? { v: C_RAISED | (MAT_OF.yard << 5), or: 2 } : null), true);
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
  pass((mk) => mk === 'asphalt' || mk === 'concrete' || mk === 'wood', (mk, y) => (y > 0.45 ? { v: F_BRIDGE, or: true } : null));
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
  const orPoly = (pts, flag) => {
    for (let k = 1; k + 1 < pts.length; k++) fillTri(pts[0].x, pts[0].z, pts[k].x, pts[k].z, pts[k + 1].x, pts[k + 1].z, flag, true);
  };
  /** Narrows `flag` to the cells covered by `polys`: it is kept only where it was set already and a
   * polygon covers the cell (never added anywhere new). */
  const narrowFlag = (flag, polys) => {
    const mark = new Uint8Array(data.length);
    for (const p of polys) for (let k = 1; k + 1 < p.length; k++) fillTri(p[0].x, p[0].z, p[k].x, p[k].z, p[k + 1].x, p[k + 1].z, 1, true, mark);
    for (let i = 0; i < data.length; i++) if (data[i] & flag && !mark[i]) data[i] &= ~flag;
  };
  return { at, orPoly, narrowFlag, W, H, minX, minZ, RES, data };
}
