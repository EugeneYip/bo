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
  if (lod === 2) {
    k.boxB(w, h + 0.2, d, granite, 0, -0.2, 0);
    k.add(new THREE.ConeGeometry(w * 0.78, 1.8, 4).rotateY(Math.PI / 4).scale(1, 1, d / w).translate(0, h + 0.9, 0), copper);
    return k.build();
  }
  // plinth
  k.boxB(w + 0.2, 0.35, d + 0.2, surf(granite, { color: 0x8f8d89 }), 0, -0.2, 0);
  // side + back walls
  k.boxB(t, h - 0.15, d, granite, -w / 2 + t / 2, 0.15, 0);
  k.boxB(t, h - 0.15, d, granite, w / 2 - t / 2, 0.15, 0);
  k.boxB(w, h - 0.15, t, granite, 0, 0.15, d / 2 - t / 2);
  // front wall with arched opening
  const shape = new THREE.Shape();
  shape.moveTo(-w / 2, 0);
  shape.lineTo(w / 2, 0);
  shape.lineTo(w / 2, h - 0.15);
  shape.lineTo(-w / 2, h - 0.15);
  shape.closePath();
  const ow = 1.9, oh = 1.55;
  const hole = new THREE.Path();
  hole.moveTo(-ow / 2, 0.02);
  hole.lineTo(ow / 2, 0.02);
  hole.lineTo(ow / 2, oh);
  hole.absarc(0, oh, ow / 2, 0, Math.PI, false);
  hole.lineTo(-ow / 2, 0.02);
  shape.holes.push(hole);
  k.extrude(shape, t, granite, T(0, 0.15, -d / 2 + t / 2));
  // base course, corner pilasters, frieze and voussoir trim
  const base = surf(trimStone, { color: 0x9d9a94 });
  const bo = w / 2 + 0.04 - ow / 2; // front base course stops at the doorway
  for (const sx of [-1, 1]) {
    k.boxB(0.2, 0.5, d + 0.08, base, sx * (w / 2 - 0.06), 0.15, 0);
    k.boxB(bo, 0.5, 0.2, base, sx * (ow / 2 + bo / 2), 0.15, -d / 2 + 0.06);
  }
  k.boxB(w + 0.08, 0.5, 0.2, base, 0, 0.15, d / 2 - 0.06);
  for (const sx of [-1, 1]) {
    for (const sz of [-1, 1]) k.boxB(0.5, h - 0.6, 0.5, granite, sx * (w / 2 - 0.2), 0.6, sz * (d / 2 - 0.2));
  }
  k.boxB(w + 0.14, 0.3, d + 0.14, trimStone, 0, h - 0.62, 0);
  k.add(new THREE.TorusGeometry(ow / 2 + 0.12, 0.12, 4, lod === 0 ? 16 : 8, Math.PI), trimStone, T(0, 0.15 + oh, -d / 2 - 0.02));
  // stone tablet carrying the station name panel, resting on the arch crown
  k.box(HEADHOUSE_SIGNS.panel.w + 0.14, HEADHOUSE_SIGNS.panel.h + 0.12, 0.24, trimStone, 0, HEADHOUSE_SIGNS.panel.y, -d / 2 - 0.1);
  if (lod === 0) {
    // raised moulding frames (blind panels) on the sides and back
    const frame = (cx, cy, cz, pw, ph, alongX) => {
      const t2 = 0.07, o = 0.035;
      for (const sy of [-1, 1]) {
        if (alongX) k.box(pw, t2, o, trimStone, cx, cy + (sy * ph) / 2, cz);
        else k.box(o, t2, pw, trimStone, cx, cy + (sy * ph) / 2, cz);
      }
      for (const sh of [-1, 1]) {
        if (alongX) k.box(t2, ph, o, trimStone, cx + (sh * pw) / 2, cy, cz);
        else k.box(o, ph, t2, trimStone, cx, cy, cz + (sh * pw) / 2);
      }
    };
    for (const sx of [-1, 1]) for (const sz of [-1, 1]) frame(sx * (w / 2 + 0.015), 1.7, sz * 1.25, 1.7, 1.6, false);
    frame(0, 1.7, d / 2 + 0.015, 2.2, 1.6, true);
    // folding iron gates parked open inside the arch
    for (const sx of [-1, 1]) {
      const hx = sx * (ow / 2 - 0.04), z0 = -d / 2 + t + 0.02;
      for (let i = 0; i < 6; i++) k.box(0.018, 1.5, 0.018, frame3, hx - sx * 0.02, 0.15 + 0.75, z0 + i * 0.09);
      for (const yy of [0.35, 0.95, 1.6]) k.box(0.02, 0.03, 0.5, frame3, hx - sx * 0.02, yy, z0 + 0.23);
    }
  }
  // lantern hung over the stairs (glows at night, seen through the arch)
  k.cyl(0.012, 0.012, 0.8, frame3, 6, 0, 2.55, -d / 2 + t + 0.6);
  k.sphere(0.16, S.lampGlass, lod === 0 ? 12 : 6, lod === 0 ? 8 : 4, 0, 2.45, -d / 2 + t + 0.6);
  // cornice
  k.boxB(w + 0.5, 0.22, d + 0.5, surf(granite, { color: 0xadaba6 }), 0, h, 0);
  k.boxB(w + 0.36, 0.12, d + 0.36, granite, 0, h - 0.1, 0);
  // copper hip roof + cupola + finial
  k.add(new THREE.CylinderGeometry(0.35, w * 0.72, 1.7, 4, 1).rotateY(Math.PI / 4).scale(1, 1, d / w).translate(0, h + 0.22 + 0.85, 0), copper);
  k.cyl(0.32, 0.36, 0.5, copper, lod === 0 ? 12 : 6, 0, h + 1.9);
  k.add(new THREE.ConeGeometry(0.42, 0.6, lod === 0 ? 12 : 6).translate(0, h + 2.7, 0), copper);
  k.cyl(0.02, 0.03, 0.6, copper, 6, 0, h + 2.9);
  k.sphere(0.07, copper, 8, 6, 0, h + 3.5);
  // interior: dark descending stairwell, lit from below
  k.boxB(w - 2 * t, 0.02, d - 2 * t, { color: 0x0b0a09, rough: 1, grime: 0 }, 0, 0.16, 0);
  for (let i = 0; i < (lod === 0 ? 7 : 3); i++) {
    const z = -d / 2 + t + 0.3 + i * 0.55;
    const shade = Math.max(0x08, 0x30 - i * 0x07);
    const c = (shade << 16) | (shade << 8) | shade;
    k.box(ow - 0.1, 0.02, 0.32, { color: c, rough: 0.9, grime: 0.3 }, 0, 0.17 + 0.001 * i, z);
    if (lod === 0) k.box(ow - 0.1, 0.022, 0.04, { color: 0xb8961e, rough: 0.6, grime: 0.6 }, 0, 0.172, z - 0.14);
  }
  // warm-lit tiled back wall with a system map at the foot of the stairs
  k.box(w - 2 * t - 0.02, 2.1, 0.02, { color: 0x2e261c, ch: CH.PANEL, rough: 0.6, grime: 0 }, 0, 0.17 + 1.05, d / 2 - t - 0.012);
  k.box(1.1, 0.75, 0.04, { color: 0x9a8f78, ch: CH.PANEL, rough: 0.5, grime: 0 }, 0, 1.35, d / 2 - t - 0.04);
  // brass handrails into the stairs
  if (lod === 0) {
    for (const sx of [-1, 1]) {
      k.rod(new THREE.Vector3(sx * (ow / 2 - 0.12), 1.0, -d / 2 + t), new THREE.Vector3(sx * (ow / 2 - 0.12), 0.4, d / 2 - t - 0.5), 0.025, S.brass, 6);
    }
  }
  return k.build();
}

/** Headhouse sign mounts (panel layer): station panel above the arch, roundels on the sides. */
export const HEADHOUSE_SIGNS = {
  panel: { x: 0, y: 3.0, z: -HEADHOUSE.d / 2 - 0.235, w: 2.6, h: 0.49 },
  roundel: { y: 2.3, size: 0.7 },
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
