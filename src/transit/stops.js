import * as THREE from 'three';
import { LRV, EDGE_GAP } from './corridors.js';
import { RAIL_TOP } from './lines.js';
import { col, sweep, samples } from './track.js';
import { TILE } from '../world/roadsConst.js';

const TILE_CONCRETE = TILE.concrete; // layout's platform slab repeat (its uv: metres / this)

// Surface stops: low platforms (island in the narrow fallback, side platforms where layout widens
// the median) with granite coping, yellow tactile strip, concrete pavers, 1:12 ramps at the ends
// with railings, a glass shelter (roof canopy with name boards on the fascia, LED strip, glass
// screen, perforated-steel benches), station name boards hung under both canopy ends with the line
// roundel on a stem over each (no free-standing sign posts in the walkway), a map board, a
// timetable, a validator; furniture is checked for overlaps (console warning). Original designs only (green band + generic tram roundel).
// Layout corridors (stop kind 'layout'): layout builds a kerb-height platform; transit lays a
// level-boarding deck on it (coping, tactile strip, pavers, end ramps) and adds the furniture:
// back-edge railing, shelter with its signs, validator.

export const PLAT_Y = 0.47; // platform top above the street (0.27 above the rail head)
const COPING = 0.16, TACTILE = 0.46; // granite edge, then the detectable warning strip
const SHELTER_L = 8.4, ROOF_Y = PLAT_Y + 2.62;
// layout platforms: transit lays a boarding deck over layout's kerb-height platform, its top level
// with the low-floor cars (floor 0.36 above the rail head), ramped down to layout's top at the ends
const DECK = 0.33, RAMP_L = 5.2;

/**
 * Platform pieces for a stop: [{ sign (+1 / -1 side of the centreline), lat0, lat1 (|lat| from the
 * centreline: inner = track edge), island }] where lat0 < lat1 in the outward direction.
 */
function pieces(L, st) {
  if (st.kind === 'island') return [{ island: true }];
  if (st.kind === 'layout') return [{ sign: st.sideLat, edge: st.edge, w: st.w }];
  const out = [];
  for (const sign of st.terminal ? [-1] : [1, -1]) out.push({ sign, edge: st.edge, w: st.w });
  return out;
}

/** Island half width at s (follows the spread tracks). */
const islandHalf = (L, s, st) => Math.min(st.w / 2, L.latA(s) - LRV.width / 2 - EDGE_GAP);

/** Top height at s along the stop (ramps fall to the rail-head crossing level). */
function topY(st, s) {
  if (st.kind === 'layout') {
    const lo = st.y + 0.012, k = Math.min(1, Math.max(0, (s - st.s0) / RAMP_L), Math.max(0, (st.s1 - s) / RAMP_L));
    return lo + (st.deckY - lo) * k;
  }
  if (s >= st.s0 && s <= st.s1) return PLAT_Y;
  if (s < st.s0) return RAIL_TOP + (PLAT_Y - RAIL_TOP) * Math.max(0, (s - st.r0) / (st.s0 - st.r0));
  if (st.r1 <= st.s1) return PLAT_Y;
  return RAIL_TOP + (PLAT_Y - RAIL_TOP) * Math.max(0, (st.r1 - s) / (st.r1 - st.s1));
}

/**
 * How far a layout platform's nosing runs out past layout's edge (pc.edge) toward the track: to the
 * car body (LRV.width / 2 from the track centre) plus a 7 cm boarding gap, never less than 0.14 m.
 */
function nosingOut(L, st, pc, s) {
  const track = Math.abs(st.sideLat > 0 ? L.latA(s) : L.latB(s));
  return Math.min(0.6, Math.max(0.14, pc.edge - (track + LRV.width / 2 + 0.07)));
}

/** Road-graph edge that carries a layout platform (its paving uv runs along it), or null. */
function roadEdgeOf(ctx, st) {
  const edges = ctx.world?.roadGraph?.edges;
  if (!edges || st.roadEdge == null) return null;
  const e = edges[st.roadEdge]?.id === st.roadEdge ? edges[st.roadEdge] : edges.find((q) => q.id === st.roadEdge);
  return e && e.pts?.length > 1 && e.cum && e.tramBed ? e : null;
}

/** Arc position along edge e of the point nearest (x, z). */
function edgeArc(e, x, z) {
  let best = Infinity, out = 0;
  for (let i = 0; i < e.pts.length - 1; i++) {
    const a = e.pts[i], b = e.pts[i + 1];
    const dx = b.x - a.x, dz = b.z - a.z, l2 = dx * dx + dz * dz || 1;
    const t = Math.min(1, Math.max(0, ((x - a.x) * dx + (z - a.z) * dz) / l2));
    const px = a.x + dx * t - x, pz = a.z + dz * t - z, d = px * px + pz * pz;
    if (d < best) {
      best = d;
      out = e.cum[i] + t * Math.sqrt(l2);
    }
  }
  return out;
}

export function buildStops(ctx, L, M, B, signAtlas, lineIndex, nameIndex) {
  const colliders = [];
  const tris = []; // collider trimesh soup [{ p: [...], i: [...] }]
  const paver = col(0.69, 0.685, 0.66), coping = col(0.8, 0.8, 0.78), tactile = col(0.86, 0.7, 0.1), face = col(0.6, 0.59, 0.56);
  // layout decks: a weathered granite nosing no brighter than the slabs, darker faces
  const nosing = col(0.5, 0.5, 0.48), deckFace = col(0.5, 0.49, 0.47);
  const paint = col(0.2, 0.27, 0.23), steel = col(0.62, 0.63, 0.63);
  const at = (s, lat, y) => {
    const f = L.P(s, 0, {});
    return [f.x - f.tz * lat, y, f.z + f.tx * lat];
  };
  const frameS = (s, sign = 1) => {
    const f = L.P(s, 0, {});
    return { x: f.x, y: 0, z: f.z, nx: -f.tz * sign, nz: f.tx * sign, s, tx: f.tx, tz: f.tz };
  };

  // platform furniture boxes (s along the line, signed lat, height), checked for overlaps per stop
  const furnOverlap = (list, st) => {
    for (let i = 0; i < list.length; i++) {
      for (let j = i + 1; j < list.length; j++) {
        const a = list[i], b = list[j];
        if (a.s0 < b.s1 && b.s0 < a.s1 && a.l0 < b.l1 && b.l0 < a.l1 && a.y0 < b.y1 && b.y0 < a.y1) {
          console.warn(`[transit] stop furniture overlap at ${st.name}: ${a.name} / ${b.name}`);
        }
      }
    }
  };
  for (const st of L.stops) {
    const furn = [], shelterZones = [];
    const furnish = (name, sA, sB, lA, lB, y0, y1) => furn.push({ name, s0: Math.min(sA, sB), s1: Math.max(sA, sB), l0: Math.min(lA, lB), l1: Math.max(lA, lB), y0, y1 });
    const furnFree = (sA, sB, lA, lB, y0, y1) => !shelterZones.some((z) => Math.min(sA, sB) < z.s1 && z.s0 < Math.max(sA, sB) && Math.min(lA, lB) < z.l1 && z.l0 < Math.max(lA, lB)) && !furn.some((b) => Math.min(sA, sB) < b.s1 && b.s0 < Math.max(sA, sB) && Math.min(lA, lB) < b.l1 && b.l0 < Math.max(lA, lB) && y0 < b.y1 && b.y0 < y1);
    const lay = st.kind === 'layout';
    if (lay) st.deckY = L.rail(st.c) + DECK;
    const PY = lay ? st.deckY : PLAT_Y, ROOF = PY + (ROOF_Y - PLAT_Y);
    const ss = samples(L, st.r0, st.r1, 1);
    for (const pc of pieces(L, st)) {
      // cross-section in outward coordinates u (island: u = lateral, centred)
      const prof = (s) => {
        const y = topY(st, s);
        if (pc.island) {
          const h = islandHalf(L, s, st);
          return [[-h, -0.03], [-h, y - 0.025], [-h + 0.025, y], [-h + COPING, y], [-h + COPING + TACTILE, y], [h - COPING - TACTILE, y], [h - COPING, y], [h - 0.025, y], [h, y - 0.025], [h, -0.03]];
        }
        const a = pc.edge, b = pc.edge + pc.w;
        if (lay) {
          // track face from the ballast bed, a granite nosing that oversails the face, then the
          // tactile strip and the slabs where layout has them (layout's own materials, see below),
          // and the back face down onto layout's top
          const yk = Math.min(st.y - 0.012, y - 0.045);
          // the nosing and its face run out past layout's edge to ~7 cm from the car body (level
          // boarding: no strip of open ballast and sleepers between the kerb and the car)
          const O = nosingOut(L, st, pc, s);
          return [[a - O + 0.002, L.bedY - 0.02], [a - O + 0.002, y - 0.09], [a - O, y - 0.085], [a - O, y - 0.022], [a - O + 0.02, y], [a, y], [a + 0.6, y], [b - 0.03, y], [b + 0.008, y - 0.03], [b + 0.008, yk]];
        }
        return [[a, -0.03], [a, y - 0.025], [a + 0.025, y], [a + COPING, y], [a + COPING + TACTILE, y], [b - 0.3, y], [b - 0.3, y], [b - 0.02, y], [b, y - 0.02], [b, -0.03]];
      };
      const frames = ss.map((s) => frameS(s, pc.island ? 1 : pc.sign));
      const P = ss.map((s) => prof(s));
      const segs = (want) => (k) => {
        // 0 track face, 1 bevel, 2 coping, 3 tactile, 4 pavers, 5 tactile|back strip, 6 coping|pavers, 7 bevel, 8 back face
        const kind = lay
          ? ['face', 'cope', 'cope', 'cope', 'cope', 'tact', 'pave', 'cope', 'face'][k]
          : pc.island ? ['face', 'cope', 'cope', 'tact', 'pave', 'tact', 'cope', 'cope', 'face'][k] : ['face', 'cope', 'cope', 'tact', 'pave', 'pave', 'pave', 'cope', 'face'][k];
        if (kind !== want) return false;
        if (want === 'face') B.flat.color(lay ? deckFace : face).set('aMat', [0.9, 0, 0, 2]);
        if (want === 'cope') B.flat.color(lay ? nosing : coping).set('aMat', [lay ? 0.8 : 0.72, 0, 0, 2]);
        if (want === 'pave') B.flat.color(paver).set('aMat', [0.86, 0, 0, 5]);
        if (want === 'tact') B.flat.color(tactile).set('aMat', [0.7, 0, 0, 3]);
        return true;
      };
      {
      sweep(B.flat, frames, (i) => P[i], { seg: segs('face'), uvS: 0.5, uvV: 0.5 });
      sweep(B.flat, frames, (i) => P[i], { seg: segs('cope'), uvS: 1, uvV: 1 });
      if (!lay) {
        sweep(B.flat, frames, (i) => P[i], { seg: segs('pave'), uvS: 1, uvV: 1 });
        sweep(B.flat, frames, (i) => P[i], { seg: segs('tact'), uvS: 1, uvV: 1 });
      } else {
        // the deck's slabs and tactile strip in layout's own platform materials, laid out as layout
        // lays them (u along the bed from its start, v across from the platform edge), so both run on
        // unbroken from layout's platform up the ramps onto the deck
        const re = roadEdgeOf(ctx, st);
        const a = pc.edge, b = pc.edge + pc.w;
        const U = ss.map((s, i) => (re ? edgeArc(re, frames[i].x, frames[i].z) - re.tramBed[0] : s));
        const topN = ss.map((s, i) => {
          const dy = (topY(st, s + 0.25) - topY(st, s - 0.25)) / 0.5, l = Math.hypot(dy, 1);
          return [(-frames[i].tx * dy) / l, 1 / l, (-frames[i].tz * dy) / l];
        });
        const strip = (g, u0, u1, tile) => {
          for (let i = 0; i < ss.length - 1; i++) {
            const f0 = frames[i], f1 = frames[i + 1], y0 = topY(st, ss[i]), y1 = topY(st, ss[i + 1]);
            const Q = (f, u, y) => [f.x + f.nx * u, y, f.z + f.nz * u];
            const v0 = (u0 - a) / tile, v1 = (u1 - a) / tile;
            g.quadN(Q(f0, u0, y0), Q(f0, u1, y0), Q(f1, u1, y1), Q(f1, u0, y1), topN[i], topN[i], topN[i + 1], topN[i + 1], [
              [U[i] / tile, v0], [U[i] / tile, v1], [U[i + 1] / tile, v1], [U[i + 1] / tile, v0],
            ]);
          }
        };
        strip(B.deck, a + 0.6, b - 0.03, TILE_CONCRETE);
        strip(B.tactile, a, a + 0.6, 0.6);
      }
      // end faces (ramp toes are flush with the crossing; the terminal's far end is a wall)
      for (const [s, dir] of [[st.r0, -1], [st.r1, 1]]) {
        const f = frameS(s, pc.island ? 1 : pc.sign);
        const pr = prof(s);
        const y = topY(st, s), yb = lay ? st.y - 0.012 : -0.03;
        if (y < (lay ? st.y + 0.04 : RAIL_TOP + 0.02)) continue;
        const u0 = pr[0][0], u1 = pr[pr.length - 1][0];
        const Q = (u, v) => [f.x + f.nx * u, v, f.z + f.nz * u];
        B.flat.color(face).set('aMat', [0.9, 0, 0, 2]);
        B.flat.quadN(Q(u0, yb), Q(u1, yb), Q(u1, y), Q(u0, y), [f.tx * dir, 0, f.tz * dir]);
      }
      // collider: prism over the top surface (top every 1 m, walls down to the street)
      {
        const p = [], idx = [];
        for (const [i, s] of ss.entries()) {
          const pr = prof(s), f = frames[i];
          const u0 = pr[0][0], u1 = pr[pr.length - 1][0], y = topY(st, s);
          const yb = lay ? st.y - 0.05 : -0.05;
          for (const [u, v] of [[u0, yb], [u0, y], [u1, y], [u1, yb]]) p.push(f.x + f.nx * u, v, f.z + f.nz * u);
        }
        const n = ss.length;
        for (let i = 0; i < n - 1; i++) {
          const a = i * 4, b = (i + 1) * 4;
          for (let k = 0; k < 3; k++) idx.push(a + k, b + k, a + k + 1, a + k + 1, b + k, b + k + 1);
        }
        idx.push(0, 1, 2, 0, 2, 3, (n - 1) * 4, (n - 1) * 4 + 2, (n - 1) * 4 + 1, (n - 1) * 4, (n - 1) * 4 + 3, (n - 1) * 4 + 2);
        tris.push({ p, idx });
      }
      } // (layout platforms: the deck sits on layout's platform)

      // railings: island -> both ramp edges (+2 m onto the level); side -> the back edge (traffic side)
      // (thin furniture and fittings go to the detail batch: no shadow pass, culled at range)
      const rail = (lat, a, b) => {
        const step = 1.25;
        const n = Math.max(1, Math.round((b - a) / step));
        const pts = [];
        for (let k = 0; k <= n; k++) {
          const s = a + ((b - a) * k) / n;
          pts.push({ s, lat: typeof lat === 'function' ? lat(s) : lat, y: topY(st, s) });
        }
        B.flat.color(paint).set('aMat', [0.5, 0.55, 0, 2]);
        for (const q of pts) B.flat.cyl(at(q.s, q.lat, q.y), at(q.s, q.lat, q.y + 1.0), 0.024, 4, false);
        for (let k = 0; k < pts.length - 1; k++) {
          const q0 = pts[k], q1 = pts[k + 1];
          B.flat.cyl(at(q0.s, q0.lat, q0.y + 1.0), at(q1.s, q1.lat, q1.y + 1.0), 0.026, 6, false);
          // (mid rail at 18 mm: a thinner bar breaks into a stair-stepped dotted line at range)
          B.flat.cyl(at(q0.s, q0.lat, q0.y + 0.5), at(q1.s, q1.lat, q1.y + 0.5), 0.018, 5, false);
        }
        const m = pts[Math.floor(pts.length / 2)];
        const f = L.P((a + b) / 2, 0, {});
        const c0 = at(m.s, m.lat, 0);
        colliders.push({ c: { x: c0[0], y: m.y + 0.55, z: c0[2] }, h: { x: 0.04, y: 0.55, z: (b - a) / 2 }, yaw: Math.atan2(f.tx, f.tz), thin: true });
      };
      if (pc.island) {
        for (const sgn of [-1, 1]) {
          rail((s) => sgn * (islandHalf(L, s, st) - 0.14), st.r0 + 0.3, st.s0 + 2.5);
          if (!st.terminal) rail((s) => sgn * (islandHalf(L, s, st) - 0.14), st.s1 - 2.5, st.r1 - 0.3);
        }
        if (st.terminal) {
          // end railing across the far end
          const s = st.s1 - 0.12;
          const h = islandHalf(L, s, st) - 0.14;
          B.flat.color(paint).set('aMat', [0.5, 0.55, 0, 2]);
          for (const lat of [-h, 0, h]) B.flat.cyl(at(s, lat, PLAT_Y), at(s, lat, PLAT_Y + 1), 0.022, 6, false);
          B.flat.cyl(at(s, -h, PLAT_Y + 1), at(s, h, PLAT_Y + 1), 0.026, 6, false);
          B.flat.cyl(at(s, -h, PLAT_Y + 0.5), at(s, h, PLAT_Y + 0.5), 0.012, 5, false);
        }
      } else {
        rail(pc.sign * (pc.edge + pc.w - 0.12), st.r0 + 0.3, st.r1 - 0.3);
      }
    }

    const roundelUV = (() => {
      const q = signAtlas.nameUV(nameIndex(st.name));
      const vh = q[3] - q[1];
      return [q[0] + (20 / 1024) * (q[2] - q[0]), q[1] + vh * (18 / 128), q[0] + (112 / 1024) * (q[2] - q[0]), q[1] + vh * (110 / 128)];
    })();

    // ---------------------------------------------------------------- shelter
    const isl = st.kind === 'island';
    // boarding end of the shelter (layout stops: toward the front door of a train at its stop mark,
    // with the glass end screen; the backlit poster case goes to the other end)
    const be = lay ? Math.sign(st.at - st.dir * 2.45 - st.c) || st.dir : -1;
    const adEnd = -be;
    const side = isl ? [0] : lay ? [st.sideLat] : st.terminal ? [-1] : [1, -1];
    for (const sg of side) {
      // shelter frame in local coordinates: u lateral (outward for side platforms), s along
      const U = (u) => (isl ? u : sg * (st.edge + st.w - 0.45 - u)); // side: u measured from the back toward the track
      const sc = st.c;
      const posts = [-SHELTER_L / 2, -SHELTER_L / 6, SHELTER_L / 6, SHELTER_L / 2].map((d) => sc + d);
      const roofW = isl ? Math.min(2.3, st.w - 0.2) : lay ? 2.55 : 2.1;
      const spine = isl ? 0 : U(0); // glass screen line
      B.cast.color(col(0.2, 0.22, 0.22)).set('aMat', [0.42, 0.75, 0, 2]);
      for (const s of posts) {
        const p0 = at(s, spine, PY), p1 = at(s, spine, ROOF);
        B.cast.cyl(p0, p1, 0.062, 8);
      }
      // canopy: a deep painted fascia with an aluminium capping lip all round, carried on tapered
      // cantilever beams off each post; slight overhang past the end posts
      const r0 = sc - SHELTER_L / 2 - 0.25, r1 = sc + SHELTER_L / 2 + 0.25;
      const uA = isl ? -roofW / 2 : U(-0.15), uB = isl ? roofW / 2 : U(roofW - 0.15);
      const lo = Math.min(uA, uB), hi = Math.max(uA, uB);
      shelterZones.push({ s0: r0, s1: r1, l0: lo, l1: hi });
      const ssR = [r0, r1];
      const fr = ssR.map((s) => frameS(s, 1));
      const FH = 0.19, LIP = 0.06, LO = 0.014; // fascia height, capping depth / overhang
      const green = col(0.11, 0.38, 0.22), alu = col(0.7, 0.72, 0.72), deck = col(0.5, 0.52, 0.52);
      sweep(B.cast, fr, () => [[lo, ROOF], [lo, ROOF + FH], [lo - LO, ROOF + FH], [lo - LO, ROOF + FH + LIP], [hi + LO, ROOF + FH + LIP], [hi + LO, ROOF + FH], [hi, ROOF + FH], [hi, ROOF]], {
        seg: (k) => {
          if (k === 0 || k === 6) B.cast.color(green).set('aMat', [0.42, 0.3, 0, 0]);
          else if (k === 3) B.cast.color(deck).set('aMat', [0.6, 0.5, 0, 2]);
          else B.cast.color(alu).set('aMat', [0.3, 0.9, 0, 2]);
        },
      });
      // soffit (light panel) with an LED strip along each long edge
      B.flat.color(col(0.85, 0.85, 0.82)).set('aMat', [0.6, 0, 0, 0]);
      sweep(B.flat, fr, () => [[hi, ROOF], [lo, ROOF]]);
      B.flat.color(col(1.0, 0.92, 0.78)).set('aMat', [0.3, 0, 4.0, 4]);
      for (const u of [lo + 0.12, hi - 0.12]) sweep(B.flat, fr, () => [[u + 0.03, ROOF - 0.012], [u - 0.03, ROOF - 0.012]]);
      // end caps of the canopy (fascia + lip)
      for (const [s, dir] of [[r0, -1], [r1, 1]]) {
        const f = frameS(s, 1), f2 = frameS(s + dir * LO, 1);
        const Q = (g, u, v) => [g.x + g.nx * u, v, g.z + g.nz * u];
        const n = [f.tx * dir, 0, f.tz * dir];
        B.cast.color(green).set('aMat', [0.42, 0.3, 0, 0]);
        B.cast.quadN(Q(f, lo, ROOF), Q(f, hi, ROOF), Q(f, hi, ROOF + FH), Q(f, lo, ROOF + FH), n);
        B.cast.color(alu).set('aMat', [0.3, 0.9, 0, 2]);
        B.cast.quadN(Q(f2, lo - LO, ROOF + FH), Q(f2, hi + LO, ROOF + FH), Q(f2, hi + LO, ROOF + FH + LIP), Q(f2, lo - LO, ROOF + FH + LIP), n);
        B.cast.quadN(Q(f, lo - LO, ROOF + FH), Q(f, hi + LO, ROOF + FH), Q(f2, hi + LO, ROOF + FH), Q(f2, lo - LO, ROOF + FH), [0, -1, 0]);
      }
      // station signs, carried by the shelter so no post stands in the walkway or crosses a face: a
      // name board (roundel + name, both faces) hung under each end of the canopy, facing along the
      // platform, and the line roundel on a short stem standing on each canopy end (the stem stops
      // at the disc's rim)
      {
        const q = signAtlas.nameUV(nameIndex(st.name));
        const bW = Math.min(2.4, hi - lo - 0.12), bH = bW / 8, uC = (lo + hi) / 2;
        const yB = ROOF - 0.03, yA = yB - bH, D = 0.028, RR = 0.3;
        const yT = ROOF + FH + LIP, yC = yT + 0.1 + RR;
        const green = col(0.1, 0.36, 0.21);
        for (const [sE, dir] of [[r0 + 0.12, -1], [r1 - 0.12, 1]]) {
          const f = L.P(sE, 0, {});
          // board: a shallow green box with the face on both sides, hung from the soffit
          const frB = [frameS(sE - D, 1), frameS(sE + D, 1)];
          const h = bW / 2 + 0.03;
          B.cast.color(green).set('aMat', [0.5, 0.3, 0, 0]);
          sweep(B.cast, frB, () => [[uC - h, yA - 0.03], [uC - h, yB], [uC + h, yB], [uC + h, yA - 0.03], [uC - h, yA - 0.03]]);
          for (const fd of [-1, 1]) {
            const n = [f.tx * fd, 0, f.tz * fd];
            B.cast.color(green).set('aMat', [0.5, 0.3, 0, 0]);
            const sF0 = sE + fd * D;
            B.cast.quadN(at(sF0, uC - h, yA - 0.03), at(sF0, uC + h, yA - 0.03), at(sF0, uC + h, yB), at(sF0, uC - h, yB), n);
            // (seen from +s the face's left edge is at +lat, and the other way round)
            const sF = sE + fd * (D + 0.003), va = fd > 0 ? bW / 2 : -bW / 2;
            B.signs.quadN(at(sF, uC + va, yA), at(sF, uC - va, yA), at(sF, uC - va, yB), at(sF, uC + va, yB), n, n, n, n, [[q[0], q[1]], [q[2], q[1]], [q[2], q[3]], [q[0], q[3]]]);
          }
          furnish('name board', sE - D, sE + D, uC - h, uC + h, yA - 0.03, ROOF);
          // roundel: green disc with the roundel on both faces, on a stem from the canopy capping
          B.cast.color(col(0.14, 0.16, 0.16)).set('aMat', [0.45, 0.7, 0, 2]);
          B.cast.cyl(at(sE, uC, yT), at(sE, uC, yC - RR - 0.02), 0.03, 6, false);
          B.cast.color(green).set('aMat', [0.5, 0.3, 0, 0]);
          B.cast.cyl(at(sE - 0.02, uC, yC), at(sE + 0.02, uC, yC), RR + 0.025, 20, true);
          const ru = (roundelUV[0] + roundelUV[2]) / 2, rv = (roundelUV[1] + roundelUV[3]) / 2;
          const rw = (roundelUV[2] - roundelUV[0]) / 2, rh = (roundelUV[3] - roundelUV[1]) / 2;
          for (const fd of [-1, 1]) {
            const n = [f.tx * fd, 0, f.tz * fd];
            const sF = sE + fd * 0.023;
            const NS = 20;
            for (let k = 0; k < NS; k++) {
              const a0 = (k / NS) * Math.PI * 2, a1 = ((k + 1) / NS) * Math.PI * 2;
              // (+lat on the viewer's left seen from +s: the texture's right edge goes to -lat there)
              const P = (a) => at(sF, uC - fd * Math.cos(a) * RR, yC + Math.sin(a) * RR);
              const T = (a) => [ru + Math.cos(a) * rw, rv + Math.sin(a) * rh];
              B.signs.quadN(at(sF, uC, yC), P(a0), P(a1), at(sF, uC, yC), n, n, n, n, [[ru, rv], T(a0), T(a1), [ru, rv]]);
            }
          }
          furnish('roundel', sE - 0.05, sE + 0.05, uC - RR, uC + RR, yT, yC + RR + 0.03);
        }
      }
      // cantilever beams under the soffit, one per post, deepest at the post (detail batch: the
      // canopy above casts the shadow)
      B.flat.color(col(0.2, 0.22, 0.22)).set('aMat', [0.42, 0.75, 0, 2]);
      for (const s of posts) {
        const uL = lo + 0.06, uR = hi - 0.06, sp = Math.min(uR - 0.05, Math.max(uL + 0.05, spine));
        const frB = [frameS(s - 0.04, 1), frameS(s + 0.04, 1)];
        const pr = [[uR, ROOF], [uR, ROOF - 0.045], [sp, ROOF - 0.2], [uL, ROOF - 0.045], [uL, ROOF]];
        sweep(B.flat, frB, () => pr);
        for (const [g, dir] of [[frB[0], -1], [frB[1], 1]]) {
          const Q = (u, v) => [g.x + g.nx * u, v, g.z + g.nz * u];
          const n = [g.tx * dir, 0, g.tz * dir];
          B.flat.quadN(Q(uR, ROOF), Q(uR, ROOF - 0.045), Q(sp, ROOF - 0.2), Q(sp, ROOF), n);
          B.flat.quadN(Q(sp, ROOF), Q(sp, ROOF - 0.2), Q(uL, ROOF - 0.045), Q(uL, ROOF), n);
        }
      }
      // name boards on the fascia, both long faces (island) / track face (side)
      const uv = signAtlas.nameUV(nameIndex(st.name));
      const boardL = 3.4, bh = boardL / 8;
      const faces = isl ? [[lo - 0.005, -1], [hi + 0.005, 1]] : [[sg > 0 ? lo - 0.005 : hi + 0.005, -sg]];
      for (const [u, out] of faces) {
        const sA = sc - boardL / 2, sB = sc + boardL / 2;
        const yA = ROOF - 0.36, yB = yA + bh;
        // board hangs just below the fascia, facing outward (readable from the tram and the street)
        // text runs toward +s seen from the +lat side, toward -s from the -lat side
        const A = at(out > 0 ? sA : sB, u, yA), Bq = at(out > 0 ? sB : sA, u, yA), C = at(out > 0 ? sB : sA, u, yB), D = at(out > 0 ? sA : sB, u, yB);
        const f = L.P(sc, 0, {});
        const n = [-f.tz * out, 0, f.tx * out];
        B.signs.quadN(A, Bq, C, D, n, n, n, n, [[uv[0], uv[1]], [uv[2], uv[1]], [uv[2], uv[3]], [uv[0], uv[3]]]);
        // hangers
        B.flat.color(col(0.2, 0.22, 0.22)).set('aMat', [0.42, 0.75, 0, 2]);
        for (const s of [sA + 0.3, sB - 0.3]) B.flat.cyl(at(s, u - out * 0.03, yB), at(s, u - out * 0.03, ROOF), 0.012, 5, false);
      }
      // glass screen between the posts
      for (let k = 0; k < posts.length - 1; k++) {
        const a = posts[k] + 0.07, b = posts[k + 1] - 0.07;
        const f = L.P((a + b) / 2, 0, {});
        const n = [-f.tz, 0, f.tx];
        B.glass.quadN(at(a, spine, PY + 0.12), at(b, spine, PY + 0.12), at(b, spine, ROOF - 0.08), at(a, spine, ROOF - 0.08), n);
        B.glass.quadN(at(b, spine, PY + 0.12), at(a, spine, PY + 0.12), at(a, spine, ROOF - 0.08), at(b, spine, ROOF - 0.08), [-n[0], 0, -n[2]]);
        // pane frame: bottom rail, a mid rail and a head rail (box sections between the posts)
        B.flat.color(col(0.2, 0.22, 0.22)).set('aMat', [0.42, 0.75, 0, 2]);
        const frP = [frameS(a - 0.02, 1), frameS(b + 0.02, 1)];
        for (const [yc, hh] of [[PY + 0.1, 0.035], [PY + 0.9, 0.022], [ROOF - 0.06, 0.03]]) {
          sweep(B.flat, frP, () => [[spine - 0.03, yc - hh], [spine - 0.03, yc + hh], [spine + 0.03, yc + hh], [spine + 0.03, yc - hh], [spine - 0.03, yc - hh]]);
        }
        // frosted band (manifestation) so the glass reads
        B.flat.color(col(0.92, 0.93, 0.92)).set('aMat', [0.5, 0, 0, 0]);
        for (const o of [-0.004, 0.004]) {
          B.flat.quadN(at(a, spine + o, PY + 1.42), at(b, spine + o, PY + 1.42), at(b, spine + o, PY + 1.5), at(a, spine + o, PY + 1.5), o > 0 ? n : [-n[0], 0, -n[2]]);
        }
      }
      // post feet: base plates with bolt caps
      B.flat.color(col(0.2, 0.22, 0.22)).set('aMat', [0.5, 0.7, 0, 2]);
      for (const s of posts) {
        const p = at(s, spine, PY);
        B.flat.box(p[0] - 0.13, PY, p[2] - 0.13, p[0] + 0.13, PY + 0.02, p[2] + 0.13, { skip: '-y' });
      }
      // ends of the shelter: a glass end screen at the boarding end, a backlit poster case at the other
      const depth = isl ? [-0.9, 0.9] : [U(0.05), U(1.2)];
      const latDir = (f) => [-f.tz, 0, f.tx];
      {
        const s = be < 0 ? posts[0] + 0.06 : posts[3] - 0.06;
        const f = L.P(s, 0, {});
        const n = [f.tx, 0, f.tz];
        B.glass.quadN(at(s, depth[0], PY + 0.12), at(s, depth[1], PY + 0.12), at(s, depth[1], ROOF - 0.08), at(s, depth[0], ROOF - 0.08), n);
        B.glass.quadN(at(s, depth[1], PY + 0.12), at(s, depth[0], PY + 0.12), at(s, depth[0], ROOF - 0.08), at(s, depth[1], ROOF - 0.08), [-n[0], 0, -n[2]]);
        B.flat.color(col(0.2, 0.22, 0.22)).set('aMat', [0.42, 0.75, 0, 2]);
        B.flat.cyl(at(s, depth[0], PY + 0.12), at(s, depth[1], PY + 0.12), 0.025, 6, false); // bottom rail
        B.flat.cyl(at(s, depth[0], ROOF - 0.06), at(s, depth[1], ROOF - 0.06), 0.025, 6, false); // top rail
        const outer = isl ? null : depth[1];
        if (outer != null) B.cast.cyl(at(s, outer, PY), at(s, outer, ROOF), 0.04, 8); // front post
        furnish('end screen', s - 0.04, s + 0.04, depth[0], depth[1], PY, ROOF - 0.04);
      }
      {
        const sP = adEnd > 0 ? posts[3] - 0.08 : posts[0] + 0.08;
        const f = L.P(sP, 0, {});
        const mt = new THREE.Matrix4().makeRotationY(Math.atan2(f.tx, f.tz));
        const o = at(sP, 0, 0);
        mt.setPosition(o[0], 0, o[2]);
        // (local frame: z along the track, x = -lateral)
        const xa = Math.min(-depth[0], -depth[1]), xb = Math.max(-depth[0], -depth[1]);
        B.cast.transform(mt);
        B.cast.color(col(0.16, 0.18, 0.18)).set('aMat', [0.4, 0.7, 0, 2]);
        B.cast.box(xa, PY + 0.06, -0.07, xb, PY + 2.1, 0.07);
        B.cast.transform(null);
        const uvq = signAtlas.posterUV;
        const la = Math.min(depth[0], depth[1]) + 0.08, lb = Math.max(depth[0], depth[1]) - 0.08;
        const w = lb - la, hP = Math.min(1.85, w / 0.571);
        const y0 = PY + 0.15, y1 = y0 + hP;
        // each poster sits behind a brushed-aluminium bezel 2.5 cm proud of the case, under a glass
        // cover flush with the bezel (the street reflects across it): a lit box, not a flat decal
        {
          const bw = 0.045;
          B.cast.transform(mt);
          B.cast.color(col(0.55, 0.57, 0.58)).set('aMat', [0.35, 0.85, 0, 2]);
          for (const zz of [[0.07, 0.095], [-0.095, -0.07]]) {
            B.cast.box(-lb - bw, y0 - bw, zz[0], -la + bw, y0, zz[1]);
            B.cast.box(-lb - bw, y1, zz[0], -la + bw, y1 + bw, zz[1]);
            B.cast.box(-lb - bw, y0, zz[0], -lb, y1, zz[1]);
            B.cast.box(-la, y0, zz[0], -la + bw, y1, zz[1]);
          }
          B.cast.transform(null);
        }
        for (const dir of [-1, 1]) {
          const sG = sP + dir * 0.09, nG = [f.tx * dir, 0, f.tz * dir];
          const g0 = dir < 0 ? la : lb, g1 = dir < 0 ? lb : la;
          B.glass.quadN(at(sG, g0, y0), at(sG, g1, y0), at(sG, g1, y1), at(sG, g0, y1), nG);
        }
        for (const dir of [-1, 1]) {
          const sF = sP + dir * 0.0725;
          const n = [f.tx * dir, 0, f.tz * dir];
          // viewer looking along -dir * t: +lat is on the right when dir < 0
          const l0 = dir < 0 ? la : lb, l1 = dir < 0 ? lb : la;
          B.signs.quadN(at(sF, l0, y0), at(sF, l1, y0), at(sF, l1, y1), at(sF, l0, y1), n, n, n, n, [[uvq[0], uvq[1]], [uvq[2], uvq[1]], [uvq[2], uvq[3]], [uvq[0], uvq[3]]]);
        }
        colliders.push({ c: { x: at(sP, (la + lb) / 2, 0)[0], y: PY + 1.05, z: at(sP, (la + lb) / 2, 0)[2] }, h: { x: (lb - la) / 2 + 0.08, y: 1.0, z: 0.07 }, yaw: Math.atan2(f.tx, f.tz), thin: true });
        furnish('poster case', sP - 0.095, sP + 0.095, depth[0], depth[1], PY, PY + 2.1);
      }
      // countdown display hanging under the roof, facing the track(s)
      {
        const uvq = signAtlas.ledUV;
        const lat = isl ? 0 : U(0.95);
        const yA = ROOF - 0.46, yB = ROOF - 0.24;
        const f = L.P(sc, 0, {});
        const mt = new THREE.Matrix4().makeRotationY(Math.atan2(f.tx, f.tz));
        const o = at(sc, lat, 0);
        mt.setPosition(o[0], 0, o[2]);
        B.cast.transform(mt);
        B.cast.color(col(0.1, 0.1, 0.11)).set('aMat', [0.45, 0.6, 0, 2]);
        B.cast.box(-0.05, yA - 0.03, -0.5, 0.05, yB + 0.03, 0.5);
        B.cast.transform(null);
        B.flat.transform(mt);
        B.flat.color(col(0.1, 0.1, 0.11)).set('aMat', [0.45, 0.6, 0, 2]);
        B.flat.box(-0.012, yB + 0.03, -0.32, 0.012, ROOF, -0.3);
        B.flat.box(-0.012, yB + 0.03, 0.3, 0.012, ROOF, 0.32);
        B.flat.transform(null);
        furnish('countdown display', sc - 0.5, sc + 0.5, lat - 0.06, lat + 0.06, yA - 0.03, ROOF);
        const ld = latDir(f);
        for (const ns of isl ? [1, -1] : [-sg]) {
          const lf = lat + ns * 0.052;
          const n = [ld[0] * ns, 0, ld[2] * ns];
          // text runs along ns * t for a viewer facing the display
          const sa = sc - ns * 0.44, sb = sc + ns * 0.44;
          B.signs.quadN(at(sa, lf, yA), at(sb, lf, yA), at(sb, lf, yB), at(sa, lf, yB), n, n, n, n, [[uvq[0], uvq[1]], [uvq[2], uvq[1]], [uvq[2], uvq[3]], [uvq[0], uvq[3]]]);
        }
      }
      const fc = L.P(sc, 0, {});
      colliders.push({ c: { x: at(sc, spine, 0)[0], y: PY + 1.2, z: at(sc, spine, 0)[2] }, h: { x: 0.05, y: 1.1, z: SHELTER_L / 2 }, yaw: Math.atan2(fc.tx, fc.tz), thin: true });
      // benches (perforated steel): island back-to-back either side of the screen; side: in front
      const benchSides = isl ? [-1, 1] : [sg > 0 ? -1 : 1];
      for (const bs of benchSides) {
        for (const [a, b] of [[posts[0] + 0.3, posts[1] - 0.3], [posts[2] + 0.3, posts[3] - 0.3]]) {
          const u0 = spine + bs * 0.08, u1 = spine + bs * 0.5;
          B.cast.color(col(0.34, 0.36, 0.37)).set('aMat', [0.45, 0.85, 0, 2]);
          const fr2 = [frameS(a, 1), frameS(b, 1)];
          const lo2 = Math.min(u0, u1), hi2 = Math.max(u0, u1);
          sweep(B.cast, fr2, () => [[lo2, PY + 0.4], [lo2, PY + 0.45], [hi2, PY + 0.45], [hi2, PY + 0.4]]);
          // backrest
          const ub = spine + bs * 0.1;
          sweep(B.cast, fr2, () => [[ub - 0.02, PY + 0.5], [ub - 0.02, PY + 0.88], [ub + 0.02, PY + 0.88], [ub + 0.02, PY + 0.5]]);
          B.flat.color(col(0.34, 0.36, 0.37)).set('aMat', [0.45, 0.85, 0, 2]);
          for (const s of [a + 0.15, b - 0.15]) B.flat.cyl(at(s, (u0 + u1) / 2, PY), at(s, (u0 + u1) / 2, PY + 0.4), 0.025, 6, false);
        }
      }
      // map board (+ side of the screen) and timetable (- side), framed
      const mapUV = signAtlas.mapUV(lineIndex);
      const ttUV = signAtlas.panelUV(2);
      for (const [o, uvq, w, h] of [[0.03, mapUV, 1.0, 1.0], [-0.03, ttUV, 0.55, 0.96]]) {
        const s0 = posts[2] + 0.35, s1 = s0 + w;
        const y0 = PY + 0.95, y1 = y0 + h;
        const f = L.P((s0 + s1) / 2, 0, {});
        const dir = o > 0 ? 1 : -1;
        const n = [-f.tz * dir, 0, f.tx * dir];
        const u = spine + o;
        const q = dir > 0 ? [s0, s1] : [s1, s0];
        B.signs.quadN(at(q[0], u, y0), at(q[1], u, y0), at(q[1], u, y1), at(q[0], u, y1), n, n, n, n, [[uvq[0], uvq[1]], [uvq[2], uvq[1]], [uvq[2], uvq[3]], [uvq[0], uvq[3]]]);
      }
    }

    // ---------------------------------------------------------------- validator
    // validator at the entrance end
    {
      // (layout: at the junction end of the platform, where passengers come on)
      const es = lay && st.dir < 0 ? -1 : 1;
      let s = es > 0 ? st.s0 + (lay ? RAMP_L + 2.0 : 3.2) : st.s1 - (lay ? RAMP_L + 2.0 : 3.2);
      const lat = st.kind === 'island' ? 0.0 : (lay ? st.sideLat : st.terminal ? -1 : 1) * (st.edge + st.w - 0.6);
      // (clear of the shelter and its signs: stepped toward the platform end while it would overlap)
      for (let k = 0; k < 8 && !furnFree(s - 0.3, s + 0.3, lat - 0.25, lat + 0.25, PY, PY + 1.3); k++) s -= es * 0.5;
      furnish('validator', s - 0.15, s + 0.15, lat - 0.15, lat + 0.15, PY, PY + 1.25);
      const f = L.P(s, 0, {});
      const m = new THREE.Matrix4().makeRotationY(Math.atan2(es * f.tx, es * f.tz));
      const p = at(s, lat, PY);
      m.setPosition(p[0], p[1], p[2]);
      B.cast.transform(m);
      B.cast.color(col(0.18, 0.2, 0.2)).set('aMat', [0.4, 0.7, 0, 2]);
      B.cast.box(-0.15, 0, -0.12, 0.15, 1.25, 0.12);
      B.cast.transform(null);
      B.flat.transform(m);
      B.flat.color(col(0.2, 0.75, 0.45)).set('aMat', [0.3, 0, 2.5, 0]);
      B.flat.box(-0.1, 1.05, -0.125, 0.1, 1.17, -0.121);
      B.flat.transform(null);
      const pu = signAtlas.panelUV(0);
      const n = [-f.tx * es, 0, -f.tz * es];
      const Q = (du, y) => at(s - es * 0.123, lat + es * du, PY + y);
      B.signs.quadN(Q(-0.11, 0.62), Q(0.11, 0.62), Q(0.11, 0.98), Q(-0.11, 0.98), n, n, n, n, [[pu[0], pu[1]], [pu[2], pu[1]], [pu[2], pu[3]], [pu[0], pu[3]]]);
    }
    furnOverlap(furn, st);
  }
  return { colliders, tris };
}
