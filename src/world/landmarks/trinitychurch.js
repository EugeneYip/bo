import * as THREE from 'three';

// Trinity Church (Richardsonian Romanesque): warm rough-faced granite with brownstone trim, cruciform
// plan, massive central tower with corner turrets and a steep red-tile pyramid (~64 m), apse, and a
// triple-arched west porch flanked by short towers. Local facade +z = west front onto Copley Square.

export default function build(b) {
  const L = b.lib;
  const stone = L.variant('sandstone', 'tc_stone', { flood: { color: 0xffd9b0, intensity: 0.9, y0: 0, y1: 66, top: 0.35 } });
  const trim = L.variant('brownstone', 'tc_trim', { flood: { color: 0xffd9b0, intensity: 0.9, y0: 0, y1: 66, top: 0.35 } });
  const roof = 'clayTile';
  const win = 'winChurch';
  const WH = 15; // wall height

  const romWall = (w, holes, opts = {}) => {
    b.wall(w, opts.h ?? WH, 0.8, holes, stone);
    b.glaze(holes, win, { recess: 0.5 });
    // brownstone voussoir rings + string courses
    for (const hl of holes) if (hl.arch) arcRing(b, hl.x, hl.y + hl.h - hl.w / 2, hl.w / 2, 0.5, trim);
    for (const y of opts.bands ?? [1.2, 8.6]) b.box(w + 0.1, 0.45, 0.2, trim, { y0: y, z: 0.08, tier: 'mid' });
  };

  // ---------------------------------------------------------------- nave (z -14..19) and transepts (x -24..24)
  b.box(17.4, WH, 33.4, stone, { y0: 0, z: 2.5 });
  b.box(47.4, WH, 15.4, stone, { y0: 0, z: 0 });
  b.solid(18, WH, 34, { z: 2.5 });
  b.solid(48, WH, 16, {});
  for (const s of [-1, 1]) {
    // nave side walls (between transept and west end)
    b.at({ x: s * 9, z: 13.5, ry: (s * Math.PI) / 2 }, () => romWall(11, [{ x: -s * 0 - 2.6, y: 2.4, w: 1.6, h: 5.2, arch: true }, { x: 2.6, y: 2.4, w: 1.6, h: 5.2, arch: true }, { x: -2.6, y: 9.4, w: 1.4, h: 3.8, arch: true }, { x: 2.6, y: 9.4, w: 1.4, h: 3.8, arch: true }]));
    // transept end walls with big rose-like triple windows
    b.at({ x: s * 24, z: 0, ry: (s * Math.PI) / 2 }, () => romWall(16, [{ x: -4.2, y: 2.4, w: 1.8, h: 5, arch: true }, { x: 0, y: 2.4, w: 1.8, h: 5, arch: true }, { x: 4.2, y: 2.4, w: 1.8, h: 5, arch: true }, { x: 0, y: 9.0, w: 6.0, h: 5.4, arch: true }]));
    // transept gable roofs
  }
  // nave and transept roofs (steep red tile)
  b.gable(34, 19, 11, roof, { y0: WH, z: 2.5, ry: Math.PI / 2 });
  b.gable(49, 16.6, 10.5, roof, { y0: WH, z: 0 });
  for (const s of [-1, 1]) {
    // gable walls under transept roof ends
    b.at({ x: s * 24.3, y: WH, ry: (s * Math.PI) / 2 }, () => b.extrude(tri(16, 10.5), 0.8, stone));
  }
  b.at({ z: 19.4, y: WH }, () => b.extrude(tri(18, 11), 0.8, stone));
  b.ring(18, 34, [[0.1, 0], [0.5, 0.4], [0.3, 0.7]], trim, { y: WH - 0.4, z: 2.5, caps: 'none' });
  // apse (east end)
  b.cyl(8.6, 13, stone, { y0: 0, z: -14.5, seg: 20, thetaStart: Math.PI / 2, thetaLength: Math.PI });
  b.lathe([[8.9, 13], [8.9, 13.5], [0.2, 20.5]], roof, { z: -14.5, seg: 20, phiStart: Math.PI / 2, phiLength: Math.PI });
  b.inTier('mid', () => {
    for (let i = 0; i < 5; i++) {
      const a = Math.PI / 2 + ((i + 0.5) / 5) * Math.PI;
      b.at({ x: Math.sin(a) * 8.65, z: -14.5 + Math.cos(a) * 8.65, ry: a }, () => {
        b.pane(archShape(1.5, 5), win, { y: 3.5, z: 0.02, uvRect: [0, 0, 0.5, 1] });
        arcRing(b, 0, 7.75, 0.75, 0.35, trim, 0.08);
      });
    }
  });
  b.solid(17, 13, 9, { z: -16 });

  // ---------------------------------------------------------------- central tower
  const TS = 15;
  b.box(TS, 26, TS, stone, { y0: WH - 1 });
  b.solid(TS, 42, TS, { y0: 0 });
  for (let k = 0; k < 4; k++) {
    b.at({ ry: (k * Math.PI) / 2 }, () => {
      b.at({ z: TS / 2 + 0.02, y: WH + 9 }, () => {
        const holes = [];
        for (const x of [-4.6, -1.55, 1.55, 4.6]) holes.push({ x, y: 4, w: 2.1, h: 8.0, arch: true });
        b.wall(TS, 16, 0.6, holes, stone);
        b.glaze(holes, 'louver', { recess: 0.45 });
        for (const hl of holes) arcRing(b, hl.x, hl.y + hl.h - hl.w / 2, hl.w / 2, 0.38, trim);
        b.box(TS + 0.4, 0.6, 0.3, trim, { y0: 3.2, z: 0.12, tier: 'mid' });
        b.box(TS + 0.6, 0.8, 0.4, trim, { y0: 15.2, z: 0.15, tier: 'mid' });
        // checkered brownstone frieze
        b.inTier('mid', () => {
          for (let i = 0; i < 14; i++) b.box(0.55, 0.55, 0.12, trim, { x: -TS / 2 + 0.6 + i * 1.06, y: 13.6 + (i % 2) * 0.55, z: 0.06 });
        });
      });
    });
  }
  // corner turrets with conical caps
  for (const sx of [-1, 1]) for (const sz of [-1, 1]) {
    b.cyl(2.0, 22, stone, { x: sx * (TS / 2), y0: WH + 9, z: sz * (TS / 2), seg: 16 });
    b.cyl(2.3, 0.6, trim, { x: sx * (TS / 2), y0: WH + 30.6, z: sz * (TS / 2), seg: 16 });
    b.cyl(2.4, 8.5, roof, { x: sx * (TS / 2), y0: WH + 31.2, z: sz * (TS / 2), r2: 0.05, seg: 16 });
  }
  // the great pyramid roof
  b.hip(TS + 1.2, TS + 1.2, 23, roof, { y0: WH + 25 });
  b.cyl(0.25, 2.5, 'iron', { y0: WH + 47.8, seg: 6 });
  b.box(0.12, 1.4, 0.8, 'iron', { y: WH + 49.6, tier: 'mid' });

  // ---------------------------------------------------------------- west front: porch + flanking towers
  for (const s of [-1, 1]) {
    b.box(6.4, 28, 6.4, stone, { x: s * 11.6, y0: 0, z: 21.6 });
    b.solid(6.4, 28, 6.4, { x: s * 11.6, z: 21.6 });
    b.box(6.8, 0.6, 6.8, trim, { x: s * 11.6, y0: 28, z: 21.6 });
    b.hip(6.8, 6.8, 9, roof, { x: s * 11.6, y0: 28.6, z: 21.6 });
    b.at({ x: s * 11.6, z: 24.82 }, () => {
      const holes = [{ x: 0, y: 12, w: 1.4, h: 4.4, arch: true }, { x: 0, y: 20.5, w: 2.2, h: 5.2, arch: true }];
      for (const hl of holes) {
        b.pane(archShape(hl.w, hl.h), 'louver', { x: hl.x, y: hl.y, z: 0.01, uvRect: [0, 0, 1, 1], tier: 'mid' });
        arcRing(b, hl.x, hl.y + hl.h - hl.w / 2, hl.w / 2, 0.4, trim, 0.08);
      }
    });
  }
  // triple-arched porch
  b.at({ z: 25.5 }, () => {
    const arches = [{ x: -5.2, y: 0, w: 4.2, h: 7.6, arch: true, open: true }, { x: 0, y: 0, w: 4.8, h: 8.6, arch: true, open: true }, { x: 5.2, y: 0, w: 4.2, h: 7.6, arch: true, open: true }];
    b.wall(16.8, 10.5, 1.2, arches, stone);
    for (const a of arches) arcRing(b, a.x, a.h - a.w / 2, a.w / 2, 0.55, trim);
    b.box(17.4, 0.6, 1.5, trim, { y0: 10.5, z: -0.6 });
    b.at({ y: 11.1, z: 0 }, () => b.extrude(tri(17.4, 5.2), 1.3, stone));
    // engaged colonnettes between arches
    for (const x of [-7.8, -2.6, 2.6, 7.8]) b.cyl(0.4, 6, 'graniteWarm', { x, y0: 0, z: 0.3, seg: 10, tier: 'mid' });
  });
  b.box(16, 0.3, 5, 'granite', { y0: 0, z: 23.2 });
  b.at({ z: 20.2 }, () => {
    const doors = [{ x: -5.2, y: 0.3, w: 2.4, h: 4.6, arch: true }, { x: 0, y: 0.3, w: 3.0, h: 5.4, arch: true }, { x: 5.2, y: 0.3, w: 2.4, h: 4.6, arch: true }];
    b.wall(17, 10, 0.6, doors, stone);
    b.glaze(doors, 'door', { recess: 0.2 });
    b.pane(circleShape(2.6), win, { y: 7.6, z: -0.3, uvRect: [0, 0, 0.5, 1] });
  });
  b.box(16.8, 1.0, 4.6, roof, { y0: 10.5, z: 22.9 });
  return { lod: { near: 130, mid: 800, cull: 3200 } };
}

function tri(w, h) {
  const s = new THREE.Shape();
  s.moveTo(-w / 2, 0).lineTo(w / 2, 0).lineTo(0, h).lineTo(-w / 2, 0);
  return s;
}
function archShape(w, h) {
  const s = new THREE.Shape();
  const r = w / 2;
  s.moveTo(-r, 0).lineTo(r, 0).lineTo(r, h - r);
  s.absarc(0, h - r, r, 0, Math.PI, false);
  s.lineTo(-r, 0);
  return s;
}
function circleShape(r) {
  const s = new THREE.Shape();
  s.absarc(0, 0, r, 0, Math.PI * 2, false);
  return s;
}
/** Voussoir ring (semi-annulus) around an arch springing at (x, y) with radius r, ring width wd. */
export function arcRing(b, x, y, r, wd, mat, z = 0.1) {
  const s = new THREE.Shape();
  s.absarc(0, 0, r + wd, 0, Math.PI, false);
  s.lineTo(-r, 0);
  s.absarc(0, 0, r, Math.PI, 0, true);
  s.lineTo(r + wd, 0);
  b.extrude(s, 0.2, mat, { x, y, z: z + 0.1, tier: 'mid' });
}
