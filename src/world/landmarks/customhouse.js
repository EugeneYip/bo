import { clockFace } from './textures.js';

// Custom House Tower: Greek Revival granite base (cruciform, Doric porticos) with the 1915 clock
// tower (clock stage, observation colonnade, pyramidal cap). Top ~151 m. Local facade +z = south.

export default function build(b) {
  const L = b.lib;
  const granite = L.variant('granite', 'ch_granite', { flood: { color: 0xfff1d8, intensity: 0.95, y0: 0, y1: 150, top: 0.75 } });
  const copper = L.variant('copper', 'ch_copper', { flood: { color: 0xe8fff2, intensity: 0.8, y0: 110, y1: 152, top: 0.7 } });
  const clock = clockFace({ face: '#f3ecd9', ring: '#b8913e', hours: 5, minutes: 47 });
  L.define('ch_clock', { mapTex: clock.map, emissiveMap: clock.emissiveMap, emissive: 0xffffff, emIntensity: 1.8, emDay: 0.0, rough: 0.5, uv: 'keep', ao: false });

  // ---------------------------------------------------------------- podium + cruciform base
  b.ring(44, 44, [[0, 0], [0, 1.1], [0.3, 1.3], [0, 1.5]], granite, { out: true });
  b.solid(44, 1.5, 44);
  const B = 30, BH = 17;
  b.box(B, BH, B, granite, { y0: 1.5 });
  b.solid(B, BH + 4, B, { y0: 1.5 });
  // walls with tall windows on each face between the porticos
  for (let k = 0; k < 4; k++) {
    b.at({ ry: (k * Math.PI) / 2 }, () => {
      b.at({ z: B / 2 + 0.01, y: 1.5 }, () => {
        const holes = [];
        for (const x of [-12, -9, 9, 12]) {
          holes.push({ x, y: 2, w: 1.6, h: 4.4 });
          holes.push({ x, y: 9.5, w: 1.6, h: 4.4 });
        }
        b.wall(B, BH, 0.5, holes, granite);
        b.glaze(holes, 'winSashDark', { trim: granite });
      });
      // portico: 6 monolithic Doric columns, entablature and pediment
      const pz = B / 2 + 5.5;
      b.box(20, 1.2, 7, granite, { y0: 1.5, z: B / 2 + 3.2 });
      b.colonnade(6, -8.5, 8.5, pz - 0.6, 2.7, 12.6, 0.78, granite, { order: 'doric' });
      b.box(20.4, 2.4, 7.6, granite, { y0: 15.3, z: B / 2 + 3.3 });
      b.ring(20.8, 7.8, [[0, 0], [0.3, 0.4], [0.4, 0.7]], granite, { y: 17.7, z: B / 2 + 3.3, out: true });
      b.gable(7.8, 21.4, 3.6, granite, { y0: 18.4, z: B / 2 + 3.3, ry: Math.PI / 2 });
      b.collider(0, 8, B / 2 + 3.2, 10, 8, 3.6);
      // steps
      for (let i = 0; i < 3; i++) b.box(16, 0.4 * (i + 1), 0.45, granite, { y0: 0, z: B / 2 + 7.4 - i * 0.45 + 0.9 });
    });
  }
  b.ring(B, B, [[0, 0], [0.5, 0.6], [0.8, 1.2], [0.2, 1.4]], granite, { y: 1.5 + BH, out: true });
  // low roof terraces with balustrade around the tower base
  b.box(B - 1, 2.5, B - 1, granite, { y0: 1.5 + BH + 1.4 });

  // ---------------------------------------------------------------- tower shaft
  const TW = 15.5;
  const y0 = 21;
  const yTop = 96;
  b.box(TW - 0.8, yTop - y0, TW - 0.8, granite, { y0 });
  b.solid(TW, 152 - y0, TW, { y0 });
  for (let k = 0; k < 4; k++) {
    b.at({ ry: (k * Math.PI) / 2, z: 0 }, () => {
      b.at({ z: TW / 2, y: y0 }, () => {
        const holes = [];
        const floors = 21;
        for (let f = 0; f < floors; f++) for (const x of [-4.2, -1.4, 1.4, 4.2]) holes.push({ x, y: 1.6 + f * 3.5, w: 1.5, h: 2.3 });
        b.wall(TW, yTop - y0, 0.6, holes, granite);
        b.glaze(holes, 'winOffice', { recess: 0.3, litRatio: 0.45 });
        // vertical piers between window bays + corner piers
        b.inTier('mid', () => {
          for (const x of [-5.8, -2.8, 0, 2.8, 5.8]) b.box(x === 0 ? 0.7 : 0.5, yTop - y0, 0.35, granite, { x, y0: 0, z: 0.15 });
          for (const x of [-7.4, 7.4]) b.box(0.9, yTop - y0, 0.6, granite, { x, y0: 0, z: 0.1 });
        });
      });
    });
  }
  // ---------------------------------------------------------------- clock stage
  const cy = yTop;
  b.ring(TW, TW, [[0.3, 0], [0.9, 0.8], [0.9, 1.4], [0.6, 1.6]], granite, { y: cy, out: true });
  b.box(TW + 1.0, 12.5, TW + 1.0, granite, { y0: cy + 1.6 });
  for (let k = 0; k < 4; k++) {
    b.at({ ry: (k * Math.PI) / 2 }, () => {
      b.cyl(3.55, 0.35, granite, { y: cy + 7.6, z: TW / 2 + 0.55, rx: Math.PI / 2, seg: 32, tier: 'mid' });
      b.quad(6.6, 6.6, 'ch_clock', { y: cy + 7.6, z: TW / 2 + 0.74 });
      // corner pilasters with eagle-ish blocks
      for (const x of [-7.6, 7.6]) b.box(1.2, 12.5, 0.4, granite, { x, y0: cy + 1.6, z: TW / 2 + 0.6, tier: 'mid' });
    });
  }
  b.ring(TW + 1, TW + 1, [[0, 0], [0.6, 0.5], [1.0, 1.0], [0.3, 1.2]], granite, { y: cy + 14.1, out: true });
  // observation deck colonnade
  const oy = cy + 15.3;
  b.box(TW - 1.5, 7.5, TW - 1.5, 'glassDark', { y0: oy });
  for (let k = 0; k < 4; k++) {
    b.at({ ry: (k * Math.PI) / 2 }, () => {
      b.colonnade(5, -6.4, 6.4, TW / 2 - 0.2, oy, 7.0, 0.32, granite, { order: 'ionic', fluted: false });
      b.balustrade(TW, 1.0, granite, { y0: oy, z: TW / 2 + 0.4 });
    });
  }
  b.ring(TW + 0.6, TW + 0.6, [[0, 0], [0.4, 0.4], [0.6, 0.9]], granite, { y: oy + 7.0, out: true });
  // urns on the corners
  for (const sx of [-1, 1]) for (const sz of [-1, 1]) b.lathe([[0.5, 0], [0.7, 0.6], [0.5, 1.4], [0.25, 1.7], [0.05, 2.0]], granite, { x: sx * 7.6, y: oy + 7.9, z: sz * 7.6, seg: 10, tier: 'mid' });
  // ---------------------------------------------------------------- pyramid cap + finial
  const py = oy + 7.9;
  b.hip(TW - 0.6, TW - 0.6, 26, copper, { y0: py });
  b.cyl(0.9, 1.6, copper, { y0: py + 25.2, seg: 12 });
  b.lathe([[0.7, py + 26.8], [1.0, py + 27.6], [0.6, py + 28.6], [0.12, py + 30.5], [0.05, py + 33]], 'gold', { seg: 12 });
  b.sphere(0.35, 'lampRed', { y: py + 33.2, tier: 'base' });
  return { lod: { near: 150, mid: 800, cull: 5000 } };
}
