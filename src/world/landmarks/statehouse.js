import * as THREE from 'three';
import { domeProfile } from './kit.js';
import { flagTexture } from './textures.js';
import { equestrian, standingFigure, pedestal } from './statues.js';

// Massachusetts State House (Bulfinch, 1798) + 1917 marble wings, on a granite terrace over Beacon St.
// Local frame: facade faces +z (south, the Common). Footprint 96 x 42 m. Lantern/pinecone top ~ 50 m.

const T = 3.0; // terrace height (the building sits up on Beacon Hill)
const SH = 3.5; // building set back from the footprint front, leaving room for the graded lawn
const ZT = 17.4; // terrace front edge (top of the lawn slope / stair)
const ZF = 23.4; // foot of the slope: granite curb wall with the iron fence along Beacon St
const YC = 0.75; // curb wall height
const SW = 17; // main stair width

export default function build(b) {
  const L = b.lib;
  // 1798 brick: soot and damp staining, per-course drift, soiling above the terrace; trim and marble weathered to match
  // (a deeper, more saturated red and a warmer, slightly darker marble than the defaults: across the
  // Common the haze otherwise flattens the brick to pink and the marble wings to a blank pale block)
  const brick = L.variant('brick', 'sh_brick', { rgb: [1.08, 0.84, 0.74], grime: 0.55, soilY: 3, soilH: 3, macro: 0.3, courses: 64, courseVar: 0.06, sat: 1.16, flood: { color: 0xffd8a8, intensity: 1.1, y0: 0, y1: 24, top: 0.25 } });
  const white = L.variant('whitePaint', 'sh_white', { grime: 0.2, soilY: 3, macro: 0.05, flood: { color: 0xffe6c0, intensity: 1.2, y0: 0, y1: 26, top: 0.3 } });
  const marble = L.variant('marble', 'sh_marble', { color: 0xebe5d9, grime: 0.42, macro: 0.18, soilY: 3, flood: { color: 0xffe2b8, intensity: 1.0, y0: 0, y1: 22, top: 0.2 } });
  const gold = L.variant('goldSmooth', 'sh_gold', { flood: { color: 0xffd78f, intensity: 1.5, y0: 26, y1: 56, top: 0.7 } });
  const gild = L.define('sh_gild', { proc: 'gild', color: 0xe9ac3e, metal: 1, rough: 0.52, envBoost: 1.75, macro: 0.05, normalScale: 0.55, physical: { clearcoat: 0.6, clearcoatRoughness: 0.1 }, flood: { color: 0xffd78f, intensity: 1.5, y0: 26, y1: 56, top: 0.7 } });
  L.define('sh_bronze', { color: 0x4a3f30, metal: 0.75, rough: 0.38, noise: 0.35, macro: 0.12, envBoost: 1.3, patina: { color: 0x5d9a83, amount: 0.75 } });
  L.define('sh_pedestal', { color: 0xc9c4b9, rough: 0.62, noise: 0.6, macro: 0.1, grime: 0.3 });
  // loggia interior: warm bounce light off the granite floor (constant faint emissive)
  L.variant('sh_brick', 'sh_loggia', { emissive: 0x4a2c1c, emIntensity: 1, emDay: 1 });
  L.variant('sh_white', 'sh_loggiaCeil', { emissive: 0x5a5040, emIntensity: 1, emDay: 1 });
  L.define('sh_fanLit', { win: 'fan', emDay: 0.75 });
  const granite = 'granite';
  const win = 'winSash';

  // ---------------------------------------------------------------- terrace, graded lawn, stair, fence
  L.define('sh_lawn', { pbr: 'leafy_grass', arm: true, scale: 2.6, rgb: [0.78, 1.0, 0.56], macro: 0.26, ao: false });
  const TD = ZT + 21; // terrace depth (footprint back edge at z -21)
  b.ring(96, TD, [[0, 0], [0, T - 0.3], [0.18, T - 0.16], [0.18, T]], granite, { z: (ZT - 21) / 2, caps: 'top', out: true });
  b.solid(96, T, TD, { z: (ZT - 21) / 2 });
  b.box(96.6, 0.14, 0.7, granite, { y0: T - 0.02, z: ZT - 0.2, tint: 0xe8e4dc, tier: 'mid' });
  const wedge = (zA, yA, zB, yB, yBot = 0) => {
    const sh = new THREE.Shape();
    sh.moveTo(zA, yBot).lineTo(zB, yBot).lineTo(zB, yB).lineTo(zA, yA).lineTo(zA, yBot);
    return sh;
  };
  const xIn = SW / 2 + 0.9;
  for (const side of [-1, 1]) {
    const x0 = side < 0 ? -48 : xIn;
    const wdt = 48 - xIn;
    // lawn embankment sloping from the terrace down to the curb wall
    b.extrude(wedge(ZT - 0.3, T - 0.05, ZF, YC), wdt, 'sh_lawn', { ry: -Math.PI / 2, x: x0 });
    b.solid(wdt, T, ZF - ZT, { x: x0 + wdt / 2, z: (ZT + ZF) / 2 });
    // granite curb wall + coping, iron fence with spear finials, granite posts every ~6 m
    b.box(wdt, YC, 0.6, granite, { x: x0 + wdt / 2, y0: 0, z: ZF + 0.3 });
    b.box(wdt, 0.12, 0.74, granite, { x: x0 + wdt / 2, y0: YC, z: ZF + 0.3, tint: 0xece8e0 });
    b.solid(wdt, YC + 1.5, 0.7, { x: x0 + wdt / 2, z: ZF + 0.3 });
    b.inTier('near', () => {
      const spear = new THREE.ConeGeometry(0.045, 0.2, 4).translate(0, 0.1, 0);
      for (let x = x0 + 0.3; x <= x0 + wdt - 0.3; x += 0.2) {
        b.box(0.045, 1.25, 0.045, 'iron', { x, y0: YC + 0.12, z: ZF + 0.3 });
        b.add(spear, 'iron', { x, y: YC + 1.37, z: ZF + 0.3 });
      }
      for (const ry of [0.2, 1.12]) b.box(wdt, 0.06, 0.08, 'iron', { x: x0 + wdt / 2, y0: YC + ry, z: ZF + 0.3 });
    });
    for (let k = 0; k <= 6; k++) {
      const gx = x0 + (wdt * k) / 6;
      b.box(0.6, 1.5, 0.6, granite, { x: gx, y0: YC, z: ZF + 0.3, tier: 'mid' });
      b.box(0.76, 0.16, 0.76, granite, { x: gx, y0: YC + 1.5, z: ZF + 0.3, tier: 'mid' });
    }
    // stair cheek walls (granite) following the slope, gate piers with lanterns at the foot
    const cx = side * (SW / 2 + 0.45);
    b.extrude(wedge(ZT - 0.6, T + 0.45, ZF + 0.6, YC + 0.45), 0.9, granite, { ry: -Math.PI / 2, x: cx - 0.45 });
    b.solid(0.9, T + 0.45, ZF - ZT + 1.2, { x: cx, z: (ZT + ZF) / 2 });
    b.box(1.5, 2.6, 1.5, granite, { x: cx, y0: 0, z: ZF + 0.3 });
    b.box(1.75, 0.22, 1.75, granite, { x: cx, y0: 2.6, z: ZF + 0.3, tint: 0xece8e0 });
    b.solid(1.5, 2.8, 1.5, { x: cx, z: ZF + 0.3 });
    b.inTier('mid', () => {
      b.cyl(0.1, 1.6, 'iron', { x: cx, y0: 2.82, z: ZF + 0.3, seg: 8 });
      b.cyl(0.3, 0.75, 'lamp', { x: cx, y0: 4.3, z: ZF + 0.3, r2: 0.38, seg: 8 });
      b.cyl(0.46, 0.14, 'iron', { x: cx, y0: 5.05, z: ZF + 0.3, r2: 0.12, seg: 8 });
    });
    // lamp standards on the terrace flanking the stair head
    b.cyl(0.12, 4.2, 'iron', { x: side * (SW / 2 + 1.6), y0: T, z: ZT - 0.6, seg: 8, tier: 'mid' });
    b.sphere(0.35, 'lamp', { x: side * (SW / 2 + 1.6), y: T + 4.4, z: ZT - 0.6, tier: 'mid' });
  }
  // the stair: real treads with bright nosings and shaded risers, landing at the top
  {
    const n = 14, run = (ZF + 0.6 - ZT) / n, rise = (T - 0.15) / n;
    for (let i = 0; i < n; i++) {
      const yTop = 0.15 + rise * (i + 1);
      const zf = ZT + (n - i) * run;
      b.box(SW, yTop, zf - ZT + 0.3, granite, { y0: 0, z: (ZT - 0.3 + zf) / 2 });
      b.quad(SW, rise - 0.03, granite, { y: yTop - rise / 2 - 0.015, z: zf + 0.004, tint: 0x8c8a86 });
      b.box(SW, 0.05, 0.07, granite, { y0: yTop - 0.05, z: zf + 0.02, tint: 0xf4f2ec, tier: 'mid' });
      b.solid(SW, yTop, run, { z: zf - run / 2 });
    }
  }
  // everything else stands on the terrace, set back to make room for the lawn
  b.push({ z: -SH });

  // ---------------------------------------------------------------- Bulfinch block
  const FZ = 16; // side-bay facade plane
  const H = 18; // cornice height above terrace
  // massing behind the facades (keeps the silhouette solid from any angle)
  b.box(51.6, H, 26.6, brick, { y0: T, z: 1.5 });
  b.solid(52, H, 28, { y0: T, z: 2 });
  // side bays (x 15..26 each side): three window columns, three storeys
  for (const side of [-1, 1]) {
    b.at({ x: side * 20.5, y: T, z: FZ }, () => {
      const holes = [];
      for (const cx of [-3.4, 0, 3.4]) {
        holes.push({ x: cx, y: 1.2, w: 1.5, h: 3.2, arch: true });
        holes.push({ x: cx, y: 6.6, w: 1.6, h: 4.6 });
        holes.push({ x: cx, y: 13.2, w: 1.5, h: 2.6 });
      }
      b.wall(11, H, 0.6, holes, brick);
      b.glaze(holes, win, { trim: white, keystone: true, recess: 0.38, aoTop: 0.5 });
      for (const hl of holes) b.stain(hl.w + 0.5, hl.y > 10 ? 1.6 : 2.4, { x: hl.x, y: hl.y - 0.08, z: 0.012, k: 0.5 });
      for (const sy of [5.6, 12.3]) b.stain(10.4, 1.3, { y: sy - 0.02, z: 0.012, k: 0.25 });
      // white string courses + corner pilasters
      b.box(11.2, 0.35, 0.3, white, { y0: 5.6, z: 0.1, tier: 'mid' });
      b.box(11.2, 0.3, 0.25, white, { y0: 12.3, z: 0.1, tier: 'mid' });
      for (const px of [-5.3, 5.3]) {
        b.box(0.75, H - 1.2, 0.5, white, { x: px, y0: 0.6, z: 0.2 });
        b.box(1.0, 0.6, 0.62, white, { x: px, y0: 0, z: 0.26 });
        b.box(1.05, 0.55, 0.66, white, { x: px, y0: H - 0.6, z: 0.28 });
      }
    });
    // side walls of the Bulfinch block (facing +-x), mostly hidden by the wings
    b.at({ x: side * 26, y: T, z: 2, ry: side * Math.PI / 2 }, () => {
      b.wall(27.6, H, 0.6, [], brick);
    });
  }
  // crease occlusion under the main cornice on the side bays
  for (const side of [-1, 1]) b.aoStrip(11, 2.6, { x: side * 20.5, y: T + H, z: FZ + 0.47, k: 0.5 });
  // main cornice + balustrade around the block
  b.ring(52, 28, [[0, 0], [0.35, 0.3], [0.6, 0.6], [0.75, 0.95], [0.2, 1.05]], white, { y: T + H, z: 2, out: true });
  for (const side of [-1, 1]) b.balustrade(10.6, 1.2, white, { x: side * 20.6, y0: T + H + 1.05, z: FZ + 0.15 });
  // low hipped slate roof
  b.hip(50, 26, 3.5, 'slate', { y0: T + H + 1.05, z: 2 });

  // ---------------------------------------------------------------- central pavilion: arcade + colonnade + pediment
  const PZ = 20; // arcade front
  const AH = 6.4; // arcade height
  b.at({ x: 0, y: T, z: PZ }, () => {
    const arches = [];
    for (let i = 0; i < 7; i++) arches.push({ x: -12 + i * 4, y: 0, w: 2.9, h: 5.1, arch: true, open: true });
    b.wall(30, AH, 0.9, arches, brick);
    // archivolts
    b.glaze(arches, win, { trim: white });
    for (const a of arches) b.box(3.3, 0.18, 0.3, white, { x: a.x, y0: 3.4, z: -0.1, tier: 'mid' });
  });
  // loggia: side walls, ceiling, floor and back wall with doors
  for (const side of [-1, 1]) b.box(0.9, AH, 4.2, 'sh_loggia', { x: side * 14.55, y0: T, z: PZ - 2.6, tint: 0x9a9a9a });
  b.box(28.2, 0.5, 4.4, 'sh_loggiaCeil', { y0: T + AH - 0.5, z: PZ - 2.6, tint: 0xb4b0a8 });
  b.inTier('mid', () => {
    for (let i = 0; i < 7; i++) {
      b.cyl(0.02, 0.6, 'iron', { x: -12 + i * 4, y0: T + AH - 1.1, z: PZ - 2.4, seg: 4 });
      b.cyl(0.22, 0.55, 'lamp', { x: -12 + i * 4, y0: T + AH - 1.65, z: PZ - 2.4, r2: 0.3, seg: 6 });
    }
  });
  b.box(30, 0.25, 4.6, granite, { y0: T, z: PZ - 2.5 });
  b.at({ x: 0, y: T, z: PZ - 4.7 }, () => {
    const doors = [];
    for (let i = 0; i < 7; i++) doors.push({ x: -12 + i * 4, y: 0.25, w: 2.1, h: 4.3, arch: true });
    b.wall(30, AH, 0.4, doors, 'sh_loggia', { tint: 0xa8a8a8 });
    b.glaze(doors.map((d) => ({ ...d, h: 3.0, arch: false })), 'door', { recess: 0.15, paneTier: 'base' });
    for (const d of doors) {
      b.quad(2.1, 1.35, 'sh_fanLit', { x: d.x, y: 3.88, z: -0.12, uvRect: [0, 0.75, 0.5, 1] });
      // white door casing
      for (const sx of [-1, 1]) b.box(0.16, 3.1, 0.12, white, { x: d.x + sx * 1.13, y0: 0.2, z: 0.03, tier: 'mid' });
      b.box(2.2, 0.12, 0.14, white, { x: d.x, y0: 3.2, z: -0.06, tier: 'mid', tint: 0x9a9a9a });
    }
  });
  b.solid(30, AH, 4.8, { y0: T, z: PZ - 2.4 });
  // colonnade terrace + pavilion wall behind the columns
  b.box(30.6, 0.5, 5.6, white, { y0: T + AH, z: PZ - 2.3 });
  b.at({ x: 0, y: T + AH + 0.5, z: PZ - 4.6 }, () => {
    const holes = [];
    for (let i = 0; i < 7; i++) {
      holes.push({ x: -12 + i * 4, y: 0.6, w: 1.7, h: 5.2 });
      holes.push({ x: -12 + i * 4, y: 7.2, w: 1.5, h: 2.4 });
    }
    b.wall(30, H - AH - 0.5, 0.6, holes, brick, { tint: 0xc4c4c4 });
    b.glaze(holes, win, { trim: white, recess: 0.38, aoTop: 0.6 });
    for (const hl of holes) b.stain(hl.w + 0.5, 1.6, { x: hl.x, y: hl.y - 0.08, z: 0.012, k: 0.5 });
  });
  // deep shade under the entablature on the pavilion wall, under the balcony slab, in the loggia
  b.aoStrip(29.8, 4.2, { y: T + AH + 0.5 + 0.8 + 9.4, z: PZ - 4.6 + 0.06, k: 0.62 });
  b.aoStrip(30, 1.6, { y: T + AH, z: PZ + 0.03, k: 0.5 });
  b.aoStrip(28.2, 2.8, { y: T + AH - 0.5, z: PZ - 4.7 + 0.02, k: 0.6 });
  // shaded portico soffit under the entablature
  b.box(29.6, 0.12, 4.0, white, { y0: T + AH + 0.5 + 0.8 + 9.4 - 0.1, z: PZ - 2.6, tint: 0x7a7a7a });
  // the Corinthian colonnade: paired columns at the ends, singles between
  const colY = T + AH + 0.5;
  const colH = 9.4;
  const xs = [-14, -12.4, -8, -4, 0, 4, 8, 12.4, 14].concat([]);
  for (const x of xs) {
    b.box(1.5, 0.8, 1.5, white, { x, y0: colY, z: PZ - 0.9, tier: 'mid' });
    b.colonnade(1, x, x, PZ - 0.9, colY + 0.8, colH, 0.55, white, { order: 'corinthian', deep: true });
    // sky occlusion: soft band on the wall behind, dark pool on the terrace at the pedestal
    b.aoShape('band', 2.7, colH + 0.8, { x, y: colY + (colH + 0.8) / 2, z: PZ - 4.6 + 0.03, k: 0.4 });
    b.aoShape('blob', 3.0, 3.0, { x, y: colY + 0.012, z: PZ - 0.9, rx: -Math.PI / 2, k: 0.6 });
  }
  b.balustrade(26.5, 1.0, white, { y0: colY, z: PZ - 0.4 });
  // entablature
  const eY = colY + 0.8 + colH;
  b.box(31, 0.9, 5.4, white, { y0: eY, z: PZ - 2.4 });
  b.box(31.2, 0.75, 5.6, white, { y0: eY + 0.9, z: PZ - 2.35 });
  b.ring(31.6, 6, [[0, 0], [0.25, 0.25], [0.4, 0.5]], white, { y: eY + 1.65, z: PZ - 2.4, out: true });
  b.inTier('mid', () => {
    for (let x = -15.4; x <= 15.41; x += 0.38) b.box(0.18, 0.24, 0.16, white, { x, y0: eY + 1.3, z: PZ + 0.52 });
  });
  // pediment with raking cornice
  const pY = eY + 2.15;
  b.gable(5.8, 32, 4.4, 'slate', { y0: pY, z: PZ - 2.4, ry: Math.PI / 2 });
  b.at({ x: 0, y: pY, z: PZ + 0.5 }, () => {
    const tri = new THREE.Shape();
    tri.moveTo(-15.6, 0).lineTo(15.6, 0).lineTo(0, 4.3).lineTo(-15.6, 0);
    const oc = new THREE.Path();
    oc.absarc(0, 1.9, 1.0, 0, Math.PI * 2, true);
    tri.holes.push(oc);
    b.extrude(tri, 6.0, white, { z: 0.02, tint: 0xdedad2 });
    for (const side of [-1, 1]) {
      const len = Math.hypot(16, 4.4) + 0.8;
      b.box(len, 0.55, 0.9, white, { x: side * 8, y: 2.35, z: 0.2, rz: -side * Math.atan2(4.4, 16) });
      b.box(len, 0.2, 1.1, white, { x: side * 8, y: 2.72, z: 0.25, rz: -side * Math.atan2(4.4, 16), tier: 'mid' });
    }
    b.box(32.2, 0.4, 0.8, white, { y0: -0.1, z: 0.25 });
    b.inTier('mid', () => {
      const sl = Math.atan2(4.3, 15.6);
      for (let x = -14.6; x <= 14.61; x += 0.85) {
        if (Math.abs(x) < 0.5) continue;
        b.box(0.2, 0.2, 0.46, white, { x, y: 4.3 * (1 - Math.abs(x) / 15.6) - 0.12, z: 0.25, rz: -Math.sign(x) * sl });
      }
      for (let x = -15.2; x <= 15.21; x += 0.85) b.box(0.24, 0.26, 0.42, white, { x, y: 0.42, z: 0.23 });
    });
    // recessed oculus: moulded ring, glazing, muntins
    b.add(new THREE.TorusGeometry(1.12, 0.16, 10, 40), white, { y: 1.9, z: 0.1 });
    b.add(new THREE.TorusGeometry(1.4, 0.07, 6, 40), white, { y: 1.9, z: 0.06, tier: 'mid' });
    for (let k = 0; k < 4; k++) {
      const a = (k / 4) * Math.PI * 2;
      b.box(0.28, 0.42, 0.22, white, { x: Math.sin(a) * 1.3, y: 1.9 + Math.cos(a) * 1.3, z: 0.12, rz: -a, tier: 'mid' });
    }
    // reveal, glazing and muntins (sash bars + inner ring + radial bars)
    b.add(new THREE.CylinderGeometry(1.0, 1.0, 0.55, 32, 1, true).rotateX(Math.PI / 2), white, { y: 1.9, z: -0.27, tint: 0xa8a49c });
    b.add(new THREE.CircleGeometry(1.0, 32), 'glassBlue', { y: 1.9, z: -0.54 });
    b.pane(new THREE.Shape().absarc(0, 0, 0.78, 0, Math.PI * 2, false), 'blind', { y: 1.9, z: -0.535, tint: 0x6a6660, uvRect: [0.05, 0.7, 0.2, 0.8], curveSegments: 24 }); // (a plain patch of the roller-shade cell, unlit row)
    for (let k = 0; k < 4; k++) b.box(2.0, 0.07, 0.07, white, { y: 1.9, z: -0.5, rz: (k * Math.PI) / 4 });
    b.add(new THREE.TorusGeometry(0.42, 0.04, 4, 24), white, { y: 1.9, z: -0.5 });
    b.add(new THREE.TorusGeometry(0.96, 0.05, 4, 32), white, { y: 1.9, z: -0.5 });
  });

  // ---------------------------------------------------------------- attic, drum, gold dome, lantern
  const DZ = 2; // dome centre z
  const aY = T + H + 1.05;
  b.ring(23, 23, [[0, 0], [0, 3.4], [0.4, 3.6], [0.7, 4.0], [0.2, 4.2]], white, { y: aY, z: DZ, out: true });
  b.at({ x: 0, y: aY, z: DZ }, () => {
    // pilasters on the attic
    for (const s of [-1, 1]) for (const k of [-1, 1]) {
      b.box(1.0, 3.4, 0.3, white, { x: s * 9.5, y0: 0, z: k * 11.55, tier: 'mid' });
      b.box(0.3, 3.4, 1.0, white, { x: k * 11.55, y0: 0, z: s * 9.5, tier: 'mid' });
    }
  });
  const dY = aY + 4.2;
  // low drum under a broad dome (Bulfinch proportions): pilasters, arched windows in moulded surrounds
  const DRH = 4.9, DRR = 10.6;
  // (on the dome's axis: centred anywhere else the dome overhangs it on one side and the eye sees
  // up under the shell, through to the far ribs and the sky)
  b.cyl(DRR, DRH, white, { y0: dY, z: DZ, seg: 48 });
  b.lathe([[DRR, dY + DRH], [DRR + 0.2, dY + DRH + 0.12], [DRR + 0.2, dY + DRH + 0.4], [DRR + 0.55, dY + DRH + 0.6], [DRR + 0.55, dY + DRH + 0.85], [DRR - 0.1, dY + DRH + 0.95]], white, { z: DZ, seg: 48 });
  b.lathe([[DRR + 0.35, dY], [DRR + 0.35, dY + 0.55], [DRR, dY + 0.7]], white, { z: DZ, seg: 48 });
  for (let i = 0; i < 16; i++) {
    const a = ((i + 0.5) / 16) * Math.PI * 2;
    b.at({ x: Math.sin(a) * (DRR + 0.02), y: dY, z: DZ + Math.cos(a) * (DRR + 0.02), ry: a }, () => {
      const ar = new THREE.Shape();
      ar.moveTo(-0.56, 0.95).lineTo(0.56, 0.95).lineTo(0.56, 3.25);
      ar.absarc(0, 3.25, 0.56, 0, Math.PI, false);
      ar.lineTo(-0.56, 0.95);
      b.pane(ar, 'winSash', { uvRect: [0.5, 0, 1, 1] });
      // moulded surround: jambs, archivolt, keystone and sill stand proud of the drum
      for (const sd of [-1, 1]) b.box(0.16, 2.35, 0.14, white, { x: sd * 0.64, y0: 0.9, z: 0.06, tier: 'mid' });
      const ring = new THREE.Shape();
      ring.absarc(0, 0, 0.74, 0, Math.PI, false);
      ring.lineTo(-0.56, 0);
      ring.absarc(0, 0, 0.56, Math.PI, 0, true);
      ring.lineTo(0.74, 0);
      b.extrude(ring, 0.14, white, { y: 3.25, z: 0.13, tier: 'mid' });
      b.box(0.24, 0.36, 0.18, white, { y0: 3.66, z: 0.08, tier: 'mid' });
      b.box(1.5, 0.12, 0.24, white, { y0: 0.82, z: 0.1, tier: 'mid' });
    });
    const c = (i / 16) * Math.PI * 2;
    b.box(0.75, DRH - 0.9, 0.3, white, { x: Math.sin(c) * (DRR + 0.1), y0: dY + 0.6, z: DZ + Math.cos(c) * (DRR + 0.1), ry: c, tier: 'mid' });
  }
  const domeY = dY + DRH + 0.9;
  const R = 10.5, rise = 8.6;
  {
    // smooth shell (128 segments, a barely-there swell per gore) so the sun's highlight sweeps
    // across it in one continuous band; the gores and seams come from the gild maps and ribs
    const SEG = 128;
    const g = b.lathe(domeProfile(R, rise, 28, 1.7), gild, { x: 0, y: domeY, z: DZ, seg: SEG });
    const p = g.attributes.position;
    {
      const uv = g.attributes.uv, np = p.count / (SEG + 1);
      for (let i = 0; i < p.count; i++) uv.setXY(i, (Math.floor(i / np) / SEG) * 16, ((i % np) / (np - 1)) * 3.4);
    }
    for (let i = 0; i < p.count; i++) {
      const dx = p.getX(i), dz = p.getZ(i) - (DZ - SH);
      const f = Math.abs(Math.sin(Math.atan2(dx, dz) * 8));
      const k = 1 + 0.006 * Math.pow(f, 0.6) * Math.min(1, (p.getY(i) - domeY) / 1.5 + 0.2);
      p.setX(i, dx * k);
      p.setZ(i, DZ - SH + dz * k);
    }
    g.computeVertexNormals();
    // gores read as separate gilded panels: slightly duller toward each rib, brighter mid-gore
    const col = g.attributes.color;
    for (let i = 0; i < p.count; i++) {
      const f = Math.abs(Math.sin(Math.atan2(p.getX(i), p.getZ(i) - (DZ - SH)) * 8));
      const k = 0.9 + 0.1 * Math.pow(f, 0.45);
      col.setXYZ(i, col.getX(i) * k, col.getY(i) * k, col.getZ(i) * k);
    }
  }
  // gilded ribs (raised, squarish), horizontal sheet seams and springing ring
  {
    const prof = domeProfile(R + 0.03, rise + 0.03, 18, 1.75);
    for (let i = 0; i < 16; i++) {
      const a = (i / 16) * Math.PI * 2;
      const pts = prof.map(([pr, py]) => new THREE.Vector3(Math.sin(a) * pr, domeY + py, DZ + Math.cos(a) * pr));
      b.tube(pts, 0.18, gold, { segments: 24, radial: 4, tier: 'base' });
    }
    b.add(new THREE.TorusGeometry(R + 0.04, 0.2, 6, 64).rotateX(Math.PI / 2), gold, { y: domeY + 0.15, z: DZ });
    const dp = domeProfile(R + 0.01, rise + 0.01, 24, 1.7);
    for (const t of [0.3, 0.52, 0.72, 0.88]) {
      const j = Math.round(t * (dp.length - 1));
      const [pr, py] = dp[j];
      b.add(new THREE.TorusGeometry(pr, 0.05, 4, 64).rotateX(Math.PI / 2), gold, { y: domeY + py, z: DZ, tier: 'mid' });
    }
  }
  b.solid(20, domeY + rise - aY, 20, { y0: aY, z: DZ });
  // lantern
  const lY = domeY + rise - 0.2;
  b.cyl(3.55, 1.1, white, { x: 0, y0: lY, z: DZ, seg: 24 });
  b.cyl(3.75, 0.2, white, { x: 0, y0: lY + 0.9, z: DZ, seg: 24 });
  b.at({ x: 0, y: lY + 1.1, z: DZ, s: 1.22 }, () => {
    for (let i = 0; i < 8; i++) {
      const a = (i / 8) * Math.PI * 2;
      b.box(0.62, 0.5, 0.62, white, { x: Math.sin(a) * 2.45, y0: -0.5, z: Math.cos(a) * 2.45, ry: a, tier: 'mid' });
      b.lathe([[0.16, 4.95], [0.22, 5.1], [0.14, 5.3], [0.2, 5.5], [0.05, 5.7]], white, { x: Math.sin(a) * 2.95, z: Math.cos(a) * 2.95, seg: 8, tier: 'mid' });
    }
    b.inTier('near', () => {
      for (let i = 0; i < 64; i++) {
        const a = (i / 64) * Math.PI * 2;
        b.box(0.12, 0.14, 0.16, white, { x: Math.sin(a) * 3.0, y0: 4.6, z: Math.cos(a) * 3.0, ry: a });
      }
    });
    for (let i = 0; i < 8; i++) {
      const a = (i / 8) * Math.PI * 2;
      b.colonnade(1, Math.sin(a) * 2.45, Math.sin(a) * 2.45, Math.cos(a) * 2.45, 0, 4.0, 0.2, white, { order: 'ionic', tier: 'mid' });
    }
    b.cyl(1.9, 4.0, 'lamp', { y0: 0, seg: 16, tier: 'base' });
    for (let i = 0; i < 8; i++) {
      const a = ((i + 0.5) / 8) * Math.PI * 2;
      b.at({ x: Math.sin(a) * 2.05, z: Math.cos(a) * 2.05, ry: a }, () => {
        const ar = new THREE.Shape();
        ar.moveTo(-0.62, 0.4).lineTo(0.62, 0.4).lineTo(0.62, 2.9);
        ar.absarc(0, 2.9, 0.62, 0, Math.PI, false);
        ar.lineTo(-0.62, 0.4);
        b.pane(ar, 'winSash', { uvRect: [0, 0, 0.5, 1] });
      });
    }
    for (let i = 0; i < 48; i++) {
      const a = (i / 48) * Math.PI * 2;
      b.cyl(0.06, 0.55, white, { x: Math.sin(a) * 3.15, y0: -0.75, z: Math.cos(a) * 3.15, seg: 6, tier: 'near' });
    }
    b.add(new THREE.TorusGeometry(3.15, 0.08, 4, 48).rotateX(Math.PI / 2), white, { y: -0.15, tier: 'mid' });
    b.cyl(3.4, 0.25, white, { y0: -0.95, seg: 32 });
    b.lathe([[2.75, 4.0], [2.9, 4.2], [2.9, 4.6], [3.15, 4.75], [3.15, 4.95], [2.6, 5.05]], white, { seg: 32 });
    b.lathe(domeProfile(2.6, 2.0, 10, 0.3), gold, { y: 5.0, seg: 32 });
    {
      const prof = domeProfile(2.64, 2.04, 8, 0.3);
      for (let i = 0; i < 8; i++) {
        const a = (i / 8) * Math.PI * 2;
        b.tube(prof.map(([pr, py]) => new THREE.Vector3(Math.sin(a) * pr, 5.0 + py, Math.cos(a) * pr)), 0.06, gold, { segments: 10, radial: 4, tier: 'mid' });
      }
    }
    // pinecone finial on a moulded stem
    b.lathe([[0.32, 6.95], [0.42, 7.05], [0.2, 7.3], [0.16, 7.5], [0.34, 7.6], [0.22, 7.75]], gold, { seg: 16 });
    const cone = [[0.22, 7.75]];
    for (let k = 0; k < 7; k++) {
      const y = 7.85 + k * 0.24;
      const rr = 0.62 * Math.sin(Math.PI * (0.18 + 0.7 * (k / 6)));
      cone.push([rr * 1.0, y], [rr * 0.82, y + 0.1]);
    }
    cone.push([0.16, 9.6], [0.02, 9.85]);
    b.lathe(cone, gold, { seg: 14 });
  });

  // ---------------------------------------------------------------- 1917 marble wings
  for (const side of [-1, 1]) {
    const cx = side * 37;
    const wz = -0.5; // wing centre z
    const wd = 33; // depth
    const front = wz + wd / 2;
    // core sits behind the 0.7 m facade walls so the window openings stay open to the recessed glass
    b.box(20.0, H - 0.5, wd - 2.3, marble, { x: cx, y0: T, z: wz - 0.05 });
    b.solid(22, H, wd, { x: cx, y0: T, z: wz });
    b.at({ x: cx, y: T, z: front }, () => {
      const holes = [];
      for (const hx of [-8.3, -5.4, 5.4, 8.3]) {
        holes.push({ x: hx, y: 1.0, w: 1.5, h: 2.8 });
        holes.push({ x: hx, y: 6.0, w: 1.6, h: 4.2 });
        holes.push({ x: hx, y: 12.6, w: 1.5, h: 2.6 });
      }
      holes.push({ x: 0, y: 0, w: 2.4, h: 4.2, arch: true, door: true });
      // the portico stands in a recessed bay, so the columns stand clear of the wall and cast real
      // shadow stripes on it (a flush wall hid every column shadow behind its own column)
      b.wall(22, H - 0.5, 0.9, [...holes, { x: 0, y: 5.35, w: 8.0, h: 10.85 }], marble);
      b.box(8.4, 10.95, 0.4, marble, { y0: 5.3, z: -1.08 });
      b.glaze(holes.filter((h) => !h.door), win, { trim: marble, recess: 0.62, aoTop: 0.6 });
      for (const hl of holes) if (!hl.door && hl.y > 4) b.stain(hl.w + 0.4, 1.8, { x: hl.x, y: hl.y - 0.08, z: 0.012, k: 0.25 });
      b.glaze(holes.filter((h) => h.door), 'door', { recess: 0.3 });
      // rusticated base: channelled courses with shadow joints, then a moulded water table
      b.box(22.2, 4.6, 0.12, marble, { y0: 0, z: 0.06, tint: 0x9c9c9c, tier: 'mid' });
      for (let k = 0; k < 5; k++) {
        b.box(22.3, 0.8, 0.3, marble, { y0: k * 0.92 + 0.06, z: 0.15, tier: 'mid' });
        b.box(22.36, 0.06, 0.34, marble, { y0: k * 0.92 + 0.8, z: 0.15, tint: 0xf4f4f4, tier: 'near' }); // arris catching the light
        for (let jx = -10.2 + (k % 2) * 0.95; jx < 10.6; jx += 1.9) b.box(0.05, 0.8, 0.02, 'graniteDark', { x: jx, y0: k * 0.92 + 0.06, z: 0.305, tier: 'near', ao: false, tint: 0x8a8a8a });
      }
      b.aoStrip(22.3, 0.35, { y: 4.6, z: 0.31, k: 0.5 });
      b.box(22.4, 0.35, 0.5, marble, { y0: 4.6, z: 0.2, tier: 'mid' });
      // giant-order Ionic portico in antis: pedestal course, wall responds behind each column
      b.box(9.8, 0.77, 2.5, marble, { y0: 4.6, z: 0.12, tier: 'mid' });
      for (let i = 0; i < 4; i++) {
        const px = -3.6 + i * 2.4;
        b.colonnade(1, px, px, 0.75, 5.35, 10.85, 0.45, marble, { order: 'ionic', deep: true });
        b.box(0.95, 10.85, 0.18, marble, { x: px, y0: 5.35, z: -0.79, tier: 'mid' });
        b.aoShape('band', 1.9, 10.85, { x: px, y: 5.35 + 5.42, z: -0.69, k: 0.45 });
        b.aoShape('blob', 1.9, 1.9, { x: px, y: 5.36, z: 0.75, rx: -Math.PI / 2, k: 0.6 });
      }
      // corner piers framing the wing front
      for (const s of [-1, 1]) {
        b.box(1.5, 11.8, 0.4, marble, { x: s * 10.3, y0: 4.95, z: 0.2, tier: 'mid' });
        b.box(1.7, 0.45, 0.55, marble, { x: s * 10.3, y0: 16.3, z: 0.27, tier: 'mid' });
      }
      // stepped entablature over the columns: architrave, frieze, dentil-shadowed cornice
      b.box(10.2, 0.75, 1.4, marble, { y0: 16.2, z: 0.7, tier: 'mid' });
      b.box(10.2, 0.75, 1.45, marble, { y0: 16.95, z: 0.6, tier: 'mid' });
      b.box(10.9, 0.3, 1.95, marble, { y0: 17.7, z: 0.8, tier: 'mid' });
      b.aoStrip(8.0, 2.2, { y: 16.2, z: -0.86, k: 0.5 });
      b.aoStrip(10.2, 0.9, { y: 17.7, z: 1.4, k: 0.4, tier: 'near' });
    });
    // outer side wall
    b.at({ x: cx + side * 11, y: T, z: wz, ry: side * Math.PI / 2 }, () => {
      const holes = [];
      for (const hz of [-11, -6.5, -2, 2.5, 7, 11.5]) {
        holes.push({ x: hz, y: 1.0, w: 1.5, h: 2.8 });
        holes.push({ x: hz, y: 6.0, w: 1.6, h: 4.2 });
        holes.push({ x: hz, y: 12.6, w: 1.5, h: 2.6 });
      }
      b.wall(wd, H - 0.5, 0.9, holes, marble);
      b.glaze(holes, win, { trim: marble, recess: 0.62, aoTop: 0.6 });
      for (const hl of holes) if (hl.y > 4) b.stain(hl.w + 0.4, 1.8, { x: hl.x, y: hl.y - 0.08, z: 0.012, k: 0.25 });
      // the long side reads at a distance as well as the front: a rusticated base with shadow
      // joints, pilaster strips between the bays, the cornice's shade and soot under it
      b.box(wd + 0.2, 4.6, 0.12, marble, { y0: 0, z: 0.06, tint: 0x9c9c9c, tier: 'mid' });
      b.inTier('mid', () => {
        for (let k = 0; k < 5; k++) b.box(wd + 0.3, 0.8, 0.26, marble, { y0: k * 0.92 + 0.06, z: 0.13 });
        b.box(wd + 0.4, 0.35, 0.45, marble, { y0: 4.6, z: 0.18 });
        for (const px of [-15.9, -8.75, -4.25, 0.25, 4.75, 9.25, 15.9]) {
          b.box(1.1, H - 0.5 - 4.95 - 1.3, 0.24, marble, { x: px, y0: 4.95, z: 0.12 });
          b.box(1.3, 0.4, 0.36, marble, { x: px, y0: H - 0.5 - 1.7, z: 0.16 });
        }
      });
      b.aoStrip(wd + 0.3, 0.35, { y: 4.6, z: 0.27, k: 0.5 });
      b.aoStrip(wd, 2.4, { y: H - 0.5, z: 0.03, k: 0.5 });
      b.stain(wd - 1, 2.0, { y: H - 0.6, z: 0.02, k: 0.35 }); // stops above the upper windows
    });
    b.ring(22, wd, [[0, 0], [0.3, 0.3], [0.55, 0.6], [0.15, 0.75]], marble, { x: cx, y: T + H - 0.5, z: wz, out: true });
    b.aoStrip(22, 2.4, { x: cx, y: T + H - 0.5, z: front + 0.03, k: 0.5 });
    b.balustrade(21, 1.0, marble, { x: cx, y0: T + H + 0.25, z: front + 0.2 });
    b.box(21.4, 1.4, wd - 1, 'slate', { x: cx, y0: T + H + 0.2, z: wz });
  }

  // flags on the roof
  b.inTier('mid', () => {
    for (const fx of [-11, 11]) {
      b.cyl(0.07, 7, 'white', { x: fx, y0: aY + 4.2, z: DZ + 11, seg: 6 });
      b.sphere(0.14, gold, { x: fx, y: aY + 11.25, z: DZ + 11 });
    }
  });
  // national + state flags: textured cloth with a gentle wave, flying downwind (+x)
  L.define('sh_flagUS', { mapTex: flagTexture('us'), uv: 'keep', side: 'double', rough: 0.9, ao: false });
  L.define('sh_flagState', { mapTex: flagTexture('state'), uv: 'keep', side: 'double', rough: 0.9, ao: false });
  const flags = [];
  for (const [fx, fm] of [[-11, 'sh_flagUS'], [11, 'sh_flagState']]) {
    const FW = 2.7, FH = 1.7;
    const fg = new THREE.PlaneGeometry(FW, FH, 18, 4).translate(FW / 2, 0, 0);
    fg.setAttribute('color', new THREE.Float32BufferAttribute(new Float32Array(fg.attributes.position.count * 3).fill(1), 3));
    const mesh = new THREE.Mesh(fg, L.get(fm));
    mesh.position.set(fx + 0.07, aY + 10.3, DZ + 11 - SH);
    // no cast shadow: in the afternoon sun the cloth's shadow fell on the white drum as a soft grey
    // smudge beside the pole's foot (the pole, 7 cm, is under a shadow-map texel either way)
    mesh.castShadow = false;
    b.extra.push({ object: mesh, tier: 'mid' });
    flags.push({ fg, base: Float32Array.from(fg.attributes.position.array), FW, ph: fx * 0.37 });
  }
  const ripple = (t) => {
    for (const f of flags) {
      const pa = f.fg.attributes.position, a = f.base;
      for (let i = 0; i < pa.count; i++) {
        const x = a[i * 3], y = a[i * 3 + 1], u = x / f.FW;
        const w = Math.sin(u * 7.5 - t * 4.2 + f.ph) * 0.75 + Math.sin(u * 13.0 - t * 6.3 + y * 1.3 + f.ph) * 0.25;
        pa.setXYZ(i, x * (1 - 0.06 * u), y - u * u * 0.32 + 0.05 * u * Math.sin(u * 9 - t * 5.1), w * (0.05 + 0.26 * u));
      }
      pa.needsUpdate = true;
      f.fg.computeVertexNormals();
    }
  };
  ripple(0);

  b.pop();
  // statues on the terrace in front of the wings: general on horseback (east), educator standing (west)
  b.at({ x: 37, y: T, z: 15.2 }, () => {
    const top = pedestal(b, 2.6, 1.3, 1.9, 'sh_pedestal', 'sh_bronze', { back: true });
    b.at({ y: top, s: 1.12 }, () => equestrian(b, 'sh_bronze', { hat: 'slouch', arm: 'reins' }));
    b.solid(4.2, top + 3, 2.4, {});
  });
  b.at({ x: -37, y: T, z: 15.2 }, () => {
    const top = pedestal(b, 1.5, 1.5, 1.6, 'sh_pedestal', 'sh_bronze');
    b.at({ y: top }, () => standingFigure(b, 'sh_bronze', { pose: 'book' }));
    b.solid(2.6, top + 2.4, 2.6, {});
  });
  // shrub beds against the curb wall and at the stair foot break up the lawn slope
  L.define('sh_shrub', { pbr: 'leafy_grass', arm: true, scale: 1.4, rgb: [0.42, 0.6, 0.3], macro: 0.35, normalScale: 2.0, ao: false });
  for (const side of [-1, 1]) {
    for (let k = 0; k < 6; k++) {
      const x = side * (SW / 2 + 4 + k * 6.6 + (k % 2) * 1.3);
      b.add(new THREE.SphereGeometry(1, 10, 7, 0, Math.PI * 2, 0, Math.PI / 2), 'sh_shrub', { x, y: YC + 0.05, z: ZF - 0.9, sx: 2.2 + (k % 3) * 0.4, sy: 0.9 + (k % 2) * 0.25, sz: 0.9 });
    }
  }
  return {
    lod: { near: 140, mid: 900, cull: 5000 },
    update(t, night, e) {
      // [perf] the flags are mid-tier meshes: no cloth (and normals) to rebuild while they are not
      // drawn; the wave is a function of t alone, so the first frame they show is the same
      if (!e?.tiers?.mid || e.tiers.mid.visible) ripple(t);
    },
  };
}
