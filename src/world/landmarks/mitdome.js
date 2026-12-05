import { canvasTex, font } from './textures.js';

// The Great Dome campus court: limestone neoclassical ranges wrapped around a lawn court that
// opens south to the river, with the Pantheon-like stepped dome and a ten-column Ionic portico on
// the north side. Local +z = south (river), dome building at local z ≈ -44.

const H = 24;
const NAMES = ['ARCHIMEDES', 'COPERNICUS', 'NEWTON', 'FRANKLIN', 'LAVOISIER', 'FARADAY', 'DARWIN', 'PASTEUR', 'GALILEO', 'EUCLID'];

export default function build(b) {
  const L = b.lib;
  const stone = L.variant('limestone', 'mit_stone', { flood: { color: 0xfff0dc, intensity: 0.85, y0: 0, y1: 30, top: 0.4 } });
  const dome = L.variant('limestone', 'mit_dome', { color: 0xf3efe6, flood: { color: 0xf2f6ff, intensity: 1.7, y0: 24, y1: 47, top: 1.0 } });
  L.define('mit_frieze', { mapTex: friezeTexture(), color: 0xf1ebdf, rough: 0.85, uv: 'keep', flood: { color: 0xfff0dc, intensity: 0.85, y0: 0, y1: 30, top: 0.4 } });
  L.define('mit_lawn', { color: 0x557f3c, rough: 0.97, ao: false });
  L.define('mit_leaf', { color: 0x3f6a2e, rough: 0.9 });

  // ---------------------------------------------------------------- ranges around the court
  // north range (behind the dome), east and west wings along the court
  block(b, stone, 0, -48, 196, 28, H, [0, 1, 2, 3]);
  for (const s of [-1, 1]) block(b, stone, s * 58, 12, 28, 92, H, [0, 1, 2, 3], s);

  // ---------------------------------------------------------------- dome building + portico
  const DZ = -44;
  const FZ = -24; // front face of the dome building
  block(b, stone, 0, DZ + 2, 62, 36, 27, [0, 1, 3]);
  // stepped drum + Pantheon-like dome with stepped rings, lantern
  const y0 = 28.0;
  b.cyl(18.2, 5.9, dome, { y0, z: DZ, seg: 56 });
  b.lathe([[18.2, 0], [18.75, 0.25], [18.75, 0.65], [18.3, 0.85]], dome, { y: y0 + 4.85, z: DZ, seg: 56 });
  const prof = [[17.4, 0], [17.4, 1.2], [17.0, 1.2], [17.0, 2.4], [16.5, 2.4], [16.5, 3.6], [15.95, 3.6]];
  for (let i = 1; i <= 14; i++) {
    const y = 3.6 + (i / 14) * (12.7 - 3.6);
    prof.push([Math.max(3.1, 16.6 * Math.sqrt(Math.max(0, 1 - (y / 13) ** 2))), y]);
  }
  const dy = y0 + 5.9;
  b.lathe(prof, dome, { y: dy, z: DZ, seg: 64 });
  // lantern: drum with a ring of windows, cornice, low cap, finial
  const ly = dy + 12.7;
  b.cyl(3.1, 0.5, dome, { y0: ly - 0.1, z: DZ, seg: 32 });
  b.cyl(2.7, 3.6, dome, { y0: ly + 0.4, z: DZ, seg: 24 });
  b.inTier('mid', () => {
    for (let i = 0; i < 12; i++) {
      const a = (i / 12) * Math.PI * 2;
      b.at({ x: Math.sin(a) * 2.72, z: DZ + Math.cos(a) * 2.72, ry: a }, () => b.quad(0.8, 2.0, 'winSashDark', { y: ly + 2.3, uvRect: [0, 0, 0.5, 1] }));
      b.box(0.3, 3.4, 0.3, dome, { x: Math.sin(a + Math.PI / 12) * 2.75, y0: ly + 0.5, z: DZ + Math.cos(a + Math.PI / 12) * 2.75, ry: a });
    }
  });
  b.lathe([[2.7, 0], [3.05, 0.25], [3.15, 0.55], [2.8, 0.7]], dome, { y: ly + 4.0, z: DZ, seg: 32 });
  b.lathe([[2.8, 0], [2.5, 0.5], [1.4, 1.0], [0.4, 1.25], [0.05, 1.3]], dome, { y: ly + 4.7, z: DZ, seg: 32 });
  b.cyl(0.08, 1.8, 'iron', { y0: ly + 5.9, z: DZ, seg: 6 });

  // portico: steps, stylobate, ten Ionic columns (two rows), full entablature, inscribed frieze, attic
  for (let i = 0; i < 6; i++) b.box(46, 0.4, 10 - i * 0.4, stone, { y0: i * 0.4, z: FZ + (10 - i * 0.4) / 2 });
  b.collider(0, 1.2, FZ + 5, 23, 1.2, 5);
  const CZ = FZ + 6.6, cy = 2.4, ch = 15.2;
  b.colonnade(10, -20.25, 20.25, CZ, cy, ch, 0.8, stone, { order: 'ionic' });
  b.colonnade(10, -20.25, 20.25, FZ + 2.4, cy, ch, 0.8, stone, { order: 'ionic', tier: 'mid', proxy: false });
  for (let i = 0; i < 10; i++) b.collider(-20.25 + i * 4.5, cy + ch / 2, CZ, 0.8, ch / 2, 0.8);
  const ey = cy + ch;
  const ED = 8.4, EZ = FZ + ED / 2 - 0.2;
  b.box(45.2, 0.55, ED, stone, { y0: ey, z: EZ });
  b.box(45.6, 0.6, ED + 0.2, stone, { y0: ey + 0.55, z: EZ + 0.1 });
  b.box(45.2, 1.4, ED, stone, { y0: ey + 1.15, z: EZ });
  b.quad(40, 1.15, 'mit_frieze', { y: ey + 1.85, z: EZ + ED / 2 + 0.02 });
  b.inTier('mid', () => {
    for (let x = -22.4; x <= 22.4; x += 0.55) b.box(0.28, 0.32, 0.3, stone, { x, y0: ey + 2.55, z: EZ + ED / 2 + 0.12 });
  });
  b.ring(45.2, ED, [[0, 0], [0.25, 0.1], [0.35, 0.4], [0.9, 0.55], [1.0, 0.85], [0.9, 0.95], [0, 1.0]], stone, { y: ey + 2.55, z: EZ });
  b.box(43.4, 5.2, ED - 1.2, stone, { y0: ey + 3.55, z: EZ - 0.4 });
  b.ring(43.4, ED - 1.2, [[0, 0], [0.3, 0.3], [0.45, 0.6], [0.1, 0.75]], stone, { y: ey + 8.0, z: EZ - 0.4 });
  // soffit shade under the portico ceiling
  b.box(44.6, 0.1, ED - 0.4, stone, { y0: ey - 0.08, z: EZ, tint: 0x8a8a8a });

  // ---------------------------------------------------------------- the lawn court
  b.box(86, 0.08, 78, 'mit_lawn', { y0: 0.02, z: 14 });
  b.box(5, 0.1, 78, 'concreteWarm', { y0: 0.03, z: 14 });
  b.box(86, 0.1, 4, 'concreteWarm', { y0: 0.03, z: 18 });
  b.inTier('mid', () => {
    for (const s of [-1, 1]) for (let i = 0; i < 6; i++) {
      const x = s * 39, z = -12 + i * 12.5;
      b.cyl(0.25, 3.2, 'woodDark', { x, y0: 0, z, seg: 6 });
      b.sphere(3.0, 'mit_leaf', { x, y: 5.2, z, seg: 10, rings: 7, uv: 'box' });
      b.sphere(2.2, 'mit_leaf', { x: x + 0.8, y: 7.0, z: z - 0.4, seg: 8, rings: 6, uv: 'box' });
    }
  });
  return { lod: { near: 150, mid: 900, cull: 3200 } };
}

/** Limestone range: core box, gridded facades (pilasters + three-storey windows), cornice, attic. */
function block(b, stone, cx, cz, w, d, h, sides) {
  b.box(w - 2.6, h, d - 2.6, stone, { x: cx, y0: 0, z: cz });
  b.solid(w, h + 2, d, { x: cx, z: cz });
  b.at({ x: cx, z: cz }, () => {
    for (const k of sides) {
      const len = k % 2 === 0 ? w : d;
      const off = k % 2 === 0 ? d / 2 : w / 2;
      b.at({ ry: (k * Math.PI) / 2 }, () => b.at({ z: off - 0.3 }, () => facade(b, stone, len, h)));
    }
    b.ring(w, d, [[0, 0], [0.35, 0.35], [0.7, 0.8], [0.15, 1.0]], stone, { y: h - 1.0 });
    b.ring(w - 1.2, d - 1.2, [[0, 0], [0, 1.6], [0.1, 1.6], [0.1, 1.8]], stone, { y: h, caps: 'top' });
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
  b.wall(len, h, 0.6, holes, stone);
  b.glaze(holes.filter((o) => o.g === 1), 'winSashDark', { trim: stone, litRatio: 0.4 });
  b.glaze(holes.filter((o) => o.g === 2), 'winSashDark', { recess: 0.35, litRatio: 0.5 });
  b.glaze(holes.filter((o) => o.g === 3), 'winSashDark', { litRatio: 0.4 });
  // rusticated base course, string course and pilasters
  b.inTier('mid', () => {
    for (let i = 0; i <= nb; i++) {
      const x = -len / 2 + step * i;
      const pw = Math.min(step - 2.9, step) * (i === 0 || i === nb ? 0.5 : 1);
      for (let k = 0; k < 5; k++) b.box(pw, 0.92, 0.18, stone, { x: x + (i === 0 ? pw / 2 : i === nb ? -pw / 2 : 0), y0: k * 1.04, z: 0.09 });
    }
  });
  b.box(len + 0.3, 0.5, 0.4, stone, { y0: 5.2, z: 0.15 });
  b.box(len + 0.3, 0.4, 0.3, stone, { y0: 18.0, z: 0.12, tier: 'mid' });
  b.inTier('mid', () => {
    for (let i = 0; i <= nb; i++) b.box(1.1, 12.4, 0.35, stone, { x: -len / 2 + step * i, y0: 5.7, z: 0.15 });
  });
}

function friezeTexture() {
  return canvasTex(2048, 64, (g, w, h) => {
    g.fillStyle = '#f1ebdf';
    g.fillRect(0, 0, w, h);
    g.font = font(44);
    g.textAlign = 'center';
    g.textBaseline = 'middle';
    const n = NAMES.length;
    for (let i = 0; i < n; i++) {
      const x = ((i + 0.5) / n) * w;
      g.fillStyle = 'rgba(255,255,255,0.6)';
      g.fillText(NAMES[i], x + 1, h / 2 + 2);
      g.fillStyle = '#5d564b';
      g.fillText(NAMES[i], x, h / 2);
    }
  });
}
