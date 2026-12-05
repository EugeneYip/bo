import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { RNG } from '../../core/rng.js';

// Landmark construction kit.
//
// Every landmark builder receives a `LandmarkBuilder` (`b`) that collects geometry into buckets keyed
// by material and detail tier, then merges each bucket into ONE mesh (one draw call per landmark per
// material per tier). Builders work in landmark-local space (metres, y up, main facade facing +z);
// index.js places the result at def.pos / def.rot.
//
// Detail tiers (distance-culled by index.js):
//   'base' — massing + big features, visible until the landmark's cull distance (skyline)
//   'mid'  — windows, columns, cornices: visible within ~mid distance
//   'near' — railings, balusters, small ornaments, rigging: visible close up only
//
// UV modes: 'box' (default) projects every flat face in its own plane in world-scale metres, so brick
// courses stay horizontal and texel density is uniform across parts; 'keep' preserves the
// geometry's own UVs (signs, clocks, windows, lathe surfaces built by the helpers below).

export const TIERS = ['base', 'mid', 'near'];
const UP = new THREE.Vector3(0, 1, 0);

/** Build a Matrix4 from {x,y,z, rx,ry,rz, s | sx,sy,sz}. Euler order YXZ (tilt first, then yaw). */
export function xf(o = {}) {
  const m = new THREE.Matrix4();
  const q = new THREE.Quaternion().setFromEuler(new THREE.Euler(o.rx || 0, o.ry || 0, o.rz || 0, 'YXZ'));
  const s = o.s != null ? new THREE.Vector3(o.s, o.s, o.s) : new THREE.Vector3(o.sx ?? 1, o.sy ?? 1, o.sz ?? 1);
  return m.compose(new THREE.Vector3(o.x || 0, o.y || 0, o.z || 0), q, s);
}

const _p = new THREE.Vector3();
const _n = new THREE.Vector3();
const _t = new THREE.Vector3();
const _b = new THREE.Vector3();
const _c = new THREE.Color();

/** Face-aligned planar UVs in metres / scale (per vertex, using the vertex normal). */
function boxUV(geo, scale) {
  const pos = geo.attributes.position, nor = geo.attributes.normal;
  const uv = new Float32Array(pos.count * 2);
  for (let i = 0; i < pos.count; i++) {
    _p.fromBufferAttribute(pos, i);
    _n.fromBufferAttribute(nor, i);
    if (Math.abs(_n.y) > 0.985) _t.set(1, 0, 0);
    else _t.crossVectors(UP, _n).normalize();
    _b.crossVectors(_n, _t).normalize();
    uv[i * 2] = _p.dot(_t) / scale;
    uv[i * 2 + 1] = _p.dot(_b) / scale;
  }
  geo.setAttribute('uv', new THREE.BufferAttribute(uv, 2));
}

function ensureIndex(geo) {
  if (geo.index) return geo;
  const n = geo.attributes.position.count;
  const idx = n > 65535 ? new Uint32Array(n) : new Uint16Array(n);
  for (let i = 0; i < n; i++) idx[i] = i;
  geo.setIndex(new THREE.BufferAttribute(idx, 1));
  return geo;
}

export class LandmarkBuilder {
  constructor(lib, def, ctx) {
    this.lib = lib;
    this.def = def;
    this.ctx = ctx;
    this.q = ctx.quality.settings;
    this.low = this.q.name === 'low';
    this.buckets = new Map(); // key mat|tier -> { mat, tier, geos: [] }
    this.stack = [new THREE.Matrix4()];
    this.tier = 'base';
    this.colliders = [];
    this.animated = []; // { update(t, night) }
    this.extra = []; // objects added as-is (not merged): { object, tier }
    this.rng = new RNG(`landmark:${def.id}`);
  }
  rand() {
    return this.rng.next();
  }

  get m() {
    return this.stack[this.stack.length - 1];
  }
  push(o) {
    this.stack.push(this.m.clone().multiply(o instanceof THREE.Matrix4 ? o : xf(o)));
  }
  pop() {
    this.stack.pop();
  }
  /** Run fn inside a local transform. */
  at(o, fn) {
    this.push(o);
    try {
      fn();
    } finally {
      this.pop();
    }
  }
  /** Run fn with a default tier. */
  inTier(tier, fn) {
    const prev = this.tier;
    this.tier = tier;
    try {
      fn();
    } finally {
      this.tier = prev;
    }
  }

  /**
   * Add a geometry. o: transform fields (x,y,z,rx,ry,rz,s,sx,sy,sz), tier, uv ('box'|'keep'),
   * tint (hex or Color), ao (ground-contact darkening, default true), keep (don't clone).
   */
  add(geo, matName, o = {}) {
    if (!geo) return;
    let g = o.keep ? geo : geo.clone();
    for (const k of Object.keys(g.attributes)) if (k !== 'position' && k !== 'normal' && k !== 'uv') g.deleteAttribute(k);
    if (!g.attributes.normal) g.computeVertexNormals();
    const local = xf(o);
    const mat = this.m.clone().multiply(local);
    g.applyMatrix4(mat);
    const mdef = this.lib.def(matName);
    if ((o.uv || mdef.uv || 'box') === 'box') boxUV(g, mdef.scale || 2);
    else if (!g.attributes.uv) g.setAttribute('uv', new THREE.BufferAttribute(new Float32Array(g.attributes.position.count * 2), 2));
    // vertex colour: tint x ground-contact ambient occlusion
    const pos = g.attributes.position;
    const col = new Float32Array(pos.count * 3);
    const tint = o.tint != null ? _c.set(o.tint) : _c.setRGB(1, 1, 1);
    const tr = tint.r, tg = tint.g, tb = tint.b;
    const ao = o.ao !== false && mdef.ao !== false;
    const aoY = this.def.aoBase ?? 0;
    for (let i = 0; i < pos.count; i++) {
      let k = 1;
      if (ao) {
        const y = pos.getY(i) - aoY;
        k = y < 2.2 ? 0.68 + 0.32 * THREE.MathUtils.smoothstep(y, -0.2, 2.2) : 1;
      }
      col[i * 3] = tr * k;
      col[i * 3 + 1] = tg * k;
      col[i * 3 + 2] = tb * k;
    }
    g.setAttribute('color', new THREE.BufferAttribute(col, 3));
    ensureIndex(g);
    const tier = o.tier || this.tier;
    const key = `${matName}|${tier}`;
    let bucket = this.buckets.get(key);
    if (!bucket) this.buckets.set(key, (bucket = { matName, tier, geos: [] }));
    bucket.geos.push(g);
    return g;
  }

  // ---------------------------------------------------------------- primitives
  /** Box centred at (x, y, z); use y0 for the bottom instead of the centre. */
  box(w, h, d, mat, o = {}) {
    const y = o.y0 != null ? o.y0 + h / 2 : o.y || 0;
    return this.add(new THREE.BoxGeometry(w, h, d), mat, { ...o, y });
  }
  /** Cylinder/cone standing on y0 (default 0). r2 = top radius. */
  cyl(r, h, mat, o = {}) {
    const seg = o.seg || 16;
    const g = new THREE.CylinderGeometry(o.r2 ?? r, r, h, seg, 1, !!o.open, o.thetaStart || 0, o.thetaLength || Math.PI * 2);
    latheUV(g, (r + (o.r2 ?? r)) / 2, h, this.lib.def(mat).scale || 2);
    const y = (o.y0 ?? (o.y != null ? o.y - h / 2 : 0)) + h / 2;
    return this.add(g, mat, { ...o, y, uv: 'keep' });
  }
  /** Lathe from [[r, y], ...] (bottom to top). */
  lathe(profile, mat, o = {}) {
    return this.add(lathe(profile, o.seg || 24, this.lib.def(mat).scale || 2, o.phiStart, o.phiLength), mat, { ...o, uv: 'keep' });
  }
  sphere(r, mat, o = {}) {
    const g = new THREE.SphereGeometry(r, o.seg || 16, o.rings || 10, 0, Math.PI * 2, o.thetaStart || 0, o.thetaLength || Math.PI);
    return this.add(g, mat, { ...o, uv: o.uv || 'keep' });
  }
  /** Rectangular stepped profile ring (plinths, cornices, string courses). */
  ring(w, d, profile, mat, o = {}) {
    return this.add(polyRing(rectPts(w, d), profile, o.caps ?? 'top'), mat, o);
  }
  /** Polygon (array of [x, z], CCW seen from above) profile ring. */
  polyRing(pts, profile, mat, o = {}) {
    return this.add(polyRing(pts, profile, o.caps ?? 'top'), mat, o);
  }
  /** Vertical prism from a polygon footprint [[x,z],...] between y0 and y1. */
  prism(pts, y0, y1, mat, o = {}) {
    return this.add(polyRing(pts, [[0, y0], [0, y1]], o.caps ?? 'both'), mat, o);
  }
  /** Extruded shape (THREE.Shape in the xy plane) of given depth; front face at z=0, back at -depth. */
  extrude(shape, depth, mat, o = {}) {
    const g = new THREE.ExtrudeGeometry(shape, { depth, bevelEnabled: false, curveSegments: o.curveSegments || 10 });
    g.translate(0, 0, -depth);
    return this.add(g, mat, o);
  }
  /** Flat shape (xy plane, facing +z) with UVs normalised to its bounding box (for textured panes). */
  pane(shape, mat, o = {}) {
    const g = new THREE.ShapeGeometry(shape, o.curveSegments || 10);
    normaliseUV(g, o.uvRect);
    return this.add(g, mat, { ...o, uv: 'keep' });
  }
  /** Quad w x h facing +z centred at (x,y,z), UVs 0..1 (or uvRect [u0,v0,u1,v1]). */
  quad(w, h, mat, o = {}) {
    const g = new THREE.PlaneGeometry(w, h);
    if (o.uvRect) {
      const [u0, v0, u1, v1] = o.uvRect;
      const uv = g.attributes.uv;
      for (let i = 0; i < uv.count; i++) uv.setXY(i, u0 + uv.getX(i) * (u1 - u0), v0 + uv.getY(i) * (v1 - v0));
    }
    return this.add(g, mat, { ...o, uv: o.uv || 'keep' });
  }
  /** Gable roof: ridge along x, width w (x), depth d (z), rise h, base at y0. */
  gable(w, d, h, mat, o = {}) {
    return this.add(gableRoof(w, d, h), mat, { ...o, y: o.y0 ?? o.y ?? 0 });
  }
  /** Hip roof (ridge along the longer axis) / pyramid when w == d. */
  hip(w, d, h, mat, o = {}) {
    return this.add(hipRoof(w, d, h, o.ridge), mat, { ...o, y: o.y0 ?? o.y ?? 0 });
  }
  /** Skewed/tapered box between two horizontal rectangles {x, y, z, w, d}. */
  frustum(r0, r1, mat, o = {}) {
    return this.add(frustumGeo(r0, r1), mat, o);
  }
  /** Tube along a list of Vector3 (cables, rails). */
  tube(points, r, mat, o = {}) {
    const curve = points.length === 2 ? new THREE.LineCurve3(points[0], points[1]) : new THREE.CatmullRomCurve3(points);
    const g = new THREE.TubeGeometry(curve, o.segments || (points.length === 2 ? 1 : 24), r, o.radial || 5, false);
    return this.add(g, mat, { ...o, uv: 'keep' });
  }
  /** Thin straight member between two points (box cross-section), e.g. lattice struts. */
  strut(a, bPt, t, mat, o = {}) {
    const dir = new THREE.Vector3().subVectors(bPt, a);
    const len = dir.length();
    const g = new THREE.BoxGeometry(t, len, o.t2 ?? t);
    const q = new THREE.Quaternion().setFromUnitVectors(UP, dir.normalize());
    const m = new THREE.Matrix4().compose(new THREE.Vector3().addVectors(a, bPt).multiplyScalar(0.5), q, new THREE.Vector3(1, 1, 1));
    g.applyMatrix4(m);
    return this.add(g, mat, o);
  }

  // ---------------------------------------------------------------- architecture helpers
  /**
   * Wall slab spanning x in [-w/2, w/2], y in [0, h], front face at z=0, thickness t (back at -t),
   * with openings [{x, y, w, h, arch}] (x = centre, y = sill; arch: true = semicircular head,
   * 'seg' = segmental head). Returns the opening list for glazing.
   */
  wall(w, h, t, holes, mat, o = {}) {
    const s = new THREE.Shape();
    s.moveTo(-w / 2, 0).lineTo(w / 2, 0).lineTo(w / 2, h).lineTo(-w / 2, h).lineTo(-w / 2, 0);
    for (const hl of holes) s.holes.push(openingPath(hl));
    this.extrude(s, t, mat, o);
    return holes;
  }
  /**
   * Glaze openings produced by wall(): recessed window panes (material win) + optional sill and
   * keystone/lintel in trim material. o.recess = depth of glass behind the facade.
   */
  glaze(holes, winMat, o = {}) {
    const recess = o.recess ?? 0.22;
    for (const hl of holes) {
      if (!hl.open) {
        const lit = hl.lit ?? (this.rand() < (o.litRatio ?? 0.6));
        const half = lit ? [0, 0, 0.5, 1] : [0.5, 0, 1, 1];
        const sh = openingPath(hl, true);
        this.pane(sh, winMat, { ...o.xf, z: -recess, tier: o.paneTier || 'base', uvRect: half, ao: false });
      }
      if (o.trim) {
        const tr = o.trim;
        // sill
        if (!hl.open) this.box(hl.w + 0.24, 0.12, 0.22, tr, { x: hl.x, y: hl.y - 0.06, z: 0.06, tier: o.tier || 'mid' });
        if (o.lintel !== false) {
          const top = hl.y + hl.h;
          if (hl.arch === true) {
            // archivolt ring
            const r = hl.w / 2;
            const ring = new THREE.Shape();
            ring.absarc(0, 0, r + 0.22, 0, Math.PI, false);
            ring.lineTo(-r, 0);
            ring.absarc(0, 0, r, Math.PI, 0, true);
            ring.lineTo(r + 0.22, 0);
            this.extrude(ring, 0.1, tr, { x: hl.x, y: top - r, z: 0.08, tier: o.tier || 'mid' });
            this.box(0.32, 0.5, 0.16, tr, { x: hl.x, y: top + 0.05, z: 0.06, tier: o.tier || 'mid' });
          } else {
            this.box(hl.w + 0.36, 0.3, 0.14, tr, { x: hl.x, y: top + 0.15, z: 0.05, tier: o.tier || 'mid' });
            if (o.keystone) this.box(0.28, 0.42, 0.18, tr, { x: hl.x, y: top + 0.18, z: 0.08, tier: o.tier || 'mid' });
          }
        }
      }
    }
  }
  /** Grid of openings: cols x rows, centred on the wall, returns hole list. */
  holeGrid(w, { cols, rows, ww, wh, y0, dy, margin = 0, arch = false, skip }) {
    const out = [];
    const span = w - margin * 2;
    const step = span / cols;
    for (let r = 0; r < rows; r++) {
      for (let c = 0; c < cols; c++) {
        if (skip && skip(c, r)) continue;
        out.push({ x: -span / 2 + step * (c + 0.5), y: y0 + r * dy, w: ww, h: wh, arch: typeof arch === 'function' ? arch(c, r) : arch });
      }
    }
    return out;
  }
  /** Row of columns along x from x0 to x1 (n columns) standing on y0. */
  colonnade(n, x0, x1, z, y0, h, r, mat, o = {}) {
    const geo = column(h, r, o.order || 'doric', o.fluted ?? !this.low);
    for (let i = 0; i < n; i++) {
      const x = n === 1 ? x0 : x0 + ((x1 - x0) * i) / (n - 1);
      this.add(geo, mat, { x, y: y0, z, tier: o.tier || 'mid', uv: 'keep', ry: o.ry || 0 });
    }
    // low-detail stand-ins for the base tier: simple prisms (so colonnades read from afar)
    if (o.proxy !== false) {
      for (let i = 0; i < n; i++) {
        const x = n === 1 ? x0 : x0 + ((x1 - x0) * i) / (n - 1);
        this.add(proxyColumn(h, r), mat, { x, y: y0, z, tier: 'far', uv: 'keep' });
      }
    }
  }
  /** Balustrade of length len along x centred at (x, y0, z). */
  balustrade(len, h, mat, o = {}) {
    const tier = o.tier || 'near';
    const n = Math.max(2, Math.floor(len / (o.spacing || 0.32)));
    const bal = baluster(h - 0.22);
    for (let i = 0; i < n; i++) {
      const x = -len / 2 + (len * (i + 0.5)) / n;
      this.add(bal, mat, { x: (o.x || 0) + (o.ry ? 0 : x), z: (o.z || 0) + (o.ry ? x : 0), y: (o.y0 || 0) + 0.1, tier, uv: 'keep', ry: o.ry || 0 });
    }
    const along = o.ry ? { w: 0.28, d: len } : { w: len, d: 0.28 };
    this.box(along.w, 0.14, along.d, mat, { x: o.x || 0, z: o.z || 0, y0: (o.y0 || 0) + h - 0.14, tier: o.railTier || 'mid' });
    this.box(along.w * (o.ry ? 1.1 : 1), 0.1, along.d * (o.ry ? 1 : 1.1), mat, { x: o.x || 0, z: o.z || 0, y0: o.y0 || 0, tier: o.railTier || 'mid' });
  }

  collider(x, y, z, hx, hy, hz, ry = 0) {
    // transform the centre by the current stack (translation + yaw only)
    const p = new THREE.Vector3(x, y, z).applyMatrix4(this.m);
    const e = new THREE.Euler().setFromRotationMatrix(this.m, 'YXZ');
    this.colliders.push({ x: p.x, y: p.y, z: p.z, hx, hy, hz, ry: ry + e.y });
  }
  /** Collider box from bottom y0 with full sizes. */
  solid(w, h, d, o = {}) {
    this.collider(o.x || 0, (o.y0 || 0) + h / 2, o.z || 0, w / 2, h / 2, d / 2, o.ry || 0);
  }

  /** Merge buckets into meshes; returns { group, tiers: {base, mid, near, far} }. */
  finish(name) {
    const group = new THREE.Group();
    group.name = `landmark:${name}`;
    const tiers = {};
    for (const t of [...TIERS, 'far']) {
      tiers[t] = new THREE.Group();
      tiers[t].name = t;
      group.add(tiers[t]);
    }
    let tris = 0;
    for (const { matName, tier, geos } of this.buckets.values()) {
      const merged = geos.length === 1 ? geos[0] : mergeGeometries(geos, false);
      for (const g of geos) if (g !== merged) g.dispose();
      if (!merged) continue;
      merged.computeBoundingSphere();
      const mat = this.lib.get(matName);
      const mesh = new THREE.Mesh(merged, mat);
      const mdef = this.lib.def(matName);
      mesh.castShadow = mdef.castShadow !== false;
      mesh.receiveShadow = mdef.receiveShadow !== false;
      mesh.name = `${name}:${matName}:${tier}`;
      mesh.matrixAutoUpdate = false;
      mesh.updateMatrix();
      tiers[tier].add(mesh);
      tris += (merged.index ? merged.index.count : merged.attributes.position.count) / 3;
    }
    for (const { object, tier } of this.extra) tiers[tier || 'base'].add(object);
    this.buckets.clear();
    return { group, tiers, tris };
  }
}

// ------------------------------------------------------------------ geometry functions

export function rectPts(w, d) {
  return [[-w / 2, d / 2], [w / 2, d / 2], [w / 2, -d / 2], [-w / 2, -d / 2]];
}

export function regularPts(n, r, rot = 0) {
  const out = [];
  for (let i = 0; i < n; i++) {
    const a = rot + (i / n) * Math.PI * 2;
    out.push([Math.cos(a) * r, -Math.sin(a) * r]);
  }
  return out;
}

/** Signed area of [x,z] polygon in the x/(-z) plane: positive = CCW seen from above. */
function areaXZ(pts) {
  let a = 0;
  for (let i = 0, j = pts.length - 1; i < pts.length; j = i++) a += pts[j][0] * -pts[i][1] - pts[i][0] * -pts[j][1];
  return a / 2;
}

function offsetPoly(pts, off) {
  if (!off) return pts;
  const n = pts.length;
  const out = [];
  const ccw = areaXZ(pts) > 0 ? 1 : -1;
  for (let i = 0; i < n; i++) {
    const p0 = pts[(i - 1 + n) % n], p1 = pts[i], p2 = pts[(i + 1) % n];
    // outward normals of edges (p0->p1) and (p1->p2) in x/z
    const n1 = edgeNormal(p0, p1, ccw), n2 = edgeNormal(p1, p2, ccw);
    const k = off / (1 + n1[0] * n2[0] + n1[1] * n2[1]);
    out.push([p1[0] + (n1[0] + n2[0]) * k, p1[1] + (n1[1] + n2[1]) * k]);
  }
  return out;
}

function edgeNormal(a, b, ccw) {
  const dx = b[0] - a[0], dz = b[1] - a[1];
  const l = Math.hypot(dx, dz) || 1;
  // for CCW (seen from above, x right, -z up) the outward normal of edge a->b is (dz, -dx) in (x, z)
  return [(-dz / l) * -ccw, (dx / l) * -ccw];
}

/**
 * Profile ring around a polygon. profile = [[offset, y], ...] bottom to top. Flat-shaded quads.
 * caps: 'none' | 'top' | 'bottom' | 'both'.
 */
export function polyRing(pts, profile, caps = 'top') {
  const pos = [], nor = [];
  const rings = profile.map(([off, y]) => ({ y, p: offsetPoly(pts, off) }));
  const n = pts.length;
  const ccw = areaXZ(pts) > 0;
  const A = new THREE.Vector3(), B = new THREE.Vector3(), C = new THREE.Vector3(), D = new THREE.Vector3();
  const e1 = new THREE.Vector3(), e2 = new THREE.Vector3(), fn = new THREE.Vector3();
  for (let r = 0; r < rings.length - 1; r++) {
    const lo = rings[r], hi = rings[r + 1];
    for (let i = 0; i < n; i++) {
      const j = (i + 1) % n;
      const [i0, j0] = ccw ? [i, j] : [j, i];
      A.set(lo.p[i0][0], lo.y, lo.p[i0][1]);
      B.set(lo.p[j0][0], lo.y, lo.p[j0][1]);
      C.set(hi.p[j0][0], hi.y, hi.p[j0][1]);
      D.set(hi.p[i0][0], hi.y, hi.p[i0][1]);
      e1.subVectors(B, A);
      e2.subVectors(D, A);
      if (e1.lengthSq() < 1e-10) e1.subVectors(C, D);
      fn.crossVectors(e1, e2).normalize();
      if (fn.lengthSq() < 0.5) {
        e2.subVectors(C, B);
        fn.crossVectors(e1, e2).normalize();
      }
      for (const v of [A, B, C, A, C, D]) {
        pos.push(v.x, v.y, v.z);
        nor.push(fn.x, fn.y, fn.z);
      }
    }
  }
  const cap = (ring, up) => {
    const contour = ring.p.map(([x, z]) => new THREE.Vector2(x, -z));
    const tris = THREE.ShapeUtils.triangulateShape(contour, []);
    for (const t of tris) {
      const order = up ? t : [t[0], t[2], t[1]];
      // triangulateShape returns CCW in (x, -z); that is CCW seen from above => normal up
      for (const k of order) {
        pos.push(ring.p[k][0], ring.y, ring.p[k][1]);
        nor.push(0, up ? 1 : -1, 0);
      }
    }
  };
  if (caps === 'top' || caps === 'both') cap(rings[rings.length - 1], true);
  if (caps === 'bottom' || caps === 'both') cap(rings[0], false);
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('normal', new THREE.Float32BufferAttribute(nor, 3));
  fixWinding(g);
  return g;
}

/** Make every triangle's winding agree with its stored normal (robust against CW input). */
function fixWinding(g) {
  const p = g.attributes.position.array, n = g.attributes.normal.array;
  const a = new THREE.Vector3(), b = new THREE.Vector3(), c = new THREE.Vector3(), f = new THREE.Vector3();
  for (let i = 0; i < p.length; i += 9) {
    a.fromArray(p, i);
    b.fromArray(p, i + 3);
    c.fromArray(p, i + 6);
    f.crossVectors(b.clone().sub(a), c.clone().sub(a));
    if (f.x * n[i] + f.y * n[i + 1] + f.z * n[i + 2] < 0) {
      for (let k = 0; k < 3; k++) {
        const t = p[i + 3 + k];
        p[i + 3 + k] = p[i + 6 + k];
        p[i + 6 + k] = t;
      }
    }
  }
}

/** Lathe with metre-scaled UVs (u around, v along profile). profile [[r,y],...]. */
export function lathe(profile, seg = 24, scale = 2, phiStart = 0, phiLength = Math.PI * 2) {
  const pts = profile.map(([r, y]) => new THREE.Vector2(Math.max(r, 0.0001), y));
  const g = new THREE.LatheGeometry(pts, seg, phiStart, phiLength);
  // arc length along the profile
  const lens = [0];
  for (let i = 1; i < pts.length; i++) lens.push(lens[i - 1] + pts[i].distanceTo(pts[i - 1]));
  let rAvg = 0;
  for (const p of pts) rAvg += p.x;
  rAvg /= pts.length;
  const circ = rAvg * phiLength;
  const uv = g.attributes.uv;
  for (let i = 0; i < uv.count; i++) {
    const j = Math.round(uv.getY(i) * (pts.length - 1));
    uv.setXY(i, (uv.getX(i) * circ) / scale, lens[Math.min(j, lens.length - 1)] / scale);
  }
  return g;
}

function latheUV(g, r, h, scale) {
  const uv = g.attributes.uv;
  const circ = Math.PI * 2 * r;
  for (let i = 0; i < uv.count; i++) uv.setXY(i, (uv.getX(i) * circ) / scale, (uv.getY(i) * h) / scale);
}

export function normaliseUV(g, rect) {
  g.computeBoundingBox();
  const bb = g.boundingBox;
  const uv = g.attributes.uv, pos = g.attributes.position;
  const [u0, v0, u1, v1] = rect || [0, 0, 1, 1];
  const w = bb.max.x - bb.min.x || 1, h = bb.max.y - bb.min.y || 1;
  for (let i = 0; i < uv.count; i++) {
    const u = (pos.getX(i) - bb.min.x) / w, v = (pos.getY(i) - bb.min.y) / h;
    uv.setXY(i, u0 + u * (u1 - u0), v0 + v * (v1 - v0));
  }
}

/** Opening outline (rect, round-arched or segmental) as a Path (or Shape). */
export function openingPath(h, asShape = false) {
  const p = asShape ? new THREE.Shape() : new THREE.Path();
  const x0 = h.x - h.w / 2, x1 = h.x + h.w / 2, y0 = h.y, y1 = h.y + h.h;
  if (h.arch === true) {
    const r = h.w / 2;
    p.moveTo(x0, y0).lineTo(x1, y0).lineTo(x1, y1 - r);
    p.absarc(h.x, y1 - r, r, 0, Math.PI, false);
    p.lineTo(x0, y0);
  } else if (h.arch === 'seg') {
    const rise = h.w * 0.18;
    const r = (h.w * h.w) / (8 * rise) + rise / 2;
    const cy = y1 - r;
    const a0 = Math.asin(Math.min(1, h.w / 2 / r));
    p.moveTo(x0, y0).lineTo(x1, y0).lineTo(x1, y1 - rise);
    p.absarc(h.x, cy, r, Math.PI / 2 - a0, Math.PI / 2 + a0, false);
    p.lineTo(x0, y0);
  } else {
    p.moveTo(x0, y0).lineTo(x1, y0).lineTo(x1, y1).lineTo(x0, y1).lineTo(x0, y0);
  }
  return p;
}

export function frustumGeo(r0, r1) {
  const c = (r, sx, sz) => [r.x + (sx * r.w) / 2, r.y, r.z + (sz * r.d) / 2];
  const b = [c(r0, -1, 1), c(r0, 1, 1), c(r0, 1, -1), c(r0, -1, -1)];
  const t = [c(r1, -1, 1), c(r1, 1, 1), c(r1, 1, -1), c(r1, -1, -1)];
  const v = [];
  for (let i = 0; i < 4; i++) {
    const j = (i + 1) % 4;
    v.push(b[i], b[j], t[j], b[i], t[j], t[i]);
  }
  v.push(t[0], t[1], t[2], t[0], t[2], t[3]);
  v.push(b[0], b[2], b[1], b[0], b[3], b[2]);
  return flatGeo(v);
}

export function gableRoof(w, d, h) {
  const hw = w / 2, hd = d / 2;
  const v = [
    // south slope
    [-hw, 0, hd], [hw, 0, hd], [hw, h, 0], [-hw, 0, hd], [hw, h, 0], [-hw, h, 0],
    // north slope
    [hw, 0, -hd], [-hw, 0, -hd], [-hw, h, 0], [hw, 0, -hd], [-hw, h, 0], [hw, h, 0],
    // gable ends
    [hw, 0, hd], [hw, 0, -hd], [hw, h, 0],
    [-hw, 0, -hd], [-hw, 0, hd], [-hw, h, 0],
  ];
  return flatGeo(v);
}

export function hipRoof(w, d, h, ridge) {
  const hw = w / 2, hd = d / 2;
  let v;
  if (w >= d) {
    const r = ridge != null ? ridge / 2 : Math.max(0, hw - hd);
    v = [
      [-hw, 0, hd], [hw, 0, hd], [r, h, 0], [-hw, 0, hd], [r, h, 0], [-r, h, 0],
      [hw, 0, -hd], [-hw, 0, -hd], [-r, h, 0], [hw, 0, -hd], [-r, h, 0], [r, h, 0],
      [hw, 0, hd], [hw, 0, -hd], [r, h, 0],
      [-hw, 0, -hd], [-hw, 0, hd], [-r, h, 0],
    ];
  } else {
    const r = ridge != null ? ridge / 2 : Math.max(0, hd - hw);
    v = [
      [hw, 0, hd], [hw, 0, -hd], [0, h, -r], [hw, 0, hd], [0, h, -r], [0, h, r],
      [-hw, 0, -hd], [-hw, 0, hd], [0, h, r], [-hw, 0, -hd], [0, h, r], [0, h, -r],
      [-hw, 0, hd], [hw, 0, hd], [0, h, r],
      [hw, 0, -hd], [-hw, 0, -hd], [0, h, -r],
    ];
  }
  return flatGeo(v.filter(Boolean));
}

/** Non-indexed geometry from a flat list of triangle vertices with face normals. */
export function flatGeo(verts) {
  const pos = new Float32Array(verts.length * 3);
  verts.forEach((v, i) => pos.set(v, i * 3));
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  g.computeVertexNormals();
  // drop degenerate triangles (zero-area ridge triangles of square hip roofs)
  return g;
}

const columnCache = new Map();
/** Classical column (base, optionally fluted shaft with entasis, capital) of height h, radius r. */
export function column(h, r, order = 'doric', fluted = true) {
  const key = `${h.toFixed(2)}|${r.toFixed(3)}|${order}|${fluted}`;
  if (columnCache.has(key)) return columnCache.get(key);
  const parts = [];
  const capH = order === 'corinthian' ? r * 2.4 : order === 'ionic' ? r * 1.1 : r * 0.9;
  const baseH = order === 'doric' ? 0 : r * 0.9;
  const shaftH = h - capH - baseH;
  if (baseH > 0) {
    parts.push(new THREE.BoxGeometry(r * 2.7, baseH * 0.35, r * 2.7).translate(0, baseH * 0.175, 0));
    parts.push(lathe([[r * 1.3, baseH * 0.35], [r * 1.32, baseH * 0.55], [r * 1.18, baseH * 0.7], [r * 1.12, baseH * 0.82], [r * 1.05, baseH]], 20, 1));
  }
  parts.push(fluted ? flutedShaft(r, r * 0.84, shaftH, 16).translate(0, baseH, 0) : lathe([[r, 0], [r * 0.97, shaftH * 0.4], [r * 0.84, shaftH]], 16, 1).translate(0, baseH, 0));
  const y = baseH + shaftH;
  if (order === 'doric') {
    parts.push(lathe([[r * 0.86, 0], [r * 0.92, capH * 0.15], [r * 1.25, capH * 0.6], [r * 1.25, capH * 0.62]], 20, 1).translate(0, y, 0));
    parts.push(new THREE.BoxGeometry(r * 2.6, capH * 0.38, r * 2.6).translate(0, y + capH * 0.81, 0));
  } else if (order === 'ionic') {
    parts.push(lathe([[r * 0.86, 0], [r * 1.0, capH * 0.3], [r * 1.0, capH * 0.5]], 16, 1).translate(0, y, 0));
    // volutes: two scroll cylinders
    const vol = new THREE.CylinderGeometry(r * 0.36, r * 0.36, r * 2.0, 12).rotateX(Math.PI / 2);
    parts.push(vol.clone().translate(-r * 1.05, y + capH * 0.45, 0), vol.clone().translate(r * 1.05, y + capH * 0.45, 0));
    parts.push(new THREE.BoxGeometry(r * 2.3, capH * 0.35, r * 2.0).translate(0, y + capH * 0.6, 0));
    parts.push(new THREE.BoxGeometry(r * 2.5, capH * 0.22, r * 2.5).translate(0, y + capH * 0.89, 0));
  } else {
    // corinthian: flared bell with two leaf rows + volutes + concave abacus
    parts.push(lathe([[r * 0.86, 0], [r * 0.92, capH * 0.08], [r * 1.0, capH * 0.45], [r * 1.22, capH * 0.82], [r * 1.3, capH * 0.86]], 16, 1).translate(0, y, 0));
    for (let i = 0; i < 8; i++) {
      const a = (i / 8) * Math.PI * 2;
      const leaf = new THREE.BoxGeometry(r * 0.5, capH * 0.42, r * 0.18).translate(0, capH * 0.21, 0).rotateX(-0.25);
      leaf.translate(0, 0, r * 0.98).rotateY(a);
      parts.push(leaf.translate(0, y + capH * 0.04, 0));
      const leaf2 = new THREE.BoxGeometry(r * 0.46, capH * 0.4, r * 0.18).translate(0, capH * 0.2, 0).rotateX(-0.35);
      leaf2.translate(0, 0, r * 1.06).rotateY(a + Math.PI / 8);
      parts.push(leaf2.translate(0, y + capH * 0.36, 0));
    }
    for (let i = 0; i < 4; i++) {
      const vol = new THREE.SphereGeometry(r * 0.26, 8, 6).translate(r * 1.12, y + capH * 0.8, r * 1.12).rotateY((i * Math.PI) / 2);
      parts.push(vol);
    }
    parts.push(new THREE.BoxGeometry(r * 2.7, capH * 0.14, r * 2.7).translate(0, y + capH * 0.93, 0));
  }
  const g = mergeAll(parts);
  columnCache.set(key, g);
  return g;
}

const proxyCache = new Map();
function proxyColumn(h, r) {
  const key = `${h}|${r}`;
  if (!proxyCache.has(key)) {
    const g = new THREE.CylinderGeometry(r * 0.9, r, h, 6, 1, true).translate(0, h / 2, 0);
    proxyCache.set(key, g);
  }
  return proxyCache.get(key);
}

/** Shaft with semicircular flutes. */
export function flutedShaft(r0, r1, h, flutes = 16, rows = 3) {
  const seg = flutes * 4;
  const pos = [], idx = [];
  for (let j = 0; j <= rows; j++) {
    const t = j / rows;
    const y = h * t;
    // entasis: slight swell in the lower third
    const r = THREE.MathUtils.lerp(r0, r1, Math.max(0, (t - 0.33) / 0.67)) * (1 + 0.012 * Math.sin(Math.PI * Math.min(1, t * 1.5)));
    for (let i = 0; i <= seg; i++) {
      const a = (i / seg) * Math.PI * 2;
      const f = Math.abs(Math.sin((a * flutes) / 2));
      const rr = r * (1 - 0.055 * (1 - f));
      pos.push(Math.sin(a) * rr, y, Math.cos(a) * rr);
    }
  }
  for (let j = 0; j < rows; j++) {
    for (let i = 0; i < seg; i++) {
      const a = j * (seg + 1) + i, b = a + seg + 1;
      idx.push(a, a + 1, b, a + 1, b + 1, b);
    }
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  const uv = [];
  for (let j = 0; j <= rows; j++) for (let i = 0; i <= seg; i++) uv.push((i / seg) * Math.PI * 2 * r0, (j / rows) * h);
  g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
  g.setIndex(idx);
  g.computeVertexNormals();
  return g;
}

const balusterCache = new Map();
export function baluster(h) {
  const key = h.toFixed(2);
  if (!balusterCache.has(key)) {
    balusterCache.set(
      key,
      lathe([[0.07, 0], [0.07, h * 0.08], [0.05, h * 0.14], [0.09, h * 0.35], [0.1, h * 0.45], [0.045, h * 0.7], [0.05, h * 0.82], [0.07, h * 0.88], [0.07, h]], 8, 0.5),
    );
  }
  return balusterCache.get(key);
}

/** Merge geometries of mixed index/attribute layout into one indexed geometry (position/normal/uv). */
export function mergeAll(geos) {
  const prepared = geos.map((g) => {
    let q = g;
    for (const k of Object.keys(q.attributes)) if (k !== 'position' && k !== 'normal' && k !== 'uv') q.deleteAttribute(k);
    if (!q.attributes.normal) q.computeVertexNormals();
    if (!q.attributes.uv) q.setAttribute('uv', new THREE.BufferAttribute(new Float32Array(q.attributes.position.count * 2), 2));
    return ensureIndex(q);
  });
  return mergeGeometries(prepared, false);
}

/** Simple dome profile (quarter ellipse) with rise h and radius r, from y=0. */
export function domeProfile(r, h, steps = 12, topR = 0) {
  const out = [];
  for (let i = 0; i <= steps; i++) {
    const a = (i / steps) * (Math.PI / 2);
    const rr = Math.cos(a) * r;
    out.push([Math.max(rr, topR), Math.sin(a) * h]);
  }
  return out;
}
