import * as THREE from 'three';

// Small geometry builder for the transit meshes: triangles with position / normal / uv / colour plus
// optional custom vec4 attributes, flat-shaded quads or smooth lofts, boxes, cylinders and tubes.
// Everything is built once at load and merged into a few draw calls.

const _a = new THREE.Vector3(), _b = new THREE.Vector3(), _n = new THREE.Vector3();

export class Geo {
  constructor(extra = []) {
    this.p = [];
    this.n = [];
    this.uv = [];
    this.c = [];
    this.extra = extra; // names of vec4 attributes
    this.x = Object.fromEntries(extra.map((k) => [k, []]));
    this.idx = [];
    this.col = [1, 1, 1];
    this.ex = Object.fromEntries(extra.map((k) => [k, [0, 0, 0, 0]]));
    this.xf = null; // optional Matrix4 applied to emitted vertices
    this.nxf = null;
  }
  get count() {
    return this.p.length / 3;
  }
  color(r, g, b) {
    this.col = Array.isArray(r) ? r : [r, g, b];
    return this;
  }
  set(name, v) {
    this.ex[name] = v;
    return this;
  }
  transform(m) {
    this.xf = m;
    this.nxf = m ? new THREE.Matrix3().getNormalMatrix(m) : null;
    return this;
  }
  /** Add one vertex; returns its index. */
  v(x, y, z, nx, ny, nz, u = 0, w = 0) {
    if (this.xf) {
      _a.set(x, y, z).applyMatrix4(this.xf);
      _n.set(nx, ny, nz).applyMatrix3(this.nxf).normalize();
      x = _a.x; y = _a.y; z = _a.z;
      nx = _n.x; ny = _n.y; nz = _n.z;
    }
    this.p.push(x, y, z);
    this.n.push(nx, ny, nz);
    this.uv.push(u, w);
    this.c.push(this.col[0], this.col[1], this.col[2]);
    for (const k of this.extra) this.x[k].push(...this.ex[k]);
    return this.p.length / 3 - 1;
  }
  tri(a, b, c) {
    this.idx.push(a, b, c);
  }
  /** Flat quad a-b-c-d (counter-clockwise seen from the front). uvs optional [[u,v] x4]. */
  quad(A, B, C, D, uvs = null) {
    _a.set(B[0] - A[0], B[1] - A[1], B[2] - A[2]);
    _b.set(D[0] - A[0], D[1] - A[1], D[2] - A[2]);
    _n.crossVectors(_a, _b);
    if (_n.lengthSq() < 1e-12) {
      _a.set(C[0] - B[0], C[1] - B[1], C[2] - B[2]);
      _b.set(D[0] - B[0], D[1] - B[1], D[2] - B[2]);
      _n.crossVectors(_b, _a);
    }
    _n.normalize();
    const nx = _n.x, ny = _n.y, nz = _n.z;
    const U = uvs || [[0, 0], [1, 0], [1, 1], [0, 1]];
    const i0 = this.v(A[0], A[1], A[2], nx, ny, nz, U[0][0], U[0][1]);
    const i1 = this.v(B[0], B[1], B[2], nx, ny, nz, U[1][0], U[1][1]);
    const i2 = this.v(C[0], C[1], C[2], nx, ny, nz, U[2][0], U[2][1]);
    const i3 = this.v(D[0], D[1], D[2], nx, ny, nz, U[3][0], U[3][1]);
    this.idx.push(i0, i1, i2, i0, i2, i3);
  }
  /**
   * Quad with per-vertex normals (arrays [x,y,z]); winding is chosen so the face points along the
   * supplied normals, whatever order the corners come in.
   */
  quadN(A, B, C, D, NA, NB = NA, NC = NA, ND = NA, uvs = null) {
    _a.set(B[0] - A[0], B[1] - A[1], B[2] - A[2]);
    _b.set(D[0] - A[0], D[1] - A[1], D[2] - A[2]);
    _n.crossVectors(_a, _b);
    if (_n.lengthSq() < 1e-14) {
      _a.set(C[0] - B[0], C[1] - B[1], C[2] - B[2]);
      _b.set(A[0] - B[0], A[1] - B[1], A[2] - B[2]);
      _n.crossVectors(_a, _b);
    }
    const sx = NA[0] + NB[0] + NC[0] + ND[0], sy = NA[1] + NB[1] + NC[1] + ND[1], sz = NA[2] + NB[2] + NC[2] + ND[2];
    const U = uvs || [[0, 0], [1, 0], [1, 1], [0, 1]];
    const i0 = this.v(A[0], A[1], A[2], NA[0], NA[1], NA[2], U[0][0], U[0][1]);
    const i1 = this.v(B[0], B[1], B[2], NB[0], NB[1], NB[2], U[1][0], U[1][1]);
    const i2 = this.v(C[0], C[1], C[2], NC[0], NC[1], NC[2], U[2][0], U[2][1]);
    const i3 = this.v(D[0], D[1], D[2], ND[0], ND[1], ND[2], U[3][0], U[3][1]);
    if (_n.x * sx + _n.y * sy + _n.z * sz >= 0) this.idx.push(i0, i1, i2, i0, i2, i3);
    else this.idx.push(i0, i2, i1, i0, i3, i2);
  }
  /**
   * Grid surface P[i][j] (rows i, columns j) with smooth normals oriented away from `inside`
   * ([x,y,z]); cell(i, j) -> false skips a cell, or a function that sets attributes before it.
   */
  grid(P, inside, cell = null, uvFn = null) {
    const R = P.length, N = P[0].length;
    const nrm = [];
    for (let i = 0; i < R; i++) {
      nrm.push([]);
      for (let j = 0; j < N; j++) {
        const a = P[i][Math.max(0, j - 1)], b = P[i][Math.min(N - 1, j + 1)];
        const c = P[Math.max(0, i - 1)][j], d = P[Math.min(R - 1, i + 1)][j];
        _a.set(b[0] - a[0], b[1] - a[1], b[2] - a[2]);
        _b.set(d[0] - c[0], d[1] - c[1], d[2] - c[2]);
        _n.crossVectors(_a, _b);
        if (_n.lengthSq() < 1e-14) _n.set(P[i][j][0] - inside[0], P[i][j][1] - inside[1], P[i][j][2] - inside[2]);
        _n.normalize();
        const p = P[i][j];
        if (_n.x * (p[0] - inside[0]) + _n.y * (p[1] - inside[1]) + _n.z * (p[2] - inside[2]) < 0) _n.negate();
        nrm[i].push([_n.x, _n.y, _n.z]);
      }
    }
    for (let i = 0; i < R - 1; i++) {
      for (let j = 0; j < N - 1; j++) {
        if (cell) {
          const r = cell(i, j);
          if (r === false) continue;
        }
        const uv = uvFn ? [uvFn(i, j), uvFn(i, j + 1), uvFn(i + 1, j + 1), uvFn(i + 1, j)] : null;
        this.quadN(P[i][j], P[i][j + 1], P[i + 1][j + 1], P[i + 1][j], nrm[i][j], nrm[i][j + 1], nrm[i + 1][j + 1], nrm[i + 1][j], uv);
      }
    }
    return nrm;
  }
  /** Axis-aligned box (before transform) from min to max corner; faces optional mask. */
  box(x0, y0, z0, x1, y1, z1, { skip = '', uvScale = 0 } = {}) {
    const uv = (a, b) => (uvScale ? [[0, 0], [a * uvScale, 0], [a * uvScale, b * uvScale], [0, b * uvScale]] : null);
    const dx = x1 - x0, dy = y1 - y0, dz = z1 - z0;
    if (!skip.includes('+y')) this.quad([x0, y1, z1], [x1, y1, z1], [x1, y1, z0], [x0, y1, z0], uv(dx, dz));
    if (!skip.includes('-y')) this.quad([x0, y0, z0], [x1, y0, z0], [x1, y0, z1], [x0, y0, z1], uv(dx, dz));
    if (!skip.includes('+z')) this.quad([x0, y0, z1], [x1, y0, z1], [x1, y1, z1], [x0, y1, z1], uv(dx, dy));
    if (!skip.includes('-z')) this.quad([x1, y0, z0], [x0, y0, z0], [x0, y1, z0], [x1, y1, z0], uv(dx, dy));
    if (!skip.includes('+x')) this.quad([x1, y0, z1], [x1, y0, z0], [x1, y1, z0], [x1, y1, z1], uv(dz, dy));
    if (!skip.includes('-x')) this.quad([x0, y0, z0], [x0, y0, z1], [x0, y1, z1], [x0, y1, z0], uv(dz, dy));
  }
  /** Cylinder between points a and b (arrays), radius r (or [r0, r1]), n sides; caps: true (both), false, 'a' or 'b' (that end only). */
  cyl(a, b, r, n = 8, caps = true) {
    const r0 = Array.isArray(r) ? r[0] : r, r1 = Array.isArray(r) ? r[1] : r;
    const ax = new THREE.Vector3(b[0] - a[0], b[1] - a[1], b[2] - a[2]);
    const L = ax.length();
    if (L < 1e-5) return;
    ax.divideScalar(L);
    const t = Math.abs(ax.y) < 0.9 ? new THREE.Vector3(0, 1, 0) : new THREE.Vector3(1, 0, 0);
    const u = new THREE.Vector3().crossVectors(ax, t).normalize();
    const w = new THREE.Vector3().crossVectors(ax, u).normalize();
    const base = this.count;
    for (let i = 0; i <= n; i++) {
      const th = (i / n) * Math.PI * 2;
      const cx = Math.cos(th), sx = Math.sin(th);
      const nx = u.x * cx + w.x * sx, ny = u.y * cx + w.y * sx, nz = u.z * cx + w.z * sx;
      this.v(a[0] + nx * r0, a[1] + ny * r0, a[2] + nz * r0, nx, ny, nz, i / n, 0);
      this.v(b[0] + nx * r1, b[1] + ny * r1, b[2] + nz * r1, nx, ny, nz, i / n, L);
    }
    for (let i = 0; i < n; i++) {
      const k = base + i * 2;
      this.idx.push(k, k + 2, k + 1, k + 1, k + 2, k + 3);
    }
    if (caps) {
      for (const [P, rr, s] of [[a, r0, -1], [b, r1, 1]]) {
        if ((caps === 'a' && s > 0) || (caps === 'b' && s < 0)) continue;
        const c0 = this.v(P[0], P[1], P[2], ax.x * s, ax.y * s, ax.z * s, 0.5, 0.5);
        for (let i = 0; i < n; i++) {
          const t0 = (i / n) * Math.PI * 2, t1 = ((i + 1) / n) * Math.PI * 2;
          const p0 = [P[0] + (u.x * Math.cos(t0) + w.x * Math.sin(t0)) * rr, P[1] + (u.y * Math.cos(t0) + w.y * Math.sin(t0)) * rr, P[2] + (u.z * Math.cos(t0) + w.z * Math.sin(t0)) * rr];
          const p1 = [P[0] + (u.x * Math.cos(t1) + w.x * Math.sin(t1)) * rr, P[1] + (u.y * Math.cos(t1) + w.y * Math.sin(t1)) * rr, P[2] + (u.z * Math.cos(t1) + w.z * Math.sin(t1)) * rr];
          const i0 = this.v(p0[0], p0[1], p0[2], ax.x * s, ax.y * s, ax.z * s);
          const i1 = this.v(p1[0], p1[1], p1[2], ax.x * s, ax.y * s, ax.z * s);
          if (s > 0) this.idx.push(c0, i0, i1);
          else this.idx.push(c0, i1, i0);
        }
      }
    }
  }
  /**
   * Smooth loft: rings = [[ [x,y,z], ... ], ...] (same count per ring). Normals from neighbours.
   * closed: ring wraps. uvFn(i, j) -> [u, v].
   */
  loft(rings, { closed = false, uvFn = null, flip = false } = {}) {
    const R = rings.length, N = rings[0].length;
    const base = this.count;
    const P = (i, j) => rings[Math.max(0, Math.min(R - 1, i))][closed ? (j + N) % N : Math.max(0, Math.min(N - 1, j))];
    for (let i = 0; i < R; i++) {
      for (let j = 0; j < N; j++) {
        const a = P(i, j - 1), b = P(i, j + 1), c = P(i - 1, j), d = P(i + 1, j);
        _a.set(b[0] - a[0], b[1] - a[1], b[2] - a[2]);
        _b.set(d[0] - c[0], d[1] - c[1], d[2] - c[2]);
        _n.crossVectors(_a, _b).normalize();
        if (flip) _n.negate();
        const uv = uvFn ? uvFn(i, j) : [i / (R - 1), j / (N - 1)];
        const p = rings[i][j];
        this.v(p[0], p[1], p[2], _n.x, _n.y, _n.z, uv[0], uv[1]);
      }
    }
    const M = closed ? N : N - 1;
    for (let i = 0; i < R - 1; i++) {
      for (let j = 0; j < M; j++) {
        const a = base + i * N + j, b = base + i * N + ((j + 1) % N), c = base + (i + 1) * N + ((j + 1) % N), d = base + (i + 1) * N + j;
        // vertex normal = d(ring) x d(loft); triangles wound to match (flip reverses both)
        if (flip) this.idx.push(a, c, b, a, d, c);
        else this.idx.push(a, b, c, a, c, d);
      }
    }
  }
  /** Append another Geo (same attribute layout). */
  merge(o) {
    const off = this.count;
    const app = (dst, src) => {
      for (let i = 0; i < src.length; i++) dst.push(src[i]);
    };
    app(this.p, o.p);
    app(this.n, o.n);
    app(this.uv, o.uv);
    app(this.c, o.c);
    for (const k of this.extra) app(this.x[k], o.x[k] || new Array((o.p.length / 3) * 4).fill(0));
    for (const i of o.idx) this.idx.push(i + off);
  }
  /**
   * perf s9: empty the vertex lists once the geometry is built (the meshes hold Float32 copies). The
   * line batches stay reachable through the builders' closures after load, and their number lists were
   * the largest item of the live JS heap (~60 MB, 2.8 M boxed numbers), which the full collections of
   * play mark and compact. Only for a Geo that is built for the last time.
   */
  release() {
    this.p = [];
    this.n = [];
    this.uv = [];
    this.c = [];
    this.idx = [];
    for (const k of this.extra) this.x[k] = [];
  }
  build() {
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(this.p, 3));
    g.setAttribute('normal', new THREE.Float32BufferAttribute(this.n, 3));
    g.setAttribute('uv', new THREE.Float32BufferAttribute(this.uv, 2));
    g.setAttribute('color', new THREE.Float32BufferAttribute(this.c, 3));
    for (const k of this.extra) g.setAttribute(k, new THREE.Float32BufferAttribute(this.x[k], 4));
    const n = this.p.length / 3;
    g.setIndex(n > 65535 ? new THREE.Uint32BufferAttribute(this.idx, 1) : new THREE.Uint16BufferAttribute(this.idx, 1));
    g.computeBoundingSphere();
    g.computeBoundingBox();
    return g;
  }
  /**
   * Split into square ground cells (by triangle centroid) so long lines are frustum-culled piece by
   * piece: [{ geo, cx, cz }] (one geometry per occupied cell).
   */
  buildChunks(cell) {
    const P = this.p, I = this.idx;
    const cells = new Map();
    for (let t = 0; t < I.length; t += 3) {
      const a = I[t] * 3, b = I[t + 1] * 3, c = I[t + 2] * 3;
      const kx = Math.floor((P[a] + P[b] + P[c]) / 3 / cell), kz = Math.floor((P[a + 2] + P[b + 2] + P[c + 2]) / 3 / cell);
      const key = `${kx},${kz}`;
      let e = cells.get(key);
      if (!e) cells.set(key, (e = { kx, kz, tris: [] }));
      e.tris.push(t);
    }
    if (cells.size <= 1) return this.count ? [{ geo: this.build(), cx: 0, cz: 0 }] : [];
    const out = [];
    for (const e of cells.values()) {
      const sub = new Geo(this.extra);
      const map = new Map();
      const vtx = (i) => {
        let j = map.get(i);
        if (j !== undefined) return j;
        j = sub.p.length / 3;
        map.set(i, j);
        sub.p.push(P[i * 3], P[i * 3 + 1], P[i * 3 + 2]);
        sub.n.push(this.n[i * 3], this.n[i * 3 + 1], this.n[i * 3 + 2]);
        sub.uv.push(this.uv[i * 2], this.uv[i * 2 + 1]);
        sub.c.push(this.c[i * 3], this.c[i * 3 + 1], this.c[i * 3 + 2]);
        for (const k of this.extra) for (let q = 0; q < 4; q++) sub.x[k].push(this.x[k][i * 4 + q]);
        return j;
      };
      for (const t of e.tris) sub.idx.push(vtx(I[t]), vtx(I[t + 1]), vtx(I[t + 2]));
      out.push({ geo: sub.build(), cx: (e.kx + 0.5) * cell, cz: (e.kz + 0.5) * cell });
    }
    return out;
  }
}
