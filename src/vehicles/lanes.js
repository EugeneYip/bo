import { ROADS, ROAD_TYPES } from '../world/mapdata.js';

// Lane network adapter over ctx.world.roadGraph (documented format in ARCHITECTURE.md):
//   lanes: [{ id, edge, dir, offset, pts:[{x,z,y}], next:[laneId], speed }]
//   edges: [{ id, a, b, width, lanes, type, ... }], nodes: [{ id, x, z, signal? }]
// Also accepts the placeholder lanes (which carry `road` instead of `edge`). Adds per-lane
// cumulative lengths, curb/parking info, a spatial grid, and smooth connector paths between lanes.

const CELL = 40;

export class LaneNet {
  constructor(world) {
    const g = world?.roadGraph || {};
    const raw = g.lanes || world?.lanes || [];
    this.nodes = g.nodes || [];
    this.edges = g.edges || [];
    this.nodeById = new Map(this.nodes.map((n) => [n.id, n]));
    this.edgeById = new Map(this.edges.map((e, i) => [e.id ?? i, e]));
    this.signalStateFn = typeof g.signalState === 'function' ? g.signalState : null;
    const roadByName = new Map(ROADS.map((r) => [r.name, r]));
    this.lanes = [];
    this.byId = new Map();
    for (const l of raw) {
      if (!l.pts || l.pts.length < 2) continue;
      const pts = l.pts.map((p) => ({ x: p.x, z: p.z, y: p.y ?? 0 }));
      const cum = new Float32Array(pts.length);
      for (let i = 1; i < pts.length; i++) cum[i] = cum[i - 1] + Math.hypot(pts[i].x - pts[i - 1].x, pts[i].z - pts[i - 1].z);
      const len = cum[pts.length - 1];
      if (len < 2) continue;
      let roadWidth = 11, lanesTotal = 2, type = 'street', median = 0, bridge = false, name = l.road || '';
      const e = l.edge != null ? this.edgeById.get(l.edge) : null;
      if (e) {
        roadWidth = e.width ?? roadWidth;
        lanesTotal = e.lanes ?? lanesTotal;
        type = e.type || type;
        bridge = !!e.bridge;
        name = e.name || name;
        median = e.median ?? ROAD_TYPES[type]?.median ?? 0;
      } else if (l.road && roadByName.has(l.road)) {
        const r = roadByName.get(l.road);
        const t = ROAD_TYPES[r.type];
        roadWidth = t.width;
        lanesTotal = t.lanes;
        type = r.type;
        median = t.median || 0;
        bridge = !!r.bridge;
      }
      const lane = {
        id: l.id, src: l, pts, cum, len, next: l.next || [], speed: l.speed || ROAD_TYPES[type]?.speed || 11,
        offset: Math.abs(l.offset ?? 2), dir: l.dir ?? 1, edge: l.edge, road: name, type, roadWidth, lanesTotal, median, bridge,
        laneW: l.width || e?.laneW || Math.max(2.6, (roadWidth - median) / Math.max(2, lanesTotal)), outer: false, parking: 'none', drift: 0,
        endNode: null, junction: l.junction ?? null, turn: l.turn ?? null,
        // real road graph: kerbside parking strip is outside the driving lanes, never a travel lane
        curbPark: !!(e && e.parking && e.layout && e.layout.park),
      };
      if (e) {
        const nid = l.to ?? (lane.dir >= 0 ? e.b : e.a);
        lane.endNode = this.nodeById.get(nid) || this.nodes[nid] || null;
      }
      this.lanes.push(lane);
      this.byId.set(lane.id, lane);
    }
    // outer lanes per (edge|road, dir)
    const groups = new Map();
    for (const l of this.lanes) {
      const k = `${l.edge ?? l.road}|${l.dir}`;
      if (!groups.has(k)) groups.set(k, []);
      groups.get(k).push(l);
    }
    for (const arr of groups.values()) {
      if (arr[0].junction != null) continue;
      let best = arr[0];
      for (const l of arr) if (l.offset > best.offset) best = l;
      best.outer = true;
      best.perDir = arr.length;
      for (const l of arr) l.perDir = arr.length;
      // side-by-side lanes of one carriageway: neighbours for lane changes (parallel, similar length)
      const by = [...arr].sort((p, q) => p.offset - q.offset);
      for (let i = 1; i < by.length; i++) {
        const a = by[i - 1], b = by[i];
        if (Math.abs(b.offset - a.offset - (a.laneW + b.laneW) / 2) > 1.0 || Math.abs(a.len - b.len) > 0.08 * Math.max(a.len, b.len)) continue;
        a.nbrOut = b;
        b.nbrIn = a;
      }
    }
    // spatial grid of lane segments
    this.grid = new Map();
    for (const l of this.lanes) {
      for (let i = 1; i < l.pts.length; i++) {
        const a = l.pts[i - 1], b = l.pts[i];
        const n = Math.max(1, Math.ceil(Math.hypot(b.x - a.x, b.z - a.z) / (CELL * 0.5)));
        for (let k = 0; k <= n; k++) {
          const x = a.x + ((b.x - a.x) * k) / n, z = a.z + ((b.z - a.z) * k) / n;
          const key = this._key(x, z);
          let c = this.grid.get(key);
          if (!c) this.grid.set(key, (c = []));
          const last = c[c.length - 1];
          if (!last || last[0] !== l || last[1] !== i) c.push([l, i]);
        }
      }
    }
    this.connectors = new Map();
  }

  _key(x, z) {
    return `${Math.floor(x / CELL)},${Math.floor(z / CELL)}`;
  }

  /** Point + unit tangent at distance s along a path ({pts, cum, len}). */
  sample(path, s, out) {
    const pts = path.pts, cum = path.cum, n = pts.length;
    if (s <= 0) {
      const a = pts[0], b = pts[1];
      const L = Math.hypot(b.x - a.x, b.z - a.z) || 1;
      out.x = a.x + ((b.x - a.x) / L) * s;
      out.z = a.z + ((b.z - a.z) / L) * s;
      out.y = a.y;
      out.tx = (b.x - a.x) / L;
      out.tz = (b.z - a.z) / L;
      return out;
    }
    let lo = 0, hi = n - 1;
    if (s >= cum[n - 1]) {
      lo = n - 2;
      hi = n - 1;
    } else {
      while (hi - lo > 1) {
        const mid = (lo + hi) >> 1;
        if (cum[mid] > s) hi = mid;
        else lo = mid;
      }
    }
    const a = pts[lo], b = pts[hi];
    const L = cum[hi] - cum[lo] || 1;
    const t = (s - cum[lo]) / L;
    out.x = a.x + (b.x - a.x) * t;
    out.z = a.z + (b.z - a.z) * t;
    out.y = a.y + (b.y - a.y) * Math.min(1, t);
    out.tx = (b.x - a.x) / L;
    out.tz = (b.z - a.z) / L;
    return out;
  }

  /**
   * Lanes with segments near (x,z): array of [lane, segIndex]. Optional `out` (cleared and filled,
   * no new array) and `only` (a Set of lanes to keep: same as filtering the result, done in place).
   */
  near(x, z, r, out = [], only = null) {
    // [perf] numeric cell keys and a per-call stamp per lane segment instead of a string per cell
    // and a Set per call (same entries, same order)
    if (!this._gridN) {
      this._gridN = new Map();
      for (const [key, c] of this.grid) {
        const [i, j] = key.split(',').map(Number);
        this._gridN.set(i * 65536 + j, c);
      }
      this._stamp = 0;
    }
    out.length = 0;
    const c0 = Math.floor((x - r) / CELL), c1 = Math.floor((x + r) / CELL);
    const d0 = Math.floor((z - r) / CELL), d1 = Math.floor((z + r) / CELL);
    // [perf] the answer depends only on the cell range (the grid never changes): filtered queries (a
    // populate makes hundreds around one place) are kept per `only` set, a bounded number of ranges
    let memo = null, mk = 0;
    if (only !== null && c0 >= -2048 && c1 < 2048 && d0 >= -2048 && d1 < 2048 && c1 - c0 < 8 && d1 - d0 < 8) {
      const byOnly = this._nearMemo || (this._nearMemo = new WeakMap());
      memo = byOnly.get(only);
      if (!memo) byOnly.set(only, (memo = new Map()));
      mk = ((c0 + 2048) * 4096 + d0 + 2048) * 64 + (c1 - c0) * 8 + (d1 - d0); // (a small integer: no boxing)
      const hit = memo.get(mk);
      if (hit) {
        for (let k = 0; k < hit.length; k++) out.push(hit[k]);
        return out;
      }
    }
    const stamp = ++this._stamp;
    for (let i = c0; i <= c1; i++) for (let j = d0; j <= d1; j++) {
      const c = this._gridN.get(i * 65536 + j);
      if (!c) continue;
      for (const e of c) {
        const l = e[0];
        if (only !== null && !only.has(l)) continue;
        const ns = l._nearStamp || (l._nearStamp = new Int32Array(l.pts.length + 1));
        if (ns[e[1]] === stamp) continue; // the same lane segment listed in another cell
        ns[e[1]] = stamp;
        out.push(e);
      }
    }
    if (memo !== null) {
      if (memo.size >= 4096) memo.clear();
      memo.set(mk, out.slice());
    }
    return out;
  }

  /** Closest lane position to (x,z) whose direction roughly matches heading (optional). */
  nearest(x, z, maxDist = 12, heading = null) {
    let best = null, bd = maxDist;
    for (const [l, i] of this.near(x, z, maxDist)) {
      const a = l.pts[i - 1], b = l.pts[i];
      const dx = b.x - a.x, dz = b.z - a.z;
      const L2 = dx * dx + dz * dz || 1;
      let t = ((x - a.x) * dx + (z - a.z) * dz) / L2;
      t = Math.max(0, Math.min(1, t));
      const px = a.x + dx * t, pz = a.z + dz * t;
      const d = Math.hypot(x - px, z - pz);
      if (heading != null) {
        const lh = Math.atan2(-dx, -dz);
        const dh = Math.abs(Math.atan2(Math.sin(lh - heading), Math.cos(lh - heading)));
        if (dh > 1.0) continue;
      }
      if (d < bd) {
        bd = d;
        best = { lane: l, s: l.cum[i - 1] + Math.sqrt(L2) * t, dist: d };
      }
    }
    return best;
  }

  /** Smooth connector path from the end of lane a to the start of lane b (null if they touch). */
  connector(a, b) {
    const key = `${a.id}>${b.id}`;
    if (this.connectors.has(key)) return this.connectors.get(key);
    const p0 = a.pts[a.pts.length - 1], p3 = b.pts[0];
    const gap = Math.hypot(p3.x - p0.x, p3.z - p0.z);
    let path = null;
    if (gap > 0.6) {
      const ta = this.sample(a, a.len, {}), tb = this.sample(b, 0, {});
      const k = gap * 0.42;
      const p1 = { x: p0.x + ta.tx * k, z: p0.z + ta.tz * k }, p2 = { x: p3.x - tb.tx * k, z: p3.z - tb.tz * k };
      const n = Math.max(4, Math.ceil(gap / 2));
      const pts = [];
      for (let i = 0; i <= n; i++) {
        const t = i / n, u = 1 - t;
        pts.push({
          x: u * u * u * p0.x + 3 * u * u * t * p1.x + 3 * u * t * t * p2.x + t * t * t * p3.x,
          z: u * u * u * p0.z + 3 * u * u * t * p1.z + 3 * u * t * t * p2.z + t * t * t * p3.z,
          y: p0.y + (p3.y - p0.y) * t,
        });
      }
      const cum = new Float32Array(pts.length);
      for (let i = 1; i < pts.length; i++) cum[i] = cum[i - 1] + Math.hypot(pts[i].x - pts[i - 1].x, pts[i].z - pts[i - 1].z);
      path = { pts, cum, len: cum[pts.length - 1], connector: true, from: a, to: b, speed: Math.min(a.speed, b.speed), turn: 0, parking: 'none', drift: (a.drift + b.drift) / 2 };
      const ang = Math.atan2(ta.tx * tb.tz - ta.tz * tb.tx, ta.tx * tb.tx + ta.tz * tb.tz);
      path.turn = ang;
    }
    this.connectors.set(key, path);
    return path;
  }

  /** Signed heading change (radians) from the end of lane a into lane b. Positive = right turn. */
  turnAngle(a, b) {
    const ta = this.sample(a, a.len, {}), tb = this.sample(b, Math.min(8, b.len), {});
    return Math.atan2(ta.tx * tb.tz - ta.tz * tb.tx, ta.tx * tb.tx + ta.tz * tb.tz);
  }
}

/**
 * Traffic signal state for a node, shared with anyone drawing signal heads.
 * Uses node.signal.state(edgeId|heading) / node.signal.green (array of edge ids) when the layout
 * provides them; otherwise a fixed two-phase cycle by approach axis offset by signal.phase.
 * Returns 'green' | 'yellow' | 'red'.
 */
export function signalState(node, approachHeading, time, edgeId = null, graphFn = null) {
  const sg = node?.signal;
  if (!sg) return 'green';
  if (typeof sg.state === 'function') return sg.state(edgeId, approachHeading, time);
  if (graphFn && node.id != null && edgeId != null) {
    const st = graphFn(node.id, time);
    const c = st?.edges?.[edgeId];
    if (c) return c;
  }
  if (Array.isArray(sg.green) && edgeId != null) return sg.green.includes(edgeId) ? 'green' : 'red';
  const cycle = sg.cycle || 34;
  const offset = typeof sg.phase === 'number' ? (sg.phase <= 1 ? sg.phase * cycle : sg.phase) : 0;
  const t = (((time + offset) % cycle) + cycle) % cycle;
  // axis 0: approach mostly north/south, axis 1: east/west
  const axis = Math.abs(Math.cos(approachHeading)) > Math.abs(Math.sin(approachHeading)) ? 0 : 1;
  const half = cycle / 2;
  const local = axis === 0 ? t : (t + half) % cycle;
  if (local < half - 5) return 'green';
  if (local < half - 2) return 'yellow';
  return 'red';
}
