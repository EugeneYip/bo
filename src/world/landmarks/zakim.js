import * as THREE from 'three';
import { ROADS } from '../mapdata.js';
import { deckHeight } from '../roads.js';
import { flatGeo } from './kit.js';
import { canvasTex } from './textures.js';

// Leonard P. Zakim Bunker Hill Memorial Bridge: two inverted-Y board-formed concrete towers (~82 m)
// with chamfered, tapering legs and stainless pylon caps, fanned stay cables socketed into the tower
// and anchored on steel outriggers outside the deck fascia, and the blue LED uplighting.
// The road layer lays only the running surface (road def bridge.structure = 'landmark'); this module
// builds the rest: concrete barriers with steel railings, fascia, soffit, edge girders, floor beams,
// light poles, approach piers (none in the main span), rounded pile caps with waterline stain and foam.
// Every height on the deck is sampled from the world's actual (ramped) deck profile.
// Local frame: origin at the road point at northing 700, local -z = along the road to the north.

const ROAD = 'Leonard P. Zakim Bridge';
const WATER = -1.2;
const SOFFIT = 1.9; // soffit depth below the running surface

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

/** Fallback deck profile when no world is built: roads.deckHeight on the bare road polyline. */
function profileFallback(D) {
  const R = roadDef(), pts = R.pts;
  const cum = [0];
  for (let i = 1; i < pts.length; i++) cum.push(cum[i - 1] + Math.hypot(pts[i].x - pts[i - 1].x, pts[i].z - pts[i - 1].z));
  const sAt = (n) => {
    for (let i = 1; i < pts.length; i++) {
      const a = pts[i - 1], c = pts[i];
      const t = (-n - a.z) / (c.z - a.z);
      if (t >= 0 && t <= 1) return cum[i - 1] + t * (cum[i] - cum[i - 1]);
    }
    return n < 600 ? 0 : cum[cum.length - 1];
  };
  const ms = R.bridge?.mainSpan;
  const e = { bridge: { deck: D, flat: ms ? [sAt(ms[0]), sAt(ms[1])] : null }, setA: 0, setB: 0, length: cum[cum.length - 1] };
  return (n) => deckHeight(e, sAt(n));
}

/** Tapering prism with chamfered vertical edges between two rectangles {x, y, z, w, d}. */
function chamferLoft(r0, r1, c0, c1) {
  const ring = (r, ch) => {
    const hw = r.w / 2, hd = r.d / 2, c = Math.min(ch, hw * 0.45, hd * 0.45);
    return [[hw - c, hd], [hw, hd - c], [hw, -hd + c], [hw - c, -hd], [-hw + c, -hd], [-hw, -hd + c], [-hw, hd - c], [-hw + c, hd]].map(([x, z]) => [r.x + x, r.y, r.z + z]);
  };
  const A = ring(r0, c0), B = ring(r1, c1);
  const v = [];
  for (let i = 0; i < 8; i++) {
    const j = (i + 1) % 8;
    v.push(A[i], B[j], B[i], A[i], A[j], B[j]);
  }
  for (let i = 1; i < 7; i++) {
    v.push(A[0], A[i + 1], A[i]);
    v.push(B[0], B[i], B[i + 1]);
  }
  return flatGeo(v);
}

function roundedRect(w, d, r) {
  const s = new THREE.Shape();
  const hw = w / 2, hd = d / 2;
  s.moveTo(-hw + r, -hd);
  s.lineTo(hw - r, -hd);
  s.absarc(hw - r, -hd + r, r, -Math.PI / 2, 0, false);
  s.lineTo(hw, hd - r);
  s.absarc(hw - r, hd - r, r, 0, Math.PI / 2, false);
  s.lineTo(-hw + r, hd);
  s.absarc(-hw + r, hd - r, r, Math.PI / 2, Math.PI, false);
  s.lineTo(-hw, -hd + r);
  s.absarc(-hw + r, -hd + r, r, Math.PI, Math.PI * 1.5, false);
  return s;
}

/** Vertical extrusion of a rounded-rectangle plan from y0 to y1 (optionally chamfered top edge). */
function capGeo(w, d, r, y0, y1, bevel = 0) {
  const g = new THREE.ExtrudeGeometry(roundedRect(w - bevel * 2, d - bevel * 2, Math.max(0.2, r - bevel)), {
    depth: y1 - y0 - bevel * 2,
    bevelEnabled: bevel > 0,
    bevelThickness: bevel,
    bevelSize: bevel,
    bevelSegments: 1,
    curveSegments: 6,
  });
  g.rotateX(-Math.PI / 2).translate(0, y0 + bevel, 0);
  return g;
}

/** Foam ring around a rounded pile cap: white, noisy, fading out over ~2 m. Plane size S metres. */
function foamTexture(S, w, d, r) {
  return canvasTex(256, 256, (g) => {
    const img = g.createImageData(256, 256);
    const hash = (x, y) => {
      const s = Math.sin(x * 127.1 + y * 311.7) * 43758.5453;
      return s - Math.floor(s);
    };
    const noise = (x, y) => {
      const ix = Math.floor(x), iy = Math.floor(y), fx = x - ix, fy = y - iy;
      const a = hash(ix, iy), b = hash(ix + 1, iy), c = hash(ix, iy + 1), e = hash(ix + 1, iy + 1);
      const ux = fx * fx * (3 - 2 * fx), uy = fy * fy * (3 - 2 * fy);
      return a + (b - a) * ux + (c - a) * uy + (a - b - c + e) * ux * uy;
    };
    for (let j = 0; j < 256; j++) {
      for (let i = 0; i < 256; i++) {
        const x = ((i + 0.5) / 256 - 0.5) * S, z = ((j + 0.5) / 256 - 0.5) * S;
        const qx = Math.abs(x) - (w / 2 - r), qz = Math.abs(z) - (d / 2 - r);
        const dist = Math.hypot(Math.max(qx, 0), Math.max(qz, 0)) + Math.min(Math.max(qx, qz), 0) - r;
        const n = 0.5 * noise(i / 9, j / 9) + 0.3 * noise(i / 3.5, j / 3.5) + 0.2 * noise(i / 1.6, j / 1.6);
        let a = dist < -0.05 ? 0 : (dist < 1.1 ? 0.98 : Math.exp(-(dist - 1.1) / 4.2) * Math.min(1, Math.max(0, (n - 0.12) * 2.8)));
        a = Math.min(1, a * 1.3);
        const k = (j * 256 + i) * 4;
        img.data[k] = img.data[k + 1] = img.data[k + 2] = 250;
        img.data[k + 3] = Math.round(a * 235);
      }
    }
    g.putImageData(img, 0, 0);
  });
}

export default function build(b, def, ctx) {
  const L = b.lib;
  const R = roadDef();
  const deck = def.deck ?? R.bridge?.deck ?? 14;
  const sw = Array.isArray(R.sidewalk) ? Math.max(...R.sidewalk) : R.sidewalk ?? 3;
  const HW = (R.width ?? 18) / 2 + sw; // running-surface half width (barrier inner face)
  const BAR = 0.55; // barrier width
  const OUT = HW + BAR + 0.3; // outer face of the fascia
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

  // Materials. Smooth board-formed concrete (lift lines + rain streaks, no panel checker); uplighting
  // bright at the fixtures and decaying up the concrete. LEDs glow only faintly before full dark.
  L.variant('formConcrete', 'zk_concrete', { color: 0xc2c1ba, grime: 0.62, macro: 0.36, normalScale: 1.9, soilY: -1.2, soilH: 4, flood: { color: 0x6f9dff, intensity: 3.2, y0: 1, y1: 58, top: 0.05, pow: 2.2 } });
  L.variant('formConcrete', 'zk_shaft', { color: 0xcac9c2, grime: 0.55, macro: 0.32, normalScale: 1.8, flood: { color: 0x7aa6ff, intensity: 2.4, y0: 50, y1: 78, top: 0.12, pow: 1.6 } });
  L.variant('formConcrete', 'zk_deckconc', { color: 0xd6d6d2, grime: 0.3, macro: 0.2, flood: { color: 0x9cc4ff, intensity: 0.8, y0: 0, y1: 18, top: 0.6 } });
  L.variant('formConcrete', 'zk_soffit', { color: 0xb7bcc2, grime: 0.04 });
  L.define('zk_steel', { color: 0xb4bcc5, metal: 0.4, rough: 0.42, macro: 0.05, flood: { color: 0x7fa8ff, intensity: 1.4, y0: 0, y1: 18, top: 0.4 } });
  L.define('zk_rail', { color: 0xd6dade, metal: 0.6, rough: 0.35 });
  L.define('zk_cap', { color: 0xe3e7ec, metal: 0.92, rough: 0.2, envBoost: 1.5, flood: { color: 0x9cc2ff, intensity: 2.2, y0: 72, y1: 86, top: 0.8 } });
  L.define('zk_led', { color: 0x3c4652, emissive: 0x3a78ff, emDay: 0.1, emIntensity: 6.0, rough: 0.3, ao: false });
  L.define('zk_fixture', { color: 0x2a2d31, metal: 0.6, rough: 0.5 });
  L.define('zk_lens', { color: 0xbcd6ff, emissive: 0x5a8dff, emDay: 0.15, emIntensity: 8.0, ao: false });
  L.define('zk_cable', { ...L.def('cable'), color: 0xc3c8cd, metal: 0.45, rough: 0.4, emissive: 0x2f63e0, emDay: 0, emIntensity: 1.1, minPx: 0.0016, baseR: 0.17, coverage: true, transparent: true, depthWrite: true, flood: { color: 0x76a4ff, intensity: 2.6, y0: 4, y1: 84, top: 0.3, pow: 1.4 } });
  L.define('zk_foam', { mapTex: foamTexture(31, 13, 13, 3.2), alphaTest: 0.4, // cut-out (writes depth) so the water pass cannot paint over it
    uv: 'keep', color: 0xffffff, rough: 0.85, emissive: 0x5f78ad, emDay: 0, emIntensity: 0.35, ao: false, vertexColors: false }); // night: the pier floods wash the foam blue

  // ---------------------------------------------------------------- deck structure (pitched 5 m segments)
  const TN = [625, 770];
  const STEP = 5;
  // start past the landing junction's mouth (its setback), where turning lanes join the deck
  const setA = world?.roadGraph?.edges.find((e) => e.name === ROAD)?.setA ?? 0;
  const n0 = Math.ceil(N0 + Math.max(8, setA + 1)), n1 = Math.floor(N1 - 8);
  for (let n = n0; n < n1 - 0.01; n += STEP) {
    const n2 = Math.min(n1, n + STEP);
    const ya = deckY(n), yc = deckY(n2);
    const a = road(n), c = road(n2);
    const len = Math.hypot(c.x - a.x, c.z - a.z);
    const ry = Math.atan2(c.x - a.x, c.z - a.z);
    const rx = -Math.atan2(yc - ya, len);
    const L2 = Math.hypot(len, yc - ya) + 0.3;
    const high = Math.min(ya, yc) > 4.2;
    b.at({ x: (a.x + c.x) / 2, y: (ya + yc) / 2, z: (a.z + c.z) / 2, ry, rx }, () => {
      for (const s of [-1, 1]) {
        // concrete barrier (sloped toe), steel railing on top, outer fascia with drip lip
        b.box(BAR, 1.07, L2, 'zk_deckconc', { x: s * (HW + BAR / 2), y0: -0.02 });
        b.box(0.16, 0.32, L2, 'zk_deckconc', { x: s * (HW + 0.05), y0: -0.02, tint: 0xe2e2e2 });
        b.box(0.08, 0.08, L2, 'zk_rail', { x: s * (HW + BAR / 2), y0: 1.5 });
        b.box(0.05, 0.05, L2, 'zk_rail', { x: s * (HW + BAR / 2), y0: 1.25, tier: 'mid' });
        b.box(0.3, high ? SOFFIT + 1.1 : 2.2, L2, 'zk_deckconc', { x: s * (OUT - 0.15), y0: high ? -SOFFIT : -1.1 });
        b.box(0.55, 0.22, L2, 'zk_deckconc', { x: s * (OUT - 0.05), y0: 0.88, tint: 0xf0f0f0 });
        if (high) {
          b.box(0.06, 0.12, L2, 'zk_led', { x: s * (OUT + 0.03), y0: -1.25 });
          // box edge girder under the soffit
          b.box(1.5, 1.9, L2, 'zk_steel', { x: s * (OUT - 1.4), y0: -SOFFIT - 1.88, tint: 0x9a9a9a });
        }
      }
      if (high) {
        b.box(2 * OUT - 0.5, 0.3, L2, 'zk_soffit', { y0: -SOFFIT });
        b.box(2 * OUT - 4.4, 0.9, 0.36, 'zk_fixture', { y0: -SOFFIT - 0.9, tier: 'mid' });
      } else {
        b.box(2 * HW, 0.3, L2, 'zk_soffit', { y0: -1.1 });
      }
      b.inTier('near', () => {
        for (const s of [-1, 1]) for (let z = -len / 2; z < len / 2; z += 2.0) b.box(0.07, 0.48, 0.07, 'zk_rail', { x: s * (HW + BAR / 2), y0: 1.05, z });
      });
    });
  }
  // light poles every 36 m on both barriers (staggered), arms over the carriageway
  b.inTier('mid', () => {
    for (let n = n0 + 14; n < n1 - 6; n += 36) {
      for (const s of [-1, 1]) {
        const nn = n + (s > 0 ? 18 : 0);
        if (nn > n1 - 6 || TN.some((t) => Math.abs(nn - t) < 9)) continue;
        const r = road(nn), y = deckY(nn);
        b.at({ x: r.x + r.qx * s * (HW + BAR / 2), y, z: r.z + r.qz * s * (HW + BAR / 2), ry: Math.atan2(r.dx, r.dz) }, () => {
          b.cyl(0.15, 10, 'zk_rail', { y0: 1.07, r2: 0.09, seg: 8 });
          b.box(2.8, 0.12, 0.14, 'zk_rail', { x: -s * 1.35, y: 10.9 });
          b.box(1.0, 0.2, 0.45, 'lampCool', { x: -s * 2.6, y: 10.8 });
        });
      }
    }
  });
  // approach piers come from the generic bridge builder (layout): one row only

  // ---------------------------------------------------------------- towers
  const TOP = 82;
  const JY = 54; // leg junction height
  const legX = (y) => 20 - 17.6 * ((y - (WATER + 1)) / (JY - (WATER + 1)));
  const anchorage = (e, s, yDeck, toward) => {
    // steel outrigger on the fascia with an inclined socket aligned to the cable
    const ex = e.x + e.qx * s * (OUT + 0.5), ez = e.z + e.qz * s * (OUT + 0.5);
    const E = new THREE.Vector3(ex, yDeck + 0.12, ez);
    b.at({ x: e.x + e.qx * s * (OUT + 0.42), y: yDeck, z: e.z + e.qz * s * (OUT + 0.42), ry: Math.atan2(e.dx, e.dz) }, () => {
      b.box(0.95, 0.5, 0.8, 'zk_steel', { y0: -0.55 });
      b.box(0.8, 0.7, 0.12, 'zk_steel', { y0: -1.2, z: 0.3 });
      b.box(0.8, 0.7, 0.12, 'zk_steel', { y0: -1.2, z: -0.3 });
      b.box(1.36, 0.08, 1.16, 'zk_steel', { y0: -0.06 });
    });
    const u = new THREE.Vector3().subVectors(toward, E).normalize();
    b.tube([E, E.clone().addScaledVector(u, 2.8)], 0.34, 'zk_steel', { radial: 8, tier: 'mid' });
    b.tube([E.clone().addScaledVector(u, 2.7), E.clone().addScaledVector(u, 3.0)], 0.4, 'zk_rail', { radial: 8, tier: 'mid' });
    return E;
  };
  const foamGeo = new THREE.PlaneGeometry(31, 31).rotateX(-Math.PI / 2);
  for (const [ti, tn] of TN.entries()) {
    const r = road(tn);
    const yd = deckY(tn);
    b.at({ x: r.x, z: r.z, ry: Math.atan2(r.dx, r.dz) }, () => {
      // rounded pile caps with a chamfered top, tide stain + algae band, foam ring on the water
      for (const s of [-1, 1]) {
        b.add(capGeo(13, 13, 3.2, -4.2, 1.9, 0.45), 'zk_concrete', { x: s * 20 });
        b.add(capGeo(13.08, 13.08, 3.24, WATER - 0.35, WATER + 1.7), 'zk_concrete', { x: s * 20, tint: 0x8c877c });
        b.add(capGeo(13.12, 13.12, 3.26, WATER - 0.3, WATER + 0.6), 'zk_concrete', { x: s * 20, tint: 0x3e4337 });
        b.add(foamGeo, 'zk_foam', { x: s * 20, y: WATER + 0.2, uv: 'keep' });
        b.inTier('mid', () => {
          for (let k = 0; k < 16; k++) {
            const a = (k / 16) * Math.PI * 2, rr = 7.9 / Math.max(Math.abs(Math.cos(a)), Math.abs(Math.sin(a)), 0.78);
            b.cyl(0.24, 4.2, 'woodDark', { x: s * 20 + Math.cos(a) * rr, y0: WATER - 1.2, z: Math.sin(a) * rr, seg: 7, tint: 0x8a8278 });
          }
          for (const wy of [WATER + 0.9, WATER + 2.4]) b.ring(15.9, 15.9, [[0, 0], [0.3, 0], [0.3, 0.32], [0, 0.32]], 'woodDark', { x: s * 20, y: wy, tint: 0x9a9288 });
        });
        b.solid(13, 6.1, 13, { x: s * 20, y0: -4.2 });
        // LED floodlight fixtures aimed up each leg
        b.inTier('mid', () => {
          for (const fz of [-3.4, 3.4]) {
            b.box(0.9, 0.5, 0.7, 'zk_fixture', { x: s * 18.4, y0: 1.9, z: fz });
            b.box(0.7, 0.06, 0.5, 'zk_lens', { x: s * 18.4, y0: 2.4, z: fz });
          }
        });
      }
      // splayed legs (inverted Y): tapering, chamfered edges
      for (const s of [-1, 1]) {
        b.add(chamferLoft({ x: s * 20, y: 1.6, z: 0, w: 5.6, d: 5.9 }, { x: s * 2.6, y: JY, z: 0, w: 2.9, d: 3.6 }, 0.9, 0.5), 'zk_concrete');
        b.inTier('mid', () => {
          const at = (y) => {
            const t = (y - 1.6) / (JY - 1.6);
            return { x: s * (20 - 17.4 * t), y, z: 0, w: 5.6 - 2.7 * t + 0.07, d: 5.9 - 2.3 * t + 0.07 };
          };
          for (let y = 6.1; y < JY - 3; y += 4.5) b.add(chamferLoft(at(y), at(y + 0.14), 0.88, 0.5), 'zk_concrete', { tint: 0x8f8d85 });
        });
        b.collider(s * 18.2, 5, 0, 2, 4, 2.4, 0);
        b.collider(s * (legX(yd + 5) + 0.2), yd + 5, 0, 1.4, 5, 2.2, 0);
      }
      // tapered crossbeam under the edge girders, with bearings
      const yb = yd - SOFFIT - 1.9;
      b.add(chamferLoft({ x: 0, y: yb - 3.2, z: 0, w: 2 * legX(yb - 3.2) - 1.0, d: 3.0 }, { x: 0, y: yb, z: 0, w: 2 * legX(yb) + 0.6, d: 4.6 }, 0.5, 0.6), 'zk_concrete');
      for (const s of [-1, 1]) b.box(2.0, 0.3, 2.4, 'zk_fixture', { x: s * (OUT - 1.4), y0: yb - 0.02, tier: 'mid' });
      b.inTier('mid', () => {
        for (const s of [-1, 1]) {
          b.box(0.8, 0.45, 0.8, 'zk_fixture', { x: s * (legX(yb) - 1.6), y0: yb, z: 1.6 });
          b.box(0.6, 0.05, 0.6, 'zk_lens', { x: s * (legX(yb) - 1.6), y0: yb + 0.45, z: 1.6 });
        }
      });
      // upper shaft: chamfered taper, recessed anchorage slot on both faces, stainless cap and spire
      const YC = TOP - 12; // foot of the steel cap
      const sh = (y) => {
        const t = (y - (JY - 2)) / (YC - (JY - 2));
        return { x: 0, y, z: 0, w: 6.4 - 2.2 * t, d: 4.2 - 0.95 * t };
      };
      b.add(chamferLoft(sh(JY - 2), sh(YC), 0.8, 0.5), 'zk_shaft');
      b.inTier('mid', () => {
        for (const fz of [-1, 1]) b.frustum({ x: 0, y: JY + 2, z: fz * 2.02, w: 2.4, d: 0.2 }, { x: 0, y: YC - 1, z: fz * 1.67, w: 1.5, d: 0.2 }, 'steelDark');
        for (let y = JY + 2.5; y < YC - 2; y += 4.5) {
          const r0 = sh(y), r1 = sh(y + 0.14);
          b.add(chamferLoft({ ...r0, w: r0.w + 0.07, d: r0.d + 0.07 }, { ...r1, w: r1.w + 0.07, d: r1.d + 0.07 }, 0.78, 0.5), 'zk_shaft', { tint: 0x8f8d85 });
        }
      });
      // stainless obelisk cap: collar, gently tapering clad shaft with vertical seams, pyramidion
      b.ring(4.5, 3.5, [[0, 0], [0.22, 0.12], [0.22, 0.62], [0, 0.75]], 'zk_cap', { y: YC - 0.2, out: true });
      b.frustum({ x: 0, y: YC, z: 0, w: 4.2, d: 3.25 }, { x: 0, y: TOP - 0.8, z: 0, w: 3.2, d: 2.5 }, 'zk_cap');
      b.inTier('mid', () => {
        for (const fz of [-1, 1]) for (const k of [-1, 0, 1]) b.frustum({ x: k * 0.7, y: YC + 0.6, z: fz * 1.64, w: 0.05, d: 0.05 }, { x: k * 0.53, y: TOP - 1.0, z: fz * 1.27, w: 0.05, d: 0.05 }, 'steelDark');
        b.ring(3.25, 2.55, [[0, 0], [0.12, 0.06], [0.12, 0.26], [0, 0.32]], 'zk_cap', { y: TOP - 1.1, out: true });
      });
      b.frustum({ x: 0, y: TOP - 0.8, z: 0, w: 3.2, d: 2.5 }, { x: 0, y: TOP + 3.4, z: 0, w: 0.22, d: 0.22 }, 'zk_cap');
      b.sphere(0.4, 'lampRed', { y: TOP + 3.5, tier: 'base' });
      for (const s of [-1, 1]) b.sphere(0.25, 'lampRed', { x: s * 1.9, y: JY + 1, tier: 'mid' });
    });

    // ---------------------------------------------------------------- stay cables (two planes, socketed at both ends)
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
          b.tube([A, E], isMain ? 0.15 : 0.18, 'zk_cable', { tier: 'base', radial: 6 });
          // socket (guide pipe + anchor head) where the cable enters the tower
          const u = new THREE.Vector3().subVectors(E, A).normalize();
          b.tube([A.clone().addScaledVector(u, -0.2), A.clone().addScaledVector(u, 1.7)], 0.3, 'zk_steel', { radial: 8, tier: 'mid' });
        }
      }
    }
  }
  return { lod: { near: 160, mid: 1500, cull: 5000 } };
}
