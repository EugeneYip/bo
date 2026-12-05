// GPS routing for the minimap / map: A* over ctx.world.roadGraph (nodes + edges with pts).
// Falls back to null (callers draw a straight bearing) when the graph has no topology yet.

export function createRouter(ctx) {
  let graph = null;
  let builtFor = null;

  function build() {
    const rg = ctx.world?.roadGraph;
    if (!rg || !rg.nodes?.length || !rg.edges?.length) return null;
    if (builtFor === rg) return graph;
    builtFor = rg;
    const byId = new Map();
    for (const n of rg.nodes) byId.set(n.id, { n, adj: [] });
    for (const e of rg.edges) {
      const A = byId.get(e.a), B = byId.get(e.b);
      if (!A || !B || !e.pts?.length) continue;
      const len = e.length || polyLen(e.pts);
      A.adj.push({ to: e.b, len, e, rev: false });
      if (!e.oneway) B.adj.push({ to: e.a, len, e, rev: true });
    }
    graph = { byId, nodes: rg.nodes };
    return graph;
  }

  function nearest(gr, x, z) {
    let best = null, bd = Infinity;
    for (const n of gr.nodes) {
      const d = (n.x - x) ** 2 + (n.z - z) ** 2;
      if (d < bd && gr.byId.get(n.id).adj.length) {
        bd = d;
        best = n;
      }
    }
    return best;
  }

  /** Returns an array of {x,z} from (x0,z0) to (x1,z1) along roads, or null. */
  function route(x0, z0, x1, z1) {
    const gr = build();
    if (!gr) return null;
    const s = nearest(gr, x0, z0), t = nearest(gr, x1, z1);
    if (!s || !t) return null;
    if (s === t) return [{ x: x0, z: z0 }, { x: x1, z: z1 }];
    const open = new MinHeap();
    const gScore = new Map([[s.id, 0]]);
    const came = new Map();
    const h = (n) => Math.hypot(n.x - t.x, n.z - t.z);
    open.push(s.id, h(s));
    let iter = 0;
    while (open.size && iter++ < 20000) {
      const cur = open.pop();
      if (cur === t.id) break;
      const node = gr.byId.get(cur);
      const gc = gScore.get(cur);
      for (const a of node.adj) {
        const ng = gc + a.len;
        if (ng < (gScore.get(a.to) ?? Infinity)) {
          gScore.set(a.to, ng);
          came.set(a.to, { from: cur, a });
          open.push(a.to, ng + h(gr.byId.get(a.to).n));
        }
      }
    }
    if (!came.has(t.id)) return null;
    const segs = [];
    let k = t.id;
    while (k !== s.id) {
      const c = came.get(k);
      segs.push(c.a);
      k = c.from;
    }
    segs.reverse();
    const out = [{ x: x0, z: z0 }];
    for (const a of segs) {
      const pts = a.rev ? [...a.e.pts].reverse() : a.e.pts;
      for (const p of pts) out.push({ x: p.x, z: p.z });
    }
    out.push({ x: x1, z: z1 });
    return out;
  }

  return { route };
}

function polyLen(pts) {
  let l = 0;
  for (let i = 1; i < pts.length; i++) l += Math.hypot(pts[i].x - pts[i - 1].x, pts[i].z - pts[i - 1].z);
  return l;
}

class MinHeap {
  constructor() {
    this.k = [];
    this.p = [];
  }
  get size() {
    return this.k.length;
  }
  push(key, pri) {
    const k = this.k, p = this.p;
    k.push(key);
    p.push(pri);
    let i = k.length - 1;
    while (i > 0) {
      const j = (i - 1) >> 1;
      if (p[j] <= p[i]) break;
      [k[i], k[j]] = [k[j], k[i]];
      [p[i], p[j]] = [p[j], p[i]];
      i = j;
    }
  }
  pop() {
    const k = this.k, p = this.p;
    const top = k[0];
    const lk = k.pop(), lp = p.pop();
    if (k.length) {
      k[0] = lk;
      p[0] = lp;
      let i = 0;
      for (;;) {
        const l = 2 * i + 1, r = l + 1;
        let m = i;
        if (l < k.length && p[l] < p[m]) m = l;
        if (r < k.length && p[r] < p[m]) m = r;
        if (m === i) break;
        [k[i], k[m]] = [k[m], k[i]];
        [p[i], p[m]] = [p[m], p[i]];
        i = m;
      }
    }
    return top;
  }
}
