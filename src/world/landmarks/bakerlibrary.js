import * as THREE from 'three';
import { sashWall, belt, vane } from './georgian.js';
import { vestibuleMaterial, glazedDoor } from './doors.js';

// Baker Library (Harvard Business School, Allston). Georgian Revival in red brick with white
// trim: a three-storey centre block with a six-column Ionic portico (podium, entablature,
// pediment with an oculus) and glazed doors on a lit hall, crowned by the white tower: a square
// stage with louvred arched openings, corner pilasters, balustrade and urns, an open octagonal
// belfry of columns, a copper bell dome and an arrow vane. Two-storey wings with arched
// ground-floor windows under slate hipped roofs and a dormer each, and quoined end pavilions.
// Fitted to the layout's site (43 x 32): local +z = Baker Lawn, +x along the front.

const POD = 1.0; // portico floor
const CX = 10, CF = 5, CB = -13, CH = 16.5; // centre block
const WF = 3, WB = -9, WH = 12.5; // wings x 10..17
const PX0 = 17, PX1 = 21.5, PF = 4, PB = -10, PH = 15.5; // end pavilions (taller than the wing ridges)

export default function build(b) {
  const L = b.lib;
  const brick = L.variant('brick', 'bk_brick', { rgb: [1.18, 0.98, 0.9], grime: 0.18, sat: 1.02 });
  const white = 'whitePaint';
  L.define('bk_void', { color: 0x141210, rough: 1, macro: 0 });
  L.define('bk_louvre', { color: 0xe6e4dd, rough: 0.7, macro: 0.08 });
  vestibuleMaterial(L, 'bk_vest');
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
  b.at({ z: CB, ry: Math.PI }, () => sashWall(b, CX * 2, CH, brick, { cols: 5, rows, ww: 1.4, margin: 1.6, paneTier: 'mid' }));
  // front behind the portico: a glazed double door under a fanlight, windows over
  b.at({ z: CF }, () => {
    const door = { x: 0, y: POD, w: 2.6, h: 4.6, door: true };
    sashWall(b, CX * 2, CH, brick, { cols: 5, rows, ww: 1.4, margin: 2.2, skip: (c, r) => c === 2 && r === 0, extra: [door] });
    glazedDoor(b, door, -0.32, { frame: 'iron', vest: 'bk_vest', transom: 1.1 });
    for (const sd of [-1, 1]) b.box(0.3, door.h + 0.2, 0.14, white, { x: sd * 1.45, y0: POD, z: 0.07, tier: 'mid' });
    b.box(3.4, 0.4, 0.3, white, { y0: POD + door.h + 0.1, z: 0.15, tier: 'mid' });
    belt(b, CX * 2, 5.7, white, 0.3, 0.1);
  });
  b.ring(CX * 2, d, [[0.12, 0], [0.12, 0.9], [0, 1.0]], 'granite', { y: 0, z: zc, out: true });
  b.ring(CX * 2, d, [[0, 0], [0.25, 0.15], [0.45, 0.4], [0.7, 0.7], [0.7, 0.95], [0, 1.0]], white, { y: CH - 1.0, z: zc, out: true });
  b.aoStrip(CX * 2, 1.0, { y: CH - 1.0, z: CF + 0.02, k: 0.35 });
  b.hip(CX * 2 + 0.8, d + 0.8, 4.6, 'slate', { y0: CH - 0.05, z: zc });
  // portico: six Ionic columns on a podium, entablature, pediment with an oculus
  const PZ = CF + 3.6, COLH = 10.6, EY = POD + COLH;
  b.box(19.4, POD, PZ + 1.2 - CF, 'granite', { y0: 0, z: (PZ + 1.2 + CF) / 2, tint: 0xe6e2da });
  b.solid(19.4, POD, PZ + 1.2 - CF, { y0: 0, z: (PZ + 1.2 + CF) / 2 });
  b.flight(12, 3, POD / 4, 0.5, 'granite', { z: PZ + 2.7, tint: 0xe6e2da });
  for (let i = 0; i < 3; i++) {
    const h = (POD * (i + 1)) / 4, z = PZ + 1.2 + (2.5 - i) * 0.5;
    b.solid(12, h, 0.5, { y0: 0, z });
  }
  b.colonnade(6, -8, 8, PZ, POD, COLH, 0.56, white, { order: 'ionic' });
  for (let i = 0; i < 6; i++) b.solid(1.1, COLH, 1.1, { x: -8 + i * 3.2, y0: POD, z: PZ });
  for (let i = 0; i < 6; i++) b.aoShape('blob', 2.0, 2.0, { x: -8 + i * 3.2, y: POD + 0.012, z: PZ, rx: -Math.PI / 2, k: 0.45 });
  for (const s of [-1, 1]) b.box(1.2, COLH, 0.6, white, { x: s * 9.2, y0: POD, z: CF + 0.3 }); // antae
  b.box(18.6, 0.6, PZ + 0.8 - CF, white, { y0: EY, z: (PZ + 0.8 + CF) / 2 });
  b.box(18.6, 0.9, PZ + 0.8 - CF, white, { y0: EY + 0.6, z: (PZ + 0.8 + CF) / 2, tint: 0xf4f3ef });
  b.box(19.2, 0.3, PZ + 1.2 - CF, white, { y0: EY + 1.5, z: (PZ + 1.2 + CF) / 2 });
  b.box(18.4, 0.25, 3.0, white, { y0: EY - 0.05, z: CF + 1.6, tint: 0xcfcdc6 }); // portico ceiling
  b.inTier('near', () => {
    for (let x = -9.2; x <= 9.21; x += 0.4) b.box(0.15, 0.18, 0.14, white, { x, y0: EY + 1.32, z: PZ + 0.86 }); // dentils
  });
  const pw = 9.6, ph = 3.2;
  const ped = new THREE.Shape();
  ped.moveTo(-pw, 0).lineTo(pw, 0).lineTo(0, ph).lineTo(-pw, 0);
  b.extrude(ped, PZ + 1.2 - CF, white, { y: EY + 1.8, z: PZ + 1.2 });
  const ang = Math.atan2(ph, pw), rl = Math.hypot(pw, ph);
  for (const s of [-1, 1]) b.box(rl + 0.3, 0.3, 0.5, white, { x: (s * pw) / 2, y: EY + 1.8 + ph / 2 + 0.1, z: PZ + 1.2, rz: -s * ang, tint: 0xf4f3ef, tier: 'mid' }); // raking cornices
  b.cyl(0.8, 0.1, 'glassDark', { y: EY + 2.9, z: PZ + 1.22, rx: Math.PI / 2, seg: 16, tier: 'mid' }); // oculus
  b.add(new THREE.TorusGeometry(0.92, 0.12, 6, 20), white, { y: EY + 2.9, z: PZ + 1.26, tier: 'mid' });
  b.gable(PZ + 0.8 - CF, pw * 2 + 0.5, ph + 0.1, 'slate', { y0: EY + 1.8, z: (PZ + 0.8 + CF) / 2 - 0.2, ry: Math.PI / 2 });
  b.aoStrip(18, 1.3, { y: EY, z: CF + 0.62, k: 0.5 });
  // the tower: a brick base out of the roof, then the white stages
  b.at({ y: CH, z: zc }, () => tower(b, brick, white));
}

/** A tall brick shaft out of the roof, the square white stage (louvred arched openings in reveals,
 * corner pilasters, cornice, balustrade, urns), the open octagonal belfry of columns round a louvred
 * core, the copper bell dome, then a small octagonal lantern with its own dome, ball and vane: four
 * stepped stages, the trim toned (shaded soffits, weathered paint low down). */
function tower(b, brick, white) {
  const BS = 6.4;
  b.box(BS + 0.4, 4.8, BS + 0.4, brick, { y0: 0 });
  b.ring(BS + 0.4, BS + 0.4, [[0, 0], [0.18, 0.12], [0.18, 0.4], [0, 0.5]], white, { y: 4.4, tint: 0xe9e6de, out: true });
  const BY = 4.9, BH = 6.2;
  b.box(BS - 1.0, BH, BS - 1.0, 'bk_void', { y0: BY });
  for (let k = 0; k < 4; k++) {
    b.at({ ry: (k * Math.PI) / 2 }, () => {
      b.at({ y: BY, z: BS / 2 }, () => {
        const hl = { x: 0, y: 0.8, w: 2.0, h: 4.5, arch: true };
        b.wall(BS, BH, 0.5, [hl], white);
        b.inTier('mid', () => {
          for (let y = hl.y + 0.3; y < hl.y + hl.h - 1.0; y += 0.34) b.box(hl.w, 0.05, 0.34, 'bk_louvre', { y, z: -0.3, rx: 0.7 });
          const r = hl.w / 2, ring = new THREE.Shape();
          ring.absarc(0, 0, r + 0.22, 0, Math.PI, false);
          ring.lineTo(-r, 0);
          ring.absarc(0, 0, r, Math.PI, 0, true);
          ring.lineTo(r + 0.22, 0);
          b.extrude(ring, 0.12, white, { y: hl.y + hl.h - r, z: 0.12 });
          b.box(0.34, 0.5, 0.2, white, { y0: hl.y + hl.h - 0.05, z: 0.1 });
          for (const sx of [-1, 1]) {
            b.box(0.55, BH - 0.3, 0.24, white, { x: sx * (BS / 2 - 0.28), y0: 0, z: 0.12, tint: 0xf3f1ec });
            b.box(0.72, 0.28, 0.36, white, { x: sx * (BS / 2 - 0.28), y0: BH - 0.58, z: 0.17, tint: 0xe4e1d9 });
          }
        });
        b.aoStrip(hl.w, 1.3, { y: hl.y + hl.h, z: -0.48, k: 0.6 });
        b.aoStrip(BS - 0.2, 0.9, { y: BH - 0.3, z: 0.26, k: 0.45 }); // the cornice's shadow on the stage
      });
    });
  }
  b.ring(BS, BS, [[0, 0], [0.25, 0.2], [0.42, 0.5], [0.42, 0.6], [0, 0.64]], white, { y: BY + BH - 0.3, tint: 0xe6e3db, out: true });
  const TY = BY + BH + 0.34;
  for (let k = 0; k < 4; k++) b.at({ ry: (k * Math.PI) / 2 }, () => b.balustrade(BS - 1.4, 0.9, white, { y0: TY, z: BS / 2 - 0.35, tier: 'mid' }));
  for (const sx of [-1, 1]) {
    for (const sz of [-1, 1]) {
      b.box(0.66, 0.95, 0.66, white, { x: sx * (BS / 2 - 0.33), y0: TY, z: sz * (BS / 2 - 0.33) });
      b.lathe([[0, 0], [0.28, 0.05], [0.32, 0.15], [0.18, 0.3], [0.36, 0.58], [0.38, 0.8], [0.2, 1.05], [0.07, 1.3], [0, 1.36]], white, { x: sx * (BS / 2 - 0.33), y: TY + 0.95, z: sz * (BS / 2 - 0.33), seg: 10, tier: 'mid' });
    }
  }
  // open octagonal belfry
  const OY = TY + 0.2, OH = 4.6, OR = 2.4;
  b.cyl(OR + 0.3, 0.3, white, { y0: OY - 0.1, seg: 8 });
  b.cyl(OR - 0.75, OH, 'bk_void', { y0: OY + 0.2, seg: 8 });
  b.inTier('mid', () => {
    for (let i = 0; i < 8; i++) {
      const a = (i / 8) * Math.PI * 2, f = a + Math.PI / 8;
      b.cyl(0.16, OH - 0.3, white, { x: Math.sin(a) * OR, y0: OY + 0.2, z: Math.cos(a) * OR, seg: 8 });
      b.box(0.4, 0.2, 0.4, white, { x: Math.sin(a) * OR, y0: OY + OH - 0.3, z: Math.cos(a) * OR, ry: a });
      b.at({ x: Math.sin(f) * (OR - 0.68), y: OY + 0.5, z: Math.cos(f) * (OR - 0.68), ry: f }, () => {
        for (let y = 0.2; y < 2.6; y += 0.34) b.box(1.1, 0.05, 0.3, 'bk_louvre', { y, rx: 0.7 });
      });
    }
  });
  b.cyl(OR + 0.35, 0.55, white, { y0: OY + OH - 0.1, seg: 8, tint: 0xe3e0d8 });
  b.cyl(OR + 0.48, 0.16, white, { y0: OY + OH + 0.45, seg: 8 });
  // copper bell dome, lantern knop, ball and vane
  const DY0 = OY + OH + 0.61;
  b.lathe([[OR + 0.2, DY0], [OR + 0.05, DY0 + 0.5], [OR - 0.4, DY0 + 1.4], [1.0, DY0 + 2.2], [0.4, DY0 + 2.7], [0.16, DY0 + 2.95]], 'copper', { seg: 24 });
  // the lantern: a ring on the dome's crown, eight slim columns round a dark core, cornice, a small
  // copper dome
  const LY = DY0 + 2.75, LH = 1.9, LR = 0.62;
  b.cyl(LR + 0.2, 0.22, white, { y0: LY, seg: 8 });
  b.cyl(LR - 0.22, LH, 'bk_void', { y0: LY + 0.2, seg: 8 });
  b.inTier('mid', () => {
    for (let i = 0; i < 8; i++) {
      const a = (i / 8) * Math.PI * 2;
      b.cyl(0.07, LH - 0.1, white, { x: Math.sin(a) * LR, y0: LY + 0.22, z: Math.cos(a) * LR, seg: 6 });
    }
  });
  b.cyl(LR + 0.22, 0.3, white, { y0: LY + LH + 0.1, seg: 8, tint: 0xe3e0d8 });
  b.lathe([[LR + 0.1, LY + LH + 0.4], [LR - 0.1, LY + LH + 0.75], [0.25, LY + LH + 1.1], [0.08, LY + LH + 1.3]], 'copper', { seg: 16 });
  b.sphere(0.2, 'gold', { y: LY + LH + 1.45, seg: 10, rings: 6 });
  vane(b, LY + LH + 1.6, 1.0);
}

function wing(b, brick, white, s) {
  const w = PX0 - CX, cx = s * (CX + w / 2), d = WF - WB, zc = (WF + WB) / 2;
  b.box(w, WH, d - 0.9, brick, { x: cx, y0: 0, z: zc });
  b.solid(w, WH + 4, d, { x: cx, y0: 0, z: zc });
  const rows = [{ y: 1.2, h: 3.8, arch: true }, { y: 6.6, h: 3.0 }];
  b.at({ x: cx, z: WF }, () => {
    sashWall(b, w, WH, brick, { cols: 2, rows, ww: 1.6, margin: 1.2 });
    belt(b, w, 5.6, white, 0.28, 0.1);
    b.aoStrip(w, 1.0, { y: WH - 0.8, z: 0.02, k: 0.35 });
  });
  b.at({ x: cx, z: WB, ry: Math.PI }, () => sashWall(b, w, WH, brick, { cols: 2, rows, ww: 1.6, margin: 1.2, paneTier: 'mid' }));
  b.box(w, 0.9, 0.3, 'granite', { x: cx, y0: 0, z: WF + 0.1 });
  b.box(w, 0.8, 0.75, white, { x: cx, y0: WH - 0.8, z: WF + 0.2 });
  b.box(w, 0.8, 0.75, white, { x: cx, y0: WH - 0.8, z: WB - 0.2 });
  // a slate gable along the wing, dying into the centre block and the pavilion at either end
  b.gable(w + 0.6, d + 1.4, 2.6, 'slate', { x: cx, y0: WH - 0.05, z: zc });
  b.inTier('mid', () => {
    for (let i = 0; i < 1; i++) {
      const x = cx;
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
  b.ring(w, d, [[0, 0], [0.25, 0.15], [0.55, 0.55], [0.55, 0.8], [0, 0.85]], white, { x: cx, y: PH - 0.85, z: zc, out: true });
  b.ring(w, d, [[0.1, 0], [0.1, 0.9], [0, 1.0]], 'granite', { x: cx, y: 0, z: zc, out: true });
  b.hip(w + 1.0, d + 1.0, 1.7, 'slate', { x: cx, y0: PH - 0.05, z: zc });
}
