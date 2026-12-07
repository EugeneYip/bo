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
  // rounded body under a bevelled, slightly crowned lid
  k.extrude(roundRectShape(w, d, 0.035), 0.62, body, T(0, 0.27 + 0.31, 0, [-Math.PI / 2, 0, 0]));
  k.extrude(roundRectShape(w + 0.02, d + 0.03, 0.045), 0.035, body, T(0, 0.9, 0.005, [-Math.PI / 2 - 0.05, 0, 0]), lod === 0 ? 0.008 : 0);
  if (lod === 0) k.box(w + 0.004, 0.012, d + 0.004, S.rubber, 0, 0.885, 0); // shadow line under the lid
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
  // painted sheet steel (satin enamel, a little metal showing through), not galvanised
  const paint = recycle ? 0x2c62a4 : 0x2d5a3f;
  const body = { color: paint, rough: 0.46, metal: 0.25, grime: 0.75 };
  const dark = { color: recycle ? 0x1d4170 : 0x213f2d, rough: 0.5, metal: 0.25, grime: 0.6 };
  const inset = { color: recycle ? 0x285a97 : 0x285139, rough: 0.5, metal: 0.25, grime: 0.55 };
  const plate = { color: 0xb9bdbd, rough: 0.32, metal: 0.85, grime: 0.35 };
  const white = { color: 0xeeeeea, rough: 0.5, metal: 0, grime: 0.2 };
  const w = 0.64, d = 0.66, h = 1.22;
  const hi = lod === 0;
  // rounded-corner body on a dark plinth with a scuffed kick band
  k.extrude(roundRectShape(w, d, 0.075), h + 0.1, body, T(0, (h + 0.1) / 2 - 0.1, 0, [-Math.PI / 2, 0, 0]));
  k.boxB(w + 0.02, 0.1, d + 0.02, S.darkSteel, 0, -0.06, 0);
  if (hi) k.box(w + 0.012, 0.07, d + 0.012, { color: 0x1c211e, rough: 0.6, metal: 0.3, grime: 1 }, 0, 0.06, 0);
  // side panels: recessed field inside a raised pressed frame (no flat wrap graphics)
  for (const sx of [-1, 1]) {
    const x = sx * (w / 2 + 0.004);
    k.box(0.01, 0.74, d - 0.2, inset, x, 0.62, 0);
    if (hi) {
      for (const yy of [0.25, 0.99]) k.box(0.018, 0.03, d - 0.16, body, x + sx * 0.004, yy, 0);
      for (const zz of [-1, 1]) k.box(0.018, 0.77, 0.03, body, x + sx * 0.004, 0.62, zz * (d / 2 - 0.08));
    }
  }
  // brushed steel label plate with a white bin pictogram on a coloured field (front, under the hopper)
  const label = (zf, yy) => {
    const s = Math.sign(zf);
    k.box(0.3, 0.2, 0.008, plate, 0, yy, zf);
    k.box(0.26, 0.16, 0.006, { color: recycle ? 0x1f4f8e : 0x1f4a33, rough: 0.45, metal: 0.2, grime: 0.2 }, 0, yy, zf + s * 0.004);
    if (hi) {
      k.box(0.06, 0.07, 0.004, white, 0, yy - 0.012, zf + s * 0.008); // bin body
      k.box(0.075, 0.012, 0.004, white, 0, yy + 0.032, zf + s * 0.008); // lid
      k.box(0.02, 0.008, 0.004, white, 0, yy + 0.043, zf + s * 0.008); // handle
      for (const ux of [-0.13, 0.13]) for (const uy of [-0.08, 0.08]) k.cyl(0.007, 0.007, 0.006, plate, 6, ux, yy + uy, zf + s * 0.006, [Math.PI / 2, 0, 0]);
    }
  };
  label(-d / 2 - 0.006, 0.48);
  // back access door with hinge pins and a key lock
  if (hi) {
    k.box(w - 0.16, h - 0.35, 0.012, dark, 0, 0.62, d / 2 + 0.004);
    for (const yy of [0.3, 0.95]) k.cyl(0.012, 0.012, 0.09, S.steel, 6, -w / 2 + 0.09, yy, d / 2 + 0.012);
    k.cyl(0.018, 0.018, 0.01, S.steel, 8, w / 2 - 0.12, 0.7, d / 2 + 0.012, [Math.PI / 2, 0, 0]);
  }
  // hinged lid: rubber seal, overhanging lid hinged along the back edge, solar panel on top
  const tilt = -0.22;
  k.extrude(roundRectShape(w - 0.01, d - 0.01, 0.07), 0.03, S.rubber, T(0, h + 0.005, 0, [-Math.PI / 2, 0, 0]));
  k.extrude(roundRectShape(w + 0.05, d + 0.09, 0.09), 0.06, { ...body, grime: 0.3 }, T(0, h + 0.045, 0, [-Math.PI / 2 + tilt, 0, 0]), hi ? 0.012 : 0);
  const piv = h + 0.045, th = 0.06 + (hi ? 0.012 : 0); // lid pivot and thickness to its top face
  const cs = Math.cos(tilt), sn = Math.sin(tilt);
  const onLid = (y, z) => T(0, piv + (th + y) * cs - z * sn, (th + y) * sn + z * cs, [tilt, 0, 0]);
  k.add(new THREE.BoxGeometry(w - 0.08, 0.01, d - 0.04), { color: 0x16243a, rough: 0.2, metal: 0.3, grime: 0.15 }, onLid(0.006, 0));
  if (hi) {
    // cell grid and aluminium frame
    const grid = { color: 0x8e9aa6, rough: 0.35, metal: 0.6, grime: 0.1 };
    for (let i = -2; i <= 2; i++) k.add(new THREE.BoxGeometry(0.006, 0.004, d - 0.06).translate(i * 0.1, 0, 0), grid, onLid(0.012, 0));
    for (let j = -3; j <= 3; j++) k.add(new THREE.BoxGeometry(w - 0.1, 0.004, 0.006), grid, onLid(0.012, j * 0.085));
    // hinge barrel and knuckles along the back edge
    k.add(new THREE.CylinderGeometry(0.016, 0.016, w - 0.1, 8).rotateZ(Math.PI / 2), S.darkSteel, T(0, h + 0.06 - (d / 2) * sn, d / 2 + 0.03));
    for (const ux of [-0.2, 0.2]) k.box(0.07, 0.04, 0.03, S.darkSteel, ux, h + 0.03 - (d / 2) * sn, d / 2 + 0.02);
  }
  // hopper door with pull handle, set in a dark shadow gap so the opening reads; a black mouth
  // under the handle where the door stands a little open
  k.box(w - 0.1, 0.38, 0.02, { color: 0x0c0f0d, rough: 0.9, metal: 0, grime: 0 }, 0, 0.88, -d / 2 - 0.004);
  k.box(w - 0.13, 0.35, 0.03, { ...dark, color: recycle ? 0x234f86 : 0x26352c }, 0, 0.88, -d / 2 - 0.014);
  k.box(0.34, 0.035, 0.05, S.steel, 0, 1.03, -d / 2 - 0.035);
  if (hi) {
    for (const ux of [-0.15, 0.15]) k.box(0.025, 0.035, 0.05, S.steel, ux, 1.015, -d / 2 - 0.03);
    k.box(w - 0.2, 0.025, 0.01, { color: 0x050606, rough: 1, metal: 0, grime: 0 }, 0, 1.065, -d / 2 - 0.03, [0.6, 0, 0]);
    // decals: a white instruction band with pictograms on both sides, a sticker, scuffed corners
    for (const sx of [-1, 1]) {
      const x = sx * (w / 2 + 0.013);
      k.box(0.004, 0.11, d - 0.24, white, x, 1.06, 0);
      for (let i = 0; i < 4; i++) k.box(0.004, 0.05, 0.05, { color: i % 2 ? 0x2a2c2b : (recycle ? 0x2c62a4 : 0x2d5a3f), rough: 0.5, grime: 0 }, x + sx * 0.002, 1.06, -0.15 + i * 0.1);
      k.box(0.004, 0.012, d - 0.3, { color: 0x3a3c3b, rough: 0.5, grime: 0 }, x + sx * 0.002, 1.03, 0);
      k.box(0.004, 0.09, 0.07, { color: sx > 0 ? 0xe9d23a : 0xd8dcd8, rough: 0.4, grime: 0.4 }, x, 0.4, sx * 0.12, [sx * 0.15, 0, 0]);
      for (const zz of [-1, 1]) k.box(0.006, 0.1, 0.02, { color: 0x9aa09c, rough: 0.5, metal: 0.6, grime: 0.6 }, x - sx * 0.002, 0.17, zz * (d / 2 - 0.03));
    }
    // a scrawled tag on the back door
    for (const [ux, uy, a, L] of [[-0.12, 0.72, 0.5, 0.16], [-0.04, 0.75, -0.7, 0.12], [0.05, 0.71, 0.3, 0.18], [0.12, 0.76, -1.1, 0.1]]) k.box(L, 0.014, 0.004, { color: 0x15161a, rough: 0.6, grime: 0 }, ux, uy, d / 2 + 0.012, [0, 0, a]);
  }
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
  // seat slats: weathered oak, lighter on the sat-on tops (reads at park distance)
  const slat = surf(S.wood, { color: 0x9a7450, rough: 0.7, grime: 1.1 });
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
  if (lod === 0) {
    // cups and saucers, a bud vase, a menu holder
    const china = { color: 0xf2efe8, rough: 0.2, metal: 0, grime: 0.2 };
    for (const [x, z] of [[-0.14, -0.08], [0.15, 0.1]]) {
      k.cyl(0.07, 0.07, 0.008, china, 12, x, 0.735, z);
      k.cyl(0.04, 0.032, 0.055, china, 10, x, 0.743, z);
      k.cyl(0.033, 0.033, 0.004, { color: 0x3a2214, rough: 0.15, grime: 0 }, 10, x, 0.794, z);
    }
    k.cyl(0.022, 0.03, 0.12, surf(S.glassDark, { color: 0x6f8f86, rough: 0.1 }), 8, 0.02, 0.735, 0.16);
    k.sphere(0.035, { color: 0xc8322a, rough: 0.7, grime: 0.2 }, 8, 6, 0.02, 0.89, 0.16);
    k.box(0.1, 0.13, 0.012, { color: 0x24343a, rough: 0.6, grime: 0.3 }, -0.06, 0.8, 0.14, [0.15, 0.4, 0]);
  }
  return k.build();
}

/** Bistro chair (black metal, slatted seat with real thickness); faces -z. */
export function buildCafeChair(lod = 0) {
  const k = new Kit();
  const V = (x, y, z) => new THREE.Vector3(x, y, z);
  // brushed aluminum frame, woven rattan-look seat and back (reads in silhouette and in shade)
  const m = surf(S.galv, { color: 0xa7abae, rough: 0.32, metal: 0.75 });
  const seatC = { color: 0xb88a52, rough: 0.8, metal: 0, grime: 0.6 };
  const rs = lod === 0 ? 8 : 5;
  const legs = [[-0.2, -0.2], [0.2, -0.2], [-0.19, 0.19], [0.19, 0.19]];
  for (const [x, z] of legs) k.rod(V(x * 1.12, 0, z * 1.12), V(x, 0.44, z), 0.015, m, rs);
  // seat: rounded slab with a rolled front edge
  k.extrude(roundRectShape(0.44, 0.42, 0.07), 0.04, seatC, T(0, 0.45, 0, [-Math.PI / 2, 0, 0]));
  k.add(new THREE.CylinderGeometry(0.022, 0.022, 0.42, rs).rotateZ(Math.PI / 2), seatC, T(0, 0.45, -0.2));
  // back posts + curved, thick backrest
  for (const sx of [-1, 1]) k.rod(V(sx * 0.19, 0.44, 0.19), V(sx * 0.2, 0.88, 0.26), 0.015, m, rs);
  const back = new THREE.CylinderGeometry(0.62, 0.62, 0.13, lod === 0 ? 10 : 4, 1, true, Math.PI - 0.36, 0.72);
  const backIn = new THREE.CylinderGeometry(0.585, 0.585, 0.13, lod === 0 ? 10 : 4, 1, true, Math.PI - 0.36, 0.72);
  backIn.index.array.reverse();
  const bn = backIn.attributes.normal.array;
  for (let i = 0; i < bn.length; i++) bn[i] = -bn[i];
  k.add(back, seatC, T(0, 0.8, 0.86, [-0.15, 0, 0]));
  k.add(backIn, seatC, T(0, 0.8, 0.86, [-0.15, 0, 0]));
  k.box(0.43, 0.022, 0.04, m, 0, 0.865, 0.255, [-0.15, 0, 0]);
  k.box(0.43, 0.022, 0.04, m, 0, 0.735, 0.235, [-0.15, 0, 0]);
  if (lod === 0) {
    // seat slats + leg stretchers
    for (let i = 0; i < 5; i++) k.box(0.4, 0.012, 0.055, seatC, 0, 0.476, -0.16 + i * 0.08);
    for (let i = 0; i < 4; i++) {
      const [x0, z0] = legs[i], [x1, z1] = legs[(i + 1) % 4];
      k.rod(V(x0 * 1.06, 0.2, z0 * 1.06), V(x1 * 1.06, 0.2, z1 * 1.06), 0.008, m, 5);
    }
  }
  return k.build();
}

/** Cafe umbrella: eight curved canvas panels with ribs, stretchers and a scalloped valance. */
export function buildUmbrella(lod = 0, palette = [0x24452f, 0xe9e1cc]) {
  const k = new Kit();
  const V = (x, y, z) => new THREE.Vector3(x, y, z);
  const hi = lod === 0;
  k.cyl(0.024, 0.024, 2.42, S.woodRaw, hi ? 10 : 6, 0, 0);
  k.cyl(0.2, 0.23, 0.08, S.ironBlack, hi ? 16 : 8, 0, -0.06);
  k.cyl(0.045, 0.045, 0.14, S.woodRaw, hi ? 10 : 6, 0, 1.52); // runner
  const R = 1.3, sides = 8, hTop = 2.5, hRim = 2.02;
  const nr = hi ? 5 : 2, nc = hi ? 4 : 1;
  const ribs = [];
  for (let i = 0; i <= sides; i++) {
    const a = (i / sides) * Math.PI * 2;
    ribs.push([Math.sin(a), Math.cos(a)]);
  }
  const canopyAt = (i, t, u) => {
    const [x0, z0] = ribs[i], [x1, z1] = ribs[i + 1];
    const sag = 0.05 * t * Math.sin(Math.PI * u); // canvas sags between the ribs
    const dx = x0 + (x1 - x0) * u, dz = z0 + (z1 - z0) * u;
    const y = hTop - (hTop - hRim) * Math.pow(t, 0.8) - sag;
    return [dx * R * t, y, dz * R * t];
  };
  for (let i = 0; i < sides; i++) {
    const col = palette[i % 2];
    const pos = [], idx = [];
    for (let r = 0; r <= nr; r++) {
      for (let c = 0; c <= nc; c++) pos.push(...canopyAt(i, Math.max(r / nr, 0.02), c / nc));
    }
    const W = nc + 1;
    for (let r = 0; r < nr; r++) {
      for (let c = 0; c < nc; c++) {
        const a = r * W + c, b = a + 1, d = a + W, e = d + 1;
        idx.push(a, d, b, b, d, e);
      }
    }
    const top = new THREE.BufferGeometry();
    top.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
    top.setIndex(idx);
    top.computeVertexNormals();
    const under = top.clone();
    under.translate(0, -0.012, 0);
    under.index.array.reverse();
    under.computeVertexNormals();
    k.add(top, { color: col, rough: 0.85, metal: 0, grime: 0.4 });
    k.add(under, { color: col, rough: 0.9, metal: 0, grime: 0.5 });
    // scalloped valance hanging from the rim
    const ns = hi ? 8 : 2;
    const vp = [], vi = [];
    for (let s = 0; s <= ns; s++) {
      const u = s / ns;
      const [x, y, z] = canopyAt(i, 1, u);
      const drop = 0.13 + (hi ? 0.035 * Math.abs(Math.sin(Math.PI * u * 2)) : 0);
      vp.push(x, y + 0.005, z, x * 1.015, y - drop, z * 1.015);
    }
    for (let s = 0; s < ns; s++) {
      const a = s * 2;
      vi.push(a, a + 2, a + 1, a + 1, a + 2, a + 3);
      vi.push(a, a + 1, a + 2, a + 1, a + 3, a + 2);
    }
    const val = new THREE.BufferGeometry();
    val.setAttribute('position', new THREE.Float32BufferAttribute(vp, 3));
    val.setIndex(vi);
    val.computeVertexNormals();
    k.add(val, { color: palette[(i + 1) % 2], rough: 0.85, grime: 0.4 });
    if (hi) {
      // rib under the canvas + stretcher from the runner
      const [rx, rz] = ribs[i];
      k.rod(V(0, hTop - 0.06, 0), V(rx * R * 0.99, hRim - 0.03, rz * R * 0.99), 0.008, S.woodRaw, 4);
      const t = 0.5, y = hTop - (hTop - hRim) * Math.pow(t, 0.8) - 0.03;
      k.rod(V(rx * 0.05, 1.58, rz * 0.05), V(rx * R * t, y, rz * R * t), 0.006, S.woodRaw, 4);
      k.sphere(0.014, S.woodRaw, 5, 4, rx * R * 0.99, hRim - 0.035, rz * R * 0.99);
    }
  }
  k.cyl(0.07, 0.05, 0.07, S.woodRaw, hi ? 10 : 6, 0, hTop - 0.06);
  k.sphere(0.045, S.woodRaw, hi ? 8 : 6, hi ? 6 : 4, 0, hTop + 0.06);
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
export function buildAFrame(lod = 0) {
  const k = new Kit();
  const hi = lod === 0;
  const board = surf(S.woodRaw, { color: 0x8a5e38, rough: 0.72 });
  const frame = surf(S.woodRaw, { color: 0x74502f, rough: 0.6 });
  const iron = { color: 0x2a2c2d, rough: 0.42, metal: 0.7, grime: 0.6 };
  const brass = { color: 0x9a7a3a, rough: 0.35, metal: 0.85, grime: 0.5 };
  // the chalk face spans local y -0.304..0.436 on each 0.92 m board (centre 0.45 m up, tilted 0.3 rad)
  const rail = (sz, ox, oy, w, h, dz = 0.034, off = 0) => {
    const a = sz * -0.3;
    k.box(w, h, dz, frame, ox, 0.45 + oy * Math.cos(a) - off * Math.sin(a) * sz, sz * 0.15 + oy * Math.sin(a) + off * Math.cos(a) * sz, [a, 0, 0]);
  };
  for (const sz of [-1, 1]) {
    k.box(0.6, 0.92, 0.022, board, 0, 0.45, sz * 0.15, [sz * -0.3, 0, 0]);
    // slim moulded frame proud of the board face
    rail(sz, 0, 0.452, 0.6, 0.036, 0.03, 0.012); // top rail
    rail(sz, 0, -0.322, 0.56, 0.03, 0.03, 0.012); // rail under the face
    rail(sz, -0.282, 0.066, 0.036, 0.8, 0.03, 0.012); // stiles
    rail(sz, 0.282, 0.066, 0.036, 0.8, 0.03, 0.012);
    // stile feet with rubber caps standing on the pavement
    for (const sx of [-0.282, 0.282]) {
      const a = sz * -0.3;
      const fy = 0.45 - 0.44 * Math.cos(a), fz = sz * 0.15 - 0.44 * Math.sin(a);
      k.box(0.05, 0.05, 0.05, { color: 0x151515, rough: 0.85, metal: 0, grime: 0.6 }, sx, Math.max(0.025, fy), fz, [a, 0, 0]);
    }
  }
  // apex: two butt hinges (leaf plates on each board, a knuckle barrel with a pin) and a carry handle
  for (const sx of [-0.2, 0.2]) {
    k.add(new THREE.CylinderGeometry(0.011, 0.011, 0.08, 10).rotateZ(Math.PI / 2), brass, T(sx, 0.912, 0));
    if (hi) for (const sz of [-1, 1]) k.box(0.075, 0.05, 0.004, brass, sx, 0.888, sz * 0.008, [sz * -0.3, 0, 0]);
  }
  if (hi) {
    k.add(new THREE.TorusGeometry(0.045, 0.008, 5, 10, Math.PI), iron, T(0, 0.915, 0));
    // safety chains on both sides (a sagging run of links between eye screws on the stiles)
    for (const sx of [-0.285, 0.285]) {
      const zA = -(0.15 + 0.17 * Math.sin(0.3)) + 0.012, zB = -zA; // inner board faces
      const y0 = 0.45 - 0.17 * Math.cos(0.3);
      const n = 7;
      for (let i = 0; i <= n; i++) {
        const t = i / n;
        const z = zA + (zB - zA) * t;
        const y = y0 - 0.06 * Math.sin(Math.PI * t);
        k.add(new THREE.TorusGeometry(0.011, 0.003, 4, 6), iron, T(sx, y, z, [0, Math.PI / 2, (i % 2) * Math.PI / 2]));
      }
      for (const z of [zA, zB]) k.sphere(0.008, brass, 6, 4, sx, y0, z);
    }
  } else {
    for (const sx of [-0.285, 0.285]) k.box(0.006, 0.006, 0.3, iron, sx, 0.3, 0);
  }
  return k.build();
}
