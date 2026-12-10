import * as THREE from 'three';
import { LRV, EDGE_GAP } from './corridors.js';
import { RAIL_TOP } from './lines.js';
import { col, sweep, samples } from './track.js';

// Surface stops: low platforms (island in the narrow fallback, side platforms where layout widens
// the median) with granite coping, yellow tactile strip, concrete pavers, 1:12 ramps at the ends
// with railings, a glass shelter (roof canopy with name boards on the fascia, LED strip, glass
// screen, perforated-steel benches), name totems with the line roundel at both ends, a map board,
// a timetable, a validator. Original designs only (green band + generic tram roundel).
// Layout corridors (stop kind 'layout'): layout builds the platform itself (concrete, coping,
// tactile strip); transit adds the furniture on it: back-edge railing, shelter, totems, validator.

export const PLAT_Y = 0.47; // platform top above the street (0.27 above the rail head)
const COPING = 0.16, TACTILE = 0.46; // granite edge, then the detectable warning strip
const SHELTER_L = 8.4, ROOF_Y = PLAT_Y + 2.62;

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
  if (st.kind === 'layout') return st.y;
  if (s >= st.s0 && s <= st.s1) return PLAT_Y;
  if (s < st.s0) return RAIL_TOP + (PLAT_Y - RAIL_TOP) * Math.max(0, (s - st.r0) / (st.s0 - st.r0));
  if (st.r1 <= st.s1) return PLAT_Y;
  return RAIL_TOP + (PLAT_Y - RAIL_TOP) * Math.max(0, (st.r1 - s) / (st.r1 - st.s1));
}

export function buildStops(ctx, L, M, B, signAtlas, lineIndex, nameIndex) {
  const colliders = [];
  const tris = []; // collider trimesh soup [{ p: [...], i: [...] }]
  const paver = col(0.62, 0.61, 0.58), coping = col(0.8, 0.79, 0.76), tactile = col(0.86, 0.7, 0.1), face = col(0.6, 0.59, 0.56);
  const paint = col(0.2, 0.27, 0.23), steel = col(0.62, 0.63, 0.63);
  const at = (s, lat, y) => {
    const f = L.P(s, 0, {});
    return [f.x - f.tz * lat, y, f.z + f.tx * lat];
  };
  const frameS = (s, sign = 1) => {
    const f = L.P(s, 0, {});
    return { x: f.x, y: 0, z: f.z, nx: -f.tz * sign, nz: f.tx * sign, s, tx: f.tx, tz: f.tz };
  };

  for (const st of L.stops) {
    const lay = st.kind === 'layout';
    const PY = lay ? st.y : PLAT_Y, ROOF = PY + (ROOF_Y - PLAT_Y);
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
        return [[a, -0.03], [a, y - 0.025], [a + 0.025, y], [a + COPING, y], [a + COPING + TACTILE, y], [b - 0.3, y], [b - 0.3, y], [b - 0.02, y], [b, y - 0.02], [b, -0.03]];
      };
      const frames = ss.map((s) => frameS(s, pc.island ? 1 : pc.sign));
      const P = ss.map((s) => prof(s));
      const segs = (want) => (k) => {
        // 0 track face, 1 bevel, 2 coping, 3 tactile, 4 pavers, 5 tactile|back strip, 6 coping|pavers, 7 bevel, 8 back face
        const kind = pc.island ? ['face', 'cope', 'cope', 'tact', 'pave', 'tact', 'cope', 'cope', 'face'][k] : ['face', 'cope', 'cope', 'tact', 'pave', 'pave', 'pave', 'cope', 'face'][k];
        if (kind !== want) return false;
        if (want === 'face') B.concrete.color(face);
        if (want === 'cope') B.granite.color(coping);
        if (want === 'pave') B.granite.color(paver);
        if (want === 'tact') B.flat.color(tactile).set('aMat', [0.7, 0, 0, 3]);
        return true;
      };
      if (!lay) {
      sweep(B.concrete, frames, (i) => P[i], { seg: segs('face'), uvS: 0.5, uvV: 0.5 });
      sweep(B.granite, frames, (i) => P[i], { seg: segs('cope'), uvS: 1.5, uvV: 1.5 });
      sweep(B.granite, frames, (i) => P[i], { seg: segs('pave'), uvS: 0.9, uvV: 0.9 });
      sweep(B.flat, frames, (i) => P[i], { seg: segs('tact'), uvS: 1, uvV: 1 });
      // end faces (ramp toes are flush with the crossing; the terminal's far end is a wall)
      for (const [s, dir] of [[st.r0, -1], [st.r1, 1]]) {
        const f = frameS(s, pc.island ? 1 : pc.sign);
        const pr = prof(s);
        const y = topY(st, s);
        if (y < RAIL_TOP + 0.02) continue;
        const u0 = pr[0][0], u1 = pr[pr.length - 1][0];
        const Q = (u, v) => [f.x + f.nx * u, v, f.z + f.nz * u];
        B.concrete.color(face);
        B.concrete.quadN(Q(u0, -0.03), Q(u1, -0.03), Q(u1, y), Q(u0, y), [f.tx * dir, 0, f.tz * dir]);
      }
      // collider: prism over the top surface (top every 1 m, walls down to the street)
      {
        const p = [], idx = [];
        for (const [i, s] of ss.entries()) {
          const pr = prof(s), f = frames[i];
          const u0 = pr[0][0], u1 = pr[pr.length - 1][0], y = topY(st, s);
          for (const [u, v] of [[u0, -0.05], [u0, y], [u1, y], [u1, -0.05]]) p.push(f.x + f.nx * u, v, f.z + f.nz * u);
        }
        const n = ss.length;
        for (let i = 0; i < n - 1; i++) {
          const a = i * 4, b = (i + 1) * 4;
          for (let k = 0; k < 3; k++) idx.push(a + k, b + k, a + k + 1, a + k + 1, b + k, b + k + 1);
        }
        idx.push(0, 1, 2, 0, 2, 3, (n - 1) * 4, (n - 1) * 4 + 2, (n - 1) * 4 + 1, (n - 1) * 4, (n - 1) * 4 + 3, (n - 1) * 4 + 2);
        tris.push({ p, idx });
      }
      } // (layout platforms: built by layout)

      // railings: island -> both ramp edges (+2 m onto the level); side -> the back edge (traffic side)
      const rail = (lat, a, b) => {
        const step = 1.25;
        const n = Math.max(1, Math.round((b - a) / step));
        const pts = [];
        for (let k = 0; k <= n; k++) {
          const s = a + ((b - a) * k) / n;
          pts.push({ s, lat: typeof lat === 'function' ? lat(s) : lat, y: topY(st, s) });
        }
        B.cast.color(paint).set('aMat', [0.5, 0.55, 0, 2]);
        for (const q of pts) B.cast.cyl(at(q.s, q.lat, q.y), at(q.s, q.lat, q.y + 1.0), 0.022, 6, false);
        for (let k = 0; k < pts.length - 1; k++) {
          const q0 = pts[k], q1 = pts[k + 1];
          B.cast.cyl(at(q0.s, q0.lat, q0.y + 1.0), at(q1.s, q1.lat, q1.y + 1.0), 0.026, 6, false);
          B.cast.cyl(at(q0.s, q0.lat, q0.y + 0.5), at(q1.s, q1.lat, q1.y + 0.5), 0.012, 5, false);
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
          B.cast.color(paint).set('aMat', [0.5, 0.55, 0, 2]);
          for (const lat of [-h, 0, h]) B.cast.cyl(at(s, lat, PLAT_Y), at(s, lat, PLAT_Y + 1), 0.022, 6, false);
          B.cast.cyl(at(s, -h, PLAT_Y + 1), at(s, h, PLAT_Y + 1), 0.026, 6, false);
          B.cast.cyl(at(s, -h, PLAT_Y + 0.5), at(s, h, PLAT_Y + 0.5), 0.012, 5, false);
        }
      } else {
        rail(pc.sign * (pc.edge + pc.w - 0.12), st.r0 + 0.3, st.r1 - 0.3);
      }
    }

    // ---------------------------------------------------------------- shelter
    const isl = st.kind === 'island';
    const side = isl ? [0] : lay ? [st.sideLat] : st.terminal ? [-1] : [1, -1];
    for (const sg of side) {
      // shelter frame in local coordinates: u lateral (outward for side platforms), s along
      const U = (u) => (isl ? u : sg * (st.edge + st.w - 0.45 - u)); // side: u measured from the back toward the track
      const sc = st.c;
      const posts = [-SHELTER_L / 2, -SHELTER_L / 6, SHELTER_L / 6, SHELTER_L / 2].map((d) => sc + d);
      const roofW = isl ? Math.min(2.3, st.w - 0.2) : 2.1;
      const spine = isl ? 0 : U(0); // glass screen line
      B.cast.color(col(0.2, 0.22, 0.22)).set('aMat', [0.42, 0.75, 0, 2]);
      for (const s of posts) {
        const p0 = at(s, spine, PY), p1 = at(s, spine, ROOF);
        B.cast.cyl(p0, p1, 0.055, 8);
      }
      // roof: slab + fascia + gutter, slight overhang
      const r0 = sc - SHELTER_L / 2 - 0.25, r1 = sc + SHELTER_L / 2 + 0.25;
      const uA = isl ? -roofW / 2 : U(-0.15), uB = isl ? roofW / 2 : U(roofW - 0.15);
      const lo = Math.min(uA, uB), hi = Math.max(uA, uB);
      const ssR = [r0, r1];
      const fr = ssR.map((s) => frameS(s, 1));
      sweep(B.cast, fr, () => [[lo, ROOF], [lo, ROOF + 0.16], [hi, ROOF + 0.16], [hi, ROOF]], {
        seg: (k) => {
          if (k === 1) B.cast.color(col(0.55, 0.57, 0.57)).set('aMat', [0.5, 0.6, 0, 2]);
          else B.cast.color(col(0.12, 0.42, 0.24)).set('aMat', [0.45, 0.3, 0, 0]);
        },
      });
      // soffit (light panel) with an LED strip along each long edge
      B.flat.color(col(0.85, 0.85, 0.82)).set('aMat', [0.6, 0, 0, 0]);
      sweep(B.flat, fr, () => [[hi, ROOF], [lo, ROOF]]);
      B.flat.color(col(1.0, 0.92, 0.78)).set('aMat', [0.3, 0, 4.0, 4]);
      for (const u of [lo + 0.12, hi - 0.12]) sweep(B.flat, fr, () => [[u + 0.03, ROOF - 0.012], [u - 0.03, ROOF - 0.012]]);
      // end caps of the roof
      for (const [s, dir] of [[r0, -1], [r1, 1]]) {
        const f = frameS(s, 1);
        const Q = (u, v) => [f.x + f.nx * u, v, f.z + f.nz * u];
        B.cast.color(col(0.12, 0.42, 0.24)).set('aMat', [0.45, 0.3, 0, 0]);
        B.cast.quadN(Q(lo, ROOF), Q(hi, ROOF), Q(hi, ROOF + 0.16), Q(lo, ROOF + 0.16), [f.tx * dir, 0, f.tz * dir]);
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
        B.cast.color(col(0.2, 0.22, 0.22)).set('aMat', [0.42, 0.75, 0, 2]);
        for (const s of [sA + 0.3, sB - 0.3]) B.cast.cyl(at(s, u - out * 0.03, yB), at(s, u - out * 0.03, ROOF), 0.012, 5, false);
      }
      // glass screen between the posts
      for (let k = 0; k < posts.length - 1; k++) {
        const a = posts[k] + 0.07, b = posts[k + 1] - 0.07;
        const f = L.P((a + b) / 2, 0, {});
        const n = [-f.tz, 0, f.tx];
        B.glass.quadN(at(a, spine, PY + 0.12), at(b, spine, PY + 0.12), at(b, spine, ROOF - 0.08), at(a, spine, ROOF - 0.08), n);
        B.glass.quadN(at(b, spine, PY + 0.12), at(a, spine, PY + 0.12), at(a, spine, ROOF - 0.08), at(b, spine, ROOF - 0.08), [-n[0], 0, -n[2]]);
        // frosted band (manifestation) so the glass reads
        B.flat.color(col(0.92, 0.93, 0.92)).set('aMat', [0.5, 0, 0, 0]);
        for (const o of [-0.004, 0.004]) {
          B.flat.quadN(at(a, spine + o, PY + 1.42), at(b, spine + o, PY + 1.42), at(b, spine + o, PY + 1.5), at(a, spine + o, PY + 1.5), o > 0 ? n : [-n[0], 0, -n[2]]);
        }
      }
      // post feet: base plates with bolt caps
      B.cast.color(col(0.2, 0.22, 0.22)).set('aMat', [0.5, 0.7, 0, 2]);
      for (const s of posts) {
        const p = at(s, spine, PY);
        B.cast.box(p[0] - 0.13, PY, p[2] - 0.13, p[0] + 0.13, PY + 0.02, p[2] + 0.13, { skip: '-y' });
      }
      // ends of the shelter: a glass end screen at the start, a backlit poster case at the far end
      const depth = isl ? [-0.9, 0.9] : [U(0.05), U(1.2)];
      const latDir = (f) => [-f.tz, 0, f.tx];
      {
        const s = posts[0] + 0.06;
        const f = L.P(s, 0, {});
        const n = [f.tx, 0, f.tz];
        B.glass.quadN(at(s, depth[0], PY + 0.12), at(s, depth[1], PY + 0.12), at(s, depth[1], ROOF - 0.08), at(s, depth[0], ROOF - 0.08), n);
        B.glass.quadN(at(s, depth[1], PY + 0.12), at(s, depth[0], PY + 0.12), at(s, depth[0], ROOF - 0.08), at(s, depth[1], ROOF - 0.08), [-n[0], 0, -n[2]]);
        B.cast.color(col(0.2, 0.22, 0.22)).set('aMat', [0.42, 0.75, 0, 2]);
        B.cast.cyl(at(s, depth[0], PY + 0.12), at(s, depth[1], PY + 0.12), 0.025, 6, false); // bottom rail
        B.cast.cyl(at(s, depth[0], ROOF - 0.06), at(s, depth[1], ROOF - 0.06), 0.025, 6, false); // top rail
        const outer = isl ? null : depth[1];
        if (outer != null) B.cast.cyl(at(s, outer, PY), at(s, outer, ROOF), 0.04, 8); // front post
      }
      {
        const sP = posts[3] - 0.08;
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
        for (const dir of [-1, 1]) {
          const sF = sP + dir * 0.0725;
          const n = [f.tx * dir, 0, f.tz * dir];
          // viewer looking along -dir * t: +lat is on the right when dir < 0
          const l0 = dir < 0 ? la : lb, l1 = dir < 0 ? lb : la;
          B.signs.quadN(at(sF, l0, y0), at(sF, l1, y0), at(sF, l1, y1), at(sF, l0, y1), n, n, n, n, [[uvq[0], uvq[1]], [uvq[2], uvq[1]], [uvq[2], uvq[3]], [uvq[0], uvq[3]]]);
        }
        colliders.push({ c: { x: at(sP, (la + lb) / 2, 0)[0], y: PY + 1.05, z: at(sP, (la + lb) / 2, 0)[2] }, h: { x: (lb - la) / 2 + 0.08, y: 1.0, z: 0.07 }, yaw: Math.atan2(f.tx, f.tz), thin: true });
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
        B.cast.box(-0.012, yB + 0.03, -0.32, 0.012, ROOF, -0.3);
        B.cast.box(-0.012, yB + 0.03, 0.3, 0.012, ROOF, 0.32);
        B.cast.transform(null);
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
          for (const s of [a + 0.15, b - 0.15]) B.cast.cyl(at(s, (u0 + u1) / 2, PY), at(s, (u0 + u1) / 2, PY + 0.4), 0.025, 6, false);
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

    // ---------------------------------------------------------------- totems + validator
    const roundelUV = (() => {
      const q = signAtlas.nameUV(nameIndex(st.name));
      const vh = q[3] - q[1];
      return [q[0] + (20 / 1024) * (q[2] - q[0]), q[1] + vh * (18 / 128), q[0] + (112 / 1024) * (q[2] - q[0]), q[1] + vh * (110 / 128)];
    })();
    const totemAt = [st.s0 + 1.3];
    if (!st.terminal || lay) totemAt.push(st.s1 - 1.3);
    for (const s of totemAt) {
      const lat = st.kind === 'island' ? 0 : (lay ? st.sideLat : st.terminal ? -1 : 1) * (st.edge + st.w - 0.5);
      const f = L.P(s, 0, {});
      B.cast.color(col(0.14, 0.16, 0.16)).set('aMat', [0.45, 0.7, 0, 2]);
      B.cast.cyl(at(s, lat, PY), at(s, lat, PY + 3.0), 0.05, 8);
      // roundel panel (both faces along the street) and name board under it
      for (const dir of [-1, 1]) {
        const n = [f.tx * dir, 0, f.tz * dir];
        const ds = dir * 0.06;
        const R = 0.34;
        const P0 = (du, y) => {
          const p = at(s + ds, lat + du, y);
          return p;
        };
        // seen from +s the panel's left edge is at +lat (and the other way round)
        const ua = dir > 0 ? R : -R, ub = -ua;
        B.signs.quadN(P0(ua, PY + 2.62 - R), P0(ub, PY + 2.62 - R), P0(ub, PY + 2.62 + R), P0(ua, PY + 2.62 + R), n, n, n, n, [[roundelUV[0], roundelUV[1]], [roundelUV[2], roundelUV[1]], [roundelUV[2], roundelUV[3]], [roundelUV[0], roundelUV[3]]]);
        const q = signAtlas.nameUV(nameIndex(st.name));
        const W2 = 0.8, H2 = 0.2;
        const va = dir > 0 ? W2 : -W2, vb = -va;
        B.signs.quadN(P0(va, PY + 2.0), P0(vb, PY + 2.0), P0(vb, PY + 2.0 + H2), P0(va, PY + 2.0 + H2), n, n, n, n, [[q[0], q[1]], [q[2], q[1]], [q[2], q[3]], [q[0], q[3]]]);
      }
      // panel backs / frames
      B.cast.color(col(0.1, 0.36, 0.21)).set('aMat', [0.5, 0.3, 0, 0]);
      const fr = [frameS(s - 0.05, 1), frameS(s + 0.05, 1)];
      sweep(B.cast, fr, () => [[lat - 0.36, PY + 2.26], [lat - 0.36, PY + 2.98], [lat + 0.36, PY + 2.98], [lat + 0.36, PY + 2.26]]);
      sweep(B.cast, fr, () => [[lat - 0.82, PY + 1.98], [lat - 0.82, PY + 2.22], [lat + 0.82, PY + 2.22], [lat + 0.82, PY + 1.98]]);
      colliders.push({ c: { x: at(s, lat, 0)[0], y: PY + 1.5, z: at(s, lat, 0)[2] }, h: { x: 0.08, y: 1.5, z: 0.08 }, yaw: 0, thin: true });
    }
    // validator at the entrance end
    {
      // (layout: at the junction end of the platform, where passengers come on)
      const es = lay && st.dir < 0 ? -1 : 1;
      const s = es > 0 ? st.s0 + 3.2 : st.s1 - 3.2;
      const lat = st.kind === 'island' ? 0.0 : (lay ? st.sideLat : st.terminal ? -1 : 1) * (st.edge + st.w - 0.6);
      const f = L.P(s, 0, {});
      const m = new THREE.Matrix4().makeRotationY(Math.atan2(es * f.tx, es * f.tz));
      const p = at(s, lat, PY);
      m.setPosition(p[0], p[1], p[2]);
      B.cast.transform(m);
      B.cast.color(col(0.18, 0.2, 0.2)).set('aMat', [0.4, 0.7, 0, 2]);
      B.cast.box(-0.15, 0, -0.12, 0.15, 1.25, 0.12);
      B.cast.color(col(0.2, 0.75, 0.45)).set('aMat', [0.3, 0, 2.5, 0]);
      B.cast.box(-0.1, 1.05, -0.125, 0.1, 1.17, -0.121);
      B.cast.transform(null);
      const pu = signAtlas.panelUV(0);
      const n = [-f.tx * es, 0, -f.tz * es];
      const Q = (du, y) => at(s - es * 0.123, lat + es * du, PY + y);
      B.signs.quadN(Q(-0.11, 0.62), Q(0.11, 0.62), Q(0.11, 0.98), Q(-0.11, 0.98), n, n, n, n, [[pu[0], pu[1]], [pu[2], pu[1]], [pu[2], pu[3]], [pu[0], pu[3]]]);
    }
  }
  return { colliders, tris };
}
