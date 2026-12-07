import * as THREE from 'three';
import { Kit, S, CH, T, surf, lathe } from '../kit.js';

// Boston street lamps.
//   acorn   — the classic cast-iron "Boston acorn" post with fluted shaft, ladder rest and a ribbed
//             prismatic glass acorn globe under a crown + finial (Back Bay, Downtown, the Common).
//   gaslamp — Beacon Hill gas lantern: short post, ladder bar, tapered four-pane lantern with a
//             visible flame (burns day and night) under a pyramid roof.
// LOD 0 = hero detail, 1 = mid, 2 = far silhouette.

export const ACORN_HEAD_Y = 3.95;
export const GAS_HEAD_Y = 2.75;

const iron = S.ironBlack;

/** Fluted cylinder (open), flutes recessed by `depth` fraction of radius. */
function fluted(rBot, rTop, y0, y1, flutes, seg, depth = 0.08) {
  const g = new THREE.CylinderGeometry(rTop, rBot, y1 - y0, seg, 1, true);
  g.translate(0, (y0 + y1) / 2, 0);
  const p = g.attributes.position;
  for (let i = 0; i < p.count; i++) {
    const x = p.getX(i), z = p.getZ(i);
    const phi = Math.atan2(x, z);
    const f = Math.pow(Math.max(0, Math.cos(phi * flutes)), 6); // narrow grooves, flat lands
    const k = 1 - depth * f;
    p.setXYZ(i, x * k, p.getY(i), z * k);
  }
  g.deleteAttribute('normal');
  g.computeVertexNormals();
  return g;
}

/** Ribbed lathe: radius modulated around the axis (prismatic glass). */
function ribbedLathe(profile, seg, ribs, amp) {
  const g = lathe(profile, seg);
  const p = g.attributes.position;
  for (let i = 0; i < p.count; i++) {
    const x = p.getX(i), z = p.getZ(i);
    const phi = Math.atan2(x, z);
    const k = 1 + amp * Math.abs(Math.cos(phi * ribs * 0.5));
    p.setXYZ(i, x * k, p.getY(i), z * k);
  }
  g.deleteAttribute('normal');
  g.computeVertexNormals();
  return g;
}

// granite footing pad the cast base is bolted to (shows a few centimetres above paving or turf)
const pad = surf(S.granite, { color: 0x8a8680, grime: 2.8 });

export function buildAcorn(lod = 0) {
  const k = new Kit();
  const seg = lod === 0 ? 20 : lod === 1 ? 10 : 6;
  k.boxB(0.56, 0.16, 0.56, pad, 0, -0.12, 0);
  if (lod === 0) k.boxB(0.54, 0.012, 0.54, surf(pad, { color: 0x938f88 }), 0, 0.036, 0);
  if (lod === 2) {
    k.cyl(0.12, 0.2, 0.9, iron, 6, 0, -0.15);
    k.cyl(0.08, 0.11, 2.75, iron, 6, 0, 0.7);
    k.cyl(0.14, 0.1, 0.25, iron, 6, 0, 3.4);
    k.add(lathe([[0.0, 3.62], [0.2, 3.7], [0.23, 3.95], [0.12, 4.25], [0.0, 4.34]], 6), S.lampGlass);
    k.cyl(0.0, 0.07, 0.2, iron, 6, 0, 4.3);
    return k.build();
  }
  // ornamental base: plinth, bell, collars
  k.lathe(
    [
      [0.0, -0.2], [0.25, -0.2], [0.25, 0.02], [0.27, 0.04], [0.27, 0.13], [0.235, 0.17], [0.235, 0.21], [0.215, 0.24],
      [0.19, 0.32, 1], [0.165, 0.45, 1], [0.145, 0.6, 1], [0.13, 0.74], [0.15, 0.77], [0.15, 0.83], [0.125, 0.86], [0.11, 0.9],
    ],
    iron,
    seg,
  );
  if (lod === 0) {
    // hand-hole access door in the bell: raised frame, door leaf, hinge knuckles and a tamper screw;
    // hex anchor nuts on washers round the flange; aluminium pole-number tag on the shaft
    k.box(0.15, 0.27, 0.022, iron, 0, 0.42, -0.163, [0.13, 0, 0]);
    k.box(0.118, 0.23, 0.026, surf(iron, { color: 0x323836 }), 0, 0.42, -0.17, [0.13, 0, 0]);
    for (const yy of [0.34, 0.5]) k.cyl(0.011, 0.011, 0.05, iron, 6, -0.064, yy, -0.172 + (yy - 0.42) * 0.13);
    k.cyl(0.012, 0.012, 0.012, S.steel, 6, 0.04, 0.42, -0.186, [Math.PI / 2 + 0.13, 0, 0]);
    for (const a of [0.8, 2.4, 3.9, 5.5]) {
      k.cyl(0.03, 0.03, 0.008, S.steel, 10, Math.sin(a) * 0.23, 0.13, Math.cos(a) * 0.23);
      k.cyl(0.02, 0.02, 0.028, S.darkSteel, 6, Math.sin(a) * 0.23, 0.138, Math.cos(a) * 0.23);
      k.cyl(0.008, 0.008, 0.02, S.steel, 6, Math.sin(a) * 0.23, 0.166, Math.cos(a) * 0.23);
    }
    k.box(0.05, 0.09, 0.006, { color: 0xc7cbcd, rough: 0.35, metal: 0.6, grime: 0.8 }, 0, 1.75, -0.098);
    k.box(0.036, 0.012, 0.004, { color: 0x1d1f20, rough: 0.6, grime: 0 }, 0, 1.77, -0.102);
    k.box(0.036, 0.012, 0.004, { color: 0x1d1f20, rough: 0.6, grime: 0 }, 0, 1.73, -0.102);
  }
  // fluted shaft
  if (lod === 0) {
    k.add(fluted(0.105, 0.078, 0.88, 3.28, 12, 72, 0.17), iron);
    // banded collars at the shaft foot and two-thirds up (Washington-style post)
    k.lathe([[0.1, 0.88], [0.122, 0.9], [0.122, 0.95], [0.108, 0.98], [0.1, 1.0]], iron, seg);
    k.lathe([[0.088, 2.3], [0.106, 2.32], [0.106, 2.38], [0.096, 2.4], [0.106, 2.42], [0.106, 2.46], [0.088, 2.48]], iron, seg);
  }
  else k.cyl(0.078, 0.105, 2.4, iron, seg, 0, 0.88);
  // collar + ladder rest crossbar
  k.lathe([[0.075, 3.26], [0.1, 3.28], [0.1, 3.34], [0.085, 3.37], [0.085, 3.42], [0.11, 3.45], [0.11, 3.5], [0.075, 3.53]], iron, seg);
  const armL = 0.36;
  if (lod === 0) {
    k.box(armL * 2, 0.035, 0.035, iron, 0, 3.31, 0);
    for (const sx of [-1, 1]) {
      k.sphere(0.03, iron, 8, 6, sx * armL, 3.31, 0);
      k.add(new THREE.ConeGeometry(0.02, 0.05, 6).translate(0, 0.025, 0), iron, T(sx * armL, 3.33, 0));
    }
  } else k.box(armL * 2, 0.04, 0.04, iron, 0, 3.31, 0);
  // fitter: flared neck that holds the globe
  k.lathe([[0.07, 3.53], [0.075, 3.58], [0.11, 3.62, 1], [0.15, 3.64], [0.165, 3.66], [0.165, 3.69], [0.13, 3.7]], iron, seg);
  // ribbed acorn globe (prismatic glass)
  const globe = [
    [0.13, 3.7], [0.18, 3.75, 1], [0.215, 3.84, 1], [0.228, 3.95, 1], [0.222, 4.06, 1], [0.198, 4.16, 1], [0.16, 4.24, 1], [0.11, 4.29, 1], [0.07, 4.31],
  ];
  if (lod === 0) k.add(ribbedLathe(globe, 32, 16, 0.035), S.lampGlass);
  else k.add(lathe(globe, seg), S.lampGlass);
  // crown + finial
  k.lathe(
    [[0.0, 4.28], [0.085, 4.28], [0.1, 4.3], [0.1, 4.33], [0.07, 4.36], [0.05, 4.4, 1], [0.03, 4.45], [0.045, 4.47], [0.045, 4.5], [0.02, 4.53], [0.012, 4.62], [0.0, 4.66]],
    iron,
    seg,
  );
  if (lod === 0) {
    // crown leaves: small upturned tabs around the cap
    for (let i = 0; i < 8; i++) {
      const a = (i / 8) * Math.PI * 2;
      k.box(0.04, 0.07, 0.012, iron, Math.sin(a) * 0.1, 4.34, Math.cos(a) * 0.1, [0.5, a, 0]);
    }
    k.sphere(0.022, iron, 8, 6, 0, 4.66);
  }
  return k.build();
}

export function buildGasLamp(lod = 0) {
  const k = new Kit();
  const seg = lod === 0 ? 16 : lod === 1 ? 8 : 6;
  if (lod === 2) {
    k.cyl(0.07, 0.15, 2.1, iron, 6, 0, -0.15);
    k.cyl(0.2, 0.13, 0.55, S.lampGlass, 4, 0, 2.2, 0, [0, Math.PI / 4, 0]);
    k.cyl(0.0, 0.24, 0.25, iron, 4, 0, 2.75, 0, [0, Math.PI / 4, 0]);
    return k.build();
  }
  k.lathe(
    [[0.0, -0.2], [0.17, -0.2], [0.17, 0.05], [0.15, 0.08], [0.15, 0.14], [0.12, 0.2, 1], [0.095, 0.45, 1], [0.08, 0.6], [0.095, 0.63], [0.095, 0.68], [0.072, 0.72]],
    iron,
    seg,
  );
  if (lod === 0) k.add(fluted(0.072, 0.058, 0.72, 1.92, 8, 32, 0.1), iron);
  else k.cyl(0.058, 0.072, 1.2, iron, seg, 0, 0.72);
  k.lathe([[0.058, 1.9], [0.08, 1.93], [0.08, 1.98], [0.06, 2.02], [0.06, 2.06], [0.1, 2.1], [0.1, 2.14]], iron, seg);
  // ladder bar
  k.box(0.6, 0.03, 0.03, iron, 0, 1.96, 0);
  if (lod === 0) for (const sx of [-1, 1]) k.sphere(0.026, iron, 8, 6, sx * 0.3, 1.96, 0);
  // lantern: base pan
  k.add(new THREE.CylinderGeometry(0.17, 0.11, 0.1, 4).rotateY(Math.PI / 4).translate(0, 2.19, 0), iron);
  // tapered glass panes + corner frames
  const yb = 2.24, yt = 2.82, rb = 0.15, rt = 0.215;
  k.add(new THREE.CylinderGeometry(rt * 0.97, rb * 0.97, yt - yb, 4, 1, true).rotateY(Math.PI / 4).translate(0, (yb + yt) / 2, 0), S.lampGlass);
  for (let i = 0; i < 4; i++) {
    const a = (i / 4) * Math.PI * 2;
    const b = new THREE.Vector3(Math.sin(a) * rb, yb, Math.cos(a) * rb);
    const t = new THREE.Vector3(Math.sin(a) * rt, yt, Math.cos(a) * rt);
    k.bar(b, t, 0.024, 0.024, iron);
  }
  k.add(new THREE.CylinderGeometry(rt + 0.02, rt + 0.02, 0.04, 4).rotateY(Math.PI / 4).translate(0, yt + 0.02, 0), iron);
  // flame (always burning) + mantle holder
  if (lod === 0) {
    k.cyl(0.008, 0.008, 0.18, S.brass, 6, 0, yb);
    k.sphere(0.045, surf(S.white, { color: 0xffb04a, ch: CH.SCREEN, grime: 0 }), 10, 8, 0, yb + 0.26, 0, [1, 1.5, 1]);
  } else {
    k.sphere(0.05, surf(S.white, { color: 0xffb04a, ch: CH.SCREEN, grime: 0 }), 6, 4, 0, yb + 0.26, 0, [1, 1.5, 1]);
  }
  // pyramid roof + chimney + finial
  k.add(new THREE.CylinderGeometry(0.05, rt + 0.06, 0.24, 4, 1).rotateY(Math.PI / 4).translate(0, yt + 0.16, 0), iron);
  k.cyl(0.045, 0.05, 0.06, iron, seg, 0, yt + 0.28);
  k.add(new THREE.ConeGeometry(0.03, 0.14, seg).translate(0, yt + 0.41, 0), iron);
  if (lod === 0) k.sphere(0.022, iron, 8, 6, 0, yt + 0.36);
  return k.build();
}

/** Cobra-head style street light on a utility/arm pole head (used on utility poles). */
export function buildCobraHead(lod = 0) {
  const k = new Kit();
  k.add(new THREE.CylinderGeometry(0.035, 0.04, 1.6, 6, 1).rotateZ(Math.PI / 2).translate(-0.8, 0, 0), S.galv);
  k.add(new THREE.SphereGeometry(0.22, lod ? 6 : 12, lod ? 4 : 8).scale(1.6, 0.42, 0.9).translate(-1.75, -0.02, 0), S.galv);
  k.add(new THREE.SphereGeometry(0.19, lod ? 6 : 12, 6, 0, Math.PI * 2, Math.PI / 2, Math.PI / 2).scale(1.55, 0.35, 0.85).translate(-1.75, -0.04, 0), S.lampGlass);
  return k.build();
}
