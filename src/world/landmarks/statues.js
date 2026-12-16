import * as THREE from 'three';

// Generic bronze statuary shared by the landmarks (no likenesses): a walking horse and rider with
// muscle masses and jointed legs, a standing figure in a long coat, and moulded granite pedestals
// with framed bronze tablets. Built from ellipsoids and joint-to-joint tubes so silhouettes read from
// across a plaza. Local frame: figure faces +z, stands on y = 0.

const V = (x, y, z) => new THREE.Vector3(x, y, z);
const sph = new THREE.SphereGeometry(1, 14, 10);
const sphLo = new THREE.SphereGeometry(1, 10, 8);

function kit(b, m) {
  const ell = (rx, ry, rz, o, lo) => b.add(lo ? sphLo : sph, m, { ...o, sx: rx, sy: ry, sz: rz });
  // limb segment between two joints with a ball at each end (tapering is done by the joint radii)
  const seg = (a, c, r0, r1 = r0) => {
    b.tube([a, c], (r0 + r1) / 2, m, { radial: 8, segments: 1 });
    ell(r1 * 1.05, r1 * 1.05, r1 * 1.05, { x: c.x, y: c.y, z: c.z }, true);
  };
  const chain = (pts, radii) => {
    ell(radii[0], radii[0], radii[0], { x: pts[0].x, y: pts[0].y, z: pts[0].z }, true);
    for (let i = 1; i < pts.length; i++) seg(pts[i - 1], pts[i], radii[i - 1], radii[i]);
  };
  return { ell, seg, chain };
}

/** Walking horse (near fore raised) and rider, about 2.9 m nose to tail and 2.75 m to the hat.
 * o.hat: 'tricorn' | 'slouch' | 'none'; o.arm: 'raised' | 'reins' | 'appeal'. */
export function equestrian(b, m, o = {}) {
  const { ell, chain } = kit(b, m);
  b.inTier(o.tier || 'mid', () => {
    // ---- horse body: barrel, chest, shoulders, withers, croup and quarters
    ell(0.4, 0.45, 0.86, { y: 1.27, z: -0.02 });
    ell(0.35, 0.42, 0.36, { y: 1.33, z: 0.7 });
    for (const s of [-1, 1]) {
      ell(0.12, 0.36, 0.27, { x: s * 0.27, y: 1.3, z: 0.58, rx: -0.35 }); // shoulder
      ell(0.2, 0.33, 0.36, { x: s * 0.17, y: 1.36, z: -0.7 }); // quarters
      ell(0.1, 0.3, 0.22, { x: s * 0.26, y: 1.08, z: -0.78, rx: 0.3 }); // thigh
    }
    ell(0.17, 0.16, 0.32, { y: 1.62, z: 0.45 }); // withers
    ell(0.33, 0.24, 0.42, { y: 1.54, z: -0.62 }); // croup
    // ---- neck (thick base, arched crest), head nose-down from the poll, ears, mane, tail
    ell(0.26, 0.38, 0.36, { y: 1.66, z: 0.92, rx: 0.75 });
    ell(0.16, 0.36, 0.2, { y: 2.0, z: 1.12, rx: 0.5 });
    ell(0.06, 0.34, 0.12, { y: 2.06, z: 1.02, rx: 0.5 }); // mane crest
    ell(0.12, 0.16, 0.18, { y: 2.22, z: 1.3, rx: 0.4 }); // jowl / poll
    ell(0.1, 0.12, 0.3, { y: 2.06, z: 1.5, rx: 0.95 }); // face
    ell(0.1, 0.1, 0.12, { y: 1.86, z: 1.64 }); // muzzle
    for (const s of [-1, 1]) b.add(new THREE.ConeGeometry(0.04, 0.16, 5), m, { x: s * 0.07, y: 2.42, z: 1.26, rx: -0.25 });
    b.tube([V(0, 1.6, -1.02), V(0, 1.42, -1.2), V(0, 1.0, -1.26), V(0, 0.7, -1.18)], 0.075, m, { radial: 7, segments: 8 });
    ell(0.1, 0.32, 0.1, { y: 0.92, z: -1.24 }); // tail switch
    // ---- legs: off fore and both hinds planted, near fore lifted and folded
    const leg = (x, pts) => chain(pts.map(([y, z]) => V(x, y, z)), [0.13, 0.1, 0.065, 0.07, 0.085]);
    leg(0.2, [[1.05, 0.66], [0.55, 0.68], [0.17, 0.66], [0.1, 0.68], [0.04, 0.71]]); // off fore
    leg(-0.2, [[1.05, 0.66], [0.66, 0.86], [0.66, 0.6], [0.58, 0.54], [0.52, 0.5]]); // near fore lifted
    for (const [x, dz] of [[0.2, 0], [-0.2, -0.12]]) {
      chain([V(x, 1.05, -0.64 + dz), V(x, 0.58, -0.86 + dz), V(x, 0.16, -0.8 + dz), V(x, 0.09, -0.76 + dz), V(x, 0.04, -0.73 + dz)], [0.15, 0.09, 0.065, 0.07, 0.085]);
    }
    // ---- rider: saddle cloth, seat, coat skirt over the barrel, legs in boots, torso, arms, head, hat
    b.box(0.86, 0.04, 0.78, m, { y: 1.71, z: -0.05 });
    ell(0.22, 0.14, 0.2, { y: 1.83, z: -0.06 });
    b.add(new THREE.ConeGeometry(0.42, 0.5, 12, 1, true), m, { y: 1.88, z: -0.08, sz: 1.15 });
    for (const s of [-1, 1]) chain([V(s * 0.15, 1.86, -0.04), V(s * 0.34, 1.58, 0.2), V(s * 0.31, 1.18, 0.1), V(s * 0.3, 1.12, 0.26)], [0.1, 0.085, 0.07, 0.06]);
    ell(0.22, 0.3, 0.16, { y: 2.2, z: -0.06, rx: -0.08 });
    ell(0.24, 0.1, 0.15, { y: 2.42, z: -0.06 }); // shoulders
    ell(0.07, 0.08, 0.07, { y: 2.56, z: -0.04 }); // neck
    ell(0.11, 0.13, 0.12, { y: 2.68, z: -0.02 });
    if (o.arm === 'appeal') {
      // both arms flung wide and up, palms open to the sky
      for (const s of [-1, 1]) {
        chain([V(s * 0.23, 2.42, -0.06), V(s * 0.5, 2.58, 0.02), V(s * 0.78, 2.8, 0.08)], [0.066, 0.056, 0.05]);
        ell(0.035, 0.09, 0.06, { x: s * 0.84, y: 2.86, z: 0.09, rz: s * 0.6 });
      }
    } else {
      chain([V(0.23, 2.42, -0.06), V(0.3, 2.14, 0.08), V(0.17, 2.02, 0.34)], [0.065, 0.055, 0.05]); // reins hand
      if (o.arm === 'reins') chain([V(-0.23, 2.42, -0.06), V(-0.3, 2.14, 0.08), V(-0.15, 2.02, 0.34)], [0.065, 0.055, 0.05]);
      else chain([V(-0.23, 2.42, -0.06), V(-0.42, 2.28, 0.14), V(-0.5, 2.5, 0.36)], [0.065, 0.055, 0.05]);
    }
    if (o.hat === 'none') {
      ell(0.1, 0.05, 0.11, { y: 2.76, z: -0.05 }); // hair
    } else if (o.hat === 'slouch') {
      b.cyl(0.25, 0.03, m, { y0: 2.76, z: -0.02, seg: 14 });
      b.cyl(0.12, 0.13, m, { y0: 2.78, z: -0.02, seg: 12, r2: 0.1 });
    } else {
      b.add(new THREE.CylinderGeometry(0.27, 0.22, 0.08, 3), m, { y: 2.8, z: -0.02, ry: Math.PI });
      ell(0.12, 0.08, 0.12, { y: 2.84, z: -0.02 });
    }
  });
}

/** Standing figure in a long frock coat, about 2.45 m (heroic scale); o.pose 'book' | 'speaker'.
 * One smooth turned body (coat skirt, waist, chest, shoulders) seen from outside, square shoulders,
 * sleeves bent at the elbow as smooth tubes, trousered legs and shoes under the hem, collar and
 * cravat, a head with hair and a nose. */
export function standingFigure(b, m, o = {}) {
  const { ell } = kit(b, m);
  const sleeve = (pts, r) => b.tube(pts, r, m, { radial: 10, segments: 10 });
  b.inTier(o.tier || 'mid', () => {
    // heroic scale (about 1.3 x life): legs tapering from thigh to ankle, then shoes
    for (const s of [-1, 1]) {
      b.lathe([[0.062, 0.1], [0.07, 0.26], [0.082, 0.48], [0.094, 0.72], [0.104, 0.9], [0.1, 1.0]], m, { x: s * 0.112, y: 0, seg: 12 });
      ell(0.075, 0.058, 0.155, { x: s * 0.116, y: 0.06, z: 0.07 }); // shoe
    }
    // the frock coat, bottom to top (outward faces): skirt, waist, chest, sloping shoulders, collar
    b.lathe([[0.27, 0.6], [0.282, 0.64], [0.27, 0.86], [0.252, 1.1], [0.232, 1.3], [0.226, 1.38], [0.24, 1.55], [0.258, 1.74], [0.255, 1.86], [0.228, 1.95], [0.165, 2.02], [0.09, 2.07]], m, { y: 0, seg: 28, sz: 0.72 });
    for (const s of [-1, 1]) ell(0.095, 0.07, 0.1, { x: s * 0.2, y: 1.9 }); // shoulders, under the coat's slope (no knobs)
    b.lathe([[0.1, 2.0], [0.105, 2.08], [0.082, 2.11]], m, { y: 0, seg: 16, sz: 0.9 }); // stand collar
    ell(0.07, 0.055, 0.04, { y: 1.97, z: 0.16 }); // cravat
    for (const s of [-1, 1]) b.box(0.045, 0.46, 0.022, m, { x: s * 0.07, y: 1.73, z: 0.178, rz: s * 0.16, rx: -0.1 }); // lapels
    b.cyl(0.066, 0.14, m, { y0: 2.06, seg: 12 }); // neck
    ell(0.1, 0.126, 0.114, { y: 2.235, z: 0.005 }); // head
    ell(0.106, 0.07, 0.118, { y: 2.3, z: -0.014 }); // hair
    for (const s of [-1, 1]) ell(0.018, 0.034, 0.02, { x: s * 0.1, y: 2.23, z: -0.004 }, true); // ears
    ell(0.02, 0.03, 0.028, { y: 2.222, z: 0.112 }, true); // nose
    // sleeves: shoulder, elbow, wrist, with the hands
    sleeve([V(0.215, 1.93, 0), V(0.275, 1.63, 0.03), V(0.262, 1.35, 0.08)], 0.058);
    ell(0.04, 0.07, 0.03, { x: 0.258, y: 1.28, z: 0.09 });
    if (o.pose === 'speaker') {
      sleeve([V(-0.215, 1.93, 0), V(-0.38, 1.8, 0.18), V(-0.45, 1.9, 0.44)], 0.058);
      ell(0.038, 0.03, 0.07, { x: -0.46, y: 1.92, z: 0.52 });
    } else {
      // the book held against the waist in the left hand
      sleeve([V(-0.215, 1.93, 0), V(-0.275, 1.65, 0.05), V(-0.17, 1.47, 0.21)], 0.058);
      ell(0.038, 0.034, 0.066, { x: -0.15, y: 1.46, z: 0.26 });
      b.box(0.2, 0.27, 0.045, m, { x: -0.1, y: 1.5, z: 0.25, rx: -0.25, ry: 0.35 }); // book
    }
  });
}

/** Moulded granite pedestal: plinth, base moulding, die with a framed bronze tablet on +z (and -z if
 * o.back), cap moulding. Returns the top height. w x d = die size, h = die height. */
export function pedestal(b, w, d, h, stone, bronze, o = {}) {
  let y = o.y0 ?? 0;
  b.box(w + 0.9, 0.32, d + 0.9, stone, { y0: y, tint: 0xd6d3cc });
  y += 0.32;
  b.box(w + 0.46, 0.22, d + 0.46, stone, { y0: y });
  b.box(w + 0.28, 0.12, d + 0.28, stone, { y0: y + 0.22 });
  y += 0.34;
  b.box(w, h, d, stone, { y0: y });
  for (const s of o.back ? [-1, 1] : [1]) {
    const tw = Math.min(w * 0.62, 1.5), th = Math.min(h * 0.45, 0.9), z = s * (d / 2 + 0.012);
    b.at({ z, ry: s > 0 ? 0 : Math.PI, y: y + h * 0.52 }, () => {
      b.box(tw + 0.1, th + 0.1, 0.035, bronze, {});
      b.box(tw - 0.06, th - 0.06, 0.02, bronze, { z: 0.02, tint: 0x8a8a8a });
      for (let k = 0; k < 4; k++) b.box(tw * (k === 0 ? 0.6 : 0.78), 0.035, 0.012, bronze, { y: th * 0.28 - k * th * 0.17, z: 0.034, tint: 0xcfcfcf });
    });
  }
  y += h;
  b.box(w + 0.16, 0.1, d + 0.16, stone, { y0: y });
  b.box(w + 0.36, 0.2, d + 0.36, stone, { y0: y + 0.1, tint: 0xe4e1da });
  y += 0.3;
  b.aoStrip(w, 0.5, { y: y - 0.3, z: d / 2 + 0.005, k: 0.5 });
  return y;
}
