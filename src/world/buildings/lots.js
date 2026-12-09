import { RNG } from '../../core/rng.js';
import { ROADS, ROAD_TYPES, RAMPS, WATER, PARKS, LANDMARKS } from '../mapdata.js';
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
  // westward district styles (Allston-Brighton, BU, Northeastern, Harvard)
  triple_decker: [9.0, 12.5], // the lot: the house itself is 6.2-9 m wide, set between side yards
  brighton_commercial: [12, 30],
  bu_brownstone: [6.0, 8.5],
  midcentury_tower: [24, 44],
  campus_brick: [24, 44],
  georgian_hall: [30, 60],
  harvard_sq_commercial: [10, 24],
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
  return (x, z, roadsOnly = false) => {
    const list = segs.get(Math.floor(x / C) * 4096 + Math.floor(z / C));
    if (list) for (const g of list) if (distToSegment(x, z, g[0], g[1], g[2], g[3]).d < g[4]) return false;
    if (roadsOnly) return true;
    for (const w of WATER) if (pointInPoly(x, z, w.poly)) return false;
    for (const p of PARKS) if (pointInPoly(x, z, p.poly)) return false;
    for (const l of LANDMARKS) {
      const fp = l.footprint || { w: 50, d: 50 };
      if (Math.abs(x - l.pos.x) < fp.w / 2 + 4 && Math.abs(z - l.pos.z) < fp.d / 2 + 4) return false;
    }
    return true;
  };
}

/**
 * Exact road corridors: carriageway plus the sidewalk (or highway verge) on each side, bridges with
 * their approaches (deck + raised walks), and vehicle ramps. test(x, z) is true inside any corridor;
 * near(x, z, r) gives the same test limited to the corridors around one footprint (or null if none).
 * No building mass, bay, stoop, collider or shadow hull may stand in a corridor.
 */
export function makeCorridorTest(eps = 0.05) {
  const C = 16;
  const segs = new Map();
  for (const r of ROADS) {
    const t = ROAD_TYPES[r.type] || ROAD_TYPES.street;
    const w = r.width ?? t.width;
    const sw = r.sidewalk ?? t.sidewalk ?? 0;
    let hl = w / 2 + (Array.isArray(sw) ? sw[0] : sw), hr = w / 2 + (Array.isArray(sw) ? sw[1] : sw);
    if (t.verge && !hl && !hr) hl = hr = w / 2 + t.verge;
    if (r.bridge) hl = hr = Math.max(hl, hr) + 0.6;
    const half = Math.max(hl, hr);
    for (let i = 0; i < r.pts.length - 1; i++) {
      const a = r.pts[i], b = r.pts[i + 1];
      const g = [a.x, a.z, b.x, b.z, hl - eps, hr - eps];
      const x0 = Math.floor((Math.min(a.x, b.x) - half) / C), x1 = Math.floor((Math.max(a.x, b.x) + half) / C);
      const z0 = Math.floor((Math.min(a.z, b.z) - half) / C), z1 = Math.floor((Math.max(a.z, b.z) + half) / C);
      for (let gx = x0; gx <= x1; gx++) for (let gz = z0; gz <= z1; gz++) {
        const k = gx * 8192 + gz;
        if (!segs.has(k)) segs.set(k, []);
        segs.get(k).push(g);
      }
    }
  }
  const hit = (list, ramps, x, z) => {
    for (let i = 0; i < list.length; i++) {
      const g = list[i];
      const dx = g[2] - g[0], dz = g[3] - g[1];
      const t = Math.max(0, Math.min(1, ((x - g[0]) * dx + (z - g[1]) * dz) / (dx * dx + dz * dz || 1)));
      const ex = g[0] + dx * t - x, ez = g[1] + dz * t - z;
      const h = dx * (z - g[1]) - dz * (x - g[0]) > 0 ? g[4] : g[5];
      if (ex * ex + ez * ez < h * h) return true;
    }
    for (let i = 0; i < ramps.length; i++) {
      const r = ramps[i];
      const u = (x - r.start.x) * r.dir.x + (z - r.start.z) * r.dir.z;
      const v = (z - r.start.z) * r.dir.x - (x - r.start.x) * r.dir.z;
      if (u > -1.5 && u < r.len + 1.5 && Math.abs(v) < r.w / 2 + 0.8) return true;
    }
    return false;
  };
  return {
    test: (x, z) => hit(segs.get(Math.floor(x / C) * 8192 + Math.floor(z / C)) || [], RAMPS, x, z),
    /** A test restricted to the corridors that come within r of (x, z): fast for many samples. */
    near(x, z, r) {
      const set = new Set();
      for (let gx = Math.floor((x - r) / C); gx <= Math.floor((x + r) / C); gx++)
        for (let gz = Math.floor((z - r) / C); gz <= Math.floor((z + r) / C); gz++) for (const g of segs.get(gx * 8192 + gz) || []) set.add(g);
      const list = [...set].filter((g) => {
        const dx = g[2] - g[0], dz = g[3] - g[1];
        const t = Math.max(0, Math.min(1, ((x - g[0]) * dx + (z - g[1]) * dz) / (dx * dx + dz * dz || 1)));
        return Math.hypot(g[0] + dx * t - x, g[1] + dz * t - z) < r + Math.max(g[4], g[5]);
      });
      const ramps = RAMPS.filter((q) => Math.hypot(q.start.x + q.dir.x * q.len * 0.5 - x, q.start.z + q.dir.z * q.len * 0.5 - z) < r + q.len * 0.5 + q.w);
      return list.length || ramps.length ? (px, pz) => hit(list, ramps, px, pz) : null;
    },
  };
}

// Room each style needs in front of its lot line for ground-level projections that sit outside
// the facade plane (plinths, shopfronts, entrance canopies, Federal stoops and bays). Brownstones
// keep their stoops and bows inside their own front yard.
export const FRONT_NEED = {
  federal_brick: 1.65,
  brownstone: 0.12,
  tenement: 1.0,
  brick_commercial: 0.35,
  classic_commercial: 0.35,
  civic: 0.35,
  campus: 0.35,
  // front yards, porches, stoops and entrance steps of these stay inside their own lots
  triple_decker: 0.12,
  bu_brownstone: 0.12,
  georgian_hall: 0.35,
  brighton_commercial: 0.35,
  harvard_sq_commercial: 0.35,
  campus_brick: 0.35,
};

/**
 * Shrinks a footprint until it and the strip in front of it are clear of every road corridor:
 * a front strip inside a corridor (or too close to it) pushes the facade back; anything else is cut
 * off the side or back that loses the least floor area. Returns false when too little is left.
 */
function fitToCorridors(f, corridors) {
  const need = FRONT_NEED[f.style] ?? 0.6;
  // towers wrap their lobby piers round every face; other masses are flush at the sides and back
  const m = TOWER_STYLES.has(f.style) ? 0.45 : 0.12;
  const cu = f.width / 2, cv = (f.depth - need) / 2;
  const inRoad = corridors.near(f.ox + f.rx * cu - f.nx * cv, f.oz + f.rz * cu - f.nz * cv, Math.hypot(f.width / 2 + m, (f.depth + need + m) / 2) + 0.5);
  if (!inRoad) return true;
  const at = (u, v) => inRoad(f.ox + f.rx * u - f.nx * v, f.oz + f.rz * u - f.nz * v);
  // most lots front straight onto their street: march the front line back first (cheap)
  {
    let sF = 0;
    const nu = Math.max(1, Math.ceil((f.width - 1) / 0.7));
    for (let i = 0; i <= nu; i++) {
      const u = 0.5 + ((f.width - 1) * i) / nu;
      for (let v = 1.6; v >= -need; v -= 0.2) if (at(u, v)) { sF = Math.max(sF, v + need + 0.15); break; }
    }
    if (sF > 0) {
      f.ox -= f.nx * sF;
      f.oz -= f.nz * sF;
      f.depth -= sF;
      f.setback = sF;
      if (f.depth < 6) return false;
    }
  }
  for (let it = 0; it < 16; it++) {
    // dense samples on the outline of the region (any corridor reaching in must cross it), a coarse
    // grid inside it
    const W = f.width + 2 * m, Dp = f.depth + need + m;
    const fails = [];
    const nb = Math.max(2, Math.ceil(W / 0.45)), mb = Math.max(2, Math.ceil(Dp / 0.45));
    for (let i = 0; i <= nb; i++) {
      const u = -m + (W * i) / nb;
      if (at(u, -need)) fails.push([u, -need]);
      if (at(u, f.depth + m)) fails.push([u, f.depth + m]);
    }
    for (let j = 1; j < mb; j++) {
      const v = -need + (Dp * j) / mb;
      if (at(-m, v)) fails.push([-m, v]);
      if (at(f.width + m, v)) fails.push([f.width + m, v]);
    }
    const nu = Math.max(1, Math.ceil(W / 1.2)), nv = Math.max(1, Math.ceil(Dp / 1.2));
    for (let j = 1; j < nv; j++) {
      const v = -need + (Dp * j) / nv;
      for (let i = 1; i < nu; i++) {
        const u = -m + (W * i) / nu;
        if (at(u, v)) fails.push([u, v]);
      }
    }
    if (!fails.length) return true;
    // front strip in or near a corridor: move the facade back so the strip ahead of it is clear
    let sF = 0;
    for (const [u, v] of fails) if (v < 1.6 && u > 0.5 && u < f.width - 0.5) sF = Math.max(sF, v + need + 0.15);
    if (sF > 0 && sF < 4.5) {
      f.ox -= f.nx * sF;
      f.oz -= f.nz * sF;
      f.depth -= sF;
      f.setback = (f.setback || 0) + sF;
      if (f.depth < 6) return false;
      continue;
    }
    // otherwise cut the edge that loses the least floor area; each cut clears every offending sample
    // in its half of the footprint at once
    const [u0, v0] = fails[0];
    const W0 = f.width, D0 = f.depth;
    let sL = 0, sR = 0, sB = 0, sFr = 0;
    for (const [u, v] of fails) {
      if (u < W0 / 2) sL = Math.max(sL, u + m + 0.15);
      else sR = Math.max(sR, W0 - u + m + 0.15);
      if (v > D0 / 2) sB = Math.max(sB, D0 - v + m + 0.15);
      else sFr = Math.max(sFr, v + need + 0.15);
    }
    const cut = [
      u0 < W0 / 2 ? { k: 'left', s: sL, a: D0 } : { k: 'right', s: sR, a: D0 },
      v0 > D0 / 2 ? { k: 'back', s: sB, a: W0 } : { k: 'front', s: sFr, a: W0 },
    ].sort((a, b) => a.s * a.a - b.s * b.a)[0];
    if (cut.k === 'back') f.depth -= cut.s;
    else if (cut.k === 'left') {
      f.ox += f.rx * cut.s;
      f.oz += f.rz * cut.s;
      f.width -= cut.s;
      f.endL = true;
    } else if (cut.k === 'right') {
      f.width -= cut.s;
      f.endR = true;
    } else {
      f.ox -= f.nx * cut.s;
      f.oz -= f.nz * cut.s;
      f.depth -= cut.s;
      f.setback = (f.setback || 0) + cut.s;
    }
    if (f.depth < 6 || f.width < 3) return false;
  }
  return false;
}

// exported (with FRONT_NEED) for the layout walkable-apron pass, so the two cannot drift apart
export const TOWER_STYLES = new Set(['skyscraper', 'highrise', 'glass_modern', 'midrise_modern', 'midcentury_tower']);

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
  // clamp each footprint to the road corridors: no mass may reach into a carriageway, sidewalk,
  // bridge approach or ramp in front of, beside or behind it (the original front keeps the seed)
  const corridors = makeCorridorTest();
  return out.filter((f) => {
    f.key = [f.ox, f.oz];
    if (!fitToCorridors(f, corridors)) return false;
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
 * Tallest roof a building on this footprint may have so it stays under every landmark sightline
 * (tested over the whole footprint). Infinity when no sightline covers it.
 *  - behind a landmark (fwd > dist): below the landmark roofline h seen from the eye
 *  - in front of it (fwd < dist): below the line from the eye to the landmark's eaves (hFront)
 */
export function sightlineCap(f) {
  let cap = Infinity;
  for (const sl of SIGHTLINES) {
    const dl = Math.hypot(sl.dir[0], sl.dir[1]), ux = sl.dir[0] / dl, uz = sl.dir[1] / dl;
    for (const [u, v] of SAMPLE_UV) {
      const x = f.ox + f.rx * f.width * u - f.nx * f.depth * v, z = f.oz + f.rz * f.width * u - f.nz * f.depth * v;
      const dx = x - sl.eye[0], dz = z - sl.eye[2];
      const fwd = dx * ux + dz * uz, side = dx * uz - dz * ux;
      if (fwd < 1 || Math.abs(side) > fwd * sl.halfTan || fwd > sl.range) continue;
      const d = Math.hypot(dx, dz);
      let lim;
      if (fwd < sl.dist - (sl.depth || 0)) {
        if (sl.hFront == null) continue;
        lim = sl.eye[1] + ((sl.hFront - sl.eye[1]) * d) / sl.dist;
      } else {
        const sky = Math.atan2((sl.h - sl.eye[1]) * (fwd / d), sl.dist) - sl.margin;
        lim = sl.eye[1] + Math.tan(sky) * d;
      }
      cap = Math.min(cap, lim);
    }
  }
  return cap;
}

// open settings around landmarks (world x/z rectangles): Killian Court in front of the MIT dome
const ENVELOPES = [{ x0: -1048, x1: -852, z0: -745, z1: -600 }];
// views across landmark courts: nothing generic may rise above the landmark's roofline behind it,
// or block the landmark's body from in front. eye, view direction (x/z), half-angle tangent, range,
// landmark roofline height h at distance dist ahead (depth: how far the landmark itself runs back),
// optional hFront: eave height the foreground must stay under.
const SIGHTLINES = [
  // Killian Court toward the MIT portico
  { eye: [-950, 3.6, -626], dir: [0, -1], halfTan: 1.2, range: 600, h: 24, dist: 90, depth: 30, margin: 0.03 },
  // the Common (bandstand) toward the State House dome, and the close view up Park Street's axis
  { eye: [155, 1.7, -95], dir: [-80, -108], halfTan: 0.45, range: 800, h: 20, dist: 122, depth: 40, margin: 0.03 },
  { eye: [75, 22, -102], dir: [0, -1], halfTan: 0.5, range: 800, h: 30, dist: 94, depth: 40, margin: 0.03 },
  // up the street to the Old North steeple: the church body must stay visible
  { eye: [788, 7, -712], dir: [-42.3, 78.8], halfTan: 0.22, range: 500, h: 22, dist: 82, depth: 30, margin: 0.03, hFront: 12 },
];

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
