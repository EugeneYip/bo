import { domeProfile } from './kit.js';

// Massachusetts State House (Bulfinch, 1798) + 1917 marble wings, on a granite terrace over Beacon St.
// Local frame: facade faces +z (south, the Common). Footprint 96 x 42 m. Lantern/pinecone top ~ 50 m.

const T = 1.6; // terrace height

export default function build(b) {
  const L = b.lib;
  const brick = L.variant('brick', 'sh_brick', { flood: { color: 0xffd8a8, intensity: 1.1, y0: 0, y1: 24, top: 0.25 } });
  const white = L.variant('whitePaint', 'sh_white', { flood: { color: 0xffe6c0, intensity: 1.2, y0: 0, y1: 26, top: 0.3 } });
  const marble = L.variant('marble', 'sh_marble', { flood: { color: 0xffe2b8, intensity: 1.0, y0: 0, y1: 22, top: 0.2 } });
  const gold = L.variant('goldLeaf', 'sh_gold', { flood: { color: 0xffd78f, intensity: 1.5, y0: 26, y1: 50, top: 0.7 } });
  const granite = 'granite';
  const win = 'winSash';

  // ---------------------------------------------------------------- terrace + steps + fence
  b.ring(96, 42, [[0.25, 0], [0.25, T - 0.25], [0.45, T - 0.12], [0.45, T]], granite, { caps: 'top' });
  b.solid(96, T, 42);
  const steps = 8;
  for (let i = 0; i < steps; i++) {
    const y = (T / steps) * (i + 1);
    b.box(34, y, 0.36, granite, { x: 0, y0: 0, z: 21 + 0.36 * (steps - i) - 0.18 });
  }
  b.inTier('near', () => {
    // iron fence on the terrace edge, interrupted by the stairs
    for (const side of [-1, 1]) {
      const x0 = side * 17.5, x1 = side * 47.5;
      for (let x = Math.min(x0, x1); x <= Math.max(x0, x1); x += 0.22) b.box(0.035, 1.25, 0.035, 'iron', { x, y0: T, z: 20.9 });
      b.box(30, 0.06, 0.06, 'iron', { x: side * 32.5, y0: T + 1.12, z: 20.9 });
      b.box(30, 0.06, 0.06, 'iron', { x: side * 32.5, y0: T + 0.12, z: 20.9 });
      for (const gx of [x0, x1]) b.box(0.5, 1.7, 0.5, granite, { x: gx, y0: T, z: 20.9 });
    }
  });
  // lamp standards flanking the stair
  for (const side of [-1, 1]) {
    b.cyl(0.12, 4.2, 'iron', { x: side * 16.6, y0: T, z: 20.6, seg: 8, tier: 'mid' });
    b.sphere(0.35, 'lamp', { x: side * 16.6, y: T + 4.4, z: 20.6, tier: 'mid' });
  }

  // ---------------------------------------------------------------- Bulfinch block
  const FZ = 16; // side-bay facade plane
  const H = 18; // cornice height above terrace
  // massing behind the facades (keeps the silhouette solid from any angle)
  b.box(51.6, H, 27.6, brick, { y0: T, z: 2 });
  b.solid(52, H, 28, { y0: T, z: 2 });
  // side bays (x 15..26 each side): three window columns, three storeys
  for (const side of [-1, 1]) {
    b.at({ x: side * 20.5, y: T, z: FZ }, () => {
      const holes = [];
      for (const cx of [-3.4, 0, 3.4]) {
        holes.push({ x: cx, y: 1.2, w: 1.5, h: 3.2, arch: true });
        holes.push({ x: cx, y: 6.6, w: 1.6, h: 4.6 });
        holes.push({ x: cx, y: 13.2, w: 1.5, h: 2.6 });
      }
      b.wall(11, H, 0.6, holes, brick);
      b.glaze(holes, win, { trim: white, keystone: true });
      // white string courses + corner pilasters
      b.box(11.2, 0.35, 0.3, white, { y0: 5.6, z: 0.1, tier: 'mid' });
      b.box(11.2, 0.3, 0.25, white, { y0: 12.3, z: 0.1, tier: 'mid' });
      for (const px of [-5.3, 5.3]) b.box(0.7, H, 0.3, white, { x: px, y0: 0, z: 0.12, tier: 'mid' });
    });
    // side walls of the Bulfinch block (facing +-x), mostly hidden by the wings
    b.at({ x: side * 26, y: T, z: 2, ry: side * Math.PI / 2 }, () => {
      b.wall(27.6, H, 0.6, [], brick);
    });
  }
  // main cornice + balustrade around the block
  b.ring(52, 28, [[0, 0], [0.35, 0.3], [0.6, 0.6], [0.75, 0.95], [0.2, 1.05]], white, { y: T + H, z: 2 });
  for (const side of [-1, 1]) b.balustrade(10.6, 1.2, white, { x: side * 20.6, y0: T + H + 1.05, z: FZ + 0.15 });
  // low hipped slate roof
  b.hip(50, 26, 3.5, 'slate', { y0: T + H + 1.05, z: 2 });

  // ---------------------------------------------------------------- central pavilion: arcade + colonnade + pediment
  const PZ = 20; // arcade front
  const AH = 6.4; // arcade height
  b.at({ x: 0, y: T, z: PZ }, () => {
    const arches = [];
    for (let i = 0; i < 7; i++) arches.push({ x: -12 + i * 4, y: 0, w: 2.9, h: 5.1, arch: true, open: true });
    b.wall(30, AH, 0.9, arches, brick);
    // archivolts
    b.glaze(arches, win, { trim: white });
    for (const a of arches) b.box(3.3, 0.18, 0.3, white, { x: a.x, y0: 3.4, z: -0.1, tier: 'mid' });
  });
  // loggia: side walls, ceiling, floor and back wall with doors
  for (const side of [-1, 1]) b.box(0.9, AH, 4.2, brick, { x: side * 14.55, y0: T, z: PZ - 2.6 });
  b.box(28.2, 0.5, 4.4, white, { y0: T + AH - 0.5, z: PZ - 2.6 });
  b.box(30, 0.25, 4.6, granite, { y0: T, z: PZ - 2.5 });
  b.at({ x: 0, y: T, z: PZ - 4.7 }, () => {
    const doors = [];
    for (let i = 0; i < 7; i++) doors.push({ x: -12 + i * 4, y: 0.25, w: 1.6, h: 3.4, arch: true });
    b.wall(30, AH, 0.4, doors, brick);
    b.glaze(doors, 'door', { recess: 0.15 });
  });
  b.solid(30, AH, 4.8, { y0: T, z: PZ - 2.4 });
  // colonnade terrace + pavilion wall behind the columns
  b.box(30.6, 0.5, 5.6, white, { y0: T + AH, z: PZ - 2.3 });
  b.at({ x: 0, y: T + AH + 0.5, z: PZ - 4.6 }, () => {
    const holes = [];
    for (let i = 0; i < 7; i++) {
      holes.push({ x: -12 + i * 4, y: 0.6, w: 1.7, h: 5.2 });
      holes.push({ x: -12 + i * 4, y: 7.2, w: 1.5, h: 2.4 });
    }
    b.wall(30, H - AH - 0.5, 0.6, holes, brick);
    b.glaze(holes, win, { trim: white });
  });
  // the Corinthian colonnade: paired columns at the ends, singles between
  const colY = T + AH + 0.5;
  const colH = 9.4;
  const xs = [-14, -12.4, -8, -4, 0, 4, 8, 12.4, 14].concat([]);
  for (const x of xs) {
    b.box(1.5, 0.8, 1.5, white, { x, y0: colY, z: PZ - 0.9, tier: 'mid' });
    b.colonnade(1, x, x, PZ - 0.9, colY + 0.8, colH, 0.55, white, { order: 'corinthian' });
  }
  b.balustrade(26.5, 1.0, white, { y0: colY, z: PZ - 0.4 });
  // entablature
  const eY = colY + 0.8 + colH;
  b.box(31, 0.9, 5.4, white, { y0: eY, z: PZ - 2.4 });
  b.box(31.2, 0.75, 5.6, white, { y0: eY + 0.9, z: PZ - 2.35 });
  b.ring(31.6, 6, [[0, 0], [0.25, 0.25], [0.4, 0.5]], white, { y: eY + 1.65, z: PZ - 2.4 });
  // pediment with raking cornice
  const pY = eY + 2.15;
  b.gable(5.8, 32, 4.4, white, { y0: pY, z: PZ - 2.4, ry: Math.PI / 2 });
  b.at({ x: 0, y: pY, z: PZ + 0.55 }, () => {
    for (const side of [-1, 1]) {
      const len = Math.hypot(16, 4.4);
      b.box(len, 0.45, 0.7, white, { x: side * 8, y: 2.2, z: 0, rz: -side * Math.atan2(4.4, 16), tier: 'mid' });
    }
    // oculus in the tympanum
    b.cyl(0.9, 0.2, 'iron', { x: 0, y: 1.9, z: 0.05, rx: Math.PI / 2, seg: 20, tier: 'mid' });
    b.cyl(1.15, 0.15, white, { x: 0, y: 1.9, z: -0.02, rx: Math.PI / 2, seg: 20, tier: 'mid' });
  });

  // ---------------------------------------------------------------- attic, drum, gold dome, lantern
  const DZ = 2; // dome centre z
  const aY = T + H + 1.05;
  b.ring(23, 23, [[0, 0], [0, 3.4], [0.4, 3.6], [0.7, 4.0], [0.2, 4.2]], white, { y: aY, z: DZ });
  b.at({ x: 0, y: aY, z: DZ }, () => {
    // pilasters on the attic
    for (const s of [-1, 1]) for (const k of [-1, 1]) {
      b.box(1.0, 3.4, 0.3, white, { x: s * 9.5, y0: 0, z: k * 11.55, tier: 'mid' });
      b.box(0.3, 3.4, 1.0, white, { x: k * 11.55, y0: 0, z: s * 9.5, tier: 'mid' });
    }
  });
  const dY = aY + 4.2;
  // drum with blind oculi
  b.cyl(10.0, 2.6, white, { y0: dY, seg: 48 });
  b.lathe([[10.0, dY + 2.6], [10.35, dY + 2.75], [10.35, dY + 3.0], [9.9, dY + 3.1]], white, { seg: 48 });
  b.inTier('mid', () => {
    for (let i = 0; i < 16; i++) {
      const a = (i / 16) * Math.PI * 2;
      b.cyl(0.55, 0.12, 'iron', { x: Math.sin(a) * 10.02, y: dY + 1.3, z: DZ + Math.cos(a) * 10.02, rx: Math.PI / 2, ry: a, seg: 12 });
    }
  });
  const domeY = dY + 3.0;
  const R = 9.7, rise = 9.2;
  b.lathe(domeProfile(R, rise, 18, 1.7), gold, { x: 0, y: domeY, z: DZ, seg: 64 });
  // gilded ribs
  b.inTier('mid', () => {
    for (let i = 0; i < 16; i++) {
      const a = (i / 16) * Math.PI * 2;
      const prof = domeProfile(R + 0.08, rise + 0.08, 14, 1.7);
      b.lathe(prof, gold, { x: 0, y: domeY, z: DZ, seg: 1, phiStart: a - 0.012, phiLength: 0.024 });
    }
  });
  b.solid(20, domeY + rise - aY, 20, { y0: aY, z: DZ });
  // lantern
  const lY = domeY + rise - 0.2;
  b.cyl(2.9, 0.9, white, { x: 0, y0: lY, z: DZ, seg: 24 });
  b.at({ x: 0, y: lY + 0.9, z: DZ }, () => {
    for (let i = 0; i < 8; i++) {
      const a = (i / 8) * Math.PI * 2;
      b.colonnade(1, Math.sin(a) * 2.45, Math.sin(a) * 2.45, Math.cos(a) * 2.45, 0, 4.0, 0.2, white, { order: 'ionic', tier: 'mid' });
    }
    b.cyl(1.9, 4.0, 'lamp', { y0: 0, seg: 16, tier: 'base' });
    b.cyl(2.85, 0.6, white, { y0: 4.0, seg: 24 });
    b.lathe([[2.95, 4.6], [3.05, 4.8], [2.6, 5.0]], white, { seg: 24 });
    b.lathe(domeProfile(2.6, 2.0, 10, 0.25), gold, { y: 5.0, seg: 32 });
    // pinecone finial
    b.lathe([[0.3, 7.0], [0.55, 7.3], [0.75, 7.8], [0.7, 8.4], [0.45, 9.0], [0.15, 9.5], [0.02, 9.7]], gold, { seg: 16 });
    b.cyl(0.3, 0.6, gold, { y0: 6.95, seg: 12 });
  });

  // ---------------------------------------------------------------- 1917 marble wings
  for (const side of [-1, 1]) {
    const cx = side * 37;
    const wz = -0.5; // wing centre z
    const wd = 33; // depth
    const front = wz + wd / 2;
    b.box(21.6, H - 0.5, wd - 0.6, marble, { x: cx, y0: T, z: wz });
    b.solid(22, H, wd, { x: cx, y0: T, z: wz });
    b.at({ x: cx, y: T, z: front }, () => {
      const holes = [];
      for (const hx of [-8.2, -5.0, 5.0, 8.2]) {
        holes.push({ x: hx, y: 1.0, w: 1.5, h: 2.8 });
        holes.push({ x: hx, y: 6.0, w: 1.6, h: 4.2 });
        holes.push({ x: hx, y: 12.6, w: 1.5, h: 2.6 });
      }
      holes.push({ x: 0, y: 0, w: 2.4, h: 4.2, arch: true, door: true });
      b.wall(22, H - 0.5, 0.7, holes, marble);
      b.glaze(holes.filter((h) => !h.door), win, { trim: marble });
      b.glaze(holes.filter((h) => h.door), 'door', { recess: 0.3 });
      // rusticated base band and engaged Ionic portico
      b.box(22.2, 4.6, 0.25, marble, { y0: 0, z: 0.12, tier: 'mid' });
      for (let i = 0; i < 4; i++) b.colonnade(1, -3.6 + i * 2.4, -3.6 + i * 2.4, 0.55, 5.2, 11.0, 0.45, marble, { order: 'ionic' });
      b.box(9.4, 0.6, 1.2, marble, { y0: 4.6, z: 0.5, tier: 'mid' });
      b.box(9.6, 1.2, 1.3, marble, { y0: 16.2, z: 0.45, tier: 'mid' });
    });
    // outer side wall
    b.at({ x: cx + side * 11, y: T, z: wz, ry: side * Math.PI / 2 }, () => {
      const holes = [];
      for (const hz of [-11, -6.5, -2, 2.5, 7, 11.5]) {
        holes.push({ x: hz, y: 1.0, w: 1.5, h: 2.8 });
        holes.push({ x: hz, y: 6.0, w: 1.6, h: 4.2 });
        holes.push({ x: hz, y: 12.6, w: 1.5, h: 2.6 });
      }
      b.wall(wd, H - 0.5, 0.7, holes, marble);
      b.glaze(holes, win, { trim: marble });
    });
    b.ring(22, wd, [[0, 0], [0.3, 0.3], [0.55, 0.6], [0.15, 0.75]], marble, { x: cx, y: T + H - 0.5, z: wz });
    b.balustrade(21, 1.0, marble, { x: cx, y0: T + H + 0.25, z: front + 0.2 });
    b.box(21.4, 1.4, wd - 1, 'slate', { x: cx, y0: T + H + 0.2, z: wz });
  }

  // flags on the roof
  b.inTier('mid', () => {
    for (const fx of [-11, 11]) {
      b.cyl(0.07, 7, 'white', { x: fx, y0: aY + 4.2, z: DZ + 11, seg: 6 });
      b.sphere(0.14, gold, { x: fx, y: aY + 11.25, z: DZ + 11 });
    }
  });
  b.box(1.6, 1.0, 0.04, 'red', { x: -11 + 0.82, y: aY + 10.4, z: DZ + 11, tier: 'mid' });
  b.box(1.6, 1.0, 0.04, 'white', { x: 11 + 0.82, y: aY + 10.4, z: DZ + 11, tier: 'mid' });

  return { lod: { near: 140, mid: 900, cull: 5000 } };
}
