import * as THREE from 'three';
import { Kit, S, CH, T, surf } from '../kit.js';

// Traffic signal hardware: mast-arm pole, mast arm (unit length along -z, scaled per instance),
// three-section signal head with visors and yellow-bordered backplate, pedestrian signal head.
// Heads face -z (towards the traffic they control) and hang below their origin.

export const POLE_H = 6.7;
export const ARM_Y = 5.75;

const paint = surf(S.ironBlack, { color: 0x30363a, rough: 0.38, metal: 0.1 });

export function buildSignalPole(lod = 0) {
  const k = new Kit();
  const seg = lod === 0 ? 18 : lod === 1 ? 10 : 6;
  if (lod === 2) {
    k.cyl(0.11, 0.18, POLE_H + 0.2, paint, 6, 0, -0.2);
    return k.build();
  }
  // decorative base shroud
  k.lathe([[0, -0.2], [0.34, -0.2], [0.34, 0.05], [0.3, 0.1], [0.3, 0.3], [0.26, 0.36], [0.22, 0.5, 1], [0.19, 0.7], [0.21, 0.74], [0.21, 0.8], [0.175, 0.84]], paint, seg);
  k.cyl(0.115, 0.175, POLE_H - 0.84, paint, seg, 0, 0.84);
  k.lathe([[0.115, POLE_H], [0.13, POLE_H + 0.02], [0.13, POLE_H + 0.06], [0.06, POLE_H + 0.12], [0, POLE_H + 0.14]], paint, seg);
  // arm clamp
  k.box(0.32, 0.5, 0.32, paint, 0, ARM_Y, 0);
  if (lod === 0) {
    k.box(0.12, 0.22, 0.04, paint, 0, 1.0, 0.17);
    // pedestrian push button box (faces +x)
    k.box(0.06, 0.16, 0.12, surf(S.yellow, { color: 0xd9b21c }), 0.17, 1.08, 0);
    k.cyl(0.025, 0.025, 0.02, S.steel, 10, 0.2, 1.1, 0, [0, 0, Math.PI / 2]);
    for (const a of [0.4, 1.97, 3.54, 5.11]) k.cyl(0.02, 0.026, 0.06, S.galv, 6, Math.sin(a) * 0.29, 0.05, Math.cos(a) * 0.29);
  }
  return k.build();
}

/** Mast arm, origin at the pole axis, extends to z = -1 (scale z by length). */
export function buildSignalArm(lod = 0) {
  const k = new Kit();
  const seg = lod === 0 ? 10 : 6;
  k.add(new THREE.CylinderGeometry(0.06, 0.1, 1, seg, 1, true).rotateX(-Math.PI / 2).translate(0, 0, -0.5), paint);
  k.add(new THREE.CylinderGeometry(0.065, 0.065, 0.02, seg).rotateX(Math.PI / 2).translate(0, 0, -1), paint);
  if (lod < 2) k.bar(new THREE.Vector3(0, 0.75, -0.02), new THREE.Vector3(0, 0.02, -0.42), 0.03, 0.03, paint);
  return k.build();
}

export function buildSignalHead(lod = 0) {
  const k = new Kit();
  const body = S.signalBody;
  const hw = 0.34, hh = 1.04, hd = 0.24, top = -0.28;
  const cy = top - hh / 2;
  // bracket from the arm
  k.cyl(0.03, 0.03, 0.28, S.darkSteel, 6, 0, top);
  k.box(0.14, 0.05, 0.14, S.darkSteel, 0, -0.02, 0);
  k.box(hw, hh, hd, body, 0, cy, 0);
  if (lod < 2) {
    // backplate with retroreflective yellow border
    const bw = 0.62, bh = 1.32;
    k.box(bw, bh, 0.02, body, 0, cy, hd / 2 + 0.012);
    const yel = surf(S.yellow, { color: 0xf2c51a, rough: 0.35, grime: 0.3 });
    const bt = 0.05;
    k.box(bw, bt, 0.008, yel, 0, cy + bh / 2 - bt / 2, hd / 2 - 0.0);
    k.box(bw, bt, 0.008, yel, 0, cy - bh / 2 + bt / 2, hd / 2 - 0.0);
    k.box(bt, bh, 0.008, yel, bw / 2 - bt / 2, cy, hd / 2 - 0.0);
    k.box(bt, bh, 0.008, yel, -bw / 2 + bt / 2, cy, hd / 2 - 0.0);
  }
  const lensCh = [CH.RED, CH.YELLOW, CH.GREEN];
  for (let i = 0; i < 3; i++) {
    const y = cy + hh / 3 - (i * hh) / 3;
    const lens = new THREE.SphereGeometry(0.135, lod === 0 ? 20 : 10, lod === 0 ? 6 : 3, 0, Math.PI * 2, 0, Math.PI / 2).scale(1, 0.22, 1).rotateX(-Math.PI / 2);
    k.add(lens, { color: 0x222222, rough: 0.08, metal: 0, ch: lensCh[i], grime: 0 }, T(0, y, -hd / 2 - 0.002));
    if (lod < 2) {
      // visor (open cylinder, top portion)
      const vl = lod === 0 ? 0.24 : 0.18;
      const v = new THREE.CylinderGeometry(0.155, 0.155, vl, lod === 0 ? 14 : 8, 1, true, Math.PI / 2 - 0.35, Math.PI + 0.7).rotateX(Math.PI / 2);
      k.add(v, body, T(0, y, -hd / 2 - vl / 2));
      if (lod === 0) k.add(new THREE.TorusGeometry(0.15, 0.012, 4, 16), body, T(0, y, -hd / 2 - 0.004));
    }
  }
  return k.build();
}

function handShape() {
  const sh = [];
  const palm = new THREE.Shape();
  palm.moveTo(-0.045, -0.07);
  palm.lineTo(0.045, -0.07);
  palm.lineTo(0.05, 0.02);
  palm.lineTo(-0.05, 0.02);
  palm.closePath();
  sh.push(palm);
  const fingers = [[-0.04, 0.06], [-0.014, 0.075], [0.013, 0.072], [0.038, 0.058]];
  for (const [x, h] of fingers) {
    const f = new THREE.Shape();
    f.moveTo(x - 0.0105, 0.0);
    f.lineTo(x + 0.0105, 0.0);
    f.lineTo(x + 0.0105, h);
    f.lineTo(x - 0.0105, h);
    f.closePath();
    sh.push(f);
  }
  const th = new THREE.Shape();
  th.moveTo(0.04, -0.04);
  th.lineTo(0.085, 0.0);
  th.lineTo(0.072, 0.014);
  th.lineTo(0.035, -0.012);
  th.closePath();
  sh.push(th);
  return sh;
}

function walkShape() {
  const sh = [];
  const head = new THREE.Shape();
  head.absarc(0.012, 0.072, 0.017, 0, Math.PI * 2, false);
  sh.push(head);
  const limb = (x0, y0, x1, y1, w) => {
    const dx = x1 - x0, dy = y1 - y0, L = Math.hypot(dx, dy);
    const nx = (-dy / L) * w, ny = (dx / L) * w;
    const s = new THREE.Shape();
    s.moveTo(x0 + nx, y0 + ny);
    s.lineTo(x1 + nx, y1 + ny);
    s.lineTo(x1 - nx, y1 - ny);
    s.lineTo(x0 - nx, y0 - ny);
    s.closePath();
    sh.push(s);
  };
  limb(0.006, 0.048, -0.004, -0.012, 0.014); // torso
  limb(-0.004, -0.012, 0.03, -0.075, 0.01); // front leg
  limb(-0.004, -0.012, -0.03, -0.072, 0.01); // back leg
  limb(0.004, 0.04, 0.035, 0.0, 0.008); // front arm
  limb(0.004, 0.04, -0.03, 0.005, 0.008); // back arm
  return sh;
}

/** Pedestrian signal: two stacked sections (hand over walking figure), origin at the back centre. */
export function buildPedHead(lod = 0) {
  const k = new Kit();
  const body = S.signalBody;
  const w = 0.34, h = 0.68, d = 0.2;
  k.box(w, h, d, body, 0, 0, -d / 2);
  k.box(0.08, 0.1, 0.08, S.darkSteel, 0, 0, 0.03);
  const face = { color: 0x0b0b0b, rough: 0.12, metal: 0, grime: 0 };
  for (const [y, shapes, ch] of [[h / 4, handShape(), CH.HAND], [-h / 4, walkShape(), CH.WALK]]) {
    k.box(w - 0.04, h / 2 - 0.04, 0.01, face, 0, y, -d - 0.004);
    if (lod < 2) {
      k.add(new THREE.ShapeGeometry(shapes, 4).rotateY(Math.PI).scale(1.25, 1.25, 1), { color: 0x333333, rough: 0.2, ch, grime: 0 }, T(0, y, -d - 0.011));
      if (lod === 0) {
        // hood
        k.box(w, 0.012, 0.12, body, 0, y + h / 4 - 0.006, -d - 0.06);
        k.box(0.012, h / 2, 0.12, body, w / 2 - 0.006, y, -d - 0.06);
        k.box(0.012, h / 2, 0.12, body, -w / 2 + 0.006, y, -d - 0.06);
      }
    } else {
      k.box(0.14, 0.14, 0.004, { color: 0x333333, ch, grime: 0 }, 0, y, -d - 0.01);
    }
  }
  return k.build();
}
