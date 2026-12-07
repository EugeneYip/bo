import { canvasTex, font } from './textures.js';

// Arena over the North Station rail terminal (generic, no branding): a big brick-and-glass box with
// a glazed entrance hall and a generic "NORTH STATION" sign, banded upper facade and roof plant.
// Local +z = south (Causeway Street).

export default function build(b) {
  const L = b.lib;
  const brick = L.variant('brickPale', 'td_brick', { flood: { color: 0xffe2c0, intensity: 0.5, y0: 0, y1: 44, top: 0.3 } });
  const panel = L.variant('concrete', 'td_panel', { color: 0xc9ccd2, flood: { color: 0xe8f0ff, intensity: 0.6, y0: 0, y1: 44, top: 0.3 } });
  L.define('td_sign', { mapTex: signTex(), emissiveMap: signTex(), emissive: 0xffffff, emIntensity: 1.6, emDay: 0.15, rough: 0.4, uv: 'keep', ao: false });
  const W = 128, D = 72, H = 40;
  b.box(W, H, D, brick, { y0: 0 });
  b.solid(W, H, D);
  // banded upper facade + dark ribbon windows on all sides
  for (let k = 0; k < 4; k++) {
    const len = k % 2 ? D : W;
    const off = (k % 2 ? W : D) / 2;
    b.at({ ry: (k * Math.PI) / 2 }, () => {
      b.box(len + 0.4, 9, 0.4, panel, { y0: H - 9, z: off + 0.1 });
      b.box(len - 4, 2.2, 0.2, 'glassDark', { y0: H - 6.4, z: off + 0.32 });
      b.box(len - 4, 2.6, 0.2, 'glassDark', { y0: 12, z: off + 0.12 });
      b.inTier('mid', () => {
        for (let i = 0; i <= Math.floor(len / 8); i++) b.box(0.9, H - 10, 0.5, brick, { x: -len / 2 + 2 + i * ((len - 4) / Math.floor(len / 8)), y0: 0, z: off + 0.2 });
      });
    });
  }
  // river (north) face over the rail yard: concrete podium with dark track portals, string courses,
  // lit concourse ribbons between the piers (reads as a building, not a slab, from the bridge)
  L.define('td_void', { color: 0x3a3732, rough: 0.95, ao: false });
  L.define('td_lamp', { color: 0x3a3a36, emissive: 0xfff0d8, emIntensity: 1.6, emDay: 0.7, rough: 0.4, ao: false });
  L.define('td_glow', { color: 0x30302c, emissive: 0xffc98e, emIntensity: 1.3, emDay: 0.25, rough: 0.3, ao: false });
  for (const k of [1, 2, 3]) {
    const len = k % 2 ? D : W;
    const off = (k % 2 ? W : D) / 2;
    b.at({ ry: (k * Math.PI) / 2, z: 0 }, () => {
      b.box(len + 2.8, k % 2 ? 8.96 : 9, 1.4, panel, { y0: 0, z: off + 0.6 });
      const np = Math.round((len - 16) / 14.5);
      for (let i = 0; i <= np; i++) {
        const x = -len / 2 + 8 + i * ((len - 16) / np);
        b.box(9, 6.2, 0.2, 'td_void', { x, y0: 0, z: off + 1.36 });
        // track portal: deep jambs and a lit soffit so it reads as a tunnel mouth, not a hole in the deck
        for (const e of [-1, 1]) b.box(0.7, 6.2, 0.6, panel, { x: x + e * 4.85, y0: 0, z: off + 1.6, tint: 0xd2d2d2 });
        b.box(8.6, 0.22, 0.08, 'td_lamp', { x, y0: 5.7, z: off + 1.5 });
        b.box(8.6, 0.12, 0.06, 'td_lamp', { x, y0: 1.15, z: off + 1.49 }); // platform-edge lights inside the shed
        b.box(8.6, 1.0, 0.04, 'concreteWarm', { x, y0: 0, z: off + 1.48, tint: 0x8a8580 }); // platform face
        b.aoStrip(9, 1.6, { x, y: 5.7, z: off + 1.47, k: 0.7 });
        b.box(10.2, 0.7, 0.5, panel, { x, y0: 6.2, z: off + 1.5, tint: 0xe6e6e6 });
      }
      for (const y of [9, 19.5]) b.box(len + 1.8, k % 2 ? 0.78 : 0.8, 0.9, panel, { y0: y, z: off + 0.35 });
      for (const [y, h] of [[12, 2.6], [15.6, 1.6], [22.6, 2.4]]) b.box(len - 4, h, 0.2, 'td_glow', { y0: y, z: off + 0.2 });
      b.inTier('mid', () => {
        const nm = Math.round(len / 5);
        for (let i = 0; i <= nm; i++) b.box(0.25, 15, 0.3, 'steelDark', { x: -len / 2 + 4 + i * ((len - 8) / nm), y0: 11.5, z: off + 0.38 });
      });
    });
  }
  // glazed entrance hall on Causeway St with canopy and sign
  b.at({ z: D / 2 }, () => {
    b.box(60, 22, 6, 'glassBlue', { y0: 0, z: 3 });
    b.collider(0, 11, 3, 30, 11, 3);
    b.inTier('mid', () => {
      for (let i = 0; i <= 12; i++) b.box(0.3, 22, 0.3, 'steelDark', { x: -30 + i * 5, y0: 0, z: 6.1 });
      for (let j = 1; j < 5; j++) b.box(60, 0.25, 0.3, 'steelDark', { y0: j * 4.4, z: 6.1 });
    });
    b.box(64, 0.6, 9, 'steelDark', { y0: 22, z: 3.5 });
    b.box(36, 0.5, 4, 'steelDark', { y0: 5.2, z: 8 });
    b.quad(30, 3.4, 'td_sign', { y: 26.5, z: 0.45 });
    for (let i = 0; i < 6; i++) b.quad(3.6, 3, 'door', { x: -12.5 + i * 5, y: 1.5, z: 6.05, uvRect: [0, 0, 0.5, 1] });
  });
  // roof: plant boxes, parapet, lights mast
  b.box(W - 2, 1.2, D - 2, panel, { y0: H });
  b.inTier('mid', () => {
    for (const [x, z, w, d, h] of [[-30, -10, 18, 12, 4], [24, 8, 14, 10, 3], [44, -18, 10, 10, 5]]) b.box(w, h, d, 'steel', { x, y0: H + 1.2, z });
  });
  return { lod: { near: 150, mid: 1000, cull: 3200 } };
}

let _sign = null;
function signTex() {
  return (_sign ||= canvasTex(1024, 116, (g, w, h) => {
    g.fillStyle = '#0d1a33';
    g.fillRect(0, 0, w, h);
    g.fillStyle = '#ffffff';
    g.font = font(86);
    g.textAlign = 'center';
    g.textBaseline = 'middle';
    g.fillText('NORTH  STATION', w / 2, h / 2 + 4);
  }));
}
