import * as THREE from 'three';
import { equestrian, pedestal } from './statues.js';
import { onStreet } from '../roads.js';

// Old North Church (1723): Georgian brick nave with round-headed windows and a brick tower carrying
// the white multi-tier wooden steeple (~58 m). Local facade +z faces Salem Street.
// Steeple stages are open belfries: framed arched openings with real louvre slats, corner
// pilasters with caps, modillion cornices and turned urns.

const TWR = 7.4; // tower width

export default function build(b, def, ctx) {
  const L = b.lib;
  // weathered 1723 brick: browner, less saturated, sooty, with strong mortar relief
  const brick = L.variant('brickOld', 'on_brick', { rgb: [0.96, 0.86, 0.8], sat: 0.64, macro: 0.44, grime: 0.58, normalScale: 1.5, rough: 0.94, flood: { color: 0xffd7a6, intensity: 0.9, y0: 0, y1: 26, top: 0.3 } });
  const white = L.variant('whitePaint', 'on_white', { grime: 0.2, macro: 0.06, flood: { color: 0xfff2dc, intensity: 1.4, y0: 20, y1: 60, top: 0.8 } });
  L.define('on_void', { color: 0x16130f, rough: 0.95, ao: false });
  L.variant('slate', 'on_slate', { color: 0x8e959d, scale: 1.7, normalScale: 1.7, macro: 0.3, grime: 0.3 });
  L.define('on_lead', { color: 0x5d6266, metal: 0.35, rough: 0.55, macro: 0.2 });
  L.define('on_copper', { color: 0x4f8a76, metal: 0.3, rough: 0.6, macro: 0.3, grime: 0.3 });

  // ---------------------------------------------------------------- nave
  const NW = 15, NL = 25, NH = 12.5;
  const nz = -4.5; // nave centre
  b.box(NW - 1.6, NH, NL - 1.6, brick, { y0: 0, z: nz });
  b.solid(NW, NH + 6, NL, { z: nz });
  for (const s of [-1, 1]) {
    b.at({ x: (s * NW) / 2, z: nz, ry: (s * Math.PI) / 2 }, () => {
      const holes = [];
      for (let i = 0; i < 5; i++) {
        const x = -9.6 + i * 4.8;
        holes.push({ x, y: 1.2, w: 1.5, h: 3.0, arch: true });
        holes.push({ x, y: 6.0, w: 1.7, h: 4.6, arch: true });
      }
      b.wall(NL, NH, 0.6, holes, brick);
      b.glaze(holes, 'winFan', { trim: white, recess: 0.36, blinds: false, aoTop: 0.45 });
    });
  }
  // east end with Palladian window
  b.at({ z: nz - NL / 2, ry: Math.PI }, () => {
    const holes = [{ x: 0, y: 4.5, w: 2.4, h: 6, arch: true }, { x: -2.2, y: 4.5, w: 1.0, h: 4.0 }, { x: 2.2, y: 4.5, w: 1.0, h: 4.0 }];
    b.wall(NW, NH, 0.6, holes, brick);
    b.glaze(holes, 'winFan', { trim: white, recess: 0.36, blinds: false, aoTop: 0.45 });
  });
  // west end wall (mostly behind the tower)
  b.at({ z: nz + NL / 2 }, () => b.wall(NW, NH, 0.6, [], brick));
  for (const sx of [-1, 1]) for (const sz of [-1, 1]) quoins(b, 'graniteWarm', sx * (NW / 2), nz + sz * (NL / 2), sx, sz, NH, 0.62);
  // modillion cornice + slate gable roof with lead ridge
  b.ring(NW, NL, [[0, 0], [0.12, 0.1], [0.12, 0.3], [0.45, 0.42], [0.58, 0.68], [0.62, 0.8], [0.15, 0.9]], white, { y: NH - 0.25, z: nz, out: true });
  b.gable(NL + 0.6, NW + 1.2, 5.8, 'on_slate', { y0: NH + 0.6, z: nz, ry: Math.PI / 2 });
  // white eave boards along both slopes
  for (const s of [-1, 1]) b.box(0.12, 0.32, NL + 0.7, white, { x: s * (NW / 2 + 0.6), y0: NH + 0.42, z: nz });
  b.add(new THREE.CylinderGeometry(0.17, 0.17, NL + 0.7, 8).rotateX(Math.PI / 2), 'on_lead', { y: NH + 0.6 + 5.8 + 0.04, z: nz });
  for (const s of [-1, 1]) {
    b.box(0.5, 0.05, NL + 0.7, 'on_lead', { x: s * 0.22, y0: NH + 0.6 + 5.8 - 0.12, z: nz, rz: s * -0.6 });
    b.add(new THREE.CylinderGeometry(0.13, 0.13, NL + 0.8, 8, 1, false, 0, Math.PI).rotateX(Math.PI / 2), 'on_copper', { x: s * (NW / 2 + 0.75), y: NH + 0.5, z: nz, rz: Math.PI });
    // stepped lead flashing where the slope meets the tower
    for (let k = 0; k < 6; k++) b.box(0.9, 0.06, 0.35, 'on_lead', { x: s * (TWR / 2 - 0.2 - k * 0.0), y0: NH + 0.75 + k * 0.85 * (TWR / 2) / 3.7, z: nz + NL / 2 - 0.1, tier: 'mid' });
  }
  b.inTier('mid', () => {
    for (let i = 0; i < 26; i++) for (const s of [-1, 1]) b.box(0.4, 0.2, 0.2, white, { x: s * (NW / 2 + 0.22), y0: NH + 0.12, z: nz - NL / 2 + 0.5 + i * 0.96 });
  });

  // ---------------------------------------------------------------- brick tower
  const TW = TWR;
  const tz = nz + NL / 2 + TW / 2 - 0.4;
  const TH = 26;
  b.box(TW - 0.9, TH, TW - 0.9, brick, { y0: 0, z: tz });
  b.solid(TW, TH, TW, { z: tz });
  for (let k = 0; k < 4; k++) {
    if (k === 2) continue;
    b.at({ z: tz, ry: (k * Math.PI) / 2 }, () => {
      b.at({ z: TW / 2 + 0.01 }, () => {
        const holes = k === 0 ? [{ x: 0, y: 0, w: 2.4, h: 4.2, arch: true, door: true }, { x: 0, y: 7, w: 1.6, h: 3.6, arch: true }, { x: 0, y: 13.5, w: 1.4, h: 3.0, arch: true }, { x: 0, y: 19.5, w: 1.5, h: 3.4, arch: true }] : [...(k === 1 ? [{ x: 0, y: 0, w: 2.0, h: 3.7, arch: true, door: true }] : []), { x: 0, y: 7, w: 1.4, h: 3.2, arch: true }, { x: 0, y: 13.5, w: 1.3, h: 2.9, arch: true }, { x: 0, y: 19.5, w: 1.5, h: 3.4, arch: true }];
        b.wall(TW, TH, 0.4, holes, brick);
        b.glaze(holes.filter((h) => !h.door), 'winFan', { trim: white, recess: 0.26, blinds: false });
        b.glaze(holes.filter((h) => h.door), 'door', { recess: 0.3, trim: white });
        if (k === 0 || k === 1) {
          // doorway: Tuscan pilasters, entablature and a triangular pediment standing proud of the brick,
          // a fanlit panelled door, granite steps and a pair of lanterns
          const dw = k === 0 ? 2.4 : 2.0, dh = k === 0 ? 4.2 : 3.7;
          for (const sx of [-1, 1]) {
            b.box(0.42, dh + 0.3, 0.32, white, { x: sx * (dw / 2 + 0.36), y0: 0.25, z: 0.16 });
            b.box(0.56, 0.25, 0.42, white, { x: sx * (dw / 2 + 0.36), y0: 0.0, z: 0.2 });
            b.box(0.2, 0.3, 0.2, 'iron', { x: sx * (dw / 2 + 0.95), y0: 2.6, z: 0.3, tier: 'near' });
            b.box(0.26, 0.34, 0.26, 'lamp', { x: sx * (dw / 2 + 0.95), y0: 2.9, z: 0.3, tier: 'near' });
          }
          b.box(dw + 1.5, 0.5, 0.42, white, { y0: dh + 0.55, z: 0.2 });
          b.box(dw + 1.8, 0.14, 0.55, white, { y0: dh + 1.05, z: 0.26 });
          b.gable(0.55, dw + 1.8, 1.0, white, { y0: dh + 1.19, z: 0.26, ry: Math.PI / 2 });
          b.aoStrip(dw + 1.4, 0.6, { y: dh + 0.55, z: 0.37, k: 0.45, tier: 'near' });
          for (let st = 0; st < 3; st++) b.box(dw + 2.4 - st * 0.4, 0.17, 1.6 - st * 0.45, 'granite', { y0: st * 0.17 - 0.12, z: 0.8 - st * 0.22 });
        }
        // white string courses
        for (const y of [6.2, 12.6, 18.6]) b.box(TW + 0.3, 0.3, 0.25, white, { y0: y, z: 0.05, tier: 'mid' });
        for (const hl of holes) if (!hl.door) b.stain(hl.w + 0.6, 2.4, { x: hl.x, y: hl.y - 0.1, z: 0.012, k: 0.5 });
        for (const y of [6.2, 12.6, 18.6]) b.stain(TW, 1.6, { y, z: 0.012, k: 0.25 });
        b.stain(TW, 4.5, { y: TH - 0.3, z: 0.012, k: 0.75 });
      });
    });
  }
  for (const sx of [-1, 1]) for (const sz of [-1, 1]) quoins(b, 'graniteWarm', sx * (TW / 2 + 0.01), tz + sz * (TW / 2 + 0.01), sx, sz, TH, 0.62);
  b.ring(TW, TW, [[0, 0], [0.1, 0.1], [0.1, 0.35], [0.5, 0.5], [0.62, 0.78], [0.78, 0.98], [0.2, 1.08]], white, { y: TH - 0.3, z: tz, out: true });
  modillions(b, white, TW, TH - 0.08, tz, 0.55);

  // ---------------------------------------------------------------- white steeple
  b.at({ z: tz, y: TH + 0.78 }, () => {
    // stage 1: square belfry, balustraded base, open arched louvred bays, pilasters, cornice, urns
    const s1 = 6.2, h1 = 6.4;
    belfry(b, white, s1, h1, 0, 1.7, 3.8, 1.3);
    for (let k = 0; k < 4; k++) {
      b.at({ ry: (k * Math.PI) / 2 }, () => {
        b.box(s1 + 1.0, 0.9, 0.3, white, { y0: -0.75, z: s1 / 2 + 0.55 });
        b.box(s1 + 1.2, 0.14, 0.42, white, { y0: 0.15, z: s1 / 2 + 0.55 });
        for (const px of [-2.0, 0, 2.0]) b.box(1.5, 0.5, 0.06, white, { x: px, y0: -0.55, z: s1 / 2 + 0.72, tint: 0xd6d6d6, tier: 'mid' });
        for (const px of [-(s1 + 1.0) / 2, (s1 + 1.0) / 2]) b.box(0.5, 1.2, 0.5, white, { x: px, y0: -0.75, z: s1 / 2 + 0.55 });
      });
    }
    b.ring(s1, s1, [[0, 0], [0.1, 0.12], [0.1, 0.32], [0.42, 0.45], [0.55, 0.68], [0.32, 0.8]], white, { y: h1, out: true });
    modillions(b, white, s1, h1 + 0.2, 0, 0.4);
    for (const sx of [-1, 1]) for (const sz of [-1, 1]) urn(b, white, sx * 3.0, h1 + 0.8, sz * 3.0, 1.15);
    // stage 2: smaller square stage with arched louvred openings
    const y2 = h1 + 0.8, s2 = 4.4, h2 = 5.0;
    b.box(s2 + 0.5, 0.5, s2 + 0.5, white, { y0: y2 - 0.1 });
    belfry(b, white, s2, h2, y2 + 0.4, 1.4, 3.1, 0.75);
    b.ring(s2, s2, [[0, 0], [0.1, 0.1], [0.1, 0.28], [0.36, 0.4], [0.45, 0.58], [0.22, 0.68]], white, { y: y2 + 0.4 + h2, out: true });
    modillions(b, white, s2, y2 + 0.4 + h2 + 0.16, 0, 0.33);
    for (const sx of [-1, 1]) for (const sz of [-1, 1]) urn(b, white, sx * 2.15, y2 + h2 + 1.1, sz * 2.15, 0.8);
    // stage 3: octagonal lantern with arched openings between corner posts
    const y3 = y2 + h2 + 1.1;
    b.cyl(2.2, 0.45, white, { y0: y3 - 0.05, seg: 8 });
    b.cyl(1.7, 3.6, 'on_void', { y0: y3 + 0.4, seg: 8 });
    for (let i = 0; i < 8; i++) {
      const a = (i / 8) * Math.PI * 2;
      b.box(0.34, 3.6, 0.34, white, { x: Math.sin(a) * 1.9, y0: y3 + 0.4, z: Math.cos(a) * 1.9, ry: a });
      const c = (i / 8) * Math.PI * 2 + Math.PI / 8;
      b.at({ x: Math.sin(c) * 1.78, z: Math.cos(c) * 1.78, ry: c }, () => {
        b.pane(arch(1.05, 2.9), 'on_void', { y: y3 + 0.65, z: 0.02 });
        const ring = new THREE.Shape();
        ring.absarc(0, 0, 0.66, 0, Math.PI, false);
        ring.lineTo(-0.52, 0);
        ring.absarc(0, 0, 0.52, Math.PI, 0, true);
        ring.lineTo(0.66, 0);
        b.extrude(ring, 0.1, white, { y: y3 + 0.65 + 2.9 - 0.52, z: 0.04, tier: 'mid' });
      });
    }
    b.lathe([[1.9, 0], [2.1, 0.12], [2.1, 0.32], [2.35, 0.48], [2.4, 0.62], [1.8, 0.7]], white, { y: y3 + 4.0, seg: 8 });
    // spire on a moulded base, ball and weathervane
    const y4 = y3 + 4.7;
    b.cyl(1.75, 14.5, white, { y0: y4, r2: 0.12, seg: 8 });
    for (let i = 0; i < 8; i++) {
      const a = (i / 8) * Math.PI * 2;
      b.strut(new THREE.Vector3(Math.sin(a) * 1.78, y4 + 0.5, Math.cos(a) * 1.78), new THREE.Vector3(Math.sin(a) * 0.16, y4 + 14.3, Math.cos(a) * 0.16), 0.09, white, { tier: 'mid' });
    }
    for (const f of [0.3, 0.62]) {
      const rr = 1.75 + (0.12 - 1.75) * f + 0.06;
      b.lathe([[rr, 0], [rr + 0.08, 0.06], [rr + 0.08, 0.2], [rr, 0.26]], white, { y: y4 + 14.5 * f, seg: 8, tier: 'mid' });
    }
    b.lathe([[1.8, 0], [1.95, 0.15], [1.95, 0.4], [1.75, 0.55]], white, { y: y4, seg: 8 });
    b.cyl(0.08, 2.2, 'gold', { y0: y4 + 14.4, seg: 6 });
    b.sphere(0.32, 'gold', { y: y4 + 15.3 });
    {
      const pen = new THREE.Shape();
      pen.moveTo(0, 0.45).lineTo(2.3, 0.62).lineTo(1.85, 0).lineTo(2.3, -0.62).lineTo(0, -0.45).lineTo(0, 0.45);
      b.extrude(pen, 0.06, 'gold', { x: 0.12, y: y4 + 16.4, z: 0.03 });
      b.add(new THREE.ConeGeometry(0.22, 0.6, 4).rotateZ(Math.PI / 2), 'gold', { y: y4 + 16.4, x: -0.35 });
      b.cyl(0.05, 2.9, 'gold', { y: y4 + 16.4, x: 0.9, rz: Math.PI / 2, seg: 6 });
      b.box(2.2, 0.06, 0.06, 'gold', { y: y4 + 15.8 });
      b.box(0.06, 0.06, 2.2, 'gold', { y: y4 + 15.8 });
      for (const [x, z] of [[1.1, 0], [-1.1, 0], [0, 1.1], [0, -1.1]]) b.sphere(0.09, 'gold', { x, y: y4 + 15.83, z, seg: 8, rings: 6 });
    }
  });
  // ---------------------------------------------------------------- churchyard (keeps the nave in view)
  // north-east: memorial garden (brick paths, lawn beds, clipped box hedges) behind a low brick wall
  // with railings on Salem Street; south-west: brick-paved yard. Footprint widened to hold these.
  L.define('on_lawn', { pbr: 'leafy_grass', arm: true, scale: 2.4, rgb: [0.72, 0.98, 0.5], macro: 0.25, ao: false });
  L.define('on_hedge', { pbr: 'leafy_grass', arm: true, scale: 1.2, rgb: [0.38, 0.56, 0.27], macro: 0.3, normalScale: 2.0, ao: false });
  L.variant('brickOld', 'on_pave', { scale: 2.6, rgb: [0.9, 0.8, 0.74], sat: 0.7, grime: 0.1, macro: 0.2, normalScale: 0.8 });
  for (const sd of [-1, 1]) {
    const xa = sd * 8.6, xb = sd * 23.4, xm = (xa + xb) / 2, wd = Math.abs(xb - xa);
    b.box(wd, 0.08, 32, 'on_pave', { x: xm, y0: 0.15, z: -1 });
    if (sd < 0) {
      for (const [bz, bd] of [[-10, 11], [4.5, 10]]) {
        b.box(wd - 4, 0.12, bd, 'on_lawn', { x: xm, y0: 0.2, z: bz });
        for (const ex of [-1, 1]) b.box(0.6, 0.75, bd + 0.6, 'on_hedge', { x: xm + ex * ((wd - 4) / 2 + 0.3), y0: 0.2, z: bz });
        for (const ez of [-1, 1]) b.box(wd - 2.8, 0.75, 0.6, 'on_hedge', { x: xm, y0: 0.2, z: bz + ez * (bd / 2 + 0.3) });
      }
      // benches along the central path
      b.inTier('near', () => {
        for (const bz of [-2.5, 11.5]) {
          b.box(2.0, 0.08, 0.5, 'woodDark', { x: xm, y0: 0.62, z: bz });
          for (const ex of [-0.85, 0.85]) b.box(0.08, 0.45, 0.45, 'iron', { x: xm + ex, y0: 0.2, z: bz });
        }
      });
    }
    // boundary: low brick wall with granite coping + iron railing on Salem Street, taller wall behind
    b.box(wd, 0.9, 0.4, brick, { x: xm, y0: 0.15, z: 15.0 });
    b.box(wd + 0.1, 0.1, 0.52, 'graniteWarm', { x: xm, y0: 1.05, z: 15.0 });
    b.inTier('near', () => {
      for (let x = Math.min(xa, xb) + 0.2; x < Math.max(xa, xb) - 0.2; x += 0.14) b.box(0.035, 0.95, 0.035, 'iron', { x, y0: 1.15, z: 15.0 });
      b.box(wd, 0.05, 0.06, 'iron', { x: xm, y0: 2.05, z: 15.0 });
    });
    b.box(0.4, 2.1, 32, brick, { x: xb - sd * 0.2, y0: 0.15, z: -1 });
    b.box(0.52, 0.1, 32.1, 'graniteWarm', { x: xb - sd * 0.2, y0: 2.25, z: -1 });
    b.solid(wd, 1.9, 0.4, { x: xm, z: 15.0 });
    b.solid(0.4, 2.2, 32, { x: xb - sd * 0.2, z: -1 });
  }
  reveremall(b, brick, def, ctx);
  return { lod: { near: 120, mid: 700, cull: 2400 } };
}

function arch(w, h) {
  const s = new THREE.Shape();
  const r = w / 2;
  s.moveTo(-r, 0).lineTo(r, 0).lineTo(r, h - r);
  s.absarc(0, h - r, r, 0, Math.PI, false);
  s.lineTo(-r, 0);
  return s;
}

/** Alternating long/short quoin blocks proud of a vertical corner at (x, z); sx/sz = outward signs. */
function quoins(b, mat, x, z, sx, sz, h, ch) {
  b.inTier('mid', () => {
    for (let k = 0, y = 0.2; y + ch < h - 0.3; k++, y += ch) {
      const long = k % 2 === 0;
      const wx = long ? 1.0 : 0.55, wz = long ? 0.55 : 1.0;
      b.box(wx, ch - 0.06, wz, mat, { x: x - sx * (wx / 2 - 0.05), y0: y, z: z - sz * (wz / 2 - 0.05), tint: k % 3 === 1 ? 0xe4ddd2 : 0xffffff });
    }
  });
}

/** Modillion blocks under a square cornice of side s at height y (centre z0). */
function modillions(b, mat, s, y, z0, out) {
  b.inTier('mid', () => {
    const n = Math.max(4, Math.round(s / 0.95));
    for (let k = 0; k < 4; k++) {
      b.at({ z: z0, ry: (k * Math.PI) / 2 }, () => {
        for (let i = 0; i <= n; i++) b.box(0.24, 0.26, out, mat, { x: -s / 2 + (s * i) / n, y0: y, z: s / 2 + out / 2 });
      });
    }
  });
}

/** Square open belfry stage: dark void core, four framed walls with an arched opening each (louvre
 * slats + archivolt + keystone), corner pilasters with base and capital. */
function belfry(b, white, s, h, y0, ow, oh, sill) {
  b.box(s - 1.1, h, s - 1.1, 'on_void', { y0 });
  for (let k = 0; k < 4; k++) {
    b.at({ ry: (k * Math.PI) / 2 }, () => {
      b.at({ y: y0, z: s / 2 }, () => {
        const holes = [{ x: 0, y: sill, w: ow, h: oh, arch: true }];
        b.wall(s, h, 0.6, holes, white);
        b.glaze(holes.map((o) => ({ ...o, open: true })), null, { trim: white });
        b.pane(arch(ow, oh), 'on_void', { y: sill, z: -0.62 });
        b.aoStrip(ow, 1.2, { y: sill + oh, z: -0.58, k: 0.6 });
        // louvre slats, tilted, clipped to the arch
        const r = ow / 2, spring = sill + oh - r;
        b.inTier('mid', () => {
          for (let y = sill + 0.18; y < sill + oh - 0.12; y += 0.26) {
            const w = y <= spring ? ow : 2 * Math.sqrt(Math.max(0, r * r - (y - spring) ** 2));
            if (w < 0.2) continue;
            b.box(w - 0.04, 0.07, 0.3, white, { y, z: -0.32, rx: -0.55, tint: 0xb9b5ac });
          }
        });
        b.box(ow + 0.3, 0.14, 0.32, white, { y0: sill - 0.14, z: 0.05 });
        for (const x of [-(s / 2 - 0.3), s / 2 - 0.3]) {
          b.box(0.55, h, 0.22, white, { x, y0: 0, z: 0.11, tier: 'mid' });
          b.box(0.72, 0.3, 0.32, white, { x, y0: 0, z: 0.14, tier: 'mid' });
          b.box(0.72, 0.32, 0.32, white, { x, y0: h - 0.42, z: 0.14, tier: 'mid' });
        }
      });
    });
  }
}

/** Turned urn on a square plinth: foot, gadrooned belly, neck, lid and flame finial. */
function urn(b, mat, x, y, z, k) {
  b.box(0.56 * k, 0.3 * k, 0.56 * k, mat, { x, y0: y, z, tier: 'mid' });
  b.box(0.64 * k, 0.06 * k, 0.64 * k, mat, { x, y0: y + 0.3 * k, z, tier: 'mid' });
  const p = [[0.24, 0], [0.24, 0.06], [0.14, 0.12], [0.09, 0.24], [0.12, 0.3], [0.25, 0.44], [0.31, 0.58], [0.3, 0.7], [0.2, 0.82], [0.11, 0.9], [0.15, 0.94], [0.2, 0.98], [0.1, 1.04], [0.06, 1.14], [0.1, 1.24], [0.07, 1.34], [0.11, 1.42], [0.02, 1.68], [0, 1.72]];
  b.lathe(p.map(([r, h]) => [r * k, h * k]), mat, { x, y: y + 0.36 * k, z, seg: 20, tier: 'mid' });
}

/** The Paul Revere Mall (the brick plaza between Salem, Hanover and Fleet streets, local x 27..66):
 * granite-banded paving with a sett walk on the axis, tree pits for the linden rows (planted by
 * vegetation from def.plant), benches facing the walk, acorn lamps, and a bronze equestrian statue
 * on a granite pedestal at the Fleet Street end, riding toward the church. */
function reveremall(b, brick, def, ctx) {
  const L = b.lib;
  L.define('on_bronze', { color: 0x3a3226, metal: 0.75, rough: 0.36, noise: 1.0, macro: 0.15, envBoost: 1.3, patina: { color: 0x5d9a83, amount: 0.8 } });
  L.define('on_tablet', { color: 0x3b3a2c, metal: 0.7, rough: 0.42, macro: 0.1, patina: { color: 0x5d9a83, amount: 0.55 } });
  L.define('on_pedestal', { color: 0xbab5aa, rough: 0.6, noise: 0.6, macro: 0.12, grime: 0.35 });
  L.define('on_acorn', { color: 0xbdb8ab, emissive: 0xffd9a0, emIntensity: 2.4, emDay: 0, rough: 0.18, metal: 0.15 });
  const AZ = 3; // axis
  // paving: sett walk on the axis, granite cross bands, edging
  // light warm granite setts (the stock cobble reads as a dark runner against the brick)
  L.define('on_setts', { pbr: 'cobblestone_floor_04', scale: 2.4, color: 0xffffff, rough: 0.9, macro: 0.18 });
  b.box(33, 0.06, 3.6, 'on_setts', { x: 47.5, y0: 0.16, z: AZ, tint: 0xf6e4d2 });
  for (const e of [-1, 1]) b.box(33, 0.08, 0.42, 'granite', { x: 47.5, y0: 0.16, z: AZ + e * 2.0, tier: 'mid', tint: 0xd8cfc4 });
  // brick side walls on the Mall's long edges (the park outline in local metres): granite coping,
  // piers every ~6.5 m and framed bronze tablets facing the Mall
  // the park outline runs into the street at its corners: trim each wall end back until it clears
  // the paved width (carriageway + sidewalk) of every street by 0.8 m
  const g = ctx?.world?.roadGraph;
  const cr = Math.cos(def?.rot ?? 0), sr = Math.sin(def?.rot ?? 0);
  const paved = (x, z) => !!(g && def?.pos) && onStreet(g, def.pos.x + x * cr + z * sr, def.pos.z - x * sr + z * cr, 0.8);
  const mallWall = (ax0, az0, bx0, bz0) => {
    const L0 = Math.hypot(bx0 - ax0, bz0 - az0), ux = (bx0 - ax0) / L0, uz = (bz0 - az0) / L0;
    let t0 = 0, t1 = L0;
    while (t0 < L0 * 0.4 && paved(ax0 + ux * t0, az0 + uz * t0)) t0 += 0.5;
    while (t1 > L0 * 0.6 && paved(ax0 + ux * t1, az0 + uz * t1)) t1 -= 0.5;
    const ax = ax0 + ux * t0, az = az0 + uz * t0, bx = ax0 + ux * t1, bz = az0 + uz * t1;
    const dx = bx - ax, dz = bz - az, len = Math.hypot(dx, dz);
    const ry = Math.atan2(-dz, dx);
    const nx = Math.sin(ry), nz = Math.cos(ry);
    const sd = Math.sign((47 - (ax + bx) / 2) * nx + (AZ - (az + bz) / 2) * nz) || 1;
    b.at({ x: (ax + bx) / 2 + nx * sd * 0.3, y: 0.16, z: (az + bz) / 2 + nz * sd * 0.3, ry }, () => {
      b.box(len, 2.3, 0.42, brick, {});
      b.box(len + 0.1, 0.12, 0.58, 'granite', { y0: 2.3 });
      b.solid(len, 2.6, 0.6, { y0: -0.16 });
      b.stain(len, 1.4, { y: 2.29, z: sd * 0.215, ry: sd > 0 ? 0 : Math.PI, k: 0.5 });
      const np = Math.max(2, Math.round(len / 6.5));
      for (let i = 0; i <= np; i++) {
        const x = -len / 2 + (len * i) / np;
        b.box(0.72, 2.62, 0.62, brick, { x });
        b.box(0.88, 0.14, 0.76, 'granite', { x, y0: 2.62 });
        if (i < np) {
          const tx = x + len / np / 2;
          b.at({ x: tx, y: 1.45, z: sd * 0.215, ry: sd > 0 ? 0 : Math.PI }, () => {
            b.box(0.95, 1.2, 0.05, 'on_tablet', {});
            b.box(0.8, 1.05, 0.02, 'on_tablet', { z: 0.03, tint: 0x8a8a8a });
            for (let k = 0; k < 5; k++) b.box(k === 0 ? 0.5 : 0.66, 0.03, 0.012, 'on_tablet', { y: 0.32 - k * 0.15, z: 0.045, tint: 0xd0d0d0, tier: 'near' });
          });
        }
      }
    });
  };
  mallWall(40.2, -15.2, 66.4, -1.8);
  mallWall(36.7, 20.9, 61.4, 14.5);
  for (let x = 33; x <= 62; x += 6.5) b.box(0.55, 0.07, 22, 'granite', { x, y0: 0.16, z: AZ + 1, tier: 'mid' });
  // tree pits (granite curbs + iron grates) behind the bench rows
  for (const tz of [AZ - 9, AZ + 9]) {
    for (const tx of [36.25, 42.75, 49.25, 55.75]) {
      b.ring(1.7, 1.7, [[0, 0], [0, 0.14], [-0.18, 0.14], [-0.18, 0.04]], 'granite', { x: tx, y: 0.16, z: tz, tier: 'mid', caps: 'none', out: true }); // (a curb with its inner face, no cap over the grate)
      b.box(1.36, 0.04, 1.36, 'iron', { x: tx, y0: 0.2, z: tz, tier: 'mid' });
    }
  }
  b.inTier('near', () => {
    for (const side of [-1, 1]) {
      const bz = AZ + side * 6.4;
      for (const bx of [36.25, 42.75, 49.25]) {
        // bench: slatted seat and back facing the walk, cast-iron ends
        const x = bx + 3.25;
        for (let k = 0; k < 4; k++) b.box(1.9, 0.04, 0.09, 'woodDark', { x, y0: 0.62, z: bz - side * (-0.18 + k * 0.12) });
        for (let k = 0; k < 3; k++) b.box(1.9, 0.08, 0.035, 'woodDark', { x, y0: 0.78 + k * 0.13, z: bz + side * 0.27, rx: side * 0.2 });
        for (const ex of [-0.85, 0.85]) b.box(0.06, 0.62, 0.55, 'iron', { x: x + ex, y0: 0.16, z: bz });
      }
      // acorn lamp standards between the benches
      for (const lx of [36.25, 49.25, 62]) {
        const z = AZ + side * 7.6;
        b.cyl(0.17, 0.6, 'iron', { x: lx, y0: 0.16, z, seg: 8 });
        b.cyl(0.06, 3.3, 'iron', { x: lx, y0: 0.7, z, seg: 6, r2: 0.045 });
        b.cyl(0.2, 0.12, 'iron', { x: lx, y0: 3.95, z, seg: 8 });
        b.add(new THREE.SphereGeometry(0.26, 10, 8).scale(1, 1.45, 1), 'on_acorn', { x: lx, y: 4.42, z });
        b.add(new THREE.ConeGeometry(0.16, 0.3, 8), 'iron', { x: lx, y: 4.92, z });
      }
    }
  });
  // equestrian statue on a moulded granite pedestal (generic horse and rider in patinated bronze), turned
  // three-quarters toward Fleet Street so the walking silhouette reads from the street end of the Mall
  const SX = 58.5, SZ = AZ - 4.6;
  b.collider(SX, 1.6, SZ, 2.3, 1.6, 2.3);
  b.at({ x: SX, y: 0.16, z: SZ, ry: -0.95 }, () => {
    const top = pedestal(b, 3.0, 1.3, 2.0, 'on_pedestal', 'on_tablet', { back: true });
    b.aoShape('blob', 5.2, 3.6, { y: 0.012, rx: -Math.PI / 2, k: 0.5 });
    b.at({ y: top, ry: Math.PI / 2, s: 1.15 }, () => equestrian(b, 'on_bronze', { hat: 'tricorn', arm: 'raised' }));
  });
}
