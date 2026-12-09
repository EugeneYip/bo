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
import { LINES, TRACK_CENTRES, RAIL_TOP, TUNNEL_RAIL } from './lines.js';
import { cum, sampleAt, project, smooth, clamp } from './path.js';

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
      const tw = pub.find((t) => t.name === line.road || t.name === line.id || t.line === line.id);
      if (!tw || !tw.pts || tw.pts.length < 2) continue;
      let pts = tw.pts.map((p) => (Array.isArray(p) ? { x: p[0], z: p[1] } : { x: p.x, z: p.z }));
      let c = cum(pts);
      let L = c[c.length - 1];
      const portal = (tw.portals || [])[0];
      let portalS = portal ? portal.s : 0;
      let stops = (tw.stops || []).map((st) => ({ name: st.name, s: st.s, side: st.side || 'both', kind: st.kind || 'side' }));
      // orient outbound away from the portal
      if (portal && portal.dir === -1) {
        pts = pts.reverse();
        c = cum(pts);
        portalS = L - portalS;
        stops = stops.map((st) => ({ ...st, s: L - st.s })).reverse();
      }
      const far = (tw.portals || [])[1];
      out.push({ id: line.id, line, name: tw.name, pts, nodes: tw.nodes || [], width: tw.width || line.width, platformWidth: tw.platformWidth || line.platformWidth, islandWidth: line.islandWidth, portalS, stops, endS: far ? (portal && portal.dir === -1 ? L - far.s : far.s) : L - 4, endKind: far ? 'portal' : 'terminal', source: 'layout' });
      continue;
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
export function railProfile(sMouth, sTop) {
  const L = sTop - sMouth, Lt = 14;
  const y0 = TUNNEL_RAIL, y1 = RAIL_TOP;
  const gr = (y1 - y0) / (L - Lt);
  return (s) => {
    const u = s - sMouth;
    if (u <= 0) return y0;
    if (u >= L) return y1;
    if (u < Lt) return y0 + (gr * u * u) / (2 * Lt);
    if (u > L - Lt) {
      const w = L - u;
      return y1 - (gr * w * w) / (2 * Lt);
    }
    return y0 + (gr * Lt) / 2 + gr * (u - Lt);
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
export function layoutLine(corr) {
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
    stops: stops.map((st) => ({ stop: st, at: st.s1 - 1, side: doorSide(st, latOut(st.c), 1), terminal: st.terminal })),
  };
  const routeIn = {
    key: 'in', dir: -1, lat: latB, s0: terminal ? T.s1 - 1 - TRAIN_LEN : sEnd + 200, s1: sMouth - 100,
    stops: stops.filter((st) => !st.terminal).map((st) => ({ stop: st, at: st.s0 + 1, side: doorSide(st, latB(st.c), -1) })).reverse(),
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

/** Is (x, z) on (or within `pad` m of) a reservation? Returns { line, s, lat, half } or null. */
export function reservationAt(layouts, x, z, pad = 0) {
  for (const L of layouts) {
    const p = project(L.pts, L.c, x, z);
    if (p.s < L.sMouth - 1 || p.s > L.sEnd + 1.5) continue;
    const half = L.half(p.s);
    if (Math.abs(p.d) < half + pad) return { line: L.id, s: p.s, lat: p.d, half };
  }
  return null;
}
