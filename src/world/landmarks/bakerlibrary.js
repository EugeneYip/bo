import * as THREE from 'three';
import { sashWall, belt, cupola } from './georgian.js';

// Baker Library (Harvard Business School, Allston). Georgian Revival in red brick with white
// trim: a three-storey centre block with a six-column Ionic portico and pediment, crowned by a
// tall white tower (square stage, open octagonal belfry, copper dome, arrow vane); long two-storey
// wings with arched ground-floor windows under slate hipped roofs and dormers, and end pavilions.
// Phase 2 (HBS): nominal footprint w 100 x d 36, local +z = Baker Lawn (towards the river).
// Not placed until layout publishes the site. Test-rendered (uncommitted) at the brief anchor as
// { id: 'bakerlibrary', name: 'Baker Library', pos: { x: -2118.6, z: -1268.1 }, rot: 2.88, footprint: { w: 100, d: 36 } };
// re-fit pos / rot to the published lot and its front street before committing the entry.

const POD = 1.0; // portico floor
const CX = 14, CF = 6, CB = -14, CH = 16.5; // centre block
const WF = 4, WB = -10, WH = 12.5; // wings x 14..42
const PX0 = 42, PX1 = 50, PF = 6, PB = -12, PH = 16.5; // end pavilions (as tall as the centre: the wing roofs die into them)

export default function build(b) {
  const L = b.lib;
  const brick = L.variant('brick', 'bk_brick', { rgb: [1.24, 1.02, 0.92], grime: 0.16 });
  const white = 'whitePaint';
  centre(b, brick, white);
  for (const s of [-1, 1]) {
    wing(b, brick, white, s);
    pavilion(b, brick, white, s);
  }
  return { lod: { near: 130, mid: 850, cull: 3600 } };
}

function centre(b, brick, white) {
  const d = CF - CB, zc = (CF + CB) / 2;
  b.box(CX * 2 - 0.9, CH, d - 0.9, brick, { y0: 0, z: zc });
  b.solid(CX * 2, CH + 5, d, { y0: 0, z: zc });
  const rows = [{ y: 1.4, h: 3.6, arch: true }, { y: 6.6, h: 2.9 }, { y: 11.2, h: 2.4 }];
  for (const s of [-1, 1]) {
    b.at({ x: s * CX, z: zc, ry: (s * Math.PI) / 2 }, () => sashWall(b, d - 0.9, CH, brick, { cols: 4, rows, ww: 1.4, margin: 1.4, paneTier: 'mid' }));
  }
  b.at({ z: CB, ry: Math.PI }, () => sashWall(b, CX * 2, CH, brick, { cols: 7, rows, ww: 1.4, margin: 1.6, paneTier: 'mid' }));
  // front behind the portico: door with fanlight, windows over
  b.at({ z: CF }, () => {
    const door = { x: 0, y: POD, w: 2.6, h: 5.0, arch: true, door: true };
    sashWall(b, CX * 2, CH, brick, { cols: 5, rows, ww: 1.4, margin: 4, skip: (c, r) => c === 2 && r === 0, extra: [door] });
    b.glaze([door], 'door', { recess: 0.35 });
    belt(b, CX * 2, 5.7, white, 0.3, 0.1);
  });
  b.ring(CX * 2, d, [[0.12, 0], [0.12, 0.9], [0, 1.0]], 'granite', { y: 0, z: zc });
  b.ring(CX * 2, d, [[0, 0], [0.25, 0.15], [0.45, 0.4], [0.7, 0.7], [0.7, 0.95], [0, 1.0]], white, { y: CH - 1.0, z: zc });
  b.hip(CX * 2 + 0.8, d + 0.8, 4.6, 'slate', { y0: CH - 0.05, z: zc });
  // portico: six Ionic columns on a podium, entablature, pediment with an oculus
  const PZ = CF + 4.0, COLH = 10.6, EY = POD + COLH;
  b.box(25, POD, PZ + 1.2 - CF, 'granite', { y0: 0, z: (PZ + 1.2 + CF) / 2, tint: 0xe6e2da });
  b.solid(25, POD, PZ + 1.2 - CF, { y0: 0, z: (PZ + 1.2 + CF) / 2 });
  for (let i = 0; i < 3; i++) {
    const h = (POD * (i + 1)) / 4, z = PZ + 1.2 + (2.5 - i) * 0.5;
    b.box(14, h, 0.52, 'granite', { y0: 0, z, tint: 0xe6e2da });
    b.solid(14, h, 0.5, { y0: 0, z });
  }
  b.colonnade(6, -10, 10, PZ, POD, COLH, 0.62, white, { order: 'ionic' });
  for (let i = 0; i < 6; i++) b.solid(1.2, COLH, 1.2, { x: -10 + i * 4, y0: POD, z: PZ });
  b.box(22.4, 1.5, PZ + 0.8 - CF, white, { y0: EY, z: (PZ + 0.8 + CF) / 2 });
  b.box(23.0, 0.3, PZ + 1.2 - CF, white, { y0: EY + 1.5, z: (PZ + 1.2 + CF) / 2 });
  const pw = 11.5, ph = 3.6;
  const ped = new THREE.Shape();
  ped.moveTo(-pw, 0).lineTo(pw, 0).lineTo(0, ph).lineTo(-pw, 0);
  b.extrude(ped, PZ + 1.2 - CF, white, { y: EY + 1.8, z: PZ + 1.2 });
  b.cyl(0.9, 0.1, 'glassDark', { y: EY + 3.0, z: PZ + 1.22, rx: Math.PI / 2, seg: 16, tier: 'mid' }); // oculus
  b.cyl(1.1, 0.08, white, { y: EY + 3.0, z: PZ + 1.2, rx: Math.PI / 2, seg: 16, open: true, tier: 'mid' });
  b.gable(PZ + 0.8 - CF, pw * 2 + 0.5, ph + 0.1, 'slate', { y0: EY + 1.8, z: (PZ + 0.8 + CF) / 2 - 0.2, ry: Math.PI / 2 });
  b.aoStrip(22, 1.3, { y: EY, z: CF + 0.02, k: 0.5 });
  // the tower: square white stage on the roof ridge, then the cupola
  b.at({ y: CH + 2.6, z: zc }, () => {
    b.box(7.2, 6.0, 7.2, white, { y0: 0 });
    for (let k = 0; k < 4; k++) {
      b.at({ ry: (k * Math.PI) / 2 }, () => {
        for (const sx of [-1, 1]) b.box(0.6, 6.0, 0.25, white, { x: sx * 3.2, y0: 0, z: 3.6, tier: 'mid' });
        b.cyl(1.0, 0.06, 'glassDark', { y: 3.4, z: 3.62, rx: Math.PI / 2, seg: 16, tier: 'mid' }); // blind oculus
      });
    }
    b.ring(7.2, 7.2, [[0, 0], [0.35, 0.25], [0.5, 0.55], [0, 0.65]], white, { y: 6.0 });
    b.at({ y: 6.65 }, () => cupola(b, 5.6, { roof: 'copper' }));
  });
}

function wing(b, brick, white, s) {
  const w = PX0 - CX, cx = s * (CX + w / 2), d = WF - WB, zc = (WF + WB) / 2;
  b.box(w, WH, d - 0.9, brick, { x: cx, y0: 0, z: zc });
  b.solid(w, WH + 4, d, { x: cx, y0: 0, z: zc });
  const rows = [{ y: 1.2, h: 3.8, arch: true }, { y: 6.6, h: 3.0 }];
  b.at({ x: cx, z: WF }, () => {
    sashWall(b, w, WH, brick, { cols: 7, rows, ww: 1.6, margin: 1.2 });
    belt(b, w, 5.6, white, 0.28, 0.1);
    b.aoStrip(w, 1.0, { y: WH - 0.8, z: 0.02, k: 0.35 });
  });
  b.at({ x: cx, z: WB, ry: Math.PI }, () => sashWall(b, w, WH, brick, { cols: 7, rows, ww: 1.6, margin: 1.2, paneTier: 'mid' }));
  b.box(w, 0.9, 0.3, 'granite', { x: cx, y0: 0, z: WF + 0.1 });
  b.box(w, 0.8, 0.75, white, { x: cx, y0: WH - 0.8, z: WF + 0.2 });
  b.box(w, 0.8, 0.75, white, { x: cx, y0: WH - 0.8, z: WB - 0.2 });
  b.hip(w + 0.6, d + 1.4, 3.0, 'slate', { x: cx, y0: WH - 0.05, z: zc, ridge: w + 0.6 });
  b.inTier('mid', () => {
    for (let i = 0; i < 4; i++) {
      const x = cx + (i - 1.5) * 6.4;
      b.at({ x, y: WH + 0.4, z: WF + 0.2 }, () => {
        b.box(1.6, 1.8, 2.2, white, { y0: 0, z: -1.1 });
        b.quad(1.0, 1.2, 'winSash', { y: 0.95, z: 0.02, uvRect: [0.5, 0, 1, 1] });
        b.gable(1.9, 2.4, 0.8, 'slate', { y0: 1.8, z: -1.1, ry: Math.PI / 2 });
      });
    }
  });
}

function pavilion(b, brick, white, s) {
  const w = PX1 - PX0, cx = s * (PX0 + w / 2), d = PF - PB, zc = (PF + PB) / 2;
  b.box(w - 0.9, PH, d - 0.9, brick, { x: cx, y0: 0, z: zc });
  b.solid(w, PH + 4, d, { x: cx, y0: 0, z: zc });
  const rows = [{ y: 1.2, h: 3.8, arch: true }, { y: 6.6, h: 3.0 }, { y: 11.2, h: 2.4 }];
  b.at({ x: cx, z: PF }, () => sashWall(b, w, PH, brick, { cols: 1, rows, ww: 2.2, margin: 1 }));
  b.at({ x: s * PX1, z: zc, ry: (s * Math.PI) / 2 }, () => sashWall(b, d - 0.9, PH, brick, { cols: 4, rows, ww: 1.4, margin: 1.4, paneTier: 'mid' }));
  b.at({ x: cx, z: PB, ry: Math.PI }, () => sashWall(b, w, PH, brick, { cols: 1, rows, ww: 2.0, margin: 1, paneTier: 'mid' }));
  // white quoins at the front corners, cornice, hipped roof
  b.inTier('mid', () => {
    for (const sx of [-1, 1]) for (let k = 0; k < Math.floor((PH - 1.6) / 1.1); k++) b.box(k % 2 ? 0.6 : 0.95, 0.5, 0.12, white, { x: cx + (sx * w) / 2 - sx * (k % 2 ? 0.3 : 0.475), y0: 0.4 + k * 1.1, z: PF + 0.06 });
  });
  b.ring(w, d, [[0, 0], [0.25, 0.15], [0.55, 0.55], [0.55, 0.8], [0, 0.85]], white, { x: cx, y: PH - 0.85, z: zc });
  b.ring(w, d, [[0.1, 0], [0.1, 0.9], [0, 1.0]], 'granite', { x: cx, y: 0, z: zc });
  b.hip(w + 1.0, d + 1.0, 3.6, 'slate', { x: cx, y0: PH - 0.05, z: zc });
}
