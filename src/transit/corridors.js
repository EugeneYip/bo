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
  carLen: 22.6, // body, nose to nose
  pitch: 22.95, // car centre to car centre when coupled
  bogie: 7.55, // outer bogie pivot from the car centre (articulation)
  width: 2.65,
  cars: 2,
};
export const TRAIN_LEN = LRV.pitch * (LRV.cars - 1) + LRV.carLen;

export const PLATFORM_LEN = 49;
export const RAMP_LEN = 82; // portal mouth -> ramp top (rail back at street level)
export const TUNNEL_LEN = 125; // tunnel box behind the mouth (spawn / despawn happen deep inside)
export const XOVER_LEN = 26; // crossover between the two tracks (cosine S-curve)

const HALF = TRACK_CENTRES / 2;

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
      let stops = (tw.stops || []).map((st) => ({ name: st.name, s: st.s, side: st.side || 'both' }));
      // orient outbound away from the portal
      if (portal && portal.dir === -1) {
        pts = pts.reverse();
        c = cum(pts);
        portalS = L - portalS;
        stops = stops.map((st) => ({ ...st, s: L - st.s })).reverse();
      }
      const far = (tw.portals || [])[1];
      out.push({ id: line.id, line, name: tw.name, pts, nodes: tw.nodes || [], width: tw.width || line.width, platformWidth: tw.platformWidth || line.platformWidth, portalS, stops, endS: far ? (portal && portal.dir === -1 ? L - far.s : far.s) : L - 4, endKind: far ? 'portal' : 'terminal', source: 'layout' });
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
      stops.push({ name: st.name, s: p.s, side: 'both' });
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
    out.push({ id: line.id, line, name: line.road, pts, nodes, width: line.width, platformWidth: line.platformWidth, portalS, stops, endS, endKind: 'terminal', source: 'fallback' });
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

/**
 * Full layout of one line along its corridor. Every along-track quantity is the centreline arc
 * length s; the tracks sit at lat = +HALF (outbound) / -HALF (inbound), the crossover blends them.
 */
export function layoutLine(corr) {
  // smooth the street centreline, then extend it straight back into the tunnel
  const sm = smooth(corr.pts, 70, 2);
  let c = cum(sm);
  // re-project anchors onto the smoothed line
  const remap = (s) => {
    const t = sampleAt(corr.pts, cum(corr.pts), s);
    return project(sm, c, t.x, t.z).s;
  };
  let sMouth = remap(corr.portalS);
  const stops0 = corr.stops.map((st) => ({ ...st, s: remap(st.s) }));
  let sEnd = remap(corr.endS);
  const nodes = (corr.nodes || []).map((n) => ({ ...n, s: remap(clamp(n.s, 0, cum(corr.pts).pop())) }));
  // prepend a straight tunnel run so the line exists behind the mouth
  const back = Math.max(0, TUNNEL_LEN + 10 - sMouth);
  let pts = sm;
  if (back > 0) {
    const a = sm[0], b = sm[1];
    const L = Math.hypot(b.x - a.x, b.z - a.z) || 1;
    const tx = (b.x - a.x) / L, tz = (b.z - a.z) / L;
    const pre = [];
    for (let d = Math.ceil(back / 2) * 2; d > 0; d -= 2) pre.push({ x: a.x - tx * d, z: a.z - tz * d });
    pts = [...pre, ...sm];
    const shift = cum([...pre, a]).pop();
    c = cum(pts);
    sMouth += shift;
    sEnd += shift;
    for (const st of stops0) st.s += shift;
    for (const n of nodes) n.s += shift;
  }
  const sTop = sMouth + RAMP_LEN;
  const rail = railProfile(sMouth, sTop);
  const sSpawn = sMouth - 15; // front of a new outbound train (whole train inside the tunnel)
  const sGone = sMouth - 100; // an inbound train's front here: out of service

  // junction boxes along the line (no curbs / ballast there; paved crossings instead)
  const junctions = nodes
    .filter((n) => n.s > sTop - 5 && n.s < sEnd + 30)
    .map((n) => ({ s: n.s, a: n.s - (n.set || 8) - (n.cw || 0) - 1.5, b: n.s + (n.set || 8) + (n.cw || 0) + 1.5, id: n.id }));

  // stops: platforms centred on the anchor, kept off the ramp, junction boxes and each other
  const stops = [];
  for (const st of stops0) {
    let s0 = st.s - PLATFORM_LEN / 2, s1 = st.s + PLATFORM_LEN / 2;
    if (s0 < sTop + 6) {
      s1 += sTop + 6 - s0;
      s0 = sTop + 6;
    }
    let bad = false;
    for (const j of junctions) if (s1 > j.a - 2 && s0 < j.b + 2) bad = true;
    if (stops.length && s0 < stops[stops.length - 1].s1 + 30) bad = true;
    if (bad || s1 > sEnd - 2) continue;
    stops.push({ name: st.name, s: (s0 + s1) / 2, s0, s1, sides: ['out', 'in'] });
  }
  if (!stops.length) return null;

  // stub terminal at the last stop: an arrival crossover (outbound -> inbound track) before it
  let xover = null;
  if (corr.endKind === 'terminal') {
    const T = stops[stops.length - 1];
    let x1 = T.s0 - 5, x0 = x1 - XOVER_LEN;
    const prev = stops[stops.length - 2];
    if (prev && x0 < prev.s1 + 4) {
      // not enough room: the terminal becomes the last stop that leaves room for the crossover
      stops.pop();
      return layoutLine({ ...corr, stops: corr.stops.slice(0, -1) });
    }
    if (x0 < sTop + 4) return null;
    xover = { s0: x0, s1: x1 };
    T.sides = ['in'];
    T.terminal = true;
    sEnd = Math.min(sEnd, T.s1 + 9);
  }
  const lastStop = stops[stops.length - 1];
  const sBumper = sEnd;

  /** Lateral offset of the outbound route at s (crossover blends to the inbound track). */
  const latOut = (s) => {
    if (!xover || s <= xover.s0) return HALF;
    if (s >= xover.s1) return -HALF;
    return HALF * Math.cos((Math.PI * (s - xover.s0)) / (xover.s1 - xover.s0));
  };
  const latIn = () => -HALF;

  // routes (direction, s range, stop events)
  const routeOut = {
    key: 'out', dir: 1, lat: latOut, s0: sSpawn, s1: corr.endKind === 'terminal' ? lastStop.s1 - 1.5 : sEnd,
    stops: stops.filter((st) => st.sides.includes('out')).map((st) => ({ stop: st, at: st.s1 - 1.5, side: 1 })),
  };
  if (xover) routeOut.stops.push({ stop: lastStop, at: lastStop.s1 - 1.5, side: -1, terminal: true });
  const routeIn = {
    key: 'in', dir: -1, lat: latIn, s0: corr.endKind === 'terminal' ? lastStop.s1 - 1.5 : sEnd, s1: sGone,
    stops: stops.filter((st) => st.sides.includes('in') && !st.terminal).map((st) => ({ stop: st, at: st.s0 + 1.5, side: 1 })).reverse(),
  };

  const P = (s, lat, o = {}) => {
    sampleAt(pts, c, s, o);
    const nx = -o.tz, nz = o.tx;
    o.x += nx * lat;
    o.z += nz * lat;
    o.y = rail(s);
    return o;
  };

  return {
    id: corr.id,
    line: corr.line,
    name: corr.name,
    source: corr.source,
    width: corr.width,
    platformWidth: corr.platformWidth,
    pts,
    c,
    length: c[c.length - 1],
    sStart: sMouth - TUNNEL_LEN,
    sMouth,
    sTop,
    sSpawn,
    sGone,
    sEnd: sBumper,
    rail,
    stops,
    xover,
    junctions,
    routes: { out: routeOut, in: routeIn },
    latOut,
    latIn,
    P,
  };
}

/** Is (x, z) on (or within `pad` m of) a reservation? Returns { line, s, lat, half } or null. */
export function reservationAt(layouts, x, z, pad = 0) {
  for (const L of layouts) {
    const p = project(L.pts, L.c, x, z);
    if (p.s < L.sTop - 2 - RAMP_LEN || p.s > L.sEnd + 2) continue;
    let half = L.width / 2;
    for (const st of L.stops) if (p.s > st.s0 - 6 && p.s < st.s1 + 6) half = Math.max(half, HALF + LRV.width / 2 + 0.08 + L.platformWidth + 0.15);
    if (Math.abs(p.d) < half + pad) return { line: L.id, s: p.s, lat: p.d, half };
  }
  return null;
}
