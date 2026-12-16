import { clockFace } from './textures.js';

// South Station headhouse: five-storey granite neoclassical wings meeting at a curved corner with
// an Ionic colonnade, crowned by a clock flanked by a stone eagle; glazed train shed behind.
// Local: wing A runs along x on the +z face, wing B along z on the +x face, curve at (+x, +z).

export default function build(b) {
  const L = b.lib;
  const granite = L.variant('granite', 'ss_granite', { flood: { color: 0xfff0d8, intensity: 1.0, y0: 0, y1: 30, top: 0.4 } });
  const clock = clockFace({ face: '#f3ecd9', ring: '#b8913e', hours: 10, minutes: 9 });
  L.define('ss_clock', { mapTex: clock.map, emissiveMap: clock.emissiveMap, emissive: 0xffffff, emIntensity: 1.8, emDay: 0, rough: 0.5, uv: 'keep', ao: false });
  const H = 24, DW = 17, R = 16; // height, wing depth, corner radius (outer)
  const CX = 43 - R, CZ = 50 - R; // curve centre
  // wing A (front along x), wing B (side along z)
  wing(b, granite, -43, CX, 50 - DW, 50, H, 'z');
  wing(b, granite, -50, CZ, 43 - DW, 43, H, 'x');
  // curved corner: stacked arc segments with an Ionic colonnade
  const N = 10;
  for (let i = 0; i < N; i++) {
    const a0 = (i / N) * (Math.PI / 2), a1 = ((i + 1) / N) * (Math.PI / 2);
    const am = (a0 + a1) / 2;
    const seg = 2 * R * Math.sin((a1 - a0) / 2);
    b.at({ x: CX + Math.sin(am) * (R - DW / 2), z: CZ + Math.cos(am) * (R - DW / 2), ry: am }, () => {
      b.box(seg + 0.5, H, DW, granite, { y0: 0 });
    });
    b.at({ x: CX + Math.sin(am) * R, z: CZ + Math.cos(am) * R, ry: am }, () => {
      b.quad(seg * 0.42, 2.8, 'winSashDark', { y: 7.8, z: 0.02, uvRect: [0, 0, 0.5, 1] });
      b.quad(seg * 0.42, 2.8, 'winSashDark', { y: 11.6, z: 0.02, uvRect: [0.5, 0, 1, 1] });
      b.quad(seg * 0.42, 2.4, 'winSashDark', { y: 19.4, z: 0.02, uvRect: [0, 0, 0.5, 1] });
      b.quad(seg * 0.6, 3.4, 'door', { y: 1.7, z: 0.02, uvRect: [0, 0, 0.5, 1] });
    });
  }
  b.collider(CX + 6, H / 2, CZ + 6, 9, H / 2, 9, Math.PI / 4);
  // cornice, string course and attic band following the curve
  b.lathe([[R - DW, 0], [R + 0.05, 0], [R + 0.45, 0.4], [R + 0.85, 0.9], [R + 0.25, 1.1], [R - DW, 1.1]], granite, { x: CX, y: H - 1.4, z: CZ, seg: 24, phiStart: 0, phiLength: Math.PI / 2 });
  b.lathe([[R - DW, 0], [R - 0.45, 0], [R - 0.45, 1.6], [R - DW, 1.6]], granite, { x: CX, y: H - 0.3, z: CZ, seg: 24, phiStart: 0, phiLength: Math.PI / 2 });

  // colonnade on the curve (second to fourth floor), entablature, attic
  for (let i = 0; i <= 6; i++) {
    const a = (i / 6) * (Math.PI / 2) * 0.8 + 0.1 * (Math.PI / 2);
    b.at({ x: CX + Math.sin(a) * (R + 1.4), z: CZ + Math.cos(a) * (R + 1.4) }, () => b.colonnade(1, 0, 0, 0, 5.2, 12.2, 0.6, granite, { order: 'ionic' }));
  }
  b.lathe([[R - 0.2, 0], [R + 2.4, 0], [R + 2.4, 1.6], [R + 2.8, 2.0], [R - 0.2, 2.0]], granite, { x: CX, y: 17.4, z: CZ, seg: 24, phiStart: 0, phiLength: Math.PI / 2 });
  b.lathe([[R + 2.0, 0], [R + 2.0, 5.2], [R - 0.2, 5.2]], granite, { x: CX, y: 0, z: CZ, seg: 24, phiStart: 0, phiLength: Math.PI / 2 });
  // clock with eagle at the top of the curve
  const am = Math.PI / 4;
  b.at({ x: CX + Math.sin(am) * (R + 0.4), z: CZ + Math.cos(am) * (R + 0.4), ry: am }, () => {
    b.box(9, 5.5, 2.4, granite, { y0: H });
    b.ring(9, 2.4, [[0, 0], [0.2, 0.3], [0.1, 0.5]], granite, { y: H + 5.5, out: true });
    b.quad(4.0, 4.0, 'ss_clock', { y: H + 2.8, z: 1.22 });
    // eagle: body, spread wings
    b.at({ y: H + 6.1, z: 0.2 }, () => {
      b.cyl(0.55, 1.6, granite, { y0: 0, r2: 0.35, seg: 8 });
      b.sphere(0.35, granite, { y: 1.85, z: 0.15 });
      for (const s of [-1, 1]) b.box(2.4, 1.0, 0.25, granite, { x: s * 1.4, y: 1.4, rz: s * 0.35 });
    });
  });
  // train shed behind the headhouse
  b.box(68, 9, 64, 'steelDark', { x: -9, y0: 0, z: -14 });
  b.gable(68, 66, 6, 'glassBlue', { x: -9, y0: 9, z: -14, ry: 0 });
  b.solid(68, 12, 64, { x: -9, z: -14 });
  return { lod: { near: 140, mid: 900, cull: 3000 } };
}

/** Straight wing from a to c along the given axis, depth range [d0, d1] on the other axis. */
function wing(b, granite, a, c, d0, d1, H, face) {
  const len = c - a, mid = (a + c) / 2, dm = (d0 + d1) / 2, dep = d1 - d0;
  const o = face === 'z' ? { x: mid, z: dm } : { x: dm, z: mid };
  b.at({ ...o, ry: face === 'z' ? 0 : Math.PI / 2 }, () => {
    b.box(len, H, dep - 0.6, granite, { y0: 0 });
    b.solid(len, H + 4, dep);
    b.at({ z: dep / 2 }, () => {
      const nb = Math.round(len / 4.4);
      const holes = [];
      for (let i = 0; i < nb; i++) {
        const x = -len / 2 + (i + 0.5) * (len / nb);
        holes.push({ x, y: 0.8, w: 2.4, h: 4.0, arch: true, g: 1 });
        for (let r = 0; r < 3; r++) holes.push({ x, y: 6.6 + r * 3.9, w: 1.6, h: 2.6 });
        holes.push({ x, y: 19.0, w: 1.4, h: 2.0 });
      }
      b.wall(len, H, 0.5, holes, granite);
      b.glaze(holes.filter((h) => h.g), 'winModern', { trim: granite, litRatio: 0.8 });
      b.glaze(holes.filter((h) => !h.g), 'winSashDark', { trim: granite, litRatio: 0.5 });
      b.box(len + 0.2, 0.5, 0.4, granite, { y0: 5.6, z: 0.15 });
    });
    b.ring(len, dep, [[0, 0], [0.4, 0.4], [0.8, 0.9], [0.2, 1.1]], granite, { y: H - 1.4, out: true });
    b.box(len - 1, 1.6, dep - 1, granite, { y0: H - 0.3 });
  });
}
