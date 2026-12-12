import * as THREE from 'three';
import { openingPath } from './kit.js';
import { carvedTextMaps } from './textures.js';
import { lampPost } from './lamps.js';
import { hedge, bench } from './furniture.js';
import { sashWindow, windowMaterials } from './glass.js';

// Museum of Fine Arts (Huntington Ave). Beaux-Arts in pale grey granite, two tall storeys: long
// wings with a giant pilaster order over a rusticated ground floor (deep-set sash windows in
// moulded segmental surrounds with keystones), artists' names carved in the frieze, a central
// pavilion with a six-column Ionic portico on a podium under a full entablature (the museum's name
// in the frieze) and a pediment, a ribbed copper dome on a windowed drum with an open lantern, glazed
// gallery monitors on the roof, and on the Fenway side the long Ionic colonnade. The forecourt on
// the avenue has lawns, a granite walk and a round planted bed with a granite urn. Local +z = the
// avenue (south-east), +x along it.

const PY = 0.16; // forecourt paving top
const POD = 2.2; // portico podium top
const NAMES_W = ['PHIDIAS', 'PRAXITELES', 'APELLES', 'GIOTTO', 'MASACCIO', 'DONATELLO', 'LEONARDO'];
const NAMES_E = ['RAPHAEL', 'TITIAN', 'DVRER', 'RVBENS', 'REMBRANDT', 'VELASQVEZ', 'TVRNER'];

export default function build(b) {
  const L = b.lib;
  const flood = { color: 0xffe6c4, intensity: 1.0, y0: 0, y1: 24, top: 0.3 };
  // own granite walling: long tall courses, fine joints, speckle, per-block tone
  const gran = L.define('mfa_granite', { proc: 'stone', stone: 'mfa', scale: 6.0, color: 0xffffff, rough: 0.9, grime: 0.34, soilY: PY, soilH: 3, splash: 0.75, splashH: 1.1, macro: 0.18, blockVar: 0.06, blockHue: 0.012, sat: 0.8, flood });
  L.define('mfa_bronze', { color: 0x352d22, metal: 0.8, rough: 0.4, noise: 1.0, macro: 0.12, envBoost: 1.3, patina: { color: 0x5b927d, amount: 0.65 } });
  L.define('mfa_pave', { pbr: 'granite_tile_04', scale: 3.0, color: 0xd5d0c7, rough: 0.85, macro: 0.15, grime: 0.12 });
  L.define('mfa_lawn', { pbr: 'leafy_grass', scale: 3.5, color: 0xa7b88f, rough: 0.95, macro: 0.3 });
  L.define('mfa_hedge', { pbr: 'leafy_grass', scale: 1.3, color: 0x5f7a4c, rough: 0.95, macro: 0.3 });
  L.define('mfa_soil', { color: 0x3b2f25, rough: 1, macro: 0.25 });
  L.define('mfa_niche', { color: 0x8a8781, rough: 0.95, macro: 0.1 });
  L.define('mfa_door', { pbr: 'wood_planks', scale: 2.2, color: 0x5e4630, rough: 0.6, macro: 0.08 });
  L.define('mfa_bloomA', { color: 0xb8364a, rough: 0.85, macro: 0.25 });
  L.define('mfa_bloomB', { color: 0xe0b23c, rough: 0.85, macro: 0.25 });
  L.define('mfa_drumGlass', { color: 0x1b1d1f, rough: 0.28, metal: 0.25, envBoost: 0.45, macro: 0 });
  L.define('mfa_sky', { color: 0x2b3236, rough: 0.32, metal: 0.35, envBoost: 0.4, macro: 0.05 }); // wired skylight glass, dulled
  L.define('mfa_lead', { color: 0x74787b, rough: 0.6, metal: 0.3, macro: 0.08 });
  // the vestibule seen through the glazed bronze doors: warm, lit by day as well
  const vest = vestibuleTex();
  L.define('mfa_vest', { mapTex: vest, emissiveMap: vest, emissive: 0xffffff, emIntensity: 1.0, emDay: 0.55, color: 0xffffff, rough: 0.12, metal: 0.1, envBoost: 0.7, uv: 'keep', vertexColors: false, macro: 0, skyGlass: true, skyF0: 0.05 });
  L.define('mfa_rib', { color: 0xffffff, map: 'patina', rough: 0.55, metal: 0.2, scale: 3, macro: 0.1 });
  const ink = { base: '#cfccc6', ink: '#7f7a72', fill: 0.86 };
  for (const [nm, list] of [['mfa_namesW', NAMES_W], ['mfa_namesE', NAMES_E]]) {
    const t = carvedTextMaps(list, { w: 4096, h: 100, ...ink });
    L.define(nm, { mapTex: t.map, normalTex: t.normalMap, normalScale: 2.2, uv: 'keep', color: 0xffffff, rough: 0.85, macro: 0.1, grime: 0.3, flood });
  }
  // the memorial die's bronze tablets: raised letters on a dark bronze ground
  const plaque = carvedTextMaps(['MCMIX'], { w: 512, h: 200, base: '#4a3d2c', ink: '#8a7448', fill: 0.72 });
  L.define('mfa_plaque', { mapTex: plaque.map, normalTex: plaque.normalMap, normalScale: -1.6, uv: 'keep', color: 0xffffff, metal: 0.65, rough: 0.42, envBoost: 1.3, macro: 0.06 });
  const title = carvedTextMaps(['MVSEVM OF FINE ARTS'], { w: 2048, h: 120, ...ink, fill: 0.9 });
  L.define('mfa_title', { mapTex: title.map, normalTex: title.normalMap, normalScale: 2.4, uv: 'keep', color: 0xffffff, rough: 0.85, macro: 0.1, grime: 0.25, flood });
  windowMaterials(L);

  wings(b, gran);
  pavilion(b, gran);
  fenwayColonnade(b, gran);
  forecourt(b, gran);
  return { lod: { near: 150, mid: 900, cull: 4200 } };
}

/** Main block x +-56, z -24..+6, 20 m; side and front wings with pilasters, roof monitors. */
function wings(b, gran) {
  const X = 56, ZF = 6, ZB = -24, H = 20;
  b.box(X * 2 - 1.8, H, ZF - ZB - 1.8, gran, { y0: 0, z: (ZF + ZB) / 2 });
  b.solid(X * 2, H + 2, ZF - ZB, { y0: 0, z: (ZF + ZB) / 2 });
  b.box(X * 2 - 2, 0.4, ZF - ZB - 2, 'concrete', { y0: H, z: (ZF + ZB) / 2, tint: 0x9a9a98 });
  // gallery skylights: low hipped lanterns of dark wired glass in lead-grey glazing bars on a short
  // granite upstand, set back behind the attic so from the avenue at most a dark roof edge shows
  // over the coping (never a sky-coloured slab)
  const SH = 1.5, SD = 7.4, th = Math.atan2(SH, SD / 2), sl = Math.hypot(SD / 2, SH);
  for (const s of [-1, 1]) {
    for (const z of [-15, -3]) {
      b.box(30, 0.6, 7, gran, { x: s * 35, y0: H + 0.4, z });
      b.box(30.5, 0.1, 7.5, 'mfa_lead', { x: s * 35, y0: H + 0.98, z });
      b.hip(30.4, SD, SH, 'mfa_sky', { x: s * 35, y0: H + 1.05, z, tier: 'mid' });
      b.inTier('mid', () => {
        b.cyl(0.09, 30.4 - SD + 0.2, 'mfa_lead', { x: s * 35, y: H + 1.05 + SH, z, rz: Math.PI / 2, seg: 6 });
        for (let x = -13.5; x <= 13.51; x += 1.5) {
          for (const sz of [-1, 1]) b.box(0.07, 0.06, sl, 'mfa_lead', { x: s * 35 + x, y: H + 1.05 + SH / 2 + 0.03, z: z + (sz * SD) / 4, rx: sz * th });
        }
      });
    }
  }
  // front wings (either side of the pavilion): rusticated ground floor with tall windows, a giant
  // order of pilasters framing blind gallery panels above, names in the frieze, cornice and attic
  for (const s of [-1, 1]) {
    const w = X - 14, cx = s * (14 + w / 2);
    b.at({ x: cx, z: ZF }, () => facadeBay(b, gran, w, H, 7, s < 0 ? 'mfa_namesW' : 'mfa_namesE'));
  }
  // short end faces and the long sides: same order, fewer openings
  for (const s of [-1, 1]) {
    b.at({ x: s * X, z: (ZF + ZB) / 2, ry: s * Math.PI / 2 }, () => facadeBay(b, gran, ZF - ZB, H, 5, null));
  }
  // continuous cornice (bed mould, corona, cymatium) and attic coping round the whole block
  b.ring(X * 2, ZF - ZB, [[0, 0], [0.2, 0.15], [0.35, 0.3], [0.5, 0.42], [1.0, 0.5], [1.0, 0.92], [1.12, 1.02], [1.12, 1.12], [0.2, 1.2]], gran, { y: H - 1.4, z: (ZF + ZB) / 2 });
  b.ring(X * 2, ZF - ZB, [[0, 0], [0, 1.1], [0.15, 1.25]], gran, { y: H - 0.25, z: (ZF + ZB) / 2, caps: 'none' });
  // dentil course under the corona on the avenue front
  b.inTier('near', () => {
    for (const s of [-1, 1]) {
      for (let x = 14.4; x < X - 0.2; x += 0.5) b.box(0.24, 0.22, 0.28, gran, { x: s * x, y0: H - 1.08, z: ZF + 0.45 });
    }
  });
}

/** One run of facade (width w, facing +z): n bays. names: carved-names material for the frieze. */
function facadeBay(b, gran, w, H, n, names) {
  const bay = w / n;
  const xs = Array.from({ length: n }, (_, i) => -w / 2 + bay * (i + 0.5));
  const holes = xs.map((x) => ({ x, y: 1.6, w: 2.0, h: 4.6, arch: 'seg' }));
  // piano nobile: a round-headed window in every bay between the giant pilasters
  const upper = xs.map((x) => ({ x, y: 10.0, w: 2.1, h: 4.5, arch: true }));
  b.wall(w, H - 1.4, 0.9, [...holes, ...upper], gran);
  for (const hl of holes) {
    sashWindow(b, hl, openingPath, { recess: 0.66, cols: 2, rows: 3, aoTop: 0.55 });
    segSurround(b, gran, hl);
  }
  for (const hl of upper) {
    sashWindow(b, hl, openingPath, { recess: 0.62, cols: 2, rows: 3, aoTop: 0.5, sillH: 1.0 });
    upperSurround(b, gran, hl);
  }
  // rustication: channelled courses on the ground storey
  // (broken at the window surrounds so the joints never cross them)
  b.inTier('mid', () => {
    for (let y = 0.9; y < 7.2; y += 0.9) {
      if (y < 1.2 || y > 6.9) {
        b.box(w, 0.07, 0.08, 'graniteDark', { y0: y, z: 0.03, tint: 0x8f8d88 });
        continue;
      }
      for (let i = 0; i <= n; i++) {
        const xa = i === 0 ? -w / 2 : xs[i - 1] + 1.45, xb = i === n ? w / 2 : xs[i] - 1.45;
        if (xb - xa > 0.05) b.box(xb - xa, 0.07, 0.08, 'graniteDark', { x: (xa + xb) / 2, y0: y, z: 0.03, tint: 0x8f8d88 });
      }
    }
  });
  b.box(w + 0.2, 0.6, 0.4, gran, { y0: 7.2, z: 0.18 }); // sill course
  b.box(w + 0.1, 0.7, 0.35, gran, { y0: 0, z: 0.16, tint: 0xc4c2bc }); // base
  // giant order: pilasters at bay edges, recessed blind panels with a raised frame between
  for (let i = 0; i <= n; i++) {
    const x = -w / 2 + bay * i;
    const e = i === 0 || i === n ? 0.6 : 0;
    const px = x + (i === 0 ? e / 2 : i === n ? -e / 2 : 0);
    b.box(1.1 + e, H - 1.4 - 7.8, 0.32, gran, { x: px, y0: 7.8, z: 0.16 });
    b.inTier('mid', () => {
      b.box(1.4 + e, 0.5, 0.5, gran, { x: px, y0: H - 1.9, z: 0.24 }); // capital block
      b.box(1.5 + e, 0.12, 0.56, gran, { x: px, y0: H - 1.52, z: 0.26 }); // abacus
      for (const vx of [-1, 1]) b.cyl(0.13, 0.42, gran, { x: px + vx * (0.42 + e / 2), y: H - 1.65, z: 0.5, rx: Math.PI / 2, seg: 10 }); // volutes
      b.box(1.3 + e, 0.35, 0.42, gran, { x: px, y0: 7.8, z: 0.2 }); // base
    });
  }

  // frieze: names between the capitals (one per bay)
  if (names) {
    xs.forEach((x, i) => b.quad(bay - 1.7, 0.86, names, { x, y: 17.1, z: 0.015, uvRect: [i / n, 0, (i + 1) / n, 1], tier: 'mid' }));
    // each name on a sunk tablet: a moulded frame standing proud of the frieze
    b.inTier('mid', () => {
      for (const x of xs) {
        for (const y of [16.6, 17.52]) b.box(bay - 1.5, 0.1, 0.12, gran, { x, y0: y, z: 0.06, tint: 0xf0eee9 });
        for (const sx of [-1, 1]) b.box(0.1, 1.02, 0.12, gran, { x: x + (sx * (bay - 1.6)) / 2, y0: 16.6, z: 0.06, tint: 0xf0eee9 });
      }
    });
  }
  b.box(w, 0.16, 0.2, gran, { y0: 16.45, z: 0.08, tier: 'mid' }); // architrave fillet
  b.aoStrip(w, 1.2, { y: H - 1.4, z: 0.02, k: 0.45 });
  for (const x of xs) b.stain(bay - 1.2, 3.3, { x, y: H - 1.5, z: 0.02, k: 0.55 });
  // wash-down from the sill course over the rusticated piers between the ground-floor windows
  for (let i = 0; i <= n; i++) {
    const x = -w / 2 + bay * i, sw = bay - 3.1;
    if (sw > 0.3) b.stain(sw, 3.4, { x: x + (i === 0 ? sw / 2 : i === n ? -sw / 2 : 0), y: 7.18, z: 0.12, k: 0.45 });
  }
}

/** Moulded segmental architrave round a 'seg' opening, a projecting keystone, and a sill on brackets. */
function segSurround(b, gran, hl) {
  const t = 0.3;
  const rise = hl.w * 0.18;
  const r = (hl.w * hl.w) / (8 * rise) + rise / 2;
  const y1 = hl.y + hl.h, cy = y1 - r;
  const x0 = hl.x - hl.w / 2, x1 = hl.x + hl.w / 2;
  const yo = cy + Math.sqrt((r + t) ** 2 - (hl.w / 2 + t) ** 2), yi = y1 - rise;
  const aO = Math.atan2(yo - cy, hl.w / 2 + t), aI = Math.atan2(yi - cy, hl.w / 2);
  const s = new THREE.Shape();
  s.moveTo(x1 + t, hl.y);
  s.lineTo(x1 + t, yo);
  s.absarc(hl.x, cy, r + t, aO, Math.PI - aO, false);
  s.lineTo(x0 - t, hl.y);
  s.lineTo(x0, hl.y);
  s.lineTo(x0, yi);
  s.absarc(hl.x, cy, r, Math.PI - aI, aI, true);
  s.lineTo(x1, hl.y);
  s.lineTo(x1 + t, hl.y);
  b.inTier('mid', () => {
    b.extrude(s, 0.16, gran, { z: 0.16, curveSegments: 12 });
    // keystone (tapered), sill and brackets
    const k = new THREE.Shape();
    k.moveTo(-0.2, 0).lineTo(0.2, 0).lineTo(0.3, 0.85).lineTo(-0.3, 0.85).lineTo(-0.2, 0);
    b.extrude(k, 0.34, gran, { x: hl.x, y: y1 - 0.12, z: 0.3 });
    b.box(hl.w + 0.8, 0.16, 0.38, gran, { x: hl.x, y0: hl.y - 0.16, z: 0.17 });
    for (const sd of [-1, 1]) b.box(0.24, 0.34, 0.26, gran, { x: hl.x + sd * (hl.w / 2 + 0.1), y0: hl.y - 0.5, z: 0.12 });
  });
}

/** Central pavilion: x +-14, to z 8.6, 23 m; six Ionic columns in antis on a podium, dome behind. */
function pavilion(b, gran) {
  const X = 14, ZF = 8.6, ZB = -8, H = 23;
  const ZW = ZF - 2.4; // portico back wall
  b.box(X * 2 - 0.8, H, ZW - 0.6 - ZB, gran, { y0: 0, z: (ZW - 0.6 + ZB) / 2 });
  b.solid(X * 2, H, ZW - ZB, { y0: 0, z: (ZW + ZB) / 2 });
  b.box(20, H - (POD + 12), ZF - ZW, gran, { y0: POD + 12, z: (ZF + ZW) / 2 }); // mass over the portico
  // flanking piers of the pavilion front (solid granite, slightly proud) with framed niches
  for (const s of [-1, 1]) {
    b.box(3.6, H, 5.2, gran, { x: s * (X - 1.8), y0: 0, z: ZW - 0.6 + 2.6 });
    b.solid(3.6, H, 5.2, { x: s * (X - 1.8), y0: 0, z: ZW - 0.6 + 2.6 });
    b.at({ x: s * (X - 1.8), z: ZW + 4.6 }, () => {
      const niche = { x: 0, y: 6.0, w: 1.7, h: 4.6, arch: true };
      b.pane(openingPath(niche, true), 'mfa_niche', { z: -0.01, tier: 'mid' });
      b.aoShape('band', 1.7, 4.6, { y: 6.0 + 2.3, z: 0.0, k: 0.5 });
      // a vase on a bracket in the niche (the niche reads as a recess, not a painted arch)
      b.box(1.1, 0.22, 0.55, gran, { y0: 6.0, z: 0.26 });
      b.lathe([[0, 0], [0.24, 0], [0.24, 0.1], [0.14, 0.18], [0.12, 0.3], [0.3, 0.6], [0.36, 0.95], [0.3, 1.12], [0.32, 1.2], [0, 1.22]], gran, { y: 6.22, z: 0.28, seg: 16 });
      const ring = new THREE.Shape();
      ring.absarc(0, 6.0 + 4.6 - 0.85, 1.1, 0, Math.PI, false);
      ring.lineTo(-0.85, 6.0 + 4.6 - 0.85);
      ring.absarc(0, 6.0 + 4.6 - 0.85, 0.85, Math.PI, 0, true);
      ring.lineTo(1.1, 6.0 + 4.6 - 0.85);
      b.extrude(ring, 0.14, gran, { z: 0.14, tier: 'mid' });
      for (const sd of [-1, 1]) b.box(0.25, 3.75, 0.14, gran, { x: sd * 0.975, y0: 6.0, z: 0.07, tier: 'mid' });
      b.box(2.3, 0.2, 0.3, gran, { y0: 5.8, z: 0.15, tier: 'mid' });
      b.aoStrip(1.7, 1.4, { y: 10.6, z: 0.01, k: 0.5 });
    });
  }
  // podium and steps
  b.box(X * 2 - 1, POD, ZF + 5.1 - ZW, gran, { y0: 0, z: (ZF + 5.1 + ZW) / 2 });
  b.solid(X * 2 - 1, POD, ZF + 5.1 - ZW, { y0: 0, z: (ZF + 5.1 + ZW) / 2 });
  const nSteps = 8, run = 0.62;
  for (let i = 0; i < nSteps; i++) {
    const h = PY + ((POD - PY) * (i + 1)) / (nSteps + 1);
    const z0 = ZF + 5.1 + (nSteps - 1 - i) * run;
    b.box(22, h, run + 0.02, gran, { y0: 0, z: z0 + run / 2, tint: 0xf0eee9 });
    b.box(22, 0.05, 0.06, 'graniteDark', { y0: h - 0.05, z: z0 + run + 0.01, tint: 0x9c9a95, tier: 'near' }); // nosing shadow line
    b.solid(22, h, run, { y0: 0, z: z0 + run / 2 });
  }
  for (const s of [-1, 1]) {
    const zc = ZF + 5.1 + (nSteps * run) / 2, ze = ZF + 5.1 + nSteps * run;
    b.box(1.6, POD + 0.5, nSteps * run + 0.6, gran, { x: s * 11.8, y0: 0, z: zc }); // cheek walls
    b.box(1.8, 0.16, nSteps * run + 0.8, gran, { x: s * 11.8, y0: POD + 0.5, z: zc, tint: 0xf2f0eb, tier: 'mid' }); // coping
    // a stone urn on a die at the foot of each cheek wall; a lantern stands on the cheek's line just
    // clear of its end, flanking the foot of the steps
    b.box(1.3, 0.5, 1.3, gran, { x: s * 11.8, y0: POD + 0.66, z: ze - 0.4 });
    b.lathe([[0, 0], [0.34, 0], [0.34, 0.12], [0.22, 0.2], [0.17, 0.34], [0.3, 0.52], [0.44, 0.8], [0.46, 0.92], [0.38, 1.02], [0.42, 1.08], [0.42, 1.14], [0, 1.16]], gran, { x: s * 11.8, y: POD + 1.16, z: ze - 0.4, seg: 20 });
    lampPost(b, s * 11.8, PY, ze + 1.0);
    b.aoGround(nSteps * run + 0.6, 0.8, { x: s * 12.6, y: PY, z: zc, ry: (s * Math.PI) / 2, k: 0.45 });
    b.aoGround(1.6, 0.8, { x: s * 11.8, y: PY, z: ze + 0.3, k: 0.45 });
  }
  b.aoGround(22, 0.6, { y: PY, z: ZF + 5.1 + nSteps * run, k: 0.35 });
  // portico: entrance wall with three doors (windows over), six Ionic columns, entablature, pediment
  b.at({ z: ZW }, () => {
    const doors = [-4.2, 0, 4.2].map((x) => ({ x, y: POD, w: 2.5, h: 6.2, door: true }));
    const wins = [-4.2, 0, 4.2].map((x) => ({ x, y: POD + 7.4, w: 2.4, h: 3.2, arch: true }));
    b.wall(20, H, 0.8, [...doors, ...wins], gran);
    for (const hl of doors) museumDoor(b, hl, -0.5);
    for (const hl of wins) sashWindow(b, hl, openingPath, { recess: 0.5, cols: 3, rows: 2 });
    for (const x of [-4.2, 0, 4.2]) {
      b.box(3.2, 0.5, 0.4, gran, { x, y0: POD + 6.3, z: 0.2, tier: 'mid' }); // door cornices
      for (const sd of [-1, 1]) b.box(0.3, 6.3, 0.16, gran, { x: x + sd * 1.4, y0: POD, z: 0.08, tier: 'mid' }); // architraves
    }
    b.aoStrip(20, 4.5, { y: POD + 12.3, z: 0.02, k: 0.6 });
  });
  b.box(20, 0.3, 3.4, gran, { y0: POD + 12.0, z: ZF - 0.7, tint: 0xb8b6b0 }); // portico ceiling
  b.colonnade(6, -7.5, 7.5, ZF + 1.3, POD, 12, 0.72, gran, { order: 'ionic', deep: true });
  for (let i = 0; i < 6; i++) b.aoShape('blob', 2.6, 2.6, { x: -7.5 + i * 3, y: POD + 0.012, z: ZF + 1.3, rx: -Math.PI / 2, k: 0.55 });
  const eY = POD + 12;
  // architrave in three fasciae, frieze with the museum's name, cornice with dentils and modillions
  b.box(21.0, 0.38, 4.5, gran, { y0: eY, z: ZF - 0.15 });
  b.box(21.1, 0.4, 4.6, gran, { y0: eY + 0.38, z: ZF - 0.1 });
  b.box(21.2, 0.42, 4.7, gran, { y0: eY + 0.78, z: ZF - 0.05 });
  b.box(21.3, 0.12, 4.82, gran, { y0: eY + 1.2, z: ZF - 0.04, tint: 0xeceae5 });
  b.box(21.2, 1.35, 4.5, gran, { y0: eY + 1.32, z: ZF - 0.15 }); // frieze
  b.quad(16.2, 0.95, 'mfa_title', { y: eY + 2.0, z: ZF + 2.105, tier: 'mid' });
  b.box(21.6, 0.28, 4.9, gran, { y0: eY + 2.67, z: ZF - 0.05 }); // bed mould
  b.box(22.6, 0.6, 5.7, gran, { y0: eY + 2.95, z: ZF + 0.2, tint: 0xeceae5 }); // corona
  b.box(22.8, 0.18, 5.85, gran, { y0: eY + 3.55, z: ZF + 0.22 }); // cymatium
  b.inTier('near', () => {
    for (let x = -10.6; x <= 10.61; x += 0.45) b.box(0.2, 0.24, 0.22, gran, { x, y0: eY + 2.71, z: ZF + 2.4 });
    for (let x = -10.5; x <= 10.51; x += 1.5) b.box(0.32, 0.26, 0.7, gran, { x, y0: eY + 2.95 - 0.02, z: ZF + 2.7 });
  });
  b.aoStrip(21.4, 1.0, { y: eY, z: ZF + 2.11, k: 0.5 });
  b.aoStrip(21.6, 0.8, { y: eY + 2.95, z: ZF + 2.47, k: 0.45 });
  // pediment: recessed tympanum with a carved wreath, raking cornices, acroteria
  const pY = eY + 3.73, PH = 3.9, PW = 22.8;
  const tri = new THREE.Shape();
  tri.moveTo(-PW / 2 + 0.6, 0).lineTo(PW / 2 - 0.6, 0).lineTo(0, PH - 0.5).lineTo(-PW / 2 + 0.6, 0);
  b.extrude(tri, 2.0, gran, { y: pY, z: ZF + 2.4 });
  const ang = Math.atan2(PH, PW / 2), rl = Math.hypot(PW / 2, PH);
  for (const s of [-1, 1]) {
    b.box(rl + 0.4, 0.62, 1.1, gran, { x: (s * PW) / 4, y: pY + PH / 2 + 0.12, z: ZF + 2.4, rz: -s * ang, tint: 0xeceae5 });
    b.box(rl + 0.4, 0.2, 0.9, gran, { x: (s * PW) / 4, y: pY + PH / 2 - 0.3, z: ZF + 2.55, rz: -s * ang, tier: 'mid' });
    b.box(0.9, 0.9, 0.9, gran, { x: s * (PW / 2 - 0.4), y0: pY + 0.1, z: ZF + 2.2, tier: 'mid' }); // end acroteria
  }
  b.box(0.8, 1.2, 0.8, gran, { y0: pY + PH - 0.1, z: ZF + 2.1, tier: 'mid' }); // apex acroterion
  b.inTier('mid', () => {
    b.add(new THREE.TorusGeometry(1.05, 0.2, 8, 28), gran, { y: pY + 1.6, z: ZF + 2.5 });
    b.cyl(0.7, 0.18, gran, { y: pY + 1.6, z: ZF + 2.45, rx: Math.PI / 2, seg: 20 });
    for (const s of [-1, 1]) {
      const pts = [];
      for (let i = 0; i <= 8; i++) {
        const t = i / 8;
        pts.push(new THREE.Vector3(s * (1.2 + t * 4.6), pY + 1.4 - Math.sin(t * Math.PI) * 0.55 + t * 0.15, ZF + 2.48));
      }
      b.tube(pts, 0.13, gran, { segments: 16, radial: 5 });
    }
  });
  b.aoStrip(PW - 1.4, 1.6, { y: pY + PH - 0.6, z: ZF + 2.42, k: 0.35 });
  b.box(20, H - eY - 3.0, 1.4, gran, { y0: eY + 3.0, z: ZF + 0.9 }); // attic behind the pediment
  // the pavilion roof reads as an attic round the rotunda's base, not a bare block: cornice and
  // balustrade on three sides, urns on the front corners, a stepped circular base for the drum
  b.ring(X * 2 - 0.8, ZW - 0.6 - ZB, [[0, 0], [0.25, 0.2], [0.45, 0.55], [0.45, 0.75], [0, 0.85]], gran, { y: H - 0.85, z: (ZW - 0.6 + ZB) / 2 });
  b.balustrade(19, 1.05, gran, { y0: H, z: ZF + 1.25 }); // on the attic over the pediment
  for (const s of [-1, 1]) {
    b.balustrade(ZW - ZB - 1.8, 1.05, gran, { x: s * (X - 0.75), y0: H, z: (ZW - 0.6 + ZB) / 2 - 0.2, ry: Math.PI / 2 });
    for (const [ux, uz] of [[10.1, ZF + 1.25], [X - 0.75, ZW - 1.0]]) {
      b.box(1.0, 1.25, 1.0, gran, { x: s * ux, y0: H, z: uz });
      b.lathe([[0, 0], [0.3, 0], [0.3, 0.1], [0.18, 0.18], [0.15, 0.3], [0.28, 0.5], [0.38, 0.76], [0.32, 0.88], [0.36, 0.94], [0, 0.96]], gran, { x: s * ux, y: H + 1.25, z: uz, seg: 16, tier: 'mid' });
    }
  }
  b.lathe([[10.7, H], [10.7, H + 0.35], [10.35, H + 0.45], [9.5, H + 0.45]], gran, { z: -2.5, seg: 48 });
  dome(b, gran, H, -2.5);
}

/** Rotunda: windowed drum with pilasters and a dentilled cornice, a ribbed copper dome, open lantern. */
function dome(b, gran, dy, dz) {
  const R = 9.2, DH = 5.6;
  b.lathe([[9.55, dy], [9.55, dy + 0.5], [9.3, dy + 0.62]], gran, { z: dz, seg: 48 });
  b.cyl(R, DH, gran, { y0: dy, z: dz, seg: 48 });
  b.inTier('mid', () => {
    for (let i = 0; i < 16; i++) {
      const a = (i / 16) * Math.PI * 2;
      b.box(0.75, DH - 0.7, 0.32, gran, { x: Math.sin(a) * (R + 0.08), y0: dy + 0.6, z: dz + Math.cos(a) * (R + 0.08), ry: a });
      b.box(0.95, 0.3, 0.42, gran, { x: Math.sin(a) * (R + 0.1), y0: dy + DH - 0.4, z: dz + Math.cos(a) * (R + 0.1), ry: a });
      {
        // a tall round-arched light in every bay between the pilasters, set back in a deep reveal
        const am = a + Math.PI / 16;
        b.at({ x: Math.sin(am) * (R - 0.04), z: dz + Math.cos(am) * (R - 0.04), ry: am }, () => {
          const w = { x: 0, y: dy + 0.85, w: 1.9, h: 3.75, arch: true }, r = w.w / 2;
          // dark leaded glazing (the rotunda is roofed and dim inside: no sky shows through the drum)
          b.pane(openingPath(w, true), 'mfa_drumGlass', { z: 0.06, uvRect: [0, 0, 1, 1] });
          b.box(0.07, w.h - 0.1, 0.06, 'lm_sash', { y0: w.y, z: 0.1 });
          for (const fy of [0.33, 0.62]) b.box(w.w, 0.07, 0.06, 'lm_sash', { y0: w.y + w.h * fy, z: 0.1 });
          const ring = new THREE.Shape();
          const cy = w.y + w.h - r;
          ring.absarc(0, cy, r + 0.2, 0, Math.PI, false);
          ring.lineTo(-r, cy);
          ring.absarc(0, cy, r, Math.PI, 0, true);
          ring.lineTo(r + 0.2, cy);
          b.extrude(ring, 0.34, gran, { z: 0.4 });
          for (const sd of [-1, 1]) b.box(0.2, w.h - r, 0.34, gran, { x: sd * (r + 0.1), y0: w.y, z: 0.23 });
          b.box(2.5, 0.16, 0.5, gran, { y0: w.y - 0.16, z: 0.27 });
          b.box(0.34, 0.5, 0.2, gran, { y0: w.y + w.h - 0.05, z: 0.36 }); // keystone
        });
      }
    }
  });
  b.lathe([[R, dy + DH], [R + 0.25, dy + DH + 0.2], [R + 0.5, dy + DH + 0.45], [R + 0.62, dy + DH + 0.75], [R + 0.62, dy + DH + 0.95], [R - 0.1, dy + DH + 1.05]], gran, { z: dz, seg: 48 });
  b.inTier('near', () => {
    for (let i = 0; i < 96; i++) {
      const a = (i / 96) * Math.PI * 2;
      b.box(0.16, 0.18, 0.2, gran, { x: Math.sin(a) * (R + 0.32), y0: dy + DH + 0.24, z: dz + Math.cos(a) * (R + 0.32), ry: a });
    }
  });
  // copper shell with standing ribs
  const y0 = dy + DH + 1.05, RS = 9.0, RH = 5.8, R1 = 1.9;
  const prof = [];
  for (let i = 0; i <= 14; i++) {
    const t = (i / 14) * (Math.PI / 2);
    prof.push([Math.max(R1, RS * Math.cos(t)), y0 + RH * Math.sin(t)]);
  }
  b.lathe(prof, 'copper', { z: dz, seg: 48 });
  b.inTier('mid', () => {
    for (let k = 0; k < 16; k++) {
      const a = (k / 16) * Math.PI * 2;
      const pts = prof.filter(([r]) => r > R1 + 0.05).map(([r, y]) => new THREE.Vector3(Math.sin(a) * (r + 0.06), y + 0.06, dz + Math.cos(a) * (r + 0.06)));
      b.tube(pts, 0.19, 'mfa_rib', { segments: 18, radial: 6 });
    }
  });
  // stepped stone rings at the springing (the shell rises out of them), a seam band higher up and
  // four lucarnes (round dormer lights in stone frames) low on the diagonals, clear of the axis so
  // none sits under the lantern as seen from the avenue
  b.lathe([[RS + 0.55, y0 - 0.02], [RS + 0.55, y0 + 0.4], [RS + 0.3, y0 + 0.42], [RS + 0.3, y0 + 0.8], [RS + 0.05, y0 + 0.82], [RS + 0.02, y0 + 1.15]], gran, { z: dz, seg: 48 });
  b.inTier('mid', () => {
    const tb = 0.62, rb = RS * Math.cos(tb), yb = y0 + RH * Math.sin(tb);
    b.add(new THREE.TorusGeometry(rb + 0.04, 0.09, 6, 48), 'mfa_rib', { y: yb, z: dz, rx: Math.PI / 2 });
    // each lucarne lies on the shell's surface (tilted to its normal, half the frame sunk in the
    // copper) so it never stands off the curve; four, symmetric about the entrance axis
    for (let k = 0; k < 4; k++) {
      const a = ((k + 0.5) / 4) * Math.PI * 2;
      const t = 0.33, r = RS * Math.cos(t), y = y0 + RH * Math.sin(t);
      const tilt = Math.atan2(RS * Math.sin(t), RH * Math.cos(t));
      b.at({ x: Math.sin(a) * r, y, z: dz + Math.cos(a) * r, ry: a }, () => {
        b.at({ rx: -tilt }, () => {
          b.add(new THREE.TorusGeometry(0.5, 0.12, 8, 20), gran, { z: 0.02 });
          b.cyl(0.42, 0.1, 'mfa_drumGlass', { y: 0, z: 0.0, rx: Math.PI / 2, seg: 16 });
          b.box(0.05, 0.8, 0.05, 'lm_sash', { z: 0.06 });
          b.box(0.8, 0.05, 0.05, 'lm_sash', { z: 0.06 });
          b.box(0.26, 0.3, 0.16, gran, { y: 0.6, z: 0.04 }); // keystone
        });
      });
    }
  });
  // lantern: balustraded base, eight paired columns before arched lights, entablature, ribbed
  // cupola, ball and finial (sized to the dome: it reads from the avenue)
  const ly = y0 + RH - 0.05, LR = 2.3, LH = 3.4;
  b.cyl(LR + 0.35, 1.1, gran, { y0: ly - 0.5, z: dz, seg: 24 });
  b.lathe([[LR + 0.45, ly + 0.6], [LR + 0.45, ly + 0.72], [LR + 0.3, ly + 0.8]], gran, { z: dz, seg: 24 });
  b.cyl(LR - 0.35, LH, gran, { y0: ly + 0.8, z: dz, seg: 16 });
  b.inTier('mid', () => {
    for (let i = 0; i < 8; i++) {
      const a = (i / 8) * Math.PI * 2, am = a + Math.PI / 8;
      for (const d of [-0.2, 0.2]) b.cyl(0.13, LH, gran, { x: Math.sin(a + d / LR) * LR, y0: ly + 0.8, z: dz + Math.cos(a + d / LR) * LR, seg: 8 });
      b.at({ x: Math.sin(am) * (LR - 0.33), z: dz + Math.cos(am) * (LR - 0.33), ry: am }, () => {
        b.pane(openingPath({ x: 0, y: ly + 1.05, w: 0.9, h: 2.5, arch: true }, true), 'glassDark', { z: 0.02 });
      });
    }
  });
  b.lathe([[LR + 0.2, ly + 0.8 + LH], [LR + 0.45, ly + LH + 1.0], [LR + 0.45, ly + LH + 1.3], [LR + 0.6, ly + LH + 1.45], [LR + 0.6, ly + LH + 1.6], [LR - 0.2, ly + LH + 1.7]], gran, { z: dz, seg: 24 });
  const cy0 = ly + LH + 1.7;
  const cup = [];
  for (let i = 0; i <= 8; i++) {
    const t = (i / 8) * (Math.PI / 2);
    cup.push([Math.max(0.22, (LR - 0.1) * Math.cos(t)), cy0 + 1.9 * Math.sin(t)]);
  }
  b.lathe(cup, 'copper', { z: dz, seg: 24 });
  b.inTier('mid', () => {
    for (let k = 0; k < 8; k++) {
      const a = (k / 8) * Math.PI * 2;
      const pts = cup.filter(([r]) => r > 0.3).map(([r, y]) => new THREE.Vector3(Math.sin(a) * (r + 0.04), y + 0.04, dz + Math.cos(a) * (r + 0.04)));
      b.tube(pts, 0.07, 'mfa_rib', { segments: 8, radial: 4 });
    }
    b.lathe([[0.3, cy0 + 1.85], [0.36, cy0 + 2.1], [0.2, cy0 + 2.3]], 'mfa_rib', { z: dz, seg: 10 });
    b.sphere(0.42, 'mfa_rib', { y: cy0 + 2.7, z: dz, seg: 12, rings: 8 });
    b.cyl(0.07, 1.6, 'mfa_rib', { y0: cy0 + 3.05, z: dz, seg: 6, r2: 0.012 });
  });
}

/** Fenway front: the long Ionic colonnade before the gallery wall. */
function fenwayColonnade(b, gran) {
  const ZB = -24, Y0 = 4.2, CH = 11.0;
  b.box(100, Y0, 3.4, gran, { y0: 0, z: ZB - 1.6 }); // raised basement
  b.solid(100, Y0, 3.4, { y0: 0, z: ZB - 1.6 });
  b.inTier('mid', () => {
    for (let y = 0.8; y < Y0; y += 0.85) b.box(100.1, 0.07, 3.5, 'graniteDark', { y0: y, z: ZB - 1.6, tint: 0x8f8d88 });
  });
  b.at({ ry: Math.PI }, () => {
    b.colonnade(17, -48, 48, -ZB + 2.0, Y0, CH, 0.62, gran, { order: 'ionic', fluted: true });
  });
  const eY = Y0 + CH;
  b.box(100, 1.0, 3.6, gran, { y0: eY, z: ZB - 1.5 });
  b.box(100, 1.1, 3.4, gran, { y0: eY + 1.0, z: ZB - 1.5 });
  b.box(100.8, 0.45, 4.1, gran, { y0: eY + 2.1, z: ZB - 1.7, tint: 0xeceae5 });
  b.box(98, 0.3, 3.0, gran, { y0: eY - 0.3, z: ZB - 1.4, tint: 0xb4b2ac }); // colonnade ceiling
  b.at({ ry: Math.PI }, () => b.aoStrip(98, 3.2, { y: eY - 0.3, z: -ZB + 0.02, k: 0.55 }));
}

/** Forecourt on the avenue: lawns either side of a granite walk, a round planted bed, lamps. */
function forecourt(b, gran) {
  const Z0 = 8.6 + 5.1 + 0.62 * 8, Z1 = 30; // from the foot of the steps to the sidewalk
  const zc = (Z0 + Z1) / 2;
  b.box(112, PY, 24, 'mfa_pave', { y0: 0, z: 18 });
  for (const s of [-1, 1]) {
    // lawns with a granite kerb
    const lz = 18.6, ld = 18;
    b.box(40, 0.1, ld, 'mfa_lawn', { x: s * 32, y0: PY, z: lz });
    b.box(40.4, 0.22, 0.3, gran, { x: s * 32, y0: PY, z: lz + ld / 2, tint: 0xeeece7 });
    b.box(40.4, 0.22, 0.3, gran, { x: s * 32, y0: PY, z: lz - ld / 2, tint: 0xeeece7 });
    b.box(0.3, 0.22, ld, gran, { x: s * 12.15, y0: PY, z: lz, tint: 0xeeece7 });
    // the front wings' foundation planting strip
    hedge(b, s * 35, 0.1, 7.0, 41, 0.8, 1.5);
    // benches facing the round bed
    for (const dz of [-2.6, 2.6]) bench(b, s * 7.4, PY, zc + 1.0 + dz, -s * Math.PI / 2);
  }
  // round bed on the axis: granite kerb, lawn ring, clipped hedge ring, flowers and a moulded
  // granite die with bronze tablets front and back under a low capstone
  const SZ = zc + 1.0;
  b.lathe([[4.1, PY], [4.4, PY], [4.4, PY + 0.24], [4.32, PY + 0.3], [4.1, PY + 0.3]], gran, { z: SZ, seg: 48 });
  b.cyl(4.12, 0.12, 'mfa_lawn', { y0: PY, z: SZ, seg: 40 });
  b.inTier('mid', () => {
    b.lathe([[3.05, PY + 0.1], [3.45, PY + 0.14], [3.55, PY + 0.55], [3.35, PY + 0.8], [3.0, PY + 0.8], [2.85, PY + 0.5], [2.9, PY + 0.12]], 'mfa_hedge', { z: SZ, seg: 36, uv: 'box' });
    b.cyl(2.85, 0.1, 'mfa_soil', { y0: PY + 0.1, z: SZ, seg: 32 });
    for (let i = 0; i < 22; i++) {
      const a = (i / 22) * Math.PI * 2, rr = 2.3 + (i % 2) * 0.25;
      b.sphere(0.32, i % 3 ? 'mfa_bloomA' : 'mfa_bloomB', { x: Math.sin(a) * rr, y: PY + 0.22, z: SZ + Math.cos(a) * rr, seg: 8, rings: 5, sy: 0.6, uv: 'box' });
    }
  });
  b.at({ z: SZ }, () => memorialDie(b, gran, PY + 0.1));
  b.aoShape('blob', 3.4, 2.8, { y: PY + 0.125, z: SZ, rx: -Math.PI / 2, k: 0.5 });
  b.solid(8.8, 1.2, 8.8, { y0: 0, z: SZ });
}

/** Granite memorial die on the forecourt axis (base at y0): a plinth and a moulded base, the die
 * with a sunk, stone-framed panel on each long face holding a bronze tablet in a raised bronze
 * frame, framed panels on the ends, a crown-moulded cornice and a low pyramidal cap. */
function memorialDie(b, gran, y0) {
  const W = 2.0, D = 1.3, H = 1.3;
  let y = y0;
  b.box(W + 1.0, 0.34, D + 1.0, gran, { y0: y, tint: 0xd4d1ca });
  y += 0.34;
  b.ring(W + 0.24, D + 0.24, [[0.18, 0], [0.18, 0.08], [0.1, 0.12], [0.12, 0.2], [0.04, 0.28], [0, 0.34]], gran, { y });
  y += 0.34;
  b.box(W, H, D, gran, { y0: y });
  for (const s of [-1, 1]) {
    b.at({ z: (s * D) / 2, ry: s > 0 ? 0 : Math.PI, y: y + H * 0.5 }, () => {
      // bolection frame in stone round a sunk field, then the bronze tablet in its own rim
      const fw = 1.56, fh = 0.86, t = 0.1;
      for (const sy of [-1, 1]) b.box(fw, t, 0.07, gran, { y: (sy * (fh - t)) / 2, z: 0.035, tint: 0xf2f0ea });
      for (const sx of [-1, 1]) b.box(t, fh - 2 * t, 0.07, gran, { x: (sx * (fw - t)) / 2, z: 0.035, tint: 0xf2f0ea });
      b.aoStrip(fw - 2 * t, 0.18, { y: fh / 2 - t, z: 0.004, k: 0.45 });
      b.box(1.16, 0.54, 0.035, 'mfa_bronze', { z: 0.018 });
      for (const sy of [-1, 1]) b.box(1.2, 0.05, 0.055, 'mfa_bronze', { y: sy * 0.27, z: 0.028 });
      for (const sx of [-1, 1]) b.box(0.05, 0.5, 0.055, 'mfa_bronze', { x: sx * 0.58, z: 0.028 });
      b.quad(1.08, 0.46, 'mfa_plaque', { z: 0.037, tier: 'mid' });
    });
  }
  // the ends: a plain sunk panel in a raised stone frame
  for (const s of [-1, 1]) {
    b.at({ x: (s * W) / 2, ry: (s * Math.PI) / 2, y: y + H * 0.5 }, () => {
      const fw = 0.86, fh = 0.86, t = 0.09;
      for (const sy of [-1, 1]) b.box(fw, t, 0.06, gran, { y: (sy * (fh - t)) / 2, z: 0.03, tint: 0xf2f0ea, tier: 'mid' });
      for (const sx of [-1, 1]) b.box(t, fh - 2 * t, 0.06, gran, { x: (sx * (fw - t)) / 2, z: 0.03, tint: 0xf2f0ea, tier: 'mid' });
      b.aoStrip(fw - 2 * t, 0.16, { y: fh / 2 - t, z: 0.004, k: 0.4 });
    });
  }
  y += H;
  b.ring(W, D, [[0, 0], [0.05, 0.06], [0.05, 0.12], [0.16, 0.24], [0.22, 0.3], [0.22, 0.4], [0.16, 0.44]], gran, { y, tint: 0xeceae4 });
  b.aoStrip(W, 0.4, { y, z: D / 2 + 0.002, k: 0.5 });
  y += 0.44;
  b.hip(W + 0.32, D + 0.32, 0.34, gran, { y0: y, tint: 0xe4e1da });
  b.box(0.36, 0.16, 0.36, gran, { y0: y + 0.28, tint: 0xe4e1da });
}

/** Moulded architrave round a round-headed upper window, a cornice on consoles over it and a
 * balustered apron under the sill. */
function upperSurround(b, gran, hl) {
  const spring = hl.y + hl.h - hl.w / 2, r = hl.w / 2;
  b.inTier('mid', () => {
    for (const s of [-1, 1]) b.box(0.24, spring - hl.y, 0.16, gran, { x: hl.x + s * (r + 0.12), y0: hl.y, z: 0.08 });
    const ring = new THREE.Shape();
    ring.absarc(0, 0, r + 0.24, 0, Math.PI, false);
    ring.lineTo(-r, 0);
    ring.absarc(0, 0, r, Math.PI, 0, true);
    ring.lineTo(r + 0.24, 0);
    b.extrude(ring, 0.16, gran, { x: hl.x, y: spring, z: 0.16 });
    b.box(0.4, 0.62, 0.3, gran, { x: hl.x, y0: hl.y + hl.h - 0.3, z: 0.16 }); // keystone
    // segmental pediment on consoles
    const ped = new THREE.Shape();
    ped.moveTo(-r - 0.6, 0).lineTo(r + 0.6, 0).quadraticCurveTo(0, 1.1, -r - 0.6, 0);
    b.extrude(ped, 0.42, gran, { x: hl.x, y: hl.y + hl.h + 0.45, z: 0.42 });
    for (const s of [-1, 1]) b.box(0.26, 0.55, 0.38, gran, { x: hl.x + s * (r + 0.42), y0: hl.y + hl.h - 0.1, z: 0.19 });
    // sill and apron with balusters
    b.box(hl.w + 0.8, 0.2, 0.42, gran, { x: hl.x, y0: hl.y - 0.2, z: 0.2 });
    b.box(hl.w + 0.5, 0.12, 0.2, gran, { x: hl.x, y0: hl.y - 0.95, z: 0.1 });
  });
  b.inTier('near', () => {
    for (let i = 0; i < 5; i++) b.lathe([[0.07, 0], [0.11, 0.12], [0.07, 0.3], [0.1, 0.52], [0.07, 0.62]], gran, { x: hl.x - 0.8 + i * 0.4, y: hl.y - 0.83, z: 0.1, seg: 8 });
  });
}

/** Panelled double door with a bronze-barred transom over a lit vestibule, set back z in its opening. */
function museumDoor(b, hl, z) {
  // glazed bronze doors (kick panel, stiles, rails) and a bronze-barred transom, the lit vestibule
  // and its inner doors seen through the glass
  const tH = 1.6, lH = hl.h - tH - 0.16;
  b.quad(hl.w, hl.h, 'mfa_vest', { x: hl.x, y: hl.y + hl.h / 2, z: z - 0.1, uvRect: [0, 0, 1, 1] });
  b.box(hl.w, 0.16, 0.14, 'mfa_bronze', { x: hl.x, y0: hl.y + lH, z });
  b.inTier('mid', () => {
    for (let i = 1; i < 4; i++) b.box(0.06, tH, 0.07, 'mfa_bronze', { x: hl.x - hl.w / 2 + (hl.w * i) / 4, y0: hl.y + lH + 0.16, z: z - 0.03 });
    b.box(hl.w, 0.06, 0.07, 'mfa_bronze', { x: hl.x, y0: hl.y + lH + 0.16 + tH * 0.5, z: z - 0.03 });
  });
  for (const s of [-1, 1]) {
    const lw = hl.w / 2 - 0.03, lx = hl.x + (s * hl.w) / 4;
    b.box(lw, 0.95, 0.09, 'mfa_bronze', { x: lx, y0: hl.y, z: z - 0.02 }); // kick panel
    for (const sx of [-1, 1]) b.box(0.13, lH, 0.09, 'mfa_bronze', { x: lx + sx * (lw / 2 - 0.065), y0: hl.y, z: z - 0.02 });
    b.box(lw, 0.13, 0.09, 'mfa_bronze', { x: lx, y0: hl.y + lH - 0.13, z: z - 0.02 });
    b.inTier('mid', () => {
      b.box(lw, 0.08, 0.09, 'mfa_bronze', { x: lx, y0: hl.y + 2.35, z: z - 0.02 }); // lock rail
      b.box(lw - 0.3, 0.6, 0.03, 'mfa_bronze', { x: lx, y0: hl.y + 0.18, z: z + 0.04, tint: 0xb0a080 }); // raised panel
      b.box(0.05, 0.9, 0.06, 'mfa_bronze', { x: hl.x + s * 0.12, y0: hl.y + 1.4, z: z + 0.06 }); // pull
    });
  }
  // the reveal: a soffit and jambs in shade
  b.aoStrip(hl.w, 1.4, { x: hl.x, y: hl.y + hl.h, z: z + 0.1, k: 0.45 });
}

/** The vestibule behind the doors: warm plaster walls lit from a lantern, a coffered ceiling, the
 * inner glazed doors and a stone floor, as one canvas (opening-sized). */
function vestibuleTex() {
  const c = document.createElement('canvas');
  c.width = 128;
  c.height = 320;
  const g = c.getContext('2d');
  const W = c.width, H = c.height;
  const wall = g.createLinearGradient(0, 0, 0, H);
  wall.addColorStop(0, '#6e5a40');
  wall.addColorStop(0.35, '#b89a6c');
  wall.addColorStop(0.7, '#8a7252');
  wall.addColorStop(1, '#3a3026');
  g.fillStyle = wall;
  g.fillRect(0, 0, W, H);
  // the lantern's pool of light and the darker side walls
  const glow = g.createRadialGradient(W / 2, H * 0.2, 4, W / 2, H * 0.3, W * 0.9);
  glow.addColorStop(0, 'rgba(255,236,196,0.9)');
  glow.addColorStop(0.4, 'rgba(240,206,150,0.35)');
  glow.addColorStop(1, 'rgba(0,0,0,0)');
  g.fillStyle = glow;
  g.fillRect(0, 0, W, H);
  for (const [x0, x1] of [[0, W * 0.14], [W, W * 0.86]]) {
    const sh = g.createLinearGradient(x0, 0, x1, 0);
    sh.addColorStop(0, 'rgba(20,14,8,0.65)');
    sh.addColorStop(1, 'rgba(20,14,8,0)');
    g.fillStyle = sh;
    g.fillRect(Math.min(x0, x1), 0, W * 0.14, H);
  }
  // coffered ceiling band
  g.fillStyle = 'rgba(60,46,30,0.6)';
  g.fillRect(0, 0, W, H * 0.08);
  g.fillStyle = 'rgba(255,230,180,0.35)';
  for (let x = 6; x < W; x += 20) g.fillRect(x, H * 0.02, 12, H * 0.04);
  // the lantern
  g.fillStyle = 'rgba(255,244,214,1)';
  g.beginPath();
  g.ellipse(W / 2, H * 0.14, 7, 10, 0, 0, Math.PI * 2);
  g.fill();
  // inner doors: dark bronze frames round pale glazing, a transom over
  const dx0 = W * 0.2, dx1 = W * 0.8, dy0 = H * 0.36, dy1 = H * 0.93;
  g.fillStyle = '#2c241a';
  g.fillRect(dx0 - 4, dy0 - 4, dx1 - dx0 + 8, dy1 - dy0 + 4);
  g.fillStyle = 'rgba(214,196,160,0.9)';
  const lw = (dx1 - dx0) / 2;
  for (const x of [dx0, dx0 + lw]) {
    g.fillRect(x + 5, dy0 + 4, lw - 10, (dy1 - dy0) * 0.62);
  }
  g.fillStyle = '#2c241a';
  g.fillRect(dx0, dy0 + (dy1 - dy0) * 0.66, dx1 - dx0, 3);
  // stone floor: darker, with a pale reflection of the lantern
  const fl = g.createLinearGradient(0, H * 0.93, 0, H);
  fl.addColorStop(0, '#5a4a36');
  fl.addColorStop(1, '#2a2218');
  g.fillStyle = fl;
  g.fillRect(0, H * 0.93, W, H * 0.07);
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  t.anisotropy = 4;
  return t;
}
