import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { RNG } from '../../core/rng.js';
import { fluteMaps, aoGradient, streakTex, aoShapeTex } from './textures.js';
import { RANGE_ORDER, rangeable, rangedMesh, ShadowProxies } from './batch.js';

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
    for (const k of Object.keys(g.attributes)) if (k !== 'position' && k !== 'normal' && k !== 'uv' && k !== 'ao') g.deleteAttribute(k);
    if (!g.attributes.normal) g.computeVertexNormals();
    const aoAttr = g.attributes.ao;
    const local = xf(o);
    const mat = this.m.clone().multiply(local);
    g.applyMatrix4(mat);
    const mdef = this.lib.def(matName);
    if ((o.uv || mdef.uv || 'box') === 'box') boxUV(g, mdef.scale || 2);
    else if (!g.attributes.uv) g.setAttribute('uv', new THREE.BufferAttribute(new Float32Array(g.attributes.position.count * 2), 2));
    else if (o.alignV && !o.rx && !o.rz) {
      // upright lathes/cylinders: v starts at the part's height, so courses run on from the walls
      // (and from the stage below) instead of restarting at every drum, shaft and cap
      const p = g.attributes.position, uv = g.attributes.uv;
      let minY = Infinity, minV = Infinity;
      for (let i = 0; i < p.count; i++) {
        minY = Math.min(minY, p.getY(i));
        minV = Math.min(minV, uv.getY(i));
      }
      const dv = minY / (mdef.scale || 2) - minV;
      for (let i = 0; i < uv.count; i++) uv.setY(i, uv.getY(i) + dv);
    }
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
      if (aoAttr) k *= aoAttr.getX(i);
      col[i * 3] = tr * k;
      col[i * 3 + 1] = tg * k;
      col[i * 3 + 2] = tb * k;
    }
    g.setAttribute('color', new THREE.BufferAttribute(col, 3));
    if (aoAttr) g.deleteAttribute('ao');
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
    latheUV(g, (r + (o.r2 ?? r)) / 2, h, this.lib.def(mat).scale || 2, o.thetaLength || Math.PI * 2);
    const y = (o.y0 ?? (o.y != null ? o.y - h / 2 : 0)) + h / 2;
    // flat: faceted (octagonal turrets, polygonal drums) instead of smooth-shaded
    const gg = o.flat ? g.toNonIndexed() : g;
    if (o.flat) gg.computeVertexNormals();
    return this.add(gg, mat, { ...o, y, uv: 'keep', alignV: true });
  }
  /** Lathe from [[r, y], ...] (bottom to top). */
  lathe(profile, mat, o = {}) {
    return this.add(lathe(profile, o.seg || 24, this.lib.def(mat).scale || 2, o.phiStart, o.phiLength), mat, { ...o, uv: 'keep', alignV: true });
  }
  sphere(r, mat, o = {}) {
    const g = new THREE.SphereGeometry(r, o.seg || 16, o.rings || 10, 0, Math.PI * 2, o.thetaStart || 0, o.thetaLength || Math.PI);
    return this.add(g, mat, { ...o, uv: o.uv || 'keep' });
  }
  /** Rectangular stepped profile ring (plinths, cornices, string courses). NB a profile's offsets
   * run INTO the footprint (offsetPoly's normals point inward); o.out: true runs them outward, as
   * a cornice or plinth projecting from walls standing on the footprint's line. */
  ring(w, d, profile, mat, o = {}) {
    return this.add(polyRing(rectPts(w, d), o.out ? outward(profile) : profile, o.caps ?? 'top'), mat, o);
  }
  /** Polygon (array of [x, z], CCW seen from above) profile ring (offsets inward; o.out as ring). */
  polyRing(pts, profile, mat, o = {}) {
    return this.add(polyRing(pts, o.out ? outward(profile) : profile, o.caps ?? 'top'), mat, o);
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
  /** Occlusion crease: a w x h quad facing +z whose top edge sits at o.y (default 0), dark at the
   * top fading out downward (under cornices, entablatures, soffits). o.k = strength 0..1. */
  aoStrip(w, h, o = {}) {
    const q = Math.round((o.k ?? 0.55) * 20);
    return this.quad(w, h, decal(this.lib, 'aoStrip', aoGradient), { ...o, y: (o.y ?? 0) - h / 2, tier: o.tier || 'mid', tint: decalTint(q / 20) });
  }
  /** Contact shadow on the ground along the foot of a +z facing wall: a w x d strip lying at o.y,
   * from the wall line o.z out to o.z + d, darkest at the wall (o.x, o.ry place it). o.k strength. */
  aoGround(w, d, o = {}) {
    const q = Math.round((o.k ?? 0.5) * 20);
    const name = decal(this.lib, 'aoStrip', aoGradient);
    this.at({ x: o.x ?? 0, y: o.y ?? 0, z: o.z ?? 0, ry: o.ry ?? 0 }, () => {
      this.quad(w, d, name, { y: 0.012, z: d / 2, rx: -Math.PI / 2, tier: o.tier || 'mid', tint: decalTint(q / 20) });
    });
  }
  /** Wash-down staining hanging from o.y (top edge) on a +z facing wall: w x h quad, o.k strength
   * (4 levels). Every call draws its own strength, length, width and streak offset from the
   * builder's seeded generator, so a row of bays never repeats one stain. */
  stain(w, h, o = {}) {
    const k = (o.k ?? 0.5) * (0.7 + 0.55 * this.rand());
    const q = Math.max(1, Math.min(4, Math.round(k * 4)));
    // light: a wash reads 10-15 luma darker than the wall, its drips a little more
    const name = decal(this.lib, 'stain', streakTex, 0x1a130c);
    const hh = h * (0.65 + 0.5 * this.rand());
    const ww = w * (0.82 + 0.18 * this.rand());
    const tile = 3.2 + 1.8 * this.rand();
    const u0 = o.seed != null ? (o.seed * 0.618034) % 1 : this.rand();
    const x = (o.x ?? 0) + (w - ww) * (this.rand() - 0.5);
    return this.quad(ww, hh, name, { ...o, x, y: (o.y ?? 0) - hh / 2, uvRect: [u0, 0, u0 + ww / tile, 1], tier: o.tier || 'mid', tint: decalTint(q * 0.11) });
  }
  /** Soft contact occlusion, centred at (o.x, o.y, o.z), facing +z: kind 'band' (vertical, on the wall
   * behind a column) or 'blob' (radial; pass rx: -PI / 2 to lay it on a floor). o.k strength. */
  aoShape(kind, w, h, o = {}) {
    const q = Math.max(1, Math.min(5, Math.round((o.k ?? 0.5) * 5)));
    return this.quad(w, h, decal(this.lib, `ao_${kind}`, () => aoShapeTex(kind)), { ...o, tier: o.tier || 'mid', tint: decalTint(q / 5) });
  }
  /** Gable roof: ridge along x, width w (x), depth d (z), rise h, base at y0. o.ends: material for
   * the two end triangles (default the roof's own); a wall material keeps the tile texture, which
   * streaks when box-mapped onto an upright face, off gable ends that stand proud of the stonework. */
  gable(w, d, h, mat, o = {}) {
    const { ends, ...r } = o;
    const at = { ...r, y: o.y0 ?? o.y ?? 0 };
    if (!ends) return this.add(gableRoof(w, d, h), mat, at);
    this.add(gableEnds(w, d, h), ends, at);
    return this.add(gableRoof(w, d, h, false), mat, at);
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
    const g = new THREE.ExtrudeGeometry(s, { depth: t, bevelEnabled: false, curveSegments: o.curveSegments || 10 });
    g.translate(0, 0, -t);
    if (holes.length && o.reveal !== false) {
      // reveal occlusion: the returns of every opening darken with depth (soffits most), so windows
      // read as cut into the wall rather than painted on it, even in flat light
      const p = g.attributes.position, n = g.attributes.normal;
      const ao = new Float32Array(p.count).fill(1);
      const dref = Math.min(t, 0.55);
      for (let i = 0; i < p.count; i++) {
        if (Math.abs(n.getZ(i)) > 0.5) continue;
        const x = p.getX(i), y = p.getY(i);
        if (Math.abs(Math.abs(x) - w / 2) < 1e-3 || Math.abs(y - h) < 1e-3 || (y < 1e-3 && Math.abs(n.getY(i)) > 0.5)) continue;
        let k = 1 - 0.45 * Math.min(1, -p.getZ(i) / dref);
        if (n.getY(i) < -0.5) k *= 0.72;
        ao[i] = k;
      }
      g.setAttribute('ao', new THREE.BufferAttribute(ao, 1));
    }
    this.add(g, mat, o);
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
        if (o.aoTop && !o.xf) {
          // head shade inside the reveal (sells the depth of the opening from afar)
          const top = hl.y + hl.h;
          this.aoStrip(hl.w + 0.1, Math.min(1.4, hl.h * 0.45), { x: hl.x, y: top, z: -recess + 0.03, k: o.aoTop });
        }
        if (!o.xf && o.blinds !== false && winMat !== 'door' && this.rand() < (o.blindRatio ?? 0.55)) {
          // furnishing behind the glass in about 4 windows in 10: a roller shade, a venetian blind or
          // a Roman shade part-way down, or curtains drawn to the sides with the window's glazing
          // bars and its room (lit at night) showing between them (blindAtlas), each in its own
          // colour (the same two draws as ever, so the lit windows stay where they were)
          const fa = this.rand(), fb = this.rand();
          if (fa < 0.73) {
            const top = hl.arch === true ? hl.y + hl.h - hl.w / 2 : hl.arch === 'seg' ? hl.y + hl.h - hl.w * 0.15 : hl.y + hl.h;
            const kind = fb < 0.32 ? 0 : fb < 0.58 ? 1 : fb < 0.8 ? 2 : 3;
            const full = top - hl.y;
            const bh = kind === 2 ? full : full * (0.15 + (fa / 0.73) * 0.55);
            const tint = BLIND_TINTS[Math.floor(((fb * 7.31) % 1) * BLIND_TINTS.length)];
            const u0 = kind / 4 + 0.006, u1 = (kind + 1) / 4 - 0.006, bw = hl.w - 0.08;
            const fo = { y: top - bh / 2, z: -recess + 0.03, tier: 'near', tint, ao: false };
            const r0 = lit ? 0 : 0.5; // the atlas row: lit from behind after dark, or not
            if (kind === 2) {
              // the two curtains only (the cell's outer 70 px each side): the window stays clear between them
              const cw = bw * 0.27;
              this.quad(cw, bh, 'blind', { ...fo, x: hl.x - (bw - cw) / 2, uvRect: [u0, r0 + 0.004, 0.5 + 70 / 1024, r0 + 0.496] });
              this.quad(cw, bh, 'blind', { ...fo, x: hl.x + (bw - cw) / 2, uvRect: [0.5 + 186 / 1024, r0 + 0.004, u1, r0 + 0.496] });
            } else this.quad(bw, bh, 'blind', { ...fo, x: hl.x, uvRect: [u0, r0, u1, r0 + 0.5 * Math.min(0.99, bh / 2)] });
          }
        }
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
            const tt = o.tier || 'mid';
            if (o.surround !== false && !hl.open) {
              for (const sd of [-1, 1]) this.box(0.16, hl.h + 0.08, 0.1, tr, { x: hl.x + sd * (hl.w / 2 + 0.08), y0: hl.y - 0.04, z: 0.05, tier: tt });
            }
            this.box(hl.w + 0.36, 0.26, 0.12, tr, { x: hl.x, y0: top, z: 0.06, tier: tt });
            this.box(hl.w + 0.56, 0.1, 0.26, tr, { x: hl.x, y0: top + 0.26, z: 0.13, tier: tt });
            if (o.keystone) this.box(0.28, 0.4, 0.2, tr, { x: hl.x, y0: top - 0.08, z: 0.1, tier: tt });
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
    const fluted = o.fluted ?? !this.low;
    const geo = column(h, r, o.order || 'doric', fluted, fluted && !!o.deep);
    let cm = mat;
    if (fluted) {
      // flutes live in a mipmapped normal/AO texture wrapped once around the shaft; their relief
      // relaxes to flat as a flute (1024 / nf texels) closes on 3 pixels, where even the mipped
      // normals beat against the pixel grid into diagonal moire down a tapering shaft
      const nf = (o.order || 'doric') === 'doric' ? 16 : 20;
      const fm = fluteMaps(nf);
      cm = this.lib.variant(mat, `${mat}_fl${nf}`, { mapTex: fm.map, normalTex: fm.normalMap, normalScale: 1, uv: 'keep', far: { px: [9, 20], flat: 1 } });
    }
    for (let i = 0; i < n; i++) {
      const x = n === 1 ? x0 : x0 + ((x1 - x0) * i) / (n - 1);
      this.add(geo, cm, { x, y: y0, z, tier: o.tier || 'mid', uv: 'keep', ry: o.ry || 0 });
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
    const along = o.ry ? { w: 0.3, d: len } : { w: len, d: 0.3 };
    const rt = o.railTier || 'mid';
    this.box(along.w, 0.12, along.d, mat, { x: o.x || 0, z: o.z || 0, y0: (o.y0 || 0) + h - 0.12, tier: rt });
    this.box(o.ry ? 0.24 : len, 0.06, o.ry ? len : 0.24, mat, { x: o.x || 0, z: o.z || 0, y0: (o.y0 || 0) + h - 0.18, tier: rt });
    this.box(o.ry ? 0.34 : len, 0.12, o.ry ? len : 0.34, mat, { x: o.x || 0, z: o.z || 0, y0: o.y0 || 0, tier: rt });
    const np = Math.max(1, Math.round(len / 3.2));
    for (let i = 0; i <= np; i++) {
      const t = -len / 2 + (len * i) / np;
      this.box(0.36, h, 0.36, mat, { x: (o.x || 0) + (o.ry ? 0 : t), z: (o.z || 0) + (o.ry ? t : 0), y0: o.y0 || 0, tier: rt });
    }
  }

  /**
   * A flight of n steps (rise x run) whose bottom riser stands at local z (x, y0, z, ry, tint as for
   * box) and which climbs toward -z. Each tread is its own slab (the texture shifted step by step) with
   * a small nosing lip and a shadow line under it, and each riser darkens toward the nosing, so the
   * flight reads as treads and risers instead of one sloped block. One merged piece: no extra draws.
   * ends: false leaves out the stepped end faces (flights between cheek walls).
   */
  flight(w, n, rise, run, mat, o = {}) {
    const sc = this.lib.def(mat).scale || 2, NOSE = o.noseD ?? 0.035, LIP = Math.min(o.lip ?? 0.04, rise * 0.3);
    // o.nose (default on): a projecting nosing with its shadowed soffit; off for flights mostly seen
    // from afar, where the 4 cm lip is under a pixel and only sparkles. o.riser: the risers' shade.
    // o.courses: the material's courses per texture tile; each riser and tread then sits inside one
    // course, so no course joint runs along a step partway up (stripes and noise at a distance).
    // o.noseD, o.lip: the nosing's projection and depth (deeper reads farther off).
    const nose = o.nose !== false, rk = o.riser ?? 1, C = o.courses || 0;
    const lip = nose ? LIP : 0, nz = nose ? NOSE : 0;
    const P = [], N = [], U = [], A = [];
    const _a = new THREE.Vector3(), _b = new THREE.Vector3();
    // quad a b c d (in order round the edge) facing nrm, uv and ao per corner
    const quad = (q, nrm, uv, ao) => {
      _a.set(q[1][0] - q[0][0], q[1][1] - q[0][1], q[1][2] - q[0][2]);
      _b.set(q[2][0] - q[0][0], q[2][1] - q[0][1], q[2][2] - q[0][2]);
      const flip = _a.cross(_b).dot(_b.set(nrm[0], nrm[1], nrm[2])) < 0;
      const order = flip ? [0, 2, 1, 0, 3, 2] : [0, 1, 2, 0, 2, 3];
      for (const j of order) {
        P.push(q[j][0], q[j][1], q[j][2]);
        N.push(nrm[0], nrm[1], nrm[2]);
        U.push(uv[j][0], uv[j][1]);
        A.push(ao[j]);
      }
    };
    const x0 = -w / 2, x1 = w / 2, ends = o.ends !== false;
    for (let i = 0; i < n; i++) {
      const yb = i * rise, yt = (i + 1) * rise, zf = -i * run, zb = -(i + 1) * run;
      const t = 0.93 + 0.1 * this.rand(), du = i * 0.37;
      // v at the foot of the riser and at the front of the tread
      const vr = C ? ((i * 7) % C + 0.18) / C : i * 0.61 + yb / sc;
      const vt = C ? ((i * 7 + 3) % C + 0.15) / C : i * 0.61 + 0.5;
      const top = i === n - 1 ? 0.94 : 0.8; // the tread darkens toward the riser behind it
      // riser (in the nosing's shade at the top)
      const rh = (yt - lip - yb) / sc;
      quad([[x0, yb, zf], [x1, yb, zf], [x1, yt - lip, zf], [x0, yt - lip, zf]], [0, 0, 1],
        [[x0 / sc + du, vr], [x1 / sc + du, vr], [x1 / sc + du, vr + rh], [x0 / sc + du, vr + rh]],
        [0.78 * t * rk, 0.78 * t * rk, 0.46 * t * rk, 0.46 * t * rk]);
      if (nose) {
        // nosing: soffit and lip face
        quad([[x0, yt - lip, zf], [x1, yt - lip, zf], [x1, yt - lip, zf + nz], [x0, yt - lip, zf + nz]], [0, -1, 0],
          [[x0 / sc + du, vr + rh], [x1 / sc + du, vr + rh], [x1 / sc + du, vr + rh + nz / sc], [x0 / sc + du, vr + rh + nz / sc]], [0.4 * t * rk, 0.4 * t * rk, 0.4 * t * rk, 0.4 * t * rk]);
        quad([[x0, yt - lip, zf + nz], [x1, yt - lip, zf + nz], [x1, yt, zf + nz], [x0, yt, zf + nz]], [0, 0, 1],
          [[x0 / sc + du, vt - lip / sc], [x1 / sc + du, vt - lip / sc], [x1 / sc + du, vt], [x0 / sc + du, vt]], [0.9 * t, 0.9 * t, 1.0 * t, 1.0 * t]);
      }
      // the tread back to the next riser
      quad([[x0, yt, zf + nz], [x1, yt, zf + nz], [x1, yt, zb], [x0, yt, zb]], [0, 1, 0],
        [[x0 / sc + du + 0.5, vt], [x1 / sc + du + 0.5, vt], [x1 / sc + du + 0.5, vt + (run + nz) / sc], [x0 / sc + du + 0.5, vt + (run + nz) / sc]],
        [1.0 * t, 1.0 * t, top * t, top * t]);
      if (ends) {
        for (const [x, s] of [[x0, -1], [x1, 1]]) {
          quad([[x, 0, zf], [x, 0, zb], [x, yt, zb], [x, yt, zf]], [s, 0, 0],
            [[zf / sc, 0], [zb / sc, 0], [zb / sc, yt / sc], [zf / sc, yt / sc]], [0.9, 0.9, 0.9, 0.9]);
        }
      }
    }
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(P, 3));
    g.setAttribute('normal', new THREE.Float32BufferAttribute(N, 3));
    g.setAttribute('uv', new THREE.Float32BufferAttribute(U, 2));
    g.setAttribute('ao', new THREE.Float32BufferAttribute(A, 1));
    return this.add(g, mat, { ...o, y: o.y0 || 0, uv: 'keep', keep: true });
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

  /**
   * Merge buckets into meshes; returns { group, tiers: {base, mid, near, far}, ranged, bounds, tris }.
   * Each material is ONE mesh across its tiers (batch.js: a draw range per tier state, set by
   * index.js), and the casting triangles of each tier go to a few shadow-only proxies. Materials
   * whose depth pass reads more than positions (alpha-tested cut-outs) keep a mesh per tier.
   */
  finish(name) {
    const group = new THREE.Group();
    group.name = `landmark:${name}`;
    const tiers = {};
    for (const t of [...TIERS, 'far']) {
      tiers[t] = new THREE.Group();
      tiers[t].name = t;
      group.add(tiers[t]);
    }
    const lod = new THREE.Group();
    lod.name = 'lod';
    group.add(lod);
    const byMat = new Map();
    for (const { matName, tier, geos } of this.buckets.values()) {
      if (!byMat.has(matName)) byMat.set(matName, {});
      byMat.get(matName)[tier] = geos;
    }
    const ranged = [];
    const bounds = new THREE.Box3();
    const proxies = { far: new ShadowProxies(), base: new ShadowProxies(), mid: new ShadowProxies() };
    let tris = 0;
    for (const [matName, byTier] of byMat) {
      const mat = this.lib.get(matName);
      const mdef = this.lib.def(matName);
      const parts = {};
      for (const t of RANGE_ORDER) {
        const geos = byTier[t];
        if (!geos) continue;
        const g = geos.length === 1 ? geos[0] : mergeGeometries(geos, false);
        for (const x of geos) if (x !== g) x.dispose();
        if (!g) continue;
        parts[t] = g;
        tris += (g.index ? g.index.count : g.attributes.position.count) / 3;
      }
      if (parts.base) {
        parts.base.computeBoundingBox();
        bounds.union(parts.base.boundingBox);
      }
      const casts = mdef.castShadow !== false;
      const mesh = rangeable(mat) ? rangedMesh(parts, mat) : null;
      if (mesh) {
        mesh.geometry.computeBoundingSphere();
        mesh.castShadow = false;
        mesh.receiveShadow = mdef.receiveShadow !== false;
        mesh.name = `${name}:${matName}:lod`;
        mesh.matrixAutoUpdate = false;
        mesh.updateMatrix();
        lod.add(mesh);
        ranged.push(mesh);
        // near-tier detail (balusters, muntins, spears, blinds) is sub-texel in the shadow map: skip it
        if (casts) for (const t of ['far', 'base', 'mid']) if (parts[t]) proxies[t].add(parts[t], mat);
        for (const t of RANGE_ORDER) if (parts[t] && parts[t] !== mesh.geometry) parts[t].dispose();
        continue;
      }
      for (const t of RANGE_ORDER) {
        if (!parts[t]) continue;
        parts[t].computeBoundingSphere();
        const m = new THREE.Mesh(parts[t], mat);
        m.castShadow = casts && t !== 'near';
        m.receiveShadow = mdef.receiveShadow !== false;
        m.name = `${name}:${matName}:${t}`;
        m.matrixAutoUpdate = false;
        m.updateMatrix();
        tiers[t].add(m);
      }
    }
    for (const t of ['far', 'base', 'mid']) for (const p of proxies[t].build(`${name}:${t}`)) tiers[t].add(p);
    for (const { object, tier } of this.extra) tiers[tier || 'base'].add(object);
    this.buckets.clear();
    return { group, tiers, tris, ranged, bounds };
  }
}

// ------------------------------------------------------------------ geometry functions

const outward = (profile) => profile.map(([off, y]) => [-off, y]);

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
/**
 * Decals (occlusion creases, contact shadows, wash-down stains): one material per kind whatever the
 * strength; each quad carries its opacity in its vertex colour (red channel), which the shader reads
 * as alpha (materials.js decalAlpha), so a landmark's decals of a kind are one mesh and one draw.
 */
function decal(lib, name, tex, color = 0x000000) {
  if (!lib.defs[name]) lib.define(name, { mapTex: tex(), color, transparent: true, opacity: 1, rough: 1, uv: 'keep', ao: false, vertexColors: true, decalAlpha: true, castShadow: false, receiveShadow: false });
  return name;
}
const decalTint = (a) => new THREE.Color().setRGB(a, a, a, THREE.LinearSRGBColorSpace);

export function lathe(profile, seg = 24, scale = 2, phiStart = 0, phiLength = Math.PI * 2) {
  const pts = profile.map(([r, y]) => new THREE.Vector2(Math.max(r, 0.0001), y));
  const g = new THREE.LatheGeometry(pts, seg, phiStart, phiLength);
  // arc length along the profile
  const lens = [0];
  for (let i = 1; i < pts.length; i++) lens.push(lens[i - 1] + pts[i].distanceTo(pts[i - 1]));
  let rAvg = 0;
  for (const p of pts) rAvg += p.x;
  rAvg /= pts.length;
  // a full turn wraps a whole number of texture tiles (no seam where the lathe closes)
  const full = phiLength >= Math.PI * 2 - 1e-6;
  const reps = full ? Math.max(1, Math.round((rAvg * phiLength) / scale)) : (rAvg * phiLength) / scale;
  const uv = g.attributes.uv;
  for (let i = 0; i < uv.count; i++) {
    const j = Math.round(uv.getY(i) * (pts.length - 1));
    uv.setXY(i, uv.getX(i) * reps, lens[Math.min(j, lens.length - 1)] / scale);
  }
  return g;
}

function latheUV(g, r, h, scale, thetaLength = Math.PI * 2) {
  const uv = g.attributes.uv;
  const circ = thetaLength * r;
  const reps = thetaLength >= Math.PI * 2 - 1e-6 ? Math.max(1, Math.round(circ / scale)) : circ / scale;
  for (let i = 0; i < uv.count; i++) uv.setXY(i, uv.getX(i) * reps, (uv.getY(i) * h) / scale);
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
  } else if (h.arch === 'pointed') {
    // Gothic two-centred arch: radius 0.8 w, centres inside the springing points
    const r = h.w * 0.8, rise = Math.sqrt(r * r - (h.w / 2) * (h.w / 2)), ys = y1 - rise;
    const a = Math.acos((r - h.w / 2) / r);
    p.moveTo(x0, y0).lineTo(x1, y0).lineTo(x1, ys);
    p.absarc(x1 - r, ys, r, 0, a, false);
    p.absarc(x0 + r, ys, r, Math.PI - a, Math.PI, false);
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

export function gableRoof(w, d, h, ends = true) {
  const hw = w / 2, hd = d / 2;
  const v = [
    // south slope
    [-hw, 0, hd], [hw, 0, hd], [hw, h, 0], [-hw, 0, hd], [hw, h, 0], [-hw, h, 0],
    // north slope
    [hw, 0, -hd], [-hw, 0, -hd], [-hw, h, 0], [hw, 0, -hd], [-hw, h, 0], [hw, h, 0],
  ];
  if (ends) return flatGeo(v.concat(gableEndVerts(hw, hd, h)));
  return flatGeo(v);
}

/** The two upright end triangles of gableRoof(w, d, h) on their own. */
export function gableEnds(w, d, h) {
  return flatGeo(gableEndVerts(w / 2, d / 2, h));
}

function gableEndVerts(hw, hd, h) {
  return [
    [hw, 0, hd], [hw, 0, -hd], [hw, h, 0],
    [-hw, 0, -hd], [-hw, 0, hd], [-hw, h, 0],
  ];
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

// behind the glass (a little darker than in the open): ivory, cream, linen, sage, dusty blue, taupe, oxblood
const BLIND_TINTS = [0xdcd6ca, 0xd6c8ac, 0xc9c2b2, 0xa9b29a, 0x9aa6b0, 0xb0a08a, 0x9a6a5c, 0xe2ded6];
const columnCache = new Map();
/** Shaft radius at height fraction t: entasis (slight swell low, taper to 0.84 r at the neck). */
function entasis(r, t) {
  return r * (1 - 0.16 * Math.pow(t, 1.5) + 0.012 * Math.sin(Math.PI * Math.min(1, t * 1.6)));
}
/** One acanthus leaf: a cupped, bent strip rising from radius r0, tip curling outward. */
function acanthus(w, h, r0, lean, curl) {
  const g = new THREE.PlaneGeometry(w, h, 4, 6).translate(0, h / 2, 0);
  const p = g.attributes.position;
  for (let i = 0; i < p.count; i++) {
    const x = p.getX(i), y = p.getY(i);
    const t = Math.min(1, Math.max(0, y / h)), u = x / (w / 2);
    // taper the leaf to a point, cup across the width, lean out, curl the tip forward and down
    const taper = 1 - 0.75 * Math.pow(t, 1.6);
    let z = r0 + lean * t * t - 0.22 * w * u * u;
    let yy = y;
    if (t > 0.72) {
      const k = (t - 0.72) / 0.28;
      z += curl * k * k;
      yy -= curl * 0.6 * k * k;
    }
    p.setXYZ(i, x * taper, yy, z);
  }
  g.computeVertexNormals();
  return g;
}
/** Volute: a short scroll cylinder with a spiral bead on its face. */
function volute(r, len) {
  const parts = [new THREE.CylinderGeometry(r, r, len, 14).rotateX(Math.PI / 2)];
  for (const s of [-1, 1]) {
    const pts = [];
    for (let i = 0; i <= 24; i++) {
      const a = (i / 24) * Math.PI * 3.2;
      const rr = r * (0.95 - (i / 24) * 0.7);
      pts.push(new THREE.Vector3(Math.cos(a) * rr, Math.sin(a) * rr, (s * len) / 2));
    }
    parts.push(new THREE.TubeGeometry(new THREE.CatmullRomCurve3(pts), 24, r * 0.09, 4, false));
    parts.push(new THREE.SphereGeometry(r * 0.22, 8, 6).translate(0, 0, (s * len) / 2));
  }
  return mergeAll(parts);
}
/** Classical column (moulded base, fluted shaft with entasis, carved capital) of height h, radius r. */
export function column(h, r, order = 'doric', fluted = true, deep = false) {
  const key = `${h.toFixed(2)}|${r.toFixed(3)}|${order}|${fluted}|${deep}`;
  if (columnCache.has(key)) return columnCache.get(key);
  const parts = [];
  const capH = order === 'corinthian' ? r * 2.5 : order === 'ionic' ? r * 1.15 : r * 0.9;
  const baseH = order === 'doric' ? 0 : r * 0.9;
  const shaftH = h - capH - baseH;
  if (baseH > 0) {
    // square plinth + attic base (torus, scotia, torus)
    parts.push(new THREE.BoxGeometry(r * 2.7, baseH * 0.32, r * 2.7).translate(0, baseH * 0.16, 0));
    const tor = [];
    for (let i = 0; i <= 6; i++) {
      const a = -Math.PI / 2 + (i / 6) * Math.PI;
      tor.push([r * 1.18 + Math.cos(a) * baseH * 0.13, baseH * 0.45 + Math.sin(a) * baseH * 0.13]);
    }
    const prof = [[r * 1.3, baseH * 0.32], ...tor, [r * 1.08, baseH * 0.62], [r * 1.03, baseH * 0.7]];
    for (let i = 0; i <= 5; i++) {
      const a = -Math.PI / 2 + (i / 5) * Math.PI;
      prof.push([r * 1.07 + Math.cos(a) * baseH * 0.1, baseH * 0.82 + Math.sin(a) * baseH * 0.1]);
    }
    prof.push([r * 1.0, baseH]);
    parts.push(lathe(prof, 24, 1));
  }
  const rows = 9;
  let shaft = null;
  if (fluted) {
    // smooth entasis shaft with u = 0..1 around (flutes come from the column material's maps)
    const pts = [];
    for (let j = 0; j <= rows; j++) pts.push(new THREE.Vector2(entasis(r, j / rows), (shaftH * j) / rows));
    const nf = order === 'doric' ? 16 : 20;
    shaft = new THREE.LatheGeometry(pts, deep ? nf * 4 : 40).translate(0, baseH, 0);
    if (deep) {
      // real scalloped flutes (same phase as the flute maps) so the silhouette reads up close; the
      // shaft keeps its smooth normals and the shading of the flutes comes from the mipmapped flute
      // normal map alone (per-vertex flute normals alias into diagonal moire a few pixels per flute)
      const sp = shaft.attributes.position, np = pts.length;
      for (let i = 0; i < sp.count; i++) {
        const f = ((Math.floor(i / np) / (nf * 4)) * nf) % 1, q = (f - 0.5) / 0.37;
        const k = 1 - 0.075 * (Math.abs(q) >= 1 ? 0 : Math.sqrt(1 - q * q));
        sp.setX(i, sp.getX(i) * k);
        sp.setZ(i, sp.getZ(i) * k);
      }
    }
    parts.push(shaft);
  } else {
    const prof = [];
    for (let j = 0; j <= rows; j++) prof.push([entasis(r, j / rows), (shaftH * j) / rows]);
    parts.push(lathe(prof, 20, 1).translate(0, baseH, 0));
  }
  const y = baseH + shaftH;
  const rn = r * 0.84; // neck radius
  // astragal ring at the neck
  parts.push(lathe([[rn, 0], [rn * 1.08, r * 0.04], [rn * 1.08, r * 0.1], [rn, r * 0.14]], 20, 1).translate(0, y - r * 0.14, 0));
  if (order === 'doric') {
    parts.push(lathe([[rn, 0], [rn * 1.06, capH * 0.12], [r * 1.0, capH * 0.2], [r * 1.22, capH * 0.5], [r * 1.26, capH * 0.6]], 24, 1).translate(0, y, 0));
    parts.push(new THREE.BoxGeometry(r * 2.6, capH * 0.4, r * 2.6).translate(0, y + capH * 0.8, 0));
  } else if (order === 'ionic') {
    // echinus with egg-and-dart beads, scroll volutes, thin moulded abacus
    parts.push(setAO(lathe([[rn, 0], [r * 1.0, capH * 0.18], [r * 1.12, capH * 0.38], [r * 1.05, capH * 0.5]], 24, 1), 0.55).translate(0, y, 0));
    for (let i = 0; i < 16; i++) {
      const a = (i / 16) * Math.PI * 2;
      parts.push(setAO(new THREE.SphereGeometry(r * 0.105, 6, 4).scale(1, 1.45, 0.75), 0.95).translate(Math.sin(a) * r * 1.1, y + capH * 0.3, Math.cos(a) * r * 1.1));
    }
    const vol = setAO(volute(r * 0.44, r * 2.1), (x, yy, z) => 0.7 + 0.3 * Math.min(1, Math.abs(z) / (r * 1.0)));
    parts.push(vol.clone().translate(-r * 1.08, y + capH * 0.42, 0), vol.clone().translate(r * 1.08, y + capH * 0.42, 0));
    parts.push(setAO(new THREE.BoxGeometry(r * 2.16, capH * 0.26, r * 2.0), 0.7).translate(0, y + capH * 0.66, 0));
    parts.push(new THREE.BoxGeometry(r * 2.5, capH * 0.12, r * 2.3).translate(0, y + capH * 0.85, 0));
    parts.push(new THREE.BoxGeometry(r * 2.4, capH * 0.1, r * 2.2).translate(0, y + capH * 0.95, 0));
  } else {
    // corinthian: bell, two rows of curled acanthus leaves, caulicoli, corner volutes, concave abacus, rosette
    parts.push(setAO(lathe([[rn, 0], [rn * 1.02, capH * 0.1], [r * 0.98, capH * 0.5], [r * 1.12, capH * 0.78], [r * 1.22, capH * 0.84]], 20, 1), (x, yy) => 0.5 + 0.4 * Math.min(1, yy / (capH * 0.84))).translate(0, y, 0));
    const leafAO = (h0) => (x, yy) => 0.55 + 0.45 * Math.min(1, Math.max(0, yy / h0));
    for (let i = 0; i < 8; i++) {
      const a = (i / 8) * Math.PI * 2;
      parts.push(setAO(acanthus(r * 0.66, capH * 0.42, rn * 0.98, r * 0.2, r * 0.17), leafAO(capH * 0.42)).rotateY(a).translate(0, y + capH * 0.02, 0));
      parts.push(setAO(acanthus(r * 0.6, capH * 0.44, rn * 1.02, r * 0.27, r * 0.19), leafAO(capH * 0.44)).rotateY(a + Math.PI / 8).translate(0, y + capH * 0.3, 0));
    }
    for (let i = 0; i < 4; i++) {
      const a = (i / 4) * Math.PI * 2 + Math.PI / 4;
      const v = volute(r * 0.17, r * 0.22);
      v.rotateY(a + Math.PI / 2).translate(Math.sin(a) * r * 1.42, y + capH * 0.78, Math.cos(a) * r * 1.42);
      parts.push(v);
      parts.push(acanthus(r * 0.34, capH * 0.3, r * 1.0, r * 0.32, r * 0.1).rotateY(a).translate(0, y + capH * 0.52, 0));
    }
    // concave-sided abacus
    const A = r * 1.5, sag = r * 0.28;
    const sh = new THREE.Shape();
    const c = [[-A, -A], [A, -A], [A, A], [-A, A]];
    sh.moveTo(c[0][0] + 0.12 * r, c[0][1]);
    for (let k = 0; k < 4; k++) {
      const p0 = c[k], p1 = c[(k + 1) % 4];
      const mx = (p0[0] + p1[0]) / 2, my = (p0[1] + p1[1]) / 2;
      const nx = -Math.sign(mx) * (Math.abs(mx) > 1e-6 ? 1 : 0), ny = -Math.sign(my) * (Math.abs(my) > 1e-6 ? 1 : 0);
      sh.quadraticCurveTo(mx + nx * sag * 2, my + ny * sag * 2, p1[0], p1[1]);
    }
    const ab = new THREE.ExtrudeGeometry(sh, { depth: capH * 0.14, bevelEnabled: false, curveSegments: 6 }).rotateX(-Math.PI / 2);
    parts.push(ab.translate(0, y + capH * 0.86, 0));
    for (let i = 0; i < 4; i++) {
      const a = (i / 4) * Math.PI * 2;
      parts.push(new THREE.SphereGeometry(r * 0.12, 8, 6).scale(1, 1, 0.5).translate(Math.sin(a) * r * 1.26, y + capH * 0.93, Math.cos(a) * r * 1.26));
    }
  }
  if (shaft) {
    // base and capital sample the flat fillet of the flute texture
    for (const p of parts) {
      if (p === shaft) continue;
      const n = p.attributes.position.count;
      const uv = new Float32Array(n * 2);
      for (let i = 0; i < n; i++) uv[i * 2 + 1] = 0.5;
      p.setAttribute('uv', new THREE.BufferAttribute(uv, 2));
    }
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
  const per = 6;
  const seg = flutes * per;
  const pos = [], idx = [], aos = [];
  // per-flute profile: fillet (u < 0.14 or u > 0.86), semicircular scoop between
  const prof = [];
  for (let k = 0; k <= per; k++) {
    const u = k / per;
    const q = (u - 0.5) / 0.36;
    prof.push(Math.abs(q) >= 1 ? 0 : Math.sqrt(1 - q * q));
  }
  for (let j = 0; j <= rows; j++) {
    const t = j / rows;
    const y = h * t;
    // entasis: slight swell in the lower third
    const r = entasis(r0, t) * (r1 / (r0 * 0.84));
    for (let i = 0; i <= seg; i++) {
      const a = (i / seg) * Math.PI * 2;
      const d = prof[i % per === 0 ? 0 : i % per];
      const rr = r * (1 - 0.085 * d);
      pos.push(Math.sin(a) * rr, y, Math.cos(a) * rr);
      aos.push(1 - 0.42 * d);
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
  g.setAttribute('ao', new THREE.Float32BufferAttribute(aos, 1));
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
      mergeAll([
        new THREE.BoxGeometry(0.17, h * 0.1, 0.17).translate(0, h * 0.05, 0),
        lathe([[0.075, h * 0.1], [0.06, h * 0.15], [0.07, h * 0.2], [0.1, h * 0.34], [0.108, h * 0.42], [0.09, h * 0.52], [0.05, h * 0.68], [0.042, h * 0.74], [0.06, h * 0.8], [0.065, h * 0.86], [0.05, h * 0.9]], 12, 0.5),
        new THREE.BoxGeometry(0.16, h * 0.1, 0.16).translate(0, h * 0.95, 0),
      ]),
    );
  }
  return balusterCache.get(key);
}

/** Merge geometries of mixed index/attribute layout into one indexed geometry (position/normal/uv). */
export function mergeAll(geos) {
  const prepared = geos.map((g) => {
    let q = g;
    for (const k of Object.keys(q.attributes)) if (k !== 'position' && k !== 'normal' && k !== 'uv' && k !== 'ao') q.deleteAttribute(k);
    if (!q.attributes.normal) q.computeVertexNormals();
    if (!q.attributes.uv) q.setAttribute('uv', new THREE.BufferAttribute(new Float32Array(q.attributes.position.count * 2), 2));
    return ensureIndex(q);
  });
  if (prepared.some((q) => q.attributes.ao)) {
    for (const q of prepared) if (!q.attributes.ao) q.setAttribute('ao', new THREE.BufferAttribute(new Float32Array(q.attributes.position.count).fill(1), 1));
  }
  return mergeGeometries(prepared, false);
}

/** Bake an ambient-occlusion multiplier into g ('ao' attribute): constant or fn(x, y, z) -> 0..1. */
export function setAO(g, v) {
  const p = g.attributes.position;
  const a = new Float32Array(p.count);
  for (let i = 0; i < p.count; i++) a[i] = typeof v === 'function' ? v(p.getX(i), p.getY(i), p.getZ(i)) : v;
  g.setAttribute('ao', new THREE.BufferAttribute(a, 1));
  return g;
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
