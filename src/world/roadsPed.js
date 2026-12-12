import { offsetPolylineMiter, slicePolyline, locate, lerpAt, cumLengths, pointInPoly, distToSegment, polyBounds } from './geom.js';
import { edgeFrame } from './roads.js';
import { addRows, vtx, triUp, decalRect, paintPolyline, squareRing, raisedRing, CURB } from './roadsMesh.js';
import { DECAL } from './roadsConst.js';
import { RNG, hash2 } from '../core/rng.js';

// Pedestrian network (sidewalks, crosswalks, bridge walkways, park paths), street furniture
// slots and the Freedom Trail.

// downtown / Back Bay pits get cast-iron grates; elsewhere open mulch beds
const GRATE_DISTRICTS = new Set(['backbay', 'downtown', 'theatre', 'govcenter', 'copley', 'financial', 'seaport', 'chinatown']);
const TREE_DISTRICTS = new Set(['backbay', 'southend', 'cambridge', 'fenway', 'kenmore', 'charlestown', 'chinatown', 'seaport', 'copley', 'downtown', 'govcenter', 'theatre', 'westend']);
const COMMERCIAL = new Set(['downtown', 'financial', 'govcenter', 'copley', 'theatre', 'chinatown', 'seaport', 'kenmore', 'northend', 'backbay']);

/** Corner node position: middle of the sidewalk corner piece. */
function cornerPoint(g, n, c) {
  const I = n.inc[c.ii], J = n.inc[c.jj];
  const wI = I.hw + Math.max(I.swR, 0.5) / 2, wJ = J.hw + Math.max(J.swL, 0.5) / 2;
  const a = { x: n.x + I.p.x * wI + I.d.x * c.swI, z: n.z + I.p.z * wI + I.d.z * c.swI };
  const b = { x: n.x - J.p.x * wJ + J.d.x * c.swJ, z: n.z - J.p.z * wJ + J.d.z * c.swJ };
  const m = { x: (a.x + b.x) / 2, z: (a.z + b.z) / 2 };
  // pull toward the fillet so the node sits on the paving
  if (c.curb.length) {
    const f = c.curb[Math.floor(c.curb.length / 2)];
    const p = c.prop[Math.floor(c.prop.length / 2)];
    return { x: (m.x * 2 + (f.x + p.x) / 2) / 3, z: (m.z * 2 + (f.z + p.z) / 2) / 3 };
  }
  return m;
}

export function buildPedGraph(g, streetInfo, bridgeInfo, groundInfo) {
  const nodes = [], links = [];
  const addNode = (x, z, y = CURB, extra = {}) => {
    const nd = { id: nodes.length, x, y, z, links: [], ...extra };
    nodes.push(nd);
    return nd;
  };
  const link = (a, b, pts, width, kind, extra = {}) => {
    const l = { id: links.length, a: a.id, b: b.id, pts, width, kind, y: pts[0].y ?? CURB, ...extra };
    let len = 0;
    for (let i = 1; i < pts.length; i++) len += Math.hypot(pts[i].x - pts[i - 1].x, pts[i].z - pts[i - 1].z);
    l.length = len;
    links.push(l);
    a.links.push(l.id);
    b.links.push(l.id);
    return l;
  };
  for (const n of g.nodes) {
    for (const c of n.corners) {
      const I = n.inc[c.ii], J = n.inc[c.jj];
      if ((I.swR < 0.3 && J.swL < 0.3) || (g.edges[I.edge].bridge && g.edges[J.edge].bridge)) continue;
      const p = cornerPoint(g, n, c);
      c.ped = addNode(p.x, p.z, CURB, { node: n.id }).id;
    }
  }
  const nodeOf = (c) => (c && c.ped !== undefined ? nodes[c.ped] : null);
  // sidewalk strips
  for (const st of streetInfo.strips) {
    const e = g.edges[st.edge];
    const A = g.nodes[e.a].inc.find((it) => it.edge === e.id && it.out === 1);
    const B = g.nodes[e.b].inc.find((it) => it.edge === e.id && it.out === -1);
    const ca = nodeOf(st.side > 0 ? A.cornerR : A.cornerL), cb = nodeOf(st.side > 0 ? B.cornerL : B.cornerR);
    if (!ca || !cb) continue;
    const off = offsetPolylineMiter(e.pts, st.side * (st.hw + st.sw / 2), 3);
    const mid = slicePolyline(off, e.cum, st.s0, st.s1);
    const pts = [{ x: ca.x, y: CURB, z: ca.z }, ...mid.map((p) => ({ x: p.x, y: CURB, z: p.z })), { x: cb.x, y: CURB, z: cb.z }];
    link(ca, cb, pts, st.sw, 'sidewalk', { edge: e.id, side: st.side, road: e.name });
  }
  // crosswalks
  for (const e of g.edges) {
    for (const end of ['A', 'B']) {
      const cw = e[`cw${end}`];
      if (!cw) continue;
      const nodeId = end === 'A' ? e.a : e.b;
      const it = g.nodes[nodeId].inc.find((q) => q.edge === e.id && q.out === (end === 'A' ? 1 : -1));
      const r = nodeOf(it.cornerR), l = nodeOf(it.cornerL);
      if (!r || !l) continue;
      const s = end === 'A' ? e.setA + cw / 2 : e.length - e.setB - cw / 2;
      const f = edgeFrame(e, s);
      const hw = e.width / 2;
      // outward-right of the incident = canonical right at A, canonical left at B
      const sr = end === 'A' ? 1 : -1;
      const pr = { x: f.x + f.nx * hw * sr, y: 0.03, z: f.z + f.nz * hw * sr };
      const pl = { x: f.x - f.nx * hw * sr, y: 0.03, z: f.z - f.nz * hw * sr };
      const sig = g.nodes[nodeId].signal ? nodeId : null;
      link(r, l, [{ x: r.x, y: CURB, z: r.z }, pr, pl, { x: l.x, y: CURB, z: l.z }], cw, 'crosswalk', { edge: e.id, road: e.name, node: nodeId, signal: sig });
    }
  }
  // nearest-node helper (grid)
  const near = (x, z, maxD) => {
    let best = null, bd = maxD;
    for (const nd of nodes) {
      const d = Math.hypot(nd.x - x, nd.z - z);
      if (d < bd) {
        bd = d;
        best = nd;
      }
    }
    return best;
  };
  // bridge walkways
  for (const d of bridgeInfo.decks) {
    if (d.foot) {
      // footbridge: walkers use the whole deck (no curbs); one link down its centre
      const pts = d.pts.map((p, i) => ({ x: p.x, y: d.ys[i], z: p.z }));
      const a = near(pts[0].x, pts[0].z, 30) || addNode(pts[0].x, pts[0].z, pts[0].y);
      const b = near(pts[pts.length - 1].x, pts[pts.length - 1].z, 30) || addNode(pts[pts.length - 1].x, pts[pts.length - 1].z, pts[pts.length - 1].y);
      link(a, b, [{ x: a.x, y: a.y, z: a.z }, ...pts, { x: b.x, y: b.y, z: b.z }], d.hw * 2, 'walkway', { edge: d.edge, road: d.name });
      continue;
    }
    for (const side of [-1, 1]) {
      const sw = side > 0 ? d.swR : d.swL;
      if (sw < 1) continue;
      const off = offsetPolylineMiter(d.pts, side * (d.hw + sw / 2), 2);
      const pts = off.map((p, i) => ({ x: p.x, y: d.ys[i] + CURB, z: p.z }));
      const a = near(pts[0].x, pts[0].z, 30) || addNode(pts[0].x, pts[0].z, pts[0].y);
      const b = near(pts[pts.length - 1].x, pts[pts.length - 1].z, 30) || addNode(pts[pts.length - 1].x, pts[pts.length - 1].z, pts[pts.length - 1].y);
      link(a, b, [{ x: a.x, y: a.y, z: a.z }, ...pts, { x: b.x, y: b.y, z: b.z }], sw, 'walkway', { edge: d.edge, road: d.name });
    }
  }
  // park paths
  for (const p of groundInfo.paths || []) {
    const pts = p.pts;
    const a = near(pts[0].x, pts[0].z, 18) || addNode(pts[0].x, pts[0].z, pts[0].y);
    const b = near(pts[pts.length - 1].x, pts[pts.length - 1].z, 18) || addNode(pts[pts.length - 1].x, pts[pts.length - 1].z, pts[pts.length - 1].y);
    if (a === b) continue;
    link(a, b, [{ x: a.x, y: a.y, z: a.z }, ...pts, { x: b.x, y: b.y, z: b.z }], p.w, 'path', { park: p.park });
  }
  return { nodes, links };
}

/** Street furniture slots. rot: rotation.y so the object's -z (front) faces the street. */
export function buildSlots(g, streetInfo, bridgeInfo, { districtAt, isWater, blocks, parks, groundInfo, lots, bat }) {
  const slots = { lamp: [], tree: [], hydrant: [], bench: [], signal: [], sign: [], bin: [], meter: [], bikeDock: [], parkTree: [] };
  const rng = new RNG('layout-slots');
  // occupancy hash (4 m cells; radii are <= 6 m so a 3x3..5x5 neighbourhood suffices)
  const occ = new Map();
  const CELL = 4;
  const free = (x, z, r) => {
    const cx = Math.floor(x / CELL), cz = Math.floor(z / CELL), k = Math.ceil((r + 6) / CELL);
    for (let i = cx - k; i <= cx + k; i++) {
      for (let j = cz - k; j <= cz + k; j++) {
        const list = occ.get(i * 100003 + j);
        if (list) for (const o of list) if (Math.hypot(o.x - x, o.z - z) < r + o.r) return false;
      }
    }
    return true;
  };
  const take = (x, z, r) => {
    const key = Math.floor(x / CELL) * 100003 + Math.floor(z / CELL);
    let list = occ.get(key);
    if (!list) occ.set(key, (list = []));
    list.push({ x, z, r });
  };
  const put = (kind, x, z, rot, r, extra = {}) => {
    if (isWater(x, z) || !free(x, z, r)) return null;
    const s = { x, z, rot, ...extra };
    slots[kind].push(s);
    take(x, z, r);
    return s;
  };
  // lawn height (block tops are raised to curb height) for the soil rings under trees on grass
  const rbk = (blocks || []).filter((b) => b.kind !== 'outer' && b.kind !== 'water').map((b) => ({ b, bb: polyBounds(b.prop) }));
  const raisedY = (x, z) => (rbk.some(({ b, bb }) => x >= bb.minX && x <= bb.maxX && z >= bb.minZ && z <= bb.maxZ && pointInPoly(x, z, b.prop)) ? CURB : 0);
  // bare, root-heaved soil around a trunk on grass (the mower never gets close): a soft, lobed disc of
  // the path-edge soil decal (the leaf litter on it comes from the ground shader under the canopy)
  const soilRing = (x, z, y, r) => {
    if (!bat) return;
    const b = bat.get('bleed', x, z, 'decal');
    const N = 9, ph = hash2(Math.round(x * 10), Math.round(z * 10), 79) * 6.28;
    const c0 = vtx(b, x, y + 0.004, z, 0, 1, 0, x / 2.3, z / 2.3);
    b.col.push(1.5, 1.3, 1.1, 0.85);
    for (let k = 0; k < N; k++) {
      const a = ph + (k / N) * Math.PI * 2;
      const rr = r * (0.8 + 0.18 * Math.sin(a * 3 + ph) + 0.1 * Math.sin(a * 5 + ph * 2));
      const px = x + Math.cos(a) * rr, pz = z + Math.sin(a) * rr;
      vtx(b, px, y + 0.004, pz, 0, 1, 0, px / 2.3, pz / 2.3);
      b.col.push(1.5, 1.3, 1.1, 0);
    }
    for (let k = 0; k < N; k++) triUp(b, c0, c0 + 1 + k, c0 + 1 + ((k + 1) % N));
  };
  // signals first (fixed positions at signalized corners)
  for (const n of g.nodes) {
    if (!n.signal) continue;
    for (const c of n.corners) {
      if (!c.convex || !c.curb.length) continue;
      const f = c.curb[Math.floor(c.curb.length / 2)], p = c.prop[Math.floor(c.prop.length / 2)];
      const dx = p.x - f.x, dz = p.z - f.z, l = Math.hypot(dx, dz) || 1;
      const x = f.x + (dx / l) * 0.75, z = f.z + (dz / l) * 0.75;
      const I = g.edges[c.i], J = g.edges[c.j];
      put('signal', x, z, Math.atan2(-(n.x - x), -(n.z - z)), 0.6, { node: n.id, roads: [I.name, J.name] });
    }
  }
  // street-name signs + stop signs at junction corners
  const rank = { highway: 5, boulevard: 4, bridge: 4, avenue: 3, street: 2, lane: 1 };
  for (const n of g.nodes) {
    if (n.inc.length < 3) continue;
    const names = [...new Set(n.inc.map((it) => g.edges[it.edge].name))];
    if (names.length < 2) continue;
    let placed = 0;
    for (const c of n.corners) {
      if (placed >= 2 || !c.convex || !c.curb.length) continue;
      const I = g.edges[c.i], J = g.edges[c.j];
      if (I.name === J.name || I.bridge || J.bridge) continue;
      const f = c.curb[Math.floor(c.curb.length / 3)], p = c.prop[0];
      const dx = p.x - f.x, dz = p.z - f.z, l = Math.hypot(dx, dz) || 1;
      const x = f.x + (dx / l) * 1.1, z = f.z + (dz / l) * 1.1;
      if (put('sign', x, z, Math.atan2(-(n.x - x), -(n.z - z)), 0.5, { street: I.name, cross: J.name, node: n.id })) placed++;
    }
    if (!n.signal) {
      const maxRank = Math.max(...n.inc.map((it) => rank[g.edges[it.edge].type] || 2));
      for (const it of n.inc) {
        const e = g.edges[it.edge];
        const r = rank[e.type] || 2;
        if (r >= maxRank && maxRank > 2) continue;
        if (e.oneway && it.out === 1) continue; // traffic leaves the node on this edge
        // stop sign at the approach's right-hand curb, behind the crosswalk
        const cw = it.out === 1 ? e.cwA : e.cwB;
        const sAlong = (it.out === 1 ? e.setA : e.setB) + (cw || 0) + 1.2;
        const s = it.out === 1 ? sAlong : e.length - sAlong;
        if (s <= 0 || s >= e.length) continue;
        const fr = edgeFrame(e, s);
        // approaching traffic travels toward the node: its right side is the incident's outward-left
        const side = -it.out; // canonical side of the approach's right curb
        const off = e.width / 2 + 0.6;
        const x = fr.x + fr.nx * off * side, z = fr.z + fr.nz * off * side;
        const tx = -fr.tx * it.out, tz = -fr.tz * it.out; // direction of approaching travel
        put('sign', x, z, Math.atan2(tx, tz), 0.4, { kind: 'stop', node: n.id, edge: e.id });
      }
    }
  }
  // catch basins per curb run (edge:side -> stations), so no tree pit stands in front of one
  const drainS = new Map();
  for (const d of streetInfo.drains || []) {
    const k = `${d.edge}:${d.side}`;
    if (!drainS.has(k)) drainS.set(k, []);
    drainS.get(k).push(d.s);
  }
  // along sidewalk strips
  for (const st of streetInfo.strips) {
    const e = g.edges[st.edge];
    const len = st.s1 - st.s0;
    if (len < 6) continue;
    const ends0 = st.s0 + 2.5, ends1 = st.s1 - 2.5;
    const at = (s, lat) => {
      const f = edgeFrame(e, s);
      const off = st.hw + lat;
      const nx = f.nx * st.side, nz = f.nz * st.side; // outward (away from road)
      return { x: f.x + nx * off, z: f.z + nz * off, rot: Math.atan2(nx, nz) };
    };
    const mid = at((st.s0 + st.s1) / 2, st.sw / 2);
    const d = districtAt(mid.x, mid.z);
    const did = d ? d.id : '';
    const lane = e.type === 'lane';
    // lamps
    const lampStep = lane ? 22 : e.type === 'avenue' || e.type === 'boulevard' ? 28 : 26;
    for (let s = ends0 + (st.side > 0 ? 4 : 4 + lampStep / 2); s < ends1; s += lampStep) {
      const p = at(s, lane ? Math.min(0.45, st.sw * 0.3) : 0.55);
      put('lamp', p.x, p.z, p.rot, 1.2, { edge: e.id, road: e.name });
    }
    // street trees in pits
    if (st.sw >= 3 && TREE_DISTRICTS.has(did) && st.mat !== 'grass') {
      const step = 8.5 + hash2(e.id, st.side, 4) * 3;
      // planted and replaced over decades: every gap its own length, and some pits were never cut
      const dS = drainS.get(`${e.id}:${st.side}`) || [];
      for (let s = ends0 + 3 + hash2(e.id, st.side, 5) * 4; s < ends1 - 2; s += step * (0.72 + hash2(e.id, Math.round(s * 3), 69) * 0.62)) {
        if (hash2(e.id, Math.round(s * 7), 70) < 0.13) continue;
        // slide the pit clear of a catch basin (keeps the inlet in view instead of behind a trunk)
        const dn = dS.find((ds) => Math.abs(ds - s) < 2.2);
        let away = 0;
        if (dn !== undefined) {
          away = s >= dn ? 1 : -1;
          const s2 = dn + away * 2.3;
          // never onto the block's hydrant station (placed after the trees, it would lose its spot)
          const hy = len > 30 && hash2(e.id, st.side, 6) < 0.7 && !lane ? ends0 + 8 : -99;
          if (s2 < ends0 + 1 || s2 > ends1 - 1 || Math.abs(s2 - hy) < 3 || dS.some((ds) => Math.abs(ds - s2) < 2.2)) continue;
          s = s2;
        }
        const p = at(s, 1.15);
        if (!free(p.x, p.z, 2.2)) continue;
        // a few pits stay empty (recently removed trees): slot.empty tells vegetation to leave it
        const empty = hash2(Math.round(p.x * 10), Math.round(p.z * 10), 57) < 0.08;
        if (put('tree', p.x, p.z, p.rot, 2.0, { edge: e.id, pit: true, empty })) {
          const f = edgeFrame(e, s);
          decalRect(bat.get('decal:under', p.x, p.z, 'decal'), { x: p.x, z: p.z, y: CURB + 0.003, tx: f.tx, tz: f.tz, nx: f.nx, nz: f.nz }, 0, 0, 2.6, 2.6, DECAL.stain, [1, 1, 1, 0.45], 1, hash2(e.id, Math.round(s), 58) * 6.28);
          // every grate its own quarter turn, mirror and iron tone (fresh black to rust-brown)
          const gq = Math.floor(hash2(e.id, Math.round(s * 5), 64) * 4), gt = 0.78 + hash2(e.id, Math.round(s * 5), 65) * 0.3, gr = hash2(e.id, Math.round(s * 5), 66);
          decalRect(bat.get('decal:over', p.x, p.z, 'decal'), { x: p.x, z: p.z, y: CURB + 0.004, tx: f.tx, tz: f.tz, nx: f.nx, nz: f.nz }, 0, 0, 1.4 * (gr < 0.5 ? 1 : -1), 1.4, GRATE_DISTRICTS.has(did) && !empty ? DECAL.grate : DECAL.treepit, [gt * (1 + gr * 0.12), gt, gt * (1 - gr * 0.16), 1], 1, (gq * Math.PI) / 2);
          if (!empty) {
            // leaves banked against the curb in the gutter pan beside the tree, drifted to the curb side
            for (const k of [away || (hash2(e.id, Math.round(s * 3), 60) < 0.5 ? -1 : 1)]) {
              const sg = s + k * (0.6 + hash2(e.id, Math.round(s * 7) + k, 61) * 1.6);
              if (sg < ends0 + 1 || sg > ends1 - 1) continue;
              const fg = edgeFrame(e, sg);
              const lg = 1.3 + hash2(e.id, Math.round(sg * 5), 62) * 1.3;
              const lt = 0.76 + hash2(e.id, Math.round(sg * 3), 67) * 0.3, lh = hash2(e.id, Math.round(sg * 3), 68);
              decalRect(bat.get('decal:over', fg.x, fg.z, 'decal'), { ...fg, y: 0.007 }, st.side * (st.hw - 0.24), 0, 0.46 * st.side, lg, DECAL.leaves, [lt * (0.96 + lh * 0.12), lt * (0.86 + lh * 0.14), lt * (0.74 + (1 - lh) * 0.24), 0.9], 1, (hash2(e.id, Math.round(sg), 63) - 0.5) * 0.08);
            }
          }
          // cast-iron frame (grated pits only), then a soldier-course (brick walks) or granite surround
          const fr = { x: p.x, z: p.z, tx: f.tx, tz: f.tz, nx: f.nx, nz: f.nz };
          if (GRATE_DISTRICTS.has(did) && !empty) squareRing(bat.get('curb', p.x, p.z), fr, 0.7, 0.77, CURB + 0.02, 1, null, [0.2, 0.21, 0.2, 1]);
          raisedRing(bat.get('curb', p.x, p.z), fr, 0.77, 0.9, CURB, 0.06, [1.02, 1.02, 1.0, 1]);
          if (st.mat === 'brick') squareRing(bat.get('soldier', p.x, p.z), fr, 0.9, 1.1, CURB + 0.002, 1.6, 1);
        }
      }
    } else if (st.mat === 'grass' && st.sw >= 2.5) {
      for (let s = ends0 + 5; s < ends1 - 3; s += (14 + hash2(e.id, 9, 1) * 6) * (0.7 + hash2(e.id, Math.round(s * 3), 71) * 0.6)) {
        if (hash2(e.id, Math.round(s * 7), 72) < 0.1) continue;
        const p = at(s, st.sw / 2);
        if (put('tree', p.x, p.z, p.rot, 3, { edge: e.id, verge: true })) soilRing(p.x, p.z, CURB, 0.9 + hash2(e.id, Math.round(s), 73) * 0.4);
      }
    }
    // hydrant near the start of the block
    if (len > 30 && hash2(e.id, st.side, 6) < 0.7 && !lane) {
      const p = at(ends0 + 8, 0.5);
      put('hydrant', p.x, p.z, p.rot, 0.6);
    }
    // bins
    if (COMMERCIAL.has(did) && !lane) {
      for (let s = ends0 + 6; s < ends1; s += 65) {
        const p = at(s, 0.7);
        put('bin', p.x, p.z, p.rot, 0.8);
      }
    }
    // benches on wide sidewalks
    if (st.sw >= 4.4) {
      for (let s = ends0 + 18; s < ends1 - 6; s += 46) {
        const p = at(s, 0.9);
        put('bench', p.x, p.z, p.rot, 1.4);
      }
    }
    // parking meters
    if (e.parking && !lane) {
      for (let s = ends0 + 5; s < ends1 - 3; s += 13) {
        const p = at(s, 0.45);
        put('meter', p.x, p.z, p.rot, 0.5);
      }
    }
    // bike share docks on wide commercial sidewalks
    if (st.sw >= 4 && COMMERCIAL.has(did) && hash2(e.id, st.side, 8) < 0.12 && len > 50) {
      const p = at((st.s0 + st.s1) / 2, 1.2);
      put('bikeDock', p.x, p.z, p.rot, 6, { length: 10 });
    }
    // one-way sign near the far end
    if (e.oneway && len > 25 && hash2(e.id, st.side, 10) < 0.5) {
      const p = at(st.side > 0 ? ends1 - 3 : ends0 + 3, 0.5);
      put('sign', p.x, p.z, p.rot, 0.4, { kind: 'oneway', edge: e.id });
    }
  }
  // bridge lamps
  for (const l of bridgeInfo.lamps) put('lamp', l.x, l.z, l.rot, 1.2, { bridge: l.bridge, y: l.y });
  // Comm Ave mall trees + benches
  for (const e of g.edges) {
    if (!e.mall) continue;
    for (let s0 = e.mall.a0 + 4; s0 < e.mall.a1 - 3; s0 += 9) {
      for (const side of [-1, 1]) {
        // the allee was replanted tree by tree: each one a little off the 9 m rhythm, a few gaps
        if (hash2(e.id, Math.round(s0 * 3) + side, 74) < 0.08) continue;
        const s = Math.min(e.mall.a1 - 3, s0 + (hash2(e.id, Math.round(s0 * 5) + side, 75) - 0.5) * 2.6);
        const f = edgeFrame(e, s);
        const off = side * (e.mall.path + (e.mall.half - e.mall.path) * (0.42 + hash2(e.id, Math.round(s0 * 7) + side, 76) * 0.16));
        const x = f.x + f.nx * off, z = f.z + f.nz * off;
        if (put('tree', x, z, 0, 2, { edge: e.id, mall: true })) soilRing(x, z, CURB, 0.8 + hash2(e.id, Math.round(s0), 77) * 0.4);
      }
    }
    for (let s = e.mall.a0 + 12; s < e.mall.a1 - 6; s += 38) {
      const f = edgeFrame(e, s);
      const off = e.mall.path + 0.7;
      put('bench', f.x + f.nx * off, f.z + f.nz * off, Math.atan2(f.nx, f.nz), 1.2, { mall: true });
      put('lamp', f.x - f.nx * (e.mall.path + 0.5), f.z - f.nz * (e.mall.path + 0.5), Math.atan2(-f.nx, -f.nz), 1.2, { mall: true });
    }
  }
  // park trees (jittered grid inside grass parks, away from paths, ponds and lots)
  const paths = groundInfo.paths || [];
  for (const p of parks) {
    if (p.kind !== 'park' && p.kind !== 'garden') continue;
    const bb = polyBounds(p.poly);
    const step = p.kind === 'garden' ? 13 : 15;
    // only the paths that reach this park can veto a tree (bounding boxes, so the result is unchanged)
    const near = paths.filter((pa) => {
      const pb = pa.bb || (pa.bb = polyBounds(pa.pts)), r = pa.w / 2 + 2.5 + step;
      return pb.minX - r < bb.maxX && pb.maxX + r > bb.minX && pb.minZ - r < bb.maxZ && pb.maxZ + r > bb.minZ;
    });
    for (let x = bb.minX + step / 2; x < bb.maxX; x += step) {
      for (let z = bb.minZ + step / 2; z < bb.maxZ; z += step) {
        if (rng.next() < 0.35) continue;
        const px = x + rng.float(-step * 0.4, step * 0.4), pz = z + rng.float(-step * 0.4, step * 0.4);
        if (!pointInPoly(px, pz, p.poly) || isWater(px, pz)) continue;
        let ok = true;
        for (const pa of near) {
          for (let i = 1; i < pa.pts.length && ok; i++) {
            if (distToSegment(px, pz, pa.pts[i - 1].x, pa.pts[i - 1].z, pa.pts[i].x, pa.pts[i].z).d < pa.w / 2 + 2.5) ok = false;
          }
          if (!ok) break;
        }
        if (!ok) continue;
        if (put('parkTree', px, pz, rng.float(0, Math.PI * 2), 3, { park: p.id })) soilRing(px, pz, raisedY(px, pz), 1.0 + hash2(Math.round(px * 10), Math.round(pz * 10), 78) * 0.6);
      }
    }
    // planted rows (e.g. the Esplanade allee): one tree every `every` m along the row
    for (const row of p.treeRows || []) {
      const cum = cumLengths(row.pts);
      const tot = cum[cum.length - 1];
      let i = 0;
      for (let s = row.every / 2; s < tot; s += row.every) {
        while (i < row.pts.length - 2 && cum[i + 1] < s) i++;
        const t = (s - cum[i]) / Math.max(1e-6, cum[i + 1] - cum[i]);
        const px = row.pts[i].x + (row.pts[i + 1].x - row.pts[i].x) * t + rng.float(-0.6, 0.6);
        const pz = row.pts[i].z + (row.pts[i + 1].z - row.pts[i].z) * t + rng.float(-0.6, 0.6);
        if (!pointInPoly(px, pz, p.poly) || isWater(px, pz)) continue;
        if (put('parkTree', px, pz, rng.float(0, Math.PI * 2), 3, { park: p.id, row: true })) soilRing(px, pz, raisedY(px, pz), 0.9 + hash2(Math.round(px * 10), Math.round(pz * 10), 78) * 0.4);
      }
    }
  }
  void lots;
  void locate;
  void lerpAt;
  return slots;
}

/** Freedom Trail: shortest pedestrian route through the stops; red-brick strip + medallions. */
export function buildFreedomTrail(ped, stops, bat) {
  const { nodes, links } = ped;
  const nearestNode = (p) => {
    let best = null, bd = Infinity;
    for (const n of nodes) {
      if (!n.links.length) continue;
      const d = Math.hypot(n.x - p.x, n.z - p.z);
      if (d < bd) {
        bd = d;
        best = n;
      }
    }
    return best;
  };
  const route = (a, b) => {
    const dist = new Float64Array(nodes.length).fill(Infinity);
    const prev = new Int32Array(nodes.length).fill(-1);
    const done = new Uint8Array(nodes.length);
    dist[a.id] = 0;
    // simple binary heap
    const heap = [[0, a.id]];
    const push = (it) => {
      heap.push(it);
      let i = heap.length - 1;
      while (i > 0) {
        const p = (i - 1) >> 1;
        if (heap[p][0] <= heap[i][0]) break;
        [heap[p], heap[i]] = [heap[i], heap[p]];
        i = p;
      }
    };
    const pop = () => {
      const top = heap[0];
      const last = heap.pop();
      if (heap.length) {
        heap[0] = last;
        let i = 0;
        for (;;) {
          const l = i * 2 + 1, r = l + 1;
          let m = i;
          if (l < heap.length && heap[l][0] < heap[m][0]) m = l;
          if (r < heap.length && heap[r][0] < heap[m][0]) m = r;
          if (m === i) break;
          [heap[m], heap[i]] = [heap[i], heap[m]];
          i = m;
        }
      }
      return top;
    };
    while (heap.length) {
      const [d, u] = pop();
      if (done[u]) continue;
      done[u] = 1;
      if (u === b.id) break;
      for (const li of nodes[u].links) {
        const l = links[li];
        const v = l.a === u ? l.b : l.a;
        // prefer sidewalks over crosswalks slightly so the line does not zig-zag across streets
        const w = l.length * (l.kind === 'crosswalk' ? 1.6 : 1);
        if (d + w < dist[v]) {
          dist[v] = d + w;
          prev[v] = li;
          push([d + w, v]);
        }
      }
    }
    const seq = [];
    let v = b.id;
    while (v !== a.id && prev[v] >= 0) {
      const l = links[prev[v]];
      const fwd = l.b === v;
      seq.push({ l, fwd });
      v = fwd ? l.a : l.b;
    }
    return seq.reverse();
  };
  const path = [];
  const segs = [];
  for (let i = 1; i < stops.length; i++) {
    const a = nearestNode(stops[i - 1].pos), b = nearestNode(stops[i].pos);
    if (!a || !b || a === b) continue;
    for (const { l, fwd } of route(a, b)) {
      const pts = fwd ? l.pts : [...l.pts].reverse();
      segs.push({ pts, kind: l.kind });
      for (const p of pts) {
        const last = path[path.length - 1];
        if (!last || Math.hypot(last.x - p.x, last.z - p.z) > 0.05) path.push({ x: p.x, y: p.y ?? CURB, z: p.z });
      }
    }
  }
  // geometry
  // Two lengthwise rows of red brick set into the sidewalk; a painted red line across asphalt;
  // bronze medallions every ~30 m.
  const W = 0.27;
  const red = [0.34, 0.085, 0.065, 0.78]; // worn red paint across the carriageway
  let sAcc = 0, nextMed = 6;
  const brickRun = (pts0) => {
    if (pts0.length < 2) return;
    // the two brick rows were relaid by hand over two centuries: resample every 1.8 m and let the
    // run wander a few centimetres sideways and settle a few millimetres, never a ruled line
    const c0 = cumLengths(pts0);
    const tot0 = c0[c0.length - 1];
    const n = Math.max(1, Math.round(tot0 / 1.8));
    const pts = [];
    for (let k = 0; k <= n; k++) {
      const s = (tot0 * k) / n;
      let j = 1;
      while (j < c0.length - 1 && c0[j] < s) j++;
      const t = (s - c0[j - 1]) / (c0[j] - c0[j - 1] || 1);
      const a = pts0[j - 1], b = pts0[j];
      const dx = b.x - a.x, dz = b.z - a.z, l = Math.hypot(dx, dz) || 1;
      const g = sAcc + s;
      const end = Math.min(1, s / 1.5, (tot0 - s) / 1.5);
      const off = (0.028 * Math.sin(g * 0.83 + 1.3) + 0.014 * Math.sin(g * 2.71 + 0.4)) * end;
      const y = (a.y ?? CURB) + ((b.y ?? CURB) - (a.y ?? CURB)) * t - 0.003 * (0.5 + 0.5 * Math.sin(g * 1.9 + 2.1)) * end;
      pts.push({ x: a.x + dx * t - (dz / l) * off, y, z: a.z + dz * t + (dx / l) * off });
    }
    const L = offsetPolylineMiter(pts, -W / 2, 2), R = offsetPolylineMiter(pts, W / 2, 2);
    const cum = cumLengths(pts);
    const mid = pts[Math.floor(pts.length / 2)];
    const tb = bat.get('trail', mid.x, mid.z, 'decal');
    addRows(tb, [
      L.map((p, i) => ({ x: p.x, y: (pts[i].y ?? CURB) + 0.01, z: p.z, u: (sAcc + cum[i]) / 0.84, v: 0 })),
      R.map((p, i) => ({ x: p.x, y: (pts[i].y ?? CURB) + 0.01, z: p.z, u: (sAcc + cum[i]) / 0.84, v: 1 })),
    ]);
    // medallions
    while (nextMed < sAcc + cum[cum.length - 1]) {
      const s = nextMed - sAcc;
      let k = 1;
      while (k < cum.length - 1 && cum[k] < s) k++;
      const t = (s - cum[k - 1]) / (cum[k] - cum[k - 1] || 1);
      const a = pts[k - 1], b = pts[k];
      const dx = b.x - a.x, dz = b.z - a.z, l = Math.hypot(dx, dz) || 1;
      const f = { x: a.x + dx * t, z: a.z + dz * t, y: (a.y ?? CURB) + 0.016, tx: dx / l, tz: dz / l, nx: -dz / l, nz: dx / l };
      decalRect(bat.get('decal:over', f.x, f.z, 'decal'), f, 0, 0, 0.3, 0.3, DECAL.medallion, [1, 1, 1, 1]);
      nextMed += 18;
    }
    sAcc += cum[cum.length - 1];
  };
  for (const sg of segs) {
    const pts = sg.pts;
    if (pts.length < 2) continue;
    if (sg.kind === 'crosswalk' && pts.length === 4) {
      brickRun([pts[0], pts[1]]);
      const road = [pts[1], pts[2]].map((p) => ({ x: p.x, y: 0, z: p.z }));
      paintPolyline((x, z) => bat.get('marks', x, z, 'mark'), road, W, red);
      sAcc += Math.hypot(pts[2].x - pts[1].x, pts[2].z - pts[1].z);
      brickRun([pts[2], pts[3]]);
    } else brickRun(pts);
  }
  return { path, length: sAcc };
}
