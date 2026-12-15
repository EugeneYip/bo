import * as THREE from 'three';

// Compact, growable geometry accumulators used by the building generator.
//
// Three buffer kinds, one per building material:
//   FacadeBuffer  masonry, trim, roofs, metalwork (texture-array PBR material)
//   WindowBuffer  glazing with interior mapping (window shader)
//   SignBuffer    signage / awnings / lamps (canvas atlas, emissive at night)
//
// Everything is authored in a facade-local Frame: x runs along the facade (left -> right as seen
// from the street), y is up, z points out of the wall toward the street. Frame.p() maps to world.

class Grow {
  constructor(Type, n = 4096) {
    this.T = Type;
    this.a = new Type(n);
    this.n = 0;
  }
  reserve(k) {
    if (this.n + k <= this.a.length) return;
    let m = this.a.length * 2;
    while (m < this.n + k) m *= 2;
    const b = new this.T(m);
    b.set(this.a.subarray(0, this.n));
    this.a = b;
  }
  out() {
    return this.a.slice(0, this.n);
  }
}

export class Frame {
  /** origin (ox, oy, oz) at the bottom-left of the facade plane, R = unit along facade, N = outward normal. */
  constructor(ox, oy, oz, rx, rz, nx, nz) {
    this.ox = ox;
    this.oy = oy;
    this.oz = oz;
    this.rx = rx;
    this.rz = rz;
    this.nx = nx;
    this.nz = nz;
  }
  static fromNormal(ox, oy, oz, nx, nz) {
    // R = Y x N so that x runs left->right when looking at the facade from outside
    return new Frame(ox, oy, oz, nz, -nx, nx, nz);
  }
  /** local -> world, written into out[o..o+2] */
  px(x, z) {
    return this.ox + this.rx * x + this.nx * z;
  }
  pz(x, z) {
    return this.oz + this.rz * x + this.nz * z;
  }
  /** sub-frame translated by local (x, y, z) and rotated by `ang` around Y (positive = facade turns to face left). */
  sub(x, y, z, ang = 0) {
    const c = Math.cos(ang), s = Math.sin(ang);
    // rotate local axes: R' = R*c + N*s ; N' = -R*s + N*c
    const rx = this.rx * c + this.nx * s, rz = this.rz * c + this.nz * s;
    const nx = -this.rx * s + this.nx * c, nz = -this.rz * s + this.nz * c;
    return new Frame(this.px(x, z), this.oy + y, this.pz(x, z), rx, rz, nx, nz);
  }
  /** side / back frames of a box footprint x∈[0,w], z∈[-d,0] */
  back(w, d) {
    return new Frame(this.px(w, -d), this.oy, this.pz(w, -d), -this.rx, -this.rz, -this.nx, -this.nz);
  }
  left(w, d) {
    return new Frame(this.px(0, -d), this.oy, this.pz(0, -d), this.nx, this.nz, -this.rx, -this.rz);
  }
  right(w, d) {
    return new Frame(this.px(w, 0), this.oy, this.pz(w, 0), -this.nx, -this.nz, this.rx, this.rz);
  }
}

/** Material state for facade geometry. tint is linear RGB multiplier (0..2). */
export function mat(layer, tint, opts = {}) {
  return { layer, r: tint[0], g: tint[1], b: tint[2], rec: opts.rec || 0, grime: opts.grime ?? 0.5, ao: opts.ao ?? 1 };
}
export function withAO(m, ao) {
  if (!m._ao) m._ao = new Map();
  const k = Math.round(ao * 20);
  let v = m._ao.get(k);
  if (!v) {
    v = { ...m, ao: m.ao * (k / 20), _ao: null };
    m._ao.set(k, v);
  }
  return v;
}

const clamp255 = (v) => (v < 0 ? 0 : v > 255 ? 255 : v | 0);

class BaseBuffer {
  constructor(n) {
    this.pos = new Grow(Float32Array, n * 3);
    this.nrm = new Grow(Int8Array, n * 3);
    this.uv = new Grow(Float32Array, n * 2);
    this.cellA = new Grow(Uint16Array, n);
    this.idx = new Grow(Uint32Array, n * 2);
    this.cell = 0;
  }
  get vcount() {
    return this.pos.n / 3;
  }
  get tris() {
    return this.idx.n / 3;
  }
  _v(x, y, z, nx, ny, nz, u, v) {
    const p = this.pos, q = this.nrm, t = this.uv;
    p.a[p.n++] = x;
    p.a[p.n++] = y;
    p.a[p.n++] = z;
    q.a[q.n++] = Math.round(nx * 127);
    q.a[q.n++] = Math.round(ny * 127);
    q.a[q.n++] = Math.round(nz * 127);
    t.a[t.n++] = u;
    t.a[t.n++] = v;
    this.cellA.a[this.cellA.n++] = this.cell;
  }
  _reserve(k) {
    this.pos.reserve(k * 3);
    this.nrm.reserve(k * 3);
    this.uv.reserve(k * 2);
    this.cellA.reserve(k);
    this._reserveExtra(k);
  }
  _reserveExtra() {}
  _quadIdx(b) {
    const I = this.idx;
    I.reserve(6);
    I.a[I.n++] = b;
    I.a[I.n++] = b + 1;
    I.a[I.n++] = b + 2;
    I.a[I.n++] = b;
    I.a[I.n++] = b + 2;
    I.a[I.n++] = b + 3;
  }
  baseGeometry() {
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.BufferAttribute(this.pos.out(), 3));
    g.setAttribute('normal', new THREE.BufferAttribute(this.nrm.out(), 3, true));
    g.setAttribute('uv', new THREE.BufferAttribute(this.uv.out(), 2));
    g.setAttribute('aCell', new THREE.BufferAttribute(this.cellA.out(), 1));
    g.setIndex(new THREE.BufferAttribute(this.idx.out(), 1));
    setBounds(g, true);
    return g;
  }
}

// ---------------------------------------------------------------------------------------------
export class FacadeBuffer extends BaseBuffer {
  constructor(n = 8192) {
    super(n);
    this.col = new Grow(Uint8Array, n * 3);
    this.mat = new Grow(Uint8Array, n * 4);
    // per building: its roof line (0.6 m steps) and an identity hash, so weathering can follow the
    // height of the wall and two buildings in the same stone never weather alike
    this.bld = new Grow(Uint8Array, n * 2);
    this.topQ = 0;
    this.bidQ = 0;
  }
  /** Set the building that following vertices belong to (top: roof line above its base, id: 0..1). */
  setBuilding(top, id) {
    this.topQ = clamp255(top / 0.6);
    this.bidQ = clamp255(id * 255);
  }
  _reserveExtra(k) {
    this.col.reserve(k * 3);
    this.mat.reserve(k * 4);
    this.bld.reserve(k * 2);
  }
  _m(m) {
    const c = this.col, a = this.mat, d = this.bld;
    c.a[c.n++] = clamp255(m.r * 127.5);
    c.a[c.n++] = clamp255(m.g * 127.5);
    c.a[c.n++] = clamp255(m.b * 127.5);
    a.a[a.n++] = m.layer;
    a.a[a.n++] = clamp255(m.rec * 255);
    a.a[a.n++] = clamp255(m.ao * 255);
    a.a[a.n++] = clamp255(m.grime * 255);
    d.a[d.n++] = this.topQ;
    d.a[d.n++] = this.bidQ;
  }
  /** Raw world-space quad. P = [x0,y0,z0, x1,y1,z1, x2,y2,z2, x3,y3,z3] CCW seen from the front. */
  quadW(P, nx, ny, nz, U, m) {
    this._reserve(4);
    const b = this.vcount;
    for (let i = 0; i < 4; i++) {
      this._v(P[i * 3], P[i * 3 + 1], P[i * 3 + 2], nx, ny, nz, U[i * 2], U[i * 2 + 1]);
      this._m(m);
    }
    this._quadIdx(b);
  }
  triW(P, nx, ny, nz, U, m) {
    this._reserve(3);
    const b = this.vcount;
    for (let i = 0; i < 3; i++) {
      this._v(P[i * 3], P[i * 3 + 1], P[i * 3 + 2], nx, ny, nz, U[i * 2], U[i * 2 + 1]);
      this._m(m);
    }
    const I = this.idx;
    I.reserve(3);
    I.a[I.n++] = b;
    I.a[I.n++] = b + 1;
    I.a[I.n++] = b + 2;
  }
  /** Rectangle in the frame plane z (facing +z), x0..x1, y0..y1. uv in metres (+ offsets). */
  rect(F, x0, x1, y0, y1, z, m, uo = 0, vo = 0) {
    if (x1 - x0 < 1e-4 || y1 - y0 < 1e-4) return;
    const P = _P;
    const ax = F.px(x0, z), az = F.pz(x0, z), bx = F.px(x1, z), bz = F.pz(x1, z);
    const ya = F.oy + y0, yb = F.oy + y1;
    P[0] = ax; P[1] = ya; P[2] = az;
    P[3] = bx; P[4] = ya; P[5] = bz;
    P[6] = bx; P[7] = yb; P[8] = bz;
    P[9] = ax; P[10] = yb; P[11] = az;
    const U = _U;
    U[0] = x0 + uo; U[1] = y0 + vo; U[2] = x1 + uo; U[3] = y0 + vo; U[4] = x1 + uo; U[5] = y1 + vo; U[6] = x0 + uo; U[7] = y1 + vo;
    this.quadW(P, F.nx, 0, F.nz, U, m);
  }
  /** rect() whose top edge carries grime `gTop` (> 0.75 = rain-drip zone in the facade shader). */
  rectDrip(F, x0, x1, y0, y1, z, m, uo = 0, gTop = 1) {
    if (x1 - x0 < 1e-4 || y1 - y0 < 1e-4) return;
    const b = this.vcount;
    this.rect(F, x0, x1, y0, y1, z, m, uo);
    const a = this.mat.a, g = clamp255(gTop * 255);
    a[(b + 2) * 4 + 3] = g;
    a[(b + 3) * 4 + 3] = g;
  }
  /** Generic local quad (4 local points [x,y,z]) with explicit local normal. */
  quadL(F, pts, n, m, U) {
    const P = _P;
    for (let i = 0; i < 4; i++) {
      const q = pts[i], x = q[0], y = q[1], z = q[2];
      P[i * 3] = F.px(x, z);
      P[i * 3 + 1] = F.oy + y;
      P[i * 3 + 2] = F.pz(x, z);
    }
    const nx = F.rx * n[0] + F.nx * n[2], nz = F.rz * n[0] + F.nz * n[2];
    this.quadW(P, nx, n[1], nz, U, m);
  }
  triL(F, pts, n, m, U) {
    const P = _P;
    for (let i = 0; i < 3; i++) {
      const q = pts[i], x = q[0], y = q[1], z = q[2];
      P[i * 3] = F.px(x, z);
      P[i * 3 + 1] = F.oy + y;
      P[i * 3 + 2] = F.pz(x, z);
    }
    const nx = F.rx * n[0] + F.nx * n[2], nz = F.rz * n[0] + F.nz * n[2];
    this.triW(P, nx, n[1], nz, U, m);
  }
  /** Axis-aligned (in frame) box. faces bitmask: 1 +x, 2 -x, 4 +y, 8 -y, 16 +z, 32 -z. */
  box(F, x0, x1, y0, y1, z0, z1, m, faces = 63, uo = 0) {
    if (x1 <= x0 || y1 <= y0 || z1 <= z0) return;
    const U = _U;
    if (faces & 16) {
      U[0] = x0 + uo; U[1] = y0; U[2] = x1 + uo; U[3] = y0; U[4] = x1 + uo; U[5] = y1; U[6] = x0 + uo; U[7] = y1;
      this.quadL(F, q4(x0, y0, z1, x1, y0, z1, x1, y1, z1, x0, y1, z1), n3(0, 0, 1), m, U);
    }
    if (faces & 32) {
      U[0] = -x1; U[1] = y0; U[2] = -x0; U[3] = y0; U[4] = -x0; U[5] = y1; U[6] = -x1; U[7] = y1;
      this.quadL(F, q4(x1, y0, z0, x0, y0, z0, x0, y1, z0, x1, y1, z0), n3(0, 0, -1), m, U);
    }
    if (faces & 1) {
      U[0] = -z1; U[1] = y0; U[2] = -z0; U[3] = y0; U[4] = -z0; U[5] = y1; U[6] = -z1; U[7] = y1;
      this.quadL(F, q4(x1, y0, z1, x1, y0, z0, x1, y1, z0, x1, y1, z1), n3(1, 0, 0), m, U);
    }
    if (faces & 2) {
      U[0] = z0; U[1] = y0; U[2] = z1; U[3] = y0; U[4] = z1; U[5] = y1; U[6] = z0; U[7] = y1;
      this.quadL(F, q4(x0, y0, z0, x0, y0, z1, x0, y1, z1, x0, y1, z0), n3(-1, 0, 0), m, U);
    }
    if (faces & 4) {
      U[0] = x0 + uo; U[1] = -z1; U[2] = x1 + uo; U[3] = -z1; U[4] = x1 + uo; U[5] = -z0; U[6] = x0 + uo; U[7] = -z0;
      this.quadL(F, q4(x0, y1, z1, x1, y1, z1, x1, y1, z0, x0, y1, z0), n3(0, 1, 0), m, U);
    }
    if (faces & 8) {
      U[0] = x0; U[1] = z0; U[2] = x1; U[3] = z0; U[4] = x1; U[5] = z1; U[6] = x0; U[7] = z1;
      this.quadL(F, q4(x0, y0, z0, x1, y0, z0, x1, y0, z1, x0, y0, z1), n3(0, -1, 0), m, U);
    }
  }
  /**
   * Extrude a molding profile along x0..x1. profile = [[z, y], ...] starting at the wall (z≈0),
   * running outward/upward and returning to the wall. caps: bit 1 = left cap, bit 2 = right cap.
   */
  profile(F, x0, x1, prof, m, caps = 3, mL = 0, mR = 0) {
    let vacc = 0;
    const U = _U;
    // mL / mR: mitre that end for an outside corner (each point runs on by its own projection), so a
    // cornice turning round the corner meets its return on the diagonal instead of stopping short
    for (let i = 0; i < prof.length - 1; i++) {
      const pa = prof[i], pb = prof[i + 1], za = pa[0], ya = pa[1], zb = pb[0], yb = pb[1];
      const dz = zb - za, dy = yb - ya;
      const L = Math.hypot(dz, dy);
      if (L < 1e-5) continue;
      const nz = dy / L, ny = -dz / L;
      U[0] = x0; U[1] = vacc; U[2] = x1; U[3] = vacc; U[4] = x1; U[5] = vacc + L; U[6] = x0; U[7] = vacc + L;
      this.quadL(F, q4(x0 - mL * za, ya, za, x1 + mR * za, ya, za, x1 + mR * zb, yb, zb, x0 - mL * zb, yb, zb), n3(0, ny, nz), m, U);
      vacc += L;
    }
    if (mL) caps &= ~1;
    if (mR) caps &= ~2;
    if (!caps) return;
    const contour = prof.map(([z, y]) => new THREE.Vector2(z, y));
    let tris;
    try {
      tris = THREE.ShapeUtils.triangulateShape(contour, []);
    } catch {
      return;
    }
    for (const [a, b, c] of tris) {
      const A = prof[a], B = prof[b], C = prof[c];
      // seen from -x the (z, y) plane appears with z to the right: positive-area triangles face -x
      const s = (B[0] - A[0]) * (C[1] - A[1]) - (C[0] - A[0]) * (B[1] - A[1]);
      if (Math.abs(s) < 1e-9) continue;
      if (caps & 1) {
        const o1 = s > 0 ? B : C, o2 = s > 0 ? C : B;
        this.triL(F, t3(x0, A, o1, o2), n3(-1, 0, 0), m, u6(A[0], A[1], o1[0], o1[1], o2[0], o2[1]));
      }
      if (caps & 2) {
        const o1 = s > 0 ? C : B, o2 = s > 0 ? B : C;
        this.triL(F, t3(x1, A, o1, o2), n3(1, 0, 0), m, u6(-A[0], A[1], -o1[0], o1[1], -o2[0], o2[1]));
      }
    }
  }
  /** Vertical n-gon prism (cylinder approximation) centered at local (cx, cz). */
  cylinder(F, cx, cz, r, y0, y1, m, seg = 8, top = true) {
    const U = _U;
    const circ = 2 * Math.PI * r;
    for (let i = 0; i < seg; i++) {
      const a0 = (i / seg) * Math.PI * 2, a1 = ((i + 1) / seg) * Math.PI * 2;
      const x0 = cx + Math.cos(a0) * r, z0 = cz + Math.sin(a0) * r;
      const x1 = cx + Math.cos(a1) * r, z1 = cz + Math.sin(a1) * r;
      const am = (a0 + a1) / 2;
      const u0 = (i / seg) * circ, u1 = ((i + 1) / seg) * circ;
      U[0] = u0; U[1] = y0; U[2] = u1; U[3] = y0; U[4] = u1; U[5] = y1; U[6] = u0; U[7] = y1;
      // CCW from outside: going from a1 to a0 when viewed from outside with this axis convention
      this.quadL(F, [[x1, y0, z1], [x0, y0, z0], [x0, y1, z0], [x1, y1, z1]], [Math.cos(am), 0, Math.sin(am)], m, [u1, y0, u0, y0, u0, y1, u1, y1]);
    }
    if (top) {
      for (let i = 0; i < seg; i++) {
        const a0 = (i / seg) * Math.PI * 2, a1 = ((i + 1) / seg) * Math.PI * 2;
        const p0 = [cx + Math.cos(a0) * r, y1, cz + Math.sin(a0) * r];
        const p1 = [cx + Math.cos(a1) * r, y1, cz + Math.sin(a1) * r];
        this.triL(F, [[cx, y1, cz], p1, p0], [0, 1, 0], m, [cx, -cz, p1[0], -p1[2], p0[0], -p0[2]]);
      }
    }
  }
  /** Cone / pyramid cap (e.g. water tank roof). */
  cone(F, cx, cz, r, y0, y1, m, seg = 8) {
    for (let i = 0; i < seg; i++) {
      const a0 = (i / seg) * Math.PI * 2, a1 = ((i + 1) / seg) * Math.PI * 2;
      const am = (a0 + a1) / 2;
      const slope = r / (y1 - y0);
      const n = [Math.cos(am), slope, Math.sin(am)];
      const L = Math.hypot(n[0], n[1], n[2]);
      this.triL(
        F,
        [[cx + Math.cos(a1) * r, y0, cz + Math.sin(a1) * r], [cx + Math.cos(a0) * r, y0, cz + Math.sin(a0) * r], [cx, y1, cz]],
        [n[0] / L, n[1] / L, n[2] / L],
        m,
        [a1 * r, 0, a0 * r, 0, am * r, y1 - y0],
      );
    }
  }
  geometry() {
    const g = this.baseGeometry();
    g.setAttribute('color', new THREE.BufferAttribute(this.col.out(), 3, true));
    g.setAttribute('aMat', new THREE.BufferAttribute(this.mat.out(), 4, false));
    g.setAttribute('aBld', new THREE.BufferAttribute(this.bld.out(), 2, false));
    return g;
  }
}

// ---------------------------------------------------------------------------------------------
/**
 * Window glazing. Each quad carries a "grid" (cell size, window size within the cell) so a single
 * quad can represent one window (LOD0) or a whole row/facade of windows (LOD1, cells outside the
 * window rectangle are discarded in the shader).
 *   grid = [cellW, cellH, winW, winH]
 *   win  = [sillY, seed, kind, flags]
 *   win2 = [horizonY, revealCm + litProbability, roomDepth, curtainProbability (shop glass: 1 + shop type)]
 */
export class WindowBuffer extends BaseBuffer {
  constructor(n = 4096) {
    super(n);
    this.grid = new Grow(Float32Array, n * 4);
    this.win = new Grow(Float32Array, n * 4);
    this.win2 = new Grow(Float32Array, n * 4);
  }
  _reserveExtra(k) {
    this.grid.reserve(k * 4);
    this.win.reserve(k * 4);
    this.win2.reserve(k * 4);
  }
  _a(G, W, W2) {
    const g = this.grid, w = this.win, w2 = this.win2;
    for (let i = 0; i < 4; i++) {
      g.a[g.n++] = G[i];
      w.a[w.n++] = W[i];
      w2.a[w2.n++] = W2[i];
    }
  }
  /** Quad in frame plane z covering x0..x1, y0..y1. (gx, gy) = local position of the grid origin. */
  rect(F, x0, x1, y0, y1, z, gx, gy, G, W, W2) {
    if (x1 - x0 < 1e-3 || y1 - y0 < 1e-3) return;
    this._reserve(4);
    const b = this.vcount;
    const ax = F.px(x0, z), az = F.pz(x0, z), bx = F.px(x1, z), bz = F.pz(x1, z);
    const ya = F.oy + y0, yb = F.oy + y1;
    const nx = F.nx, nz = F.nz;
    this._v(ax, ya, az, nx, 0, nz, x0 - gx, y0 - gy);
    this._a(G, W, W2);
    this._v(bx, ya, bz, nx, 0, nz, x1 - gx, y0 - gy);
    this._a(G, W, W2);
    this._v(bx, yb, bz, nx, 0, nz, x1 - gx, y1 - gy);
    this._a(G, W, W2);
    this._v(ax, yb, az, nx, 0, nz, x0 - gx, y1 - gy);
    this._a(G, W, W2);
    this._quadIdx(b);
  }
  geometry() {
    const g = this.baseGeometry();
    g.setAttribute('aGrid', new THREE.BufferAttribute(this.grid.out(), 4));
    g.setAttribute('aWin', new THREE.BufferAttribute(this.win.out(), 4));
    g.setAttribute('aWin2', new THREE.BufferAttribute(this.win2.out(), 4));
    return g;
  }
}

// ---------------------------------------------------------------------------------------------
/** Signage, awnings and lamps: atlas-textured, emissive at night where glow > 0. */
export class SignBuffer extends BaseBuffer {
  constructor(n = 1024) {
    super(n);
    this.glow = new Grow(Uint8Array, n);
  }
  _reserveExtra(k) {
    this.glow.reserve(k);
  }
  /** local quad; uvRect = [u0, v0, u1, v1] in atlas space */
  quadL(F, pts, n, uvRect, glow, flipU = false) {
    this._reserve(4);
    const b = this.vcount;
    const nx = F.rx * n[0] + F.nx * n[2], nz = F.rz * n[0] + F.nz * n[2];
    const [u0, v0, u1, v1] = uvRect;
    const UU = flipU ? [u1, u0, u0, u1] : [u0, u1, u1, u0];
    const VV = [v0, v0, v1, v1];
    for (let i = 0; i < 4; i++) {
      const [x, y, z] = pts[i];
      this._v(F.px(x, z), F.oy + y, F.pz(x, z), nx, n[1], nz, UU[i], VV[i]);
      this.glow.a[this.glow.n++] = clamp255(glow * 255);
    }
    this._quadIdx(b);
  }
  rect(F, x0, x1, y0, y1, z, uvRect, glow) {
    this.quadL(F, [[x0, y0, z], [x1, y0, z], [x1, y1, z], [x0, y1, z]], [0, 0, 1], uvRect, glow);
  }
  /**
   * Curved local patch P(s, t) -> [x, y, z] over s, t in [0, 1] (s maps to u, t to v), split into
   * nu x nv quads; normals come from the surface derivatives (dP/ds x dP/dt faces the front).
   */
  patch(F, P, nu, nv, uvRect, glow) {
    const [u0, v0, u1, v1] = uvRect;
    this._reserve((nu + 1) * (nv + 1));
    const b = this.vcount;
    const e = 1e-3;
    for (let j = 0; j <= nv; j++) {
      for (let i = 0; i <= nu; i++) {
        const s0 = i / nu, t0 = j / nv;
        const p = P(s0, t0);
        const sa = P(Math.min(1, s0 + e), t0), sb = P(Math.max(0, s0 - e), t0);
        const ta = P(s0, Math.min(1, t0 + e)), tb = P(s0, Math.max(0, t0 - e));
        const ax = sa[0] - sb[0], ay = sa[1] - sb[1], az = sa[2] - sb[2];
        const cx = ta[0] - tb[0], cy = ta[1] - tb[1], cz = ta[2] - tb[2];
        let nx = ay * cz - az * cy, ny = az * cx - ax * cz, nz = ax * cy - ay * cx;
        const l = Math.hypot(nx, ny, nz) || 1;
        nx /= l;
        ny /= l;
        nz /= l;
        this._v(F.px(p[0], p[2]), F.oy + p[1], F.pz(p[0], p[2]), F.rx * nx + F.nx * nz, ny, F.rz * nx + F.nz * nz, u0 + (u1 - u0) * s0, v0 + (v1 - v0) * t0);
        this.glow.a[this.glow.n++] = clamp255(glow * 255);
      }
    }
    const I = this.idx;
    I.reserve(nu * nv * 6);
    for (let j = 0; j < nv; j++) {
      for (let i = 0; i < nu; i++) {
        const q = b + j * (nu + 1) + i;
        I.a[I.n++] = q;
        I.a[I.n++] = q + 1;
        I.a[I.n++] = q + nu + 2;
        I.a[I.n++] = q;
        I.a[I.n++] = q + nu + 2;
        I.a[I.n++] = q + nu + 1;
      }
    }
  }
  geometry() {
    const g = this.baseGeometry();
    g.setAttribute('aGlow', new THREE.BufferAttribute(this.glow.out(), 1, true));
    return g;
  }
}

// ---------------------------------------------------------------------------------------------
/**
 * Shadow-only proxy geometry: closed low-poly hulls (positions + index only) that stand in for
 * the detailed LOD0 facades in the shadow passes. Rings are listed counter-clockwise seen from
 * above, in facade-local coordinates: front-left, front-right, back-right, back-left.
 */
export class ProxyBuffer {
  constructor(n = 4096) {
    this.pos = new Grow(Float32Array, n * 3);
    this.idx = new Grow(Uint32Array, n * 3);
    this.cellA = new Grow(Uint16Array, n);
    this.cell = 0;
    this.vcount = 0;
  }
  get tris() {
    return this.idx.n / 3;
  }
  _v(F, p) {
    const a = this.pos;
    a.reserve(3);
    a.a[a.n++] = F.px(p[0], p[2]);
    a.a[a.n++] = F.oy + p[1];
    a.a[a.n++] = F.pz(p[0], p[2]);
    this.cellA.reserve(1);
    this.cellA.a[this.cellA.n++] = this.cell;
    return this.vcount++;
  }
  _t(a, b, c) {
    const I = this.idx;
    I.reserve(3);
    I.a[I.n++] = a;
    I.a[I.n++] = b;
    I.a[I.n++] = c;
  }
  /** closed hull between a bottom ring and a top ring of equal length (top may be degenerate). */
  hull(F, bot, top, capTop = true) {
    const n = bot.length;
    const b = this.vcount;
    for (const p of bot) this._v(F, p);
    for (const p of top) this._v(F, p);
    for (let i = 0; i < n; i++) {
      const j = (i + 1) % n;
      this._t(b + i, b + j, b + n + j);
      this._t(b + i, b + n + j, b + n + i);
    }
    for (let i = 1; i < n - 1; i++) {
      if (capTop) this._t(b + n, b + n + i, b + n + i + 1);
      this._t(b, b + i + 1, b + i);
    }
  }
  box(F, x0, x1, y0, y1, z0, z1) {
    if (x1 <= x0 || y1 <= y0 || z1 <= z0) return;
    this.hull(F, [[x0, y0, z1], [x1, y0, z1], [x1, y0, z0], [x0, y0, z0]], [[x0, y1, z1], [x1, y1, z1], [x1, y1, z0], [x0, y1, z0]]);
  }
  geometry() {
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.BufferAttribute(this.pos.out(), 3));
    g.setAttribute('aCell', new THREE.BufferAttribute(this.cellA.out(), 1));
    g.setIndex(new THREE.BufferAttribute(this.idx.out(), 1));
    setBounds(g, false);
    return g;
  }
}

/**
 * [perf] g.computeBoundingSphere() (+ computeBoundingBox()) in one tight pass pair over the position
 * array: three walks the attribute three times through Vector3/Box3 calls, ~50 ms for a fine LOD0
 * cell on a loaded machine (measured as one frame's stall while driving). Same operations in the
 * same order (Math.min/max, center = (min + max) * 0.5, radius = sqrt(max squared distance)), so the
 * results are bit-identical to three's.
 */
function setBounds(g, withBox) {
  const a = g.attributes.position.array, n = g.attributes.position.count * 3;
  let x0 = Infinity, y0 = Infinity, z0 = Infinity, x1 = -Infinity, y1 = -Infinity, z1 = -Infinity;
  for (let i = 0; i < n; i += 3) {
    const x = a[i], y = a[i + 1], z = a[i + 2];
    x0 = Math.min(x0, x);
    y0 = Math.min(y0, y);
    z0 = Math.min(z0, z);
    x1 = Math.max(x1, x);
    y1 = Math.max(y1, y);
    z1 = Math.max(z1, z);
  }
  const box = new THREE.Box3(new THREE.Vector3(x0, y0, z0), new THREE.Vector3(x1, y1, z1));
  const sph = new THREE.Sphere();
  const c = box.getCenter(sph.center);
  const cx = c.x, cy = c.y, cz = c.z;
  let r2 = 0;
  for (let i = 0; i < n; i += 3) {
    const dx = cx - a[i], dy = cy - a[i + 1], dz = cz - a[i + 2];
    r2 = Math.max(r2, dx * dx + dy * dy + dz * dz);
  }
  sph.radius = Math.sqrt(r2);
  g.boundingSphere = sph;
  if (withBox) g.boundingBox = box;
}

const _P = new Float32Array(12);
const _U = new Float32Array(8);
// [perf] scratch corners / normal for box() and profile(): they built 6 fresh arrays per face, the
// largest garbage source while LOD0 cells stream in (~3 MB/s while driving). quadL copies them at once.
const _Q = [[0, 0, 0], [0, 0, 0], [0, 0, 0], [0, 0, 0]];
const _N = [0, 0, 0];
function q4(ax, ay, az, bx, by, bz, cx, cy, cz, dx, dy, dz) {
  const Q = _Q;
  Q[0][0] = ax; Q[0][1] = ay; Q[0][2] = az;
  Q[1][0] = bx; Q[1][1] = by; Q[1][2] = bz;
  Q[2][0] = cx; Q[2][1] = cy; Q[2][2] = cz;
  Q[3][0] = dx; Q[3][1] = dy; Q[3][2] = dz;
  return Q;
}
// profile cap triangle at local x from three (z, y) profile points, and its uv
const _T = [[0, 0, 0], [0, 0, 0], [0, 0, 0]];
const _U6 = [0, 0, 0, 0, 0, 0];
function t3(x, a, b, c) {
  const T = _T;
  T[0][0] = x; T[0][1] = a[1]; T[0][2] = a[0];
  T[1][0] = x; T[1][1] = b[1]; T[1][2] = b[0];
  T[2][0] = x; T[2][1] = c[1]; T[2][2] = c[0];
  return T;
}
function u6(a, b, c, d, e, f) {
  const U = _U6;
  U[0] = a; U[1] = b; U[2] = c; U[3] = d; U[4] = e; U[5] = f;
  return U;
}
function n3(x, y, z) {
  _N[0] = x;
  _N[1] = y;
  _N[2] = z;
  return _N;
}
