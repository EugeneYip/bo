import { RNG, hash2 } from '../../core/rng.js';
import { DISTRICTS } from '../mapdata.js';
import { Frame, mat, withAO } from './geo.js';
import { LAYER as L, isBrick } from './textures.js';

// Procedural building generator.
//   planBuilding(footprint, index) -> plan  (all random choices, deterministic)
//   emitBuilding(plan, E)                   (geometry for E.lod0 ? detailed : far LOD)
//   colliders(plan) -> [{ x, y, z, hx, hy, hz, yaw, pitch }]
// Styles: brownstone, federal_brick (rowhouses), tenement, brick_commercial, classic_commercial,
// civic, campus (block buildings), skyscraper, highrise, glass_modern, midrise_modern (towers), and
// the westward district styles (see WESTWARD DISTRICT STYLES below): triple_decker,
// brighton_commercial, bu_brownstone, midcentury_tower, campus_brick, georgian_hall,
// harvard_sq_commercial.

// Storey ranges from the City of Boston / Cambridge open-data height guide (src/world/geo/
// buildings_guide.json, ODC-PDDL), trimmed to the districts the map data over-builds: Copley reads
// as 4-5 storey blocks with a few towers, not 8-40 storeys. Ranges are only ever lowered here.
const GUIDE_FLOORS = { copley: [4, 16], financial: [11, 30], westend: [5, 15], seaport: [7, 17], cambridge: [3, 5] };
const DIST = new Map(
  DISTRICTS.map((d) => {
    const g = GUIDE_FLOORS[d.id];
    return [d.id, g && d.floors ? { ...d, floors: [Math.min(d.floors[0], g[0]), Math.min(d.floors[1], g[1])] } : d];
  }),
);
// Fine detail (balusters, pickets, plants, dentils, chimney pots) is only emitted for LOD0 cells
// near the camera; mid-distance LOD0 cells skip it. Set per building by emitBuilding().
let FINE = true;
const COMMERCIAL_STREETS = /Newbury|Boylston|Hanover|Washington|Tremont|State Street|Cambridge Street|Charles Street|Salem|Summer|Beach|Main Street|Massachusetts Avenue|Commercial|Causeway|Atlantic|Congress/;
const MAJOR_RETAIL = /Newbury|Boylston|Hanover|Washington|Tremont|State Street|Cambridge Street|Charles Street|Salem|Beach/;

const T = (r, g, b) => [r, g, b];
const BRICK_TINTS = [T(1, 1, 1), T(1.08, 0.95, 0.88), T(0.86, 0.8, 0.78), T(0.95, 0.86, 0.8), T(0.78, 0.68, 0.64), T(1.04, 0.98, 0.94), T(0.92, 0.9, 0.9)];
const BRICK_RECOLOR = [
  [T(1.0, 0.82, 0.58), 1], // buff
  [T(0.78, 0.52, 0.36), 1], // brown
  [T(0.55, 0.36, 0.3), 1], // dark manganese
  [T(1.12, 1.06, 0.92), 1], // painted cream
];
const BROWNSTONE = [T(0.33, 0.17, 0.115), T(0.38, 0.19, 0.125), T(0.31, 0.19, 0.14), T(0.36, 0.2, 0.15)];
const LIMESTONE = [T(1.08, 0.98, 0.8), T(1.0, 0.96, 0.88), T(1.04, 0.92, 0.76), T(0.95, 0.9, 0.82)];
const GRANITE = [T(0.95, 0.95, 0.97), T(1.05, 0.92, 0.86), T(0.75, 0.75, 0.78), T(1.1, 1.08, 1.05)];
const PAINT = {
  white: T(0.95, 0.94, 0.9),
  cream: T(0.88, 0.78, 0.58),
  black: T(0.035, 0.035, 0.035),
  green: T(0.03, 0.09, 0.05),
  oxblood: T(0.32, 0.04, 0.035),
  navy: T(0.03, 0.05, 0.13),
  grey: T(0.42, 0.42, 0.4),
  sage: T(0.4, 0.46, 0.36),
  tan: T(0.62, 0.5, 0.34),
  brown: T(0.15, 0.08, 0.05),
};
const DOOR_COLORS = [T(0.04, 0.04, 0.04), T(0.03, 0.09, 0.05), T(0.38, 0.04, 0.04), T(0.03, 0.06, 0.16), T(0.15, 0.08, 0.05), T(0.7, 0.55, 0.15), T(0.04, 0.04, 0.04)];

const FRAME = { white: 0, black: 1, green: 2, brown: 3, cream: 4, bronze: 5, alu: 6, oxblood: 7 };
const KIND = { res: 0, office: 1, shop: 2, hall: 3, resto: 4 };

function flagsOf(pattern, frame, arch = 0, solid = 0, tint = 0) {
  return pattern + frame * 16 + arch * 128 + solid * 256 + tint * 512;
}

// =================================================================================================
// PLANNING
// =================================================================================================

export function planBuilding(fp, index) {
  // seeded by the original lot front, so pushing a facade back off a sidewalk keeps its design
  const k0 = fp.key || [fp.ox, fp.oz];
  const rng = new RNG(`bldg-${Math.round(k0[0] * 7)}-${Math.round(k0[1] * 7)}-${fp.style}`);
  const d = DIST.get(fp.district) || { floors: [4, 6] };
  const p = {
    index,
    fp,
    style: fp.style,
    seed: rng.float(0, 997),
    W: fp.width,
    D: fp.depth,
    endL: fp.endL,
    endR: fp.endR,
    yard: 0,
    uo: rng.float(0, 30),
    rng,
    shopStreet: MAJOR_RETAIL.test(fp.street),
    retail: COMMERCIAL_STREETS.test(fp.street),
    district: fp.district,
    street: fp.street,
    neighborL: 0,
    neighborR: 0,
  };
  const avgFloors = (d.floors[0] + d.floors[1]) / 2;
  p.horizonY = Math.min(70, avgFloors * 3.4);
  switch (fp.style) {
    case 'brownstone':
      planRowhouse(p, rng, d, true);
      break;
    case 'federal_brick':
      planRowhouse(p, rng, d, false);
      break;
    case 'tenement':
      planTenement(p, rng, d);
      break;
    case 'brick_commercial':
    case 'classic_commercial':
    case 'civic':
    case 'campus':
      planBlock(p, rng, d);
      break;
    case 'bu_brownstone':
      planRowhouse(p, rng, styleFloors(d, [4, 5]), true);
      planBayState(p);
      break;
    case 'triple_decker':
      planTripleDecker(p, rng, styleFloors(d, [3, 3]));
      break;
    case 'brighton_commercial':
    case 'harvard_sq_commercial':
      p.st0 = 'brick_commercial';
      p.retail = p.shopStreet = true;
      planBlock(p, rng, styleFloors(d, fp.style === 'brighton_commercial' ? [1, 2] : [2, 5]));
      break;
    case 'campus_brick':
      p.st0 = 'campus';
      planBlock(p, rng, styleFloors(d, [5, 8]));
      break;
    case 'georgian_hall':
      planGeorgian(p, rng, styleFloors(d, [3, 4]));
      break;
    case 'midcentury_tower':
      planTower(p, rng, styleFloors(d, [10, 22]));
      break;
    default:
      planTower(p, rng, d);
  }
  // facade frame (shifted back by the front yard, and along the lot for detached houses)
  const xo = p.xOff || 0;
  p.F = new Frame(fp.ox + fp.rx * xo - fp.nx * p.yard, fp.y0 || 0, fp.oz + fp.rz * xo - fp.nz * p.yard, fp.rx, fp.rz, fp.nx, fp.nz);
  p.Dm = p.D - p.yard; // depth of the mass behind the facade plane
  delete p.rng;
  return p;
}

// Brick sets: scanned red (default), dark plum/manganese, buff and bright common red, each with a
// per-building hue/value jitter so neighbors never match exactly.
function pickBrick(rng, recolorP = 0.08, weights = [3, 2.4, 1, 2]) {
  if (rng.bool(recolorP)) {
    const [t, rec] = rng.pick(BRICK_RECOLOR);
    return mat(L.BRICK, t, { rec, grime: rng.float(0.35, 0.7) });
  }
  const layer = rng.weighted([[L.BRICK, weights[0]], [L.BRICK_DARK, weights[1]], [L.BRICK_BUFF, weights[2]], [L.BRICK_RED, weights[3]]]);
  const v = rng.float(0.8, 1.14), h = rng.float(-0.09, 0.09);
  const base = layer === L.BRICK_DARK ? 1.05 : layer === L.BRICK_BUFF ? 1.0 : 0.97;
  return mat(layer, T(base * v * (1 + h), base * v, base * v * (1 - h * 1.2)), { grime: rng.float(0.3, 0.65) });
}

function bays(W, minCell, maxCell, margin) {
  const usable = W - margin * 2;
  let n = Math.max(1, Math.round(usable / ((minCell + maxCell) / 2)));
  n = Math.max(1, Math.min(n, Math.floor(usable / minCell) || 1));
  const cell = usable / n;
  return { x0: margin, cell, n };
}

function planRowhouse(p, rng, d, brown) {
  const W = p.W;
  const floorsN = rng.int(d.floors[0], d.floors[1]);
  p.fam = 'row';
  p.brown = brown;
  const twoBay = W < 6.1;
  p.bay = { x0: 0.45, cell: (W - 0.9) / (twoBay ? 2 : 3), n: twoBay ? 2 : 3 };
  // mirrored pairs: door on the left for even slots
  p.doorBay = p.fp.slot % 2 === 0 ? 0 : p.bay.n - 1;
  // per-house window module (proportion, sash and head), so a row never repeats one module with only
  // a tint shift (shader-only and same geometry count: storey heights stay as they were)
  const mv = (k) => hash2(p.index, k, 43);
  p.ww = Math.min(1.25, p.bay.cell * (brown ? 0.49 + 0.14 * mv(1) : 0.56));
  const bPat = brown ? [1, 1, 2, 3, 1, 5][Math.floor(mv(2) * 6)] : 1;
  const bK = brown ? 0.9 + 0.14 * mv(3) : 1;
  const bL = mv(4);
  const fl = [];
  // shops on commercial streets (Newbury garden-level shops, Charles St); decided up front so a
  // brownstone shop gets a taller, street-grade garden level that reads from the sidewalk
  const wantShop = p.shopStreet && new RNG(`shop-${p.seed}`).bool(brown ? 0.8 : 0.7);
  if (brown) {
    p.yard = Math.min(3.8, p.D * 0.24);
    const garden = wantShop ? 3.35 : 1.5 + hash2(p.index, 3, 17) * 0.6;
    fl.push({ y0: 0, y1: garden, row: { sill: 0.45, h: 1.05, pattern: bPat === 3 ? 3 : 1, lintel: 'flat' } });
    const parlorH = rng.float(3.7, 4.1);
    fl.push({ y0: garden, y1: garden + parlorH, row: { sill: 0.42, h: 2.55 * (0.94 + 0.06 * bK), pattern: bPat === 5 ? 5 : bPat === 3 ? 3 : 1, lintel: bL < 0.75 ? 'hood' : 'key' } });
    let y = garden + parlorH;
    for (let i = 2; i < floorsN; i++) {
      const h = i === floorsN - 1 ? 3.0 : 3.3;
      const rl = rng.bool(0.5) ? 'key' : 'flat';
      const wh0 = i === floorsN - 1 ? 1.6 : 1.95, wh = wh0 * bK;
      fl.push({ y0: y, y1: y + h, row: { sill: 0.78 - (wh - wh0) * 0.5, h: wh, pattern: bPat === 5 ? 1 : bPat, lintel: bL < 0.4 ? rl : bL < 0.7 ? 'flat' : 'key' } });
      y += h;
    }
    p.floors = fl;
    p.corniceH = 0.9;
    p.H = y + p.corniceH * 0.75;
    p.isBrownstone = rng.bool(0.58);
    p.wall = p.isBrownstone ? mat(L.ASHLAR, rng.pick(BROWNSTONE), { grime: rng.float(0.35, 0.6) }) : pickBrick(rng, 0.08);
    p.stone = p.isBrownstone ? p.wall : mat(L.ASHLAR, rng.pick(BROWNSTONE), { grime: 0.5 });
    p.trim = p.isBrownstone ? p.wall : rng.bool(0.6) ? p.stone : mat(L.PAINT, rng.pick([PAINT.black, PAINT.green, PAINT.brown, PAINT.cream]), { grime: 0.3 });
    p.frame = rng.weighted([[FRAME.black, 4], [FRAME.white, 2], [FRAME.brown, 2], [FRAME.green, 1.5], [FRAME.cream, 1]]);
    p.roof = rng.bool(0.45) ? 'mansard' : 'flat';
    p.bow = rng.bool(0.6) && !twoBay && !wantShop ? { type: rng.bool(0.6) ? 'bow' : 'bay', proj: rng.float(1.0, 1.35), top: rng.bool(0.5) ? fl.length - 1 : fl.length - 2 } : null;
    p.stoop = { rise: garden, bay: p.doorBay };
    p.doorFloor = 1;
    p.doorColor = rng.pick(DOOR_COLORS);
    p.shutters = false;
    p.boxes = rng.bool(0.15);
    p.curtainP = 0.75;
    p.litP = 0.62;
  } else {
    p.yard = 0;
    // each house in a row was built (or refaced) on its own: window proportions, lintels and trim
    // differ from door to door, so a block never repeats a single module (storey heights are left
    // alone: a house's height decides whether it clears the landmark sightlines)
    const vh = (k) => hash2(p.index, k, 29);
    const hK = 0.9 + 0.2 * vh(1);
    const upL = vh(3) < 0.32 ? 'key' : 'flat';
    const g = rng.float(3.2, 3.5);
    fl.push({ y0: 0, y1: g, row: { sill: 1.0, h: 1.75, pattern: 3, lintel: 'flat' } });
    let y = g;
    for (let i = 1; i < floorsN; i++) {
      const top = i === floorsN - 1;
      const h = i === 1 ? rng.float(3.3, 3.6) : top ? 2.8 : 3.1;
      const wh = Math.min(h - 0.95, (i === 1 ? 2.25 : top ? 1.45 : 1.8) * hK);
      fl.push({ y0: y, y1: y + h, row: { sill: i === 1 ? 0.55 : 0.75 - (wh - (i === 1 ? 2.25 : top ? 1.45 : 1.8)) * 0.5, h: wh, pattern: 3, lintel: i === 1 && vh(4) < 0.2 ? 'hood' : upL } });
      y += h;
    }
    p.floors = fl;
    p.corniceH = 0.55;
    p.H = y + 0.45;
    p.wall = pickBrick(rng, 0.1);
    p.stone = mat(L.GRANITE, rng.pick(GRANITE), { grime: 0.4 });
    {
      const tv = hash2(p.index, 5, 29);
      p.trim = tv < 0.62 ? mat(L.PAINT, PAINT.white, { grime: 0.25 }) : tv < 0.84 ? mat(L.PAINT, PAINT.cream, { grime: 0.3 }) : tv < 0.93 ? mat(L.PAINT, PAINT.black, { grime: 0.2 }) : p.stone;
    }
    p.frame = rng.weighted([[FRAME.white, 4], [FRAME.black, 2], [FRAME.cream, 1]]);
    p.roof = rng.weighted([['flat', 4], ['gable', 3], ['mansard', 1]]);
    p.bow = rng.bool(0.18) && !twoBay ? { type: 'bow', proj: rng.float(0.9, 1.2), top: fl.length - 1 } : null;
    // granite steps up to a raised entry (4-5 risers), many with a railed basement areaway
    p.stoop = { rise: 0.7 + 0.2 * hash2(p.index, 13, 5), bay: p.doorBay };
    p.areaway = hash2(p.index, 13, 6) < 0.55 && !twoBay;
    p.doorFloor = 0;
    p.doorColor = rng.pick(DOOR_COLORS);
    p.shutters = rng.bool(0.72);
    p.shutterColor = rng.weighted([[T(0.07, 0.075, 0.07), 5], [T(0.05, 0.12, 0.075), 3], [PAINT.brown, 1]]);
    p.boxes = rng.bool(0.5);
    p.curtainP = 0.8;
    p.litP = 0.6;
  }
  p.mansardH = 3.0;
  p.chimneys = [];
  const nCh = rng.int(1, 2);
  for (let i = 0; i < nCh; i++) p.chimneys.push({ x: rng.bool() ? 0 : p.W, z: -(p.D - p.yard) * (i === 0 ? 0.22 : 0.7), h: rng.float(1.3, 2.4) });
  p.roofStuff = { hatch: rng.bool(0.6), skylight: rng.bool(0.4), hvac: rng.bool(0.25), tank: false, antenna: rng.bool(0.15) };
  p.top = p.H + (p.roof === 'mansard' ? p.mansardH : p.roof === 'gable' ? (p.D - p.yard) * 0.25 : 0.35);
  if (wantShop) {
    p.shop = { sign: -1, awning: rng.bool(0.6) ? rng.int(0, 6) : -1, blade: rng.bool(0.5) ? rng.int(0, 15) : -1 };
    if (!brown) {
      // federal storefront replaces ground-floor windows
      p.floors[0].row = null;
    }
  }
}

function planTenement(p, rng, d) {
  p.fam = 'block';
  const floorsN = rng.int(d.floors[0], d.floors[1]);
  const W = p.W;
  p.bay = bays(W, 2.2, 2.8, 0.55);
  // every tenement was put up by its own builder: window proportions, pairing, lintel scheme and
  // brick differ from one to the next (storey heights stay put: they decide the sightline caps)
  const tv = (k) => hash2(p.index, k, 41);
  p.ww = Math.min(1.25, p.bay.cell * (0.42 + 0.16 * tv(1)));
  const wH = 1.55 + 0.32 * tv(2);
  const pair = p.bay.cell >= 2.4 && tv(4) < 0.3;
  const pw = Math.min(p.ww * 0.82, p.bay.cell / 2 - 0.34);
  const lScheme = Math.floor(tv(3) * 6);
  const g = rng.float(3.8, 4.3);
  const fl = [{ y0: 0, y1: g, row: null }];
  let y = g;
  const pattern = rng.weighted([[1, 3], [2, 3], [3, 1]]);
  for (let i = 1; i < floorsN; i++) {
    const h = 3.0;
    const rl = rng.bool(0.5) ? 'arch' : 'flat';
    const top = i === floorsN - 1;
    const lintel = lScheme === 0 ? rl : lScheme === 1 ? 'arch' : lScheme === 2 ? (top ? 'arch' : 'flat') : lScheme === 3 ? 'key' : lScheme === 4 ? (i === 1 ? 'hood' : 'flat') : (i % 2 ? 'key' : 'flat');
    const hh = top && lScheme === 2 ? wH - 0.15 : wH;
    fl.push({ y0: y, y1: y + h, row: { sill: 0.8 - (hh - 1.7) * 0.5, h: hh, pattern: pair && pattern === 3 ? 1 : pattern, lintel, ...(pair ? { pair: true, ww: pw } : {}) } });
    y += h;
  }
  p.floors = fl;
  p.corniceH = 0.95;
  p.H = y + 0.8;
  p.wall = pickBrick(rng, 0.28);
  {
    // wider spread of brick per building, and painted brick on some fronts
    const bv = tv(5);
    if (bv < 0.16) p.wall = mat(L.BRICK, [T(1.12, 1.04, 0.86), T(0.86, 0.86, 0.82), T(0.74, 0.34, 0.27), T(1.02, 0.84, 0.52), T(0.62, 0.66, 0.6)][Math.floor(tv(6) * 5)], { rec: 0.9, grime: 0.5 });
    else if (bv < 0.6 && !p.wall.rec) {
      const v = 0.78 + 0.4 * tv(6), hs = (tv(7) - 0.5) * 0.3;
      p.wall = mat(p.wall.layer, T(v * (1 + hs), v, v * (1 - hs * 1.3)), { rec: p.wall.rec, grime: p.wall.grime });
    }
  }
  p.stone = mat(L.ASHLAR, rng.pick(LIMESTONE), { grime: 0.6 });
  // pressed-metal cornices: painted in stone colors, cream, slate grey or black
  p.trim = mat(L.PAINT, rng.pick([PAINT.cream, PAINT.grey, T(0.2, 0.2, 0.21), PAINT.oxblood, PAINT.tan, T(0.62, 0.58, 0.5), PAINT.white]), { grime: 0.45 });
  p.iron = mat(L.IRON, T(0.13, 0.13, 0.13), { grime: 0.3 });
  p.frame = rng.weighted([[FRAME.white, 2], [FRAME.brown, 2], [FRAME.black, 2], [FRAME.green, 1], [FRAME.cream, 1.5]]);
  p.cornice = 'bracket';
  p.fireEscape = rng.bool(0.6) && floorsN >= 4 && p.bay.n >= 2 ? { b0: 0, b1: Math.min(p.bay.n - 1, 1 + rng.int(0, 1)) } : null;
  if (p.fireEscape) {
    // no two escapes alike: which end of the front it hangs from, its depth, the stair hand and paint
    const h = (k) => hash2(p.index * 31 + 7, k, 252);
    const span = p.fireEscape.b1;
    if (h(1) < 0.45) Object.assign(p.fireEscape, { b0: p.bay.n - 1 - span, b1: p.bay.n - 1 });
    p.fireEscape.dep = 0.85 + 0.35 * h(2);
    p.fireEscape.flip = h(3) < 0.5;
    p.fireEscape.paint = h(4);
  }
  p.shop = { sign: -1, awning: rng.bool(0.7) ? rng.int(0, 6) : -1, blade: rng.bool(0.45) ? rng.int(0, 15) : -1 };
  p.doorSide = rng.bool() ? 'left' : 'right';
  p.roof = 'flat';
  p.parapet = 0.6;
  p.parapetPanel = W > 7 && rng.bool(0.5) ? (rng.bool(0.5) ? 'pediment' : 'stepped') : null;
  p.chimneys = rng.bool(0.6) ? [{ x: rng.float(0.5, W - 0.5), z: -1.5, h: 1.6 }] : [];
  p.roofStuff = { hatch: true, skylight: rng.bool(0.3), hvac: rng.bool(0.25), tank: false, antenna: rng.bool(0.3), deck: rng.bool(0.55), stair: rng.bool(0.6), dish: rng.bool(0.35) };
  if (!p.chimneys.length && rng.bool(0.5)) p.chimneys = [{ x: rng.float(0.5, W - 0.5), z: -rng.float(1.2, 4), h: rng.float(1.0, 1.8) }];
  p.curtainP = 0.7;
  p.litP = 0.6;
  p.groundKind = KIND.shop;
  p.top = p.H + p.parapet;
}

function planBlock(p, rng, d) {
  p.fam = 'block';
  const st = p.st0 || p.style;
  const nu = p.style === 'campus_brick', hsq = p.style === 'harvard_sq_commercial', bri = p.style === 'brighton_commercial';
  let floorsN = rng.int(d.floors[0], d.floors[1]);
  if (st === 'classic_commercial' && rng.bool(0.3)) floorsN = Math.min(d.floors[1], floorsN + 3);
  const W = p.W;
  const classic = st === 'classic_commercial' || (st === 'campus' && !nu && rng.bool(0.45)) || (st === 'civic' && rng.bool(0.3)) || (hsq && hash2(p.index, 1, 59) < 0.22);
  const concrete = st === 'civic' && !classic;
  p.classic = classic;
  p.concrete = concrete;
  p.bay = bays(W, classic ? 2.6 : 2.4, classic ? 3.4 : 3.2, classic ? 1.0 : 0.7);
  p.ww = p.bay.cell * (concrete ? 0.62 : st === 'brick_commercial' ? 0.6 : 0.5);
  const baseFloors = classic ? (floorsN > 7 ? 2 : 1) : 1;
  const g = rng.float(4.2, 5.0);
  const fl = [];
  let y = 0;
  const pattern = concrete ? 6 : st === 'brick_commercial' ? rng.weighted([[1, 2], [5, 2], [4, 1]]) : rng.weighted([[1, 3], [5, 1]]);
  for (let i = 0; i < floorsN; i++) {
    const h = i === 0 ? g : i < baseFloors ? 4.0 : rng.float(3.3, 3.5) * 0 + 3.4;
    let row = { sill: 0.85, h: h - 1.65, pattern, lintel: classic ? 'key' : st === 'brick_commercial' ? 'arch' : 'none' };
    if (i === 0) row = null;
    else if (i < baseFloors) row = { sill: 0.6, h: h - 1.4, pattern: 5, arch: classic ? 1 : 0, lintel: 'none' };
    fl.push({ y0: y, y1: y + h, row });
    y += h;
  }
  if (concrete) for (const f of fl) if (f.row) Object.assign(f.row, { sill: 1.0, h: f.y1 - f.y0 - 1.3, lintel: 'none' });
  if (classic && !concrete && floorsN >= 6) {
    // base, shaft and capital: an attic storey of arched or paired windows under the cornice, and on
    // taller blocks a second band of arched windows under it, so one window module never runs from
    // the base to the roof
    const cv = (k) => hash2(p.index, k, 83);
    const topR = fl[floorsN - 1].row;
    if (topR && cv(1) < 0.8) Object.assign(topR, cv(2) < 0.5 ? { arch: 1, lintel: 'none', pattern: 1 } : { pair: true, ww: p.bay.cell * 0.28, h: topR.h - 0.25, lintel: 'none', pattern: 1 });
    if (floorsN >= 9 && cv(3) < 0.55) {
      const r2 = fl[floorsN - 2].row;
      if (r2) Object.assign(r2, { arch: topR && topR.arch ? 0 : 1, lintel: 'none' });
    }
  }
  p.floors = fl;
  p.baseFloors = baseFloors;
  p.corniceH = classic ? 1.4 : 0.8;
  p.H = y + (classic ? 1.2 : 0.7);
  if (concrete) {
    p.wall = mat(L.CONCRETE, T(1.1, 1.06, 1.0), { grime: 0.6 });
    p.stone = p.wall;
    p.trim = p.wall;
  } else if (classic) {
    p.wall = rng.bool(0.7) ? mat(L.ASHLAR, rng.pick(LIMESTONE), { grime: rng.float(0.45, 0.7) }) : mat(L.BRICK, rng.pick(BRICK_RECOLOR.slice(0, 2))[0], { rec: 1, grime: 0.5 });
    p.stone = mat(L.ASHLAR, rng.pick(LIMESTONE), { grime: 0.55 });
    p.trim = p.stone;
  } else {
    p.wall = pickBrick(rng, 0.2);
    p.stone = mat(L.ASHLAR, rng.pick(LIMESTONE), { grime: 0.55 });
    p.trim = rng.bool(0.5) ? p.stone : p.wall;
  }
  p.base = classic || rng.bool(0.4) ? mat(L.GRANITE, rng.pick(GRANITE), { grime: 0.45 }) : p.wall;
  p.frame = concrete ? FRAME.bronze : rng.weighted([[FRAME.black, 2], [FRAME.white, 2], [FRAME.bronze, 2], [FRAME.green, 1]]);
  p.cornice = concrete ? 'none' : classic ? 'stone' : 'corbel';
  p.pilasters = st === 'brick_commercial' && rng.bool(0.55);
  p.fins = concrete;
  p.roof = 'flat';
  p.parapet = concrete ? 1.1 : 0.9;
  p.parapetPanel = !concrete && W > 9 && rng.bool(0.4) ? (classic ? 'pediment' : 'stepped') : null;
  const retail = p.retail && st !== 'civic' && st !== 'campus';
  p.shop = retail ? { sign: -1, awning: rng.bool(0.45) ? rng.int(0, 6) : -1, blade: rng.bool(0.35) ? rng.int(0, 15) : -1 } : null;
  p.groundKind = retail ? KIND.shop : KIND.hall;
  p.portico = st === 'campus' && classic && W > 22 && p.D > 17 && rng.bool(0.6);
  // the portico and its steps (4.4 m deep) stand in a forecourt inside the lot, never on the sidewalk
  if (p.portico) p.yard = 4.6;
  p.chimneys = [];
  // wooden water tanks only on a few warehouse blocks, never in the North End or on Beacon Hill
  const tankOk = st === 'brick_commercial' && p.district !== 'northend' && p.district !== 'beaconhill';
  p.roofStuff = { hatch: true, skylight: false, hvac: true, tank: tankOk && rng.bool(0.12), antenna: rng.bool(0.3), bulkhead: floorsN > 6, stair: floorsN <= 6 && rng.bool(0.5) };
  p.curtainP = st === 'campus' || st === 'civic' ? 0.4 : 0.5;
  p.litP = st === 'brick_commercial' ? 0.55 : 0.45;
  p.officeRows = st !== 'brick_commercial';
  if (nu) {
    // Northeastern: red brick between cast-concrete floor bands, wide windows set deep in the wall,
    // some with a concrete frame of piers
    const nv = (k) => hash2(p.index, k, 67);
    p.wall = pickBrick(new RNG(`nu-${p.seed}`), 0, [3, 1.5, 0.4, 2.5]);
    p.stone = mat(L.CONCRETE, nv(5) < 0.5 ? T(1.12, 1.08, 1.0) : T(0.95, 0.93, 0.9), { grime: 0.45 });
    p.trim = p.base = p.bands = p.stone;
    p.deepReveal = 0.55;
    p.ww = p.bay.cell * (0.66 + 0.12 * nv(1));
    const pat = nv(2) < 0.5 ? 6 : nv(2) < 0.8 ? 7 : 4;
    for (const fl of p.floors) if (fl.row) Object.assign(fl.row, { pattern: pat, lintel: 'none', sill: 0.75, h: fl.y1 - fl.y0 - 1.25 });
    p.cornice = 'none';
    p.parapet = 0.8;
    p.parapetPanel = null;
    p.fins = nv(3) < 0.35;
    p.finMat = p.stone;
    p.frame = nv(4) < 0.6 ? FRAME.bronze : FRAME.black;
    p.officeRows = true;
    p.curtainP = 0.4;
  } else if (hsq && !classic) {
    // Harvard Square: brick of every shade (some painted), metal or corbelled cornices, mixed sash
    const hv = (k) => hash2(p.index, k, 73);
    if (hv(1) < 0.18) p.wall = mat(L.BRICK, [T(1.1, 1.02, 0.86), T(0.6, 0.62, 0.6), T(0.45, 0.16, 0.12)][Math.floor(hv(2) * 3)], { rec: 0.9, grime: 0.45 });
    p.cornice = hv(3) < 0.5 ? 'bracket' : 'corbel';
    if (p.cornice === 'bracket') p.trim = mat(L.PAINT, [PAINT.cream, PAINT.green, T(0.2, 0.2, 0.21), PAINT.oxblood][Math.floor(hv(4) * 4)], { grime: 0.35 });
    const pat = [1, 2, 3, 5][Math.floor(hv(5) * 4)];
    for (const fl of p.floors) if (fl.row) fl.row.pattern = pat;
    // the flats and offices over the shops hang shades and blinds in most windows
    p.curtainP = 0.8;
  } else if (bri) {
    // Brighton Avenue: low shop blocks with a raised name panel over the parapet
    const bv = (k) => hash2(p.index, k, 79);
    if (bv(1) < 0.25) p.wall = mat(L.BRICK, [T(1.0, 0.82, 0.58), T(1.12, 1.06, 0.92), T(0.78, 0.52, 0.36)][Math.floor(bv(2) * 3)], { rec: 1, grime: 0.5 });
    p.base = p.wall;
    p.parapetPanel = W > 8 && bv(3) < 0.7 ? (bv(4) < 0.55 ? 'stepped' : 'pediment') : null;
  }
  p.top = p.H + p.parapet;
}

function planTower(p, rng, d) {
  p.fam = 'tower';
  const mid = p.style === 'midcentury_tower';
  const st = mid ? 'midrise_modern' : p.style;
  const [f0, f1] = d.floors;
  let floorsN;
  if (st === 'skyscraper') floorsN = Math.round(f0 + (f1 - f0) * Math.pow(rng.next(), 1.6));
  else if (st === 'highrise') floorsN = rng.bool(0.4) ? Math.round(f0 + (f1 - f0) * Math.pow(rng.next(), 1.4)) : rng.int(f0, Math.min(f1, f0 + 8));
  else floorsN = rng.int(f0, f1);
  // keep towers proportionate to their footprint
  const minSide = Math.min(p.W, p.D);
  floorsN = Math.max(f0, Math.min(floorsN, Math.floor((minSide * 7) / 3.8)));
  const fh = st === 'midrise_modern' ? 3.1 : 3.8;
  const baseH = rng.float(5.5, 7.5);
  const skins = {
    skyscraper: [['curtain', 5], ['grid', 3], ['ribbon', 2]],
    highrise: [['curtain', 3], ['grid', 3], ['ribbon', 2], ['punched', 2]],
    glass_modern: [['curtain', 6], ['grid', 2], ['ribbon', 1]],
    midrise_modern: mid ? [['grid', 4], ['ribbon', 3], ['punched', 2]] : [['punched', 4], ['ribbon', 3], ['grid', 2]],
  }[st];
  const skin = rng.weighted(skins);
  p.skin = skin;
  p.fh = fh;
  p.floorsN = floorsN;
  // tiers with setbacks
  const totalH = baseH + (floorsN - 1) * fh;
  const tiers = [];
  const inset0 = st === 'midrise_modern' ? 0 : rng.float(0, 1.5);
  let x0 = inset0, x1 = p.W - inset0, z0 = -p.D + inset0, z1 = -inset0;
  const podium = st !== 'midrise_modern' && rng.bool(0.55) && floorsN > 10;
  let y = 0;
  if (podium) {
    const pf = rng.int(2, 4);
    const ph = baseH + (pf - 1) * fh;
    tiers.push({ x0: 0, x1: p.W, z0: -p.D, z1: 0, y0: 0, y1: ph, skin: 'podium', base: true });
    y = ph;
    const ins = Math.min(5, minSide * 0.12);
    x0 = ins;
    x1 = p.W - ins;
    z0 = -p.D + ins;
    z1 = -ins * rng.float(0.6, 1.2);
  }
  const nSet = mid ? 0 : floorsN > 28 ? rng.int(1, 2) : floorsN > 16 && rng.bool(0.5) ? 1 : 0;
  const segH = (totalH - y) / (nSet + 1);
  for (let k = 0; k <= nSet; k++) {
    const y1 = k === nSet ? totalH : y + Math.round(segH / fh) * fh;
    tiers.push({ x0, x1, z0, z1, y0: y, y1, skin, base: y === 0 });
    y = y1;
    const sx = Math.min((x1 - x0) * 0.12, rng.float(1.5, 4)), sz = Math.min((z1 - z0) * 0.12, rng.float(1.5, 4));
    x0 += sx;
    x1 -= sx;
    z0 += sz;
    z1 -= sz * rng.float(0.5, 1.2);
  }
  p.tiers = tiers;
  p.H = totalH;
  p.baseH = baseH;
  const glassTint = rng.int(0, 4);
  p.glassTint = glassTint;
  const cladding = {
    grid: rng.pick([mat(L.ASHLAR, T(1.15, 1.08, 0.95), { grime: 0.35 }), mat(L.CONCRETE, T(1.3, 1.25, 1.15), { grime: 0.3 }), mat(L.GRANITE, rng.pick(GRANITE), { grime: 0.3 }), mat(L.PANEL, T(1.3, 1.3, 1.32), { grime: 0.15 })]),
    ribbon: rng.pick([mat(L.CONCRETE, T(1.25, 1.2, 1.1), { grime: 0.4 }), mat(L.PANEL, T(1.2, 1.2, 1.25), { grime: 0.15 }), pickBrick(rng, 0), mat(L.GRANITE, T(0.6, 0.58, 0.58), { grime: 0.2 })]),
    punched: rng.pick([pickBrick(rng, 0.3), mat(L.CONCRETE, T(1.2, 1.15, 1.05), { grime: 0.45 }), mat(L.STUCCO, T(1.1, 1.05, 0.95), { grime: 0.35 })]),
    curtain: mat(L.PANEL, rng.pick([T(0.25, 0.27, 0.3), T(1.2, 1.2, 1.22), T(0.35, 0.28, 0.2)]), { grime: 0.1 }),
  };
  p.clad = cladding[skin];
  p.mullion = mat(L.PANEL, rng.pick([T(1.25, 1.25, 1.28), T(0.3, 0.3, 0.32), T(0.45, 0.36, 0.26)]), { grime: 0.05 });
  p.base = rng.bool(0.6) ? mat(L.POLISHED, rng.pick([T(0.8, 0.8, 0.8), T(1.2, 1.0, 0.95), T(0.55, 0.55, 0.58)]), { grime: 0.1 }) : mat(L.GRANITE, rng.pick(GRANITE), { grime: 0.25 });
  p.frame = skin === 'punched' ? rng.pick([FRAME.alu, FRAME.bronze, FRAME.white]) : skin === 'curtain' ? FRAME.alu : rng.pick([FRAME.alu, FRAME.bronze]);
  p.cellW = skin === 'curtain' ? 1.5 : skin === 'punched' ? rng.float(2.6, 3.4) : skin === 'grid' ? rng.float(1.5, 2.2) : 1.5;
  p.balconies = st === 'midrise_modern' && skin !== 'curtain' && rng.bool(0.5);
  // per-tower grid: module width, spandrel depth, deep-fin rhythm; some towers notch their corners
  const th = (k) => hash2(p.index, 21, k);
  if (skin === 'curtain') p.cellW = 1.2 + th(1) * 1.8;
  p.spandrel = 0.6 + th(2) * 0.75;
  p.finEvery = 2 + Math.floor(th(3) * 4);
  p.finD = 0.18 + th(4) * 0.4;
  p.notch = st !== 'midrise_modern' && th(5) < 0.55 ? 0.8 + th(6) * 1.0 : 0;
  p.crown = st !== 'midrise_modern' && floorsN > 14 ? rng.weighted([['penthouse', 3], ['stepped', 2.2], ['pyramid', 1.4], ['spire', 0.8], ['slant', 1]]) : 'penthouse';
  p.crownLit = st !== 'midrise_modern' && floorsN > 12 && rng.bool(0.6);
  p.crownMat = rng.pick([mat(L.SLATE, T(0.75, 0.78, 0.82), { grime: 0.2 }), mat(L.PAINT, T(0.42, 0.66, 0.56), { grime: 0.35 }), mat(L.POLISHED, T(0.32, 0.36, 0.42), { grime: 0 })]);
  const retail = p.retail || st === 'glass_modern';
  p.shop = retail && rng.bool(0.6) ? { sign: -1, awning: -1, blade: -1 } : null;
  p.kind = st === 'midrise_modern' || (st === 'highrise' && skin === 'punched') ? KIND.res : KIND.office;
  p.litP = p.kind === KIND.office ? 0.5 : 0.6;
  p.curtainP = p.kind === KIND.res ? 0.7 : 0.3;
  if (mid) {
    // mid-century slab: precast concrete grid or ribbon (a few brick-clad punched slabs), deep fins,
    // dormitory rooms or offices, a plain mechanical penthouse
    const cv = (k) => hash2(p.index, k, 71);
    const conc = mat(L.CONCRETE, cv(1) < 0.5 ? T(1.15, 1.1, 1.02) : T(0.95, 0.93, 0.9), { grime: 0.5 });
    p.clad = skin === 'punched' && cv(2) < 0.4 ? pickBrick(new RNG(`mid-${p.seed}`), 0, [2, 2, 1, 1]) : conc;
    p.base = conc;
    p.frame = cv(3) < 0.6 ? FRAME.bronze : FRAME.alu;
    p.balconies = false;
    if (skin === 'grid') p.cellW = 1.6 + 0.8 * cv(4);
    p.spandrel = 0.9 + 0.5 * cv(5);
    p.finEvery = 1 + Math.floor(cv(6) * 2);
    p.finD = 0.3 + 0.35 * cv(7);
    p.kind = cv(8) < 0.7 ? KIND.res : KIND.office;
    p.litP = p.kind === KIND.office ? 0.5 : 0.6;
    p.curtainP = p.kind === KIND.res ? 0.75 : 0.3;
    p.shop = null;
  }
  p.roofStuff = { hvac: true, antenna: rng.bool(0.5), tank: false };
  p.top = totalH + (p.crown === 'spire' ? 45 : p.crown === 'pyramid' || p.crown === 'stepped' ? 22 : p.crown === 'slant' ? 14 : 9);
}

// =================================================================================================
// WESTWARD DISTRICT STYLES (Allston-Brighton, BU, Northeastern, Harvard)
//   triple_decker          clapboard three-deckers with stacked porches and a bay (detached, yards)
//   brighton_commercial    one- and two-storey brick shop blocks
//   bu_brownstone          Bay State Road brick and brownstone bow fronts
//   midcentury_tower       BU / Northeastern precast concrete towers
//   campus_brick           Northeastern brick mid-rise with cast-concrete bands, deep windows
//   georgian_hall          Harvard Yard / HBS red brick halls: white trim, slate roof, cupola
//   harvard_sq_commercial  mixed brick commercial blocks with storefronts
// =================================================================================================

/** A district style's storey range, narrowed to its district's own range where the two overlap. */
function styleFloors(d, r) {
  if (!d.id) return { ...d, floors: r };
  const a = Math.max(r[0], d.floors[0]), b = Math.min(r[1], d.floors[1]);
  return { ...d, floors: a <= b ? [a, b] : r };
}

/** Bay State Road: more brick fronts with limestone trim, bowed or angled bays most of the way up. */
function planBayState(p) {
  const h = (k) => hash2(p.index, k, 53);
  const r = new RNG(`bay-state-${p.seed}`);
  if (h(1) < 0.62) {
    p.isBrownstone = false;
    p.wall = pickBrick(r, 0.05, [2, 1.6, 2.2, 3]);
    p.stone = mat(L.ASHLAR, r.pick(h(2) < 0.6 ? LIMESTONE : BROWNSTONE), { grime: 0.5 });
    p.trim = p.stone;
  }
  if (!p.shop && p.bay.n === 3 && h(3) < 0.8) p.bow = { type: h(4) < 0.68 ? 'bow' : 'bay', proj: 1.05 + 0.35 * h(5), top: p.floors.length - 1 - (h(6) < 0.3 ? 1 : 0) };
  p.roof = h(7) < 0.4 ? 'mansard' : 'flat';
  p.top = p.H + (p.roof === 'mansard' ? p.mansardH : 0.35);
}

// painted siding of the three-deckers: greys, blues, sage, butter, buff, tan, rose and slate, none of
// them brilliant white (a sunlit white board wall read as a blown-out sheet)
const SIDING = [T(0.72, 0.73, 0.71), T(0.56, 0.64, 0.7), T(0.6, 0.64, 0.52), T(0.82, 0.74, 0.5), T(0.7, 0.69, 0.64), T(0.66, 0.58, 0.46), T(0.66, 0.48, 0.44), T(0.44, 0.5, 0.57), T(0.5, 0.54, 0.46), T(0.78, 0.72, 0.62), T(0.36, 0.43, 0.5), T(0.55, 0.38, 0.32)];

function planTripleDecker(p, rng, d) {
  p.fam = 'triple';
  const tv = (k) => hash2(p.index, k, 47);
  // a detached house on its lot: side yards (one wide enough for a driveway), a front yard and a
  // back yard
  const lotW = p.W;
  const Wh = Math.max(6.2, Math.min(lotW - 1.4, 7.2 + 1.8 * tv(1)));
  p.lotW = lotW;
  p.xOff = Math.max(0, lotW - Wh) * (0.15 + 0.7 * tv(2));
  p.W = Wh;
  p.endL = p.endR = true;
  const floorsN = Math.max(2, Math.min(3, d.floors[1]));
  const fnd = 0.7 + 0.25 * tv(4);
  const nR = Math.max(3, Math.round(fnd / 0.19));
  p.stepRun = (nR - 1) * 0.27;
  p.yard = Math.max(2.9 + 1.6 * tv(3), p.stepRun + 1.6);
  p.porchDep = Math.max(1.4, Math.min(2.3, p.yard - p.stepRun - 0.15));
  p.D = p.yard + Math.max(9, Math.min(15.5, p.D - p.yard - 3.5));
  const fh = 2.9 + 0.12 * tv(5);
  const pattern = tv(6) < 0.55 ? 1 : tv(6) < 0.85 ? 2 : 3;
  p.ww = 0.8 + 0.12 * tv(7);
  const wh = 1.5 + 0.18 * tv(8);
  const fl = [{ y0: 0, y1: fnd, row: null }];
  let y = fnd;
  for (let i = 0; i < floorsN; i++) {
    fl.push({ y0: y, y1: y + fh, row: { sill: 0.78, h: wh, pattern, lintel: 'casing' } });
    y += fh;
  }
  p.floors = fl;
  p.H = y + 0.8;
  p.bay = { x0: 0.15, cell: (Wh - 0.3) / 3, n: 3 };
  p.bowSide = tv(9) < 0.5 ? 0 : 2;
  p.doorBay = 1;
  p.bow = { type: 'bay', proj: 0.55 + 0.15 * tv(10), top: fl.length - 1 };
  p.gable = tv(12) < 0.35;
  p.gableRise = Wh * 0.5 * (0.62 + 0.2 * tv(13));
  const vinyl = tv(14) < 0.55;
  p.wall = mat(L.CLAPBOARD, SIDING[Math.floor(tv(15) * SIDING.length)], { grime: vinyl ? 0.12 : 0.32 });
  const tr = tv(16);
  p.trim = mat(L.PAINT, tr < 0.72 ? T(0.8, 0.8, 0.77) : tr < 0.86 ? PAINT.cream : tr < 0.94 ? T(0.3, 0.32, 0.3) : PAINT.oxblood, { grime: 0.3 });
  p.stone = p.trim;
  p.frame = tv(17) < 0.7 ? FRAME.white : tv(17) < 0.9 ? FRAME.black : FRAME.brown;
  p.found = tv(18) < 0.6 ? mat(L.CONCRETE, T(0.95, 0.93, 0.88), { grime: 0.55 }) : mat(L.BRICK, T(0.9, 0.85, 0.82), { grime: 0.6 });
  p.deck = mat(L.PAINT, tv(19) < 0.5 ? T(0.42, 0.44, 0.42) : T(0.34, 0.26, 0.2), { grime: 0.35 });
  p.roofM = mat(L.SLATE, tv(20) < 0.5 ? T(0.55, 0.52, 0.5) : T(0.42, 0.36, 0.32), { grime: 0.2 });
  p.doorColor = DOOR_COLORS[Math.floor(tv(21) * DOOR_COLORS.length)];
  p.roof = 'flat';
  p.parapet = 0.2;
  p.chimneys = tv(22) < 0.6 ? [{ x: tv(23) < 0.5 ? 0.35 : Wh - 0.35, z: -(p.D - p.yard) * 0.55, h: p.gable ? p.gableRise * 0.5 + 1.0 : 1.1 }] : [];
  p.roofStuff = { hatch: !p.gable, antenna: !p.gable && rng.bool(0.15) };
  p.curtainP = 0.85;
  p.litP = 0.62;
  p.top = p.H + (p.gable ? p.gableRise : 0.3);
}

function planGeorgian(p, rng, d) {
  p.fam = 'georgian';
  const gv = (k) => hash2(p.index, k, 61);
  const floorsN = rng.int(d.floors[0], d.floors[1]);
  const W = p.W;
  p.bay = bays(W, 2.7, 3.3, 1.3);
  p.ww = Math.min(1.15, p.bay.cell * 0.42);
  // a raised ground floor over a granite water table
  const wt = gv(1) < 0.5 ? 0.85 : 0.45;
  const lintel = gv(2) < 0.55 ? 'key' : 'flat';
  // a hierarchy of storeys rather than one window stamped up the wall: arched or keystoned windows
  // on the raised ground floor, a tall piano nobile, plainer middle floors and short attic squares
  const archG = gv(12) < 0.45;
  const fl = [];
  let y = 0;
  for (let i = 0; i < floorsN; i++) {
    const top = i === floorsN - 1 && i > 0;
    const h = i === 0 ? 3.7 + wt : top ? 3.2 : 3.5;
    const wh = i === 0 ? 2.15 : top ? 1.45 : i === 1 ? 2.3 : 1.95;
    const lt = i === 0 ? (archG ? 'none' : lintel) : i === 1 ? 'key' : top ? 'flat' : lintel === 'key' ? 'flat' : 'key';
    fl.push({ y0: y, y1: y + h, row: { sill: i === 0 ? wt + 0.75 : 0.85, h: wh, pattern: 3, lintel: lt, arch: i === 0 && archG ? 1 : 0 } });
    y += h;
  }
  p.floors = fl;
  p.waterTable = wt;
  p.corniceH = 0.92;
  p.H = y + 0.55;
  p.wall = pickBrick(rng, 0, [2, 0.6, 0, 3]);
  p.trim = mat(L.PAINT, PAINT.white, { grime: 0.22 });
  p.portico = W > 28 && p.D > 13 && gv(5) < 0.4;
  p.stone = p.portico || gv(3) < 0.6 ? p.trim : mat(L.ASHLAR, rng.pick(LIMESTONE), { grime: 0.45 });
  p.base = mat(L.GRANITE, GRANITE[Math.floor(gv(10) * 4)], { grime: 0.4 });
  p.frame = FRAME.white;
  p.roof = 'gable';
  p.endL = p.endR = true;
  p.cupola = W > 24 && gv(4) < 0.75;
  p.cupolaGold = gv(11) < 0.45;
  p.pediment = !p.portico && W > 22 && gv(6) < 0.6;
  p.quoins = gv(7) < 0.45;
  const run = Math.max(2, Math.round(wt / 0.17)) * 0.3;
  p.yard = p.portico ? 4.6 : Math.max(run + 0.6, Math.min(5, p.D * 0.18));
  const Dm = p.D - p.yard;
  p.chimneys = gv(8) < 0.92 ? [{ x: 0.4, z: -Dm / 2, h: 1.5 }, { x: W - 0.4, z: -Dm / 2, h: 1.5 }] : [];
  p.roofStuff = {};
  p.officeRows = gv(9) < 0.5;
  p.curtainP = p.officeRows ? 0.4 : 0.7;
  p.litP = 0.55;
  p.doorColor = rng.pick([T(0.03, 0.09, 0.05), T(0.04, 0.04, 0.04), T(0.38, 0.04, 0.04), T(0.03, 0.06, 0.16)]);
  p.top = p.H + Dm * 0.25 + (p.cupola ? 4.6 : 1.6);
}

/** After all plans exist: record neighbor heights so party walls are only built where exposed. */
export function linkNeighbors(plans) {
  const byRun = new Map();
  for (const p of plans) {
    const k = p.fp.run;
    if (!byRun.has(k)) byRun.set(k, []);
    byRun.get(k).push(p);
  }
  for (const list of byRun.values()) {
    list.sort((a, b) => a.fp.slot - b.fp.slot);
    for (let i = 0; i < list.length; i++) {
      const p = list[i];
      const l = list[i - 1], r = list[i + 1];
      // a neighbor whose facade sits at a different depth exposes this side wall in front of it
      const plane = (q) => q.yard + (q.fp.setback || 0);
      p.neighborL = l && !p.endL && Math.abs(plane(l) - plane(p)) < 0.05 ? Math.min(l.H, p.top) : 0;
      p.neighborR = r && !p.endR && Math.abs(plane(r) - plane(p)) < 0.05 ? Math.min(r.H, p.top) : 0;
      p.nbYardL = l ? l.yard : 0;
      p.nbYardR = r ? r.yard : 0;
      // and one that is shallower leaves the back of this side wall exposed from the ground up
      p.nbDepthL = p.neighborL > 0 ? l.D - l.yard : 0;
      p.nbDepthR = p.neighborR > 0 ? r.D - r.yard : 0;
    }
  }
}

// =================================================================================================
// EMISSION HELPERS
// =================================================================================================

function winData(p, kind, pattern, frame, floorIdx, rd, extra = {}) {
  const W = [0, p.seed + floorIdx * 7.31 + (extra.seedOff || 0), kind, flagsOf(pattern, frame, extra.arch || 0, extra.solid || 0, extra.tint || 0)];
  // litP's integer part carries the reveal depth in cm (the window shader casts the reveal's sun shadow)
  const W2 = [p.horizonY, Math.round(Math.min(rd || 0, 0.9) * 100) + Math.min(extra.litP ?? p.litP, 0.99), extra.depth ?? (kind === KIND.office ? 7 : kind === KIND.shop ? 6 : 4.5), p.curtainP];
  return { W, W2 };
}

/** Beam (square section `s`) between two local points in frame F. */
function beam(f, F, ax, ay, az, bx, by, bz, s, m) {
  // build an orthonormal basis around the beam axis
  let dx = bx - ax, dy = by - ay, dz = bz - az;
  const len = Math.hypot(dx, dy, dz);
  if (len < 1e-4) return;
  dx /= len;
  dy /= len;
  dz /= len;
  let ux = 0, uy = 1, uz = 0;
  if (Math.abs(dy) > 0.9) {
    ux = 1;
    uy = 0;
  }
  // v = d x u, u' = v x d
  let vx = dy * uz - dz * uy, vy = dz * ux - dx * uz, vz = dx * uy - dy * ux;
  const vl = Math.hypot(vx, vy, vz);
  vx /= vl;
  vy /= vl;
  vz /= vl;
  ux = vy * dz - vz * dy;
  uy = vz * dx - vx * dz;
  uz = vx * dy - vy * dx;
  const h = s / 2;
  const corners = [
    [-1, -1],
    [1, -1],
    [1, 1],
    [-1, 1],
  ];
  const P = (c, t) => {
    const [a, b] = corners[c];
    const bx_ = t ? bx : ax, by_ = t ? by : ay, bz_ = t ? bz : az;
    return [bx_ + (ux * a + vx * b) * h, by_ + (uy * a + vy * b) * h, bz_ + (uz * a + vz * b) * h];
  };
  for (let c = 0; c < 4; c++) {
    const c2 = (c + 1) % 4;
    const [a0, b0] = corners[c], [a1, b1] = corners[c2];
    const nx = (ux * (a0 + a1) + vx * (b0 + b1)) * 0.5, ny = (uy * (a0 + a1) + vy * (b0 + b1)) * 0.5, nz = (uz * (a0 + a1) + vz * (b0 + b1)) * 0.5;
    const nl = Math.hypot(nx, ny, nz) || 1;
    f.quadL(F, [P(c, 0), P(c2, 0), P(c2, 1), P(c, 1)], [nx / nl, ny / nl, nz / nl], m, [0, 0, s, 0, s, len, 0, len]);
  }
}

/** Ordering check: quad P(c,0),P(c2,0),P(c2,1),P(c,1) may be inward; flip using the normal. */

function railing(f, F, x0, x1, y, z, h, m, spacing = 0.13) {
  // top rail, bottom rail, balusters along x at depth z
  const len = x1 - x0;
  f.box(F, x0, x1, y + h - 0.045, y + h, z - 0.025, z + 0.025, m, 63);
  f.box(F, x0, x1, y + 0.08, y + 0.11, z - 0.015, z + 0.015, m, 1 | 2 | 4 | 16 | 32);
  // balusters a little sparser and stouter than life: 2 cm bars shimmer once they fall under a pixel
  const n = Math.max(2, Math.round(len / (FINE ? spacing * 1.2 : 1.4)));
  const t = FINE ? 0.015 : 0.02;
  for (let i = 0; i <= n; i++) {
    const x = x0 + (len * i) / n;
    f.box(F, x - t, x + t, y, y + h - 0.045, z - t, z + t, m, 1 | 2 | 16 | 32);
  }
}
/** Railing running along z (perpendicular to the facade) at x. */
function railingZ(f, F, x, za, zb, y, h, m, spacing = 0.13) {
  const z0 = Math.min(za, zb), z1 = Math.max(za, zb);
  f.box(F, x - 0.025, x + 0.025, y + h - 0.045, y + h, z0, z1, m, 63);
  const n = Math.max(1, Math.round((z1 - z0) / (FINE ? spacing * 1.2 : 1.4)));
  for (let i = 0; i <= n; i++) {
    const z = z0 + ((z1 - z0) * i) / n;
    f.box(F, x - 0.015, x + 0.015, y, y + h - 0.045, z - 0.015, z + 0.015, m, 1 | 2 | 16 | 32);
  }
}

// cornice profiles: [z, y] from the wall outward/up, back to wall
const PROFILES = {
  bracket: [[0, 0], [0.07, 0], [0.07, 0.06], [0.05, 0.08], [0.05, 0.5], [0.14, 0.52], [0.14, 0.58], [0.55, 0.64], [0.57, 0.7], [0.57, 0.82], [0.64, 0.86], [0.64, 0.92], [0, 0.92]],
  stone: [[0, 0], [0.12, 0], [0.12, 0.1], [0.08, 0.14], [0.08, 0.62], [0.2, 0.66], [0.2, 0.74], [0.95, 0.84], [0.98, 0.94], [0.98, 1.12], [1.1, 1.2], [1.1, 1.3], [0, 1.3]],
  corbel: [[0, 0], [0.06, 0], [0.06, 0.15], [0.12, 0.15], [0.12, 0.3], [0.18, 0.3], [0.18, 0.45], [0.26, 0.45], [0.26, 0.62], [0, 0.62]],
  simple: [[0, 0], [0.08, 0], [0.08, 0.2], [0.22, 0.26], [0.24, 0.4], [0, 0.4]],
  hood: [[0, 0], [0.06, 0], [0.06, 0.24], [0.16, 0.26], [0.17, 0.34], [0, 0.34]],
  course: [[0, 0], [0.07, 0], [0.07, 0.06], [0.1, 0.1], [0.1, 0.22], [0, 0.22]],
  sillcourse: [[0, 0], [0.06, 0], [0.08, 0.1], [0.08, 0.14], [0, 0.14]],
};
function profH(name) {
  const pr = PROFILES[name];
  return pr[pr.length - 1][1];
}

// =================================================================================================
// FACADE GRID (punched windows with real reveals)
// =================================================================================================

/**
 * spec: { W, x0, cell, n, ww, wall, stone, trim, frame, kind, reveal, floors:[{y0,y1,row,fi}],
 *         skip(fi, bay) -> 'hide' | 'solid' | null, custom: [{fi, xa, xb, fn}] }
 */
function facadeGrid(E, p, F, s) {
  const f = E.f;
  const lod0 = E.lod0;
  const wallR = withAO(s.wall, 0.72);
  for (const fl of s.floors) {
    const { y0, y1, row, fi } = fl;
    const cust = (s.custom || []).filter((c) => c.fi === fi);
    if (!row) {
      // solid floor (maybe with custom openings, e.g. a storefront)
      if (!cust.length) f.rect(F, 0, s.W, y0, y1, 0, s.wall, s.uo);
      else {
        let prev = 0;
        for (const c of cust.sort((a, b) => a.xa - b.xa)) {
          f.rect(F, prev, c.xa, y0, y1, 0, s.wall, s.uo);
          if (c.top != null) f.rect(F, c.xa, c.xb, Math.min(y1, c.top), y1, 0, s.wall, s.uo);
          c.fn(E, F, c.xa, c.xb, y0, Math.min(y1, c.top ?? y1));
          prev = c.xb;
        }
        f.rect(F, prev, s.W, y0, y1, 0, s.wall, s.uo);
      }
      continue;
    }
    const wy0 = y0 + row.sill, wy1 = Math.min(y1 - 0.12, wy0 + row.h);
    const ww = row.ww || s.ww;
    // openings
    const opens = [];
    for (let i = 0; i < s.n; i++) {
      const sk = s.skip ? s.skip(fi, i) : null;
      if (sk === 'hide') continue;
      const xc = s.x0 + (i + 0.5) * s.cell;
      if (sk === 'solid') continue;
      if (row.pair) for (const dx of [-0.25, 0.25]) opens.push({ xa: xc + dx * s.cell - ww / 2, xb: xc + dx * s.cell + ww / 2, i, win: true, half: true });
      else opens.push({ xa: xc - ww / 2, xb: xc + ww / 2, i, win: true });
    }
    for (const c of cust) opens.push({ xa: c.xa, xb: c.xb, c });
    opens.sort((a, b) => a.xa - b.xa);
    // hidden bays (behind a bow) leave the wall out entirely
    const hidden = [];
    if (s.skip) for (let i = 0; i < s.n; i++) if (s.skip(fi, i) === 'hide') hidden.push([s.x0 + i * s.cell, s.x0 + (i + 1) * s.cell]);
    const segs = (a, b, ya, yb, list, drip = 0) => {
      // emit [a,b] minus hidden & given ranges
      const cuts = [...hidden, ...(list || [])].sort((u, v) => u[0] - v[0]);
      let x = a;
      const put = (x0, x1) => (drip ? f.rectDrip(F, x0, x1, ya, yb, 0, s.wall, s.uo, drip) : f.rect(F, x0, x1, ya, yb, 0, s.wall, s.uo));
      for (const [ca, cb] of cuts) {
        if (cb <= x || ca >= b) continue;
        if (ca > x) put(x, ca);
        x = Math.max(x, cb);
      }
      if (x < b) put(x, b);
    };
    const custRanges = cust.map((c) => [c.xa, c.xb]);
    if (lod0 && s.wall.grime > 0.15) {
      // rain-drip streaks below each sill
      const under = opens.filter((o) => o.win).map((o) => [o.xa - 0.08, o.xb + 0.08]);
      segs(0, s.W, y0, wy0, [...custRanges, ...under]);
      for (const [a, b] of under) segs(a, b, y0, wy0, custRanges, 0.85 + 0.15 * hash2(p.index, fi, a));
    } else segs(0, s.W, y0, wy0, custRanges);
    const topFloor = fi === s.floors[s.floors.length - 1].fi;
    segs(0, s.W, wy1, y1, custRanges, lod0 && topFloor && s.wall.grime > 0.15 ? 0.9 : 0);
    // piers
    let prev = 0;
    for (const o of opens) {
      if (o.xa > prev) segs(prev, o.xa, wy0, wy1, null);
      prev = Math.max(prev, o.xb);
    }
    if (prev < s.W) segs(prev, s.W, wy0, wy1, null);
    for (const o of opens) {
      if (o.c) {
        // custom openings occupy the whole floor height
        f.rect(F, o.xa, o.xb, o.c.top ?? y1, y1, 0, s.wall, s.uo);
        o.c.fn(E, F, o.xa, o.xb, y0, o.c.top ?? y1);
        continue;
      }
      windowUnit(E, p, F, o.half ? { ...s, cell: s.cell / 2 } : s, row, fi, o.i, o.xa, o.xb, wy0, wy1, y0, y1, wallR);
    }
  }
}

function windowUnit(E, p, F, s, row, fi, bayI, xa, xb, wy0, wy1, y0, y1, wallR) {
  const f = E.f;
  const rd = s.reveal ?? 0.22;
  const arch = row.arch ? 1 : 0;
  const ww = xb - xa;
  let springY = wy1;
  if (arch) {
    springY = wy1 - ww / 2;
    archSpandrel(f, F, xa, xb, springY, wy1, s.wall, s.uo);
  }
  // reveals
  f.quadL(F, [[xa, wy0, 0], [xa, wy0, -rd], [xa, springY, -rd], [xa, springY, 0]], [1, 0, 0], wallR, [0, wy0, rd, wy0, rd, springY, 0, springY]);
  f.quadL(F, [[xb, wy0, -rd], [xb, wy0, 0], [xb, springY, 0], [xb, springY, -rd]], [-1, 0, 0], wallR, [0, wy0, rd, wy0, rd, springY, 0, springY]);
  if (arch) archReveal(f, F, xa, xb, springY, rd, wallR);
  else f.quadL(F, [[xa, wy1, -rd], [xb, wy1, -rd], [xb, wy1, 0], [xa, wy1, 0]], [0, -1, 0], wallR, [xa, 0, xb, 0, xb, rd, xa, rd]);
  const hasSill = row.sillStone !== false && s.stone;
  if (!hasSill) f.quadL(F, [[xa, wy0, 0], [xb, wy0, 0], [xb, wy0, -rd], [xa, wy0, -rd]], [0, 1, 0], wallR, [xa, 0, xb, 0, xb, rd, xa, rd]);
  // glass
  const kind = row.kind ?? s.kind ?? KIND.res;
  const { W, W2 } = winData(p, kind, row.pattern ?? 1, s.frame, fi, rd, { arch });
  W[0] = wy0 - y0;
  const cellH = y1 - y0;
  E.w.rect(F, xa, xb, wy0, wy1, -rd, s.x0, y0, [s.cell, cellH, ww, wy1 - wy0], W, W2);
  if (!E.lod0) return;
  // sill
  // (mid-distance cells, and the secondary walls, drop the tiny side / under faces)
  const fc = FINE && !s.lite ? 1 | 2 | 4 | 8 | 16 : 4 | 16;
  if (hasSill) f.box(F, xa - 0.07, xb + 0.07, wy0 - 0.1, wy0 + 0.035, -rd, 0.075, s.stone, fc | 8);
  // lintel
  const lt = row.lintel;
  if (lt === 'flat' || lt === 'key') {
    f.box(F, xa - 0.1, xb + 0.1, wy1, wy1 + 0.3, 0, 0.055, s.stone, fc);
    if (lt === 'key') f.box(F, (xa + xb) / 2 - 0.11, (xa + xb) / 2 + 0.11, wy1 - 0.04, wy1 + 0.36, 0, 0.09, s.stone, fc);
  } else if (lt === 'hood') {
    f.profile(F, xa - 0.18, xb + 0.18, PROFILES.hood.map(([z, y]) => [z, y + wy1 + 0.02]), s.trim);
    // little console brackets
    if (FINE) for (const x of [xa - 0.13, xb + 0.05]) f.box(F, x, x + 0.08, wy1 - 0.32, wy1 + 0.02, 0, 0.13, s.trim, 1 | 2 | 8 | 16);
  } else if (lt === 'casing') {
    // painted wood casing on frame houses: side boards and a head board with a drip cap
    const tm = s.trim || s.stone;
    f.box(F, xa - 0.11, xb + 0.11, wy1, wy1 + 0.17, 0, 0.04, tm, fc);
    f.box(F, xa - 0.13, xb + 0.13, wy1 + 0.17, wy1 + 0.22, 0, 0.07, tm, fc);
    f.box(F, xa - 0.11, xa, wy0, wy1, 0, 0.035, tm, 1 | 2 | 16);
    f.box(F, xb, xb + 0.11, wy0, wy1, 0, 0.035, tm, 1 | 2 | 16);
  } else if (lt === 'arch') {
    const dark = withAO(s.wall, 0.85);
    f.box(F, xa - 0.06, xb + 0.06, wy1, wy1 + 0.24, 0, 0.05, dark, 1 | 2 | 4 | 8 | 16);
  }
  if (arch && s.stone) {
    // keystone on arched openings
    f.box(F, (xa + xb) / 2 - 0.13, (xa + xb) / 2 + 0.13, wy1 - 0.08, wy1 + 0.32, 0, 0.1, s.stone, 1 | 2 | 4 | 8 | 16);
  }
  // shutters
  if (s.shutters && !arch) {
    const sw = ww * 0.5;
    const sm = s.shutters;
    for (const [a, b] of [[xa - sw - 0.04, xa - 0.04], [xb + 0.04, xb + sw + 0.04]]) {
      // louvered panels recessed between stiles and rails (top, middle, bottom)
      f.quadL(F, [[a, wy0, 0.06], [b, wy0, 0.06], [b, wy1, 0.06], [a, wy1, 0.06]], [0, 0, 1], sm, [0, 0, 1, 0, 1, 1, 0, 1]);
      f.box(F, a, b, wy0, wy1, 0.02, 0.06, withAO(sm, 0.8), 1 | 2 | 4 | 8);
      if (FINE) {
        const fr = withAO(sm, 1.1), st = Math.min(0.06, (b - a) * 0.12), ym = (wy0 + wy1) / 2;
        f.box(F, a, a + st, wy0, wy1, 0.06, 0.085, fr, 1 | 2 | 4 | 16);
        f.box(F, b - st, b, wy0, wy1, 0.06, 0.085, fr, 1 | 2 | 4 | 16);
        for (const [r0, r1] of [[wy0, wy0 + 0.09], [ym - 0.04, ym + 0.04], [wy1 - 0.07, wy1]]) f.box(F, a + st, b - st, r0, r1, 0.06, 0.085, fr, 4 | 8 | 16);
        // shutter dog holding it open
        f.box(F, a < xa ? a - 0.06 : b + 0.02, a < xa ? a - 0.02 : b + 0.06, wy0 + 0.15, wy0 + 0.25, 0, 0.05, E.iron, 1 | 2 | 4 | 16);
      }
    }
  }
  // window air conditioners in some upper-floor apartment windows
  if (kind === KIND.res && fi > 0 && !arch && !(s.boxes && row.box) && ww > 0.7 && hash2(p.index * 17 + bayI, fi, 71) < (p.acP ?? 0.07)) {
    const ac = mat(L.PAINT, T(0.64, 0.63, 0.58), { grime: 0.6 });
    const cx = (xa + xb) / 2 + (hash2(p.index * 17 + bayI, fi, 72) - 0.5) * (ww - 0.66) * 0.8;
    const ay0 = wy0 + 0.03, ay1 = wy0 + 0.4;
    f.box(F, cx - 0.31, cx + 0.31, ay0, ay1, -rd + 0.06, 0.3, ac, 1 | 2 | 4 | 8 | 16);
    // dark louvered front grille and accordion side panels closing the sash gap
    f.quadL(F, [[cx - 0.27, ay0 + 0.04, 0.302], [cx + 0.27, ay0 + 0.04, 0.302], [cx + 0.27, ay1 - 0.05, 0.302], [cx - 0.27, ay1 - 0.05, 0.302]], [0, 0, 1], mat(L.LOUVER, T(0.6, 0.59, 0.55), { grime: 0.6 }), [0, 0, 1, 0, 1, 1, 0, 1]);
    f.box(F, xa + 0.04, xb - 0.04, ay0, ay1 + 0.02, -rd + 0.02, -rd + 0.05, mat(L.PAINT, T(0.6, 0.6, 0.58), { grime: 0.3 }), 16);
    if (FINE) f.box(F, cx - 0.25, cx - 0.21, ay0 - 0.25, ay0, 0, 0.26, E.iron, 1 | 2 | 8 | 16);
  }
  // window boxes
  if (s.boxes && row.box) {
    const bm = s.boxMat;
    // the box sits on the sill (its overhang carried by two iron brackets); soil shows under the lip
    const ys = wy0 + (hasSill ? 0.035 : 0), yt = ys + 0.24;
    f.box(F, xa - 0.02, xb + 0.02, ys, yt - 0.03, 0.0, 0.27, bm, 1 | 2 | 8 | 16);
    f.box(F, xa - 0.03, xb + 0.03, yt - 0.03, yt, 0.245, 0.285, bm, 1 | 2 | 4 | 8 | 16);
    f.box(F, xa, xb, yt - 0.06, yt - 0.045, 0.01, 0.25, mat(L.TAR, T(0.32, 0.22, 0.15), { grime: 0.2 }), 4);
    for (const x of [xa + 0.12, xb - 0.15]) {
      f.box(F, x, x + 0.03, ys - 0.3, ys, 0, 0.04, E.iron, 1 | 2 | 16);
      beam(f, F, x + 0.015, ys - 0.26, 0.03, x + 0.015, ys - 0.015, 0.24, 0.025, E.iron);
    }
    windowBoxPlants(E, p, F, xa, xb, yt - 0.05, fi * 31 + bayI);
  }
}

const FLOWERS = [T(1.7, 0.22, 0.22), T(1.85, 0.95, 1.25), T(1.9, 1.9, 1.8), T(1.05, 0.55, 1.6), T(1.95, 1.55, 0.35), T(1.9, 0.6, 0.2)];
/** Low foliage mound, flower clumps with ragged tops and trailing ivy over the box front. */
function windowBoxPlants(E, p, F, xa, xb, wy0, salt) {
  const f = E.f;
  const h = (k) => hash2(p.index * 7 + salt, k, 91);
  // planting scheme: mixed flowers, geraniums, clipped boxwood, trailing ivy, or grasses
  const kind = Math.floor(h(0) * 5);
  const mh = 0.04 + h(5) * 0.06;
  // box planting reads olive and shaded, not the lime of a sunlit lawn
  const leafMid = mat(L.FOLIAGE, T(0.72, 0.68, 0.62), { grime: 0 });
  f.box(F, xa - 0.03, xb + 0.03, wy0 - 0.04, wy0 + mh, 0.02, 0.29, leafMid, 1 | 2 | 4 | 16);
  const pal = kind === 1 ? [FLOWERS[h(1) < 0.6 ? 0 : 1], FLOWERS[h(2) < 0.7 ? 0 : 5]] : [FLOWERS[Math.floor(h(1) * FLOWERS.length)], FLOWERS[Math.floor(h(2) * FLOWERS.length)]];
  const leafDark = mat(L.FOLIAGE, T(0.5, 0.42, 0.44), { grime: 0 });
  if (!FINE) {
    // a rounded mound of leaves with the flowers in clumps along its crown (one painted slab read as
    // a flat card from across the street)
    const hh = kind === 2 ? 0.2 : 0.16 + mh;
    f.profile(F, xa, xb, [[0.28, wy0], [0.29, wy0 + hh * 0.45], [0.24, wy0 + hh * 0.85], [0.15, wy0 + hh], [0.06, wy0 + hh * 0.85], [0.03, wy0 + hh * 0.4]], kind === 2 ? leafDark : E.foliage);
    if (kind !== 2) {
      const fm = mat(L.PAINT, pal[0], { grime: 0 }), nC = Math.max(2, Math.round((xb - xa) / 0.35));
      for (let k = 0; k < nC; k++) {
        const a = xa + ((xb - xa) * (k + 0.15)) / nC, b = xa + ((xb - xa) * (k + 0.75 + 0.1 * h(40 + k))) / nC;
        f.box(F, a, b, wy0 + hh * 0.7, wy0 + hh + 0.035 + 0.03 * h(60 + k), 0.09, 0.26, k % 2 ? mat(L.PAINT, pal[1], { grime: 0 }) : fm, 1 | 2 | 4 | 16);
      }
    }
    return;
  }
  if (kind === 2) {
    // clipped boxwood balls or a hedge block: a rounded, slightly bulging section (no flat-topped
    // slab), each ball its own height (same triangle count as the two stacked boxes it replaces)
    const nB = h(6) < 0.5 ? Math.max(2, Math.round((xb - xa) / 0.32)) : 1;
    for (let k = 0; k < nB; k++) {
      const a = xa + ((xb - xa) * k) / nB + 0.03, b = xa + ((xb - xa) * (k + 1)) / nB - 0.03;
      const hh = (nB === 1 ? 0.2 : Math.min(0.26, b - a)) * (0.85 + 0.3 * h(20 + k));
      const y0 = wy0;
      f.profile(F, a, b, [[0.275, y0], [0.29, y0 + hh * 0.5], [0.25, y0 + hh * 0.86], [0.16, y0 + hh], [0.07, y0 + hh * 0.9], [0.03, y0 + hh * 0.55]], leafDark);
    }
    return;
  }
  const n = kind === 3 ? 2 : kind === 4 ? Math.max(4, Math.round((xb - xa) / 0.12)) : Math.max(3, Math.round((xb - xa) / (kind === 1 ? 0.13 : 0.16)));
  for (let k = 0; k < n; k++) {
    const cx = xa + 0.06 + ((k + 0.5) / n) * (xb - xa - 0.12) + (h(10 + k) - 0.5) * 0.05;
    const cz = 0.06 + h(70 + k) * 0.16;
    if (kind === 4) {
      // grass tuft: two crossed blades
      const top = wy0 + 0.22 + h(50 + k) * 0.2, gw = 0.06 + h(30 + k) * 0.04;
      f.quadL(F, [[cx - gw, wy0, cz], [cx + gw, wy0, cz], [cx + gw * 1.6, top, cz + 0.02], [cx - gw * 1.6, top, cz - 0.02]], [0, 0, 1], E.foliage, [0, 0, 1, 0, 1, 1, 0, 1]);
      f.quadL(F, [[cx, wy0, cz - gw], [cx, wy0, cz + gw], [cx + 0.02, top * 0.98 + wy0 * 0.02, cz + gw * 1.6], [cx - 0.02, top * 0.98 + wy0 * 0.02, cz - gw * 1.6]], [1, 0, 0], E.foliage, [0, 0, 1, 0, 1, 1, 0, 1]);
      continue;
    }
    const w = (kind === 1 ? 0.06 : 0.05) + h(30 + k) * 0.05;
    const top = wy0 + (kind === 1 ? 0.08 : 0.1) + h(50 + k) * (kind === 1 ? 0.1 : 0.18);
    // leafy stem clump with a flower head on top
    f.box(F, cx - w * 0.7, cx + w * 0.7, wy0 + 0.02, top - 0.05, cz - w * 0.6, cz + w * 0.6, E.foliage, 1 | 2 | 16 | 32);
    const fm = mat(L.PAINT, pal[k % 2], { grime: 0 });
    f.box(F, cx - w, cx + w, top - 0.06, top, cz - w * 0.8, cz + w * 0.8, fm, 1 | 2 | 4 | 16 | 32);
  }
  // trailing ivy / geranium strands over the box front
  const strands = kind === 3 ? 5 + Math.floor(h(3) * 3) : kind === 4 ? 0 : Math.floor(h(3) * 4) + (h(4) < 0.5 ? 0 : 1);
  // each strand is a slim vine that narrows to a point and kinks once on the way down (a broad
  // hanging sheet read as a green slab from the sidewalk)
  for (let k = 0; k < strands; k++) {
    const sx = xa + 0.08 + h(90 + k) * (xb - xa - 0.16);
    const sw = 0.025 + h(110 + k) * 0.035;
    const len = (kind === 3 ? 0.5 : 0.25) + h(130 + k) * 0.55;
    const kx = sx + (h(150 + k) - 0.5) * 0.12, ky = wy0 - 0.06 - len * 0.5, tx = kx + (h(170 + k) - 0.5) * 0.1, ty = wy0 - 0.08 - len;
    const zt = 0.3 + h(190 + k) * 0.015;
    f.quadL(F, [[kx - sw * 0.7, ky, zt - 0.01], [kx + sw * 0.7, ky, zt - 0.01], [sx + sw, wy0 + 0.02, zt + 0.01], [sx - sw, wy0 + 0.02, zt + 0.01]], [0, 0.3, 0.95], leafDark, [0, 0, 1, 0, 1, 0.5, 0, 0.5]);
    f.triL(F, [[tx, ty, zt - 0.02], [kx + sw * 0.7, ky, zt - 0.01], [kx - sw * 0.7, ky, zt - 0.01]], [0, 0.3, 0.95], leafDark, [0.5, 0, 1, 0.5, 0, 0.5]);
  }
}

function archSpandrel(f, F, xa, xb, ys, yt, m, uo) {
  const r = (xb - xa) / 2, cx = (xa + xb) / 2;
  const seg = 8;
  for (let i = 0; i < seg; i++) {
    const a0 = Math.PI - (i / seg) * Math.PI, a1 = Math.PI - ((i + 1) / seg) * Math.PI;
    const p0 = [cx + Math.cos(a0) * r, ys + Math.sin(a0) * r], p1 = [cx + Math.cos(a1) * r, ys + Math.sin(a1) * r];
    const corner = i < seg / 2 ? [xa, yt] : [xb, yt];
    // triangle p0, corner, p1 (CCW seen from front)
    const pts = [[p0[0], p0[1], 0], [p1[0], p1[1], 0], [corner[0], corner[1], 0]];
    // ensure CCW: (p1-p0) x (c-p0) z-component must be > 0
    const cz = (p1[0] - p0[0]) * (corner[1] - p0[1]) - (p1[1] - p0[1]) * (corner[0] - p0[0]);
    const ord = cz > 0 ? pts : [pts[0], pts[2], pts[1]];
    f.triL(F, ord, [0, 0, 1], m, ord.flatMap(([x, y]) => [x + uo, y]));
  }
  // apex triangle between the two halves
  f.triL(F, [[cx, ys + r, 0], [xb, yt, 0], [xa, yt, 0]], [0, 0, 1], m, [cx + uo, ys + r, xb + uo, yt, xa + uo, yt]);
}
function archReveal(f, F, xa, xb, ys, rd, m) {
  const r = (xb - xa) / 2, cx = (xa + xb) / 2;
  const seg = 8;
  for (let i = 0; i < seg; i++) {
    const a0 = Math.PI - (i / seg) * Math.PI, a1 = Math.PI - ((i + 1) / seg) * Math.PI;
    const x0 = cx + Math.cos(a0) * r, y0 = ys + Math.sin(a0) * r, x1 = cx + Math.cos(a1) * r, y1 = ys + Math.sin(a1) * r;
    const am = (a0 + a1) / 2;
    f.quadL(F, [[x0, y0, -rd], [x1, y1, -rd], [x1, y1, 0], [x0, y0, 0]], [-Math.cos(am), -Math.sin(am), 0], m, [0, 0, 1, 0, 1, rd, 0, rd]);
  }
}

/** LOD1 facade: one wall rect + one window quad per floor row (cells outside windows discarded). */
function facadeFlat(E, p, F, s) {
  const f = E.f;
  f.rect(F, 0, s.W, 0, s.H, 0, s.wall, s.uo);
  for (const fl of s.floors) {
    const { y0, y1, row, fi } = fl;
    if (!row) continue;
    const ww = row.ww || s.ww;
    const kind = row.kind ?? s.kind ?? KIND.res;
    const { W, W2 } = winData(p, kind, row.pattern ?? 1, s.frame, fi, 0.2, { arch: row.arch ? 1 : 0 });
    W[0] = row.sill;
    const wy0 = y0 + row.sill, wy1 = Math.min(y1 - 0.12, wy0 + row.h);
    // runs of visible bays
    let i = 0;
    while (i < s.n) {
      while (i < s.n && s.skip && s.skip(fi, i)) i++;
      if (i >= s.n) break;
      let j = i;
      while (j + 1 < s.n && !(s.skip && s.skip(fi, j + 1))) j++;
      const xa = s.x0 + i * s.cell, xb = s.x0 + (j + 1) * s.cell;
      E.w.rect(F, xa, xb, wy0, wy1, 0.0, s.x0, y0, [row.pair ? s.cell / 2 : s.cell, y1 - y0, ww, wy1 - wy0], W, W2);
      i = j + 1;
    }
  }
}

// =================================================================================================
// STOREFRONT
// =================================================================================================

function storefront(E, p, F, xa, xb, y0, y1, opt) {
  const f = E.f, sb = E.s;
  const h = y1 - y0;
  const trim = opt.trim;
  const lod0 = E.lod0;
  // per-storefront kit: bulkhead height and finish, glazing pattern, recess and entry depth
  const kh = (k) => hash2(p.index * 13 + Math.round(xa * 7), k, 313);
  const fasciaB = y1 - (0.8 + kh(1) * 0.3), fasciaT = y1 - 0.12;
  const glassT = fasciaB;
  const bulk = 0.3 + kh(2) * 0.42;
  // most shop glass sits just behind the frame; about one front in four is set well back, so a run
  // of shops steps in and out along the street instead of repeating one depth
  const recess = kh(3) < 0.26 ? 0.5 + kh(3) * 1.0 : 0.14 + (kh(3) - 0.26) * 0.3;
  const glazing = [7, 6, 0, 4, 7][Math.floor(kh(4) * 5)];
  const bulkM = kh(5) < 0.45 ? withAO(trim, 0.9) : kh(5) < 0.75 ? mat(L.GRANITE, GRANITE[Math.floor(kh(6) * 4)], { grime: 0.35 }) : mat(L.POLISHED, T(0.25, 0.22, 0.2), { grime: 0.2 });
  const kickM = kh(14) < 0.5 ? mat(L.POLISHED, T(0.11, 0.1, 0.095), { grime: 0.55 }) : kh(14) < 0.8 ? mat(L.GRANITE, GRANITE[2], { grime: 0.6 }) : mat(L.POLISHED, T(0.62, 0.5, 0.3), { grime: 0.45 });
  // unsigned storefronts: some sit empty (for lease), the rest pick any interior
  const stype = 1 + (opt.sign >= 0 && E.atlas.shopType ? E.atlas.shopType(opt.sign) : kh(7) < 0.15 ? 9 : [0, 1, 2, 3, 4, 5, 6, 7, 8, 10, 11][Math.floor(kh(8) * 11)]);
  const w = xb - xa;
  if (!lod0) {
    f.rect(F, xa, xb, fasciaB, y1, 0.1, trim);
    const { W, W2 } = winData(p, KIND.shop, glazing, opt.frame, 0, recess, { seedOff: xa * 3.1, depth: 6 });
    W2[3] = stype;
    W[0] = 0;
    E.w.rect(F, xa, xb, y0, fasciaB, 0.1, xa, y0, [w, h, w, fasciaB - y0], W, W2);
    if (opt.sign >= 0) {
      const sh = Math.min(0.8, fasciaT - fasciaB - 0.1), sw = Math.min(w * 0.8, sh * 4.4), cx = (xa + xb) / 2;
      sb.rect(F, cx - sw / 2, cx + sw / 2, (fasciaB + fasciaT) / 2 - sh / 2, (fasciaB + fasciaT) / 2 + sh / 2, 0.16, E.atlas.fascia(opt.sign), E.atlas.signStyle?.(opt.sign) === 'lit' ? 1 : 0.8);
    }
    return;
  }
  // pilasters: slender cast-iron posts on some fronts, broad masonry piers on others
  const pw = Math.min(0.46, w * 0.08 * (0.65 + 0.75 * kh(13)));
  {
    const rr = withAO(trim, 0.75);
    // metric UVs so stone and paint keep their scale on the reveals
    f.quadL(F, [[xa + pw, y0, 0], [xa + pw, y0, -recess], [xa + pw, fasciaB, -recess], [xa + pw, fasciaB, 0]], [1, 0, 0], rr, [0, y0, recess, y0, recess, fasciaB, 0, fasciaB]);
    f.quadL(F, [[xb - pw, y0, -recess], [xb - pw, y0, 0], [xb - pw, fasciaB, 0], [xb - pw, fasciaB, -recess]], [-1, 0, 0], rr, [0, y0, recess, y0, recess, fasciaB, 0, fasciaB]);
    f.quadL(F, [[xa + pw, fasciaB, -recess], [xb - pw, fasciaB, -recess], [xb - pw, fasciaB, 0], [xa + pw, fasciaB, 0]], [0, -1, 0], rr, [xa + pw, 0, xb - pw, 0, xb - pw, recess, xa + pw, recess]);
  }
  f.box(F, xa, xa + pw, y0, fasciaT, 0, 0.14, trim, 1 | 2 | 16);
  f.box(F, xb - pw, xb, y0, fasciaT, 0, 0.14, trim, 1 | 2 | 16);
  {
    // pilaster plinth, capital and a raised panel, so the frame reads as joinery rather than a slab
    // (the plinth on every pilaster: it is what meets the sidewalk)
    for (const [a, b] of [[xa, xa + pw], [xb - pw, xb]]) {
      f.box(F, a - 0.03, b + 0.03, y0, y0 + 0.34, 0, 0.18, withAO(trim, 0.78), FINE ? 1 | 2 | 4 | 16 : 4 | 16);
      if (!FINE || pw <= 0.2) continue;
      f.box(F, a - 0.025, b + 0.025, fasciaB - 0.17, fasciaB, 0, 0.18, trim, 1 | 2 | 8 | 16);
      f.box(F, a + 0.06, b - 0.06, y0 + 0.5, fasciaB - 0.4, 0.14, 0.158, withAO(trim, 0.9), 1 | 2 | 4 | 8 | 16);
    }
  }
  // fascia board + cap molding
  f.box(F, xa, xb, fasciaB, fasciaT, 0, 0.1, trim, 8 | 16);
  if (FINE && w > 2.2) {
    // a bolection molding frames the fascia panel, so the board reads as joinery with a shadow line
    // rather than a flat painted band
    const mt = 0.045, mz = 0.135, ia = xa + pw + 0.06, ib = xb - pw - 0.06, ja = fasciaB + 0.08, jb = fasciaT - 0.1;
    if (ib - ia > 0.6 && jb - ja > 0.3) {
      const mm = withAO(trim, 0.92);
      f.box(F, ia, ib, ja, ja + mt, 0.1, mz, mm, 1 | 2 | 4 | 8 | 16);
      f.box(F, ia, ib, jb - mt, jb, 0.1, mz, mm, 1 | 2 | 4 | 8 | 16);
      f.box(F, ia, ia + mt, ja + mt, jb - mt, 0.1, mz, mm, 1 | 2 | 16);
      f.box(F, ib - mt, ib, ja + mt, jb - mt, 0.1, mz, mm, 1 | 2 | 16);
    }
  }
  // a real shop cornice: bed molding, cove and a 30 cm drip that throws a shadow line over the fascia
  f.profile(F, xa - 0.06, xb + 0.06, [[0, 0], [0.07, 0], [0.09, 0.04], [0.15, 0.07], [0.19, 0.11], [0.3, 0.14], [0.3, 0.2], [0, 0.2]].map(([z, y]) => [z, y + fasciaT - 0.08]), trim);
  f.rect(F, xa, xb, fasciaT + 0.12, y1, 0, opt.wall, p.uo);
  // sign
  if (opt.sign >= 0) {
    const sh = Math.min(0.8, fasciaT - fasciaB - 0.1);
    const sw = Math.min(w - 2 * pw - 0.3, sh * 4.4);
    const cx = (xa + xb) / 2;
    const yc = (fasciaB + fasciaT) / 2;
    const sst = E.atlas.signStyle ? E.atlas.signStyle(opt.sign) : 'flat';
    if (sst === 'lit') {
      // internally lit sign cabinet standing off the fascia
      f.box(F, cx - sw / 2 - 0.05, cx + sw / 2 + 0.05, yc - sh / 2 - 0.05, yc + sh / 2 + 0.05, 0.1, 0.24, mat(L.PAINT, T(0.07, 0.07, 0.075), { grime: 0.2 }), 1 | 2 | 4 | 8 | 16);
      sb.rect(F, cx - sw / 2, cx + sw / 2, yc - sh / 2, yc + sh / 2, 0.243, E.atlas.fascia(opt.sign), 1);
    } else {
      // the signboard is a real board with thickness and a molded edge, standing off the fascia
      f.box(F, cx - sw / 2 - 0.05, cx + sw / 2 + 0.05, yc - sh / 2 - 0.05, yc + sh / 2 + 0.05, 0.1, 0.14, withAO(trim, 0.8), 1 | 2 | 4 | 8 | 16);
      sb.rect(F, cx - sw / 2, cx + sw / 2, yc - sh / 2, yc + sh / 2, 0.143, E.atlas.fascia(opt.sign), 0.8);
      // raised letters: the main line stands 2.5 cm proud of the board, its shadow painted beneath
      if (sst === 'raised') sb.rect(F, cx - sw / 2, cx + sw / 2, yc - sh / 2, yc + sh / 2, 0.168, E.atlas.letters(opt.sign), 0.8);
    }
    // gooseneck lamps
    if (w > 3) {
      for (const lx of [cx - sw * 0.33, cx + sw * 0.33]) {
        f.box(F, lx - 0.015, lx + 0.015, fasciaT, fasciaT + 0.18, 0.1, 0.13, E.iron, 1 | 2 | 16 | 32);
        f.box(F, lx - 0.015, lx + 0.015, fasciaT + 0.15, fasciaT + 0.18, 0.1, 0.42, E.iron, 1 | 2 | 4 | 8);
        sb.quadL(F, [[lx - 0.09, fasciaT + 0.14, 0.34], [lx + 0.09, fasciaT + 0.14, 0.34], [lx + 0.09, fasciaT + 0.14, 0.5], [lx - 0.09, fasciaT + 0.14, 0.5]], [0, -1, 0], E.atlas.lamp, 1);
      }
    }
  }
  // door position: recessed entrance
  const doorW = Math.min(1.6, w * 0.3);
  const doorX = opt.doorAt === 'left' ? xa + pw + 0.2 : opt.doorAt === 'right' ? xb - pw - 0.2 - doorW : (xa + xb) / 2 - doorW / 2;
  const dz = -Math.max(0.6 + kh(8) * 0.7, recess + 0.35);
  // behind a deep-set front the alcove's side glass starts at the display glass, leaving the recess open
  const sg0 = recess > 0.45 ? recess : 0;
  const g0 = xa + pw, g1 = xb - pw;
  // bulkheads + display glass left/right of the entrance
  const { W, W2 } = winData(p, opt.kind ?? KIND.shop, glazing, opt.frame, 0, recess, { seedOff: xa * 3.1, depth: 6 });
  if ((opt.kind ?? KIND.shop) === KIND.shop) W2[3] = stype;
  const panes = [[g0, doorX], [doorX + doorW, g1]];
  for (const [a, b] of panes) {
    if (b - a < 0.3) continue;
    f.box(F, a, b, y0, y0 + bulk, -recess, 0.0, bulkM, 4 | 16);
    // kickplate: a dark plinth strip along the foot of the bulkhead, proud of it and scuffed
    f.box(F, a, b, y0, y0 + 0.2, 0, 0.045, kickM, 4 | 16);
    // raised panel moldings on the bulkhead, above the kickplate
    if (bulk > 0.42 && b - a > 0.5) {
      const n = Math.max(1, Math.round((b - a) / 0.9)), pw2 = (b - a - 0.16) / n;
      for (let k = 0; k < n; k++) f.box(F, a + 0.08 + k * pw2 + 0.05, a + 0.08 + (k + 1) * pw2 - 0.05, y0 + 0.22, y0 + bulk - 0.09, 0, 0.03, bulkM, FINE ? 1 | 2 | 4 | 8 | 16 : 4 | 8 | 16);
    }
    f.box(F, a, b, y0 + bulk - 0.05, y0 + bulk + 0.02, -recess, 0.05, trim, 4 | 16 | 1 | 2);
    const Wl = [bulk, W[1] + a * 0.37, W[2], W[3]];
    // (the shop's name is lettered once, on the fascia: gilding it on the glass as well read as a
    // duplicated sign stuck over the display)
    E.w.rect(F, a, b, y0 + bulk, glassT, -recess, a, y0, [b - a, h, b - a, glassT - y0 - bulk], Wl, W2);
  }
  // entrance alcove
  const tile = mat(L.POLISHED, T(0.9, 0.85, 0.8), { grime: 0.4 });
  f.quadL(F, [[doorX, y0 + 0.01, 0], [doorX + doorW, y0 + 0.01, 0], [doorX + doorW, y0 + 0.01, dz], [doorX, y0 + 0.01, dz]], [0, 1, 0], tile, [0, 0, doorW, 0, doorW, 1, 0, 1]);
  f.quadL(F, [[doorX, glassT, dz], [doorX + doorW, glassT, dz], [doorX + doorW, glassT, 0], [doorX, glassT, 0]], [0, -1, 0], withAO(trim, 0.6), [0, 0, doorW, 0, doorW, 1, 0, 1]);
  // alcove side glass
  const sideW = [0, W[1] + 5.5, W[2], flagsOf(0, opt.frame)];
  // side walls of the alcove run from the facade plane (z = 0) back to the door (z = dz < 0)
  const Fl = F.sub(doorX, 0, 0, -Math.PI / 2); // left side wall of the alcove facing +x
  E.w.rect(Fl, sg0, -dz, y0 + bulk, glassT, 0, sg0, y0, [-dz - sg0, h, -dz - sg0, glassT - y0 - bulk], [bulk, sideW[1], sideW[2], sideW[3]], W2);
  f.box(Fl, 0, -dz, y0, y0 + bulk, -0.05, 0, trim, 16);
  const Fr = F.sub(doorX + doorW, 0, dz, Math.PI / 2);
  E.w.rect(Fr, 0, -dz - sg0, y0 + bulk, glassT, 0, 0, y0, [-dz - sg0, h, -dz - sg0, glassT - y0 - bulk], [bulk, sideW[1] + 2.2, sideW[2], sideW[3]], W2);
  f.box(Fr, 0, -dz, y0, y0 + bulk, -0.05, 0, trim, 16);
  // dark vestibule panel behind the glass door so nothing shows through the frame gaps
  f.rect(F, doorX - 0.02, doorX + doorW + 0.02, y0, glassT + 0.02, dz - 0.03, mat(L.TAR, T(0.12, 0.11, 0.1), { grime: 0 }));
  // glass door + transom
  const Wd = [0.05, W[1] + 9.1, opt.kind ?? KIND.shop, flagsOf(5, opt.frame)];
  E.w.rect(F, doorX, doorX + doorW, y0, glassT, dz, doorX, y0, [doorW, h, doorW - 0.02, glassT - y0 - 0.05], Wd, W2);
  if (FINE) {
    // door hardware: pull bars on standoffs at the meeting stiles and a metal kick plate
    const hw = mat(L.POLISHED, kh(12) < 0.5 ? T(0.78, 0.6, 0.3) : T(0.62, 0.62, 0.6), { grime: 0.1 });
    const xm = doorX + doorW / 2;
    for (const hx of [xm - 0.11, xm + 0.075]) f.box(F, hx, hx + 0.035, y0 + 0.8, y0 + 1.5, dz, dz + 0.075, hw, 1 | 2 | 4 | 8 | 16);
    f.box(F, doorX + 0.04, doorX + doorW - 0.04, y0 + 0.03, y0 + 0.27, dz, dz + 0.012, hw, 4 | 16);
  }
  // awning
  // awnings keep 2.3 m of headroom over the sidewalk (its top is 0.15 m above the building base)
  const AWN_CLEAR = 2.53;
  if (opt.awning >= 0 && fasciaB - 0.02 - AWN_CLEAR > 0.3) {
    // awning styles: classic slope, shallow shade, deep retractable, or a rounded dome canopy
    const style = Math.floor(kh(9) * 4);
    const ax0 = xa + 0.05, ax1 = xb - 0.05;
    const top = fasciaB - 0.02;
    let drop = [0.62, 0.32, 0.72, 0.75][style], val = [0.26, 0.18, 0.34, 0.12][style];
    const dk = Math.min(1, (top - AWN_CLEAR) / (drop + val));
    drop *= dk;
    val *= dk;
    const proj = [1.35, 0.85, 1.75, 1.1][style];
    const uv = E.atlas.awning(opt.awning);
    const vSplit = uv[1] + (uv[3] - uv[1]) * 0.25;
    // canvas profile from the hem (t = 0) up to the head rail at the wall (t = 1)
    const prof =
      style === 3
        ? (t) => [0.02 + (proj - 0.02) * Math.cos((t * Math.PI) / 2), top - drop * (1 - Math.sin((t * Math.PI) / 2))]
        : (t) => [proj + (0.02 - proj) * t, top - drop + drop * t];
    // the fabric sags between the frame ribs and bellies slightly along its run
    const nb = Math.max(1, Math.round((ax1 - ax0) / 0.95));
    const sagA = style === 1 ? 0.035 : 0.055;
    const canvas = (s0, t) => {
      const [z, y] = prof(t);
      const fb = (s0 * nb) % 1;
      const sag = sagA * Math.sin(Math.PI * fb) * Math.pow(Math.sin(Math.PI * t), 0.6) + 0.035 * Math.sin(Math.PI * t);
      return [ax0 + (ax1 - ax0) * s0, y - sag, z];
    };
    if (FINE) sb.patch(F, canvas, nb * 6, style === 3 ? 6 : 4, [uv[0], vSplit, uv[2], uv[3]], 0);
    else sb.patch(F, canvas, nb * 2, style === 3 ? 3 : 1, [uv[0], vSplit, uv[2], uv[3]], 0);
    // side panels: a fan from the bottom of the head rail out to the canvas edge and valance
    const segN = style === 3 ? 6 : 1;
    for (const [x, sgn] of [[ax0, -1], [ax1, 1]]) {
      for (let k = 0; k < segN; k++) {
        const [za, ya] = prof(k / segN), [zb, yb] = prof((k + 1) / segN);
        const tri = sgn < 0 ? [[x, ya, za], [x, yb, zb], [x, yb, zb], [x, top - drop - (style !== 3 ? val : 0), style !== 3 ? proj : 0.02]] : [[x, yb, zb], [x, ya, za], [x, ya, za], [x, top - drop - (style !== 3 ? val : 0), style !== 3 ? proj : 0.02]];
        sb.quadL(F, tri, [sgn, 0, 0], [uv[0], uv[1], uv[0] + 0.02, vSplit], 0);
      }
    }
    // valance: hangs from the front bar with a soft ripple; the atlas supplies the hem and scallops
    const valance = (s0, t) => [ax0 + (ax1 - ax0) * s0, top - drop - val + val * t, proj + 0.012 * Math.sin(s0 * nb * 4 * Math.PI) * (1 - t * 0.6)];
    sb.patch(F, valance, FINE ? nb * 8 : 1, 1, [uv[0], uv[1], uv[2], vSplit], 0);
    // frame ribs under the canvas
    if (lod0 && FINE) {
      for (let k = 1; k < nb; k++) {
        const x = ax0 + ((ax1 - ax0) * k) / nb;
        const [zf, yf] = prof(0.03), [zw, yw] = prof(0.97);
        beam(f, F, x, yw - 0.025, zw, x, yf - 0.025, zf, 0.018, E.iron);
      }
    }
    // tubular frame: front bar along the hem, side arms back to the wall, a head rail at the wall
    if (lod0) {
      f.box(F, ax0, ax1, top - drop - 0.03, top - drop + 0.02, proj - 0.03, proj + 0.01, E.iron, 1 | 2 | 4 | 8 | 16);
      f.box(F, ax0 - 0.03, ax1 + 0.03, top - 0.02, top + 0.06, 0, 0.07, E.iron, 1 | 2 | 4 | 8 | 16);
      for (const x of [ax0 + 0.01, ax1 - 0.01]) beam(f, F, x, top + 0.02, 0.03, x, top - drop, proj - 0.02, 0.03, E.iron);
    }
    // iron arms under deep awnings
    if (lod0 && style === 2) for (const x of [ax0 + 0.08, ax1 - 0.08]) beam(f, F, x, top - drop - 0.02, proj - 0.05, x, top - drop - 0.75, 0.04, 0.03, E.iron);
    if (E.px) {
      const yf = top - drop - val * 0.7, yb = top - 0.06, pz = proj - 0.03;
      const ring = (d) => [[ax0, yf + d, pz], [ax1, yf + d, pz], [ax1, yb + d, 0.05], [ax0, yb + d, 0.05]];
      E.px.hull(F, ring(-0.07), ring(0));
    }
  }
  // blade sign
  if (opt.blade >= 0 && lod0) {
    const bx = opt.doorAt === 'left' ? xb - 0.35 : xa + 0.35;
    const by = y1 + 0.35;
    // wall plate, arm with a diagonal brace, and a framed double-sided panel hanging from two links
    f.box(F, bx - 0.05, bx + 0.05, by - 0.3, by + 0.62, 0, 0.03, E.iron, 63);
    f.box(F, bx - 0.02, bx + 0.02, by + 0.5, by + 0.55, 0, 1.0, E.iron, 63);
    beam(f, F, bx, by - 0.15, 0.03, bx, by + 0.5, 0.6, 0.025, E.iron);
    for (const z of [0.36, 0.86]) f.box(F, bx - 0.008, bx + 0.008, by + 0.4, by + 0.5, z - 0.008, z + 0.008, E.iron, 1 | 2 | 16 | 32);
    const Fb = F.sub(bx, 0, 0, -Math.PI / 2);
    f.box(Fb, 0.27, 0.95, by - 0.22, by + 0.42, -0.025, 0.025, mat(L.PAINT, T(0.06, 0.06, 0.06), { grime: 0.2 }), 63);
    sb.rect(Fb, 0.3, 0.92, by - 0.19, by + 0.39, 0.027, E.atlas.blade(opt.blade), 0.8);
    sb.rect(Fb.back(0, 0), -0.92, -0.3, by - 0.19, by + 0.39, 0.027, E.atlas.blade(opt.blade), 0.8);
  }
}

// =================================================================================================
// ROWHOUSES
// =================================================================================================

function emitRowhouse(p, E) {
  const f = E.f;
  const F = p.F;
  const W = p.W, D = p.Dm, H = p.H;
  const lod0 = E.lod0;
  const rng = new RNG(p.seed * 1000);
  const bay = p.bay;
  const doorBay = p.doorBay;
  const brown = p.brown;
  const doorFi = p.doorFloor;
  const bow = p.bow;
  // bow covers all bays except the door bay
  let bx0 = 0, bx1 = 0;
  if (bow) {
    if (doorBay === 0) {
      bx0 = bay.x0 + bay.cell - 0.05;
      bx1 = W - 0.25;
    } else {
      bx0 = 0.25;
      bx1 = bay.x0 + (bay.n - 1) * bay.cell + 0.05;
    }
  }
  const inBow = (i) => bow && i !== doorBay;
  const frameColor = p.frame;
  const shutterMat = p.shutters ? mat(L.LOUVER, p.shutterColor, { grime: 0.2 }) : null;
  const floors = p.floors.map((fl, fi) => ({ ...fl, fi }));
  // shop at ground / garden level
  const shopOn = !!p.shop;
  const signIdx = shopOn ? pickSign(E, p) : -1;
  const spec = {
    W,
    H,
    x0: bay.x0,
    cell: bay.cell,
    n: bay.n,
    ww: p.ww,
    wall: p.wall,
    stone: p.stone,
    trim: p.trim,
    frame: frameColor,
    kind: KIND.res,
    reveal: brown ? 0.35 : 0.3,
    uo: p.uo,
    shutters: shutterMat,
    boxes: p.boxes,
    boxMat: mat(L.PAINT, rng.pick([PAINT.black, PAINT.green, PAINT.brown]), { grime: 0.3 }),
    floors,
    skip: (fi, i) => {
      if (inBow(i) && fi <= bow.top) return 'hide';
      if (i === doorBay && fi === doorFi) return 'solid';
      if (brown && i === doorBay && fi === 0 && !shopOn) return 'solid';
      return null;
    },
    custom: [],
  };
  for (const fl of floors) if (fl.row && fl.fi >= 1 && fl.fi <= 2 && p.boxes) fl.row = { ...fl.row, box: true };
  const doorCx = bay.x0 + (doorBay + 0.5) * bay.cell;
  const doorW = brown ? Math.min(1.45, bay.cell * 0.78) : Math.min(1.2, bay.cell * 0.68);
  const dfl = floors[doorFi];
  const doorTop = brown ? dfl.y0 + 3.05 : dfl.y0 + 2.75;
  // shop houses drop the stoop: the whole street-grade floor becomes the shopfront (Newbury style)
  const fedShop = shopOn;
  if (!fedShop) spec.custom.push({
    fi: doorFi,
    xa: doorCx - doorW / 2,
    xb: doorCx + doorW / 2,
    top: Math.min(dfl.y1 - 0.15, doorTop + 0.15),
    fn: (E2, F2, xa, xb, y0, yt) => doorway(E2, p, F2, xa, xb, brown ? y0 : y0 + p.stoop.rise, yt, spec),
  });
  if (shopOn) {
    const sfi = 0;
    floors[sfi] = { ...floors[sfi], row: null };
    // (the cream pick is a softer oatmeal: a white front read as a box bolted onto the house, a dark
    // stained one as a door slab at night; this one still reads as a lit shop after dark)
    spec.custom.push({ fi: 0, xa: 0.1, xb: W - 0.1, top: floors[0].y1 - 0.05, fn: (E2, F2, xa, xb, y0, yt) => storefront(E2, p, F2, xa, xb, y0, yt, { trim: mat(L.PAINT, ((c) => (c === PAINT.cream ? T(0.72, 0.62, 0.44) : c))(rng.pick([PAINT.black, PAINT.green, PAINT.navy, PAINT.oxblood, PAINT.cream])), { grime: 0.2 }), wall: p.wall, sign: signIdx, awning: p.shop.awning, blade: p.shop.blade, frame: FRAME.black, doorAt: doorBay === 0 ? 'left' : 'right' }) });
  }
  if (lod0) {
    facadeGrid(E, p, F, spec);
    // brownstone water table: a darker course of the same stone, proud of the garden wall
    if (brown && !shopOn) f.box(F, 0, W, 0, 0.34, 0, 0.06, withAO(p.stone, 0.8), 4 | 16 | (p.endL ? 2 : 0) | (p.endR ? 1 : 0));
  } else {
    facadeFlat(E, p, F, spec);
    if (shopOn) {
      const c = spec.custom.find((cc) => cc.fi === 0 && cc.xb - cc.xa > 2);
      if (c) storefront(E, p, F, c.xa, c.xb, 0, c.top, { trim: p.trim, wall: p.wall, sign: signIdx, frame: FRAME.black, awning: -1, blade: -1 });
    }
    // door hint
    if (!fedShop) f.rect(F, doorCx - doorW / 2, doorCx + doorW / 2, dfl.y0 + (brown ? 0 : p.stoop.rise), doorTop, 0.12, mat(L.DOOR, p.doorColor, { grime: 0.1 }));
  }

  // ---- bow / bay front ----
  if (bow) {
    emitBow(E, p, F, bx0, bx1, spec, floors);
    if (E.px) {
      const yb = floors[bow.top].y1 - 0.05, pr = bow.proj - 0.08, s = bow.type === 'bay' ? bow.proj : (bx1 - bx0) * 0.2;
      const ring = (y) => [[bx0 + s, y, pr], [bx1 - s, y, pr], [bx1, y, -0.1], [bx0, y, -0.1]];
      E.px.hull(F, ring(0), ring(yb));
    }
  }

  // ---- cornice (per-house variant: scroll brackets, corbelled brick, stone, painted wood) ----
  const cv = hash2(p.index, 5, 77);
  const brickWall = isBrick(p.wall.layer);
  const ctype = brown ? (brickWall && cv < 0.3 ? 'corbel' : cv < 0.82 ? 'bracket' : 'stone') : brickWall && cv < 0.35 ? 'corbel' : 'simple';
  const prof = ctype === 'stone' ? PROFILES.stone.map(([z, y]) => [z * 0.75, y * 0.72]) : ctype === 'simple' ? PROFILES.simple.map(([z, y]) => [z * 1.7, y * 1.75]) : !brown && ctype === 'corbel' ? PROFILES.corbel.map(([z, y]) => [z * 1.3, y * 1.3]) : PROFILES[ctype];
  const corniceY = H - prof[prof.length - 1][1];
  const cm = ctype === 'corbel' ? p.wall : brown ? p.trim : mat(L.PAINT, hash2(p.index, 6, 3) < 0.7 ? PAINT.white : PAINT.cream, { grime: 0.3 });
  const caps = (p.neighborL >= H - 0.2 ? 0 : 1) | (p.neighborR >= H - 0.2 ? 0 : 2);
  if (E.px) E.px.box(F, 0, W, H - (H - corniceY) * 0.45, H - 0.03, -0.1, prof.reduce((m, [z]) => Math.max(m, z), 0) * 0.9);
  p._crn = null;
  if (lod0) {
    // the end house of a row turns its cornice round the corner (massWalls draws the return)
    p._crn = { prof: prof.map(([z, y]) => [z, y + corniceY]), m: cm };
    f.profile(F, 0, W, p._crn.prof, cm, caps, p.endL ? 1 : 0, p.endR ? 1 : 0);
    if (ctype === 'bracket') {
      // scroll consoles: tall thin drop + projecting upper block, with a dentil course between
      const n = Math.max(3, Math.round(W / 1.05));
      for (let k = 0; k <= n; k++) {
        const x = 0.22 + (k / n) * (W - 0.44);
        f.box(F, x - 0.06, x + 0.06, corniceY + 0.06, corniceY + 0.56, 0.05, 0.17, cm, 1 | 2 | 8 | 16);
        f.box(F, x - 0.07, x + 0.07, corniceY + 0.36, corniceY + 0.62, 0.17, 0.52, cm, 1 | 2 | 8 | 16);
      }
      if (FINE) for (let x = 0.12; x < W - 0.1; x += 0.19) f.box(F, x, x + 0.09, corniceY + 0.5, corniceY + 0.57, 0.14, 0.2, cm, 1 | 2 | 8 | 16);
    } else if (ctype === 'corbel') {
      // sawtooth (diagonal header) course under the corbel steps
      if (FINE) for (let x = 0.1; x < W - 0.1; x += 0.24) f.box(F, x, x + 0.12, corniceY - 0.3, corniceY - 0.06, 0, 0.07, cm, 1 | 2 | 8 | 16);
    } else if (ctype === 'simple') {
      // modillion blocks under the soffit, dentils below them
      for (let x = 0.2; x < W - 0.15; x += 0.42) f.box(F, x, x + 0.11, corniceY + 0.36, corniceY + 0.5, 0.1, 0.36, cm, 1 | 2 | 8 | 16);
      if (FINE) for (let x = 0.1; x < W - 0.1; x += 0.16) f.box(F, x, x + 0.08, corniceY + 0.2, corniceY + 0.3, 0.1, 0.2, cm, 1 | 2 | 8 | 16);
    } else {
      if (FINE) for (let x = 0.15; x < W - 0.1; x += 0.22) f.box(F, x, x + 0.1, corniceY + 0.44, corniceY + 0.52, 0.12, 0.2, cm, 1 | 2 | 8 | 16);
    }
  } else {
    f.box(F, 0, W, corniceY, H, 0, Math.min(0.6, prof[Math.floor(prof.length / 2)][0] + 0.1), cm, 4 | 8 | 16 | 1 | 2);
  }

  // ---- mass: side walls, back, roof ----
  massWalls(E, p, F, W, D, H);
  roofs(E, p, F, W, D, H, bay);

  // ---- stoop, yard, fence ----
  if (!fedShop) emitStoop(E, p, F, doorCx, doorW);
}

function pickSign(E, p) {
  const th = E.atlas.themed;
  let list = th.generic;
  if (p.district === 'northend') list = th.italian;
  else if (p.district === 'chinatown') list = th.chinatown;
  return list[(p.index * 7 + Math.floor(p.seed)) % list.length];
}

function doorway(E, p, F, xa, xb, ys, yt, spec) {
  const f = E.f;
  const brown = p.brown;
  const lod0 = E.lod0;
  const w = xb - xa;
  const rd = 0.42;
  const doorH = Math.min(yt - ys - 0.55, brown ? 2.55 : 2.25);
  const dm = mat(L.DOOR, p.doorColor, { grime: 0.15 });
  const wallR = withAO(spec.wall, 0.7);
  // below the door sill (stoop landing area) solid wall
  if (brown) f.rect(F, xa, xb, p.floors[1].y0, ys, 0, spec.wall, p.uo);
  else f.rect(F, xa, xb, 0, ys, 0, spec.wall, p.uo);
  // reveal
  f.quadL(F, [[xa, ys, 0], [xa, ys, -rd], [xa, yt, -rd], [xa, yt, 0]], [1, 0, 0], wallR, [0, ys, rd, ys, rd, yt, 0, yt]);
  f.quadL(F, [[xb, ys, -rd], [xb, ys, 0], [xb, yt, 0], [xb, yt, -rd]], [-1, 0, 0], wallR, [0, ys, rd, ys, rd, yt, 0, yt]);
  f.quadL(F, [[xa, yt, -rd], [xb, yt, -rd], [xb, yt, 0], [xa, yt, 0]], [0, -1, 0], wallR, [xa, 0, xb, 0, xb, rd, xa, rd]);
  f.quadL(F, [[xa, ys, 0], [xb, ys, 0], [xb, ys, -rd], [xa, ys, -rd]], [0, 1, 0], withAO(spec.stone || spec.wall, 0.8), [xa, 0, xb, 0, xb, rd, xa, rd]);
  // dark back panel so no gap above or beside the leaves ever shows into the building
  f.rect(F, xa, xb, ys, yt, -rd - 0.02, mat(L.TAR, T(0.1, 0.09, 0.08), { grime: 0 }));
  // door leaves (double door on brownstones)
  const leaves = brown && w > 1.2 ? 2 : 1;
  const lw = w / leaves;
  for (let k = 0; k < leaves; k++) {
    const a = xa + k * lw, b = a + lw;
    f.quadL(F, [[a, ys, -rd], [b, ys, -rd], [b, ys + doorH, -rd], [a, ys + doorH, -rd]], [0, 0, 1], dm, [0, 0, 1, 0, 1, 1, 0, 1]);
  }
  // transom / fanlight
  const tY0 = ys + doorH + 0.06, tY1 = yt - 0.04;
  if (tY1 - tY0 > 0.2) {
    f.box(F, xa, xb, ys + doorH, tY0, -rd, -rd + 0.06, withAO(spec.trim || dm, 0.8), 4 | 16);
    const fan = !brown;
    const { W, W2 } = winData(p, KIND.hall, fan ? 0 : 4, p.frame, 9, rd, { arch: 0, litP: 0.9 });
    W[0] = 0;
    E.w.rect(F, xa, xb, tY0, tY1, -rd + 0.01, xa, tY0, [w, tY1 - tY0, w, tY1 - tY0], W, W2);
  }
  if (!lod0) return;
  // brass hardware hint
  f.box(F, xa + w * 0.5 - 0.03, xa + w * 0.5 + 0.03, ys + 1.0, ys + 1.12, -rd, -rd + 0.05, mat(L.IRON, T(2.0, 1.5, 0.6), { grime: 0 }), 31);
  // surround
  const sm = brown ? spec.trim : mat(L.PAINT, PAINT.white, { grime: 0.25 });
  const pil = 0.2;
  f.box(F, xa - pil, xa, ys, yt + 0.02, 0, 0.12, sm, 1 | 2 | 16 | 4);
  f.box(F, xb, xb + pil, ys, yt + 0.02, 0, 0.12, sm, 1 | 2 | 16 | 4);
  // entablature / hood
  const hoodProf = brown ? [[0, 0], [0.14, 0], [0.14, 0.34], [0.26, 0.38], [0.3, 0.5], [0, 0.5]] : [[0, 0], [0.13, 0], [0.13, 0.26], [0.2, 0.3], [0.22, 0.38], [0, 0.38]];
  f.profile(F, xa - pil - 0.08, xb + pil + 0.08, hoodProf.map(([z, y]) => [z, y + yt]), sm);
  if (!brown && hash2(p.index, 3, 9) < 0.45) {
    // pediment
    const y0 = yt + 0.38, x0 = xa - pil - 0.08, x1 = xb + pil + 0.08, cx = (x0 + x1) / 2, ph = 0.45;
    f.triL(F, [[x0, y0, 0.2], [x1, y0, 0.2], [cx, y0 + ph, 0.2]], [0, 0, 1], sm, [x0, y0, x1, y0, cx, y0 + ph]);
    const sl = Math.hypot(cx - x0, ph);
    f.quadL(F, [[x0, y0, 0.22], [cx, y0 + ph, 0.22], [cx, y0 + ph, 0], [x0, y0, 0]], [-ph / sl, (cx - x0) / sl, 0], sm, [0, 0, sl, 0, sl, 0.22, 0, 0.22]);
    f.quadL(F, [[cx, y0 + ph, 0.22], [x1, y0, 0.22], [x1, y0, 0], [cx, y0 + ph, 0]], [ph / sl, (cx - x0) / sl, 0], sm, [0, 0, sl, 0, sl, 0.22, 0, 0.22]);
  }
  // brass lantern beside the door (federal)
  if (!brown || hash2(p.index, 5, 1) < 0.3) {
    const lx = xb + pil + 0.28, ly = ys + 1.9;
    f.box(F, lx - 0.02, lx + 0.02, ly + 0.2, ly + 0.24, 0, 0.22, E.iron, 63);
    f.box(F, lx - 0.09, lx + 0.09, ly + 0.18, ly + 0.24, 0.13, 0.31, E.brass, 63);
    f.box(F, lx - 0.08, lx + 0.08, ly - 0.24, ly - 0.2, 0.14, 0.3, E.brass, 63);
    const s = E.s;
    s.quadL(F, [[lx - 0.07, ly - 0.2, 0.3], [lx + 0.07, ly - 0.2, 0.3], [lx + 0.07, ly + 0.18, 0.3], [lx - 0.07, ly + 0.18, 0.3]], [0, 0, 1], E.atlas.lamp, 1);
    const Fs = F.sub(lx + 0.07, 0, 0.3, Math.PI / 2);
    s.quadL(Fs, [[0, ly - 0.2, 0], [0.14, ly - 0.2, 0], [0.14, ly + 0.18, 0], [0, ly + 0.18, 0]], [0, 0, 1], E.atlas.lamp, 1);
    const Fs2 = F.sub(lx - 0.07, 0, 0.16, -Math.PI / 2);
    s.quadL(Fs2, [[0, ly - 0.2, 0], [0.14, ly - 0.2, 0], [0.14, ly + 0.18, 0], [0, ly + 0.18, 0]], [0, 0, 1], E.atlas.lamp, 1);
  }
}

function emitBow(E, p, F, bx0, bx1, spec, floors) {
  const f = E.f;
  const bow = p.bow;
  const proj = bow.proj;
  const c = bx1 - bx0;
  // plan polyline from (bx0,0) to (bx1,0)
  let pts;
  let ccx = 0, ccz = 0;
  const v0 = f.vcount;
  if (bow.type === 'bay') {
    const side = proj;
    pts = [[bx0, 0], [bx0 + side, proj], [bx1 - side, proj], [bx1, 0]];
  } else {
    const r = (c * c) / 4 / (2 * proj) + proj / 2;
    const th = Math.asin(Math.min(1, c / 2 / r));
    const cx = (bx0 + bx1) / 2, cz = proj - r;
    ccx = cx;
    ccz = cz;
    const n = 5;
    pts = [];
    for (let i = 0; i <= n; i++) {
      const a = -th + (2 * th * i) / n;
      pts.push([cx + Math.sin(a) * r, cz + Math.cos(a) * r]);
    }
    pts[0] = [bx0, 0];
    pts[n] = [bx1, 0];
  }
  const top = floors[bow.top].y1;
  const bowFloors = floors.filter((fl) => fl.fi <= bow.top);
  for (let k = 0; k < pts.length - 1; k++) {
    const [ax, az] = pts[k], [bx, bz] = pts[k + 1];
    const len = Math.hypot(bx - ax, bz - az);
    const ang = Math.atan2(bz - az, bx - ax); // rotation of facet relative to facade x
    const Fk = F.sub(ax, 0, az, ang);
    const ww = Math.min(len * (bow.type === 'bay' ? 0.66 : 0.8), p.ww * 1.05);
    const fs = {
      ...spec,
      W: len,
      H: top,
      x0: 0,
      cell: len,
      n: 1,
      ww,
      shutters: null,
      floors: bowFloors.map((fl) => ({ ...fl, row: fl.row && len > 0.75 && (bow.type === 'bay' || k % 2 === 0) ? { ...fl.row, ww, lintel: fl.row.lintel === 'hood' ? 'flat' : fl.row.lintel } : null })),
      skip: null,
      custom: [],
    };
    if (E.lod0) facadeGrid(E, p, Fk, fs);
    else facadeFlat(E, p, Fk, fs);
    if (E.lod0) f.profile(Fk, -0.02, len + 0.02, PROFILES.course.map(([z, y]) => [z, y + top - 0.22]), p.trim, 3);
    if (E.lod0 && p.brown && !p.shop) f.box(Fk, -0.02, len + 0.02, 0, 0.34, 0, 0.06, withAO(p.stone, 0.8), 4 | 16);
  }
  if (bow.type !== 'bay') smoothBow(f, v0, F, ccx, ccz);
  // bow lid
  const cx = (bx0 + bx1) / 2;
  for (let k = 0; k < pts.length - 1; k++) {
    const [ax, az] = pts[k], [bx, bz] = pts[k + 1];
    f.triL(F, [[cx, top, 0], [bx, top, bz], [ax, top, az]], [0, 1, 0], p.trim, [cx, 0, bx, -bz, ax, -az]);
  }
}

/** Round-bow shading: outward-facing facet vertices get radial normals so the bow reads as a curve. */
function smoothBow(f, v0, F, ccx, ccz) {
  const Cx = F.px(ccx, ccz), Cz = F.pz(ccx, ccz);
  const P = f.pos.a, Nn = f.nrm.a;
  for (let v = v0; v < f.vcount; v++) {
    if (Math.abs(Nn[v * 3 + 1]) > 38) continue;
    let rx = P[v * 3] - Cx, rz = P[v * 3 + 2] - Cz;
    const l = Math.hypot(rx, rz);
    if (l < 1e-3) continue;
    rx /= l;
    rz /= l;
    if ((Nn[v * 3] * rx + Nn[v * 3 + 2] * rz) / 127 < 0.75) continue;
    Nn[v * 3] = Math.round(rx * 127);
    Nn[v * 3 + 2] = Math.round(rz * 127);
  }
}

function massWalls(E, p, F, W, D, H) {
  const f = E.f;
  const top = H;
  const lod0 = E.lod0;
  // secondary walls light and curtain their windows on their own pattern, not the front's
  const ps = Object.create(p);
  ps.seed = p.seed + 3.3;
  // side walls only where taller than the neighbor (exposed party walls)
  const sides = [
    [F.left(W, D), p.neighborL, p.endL, p.nbYardL, p.nbDepthL, false],
    [F.right(W, D), p.neighborR, p.endR, p.nbYardR, p.nbDepthR, true],
  ];
  for (const [Fs, nb, end, nbYard, nbD, flip] of sides) {
    const from = end ? 0 : Math.max(0, nb - 0.05);
    // behind a shallower neighbor the wall stands exposed below its roof line too (the side frame
    // runs from the back of the lot on the left side, from the front on the right)
    if (!end && from > 0.01 && nbD > 0 && nbD < D - 0.3) {
      const xa = flip ? nbD : 0, xb = flip ? D : D - nbD;
      f.rect(Fs, xa, xb, 0, Math.min(from, top), 0, p.wall, p.uo * 0.7);
    }
    if (from >= top - 0.01) continue;
    // corner walls, and side walls standing free over an empty lot, carry real windows
    const free = !end && from < 0.5 && hash2(p.index, flip ? 2 : 1, 613) < 0.6;
    if ((end || free) && D > 8 && p.fam !== 'tower') {
      // the street side's own window size and bay rhythm carry round the corner, with stone
      // lintels and sills (a corner wall is a facade, not a blank side with token openings)
      const sww = Math.min(1.5, Math.max(1.05, (p.ww || 1.2) * 0.92));
      const cellT = Math.min(3.6, Math.max(sww + 1.15, p.bay?.cell || 3.2)) * (free ? 1.5 : 1);
      const spec = { W: D, H: top, x0: 1.5, cell: Math.max(sww + 1.1, (D - 3) / Math.max(1, Math.round((D - 3) / cellT))), ww: sww, wall: p.wall, frame: p.frame, kind: p.officeRows ? KIND.office : KIND.res, floors: p.floors.map((fl, fi) => ({ ...fl, fi, row: fl.row ? { ...fl.row, arch: 0, ww: sww, pattern: fl.row.pattern === 7 ? 1 : fl.row.pattern } : null })), n: 0, uo: p.uo * 0.7, lintel: true };
      spec.n = Math.max(1, Math.floor((D - 3) / spec.cell));
      if (lod0) secondaryFacade(E, ps, Fs, spec, { len: D, top, end, front: flip ? 'lo' : 'hi', crn: end ? p._crn : null });
      else {
        f.rect(Fs, 0, D, from, top, 0, p.wall, p.uo * 0.7);
        windowsFlush(E, p, Fs, spec);
      }
      continue;
    }
    f.rect(Fs, 0, D, from, top, 0, p.wall, p.uo * 0.7);
    if (!end && D > 8 && p.fam !== 'tower' && !partyWall(E, p, Fs, D, from, top, flip ? 2 : 1)) {
      // a wall that has risen over a lower neighbor long since gained lot-line windows: a sparse,
      // narrower column or two on the storeys clear of the neighbor's roof (never one blank sheet)
      const lh = (k) => hash2(p.index * 2 + (flip ? 1 : 0), k, 631);
      const sww = Math.min(1.2, Math.max(0.85, (p.ww || 1.1) * 0.75));
      const cell = Math.max(sww + 1.4, 3.2 + 2.2 * lh(1));
      const n = Math.max(1, Math.min(Math.floor((D - 2) / cell), 1 + Math.floor(lh(2) * 3)));
      const x0 = 1 + (D - 2 - n * cell) * (0.15 + 0.7 * lh(3));
      const floors = p.floors.map((fl, fi) => ({ ...fl, fi, row: fl.row && fl.y0 >= from - 0.2 && fl.y1 <= top + 0.01 ? { ...fl.row, arch: 0, pair: false, ww: sww, sill: Math.max(0.85, fl.row.sill), h: Math.min(fl.row.h, 1.6), pattern: 1 } : null }));
      if (floors.some((fl) => fl.row)) windowsFlush(E, ps, Fs, { W: D, H: top, x0, cell, n, ww: sww, wall: p.wall, frame: p.frame, kind: p.officeRows ? KIND.office : KIND.res, floors, lintel: true });
    }
  }
  // back wall
  const Fb = F.back(W, D);
  if (p.fam !== 'tower') {
    const bspec = { W, H: top, x0: p.bay.x0, cell: p.bay.cell, n: p.bay.n, ww: p.ww * 0.95, wall: p.wall, frame: p.frame, kind: p.officeRows ? KIND.office : KIND.res, uo: p.uo * 1.3, floors: p.floors.map((fl, fi) => ({ ...fl, fi, row: fl.row ? { ...fl.row, arch: 0, sill: Math.max(0.8, fl.row.sill), h: Math.min(fl.row.h, 1.9), pattern: fl.row.pattern === 7 ? 1 : fl.row.pattern } : fi > 0 ? { sill: 0.9, h: 1.7, pattern: 1 } : null })) };
    // (rear walls are seen from alleys and cross streets close up: the full treatment within the
    // fine-detail range, flush windows beyond it)
    if (lod0 && FINE) secondaryFacade(E, ps, Fb, bspec, { len: W, top, end: false, crn: null });
    else {
      f.rect(Fb, 0, W, 0, top, 0, p.wall, p.uo * 1.3);
      windowsFlush(E, p, Fb, bspec);
    }
  } else f.rect(Fb, 0, W, 0, top, 0, p.wall, p.uo * 1.3);
}

/**
 * LOD0 side or rear wall: punched openings with real reveals, stone sills and lintels (segmental
 * brick heads on some brick walls), a base course at the sidewalk, a corner entrance on end walls,
 * and the front cornice returned along a corner wall (or a corbelled course under the roof line).
 */
function secondaryFacade(E, p, F, s, o) {
  const f = E.f;
  const len = o.len, top = o.top;
  const brick = isBrick(p.wall.layer);
  const stone = p.stone || p.trim || withAO(p.wall, 0.85);
  const lv = hash2(p.index, o.front === 'lo' ? 2 : o.front === 'hi' ? 1 : 3, 611);
  const lint = (lt) => (lt === 'casing' && p.fam === 'triple' ? lt : lt === 'key' || lt === 'flat' || (lt === 'arch' && brick) ? lt : brick && lv < 0.45 ? 'arch' : 'flat');
  const commercial = !!(p.shop || p.officeRows || p.fam === 'block');
  const floors = s.floors.map((fl) => {
    let row = fl.row;
    // a corner shop's ground floor turns the corner as tall plate windows
    if (!row && o.end && fl.fi === 0 && fl.y1 - fl.y0 > 2.9) row = { sill: commercial ? 0.6 : 0.9, h: Math.min(2.5, fl.y1 - fl.y0 - (commercial ? 1.1 : 1.5)), pattern: commercial ? 6 : 1, kind: commercial ? KIND.office : KIND.res, lintel: 'flat' };
    return { ...fl, row: row ? { ...row, arch: 0, pair: false, box: false, lintel: lint(row.lintel) } : null };
  });
  // corner entrance in the bay nearest the street
  let skip = null, doorX = -1, doorTop = 0;
  if (o.end && s.n >= 2) {
    // (a corner house takes its side door toward the back, a corner shop or block near the street)
    const db = (o.front === 'hi') !== (p.fam === 'row') ? s.n - 1 : 0;
    doorX = s.x0 + (db + 0.5) * s.cell;
    const low = new Set(floors.filter((fl) => fl.y0 < 2.9).map((fl) => fl.fi));
    const above = floors.find((fl) => fl.y0 >= 2.9);
    doorTop = above ? above.y0 : top;
    skip = (fi, i) => (i === db && low.has(fi) ? 'solid' : null);
  }
  const uo = s.uo ?? p.uo;
  facadeGrid(E, p, F, { ...s, W: len, floors, skip, stone, trim: p.trim || stone, reveal: 0.18, uo, custom: [], shutters: null, boxes: false, lite: true });
  const yl = floors.length ? floors[floors.length - 1].y1 : 0;
  if (top > yl + 0.01) f.rect(F, 0, len, yl, top, 0, p.wall, uo);
  if (doorX > 0) sideDoor(E, p, F, doorX, 0, doorTop);
  if (o.end) {
    // base course along the sidewalk, run on past the front corner to meet the front's plinth
    const bm = p.base && p.base !== p.wall ? p.base : p.brown ? withAO(p.stone, 0.8) : mat(L.GRANITE, GRANITE[1], { grime: 0.5 });
    f.box(F, o.front === 'lo' ? -0.06 : 0, o.front === 'hi' ? len + 0.06 : len, 0, 0.34, 0, 0.05, bm, 4 | 16 | (o.front === 'lo' ? 2 : 1));
  }
  if (o.crn) {
    // the front cornice returns along the corner wall: mitred at the street corner, capped at the back
    // (or mitred at both corners where a rear cornice runs along the back eave as well)
    if (o.crn.both) f.profile(F, 0, len, o.crn.prof, o.crn.m, 0, 1, 1);
    else f.profile(F, 0, len, o.crn.prof, o.crn.m, o.front === 'hi' ? 1 : 2, o.front === 'lo' ? 1 : 0, o.front === 'hi' ? 1 : 0);
  } else if (p.fam !== 'triple') {
    // corbelled brick (or a stone band) under the roof line
    const prof = brick ? PROFILES.corbel.map(([z, y]) => [z * 0.6, y * 0.7]) : PROFILES.course;
    const ph = prof[prof.length - 1][1];
    const y = Math.max(yl - ph * 0.5, top - ph - 0.04);
    f.profile(F, 0, len, prof.map(([z, yy]) => [z, yy + y]), brick ? p.wall : stone, 3);
  }
}

/** Corner entrance on a secondary wall: a stone doorcase proud of the wall, a granite step, a paneled door and a lit transom. */
function sideDoor(E, p, F, xc, y0, yMax) {
  const f = E.f;
  const dw = 1.0, dh = Math.min(2.3, yMax - y0 - 0.45);
  if (dh < 1.95) return;
  const xa = xc - dw / 2, xb = xc + dw / 2;
  const sm = p.stone || p.trim || withAO(p.wall, 0.85);
  const dz = 0.2, st = 0.16;
  // jambs and head stand 20 cm proud, so the door reads set back in its frame
  f.box(F, xa - 0.22, xa, y0 + st, y0 + dh, 0, dz, sm, 1 | 2 | 16);
  f.box(F, xb, xb + 0.22, y0 + st, y0 + dh, 0, dz, sm, 1 | 2 | 16);
  f.box(F, xa - 0.3, xb + 0.3, y0 + dh, y0 + dh + 0.36, 0, dz + 0.06, sm, 1 | 2 | 4 | 8 | 16);
  f.box(F, xa - 0.36, xb + 0.36, y0, y0 + st, 0, 0.42, mat(L.GRANITE, GRANITE[2], { grime: 0.5 }), 1 | 2 | 4 | 16);
  const dc = p.doorColor || DOOR_COLORS[Math.floor(hash2(p.index, 9, 617) * DOOR_COLORS.length)];
  f.quadL(F, [[xa, y0 + st, 0.012], [xb, y0 + st, 0.012], [xb, y0 + dh - 0.44, 0.012], [xa, y0 + dh - 0.44, 0.012]], [0, 0, 1], mat(L.DOOR, dc, { grime: 0.3 }), [0, 0, 1, 0, 1, 1, 0, 1]);
  f.box(F, xa, xb, y0 + dh - 0.44, y0 + dh - 0.38, 0, 0.05, sm, 4 | 8 | 16);
  const { W, W2 } = winData(p, KIND.hall, 0, p.frame, 13, dz, { litP: 0.9 });
  W[0] = 0;
  E.w.rect(F, xa, xb, y0 + dh - 0.38, y0 + dh - 0.03, 0.014, xa, y0 + dh - 0.38, [dw, 0.35, dw, 0.35], W, W2);
}

// generic block letters for faded wall signs (stroke rects in a unit cell): no words, no marks
const GLYPHS = [
  [[0, 0, 0.2, 1], [0.8, 0, 1, 1], [0, 0.42, 1, 0.58]],
  [[0, 0, 0.2, 1], [0, 0, 1, 0.18], [0, 0.42, 0.8, 0.58], [0, 0.82, 1, 1]],
  [[0, 0, 0.2, 1], [0.8, 0, 1, 1], [0, 0, 1, 0.18], [0, 0.82, 1, 1]],
  [[0, 0, 0.2, 1], [0, 0, 1, 0.18]],
  [[0.4, 0, 0.6, 0.82], [0, 0.82, 1, 1]],
  [[0, 0, 0.2, 1], [0.8, 0, 1, 1], [0, 0, 1, 0.18]],
  [[0, 0, 0.2, 1], [0.8, 0, 1, 1], [0, 0.82, 1, 1], [0, 0.42, 1, 0.58]],
  [[0.38, 0, 0.62, 1]],
  [[0, 0, 0.2, 1], [0, 0, 1, 0.18], [0, 0.82, 1, 1]],
  [[0, 0.82, 1, 1], [0, 0.42, 1, 0.58], [0, 0, 1, 0.18], [0, 0.5, 0.2, 1], [0.8, 0, 1, 0.5]],
];

/** Height of the painted wall sign partyWall would letter on this wall. */
function signH(p, side, D, from, top) {
  const h = (k) => hash2(p.index * 3 + side, k, 621);
  const gw = Math.min(D - 1.4, 4.5 + 6 * h(1));
  return Math.min(top - 0.7 - 0.8 * h(3) - from - 0.5, gw * (0.32 + 0.22 * h(4)), 5.5);
}

/**
 * Exposed party wall: a demolished neighbor's roof scar, or a faded painted wall sign, plus tie-rod
 * anchors. Returns whether it drew a scar or a sign (decided by hash alone, the same at every LOD).
 */
function partyWall(E, p, Fs, D, from, top, side) {
  const f = E.f;
  const z = 0.03;
  let drew = false;
  if (top - from > 6.5 && hash2(p.index, side, 607) < 0.5) {
    drew = true;
    // the scar of a demolished neighbor: cleaner brick where its gabled roof once stood against the
    // wall, outlined by the old tar flashing (an exposed party wall is rarely one blank sheet)
    const ye = from + 1.2 + 1.5 * hash2(p.index, 3, 607), yr = Math.min(top - 1.2, ye + 2.4 + 1.6 * hash2(p.index, 4, 607));
    const xm = D * (0.4 + 0.2 * hash2(p.index, 5, 607));
    const w0 = p.wall;
    const clean = { ...w0, r: w0.r * 1.1, g: w0.g * 1.08, b: w0.b * 1.06, grime: w0.grime * 0.25, _ao: null };
    f.quadL(Fs, [[0, from, z], [D, from, z], [D, ye, z], [0, ye, z]], [0, 0, 1], clean, [0, from, D, from, D, ye, 0, ye]);
    f.triL(Fs, [[0, ye, z], [D, ye, z], [xm, yr, z]], [0, 0, 1], clean, [0, ye, D, ye, xm, yr]);
    const fl = mat(L.TAR, T(0.14, 0.13, 0.12), { grime: 0.2 });
    const band = (xa, ya, xb, yb) => f.quadL(Fs, [[xa, ya, z + 0.005], [xb, yb, z + 0.005], [xb, yb + 0.1, z + 0.005], [xa, ya + 0.1, z + 0.005]], [0, 0, 1], fl, [0, 0, 1, 0, 1, 0.1, 0, 0.1]);
    band(0, ye, xm, yr);
    band(xm, yr, D, ye);
  } else if (top - from > 3.2 && hash2(p.index, side, 619) < 0.45 && signH(p, side, D, from, top) >= 1.5) {
    // a faded painted wall sign high on the brick: a ground panel, a keyline border and two or three
    // lines of block lettering (generic letterforms, no words)
    drew = true;
    if (!E.lod0) return drew;
    const h = (k) => hash2(p.index * 3 + side, k, 621);
    const gw = Math.min(D - 1.4, 4.5 + 6 * h(1));
    const gx0 = 0.7 + (D - 1.4 - gw) * h(2);
    const gy1 = top - 0.7 - 0.8 * h(3);
    const gh = signH(p, side, D, from, top);
    const gy0 = gy1 - gh;
    const pal = [[T(0.86, 0.82, 0.7), T(0.36, 0.13, 0.1)], [T(0.42, 0.15, 0.11), T(0.84, 0.8, 0.68)], [T(0.2, 0.22, 0.25), T(0.82, 0.78, 0.66)], [T(0.8, 0.76, 0.6), T(0.14, 0.17, 0.26)], [T(0.17, 0.27, 0.19), T(0.82, 0.78, 0.62)]][Math.floor(h(5) * 5)];
    const bg = mat(L.PAINT, pal[0], { grime: 0.9 }), fg = mat(L.PAINT, pal[1], { grime: 0.85 });
    f.rect(Fs, gx0, gx0 + gw, gy0, gy1, 0.015, bg, 0);
    const kt = 0.07;
    for (const [a, b, c, d] of [[gx0 + 0.15, gx0 + gw - 0.15, gy0 + 0.15, gy0 + 0.15 + kt], [gx0 + 0.15, gx0 + gw - 0.15, gy1 - 0.15 - kt, gy1 - 0.15], [gx0 + 0.15, gx0 + 0.15 + kt, gy0 + 0.15, gy1 - 0.15], [gx0 + gw - 0.15 - kt, gx0 + gw - 0.15, gy0 + 0.15, gy1 - 0.15]]) f.rect(Fs, a, b, c, d, 0.02, fg, 0);
    const lines = gh > 3.2 ? 3 : 2;
    const slot = (gh - 0.5) / lines;
    for (let li = 0; li < lines; li++) {
      const lh = slot * (li === 0 ? 0.7 : 0.55);
      const y = gy1 - 0.25 - (li + 1) * slot + (slot - lh) / 2;
      const lw = lh * (li === 0 ? 0.68 : 0.6), gap = lh * 0.22;
      const nL = Math.max(3, Math.min(16, Math.floor((gw - 0.8) / (lw + gap))));
      const space = 1 + Math.floor(h(10 + li) * (nL - 2));
      const run = nL * (lw + gap) - gap;
      let x = gx0 + (gw - run) / 2;
      for (let k = 0; k < nL; k++, x += lw + gap) {
        if (k === space && nL > 5) continue;
        for (const [a, b, c, d] of GLYPHS[Math.floor(hash2(p.index + li * 17, k, 623) * GLYPHS.length)]) f.rect(Fs, x + a * lw, x + b * lw, y + c * lh, y + d * lh, 0.022, fg, 0);
      }
    }
  }
  if (FINE) {
    // tie-rod anchor plates where the floor joists are pinned through the wall
    for (const fl of p.floors) {
      if (fl.y0 < from + 0.6 || fl.y0 > top - 0.6) continue;
      for (let x = 1.3; x < D - 0.8; x += 2.7) f.box(Fs, x - 0.11, x + 0.11, fl.y0 - 0.11, fl.y0 + 0.11, 0, 0.03, E.iron, 4 | 16);
    }
  }
  return drew;
}

/** Flush window quads (no recess) for secondary facades. */
function windowsFlush(E, p, F, s) {
  for (const fl of s.floors) {
    if (!fl.row) continue;
    const { y0, y1, row, fi } = fl;
    const kind = row.kind ?? s.kind;
    const { W, W2 } = winData(p, kind, row.pattern ?? 1, s.frame, fi + 20, 0.2, { seedOff: 3.3 });
    W[0] = row.sill;
    const wy0 = y0 + row.sill, wy1 = Math.min(y1 - 0.15, wy0 + row.h);
    const ww = row.ww || s.ww;
    E.w.rect(F, s.x0, s.x0 + s.n * s.cell, wy0, wy1, 0.02, s.x0, y0, [s.cell, y1 - y0, ww, wy1 - wy0], W, W2);
    if (E.lod0) {
      for (let i = 0; i < s.n; i++) {
        const xc = s.x0 + (i + 0.5) * s.cell;
        E.f.box(F, xc - ww / 2 - 0.05, xc + ww / 2 + 0.05, wy0 - 0.08, wy0 + 0.02, 0, 0.06, p.stone || s.wall, 4 | 16 | 1 | 2);
        if (s.lintel) E.f.box(F, xc - ww / 2 - 0.1, xc + ww / 2 + 0.1, wy1, wy1 + 0.2, 0, 0.04, p.stone || p.trim || s.wall, 16 | 8 | 1 | 2);
      }
    }
  }
}

// flat roofs: each building has its own membrane (black tar, weathered grey, silver coating, a light
// single-ply sheet or warm gravel ballast), so a block seen from the air is not one even dark sheet
const roofMembranes = new Map();
function roofTar(E, p) {
  const h = hash2(p.index | 0, 97, 3);
  const k = h < 0.38 ? 0 : h < 0.58 ? 1 : h < 0.78 ? 2 : h < 0.9 ? 3 : 4;
  if (k === 0) return E.tar;
  let m = roofMembranes.get(k);
  if (!m) {
    const tint = [T(1.4, 1.4, 1.37), T(1.72, 1.74, 1.78), T(1.86, 1.86, 1.8), T(1.55, 1.42, 1.22)][k - 1];
    m = mat(L.TAR, tint, { grime: k === 3 ? 0.45 : 0.3 });
    roofMembranes.set(k, m);
  }
  return m;
}

function roofs(E, p, F, W, D, H, bay) {
  const f = E.f;
  const lod0 = E.lod0;
  const tar = roofTar(E, p);
  const slate = E.slate;
  if (p.roof === 'mansard') {
    const mh = p.mansardH, ms = mh * 0.32;
    const z0 = -0.05;
    const sl = Math.hypot(mh, ms);
    const n = [0, ms / sl, mh / sl];
    f.quadL(F, [[0, H, z0], [W, H, z0], [W, H + mh, z0 - ms], [0, H + mh, z0 - ms]], n, slate, [0, 0, W, 0, W, sl, 0, sl]);
    // back slope (steeper, plain)
    const Fb = F.back(W, D);
    f.quadL(Fb, [[0, H, 0], [W, H, 0], [W, H + mh, -ms * 0.6], [0, H + mh, -ms * 0.6]], [0, 0.3, 0.95], slate, [0, 0, W, 0, W, sl, 0, sl]);
    // flat top
    f.quadL(F, [[0, H + mh, z0 - ms], [W, H + mh, z0 - ms], [W, H + mh, -D + ms * 0.6], [0, H + mh, -D + ms * 0.6]], [0, 1, 0], tar, [0, 0, W, 0, W, D, 0, D]);
    // side gables where exposed
    for (const [Fs, nb, end, flip] of [[F.left(W, D), p.neighborL, p.endL, false], [F.right(W, D), p.neighborR, p.endR, true]]) {
      if (!end && nb >= H + mh - 0.1) continue;
      // trapezoid in side frame coordinates: x = depth from back (0..D)
      const a = flip ? ms : D - ms, b = flip ? D - ms * 0.6 : ms * 0.6;
      const xFront = flip ? 0 : D, xBack = flip ? D : 0;
      f.quadL(Fs, [[Math.min(xBack, xFront), H, 0], [Math.max(xBack, xFront), H, 0], [Math.max(a, b), H + mh, 0], [Math.min(a, b), H + mh, 0]], [0, 0, 1], p.wall, [0, H, D, H, Math.max(a, b), H + mh, Math.min(a, b), H + mh]);
    }
    // dormers
    if (lod0 || true) {
      for (let i = 0; i < bay.n; i++) {
        const xc = bay.x0 + (i + 0.5) * bay.cell;
        dormer(E, p, F, xc, H + 0.35, z0 - 0.02, ms, mh, lod0, i);
      }
    }
  } else if (p.roof === 'gable') {
    const rise = D * 0.25;
    const sl = Math.hypot(D / 2, rise);
    const nf = [0, (D / 2) / sl, rise / sl];
    f.quadL(F, [[0, H, 0.15], [W, H, 0.15], [W, H + rise, -D / 2], [0, H + rise, -D / 2]], nf, slate, [0, 0, W, 0, W, sl, 0, sl]);
    const Fb = F.back(W, D);
    f.quadL(Fb, [[0, H, 0.15], [W, H, 0.15], [W, H + rise, -D / 2], [0, H + rise, -D / 2]], nf, slate, [0, 0, W, 0, W, sl, 0, sl]);
    for (const [Fs, nb, end] of [[F.left(W, D), p.neighborL, p.endL], [F.right(W, D), p.neighborR, p.endR]]) {
      if (!end && nb >= H + rise - 0.1) continue;
      f.triL(Fs, [[0, H, 0], [D, H, 0], [D / 2, H + rise, 0]], [0, 0, 1], p.wall, [0, H, D, H, D / 2, H + rise]);
      // rake boards finish the gable's edges, so the end wall never meets the slates in a raw line
      if (lod0 && end) {
        const rt = p.trim || p.stone || p.wall;
        beam(f, Fs, -0.15, H - 0.02, 0.07, D / 2, H + rise + 0.06, 0.07, 0.24, rt);
        beam(f, Fs, D / 2, H + rise + 0.06, 0.07, D + 0.15, H - 0.02, 0.07, 0.24, rt);
      }
    }
    for (let i = 0; i < bay.n; i++) {
      if (bay.n === 3 && i === 1 && !lod0) continue;
      const xc = bay.x0 + (i + 0.5) * bay.cell;
      dormer(E, p, F, xc, H + 0.5, 0.1 - 0.5 * D * 0.1, D / 2 * 0.55, rise * 0.55, lod0, i);
    }
    if (lod0) f.box(F, -0.02, W + 0.02, H + rise - 0.05, H + rise + 0.08, -D / 2 - 0.12, -D / 2 + 0.12, mat(L.IRON, T(0.5, 0.5, 0.52), { grime: 0.2 }), 4 | 16 | 32 | 1 | 2);
  } else {
    // flat roof with low parapet
    const par = p.parapet ?? 0.35;
    f.quadL(F, [[0, H, 0], [W, H, 0], [W, H, -D], [0, H, -D]], [0, 1, 0], tar, [0, 0, W, 0, W, D, 0, D]);
    if (lod0) {
      const cop = p.stone || p.wall;
      f.box(F, 0, W, H, H + par, -0.3, 0, p.wall, 4 | 16 | 32 | 1 | 2, p.uo);
      // stone coping with a drip edge
      f.box(F, -0.05, W + 0.05, H + par, H + par + 0.13, -0.35, 0.06, cop, 63);
      if (p.parapetPanel) {
        // raised central name panel: a stepped block or a low pediment, with a plaque
        const a = W * (0.5 - 0.17 - 0.06 * hash2(p.index, 41, 1)), b = W - a, ph = 0.7 + 0.5 * hash2(p.index, 41, 2), y = H + par + 0.13;
        f.box(F, a, b, H + par, y + ph, -0.3, 0, p.wall, 4 | 16 | 32 | 1 | 2, p.uo);
        if (p.parapetPanel === 'stepped') {
          f.box(F, a - 0.05, b + 0.05, y + ph, y + ph + 0.12, -0.35, 0.06, cop, 63);
          f.box(F, a + (b - a) * 0.3, b - (b - a) * 0.3, y + ph + 0.12, y + ph + 0.5, -0.3, 0, p.wall, 4 | 16 | 32 | 1 | 2, p.uo);
          f.box(F, a + (b - a) * 0.3 - 0.05, b - (b - a) * 0.3 + 0.05, y + ph + 0.5, y + ph + 0.62, -0.35, 0.06, cop, 63);
        } else {
          const m = (a + b) / 2, rise = (b - a) * 0.22;
          f.box(F, a - 0.05, b + 0.05, y + ph, y + ph + 0.12, -0.35, 0.06, cop, 63);
          f.triL(F, [[a, y + ph + 0.12, 0.02], [b, y + ph + 0.12, 0.02], [m, y + ph + 0.12 + rise, 0.02]], [0, 0, 1], p.wall, [a, 0, b, 0, m, rise]);
          f.triL(F, [[b, y + ph + 0.12, -0.3], [a, y + ph + 0.12, -0.3], [m, y + ph + 0.12 + rise, -0.3]], [0, 0, -1], p.wall, [a, 0, b, 0, m, rise]);
          const sl = Math.hypot((b - a) / 2, rise), cx = (b - a) / 2 / sl, cy = rise / sl;
          for (const [x0, x1, sg] of [[a - 0.08, m, 1], [m, b + 0.08, -1]]) {
            const y0 = sg > 0 ? y + ph + 0.1 : y + ph + 0.1 + rise + 0.04, y1 = sg > 0 ? y + ph + 0.1 + rise + 0.04 : y + ph + 0.1;
            f.quadL(F, [[x0, y0, 0.07], [x1, y1, 0.07], [x1, y1 + 0.13, 0.07], [x0, y0 + 0.13, 0.07]], [0, 0, 1], cop, [0, 0, sl, 0, sl, 0.13, 0, 0.13]);
            f.quadL(F, [[x0, y0 + 0.13, 0.07], [x1, y1 + 0.13, 0.07], [x1, y1 + 0.13, -0.36], [x0, y0 + 0.13, -0.36]], [-sg * cy, cx, 0], cop, [0, 0, sl, 0, sl, 0.43, 0, 0.43]);
          }
        }
        // plaque
        f.box(F, (a + b) / 2 - Math.min(0.9, (b - a) * 0.3), (a + b) / 2 + Math.min(0.9, (b - a) * 0.3), y + ph * 0.25, y + ph * 0.8, 0, 0.05, cop, 1 | 2 | 4 | 8 | 16);
      }
      // rear parapet (its outer face too: seen from the alley the roof edge was open to the sky)
      f.box(F, 0, W, H, H + par * 0.6, -D, -D + 0.25, p.wall, 4 | 16 | 32 | 1 | 2);
      if (p.endL || p.neighborL < H) f.box(F, 0, 0.25, H, H + par, -D, -0.3, p.wall, 4 | 1 | 2);
      if (p.endR || p.neighborR < H) f.box(F, W - 0.25, W, H, H + par, -D, -0.3, p.wall, 4 | 1 | 2);
    } else {
      f.rect(F, 0, W, H, H + par, 0, p.wall, p.uo);
      // far cells keep the coping and the rear parapet: from the air they outline every roof
      f.box(F, -0.05, W + 0.05, H + par, H + par + 0.13, -0.35, 0.06, p.stone || p.wall, 4 | 16);
      f.box(F, 0, W, H, H + par * 0.6, -D, -D + 0.25, p.wall, 4 | 32);
      if (p.endL || p.neighborL < H) f.box(F, 0, 0.25, H, H + par, -D, -0.3, p.wall, 4 | 1 | 2);
      if (p.endR || p.neighborR < H) f.box(F, W - 0.25, W, H, H + par, -D, -0.3, p.wall, 4 | 1 | 2);
    }
  }
  roofItems(E, p, F, W, D, H);
}

function dormer(E, p, F, xc, yb, zf, ms, mh, lod0, i) {
  const f = E.f;
  const w = Math.min(1.25, p.ww + 0.3), h = Math.min(mh - 0.55, 1.75);
  const x0 = xc - w / 2, x1 = xc + w / 2;
  const back = zf - ms - 0.4;
  const dm = p.brown ? p.trim : mat(L.PAINT, PAINT.white, { grime: 0.3 });
  // cheeks
  f.box(F, x0, x1, yb, yb + h, back, zf, dm, 1 | 2);
  // front frame around the window
  const wx0 = x0 + 0.16, wx1 = x1 - 0.16, wy0 = yb + 0.18, wy1 = yb + h - 0.12;
  f.rect(F, x0, x1, yb, wy0, zf, dm);
  f.rect(F, x0, x1, wy1, yb + h, zf, dm);
  f.rect(F, x0, wx0, wy0, wy1, zf, dm);
  f.rect(F, wx1, x1, wy0, wy1, zf, dm);
  const rd = 0.1;
  if (lod0) {
    const dr = withAO(dm, 0.7);
    f.quadL(F, [[wx0, wy0, zf], [wx0, wy0, zf - rd], [wx0, wy1, zf - rd], [wx0, wy1, zf]], [1, 0, 0], dr, [0, 0, rd, 0, rd, 1, 0, 1]);
    f.quadL(F, [[wx1, wy0, zf - rd], [wx1, wy0, zf], [wx1, wy1, zf], [wx1, wy1, zf - rd]], [-1, 0, 0], dr, [0, 0, rd, 0, rd, 1, 0, 1]);
    f.quadL(F, [[wx0, wy1, zf - rd], [wx1, wy1, zf - rd], [wx1, wy1, zf], [wx0, wy1, zf]], [0, -1, 0], dr, [0, 0, 1, 0, 1, rd, 0, rd]);
    f.quadL(F, [[wx0, wy0, zf], [wx1, wy0, zf], [wx1, wy0, zf - rd], [wx0, wy0, zf - rd]], [0, 1, 0], dr, [0, 0, 1, 0, 1, rd, 0, rd]);
  }
  const { W, W2 } = winData(p, KIND.res, 1, p.frame, 30 + i, rd);
  W[0] = 0;
  E.w.rect(F, wx0, wx1, wy0, wy1, zf - rd, wx0, wy0, [wx1 - wx0, wy1 - wy0, wx1 - wx0, wy1 - wy0], W, W2);
  // little gable roof
  const ry = yb + h, rh = 0.42, ov = 0.08;
  const sl = Math.hypot(w / 2 + ov, rh);
  const roofM = E.slate;
  f.quadL(F, [[x0 - ov, ry - 0.05, zf + 0.1], [xc, ry + rh, zf + 0.1], [xc, ry + rh, back], [x0 - ov, ry - 0.05, back]], [-rh / sl, (w / 2 + ov) / sl, 0], roofM, [0, 0, sl, 0, sl, 1, 0, 1]);
  f.quadL(F, [[xc, ry + rh, zf + 0.1], [x1 + ov, ry - 0.05, zf + 0.1], [x1 + ov, ry - 0.05, back], [xc, ry + rh, back]], [rh / sl, (w / 2 + ov) / sl, 0], roofM, [0, 0, sl, 0, sl, 1, 0, 1]);
  f.triL(F, [[x0, ry, zf + 0.02], [x1, ry, zf + 0.02], [xc, ry + rh - 0.04, zf + 0.02]], [0, 0, 1], dm, [x0, 0, x1, 0, xc, rh]);
}

function emitStoop(E, p, F, doorCx, doorW) {
  const f = E.f;
  const lod0 = E.lod0;
  const rise = p.stoop.rise;
  const sw = doorW + 0.5;
  const sx0 = doorCx - sw / 2, sx1 = doorCx + sw / 2;
  const stoneM = p.brown ? p.stone : mat(L.GRANITE, GRANITE[0], { grime: 0.45 });
  const nR = Math.max(2, Math.round(rise / 0.175));
  const rH = rise / nR;
  const tread = p.brown ? Math.min(0.28, (p.yard - 0.9) / Math.max(1, nR - 1)) : 0.3;
  const landing = p.brown ? 0.95 : 0.0;
  const run = landing + (nR - 1) * tread + (p.brown ? 0 : tread);
  if (!lod0) {
    // simple ramp block
    f.box(F, sx0, sx1, 0, rise, 0, Math.max(0.3, run * 0.6), stoneM, 1 | 2 | 4 | 16);
    if (p.yard > 0) f.quadL(F, [[0, 0.03, p.yard], [p.W, 0.03, p.yard], [p.W, 0.03, 0], [0, 0.03, 0]], [0, 1, 0], E.paver, [0, 0, p.W, 0, p.W, p.yard, 0, p.yard]);
    return;
  }
  if (E.px) E.px.hull(F, [[sx0, 0, run], [sx1, 0, run], [sx1, 0, 0], [sx0, 0, 0]], [[sx0, rH * 0.8, run], [sx1, rH * 0.8, run], [sx1, rise - 0.03, 0], [sx0, rise - 0.03, 0]]);
  if (p.brown) {
    const fixed = [[run, 0]];
    for (let k = 0; k < nR; k++) {
      const zEdge = run - k * tread;
      fixed.push([zEdge, (k + 1) * rH]);
      fixed.push([k < nR - 1 ? zEdge - tread : 0, (k + 1) * rH]);
    }
    fixed.push([0, 0]);
    f.profile(F, sx0, sx1, fixed, stoneM, 3);
    // iron railings following the nosing line
    const iron = E.iron;
    for (const x of [sx0 + 0.05, sx1 - 0.05]) {
      const zb = run - 0.05, yb = rH + 0.9, zt = landing, yt = rise + 0.9;
      beam(f, F, x, yb, zb, x, yt, zt, 0.05, iron);
      beam(f, F, x, yt, zt, x, yt, 0.05, 0.05, iron);
      // newel post
      f.box(F, x - 0.06, x + 0.06, rH, rH + 1.05, zb - 0.06, zb + 0.06, iron, 63);
      f.box(F, x - 0.08, x + 0.08, rH + 1.05, rH + 1.12, zb - 0.08, zb + 0.08, iron, 63);
      // balusters on each step
      for (let k = 0; k < (FINE ? nR - 1 : 0); k++) {
        const zE = run - k * tread - tread * 0.5;
        const yS = (k + 1) * rH;
        const yR = yb + ((zb - zE) / (zb - zt)) * (yt - yb);
        f.box(F, x - 0.012, x + 0.012, yS, yR, zE - 0.012, zE + 0.012, iron, 1 | 2 | 16 | 32);
        const zE2 = zE - tread * 0.5;
        if (zE2 > landing) {
          const yR2 = yb + ((zb - zE2) / (zb - zt)) * (yt - yb);
          f.box(F, x - 0.012, x + 0.012, yS, yR2, zE2 - 0.012, zE2 + 0.012, iron, 1 | 2 | 16 | 32);
        }
      }
      railingZ(f, F, x, 0.05, landing, rise, 0.9, iron, 0.14);
    }
    // yard paving, garden bed and fence
    const yard = p.yard;
    f.quadL(F, [[0, 0.03, yard], [p.W, 0.03, yard], [p.W, 0.03, 0], [0, 0.03, 0]], [0, 1, 0], E.paver, [0, 0, p.W, 0, p.W, yard, 0, yard]);
    const bedA = p.doorBay === 0 ? sx1 + 0.3 : 0.2, bedB = p.doorBay === 0 ? p.W - 0.2 : sx0 - 0.3;
    if (bedB - bedA > 0.8 && !p.shop) {
      f.box(F, bedA, bedB, 0.03, 0.28, 0.6, yard - 0.4, mat(L.GRANITE, GRANITE[0], { grime: 0.5 }), 1 | 2 | 4 | 16 | 32);
      // mulch bed with low ground cover
      f.box(F, bedA + 0.08, bedB - 0.08, 0.28, 0.31, 0.68, yard - 0.48, mat(L.TAR, T(0.55, 0.4, 0.3), { grime: 0.3 }), 4);
      // lumpy shrubs: clusters of rounded clipped mounds in two olive greens (close up) or offset
      // blocks (mid distance), plus a flowering perennial clump
      const r = new RNG(p.seed * 77);
      const leafA = mat(L.FOLIAGE, T(0.62, 0.48, 0.55), { grime: 0 }), leafB = mat(L.FOLIAGE, T(0.8, 0.6, 0.62), { grime: 0 });
      const nS = Math.max(1, Math.round((bedB - bedA) / 1.1));
      for (let k = 0; k < nS; k++) {
        const cx = bedA + 0.45 + ((k + 0.5) / nS) * (bedB - bedA - 0.9) + r.float(-0.15, 0.15), cz = r.float(1.0, Math.max(1.05, yard - 0.9)), s = r.float(0.28, 0.45);
        for (let j = 0; j < (FINE ? 4 : 2); j++) {
          const ox = r.float(-0.5, 0.5) * s, oz = r.float(-0.5, 0.5) * s, ss = s * r.float(0.5, 0.8), hh = s * r.float(1.0, 1.9);
          if (FINE && j === 3) continue; // three rounded mounds (about the triangles of four blocks) read fuller
          if (FINE) {
            const z0 = cz + oz - ss, z1 = cz + oz + ss, y0 = 0.3;
            f.profile(F, cx + ox - ss, cx + ox + ss, [[z1, y0], [z1 + 0.05 * ss, y0 + hh * 0.55], [(z0 + z1) / 2, y0 + hh], [z0 - 0.05 * ss, y0 + hh * 0.55], [z0, y0]], j % 2 ? leafB : leafA);
          } else f.box(F, cx + ox - ss, cx + ox + ss, 0.3, 0.3 + hh, cz + oz - ss, cz + oz + ss, j % 2 ? leafB : leafA, 1 | 2 | 4 | 16 | 32);
        }
      }
      if (r.bool(0.6) && FINE) {
        const fx = r.float(bedA + 0.3, bedB - 0.3), fm = mat(L.PAINT, r.pick(FLOWERS), { grime: 0 });
        for (let j = 0; j < 5; j++) {
          const ox = fx + r.float(-0.3, 0.3), oz = r.float(0.9, Math.max(0.95, yard - 0.7));
          f.box(F, ox - 0.07, ox + 0.07, 0.3, 0.45 + r.float(0, 0.15), oz - 0.07, oz + 0.07, j % 2 ? fm : leafA, 1 | 2 | 4 | 16 | 32);
        }
      }
    }
    // fence along the lot front (gap at the stoop)
    const fz = yard - 0.08;
    if (p.shop) return; // shop fronts keep an open paved forecourt
    if (sx0 - 0.1 > 0.1) railing(f, F, 0.05, sx0 - 0.05, 0.03, fz, 0.95, iron, 0.14);
    if (p.W - 0.05 > sx1 + 0.1) railing(f, F, sx1 + 0.05, p.W - 0.05, 0.03, fz, 0.95, iron, 0.14);
  } else {
    // federal: a few granite steps protruding onto the sidewalk
    const n = nR;
    for (let k = 0; k < n; k++) {
      const z1 = (n - k) * tread;
      f.box(F, sx0 - 0.05 + k * 0.03, sx1 + 0.05 - k * 0.03, 0, (k + 1) * rH, 0, z1, stoneM, 1 | 2 | 4 | 16);
    }
    const iron = E.iron;
    {
      for (const x of [sx0 - 0.02, sx1 + 0.02]) {
        beam(f, F, x, rH + 0.85, n * tread - 0.05, x, rise + 0.85, 0.05, 0.04, iron);
        f.box(F, x - 0.025, x + 0.025, rH, rH + 0.9, n * tread - 0.08, n * tread - 0.03, iron, 63);
        for (let k = 1; k < n; k++) {
          const z = (n - k) * tread - 0.12;
          f.box(F, x - 0.01, x + 0.01, (k + 1) * rH, rise + 0.85 + ((rH + 0.85 - rise - 0.85) * z) / (n * tread), z - 0.01, z + 0.01, iron, 1 | 2 | 16 | 32);
        }
      }
    }
    // granite water table at the base
    f.box(F, 0, p.W, 0, 0.45, 0, 0.04, mat(L.GRANITE, GRANITE[0], { grime: 0.5 }), 4 | 16 | 1 | 2);
    // basement areaway: railed lightwell along the facade with low basement windows behind it
    if (p.areaway) {
      const az = 1.0;
      const spans = [[0.08, sx0 - 0.12], [sx1 + 0.12, p.W - 0.08]].filter(([a, b]) => b - a > 0.8);
      for (const [a, b] of spans) {
        f.box(F, a, b, 0, 0.14, az - 0.06, az + 0.06, stoneM, 1 | 2 | 4 | 16 | 32);
        railing(f, F, a + 0.02, b - 0.02, 0.14, az, 0.92, iron, 0.12);
        railingZ(f, F, a + 0.02, 0.05, az, 0.14, 0.92, iron, 0.12);
        railingZ(f, F, b - 0.02, 0.05, az, 0.14, 0.92, iron, 0.12);
        f.quadL(F, [[a, 0.015, az - 0.06], [b, 0.015, az - 0.06], [b, 0.015, 0.05], [a, 0.015, 0.05]], [0, 1, 0], mat(L.TAR, T(0.18, 0.17, 0.16), { grime: 0.5 }), [0, 0, b - a, 0, b - a, 1, 0, 1]);
        // half-sunk basement windows under the bays
        for (let i = 0; i < p.bay.n; i++) {
          if (i === p.doorBay) continue;
          const xc = p.bay.x0 + (i + 0.5) * p.bay.cell, ww = Math.min(p.ww, 1.0);
          if (xc - ww / 2 < a || xc + ww / 2 > b) continue;
          const { W, W2 } = winData(p, KIND.res, 2, p.frame, 11, 0.12, {});
          W[0] = 0;
          f.box(F, xc - ww / 2 - 0.08, xc + ww / 2 + 0.08, 0.66, 0.78, 0, 0.05, stoneM, 1 | 2 | 4 | 8 | 16);
          E.w.rect(F, xc - ww / 2, xc + ww / 2, 0.08, 0.64, 0.045, xc - ww / 2, 0.08, [ww, 0.56, ww, 0.56], W, W2);
        }
      }
    }
  }
}

// =================================================================================================
// ROOF ITEMS
// =================================================================================================

function roofItems(E, p, F, W, D, H) {
  const f = E.f;
  const lod0 = E.lod0;
  const rs = p.roofStuff || {};
  const r = new RNG(p.seed * 31 + 7);
  const roofY = p.roof === 'mansard' ? H + p.mansardH : p.roof === 'gable' ? H : H;
  // chimneys on party walls
  for (const c of p.chimneys || []) {
    const cx = Math.min(W - 0.4, Math.max(0.4, c.x));
    const yb = p.roof === 'gable' ? H + D * 0.25 * (1 - Math.abs(c.z + D / 2) / (D / 2)) - 0.4 : roofY;
    const w = 0.42, dd = 0.65;
    f.box(F, cx - w, cx + w, yb - 0.2, yb + c.h, c.z - dd, c.z + dd, p.fam === 'row' ? E.chimneyBrick(p) : p.wall, 63);
    if (lod0) {
      f.box(F, cx - w - 0.06, cx + w + 0.06, yb + c.h, yb + c.h + 0.12, c.z - dd - 0.06, c.z + dd + 0.06, E.capStone, 63);
      if (FINE) for (let k = 0; k < 3; k++) f.cylinder(F, cx, c.z - 0.38 + k * 0.38, 0.1, yb + c.h + 0.12, yb + c.h + 0.42, E.terracotta, 6, true);
    }
  }
  // far cells carry the same items at the same places (the generator draws them in the same order),
  // as plain boxes without grilles, rails or masts: from the air a roof reads by its stair heads,
  // machinery and tanks, and nothing appears or vanishes at the detail switch
  const lo = !lod0 && p.fam !== 'tower';
  const B5 = 1 | 2 | 4 | 16 | 32;
  // (hatches and skylights are too small to read from there: only their draw is kept)
  if (rs.hatch && !lo) f.box(F, W * 0.5 - 0.5, W * 0.5 + 0.5, roofY, roofY + 0.5, -D * 0.55 - 0.6, -D * 0.55 + 0.6, E.metal, 63);
  if (rs.skylight) {
    const sx = r.float(0.8, Math.max(0.9, W - 1.8));
    if (!lo) {
      f.box(F, sx, sx + 1.0, roofY, roofY + 0.3, -D * 0.35 - 0.7, -D * 0.35 + 0.7, E.metal, 63);
      f.box(F, sx + 0.08, sx + 0.92, roofY + 0.3, roofY + 0.36, -D * 0.35 - 0.62, -D * 0.35 + 0.62, E.darkGlass, 4);
    }
  }
  if (rs.hvac) {
    const n = p.fam === 'row' ? 1 : r.int(2, 4);
    for (let k = 0; k < n; k++) {
      const hx = r.float(1, Math.max(1.2, W - 2.5)), hz = -r.float(2, Math.max(2.5, D - 3));
      const hw = r.float(1.0, 2.2), hd = r.float(0.8, 1.6), hh = r.float(0.8, 1.5);
      f.box(F, hx, hx + hw, roofY, roofY + hh, hz - hd, hz, E.metal, lo ? B5 : 63);
      if (lo) continue;
      f.box(F, hx + 0.1, hx + hw - 0.1, roofY + 0.2, roofY + hh - 0.15, hz - hd - 0.02, hz - hd + 0.02, E.grille, 16 | 32);
      if (hw > 1.4) f.cylinder(F, hx + hw * 0.5, hz - hd * 0.5, hd * 0.35, roofY + hh, roofY + hh + 0.12, E.grille, 8, true);
    }
  }
  if (rs.tank) waterTank(E, F, r.float(2, Math.max(2.2, W - 2)), -r.float(3, Math.max(3.2, D - 3)), roofY, !lo);
  if (rs.stair && p.fam !== 'tower') {
    // stair head house with a door and a little cap
    const sx = r.float(0.4, Math.max(0.5, W - 2.8)), sz = -r.float(2.5, Math.max(2.6, D * 0.6));
    f.box(F, sx, sx + 2.2, roofY, roofY + 2.4, sz - 2.6, sz, p.wall, lo ? B5 : 63);
    f.box(F, sx - 0.05, sx + 2.25, roofY + 2.4, roofY + 2.52, sz - 2.65, sz + 0.05, E.capStone, lo ? 4 : 63);
    if (!lo) f.box(F, sx + 0.6, sx + 1.5, roofY, roofY + 2.0, sz, sz + 0.03, E.metal, 16);
  }
  // a share of the flat-roofed row houses and triple-deckers carry a roof deck too (hashed, so the
  // plan's own draws are untouched); theirs sits at the back of the roof, clear of the hatch
  const rearDeck = !rs.deck && (p.fam === 'row' || p.fam === 'triple') && p.roof !== 'gable' && !p.gable && D > 8 && hash2(p.index | 0, 98, 1) < (p.fam === 'triple' ? 0.35 : 0.25);
  if ((rs.deck || rearDeck) && p.fam !== 'tower' && W > 4) {
    // timber roof deck on short posts, with a railing (a North End signature)
    const dx0 = 0.4, dx1 = Math.min(W - 0.4, dx0 + r.float(3.5, 6));
    const dep = Math.min(D * (rearDeck ? 0.3 : 0.5), r.float(3, 5));
    const dz1 = rearDeck ? -D * 0.55 - 0.9 : -0.8, dz0 = dz1 - dep;
    const wood = mat(L.PAINT, T(0.42, 0.32, 0.22), { grime: 0.4 });
    f.box(F, dx0, dx1, roofY + 0.35, roofY + 0.45, dz0, dz1, wood, lo ? 4 | 16 : 63);
    if (lo) {
      if (rs.bulkhead) bulkhead(E, p, F, W, D, roofY, true);
      return;
    }
    for (const [x, z] of [[dx0 + 0.1, dz0 + 0.1], [dx1 - 0.1, dz0 + 0.1], [dx0 + 0.1, dz1 - 0.1], [dx1 - 0.1, dz1 - 0.1]]) f.box(F, x - 0.05, x + 0.05, roofY, roofY + 1.45, z - 0.05, z + 0.05, wood, 1 | 2 | 16 | 32);
    f.box(F, dx0, dx1, roofY + 1.4, roofY + 1.47, dz1 - 0.08, dz1, wood, 63);
    f.box(F, dx0, dx1, roofY + 1.4, roofY + 1.47, dz0, dz0 + 0.08, wood, 63);
    f.box(F, dx0, dx0 + 0.08, roofY + 1.4, roofY + 1.47, dz0, dz1, wood, 63);
    f.box(F, dx1 - 0.08, dx1, roofY + 1.4, roofY + 1.47, dz0, dz1, wood, 63);
    if (FINE) {
      for (let x = dx0 + 0.25; x < dx1 - 0.1; x += 0.25) f.box(F, x - 0.02, x + 0.02, roofY + 0.45, roofY + 1.4, dz1 - 0.06, dz1 - 0.02, wood, 1 | 2 | 16 | 32);
    } else f.box(F, dx0, dx1, roofY + 0.45, roofY + 1.4, dz1 - 0.05, dz1 - 0.03, mat(L.GRILLE, T(0.42, 0.32, 0.22), { grime: 0.4 }), 16 | 32);
    // a patio umbrella or a pair of chairs
    if (r.bool(0.5)) {
      const ux = (dx0 + dx1) / 2, uz = (dz0 + dz1) / 2;
      f.box(F, ux - 0.025, ux + 0.025, roofY + 0.45, roofY + 2.3, uz - 0.025, uz + 0.025, E.metal, 1 | 2 | 16 | 32);
      f.cone(F, ux, uz, 1.1, roofY + 2.0, roofY + 2.45, mat(L.PAINT, r.pick([T(0.75, 0.2, 0.15), T(0.15, 0.35, 0.25), T(0.85, 0.82, 0.7)]), { grime: 0.2 }), 8);
    }
  }
  if (lo) {
    if (rs.bulkhead) bulkhead(E, p, F, W, D, roofY, true);
    return;
  }
  if (rs.dish) {
    const ax = r.float(0.6, Math.max(0.7, W - 0.6)), az = -r.float(0.6, 1.4);
    f.box(F, ax - 0.03, ax + 0.03, roofY, roofY + 0.9, az - 0.03, az + 0.03, E.metal, 1 | 2 | 16 | 32);
    f.cylinder(F, ax, az + 0.12, 0.3, roofY + 0.75, roofY + 0.8, mat(L.PAINT, T(0.8, 0.8, 0.78), { grime: 0.3 }), 8, true);
  }
  if (rs.antenna) {
    const ax = r.float(1, Math.max(1.2, W - 1)), az = -r.float(1, Math.max(1.2, D - 1));
    const ah = r.float(2.5, 6);
    f.box(F, ax - 0.03, ax + 0.03, roofY, roofY + ah, az - 0.03, az + 0.03, E.metal, 1 | 2 | 16 | 32);
    for (let k = 0; k < 3; k++) f.box(F, ax - 0.5 + k * 0.1, ax + 0.5 - k * 0.1, roofY + ah * (0.6 + k * 0.13), roofY + ah * (0.6 + k * 0.13) + 0.025, az - 0.012, az + 0.012, E.metal, 63);
  }
  if (rs.bulkhead) bulkhead(E, p, F, W, D, roofY, false);
}

// elevator / stair bulkhead of a tall block, in the wall's own material with a stone cap
function bulkhead(E, p, F, W, D, roofY, lo) {
  const bw = Math.min(5, W * 0.3), bd = Math.min(5, D * 0.3);
  E.f.box(F, W * 0.55, W * 0.55 + bw, roofY, roofY + 3.2, -D * 0.5 - bd / 2, -D * 0.5 + bd / 2, p.wall, lo ? 1 | 2 | 4 | 16 | 32 : 63);
  E.f.box(F, W * 0.55 - 0.05, W * 0.55 + bw + 0.05, roofY + 3.2, roofY + 3.35, -D * 0.5 - bd / 2 - 0.05, -D * 0.5 + bd / 2 + 0.05, E.capStone, lo ? 4 : 63);
}

function waterTank(E, F, x, z, y, lod0) {
  const f = E.f;
  const legH = 2.2, r = 1.5, h = 3.2;
  if (lod0) {
    for (const [dx, dz] of [[-1, -1], [1, -1], [1, 1], [-1, 1]]) f.box(F, x + dx * r * 0.65 - 0.07, x + dx * r * 0.65 + 0.07, y, y + legH, z + dz * r * 0.65 - 0.07, z + dz * r * 0.65 + 0.07, E.iron, 1 | 2 | 16 | 32);
    f.box(F, x - r, x + r, y + legH - 0.12, y + legH, z - r, z + r, E.iron, 4 | 8 | 1 | 2 | 16 | 32);
  } else f.box(F, x - r * 0.62, x + r * 0.62, y, y + legH, z - r * 0.62, z + r * 0.62, E.iron, 1 | 2 | 16 | 32);
  f.cylinder(F, x, z, r, y + legH, y + legH + h, E.tankWood, lod0 ? 12 : 8, false);
  if (lod0) for (const hy of [0.5, 1.6, 2.7]) f.cylinder(F, x, z, r + 0.02, y + legH + hy, y + legH + hy + 0.06, E.iron, 12, false);
  f.cone(F, x, z, r + 0.08, y + legH + h, y + legH + h + 1.0, E.tankRoof, lod0 ? 12 : 8);
}

// =================================================================================================
// BLOCK BUILDINGS (tenement / commercial / civic / campus)
// =================================================================================================

function emitBlock(p, E) {
  const f = E.f;
  const F = p.F;
  const W = p.W, D = p.Dm, H = p.H;
  const lod0 = E.lod0;
  const rng = new RNG(p.seed * 1000 + 3);
  const bay = p.bay;
  const floors = p.floors.map((fl, fi) => ({ ...fl, fi }));
  const officeKind = p.officeRows ? KIND.office : KIND.res;
  for (const fl of floors) if (fl.row) fl.row = { ...fl.row, kind: fl.fi < (p.baseFloors || 1) && fl.fi > 0 && p.classic ? KIND.office : officeKind };
  const groundH = floors[0].y1;
  const signIdx = p.shop ? pickSign(E, p) : -1;
  // most shopfronts are painted joinery in a deep color (a pale stone surround read as a blank
  // white box bolted onto the building); some keep the building's stone base
  // (cream rather than brown in the mix: a brown-painted front around dark glass read as a door slab)
  const paintedFront = (k) => mat(L.PAINT, [PAINT.black, PAINT.green, PAINT.oxblood, PAINT.navy, PAINT.cream, T(0.16, 0.17, 0.17)][Math.floor(hash2(p.index, k, 71) * 6)], { grime: 0.25 });
  const shopTrim = p.style === 'tenement' ? mat(L.PAINT, rng.pick([PAINT.black, PAINT.green, PAINT.oxblood, PAINT.navy, PAINT.cream, PAINT.brown]), { grime: 0.25 }) : hash2(p.index, 9, 71) < 0.65 ? paintedFront(1) : p.base;
  const spec = {
    W,
    H,
    x0: bay.x0,
    cell: bay.cell,
    n: bay.n,
    ww: p.ww,
    wall: p.wall,
    stone: p.stone,
    trim: p.trim,
    frame: p.frame,
    kind: officeKind,
    reveal: p.deepReveal ?? (p.concrete ? 0.5 : p.classic ? 0.4 : 0.28),
    uo: p.uo,
    floors,
    custom: [],
  };
  // ground floor
  const gfn = (E2, F2, xa, xb, y0, yt) => {
    if (p.shop) {
      if (p.style === 'tenement') {
        // shop + residential entrance door
        const dw = 1.1;
        const left = p.doorSide === 'left';
        const sa = left ? xa + dw + 0.5 : xa, sb2 = left ? xb : xb - dw - 0.5;
        storefront(E2, p, F2, sa, sb2, y0, yt, { trim: shopTrim, wall: p.wall, sign: signIdx, awning: p.shop.awning, blade: p.shop.blade, frame: FRAME.black, doorAt: 'center' });
        const da = left ? xa + 0.2 : xb - dw - 0.3;
        entranceDoor(E2, p, F2, da, da + dw, y0, yt);
        const fa = left ? xa : sb2, fb = left ? sa : xb;
        f.rect(F2, fa, da, y0, yt, 0, p.wall, p.uo);
        f.rect(F2, da + dw, fb, y0, yt, 0, p.wall, p.uo);
        f.rect(F2, da, da + dw, y0 + 2.5, yt, 0, p.wall, p.uo);
        if (E2.lod0) {
          // granite base course under the brick beside the entrance
          const gb = mat(L.GRANITE, GRANITE[Math.floor(hash2(p.index, 7, 631) * 4)], { grime: 0.55 });
          f.box(F2, fa, da, y0, y0 + 0.42, 0, 0.05, gb, 4 | 16 | (fa < 0.01 && p.endL ? 2 : 0));
          f.box(F2, da + dw, fb, y0, y0 + 0.42, 0, 0.05, gb, 4 | 16 | (fb > W - 0.01 && p.endR ? 1 : 0));
        }
      } else {
        // a run of storefronts of uneven widths (a narrow shop beside a wide one), doors placed per shop
        const nS = Math.max(1, Math.round((xb - xa) / rng.float(6, 9)));
        const cuts = [xa];
        let acc = 0;
        const wts = [];
        for (let k = 0; k < nS; k++) wts.push(0.7 + 0.6 * hash2(p.index, k, 571)), (acc += wts[k]);
        for (let k = 0; k < nS; k++) cuts.push(cuts[k] + ((xb - xa) * wts[k]) / acc);
        cuts[nS] = xb;
        for (let k = 0; k < nS; k++) {
          const idx = k === 0 ? signIdx : pickSign(E, { ...p, index: p.index + k * 13 });
          const dh = hash2(p.index, k, 577);
          storefront(E2, p, F2, cuts[k], cuts[k + 1], y0, yt, { trim: k % 2 ? shopTrim : hash2(p.index, 20 + k, 71) < 0.55 ? paintedFront(30 + k) : p.base, wall: p.base, sign: idx, awning: k === 0 ? p.shop.awning : (p.index + k) % 3 === 0 ? (p.index + k) % 7 : -1, blade: k === 0 ? p.shop.blade : -1, frame: FRAME.black, doorAt: dh < 0.4 ? 'left' : dh < 0.8 ? 'right' : 'center' });
        }
      }
    } else {
      groundBase(E2, p, F2, xa, xb, y0, yt, spec);
    }
  };
  spec.custom.push({ fi: 0, xa: 0, xb: W, top: groundH, fn: gfn });
  if (lod0) {
    facadeGrid(E, p, F, spec);
  } else {
    facadeFlat(E, p, F, { ...spec, H });
    gfn(E, F, 0, W, 0, groundH);
  }
  if (lod0) {
    // string course above the ground floor and over the base
    f.profile(F, 0, W, PROFILES.course.map(([z, y]) => [z, y + groundH - 0.1]), p.trim, (p.endL ? 1 : 0) | (p.endR ? 2 : 0));
    if (p.baseFloors > 1) f.profile(F, 0, W, PROFILES.course.map(([z, y]) => [z, y + floors[p.baseFloors].y0 - 0.1]), p.trim, (p.endL ? 1 : 0) | (p.endR ? 2 : 0));
    if (p.pilasters) {
      for (let i = 0; i <= bay.n; i++) {
        const x = bay.x0 + i * bay.cell;
        f.box(F, x - 0.28, x + 0.28, groundH, H - p.corniceH * 0.6, 0, 0.12, p.wall, 1 | 2 | 16 | 4);
      }
    }
    if (p.fins) {
      const fm = p.finMat || p.wall;
      for (let i = 0; i <= bay.n; i++) {
        const x = bay.x0 + i * bay.cell;
        f.box(F, x - 0.18, x + 0.18, groundH, H, 0, 0.75, fm, 1 | 2 | 16 | 4);
      }
      for (const fl of floors) if (fl.fi > 0) f.box(F, 0, W, fl.y0 - 0.25, fl.y0 + 0.1, 0, 0.45, fm, 4 | 8 | 16);
    }
    if (p.classic) {
      // carved spandrel panels under the lower floors' windows, so the stone between the shops and
      // the first windows is not a blank plane
      const sp = withAO(p.stone || p.wall, 0.88);
      for (const fl of floors) {
        if (fl.fi < 1 || fl.fi > 2 || !fl.row) continue;
        const ww = fl.row.ww || p.ww, ya = fl.y0 + 0.18, yb = fl.y0 + fl.row.sill - 0.16;
        if (yb - ya < 0.3) continue;
        for (let i = 0; i < bay.n; i++) {
          const xc = bay.x0 + (i + 0.5) * bay.cell;
          f.box(F, xc - ww / 2 + 0.04, xc + ww / 2 - 0.04, ya, yb, 0, 0.035, sp, FINE ? 1 | 2 | 4 | 8 | 16 : 4 | 16);
        }
      }
      // quoins
      for (let y = groundH; y < H - 1.4; y += 0.7) {
        const wq = (Math.round(y / 0.7) % 2) ? 0.55 : 0.85;
        if (p.endL) f.box(F, 0, wq, y + 0.04, y + 0.66, 0, 0.06, p.stone, 1 | 4 | 8 | 16);
        if (p.endR) f.box(F, W - wq, W, y + 0.04, y + 0.66, 0, 0.06, p.stone, 2 | 4 | 8 | 16);
      }
    }
  }
  // cast-concrete floor bands (campus brick): proud of the brick, wrapping the ends
  if (p.bands) {
    const ends = (p.endL ? 2 : 0) | (p.endR ? 1 : 0);
    for (const fl of floors) if (fl.fi > 0) f.box(F, -0.02, W + 0.02, fl.y0 - 0.12, fl.y0 + 0.36, 0, 0.1, p.bands, lod0 ? 4 | 8 | 16 | ends : 16);
    f.box(F, -0.02, W + 0.02, H - 0.45, H, 0, 0.1, p.bands, lod0 ? 4 | 8 | 16 | ends : 16);
  }
  // cornice
  p._crn = null;
  if (p.cornice !== 'none') {
    // a tall stone block carries a cornice in scale with its height (a 13-storey front under the
    // 1.3 m molding of a 5-storey one read as a flat top from down the street)
    const ck = p.cornice === 'stone' && H > 30 ? Math.min(1.45, H / 30) : 1;
    const prof = PROFILES[p.cornice === 'stone' ? 'stone' : p.cornice === 'bracket' ? 'bracket' : 'corbel'].map(([z, y]) => [z * ck, y * ck]);
    const ph = prof[prof.length - 1][1];
    const cy = H - ph;
    const cm = p.cornice === 'bracket' ? p.trim : p.cornice === 'corbel' ? p.wall : p.stone;
    if (E.px) E.px.box(F, 0, W, H - ph * 0.45, H - 0.03, -0.1, prof.reduce((m, [z]) => Math.max(m, z), 0) * 0.9);
    if (lod0) {
      // on a corner the cornice turns and returns along the exposed side (massWalls draws the return)
      p._crn = { prof: prof.map(([z, y]) => [z, y + cy]), m: cm };
      f.profile(F, 0, W, p._crn.prof, cm, (p.neighborL >= H - 0.2 ? 0 : 1) | (p.neighborR >= H - 0.2 ? 0 : 2), p.endL ? 1 : 0, p.endR ? 1 : 0);
      if (p.cornice === 'bracket') {
        const nB = Math.max(2, Math.round(W / 1.1));
        for (let k = 0; k <= nB; k++) {
          const x = 0.15 + ((W - 0.3) * k) / nB;
          // scroll console: slender drop, swelling upper block, and a pendant at the foot
          f.box(F, x - 0.07, x + 0.07, cy - 0.25, cy + 0.6, 0.05, 0.2, cm, 1 | 2 | 8 | 16);
          f.box(F, x - 0.09, x + 0.09, cy + 0.32, cy + 0.66, 0.2, 0.56, cm, 1 | 2 | 8 | 16);
          f.box(F, x - 0.05, x + 0.05, cy - 0.38, cy - 0.25, 0.08, 0.18, cm, 1 | 2 | 8 | 16);
          // recessed frieze panel between consoles
          if (FINE && k < nB) {
            const x2 = 0.15 + ((W - 0.3) * (k + 1)) / nB;
            f.box(F, x + 0.16, x2 - 0.16, cy + 0.1, cy + 0.4, 0.05, 0.085, withAO(cm, 0.85), 1 | 2 | 4 | 8 | 16);
          }
        }
        if (FINE) for (let x = 0.12; x < W - 0.1; x += 0.2) f.box(F, x, x + 0.1, cy + 0.6, cy + 0.66, 0.14, 0.22, cm, 1 | 2 | 8 | 16);
      } else if (p.cornice === 'corbel') {
        // stepped brick corbel brackets every ~0.6 m with a sawtooth course beneath
        const nB = Math.max(3, Math.round(W / 0.62));
        for (let k = 0; k <= nB; k++) {
          const x = 0.12 + ((W - 0.24) * k) / nB;
          if (FINE) for (let j = 0; j < 3; j++) f.box(F, x - 0.11, x + 0.11, cy - 0.45 + j * 0.15, cy - 0.3 + j * 0.15, 0, 0.06 + j * 0.06, cm, 1 | 2 | 8 | 16);
          else f.box(F, x - 0.11, x + 0.11, cy - 0.45, cy, 0, 0.12, cm, 1 | 2 | 8 | 16);
        }
        if (FINE) for (let x = 0.1; x < W - 0.1; x += 0.24) f.box(F, x, x + 0.12, cy - 0.72, cy - 0.5, 0, 0.06, cm, 1 | 2 | 8 | 16);
      } else if (p.cornice === 'stone') {
        for (let x = 0.3; x < W - 0.2; x += 0.65 * ck) f.box(F, x - 0.1 * ck, x + 0.1 * ck, cy + 0.62 * ck, cy + 0.82 * ck, 0.2 * ck, 0.85 * ck, cm, 1 | 2 | 8 | 16);
        for (let x = 0.15; x < W - 0.1; x += 0.2 * ck) f.box(F, x, x + 0.1 * ck, cy + 0.5 * ck, cy + 0.6 * ck, 0.08 * ck, 0.18 * ck, cm, 1 | 2 | 8 | 16);
      }
    } else {
      f.box(F, 0, W, cy, H, 0, prof.reduce((m, [z]) => Math.max(m, z), 0), cm, 4 | 8 | 16 | 1 | 2);
    }
  }
  // fire escape
  if (p.fireEscape && E.px) {
    const xa = bay.x0 + p.fireEscape.b0 * bay.cell + 0.15, xb = bay.x0 + (p.fireEscape.b1 + 1) * bay.cell - 0.15;
    for (const fl of floors) if (fl.fi > 0) E.px.box(F, xa, xb, fl.y0 - 0.06, fl.y0 + 0.02, 0.05, (p.fireEscape.dep ?? 0.95) - 0.05);
  }
  if (p.fireEscape && lod0) fireEscape(E, p, F, floors);
  else if (p.fireEscape) {
    const xa = bay.x0 + p.fireEscape.b0 * bay.cell + 0.15, xb = bay.x0 + (p.fireEscape.b1 + 1) * bay.cell - 0.15;
    for (const fl of floors) {
      if (fl.fi <= 0) continue;
      const dp = (p.fireEscape.dep ?? 0.95) - 0.05;
      f.box(F, xa, xb, fl.y0 - 0.06, fl.y0, 0.05, dp, E.iron, 1 | 2 | 4 | 8 | 16);
      f.box(F, xa, xb, fl.y0 + 0.1, fl.y0 + 0.95, dp - 0.02, dp, mat(L.GRILLE, T(0.28, 0.28, 0.29), { grime: 0.3 }), 16);
    }
  }
  if (p.portico && lod0) portico(E, p, F, floors);
  massWalls(E, p, F, W, D, H);
  roofs(E, p, F, W, D, H, bay);
}

function entranceDoor(E, p, F, xa, xb, y0, yt) {
  const f = E.f;
  const rd = 0.3;
  const dh = 2.5;
  const wr = withAO(p.wall, 0.7);
  f.quadL(F, [[xa, y0, 0], [xa, y0, -rd], [xa, y0 + dh, -rd], [xa, y0 + dh, 0]], [1, 0, 0], wr, [0, 0, rd, 0, rd, dh, 0, dh]);
  f.quadL(F, [[xb, y0, -rd], [xb, y0, 0], [xb, y0 + dh, 0], [xb, y0 + dh, -rd]], [-1, 0, 0], wr, [0, 0, rd, 0, rd, dh, 0, dh]);
  f.quadL(F, [[xa, y0 + dh, -rd], [xb, y0 + dh, -rd], [xb, y0 + dh, 0], [xa, y0 + dh, 0]], [0, -1, 0], wr, [0, 0, 1, 0, 1, rd, 0, rd]);
  f.quadL(F, [[xa, y0, -rd], [xb, y0, -rd], [xb, y0 + 2.05, -rd], [xa, y0 + 2.05, -rd]], [0, 0, 1], mat(L.DOOR, rng0(p).pick(DOOR_COLORS), { grime: 0.3 }), [0, 0, 1, 0, 1, 1, 0, 1]);
  const { W, W2 } = winData(p, KIND.hall, 0, p.frame, 11, rd, { litP: 0.95 });
  W[0] = 0;
  E.w.rect(F, xa, xb, y0 + 2.1, y0 + dh, -rd + 0.01, xa, y0 + 2.1, [xb - xa, dh - 2.1, xb - xa, dh - 2.1], W, W2);
  if (E.lod0) f.box(F, xa - 0.12, xb + 0.12, y0 + dh, y0 + dh + 0.22, 0, 0.08, p.stone, 1 | 2 | 4 | 8 | 16);
}
function rng0(p) {
  return new RNG(p.seed * 13 + 1);
}

/** Non-retail ground floor: granite base with tall (arched) openings and a central entrance. */
function groundBase(E, p, F, xa, xb, y0, yt, spec) {
  const f = E.f;
  const bay = p.bay;
  const base = p.base;
  const h = yt - y0;
  const arch = p.classic;
  const wins = [];
  const mid = Math.floor(bay.n / 2);
  for (let i = 0; i < bay.n; i++) wins.push(i);
  const ww = Math.min(bay.cell * 0.62, 2.4);
  const sill = 0.7;
  const top = h - 0.5;
  const row = { sill, h: top - sill, pattern: arch ? 5 : 6, arch: arch ? 1 : 0, lintel: 'none', kind: p.groundKind ?? KIND.hall, ww };
  const gspec = { ...spec, wall: base, stone: base, floors: [{ y0, y1: yt, row, fi: 0 }], custom: [], reveal: 0.3, skip: null, ww };
  // central entrance
  const xc = bay.x0 + (mid + 0.5) * bay.cell;
  const dw = Math.min(bay.cell * 0.75, 2.6);
  gspec.custom.push({
    fi: 0,
    xa: xc - dw / 2,
    xb: xc + dw / 2,
    top: yt - 0.5,
    fn: (E2, F2, a, b, ya, yb) => {
      const rd = 0.5;
      const wr = withAO(base, 0.65);
      f.quadL(F2, [[a, ya, 0], [a, ya, -rd], [a, yb, -rd], [a, yb, 0]], [1, 0, 0], wr, [0, 0, rd, 0, rd, 1, 0, 1]);
      f.quadL(F2, [[b, ya, -rd], [b, ya, 0], [b, yb, 0], [b, yb, -rd]], [-1, 0, 0], wr, [0, 0, rd, 0, rd, 1, 0, 1]);
      f.quadL(F2, [[a, yb, -rd], [b, yb, -rd], [b, yb, 0], [a, yb, 0]], [0, -1, 0], wr, [0, 0, 1, 0, 1, rd, 0, rd]);
      const { W, W2 } = winData(p, KIND.hall, 5, p.frame, 12, rd, { litP: 1 });
      W[0] = 0;
      E2.w.rect(F2, a, b, ya, yb, -rd, a, ya, [b - a, yb - ya, b - a, yb - ya], W, W2);
      if (E2.lod0) f.box(F2, a - 0.3, b + 0.3, yb, yb + 0.35, 0, 0.18, p.stone, 1 | 2 | 4 | 8 | 16);
    },
  });
  gspec.skip = (fi, i) => (i === mid ? 'solid' : null);
  if (E.lod0) {
    facadeGrid(E, p, F, { ...gspec, W: p.W, x0: bay.x0, cell: bay.cell, n: bay.n });
    // granite plinth
    f.box(F, xa, xb, y0, y0 + 0.5, 0, 0.08, base, 4 | 16 | 1 | 2);
  } else {
    f.rect(F, xa, xb, y0, yt, 0.08, base, p.uo);
    facadeFlat(E, p, F, { ...gspec, W: p.W, H: 0, x0: bay.x0, cell: bay.cell, n: bay.n, skip: (fi, i) => i === mid });
  }
}

const FE_PAINT = [T(0.13, 0.13, 0.13), T(0.08, 0.15, 0.1), T(0.28, 0.12, 0.08), T(0.36, 0.36, 0.37)];
function fireEscape(E, p, F, floors) {
  const f = E.f;
  const fe = p.fireEscape;
  const pi = fe.paint ?? 0;
  const iron = pi < 0.55 ? E.iron : mat(L.IRON, FE_PAINT[1 + Math.floor((pi - 0.55) / 0.15)], { grime: 0.45 });
  const grate = mat(L.GRILLE, pi < 0.55 ? T(0.28, 0.28, 0.29) : T(iron.r * 2, iron.g * 2, iron.b * 2), { grime: 0.3 });
  const bay = p.bay;
  const xa = bay.x0 + fe.b0 * bay.cell + 0.1, xb = bay.x0 + (fe.b1 + 1) * bay.cell - 0.1;
  const dep = fe.dep ?? 0.95;
  // mirrored stair hand on some buildings
  const mx = (x) => (fe.flip ? xa + xb - x : x);
  const pot = mat(L.PAINT, T(0.62, 0.3, 0.18), { grime: 0.4 });
  const leaf = mat(L.FOLIAGE, T(0.42, 0.62, 0.3), { grime: 0.1 });
  const ups = floors.filter((fl) => fl.fi > 0);
  for (let k = 0; k < ups.length; k++) {
    const y = ups[k].y0 + 0.05;
    // platform grate with an edge angle
    f.box(F, xa, xb, y - 0.07, y, 0.02, dep, grate, 63);
    f.box(F, xa - 0.02, xb + 0.02, y - 0.12, y + 0.02, dep - 0.03, dep + 0.01, iron, 63);
    // front + side rails (near cells: bars; mid-distance cells: a see-through mesh panel)
    if (FINE) {
      railing(f, F, xa, xb, y, dep - 0.02, 0.95, iron, 0.22);
      railingZ(f, F, xa + 0.02, 0.05, dep, y, 0.95, iron, 0.25);
      railingZ(f, F, xb - 0.02, 0.05, dep, y, 0.95, iron, 0.25);
    } else {
      f.box(F, xa, xb, y + 0.9, y + 0.95, dep - 0.04, dep, iron, 63);
      f.box(F, xa, xb, y + 0.1, y + 0.9, dep - 0.025, dep - 0.015, grate, 16 | 32);
      for (const x of [xa + 0.02, xb - 0.02]) f.box(F, x - 0.02, x + 0.02, y, y + 0.95, 0.05, dep, grate, 1 | 2 | 4);
    }
    // what tenants keep out there: a few pots of herbs and geraniums, a crate
    if (FINE) {
      const hc = hash2(p.index * 13 + k, 5, 77);
      if (hc < 0.35) {
        const px = xa + 0.3 + (xb - xa - 0.9) * hash2(p.index * 13 + k, 6, 77);
        for (let j = 0; j < 1 + Math.floor(hc * 6); j++) {
          const x = px + j * 0.32;
          if (x > xb - 0.3) break;
          f.box(F, x, x + 0.22, y, y + 0.2, dep - 0.34, dep - 0.12, pot, 1 | 2 | 4 | 16);
          f.box(F, x - 0.03, x + 0.25, y + 0.18, y + 0.42 + 0.1 * hash2(k, j, 78), dep - 0.37, dep - 0.09, leaf, 1 | 2 | 4 | 16);
        }
      }
    }
    // drop ladder under the lowest platform
    if (k === 0) {
      const lx = fe.flip ? xb - 0.67 : xa + 0.25;
      for (const x of [lx, lx + 0.42]) f.box(F, x - 0.02, x + 0.02, y - 2.3, y - 0.07, dep - 0.12, dep - 0.08, iron, 63);
      for (let ry = y - 2.2; ry < y - 0.2; ry += 0.3) f.box(F, lx, lx + 0.42, ry - 0.015, ry + 0.015, dep - 0.115, dep - 0.085, iron, 1 | 2 | 4 | 8 | 16 | 32);
    }
    // brackets under the platform
    for (const x of [xa + 0.1, xb - 0.1]) beam(f, F, x, y - 0.05, dep - 0.1, x, y - 0.6, 0.02, 0.04, iron);
    // stair down to the platform below
    if (k > 0) {
      const yb = ups[k - 1].y0 + 0.05;
      const sx0 = xb - 0.75, sx1 = xb - 0.15;
      const z0 = 0.15, z1 = dep - 0.15;
      // stringers diagonal along x
      const zc = Math.min((z0 + z1) / 2, dep - 0.42);
      beam(f, F, mx(sx0 - 0.4), yb, zc - 0.25, mx(xa + 0.35 + 0.4), y, zc - 0.25, 0.05, iron);
      beam(f, F, mx(sx0 - 0.4), yb, zc + 0.25, mx(xa + 0.35 + 0.4), y, zc + 0.25, 0.05, iron);
      const nT = 9;
      for (let t = 1; t < nT; t++) {
        const tt = t / nT;
        const x = sx0 - 0.4 + (xa + 0.75 - (sx0 - 0.4)) * tt;
        const yy = yb + (y - yb) * tt;
        f.box(F, mx(x) - 0.1, mx(x) + 0.1, yy - 0.02, yy + 0.01, zc - 0.25, zc + 0.25, iron, 4 | 8 | 16 | 32);
      }
      void sx1;
    }
  }
  // drop ladder below the first platform
  if (ups.length) {
    const y = ups[0].y0;
    const lx = mx(xa + 0.3);
    for (const z of [dep - 0.3, dep - 0.7]) f.box(F, lx - 0.02, lx + 0.02, y - 1.4, y, z - 0.02, z + 0.02, iron, 1 | 2 | 16 | 32);
    for (let t = 0; t < 5; t++) f.box(F, lx - 0.01, lx + 0.01, y - 1.3 + t * 0.28, y - 1.28 + t * 0.28, dep - 0.7, dep - 0.3, iron, 4 | 8 | 16 | 32);
  }
}

function portico(E, p, F, floors) {
  const f = E.f;
  const W = p.W;
  const h = floors[Math.min(floors.length - 1, 2)].y1;
  const n = Math.max(4, Math.min(8, Math.round(W / 4.5))) | 0;
  const x0 = W * 0.18, x1 = W * 0.82;
  const depth = 3.2;
  for (let i = 0; i < n; i++) {
    const x = x0 + ((x1 - x0) * i) / (n - 1);
    f.box(F, x - 0.55, x + 0.55, 0, 0.5, depth - 1.1, depth, p.stone, 63);
    f.cylinder(F, x, depth - 0.55, 0.42, 0.5, h - 0.6, p.stone, 12, false);
    f.box(F, x - 0.55, x + 0.55, h - 0.6, h - 0.4, depth - 1.1, depth, p.stone, 63);
  }
  // entablature + pediment
  f.box(F, x0 - 0.8, x1 + 0.8, h - 0.4, h + 0.9, 0, depth + 0.1, p.stone, 63);
  const cx = W / 2, ph = (x1 - x0) * 0.16;
  f.triL(F, [[x0 - 0.8, h + 0.9, depth + 0.1], [x1 + 0.8, h + 0.9, depth + 0.1], [cx, h + 0.9 + ph, depth + 0.1]], [0, 0, 1], p.stone, [0, 0, 1, 0, 0.5, 0.3]);
  const sl = Math.hypot(cx - x0 + 0.8, ph);
  f.quadL(F, [[x0 - 0.8, h + 0.9, depth + 0.1], [cx, h + 0.9 + ph, depth + 0.1], [cx, h + 0.9 + ph, 0], [x0 - 0.8, h + 0.9, 0]], [-ph / sl, (cx - x0 + 0.8) / sl, 0], E.copper, [0, 0, sl, 0, sl, depth, 0, depth]);
  f.quadL(F, [[cx, h + 0.9 + ph, depth + 0.1], [x1 + 0.8, h + 0.9, depth + 0.1], [x1 + 0.8, h + 0.9, 0], [cx, h + 0.9 + ph, 0]], [ph / sl, (cx - x0 + 0.8) / sl, 0], E.copper, [0, 0, sl, 0, sl, depth, 0, depth]);
  // steps
  for (let k = 0; k < 4; k++) f.box(F, x0 - 1.2 + k * 0.1, x1 + 1.2 - k * 0.1, 0, 0.15 * (k + 1) * 0 + 0.12 * (k + 1), depth + 0.8 - k * 0.35, depth + 1.2 - k * 0.35, p.stone, 1 | 2 | 4 | 16);
}

// =================================================================================================
// WESTWARD STYLES: EMITTERS
// =================================================================================================

/** Grass and a paved walk across a front yard (local z from 0 to the lot front at p.yard). */
function frontYard(E, p, F, x0, x1, walkX, walkW, walkZ0) {
  const f = E.f;
  const z1 = p.yard - 0.02;
  if (z1 <= 0.2) return;
  const grass = mat(L.FOLIAGE, T(0.95, 1.05, 0.72), { grime: 0 });
  const walk = mat(L.CONCRETE, T(1.0, 0.98, 0.94), { grime: 0.5 });
  const wa = walkX - walkW / 2, wb = walkX + walkW / 2;
  const quad = (a, b, za, zb, m) => {
    if (b - a < 0.05 || zb - za < 0.05) return;
    f.quadL(F, [[a, 0.025, zb], [b, 0.025, zb], [b, 0.025, za], [a, 0.025, za]], [0, 1, 0], m, [a, -zb, b, -zb, b, -za, a, -za]);
  };
  quad(x0, wa, 0, z1, grass);
  quad(wb, x1, 0, z1, grass);
  quad(wa, wb, walkZ0, z1, walk);
}

/** A house front door: panelled leaf with a glazed upper half, set in a shallow cased opening. */
function houseDoor(E, p, F, xa, xb, y0, yt) {
  const f = E.f;
  const rd = 0.12, dh = yt - y0;
  const wr = withAO(p.wall, 0.75);
  f.quadL(F, [[xa, y0, 0], [xa, y0, -rd], [xa, yt, -rd], [xa, yt, 0]], [1, 0, 0], wr, [0, y0, rd, y0, rd, yt, 0, yt]);
  f.quadL(F, [[xb, y0, -rd], [xb, y0, 0], [xb, yt, 0], [xb, yt, -rd]], [-1, 0, 0], wr, [0, y0, rd, y0, rd, yt, 0, yt]);
  f.quadL(F, [[xa, yt, -rd], [xb, yt, -rd], [xb, yt, 0], [xa, yt, 0]], [0, -1, 0], wr, [0, 0, 1, 0, 1, rd, 0, rd]);
  f.quadL(F, [[xa, y0, -rd], [xb, y0, -rd], [xb, yt, -rd], [xa, yt, -rd]], [0, 0, 1], mat(L.DOOR, p.doorColor || DOOR_COLORS[0], { grime: 0.3 }), [0, 0, 1, 0, 1, 1, 0, 1]);
  const gw = xb - xa - 0.36, gh = dh * 0.42 - 0.18;
  if (gw > 0.2 && gh > 0.2) {
    const { W, W2 } = winData(p, KIND.res, 2, p.frame, 40, rd);
    W[0] = 0;
    E.w.rect(F, xa + 0.18, xb - 0.18, yt - 0.18 - gh, yt - 0.18, -rd + 0.012, xa + 0.18, yt - 0.18 - gh, [gw, gh, gw, gh], W, W2);
  }
  if (E.lod0) {
    f.box(F, xa - 0.12, xa, y0, yt, 0, 0.03, p.trim, 1 | 2 | 4 | 16);
    f.box(F, xb, xb + 0.12, y0, yt, 0, 0.03, p.trim, 1 | 2 | 4 | 16);
    f.box(F, xa - 0.16, xb + 0.16, yt, yt + 0.18, 0, 0.05, p.trim, 1 | 2 | 4 | 8 | 16);
  }
}

/** Railing between two local points along x of frame Fr at height y: rails plus balusters (or a filtered panel). */
function porchRail(E, F, x0, x1, y, z, m, gap) {
  const f = E.f;
  const segs = gap ? [[x0, gap[0]], [gap[1], x1]] : [[x0, x1]];
  for (const [a, b] of segs) {
    if (b - a < 0.15) continue;
    f.box(F, a, b, y + 0.86, y + 0.95, z - 0.05, z + 0.05, m, 4 | 8 | 16 | 32);
    f.box(F, a, b, y + 0.07, y + 0.13, z - 0.04, z + 0.04, m, 4 | 16 | 32);
    if (FINE) {
      const n = Math.max(1, Math.round((b - a) / 0.14));
      for (let k = 1; k < n; k++) {
        const x = a + ((b - a) * k) / n;
        f.box(F, x - 0.02, x + 0.02, y + 0.13, y + 0.86, z - 0.02, z + 0.02, m, 1 | 2 | 16 | 32);
      }
    } else {
      // balusters filtered into a striped panel (grille texture turned on its side)
      const g = withAO(m, 0.9);
      const u0 = a / 3.36, u1 = b / 3.36;
      f.quadL(F, [[a, y + 0.13, z], [b, y + 0.13, z], [b, y + 0.86, z], [a, y + 0.86, z]], [0, 0, 1], { ...g, layer: L.GRILLE, r: g.r * 1.3, g: g.g * 1.3, b: g.b * 1.3 }, [0, u0, 0, u1, 1, u1, 1, u0]);
    }
  }
}

function emitTriple(p, E) {
  const f = E.f;
  const F = p.F;
  const lod0 = E.lod0;
  const W = p.W, D = p.Dm, H = p.H;
  const bay = p.bay;
  const floors = p.floors.map((fl, fi) => ({ ...fl, fi }));
  const nF = floors.length - 1;
  const fnd = floors[0].y1, topY = floors[nF].y1;
  const bwI = p.bowSide;
  const hb0 = bay.x0 + bwI * bay.cell, hb1 = hb0 + bay.cell;
  // the stacked porches span the two thirds beside the bay window
  const qx0 = bwI === 0 ? hb1 + 0.03 : 0, qx1 = bwI === 0 ? W : hb0 - 0.03;
  const dep = p.porchDep;
  const dc = bay.x0 + 1.5 * bay.cell, dw = 0.92;
  const spec = {
    W,
    H,
    x0: bay.x0,
    cell: bay.cell,
    n: 3,
    ww: p.ww,
    wall: p.wall,
    stone: p.trim,
    trim: p.trim,
    frame: p.frame,
    kind: KIND.res,
    reveal: 0.12,
    uo: p.uo,
    floors: floors.slice(1),
    skip: (fi, i) => (i === bwI ? 'hide' : i === 1 ? 'solid' : null),
    custom: [],
  };
  for (let fi = 1; fi <= nF; fi++) spec.custom.push({ fi, xa: dc - dw / 2, xb: dc + dw / 2, top: floors[fi].y0 + 2.2, fn: (E2, F2, xa, xb, y0, yt) => houseDoor(E2, p, F2, xa, xb, y0, yt) });
  // foundation, living floors, and the frieze zone up to the roof
  f.rect(F, 0, W, 0, fnd, 0, p.found, p.uo);
  if (lod0) facadeGrid(E, p, F, spec);
  else {
    facadeFlat(E, p, F, { ...spec, H: topY });
    f.rect(F, 0, W, 0, fnd, 0.01, p.found, p.uo);
    for (let fi = 1; fi <= nF; fi++) f.rect(F, dc - dw / 2, dc + dw / 2, floors[fi].y0, floors[fi].y0 + 2.2, 0.01, mat(L.DOOR, p.doorColor, { grime: 0.3 }));
  }
  f.rect(F, 0, W, topY, H, 0, p.wall, p.uo);
  // the bay: three-sided, from the foundation to under the cornice (or the eaves)
  const bayTop = p.gable ? topY : H - 0.92;
  const bowFloors = p.gable ? floors : [...floors, { y0: topY, y1: bayTop, row: null, fi: nF + 1 }];
  const bow = p.bow;
  bow.top = bowFloors.length - 1;
  const bx0 = hb0 - 0.03, bx1 = hb1 + 0.03, proj = bow.proj;
  emitBow(E, p, F, bx0, bx1, { ...spec, floors: null, skip: null }, bowFloors);
  const pts = [[bx0, 0], [bx0 + proj, proj], [bx1 - proj, proj], [bx1, 0]];
  for (let k = 0; k < 3; k++) {
    const [ax, az] = pts[k], [bx, bz] = pts[k + 1];
    const len = Math.hypot(bx - ax, bz - az);
    const Fk = F.sub(ax, 0, az, Math.atan2(bz - az, bx - ax));
    f.box(Fk, -0.02, len + 0.02, 0, fnd, 0, 0.035, p.found, 4 | 16);
    if (lod0) {
      // corner boards up the bay
      f.box(Fk, -0.02, 0.1, fnd, bayTop, 0, 0.03, p.trim, 1 | 2 | 16);
      if (!p.gable) f.profile(Fk, -0.03, len + 0.03, PROFILES.bracket.map(([z, y]) => [z * 0.85, y + H - 0.92]), p.trim, 0);
      else f.box(Fk, -0.03, len + 0.03, bayTop - 0.3, bayTop, 0, 0.08, p.trim, 4 | 8 | 16);
    }
  }
  if (!p.gable) {
    // the bay's flat top under the cornice line
    const lid = (y, m) => {
      for (let k = 0; k < 3; k++) {
        const [ax, az] = pts[k], [bx, bz] = pts[k + 1], cx = (bx0 + bx1) / 2;
        f.triL(F, [[cx, y, 0], [bx, y, bz], [ax, y, az]], [0, 1, 0], m, [cx, 0, bx, -bz, ax, -az]);
      }
    };
    lid(H, E.tar);
  }
  // corner boards and frieze
  if (lod0) {
    f.box(F, -0.02, 0.15, fnd, H - (p.gable ? 0 : 0.9), 0, 0.035, p.trim, 1 | 2 | 16);
    f.box(F, W - 0.15, W + 0.02, fnd, H - (p.gable ? 0 : 0.9), 0, 0.035, p.trim, 1 | 2 | 16);
    for (const Fs of [F.left(W, D), F.right(W, D)]) {
      f.box(Fs, -0.02, 0.15, fnd, H, 0, 0.035, p.trim, 1 | 2 | 16);
      f.box(Fs, D - 0.15, D + 0.02, fnd, H, 0, 0.035, p.trim, 1 | 2 | 16);
      f.box(Fs, 0, D, 0, fnd, 0, 0.03, p.found, 4 | 16);
    }
  }
  // ---- stacked porches ----
  const trim = p.trim;
  const posts = [qx0 + 0.1, qx1 - 0.1];
  if (qx1 - qx0 > 4.4) posts.splice(1, 0, (qx0 + qx1) / 2);
  const stepW = 1.25;
  for (let fi = 1; fi <= nF; fi++) {
    const y = floors[fi].y0;
    const yEnd = fi < nF ? floors[fi + 1].y0 - 0.24 : topY;
    // deck: fascia and painted ceiling below, floor boards on top
    f.box(F, qx0, qx1, y - 0.24, y - 0.02, 0, dep, trim, 1 | 2 | 8 | 16);
    f.box(F, qx0, qx1, y - 0.02, y, 0, dep, p.deck, 4 | 16);
    for (const x of posts) {
      f.box(F, x - 0.08, x + 0.08, y, yEnd, dep - 0.2, dep - 0.04, trim, 1 | 2 | 16 | 32);
      if (lod0 && FINE) {
        f.box(F, x - 0.11, x + 0.11, y, y + 0.22, dep - 0.23, dep - 0.01, trim, 1 | 2 | 4 | 16 | 32);
        f.box(F, x - 0.11, x + 0.11, yEnd - 0.14, yEnd, dep - 0.23, dep - 0.01, trim, 1 | 2 | 8 | 16 | 32);
      }
    }
    if (lod0) {
      porchRail(E, F, qx0 + 0.18, qx1 - 0.18, y, dep - 0.12, trim, fi === 1 ? [dc - stepW / 2, dc + stepW / 2] : null);
      // side railings
      const sx = bwI === 0 ? qx1 - 0.1 : qx0 + 0.1;
      const Fs = F.sub(sx, 0, 0, Math.PI / 2);
      porchRail(E, Fs, 0.1, dep - 0.22, y, 0, trim, null);
    }
  }
  // porch roof: frieze, roof slab and a small cornice
  f.box(F, qx0 - 0.04, qx1 + 0.04, topY, topY + 0.42, 0, dep + 0.06, trim, 1 | 2 | 8 | 16 | 4);
  if (lod0) f.profile(F.sub(0, 0, dep + 0.06, 0), qx0 - 0.04, qx1 + 0.04, PROFILES.simple.map(([z, y]) => [z * 0.8, y + topY + 0.24]), trim, 3);
  // lattice skirt under the first deck, and the front steps
  f.box(F, qx0, qx1, 0, fnd - 0.24, dep - 0.14, dep - 0.1, mat(L.GRILLE, T(1.25, 1.25, 1.22), { grime: 0.3 }), 16);
  {
    const nR = Math.max(3, Math.round(fnd / 0.19)), rH = fnd / nR;
    for (let k = 1; k < nR; k++) f.box(F, dc - stepW / 2, dc + stepW / 2, 0, fnd - k * rH, dep - 0.05, dep + k * 0.27, p.deck, 1 | 2 | 4 | 16);
  }
  if (E.px) {
    E.px.box(F, qx0, qx1, topY, topY + 0.42, 0, dep);
    for (let fi = 1; fi <= nF; fi++) E.px.box(F, qx0, qx1, floors[fi].y0 - 0.24, floors[fi].y0, 0, dep);
    E.px.hull(F, pts.map(([x, z]) => [x, 0, z * 0.9]), pts.map(([x, z]) => [x, bayTop - 0.05, z * 0.9]));
  }
  // ---- roof ----
  if (!p.gable) {
    // deep bracketed cornice across the front (wrapping the bay), flat tar roof behind a low parapet
    const prof = PROFILES.bracket.map(([z, y]) => [z * 0.85, y + H - 0.92]);
    if (lod0) {
      if (bx0 > 0.05) f.profile(F, -0.06, bx0, prof, trim, 1);
      if (bx1 < W - 0.05) f.profile(F, bx1, W + 0.06, prof, trim, 2);
      const nB = Math.max(3, Math.round(W / 0.9));
      for (let k = 0; k <= nB; k++) {
        const x = 0.1 + ((W - 0.2) * k) / nB;
        if (x > bx0 - 0.1 && x < bx1 + 0.1) continue;
        f.box(F, x - 0.06, x + 0.06, H - 1.15, H - 0.3, 0.03, 0.42, trim, 1 | 2 | 8 | 16);
      }
      for (const Fs of [F.left(W, D), F.right(W, D)]) f.profile(Fs, 0, D, prof, trim, 0);
    } else f.box(F, 0, W, H - 0.92, H, 0, 0.5, trim, 1 | 2 | 4 | 8 | 16);
    roofs(E, p, F, W, D, H, bay);
  } else {
    // front-facing gable: shingled slopes on the eaves, clapboard pediment with an attic window
    const R = p.gableRise, half = W / 2, ov = 0.32;
    const ye = H - (ov * R) / half, zf = ov, zb = -D - ov;
    const sl = Math.hypot(half + ov, R + (ov * R) / half);
    const nl = [-R / Math.hypot(R, half), half / Math.hypot(R, half), 0], nr = [-nl[0], nl[1], 0];
    f.quadL(F, [[-ov, ye, zb], [-ov, ye, zf], [half, H + R, zf], [half, H + R, zb]], nl, p.roofM, [zb, 0, zf, 0, zf, sl, zb, sl]);
    f.quadL(F, [[W + ov, ye, zf], [W + ov, ye, zb], [half, H + R, zb], [half, H + R, zf]], nr, p.roofM, [zf, 0, zb, 0, zb, sl, zf, sl]);
    f.triL(F, [[0, H, 0], [W, H, 0], [half, H + R, 0]], [0, 0, 1], p.wall, [0, H, W, H, half, H + R]);
    const Fb = F.back(W, D);
    f.triL(Fb, [[0, H, 0], [W, H, 0], [half, H + R, 0]], [0, 0, 1], p.wall, [0, H, W, H, half, H + R]);
    // eave soffits and fascia, rake boards, frieze across the front
    for (const [a, b] of [[-ov, 0], [W, W + ov]]) f.box(F, a, b, ye - 0.16, ye + 0.02, zb, zf, trim, 1 | 2 | 8 | 16 | 32);
    if (lod0) {
      for (const z of [zf - 0.08, zb + 0.08]) {
        beam(f, F, -ov, ye + 0.02, z, half, H + R + 0.04, z, 0.16, trim);
        beam(f, F, half, H + R + 0.04, z, W + ov, ye + 0.02, z, 0.16, trim);
      }
      f.box(F, -0.04, W + 0.04, H - 0.32, H, 0, 0.06, trim, 1 | 2 | 4 | 8 | 16);
      f.box(F, half - 0.12, half + 0.12, H + R - 0.06, H + R + 0.08, zb, zf, mat(L.SLATE, T(0.4, 0.38, 0.37), { grime: 0.2 }), 1 | 2 | 4 | 16 | 32);
    }
    // attic windows in the pediment
    const aw = 0.62, ah = Math.min(1.15, R * 0.48);
    const nA = W > 7.6 ? 2 : 1;
    for (let k = 0; k < nA; k++) {
      const xc = nA === 1 ? half : half + (k ? 0.5 : -0.5) * (aw + 0.25);
      const ay = H + 0.35;
      const { W: Wd, W2 } = winData(p, KIND.res, 1, p.frame, 50 + k, 0.08);
      Wd[0] = 0;
      E.w.rect(F, xc - aw / 2, xc + aw / 2, ay, ay + ah, -0.04, xc - aw / 2, ay, [aw, ah, aw, ah], Wd, W2);
      if (lod0) {
        f.box(F, xc - aw / 2 - 0.1, xc + aw / 2 + 0.1, ay - 0.1, ay, 0, 0.06, trim, 1 | 2 | 4 | 8 | 16);
        f.box(F, xc - aw / 2 - 0.1, xc + aw / 2 + 0.1, ay + ah, ay + ah + 0.12, 0, 0.05, trim, 1 | 2 | 4 | 8 | 16);
        f.box(F, xc - aw / 2 - 0.1, xc - aw / 2, ay, ay + ah, 0, 0.04, trim, 1 | 2 | 16);
        f.box(F, xc + aw / 2, xc + aw / 2 + 0.1, ay, ay + ah, 0, 0.04, trim, 1 | 2 | 16);
      }
    }
    roofItems(E, p, F, W, D, H);
  }
  massWalls(E, p, F, W, D, H);
  if (lod0) {
    // front yard (lawn, walk to the steps), a driveway down the wider side yard, and a low fence
    const lx0 = -p.xOff, lx1 = p.lotW - p.xOff;
    frontYard(E, p, F, lx0, lx1, dc, 1.1, dep + p.stepRun);
    const wideR = lx1 - W > -lx0;
    const dwA = wideR ? W + 0.25 : lx0 + 0.1, dwB = wideR ? lx1 - 0.1 : -0.25;
    if (dwB - dwA > 1.8) {
      const dm = mat(L.TAR, T(0.95, 0.95, 0.95), { grime: 0.3 });
      f.quadL(F, [[dwA, 0.04, p.yard], [dwB, 0.04, p.yard], [dwB, 0.04, -D * 0.7], [dwA, 0.04, -D * 0.7]], [0, 1, 0], dm, [dwA, -p.yard, dwB, -p.yard, dwB, D * 0.7, dwA, D * 0.7]);
    }
    if (FINE) {
      const fz = p.yard - 0.12, galv = mat(L.IRON, T(1.1, 1.1, 1.12), { grime: 0.3 });
      for (const [a, b] of [[lx0 + 0.1, dc - 0.7], [dc + 0.7, wideR ? W + 0.1 : lx1 - 0.1]]) {
        if (b - a < 0.6) continue;
        f.box(F, a, b, 0.86, 0.9, fz - 0.02, fz + 0.02, galv, 4 | 16 | 32);
        for (let x = a; x <= b + 0.01; x += Math.max(0.6, (b - a) / Math.max(1, Math.round((b - a) / 2.4)))) f.box(F, x - 0.025, x + 0.025, 0, 0.95, fz - 0.025, fz + 0.025, galv, 1 | 2 | 4 | 16 | 32);
        f.quadL(F, [[a, 0.05, fz], [b, 0.05, fz], [b, 0.86, fz], [a, 0.86, fz]], [0, 0, 1], mat(L.GRILLE, T(0.9, 0.9, 0.92), { grime: 0.3 }), [0, a * 1.2, 0, b * 1.2, 0.7, b * 1.2, 0.7, a * 1.2]);
      }
    }
  }
}

/** Georgian entrance: panelled door under a fanlight, framed by pilasters and a pediment, on granite steps. */
function georgianDoor(E, p, F, xa, xb, wt, doorTop, yt) {
  const f = E.f;
  const rd = 0.3;
  const wr = withAO(p.wall, 0.72);
  f.rect(F, xa, xb, 0, wt, 0, p.base);
  f.quadL(F, [[xa, wt, 0], [xa, wt, -rd], [xa, yt, -rd], [xa, yt, 0]], [1, 0, 0], wr, [0, wt, rd, wt, rd, yt, 0, yt]);
  f.quadL(F, [[xb, wt, -rd], [xb, wt, 0], [xb, yt, 0], [xb, yt, -rd]], [-1, 0, 0], wr, [0, wt, rd, wt, rd, yt, 0, yt]);
  f.quadL(F, [[xa, yt, -rd], [xb, yt, -rd], [xb, yt, 0], [xa, yt, 0]], [0, -1, 0], wr, [0, 0, 1, 0, 1, rd, 0, rd]);
  f.quadL(F, [[xa, wt, -rd], [xb, wt, -rd], [xb, doorTop, -rd], [xa, doorTop, -rd]], [0, 0, 1], mat(L.DOOR, p.doorColor, { grime: 0.25 }), [0, 0, 1, 0, 1, 1, 0, 1]);
  // fanlight
  const fw = xb - xa;
  const { W, W2 } = winData(p, KIND.hall, 2, FRAME.white, 12, rd, { arch: 1, litP: 0.95 });
  W[0] = 0;
  E.w.rect(F, xa, xb, doorTop, yt, -rd + 0.01, xa, doorTop, [fw, yt - doorTop, fw, yt - doorTop], W, W2);
  f.rect(F, xa, xb, doorTop, yt, -rd - 0.01, p.trim);
  if (!E.lod0) return;
  // pilasters, entablature and a triangular pediment in white
  const t = p.trim;
  for (const [a, b] of [[xa - 0.34, xa - 0.06], [xb + 0.06, xb + 0.34]]) {
    f.box(F, a, b, wt, yt, 0, 0.1, t, 1 | 2 | 16);
    f.box(F, a - 0.03, b + 0.03, wt, wt + 0.3, 0, 0.13, t, 1 | 2 | 4 | 16);
    f.box(F, a - 0.03, b + 0.03, yt - 0.18, yt, 0, 0.14, t, 1 | 2 | 8 | 16);
  }
  const ea = xa - 0.45, eb = xb + 0.45;
  f.box(F, ea, eb, yt, yt + 0.42, 0, 0.2, t, 1 | 2 | 4 | 8 | 16);
  const cx = (ea + eb) / 2, pr = (eb - ea) * 0.2;
  f.triL(F, [[ea, yt + 0.42, 0.18], [eb, yt + 0.42, 0.18], [cx, yt + 0.42 + pr, 0.18]], [0, 0, 1], t, [ea, 0, eb, 0, cx, pr]);
  beam(f, F, ea - 0.05, yt + 0.45, 0.17, cx, yt + 0.46 + pr, 0.17, 0.12, t);
  beam(f, F, cx, yt + 0.46 + pr, 0.17, eb + 0.05, yt + 0.45, 0.17, 0.12, t);
  // granite steps up to the raised floor
  const nR = Math.max(2, Math.round(wt / 0.17)), rH = wt / nR;
  for (let k = 0; k < nR; k++) f.box(F, xa - 0.5 - k * 0.04, xb + 0.5 + k * 0.04, 0, wt - k * rH, 0, 0.3 + k * 0.3, p.base, 1 | 2 | 4 | 16);
}

function emitGeorgian(p, E) {
  const f = E.f;
  const F = p.F;
  const lod0 = E.lod0;
  const W = p.W, D = p.Dm, H = p.H;
  const bay = p.bay;
  const kind = p.officeRows ? KIND.office : KIND.res;
  const floors = p.floors.map((fl, fi) => ({ ...fl, fi, row: { ...fl.row, kind } }));
  const mid = Math.floor(bay.n / 2);
  const cx = bay.x0 + (mid + 0.5) * bay.cell;
  const wt = p.waterTable;
  const dw = Math.min(1.5, bay.cell * 0.55);
  const doorTop = wt + 2.45, fanTop = doorTop + dw / 2;
  const xa = cx - dw / 2, xb = cx + dw / 2;
  const spec = {
    W,
    H,
    x0: bay.x0,
    cell: bay.cell,
    n: bay.n,
    ww: p.ww,
    wall: p.wall,
    stone: p.stone,
    trim: p.trim,
    frame: p.frame,
    kind,
    reveal: 0.3,
    uo: p.uo,
    floors,
    skip: (fi, i) => (fi === 0 && i === mid ? 'solid' : null),
    custom: [{ fi: 0, xa, xb, top: fanTop, fn: (E2, F2, a, b) => georgianDoor(E2, p, F2, a, b, wt, doorTop, fanTop) }],
  };
  if (lod0) facadeGrid(E, p, F, spec);
  else {
    facadeFlat(E, p, F, spec);
    f.rect(F, xa, xb, wt, doorTop, 0.01, mat(L.DOOR, p.doorColor, { grime: 0.25 }));
  }
  const g1 = floors[1] ? floors[1].y0 : floors[0].y1;
  // granite water table under the raised ground floor (and the base course over it)
  for (const [a, b] of [[-0.04, xa - 0.55], [xb + 0.55, W + 0.04]]) {
    f.box(F, a, b, 0, wt, 0, 0.08, p.base, 1 | 2 | 4 | 16);
    if (lod0) f.box(F, a, b, wt, wt + 0.14, 0, 0.11, p.stone, 1 | 2 | 4 | 8 | 16);
  }
  if (lod0) {
    f.profile(F, -0.04, W + 0.04, PROFILES.course.map(([z, y]) => [z, y + g1 - 0.12]), p.stone, 3);
    if (p.quoins) {
      const qm = p.stone;
      for (let y = wt + 0.2; y < H - 1.1; y += 0.62) {
        const wq = Math.round((y - wt) / 0.62) % 2 ? 0.5 : 0.8;
        f.box(F, 0, wq, y + 0.03, y + 0.59, 0, 0.05, qm, 1 | 4 | 8 | 16);
        f.box(F, W - wq, W, y + 0.03, y + 0.59, 0, 0.05, qm, 2 | 4 | 8 | 16);
      }
    }
  }
  // white modillion cornice along both eaves
  const cy = H - 0.92;
  const prof = PROFILES.bracket.map(([z, y]) => [z, y + cy]);
  const Fb = F.back(W, D);
  // the eave cornice turns the corners and runs along both gable ends (a closed pediment), so it
  // never stops dead at a corner
  p._crn = lod0 ? { prof, m: p.trim, both: true } : null;
  for (const Fc of [F, Fb]) {
    if (!lod0 && Fc !== F) continue;
    if (lod0) {
      f.profile(Fc, 0, W, prof, p.trim, 0, p.endL ? 1 : 0, p.endR ? 1 : 0);
      if (FINE && Fc === F) {
        for (let x = 0.2; x < W - 0.1; x += 0.5) f.box(F, x - 0.06, x + 0.06, cy + 0.46, cy + 0.58, 0.12, 0.5, p.trim, 1 | 2 | 8 | 16);
        for (let x = 0.1; x < W - 0.05; x += 0.17) f.box(F, x, x + 0.09, cy + 0.3, cy + 0.42, 0.05, 0.12, p.trim, 1 | 2 | 8 | 16);
      }
    } else f.box(Fc, -0.1, W + 0.1, cy, H, 0, 0.6, p.trim, 1 | 2 | 4 | 8 | 16);
  }
  if (p.portico && lod0) portico(E, p, F, floors);
  massWalls(E, p, F, W, D, H);
  // slate gable roof with dormers over every other bay
  const nd = Math.floor(bay.n / 2);
  const dBay = { x0: bay.x0 + 0.5 * bay.cell, cell: bay.cell * 2, n: nd };
  roofs(E, p, F, W, D, H, dBay);
  const rise = D * 0.25, ridge = H + rise;
  // center pediment: a cross gable over the middle bays, with an oval window
  if (p.pediment) {
    const span = Math.min(W * 0.45, bay.cell * (bay.n >= 7 ? 5 : 3));
    const pa = cx - span / 2, pb = cx + span / 2, pr = span * 0.2;
    const zs = 0.15 - (pr * (0.15 + D / 2)) / rise;
    const t = p.trim;
    f.triL(F, [[pa, H, 0.08], [pb, H, 0.08], [cx, H + pr, 0.08]], [0, 0, 1], t, [pa, 0, pb, 0, cx, pr]);
    const ln = Math.hypot(pr, cx - pa);
    f.triL(F, [[pa, H, 0.1], [cx, H + pr, 0.1], [cx, H + pr, zs]], [-pr / ln, (cx - pa) / ln, 0], E.slate, [0, 0, ln, 0, ln, -zs]);
    f.triL(F, [[cx, H + pr, 0.1], [pb, H, 0.1], [cx, H + pr, zs]], [pr / ln, (cx - pa) / ln, 0], E.slate, [0, 0, ln, 0, 0, -zs]);
    if (lod0) {
      beam(f, F, pa - 0.15, H + 0.02, 0.3, cx, H + pr + 0.1, 0.3, 0.26, t);
      beam(f, F, cx, H + pr + 0.1, 0.3, pb + 0.15, H + 0.02, 0.3, 0.26, t);
      const ow = Math.min(1.1, span * 0.12), oy = H + pr * 0.42;
      const { W: Wo, W2 } = winData(p, KIND.res, 0, FRAME.white, 60, 0.1, { arch: 1 });
      Wo[0] = 0;
      E.w.rect(F, cx - ow / 2, cx + ow / 2, oy - ow * 0.3, oy + ow * 0.5, 0.095, cx - ow / 2, oy - ow * 0.3, [ow, ow * 0.8, ow, ow * 0.8], Wo, W2);
      f.box(F, cx - ow / 2 - 0.08, cx + ow / 2 + 0.08, oy - ow * 0.3 - 0.1, oy - ow * 0.3, 0.08, 0.13, t, 1 | 2 | 4 | 16);
    }
  }
  // cupola on the ridge: square base, open octagonal belfry, dome and finial
  if (p.cupola) {
    const cz = -D / 2, t = p.trim;
    const seg = lod0 ? 8 : 6;
    f.box(F, cx - 1.15, cx + 1.15, ridge - 1.3, ridge + 0.95, cz - 1.15, cz + 1.15, t, 1 | 2 | 4 | 16 | 32);
    if (lod0) f.box(F, cx - 1.3, cx + 1.3, ridge + 0.95, ridge + 1.12, cz - 1.3, cz + 1.3, t, 63);
    f.cylinder(F, cx, cz, 0.6, ridge + 1.1, ridge + 2.5, mat(L.PAINT, T(0.08, 0.08, 0.085), { grime: 0 }), seg, false);
    for (let k = 0; k < (lod0 ? 8 : 0); k++) {
      const a = (k / 8) * Math.PI * 2 + Math.PI / 8;
      const px = cx + Math.cos(a) * 0.86, pz = cz + Math.sin(a) * 0.86;
      f.box(F, px - 0.09, px + 0.09, ridge + 1.12, ridge + 2.5, pz - 0.09, pz + 0.09, t, 1 | 2 | 16 | 32);
    }
    if (lod0) for (let k = 0; k < 8; k++) {
      const a0 = (k / 8) * Math.PI * 2 + Math.PI / 8, a1 = ((k + 1) / 8) * Math.PI * 2 + Math.PI / 8;
      beam(f, F, cx + Math.cos(a0) * 0.86, ridge + 1.6, cz + Math.sin(a0) * 0.86, cx + Math.cos(a1) * 0.86, ridge + 1.6, cz + Math.sin(a1) * 0.86, 0.06, t);
    }
    f.cylinder(F, cx, cz, 1.0, ridge + 2.5, ridge + 2.78, t, seg, true);
    const dm = p.cupolaGold ? mat(L.IRON, T(1.9, 1.4, 0.55), { grime: 0.05 }) : E.copper;
    f.cone(F, cx, cz, 0.98, ridge + 2.78, ridge + 4.0, dm, seg);
    if (lod0) {
      f.box(F, cx - 0.025, cx + 0.025, ridge + 3.9, ridge + 4.9, cz - 0.025, cz + 0.025, E.iron, 1 | 2 | 4 | 16 | 32);
      f.box(F, cx - 0.32, cx + 0.32, ridge + 4.55, ridge + 4.6, cz - 0.015, cz + 0.015, E.iron, 4 | 8 | 16 | 32);
    }
    if (E.px) E.px.box(F, cx - 1.1, cx + 1.1, ridge - 0.5, ridge + 2.7, cz - 1.1, cz + 1.1);
  }
  if (lod0 && !p.portico) frontYard(E, p, F, 0, W, cx, Math.max(2.2, dw + 1.2), Math.max(0.3, Math.round(wt / 0.17)) * 0.3 + 0.35);
}

// =================================================================================================
// TOWERS
// =================================================================================================

function emitTower(p, E) {
  const f = E.f;
  const F = p.F;
  const lod0 = E.lod0;
  const fh = p.fh;
  for (let ti = 0; ti < p.tiers.length; ti++) {
    const t = p.tiers[ti];
    const w = t.x1 - t.x0, d = t.z1 - t.z0;
    const Ft = F.sub(t.x0, 0, t.z1, 0);
    // faces: front, right, back, left
    const faces = [
      [Ft, w, 'front'],
      [Ft.right(w, d), d, 'right'],
      [Ft.back(w, d), w, 'back'],
      [Ft.left(w, d), d, 'left'],
    ];
    for (const [Ff, len, side] of faces) {
      const exposedSide = side === 'front' || side === 'back' || ti > 0 || (side === 'left' ? p.neighborL < t.y1 : p.neighborR < t.y1) || t.skin !== 'podium';
      towerFace(E, p, Ff, len, t, ti, side, exposedSide);
    }
    // roof cap
    f.quadL(Ft, [[0, t.y1, 0], [w, t.y1, 0], [w, t.y1, -d], [0, t.y1, -d]], [0, 1, 0], E.tar, [0, 0, w, 0, w, d, 0, d]);
    if (lod0) {
      // parapet coping
      f.box(Ft, -0.05, w + 0.05, t.y1, t.y1 + 0.9, -0.35, 0.05, p.skin === 'curtain' ? p.mullion : p.clad, 63);
      f.box(Ft, -0.05, w + 0.05, t.y1, t.y1 + 0.9, -d - 0.05, -d + 0.3, p.skin === 'curtain' ? p.mullion : p.clad, 63);
      f.box(Ft, -0.05, 0.3, t.y1, t.y1 + 0.9, -d, -0.35, p.skin === 'curtain' ? p.mullion : p.clad, 63);
      f.box(Ft, w - 0.3, w + 0.05, t.y1, t.y1 + 0.9, -d, -0.35, p.skin === 'curtain' ? p.mullion : p.clad, 63);
    }
  }
  // crown
  const top = p.tiers[p.tiers.length - 1];
  const tw = top.x1 - top.x0, td = top.z1 - top.z0;
  const Ft = F.sub(top.x0, 0, top.z1, 0);
  const capM = p.skin === 'curtain' ? p.mullion : p.clad;
  let yTop = top.y1;
  // lit crown band just under the parapet (soft light strip, glows at night)
  if (p.crownLit) {
    const faces = [[Ft, tw], [Ft.right(tw, td), td], [Ft.back(tw, td), tw], [Ft.left(tw, td), td]];
    for (const [Ff, len] of faces) E.s.rect(Ff, 0.3, len - 0.3, top.y1 - 0.75, top.y1 - 0.2, 0.09, E.atlas.lamp, 1);
  }
  if (p.crown === 'stepped' || p.crown === 'spire') {
    // wedding-cake setbacks with their own window bands
    let x0 = 0, x1 = tw, z0 = -td, z1 = 0;
    const steps = p.crown === 'spire' ? 2 : 3;
    for (let k = 0; k < steps; k++) {
      const ix = (x1 - x0) * 0.14, iz = (z1 - z0) * 0.14;
      x0 += ix; x1 -= ix; z0 += iz; z1 -= iz;
      const h = Math.max(3.2, p.fh * (k === 0 ? 2 : 1.4));
      const w = x1 - x0, d = z1 - z0;
      const Fs = F.sub(top.x0 + x0, 0, top.z1 + z1, 0);
      f.box(Fs, 0, w, yTop, yTop + h, -d, 0, capM, 1 | 2 | 16 | 32);
      E.px?.box(Fs, 0.08, w - 0.08, yTop - 0.1, yTop + h - 0.05, -d + 0.08, -0.08);
      const { W, W2 } = winData(p, p.kind, 8, p.frame, 700 + k, 0, { solid: 1, tint: p.glassTint, depth: 6 });
      W[0] = 0.8;
      for (const [Ff, len] of [[Fs, w], [Fs.right(w, d), d], [Fs.back(w, d), w], [Fs.left(w, d), d]]) {
        E.w.rect(Ff, 0.4, len - 0.4, yTop + 0.3, yTop + h - 0.5, 0.02, 0.4, yTop + 0.3, [1.5, h - 0.8, 1.5, h - 1.6], W, W2);
      }
      f.quadL(Fs, [[0, yTop + h, 0], [w, yTop + h, 0], [w, yTop + h, -d], [0, yTop + h, -d]], [0, 1, 0], E.tar, [0, 0, w, 0, w, d, 0, d]);
      if (lod0) f.box(Fs, -0.08, w + 0.08, yTop + h - 0.05, yTop + h + 0.4, -d - 0.08, 0.08, capM, 1 | 2 | 4 | 16 | 32);
      yTop += h;
    }
    if (p.crown === 'spire') {
      const cx = top.x0 + (x0 + x1) / 2, cz = top.z1 + (z0 + z1) / 2;
      const Fc = F.sub(cx, 0, cz, 0);
      const r = Math.min(x1 - x0, z1 - z0) * 0.32;
      f.cylinder(Fc, 0, 0, r, yTop, yTop + 3, E.metal, 8, true);
      f.cone(Fc, 0, 0, r * 0.9, yTop + 3, yTop + 3 + Math.min(26, 6 + p.H * 0.12), E.metal, 8);
      E.px?.hull(Fc, [[-r * 0.8, yTop, r * 0.8], [r * 0.8, yTop, r * 0.8], [r * 0.8, yTop, -r * 0.8], [-r * 0.8, yTop, -r * 0.8]], [[0, yTop + 3 + Math.min(26, 6 + p.H * 0.12), 0], [0, yTop + 3 + Math.min(26, 6 + p.H * 0.12), 0], [0, yTop + 3 + Math.min(26, 6 + p.H * 0.12), 0], [0, yTop + 3 + Math.min(26, 6 + p.H * 0.12), 0]], false);
      yTop += 3;
    }
  } else if (p.crown === 'pyramid') {
    const ph = Math.min(16, Math.max(5, Math.min(tw, td) * 0.45));
    const cx = tw / 2, cz = -td / 2;
    const pm = p.crownMat;
    const apex = [cx, top.y1 + ph, cz];
    const pts = [[0, top.y1, 0], [tw, top.y1, 0], [tw, top.y1, -td], [0, top.y1, -td]];
    for (let k = 0; k < 4; k++) {
      const a = pts[k], b = pts[(k + 1) % 4];
      const mx = (a[0] + b[0]) / 2 - cx, mz = (a[2] + b[2]) / 2 - cz;
      const ml = Math.hypot(mx, mz), sl = Math.hypot(ml, ph);
      const n = [(mx / ml) * (ph / sl), ml / sl, (mz / ml) * (ph / sl)];
      const L0 = Math.hypot(b[0] - a[0], b[2] - a[2]);
      f.triL(Ft, [a, b, apex], n, pm, [0, 0, L0, 0, L0 / 2, sl]);
    }
    if (lod0) f.box(Ft, cx - 0.12, cx + 0.12, top.y1 + ph - 0.3, top.y1 + ph + 3.5, cz - 0.12, cz + 0.12, E.metal, 1 | 2 | 16 | 32);
    E.px?.hull(Ft, [[0.1, top.y1 - 0.1, -0.1], [tw - 0.1, top.y1 - 0.1, -0.1], [tw - 0.1, top.y1 - 0.1, -td + 0.1], [0.1, top.y1 - 0.1, -td + 0.1]], [apex, apex, apex, apex], false);
    yTop = top.y1 + ph;
  } else if (p.crown === 'slant') {
    const sh = Math.min(12, tw * 0.4);
    const sl = Math.hypot(td, sh);
    f.quadL(Ft, [[0, top.y1, 0], [tw, top.y1, 0], [tw, top.y1 + sh, -td], [0, top.y1 + sh, -td]], [0, td / sl, sh / sl], p.skin === 'curtain' ? E.darkGlass : p.clad, [0, 0, tw, 0, tw, sl, 0, sl]);
    const Fl = Ft.left(tw, td), Fr = Ft.right(tw, td);
    f.triL(Fl, [[0, top.y1, 0], [td, top.y1, 0], [0, top.y1 + sh, 0]], [0, 0, 1], p.clad, [0, 0, td, 0, 0, sh]);
    f.triL(Fr, [[0, top.y1, 0], [td, top.y1, 0], [td, top.y1 + sh, 0]], [0, 0, 1], p.clad, [0, 0, td, 0, td, sh]);
    f.rect(Ft.back(tw, td), 0, tw, top.y1, top.y1 + sh, 0, p.clad);
    E.px?.hull(Ft, [[0.1, top.y1 - 0.1, -0.1], [tw - 0.1, top.y1 - 0.1, -0.1], [tw - 0.1, top.y1 - 0.1, -td + 0.1], [0.1, top.y1 - 0.1, -td + 0.1]], [[0.1, top.y1 - 0.1, -0.1], [tw - 0.1, top.y1 - 0.1, -0.1], [tw - 0.1, top.y1 + sh - 0.1, -td + 0.1], [0.1, top.y1 + sh - 0.1, -td + 0.1]]);
    yTop = top.y1 + sh;
  }
  // plain-topped towers still finish with a top: a perimeter screen of louvers round the plant, a deep
  // projecting cap over a band of the crown material, or a ring of fins carried up past the roof
  // (every tower over about 40 m gets one; a mid-century slab takes the thin projecting roof slab)
  if (p.crown === 'penthouse' && (p.floorsN > 8 || top.y1 > 38)) {
    const mid = p.style === 'midcentury_tower';
    const cv = mid ? 0.5 : hash2(p.index, 23, 1) * 0.85;
    if (cv < 0.34) {
      const sh = Math.min(6, 3.5 + p.fh * 0.5), ins = 0.9;
      f.box(Ft, ins, tw - ins, top.y1, top.y1 + sh, -td + ins, -ins, E.grille, 1 | 2 | 16 | 32);
      f.box(Ft, ins - 0.12, tw - ins + 0.12, top.y1 + sh, top.y1 + sh + 0.3, -td + ins - 0.12, -ins + 0.12, capM, 1 | 2 | 4 | 16 | 32);
      E.px?.box(Ft, ins, tw - ins, top.y1, top.y1 + sh + 0.3, -td + ins, -ins);
      yTop = top.y1 + sh + 0.3;
    } else if (cv < 0.62) {
      const ov = mid ? 0.7 : 0.9, bh = mid ? 1.3 : 2.4, cpH = mid ? 0.55 : 1.1;
      f.box(Ft, 0.1, tw - 0.1, top.y1, top.y1 + bh, -td + 0.1, -0.1, p.crownMat, 1 | 2 | 16 | 32);
      f.box(Ft, -ov, tw + ov, top.y1 + bh, top.y1 + bh + cpH, -td - ov, ov, capM, 63);
      E.px?.box(Ft, -ov, tw + ov, top.y1, top.y1 + bh + cpH, -td - ov, ov);
      yTop = top.y1 + bh + cpH;
    } else if (cv < 0.85) {
      const fh2 = 4 + 4 * hash2(p.index, 23, 2), step = 2.4;
      const faces = [[Ft, tw], [Ft.right(tw, td), td], [Ft.back(tw, td), tw], [Ft.left(tw, td), td]];
      for (const [Ff, len] of faces) {
        const n = Math.max(2, Math.round(len / step));
        for (let k = 0; k <= n; k++) {
          const x = 0.2 + ((len - 0.4) * k) / n;
          f.box(Ff, x - 0.12, x + 0.12, top.y1, top.y1 + fh2, -0.1, 0.5, capM, 1 | 2 | 4 | 16);
        }
      }
    }
  }
  // mechanical penthouse (louvered), set back from the edges, on every flat top
  const flatTop = p.crown === 'penthouse' || p.crown === 'stepped';
  let ph = 0;
  if (flatTop) {
    ph = Math.min(6.5, 3 + tw * 0.1);
    // (mid-century slabs keep a compact plant room in the middle of the roof)
    const insX = p.style === 'midcentury_tower' ? tw * 0.3 : Math.min(5, tw * 0.22), insZ = p.style === 'midcentury_tower' ? td * 0.28 : Math.min(5, td * 0.22);
    const base = p.crown === 'stepped' ? yTop : top.y1;
    const x0 = p.crown === 'stepped' ? tw * 0.34 : insX, x1 = p.crown === 'stepped' ? tw * 0.66 : tw - insX;
    const z0 = p.crown === 'stepped' ? -td * 0.66 : -td + insZ, z1 = p.crown === 'stepped' ? -td * 0.34 : -insZ;
    f.box(Ft, x0, x1, base, base + ph, z0, z1, E.grille, 1 | 2 | 16 | 32);
    E.px?.box(Ft, x0, x1, base - 0.1, base + ph + 0.3, z0, z1);
    f.box(Ft, x0 - 0.15, x1 + 0.15, base + ph, base + ph + 0.35, z0 - 0.15, z1 + 0.15, capM, 63);
    f.quadL(Ft, [[x0, base + ph + 0.35, z1], [x1, base + ph + 0.35, z1], [x1, base + ph + 0.35, z0], [x0, base + ph + 0.35, z0]], [0, 1, 0], E.tar, [0, 0, x1 - x0, 0, x1 - x0, z1 - z0, 0, z1 - z0]);
    if (lod0) {
      // louver fins on the long faces
      for (let x = x0 + 0.6; x < x1 - 0.3; x += 0.7) f.box(Ft, x - 0.04, x + 0.04, base + 0.3, base + ph - 0.2, z1, z1 + 0.18, capM, 1 | 2 | 16);
    }
    yTop = base + ph;
  }
  if (lod0 && p.roofStuff.antenna && p.crown !== 'spire' && p.crown !== 'pyramid') {
    for (let k = 0; k < 2; k++) {
      const ax = tw * (0.4 + k * 0.2), az = -td * 0.5;
      const mh = 6 + k * 4 + (p.index % 3) * 2;
      f.box(Ft, ax - 0.1, ax + 0.1, yTop, yTop + mh, az - 0.1, az + 0.1, E.metal, 1 | 2 | 16 | 32);
      for (let y = yTop + 2; y < yTop + mh - 0.5; y += 2.2) f.box(Ft, ax - 0.6, ax + 0.6, y, y + 0.06, az - 0.04, az + 0.04, E.metal, 1 | 2 | 4 | 8 | 16 | 32);
      E.s.rect(Ft, ax - 0.18, ax + 0.18, yTop + mh, yTop + mh + 0.36, az + 0.11, E.atlas.lamp, 1);
    }
  }
  if (lod0) {
    // rooftop cooling units on the lower tiers
    const r = new RNG(p.seed * 5 + 1);
    for (let ti = 0; ti < p.tiers.length - 1; ti++) {
      const t = p.tiers[ti];
      const Ft2 = F.sub(t.x0, 0, t.z1, 0);
      const w = t.x1 - t.x0, d = t.z1 - t.z0;
      for (let k = 0; k < 2; k++) {
        const hx = r.float(1, Math.max(1.5, w - 3)), hz = -r.float(1, Math.max(1.5, Math.min(3, d - 3)));
        f.box(Ft2, hx, hx + 2.2, t.y1, t.y1 + 1.4, hz - 1.4, hz, E.metal, 63);
      }
    }
  }
}

function towerFace(E, p, Ff, len, t, ti, side, exposed) {
  const f = E.f;
  const lod0 = E.lod0;
  const fh = p.fh;
  const y0 = t.y0, y1 = t.y1;
  const H = y1 - y0;
  if (!exposed) {
    f.rect(Ff, 0, len, y0, y1, 0, p.clad);
    return;
  }
  // podium / base: lobby glazing between polished piers
  const isBase = t.base;
  let yStart = y0;
  if (isBase) {
    const bh = p.baseH;
    const pw = 0.9;
    const n = Math.max(1, Math.round(len / 6));
    const cell = len / n;
    const shopOn = (!!p.shop || p.retail) && side !== 'back';
    // office towers without a retail frontage still let the odd bay to a cafe, bank or pharmacy
    const someShops = !shopOn && side !== 'back' && (p.district === 'financial' || p.district === 'downtown');
    const entry = Math.floor(n / 2);
    for (let i = 0; i < n; i++) {
      const xa = i * cell + pw / 2, xb = (i + 1) * cell - pw / 2;
      if (lod0) f.box(Ff, i * cell - pw / 2, i * cell + pw / 2, 0, bh, 0, 0.25, p.base, 1 | 2 | 16);
      const letBay = someShops && i !== entry && hash2(p.index + i * 3, ti, 41) < 0.4;
      if (((shopOn && (i + ti) % 3 !== 2) || letBay) && i !== entry && xb - xa > 2.5) {
        const si = pickSign(E, { ...p, index: p.index + i * 5 + (side === 'front' ? 0 : 17) });
        const aw = hash2(p.index + i, 31, 7) < 0.35 ? Math.floor(hash2(p.index + i, 31, 8) * 7) : -1;
        storefront(E, p, Ff, xa, xb, 0, bh, { trim: p.base, wall: p.base, sign: si, awning: aw, blade: -1, frame: FRAME.bronze, doorAt: i % 2 ? 'left' : 'right', kind: KIND.shop });
        continue;
      }
      if (lod0 && i === entry && side === 'front') {
        // entrance canopy over the lobby doors
        f.box(Ff, xa - 0.3, xb + 0.3, bh - 1.25, bh - 1.0, 0, 2.4, p.skin === 'curtain' ? p.mullion : p.base, 63);
      }
      const { W, W2 } = winData(p, KIND.hall, 7, p.frame, 40 + i, 0.3, { litP: 1, depth: 9 });
      W[0] = 0;
      E.w.rect(Ff, xa, xb, 0, bh - 0.9, lod0 ? -0.3 : 0.02, xa, 0, [xb - xa, bh, xb - xa, bh - 0.9], W, W2);
      if (lod0) {
        const wr = withAO(p.base, 0.7);
        f.quadL(Ff, [[xa, bh - 0.9, -0.3], [xb, bh - 0.9, -0.3], [xb, bh - 0.9, 0], [xa, bh - 0.9, 0]], [0, -1, 0], wr, [0, 0, 1, 0, 1, 0.3, 0, 0.3]);
      }
      f.rect(Ff, xa, xb, bh - 0.9, bh, 0, p.base);
    }
    if (lod0) f.box(Ff, -0.1, len + 0.1, bh - 0.05, bh + 0.35, 0, 0.5, p.base, 63);
    else f.rect(Ff, 0, len, 0, bh, -0.05, p.base);
    yStart = bh;
    if (t.skin === 'podium') {
      // podium floors above the lobby: punched stone
      if (y1 - yStart > 1) towerSkin(E, p, Ff, len, yStart, y1, 'grid', ti, side, true);
      return;
    }
  }
  const c = p.notch && len > 12 ? p.notch : 0;
  if (c > 0) {
    // re-entrant corners: the skin stops short of each corner and a recessed strip turns it
    const nm = withAO(p.skin === 'curtain' ? p.mullion : p.clad, 0.55);
    f.rect(Ff, 0, c, yStart, y1, -c, nm);
    f.rect(Ff, len - c, len, yStart, y1, -c, nm);
    f.quadL(Ff, [[0, yStart, -c], [c, yStart, -c], [c, yStart, 0], [0, yStart, 0]], [0, -1, 0], nm, [0, 0, c, 0, c, c, 0, c]);
    towerSkin(E, p, Ff.sub(c, 0, 0), len - 2 * c, yStart, y1, t.skin, ti, side, false);
    return;
  }
  towerSkin(E, p, Ff, len, yStart, y1, t.skin, ti, side, false);
}

function towerSkin(E, p, Ff, len, ya, yb, skin, ti, side, podium) {
  const f = E.f;
  const lod0 = E.lod0;
  const fh = p.fh;
  const nF = Math.max(1, Math.round((yb - ya) / fh));
  const cellH = (yb - ya) / nF;
  const seedOff = ti * 31 + (side === 'front' ? 0 : side === 'back' ? 100 : side === 'left' ? 200 : 300);
  const kind = p.kind;
  if (skin === 'curtain') {
    const nC = Math.max(1, Math.round(len / p.cellW));
    const cw = len / nC;
    const sp = Math.min(p.spandrel ?? 0.9, cellH * 0.4);
    const fe = p.finEvery ?? 3;
    // pattern 8 + k: curtain wall whose deep fins fall every (k + 2) modules (LOD1 draws them in the shader)
    const { W, W2 } = winData(p, kind, 8 + Math.min(3, fe - 2), p.frame, seedOff, 0, { solid: 1, tint: p.glassTint, depth: 8 });
    W[0] = sp;
    E.w.rect(Ff, 0, len, ya, yb, 0, 0, ya, [cw, cellH, cw, cellH - sp], W, W2);
    if (lod0) {
      for (let i = 0; i <= nC; i++) {
        const x = i * cw;
        const deep = i % fe === 0;
        f.box(Ff, x - (deep ? 0.06 : 0.035), x + (deep ? 0.06 : 0.035), ya, yb, 0, deep ? p.finD ?? 0.32 : 0.12, p.mullion, 1 | 2 | 16);
      }
      for (let k = 1; k < nF; k++) f.box(Ff, 0, len, ya + k * cellH - 0.04, ya + k * cellH + 0.04, 0, 0.06, p.mullion, 4 | 8 | 16);
    }
    return;
  }
  if (skin === 'ribbon') {
    const sp = Math.min(0.85 + (p.spandrel ?? 0.9) * 0.4, cellH * 0.45);
    const { W, W2 } = winData(p, kind, 6, p.frame, seedOff, 0.3, { solid: 1, tint: p.glassTint });
    W[0] = sp;
    E.w.rect(Ff, 0, len, ya, yb, -0.3, 0, ya, [len, cellH, len, cellH - sp], W, W2);
    if (lod0) {
      for (let k = 0; k <= nF; k++) {
        const y = ya + k * cellH;
        f.box(Ff, -0.02, len + 0.02, y - (k === nF ? 0.4 : 0.02), y + (k === nF ? 0 : sp), -0.3, 0.0, p.clad, 4 | 8 | 16 | 1 | 2);
      }
      f.box(Ff, 0, 0.35, ya, yb, -0.3, 0.06, p.clad, 2 | 16 | 1);
      f.box(Ff, len - 0.35, len, ya, yb, -0.3, 0.06, p.clad, 1 | 16 | 2);
    } else {
      for (let k = 0; k < nF; k++) f.rect(Ff, 0, len, ya + k * cellH, ya + k * cellH + sp, 0.0, p.clad);
    }
    return;
  }
  // grid / punched
  const punched = skin === 'punched';
  const target = punched ? p.cellW : podium ? 3 : p.cellW;
  const nC = Math.max(1, Math.round(len / target));
  const cw = len / nC;
  const pw = punched ? cw * 0.42 : Math.min(0.55, cw * 0.28);
  const sh = punched ? 1.15 : 0.95;
  const clad = podium ? p.base : p.clad;
  const depth = punched ? 0.22 : 0.4;
  const { W, W2 } = winData(p, kind, punched ? 4 : 0, p.frame, seedOff, depth, { solid: lod0 ? 1 : 0, tint: p.glassTint });
  W[0] = sh;
  E.w.rect(Ff, 0, len, ya, yb, lod0 ? -depth : 0.02, 0, ya, [cw, cellH, cw - pw, cellH - sh - 0.1], W, W2);
  if (lod0) {
    for (let i = 0; i <= nC; i++) {
      const x = i * cw;
      const a = Math.max(0, x - pw / 2), b = Math.min(len, x + pw / 2);
      f.box(Ff, a, b, ya, yb, -depth, 0, clad, 1 | 2 | 16);
    }
    for (let k = 0; k <= nF; k++) {
      const y = ya + k * cellH;
      const a = k === 0 ? y : y - 0.1, b = k === nF ? y : y + sh;
      if (b > a) f.box(Ff, 0, len, a, b, -depth, -0.07, clad, 4 | 8 | 16);
    }
    if (p.balconies && side === 'front') {
      for (let k = 1; k < nF; k++) {
        const y = ya + k * cellH;
        for (let i = 0; i < nC; i += 2) {
          const xa = i * cw + pw / 2, xb = Math.min(len - pw / 2, (i + 1) * cw - pw / 2);
          f.box(Ff, xa, xb, y - 0.15, y, 0, 1.2, clad, 63);
          f.box(Ff, xa, xb, y, y + 1.0, 1.15, 1.2, E.darkGlass, 16 | 32 | 4);
        }
      }
    }
  } else {
    // flat: wall behind with discard windows in front
    f.rect(Ff, 0, len, ya, yb, 0, clad);
  }
}

// =================================================================================================
// ENTRY POINTS
// =================================================================================================

export function emitBuilding(p, E) {
  FINE = !!E.lod0 && E.fine !== false;
  if (p.fam === 'row') emitRowhouse(p, E);
  else if (p.fam === 'block') emitBlock(p, E);
  else if (p.fam === 'triple') emitTriple(p, E);
  else if (p.fam === 'georgian') emitGeorgian(p, E);
  else emitTower(p, E);
  if (E.px) shadowProxy(p, E.px);
  if (E.pxFar) shadowProxy(p, E.pxFar);
}

/**
 * Low-poly shadow caster for one building: the mass with its roof shape, or the tower tiers.
 * Details that throw readable shadows (cornices, bays, stoops, awnings, fire escapes, crowns)
 * are added by the emitters through E.px. The front face sits just behind the wall plane so
 * window reveals and storefront recesses are not self-shadowed.
 */
export function shadowProxy(p, P) {
  const F = p.F;
  if (p.fam === 'tower') {
    for (const t of p.tiers) P.box(F, t.x0 + 0.08, t.x1 - 0.08, t.y0, t.y1 - 0.05, t.z0 + 0.08, t.z1 - 0.08);
    return;
  }
  const W = p.W, D = p.Dm, H = p.H, zf = -0.1;
  P.box(F, 0, W, 0, H, -D, zf);
  const base = [[0, H, zf], [W, H, zf], [W, H, -D], [0, H, -D]];
  if (p.roof === 'mansard') {
    const mh = p.mansardH - 0.08, ms = p.mansardH * 0.32 + 0.05;
    P.hull(F, base, [[0, H + mh, -ms], [W, H + mh, -ms], [W, H + mh, -D + ms * 0.6], [0, H + mh, -D + ms * 0.6]]);
  } else if (p.roof === 'gable') {
    const r = H + D * 0.25 - 0.08;
    P.hull(F, base, [[0, r, -D / 2], [W, r, -D / 2], [W, r, -D / 2], [0, r, -D / 2]], false);
  } else if (p.fam === 'triple' && p.gable) {
    // front-facing gable: ridge runs back from the facade
    const r = p.top - 0.08, m = W / 2;
    P.hull(F, base, [[m, r, zf], [m, r, zf], [m, r, -D], [m, r, -D]], false);
  } else if (p.top - H > 0.15) {
    P.box(F, 0, W, H, p.top - 0.05, -D, zf);
  }
}

/** Static collider boxes in world space: { x, y, z, hx, hy, hz, yaw, pitch }. */
/**
 * Lower a planned row or block building so its roof stays under maxTop, by removing upper floors
 * below the top one (which keeps its attic treatment). Returns false when it cannot fit
 * (towers, or fewer than three floors would remain).
 */
export function capHeight(p, maxTop) {
  if (p.fam === 'tower' || !p.floors) return false;
  const fl = p.floors;
  while ((p.top || p.H) > maxTop && fl.length > 3) {
    const k = fl.length - 2;
    const dh = fl[k].y1 - fl[k].y0;
    fl.splice(k, 1);
    for (let i = k; i < fl.length; i++) {
      fl[i].y0 -= dh;
      fl[i].y1 -= dh;
    }
    p.H -= dh;
    if (p.top) p.top -= dh;
  }
  if (p.bow && p.bow.top > fl.length - 1) p.bow.top = fl.length - 1;
  if (p.fireEscape && fl.length < 4) p.fireEscape = null;
  return (p.top || p.H) <= maxTop;
}

export function colliders(p) {
  const F = p.F;
  const out = [];
  const yaw = Math.atan2(F.nx, F.nz); // three.js rotation.y mapping local x -> R, local z -> N
  const add = (x0, x1, y0, y1, z0, z1, pitch = 0) => {
    const cx = (x0 + x1) / 2, cz = (z0 + z1) / 2;
    out.push({ x: F.px(cx, cz), y: F.oy + (y0 + y1) / 2, z: F.pz(cx, cz), hx: (x1 - x0) / 2, hy: (y1 - y0) / 2, hz: (z1 - z0) / 2, yaw, pitch });
  };
  if (p.fam === 'tower') {
    for (const t of p.tiers) add(t.x0, t.x1, t.y0, t.y1, t.z0, t.z1);
  } else {
    add(0, p.W, 0, p.top, -p.Dm, 0);
    if (p.fam === 'triple') {
      // the bay and the stacked porches
      const hb0 = p.bay.x0 + p.bowSide * p.bay.cell;
      add(hb0, hb0 + p.bay.cell, 0, p.H, 0, p.bow.proj * 0.9);
      add(p.bowSide === 0 ? hb0 + p.bay.cell : 0, p.bowSide === 0 ? p.W : hb0, 0, p.floors[p.floors.length - 1].y1 + 0.42, 0, p.porchDep);
      return out;
    }
    if (p.fam === 'georgian' && p.portico) add(p.W * 0.18 - 1.2, p.W * 0.82 + 1.2, 0, p.floors[Math.min(p.floors.length - 1, 2)].y1 + 0.9, 0, 3.3);
    if (p.bow) add(0.3, p.W - 0.3, 0, p.floors[p.bow.top].y1, 0, p.bow.proj * 0.9);
    if (p.stoop && p.fam === 'row' && !p.shop) {
      const cx = p.bay.x0 + (p.doorBay + 0.5) * p.bay.cell;
      const sw = 1.6;
      if (p.brown) {
        const run = Math.max(1, p.yard - 0.2);
        const rise = p.stoop.rise;
        const len = Math.hypot(run, rise);
        // tilted ramp plate (pitch about local x)
        const pitch = Math.atan2(rise, run);
        out.push({ x: F.px(cx, run / 2), y: F.oy + rise / 2 - 0.1, z: F.pz(cx, run / 2), hx: sw / 2, hy: 0.1, hz: len / 2, yaw, pitch });
      } else {
        // federal granite steps out onto the walk (as emitStoop: 30 cm treads, one per riser)
        const rise = p.stoop.rise;
        const run = Math.max(2, Math.round(rise / 0.175)) * 0.3;
        const len = Math.hypot(run, rise);
        const pitch = Math.atan2(rise, run);
        out.push({ x: F.px(cx, run / 2), y: F.oy + rise / 2 - 0.1, z: F.pz(cx, run / 2), hx: sw / 2, hy: 0.1, hz: len / 2, yaw, pitch });
      }
    }
  }
  return out;
}
