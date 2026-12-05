import * as THREE from 'three';
import { Kit, S, CH, T, surf, roundRectShape } from '../kit.js';

// Sidewalk furniture: hydrant, collection mailbox, newspaper boxes, solar compactor bins, park bench,
// bollard, parking meter, pay station, planter, café table/chair/umbrella. Models face -z.

const red = surf(S.red, { color: 0xb3191c, rough: 0.38 });
const silver = surf(S.steel, { color: 0xc4c8c9, rough: 0.3, metal: 0.85 });

export function buildHydrant(lod = 0) {
  const k = new Kit();
  const seg = lod === 0 ? 18 : 8;
  k.lathe(
    [
      [0, -0.15], [0.17, -0.15], [0.17, 0.02], [0.2, 0.04], [0.2, 0.09], [0.15, 0.11], [0.13, 0.14], [0.125, 0.5], [0.15, 0.52], [0.15, 0.57], [0.13, 0.59],
      [0.13, 0.62], [0.115, 0.68, 1], [0.08, 0.74, 1], [0.05, 0.765], [0.05, 0.79],
    ],
    red,
    seg,
  );
  // bonnet cap + pentagon operating nut (silver)
  k.lathe([[0, 0.7], [0.12, 0.7], [0.12, 0.66], [0.13, 0.64], [0.135, 0.66], [0.12, 0.72, 1], [0.07, 0.78, 1], [0.0, 0.8]], silver, seg);
  k.cyl(0.035, 0.035, 0.06, silver, 5, 0, 0.79);
  // side nozzles with chained caps
  for (const sx of [-1, 1]) {
    k.add(new THREE.CylinderGeometry(0.05, 0.055, 0.1, seg).rotateZ(Math.PI / 2), red, T(sx * 0.16, 0.42, 0));
    k.add(new THREE.CylinderGeometry(0.058, 0.058, 0.05, lod === 0 ? 10 : 6).rotateZ(Math.PI / 2), silver, T(sx * 0.225, 0.42, 0));
    if (lod === 0) k.add(new THREE.CylinderGeometry(0.02, 0.02, 0.03, 5).rotateZ(Math.PI / 2), silver, T(sx * 0.26, 0.42, 0));
  }
  // pumper nozzle facing the street (-z)
  k.add(new THREE.CylinderGeometry(0.075, 0.08, 0.12, seg).rotateX(Math.PI / 2), red, T(0, 0.36, -0.15));
  k.add(new THREE.CylinderGeometry(0.085, 0.085, 0.06, lod === 0 ? 12 : 6).rotateX(Math.PI / 2), silver, T(0, 0.36, -0.235));
  if (lod === 0) {
    k.add(new THREE.CylinderGeometry(0.025, 0.025, 0.04, 5).rotateX(Math.PI / 2), silver, T(0, 0.36, -0.28));
    for (let i = 0; i < 6; i++) {
      const a = (i / 6) * Math.PI * 2;
      k.cyl(0.012, 0.012, 0.03, silver, 6, Math.sin(a) * 0.175, 0.085, Math.cos(a) * 0.175);
    }
  }
  return k.build();
}

export function buildMailbox(lod = 0) {
  const k = new Kit();
  const blue = surf(S.blue, { color: 0x1c4688, rough: 0.35 });
  const w = 0.52, d = 0.5, h = 0.95, y0 = 0.32;
  for (const sx of [-1, 1]) for (const sz of [-1, 1]) k.boxB(0.05, y0 + 0.15, 0.05, blue, sx * (w / 2 - 0.04), -0.15, sz * (d / 2 - 0.04));
  k.boxB(w, h - w / 2, d, blue, 0, y0, 0);
  // rounded top
  k.add(new THREE.CylinderGeometry(w / 2, w / 2, d, lod === 0 ? 20 : 8, 1, false, -Math.PI / 2, Math.PI).rotateX(-Math.PI / 2), blue, T(0, y0 + h - w / 2, 0));
  // pull-down chute handle
  k.box(0.36, 0.11, 0.06, blue, 0, y0 + h - 0.28, -d / 2 - 0.03, [-0.35, 0, 0]);
  if (lod === 0) {
    k.box(0.22, 0.03, 0.03, silver, 0, y0 + h - 0.24, -d / 2 - 0.07);
    k.box(w + 0.01, 0.02, d + 0.01, blue, 0, y0 + 0.02, 0);
    k.box(0.14, 0.06, 0.01, S.white, 0, y0 + 0.2, -d / 2 - 0.005);
  }
  return k.build();
}

/** Coin-op newspaper box. variant picks the body color. */
const NEWS_COLORS = [0xb52222, 0x1d4a8f, 0xe2b31b, 0x2e7d32, 0xe8e6e0];
export function buildNewsbox(lod = 0, variant = 0) {
  const k = new Kit();
  const body = surf(S.red, { color: NEWS_COLORS[variant % NEWS_COLORS.length], rough: 0.45, metal: 0.1 });
  const w = 0.44, d = 0.4;
  for (const sx of [-1, 1]) for (const sz of [-1, 1]) k.boxB(0.035, 0.44, 0.035, S.darkSteel, sx * 0.17, -0.15, sz * 0.15);
  k.boxB(0.38, 0.03, 0.34, S.darkSteel, 0, 0.06, 0);
  k.boxB(w, 0.62, d, body, 0, 0.27, 0);
  k.boxB(w + 0.02, 0.04, d + 0.02, body, 0, 0.89, 0);
  // window + coin mechanism
  k.box(w - 0.08, 0.26, 0.01, S.glassDark, 0, 0.62, -d / 2 - 0.004);
  if (lod === 0) {
    k.box(w - 0.06, 0.03, 0.03, S.darkSteel, 0, 0.47, -d / 2 - 0.012);
    k.box(0.1, 0.07, 0.04, silver, 0.13, 0.42, -d / 2 - 0.02);
    // paper visible behind the glass
    k.box(w - 0.12, 0.2, 0.01, surf(S.white, { color: 0xd9d4c6 }), 0, 0.6, -d / 2 + 0.02, [0.15, 0, 0]);
  }
  return k.build();
}

/** Solar-powered compacting trash bin. recycle = blue body. */
export function buildCompactor(lod = 0, recycle = false) {
  const k = new Kit();
  const body = surf(S.galv, recycle ? { color: 0x2f66a8, rough: 0.42, metal: 0.3 } : { color: 0x3f5f49, rough: 0.45, metal: 0.3 });
  const dark = surf(S.galv, recycle ? { color: 0x1e4271, rough: 0.5, metal: 0.3 } : { color: 0x25392d, rough: 0.5, metal: 0.3 });
  const w = 0.64, d = 0.66, h = 1.22;
  // rounded-corner body on a dark plinth
  k.extrude(roundRectShape(w, d, 0.075), h + 0.1, body, T(0, (h + 0.1) / 2 - 0.1, 0, [-Math.PI / 2, 0, 0]));
  k.boxB(w + 0.02, 0.1, d + 0.02, S.darkSteel, 0, -0.06, 0);
  // side wrap panels + vertical seams break up the flat sides
  for (const sx of [-1, 1]) {
    k.box(0.012, 0.56, d - 0.2, recycle ? surf(S.white, { color: 0xd9e3ee }) : surf(S.white, { color: 0xa9c7a4 }), sx * (w / 2 + 0.004), 0.55, 0);
    if (lod === 0) for (const z of [-0.25, 0.25]) k.box(0.014, h - 0.2, 0.025, dark, sx * (w / 2 + 0.005), 0.6, z);
  }
  // back access door outline
  if (lod === 0) k.box(w - 0.16, h - 0.35, 0.012, dark, 0, 0.62, d / 2 + 0.004);
  // slanted solar lid
  const lid = new THREE.BoxGeometry(w + 0.04, 0.06, d + 0.08).rotateX(-0.22);
  k.add(lid, body, T(0, h + 0.04, 0));
  const panel = new THREE.BoxGeometry(w - 0.06, 0.012, d - 0.02).rotateX(-0.22);
  k.add(panel, surf(S.glassDark, { color: 0x1a2a44, ch: CH.GLASS }), T(0, h + 0.075, 0));
  if (lod === 0) {
    for (let i = -1; i <= 1; i++) k.add(new THREE.BoxGeometry(0.008, 0.016, d - 0.04).rotateX(-0.22), S.steel, T(i * 0.18, h + 0.082, 0));
  }
  // hopper door with pull handle
  k.box(w - 0.12, 0.34, 0.03, surf(body, { color: recycle ? 0x234f86 : 0x323c36 }), 0, 0.88, -d / 2 - 0.012);
  k.box(0.34, 0.035, 0.05, S.steel, 0, 1.03, -d / 2 - 0.035);
  k.box(w - 0.1, 0.12, 0.01, recycle ? S.white : surf(S.white, { color: 0x9fc29a }), 0, 0.45, -d / 2 - 0.004);
  if (lod === 0) k.box(w + 0.01, 0.025, d + 0.01, S.darkSteel, 0, 0.02, 0);
  return k.build();
}

/** Green slatted park bench with cast-iron ends; seat faces -z. */
export function buildBench(lod = 0) {
  const k = new Kit();
  const L = 1.8;
  const ironS = S.ironBlack;
  // cast-iron end frames (leg + armrest + back support)
  for (const sx of [-1, 1]) {
    const x = sx * (L / 2 - 0.12);
    k.bar(new THREE.Vector3(x, -0.1, -0.22), new THREE.Vector3(x, 0.44, -0.2), 0.05, 0.06, ironS);
    k.bar(new THREE.Vector3(x, -0.1, 0.22), new THREE.Vector3(x, 0.44, 0.16), 0.05, 0.06, ironS);
    k.bar(new THREE.Vector3(x, 0.42, -0.26), new THREE.Vector3(x, 0.43, 0.2), 0.05, 0.05, ironS);
    k.bar(new THREE.Vector3(x, 0.42, 0.18), new THREE.Vector3(x, 0.86, 0.3), 0.05, 0.05, ironS);
    if (lod === 0) {
      k.bar(new THREE.Vector3(x, 0.66, -0.2), new THREE.Vector3(x, 0.66, 0.22), 0.045, 0.04, ironS);
      k.bar(new THREE.Vector3(x, 0.44, -0.2), new THREE.Vector3(x, 0.66, -0.2), 0.04, 0.04, ironS);
      k.sphere(0.035, ironS, 8, 6, x, 0.67, -0.22);
    }
  }
  // seat slats
  const slat = S.wood;
  const n = lod === 0 ? 5 : 3;
  for (let i = 0; i < n; i++) {
    const z = -0.24 + (i * 0.44) / (n - 1);
    k.box(L, 0.035, lod === 0 ? 0.07 : 0.12, slat, 0, 0.46 + i * 0.006, z);
  }
  // back slats (reclined)
  const nb = lod === 0 ? 3 : 2;
  for (let i = 0; i < nb; i++) {
    const t = (i + 0.5) / nb;
    k.box(L, lod === 0 ? 0.08 : 0.14, 0.03, slat, 0, 0.52 + t * 0.34, 0.2 + t * 0.09, [-0.26, 0, 0]);
  }
  return k.build();
}

export function buildBollard(lod = 0) {
  const k = new Kit();
  const seg = lod === 0 ? 14 : 7;
  k.lathe(
    [[0, -0.15], [0.12, -0.15], [0.12, 0.04], [0.105, 0.07], [0.09, 0.1], [0.08, 0.7], [0.095, 0.72], [0.095, 0.76], [0.08, 0.78], [0.08, 0.84], [0.07, 0.88, 1], [0.04, 0.93, 1], [0, 0.95]],
    S.ironBlack,
    seg,
  );
  if (lod === 0) k.torus(0.083, 0.012, S.ironBlack, 4, 14, 0, 0.6, 0, [Math.PI / 2, 0, 0]);
  return k.build();
}

export function buildMeter(lod = 0) {
  const k = new Kit();
  k.cyl(0.035, 0.035, 1.25, S.galv, lod === 0 ? 10 : 6, 0, -0.15);
  k.box(0.18, 0.3, 0.14, surf(S.darkSteel, { color: 0x4b5157 }), 0, 1.22, 0);
  k.add(new THREE.SphereGeometry(0.09, lod === 0 ? 14 : 6, 6, 0, Math.PI * 2, 0, Math.PI / 2).scale(1, 0.8, 0.8), surf(S.darkSteel, { color: 0x4b5157 }), T(0, 1.37, 0));
  k.box(0.12, 0.08, 0.01, surf(S.glassDark, { color: 0x24343a }), 0, 1.28, -0.072);
  if (lod === 0) {
    k.box(0.07, 0.03, 0.01, surf(S.white, { color: 0x77d39b, ch: CH.SCREEN }), 0, 1.28, -0.078);
    k.box(0.03, 0.05, 0.012, S.steel, 0.04, 1.16, -0.075);
  }
  return k.build();
}

export function buildPayStation(lod = 0) {
  const k = new Kit();
  const body = surf(S.darkSteel, { color: 0x2d3338, metal: 0.3 });
  k.boxB(0.34, 0.15, 0.3, S.concrete, 0, -0.15, 0);
  k.boxB(0.36, 1.5, 0.26, body, 0, 0, 0);
  k.add(new THREE.BoxGeometry(0.42, 0.03, 0.34).rotateX(-0.3), surf(S.glassDark, { color: 0x1a2a44, ch: CH.GLASS }), T(0, 1.57, 0.01));
  k.box(0.2, 0.13, 0.01, surf(S.white, { color: 0x6fb6d9, ch: CH.SCREEN }), 0, 1.22, -0.135);
  if (lod === 0) {
    k.box(0.12, 0.09, 0.03, S.steel, 0, 1.03, -0.14);
    k.box(0.07, 0.015, 0.02, S.plasticBlack, 0.08, 0.9, -0.14);
  }
  return k.build();
}

/** Rectangular granite planter with fall mums and a clipped shrub. */
export function buildPlanter(lod = 0) {
  const k = new Kit();
  const w = 1.6, d = 0.8, h = 0.55;
  k.boxB(w, h + 0.15, d, S.granite, 0, -0.15, 0);
  k.boxB(w + 0.06, 0.06, d + 0.06, S.graniteDark, 0, h - 0.04, 0);
  k.boxB(w - 0.14, 0.02, d - 0.14, S.soil, 0, h - 0.03, 0);
  const mum = [0xd96a12, 0xe9b21a, 0xa8201c, 0xc4471a, 0xf0cf4a];
  const leaf = { color: 0x2f4a25, rough: 0.9, grime: 0.3 };
  const nx = lod === 0 ? 6 : 3, nz = lod === 0 ? 2 : 1;
  for (let i = 0; i < nx; i++) {
    for (let j = 0; j < nz; j++) {
      const x = -w / 2 + 0.2 + (i * (w - 0.4)) / (nx - 1 || 1);
      const z = nz > 1 ? -0.16 + j * 0.32 : 0;
      if (Math.abs(x) < 0.25) continue;
      const r = lod === 0 ? 0.15 : 0.22;
      k.sphere(r, leaf, lod === 0 ? 8 : 5, lod === 0 ? 6 : 4, x, h + 0.04, z, [1, 0.7, 1]);
      k.sphere(r * 0.92, { color: mum[(i * 2 + j) % mum.length], rough: 0.85, grime: 0.2 }, lod === 0 ? 8 : 5, lod === 0 ? 5 : 3, x, h + 0.08, z, [1, 0.55, 1]);
    }
  }
  // clipped boxwood in the middle
  k.sphere(0.3, { color: 0x2c4f2a, rough: 0.95, grime: 0.4 }, lod === 0 ? 10 : 6, lod === 0 ? 8 : 4, 0, h + 0.22, 0, [1, 0.9, 1]);
  return k.build();
}

/** Bistro table: marble top, black iron pedestal. */
export function buildCafeTable(lod = 0) {
  const k = new Kit();
  const seg = lod === 0 ? 20 : 8;
  k.cyl(0.3, 0.3, 0.03, surf(S.white, { color: 0xe4e0d8, rough: 0.25, grime: 0.4 }), seg, 0, 0.72);
  k.cyl(0.31, 0.31, 0.02, S.ironBlack, seg, 0, 0.705);
  k.cyl(0.025, 0.03, 0.7, S.ironBlack, 8, 0, 0.02);
  for (let i = 0; i < 4; i++) {
    const a = (i / 4) * Math.PI * 2 + Math.PI / 4;
    k.bar(new THREE.Vector3(0, 0.06, 0), new THREE.Vector3(Math.sin(a) * 0.26, 0.0, Math.cos(a) * 0.26), 0.03, 0.02, S.ironBlack);
  }
  return k.build();
}

/** Bistro chair (black metal); faces -z. */
export function buildCafeChair(lod = 0) {
  const k = new Kit();
  const m = surf(S.ironBlack, { color: 0x1a1b1c });
  const legs = [[-0.2, -0.2], [0.2, -0.2], [-0.19, 0.19], [0.19, 0.19]];
  for (const [x, z] of legs) k.bar(new THREE.Vector3(x * 1.1, 0, z * 1.1), new THREE.Vector3(x, 0.45, z), 0.022, 0.022, m);
  k.box(0.44, 0.03, 0.42, surf(m, { color: 0x2a2b2c }), 0, 0.46, 0);
  if (lod === 0) {
    for (let i = 0; i < 5; i++) k.box(0.4, 0.008, 0.02, m, 0, 0.478, -0.18 + i * 0.09);
  }
  k.bar(new THREE.Vector3(-0.19, 0.46, 0.19), new THREE.Vector3(-0.2, 0.86, 0.25), 0.022, 0.022, m);
  k.bar(new THREE.Vector3(0.19, 0.46, 0.19), new THREE.Vector3(0.2, 0.86, 0.25), 0.022, 0.022, m);
  k.box(0.42, 0.12, 0.02, m, 0, 0.8, 0.24, [-0.15, 0, 0]);
  if (lod === 0) k.box(0.42, 0.03, 0.02, m, 0, 0.64, 0.22, [-0.15, 0, 0]);
  return k.build();
}

/** Café umbrella: octagonal canopy with alternating panels, on a pole. */
export function buildUmbrella(lod = 0, palette = [0x24452f, 0xe9e1cc]) {
  const k = new Kit();
  k.cyl(0.02, 0.02, 2.35, S.woodRaw, 6, 0, 0);
  k.cyl(0.2, 0.22, 0.08, S.ironBlack, 8, 0, -0.06);
  const R = 1.25, sides = 8, hTop = 2.45, hRim = 2.05;
  for (let i = 0; i < sides; i++) {
    const a0 = (i / sides) * Math.PI * 2, a1 = ((i + 1) / sides) * Math.PI * 2;
    const g = new THREE.BufferGeometry();
    const p = [0, hTop, 0, Math.sin(a0) * R, hRim, Math.cos(a0) * R, Math.sin(a1) * R, hRim, Math.cos(a1) * R];
    // double-sided panel (outside + underside)
    const pos = new Float32Array([...p, p[0], p[1] - 0.01, p[2], p[6], p[7] - 0.01, p[8], p[3], p[4] - 0.01, p[5]]);
    g.setAttribute('position', new THREE.BufferAttribute(pos, 3));
    g.setIndex([0, 1, 2, 3, 4, 5]);
    g.computeVertexNormals();
    k.add(g, { color: palette[i % 2], rough: 0.85, metal: 0, grime: 0.4 });
    if (lod === 0) {
      // valance flap
      const fx0 = Math.sin(a0) * R, fz0 = Math.cos(a0) * R, fx1 = Math.sin(a1) * R, fz1 = Math.cos(a1) * R;
      const v = new THREE.BufferGeometry();
      const q = [fx0, hRim, fz0, fx1, hRim, fz1, fx1, hRim - 0.16, fz1, fx0, hRim - 0.16, fz0];
      const vp = new Float32Array([...q, ...q]);
      v.setAttribute('position', new THREE.BufferAttribute(vp, 3));
      v.setIndex([0, 2, 1, 0, 3, 2, 4, 5, 6, 4, 6, 7]);
      v.computeVertexNormals();
      k.add(v, { color: palette[(i + 1) % 2], rough: 0.85, grime: 0.4 });
    }
  }
  k.sphere(0.04, S.woodRaw, 6, 4, 0, hTop + 0.03);
  return k.build();
}

export { roundRectShape };

/** Inverted-U galvanized bike hoop (spans x). */
export function buildBikeHoop(lod = 0) {
  const k = new Kit();
  const pts = [];
  const n = lod === 0 ? 10 : 4;
  pts.push(new THREE.Vector3(-0.36, -0.15, 0));
  pts.push(new THREE.Vector3(-0.36, 0.62, 0));
  for (let i = 1; i < n; i++) {
    const a = Math.PI - (i / n) * Math.PI;
    pts.push(new THREE.Vector3(Math.cos(a) * 0.36, 0.62 + Math.sin(a) * 0.24, 0));
  }
  pts.push(new THREE.Vector3(0.36, 0.62, 0));
  pts.push(new THREE.Vector3(0.36, -0.15, 0));
  k.add(new THREE.TubeGeometry(new THREE.CatmullRomCurve3(pts, false, 'centripetal'), lod === 0 ? 28 : 10, 0.03, lod === 0 ? 8 : 5, false), surf(S.galv, { color: 0xb3b8ba, rough: 0.35, metal: 0.7 }));
  return k.build();
}

/** Boston fire-alarm call box: red cast-iron box on a post with a lamp on top. Faces -z. */
export function buildFireAlarm(lod = 0) {
  const k = new Kit();
  const red = surf(S.red, { color: 0xb5161b, rough: 0.35 });
  const seg = lod === 0 ? 12 : 6;
  k.lathe([[0, -0.15], [0.13, -0.15], [0.13, 0.05], [0.1, 0.1], [0.075, 0.2], [0.06, 0.25]], S.ironBlack, seg);
  k.cyl(0.05, 0.06, 1.05, surf(S.ironBlack, { color: 0x2b302e }), seg, 0, 0.25);
  k.box(0.34, 0.44, 0.22, red, 0, 1.5, 0);
  k.add(new THREE.CylinderGeometry(0.17, 0.17, 0.22, lod === 0 ? 14 : 6, 1, false, -Math.PI / 2, Math.PI).rotateX(-Math.PI / 2), red, T(0, 1.72, 0));
  if (lod === 0) {
    k.box(0.22, 0.26, 0.02, surf(red, { color: 0x9c1216 }), 0, 1.48, -0.115);
    k.box(0.1, 0.035, 0.03, S.brass, 0, 1.6, -0.125);
    k.box(0.26, 0.04, 0.02, surf(S.brass, { color: 0xc9a24a }), 0, 1.33, -0.115);
  }
  k.cyl(0.04, 0.05, 0.06, S.ironBlack, 8, 0, 1.88);
  k.sphere(0.075, { color: 0xff3a1c, rough: 0.2, ch: 9, grime: 0 }, lod === 0 ? 12 : 6, lod === 0 ? 8 : 4, 0, 2.0, 0, [1, 1.2, 1]);
  k.cyl(0.02, 0.06, 0.06, S.ironBlack, 8, 0, 2.08);
  return k.build();
}

/** A-frame sandwich board (chalkboard faces are atlas quads at AFRAME.face). Faces -z / +z. */
export const AFRAME = { faceY: 0.52, faceZ: 0.16, tilt: 0.3, w: 0.52, h: 0.74 };
export function buildAFrame() {
  const k = new Kit();
  const wood = surf(S.woodRaw, { color: 0x3b2a1e, rough: 0.7 });
  for (const sz of [-1, 1]) {
    k.box(0.6, 0.92, 0.03, wood, 0, 0.45, sz * 0.15, [sz * -0.3, 0, 0]);
  }
  k.box(0.62, 0.04, 0.06, wood, 0, 0.9, 0);
  return k.build();
}
