import * as THREE from 'three';

// Northeastern University frontage on Huntington Ave: a long four-storey academic block in
// red-brown brick over a limestone base, with a limestone central pavilion that rises above the roofline.
// The pavilion holds a recessed two-storey entrance portico behind square piers, three tall
// window slots with bronze spandrels above, and a stepped parapet with a blank tablet (no
// lettering). A raised granite terrace with steps, brick planters and hedged beds fronts the
// avenue. Local +z = Huntington (west), +x along it; footprint x +-33, z +-11.

const PY = 0.16; // walk paving top
const TY = 0.7; // terrace and portico floor

export default function build(b) {
  const L = b.lib;
  const brick = L.variant('brickPale', 'neu_brick', { rgb: [1.62, 1.4, 1.04], grime: 0.18, macro: 0.16 });
  const lime = L.variant('limestone', 'neu_lime', { color: 0xe7e0d0, grime: 0.24, soilY: 0, soilH: 2.5, flood: { color: 0xffe6c4, intensity: 0.8, y0: 0, y1: 23, top: 0.3 } });
  L.define('neu_pave', { pbr: 'granite_tile_04', scale: 2.6, color: 0xcfcac2, rough: 0.86, macro: 0.15, grime: 0.12 });
  L.define('neu_hedge', { pbr: 'leafy_grass', scale: 1.4, color: 0x6f8a5c, rough: 0.95, macro: 0.3 });
  L.define('neu_bronze', { color: 0x3a3127, metal: 0.75, rough: 0.45, macro: 0.08, envBoost: 1.2 });

  block(b, brick, lime);
  pavilion(b, lime);
  terrace(b, brick, lime);
  return { lod: { near: 110, mid: 700, cull: 3000 } };
}

/** Main block: x +-31, z -10.5..3.5, 17.2 m (four storeys and a parapet). */
function block(b, brick, lime) {
  const X = 31, ZF = 3.5, ZB = -10.5, H = 17.2, T = 0.5, RF = H - 1.3;
  const zc = (ZF + ZB) / 2;
  b.box(X * 2 - 1, RF, ZF - ZB - 1, brick, { y0: 0, z: zc });
  b.solid(X * 2, H, ZF - ZB, { y0: 0, z: zc });
  b.box(X * 2 - 1, 0.25, ZF - ZB - 1, 'concrete', { y0: RF, z: zc, tint: 0x8e8e8c });
  const rows = (w, cols, margin) => {
    const step = (w - margin * 2) / cols, out = [];
    for (let c = 0; c < cols; c++) {
      const x = -w / 2 + margin + step * (c + 0.5);
      out.push({ x, y: 1.35, w: 1.8, h: 2.9 });
      for (let r = 1; r < 4; r++) out.push({ x, y: 1.35 + 3.75 * r, w: 1.7, h: 2.45 });
    }
    return out;
  };
  // avenue front either side of the pavilion
  for (const s of [-1, 1]) {
    const w = X - 8.6, cx = s * (8.6 + w / 2);
    b.at({ x: cx, z: ZF }, () => {
      const holes = rows(w, 6, 0.9);
      b.wall(w, H, T, holes, brick);
      b.glaze(holes, 'winSteel', { recess: 0.28, aoTop: 0.45, litRatio: 0.45, trim: lime, lintel: false });
      piers(b, brick, w, 6, 0.9, H);
      b.aoStrip(w, 1.0, { y: RF - 0.2, z: 0.02, k: 0.35 });
    });
  }
  // short ends and the Forsyth St back
  for (const s of [-1, 1]) {
    b.at({ x: s * X, z: zc, ry: (s * Math.PI) / 2 }, () => {
      const holes = rows(ZF - ZB - 1, 3, 1.2);
      b.wall(ZF - ZB - 1, H, T, holes, brick);
      b.glaze(holes, 'winSteel', { recess: 0.28, litRatio: 0.4, trim: lime, lintel: false, paneTier: 'mid' });
    });
  }
  b.at({ z: ZB, ry: Math.PI }, () => {
    const holes = rows(X * 2, 14, 1.2);
    b.wall(X * 2, H, T, holes, brick);
    b.glaze(holes, 'winSteel', { recess: 0.28, litRatio: 0.35, trim: lime, lintel: false, blinds: false, paneTier: 'mid' });
  });
  // limestone water table and string course (stopping at the pavilion), cornice band and coping
  const course = (y0, h, p) => {
    for (const s of [-1, 1]) {
      b.box(X + p - 8.6, h, p + 0.1, lime, { x: s * (8.6 + (X + p - 8.6) / 2), y0, z: ZF + (p - 0.1) / 2 });
      b.box(p + 0.1, h, ZF - ZB + p * 2, lime, { x: s * (X + (p - 0.1) / 2), y0, z: zc });
    }
    b.box(X * 2 + p * 2, h, p + 0.1, lime, { y0, z: ZB - (p - 0.1) / 2 });
  };
  course(0, 1.3, 0.16);
  course(4.55, 0.36, 0.16);
  b.ring(X * 2, ZF - ZB, [[0, 0], [0.12, 0.05], [0.12, 0.55], [0.26, 0.7], [0.26, 0.9], [0, 0.95]], lime, { y: RF - 0.55, z: zc });
  b.ring(X * 2, ZF - ZB, [[0, 0], [0.12, 0], [0.12, 0.22], [-0.25, 0.3]], lime, { y: H - 0.22, z: zc, caps: 'none' });
  // rooftop penthouse and plant
  b.inTier('mid', () => {
    b.box(11, 3.0, 6.5, brick, { x: -19, y0: RF + 0.25, z: -4.5 });
    b.box(11.4, 0.3, 6.9, lime, { x: -19, y0: RF + 3.25, z: -4.5 });
    b.box(8, 2.2, 5, 'concrete', { x: 20, y0: RF + 0.25, z: -5.5, tint: 0x9a9894 });
    for (const x of [17.5, 20, 22.5]) b.cyl(0.8, 0.5, 'steelDark', { x, y0: RF + 2.45, z: -5.5, seg: 12 });
  });
}

/** Shallow brick piers between the window columns (vertical rhythm of the facade). */
function piers(b, brick, w, cols, margin, H) {
  const step = (w - margin * 2) / cols;
  b.inTier('mid', () => {
    for (let c = 0; c <= cols; c++) {
      const x = -w / 2 + margin + step * c;
      b.box(0.62, H - 1.3 - 1.3 - 0.6, 0.12, brick, { x, y0: 1.3, z: 0.06 });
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
    const holes = [-4.5, 0, 4.5].flatMap((x) => [
      { x, y: 0, w: 2.4, h: 3.0, door: true },
      { x, y: 3.5, w: 2.4, h: 3.6 },
    ]);
    b.wall(PX * 2 - 3.2, PT - TY, 0.4, holes, lime);
    b.glaze(holes.filter((h) => h.door), 'door', { recess: 0.25 });
    b.glaze(holes.filter((h) => !h.door), 'winSteel', { recess: 0.25, litRatio: 0.9, blinds: false });
    b.inTier('mid', () => {
      for (const x of [-4.5, 0, 4.5]) b.box(2.6, 0.22, 0.14, 'neu_bronze', { x, y0: 3.05, z: 0.07 });
    });
    b.aoStrip(PX * 2 - 3.2, 1.6, { y: PT - TY, z: 0.02, k: 0.5 });
  });
  // upper front: blank tablet, three tall window slots with bronze spandrels, fins between
  b.at({ z: PF, y: PT }, () => {
    const hU = PH - PT, slots = [-4.2, 0, 4.2];
    const holes = slots.map((x) => ({ x, y: 2.3, w: 2.2, h: hU - 5.0 }));
    b.wall(PX * 2, hU, 0.6, holes, lime);
    b.glaze(holes, 'winSteel', { recess: 0.4, aoTop: 0.5, litRatio: 0.5, blinds: false });
    b.inTier('mid', () => {
      for (const x of slots) {
        for (const y of [3.4 + 0.15, 7.15]) b.box(2.2, 0.75, 0.05, 'neu_bronze', { x, y0: y, z: -0.34 });
        b.box(0.12, hU - 5.0, 0.05, 'neu_bronze', { x, y0: 2.3, z: -0.33 });
      }
      for (const x of [-6.3, -2.1, 2.1, 6.3]) b.box(0.55, hU - 3.6, 0.3, lime, { x, y0: 1.6, z: 0.15 });
      b.box(9.6, 1.1, 0.14, lime, { y0: 0.45, z: 0.07, tint: 0xf2ede3 }); // blank tablet
      b.box(10.0, 0.14, 0.22, lime, { y0: 1.55, z: 0.11 });
    });
    b.box(PX * 2 + 0.3, 0.4, 0.35, lime, { y0: 0, z: 0.17 }); // band over the portico
  });
  // coping, stepped parapet on the front
  b.ring(PX * 2, PF - PB, [[0, 0], [0.14, 0.04], [0.14, 0.5], [0, 0.55]], lime, { y: PH - 2.2, z: (PF + PB) / 2 });
  b.ring(PX * 2, PF - PB, [[0, 0], [0.12, 0], [0.12, 0.22], [-0.25, 0.3]], lime, { y: PH - 0.22, z: (PF + PB) / 2, caps: 'none' });
  b.box(8.4, 1.3, 0.9, lime, { y0: PH, z: PF - 0.45 });
  b.box(4.0, 0.9, 0.9, lime, { y0: PH + 1.3, z: PF - 0.45 });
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
    b.box(2.8, 0.7, 2.2, 'neu_hedge', { x: s * 10.4, y0: TY + 0.8, z: 8.3, tier: 'mid' });
    b.solid(3.2, 1.6, 2.6, { x: s * 10.4, y0: 0, z: 8.3 });
    // hedged beds along the wings, granite kerbs
    b.box(18.4, 0.42, 3.0, lime, { x: s * 21.7, y0: 0, z: 5.1 });
    b.box(18.0, 0.85, 2.6, 'neu_hedge', { x: s * 21.7, y0: 0.4, z: 5.1, tier: 'mid' });
    b.solid(18.4, 1.25, 3.0, { x: s * 21.7, y0: 0, z: 5.1 });
    for (const x of [16, 27]) bench(b, s * x, 7.2);
    lantern(b, s * 12.6, 10.0);
  }
}

function bench(b, x, z) {
  b.inTier('mid', () => {
    b.box(2.2, 0.08, 0.6, 'woodDark', { x, y0: PY + 0.42, z });
    b.box(2.2, 0.5, 0.08, 'woodDark', { x, y0: PY + 0.5, z: z - 0.3 });
    for (const sx of [-0.9, 0.9]) b.box(0.08, 0.42, 0.55, 'iron', { x: x + sx, y0: PY, z });
  });
  b.solid(2.2, 0.9, 0.7, { x, y0: 0, z });
}

function lantern(b, x, z) {
  b.inTier('mid', () => {
    b.box(0.45, 0.4, 0.45, 'iron', { x, y0: PY, z });
    b.cyl(0.08, 3.8, 'iron', { x, y0: PY + 0.4, z, seg: 8 });
    b.box(0.4, 0.6, 0.4, 'lamp', { x, y0: PY + 4.2, z });
    b.add(new THREE.ConeGeometry(0.34, 0.4, 4), 'iron', { x, y: PY + 5.0, z, ry: Math.PI / 4 });
  });
  b.solid(0.4, 4.4, 0.4, { x, y0: 0, z });
}
