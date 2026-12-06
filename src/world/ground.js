import { offsetPolylineMiter, cumLengths, pointInPoly, polyArea, polyBounds, closestOnPolyline } from './geom.js';
import { addPoly, addWall, addRows, edging, bleedStrip, wornLine, CURB } from './roadsMesh.js';
import { TILE } from './roadsConst.js';
import { fbm2, RNG } from '../core/rng.js';

// Ground below and around the street network: base terrain with the water cut out, rolling
// skirt hills beyond the city, riverbed, granite embankments, block fills, parks and paths.

export const WATER_Y = -1.2;
export const BED_Y = -3.6;
// Flat terrain extent (contains every water polygon); hills ring it out to the horizon.
export const INNER = { minX: -2700, maxX: 2400, minZ: -2100, maxZ: 1500 };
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
export function buildGround({ bat, blocks, parks, water, raisedAt, quality, ramps = [] }) {
  const loops = waterLoops(water);
  const info = { loops, colliders: { base: null }, walls: [] };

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
    const ramp = Math.min(1, d / 1400);
    return -0.02 + ramp * ramp * (18 + 70 * fbm2(x / 900, z / 900, 4, 31)) + ramp * 10 * fbm2(x / 260, z / 260, 2, 37);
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
  for (const loop of loops) {
    const bb = polyBounds(loop);
    const q = [
      { x: Math.max(INNER.minX, bb.minX - 20), z: Math.max(INNER.minZ, bb.minZ - 20) },
      { x: Math.min(INNER.maxX, bb.maxX + 20), z: Math.max(INNER.minZ, bb.minZ - 20) },
      { x: Math.min(INNER.maxX, bb.maxX + 20), z: Math.min(INNER.maxZ, bb.maxZ + 20) },
      { x: Math.max(INNER.minX, bb.minX - 20), z: Math.min(INNER.maxZ, bb.maxZ + 20) },
    ];
    const deep = (bb.maxX - bb.minX) * (bb.maxZ - bb.minZ) > 20000;
    addPoly(rb, q, null, deep ? BED_Y : -2.2, (x, z) => [x / 8, z / 8]);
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
  for (const loop of loops) {
    const small = Math.abs(polyArea(loop)) < 20000;
    const bed = small ? -2.2 : BED_Y;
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
      for (const [t0, t1] of outsideRamps(a, c)) {
        if (t1 - t0 < 1e-3) continue;
        const A = { x: a.x + dx * t0, z: a.z + dz * t0 }, C = { x: a.x + dx * t1, z: a.z + dz * t1 };
        embank(A, C, rx, rz, f, top, bed, mx, mz);
      }
      info.walls.push({ a, c, top, bed, f });
    }
  }
  function embank(a, c, rx, rz, f, top, bed, mx, mz) {
    const L = Math.hypot(c.x - a.x, c.z - a.z);
    {
      const wb = bat.get('wall', mx, mz);
      addWall(wb, [a, c], top, bed, f, 1 / 2.4, 1 / 2.4);
      // coping: top strip 0.55 m onto the land side + small inner face
      const ins = 0.55;
      const a2 = { x: a.x - rx * f * ins, z: a.z - rz * f * ins }, c2 = { x: c.x - rx * f * ins, z: c.z - rz * f * ins };
      const cb = bat.get('curb', mx, mz);
      addRows(cb, [
        [{ x: a.x, y: top, z: a.z, u: 0, v: 0 }, { x: c.x, y: top, z: c.z, u: L / TILE.granite, v: 0 }],
        [{ x: a2.x, y: top, z: a2.z, u: 0, v: ins / TILE.granite }, { x: c2.x, y: top, z: c2.z, u: L / TILE.granite, v: ins / TILE.granite }],
      ]);
      addWall(cb, [a2, c2], top, top - 0.14, -f, 1 / TILE.granite, 1 / TILE.granite);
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
    if (blk.park) parkBlock.add(blk.park);
    const c = blk.center || blk.prop[0];
    const tile = TILE[mat === 'yard' ? 'concrete' : mat] || 4;
    addPoly(bat.get(mat, c.x, c.z), blk.prop, blk.holes, CURB, (x, z) => [x / tile, z / tile]);
    if (blk.kind === 'park' || blk.kind === 'garden') {
      // granite border where the walk meets the lawn, with worn soil just inside it
      const ring = [...blk.prop, blk.prop[0]];
      const inw = polyArea(blk.prop) < 0 ? 1 : -1;
      edging(bat.get('curb', c.x, c.z), ring, ring.map(() => CURB), inw);
      bleedStrip(bat, offsetPolylineMiter(ring, inw * 0.18, 2), ring.map(() => CURB), inw, 0.45, 0.5);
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
    }
  }

  // --- worn desire lines: shortcuts from the paths across the lawn to the park edge ---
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
      wornLine(bat, pts, pts.map((pt) => (raisedAt(pt.x, pt.z) ? CURB : 0)), rr.float(0.7, 1.1), rr.float(0.4, 0.6));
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
              run(L).map((q, n) => ({ x: q.x, y: ys[idx[n]] + lift, z: q.z, u: cum[idx[n]] / TILE.path, v: 0 })),
              run(R).map((q, n) => ({ x: q.x, y: ys[idx[n]] + lift, z: q.z, u: cum[idx[n]] / TILE.path, v: path.w / TILE.path })),
            ]);
            const eb = bat.get('curb', mid.x, mid.z);
            edging(eb, run(L), idx.map((k) => ys[k]), -1);
            edging(eb, run(R), idx.map((k) => ys[k]), 1);
            bleedStrip(bat, offsetPolylineMiter(run(L), -0.18, 2), idx.map((k) => ys[k]), -1);
            bleedStrip(bat, offsetPolylineMiter(run(R), 0.18, 2), idx.map((k) => ys[k]), 1);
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
      info.paths.push({ park: p.id, w: path.w, pts: pts.map((q, i) => ({ x: q.x, y: ys[i], z: q.z })) });
    }
  }
  return info;
}

/** Insert points so no segment is longer than `step`. */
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
