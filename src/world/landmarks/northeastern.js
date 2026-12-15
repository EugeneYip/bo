import * as THREE from 'three';
import { openingPath } from './kit.js';
import { carvedTextMaps } from './textures.js';
import { lampPost } from './lamps.js';
import { sashWindow, windowMaterials } from './glass.js';
import { hedge, bench, bollard, treePit } from './furniture.js';

// Northeastern University frontage on Huntington Ave: a long four-storey academic block in
// red-brown brick over a limestone base, with a limestone central pavilion that rises above the
// roofline. Each storey is treated differently: tall ground-floor windows with transoms in the
// rusticated limestone base, first-floor windows under limestone lintels with keystones, plain
// second-floor windows over a brick soldier course, and short attic windows on a limestone sill band,
// all with real steel sash frames; the end bays step forward with limestone quoins; a full cornice
// (frieze, modillions, corona) and a coped brick parapet crown it. The pavilion holds a recessed
// entrance portico behind square piers, three tall steel-sash window slots, and an
// attic with the university's name carved on a tablet under a moulded coping. A raised granite
// terrace with steps, brick planters, hedged beds and lanterns fronts the avenue.
// Local +z = Huntington (west), +x along it; footprint x +-33, z +-11.

const PY = 0.16; // walk paving top
const TY = 0.7; // terrace and portico floor
const FL = [1.35, 5.1, 8.85, 12.6]; // sill heights per storey

export default function build(b) {
  const L = b.lib;
  const flood = { color: 0xffe6c4, intensity: 0.8, y0: 0, y1: 23, top: 0.3 };
  // red face brick (photographed) with broad world-space variation so the repeat does not show
  // the photographed brick is an orange-tan with wide yellow mortar: each texel is regraded by its
  // own saturation, bricks to a deep red and mortar to a darker grey, so the wall averages the same
  // red-brown (~#94523d) up close as across the avenue, where its mip average carries the same
  // grade (the far field only relaxes the normal so it stops speckling)
  const brickGrade = {
    uniforms: { uNeuBrick: { value: new THREE.Vector3(1.04, 0.46, 0.354) }, uNeuMortar: { value: new THREE.Vector3(0.49, 0.52, 0.72) } },
    fragHead: 'uniform vec3 uNeuBrick;\nuniform vec3 uNeuMortar;\n',
    shaderKey: 'neubrick',
    onShader: (sh) => {
      sh.fragmentShader = sh.fragmentShader.replace('#include <map_fragment>', `#include <map_fragment>
      #ifdef USE_MAP
      {
        vec3 tx = sampledDiffuseColor.rgb;
        float mxv = max(tx.r, max(tx.g, tx.b)), mnv = min(tx.r, min(tx.g, tx.b));
        float mort = 1.0 - smoothstep(0.45, 0.62, (mxv - mnv) / max(mxv, 1e-4));
        diffuseColor.rgb *= mix(uNeuBrick, uNeuMortar, mort);
      }
      #endif`);
    },
  };
  const brick = L.define('neu_brick', { pbr: 'brick_4', arm: true, scale: 1.12, rgb: [1.0, 1.0, 1.0], normalScale: 1.1, grime: 0.22, macro: 0.2, far: { px: [18, 56], flat: 0.65 }, ...brickGrade });
  L.define('neu_brickDark', { pbr: 'brick_4', arm: true, scale: 1.12, rgb: [0.72, 0.7, 0.7], normalScale: 1.1, grime: 0.2, macro: 0.16, far: { px: [18, 56], flat: 0.65 }, ...brickGrade });
  const lime = L.define('neu_lime', { proc: 'stone', stone: 'neu', scale: 4.8, color: 0xffffff, rough: 0.9, grime: 0.14, soilY: 0, soilH: 2.5, splash: 0.5, splashH: 0.9, macro: 0.04, blockVar: 0.035, blockHue: 0.012, flood });
  // brick pavers: a fine pattern, so the few degrees between the facade and the avenue never read as skewed seams
  L.define('neu_pave', { pbr: 'short_bricks_floor', scale: 2.2, color: 0xc9a48c, rough: 0.9, macro: 0.18, grime: 0.1 });
  L.define('neu_hedge', { pbr: 'leafy_grass', scale: 1.4, color: 0x6f8a5c, rough: 0.95, macro: 0.3 });
  L.define('neu_bronze', { color: 0x3a3127, metal: 0.75, rough: 0.45, macro: 0.08, envBoost: 1.2 });
  L.define('neu_frame', { color: 0x2e2a25, metal: 0.4, rough: 0.5, macro: 0.03 });
  const t = carvedTextMaps(['NORTHEASTERN UNIVERSITY'], { w: 2048, h: 110, base: '#dcd5c6', ink: '#7d7567', fill: 0.92 });
  L.define('neu_name', { mapTex: t.map, normalTex: t.normalMap, normalScale: 2.2, uv: 'keep', color: 0xffffff, rough: 0.85, macro: 0.08, grime: 0.2, flood });
  windowMaterials(L);

  block(b, brick, lime);
  pavilion(b, lime);
  terrace(b, brick, lime);
  return { lod: { near: 110, mid: 700, cull: 3000 } };
}

/** Window openings of one facade run: per storey sizes and heads. */
function rows(w, cols, margin) {
  const step = (w - margin * 2) / cols, out = [];
  for (let c = 0; c < cols; c++) {
    const x = -w / 2 + margin + step * (c + 0.5);
    out.push({ x, y: FL[0], w: 1.9, h: 2.95, st: 0 });
    out.push({ x, y: FL[1], w: 1.7, h: 2.55, st: 1 });
    out.push({ x, y: FL[2], w: 1.7, h: 2.4, st: 2 });
    out.push({ x, y: FL[3], w: 1.55, h: 1.75, st: 3 });
  }
  return out;
}

/** Glaze and dress one facade run's openings (storey by storey). */
function dress(b, holes, lime, near = true) {
  for (const hl of holes) {
    sashWindow(b, hl, openingPath, { recess: 0.38, cols: hl.st === 3 ? 2 : 3, rows: hl.st === 0 ? 3 : 2, frame: 'neu_frame', fw: 0.07, aoTop: 0.45, tier: near ? 'mid' : 'near' });
    b.inTier('mid', () => {
      b.box(hl.w + 0.3, 0.14, 0.24, 'neu_lime', { x: hl.x, y0: hl.y - 0.14, z: 0.08 }); // sill
      if (hl.st === 0) b.box(hl.w + 0.1, 0.12, 0.06, 'neu_frame', { x: hl.x, y0: hl.y + hl.h * 0.7, z: -0.2 }); // transom
      if (hl.st === 1) {
        b.box(hl.w + 0.5, 0.42, 0.12, lime, { x: hl.x, y0: hl.y + hl.h, z: 0.05 }); // lintel
        const k = new THREE.Shape();
        k.moveTo(-0.16, 0).lineTo(0.16, 0).lineTo(0.22, 0.56).lineTo(-0.22, 0.56).lineTo(-0.16, 0);
        b.extrude(k, 0.18, lime, { x: hl.x, y: hl.y + hl.h - 0.08, z: 0.14 });
      }
      if (hl.st === 2) b.box(hl.w + 0.36, 0.3, 0.06, 'neu_brickDark', { x: hl.x, y0: hl.y + hl.h, z: 0.03 }); // soldier course
    });
  }
}

/** Main block: x +-31, z -10.5..3.5, 17.2 m (four storeys, cornice and parapet). */
function block(b, brick, lime) {
  const X = 31, ZF = 3.5, ZB = -10.5, H = 17.2, T = 0.5, RF = H - 1.3;
  const zc = (ZF + ZB) / 2;
  b.box(X * 2 - 1, RF, ZF - ZB - 1, brick, { y0: 0, z: zc });
  b.solid(X * 2, H, ZF - ZB, { y0: 0, z: zc });
  b.box(X * 2 - 1, 0.25, ZF - ZB - 1, 'concrete', { y0: RF, z: zc, tint: 0x8e8e8c });
  // avenue front either side of the pavilion: centre run plus a projecting end bay with quoins
  for (const s of [-1, 1]) {
    const w = X - 8.6, cx = s * (8.6 + w / 2);
    const endW = 4.6, runW = w - endW;
    const rx = s * (8.6 + runW / 2), ex = s * (8.6 + runW + endW / 2);
    b.at({ x: rx, z: ZF }, () => {
      const holes = rows(runW, 5, 0.6);
      b.wall(runW, RF, T, holes, brick);
      dress(b, holes, lime);
      piers(b, brick, runW, 5, 0.6, RF);
      // limestone-faced ground storey (the brick starts above the band course)
      b.at({ y: 1.3, z: 0.12 }, () => b.wall(runW, 3.25, 0.12, holes.filter((h) => h.st === 0).map((h) => ({ ...h, y: h.y - 1.3 })), lime));
    });
    b.at({ x: ex, z: ZF + 0.35 }, () => {
      const holes = rows(endW, 1, 0.4).map((h) => ({ ...h, w: h.w + 0.5 }));
      b.wall(endW, RF, T + 0.35, holes, brick);
      dress(b, holes, lime);
      b.at({ y: 1.3, z: 0.12 }, () => b.wall(endW, 3.25, 0.12, holes.filter((h) => h.st === 0).map((h) => ({ ...h, y: h.y - 1.3 })), lime));
      b.box(endW + 0.32, 1.3, 0.26, lime, { y0: 0, z: 0.08 });
      b.box(endW + 0.32, 0.36, 0.26, lime, { y0: 4.55, z: 0.08 });
      b.box(endW + 0.24, 0.22, 0.22, lime, { y0: 12.3, z: 0.06 });
      // limestone quoins up both corners of the end bay
      b.inTier('mid', () => {
        for (let y = 4.9, i = 0; y < RF - 0.6; y += 0.62, i++) {
          for (const sd of [-1, 1]) b.box(i % 2 ? 0.55 : 0.85, 0.5, 0.1, lime, { x: sd * (endW / 2 - (i % 2 ? 0.275 : 0.425)), y0: y, z: 0.04 });
        }
      });
    });
    void cx;
  }
  // short ends and the Forsyth St back (simpler, fewer details)
  for (const s of [-1, 1]) {
    b.at({ x: s * X, z: zc, ry: (s * Math.PI) / 2 }, () => {
      const holes = rows(ZF - ZB - 1, 3, 1.2);
      b.wall(ZF - ZB - 1, RF, T, holes, brick);
      b.glaze(holes, 'winSteel', { recess: 0.28, litRatio: 0.4, trim: lime, lintel: false, paneTier: 'mid' });
    });
  }
  b.at({ z: ZB, ry: Math.PI }, () => {
    const holes = rows(X * 2, 14, 1.2);
    b.wall(X * 2, RF, T, holes, brick);
    b.glaze(holes, 'winSteel', { recess: 0.28, litRatio: 0.35, trim: lime, lintel: false, blinds: false, paneTier: 'mid' });
  });
  // rusticated limestone base storey and a sill band under the attic windows
  const course = (y0, h, p) => {
    for (const s of [-1, 1]) {
      b.box(X + p - 8.6, h, p + 0.1, lime, { x: s * (8.6 + (X + p - 8.6) / 2), y0, z: ZF + (p - 0.1) / 2 });
      b.box(p + 0.1, h, ZF - ZB + p * 2, lime, { x: s * (X + (p - 0.1) / 2), y0, z: zc });
    }
    b.box(X * 2 + p * 2, h, p + 0.1, lime, { y0, z: ZB - (p - 0.1) / 2 });
  };
  course(0, 1.3, 0.16);
  course(4.55, 0.36, 0.16);
  course(12.3, 0.22, 0.12);
  // full cornice: frieze band, modillions, corona, then a coped brick parapet
  b.ring(X * 2, ZF - ZB, [[0, 0], [0.12, 0.0], [0.12, 0.6], [0.2, 0.68], [0.24, 0.78]], lime, { y: RF - 0.9, z: zc, caps: 'none', out: true });
  b.ring(X * 2, ZF - ZB, [[0.24, 0], [1.05, 0.06], [1.05, 0.42], [1.15, 0.5], [1.15, 0.6], [0, 0.66]], lime, { y: RF - 0.12, z: zc, out: true });
  b.inTier('near', () => {
    for (const s of [-1, 1]) for (let x = 9.2; x < X; x += 0.9) b.box(0.22, 0.24, 0.8, lime, { x: s * x, y0: RF - 0.36, z: ZF + 0.62 });
  });
  b.ring(X * 2 - 0.2, ZF - ZB - 0.2, [[0, 0], [0, 0.85]], brick, { y: RF + 0.54, z: zc, caps: 'none' });
  b.ring(X * 2 - 0.2, ZF - ZB - 0.2, [[-0.35, 0], [0.12, 0], [0.12, 0.16], [-0.35, 0.2]], lime, { y: RF + 1.39, z: zc, out: true });
  // rooftop penthouse and plant
  b.inTier('mid', () => {
    b.box(11, 3.0, 6.5, brick, { x: -19, y0: RF + 0.25, z: -4.5 });
    b.box(11.4, 0.3, 6.9, lime, { x: -19, y0: RF + 3.25, z: -4.5 });
    b.box(8, 2.2, 5, 'concrete', { x: 20, y0: RF + 0.25, z: -5.5, tint: 0x9a9894 });
    for (const x of [17.5, 20, 22.5]) b.cyl(0.8, 0.5, 'steelDark', { x, y0: RF + 2.45, z: -5.5, seg: 12 });
  });
}

/** Shallow brick piers between the window columns (vertical rhythm of the facade). */
function piers(b, brick, w, cols, margin, top) {
  const step = (w - margin * 2) / cols;
  b.inTier('mid', () => {
    for (let c = 0; c <= cols; c++) {
      const x = -w / 2 + margin + step * c;
      b.box(0.62, top - 0.9 - 4.91, 0.12, brick, { x, y0: 4.91, z: 0.06 });
    }
  });
}

/** Central pavilion: x +-8.6, z -6..7, 21.5 m. Recessed portico (floor TY, 8.6 m high) behind piers. */
function pavilion(b, lime) {
  const PX = 8.6, PF = 7, PB = -6, PH = 21.5, PW = 3.8, PT = 8.6;
  // mass behind the entrance wall, and over the portico
  b.box(PX * 2 - 0.8, PT, PW - 0.4 - PB, lime, { y0: 0, z: (PW - 0.4 + PB) / 2 });
  b.solid(PX * 2, PH, PW - PB, { y0: 0, z: (PW + PB) / 2 });
  b.box(PX * 2 - 0.2, PH - PT, PF - 0.6 - PB, lime, { y0: PT, z: (PF - 0.6 + PB) / 2 });
  // antae: solid limestone ends of the portico
  for (const s of [-1, 1]) {
    b.box(1.6, PT, PF - PW + 0.4, lime, { x: s * (PX - 0.8), y0: 0, z: (PF + PW - 0.4) / 2 });
    b.solid(1.6, PT, PF - PW, { x: s * (PX - 0.8), y0: 0, z: (PF + PW) / 2 });
    b.box(1.8, 0.5, 0.2, lime, { x: s * (PX - 0.8), y0: PT - 0.9, z: PF + 0.08, tier: 'mid' });
  }
  // portico floor, ceiling and the four square piers
  b.box(PX * 2 - 3.2, TY, PF - PW, 'neu_pave', { y0: 0, z: (PF + PW) / 2 });
  b.box(PX * 2 - 3.2, 0.35, PF - PW, lime, { y0: PT - 0.35, z: (PF + PW) / 2, tint: 0xd8d1c2 });
  for (const x of [-4.5, -1.5, 1.5, 4.5]) {
    b.box(1.0, PT - TY - 0.5, 1.0, lime, { x, y0: TY + 0.25, z: PF - 0.5 });
    b.box(1.2, 0.25, 1.2, lime, { x, y0: TY, z: PF - 0.5, tint: 0xd8d1c2 });
    b.box(1.25, 0.3, 1.25, lime, { x, y0: PT - 0.3 - 0.25, z: PF - 0.5, tier: 'mid' });
    b.solid(1.0, PT, 1.0, { x, y0: 0, z: PF - 0.5 });
    b.aoShape('blob', 2.0, 2.0, { x, y: TY + 0.01, z: PF - 0.5, rx: -Math.PI / 2, k: 0.35 });
  }
  // glazed entrance wall: three doors with transoms, tall windows over
  b.at({ z: PW, y: TY }, () => {
    const doors = [-4.5, 0, 4.5].map((x) => ({ x, y: 0, w: 2.4, h: 3.0, door: true }));
    const wins = [-4.5, 0, 4.5].map((x) => ({ x, y: 3.5, w: 2.4, h: 3.6 }));
    b.wall(PX * 2 - 3.2, PT - TY, 0.4, [...doors, ...wins], lime);
    b.glaze(doors, 'door', { recess: 0.25 });
    for (const hl of wins) sashWindow(b, hl, openingPath, { recess: 0.25, cols: 4, rows: 2, frame: 'neu_frame', fw: 0.07 });
    b.inTier('mid', () => {
      for (const x of [-4.5, 0, 4.5]) b.box(2.6, 0.22, 0.14, 'neu_bronze', { x, y0: 3.05, z: 0.07 });
    });
    b.aoStrip(PX * 2 - 3.2, 1.6, { y: PT - TY, z: 0.02, k: 0.5 });
  });
  // upper front: three tall steel-sash window slots, fins between
  b.at({ z: PF, y: PT }, () => {
    const hU = PH - PT, slots = [-4.2, 0, 4.2];
    const holes = slots.map((x) => ({ x, y: 1.4, w: 2.2, h: hU - 5.6 }));
    b.wall(PX * 2, hU, 0.6, holes, lime);
    for (const hl of holes) sashWindow(b, hl, openingPath, { recess: 0.42, cols: 3, rows: 3, frame: 'neu_frame', fw: 0.07, aoTop: 0.5 });
    b.inTier('mid', () => {
      // cast bronze spandrels at the two floor lines inside each slot: a framed panel with a raised
      // fielded centre and a sunk lozenge, set just proud of the glazing, a shadow line under it
      for (const hl of holes) {
        for (const k of [1, 2]) {
          const y = hl.y + (hl.h * k) / 3 - 0.45, w = hl.w - 0.08;
          b.box(w, 0.9, 0.08, 'neu_bronze', { x: hl.x, y0: y, z: -0.34 });
          b.box(w, 0.07, 0.12, 'neu_frame', { x: hl.x, y0: y, z: -0.32 });
          b.box(w, 0.07, 0.12, 'neu_frame', { x: hl.x, y0: y + 0.83, z: -0.32 });
          b.box(w - 0.5, 0.5, 0.06, 'neu_bronze', { x: hl.x, y0: y + 0.2, z: -0.28, tint: 0xb8a890 });
          b.box(0.32, 0.32, 0.04, 'neu_frame', { x: hl.x, y: y + 0.45, z: -0.24, rz: Math.PI / 4 });
        }
      }
      for (const x of [-6.3, -2.1, 2.1, 6.3]) {
        b.box(0.55, hU - 4.9, 0.3, lime, { x, y0: 0.7, z: 0.15 });
        // moulded base and a block capital with a necking: the fins read as stripped pilasters
        b.box(0.78, 0.32, 0.42, lime, { x, y0: 0.7, z: 0.21 });
        b.box(0.7, 0.12, 0.38, lime, { x, y0: hU - 4.55, z: 0.19, tint: 0xe6e0d4 });
        b.box(0.86, 0.34, 0.48, lime, { x, y0: hU - 4.43, z: 0.24 });
      }
      // rusticated quoins up the pavilion corners
      for (let y = 0.5, i = 0; y < hU - 2.6; y += 0.62, i++) {
        for (const sd of [-1, 1]) b.box(i % 2 ? 0.7 : 1.05, 0.52, 0.1, lime, { x: sd * (8.6 - (i % 2 ? 0.35 : 0.525)), y0: y, z: 0.05 });
      }
      // dentil course under the crowning cornice
      for (let x = -8.45; x <= 8.45; x += 0.3) b.box(0.15, 0.12, 0.14, lime, { x, y0: hU - 2.29, z: 0.07 });
    });
    b.box(PX * 2 + 0.3, 0.4, 0.35, lime, { y0: 0, z: 0.17 }); // band over the portico
    // attic: carved name on a framed tablet
    b.box(13.2, 1.55, 0.16, lime, { y0: hU - 4.0, z: 0.08, tint: 0xf2ede3 });
    b.quad(12.6, 1.0, 'neu_name', { y: hU - 3.22, z: 0.165, tier: 'mid' });
    b.box(13.6, 0.16, 0.26, lime, { y0: hU - 2.45, z: 0.13, tier: 'mid' });
    b.box(13.6, 0.16, 0.26, lime, { y0: hU - 4.16, z: 0.13, tier: 'mid' });
  });
  // crowning cornice and a moulded parapet (one piece, raised centre)
  b.ring(PX * 2, PF - PB, [[0, 0], [0.14, 0.04], [0.14, 0.5], [0.45, 0.62], [0.55, 0.78], [0.55, 0.92], [0, 1.0]], lime, { y: PH - 2.2, z: (PF + PB) / 2, out: true });
  b.ring(PX * 2, PF - PB, [[0, 0], [0.1, 0], [0.1, 0.24], [-0.25, 0.3]], lime, { y: PH - 0.22, z: (PF + PB) / 2, caps: 'none', out: true });
  const par = new THREE.Shape();
  par.moveTo(-PX, 0).lineTo(PX, 0).lineTo(PX, 0.9).lineTo(4.6, 0.9).lineTo(4.2, 1.7).lineTo(-4.2, 1.7).lineTo(-4.6, 0.9).lineTo(-PX, 0.9).lineTo(-PX, 0);
  b.extrude(par, 0.6, lime, { y: PH - 0.25, z: PF - 0.05 });
  b.box(PX * 2 + 0.2, 0.14, 0.75, lime, { y0: PH + 0.65, z: PF - 0.35, tint: 0xf3eee4 });
  b.box(8.7, 0.18, 0.8, lime, { y0: PH + 1.45, z: PF - 0.35, tint: 0xf3eee4 });
  b.aoStrip(PX * 2, 1.2, { y: PH - 2.2, z: PF + 0.02, k: 0.3 });
}

/** Avenue frontage: granite walk, raised terrace and steps before the portico, hedged planters. */
function terrace(b, brick, lime) {
  b.box(66, PY, 7.5, 'neu_pave', { y0: 0, z: 7.25 });
  b.inTier('mid', () => {
    b.box(66, 0.02, 0.6, 'graniteDark', { y0: PY, z: 10.6 });
    for (const x of [-21, 21]) b.box(0.5, 0.02, 4.3, 'graniteDark', { x, y0: PY, z: 8.75 });
  });
  // terrace x +-12 from the pavilion to the steps; three steps down to the walk
  const SR = 0.45, ZS = 11 - 3 * SR;
  b.box(24, TY, ZS - 7, 'neu_pave', { y0: 0, z: (ZS + 7) / 2 });
  b.solid(24, TY, ZS - 7, { y0: 0, z: (ZS + 7) / 2 });
  for (let i = 0; i < 3; i++) {
    const h = PY + ((TY - PY) * (i + 1)) / 4;
    const z = 11 - (i + 0.5) * SR;
    b.box(24, h, SR + 0.02, 'granite', { y0: 0, z, tint: 0xe2ded6 });
    b.solid(24, h, SR, { y0: 0, z });
  }
  b.box(24.1, 0.06, 0.12, 'graniteDark', { y0: TY - 0.03, z: ZS - 0.06, tier: 'mid' });
  for (const s of [-1, 1]) {
    // brick planters on the terrace flanks, hedged
    b.box(3.2, 0.75, 2.6, brick, { x: s * 10.4, y0: TY, z: 8.3 });
    b.box(3.4, 0.1, 2.8, lime, { x: s * 10.4, y0: TY + 0.75, z: 8.3, tier: 'mid' });
    hedge(b, s * 10.4, TY + 0.78, 8.3, 2.7, 0.75, 2.1);
    b.solid(3.2, 1.6, 2.6, { x: s * 10.4, y0: 0, z: 8.3 });
    // hedged beds along the wings, granite kerbs
    b.box(18.4, 0.42, 3.0, lime, { x: s * 21.7, y0: 0, z: 5.1 });
    hedge(b, s * 21.7, 0.38, 5.1, 17.8, 0.9, 2.5);
    b.solid(18.4, 1.25, 3.0, { x: s * 21.7, y0: 0, z: 5.1 });
    for (const x of [16, 27]) bench(b, s * x, PY, 7.75);
    for (const x of [13.6, 19.6, 25.4]) bollard(b, s * x, PY, 10.45);
    treePit(b, s * 31, PY, 8.6, 1.5);
    lampPost(b, s * 12.6, PY, 10.0);
  }
}

