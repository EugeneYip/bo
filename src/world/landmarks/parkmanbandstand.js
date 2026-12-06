import * as THREE from 'three';

// Parkman Bandstand on Boston Common: a round open classical bandstand on a raised granite base
// with a stair, eight pairs of white Ionic columns, low balustrades, full entablature with a dentil
// course, coffered ceiling with a pendant lantern and a shallow ribbed dome with a finial.
// Local +z faces the stair.

const R = 6.4; // column circle radius
const BASE = 1.7; // stage height
const PED = 0.28; // column pedestal height
const CH = 5.0; // column height

export default function build(b) {
  const L = b.lib;
  const stone = L.variant('graniteWarm', 'pb_granite', { grime: 0.18 });
  const white = L.variant('whitePaint', 'pb_white', { grime: 0.08, flood: { color: 0xfff2dc, intensity: 0.6, y0: 0, y1: 12, top: 0.6 } });
  const roof = L.variant('whitePaint', 'pb_roof', { color: 0xdfe1dd, rough: 0.5, grime: 0.14 });
  L.define('pb_vent', { color: 0x1b1a17, rough: 0.95, ao: false });

  // ------------------------------------------------------------ raised base
  b.lathe([[8.25, 0], [8.25, 0.32], [8.0, 0.42], [7.9, 0.5], [7.9, 1.42], [8.12, 1.5], [8.18, BASE], [0.01, BASE]], stone, { seg: 64 });
  b.solid(11.66, BASE, 11.66);
  b.solid(11.66, BASE, 11.66, { ry: Math.PI / 4 });
  // dark lattice vents between pier blocks (skip the stair)
  b.inTier('mid', () => {
    for (let i = 0; i < 16; i++) {
      const a = ((i + 0.5) / 16) * Math.PI * 2;
      if (Math.abs(Math.atan2(Math.sin(a), Math.cos(a))) < 0.35) continue;
      b.at({ ry: a }, () => {
        b.box(1.5, 0.62, 0.1, 'pb_vent', { y0: 0.66, z: 7.88 });
        for (let k = -2; k <= 2; k++) b.box(0.05, 0.62, 0.06, stone, { x: k * 0.3, y0: 0.66, z: 7.95, ry: 0, tier: 'near' });
      });
    }
  });
  // wooden stage floor
  b.lathe([[7.7, BASE], [7.7, BASE + 0.05], [0.01, BASE + 0.05]], 'wood', { seg: 48 });

  // ------------------------------------------------------------ stair with cheek walls
  const SW = 3.4, NS = 8, RISE = BASE / NS, RUN = 0.34;
  for (let i = 0; i < NS; i++) {
    const d = 0.6 + (NS - 1 - i) * RUN;
    const z0 = 7.55;
    b.box(SW, RISE, d, stone, { y0: i * RISE, z: z0 + d / 2 });
    b.solid(SW, (i + 1) * RISE, RUN, { z: z0 + d - RUN / 2 });
  }
  for (const s of [-1, 1]) {
    const len = 0.6 + NS * RUN;
    const x = s * (SW / 2 + 0.22), zA = 7.4, half = len / 2;
    // cheek wall: full height by the stage, stepping down to a low wall at the foot
    for (const [h, zc] of [[BASE + 0.15, zA + half / 2], [0.95, zA + half * 1.5]]) {
      b.box(0.45, h, half, stone, { x, y0: 0, z: zc });
      b.box(0.55, 0.12, half + 0.1, stone, { x, y0: h, z: zc });
      b.solid(0.45, h, half, { x, z: zc });
    }
    // iron handrail following the stair
    b.inTier('near', () => {
      const p0 = new THREE.Vector3(s * (SW / 2 - 0.15), 0.95, 7.55 + len - 0.25);
      const p1 = new THREE.Vector3(s * (SW / 2 - 0.15), BASE + 0.95, 7.7);
      b.strut(p0, p1, 0.035, 'iron');
      for (const t of [0, 0.5, 1]) {
        const p = p0.clone().lerp(p1, t);
        b.box(0.04, 0.95, 0.04, 'iron', { x: p.x, y0: p.y - 0.95, z: p.z });
      }
    });
  }

  // ------------------------------------------------------------ columns, pedestals, balustrades
  const yc = BASE + PED;
  for (let i = 0; i < 8; i++) {
    const a = ((i + 0.5) / 8) * Math.PI * 2;
    b.at({ ry: a }, () => {
      b.box(1.55, PED, 0.8, white, { y0: BASE, z: R });
      b.box(1.65, 0.06, 0.9, white, { y0: BASE + PED - 0.06, z: R });
      b.colonnade(2, -0.42, 0.42, R, yc, CH, 0.27, white, { order: 'ionic' });
      b.solid(1.55, CH + PED, 0.8, { y0: BASE, z: R });
    });
    // balustrade between this pair and the next (the stair bay stays open)
    const m = ((i + 1) / 8) * Math.PI * 2;
    if (i === 7) continue;
    b.at({ ry: m }, () => {
      const len = 2 * R * Math.sin(Math.PI / 8) - 1.6;
      b.balustrade(len, 0.95, white, { y0: BASE + 0.05, z: R * Math.cos(Math.PI / 8) });
      b.solid(len, 1.0, 0.3, { y0: BASE, z: R * Math.cos(Math.PI / 8) });
    });
  }

  // ------------------------------------------------------------ entablature + dentils
  const ye = yc + CH;
  b.lathe([[R - 0.42, 0], [R + 0.4, 0], [R + 0.4, 0.22], [R + 0.46, 0.26], [R + 0.46, 0.46], [R + 0.36, 0.5], [R + 0.36, 1.02],
    [R + 0.52, 1.08], [R + 0.58, 1.2], [R + 0.95, 1.32], [R + 0.95, 1.5], [R + 0.7, 1.56], [R - 0.7, 1.56], [R - 0.7, 0.62], [R - 0.42, 0.5], [R - 0.42, 0]],
  white, { y: ye, seg: 72 });
  b.inTier('mid', () => {
    for (let i = 0; i < 72; i++) {
      const a = (i / 72) * Math.PI * 2;
      b.box(0.16, 0.16, 0.22, white, { x: Math.sin(a) * (R + 0.46), y: ye + 1.12, z: Math.cos(a) * (R + 0.46), ry: a });
    }
  });
  // coffered ceiling: flat soffit, radial ribs, ring beam, pendant lantern
  b.lathe([[0.01, ye + 0.02], [R - 0.42, ye + 0.02]], white, { seg: 48, tint: 0xd8d4cc });
  b.inTier('mid', () => {
    for (let i = 0; i < 8; i++) b.box(0.22, 0.24, 2 * (R - 0.5), white, { y0: ye - 0.22, ry: (i * Math.PI) / 8, tint: 0xe4e0d8 });
    b.add(new THREE.TorusGeometry(2.6, 0.12, 6, 40).rotateX(Math.PI / 2), white, { y: ye - 0.12 });
    b.add(new THREE.TorusGeometry(R - 0.6, 0.14, 6, 64).rotateX(Math.PI / 2), white, { y: ye - 0.12 });
    b.cyl(0.02, 1.2, 'iron', { y0: ye - 1.2, seg: 4 });
    b.cyl(0.32, 0.5, 'lamp', { y0: ye - 1.7, r2: 0.22, seg: 8 });
    b.cyl(0.36, 0.08, 'iron', { y0: ye - 1.24, seg: 8 });
  });

  // ------------------------------------------------------------ shallow ribbed dome + finial
  const yd = ye + 1.56;
  const RD = R + 0.55, RISE_D = 2.7;
  b.lathe([[RD + 0.05, 0], [RD + 0.05, 0.35], [RD - 0.1, 0.4]], white, { y: yd, seg: 72 });
  const prof = [];
  for (let i = 0; i <= 18; i++) {
    const t = (i / 18) * (Math.PI / 2);
    prof.push([Math.max(0.01, (RD - 0.1) * Math.cos(t)), 0.4 + RISE_D * Math.sin(t)]);
  }
  b.lathe(prof, roof, { y: yd, seg: 64 });
  {
    const rib = prof.slice(0, 17).map(([r, y]) => [r + 0.04, y + 0.03]);
    for (let i = 0; i < 16; i++) {
      const a = (i / 16) * Math.PI * 2;
      const pts = rib.map(([r, y]) => new THREE.Vector3(Math.sin(a) * r, yd + y, Math.cos(a) * r));
      b.tube(pts, 0.06, white, { segments: 16, radial: 4, tier: 'mid' });
    }
  }
  const yt = yd + 0.4 + RISE_D;
  b.lathe([[0.75, -0.08], [0.75, 0.08], [0.55, 0.16], [0.32, 0.22], [0.26, 0.5], [0.4, 0.62], [0.4, 0.7], [0.18, 0.78], [0.12, 0.95], [0.26, 1.15], [0.24, 1.35], [0.08, 1.45], [0.04, 1.8], [0.01, 1.85]],
    white, { y: yt, seg: 20 });

  return { lod: { near: 90, mid: 600, cull: 1800 } };
}
