import * as THREE from 'three';
import { stainedMaterial, variantRect } from './glass.js';

// Trinity Church (Richardsonian Romanesque): rock-faced pinkish granite with Longmeadow brownstone
// trim in bands, voussoirs and a chequered frieze (polychrome), a cruciform plan under steep red
// tile roofs with rolled ridge and hip caps, and the great square crossing tower: a belfry stage of
// three deep arched openings per face (twin lights on colonnettes behind), a corbelled cornice,
// gabled dormers at the foot of the pyramid roof, and at each corner a round turret ending in an
// open arcaded lantern under a conical cap. Apse to the east, and the west front onto Copley Square:
// a triple-arched porch between two short towers, the stone steps and paving before it.
// Local facade +z = west front.

export default function build(b) {
  const L = b.lib;
  const flood = { color: 0xffd9b0, intensity: 0.9, y0: 0, y1: 66, top: 0.35 };
  const stone = L.define('tc_stone', { proc: 'stone', stone: 'trinity', scale: 3.6, color: 0xffffff, rough: 0.95, grime: 0.42, soilH: 2.5, splash: 0.6, splashH: 1.0, macro: 0.22, blockVar: 0.07, blockHue: 0.025, flood });
  const trim = L.define('tc_trim', { proc: 'stone', stone: 'brownstone', scale: 3.2, color: 0xffffff, rough: 0.9, grime: 0.22, macro: 0.12, blockVar: 0.05, blockHue: 0.02, flood });
  L.define('tc_void', { color: 0x0e0c0b, rough: 1, macro: 0 });
  L.define('tc_ridge', { color: 0x8a412e, rough: 0.7, macro: 0.1 });
  L.define('tc_louvre', { color: 0x4b4038, rough: 0.8, macro: 0.12 }); // weathered oak louvre boards
  L.define('tc_eave', { color: 0x3a2f28, rough: 0.75, macro: 0.08 }); // painted soffit boards and gutters
  L.define('tc_pave', { pbr: 'granite_tile_04', scale: 2.8, color: 0xcfc6ba, rough: 0.86, macro: 0.15, grime: 0.12 });
  stainedMaterial(L, 'tc_glass', 'tc_lancet', { lights: [0.5], lightW: 0.8, seed: 77, palette: 'roman', variants: 4 });
  stainedMaterial(L, 'tc_rose', 'tc_rose', { lights: [0.25, 0.5, 0.75], lightW: 0.22, seed: 83, palette: 'roman' });
  // red tile with course-by-course tone drift and a stronger relief, so the roofs never read as flat paint
  // (far off, the tile relief relaxes a little so the slopes do not shimmer, but keeps its courses)
  const roof = L.variant('clayTile', 'tc_roof', { color: 0xc27c64, courses: 10, courseVar: 0.08, macro: 0.14, normalScale: 1.7, grime: 0.14, far: { px: [28, 90], flat: 0.35 } });
  const WH = 15; // wall height

  const band = (w, y, h = 0.45, z = 0.1) => b.box(w + 0.12, h, 0.24, trim, { y0: y, z, tier: 'mid' });
  const romWall = (w, holes, opts = {}) => {
    b.wall(w, opts.h ?? WH, 0.9, holes, stone);
    for (const hl of holes) {
      b.pane(archShape(hl.w, hl.h), hl.glass || opts.glass || 'tc_glass', { x: hl.x, y: hl.y, z: -0.62, uvRect: (hl.glass || opts.glass) ? [0, 0, 1, 1] : variantRect(Math.floor(b.rand() * 4), 4) });
      voussoirs(b, hl.x, hl.y + hl.h - hl.w / 2, hl.w / 2, 0.5, trim, stone);
      b.box(hl.w + 0.4, 0.22, 0.3, trim, { x: hl.x, y0: hl.y - 0.22, z: 0.1, tier: 'mid' });
    }
    for (const y of opts.bands ?? [7.9, 13.6]) band(w, y);
    b.box(w + 0.1, 1.1, 0.3, trim, { y0: 0, z: 0.1 }); // brownstone water table
  };

  // ---------------------------------------------------------------- nave (z -14..19) and transepts (x -24..24)
  b.box(17.2, WH, 33.2, stone, { y0: 0, z: 2.5 });
  b.box(47.2, WH, 15.2, stone, { y0: 0, z: 0 });
  b.solid(18, WH, 34, { z: 2.5 });
  b.solid(48, WH, 16, {});
  for (const s of [-1, 1]) {
    b.at({ x: s * 9, z: 13.5, ry: (s * Math.PI) / 2 }, () => romWall(11, [{ x: -2.6, y: 2.6, w: 1.6, h: 4.8, arch: true }, { x: 2.6, y: 2.6, w: 1.6, h: 4.8, arch: true }, { x: -2.6, y: 9.2, w: 1.4, h: 3.6, arch: true }, { x: 2.6, y: 9.2, w: 1.4, h: 3.6, arch: true }]));
    b.at({ x: s * 24, z: 0, ry: (s * Math.PI) / 2 }, () => romWall(16, [{ x: -4.2, y: 2.4, w: 1.8, h: 4.8, arch: true }, { x: 0, y: 2.4, w: 1.8, h: 4.8, arch: true }, { x: 4.2, y: 2.4, w: 1.8, h: 4.8, arch: true }, { x: 0, y: 8.6, w: 6.0, h: 5.6, arch: true, glass: 'tc_rose' }]));
  }
  // nave and transept roofs (steep red tile) with rolled ridges
  b.gable(34, 19, 11, roof, { y0: WH, z: 2.5, ry: Math.PI / 2, ends: stone });
  b.gable(49, 16.6, 10.5, roof, { y0: WH, z: 0, ends: stone });
  b.cyl(0.34, 34, 'tc_ridge', { y: WH + 11.05, z: 2.5, rx: Math.PI / 2, seg: 8, tier: 'mid' });
  b.cyl(0.34, 49, 'tc_ridge', { y: WH + 10.55, rz: Math.PI / 2, seg: 8, tier: 'mid' });
  // tile courses: a shadowed butt edge every 0.75 m up each slope (stopping at the valleys and the
  // tower), boxed eaves with a soffit and gutter, and the eave shadow on the walls below
  // (courses stop short of the open gable ends, under the verge rolls, so no row of course ends
  // shows along a rake)
  gableCourses(b, roof, 9.5, 11, WH, (y, x) => [Math.abs(x) < 7.6 ? 7.5 : 8.3 * (1 - (y - WH) / 10.5), 18.95]);
  gableCourses(b, roof, 9.5, 11, WH, (y, x) => [-14.5, -(Math.abs(x) < 7.6 ? 7.5 : 8.3 * (1 - (y - WH) / 10.5))], 0);
  b.at({ ry: Math.PI / 2 }, () => {
    // transept slopes (ridge along x): in this frame the ridge runs along z (world -x .. +x)
    gableCourses(b, roof, 8.3, 10.5, WH, (y, x) => [Math.abs(x) < 7.6 ? 7.5 : 9.5 * (1 - (y - WH) / 11), 23.85], 0);
    gableCourses(b, roof, 8.3, 10.5, WH, (y, x) => [-23.85, -(Math.abs(x) < 7.6 ? 7.5 : 9.5 * (1 - (y - WH) / 11))], 0);
  });
  // tile verge rolls up every open rake (over the course ends and the roof's cut edge)
  b.inTier('mid', () => {
    const V = (a, c, t, t2) => b.strut(new THREE.Vector3(...a), new THREE.Vector3(...c), t, 'tc_ridge', { t2 });
    for (const sx of [-1, 1]) for (const sz of [-1, 1]) V([sx * 24.22, WH + 0.12, sz * 8.45], [sx * 24.22, WH + 10.62, 0], 0.5, 0.24);
    for (const sx of [-1, 1]) V([sx * 9.65, WH + 0.12, 19.22], [0, WH + 11.12, 19.22], 0.24, 0.5);
  });
  for (const s of [-1, 1]) {
    for (const [z0, z1] of [[8.3, 19.4], [-14.5, -8.3]]) eave(b, s * 9.5, WH, (z0 + z1) / 2, z1 - z0, 0.9, 0);
    for (const [x0, x1] of [[8.6, 24.3], [-24.3, -8.6]]) eave(b, (x0 + x1) / 2, WH, s * 8.3, x1 - x0, 0.7, Math.PI / 2);
  }
  b.at({ x: -9, z: 13.5, ry: -Math.PI / 2 }, () => b.aoStrip(10, 1.4, { y: WH, z: 0.02, k: 0.45 }));
  b.at({ x: 9, z: 13.5, ry: Math.PI / 2 }, () => b.aoStrip(10, 1.4, { y: WH, z: 0.02, k: 0.45 }));
  for (const s of [-1, 1]) b.at({ z: s * 7.6, ry: s > 0 ? 0 : Math.PI }, () => b.aoStrip(47, 1.3, { y: WH, z: 0.02, k: 0.45 }));
  // terracotta cresting along the ridges and stone crosses on the gable apexes
  b.inTier('mid', () => {
    // (the cresting knobs only close to: further off they are a pixel or two and crawl along the ridge)
    for (let z = -13.5; z <= 18.5; z += 1.25) if (Math.abs(z) > 8.2) b.add(new THREE.ConeGeometry(0.16, 0.5, 4), 'tc_ridge', { y: WH + 11.5, z: 2.5 + z - 2.5, ry: Math.PI / 4, tier: 'near' });
    for (let x = -23.5; x <= 23.5; x += 1.25) if (Math.abs(x) > 8.2) b.add(new THREE.ConeGeometry(0.16, 0.5, 4), 'tc_ridge', { x, y: WH + 11.0, ry: Math.PI / 4, tier: 'near' });
    for (const [x, y, z, ry] of [[0, WH + 11.3, 19.6, 0], [-24.6, WH + 10.8, 0, Math.PI / 2], [24.6, WH + 10.8, 0, Math.PI / 2]]) {
      b.box(0.36, 2.0, 0.36, trim, { x, y0: y, z, ry });
      b.box(1.3, 0.34, 0.36, trim, { x, y0: y + 1.2, z, ry });
    }
  });
  for (const s of [-1, 1]) {
    b.at({ x: s * 24.3, y: WH, ry: (s * Math.PI) / 2 }, () => {
      b.extrude(tri(16, 10.5), 0.9, stone);
      gableTrim(b, trim, 16, 10.5);
    });
  }
  b.at({ z: 19.4, y: WH }, () => {
    b.extrude(tri(18, 11), 0.9, stone);
    gableTrim(b, trim, 18, 11);
  });
  b.ring(18, 34, [[0.1, 0], [0.5, 0.4], [0.3, 0.7]], trim, { y: WH - 0.4, z: 2.5, caps: 'none', out: true });
  // apse (east end): half drum with five windows, banded, under a half cone
  b.cyl(8.6, WH - 2, stone, { y0: 0, z: -14.5, seg: 20, thetaStart: Math.PI / 2, thetaLength: Math.PI });
  for (const y of [0, 7.9]) b.cyl(8.75, y ? 0.45 : 1.1, trim, { y0: y, z: -14.5, seg: 20, thetaStart: Math.PI / 2, thetaLength: Math.PI, tier: y ? 'mid' : 'base' });
  b.lathe([[8.95, 13], [8.95, 13.5], [0.2, 20.5]], roof, { z: -14.5, seg: 20, phiStart: Math.PI / 2, phiLength: Math.PI });
  b.inTier('mid', () => {
    for (let i = 0; i < 5; i++) {
      const a = Math.PI / 2 + ((i + 0.5) / 5) * Math.PI;
      b.at({ x: Math.sin(a) * 8.65, z: -14.5 + Math.cos(a) * 8.65, ry: a }, () => {
        b.pane(archShape(1.5, 5), 'tc_glass', { y: 3.0, z: 0.02, uvRect: variantRect(Math.floor(b.rand() * 4), 4) });
        voussoirs(b, 0, 7.25, 0.75, 0.38, trim, stone, 0.06);
      });
    }
  });
  b.solid(17, 13, 9, { z: -16 });

  // ---------------------------------------------------------------- central tower
  // the crossing tower's walling in a smaller course scale than the nave's (the masses do not
  // repeat one stone pattern), the west towers between the two
  tower(b, L.variant('tc_stone', 'tc_stoneT', { scale: 2.9, blockVar: 0.08 }), trim, roof, WH);

  // ---------------------------------------------------------------- west front: porch + flanking towers
  for (const s of [-1, 1]) {
    const x = s * 11.6;
    // solid below and above the belfry; the belfry stage is four walls round a dark core so its
    // paired openings have real reveals, with louvre boards set in them
    b.box(6.4, 20.0, 6.4, stone, { x, y0: 0, z: 21.6 });
    b.box(6.4, 1.1, 6.4, stone, { x, y0: 26.9, z: 21.6 });
    b.box(4.7, 6.9, 4.7, 'tc_void', { x, y0: 20.0, z: 21.6 });
    b.solid(6.4, 28, 6.4, { x, z: 21.6 });
    for (const y of [7.9, 13.6, 19.4]) b.box(6.6, 0.45, 6.6, trim, { x, y0: y, z: 21.6, tier: 'mid' });
    b.box(6.6, 1.1, 6.6, trim, { x, y0: 0, z: 21.6 });
    b.box(6.9, 0.7, 6.9, trim, { x, y0: 27.4, z: 21.6 });
    b.hip(7.0, 7.0, 8.5, roof, { x, y0: 28.1, z: 21.6 });
    b.box(7.0, 0.08, 7.0, 'tc_eave', { x, y0: 28.04, z: 21.6 }); // soffit under the eaves
    b.at({ x, y: 28.1, z: 21.6 }, () => pyramidCourses(b, roof, 7.0, 8.5, 0.7));
    hipRolls(b, x, 28.1, 21.6, 7.0, 8.5);
    b.cyl(0.07, 1.6, 'iron', { x, y0: 36.5, z: 21.6, seg: 6, tier: 'mid' });
    // belfry stage: paired arched openings on every face, colonnette between, a lower slit on the front
    for (let k = 0; k < 4; k++) {
      b.at({ x, z: 21.6, ry: (k * Math.PI) / 2 }, () => {
        b.at({ z: 3.22 }, () => {
          const pair = [-1.25, 1.25].map((dx) => ({ x: dx, y: 20.4, w: 1.6, h: 5.2, arch: true }));
          b.at({ y: 20.0 }, () => {
            const ww = k % 2 ? 4.8 : 6.4; // side walls stand between the front and back ones
            b.wall(ww, 6.9, 0.8, pair.map((hl) => ({ ...hl, y: hl.y - 20.0 })), stone);
          });
          b.inTier('mid', () => {
            for (const hl of pair) {
              for (let y = hl.y + 0.25; y < hl.y + hl.h - hl.w / 2; y += 0.36) b.box(hl.w, 0.05, 0.42, 'tc_louvre', { x: hl.x, y, z: -0.42, rx: 0.72 });
            }
          });
          if (k === 0) b.pane(archShape(1.4, 4.2), 'tc_glass', { x: 0, y: 11.6, z: 0.01, tier: 'mid', uvRect: variantRect(Math.floor(b.rand() * 4), 4) });
          if (k === 0) pair.push({ x: 0, y: 11.6, w: 1.4, h: 4.2 });
          for (const hl of pair) {
            voussoirs(b, hl.x, hl.y + hl.h - hl.w / 2, hl.w / 2, 0.36, trim, stone, 0.06);
            b.box(hl.w + 0.3, 0.2, 0.26, trim, { x: hl.x, y0: hl.y - 0.2, z: 0.1, tier: 'mid' });
          }
          b.inTier('mid', () => {
            b.cyl(0.16, 4.2, 'graniteWarm', { y0: 20.4, z: 0.16, seg: 8 });
            b.box(0.5, 0.36, 0.42, trim, { y0: 24.6, z: 0.16 });
            for (let i = 0; i < 7; i++) b.box(0.3, 0.42, 0.34, trim, { x: -2.7 + i * 0.9, y0: 26.9, z: 0.17 });
          });
        });
      });
    }
    b.inTier('mid', () => {
      for (const cx of [-1, 1]) for (const cz of [-1, 1]) b.cyl(0.24, 26.2, 'graniteWarm', { x: x + cx * 3.2, y0: 1.1, z: 21.6 + cz * 3.2, seg: 8 });
    });
  }
  // triple-arched porch
  b.at({ z: 25.5 }, () => {
    const arches = [{ x: -5.2, y: 0, w: 4.2, h: 7.6, arch: true, open: true }, { x: 0, y: 0, w: 4.8, h: 8.6, arch: true, open: true }, { x: 5.2, y: 0, w: 4.2, h: 7.6, arch: true, open: true }];
    b.wall(16.8, 10.5, 1.2, arches, stone);
    for (const a of arches) voussoirs(b, a.x, a.h - a.w / 2, a.w / 2, 0.6, trim, stone);
    b.box(17.4, 0.6, 1.5, trim, { y0: 10.5, z: -0.6 });
    b.at({ y: 11.1, z: 0 }, () => {
      b.extrude(tri(17.4, 5.2), 1.3, stone);
      gableTrim(b, trim, 17.4, 5.2, 0.1);
    });
    // engaged colonnettes between arches, with capitals
    for (const x of [-7.8, -2.6, 2.6, 7.8]) {
      b.cyl(0.4, 5.2, 'graniteWarm', { x, y0: 0.6, z: 0.3, seg: 12, tier: 'mid' });
      b.box(1.0, 0.6, 0.9, trim, { x, y0: 0, z: 0.3, tier: 'mid' });
      b.box(1.1, 0.55, 1.0, trim, { x, y0: 5.8, z: 0.3, tier: 'mid' });
    }
  });
  b.box(16, 0.3, 5, 'granite', { y0: 0, z: 23.2 });
  b.at({ z: 20.2 }, () => {
    const doors = [{ x: -5.2, y: 0.3, w: 2.4, h: 4.6, arch: true }, { x: 0, y: 0.3, w: 3.0, h: 5.4, arch: true }, { x: 5.2, y: 0.3, w: 2.4, h: 4.6, arch: true }];
    b.wall(17, 10, 0.6, doors, stone);
    b.glaze(doors, 'door', { recess: 0.2 });
    b.pane(circleShape(2.6), 'tc_rose', { y: 7.6, z: -0.3 });
  });
  b.box(16.8, 1.0, 4.6, roof, { y0: 10.5, z: 22.9 });
  // steps and paving before the porch (within the church's lot)
  for (let i = 0; i < 3; i++) b.box(17.6 - i * 0.6, 0.12 * (i + 1), 1.2 - i * 0.3, 'granite', { y0: 0, z: 26.7 - i * 0.3, tint: 0xe2ded6 });
  b.box(52, 0.1, 46, 'tc_pave', { y0: 0, z: 0, tier: 'base' });
  return { lod: { near: 130, mid: 800, cull: 3200 } };
}

/** The crossing tower: square, banded, a belfry stage with three deep arched openings per face
 * (twin lights on a colonnette set back inside each), chequered frieze, corbelled cornice, gabled
 * dormers at the foot of the pyramid roof, and four round corner turrets with arcaded lanterns. */
function tower(b, stone, trim, roof, WH) {
  const TS = 15, LS = 12, TB = WH + 29; // lower stage height, top of the tower walls (cross at ~64 m)
  b.box(TS - 1.6, TB - WH + 1, TS - 1.6, stone, { y0: WH - 1 });
  b.solid(TS, 42, TS, { y0: 0 });
  for (let k = 0; k < 4; k++) {
    b.at({ ry: (k * Math.PI) / 2 }, () => {
      // lower stage: plain banded wall
      b.at({ z: TS / 2, y: WH - 1 }, () => {
        // blind arcade: five recessed arches on colonnettes (real depth, stone back panels)
        const blind = [-5.2, -2.6, 0, 2.6, 5.2].map((x) => ({ x, y: 5.6, w: 1.9, h: 4.6, arch: true }));
        b.wall(TS, LS, 0.8, blind, stone);
        for (const hl of blind) {
          b.pane(archShape(hl.w, hl.h), stone, { x: hl.x, y: hl.y, z: -0.42 });
          b.aoShape('band', hl.w, hl.h, { x: hl.x, y: hl.y + hl.h / 2, z: -0.41, k: 0.45 });
          voussoirs(b, hl.x, hl.y + hl.h - hl.w / 2, hl.w / 2, 0.36, trim, stone, 0.06);
        }
        b.inTier('mid', () => {
          for (const x of [-6.5, -3.9, -1.3, 1.3, 3.9, 6.5]) {
            b.cyl(0.14, 3.4, 'graniteWarm', { x, y0: 5.6, z: 0.14, seg: 8 });
            b.box(0.42, 0.3, 0.36, trim, { x, y0: 9.0, z: 0.14 });
            b.box(0.38, 0.22, 0.34, trim, { x, y0: 5.4, z: 0.14 });
          }
        });
        b.box(TS + 0.2, 0.45, 0.25, trim, { y0: 4.5, z: 0.1, tier: 'mid' });
        b.box(TS + 0.2, 0.3, 0.3, trim, { y0: 5.1, z: 0.12, tier: 'mid' });
      });
      b.at({ z: TS / 2, y: WH - 1 + LS }, () => {
        const holes = [-4.6, 0, 4.6].map((x) => ({ x, y: 3.6, w: 2.7, h: 9.0, arch: true }));
        b.wall(TS, TB - WH + 1 - LS, 1.1, holes, stone);
        for (const hl of holes) {
          // the opening: dark void behind a stone screen of twin arched lights and an oculus
          b.pane(archShape(hl.w, hl.h), 'tc_void', { x: hl.x, y: hl.y, z: -1.05 });
          const scr = archShape(hl.w, hl.h);
          for (const sx of [-1, 1]) scr.holes.push(archPath(hl.x * 0 + sx * 0.66, 0.5, 0.98, 6.3));
          scr.holes.push(circlePath(0, 7.4, 0.42));
          b.extrude(scr, 0.25, stone, { x: hl.x, y: hl.y, z: -0.45, tier: 'mid', curveSegments: 10 });
          b.inTier('mid', () => {
            // louvre boards behind the twin lights (the bells hang behind them, not a black void)
            for (const sx of [-1, 1]) for (let y = 0.75; y < 6.25; y += 0.4) b.box(0.98, 0.05, 0.34, 'tc_louvre', { x: hl.x + sx * 0.66, y: hl.y + y, z: -0.86, rx: 0.72 });
          });
          b.cyl(0.15, 5.3, 'graniteWarm', { x: hl.x, y0: hl.y + 0.5, z: -0.12, seg: 8, tier: 'mid' });
          b.box(0.5, 0.35, 0.5, trim, { x: hl.x, y0: hl.y + 5.8, z: -0.12, tier: 'mid' });
          voussoirs(b, hl.x, hl.y + hl.h - hl.w / 2, hl.w / 2, 0.5, trim, stone);
          b.box(hl.w + 0.5, 0.3, 0.35, trim, { x: hl.x, y0: hl.y - 0.3, z: 0.12, tier: 'mid' });
        }
        for (const y of [2.2, 15.3]) b.box(TS + 0.3, 0.55, 0.3, trim, { y0: y, z: 0.12, tier: 'mid' });
        // chequered brownstone frieze, then a corbel table under the cornice
        b.inTier('mid', () => {
          for (let i = 0; i < 14; i++) for (let j = 0; j < 2; j++) if ((i + j) % 2 === 0) b.box(0.62, 0.62, 0.1, trim, { x: -TS / 2 + 1.05 + i * 0.99, y: 14.0 + j * 0.62, z: 0.05 });
          for (let i = 0; i < 16; i++) b.box(0.32, 0.45, 0.4, trim, { x: -TS / 2 + 0.8 + i * 0.89, y0: TB - WH + 1 - LS - 0.9, z: 0.2 });
        });
        b.box(TS + 0.9, 0.55, 0.85, trim, { y0: TB - WH + 1 - LS - 0.45, z: 0.3 });
      });
      // gabled dormer at the foot of the roof, an arched opening in its face
      b.at({ z: TS / 2 - 0.2, y: TB + 0.1 }, () => {
        b.box(4.2, 3.0, 2.6, stone, { y0: 0, z: -1.0 });
        b.pane(archShape(1.6, 2.4), 'tc_void', { y: 0.3, z: 0.31, tier: 'mid' });
        b.inTier('mid', () => {
          // louvres in the dormer light, between stone jambs that give the opening a reveal
          for (let y = 0.5; y < 1.9; y += 0.26) b.box(1.5, 0.05, 0.22, 'tc_louvre', { y, z: 0.38, rx: 0.72 });
          for (const sx of [-1, 1]) b.box(0.14, 1.6, 0.26, stone, { x: sx * 0.87, y0: 0.3, z: 0.42 });
        });
        voussoirs(b, 0, 2.7 - 0.8 + 0.3 - 0.3, 0.8, 0.32, trim, stone, 0.25);
        b.at({ y: 3.0, z: 0.3 }, () => {
          b.extrude(tri(4.4, 2.2), 2.9, stone);
          gableTrim(b, trim, 4.4, 2.2, 0.06);
        });
        b.gable(3.0, 4.8, 2.3, roof, { y0: 3.0, z: -1.25, ry: Math.PI / 2 });
      });
    });
  }
  // pyramid roof with hip rolls and an iron cross
  const RW = TS + 1.4, RH = 20.2;
  b.hip(RW, RW, RH, roof, { y0: TB + 0.4 });
  b.box(RW, 0.1, RW, 'tc_eave', { y0: TB + 0.32 }); // soffit
  b.at({ y: TB + 0.4 }, () => pyramidCourses(b, roof, RW, RH, 0.8));
  hipRolls(b, 0, TB + 0.4, 0, RW, RH);
  b.cyl(0.25, 2.5, 'iron', { y0: TB + RH + 0.2, seg: 6 });
  b.box(0.14, 2.0, 0.14, 'iron', { y0: TB + RH + 2.4, tier: 'mid' });
  b.box(1.1, 0.14, 0.14, 'iron', { y: TB + RH + 3.7, tier: 'mid' });
  // corner turrets: twelve-sided, banded, an arcaded open lantern, conical caps
  for (const sx of [-1, 1]) for (const sz of [-1, 1]) {
    const x = sx * (TS / 2), z = sz * (TS / 2), y0 = WH - 1 + LS, yL = TB + 1.2;
    const poly = { x, z, seg: 12, flat: true };
    b.cyl(2.0, yL - y0, stone, { ...poly, y0 });
    for (const y of [y0 + 2.2, y0 + 15.3]) b.cyl(2.12, 0.55, trim, { ...poly, y0: y, tier: 'mid' });
    b.cyl(2.25, 0.6, trim, { ...poly, y0: yL - 0.6 });
    b.cyl(1.35, 3.0, 'tc_void', { x, z, y0: yL, seg: 12, tier: 'mid' });
    // louvre boards closing each arch of the open lantern (not a black void between the shafts)
    b.inTier('mid', () => {
      for (let i = 0; i < 8; i++) {
        const ac = (i / 8) * Math.PI * 2 + Math.PI / 8;
        b.at({ x: x + Math.sin(ac) * 1.52, z: z + Math.cos(ac) * 1.52, ry: ac }, () => {
          for (let y = yL + 0.25; y < yL + 2.15; y += 0.3) b.box(1.08, 0.05, 0.3, 'tc_louvre', { y, rx: 0.72 });
        });
      }
    });
    b.inTier('mid', () => {
      for (let i = 0; i < 8; i++) {
        const a = (i / 8) * Math.PI * 2;
        b.cyl(0.12, 2.3, 'graniteWarm', { x: x + Math.sin(a) * 1.75, y0: yL, z: z + Math.cos(a) * 1.75, seg: 6 });
        const ac = a + Math.PI / 8;
        b.at({ x: x + Math.sin(ac) * 1.7, y: yL + 2.3, z: z + Math.cos(ac) * 1.7, ry: ac }, () => {
          const p = new THREE.Shape();
          p.moveTo(-0.68, 0).lineTo(-0.56, 0);
          p.absarc(0, 0, 0.56, Math.PI, 0, true);
          p.lineTo(0.68, 0).lineTo(0.68, 0.8).lineTo(-0.68, 0.8).lineTo(-0.68, 0);
          b.extrude(p, 0.3, trim, { y: -0.1, z: 0.15 });
        });
      }
    });
    b.cyl(2.3, 0.5, trim, { ...poly, y0: yL + 3.0 });
    b.cyl(2.45, 6.2, roof, { x, z, y0: yL + 3.5, r2: 0.06, seg: 16 });
    b.inTier('mid', () => {
      for (let i = 0; i < 8; i++) {
        const a = (i / 8) * Math.PI * 2;
        b.strut(new THREE.Vector3(x + Math.sin(a) * 2.45, yL + 3.5, z + Math.cos(a) * 2.45), new THREE.Vector3(x, yL + 9.7, z), 0.14, 'tc_ridge');
      }
      b.sphere(0.2, 'iron', { x, y: yL + 9.85, z, seg: 8, rings: 5 });
    });
  }
}

/** Rolled hip caps from the four corners of a pyramid (base width w at y0, rise h) to its apex. */
function hipRolls(b, x, y0, z, w, h) {
  b.inTier('mid', () => {
    const top = new THREE.Vector3(x, y0 + h, z), L = Math.hypot(w / Math.SQRT2, h);
    for (const [sx, sz] of [[-1, -1], [1, -1], [1, 1], [-1, 1]]) {
      const foot = new THREE.Vector3(x + (sx * w) / 2, y0, z + (sz * w) / 2);
      b.strut(foot, top, 0.42, 'tc_ridge');
      // terracotta cresting: a knob every metre up each hip, a hip-end knob at the eave
      const n = Math.floor(L / 1.0);
      for (let i = 1; i < n - 1; i++) {
        const p = foot.clone().lerp(top, i / n);
        b.add(CREST, 'tc_ridge', { x: p.x, y: p.y + 0.3, z: p.z, ry: Math.PI / 4, tier: 'near' });
      }
      b.sphere(0.32, 'tc_ridge', { x: foot.x, y: foot.y + 0.25, z: foot.z, seg: 8, rings: 5 });
    }
    // apex finial: a moulded terracotta knop under the iron
    b.lathe([[0.55, 0], [0.62, 0.25], [0.4, 0.5], [0.48, 0.8], [0.2, 1.1]], 'tc_ridge', { x, y: y0 + h - 0.5, z, seg: 10 });
  });
}
const CREST = new THREE.ConeGeometry(0.13, 0.5, 4);

/** Tile courses on a gable roof whose ridge runs along z (eaves at x = +-half, base y0, rise h):
 * every `step` up each slope a thin shadowed butt edge, running z0..z1 from span(y, x). zc shifts z. */
function gableCourses(b, roof, half, h, y0, span, zc = 0, step = 0.75) {
  const th = Math.atan2(h, half), L = Math.hypot(half, h);
  b.inTier('mid', () => {
    for (const s of [-1, 1]) {
      for (let d = step; d < L - step * 0.6; d += step) {
        const t = d / L, x = s * half * (1 - t), y = y0 + h * t;
        const [z0, z1] = span(y, x);
        if (z1 - z0 < 0.4) continue;
        b.box(0.14, 0.07, z1 - z0, roof, { x: x + s * Math.sin(th) * 0.035, y: y + Math.cos(th) * 0.035, z: zc + (z0 + z1) / 2, rz: -s * th, tint: 0x8c8c8c });
      }
    }
  });
}

/** Tile courses round a pyramid roof (base w at the local origin, rise h). */
function pyramidCourses(b, roof, w, h, step) {
  const th = Math.atan2(h, w / 2), L = Math.hypot(w / 2, h);
  b.inTier('mid', () => {
    for (let k = 0; k < 4; k++) {
      b.at({ ry: (k * Math.PI) / 2 }, () => {
        for (let d = step; d < L - step * 1.5; d += step) {
          const t = d / L, hw = (w / 2) * (1 - t);
          b.box(2 * hw, 0.07, 0.14, roof, { y: h * t + Math.cos(th) * 0.035, z: hw + Math.sin(th) * 0.035, rx: th, tint: 0x8c8c8c });
        }
      });
    }
  });
}

/** Boxed eave along a roof edge at (x, y, z) running `len` (along z, or along x with ry), overhang
 * `over`: a dark soffit closing the underside of the roof plane and a half-round gutter. */
function eave(b, x, y, z, len, over, ry) {
  b.at({ x, y, z, ry }, () => {
    const s = Math.sign(x * Math.cos(ry) - z * Math.sin(ry)) || 1;
    b.box(over, 0.08, len, 'tc_eave', { x: -s * over / 2, y0: -0.1 });
    b.cyl(0.13, len, 'tc_eave', { x: s * 0.06, y: -0.02, rx: Math.PI / 2, seg: 6, tier: 'mid' });
  });
}

/** Brownstone coping up both rakes of a gable (w wide, h high) on a front face at z = 0. */
function gableTrim(b, trim, w, h, z = 0.1) {
  const ang = Math.atan2(h, w / 2), l = Math.hypot(w / 2, h);
  for (const s of [-1, 1]) b.box(l + 0.4, 0.5, 0.5, trim, { x: (s * w) / 4, y: h / 2 + 0.1, z, rz: -s * ang, tier: 'mid' });
}

function tri(w, h) {
  const s = new THREE.Shape();
  s.moveTo(-w / 2, 0).lineTo(w / 2, 0).lineTo(0, h).lineTo(-w / 2, 0);
  return s;
}
function archShape(w, h) {
  const s = new THREE.Shape();
  const r = w / 2;
  s.moveTo(-r, 0).lineTo(r, 0).lineTo(r, h - r);
  s.absarc(0, h - r, r, 0, Math.PI, false);
  s.lineTo(-r, 0);
  return s;
}
function archPath(x, y, w, h) {
  const p = new THREE.Path();
  const r = w / 2;
  p.moveTo(x - r, y).lineTo(x + r, y).lineTo(x + r, y + h - r);
  p.absarc(x, y + h - r, r, 0, Math.PI, false);
  p.lineTo(x - r, y);
  return p;
}
function circlePath(x, y, r) {
  const p = new THREE.Path();
  p.absarc(x, y, r, 0, Math.PI * 2, false);
  return p;
}
function circleShape(r) {
  const s = new THREE.Shape();
  s.absarc(0, 0, r, 0, Math.PI * 2, false);
  return s;
}
/** Voussoir ring (semi-annulus) around an arch springing at (x, y) with radius r, ring width wd. */
export function arcRing(b, x, y, r, wd, mat, z = 0.1) {
  const s = new THREE.Shape();
  s.absarc(0, 0, r + wd, 0, Math.PI, false);
  s.lineTo(-r, 0);
  s.absarc(0, 0, r, Math.PI, 0, true);
  s.lineTo(r + wd, 0);
  b.extrude(s, 0.2, mat, { x, y, z: z + 0.1, tier: 'mid' });
}
/** Polychrome voussoirs: alternating brownstone and granite blocks round an arch (Richardsonian). */
function voussoirs(b, x, y, r, wd, trim, stone, z = 0.1) {
  const n = Math.max(7, Math.round((Math.PI * (r + wd / 2)) / 0.42) | 1);
  for (let i = 0; i < n; i++) {
    const a0 = (Math.PI * i) / n, a1 = (Math.PI * (i + 1)) / n;
    const s = new THREE.Shape();
    s.absarc(0, 0, r + wd, a0, a1, false);
    s.lineTo(Math.cos(a1) * r, Math.sin(a1) * r);
    s.absarc(0, 0, r, a1, a0, true);
    s.lineTo(Math.cos(a0) * (r + wd), Math.sin(a0) * (r + wd));
    b.extrude(s, 0.22, i % 2 ? stone : trim, { x, y, z: z + 0.12, tier: 'mid', curveSegments: 3 });
  }
}
