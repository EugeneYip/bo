// City blocks & lots, extracted from the faces of the planar road graph.
//
// Each bounded face of the graph is a block. Its outline follows the junction geometry from
// roads.js: curb line (with corner fillets) and property line (back of sidewalk). Blocks are
// classified as urban / park / garden / plaza / parking / water / island, and urban blocks are
// subdivided into rectangular lots along every street frontage (facade toward the street).
//
// Lot contract (ARCHITECTURE.md + placeholder compatible):
//   { poly:[4 x {x,z}], front:{a,b}, normal:{x,z} (unit, lot -> street), center:{x,z}, width, depth,
//     yaw (facade normal = (sin yaw, cos yaw), i.e. local +z faces the street, same as the placeholder),
//     district, style, floors, street, block, corner:boolean, edge, styleId }
//   style = a style the building generator implements (buildings/lots.js WIDTHS); styleId = the district's
//   own style id, which differs while the generator lacks it (STYLE_FALLBACK picks the stand-in).
import { pointInPoly, polyEdgeIndex, pointInPolyIndexed, polyArea, polyBounds, offsetPolylineMiter, slicePolyline, convexOverlap, polyAreaCentroid, dedupe, distToSegment, segIntersect, cumLengths, closestOnPolyline } from './geom.js';
import { curbHalf, sideWalkWidth } from './roads.js';
import { RNG } from '../core/rng.js';
import { WIDTHS as BUILT_STYLES } from './buildings/lots.js';

const LOT_PARAMS = {
  brownstone: { w: [6.5, 9.5], d: [15, 21] },
  federal_brick: { w: [6, 9.5], d: [11, 17] },
  tenement: { w: [7, 12], d: [12, 18] },
  brick_commercial: { w: [10, 20], d: [16, 26] },
  classic_commercial: { w: [12, 24], d: [18, 30] },
  highrise: { w: [20, 38], d: [20, 34] },
  skyscraper: { w: [22, 40], d: [22, 38] },
  midrise_modern: { w: [16, 30], d: [16, 28] },
  civic: { w: [18, 34], d: [18, 30] },
  glass_modern: { w: [22, 44], d: [22, 38] },
  campus: { w: [24, 48], d: [18, 30] },
  // westward extension
  // (widths from the buildings specs; depths leave the front / back yards and forecourts they need)
  // detached three-deckers: 2.9-4.5 m front yard, >= 3.5 m back yard. houseD: the house reaches at least
  // this far back from the front line whatever the lot's depth (a yard plus a 9 m deep house)
  triple_decker: { w: [9, 12.5], d: [17, 23], houseD: 13.6 },
  brighton_commercial: { w: [12, 30], d: [14, 24] },
  bu_brownstone: { w: [6, 8.5], d: [15, 21] },
  midcentury_tower: { w: [24, 44], d: [20, 34] },
  campus_brick: { w: [24, 44], d: [18, 30] },
  georgian_hall: { w: [30, 60], d: [20, 30] }, // 14-20 m halls behind a 2-5 m forecourt, a yard behind
  harvard_sq_commercial: { w: [10, 24], d: [14, 24] },
};
const TALL = new Set(['highrise', 'skyscraper', 'glass_modern', 'midrise_modern', 'midcentury_tower']);
// stand-ins for district styles the building generator does not implement (yet)
const STYLE_FALLBACK = {
  triple_decker: 'tenement',
  brighton_commercial: 'brick_commercial',
  bu_brownstone: 'brownstone',
  midcentury_tower: 'midrise_modern',
  campus_brick: 'campus',
  georgian_hall: 'campus',
  harvard_sq_commercial: 'brick_commercial',
};
const builtStyle = (id) => (BUILT_STYLES[id] ? id : STYLE_FALLBACK[id] || 'brownstone');

export function districtOf(districts, x, z) {
  for (const d of districts) if (pointInPoly(x, z, d.poly)) return d;
  // nearest district centre as a fallback so every lot has a style
  let best = null, bd = Infinity;
  for (const d of districts) {
    const b = polyBounds(d.poly);
    const cx = Math.max(b.minX, Math.min(b.maxX, x)), cz = Math.max(b.minZ, Math.min(b.maxZ, z));
    const dd = Math.hypot(cx - x, cz - z);
    if (dd < bd) {
      bd = dd;
      best = d;
    }
  }
  return best;
}

/** Trace all faces of the planar graph. Face lies to the right of each half-edge. */
export function traceFaces(g) {
  const visited = new Set();
  const faces = [];
  for (const e of g.edges) {
    if (e.faceless) continue; // overpass replaced by spurs (planarFaceGraph)
    for (const dir of [1, -1]) {
      const key0 = e.id * 2 + (dir > 0 ? 0 : 1);
      if (visited.has(key0)) continue;
      const hs = [];
      let cur = { e: e.id, dir };
      let guard = 0;
      while (guard++ < 4000) {
        const key = cur.e * 2 + (cur.dir > 0 ? 0 : 1);
        if (visited.has(key)) break;
        visited.add(key);
        const E = g.edges[cur.e];
        const u = cur.dir > 0 ? E.a : E.b, v = cur.dir > 0 ? E.b : E.a;
        const V = g.nodes[v];
        const m = V.inc.length;
        const outAtV = cur.dir > 0 ? -1 : 1;
        let k = V.inc.findIndex((it) => it.edge === cur.e && it.out === outAtV);
        if (k < 0) k = V.inc.findIndex((it) => it.edge === cur.e);
        const ni = (k - 1 + m) % m;
        const corner = V.corners[ni];
        hs.push({ e: cur.e, dir: cur.dir, u, v, corner, kAtV: k });
        const J = V.inc[ni];
        cur = { e: J.edge, dir: J.out };
      }
      if (hs.length) faces.push(hs);
    }
  }
  // attach the corner at u (previous half-edge's corner) to each half-edge
  for (const f of faces) for (let i = 0; i < f.length; i++) f[i].cornerU = f[(i - 1 + f.length) % f.length].corner;
  return faces;
}

/** Outline points for one half-edge side: offset line from the u-corner to the v-corner. */
function halfEdgeLine(e, h, offset, startKey, endKey) {
  const side = h.dir; // traversal-right = canonical side `dir`
  const off = offsetPolylineMiter(e.pts, side * offset, 3);
  const s0 = h.cornerU[startKey], s1 = h.corner[endKey]; // distances from u and v respectively
  let a, b;
  if (h.dir > 0) {
    a = s0;
    b = e.length - s1;
  } else {
    a = s1;
    b = e.length - s0;
  }
  if (b < a) {
    const m = (a + b) / 2;
    a = b = m;
  }
  let pts = slicePolyline(off, e.cum, a, b);
  if (h.dir < 0) pts = pts.reverse();
  return pts;
}

function faceOutlines(g, f) {
  const prop = [], curb = [];
  for (const h of f) {
    const e = g.edges[h.e];
    const hw = curbHalf(e);
    const sw = sideWalkWidth(e, h.dir);
    // property line: interior vertices only (corner prop points carry the ends)
    const pl = halfEdgeLine(e, h, hw + sw, 'swI', 'swJ');
    for (let i = 1; i < pl.length - 1; i++) prop.push(pl[i]);
    for (const p of [...h.corner.prop].reverse()) prop.push(p);
    const cl = halfEdgeLine(e, h, hw, 'tA', 'tB');
    for (let i = 1; i < cl.length - 1; i++) curb.push(cl[i]);
    for (const p of [...h.corner.curb].reverse()) curb.push(p);
  }
  return { prop: dedupe(prop, 0.05), curb: dedupe(curb, 0.05) };
}

function rayToPoly(ox, oz, dx, dz, poly) {
  let best = Infinity;
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
    const ax = poly[j].x, az = poly[j].z, bx = poly[i].x, bz = poly[i].z;
    const ex = bx - ax, ez = bz - az;
    const den = dx * ez - dz * ex;
    if (Math.abs(den) < 1e-9) continue;
    const wx = ax - ox, wz = az - oz;
    const t = (wx * ez - wz * ex) / den;
    const u = (wx * dz - wz * dx) / den;
    if (t > 0.05 && u >= 0 && u <= 1 && t < best) best = t;
  }
  return best;
}

/** A landmark's footprint rectangle (pos, rot, footprint {w, d}) as four corners. */
export function footprintRect(def) {
  const fp = def.footprint || { w: 50, d: 50 };
  const r = def.rot || 0;
  const ux = { x: Math.cos(r), z: -Math.sin(r) }, uz = { x: Math.sin(r), z: Math.cos(r) };
  const c = def.pos;
  const hw = fp.w / 2, hd = fp.d / 2;
  return [
    { x: c.x - ux.x * hw - uz.x * hd, z: c.z - ux.z * hw - uz.z * hd },
    { x: c.x + ux.x * hw - uz.x * hd, z: c.z + ux.z * hw - uz.z * hd },
    { x: c.x + ux.x * hw + uz.x * hd, z: c.z + ux.z * hw + uz.z * hd },
    { x: c.x - ux.x * hw + uz.x * hd, z: c.z - ux.z * hw + uz.z * hd },
  ];
}

/**
 * Build blocks + lots.
 * opts: { districts, parks, water, landmarks }
 */
/**
 * Overpasses: a bridge edge may cross other roads with no node (the Zakim flies over Causeway St),
 * which would make the face graph non-planar. Faces are traced on a copy of the graph where each
 * such edge is cut back to two dead-end spurs, its landings up to the first crossing and from the
 * last one, so the blocks it flies over stay whole and those beside its low ramps still end at the
 * deck edge. Returns `g` itself when no bridge crosses a road.
 */
function planarFaceGraph(g) {
  const cuts = [];
  for (const e of g.edges) {
    if (!e.bridge) continue;
    let s0 = Infinity, s1 = -Infinity;
    for (const o of g.edges) {
      if (o.bridge) continue;
      for (let i = 1; i < e.pts.length; i++) {
        const a = e.pts[i - 1], b = e.pts[i];
        for (let j = 1; j < o.pts.length; j++) {
          const h = segIntersect(a, b, o.pts[j - 1], o.pts[j]);
          if (!h) continue;
          const s = e.cum[i - 1] + h.t * (e.cum[i] - e.cum[i - 1]);
          if (s < 3 || s > e.length - 3) continue; // its own junctions
          const c = o.pts[j - 1], d = o.pts[j];
          const sin = Math.abs((b.x - a.x) * (d.z - c.z) - (b.z - a.z) * (d.x - c.x)) / (Math.hypot(b.x - a.x, b.z - a.z) * Math.hypot(d.x - c.x, d.z - c.z) || 1);
          const w = (curbHalf(o) + Math.max(sideWalkWidth(o, 1), sideWalkWidth(o, -1))) / Math.max(0.3, sin) + 1;
          s0 = Math.min(s0, s - w);
          s1 = Math.max(s1, s + w);
        }
      }
    }
    if (s0 < s1) cuts.push({ e, s0: Math.max(2, s0), s1: Math.min(e.length - 2, s1) });
  }
  if (!cuts.length) return g;
  const nodes = g.nodes.slice(), edges = g.edges.slice();
  const spur = (e, from, s0, s1, nodeEnd) => {
    const pts = slicePolyline(e.pts, e.cum, s0, s1);
    const cum = cumLengths(pts);
    const id = edges.length;
    const tip = from ? pts[pts.length - 1] : pts[0];
    const v = { id: nodes.length, x: tip.x, z: tip.z, spur: true };
    const sp = { ...e, id, pts, cum, length: cum[cum.length - 1], a: from ? e.a : v.id, b: from ? v.id : e.b };
    edges.push(sp);
    nodes.push(v);
    // keep the real junction (and its corners) at the landing, now pointing at the spur
    const n = nodes[nodeEnd];
    nodes[nodeEnd] = { ...n, inc: n.inc.map((it) => (it.edge === e.id ? { ...it, edge: id } : it)) };
    // dead-end cap at the tip (as computeJunctions builds it for a degree-1 node; bridges have no sidewalk)
    const q = from ? pts[pts.length - 2] : pts[1];
    const l = Math.hypot(q.x - tip.x, q.z - tip.z) || 1;
    const d = { x: (q.x - tip.x) / l, z: (q.z - tip.z) / l }, p = { x: -d.z, z: d.x }, hw = curbHalf(e);
    const Pi = { x: v.x + p.x * hw, z: v.z + p.z * hw }, Pj = { x: v.x - p.x * hw, z: v.z - p.z * hw };
    v.inc = [{ edge: id, out: from ? -1 : 1, d, p, ang: Math.atan2(d.z, d.x), hw, swR: 0, swL: 0 }];
    v.corners = [{ node: v.id, i: id, j: id, ii: 0, jj: 0, theta: Math.PI * 2, convex: false, curb: [Pi, Pj], prop: [Pi, Pj], tA: 0, tB: 0, swI: 0, swJ: 0 }];
  };
  for (const { e, s0, s1 } of cuts) {
    spur(e, true, 0, s0, e.a);
    spur(e, false, s1, e.length, e.b);
    edges[e.id] = { ...e, faceless: true };
  }
  return { nodes, edges, overpasses: cuts.length };
}

export function buildBlocks(g0, { districts, parks, water, landmarks }) {
  const bridgeEdges = g0.edges.filter((e) => e.bridge);
  const g = planarFaceGraph(g0);
  const faces = traceFaces(g);
  const blocks = [];
  const lots = [];
  const fps = landmarks.map((l) => ({ id: l.id, rect: footprintRect(l) }));
  // bounding boxes first: with a doubled map most lots are far from any given water or park polygon
  // [perf] and the edges of each polygon bucketed by z (pointInPolyIndexed: the same answer)
  const wbb = water.map((w) => ({ ix: polyEdgeIndex(w.poly), bb: polyBounds(w.poly) }));
  const inWater = (x, z) => wbb.some(({ ix, bb }) => x >= bb.minX && x <= bb.maxX && z >= bb.minZ && z <= bb.maxZ && pointInPolyIndexed(x, z, ix));
  const pbb = parks.map((p) => ({ p, bb: polyBounds(p.poly) }));
  const inParkBB = (x, z) => pbb.filter(({ bb }) => x >= bb.minX && x <= bb.maxX && z >= bb.minZ && z <= bb.maxZ).map(({ p }) => p);
  const keep = campusKeepouts(districts, parks);

  for (const f of faces) {
    const { prop, curb } = faceOutlines(g, f);
    // node polygon decides inner/outer (robust even if outlines self-touch)
    const npoly = f.map((h) => g.nodes[h.u]);
    const nArea = polyArea(npoly);
    const area = Math.abs(polyArea(prop));
    const blk = { id: blocks.length, prop, curb, area, halfEdges: f, kind: 'urban', holes: [] };
    blocks.push(blk);
    if (nArea >= 0 || f.length < 2) {
      blk.kind = 'outer';
      continue;
    }
    if (prop.length < 3 || area < 60) {
      blk.kind = 'island';
      continue;
    }
    // sample-based classification
    const bb = polyBounds(prop);
    const step = Math.max(4, Math.sqrt(area / 300));
    let n = 0, nw = 0;
    const parkHits = new Map();
    for (let x = bb.minX + step / 2; x < bb.maxX; x += step) {
      for (let z = bb.minZ + step / 2; z < bb.maxZ; z += step) {
        if (!pointInPoly(x, z, prop)) continue;
        n++;
        if (inWater(x, z)) nw++;
        for (const p of inParkBB(x, z)) if (pointInPoly(x, z, p.poly)) parkHits.set(p, (parkHits.get(p) || 0) + 1);
      }
    }
    if (n === 0) {
      blk.kind = 'island';
      continue;
    }
    const c = polyAreaCentroid(prop);
    blk.center = c;
    const d = districtOf(districts, c.x, c.z);
    blk.district = d ? d.id : null;
    if (nw / n > 0.3) {
      blk.kind = 'water';
      continue;
    }
    let bestPark = null, bp = 0;
    for (const [p, k] of parkHits) if (k > bp) {
      bp = k;
      bestPark = p;
    }
    if (bestPark && bp / n > 0.5) {
      blk.kind = bestPark.kind;
      blk.park = bestPark.id;
      // ponds fully inside become holes in the park surface
      for (const w of water) if (w.poly.every((p) => pointInPoly(p.x, p.z, prop))) blk.holes.push(w.poly);
      continue;
    }
    if (area < 350) {
      blk.kind = 'island';
      continue;
    }
    blk.lots = subdivide(g, blk, f, prop, d, districts, pbb, fps, bridgeEdges, inWater, lots, keep);
  }
  // walled campuses (Harvard Yard, HBS): brick walls along the property line, open at the gates
  for (const blk of blocks) {
    if (blk.kind === 'outer' || blk.kind === 'water' || blk.kind === 'island' || !blk.district) continue;
    const d = districts.find((q) => q.id === blk.district);
    // only blocks really inside the campus (not ones that fall back to it as the nearest district)
    if (d && d.wall && pointInPoly(blk.center.x, blk.center.z, d.poly)) blk.walls = wallRuns(g, blk, d.wall, keep);
  }
  return { blocks, lots, faces };
}

/**
 * Walled campuses: gates (circles on the property line) and the footpaths of the parks inside the
 * district (corridors). Lots keep clear of both, walls open at both.
 * -> [{ a, b, r }] segments with a clearance radius (a gate is a zero-length segment).
 */
function campusKeepouts(districts, parks) {
  const out = [];
  for (const d of districts) {
    if (!d.wall) continue;
    const gw = d.wall.gateW ?? 5;
    for (const q of d.wall.gates || []) out.push({ a: q, b: q, r: gw / 2, gate: true, district: d.id });
    for (const p of parks) {
      if (!p.paths || !p.poly.some((q) => pointInPoly(q.x, q.z, d.poly))) continue;
      for (const path of p.paths) for (let i = 1; i < path.pts.length; i++) out.push({ a: path.pts[i - 1], b: path.pts[i], r: path.w / 2 + 0.8, district: d.id });
    }
  }
  for (const k of out) k.bb = { minX: Math.min(k.a.x, k.b.x) - k.r, maxX: Math.max(k.a.x, k.b.x) + k.r, minZ: Math.min(k.a.z, k.b.z) - k.r, maxZ: Math.max(k.a.z, k.b.z) + k.r };
  return out;
}

/** Distance from segment k (a-b) to polygon `poly` (0 when they touch or overlap). */
function segPolyDist(k, poly) {
  if (pointInPoly(k.a.x, k.a.z, poly) || pointInPoly(k.b.x, k.b.z, poly)) return 0;
  let d = Infinity;
  for (let i = 0; i < poly.length; i++) {
    const p = poly[i], q = poly[(i + 1) % poly.length];
    if (segIntersect(k.a, k.b, p, q)) return 0;
    d = Math.min(d, distToSegment(p.x, p.z, k.a.x, k.a.z, k.b.x, k.b.z).d, distToSegment(k.a.x, k.a.z, p.x, p.z, q.x, q.z).d, distToSegment(k.b.x, k.b.z, p.x, p.z, q.x, q.z).d);
  }
  return d;
}

/**
 * Wall runs along a block's property line: the stretches fronting the district's walled streets
 * (all of them when spec.streets is absent), cut open at the gates and where a footpath leaves the
 * block. -> [{ pts:[{x,z}], h, inward, fence }] (inward: offset sign that points into the block)
 */
function wallRuns(g, blk, spec, keep) {
  const ring = [...blk.prop, blk.prop[0]];
  const streets = spec.streets ? new Set(spec.streets) : null;
  const inward = polyArea(blk.prop) < 0 ? 1 : -1;
  const hs = blk.halfEdges.map((h) => ({ e: g.edges[h.e], off: curbHalf(g.edges[h.e]) + sideWalkWidth(g.edges[h.e], h.dir) }));
  // 1 m samples round the ring, each tagged wall / open
  const S = [];
  for (let i = 1; i < ring.length; i++) {
    const a = ring[i - 1], b = ring[i];
    const L = Math.hypot(b.x - a.x, b.z - a.z);
    const n = Math.max(1, Math.ceil(L));
    for (let k = 0; k < n; k++) S.push({ x: a.x + ((b.x - a.x) * k) / n, z: a.z + ((b.z - a.z) * k) / n });
  }
  for (const q of S) {
    let best = null, err = Infinity;
    for (const h of hs) {
      const v = Math.abs(closestOnPolyline(h.e.pts, q.x, q.z).d - h.off);
      if (v < err) {
        err = v;
        best = h.e;
      }
    }
    q.on = !!best && err < 6 && (!streets || streets.has(best.name));
    if (!q.on) continue;
    for (const k of keep) {
      if (q.x < k.bb.minX || q.x > k.bb.maxX || q.z < k.bb.minZ || q.z > k.bb.maxZ) continue;
      if (distToSegment(q.x, q.z, k.a.x, k.a.z, k.b.x, k.b.z).d < k.r + 0.5) {
        q.on = false;
        break;
      }
    }
  }
  // runs of consecutive wall samples (the ring is closed: a run may wrap past the start)
  const n = S.length;
  const runs = [];
  let start = S.findIndex((q) => !q.on);
  if (start < 0) {
    runs.push({ pts: [...S, S[0]], h: spec.h ?? 2.2, inward, closed: true, fence: !!spec.fence });
    return runs;
  }
  let cur = null;
  for (let k = 1; k <= n; k++) {
    const q = S[(start + k) % n];
    if (q.on) {
      if (!cur) cur = [];
      cur.push(q);
    } else if (cur) {
      if (cur.length >= 3) runs.push({ pts: cur, h: spec.h ?? 2.2, inward, fence: !!spec.fence });
      cur = null;
    }
  }
  if (cur && cur.length >= 3) runs.push({ pts: cur, h: spec.h ?? 2.2, inward, fence: !!spec.fence });
  return runs;
}

/** True when `poly` comes within the deck half-width + 6 m of any elevated bridge centerline. */
const deckSamples = new WeakMap();
function underDeck(poly, bridgeEdges) {
  const bb = polyBounds(poly);
  for (const be of bridgeEdges) {
    if (!be.bridge.deck) continue;
    const lim = curbHalf(be) + 6;
    let S = deckSamples.get(be);
    if (!S) {
      S = [];
      for (let i = 0; i + 1 < be.pts.length; i++) {
        const a = be.pts[i], b = be.pts[i + 1];
        const n = Math.max(1, Math.ceil(Math.hypot(b.x - a.x, b.z - a.z) / 2));
        for (let k = 0; k <= n; k++) S.push({ x: a.x + (b.x - a.x) * (k / n), z: a.z + (b.z - a.z) * (k / n) });
      }
      S.bb = polyBounds(S);
      deckSamples.set(be, S);
    }
    // whole deck out of reach of this lot: skip its samples (most lots are nowhere near a bridge)
    if (S.bb.minX > bb.maxX + lim || S.bb.maxX < bb.minX - lim || S.bb.minZ > bb.maxZ + lim || S.bb.maxZ < bb.minZ - lim) continue;
    for (const s of S) {
      if (s.x < bb.minX - lim || s.x > bb.maxX + lim || s.z < bb.minZ - lim || s.z > bb.maxZ + lim) continue;
      if (pointInPoly(s.x, s.z, poly)) return true;
      for (let i = 0; i < poly.length; i++) {
        const a = poly[i], b = poly[(i + 1) % poly.length];
        if (distToSegment(s.x, s.z, a.x, a.z, b.x, b.z).d < lim) return true;
      }
    }
  }
  return false;
}

function subdivide(g, blk, f, prop, d0, districts, pbb, fps, bridgeEdges, inWater, lots, keep = []) {
  const out = [];
  const rng = new RNG(`block-${Math.round(blk.center.x)}-${Math.round(blk.center.z)}`);
  // frontage order: wider/more important streets first so corner lots face them
  const rank = { boulevard: 5, avenue: 4, street: 3, lane: 2, bridge: 0, highway: 0 };
  const hs = [...f].filter((h) => {
    const e = g.edges[h.e];
    return !e.bridge && e.type !== 'highway' && !e.noLots;
  });
  hs.sort((a, b) => (rank[g.edges[b.e].type] || 0) - (rank[g.edges[a.e].type] || 0) || g.edges[b.e].length - g.edges[a.e].length);
  const blocked = (q) => {
    if (inWater(q.x, q.z)) return true;
    for (const { p, bb } of pbb) if (q.x >= bb.minX && q.x <= bb.maxX && q.z >= bb.minZ && q.z <= bb.maxZ && pointInPoly(q.x, q.z, p.poly)) return true;
    return false;
  };
  // a park corner poking into the lot (its corners and centre can all be clear of a park's wedge)
  const parkPoke = (poly) => {
    const lb = polyBounds(poly);
    for (const { p, bb } of pbb) {
      if (bb.minX > lb.maxX || bb.maxX < lb.minX || bb.minZ > lb.maxZ || bb.maxZ < lb.minZ) continue;
      if (p.poly.some((q) => q.x >= lb.minX && q.x <= lb.maxX && q.z >= lb.minZ && q.z <= lb.maxZ && pointInPoly(q.x, q.z, poly))) return true;
    }
    return false;
  };
  for (const h of hs) {
    const e = g.edges[h.e];
    const hw = curbHalf(e);
    const sw = sideWalkWidth(e, h.dir);
    const line = halfEdgeLine(e, h, hw + sw, 'swI', 'swJ');
    if (line.length < 2) continue;
    // walk along the frontage polyline
    const segs = [];
    let total = 0;
    for (let i = 1; i < line.length; i++) {
      const L = Math.hypot(line[i].x - line[i - 1].x, line[i].z - line[i - 1].z);
      segs.push({ a: line[i - 1], b: line[i], L, s0: total });
      total += L;
    }
    const at = (s) => {
      for (const sg of segs) {
        if (s <= sg.s0 + sg.L || sg === segs[segs.length - 1]) {
          const t = sg.L > 0 ? Math.max(0, Math.min(1, (s - sg.s0) / sg.L)) : 0;
          return { x: sg.a.x + (sg.b.x - sg.a.x) * t, z: sg.a.z + (sg.b.z - sg.a.z) * t };
        }
      }
      return line[line.length - 1];
    };
    let s = 0.3;
    let lastLot = null, styleGap = false;
    while (s < total - 3) {
      const mid = at(Math.min(total, s + 4));
      const dd = districtOf(districts, mid.x, mid.z) || d0;
      // where a detached three-decker row meets another style along a frontage (a district line: the
      // Brighton Avenue shops against the Allston houses) leave a side passage, so the porches and
      // side bays of the one never run into the party wall of the other
      if (lastLot && lastLot.styleId !== dd.style && (lastLot.styleId === 'triple_decker' || dd.style === 'triple_decker') && !styleGap) {
        styleGap = true;
        s += 2.6;
        continue;
      }
      styleGap = false;
      const P = LOT_PARAMS[dd.style] || LOT_PARAMS.brownstone;
      let w = rng.float(P.w[0], P.w[1]);
      if (total - (s + w) < P.w[0] * 0.7) w = total - s - 0.3; // absorb the remainder
      if (w < 4.5) break;
      let a = at(s), b = at(s + w);
      const fx = b.x - a.x, fz = b.z - a.z;
      const fl = Math.hypot(fx, fz) || 1;
      const ux = fx / fl, uz = fz / fl;
      const inx = -uz, inz = ux; // right of travel = into the block
      // walled campus frontage: the halls stand back behind a lawn forecourt, the wall well clear of
      // their ground-floor windows (the Yard fence along Massachusetts Avenue)
      const walled = dd.wall && pointInPoly(mid.x, mid.z, dd.poly) && (!dd.wall.streets || dd.wall.streets.includes(e.name));
      const fc = walled ? rng.float(5, 8) : 0;
      if (fc) {
        a = { x: a.x + inx * fc, z: a.z + inz * fc };
        b = { x: b.x + inx * fc, z: b.z + inz * fc };
      }
      // available depth: distance to the far side of the block
      const mx = (a.x + b.x) / 2 + inx * 0.2, mz = (a.z + b.z) / 2 + inz * 0.2;
      const far = Math.min(rayToPoly(mx, mz, inx, inz, prop), rayToPoly(a.x + ux * 0.5 + inx * 0.2, a.z + uz * 0.5 + inz * 0.2, inx, inz, prop), rayToPoly(b.x - ux * 0.5 + inx * 0.2, b.z - uz * 0.5 + inz * 0.2, inx, inz, prop));
      let depth = rng.float(P.d[0], P.d[1]);
      if (far < P.d[0] * 2) depth = Math.min(depth, far - 0.4);
      else depth = Math.min(depth, far / 2 - 0.3);
      let placed = null;
      for (const k of [1, 0.78, 0.6]) {
        const dep = depth * k;
        if (dep < 6) break;
        const poly = [
          { x: a.x, z: a.z },
          { x: b.x, z: b.z },
          { x: b.x + inx * dep, z: b.z + inz * dep },
          { x: a.x + inx * dep, z: a.z + inz * dep },
        ];
        const shrink = poly.map((p) => ({ x: p.x * 0.96 + (a.x + b.x + inx * dep) * 0.02, z: p.z * 0.96 + (a.z + b.z + inz * dep) * 0.02 }));
        if (!shrink.every((p) => pointInPoly(p.x, p.z, prop))) continue;
        const cx = (a.x + b.x) / 2 + inx * dep / 2, cz = (a.z + b.z) / 2 + inz * dep / 2;
        if (blocked({ x: cx, z: cz }) || poly.some(blocked) || parkPoke(poly)) continue;
        if (fps.some((fp) => convexOverlap(poly, fp.rect, 0.5))) continue;
        // a lot shallower than its house: only where the house reaching past the lot's back stays
        // inside the block (another lot behind it), never where it would stand in the next street
        if (P.houseD && dep < P.houseD) {
          const hd = P.houseD;
          const env = [
            { x: b.x + inx * hd, z: b.z + inz * hd },
            { x: a.x + inx * hd, z: a.z + inz * hd },
          ];
          const inner = [...env, { x: (env[0].x + env[1].x) / 2, z: (env[0].z + env[1].z) / 2 }].map((p) => ({ x: p.x * 0.96 + (a.x + b.x) * 0.02, z: p.z * 0.96 + (a.z + b.z) * 0.02 }));
          if (!inner.every((p) => pointInPoly(p.x, p.z, prop)) || env.some(blocked)) continue;
          const envPoly = [poly[0], poly[1], env[0], env[1]];
          if (parkPoke(envPoly) || fps.some((fp) => convexOverlap(envPoly, fp.rect, 0.5))) continue;
        }
        // walled campuses: lots keep clear of the gates and of the footpaths running in from them
        if (keep.length) {
          const lb = polyBounds(poly);
          if (keep.some((k) => k.bb.minX < lb.maxX && k.bb.maxX > lb.minX && k.bb.minZ < lb.maxZ && k.bb.maxZ > lb.minZ && segPolyDist(k, poly) < k.r)) continue;
        }
        // keep a clear corridor under every elevated deck: the lot must not overlap the deck
        // footprint (plus margin) anywhere, not only at its corners
        if (underDeck(poly, bridgeEdges)) continue;
        if (out.some((l) => convexOverlap(poly, l.poly, -0.08))) continue;
        placed = { poly, dep, cx, cz };
        break;
      }
      if (!placed) {
        s += 2.5;
        lastLot = null;
        continue;
      }
      const [f0, f1] = dd.floors;
      const r = rng.next();
      const floors = TALL.has(dd.style) ? Math.round(f0 + (f1 - f0) * r * r * r) : rng.int(f0, f1);
      const lot = {
        poly: placed.poly,
        front: { a: { x: a.x, z: a.z }, b: { x: b.x, z: b.z } },
        normal: { x: -inx, z: -inz },
        center: { x: placed.cx, z: placed.cz },
        width: fl,
        depth: placed.dep,
        yaw: Math.atan2(-inx, -inz),
        district: dd.id,
        style: builtStyle(dd.style),
        styleId: dd.style,
        floors,
        street: e.name,
        block: blk.id,
        edge: e.id,
        corner: false,
      };
      if (!lastLot && out.length) lot.corner = true;
      out.push(lot);
      lots.push(lot);
      lastLot = lot;
      s += w;
    }
  }
  return out;
}
