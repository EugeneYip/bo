import { canvasTex, font } from './textures.js';
import { mulberry32 } from '../../core/rng.js';

// The Harvard Square kiosk: the small 1928 newsstand on the island where Massachusetts Ave, JFK St
// and Brattle St meet. A brick dado under a limestone cap, a glazed shop front all round in
// green-painted frames (the lit stand inside: racks of magazines and papers), a fascia with
// generic gilt signage (NEWS, MAGAZINES, MAPS: no brands), a flared copper hip roof with
// verdigris and a small louvred lantern with a finial. Paper bundles and a rack at the doors.
// Local +x along the island (10 x 5.5 site), +z / -z the two long fronts.

const W = 7.6, D = 3.4; // body plan
const Y0 = 0.16; // island paving
const DADO = 0.9, GT = 2.75, FT = 3.3; // dado top, glazing top, fascia top

export default function build(b) {
  const L = b.lib;
  L.define('hk_green', { color: 0x1e3b2c, rough: 0.5, metal: 0.1, macro: 0.06 });
  const st = standTex();
  // the stand is a real space behind the glass: racks of papers on the back wall 0.6 m in, a lit
  // ceiling and a counter, the glass in front reflecting the street (clear face-on, mirror-like at
  // grazing), so frames, glass and racks part as you walk past instead of reading as one picture
  L.define('hk_stand', { mapTex: st, emissiveMap: st, emissive: 0xffffff, emIntensity: 0.8, emDay: 0.18, color: 0x8a8a8a, rough: 0.7, metal: 0, uv: 'keep', vertexColors: false, macro: 0 });
  L.define('hk_ceil', { color: 0xf4efe2, emissive: 0xffe2b0, emIntensity: 0.9, emDay: 0.55, rough: 0.8, macro: 0, castShadow: false });
  L.define('hk_counter', { pbr: 'wood_planks', scale: 2, color: 0x6a4a30, rough: 0.6, macro: 0.1 });
  L.define('kq_glass', {
    color: 0x0b0e10, rough: 0.05, metal: 0, macro: 0, ao: false, uv: 'keep', vertexColors: false, transparent: true, opacity: 0.2, castShadow: false, skyGlass: true, skyF0: 0.06, shaderKey: 'hkglass',
    onShader: (sh) => {
      sh.fragmentShader = sh.fragmentShader.replace('#include <opaque_fragment>', `{
        vec3 nG = normalize(inverseTransformDirection(normalize(vNormal), viewMatrix));
        float g = pow(1.0 - clamp(abs(dot(nG, normalize(cameraPosition - vLmW))), 0.0, 1.0), 3.0);
        diffuseColor.a = mix(0.16, 0.88, g);
      }
      #include <opaque_fragment>`);
    },
  });
  L.define('hk_signL', { mapTex: signTex('NEWS  ·  MAGAZINES  ·  MAPS'), color: 0xffffff, rough: 0.45, metal: 0.2, uv: 'keep', vertexColors: false, macro: 0.04 });
  L.define('hk_signS', { mapTex: signTex('NEWS'), color: 0xffffff, rough: 0.45, metal: 0.2, uv: 'keep', vertexColors: false, macro: 0.04 });
  L.define('hk_paper', { color: 0xd9d5c8, rough: 0.9, macro: 0.2 });
  const brick = L.variant('brick', 'hk_brick', { rgb: [1.15, 0.96, 0.88], grime: 0.3, scale: 3.2 });
  const lime = L.variant('limestone', 'hk_lime', { grime: 0.3 });

  // granite plinth on the island, the brick dado and its cap
  b.box(W + 1.0, 0.18, D + 1.0, 'granite', { y0: Y0 - 0.1, tint: 0xd8d4cc });
  b.box(W, DADO - 0.1, D, brick, { y0: Y0 + 0.08 });
  b.box(W + 0.16, 0.12, D + 0.16, lime, { y0: Y0 + DADO - 0.02 });
  b.solid(W + 1, FT + 1.4, D + 1, { y0: 0 });
  // glazed shop fronts: the lit stand behind the glass on every face, frames over it
  const faces = [[0, D / 2, 0, W], [0, -D / 2, Math.PI, W], [W / 2, 0, Math.PI / 2, D], [-W / 2, 0, -Math.PI / 2, D]];
  let su = 0; // each front takes the next stretch of the stand strip
  for (const [x, z, ry, len] of faces) {
    b.at({ x, z, ry }, () => {
      const gh = GT - DADO - 0.1, gy = Y0 + DADO + 0.1;
      b.quad(len - 1.2, gh, 'hk_stand', { y: gy + gh / 2, z: -0.6, uvRect: [su, 0, su + (len - 1.2) / 15.2, 1] });
      su += (len - 1.2) / 15.2;
      b.quad(len - 0.2, gh, 'kq_glass', { y: gy + gh / 2, z: -0.1 });
      const cl = len > 5 ? len - 0.2 : len - 1.2; // the long fronts' pieces run into the corners
      b.box(cl, 0.1, 0.5, 'hk_counter', { y0: gy - 0.08, z: -0.35 }); // counter inside the glass
      b.box(cl, 0.06, 0.52, 'hk_ceil', { y0: gy + gh - 0.02, z: -0.36 }); // lit ceiling
      const n = Math.max(2, Math.round(len / 1.25));
      for (let i = 0; i <= n; i++) b.box(i === 0 || i === n ? 0.22 : 0.09, gh + 0.1, 0.12, 'hk_green', { x: -len / 2 + 0.1 + ((len - 0.2) * i) / n, y0: gy - 0.05, z: -0.04 });
      b.box(len, 0.1, 0.14, 'hk_green', { y0: gy - 0.08, z: -0.03 });
      b.box(len, 0.07, 0.1, 'hk_green', { y0: gy + gh * 0.72, z: -0.03, tier: 'mid' }); // transom bar
      // fascia with the gilt lettering, a moulded cornice over it
      b.quad(len, FT - GT - 0.06, len > 5 ? 'hk_signL' : 'hk_signS', { y: (GT + FT) / 2 + Y0 - 0.03, z: 0.03, uvRect: [0, 0, 1, 1] });
      b.box(len + 0.1, 0.06, 0.1, 'gold', { y0: Y0 + GT - 0.04, z: 0.04, tier: 'mid' });
      b.aoStrip(len - 0.2, 0.5, { y: Y0 + GT, z: -0.1, k: 0.4 });
    });
  }
  b.box(W - 0.1, FT - GT + 0.05, D - 0.1, 'hk_green', { y0: Y0 + GT - 0.05 });
  for (const sx of [-1, 1]) for (const sz of [-1, 1]) b.box(0.26, FT - DADO, 0.26, 'hk_green', { x: (sx * W) / 2, y0: Y0 + DADO, z: (sz * D) / 2 }); // corner posts
  b.ring(W, D, [[0, 0], [0.12, 0.08], [0.22, 0.2], [0.22, 0.28], [0, 0.3]], 'hk_green', { y: Y0 + FT });
  // the flared copper roof: a shallow bellcast skirt, then the hipped roof, the lantern
  const RY = Y0 + FT + 0.3;
  b.box(W + 1.5, 0.08, D + 1.5, 'hk_green', { y0: RY - 0.06 }); // soffit
  b.frustum({ x: 0, z: 0, y: RY, w: W + 1.6, d: D + 1.6 }, { x: 0, z: 0, y: RY + 0.32, w: W + 0.7, d: D + 0.7 }, 'copper');
  b.hip(W + 0.7, D + 0.7, 1.35, 'copper', { y0: RY + 0.32, ridge: W - D - 0.6 });
  b.inTier('mid', () => {
    b.box(W - D - 0.4, 0.1, 0.16, 'copper', { y0: RY + 1.62 }); // ridge roll
    for (const sx of [-1, 1]) for (const sz of [-1, 1]) b.sphere(0.09, 'copper', { x: (sx * (W + 1.6)) / 2, y: RY + 0.02, z: (sz * (D + 1.6)) / 2, seg: 6, rings: 4 }); // eave corner knops
    // warm lamps under the eaves, one per long front
    for (const sz of [-1, 1]) for (const lx of [-2.4, 2.4]) b.sphere(0.12, 'lamp', { x: lx, y: RY - 0.22, z: (sz * (D + 0.9)) / 2, seg: 8, rings: 5 });
  });
  b.aoStrip(W, 0.6, { y: Y0 + FT, z: D / 2 + 0.03, k: 0.4 });
  b.at({ y: RY + 1.55 }, () => {
    b.box(1.1, 0.75, 1.1, 'hk_green', { y0: 0 });
    for (let k = 0; k < 4; k++) b.at({ ry: (k * Math.PI) / 2 }, () => b.box(0.8, 0.5, 0.02, 'louver', { y0: 0.12, z: 0.56 }));
    b.hip(1.4, 1.4, 0.7, 'copper', { y0: 0.75 });
    b.sphere(0.12, 'gold', { y: 1.55, seg: 8, rings: 5 });
    b.cyl(0.025, 0.5, 'gold', { y0: 1.6, seg: 5 });
  });
  // stacked paper bundles and a wire rack by the doors at the ends
  b.inTier('near', () => {
    const rnd = mulberry32(1928);
    for (const sx of [-1, 1]) {
      for (let i = 0; i < 4; i++) {
        b.box(0.45, 0.18, 0.32, 'hk_paper', { x: sx * (W / 2 + 0.45), y0: Y0 + 0.08 + i * 0.18, z: -0.8 + rnd() * 0.1, ry: (rnd() - 0.5) * 0.3, tint: i % 2 ? 0xffffff : 0xeeeeee });
      }
      b.box(0.5, 1.2, 0.04, 'hk_green', { x: sx * (W / 2 + 0.4), y0: Y0 + 0.1, z: 0.9 });
      for (let k = 0; k < 3; k++) b.box(0.46, 0.04, 0.22, 'hk_green', { x: sx * (W / 2 + 0.4), y0: Y0 + 0.4 + k * 0.32, z: 1.0 });
    }
  });
  b.aoShape('blob', W + 2.6, D + 2.6, { y: Y0 + 0.09, rx: -Math.PI / 2, k: 0.4 });
  return { lod: { near: 90, mid: 600, cull: 2200 } };
}

/** The stand seen through the glass, one long strip (15.2 m) the four fronts take turns along, so no
 * two bays match: rack bays of spine-out magazines, face-out covers, newspaper piles under folded
 * maps, and a sweets rack (plain coloured blocks and bands, no titles), uprights between the bays,
 * warm light from above, the counter of folded papers along the bottom. */
function standTex() {
  return standCache ||= canvasTex(2048, 160, (g, w, h) => {
    const rnd = mulberry32(4719);
    const bg = g.createLinearGradient(0, 0, 0, h);
    bg.addColorStop(0, '#d8c39a');
    bg.addColorStop(1, '#6a5a44');
    g.fillStyle = bg;
    g.fillRect(0, 0, w, h);
    const COV = ['#c8372d', '#2f5fa8', '#e2b23a', '#2a8a5c', '#e8e2d2', '#8e3a7a', '#1d1d1d', '#d9682a', '#5aa0c8'];
    const pick = () => COV[Math.floor(rnd() * COV.length)];
    const BAY = 168;
    let prev = -1;
    for (let bx = 0; bx < w; bx += BAY) {
      let type = Math.floor(rnd() * 4);
      if (type === prev) type = (type + 1 + Math.floor(rnd() * 3)) % 4;
      prev = type;
      const x0 = bx + 6, x1 = Math.min(w, bx + BAY - 6);
      if (type === 0) {
        // spine-out magazines on three shelves
        for (let row = 0; row < 3; row++) {
          const y0 = 8 + row * 44;
          g.fillStyle = '#4a3a28';
          g.fillRect(x0, y0 + 36, x1 - x0, 4);
          for (let x = x0 + 2; x < x1 - 12; ) {
            const cw = 10 + rnd() * 12, ch = 24 + rnd() * 10;
            g.fillStyle = pick();
            g.fillRect(x, y0 + 36 - ch, cw, ch);
            g.fillStyle = rnd() < 0.5 ? 'rgba(255,255,255,0.55)' : 'rgba(0,0,0,0.35)';
            g.fillRect(x + 2, y0 + 36 - ch + 3, cw - 4, 4);
            x += cw + 1 + rnd() * 3;
          }
        }
      } else if (type === 1) {
        // face-out covers on two tiers, leaning on wire rails
        for (let row = 0; row < 2; row++) {
          const y0 = 10 + row * 64;
          for (let x = x0 + 3; x < x1 - 30; ) {
            const cw = 28 + rnd() * 8, ch = 40 + rnd() * 10;
            g.fillStyle = pick();
            g.fillRect(x, y0 + 56 - ch, cw, ch);
            g.fillStyle = 'rgba(255,255,255,0.6)';
            g.fillRect(x + 3, y0 + 56 - ch + 4, cw - 6, 6); // masthead band
            g.fillStyle = rnd() < 0.5 ? 'rgba(0,0,0,0.25)' : 'rgba(255,255,255,0.3)';
            g.fillRect(x + 4, y0 + 56 - ch * 0.55, cw * 0.7, ch * 0.3); // cover picture block
            x += cw + 4;
          }
          g.fillStyle = '#5a5a58';
          g.fillRect(x0, y0 + 54, x1 - x0, 2);
        }
      } else if (type === 2) {
        // folded maps above, piles of newspapers below
        for (let x = x0 + 2; x < x1 - 14; x += 16) {
          g.fillStyle = pick();
          g.fillRect(x, 14, 13, 30);
          g.fillStyle = 'rgba(255,255,255,0.5)';
          g.fillRect(x + 2, 18, 9, 3);
        }
        g.fillStyle = '#4a3a28';
        g.fillRect(x0, 46, x1 - x0, 4);
        for (let x = x0 + 4; x < x1 - 40; x += 46) {
          const n = 8 + Math.floor(rnd() * 8);
          for (let k = 0; k < n; k++) {
            g.fillStyle = k % 2 ? '#d6d2c6' : '#c4c0b4';
            g.fillRect(x + rnd() * 2, 132 - k * 5, 40, 4);
            g.fillStyle = 'rgba(40,40,40,0.35)';
            g.fillRect(x + 4, 133 - k * 5, 30, 1);
          }
        }
      } else {
        // sweets and gum: small bright boxes in a stepped rack
        for (let row = 0; row < 5; row++) {
          const y0 = 12 + row * 25;
          g.fillStyle = '#3e3226';
          g.fillRect(x0, y0 + 20, x1 - x0, 3);
          for (let x = x0 + 2; x < x1 - 10; ) {
            const cw = 8 + rnd() * 6, ch = 10 + rnd() * 8;
            g.fillStyle = pick();
            g.fillRect(x, y0 + 20 - ch, cw, ch);
            x += cw + 1;
          }
        }
      }
      g.fillStyle = '#3a2e22';
      g.fillRect(bx, 0, 5, 140); // uprights between the bays
    }
    // the counter of folded papers along the bottom
    g.fillStyle = '#e4e0d4';
    g.fillRect(0, 140, w, 20);
    g.fillStyle = 'rgba(40,40,40,0.5)';
    for (let x = 0; x < w; x += 6) g.fillRect(x, 142 + (x % 12 ? 0 : 3), 3, 2);
    const glow = g.createLinearGradient(0, 0, 0, h * 0.5);
    glow.addColorStop(0, 'rgba(255,240,200,0.35)');
    glow.addColorStop(1, 'rgba(255,240,200,0)');
    g.fillStyle = glow;
    g.fillRect(0, 0, w, h);
  }, { repeat: true });
}
let standCache = null;

/** Gilt letters on the dark green fascia, with a fine gold line border. */
function signTex(text) {
  return canvasTex(1024, 96, (g, w, h) => {
    g.fillStyle = '#1e3b2c';
    g.fillRect(0, 0, w, h);
    g.strokeStyle = '#b8953f';
    g.lineWidth = 3;
    g.strokeRect(8, 8, w - 16, h - 16);
    g.fillStyle = '#d9b45a';
    g.font = font(58);
    g.textAlign = 'center';
    g.textBaseline = 'middle';
    g.fillText(text, w / 2, h / 2 + 3);
  });
}
