// Long Wharf: granite-faced pier running out into the harbor with a four-storey granite warehouse
// block (slate roof, dormers) near the city end, bollards, lamps and an open harbor pavilion at
// the far end. Local +z = city end, -z = seaward. Deck top at y = 0.25.

const DECK = 0.25;

export default function build(b) {
  const L = b.lib;
  const granite = L.variant('granite', 'lw_granite', { flood: { color: 0xffe8c8, intensity: 0.8, y0: 0, y1: 22, top: 0.3 } });
  const W = 36, D = 150;
  // pier body + paving
  b.box(W, 4.2, D, 'graniteDark', { y0: DECK - 4.2 });
  b.box(W - 0.6, 0.06, D - 0.6, 'cobble', { y0: DECK - 0.02 });
  b.solid(W, 4.2, D, { y0: DECK - 4.2 });
  // warehouse block
  const WX = -8.5, WW = 15, WL = 60, WZ = 38, H = 16;
  b.box(WW - 1.8, H, WL - 1.8, granite, { x: WX, y0: DECK, z: WZ });
  b.solid(WW, H + 5, WL, { x: WX, y0: DECK, z: WZ });
  for (const [ry, len, off] of [[Math.PI / 2, WL, WW / 2], [-Math.PI / 2, WL, WW / 2], [0, WW, WL / 2], [Math.PI, WW, WL / 2]]) {
    b.at({ x: WX, y: DECK, z: WZ, ry }, () => b.at({ z: off }, () => {
      const nb = Math.round(len / 3.6);
      const holes = [];
      for (let i = 0; i < nb; i++) {
        const x = -len / 2 + (i + 0.5) * (len / nb);
        holes.push({ x, y: 0.4, w: 2.2, h: 3.2, g: 1 });
        for (let r = 0; r < 3; r++) holes.push({ x, y: 5 + r * 3.6, w: 1.3, h: 2.2 });
      }
      b.wall(len, H, 0.5, holes, granite);
      b.glaze(holes.filter((h) => h.g), 'winModern', { recess: 0.25, litRatio: 0.85 });
      b.glaze(holes.filter((h) => !h.g), 'winSashDark', { trim: granite, litRatio: 0.5 });
      b.inTier('mid', () => {
        for (let i = 0; i < nb; i += 2) b.box(3.0, 0.1, 1.2, ['awnGreen', 'awnNavy'][(i / 2) % 2], { x: -len / 2 + (i + 0.5) * (len / nb), y: 3.8, z: 0.6, rx: 0.3 });
      });
    }));
  }
  b.ring(WW, WL, [[0, 0], [0.3, 0.3], [0.45, 0.6]], granite, { x: WX, y: DECK + H, z: WZ, out: true });
  b.gable(WL + 0.6, WW + 1.0, 4.6, 'slate', { x: WX, y0: DECK + H + 0.5, z: WZ, ry: Math.PI / 2 });
  b.inTier('mid', () => {
    for (let i = 0; i < 9; i++) for (const s of [-1, 1]) {
      b.at({ x: WX + s * 3.6, y: DECK + H + 1.4, z: WZ - 26 + i * 6.5, ry: (s * Math.PI) / 2 }, () => {
        b.box(1.8, 1.8, 1.8, 'slate', { y0: 0, z: -0.4 });
        b.quad(1.0, 1.2, 'winSash', { y: 0.9, z: 0.52, uvRect: [0, 0, 0.5, 1] });
      });
    }
    for (const z of [WZ - 20, WZ, WZ + 20]) b.box(1.4, 3, 2.8, 'brick', { x: WX, y0: DECK + H + 3, z });
  });
  // bollards and lamps along the edges
  b.inTier('mid', () => {
    for (let z = -70; z <= 70; z += 7) for (const s of [-1, 1]) b.cyl(0.25, 0.7, 'iron', { x: s * (W / 2 - 0.7), y0: DECK, z, seg: 8 });
    for (let z = -66; z <= 70; z += 17) {
      b.cyl(0.08, 4.6, 'iron', { x: 8, y0: DECK, z, seg: 6 });
      b.sphere(0.3, 'lamp', { x: 8, y: DECK + 4.8, z });
    }
  });
  // harbor pavilion at the seaward end
  b.at({ z: -62 }, () => {
    for (const x of [-6, 6]) for (const z of [-4, 4]) b.cyl(0.3, 4.5, 'iron', { x, y0: DECK, z, seg: 10 });
    b.box(14, 0.5, 10, 'woodDark', { y0: DECK + 4.5 });
    b.hip(15, 11, 2.6, 'copper', { y0: DECK + 5.0 });
    b.inTier('mid', () => {
      for (const x of [-4, 0, 4]) b.box(2.4, 0.5, 0.6, 'wood', { x, y0: DECK + 0.4 });
    });
  });
  // ferry float
  b.box(12, 0.8, 6, 'woodDark', { x: 10, y0: -1.3, z: -78 });
  b.box(2.2, 0.15, 7, 'steel', { x: 10, y: -0.6, z: -73, rx: 0.2 });
  return { lod: { near: 130, mid: 800, cull: 2600 } };
}
