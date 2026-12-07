import * as THREE from 'three';
import { Kit, S, CH, T, surf } from '../kit.js';

// Transit street furniture: granite subway headhouse with copper roof (Park Street / Boylston),
// T pylon (roundel + station panel mounts), glass canopy stair entrance, bus shelter.
// Sign/panel faces are separate atlas instances; their mount points are exported here.

const granite = surf(S.graniteBlock, { color: 0xb1ada6 });
const trimStone = surf(S.granite, { color: 0xbcb8b0 });
const copper = surf(S.copper, { color: 0x5e9c86, rough: 0.65 });
const frame = surf(S.darkSteel, { color: 0x2c3236, rough: 0.4, metal: 0.55 });
const frame3 = surf(S.ironBlack, { color: 0x262b29 });

/** Headhouse footprint w x d (x, z), entrance arch on the -z face. */
export const HEADHOUSE = { w: 4.2, d: 6.2, h: 3.4 };

export function buildHeadhouse(lod = 0) {
  const k = new Kit();
  const { w, d, h } = HEADHOUSE;
  const t = 0.45;
  const baseH = 1.05; // granite dado; dark-green cast-iron and glass above it
  const friezeY = 2.85, friezeH = 0.4;
  const stone = surf(S.graniteBlock, { color: 0x9a968f });
  const dark = surf(S.graniteDark, { color: 0x77746f });
  const iron = surf(S.ironGreen, { color: 0x1f3a2c });
  const ironHi = surf(S.ironGreen, { color: 0x2b4a39 });
  const slate = { color: 0x3d4249, rough: 0.78, metal: 0.05, grime: 0.8 };
  const roof = (z0, rTop, rBot, hh, mat) =>
    k.add(new THREE.CylinderGeometry(rTop, rBot, hh, 4, 1).rotateY(Math.PI / 4).scale(1, 1, d / w).translate(0, z0 + hh / 2, 0), mat);
  if (lod === 2) {
    k.boxB(w + 0.2, baseH + 0.2, d + 0.2, dark, 0, -0.2, 0);
    k.boxB(w, friezeY - baseH, d, iron, 0, baseH, 0);
    k.boxB(w + 0.3, friezeH + 0.2, d + 0.3, stone, 0, friezeY, 0);
    roof(h + 0.2, 0.3, w * 0.74, 1.5, slate);
    return k.build();
  }
  // plinth and granite dado (side and back walls up to the sill)
  k.boxB(w + 0.2, 0.35, d + 0.2, dark, 0, -0.2, 0);
  k.boxB(t, baseH - 0.15, d, stone, -w / 2 + t / 2, 0.15, 0);
  k.boxB(t, baseH - 0.15, d, stone, w / 2 - t / 2, 0.15, 0);
  k.boxB(w, baseH - 0.15, t, stone, 0, 0.15, d / 2 - t / 2);
  // granite sill course with a drip edge
  for (const sx of [-1, 1]) k.boxB(0.12 + t, 0.1, d + 0.04, surf(trimStone, { color: 0xa9a59d }), sx * (w / 2 - t / 2 + 0.04), baseH, 0);
  k.boxB(w + 0.04, 0.1, 0.12 + t, surf(trimStone, { color: 0xa9a59d }), 0, baseH, d / 2 - t / 2 + 0.04);
  // front: granite wall with the arched stair opening
  const shape = new THREE.Shape();
  shape.moveTo(-w / 2, 0);
  shape.lineTo(w / 2, 0);
  shape.lineTo(w / 2, friezeY - 0.15);
  shape.lineTo(-w / 2, friezeY - 0.15);
  shape.closePath();
  const ow = 1.9, oh = 1.55;
  const hole = new THREE.Path();
  hole.moveTo(-ow / 2, 0.02);
  hole.lineTo(ow / 2, 0.02);
  hole.lineTo(ow / 2, oh);
  hole.absarc(0, oh, ow / 2, 0, Math.PI, false);
  hole.lineTo(-ow / 2, 0.02);
  shape.holes.push(hole);
  k.extrude(shape, t, stone, T(0, 0.15, -d / 2 + t / 2));
  // corner piers with caps
  const pierW = 0.55;
  for (const sx of [-1, 1]) {
    for (const sz of [-1, 1]) {
      const px = sx * (w / 2 - pierW / 2 + 0.03), pz = sz * (d / 2 - pierW / 2 + 0.03);
      k.boxB(pierW, friezeY - 0.15, pierW, stone, px, 0.15, pz);
      k.boxB(pierW + 0.1, 0.16, pierW + 0.1, trimStone, px, friezeY - 0.16, pz);
    }
  }
  // cast-iron and glass bays between the piers (sides and back); the middle bay of each side is
  // a solid iron panel carrying the T roundel
  const glazed = (along, len, face, bays, solidMid) => {
    const y0 = baseH + 0.1, y1 = friezeY, hh = y1 - y0;
    const bw = len / bays;
    const P = (u, o, y) => (along === 'z' ? [face * (w / 2 - o), y, u] : [u, y, face * (d / 2 - o)]);
    const B = (sw, sh, sd, u, o, y, m) => {
      const [x, yy, z] = P(u, o, y);
      if (along === 'z') k.box(sd, sh, sw, m, x, yy, z);
      else k.box(sw, sh, sd, m, x, yy, z);
    };
    // glass (recessed) and the inner dark lining behind it
    B(len, hh, 0.03, 0, 0.12, y0 + hh / 2, S.glassDark);
    B(len, hh, 0.05, 0, 0.3, y0 + hh / 2, { color: 0x14110e, rough: 1, grime: 0 });
    // frame: bottom rail, head rail, transom, mullions
    B(len, 0.12, 0.12, 0, 0.06, y0 + 0.06, iron);
    B(len, 0.16, 0.14, 0, 0.07, y1 - 0.08, iron);
    B(len, 0.07, 0.1, 0, 0.07, y0 + hh * 0.72, ironHi);
    for (let i = 0; i <= bays; i++) {
      const u = -len / 2 + i * bw;
      B(0.09, hh, 0.13, u, 0.065, y0 + hh / 2, iron);
      if (lod === 0 && i > 0 && i < bays) B(0.13, 0.13, 0.05, u, 0.0, y0 + hh * 0.72, ironHi); // rosette boss
    }
    if (solidMid) B(bw - 0.09, hh * 0.72 - 0.1, 0.06, 0, 0.04, y0 + 0.1 + (hh * 0.72 - 0.1) / 2, iron);
    // decorative lower lights: thin glazing bars in the upper transom lights
    if (lod === 0) {
      for (let i = 0; i < bays; i++) {
        const u = -len / 2 + (i + 0.5) * bw;
        B(0.025, hh * 0.28 - 0.1, 0.04, u, 0.1, y0 + hh * 0.86, iron);
      }
    }
  };
  const sideLen = d - 2 * pierW + 0.06, backLen = w - 2 * pierW + 0.06;
  for (const sx of [-1, 1]) glazed('z', sideLen, sx, 5, true);
  glazed('x', backLen, 1, 3, false);
  // cast-iron frieze band with dentils, granite cornice
  k.boxB(w + 0.12, friezeH, d + 0.12, iron, 0, friezeY, 0);
  if (lod === 0) {
    for (const sz of [-1, 1]) for (let i = 0; i < 16; i++) k.box(0.08, 0.08, 0.05, ironHi, -w / 2 + 0.2 + i * ((w - 0.4) / 15), friezeY + 0.045, sz * (d / 2 + 0.075));
    for (const sx of [-1, 1]) for (let i = 0; i < 22; i++) k.box(0.05, 0.08, 0.08, ironHi, sx * (w / 2 + 0.075), friezeY + 0.045, -d / 2 + 0.2 + i * ((d - 0.4) / 21));
  }
  k.boxB(w + 0.5, 0.2, d + 0.5, surf(trimStone, { color: 0xa6a29a }), 0, h, 0);
  k.boxB(w + 0.3, 0.16, d + 0.3, stone, 0, h - 0.16, 0);
  // iron arch frame, fanlight grille and keystone around the opening
  k.add(new THREE.TorusGeometry(ow / 2 + 0.06, 0.07, 4, lod === 0 ? 18 : 8, Math.PI), iron, T(0, 0.15 + oh, -d / 2 - 0.03));
  for (const sx of [-1, 1]) k.box(0.12, oh, 0.1, iron, sx * (ow / 2 + 0.06), 0.15 + oh / 2, -d / 2 - 0.03);
  k.box(0.3, 0.4, 0.16, trimStone, 0, 0.15 + oh + ow / 2 + 0.12, -d / 2 - 0.05);
  if (lod === 0) {
    k.box(ow, 0.05, 0.04, iron, 0, 0.15 + oh, -d / 2 + 0.02);
    for (let i = 1; i < 8; i++) {
      const a = (i / 8) * Math.PI;
      k.rod(new THREE.Vector3(0, 0.15 + oh, -d / 2 + 0.02), new THREE.Vector3(Math.cos(a) * ow * 0.47, 0.15 + oh + Math.sin(a) * ow * 0.47, -d / 2 + 0.02), 0.012, iron, 4);
    }
  }
  // stone tablet carrying the station name panel above the arch
  k.box(HEADHOUSE_SIGNS.panel.w + 0.14, HEADHOUSE_SIGNS.panel.h + 0.12, 0.24, trimStone, 0, HEADHOUSE_SIGNS.panel.y, -d / 2 - 0.1);
  // iron lamp brackets with globes on the front piers
  for (const sx of [-1, 1]) {
    const lx = sx * (w / 2 - pierW / 2 + 0.03), lz = -d / 2 - 0.05;
    k.box(0.05, 0.05, 0.36, iron, lx, 2.3, lz - 0.15);
    k.cyl(0.05, 0.08, 0.12, iron, 8, lx, 2.1, lz - 0.3);
    k.sphere(0.13, S.lampGlass, lod === 0 ? 12 : 6, lod === 0 ? 8 : 4, lx, 2.08, lz - 0.3);
  }
  if (lod === 0) {
    // folding iron gates parked open inside the arch
    for (const sx of [-1, 1]) {
      const hx = sx * (ow / 2 - 0.04), z0 = -d / 2 + t + 0.02;
      for (let i = 0; i < 6; i++) k.box(0.018, 1.5, 0.018, frame3, hx - sx * 0.02, 0.15 + 0.75, z0 + i * 0.09);
      for (const yy of [0.35, 0.95, 1.6]) k.box(0.02, 0.03, 0.5, frame3, hx - sx * 0.02, yy, z0 + 0.23);
    }
  }
  // slate hip roof with copper hip rolls, a small glazed lantern and finial
  roof(h + 0.2, 0.42, w * 0.74, 1.45, slate);
  if (lod === 0) {
    const r0 = w * 0.74 * Math.SQRT1_2, r1 = 0.42 * Math.SQRT1_2, dz = d / w;
    for (const sx of [-1, 1]) {
      for (const sz of [-1, 1]) k.rod(new THREE.Vector3(sx * r0, h + 0.2, sz * r0 * dz), new THREE.Vector3(sx * r1, h + 1.65, sz * r1 * dz), 0.045, copper, 5);
    }
  }
  k.boxB(0.62, 0.42, 0.62, iron, 0, h + 1.62, 0);
  for (const sx of [-1, 1]) {
    k.box(0.02, 0.3, 0.5, S.glassDark, sx * 0.315, h + 1.83, 0);
    k.box(0.5, 0.3, 0.02, S.glassDark, 0, h + 1.83, sx * 0.315);
  }
  k.add(new THREE.ConeGeometry(0.5, 0.45, 4).rotateY(Math.PI / 4).translate(0, h + 2.26, 0), copper);
  k.cyl(0.02, 0.03, 0.5, copper, 6, 0, h + 2.45);
  k.sphere(0.06, copper, 8, 6, 0, h + 2.98);
  // lantern hung over the stairs (glows at night, seen through the arch)
  k.cyl(0.012, 0.012, 0.6, frame3, 6, 0, 2.35, -d / 2 + t + 0.6);
  k.sphere(0.16, S.lampGlass, lod === 0 ? 12 : 6, lod === 0 ? 8 : 4, 0, 2.25, -d / 2 + t + 0.6);
  // interior: ceiling, cream-tiled stair walls receding to a lit landing, dark descending treads
  k.boxB(w - 2 * t, 0.06, d - 2 * t, { color: 0x1a1714, rough: 1, grime: 0 }, 0, friezeY - 0.2, 0);
  for (const sx of [-1, 1]) {
    k.box(0.04, 2.0, d - 2 * t - 0.05, { color: 0xcfc6b2, rough: 0.35, grime: 0.4 }, sx * (ow / 2 + 0.05), 0.15 + 1.0, 0);
    k.box(0.05, 0.08, d - 2 * t - 0.05, { color: 0x2f5a3c, rough: 0.4, grime: 0.3 }, sx * (ow / 2 + 0.04), 0.15 + 1.25, 0);
  }
  k.boxB(w - 2 * t, 0.02, d - 2 * t, { color: 0x0b0a09, rough: 1, grime: 0 }, 0, 0.16, 0);
  for (let i = 0; i < (lod === 0 ? 8 : 3); i++) {
    const z = -d / 2 + t + 0.3 + i * 0.55;
    const shade = Math.max(0x08, 0x34 - i * 0x06);
    const c = (shade << 16) | (shade << 8) | shade;
    k.box(ow - 0.1, 0.02, 0.32, { color: c, rough: 0.9, grime: 0.3 }, 0, 0.17 + 0.001 * i, z);
    if (lod === 0) k.box(ow - 0.1, 0.022, 0.04, { color: 0xb8961e, rough: 0.6, grime: 0.6 }, 0, 0.172, z - 0.14);
  }
  // warm-lit tiled back wall with a system map at the foot of the stairs
  k.box(ow, 2.1, 0.02, { color: 0x2e261c, ch: CH.PANEL, rough: 0.6, grime: 0 }, 0, 0.17 + 1.05, d / 2 - t - 0.012);
  k.box(1.1, 0.75, 0.04, { color: 0x9a8f78, ch: CH.PANEL, rough: 0.5, grime: 0 }, 0, 1.35, d / 2 - t - 0.04);
  // brass handrails into the stairs
  if (lod === 0) {
    for (const sx of [-1, 1]) {
      k.rod(new THREE.Vector3(sx * (ow / 2 - 0.08), 1.0, -d / 2 + t), new THREE.Vector3(sx * (ow / 2 - 0.08), 0.4, d / 2 - t - 0.5), 0.025, S.brass, 6);
    }
  }
  return k.build();
}

/** Headhouse sign mounts (panel layer): station panel above the arch, roundels on the sides. */
export const HEADHOUSE_SIGNS = {
  panel: { x: 0, y: 3.0, z: -HEADHOUSE.d / 2 - 0.235, w: 2.6, h: 0.49 },
  back: { y: 3.09, z: HEADHOUSE.d / 2 + 0.075, w: 2.5, h: 0.3 }, // name on the iron frieze, back face
  roundel: { y: 1.86, size: 0.66 }, // on the solid middle iron panel of each side
};

/** T pylon: slim post with an illuminated roundel drum and a station name lightbox. */
export const PYLON = { roundelY: 3.55, roundelSize: 0.72, panelY: 2.72, panelW: 1.5, panelH: 0.28 };
export function buildPylon(lod = 0) {
  const k = new Kit();
  const seg = lod === 0 ? 14 : 6;
  k.cyl(0.13, 0.16, 0.35, frame, seg, 0, -0.15);
  k.cyl(0.07, 0.08, 3.1, frame, seg, 0, 0.2);
  // roundel drum
  k.add(new THREE.CylinderGeometry(0.4, 0.4, 0.1, lod === 0 ? 28 : 12).rotateX(Math.PI / 2), frame, T(0, PYLON.roundelY, 0));
  // station panel lightbox
  k.box(PYLON.panelW + 0.08, PYLON.panelH + 0.08, 0.1, frame, 0, PYLON.panelY, 0);
  return k.build();
}

/** Sidewalk stair entrance with glass canopy; opening faces -z, stairs descend towards +z. */
export const ENTRANCE = { w: 2.2, d: 4.6, h: 2.7 };
export function buildEntrance(lod = 0) {
  const k = new Kit();
  const { w, d, h } = ENTRANCE;
  // stair void: dark steps receding (fake depth)
  const n = lod === 0 ? 10 : 4;
  for (let i = 0; i < n; i++) {
    const z = -d / 2 + 0.25 + (i * (d - 0.5)) / n;
    const v = Math.round(0x48 * Math.pow(1 - i / n, 1.6) + 0x0c);
    const c = (v << 16) | (v << 8) | v;
    k.box(w - 0.3, 0.012, (d - 0.5) / n + 0.01, { color: c, rough: 0.95, grime: 0.2 }, 0, 0.004 + i * 0.0005, z);
    if (lod === 0 && i < 6) k.box(w - 0.3, 0.014, 0.05, { color: 0xc9a227, rough: 0.6, grime: 0.6 }, 0, 0.006, z - (d - 0.5) / n / 2 + 0.03);
  }
  // granite curb around the opening
  k.boxB(0.18, 0.25, d, granite, -w / 2 + 0.09, -0.1, 0);
  k.boxB(0.18, 0.25, d, granite, w / 2 - 0.09, -0.1, 0);
  k.boxB(w, 0.25, 0.18, granite, 0, -0.1, d / 2 - 0.09);
  // canopy posts + roof
  for (const sx of [-1, 1]) {
    for (const sz of [-1, 1]) k.boxB(0.08, h, 0.08, frame, sx * (w / 2 - 0.09), 0.1, sz * (d / 2 - 0.09));
    // side railings
    k.box(0.05, 0.05, d - 0.2, frame, sx * (w / 2 - 0.09), 1.05, 0);
    if (lod === 0) for (let i = 0; i < 9; i++) k.box(0.02, 0.9, 0.02, frame, sx * (w / 2 - 0.09), 0.6, -d / 2 + 0.3 + i * ((d - 0.6) / 8));
  }
  k.boxB(w + 0.3, 0.12, d + 0.3, frame, 0, h + 0.1, 0);
  k.boxB(w + 0.1, 0.03, d + 0.1, surf(S.glassClear, { color: 0x5f7f8f }), 0, h + 0.22, 0);
  // back glass wall + lit sign band over the opening
  k.box(w - 0.18, h - 0.4, 0.03, surf(S.glassClear, { color: 0x6c8796 }), 0, 0.1 + (h - 0.4) / 2 + 0.3, d / 2 - 0.09);
  k.box(w + 0.3, 0.32, 0.06, frame, 0, h - 0.05, -d / 2 - 0.12);
  return k.build();
}

/** Bus shelter frame (opaque parts). Faces -z (towards the curb). */
export const SHELTER = { w: 3.8, d: 1.55, h: 2.45 };
export function buildShelterFrame(lod = 0) {
  const k = new Kit();
  const { w, d, h } = SHELTER;
  for (const sx of [-1, 1]) for (const sz of [-1, 1]) k.boxB(0.09, h + 0.15, 0.09, frame, sx * (w / 2 - 0.05), -0.15, sz * (d / 2 - 0.05));
  // roof: shallow box with fascia + drip edge
  k.boxB(w + 0.3, 0.1, d + 0.35, frame, 0, h, -0.05);
  k.boxB(w + 0.32, 0.18, 0.04, frame, 0, h - 0.06, -d / 2 - 0.23);
  k.boxB(w + 0.2, 0.02, d + 0.25, { color: 0xd8dadb, rough: 0.6, grime: 0.6 }, 0, h - 0.01, -0.05);
  // glass panel rails
  k.box(w - 0.1, 0.05, 0.05, frame, 0, 0.15, d / 2 - 0.05);
  k.box(w - 0.1, 0.05, 0.05, frame, 0, h - 0.08, d / 2 - 0.05);
  // perch bench
  k.box(2.0, 0.05, 0.32, surf(S.steel, { color: 0xa9aeb2 }), -0.3, 0.6, d / 2 - 0.25);
  for (const x of [-1.1, 0.5]) k.boxB(0.05, 0.6, 0.05, frame, x, 0, d / 2 - 0.12);
  // ad lightbox on the right end (panel faces inserted separately)
  k.box(0.12, 1.9, 1.3, frame, w / 2 - 0.05, 1.15, 0);
  // light strip under the roof
  if (lod === 0) k.box(w - 0.4, 0.03, 0.08, { color: 0xf5f0e0, ch: CH.PANEL, grime: 0 }, 0, h - 0.02, 0);
  return k.build();
}

export function buildShelterGlass() {
  const k = new Kit();
  const { w, d, h } = SHELTER;
  const g = { color: 0xa9c4cf, rough: 0.05, metal: 0, ch: CH.GLASS, grime: 0.1 };
  k.box(w - 0.15, h - 0.3, 0.012, g, 0, 0.15 + (h - 0.3) / 2, d / 2 - 0.05);
  k.box(0.012, h - 0.3, d - 0.15, g, -w / 2 + 0.05, 0.15 + (h - 0.3) / 2, 0);
  return k.build();
}
export const SHELTER_AD = { x: SHELTER.w / 2 - 0.05, y: 1.15, w: 1.2, h: 1.8 };
