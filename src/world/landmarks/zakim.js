import * as THREE from 'three';
import { ROADS } from '../mapdata.js';

// Leonard P. Zakim Bunker Hill Memorial Bridge: two inverted-Y concrete towers (~82 m) and fanned
// white stay cables. The deck itself is built by the layout agent along road "Leonard P. Zakim
// Bridge" at deck height def.deck (14 m); towers straddle it and cables anchor on its edges.
// Local frame: origin at the road point at northing 700, local -z = along the road to the north.

const DECK_HALF = 12.2; // 18 m carriageway + 2 x 3 m sidewalks, cables anchor on the fascia
const WATER = -1.2;

function roadPointAt(name, n) {
  const pts = ROADS.find((r) => r.name === name).pts;
  for (let i = 1; i < pts.length; i++) {
    const a = pts[i - 1], c = pts[i];
    const t = (-n - a.z) / (c.z - a.z);
    if (t >= 0 && t <= 1) return { x: a.x + (c.x - a.x) * t, z: -n };
  }
  return pts[0];
}

export default function build(b, def) {
  const deck = def.deck ?? 14;
  const cos = Math.cos(def.rot), sin = Math.sin(def.rot);
  const toLocal = (p) => {
    const dx = p.x - def.pos.x, dz = p.z - def.pos.z;
    return { x: dx * cos - dz * sin, z: dx * sin + dz * cos };
  };
  const concrete = b.lib.variant('concrete', 'zk_concrete', { rgb: [1.55, 1.7, 2.2], flood: { color: 0x5d9bff, intensity: 1.5, y0: -2, y1: 86, top: 0.55 } });
  const cable = 'cable';

  // towers at northing 625 (south, Boston side) and 775 (north, Charlestown side)
  const towers = [625, 775].map((n) => toLocal(roadPointAt('Leonard P. Zakim Bridge', n)));
  const TOP = 82;
  const JY = 54; // leg junction height
  for (const [ti, tp] of towers.entries()) {
    b.at({ x: tp.x, y: 0, z: tp.z }, () => {
      // pile caps in the river
      for (const s of [-1, 1]) {
        b.box(9, 3.2, 9, concrete, { x: s * 20, y0: WATER - 2, z: 0 });
        b.solid(9, 4, 9, { x: s * 20, y0: WATER - 2 });
      }
      // splayed legs (inverted Y) - outer chamfered faces
      for (const s of [-1, 1]) {
        b.frustum({ x: s * 20, y: WATER + 1, z: 0, w: 3.6, d: 4.6 }, { x: s * 2.4, y: JY, z: 0, w: 2.6, d: 3.6 }, concrete);
        // slender inner fin gives the legs their faceted look
        b.frustum({ x: s * 20.2, y: WATER + 1, z: 0, w: 1.2, d: 5.4 }, { x: s * 2.5, y: JY, z: 0, w: 0.8, d: 4.2 }, concrete, { tier: 'mid' });
        // leg collider (approximate vertical boxes below/above the deck)
        b.collider(s * 17.2, 6, 0, 2, 7.5, 2.4, 0);
        b.collider(s * 13.6, deck + 5, 0, 1.6, 5, 2.2, 0);
      }
      // cross beam carrying the deck
      b.box(36, 2.4, 3.6, concrete, { y0: deck - 3.4, z: 0 });
      b.box(31, 1.2, 4.2, concrete, { y0: deck - 2.2, z: 0, tier: 'mid' });
      // upper shaft: tapering, with a vertical slot, ending in a point
      b.frustum({ x: 0, y: JY - 2, z: 0, w: 6.4, d: 4.0 }, { x: 0, y: TOP - 6, z: 0, w: 3.6, d: 3.0 }, concrete);
      b.frustum({ x: 0, y: TOP - 6, z: 0, w: 3.6, d: 3.0 }, { x: 0, y: TOP + 1.5, z: 0, w: 0.4, d: 0.6 }, concrete);
      // cable anchorage plates on both faces (white steel)
      b.inTier('mid', () => {
        for (const fz of [-1, 1]) b.frustum({ x: 0, y: JY + 2, z: fz * 1.95, w: 3.2, d: 0.25 }, { x: 0, y: TOP - 4, z: fz * 1.45, w: 2.0, d: 0.25 }, 'steel');
      });
      // aviation light
      b.sphere(0.45, 'lampRed', { y: TOP + 1.6, tier: 'base' });

      // ---------------------------------------------------------------- stay cables
      // main span (toward the other tower) and back span; two inclined planes converge on the shaft.
      const mainDir = ti === 0 ? -1 : 1; // local z toward the other tower
      const spanLen = Math.abs(towers[1].z - towers[0].z);
      for (const dir of [mainDir, -mainDir]) {
        const isMain = dir === mainDir;
        const n = isMain ? 11 : 10;
        for (let i = 0; i < n; i++) {
          const t = i / (n - 1);
          const yA = JY + 4 + t * (TOP - JY - 9); // anchor on tower (low cables anchor low)
          const dist = isMain ? 12 + t * (spanLen / 2 - 16) : 10 + t * 50;
          for (const s of [-1, 1]) {
            const a = new THREE.Vector3(s * (0.9 + (1 - t) * 0.4), yA, dir * 1.5);
            const e = new THREE.Vector3(s * DECK_HALF, deck + 0.9, dir * dist);
            b.tube([a, e], isMain ? 0.16 : 0.2, cable, { tier: 'base', radial: 5 });
          }
        }
      }
    });
  }
  return { lod: { near: 150, mid: 1400, cull: 5000 } };
}
