import { domeProfile } from './kit.js';

// Longfellow Bridge "salt and pepper shaker" towers: four granite towers on pier projections at the
// central span, standing beside the deck (built by the layout agent at def.deck = 9 m).
// Local frame: origin on the road centreline at mid-river, local -z = toward Cambridge.

export default function build(b, def) {
  const deck = def.deck ?? 9;
  const granite = b.lib.variant('granite', 'lf_granite', { flood: { color: 0xffe6c0, intensity: 1.1, y0: -2, y1: 30, top: 0.5 } });
  const X = 15.0; // tower centre offset from the road centreline (deck half width 12 + clearance)
  for (const sz of [-1, 1]) {
    for (const sx of [-1, 1]) {
      b.at({ x: sx * X, z: sz * 9 }, () => {
        // pier projection with cutwater rising from the river to deck level
        b.box(6.4, deck + 2.4, 6.4, granite, { y0: -3 });
        b.hip(6.4, 6.4, 0.01, granite, { y0: deck - 0.6 });
        b.ring(6.4, 6.4, [[0, 0], [0.35, 0.35], [0.35, 0.8], [0, 1.0]], granite, { y: deck - 0.6, out: true });
        b.solid(6.4, deck + 16, 6.4, { y0: -3 });
        // round shaft with bands and slit windows
        const y0 = deck + 0.4;
        b.cyl(2.55, 12.5, granite, { y0, seg: 24 });
        for (const [y, r] of [[y0 + 0.2, 2.75], [y0 + 5.6, 2.7], [y0 + 11.6, 2.85]]) b.cyl(r, 0.6, granite, { y0: y, seg: 24, tier: 'mid' });
        b.inTier('mid', () => {
          for (let i = 0; i < 4; i++) {
            const a = (i / 4) * Math.PI * 2 + Math.PI / 4;
            b.box(0.5, 2.6, 0.3, 'black', { x: Math.sin(a) * 2.5, y0: y0 + 7.4, z: Math.cos(a) * 2.5, ry: a });
            b.box(0.45, 1.6, 0.3, 'black', { x: Math.sin(a) * 2.5, y0: y0 + 2.4, z: Math.cos(a) * 2.5, ry: a });
          }
        });
        // the shaker cap: corbelled ring, bulb with perforations, finial
        const cy = y0 + 12.5;
        b.lathe([[2.55, cy], [3.0, cy + 0.6], [3.1, cy + 1.2], [2.6, cy + 1.4]], granite, { seg: 24 });
        b.lathe(domeProfile(2.6, 3.4, 10, 0.4), granite, { y: cy + 1.4, seg: 24 });
        b.inTier('near', () => {
          for (let i = 0; i < 8; i++) {
            const a = (i / 8) * Math.PI * 2;
            b.sphere(0.22, 'black', { x: Math.sin(a) * 2.25, y: cy + 2.6, z: Math.cos(a) * 2.25 });
          }
        });
        b.lathe([[0.5, cy + 4.7], [0.7, cy + 5.1], [0.35, cy + 5.8], [0.05, cy + 6.6]], granite, { seg: 12 });
      });
    }
  }
  return { lod: { near: 120, mid: 700, cull: 2000 } };
}
