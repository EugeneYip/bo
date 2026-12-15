import * as THREE from 'three';
import { carvedTextMaps, domeStoneMaps } from './textures.js';

// The Great Dome campus court: limestone neoclassical ranges wrapped around a lawn court that
// opens south to the river, with the Pantheon-like stepped dome and a ten-column Ionic portico on
// the north side. Local +z = south (river), dome building at local z ≈ -44.
// Facades: rusticated ground storey, giant pilaster order framing tall steel-sash bays with bronze
// spandrels, attic windows, modillion cornice and a parapet with pedestals over each pilaster.

const H = 24;
// carved in the attic between the pilaster strips
const NAMES = ['ARISTOTLE', 'NEWTON', 'FRANKLIN', 'PASTEUR', 'LAVOISIER', 'FARADAY', 'ARCHIMEDES', 'DA VINCI', 'DARWIN', 'COPERNICUS'];

export default function build(b) {
  const L = b.lib;
  const stone = L.variant('limestone', 'mit_stone', { rgb: [0.94, 0.92, 0.88], macro: 0.26, courseVar: 0.11, grime: 0.5, soilH: 2.5, flood: { color: 0xfff0dc, intensity: 0.85, y0: 0, y1: 30, top: 0.4 } });
  // dome: smooth pale limestone (no block coursing); drum and attic in slightly different stone
  const dome = 'mit_dome';
  const dsm = domeStoneMaps();
  L.define('mit_dome', { mapTex: dsm.map, normalTex: dsm.normalMap, normalScale: 1.5, scale: 7.2, color: 0xbfc0b6, rough: 0.86, macro: 0.4, grime: 0.7, courses: 8, courseVar: 0.07, sat: 0.85, flood: { color: 0xf2f6ff, intensity: 1.7, y0: 24, y1: 52, top: 1.0 } });
  const drum = L.variant('limestone', 'mit_drum', { color: 0xcfcbbf, grime: 0.5, macro: 0.26, flood: { color: 0xf2f6ff, intensity: 1.5, y0: 24, y1: 40, top: 0.8 } });
  const attic = L.variant('marble', 'mit_attic', { color: 0xefe9de, rough: 0.7, grime: 0.16, flood: { color: 0xfff0dc, intensity: 0.85, y0: 0, y1: 30, top: 0.4 } });
  L.variant('limestone', 'mit_step', { color: 0xd9d3c7, grime: 0.08 });
  // wings: warmer, more weathered courses; portico columns: smooth, paler dressed stone
  const wing = L.variant('limestone', 'mit_wing', { rgb: [0.98, 0.92, 0.83], macro: 0.34, courseVar: 0.14, grime: 0.55, soilH: 2.5, flood: { color: 0xfff0dc, intensity: 0.85, y0: 0, y1: 30, top: 0.4 } });
  const colStone = L.variant('marble', 'mit_col', { color: 0xf1ece2, rough: 0.66, grime: 0.18, macro: 0.1, flood: { color: 0xfff0dc, intensity: 0.85, y0: 0, y1: 30, top: 0.4 } });
  const names = carvedTextMaps(NAMES, { w: 4096, h: 160, fill: 0.74, base: '#ece6da', ink: '#6f6556' });
  L.define('mit_names', { mapTex: names.map, normalTex: names.normalMap, normalScale: 2.6, uv: 'keep', color: 0xefe9de, rough: 0.72, macro: 0.08, grime: 0.16, flood: { color: 0xfff0dc, intensity: 0.85, y0: 0, y1: 30, top: 0.4 } });
  L.define('mit_bronze', { color: 0x4f3d2b, metal: 0.55, rough: 0.48, macro: 0.08 });
  L.define('mit_lawn', { pbr: 'leafy_grass', arm: true, scale: 3.2, rgb: [0.74, 1.0, 0.52], macro: 0.34, ao: false });

  // ---------------------------------------------------------------- ranges around the court
  // north range (behind the dome), east and west wings along the court
  block(b, stone, 0, -48, 196, 28, H, [0, 1, 2, 3]);
  for (const s of [-1, 1]) block(b, wing, s * 58, 10, 28, 88, H, [0, 1, 2, 3]); // south ends stop short of Memorial Drive

  // ---------------------------------------------------------------- dome building + portico
  const DZ = -44;
  const FZ = -24; // front face of the dome building
  block(b, stone, 0, DZ + 2, 62, 36, 27, [0, 1, 3]);
  // stepped drum + Pantheon-like dome with stepped rings
  const y0 = 30.0;
  b.cyl(18.2, y0 + 5.9 - 27, drum, { y0: 27, z: DZ, seg: 56 });
  b.lathe([[18.2, 0], [18.75, 0.25], [18.75, 0.65], [18.3, 0.85]], drum, { y: y0 + 4.85, z: DZ, seg: 56 });
  b.inTier('mid', () => {
    // pilaster strips on the drum
    for (let i = 0; i < 24; i++) {
      const a = (i / 24) * Math.PI * 2;
      b.box(0.9, y0 + 4.6 - 27, 0.3, drum, { x: Math.sin(a) * 18.3, y0: 27.2, z: DZ + Math.cos(a) * 18.3, ry: a });
    }
  });
  // five stepped rings (Pantheon-style) with small drip edges, then the smooth shell
  const dy = y0 + 5.9;
  const STEP_N = 5, STEP_IN = 0.75, STEP_H = 0.95;
  for (let k = 0; k < STEP_N; k++) {
    const r = 17.9 - k * STEP_IN, y = k * STEP_H;
    const g = b.lathe([[r, y], [r, y + STEP_H - 0.12], [r + 0.08, y + STEP_H - 0.06], [r + 0.04, y + STEP_H], [r - STEP_IN, y + STEP_H]], drum, { y: dy, z: DZ, seg: 64 });
    // risers in soft shade, treads catching the sky
    const col = g.attributes.color, pp = g.attributes.position;
    for (let i = 0; i < pp.count; i++) {
      const ly = pp.getY(i) - dy - y;
      const kk = ly < STEP_H - 0.13 ? 0.58 + 0.2 * (ly / STEP_H) : 1.08;
      col.setXYZ(i, col.getX(i) * kk, col.getY(i) * kk, col.getZ(i) * kk);
    }
  }
  const prof = [];
  const y1 = STEP_N * STEP_H;
  for (let i = 0; i <= 16; i++) {
    const y = y1 + (i / 16) * (12.7 - y1);
    prof.push([Math.max(4.2, Math.min(17.9 - STEP_N * STEP_IN, 16.6 * Math.sqrt(Math.max(0, 1 - (y / 13) ** 2)))), y]);
  }
  b.lathe(prof, dome, { y: dy, z: DZ, seg: 72 });
  // flat crown with a raised curb ring and the glazed oculus (no lantern on the Great Dome)
  const ty = dy + 12.7;
  b.lathe([[4.2, -0.2], [5.6, -0.1], [5.6, 0.75], [5.2, 0.82], [5.2, 1.55], [5.4, 1.65], [5.4, 1.9], [3.5, 1.96], [3.5, 0.3]], drum, { y: ty, z: DZ, seg: 56 });
  b.lathe([[3.5, 0.3], [2.4, 0.42], [0.01, 0.55]], 'glassDark', { y: ty, z: DZ, seg: 32 });
  b.inTier('mid', () => {
    for (let i = 0; i < 8; i++) b.box(3.5, 0.06, 0.08, 'mit_bronze', { y: ty + 0.48, z: DZ, ry: (i * Math.PI) / 8, rz: 0.04 });
  });

  // portico: steps, stylobate, ten Ionic columns (two rows), full entablature, attic
  for (let i = 0; i < 12; i++) {
    const D = 12.6 - i * 0.42; // top step (stylobate) runs under both column rows
    b.box(46, 0.2, D, 'mit_step', { y0: i * 0.2, z: FZ + D / 2 });
    b.quad(46, 0.15, 'mit_step', { y: i * 0.2 + 0.08, z: FZ + D + 0.004, tint: 0x77736c });
    b.aoStrip(46, 0.14, { y: i * 0.2 + 0.155, z: FZ + D + 0.008, k: 0.6 });
    b.box(46.02, 0.045, 0.05, 'mit_step', { y0: i * 0.2 + 0.155, z: FZ + D + 0.025, tint: 0xf4f1ea, tier: 'mid' });
  }
  b.collider(0, 1.2, FZ + 6.3, 23, 1.2, 6.3);
  const CZ = FZ + 6.6, cy = 2.4, ch = 15.2;
  b.colonnade(10, -20.25, 20.25, CZ, cy, ch, 0.98, colStone, { order: 'ionic' });
  b.colonnade(10, -20.25, 20.25, FZ + 2.4, cy, ch, 0.98, colStone, { order: 'ionic', tier: 'mid', proxy: false });
  for (let i = 0; i < 10; i++) b.collider(-20.25 + i * 4.5, cy + ch / 2, CZ, 0.98, ch / 2, 0.98);
  // portico back wall: tall bronze-framed entrance and windows, in shadow
  b.at({ y: cy, z: FZ + 0.32 }, () => {
    const holes = [];
    for (let i = 0; i < 9; i++) holes.push({ x: -18 + i * 4.5, y: 0, w: 2.4, h: i === 4 ? 7.5 : 6.0 });
    for (let i = 0; i < 9; i++) holes.push({ x: -18 + i * 4.5, y: 8.6, w: 2.0, h: 4.4 });
    b.wall(44, ch, 0.3, holes, stone, { tint: 0xb8b2a8 });
    b.glaze(holes, 'winSteel', { recess: 0.25, trim: stone, litRatio: 0.3, aoTop: 0.55 });
  });
  const ey = cy + ch;
  const ED = 8.4, EZ = FZ + ED / 2 - 0.2;
  b.box(45.2, 0.55, ED, stone, { y0: ey, z: EZ });
  b.box(45.6, 0.6, ED + 0.2, stone, { y0: ey + 0.55, z: EZ + 0.1 });
  b.box(45.2, 1.4, ED, stone, { y0: ey + 1.15, z: EZ, tint: 0xf4f0e8 });
  b.inTier('mid', () => {
    for (let x = -22.4; x <= 22.4; x += 0.55) b.box(0.28, 0.32, 0.3, stone, { x, y0: ey + 2.55, z: EZ + ED / 2 + 0.12 });
  });
  b.ring(45.2, ED, [[0, 0], [0.25, 0.1], [0.35, 0.4], [0.9, 0.55], [1.0, 0.85], [0.9, 0.95], [0, 1.0]], stone, { y: ey + 2.55, z: EZ, out: true });
  b.box(43.4, 5.2, ED - 1.2, attic, { y0: ey + 3.55, z: EZ - 0.4 });
  {
    const zf = EZ - 0.4 + (ED - 1.2) / 2;
    b.quad(40.5, 1.68, 'mit_names', { y: ey + 6.0, z: zf + 0.012 });
    for (const [fy, fh] of [[ey + 6.84, 0.26], [ey + 4.92, 0.24]]) b.box(41.2, fh, 0.22, attic, { y0: fy, z: zf + 0.11 });
    b.aoStrip(40.5, 0.5, { y: ey + 6.84, z: zf + 0.016, k: 0.5 });
  }
  b.inTier('mid', () => {
    // attic: recessed panels between pilaster strips
    for (let i = 0; i < 11; i++) b.box(0.9, 4.2, 0.2, attic, { x: -20.25 + i * 4.05, y0: ey + 3.8, z: EZ - 0.4 + (ED - 1.2) / 2 + 0.1 });
  });
  b.ring(43.4, ED - 1.2, [[0, 0], [0.3, 0.3], [0.45, 0.6], [0.1, 0.75]], stone, { y: ey + 8.0, z: EZ - 0.4, out: true });
  // soffit shade under the portico ceiling (coffered)
  b.box(44.6, 0.1, ED - 0.4, stone, { y0: ey - 0.08, z: EZ, tint: 0x8a8a8a });
  b.inTier('mid', () => {
    for (let x = -20.25; x <= 20.3; x += 4.5) b.box(0.5, 0.45, ED - 0.6, stone, { x, y0: ey - 0.5, z: EZ, tint: 0x9a9a9a });
  });

  // ---------------------------------------------------------------- the lawn court (Killian-style)
  // mowing stripes: alternating light/dark strips running toward the portico (one material, tints only)
  for (const s of [-1, 1]) {
    for (let i = 0; i < 11; i++) {
      const x = s * (2.5 + (i + 0.5) * (40.5 / 11));
      b.box(40.5 / 11, 0.08, 79, 'mit_lawn', { x, y0: 0.16, z: 14.5, tint: (i + (s > 0 ? 1 : 0)) % 2 ? 0xffffff : 0xdde6cf });
    }
  }
  // clipped hedges along the wing foundations
  L.define('mit_hedge', { pbr: 'leafy_grass', arm: true, scale: 1.4, rgb: [0.42, 0.62, 0.3], macro: 0.3, normalScale: 2.0, ao: false });
  for (const s of [-1, 1]) {
    b.box(1.3, 1.0, 70, 'mit_hedge', { x: s * 43.2, y0: 0.16, z: 17 });
    b.box(1.5, 0.12, 70.2, 'mit_hedge', { x: s * 43.2, y0: 1.1, z: 17, tint: 0xd8e8c8, tier: 'mid' });
  }
  b.box(5, 0.1, 79, 'granite', { y0: 0.17, z: 14.5 });
  for (const s of [-1, 1]) b.box(0.35, 0.16, 79, 'granite', { x: s * 2.7, y0: 0.17, z: 14.5, tier: 'mid' });
  b.box(86.4, 0.16, 0.35, 'granite', { y0: 0.17, z: 54 - 0.2, tier: 'mid' });
  // gravel walks along the hedges and across the court, granite-edged
  L.define('mit_gravel', { pbr: 'cobblestone_floor_04', scale: 1.2, color: 0xcfc6b4, rough: 0.95, macro: 0.2 });
  for (const s of [-1, 1]) {
    b.box(3.0, 0.1, 79, 'mit_gravel', { x: s * 40.6, y0: 0.18, z: 14.5 });
    b.box(0.22, 0.13, 79, 'granite', { x: s * 39.0, y0: 0.18, z: 14.5, tier: 'mid' });
    b.box(37.5, 0.1, 2.6, 'mit_gravel', { x: s * 20.85, y0: 0.18, z: 30 });
    for (const e of [-1, 1]) b.box(37.5, 0.13, 0.2, 'granite', { x: s * 20.85, y0: 0.18, z: 30 + e * 1.4, tier: 'mid' });
  }
  courtFurniture(b, FZ);
  return { lod: { near: 150, mid: 900, cull: 3200 } };
}

function archShape(w, h) {
  const s = new THREE.Shape();
  const r = w / 2;
  s.moveTo(-r, 0).lineTo(r, 0).lineTo(r, h - r);
  s.absarc(0, h - r, r, 0, Math.PI, false);
  s.lineTo(-r, 0);
  return s;
}

/** Limestone range: core box, facades, frieze, modillion cornice, parapet. */
function block(b, stone, cx, cz, w, d, h, sides) {
  b.box(w - 2.8, h, d - 2.8, stone, { x: cx, y0: 0, z: cz });
  b.solid(w, h + 2, d, { x: cx, z: cz });
  b.at({ x: cx, z: cz }, () => {
    for (const k of sides) {
      const len = k % 2 === 0 ? w : d;
      const off = k % 2 === 0 ? d / 2 : w / 2;
      b.at({ ry: (k * Math.PI) / 2 }, () => b.at({ z: off - 0.3 }, () => facade(b, stone, len, h)));
    }
    // frieze band, crown moulding (1.2 m projection), parapet with coping
    b.ring(w + 0.2, d + 0.2, [[0, 0], [0, 1.0], [0.12, 1.05]], stone, { y: h - 2.5, out: true });
    b.ring(w, d, [[0, 0], [0.15, 0.15], [0.15, 0.45], [0.55, 0.62], [0.62, 0.9], [1.25, 1.08], [1.3, 1.3], [0.2, 1.42]], stone, { y: h - 1.42, out: true });
    b.ring(w - 0.6, d - 0.6, [[0, 0], [0, 1.45], [0.18, 1.5], [0.22, 1.72], [0.05, 1.8]], stone, { y: h, caps: 'top', out: true });
    b.box(w - 2, 0.3, d - 2, 'slate', { y0: h - 0.1 });
  });
}

function facade(b, stone, len, h) {
  const nb = Math.max(2, Math.round(len / 6.2));
  const step = len / nb;
  const holes = [];
  for (let i = 0; i < nb; i++) {
    const x = -len / 2 + step * (i + 0.5);
    holes.push({ x, y: 1.4, w: 2.3, h: 3.0, g: 1 });
    holes.push({ x, y: 6.4, w: 3.0, h: 10.4, g: 2 });
    holes.push({ x, y: 19.0, w: 2.0, h: 2.0, g: 3 });
  }
  b.wall(len, h - 1.42, 1.0, holes, stone);
  b.glaze(holes.filter((o) => o.g === 1), 'winSteel', { trim: stone, recess: 0.42, litRatio: 0.4, aoTop: 0.6, blindRatio: 0.7 });
  b.glaze(holes.filter((o) => o.g === 2), 'winSteel', { recess: 0.62, trim: stone, litRatio: 0.5, aoTop: 0.6, blindRatio: 0.75 });
  b.glaze(holes.filter((o) => o.g === 3), 'winSteel', { recess: 0.42, trim: stone, litRatio: 0.4, aoTop: 0.6, blindRatio: 0.7 });
  for (const o of holes) b.stain(o.w + 0.6, o.g === 2 ? 2.2 : 1.4, { x: o.x, y: o.y - 0.06, z: 0.012, k: o.g === 1 ? 0.25 : 0.5 });
  b.stain(len, 3.2, { y: h - 1.45, z: 0.012, k: 0.5 });
  // tall bays: bronze spandrels at the floor lines and a centre mullion, set in the reveal
  for (const o of holes) {
    if (o.g !== 2) continue;
    for (const fy of [3.3, 6.85]) b.box(o.w, 0.95, 0.08, 'mit_bronze', { x: o.x, y0: o.y + fy, z: -0.4 });
    b.box(0.16, o.h, 0.1, 'mit_bronze', { x: o.x, y0: o.y, z: -0.38, tier: 'mid' });
  }
  // rusticated ground storey (channelled courses between the windows)
  b.inTier('mid', () => {
    for (let i = 0; i <= nb; i++) {
      const x = -len / 2 + step * i;
      const pw = (step - 2.9) * (i === 0 || i === nb ? 0.5 : 1);
      for (let k = 0; k < 5; k++) b.box(pw, 0.92, 0.18, stone, { x: x + (i === 0 ? pw / 2 : i === nb ? -pw / 2 : 0), y0: k * 1.04, z: 0.09 });
    }
  });
  b.box(len + 0.3, 0.5, 0.45, stone, { y0: 5.2, z: 0.18 });
  b.box(len + 0.3, 0.4, 0.3, stone, { y0: 18.0, z: 0.12, tier: 'mid' });
  // giant pilasters with base and capital
  for (let i = 0; i <= nb; i++) {
    const x = -len / 2 + step * i;
    b.box(1.3, 12.4, 0.7, stone, { x, y0: 5.7, z: 0.33, tier: 'mid' });
    b.box(1.6, 0.5, 0.85, stone, { x, y0: 5.7, z: 0.4, tier: 'mid' });
    b.box(1.7, 0.6, 0.9, stone, { x, y0: 17.4, z: 0.42, tier: 'mid' });
    b.box(1.45, 0.25, 0.8, stone, { x, y0: 17.15, z: 0.38, tier: 'mid' });
    // parapet pedestal over each pilaster
    b.box(1.2, 1.95, 0.9, stone, { x, y0: h, z: -0.05, tier: 'mid' });
  }
  // modillions under the crown moulding
  b.inTier('mid', () => {
    for (let x = -len / 2 + 0.5; x < len / 2 - 0.3; x += 0.95) b.box(0.24, 0.3, 0.75, stone, { x, y0: h - 1.12, z: 0.62 });
  });
}

/** Killian Court furniture: lamp standards along the walk, benches facing the lawn, bike racks by the steps. */
function courtFurniture(b, FZ) {
  const L = b.lib;
  L.define('mit_iron', { color: 0x1d1f21, metal: 0.6, rough: 0.5 });
  L.define('mit_bench', { color: 0x6b4a2e, rough: 0.8 });
  L.define('mit_globe', { color: 0xb9b6ac, emissive: 0xffe2b0, emIntensity: 2.2, emDay: 0, rough: 0.15, metal: 0.2 });
  b.inTier('near', () => {
    for (const s of [-1, 1]) {
      for (let k = 0; k < 5; k++) {
        const x = s * 3.4, z = 4 + k * 12;
        b.lathe([[0.26, 0], [0.26, 0.12], [0.2, 0.2], [0.17, 0.55], [0.2, 0.62], [0.12, 0.75], [0.09, 0.8]], 'mit_iron', { x, y: 0.27, z, seg: 8 });
        b.cyl(0.085, 3.0, 'mit_iron', { x, y0: 1.05, z, seg: 8, r2: 0.06 });
        b.lathe([[0.06, 0], [0.13, 0.08], [0.13, 0.16], [0.08, 0.24], [0.1, 0.3]], 'mit_iron', { x, y: 4.0, z, seg: 8 });
        b.cyl(0.2, 0.6, 'mit_globe', { x, y0: 4.32, z, seg: 4, r2: 0.27 });
        for (let c = 0; c < 4; c++) b.box(0.03, 0.62, 0.03, 'mit_iron', { x: x + Math.sin((c + 0.5) * Math.PI / 2) * 0.2, y0: 4.31, z: z + Math.cos((c + 0.5) * Math.PI / 2) * 0.2 });
        b.cyl(0.36, 0.16, 'mit_iron', { x, y0: 4.92, z, seg: 4, r2: 0.05 });
        b.add(new THREE.ConeGeometry(0.07, 0.25, 6), 'mit_iron', { x, y: 5.2, z });
        // bench beside every other lamp, facing the walk
        if (k % 2 === 1) {
          const bx = s * 5.0, bz = z + 6;
          b.box(0.45, 0.06, 1.9, 'mit_bench', { x: bx, y0: 0.66, z: bz });
          b.box(0.06, 0.42, 1.9, 'mit_bench', { x: bx + s * 0.24, y0: 0.72, z: bz, rz: s * 0.15 });
          for (const e of [-0.85, 0.85]) b.box(0.5, 0.42, 0.06, 'mit_iron', { x: bx, y0: 0.26, z: bz + e });
        }
      }
    }
  });
}
