import * as THREE from 'three';
import { SunLight } from 'three/addons/lights/SunLight.js';
import { installShaderChunks, FOG_UNIFORMS } from './chunks.js';
import { createSkyLUT, scatterJS, transmittanceJS } from './atmosphere.js';
import { createSkyUniforms, createSkyMaterial } from './skyShader.js';
import { getNoiseTexture } from './noise.js';
import { chunkable, chunkCaster } from '../core/perf/chunkcast.js';

// Sky, sun/moon, time of day, shadows, image-based lighting, exposure and fog.
// Public contract (stable):
//   ctx.sky.setTime(hours)    0..24            ctx.sky.hours        current time
//   ctx.sky.sunDir            Vector3 to the sun (normalized)
//   ctx.sky.sun               the shadow-casting key light (three SunLight, 2 cascades). At night it
//                             follows the moon. Do NOT add other shadow-casting DirectionalLights.
//   ctx.sky.nightFactor       0 (day) .. 1 (full night) — windows, street lights, car lights
//   ctx.sky.timeScale         game minutes per real second (default 1 → 24 min days)
//   ctx.sky.frozen            stop the clock
//   ctx.sky.uniforms          shared uniforms for custom shaders: { uSunDir, uTime, uNight }
//   ctx.sky.exposure          current pre-exposure applied to sun-driven light (informative)
//   event 'time:changed'      (hours)
// Mid-October Boston solar model: sunrise ≈ 07:05, solar noon ≈ 12:45, sunset ≈ 18:12.

const BOSTON_LAT = 42.36 * (Math.PI / 180);
const DEG = Math.PI / 180;
const SUN_E = 4.3; // solar irradiance scale in pre-exposed scene units

function solarDir(h, declDeg, noon, out) {
  const decl = declDeg * DEG;
  const ha = ((h - noon) / 12) * Math.PI;
  const sinEl = Math.sin(BOSTON_LAT) * Math.sin(decl) + Math.cos(BOSTON_LAT) * Math.cos(decl) * Math.cos(ha);
  const el = Math.asin(sinEl);
  const az = Math.atan2(Math.sin(ha), Math.cos(ha) * Math.sin(BOSTON_LAT) - Math.tan(decl) * Math.cos(BOSTON_LAT));
  // az: 0 = south, + = west. World: south = +z, west = -x
  const cosEl = Math.cos(el);
  return out.set(-Math.sin(az) * cosEl, Math.sin(el), Math.cos(az) * cosEl).normalize();
}

const lum = (c) => 0.2126 * c[0] + 0.7152 * c[1] + 0.0722 * c[2];
const smooth = THREE.MathUtils.smoothstep;
const lerp = THREE.MathUtils.lerp;

const FAR_CASTER_LAYER = 6;
const DBG = new Set(typeof location !== 'undefined' ? (new URLSearchParams(location.search).get('skydbg') || '').split(',') : []);
// [perf] the same set, for in-page A/B benches of the caster culls (norefine / nochunk / noinstcull
// switched at runtime on one game state)
if (typeof window !== 'undefined') window.__skydbg = DBG;

// Cascade fit for the sun (a copy of SunLightShadow.updateMatrices with a tunable split): the
// stock split averages uniform and logarithmic (lambda 0.5); leaning logarithmic gives the near
// cascade, where railings, awnings and leaves cast at street level, ~1.6x the texel density.
const _lo = new THREE.Matrix4(), _vl = new THREE.Matrix4(), _ld = new THREE.Vector3(), _up = new THREE.Vector3(), _ce = new THREE.Vector3();
const _nc = [0, 1, 2, 3].map(() => new THREE.Vector3()), _fc = [0, 1, 2, 3].map(() => new THREE.Vector3()), _cc = [...Array(8)].map(() => new THREE.Vector3());
// [perf] Per-cascade caster cull. The stock cascade box is the bounding sphere of the view-frustum
// slice, so each pass also drew casters behind the camera and (for the far cascade) the casters of
// the near cascade's ground. A caster can only darken a receiver inside the slice if its light-space
// footprint (the disk of its bounding sphere seen from the sun) overlaps the slice's light-space
// footprint (the convex hull of the slice's 8 corners), grown by the PCF kernel + normal bias. The
// test is exact up to that margin, so it changes no pixel; it only drops draws that were invisible.
const _cs = new THREE.Sphere();
const RF_LEVELS = 32, RF_EDGES = 64; // refinement depth levels per slice; max hull edges per level
class CascadeFrustum extends THREE.Frustum {
  constructor() {
    super();
    this.en = new Float64Array(24); // per hull edge: outward normal x, y and offset
    this.ne = 0; // 0 = no footprint test (plain frustum)
    this.ax = new Float64Array(6); // light-space x and y axes in world space
    this.margin = 0;
    this.box = new Float64Array(4); // footprint box in the cascade camera frame: left, right, bottom, top
    this.cullCam = new THREE.OrthographicCamera();
    // sun-side refinement (see refine): light-space slice corners, outward face planes, world up in
    // light space, the lowest receiver height and the depth slack of the shadow compare
    this.cn = new Float64Array(24);
    this.fp = new Float64Array(24);
    this.ya = new Float64Array(3);
    this.az = new Float64Array(3); // light-space z axis (towards the sun) in world space
    this.yMin = -Infinity;
    this.zSlack = 0;
    this.rf = false;
    // per depth level of the refinement: fit stamp, mode (0 test edges, 1 keep, 2 drop), edges
    this.zLo = 0;
    this.zHi = 0;
    this.cullFrame = 0;
    this.lvStamp = new Int32Array(RF_LEVELS).fill(-1);
    this.lvMode = new Uint8Array(RF_LEVELS);
    this.lvNe = new Uint8Array(RF_LEVELS);
    this.lvE = new Float64Array(RF_LEVELS * RF_EDGES * 3);
  }
  intersectsObject(object) {
    let bs;
    if (object.boundingSphere !== undefined) {
      if (object.boundingSphere === null) object.computeBoundingSphere();
      bs = object.boundingSphere;
    } else {
      const g = object.geometry;
      if (g.boundingSphere === null) g.computeBoundingSphere();
      bs = g.boundingSphere;
    }
    return this.intersectsSphereFootprint(_cs.copy(bs).applyMatrix4(object.matrixWorld));
  }
  /** world-space sphere vs the cascade frustum and its light-space footprint hull */
  intersectsSphereFootprint(sphere) {
    if (!this.intersectsSphere(sphere)) return false;
    const n = this.ne;
    if (n === 0) return true;
    const a = this.ax, c = sphere.center, e = this.en;
    const x = c.x * a[0] + c.y * a[1] + c.z * a[2], y = c.x * a[3] + c.y * a[4] + c.z * a[5];
    const r = sphere.radius + this.margin;
    for (let k = 0; k < n; k += 3) if (e[k] * x + e[k + 1] * y - e[k + 2] > r) return false;
    if (!this.rf) return true;
    const z = this.az;
    return this.refine(x, y, c.x * z[0] + c.y * z[1] + c.z * z[2], sphere.radius);
  }
  /**
   * [perf] A caster only darkens receivers that are farther from the sun than its sun-facing side,
   * and receivers sit above the lowest surface of the world (river bed). So the part of the slice it
   * can reach is slice ∩ {world y >= yMin} ∩ {light z <= caster z + radius + slack}; the caster
   * counts if its light-space disk (radius + margin) overlaps that polytope's light-space footprint.
   * The polytope's vertices are the slice corners, slice edges cut by either plane, and the line where
   * both planes meet clipped to the slice; all kept only where they satisfy both constraints.
   * The reachable region only grows with the depth limit, so the test runs against the region of the
   * next of RF_LEVELS depth levels across the slice (built once per fit, on first use): the same or a
   * few more casters, a handful of edge tests per caster instead of a polytope and a hull each.
   */
  refine(cx, cy, cz, radius) {
    const t = cz + radius + this.zSlack, span = this.zHi - this.zLo, L = RF_LEVELS;
    let k = span > 1e-9 ? Math.ceil(((t - this.zLo) / span) * (L - 1)) : L - 1;
    if (k < 0) k = 0;
    else if (k > L - 1) k = L - 1;
    if (this.lvStamp[k] !== this.cullFrame) this.buildLevel(k, k === L - 1 ? this.zHi + 1e-4 : this.zLo + (span * k) / (L - 1) + 1e-4);
    const mode = this.lvMode[k];
    if (mode !== 0) return mode === 1;
    const e = this.lvE, b = k * RF_EDGES * 3, ne = this.lvNe[k], r = radius + this.margin;
    for (let j = 0; j < ne; j += 3) if (e[b + j] * cx + e[b + j + 1] * cy - e[b + j + 2] > r) return false;
    return true;
  }
  /** the reachable region for depth limit t (see refine) as hull edges of level k */
  buildLevel(k, t) {
    this.lvStamp[k] = this.cullFrame;
    const n = this.reachable(t);
    if (n < 0) return void (this.lvMode[k] = 1); // the whole slice is reachable: the hull test holds
    if (n === 0) return void (this.lvMode[k] = 2);
    const ne = hullEdges(_rp, n >> 1, this.lvE, k * RF_EDGES * 3);
    this.lvMode[k] = ne < 0 ? 1 : 0; // a degenerate hull keeps every caster
    this.lvNe[k] = Math.max(0, ne);
  }
  /** light-space vertices of the reachable polytope for depth limit t into _rp; -1 = the whole slice */
  reachable(t) {
    const C = this.cn, F = this.fp, a = this.ya, Y = this.yMin, P = _rp;
    const E = 1e-6;
    let n = 0, below = 0;
    for (let i = 0; i < 24; i += 3) {
      if (C[i + 2] > t) continue;
      below++;
      if (a[0] * C[i] + a[1] * C[i + 1] + a[2] * C[i + 2] < Y - E) continue;
      P[n++] = C[i];
      P[n++] = C[i + 1];
    }
    if (below === 8 && n === 16) return -1; // the whole slice is reachable: the hull test above holds
    for (let k = 0; k < 24; k += 2) {
      const u = EDGES[k] * 3, v = EDGES[k + 1] * 3;
      const ux = C[u], uy = C[u + 1], uz = C[u + 2], vx = C[v], vy = C[v + 1], vz = C[v + 2];
      // edge cut by the receiver floor (kept where it is on the reachable side of the depth plane)
      const su = a[0] * ux + a[1] * uy + a[2] * uz - Y, sv = a[0] * vx + a[1] * vy + a[2] * vz - Y;
      if ((su < 0) !== (sv < 0)) {
        const f = su / (su - sv), pz = uz + (vz - uz) * f;
        if (pz <= t + E) {
          P[n++] = ux + (vx - ux) * f;
          P[n++] = uy + (vy - uy) * f;
        }
      }
      // edge cut by the depth plane (kept where it is above the floor)
      const du = uz - t, dv = vz - t;
      if ((du < 0) !== (dv < 0)) {
        const f = du / (du - dv);
        const px = ux + (vx - ux) * f, py = uy + (vy - uy) * f;
        if (a[0] * px + a[1] * py + a[2] * t >= Y - E) {
          P[n++] = px;
          P[n++] = py;
        }
      }
    }
    // where the floor and the depth plane meet, clipped to the slice
    const dx = a[1], dy = -a[0], h = a[0] * a[0] + a[1] * a[1];
    if (h > 1e-9) {
      const l = (Y - a[2] * t) / h, ox = l * a[0], oy = l * a[1];
      let s0 = -Infinity, s1 = Infinity;
      for (let i = 0; i < 24 && s0 <= s1; i += 4) {
        const nd = F[i] * dx + F[i + 1] * dy, rest = F[i + 3] - (F[i] * ox + F[i + 1] * oy + F[i + 2] * t);
        if (Math.abs(nd) < 1e-12) {
          if (rest < -E) s1 = -Infinity;
        } else if (nd > 0) s1 = Math.min(s1, rest / nd);
        else s0 = Math.max(s0, rest / nd);
      }
      if (s0 <= s1 + E) {
        P[n++] = ox + dx * s0;
        P[n++] = oy + dy * s0;
        P[n++] = ox + dx * s1;
        P[n++] = oy + dy * s1;
      }
    }
    return n;
  }
}
const _rp = new Float64Array(2 * 64);
// slice edges over the corner order of fitSunCascades (_cc: near j = 2j, far j = 2j + 1)
const EDGES = [0, 2, 2, 4, 4, 6, 6, 0, 1, 3, 3, 5, 5, 7, 7, 1, 0, 1, 2, 3, 4, 5, 6, 7];
const FACES = [[0, 2, 4, 6], [1, 3, 5, 7], [0, 2, 3, 1], [2, 4, 5, 3], [4, 6, 7, 5], [6, 0, 1, 7]];
/**
 * Outward edge planes (nx, ny, offset) of the convex hull of n 2D points into out[o..]: the float
 * count, or -1 for a degenerate hull (fewer than 3 points, or a wrap that does not close). A disk
 * meets the hull (edges grown by its radius: conservative) unless some edge has n . c - offset > r.
 */
function hullEdges(P, n, out, o) {
  if (n < 3) return -1;
  let s = 0;
  for (let j = 1; j < n; j++) if (P[j * 2] < P[s * 2] || (P[j * 2] === P[s * 2] && P[j * 2 + 1] < P[s * 2 + 1])) s = j;
  let p = s, ne = 0;
  for (let guard = 0; guard <= n; guard++) {
    let q = p === 0 ? 1 : 0;
    const px = P[p * 2], py = P[p * 2 + 1];
    for (let j = 0; j < n; j++) {
      if (j === p) continue;
      const qx = P[q * 2] - px, qy = P[q * 2 + 1] - py, jx = P[j * 2] - px, jy = P[j * 2 + 1] - py;
      const cr = qx * jy - qy * jx;
      if (cr < 0 || (cr === 0 && jx * jx + jy * jy > qx * qx + qy * qy)) q = j;
    }
    const ex = P[q * 2] - px, ey = P[q * 2 + 1] - py, L = Math.hypot(ex, ey);
    if (L > 1e-6 && ne < RF_EDGES * 3) {
      const nx = ey / L, ny = -ex / L;
      out[o + ne] = nx;
      out[o + ne + 1] = ny;
      out[o + ne + 2] = nx * px + ny * py;
      ne += 3;
    }
    p = q;
    if (p === s) return ne;
  }
  return -1; // degenerate wrap: keep the caster
}
// convex hull (gift wrapping, counter-clockwise) of the 8 light-space slice corners -> edge planes
function setFootprint(fr, pts, lo) {
  fr.ne = 0;
  if (!(fr instanceof CascadeFrustum)) return;
  const m = lo.elements;
  fr.ax[0] = m[0]; fr.ax[1] = m[1]; fr.ax[2] = m[2];
  fr.ax[3] = m[4]; fr.ax[4] = m[5]; fr.ax[5] = m[6];
  let s = 0;
  for (let j = 1; j < 8; j++) if (pts[j].x < pts[s].x || (pts[j].x === pts[s].x && pts[j].y < pts[s].y)) s = j;
  let p = s, ne = 0;
  for (let guard = 0; guard < 9; guard++) {
    let q = p === 0 ? 1 : 0;
    const px = pts[p].x, py = pts[p].y;
    for (let j = 0; j < 8; j++) {
      if (j === p) continue;
      const qx = pts[q].x - px, qy = pts[q].y - py, jx = pts[j].x - px, jy = pts[j].y - py;
      const cr = qx * jy - qy * jx;
      if (cr < 0 || (cr === 0 && jx * jx + jy * jy > qx * qx + qy * qy)) q = j;
    }
    const dx = pts[q].x - px, dy = pts[q].y - py, L = Math.hypot(dx, dy);
    if (L > 1e-6) {
      const nx = dy / L, ny = -dx / L;
      fr.en[ne] = nx;
      fr.en[ne + 1] = ny;
      fr.en[ne + 2] = nx * px + ny * py;
      ne += 3;
    }
    p = q;
    if (p === s) {
      fr.ne = ne >= 9 ? ne : 0; // a closed hull with at least 3 edges, else no test
      return;
    }
  }
}
function fitSunCascades(sh, light, viewCamera, lambda) {
  if (viewCamera === undefined) return;
  const N = sh._cameras.length, fade = 0.1;
  const insetX = Math.min(0.25, (Math.ceil(sh.radius) + 1) / sh.mapSize.x), insetY = Math.min(0.25, (Math.ceil(sh.radius) + 1) / sh.mapSize.y);
  for (let i = 0; i < N; i++) sh._viewports[i].set(i + insetX, insetY, 1 - 2 * insetX, 1 - 2 * insetY);
  const resX = sh.mapSize.x * (1 - 2 * insetX), resY = sh.mapSize.y * (1 - 2 * insetY), res = Math.min(resX, resY);
  const cam = sh.camera, near = viewCamera.near, far = Math.max(near + 1e-6, Math.min(cam.far, viewCamera.far));
  const splits = sh._cascadeSplits;
  splits[0] = near;
  for (let i = 1; i < N; i++) {
    const a = i / N;
    splits[i] = (near + (far - near) * a) * (1 - lambda) + (near > 0 ? near * Math.pow(far / near, a) : near + (far - near) * a) * lambda;
  }
  splits[N] = far;
  _ld.setFromMatrixPosition(light.matrixWorld).negate().normalize();
  _up.set(0, 1, 0);
  if (Math.abs(_up.dot(_ld)) > 0.99) _up.set(0, 0, 1);
  _lo.lookAt(_ce.set(0, 0, 0), _ld, _up);
  _vl.copy(_lo).transpose().multiply(viewCamera.matrixWorld);
  const zNear = viewCamera.reversedDepth ? 1 : viewCamera.coordinateSystem === THREE.WebGPUCoordinateSystem ? 0 : -1;
  let maxZ = -Infinity;
  for (let i = 0; i < 4; i++) {
    const x = i === 0 || i === 1 ? 1 : -1, y = i === 0 || i === 3 ? 1 : -1;
    const nc = _nc[i].set(x, y, zNear).applyMatrix4(viewCamera.projectionMatrixInverse);
    const fc = _fc[i];
    if (viewCamera.isPerspectiveCamera) fc.copy(nc).multiplyScalar(far / near);
    else fc.set(nc.x, nc.y, -far);
    nc.applyMatrix4(_vl);
    fc.applyMatrix4(_vl);
    maxZ = Math.max(maxZ, nc.z, fc.z);
  }
  maxZ += far;
  const sNear = cam.near;
  for (let i = 0; i < N; i++) {
    const cNear = i === 0 ? splits[0] : sh._cascadeData[i - 1].z, cFar = splits[i + 1];
    const fadeStart = cFar - fade * (cFar - splits[i]);
    sh._cascadeData[i].set(i === 0 ? -1e10 : cNear, cFar, fadeStart, 0);
    const na = (cNear - near) / (far - near), fa = (cFar - near) / (far - near);
    _ce.set(0, 0, 0);
    for (let j = 0; j < 4; j++) {
      _cc[j * 2].lerpVectors(_nc[j], _fc[j], na);
      _cc[j * 2 + 1].lerpVectors(_nc[j], _fc[j], fa);
      _ce.add(_cc[j * 2]).add(_cc[j * 2 + 1]);
    }
    _ce.multiplyScalar(1 / 8);
    let r2 = 0, minZ = Infinity;
    for (let j = 0; j < 8; j++) {
      r2 = Math.max(r2, _cc[j].distanceToSquared(_ce));
      minZ = Math.min(minZ, _cc[j].z);
    }
    let radius = Math.sqrt(r2);
    setFootprint(sh._frustums[i], _cc, _lo);
    // PCF kernel (radius + 2 texels of the cascade) + normal bias + slack
    sh._frustums[i].margin = ((sh.radius + 2) * 2 * radius) / Math.max(1, res) + sh.normalBias + 0.25;
    if (res > 1) {
      radius /= 1 - 1 / res;
      const tx = (2 * radius) / resX, ty = (2 * radius) / resY;
      _ce.x = Math.round(_ce.x / tx) * tx;
      _ce.y = Math.round(_ce.y / ty) * ty;
    }
    _ce.z = maxZ + sNear;
    // [perf] light-space box of the footprint hull (+ margin), in this cascade camera's frame: the
    // per-instance culling camera for batched casters (see cullBatchedToFootprint)
    const fr = sh._frustums[i];
    if (fr instanceof CascadeFrustum) {
      let x0 = Infinity, x1 = -Infinity, y0 = Infinity, y1 = -Infinity;
      for (let j = 0; j < 8; j++) {
        x0 = Math.min(x0, _cc[j].x);
        x1 = Math.max(x1, _cc[j].x);
        y0 = Math.min(y0, _cc[j].y);
        y1 = Math.max(y1, _cc[j].y);
      }
      const m = fr.margin;
      fr.box[0] = Math.max(-radius, x0 - _ce.x - m);
      fr.box[1] = Math.min(radius, x1 - _ce.x + m);
      fr.box[2] = Math.max(-radius, y0 - _ce.y - m);
      fr.box[3] = Math.min(radius, y1 - _ce.y + m);
    }
    _ce.applyMatrix4(_lo);
    const cc = sh._cameras[i];
    cc.position.copy(_ce);
    cc.quaternion.setFromRotationMatrix(_lo);
    cc.left = -radius;
    cc.right = radius;
    cc.top = radius;
    cc.bottom = -radius;
    cc.near = sNear;
    cc.far = maxZ - minZ + 2 * sNear;
    cc.coordinateSystem = cam.coordinateSystem;
    cc._reversedDepth = cam.reversedDepth;
    cc.updateProjectionMatrix();
    cc.updateMatrixWorld();
    sh._updateMatrix(cc, sh._matrices[i], sh._frustums[i], sh._viewports[i]);
    if (fr instanceof CascadeFrustum) {
      const k = fr.cullCam;
      k.left = fr.box[0];
      k.right = fr.box[1];
      k.bottom = fr.box[2];
      k.top = fr.box[3];
      k.near = cc.near;
      k.far = cc.far;
      k.coordinateSystem = cc.coordinateSystem;
      k._reversedDepth = cc._reversedDepth;
      k.updateProjectionMatrix();
      k.matrixWorld.copy(cc.matrixWorld);
      k.matrixWorldInverse.copy(cc.matrixWorldInverse);
      fr.cullFrame = (fr.cullFrame || 0) + 1;
      // [perf] sun-side refinement data (CascadeFrustum.refine)
      const m = _lo.elements, C = fr.cn, F = fr.fp;
      for (let j = 0; j < 8; j++) {
        C[j * 3] = _cc[j].x;
        C[j * 3 + 1] = _cc[j].y;
        C[j * 3 + 2] = _cc[j].z;
      }
      let gx = 0, gy = 0, gz = 0;
      for (let j = 0; j < 24; j += 3) {
        gx += C[j] / 8;
        gy += C[j + 1] / 8;
        gz += C[j + 2] / 8;
      }
      let planes = 0;
      for (let f = 0; f < 6; f++) {
        // a face's plane from its corners (Newell normal), oriented away from the slice centre
        const q = FACES[f];
        let nx = 0, ny = 0, nz = 0, px = 0, py = 0, pz = 0;
        for (let j = 0; j < 4; j++) {
          const u = q[j] * 3, v = q[(j + 1) % 4] * 3;
          nx += (C[u + 1] - C[v + 1]) * (C[u + 2] + C[v + 2]);
          ny += (C[u + 2] - C[v + 2]) * (C[u] + C[v]);
          nz += (C[u] - C[v]) * (C[u + 1] + C[v + 1]);
          px += C[u] / 4;
          py += C[u + 1] / 4;
          pz += C[u + 2] / 4;
        }
        const L = Math.hypot(nx, ny, nz);
        if (L < 1e-9) continue;
        nx /= L;
        ny /= L;
        nz /= L;
        let d = nx * px + ny * py + nz * pz;
        if (nx * gx + ny * gy + nz * gz > d) {
          nx = -nx;
          ny = -ny;
          nz = -nz;
          d = -d;
        }
        // the corners of a slice face are coplanar up to rounding: the plane holds all four
        let off = d;
        for (let j = 0; j < 4; j++) off = Math.max(off, nx * C[q[j] * 3] + ny * C[q[j] * 3 + 1] + nz * C[q[j] * 3 + 2]);
        F[f * 4] = nx;
        F[f * 4 + 1] = ny;
        F[f * 4 + 2] = nz;
        F[f * 4 + 3] = off + 1e-4;
        planes++;
      }
      fr.ya[0] = m[1];
      fr.ya[1] = m[5];
      fr.ya[2] = m[9];
      fr.az[0] = m[8];
      fr.az[1] = m[9];
      fr.az[2] = m[10];
      fr.yMin = RECEIVER_Y_MIN;
      // the depth compare's own tolerance: normal bias and PCF (in the margin), depth bias, slack
      fr.zSlack = fr.margin + Math.abs(sh.bias) * (cc.far - cc.near) + 0.5;
      fr.rf = !DBG.has('norefine') && planes === 6 && fr.ne > 0;
      let zLo = Infinity, zHi = -Infinity;
      for (let j = 2; j < 24; j += 3) {
        zLo = Math.min(zLo, C[j]);
        zHi = Math.max(zHi, C[j]);
      }
      fr.zLo = zLo;
      fr.zHi = zHi;
    }
  }
}
// [perf] lowest surface that can receive sun shadow: the river bed (BED_Y -3.6) with room to spare
const RECEIVER_Y_MIN = -6;
// debug: ?nocasterpolicy renders every caster into every shadow pass (for before/after numbers)
const NO_CASTER_POLICY = typeof location !== 'undefined' && new URLSearchParams(location.search).has('nocasterpolicy');

export function createSky(ctx) {
  installShaderChunks();
  const { scene, renderer, camera } = ctx.engine;
  renderer.toneMapping = THREE.NoToneMapping; // post.js tone-maps (AgX + grade)
  renderer.toneMappingExposure = 1;
  const q = () => ctx.quality.settings;

  // ------------------------------------------------------------------ dome + LUT
  const noise = getNoiseTexture();
  const lut = createSkyLUT(renderer);
  const uniforms = createSkyUniforms(noise, lut.texture);
  // [atmosphere] fair-weather cloud layer: coverage + lightness separated offline from the CC0
  // Poly Haven sky kloofendal_48d_partly_cloudy_puresky (upper hemisphere, equirect, 0.86 MB).
  // Its own sun (u = 0.595) is turned to face away from the game's mid-afternoon sun, so sun-facing
  // views look at the evenly lit side of that sky (a fixed turn: the clouds never swing with time)
  {
    const ref = solarDir(16.8, -9, 12.75, new THREE.Vector3());
    uniforms.uCloudRot.value = 0.595 - (Math.atan2(ref.z, ref.x) / (2 * Math.PI) + 0.5);
    new THREE.TextureLoader().load(`${import.meta.env.BASE_URL}assets/tex/sky_clouds/kloofendal_48d_clouds.webp`, (t) => {
      t.colorSpace = THREE.NoColorSpace;
      t.wrapS = THREE.RepeatWrapping;
      t.wrapT = THREE.ClampToEdgeWrapping;
      t.anisotropy = 8;
      uniforms.tClouds.value = t;
      uniforms.uCloudTex.value = 1;
      envDirty = envForce = true;
    });
  }
  const dome = new THREE.Mesh(new THREE.SphereGeometry(3000, 48, 24), createSkyMaterial(uniforms));
  dome.name = 'sky-dome';
  dome.frustumCulled = false;
  dome.renderOrder = 1e6;
  dome.matrixAutoUpdate = false;
  scene.add(dome);

  // env capture scene (dome with lit ground hemisphere) -> PMREM
  const envScene = new THREE.Scene();
  const envDome = new THREE.Mesh(new THREE.SphereGeometry(100, 32, 16), createSkyMaterial(uniforms, true));
  envDome.frustumCulled = false;
  envScene.add(envDome);
  const cubeRT = new THREE.WebGLCubeRenderTarget(128, { type: THREE.HalfFloatType, generateMipmaps: false });
  const cubeCam = new THREE.CubeCamera(1, 1000, cubeRT);
  envScene.add(cubeCam);
  // the sky as the eye sees it (no sun disc) for the water's mirror reflections: the lighting
  // capture is graded for fill (clipped aureole, desaturated, dimmed clouds) and made the water
  // reflect a duller sky than the one above it (murky foreground, pale ghosts of the skyline)
  const reflScene = new THREE.Scene();
  const reflDome = new THREE.Mesh(new THREE.SphereGeometry(100, 32, 16), createSkyMaterial(uniforms, false, true));
  reflDome.frustumCulled = false;
  reflScene.add(reflDome);
  const reflRT = new THREE.WebGLCubeRenderTarget(128, { type: THREE.HalfFloatType, generateMipmaps: false });
  const pmrem = new THREE.PMREMGenerator(renderer);
  let pmremRT = null;

  // ------------------------------------------------------------------ lights
  const sun = new SunLight(0xffffff, 3);
  sun.name = 'sun';
  sun.castShadow = true;
  sun.shadow.bias = -0.00012;
  sun.shadow.normalBias = 0.07;
  sun.shadow.radius = 1.2;
  if (typeof sun.shadow._updateMatrix === 'function' && sun.shadow._cascadeSplits) {
    // (0.62: the split lands near 33 m, so hero facades across a street or forecourt keep the
    // near cascade's crisp shadows; at 0.68 (28 m) a portico 30 m off fell in the coarse cascade)
    sun.shadow.updateMatrices = (light, vc) => fitSunCascades(sun.shadow, light, vc, 0.62);
    if (!NO_CASTER_POLICY && !DBG.has('nofootprint') && Array.isArray(sun.shadow._frustums)) sun.shadow._frustums = sun.shadow._frustums.map(() => new CascadeFrustum());
  }
  // cascades render layer 0 (default) + layer 5 (shadow-only proxies, e.g. simplified tree crowns)
  sun.shadow.camera.layers.set(0);
  sun.shadow.camera.layers.enable(5);
  scene.add(sun);

  // coarse far-shadow carrier (zero intensity; blended in beyond the cascades by chunks.js)
  let farSun = null;
  let farHalf = 700;
  function setupFarShadow() {
    const s = q();
    const want = s.shadows && s.name !== 'low';
    if (want && !farSun) {
      farSun = new THREE.DirectionalLight(0x000000, 0);
      farSun.name = 'sun-far-shadow';
      farSun.castShadow = true;
      farSun.shadow.autoUpdate = false;
      farSun.shadow.bias = -0.0012;
      farSun.shadow.normalBias = 0.95;
      farSun.shadow.radius = 1.8;
      // the far map only draws big casters (buildings, landmarks, trees), see casterPolicy()
      if (!NO_CASTER_POLICY) farSun.shadow.camera.layers.set(FAR_CASTER_LAYER);
      scene.add(farSun, farSun.target);
    } else if (!want && farSun) {
      scene.remove(farSun, farSun.target);
      farSun.shadow.map?.dispose();
      farSun = null;
    }
    if (farSun) {
      const size = s.name === 'ultra' ? 4096 : 2048;
      if (farSun.shadow.mapSize.x !== size) {
        farSun.shadow.mapSize.set(size, size);
        farSun.shadow.map?.dispose();
        farSun.shadow.map = null;
      }
      const half = s.name === 'ultra' ? 900 : 700;
      farHalf = half;
      Object.assign(farSun.shadow.camera, { left: -half, right: half, top: half, bottom: -half, near: 1, far: 3600 });
      farSun.shadow.bias = -0.0012;
      farSun.shadow.camera.updateProjectionMatrix();
      farSun.shadow.needsUpdate = true;
    }
  }

  function applyQuality() {
    const s = q();
    renderer.shadowMap.enabled = s.shadows;
    const size = s.shadowMapSize >= 4096 ? 2048 : s.shadowMapSize >= 2048 ? 1536 : 1024;
    if (sun.shadow.mapSize.x !== size) {
      sun.shadow.mapSize.set(size, size);
      sun.shadow.map?.dispose();
      sun.shadow.map = null;
    }
    sun.shadow.camera.far = s.shadowDistance;
    sun.castShadow = s.shadows && !DBG.has('noshadow');
    setupFarShadow();
  }
  applyQuality();
  ctx.quality.onChange?.(() => applyQuality());

  scene.fog = new THREE.FogExp2(0xbfcfe0, 0.0003);

  // ------------------------------------------------------------------ state
  const api = {
    name: 'sky',
    hours: 16,
    timeScale: 1,
    frozen: false,
    sunDir: new THREE.Vector3(0, 1, 0),
    moonDir: new THREE.Vector3(0, -1, 0),
    sun,
    nightFactor: 0,
    exposure: 1,
    sunElevation: 0,
    dome,
    uniforms: { uSunDir: uniforms.uSunDir, uTime: uniforms.uTime, uNight: uniforms.uNight },
    skyUniforms: uniforms,
    weather: { cover: 0.34, cirrus: 0.4, overcast: 0, fogDensity: 1, fogFalloff: 1, dim: 0 },
    fogColor: scene.fog.color,
    sunColor: new THREE.Color(),
    ambientColor: new THREE.Color(),
    get environment() {
      return scene.environment;
    },
    /** unblurred sky cube (HalfFloat) for mirror-like reflections (water) */
    envCube: cubeRT.texture,
    /** the visible sky (no sun disc), unblurred, for the water's reflections */
    reflCube: reflRT.texture,
    setTime(h) {
      api.hours = ((h % 24) + 24) % 24;
      apply(true);
      ctx.events.emit('time:changed', api.hours);
    },
    /** Called by the weather system when cloud cover / haze changes. */
    setWeather(w) {
      let delta = 0;
      for (const k in w) if (typeof w[k] === 'number') delta = Math.max(delta, Math.abs((api.weather[k] ?? 0) - w[k]));
      Object.assign(api.weather, w);
      if (delta > 1e-5) apply(false);
    },
    update(dt) {
      if (!api.frozen && dt > 0) {
        api.hours = (api.hours + (dt * api.timeScale) / 60) % 24;
        apply(false);
      }
      uniforms.uTime.value = ctx.engine.time;
      // dome follows the camera
      dome.matrix.makeTranslation(camera.position.x, camera.position.y, camera.position.z);
      dome.matrixWorld.copy(dome.matrix);
      updateFarShadow();
      if (!NO_CASTER_POLICY) updateLowSun();
      stepEnv();
      // keep classifying new shadow casters
      if (!NO_CASTER_POLICY && (ctx.engine.time - casterScanT > 1.5 || casterScanT < 0)) casterPolicy();
    },
    /**
     * Shadow caster class for an object tree: 'all' (cascades + far map), 'cascades' (near
     * cascades only), 'near' (first cascade only, for crowds / small instanced props), 'lowsun'
     * (cascades, only while the sun is below ~14 degrees: thin ground-hugging casters), 'none'.
     */
    get instanceCull() {
      return instCullOn;
    },
    set instanceCull(v) {
      instCullOn = !!v;
    },
    setShadowCasting(root, mode) {
      root.traverse((o) => {
        if (o.isMesh || o.isInstancedMesh || o.isBatchedMesh) applyCaster(o, mode);
      });
    },
    dispose() {
      scene.remove(dome, sun);
      if (farSun) scene.remove(farSun, farSun.target);
      lut.dispose();
      cubeRT.dispose();
      reflRT.dispose();
      reflDome.geometry.dispose();
      reflDome.material.dispose();
      pmremRT?.dispose();
      pmrem.dispose();
      dome.geometry.dispose();
      dome.material.dispose();
      envDome.geometry.dispose();
      envDome.material.dispose();
    },
  };

  // ------------------------------------------------------------------ shadow casters
  // Per-pass accounting (ctx.engine.stats.shadowCalls / shadowTris) and a caster policy that
  // keeps shadow passes cheap: buildings, landmarks and trees cast everywhere (incl. the far
  // map); other large meshes only in the cascades; instanced crowds / small props and tiny
  // meshes only in the first cascade. Owners can override with ctx.sky.setShadowCasting().
  const shadowStats = { calls: 0, tris: 0, frame: -1 };
  {
    const sm = renderer.shadowMap;
    const orig = sm.render.bind(sm);
    // debug: ?shadowprofile lists the heaviest shadow casters in ctx.engine.stats.shadowProfile
    let mainFrame = -1;
    const profile = typeof location !== 'undefined' && new URLSearchParams(location.search).has('shadowprofile') ? {} : null;
    if (profile) {
      const rbd = renderer.renderBufferDirect.bind(renderer);
      const mainProfile = {};
      renderer.renderBufferDirect = (c, sc2, geo, mat, obj, grp) => {
        if (!shadowStats.inPass) {
          if (mainFrame !== ctx.engine.frame) {
            mainFrame = ctx.engine.frame;
            for (const k in mainProfile) delete mainProfile[k];
          }
          const t2 = renderer.info.render.triangles;
          rbd(c, sc2, geo, mat, obj, grp);
          let top2 = obj;
          while (top2.parent && top2.parent.type !== 'Scene') top2 = top2.parent;
          const k2 = `${top2.name || top2.type}/${obj.name || obj.type}`;
          mainProfile[k2] = (mainProfile[k2] || 0) + renderer.info.render.triangles - t2;
          ctx.engine.stats.mainProfile = Object.entries(mainProfile).sort((x, y) => y[1] - x[1]).slice(0, 60);
          return;
        }
        const t1 = renderer.info.render.triangles;
        rbd(c, sc2, geo, mat, obj, grp);
        let top = obj;
        while (top.parent && top.parent.type !== 'Scene') top = top.parent;
        // pass tag: cascade index, or the far-shadow carrier
        let pass = 'far';
        for (let i = 0; i < 4 && sun.shadow.getCamera?.(i); i++) if (sun.shadow.getCamera(i) === c) pass = `c${i}`;
        const key = `${top.name || top.type}/${obj.name || obj.type}${obj.isInstancedMesh ? `[${obj.count}]` : ''}:${obj.userData.wfbCaster || '-'}@${pass}`;
        profile[key] = (profile[key] || 0) + renderer.info.render.triangles - t1;
      };
    }
    sm.render = (lights, sc, cam) => {
      if (DBG.has('nochunk') !== chunkOff) setChunked(!chunkOff);
      const c0 = renderer.info.render.calls, t0 = renderer.info.render.triangles;
      shadowStats.inPass = true;
      if (profile && shadowStats.frame !== ctx.engine.frame) for (const k in profile) delete profile[k];
      orig(lights, sc, cam);
      shadowStats.inPass = false;
      if (profile) ctx.engine.stats.shadowProfile = Object.entries(profile).sort((x, y) => y[1] - x[1]).slice(0, 40);
      if (profile) ctx.engine.stats.shadowCascades = { data: sun.shadow._cascadeData.map((v) => v.toArray().map((x) => +x.toFixed(2))), half: [0, 1].map((i) => +sun.shadow.getCamera(i).right.toFixed(2)), map: sun.shadow.mapSize.toArray(), near: cam.near, far: cam.far, fov: cam.fov };
      if (shadowStats.frame !== ctx.engine.frame) {
        shadowStats.frame = ctx.engine.frame;
        shadowStats.calls = shadowStats.tris = 0;
      }
      shadowStats.calls += renderer.info.render.calls - c0;
      shadowStats.tris += renderer.info.render.triangles - t0;
      ctx.engine.stats.shadowCalls = shadowStats.calls;
      ctx.engine.stats.shadowTris = shadowStats.tris;
    };
  }
  let casterScanT = -1;
  // chunked landmark casters (original, batched twin) pairs; ?skydbg=nochunk at runtime (window.__skydbg)
  // gives the casting back to the originals
  const chunked = [];
  let chunkOff = false;
  function setChunked(off) {
    chunkOff = off;
    for (let i = 0; i < chunked.length; i += 2) {
      chunked[i].castShadow = off;
      chunked[i + 1].visible = !off;
    }
  }
  // 'near' casters skip every shadow pass but the first cascade: instanced meshes draw zero
  // instances, plain meshes an empty draw range (restored right after the pass)
  function nearCascadeOnly(renderer_, object, camera_, shadowCamera, geometry) {
    if (shadowCamera === sun.shadow.getCamera(0)) return;
    if (object.isInstancedMesh) {
      object.userData.wfbSavedCount = object.count;
      object.count = 0;
    } else {
      object.userData.wfbSavedCount = geometry.drawRange.count;
      object.userData.wfbSavedGeo = geometry;
      geometry.drawRange.count = 0;
    }
  }
  function restoreCount(renderer_, object) {
    if (object.userData.wfbSavedCount === undefined) return;
    if (object.isInstancedMesh) object.count = object.userData.wfbSavedCount;
    else object.userData.wfbSavedGeo.drawRange.count = object.userData.wfbSavedCount;
    object.userData.wfbSavedCount = undefined;
    object.userData.wfbSavedGeo = undefined;
  }
  // Building LOD1 blocks hide the cells drawn at LOD0 (a cell mask in their depth material).
  // LOD0 facades only cast into the first cascade, so beyond it the LOD1 blocks cast for every
  // cell: same massing, a fraction of the triangles. The mask is swapped for an empty one there.
  let emptyMask = null;
  function unmaskBeyondFirstCascade(renderer_, object, camera_, shadowCamera, geometry_, depthMaterial) {
    if (shadowCamera === sun.shadow.getCamera(0)) return;
    const u = renderer.properties.get(depthMaterial).uniforms?.uCellMask;
    if (!u?.value?.image) return;
    const img = u.value.image;
    if (!emptyMask || emptyMask.image.width !== img.width || emptyMask.image.height !== img.height) {
      emptyMask?.dispose();
      emptyMask = new THREE.DataTexture(new Uint8Array(img.width * img.height), img.width, img.height, THREE.RedFormat, THREE.UnsignedByteType);
      emptyMask.unpackAlignment = 1;
      emptyMask.needsUpdate = true;
    }
    object.userData.wfbMaskU = u;
    object.userData.wfbMask = u.value;
    u.value = emptyMask;
  }
  function restoreMask(renderer_, object) {
    const u = object.userData.wfbMaskU;
    if (!u) return;
    u.value = object.userData.wfbMask;
    object.userData.wfbMaskU = object.userData.wfbMask = undefined;
  }
  // [perf] instanced casters in the cascades ('near' / 'cascades', default depth material) draw only
  // the instances whose bounds reach each cascade's light-space footprint: the same exact test the
  // shadow pass applies per object. Per cascade, a shadow-only twin (layer 5, child of the caster,
  // same geometry and material, so the same depth program) receives the passing instance matrices;
  // the caster itself draws nothing in shadow passes. Vehicle LOD0 bodies drew every car within LOD0
  // range into the first cascade (~20k triangles each), most of them outside it. ?skydbg=noinstcull
  const _is = new THREE.Sphere();
  // instances of a few dozen triangles cost more to test than to draw (the bed mums: 8 triangles,
  // ~800 instances world-wide, tested per cascade every frame), so those draw whole
  const INST_CULL_MIN_TRIS = 32;
  function instanceCullable(o) {
    if (!o.isInstancedMesh || o.isBatchedMesh || o.customDepthMaterial || o.geometry.morphAttributes.position) return false;
    const g = o.geometry;
    return (g.index ? g.index.count : g.attributes.position?.count || 0) / 3 >= INST_CULL_MIN_TRIS;
  }
  let instCullOn = !DBG.has('noinstcull'); // runtime toggle: ctx.sky.instanceCull (A/B pixel checks)
  function hookInstanceCull(o) {
    if (o.userData.wfbInstCull) return;
    const nc = sun.shadow._cameras?.length || 2;
    const twins = [];
    for (let ci = 0; ci < nc; ci++) {
      const t = new THREE.InstancedMesh(o.geometry, o.material, o.instanceMatrix.count);
      t.name = `${o.name}:shadow-c${ci}`;
      t.layers.set(5); // shadow passes only
      t.castShadow = true;
      t.receiveShadow = false;
      t.frustumCulled = false;
      t.count = 0;
      t.userData.wfbCaster = 'twin';
      t.matrixAutoUpdate = false; // identity under the caster (no matrix compose per frame)
      t.matrixWorldNeedsUpdate = true; // world matrix taken from the caster at the next scene update
      t.userData.wfbFrame = -1;
      t.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
      t.onBeforeShadow = (r_, obj, c_, shCam) => {
        if (shCam === sun.shadow.getCamera(ci) && obj.userData.wfbFrame === ctx.engine.frame) return;
        obj.userData.wfbSavedCount = obj.count;
        obj.count = 0;
      };
      t.onAfterShadow = restoreCount;
      o.add(t);
      twins.push(t);
    }
    o.userData.wfbInstCull = twins;
    hookShadow(
      o,
      (r_, obj, c_, shCam, geometry) => {
        const mode = obj.userData.wfbCaster;
        if (mode !== 'near' && mode !== 'cascades') return;
        let ci = -1;
        for (let i = 0; i < nc; i++) if (shCam === sun.shadow.getCamera(i)) ci = i;
        const n = obj.count;
        // [perf] the caster is visited before its twins in every pass: only this cascade's twin, and
        // only with a non-empty selection, stays visible (a hidden twin costs no draw call setup)
        for (let j = 0; j < nc; j++) twins[j].visible = false;
        if (!instCullOn) {
          if (mode === 'near' && ci !== 0) nearCascadeOnly(r_, obj, c_, shCam, geometry);
          return;
        }
        if (ci >= 0 && !(mode === 'near' && ci > 0)) {
          const t = twins[ci];
          if (n > t.instanceMatrix.count || obj.geometry !== t.geometry || obj.material !== t.material) return; // changed under us: draw it whole
          const fr = sun.shadow._frustums?.[ci];
          if (geometry.boundingSphere === null) geometry.computeBoundingSphere();
          const src = obj.instanceMatrix.array, dst = t.instanceMatrix.array, bs = geometry.boundingSphere;
          // instance sphere in world space without composing the matrices: centre W (M c), radius
          // r |M| |W| (largest axis scales; the same as |W M| for the rigid, uniformly scaled
          // groups the props sit in, and never smaller)
          const we = obj.matrixWorld.elements, ws = obj.matrixWorld.getMaxScaleOnAxis(), bx = bs.center.x, by = bs.center.y, bz = bs.center.z, br = bs.radius * ws;
          const ic = _is.center;
          let k = 0, changed = false;
          for (let i = 0; i < n; i++) {
            const o = i * 16;
            const m0 = src[o], m1 = src[o + 1], m2 = src[o + 2], m4 = src[o + 4], m5 = src[o + 5], m6 = src[o + 6], m8 = src[o + 8], m9 = src[o + 9], m10 = src[o + 10];
            const lx = m0 * bx + m4 * by + m8 * bz + src[o + 12], ly = m1 * bx + m5 * by + m9 * bz + src[o + 13], lz = m2 * bx + m6 * by + m10 * bz + src[o + 14];
            ic.x = we[0] * lx + we[4] * ly + we[8] * lz + we[12];
            ic.y = we[1] * lx + we[5] * ly + we[9] * lz + we[13];
            ic.z = we[2] * lx + we[6] * ly + we[10] * lz + we[14];
            _is.radius = br * Math.sqrt(Math.max(m0 * m0 + m1 * m1 + m2 * m2, m4 * m4 + m5 * m5 + m6 * m6, m8 * m8 + m9 * m9 + m10 * m10));
            if (fr && !(fr.intersectsSphereFootprint ? fr.intersectsSphereFootprint(_is) : fr.intersectsSphere(_is))) continue;
            for (let j = 0, a = i * 16, b = k * 16; j < 16; j++) {
              const x = src[a + j];
              if (dst[b + j] !== x) {
                dst[b + j] = x;
                changed = true;
              }
            }
            k++;
          }
          t.count = k;
          t.userData.wfbFrame = ctx.engine.frame;
          // [perf] upload only a changed selection (static props, parked cars and a still sun keep
          // theirs): entries past a shrunken count are never read, a grown count re-uploads
          if (changed || k > (t.userData.wfbK ?? -1)) {
            t.instanceMatrix.clearUpdateRanges();
            t.instanceMatrix.addUpdateRange(0, k * 16);
            t.instanceMatrix.needsUpdate = true;
          }
          t.userData.wfbK = k;
          t.visible = k > 0;
        }
        obj.userData.wfbSavedCount = n; // the twins draw instead
        obj.count = 0;
      },
      restoreCount,
    );
  }
  // [perf] batched casters (trees) cull their instances per shadow pass against the cascade camera's
  // square box; inside the cascades they now cull against the box of the cascade's footprint hull
  // (+ the same margin as the per-object test), which is a fraction of that square.
  const _bm = new THREE.Matrix4(), _bsph = new THREE.Sphere();
  function cullBatchedToFootprint(o) {
    if (o.userData.wfbBatchCull || o.onBeforeShadow !== THREE.BatchedMesh.prototype.onBeforeShadow || typeof o._updateDrawParameters !== 'function') return;
    o.userData.wfbBatchCull = true;
    o.onBeforeShadow = function (renderer_, object_, camera_, shadowCamera, geometry, depthMaterial) {
      if (renderer_.isWebGPURenderer === true) return;
      let cam = shadowCamera, cf = null;
      const fr = sun.shadow._frustums;
      if (instCullOn && fr) for (let i = 0; i < fr.length; i++) if (shadowCamera === sun.shadow.getCamera(i) && fr[i] instanceof CascadeFrustum && fr[i].ne) (cam = fr[i].cullCam), (cf = fr[i]);
      // [perf] the box above is the footprint's bounding box: the instances it keeps are tested
      // against the footprint hull and its sun-side refinement as well (order kept); the grid pre-cull
      // (core/perf/batchcull.js) runs that test inside its own loop and per ground cell
      const fpTest = cf && cf.rf && !this.sortObjects;
      this.wfbSphereTest = fpTest ? cf : null;
      const done = this._updateDrawParameters(cam, geometry, depthMaterial) === true;
      this.wfbSphereTest = null;
      if (fpTest && !done) {
        const starts = this._multiDrawStarts, counts = this._multiDrawCounts, ind = this._indirectTexture.image.data, info = this._instanceInfo;
        let w = 0;
        for (let k = 0, n = this._multiDrawCount; k < n; k++) {
          const i = ind[k];
          this.getMatrixAt(i, _bm);
          this.getBoundingSphereAt(info[i].geometryIndex, _bsph).applyMatrix4(_bm).applyMatrix4(this.matrixWorld);
          if (!cf.intersectsSphereFootprint(_bsph)) continue;
          starts[w] = starts[k];
          counts[w] = counts[k];
          ind[w] = i;
          w++;
        }
        this._multiDrawCount = w;
      }
    };
  }
  function hookShadow(o, before, after) {
    const pb = o.onBeforeShadow, pa = o.onAfterShadow;
    // [perf] three's seven arguments passed on as they are (a rest array and a spread per caster per
    // shadow pass were garbage)
    o.onBeforeShadow = function (r_, obj, cam, shCam, geo, depthMat, group) {
      pb.call(this, r_, obj, cam, shCam, geo, depthMat, group);
      before(r_, obj, cam, shCam, geo, depthMat, group);
    };
    o.onAfterShadow = function (r_, obj, cam, shCam, geo, depthMat, group) {
      after(r_, obj, cam, shCam, geo, depthMat, group);
      pa.call(this, r_, obj, cam, shCam, geo, depthMat, group);
    };
  }
  // [perf] 'lowsun' casters (curbs): their shadow is a few centimetres wide under a high sun, where
  // contact AO already darkens the gutter (pixel diff <= 0.01% of pixels by > 8/255 above 14
  // degrees), so they only cast while the sun is low; ~200-270k shadow triangles per street view
  const lowSunCasters = [];
  let lowSunOn = true;
  function updateLowSun() {
    const el = api.sunElevation;
    const want = lowSunOn ? el > -3.5 && el < 15 : el > -2.5 && el < 13;
    if (want === lowSunOn) return;
    lowSunOn = want;
    for (let i = lowSunCasters.length - 1; i >= 0; i--) {
      const o = lowSunCasters[i];
      if (!o.parent) lowSunCasters.splice(i, 1);
      else o.castShadow = want;
    }
  }
  function applyCaster(o, mode) {
    if (mode === 'lowsun') {
      if (!o.userData.wfbLowSun) {
        o.userData.wfbLowSun = true;
        lowSunCasters.push(o);
      }
      o.castShadow = lowSunOn;
      mode = 'cascades';
    }
    o.userData.wfbCaster = mode;
    if (mode === 'none') {
      o.castShadow = false;
      return;
    }
    if (mode === 'all') o.layers.enable(FAR_CASTER_LAYER);
    else o.layers.disable(FAR_CASTER_LAYER);
    if (o.isBatchedMesh && o.perObjectFrustumCulled) cullBatchedToFootprint(o);
    if ((mode === 'near' || mode === 'cascades') && instanceCullable(o)) return hookInstanceCull(o);
    if (mode === 'near' && !o.isBatchedMesh && !o.userData.wfbNearHooked) {
      o.userData.wfbNearHooked = true;
      hookShadow(o, nearCascadeOnly, restoreCount);
    }
  }
  const _bs = new THREE.Sphere();
  function casterPolicy() {
    casterScanT = ctx.engine.time;
    for (const top of scene.children) {
      const isBuildings = top.name === 'buildings', isLandmarks = top.name === 'landmarks';
      top.traverse((o) => {
        if (!(o.isMesh || o.isInstancedMesh || o.isBatchedMesh) || !o.castShadow || o.userData.wfbCaster) return;
        // debug: ?skydbg=notreeshadow / nobldshadow isolate shadow casters
        if ((DBG.has('notreeshadow') && /^trees-/.test(o.name)) || (DBG.has('nobldshadow') && isBuildings)) return void (o.castShadow = false);
        if (o.userData.shadowClass) return applyCaster(o, o.userData.shadowClass);
        // buildings: detailed LOD0 facades cast into the first cascade only, coarse LOD1 blocks everywhere else
        if (isBuildings && o.customDepthMaterial) {
          hookShadow(o, unmaskBeyondFirstCascade, restoreMask);
          return applyCaster(o, 'all');
        }
        if (isBuildings) return applyCaster(o, 'near');
        if (isLandmarks) {
          // [perf] big merged landmark meshes cast from a cell-split batched twin, so each cascade's
          // footprint cull drops the cells it cannot see (same triangles and depth; ?skydbg=nochunk)
          if (!DBG.has('nochunk') && chunkable(o)) {
            const tw = chunkCaster(o, (1 << 5) | (1 << FAR_CASTER_LAYER));
            if (tw) {
              chunked.push(o, tw);
              o.userData.wfbCaster = 'chunked';
              return applyCaster(tw, 'all');
            }
          }
          return applyCaster(o, 'all');
        }
        // car bodies are instanced but big: they keep their shadow past the first cascade
        // (parked rows down the avenue must not float beyond ~30 m)
        if (top.name === 'vehicles' && o.isInstancedMesh) return applyCaster(o, DBG.has('carnear') ? 'near' : 'cascades'); // (?skydbg=carnear: perf A/B)
        if (o.isInstancedMesh) return applyCaster(o, 'near');
        if (o.isBatchedMesh) return applyCaster(o, 'cascades');
        if (!o.geometry.boundingSphere) o.geometry.computeBoundingSphere();
        _bs.copy(o.geometry.boundingSphere).applyMatrix4(o.matrixWorld);
        applyCaster(o, _bs.radius < 1.2 ? 'near' : 'cascades');
      });
    }
  }

  // ------------------------------------------------------------------ time of day
  const _v = new THREE.Vector3();
  const lastLut = { el: -99 };
  const lastEnv = { dir: new THREE.Vector3(), night: -1, cover: -1, overcast: -1 };
  let envDirty = true;
  let envForce = true, envStage = -1; // (staged environment refresh, see stepEnv)

  function apply(force) {
    const h = api.hours;
    solarDir(h, -9, 12.75, api.sunDir);
    // Hunter's moon: nearly full, rising in the east at dusk
    solarDir(h - 12.4, 9, 12.75, api.moonDir);
    const sd = api.sunDir;
    const el = Math.asin(sd.y);
    api.sunElevation = el / DEG;
    const elDeg = api.sunElevation;
    const W = api.weather;

    // pre-exposure for sun-driven light: bright day 1.0, boosted through golden hour & twilight
    let exposure;
    if (elDeg >= 18) exposure = 1;
    else if (elDeg >= 0) exposure = lerp(1.75, 1.0, Math.sqrt(elDeg / 18));
    else exposure = 1.75 * Math.exp(0.3 * Math.min(-elDeg, 9));
    exposure *= 1 + W.overcast * 1.1;
    api.exposure = exposure;
    const night = 1 - smooth(elDeg, -7, 3);
    api.nightFactor = night;
    uniforms.uNight.value = smooth(-elDeg, 4, 12);

    // LUT only depends on sun elevation
    if (force || Math.abs(el - lastLut.el) > 0.0012) {
      lut.update(el);
      lastLut.el = el;
    }
    uniforms.uSunDir.value.copy(sd);
    uniforms.uMoonDir.value.copy(api.moonDir);
    const skyScale = SUN_E * exposure * 1.05 * (1 - W.overcast * 0.3);
    uniforms.uSkyScale.value = skyScale;

    // sun colour from atmospheric transmittance
    const T = transmittanceJS(sd);
    const Tl = lum(T);
    const tint = Tl > 1e-5 ? [T[0] / Tl, T[1] / Tl, T[2] / Tl] : [1, 0.5, 0.2];
    // keep a little saturation headroom so low sun reads golden, not neon
    const sunCol = new THREE.Color(tint[0], tint[1], tint[2]);
    const horizonFade = smooth(elDeg, -1.2, 1.5);
    const sunI = SUN_E * 1.1 * Tl * exposure * horizonFade * Math.max(0.04, 1 - W.overcast * 1.05);
    api.sunColor.copy(sunCol).multiplyScalar(sunI);
    uniforms.uSunDisc.value.setRGB(T[0], T[1], T[2]).multiplyScalar(SUN_E * exposure * 55 * horizonFade); // (a bright, soft disc: not a clipped sprite that smears the bloom)

    // moon light
    const moonUp = smooth(api.moonDir.y, -0.02, 0.15);
    const moonI = 0.32 * smooth(-elDeg, 3, 10) * moonUp * (1 - W.overcast * 0.7);
    const useMoon = elDeg < -2.5;
    const keyDir = useMoon ? api.moonDir : sd;
    sun.position.copy(keyDir).multiplyScalar(100);
    if (useMoon) {
      sun.color.setRGB(0.62, 0.72, 1.0);
      sun.intensity = moonI;
    } else {
      sun.color.copy(sunCol);
      sun.intensity = sunI;
    }
    uniforms.uMoonColor.value.setRGB(0.9, 0.95, 1.05).multiplyScalar(0.55 + 0.45 * uniforms.uNight.value);
    uniforms.uStars.value = smooth(-elDeg, 6, 16) * (1 - W.overcast) * (1 - smooth(W.fogDensity, 2, 6)) * 0.9;

    // horizon / fog colours from the same scattering model
    const sAz = Math.atan2(sd.z, sd.x);
    const hel = 1.5 * DEG;
    const dirAt = (dphi, e) => _v.set(Math.cos(sAz + dphi) * Math.cos(e), Math.sin(e), Math.sin(sAz + dphi) * Math.cos(e));
    const away = scatterJS(dirAt(Math.PI, hel), sd);
    const side = scatterJS(dirAt(Math.PI / 2, hel), sd);
    const toward = scatterJS(dirAt(0, hel), sd);
    const zenith = scatterJS(_v.set(0, 1, 0), sd);
    const fogBase = new THREE.Color((away[0] + side[0]) / 2, (away[1] + side[1]) / 2, (away[2] + side[2]) / 2).multiplyScalar(skyScale);
    const fogSun = new THREE.Color(Math.max(0, toward[0] - away[0]), Math.max(0, toward[1] - away[1]), Math.max(0, toward[2] - away[2])).multiplyScalar(skyScale * 1.15);
    // night horizon (city glow) — never let the fog go black
    const nightHz = new THREE.Color(0.035, 0.032, 0.04).multiplyScalar(1 + W.overcast * 1.5);
    fogBase.lerp(nightHz, uniforms.uNight.value * 0.9).add(nightHz.clone().multiplyScalar(0.25 * night));
    // overcast / fog weather: grey-out
    const g = fogBase.r * 0.2126 + fogBase.g * 0.7152 + fogBase.b * 0.0722;
    fogBase.lerp(new THREE.Color(g * 0.95, g, g * 1.04), Math.min(1, W.overcast * 0.9 + (W.fogDensity > 3 ? 0.5 : 0)));
    // clear-air aerial perspective is a pale, cool blue, not a beige veil: the away/side horizon
    // chroma is pulled toward a hazy blue (the warm forward scatter stays in fogSun, sun side only)
    const coolK = 0.6 * smooth(elDeg, -3, 6) * (1 - Math.min(1, W.overcast * 1.2)) * (W.fogDensity > 3 ? 0.3 : 1);
    fogBase.lerp(new THREE.Color(g * 0.86, g * 0.99, g * 1.2), coolK);
    fogSun.multiplyScalar(1 - W.overcast * 0.8);
    scene.fog.color.copy(fogBase);
    uniforms.uHorizon.value.copy(fogBase);
    uniforms.uHorizonSun.value.copy(fogSun);
    renderer.setClearColor(fogBase);

    const fogScale = q().fogDensityScale;
    // light haze: the skyline at 0.5-1.5 km keeps its contrast and silhouette
    scene.fog.density = 0.00032 * fogScale * W.fogDensity * (1 + night * 0.4);
    FOG_UNIFORMS.wfbFogParams.x = (1 / 300) * W.fogFalloff;
    // sky fill in shadows: IBL is the only ambient term; generous enough that shade never crushes
    // (the exposure meter opens up shaded frames), low enough that sun shadows keep a clear ~3:1
    // (post.js trims it only while the camera looks into a low sun, so backlit skylines read as
    // silhouettes while lanes and courtyards in shade keep their fill)
    api.envIntensity = DBG.has('noenv') ? 0 : 2.3 - night * 0.75;
    scene.environmentIntensity = api.envIntensity;
    FOG_UNIFORMS.wfbFogParams.y = 0;
    FOG_UNIFORMS.wfbFogParams.z = 1;
    FOG_UNIFORMS.wfbFogParams.w = W.fogDensity > 3 ? 1 : 0.92;
    FOG_UNIFORMS.wfbFogSunDir.x = sd.x;
    FOG_UNIFORMS.wfbFogSunDir.y = sd.y;
    FOG_UNIFORMS.wfbFogSunDir.z = sd.z;
    FOG_UNIFORMS.wfbFogSunColor.x = fogSun.r;
    FOG_UNIFORMS.wfbFogSunColor.y = fogSun.g;
    FOG_UNIFORMS.wfbFogSunColor.z = fogSun.b;
    // blue-hour fill (artistic multiple scattering): peaks just after sunset
    const twi = smooth(elDeg, -15, -3) * (1 - smooth(elDeg, 1, 10)) * (1 - W.overcast * 0.6);
    uniforms.uTwiZenith.value.setRGB(0.012, 0.024, 0.07).multiplyScalar(twi);
    uniforms.uTwiHorizon.value.setRGB(0.04, 0.043, 0.056).multiplyScalar(twi); // cool blue hour, not lilac
    scene.fog.color.add(uniforms.uTwiHorizon.value);
    uniforms.uHorizon.value.copy(scene.fog.color);
    renderer.setClearColor(scene.fog.color);
    uniforms.uHazeHeight.value = 0.034 + 0.04 * W.fogDensity * 0.3 + W.overcast * 0.06;

    // clouds lit by sun/moon + sky ambient
    const zen = new THREE.Color(zenith[0], zenith[1], zenith[2]).multiplyScalar(skyScale);
    const amb = zen.clone().multiplyScalar(2.2).lerp(fogBase, 0.45);
    amb.add(new THREE.Color(0.02, 0.022, 0.03).multiplyScalar(night));
    api.ambientColor.copy(amb);
    uniforms.uCloudAmb.value.copy(amb).multiplyScalar(1 + W.overcast * 0.6);
    // a low sun lights the clouds gold, not white
    // sunlit cloud tops stay close to white (sunlight scattered many times inside the cloud loses
    // most of the low sun's gold); only right at sunset do they turn warm
    const lowC = 1 - smooth(elDeg, 1, 9);
    const sLum = api.sunColor.r * 0.2126 + api.sunColor.g * 0.7152 + api.sunColor.b * 0.0722;
    const cloudSun = api.sunColor.clone().lerp(new THREE.Color(sLum, sLum, sLum), 0.68 * (1 - lowC * 0.6)).multiplyScalar(0.5).multiply(new THREE.Color(1, 1 - 0.08 * lowC, 1 - 0.22 * lowC));
    if (useMoon) cloudSun.setRGB(0.5, 0.58, 0.8).multiplyScalar(moonI * 0.35);
    uniforms.uCloudSun.value.copy(cloudSun);
    // cirrus is still sunlit after ground sunset (high altitude)
    const Tc = transmittanceJS(_v.set(sd.x, Math.max(sd.y, 0) + 0.03, sd.z).normalize());
    // (no streak layer at all once the sun is low: it read as white smears against a dusk sky)
    const cirrusI = SUN_E * exposure * 0.28 * smooth(elDeg, 8, 20) * (1 - W.overcast);
    uniforms.uCirrusColor.value.setRGB(Tc[0], Tc[1] * 0.92, Tc[2] * 0.85).multiplyScalar(cirrusI / Math.max(lum(Tc), 0.05) * Math.min(1, lum(Tc) * 4 + 0.15));
    uniforms.uCloudCover.value = W.cover;
    uniforms.uCirrus.value = W.cirrus;
    uniforms.uOvercast.value = W.overcast;
    uniforms.uCloudDensity.value = 1 + W.overcast;
    // march steps through the cumulus slab (the sky's main per-pixel cost)
    uniforms.uCloudSteps.value = { low: 7, medium: 9 }[q().name] ?? 12;
    // soft 2D cumulus by default; ?skydbg=cu3d shows the marched heaps (still terraced, kept for work)
    uniforms.uCloudModel.value = DBG.has('cu3d') ? 0 : 1;

    // ground colour for IBL lower hemisphere
    const sunIrr = api.sunColor.clone().multiplyScalar(Math.max(sd.y, 0));
    if (useMoon) sunIrr.setRGB(0.62, 0.72, 1).multiplyScalar(moonI * Math.max(api.moonDir.y, 0));
    // city ground (asphalt, concrete, brick): fairly neutral, so the bounce never browns the shade
    uniforms.uGround.value.setRGB(0.3, 0.28, 0.25).multiply(sunIrr.clone().add(amb.clone().multiplyScalar(0.9))).multiplyScalar(1 / Math.PI);
    // facade bounce: walls take the low sun almost head-on (cos of elevation), about half are lit
    // (half desaturated: a golden sun still leaves the shade fill close to neutral)
    const sl = api.sunColor.r * 0.2126 + api.sunColor.g * 0.7152 + api.sunColor.b * 0.0722;
    const facadeIrr = api.sunColor.clone().lerp(new THREE.Color(sl, sl, sl), 0.5).multiplyScalar(Math.cos(el) * smooth(elDeg, -1, 4) * (1 - W.overcast * 0.85));
    uniforms.uBounce.value.setRGB(0.31, 0.3, 0.29).multiply(facadeIrr).multiplyScalar(0.3 / Math.PI); // (shaded streets read flat with less)

    // environment regeneration thresholds
    if (force || lastEnv.dir.angleTo(sd) > 0.8 * DEG || Math.abs(lastEnv.night - night) > 0.04 || Math.abs(lastEnv.cover - W.cover) > 0.03 || Math.abs(lastEnv.overcast - W.overcast) > 0.03) {
      envDirty = true;
      if (force) envForce = true;
    }
  }

  // [perf] a routine refresh (the sun creeping on, a weather change) re-renders the environment one
  // cube face per frame and prefilters it on the seventh (all at once it was a ~16 ms frame); a
  // forced refresh (time jump, quality change, first frame) stays immediate
  function markEnv() {
    envDirty = false;
    lastEnv.dir.copy(api.sunDir);
    lastEnv.night = api.nightFactor;
    lastEnv.cover = api.weather.cover;
    lastEnv.overcast = api.weather.overcast;
  }
  function stepEnv() {
    if (envDirty && envForce) {
      envForce = false;
      envStage = -1;
      return regenerateEnv();
    }
    if (envDirty && envStage < 0) {
      markEnv();
      envStage = 0;
    }
    if (envStage < 0) return;
    const prevAuto = renderer.shadowMap.autoUpdate;
    renderer.shadowMap.autoUpdate = false;
    if (envStage < 6) {
      if (cubeCam.parent === null) cubeCam.updateMatrixWorld();
      if (cubeCam.coordinateSystem !== renderer.coordinateSystem) {
        cubeCam.coordinateSystem = renderer.coordinateSystem;
        cubeCam.updateCoordinateSystem();
      }
      const rt = renderer.getRenderTarget(), face = renderer.getActiveCubeFace(), mip = renderer.getActiveMipmapLevel();
      const xr = renderer.xr.enabled;
      renderer.xr.enabled = false;
      renderer.setRenderTarget(cubeRT, envStage, 0);
      renderer.render(envScene, cubeCam.children[envStage]);
      renderer.setRenderTarget(reflRT, envStage, 0);
      renderer.render(reflScene, cubeCam.children[envStage]);
      renderer.setRenderTarget(rt, face, mip);
      renderer.xr.enabled = xr;
      envStage++;
    } else {
      pmremRT = pmrem.fromCubemap(cubeRT.texture, pmremRT);
      scene.environment = pmremRT.texture;
      envStage = -1;
    }
    renderer.shadowMap.autoUpdate = prevAuto;
  }
  function regenerateEnv() {
    markEnv();
    const prevAuto = renderer.shadowMap.autoUpdate;
    renderer.shadowMap.autoUpdate = false;
    cubeCam.update(renderer, envScene);
    {
      const rt = renderer.getRenderTarget(), face = renderer.getActiveCubeFace(), mip = renderer.getActiveMipmapLevel();
      const xr = renderer.xr.enabled;
      renderer.xr.enabled = false;
      for (let i = 0; i < 6; i++) {
        renderer.setRenderTarget(reflRT, i, 0);
        renderer.render(reflScene, cubeCam.children[i]);
      }
      renderer.setRenderTarget(rt, face, mip);
      renderer.xr.enabled = xr;
    }
    pmremRT = pmrem.fromCubemap(cubeRT.texture, pmremRT);
    renderer.shadowMap.autoUpdate = prevAuto;
    scene.environment = pmremRT.texture;
  }

  // ------------------------------------------------------------------ far shadow follow
  const farState = { pos: new THREE.Vector3(1e9, 0, 0), dir: new THREE.Vector3(), fwd: new THREE.Vector3(), t: -1e9, alt: -1 };
  const _fwd = new THREE.Vector3();
  function updateFarShadow() {
    if (!farSun) return;
    const keyDir = _v.copy(sun.position).normalize();
    camera.getWorldDirection(_fwd);
    _fwd.y = 0;
    if (_fwd.lengthSq() < 1e-4) _fwd.set(0, 0, -1);
    _fwd.normalize();
    const p = camera.position;
    // [perf] each refresh re-renders every far caster in the city (+1.5M triangles in one frame).
    // It used to fire every ~1.4 s from the sun's motion alone (0.35 deg) and every 45 m of travel,
    // a periodic GPU spike (stutter) on laptop GPUs. The map spans +-700 m around a point 385 m
    // ahead, so 100 m of travel or 1 deg of sun motion is still well inside its accuracy.
    const moved = Math.hypot(p.x - farState.pos.x, p.z - farState.pos.z) > 100;
    const turned = _fwd.dot(farState.fwd) < 0.95;
    const sunMoved = keyDir.angleTo(farState.dir) > 1.0 * DEG;
    // from the air the map grows (to 2.2x) and moves ahead with the view: at +-700 m around a point
    // 385 m ahead it covered only the near half of an aerial frame, and the city beyond it lay in
    // flat light with no shadows and no sense of the sun's direction
    const alt = Math.round(THREE.MathUtils.smoothstep(p.y, 60, 420) * 8) / 8;
    const climbed = alt !== farState.alt || farSun.shadow.camera.right !== farHalf * (1 + 1.2 * alt);
    if (!(moved || turned || sunMoved || climbed || ctx.engine.time - farState.t > 20)) return;
    if (!moved && !turned && !climbed && !ctx.engine.paused && ctx.engine.time - farState.t < 2 && ctx.engine.time >= farState.t) return;
    farState.pos.copy(p);
    farState.fwd.copy(_fwd);
    farState.dir.copy(keyDir);
    farState.t = ctx.engine.time;
    farState.alt = alt;
    const half = farHalf * (1 + 1.2 * alt);
    // (the light stands farther back and the depth range grows with the box; the depth bias is
    // scaled so it stays the same distance in metres)
    const back = 1600 + 1400 * alt;
    const sc = farSun.shadow.camera;
    if (sc.right !== half) {
      Object.assign(sc, { left: -half, right: half, top: half, bottom: -half, far: 3600 + 2800 * alt });
      sc.updateProjectionMatrix();
      farSun.shadow.bias = (-0.0012 * 3600) / sc.far;
    }
    const ahead = half * 0.55 + alt * 450;
    const cx = p.x + _fwd.x * ahead, cz = p.z + _fwd.z * ahead;
    // snap to texel grid
    const texel = (2 * half) / farSun.shadow.mapSize.x;
    const sx = Math.round(cx / texel) * texel, sz = Math.round(cz / texel) * texel;
    farSun.target.position.set(sx, 0, sz);
    farSun.position.set(sx, 0, sz).addScaledVector(keyDir, back);
    farSun.target.updateMatrixWorld();
    farSun.updateMatrixWorld();
    farSun.shadow.needsUpdate = true;
  }

  api.setTime(16);
  return api;
}
