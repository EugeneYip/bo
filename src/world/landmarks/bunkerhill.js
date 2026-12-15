import { domeProfile } from './kit.js';

// Bunker Hill Monument: 67 m granite obelisk on a stepped terrace, with the small domed lodge at its
// foot, a bronze statue on a pedestal and an iron fence. Local facade +z = south.

export default function build(b) {
  const granite = b.lib.variant('granite', 'bh_granite', { flood: { color: 0xfff0d8, intensity: 1.1, y0: 0, y1: 72, top: 0.55 } });
  // terrace
  b.ring(34, 34, [[0, 0], [0, 0.5], [-1.2, 0.5], [-1.2, 1.0], [-2.4, 1.0], [-2.4, 1.5]], granite, { out: true });
  b.solid(34, 1.5, 34);
  // obelisk: 9.3 m square base tapering to 4.7 m, pyramidion
  const y0 = 1.5;
  b.ring(11.6, 11.6, [[0, 0], [0, 0.8], [-0.4, 0.8], [-0.4, 1.4], [-1.15, 1.4]], granite, { y: y0, out: true });
  b.frustum({ x: 0, y: y0 + 1.4, z: 0, w: 9.3, d: 9.3 }, { x: 0, y: y0 + 62.2, z: 0, w: 4.7, d: 4.7 }, granite);
  b.hip(4.7, 4.7, 3.4, granite, { y0: y0 + 62.2 });
  b.solid(9.3, 66, 9.3, { y0 });
  // observation slits near the top + entrance door
  b.inTier('mid', () => {
    for (let k = 0; k < 4; k++) b.at({ ry: (k * Math.PI) / 2 }, () => b.box(0.5, 1.0, 0.1, 'black', { y0: y0 + 59.5, z: 2.38 + 0.02 }));
    b.box(1.4, 2.6, 0.12, 'woodDark', { y0: y0 + 1.4, z: 4.62 + 0.03 });
  });
  // the lodge (small granite exhibit building with a dome) in front
  b.at({ z: 13 }, () => {
    b.box(9, 7.5, 6.4, granite, { y0: 0 });
    b.solid(9, 9, 6.4, { y0: 0 });
    b.ring(9, 6.4, [[0, 0], [0.3, 0.3], [0.15, 0.5]], granite, { y: 7.5, out: true });
    b.cyl(2.2, 1.2, granite, { y0: 8.0, seg: 20 });
    b.lathe(domeProfile(2.3, 1.6, 8, 0.1), 'copper', { y: 9.2, seg: 20 });
    b.colonnade(4, -3, 3, 3.6, 1.5, 5.6, 0.25, granite, { order: 'doric', tier: 'mid' });
    b.box(7, 0.7, 1.0, granite, { y0: 7.1, z: 3.5, tier: 'mid' });
    b.quad(1.4, 2.6, 'door', { y: 2.8, z: 3.21, uvRect: [0, 0, 0.5, 1] });
  });
  // statue on a pedestal (stylised standing figure)
  b.at({ x: -9, y: 1.5, z: 9 }, () => {
    b.box(2.2, 3.0, 2.2, granite, { y0: 0 });
    b.cyl(0.45, 1.2, 'bronze', { y0: 3.0, r2: 0.35, seg: 10 });
    b.cyl(0.3, 0.9, 'bronze', { y0: 4.2, seg: 10 });
    b.sphere(0.24, 'bronze', { y: 5.3 });
    b.box(0.12, 1.0, 0.12, 'bronze', { x: 0.35, y0: 4.2, z: 0.25, rx: -0.6 });
  });
  // iron fence around the terrace
  b.inTier('near', () => {
    for (let k = 0; k < 4; k++) {
      b.at({ ry: (k * Math.PI) / 2 }, () => {
        for (let x = -14.2; x <= 14.2; x += 0.25) if (k !== 0 || Math.abs(x) > 5) b.box(0.03, 1.1, 0.03, 'iron', { x, y0: 1.5, z: 14.4 });
        for (const s of [-1, 1]) b.box(9.2, 0.05, 0.05, 'iron', { x: s * 9.6, y0: 2.5, z: 14.4 });
      });
    }
  });
  return { lod: { near: 120, mid: 800, cull: 5000 } };
}
