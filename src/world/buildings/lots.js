import { RNG } from '../../core/rng.js';
import { ROADS, ROAD_TYPES, WATER, PARKS, LANDMARKS } from '../mapdata.js';
import { pointInPoly, distToSegment } from '../geom.js';

// Turns ctx.world.lots into building footprints.
// Lots that sit next to each other along the same street side (same style, collinear fronts,
// small gaps) are chained into frontage runs, then re-subdivided into style-appropriate widths:
// narrow abutting rowhouses for brownstone / federal blocks, wide footprints for towers. Gaps
// between the original lots are absorbed so rows read as continuous street walls.
//
// Footprint: { ox, oz, rx, rz, nx, nz, width, depth, style, district, street, endL, endR, run, slot }
//   (ox, oz) = left end of the front edge, R = unit along the front (left -> right seen from the
//   street), N = unit outward normal (toward the street). The footprint spans x∈[0,width] along R
//   and depth `depth` behind the front line.

export const WIDTHS = {
  brownstone: [5.8, 7.9],
  federal_brick: [5.2, 7.4],
  tenement: [7.0, 11.5],
  brick_commercial: [10, 21],
  classic_commercial: [14, 28],
  civic: [24, 46],
  campus: [20, 40],
  midrise_modern: [20, 36],
  highrise: [22, 40],
  skyscraper: [26, 46],
  glass_modern: [24, 42],
};

function centroid(poly) {
  let x = 0, z = 0;
  for (const p of poly) {
    x += p.x;
    z += p.z;
  }
  return { x: x / poly.length, z: z / poly.length };
}

/** Distance from the front line back to the furthest poly vertex (lot depth). */
function polyDepth(poly, A, nx, nz) {
  let d = 0;
  for (const p of poly) d = Math.max(d, -((p.x - A.x) * nx + (p.z - A.z) * nz));
  return d;
}

// Free-space test used to bridge gaps between lots on the same street: a gap is filled with
// building only when it is clear of roads (+ sidewalks), water, parks and landmark footprints.
function makeClearTest() {
  const C = 32;
  const segs = new Map();
  for (const r of ROADS) {
    if (r.bridge) continue;
    const t = ROAD_TYPES[r.type];
    const half = t.width / 2 + t.sidewalk + 0.6;
    for (let i = 0; i < r.pts.length - 1; i++) {
      const a = r.pts[i], b = r.pts[i + 1];
      const x0 = Math.floor((Math.min(a.x, b.x) - half) / C), x1 = Math.floor((Math.max(a.x, b.x) + half) / C);
      const z0 = Math.floor((Math.min(a.z, b.z) - half) / C), z1 = Math.floor((Math.max(a.z, b.z) + half) / C);
      for (let gx = x0; gx <= x1; gx++) for (let gz = z0; gz <= z1; gz++) {
        const k = gx * 4096 + gz;
        if (!segs.has(k)) segs.set(k, []);
        segs.get(k).push([a.x, a.z, b.x, b.z, half]);
      }
    }
  }
  return (x, z) => {
    const list = segs.get(Math.floor(x / C) * 4096 + Math.floor(z / C));
    if (list) for (const g of list) if (distToSegment(x, z, g[0], g[1], g[2], g[3]) < g[4]) return false;
    for (const w of WATER) if (pointInPoly(x, z, w.poly)) return false;
    for (const p of PARKS) if (pointInPoly(x, z, p.poly)) return false;
    for (const l of LANDMARKS) {
      const fp = l.footprint || { w: 50, d: 50 };
      if (Math.abs(x - l.pos.x) < fp.w / 2 + 4 && Math.abs(z - l.pos.z) < fp.d / 2 + 4) return false;
    }
    return true;
  };
}

function gapIsClear(clear, l, m, d) {
  const depth = Math.min(l.depth, m.depth);
  for (let t = 0.1; t < 0.95; t += 0.2) {
    for (const df of [0.08, 0.5, 0.92]) {
      const x = l.B.x + l.rx * d * t - l.nx * depth * df;
      const z = l.B.z + l.rz * d * t - l.nz * depth * df;
      if (!clear(x, z)) return false;
    }
  }
  return true;
}

const MAX_BRIDGE = 24;

export function makeFootprints(lots) {
  const clear = makeClearTest();
  const L = [];
  for (let i = 0; i < lots.length; i++) {
    const lot = lots[i];
    if (!lot.front || !WIDTHS[lot.style]) continue;
    const a = lot.front.a, b = lot.front.b;
    let ex = b.x - a.x, ez = b.z - a.z;
    const len = Math.hypot(ex, ez);
    if (len < 3) continue;
    ex /= len;
    ez /= len;
    const c = lot.center || centroid(lot.poly);
    const mx = (a.x + b.x) / 2, mz = (a.z + b.z) / 2;
    let nx = -ez, nz = ex;
    if ((mx - c.x) * nx + (mz - c.z) * nz < 0) {
      nx = -nx;
      nz = -nz;
    }
    const rx = nz, rz = -nx;
    let A = a, B = b;
    if ((b.x - a.x) * rx + (b.z - a.z) * rz < 0) {
      A = b;
      B = a;
    }
    const depth = lot.poly ? polyDepth(lot.poly, A, nx, nz) : lot.depth || 16;
    L.push({ lot, A, B, rx, rz, nx, nz, width: len, depth: Math.max(6, depth), style: lot.style, district: lot.district, street: lot.street || '', next: -1, prev: -1 });
  }

  // spatial hash on front start points
  const G = 8;
  const grid = new Map();
  const key = (x, z) => `${Math.floor(x / G)},${Math.floor(z / G)}`;
  L.forEach((l, i) => {
    const k = key(l.A.x, l.A.z);
    if (!grid.has(k)) grid.set(k, []);
    grid.get(k).push(i);
  });
  for (let i = 0; i < L.length; i++) {
    const l = L[i];
    let best = -1, bestD = MAX_BRIDGE;
    const gx = Math.floor(l.B.x / G), gz = Math.floor(l.B.z / G);
    const reach = Math.ceil(MAX_BRIDGE / G);
    for (let dx = -reach; dx <= reach; dx++) {
      for (let dz = -reach; dz <= reach; dz++) {
        const cand = grid.get(`${gx + dx},${gz + dz}`);
        if (!cand) continue;
        for (const j of cand) {
          if (j === i) continue;
          const m = L[j];
          if (m.style !== l.style || m.prev !== -1) continue;
          if (l.rx * m.rx + l.rz * m.rz < 0.995) continue;
          const d = Math.hypot(m.A.x - l.B.x, m.A.z - l.B.z);
          const off = Math.abs((m.A.x - l.A.x) * l.nx + (m.A.z - l.A.z) * l.nz);
          const along = (m.A.x - l.B.x) * l.rx + (m.A.z - l.B.z) * l.rz;
          if (d < bestD && off < 1.2 && along > -1 && (d < 3.2 || (m.street === l.street && gapIsClear(clear, l, m, d)))) {
            best = j;
            bestD = d;
          }
        }
      }
    }
    if (best >= 0) {
      l.next = best;
      L[best].prev = i;
    }
  }

  const out = [];
  const seen = new Uint8Array(L.length);
  let runId = 0;
  for (let i = 0; i < L.length; i++) {
    if (L[i].prev !== -1 || seen[i]) continue;
    const chain = [];
    for (let j = i; j !== -1 && !seen[j]; j = L[j].next) {
      seen[j] = 1;
      chain.push(L[j]);
    }
    subdivide(chain, runId++, out);
  }
  // any leftover cycles
  for (let i = 0; i < L.length; i++) if (!seen[i]) subdivide([L[i]], runId++, out);
  // keep generic buildings out of landmark settings that are wider than the landmark footprint
  const inEnvelope = (x, z) => ENVELOPES.some((e) => x > e.x0 && x < e.x1 && z > e.z0 && z < e.z1);
  return out.filter((f) => {
    for (const [u, v] of SAMPLE_UV) {
      const x = f.ox + f.rx * f.width * u - f.nx * f.depth * v, z = f.oz + f.rz * f.width * u - f.nz * f.depth * v;
      if (inEnvelope(x, z)) return false;
    }
    return true;
  });
}

// corners, edge midpoints and center of a footprint (u along the front, v into the depth)
const SAMPLE_UV = [[0, 0], [1, 0], [0, 1], [1, 1], [0.5, 0.5], [0.5, 0], [0, 0.5], [1, 0.5], [0.5, 1]];

/**
 * True when a planned building (footprint + roof height) would rise above a landmark's roofline as
 * seen from that landmark's main viewpoint (tested over the whole footprint).
 */
export function blocksSightline(f, top) {
  for (const sl of SIGHTLINES) {
    for (const [u, v] of SAMPLE_UV) {
      const x = f.ox + f.rx * f.width * u - f.nx * f.depth * v, z = f.oz + f.rz * f.width * u - f.nz * f.depth * v;
      const dx = x - sl.eye[0], dz = z - sl.eye[2];
      const fwd = dx * sl.dir[0] + dz * sl.dir[1], side = dx * sl.dir[1] - dz * sl.dir[0];
      if (fwd < 1 || Math.abs(side) > fwd * sl.halfTan || fwd > sl.range) continue;
      const d = Math.hypot(dx, dz);
      // landmark roofline: a wall of height sl.h at sl.dist straight ahead
      const sky = Math.atan2((sl.h - sl.eye[1]) * (fwd / d), sl.dist) - sl.margin;
      if (Math.atan2(top - sl.eye[1], d) > sky) return true;
    }
  }
  return false;
}

// open settings around landmarks (world x/z rectangles): Killian Court in front of the MIT dome
const ENVELOPES = [{ x0: -1048, x1: -852, z0: -745, z1: -600 }];
// views across landmark courts: nothing generic may rise above the landmark's roofline behind it.
// eye, view direction (x/z), half-angle tangent, landmark roof height and its distance ahead
const SIGHTLINES = [{ eye: [-950, 3.6, -626], dir: [0, -1], halfTan: 1.2, range: 600, h: 24, dist: 90, margin: 0.03 }];

function subdivide(chain, runId, out) {
  const f = chain[0];
  const O = f.A;
  const ivs = chain.map((l) => ({
    s0: (l.A.x - O.x) * f.rx + (l.A.z - O.z) * f.rz,
    s1: (l.B.x - O.x) * f.rx + (l.B.z - O.z) * f.rz,
    depth: l.depth,
    l,
  }));
  const S0 = ivs[0].s0, S1 = ivs[ivs.length - 1].s1;
  const total = S1 - S0;
  const style = f.style;
  const [wMin, wMax] = WIDTHS[style];
  const rng = new RNG(`run-${Math.round(O.x * 10)}-${Math.round(O.z * 10)}`);
  const cuts = [S0];
  let s = S0;
  if (total < wMin * 1.4) {
    cuts.push(S1);
  } else {
    while (s < S1) {
      let w = rng.float(wMin, wMax);
      if (S1 - (s + w) < wMin * 0.75) w = S1 - s;
      s += w;
      cuts.push(Math.min(s, S1));
    }
  }
  const row = style === 'brownstone' || style === 'federal_brick';
  for (let k = 0; k < cuts.length - 1; k++) {
    const u0 = cuts[k], u1 = cuts[k + 1];
    let depth = Infinity, host = null, bestOv = 0;
    for (const iv of ivs) {
      const ov = Math.min(u1, iv.s1) - Math.max(u0, iv.s0);
      if (ov > 0.4) depth = Math.min(depth, iv.depth);
      if (ov > bestOv) {
        bestOv = ov;
        host = iv.l;
      }
    }
    if (!host) host = f;
    if (!isFinite(depth)) depth = host.depth;
    if (row) depth *= rng.float(0.78, 1.0);
    out.push({
      ox: O.x + f.rx * u0,
      oz: O.z + f.rz * u0,
      rx: f.rx,
      rz: f.rz,
      nx: f.nx,
      nz: f.nz,
      width: u1 - u0,
      depth: Math.max(7, depth),
      style,
      district: host.district,
      street: host.street || '',
      endL: k === 0,
      endR: k === cuts.length - 2,
      run: runId,
      slot: k,
    });
  }
}
