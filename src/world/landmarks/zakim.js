import * as THREE from 'three';
import { ROADS } from '../mapdata.js';

// Leonard P. Zakim Bunker Hill Memorial Bridge: two inverted-Y board-formed concrete towers (~82 m)
// with stainless pylon caps, fanned LED-lit stay cables, and the structural deck under the layout's
// road ribbon (road "Leonard P. Zakim Bridge" at def.deck = 14 m): steel edge girders, floor beams,
// concrete soffit, fascia with an LED strip, barriers, railings, light poles, approach piers, and
// tower footings with fender systems at the waterline.
// Local frame: origin at the road point at northing 700, local -z = along the road to the north.

const ROAD = 'Leonard P. Zakim Bridge';
const DH = 12.2; // deck half width (18 m carriageway + 2 x 3 m sidewalks)
const WATER = -1.2;
const N0 = 506, N1 = 829; // deck extent (road ends at 505 / 830)

function roadPointAt(n) {
  const pts = ROADS.find((r) => r.name === ROAD).pts;
  for (let i = 1; i < pts.length; i++) {
    const a = pts[i - 1], c = pts[i];
    const t = (-n - a.z) / (c.z - a.z);
    if (t >= 0 && t <= 1) return { x: a.x + (c.x - a.x) * t, z: -n };
  }
  return pts[n < 600 ? 0 : pts.length - 1];
}

export default function build(b, def) {
  const L = b.lib;
  const deck = def.deck ?? 14;
  const cos = Math.cos(def.rot), sin = Math.sin(def.rot);
  const toLocal = (p) => {
    const dx = p.x - def.pos.x, dz = p.z - def.pos.z;
    return { x: dx * cos - dz * sin, z: dx * sin + dz * cos };
  };
  /** Road centre (local) at northing n, with unit direction d (toward increasing n) and right normal q. */
  const road = (n) => {
    const p = toLocal(roadPointAt(n));
    const p2 = toLocal(roadPointAt(Math.min(N1 + 1, n + 1)));
    const p1 = toLocal(roadPointAt(Math.max(N0 - 1, n - 1)));
    let dx = p2.x - p1.x, dz = p2.z - p1.z;
    const l = Math.hypot(dx, dz) || 1;
    dx /= l;
    dz /= l;
    return { x: p.x, z: p.z, dx, dz, qx: dz, qz: -dx };
  };

  const concrete = L.variant('formConcrete', 'zk_concrete', { color: 0xdfe3e8, flood: { color: 0x6aa6ff, intensity: 1.4, y0: -2, y1: 86, top: 0.6 } });
  L.define('zk_soffit', { ...L.def('formConcrete'), color: 0xb9bec4, macro: 0.1 });
  L.define('zk_steel', { color: 0xd3d8dd, metal: 0.35, rough: 0.45, macro: 0.04, flood: { color: 0x9cc4ff, intensity: 0.6, y0: 0, y1: 16, top: 1 } });
  L.define('zk_cap', { color: 0xdfe4ea, metal: 0.9, rough: 0.22, envBoost: 1.4, flood: { color: 0x7fb4ff, intensity: 2.0, y0: 70, y1: 85, top: 1 } });
  L.define('zk_led', { color: 0x9cc8ff, emissive: 0x3d7bff, emDay: 0.0, emIntensity: 3.0, rough: 0.3, ao: false });
  L.define('zk_fender', { color: 0x1a1b1d, rough: 0.85 });
  L.define('zk_cable', { ...L.def('cable'), emissive: 0x6c9dff, emIntensity: 2.4, baseR: 0.16 });

  // ---------------------------------------------------------------- deck structure (segment by segment)
  const STEP = 5;
  for (let n = N0; n < N1 - 0.01; n += STEP) {
    const n2 = Math.min(N1, n + STEP);
    const a = road(n), c = road(n2);
    const len = Math.hypot(c.x - a.x, c.z - a.z);
    const ry = Math.atan2(c.x - a.x, c.z - a.z);
    b.at({ x: (a.x + c.x) / 2, z: (a.z + c.z) / 2, ry }, () => {
      const L2 = len + 0.06;
      b.box(2 * DH - 0.4, 0.45, L2, 'zk_soffit', { y0: deck - 0.62 });
      for (const s of [-1, 1]) {
        b.box(1.6, 2.2, L2, 'zk_steel', { x: s * (DH - 0.8), y0: deck - 2.8 });
        b.box(0.14, 1.25, L2, 'zk_steel', { x: s * (DH + 0.07), y0: deck - 0.95 });
        b.box(0.1, 0.14, L2, 'zk_led', { x: s * (DH + 0.18), y0: deck - 1.0 });
        // concrete barrier with steel railing on top
        b.box(0.46, 1.0, L2, 'concreteWarm', { x: s * (DH - 0.23), y0: deck + 0.1 });
        b.solid(0.5, 2.2, len, { x: s * (DH - 0.23), y0: deck });
        b.box(0.1, 0.1, L2, 'zk_steel', { x: s * (DH - 0.23), y0: deck + 1.55, tier: 'mid' });
      }
      b.box(2 * DH - 2.6, 1.3, 0.5, 'steelDark', { y0: deck - 2.0, tier: 'mid' });
      b.inTier('near', () => {
        for (const s of [-1, 1]) for (let z = -len / 2; z < len / 2; z += 2.5) b.box(0.07, 0.5, 0.07, 'zk_steel', { x: s * (DH - 0.23), y0: deck + 1.1, z });
      });
    });
  }
  // light poles every 30 m, alternating sides, arm over the carriageway
  b.inTier('mid', () => {
    for (let n = N0 + 12; n < N1 - 5; n += 30) {
      for (const s of [-1, 1]) {
        const r = road(n + (s > 0 ? 15 : 0));
        if (Math.abs(n + (s > 0 ? 15 : 0) - 625) < 6 || Math.abs(n + (s > 0 ? 15 : 0) - 775) < 6) continue;
        const ry = Math.atan2(r.dx, r.dz);
        b.at({ x: r.x + r.qx * s * (DH - 0.25), z: r.z + r.qz * s * (DH - 0.25), ry }, () => {
          b.cyl(0.14, 9.5, 'zk_steel', { y0: deck + 1.1, r2: 0.09, seg: 8 });
          b.box(2.6, 0.12, 0.12, 'zk_steel', { x: -s * 1.2, y: deck + 10.5 });
          b.box(0.9, 0.18, 0.4, 'lampCool', { x: -s * 2.4, y: deck + 10.4 });
        });
      }
    }
  });
  // approach piers (twin columns + cap); no colliders so streets underneath stay open
  for (const n of [522, 556, 590, 812]) {
    const r = road(n);
    b.at({ x: r.x, z: r.z, ry: Math.atan2(r.dx, r.dz) }, () => {
      for (const s of [-1, 1]) {
        b.cyl(1.25, deck - 2.8 + 4, concrete, { x: s * 7, y0: -4, seg: 16 });
      }
      b.frustum({ x: 0, y: deck - 5.2, z: 0, w: 18, d: 2.6 }, { x: 0, y: deck - 2.8, z: 0, w: 2 * DH - 1, d: 3.0 }, concrete);
    });
  }

  // ---------------------------------------------------------------- towers
  const TN = [625, 775];
  const TOP = 82;
  const JY = 54; // leg junction height
  const legX = (y) => 20 - 17.6 * ((y - (WATER + 1)) / (JY - (WATER + 1)));
  for (const [ti, tn] of TN.entries()) {
    const r = road(tn);
    const try_ = Math.atan2(r.dx, r.dz);
    b.at({ x: r.x, z: r.z, ry: try_ }, () => {
      // footings with chamfered tops and a rubber/timber fender ring at the waterline
      for (const s of [-1, 1]) {
        b.box(13, 4.6, 13, concrete, { x: s * 20, y0: -4.2 });
        b.frustum({ x: s * 20, y: 0.4, z: 0, w: 13, d: 13 }, { x: s * 20, y: 1.2, z: 0, w: 11, d: 11 }, concrete);
        b.solid(13, 5.4, 13, { x: s * 20, y0: -4.2 });
        b.ring(15.2, 15.2, [[0, WATER - 0.8], [0, WATER + 1.6], [-0.5, WATER + 1.6], [-0.5, WATER - 0.8]], 'zk_fender', { x: s * 20, caps: 'top' });
        b.inTier('mid', () => {
          for (let k = -6; k <= 6; k += 2) {
            for (const [fx, fz] of [[k, 7.6], [k, -7.6], [7.6, k], [-7.6, k]]) b.box(0.35, 3.4, 0.35, 'woodDark', { x: s * 20 + fx, y0: WATER - 1.2, z: fz });
          }
        });
      }
      // splayed legs (inverted Y) with a slender outer fin for the faceted look
      for (const s of [-1, 1]) {
        b.frustum({ x: s * 20, y: WATER + 1, z: 0, w: 3.8, d: 4.8 }, { x: s * 2.4, y: JY, z: 0, w: 2.6, d: 3.6 }, concrete);
        b.frustum({ x: s * 20.3, y: WATER + 1, z: 0, w: 1.2, d: 5.6 }, { x: s * 2.5, y: JY, z: 0, w: 0.8, d: 4.3 }, concrete, { tier: 'mid' });
        b.collider(s * 17.2, 6, 0, 2, 7.5, 2.4, 0);
        b.collider(s * 13.6, deck + 5, 0, 1.6, 5, 2.2, 0);
      }
      // tapered crossbeam under the deck girders, with bearing pads
      const yb = deck - 2.8;
      b.frustum({ x: 0, y: yb - 3.6, z: 0, w: 2 * legX(yb - 3.6) - 1.0, d: 3.0 }, { x: 0, y: yb - 0.4, z: 0, w: 2 * legX(yb - 0.4) + 0.6, d: 4.6 }, concrete);
      b.box(2 * legX(yb) + 0.6, 0.4, 4.8, concrete, { y0: yb - 0.4 });
      for (const s of [-1, 1]) b.box(2.0, 0.3, 2.4, 'steelDark', { x: s * (DH - 0.8), y0: yb - 0.05, tier: 'mid' });
      // upper shaft: tapering, recessed anchorage slot on both faces, stainless cap and spire
      b.frustum({ x: 0, y: JY - 2, z: 0, w: 6.4, d: 4.2 }, { x: 0, y: TOP - 7, z: 0, w: 3.8, d: 3.1 }, concrete);
      b.inTier('mid', () => {
        for (const fz of [-1, 1]) b.frustum({ x: 0, y: JY + 2, z: fz * 2.02, w: 2.6, d: 0.2 }, { x: 0, y: TOP - 8, z: fz * 1.5, w: 1.6, d: 0.2 }, 'steelDark');
      });
      b.frustum({ x: 0, y: TOP - 7, z: 0, w: 3.8, d: 3.1 }, { x: 0, y: TOP - 2.5, z: 0, w: 3.2, d: 2.6 }, 'zk_cap');
      b.frustum({ x: 0, y: TOP - 2.5, z: 0, w: 3.2, d: 2.6 }, { x: 0, y: TOP + 2.5, z: 0, w: 0.25, d: 0.25 }, 'zk_cap');
      b.ring(3.9, 3.2, [[0, 0], [0.18, 0.1], [0.18, 0.5], [0, 0.6]], 'zk_cap', { y: TOP - 7.3 });
      b.sphere(0.4, 'lampRed', { y: TOP + 2.6, tier: 'base' });
      for (const s of [-1, 1]) b.sphere(0.25, 'lampRed', { x: s * 1.9, y: JY + 1, tier: 'mid' });
    });

    // ---------------------------------------------------------------- stay cables (two planes to the deck edges)
    const mainDir = ti === 0 ? 1 : -1; // +n toward the other tower from the south tower
    const half = (TN[1] - TN[0]) / 2;
    for (const dir of [mainDir, -mainDir]) {
      const isMain = dir === mainDir;
      const n = isMain ? 12 : 10;
      const maxD = isMain ? half - 5 : ti === 0 ? 58 : N1 - 2 - tn;
      for (let i = 0; i < n; i++) {
        const t = i / (n - 1);
        const yA = JY + 4 + t * (TOP - JY - 12);
        const dist = 11 + t * (maxD - 11);
        const e = road(tn + dir * dist);
        for (const s of [-1, 1]) {
          const ax = r.x + r.qx * s * (0.9 + (1 - t) * 0.4) + r.dx * dir * 1.6;
          const az = r.z + r.qz * s * (0.9 + (1 - t) * 0.4) + r.dz * dir * 1.6;
          const ex = e.x + e.qx * s * (DH + 0.35), ez = e.z + e.qz * s * (DH + 0.35);
          const A = new THREE.Vector3(ax, yA, az), E = new THREE.Vector3(ex, deck + 0.2, ez);
          b.tube([A, E], isMain ? 0.16 : 0.2, 'zk_cable', { tier: 'base', radial: 6 });
          b.inTier('near', () => {
            b.cyl(0.32, 1.6, 'zk_steel', { x: ex, y: deck + 0.6, z: ez, seg: 8 });
          });
        }
      }
    }
  }
  return { lod: { near: 160, mid: 1500, cull: 5000 } };
}
