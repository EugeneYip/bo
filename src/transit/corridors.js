// Tram corridors and track layout (pure data, no three.js: import-safe for layout / vehicles / node
// tools that want to keep their own things off the reservation).
//
//   resolveTramways(world)  -> [corridor]   from world.streetInfo.tramways when layout publishes it,
//                                           else from transit/lines.js following roads by name
//   layoutLine(corridor)    -> line layout: dense centreline, track offsets, rail profile, portal,
//                                           stops (platform extents), crossover, routes for running
//   reservationAt(layouts, x, z) -> { line, s, lat, half } | null   (is (x, z) on a reservation?)
//
// Conventions: s runs OUTBOUND (from the portal out along the street). The outbound track is on the
// right of travel (+lat), the inbound track on the left (-lat); right normal of (tx, tz) is (-tz, tx).
import { LINES, TRACK_CENTRES, RAIL_TOP, TUNNEL_RAIL, RAIL_ON_BED, RAIL_EMBED } from './lines.js';
import { cum, sampleAt, project, smooth, clamp, smoothstep } from './path.js';

export const LRV = {
  carLen: 22.6, // body, nose to nose (two sections on a centre articulation)
  pitch: 22.95, // car centre to car centre when coupled
  bogie: 7.55, // outer bogie pivot from the car centre
  width: 2.69,
  cars: 2,
};
export const TRAIN_LEN = LRV.pitch * (LRV.cars - 1) + LRV.carLen;

export const PLATFORM_LEN = 52; // level part (a 45.6 m two-car train + stopping tolerance)
export const PLAT_RAMP = 5; // 1:12 ramp at each platform end (onto the paved track crossing)
export const RAMP_LEN = 82; // portal mouth -> ramp top (rail back at street level)
export const RAMP_MIN = 44; // shortest ramp a layout corridor may get (where lanes cross nearer the portal)
export const TROUGH_HALF = 3.9; // trough parapet outer face incl. coping, |lat| (track.js WALL_OUT + coping)
export const TUNNEL_LEN = 125; // tunnel box behind the mouth (spawn / despawn happen deep inside)
export const XOVER_LEN = 26; // crossover between the two tracks (cosine S-curve)
export const TAPER = 15; // track spread around an island platform (cosine S-curve)
export const EDGE_GAP = 0.08; // car body to platform edge
export const CURB_W = 0.16; // reservation curb width

export const HALF = TRACK_CENTRES / 2;

/** Chain every road-graph edge called `name` into polylines (one per connected piece). */
function chainsByName(g, name) {
  const E = g.edges.filter((e) => e.name === name && !e.bridge && e.pts && e.pts.length >= 2);
  if (!E.length) return [];
  const byNode = new Map();
  for (const e of E) for (const n of [e.a, e.b]) {
    if (!byNode.has(n)) byNode.set(n, []);
    byNode.get(n).push(e);
  }
  const used = new Set();
  const chains = [];
  const starts = [...byNode.entries()].filter(([, es]) => es.length === 1).map(([n]) => n);
  const walk = (n0) => {
    const pts = [], nodes = [];
    let n = n0;
    let guard = 0;
    while (guard++ < 500) {
      const e = (byNode.get(n) || []).find((x) => !used.has(x));
      if (!e) break;
      used.add(e);
      const fwd = e.a === n;
      const P = fwd ? e.pts : [...e.pts].reverse();
      const s0 = pts.length ? cum(pts).pop() : 0;
      nodes.push({ id: n, s: s0, set: fwd ? e.setA || 0 : e.setB || 0, cw: fwd ? e.cwA || 0 : e.cwB || 0 });
      for (let i = pts.length ? 1 : 0; i < P.length; i++) pts.push({ x: P[i].x, z: P[i].z });
      const nn = fwd ? e.b : e.a;
      const sEnd = cum(pts).pop();
      nodes.push({ id: nn, s: sEnd, set: fwd ? e.setB || 0 : e.setA || 0, cw: fwd ? e.cwB || 0 : e.cwA || 0, end: true });
      n = nn;
    }
    // merge node records at the same s (end of one edge = start of the next)
    const merged = [];
    for (const r of nodes) {
      const last = merged[merged.length - 1];
      if (last && last.id === r.id && Math.abs(last.s - r.s) < 0.5) {
        last.set = Math.max(last.set, r.set);
        last.cw = Math.max(last.cw, r.cw);
        last.end = false;
      } else merged.push({ ...r });
    }
    return { pts, nodes: merged };
  };
  for (const n of starts) if ((byNode.get(n) || []).some((e) => !used.has(e))) chains.push(walk(n));
  // loops / leftovers
  for (const e of E) if (!used.has(e)) chains.push(walk(e.a));
  return chains.filter((c) => c.pts.length >= 2);
}

/**
 * Corridors for every line. Layout's published tramways win; otherwise each line follows its road.
 * Returns [{ id, line, name, pts, nodes, width, platformWidth, portalS, stops:[{name, s, side}],
 *            endS, endKind, source }]
 */
export function resolveTramways(world) {
  const out = [];
  const g = world && world.roadGraph;
  const pub = world && world.streetInfo && Array.isArray(world.streetInfo.tramways) ? world.streetInfo.tramways : null;
  for (const line of LINES) {
    if (pub) {
      const tw = pub.find((t) => t && (t.line === line.id || t.branch === line.id || t.id === line.id || t.name === line.road || t.name === line.id));
      if (tw && tw.pts && tw.pts.length >= 2 && (Array.isArray(tw.beds) || tw.bedY != null)) {
        const corr = layoutCorridor(line, tw, g);
        if (corr) out.push(corr);
        continue;
      }
    }
    if (!g) continue;
    const chains = chainsByName(g, line.road);
    if (!chains.length) continue;
    const [px, pz] = line.portal.at;
    let best = null;
    for (const ch of chains) {
      const c = cum(ch.pts);
      const p = project(ch.pts, c, px, pz);
      if (!best || p.ad < best.p.ad) best = { ch, c, p };
    }
    if (!best || best.p.ad > 25) continue;
    let { pts, nodes } = best.ch;
    let c = best.c;
    let portalS = best.p.s;
    let stops = [];
    for (const st of line.stops) {
      const p = project(pts, c, st.at[0], st.at[1]);
      if (p.ad > 20 || p.s <= 0.5 || p.s >= c[c.length - 1] - 0.5) continue; // off this street (not built yet)
      stops.push({ name: st.name, s: p.s, side: 'both', kind: 'island' });
    }
    if (!stops.length) continue;
    const L = c[c.length - 1];
    // outbound = from the portal toward the stops
    if (stops[0].s < portalS) {
      pts = [...pts].reverse();
      c = cum(pts);
      portalS = L - portalS;
      stops = stops.map((st) => ({ ...st, s: L - st.s }));
      nodes = nodes.map((n) => ({ ...n, s: L - n.s })).reverse();
    }
    stops.sort((a, b) => a.s - b.s);
    // the surface section ends before the far junction box (or the dead end)
    const last = nodes[nodes.length - 1];
    const farJ = last && Math.abs(last.s - L) < 1 && (g.nodes[last.id]?.edges?.length || 1) > 1;
    const endS = farJ ? L - (last.set || 8) - (last.cw || 0) - 3 : L - 6;
    out.push({ id: line.id, line, name: line.road, pts, nodes, width: line.width, platformWidth: line.platformWidth, islandWidth: line.islandWidth, portalS, stops, endS, endKind: 'terminal', source: 'fallback' });
  }
  return out;
}


/** Smooth corner-free rail profile: tunnel level -> constant grade -> street level. */
export function railProfile(sMouth, sTop, y1 = RAIL_TOP) {
  // parabolic vertical curves: a long crest at the ramp top, where trains are seen tipping over (an
  // articulated car bends by ~bogie spacing / radius there), and a short sag at the mouth, which the
  // tunnel hides; constant grade between
  const L = sTop - sMouth, Lt = Math.min(20, 0.4 * L), Lb = Math.min(8, 0.14 * L);
  const y0 = TUNNEL_RAIL;
  const gr = (y1 - y0) / (L - (Lt + Lb) / 2);
  return (s) => {
    const u = s - sMouth;
    if (u <= 0) return y0;
    if (u >= L) return y1;
    if (u < Lb) return y0 + (gr * u * u) / (2 * Lb);
    if (u > L - Lt) {
      const w = L - u;
      return y1 - (gr * w * w) / (2 * Lt);
    }
    return y0 + (gr * Lb) / 2 + gr * (u - Lb);
  };
}

const hsOf = (st) => PLATFORM_LEN / 2 + (st.kind === 'island' ? TAPER : PLAT_RAMP);
const cosBlend = (u) => 0.5 - 0.5 * Math.cos(Math.PI * clamp(u, 0, 1));

/**
 * Fit the stops between the ramp top and the end of the line: platforms centred on their anchors
 * where possible, pushed toward the portal to make room for the terminal crossover, never on a
 * junction box; a stop that cannot fit is dropped. Returns { list, centres } or null.
 */
function fitStops(list, sTop, endS, terminal, junctions) {
  for (let guard = 0; guard < 12 && list.length; guard++) {
    const n = list.length;
    const c = list.map((st) => st.s);
    if (terminal) c[n - 1] = Math.min(c[n - 1], endS - PLATFORM_LEN / 2 - PLAT_RAMP - 3);
    else c[n - 1] = Math.min(c[n - 1], endS - hsOf(list[n - 1]) - 2);
    for (let i = n - 2; i >= 0; i--) {
      let lim = c[i + 1] - hsOf(list[i + 1]) - 6;
      if (terminal && i === n - 2) lim = c[i + 1] - hsOf(list[i + 1]) - 3 - XOVER_LEN - 4;
      c[i] = Math.min(c[i], lim - hsOf(list[i]));
    }
    let bad = -1;
    for (let i = 0; i < n && bad < 0; i++) {
      const a = c[i] - hsOf(list[i]), b = terminal && i === n - 1 ? c[i] + PLATFORM_LEN / 2 + PLAT_RAMP + 3 : c[i] + hsOf(list[i]);
      const minStart = sTop + 3 + (terminal && n === 1 ? XOVER_LEN + 3 : 0);
      if (i === 0 && a < minStart) bad = i;
      for (const j of junctions) if (b > j.a - 1 && a < j.b + 1) bad = i;
    }
    if (bad < 0) return { list, centres: c };
    list = list.filter((_, i) => i !== bad);
  }
  return null;
}

/**
 * Full layout of one line along its corridor. Every along-track quantity is the centreline arc
 * length s (outbound); track A (outbound) sits at lat = latA(s) > 0, track B (inbound) at latB(s) < 0.
 * Island stops spread the tracks apart around the platform; side stops keep them at HALF.
 */
export function layoutLine(corr, opts = {}) {
  if (corr.source === 'layout') return layoutLineBed(corr, opts);
  // smooth the street centreline, then extend it straight back into the tunnel
  const sm = smooth(corr.pts, 70, 2);
  let c = cum(sm);
  const c0 = cum(corr.pts);
  const remap = (s) => {
    const t = sampleAt(corr.pts, c0, s);
    return project(sm, c, t.x, t.z).s;
  };
  let sMouth = remap(corr.portalS);
  const stops0 = corr.stops.map((st) => ({ ...st, s: remap(st.s) }));
  let endS = remap(corr.endS);
  const nodes = (corr.nodes || []).map((n) => ({ ...n, s: remap(clamp(n.s, 0, c0[c0.length - 1])) }));
  const back = Math.max(0, TUNNEL_LEN + 10 - sMouth);
  let pts = sm;
  if (back > 0) {
    const a = sm[0], b = sm[1];
    const L = Math.hypot(b.x - a.x, b.z - a.z) || 1;
    const tx = (b.x - a.x) / L, tz = (b.z - a.z) / L;
    const pre = [];
    for (let d = Math.ceil(back / 2) * 2; d > 0; d -= 2) pre.push({ x: a.x - tx * d, z: a.z - tz * d });
    const shift = cum([...pre, a]).pop();
    pts = [...pre, ...sm];
    c = cum(pts);
    sMouth += shift;
    endS += shift;
    for (const st of stops0) st.s += shift;
    for (const n of nodes) n.s += shift;
  }
  const sTop = sMouth + RAMP_LEN;
  const rail = railProfile(sMouth, sTop);
  const terminal = corr.endKind === 'terminal';

  // junction boxes along the surface section (no curbs / ballast there: paved crossings instead)
  const junctions = nodes
    .filter((n) => n.s > sTop - 5 && n.s < endS + 30)
    .map((n) => ({ s: n.s, a: n.s - (n.set || 8) - (n.cw || 0) - 1.5, b: n.s + (n.set || 8) + (n.cw || 0) + 1.5, id: n.id }));

  const fit = fitStops(stops0.filter((st) => st.s > sTop - 40 && st.s < endS + 40).sort((a, b) => a.s - b.s), sTop, endS, terminal, junctions);
  if (!fit) return null;
  const HS = (st) => (st.kind === 'island' ? (corr.islandWidth || 2.6) / 2 + LRV.width / 2 + EDGE_GAP : HALF);
  const stops = fit.list.map((st, i) => {
    const cc = fit.centres[i];
    const s0 = cc - PLATFORM_LEN / 2, s1 = cc + PLATFORM_LEN / 2;
    const w = st.kind === 'island' ? corr.islandWidth || 2.6 : corr.platformWidth || 3;
    const edge = st.kind === 'island' ? 0 : HALF + LRV.width / 2 + EDGE_GAP; // platform edge |lat| (side)
    return { name: st.name, kind: st.kind, c: cc, s0, s1, r0: s0 - PLAT_RAMP, r1: s1 + PLAT_RAMP, w, edge, hs: HS(st), terminal: false };
  });
  let xover = null;
  let sEnd = endS;
  if (terminal) {
    const T = stops[stops.length - 1];
    T.terminal = true;
    T.r1 = T.s1; // no ramp at the far end: the platform ends at a railing, the tracks at bumpers
    const x1 = T.c - hsOf(T) - 3;
    xover = { s0: x1 - XOVER_LEN, s1: x1 };
    sEnd = Math.min(endS, T.s1 + PLAT_RAMP + 3);
  }

  /** 0..1: how far the tracks are spread apart for an island platform at s. */
  const spread = (s) => {
    let f = 0;
    for (const st of stops) {
      if (st.kind !== 'island') continue;
      if (s < st.s0 - TAPER || (s > st.s1 + TAPER && !st.terminal)) continue;
      f = Math.max(f, st.terminal && s > st.s1 ? 1 : s < st.s0 ? cosBlend((s - (st.s0 - TAPER)) / TAPER) : s > st.s1 ? cosBlend((st.s1 + TAPER - s) / TAPER) : 1);
    }
    return f;
  };
  const islandHS = (corr.islandWidth || 2.6) / 2 + LRV.width / 2 + EDGE_GAP;
  const latA = (s) => HALF + (islandHS - HALF) * spread(s);
  const latB = (s) => -latA(s);
  /** Crossover track (A -> B in the outbound direction) within [xover.s0, xover.s1]. */
  const latX = (s) => {
    const w = 0.5 + 0.5 * Math.cos((Math.PI * clamp((s - xover.s0) / (xover.s1 - xover.s0), 0, 1)));
    return latA(s) * w + latB(s) * (1 - w);
  };
  const latOut = (s) => (!xover || s <= xover.s0 ? latA(s) : s >= xover.s1 ? latB(s) : latX(s));
  /** Reservation half width (curb outer face) at s. */
  const half = (s) => {
    let h = corr.width / 2;
    if (spread(s) > 0) h = Math.max(h, latA(s) + LRV.width / 2 + 0.12 + CURB_W);
    for (const st of stops) if (st.kind === 'side' && s > st.r0 - 2 && s < st.r1 + 2) h = Math.max(h, st.edge + st.w + CURB_W * 0.5);
    return h;
  };
  /** Door side (+1 = right of travel) for a train on lateral lat travelling dir at a stop. */
  const doorSide = (st, lat, dir) => (st.kind === 'island' ? -Math.sign(lat) : Math.sign(lat)) * dir;

  const T = stops[stops.length - 1];
  const routeOut = {
    key: 'out', dir: 1, lat: latOut, s0: sMouth - 15, s1: terminal ? T.s1 - 1 : sEnd + 200,
    stops: stops.map((st) => ({ stop: st, at: st.s1 - 1, side: doorSide(st, latOut(st.c), 1), terminal: st.terminal, p0: st.s0, p1: st.s1 })),
  };
  const routeIn = {
    key: 'in', dir: -1, lat: latB, s0: terminal ? T.s1 - 1 - TRAIN_LEN : sEnd + 200, s1: sMouth - 100,
    stops: stops.filter((st) => !st.terminal).map((st) => ({ stop: st, at: st.s0 + 1, side: doorSide(st, latB(st.c), -1), p0: st.s0, p1: st.s1 })).reverse(),
  };

  const P = (s, lat, o = {}) => {
    sampleAt(pts, c, s, o);
    o.x += -o.tz * lat;
    o.z += o.tx * lat;
    o.y = rail(s);
    return o;
  };

  return {
    id: corr.id,
    line: corr.line,
    name: corr.name,
    source: corr.source,
    width: corr.width,
    pts,
    c,
    length: c[c.length - 1],
    sStart: sMouth - TUNNEL_LEN,
    sMouth,
    sTop,
    sSpawn: routeOut.s0,
    sGone: routeIn.s1,
    sEnd,
    rail,
    stops,
    xover,
    termStop: terminal ? T : null,
    junctions,
    spread,
    latA,
    latB,
    latX,
    latOut,
    half,
    routes: { out: routeOut, in: routeIn },
    P,
  };
}

// ------------------------------------------------------------------------------------------------
// Layout-published corridors (world.streetInfo.tramways, world/roadsMesh.js buildTramways). Layout
// owns the reservation: curbed ballast bed spans (`beds`), far-side side platforms (`stops`), lanes
// swung out around them. Transit lays the rails on it (set in the ballast on the beds, flush and
// grooved across the junction boxes between them), the catenary, stop furniture, an optional portal
// (`portal` / `portals`: { s } | { x, z } | { at: [x, z] }) and the trams. A line end without a
// portal is open: trams enter and leave service there out of sight (transit/sim.js).

const P2 = (p) => (Array.isArray(p) ? { x: p[0], z: p[1] } : { x: p.x, z: p.z });
const STOP_WORDS = new Set(['the', 'of', 'and', 'at', 'street', 'st', 'avenue', 'ave', 'station', 'stop', 'university', 'area', 'medical', 'square', 'sq']);
const words = (n) => String(n || '').toLowerCase().replace(/[^a-z ]/g, ' ').split(/\s+/).filter(Boolean);
/** Do two stop names mean the same stop ("Northeastern" / "Northeastern University", "MFA" / "Museum of Fine Arts")? */
export function sameStop(a, b) {
  if (a === b) return true;
  const ka = words(a).filter((w) => !STOP_WORDS.has(w)), kb = words(b).filter((w) => !STOP_WORDS.has(w));
  if (!ka.length || !kb.length) return false;
  if (ka[0] === kb[0]) return true;
  const ini = (n) => words(n).filter((w) => w !== 'of' && w !== 'the' && w !== 'and').map((w) => w[0]).join('');
  return (ka.length === 1 && ka[0] === ini(b)) || (kb.length === 1 && kb[0] === ini(a));
}

/** Portal arc positions along the published chain. */
function portalArcs(tw, pts, c) {
  const raw = Array.isArray(tw.portals) ? tw.portals : tw.portal ? [tw.portal] : [];
  const out = [];
  for (const p of raw) {
    if (p == null) continue;
    if (typeof p.s === 'number') {
      out.push(p.s);
      continue;
    }
    const q = Array.isArray(p) ? { x: p[0], z: p[1] } : Array.isArray(p.at) ? { x: p.at[0], z: p.at[1] } : p;
    if (typeof q.x !== 'number' || typeof q.z !== 'number') continue;
    const pr = project(pts, c, q.x, q.z);
    if (pr.ad < 40) out.push(pr.s);
  }
  return out;
}

/**
 * Road centreline continuing past a chain end (the portal side), edge by edge while each stays
 * within 35 deg of straight on: [{ x, z }] ordered outward from the end (the end itself excluded).
 */
function roadBeyond(g, chainEdges, end, dirOut, maxLen) {
  if (!g || !Array.isArray(g.nodes) || !Array.isArray(g.edges)) return [];
  const used = new Set(chainEdges || []);
  let node = null, bd = 4;
  for (const n of g.nodes) {
    const d = Math.hypot(n.x - end.x, n.z - end.z);
    if (d < bd) [bd, node] = [d, n];
  }
  const out = [];
  let acc = 0, dir = dirOut, prev = end;
  const minCos = Math.cos((35 * Math.PI) / 180);
  while (node && acc < maxLen) {
    let pick = null, best = minCos;
    for (const it of node.inc || []) {
      const e = g.edges[it.edge];
      if (!e || used.has(e.id) || !e.pts || e.pts.length < 2) continue;
      const ep = e.a === node.id ? e.pts : e.pts.slice().reverse();
      const q = ep.find((p) => Math.hypot(p.x - ep[0].x, p.z - ep[0].z) > 8) || ep[ep.length - 1];
      const l = Math.hypot(q.x - ep[0].x, q.z - ep[0].z) || 1;
      const cs = ((q.x - ep[0].x) * dir.x + (q.z - ep[0].z) * dir.z) / l;
      if (cs > best) [best, pick] = [cs, { e, ep }];
    }
    if (!pick) break;
    used.add(pick.e.id);
    const ep = pick.ep;
    for (let i = 1; i < ep.length && acc < maxLen; i++) {
      acc += Math.hypot(ep[i].x - prev.x, ep[i].z - prev.z);
      out.push({ x: ep[i].x, z: ep[i].z });
      prev = ep[i];
    }
    const m = ep.length, l = Math.hypot(ep[m - 1].x - ep[m - 2].x, ep[m - 1].z - ep[m - 2].z) || 1;
    dir = { x: (ep[m - 1].x - ep[m - 2].x) / l, z: (ep[m - 1].z - ep[m - 2].z) / l };
    node = g.nodes[pick.e.a === node.id ? pick.e.b : pick.e.a];
  }
  return out;
}

/** Car lanes (edge lanes and junction connectors) with a point within r of (x, z), resampled <= 1.5 m. */
function lanesNear(g, x, z, r) {
  if (!g || !Array.isArray(g.lanes)) return [];
  const out = [];
  for (const ln of g.lanes) {
    const P = ln && ln.pts;
    if (!P || P.length < 2 || !P.some((p) => Math.hypot(p.x - x, p.z - z) < r)) continue;
    const pts = [P[0]];
    for (let i = 1; i < P.length; i++) {
      const a = P[i - 1], b = P[i], n = Math.ceil(Math.hypot(b.x - a.x, b.z - a.z) / 1.5);
      for (let k = 1; k <= n; k++) pts.push({ x: a.x + ((b.x - a.x) * k) / n, z: a.z + ((b.z - a.z) * k) / n });
    }
    out.push({ id: ln.id, half: (ln.width || 3.6) / 2, pts });
  }
  return out;
}

/** Corridor from one published tramway, oriented outbound (away from the portal / downtown). */
function layoutCorridor(line, tw, g) {
  let pts = tw.pts.map(P2);
  const len = cum(pts)[pts.length - 1];
  if (!(len > 60)) return null;
  let portals = portalArcs(tw, pts, cum(pts));
  // published ends: kind at s = 0 and s = len ('portal' | 'hidden' | 'terminus' | 'open')
  let kind0 = null, kind1 = null;
  for (const en of Array.isArray(tw.ends) ? tw.ends : []) {
    if (!en || typeof en.kind !== 'string') continue;
    let s = typeof en.s === 'number' ? en.s : null;
    if (s == null && typeof en.x === 'number' && typeof en.z === 'number') s = project(pts, cum(pts), en.x, en.z).s;
    if (s == null) continue;
    if (s < len / 2) kind0 = en.kind;
    else kind1 = en.kind;
    if (en.kind === 'portal' && !portals.some((p) => Math.abs(p - s) < 5)) portals.push(s);
  }
  const sgn = (v) => (v < 0 ? -1 : 1);
  let stops = (tw.stops || [])
    .filter((st) => st && st.s1 > st.s0 + 5)
    .map((st) => ({ name: st.name || '', s0: st.s0, s1: st.s1, side: sgn(st.side ?? st.dir ?? 1), dir: sgn(st.dir ?? st.side ?? 1), inner: st.inner, outer: st.outer, height: st.height, roadEdge: st.edge ?? null }));
  let beds = (tw.beds || []).filter((b) => b && b[1] > b[0] + 1).map((b) => [Math.max(0, b[0]), Math.min(len, b[1])]);
  if (!beds.length) beds = [[0, len]];
  // outbound: away from the portal; without one, the direction in which the stops come in this
  // line's order (lines.js); else away from the line's reference portal anchor
  let flip = false;
  if (portals.length) flip = portals[0] > len / 2;
  else {
    const seq = stops.map((st) => ({ s: st.s0 + st.s1, k: line.stops.findIndex((r) => sameStop(r.name, st.name)) })).filter((o) => o.k >= 0).sort((a, b) => a.s - b.s);
    if (seq.length >= 2 && seq[0].k !== seq[seq.length - 1].k) flip = seq[0].k > seq[seq.length - 1].k;
    else if (line.portal) {
      const [px, pz] = line.portal.at;
      const a = pts[0], b = pts[pts.length - 1];
      flip = Math.hypot(a.x - px, a.z - pz) > Math.hypot(b.x - px, b.z - pz);
    }
  }
  if (flip) {
    pts = [...pts].reverse();
    portals = portals.map((s) => len - s);
    stops = stops.map((st) => ({ ...st, s0: len - st.s1, s1: len - st.s0, side: -st.side, dir: -st.dir }));
    beds = beds.map(([a, b]) => [len - b, len - a]);
    [kind0, kind1] = [kind1, kind0];
  }
  stops.sort((a, b) => a.s0 - b.s0);
  beds.sort((a, b) => a[0] - b[0]);
  portals.sort((a, b) => a - b);
  const portalS = portals.length && portals[0] < len * 0.5 ? portals[0] : null;
  // at a portal end: the road the line continues under (the tunnel, and the trough where the
  // reservation has no room for it, follow that street's centreline) and the car lanes around it
  // (the open trough goes where no lane crosses)
  let beyond = [], lanes = [];
  if (portalS != null && portalS < 5) {
    const a = pts[0], b = pts.find((p) => Math.hypot(p.x - a.x, p.z - a.z) > 8) || pts[1];
    const l = Math.hypot(b.x - a.x, b.z - a.z) || 1;
    beyond = roadBeyond(g, tw.edges, a, { x: (a.x - b.x) / l, z: (a.z - b.z) / l }, TUNNEL_LEN + RAMP_LEN + 40);
    lanes = lanesNear(g, a.x, a.z, RAMP_LEN + 160);
  }
  return {
    id: line.id, line, name: tw.name || line.road, pts, nodes: [], width: tw.width || 7.5, bedY: tw.bedY ?? 0.04,
    trackOffset: tw.trackOffset || HALF, beds, stops, portalS, beyond, lanes,
    startKind: kind0, endKind: kind1, source: 'layout',
  };
}

/**
 * Line layout on a layout corridor (the same interface as the fallback's layoutLine). Side platforms
 * only, one per travel direction, right of travel; tracks at +-trackOffset throughout. opts.ground
 * (x, z) -> road surface height puts the rails flush with the road across the junction boxes.
 */
function layoutLineBed(corr, opts = {}) {
  const sm = smooth(corr.beyond && corr.beyond.length ? [...corr.beyond.slice().reverse(), ...corr.pts] : corr.pts, 40, 2);
  let c = cum(sm);
  const c0 = cum(corr.pts);
  const remap = (s) => {
    const t = sampleAt(corr.pts, c0, clamp(s, 0, c0[c0.length - 1]));
    return project(sm, c, t.x, t.z).s;
  };
  let pts = sm;
  let beds = corr.beds.map(([a, b]) => [remap(a), remap(b)]);
  let stops0 = corr.stops.map((st) => ({ ...st, s0: remap(st.s0), s1: remap(st.s1) }));
  let sMouth = corr.portalS != null ? remap(corr.portalS) : null;
  let sTop = null;
  const trough = {};
  if (sMouth != null) {
    // the ramp ends clear of the first platform: where the layout put one within a ramp's length of
    // the portal end (B: Boston University East), the mouth moves back past the chain start
    const sEndPortal = sMouth;
    const first = stops0.reduce((m, st) => (st.s1 > sMouth ? Math.min(m, st.s0) : m), Infinity);
    if (first < sMouth + RAMP_LEN + 4) sMouth = first - 4 - RAMP_LEN;
    sTop = sMouth + RAMP_LEN;
    // no car lane may cross the open trough (connectors across the median, lanes swinging in through
    // a junction box): free runs of s where no lane centre comes within its half width of the
    // parapet. The trough takes the longest free run that ends clear of the first platform (nearer
    // the platform when about as long), RAMP_MIN..RAMP_LEN long; the tunnel may pass under anything.
    if (corr.lanes && corr.lanes.length) {
      const lo = Math.max(2, Math.floor(sEndPortal - (corr.beyond && corr.beyond.length ? TUNNEL_LEN : 0)));
      const hi = Math.floor(Math.min(first - 4, sEndPortal + RAMP_LEN + 60));
      if (hi - lo > RAMP_MIN) {
        const blocked = new Uint8Array(hi - lo + 1);
        for (const ln of corr.lanes) {
          for (const p of ln.pts) {
            const pr = project(sm, c, p.x, p.z);
            if (pr.s < lo - 2 || pr.s > hi + 2 || Math.abs(pr.d) >= TROUGH_HALF + ln.half - 0.05) continue;
            for (let k = Math.floor(pr.s - 1.5); k <= Math.ceil(pr.s + 1.5); k++) if (k >= lo && k <= hi) blocked[k - lo] = 1;
          }
        }
        let best = null;
        for (let k = 0; k <= hi - lo; ) {
          if (blocked[k]) {
            k++;
            continue;
          }
          let e = k;
          while (e + 1 <= hi - lo && !blocked[e + 1]) e++;
          const run = { a: lo + k, b: lo + e };
          const len = Math.min(RAMP_LEN, run.b - run.a), bl = best ? Math.min(RAMP_LEN, best.b - best.a) : -1;
          if (len > bl + 4 || (len >= bl - 4 && run.b > best.b)) best = run;
          k = e + 1;
        }
        if (best && best.b - best.a - 2 >= RAMP_MIN) {
          sTop = best.b - 1;
          sMouth = Math.max(best.a + 1, sTop - RAMP_LEN);
        } else trough.lanesCross = true;
      }
    }
    trough.ramp = Math.round(sTop - sMouth);
    // extend the centreline straight back into the tunnel
    const back = Math.max(0, TUNNEL_LEN + 10 - sMouth);
    if (back > 0) {
      const a = sm[0], b = sm[1];
      const l = Math.hypot(b.x - a.x, b.z - a.z) || 1;
      const tx = (b.x - a.x) / l, tz = (b.z - a.z) / l;
      const pre = [];
      for (let d = Math.ceil(back / 2) * 2; d > 0; d -= 2) pre.push({ x: a.x - tx * d, z: a.z - tz * d });
      const shift = cum([...pre, a]).pop();
      pts = [...pre, ...sm];
      c = cum(pts);
      sMouth += shift;
      sTop += shift;
      beds = beds.map(([p, q]) => [p + shift, q + shift]);
      stops0 = stops0.map((st) => ({ ...st, s0: st.s0 + shift, s1: st.s1 + shift }));
    }
    beds = beds.filter((b) => b[1] > sTop + 5);
    if (!beds.length) return null;
  }
  const length = c[c.length - 1];
  const HT = corr.trackOffset;
  const yBed = corr.bedY + RAIL_ON_BED;
  const bed0 = Math.max(beds[0][0], sMouth != null ? sTop : -Infinity), bed1 = beds[beds.length - 1][1];
  if (sMouth == null) sTop = bed0;
  // road surface under the tracks (junction boxes): 1 m table, both tracks
  const gTab = new Float32Array(Math.ceil(length) + 2);
  if (opts.ground) {
    const o = {};
    for (let k = 0; k < gTab.length; k++) {
      sampleAt(pts, c, Math.min(k, length), o);
      let y = 0;
      for (const lat of [-HT, HT]) {
        const v = opts.ground(o.x - o.tz * lat, o.z + o.tx * lat);
        if (Number.isFinite(v) && Math.abs(v) < 3) y = Math.max(y, v);
      }
      gTab[k] = y;
    }
  }
  const road = (s) => {
    const u = clamp(s, 0, length), k = Math.floor(u), f = u - k;
    return gTab[k] + (gTab[Math.min(k + 1, gTab.length - 1)] - gTab[k]) * f;
  };
  // rails: on sleepers in the ballast on the beds, flush with the road across the junction boxes;
  // they climb back onto the bed over ~7 m (about 3 %) past each box
  const bedW = (s) => {
    let w = 0;
    // (indexed: per tram per obstacle per step, so no iterator / destructuring garbage)
    for (let i = 0; i < beds.length; i++) {
      const a = beds[i][0], b = beds[i][1];
      if (s > a - 1.6 && s < b + 1.6) w = Math.max(w, smoothstep(a - 1.5, a + 5.5, s) * (1 - smoothstep(b - 5.5, b + 1.5, s)));
    }
    return w;
  };
  const ramp = sMouth != null ? railProfile(sMouth, sTop, yBed) : null;
  const rail = (s) => {
    if (ramp && s < sTop) return ramp(s);
    const yr = road(s) + RAIL_EMBED;
    return yr + (Math.max(yBed, yr) - yr) * bedW(s);
  };
  // junction boxes: the gaps between the beds
  const junctions = [];
  for (let i = 0; i + 1 < beds.length; i++) if (beds[i + 1][0] - beds[i][1] > 0.5) junctions.push({ a: beds[i][1], b: beds[i + 1][0], s: (beds[i][1] + beds[i + 1][0]) / 2, id: `gap${i}` });

  // platforms: right of their travel direction; the front stops at the far end of the platform with
  // the rear clear of the junction behind (a platform shorter than the train leaves the front over)
  const stops = stops0
    .filter((st) => st.s0 > sTop + 2 && st.s1 < bed1 + 2)
    .map((st) => {
      const edge = st.inner ?? HT + LRV.width / 2 + EDGE_GAP;
      const w = Math.max(1.5, (st.outer ?? edge + 3) - edge);
      const at = st.dir > 0 ? Math.max(st.s1 - 1, st.s0 - 1 + TRAIN_LEN) : Math.min(st.s0 + 1, st.s1 + 1 - TRAIN_LEN);
      // (roadEdge: the road-graph edge whose bed carries the platform, for matching layout's paving)
      return { name: st.name, kind: 'layout', c: (st.s0 + st.s1) / 2, s0: st.s0, s1: st.s1, r0: st.s0, r1: st.s1, w, edge, y: st.height ?? 0.15, sideLat: st.side, dir: st.dir, at, hs: 0, terminal: false, roadEdge: st.roadEdge ?? null };
    });
  const outStops = stops.filter((st) => st.dir > 0 && st.at < bed1 - 0.8);
  // far end: a stub terminal at the last outbound platform when the layout marks the end a terminus
  // (tail tracks run on to the bed end) or, unauthored, when the line ends soon after it; the
  // crossover goes in the junction box before that platform (or on the bed ahead of it). Hidden and
  // portal far ends stay open: the cars run on out of sight.
  let xover = null, T = null;
  let sEnd = bed1 - 0.6;
  const last = outStops[outStops.length - 1];
  const endKind = corr.endKind || 'open';
  const terminus = endKind === 'terminus';
  if (last && (terminus || (endKind === 'open' && bed1 - last.s1 < 90))) {
    const j = [...junctions].reverse().find((q) => q.b <= last.s0 + 2 && q.b > last.s0 - 30);
    if (j && j.b - j.a >= 16) {
      const L2 = Math.min(XOVER_LEN, j.b - j.a - 2);
      const m = (j.a + j.b) / 2;
      xover = { s0: m - L2 / 2, s1: m + L2 / 2 };
    } else {
      const x1 = last.at - TRAIN_LEN - 4;
      const clearOf = (a, b) => !stops.some((st) => st !== last && st.s1 + 2 > a && st.s0 - 2 < b);
      if (x1 - XOVER_LEN > sTop + 3 && clearOf(x1 - XOVER_LEN, x1)) xover = { s0: x1 - XOVER_LEN, s1: x1 };
    }
    if (xover) {
      T = last;
      T.terminal = true;
      sEnd = terminus ? bed1 - 0.6 : Math.min(bed1 - 0.6, T.at + 4);
    }
  }
  const inStops = stops.filter((st) => st.dir < 0 && (!T || (!sameStop(st.name, T.name) && st.at < T.at))).reverse();
  const latA = () => HT;
  const latB = () => -HT;
  const spread = () => 0;
  /** Crossover track: A at xover.s1 -> B at xover.s0 (taken by inbound trains leaving the terminal). */
  const latX = (s) => {
    const w = 0.5 + 0.5 * Math.cos(Math.PI * clamp((s - xover.s0) / (xover.s1 - xover.s0), 0, 1));
    return -HT * w + HT * (1 - w);
  };
  const latIn = (s) => (!xover || s <= xover.s0 ? -HT : s >= xover.s1 ? HT : latX(s));
  const half = (s) => {
    let h = corr.width / 2;
    for (const st of stops) if (s > st.s0 - 1 && s < st.s1 + 1) h = Math.max(h, st.edge + st.w);
    return h;
  };
  const startOpen = sMouth == null;
  const sStart = startOpen ? bed0 - 0.4 : sMouth - TUNNEL_LEN;
  const routeOut = {
    key: 'out', dir: 1, lat: latA,
    s0: startOpen ? sStart + 0.6 + TRAIN_LEN : sMouth - 15,
    s1: T ? T.at : sEnd - 0.4,
    startOpen, endOpen: !T,
    stops: outStops.filter((st) => !T || st.at <= T.at).map((st) => ({ stop: st, at: st.at, side: 1, terminal: st.terminal, p0: st.s0, p1: st.s1 })),
  };
  const routeIn = {
    key: 'in', dir: -1, lat: latIn,
    s0: T ? T.at - TRAIN_LEN : sEnd - 0.4 - TRAIN_LEN,
    s1: startOpen ? sStart + 0.6 : sMouth - 100,
    startOpen: !T, endOpen: startOpen,
    stops: inStops.map((st) => ({ stop: st, at: st.at, side: 1, p0: st.s0, p1: st.s1 })),
  };
  const P = (s, lat, o = {}) => {
    sampleAt(pts, c, s, o);
    o.x += -o.tz * lat;
    o.z += o.tx * lat;
    o.y = rail(s);
    return o;
  };
  return {
    id: corr.id, line: corr.line, name: corr.name, source: 'layout', width: corr.width, bedY: corr.bedY, trackOffset: HT,
    pts, c, length, beds, sStart, sMouth, sTop, sSpawn: routeOut.s0, sGone: routeIn.s1, sEnd, rail, road, stops, xover, termStop: T, endKind, trough,
    junctions, spread, latA, latB, latX, latOut: latA, latIn, half, routes: { out: routeOut, in: routeIn }, P,
  };
}

/** Is (x, z) on (or within `pad` m of) a reservation? Returns { line, s, lat, half } or null. */
export function reservationAt(layouts, x, z, pad = 0) {
  for (const L of layouts) {
    const p = project(L.pts, L.c, x, z);
    if (p.s < (L.sMouth ?? L.sStart) - 1 || p.s > L.sEnd + 1.5) continue;
    const half = L.half(p.s);
    if (Math.abs(p.d) < half + pad) return { line: L.id, s: p.s, lat: p.d, half };
  }
  return null;
}
