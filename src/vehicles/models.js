import * as THREE from 'three';
import { Geo, roundedBox } from './geo.js';
import { BodySurface, T, emitBody, emitPatch, emitCap, emitFlat, SWATCH } from './loft.js';
import { DETAIL, DSW, lightRect, LBAND, liveryTexture } from './textures.js';
import { monotone, clamp, lerp, smooth } from './curves.js';

// Builds the render templates for a vehicle type:
//   lod0: { paint, glass, detail, lights }  BufferGeometries (model space, ground at y=0, front -z)
//   lod1: { body, lights }                   low-poly far LOD (vertex coloured)
//   lod2                                     coarser body for distant cars (same layout as lod1)
//   wheels: [{ x, y, z, r, w, side, steer, drive }]
//   livery: DataTexture, dims, collider boxes, light anchor points (for headlight beams / effects)

const _p = new THREE.Vector3(), _n = new THREE.Vector3(), _m = new THREE.Matrix4(), _q = new THREE.Quaternion();
const gOfT = (t) => (t - T.gh0) / (T.gh1 - T.gh0);
const tOfG = (g) => T.gh0 + (T.gh1 - T.gh0) * g;

function windowList(spec) {
  if (spec.kind === 'bus') {
    const L = spec.L;
    const out = [];
    // driver's window (left) / front door (right)
    out.push({ d0: [0.5, 0.5], d1: [1.45, 1.45], g: [0.03, 0.62], sides: [-1] });
    out.push({ d0: [0.5, 0.5], d1: [0.95, 0.95], g: [0.03, 0.96], sides: [1] });
    out.push({ d0: [1.0, 1.0], d1: [1.45, 1.45], g: [0.03, 0.96], sides: [1] });
    let d = 1.6;
    while (d + 1.0 < L - 0.6) {
      const d1 = Math.min(L - 0.6, d + 1.12);
      const isDoor = d > 6.0 && d < 7.3;
      if (isDoor) {
        out.push({ d0: [d, d], d1: [d1, d1], g: [0.03, 0.62], sides: [-1] });
        out.push({ d0: [d, d], d1: [d + 0.53, d + 0.53], g: [0.03, 0.96], sides: [1] });
        out.push({ d0: [d + 0.59, d + 0.59], d1: [d1, d1], g: [0.03, 0.96], sides: [1] });
      } else out.push({ d0: [d, d], d1: [d1, d1], g: [0.03, 0.62] });
      d = d1 + 0.1;
    }
    return out;
  }
  return spec.windows || [];
}

/** Find t in the side band where the surface height equals y (monotone there). */
function tAtHeight(surf, d, y) {
  let lo = T.side, hi = T.belt;
  for (let i = 0; i < 24; i++) {
    const mid = (lo + hi) / 2;
    surf.point(d, mid, 1, _p);
    if (_p.y < y) lo = mid;
    else hi = mid;
  }
  return (lo + hi) / 2;
}

function addBox(geo, w, h, d, r, pos, uv, rot = null, color = 1) {
  const g = roundedBox(w, h, d, r, 2);
  _m.identity();
  if (rot) _m.makeRotationFromEuler(rot);
  _m.setPosition(pos[0], pos[1], pos[2]);
  geo.add(g, { matrix: _m, uv, color: [color, color, color] });
  g.dispose();
}
function addCyl(geo, r0, r1, h, pos, rot, uv, seg = 12, color = 1) {
  const g = new THREE.CylinderGeometry(r0, r1, h, seg);
  _m.makeRotationFromEuler(rot || new THREE.Euler()).setPosition(pos[0], pos[1], pos[2]);
  geo.add(g, { matrix: _m, uv, color: [color, color, color] });
  g.dispose();
}
/** Tube along a polyline of [x,y,z] points. */
function addTube(geo, pts, r, uv, seg = 8) {
  const curve = new THREE.CatmullRomCurve3(pts.map((p) => new THREE.Vector3(...p)));
  const g = new THREE.TubeGeometry(curve, Math.max(4, pts.length * 4), r, seg, false);
  geo.add(g, { uv });
  g.dispose();
}
/** Flat rectangle facing +z or -z on a cap (uv rect mapped 0..1). */
function capRect(geo, cx, cy, w, h, z, nz, uvRect, plateTrick = false) {
  const x0 = cx - w / 2, x1 = cx + w / 2, y0 = cy - h / 2, y1 = cy + h / 2;
  const uvf = (x, y) => {
    let u = (x - x0) / w, v = (y - y0) / h;
    if (nz < 0) u = 1 - u; // front faces are seen mirrored in x
    u = uvRect[0] + (uvRect[2] - uvRect[0]) * u;
    v = uvRect[1] + (uvRect[3] - uvRect[1]) * v;
    if (plateTrick) u += 2.0;
    return [u, v];
  };
  emitFlat(geo, [[x0, y0], [x1, y0], [x1, y1], [x0, y1]], z, nz, uvf);
}
/** Raised plate surround (thin gloss-black frame proud of the plate) so plates read as hardware. */
function plateFrame(det, cy, z, nz) {
  const zc = z + nz * 0.004;
  addBox(det, 0.33, 0.014, 0.01, 0.003, [0, cy + 0.083, zc], DSW.blackGloss);
  addBox(det, 0.33, 0.02, 0.01, 0.003, [0, cy - 0.086, zc], DSW.blackGloss);
  for (const sx of [-1, 1]) addBox(det, 0.014, 0.17, 0.01, 0.003, [sx * 0.159, cy, zc], DSW.blackGloss);
}
/** Quad with a wanted facing normal (winding fixed up from the geometric normal). */
function quadN(geo, P, n, uv, color = 1) {
  const base = geo.count;
  for (const q of P) geo.vert(q[0], q[1], q[2], n[0], n[1], n[2], uv[0], uv[1], color, color, color);
  const ax = P[1][0] - P[0][0], ay = P[1][1] - P[0][1], az = P[1][2] - P[0][2];
  const bx = P[2][0] - P[0][0], by = P[2][1] - P[0][1], bz = P[2][2] - P[0][2];
  const cx = ay * bz - az * by, cy = az * bx - ax * bz, cz = ax * by - ay * bx;
  if (cx * n[0] + cy * n[1] + cz * n[2] >= 0) {
    geo.tri(base, base + 1, base + 2);
    geo.tri(base, base + 2, base + 3);
  } else {
    geo.tri(base, base + 2, base + 1);
    geo.tri(base, base + 3, base + 2);
  }
}
/** Side walls of an opening cut in an end cap: outline at z0, walls run `depth` inward (s = +1 / -1). */
/** Dark housing walls round a (d, t) opening in the body, from the surface down to depth `dep`. */
function pocketWalls(geo, surf, d0, d1, t0, t1, dep, uv, color = 0.55) {
  const loop = [];
  const nd = 7, nt = 3;
  for (let i = 0; i < nd; i++) loop.push([lerp(d0, d1, i / nd), t0]);
  for (let i = 0; i < nt; i++) loop.push([d1, lerp(t0, t1, i / nt)]);
  for (let i = 0; i < nd; i++) loop.push([lerp(d1, d0, i / nd), t1]);
  for (let i = 0; i < nt; i++) loop.push([d0, lerp(t1, t0, i / nt)]);
  const e1 = new THREE.Vector3(), e2 = new THREE.Vector3(), fn = new THREE.Vector3(), mid = new THREE.Vector3(), cen = new THREE.Vector3();
  for (const side of [-1, 1]) {
    surf.point((d0 + d1) / 2, (t0 + t1) / 2, side, cen);
    surf.normal((d0 + d1) / 2, (t0 + t1) / 2, side, _n);
    cen.addScaledVector(_n, -dep * 0.5);
    const outer = [], inner = [];
    for (const [d, t] of loop) {
      surf.point(d, t, side, _p);
      surf.normal(d, t, side, _n);
      outer.push(_p.clone());
      inner.push(_p.clone().addScaledVector(_n, -dep));
    }
    for (let k = 0; k < loop.length; k++) {
      const k2 = (k + 1) % loop.length;
      const a = outer[k], b = outer[k2], c = inner[k2], d = inner[k];
      fn.crossVectors(e1.subVectors(b, a), e2.subVectors(d, a)).normalize();
      mid.copy(a).add(b).add(c).add(d).multiplyScalar(0.25);
      const flip = fn.dot(e1.subVectors(cen, mid)) < 0;
      if (flip) fn.negate();
      const v = [a, b, c, d].map((q) => geo.vert(q.x, q.y, q.z, fn.x, fn.y, fn.z, uv[0], uv[1], color, color, color));
      if (flip) geo.quad(v[0], v[3], v[2], v[1]);
      else geo.quad(v[0], v[1], v[2], v[3]);
    }
  }
}

function recess(geo, outline, z0, s, depth, uv, color = 0.6) {
  let cx = 0, cy = 0;
  for (const [x, y] of outline) {
    cx += x;
    cy += y;
  }
  cx /= outline.length;
  cy /= outline.length;
  for (let i = 0; i < outline.length; i++) {
    const [x0, y0] = outline[i], [x1, y1] = outline[(i + 1) % outline.length];
    let nx = -(y1 - y0), ny = x1 - x0;
    const l = Math.hypot(nx, ny) || 1;
    nx /= l;
    ny /= l;
    if ((cx - (x0 + x1) / 2) * nx + (cy - (y0 + y1) / 2) * ny < 0) {
      nx = -nx;
      ny = -ny;
    }
    quadN(geo, [[x0, y0, z0], [x1, y1, z0], [x1, y1, z0 + s * depth], [x0, y0, z0 + s * depth]], [nx, ny, 0], uv, color);
  }
}
/** End-cap outline (same point order as emitCap). */
function capOutline(surf, end) {
  const d = end === 0 ? 0 : surf.L;
  const ts = surf.tSamples, out = [];
  for (let j = 0; j < ts.length; j++) {
    surf.point(d, ts[j], -1, _p);
    out.push([_p.x, _p.y]);
  }
  for (let j = ts.length - 2; j > 0; j--) {
    surf.point(d, ts[j], 1, _p);
    out.push([_p.x, _p.y]);
  }
  return out;
}
/** Half width of a cap outline at height y (0 when y is outside it). */
function capHalfWidthAt(outline, y) {
  let best = 0;
  for (let i = 0; i < outline.length; i++) {
    const a = outline[i], b = outline[(i + 1) % outline.length];
    if ((a[1] - y) * (b[1] - y) > 0 || a[1] === b[1]) continue;
    const x = a[0] + ((y - a[1]) / (b[1] - a[1])) * (b[0] - a[0]);
    best = Math.max(best, Math.abs(x));
  }
  return best;
}
const fitWidth = (outline, w, y0, y1, margin) => Math.max(0.05, Math.min(w, 2 * (Math.min(capHalfWidthAt(outline, y0), capHalfWidthAt(outline, y1)) - margin)));
/**
 * Raised lamp lens on an end cap: a pillow-bulged grid (lights atlas) standing on a skirt, framed by a
 * thin rim (dark plastic or chrome) so the lamp reads as a moulded lens in a housing, not a decal.
 */
function lensRect(lights, det, x0, x1, y0, y1, zb, nz, uvRect, bulge, rimUV, flipU = false) {
  const nu = 8, nv = 4, e = 0.006;
  const W = x1 - x0, H = y1 - y0;
  const h = (u, v) => e + bulge * Math.sqrt(Math.max(0, (1 - (2 * u - 1) ** 2) * (1 - (2 * v - 1) ** 2)));
  const base = lights.count;
  for (let j = 0; j <= nv; j++) {
    for (let i = 0; i <= nu; i++) {
      const u = i / nu, v = j / nv;
      const ua = Math.max(0, u - 0.5 / nu), ub = Math.min(1, u + 0.5 / nu), va = Math.max(0, v - 0.5 / nv), vb = Math.min(1, v + 0.5 / nv);
      const hx = (h(ub, v) - h(ua, v)) / ((ub - ua) * W), hy = (h(u, vb) - h(u, va)) / ((vb - va) * H);
      const nl = Math.hypot(hx, hy, 1);
      const lu = flipU ? 1 - u : u;
      lights.vert(x0 + u * W, y0 + v * H, zb + nz * h(u, v), -hx / nl, -hy / nl, nz / nl, lerp(uvRect[0], uvRect[2], lu), lerp(uvRect[1], uvRect[3], v));
    }
  }
  for (let j = 0; j < nv; j++) {
    for (let i = 0; i < nu; i++) {
      const a = base + j * (nu + 1) + i, b = a + 1, c = a + nu + 1, d = c + 1;
      if (nz > 0) {
        lights.tri(a, b, c);
        lights.tri(b, d, c);
      } else {
        lights.tri(a, c, b);
        lights.tri(b, c, d);
      }
    }
  }
  // skirt (lens edge down to the cap) + rim frame
  const zs = zb + nz * e, z0 = zb + nz * 0.0008, zr = zb + nz * 0.0016, r = 0.009;
  const C = [[x0, y0], [x1, y0], [x1, y1], [x0, y1]];
  const N = [[0, -1], [1, 0], [0, 1], [-1, 0]];
  for (let k = 0; k < 4; k++) {
    const [ax, ay] = C[k], [bx, by] = C[(k + 1) % 4], [nx, ny] = N[k];
    quadN(det, [[ax, ay, z0], [bx, by, z0], [bx, by, zs], [ax, ay, zs]], [nx, ny, 0], rimUV);
  }
  for (const [ax, ay, bx, by] of [[x0 - r, y0 - r, x1 + r, y0], [x0 - r, y1, x1 + r, y1 + r], [x0 - r, y0, x0, y1], [x1, y0, x1 + r, y1]]) {
    quadN(det, [[ax, ay, zr], [bx, ay, zr], [bx, by, zr], [ax, by, zr]], [0, 0, nz], rimUV);
  }
}
/** Round raised lens (polar grid) with skirt and rim, same conventions as lensRect. */
function lensDisc(lights, det, cx, cy, R, zb, nz, uvRect, bulge, rimUV, polar = false) {
  const ns = 22, nr = polar ? 4 : 3, e = 0.006;
  const h = (q) => e + bulge * Math.sqrt(Math.max(0, 1 - q * q));
  // the disc shows one bulb cell of the band (u 0.25..0.5); polar: the band's lower half runs from the
  // centre (mid band) out to the rim, so a light-guide band turns into a halo ring
  const uvAt = polar
    ? (x, y) => [lerp(uvRect[0], uvRect[2], 0.5), lerp(uvRect[1], uvRect[3], 0.5 + 0.5 * Math.min(1, Math.hypot(x - cx, y - cy) / R))]
    : (x, y) => [lerp(uvRect[0], uvRect[2], 0.25 + 0.25 * (0.5 + (0.5 * (x - cx)) / R)), lerp(uvRect[1], uvRect[3], 0.5 + (0.5 * (y - cy)) / R)];
  const base = lights.count;
  {
    const [u, v] = uvAt(cx, cy);
    lights.vert(cx, cy, zb + nz * h(0), 0, 0, nz, u, v);
  }
  for (let ri = 1; ri <= nr; ri++) {
    const q = ri / nr;
    const dq = 0.5 / nr, qa = q - dq, qb = Math.min(1, q + dq) - 1e-4;
    const dh = (h(qb) - h(qa)) / ((qb - qa) * R);
    for (let k = 0; k < ns; k++) {
      const a = (k / ns) * Math.PI * 2, ca = Math.cos(a), sa = Math.sin(a);
      const x = cx + ca * q * R, y = cy + sa * q * R;
      const nl = Math.hypot(dh, 1);
      const [u, v] = uvAt(x, y);
      lights.vert(x, y, zb + nz * h(q), (-dh * ca) / nl, (-dh * sa) / nl, nz / nl, u, v);
    }
  }
  const ring = (ri, k) => base + 1 + (ri - 1) * ns + (k % ns);
  const T3 = (a, b, c) => (nz > 0 ? lights.tri(a, b, c) : lights.tri(a, c, b));
  for (let k = 0; k < ns; k++) T3(base, ring(1, k), ring(1, k + 1));
  for (let ri = 1; ri < nr; ri++) {
    for (let k = 0; k < ns; k++) {
      T3(ring(ri, k), ring(ri + 1, k), ring(ri + 1, k + 1));
      T3(ring(ri, k), ring(ri + 1, k + 1), ring(ri, k + 1));
    }
  }
  const zs = zb + nz * e, z0 = zb + nz * 0.0008, zr = zb + nz * 0.0016, r = 0.009;
  for (let k = 0; k < ns; k++) {
    const a0 = (k / ns) * Math.PI * 2, a1 = ((k + 1) / ns) * Math.PI * 2;
    const p0 = [Math.cos(a0), Math.sin(a0)], p1 = [Math.cos(a1), Math.sin(a1)];
    const am = (a0 + a1) / 2, nm = [Math.cos(am), Math.sin(am), 0];
    quadN(det, [[cx + p0[0] * R, cy + p0[1] * R, z0], [cx + p1[0] * R, cy + p1[1] * R, z0], [cx + p1[0] * R, cy + p1[1] * R, zs], [cx + p0[0] * R, cy + p0[1] * R, zs]], nm, rimUV);
    quadN(det, [[cx + p0[0] * R, cy + p0[1] * R, zr], [cx + p1[0] * R, cy + p1[1] * R, zr], [cx + p1[0] * (R + r), cy + p1[1] * (R + r), zr], [cx + p0[0] * (R + r), cy + p0[1] * (R + r), zr]], [0, 0, nz], rimUV);
  }
}
/** Rounded-rectangle outline points. */
/**
 * Seated driver silhouette (torso, thighs, arms on the wheel, head with hair). Its uvs carry v + 2 so the
 * detail shader can drop it for parked / engine-off instances; seen through tinted glass it reads as a
 * person at the wheel rather than an empty cabin.
 */
function addDriver(det, dx, sy, dz, handY, handZ, shirt, k = 1) {
  const D = (uv) => [uv[0], uv[1] + 2];
  const sh = D(shirt), skin = D(DSW.tan), hair = D(DSW.blackMatte), legs = D(DSW.fabric);
  // adult proportions: shoulders about 0.47 m and the crown about 0.78 m above the seat, so from a chase
  // camera the head and hair read above the headrest (a child-sized figure hid behind the seat back and
  // the player's car read as driverless)
  addBox(det, 0.42 * k, 0.5 * k, 0.24 * k, 0.09 * k, [dx, sy + 0.27 * k, dz + 0.17 * k], sh, new THREE.Euler(0.2, 0, 0));
  addBox(det, 0.36 * k, 0.13 * k, 0.44 * k, 0.05 * k, [dx, sy + 0.07 * k, dz - 0.12 * k], legs);
  addCyl(det, 0.05 * k, 0.055 * k, 0.1 * k, [dx, sy + 0.55 * k, dz + 0.21 * k], null, skin, 8);
  const head = new THREE.SphereGeometry(0.1 * k, 12, 9);
  _m.makeScale(0.88, 1.08, 1).setPosition(dx, sy + 0.66 * k, dz + 0.2 * k);
  det.add(head, { matrix: _m, uv: skin, color: [0.92, 0.92, 0.92] });
  _m.makeScale(0.94, 0.82, 1.05).setPosition(dx, sy + 0.695 * k, dz + 0.225 * k);
  det.add(head, { matrix: _m, uv: hair });
  head.dispose();
  for (const s of [-1, 1]) {
    const sx = dx + s * 0.2 * k, hx = dx + s * 0.15 * k;
    const shY = sy + 0.47 * k, shZ = dz + 0.18 * k;
    const ex = (sx + hx) / 2 + s * 0.05 * k, ey = (shY + handY) / 2 - 0.1 * k, ez = (shZ + handZ) / 2;
    addTube(det, [[sx, shY, shZ], [ex, ey, ez], [hx, handY, handZ]], 0.042 * k, sh, 6);
  }
}
function roundRect(cx, cy, w, h, r, n = 4) {
  const out = [];
  const c = [[cx + w / 2 - r, cy + h / 2 - r, 0], [cx - w / 2 + r, cy + h / 2 - r, Math.PI / 2], [cx - w / 2 + r, cy - h / 2 + r, Math.PI], [cx + w / 2 - r, cy - h / 2 + r, Math.PI * 1.5]];
  for (const [x, y, a0] of c) for (let i = 0; i <= n; i++) {
    const a = a0 + (i / n) * (Math.PI / 2);
    out.push([x + Math.cos(a) * r, y + Math.sin(a) * r]);
  }
  return out;
}

export function buildModel(id, spec, detail = 1, liveryK = 1, lod0Only = false) {
  const surf = new BodySurface(spec, detail);
  const L = spec.L, hz = L / 2;
  const cab = spec.cabin;
  const wins = windowList(spec);
  const isBus = spec.kind === 'bus', isBoat = spec.kind === 'boat', isTruck = spec.kind === 'truck';
  const gh = isBus ? { cowl: 0.35, deck: L - 0.35 } : cab;

  const paint = new Geo(), glass = new Geo(), det = new Geo(), lights = new Geo();

  // ---------------- body grid with holes ----------------
  const extra = [];
  const holes = [];
  if (gh) {
    extra.push(gh.cowl, gh.deck);
    holes.push({ d0: gh.cowl, d1: gh.deck, t0: T.gh0, t1: T.gh1 });
  }
  if (cab) {
    extra.push(cab.wsTop, cab.roofEnd);
    holes.push({ d0: cab.cowl, d1: cab.wsTop, t0: T.roof, t1: 1 });
    if (cab.deck > cab.roofEnd + 0.02) holes.push({ d0: cab.roofEnd, d1: cab.deck, t0: T.roof, t1: 1 });
  }
  if (spec.bed) {
    extra.push(spec.bed.d0, spec.bed.d1);
    holes.push({ d0: spec.bed.d0, d1: spec.bed.d1, t0: T.gh0, t1: 1 });
  }
  if (spec.deck) {
    extra.push(spec.deck.d0, spec.deck.d1);
    holes.push({ d0: spec.deck.d0, d1: spec.deck.d1, t0: T.gh0, t1: 1 });
  }
  // headlamp pocket: the lamp sits in a real opening in the fender corner, inset behind the paint
  // inside dark housing walls (not a decal on the surface); the opening is snapped to the body grid
  // and body-colour fillers close it down to the lamp's own outline
  let pocket = null;
  if (!isBus && !isBoat) {
    const fb = surf.params(0.12), st = spec.lightsStyle;
    // sleek lamps: a short wrap round the fender corner; the main unit sits on the fascia
    const yH1 = fb.yBelt - (isTruck ? 0.06 : 0.035), yH0 = yH1 - (st === 'square' ? 0.2 : 0.15);
    const tH0 = tAtHeight(surf, 0.12, yH0), tH1 = tAtHeight(surf, 0.12, yH1);
    const ts = surf.tSamples;
    let tA = ts[0], tB = ts[ts.length - 1];
    for (const t of ts) if (t <= tH0 + 1e-4) tA = t;
    for (let j = ts.length - 1; j >= 0; j--) if (ts[j] >= tH1 - 1e-4) tB = ts[j];
    const dE = isTruck ? 0.315 : st === 'sleek' ? 0.3 : 0.42;
    pocket = { tH0, tH1, tA, tB, dE };
    extra.push(dE);
    holes.push({ d0: -1, d1: dE, t0: tA, t1: tB });
  }
  const stations = surf.stations(extra);
  const ao = (d, t) => 0.5 + 0.5 * smooth(T.rockerIn, T.side + 0.14, t);
  emitBody(paint, surf, stations, holes, ao);

  // ---------------- greenhouse: pillars, frames and side glass ----------------
  if (gh) {
    for (const side of [-1, 1]) {
      const list = wins.filter((w) => !w.sides || w.sides.includes(side)).sort((a, b) => a.d0[0] - b.d0[0]);
      const fD0 = (w) => (t) => lerp(w.d0[0], w.d0[1], clamp(gOfT(t), 0, 1));
      const fD1 = (w) => (t) => lerp(w.d1[0], w.d1[1], clamp(gOfT(t), 0, 1));
      let prev = () => gh.cowl;
      for (const w of list) {
        const a = prev, b = fD0(w);
        emitPatch(paint, surf, { d0: a, d1: b, t0: T.gh0, t1: T.gh1, nd: 3, sides: [side] });
        const g0 = w.g ? w.g[0] : 0.04, g1 = w.g ? w.g[1] : 0.96;
        const nd = Math.max(2, Math.ceil((w.d1[0] - w.d0[0]) / 0.1));
        emitPatch(paint, surf, { d0: fD0(w), d1: fD1(w), t0: T.gh0, t1: tOfG(g0), nd, sides: [side] });
        emitPatch(paint, surf, { d0: fD0(w), d1: fD1(w), t0: tOfG(g1), t1: T.gh1, nd, sides: [side] });
        emitPatch(glass, surf, { d0: fD0(w), d1: fD1(w), t0: tOfG(g0), t1: tOfG(g1), nd, sides: [side], offset: -0.006, uv: [0, 0] });
        prev = fD1(w);
      }
      emitPatch(paint, surf, { d0: prev, d1: () => gh.deck, t0: T.gh0, t1: T.gh1, nd: 4, sides: [side] });
    }
  }
  // windscreen + backlight (top face)
  if (cab) {
    const mw = 0.03, mt = 0.02;
    const top = (d0, d1) => {
      emitPatch(paint, surf, { d0, d1: d0 + mw, t0: T.roof, t1: 1, nd: 1 });
      emitPatch(paint, surf, { d0: d1 - mw, d1, t0: T.roof, t1: 1, nd: 1 });
      emitPatch(paint, surf, { d0: d0 + mw, d1: d1 - mw, t0: T.roof, t1: T.roof + mt, nd: 6 });
      emitPatch(glass, surf, { d0: d0 + mw, d1: d1 - mw, t0: T.roof + mt, t1: 1, nd: Math.max(4, Math.ceil((d1 - d0) / 0.06)), offset: -0.004, uv: [0, 0] });
    };
    top(cab.cowl, cab.wsTop);
    if (cab.deck > cab.roofEnd + 0.02) top(cab.roofEnd, cab.deck);
  }

  // ---------------- end caps ----------------
  const capHoles = { 0: [], 1: [] };
  if (spec.capGlass) {
    const cg = spec.capGlass;
    capHoles[0].push(roundRect(0, (cg.front.y0 + cg.front.y1) / 2, cg.front.x * 2, cg.front.y1 - cg.front.y0, 0.12));
    capHoles[1].push(roundRect(0, (cg.rear.y0 + cg.rear.y1) / 2, cg.rear.x * 2, cg.rear.y1 - cg.rear.y0, 0.1));
  }
  // cars and trucks emit their caps in the fascia section (grille, intake and plate openings)
  const busRear = isBus ? { grille: roundRect(0, 1.3, 1.5, 0.5, 0.05, 3), plate: roundRect(0, 0.88, 0.4, 0.22, 0.03, 3) } : null;
  if (isBus || isBoat) {
    emitCap(paint, surf, 0, SWATCH.primary, capHoles[0]);
    emitCap(paint, surf, 1, SWATCH.primary, busRear ? [...capHoles[1], busRear.grille, busRear.plate] : capHoles[1]);
  }
  for (const end of [0, 1]) {
    for (const h of capHoles[end]) {
      const inset = busRear && end === 1 ? 0.07 : 0.02;
      if (inset > 0.02) recess(det, h, hz, -1, inset, DSW.blackGloss, 0.5);
      const z = end === 0 ? -hz + 0.02 : hz - inset;
      emitFlat(glass, h, z, end === 0 ? -1 : 1, () => [0, 0]);
      // dark interior wall behind the cap glass is provided by the interior box
    }
  }

  // ---------------- interior ----------------
  const bodyMid = surf.params(L / 2);
  const floorY = Math.max(bodyMid.yB + 0.1, 0.3);
  if (gh) {
    const d0 = gh.cowl + 0.02, d1 = gh.deck - 0.02;
    emitPatch(det, surf, { d0, d1, t0: T.side + 0.04, t1: T.gh0, nd: Math.ceil((d1 - d0) / 0.25), offset: -0.035, flip: true, uv: DSW.interiorGray, color: 0.8 });
    if (cab) emitPatch(det, surf, { d0: cab.wsTop, d1: cab.roofEnd, t0: T.roof, t1: 1, nd: Math.ceil((cab.roofEnd - cab.wsTop) / 0.3), offset: -0.03, flip: true, uv: DSW.interiorGray, color: 0.42 });
    else emitPatch(det, surf, { d0, d1, t0: T.roof, t1: 1, nd: Math.ceil((d1 - d0) / 0.5), offset: -0.03, flip: true, uv: DSW.interiorGray, color: 0.5 });
  }
  if (gh) {
    const fw = bodyMid.w - 0.1;
    const a = det.vert(-fw, floorY, gh.cowl - hz, 0, 1, 0, ...DSW.carpet);
    const b = det.vert(fw, floorY, gh.cowl - hz, 0, 1, 0, ...DSW.carpet);
    const c = det.vert(fw, floorY, gh.deck - hz, 0, 1, 0, ...DSW.carpet);
    const e = det.vert(-fw, floorY, gh.deck - hz, 0, 1, 0, ...DSW.carpet);
    det.tri(a, c, b);
    det.tri(a, e, c);
  }
  if (cab && !isBoat) {
    const belt = surf.params(cab.cowl + 0.3).yBelt;
    const iw = surf.params(cab.cowl + 0.3).wGH0 - 0.06;
    // dashboard
    addBox(det, iw * 2, 0.24, 0.5, 0.06, [0, belt - 0.1, cab.cowl - hz + 0.22], DSW.blackMatte);
    addBox(det, iw * 2 - 0.1, 0.05, 0.3, 0.02, [0, belt + 0.03, cab.cowl - hz + 0.12], DSW.interiorGray, null, 0.7);
    // gauge cluster hood + centre screen
    addBox(det, 0.34, 0.1, 0.14, 0.03, [-0.37, belt + 0.05, cab.cowl - hz + 0.36], DSW.blackMatte);
    addBox(det, 0.22, 0.14, 0.02, 0.01, [0, belt - 0.02, cab.cowl - hz + 0.48], DSW.gauge, new THREE.Euler(-0.25, 0, 0));
    // steering wheel + column
    const sw = new THREE.TorusGeometry(0.18, 0.02, 6, 20);
    _m.makeRotationFromEuler(new THREE.Euler(-0.45, 0, 0)).setPosition(-0.37, belt - 0.02, cab.cowl - hz + 0.62);
    det.add(sw, { matrix: _m, uv: DSW.blackMatte });
    addCyl(det, 0.03, 0.04, 0.35, [-0.37, belt - 0.08, cab.cowl - hz + 0.48], new THREE.Euler(Math.PI / 2 - 0.45, 0, 0), DSW.blackMatte, 8);
    addBox(det, 0.09, 0.09, 0.03, 0.02, [-0.37, belt - 0.02, cab.cowl - hz + 0.62], DSW.blackMatte, new THREE.Euler(-0.45, 0, 0));
    // seats
    const w0 = wins[0];
    const frontD = w0 ? (w0.d1[0] - 0.22) : cab.cowl + 0.9;
    const seat = (x, d, wid) => {
      addBox(det, wid, 0.14, 0.5, 0.05, [x, floorY + 0.24, d - hz], [DETAIL.seat[0] + 0.06, DETAIL.seat[1] + 0.12]);
      // back to shoulder height and a headrest behind the neck and lower head (a back up to the crown and a
      // tall headrest hid the driver completely from behind)
      addBox(det, wid - 0.02, 0.54, 0.13, 0.05, [x, floorY + 0.56, d - hz + 0.3], [DETAIL.seat[0] + 0.06, DETAIL.seat[1] + 0.12], new THREE.Euler(0.22, 0, 0));
      addBox(det, Math.min(0.22, wid * 0.44), 0.13, 0.09, 0.04, [x, floorY + 0.88, d - hz + 0.37], DSW.fabric, new THREE.Euler(0.1, 0, 0));
    };
    seat(-0.37, frontD, 0.5);
    seat(0.37, frontD, 0.5);
    {
      const shirt = spec.livery === 'police' ? DSW.blue : spec.livery === 'taxi' ? DSW.interiorGray : isTruck ? DSW.steel : DSW.fabric;
      addDriver(det, -0.37, floorY + 0.25, frontD - hz, belt - 0.0, cab.cowl - hz + 0.66, shirt, isTruck ? 1.05 : 1);
    }
    addBox(det, 0.18, 0.2, 0.6, 0.04, [0, floorY + 0.18, frontD - hz - 0.05], DSW.blackMatte);
    if (spec.kind === 'car' && wins.length > 1 && !spec.bed) {
      const rearD = Math.min(frontD + 0.88, cab.deck - 0.45);
      addBox(det, iw * 2 - 0.12, 0.15, 0.5, 0.06, [0, floorY + 0.22, rearD - hz], [DETAIL.seat[0] + 0.06, DETAIL.seat[1] + 0.12]);
      addBox(det, iw * 2 - 0.14, 0.58, 0.14, 0.06, [0, floorY + 0.56, rearD - hz + 0.3], [DETAIL.seat[0] + 0.06, DETAIL.seat[1] + 0.12], new THREE.Euler(0.25, 0, 0));
      // rear parcel shelf
      if (cab.deck > cab.roofEnd + 0.2) addBox(det, iw * 2 - 0.1, 0.03, cab.deck - cab.roofEnd - 0.1, 0.01, [0, surf.params(cab.deck).yBelt - 0.03, (cab.roofEnd + cab.deck) / 2 - hz], DSW.blackMatte);
    }
    // wipers
    for (const x of [-0.42, 0.1]) {
      const d = cab.cowl + 0.06;
      surf.point(d, 0.93, 1, _p);
      addBox(det, 0.62, 0.015, 0.025, 0.006, [x + 0.12, _p.y + 0.015, d - hz], DSW.blackMatte, new THREE.Euler(0, 0.12, -0.05));
    }
  }
  if (isBus) {
    // driver area, rows of seats, poles
    addBox(det, 2.2, 0.5, 0.6, 0.1, [0, 1.25, -hz + 0.7], DSW.blackMatte);
    addBox(det, 0.5, 0.12, 0.5, 0.04, [-0.75, 1.0, -hz + 1.55], DSW.blackMatte);
    addBox(det, 0.48, 0.6, 0.1, 0.04, [-0.75, 1.36, -hz + 1.84], DSW.blackMatte, new THREE.Euler(0.15, 0, 0));
    addDriver(det, -0.75, 1.06, -hz + 1.55, 1.42, -hz + 1.05, DSW.blue, 1.05);
    for (let d = 2.2; d < L - 1.2; d += 0.82) {
      if (d > 6.0 && d < 7.4) continue;
      for (const x of [-0.75, -0.3, 0.3, 0.75]) {
        if (d < 4 && x > 0) continue;
        addBox(det, 0.42, 0.1, 0.42, 0.04, [x, 0.95, d - hz], DSW.blue);
        addBox(det, 0.42, 0.5, 0.08, 0.03, [x, 1.2, d - hz + 0.22], DSW.blue, new THREE.Euler(0.12, 0, 0));
      }
    }
    for (let d = 1.6; d < L - 1; d += 2.4) addCyl(det, 0.02, 0.02, 2.0, [0.05, 1.6, d - hz], null, DSW.yellow, 8);
  }

  // ---------------- mirrors, handles, trim ----------------
  if (cab && !isBoat) {
    const md = cab.cowl + (isTruck ? 0.25 : 0.2);
    const mp = surf.params(md);
    const big = isTruck ? 1.22 : 0.8;
    // aerodynamic housing: an ellipsoid whose rear half is flattened to carry the glass
    const hs = new THREE.SphereGeometry(1, 22, 14);
    {
      const P = hs.attributes.position, N = hs.attributes.normal;
      for (let k = 0; k < P.count; k++) {
        // squarer cap (superellipse-ish) that tapers toward the door side
        const sx = P.getX(k), sy = P.getY(k);
        const sq = 1 + 0.18 * (1 - Math.abs(sy));
        let x = sx * 0.118 * big * sq, y = sy * 0.07 * big * (1 + 0.12 * (1 - Math.abs(sx))), z = P.getZ(k) * 0.1 * big;
        if (z > 0) {
          z = 0;
          N.setXYZ(k, 0, 0, 1);
        }
        P.setXYZ(k, x, y, z);
      }
    }
    for (const side of [-1, 1]) {
      const x = side * (mp.w + 0.135 * big);
      const y = mp.yBelt + 0.1 * big;
      const zc = md - hz + 0.075 * big;
      _m.makeRotationY(-side * 0.08).setPosition(x, y, zc);
      paint.add(hs, { matrix: _m, uv: SWATCH.primary });
      // stalk in body colour from a black sail mount on the door to the housing
      addBox(det, 0.05, 0.075, 0.14, 0.015, [side * (mp.w + 0.012), mp.yBelt + 0.045, zc - 0.03], DSW.blackMatte);
      _m.makeTranslation(side * (mp.w + 0.06 * big), y - 0.032 * big, zc - 0.012);
      {
        const arm = roundedBox(0.1 * big, 0.03 * big, 0.055 * big, 0.012, 2);
        paint.add(arm, { matrix: _m, uv: SWATCH.primary });
        arm.dispose();
      }
      // dark mirror glass set into the painted cap, leaving a visible body-colour rim
      const gz = zc + 0.003;
      capRect(det, x, y, 0.196 * big, 0.11 * big, gz, 1, [DSW.blackGloss[0] - 0.004, DSW.blackGloss[1] - 0.004, DSW.blackGloss[0] + 0.004, DSW.blackGloss[1] + 0.004]);
      capRect(det, x, y, 0.186 * big, 0.1 * big, gz + 0.0015, 1, [DSW.mirror[0] - 0.02, DSW.mirror[1] - 0.02, DSW.mirror[0] + 0.02, DSW.mirror[1] + 0.02]);
    }
    hs.dispose();
  }
  if (spec.doors && spec.kind === 'car') {
    for (let i = 1; i < spec.doors.length; i++) {
      const d = spec.doors[i] - 0.2;
      for (const side of [-1, 1]) {
        surf.point(d, 0.42, side, _p);
        surf.normal(d, 0.42, side, _n);
        const yaw = Math.atan2(_n.x, _n.z);
        _m.makeRotationY(yaw).setPosition(_p.x + _n.x * 0.012, _p.y, _p.z + _n.z * 0.012);
        const hg = roundedBox(0.03, 0.035, 0.17, 0.012, 2);
        det.add(hg, { matrix: _m, uv: spec.livery === 'police' || spec.livery === 'taxi' ? DSW.blackMatte : DSW.darkChrome });
        hg.dispose();
      }
    }
  }

  // ---------------- front & rear fascia: grilles, plates, lights ----------------
  let headFace = null;
  const front = surf.params(0.0005), rear = surf.params(L - 0.0005);
  const fz = -hz - 0.004, rz = hz + 0.004;
  const fcapW = front.w * front.kx, rcapW = rear.w * rear.kx;
  const yAt = (p, t) => p.cy + (t - p.cy) * p.ky;
  const fTop = yAt(front, front.yTop), fBot = yAt(front, front.yB);
  const rTop = yAt(rear, rear.yTop), rBot = yAt(rear, rear.yB);
  const style = spec.lightsStyle;
  const grilleR = DETAIL.grille[spec.grille] || DETAIL.grille.slats;

  if (!isBus && !isBoat) {
    const fOut = capOutline(surf, 0), rOut = capOutline(surf, 1);
    // ---- front: the grille opening and the lower intake are real holes in the fascia with
    // recessed, shadowed backs (mesh at the back, bars in front), the plate rides on a bracket
    // headlight inner pieces sit at |x| > xinH on the cap; the grille stays inside them
    surf.point(0, 0.3, 1, _p);
    const xinH = Math.abs(_p.x) - 0.012 - (style === 'square' ? 0.2 : 0.17);
    const fH = fTop - fBot;
    const big = isTruck || style === 'square';
    let gt = fTop - 0.024;
    const gb = fBot + Math.max(0.19, fH * (big ? 0.4 : spec.grille === 'bars' ? 0.5 : 0.55));
    const gWmax = Math.min(fcapW * (spec.grille === 'bars' ? 1.2 : big ? 1.25 : 1.05), 2 * (xinH - 0.035));
    let gW = fitWidth(fOut, gWmax, gb, gt, 0.04);
    // a rounded nose leaves little flat cap at the top: the opening drops to a slimmer band lower on
    // the fascia where the nose is wide; below ~0.3 m the slot would read as a post through the hood
    if (gW < 0.42 && !big) {
      const gt2 = Math.min(gt, gb + 0.115), gW2 = fitWidth(fOut, gWmax, gb, gt2, 0.04);
      if (gW2 > gW + 0.08) {
        gt = gt2;
        gW = gW2;
      }
    }
    const gH = gt - gb, gY = (gt + gb) / 2;
    const upper = gW >= 0.3;
    const grilleHole = roundRect(0, gY, gW, gH, Math.min(0.035, gH * 0.3), 3);
    // front-face lamp units: the headlamp continues from the short fender wrap onto the fascia as a
    // housed assembly (black-gloss bowl, chrome reflector, projector lens, DRL light guide), so it
    // reads as one modern lamp rather than a sliver stretched round the corner
    const lampUnits = [];
    const zFace = -hz;
    if (pocket && !big && !isTruck && style === 'sleek') {
      surf.point(0.0005, pocket.tH0, 1, _p);
      // the face unit runs a little below the fender wrap: a housed lamp, not a sliver
      const lyA = _p.y + 0.008 - 0.03;
      surf.point(0.0005, pocket.tH1, 1, _p);
      const lyB = Math.min(_p.y - 0.008, fTop - 0.03);
      const xo = Math.min(capHalfWidthAt(fOut, lyA), capHalfWidthAt(fOut, lyB)) - 0.022;
      const xi = Math.max(upper ? gW / 2 + 0.05 : 0.3, xo - 0.22);
      if (xo - xi > 0.12 && lyB - lyA > 0.07) {
        const cy = (lyA + lyB) / 2, w = xo - xi, h = lyB - lyA;
        for (const sx of [-1, 1]) lampUnits.push({ sx, xi, xo, cx: (sx * (xi + xo)) / 2, cy, w, h, hole: roundRect((sx * (xi + xo)) / 2, cy, w, h, 0.026, 3) });
      }
    }
    // lower bumper: modern (non-square) fronts carry the plate in a moulded centre recess flanked by
    // two intakes (stopping short of the lamp units); square-lamp and truck fronts keep one wide
    // intake under a bracket-mounted plate
    const lampIn = lampUnits.length ? lampUnits[0].xi - 0.035 : Infinity;
    const iy0 = fBot + 0.04;
    const iyM = Math.min(gb - 0.045, fBot + 0.25);
    const span = fitWidth(fOut, fcapW * 1.5, iy0, iyM, 0.07);
    const pw = 0.37;
    const sx0 = pw / 2 + 0.075;
    const sOut = Math.min(span / 2, lampIn);
    const modern = !big && !isTruck && span > 1.05 && iyM - iy0 > 0.185 && sOut - sx0 > 0.14;
    const iy1 = modern ? iyM : Math.min(gb - 0.06, fBot + 0.18);
    const iY = (iy0 + iy1) / 2;
    const ph = Math.min(0.19, iy1 - iy0 - 0.012);
    const iW = modern ? sOut - sx0 : Math.min(fitWidth(fOut, fcapW * 1.35, iy0, iy1, 0.06), 2 * lampIn);
    const icx = modern ? (sx0 + sOut) / 2 : 0;
    const lowHoles = modern
      ? [roundRect(-icx, iY, iW, iy1 - iy0, 0.04, 3), roundRect(icx, iY, iW, iy1 - iy0, 0.04, 3), roundRect(0, iY, pw, ph, 0.025, 3)]
      : [roundRect(0, iY, iW, iy1 - iy0, 0.03, 3)];
    emitCap(paint, surf, 0, SWATCH.primary, [...capHoles[0], ...(upper ? [grilleHole] : []), ...lowHoles, ...lampUnits.map((u) => u.hole)]);
    for (const u of lampUnits) {
      recess(det, u.hole, zFace, 1, 0.05, DSW.blackGloss, 0.5);
      emitFlat(det, u.hole, zFace + 0.05, -1, () => DSW.darkChrome, 0.55);
      const R = Math.min(0.054, u.h * 0.36);
      const px = u.sx * (u.xi + R + 0.03), ox = u.sx * (u.xo - R - 0.025);
      // projector lens (inner) and a chrome reflector bowl (outer), a light guide along the bottom
      lensDisc(lights, det, px, u.cy + 0.004, R, zFace + 0.032, -1, lightRect(LBAND.head), 0.022, DSW.chrome);
      addCyl(det, R * 0.7, R * 0.95, 0.03, [ox, u.cy + 0.004, zFace + 0.034], new THREE.Euler(Math.PI / 2, 0, 0), DSW.chrome, 16);
      capRect(lights, ox, u.cy + 0.004, R * 0.8, R * 0.8, zFace + 0.0165, -1, lightRect(LBAND.head, 0.25, 0.5));
      capRect(lights, u.cx, u.cy - u.h / 2 + 0.014, u.w - 0.05, 0.011, zFace + 0.008, -1, lightRect(LBAND.drl));
      headFace = [Math.abs(px), u.cy + 0.004, zFace - 0.02];
    }
    const zF = -hz;
    if (upper) {
    recess(det, grilleHole, zF, 1, 0.06, DSW.blackGloss, 0.5);
    // slat grilles: a visible mesh at the back of the opening, dark-chrome blades in front of it
    capRect(det, 0, gY, gW, gH, zF + 0.058, -1, spec.grille === 'slats' ? DETAIL.grille.honey : grilleR);
    if (spec.grille === 'slats' || spec.grille === 'bars') {
      const n = spec.grille === 'bars' ? 2 : 5;
      for (let k = 1; k <= n; k++) {
        addBox(det, gW - 0.012, spec.grille === 'bars' ? 0.032 : 0.018, 0.026, 0.006, [0, gb + (gH * k) / (n + 1), zF + 0.016], spec.grille === 'bars' ? DSW.chrome : DSW.darkChrome);
      }
    }
    // opening surround: thin dark-chrome (or chrome for bar grilles) lip proud of the fascia
    {
      // a bright, proud lip catches the street in its reflection: the opening reads as a moulded frame
      const sur = DSW.chrome;
      addBox(det, gW + 0.034, 0.018, 0.02, 0.007, [0, gt + 0.005, zF - 0.004], sur);
      addBox(det, gW + 0.034, 0.016, 0.02, 0.007, [0, gb - 0.005, zF - 0.004], sur);
      for (const sx of [-1, 1]) addBox(det, 0.016, gH + 0.026, 0.02, 0.007, [sx * (gW / 2 + 0.006), gY, zF - 0.004], sur);
    }
    }
    // an intake reads as a grille, not a hole: a shallow gloss surround, the honeycomb mesh close
    // behind the face where daylight reaches it, dark-chrome slats across it and gloss lips proud of
    // the bumper that catch the street
    const grilleIn = (hole, cx, w, y0, y1) => {
      recess(det, hole, zF, 1, 0.032, DSW.blackGloss, 0.55);
      capRect(det, cx, (y0 + y1) / 2, w, y1 - y0, zF + 0.03, -1, DETAIL.grille.honey);
      const n = y1 - y0 > 0.12 ? 3 : 2;
      for (let k = 1; k <= n; k++) addBox(det, w - 0.02, 0.013, 0.02, 0.004, [cx, y0 + ((y1 - y0) * k) / (n + 1), zF + 0.013], DSW.darkChrome);
      addBox(det, w + 0.016, 0.011, 0.014, 0.004, [cx, y1 + 0.004, zF - 0.002], DSW.blackGloss);
      addBox(det, w + 0.016, 0.011, 0.014, 0.004, [cx, y0 - 0.004, zF - 0.002], DSW.blackGloss);
    };
    if (modern) {
      for (const sx of [-1, 1]) grilleIn(lowHoles[sx < 0 ? 0 : 1], sx * icx, iW, iy0, iy1);

      // the plate in a shallow moulded pocket: a shadowed back wall, the plate set into it
      recess(det, lowHoles[2], zF, 1, 0.032, DSW.blackMatte, 0.5);
      emitFlat(det, lowHoles[2], zF + 0.032, -1, () => DSW.blackMatte, 0.5);
      capRect(det, 0, iY, 0.305, 0.152, zF + 0.02, -1, DETAIL.plate, true);
      plateFrame(det, iY, zF + 0.02, -1);
    } else {
      grilleIn(lowHoles[0], 0, iW, iy0, iy1);
      // front plate on a bracket over the intake
      const fPlateY = Math.min(iY + 0.02, gb - 0.09);
      addBox(det, 0.322, 0.168, 0.008, 0.003, [0, fPlateY, zF - 0.002], DSW.blackMatte);
      capRect(det, 0, fPlateY, 0.305, 0.152, zF - 0.0065, -1, DETAIL.plate, true);
      plateFrame(det, fPlateY, zF - 0.0065, -1);
    }
    // front splitter lip under the bumper
    addBox(det, fitWidth(fOut, fcapW * 2.0, fBot + 0.005, fBot + 0.03, 0.02), 0.03, 0.12, 0.012, [0, fBot + 0.01, zF + 0.04], DSW.blackMatte);
    // ---- rear: plate sits in a moulded recess with a lamp hood above it, finned diffuser below
    const plateY = spec.bed ? rBot + (rTop - rBot) * 0.3 : rBot + (rTop - rBot) * 0.42;
    const plateHole = roundRect(0, plateY, 0.37, 0.2, 0.025, 3);
    emitCap(paint, surf, 1, SWATCH.primary, [...capHoles[1], plateHole]);
    const zR = hz;
    recess(det, plateHole, zR, -1, 0.032, DSW.blackMatte, 0.5);
    emitFlat(det, plateHole, zR - 0.032, 1, () => DSW.blackMatte, 0.5);
    capRect(det, 0, plateY, 0.305, 0.152, zR - 0.02, 1, DETAIL.plate, true);
    plateFrame(det, plateY, zR - 0.02, 1);
    addBox(det, 0.22, 0.012, 0.022, 0.004, [0, plateY + 0.094, zR - 0.006], DSW.darkChrome);
    {
      const dw = fitWidth(rOut, rcapW * 1.7, rBot + 0.01, rBot + 0.06, 0.05);
      addBox(det, dw, 0.05, 0.1, 0.015, [0, rBot + 0.03, zR - 0.035], DSW.blackMatte);
      for (const f of [-0.3, -0.1, 0.1, 0.3]) addBox(det, 0.012, 0.055, 0.12, 0.004, [f * dw * 0.9, rBot + 0.01, zR - 0.04], DSW.blackMatte);
    }
    if (spec.kind === 'car' && spec.livery !== 'police') {
      for (const x of spec.lightsStyle === 'sleek' ? [-0.55, 0.55] : [-0.55]) {
        addCyl(det, 0.036, 0.04, 0.12, [x, rBot + 0.06, zR - 0.035], new THREE.Euler(Math.PI / 2, 0, 0), DSW.darkChrome, 14);
        addCyl(det, 0.027, 0.027, 0.01, [x, rBot + 0.06, zR + 0.022], new THREE.Euler(Math.PI / 2, 0, 0), DSW.blackMatte, 12);
      }
    }
    if (spec.pushbar) {
      for (const x of [-0.32, 0.32]) addTube(det, [[x, fBot + 0.08, fz - 0.02], [x, fBot + 0.12, fz - 0.16], [x, fTop - 0.02, fz - 0.16], [x, fTop + 0.02, fz - 0.02]], 0.022, DSW.blackMatte);
      addBox(det, 0.7, 0.05, 0.04, 0.02, [0, (fBot + fTop) / 2, fz - 0.17], DSW.blackMatte);
    }
  }

  // headlights in pockets on the rounded corners; tail lights as raised lenses on the rear caps
  const glowPts = {};
  if (!isBus) {
    if (!pocket) {
      // amphibious boat: lamp lenses on the bow corners
      const fb = surf.params(0.12);
      const yH1 = fb.yBelt - 0.035, yH0 = yH1 - 0.14;
      emitPatch(lights, surf, { d0: 0, d1: 0.42, t0: tAtHeight(surf, 0.12, yH0), t1: tAtHeight(surf, 0.12, yH1), nd: 6, nt: 2, offset: 0.003, uv: lightRect(LBAND.head), mirrorU: true });
    } else {
    const { tH0, tH1, tA, tB, dE } = pocket;
    const dep = isTruck ? 0.03 : 0.036;
    if (tH0 > tA + 1e-4) emitPatch(paint, surf, { d0: 0, d1: dE, t0: tA, t1: tH0, nd: 9, uv: 'livery' });
    if (tB > tH1 + 1e-4) emitPatch(paint, surf, { d0: 0, d1: dE, t0: tH1, t1: tB, nd: 9, uv: 'livery' });
    // inside the housing: indicator strip (bottom 22%), the reflector / projector lamp, DRL guide on top
    const tI = lerp(tH0, tH1, 0.22), tD = lerp(tH0, tH1, 0.86);
    emitPatch(lights, surf, { d0: 0.003, d1: dE - 0.004, t0: tH0, t1: tI, nd: 6, nt: 1, offset: -dep, uv: lightRect(LBAND.indF), mirrorU: true });
    emitPatch(lights, surf, { d0: 0.003, d1: dE - 0.004, t0: tI, t1: tD, nd: 7, nt: 2, offset: -dep, uv: lightRect(LBAND.head), mirrorU: true });
    emitPatch(lights, surf, { d0: 0.003, d1: dE - 0.004, t0: tD, t1: tH1, nd: 7, nt: 1, offset: -dep * 0.55, uv: lightRect(LBAND.drl), mirrorU: true });
    pocketWalls(det, surf, 0, dE, tH0, tH1, dep, DSW.blackGloss);
    surf.point(dE * 0.4, (tI + tD) / 2, 1, _p);
    surf.normal(dE * 0.4, (tI + tD) / 2, 1, _n);
    glowPts.head = headFace || [Math.abs(_p.x), _p.y, _p.z - 0.01];
    }
    // tail lights: every model family gets its own rear fascia; lamps are raised lenses in rims
    const rBelt = rear.cy + (rear.yBelt - rear.cy) * rear.ky;
    // box trucks carry their lamps low on the rear frame; sleek sedans get deep lamps, not strips
    let yT1 = spec.box ? 1.22 : rBelt - (spec.bed ? 0.05 : 0.03);
    let yT0 = yT1 - (spec.box ? 0.3 : style === 'square' ? 0.32 : spec.kind === 'car' && spec.L < 4.5 ? 0.17 : (spec.rearStyle || style) === 'sleek' ? 0.165 : 0.12);
    const rOutL = capOutline(surf, 1);
    const zR = hz;
    const tH = yT1 - yT0;
    // a deck that rounds over right at the belt (the notchback cab): drop the lamps to where the rear
    // panel is still full width, or they slide inboard and stack up over the plate
    if (!spec.box) {
      let wMax = 0;
      for (let y = rBot + 0.06; y < rTop - 0.01; y += 0.02) wMax = Math.max(wMax, capHalfWidthAt(rOutL, y));
      let s = 0;
      while (s < 0.3 && capHalfWidthAt(rOutL, yT1 - s) < wMax * 0.88) s += 0.01;
      yT1 -= s;
      yT0 -= s;
    }
    const xEdge = (y0, y1) => Math.min(capHalfWidthAt(rOutL, Math.max(y0, rBot + 0.1)), capHalfWidthAt(rOutL, y1));
    const rs = spec.rearStyle || style;
    const TL = LBAND.tail, IR = LBAND.indR, RV = LBAND.reverse;
    const lamps = [];
    let rimUV = DSW.blackGloss, wrap = false, bar = false, garnish = null, housing = null;
    const stack = (xi, xe, y0, y1, fa, fb) => {
      const a = y0 + (y1 - y0) * fa, b = y0 + (y1 - y0) * fb;
      lamps.push({ x0: xi, x1: xe, y0: b + 0.005, y1, band: TL, bulge: 0.012 });
      lamps.push({ x0: xi, x1: xe, y0: a + 0.005, y1: b - 0.005, band: IR, bulge: 0.008 });
      lamps.push({ x0: xi, x1: xe, y0, y1: a - 0.005, band: RV, bulge: 0.008 });
    };
    if (rs === 'sleek') {
      // coupe-sedan: long horizontal lamps that wrap the corners, thin light bar between them
      wrap = true;
      bar = true;
      const xe = xEdge(yT0, yT1) - 0.014, xi = xe - 0.42, ym = yT0 + tH * 0.4;
      lamps.push({ x0: xi, x1: xe, y0: ym, y1: yT1 - 0.008, band: TL, bulge: 0.024 });
      lamps.push({ x0: xi, x1: xi + 0.15, y0: yT0 + 0.012, y1: ym - 0.008, band: RV, bulge: 0.014 });
      lamps.push({ x0: xi + 0.16, x1: xe, y0: yT0 + 0.012, y1: ym - 0.008, band: TL, bulge: 0.016 });
    } else if (rs === 'classic') {
      // fleet sedan (taxi): upright stacked lamps in chrome rims, chrome trunk garnish
      rimUV = DSW.chrome;
      const y0 = yT0 - 0.075, y1 = yT1;
      const xe = xEdge(y0, y1) - 0.02;
      stack(xe - 0.16, xe, y0, y1, 0.3, 0.47);
      garnish = { y: yT1 - 0.032, h: 0.026, uv: DSW.chrome, xi: xe - 0.17 };
    } else if (rs === 'cruiser') {
      // police: three side-by-side chambers on a gloss-black panel across the trunk
      const y0 = yT0 + 0.01, y1 = yT1 - 0.006;
      const xe = xEdge(y0, y1) - 0.016;
      lamps.push({ x0: xe - 0.14, x1: xe, y0, y1, band: TL, bulge: 0.01 });
      lamps.push({ x0: xe - 0.255, x1: xe - 0.15, y0, y1, band: IR, bulge: 0.008 });
      lamps.push({ x0: xe - 0.355, x1: xe - 0.265, y0, y1, band: RV, bulge: 0.008 });
      garnish = { y: (y0 + y1) / 2, h: y1 - y0 + 0.02, uv: DSW.blackGloss, xi: xe - 0.36 };
    } else if (rs === 'round') {
      // hatch: twin round lamps per side in a dark housing, reverse lamp low in the bumper
      const r1 = Math.min(0.072, tH * 0.44), r2 = r1 * 0.75, cy = yT0 + tH * 0.52;
      const xe = xEdge(cy - r1, cy + r1) - 0.016;
      const c1 = xe - r1 - 0.006, c2 = c1 - r1 - r2 - 0.024;
      lamps.push({ disc: true, cx: c1, cy, r: r1, band: TL, bulge: 0.016 });
      lamps.push({ disc: true, cx: c2, cy, r: r2, band: IR, bulge: 0.012 });
      housing = { cx: (c1 + r1 + c2 - r2) / 2, w: c1 + r1 - (c2 - r2) + 0.036, cy, h: 2 * r1 + 0.03 };
      lamps.push({ x0: 0.24, x1: 0.36, y0: rBot + 0.1, y1: rBot + 0.135, band: RV, bulge: 0.004 });
    } else if (rs === 'tall') {
      // SUV: tall corner lamps up the D-pillar line, wrapping onto the flanks
      wrap = true;
      const y1 = yT1 + 0.01, y0 = y1 - 0.27;
      const xe = xEdge(y0, y1) - 0.014;
      stack(xe - 0.14, xe, y0, y1, 0.24, 0.4);
    } else if (spec.bed) {
      // pickup: tall three-chamber lamps at the bed corners in a dark-chrome bezel, wrapping the flank
      wrap = true;
      rimUV = DSW.darkChrome;
      const y1 = yT1 + 0.02, y0 = Math.max(rBot + 0.12, y1 - 0.44);
      const xe = xEdge(y0, y1) - 0.012;
      stack(xe - 0.13, xe, y0, y1, 0.22, 0.36);
      for (const l of lamps) l.bulge *= 1.8;
    } else {
      // vans: tall vertical lamps
      const xe = xEdge(yT0, yT1) - 0.016;
      stack(xe - (spec.kind === 'car' ? 0.17 : 0.14), xe, yT0, yT1, 0.28, 0.44);
    }
    {
      const tl = lamps.find((l) => l.band === TL);
      if (tl) glowPts.tail = tl.disc ? [tl.cx, tl.cy, zR + 0.02] : [(tl.x0 + tl.x1) / 2, (tl.y0 + tl.y1) / 2, zR + 0.02];
    }
    if (housing) {
      for (const side of [-1, 1]) {
        const o = roundRect(side * housing.cx, housing.cy, housing.w, housing.h, housing.h * 0.48, 5);
        emitFlat(det, o, zR + 0.0012, 1, () => DSW.blackGloss);
      }
    }
    for (const side of [-1, 1]) {
      for (const l of lamps) {
        if (l.disc) lensDisc(lights, det, side * l.cx, l.cy, l.r, zR, 1, lightRect(l.band), l.bulge, rimUV, l.band === TL);
        else {
          const xa = side * l.x0, xb = side * l.x1;
          lensRect(lights, det, Math.min(xa, xb), Math.max(xa, xb), l.y0, l.y1, zR, 1, lightRect(l.band), l.bulge, rimUV, side < 0);
        }
      }
    }
    if (bar) {
      const xi = lamps[0].x0 - 0.02;
      lensRect(lights, det, -xi, xi, yT1 - 0.034, yT1 - 0.014, zR, 1, lightRect(TL, 0.3, 0.7), 0.002, rimUV);
    }
    if (garnish) addBox(det, 2 * garnish.xi - 0.02, garnish.h, 0.012, 0.004, [0, garnish.y, zR + 0.004], garnish.uv);
    if (spec.bed && lamps.length) {
      // tailgate: shut lines between the lamps and above the bumper, a stamped crease, handle bezel
      const xg = lamps[0].x0 - 0.022, yb = rBot + 0.075, yt = rTop - 0.012;
      for (const side of [-1, 1]) addBox(det, 0.007, yt - yb, 0.004, 0.001, [side * xg, (yt + yb) / 2, zR + 0.0015], DSW.blackMatte);
      addBox(det, 2 * xg, 0.007, 0.004, 0.001, [0, yb, zR + 0.0015], DSW.blackMatte);
      addBox(paint, 2 * xg - 0.12, 0.016, 0.008, 0.004, [0, yb + (yt - yb) * 0.42, zR + 0.002], SWATCH.primary);
      addBox(det, 0.3, 0.075, 0.006, 0.012, [0, yt - 0.11, zR + 0.002], DSW.darkChrome);
    }
    if (wrap) {
      // the main lens continues round the corner onto the flank, inside a dark rim
      const w0 = lamps[0], tw0 = tAtHeight(surf, L - 0.002, w0.y0), tw1 = tAtHeight(surf, L - 0.002, w0.y1);
      const td = rs === 'tall' ? 0.16 : spec.bed ? 0.11 : 0.26;
      emitPatch(det, surf, { d0: L - td - 0.012, d1: L - 0.001, t0: tw0 - 0.008, t1: tw1 + 0.008, nd: 10, nt: 3, offset: 0.002, uv: DSW.blackGloss });
      emitPatch(lights, surf, { d0: L - td, d1: L - 0.003, t0: tw0, t1: tw1, nd: 10, nt: 3, offset: 0.0055, uv: lightRect(TL), mirrorU: true });
    }
    // centre high-mount stop light
    if (cab && cab.deck > cab.roofEnd + 0.6) {
      // sedan: on the parcel-shelf end of the trunk lid
      const d = cab.deck - 0.05;
      emitPatch(lights, surf, { d0: d - 0.025, d1: d, t0: 0.9, t1: 1, nd: 1, nt: 2, offset: -0.002, uv: lightRect(LBAND.brake) });
    } else if (spec.bed || isTruck) {
      surf.point(cab ? cab.roofEnd : L, 0.98, 1, _p);
      capRect(lights, 0, _p.y - 0.03, 0.3, 0.03, (cab ? cab.roofEnd : L) - hz + 0.06, 1, lightRect(LBAND.brake));
    } else if (cab) {
      // hatch / SUV / van: small lamp under the roof's trailing edge, above the glass
      surf.point(cab.roofEnd, 0.99, 1, _p);
      capRect(lights, 0, _p.y - 0.022, 0.26, 0.022, cab.roofEnd - hz + 0.012, 1, lightRect(LBAND.brake));
    }
  } else {
    // bus: rectangular lamp clusters on the caps + destination sign
    for (const side of [-1, 1]) {
      capRect(lights, side * 0.88, 0.75, 0.3, 0.16, fz, -1, lightRect(LBAND.head));
      capRect(lights, side * 0.88, 0.62, 0.3, 0.07, fz, -1, lightRect(LBAND.indF));
    }
    capRect(lights, 0, 2.68, 1.6, 0.26, fz, -1, lightRect(LBAND.special, 0.75, 1));
    capRect(det, 0, 0.62, 1.4, 0.22, fz - 0.002, -1, DETAIL.grille.mesh);
    capRect(det, 0, 0.62, 0.305, 0.152, fz - 0.01, -1, DETAIL.plate, true);
    addBox(det, 2.5, 0.28, 0.12, 0.05, [0, 0.42, -hz + 0.02], DSW.blackMatte);
    // ---- rear: louvred engine grille in a recess, plate box, vertical rows of round lamps in black
    // housings, wraparound bumper with a rubber top strip, route number sign, roof marker lamps
    const zR = hz;
    recess(det, busRear.grille, zR, -1, 0.06, DSW.blackMatte, 0.45);
    capRect(det, 0, 1.3, 1.5, 0.5, zR - 0.058, 1, DETAIL.grille.mesh);
    // deep louvres: thick angled blades with a dark gap between them, framed by side rails
    for (let y = 1.1; y <= 1.5; y += 0.066) addBox(det, 1.44, 0.024, 0.06, 0.006, [0, y, zR - 0.03], DSW.steel, new THREE.Euler(-0.6, 0, 0));
    for (const sx of [-0.73, 0, 0.73]) addBox(det, 0.03, 0.48, 0.06, 0.008, [sx, 1.3, zR - 0.03], DSW.darkChrome);
    recess(det, busRear.plate, zR, -1, 0.03, DSW.blackMatte, 0.5);
    emitFlat(det, busRear.plate, zR - 0.03, 1, () => DSW.blackMatte, 0.5);
    capRect(det, 0, 0.88, 0.305, 0.152, zR - 0.022, 1, DETAIL.plate, true);
    addBox(det, 0.26, 0.02, 0.03, 0.006, [0, 1.0, zR - 0.004], DSW.darkChrome);
    for (const side of [-1, 1]) {
      const hx = side * 0.98;
      // a raised housing pod (real depth) carrying domed lenses in chrome bezels
      addBox(det, 0.25, 0.96, 0.05, 0.04, [hx, 1.33, zR + 0.025], DSW.blackGloss);
      const zH = zR + 0.05;
      lensDisc(lights, det, hx, 1.69, 0.085, zH, 1, lightRect(LBAND.brake), 0.045, DSW.chrome, true);
      lensDisc(lights, det, hx, 1.47, 0.085, zH, 1, lightRect(LBAND.tail), 0.045, DSW.chrome, true);
      lensDisc(lights, det, hx, 1.25, 0.085, zH, 1, lightRect(LBAND.indR), 0.04, DSW.chrome);
      lensDisc(lights, det, hx, 1.03, 0.07, zH, 1, lightRect(LBAND.reverse), 0.032, DSW.chrome);
      lensDisc(lights, det, side * 1.02, 2.86, 0.035, zR, 1, lightRect(LBAND.tail), 0.01, DSW.blackGloss);
      // bumper corner wraps + red reflectors
      addBox(det, 0.22, 0.36, 0.6, 0.07, [side * 1.17, 0.5, zR - 0.22], DSW.blackMatte);
      capRect(lights, side * 0.9, 0.52, 0.2, 0.05, zR + 0.141, 1, lightRect(LBAND.tail, 0.1, 0.4));
    }
    // bumper: two-tier moulding (gloss upper, textured lower), rubber rub strip, step pads, tow eye
    addBox(det, 2.42, 0.2, 0.22, 0.06, [0, 0.58, zR + 0.03], DSW.blackGloss);
    addBox(det, 2.36, 0.16, 0.18, 0.05, [0, 0.4, zR + 0.01], DSW.blackMatte);
    addBox(det, 2.38, 0.04, 0.24, 0.015, [0, 0.69, zR + 0.03], DSW.rubber);
    addBox(det, 2.4, 0.035, 0.235, 0.012, [0, 0.48, zR + 0.032], DSW.rubber);
    for (const sx of [-0.55, 0.55]) addBox(det, 0.36, 0.012, 0.16, 0.004, [sx, 0.692, zR + 0.06], DSW.steel);
    addCyl(det, 0.03, 0.03, 0.06, [0, 0.4, zR + 0.12], new THREE.Euler(Math.PI / 2, 0, 0), DSW.darkChrome, 10);
    capRect(lights, 0, 2.72, 0.62, 0.17, rz, 1, lightRect(LBAND.special, 0.75, 1));
    // ---- sides: rubber rub rails between the wheel arches
    for (const side of [-1, 1]) {
      for (const [d0, d1] of [[0.7, 1.9], [3.35, 7.85], [9.35, 11.8]]) {
        addBox(det, 0.035, 0.07, d1 - d0, 0.015, [side * 1.287, 0.84, (d0 + d1) / 2 - hz], DSW.rubber);
      }
    }
    // big mirrors on arms
    for (const side of [-1, 1]) {
      addTube(det, [[side * 1.2, 2.3, -hz + 0.4], [side * 1.45, 2.4, -hz + 0.1], [side * 1.45, 2.1, -hz - 0.15]], 0.025, DSW.blackMatte);
      addBox(det, 0.22, 0.4, 0.08, 0.03, [side * 1.45, 1.9, -hz - 0.16], DSW.blackMatte);
    }
    // wipers on the windscreen
    addBox(det, 0.9, 0.02, 0.02, 0.008, [-0.4, 1.3, -hz - 0.03], DSW.blackMatte, new THREE.Euler(0, 0, 0.5));
    addBox(det, 0.9, 0.02, 0.02, 0.008, [0.45, 1.3, -hz - 0.03], DSW.blackMatte, new THREE.Euler(0, 0, -0.5));
    // roof HVAC pod
    addBox(paint, 1.8, 0.28, 3.2, 0.1, [0, 3.2, 1.5], SWATCH.primary);
  }

  // ---------------- type specials ----------------
  if (spec.sign === 'taxi') {
    const d = (cab.wsTop + cab.roofEnd) / 2 + 0.05;
    const p = surf.params(d);
    const y = p.yTop + p.crown;
    addBox(det, 0.9, 0.05, 0.36, 0.02, [0, y + 0.03, d - hz], DSW.blackMatte);
    // a moulded roof topper: a lit body with a rounded, narrower crown on top (not a plain box)
    addBox(det, 0.86, 0.18, 0.3, 0.06, [0, y + 0.145, d - hz], DSW.white);
    addBox(det, 0.72, 0.09, 0.2, 0.045, [0, y + 0.26, d - hz], DSW.white);
    addBox(det, 0.88, 0.014, 0.31, 0.006, [0, y + 0.058, d - hz], DSW.chrome);
    capRect(lights, 0, y + 0.15, 0.76, 0.13, d - hz - 0.152, -1, lightRect(LBAND.special, 0.5, 0.75));
    capRect(lights, 0, y + 0.15, 0.76, 0.13, d - hz + 0.152, 1, lightRect(LBAND.special, 0.5, 0.75));
  }
  if (spec.lightbar) {
    const d = (cab.wsTop + cab.roofEnd) / 2 - 0.1;
    const p = surf.params(d);
    const y = p.yTop + p.crown;
    addBox(det, 1.34, 0.06, 0.36, 0.02, [0, y + 0.045, d - hz], DSW.blackMatte);
    for (const side of [-1, 1]) addBox(det, 0.08, 0.06, 0.3, 0.01, [side * 0.6, y + 0.0, d - hz], DSW.blackMatte);
    addBox(det, 0.3, 0.13, 0.33, 0.035, [0, y + 0.135, d - hz], DSW.darkChrome);
    for (const sz of [-1, 1]) addBox(det, 0.2, 0.05, 0.006, 0.003, [0, y + 0.135, d - hz + sz * 0.167], DSW.chrome);
    for (const side of [-1, 1]) {
      const u0 = side < 0 ? 0 : 0.25, u1 = side < 0 ? 0.25 : 0.5;
      const lens = roundedBox(0.5, 0.13, 0.32, 0.05, 2);
      _m.makeTranslation(side * 0.4, y + 0.135, d - hz);
      lights.add(lens, { matrix: _m, uvRect: lightRect(LBAND.special, u0 + 0.05, u1 - 0.05) });
      lens.dispose();
      // LED module dividers and end caps
      for (const k of [0, 1, 2]) addBox(det, 0.012, 0.136, 0.326, 0.004, [side * (0.27 + k * 0.125), y + 0.135, d - hz], DSW.blackGloss);
      addBox(det, 0.03, 0.14, 0.33, 0.012, [side * 0.66, y + 0.135, d - hz], DSW.blackMatte);
    }
    // grille-mounted strobes
    capRect(lights, -0.25, fTop - 0.1, 0.12, 0.03, fz - 0.006, -1, lightRect(LBAND.special, 0.05, 0.2));
    capRect(lights, 0.25, fTop - 0.1, 0.12, 0.03, fz - 0.006, -1, lightRect(LBAND.special, 0.3, 0.45));
    // spotlight + antenna
    addCyl(det, 0.004, 0.004, 0.7, [0.3, y + 0.35, cab.roofEnd - hz - 0.1], null, DSW.blackMatte, 4);
  }
  if (spec.roofRails) {
    for (const side of [-1, 1]) {
      const pts = [];
      for (let d = cab.wsTop + 0.12; d <= cab.roofEnd - 0.08; d += 0.15) {
        surf.point(d, T.roof + 0.04, side, _p);
        pts.push([_p.x - side * 0.02, _p.y + 0.045, _p.z]);
      }
      addTube(det, pts, 0.016, DSW.alu, 6);
      for (const k of [0, pts.length - 1]) addBox(det, 0.05, 0.05, 0.12, 0.015, [pts[k][0], pts[k][1] - 0.02, pts[k][2]], DSW.blackMatte);
    }
  }
  if (cab && spec.kind === 'car' && !spec.lightbar && !spec.sign) {
    // shark-fin antenna
    const d = cab.roofEnd - 0.12;
    const p = surf.params(d);
    addBox(det, 0.06, 0.06, 0.16, 0.025, [0, p.yTop + p.crown + 0.02, d - hz], DSW.blackGloss);
  }
  if (spec.bed) {
    const b = spec.bed;
    const pts = [];
    // inner walls follow the bed rails (t = gh0) down to the floor; floor is bedliner
    for (const side of [-1, 1]) {
      const base = paint.count;
      const ds = [];
      for (let d = b.d0; d <= b.d1 + 1e-6; d += (b.d1 - b.d0) / 12) ds.push(d);
      for (const d of ds) {
        surf.point(d, T.gh0, side, _p);
        const x = _p.x - side * 0.04;
        paint.vert(x, _p.y, d - hz, -side, 0, 0, ...SWATCH.primary);
        paint.vert(x, b.floor, d - hz, -side, 0, 0, ...SWATCH.dark);
      }
      for (let i = 0; i < ds.length - 1; i++) {
        const a = base + i * 2, c = a + 2;
        if (side > 0) {
          paint.tri(a, a + 1, c);
          paint.tri(a + 1, c + 1, c);
        } else {
          paint.tri(a, c, a + 1);
          paint.tri(a + 1, c, c + 1);
        }
      }
      pts.push(side);
    }
    const fw = surf.params((b.d0 + b.d1) / 2).wGH0 - 0.04;
    const yRail = surf.params(b.d0).yBelt;
    // floor
    const a = det.vert(-fw, b.floor, b.d0 - hz, 0, 1, 0, ...DSW.bedliner);
    const c2 = det.vert(fw, b.floor, b.d0 - hz, 0, 1, 0, ...DSW.bedliner);
    const e = det.vert(fw, b.floor, b.d1 - hz, 0, 1, 0, ...DSW.bedliner);
    const f = det.vert(-fw, b.floor, b.d1 - hz, 0, 1, 0, ...DSW.bedliner);
    det.tri(a, e, c2);
    det.tri(a, f, e);
    // front wall (cab back) and tailgate inner
    capRect(paint, 0, (b.floor + yRail) / 2, fw * 2, yRail - b.floor, b.d0 - hz + 0.001, 1, [SWATCH.dark[0], SWATCH.dark[1], SWATCH.dark[0], SWATCH.dark[1]]);
    capRect(paint, 0, (b.floor + yRail) / 2, fw * 2, yRail - b.floor, b.d1 - hz - 0.001, -1, [SWATCH.primary[0], SWATCH.primary[1], SWATCH.primary[0], SWATCH.primary[1]]);
    // tailgate handle (in the bezel added with the rear fascia)
    addBox(det, 0.22, 0.05, 0.02, 0.01, [0, yRail - 0.12, hz + 0.005], DSW.blackMatte);
    // cab / bed split and a fuel door on the left bed side
    emitPatch(det, surf, { d0: b.d0 - 0.032, d1: b.d0 - 0.024, t0: T.side + 0.02, t1: T.gh0 - 0.004, nd: 1, nt: 8, offset: 0.0015, uv: DSW.blackMatte });
    {
      const fd = b.d0 + 0.45, ft = (T.side + T.gh0) / 2 + 0.02;
      emitPatch(det, surf, { d0: fd, d1: fd + 0.17, t0: ft, t1: ft + 0.08, nd: 2, nt: 2, sides: [-1], offset: 0.0012, uv: DSW.blackMatte });
      emitPatch(paint, surf, { d0: fd + 0.008, d1: fd + 0.162, t0: ft + 0.005, t1: ft + 0.075, nd: 2, nt: 2, sides: [-1], offset: 0.0022, uv: SWATCH.primary });
    }
  }
  if (spec.box) {
    const b0 = spec.box.d0, bh = 2.9, bTop = 2.93, bBot = 0.72, bw = 1.13;
    // box body hardware: aluminium corner posts, top and bottom rails, side posts every 1.1 m
    for (const side of [-1, 1]) {
      for (const d of [b0 + 0.03, L - 0.03]) addBox(det, 0.05, bTop - bBot, 0.05, 0.01, [side * (bw + 0.004), (bTop + bBot) / 2, d - hz], DSW.alu);
      addBox(det, 0.035, 0.07, L - b0, 0.01, [side * (bw + 0.006), bTop - 0.035, (b0 + L) / 2 - hz], DSW.alu);
      addBox(det, 0.035, 0.09, L - b0, 0.01, [side * (bw + 0.006), bBot + 0.045, (b0 + L) / 2 - hz], DSW.alu);
      for (let d = b0 + 1.1; d < L - 0.5; d += 1.1) addBox(det, 0.018, bTop - bBot - 0.16, 0.03, 0.006, [side * (bw + 0.003), (bTop + bBot) / 2, d - hz], DSW.alu, null, 0.85);
    }
    for (const y of [bTop - 0.035]) addBox(det, 2 * bw + 0.02, 0.07, 0.035, 0.01, [0, y, b0 - hz + 0.01], DSW.alu);
    void bh;
    // chassis under the box: frame rails, cross members, fuel tank and battery box, mud flaps
    for (const sx of [-0.44, 0.44]) addBox(det, 0.09, 0.2, L - 1.4, 0.02, [sx, 0.62, (1.2 + L) / 2 - hz], DSW.blackMatte);
    for (let d = 2.2; d < L - 0.4; d += 0.9) addBox(det, 0.84, 0.06, 0.08, 0.01, [0, 0.58, d - hz], DSW.blackMatte);
    const tankD = (spec.axles[0] + spec.axles[1]) / 2 - 0.3;
    addCyl(det, 0.24, 0.24, 1.05, [-0.78, 0.6, tankD - hz], new THREE.Euler(Math.PI / 2, 0, 0), DSW.alu, 16);
    addBox(det, 0.42, 0.36, 0.5, 0.03, [0.82, 0.6, tankD + 0.2 - hz], DSW.blackMatte);
    for (const side of [-1, 1]) addBox(det, 0.42, 0.5, 0.015, 0.005, [side * 0.86, 0.45, spec.axles[1] + spec.wheelR + 0.3 - hz], DSW.rubber);
    // cab: entry steps under the doors, grab handles, big mirrors on arms, roof marker lamps
    for (const side of [-1, 1]) {
      addBox(det, 0.12, 0.035, 0.42, 0.01, [side * 0.98, 0.42, 1.32 - hz], DSW.alu);
      addBox(det, 0.025, 0.4, 0.025, 0.01, [side * 1.04, 1.45, 1.84 - hz], DSW.alu);
      addTube(det, [[side * 1.0, 1.75, 0.72 - hz], [side * 1.22, 1.78, 0.62 - hz], [side * 1.24, 1.45, 0.62 - hz]], 0.018, DSW.blackMatte);
      addBox(det, 0.08, 0.36, 0.17, 0.02, [side * 1.27, 1.6, 0.6 - hz], DSW.blackMatte);
      addBox(det, 0.07, 0.3, 0.012, 0.003, [side * 1.27, 1.6, 0.6 - hz + 0.09], DSW.mirror);
    }
    for (const x of [-0.3, 0, 0.3]) capRect(lights, x, 2.165, 0.1, 0.035, 1.3 - hz, -1, lightRect(LBAND.indF));
    // box truck: rear roll-up door slats, latch, rub rails and marker lights
    for (let y = 0.9; y < 2.8; y += 0.24) addBox(det, 2.0, 0.012, 0.012, 0.004, [0, y, hz + 0.004], DSW.steel, null, 0.6);
    addBox(det, 0.08, 0.3, 0.03, 0.01, [0, 1.0, hz + 0.01], DSW.steel);
    // company decal across the top of the door (livery swatch strip, so each truck shows its own)
    capRect(paint, 0, 2.5, 1.95, 0.64, hz + 0.0025, 1, [0.592, 0.877, 0.778, 0.998]);
    addBox(det, 2.28, 0.1, 0.18, 0.03, [0, 0.62, hz - 0.05], DSW.blackMatte);
    for (const side of [-1, 1]) {
      addBox(det, 0.04, 0.06, 4.3, 0.015, [side * 1.14, 0.9, (spec.box.d0 + L) / 2 - hz], DSW.steel);
      capRect(lights, side * 0.98, 2.88, 0.08, 0.05, hz + 0.006, 1, lightRect(LBAND.tail));
      capRect(lights, side * 0.95, 2.88, 0.08, 0.05, spec.box.d0 - hz - 0.01, -1, lightRect(LBAND.indF));
    }
    // cab roof fairing
    addBox(paint, 1.8, 0.05, 0.1, 0.02, [0, 2.26, spec.box.d0 - hz - 0.08], SWATCH.primary);
  }
  if (isBoat) {
    const dk = spec.deck;
    // deck tub liner + benches + canopy on posts + windscreen + rails
    emitPatch(det, surf, { d0: dk.d0, d1: dk.d1, t0: T.side + 0.1, t1: T.gh0, nd: 18, offset: -0.05, flip: true, uv: DSW.white, color: 0.85 });
    const deckY = 1.0;
    const fw = 1.12;
    {
      const a = det.vert(-fw, deckY, dk.d0 - hz, 0, 1, 0, ...DSW.steel);
      const b = det.vert(fw, deckY, dk.d0 - hz, 0, 1, 0, ...DSW.steel);
      const c = det.vert(fw, deckY, dk.d1 - hz, 0, 1, 0, ...DSW.steel);
      const e = det.vert(-fw, deckY, dk.d1 - hz, 0, 1, 0, ...DSW.steel);
      det.tri(a, c, b);
      det.tri(a, e, c);
    }
    for (let d = dk.d0 + 1.2; d < dk.d1 - 0.4; d += 0.85) {
      for (const side of [-1, 1]) {
        addBox(det, 0.95, 0.08, 0.42, 0.03, [side * 0.55, 1.42, d - hz], DSW.blue);
        addBox(det, 0.95, 0.42, 0.07, 0.03, [side * 0.55, 1.66, d - hz + 0.22], DSW.blue, new THREE.Euler(0.12, 0, 0));
      }
    }
    // driver seat + console at the front of the tub
    addBox(det, 2.0, 0.55, 0.45, 0.08, [0, 1.6, dk.d0 - hz + 0.3], DSW.blackMatte);
    const sw = new THREE.TorusGeometry(0.22, 0.022, 6, 18);
    _m.makeRotationFromEuler(new THREE.Euler(-0.9, 0, 0)).setPosition(-0.5, 2.0, dk.d0 - hz + 0.55);
    det.add(sw, { matrix: _m, uv: DSW.blackMatte });
    // windscreen frame + glass
    const wz = dk.d0 - hz + 0.02;
    addBox(det, 2.3, 0.06, 0.06, 0.02, [0, 2.62, wz - 0.15], DSW.chrome);
    for (const x of [-1.12, 0, 1.12]) addBox(det, 0.05, 0.75, 0.05, 0.02, [x, 2.25, wz - 0.07], DSW.chrome, new THREE.Euler(-0.2, 0, 0));
    {
      const gq = new THREE.PlaneGeometry(2.2, 0.68);
      _m.makeRotationFromEuler(new THREE.Euler(-0.2 + Math.PI, 0, 0)).setPosition(0, 2.25, wz - 0.07);
      glass.add(gq, { matrix: _m, uv: [0, 0] });
      _m.makeRotationFromEuler(new THREE.Euler(-0.2, 0, 0)).setPosition(0, 2.25, wz - 0.069);
      glass.add(gq, { matrix: _m, uv: [0, 0] });
      gq.dispose();
    }
    // canopy
    const c0 = dk.d0 + 0.2, c1 = dk.d1 + 0.1, cy = 3.15;
    addBox(paint, 2.42, 0.1, c1 - c0, 0.05, [0, cy, (c0 + c1) / 2 - hz], [SWATCH.secondary[0], SWATCH.secondary[1]]);
    addBox(det, 2.36, 0.02, c1 - c0 - 0.06, 0.01, [0, cy - 0.06, (c0 + c1) / 2 - hz], DSW.white, null, 0.9);
    for (let d = c0 + 0.15; d <= c1 - 0.1; d += (c1 - c0 - 0.25) / 4) for (const side of [-1, 1]) addCyl(det, 0.03, 0.03, cy - 1.85, [side * 1.13, (cy + 1.85) / 2, d - hz], null, DSW.chrome, 8);
    // side rails
    for (const side of [-1, 1]) addBox(det, 0.035, 0.035, c1 - c0, 0.015, [side * 1.13, 2.3, (c0 + c1) / 2 - hz], DSW.chrome);
    // bow details: towing eye, bumper, front plate
    addBox(det, 1.6, 0.18, 0.18, 0.06, [0, 1.25, -hz + 0.25], DSW.blackMatte);
    capRect(det, 0, 1.45, 0.305, 0.152, -hz + 0.5, -1, DETAIL.plate, true);
    capRect(det, 0, 1.4, 0.305, 0.152, hz + 0.01, 1, DETAIL.plate, true);
    // propeller shroud at the stern
    addCyl(det, 0.3, 0.3, 0.3, [0, 0.95, hz - 0.35], new THREE.Euler(Math.PI / 2, 0, 0), DSW.steel, 14);
    addBox(det, 0.06, 0.6, 0.4, 0.02, [0, 0.95, hz - 0.15], DSW.steel);
    // life rings
    for (const side of [-1, 1]) {
      const ring = new THREE.TorusGeometry(0.22, 0.05, 8, 16);
      _m.makeRotationY(Math.PI / 2).setPosition(side * 1.17, 2.25, 4.8 - hz);
      det.add(ring, { matrix: _m, uv: DSW.orange });
      ring.dispose();
    }
  }

  // ---------------- wheels ----------------
  const wheels = [];
  for (let i = 0; i < spec.axles.length; i++) {
    for (const side of [-1, 1]) {
      wheels.push({ x: side * (spec.track / 2), y: spec.wheelR, z: spec.axles[i] - hz, r: spec.wheelR, w: spec.wheelW, side, steer: i === 0, drive: i > 0 || spec.phys.drive !== 'rwd', front: i === 0 });
    }
  }
  // fix drive flags
  for (const w of wheels) {
    const d = spec.phys.drive;
    w.drive = d === 'awd' || (d === 'fwd' && w.front) || (d === 'rwd' && !w.front);
  }

  const lod0 = { paint: paint.build(), glass: glass.build(), detail: det.build(), lights: lights.build() };
  // (a hero body only needs its close-range parts: the far LODs and the livery come from the base model)
  const lod1 = lod0Only ? null : buildLod1(spec, wins);
  const lod2 = lod0Only ? null : buildLod1(spec, wins, true);
  const dims = { L, W: surf.params(L / 2).w * 2, H: surf.params(cab ? (cab.wsTop + cab.roofEnd) / 2 : L / 2).yTop + 0.04 };
  if (isBoat) dims.H = 3.25;
  return { id, spec, lod0, lod1, lod2, wheels, dims, livery: lod0Only ? null : liveryTexture(spec, id, liveryK), surf, glow: glowPts.tail || glowPts.head ? glowPts : null };
}

function buildLod1(spec, wins, coarse = false) {
  // coarse: the distant LOD (~110 m+), half the sections around and along, plain wheel discs
  const surf = new BodySurface(spec, coarse ? -1 : 0);
  const geo = new Geo();
  const L = spec.L, hz = L / 2, cab = spec.cabin;
  const isBus = spec.kind === 'bus';
  const gh = isBus ? { cowl: 0.35, deck: L - 0.35 } : cab;
  const glassC = [0.03, 0.035, 0.045];
  const holes = [];
  const extra = [];
  if (gh) {
    holes.push({ d0: gh.cowl, d1: gh.deck, t0: T.gh0, t1: T.gh1 });
    extra.push(gh.cowl, gh.deck);
  }
  if (cab) {
    extra.push(cab.wsTop, cab.roofEnd);
    holes.push({ d0: cab.cowl, d1: cab.wsTop, t0: T.roof, t1: 1 });
    if (cab.deck > cab.roofEnd + 0.02) holes.push({ d0: cab.roofEnd, d1: cab.deck, t0: T.roof, t1: 1 });
  }
  if (spec.bed) {
    holes.push({ d0: spec.bed.d0, d1: spec.bed.d1, t0: T.gh0, t1: 1 });
    extra.push(spec.bed.d0, spec.bed.d1);
  }
  if (spec.deck) {
    holes.push({ d0: spec.deck.d0, d1: spec.deck.d1, t0: T.gh0, t1: 1 });
    extra.push(spec.deck.d0, spec.deck.d1);
  }
  const st = surf.stations(extra, coarse ? Math.max(0.55, L / 8) : Math.max(0.25, L / 18));
  // livery-driven colours: sample a coarse colour per region
  const lowerDark = spec.cladding;
  const col = (d, t) => {
    if (t < T.rockerIn + 0.01) return [0.05, 0.05, 0.05];
    if (lowerDark && t < T.side + 0.05) return [0.08, 0.08, 0.085];
    if (spec.livery === 'police' && t < 0.27) return [0.075, 0.13, 0.24];
    if (spec.livery === 'bus' && t > 0.36 && t < T.belt) return [0.95, 0.72, 0.02];
    if (spec.livery === 'duck' && t < 0.2) return [0.1, 0.37, 0.66];
    // parcel truck: the blue lower band and cab read at a distance too
    if (spec.livery === 'parcel' && t < 0.23 && (d < spec.box.d0 - 0.05 || t > 0.13)) return [0.11, 0.31, 0.61];
    return [1, 1, 1];
  };
  // body
  for (const side of [-1, 1]) {
    const ts = surf.tSamples;
    const base = geo.count;
    for (const d of st) for (const t of ts) {
      surf.point(d, t, side, _p);
      surf.normal(d, t, side, _n);
      const c = col(d, t);
      geo.vert(_p.x, _p.y, _p.z, _n.x, _n.y, _n.z, 0, 0, ...c);
    }
    const nt = ts.length;
    for (let i = 0; i < st.length - 1; i++) {
      const dc = (st[i] + st[i + 1]) / 2;
      for (let j = 0; j < nt - 1; j++) {
        const tc = (ts[j] + ts[j + 1]) / 2;
        if (holes.some((h) => dc > h.d0 && dc < h.d1 && tc > h.t0 && tc < h.t1)) continue;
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
  // greenhouse filled as dark glass (with body-colour C pillars approximated)
  if (gh) {
    emitPatch(geo, surf, { d0: gh.cowl, d1: gh.deck, t0: T.gh0, t1: T.gh1, nd: Math.max(3, Math.round((gh.deck - gh.cowl) / 0.5)), nt: 2, uv: [0, 0], color: glassC });
  }
  if (cab) {
    emitPatch(geo, surf, { d0: cab.cowl, d1: cab.wsTop, t0: T.roof, t1: 1, nd: 3, nt: 2, uv: [0, 0], color: glassC });
    if (cab.deck > cab.roofEnd + 0.02) emitPatch(geo, surf, { d0: cab.roofEnd, d1: cab.deck, t0: T.roof, t1: 1, nd: 3, nt: 2, uv: [0, 0], color: glassC });
  }
  if (spec.bed) {
    const b = spec.bed;
    const fw = surf.params((b.d0 + b.d1) / 2).wGH0;
    const a = geo.vert(-fw, b.floor + 0.2, b.d0 - hz, 0, 1, 0, 0, 0, 0.06, 0.06, 0.06);
    const c = geo.vert(fw, b.floor + 0.2, b.d0 - hz, 0, 1, 0, 0, 0, 0.06, 0.06, 0.06);
    const e = geo.vert(fw, b.floor + 0.2, b.d1 - hz, 0, 1, 0, 0, 0, 0.06, 0.06, 0.06);
    const f = geo.vert(-fw, b.floor + 0.2, b.d1 - hz, 0, 1, 0, 0, 0, 0.06, 0.06, 0.06);
    geo.tri(a, e, c);
    geo.tri(a, f, e);
  }
  if (spec.deck) {
    const dk = spec.deck;
    const g2 = roundedBox(2.42, 0.1, dk.d1 - dk.d0, 0.04, 1);
    _m.makeTranslation(0, 3.15, (dk.d0 + dk.d1) / 2 - hz);
    geo.add(g2, { matrix: _m, color: [0.9, 0.64, 0.02] });
    const fl = new THREE.PlaneGeometry(2.3, dk.d1 - dk.d0).rotateX(-Math.PI / 2);
    _m.makeTranslation(0, 1.4, (dk.d0 + dk.d1) / 2 - hz);
    geo.add(fl, { matrix: _m, color: [0.15, 0.3, 0.6] });
  }
  emitCap(geo, surf, 0, [0, 0], [], 1);
  emitCap(geo, surf, 1, [0, 0], [], 1);
  if (isBus) {
    const g2 = new THREE.PlaneGeometry(2.0, 1.25);
    _m.makeRotationY(Math.PI).setPosition(0, 1.85, -hz - 0.01);
    geo.add(g2, { matrix: _m, color: glassC });
  }
  // wheels: dark cylinders with a lighter hub face
  for (let i = 0; i < spec.axles.length; i++) {
    for (const side of [-1, 1]) {
      const cyl = new THREE.CylinderGeometry(spec.wheelR, spec.wheelR, spec.wheelW, coarse ? 8 : 16, 1, false);
      cyl.rotateZ(Math.PI / 2);
      _m.makeTranslation(side * (spec.track / 2), spec.wheelR, spec.axles[i] - hz);
      geo.add(cyl, { matrix: _m, color: [0.035, 0.035, 0.038] });
      // rim face at a distance: bright lip, mid-grey spoke field, dark hub (reads as an alloy, not a disc)
      _q.setFromAxisAngle(new THREE.Vector3(0, 1, 0), side * Math.PI / 2);
      _m.makeRotationFromQuaternion(_q).setPosition(side * (spec.track / 2 + spec.wheelW / 2 + 0.003), spec.wheelR, spec.axles[i] - hz);
      if (coarse) {
        const disc = new THREE.CircleGeometry(spec.wheelR * 0.68, 7);
        geo.add(disc, { matrix: _m, color: [0.45, 0.46, 0.48] });
        cyl.dispose();
        disc.dispose();
        continue;
      }
      const lip = new THREE.RingGeometry(spec.wheelR * 0.58, spec.wheelR * 0.7, 16, 1);
      geo.add(lip, { matrix: _m, color: [0.72, 0.73, 0.75] });
      const field = new THREE.RingGeometry(spec.wheelR * 0.16, spec.wheelR * 0.58, 16, 1);
      geo.add(field, { matrix: _m, color: [0.36, 0.37, 0.39] });
      const hub = new THREE.CircleGeometry(spec.wheelR * 0.16, 6);
      geo.add(hub, { matrix: _m, color: [0.1, 0.1, 0.11] });
      cyl.dispose();
      lip.dispose();
      field.dispose();
      hub.dispose();
    }
  }
  // box truck: the company panel across the top of the rear door (the far LOD's livery colour swap
  // repaints it per truck, like the parcel-blue band)
  if (spec.box) {
    const pl = new THREE.PlaneGeometry(1.95, 0.64);
    _m.makeTranslation(0, 2.5, hz + 0.012);
    geo.add(pl, { matrix: _m, color: [0.11, 0.31, 0.61] });
    pl.dispose();
  }
  return geo.build();
}

export { windowList };
