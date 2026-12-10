import * as THREE from 'three';
import { openingPath } from './kit.js';

// Marsh Chapel and Marsh Plaza (Boston University, Commonwealth Ave). Collegiate Gothic in pale
// limestone: a steep slate-roofed chapel whose gabled front (great pointed window over a deep
// moulded portal, octagonal pinnacled turrets) closes the plaza, two-storey cloister wings
// linking it to the neighbouring halls, and the paved plaza on the avenue with a bronze flight of
// doves rising from a granite drum at its centre. Local +z = south onto Comm Ave (footprint front
// edge on the sidewalk), +x = east.

const PY = 0.16; // plaza paving top (sidewalk height)
const DY = PY + 0.51; // chapel floor, three steps up

export default function build(b) {
  const L = b.lib;
  const lime = L.variant('limestone', 'mc_lime', { color: 0xeae2d2, grime: 0.42, soilY: PY, soilH: 2.2, macro: 0.22, courseVar: 0.08, flood: { color: 0xffe2bd, intensity: 0.9, y0: 0, y1: 22, top: 0.3 } });
  L.define('mc_pave', { pbr: 'granite_tile_04', scale: 3.2, color: 0xd9d4cb, rough: 0.82, macro: 0.16, grime: 0.15 });
  L.define('mc_bronze', { color: 0x3c3428, metal: 0.8, rough: 0.38, noise: 1.0, macro: 0.12, envBoost: 1.3, patina: { color: 0x5f8f7c, amount: 0.35 } });
  L.define('mc_hedge', { pbr: 'leafy_grass', scale: 1.4, color: 0x6f8a5c, rough: 0.95, macro: 0.3 });

  plaza(b, lime);
  chapel(b, lime);
  for (const s of [-1, 1]) cloisterWing(b, lime, s);
  return { lod: { near: 120, mid: 750, cull: 3200 } };
}

/** Marsh Plaza: z 6..30, granite slabs with darker bands, compass medallion, dove sculpture,
 * stone benches, hedged beds along the sides, lanterns. */
function plaza(b, lime) {
  b.box(44, PY, 24.4, 'mc_pave', { y0: 0, z: 17.8 });
  // darker granite bands quartering the plaza, a border band at the sidewalk
  b.inTier('mid', () => {
    b.box(44, 0.02, 0.9, 'graniteDark', { y0: PY, z: 29.3 });
    for (const x of [-11, 11]) b.box(0.7, 0.02, 23, 'graniteDark', { x, y0: PY, z: 17.8 });
    b.box(44, 0.02, 0.7, 'graniteDark', { y0: PY, z: 9.2 });
  });
  // compass medallion round the sculpture: dark granite rings and an eight-point star
  const MZ = 18.5;
  b.cyl(5.2, 0.012, 'graniteDark', { y0: PY, z: MZ, seg: 48, tier: 'mid' });
  b.cyl(4.9, 0.02, 'mc_bronze', { y0: PY, z: MZ, seg: 48, tier: 'mid' });
  b.cyl(4.6, 0.028, 'mc_pave', { y0: PY, z: MZ, seg: 48, tier: 'mid' });
  for (let i = 0; i < 8; i++) {
    const a = (i / 8) * Math.PI * 2, len = i % 2 ? 2.4 : 4.1;
    const P = (px, py) => [px * Math.cos(a) + py * Math.sin(a), -px * Math.sin(a) + py * Math.cos(a)];
    const star = new THREE.Shape();
    star.moveTo(...P(0, 0)).lineTo(...P(-0.32, 0.9)).lineTo(...P(0, len)).lineTo(...P(0.32, 0.9)).lineTo(...P(0, 0));
    b.extrude(star, 0.01, i % 2 ? 'graniteDark' : 'granite', { y: PY + 0.04, z: MZ, rx: -Math.PI / 2, tier: 'mid' });
  }
  doves(b, 0, MZ);
  // stone benches facing the axis, hedged beds and planting along the sides
  for (const s of [-1, 1]) {
    for (const z of [12.5, 17.5, 22.5]) {
      b.box(0.65, 0.46, 2.6, 'granite', { x: s * 8.4, y0: PY, z });
      b.box(0.5, 0.06, 2.4, 'granite', { x: s * 8.4, y0: PY + 0.46, z, tint: 0xece8e0, tier: 'mid' });
      b.solid(0.65, 0.5, 2.6, { x: s * 8.4, y0: 0, z });
    }
    b.box(5.2, 0.5, 20, lime, { x: s * 18.6, y0: PY, z: 18.5 }); // raised bed kerb
    b.box(4.8, 0.9, 19.6, 'mc_hedge', { x: s * 18.6, y0: PY + 0.1, z: 18.5, tier: 'mid' });
    b.solid(5.2, 1.0, 20, { x: s * 18.6, y0: 0, z: 18.5 });
    for (const z of [10.5, 27]) lantern(b, s * 13.2, z);
  }
}

/** "Free at Last": a granite drum with a bronze trail rising in an arc, fifty doves lifting off it. */
function doves(b, x, z) {
  b.cyl(1.9, 0.55, 'granite', { x, y0: PY, z, seg: 28 });
  b.cyl(1.7, 0.12, 'graniteDark', { x, y0: PY + 0.55, z, seg: 28, tier: 'mid' });
  b.solid(3.6, 1.2, 3.6, { x, y0: 0, z });
  const y0 = PY + 0.67;
  const path = (t) => new THREE.Vector3(x + Math.sin(t * 2.2) * 1.3 * (1 - t * 0.3), y0 + t * 8.2, z - 1.2 + t * 2.4 + Math.sin(t * 3.4) * 0.6);
  const pts = [];
  for (let i = 0; i <= 10; i++) pts.push(path(i / 10));
  b.tube(pts, 0.07, 'mc_bronze', { segments: 40, radial: 8, tier: 'base' });
  b.tube(pts.slice(0, 5), 0.11, 'mc_bronze', { segments: 16, radial: 8, tier: 'mid' }); // thicker root
  b.inTier('mid', () => {
    for (let k = 0; k < 50; k++) {
      const t = 0.08 + (k / 50) * 0.92;
      const p = path(t);
      const a = k * 2.39996; // spiral round the trail
      const r = 0.25 + t * 0.6;
      const px = p.x + Math.cos(a) * r, py = p.y + Math.sin(a * 0.7) * 0.25, pz = p.z + Math.sin(a) * r;
      const s = 0.85 + (k % 3) * 0.1;
      b.at({ x: px, y: py, z: pz, ry: a + Math.PI / 2, rx: -0.35 - t * 0.3, s }, () => {
        b.add(new THREE.SphereGeometry(0.1, 7, 5), 'mc_bronze', { sx: 0.7, sy: 0.6, sz: 1.6, tier: 'mid' });
        b.add(new THREE.SphereGeometry(0.06, 6, 4), 'mc_bronze', { y: 0.05, z: 0.17, tier: 'mid' });
        const flap = 0.3 + ((k * 7) % 5) * 0.12;
        for (const sd of [-1, 1]) b.box(0.26, 0.015, 0.12, 'mc_bronze', { x: sd * 0.15, y: 0.04 + 0.06 * flap, z: -0.02, rz: sd * flap, tier: 'mid' });
        b.box(0.07, 0.012, 0.12, 'mc_bronze', { y: 0.01, z: -0.17, tier: 'mid' });
      });
    }
  });
}

function lantern(b, x, z) {
  b.inTier('mid', () => {
    b.box(0.5, 0.4, 0.5, 'iron', { x, y0: PY, z });
    b.cyl(0.08, 3.6, 'iron', { x, y0: PY + 0.4, z, seg: 8 });
    b.box(0.42, 0.62, 0.42, 'lamp', { x, y0: PY + 4.0, z });
    b.add(new THREE.ConeGeometry(0.36, 0.42, 4), 'iron', { x, y: PY + 4.83, z, ry: Math.PI / 4 });
  });
  b.solid(0.4, 4, 0.4, { x, y0: 0, z });
}

/** The chapel: nave x +-9, front at z 6, east end at z -24; walls 14 m, slate roof rising 9 m. */
function chapel(b, lime) {
  const W = 18, ZF = 6, ZB = -24, H = 14, RH = 9.5;
  const len = ZF - ZB;
  // core mass (inside the walls) and roof
  b.box(W - 1.6, H, len - 1.6, lime, { y0: 0, z: (ZF + ZB) / 2 });
  b.solid(W + 1, H + 4, len, { y0: 0, z: (ZF + ZB) / 2 });
  // roof stops inside the front gable wall (which rises above it with coped edges)
  b.gable(len - 0.2, W + 1.2, RH, 'slate', { y0: H + 0.6, z: (ZF - 0.5 + ZB - 0.3) / 2, ry: Math.PI / 2 });
  b.box(0.35, 0.35, len - 0.8, 'copper', { y0: H + 0.6 + RH - 0.1, z: (ZF + ZB) / 2 - 0.4, tier: 'mid' }); // ridge
  // ---- west front (faces the plaza)
  b.at({ z: ZF, y: 0 }, () => {
    const holes = [
      { x: 0, y: DY, w: 3.4, h: 5.2, arch: 'pointed', door: true },
      { x: 0, y: 6.9, w: 5.8, h: 10.4, arch: 'pointed' },
      { x: -5.6, y: 2.4, w: 1.1, h: 3.2, arch: 'pointed' },
      { x: 5.6, y: 2.4, w: 1.1, h: 3.2, arch: 'pointed' },
    ];
    // one slab for the front and its gable (the great window rises into the gable)
    const front = new THREE.Shape();
    front.moveTo(-W / 2, 0).lineTo(W / 2, 0).lineTo(W / 2, H).lineTo(0, H + RH + 0.9).lineTo(-W / 2, H).lineTo(-W / 2, 0);
    for (const h of holes) front.holes.push(openingPath(h));
    b.extrude(front, 1.0, lime, { curveSegments: 12 });
    b.glaze(holes.filter((h) => !h.door), 'winChurch', { recess: 0.55, aoTop: 0.5, litRatio: 0.7 });
    b.glaze(holes.filter((h) => h.door), 'door', { recess: 0.9 });
    for (const s of [-1, 1]) {
      const ang = Math.atan2(RH + 0.9, W / 2);
      const l = Math.hypot(W / 2, RH + 0.9);
      b.box(l + 0.3, 0.45, 1.2, lime, { x: (s * W) / 4, y: H + (RH + 0.9) / 2 + 0.2, z: -0.4, rz: -s * ang, tint: 0xf4efe6 });
    }
    // portal: stepped pointed archivolts and a gabled hood
    pointedRing(b, 0, DY, 3.4, 5.2, 0.32, lime, 0.18);
    pointedRing(b, 0, DY, 4.1, 5.7, 0.3, lime, 0.12);
    const hood = new THREE.Shape();
    hood.moveTo(-2.9, 0).lineTo(2.9, 0).lineTo(0, 2.3).lineTo(-2.9, 0);
    b.extrude(hood, 0.5, lime, { y: 6.0, z: 0.5, tier: 'mid' });
    // great window: tracery mullions and transom, hood mould
    b.inTier('mid', () => {
      for (const x of [-1.45, 0, 1.45]) b.box(0.16, 7.4, 0.3, lime, { x, y0: 6.9, z: -0.3 });
      b.box(5.8, 0.18, 0.3, lime, { y0: 11.2, z: -0.3 });
      for (const s of [-1, 1]) b.cyl(0.62, 0.2, lime, { x: s * 1.1, y: 15.2, z: -0.3, rx: Math.PI / 2, seg: 14, open: true });
      b.cyl(0.8, 0.2, lime, { y: 16.0, z: -0.3, rx: Math.PI / 2, seg: 16, open: true });
    });
    pointedRing(b, 0, 6.9, 5.8, 10.4, 0.3, lime, 0.16);
    b.aoStrip(5.4, 1.6, { y: 6.9 + 10.4 - 0.2, z: -0.5, k: 0.4 });
    b.stain(W - 3, 3.2, { y: H - 0.2, z: 0.02, k: 0.4 });
    // string course and the base plinth
    b.box(W + 0.4, 0.35, 0.35, lime, { y0: 6.3, z: 0.15, tier: 'mid' });
    b.box(W + 0.4, 0.7, 0.3, lime, { y0: 0, z: 0.12, tint: 0xd8d0c0 });
  });
  // octagonal turrets at the front corners, with pinnacles
  for (const s of [-1, 1]) {
    const x = s * (W / 2 + 0.3), z = ZF + 0.1;
    b.cyl(1.35, 17.5, lime, { x, y0: 0, z, seg: 8 });
    b.cyl(1.5, 0.45, lime, { x, y0: 6.3, z, seg: 8, tier: 'mid' });
    b.cyl(1.55, 0.5, lime, { x, y0: 17.5, z, seg: 8 });
    // open lantern stage: eight slim shafts under a cap
    b.inTier('mid', () => {
      for (let i = 0; i < 8; i++) {
        const a = ((i + 0.5) / 8) * Math.PI * 2;
        b.box(0.3, 2.6, 0.3, lime, { x: x + Math.sin(a) * 1.1, y0: 18, z: z + Math.cos(a) * 1.1, ry: a });
      }
    });
    b.cyl(0.85, 2.6, 'glassDark', { x, y0: 18, z, seg: 8, tier: 'mid' });
    b.cyl(1.4, 0.4, lime, { x, y0: 20.6, z, seg: 8 });
    b.cyl(1.2, 5.2, lime, { x, y0: 21.0, z, seg: 8, r2: 0.05 });
    b.sphere(0.2, lime, { x, y: 26.3, z, tier: 'mid' });
    for (const k of [0, 1]) b.cyl(0.08, 3.4, lime, { x: x + (k ? 0.75 : -0.75) * s, y0: 17.9, z: z + 0.9, seg: 6, r2: 0.01, tier: 'near' });
    b.collider(x, 9, z, 1.4, 9, 1.4);
  }
  // ---- side walls: five bays of tall pointed windows between stepped buttresses
  for (const s of [-1, 1]) {
    b.at({ x: s * (W / 2), z: (ZF + ZB) / 2, ry: s * Math.PI / 2 }, () => {
      const holes = [];
      for (let i = 0; i < 5; i++) holes.push({ x: -12 + i * 6, y: 3.4, w: 2.5, h: 8.2, arch: 'pointed' });
      b.wall(len, H, 0.8, holes, lime);
      b.glaze(holes, 'winChurch', { recess: 0.45, aoTop: 0.5, litRatio: 0.7 });
      for (const hl of holes) {
        pointedRing(b, hl.x, hl.y, hl.w, hl.h, 0.22, lime, 0.12);
        b.box(0.14, 5.6, 0.2, lime, { x: hl.x, y0: hl.y, z: -0.25, tier: 'mid' });
        b.stain(hl.w + 0.4, 2.6, { x: hl.x, y: hl.y - 0.1, z: 0.02, k: 0.3 });
      }
      for (let i = 0; i <= 5; i++) {
        const x = -15 + i * 6;
        if (Math.abs(x) > len / 2 - 0.6) continue;
        buttress(b, lime, x, H);
      }
      // parapet with a moulded coping along the eaves
      b.box(len, 0.9, 0.5, lime, { y0: H, z: 0.05 });
      b.box(len + 0.2, 0.18, 0.7, lime, { y0: H + 0.9, z: 0.05, tint: 0xf3eee4, tier: 'mid' });
      b.aoStrip(len - 1, 1.6, { y: H, z: 0.02, k: 0.35 });
      b.box(len, 0.7, 0.3, lime, { y0: 0, z: 0.12, tint: 0xd8d0c0 });
    });
  }
  // ---- east end: blind wall with a rose window
  b.at({ z: ZB, ry: Math.PI }, () => {
    const holes = [{ x: 0, y: 6, w: 5, h: 7.5, arch: 'pointed' }];
    b.wall(W, H, 0.9, holes, lime);
    b.glaze(holes, 'winChurch', { recess: 0.45, litRatio: 0.7 });
    const gab = new THREE.Shape();
    gab.moveTo(-W / 2, 0).lineTo(W / 2, 0).lineTo(0, RH + 0.6).lineTo(-W / 2, 0);
    b.extrude(gab, 0.9, lime, { y: H });
  });
  // three granite steps up to the portal
  for (let i = 0; i < 3; i++) {
    const d = 3.0 - i * 0.9;
    b.box(8 - i * 0.8, PY + 0.17 * (i + 1), d, 'granite', { y0: 0, z: ZF + d / 2 });
  }
}

/** Two-storey Gothic cloister wing between the chapel and the neighbouring hall (side s). */
function cloisterWing(b, lime, s) {
  const x0 = 11.2, x1 = 22, ZF = 3.5, ZB = -16, H = 10.2;
  const w = x1 - x0, cx = s * (x0 + w / 2);
  b.box(w, H, ZF - 3.0 - ZB, lime, { x: cx, y0: 0, z: (ZF - 3.0 + ZB) / 2 }); // core behind the cloister walk
  b.solid(w, H + 1, ZF - ZB, { x: cx, y0: 0, z: (ZF + ZB) / 2 });
  b.box(w + 0.2, 0.6, ZF - ZB, 'slate', { x: cx, y0: H, z: (ZF + ZB) / 2, tint: 0x9aa0a6 });
  b.at({ x: cx, z: ZF }, () => {
    const holes = [];
    // ground floor: an open three-bay arcade (the cloister walk); upper floor: paired lancets
    for (const x of [-3.4, 0, 3.4]) holes.push({ x, y: PY, w: 2.6, h: 4.2, arch: 'pointed', open: true, door: true });
    for (const x of [-3.4, 0, 3.4]) for (const dx of [-0.55, 0.55]) holes.push({ x: x + dx, y: 6.0, w: 0.85, h: 2.6, arch: 'pointed' });
    b.wall(w, H, 0.8, holes, lime);
    b.glaze(holes.filter((h) => !h.open), 'winChurch', { recess: 0.35, litRatio: 0.5 });
    b.box(w - 1.2, 4.4, 0.2, lime, { y0: 0, z: -2.9, tint: 0xb8b0a2 }); // back wall of the walk
    b.box(w - 1.2, 0.2, 2.2, lime, { y0: 4.5, z: -1.8, tint: 0xa9a294 }); // walk ceiling
    b.aoStrip(w - 1.2, 2.2, { y: 4.5, z: -2.78, k: 0.55 });
    for (const x of [-3.4, 0, 3.4]) pointedRing(b, x, PY, 2.6, 4.2, 0.2, lime, 0.1);
    // crenellated parapet and string course
    b.box(w, 0.3, 0.35, lime, { y0: 5.2, z: 0.15, tier: 'mid' });
    b.box(w + 0.2, 1.0, 0.5, lime, { y0: H, z: -0.1 });
    b.inTier('mid', () => {
      for (let x = -w / 2 + 0.45; x < w / 2; x += 1.3) b.box(0.65, 0.55, 0.5, lime, { x, y0: H + 1.0, z: -0.1 });
    });
    b.stain(w - 1, 2.4, { y: H, z: 0.02, k: 0.4 });
  });
  b.box(1.0, H + 1.8, 1.0, lime, { x: s * (x1 - 0.4), y0: 0, z: ZF + 0.25 });
  b.add(new THREE.ConeGeometry(0.5, 1.6, 4), lime, { x: s * (x1 - 0.4), y: H + 2.6, z: ZF + 0.25, ry: Math.PI / 4, tier: 'mid' });
}

function buttress(b, lime, x, H) {
  b.box(1.0, H * 0.55, 1.5, lime, { x, y0: 0, z: 0.75 });
  b.box(0.85, H * 0.45, 1.0, lime, { x, y0: H * 0.55, z: 0.5 });
  const wedge = new THREE.Shape();
  wedge.moveTo(0, 0).lineTo(1.5, 0).lineTo(0, 1.1).lineTo(0, 0);
  b.extrude(wedge, 1.0, lime, { x: x + 0.5, y: H * 0.55, z: 0, ry: -Math.PI / 2, tier: 'mid' });
  b.add(new THREE.ConeGeometry(0.42, 2.4, 4), lime, { x, y: H + 1.9, z: 0.45, ry: Math.PI / 4, tier: 'mid' });
  b.box(0.7, 0.9, 0.7, lime, { x, y0: H, z: 0.45, tier: 'mid' });
}

/** Moulded band round a pointed opening (o.w wide, o.h tall from y), standing proud by `proud`. */
function pointedRing(b, x, y, w, h, wd, mat, proud) {
  const outer = { x: 0, y: 0, w: w + wd * 2, h: h + wd * 1.2, arch: 'pointed' };
  const r = outer.w * 0.8, rise = Math.sqrt(r * r - (outer.w / 2) ** 2);
  const ri = w * 0.8, risei = Math.sqrt(ri * ri - (w / 2) ** 2);
  const s = new THREE.Shape();
  const ys = outer.h - rise, ysi = h - risei;
  const a = Math.acos((r - outer.w / 2) / r), ai = Math.acos((ri - w / 2) / ri);
  s.moveTo(outer.w / 2, ys);
  s.absarc(outer.w / 2 - r, ys, r, 0, a, false);
  s.absarc(-outer.w / 2 + r, ys, r, Math.PI - a, Math.PI, false);
  s.lineTo(-w / 2, ysi);
  s.absarc(-w / 2 + ri, ysi, ri, Math.PI, Math.PI - ai, true);
  s.absarc(w / 2 - ri, ysi, ri, ai, 0, true);
  s.lineTo(outer.w / 2, ys);
  b.extrude(s, 0.22, mat, { x, y, z: proud, tier: 'mid' });
}
