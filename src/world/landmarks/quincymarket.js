import * as THREE from 'three';
import { domeProfile } from './kit.js';

// Quincy Market: granite Greek-revival long hall with a central copper-domed rotunda and Doric
// porticos at both ends, flanked by the North and South Market buildings, with pushcart canopies.
// Local x = along the hall (east), +z = south.

export default function build(b) {
  const L = b.lib;
  const granite = L.variant('granite', 'qm_granite', { flood: { color: 0xffe6c4, intensity: 0.85, y0: 0, y1: 26, top: 0.4 } });
  const copper = L.variant('copper', 'qm_copper', { flood: { color: 0xeafff4, intensity: 0.9, y0: 14, y1: 27, top: 0.8 } });
  const brick = L.variant('brick', 'qm_brick', { flood: { color: 0xffd6a4, intensity: 0.6, y0: 0, y1: 18, top: 0.2 } });

  // ---------------------------------------------------------------- central hall
  const HL = 112, HW = 15, HH = 11;
  b.box(HL, HH, HW - 1.6, granite, { y0: 0 });
  b.solid(HL, HH, HW);
  for (const s of [-1, 1]) {
    b.at({ z: (s * HW) / 2, ry: s > 0 ? 0 : Math.PI }, () => {
      const holes = [];
      for (let i = 0; i < 22; i++) {
        const x = -HL / 2 + 3 + i * ((HL - 6) / 21);
        if (Math.abs(x) < 9) continue;
        holes.push({ x, y: 0.4, w: 2.4, h: 3.2, ground: true });
        holes.push({ x, y: 5.8, w: 1.5, h: 3.0 });
      }
      b.wall(HL, HH, 0.5, holes, granite);
      b.glaze(holes.filter((h) => h.ground), 'winModern', { recess: 0.25, litRatio: 0.9 });
      b.glaze(holes.filter((h) => !h.ground), 'winSashDark', { trim: granite });
      b.inTier('mid', () => {
        for (let i = 0; i < 23; i++) {
          const x = -HL / 2 + 1.5 + i * ((HL - 3) / 22);
          if (Math.abs(x) < 9) continue;
          b.box(0.8, HH - 4.2, 0.25, granite, { x, y0: 4.2, z: 0.1 });
        }
      });
      // glass canopy over the ground-floor market stalls
      b.box(HL - 22, 0.18, 3.2, 'glassBlue', { y0: 4.0, z: 1.6, tier: 'mid' });
    });
  }
  b.ring(HL, HW, [[0, 0], [0.3, 0.35], [0.6, 0.8], [0.15, 1.0]], granite, { y: HH, out: true });
  b.gable(HL - 2, HW + 0.6, 3.8, 'slate', { y0: HH + 1.0 });
  // rotunda + saucer dome
  b.box(17, 15.5, 17, granite, { y0: 0 });
  b.ring(17, 17, [[0, 0], [0.3, 0.4], [0.6, 0.9], [0.2, 1.1]], granite, { y: 15.5, out: true });
  b.cyl(7.2, 3.2, granite, { y0: 16.6, seg: 32 });
  b.lathe(domeProfile(7.6, 5.0, 12, 0.9), copper, { y: 19.8, seg: 40 });
  b.cyl(1.0, 1.4, 'whitePaint', { y0: 24.6, seg: 12 });
  b.lathe(domeProfile(1.2, 0.8, 6, 0.1), copper, { y: 26.0, seg: 12 });
  b.solid(17, 26, 17);
  // porticos at both ends (4 Doric columns + pediment)
  for (const s of [-1, 1]) {
    b.at({ x: s * (HL / 2), ry: (s * Math.PI) / 2 }, () => {
      b.box(15, 1.0, 6.5, granite, { y0: 0, z: 3.2 });
      b.colonnade(4, -5.4, 5.4, 5.8, 1.0, 8.6, 0.6, granite, { order: 'doric' });
      b.box(15.4, 1.6, 7.0, granite, { y0: 9.6, z: 3.3 });
      b.gable(7.2, 15.8, 3.4, granite, { y0: 11.2, z: 3.3, ry: Math.PI / 2 });
      b.collider(0, 6, 3.4, 7.5, 6, 3.4);
    });
  }

  // ---------------------------------------------------------------- North / South Market buildings
  for (const s of [-1, 1]) {
    const cz = s * 22.5, MW = 13, ML = 118, MH = 15;
    b.box(ML, MH, MW - 1.6, brick, { y0: 0, z: cz });
    b.solid(ML, MH, MW, { z: cz });
    for (const f of [-1, 1]) {
      b.at({ z: cz + (f * MW) / 2, ry: f > 0 ? 0 : Math.PI }, () => {
        const holes = [];
        for (let i = 0; i < 28; i++) {
          const x = -ML / 2 + 2.2 + i * ((ML - 4.4) / 27);
          holes.push({ x, y: 0.3, w: 2.6, h: 3.4, ground: true });
          for (let r = 0; r < 3; r++) holes.push({ x, y: 5.0 + r * 3.3, w: 1.4, h: 2.2 });
        }
        b.wall(ML, MH, 0.5, holes, brick);
        b.glaze(holes.filter((h) => h.ground), 'winModern', { recess: 0.2, litRatio: 0.85 });
        b.glaze(holes.filter((h) => !h.ground), 'winSashDark', { trim: 'granite', litRatio: 0.55 });
        b.box(ML + 0.1, 4.2, 0.2, 'granite', { y0: 0, z: 0.05 });
        b.box(ML + 0.2, 0.4, 0.4, 'granite', { y0: 4.2, z: 0.15 });
        // shop awnings
        b.inTier('mid', () => {
          for (let i = 0; i < 28; i += 1) {
            const x = -ML / 2 + 2.2 + i * ((ML - 4.4) / 27);
            b.box(2.8, 0.1, 1.3, ['awnRed', 'awnGreen', 'awnNavy'][i % 3], { x, y: 3.85, z: 0.75, rx: 0.32 });
          }
        });
      });
    }
    b.ring(ML, MW, [[0, 0], [0.3, 0.3], [0.5, 0.7], [0.1, 0.9]], 'granite', { y: MH, z: cz, out: true });
    b.hip(ML + 0.4, MW + 0.8, 4.2, 'slate', { y0: MH + 0.8, z: cz });
    b.inTier('mid', () => {
      for (let i = 0; i < 12; i++) for (const f of [-1, 1]) {
        const x = -ML / 2 + 8 + i * 9.3;
        b.at({ x, y: MH + 1.4, z: cz + f * 4.0, ry: f > 0 ? 0 : Math.PI }, () => {
          b.box(1.8, 1.8, 1.8, 'slate', { y0: 0, z: -0.4 });
          b.quad(1.0, 1.2, 'winSash', { y: 0.9, z: 0.52, uvRect: [0, 0, 0.5, 1] });
        });
      }
    });
  }
  // ---------------------------------------------------------------- pushcarts along the hall
  b.inTier('near', () => {
    for (const s of [-1, 1]) {
      for (let i = 0; i < 9; i++) {
        const x = -48 + i * 12, z = s * 11.2;
        b.at({ x, z }, () => {
          b.box(2.6, 1.0, 1.4, 'woodDark', { y0: 0.5 });
          for (const wx of [-1, 1]) b.cyl(0.3, 0.08, 'iron', { x: wx * 0.9, y: 0.3, z: 0.75, rx: Math.PI / 2, seg: 10 });
          for (const px of [-1.2, 1.2]) for (const pz of [-0.6, 0.6]) b.cyl(0.03, 1.6, 'iron', { x: px, y0: 1.5, z: pz, seg: 4 });
          b.gable(3.2, 2.0, 0.6, ['awnRed', 'awnGreen', 'awnNavy'][i % 3], { y0: 3.1 });
          b.box(2.2, 0.4, 1.0, ['awnRed', 'creamPaint', 'awnGreen'][(i + 1) % 3], { y0: 1.5 });
        });
      }
    }
  });
  return { lod: { near: 120, mid: 700, cull: 2400 } };
}
