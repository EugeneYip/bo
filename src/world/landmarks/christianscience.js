// Christian Science plaza: the Romanesque granite original church with its bell tower, the domed
// Renaissance-style extension with a Corinthian portico, and the long reflecting pool in front.
// Local +z = south (plaza and pool).

import * as THREE from 'three';
import { domeProfile } from './kit.js';

export default function build(b) {
  const L = b.lib;
  const lime = L.variant('limestone', 'cs_lime', { color: 0xece4d4, flood: { color: 0xfff2dc, intensity: 0.9, y0: 0, y1: 36, top: 0.4 } });
  const domeM = L.variant('limestone', 'cs_dome', { color: 0xe8e2d6, flood: { color: 0xf4f6ff, intensity: 1.5, y0: 30, y1: 68, top: 1.0 } });
  const granite = L.variant('graniteWarm', 'cs_granite', { flood: { color: 0xffe8c8, intensity: 0.8, y0: 0, y1: 40, top: 0.4 } });

  // ---------------------------------------------------------------- domed extension
  const EX = -14, EZ = -12, EW = 44;
  b.box(EW - 2, 26, EW - 2, lime, { x: EX, y0: 0, z: EZ });
  b.solid(EW, 26, EW, { x: EX, z: EZ });
  for (let k = 0; k < 4; k++) {
    b.at({ x: EX, z: EZ, ry: (k * Math.PI) / 2 }, () => {
      b.at({ z: EW / 2 }, () => {
        const holes = [];
        for (let i = 0; i < 5; i++) {
          const x = -16 + i * 8;
          holes.push({ x, y: 2, w: 2.4, h: 4.2, g: 1 });
          holes.push({ x, y: 9.5, w: 3.2, h: 9.5, arch: true });
        }
        b.wall(EW, 26, 0.5, holes, lime, { z: 0.02 });
        b.glaze(holes.filter((h) => h.g), 'winSashDark', { trim: lime, litRatio: 0.4 });
        b.glaze(holes.filter((h) => !h.g), 'winChurch', { trim: lime, litRatio: 0.7 });
        b.inTier('mid', () => {
          for (let i = 0; i <= 5; i++) b.box(1.2, 18, 0.35, lime, { x: -20 + i * 8, y0: 7, z: 0.2 });
        });
      });
    });
  }
  b.ring(EW, EW, [[0, 0], [0.4, 0.4], [0.8, 0.9], [0.2, 1.1]], lime, { x: EX, y: 25, z: EZ });
  b.balustrade(EW - 2, 1.2, lime, { x: EX, y0: 26.1, z: EZ + EW / 2 - 0.6 });
  // drum with paired columns, dome, lantern
  b.cyl(14.5, 4, lime, { x: EX, y0: 26, z: EZ, seg: 40 });
  b.cyl(13.2, 9, lime, { x: EX, y0: 30, z: EZ, seg: 40 });
  b.inTier('mid', () => {
    for (let i = 0; i < 16; i++) {
      const a = (i / 16) * Math.PI * 2;
      b.cyl(0.42, 8.2, lime, { x: EX + Math.sin(a) * 13.7, y0: 30.3, z: EZ + Math.cos(a) * 13.7, seg: 8 });
      const a2 = a + Math.PI / 16;
      b.box(1.6, 4.6, 0.3, 'winChurch', { x: EX + Math.sin(a2) * 13.25, y0: 32.2, z: EZ + Math.cos(a2) * 13.25, ry: a2, uv: 'keep' });
    }
  });
  b.cyl(14.2, 1.2, lime, { x: EX, y0: 39, z: EZ, seg: 40 });
  b.lathe(domeProfile(13.6, 15.5, 16, 2.2), domeM, { x: EX, y: 40.2, z: EZ, seg: 48 });
  const ly = 40.2 + 15.2;
  b.cyl(2.4, 4.4, lime, { x: EX, y0: ly, z: EZ, seg: 12 });
  b.lathe(domeProfile(2.8, 2.6, 8, 0.2), domeM, { x: EX, y: ly + 4.4, z: EZ, seg: 16 });
  b.cyl(0.08, 3, 'gold', { x: EX, y0: ly + 6.8, z: EZ, seg: 6 });

  // Corinthian portico on the south face of the extension
  b.at({ x: EX, z: EZ + EW / 2 }, () => {
    for (let i = 0; i < 4; i++) b.box(34 - i * 0.8, 0.45, 9 - i * 0.6, granite, { y0: i * 0.45, z: 4.5 - i * 0.3 });
    b.colonnade(6, -13.5, 13.5, 7.6, 1.8, 16.6, 0.9, lime, { order: 'corinthian' });
    b.box(31, 2.6, 9.4, lime, { y0: 18.4, z: 4.4 });
    b.gable(9.4, 31.4, 5.0, lime, { y0: 21.0, z: 4.4, ry: Math.PI / 2 });
    b.collider(0, 1, 4.5, 17, 1, 4.5);
  });

  // ---------------------------------------------------------------- original church (Romanesque)
  const OX = 28, OZ = -16;
  b.box(20.4, 14, 30, granite, { x: OX, y0: 0, z: OZ });
  b.solid(22, 22, 30, { x: OX, z: OZ });
  b.gable(30.6, 22.8, 8, 'slate', { x: OX, y0: 14, z: OZ, ry: Math.PI / 2 });
  for (const s of [-1, 1]) {
    b.at({ x: OX + (s * 11), z: OZ, ry: (s * Math.PI) / 2 }, () => {
      const holes = [0, 1, 2, 3].map((i) => ({ x: -10.5 + i * 7, y: 4, w: 2.2, h: 6, arch: true }));
      b.wall(30, 14, 0.4, holes, granite, { z: 0.02 });
      b.glaze(holes, 'winChurch', { trim: granite, litRatio: 0.8 });
    });
  }
  b.at({ x: OX, z: OZ + 15 }, () => {
    b.pane(roseShape(3.2), 'winChurch', { y: 9.5, z: 0.04, uvRect: [0, 0, 0.5, 1] });
    b.add(new THREE.TorusGeometry(3.3, 0.22, 8, 40), granite, { y: 9.5, z: 0.12 });
    b.add(new THREE.TorusGeometry(1.2, 0.1, 6, 24), granite, { y: 9.5, z: 0.1, tier: 'mid' });
    for (let i = 0; i < 12; i++) b.box(0.12, 2.0, 0.12, granite, { y: 9.5 + Math.cos((i / 12) * Math.PI * 2) * 2.2, x: Math.sin((i / 12) * Math.PI * 2) * 2.2, z: 0.1, rz: -(i / 12) * Math.PI * 2, tier: 'mid' });
    b.quad(3, 4.4, 'door', { y: 2.2, z: 0.04, uvRect: [0, 0, 0.5, 1] });
  });
  // bell tower with pyramid roof
  const TX = OX + 13, TZ = OZ + 12;
  b.box(8, 34, 8, granite, { x: TX, y0: 0, z: TZ });
  b.solid(8, 34, 8, { x: TX, z: TZ });
  b.inTier('mid', () => {
    for (let k = 0; k < 4; k++) {
      b.at({ x: TX, z: TZ, ry: (k * Math.PI) / 2 }, () => {
        b.quad(1.2, 5, 'louver', { x: -1.6, y: 28, z: 4.03, uvRect: [0, 0, 1, 1] });
        b.quad(1.2, 5, 'louver', { x: 1.6, y: 28, z: 4.03, uvRect: [0, 0, 1, 1] });
        b.quad(0.8, 3, 'winChurch', { y: 16, z: 4.03, uvRect: [0, 0, 0.5, 1] });
      });
    }
  });
  b.ring(8, 8, [[0, 0], [0.4, 0.3], [0.4, 0.8], [0, 1]], granite, { x: TX, y: 33, z: TZ });
  b.hip(8.6, 8.6, 9, 'slate', { x: TX, y0: 34, z: TZ });
  for (const sx of [-1, 1]) for (const sz of [-1, 1]) b.cyl(0.6, 3, granite, { x: TX + sx * 4, y0: 34, z: TZ + sz * 4, r2: 0.05, seg: 8 });

  // ---------------------------------------------------------------- reflecting pool
  b.box(98, 0.5, 15, 'granite', { y0: 0, z: 22 });
  b.box(96.4, 0.06, 13.4, 'water', { y0: 0.42, z: 22 });
  b.solid(98, 0.5, 15, { z: 22 });
  return { lod: { near: 130, mid: 900, cull: 3500 } };
}

function roseShape(r) {
  const s = new THREE.Shape();
  s.absarc(0, 0, r, 0, Math.PI * 2, false);
  return s;
}
