import { arcRing } from './trinitychurch.js';

// Boston Public Library (McKim building): Italian Renaissance palazzo in pink granite — rusticated
// ground floor with three arched entrances, a continuous arcade of 13 tall arched windows, deep
// cornice and a low red-tile hip roof with copper cresting. Local facade +z = east onto Copley Sq.

export default function build(b) {
  const L = b.lib;
  const stone = L.variant('graniteWarm', 'bpl_stone', { flood: { color: 0xffe0bc, intensity: 0.9, y0: 0, y1: 24, top: 0.35 } });
  const W = 70, D = 64, H = 21;
  b.ring(W + 2, D + 2, [[0, 0], [0, 1.0], [0.3, 1.2]], 'granite', { out: true });
  b.box(W - 1, H, D - 1, stone, { y0: 1.2 });
  b.solid(W, H + 6, D, { y0: 0 });
  const bays = (w, n) => Array.from({ length: n }, (_, i) => -w / 2 + (w / n) * (i + 0.5));
  const facade = (w, n, front) => {
    const xs = bays(w - 6, n);
    const lower = xs.map((x, i) => (front && i >= Math.floor(n / 2) - 1 && i <= Math.floor(n / 2) + 1 ? { x, y: 0.4, w: 3.0, h: 6.4, arch: true, door: true } : { x, y: 2.6, w: 1.5, h: 2.6 }));
    const upper = xs.map((x) => ({ x, y: 10.0, w: 3.3, h: 8.4, arch: true }));
    b.wall(w, H, 0.8, [...lower, ...upper], stone);
    b.glaze(lower.filter((h) => !h.door), 'winSashDark', { trim: stone, recess: 0.4 });
    b.glaze(lower.filter((h) => h.door), 'door', { recess: 0.6 });
    b.glaze(upper, 'winFan', { recess: 0.55 });
    for (const hl of upper) arcRing(b, hl.x, hl.y + hl.h - hl.w / 2, hl.w / 2, 0.35, stone, 0.0);
    for (const hl of lower.filter((h) => h.door)) arcRing(b, hl.x, hl.y + hl.h - hl.w / 2, hl.w / 2, 0.6, stone, 0.0);
    // rustication grooves on the ground floor
    b.inTier('mid', () => {
      for (let y = 0.9; y < 8.6; y += 0.95) b.box(w + 0.05, 0.08, 0.1, 'graniteDark', { y0: y, z: 0.02 });
    });
    // sill course under the arcade, medallions between arches, frieze and cornice
    b.box(w + 0.3, 0.7, 0.5, stone, { y0: 8.9, z: 0.2 });
    b.inTier('mid', () => {
      for (let i = 0; i < xs.length - 1; i++) b.cyl(0.55, 0.15, stone, { x: (xs[i] + xs[i + 1]) / 2, y: 18.2, z: 0.1, rx: Math.PI / 2, seg: 14 });
      for (const hl of upper) b.box(3.0, 1.0, 0.18, stone, { x: hl.x, y0: 9.6, z: 0.12 });
    });
    b.box(w + 0.3, 1.4, 0.25, stone, { y0: 19.2, z: 0.1 });
  };
  for (const [w, n, ry, off, front] of [[W, 13, 0, D / 2, true], [W, 13, Math.PI, D / 2, false], [D, 11, Math.PI / 2, W / 2, false], [D, 11, -Math.PI / 2, W / 2, false]]) {
    b.at({ ry }, () => b.at({ z: off, y: 1.2 }, () => facade(w, n, front)));
  }
  // deep cornice and the low tile roof with copper cresting
  b.ring(W, D, [[0, 0], [0.4, 0.4], [0.9, 0.9], [1.5, 1.6], [1.5, 1.9], [0.3, 2.0]], stone, { y: H + 1.2, out: true });
  b.hip(W + 1.6, D + 1.6, 6.5, 'clayTile', { y0: H + 3.2, ridge: W - D + 2 });
  b.box(W - D + 3, 0.6, 0.4, 'copper', { y0: H + 9.6, tier: 'mid' });
  // entrance plaza: steps, lanterns, pedestals with seated bronze figures
  for (let i = 0; i < 4; i++) b.box(28, 0.3 * (i + 1), 0.45, 'granite', { y0: 0, z: D / 2 + 1 + (4 - i) * 0.45 });
  for (const s of [-1, 1]) {
    b.box(3, 2.4, 4, 'granite', { x: s * 17, y0: 0, z: D / 2 + 4 });
    b.box(1.6, 1.4, 1.8, 'bronze', { x: s * 17, y0: 2.4, z: D / 2 + 4 });
    b.sphere(0.45, 'bronze', { x: s * 17, y: 4.3, z: D / 2 + 4.1 });
    b.cyl(0.12, 4.5, 'iron', { x: s * 5.4, y0: 1.2, z: D / 2 + 0.9, seg: 8, tier: 'mid' });
    b.box(0.6, 0.9, 0.6, 'lamp', { x: s * 5.4, y0: 5.6, z: D / 2 + 0.9, tier: 'mid' });
  }
  return { lod: { near: 120, mid: 700, cull: 2600 } };
}
