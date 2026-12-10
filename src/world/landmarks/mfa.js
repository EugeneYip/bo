import { equestrian, pedestal } from './statues.js';

// Museum of Fine Arts (Huntington Ave). Beaux-Arts in pale grey granite, two tall storeys: long
// wings with a giant pilaster order over a rusticated ground floor, a central pavilion with a
// six-column Ionic portico on a podium and a broad flight of steps, a low copper-green dome over
// the rotunda, glazed gallery monitors on the roof, and on the Fenway side the long Ionic
// colonnade. The forecourt on the avenue has lawns, a granite walk and the bronze rider with his
// arms raised to the sky on a tall pedestal. Local +z = the avenue (south-east), +x along it.

const PY = 0.16; // forecourt paving top
const POD = 2.2; // portico podium top

export default function build(b) {
  const L = b.lib;
  const gran = L.variant('limestone', 'mfa_granite', { color: 0xd6d4cf, grime: 0.42, soilY: 0, soilH: 3, macro: 0.2, courseVar: 0.07, sat: 0.6, flood: { color: 0xffe6c4, intensity: 1.0, y0: 0, y1: 24, top: 0.3 } });
  L.define('mfa_bronze', { color: 0x352d22, metal: 0.8, rough: 0.4, noise: 1.0, macro: 0.12, envBoost: 1.3, patina: { color: 0x5b927d, amount: 0.65 } });
  L.define('mfa_pave', { pbr: 'granite_tile_04', scale: 3.0, color: 0xd5d0c7, rough: 0.85, macro: 0.15, grime: 0.12 });
  L.define('mfa_lawn', { pbr: 'leafy_grass', scale: 3.5, color: 0xa7b88f, rough: 0.95, macro: 0.3 });

  wings(b, gran);
  pavilion(b, gran);
  fenwayColonnade(b, gran);
  forecourt(b, gran);
  return { lod: { near: 150, mid: 900, cull: 4200 } };
}

/** Main block x +-56, z -24..+6, 20 m; side and front wings with pilasters, roof monitors. */
function wings(b, gran) {
  const X = 56, ZF = 6, ZB = -24, H = 20;
  b.box(X * 2 - 1.2, H, ZF - ZB - 1.2, gran, { y0: 0, z: (ZF + ZB) / 2 });
  b.solid(X * 2, H + 2, ZF - ZB, { y0: 0, z: (ZF + ZB) / 2 });
  b.box(X * 2 - 2, 0.4, ZF - ZB - 2, 'concrete', { y0: H, z: (ZF + ZB) / 2, tint: 0x9a9a98 });
  // gallery monitors: glazed hipped lanterns along both wings
  for (const s of [-1, 1]) {
    for (const z of [-15, -3]) {
      b.box(30, 1.2, 7, gran, { x: s * 35, y0: H + 0.4, z });
      b.hip(30.4, 7.4, 2.2, 'glassBlue', { x: s * 35, y0: H + 1.6, z, tier: 'mid' });
    }
  }
  // front wings (either side of the pavilion): rusticated ground floor with tall windows, a giant
  // order of pilasters framing blind gallery panels above, entablature and attic
  for (const s of [-1, 1]) {
    const w = X - 14, cx = s * (14 + w / 2);
    b.at({ x: cx, z: ZF }, () => facadeBay(b, gran, w, H, 7));
  }
  // short end faces and the long sides: same order, fewer openings
  for (const s of [-1, 1]) {
    b.at({ x: s * X, z: (ZF + ZB) / 2, ry: s * Math.PI / 2 }, () => facadeBay(b, gran, ZF - ZB, H, 5));
  }
  // continuous cornice and attic coping round the whole block
  b.ring(X * 2, ZF - ZB, [[0, 0], [0.35, 0.3], [0.8, 0.75], [0.8, 1.05], [0.2, 1.15]], gran, { y: H - 1.4, z: (ZF + ZB) / 2 });
  b.ring(X * 2, ZF - ZB, [[0, 0], [0, 1.1], [0.15, 1.25]], gran, { y: H - 0.25, z: (ZF + ZB) / 2, caps: 'none' });
}

/** One run of facade (width w, facing +z): n bays. */
function facadeBay(b, gran, w, H, n) {
  const bay = w / n;
  const xs = Array.from({ length: n }, (_, i) => -w / 2 + bay * (i + 0.5));
  const holes = xs.map((x) => ({ x, y: 1.6, w: 2.0, h: 4.6, arch: 'seg' }));
  b.wall(w, H - 1.4, 0.7, holes, gran);
  b.glaze(holes, 'winSashDark', { recess: 0.45, aoTop: 0.55, litRatio: 0.3 });
  // rustication: channelled courses on the ground storey
  // (broken at the windows so the joints never cross the glass)
  b.inTier('mid', () => {
    for (let y = 0.9; y < 7.2; y += 0.9) {
      if (y < 1.5 || y > 6.3) {
        b.box(w, 0.07, 0.08, 'graniteDark', { y0: y, z: 0.03, tint: 0x8f8d88 });
        continue;
      }
      for (let i = 0; i <= n; i++) {
        const xa = i === 0 ? -w / 2 : xs[i - 1] + 1.1, xb = i === n ? w / 2 : xs[i] - 1.1;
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
    b.box(1.1 + e, H - 1.4 - 7.8, 0.32, gran, { x: x + (i === 0 ? e / 2 : i === n ? -e / 2 : 0), y0: 7.8, z: 0.16 });
    b.box(1.4 + e, 0.5, 0.5, gran, { x: x + (i === 0 ? e / 2 : i === n ? -e / 2 : 0), y0: H - 1.9, z: 0.24, tier: 'mid' }); // capital block
    b.box(1.3 + e, 0.35, 0.42, gran, { x: x + (i === 0 ? e / 2 : i === n ? -e / 2 : 0), y0: 7.8, z: 0.2, tier: 'mid' }); // base
  }
  b.inTier('mid', () => {
    for (const x of xs) {
      b.box(bay - 2.6, 0.22, 0.12, gran, { x, y0: 9.4, z: 0.06 });
      b.box(bay - 2.6, 0.22, 0.12, gran, { x, y0: 16.0, z: 0.06 });
      for (const sx of [-1, 1]) b.box(0.22, 6.8, 0.12, gran, { x: x + (sx * (bay - 2.8)) / 2, y0: 9.4, z: 0.06 });
      b.box(1.8, 0.9, 0.1, gran, { x, y0: 4.0 + 2.4, z: 0.05, tint: 0xe8e6e1 }); // keystone panel over the window
    }
  });
  b.aoStrip(w, 1.2, { y: H - 1.4, z: 0.02, k: 0.45 });
  for (const x of xs) b.stain(bay - 1.2, 3.2, { x, y: H - 1.5, z: 0.02, k: 0.3 });
}

/** Central pavilion: x +-14, to z 8.6, 23 m; six Ionic columns in antis on a podium, dome behind. */
function pavilion(b, gran) {
  const X = 14, ZF = 8.6, ZB = -8, H = 23;
  const ZW = ZF - 2.4; // portico back wall
  b.box(X * 2 - 0.8, H, ZW - 0.6 - ZB, gran, { y0: 0, z: (ZW - 0.6 + ZB) / 2 });
  b.solid(X * 2, H, ZW - ZB, { y0: 0, z: (ZW + ZB) / 2 });
  b.box(20, H - (POD + 12), ZF - ZW, gran, { y0: POD + 12, z: (ZF + ZW) / 2 }); // mass over the portico
  // flanking piers of the pavilion front (solid granite, slightly proud)
  for (const s of [-1, 1]) {
    b.box(3.6, H, 5.2, gran, { x: s * (X - 1.8), y0: 0, z: ZW - 0.6 + 2.6 });
    b.solid(3.6, H, 5.2, { x: s * (X - 1.8), y0: 0, z: ZW - 0.6 + 2.6 });
    b.box(2.0, 5.2, 0.25, gran, { x: s * (X - 1.8), y0: 6.0, z: ZW + 4.6, tint: 0xc8c6c0, tier: 'mid' }); // niche panel
  }
  // podium and steps
  b.box(X * 2 - 1, POD, ZF + 5.1 - ZW, gran, { y0: 0, z: (ZF + 5.1 + ZW) / 2 });
  b.solid(X * 2 - 1, POD, ZF + 5.1 - ZW, { y0: 0, z: (ZF + 5.1 + ZW) / 2 });
  const nSteps = 8, run = 0.62;
  for (let i = 0; i < nSteps; i++) {
    const h = PY + ((POD - PY) * (i + 1)) / (nSteps + 1);
    const z0 = ZF + 5.1 + (nSteps - 1 - i) * run;
    b.box(22, h, run + 0.02, 'granite', { y0: 0, z: z0 + run / 2, tint: 0xe2ded6 });
    b.solid(22, h, run, { y0: 0, z: z0 + run / 2 });
  }
  for (const s of [-1, 1]) {
    b.box(1.6, POD + 0.5, nSteps * run + 0.6, gran, { x: s * 11.8, y0: 0, z: ZF + 5.1 + (nSteps * run) / 2 }); // cheek walls
    lantern(b, s * 11.8, POD + 0.5, ZF + 5.1 + nSteps * run - 0.4);
  }
  // portico: entrance wall with three doors (windows over), six Ionic columns, entablature, attic
  b.at({ z: ZW }, () => {
    const holes = [-4.2, 0, 4.2].flatMap((x) => [{ x, y: POD, w: 2.5, h: 6.2, door: true }, { x, y: POD + 7.4, w: 2.4, h: 3.2, arch: true }]);
    b.wall(20, H, 0.6, holes, gran);
    b.glaze(holes.filter((h) => h.door), 'door', { recess: 0.4 });
    b.glaze(holes.filter((h) => !h.door), 'winFan', { recess: 0.35, litRatio: 0.8 });
    for (const x of [-4.2, 0, 4.2]) b.box(3.2, 0.5, 0.4, gran, { x, y0: POD + 6.3, z: 0.2, tier: 'mid' }); // door cornices
    b.aoStrip(20, 4.5, { y: POD + 12.3, z: 0.02, k: 0.6 });
  });
  b.box(20, 0.3, 3.4, gran, { y0: POD + 12.0, z: ZF - 0.7, tint: 0xb8b6b0 }); // portico ceiling
  b.colonnade(6, -7.5, 7.5, ZF + 1.3, POD, 12, 0.72, gran, { order: 'ionic', deep: true });
  for (let i = 0; i < 6; i++) b.aoShape('blob', 2.6, 2.6, { x: -7.5 + i * 3, y: POD + 0.012, z: ZF + 1.3, rx: -Math.PI / 2, k: 0.55 });
  const eY = POD + 12;
  b.box(21.2, 1.2, 4.6, gran, { y0: eY, z: ZF - 0.1 }); // architrave
  b.box(21.2, 1.3, 4.5, gran, { y0: eY + 1.2, z: ZF - 0.15 }); // frieze
  b.box(22.4, 0.5, 5.2, gran, { y0: eY + 2.5, z: ZF + 0.1, tint: 0xeceae5 }); // cornice
  b.inTier('near', () => {
    for (let x = -10.8; x <= 10.81; x += 0.45) b.box(0.2, 0.26, 0.2, gran, { x, y0: eY + 2.24, z: ZF + 2.2 });
  });
  b.box(20, H - eY - 3.0, 1.4, gran, { y0: eY + 3.0, z: ZF + 0.9 }); // attic
  b.box(14, 2.6, 0.12, gran, { y0: eY + 4.0, z: ZF + 1.64, tint: 0xc9c7c1, tier: 'mid' }); // blank tablet
  b.aoStrip(20.4, 1.0, { y: eY, z: ZF + 2.22, k: 0.5 });
  // rotunda drum and low dome
  const dz = -2.5, dy = H;
  b.cyl(9.2, 4.4, gran, { y0: dy, z: dz, seg: 40 });
  b.inTier('mid', () => {
    for (let i = 0; i < 16; i++) {
      const a = (i / 16) * Math.PI * 2;
      b.box(0.8, 4.0, 0.3, gran, { x: Math.sin(a) * 9.3, y0: dy + 0.2, z: dz + Math.cos(a) * 9.3, ry: a });
    }
  });
  b.lathe([[9.7, dy + 4.4], [9.7, dy + 4.9], [9.2, dy + 5.0]], gran, { z: dz, seg: 40 });
  const prof = [];
  for (let i = 0; i <= 12; i++) {
    const t = (i / 12) * (Math.PI / 2);
    prof.push([9.0 * Math.cos(t), dy + 5.0 + 5.4 * Math.sin(t)]);
  }
  prof[prof.length - 1][0] = 1.6;
  b.lathe(prof, 'copper', { z: dz, seg: 40 });
  b.cyl(1.6, 2.0, gran, { y0: dy + 10.3, z: dz, seg: 16 });
  b.cyl(1.9, 0.3, gran, { y0: dy + 12.3, z: dz, seg: 16 });
  b.lathe([[1.6, dy + 12.6], [0.9, dy + 13.4], [0.1, dy + 13.8]], 'copper', { z: dz, seg: 16, tier: 'mid' });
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

/** Forecourt on the avenue: lawns either side of a granite walk, the equestrian statue, lamps. */
function forecourt(b, gran) {
  const Z0 = 8.6 + 5.1 + 0.62 * 8, Z1 = 30; // from the foot of the steps to the sidewalk
  const zc = (Z0 + Z1) / 2;
  b.box(112, PY, 24, 'mfa_pave', { y0: 0, z: 18 });
  for (const s of [-1, 1]) {
    // lawns with a granite kerb
    const lz = 18.6, ld = 18;
    b.box(40, 0.1, ld, 'mfa_lawn', { x: s * 32, y0: PY, z: lz });
    b.box(40.4, 0.22, 0.3, 'granite', { x: s * 32, y0: PY, z: lz + ld / 2 });
    b.box(40.4, 0.22, 0.3, 'granite', { x: s * 32, y0: PY, z: lz - ld / 2 });
    b.box(0.3, 0.22, ld, 'granite', { x: s * 12.15, y0: PY, z: lz });
    // the front wings' foundation planting strip
    b.box(42, 0.6, 1.6, 'monsterGreen', { x: s * 35, y0: 0, z: 7.0, tint: 0x6f8a58, tier: 'mid' });
  }
  // statue: tall granite pedestal, the rider facing the avenue
  const SZ = zc + 1.0;
  b.cyl(4.2, 0.12, 'mfa_lawn', { y0: PY, z: SZ, seg: 32 });
  b.cyl(4.35, 0.22, 'granite', { y0: PY, z: SZ, seg: 32, open: true });
  b.solid(3.6, 3.6, 2.4, { y0: 0, z: SZ });
  b.at({ z: SZ, y: PY + 0.1 }, () => {
    const top = pedestal(b, 3.0, 1.5, 2.4, 'granite', 'mfa_bronze', { back: true });
    b.at({ y: top, s: 1.25 }, () => equestrian(b, 'mfa_bronze', { arm: 'appeal', hat: 'none', tier: 'mid' }));
  });
  for (const s of [-1, 1]) for (const z of [Z0 + 1.5, Z1 - 1.5]) lantern(b, s * 10.4, PY, z);
}

function lantern(b, x, y, z) {
  b.inTier('mid', () => {
    b.cyl(0.32, 0.6, 'bronze', { x, y0: y, z, seg: 10 });
    b.cyl(0.1, 3.4, 'bronze', { x, y0: y + 0.6, z, seg: 8 });
    b.sphere(0.34, 'lamp', { x, y: y + 4.3, z, seg: 12, rings: 8 });
    b.cyl(0.2, 0.18, 'bronze', { x, y0: y + 3.95, z, seg: 10 });
  });
  b.solid(0.5, 4.5, 0.5, { x, y0: y, z });
}

