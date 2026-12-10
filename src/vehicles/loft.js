import * as THREE from 'three';
import { monotone, clamp, lerp, smooth } from './curves.js';

// Parametric car body surface S(d, t, side).
//   d    : metres from the front bumper (0) to the rear bumper (L)
//   t    : 0 = bottom centre, 1 = roof centre, measured around one half of the cross-section
//   side : -1 = left (driver side, -x), +1 = right (+x)
// Model space: x right, y up, front of the car at z = -L/2 (vehicles face -z).
// Key t values along the half cross-section:
export const T = {
  bottom: 0, // K0 underbody centre
  rockerIn: 0.05, // K1 start of the rocker roll-under
  side: 0.1, // K3 lower body side
  belt: 0.46, // K6 shoulder / belt line
  gh0: 0.5, // K7 greenhouse base (window sill)
  gh1: 0.74, // K8 greenhouse top (roof rail)
  roof: 0.8, // K10 roof edge
  top: 1, // K11 roof centre
};
const SEG_T = [T.bottom, T.rockerIn, T.side, T.belt, T.gh0, T.gh1, T.roof, T.top];

export class BodySurface {
  constructor(spec, detail = 1) {
    const b = spec.body;
    this.spec = spec;
    this.L = spec.L;
    this.b = b;
    this.top = monotone(b.top);
    this.belt = monotone(b.belt);
    this.bottom = monotone(b.bottom);
    this.halfW = monotone(b.halfW);
    this.keel = b.keel ? monotone(b.keel) : null;
    this.roofHalfW = b.roofHalfW;
    this.ghFull = b.ghFull ?? 0.42;
    this.detail = detail;
    this.arches = (spec.axles || []).map((d) => ({ d, y: spec.wheelR, r: spec.wheelR + (b.archGap ?? 0.06), flare: b.flare ?? 0.01 }));
    // t samples for meshing
    // close range: denser rows across the shoulder, belt and hood crown so highlights run smooth
    const per = detail >= 2 ? [6, 4, 12, 4, 9, 6, 10] : detail >= 1 ? [4, 3, 8, 3, 6, 4, 7] : detail >= 0 ? [1, 2, 4, 1, 2, 2, 3] : [1, 1, 2, 1, 1, 1, 2];
    const ts = [];
    for (let s = 0; s < SEG_T.length - 1; s++) for (let k = 0; k < per[s]; k++) ts.push(lerp(SEG_T[s], SEG_T[s + 1], k / per[s]));
    ts.push(1);
    this.tSamples = ts;
    this._cacheD = NaN;
    this._p = {};
  }

  /** Cross-section parameters at station d. */
  params(d) {
    if (d === this._cacheD) return this._p;
    const b = this.b, p = this._p;
    let yB = this.bottom(d);
    let flare = 0;
    for (const a of this.arches) {
      const dd = Math.abs(d - a.d);
      const blend = 0.06;
      if (dd < a.r + blend) {
        const ay = dd < a.r ? a.y + Math.sqrt(a.r * a.r - dd * dd) : a.y;
        const k = dd < a.r ? 1 : 1 - smooth(a.r, a.r + blend, dd);
        yB = Math.max(yB, lerp(yB, ay, k));
      }
      if (dd < a.r * 1.4) flare = Math.max(flare, a.flare * (0.5 + 0.5 * Math.cos((dd / (a.r * 1.4)) * Math.PI)));
    }
    const yTopRaw = this.top(d);
    const yBelt = Math.min(this.belt(d), yTopRaw - 0.012);
    const w = this.halfW(d) + flare;
    const gh = yTopRaw - yBelt;
    const g = clamp(gh / this.ghFull, 0, 1);
    const wGH0 = w - (b.shoulder ?? 0.05);
    const wC = Math.min(wGH0, lerp(wGH0, this.roofHalfW, Math.pow(g, 0.8)));
    const rR = Math.max(0, Math.min(b.roofR ?? 0.07, gh * 0.45, wC * 0.4));
    const side = yBelt - yB;
    const rB = Math.max(0.005, Math.min(b.rocker ?? 0.07, side * 0.3));
    p.yB = yB;
    p.keel = this.keel ? this.keel(d) : 0;
    p.yBelt = yBelt;
    p.yTop = yTopRaw;
    p.w = w;
    p.wGH0 = wGH0;
    p.wC = wC;
    p.rR = rR;
    p.rB = rB;
    p.g = g;
    p.crown = lerp(b.crownHood ?? 0.025, b.crownRoof ?? 0.03, g);
    p.bulge = (b.bulge ?? 0.02) * clamp(side / 0.5, 0, 1);
    p.roll = b.roll ?? 0.03;
    // end rounding (rounded-box squeeze toward the section centre): plan (x) and elevation (y) radii
    const ends = (eF, eR, kmin) => {
      if (d < eF) return kmin + (1 - kmin) * Math.sqrt(Math.max(0, 1 - (1 - d / eF) ** 2));
      if (this.L - d < eR) return kmin + (1 - kmin) * Math.sqrt(Math.max(0, 1 - (1 - (this.L - d) / eR) ** 2));
      return 1;
    };
    p.kx = ends(b.endF ?? 0.2, b.endR ?? 0.18, b.kmin ?? 0.8);
    p.ky = ends(b.endFy ?? b.endF ?? 0.2, b.endRy ?? b.endR ?? 0.18, b.kminY ?? b.kmin ?? 0.8);
    p.cy = (yB + yTopRaw) / 2;
    this._cacheD = d;
    return p;
  }

  /** Half-section point (x >= 0, y) at parameter t for station d. Writes into out {x, y}. */
  section(d, t, out) {
    const p = this.params(d);
    let x, y;
    t = clamp(t, 0, 1);
    if (t <= T.rockerIn) {
      const u = t / T.rockerIn;
      x = lerp(0, p.w - p.rB, u);
      y = lerp(p.yB - p.keel, p.yB, Math.pow(u, 0.7));
    } else if (t <= T.side) {
      const u = (t - T.rockerIn) / (T.side - T.rockerIn);
      const a = -Math.PI / 2 + u * (Math.PI / 2);
      x = p.w - p.rB + p.rB * Math.cos(a);
      y = p.yB + p.rB + p.rB * Math.sin(a);
    } else if (t <= T.belt) {
      const u = (t - T.side) / (T.belt - T.side);
      y = lerp(p.yB + p.rB, p.yBelt, u);
      x = p.w + p.bulge * Math.sin(Math.PI * Math.pow(u, 0.85)) - p.roll * smooth(0.72, 1, u) ** 1.5;
    } else if (t <= T.gh0) {
      const u = (t - T.belt) / (T.gh0 - T.belt);
      const x0 = p.w - p.roll, y0 = p.yBelt;
      const x1 = p.wGH0, y1 = p.yBelt + Math.min(0.012, (p.yTop - p.yBelt) * 0.3);
      x = lerp(x0, x1, u);
      y = lerp(y0, y1, Math.sin((u * Math.PI) / 2));
    } else if (t <= T.gh1) {
      const u = (t - T.gh0) / (T.gh1 - T.gh0);
      const y0 = p.yBelt + Math.min(0.012, (p.yTop - p.yBelt) * 0.3);
      const y1 = Math.max(y0, p.yTop - p.rR);
      x = lerp(p.wGH0, p.wC, u) + 0.014 * p.g * Math.sin(Math.PI * u);
      y = lerp(y0, y1, u);
    } else if (t <= T.roof) {
      const u = (t - T.gh1) / (T.roof - T.gh1);
      const a = u * (Math.PI / 2);
      x = p.wC - p.rR + p.rR * Math.cos(a);
      y = Math.max(p.yBelt, p.yTop - p.rR) + p.rR * Math.sin(a);
    } else {
      const u = (t - T.roof) / (T.top - T.roof);
      const x0 = p.wC - p.rR;
      x = x0 * (1 - u);
      y = p.yTop + p.crown * (1 - (1 - u) * (1 - u));
    }
    out.x = x * p.kx;
    out.y = p.cy + (y - p.cy) * p.ky;
    return out;
  }

  /** Full surface point. t may lie in [-1, 2]; values outside [0,1] wrap to the other side. */
  point(d, t, side, out = new THREE.Vector3()) {
    if (t < 0) {
      t = -t;
      side = -side;
    } else if (t > 1) {
      t = 2 - t;
      side = -side;
    }
    d = clamp(d, 0, this.L);
    const s = this.section(d, t, _s);
    return out.set(s.x * side, s.y, d - this.L / 2);
  }

  /** Outward unit normal at (d, t, side). */
  normal(d, t, side, out = new THREE.Vector3()) {
    const L = this.L;
    let ed = 0.004;
    const d0 = Math.max(0, d - ed), d1 = Math.min(L, d + ed);
    this.point(d1, t, side, _a);
    this.point(d0, t, side, _b);
    _du.subVectors(_a, _b);
    let et = 0.004;
    for (let i = 0; i < 5; i++) {
      this.point(d, t + et, side, _a);
      this.point(d, t - et, side, _b);
      _dt.subVectors(_a, _b);
      if (_dt.lengthSq() > 1e-8) break;
      et *= 3;
    }
    if (_du.lengthSq() < 1e-10) _du.set(0, 0, 1);
    out.crossVectors(_dt, _du);
    if (side < 0) out.negate();
    if (out.lengthSq() < 1e-14) {
      // fully degenerate (collapsed greenhouse at the very tip): point away from the section centre
      const p = this.point(d, t, side, _a);
      out.set(p.x, p.y - this.params(d).cy, 0);
    }
    out.normalize();
    // robust orientation check against the section centre
    const p = this.point(d, t, side, _a);
    const cy = this.params(clamp(d, 0, L)).cy;
    const ox = p.x, oy = p.y - cy;
    let oz = 0;
    if (d < 0.05) oz = -1;
    else if (d > L - 0.05) oz = 1;
    if (out.x * ox + out.y * oy + out.z * oz * 0.5 < 0) out.negate();
    return out;
  }

  /** Station list with extra required stations merged in (window/door boundaries etc). */
  stations(extra = [], spacing) {
    const L = this.L;
    const sp = spacing ?? (this.detail >= 2 ? 0.07 : this.detail >= 1 ? 0.105 : 0.22);
    const set = new Set();
    const add = (d) => set.add(Math.round(clamp(d, 0, L) * 10000) / 10000);
    for (let d = 0; d <= L; d += sp) add(d);
    add(L);
    const b = this.b;
    const nEnd = this.detail >= 2 ? 12 : this.detail >= 1 ? 7 : 3;
    for (let i = 0; i <= nEnd; i++) {
      const th = (i / nEnd) * (Math.PI / 2);
      add((b.endF ?? 0.2) * (1 - Math.cos(th)));
      add(L - (b.endR ?? 0.18) * (1 - Math.cos(th)));
    }
    for (const a of this.arches) {
      // cosine spacing: stations crowd the steep ends of the arch so the opening reads round, not stepped
      const n = this.detail >= 2 ? 40 : this.detail >= 1 ? 30 : 8;
      for (let i = 0; i <= n; i++) add(a.d - a.r * Math.cos((Math.PI * i) / n));
      add(a.d - a.r - 0.002);
      add(a.d + a.r + 0.002);
      add(a.d - a.r - 0.03);
      add(a.d + a.r + 0.03);
      add(a.d - a.r - 0.06);
      add(a.d + a.r + 0.06);
    }
    for (const d of extra) add(d);
    return [...set].sort((x, y) => x - y);
  }
}
const _s = { x: 0, y: 0 };
const _a = new THREE.Vector3(), _b = new THREE.Vector3(), _du = new THREE.Vector3(), _dt = new THREE.Vector3();

/** Livery UV for a body point: u along the length, v wraps the section (left side 0..0.5, right 0.5..1). */
export function liveryUV(surf, d, t, side) {
  const u = d / surf.L;
  const v = side < 0 ? t * 0.5 : 1 - t * 0.5;
  return [u, v * LIVERY_BODY_V];
}
/** The livery canvas reserves the top strip for flat swatches. */
export const LIVERY_BODY_V = 0.875;
export const SWATCH = {
  primary: [0.06, 0.94],
  black: [0.31, 0.94],
  secondary: [0.56, 0.94],
  dark: [0.81, 0.94],
};

const _p = new THREE.Vector3(), _n = new THREE.Vector3();

/**
 * Emit the body grid into geo, skipping quads inside any hole {d0,d1,t0,t1}.
 * ao(d, t) optional vertex-colour (baked occlusion) function.
 */
export function emitBody(geo, surf, stations, holes = [], ao = null) {
  const ts = surf.tSamples;
  for (const side of [-1, 1]) {
    const base = geo.count;
    for (let i = 0; i < stations.length; i++) {
      const d = stations[i];
      for (let j = 0; j < ts.length; j++) {
        const t = ts[j];
        surf.point(d, t, side, _p);
        surf.normal(d, t, side, _n);
        const [u, v] = liveryUV(surf, d, t, side);
        const c = ao ? ao(d, t) : 1;
        geo.vert(_p.x, _p.y, _p.z, _n.x, _n.y, _n.z, u, v, c, c, c);
      }
    }
    const nt = ts.length;
    for (let i = 0; i < stations.length - 1; i++) {
      const dc = (stations[i] + stations[i + 1]) / 2;
      for (let j = 0; j < nt - 1; j++) {
        const tc = (ts[j] + ts[j + 1]) / 2;
        let skip = false;
        for (const h of holes) {
          if (dc > h.d0 && dc < h.d1 && tc > h.t0 && tc < h.t1) {
            skip = true;
            break;
          }
        }
        if (skip) continue;
        const a = base + i * nt + j, b = a + 1, c = a + nt, e = c + 1;
        if (side > 0) {
          geo.tri(a, b, c);
          geo.tri(b, e, c);
        } else {
          geo.tri(a, c, b);
          geo.tri(b, c, e);
        }
      }
    }
  }
}

/**
 * Emit a surface patch following the body. o:
 *   d0, d1   number or fn(t) -> d     t0, t1 numbers
 *   nd, nt   subdivisions (nt optional: uses body t samples inside [t0,t1])
 *   sides    [-1, 1] by default
 *   offset   metres along the normal (negative = inward)
 *   flip     reverse facing (for interior liners)
 *   uv       'livery' | [u0,v0,u1,v1] atlas rect (local 0..1 across the patch) | [u,v] constant
 *   color    [r,g,b] or fn(d,t)->c
 *   mirrorU  flip local u on the left side so textures read symmetrically
 */
export function emitPatch(geo, surf, o) {
  const f0 = typeof o.d0 === 'function' ? o.d0 : () => o.d0;
  const f1 = typeof o.d1 === 'function' ? o.d1 : () => o.d1;
  let trows;
  if (o.nt) {
    trows = [];
    for (let j = 0; j <= o.nt; j++) trows.push(lerp(o.t0, o.t1, j / o.nt));
  } else {
    trows = [o.t0];
    for (const t of surf.tSamples) if (t > o.t0 + 1e-6 && t < o.t1 - 1e-6) trows.push(t);
    trows.push(o.t1);
  }
  const nd = Math.max(1, o.nd ?? 6);
  const off = o.offset ?? 0;
  const sides = o.sides ?? [-1, 1];
  for (const side of sides) {
    const base = geo.count;
    for (let j = 0; j < trows.length; j++) {
      const t = trows[j];
      const a = f0(t), b = f1(t);
      for (let i = 0; i <= nd; i++) {
        const d = lerp(a, b, i / nd);
        surf.point(d, t, side, _p);
        surf.normal(d, t, side, _n);
        if (off) _p.addScaledVector(_n, off);
        if (o.inset) {
          // pull toward the car centre-line for side features
          _p.x -= Math.sign(_p.x) * o.inset;
        }
        let u, v;
        if (o.uv === 'livery' || !o.uv) [u, v] = liveryUV(surf, d, t, side);
        else if (o.uv.length === 2) [u, v] = o.uv;
        else {
          let lu = i / nd;
          if (o.mirrorU && side < 0) lu = 1 - lu;
          const lv = (t - o.t0) / (o.t1 - o.t0 || 1);
          u = lerp(o.uv[0], o.uv[2], lu);
          v = lerp(o.uv[1], o.uv[3], lv);
        }
        let c = o.color ?? 1;
        if (typeof c === 'function') c = c(d, t);
        const [r, g, bb] = Array.isArray(c) ? c : [c, c, c];
        const s = o.flip ? -1 : 1;
        geo.vert(_p.x, _p.y, _p.z, _n.x * s, _n.y * s, _n.z * s, u, v, r, g, bb);
      }
    }
    const nc = nd + 1;
    let right = side > 0;
    if (o.flip) right = !right;
    for (let j = 0; j < trows.length - 1; j++) {
      for (let i = 0; i < nd; i++) {
        // vertex (row j, col i): index base + j*nc + i ; rows = t, cols = d
        const a = base + j * nc + i, c = a + 1, b = a + nc, e = b + 1;
        if (right) {
          geo.tri(a, b, c);
          geo.tri(b, e, c);
        } else {
          geo.tri(a, c, b);
          geo.tri(b, c, e);
        }
      }
    }
  }
}

/**
 * Emit a planar end cap (front: end=0, rear: end=1) built from the section at d=0 / d=L.
 * holes: arrays of [x,y] outlines (cut out, e.g. a bus windscreen).
 */
export function emitCap(geo, surf, end, uv, holes = [], color = 1) {
  const d = end === 0 ? 0 : surf.L;
  const ts = surf.tSamples;
  const outline = [];
  for (let j = 0; j < ts.length; j++) {
    surf.point(d, ts[j], -1, _p);
    outline.push(new THREE.Vector2(_p.x, _p.y));
  }
  for (let j = ts.length - 2; j > 0; j--) {
    surf.point(d, ts[j], 1, _p);
    outline.push(new THREE.Vector2(_p.x, _p.y));
  }
  const hv = holes.map((h) => h.map(([x, y]) => new THREE.Vector2(x, y)));
  const tris = THREE.ShapeUtils.triangulateShape(outline, hv);
  const all = outline.concat(...hv);
  const z = d - surf.L / 2;
  const nz = end === 0 ? -1 : 1;
  const base = geo.count;
  for (const q of all) geo.vert(q.x, q.y, z, 0, 0, nz, uv[0], uv[1], color, color, color);
  for (const [a, b, c] of tris) {
    const A = all[a], B = all[b], C = all[c];
    const area = (B.x - A.x) * (C.y - A.y) - (C.x - A.x) * (B.y - A.y);
    // CCW in xy faces +z
    const ccw = area > 0;
    if (ccw === nz > 0) geo.tri(base + a, base + b, base + c);
    else geo.tri(base + a, base + c, base + b);
  }
}

/** Flat polygon (x,y outline) at constant z with normal nz (+1/-1). uvFn(x,y)->[u,v]. */
export function emitFlat(geo, outline, z, nz, uvFn, color = 1) {
  const pts = outline.map(([x, y]) => new THREE.Vector2(x, y));
  const tris = THREE.ShapeUtils.triangulateShape(pts, []);
  const base = geo.count;
  for (const q of pts) {
    const [u, v] = uvFn(q.x, q.y);
    geo.vert(q.x, q.y, z, 0, 0, nz, u, v, color, color, color);
  }
  for (const [a, b, c] of tris) {
    const A = pts[a], B = pts[b], C = pts[c];
    const area = (B.x - A.x) * (C.y - A.y) - (C.x - A.x) * (B.y - A.y);
    if (area > 0 === nz > 0) geo.tri(base + a, base + b, base + c);
    else geo.tri(base + a, base + c, base + b);
  }
}
