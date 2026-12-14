import * as THREE from 'three';

// Cast-iron post lanterns for landmark plazas and walks (shared by Marsh Plaza, the MFA forecourt and
// the Northeastern terrace). A moulded base, a tapering fluted-look shaft with collars and a short ladder
// rest, and a four-sided tapered lantern: iron cup, corner bars and a hipped cap with a finial. The
// glass is grey and reflective by day and glows warm only after dark (it never reads as a white box).

const V = (x, y, z) => new THREE.Vector3(x, y, z);

export function lampMaterials(L) {
  L.define('lm_lampGlass', { color: 0x7d807c, rough: 0.1, metal: 0.35, envBoost: 1.1, emissive: 0xffcf8a, emIntensity: 2.8, emDay: 0, macro: 0 });
  // (no cast shadow: a 7 cm shaft is under a shadow-map texel and its shadow lands as a dithered
  // ladder on the nearest wall)
  L.define('lm_lampIron', { color: 0x1b1c1d, metal: 0.6, rough: 0.42, macro: 0.05, castShadow: false });
}

/** Lantern post standing at (x, y, z); o.h = post height to the lantern cup (default 3.4). */
export function lampPost(b, x, y, z, o = {}) {
  lampMaterials(b.lib);
  const iron = 'lm_lampIron';
  const h = o.h ?? 3.4;
  b.inTier(o.tier || 'mid', () => {
    b.at({ x, y, z, ry: o.ry || 0 }, () => {
      // base and shaft
      b.lathe([[0.21, 0], [0.21, 0.09], [0.18, 0.13], [0.16, 0.2], [0.13, 0.52], [0.115, 0.58], [0.1, 0.64], [0.082, 0.72]], iron, { seg: 12 });
      b.cyl(0.072, h - 0.72, iron, { y0: 0.72, r2: 0.056, seg: 10 });
      for (const cy of [1.35, h - 0.16]) b.lathe([[0.07, cy], [0.095, cy + 0.03], [0.095, cy + 0.07], [0.065, cy + 0.1]], iron, { seg: 10 });
      // ladder rest: two short stubs tight under the lantern (a long crossbar reads as a defect)
      b.box(0.26, 0.022, 0.022, iron, { y: h - 0.3 });
      for (const s of [-1, 1]) b.sphere(0.022, iron, { x: s * 0.13, y: h - 0.3, seg: 6, rings: 4 });
      // lantern: cup, tapered glass body, corner bars, cap, finial
      const y0 = h;
      b.lathe([[0.03, y0 - 0.02], [0.1, y0 + 0.05], [0.16, y0 + 0.12], [0.17, y0 + 0.16]], iron, { seg: 12 });
      const g0 = y0 + 0.16, g1 = y0 + 0.74, w0 = 0.24, w1 = 0.36;
      b.frustum({ x: 0, y: g0, z: 0, w: w0, d: w0 }, { x: 0, y: g1, z: 0, w: w1, d: w1 }, 'lm_lampGlass');
      for (const [sx, sz] of [[-1, -1], [1, -1], [1, 1], [-1, 1]]) {
        b.strut(V((sx * w0) / 2, g0, (sz * w0) / 2), V((sx * w1) / 2, g1, (sz * w1) / 2), 0.028, iron);
      }
      b.box(w0 + 0.05, 0.04, w0 + 0.05, iron, { y0: g0 - 0.02 });
      b.box(w1 + 0.07, 0.05, w1 + 0.07, iron, { y0: g1 });
      b.hip(w1 + 0.16, w1 + 0.16, 0.24, iron, { y0: g1 + 0.05 });
      b.cyl(0.05, 0.12, iron, { y0: g1 + 0.27, seg: 8 });
      b.sphere(0.05, iron, { y: g1 + 0.42, seg: 8, rings: 5 });
    });
  });
  b.solid(0.4, h + 1, 0.4, { x, y0: 0, z });
}
