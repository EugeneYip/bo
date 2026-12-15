// Shared 2D geometry helpers on {x, z} points. Pure functions, no three.js dependency
// (importable from node tools as well as the game).

export function pointInPoly(x, z, poly) {
  let inside = false;
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
    const xi = poly[i].x, zi = poly[i].z, xj = poly[j].x, zj = poly[j].z;
    if (zi > z !== zj > z && x < ((xj - xi) * (z - zi)) / (zj - zi) + xi) inside = !inside;
  }
  return inside;
}

/**
 * [perf] pointInPoly() for a large static polygon (the Charles is 377 points, tested ~10^6 times at
 * load): its edges are bucketed by z once, and a query runs the same crossing test on the edges whose
 * z-span can hold it. An edge only counts when min(zi, zj) <= z < max(zi, zj), and every such edge
 * is in z's bucket, so the answer is the same as pointInPoly(). The polygon must not change after.
 */
export function polyEdgeIndex(poly, nb = Math.max(1, Math.min(256, poly.length >> 2))) {
  const n = poly.length;
  let z0 = Infinity, z1 = -Infinity;
  for (const p of poly) {
    if (p.z < z0) z0 = p.z;
    if (p.z > z1) z1 = p.z;
  }
  const inv = nb / (z1 - z0 || 1);
  const bin = (z) => Math.min(nb - 1, Math.max(0, Math.floor((z - z0) * inv)));
  const start = new Int32Array(nb + 1);
  for (let i = 0, j = n - 1; i < n; j = i++) {
    const zi = poly[i].z, zj = poly[j].z;
    for (let k = bin(Math.min(zi, zj)), k1 = bin(Math.max(zi, zj)); k <= k1; k++) start[k + 1]++;
  }
  for (let k = 0; k < nb; k++) start[k + 1] += start[k];
  const edges = new Int32Array(start[nb]), fill = start.slice(0, nb);
  for (let i = 0, j = n - 1; i < n; j = i++) {
    const zi = poly[i].z, zj = poly[j].z;
    for (let k = bin(Math.min(zi, zj)), k1 = bin(Math.max(zi, zj)); k <= k1; k++) edges[fill[k]++] = i;
  }
  return { poly, z0, z1, bin, start, edges };
}

/** pointInPoly(x, z, ix.poly) through a polyEdgeIndex(). */
export function pointInPolyIndexed(x, z, ix) {
  if (!(z >= ix.z0 && z < ix.z1)) return false; // no edge spans z
  const poly = ix.poly, n = poly.length, edges = ix.edges, k = ix.bin(z);
  let inside = false;
  for (let e = ix.start[k], e1 = ix.start[k + 1]; e < e1; e++) {
    const i = edges[e], j = i === 0 ? n - 1 : i - 1;
    const xi = poly[i].x, zi = poly[i].z, xj = poly[j].x, zj = poly[j].z;
    if (zi > z !== zj > z && x < ((xj - xi) * (z - zi)) / (zj - zi) + xi) inside = !inside;
  }
  return inside;
}

/** Signed area (shoelace) in x/z. Negative = clockwise when viewed from above with north up (face-right traversal of roads.js). */
export function polyArea(poly) {
  let a = 0;
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) a += (poly[j].x + poly[i].x) * (poly[j].z - poly[i].z);
  return a / 2;
}

export function polyCentroid(poly) {
  let x = 0, z = 0;
  for (const p of poly) {
    x += p.x;
    z += p.z;
  }
  return { x: x / poly.length, z: z / poly.length };
}

/** Area-weighted centroid (falls back to vertex average for degenerate polygons). */
export function polyAreaCentroid(poly) {
  let a = 0, cx = 0, cz = 0;
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
    const f = poly[j].x * poly[i].z - poly[i].x * poly[j].z;
    a += f;
    cx += (poly[j].x + poly[i].x) * f;
    cz += (poly[j].z + poly[i].z) * f;
  }
  if (Math.abs(a) < 1e-6) return polyCentroid(poly);
  return { x: cx / (3 * a), z: cz / (3 * a) };
}

export function polyBounds(poly) {
  let minX = Infinity, minZ = Infinity, maxX = -Infinity, maxZ = -Infinity;
  for (const p of poly) {
    if (p.x < minX) minX = p.x;
    if (p.z < minZ) minZ = p.z;
    if (p.x > maxX) maxX = p.x;
    if (p.z > maxZ) maxZ = p.z;
  }
  return { minX, minZ, maxX, maxZ };
}

/** Distance from point to segment ab, plus the parameter t along ab. */
export function distToSegment(px, pz, ax, az, bx, bz) {
  const dx = bx - ax, dz = bz - az;
  const l2 = dx * dx + dz * dz || 1e-9;
  let t = ((px - ax) * dx + (pz - az) * dz) / l2;
  t = Math.max(0, Math.min(1, t));
  const cx = ax + t * dx, cz = az + t * dz;
  return { d: Math.hypot(px - cx, pz - cz), t, x: cx, z: cz };
}

/** Segment intersection; returns {x, z, t, u} or null. */
export function segIntersect(a, b, c, d) {
  const r = { x: b.x - a.x, z: b.z - a.z };
  const s = { x: d.x - c.x, z: d.z - c.z };
  const den = r.x * s.z - r.z * s.x;
  if (Math.abs(den) < 1e-9) return null;
  const t = ((c.x - a.x) * s.z - (c.z - a.z) * s.x) / den;
  const u = ((c.x - a.x) * r.z - (c.z - a.z) * r.x) / den;
  if (t < 0 || t > 1 || u < 0 || u > 1) return null;
  return { x: a.x + t * r.x, z: a.z + t * r.z, t, u };
}

/** Infinite line intersection p + t*d = q + s*e. Returns {t, s} or null if parallel. */
export function lineIntersect(p, d, q, e) {
  const den = d.x * e.z - d.z * e.x;
  if (Math.abs(den) < 1e-6) return null;
  const wx = q.x - p.x, wz = q.z - p.z;
  return { t: (wx * e.z - wz * e.x) / den, s: (wx * d.z - wz * d.x) / den };
}

/** Total length of a polyline. */
export function polylineLength(pts) {
  let L = 0;
  for (let i = 1; i < pts.length; i++) L += Math.hypot(pts[i].x - pts[i - 1].x, pts[i].z - pts[i - 1].z);
  return L;
}

/** Cumulative arc lengths of a polyline. */
export function cumLengths(pts) {
  const out = [0];
  for (let i = 1; i < pts.length; i++) out.push(out[i - 1] + Math.hypot(pts[i].x - pts[i - 1].x, pts[i].z - pts[i - 1].z));
  return out;
}

/** Sample a point + tangent at distance s along a polyline. */
export function samplePolyline(pts, s) {
  for (let i = 1; i < pts.length; i++) {
    const a = pts[i - 1], b = pts[i];
    const L = Math.hypot(b.x - a.x, b.z - a.z);
    if (s <= L || i === pts.length - 1) {
      const t = L > 0 ? Math.max(0, Math.min(1, s / L)) : 0;
      return { x: a.x + (b.x - a.x) * t, z: a.z + (b.z - a.z) * t, tx: (b.x - a.x) / (L || 1), tz: (b.z - a.z) / (L || 1), i: i - 1, t };
    }
    s -= L;
  }
  const p = pts[pts.length - 1];
  return { x: p.x, z: p.z, tx: 1, tz: 0, i: 0, t: 0 };
}

/** Locate parameter s on a polyline as {i, t} (segment index + fraction) using cumulative lengths. */
export function locate(cum, s) {
  const n = cum.length;
  if (s <= 0) return { i: 0, t: 0 };
  if (s >= cum[n - 1]) return { i: n - 2, t: 1 };
  let lo = 0, hi = n - 1;
  while (hi - lo > 1) {
    const m = (lo + hi) >> 1;
    if (cum[m] <= s) lo = m;
    else hi = m;
  }
  const L = cum[lo + 1] - cum[lo];
  return { i: lo, t: L > 0 ? (s - cum[lo]) / L : 0 };
}

export function lerpAt(pts, loc) {
  const a = pts[loc.i], b = pts[Math.min(pts.length - 1, loc.i + 1)];
  return { x: a.x + (b.x - a.x) * loc.t, z: a.z + (b.z - a.z) * loc.t };
}

/**
 * Sub-polyline between s0 and s1 of `ref` (the centreline whose cumulative lengths are `cum`),
 * evaluated on `pts` which must have the same vertex count (e.g. an offset of ref). Keeps
 * vertex correspondence so curb/property lines sliced with the same parameters stay aligned.
 */
export function slicePolyline(pts, cum, s0, s1) {
  const a = locate(cum, s0), b = locate(cum, s1);
  const out = [lerpAt(pts, a)];
  for (let i = a.i + 1; i <= b.i; i++) {
    const p = pts[i];
    const last = out[out.length - 1];
    if (Math.hypot(p.x - last.x, p.z - last.z) > 0.05) out.push({ x: p.x, z: p.z });
  }
  const e = lerpAt(pts, b);
  const last = out[out.length - 1];
  if (Math.hypot(e.x - last.x, e.z - last.z) > 0.05 || out.length === 1) out.push(e);
  return out;
}

/** Offset a polyline sideways by d (positive = to the right when walking along it, i.e. +x for a north-going line). */
export function offsetPolyline(pts, d) {
  const out = [];
  for (let i = 0; i < pts.length; i++) {
    const p = pts[i];
    const a = pts[Math.max(0, i - 1)], b = pts[Math.min(pts.length - 1, i + 1)];
    let tx = b.x - a.x, tz = b.z - a.z;
    const L = Math.hypot(tx, tz) || 1;
    tx /= L;
    tz /= L;
    // right normal of tangent (tx,tz) in x/z plane with -z north: (-tz, tx)
    out.push({ x: p.x - tz * d, z: p.z + tx * d });
  }
  return out;
}

/** True mitred offset (constant distance from every segment), miter length limited to `limit` x d. */
export function offsetPolylineMiter(pts, d, limit = 3) {
  const n = pts.length;
  const out = new Array(n);
  const segN = [];
  for (let i = 0; i < n - 1; i++) {
    const dx = pts[i + 1].x - pts[i].x, dz = pts[i + 1].z - pts[i].z;
    const L = Math.hypot(dx, dz) || 1;
    segN.push({ x: -dz / L, z: dx / L });
  }
  for (let i = 0; i < n; i++) {
    const n0 = segN[Math.max(0, i - 1)], n1 = segN[Math.min(n - 2, i)];
    let mx = n0.x + n1.x, mz = n0.z + n1.z;
    const ml = Math.hypot(mx, mz);
    if (ml < 1e-6) {
      mx = n1.x;
      mz = n1.z;
    } else {
      mx /= ml;
      mz /= ml;
    }
    const cos = mx * n1.x + mz * n1.z;
    const k = Math.min(limit, 1 / Math.max(1e-3, cos));
    out[i] = { x: pts[i].x + mx * d * k, z: pts[i].z + mz * d * k };
  }
  return out;
}

/** Closest point on a polyline: {d, s, x, z, i, t, tx, tz}. */
export function closestOnPolyline(pts, x, z) {
  let best = { d: Infinity, s: 0, x: 0, z: 0, i: 0, t: 0, tx: 1, tz: 0 };
  let acc = 0;
  for (let i = 1; i < pts.length; i++) {
    const a = pts[i - 1], b = pts[i];
    const L = Math.hypot(b.x - a.x, b.z - a.z);
    const r = distToSegment(x, z, a.x, a.z, b.x, b.z);
    if (r.d < best.d) best = { d: r.d, s: acc + r.t * L, x: r.x, z: r.z, i: i - 1, t: r.t, tx: (b.x - a.x) / (L || 1), tz: (b.z - a.z) / (L || 1) };
    acc += L;
  }
  return best;
}

/**
 * closestOnPolyline() without allocations: writes {d, s, x, z, i, t, tx, tz} into `out` (same
 * arithmetic, same result). For per-frame queries (ground height on bridges).
 */
export function closestOnPolylineInto(pts, x, z, out) {
  out.d = Infinity;
  out.s = out.x = out.z = out.i = out.t = out.tz = 0;
  out.tx = 1;
  let acc = 0;
  for (let i = 1; i < pts.length; i++) {
    const a = pts[i - 1], b = pts[i];
    const L = Math.hypot(b.x - a.x, b.z - a.z);
    const dx = b.x - a.x, dz = b.z - a.z;
    const l2 = dx * dx + dz * dz || 1e-9;
    let t = ((x - a.x) * dx + (z - a.z) * dz) / l2;
    t = Math.max(0, Math.min(1, t));
    const cx = a.x + t * dx, cz = a.z + t * dz;
    const d = Math.hypot(x - cx, z - cz);
    if (d < out.d) {
      out.d = d;
      out.s = acc + t * L;
      out.x = cx;
      out.z = cz;
      out.i = i - 1;
      out.t = t;
      out.tx = (b.x - a.x) / (L || 1);
      out.tz = (b.z - a.z) / (L || 1);
    }
    acc += L;
  }
  return out;
}

/** Signed side of point relative to polyline at closest point: + = right of direction. */
export function sideOfPolyline(pts, x, z) {
  const c = closestOnPolyline(pts, x, z);
  const rx = -c.tz, rz = c.tx;
  return { ...c, side: (x - c.x) * rx + (z - c.z) * rz };
}

/** Remove consecutive near-duplicate points. */
export function dedupe(pts, eps = 0.05) {
  const out = [];
  for (const p of pts) {
    const l = out[out.length - 1];
    if (!l || Math.hypot(p.x - l.x, p.z - l.z) > eps) out.push({ x: p.x, z: p.z });
  }
  return out;
}

/** Polygon-polygon overlap test for convex quads / small polys (SAT on edge normals). */
export function convexOverlap(a, b, margin = 0) {
  for (const poly of [a, b]) {
    for (let i = 0; i < poly.length; i++) {
      const p = poly[i], q = poly[(i + 1) % poly.length];
      const nx = -(q.z - p.z), nz = q.x - p.x;
      let minA = Infinity, maxA = -Infinity, minB = Infinity, maxB = -Infinity;
      for (const v of a) {
        const d = v.x * nx + v.z * nz;
        if (d < minA) minA = d;
        if (d > maxA) maxA = d;
      }
      for (const v of b) {
        const d = v.x * nx + v.z * nz;
        if (d < minB) minB = d;
        if (d > maxB) maxB = d;
      }
      const L = Math.hypot(nx, nz) || 1;
      if (maxA < minB - margin * L || maxB < minA - margin * L) return false;
    }
  }
  return true;
}

/** Distance from a point to a polygon boundary (unsigned). */
export function distToPolyEdge(x, z, poly) {
  let d = Infinity;
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
    const r = distToSegment(x, z, poly[j].x, poly[j].z, poly[i].x, poly[i].z);
    if (r.d < d) d = r.d;
  }
  return d;
}

export function angleOf(dx, dz) {
  return Math.atan2(dz, dx);
}

export function normAngle(a) {
  while (a < 0) a += Math.PI * 2;
  while (a >= Math.PI * 2) a -= Math.PI * 2;
  return a;
}

/**
 * The part of `poly` lying at least d inside its outline, as simple loops (wound like the block
 * outlines, polyArea() < 0; largest first, each at least minArea in area). Worked on an h-metre grid, so notches, spikes and
 * self-touching outlines that defeat an exact offset come out clean; the loops follow the true inset
 * to within about h and stay at least d - h/3 from the outline. A region with a hole in it is left out.
 */
export function insetLoops(poly, d, h = 1.5, minArea = 0) {
  const b = polyBounds(poly);
  const x0 = b.minX + d, z0 = b.minZ + d;
  const nx = Math.floor((b.maxX - d - x0) / h), nz = Math.floor((b.maxZ - d - z0) / h);
  if (nx < 2 || nz < 2) return [];
  // a cell is in when its centre is inside and clears the outline by d + h/sqrt2 (its corners then clear d);
  // one ring of out cells pads the grid
  const W = nx + 2, H = nz + 2, inn = new Uint8Array(W * H);
  const need2 = (d + h * 0.71) ** 2, n = poly.length;
  for (let j = 0; j < nz; j++) {
    const cz = z0 + (j + 0.5) * h;
    for (let i = 0; i < nx; i++) {
      const cx = x0 + (i + 0.5) * h;
      if (!pointInPoly(cx, cz, poly)) continue;
      let ok = true;
      for (let k = 0, m = n - 1; k < n && ok; m = k++) {
        const ax = poly[m].x, az = poly[m].z, dx = poly[k].x - ax, dz = poly[k].z - az;
        const t = Math.max(0, Math.min(1, ((cx - ax) * dx + (cz - az) * dz) / (dx * dx + dz * dz || 1e-9)));
        const ex = ax + t * dx - cx, ez = az + t * dz - cz;
        if (ex * ex + ez * ez < need2) ok = false;
      }
      if (ok) inn[(j + 1) * W + i + 1] = 1;
    }
  }
  return maskLoops(inn, W, H, x0, z0, h, minArea, false);
}

/**
 * Outlines of the in cells of an h-metre grid mask (W x H, row-major, with one ring of out cells
 * padding it; cell (i, j) spans x0 + (i - 1) h .. x0 + i h), as simple loops wound like the block
 * outlines (polyArea() < 0), the stairsteps straightened to within h; largest first, each at least
 * minArea. With allowHoles false a mask with a hole in any region gives none.
 */
export function maskLoops(inn, W, H, x0, z0, h, minArea = 0, allowHoles = true) {
  // boundary sides of the in cells, directed so the in side is on the left; vertex (i, j) -> j*(W+1)+i
  const V = W + 1, out = new Map();
  const add = (a, c) => (out.has(a) ? out.get(a).push(c) : out.set(a, [c]));
  for (let j = 1; j < H - 1; j++) for (let i = 1; i < W - 1; i++) {
    if (!inn[j * W + i]) continue;
    const v00 = j * V + i, v10 = v00 + 1, v01 = v00 + V, v11 = v01 + 1;
    if (!inn[(j - 1) * W + i]) add(v00, v10);
    if (!inn[j * W + i + 1]) add(v10, v11);
    if (!inn[(j + 1) * W + i]) add(v11, v01);
    if (!inn[j * W + i - 1]) add(v01, v00);
  }
  const P = (v) => ({ x: x0 + ((v % V) - 1) * h, z: z0 + (Math.floor(v / V) - 1) * h });
  const loops = [];
  let holes = 0;
  for (const [start, list] of out) {
    while (list.length) {
      // walk one loop; where two in cells touch only at a corner, turn left so each keeps its own loop
      const raw = [start];
      let prev = start, cur = list.pop();
      for (let guard = 0; cur !== start && guard < 1e6; guard++) {
        raw.push(cur);
        const cand = out.get(cur);
        let pick = 0;
        if (cand.length > 1) {
          const ix = (cur % V) - (prev % V), iz = Math.floor(cur / V) - Math.floor(prev / V);
          let best = -Infinity;
          cand.forEach((c, k) => {
            const cr = ix * (Math.floor(c / V) - Math.floor(cur / V)) - iz * ((c % V) - (cur % V));
            if (cr > best) (best = cr), (pick = k);
          });
        }
        prev = cur;
        cur = cand.splice(pick, 1)[0];
      }
      const pts = raw.map(P);
      // the outer loop of a region runs with the in side on its left (polyArea < 0); a hole runs the other way
      if (polyArea(pts) < 0) loops.push(pts);
      else holes++;
    }
  }
  if (holes && !allowHoles) return [];
  // straighten the stairsteps (Douglas-Peucker at h), split at the two points farthest apart
  const dp = (pts, a, c, keep) => {
    let md = 0, mi = -1;
    for (let k = a + 1; k < c; k++) {
      const r = distToSegment(pts[k].x, pts[k].z, pts[a].x, pts[a].z, pts[c].x, pts[c].z).d;
      if (r > md) (md = r), (mi = k);
    }
    if (md > h * 1.02) {
      keep[mi] = 1;
      dp(pts, a, mi, keep);
      dp(pts, mi, c, keep);
    }
  };
  const res = [];
  for (const L of loops) {
    let far = 0, fd = 0;
    for (let k = 1; k < L.length; k++) {
      const r = (L[k].x - L[0].x) ** 2 + (L[k].z - L[0].z) ** 2;
      if (r > fd) (fd = r), (far = k);
    }
    const pts = [...L, L[0]], keep = new Uint8Array(pts.length);
    keep[0] = keep[far] = 1;
    dp(pts, 0, far, keep);
    dp(pts, far, pts.length - 1, keep);
    const q = L.filter((_, k) => keep[k]);
    if (q.length >= 3 && -polyArea(q) >= minArea) res.push(q);
  }
  return res.sort((p, q) => polyArea(p) - polyArea(q));
}
