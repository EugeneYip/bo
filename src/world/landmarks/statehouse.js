import * as THREE from 'three';
import { domeProfile } from './kit.js';

// Massachusetts State House (Bulfinch, 1798) + 1917 marble wings, on a granite terrace over Beacon St.
// Local frame: facade faces +z (south, the Common). Footprint 96 x 42 m. Lantern/pinecone top ~ 50 m.

const T = 1.6; // terrace height

export default function build(b) {
  const L = b.lib;
  const brick = L.variant('brick', 'sh_brick', { flood: { color: 0xffd8a8, intensity: 1.1, y0: 0, y1: 24, top: 0.25 } });
  const white = L.variant('whitePaint', 'sh_white', { flood: { color: 0xffe6c0, intensity: 1.2, y0: 0, y1: 26, top: 0.3 } });
  const marble = L.variant('marble', 'sh_marble', { flood: { color: 0xffe2b8, intensity: 1.0, y0: 0, y1: 22, top: 0.2 } });
  const gold = L.variant('goldSmooth', 'sh_gold', { flood: { color: 0xffd78f, intensity: 1.5, y0: 26, y1: 56, top: 0.7 } });
  // loggia interior: warm bounce light off the granite floor (constant faint emissive)
  L.variant('sh_brick', 'sh_loggia', { emissive: 0x4a2c1c, emIntensity: 1, emDay: 1 });
  L.variant('sh_white', 'sh_loggiaCeil', { emissive: 0x5a5040, emIntensity: 1, emDay: 1 });
  L.define('sh_fanLit', { win: 'fan', emDay: 0.75 });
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
      const spear = new THREE.ConeGeometry(0.05, 0.2, 4).translate(0, 0.1, 0);
      for (let x = Math.min(x0, x1) + 0.3; x <= Math.max(x0, x1) - 0.3; x += 0.17) {
        b.box(0.05, 1.3, 0.05, 'iron', { x, y0: T + 0.05, z: 20.9 });
        b.add(spear, 'iron', { x, y: T + 1.33, z: 20.9 });
      }
      for (const ry of [0.14, 1.08]) b.box(30, 0.07, 0.09, 'iron', { x: side * 32.5, y0: T + ry, z: 20.9 });
      for (let gx = Math.min(x0, x1); gx <= Math.max(x0, x1) + 0.01; gx += 6) {
        b.box(0.55, 1.6, 0.55, granite, { x: gx, y0: T, z: 20.9 });
        b.box(0.7, 0.16, 0.7, granite, { x: gx, y0: T + 1.6, z: 20.9 });
      }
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
  b.box(51.6, H, 26.6, brick, { y0: T, z: 1.5 });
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
      for (const px of [-5.3, 5.3]) {
        b.box(0.75, H - 1.2, 0.5, white, { x: px, y0: 0.6, z: 0.2 });
        b.box(1.0, 0.6, 0.62, white, { x: px, y0: 0, z: 0.26 });
        b.box(1.05, 0.55, 0.66, white, { x: px, y0: H - 0.6, z: 0.28 });
      }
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
  for (const side of [-1, 1]) b.box(0.9, AH, 4.2, 'sh_loggia', { x: side * 14.55, y0: T, z: PZ - 2.6, tint: 0x9a9a9a });
  b.box(28.2, 0.5, 4.4, 'sh_loggiaCeil', { y0: T + AH - 0.5, z: PZ - 2.6, tint: 0xb4b0a8 });
  b.inTier('mid', () => {
    for (let i = 0; i < 7; i++) {
      b.cyl(0.02, 0.6, 'iron', { x: -12 + i * 4, y0: T + AH - 1.1, z: PZ - 2.4, seg: 4 });
      b.cyl(0.22, 0.55, 'lamp', { x: -12 + i * 4, y0: T + AH - 1.65, z: PZ - 2.4, r2: 0.3, seg: 6 });
    }
  });
  b.box(30, 0.25, 4.6, granite, { y0: T, z: PZ - 2.5 });
  b.at({ x: 0, y: T, z: PZ - 4.7 }, () => {
    const doors = [];
    for (let i = 0; i < 7; i++) doors.push({ x: -12 + i * 4, y: 0.25, w: 2.1, h: 4.3, arch: true });
    b.wall(30, AH, 0.4, doors, 'sh_loggia', { tint: 0xa8a8a8 });
    b.glaze(doors.map((d) => ({ ...d, h: 3.0, arch: false })), 'door', { recess: 0.15, paneTier: 'base' });
    for (const d of doors) {
      b.quad(2.1, 1.35, 'sh_fanLit', { x: d.x, y: 3.88, z: -0.12, uvRect: [0, 0.75, 0.5, 1] });
      // white door casing
      for (const sx of [-1, 1]) b.box(0.16, 3.1, 0.12, white, { x: d.x + sx * 1.13, y0: 0.2, z: 0.03, tier: 'mid' });
      b.box(2.2, 0.12, 0.14, white, { x: d.x, y0: 3.2, z: -0.06, tier: 'mid', tint: 0x9a9a9a });
    }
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
    b.wall(30, H - AH - 0.5, 0.6, holes, brick, { tint: 0xc4c4c4 });
    b.glaze(holes, win, { trim: white });
  });
  // shaded portico soffit under the entablature
  b.box(29.6, 0.12, 4.0, white, { y0: T + AH + 0.5 + 0.8 + 9.4 - 0.1, z: PZ - 2.6, tint: 0x7a7a7a });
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
  b.inTier('mid', () => {
    for (let x = -15.4; x <= 15.41; x += 0.38) b.box(0.18, 0.24, 0.16, white, { x, y0: eY + 1.3, z: PZ + 0.52 });
  });
  // pediment with raking cornice
  const pY = eY + 2.15;
  b.gable(5.8, 32, 4.4, 'slate', { y0: pY, z: PZ - 2.4, ry: Math.PI / 2 });
  b.at({ x: 0, y: pY, z: PZ + 0.5 }, () => {
    const tri = new THREE.Shape();
    tri.moveTo(-15.6, 0).lineTo(15.6, 0).lineTo(0, 4.3).lineTo(-15.6, 0);
    const oc = new THREE.Path();
    oc.absarc(0, 1.9, 1.0, 0, Math.PI * 2, true);
    tri.holes.push(oc);
    b.extrude(tri, 6.0, white, { z: 0.02, tint: 0xdedad2 });
    for (const side of [-1, 1]) {
      const len = Math.hypot(16, 4.4) + 0.8;
      b.box(len, 0.55, 0.9, white, { x: side * 8, y: 2.35, z: 0.2, rz: -side * Math.atan2(4.4, 16) });
      b.box(len, 0.2, 1.1, white, { x: side * 8, y: 2.72, z: 0.25, rz: -side * Math.atan2(4.4, 16), tier: 'mid' });
    }
    b.box(32.2, 0.4, 0.8, white, { y0: -0.1, z: 0.25 });
    b.inTier('mid', () => {
      const sl = Math.atan2(4.3, 15.6);
      for (let x = -14.6; x <= 14.61; x += 0.85) {
        if (Math.abs(x) < 0.5) continue;
        b.box(0.2, 0.2, 0.46, white, { x, y: 4.3 * (1 - Math.abs(x) / 15.6) - 0.12, z: 0.25, rz: -Math.sign(x) * sl });
      }
      for (let x = -15.2; x <= 15.21; x += 0.85) b.box(0.24, 0.26, 0.42, white, { x, y: 0.42, z: 0.23 });
    });
    // recessed oculus: moulded ring, glazing, muntins
    b.add(new THREE.TorusGeometry(1.12, 0.16, 10, 40), white, { y: 1.9, z: 0.1 });
    b.add(new THREE.TorusGeometry(1.4, 0.07, 6, 40), white, { y: 1.9, z: 0.06, tier: 'mid' });
    for (let k = 0; k < 4; k++) {
      const a = (k / 4) * Math.PI * 2;
      b.box(0.28, 0.42, 0.22, white, { x: Math.sin(a) * 1.3, y: 1.9 + Math.cos(a) * 1.3, z: 0.12, rz: -a, tier: 'mid' });
    }
    // reveal, glazing and muntins (sash bars + inner ring + radial bars)
    b.add(new THREE.CylinderGeometry(1.0, 1.0, 0.55, 32, 1, true).rotateX(Math.PI / 2), white, { y: 1.9, z: -0.27, tint: 0xa8a49c });
    b.add(new THREE.CircleGeometry(1.0, 32), 'glassBlue', { y: 1.9, z: -0.54 });
    b.add(new THREE.CircleGeometry(0.78, 24), 'blind', { y: 1.9, z: -0.535, tint: 0x6a6660 });
    for (let k = 0; k < 4; k++) b.box(2.0, 0.07, 0.07, white, { y: 1.9, z: -0.5, rz: (k * Math.PI) / 4 });
    b.add(new THREE.TorusGeometry(0.42, 0.04, 4, 24), white, { y: 1.9, z: -0.5 });
    b.add(new THREE.TorusGeometry(0.96, 0.05, 4, 32), white, { y: 1.9, z: -0.5 });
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
  // tall drum (raised so the dome clears the pediment from Beacon Street): pilasters, arched windows
  const DRH = 6.4;
  b.cyl(10.0, DRH, white, { y0: dY, seg: 48 });
  b.lathe([[10.0, dY + DRH], [10.2, dY + DRH + 0.12], [10.2, dY + DRH + 0.4], [10.55, dY + DRH + 0.6], [10.55, dY + DRH + 0.85], [9.9, dY + DRH + 0.95]], white, { seg: 48 });
  b.lathe([[10.35, dY], [10.35, dY + 0.55], [10.0, dY + 0.7]], white, { seg: 48 });
  for (let i = 0; i < 16; i++) {
    const a = ((i + 0.5) / 16) * Math.PI * 2;
    b.at({ x: Math.sin(a) * 10.02, y: dY, z: DZ + Math.cos(a) * 10.02, ry: a }, () => {
      const ar = new THREE.Shape();
      ar.moveTo(-0.62, 1.3).lineTo(0.62, 1.3).lineTo(0.62, 4.5);
      ar.absarc(0, 4.5, 0.62, 0, Math.PI, false);
      ar.lineTo(-0.62, 1.3);
      b.pane(ar, 'winSash', { uvRect: [0.5, 0, 1, 1] });
    });
    const c = (i / 16) * Math.PI * 2;
    b.box(0.75, DRH - 0.9, 0.3, white, { x: Math.sin(c) * 10.1, y0: dY + 0.6, z: DZ + Math.cos(c) * 10.1, ry: c, tier: 'mid' });
  }
  const domeY = dY + DRH + 0.9;
  const R = 9.7, rise = 10.6;
  {
    const g = b.lathe(domeProfile(R, rise, 24, 1.7), gold, { x: 0, y: domeY, z: DZ, seg: 96 });
    const p = g.attributes.position;
    for (let i = 0; i < p.count; i++) {
      const dx = p.getX(i), dz = p.getZ(i) - DZ;
      const f = Math.abs(Math.sin(Math.atan2(dx, dz) * 8));
      const k = 1 + 0.008 * Math.pow(f, 0.6) * Math.min(1, (p.getY(i) - domeY) / 1.5 + 0.2);
      p.setX(i, dx * k);
      p.setZ(i, DZ + dz * k);
    }
    g.computeVertexNormals();
  }
  // fine gilded ribs and springing ring
  {
    const prof = domeProfile(R + 0.03, rise + 0.03, 18, 1.75);
    for (let i = 0; i < 16; i++) {
      const a = (i / 16) * Math.PI * 2;
      const pts = prof.map(([pr, py]) => new THREE.Vector3(Math.sin(a) * pr, domeY + py, DZ + Math.cos(a) * pr));
      b.tube(pts, 0.09, gold, { segments: 24, radial: 5, tier: 'base' });
    }
    b.add(new THREE.TorusGeometry(R + 0.04, 0.16, 6, 64).rotateX(Math.PI / 2), gold, { y: domeY + 0.15, z: DZ });
  }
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
    for (let i = 0; i < 8; i++) {
      const a = ((i + 0.5) / 8) * Math.PI * 2;
      b.at({ x: Math.sin(a) * 2.05, z: Math.cos(a) * 2.05, ry: a }, () => {
        const ar = new THREE.Shape();
        ar.moveTo(-0.62, 0.4).lineTo(0.62, 0.4).lineTo(0.62, 2.9);
        ar.absarc(0, 2.9, 0.62, 0, Math.PI, false);
        ar.lineTo(-0.62, 0.4);
        b.pane(ar, 'winSash', { uvRect: [0, 0, 0.5, 1] });
      });
    }
    for (let i = 0; i < 48; i++) {
      const a = (i / 48) * Math.PI * 2;
      b.cyl(0.06, 0.55, white, { x: Math.sin(a) * 3.15, y0: -0.75, z: Math.cos(a) * 3.15, seg: 6, tier: 'near' });
    }
    b.add(new THREE.TorusGeometry(3.15, 0.08, 4, 48).rotateX(Math.PI / 2), white, { y: -0.15, tier: 'mid' });
    b.cyl(3.4, 0.25, white, { y0: -0.95, seg: 32 });
    b.lathe([[2.75, 4.0], [2.9, 4.2], [2.9, 4.6], [3.15, 4.75], [3.15, 4.95], [2.6, 5.05]], white, { seg: 32 });
    b.lathe(domeProfile(2.6, 2.0, 10, 0.3), gold, { y: 5.0, seg: 32 });
    {
      const prof = domeProfile(2.64, 2.04, 8, 0.3);
      for (let i = 0; i < 8; i++) {
        const a = (i / 8) * Math.PI * 2;
        b.tube(prof.map(([pr, py]) => new THREE.Vector3(Math.sin(a) * pr, 5.0 + py, Math.cos(a) * pr)), 0.06, gold, { segments: 10, radial: 4, tier: 'mid' });
      }
    }
    // pinecone finial on a moulded stem
    b.lathe([[0.32, 6.95], [0.42, 7.05], [0.2, 7.3], [0.16, 7.5], [0.34, 7.6], [0.22, 7.75]], gold, { seg: 16 });
    const cone = [[0.22, 7.75]];
    for (let k = 0; k < 7; k++) {
      const y = 7.85 + k * 0.24;
      const rr = 0.62 * Math.sin(Math.PI * (0.18 + 0.7 * (k / 6)));
      cone.push([rr * 1.0, y], [rr * 0.82, y + 0.1]);
    }
    cone.push([0.16, 9.6], [0.02, 9.85]);
    b.lathe(cone, gold, { seg: 14 });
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
