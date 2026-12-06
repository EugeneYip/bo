import * as THREE from 'three';
import { ROADS } from '../mapdata.js';

// Leonard P. Zakim Bunker Hill Memorial Bridge: two inverted-Y board-formed concrete towers (~82 m)
// with stainless pylon caps, fanned stay cables anchored on steel outriggers outside the deck fascia,
// and the blue LED uplighting the bridge is known for. The deck itself (carriageway, parapets,
// railings, lamps, soffit, approach piers) comes from the road layer (world/roadsBridges.js); this
// module adds the structure around it: steel edge girders and floor beams under the soffit, the
// fascia LED strip, cable anchorages, tower crossbeams and footings. Every height on the deck is
// sampled from the world's actual (ramped) deck profile so cables and beams meet it exactly.
// Local frame: origin at the road point at northing 700, local -z = along the road to the north.

const ROAD = 'Leonard P. Zakim Bridge';
const WATER = -1.2;
const DECK_T = 1.3; // road-layer deck thickness (soffit below the running surface)

function roadDef() {
  return ROADS.find((r) => r.name === ROAD);
}

function roadPointAt(n) {
  const pts = roadDef().pts;
  for (let i = 1; i < pts.length; i++) {
    const a = pts[i - 1], c = pts[i];
    const t = (-n - a.z) / (c.z - a.z);
    if (t >= 0 && t <= 1) return { x: a.x + (c.x - a.x) * t, z: -n };
  }
  return pts[n < 600 ? 0 : pts.length - 1];
}

/** Fallback deck profile (mirrors roads.deckHeight for a single-edge bridge) when no world is built. */
function profileFallback(D) {
  const pts = roadDef().pts;
  const cum = [0];
  for (let i = 1; i < pts.length; i++) cum.push(cum[i - 1] + Math.hypot(pts[i].x - pts[i - 1].x, pts[i].z - pts[i - 1].z));
  const L = cum[cum.length - 1];
  const ramp = Math.min(L * 0.42, Math.max(30, D * 9));
  const sm = (x) => {
    const t = Math.max(0, Math.min(1, x));
    return t * t * (3 - 2 * t);
  };
  return (n) => {
    let s = 0;
    for (let i = 1; i < pts.length; i++) {
      const a = pts[i - 1], c = pts[i];
      const t = (-n - a.z) / (c.z - a.z);
      if (t >= 0 && t <= 1) {
        s = cum[i - 1] + t * (cum[i] - cum[i - 1]);
        break;
      }
    }
    return D * Math.min(sm(s / ramp), sm((L - s) / ramp));
  };
}

export default function build(b, def, ctx) {
  const L = b.lib;
  const R = roadDef();
  const deck = def.deck ?? R.bridge?.deck ?? 14;
  const sw = Array.isArray(R.sidewalk) ? Math.max(...R.sidewalk) : R.sidewalk ?? 3;
  const OUT = (R.width ?? 18) / 2 + sw + 0.42; // outer face of the road layer's parapet/fascia
  const N0 = -R.pts[0].z, N1 = -R.pts[R.pts.length - 1].z;
  const fallback = profileFallback(deck);
  const world = ctx?.world;
  /** Running-surface height at northing n (sampled from the built road deck when available). */
  const deckY = (n) => {
    const p = roadPointAt(n);
    const y = world?.groundHeight ? world.groundHeight(p.x, p.z, 200) : NaN;
    return Number.isFinite(y) && y > 0.05 ? y : fallback(n);
  };
  const cos = Math.cos(def.rot), sin = Math.sin(def.rot);
  const toLocal = (p) => {
    const dx = p.x - def.pos.x, dz = p.z - def.pos.z;
    return { x: dx * cos - dz * sin, z: dx * sin + dz * cos };
  };
  /** Road centre (local) at northing n, with unit direction d (toward increasing n) and right normal q. */
  const road = (n) => {
    const p = toLocal(roadPointAt(n));
    const p2 = toLocal(roadPointAt(Math.min(N1, n + 1)));
    const p1 = toLocal(roadPointAt(Math.max(N0, n - 1)));
    let dx = p2.x - p1.x, dz = p2.z - p1.z;
    const l = Math.hypot(dx, dz) || 1;
    dx /= l;
    dz /= l;
    return { x: p.x, z: p.z, dx, dz, qx: dz, qz: -dx };
  };

  // Materials. Uplighting: bright at the fixtures, decaying up the concrete (pow falloff) so night
  // reads as lit structure instead of a uniform blue wash. LEDs glow a little before full dark.
  L.variant('formConcrete', 'zk_concrete', { color: 0xe4e6e8, flood: { color: 0x6f9dff, intensity: 3.2, y0: 1, y1: 58, top: 0.05, pow: 2.2 } });
  L.variant('formConcrete', 'zk_shaft', { color: 0xe4e6e8, flood: { color: 0x7aa6ff, intensity: 2.4, y0: 50, y1: 78, top: 0.12, pow: 1.6 } });
  L.define('zk_steel', { color: 0xb4bcc5, metal: 0.4, rough: 0.42, macro: 0.05, flood: { color: 0x7fa8ff, intensity: 1.4, y0: 0, y1: 18, top: 0.4 } });
  L.define('zk_cap', { color: 0xe3e7ec, metal: 0.92, rough: 0.2, envBoost: 1.5, flood: { color: 0x9cc2ff, intensity: 2.2, y0: 72, y1: 86, top: 0.8 } });
  L.define('zk_led', { color: 0xa8ccff, emissive: 0x3a78ff, emDay: 0.45, emIntensity: 6.0, rough: 0.3, ao: false });
  L.define('zk_fixture', { color: 0x2a2d31, metal: 0.6, rough: 0.5 });
  L.define('zk_lens', { color: 0xbcd6ff, emissive: 0x5a8dff, emDay: 0.3, emIntensity: 8.0, ao: false });
  L.define('zk_cable', { ...L.def('cable'), color: 0xe9edf2, emissive: 0x2f63e0, emDay: 0.06, emIntensity: 1.1, baseR: 0.16, flood: { color: 0x76a4ff, intensity: 2.6, y0: 4, y1: 84, top: 0.3, pow: 1.4 } });

  // ---------------------------------------------------------------- under-deck steel + fascia LEDs
  const STEP = 5;
  const n0 = Math.ceil(N0 + 4), n1 = Math.floor(N1 - 4);
  for (let n = n0; n < n1 - 0.01; n += STEP) {
    const n2 = Math.min(n1, n + STEP);
    const ya = deckY(n), yc = deckY(n2);
    if (Math.min(ya, yc) < 4.2) continue;
    const a = road(n), c = road(n2);
    const len = Math.hypot(c.x - a.x, c.z - a.z);
    const ry = Math.atan2(c.x - a.x, c.z - a.z);
    const rx = -Math.atan2(yc - ya, len);
    const L2 = Math.hypot(len, yc - ya) + 0.08;
    b.at({ x: (a.x + c.x) / 2, y: (ya + yc) / 2, z: (a.z + c.z) / 2, ry, rx }, () => {
      for (const s of [-1, 1]) {
        // box edge girder under the soffit, with a drip lip and the blue LED strip on the fascia
        b.box(1.5, 1.9, L2, 'zk_steel', { x: s * (OUT - 1.25), y0: -DECK_T - 1.88 });
        b.box(0.1, 0.18, L2, 'zk_led', { x: s * (OUT + 0.05), y0: -0.92 });
        b.box(0.32, 0.12, L2, 'zk_steel', { x: s * (OUT + 0.06), y0: -DECK_T - 0.1 });
      }
      b.box(2 * OUT - 4.2, 0.9, 0.36, 'zk_fixture', { y0: -DECK_T - 0.92, tier: 'mid' });
    });
  }

  // ---------------------------------------------------------------- towers
  const TN = [625, 770];
  const TOP = 82;
  const JY = 54; // leg junction height
  const legX = (y) => 20 - 17.6 * ((y - (WATER + 1)) / (JY - (WATER + 1)));
  const anchorage = (e, s, yDeck, toward) => {
    // steel outrigger on the fascia with an inclined socket aligned to the cable
    const ex = e.x + e.qx * s * (OUT + 0.5), ez = e.z + e.qz * s * (OUT + 0.5);
    const E = new THREE.Vector3(ex, yDeck + 0.12, ez);
    b.at({ x: e.x + e.qx * s * (OUT + 0.42), y: yDeck, z: e.z + e.qz * s * (OUT + 0.42), ry: Math.atan2(e.dx, e.dz) }, () => {
      b.box(0.8, 0.42, 0.7, 'zk_steel', { y0: -0.45 });
      b.box(0.8, 0.5, 0.12, 'zk_steel', { y0: -0.95, z: 0.22, tier: 'near' });
      b.box(0.8, 0.5, 0.12, 'zk_steel', { y0: -0.95, z: -0.22, tier: 'near' });
    });
    const u = new THREE.Vector3().subVectors(toward, E).normalize();
    b.tube([E, E.clone().addScaledVector(u, 1.9)], 0.24, 'zk_steel', { radial: 8, tier: 'mid' });
    return E;
  };
  for (const [ti, tn] of TN.entries()) {
    const r = road(tn);
    const yd = deckY(tn);
    b.at({ x: r.x, z: r.z, ry: Math.atan2(r.dx, r.dz) }, () => {
      // pile caps: chamfered, with a darker tide band at the waterline (no fender skirt)
      for (const s of [-1, 1]) {
        b.box(13, 5.4, 13, 'zk_concrete', { x: s * 20, y0: -4.2 });
        b.box(13.08, 0.9, 13.08, 'zk_concrete', { x: s * 20, y0: WATER - 0.35, tint: 0x9a9690 });
        b.frustum({ x: s * 20, y: 1.2, z: 0, w: 13, d: 13 }, { x: s * 20, y: 1.9, z: 0, w: 10.6, d: 11.4 }, 'zk_concrete');
        b.solid(13, 6.1, 13, { x: s * 20, y0: -4.2 });
        // LED floodlight fixtures aimed up each leg
        b.inTier('mid', () => {
          for (const fz of [-3.4, 3.4]) {
            b.box(0.9, 0.5, 0.7, 'zk_fixture', { x: s * 18.4, y0: 1.9, z: fz });
            b.box(0.7, 0.06, 0.5, 'zk_lens', { x: s * 18.4, y0: 2.4, z: fz });
          }
        });
      }
      // splayed legs (inverted Y) with a slender outer fin for the faceted look
      for (const s of [-1, 1]) {
        b.frustum({ x: s * 20, y: 1.8, z: 0, w: 3.8, d: 4.8 }, { x: s * 2.4, y: JY, z: 0, w: 2.6, d: 3.6 }, 'zk_concrete');
        b.frustum({ x: s * 20.3, y: 1.8, z: 0, w: 1.2, d: 5.6 }, { x: s * 2.5, y: JY, z: 0, w: 0.8, d: 4.3 }, 'zk_concrete', { tier: 'mid' });
        b.collider(s * 18.2, 5, 0, 2, 4, 2.4, 0);
        b.collider(s * (legX(yd + 5) + 0.2), yd + 5, 0, 1.4, 5, 2.2, 0);
      }
      // tapered crossbeam under the edge girders, with bearings
      const yb = yd - DECK_T - 1.9;
      b.frustum({ x: 0, y: yb - 3.2, z: 0, w: 2 * legX(yb - 3.2) - 1.0, d: 3.0 }, { x: 0, y: yb - 0.4, z: 0, w: 2 * legX(yb - 0.4) + 0.6, d: 4.6 }, 'zk_concrete');
      b.box(2 * legX(yb) + 0.6, 0.4, 4.8, 'zk_concrete', { y0: yb - 0.4 });
      for (const s of [-1, 1]) b.box(2.0, 0.3, 2.4, 'zk_fixture', { x: s * (OUT - 1.25), y0: yb - 0.02, tier: 'mid' });
      // fixtures on the crossbeam washing the upper legs
      b.inTier('mid', () => {
        for (const s of [-1, 1]) {
          b.box(0.8, 0.45, 0.8, 'zk_fixture', { x: s * (legX(yb) - 1.6), y0: yb, z: 1.6 });
          b.box(0.6, 0.05, 0.6, 'zk_lens', { x: s * (legX(yb) - 1.6), y0: yb + 0.45, z: 1.6 });
        }
      });
      // upper shaft: tapering, recessed anchorage slot on both faces, stainless cap and spire
      b.frustum({ x: 0, y: JY - 2, z: 0, w: 6.4, d: 4.2 }, { x: 0, y: TOP - 7, z: 0, w: 3.8, d: 3.1 }, 'zk_shaft');
      b.inTier('mid', () => {
        for (const fz of [-1, 1]) b.frustum({ x: 0, y: JY + 2, z: fz * 2.02, w: 2.6, d: 0.2 }, { x: 0, y: TOP - 8, z: fz * 1.5, w: 1.6, d: 0.2 }, 'steelDark');
        for (const fz of [-1, 1]) for (let k = 0; k < 6; k++) b.box(3.1 - k * 0.2, 0.08, 0.08, 'zk_shaft', { y: JY + 6 + k * 3.6, z: fz * (2.12 - k * 0.07) });
      });
      b.frustum({ x: 0, y: TOP - 7, z: 0, w: 3.8, d: 3.1 }, { x: 0, y: TOP - 2.5, z: 0, w: 3.2, d: 2.6 }, 'zk_cap');
      b.frustum({ x: 0, y: TOP - 2.5, z: 0, w: 3.2, d: 2.6 }, { x: 0, y: TOP + 2.5, z: 0, w: 0.25, d: 0.25 }, 'zk_cap');
      b.ring(3.9, 3.2, [[0, 0], [0.18, 0.1], [0.18, 0.5], [0, 0.6]], 'zk_cap', { y: TOP - 7.3 });
      b.sphere(0.4, 'lampRed', { y: TOP + 2.6, tier: 'base' });
      for (const s of [-1, 1]) b.sphere(0.25, 'lampRed', { x: s * 1.9, y: JY + 1, tier: 'mid' });
    });

    // ---------------------------------------------------------------- stay cables (two planes, deck-edge anchorages)
    const mainDir = ti === 0 ? 1 : -1; // +n toward the other tower from the south tower
    const half = (TN[1] - TN[0]) / 2;
    for (const dir of [mainDir, -mainDir]) {
      const isMain = dir === mainDir;
      const count = isMain ? 12 : 10;
      let maxD = isMain ? half - 4 : 60;
      if (!isMain) while (maxD > 24 && deckY(tn + dir * maxD) < 4.5) maxD -= 2; // keep anchors on the raised deck
      for (let i = 0; i < count; i++) {
        const t = i / (count - 1);
        const yA = JY + 4 + t * (TOP - JY - 12);
        const dist = 11 + t * (maxD - 11);
        const ne = tn + dir * dist;
        const e = road(ne);
        const ye = deckY(ne);
        for (const s of [-1, 1]) {
          const ax = r.x + r.qx * s * (0.9 + (1 - t) * 0.4) + r.dx * dir * 1.6;
          const az = r.z + r.qz * s * (0.9 + (1 - t) * 0.4) + r.dz * dir * 1.6;
          const A = new THREE.Vector3(ax, yA, az);
          const E = anchorage(e, s, ye, A);
          b.tube([A, E], isMain ? 0.16 : 0.19, 'zk_cable', { tier: 'base', radial: 6 });
        }
      }
    }
  }
  return { lod: { near: 160, mid: 1500, cull: 5000 } };
}
