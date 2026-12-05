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
  // frieze names on the court-facing wing facades
  for (const s of [-1, 1]) {
    b.at({ x: s * 44.2, z: 12, ry: (-s * Math.PI) / 2 }, () => b.quad(84, 1.2, 'mit_frieze', { y: H - 2.35 }));
  }

  // ---------------------------------------------------------------- dome building + portico
  const DZ = -44;
  b.box(62, 27, 36, stone, { y0: 0, z: DZ + 2 });
  b.solid(62, 27, 36, { z: DZ + 2 });
  b.ring(62, 36, [[0, 0], [0.4, 0.4], [0.8, 0.9], [0.2, 1.1]], stone, { y: 27, z: DZ + 2 });
  // stepped drum + Pantheon-like dome with stepped rings, lantern
  const y0 = 28.1;
  b.cyl(18.2, 6.0, dome, { y0, z: DZ, seg: 48 });
  b.cyl(18.6, 0.7, dome, { y0: y0 + 5.3, z: DZ, seg: 48 });
  const prof = [[17.4, 0], [17.4, 1.2], [17.0, 1.2], [17.0, 2.4], [16.5, 2.4], [16.5, 3.6], [15.95, 3.6]];
  for (let i = 1; i <= 12; i++) {
    const y = 3.6 + (i / 12) * (12.8 - 3.6);
    prof.push([Math.max(2.8, 16.6 * Math.sqrt(Math.max(0, 1 - (y / 13) ** 2))), y]);
  }
  b.lathe(prof, dome, { y: y0 + 6.0, z: DZ, seg: 56 });
  const ly = y0 + 6.0 + 12.8;
  b.cyl(2.9, 1.8, dome, { y0: ly, z: DZ, seg: 24 });
  b.cyl(3.2, 0.4, dome, { y0: ly + 1.8, z: DZ, seg: 24 });
  b.lathe([[3.0, 0], [2.4, 0.5], [1.0, 0.8], [0.1, 0.9]], 'glassDark', { y: ly + 2.2, z: DZ, seg: 24 });

  // portico: broad steps, stylobate, ten Ionic columns, entablature with inscription, attic
  const PZ = -26; // face of the dome building
  for (let i = 0; i < 6; i++) b.box(50 - i * 0.6, 0.4, 9 - i * 0.6, stone, { y0: i * 0.4, z: PZ + 4.5 - i * 0.3 });
  b.collider(0, 1.2, PZ + 4.5, 25, 1.2, 4.5);
  b.colonnade(10, -20.25, 20.25, PZ + 6.6 - 0.5 - 1.6, 2.4, 15.4, 0.8, stone, { order: 'ionic' });
  b.colonnade(4, -20.25, 20.25, PZ + 1.6, 2.4, 15.4, 0.8, stone, { order: 'ionic', tier: 'mid' });
  b.box(46, 2.8, 9.4, stone, { y0: 17.8, z: PZ + 3.6 });
  b.ring(46, 9.4, [[0, 0], [0.35, 0.35], [0.6, 0.7]], stone, { y: 20.6, z: PZ + 3.6 });
  b.box(44, 5.6, 8, stone, { y0: 21.3, z: PZ + 3.0 });
  b.quad(40, 1.4, 'mit_frieze', { y: 19.2, z: PZ + 8.32, uvRect: [0, 0, 1, 1] });
  b.inTier('mid', () => {
    for (const x of [-6.5, 0, 6.5]) b.quad(3.4, 7, 'door', { x, y: 6.0, z: PZ + 0.03, uvRect: [0, 0, 0.5, 1] });
    for (const x of [-15, -10.5, 10.5, 15]) b.quad(2.6, 5.5, 'winOffice', { x, y: 12.5, z: PZ + 0.03, uvRect: [0, 0, 0.5, 1] });
  });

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
  b.box(w - 0.8, h, d - 0.8, stone, { x: cx, y0: 0, z: cz });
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
  b.box(len + 0.1, 5.2, 0.16, stone, { y0: 0, z: 0.08, tier: 'mid' });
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
