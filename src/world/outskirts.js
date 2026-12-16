// Outskirts: the world-edge band. Low-detail city fabric on all the land round the built map, out to the
// edge of the flat ground (ground.js INNER, where the skirt hills start), so no view shows the city simply
// stopping: patches of street grid at varying angles (flat asphalt ribbons, not part of the road graph: no
// traffic, no colliders), building footprints with placeholder masses, and tree masses. The band is laid
// only on land clear of the built city (MARGIN m from every road corridor, block, park and landmark) and
// of the water; dead-end streets at the city's edge run on into it.
//
//   planOutskirts({ g, blocks, parks, water, landmarks, districts }) ->
//     { lots, trees, streets, stats }
//       lots:    [{ id, poly: [4 {x, z}], center: {x, z}, width, depth, yaw, front: {x, z}, floors, style, district }]
//                building footprints, yaw as the world's lots (local x = width, along the street; front = unit
//                normal toward the street). Published for the buildings module (cheap impostor masses).
//       trees:   [{ x, z, r, h }] canopy masses (radius, height)
//       streets: [{ a: {x, z}, b: {x, z}, w }] ribbons
//   addOutskirtGeometry(bat, plan, tbat)  streets ('outskirtRoad') into bat, tree masses ('treeMass', vertex colours) into tbat
//   buildOutskirtMasses(plan, material, chunk) -> [THREE.Mesh] placeholder masses for the lots, one per chunk
//                                         (userData.chunk = { cx, cz }; removable)
// Deterministic: all randomness from core/rng.js.
import * as THREE from 'three';
import { RNG } from '../core/rng.js';
import { districtOf } from './blocks.js';
import { INNER } from './ground.js';
import { WORLD_BOUNDS } from './mapdata.js';

const CELL = 10; // m, occupancy raster
const MARGIN = 30; // m of open ground between the built city and the band
const WATER_GAP = 14; // m from the water
const STREET_W = 9;
const EDGE = 60; // m kept clear inside the flat ground's edge
const PATCH = 700; // m, patch lattice (each patch its own grid angle)

export function planOutskirts({ g, blocks, parks, water, landmarks, districts }) {
  const t0 = performance.now();
  const R = { minX: INNER.minX + EDGE, maxX: INNER.maxX - EDGE, minZ: INNER.minZ + EDGE, maxZ: INNER.maxZ - EDGE };
  const NX = Math.ceil((R.maxX - R.minX) / CELL), NZ = Math.ceil((R.maxZ - R.minZ) / CELL), N = NX * NZ;
  const built = new Uint8Array(N), wet = new Uint8Array(N);
  const fillPoly = (buf, poly) => {
    if (!poly || poly.length < 3) return;
    let z0 = Infinity, z1 = -Infinity;
    for (const p of poly) {
      z0 = Math.min(z0, p.z);
      z1 = Math.max(z1, p.z);
    }
    const j0 = Math.max(0, Math.floor((z0 - R.minZ) / CELL)), j1 = Math.min(NZ - 1, Math.ceil((z1 - R.minZ) / CELL));
    const xs = [];
    for (let j = j0; j <= j1; j++) {
      const z = R.minZ + (j + 0.5) * CELL;
      xs.length = 0;
      for (let k = 0, m = poly.length - 1; k < poly.length; m = k++) {
        const a = poly[m], b = poly[k];
        if (a.z > z !== b.z > z) xs.push(a.x + ((z - a.z) / (b.z - a.z)) * (b.x - a.x));
      }
      xs.sort((p, q) => p - q);
      for (let s = 0; s + 1 < xs.length; s += 2) {
        const i0 = Math.max(0, Math.ceil((xs[s] - R.minX) / CELL - 0.5)), i1 = Math.min(NX - 1, Math.floor((xs[s + 1] - R.minX) / CELL - 0.5));
        for (let i = i0; i <= i1; i++) buf[j * NX + i] = 1;
      }
    }
  };
  const fillCapsule = (buf, a, b, r) => {
    const i0 = Math.max(0, Math.floor((Math.min(a.x, b.x) - r - R.minX) / CELL)), i1 = Math.min(NX - 1, Math.ceil((Math.max(a.x, b.x) + r - R.minX) / CELL));
    const j0 = Math.max(0, Math.floor((Math.min(a.z, b.z) - r - R.minZ) / CELL)), j1 = Math.min(NZ - 1, Math.ceil((Math.max(a.z, b.z) + r - R.minZ) / CELL));
    const dx = b.x - a.x, dz = b.z - a.z, L2 = dx * dx + dz * dz || 1;
    for (let j = j0; j <= j1; j++) {
      const z = R.minZ + (j + 0.5) * CELL;
      for (let i = i0; i <= i1; i++) {
        const x = R.minX + (i + 0.5) * CELL;
        const t = Math.max(0, Math.min(1, ((x - a.x) * dx + (z - a.z) * dz) / L2));
        if (Math.hypot(x - a.x - dx * t, z - a.z - dz * t) < r) buf[j * NX + i] = 1;
      }
    }
  };
  for (const e of g.edges) {
    const r = e.width / 2 + Math.max(e.swL || 0, e.swR || 0, e.verge || 0) + 2;
    for (let k = 1; k < e.pts.length; k++) fillCapsule(built, e.pts[k - 1], e.pts[k], r);
  }
  for (const b of blocks) if (b.kind !== 'outer') fillPoly(built, b.prop);
  for (const p of parks) fillPoly(built, p.poly);
  for (const l of landmarks) if (l.footprintPoly) fillPoly(built, l.footprintPoly);
  for (const w of water) fillPoly(wet, w.poly);
  const dist = (src) => {
    const D = new Float32Array(N);
    for (let k = 0; k < N; k++) D[k] = src[k] ? 0 : 1e9;
    const c = CELL, d = CELL * Math.SQRT2;
    for (let j = 0; j < NZ; j++) for (let i = 0; i < NX; i++) {
      const k = j * NX + i;
      let v = D[k];
      if (i > 0) v = Math.min(v, D[k - 1] + c);
      if (j > 0) {
        v = Math.min(v, D[k - NX] + c);
        if (i > 0) v = Math.min(v, D[k - NX - 1] + d);
        if (i < NX - 1) v = Math.min(v, D[k - NX + 1] + d);
      }
      D[k] = v;
    }
    for (let j = NZ - 1; j >= 0; j--) for (let i = NX - 1; i >= 0; i--) {
      const k = j * NX + i;
      let v = D[k];
      if (i < NX - 1) v = Math.min(v, D[k + 1] + c);
      if (j < NZ - 1) {
        v = Math.min(v, D[k + NX] + c);
        if (i < NX - 1) v = Math.min(v, D[k + NX + 1] + d);
        if (i > 0) v = Math.min(v, D[k + NX - 1] + d);
      }
      D[k] = v;
    }
    return D;
  };
  const Db = dist(built), Dw = dist(wet);
  const at = (D, x, z) => {
    const i = Math.floor((x - R.minX) / CELL), j = Math.floor((z - R.minZ) / CELL);
    if (i < 0 || j < 0 || i >= NX || j >= NZ) return -1;
    return D[j * NX + i];
  };
  const inBand = (x, z) => {
    const i = Math.floor((x - R.minX) / CELL), j = Math.floor((z - R.minZ) / CELL);
    if (i < 0 || j < 0 || i >= NX || j >= NZ) return false;
    const k = j * NX + i;
    return Db[k] > MARGIN && Dw[k] > WATER_GAP;
  };

  // --- patches: a jittered lattice of seeds, each with its own grid (angle, spacing, phase)
  const rng = new RNG('outskirts');
  const PX = Math.ceil((R.maxX - R.minX) / PATCH) + 1, PZ = Math.ceil((R.maxZ - R.minZ) / PATCH) + 1;
  const seeds = [];
  for (let j = 0; j < PZ; j++) for (let i = 0; i < PX; i++) {
    const th = rng.float(-Math.PI / 4, Math.PI / 4);
    const A = rng.float(96, 128), B = rng.float(62, 80);
    seeds.push({ x: R.minX + (i + rng.float(0.2, 0.8)) * PATCH, z: R.minZ + (j + rng.float(0.2, 0.8)) * PATCH, th, c: Math.cos(th), s: Math.sin(th), A, B, ou: rng.float(0, A), ov: rng.float(0, B), u0: Infinity, u1: -Infinity, v0: Infinity, v1: -Infinity });
  }
  const patchAt = (x, z) => {
    const pi = Math.floor((x - R.minX) / PATCH), pj = Math.floor((z - R.minZ) / PATCH);
    let best = -1, bd = Infinity;
    for (let dj = -1; dj <= 1; dj++) for (let di = -1; di <= 1; di++) {
      const i = pi + di, j = pj + dj;
      if (i < 0 || j < 0 || i >= PX || j >= PZ) continue;
      const s = seeds[j * PX + i], d = (s.x - x) ** 2 + (s.z - z) ** 2;
      if (d < bd) [bd, best] = [d, j * PX + i];
    }
    return best;
  };
  // local frame of a patch: u along (c, s), v along (-s, c)
  const toL = (p, x, z) => [x * p.c + z * p.s, -x * p.s + z * p.c];
  const toW = (p, u, v) => ({ x: u * p.c - v * p.s, z: u * p.s + v * p.c });
  for (let j = 0; j < NZ; j += 2) for (let i = 0; i < NX; i += 2) {
    const k = j * NX + i;
    if (!(Db[k] > MARGIN && Dw[k] > WATER_GAP)) continue;
    const x = R.minX + (i + 0.5) * CELL, z = R.minZ + (j + 0.5) * CELL;
    const p = seeds[patchAt(x, z)];
    const [u, v] = toL(p, x, z);
    p.u0 = Math.min(p.u0, u - 30);
    p.u1 = Math.max(p.u1, u + 30);
    p.v0 = Math.min(p.v0, v - 30);
    p.v1 = Math.max(p.v1, v + 30);
  }
  const ok = (pid, x, z) => inBand(x, z) && patchAt(x, z) === pid;

  const streets = [], lots = [], trees = [];
  // far out (600 m+ past the bounds, deep in the haze) half the trees, a little larger
  const WB = WORLD_BOUNDS, trng = new RNG('outskirt-thin');
  const addTree = (x, z, r, h) => {
    const ox = Math.max(WB.minX - x, 0, x - WB.maxX), oz = Math.max(WB.minZ - z, 0, z - WB.maxZ);
    if (ox * ox + oz * oz > 600 * 600) {
      if (trng.bool(0.5)) return;
      r *= 1.2;
    }
    trees.push({ x, z, r, h });
  };
  // --- street grid: runs of each grid line that stay in the band and in the patch
  const STEP = 6;
  seeds.forEach((p, pid) => {
    if (p.u0 > p.u1) return;
    const lines = (along) => {
      const [a0, a1, b0, b1, sp, off] = along === 'v' ? [p.u0, p.u1, p.v0, p.v1, p.A, p.ou] : [p.v0, p.v1, p.u0, p.u1, p.B, p.ov];
      for (let q = Math.ceil((a0 - off) / sp) * sp + off; q <= a1; q += sp) {
        let s0 = null, last = null;
        for (let t = b0; t <= b1 + STEP; t += STEP) {
          const w = along === 'v' ? toW(p, q, t) : toW(p, t, q);
          if (t <= b1 && ok(pid, w.x, w.z)) {
            if (s0 == null) s0 = t;
            last = t;
          } else if (s0 != null) {
            if (last - s0 >= 30) streets.push(along === 'v' ? { a: toW(p, q, s0), b: toW(p, q, last), w: STREET_W } : { a: toW(p, s0, q), b: toW(p, last, q), w: STREET_W });
            s0 = null;
          }
        }
      }
    };
    lines('v');
    lines('u');
  });

  // --- blocks of the grid: lots (two rows of houses), a few big footprints, some woods
  const hw = STREET_W / 2 + 2.5;
  const styleAt = (x, z) => districtOf(districts, x, z);
  let lid = 0;
  const pushLot = (p, u0, u1, v0, v1, front, floors, d) => {
    const poly = [toW(p, u0, v0), toW(p, u1, v0), toW(p, u1, v1), toW(p, u0, v1)];
    const c = toW(p, (u0 + u1) / 2, (v0 + v1) / 2);
    const f = front > 0 ? toW(p, 0, 1) : toW(p, 0, -1);
    lots.push({ id: `ox${lid++}`, poly, center: c, width: u1 - u0, depth: v1 - v0, yaw: -p.th, front: f, floors, style: d ? d.style : 'triple_decker', district: d ? d.id : null, band: true });
  };
  seeds.forEach((p, pid) => {
    if (p.u0 > p.u1) return;
    for (let cu = Math.floor((p.u0 - p.ou) / p.A); cu * p.A + p.ou < p.u1; cu++) {
      for (let cv = Math.floor((p.v0 - p.ov) / p.B); cv * p.B + p.ov < p.v1; cv++) {
        const ulo = cu * p.A + p.ou + hw, uhi = (cu + 1) * p.A + p.ou - hw, vlo = cv * p.B + p.ov + hw, vhi = (cv + 1) * p.B + p.ov - hw;
        const probe = [[ulo, vlo], [uhi, vlo], [ulo, vhi], [uhi, vhi], [(ulo + uhi) / 2, (vlo + vhi) / 2], [(ulo + uhi) / 2, vlo], [(ulo + uhi) / 2, vhi]];
        const inside = probe.filter(([u, v]) => {
          const w = toW(p, u, v);
          return ok(pid, w.x, w.z);
        }).length;
        if (inside < 5) continue;
        const cen = toW(p, (ulo + uhi) / 2, (vlo + vhi) / 2);
        const d = styleAt(cen.x, cen.z);
        const [flo, fhi] = d && d.floors ? d.floors : [2, 3];
        const lo = Math.min(flo, 5), hi = Math.min(Math.max(fhi, lo), lo + 3, 8);
        const roll = rng.float();
        const full = inside === probe.length;
        // falloff toward the band's outer edge: sparser houses and more woods over the last ~250 m, so
        // the fabric thins out into the country instead of stopping on a straight line
        const fall = Math.min(1, Math.max(0, Math.min(cen.x - R.minX, R.maxX - cen.x, cen.z - R.minZ, R.maxZ - cen.z) - 20) / 250);
        const lotOk = (u0, u1, v0, v1) => [[u0, v0], [u1, v0], [u0, v1], [u1, v1]].every(([u, v]) => {
          const w = toW(p, u, v);
          return ok(pid, w.x, w.z);
        });
        if (roll < 0.09 + 0.45 * (1 - fall)) {
          // woods / a park block
          const n = Math.round(((uhi - ulo) * (vhi - vlo)) / 150);
          for (let k = 0; k < n; k++) {
            const u = rng.float(ulo + 2, uhi - 2), v = rng.float(vlo + 2, vhi - 2), w = toW(p, u, v);
            if (ok(pid, w.x, w.z)) addTree(w.x, w.z, rng.float(4, 7), rng.float(7, 13));
          }
          continue;
        }
        if (roll < 0.16 && full) {
          // a big footprint (school, works, shops) over most of the block
          const u0 = ulo + rng.float(3, 8), u1 = uhi - rng.float(3, 8), v0 = vlo + rng.float(3, 6), v1 = vhi - rng.float(3, 6);
          pushLot(p, u0, u1, v0, v1, -1, rng.int(Math.max(2, lo), Math.max(2, Math.min(hi, 5))), d);
          continue;
        }
        // two rows of houses facing the long sides, back yards (trees) between them
        const depthMax = (vhi - vlo) / 2 - 5;
        for (const side of [-1, 1]) {
          let u = ulo + rng.float(0, 3);
          while (u < uhi - 9) {
            const w = Math.min(rng.float(9.5, 17), uhi - u);
            if (w < 8) break;
            const set = rng.float(2, 5), dep = Math.min(rng.float(12, 19), depthMax);
            const [v0, v1] = side < 0 ? [vlo + set, vlo + set + dep] : [vhi - set - dep, vhi - set];
            if (dep > 8 && !rng.bool(0.07 + 0.6 * (1 - fall)) && lotOk(u, u + w, v0, v1)) pushLot(p, u, u + w, v0, v1, side, rng.int(lo, hi), d);
            else if (fall < 1 && rng.bool(0.6)) {
              const t = toW(p, u + w / 2, (v0 + v1) / 2);
              if (inBand(t.x, t.z)) addTree(t.x, t.z, rng.float(3.5, 6), rng.float(7, 12));
            }
            // street tree in the front yard
            if (rng.bool(0.35)) {
              const t = toW(p, u + w / 2, side < 0 ? vlo - 0.5 : vhi + 0.5);
              if (inBand(t.x, t.z)) addTree(t.x, t.z, rng.float(3, 4.6), rng.float(6, 9));
            }
            u += w + rng.float(1.5, 5);
          }
        }
        // back yard trees
        const yb0 = vlo + 5 + depthMax, yb1 = vhi - 5 - depthMax;
        for (let u = ulo + rng.float(3, 9); u < uhi - 3; u += rng.float(9, 16)) {
          if (!rng.bool(0.7)) continue;
          const v = (yb0 + yb1) / 2 + rng.float(-3, 3), w = toW(p, u, v);
          if (ok(pid, w.x, w.z)) addTree(w.x, w.z, rng.float(3.5, 6), rng.float(7, 12));
        }
      }
    }
  });

  // --- dead ends at the city's edge run on into the band
  let ext = 0;
  for (const n of g.nodes) {
    if (n.inc.length !== 1) continue;
    const it = n.inc[0], e = g.edges[it.edge];
    if (e.bridge || e.foot) continue;
    const w = e.type === 'highway' ? 14 : e.type === 'avenue' || e.type === 'boulevard' ? 11 : STREET_W;
    const dx = -it.d.x, dz = -it.d.z;
    let entered = 0, s = 2, end = null;
    for (; s < 700; s += STEP) {
      const x = n.x + dx * s, z = n.z + dz * s;
      const dw = at(Dw, x, z), db = at(Db, x, z);
      if (dw < 0 || dw < 8) break;
      if (s > 40 && db < 4) break;
      if (inBand(x, z)) {
        entered += STEP;
        end = s;
        if (entered > 160) break;
      } else if (entered) break;
    }
    if (entered >= 30 && end) {
      streets.push({ a: { x: n.x + dx * 1.5, z: n.z + dz * 1.5 }, b: { x: n.x + dx * end, z: n.z + dz * end }, w });
      ext++;
      // street trees down both sides where it runs into the band: the city street's sightline ends in
      // canopy and broken rooflines, not in a wall of masses
      const er = new RNG(`runon-${n.id}`);
      for (let q = 12 + er.float(0, 8); q < end; q += er.float(9, 15)) {
        for (const sd of [-1, 1]) {
          if (!er.bool(0.7)) continue;
          const o = w / 2 + 1.6;
          const x = n.x + dx * q - dz * sd * o, z = n.z + dz * q + dx * sd * o;
          if (inBand(x, z)) addTree(x, z, er.float(3.4, 5), er.float(7, 11));
        }
      }
    }
  }
  const stats = { ms: Math.round(performance.now() - t0), streets: streets.length, lots: lots.length, trees: trees.length, deadEndsRunOn: ext };
  return { lots, trees, streets, stats, inBand };
}

// sRGB palette helpers (vertex colours are linear)
const lin = (c) => (c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4);
const rgb = (h) => [lin(((h >> 16) & 255) / 255), lin(((h >> 8) & 255) / 255), lin((h & 255) / 255)];
const LEAF = [0x3f5a2c, 0x4b6630, 0x36502a, 0x56703a, 0x445e34, 0x5d6b33].map(rgb);

/** Streets into the batcher (its own large chunks: the band is seen from far off); tree masses into tbat
 * (smaller chunks, so the caller can drop the far ones: deep in the haze they cost triangles for nothing). */
export function addOutskirtGeometry(bat, plan, tbat = bat) {
  const Y = 0.025;
  for (const s of plan.streets) {
    const dx = s.b.x - s.a.x, dz = s.b.z - s.a.z, L = Math.hypot(dx, dz) || 1;
    const nx = (-dz / L) * (s.w / 2), nz = (dx / L) * (s.w / 2);
    const b = bat.get('outskirtRoad', (s.a.x + s.b.x) / 2, (s.a.z + s.b.z) / 2);
    const i = b.pos.length / 3;
    const P = [[s.a.x + nx, s.a.z + nz], [s.b.x + nx, s.b.z + nz], [s.b.x - nx, s.b.z - nz], [s.a.x - nx, s.a.z - nz]];
    for (const [x, z] of P) {
      b.pos.push(x, Y, z);
      b.nor.push(0, 1, 0);
      b.uv.push(x / 5, z / 5);
    }
    // wind so the face points up (+y)
    const cross = (P[1][0] - P[0][0]) * (P[2][1] - P[0][1]) - (P[1][1] - P[0][1]) * (P[2][0] - P[0][0]);
    if (cross < 0) b.idx.push(i, i + 1, i + 2, i, i + 2, i + 3);
    else b.idx.push(i, i + 2, i + 1, i, i + 3, i + 2);
  }
  // tree masses: a lumpy 20-triangle canopy (two 5-vertex rings, crown, underside), smooth-ish normals,
  // leaf colours. Two rings give a rounded crown (a single ring read as a diamond from afar).
  const rng = new RNG('outskirt-trees');
  const N = 5;
  for (const t of plan.trees) {
    const b = tbat.get('treeMass', t.x, t.z, 'decal');
    const i0 = b.pos.length / 3;
    const base = LEAF[rng.int(0, LEAF.length - 1)], k = rng.float(0.82, 1.12);
    const yc = t.h * 0.55, rot = rng.float(0, Math.PI * 2);
    const y0 = Math.max(1.6, t.h * 0.3), y1 = t.h * 0.62;
    const put = (x, y, z, sh) => {
      const nx = x - t.x, ny = (y - yc) * 1.4 + t.r * 0.35, nz = z - t.z, l = Math.hypot(nx, ny, nz) || 1;
      b.pos.push(x, y, z);
      b.nor.push(nx / l, ny / l, nz / l);
      b.uv.push(0, 0);
      b.col.push(base[0] * k * sh, base[1] * k * sh, base[2] * k * sh, 1);
    };
    for (let q = 0; q < N; q++) {
      const a = rot + (q * 2 * Math.PI) / N, r = t.r * rng.float(0.66, 0.8);
      put(t.x + Math.cos(a) * r, y0 + rng.float(-0.3, 0.3), t.z + Math.sin(a) * r, 0.72);
    }
    for (let q = 0; q < N; q++) {
      const a = rot + ((q + 0.5) * 2 * Math.PI) / N, r = t.r * rng.float(0.88, 1.08);
      put(t.x + Math.cos(a) * r, y1 + rng.float(-0.4, 0.5), t.z + Math.sin(a) * r, 0.95);
    }
    put(t.x + rng.float(-0.5, 0.5), t.h, t.z + rng.float(-0.5, 0.5), 1.22);
    put(t.x, y0 - t.h * 0.08, t.z, 0.5);
    const C = i0 + 2 * N, B = C + 1;
    for (let q = 0; q < N; q++) {
      const l0 = i0 + q, l1 = i0 + ((q + 1) % N), u0 = i0 + N + q, u1 = i0 + N + ((q + 1) % N);
      b.idx.push(u0, C, u1); // crown
      b.idx.push(l1, B, l0); // underside
      b.idx.push(l0, u0, l1, l1, u0, u1); // flank (upper ring offset half a step)
    }
  }
}

// wall colours by building style (vertex colours, linear)
const WALLS = {
  brick: [0x8a4a3a, 0x7d4436, 0x95574a, 0x6f4034, 0x9a6650].map(rgb),
  brown: [0x6e5444, 0x7c604c, 0x5f4a3d].map(rgb),
  clap: [0xc9c1ae, 0xa9b0b3, 0xd6cfb8, 0x9aa69a, 0xbfae8c, 0xe2ddd0, 0x8f9aa6].map(rgb),
  modern: [0x8c9296, 0xa3a7a8, 0x7b858c, 0xb3b0a8].map(rgb),
};
const ROOF = [0x3d3b3a, 0x4a4643, 0x545049, 0x35383b, 0x5d5a55, 0x47423c].map(rgb);
// pitched roofs: asphalt shingle in charcoal, greys and weathered browns, with red-browns, faded reds,
// slate blue-greys, moss greens and the odd tan (all one grey reads as a placeholder grid from the air)
const PITCH = [0x3a3a3c, 0x4a4643, 0x5e5a55, 0x6f6a62, 0x5b4a40, 0x6e463a, 0x7c4c3e, 0x46505a, 0x56604f, 0x7a6a55, 0x3f4247, 0x644f45].map(rgb);
const wallsFor = (style = '') =>
  /triple|brighton|clap|wood/.test(style) ? WALLS.clap : /brownstone/.test(style) ? WALLS.brown : /tower|modern|glass|highrise|skyscraper|midrise/.test(style) ? WALLS.modern : WALLS.brick;

/** One flat-shaded triangle of a mass, wound to face up (roof) or away from the footprint centre (cx, cz). */
function massTri(m, a, b, c, cx, cz, col, up) {
  const ux = b[0] - a[0], uy = b[1] - a[1], uz = b[2] - a[2], vx = c[0] - a[0], vy = c[1] - a[1], vz = c[2] - a[2];
  let nx = uy * vz - uz * vy, ny = uz * vx - ux * vz, nz = ux * vy - uy * vx;
  const l = Math.hypot(nx, ny, nz) || 1;
  const gx = (a[0] + b[0] + c[0]) / 3 - cx, gz = (a[2] + b[2] + c[2]) / 3 - cz;
  const flip = up ? ny < 0 : nx * gx + nz * gz < 0;
  const f = flip ? -1 / l : 1 / l;
  const i = m.pos.length / 3;
  const sh = up ? 1 : 0.88 + 0.12 * Math.abs(nx * f);
  for (const p of [a, b, c]) {
    m.pos.push(p[0], p[1], p[2]);
    m.nor.push(nx * f, ny * f, nz * f);
    m.col.push(col[0] * sh, col[1] * sh, col[2] * sh);
  }
  if (flip) m.idx.push(i, i + 2, i + 1);
  else m.idx.push(i, i + 1, i + 2);
}

/** Placeholder masses on the band's lots, merged per `chunk` m square (frustum-culled per chunk, and the caller
 * can drop the far ones). The buildings module may replace them. */
export function buildOutskirtMasses(plan, material, chunk = 800) {
  const cells = new Map();
  const rng = new RNG('outskirt-masses');
  for (const l of plan.lots) {
    const kx = Math.floor(l.center.x / chunk), kz = Math.floor(l.center.z / chunk), key = `${kx},${kz}`;
    if (!cells.has(key)) cells.set(key, { cx: kx, cz: kz, pos: [], nor: [], col: [], idx: [] });
    const m = cells.get(key);
    // heights, wall colours and roofs vary house to house (a row of equal flat boxes in one colour read
    // as a placeholder wall): a storey up or down now and then, residential rows mixing clapboard and
    // brick, and low-rise masses under a pitched roof
    const fl = Math.max(1, l.floors + (rng.bool(0.25) ? (rng.bool() ? 1 : -1) : 0));
    const h = fl * 3.1 * rng.float(0.9, 1.1) + rng.float(0.3, 1.6);
    let wc = wallsFor(l.style);
    if ((wc === WALLS.clap || wc === WALLS.brick || wc === WALLS.brown) && rng.bool(0.3)) wc = wc === WALLS.clap ? (rng.bool() ? WALLS.brick : WALLS.brown) : WALLS.clap;
    // a big footprint (school, works, shops) is a flat-roofed brick or concrete block: under a pitched
    // roof it reads as a giant pale shed
    const big = Math.min(l.width, l.depth) > 22;
    if (big && wc === WALLS.clap) wc = rng.bool(0.6) ? WALLS.brick : WALLS.modern;
    const w = wc[rng.int(0, wc.length - 1)], r = ROOF[rng.int(0, ROOF.length - 1)];
    const P = l.poly;
    const pitched = !big && fl <= 4 && wc !== WALLS.modern && rng.bool(0.75);
    // walls (outward normals: the footprint is a rectangle, so the edge normal is its perpendicular)
    const cx = l.center.x, cz = l.center.z;
    for (let k = 0; k < 4; k++) {
      const a = P[k], b = P[(k + 1) % 4];
      let nx = b.z - a.z, nz = -(b.x - a.x);
      const L = Math.hypot(nx, nz) || 1;
      nx /= L;
      nz /= L;
      if (nx * ((a.x + b.x) / 2 - cx) + nz * ((a.z + b.z) / 2 - cz) < 0) {
        nx = -nx;
        nz = -nz;
      }
      const i = m.pos.length / 3, sh = 0.88 + 0.12 * Math.abs(nx);
      for (const [p, y] of [[a, 0], [b, 0], [b, h], [a, h]]) {
        m.pos.push(p.x, y, p.z);
        m.nor.push(nx, 0, nz);
        m.col.push(w[0] * sh, w[1] * sh, w[2] * sh);
      }
      // outward-facing winding: (a, b, b-top) faces (-ez, 0, ex)
      const ex = b.x - a.x, ez = b.z - a.z;
      if (ex * nz - ez * nx > 0) m.idx.push(i, i + 1, i + 2, i, i + 2, i + 3);
      else m.idx.push(i, i + 2, i + 1, i, i + 3, i + 2);
    }
    if (pitched) {
      // gable roof, ridge along the longer side, ~30-40 degree pitch
      const e01 = Math.hypot(P[1].x - P[0].x, P[1].z - P[0].z), e12 = Math.hypot(P[2].x - P[1].x, P[2].z - P[1].z);
      const Q = e01 >= e12 ? P : [P[1], P[2], P[3], P[0]];
      const span = Math.min(e01, e12), rh = span * 0.5 * rng.float(0.58, 0.8);
      const mid = (a, b) => ({ x: (a.x + b.x) / 2, z: (a.z + b.z) / 2 });
      let R0 = mid(Q[0], Q[3]), R1 = mid(Q[1], Q[2]);
      const pc = PITCH[rng.int(0, PITCH.length - 1)], k = rng.float(0.8, 1.16);
      const rc = [pc[0] * k, pc[1] * k, pc[2] * k];
      const V = (p, y) => [p.x, y, p.z];
      // about a third hipped (the ridge pulled in from both ends, four slopes), the rest gabled
      const hip = rng.bool(0.35);
      if (hip) {
        const len = Math.hypot(R1.x - R0.x, R1.z - R0.z) || 1, f = Math.min(0.42, (span * 0.5) / len);
        const A = R0, B = R1;
        R0 = { x: A.x + (B.x - A.x) * f, z: A.z + (B.z - A.z) * f };
        R1 = { x: B.x + (A.x - B.x) * f, z: B.z + (A.z - B.z) * f };
      }
      massTri(m, V(Q[0], h), V(Q[1], h), V(R1, h + rh), cx, cz, rc, true);
      massTri(m, V(Q[0], h), V(R1, h + rh), V(R0, h + rh), cx, cz, rc, true);
      massTri(m, V(Q[2], h), V(Q[3], h), V(R0, h + rh), cx, cz, rc, true);
      massTri(m, V(Q[2], h), V(R0, h + rh), V(R1, h + rh), cx, cz, rc, true);
      // hip ends in the roof colour, gable ends in the wall colour
      massTri(m, V(Q[1], h), V(Q[2], h), V(R1, h + rh), cx, cz, hip ? rc : w, hip);
      massTri(m, V(Q[3], h), V(Q[0], h), V(R0, h + rh), cx, cz, hip ? rc : w, hip);
      continue;
    }
    const i = m.pos.length / 3;
    for (const p of P) {
      m.pos.push(p.x, h, p.z);
      m.nor.push(0, 1, 0);
      m.col.push(r[0], r[1], r[2]);
    }
    const cr = (P[1].x - P[0].x) * (P[2].z - P[0].z) - (P[1].z - P[0].z) * (P[2].x - P[0].x);
    if (cr < 0) m.idx.push(i, i + 1, i + 2, i, i + 2, i + 3);
    else m.idx.push(i, i + 2, i + 1, i, i + 3, i + 2);
  }
  const meshes = [];
  for (const [key, m] of cells) {
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.Float32BufferAttribute(m.pos, 3));
    geo.setAttribute('normal', new THREE.Float32BufferAttribute(m.nor, 3));
    geo.setAttribute('color', new THREE.Float32BufferAttribute(m.col, 3));
    geo.setIndex(m.pos.length / 3 > 65535 ? new THREE.Uint32BufferAttribute(m.idx, 1) : new THREE.Uint16BufferAttribute(m.idx, 1));
    geo.computeBoundingSphere();
    const mesh = new THREE.Mesh(geo, material);
    mesh.name = `layout:outskirtMass:${key}`;
    mesh.userData.chunk = { cx: m.cx, cz: m.cz };
    mesh.matrixAutoUpdate = false;
    mesh.updateMatrix();
    meshes.push(mesh);
  }
  return meshes;
}
