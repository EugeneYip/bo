import { offsetPolylineMiter, cumLengths, pointInPoly, polyArea, polyBounds, closestOnPolyline, distToPolyEdge, insetLoops, segIntersect } from './geom.js';
import { addPoly, addWall, addRows, edging, bleedStrip, wornLine, leafScatter, CURB, BRICK_DISTRICTS } from './roadsMesh.js';
import { TILE } from './roadsConst.js';
import { APRON_KEY, LAWN_APRON_KEY, DOOR_APRON_KEY, PONDS } from './roadsRaster.js';
import { fbm2, RNG } from '../core/rng.js';
import { WORLD_BOUNDS, DISTRICTS } from './mapdata.js';

// Low-rise residential districts: the ground round the houses (front yards, side gaps, back yards) is
// lawn, not paving; from the air these neighborhoods then read green between the roofs, as they do
// (campus halls, georgian_hall: the Yard, the river houses and HBS stand in lawns too). BU as well: one
// continuous lawn round the halls and Marsh Chapel's plaza (paved courts there read as a cobble field)
const LAWN_STYLES = new Set(['triple_decker', 'georgian_hall', 'bu_brownstone']);
// ...and the Harvard athletics fields round the stadium (a paved block there read as one grey slab)
const LAWN_DISTRICTS = new Set([...DISTRICTS.filter((d) => LAWN_STYLES.has(d.style)).map((d) => d.id), 'athletics']);
// Paved blocks: the depth of the paved band along the street before the interior turns to lawn. Rowhouse
// districts keep a narrow band (front areaways, stoops); elsewhere the band runs to the back of the
// deepest lot, so only true courtyards (behind every building) turn green.
const ROW_STYLES = new Set(['brownstone', 'federal_brick', 'tenement']);
const STYLE_OF = new Map(DISTRICTS.map((d) => [d.id, d.style]));
const ROW_BAND = 5.5;
// ...with a slab front walk at each BU house, from the sidewalk back to the facade, so the stoop and
// its landing stand on paving (the house's front yard is at most 3.8 m deep)
const DOOR_APRON_STYLES = new Set(['bu_brownstone']);
const DOOR_APRON_D = 3.9;

// Ground below and around the street network: base terrain with the water cut out, rolling
// skirt hills beyond the city, riverbed, granite embankments, block fills, parks and paths.

export const WATER_Y = -1.2;
export const BED_Y = -3.6;
// Ornamental ponds (Public Garden lagoon, Frog Pond): water just below the coping over a shallow
// basin, so the clear water shows a wet stone floor instead of a deep pit wall.
export const POND_Y = -0.1;
export const POND_BED_Y = -0.9;
const SMALL_LOOP = 20000; // m²: smaller water loops that are not ponds are fens / brooks (river-style banks)
const loopKey = (p) => `${Math.round(p.x * 100)},${Math.round(p.z * 100)}`;
// Flat terrain extent: the playable bounds plus a ~1 km flat margin (it contains every water polygon);
// the skirt hills ring it out to the horizon. Follows WORLD_BOUNDS, so a bigger map needs no edit here.
export const INNER = {
  minX: WORLD_BOUNDS.minX - 950,
  maxX: WORLD_BOUNDS.maxX + 1050,
  minZ: WORLD_BOUNDS.minZ - 950,
  maxZ: WORLD_BOUNDS.maxZ + 1000,
};
const SKIRT = 3600;

/** Union of water polygons that share exact edges (edge cancellation). Returns loops of {x,z}. */
export function waterLoops(water) {
  const key = (p) => `${Math.round(p.x * 100)},${Math.round(p.z * 100)}`;
  const edges = new Map();
  for (const w of water) {
    let poly = w.poly;
    if (polyArea(poly) > 0) poly = [...poly].reverse(); // orient all the same way (interior on the right)
    for (let i = 0; i < poly.length; i++) {
      const a = poly[i], b = poly[(i + 1) % poly.length];
      const ka = key(a), kb = key(b);
      if (ka === kb) continue;
      const rev = `${kb}>${ka}`;
      if (edges.has(rev)) edges.delete(rev);
      else edges.set(`${ka}>${kb}`, { a, b, ka, kb });
    }
  }
  const out = new Map();
  for (const e of edges.values()) out.set(e.ka, e);
  const loops = [];
  const used = new Set();
  for (const e of edges.values()) {
    if (used.has(e)) continue;
    const loop = [];
    let cur = e;
    let guard = 0;
    while (cur && !used.has(cur) && guard++ < 10000) {
      used.add(cur);
      loop.push({ x: cur.a.x, z: cur.a.z });
      cur = out.get(cur.kb);
    }
    if (loop.length >= 3) loops.push(loop);
  }
  return loops;
}

/**
 * Build all ground geometry into the batcher.
 * raisedAt(x, z) -> true when the point lies inside a raised (curb height) block fill.
 */
export function buildGround({ bat, blocks, parks, water, raisedAt, quality, ramps = [], decks = [], sites = [] }) {
  const loops = waterLoops(water);
  const info = { loops, colliders: { base: null }, walls: [], pondBeds: [] };

  // --- flat base with water holes (also the physics ground) ---
  const rect = [
    { x: INNER.minX, z: INNER.minZ },
    { x: INNER.maxX, z: INNER.minZ },
    { x: INNER.maxX, z: INNER.maxZ },
    { x: INNER.minX, z: INNER.maxZ },
  ];
  const gb = bat.get('groundBase', 0, 0);
  const startV = gb.pos.length / 3, startI = gb.idx.length;
  addPoly(gb, rect, loops, -0.02, (x, z) => [x / TILE.grass, z / TILE.grass]);
  // collider copy of the base (y = 0)
  const bp = gb.pos.slice(startV * 3);
  for (let i = 1; i < bp.length; i += 3) bp[i] = 0;
  info.colliders.base = { pos: new Float32Array(bp), idx: new Uint32Array(gb.idx.slice(startI).map((i) => i - startV)) };

  // --- skirt hills (beyond the flat area), height ramps from 0 at the flat edge ---
  const step = quality.drawDistance > 1500 ? 150 : 220;
  const ox0 = INNER.minX - SKIRT, ox1 = INNER.maxX + SKIRT, oz0 = INNER.minZ - SKIRT, oz1 = INNER.maxZ + SKIRT;
  const nx = Math.ceil((ox1 - ox0) / step), nz = Math.ceil((oz1 - oz0) / step);
  const H = (x, z) => {
    const dx = Math.max(INNER.minX - x, 0, x - INNER.maxX), dz = Math.max(INNER.minZ - z, 0, z - INNER.maxZ);
    const d = Math.hypot(dx, dz);
    if (d <= 0) return -0.02;
    // rolling wooded hills (to ~150 m) rising within a kilometre of the flat edge, so the aerial views
    // end in a broken skyline of hills rather than a level olive plain
    const t = Math.min(1, d / 1100), ramp = t * t * (3 - 2 * t);
    return -0.02 + ramp * (24 + 125 * fbm2(x / 1100, z / 1100, 4, 31)) + ramp * 12 * fbm2(x / 260, z / 260, 2, 37);
  };
  const tb = bat.get('terrain', ox0, oz0);
  // emit cells that are fully outside the flat rect; cells straddling it are snapped to its edge
  const xs = [], zs = [];
  for (let i = 0; i <= nx; i++) xs.push(ox0 + i * step);
  for (let j = 0; j <= nz; j++) zs.push(oz0 + j * step);
  const snapX = (x) => (Math.abs(x - INNER.minX) < step ? INNER.minX : Math.abs(x - INNER.maxX) < step ? INNER.maxX : x);
  const snapZ = (z) => (Math.abs(z - INNER.minZ) < step ? INNER.minZ : Math.abs(z - INNER.maxZ) < step ? INNER.maxZ : z);
  const XS = [...new Set(xs.map(snapX))].sort((a, b) => a - b);
  const ZS = [...new Set(zs.map(snapZ))].sort((a, b) => a - b);
  const base = tb.pos.length / 3;
  for (const z of ZS) for (const x of XS) {
    tb.pos.push(x, H(x, z), z);
    tb.nor.push(0, 1, 0);
    tb.uv.push(x / 40, z / 40);
  }
  const W = XS.length;
  for (let j = 1; j < ZS.length; j++) {
    for (let i = 1; i < W; i++) {
      const cx = (XS[i] + XS[i - 1]) / 2, cz = (ZS[j] + ZS[j - 1]) / 2;
      if (cx > INNER.minX && cx < INNER.maxX && cz > INNER.minZ && cz < INNER.maxZ) continue;
      const a = base + (j - 1) * W + i - 1, b = a + 1, c = base + j * W + i - 1, d = c + 1;
      tb.idx.push(a, c, b, b, c, d);
    }
  }
  // smooth normals for the hills
  for (let j = 0; j < ZS.length; j++) {
    for (let i = 0; i < W; i++) {
      const x = XS[i], z = ZS[j];
      const e = 30;
      const hx = H(x + e, z) - H(x - e, z), hz = H(x, z + e) - H(x, z - e);
      const l = Math.hypot(hx, 2 * e, hz);
      const k = (base + j * W + i) * 3;
      tb.nor[k] = -hx / l;
      tb.nor[k + 1] = (2 * e) / l;
      tb.nor[k + 2] = -hz / l;
    }
  }

  // --- riverbed (one big quad under the water cut) ---
  const rb = bat.get('riverbed', 0, 0);
  // ornamental ponds (water at POND_Y over a shallow basin) are the PONDS water ids, as in the raster and
  // water.js; every other loop, however small (Fens, Muddy River), holds river-level water over a deep bed
  const pondKeys = new Set();
  for (const w of water) if (PONDS.has(w.id)) for (const p of w.poly) pondKeys.add(loopKey(p));
  const isPond = (loop) => loop.some((p) => pondKeys.has(loopKey(p)));
  for (const loop of loops) {
    const bb = polyBounds(loop);
    const q = [
      { x: Math.max(INNER.minX, bb.minX - 20), z: Math.max(INNER.minZ, bb.minZ - 20) },
      { x: Math.min(INNER.maxX, bb.maxX + 20), z: Math.max(INNER.minZ, bb.minZ - 20) },
      { x: Math.min(INNER.maxX, bb.maxX + 20), z: Math.min(INNER.maxZ, bb.maxZ + 20) },
      { x: Math.max(INNER.minX, bb.minX - 20), z: Math.min(INNER.maxZ, bb.maxZ + 20) },
    ];
    const small = isPond(loop);
    addPoly(rb, q, null, small ? POND_BED_Y : BED_Y, (x, z) => [x / 8, z / 8]);
    if (small) info.pondBeds.push({ x: (q[0].x + q[2].x) / 2, z: (q[0].z + q[2].z) / 2, hx: (q[2].x - q[0].x) / 2, hz: (q[2].z - q[0].z) / 2 });
  }

  // --- boat ramps (duck tours): resolve the bank crossing of each ramp axis ---
  info.ramps = [];
  for (const r of ramps) {
    const dl = Math.hypot(r.dir.x, r.dir.z) || 1;
    const d = { x: r.dir.x / dl, z: r.dir.z / dl }, nrm = { x: -d.z, z: d.x };
    let t = 0;
    while (t < 80 && !water.some((w) => pointInPoly(r.start.x + d.x * t, r.start.z + d.z * t, w.poly))) t += 0.25;
    const bank = { x: r.start.x + d.x * t, z: r.start.z + d.z * t };
    const end = { x: bank.x + d.x * r.len, z: bank.z + d.z * r.len };
    info.ramps.push({ id: r.id, start: r.start, bank, end, d, nrm, w: r.w, len: r.len, drop: r.drop, apron: t });
  }
  // wall pieces of segment a-c outside every ramp corridor (parameter intervals in 0..1)
  const outsideRamps = (a, c) => {
    let pieces = [[0, 1]];
    for (const R of info.ramps) {
      const q = (p) => (p.x - R.bank.x) * R.nrm.x + (p.z - R.bank.z) * R.nrm.z;
      const u = (p) => (p.x - R.bank.x) * R.d.x + (p.z - R.bank.z) * R.d.z;
      const qa = q(a), qc = q(c), hw = R.w / 2 + 0.3;
      if (Math.abs(qc - qa) < 1e-6) continue;
      let t0 = (-hw - qa) / (qc - qa), t1 = (hw - qa) / (qc - qa);
      if (t0 > t1) [t0, t1] = [t1, t0];
      t0 = Math.max(0, t0);
      t1 = Math.min(1, t1);
      if (t1 <= t0) continue;
      const tm = (t0 + t1) / 2;
      const um = u({ x: a.x + (c.x - a.x) * tm, z: a.z + (c.z - a.z) * tm });
      if (um < -4 || um > R.len) continue;
      const next = [];
      for (const [p0, p1] of pieces) {
        if (t1 <= p0 || t0 >= p1) next.push([p0, p1]);
        else {
          if (t0 > p0) next.push([p0, t0]);
          if (t1 < p1) next.push([t1, p1]);
        }
      }
      pieces = next;
    }
    return pieces;
  };

  // --- embankments: granite wall facing the water + coping on the land side ---
  // Charles banks get a wet waterline band and a riprap toe; harbor and Fort Point quays get a
  // pile-supported timber fender line with a wale, iron bollards and ladders.
  const harborPolys = water.filter((w) => w.id === 'harbor' || w.id === 'fortpoint').map((w) => w.poly);
  const riverPolys = water.filter((w) => w.id === 'charles').map((w) => w.poly);
  const shoreRng = new RNG('shore-edge');
  const seamFrom = new Map();
  for (const b of bat.buckets.values()) seamFrom.set(b, b.pos.length / 3);
  for (const loop of loops) {
    const small = isPond(loop);
    const fen = !small && Math.abs(polyArea(loop)) < SMALL_LOOP;
    const bed = small ? POND_BED_Y : BED_Y;
    const n = loop.length;
    for (let i = 0; i < n; i++) {
      const a = loop[i], c = loop[(i + 1) % n];
      const dx = c.x - a.x, dz = c.z - a.z, L = Math.hypot(dx, dz);
      if (L < 0.05) continue;
      const rx = -dz / L, rz = dx / L;
      const mx = (a.x + c.x) / 2, mz = (a.z + c.z) / 2;
      // water is on the right of travel for our orientation; verify by sampling
      const waterRight = pointInPoly(mx + rx * 0.5, mz + rz * 0.5, loop);
      const f = waterRight ? 1 : -1;
      const landX = mx - rx * f * 1.2, landZ = mz - rz * f * 1.2;
      if (landX < INNER.minX + 5 || landX > INNER.maxX - 5 || landZ < INNER.minZ + 5 || landZ > INNER.maxZ - 5) continue;
      const top = (raisedAt(landX, landZ) ? CURB : 0) + 0.12;
      const wx = mx + rx * f * 2, wz = mz + rz * f * 2;
      const style = small ? 'pond' : fen ? 'river' : harborPolys.some((p) => pointInPoly(wx, wz, p)) ? 'harbor' : riverPolys.some((p) => pointInPoly(wx, wz, p)) ? 'river' : 'pond';
      for (const [t0, t1] of outsideRamps(a, c)) {
        if (t1 - t0 < 1e-3) continue;
        const A = { x: a.x + dx * t0, z: a.z + dz * t0 }, C = { x: a.x + dx * t1, z: a.z + dz * t1 };
        // under a bridge deck the wall stays (lowered below a low deck) but the coping, bollards,
        // piles and ladders are left out, so nothing pokes through the carriageway. A river or pond
        // bank has nothing above its coping, so it runs on unbroken under any deck that clears it.
        const clear = style === 'harbor' ? 1.0 : 0.25;
        for (const [u0, u1, dy] of deckRuns(A, C)) {
          const P0 = { x: A.x + (C.x - A.x) * u0, z: A.z + (C.z - A.z) * u0 }, P1 = { x: A.x + (C.x - A.x) * u1, z: A.z + (C.z - A.z) * u1 };
          if (dy === null || dy > top + (style === 'pond' ? 0.1 : 0) + clear) embank(P0, P1, rx, rz, f, top, bed, mx, mz, style);
          else addWall(bat.get('wall', mx, mz), [P0, P1], Math.min(top, dy - 0.08), bed, f, 1 / 2.4, 1 / 2.4);
        }
      }
      info.walls.push({ a, c, top, bed, f });
    }
  }
  // the bank polygons bend in 5-10 m chords: shade the wall and coping faces smooth across each bend
  // (normals averaged where two faces meet at under ~50 degrees) so a curved quay reads as a curve
  for (const b of bat.buckets.values()) {
    const mk = b.matKey.split(':')[0];
    if (mk === 'wall' || mk === 'curb') smoothSeams(b, seamFrom.get(b) ?? 0);
  }
  // [u0, u1, deckY|null] runs along segment A-C: deckY is the lowest deck height over that stretch
  function deckRuns(A, C) {
    const L = Math.hypot(C.x - A.x, C.z - A.z);
    const near = decks.filter((dk) => {
      const r = dk.hw + Math.max(dk.swL || 0, dk.swR || 0) + 1.2;
      return dk.pts.some((p, i) => i > 0 && distSeg(p, dk.pts[i - 1], A, C) < r);
    });
    if (!near.length || L < 0.05) return [[0, 1, null]];
    const n = Math.max(1, Math.ceil(L / 0.5));
    const runs = [];
    for (let k = 0; k < n; k++) {
      const u = (k + 0.5) / n;
      const x = A.x + (C.x - A.x) * u, z = A.z + (C.z - A.z) * u;
      let dy = null;
      for (const dk of near) {
        const q = closestOnPolyline(dk.pts, x, z);
        if (q.d > dk.hw + Math.max(dk.swL || 0, dk.swR || 0) + 1.2) continue;
        const y = dk.ys[q.i] + (dk.ys[q.i + 1] - dk.ys[q.i]) * q.t;
        dy = dy === null ? y : Math.min(dy, y);
      }
      const last = runs[runs.length - 1];
      if (last && (last[2] === null) === (dy === null)) {
        last[1] = (k + 1) / n;
        if (dy !== null) last[2] = Math.min(last[2], dy);
      } else runs.push([k / n, (k + 1) / n, dy]);
    }
    return runs;
  }
  function distSeg(p, q, A, C) {
    // distance between segments p-q and A-C (sampled ends; adequate for the corridor pre-filter)
    const d1 = Math.min(segD(p, A, C), segD(q, A, C), segD(A, p, q), segD(C, p, q));
    const cross = (o, a2, b2) => (a2.x - o.x) * (b2.z - o.z) - (a2.z - o.z) * (b2.x - o.x);
    const hit = cross(p, q, A) * cross(p, q, C) < 0 && cross(A, C, p) * cross(A, C, q) < 0;
    return hit ? 0 : d1;
  }
  function segD(p, a2, b2) {
    const dx = b2.x - a2.x, dz = b2.z - a2.z, l2 = dx * dx + dz * dz || 1e-9;
    const t = Math.max(0, Math.min(1, ((p.x - a2.x) * dx + (p.z - a2.z) * dz) / l2));
    return Math.hypot(p.x - a2.x - t * dx, p.z - a2.z - t * dz);
  }
  function embank(a, c, rx, rz, f, top, bed, mx, mz, style = 'pond') {
    const L = Math.hypot(c.x - a.x, c.z - a.z);
    const ox = rx * f, oz = rz * f; // unit normal toward the water
    const off = (p, d) => ({ x: p.x + ox * d, z: p.z + oz * d });
    const wb = bat.get('wall', mx, mz);
    const cb = bat.get('curb', mx, mz);
    // pond: a granite coping standing ~22 cm proud of the lawn / promenade
    const ct = style === 'pond' ? top + 0.1 : top;
    addWall(wb, [a, c], ct, bed, f, 1 / 2.4, 1 / 2.4);
    // coping: top strip onto the land side + inner face; it overhangs the wall face with a lip so
    // the edge casts a shadow line
    const ins = style === 'pond' ? 0.45 : 0.55, lip = style === 'pond' ? 0.05 : 0.07;
    const a2 = off(a, -ins), c2 = off(c, -ins), a1 = off(a, lip), c1 = off(c, lip);
    addRows(cb, [
      [{ ...a1, y: ct, u: 0, v: 0 }, { ...c1, y: ct, u: L / TILE.granite, v: 0 }],
      [{ ...a2, y: ct, u: 0, v: (ins + lip) / TILE.granite }, { ...c2, y: ct, u: L / TILE.granite, v: (ins + lip) / TILE.granite }],
    ]);
    addWall(cb, [a2, c2], ct, top - 0.14, -f, 1 / TILE.granite, 1 / TILE.granite);
    addWall(cb, [a1, c1], ct, ct - 0.12, f, 1 / TILE.granite, 1 / TILE.granite);
    shadeLast(cb, 4, [0.86, 0.86, 0.86, 1], [0.95, 0.95, 0.95, 1]);
    if (style === 'pond') {
      // submerged face: dark algae-stained stone under a pale tide line just above the water
      const a3 = off(a, 0.012), c3 = off(c, 0.012);
      addWall(wb, [a3, c3], POND_Y + 0.06, bed, f, 1 / 2.4, 1 / 2.4);
      shadeLast(wb, 4, [0.22, 0.24, 0.2, 1], [0.42, 0.43, 0.38, 1]);
      return;
    }
    // wet, algae-stained band at the waterline (same ashlar mapping, 1.5 cm proud of the face): near
    // black-green weed at the water, dark wet stone to the high-tide line, then a short drying fringe
    const a3 = off(a, 0.015), c3 = off(c, 0.015);
    const weed = [0.13, 0.15, 0.11, 1], wet = [0.27, 0.28, 0.24, 1], damp = [0.62, 0.62, 0.58, 1];
    addWall(wb, [a3, c3], WATER_Y + 0.18, WATER_Y - 0.9, f, 1 / 2.4, 1 / 2.4);
    shadeLast(wb, 4, weed, weed);
    addWall(wb, [a3, c3], WATER_Y + 0.62, WATER_Y + 0.18, f, 1 / 2.4, 1 / 2.4);
    shadeLast(wb, 4, weed, wet);
    addWall(wb, [a3, c3], WATER_Y + 0.82, WATER_Y + 0.62, f, 1 / 2.4, 1 / 2.4);
    shadeLast(wb, 4, damp, [1, 1, 1, 1]);
    const tx = (c.x - a.x) / L, tz = (c.z - a.z) / L;
    if (style === 'river') {
      // riprap toe: irregular granite stones breaking the waterline
      for (let s = shoreRng.float(0, 1.2); s < L; s += shoreRng.float(0.9, 2.2)) {
        if (shoreRng.bool(0.5)) continue;
        const d = shoreRng.float(0.35, 1.5), r = shoreRng.float(0.3, 0.62);
        const px = a.x + tx * s + ox * d, pz = a.z + tz * s + oz * d;
        const yTop = WATER_Y + shoreRng.float(-0.3, 0.26) - d * 0.14;
        const g = shoreRng.float(0.42, 0.7);
        rock(cb, px, yTop - r * 0.55, pz, r * shoreRng.float(0.9, 1.5), r * 0.62, r * shoreRng.float(0.8, 1.2), shoreRng.float(0, Math.PI), [g * 0.92, g * 0.9, g * 0.86, 1]);
      }
      return;
    }
    // harbor quay: timber fender piles, a wale along their faces, bollards and ladders
    const tb = bat.get('timber', mx, mz);
    const nP = Math.max(1, Math.round(L / 3.2));
    for (let k = 0; k <= nP; k++) {
      const s = (L * k) / nP;
      const p = off({ x: a.x + tx * s, z: a.z + tz * s }, 0.2);
      prism(tb, p.x, p.z, tx, tz, 0.16, 0.16, bed + 0.6, top + 0.22, [0.62, 0.56, 0.5, 1]);
    }
    const w0 = off(a, 0.38), w1 = off(c, 0.38);
    const wm = { x: (w0.x + w1.x) / 2, z: (w0.z + w1.z) / 2 };
    prism(tb, wm.x, wm.z, tx, tz, L / 2, 0.1, top - 0.6, top - 0.28, [0.7, 0.64, 0.56, 1]);
    for (let s = shoreRng.float(3, 9); s < L - 1; s += shoreRng.float(12, 18)) {
      const p = off({ x: a.x + tx * s, z: a.z + tz * s }, -0.32);
      bollard(cb, p.x, top, p.z);
    }
    for (let s = shoreRng.float(10, 30); s < L - 2; s += shoreRng.float(38, 55)) {
      for (const sd of [-0.22, 0.22]) {
        const p = off({ x: a.x + tx * (s + sd), z: a.z + tz * (s + sd) }, 0.06);
        prism(cb, p.x, p.z, tx, tz, 0.025, 0.025, WATER_Y - 0.8, top + 0.75, [0.16, 0.15, 0.14, 1]);
      }
      for (let y = WATER_Y - 0.6; y < top; y += 0.3) {
        const p = off({ x: a.x + tx * s, z: a.z + tz * s }, 0.09);
        prism(cb, p.x, p.z, tx, tz, 0.22, 0.018, y - 0.018, y + 0.018, [0.18, 0.17, 0.16, 1]);
      }
    }
  }

  // ramp slabs: concrete apron across the verge, sloped slab into the water, side walls
  for (const R of info.ramps) {
    const hw = R.w / 2;
    const P = (o, u) => ({ x: R.bank.x + R.d.x * u + R.nrm.x * o, z: R.bank.z + R.d.z * u + R.nrm.z * o });
    const n = 8;
    const rows = [-hw, hw].map((o) => Array.from({ length: n + 1 }, (_, k) => {
      const u = (R.len * k) / n;
      const q = P(o, u);
      return { x: q.x, y: -(R.drop * k) / n, z: q.z, u: u / 3, v: (o + hw) / 3 };
    }));
    addRows(bat.get('concrete:ramp', R.bank.x, R.bank.z), rows);
    const wb = bat.get('wall', R.bank.x, R.bank.z);
    for (const [o, f] of [[-hw, -1], [hw, 1]]) {
      const pts = Array.from({ length: n + 1 }, (_, k) => P(o, (R.len * k) / n));
      const ys = pts.map((_, k) => -(R.drop * k) / n);
      // outward-facing side wall: right of travel is +nrm
      addWall(wb, pts, ys.map((y) => y + 0.25), BED_Y, f, 0.4, 0.4);
      addWall(wb, pts, ys.map((y) => y + 0.25), ys, -f, 0.4, 0.4);
      addRows(bat.get('curb', R.bank.x, R.bank.z), [
        pts.map((q, k) => ({ x: q.x, y: ys[k] + 0.25, z: q.z, u: k, v: 0 })),
        pts.map((q, k) => ({ x: q.x + R.nrm.x * f * 0.3, y: ys[k] + 0.25, z: q.z + R.nrm.z * f * 0.3, u: k, v: 0.3 })),
      ]);
    }
    if (R.apron > 0.5) {
      const A0 = (o) => ({ x: R.start.x + R.nrm.x * o, z: R.start.z + R.nrm.z * o });
      const quad = [A0(-hw - 1.5), A0(hw + 1.5), P(hw, 0), P(-hw, 0)];
      addPoly(bat.get('parkingLow', R.start.x, R.start.z), quad, null, 0.003, (x, z) => [x / 5, z / 5]);
    }
  }

  // --- block fills (raised to curb height) ---
  const parkBlock = new Set();
  for (const blk of blocks) {
    if (blk.kind === 'outer' || blk.kind === 'water') continue;
    let mat = 'yard';
    if (blk.kind === 'park' || blk.kind === 'garden') mat = 'grass';
    else if (blk.kind === 'plaza') mat = 'plaza';
    else if (blk.kind === 'parking') mat = 'parking';
    else if (blk.kind === 'island') mat = Math.abs(blk.area) < 400 ? 'concrete' : 'grass';
    // building aprons (forecourts, arcades, gaps between buildings): brick continuing the walk in the
    // brick districts, edge-aligned concrete slabs elsewhere (granite setts read as a dark flat slab in shade)
    if (mat === 'yard') mat = BRICK_DISTRICTS.has(blk.district) ? 'brick' : LAWN_DISTRICTS.has(blk.district) ? 'lawn' : 'yard';
    if (blk.park) parkBlock.add(blk.park);
    const c = blk.center || blk.prop[0];
    const tile = TILE[mat === 'yard' ? 'concrete' : mat === 'lawn' ? 'grass' : mat] || 4;
    // apron slabs keep the bucket tag 'yard:apron' (yard lawns 'grass:apron'): drawn as yard / grass, but
    // (as the old sett fill) neither collided nor raised in the raster (world.js / roadsRaster.js skip the tag)
    const key = mat === 'yard' ? APRON_KEY : mat === 'lawn' ? LAWN_APRON_KEY : mat;
    // a paved block keeps its paving only in a band along the street; its interior, well behind the
    // fronts, is lawn (rear gardens, courtyards), so from the air the block reads green between the
    // roofs and not as a brick-red stain or an empty grey lot
    const courts = (mat === 'brick' || mat === 'yard') && blk.kind === 'urban' && blk.lots?.length && !blk.holes?.length ? courtyards(blk, sites) : [];
    addPoly(bat.get(key, c.x, c.z), blk.prop, courts.length ? courts : blk.holes, CURB, mat === 'grass' || mat === 'lawn' ? (x, z) => [x / tile, z / tile] : edgeAlignedUv(blk.prop, tile));
    for (const court of courts) {
      const gt = TILE.grass || 4;
      addPoly(bat.get(LAWN_APRON_KEY, c.x, c.z), court, null, CURB, (x, z) => [x / gt, z / gt]);
      // trodden soil where the paving gives way to the lawn
      const ring = [...court, court[0]];
      bleedStrip(bat, ring, ring.map(() => CURB), 1, 0.5, 0.42);
      if (ROW_STYLES.has(STYLE_OF.get(blk.district))) rearAlley(bat, blk, court, `ra-${blk.id}-${c.x.toFixed(0)}`);
    }
    if (mat === 'lawn' && blk.lots?.length) doorAprons(bat, blk);
    if (blk.kind === 'park' || blk.kind === 'garden') {
      // granite border where the walk meets the lawn, with worn soil just inside it
      const ring = [...blk.prop, blk.prop[0]];
      const inw = polyArea(blk.prop) < 0 ? 1 : -1;
      edging(bat.get('curb', c.x, c.z), ring, ring.map(() => CURB), inw);
      bleedStrip(bat, offsetPolylineMiter(ring, inw * 0.18, 2), ring.map(() => CURB), inw, 0.45, 0.5);
      // soil kicked over the granite onto the walk
      bleedStrip(bat, ring, ring.map(() => CURB), -inw, 0.5, 0.45, true);
    }
  }
  // --- campus walls (Harvard Yard, HBS): brick on the property line with a cast-stone coping and a
  // capped pier either side of every gate (blocks.js wallRuns); 'campusWall' is collided (world.js)
  info.campusWalls = [];
  const fenceCol = { pos: [], idx: [] };
  info.colliders.fence = fenceCol;
  for (const blk of blocks) {
    if (!blk.walls) continue;
    for (const run of blk.walls) {
      const P = straightRun(run.pts);
      if (P.length < 2) continue;
      const inw = run.inward, y0 = CURB - 0.05;
      // a fenced run is a low brick base under an iron railing between brick piers, so the halls
      // behind it show from the street; a plain run is a full-height brick wall
      const top = run.fence ? CURB + 0.62 : CURB + run.h;
      const c = P[Math.floor(P.length / 2)];
      const wb = bat.get('campusWall', c.x, c.z), cb = bat.get('bridgeConcrete', c.x, c.z);
      const off = (d) => offsetPolylineMiter(P, inw * d, 2);
      const outer = off(0.12), inner = off(0.52), co = off(0.06), ci = off(0.58);
      addWall(wb, outer, top, y0, -inw, 1 / TILE.brick, 1 / TILE.brick);
      addWall(wb, inner, top, y0, inw, 1 / TILE.brick, 1 / TILE.brick);
      const cc = cumLengths(P);
      addRows(cb, [co.map((q, i) => ({ x: q.x, y: top + 0.1, z: q.z, u: cc[i] / 2, v: 0 })), ci.map((q, i) => ({ x: q.x, y: top + 0.1, z: q.z, u: cc[i] / 2, v: 0.26 }))]);
      addWall(cb, co, top + 0.1, top, -inw, 0.5, 0.5);
      addWall(cb, ci, top + 0.1, top, inw, 0.5, 0.5);
      if (run.fence) {
        campusFence(bat, P, cc, inw, top + 0.1, CURB + run.h, y0, !!run.closed, fenceCol);
        info.campusWalls.push({ pts: P, inward: inw, h: run.h, closed: !!run.closed, fence: true });
        continue;
      }
      if (!run.closed) {
        for (const [k, k2] of [[0, 1], [P.length - 1, P.length - 2]]) {
          const a = P[k], b = P[k2];
          const l = Math.hypot(b.x - a.x, b.z - a.z) || 1;
          const tx = (b.x - a.x) / l, tz = (b.z - a.z) / l, nx = -tz * inw, nz = tx * inw;
          const px = a.x + nx * 0.32 + tx * 0.3, pz = a.z + nz * 0.32 + tz * 0.3;
          prism(wb, px, pz, tx, tz, 0.45, 0.45, y0, top + 0.45, [1, 1, 1, 1]);
          prism(cb, px, pz, tx, tz, 0.56, 0.56, top + 0.45, top + 0.62, [1, 1, 1, 1]);
        }
      }
      info.campusWalls.push({ pts: P, inward: inw, h: run.h, closed: !!run.closed });
    }
  }

  // parks that are not a whole block: inside a raised block (Killian Court, City Hall Plaza) they sit
  // on the block top over the yard fill; elsewhere (the Esplanade) at street level
  for (const p of parks) {
    if (parkBlock.has(p.id)) continue;
    const cx = p.poly.reduce((a, q) => a + q.x, 0) / p.poly.length, cz = p.poly.reduce((a, q) => a + q.z, 0) / p.poly.length;
    const top = raisedAt(cx, cz);
    const kind = p.kind === 'plaza' ? 'plaza' : p.kind === 'parking' ? 'parking' : 'grass';
    const mat = top ? kind : `${kind}Low`;
    // keep a raised park inside its host block (never over the sidewalk or the street)
    let poly = p.poly;
    const host = top ? blocks.find((b) => b.kind !== 'outer' && b.kind !== 'water' && pointInPoly(cx, cz, b.prop)) : null;
    if (host) {
      const hring = [...host.prop, host.prop[0]];
      poly = p.poly.map((q) => {
        if (pointInPoly(q.x, q.z, host.prop)) return q;
        const h = closestOnPolyline(hring, q.x, q.z);
        const dx = cx - h.x, dz = cz - h.z, l = Math.hypot(dx, dz) || 1;
        return { x: h.x + (dx / l) * 0.05, z: h.z + (dz / l) * 0.05 };
      });
    }
    const c = poly[0];
    const holes = water.filter((w) => w.poly.every((q) => pointInPoly(q.x, q.z, p.poly))).map((w) => w.poly);
    const tile = TILE[kind] || 4;
    addPoly(bat.get(mat, c.x, c.z), poly, holes, top ? CURB : 0, (x, z) => [x / tile, z / tile]);
    if (top && kind === 'grass') {
      const ring = [...poly, poly[0]];
      const inw = polyArea(poly) < 0 ? 1 : -1;
      edging(bat.get('curb', c.x, c.z), ring, ring.map(() => CURB), inw);
      bleedStrip(bat, offsetPolylineMiter(ring, inw * 0.18, 2), ring.map(() => CURB), inw, 0.45, 0.5);
      // soil kicked over the granite onto the walk
      bleedStrip(bat, ring, ring.map(() => CURB), -inw, 0.5, 0.45, true);
    }
  }

  // --- worn desire lines: shortcuts from the paths across the lawn to the park edge ---
  // (trodden turf and compacted soil read paler and warmer than the dark path-edge soil)
  const TAN = [2.6, 2.4, 2.1];
  for (const p of parks) {
    if (!p.paths || p.kind !== 'park') continue;
    const rr = new RNG(`desire-${p.id}`);
    const ring = [...p.poly, p.poly[0]];
    for (const path of p.paths) {
      if (!rr.bool(0.7)) continue;
      const dp = densify(path.pts, 5);
      const q = dp[rr.int(0, dp.length - 1)];
      const h = closestOnPolyline(ring, q.x, q.z);
      if (h.d < 6 || h.d > 50) continue;
      const al = rr.float(-10, 10);
      const tgt = { x: h.x + h.tx * al, z: h.z + h.tz * al };
      const mid = { x: (q.x + tgt.x) / 2 + rr.float(-3, 3), z: (q.z + tgt.z) / 2 + rr.float(-3, 3) };
      const pts = densify([q, mid, tgt], 3);
      wornLine(bat, pts, pts.map((pt) => (raisedAt(pt.x, pt.z) ? CURB : 0)), rr.float(1.0, 1.6), rr.float(0.55, 0.75), TAN);
    }
    // entry shortcuts: from the walk along the park edge straight across the lawn to the nearest path
    {
      const er = new RNG(`entry-${p.id}`);
      const rd = densify(ring, 2);
      let next = er.float(5, 20), acc = 0;
      for (let i = 1; i < rd.length; i++) {
        acc += Math.hypot(rd[i].x - rd[i - 1].x, rd[i].z - rd[i - 1].z);
        if (acc < next) continue;
        next = acc + er.float(16, 34);
        if (!er.bool(0.45)) continue;
        const q = rd[i];
        let best = null;
        for (const path of p.paths) {
          const h = closestOnPolyline(path.pts, q.x, q.z);
          if (!best || h.d < best.d) best = h;
        }
        if (!best || best.d < 5 || best.d > 28) continue;
        const m = { x: (q.x + best.x) / 2 + er.float(-1.5, 1.5), z: (q.z + best.z) / 2 + er.float(-1.5, 1.5) };
        const pts = densify([q, m, { x: best.x, z: best.z }], 2.5);
        if (pts.some((t) => water.some((w) => pointInPoly(t.x, t.z, w.poly)))) continue;
        wornLine(bat, pts, pts.map((pt) => (raisedAt(pt.x, pt.z) ? CURB : 0)), er.float(0.8, 1.3), er.float(0.5, 0.7), TAN);
      }
    }
    // corner cutting: walkers wear a curved shortcut across the inside of every sharp bend and
    // T-junction of the path network
    const cutCorner = (v, d1, d2) => {
      const L = rr.float(6, 11), k = rr.float(0.3, 0.45);
      const a = { x: v.x + d1.x * L, z: v.z + d1.z * L }, b = { x: v.x + d2.x * L, z: v.z + d2.z * L };
      const m = { x: (a.x + b.x) / 2 + (v.x - (a.x + b.x) / 2) * k, z: (a.z + b.z) / 2 + (v.z - (a.z + b.z) / 2) * k };
      const pts = densify([a, m, b], 2);
      if (pts.some((q) => !pointInPoly(q.x, q.z, p.poly) || water.some((w) => pointInPoly(q.x, q.z, w.poly)))) return;
      wornLine(bat, pts, pts.map((pt) => (raisedAt(pt.x, pt.z) ? CURB : 0)), rr.float(0.9, 1.4), rr.float(0.5, 0.7), TAN);
    };
    const unit = (a, b) => {
      const l = Math.hypot(b.x - a.x, b.z - a.z) || 1;
      return { x: (b.x - a.x) / l, z: (b.z - a.z) / l };
    };
    for (const path of p.paths) {
      const P = path.pts;
      for (let i = 1; i < P.length - 1; i++) {
        const d1 = unit(P[i], P[i - 1]), d2 = unit(P[i], P[i + 1]);
        if (d1.x * d2.x + d1.z * d2.z > -0.55 && rr.bool(0.8)) cutCorner(P[i], d1, d2); // bend sharper than ~55°
      }
      for (const [end, nxt] of [[P[0], P[1]], [P[P.length - 1], P[P.length - 2]]]) {
        const d1 = unit(end, nxt);
        for (const other of p.paths) {
          if (other === path) continue;
          const h = closestOnPolyline(other.pts, end.x, end.z);
          if (h.d > 3) continue;
          // shortcut toward the side of the other path that makes the sharper angle
          const side = d1.x * h.tx + d1.z * h.tz > 0 ? 1 : -1;
          if (rr.bool(0.75)) cutCorner(end, d1, { x: h.tx * side, z: h.tz * side });
          break;
        }
      }
    }
  }

  // --- park footpaths (footbridges where they cross a pond) ---
  const ponds = water.filter((w) => Math.abs(polyArea(w.poly)) < 40000).map((w) => w.poly);
  info.paths = [];
  info.footbridges = [];
  for (const p of parks) {
    if (!p.paths) continue;
    for (const path of p.paths) {
      const pts = densify(path.pts, 3);
      const yAt = (q) => {
        if (ponds.some((w) => pointInPoly(q.x, q.z, w))) return CURB + 0.55;
        return raisedAt(q.x, q.z) ? CURB : 0;
      };
      const ys = pts.map(yAt);
      // smooth footbridge ramps
      for (let it = 0; it < 2; it++) for (let i = 1; i < ys.length - 1; i++) if (ys[i] < ys[i - 1] - 0.2 || ys[i] < ys[i + 1] - 0.2) ys[i] = Math.max(ys[i], (ys[i - 1] + ys[i + 1]) / 2);
      const hw = path.w / 2;
      const others = p.paths.filter((o) => o !== path).map((o) => {
        const b = polyBounds(o.pts), r = o.w / 2 + 0.1;
        return { pts: o.pts, r, x0: b.minX - r, x1: b.maxX + r, z0: b.minZ - r, z1: b.maxZ + r };
      });
      const onOtherWalk = (q) => others.some((o) => q.x > o.x0 && q.x < o.x1 && q.z > o.z0 && q.z < o.z1 && closestOnPolyline(o.pts, q.x, q.z).d < o.r);
      const L = offsetPolylineMiter(pts, -hw, 2), R = offsetPolylineMiter(pts, hw, 2);
      const cum = cumLengths(pts);
      const lift = 0.006;
      // split into ground runs (stone dust + granite edging) and footbridge runs (timber deck)
      const raised = ys.map((y) => y > CURB + 0.05);
      let i0 = 0;
      for (let i = 1; i <= pts.length; i++) {
        if (i < pts.length && raised[i] === raised[i0]) continue;
        const j0 = Math.max(0, i0 - (raised[i0] ? 1 : 0)), j1 = Math.min(pts.length, i + (raised[i0] ? 1 : 0));
        const idx = [];
        for (let k = j0; k < j1; k++) idx.push(k);
        if (idx.length >= 2) {
          const mid = pts[idx[Math.floor(idx.length / 2)]];
          const run = (arr) => idx.map((k) => arr[k]);
          if (raised[i0]) {
            addRows(bat.get('wood', mid.x, mid.z), [
              run(L).map((q, n) => ({ x: q.x, y: ys[idx[n]] + lift, z: q.z, u: cum[idx[n]] / 0.6, v: 0 })),
              run(R).map((q, n) => ({ x: q.x, y: ys[idx[n]] + lift, z: q.z, u: cum[idx[n]] / 0.6, v: path.w / 2.4 })),
            ]);
            info.footbridges.push({ pts: run(pts), ys: idx.map((k) => ys[k] + lift), hw, surface: 'wood' });
          } else {
            addRows(bat.get('path', mid.x, mid.z), [
              // v centred on the axis (4 at the centre line): the path shader lays its wheel tracks from it
              run(L).map((q, n) => ({ x: q.x, y: ys[idx[n]] + lift, z: q.z, u: cum[idx[n]] / TILE.path, v: 4 - hw / TILE.path })),
              run(R).map((q, n) => ({ x: q.x, y: ys[idx[n]] + lift, z: q.z, u: cum[idx[n]] / TILE.path, v: 4 + hw / TILE.path })),
            ]);
            // granite edging, broken where another walk meets or crosses this one: no stones lie
            // across a junction mouth or run on into the other walk
            const eb = bat.get('curb', mid.x, mid.z);
            const fine = resampleRun(run(pts), idx.map((k) => ys[k]), 0.4);
            for (const side of [-1, 1]) {
              const off = offsetPolylineMiter(fine.pts, side * hw, 2);
              let a = 0;
              for (let k = 0; k <= off.length; k++) {
                if (k < off.length && !onOtherWalk(off[k])) continue;
                if (k - a >= 2) edging(eb, off.slice(a, k), fine.ys.slice(a, k), side, 0.18, 0.07, true);
                a = k + 1;
              }
            }
            // trodden, soil-showing turf along the edging: a soft blend from the path into the lawn
            bleedStrip(bat, offsetPolylineMiter(run(L), -0.18, 2), idx.map((k) => ys[k]), -1, 0.85, 0.5);
            bleedStrip(bat, offsetPolylineMiter(run(R), 0.18, 2), idx.map((k) => ys[k]), 1, 0.85, 0.5);
            leafScatter(bat, run(L), idx.map((k) => ys[k]), -1, `pp-l-${p.id}-${i0}`, { every: [4, 11], off: 0.45, w: 0.55, l: 1.0, p: 0.55 });
            leafScatter(bat, run(R), idx.map((k) => ys[k]), 1, `pp-r-${p.id}-${i0}`, { every: [4, 11], off: 0.45, w: 0.55, l: 1.0, p: 0.55 });
          }
        }
        i0 = i;
      }
      // footbridge parapets + fascia where raised over water
      for (let i = 1; i < pts.length; i++) {
        if (ys[i] <= CURB + 0.05 && ys[i - 1] <= CURB + 0.05) continue;
        const wb = bat.get('bridgeConcrete', pts[i].x, pts[i].z);
        for (const [side, P] of [[-1, L], [1, R]]) {
          const seg = [P[i - 1], P[i]];
          addWall(wb, seg, [ys[i - 1] + 0.95, ys[i] + 0.95], [ys[i - 1] - 0.5, ys[i] - 0.5], side, 0.5, 0.5);
          addWall(wb, seg, [ys[i - 1] + 0.95, ys[i] + 0.95], [ys[i - 1], ys[i]], -side, 0.5, 0.5);
        }
      }
      const walk = pts.map((q, i) => ({ x: q.x, y: ys[i], z: q.z }));
      const last = path.pts[path.pts.length - 1];
      if (path.pts.length < 4 || Math.hypot(path.pts[0].x - last.x, path.pts[0].z - last.z) > 0.5) info.paths.push({ park: p.id, w: path.w, pts: walk });
      else {
        // a closed loop has no free ends: record it corner to corner so the walk network gets a
        // node at every corner where the radial paths meet it
        let s = 0;
        for (const v of path.pts.slice(1)) {
          let e = s + 1;
          while (e < walk.length - 1 && Math.hypot(walk[e].x - v.x, walk[e].z - v.z) > 0.01) e++;
          info.paths.push({ park: p.id, w: path.w, pts: walk.slice(s, e + 1) });
          s = e;
        }
      }
    }
  }
  return info;
}

/**
 * Lawn interiors of a paved block: the parts of the block lying deeper than its paved band (ROW_BAND in
 * the rowhouse districts, else the depth of its deepest lot + 3 m), each at least 300 m2. A piece that a
 * landmark site or (outside the rowhouse districts) a lot reaches into stays paved.
 */
function courtyards(blk, sites) {
  const row = ROW_STYLES.has(STYLE_OF.get(blk.district));
  let D = ROW_BAND;
  if (!row) {
    let deep = 0;
    for (const l of blk.lots) for (const p of l.poly) deep = Math.max(deep, distToPolyEdge(p.x, p.z, blk.prop));
    D = Math.max(14, deep + 3);
  }
  return insetLoops(blk.prop, D, 1.5, 300).filter((q) => {
    const bb = polyBounds(q);
    const hits = (poly) => {
      const pb = polyBounds(poly);
      if (pb.maxX < bb.minX || pb.minX > bb.maxX || pb.maxZ < bb.minZ || pb.minZ > bb.maxZ) return false;
      if (poly.some((p) => pointInPoly(p.x, p.z, q)) || q.some((p) => pointInPoly(p.x, p.z, poly))) return true;
      for (let i = 0; i < poly.length; i++) for (let j = 0; j < q.length; j++) if (segIntersect(poly[i], poly[(i + 1) % poly.length], q[j], q[(j + 1) % q.length])) return true;
      return false;
    };
    return !sites.some(hits) && (row || !blk.lots.some((l) => hits(l.poly)));
  });
}

/** Keep the part of `poly` where nx * x + nz * z >= c (Sutherland-Hodgman against one half-plane). */
function clipHalf(poly, nx, nz, c) {
  const out = [];
  for (let i = 0; i < poly.length; i++) {
    const a = poly[i], b = poly[(i + 1) % poly.length];
    const da = a.x * nx + a.z * nz - c, db = b.x * nx + b.z * nz - c;
    if (da >= 0) out.push(a);
    if (da >= 0 !== db >= 0) {
      const t = da / (da - db);
      out.push({ x: a.x + (b.x - a.x) * t, z: a.z + (b.z - a.z) * t });
    }
  }
  return out;
}

/**
 * Rear alley down the middle of a row-house block's interior, with paved parking pads and yards
 * backing onto it on both sides, so the court reads as the backs of houses and not as one big lawn.
 * Drawn like the court lawn under it (APRON_KEY: neither collided nor raised).
 */
function rearAlley(bat, blk, court, seed) {
  let best = -1, tx = 1, tz = 0;
  for (let i = 0; i < blk.prop.length; i++) {
    const p = blk.prop[i], q = blk.prop[(i + 1) % blk.prop.length];
    const L = Math.hypot(q.x - p.x, q.z - p.z);
    if (L > best) [best, tx, tz] = [L, (q.x - p.x) / L, (q.z - p.z) / L];
  }
  const nx = -tz, nz = tx;
  let n0 = Infinity, n1 = -Infinity, s0 = Infinity, s1 = -Infinity;
  for (const p of court) {
    const n = p.x * nx + p.z * nz, s = p.x * tx + p.z * tz;
    n0 = Math.min(n0, n); n1 = Math.max(n1, n);
    s0 = Math.min(s0, s); s1 = Math.max(s1, s);
  }
  if (n1 - n0 < 12 || s1 - s0 < 30) return;
  const tile = TILE.concrete || 4, uv = edgeAlignedUv(blk.prop, tile);
  const mid = (n0 + n1) / 2, AW = 2.6;
  const draw = (poly) => {
    if (poly.length < 3 || Math.abs(polyArea(poly)) < 2) return;
    const q = polyArea(poly) < 0 ? [...poly].reverse() : poly;
    addPoly(bat.get(APRON_KEY, q[0].x, q[0].z), q, null, CURB + 0.01, uv);
  };
  // the alley runs through to the cross streets at both ends of the block
  draw(clipHalf(clipHalf(blk.prop, nx, nz, mid - AW), -nx, -nz, -(mid + AW)));
  // parking pads and paved yards backing onto the alley, a house lot wide, with lawn left between some
  const rng = new RNG(seed);
  for (const side of [-1, 1]) {
    const room = side < 0 ? mid - AW - n0 : n1 - mid - AW;
    if (room < 4) continue;
    for (let s = s0 + rng.float(0, 6); s < s1 - 4; ) {
      const w = rng.float(5, 13);
      if (rng.bool(0.75)) {
        const d = Math.min(room, rng.float(6, 12));
        const [a, b] = side < 0 ? [mid - AW - d, mid - AW] : [mid + AW, mid + AW + d];
        let q = clipHalf(court, nx, nz, a);
        q = clipHalf(q, -nx, -nz, -b);
        q = clipHalf(q, tx, tz, s);
        draw(clipHalf(q, -tx, -tz, -(s + w)));
      }
      s += w + rng.float(0.6, 4);
    }
  }
}

/**
 * Door aprons in a lawn block: sidewalk slabs across each house front, from the property line in to
 * DOOR_APRON_D, so the stoops and entrance steps come down onto paving and not onto the turf
 * (DOOR_APRON_KEY: drawn as the walk, but like the lawn under it neither collided nor raised).
 */
function doorAprons(bat, blk) {
  const tile = TILE.concrete || 4;
  for (const lot of blk.lots) {
    if (!DOOR_APRON_STYLES.has(lot.styleId)) continue;
    const { a, b } = lot.front, n = lot.normal;
    const L = Math.hypot(b.x - a.x, b.z - a.z);
    if (L < 3) continue;
    const tx = (b.x - a.x) / L, tz = (b.z - a.z) / L;
    // trimmed 0.4 m at each end: the lawn shows in the side gaps between houses
    const p0 = { x: a.x + tx * 0.4, z: a.z + tz * 0.4 }, p1 = { x: b.x - tx * 0.4, z: b.z - tz * 0.4 };
    const q = [p0, p1, { x: p1.x - n.x * DOOR_APRON_D, z: p1.z - n.z * DOOR_APRON_D }, { x: p0.x - n.x * DOOR_APRON_D, z: p0.z - n.z * DOOR_APRON_D }];
    // the front corners lie on the block edge itself: test them a few centimeters inside it
    if (!q.every((p, k) => pointInPoly(p.x - (k < 2 ? n.x * 0.05 : 0), p.z - (k < 2 ? n.z * 0.05 : 0), blk.prop))) continue;
    const poly = polyArea(q) < 0 ? q.reverse() : q;
    addPoly(bat.get(DOOR_APRON_KEY, lot.center.x, lot.center.z), poly, null, CURB + 0.012, (x, z) => [((x - a.x) * tx + (z - a.z) * tz) / tile, ((x - a.x) * n.x + (z - a.z) * n.z) / tile]);
  }
}

/** Average the horizontal normals of coincident vertices (from vertex v0 on) that differ by < ~50 deg. */
function smoothSeams(b, v0) {
  const n = b.pos.length / 3;
  if (n <= v0) return;
  const P = b.pos, N = b.nor;
  const groups = new Map(), T = [];
  for (let v = v0; v < n; v++) {
    if (Math.abs(N[v * 3 + 1]) > 0.2) continue;
    const k = `${Math.round(P[v * 3] * 8)},${Math.round(P[v * 3 + 1] * 50)},${Math.round(P[v * 3 + 2] * 8)}`;
    let gq = groups.get(k);
    if (!gq) groups.set(k, (gq = []));
    gq.push(v);
  }
  for (const gq of groups.values()) {
    if (gq.length < 2) continue;
    for (const v of gq) {
      let sx = 0, sz = 0;
      for (const u of gq) {
        const d = N[v * 3] * N[u * 3] + N[v * 3 + 2] * N[u * 3 + 2];
        if (d > 0.64) {
          sx += N[u * 3];
          sz += N[u * 3 + 2];
        }
      }
      const l = Math.hypot(sx, sz);
      if (l > 1e-6) T.push(v, sx / l, sz / l);
    }
  }
  for (let i = 0; i < T.length; i += 3) {
    N[T[i] * 3] = T[i + 1];
    N[T[i] * 3 + 2] = T[i + 2];
  }
}

/** Drop the 1 m wall samples that lie on a straight stretch (keeps bends > ~1.5 deg and every 24 m). */
function straightRun(pts) {
  if (pts.length < 3) return pts.slice();
  const out = [pts[0]];
  let acc = 0;
  for (let i = 1; i < pts.length - 1; i++) {
    const a = out[out.length - 1], b = pts[i], c = pts[i + 1];
    const ux = b.x - a.x, uz = b.z - a.z, vx = c.x - b.x, vz = c.z - b.z;
    const lu = Math.hypot(ux, uz) || 1, lv = Math.hypot(vx, vz) || 1;
    acc += Math.hypot(b.x - pts[i - 1].x, b.z - pts[i - 1].z);
    const cos = (ux * vx + uz * vz) / (lu * lv);
    if (cos < 0.99966 || acc > 24) {
      out.push(b);
      acc = 0;
    }
  }
  out.push(pts[pts.length - 1]);
  return out;
}

/** Insert points so no segment is longer than `step`. */
/** UVs (1 unit = tile m) aligned to the polygon's longest edge, joints starting on that edge, so a
 * slab or brick fill runs parallel to the street it fronts instead of the world axes. */
function edgeAlignedUv(poly, tile) {
  let best = -1, o = poly[0], cx = 1, sz = 0;
  for (let i = 0; i < poly.length; i++) {
    const p = poly[i], q = poly[(i + 1) % poly.length];
    const L = Math.hypot(q.x - p.x, q.z - p.z);
    if (L > best) {
      best = L;
      o = p;
      cx = (q.x - p.x) / (L || 1);
      sz = (q.z - p.z) / (L || 1);
    }
  }
  return (x, z) => {
    const dx = x - o.x, dz = z - o.z;
    return [(dx * cx + dz * sz) / tile, (dz * cx - dx * sz) / tile];
  };
}

/** densify() that keeps every input vertex and carries a height per point (linear between inputs). */
function resampleRun(pts, ys, step) {
  const out = [pts[0]], oy = [ys[0]];
  for (let i = 1; i < pts.length; i++) {
    const a = pts[i - 1], b = pts[i];
    const n = Math.max(1, Math.ceil(Math.hypot(b.x - a.x, b.z - a.z) / step));
    for (let k = 1; k <= n; k++) {
      out.push({ x: a.x + ((b.x - a.x) * k) / n, z: a.z + ((b.z - a.z) * k) / n });
      oy.push(ys[i - 1] + ((ys[i] - ys[i - 1]) * k) / n);
    }
  }
  return { pts: out, ys: oy };
}

export function densify(pts, step) {
  const out = [pts[0]];
  for (let i = 1; i < pts.length; i++) {
    const a = pts[i - 1], b = pts[i];
    const L = Math.hypot(b.x - a.x, b.z - a.z);
    const n = Math.max(1, Math.ceil(L / step));
    for (let k = 1; k <= n; k++) out.push({ x: a.x + ((b.x - a.x) * k) / n, z: a.z + ((b.z - a.z) * k) / n });
  }
  return out;
}

// ---------------------------------------------------------------------------------------------
// small solid helpers for shoreline details (flat-shaded, written straight into a batch bucket)

function vt(b, x, y, z, n, u, v, c) {
  b.pos.push(x, y, z);
  b.nor.push(n[0], n[1], n[2]);
  b.uv.push(u, v);
  if (b.col) b.col.push(c[0], c[1], c[2], c[3]);
  if (b.lane) b.lane.push(0, 0, 0);
  if (b.mark) b.mark.push(0, 0, 0, 0);
  return b.pos.length / 3 - 1;
}

/** Planar polygon face (convex, ordered either way); winding is fixed so the normal points along `out`. */
function face(b, P, out, c) {
  const e1 = [P[1].x - P[0].x, P[1].y - P[0].y, P[1].z - P[0].z], e2 = [P[2].x - P[0].x, P[2].y - P[0].y, P[2].z - P[0].z];
  let n = [e1[1] * e2[2] - e1[2] * e2[1], e1[2] * e2[0] - e1[0] * e2[2], e1[0] * e2[1] - e1[1] * e2[0]];
  const flip = n[0] * out[0] + n[1] * out[1] + n[2] * out[2] < 0;
  const l = Math.hypot(n[0], n[1], n[2]) || 1;
  n = n.map((v) => (v / l) * (flip ? -1 : 1));
  const ids = P.map((p) => vt(b, p.x, p.y, p.z, n, (p.x + p.z) * 0.5, p.y * 0.5, c));
  for (let i = 1; i + 1 < ids.length; i++) {
    if (flip) b.idx.push(ids[0], ids[i + 1], ids[i]);
    else b.idx.push(ids[0], ids[i], ids[i + 1]);
  }
}

/**
 * Brick piers (cast-stone caps) every ~7 m along a fenced campus run and an iron picket railing
 * between them, from the base coping (yb) up to yt. The railing is collided as one flat panel per
 * bay (pushed to col), not bar by bar.
 */
function campusFence(bat, P, cc, inw, yb, yt, y0, closed, col) {
  const L = cc[cc.length - 1];
  const nb = Math.max(1, Math.round(L / 7));
  const at = (s) => {
    let i = 1;
    while (i < P.length - 1 && cc[i] < s) i++;
    const a = P[i - 1], b = P[i], l = cc[i] - cc[i - 1] || 1, f = Math.min(1, Math.max(0, (s - cc[i - 1]) / l));
    const tx = (b.x - a.x) / l, tz = (b.z - a.z) / l;
    // centerline of the base (offset 0.32 m inward from the property line)
    return { x: a.x + (b.x - a.x) * f - tz * inw * 0.32, z: a.z + (b.z - a.z) * f + tx * inw * 0.32, tx, tz };
  };
  const c0 = at(L / 2);
  const wb = bat.get('campusWall', c0.x, c0.z), cb = bat.get('bridgeConcrete', c0.x, c0.z), sb = bat.get('steel', c0.x, c0.z);
  const W = [1, 1, 1, 1];
  const ps = [];
  for (let k = 0; k <= nb; k++) if (!(closed && k === nb)) ps.push((L * k) / nb);
  for (const s of ps) {
    // end piers sit just inside the run so they cap the base instead of overhanging the gate
    const q = at(Math.min(L - 0.3, Math.max(0.3, s)));
    prism(wb, q.x, q.z, q.tx, q.tz, 0.3, 0.3, y0, yt + 0.3, W);
    prism(cb, q.x, q.z, q.tx, q.tz, 0.37, 0.37, yt + 0.3, yt + 0.42, W);
    prism(cb, q.x, q.z, q.tx, q.tz, 0.16, 0.16, yt + 0.42, yt + 0.58, W);
  }
  const bays = ps.map((s, k) => [s, k + 1 < ps.length ? ps[k + 1] : closed ? L : null]).filter((b) => b[1] !== null);
  for (const [sa, sb2] of bays) {
    const a0 = Math.max(0.6, sa + 0.3), a1 = Math.min(L - 0.6, sb2 - 0.3);
    if (a1 - a0 < 0.4) continue;
    // pickets with spear points a hand above the top rail, and two rails
    const n = Math.max(2, Math.round((a1 - a0) / 0.13));
    for (let j = 0; j <= n; j++) {
      const q = at(a0 + ((a1 - a0) * j) / n);
      prism(sb, q.x, q.z, q.tx, q.tz, 0.012, 0.012, yb, yt + 0.12, W);
    }
    const steps = [];
    for (let s = a0; s < a1; s += 2) steps.push(s);
    steps.push(a1);
    for (let j = 1; j < steps.length; j++) {
      const qa = at(steps[j - 1]), qb = at(steps[j]);
      const mx = (qa.x + qb.x) / 2, mz = (qa.z + qb.z) / 2, hl = Math.hypot(qb.x - qa.x, qb.z - qa.z) / 2;
      for (const y of [yb + 0.14, yt - 0.1]) prism(sb, mx, mz, qa.tx, qa.tz, hl + 0.01, 0.022, y, y + 0.05, W);
      // collider panel for the bay
      const v = col.pos.length / 3;
      col.pos.push(qa.x, yb, qa.z, qb.x, yb, qb.z, qb.x, yt + 0.12, qb.z, qa.x, yt + 0.12, qa.z);
      col.idx.push(v, v + 1, v + 2, v, v + 2, v + 3);
    }
  }
}

/** Box with half-extents hu (along t) and hn (across), from y0 to y1; no bottom face. */
function prism(b, cx, cz, tx, tz, hu, hn, y0, y1, c) {
  const nx = -tz, nz = tx;
  const P = (su, sn, y) => ({ x: cx + tx * hu * su + nx * hn * sn, y, z: cz + tz * hu * su + nz * hn * sn });
  face(b, [P(-1, -1, y1), P(1, -1, y1), P(1, 1, y1), P(-1, 1, y1)], [0, 1, 0], c);
  for (const [su, sn, ox, oz] of [[1, 0, tx, tz], [-1, 0, -tx, -tz], [0, 1, nx, nz], [0, -1, -nx, -nz]]) {
    const q = su !== 0 ? [P(su, -1, y0), P(su, 1, y0), P(su, 1, y1), P(su, -1, y1)] : [P(-1, sn, y0), P(1, sn, y0), P(1, sn, y1), P(-1, sn, y1)];
    face(b, q, [ox, 0, oz], c);
  }
}

/** Faceted riprap stone: a jittered, squashed octahedron. */
function rock(b, cx, cy, cz, rx, ry, rz, rot, c) {
  const cr = Math.cos(rot), sr = Math.sin(rot);
  const j = (k) => 0.8 + 0.4 * (((Math.sin((cx * 12.9 + cz * 78.2 + k * 37.7) * 1.7) * 43758.5) % 1 + 1) % 1);
  const L = (x, y, z) => ({ x: cx + x * cr - z * sr, y: cy + y, z: cz + x * sr + z * cr });
  const V = [L(rx * j(1), 0, 0), L(-rx * j(2), 0.1 * ry, 0), L(0, ry * j(3), 0), L(0, -ry, 0), L(0, 0.15 * ry, rz * j(4)), L(0.1 * rx, 0, -rz * j(5))];
  const F = [[0, 2, 4], [4, 2, 1], [1, 2, 5], [5, 2, 0], [0, 4, 3], [4, 1, 3], [1, 5, 3], [5, 0, 3]];
  for (const [i, k, m] of F) {
    const g = { x: (V[i].x + V[k].x + V[m].x) / 3 - cx, y: (V[i].y + V[k].y + V[m].y) / 3 - cy, z: (V[i].z + V[k].z + V[m].z) / 3 - cz };
    face(b, [V[i], V[k], V[m]], [g.x, g.y, g.z], c);
  }
}

/** Cast-iron mooring bollard: octagonal post with a flared cap. */
function bollard(b, cx, y0, cz) {
  const c = [0.12, 0.12, 0.13, 1];
  const ring = (r, y) => Array.from({ length: 8 }, (_, k) => ({ x: cx + Math.cos((k * Math.PI) / 4) * r, y, z: cz + Math.sin((k * Math.PI) / 4) * r }));
  const levels = [[0.15, y0], [0.12, y0 + 0.42], [0.17, y0 + 0.5], [0.17, y0 + 0.56]];
  const R = levels.map(([r, y]) => ring(r, y));
  for (let l = 0; l + 1 < R.length; l++) {
    for (let k = 0; k < 8; k++) {
      const k2 = (k + 1) % 8;
      const mid = (Math.PI / 4) * (k + 0.5);
      face(b, [R[l][k], R[l][k2], R[l + 1][k2], R[l + 1][k]], [Math.cos(mid), 0.1, Math.sin(mid)], c);
    }
  }
  face(b, R[R.length - 1], [0, 1, 0], c);
}

/** Overwrite the colors of the last `n` vertices of a wall quad (bottom pair, then top pair). */
function shadeLast(b, n, bottom, topC) {
  if (!b.col) return;
  const base = b.col.length - n * 4;
  for (let k = 0; k < n; k++) {
    const c = k < n / 2 ? bottom : topC;
    for (let q = 0; q < 4; q++) b.col[base + k * 4 + q] = c[q];
  }
}
