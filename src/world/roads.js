// Road network: turns the authored ROADS polylines (mapdata.js) into a planar road graph with
// real junction geometry, driving lanes with turn connectors and traffic-signal phases.
// Pure data (no three.js) so it can also run in node tools (tools are core-owned; this module
// just stays import-safe).
//
//   graph = buildRoadGraph(ROADS, ROAD_TYPES)
//     nodes: [{ id, x, z, edges:[edgeId], inc:[...sorted incident info], corners:[...], signal?, crosswalk }]
//     edges: [{ id, a, b, pts, cum, length, type, width, lanes, oneway, name, median, parking,
//               swL, swR, verge, curb, surface, bridge?:{deck, ramp}, foot, setA, setB, lanesFwd, lanesBack, laneW }]
//   computeJunctions(graph)   corner fillets, setbacks, junction polygons (mutates nodes/edges)
//   buildLanes(graph)         graph.lanes (+ connectors through intersections)
//   assignSignals(graph)      node.signal = { phases, cycle, offset, allRed }
//   signalState(graph, nodeId, time)
import { segIntersect, polylineLength, cumLengths, dedupe, closestOnPolyline, lineIntersect, normAngle, offsetPolylineMiter, slicePolyline, locate, lerpAt } from './geom.js';
import { hash2 } from '../core/rng.js';

const TAU = Math.PI * 2;

export function edgeProps(road, types) {
  const t = types[road.type] || types.street;
  const sw = road.sidewalk ?? t.sidewalk ?? 0;
  const isBridge = !!road.bridge;
  // surface light rail: a raised, curbed central reservation (it is the median) with platforms
  const tram = road.tram ? { width: road.tram.width ?? TRAM_W, platform: road.tram.platform ?? TRAM_PLATFORM, stations: road.tram.stations || [], ends: road.tram.ends || [] } : null;
  return {
    name: road.name,
    type: road.type,
    width: road.width ?? t.width,
    lanes: road.lanes ?? t.lanes,
    median: tram ? Math.max(road.median ?? 0, tram.width) : road.median ?? t.median ?? 0,
    tram,
    parking: !!(road.parking ?? t.parking),
    verge: t.verge || 0,
    swL: Array.isArray(sw) ? sw[0] : sw,
    swR: Array.isArray(sw) ? sw[1] : sw,
    curb: t.curb ?? 4,
    speed: t.speed ?? 11,
    surface: road.surface || t.surface || 'asphalt',
    markings: t.markings || 'street',
    oneway: !!road.oneway,
    // right in / right out where it meets a road with a median: no left turns across that median, no crosswalk over it
    rightInOut: !!road.rightInOut,
    bridge: isBridge ? { deck: road.bridge.deck ?? 6, structure: road.bridge.structure || null, mainSpan: road.bridge.mainSpan || null, arches: road.bridge.arches || 0 } : null,
    // footbridge: walkers only (a 'lane' road: no traffic spawns there and it joins no street)
    foot: !!road.foot,
    // a back street with no lots of its own (the backs of the next street's lots face it)
    noLots: !!road.noLots,
  };
}

const compatible = (p, q) =>
  p.name === q.name && p.type === q.type && p.width === q.width && p.lanes === q.lanes && p.oneway === q.oneway && !p.bridge === !q.bridge && p.median === q.median && !p.tram === !q.tram;

// --- surface light rail (Green Line) ---------------------------------------------------------------
// ROADS entries that carry street track get `tram: { width?, platform?, stations?: [{ name, at: [x, n], len? }],
// ends?: [{ at: [x, n], kind }] }`. ends say what lies past each end of the line (matched to the nearer
// chain end): 'portal' (it dives into the subway there), 'hidden' (it runs on past the built map) or
// 'terminus' (the line ends: cars change ends); an end with none is 'open'.
// The reservation is the road's median (default 7.5 m); traffic lanes run either side of it. A station
// sits at a junction: each tram edge leaving that node gets a far-side platform for the trams that
// depart along it (so the two directions' platforms are staggered across the cross street), and the
// travel lanes on that side swing out by the platform width alongside it, into the parking lane.
export const TRAM_W = 7.5, TRAM_PLATFORM = 3, TRAM_PLATFORM_LEN = 46, TRAM_TAPER = 18;
// metres from the edge's setback to the platform's start (crosswalk + reservation nose)
export const TRAM_LEAD = 7;
/** Platforms per tram edge: e.tramStops = [{ name, end: 'A'|'B', side, z0, z1, taper, platform, lead, len, node }]. */
export function assignTramStations(g) {
  for (const e of g.edges) e.tramStops = [];
  const done = new Set();
  // a reservation needs a street wide enough for its lanes outside it (ROADS width must allow for it)
  const warned = new Set();
  for (const e of g.edges) {
    if (!e.tram || e.oneway || warned.has(e.road)) continue;
    const lay = laneLayout(e), per = Math.max(1, Math.floor(e.lanes / 2));
    if (e.median / 2 + per * lay.laneW + (e.parking ? 2.3 : 0.35) > e.width / 2 + 0.01) {
      warned.add(e.road);
      console.warn(`[layout] tram road ${e.name}: width ${e.width} m is too narrow for a ${e.median} m reservation and ${e.lanes} lanes`);
    }
  }
  for (const e of g.edges) {
    if (!e.tram) continue;
    for (const st of e.tram.stations) {
      if (done.has(st)) continue;
      const x = st.at[0], z = -st.at[1];
      // the station's junction: the nearest node joining a tram edge of this road
      let best = null, bd = 45;
      for (const n of g.nodes) {
        const d = Math.hypot(n.x - x, n.z - z);
        if (d < bd && n.inc.some((it) => g.edges[it.edge].tram === e.tram)) {
          bd = d;
          best = n;
        }
      }
      if (!best) {
        console.warn(`[layout] tram station ${st.name || '?'} on ${e.name}: no junction within 45 m`);
        continue;
      }
      done.add(st);
      for (const it of best.inc) {
        const te = g.edges[it.edge];
        if (te.tram !== e.tram || te.oneway) continue;
        const atA = te.a === best.id;
        const s0 = te.setA || 0, s1 = te.length - (te.setB || 0);
        const lead = TRAM_LEAD;
        let len = st.len ?? TRAM_PLATFORM_LEN, taper = TRAM_TAPER;
        const room = s1 - s0 - lead - 10;
        if (room < len + taper) {
          len = Math.min(len, room - taper);
          if (len < 20) {
            taper = Math.max(8, room - 20);
            len = room - taper;
          }
        }
        if (len < 18) {
          console.warn(`[layout] tram station ${st.name || '?'}: edge ${te.id} too short for a platform`);
          continue;
        }
        const z0 = atA ? s0 : s1 - lead - len, z1 = atA ? s0 + lead + len : s1;
        te.tramStops.push({ name: st.name || '', end: atA ? 'A' : 'B', side: atA ? 1 : -1, z0, z1, taper, platform: te.tram.platform, lead, len, node: best.id });
      }
    }
  }
}
/** How far the travel lanes on `side` (+1 right of the canonical direction) are pushed out at s. */
export function tramBump(e, side, s) {
  let b = 0;
  for (const t of e.tramStops || []) {
    if (t.side !== side) continue;
    const lo = t.end === 'A' ? -Infinity : t.z0 - t.taper, hi = t.end === 'B' ? Infinity : t.z1 + t.taper;
    if (s <= lo || s >= hi) continue;
    const u = s < t.z0 ? (s - lo) / t.taper : s > t.z1 ? (hi - s) / t.taper : 1;
    const k = Math.min(1, u);
    b = Math.max(b, t.platform * k * k * (3 - 2 * k));
  }
  return b;
}
/** Travel-lane band on `side` at s: inner / outer edge offsets (magnitudes from the centreline);
 * s = null gives the plain band (no platform). */
export function laneBand(e, side, s) {
  const lay = e.layout || laneLayout(e);
  const M = e.median || 0, per = (side > 0 ? lay.fwd : lay.back).length || lay.fwd.length;
  const inner = M / 2, outer = M / 2 + per * lay.laneW;
  const b = s !== null && e.tramStops && e.tramStops.length ? tramBump(e, side, s) : 0;
  if (!b) return { inner, outer };
  return { inner: inner + b, outer: Math.min(outer + b, e.width / 2 - 0.45) };
}
/** Points of `base` (starting at edge parameter sBase) pushed sideways by off(s) along miter normals. */
export function offsetVar(base, sBase, off) {
  const N = offsetPolylineMiter(base, 1, 2);
  const c = cumLengths(base);
  return base.map((p, i) => {
    const o = off(sBase + c[i]);
    return { x: p.x + (N[i].x - p.x) * o, z: p.z + (N[i].z - p.z) * o };
  });
}

/** Build the planar road graph: split at crossings, snap T-junctions, merge close nodes. */
export function buildRoadGraph(roads, types, { snap = 12, cluster = 2.5 } = {}) {
  const R = roads
    .map((road, ri) => ({ ri, road, props: edgeProps(road, types), pts: dedupe(road.pts) }))
    .filter((r) => r.pts.length >= 2 && polylineLength(r.pts) > 1);
  const closed = (r) => {
    const a = r.pts[0], b = r.pts[r.pts.length - 1];
    return Math.hypot(a.x - b.x, a.z - b.z) < 0.5;
  };
  // bounding boxes (grown by `pad`) prune the all-pairs tests below: with a doubled map most road
  // pairs are kilometres apart. They only skip pairs that cannot interact, so the graph is unchanged.
  const bbOf = (pts) => {
    let x0 = Infinity, z0 = Infinity, x1 = -Infinity, z1 = -Infinity;
    for (const p of pts) {
      if (p.x < x0) x0 = p.x;
      if (p.x > x1) x1 = p.x;
      if (p.z < z0) z0 = p.z;
      if (p.z > z1) z1 = p.z;
    }
    return { x0, z0, x1, z1 };
  };
  const nearBB = (bb, x, z, pad) => x >= bb.x0 - pad && x <= bb.x1 + pad && z >= bb.z0 - pad && z <= bb.z1 + pad;
  for (const r of R) r.bb = bbOf(r.pts);

  // --- 1. snap open endpoints onto nearby roads (T-junctions / near misses)
  for (const r of R) {
    if (closed(r)) continue;
    for (const end of [0, 1]) {
      const idx = end ? r.pts.length - 1 : 0;
      const E = r.pts[idx];
      let best = null;
      for (const o of R) {
        if (o === r) continue;
        if (o.props.bridge && r.props.bridge) continue;
        if (!nearBB(o.bb, E.x, E.z, snap)) continue;
        const c = closestOnPolyline(o.pts, E.x, E.z);
        if (c.d < snap && (!best || c.d < best.c.d)) best = { o, c };
      }
      if (!best) continue;
      const { o, c } = best;
      const oLen = polylineLength(o.pts);
      // prefer snapping to the other road's endpoint when close to it
      let target = { x: c.x, z: c.z };
      if (c.s < 6) target = { ...o.pts[0] };
      else if (oLen - c.s < 6) target = { ...o.pts[o.pts.length - 1] };
      // do not drag an endpoint across a long distance relative to its first segment
      const nb = r.pts[end ? idx - 1 : 1];
      const segL = Math.hypot(nb.x - E.x, nb.z - E.z);
      if (Math.hypot(target.x - E.x, target.z - E.z) > segL * 0.6) continue;
      r.pts[idx] = target;
      r.bb = bbOf(r.pts);
    }
  }

  // --- 2. collect cut points: endpoints, crossings, and points where an endpoint touches another road
  const cuts = []; // {r, s, x, z}
  for (const r of R) {
    r.cum = cumLengths(r.pts);
    r.len = r.cum[r.cum.length - 1];
    cuts.push({ r, s: 0, x: r.pts[0].x, z: r.pts[0].z });
    cuts.push({ r, s: r.len, x: r.pts[r.pts.length - 1].x, z: r.pts[r.pts.length - 1].z });
  }
  const nearEnd = (r, s, tol = 3) => s < tol || s > r.len - tol;
  // endpoint snapping above may have moved an end: refresh the boxes before the crossing tests
  for (const r of R) r.bb = bbOf(r.pts);
  for (let a = 0; a < R.length; a++) {
    for (let b = a; b < R.length; b++) {
      const A = R[a], B = R[b];
      if (A.bb.x0 > B.bb.x1 || B.bb.x0 > A.bb.x1 || A.bb.z0 > B.bb.z1 || B.bb.z0 > A.bb.z1) continue;
      for (let i = 1; i < A.pts.length; i++) {
        for (let j = 1; j < B.pts.length; j++) {
          if (A === B && Math.abs(i - j) <= 1) continue;
          if (A === B && closed(A) && ((i === 1 && j === B.pts.length - 1) || (j === 1 && i === A.pts.length - 1))) continue;
          const h = segIntersect(A.pts[i - 1], A.pts[i], B.pts[j - 1], B.pts[j]);
          if (!h) continue;
          const sA = A.cum[i - 1] + h.t * (A.cum[i] - A.cum[i - 1]);
          const sB = B.cum[j - 1] + h.u * (B.cum[j] - B.cum[j - 1]);
          // bridges only connect at their ends (they fly over everything else)
          if (A.props.bridge && !nearEnd(A, sA)) continue;
          if (B.props.bridge && !nearEnd(B, sB)) continue;
          cuts.push({ r: A, s: sA, x: h.x, z: h.z });
          cuts.push({ r: B, s: sB, x: h.x, z: h.z });
        }
      }
    }
  }
  // endpoints lying on another road's interior
  for (const r of R) {
    for (const end of [0, 1]) {
      const E = r.pts[end ? r.pts.length - 1 : 0];
      for (const o of R) {
        if (o === r || !nearBB(o.bb, E.x, E.z, 0.75)) continue;
        const c = closestOnPolyline(o.pts, E.x, E.z);
        if (c.d < 0.75) {
          if (o.props.bridge && !nearEnd(o, c.s)) continue;
          if (r.props.bridge && o.props.bridge) continue;
          cuts.push({ r: o, s: c.s, x: E.x, z: E.z });
        }
      }
    }
  }

  // --- 3. cluster cut points into nodes (union-find on proximity)
  const parent = cuts.map((_, i) => i);
  const find = (i) => (parent[i] === i ? i : (parent[i] = find(parent[i])));
  const cell = (v) => Math.floor(v / (cluster * 2));
  const grid = new Map();
  cuts.forEach((c, i) => {
    const k = `${cell(c.x)},${cell(c.z)}`;
    if (!grid.has(k)) grid.set(k, []);
    grid.get(k).push(i);
  });
  cuts.forEach((c, i) => {
    const cx = cell(c.x), cz = cell(c.z);
    for (let dx = -1; dx <= 1; dx++)
      for (let dz = -1; dz <= 1; dz++) {
        const list = grid.get(`${cx + dx},${cz + dz}`);
        if (!list) continue;
        for (const j of list) {
          if (j <= i) continue;
          const d = cuts[j];
          if (Math.hypot(d.x - c.x, d.z - c.z) < cluster) parent[find(j)] = find(i);
        }
      }
  });
  const nodeOf = new Map();
  const nodes = [];
  cuts.forEach((c, i) => {
    const root = find(i);
    if (!nodeOf.has(root)) {
      nodeOf.set(root, nodes.length);
      nodes.push({ id: nodes.length, sx: 0, sz: 0, n: 0 });
    }
    const n = nodes[nodeOf.get(root)];
    n.sx += c.x;
    n.sz += c.z;
    n.n++;
    c.node = n.id;
  });
  for (const n of nodes) {
    n.x = n.sx / n.n;
    n.z = n.sz / n.n;
    delete n.sx;
    delete n.sz;
    delete n.n;
  }

  // --- 4. split roads into edges between consecutive nodes
  let edges = [];
  for (const r of R) {
    const rc = cuts.filter((c) => c.r === r).sort((p, q) => p.s - q.s);
    for (let k = 1; k < rc.length; k++) {
      const c0 = rc[k - 1], c1 = rc[k];
      if (c0.node === c1.node && c1.s - c0.s < 5) continue;
      if (c1.s - c0.s < 0.3) continue;
      const pts = [{ x: nodes[c0.node].x, z: nodes[c0.node].z }];
      for (let v = 0; v < r.pts.length; v++) {
        if (r.cum[v] > c0.s + 0.75 && r.cum[v] < c1.s - 0.75) pts.push({ x: r.pts[v].x, z: r.pts[v].z });
      }
      pts.push({ x: nodes[c1.node].x, z: nodes[c1.node].z });
      edges.push({ a: c0.node, b: c1.node, pts: dedupe(pts), ...r.props, bridge: r.props.bridge ? { ...r.props.bridge } : null, road: r.ri });
    }
  }
  // drop exact duplicates (two authored roads covering the same span)
  const seen = new Map();
  edges = edges.filter((e) => {
    const k = e.a < e.b ? `${e.a}-${e.b}` : `${e.b}-${e.a}`;
    const L = polylineLength(e.pts);
    const prev = seen.get(k);
    if (prev && Math.abs(prev - L) < Math.max(3, L * 0.1)) return false;
    seen.set(k, L);
    return true;
  });

  const g = { nodes, edges };
  reindex(g);
  contractShortEdges(g);
  mergePassThrough(g);
  pruneStubs(g);
  reindex(g);
  for (const e of g.edges) {
    e.cum = cumLengths(e.pts);
    e.length = e.cum[e.cum.length - 1];
    // cable-stayed main span (given in northings): constant deck height between the towers
    if (e.bridge && e.bridge.mainSpan) {
      const sAt = (n) => {
        for (let i = 1; i < e.pts.length; i++) {
          const a = e.pts[i - 1], c = e.pts[i];
          const t = (-n - a.z) / (c.z - a.z || 1e-9);
          if (t >= 0 && t <= 1) return e.cum[i - 1] + t * (e.cum[i] - e.cum[i - 1]);
        }
        return null;
      };
      const sa = sAt(e.bridge.mainSpan[0]), sb = sAt(e.bridge.mainSpan[1]);
      if (sa !== null && sb !== null) e.bridge.flat = [Math.min(sa, sb), Math.max(sa, sb)];
    }
  }
  sortIncident(g);
  return g;
}

function reindex(g) {
  g.nodes = g.nodes.filter((n) => !n.dead);
  g.edges = g.edges.filter((e) => !e.dead && e.a !== e.b);
  const map = new Map();
  g.nodes.forEach((n, i) => {
    map.set(n.id, i);
    n.id = i;
    n.edges = [];
  });
  g.edges.forEach((e, i) => {
    e.id = i;
    e.a = map.get(e.a);
    e.b = map.get(e.b);
    g.nodes[e.a].edges.push(i);
    g.nodes[e.b].edges.push(i);
  });
  // drop isolated nodes
  if (g.nodes.some((n) => n.edges.length === 0)) {
    for (const n of g.nodes) if (n.edges.length === 0) n.dead = true;
    reindex(g);
  }
}

function maxWidthAt(g, n, except) {
  let w = 0;
  for (const ei of n.edges) if (ei !== except) w = Math.max(w, g.edges[ei].width + (g.edges[ei].bridge ? 6 : 0));
  return w;
}

function moveNode(g, n, x, z) {
  n.x = x;
  n.z = z;
  for (const ei of n.edges) {
    const e = g.edges[ei];
    if (e.dead) continue;
    if (e.a === n.id) e.pts[0] = { x, z };
    if (e.b === n.id) e.pts[e.pts.length - 1] = { x, z };
  }
}

/** Merge junctions connected by edges too short to hold both intersections. */
function contractShortEdges(g) {
  for (let pass = 0; pass < 6; pass++) {
    let changed = false;
    for (const e of g.edges) {
      // an earlier merge in this pass can turn a parallel edge into a loop: contracting it would kill its node
      if (e.dead || e.a === e.b) continue;
      const A = g.nodes[e.a], B = g.nodes[e.b];
      if (A.edges.length < 3 || B.edges.length < 3) continue;
      if (e.bridge) continue;
      const L = polylineLength(e.pts);
      const lim = 0.5 * (maxWidthAt(g, A, e.id) + maxWidthAt(g, B, e.id)) + 1;
      if (L >= lim) continue;
      // merge B into A at the weighted midpoint
      const x = (A.x + B.x) / 2, z = (A.z + B.z) / 2;
      e.dead = true;
      for (const ei of B.edges) {
        const f = g.edges[ei];
        if (f.dead) continue;
        if (f.a === B.id) f.a = A.id;
        if (f.b === B.id) f.b = A.id;
        if (!A.edges.includes(ei)) A.edges.push(ei);
      }
      A.edges = A.edges.filter((ei) => !g.edges[ei].dead && g.edges[ei].a !== g.edges[ei].b);
      B.dead = true;
      B.edges = [];
      moveNode(g, A, x, z);
      changed = true;
    }
    if (!changed) break;
    reindex(g);
  }
}

function reverseEdge(e) {
  e.pts.reverse();
  [e.a, e.b] = [e.b, e.a];
  [e.swL, e.swR] = [e.swR, e.swL];
}

/** Join edges through degree-2 nodes that belong to the same road. */
function mergePassThrough(g) {
  let changed = true;
  while (changed) {
    changed = false;
    for (const n of g.nodes) {
      if (n.dead || n.edges.length !== 2) continue;
      const [e1, e2] = n.edges.map((i) => g.edges[i]);
      if (e1 === e2 || e1.dead || e2.dead || !compatible(e1, e2)) continue;
      if (e1.a === e1.b || e2.a === e2.b) continue;
      // orient e1: x -> n, e2: n -> y
      if (e1.b !== n.id) {
        if (e1.oneway) continue;
        reverseEdge(e1);
      }
      if (e2.a !== n.id) {
        if (e2.oneway) continue;
        reverseEdge(e2);
      }
      if (e1.b !== n.id || e2.a !== n.id) continue;
      if (e1.a === e2.b) continue; // would form a self-loop
      e1.pts = dedupe([...e1.pts, ...e2.pts.slice(1)]);
      e1.b = e2.b;
      e2.dead = true;
      n.dead = true;
      const far = g.nodes[e2.b];
      far.edges = far.edges.map((i) => (i === e2.id ? e1.id : i));
      n.edges = [];
      changed = true;
    }
    if (changed) reindex(g);
  }
}

/** Remove tiny dangling overshoot stubs left by snapping. */
function pruneStubs(g) {
  let changed = true;
  while (changed) {
    changed = false;
    for (const e of g.edges) {
      if (e.dead) continue;
      const A = g.nodes[e.a], B = g.nodes[e.b];
      const L = polylineLength(e.pts);
      if (L < 22 && ((A.edges.length === 1 && B.edges.length >= 3) || (B.edges.length === 1 && A.edges.length >= 3))) {
        e.dead = true;
        changed = true;
      }
    }
    if (changed) reindex(g);
  }
}

function dirFrom(e, nodeId) {
  // direction leaving the node, measured toward a point a few metres along the edge
  const pts = e.a === nodeId ? e.pts : [...e.pts].reverse();
  const L = polylineLength(pts);
  const look = Math.min(6, L * 0.4);
  let acc = 0, p = pts[1];
  for (let i = 1; i < pts.length; i++) {
    const s = Math.hypot(pts[i].x - pts[i - 1].x, pts[i].z - pts[i - 1].z);
    if (acc + s >= look) {
      const t = (look - acc) / (s || 1);
      p = { x: pts[i - 1].x + (pts[i].x - pts[i - 1].x) * t, z: pts[i - 1].z + (pts[i].z - pts[i - 1].z) * t };
      break;
    }
    acc += s;
  }
  // first-segment direction is what the junction geometry must match
  const f = pts[1];
  const fl = Math.hypot(f.x - pts[0].x, f.z - pts[0].z);
  const q = fl >= look * 0.5 ? f : p;
  const dx = q.x - pts[0].x, dz = q.z - pts[0].z;
  const l = Math.hypot(dx, dz) || 1;
  return { x: dx / l, z: dz / l };
}

function sortIncident(g) {
  for (const n of g.nodes) {
    n.inc = n.edges.map((ei) => {
      const e = g.edges[ei];
      const out = e.a === n.id ? 1 : -1;
      const d = dirFrom(e, n.id);
      return { edge: ei, out, d, p: { x: -d.z, z: d.x }, ang: Math.atan2(d.z, d.x) };
    });
    // a self-loop edge would appear twice; keep both directions (handled by out flag)
    n.inc.sort((a, b) => a.ang - b.ang);
  }
}

/** Half-width from centreline to curb face for junction geometry. */
export function curbHalf(e) {
  return e.bridge ? e.width / 2 + (e.swL + e.swR) / 2 + 0.4 : e.width / 2;
}
/** Sidewalk (or verge) width on the given canonical side (+1 right, -1 left). */
export function sideWalkWidth(e, side) {
  if (e.bridge) return 0;
  if (e.verge && !e.swL && !e.swR) return e.verge;
  return side > 0 ? e.swR : e.swL;
}

/**
 * Junction geometry. For every node: corner fillets between consecutive edges (clockwise order),
 * edge setbacks (where the plain road ribbon starts), property corners (back of sidewalk) and
 * the junction road-surface polygon.
 */
export function computeJunctions(g) {
  for (const n of g.nodes) {
    const N = { x: n.x, z: n.z };
    const inc = n.inc;
    const m = inc.length;
    for (const it of inc) {
      const e = g.edges[it.edge];
      it.hw = curbHalf(e);
      it.swR = sideWalkWidth(e, it.out); // outward-right = canonical right at node a, canonical left at b
      it.swL = sideWalkWidth(e, -it.out);
      it.curb = e.curb;
      it.tR = 0; // tangent distance of the right-side corner
      it.tL = 0;
    }
    n.corners = [];
    for (let i = 0; i < m; i++) {
      const j = (i + 1) % m;
      const I = inc[i], J = inc[j];
      let theta = m === 1 ? TAU : normAngle(J.ang - I.ang);
      if (theta < 1e-3) theta = TAU; // duplicate direction (should not happen)
      const Pi = { x: N.x + I.p.x * I.hw, z: N.z + I.p.z * I.hw };
      const Pj = { x: N.x - J.p.x * J.hw, z: N.z - J.p.z * J.hw };
      const c = { node: n.id, i: I.edge, j: J.edge, ii: i, jj: j, theta, convex: false, curb: [], prop: [], tA: 0, tB: 0 };
      if (theta < Math.PI - 0.2) {
        const r0 = Math.min(I.curb, J.curb);
        const X = lineIntersect(Pi, I.d, Pj, J.d);
        if (X) {
          const r = Math.min(r0, 30 * Math.tan(theta / 2));
          const T = r / Math.tan(theta / 2);
          c.tA = Math.max(0, X.t + T);
          c.tB = Math.max(0, X.s + T);
          const A = { x: Pi.x + I.d.x * (X.t + T), z: Pi.z + I.d.z * (X.t + T) };
          const B = { x: Pj.x + J.d.x * (X.s + T), z: Pj.z + J.d.z * (X.s + T) };
          const O = { x: A.x + I.p.x * r, z: A.z + I.p.z * r };
          let a0 = Math.atan2(A.z - O.z, A.x - O.x), a1 = Math.atan2(B.z - O.z, B.x - O.x);
          let da = a1 - a0;
          while (da > Math.PI) da -= TAU;
          while (da < -Math.PI) da += TAU;
          const segs = Math.max(2, Math.ceil(Math.abs(da) / (Math.PI / 14)));
          for (let k = 0; k <= segs; k++) {
            const a = a0 + (da * k) / segs;
            c.curb.push({ x: O.x + Math.cos(a) * r, z: O.z + Math.sin(a) * r });
          }
          c.convex = true;
          c.r = r;
        }
      }
      if (!c.convex) {
        const X = m > 1 && Math.abs(theta - Math.PI) > 0.2 ? lineIntersect(Pi, I.d, Pj, J.d) : null;
        if (X && X.t < 0.05 && X.s < 0.05 && X.t > -4 * Math.max(I.hw, J.hw)) {
          c.curb = [Pi, { x: Pi.x + I.d.x * X.t, z: Pi.z + I.d.z * X.t }, Pj];
        } else if (m === 1) {
          c.curb = [Pi, Pj];
        } else {
          c.curb = [Pi, Pj];
        }
      }
      // property corner (back of sidewalk)
      const wi = I.hw + I.swR, wj = J.hw + J.swL;
      const Qi = { x: N.x + I.p.x * wi, z: N.z + I.p.z * wi };
      const Qj = { x: N.x - J.p.x * wj, z: N.z - J.p.z * wj };
      if (m === 1) {
        const back = (I.swR + I.swL) / 2;
        c.prop = [
          { x: Qi.x - I.d.x * back, z: Qi.z - I.d.z * back },
          { x: Qj.x - I.d.x * back, z: Qj.z - I.d.z * back },
        ];
        c.capBack = back;
      } else {
        const X = Math.abs(theta - Math.PI) > 0.12 ? lineIntersect(Qi, I.d, Qj, J.d) : null;
        if (X && c.convex) {
          const t = Math.min(X.t, 90);
          c.prop = [{ x: Qi.x + I.d.x * t, z: Qi.z + I.d.z * t }];
        } else if (X && X.t < 0.05 && X.t > -4 * Math.max(wi, wj)) {
          c.prop = [{ x: Qi.x + I.d.x * X.t, z: Qi.z + I.d.z * X.t }];
        } else if (Math.hypot(Qi.x - Qj.x, Qi.z - Qj.z) < 0.05) {
          c.prop = [Qi];
        } else {
          c.prop = [Qi, Qj];
        }
      }
      // where the straight sidewalk strips start on each edge
      const P0 = c.prop[0], P1 = c.prop[c.prop.length - 1];
      const tPi = (P0.x - N.x) * I.d.x + (P0.z - N.z) * I.d.z;
      const tPj = (P1.x - N.x) * J.d.x + (P1.z - N.z) * J.d.z;
      c.swI = Math.max(c.tA, tPi, 0);
      c.swJ = Math.max(c.tB, tPj, 0);
      I.tR = Math.max(I.tR, c.tA);
      J.tL = Math.max(J.tL, c.tB);
      I.cornerR = c;
      J.cornerL = c;
      n.corners.push(c);
    }
    // setbacks
    const minS = m >= 3 ? 1.0 : 0;
    for (const it of inc) {
      it.S = Math.max(it.tR, it.tL, minS);
    }
  }
  // write setbacks onto edges and clamp when both ends collide
  for (const e of g.edges) {
    const A = g.nodes[e.a].inc.find((it) => it.edge === e.id && it.out === 1);
    const B = g.nodes[e.b].inc.find((it) => it.edge === e.id && it.out === -1);
    let sa = A ? A.S : 0, sb = B ? B.S : 0;
    const maxSum = Math.max(0, e.length - 1.5);
    if (sa + sb > maxSum) {
      const f = maxSum / (sa + sb || 1);
      sa *= f;
      sb *= f;
      e.short = true;
    }
    e.setA = sa;
    e.setB = sb;
    if (A) A.S = sa;
    if (B) B.S = sb;
  }
  for (const n of g.nodes) buildJunctionPolygon(g, n);
}

function buildJunctionPolygon(g, n) {
  const inc = n.inc;
  if (inc.length < 2) {
    n.poly = null;
    return;
  }
  const N = { x: n.x, z: n.z };
  const pts = [];
  const push = (p) => {
    const l = pts[pts.length - 1];
    if (!l || Math.hypot(p.x - l.x, p.z - l.z) > 0.02) pts.push({ x: p.x, z: p.z });
  };
  const L = (it, s) => ({ x: N.x - it.p.x * it.hw + it.d.x * s, z: N.z - it.p.z * it.hw + it.d.z * s });
  const Rr = (it, s) => ({ x: N.x + it.p.x * it.hw + it.d.x * s, z: N.z + it.p.z * it.hw + it.d.z * s });
  for (let i = 0; i < inc.length; i++) {
    const I = inc[i], J = inc[(i + 1) % inc.length];
    const c = I.cornerR;
    push(L(I, I.S));
    push(Rr(I, I.S));
    if (c.convex) {
      if (c.tA < I.S - 0.05) push(Rr(I, c.tA));
      for (const p of c.curb) push(p);
      if (c.tB < J.S - 0.05) push(L(J, c.tB));
    } else {
      for (const p of c.curb) push(p);
    }
  }
  if (pts.length > 2) {
    const f = pts[0], l = pts[pts.length - 1];
    if (Math.hypot(f.x - l.x, f.z - l.z) < 0.02) pts.pop();
  }
  n.poly = pts.length >= 3 ? pts : null;
}

// ---------------------------------------------------------------------------------------------
// Bridge deck profile — the single source for deck heights (meshes, lane heights, colliders, ped
// walkways, quay walls and QA all sample this). Approaches climb on a constant grade between
// parabolic vertical curves, so there is no steep middle (a smoothstep peaks at 1.5x its mean
// grade) and no kink at either end; the deck meets the junction surface at grade at the setbacks.
//   low bridges: each ramp is BRIDGE_RAMP_PER_M x deck long (20 x 9 m = 180 m) -> peak grade
//     ~6.25 %. Low bridges land close to the bank (real abutments are 15-35 m from a junction), so
//     most of the rise happens over the water. Short edges share their length between the two
//     ramps (still monotonic up to a smooth crest, never a hump).
//   bridge.flat ([s0, s1], from mainSpan): level main span (Zakim). Each approach ramp starts at
//     its landing and is at most BRIDGE_RAMP_PER_M x deck long; the deck holds level from the top of
//     the ramp to the main span (that is how the Zakim clears Causeway St).
export const BRIDGE_RAMP_PER_M = 20;
const VC = 0.2; // share of each ramp spent in the parabolic vertical curves (top and bottom)
function bridgeEase(t) {
  t = Math.max(0, Math.min(1, t));
  const m = 1 / (1 - VC);
  if (t < VC) return (m * t * t) / (2 * VC);
  if (t > 1 - VC) return 1 - (m * (1 - t) * (1 - t)) / (2 * VC);
  return m * (t - VC / 2);
}
export function deckHeight(e, s) {
  if (!e.bridge || !e.bridge.deck) return 0;
  const D = e.bridge.deck;
  const lo = e.setA || 0, hi = e.length - (e.setB || 0); // meet the junctions at grade
  if (e.bridge.flat) {
    const [fa, fb] = e.bridge.flat;
    const rA = Math.max(1, Math.min(fa - lo, D * BRIDGE_RAMP_PER_M));
    const rB = Math.max(1, Math.min(hi - fb, D * BRIDGE_RAMP_PER_M));
    return D * Math.min(bridgeEase((s - lo) / rA), bridgeEase((hi - s) / rB));
  }
  const ramp = Math.max(1, Math.min((hi - lo) / 2, Math.max(30, D * BRIDGE_RAMP_PER_M)));
  return D * Math.min(bridgeEase((s - lo) / ramp), bridgeEase((hi - s) / ramp));
}

/**
 * True when (x, z) is within `pad` m of the paved width (carriageway + sidewalks) of any street,
 * i.e. any non-bridge edge. Piers under an overpass use it to stay out of the street below.
 */
export function onStreet(g, x, z, pad = 0) {
  for (const e of g.edges) {
    if (e.bridge) continue;
    const lim = curbHalf(e) + Math.max(sideWalkWidth(e, 1), sideWalkWidth(e, -1)) + pad;
    if (closestOnPolyline(e.pts, x, z).d < lim) return true;
  }
  return false;
}

/** Lane layout across an edge: offsets (positive = right of canonical direction). */
export function laneLayout(e) {
  const W = e.width, M = e.median || 0;
  const park = e.parking ? 2.3 : 0.35;
  if (e.oneway) {
    const n = Math.max(1, e.lanes);
    const avail = W - park * 2;
    const lw = Math.max(2.8, Math.min(3.8, avail / n));
    const fwd = [];
    for (let k = 0; k < n; k++) fwd.push(-(n * lw) / 2 + lw * (k + 0.5));
    return { laneW: lw, fwd, back: [], park: e.parking ? park : 0 };
  }
  const per = Math.max(1, Math.floor(e.lanes / 2));
  const avail = (W - M) / 2 - park;
  const lw = Math.max(2.6, Math.min(3.7, avail / per));
  const fwd = [], back = [];
  for (let k = 0; k < per; k++) {
    fwd.push(M / 2 + lw * (k + 0.5)); // k=0 innermost
    back.push(-(M / 2 + lw * (k + 0.5)));
  }
  return { laneW: lw, fwd, back, park: e.parking ? park : 0 };
}

/** Build driving lanes + intersection connectors. */
/** Polyline with extra points inserted so no segment is longer than `step` (originals kept). */
function resample(pts, step) {
  const out = [pts[0]];
  for (let i = 1; i < pts.length; i++) {
    const a = pts[i - 1], b = pts[i];
    const k = Math.max(1, Math.ceil(Math.hypot(b.x - a.x, b.z - a.z) / step));
    for (let j = 1; j <= k; j++) out.push({ x: a.x + ((b.x - a.x) * j) / k, z: a.z + ((b.z - a.z) * j) / k });
  }
  return out;
}

/** Quadratic (c2 null) or cubic Bezier from a to b, steps + 1 points, y interpolated linearly. */
function bezierPath(a, c1, c2, b, steps) {
  const pts = [];
  for (let k = 0; k <= steps; k++) {
    const t = k / steps, u = 1 - t;
    const y = (a.y ?? 0) * u + (b.y ?? 0) * t;
    if (!c2) pts.push({ x: u * u * a.x + 2 * u * t * c1.x + t * t * b.x, z: u * u * a.z + 2 * u * t * c1.z + t * t * b.z, y });
    else pts.push({ x: u * u * u * a.x + 3 * u * u * t * c1.x + 3 * u * t * t * c2.x + t * t * t * b.x, z: u * u * u * a.z + 3 * u * u * t * c1.z + 3 * u * t * t * c2.z + t * t * t * b.z, y });
  }
  return pts;
}

/**
 * How far (m) a connector path strays outside the carriageway of junction n, taken as the union of
 * its streets' curb strips (conservative: corner fillets only add carriageway). <= 0: on the street.
 */
function offCarriageway(g, n, pts) {
  let worst = -Infinity;
  for (let i = 0; i < pts.length; i++) {
    for (const f of i ? [0.5, 1] : [1]) {
      const p = i ? { x: pts[i - 1].x + (pts[i].x - pts[i - 1].x) * f, z: pts[i - 1].z + (pts[i].z - pts[i - 1].z) * f } : pts[0];
      let v = Infinity;
      for (const it of n.inc) {
        const e = g.edges[it.edge];
        v = Math.min(v, closestOnPolyline(e.pts, p.x, p.z).d - curbHalf(e));
      }
      worst = Math.max(worst, v);
    }
  }
  return worst;
}

export function buildLanes(g) {
  const lanes = [];
  assignTramStations(g);
  for (const e of g.edges) {
    const lay = laneLayout(e);
    e.laneW = lay.laneW;
    e.layout = lay;
    e.lanesFwd = [];
    e.lanesBack = [];
    const s0 = e.setA, s1 = e.length - e.setB;
    if (s1 - s0 < 0.5) continue;
    let base = slicePolyline(e.pts, e.cum, s0, s1);
    // bridge decks and their ramps: resample every <= 6 m so each lane point carries the deck profile
    // (traffic would otherwise interpolate straight between the two end heights)
    if (e.bridge && e.bridge.deck) base = resample(base, 6);
    // lanes swinging round a tram platform: every 2 m so the swing is smooth
    const jog = e.tramStops.length > 0;
    if (jog) base = resample(base, 2);
    const mk = (off, dir, k) => {
      let pts;
      if (jog) {
        // the same share of the (pushed-out) lane band as the plain offset has of the normal one
        const side = off >= 0 ? 1 : -1, b0 = laneBand(e, side, null);
        const frac = (Math.abs(off) - b0.inner) / (b0.outer - b0.inner);
        pts = offsetVar(base, s0, (s) => {
          const b = laneBand(e, side, s);
          return side * (b.inner + (b.outer - b.inner) * frac);
        });
      } else pts = offsetPolylineMiter(base, off, 2);
      const seq = dir > 0 ? pts : pts.reverse();
      // heights from deck profile at the corresponding centreline parameter
      const bc = cumLengths(base);
      const ys = bc.map((s) => deckHeight(e, s0 + s));
      if (dir < 0) ys.reverse();
      const lane = {
        id: lanes.length,
        edge: e.id,
        dir,
        index: k,
        offset: off,
        width: lay.laneW,
        pts: seq.map((p, i) => ({ x: p.x, z: p.z, y: ys[i] })),
        next: [],
        speed: e.speed,
        from: dir > 0 ? e.a : e.b,
        to: dir > 0 ? e.b : e.a,
      };
      lanes.push(lane);
      return lane;
    };
    lay.fwd.forEach((off, k) => e.lanesFwd.push(mk(off, 1, k).id));
    lay.back.forEach((off, k) => e.lanesBack.push(mk(off, -1, k).id));
  }
  // connectors through junctions
  for (const n of g.nodes) {
    const incoming = []; // lanes ending at n
    const outgoing = []; // [edgeId] -> lanes starting at n
    for (const it of n.inc) {
      const e = g.edges[it.edge];
      const inIds = it.out === 1 ? e.lanesBack : e.lanesFwd; // traffic arriving at node
      const outIds = it.out === 1 ? e.lanesFwd : e.lanesBack;
      incoming.push({ it, ids: inIds || [] });
      outgoing.push({ it, ids: outIds || [] });
    }
    for (const inc of incoming) {
      if (!inc.ids.length) continue;
      const nIn = inc.ids.length;
      for (const og of outgoing) {
        if (!og.ids.length) continue;
        const uturn = og.it.edge === inc.it.edge && og.it.out === inc.it.out;
        if (uturn && n.inc.length > 1) continue;
        // a footbridge's landings: no turning round on the narrow deck (its railings stand in the way)
        if (uturn && g.edges[inc.it.edge].foot) continue;
        // turn angle: arriving direction is -inc.d, leaving is og.d
        const ax = -inc.it.d.x, az = -inc.it.d.z;
        const cross = ax * og.it.d.z - az * og.it.d.x; // >0: turning right (x east, z south)
        const dot = ax * og.it.d.x + az * og.it.d.z;
        const ang = Math.atan2(cross, dot);
        // hairpins (> 135 deg) across an acute corner are not legal turns: their short connector would
        // cut through the corner island / railing end. Keep one only if the lane has no other exit.
        if (!uturn && Math.abs(ang) > 2.36 && outgoing.some((o) => o !== og && o.ids.length && !(o.it.edge === inc.it.edge && o.it.out === inc.it.out))) continue;
        const turn = uturn ? 'uturn' : Math.abs(ang) < 0.6 ? 'straight' : ang > 0 ? 'right' : 'left';
        if (turn === 'left' || turn === 'straight') {
          // a closed median: a right-in / right-out road neither turns left across it nor crosses it
          const ei = g.edges[inc.it.edge], eo = g.edges[og.it.edge];
          if ((ei.rightInOut && eo.median > 0) || (eo.rightInOut && ei.median > 0)) continue;
        }
        const nOut = og.ids.length;
        const pairs = [];
        if (turn === 'straight') for (let k = 0; k < nIn; k++) pairs.push([k, Math.min(k, nOut - 1)]);
        else if (turn === 'right') pairs.push([nIn - 1, nOut - 1]);
        else pairs.push([0, 0]);
        for (const [ki, ko] of pairs) {
          const A = lanes[inc.ids[ki]], B = lanes[og.ids[ko]];
          const a = A.pts[A.pts.length - 1], b = B.pts[0];
          const ad = { x: a.x - A.pts[A.pts.length - 2].x, z: a.z - A.pts[A.pts.length - 2].z };
          const bd = { x: B.pts[1].x - b.x, z: B.pts[1].z - b.z };
          const X = lineIntersect(a, ad, b, { x: -bd.x, z: -bd.z });
          let ctrl = { x: (a.x + b.x) / 2, z: (a.z + b.z) / 2 };
          if (X && X.t > 0 && X.s > 0 && X.t < 3 && X.s < 3) ctrl = { x: a.x + ad.x * X.t, z: a.z + ad.z * X.t };
          const steps = turn === 'straight' ? 3 : 8;
          let pts = bezierPath(a, ctrl, null, b, steps);
          // X.t / X.s count end segments, so a short trimmed end segment rejects a perfectly good
          // lane-line intersection and the chord cuts the inside corner across the sidewalk (and through
          // the corner lot). Only when the path really leaves the street: try the true intersection
          // and a cubic that follows both lane directions, and keep whichever stays on the carriageway
          // (unchanged paths keep every junction that was already right exactly as it was).
          // (straight-ahead connectors bend up to ~34 deg at skewed squares, so they are checked too)
          if (turn !== 'uturn') {
            let worst = offCarriageway(g, n, pts);
            if (worst > 0) {
              const chord = Math.hypot(b.x - a.x, b.z - a.z);
              const adL = Math.hypot(ad.x, ad.z) || 1, bdL = Math.hypot(bd.x, bd.z) || 1;
              const cands = [];
              if (X && X.t > 0 && X.s > 0 && X.t * adL < 1.5 * chord && X.s * bdL < 1.5 * chord) cands.push(bezierPath(a, { x: a.x + ad.x * X.t, z: a.z + ad.z * X.t }, null, b, steps));
              for (const k of [0.4, 0.55]) {
                const h = chord * k;
                cands.push(bezierPath(a, { x: a.x + (ad.x / adL) * h, z: a.z + (ad.z / adL) * h }, { x: b.x - (bd.x / bdL) * h, z: b.z - (bd.z / bdL) * h }, b, steps));
              }
              for (const c of cands) {
                const w = offCarriageway(g, n, c);
                if (w < worst - 0.25) {
                  worst = w;
                  pts = c;
                }
              }
            }
          }
          const conn = { id: lanes.length, edge: null, junction: n.id, turn, dir: 0, pts, next: [B.id], prev: A.id, speed: turn === 'straight' ? Math.min(A.speed, B.speed) : Math.min(A.speed, B.speed) * 0.55, from: n.id, to: n.id, width: A.width };
          lanes.push(conn);
          A.next.push(conn.id);
        }
      }
    }
  }
  g.lanes = lanes;
  return lanes;
}

const MAJOR = new Set(['avenue', 'boulevard', 'bridge', 'highway']);

/** Signalized junctions + crosswalk flags. */
export function assignSignals(g) {
  for (const n of g.nodes) {
    const types = n.inc.map((it) => g.edges[it.edge].type);
    const deg = n.inc.length;
    const major = types.filter((t) => MAJOR.has(t)).length;
    const streetish = types.filter((t) => t !== 'lane').length;
    n.signal = null;
    n.crosswalk = deg >= 3;
    // a right-in / right-out side road against a closed median needs no signal (it only merges)
    if (n.inc.some((it) => g.edges[it.edge].rightInOut) && n.inc.every((it) => g.edges[it.edge].rightInOut || g.edges[it.edge].median > 0)) continue;
    if (deg >= 3 && ((major >= 1 && streetish >= 2) || (deg >= 4 && streetish >= 4))) {
      // group approaches by axis
      const groups = [];
      for (const it of n.inc) {
        const ax = normAngle(it.ang) % Math.PI;
        let gr = groups.find((q) => {
          let d = Math.abs(q.ax - ax);
          d = Math.min(d, Math.PI - d);
          return d < 0.7;
        });
        if (!gr) groups.push((gr = { ax, edges: [], major: false }));
        gr.edges.push(it.edge);
        if (MAJOR.has(g.edges[it.edge].type)) gr.major = true;
      }
      const phases = groups.map((q) => ({ edges: q.edges, green: q.major ? 22 : 15, yellow: 3 }));
      if (phases.length < 2) continue;
      const allRed = 1.5;
      const cycle = phases.reduce((s, p) => s + p.green + p.yellow + allRed, 0);
      n.signal = { phases, allRed, cycle, offset: hash2(Math.round(n.x), Math.round(n.z), 7) * cycle, phase: 0 };
    }
  }
}

/** Signal state at time t (seconds): {phase, edges:{id:'green'|'yellow'|'red'}, walk:{id:bool}}. */
export function signalState(g, nodeId, t) {
  const n = g.nodes[nodeId];
  if (!n || !n.signal) return null;
  const sg = n.signal;
  let u = (((t + sg.offset) % sg.cycle) + sg.cycle) % sg.cycle;
  let phase = 0, color = 'green';
  for (let i = 0; i < sg.phases.length; i++) {
    const p = sg.phases[i];
    const len = p.green + p.yellow + sg.allRed;
    if (u < len) {
      phase = i;
      color = u < p.green ? 'green' : u < p.green + p.yellow ? 'yellow' : 'red';
      break;
    }
    u -= len;
  }
  const edges = {}, walk = {};
  sg.phases.forEach((p, i) => {
    for (const e of p.edges) {
      edges[e] = i === phase ? color : 'red';
      // pedestrians cross an approach while traffic on that approach is stopped
      walk[e] = i !== phase && color === 'green';
    }
  });
  return { phase, color, edges, walk };
}

/** Sample position on an edge at distance s plus outward normal etc. */
export function edgeFrame(e, s) {
  const loc = locate(e.cum, s);
  const p = lerpAt(e.pts, loc);
  const a = e.pts[loc.i], b = e.pts[Math.min(e.pts.length - 1, loc.i + 1)];
  const dx = b.x - a.x, dz = b.z - a.z;
  const l = Math.hypot(dx, dz) || 1;
  return { x: p.x, z: p.z, tx: dx / l, tz: dz / l, nx: -dz / l, nz: dx / l, y: deckHeight(e, s) };
}
