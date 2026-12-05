// Shared human skeleton layout. Every procedural human (player, pedestrians, drivers) uses this
// exact bone list so all animation clips work on everyone.
//
// Conventions (model space): +Y up, character faces -Z, character's RIGHT is +X, LEFT is -X.
// Bind pose = relaxed A-pose (arms 40 degrees from vertical). Every bone's bind ORIENTATION is the
// identity (world aligned), so local euler angles are intuitive:
//   rotation about +X swings a down-pointing limb FORWARD (toward -Z),
//   rotation about +Z rolls toward +Y on the +X side, rotation about +Y turns left.

export const BONES = [
  ['root', -1],
  ['hips', 0],
  ['spine', 1],
  ['chest', 2],
  ['neck', 3],
  ['head', 4],
  ['clavicle_L', 3],
  ['upperarm_L', 6],
  ['forearm_L', 7],
  ['hand_L', 8],
  ['fingers_L', 9],
  ['clavicle_R', 3],
  ['upperarm_R', 11],
  ['forearm_R', 12],
  ['hand_R', 13],
  ['fingers_R', 14],
  ['thigh_L', 1],
  ['shin_L', 16],
  ['foot_L', 17],
  ['toe_L', 18],
  ['thigh_R', 1],
  ['shin_R', 20],
  ['foot_R', 21],
  ['toe_R', 22],
];
export const NB = BONES.length;
export const B = Object.fromEntries(BONES.map(([n], i) => [n, i]));
export const PARENT = Int8Array.from(BONES.map(([, p]) => p));
export const ARM_ANGLE = (40 * Math.PI) / 180;

// Body-type reference proportions, metres at the reference height `H`.
const TYPES = {
  m: { H: 1.78, hipX: 0.089, kneeX: 0.094, ankleX: 0.104, shX: 0.178, hipY: 0.505, kneeY: 0.276, ankleY: 0.05, upper: 0.31, fore: 0.258, palm: 0.092, neckY: 0.83, headY: 0.9, chestY: 0.665, spineY: 0.585, hipsY: 0.53, shY: 0.8 },
  f: { H: 1.65, hipX: 0.088, kneeX: 0.088, ankleX: 0.098, shX: 0.158, hipY: 0.505, kneeY: 0.276, ankleY: 0.05, upper: 0.288, fore: 0.234, palm: 0.084, neckY: 0.83, headY: 0.9, chestY: 0.665, spineY: 0.585, hipsY: 0.53, shY: 0.8 },
  k: { H: 1.3, hipX: 0.072, kneeX: 0.074, ankleX: 0.08, shX: 0.13, hipY: 0.48, kneeY: 0.26, ankleY: 0.05, upper: 0.21, fore: 0.18, palm: 0.07, neckY: 0.81, headY: 0.875, chestY: 0.64, spineY: 0.565, hipsY: 0.505, shY: 0.775 },
};

/**
 * Bind skeleton for a body type. Returns positions (Float32Array NB*3, model space) plus useful
 * dimensions. `t` = 'm' | 'f' | 'k'.
 */
export function makeRig(t = 'm', H) {
  const T = TYPES[t];
  H = H || T.H;
  const s = H / T.H; // stretch of metre values
  const pos = new Float32Array(NB * 3);
  const set = (b, x, y, z) => {
    pos[b * 3] = x;
    pos[b * 3 + 1] = y;
    pos[b * 3 + 2] = z;
  };
  const sa = Math.sin(ARM_ANGLE), ca = Math.cos(ARM_ANGLE);
  set(B.root, 0, 0, 0);
  set(B.hips, 0, T.hipsY * H, 0.004 * s);
  set(B.spine, 0, T.spineY * H, 0.006 * s);
  set(B.chest, 0, T.chestY * H, 0.004 * s);
  set(B.neck, 0, T.neckY * H, 0.012 * s);
  set(B.head, 0, T.headY * H, 0.016 * s);
  const shY = T.shY * H;
  for (const side of [-1, 1]) {
    const L = side < 0 ? '_L' : '_R';
    const shx = side * T.shX * s;
    set(B['clavicle' + L], side * 0.02 * s, shY + 0.012 * s, -0.012 * s);
    set(B['upperarm' + L], shx, shY, 0.006 * s);
    const ex = shx + side * sa * T.upper * s, ey = shY - ca * T.upper * s;
    set(B['forearm' + L], ex, ey, 0.006 * s);
    const wx = ex + side * sa * T.fore * s, wy = ey - ca * T.fore * s;
    set(B['hand' + L], wx, wy, 0.006 * s);
    const k = T.palm * s;
    set(B['fingers' + L], wx + side * sa * k, wy - ca * k, 0.006 * s);
    set(B['thigh' + L], side * T.hipX * s, T.hipY * H, 0);
    set(B['shin' + L], side * T.kneeX * s, T.kneeY * H, -0.004 * s);
    set(B['foot' + L], side * T.ankleX * s, T.ankleY * H, 0.012 * s);
    set(B['toe' + L], side * (T.ankleX + 0.006) * s, 0.022 * s, -0.135 * s * (t === 'k' ? 0.75 : t === 'f' ? 0.9 : 1));
  }
  const v = (b) => [pos[b * 3], pos[b * 3 + 1], pos[b * 3 + 2]];
  const dist = (a, b) => Math.hypot(pos[a * 3] - pos[b * 3], pos[a * 3 + 1] - pos[b * 3 + 1], pos[a * 3 + 2] - pos[b * 3 + 2]);
  return {
    type: t,
    H,
    s,
    pos,
    v,
    thighLen: dist(B.thigh_L, B.shin_L),
    shinLen: dist(B.shin_L, B.foot_L),
    upperLen: dist(B.upperarm_L, B.forearm_L),
    foreLen: dist(B.forearm_L, B.hand_L),
    hipHeight: pos[B.thigh_L * 3 + 1],
    ankleHeight: pos[B.foot_L * 3 + 1],
  };
}

/** Bone offsets (child bind position minus parent bind position). */
export function rigOffsets(rig) {
  const off = new Float32Array(NB * 3);
  for (let i = 0; i < NB; i++) {
    const p = PARENT[i];
    for (let k = 0; k < 3; k++) off[i * 3 + k] = rig.pos[i * 3 + k] - (p >= 0 ? rig.pos[p * 3 + k] : 0);
  }
  return off;
}

/** Bind direction of a bone (toward its first child) — used for length/width deformation scales. */
export function boneDirs(rig) {
  const dirs = new Float32Array(NB * 3);
  const child = new Int8Array(NB).fill(-1);
  for (let i = NB - 1; i > 0; i--) child[PARENT[i]] = i;
  // prefer anatomical children
  child[B.chest] = B.neck;
  child[B.hips] = B.spine;
  for (let i = 0; i < NB; i++) {
    let c = child[i];
    let dx = 0, dy = 1, dz = 0;
    if (c >= 0) {
      dx = rig.pos[c * 3] - rig.pos[i * 3];
      dy = rig.pos[c * 3 + 1] - rig.pos[i * 3 + 1];
      dz = rig.pos[c * 3 + 2] - rig.pos[i * 3 + 2];
    } else if (i === B.head) {
      dy = 1;
    } else if (BONES[i][0].startsWith('fingers')) {
      const p = PARENT[i];
      dx = rig.pos[i * 3] - rig.pos[p * 3];
      dy = rig.pos[i * 3 + 1] - rig.pos[p * 3 + 1];
      dz = rig.pos[i * 3 + 2] - rig.pos[p * 3 + 2];
    } else if (BONES[i][0].startsWith('toe')) {
      dx = 0;
      dy = 0;
      dz = -1;
    }
    const l = Math.hypot(dx, dy, dz) || 1;
    dirs[i * 3] = dx / l;
    dirs[i * 3 + 1] = dy / l;
    dirs[i * 3 + 2] = dz / l;
  }
  return dirs;
}
