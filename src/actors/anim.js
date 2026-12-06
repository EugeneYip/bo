import { B, NB, PARENT, ARM_ANGLE, rigOffsets, boneDirs } from './skeleton.js';

// Procedural animation for the shared human skeleton.
//
// A Pose is a set of LOCAL bone rotations (quaternions, relative to the identity bind orientation)
// plus a hips translation offset. Clips are code: they write poses as functions of time and
// parameters. Locomotion is a single continuous IK-driven gait covering idle -> walk -> jog ->
// sprint: foot trajectories are generated in root space so that the stance foot moves backward at
// exactly the ground speed (no foot sliding), pelvis bob/sway/rotation and arm swing are phase-locked,
// and two-bone IK solves thigh/shin with a heel-strike / toe-off foot roll.
// Upper-body overlays (phone, coffee, wave, talk, photo) and full-body clips (sit, drive, enter/exit
// vehicle, knockdown/get-up, air/land) blend on top with weights.

// ------------------------------------------------------------------ quaternion helpers (arrays)
export function qset(q, o, x, y, z, w) {
  q[o] = x;
  q[o + 1] = y;
  q[o + 2] = z;
  q[o + 3] = w;
}
function qmulInto(out, o, a, ao, b, bo) {
  const ax = a[ao], ay = a[ao + 1], az = a[ao + 2], aw = a[ao + 3];
  const bx = b[bo], by = b[bo + 1], bz = b[bo + 2], bw = b[bo + 3];
  out[o] = ax * bw + aw * bx + ay * bz - az * by;
  out[o + 1] = ay * bw + aw * by + az * bx - ax * bz;
  out[o + 2] = az * bw + aw * bz + ax * by - ay * bx;
  out[o + 3] = aw * bw - ax * bx - ay * by - az * bz;
}
const _qa = new Float32Array(4), _qb = new Float32Array(4), _qc = new Float32Array(4);
/** Euler -> quaternion. order 'YXZ' (spine/head/legs) = Ry*Rx*Rz, 'XZY' (arms) = Rx*Rz*Ry. */
export function qeuler(q, o, x, y, z, order = 'YXZ') {
  const cx = Math.cos(x / 2), sx = Math.sin(x / 2), cy = Math.cos(y / 2), sy = Math.sin(y / 2), cz = Math.cos(z / 2), sz = Math.sin(z / 2);
  qset(_qa, 0, sx, 0, 0, cx);
  qset(_qb, 0, 0, sy, 0, cy);
  qset(_qc, 0, 0, 0, sz, cz);
  if (order === 'YXZ') {
    qmulInto(q, o, _qb, 0, _qa, 0);
    _tmp4.set(q.subarray ? q.subarray(o, o + 4) : [q[o], q[o + 1], q[o + 2], q[o + 3]]);
    qmulInto(q, o, _tmp4, 0, _qc, 0);
  } else {
    qmulInto(q, o, _qa, 0, _qc, 0);
    _tmp4.set(q.subarray ? q.subarray(o, o + 4) : [q[o], q[o + 1], q[o + 2], q[o + 3]]);
    qmulInto(q, o, _tmp4, 0, _qb, 0);
  }
}
const _tmp4 = new Float32Array(4);
/** Post-multiply pose bone rotation by an euler rotation (local, YXZ). */
export function qpost(q, o, x, y, z) {
  const t = _qpostT;
  qeuler(t, 0, x, y, z, 'YXZ');
  _tmp4[0] = q[o];
  _tmp4[1] = q[o + 1];
  _tmp4[2] = q[o + 2];
  _tmp4[3] = q[o + 3];
  qmulInto(q, o, _tmp4, 0, t, 0);
}
const _qpostT = new Float32Array(4);
/** Post-multiply by axis-angle around a (unit) axis expressed in the bone's local frame. */
export function qtwist(q, o, ax, ay, az, ang) {
  const s = Math.sin(ang / 2);
  qset(_qpostT, 0, ax * s, ay * s, az * s, Math.cos(ang / 2));
  _tmp4[0] = q[o];
  _tmp4[1] = q[o + 1];
  _tmp4[2] = q[o + 2];
  _tmp4[3] = q[o + 3];
  qmulInto(q, o, _tmp4, 0, _qpostT, 0);
}
function qrot(q, o, v, out) {
  // rotate vector v by quaternion q[o..]
  const x = q[o], y = q[o + 1], z = q[o + 2], w = q[o + 3];
  const vx = v[0], vy = v[1], vz = v[2];
  const ix = w * vx + y * vz - z * vy, iy = w * vy + z * vx - x * vz, iz = w * vz + x * vy - y * vx, iw = -x * vx - y * vy - z * vz;
  out[0] = ix * w + iw * -x + iy * -z - iz * -y;
  out[1] = iy * w + iw * -y + iz * -x - ix * -z;
  out[2] = iz * w + iw * -z + ix * -y - iy * -x;
  return out;
}
function qconj(q, o, out, oo) {
  out[oo] = -q[o];
  out[oo + 1] = -q[o + 1];
  out[oo + 2] = -q[o + 2];
  out[oo + 3] = q[o + 3];
}
/** Rotation matrix columns (c0,c1,c2) -> quaternion. */
function qfromBasis(out, o, c0, c1, c2) {
  const m00 = c0[0], m10 = c0[1], m20 = c0[2], m01 = c1[0], m11 = c1[1], m21 = c1[2], m02 = c2[0], m12 = c2[1], m22 = c2[2];
  const tr = m00 + m11 + m22;
  let x, y, z, w;
  if (tr > 0) {
    const s = 0.5 / Math.sqrt(tr + 1);
    w = 0.25 / s;
    x = (m21 - m12) * s;
    y = (m02 - m20) * s;
    z = (m10 - m01) * s;
  } else if (m00 > m11 && m00 > m22) {
    const s = 2 * Math.sqrt(1 + m00 - m11 - m22);
    w = (m21 - m12) / s;
    x = 0.25 * s;
    y = (m01 + m10) / s;
    z = (m02 + m20) / s;
  } else if (m11 > m22) {
    const s = 2 * Math.sqrt(1 + m11 - m00 - m22);
    w = (m02 - m20) / s;
    x = (m01 + m10) / s;
    y = 0.25 * s;
    z = (m12 + m21) / s;
  } else {
    const s = 2 * Math.sqrt(1 + m22 - m00 - m11);
    w = (m10 - m01) / s;
    x = (m02 + m20) / s;
    y = (m12 + m21) / s;
    z = 0.25 * s;
  }
  qset(out, o, x, y, z, w);
}
const norm3 = (v) => {
  const l = Math.hypot(v[0], v[1], v[2]) || 1;
  v[0] /= l;
  v[1] /= l;
  v[2] /= l;
  return v;
};
const cross = (a, b, o) => {
  const x = a[1] * b[2] - a[2] * b[1], y = a[2] * b[0] - a[0] * b[2], z = a[0] * b[1] - a[1] * b[0];
  o[0] = x;
  o[1] = y;
  o[2] = z;
  return o;
};
const dot3 = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
export const clamp = (x, a, b) => (x < a ? a : x > b ? b : x);
export const smooth = (a, b, x) => {
  const t = clamp((x - a) / (b - a), 0, 1);
  return t * t * (3 - 2 * t);
};
const lerp = (a, b, t) => a + (b - a) * t;

// ------------------------------------------------------------------ Pose
export class Pose {
  constructor() {
    this.q = new Float32Array(NB * 4);
    this.hip = new Float32Array(3);
    this.reset();
  }
  reset() {
    for (let i = 0; i < NB; i++) qset(this.q, i * 4, 0, 0, 0, 1);
    this.hip.fill(0);
    return this;
  }
  copy(p) {
    this.q.set(p.q);
    this.hip.set(p.hip);
    return this;
  }
  e(bone, x, y, z, order) {
    qeuler(this.q, bone * 4, x, y, z, order);
    return this;
  }
}

/** out = blend(a, b, t) with per-bone mask (array of 0/1 or null = all). */
export function blendPose(out, a, b, t, mask = null) {
  if (t <= 0) {
    if (out !== a) out.copy(a);
    return out;
  }
  const qa = a.q, qb = b.q, qo = out.q;
  for (let i = 0; i < NB; i++) {
    const w = mask ? t * mask[i] : t;
    const o = i * 4;
    if (w <= 0) {
      if (out !== a) for (let k = 0; k < 4; k++) qo[o + k] = qa[o + k];
      continue;
    }
    let d = qa[o] * qb[o] + qa[o + 1] * qb[o + 1] + qa[o + 2] * qb[o + 2] + qa[o + 3] * qb[o + 3];
    const s = d < 0 ? -1 : 1;
    let x = qa[o] + (qb[o] * s - qa[o]) * w, y = qa[o + 1] + (qb[o + 1] * s - qa[o + 1]) * w, z = qa[o + 2] + (qb[o + 2] * s - qa[o + 2]) * w, ww = qa[o + 3] + (qb[o + 3] * s - qa[o + 3]) * w;
    const l = Math.hypot(x, y, z, ww) || 1;
    qo[o] = x / l;
    qo[o + 1] = y / l;
    qo[o + 2] = z / l;
    qo[o + 3] = ww / l;
  }
  const hw = mask ? t * mask[B.hips] : t;
  for (let k = 0; k < 3; k++) out.hip[k] = a.hip[k] + (b.hip[k] - a.hip[k]) * hw;
  return out;
}

export const UPPER_MASK = (() => {
  const m = new Float32Array(NB);
  for (const n of ['spine', 'chest', 'neck', 'head', 'clavicle_L', 'upperarm_L', 'forearm_L', 'hand_L', 'fingers_L', 'clavicle_R', 'upperarm_R', 'forearm_R', 'hand_R', 'fingers_R']) m[B[n]] = 1;
  m[B.spine] = 0.5;
  return m;
})();
export const ARMS_MASK = (() => {
  const m = new Float32Array(NB);
  for (const n of ['clavicle_L', 'upperarm_L', 'forearm_L', 'hand_L', 'fingers_L', 'clavicle_R', 'upperarm_R', 'forearm_R', 'hand_R', 'fingers_R']) m[B[n]] = 1;
  return m;
})();
export const RIGHT_ARM_MASK = (() => {
  const m = new Float32Array(NB);
  for (const n of ['clavicle_R', 'upperarm_R', 'forearm_R', 'hand_R', 'fingers_R']) m[B[n]] = 1;
  return m;
})();
export const LEFT_ARM_MASK = (() => {
  const m = new Float32Array(NB);
  for (const n of ['clavicle_L', 'upperarm_L', 'forearm_L', 'hand_L', 'fingers_L']) m[B[n]] = 1;
  return m;
})();

// ------------------------------------------------------------------ rig info for animation
export function animRig(rig) {
  const off = rigOffsets(rig);
  const dirs = boneDirs(rig);
  return {
    rig,
    off,
    dirs,
    thigh: rig.thighLen,
    shin: rig.shinLen,
    legLen: rig.thighLen + rig.shinLen,
    hipY: rig.pos[B.hips * 3 + 1],
    hipJ: rig.hipHeight,
    ankY: rig.ankleHeight,
    ankX: Math.abs(rig.pos[B.foot_L * 3]),
    footFwd: Math.abs(rig.pos[B.toe_L * 3 + 2] - rig.pos[B.foot_L * 3 + 2]),
    H: rig.H,
  };
}

// arm helpers ---------------------------------------------------------------
/** Set an arm with relaxed-frame angles: swing (+ forward), out (abduction from vertical, rad),
 * elbow flex (+ forward), twist of the forearm (supination +), wrist pitch. */
export function setArm(pose, side, swing, out, flex, twist = 0, wrist = 0, curl = 0.25, clav = 0, inward = 0) {
  const s = side < 0 ? '_L' : '_R';
  const adduct = side > 0 ? out - ARM_ANGLE : ARM_ANGLE - out;
  pose.e(B['upperarm' + s], swing, 0, adduct, 'XZY');
  // elbow / wrist / finger hinges are perpendicular to the A-pose arm (not world X), so flexing
  // brings the forearm forward in the arm's own plane instead of drifting outward
  const sa = Math.sin(ARM_ANGLE), ca = Math.cos(ARM_ANGLE);
  const hx = ca, hy = side * sa;
  if (inward) qtwist(pose.q, B['upperarm' + s] * 4, side * sa, -ca, 0, -side * inward); // internal rotation
  hinge(pose.q, B['forearm' + s] * 4, hx, hy, flex);
  if (twist) qtwist(pose.q, B['forearm' + s] * 4, side * sa, -ca, 0, twist * side); // around the bind direction
  // wrist flexion and finger curl bend toward the palm: the axis is perpendicular to the palm plane
  // (bind palm normal (-side*ca, -sa, 0), thumb forward), i.e. (0, 0, -side)
  hingeZ(pose.q, B['hand' + s] * 4, -side, wrist);
  hingeZ(pose.q, B['fingers' + s] * 4, -side, curl);
  pose.e(B['clavicle' + s], 0, 0, clav * side, 'YXZ');
}

function hinge(q, o, ax, ay, ang) {
  const sn = Math.sin(ang / 2);
  qset(q, o, ax * sn, ay * sn, 0, Math.cos(ang / 2));
}
function hingeZ(q, o, az, ang) {
  qset(q, o, 0, 0, az * Math.sin(ang / 2), Math.cos(ang / 2));
}

// ------------------------------------------------------------------ leg IK
const _hipsM = { q: new Float32Array(4), p: new Float32Array(3) };
const _v = [0, 0, 0], _t = [0, 0, 0], _pole = [0, 0, 0], _n = [0, 0, 0], _knee = [0, 0, 0], _d = [0, 0, 0], _c2 = [0, 0, 0];
const _qw = new Float32Array(4), _qinv = new Float32Array(4), _qthW = new Float32Array(4), _qshW = new Float32Array(4), _qbind = new Float32Array(4), _qtmp = new Float32Array(4);
const _bindBasisCache = new Map();
function bindBasisQuat(dir) {
  // quaternion of the bind basis (d0, x0, d0 x x0) — inverse used to map bind frame -> desired
  const key = dir.join(',');
  let q = _bindBasisCache.get(key);
  if (q) return q;
  const d0 = [dir[0], dir[1], dir[2]];
  const x0 = [1, 0, 0];
  const k = dot3(x0, d0);
  x0[0] -= k * d0[0];
  x0[1] -= k * d0[1];
  x0[2] -= k * d0[2];
  norm3(x0);
  const z0 = cross(d0, x0, [0, 0, 0]);
  q = new Float32Array(4);
  qfromBasis(q, 0, d0, x0, z0);
  _bindBasisCache.set(key, q);
  return q;
}
function worldFromDir(out, dir, side, bindDir) {
  // desired basis (dir, side, dir x side) times inverse of bind basis
  const a = [side[0], side[1], side[2]];
  const k = dot3(a, dir);
  a[0] -= k * dir[0];
  a[1] -= k * dir[1];
  a[2] -= k * dir[2];
  norm3(a);
  const z = cross(dir, a, [0, 0, 0]);
  qfromBasis(_qtmp, 0, dir, a, z);
  const qb = bindBasisQuat(bindDir);
  qconj(qb, 0, _qinv, 0);
  qmulInto(out, 0, _qtmp, 0, _qinv, 0);
}

/**
 * Solve one leg. ankle target in root space; foot pitch (+ toes up), foot yaw, toe bend.
 * Requires pose hips rotation/offset already set.
 */
export function legIK(pose, ar, side, ax, ay, az, pitch, yaw, toe, kneeOut = 0.05) {
  const s = side < 0 ? '_L' : '_R';
  const thigh = B['thigh' + s], shin = B['shin' + s], foot = B['foot' + s];
  // hips world (root space)
  const hq = pose.q.subarray(B.hips * 4, B.hips * 4 + 4);
  const hp = [ar.rig.pos[B.hips * 3] + pose.hip[0], ar.rig.pos[B.hips * 3 + 1] + pose.hip[1], ar.rig.pos[B.hips * 3 + 2] + pose.hip[2]];
  const toff = [ar.off[thigh * 3], ar.off[thigh * 3 + 1], ar.off[thigh * 3 + 2]];
  qrot(hq, 0, toff, _t);
  const tx = hp[0] + _t[0], ty = hp[1] + _t[1], tz = hp[2] + _t[2];
  _v[0] = ax - tx;
  _v[1] = ay - ty;
  _v[2] = az - tz;
  const a = ar.thigh, b = ar.shin;
  let c = Math.hypot(_v[0], _v[1], _v[2]);
  const cmax = (a + b) * 0.9995;
  if (c > cmax) {
    const k = cmax / c;
    _v[0] *= k;
    _v[1] *= k;
    _v[2] *= k;
    c = cmax;
  }
  c = Math.max(c, Math.abs(a - b) + 0.02);
  const vd = [_v[0] / c, _v[1] / c, _v[2] / c];
  // pole: forward, slightly outward, rotated by foot yaw
  _pole[0] = Math.sin(yaw) * -1 + side * kneeOut;
  _pole[1] = 0;
  _pole[2] = -Math.cos(yaw);
  const k = dot3(_pole, vd);
  _pole[0] -= k * vd[0];
  _pole[1] -= k * vd[1];
  _pole[2] -= k * vd[2];
  norm3(_pole);
  const cosA = clamp((a * a + c * c - b * b) / (2 * a * c), -1, 1);
  const sinA = Math.sqrt(1 - cosA * cosA);
  _knee[0] = tx + vd[0] * a * cosA + _pole[0] * a * sinA;
  _knee[1] = ty + vd[1] * a * cosA + _pole[1] * a * sinA;
  _knee[2] = tz + vd[2] * a * cosA + _pole[2] * a * sinA;
  cross(vd, _pole, _n); // hinge axis ~ +X
  norm3(_n);
  // thigh
  _d[0] = _knee[0] - tx;
  _d[1] = _knee[1] - ty;
  _d[2] = _knee[2] - tz;
  norm3(_d);
  const tdir = [ar.dirs[thigh * 3], ar.dirs[thigh * 3 + 1], ar.dirs[thigh * 3 + 2]];
  worldFromDir(_qthW, _d, _n, tdir);
  qconj(hq, 0, _qinv, 0);
  qmulInto(pose.q, thigh * 4, _qinv, 0, _qthW, 0);
  // shin
  const ex = tx + _v[0], ey = ty + _v[1], ez = tz + _v[2];
  _c2[0] = ex - _knee[0];
  _c2[1] = ey - _knee[1];
  _c2[2] = ez - _knee[2];
  norm3(_c2);
  const sdir = [ar.dirs[shin * 3], ar.dirs[shin * 3 + 1], ar.dirs[shin * 3 + 2]];
  worldFromDir(_qshW, _c2, _n, sdir);
  qconj(_qthW, 0, _qinv, 0);
  qmulInto(pose.q, shin * 4, _qinv, 0, _qshW, 0);
  // foot: world = Ry(yaw) * Rx(pitch)
  qeuler(_qw, 0, pitch, yaw, 0, 'YXZ');
  qconj(_qshW, 0, _qinv, 0);
  qmulInto(pose.q, foot * 4, _qinv, 0, _qw, 0);
  pose.e(B['toe' + s], toe, 0, 0);
}

/** Ankle position for a foot whose ground contact point is (fx, gy, fz) with roll pitch. */
function footAnkle(ar, fx, gy, fz, pitch, out) {
  const ha = ar.ankY * 0.92;
  let px = 0, pz = 0; // pivot relative to ankle-ground point
  if (pitch > 0) pz = 0.06 * (ar.H / 1.78); // heel
  else pz = -ar.footFwd; // ball
  // ankle relative to pivot, rotated about X by pitch
  const ry = ha, rz = -pz;
  const c = Math.cos(pitch), s = Math.sin(pitch);
  out[0] = fx + px;
  out[1] = gy + ry * c - rz * s;
  out[2] = fz + pz + ry * s + rz * c;
  return out;
}

// ------------------------------------------------------------------ gait
/** Gait parameters for a speed (m/s) and leg length. */
export function gaitParams(v, legLen, style) {
  const run = smooth(2.2, 3.2, v);
  const legK = Math.sqrt(0.825 / legLen);
  let f = lerp(0.78 + 0.17 * v, 1.22 + 0.075 * v, run) * legK * (style?.cadence || 1);
  const S = v / f; // cycle length
  const D = lerp(0.62, 0.38 - 0.012 * Math.max(0, v - 3), run);
  return { run, f, S, D };
}

const _ank = [0, 0, 0];
/**
 * Locomotion pose. st = { phase, speed, turn, lean, style, idleT }.
 * style: { swing, bounce, slouch, armOut, elbow, width, stoop }
 */
export function locomotion(pose, ar, st) {
  const v = st.speed;
  const style = st.style || {};
  const H = ar.H / 1.78;
  const { run, S, D } = gaitParams(v, ar.legLen, style);
  const move = smooth(0.04, 0.5, v) * (st.stepping ?? 1);
  const phi = st.phase;
  const sprint = smooth(4.5, 6.5, v);
  // ---- feet
  const width = lerp(ar.ankX * 1.02, lerp(0.07, 0.04, run) * H * (style.width || 1), move);
  const zs = [0, 0];
  const lifts = [0, 0];
  const pitches = [0, 0];
  const toes = [0, 0];
  for (let i = 0; i < 2; i++) {
    const t = (phi + i * 0.5) % 1;
    let z, lift = 0, pitch = 0, toe = 0;
    if (t < D) {
      const s = t / D;
      z = (s - 0.5) * D * S;
      // heel strike -> flat -> heel off (pivot on the ball)
      pitch = lerp(0.28, -0.04, run) * (1 - smooth(0, 0.18, s)) - lerp(0.42, 0.7, run) * smooth(0.62, 1, s);
      toe = -pitch * smooth(0.7, 1, s) * 0.8;
    } else {
      const s = (t - D) / (1 - D);
      const e = 0.5 - 0.5 * Math.cos(Math.PI * s);
      z = (0.5 - e) * D * S;
      lift = Math.pow(Math.sin(Math.PI * Math.min(1, s * 1.08)), 1.1) * lerp(0.075, 0.155 + 0.025 * sprint, run) * H * smooth(0.3, 1.3, v);
      pitch = lerp(-lerp(0.5, 0.9, run), lerp(0.22, 0.0, run), smooth(0.1, 0.85, s));
      toe = (1 - smooth(0, 0.35, s)) * 0.3;
    }
    // relaxed idle stance: one foot slightly ahead (alternates with the weight shift)
    const stag = (1 - move) * H * (i === 0 ? 0.045 : -0.025) * (style.stagger ?? 1);
    zs[i] = z * move - stag;
    lifts[i] = lift * move;
    pitches[i] = pitch * move;
    toes[i] = toe * move;
  }
  // ---- pelvis
  const c = Math.cos(4 * Math.PI * (phi - D / 2));
  const bob = lerp(0.02 * smooth(0.3, 1.3, v) * c, -0.034 * (1 - sprint * 0.2) * c, run) * (style.bounce || 1) * H * move;
  const drop = lerp(0.008, lerp(0.045, 0.07, sprint), run) * move * H + (style.crouch || 0);
  const sway = -lerp(0.016, 0.006, run) * Math.cos(2 * Math.PI * (phi - D / 2)) * move * H;
  const zl = zs[0], zr = zs[1];
  const sEff = Math.max(S * D, 0.05);
  const pelvisYaw = clamp(((zl - zr) / sEff) * lerp(0.13, 0.1, run), -0.25, 0.25) * move;
  const roll = lerp(0.04, 0.02, run) * Math.cos(2 * Math.PI * (phi - D / 2)) * move;
  const lean = (lerp(0.03, 0.14, run) + sprint * 0.12) * move + (st.lean || 0) + (style.stoop || 0);
  // idle weight shift
  const it = st.idleT || 0;
  const idle = 1 - move;
  const shift = (0.55 + Math.sin(it * 0.43) + 0.45 * Math.sin(it * 1.07 + 1.3)) * 0.019 * idle * H;
  const breathe = Math.sin(it * 1.6);
  // idle glances and a small head nod per step (secondary motion)
  const glance = (Math.sin(it * 0.23) * 0.22 + Math.sin(it * 0.67 + 2.1) * 0.08) * idle;
  const nod = 0.025 * c * move * (1 - run * 0.5);
  pose.hip[0] = sway + shift;
  pose.hip[1] = bob - drop - Math.abs(shift) * 0.35;
  pose.hip[2] = 0;
  pose.e(B.hips, -0.02 * run, pelvisYaw, roll + shift * 1.5);
  // spine counter-rotation, lean
  const twist = -pelvisYaw * 0.85;
  const armYaw = Math.cos(2 * Math.PI * phi) * lerp(0.04, 0.11, run) * move; // shoulders follow the forward arm
  pose.e(B.spine, -lean * 0.45 + breathe * 0.006 * idle, twist + armYaw * 0.4, -roll * 0.6 - (st.turnLean || 0) * 0.5 - shift * 1.3);
  pose.e(B.chest, -lean * 0.45 - breathe * 0.012 * idle - (style.slouch || 0), twist + shift * 0.6 + armYaw * 0.7, -roll * 0.3 - shift * 0.7);
  pose.e(B.neck, lean * 0.35 + (style.slouch || 0) * 0.6 + (style.stoop || 0) * 0.4, -twist * 0.6 + glance * 0.4, roll * 0.3);
  pose.e(B.head, lean * 0.3 + (style.slouch || 0) * 0.4 + (style.stoop || 0) * 0.5 + nod, -twist * 0.5 + glance * 0.6, roll * 0.3 - shift * 0.8);
  // ---- arms
  const amp = lerp(0.28, lerp(0.7, 1.05, sprint), run) * (style.swing || 1) * move;
  const cs = Math.cos(2 * Math.PI * phi);
  const armOut = lerp(0.1, 0.2, run) + (style.armOut || 0);
  for (const side of [-1, 1]) {
    const sw = (side > 0 ? cs : -cs) * amp + 0.04 * move;
    // the forearm lags the upper arm a little (follow-through) and never locks straight
    const lag = Math.cos(2 * Math.PI * (phi - 0.07)) * (side > 0 ? 1 : -1);
    const walkFlex = 0.34 + 0.3 * Math.max(0, lag) * Math.min(1, amp * 2.5);
    const flex = lerp(walkFlex, lerp(1.4, 1.55, sprint) + 0.25 * sw, run) * (style.elbow || 1) + idle * (-0.03 + 0.04 * Math.sin(it * 0.9 + side));
    const idleSw = idle * (-0.03 + Math.sin(it * 0.8 + side) * 0.02);
    const shrug = lerp(0.02, 0.06, run) * move + 0.015 * c * move;
    setArm(pose, side, sw + idleSw, armOut - idle * 0.01, flex, lerp(-0.32, 0.05, run), 0.14 + 0.06 * run, lerp(0.1, 0.6, run), shrug, 0.12 * idle);
  }
  // ---- legs (IK)
  for (let i = 0; i < 2; i++) {
    const side = i === 0 ? -1 : 1;
    const toeOut = side * -(0.07 + 0.06 * (1 - move)) * (1 - run * 0.5);
    footAnkle(ar, side * width, lifts[i], zs[i], pitches[i], _ank);
    legIK(pose, ar, side, _ank[0], _ank[1], _ank[2], pitches[i], toeOut + (i === 0 ? 1 : -1) * 0, toes[i], 0.06);
  }
  return { zs, lifts, run, D, S };
}

/** Stand pose (used for idle-in-place overlays and as base for gestures). */
export function standPose(pose, ar, t) {
  locomotion(pose, ar, { phase: 0, speed: 0, idleT: t, style: null, turnLean: 0 });
}

// ------------------------------------------------------------------ clips (upper body)
export function clipPhone(pose, t) {
  // left hand holds a phone in front of the chest; right hand taps; head looks down
  setArm(pose, -1, 0.42, 0.06, 1.72, 1.35, 0.15, 0.4, 0, 0.6);
  setArm(pose, 1, 0.3 + Math.sin(t * 7) * 0.02, 0.1, 1.62 + Math.sin(t * 9) * 0.04, 1.1, 0.1, 0.5, 0, 0.62);
  pose.e(B.neck, -0.28, 0.05, 0);
  pose.e(B.head, -0.32, 0.08, 0.04);
}
export function clipCall(pose, t) {
  setArm(pose, 1, 0.3, 0.32, 2.45, 1.0, 0.25, 0.6, 0, 0.35);
  setArm(pose, -1, 0.05 + Math.sin(t * 0.7) * 0.05, 0.14, 0.35 + Math.max(0, Math.sin(t * 1.3)) * 0.4, 0.4, 0, 0.3);
  pose.e(B.head, -0.05 + Math.sin(t * 1.1) * 0.05, Math.sin(t * 0.5) * 0.2, 0.12);
}
export function clipTalk(pose, t, seed = 0) {
  const a = Math.sin(t * 2.1 + seed), b = Math.sin(t * 1.3 + seed * 2), c = Math.sin(t * 3.7 + seed);
  setArm(pose, 1, 0.25 + 0.15 * a, 0.18 + 0.05 * b, 1.2 + 0.35 * c, 0.9 + 0.3 * b, 0.1, 0.3, 0, 0.25);
  setArm(pose, -1, 0.12 + 0.12 * b, 0.16, 0.6 + 0.4 * Math.max(0, a), 0.6, 0, 0.3);
  pose.e(B.head, -0.04 + 0.05 * Math.sin(t * 2.6 + seed), 0.1 * Math.sin(t * 0.6 + seed), 0.04 * b);
  pose.e(B.chest, -0.02, 0.05 * a, 0);
}
export function clipListen(pose, t, seed = 0) {
  const v = Math.floor(Math.abs(seed) * 7.3) % 3;
  if (v === 0) clipPockets(pose, t, 0);
  else if (v === 1) clipCrossed(pose, t);
  else {
    clipPockets(pose, t, 0, 1);
    setArm(pose, -1, 0.06, 0.1, 0.42, -0.3, 0.12, 0.15, 0, 0.1);
  }
  pose.e(B.head, -0.03 + 0.04 * Math.max(0, Math.sin(t * 1.9 + seed)), 0.05 * Math.sin(t * 0.4 + seed), 0.06);
}
/** Hands in the front trouser pockets (jacket = 1: in the coat's side pockets). only: 1 right, -1 left. */
export function clipPockets(pose, t, jacket = 0, only = 0) {
  const b = Math.sin(t * 0.7) * 0.025;
  for (const side of [-1, 1]) {
    if (only && side !== only) continue;
    if (jacket) setArm(pose, side, -0.3 + b * side, 0.4, 1.36, 0.22, 0.1, 0.55, 0.02, 0.7);
    else setArm(pose, side, -0.292 + b * side, 0.306, 1.204, -0.196, 0.25, 0.6, 0.03, 0.669);
  }
}
/** Arms folded across the chest. */
export function clipCrossed(pose, t) {
  const b = Math.sin(t * 0.9) * 0.02;
  setArm(pose, 1, 0.375 + b, -0.156, 1.652, -0.627, 0.1, 0.45, 0.04, 1.252);
  setArm(pose, -1, 0.303 + b, -0.059, 1.689, 0.225, 0.1, 0.45, 0.04, 1.385);
  pose.e(B.chest, 0.03, 0, 0);
}
/** Hands clasped behind the back (strollers, elders). */
export function clipBehind(pose, t) {
  setArm(pose, 1, -0.353, 0.15, 1.066, 1.596, 0.1, 0.5, 0.02, 1.5);
  setArm(pose, -1, -0.353, 0.15, 1.066, 1.596, 0.1, 0.5, 0.02, 1.5);
  pose.e(B.chest, 0.02, 0, 0);
  pose.e(B.head, 0.04, Math.sin(t * 0.3) * 0.2, 0);
}
/** Seated pigeon feeding: dip into the bag on the lap, toss crumbs forward every few seconds. */
export function clipFeed(pose, t) {
  const c = (t % 3.2) / 3.2;
  const toss = smooth(0.55, 0.7, c) * (1 - smooth(0.75, 0.95, c));
  setArm(pose, 1, lerp(0.55, 0.95, toss), lerp(0.12, 0.2, toss), lerp(1.2, 0.45, toss), lerp(0.9, 0.3, toss), lerp(0.4, -0.3, toss), lerp(0.7, 0.05, toss), 0, 0.3);
  setArm(pose, -1, 0.6, 0.12, 1.25, 1.0, 0.3, 0.6, 0, 0.35);
  pose.e(B.neck, -0.18, 0, 0);
  pose.e(B.head, -0.22 + 0.1 * toss, Math.sin(t * 0.4) * 0.25, 0);
}
export function clipWave(pose, t) {
  setArm(pose, 1, 0.35, 1.45, 1.55, 1.2, -0.1, 0.05);
  // wave: rock the forearm side to side
  qpost(pose.q, B.forearm_R * 4, 0, 0, Math.sin(t * 9) * 0.35);
  pose.e(B.head, 0.04, 0, -0.06);
}
export function clipCoffee(pose, t) {
  // hold a cup at chest height, sip every few seconds
  const sip = smooth(0, 0.35, (t % 6) - 4.6) * (1 - smooth(1.0, 1.4, (t % 6) - 4.6));
  setArm(pose, 1, lerp(0.15, 0.55, sip), lerp(0.1, 0.05, sip), lerp(1.45, 2.3, sip), 1.45, lerp(0.2, 0.4, sip), 0.9, 0, lerp(0.3, 0.55, sip));
  pose.e(B.head, lerp(0, 0.12, sip), 0, 0);
}
export function clipPhoto(pose, t) {
  setArm(pose, 1, 0.75, 0.42, 2.0, 1.2, 0.2, 0.6, 0, 0.55);
  setArm(pose, -1, 0.75, 0.42, 2.0, 1.2, 0.2, 0.6, 0, 0.55);
  pose.e(B.head, -0.08, 0, 0);
  pose.e(B.chest, 0.04, 0, 0);
}
export function clipCarry(pose, side, t) {
  // arm hanging with a load (bag / briefcase): straighter, slightly out
  setArm(pose, side, 0.02 + Math.sin(t) * 0.02, 0.2, 0.08, 0.2, 0, 0.9);
}

// ------------------------------------------------------------------ full-body clips
/** Sit on a seat whose surface is `seatH` above the root, root at the seat's front edge. */
export function clipSit(pose, ar, t, seatH = 0.45, variant = 0, reach = 0.36) {
  const H = ar.H / 1.78;
  pose.hip[0] = 0;
  pose.hip[1] = seatH + 0.085 * H - ar.hipY;
  pose.hip[2] = 0.13 * H;
  pose.e(B.hips, 0.12, 0, 0);
  pose.e(B.spine, 0.05, 0, 0);
  pose.e(B.chest, 0.06 + Math.sin(t * 1.5) * 0.008, 0, 0);
  pose.e(B.neck, -0.06, 0, 0);
  pose.e(B.head, -0.04, Math.sin(t * 0.3 + variant) * 0.25, 0);
  for (const side of [-1, 1]) {
    const fx = side * 0.13 * H, fz = -reach * H - (variant === 2 && side > 0 ? 0.12 : 0);
    footAnkle(ar, fx, 0, fz, 0, _ank);
    legIK(pose, ar, side, _ank[0], _ank[1], _ank[2], 0, side * -0.12, 0, 0.25);
  }
  if (variant === 1) {
    // phone in lap
    setArm(pose, -1, 0.65, 0.05, 1.5, 1.4, 0.1, 0.4);
    setArm(pose, 1, 0.55, 0.08, 1.45, 1.1, 0.1, 0.5);
    pose.e(B.neck, -0.35, 0, 0);
    pose.e(B.head, -0.35, 0, 0);
  } else {
    setArm(pose, -1, 0.55, 0.18, 0.75, 0.6, 0.1, 0.4);
    setArm(pose, 1, 0.55, 0.18, 0.75, 0.6, 0.1, 0.4);
  }
}

/** Driving pose: seat at seatH, hands on a wheel; steer -1..1. */
export function clipDrive(pose, ar, steer = 0, t = 0) {
  const H = ar.H / 1.78;
  pose.hip[0] = 0;
  pose.hip[1] = 0.42 * H - ar.hipY;
  pose.hip[2] = 0.1 * H;
  pose.e(B.hips, 0.3, 0, 0);
  pose.e(B.spine, 0.06, 0, 0);
  pose.e(B.chest, 0.04, 0, 0);
  pose.e(B.neck, -0.12, steer * 0.15, 0);
  pose.e(B.head, -0.08, steer * 0.2, 0);
  for (const side of [-1, 1]) {
    footAnkle(ar, side * 0.14 * H, 0.05, -0.62 * H, 0.35, _ank);
    legIK(pose, ar, side, _ank[0], _ank[1], _ank[2], 0.35, side * -0.05, 0, 0.12);
  }
  setArm(pose, -1, 0.95 + steer * 0.2, 0.3, 0.75 - steer * 0.2, 1.1, 0.15, 1.1, 0, 0.35);
  setArm(pose, 1, 0.95 - steer * 0.2, 0.3, 0.75 + steer * 0.2, 1.1, 0.15, 1.1, 0, 0.35);
}

/** Airborne: vy > 0 rising. */
export function clipAir(pose, ar, vy, t) {
  const up = clamp(vy / 4, -1, 1);
  const H = ar.H / 1.78;
  pose.hip[0] = 0;
  pose.hip[1] = -0.04 * H;
  pose.hip[2] = 0;
  pose.e(B.hips, 0, 0, 0);
  pose.e(B.spine, -0.08, 0, 0);
  pose.e(B.chest, -0.06, 0, 0);
  pose.e(B.neck, 0.08, 0, 0);
  pose.e(B.head, 0.06, 0, 0);
  footAnkle(ar, -0.09 * H, 0.22 * H + 0.08 * up, -0.08 * H, -0.3, _ank);
  legIK(pose, ar, -1, _ank[0], _ank[1], _ank[2], -0.4, 0.05, 0.2, 0.08);
  footAnkle(ar, 0.09 * H, 0.12 * H + 0.05 * up, 0.12 * H, -0.5, _ank);
  legIK(pose, ar, 1, _ank[0], _ank[1], _ank[2], -0.6, -0.05, 0.3, 0.08);
  setArm(pose, -1, 0.5 + up * 0.2, 0.45, 0.9, 0.4, 0, 0.3);
  setArm(pose, 1, -0.3 + up * 0.2, 0.5, 0.7, 0.4, 0, 0.3);
}

/** Knocked down: k 0 standing -> 1 lying on the back (dir +1) or front (dir -1). */
export function clipDown(pose, ar, k, dir, t) {
  const H = ar.H / 1.78;
  const lie = smooth(0, 1, k);
  pose.hip[0] = 0;
  pose.hip[1] = lerp(-0.05, 0.12 * H - ar.hipY, lie);
  pose.hip[2] = lerp(0, dir * 0.55 * H, lie);
  pose.e(B.hips, dir * lie * 1.45, 0, 0.1 * lie);
  pose.e(B.spine, dir * 0.08 * lie, 0, 0);
  pose.e(B.chest, dir * 0.05 * lie + Math.sin(t * 1.5) * 0.01, 0, 0);
  pose.e(B.neck, -dir * 0.2 * lie, 0.2 * lie, 0);
  pose.e(B.head, -dir * 0.15 * lie, 0.3 * lie, 0);
  pose.e(B.thigh_L, -dir * 0.1 * lie + 0.25 * lie, 0, -0.1 * lie);
  pose.e(B.shin_L, -0.5 * lie, 0, 0);
  pose.e(B.foot_L, 0.4 * lie, 0, 0);
  pose.e(B.thigh_R, -dir * 0.1 * lie, 0, 0.15 * lie);
  pose.e(B.shin_R, -0.15 * lie, 0, 0);
  pose.e(B.foot_R, 0.3 * lie, 0, 0);
  setArm(pose, -1, lerp(0.2, 1.2 * dir, lie), lerp(0.3, 0.9, lie), 0.5, 0.2, 0, 0.3);
  setArm(pose, 1, lerp(0.2, 0.8 * dir, lie), lerp(0.3, 1.3, lie), 0.3, 0.2, 0, 0.3);
}

/** Get-up from lying on the back (k 0 lying -> 1 standing). */
export function clipGetUp(pose, ar, k, dir) {
  // stage 1: sit up / roll to knees; stage 2: rise
  const H = ar.H / 1.78;
  if (k < 0.5) {
    const s = smooth(0, 0.5, k);
    clipDown(pose, ar, 1, dir, 0);
    pose.e(B.hips, dir * lerp(1.45, 0.2, s), 0, 0);
    pose.hip[1] = lerp(0.12 * H - ar.hipY, 0.38 * H - ar.hipY, s);
    pose.hip[2] = lerp(dir * 0.55 * H, 0.15 * H, s);
    footAnkle(ar, -0.14 * H, 0, -0.1 * H, -0.6 * s, _ank);
    legIK(pose, ar, -1, _ank[0], _ank[1], _ank[2], -0.6 * s, 0.1, 0.5, 0.3);
    footAnkle(ar, 0.14 * H, 0, -0.25 * H, 0, _ank);
    legIK(pose, ar, 1, _ank[0], _ank[1], _ank[2], 0, -0.1, 0, 0.3);
    setArm(pose, -1, -0.5, 0.35, 0.2, 0.2, 0.6, 0.3);
    setArm(pose, 1, 0.6, 0.3, 0.6, 0.2, 0, 0.3);
    pose.e(B.spine, -0.35 * s, 0, 0);
  } else {
    const s = smooth(0.5, 1, k);
    standPose(pose, ar, 0);
    pose.hip[1] = lerp(0.38 * H - ar.hipY, 0, s);
    pose.hip[2] = lerp(0.15 * H, 0, s);
    pose.e(B.spine, lerp(-0.5, 0, s), 0, 0);
    pose.e(B.chest, lerp(-0.2, 0, s), 0, 0);
    for (const side of [-1, 1]) {
      footAnkle(ar, side * 0.13 * H, 0, side < 0 ? lerp(-0.1, 0, s) * H : lerp(-0.25, 0, s) * H, 0, _ank);
      legIK(pose, ar, side, _ank[0], _ank[1], _ank[2], 0, side * -0.07, 0, 0.2);
    }
    setArm(pose, 1, lerp(0.6, 0.05, s), 0.25, lerp(0.6, 0.15, s), 0.3, 0, 0.3);
    setArm(pose, -1, lerp(0.3, 0.05, s), 0.25, lerp(0.4, 0.15, s), 0.3, 0, 0.3);
  }
}

/** Flinch / stumble away from a threat (k 0..1). */
export function clipFlinch(pose, k) {
  setArm(pose, 1, lerp(0, 1.1, k), lerp(0.15, 0.5, k), lerp(0.2, 2.0, k), 1.2, 0.3, 0.6, 0, 0.5 * k);
  setArm(pose, -1, lerp(0, 1.0, k), lerp(0.15, 0.5, k), lerp(0.2, 2.1, k), 1.2, 0.3, 0.6, 0, 0.5 * k);
  pose.e(B.chest, 0.12 * k, 0, 0);
  pose.e(B.neck, -0.15 * k, 0, 0);
  pose.e(B.head, -0.1 * k, 0, 0);
}

/** Vehicle entry: k 0 standing at the door -> 1 seated (root-motion handled by the caller). */
export function clipEnterVehicle(pose, ar, k, steer = 0) {
  const tmp = clipEnterVehicle._p || (clipEnterVehicle._p = new Pose());
  standPose(pose, ar, 0);
  clipDrive(tmp, ar, steer, 0);
  // reach for the handle early, duck in the middle
  const reach = smooth(0, 0.25, k) * (1 - smooth(0.35, 0.55, k));
  setArm(pose, -1, lerp(0.1, 0.9, reach), lerp(0.12, 0.45, reach), lerp(0.2, 0.8, reach), 0.6, 0, 0.6);
  blendPose(pose, pose, tmp, smooth(0.25, 0.95, k));
  const duck = Math.sin(Math.PI * clamp((k - 0.25) / 0.6, 0, 1));
  qpost(pose.q, B.spine * 4, -0.45 * duck, 0, 0);
  qpost(pose.q, B.neck * 4, -0.25 * duck, 0, 0);
}

/** Look-at overlay: yaw/pitch relative to the chest, distributed over neck + head. */
export function applyLook(pose, yaw, pitch, w) {
  if (w <= 0.001) return;
  const y = clamp(yaw, -1.2, 1.2) * w, p = clamp(pitch, -0.5, 0.45) * w;
  qpost(pose.q, B.neck * 4, -p * 0.35, y * 0.4, 0);
  qpost(pose.q, B.head * 4, -p * 0.65, y * 0.6, 0);
}

// ------------------------------------------------------------------ pose -> matrices
const _wq = new Float32Array(NB * 4);
const _wp = new Float32Array(NB * 3);
const _r = [0, 0, 0];
/**
 * Model-space skinning matrices (3x4 row-major, 12 floats per bone) from a pose.
 * scale: per-bone uniform deform scale (optional Float32Array NB) e.g. head scale.
 */
export function poseMatrices(pose, ar, out, o = 0, headScale = 1) {
  const off = ar.off;
  for (let i = 0; i < NB; i++) {
    const p = PARENT[i];
    const qi = i * 4;
    if (p < 0) {
      _wq[0] = pose.q[0];
      _wq[1] = pose.q[1];
      _wq[2] = pose.q[2];
      _wq[3] = pose.q[3];
      _wp[0] = off[0];
      _wp[1] = off[1];
      _wp[2] = off[2];
    } else {
      qmulInto(_wq, qi, _wq, p * 4, pose.q, qi);
      _r[0] = off[i * 3] + (i === B.hips ? pose.hip[0] : 0);
      _r[1] = off[i * 3 + 1] + (i === B.hips ? pose.hip[1] : 0);
      _r[2] = off[i * 3 + 2] + (i === B.hips ? pose.hip[2] : 0);
      qrot(_wq, p * 4, _r, _r);
      _wp[i * 3] = _wp[p * 3] + _r[0];
      _wp[i * 3 + 1] = _wp[p * 3 + 1] + _r[1];
      _wp[i * 3 + 2] = _wp[p * 3 + 2] + _r[2];
    }
    const x = _wq[qi], y = _wq[qi + 1], z = _wq[qi + 2], w = _wq[qi + 3];
    const s = i === B.head ? headScale : 1;
    const xx = x * x, yy = y * y, zz = z * z, xy = x * y, xz = x * z, yz = y * z, wx = w * x, wy = w * y, wz = w * z;
    const m = o + i * 12;
    out[m] = (1 - 2 * (yy + zz)) * s;
    out[m + 1] = 2 * (xy - wz) * s;
    out[m + 2] = 2 * (xz + wy) * s;
    out[m + 3] = _wp[i * 3];
    out[m + 4] = 2 * (xy + wz) * s;
    out[m + 5] = (1 - 2 * (xx + zz)) * s;
    out[m + 6] = 2 * (yz - wx) * s;
    out[m + 7] = _wp[i * 3 + 1];
    out[m + 8] = 2 * (xz - wy) * s;
    out[m + 9] = 2 * (yz + wx) * s;
    out[m + 10] = (1 - 2 * (xx + yy)) * s;
    out[m + 11] = _wp[i * 3 + 2];
  }
  return out;
}

/** World-space position of a bone after poseMatrices (reads the last computed state). */
export function lastBonePos(bone, out) {
  out[0] = _wp[bone * 3];
  out[1] = _wp[bone * 3 + 1];
  out[2] = _wp[bone * 3 + 2];
  return out;
}
