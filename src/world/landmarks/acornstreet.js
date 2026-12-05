// Acorn Street dressing: a narrow cobbled lane between rows of Federal brick row houses — tinted
// brick, black shutters, coloured doors with stoops, window boxes, dormered slate roofs and gas
// lamps. Lane runs along local x at z = 0.

const LANE = 2.4; // half width incl. brick sidewalk strips

export default function build(b) {
  const L = b.lib;
  L.define('ac_flower', { color: 0xc8324a, rough: 0.9 });
  L.define('ac_leaf', { color: 0x3f6a2e, rough: 0.9 });
  const doors = [0x1b2f4f, 0x6a1a1a, 0x1f3d2a, 0x111111, 0x2d2d5a];
  // cobbled lane + brick sidewalks
  b.box(76, 0.08, LANE * 2, 'cobble', { y0: 0.0 });
  for (const s of [-1, 1]) b.box(76, 0.14, 0.9, 'brickOld', { y0: 0, z: s * (LANE - 0.45) });
  for (const s of [-1, 1]) {
    let x = -37;
    let i = 0;
    while (x < 35) {
      const w = 5 + b.rand() * 1.2;
      const floors = 3 + (b.rand() < 0.5 ? 1 : 0);
      house(b, x + w / 2, s, w, floors, doors[(i + (s > 0 ? 2 : 0)) % doors.length], i);
      x += w;
      i++;
    }
    b.solid(74, 15, 12, { z: s * (LANE + 6) });
  }
  // gas lamps
  b.inTier('mid', () => {
    for (let x = -30; x <= 30; x += 15) {
      const z = (x / 15) % 2 ? LANE - 0.5 : -LANE + 0.5;
      b.cyl(0.07, 3.2, 'iron', { x, y0: 0, z, seg: 6 });
      b.cyl(0.22, 0.6, 'lamp', { x, y0: 3.2, z, r2: 0.3, seg: 6 });
      b.cyl(0.36, 0.3, 'iron', { x, y0: 3.8, z, r2: 0.05, seg: 6 });
    }
  });
  return { lod: { near: 110, mid: 600, cull: 1600 } };
}

function house(b, cx, s, w, floors, doorColor, i) {
  const D = 12, fh = 3.3, h = floors * fh + 0.8;
  const tint = [0xffffff, 0xf2e2da, 0xe8d2c4, 0xfff0e6][i % 4];
  b.at({ x: cx, z: s * (LANE + D / 2), ry: s > 0 ? Math.PI : 0 }, () => {
    b.box(w - 0.05, h, D - 0.4, 'brickOld', { y0: 0, tint });
    b.at({ z: D / 2 }, () => {
      const holes = [{ x: -w / 2 + 1.1, y: 0.9, w: 1.0, h: 2.3, door: true }];
      for (const x of [0.15, 1.55]) holes.push({ x: x - 0.4, y: 1.4, w: 0.95, h: 1.8 });
      for (let f = 1; f < floors; f++) for (const x of [-1.5, 0, 1.5]) holes.push({ x, y: 1.0 + f * fh, w: 0.95, h: f === 1 ? 2.1 : 1.8 });
      b.wall(w, h, 0.3, holes, 'brickOld', { tint });
      b.glaze(holes.filter((o) => !o.door), 'winSash', { trim: 'granite', litRatio: 0.55 });
      b.quad(1.0, 2.3, 'door', { x: holes[0].x, y: 2.05, z: -0.15, uvRect: [0, 0, 0.5, 1], tint: doorColor });
      // stoop, lintel, fanlight
      b.box(1.6, 0.3, 0.8, 'granite', { x: holes[0].x, y0: 0, z: 0.4 });
      b.box(1.6, 0.3, 0.5, 'granite', { x: holes[0].x, y0: 0.3, z: 0.25 });
      b.box(1.4, 0.25, 0.15, 'granite', { x: holes[0].x, y0: 3.2, z: 0.08 });
      b.inTier('near', () => {
        for (const hl of holes) {
          if (hl.door) continue;
          for (const d of [-1, 1]) b.box(0.45, hl.h, 0.06, 'black', { x: hl.x + d * (hl.w / 2 + 0.25), y0: hl.y, z: 0.05 });
          if (hl.y > 3 && hl.y < 6) {
            b.box(hl.w + 0.1, 0.25, 0.3, 'woodDark', { x: hl.x, y0: hl.y - 0.3, z: 0.18 });
            b.box(hl.w, 0.22, 0.25, i % 2 ? 'ac_flower' : 'ac_leaf', { x: hl.x, y0: hl.y - 0.06, z: 0.18 });
          }
        }
      });
      b.box(w + 0.02, 0.35, 0.3, 'whitePaint', { y0: h - 0.4, z: 0.1 });
    });
    // slate roof with a dormer
    b.gable(w + 0.02, D, 3.2, 'slate', { y0: h, ry: 0, z: 0 });
    b.inTier('mid', () => {
      b.at({ y: h + 0.4, z: D / 2 - 1.8 }, () => {
        b.box(1.5, 1.5, 1.6, 'whitePaint', { y0: 0 });
        b.gable(1.7, 1.8, 0.6, 'slate', { y0: 1.5, ry: Math.PI / 2 });
        b.quad(0.9, 1.0, 'winSash', { y: 0.8, z: 0.82, uvRect: [0, 0, 0.5, 1] });
      });
      if (i % 2 === 0) b.box(0.9, 1.6, 0.9, 'brickOld', { x: w / 2 - 0.5, y0: h + 1.6, z: -2, tint });
    });
  });
}
