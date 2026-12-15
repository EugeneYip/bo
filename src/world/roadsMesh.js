import * as THREE from 'three';
import { offsetPolylineMiter, slicePolyline, locate, lerpAt, cumLengths, polyArea, pointInPoly, polyBounds, maskLoops } from './geom.js';
import { curbHalf, sideWalkWidth, deckHeight, laneLayout, edgeFrame, laneBand, tramBump, offsetVar } from './roads.js';
import { TILE, DECAL, ARROW_W, ARROW_L } from './roadsConst.js';
import { RNG, hash2 } from '../core/rng.js';

// Street surface geometry. Everything is emitted into a Batcher that merges triangles per
// (material, chunk) so the whole city costs a few dozen draw calls, with per-chunk culling.
//
// Heights: road y = 0, sidewalk / block tops y = CURB (0.15), bridge decks follow deckHeight().

export const CURB = 0.15;
export const CROSSWALK_W = 3.2;
// two crosswalks on one link need at least this much road between them, else only one is marked
const CROSSWALK_GAP = 5;
// junction boxes at least this big (radius, m) carry tyre-wear bands along their movements
const BOX_WEAR_RADIUS = 18;
export const CURB_TOP_W = 0.2, CURB_BEVEL = 0.02, GUTTER_W = 0.5;
// tram reservation: the track bed sits just above the street between its curbs, so the rails run on
// at grade through every junction; platforms stand at curb height, their edge 12 cm from a car body
export const TRAM_BED_Y = 0.04, TRAM_TRACK_OFF = 1.75, TRAM_PLATFORM_PIN = 0.35;
// half the swept width of a car about its track centre (2.65 m car + margin): the open gap in the bed-end curbs
export const TRAM_ENVELOPE = 1.35;
const COLORED = new Set(['curb', 'gutter', 'wall', 'timber']);
export const BRICK_DISTRICTS = new Set(['backbay', 'beaconhill', 'northend', 'charlestown', 'govcenter', 'downtown', 'theatre', 'southend']);

// ---------------------------------------------------------------------------------------------
export class Batcher {
  constructor(chunk = 600) {
    this.chunk = chunk;
    this.buckets = new Map();
  }
  get(matKey, x, z, layout = 'std') {
    const cx = Math.floor(x / this.chunk), cz = Math.floor(z / this.chunk);
    const key = `${matKey}|${cx},${cz}`;
    let b = this.buckets.get(key);
    if (!b) {
      b = { matKey, cx, cz, layout, pos: [], nor: [], uv: [], idx: [], lane: layout === 'lane' ? [] : null, mark: layout === 'mark' ? [] : null, col: layout === 'mark' || layout === 'decal' || COLORED.has(matKey.split(':')[0]) ? [] : null };
      this.buckets.set(key, b);
    }
    return b;
  }
  build(materials, { castShadow = new Set(), renderOrder = {} } = {}) {
    const meshes = [];
    for (const b of this.buckets.values()) {
      if (!b.idx.length) continue;
      const g = new THREE.BufferGeometry();
      g.setAttribute('position', new THREE.Float32BufferAttribute(b.pos, 3));
      g.setAttribute('normal', new THREE.Float32BufferAttribute(b.nor, 3));
      g.setAttribute('uv', new THREE.Float32BufferAttribute(b.uv, 2));
      if (b.lane) g.setAttribute('aLane', new THREE.Float32BufferAttribute(b.lane, 3));
      if (b.mark) g.setAttribute('aMark', new THREE.Float32BufferAttribute(b.mark, 4));
      if (b.col) g.setAttribute('color', new THREE.Float32BufferAttribute(b.col, 4));
      const n = b.pos.length / 3;
      g.setIndex(n > 65535 ? new THREE.Uint32BufferAttribute(b.idx, 1) : new THREE.Uint16BufferAttribute(b.idx, 1));
      g.computeBoundingSphere();
      g.computeBoundingBox();
      const mat = materials[b.matKey.split(':')[0]];
      const mesh = new THREE.Mesh(g, mat);
      mesh.receiveShadow = true;
      mesh.castShadow = castShadow.has(b.matKey.split(':')[0]);
      mesh.matrixAutoUpdate = false;
      mesh.updateMatrix();
      mesh.renderOrder = renderOrder[b.matKey.split(':')[0]] || 0;
      mesh.userData.chunk = { cx: b.cx, cz: b.cz };
      mesh.name = `layout:${b.matKey}:${b.cx},${b.cz}`;
      meshes.push(mesh);
    }
    this.buckets.clear();
    return meshes;
  }
}

/** Push a vertex; returns its index. */
function vtx(b, x, y, z, nx, ny, nz, u, v) {
  b.pos.push(x, y, z);
  b.nor.push(nx, ny, nz);
  b.uv.push(u, v);
  return b.pos.length / 3 - 1;
}
/** Triangle with automatic up-facing (for horizontal surfaces). */
function triUp(b, i0, i1, i2) {
  const p = b.pos;
  const ax = p[i1 * 3] - p[i0 * 3], az = p[i1 * 3 + 2] - p[i0 * 3 + 2];
  const bx = p[i2 * 3] - p[i0 * 3], bz = p[i2 * 3 + 2] - p[i0 * 3 + 2];
  // y component of (a x b) = az*bx - ax*bz ; positive => counter-clockwise seen from above (+y normal)
  if (az * bx - ax * bz >= 0) b.idx.push(i0, i1, i2);
  else b.idx.push(i0, i2, i1);
}

/** Flat polygon (with optional holes) at height y (number or fn(x,z)). uvFn(x,z) -> [u,v]. */
export function addPoly(b, outer, holes, y, uvFn, extra) {
  if (outer.length < 3) return;
  const area = polyArea(outer);
  if (Math.abs(area) < 0.02) return;
  const c2 = outer.map((p) => new THREE.Vector2(p.x, p.z));
  const h2 = (holes || []).map((h) => h.map((p) => new THREE.Vector2(p.x, p.z)));
  let tris;
  try {
    tris = THREE.ShapeUtils.triangulateShape(c2, h2);
  } catch {
    return;
  }
  const all = [...outer, ...(holes || []).flat()];
  const base = b.pos.length / 3;
  for (const p of all) {
    const yy = typeof y === 'function' ? y(p.x, p.z) : y;
    const [u, v] = uvFn(p.x, p.z);
    vtx(b, p.x, yy, p.z, 0, 1, 0, u, v);
    if (b.lane) b.lane.push(0, 0, 0);
    if (b.col) b.col.push(...(extra?.col || [1, 1, 1, 1]));
  }
  for (const t of tris) triUp(b, base + t[0], base + t[1], base + t[2]);
}

/** Vertical wall along a polyline. yTop/yBot numbers or arrays. facing: +1 = normal to the right of travel. */
export function addWall(b, pts, yTop, yBot, facing = 1, uScale = 1, vScale = 1) {
  if (pts.length < 2) return;
  let s = 0;
  for (let i = 1; i < pts.length; i++) {
    const a = pts[i - 1], c = pts[i];
    const dx = c.x - a.x, dz = c.z - a.z;
    const L = Math.hypot(dx, dz);
    if (L < 1e-4) continue;
    const nx = (-dz / L) * facing, nz = (dx / L) * facing;
    const ta = Array.isArray(yTop) ? yTop[i - 1] : yTop, tc = Array.isArray(yTop) ? yTop[i] : yTop;
    const ba = Array.isArray(yBot) ? yBot[i - 1] : yBot, bc = Array.isArray(yBot) ? yBot[i] : yBot;
    const i0 = vtx(b, a.x, ba, a.z, nx, 0, nz, s * uScale, ba * vScale);
    const i1 = vtx(b, c.x, bc, c.z, nx, 0, nz, (s + L) * uScale, bc * vScale);
    const i2 = vtx(b, c.x, tc, c.z, nx, 0, nz, (s + L) * uScale, tc * vScale);
    const i3 = vtx(b, a.x, ta, a.z, nx, 0, nz, s * uScale, ta * vScale);
    if (b.col) for (let k = 0; k < 4; k++) b.col.push(1, 1, 1, 1);
    // winding so the front face normal points along (nx, nz)
    if (facing > 0) b.idx.push(i0, i1, i2, i0, i2, i3);
    else b.idx.push(i0, i2, i1, i0, i3, i2);
  }
}

/** Quad strip between rows (arrays of equal length) of {x,y,z,u,v}. */
function addRows(b, rows, laneRows) {
  const base = b.pos.length / 3;
  const W = rows[0].length;
  rows.forEach((row, r) =>
    row.forEach((p, k) => {
      vtx(b, p.x, p.y, p.z, 0, 1, 0, p.u, p.v);
      if (b.lane) b.lane.push(...(laneRows ? laneRows[r][k] : [0, 0, 0]));
      if (b.col) b.col.push(...(p.c || [1, 1, 1, 1]));
    }),
  );
  for (let r = 1; r < rows.length; r++) {
    for (let k = 1; k < W; k++) {
      const a = base + (r - 1) * W + k - 1, c = base + (r - 1) * W + k;
      const d = base + r * W + k - 1, e = base + r * W + k;
      triUp(b, a, c, e);
      triUp(b, a, e, d);
    }
  }
}

// ---------------------------------------------------------------------------------------------

/** Centreline slice of an edge; bridge decks are resampled so the ramp profile stays smooth. */
export function sliceE(e, a, b, step = 6) {
  const pts = slicePolyline(e.pts, e.cum, a, b);
  if (!e.bridge || !e.bridge.deck) return pts;
  const out = [pts[0]];
  for (let i = 1; i < pts.length; i++) {
    const p = pts[i - 1], q = pts[i];
    const n = Math.max(1, Math.ceil(Math.hypot(q.x - p.x, q.z - p.z) / step));
    for (let k = 1; k <= n; k++) out.push({ x: p.x + ((q.x - p.x) * k) / n, z: p.z + ((q.z - p.z) * k) / n });
  }
  return out;
}

export function sidewalkMaterialAt(districtAt, x, z, e) {
  if (e && e.verge && !e.swL && !e.swR) return 'grass';
  const d = districtAt(x, z);
  return d && BRICK_DISTRICTS.has(d.id) ? 'brick' : 'concrete';
}

/** Decide crosswalks + ramps for every edge end (stored on edges as cwA / cwB). */
export function planCrosswalks(g) {
  // the crosswalk an edge end may carry at its node (0: none allowed there)
  const allowed = (e, n) => {
    if (!n.crosswalk || e.bridge || e.type === 'highway' || (e.type === 'lane' && !n.signal)) return 0;
    // need sidewalks on both sides to land on
    if (sideWalkWidth(e, 1) < 1 || sideWalkWidth(e, -1) < 1) return 0;
    // no crosswalk over a median closed to a right-in / right-out side road (roads.js)
    if (e.median > 0 && n.inc.some((it) => g.edges[it.edge].rightInOut)) return 0;
    return e.type === 'lane' ? 2.6 : n.signal && (e.type === 'avenue' || e.type === 'boulevard') ? 4.0 : CROSSWALK_W;
  };
  const span = (e) => e.length - e.setA - e.setB;
  for (const e of g.edges) {
    const len = span(e);
    for (const end of ['A', 'B']) e[`cw${end}`] = len > CROSSWALK_W * 2 + 4 ? allowed(e, g.nodes[end === 'A' ? e.a : e.b]) : 0;
  }
  // a short link between two boxes carries one crosswalk, not two back to back (less than CROSSWALK_GAP
  // of road between them): the one that is the far side of a crossing already marked on the leg straight
  // across its node stays (else the signal's). With room between them both stay: each pair of curb
  // ramps keeps its crossing (the staggered T pairs of Cambridgeport).
  const across = (n, it) => n.inc.find((o) => o !== it && o.edge !== it.edge && o.d.x * it.d.x + o.d.z * it.d.z < -0.94);
  const farOf = (e, end) => {
    const n = g.nodes[end === 'A' ? e.a : e.b];
    const it = n.inc.find((o) => o.edge === e.id && o.out === (end === 'A' ? 1 : -1));
    const o = it && across(n, it);
    return o ? g.edges[o.edge][o.out === 1 ? 'cwA' : 'cwB'] : 0;
  };
  for (const e of g.edges) {
    if (!e.cwA || !e.cwB || e.a === e.b || span(e) >= e.cwA + e.cwB + CROSSWALK_GAP) continue;
    const kA = (farOf(e, 'A') ? 2 : 0) + (g.nodes[e.a].signal ? 1 : 0), kB = (farOf(e, 'B') ? 2 : 0) + (g.nodes[e.b].signal ? 1 : 0);
    if (kA >= kB) e.cwB = 0;
    else e.cwA = 0;
  }
  // far-side crosswalks: where a crossing is marked on one leg, the leg straight across the box gets one
  // too, on a short link as well while it fits (one per link, never back to back)
  // A link too short for one (a stub between two boxes that read as one junction) passes the far side
  // on to the leg straight across the next box.
  for (const n0 of g.nodes) {
    if (!n0.crosswalk || n0.inc.length < 3) continue;
    for (const it0 of n0.inc) {
      const o = across(n0, it0);
      if (!o || !g.edges[o.edge][o.out === 1 ? 'cwA' : 'cwB']) continue;
      let n = n0, it = it0;
      for (let hop = 0; hop < 3 && it; hop++) {
        const e = g.edges[it.edge], end = it.out === 1 ? 'A' : 'B', other = end === 'A' ? 'B' : 'A';
        if (e[`cw${end}`] || e.a === e.b || e.bridge) break;
        const cw = allowed(e, n), len = span(e), cwO = e[`cw${other}`];
        if (cw && len >= cw + 2) {
          if (!cwO || len >= cw + cwO + CROSSWALK_GAP) e[`cw${end}`] = cw;
          break;
        }
        if (len >= 6 || cwO) break;
        // on through the stub to the next box
        n = g.nodes[end === 'A' ? e.b : e.a];
        if (!n.crosswalk || n.inc.length < 3) break;
        const back = n.inc.find((q) => q.edge === e.id && q.out === (end === 'A' ? -1 : 1));
        it = back && across(n, back);
      }
    }
  }
}

// junction islands: boxes at least ISLAND_BOX m2 in area; islands at least ISLAND_MIN m2, ISLAND_LANE m
// clear of every movement's lane, ISLAND_RIM m back from the road ends (crosswalks), ISLAND_CURB m (a
// lane's width) off any curb of the rim, and no narrower than twice ISLAND_ROUND (their convex corners
// come out rounded to it); worked on an ISLAND_H grid
const ISLAND_BOX = 900, ISLAND_MIN = 10, ISLAND_LANE = 1, ISLAND_RIM = 2.5, ISLAND_CURB = 3.5, ISLAND_ROUND = 1.2, ISLAND_H = 0.4;

/**
 * Raised islands for the big junction boxes. Several wide roads meeting at a skew leave asphalt no
 * movement uses (the middle of a five-way, the gore between two crossing turns), and a box of 2000 m2
 * reads as one bare plaza. Where such a space is roomy enough it becomes a curbed island, as at the
 * real squares. Free space is found on an ISLAND_H grid: inside the box, clear of the rim, of every
 * lane and of the tram path (with the bend transit rounds it to); then opened by ISLAND_ROUND so
 * slivers and spikes drop out. Returns [{ node, poly, area }], polys wound like block outlines.
 * Deterministic (pure geometry).
 */
export function planIslands(g) {
  // lanes by 64 m cell of their bounds (a box can overlap a neighbor's box or a passing carriageway)
  const laneBB = [], cellOf = new Map(), CS = 64;
  for (let li = 0; li < g.lanes.length; li++) {
    const lb = (laneBB[li] = polyBounds(g.lanes[li].pts));
    for (let cz = Math.floor(lb.minZ / CS); cz <= Math.floor(lb.maxZ / CS); cz++) {
      for (let cx = Math.floor(lb.minX / CS); cx <= Math.floor(lb.maxX / CS); cx++) {
        const key = cx * 65536 + cz;
        if (!cellOf.has(key)) cellOf.set(key, []);
        cellOf.get(key).push(li);
      }
    }
  }
  const out = [];
  const h = ISLAND_H;
  for (const n of g.nodes) {
    if (!n.poly || n.inc.length < 3 || Math.abs(polyArea(n.poly)) < ISLAND_BOX) continue;
    const edges = n.inc.map((it) => g.edges[it.edge]);
    if (edges.some((e) => e.bridge || e.foot || e.type === 'highway' || e.surface === 'cobble')) continue;
    // the tram path: straight through (or a gentle bend) only; transit rounds the bend at the node
    // with a fillet of up to 70 m radius, which bows off the centerline polyline: the clearance
    // grows by that bow
    const trams = n.inc.filter((it) => g.edges[it.edge].tram);
    if (trams.length === 1 || trams.length > 2) continue;
    let tramGap = 0;
    if (trams.length === 2) {
      const [a, b] = trams;
      const th = Math.PI - Math.acos(Math.max(-1, Math.min(1, a.d.x * b.d.x + a.d.z * b.d.z)));
      if (th > 0.8) continue;
      const seg = (it) => {
        const e = g.edges[it.edge], p = it.out === 1 ? e.pts : e.pts.slice().reverse();
        return Math.hypot(p[1].x - p[0].x, p[1].z - p[0].z);
      };
      const tn = Math.tan(th / 2) || 1e-6;
      const r0 = Math.min(70 * tn, seg(a) * 0.45, seg(b) * 0.45) / tn;
      tramGap = TRAM_TRACK_OFF + TRAM_ENVELOPE + 1 + r0 * (1 / Math.cos(th / 2) - 1);
    }
    const bb = polyBounds(n.poly);
    // the rim's curb stretches (corner returns, a long side with no road off it), as against the
    // road ends across each leg at its setback (the crosswalk side)
    const curbs = [];
    for (let k = 0, m = n.poly.length - 1; k < n.poly.length; m = k++) {
      const a = n.poly[m], b = n.poly[k], mx = (a.x + b.x) / 2 - n.x, mz = (a.z + b.z) / 2 - n.z;
      const end = n.inc.some((it) => {
        const e = g.edges[it.edge], S = it.out === 1 ? e.setA : e.setB;
        return Math.abs(mx * it.d.x + mz * it.d.z - S) < 0.3 && Math.abs(mx * it.p.x + mz * it.p.z) <= it.hw + 0.2;
      });
      if (!end) curbs.push([a, b]);
    }
    const near = new Set();
    for (let cz = Math.floor((bb.minZ - 4) / CS); cz <= Math.floor((bb.maxZ + 4) / CS); cz++) {
      for (let cx = Math.floor((bb.minX - 4) / CS); cx <= Math.floor((bb.maxX + 4) / CS); cx++) {
        for (const li of cellOf.get(cx * 65536 + cz) || []) {
          const lb = laneBB[li], r = (g.lanes[li].width || 3.3) / 2 + ISLAND_LANE;
          if (!(lb.minX > bb.maxX + r || lb.maxX < bb.minX - r || lb.minZ > bb.maxZ + r || lb.maxZ < bb.minZ - r)) near.add(g.lanes[li]);
        }
      }
    }
    // Free cells on a padded grid over [x0, x1] x [z0, z1] (cell (i, j) spans x0 + (i - 1) h .. x0 + i h,
    // maskLoops' convention), every clearance cut by `slack`. A coarse pass with slack = its half
    // diagonal finds every place a fine cell can be free; the fine grid then covers only those.
    const grid = (x0, z0, x1, z1, h, slack) => {
      const W = Math.ceil((x1 - x0) / h) + 2, H = Math.ceil((z1 - z0) / h) + 2;
      const free = new Uint8Array(W * H);
      // the box, scanline-filled at the cell centers (even-odd)
      const P = n.poly, xs = [];
      for (let j = 1; j < H - 1; j++) {
        const zc = z0 + (j - 0.5) * h;
        xs.length = 0;
        for (let k = 0, m = P.length - 1; k < P.length; m = k++) {
          const a = P[m], b = P[k];
          if ((a.z > zc) !== (b.z > zc)) xs.push(a.x + ((zc - a.z) / (b.z - a.z)) * (b.x - a.x));
        }
        xs.sort((p, q) => p - q);
        for (let k = 0; k + 1 < xs.length; k += 2) {
          const i0 = Math.max(1, Math.ceil((xs[k] - x0) / h + 0.5)), i1 = Math.min(W - 2, Math.floor((xs[k + 1] - x0) / h + 0.5));
          for (let i = i0; i <= i1; i++) free[j * W + i] = 1;
        }
      }
      const stamp = (a, b, r) => {
        r -= slack;
        const i0 = Math.max(1, Math.floor((Math.min(a.x, b.x) - r - x0) / h) + 1), i1 = Math.min(W - 2, Math.ceil((Math.max(a.x, b.x) + r - x0) / h) + 1);
        const j0 = Math.max(1, Math.floor((Math.min(a.z, b.z) - r - z0) / h) + 1), j1 = Math.min(H - 2, Math.ceil((Math.max(a.z, b.z) + r - z0) / h) + 1);
        const dx = b.x - a.x, dz = b.z - a.z, L2 = dx * dx + dz * dz || 1e-9, r2 = r * r;
        for (let j = j0; j <= j1; j++) for (let i = i0; i <= i1; i++) {
          const k = j * W + i;
          if (!free[k]) continue;
          const px = x0 + (i - 0.5) * h - a.x, pz = z0 + (j - 0.5) * h - a.z;
          const t = Math.max(0, Math.min(1, (px * dx + pz * dz) / L2));
          const ex = px - t * dx, ez = pz - t * dz;
          if (ex * ex + ez * ez < r2) free[k] = 0;
        }
      };
      for (let k = 0, m = P.length - 1; k < P.length; m = k++) stamp(P[m], P[k], ISLAND_RIM);
      // a channel narrower than a lane between an island and a curb would only gather litter
      for (const [a, b] of curbs) stamp(a, b, ISLAND_CURB);
      for (const l of near) for (let k = 1; k < l.pts.length; k++) stamp(l.pts[k - 1], l.pts[k], (l.width || 3.3) / 2 + ISLAND_LANE);
      for (const it of trams) {
        const p = g.edges[it.edge].pts;
        for (let k = 1; k < p.length; k++) stamp(p[k - 1], p[k], tramGap);
      }
      return { free, W, H };
    };
    const hc = 1.2, C = grid(bb.minX, bb.minZ, bb.maxX, bb.maxZ, hc, hc * 0.71);
    let cx0 = Infinity, cx1 = -Infinity, cz0 = Infinity, cz1 = -Infinity, nc = 0;
    for (let j = 1; j < C.H - 1; j++) for (let i = 1; i < C.W - 1; i++) {
      if (!C.free[j * C.W + i]) continue;
      nc++;
      cx0 = Math.min(cx0, bb.minX + (i - 1) * hc), cx1 = Math.max(cx1, bb.minX + i * hc);
      cz0 = Math.min(cz0, bb.minZ + (j - 1) * hc), cz1 = Math.max(cz1, bb.minZ + j * hc);
    }
    // an island needs room for its ISLAND_ROUND disk at least
    if (nc * hc * hc < Math.PI * ISLAND_ROUND * ISLAND_ROUND) continue;
    const x0 = cx0 - h, z0 = cz0 - h;
    const { free, W, H } = grid(x0, z0, cx1 + h, cz1 + h, h, 0);
    // opening: keep the cells whose whole disk of radius ISLAND_ROUND is free, then grow them back
    const R = Math.round(ISLAND_ROUND / h), disk = [];
    for (let dj = -R; dj <= R; dj++) for (let di = -R; di <= R; di++) if (di * di + dj * dj <= R * R + 0.5) disk.push(dj * W + di);
    const core = [], nd = disk.length;
    for (let j = 1 + R; j < H - 1 - R; j++) {
      for (let k = j * W + 1 + R, k1 = j * W + W - 1 - R; k < k1; k++) {
        if (!free[k]) continue;
        let q = 0;
        while (q < nd && free[k + disk[q]]) q++;
        if (q === nd) core.push(k);
      }
    }
    if (!core.length) continue;
    const inn = new Uint8Array(W * H);
    for (const k of core) for (const o of disk) inn[k + o] = 1;
    for (const poly of maskLoops(inn, W, H, x0, z0, h, ISLAND_MIN)) {
      // round the stairstep corners off (two Chaikin passes stay inside the traced outline)
      let q = poly;
      for (let it = 0; it < 2; it++) {
        const r = [];
        for (let k = 0; k < q.length; k++) {
          const a = q[k], b = q[(k + 1) % q.length];
          r.push({ x: a.x * 0.75 + b.x * 0.25, z: a.z * 0.75 + b.z * 0.25 }, { x: a.x * 0.25 + b.x * 0.75, z: a.z * 0.25 + b.z * 0.75 });
        }
        q = r;
      }
      out.push({ node: n.id, poly: q, area: Math.abs(polyArea(q)) });
    }
  }
  return out;
}

/** Build all street geometry into the batcher. Returns extra data (ramps, curb lines, strips). */
export function buildStreets(g, blocksData, bat, { districtAt, mats, quality }) {
  const info = { strips: [], ramps: [], curbLines: [], drains: [], tramways: [] };
  const parkProps = (blocksData.blocks || []).filter((b) => b.kind === 'park' || b.kind === 'garden').map((b) => b.prop);
  const parkBoxes = parkProps.map((pp) => polyBounds(pp));
  const inPark = (x, z) =>
    parkProps.some((pp, i) => {
      const bb = parkBoxes[i];
      return x >= bb.minX && x <= bb.maxX && z >= bb.minZ && z <= bb.maxZ && pointInPoly(x, z, pp);
    });
  const rng = new RNG('street-decals');
  const white = mats.linear(0.93, 0.93, 0.9);
  const yellow = mats.linear(0.96, 0.72, 0.14);

  // ---------------- roads (edge ribbons) ----------------
  for (const e of g.edges) {
    const s0 = e.setA, s1 = e.length - e.setB;
    if (s1 - s0 < 0.05) continue;
    const hw = e.width / 2;
    const lay = e.layout || laneLayout(e);
    const center = sliceE(e, s0, s1);
    const ccum = cumLengths(center);
    const L = offsetPolylineMiter(center, -hw, 2), R = offsetPolylineMiter(center, hw, 2);
    const cobble = e.surface === 'cobble';
    const mid = center[Math.floor(center.length / 2)];
    const b = bat.get(cobble ? 'cobble' : 'asphalt', mid.x, mid.z, 'lane');
    const per = lay.fwd.length;
    const M = e.median || 0;
    // a stub of road between two junction boxes (staggered T pairs) shades like the boxes: its few metres
    // of tyre polish and oil read as a pale band laid across the carriageway
    const stub = s1 - s0 < 6;
    const laneVal = (across) => {
      if (cobble || stub) return [0, 0, 0];
      if (e.oneway) return [across + (per * lay.laneW) / 2, lay.laneW, per * lay.laneW];
      return [Math.abs(across) - M / 2, lay.laneW, per * lay.laneW];
    };
    const rows = [], lanes = [];
    for (let i = 0; i < center.length; i++) {
      const y = deckHeight(e, s0 + ccum[i]);
      const sAlong = s0 + ccum[i];
      const row = [], lr = [];
      for (const [p, across] of [[L[i], -hw], [center[i], 0], [R[i], hw]]) {
        const uv = cobble ? [sAlong / TILE.cobble, across / TILE.cobble] : [p.x / TILE.asphalt, p.z / TILE.asphalt];
        row.push({ x: p.x, y, z: p.z, u: uv[0], v: uv[1] });
        lr.push(laneVal(across));
      }
      rows.push(row);
      lanes.push(lr);
    }
    // rows are along the road; transpose into 3 longitudinal rows for addRows
    const lon = [0, 1, 2].map((k) => rows.map((r) => r[k]));
    const lonLane = [0, 1, 2].map((k) => lanes.map((r) => r[k]));
    addRows(b, lon, lonLane);
  }

  // ---------------- junction surfaces ----------------
  for (const n of g.nodes) {
    if (!n.poly) continue;
    const allCobble = n.inc.every((it) => g.edges[it.edge].surface === 'cobble');
    const b = bat.get(allCobble ? 'cobble' : 'asphalt', n.x, n.z, 'lane');
    addPoly(b, n.poly, null, 0, (x, z) => (allCobble ? [x / TILE.cobble, z / TILE.cobble] : [x / TILE.asphalt, z / TILE.asphalt]));
  }
  // raised islands in the big boxes (planIslands): granite curb and gutter pan like the sidewalks, paved
  // like the district's walks, a roomy one laid to lawn
  info.islands = planIslands(g);
  for (const isl of info.islands) {
    const ring = isl.poly, n = g.nodes[isl.node];
    let cx = 0, cz = 0;
    for (const p of ring) (cx += p.x / ring.length), (cz += p.z / ring.length);
    const closed = [...ring, ring[0]];
    const facing = polyArea(ring) < 0 ? -1 : 1;
    const inner = offsetPolylineMiter(closed, -facing * CURB_TOP_W, 2);
    const lawn = isl.area >= 40;
    const d = districtAt(cx, cz);
    const matKey = lawn ? 'grass' : d && BRICK_DISTRICTS.has(d.id) ? 'brick' : 'concrete';
    // paving squared to the widest road at the node
    const wide = n.inc.reduce((a, it) => (g.edges[it.edge].width > g.edges[a.edge].width ? it : a), n.inc[0]);
    const ca = wide.d.x, sa = wide.d.z, tile = TILE[matKey] || TILE.concrete;
    addPoly(bat.get(matKey, cx, cz), inner.slice(0, -1), null, CURB, (x, z) => [(x * ca + z * sa) / tile, (-x * sa + z * ca) / tile]);
    if (lawn) bleedStrip(bat, inner, inner.map(() => CURB), -facing, 0.3, 0.42);
    curbProfile(bat.get('curb', cx, cz), closed, closed.map(() => CURB), inner, closed.map(() => CURB), facing);
    gutterStrip(bat.get('gutter', cx, cz), closed, facing);
    info.curbLines.push(closed);
  }

  // ---------------- sidewalks, curbs, ramps ----------------
  const curbB = (x, z) => bat.get('curb', x, z);
  // corner pieces
  for (const n of g.nodes) {
    const N = { x: n.x, z: n.z };
    for (const c of n.corners) {
      const I = n.inc[c.ii], J = n.inc[c.jj];
      const EI = g.edges[I.edge], EJ = g.edges[J.edge];
      const swI = I.swR, swJ = J.swL;
      if (swI < 0.3 && swJ < 0.3) continue;
      if (EI.bridge && EJ.bridge) continue;
      const curbI = (s) => ({ x: N.x + I.p.x * I.hw + I.d.x * s, z: N.z + I.p.z * I.hw + I.d.z * s });
      const propI = (s) => ({ x: N.x + I.p.x * (I.hw + swI) + I.d.x * s, z: N.z + I.p.z * (I.hw + swI) + I.d.z * s });
      const curbJ = (s) => ({ x: N.x - J.p.x * J.hw + J.d.x * s, z: N.z - J.p.z * J.hw + J.d.z * s });
      const propJ = (s) => ({ x: N.x - J.p.x * (J.hw + swJ) + J.d.x * s, z: N.z - J.p.z * (J.hw + swJ) + J.d.z * s });
      const poly = [];
      const push = (p) => {
        const l = poly[poly.length - 1];
        if (!l || Math.hypot(l.x - p.x, l.z - p.z) > 0.02) poly.push(p);
      };
      const curbPath = [];
      const cpush = (p) => {
        const l = curbPath[curbPath.length - 1];
        if (!l || Math.hypot(l.x - p.x, l.z - p.z) > 0.02) curbPath.push(p);
      };
      push(propI(c.swI));
      if (c.convex) {
        cpush(curbI(c.swI));
        if (c.tA < c.swI - 0.02) cpush(curbI(c.tA));
        for (const p of c.curb) cpush(p);
        if (c.tB < c.swJ - 0.02) cpush(curbJ(c.tB));
        cpush(curbJ(c.swJ));
      } else {
        if (c.swI > 0.02) cpush(curbI(c.swI));
        for (const p of c.curb) cpush(p);
        if (c.swJ > 0.02) cpush(curbJ(c.swJ));
      }
      const cFacing = curbPath.length >= 2 ? curbFacing(curbPath, N) : 1;
      const curbInner = curbPath.length >= 2 ? offsetPolylineMiter(curbPath, -cFacing * CURB_TOP_W, 2) : curbPath;
      for (const p of curbInner) push(p);
      push(propJ(c.swJ));
      for (let k = c.prop.length - 1; k >= 0; k--) push(c.prop[k]);
      if (poly.length >= 3 && Math.hypot(poly[0].x - poly[poly.length - 1].x, poly[0].z - poly[poly.length - 1].z) < 0.02) poly.pop();
      const mp = c.prop[0];
      const useE = swI >= swJ ? EI : EJ;
      const matKey = EI.bridge ? sidewalkMaterialAt(districtAt, mp.x, mp.z, EJ) : sidewalkMaterialAt(districtAt, mp.x, mp.z, useE);
      const ang = Math.atan2(I.d.z, I.d.x);
      const ca = Math.cos(ang), sa = Math.sin(ang);
      const tile = TILE[matKey] || TILE.concrete;
      if (poly.length >= 3) addPoly(bat.get(matKey, mp.x, mp.z), poly, null, CURB, (x, z) => [(x * ca + z * sa) / tile, (-x * sa + z * ca) / tile]);
      // granite curb + concrete gutter pan along the corner (road on the node side)
      if (curbPath.length >= 2 && !(EI.bridge && swJ < 0.3)) {
        info.curbLines.push(curbPath);
        curbProfile(curbB(mp.x, mp.z), curbPath, curbPath.map(() => CURB), curbInner, curbPath.map(() => CURB), cFacing);
        gutterStrip(bat.get('gutter', mp.x, mp.z), curbPath, cFacing);
        if (matKey === 'brick') soldierBand(bat, curbInner, offsetPolylineMiter(curbInner, -cFacing * 0.2, 2), curbInner.map(() => CURB), cumLengths(curbInner));
      }
    }
  }
  // edge strips
  for (const e of g.edges) {
    if (e.bridge) continue;
    const A = g.nodes[e.a].inc.find((it) => it.edge === e.id && it.out === 1);
    const B = g.nodes[e.b].inc.find((it) => it.edge === e.id && it.out === -1);
    if (!A || !B) continue;
    const hw = curbHalf(e);
    for (const side of [1, -1]) {
      const sw = sideWalkWidth(e, side);
      if (sw < 0.3) continue;
      const s0 = side > 0 ? A.cornerR.swI : A.cornerL.swJ;
      const s1 = e.length - (side > 0 ? B.cornerL.swJ : B.cornerR.swI);
      if (s1 - s0 < 0.1) continue;
      const curbL = offsetPolylineMiter(e.pts, side * hw, 3);
      const T = Math.min(CURB_TOP_W, sw * 0.3);
      const midW = Math.max(T + 0.35, Math.min(1.6, sw * 0.55));
      const topL = offsetPolylineMiter(e.pts, side * (hw + T), 3);
      const midL = offsetPolylineMiter(e.pts, side * (hw + midW), 3);
      const propL = offsetPolylineMiter(e.pts, side * (hw + sw), 3);
      // ramp zones (crosswalk landings) in edge parameter space, kept clear of the corner pieces
      const flare = 0.9;
      const zones = [];
      const addZone = (z0, z1) => {
        z0 = Math.max(z0, s0 + flare + 0.05);
        z1 = Math.min(z1, s1 - flare - 0.05);
        if (z1 - z0 >= 1.2) zones.push([z0, z1]);
      };
      if (e.cwA) addZone(e.setA, e.setA + e.cwA);
      if (e.cwB) addZone(e.length - e.setB - e.cwB, e.length - e.setB);
      const inRamp = (s) => zones.some(([z0, z1]) => s > z0 - flare - 1e-3 && s < z1 + flare + 1e-3);
      const params = new Set([s0, s1]);
      for (let i = 0; i < e.cum.length; i++) if (e.cum[i] > s0 && e.cum[i] < s1) params.add(e.cum[i]);
      for (const [z0, z1] of zones) for (const s of [z0 - flare, z0, z1, z1 + flare]) if (s > s0 && s < s1) params.add(s);
      const ss = [...params].sort((p, q) => p - q);
      const curbH = (s) => {
        let h = CURB;
        for (const [z0, z1] of zones) {
          if (s >= z0 && s <= z1) h = 0.025;
          else if (s > z0 - flare && s < z0) h = Math.min(h, CURB + ((0.025 - CURB) * (s - (z0 - flare))) / flare);
          else if (s > z1 && s < z1 + flare) h = Math.min(h, 0.025 + ((CURB - 0.025) * (s - z1)) / flare);
        }
        return h;
      };
      const midPt = lerpAt(propL, locate(e.cum, (s0 + s1) / 2));
      const matKey = sidewalkMaterialAt(districtAt, midPt.x, midPt.z, e);
      const tile = TILE[matKey] || TILE.concrete;
      const rowC = [], rowM = [], rowP = [], curbPts = [], curbYs = [], topPts = [], topYs = [];
      for (const s of ss) {
        const loc = locate(e.cum, s);
        const pc = lerpAt(curbL, loc), pt = lerpAt(topL, loc), pm = lerpAt(midL, loc), pp = lerpAt(propL, loc);
        const yc = curbH(s);
        const yt = yc + (CURB - yc) * (T / midW);
        rowC.push({ x: pt.x, y: yt, z: pt.z, u: s / tile, v: T / tile });
        rowM.push({ x: pm.x, y: CURB, z: pm.z, u: s / tile, v: midW / tile });
        rowP.push({ x: pp.x, y: CURB, z: pp.z, u: s / tile, v: sw / tile });
        curbPts.push(pc);
        curbYs.push(yc);
        topPts.push(pt);
        topYs.push(yt);
      }
      // walk surface; the band next to the curb becomes a concrete curb ramp (with flares) at crosswalks
      addRows(bat.get(matKey, midPt.x, midPt.z), [rowM, rowP]);
      for (const [i0, i1, ramp] of runsOf(ss, inRamp)) {
        const sl = (r) => r.slice(i0, i1 + 1);
        if (ramp) {
          const rc = sl(rowC).map((q, k) => ({ ...q, u: ss[i0 + k] / TILE.concrete, v: T / TILE.concrete }));
          const rm = sl(rowM).map((q, k) => ({ ...q, u: ss[i0 + k] / TILE.concrete, v: midW / TILE.concrete }));
          addRows(bat.get('concrete', midPt.x, midPt.z), [rc, rm]);
        } else addRows(bat.get(matKey, midPt.x, midPt.z), [sl(rowC), sl(rowM)]);
      }
      // soldier-course borders on brick walks (curb side and building line)
      if (matKey === 'brick' && sw >= 1.8) {
        const sbIn = offsetPolylineMiter(e.pts, side * (hw + T + 0.2), 3);
        const A = [], B = [];
        for (const sv of ss) {
          const loc = locate(e.cum, sv);
          A.push(lerpAt(topL, loc));
          B.push(lerpAt(sbIn, loc));
        }
        for (const [i0, i1, ramp] of runsOf(ss, inRamp)) {
          if (ramp) continue;
          const sl = (r) => r.slice(i0, i1 + 1);
          soldierBand(bat, sl(A), sl(B), sl(ss).map(() => CURB), sl(ss));
        }
      }
      // building frontage: a raised granite plinth band along the property line. Decided every 3 m: where a
      // park lies behind the walk there is no plinth, but a soldier course (brick walks) and a soil spill
      if (matKey !== 'grass') {
        const parkAt = (sv) => {
          const f = edgeFrame(e, sv);
          return [1.5, 4].some((o) => inPark(f.x + f.nx * side * (hw + sw + o), f.z + f.nz * side * (hw + sw + o)));
        };
        // resample every 3 m only where the frontage changes between park and buildings
        const probe = [];
        for (let sv = s0 + 1.5; sv < s1; sv += 3) probe.push(parkAt(sv));
        let fs = ss;
        if (probe.some((v) => v !== probe[0])) {
          fs = [...ss];
          for (let sv = s0 + 3; sv < s1 - 1; sv += 3) fs.push(sv);
          fs.sort((p, q) => p - q);
        }
        const at = (L, sv) => lerpAt(L, locate(e.cum, sv));
        const gl = offsetPolylineMiter(e.pts, side * (hw + sw - 0.42), 3);
        const sbOut = offsetPolylineMiter(e.pts, side * (hw + sw - 0.2), 3);
        for (const [i0, i1, park] of runsOf(fs, parkAt)) {
          const sl = fs.slice(i0, i1 + 1);
          if (!park && matKey === 'brick') {
            // a brick walk runs on unbroken into the brick apron of set-back fronts: a granite band
            // on the property line would split the walk down the middle like a texture seam
          } else if (!park && sw >= 2.4) {
            const fp = sl.map((sv) => at(propL, sv));
            edging(curbB(midPt.x, midPt.z), fp, fp.map(() => CURB), -side, 0.42, 0.016);
            // dirt and splash-back collected along the plinth, fading out over the walk
            bleedStrip(bat, sl.map((sv) => at(gl, sv)), sl.map(() => CURB + 0.001), -side, 0.45, 0.5, true);
          } else {
            if (park && matKey === 'brick' && sw >= 1.8) soldierBand(bat, sl.map((sv) => at(sbOut, sv)), sl.map((sv) => at(propL, sv)), sl.map(() => CURB + 0.001), sl);
            bleedStrip(bat, sl.map((sv) => at(propL, sv)), sl.map(() => CURB), -side, 0.38, 0.45, true);
          }
        }
      }
      info.strips.push({ edge: e.id, side, s0, s1, sw, hw, mat: matKey });
      // granite curb (face, bevel, top) + concrete gutter pan
      curbProfile(curbB(midPt.x, midPt.z), curbPts, curbYs, topPts, topYs, -side, ss);
      gutterStrip(bat.get('gutter', midPt.x, midPt.z), curbPts, -side, ss);
      info.curbLines.push(curbPts);
      // curb-inlet drains in the gutter every ~36 m
      if (e.type !== 'lane') {
        // catch basins: grate in the gutter pan + dark curb-inlet slot. One just upstream of every curb
        // ramp (where the gutter runs low at a crossing), one at each other corner, then every 14-22 m
        const spots = [];
        for (const [z0, z1] of zones) spots.push(z0 - flare - 1.7, z1 + flare + 1.7);
        spots.push(s0 + 2.4, s1 - 2.4);
        const nCorner = spots.length;
        for (let sd = s0 + 6 + hash2(e.id, side, 21) * 7; sd < s1 - 5; sd += 14 + hash2(e.id, Math.round(sd), 22) * 8) spots.push(sd);
        const taken = [];
        for (let k = 0; k < spots.length; k++) {
          const sd = spots[k];
          if (sd < s0 + 1 || sd > s1 - 1 || zones.some(([z0, z1]) => sd > z0 - flare - 1.3 && sd < z1 + flare + 1.3)) continue;
          if (taken.some((t) => Math.abs(t - sd) < (k < nCorner ? 3 : 8))) continue;
          taken.push(sd);
          const f = edgeFrame(e, sd);
          decalRect(bat.get('decal:under', f.x, f.z, 'decal'), { ...f, y: 0.005 }, side * (hw - 0.5), 0, 1.3, 2.6, DECAL.stain, [1, 1, 1, 0.6], 1);
          decalRect(bat.get('decal:over', f.x, f.z, 'decal'), { ...f, y: 0.006 }, side * (hw - 0.33), 0, 0.62, 1.1, DECAL.drain, [1, 1, 1, 1], 1);
          const lat = side * (hw - 0.012);
          info.drains.push({ edge: e.id, side, s: sd, x: f.x + f.nx * side * hw, z: f.z + f.nz * side * hw });
          const slot = [-0.45, 0.45].map((al) => ({ x: f.x + f.nx * lat + f.tx * al, z: f.z + f.nz * lat + f.tz * al }));
          const cb = curbB(f.x, f.z);
          const v0 = cb.pos.length / 3;
          addWall(cb, slot, 0.085, 0.014, -side, 1, 1);
          // dark throat, lit a little at its lip
          for (let v = v0; v < cb.pos.length / 3; v += 4) {
            setCol(cb, v, 0.05);
            setCol(cb, v + 1, 0.05);
            setCol(cb, v + 2, 0.16);
            setCol(cb, v + 3, 0.16);
          }
        }
      }
      // curb ramps: raised tactile warning pad + tooled joints around the ramp and its flares
      const frameAt = (sv, r, y) => {
        const loc = locate(e.cum, sv);
        const base = lerpAt(e.pts, loc);
        const seg = e.pts[Math.min(e.pts.length - 1, loc.i + 1)], sg0 = e.pts[loc.i];
        const dx = seg.x - sg0.x, dz = seg.z - sg0.z, l = Math.hypot(dx, dz) || 1;
        const off = hw + r;
        return { x: base.x + (-dz / l) * side * off, z: base.z + (dx / l) * side * off, y };
      };
      const rampY = (r) => 0.025 + (CURB - 0.025) * Math.min(1, r / midW);
      const jointCol = [0.05, 0.048, 0.045, 0.8];
      const mbk = (x, z) => bat.get('marks', x, z, 'mark');
      for (const [z0, z1] of zones) {
        const a = z0 + 0.12, c = z1 - 0.12;
        const r0 = T + 0.03, r1 = Math.min(T + 0.63, sw - 0.1);
        const tb = bat.get('tactile', midPt.x, midPt.z);
        const P = (sv, r) => frameAt(sv, r, rampY(r) + 0.007);
        const du = (c - a) / 0.6, dv = (r1 - r0) / 0.6;
        addRows(tb, [
          [{ ...P(a, r0), u: 0, v: 0 }, { ...P(c, r0), u: du, v: 0 }],
          [{ ...P(a, r1), u: 0, v: dv }, { ...P(c, r1), u: du, v: dv }],
        ]);
        // joints: along the top of the ramp, and across at the ramp / flare boundaries
        const along = ss.filter((sv) => sv >= z0 - flare - 1e-3 && sv <= z1 + flare + 1e-3).map((sv) => frameAt(sv, midW, CURB + 0.001));
        paintPolyline(mbk, along, 0.025, jointCol);
        for (const sv of [z0 - flare, z0, z1, z1 + flare]) {
          const pts = [];
          for (let k = 0; k <= 4; k++) {
            const r = T + ((midW - T) * k) / 4;
            pts.push(frameAt(sv, r, (sv === z0 || sv === z1 ? rampY(r) : CURB) + 0.001));
          }
          paintPolyline(mbk, pts, 0.022, jointCol);
        }
        // on brick walks the concrete ramp panel is framed by a flush granite strip, so brick and
        // concrete never meet in a bare straight cut
        if (matKey === 'brick' && sw - midW > 0.4) {
          const GW = 0.16, gy = CURB + 0.003, gc = [1.06, 1.05, 1.03, 1];
          const gb = curbB(midPt.x, midPt.z);
          const sa = z0 - flare, sb = z1 + flare;
          const run = ss.filter((sv) => sv >= sa - 1e-3 && sv <= sb + 1e-3);
          addRows(gb, [
            run.map((sv) => ({ ...frameAt(sv, midW + GW, gy), u: sv / TILE.curb, v: 0, c: gc })),
            run.map((sv) => ({ ...frameAt(sv, midW, gy), u: sv / TILE.curb, v: GW / TILE.curb, c: gc })),
          ]);
          for (const [p0, p1] of [[sa - GW, sa], [sb, sb + GW]]) {
            if (p0 < s0 || p1 > s1) continue;
            addRows(gb, [
              [T + 0.02, midW + GW].map((r) => ({ ...frameAt(p1, r, gy), u: r / TILE.curb, v: 0, c: gc })),
              [T + 0.02, midW + GW].map((r) => ({ ...frameAt(p0, r, gy), u: r / TILE.curb, v: GW / TILE.curb, c: gc })),
            ]);
          }
        }
        info.ramps.push({ edge: e.id, side, s: (a + c) / 2 });
      }
    }
  }

  // ---------------- medians (Comm Ave mall, highway barrier) ----------------
  for (const e of g.edges) {
    if (!e.median || e.bridge) continue;
    const a0 = e.setA + (e.cwA ? e.cwA + 2.2 : 2), a1 = e.length - e.setB - (e.cwB ? e.cwB + 2.2 : 2);
    if (a1 - a0 < 6) continue;
    const c = slicePolyline(e.pts, e.cum, a0, a1);
    const cc = cumLengths(c);
    const M = e.median;
    const mid = c[Math.floor(c.length / 2)];
    if (e.type === 'highway') {
      // jersey barrier
      const prof = [[-0.32, 0], [-0.18, 0.25], [-0.08, 0.81], [0.08, 0.81], [0.18, 0.25], [0.32, 0]];
      const bb = bat.get('barrier', mid.x, mid.z);
      for (let k = 1; k < prof.length; k++) addProfileFace(bb, c, cc, prof[k - 1][0], prof[k - 1][1], prof[k][0], prof[k][1]);
      continue;
    }
    if (e.tram) {
      tramReservation(bat, info, e, a0, a1);
      continue;
    }
    // raised grass mall with a central path and granite curbs, rounded noses at the ends
    const half = M / 2;
    const outline = [...offsetPolylineMiter(c, -half, 2)];
    const right = offsetPolylineMiter(c, half, 2);
    const nose = (p, d, sgn) => {
      const pts = [];
      for (let k = 1; k < 8; k++) {
        const a = (Math.PI * k) / 8;
        // semicircle from left to right around the end
        const ox = -d.z * -Math.cos(a) * half + d.x * Math.sin(a) * half * sgn;
        const oz = d.x * -Math.cos(a) * half + d.z * Math.sin(a) * half * sgn;
        pts.push({ x: p.x + ox, z: p.z + oz });
      }
      return pts;
    };
    const dEnd = { x: c[c.length - 1].x - c[c.length - 2].x, z: c[c.length - 1].z - c[c.length - 2].z };
    const dl = Math.hypot(dEnd.x, dEnd.z) || 1;
    dEnd.x /= dl;
    dEnd.z /= dl;
    const dStart = { x: c[1].x - c[0].x, z: c[1].z - c[0].z };
    const ds = Math.hypot(dStart.x, dStart.z) || 1;
    dStart.x /= ds;
    dStart.z /= ds;
    const ring = [...outline, ...nose(c[c.length - 1], dEnd, 1), ...right.reverse(), ...nose(c[0], { x: -dStart.x, z: -dStart.z }, 1)];
    const closed = [...ring, ring[0]];
    const mFacing = polyArea(ring) < 0 ? -1 : 1;
    const mInner = offsetPolylineMiter(closed, -mFacing * CURB_TOP_W, 2);
    addPoly(bat.get('grass', mid.x, mid.z), mInner.slice(0, -1), null, CURB, (x, z) => [x / TILE.grass, z / TILE.grass]);
    bleedStrip(bat, mInner, mInner.map(() => CURB), -mFacing, 0.3, 0.42);
    curbProfile(bat.get('curb', mid.x, mid.z), closed, closed.map(() => CURB), mInner, closed.map(() => CURB), mFacing);
    gutterStrip(bat.get('gutter', mid.x, mid.z), closed, mFacing);
    info.curbLines.push(closed);
    // central path
    const pw = 2.2;
    const pl = offsetPolylineMiter(c, -pw, 2), pr = offsetPolylineMiter(c, pw, 2);
    const pb = bat.get('path', mid.x, mid.z);
    // v is centred on the axis (4 at the centre line): the path shader lays its wheel tracks from it
    addRows(pb, [pl.map((p, i) => ({ x: p.x, y: CURB + 0.004, z: p.z, u: cc[i] / TILE.path, v: 4 - pw / TILE.path })), pr.map((p, i) => ({ x: p.x, y: CURB + 0.004, z: p.z, u: cc[i] / TILE.path, v: 4 + pw / TILE.path }))]);
    edging(bat.get('curb', mid.x, mid.z), pl, pl.map(() => CURB), -1);
    edging(bat.get('curb', mid.x, mid.z), pr, pr.map(() => CURB), 1);
    gravelSpill(bat, pl, pl.map(() => CURB), -1, pw, 0.55);
    gravelSpill(bat, pr, pr.map(() => CURB), 1, pw, 0.55);
    bleedStrip(bat, offsetPolylineMiter(pl, -0.18, 2), pl.map(() => CURB), -1, 0.85, 0.5);
    bleedStrip(bat, offsetPolylineMiter(pr, 0.18, 2), pr.map(() => CURB), 1, 0.85, 0.5);
    // leaves blown against the fence line on the lawn either side
    leafScatter(bat, pl, pl.map(() => CURB), -1, `mall-l-${e.id}`, { every: [3, 8], off: 0.75, w: 0.6, l: 1.2, p: 0.7 });
    leafScatter(bat, pr, pr.map(() => CURB), 1, `mall-r-${e.id}`, { every: [3, 8], off: 0.75, w: 0.6, l: 1.2, p: 0.7 });
    e.mall = { a0, a1, half, path: pw };
  }

  // ---------------- markings ----------------
  for (const e of g.edges) {
    if (e.markings === 'none' && !e.cwA && !e.cwB) continue;
    const lay = e.layout || laneLayout(e);
    const hw = e.width / 2;
    const age = 0.6 + hash2(e.id, 3, 99) * 0.32;
    const W = [...white.slice(0, 3), age], Y = [yellow[0] * 0.9, yellow[1] * 0.86, yellow[2] * 0.8, age - 0.16];
    const s0 = e.setA, s1 = e.length - e.setB;
    const l0 = s0 + (e.cwA ? e.cwA + 1.9 : 0.6), l1 = s1 - (e.cwB ? e.cwB + 1.9 : 0.6);
    const M = e.median || 0;
    const per = lay.fwd.length;
    const nA = g.nodes[e.a], nB = g.nodes[e.b];
    const mb = (x, z) => bat.get('marks', x, z, 'mark');
    // (no parking-bay ticks: with the parked cars never lined up on them, a lone tick between two
    // cars reads as a stray stub of paint)
    // lane and centre lines stop at the boxes: a short link between two junction boxes (they read as one
    // wide junction) carries none, so no stub of paint shows inside what looks like the box
    const boxLink = s1 - s0 < 12 && nA.poly && nB.poly && nA.inc.length >= 3 && nB.inc.length >= 3;
    // Where an end has neither a crosswalk nor a stop bar, the lines carry on into the box up to the
    // mouth of the cross street: they stop 1 m short of the first other carriageway they would enter
    // (its edges taken right across the node). The long skewed boxes of an arterial such as Western Ave
    // otherwise leave it bare from one junction to the next. Plain carriageways only (no median, tram,
    // bridge or cobbles); the lines never pass a crosswalk or a stop bar, so none runs through a junction.
    const exA = boxReach(g, e, 'A', s0), exB = boxReach(g, e, 'B', s1);
    if (e.markings !== 'none' && (!boxLink || exA || exB) && (exA || exB || l1 - l0 > 1.5)) {
      const line = (off, w, col, dash) => {
        const o = typeof off === 'function' ? null : off;
        const a = exA && o !== null ? s0 - exA(o) : l0, b = exB && o !== null ? s1 + exB(o) : l1;
        if (b - a > 1.5) markLine(mb, e, off, w, a, b, col, dash);
      };
      // on a tram street with platforms the lane lines swing out with the lanes: an offset given as
      // magnitude m on the plain band becomes the same share of the pushed-out band
      const jog = e.tramStops && e.tramStops.length && !e.oneway;
      const band = (o) => {
        if (!jog) return o;
        const side = o >= 0 ? 1 : -1, b0 = laneBand(e, side, null);
        const frac = (Math.abs(o) - b0.inner) / (b0.outer - b0.inner);
        return (sv) => {
          const b = laneBand(e, side, sv);
          return side * (b.inner + (b.outer - b.inner) * frac);
        };
      };
      if (!e.oneway && M === 0) {
        line(0.13, 0.11, Y);
        line(-0.13, 0.11, Y);
      }
      if (M > 0 && e.type === 'highway') {
        line(M / 2 + 0.35, 0.12, Y);
        line(-M / 2 - 0.35, 0.12, Y);
      }
      if (e.oneway) {
        for (let k = 1; k < per; k++) line(-(per * lay.laneW) / 2 + lay.laneW * k, 0.14, W, [3, 6]);
        if (e.type === 'highway' || e.type === 'bridge' || e.type === 'ramp') {
          line(-(per * lay.laneW) / 2 - 0.15, 0.12, Y);
          line((per * lay.laneW) / 2 + 0.15, 0.12, W);
        } else if (e.type !== 'street') {
          // city one-ways: a line that sets off the parking lane, or, with no room for one, a worn
          // edge line just clear of the gutter pan
          if ((per * lay.laneW) / 2 + 0.15 < hw - 1.6) {
            line(-(per * lay.laneW) / 2 - 0.15, 0.12, W);
            line((per * lay.laneW) / 2 + 0.15, 0.12, W);
          } else {
            const eo = Math.min((per * lay.laneW) / 2 + 0.15, hw - GUTTER_W - 0.22);
            line(-eo, 0.12, W);
            line(eo, 0.12, W);
          }
        } else if (lay.park && (per * lay.laneW) / 2 + 0.15 < hw - 1.6) {
          // parking-lane lines: the travel lanes read as a street, not an open lot
          line(-(per * lay.laneW) / 2 - 0.1, 0.1, W);
          line((per * lay.laneW) / 2 + 0.1, 0.1, W);
        }
      } else {
        if (e.type === 'street' && lay.park) {
          const eo = M / 2 + per * lay.laneW + 0.1;
          if (eo < hw - 1.6) {
            line(band(eo), 0.1, W);
            line(band(-eo), 0.1, W);
          }
        }
        for (let k = 1; k < per; k++) {
          line(band(M / 2 + lay.laneW * k), 0.14, W, [3, 6]);
          line(band(-(M / 2 + lay.laneW * k)), 0.14, W, [3, 6]);
        }
        if (e.type === 'avenue' || e.type === 'highway' || e.type === 'boulevard' || e.type === 'bridge') {
          const eo = M / 2 + per * lay.laneW + 0.15;
          if (eo < hw - 0.2) {
            line(band(eo), 0.12, W);
            line(band(-eo), 0.12, W);
          }
        }
      }
    }
    // crosswalks + stop bars + arrows at each end
    for (const end of ['A', 'B']) {
      const cw = e[`cw${end}`];
      const node = end === 'A' ? nA : nB;
      const sNear = end === 'A' ? s0 : s1;
      const dirIn = end === 'A' ? 1 : -1; // direction pointing away from the node along the edge param
      if (cw) {
        const zc = sNear + dirIn * (cw / 2);
        const f = edgeFrame(e, zc);
        const signal = !!node.signal;
        const x0 = -hw + 0.35, x1 = hw - 0.35;
        // transverse lines
        for (const z of [-cw / 2 + 0.16, cw / 2 - 0.16]) markRect(mb, f, (x0 + x1) / 2, z * dirIn, x1 - x0, 0.3, W);
        if (signal || e.type !== 'street') {
          // continental bars between the lines (skip median)
          const lanesC = [...lay.fwd, ...lay.back];
          for (let x = x0 + 0.45; x < x1 - 0.3; x += 1.2) {
            if (M && Math.abs(x) < M / 2 + 0.3) continue;
            const wd = lanesC.reduce((m, o) => Math.min(m, Math.abs(Math.abs(x - o) - 0.9)), 9);
            // worn unevenly: every bar its own age, the bars in the wheel paths scuffed down hardest
            const al = W[3] * (0.66 + hash2(e.id, Math.round(x * 10), 31) * 0.34) - 0.5 * Math.exp(-((wd / 0.55) ** 2));
            markRect(mb, f, x, 0, 0.6, cw - 0.7, [W[0], W[1], W[2], Math.max(0.18, al)]);
          }
        }
      }
      // stop bar on the incoming half (traffic arriving at this node); unsignalized junctions without a
      // crosswalk: stop line on the minor approaches (all-way among streets), see hasStopBar
      // a short link between two junction boxes (the staggered T pairs of the Cambridgeport grid) has no
      // room for a car to stop: its two half-width bars would sit offset in what reads as one wide
      // junction, so it carries none (the crosswalk lines, where there are any, still mark the edge)
      const shortLink = s1 - s0 < 9;
      if (hasStopBar(g, e, node, cw, shortLink)) {
        const zs = sNear + dirIn * ((cw || 0) + 1.1);
        if (zs > s0 && zs < s1) {
          const f = edgeFrame(e, zs);
          let a, c;
          if (e.oneway) {
            if (end === 'A') a = c = null;
            else {
              a = -(per * lay.laneW) / 2;
              c = (per * lay.laneW) / 2;
            }
          } else if (end === 'A') {
            a = -(M / 2 + per * lay.laneW);
            c = -M / 2 - 0.15;
          } else {
            a = M / 2 + 0.15;
            c = M / 2 + per * lay.laneW;
          }
          if (a !== null && a !== undefined) {
            markRect(mb, f, (a + c) / 2, 0, c - a, 0.45, W);
          }
          if (node.signal && a !== null && a !== undefined) {
            const nr = new RNG(`oil-${e.id}-${end}`);
            for (const o of [...lay.fwd, ...lay.back].filter((q) => q >= Math.min(a, c) && q <= Math.max(a, c))) {
              for (let k = 0; k < 3; k++) {
                const zz = zs + dirIn * nr.float(1.5, 26);
                if (zz <= s0 || zz >= s1) continue;
                const fo = edgeFrame(e, zz);
                decalRect(bat.get('decal:under', fo.x, fo.z, 'decal'), fo, o + nr.float(-0.3, 0.3), 0, nr.float(0.9, 1.4), nr.float(2, 3.6), DECAL.stain, [1, 1, 1, nr.float(0.22, 0.4)], 1, nr.float(-0.25, 0.25));
              }
            }
          }
          // turn arrows for multi-lane approaches at signals
          const nIn = e.oneway ? (end === 'B' ? per : 0) : per;
          const major = e.type === 'avenue' || e.type === 'boulevard' || e.type === 'bridge';
          if (node.signal && (nIn >= 2 || (nIn === 1 && major))) for (const back of [7, 31]) {
            const za = zs + dirIn * back;
            if (back > 7 && Math.abs(s1 - s0) < 70) continue;
            if (za > s0 && za < s1) {
              const fa = edgeFrame(e, za);
              for (let k = 0; k < nIn; k++) {
                let off;
                if (e.oneway) off = -(per * lay.laneW) / 2 + lay.laneW * (k + 0.5);
                else off = end === 'B' ? M / 2 + lay.laneW * (k + 0.5) : -(M / 2 + lay.laneW * (k + 0.5));
                const inner = e.oneway ? k === 0 : k === 0;
                const outer = k === nIn - 1;
                const kind = nIn === 1 ? DECAL.arrowS : inner ? DECAL.arrowSL : outer ? DECAL.arrowSR : DECAL.arrowS;
                // arrow points toward the node: travel direction = -dirIn along the edge param
                decalRect(bat.get('decal:over', fa.x, fa.z, 'decal'), fa, off, 0, ARROW_W, ARROW_L, kind, [...white.slice(0, 3), age], -dirIn);
              }
            }
          }
        }
      }
    }
  }

  // ---------------- mall-to-mall crosswalks across the junction box (Comm Ave) ----------------
  for (const e of g.edges) {
    if (!e.mall) continue;
    const age = 0.75 + hash2(e.id, 7, 98) * 0.25;
    const W2 = [...white.slice(0, 3), age];
    for (const end of ['A', 'B']) {
      const nid = end === 'A' ? e.a : e.b;
      const n = g.nodes[nid];
      if (n.inc.length < 3 || !n.inc.some((it) => it.edge !== e.id && g.edges[it.edge].mall)) continue;
      const S = end === 'A' ? e.setA : e.setB;
      if (S < 2) continue;
      const dir = end === 'A' ? 1 : -1;
      const sAt = (d) => (end === 'A' ? d : e.length - d);
      const half = e.mall.path + 0.2;
      const fm = edgeFrame(e, sAt(S / 2));
      const mb = (x, z) => bat.get('marks', x, z, 'mark');
      for (const lat of [-half, half]) markRect(mb, fm, lat, 0, 0.3, S - 0.4, W2);
      for (let d = 0.6; d < S - 0.4; d += 1.2) markRect(mb, edgeFrame(e, sAt(d)), 0, 0, 2 * half - 0.6, 0.6, W2);
      void dir;
    }
  }

  // ---------------- road decals: manholes, drains, patches ----------------
  const dens = quality.propDensity ?? 1;
  for (const e of g.edges) {
    const s0 = e.setA + 2, s1 = e.length - e.setB - 2;
    if (s1 - s0 < 6) continue;
    const lay = e.layout || laneLayout(e);
    const lanesOff = [...lay.fwd, ...lay.back];
    if (e.surface !== 'cobble' && lanesOff.length) {
      // narrow city streets are the most dug-up: denser covers, cuts and sealed cracks; arterials
      // (boulevards, avenues) still carry a cover, a cut or a valve in every near view
      const narrow = e.type === 'street' || e.width <= 12;
      const city = e.type !== 'highway' && e.type !== 'ramp' && !e.bridge;
      const M = e.median || 0;
      const hwE = e.width / 2;
      // clamp a lateral offset onto a carriageway (never under a raised median / mall)
      const onRoad = (o, half) => {
        const lim = hwE - half - 0.3;
        let v = Math.max(-lim, Math.min(lim, o));
        if (M > 0) {
          const inner = M / 2 + half + 0.4;
          if (Math.abs(v) < inner) v = (v < 0 ? -1 : 1) * Math.min(inner, lim);
        }
        return v;
      };
      for (let s = s0 + rng.float(3, 10); s < s1; s += (narrow ? rng.float(9, 18) : city ? rng.float(8, 17) : rng.float(10, 24)) / dens) {
        const f = edgeFrame(e, s);
        const off = onRoad(rng.pick(lanesOff) + rng.float(-0.6, 0.6), 0.4);
        const t = rng.float(0.82, 1.08);
        decalRect(bat.get('decal:over', f.x, f.z, 'decal'), { ...f, y: f.y }, off, 0, 0.8, 0.8, DECAL.manhole, [t, t * rng.float(0.96, 1), t * rng.float(0.9, 1), 1], 1, rng.float(0, 6.28));
      }
      // small water / gas valve covers near the curb lanes
      for (let s = s0 + rng.float(3, 9); s < s1; s += (city ? rng.float(8, 16) : rng.float(11, 22)) / dens) {
        const f = edgeFrame(e, s);
        const side = rng.bool() ? 1 : -1;
        const vs = rng.float(0.28, 0.4);
        decalRect(bat.get('decal:over', f.x, f.z, 'decal'), f, side * (hwE - rng.float(0.9, 2.2)), 0, vs, vs, DECAL.manhole, [0.9, 0.88, 0.85, 1], 1, rng.float(0, 6.28));
      }
      // utility patches (under the paint)
      // city streets carry a cut or a sealed crack every few metres (2-4 in any near view); highways fewer
      for (let s = s0 + rng.float(0, 6); s < s1; s += (narrow ? rng.float(4, 8) : city ? rng.float(5, 10) : rng.float(8, 18)) / dens) {
        const f = edgeFrame(e, s);
        const w = rng.float(1.2, Math.min(4, (e.width - M) * 0.4)), l = rng.float(1.5, 6);
        // mostly in the travel lanes (where they show), some anywhere across the carriageway
        const off = onRoad(rng.bool(0.7) ? rng.pick(lanesOff) + rng.float(-1, 1) : rng.float(-hwE, hwE), w / 2);
        // fresh (barely darker than the street: a dark slab reads as a missing tile) or sun-bleached
        // old (a shade lighter); flipped and mirrored at random so the few cut shapes never repeat
        const fresh = rng.bool(0.3);
        const t = fresh ? rng.float(0.96, 1.0) : rng.float(1.02, 1.1);
        const cellP = fresh ? (rng.bool() ? DECAL.patch : DECAL.patch3) : DECAL.patch2;
        decalRect(bat.get('decal:under', f.x, f.z, 'decal'), f, off, 0, w * (rng.bool() ? 1 : -1), l, cellP, [t, t, t * 0.98, rng.float(0.85, 1)], rng.bool() ? 1 : -1, rng.float(-0.03, 0.03));
      }
      // routed-and-sealed cracks: short transverse runs across part of a lane, or along a paving
      // joint beside a lane line (never down the middle of a lane); thin, faint and broken (the cell
      // itself has gaps), sparse on the arterials, never a continuous band across a lane
      const laneW = lay.laneW || 3.2;
      for (let s = s0 + rng.float(1, 6); s < s1; s += (narrow ? rng.float(6, 11) : city ? rng.float(16, 32) : rng.float(22, 44)) / dens) {
        const f = edgeFrame(e, s);
        const trans = rng.bool(0.5);
        const L = trans ? rng.float(1.1, 2.4) : rng.float(1.8, 3.6);
        const off = trans ? onRoad(rng.float(-hwE, hwE), L / 2) : onRoad(rng.pick(lanesOff) + (rng.bool() ? 1 : -1) * (laneW / 2 - rng.float(0.15, 0.35)), 0.2);
        const rot = trans ? Math.PI / 2 + rng.float(-0.3, 0.3) : rng.float(-0.04, 0.04);
        decalRect(bat.get('decal:under', f.x, f.z, 'decal'), f, off, 0, rng.float(0.2, 0.26) * (rng.bool() ? 1 : -1), L, rng.bool() ? DECAL.seal : DECAL.seal2, [1, 1, 1, rng.float(0.22, 0.36)], rng.bool() ? 1 : -1, rot);
      }
      // service-connection cuts (water / gas laterals) in the last lane before each curb, clear of the
      // gutter pan; own stream, so adding them leaves every other decal where it was
      if (city && e.width >= 8) {
        const sr = new RNG(`svc2-${e.id}`);
        for (const side of [-1, 1]) {
          for (let s = s0 + sr.float(1, 9); s < s1 - 1; s += sr.float(8, 15) / dens) {
            if (!sr.bool(0.6)) continue;
            const f = edgeFrame(e, s);
            const w = sr.float(0.9, 1.6), l = sr.float(1.3, 3.2);
            const fresh = sr.bool(0.55);
            const t = fresh ? sr.float(0.95, 1.0) : sr.float(1.02, 1.1);
            decalRect(bat.get('decal:under', f.x, f.z, 'decal'), f, side * (hwE - GUTTER_W - 0.12 - w / 2), 0, w * (sr.bool() ? 1 : -1), l, fresh ? DECAL.patch3 : DECAL.patch2, [t, t, t * 0.98, sr.float(0.8, 0.95)], sr.bool() ? 1 : -1, sr.float(-0.04, 0.04));
          }
        }
      }
      // arterial repairs: the avenues and boulevards carry a fewer, bigger and plainer set of cuts as well
      // (a re-laid lane bay, a valve pit, a curb-lane reinstatement), fresh ones a clear shade darker and
      // old ones sun-bleached, so a long avenue never reads as one flat sheet; own stream, as above
      if (city && !narrow && e.type !== 'bridge') {
        const ar = new RNG(`art-${e.id}`);
        for (let s = s0 + ar.float(2, 14); s < s1 - 2; s += ar.float(16, 34) / dens) {
          const f = edgeFrame(e, s);
          const curbLane = ar.bool(0.45);
          const w = curbLane ? ar.float(1.3, 2.2) : ar.float(1.6, 3.2), l = ar.float(1.2, 2.4) * w;
          const off = curbLane ? (ar.bool() ? 1 : -1) * (hwE - GUTTER_W - 0.15 - w / 2) : onRoad(ar.pick(lanesOff) + ar.float(-0.8, 0.8), w / 2);
          const fresh = ar.bool(0.45);
          const t = fresh ? ar.float(0.86, 0.92) : ar.float(1.06, 1.14);
          decalRect(bat.get('decal:under', f.x, f.z, 'decal'), f, off, 0, w * (ar.bool() ? 1 : -1), l, fresh ? (ar.bool() ? DECAL.patch : DECAL.patch3) : DECAL.patch2, [t, t, t * 0.98, ar.float(0.9, 1)], ar.bool() ? 1 : -1, ar.float(-0.03, 0.03));
        }
      }
      // oil stains in parking lanes
      if (e.parking) {
        for (let s = s0 + 3; s < s1; s += rng.float(6, 14) / dens) {
          const f = edgeFrame(e, s);
          const side = rng.bool() ? 1 : -1;
          decalRect(bat.get('decal:under', f.x, f.z, 'decal'), f, side * (e.width / 2 - 1.15), 0, 1.6, 2.8, DECAL.stain, [1, 1, 1, rng.float(0.35, 0.55)], 1, rng.float(-0.2, 0.2));
        }
      }
    }
  }
  // tyre wear across the big junction boxes: every through and left movement polishes and soils a band
  // along its path (soft grey bands that build up where the paths cross), so a wide box reads as a worn
  // crossing and not as an empty plain of asphalt
  for (const n of g.nodes) {
    if (!n.poly || n.inc.length < 3 || n.inc.some((it) => g.edges[it.edge].surface === 'cobble')) continue;
    let rad = 0;
    for (const p of n.poly) rad = Math.max(rad, Math.hypot(p.x - n.x, p.z - n.z));
    if (rad < BOX_WEAR_RADIUS) continue;
    const wr = new RNG(`tyre-${n.id}`);
    for (const l of g.lanes) {
      if (l.junction !== n.id || (l.turn !== 'straight' && l.turn !== 'left') || !l.pts || l.pts.length < 2) continue;
      const pts = resample2(l.pts, 3);
      const cum = cumLengths(pts), L = cum[cum.length - 1];
      if (L < 10) continue;
      const a0 = (l.turn === 'straight' ? 0.16 : 0.12) * wr.float(0.75, 1.15);
      // faded in and out over the first and last 4 m (the box rim, where the edge paint takes over)
      const al = cum.map((s) => a0 * Math.min(1, s / 4, (L - s) / 4));
      const row = (P, k) => P.map((p, i) => ({ x: p.x, y: 0.004, z: p.z, u: cum[i] / 2.3, v: k * 0.5, c: [0.92, 1.12, 1.9, k === 1 ? al[i] : 0] }));
      addRows(bat.get('bleed', n.x, n.z, 'decal'), [row(offsetPolylineMiter(pts, -1.25, 2), 0), row(pts, 1), row(offsetPolylineMiter(pts, 1.25, 2), 2)]);
    }
  }
  // utility covers in the junction boxes
  for (const n of g.nodes) {
    if (!n.poly || n.inc.length < 3 || n.inc.every((it) => g.edges[it.edge].surface === 'cobble')) continue;
    const nr = new RNG(`jct-${n.id}`);
    const k = nr.int(1, 2);
    for (let i = 0; i < k; i++) {
      const f = { x: n.x + nr.float(-3, 3), z: n.z + nr.float(-3, 3), y: 0, tx: 1, tz: 0, nx: 0, nz: 1 };
      decalRect(bat.get('decal:over', f.x, f.z, 'decal'), f, 0, 0, 0.8, 0.8, DECAL.manhole, [1, 1, 1, 1], 1, nr.float(0, 6.28));
    }
    // junction-box wear: turning traffic polishes and soils the middle of the box, and utility cuts
    // leave patched rectangles, so the box never reads as one untouched plane
    let rad = 0;
    for (const p of n.poly) rad = Math.max(rad, Math.hypot(p.x - n.x, p.z - n.z));
    const f0 = { x: n.x, z: n.z, y: 0, tx: 1, tz: 0, nx: 0, nz: 1 };
    const sz = Math.min(14, rad * 0.9);
    decalRect(bat.get('decal:under', n.x, n.z, 'decal'), f0, nr.float(-1, 1), nr.float(-1, 1), sz, sz * nr.float(0.7, 1), DECAL.stain, [1, 1, 1, 0.5], 1, nr.float(0, 6.28));
    for (const it of n.inc) {
      const e = g.edges[it.edge];
      if (e.width < 9) continue;
      // grime fan where each approach's lanes enter the box
      const fo = { x: n.x + it.d.x * Math.min(rad * 0.55, 6), z: n.z + it.d.z * Math.min(rad * 0.55, 6), y: 0, tx: it.d.x, tz: it.d.z, nx: -it.d.z, nz: it.d.x };
      decalRect(bat.get('decal:under', fo.x, fo.z, 'decal'), fo, nr.float(-1.5, 1.5), 0, e.width * 0.55, nr.float(3, 5), DECAL.stain, [1, 1, 1, 0.3], 1, nr.float(-0.25, 0.25));
    }
    // utility cuts in the box: mostly small (a valve or a service lateral), now and then a longer
    // trench; most of them old and sun-bleached, the fresh ones only a shade darker and part-faded
    const np = rad > 9 ? nr.int(1, 3) : nr.int(0, 1);
    for (let i = 0; i < np; i++) {
      const fresh = nr.bool(0.35);
      const t = fresh ? nr.float(0.96, 1.0) : nr.float(1.02, 1.1);
      const big = nr.bool(0.3);
      const w = big ? nr.float(1.4, 2.6) : nr.float(0.7, 1.5), l = big ? nr.float(3, 5) : nr.float(1, 2.4);
      decalRect(bat.get('decal:under', n.x, n.z, 'decal'), f0, nr.float(-rad, rad) * 0.45, nr.float(-rad, rad) * 0.45, w * (nr.bool() ? 1 : -1), l, fresh ? (nr.bool() ? DECAL.patch : DECAL.patch3) : DECAL.patch2, [t, t, t * 0.98, nr.float(0.7, 0.9)], 1, nr.float(0, 3.14));
    }
  }
  info.tramways = buildTramways(g);
  return info;
}

/** Polyline with extra points so no segment is longer than `step` (originals kept). */
function resample2(pts, step) {
  const out = [pts[0]];
  for (let i = 1; i < pts.length; i++) {
    const a = pts[i - 1], b = pts[i];
    const k = Math.max(1, Math.ceil(Math.hypot(b.x - a.x, b.z - a.z) / step));
    for (let j = 1; j <= k; j++) out.push({ x: a.x + ((b.x - a.x) * j) / k, z: a.z + ((b.z - a.z) * j) / k });
  }
  return out;
}

/**
 * Tram reservation between a0 and a1 along e: granite curbs round a ballast bed just above the
 * street, rounded noses at the crosswalks, and a concrete platform (tactile edge) beside each far-side
 * station stop, where the outline bulges out over the swung-out lanes.
 */
function tramReservation(bat, info, e, a0, a1) {
  const c = resample2(slicePolyline(e.pts, e.cum, a0, a1), 2);
  const cc = cumLengths(c);
  const mid = c[Math.floor(c.length / 2)];
  const half = e.median / 2;
  const N = offsetPolylineMiter(c, 1, 2).map((q, i) => ({ x: q.x - c[i].x, z: q.z - c[i].z }));
  const hl = c.map((_, i) => half + tramBump(e, -1, a0 + cc[i])), hr = c.map((_, i) => half + tramBump(e, 1, a0 + cc[i]));
  const at = (i, o) => ({ x: c[i].x + N[i].x * o, z: c[i].z + N[i].z * o });
  const L = c.map((_, i) => at(i, -hl[i])), R = c.map((_, i) => at(i, hr[i]));
  // blunt rounded nose (half-ellipse, 1.6 m deep so it stays clear of the crosswalk) across the end at
  // point i, from lateral offset `from` to `to` (signed, + = right of the edge direction): its points
  // between angles a and b (0 = the `from` side, PI = the `to` side)
  const arc = (i, fwd, from, to, a, b, k = 4) => {
    const j = fwd > 0 ? Math.max(0, i - 1) : Math.min(c.length - 1, i + 1);
    const dx = c[i].x - c[j].x, dz = c[i].z - c[j].z, l = Math.hypot(dx, dz) || 1;
    const cen = (from + to) / 2, rl = (to - from) / 2, rf = Math.min(Math.abs(rl), 1.6);
    const pts = [];
    for (let q = 0; q <= k; q++) {
      const ang = a + ((b - a) * q) / k, la = cen - rl * Math.cos(ang), f = rf * Math.sin(ang);
      pts.push({ x: c[i].x + N[i].x * la + (dx / l) * f, z: c[i].z + N[i].z * la + (dz / l) * f });
    }
    return pts;
  };
  const angAt = (from, to, target) => Math.acos(Math.max(-1, Math.min(1, ((from + to) / 2 - target) / ((to - from) / 2))));
  const n = c.length - 1;
  const fN = -hl[n], tN = hr[n], f0 = hr[0], t0 = -hl[0];
  const ring = [...L, ...arc(n, 1, fN, tN, Math.PI / 8, (7 * Math.PI) / 8, 6), ...R.slice().reverse(), ...arc(0, -1, f0, t0, Math.PI / 8, (7 * Math.PI) / 8, 6)];
  const facing = polyArea(ring) < 0 ? -1 : 1;
  const cb = bat.get('curb', mid.x, mid.z), gb = bat.get('gutter', mid.x, mid.z), bb = bat.get('ballast', mid.x, mid.z);
  // the ballast bed fills the whole outline (the curbs stand on its rim)
  addPoly(bb, ring, null, TRAM_BED_Y, (x, z) => [x / 2.4, z / 2.4]);
  // The rails leave the reservation through its ends and cross the junction at grade, so each nose is
  // open across the track envelope (both tracks plus the car body): the curb runs as two pieces, one per
  // side, each ending in a short return stub at the nose. A median too narrow for stubs has none.
  const gap = TRAM_TRACK_OFF + TRAM_ENVELOPE;
  const stubs = Math.min(hl[0], hr[0], hl[n], hr[n]) - gap >= 0.4;
  const leftEnd = arc(n, 1, fN, tN, 0, angAt(fN, tN, -gap)).slice(1), rightEnd = arc(n, 1, fN, tN, angAt(fN, tN, gap), Math.PI).slice(0, -1);
  const rightStart = arc(0, -1, f0, t0, 0, angAt(f0, t0, gap)).slice(1), leftStart = arc(0, -1, f0, t0, angAt(f0, t0, -gap), Math.PI).slice(0, -1);
  const pieces = stubs
    ? [
        [...leftStart, ...L, ...leftEnd],
        [...rightEnd, ...R.slice().reverse(), ...rightStart],
      ]
    : [L, R.slice().reverse()];
  for (const pc of pieces) {
    if (pc.length < 2) continue;
    const inner = offsetPolylineMiter(pc, -facing * CURB_TOP_W, 2);
    curbProfile(cb, pc, pc.map(() => CURB), inner, pc.map(() => CURB), facing);
    gutterStrip(gb, pc, facing);
    // inner face of the curb, down to the track bed
    addWall(cb, inner, CURB, TRAM_BED_Y - 0.01, -facing, 1 / TILE.curb, 1 / 0.9);
    // end faces of the curb where it stops at the track gap
    for (const [o, q, toward] of [
      [pc[0], inner[0], pc[1]],
      [pc[pc.length - 1], inner[inner.length - 1], pc[pc.length - 2]],
    ]) {
      const dx = q.x - o.x, dz = q.z - o.z;
      const side = -dz * (o.x - toward.x) + dx * (o.z - toward.z) >= 0 ? 1 : -1;
      addWall(cb, [o, q], CURB, TRAM_BED_Y - 0.01, side, 1 / TILE.curb, 1 / 0.9);
    }
    info.curbLines.push(pc);
  }
  // the bed's 4 cm lip down to the street across each open nose
  const lips = stubs
    ? [arc(n, 1, fN, tN, angAt(fN, tN, -gap), angAt(fN, tN, gap), 6), arc(0, -1, f0, t0, angAt(f0, t0, gap), angAt(f0, t0, -gap), 6)]
    : [arc(n, 1, fN, tN, 0, Math.PI, 8), arc(0, -1, f0, t0, 0, Math.PI, 8)];
  for (const lip of lips) addWall(bb, lip, TRAM_BED_Y, -0.01, facing, 1 / 2.4, 1 / 2.4);
  e.tramBed = [a0, a1];
  // platforms: concrete at curb height from 35 cm outside the curb line of the plain reservation out
  // to the bulged curb, with a tactile strip along the track edge
  const pin = half - CURB_TOP_W - TRAM_PLATFORM_PIN;
  for (const t of e.tramStops || []) {
    const sg = t.side, hs = sg > 0 ? hr : hl;
    const rows = [[], []], tac = [[], []], edgePts = [];
    for (let i = 0; i < c.length; i++) {
      const outer = hs[i] - CURB_TOP_W;
      if (outer - pin < 1.2) continue;
      const u = cc[i] / TILE.concrete;
      const pi = at(i, sg * pin), po = at(i, sg * outer), pt = at(i, sg * (pin + 0.6));
      rows[0].push({ ...pi, y: CURB, u, v: 0 });
      rows[1].push({ ...po, y: CURB, u, v: (outer - pin) / TILE.concrete });
      tac[0].push({ ...pi, y: CURB + 0.004, u: cc[i] / 0.6, v: 0 });
      tac[1].push({ ...pt, y: CURB + 0.004, u: cc[i] / 0.6, v: 1 });
      edgePts.push(pi);
    }
    if (rows[0].length < 3) continue;
    const pm = rows[0][Math.floor(rows[0].length / 2)];
    addRows(bat.get('concrete', pm.x, pm.z), rows);
    addRows(bat.get('tactile', pm.x, pm.z), tac);
    // track-side face of the platform, down to the bed
    addWall(cb, edgePts, CURB, TRAM_BED_Y - 0.01, -sg, 1 / TILE.curb, 1 / 0.9);
    // blunt ends
    for (const k of [0, rows[0].length - 1]) addWall(cb, [rows[0][k], rows[1][k]], CURB, TRAM_BED_Y - 0.01, k ? sg : -sg, 1 / TILE.curb, 1 / 0.9);
  }
}

/**
 * Tram reservations chained along their road through junctions, for the transit system:
 * [{ name, width, bedY, trackOffset, pts:[{x,y,z}], len, edges:[id], beds:[[s0, s1]], stops:[{ name,
 *   s0, s1, side, dir, x, z, travel:{x,z}, face:{x,z}, inner, outer, height, edge, node }] }].
 * s runs along the chain (pts); beds are the curbed stretches (the track crosses junctions at grade
 * between them); side +1 = right of the chain direction; dir = direction of travel the platform serves
 * (+1 along the chain; trams keep right, so dir = side); inner / outer = lateral extent of the full-width
 * platform from the centreline (outer at the road face of its curb); travel = unit travel direction served, face = from platform toward track.
 * ends: [{ s, x, z, dir:{x,z}, kind }] for s = 0 and s = len, dir pointing out of the line, kind 'portal'
 * (the line enters the subway there: cars appear / vanish inside the portal), 'hidden' (it runs on past
 * the built map), 'terminus' (cars change ends) or 'open' (not authored); portal = the portal end or null.
 * The bed-end curbs are open across the track envelope (TRAM_TRACK_OFF + TRAM_ENVELOPE either side of the
 * centreline), so the rails run out of the reservation and over the junction at grade.
 */
function buildTramways(g) {
  const used = new Set(), out = [];
  const next = (nodeId, e) => {
    const n = g.nodes[nodeId];
    const cand = n.inc.map((it) => g.edges[it.edge]).filter((o) => o.tram && o !== e && o.tram === e.tram && !used.has(o.id));
    return cand.length === 1 ? cand[0] : null;
  };
  for (const e0 of g.edges) {
    if (!e0.tram || used.has(e0.id)) continue;
    used.add(e0.id);
    const chain = [{ e: e0, rev: false }];
    for (let at = e0.b, cur = e0; ; ) {
      const o = next(at, cur);
      if (!o) break;
      used.add(o.id);
      const rev = o.b === at;
      chain.push({ e: o, rev });
      at = rev ? o.a : o.b;
      cur = o;
    }
    for (let at = e0.a, cur = e0; ; ) {
      const o = next(at, cur);
      if (!o) break;
      used.add(o.id);
      const rev = o.a === at;
      chain.unshift({ e: o, rev });
      at = rev ? o.b : o.a;
      cur = o;
    }
    const pts = [], stops = [], beds = [];
    let sAcc = 0;
    for (const { e, rev } of chain) {
      const ep = rev ? e.pts.slice().reverse() : e.pts;
      for (let i = pts.length ? 1 : 0; i < ep.length; i++) pts.push({ x: ep[i].x, y: TRAM_BED_Y, z: ep[i].z });
      const half = e.median / 2;
      for (const t of e.tramStops || []) {
        // full-width stretch of the platform along the edge
        const a = t.end === 'A' ? t.z0 + t.lead : t.z0, b = t.end === 'A' ? t.z1 : t.z1 - t.lead;
        const sa = rev ? e.length - b : a, sb = rev ? e.length - a : b;
        const sideC = rev ? -t.side : t.side;
        const f = edgeFrame(e, (a + b) / 2);
        const offMid = t.side * (half + t.platform / 2 - CURB_TOP_W - TRAM_PLATFORM_PIN / 2);
        // travel direction served, and the platform's facing toward its track
        const tx = (rev ? -f.tx : f.tx) * sideC, tz = (rev ? -f.tz : f.tz) * sideC;
        stops.push({
          name: t.name, s0: sAcc + sa, s1: sAcc + sb, side: sideC, dir: sideC,
          x: f.x + f.nx * offMid, z: f.z + f.nz * offMid, travel: { x: tx, z: tz }, face: { x: tz, z: -tx },
          // (outer: the road face of the curb, so a deck laid over the platform covers the curb top and
          // its back face drops flush onto the gutter: one kerb, not the curb and a second step behind it)
          inner: half - CURB_TOP_W - TRAM_PLATFORM_PIN, outer: half + t.platform, height: CURB, edge: e.id, node: t.node,
        });
      }
      if (e.tramBed) beds.push(rev ? [sAcc + e.length - e.tramBed[1], sAcc + e.length - e.tramBed[0]] : [sAcc + e.tramBed[0], sAcc + e.tramBed[1]]);
      sAcc += e.length;
    }
    stops.sort((p, q) => p.s0 - q.s0);
    beds.sort((p, q) => p[0] - q[0]);
    // what lies past each end: the authored end nearest each chain end (within 60 m), else 'open'
    const P0 = pts[0], P1 = pts[pts.length - 1];
    const outward = (a, b) => {
      const l = Math.hypot(a.x - b.x, a.z - b.z) || 1;
      return { x: (a.x - b.x) / l, z: (a.z - b.z) / l };
    };
    const ends = [
      { s: 0, x: P0.x, z: P0.z, dir: outward(P0, pts[1]), kind: 'open' },
      { s: sAcc, x: P1.x, z: P1.z, dir: outward(P1, pts[pts.length - 2]), kind: 'open' },
    ];
    for (const en of e0.tram.ends || []) {
      const x = en.at[0], z = -en.at[1];
      const d0 = Math.hypot(x - P0.x, z - P0.z), d1 = Math.hypot(x - P1.x, z - P1.z);
      if (Math.min(d0, d1) <= 60) ends[d0 <= d1 ? 0 : 1].kind = en.kind;
    }
    const portal = ends.find((en) => en.kind === 'portal') || null;
    out.push({ name: e0.name, width: e0.median, bedY: TRAM_BED_Y, trackOffset: TRAM_TRACK_OFF, pts, len: sAcc, edges: chain.map((k) => k.e.id), beds, stops, ends, portal });
  }
  return out;
}

/** Index runs [i0, i1, flag] of consecutive segments of `ss` sharing pred(segment midpoint). */
function runsOf(ss, pred) {
  const out = [];
  let i0 = 0, cur = null;
  for (let i = 0; i + 1 < ss.length; i++) {
    const v = pred((ss[i] + ss[i + 1]) / 2);
    if (cur === null) cur = v;
    else if (v !== cur) {
      out.push([i0, i, cur]);
      i0 = i;
      cur = v;
    }
  }
  if (cur !== null) out.push([i0, ss.length - 1, cur]);
  return out;
}

function setCol(b, v, k) {
  b.col[v * 4] = k;
  b.col[v * 4 + 1] = k;
  b.col[v * 4 + 2] = k * 1.01;
}

/** Soldier-course brick band between polylines a and c (heights ys, along distances s). */
function soldierBand(bat, a, c, ys, s) {
  if (a.length < 2) return;
  const mid = a[Math.floor(a.length / 2)];
  addRows(bat.get('soldier', mid.x, mid.z), [
    a.map((p, i) => ({ x: p.x, y: ys[i], z: p.z, u: s[i] / 1.6, v: 0 })),
    c.map((p, i) => ({ x: p.x, y: ys[i], z: p.z, u: s[i] / 1.6, v: 1 })),
  ]);
}

/** Soft soil / worn-turf bleed on grass: alpha `a` at pts fading to 0 at `w` toward `side`. */
export function bleedStrip(bat, pts, ys, side, w = 0.38, a = 0.55, simple = false) {
  if (pts.length < 2) return;
  const out = offsetPolylineMiter(pts, side * w, 2);
  const cum = cumLengths(pts);
  const mid = pts[Math.floor(pts.length / 2)];
  if (simple) {
    // one quad strip (linear fade): for thin spills where the soft core row is not worth the triangles
    addRows(bat.get('bleed', mid.x, mid.z, 'decal'), [
      pts.map((p, i) => ({ x: p.x, y: ys[i] + 0.003, z: p.z, u: cum[i] / 2.3, v: 0, c: [1, 1, 1, a] })),
      out.map((p, i) => ({ x: p.x, y: ys[i] + 0.003, z: p.z, u: cum[i] / 2.3, v: w / 2.3, c: [1, 1, 1, 0] })),
    ]);
    return;
  }
  const core = offsetPolylineMiter(pts, side * Math.min(0.09, w * 0.3), 2);
  addRows(bat.get('bleed', mid.x, mid.z, 'decal'), [
    pts.map((p, i) => ({ x: p.x, y: ys[i] + 0.003, z: p.z, u: cum[i] / 2.3, v: 0, c: [1, 1, 1, Math.min(0.9, a * 1.45)] })),
    core.map((p, i) => ({ x: p.x, y: ys[i] + 0.003, z: p.z, u: cum[i] / 2.3, v: 0.04, c: [1, 1, 1, a] })),
    out.map((p, i) => ({ x: p.x, y: ys[i] + 0.003, z: p.z, u: cum[i] / 2.3, v: w / 2.3, c: [1, 1, 1, 0] })),
  ]);
}

/** Fallen-leaf decals drifted against a line (curb, path edge), placed on the `side` of `pts`. */
export function leafScatter(bat, pts, ys, side, seed, { every = [5, 14], off = 0.22, w = 0.5, l = 0.85, p = 0.45, dens = 1 } = {}) {
  if (pts.length < 2 || dens <= 0) return;
  const rng = new RNG(seed);
  const cum = cumLengths(pts);
  const tot = cum[cum.length - 1];
  let i = 0;
  for (let s = rng.float(0, every[1]); s < tot; s += rng.float(every[0], every[1]) / dens) {
    if (!rng.bool(p)) continue;
    while (i < pts.length - 2 && cum[i + 1] < s) i++;
    const a = pts[i], c = pts[i + 1];
    const L = cum[i + 1] - cum[i];
    if (L < 1e-3) continue;
    const t = Math.min(1, Math.max(0, (s - cum[i]) / L));
    const tx = (c.x - a.x) / L, tz = (c.z - a.z) / L;
    const f = { x: a.x + (c.x - a.x) * t, z: a.z + (c.z - a.z) * t, y: ys[i] + (ys[i + 1] - ys[i]) * t + 0.006, tx, tz, nx: -tz, nz: tx };
    const n = rng.bool(0.4) ? rng.int(2, 3) : 1;
    for (let k = 0; k < n; k++) {
      // each drift its own ripeness and dryness, size and lie
      const tt = rng.float(0.74, 1.08);
      const col = [tt * rng.float(0.95, 1.1), tt * rng.float(0.84, 1.04), tt * rng.float(0.72, 1.0), rng.float(0.7, 1)];
      decalRect(bat.get('decal:over', f.x, f.z, 'decal'), f, side * (off + rng.float(-0.08, 0.1) * (k + 1)), k ? rng.float(-0.9, 0.9) : 0, w * rng.float(0.7, 1.25) * (rng.bool() ? 1 : -1), l * rng.float(0.6, 1.5), DECAL.leaves, col, -side, rng.float(-0.45, 0.45));
    }
  }
}

/** Worn desire line across a lawn: soil showing through, strongest along the centre line. */
export function wornLine(bat, pts, ys, w = 0.9, a = 0.5, col = [1, 1, 1]) {
  if (pts.length < 2) return;
  const L = offsetPolylineMiter(pts, -w / 2, 2), R = offsetPolylineMiter(pts, w / 2, 2);
  const cum = cumLengths(pts);
  const tot = cum[cum.length - 1];
  const mid = pts[Math.floor(pts.length / 2)];
  const row = (arr, v, al) => arr.map((p, i) => ({ x: p.x, y: ys[i] + 0.003, z: p.z, u: cum[i] / 2.3, v, c: [...col, al * Math.min(1, cum[i] / 3, (tot - cum[i]) / 3)] }));
  addRows(bat.get('bleed', mid.x, mid.z, 'decal'), [row(L, 0, 0), row(pts, w / 4.6, a), row(R, w / 2.3, 0)]);
}

/** Stone dust kicked over the edging onto the lawn (`side` outward from path edge `pts`): it thins out
 * pebble by pebble (the spill shader discards against the vertex alpha), so the edge is never a ruled line. */
export function gravelSpill(bat, pts, ys, side, hw, w = 0.5) {
  if (pts.length < 2) return;
  const a = offsetPolylineMiter(pts, side * 0.17, 2), c = offsetPolylineMiter(pts, side * (0.17 + w), 2);
  const cum = cumLengths(pts);
  const mid = pts[Math.floor(pts.length / 2)];
  const vv = (off) => 4 + (side * (hw + off)) / TILE.path;
  addRows(bat.get('pathSpill', mid.x, mid.z, 'decal'), [
    a.map((p, i) => ({ x: p.x, y: ys[i] + 0.005, z: p.z, u: cum[i] / TILE.path, v: vv(0.17), c: [1, 1, 1, 0.9] })),
    c.map((p, i) => ({ x: p.x, y: ys[i] + 0.005, z: p.z, u: cum[i] / TILE.path, v: vv(0.17 + w), c: [1, 1, 1, 0] })),
  ]);
}

/** Raised square kerb ring (top + both faces), e.g. a granite tree-pit surround. */
export function raisedRing(b, f, h0, h1, y, h, c = undefined) {
  squareRing(b, f, h0, h1, y + h, 1.2, null, c);
  const P = (a, l) => ({ x: f.x + f.nx * a + f.tx * l, z: f.z + f.nz * a + f.tz * l });
  for (const [hh, out] of [[h1, 1], [h0, -1]]) {
    const loop = [P(-hh, -hh), P(hh, -hh), P(hh, hh), P(-hh, hh)];
    const fac = (polyArea(loop) < 0 ? -1 : 1) * out;
    const v0 = b.pos.length / 3;
    addWall(b, [...loop, loop[0]], y + h, y - 0.01, fac, 1, 1);
    if (b.col) for (let v = v0; v < b.pos.length / 3; v++) setCol(b, v, (v - v0) % 4 < 2 ? 0.32 : 0.7);
  }
}

/** Flat square ring (four mitred quads) around frame f: half sizes h0 (inner) .. h1 (outer). */
export function squareRing(b, f, h0, h1, y, uvScale = 1, vIn = null, c = undefined) {
  const P = (a, l) => ({ x: f.x + f.nx * a + f.tx * l, z: f.z + f.nz * a + f.tz * l });
  const rot = [(a, l) => [a, l], (a, l) => [-l, a], (a, l) => [-a, -l], (a, l) => [l, -a]];
  const vv = vIn ?? (h1 - h0) / uvScale;
  for (const R of rot) {
    const q = (a, l, u, v) => ({ ...P(...R(a, l)), y, u, v, c });
    addRows(b, [
      [q(-h1, h1, -h1 / uvScale, 0), q(h1, h1, h1 / uvScale, 0)],
      [q(-h0, h0, -h0 / uvScale, vv), q(h0, h0, h0 / uvScale, vv)],
    ]);
  }
}

/** One sloped face of an extruded profile along centreline c: from lateral/height (o0,h0) to (o1,h1). */
function addProfileFace(b, c, cc, o0, h0, o1, h1) {
  const P0 = offsetPolylineMiter(c, o0, 2), P1 = offsetPolylineMiter(c, o1, 2);
  const dO = o1 - o0, dH = h1 - h0, l = Math.hypot(dO, dH) || 1;
  const nl = -dH / l, nu = dO / l; // outward normal in (lateral, up)
  const base = b.pos.length / 3;
  for (let i = 0; i < c.length; i++) {
    const a = c[Math.max(0, i - 1)], d = c[Math.min(c.length - 1, i + 1)];
    const tx = d.x - a.x, tz = d.z - a.z, tl = Math.hypot(tx, tz) || 1;
    const rx = -tz / tl, rz = tx / tl;
    for (const [p, h] of [[P0[i], h0], [P1[i], h1]]) {
      vtx(b, p.x, h, p.z, rx * nl, nu, rz * nl, cc[i] / 2, h);
      if (b.col) b.col.push(1, 1, 1, 1);
    }
  }
  for (let i = 1; i < c.length; i++) {
    const i0 = base + (i - 1) * 2, i1 = i0 + 1, i2 = base + i * 2, i3 = i2 + 1;
    // pick winding from the geometric normal vs the intended one
    const p = b.pos;
    const ax = p[i2 * 3] - p[i0 * 3], ay = p[i2 * 3 + 1] - p[i0 * 3 + 1], az = p[i2 * 3 + 2] - p[i0 * 3 + 2];
    const bx = p[i1 * 3] - p[i0 * 3], by = p[i1 * 3 + 1] - p[i0 * 3 + 1], bz = p[i1 * 3 + 2] - p[i0 * 3 + 2];
    const gx = ay * bz - az * by, gy = az * bx - ax * bz, gz = ax * by - ay * bx;
    const dot = gx * b.nor[i0 * 3] + gy * b.nor[i0 * 3 + 1] + gz * b.nor[i0 * 3 + 2];
    if (dot >= 0) b.idx.push(i0, i2, i1, i1, i2, i3);
    else b.idx.push(i0, i1, i2, i1, i3, i2);
  }
}

/** +1 when the road (roadRef side) lies to the right of travel along pts. */
function curbFacing(pts, roadRef) {
  const m = Math.floor((pts.length - 1) / 2);
  const a = pts[m], c = pts[m + 1];
  const nx = -(c.z - a.z), nz = c.x - a.x;
  const mx = (a.x + c.x) / 2, mz = (a.z + c.z) / 2;
  return (roadRef.x - mx) * nx + (roadRef.z - mz) * nz >= 0 ? 1 : -1;
}

/**
 * Granite curb: vertical face toward the road (darkened at its foot), a 45 degree arris bevel that
 * catches the light, and the flat top band out to `inner` (the sidewalk starts there).
 * s: optional along-distances for texture continuity.
 */
function curbProfile(b, pts, ys, inner, innerYs, facing, s) {
  if (pts.length < 2) return;
  const cum = s || cumLengths(pts);
  const bev = offsetPolylineMiter(pts, -facing * CURB_BEVEL, 2);
  const v0 = b.pos.length / 3;
  addWall(b, pts, ys.map((y) => Math.max(0, y - CURB_BEVEL)), -0.03, facing, 1 / TILE.curb, 1 / 0.9);
  // the face samples the splash-streaked rows of the curb texture (v + 0.5)
  for (let v = v0; v < b.pos.length / 3; v++) b.uv[v * 2 + 1] += 0.5;
  // split face: weathered mid tone, road grime and a contact shadow toward the foot
  if (b.col) {
    for (let v = v0; v < b.pos.length / 3; v += 4) {
      setCol(b, v, 0.24);
      setCol(b, v + 1, 0.24);
      setCol(b, v + 2, 0.86);
      setCol(b, v + 3, 0.86);
    }
  }
  const lit = [1.3, 1.3, 1.26, 1];
  const vb = b.pos.length / 3;
  addRows(b, [
    pts.map((p, i) => ({ x: p.x, y: Math.max(0, ys[i] - CURB_BEVEL), z: p.z, u: cum[i] / TILE.curb, v: 0, c: [0.98, 0.98, 0.97, 1] })),
    bev.map((p, i) => ({ x: p.x, y: ys[i], z: p.z, u: cum[i] / TILE.curb, v: CURB_BEVEL / TILE.granite, c: lit })),
  ]);
  // bevel normals: halfway between up and the face normal (the arris catches the light)
  for (let i = 0; i < pts.length; i++) {
    const a = pts[Math.max(0, i - 1)], c = pts[Math.min(pts.length - 1, i + 1)];
    const tx = c.x - a.x, tz = c.z - a.z, l = Math.hypot(tx, tz) || 1;
    const nx = (-tz / l) * facing * 0.6, nz = (tx / l) * facing * 0.6;
    for (const k of [vb + i, vb + pts.length + i]) {
      b.nor[k * 3] = nx;
      b.nor[k * 3 + 1] = 0.8;
      b.nor[k * 3 + 2] = nz;
    }
  }
  // flat top, ending in a dark joint against the walk
  const jt = offsetPolylineMiter(inner, facing * 0.022, 2);
  addRows(b, [
    bev.map((p, i) => ({ x: p.x, y: ys[i], z: p.z, u: cum[i] / TILE.curb, v: CURB_BEVEL / TILE.granite, c: [1.04, 1.04, 1.02, 1] })),
    jt.map((p, i) => ({ x: p.x, y: innerYs[i], z: p.z, u: cum[i] / TILE.curb, v: (CURB_TOP_W - 0.022) / TILE.granite, c: [0.86, 0.86, 0.85, 1] })),
    inner.map((p, i) => ({ x: p.x, y: innerYs[i], z: p.z, u: cum[i] / TILE.curb, v: CURB_TOP_W / TILE.granite, c: [0.36, 0.36, 0.36, 1] })),
  ]);
}

/** Concrete gutter pan on the road side of a curb line: dark seam at the asphalt, grime at the curb. */
function gutterStrip(b, pts, facing, s) {
  if (pts.length < 2) return;
  const cum = s || cumLengths(pts);
  const out = offsetPolylineMiter(pts, facing * GUTTER_W, 2);
  const seam = offsetPolylineMiter(pts, facing * (GUTTER_W - 0.025), 2);
  const shade = offsetPolylineMiter(pts, facing * 0.1, 2);
  const row = (arr, off, c) => arr.map((p, i) => ({ x: p.x, y: 0.004, z: p.z, u: cum[i] / 3, v: (GUTTER_W - off) / 3, c }));
  addRows(b, [row(out, GUTTER_W, [0.32, 0.32, 0.33, 1]), row(seam, GUTTER_W - 0.025, [1.0, 1.0, 0.98, 1]), row(shade, 0.1, [0.8, 0.78, 0.75, 1]), row(pts, 0, [0.36, 0.35, 0.33, 1])]);
}

const PAINT_RANK = { lane: 0, street: 1, avenue: 2, boulevard: 3, bridge: 3, ramp: 3, highway: 4 };

/** The stop bar rule of the markings pass: does edge end `end` (node `node`) carry one? */
function hasStopBar(g, e, node, cw, shortLink) {
  if (e.markings === 'none' || shortLink) return false;
  const rank = (t) => PAINT_RANK[t] ?? 1;
  const minorApproach = !cw && !node.signal && node.inc.length >= 3 && (node.inc.some((it) => rank(g.edges[it.edge].type) > rank(e.type)) || node.inc.every((it) => g.edges[it.edge].type === 'street'));
  return !!(cw || node.signal || minorApproach);
}

/**
 * How far an edge's lines may carry on into the box at end `end` (its rim at edge distance sRim): a
 * function of the line's lateral offset giving metres toward the node, or null where they may not
 * (a crosswalk or stop bar at that end, a median, tram, bridge, cobbles, no box).
 */
function boxReach(g, e, end, sRim) {
  const node = g.nodes[end === 'A' ? e.a : e.b];
  if (!node.poly || node.inc.length < 3 || e[`cw${end}`] || e.median > 0 || e.tram || e.bridge || e.surface === 'cobble') return null;
  if (e.type !== 'avenue' && e.type !== 'street' && e.type !== 'boulevard') return null;
  if (hasStopBar(g, e, node, 0, e.length - e.setA - e.setB < 9)) return null;
  const it = node.inc.find((q) => q.edge === e.id && q.out === (end === 'A' ? 1 : -1));
  const S = end === 'A' ? e.setA : e.setB;
  if (!it || S < 3) return null;
  const f = edgeFrame(e, sRim);
  const ux = end === 'A' ? -f.tx : f.tx, uz = end === 'A' ? -f.tz : f.tz; // from the rim toward the node
  // every other leg's carriageway but the one straight across
  const others = node.inc.filter((o) => o !== it && o.d.x * it.d.x + o.d.z * it.d.z > -0.9);
  if (!others.length) return null;
  return (off) => {
    const rx = f.x + f.nx * off, rz = f.z + f.nz * off;
    let q = S - 1.5;
    for (const o of others) {
      if (Math.abs((rx - node.x) * o.p.x + (rz - node.z) * o.p.z) <= o.hw) return 0;
      const den = ux * o.d.z - uz * o.d.x;
      if (Math.abs(den) < 1e-6) continue;
      let enter = Infinity;
      for (const sg of [1, -1]) {
        const bx = node.x + o.p.x * o.hw * sg, bz = node.z + o.p.z * o.hw * sg;
        const t = ((bx - rx) * o.d.z - (bz - rz) * o.d.x) / den;
        if (t > 0) enter = Math.min(enter, t);
      }
      q = Math.min(q, enter - 1);
    }
    return q >= 1.5 ? q : 0;
  };
}

/** Painted line along the edge between s0..s1 at lateral offset; dash = [on, off]. */
function markLine(mb, e, off, w, s0, s1, col, dash) {
  const varOff = typeof off === 'function';
  const pieces = [];
  if (dash) {
    const period = dash[0] + dash[1];
    let s = s0 + ((period - ((s0 - (hash2(e.id, 5, 1) * period)) % period)) % period);
    if (s - dash[1] > s0) s -= period;
    for (; s < s1; s += period) {
      const a = Math.max(s0, s), b = Math.min(s1, s + dash[0]);
      if (b - a > 0.4) pieces.push([a, b]);
    }
  } else pieces.push([s0, s1]);
  const pad = 0.07;
  for (const [a, b] of pieces) {
    const c = varOff ? resample2(sliceE(e, a, b), 2) : sliceE(e, a, b);
    const cc = cumLengths(c);
    const Lp = varOff ? offsetVar(c, a, (sv) => off(sv) - w / 2 - pad) : offsetPolylineMiter(c, off - w / 2 - pad, 2);
    const Rp = varOff ? offsetVar(c, a, (sv) => off(sv) + w / 2 + pad) : offsetPolylineMiter(c, off + w / 2 + pad, 2);
    const mid = c[Math.floor(c.length / 2)];
    const bk = mb(mid.x, mid.z);
    const half = (b - a) / 2;
    const base = bk.pos.length / 3;
    for (let i = 0; i < c.length; i++) {
      const y = deckHeight(e, a + cc[i]);
      for (const [p, ac] of [[Lp[i], -(w / 2 + pad)], [Rp[i], w / 2 + pad]]) {
        vtx(bk, p.x, y, p.z, 0, 1, 0, 0, 0);
        bk.mark.push(ac, w / 2, cc[i] - half, half);
        bk.col.push(...col);
      }
    }
    for (let i = 1; i < c.length; i++) {
      const i0 = base + (i - 1) * 2, i1 = i0 + 1, i2 = base + i * 2, i3 = i2 + 1;
      triUp(bk, i0, i1, i3);
      triUp(bk, i0, i3, i2);
    }
  }
}

/** Granite path edging: an 18 cm strip standing 7 cm proud along `pts`, on the outward side. */
export function edging(b, pts, ys, outward, w = 0.18, h = 0.07) {
  if (pts.length < 2) return;
  const out = offsetPolylineMiter(pts, outward * w, 2);
  const cum = cumLengths(pts);
  const v0 = b.pos.length / 3;
  // a band barely proud of the walk (frontage plinths) needs no side walls: they would be sub-pixel
  if (h > 0.03) {
    addWall(b, pts, ys.map((y) => y + h), ys.map((y) => y - 0.02), -outward, 1, 1);
    addWall(b, out, ys.map((y) => y + h), ys.map((y) => y - 0.02), outward, 1, 1);
    if (b.col) for (let v = v0; v < b.pos.length / 3; v++) setCol(b, v, (v - v0) % 4 < 2 ? 0.2 : 0.56);
  }
  const lit = [1.04, 1.04, 1.02, 1];
  addRows(b, [
    pts.map((p, i) => ({ x: p.x, y: ys[i] + h, z: p.z, u: cum[i] / TILE.granite, v: 0, c: lit })),
    out.map((p, i) => ({ x: p.x, y: ys[i] + h, z: p.z, u: cum[i] / TILE.granite, v: w / TILE.granite, c: lit })),
  ]);
}

/** Painted line along an arbitrary polyline of {x, y, z} (e.g. the Freedom Trail across asphalt). */
export function paintPolyline(mb, pts, w, col) {
  if (pts.length < 2) return;
  const pad = 0.07;
  const cum = cumLengths(pts);
  const half = cum[cum.length - 1] / 2;
  const Lp = offsetPolylineMiter(pts, -w / 2 - pad, 2), Rp = offsetPolylineMiter(pts, w / 2 + pad, 2);
  const mid = pts[Math.floor(pts.length / 2)];
  const bk = mb(mid.x, mid.z);
  const base = bk.pos.length / 3;
  for (let i = 0; i < pts.length; i++) {
    for (const [p, ac] of [[Lp[i], -(w / 2 + pad)], [Rp[i], w / 2 + pad]]) {
      vtx(bk, p.x, (pts[i].y ?? 0) + 0.002, p.z, 0, 1, 0, 0, 0);
      bk.mark.push(ac, w / 2, cum[i] - half, half);
      bk.col.push(...col);
    }
  }
  for (let i = 1; i < pts.length; i++) {
    const i0 = base + (i - 1) * 2, i1 = i0 + 1, i2 = base + i * 2, i3 = i2 + 1;
    triUp(bk, i0, i1, i3);
    triUp(bk, i0, i3, i2);
  }
}

/** Painted rectangle in an edge frame f: centre at lateral x, along z; width (across) w, length l. */
function markRect(mb, f, x, z, w, l, col) {
  const pad = 0.07;
  const cx = f.x + f.nx * x + f.tx * z, cz = f.z + f.nz * x + f.tz * z;
  const bk = mb(cx, cz);
  const base = bk.pos.length / 3;
  const hw = w / 2 + pad, hl = l / 2 + pad;
  for (const [a, b] of [[-hw, -hl], [hw, -hl], [hw, hl], [-hw, hl]]) {
    vtx(bk, cx + f.nx * a + f.tx * b, f.y, cz + f.nz * a + f.tz * b, 0, 1, 0, 0, 0);
    bk.mark.push(a, w / 2, b, l / 2);
    bk.col.push(...col);
  }
  triUp(bk, base, base + 1, base + 2);
  triUp(bk, base, base + 2, base + 3);
}

/** Atlas decal rectangle in an edge frame (dir +-1 flips along axis, rot extra rotation). */
export function decalRect(b, f, x, z, w, l, cellId, col, dir = 1, rot = 0) {
  const cx = f.x + f.nx * x + f.tx * z, cz = f.z + f.nz * x + f.tz * z;
  const cr = Math.cos(rot), sr = Math.sin(rot);
  const tx = (f.tx * cr - f.nx * sr) * dir, tz = (f.tz * cr - f.nz * sr) * dir;
  const nx = (f.nx * cr + f.tx * sr) * dir, nz = (f.nz * cr + f.tz * sr) * dir;
  const pts = [];
  for (const [a, c] of [[-w / 2, l / 2], [w / 2, l / 2], [w / 2, -l / 2], [-w / 2, -l / 2]]) pts.push({ x: cx + nx * a + tx * c, z: cz + nz * a + tz * c, y: f.y ?? 0 });
  decalQuadPts(b, pts, cellId, col);
}

/** Quad (4 pts with y) mapped to atlas cell; pts order: top-left, top-right, bottom-right, bottom-left. */
export function decalQuadPts(b, pts, cellId, col, tiling) {
  const cs = 0.25, inset = 0.004;
  const u0 = (cellId % 4) * cs + inset, v0 = 1 - (Math.floor(cellId / 4) + 1) * cs + inset;
  const u1 = u0 + cs - inset * 2, v1 = v0 + cs - inset * 2;
  const uvs = [[u0, v1], [u1, v1], [u1, v0], [u0, v0]];
  const base = b.pos.length / 3;
  pts.forEach((p, i) => {
    vtx(b, p.x, p.y ?? 0, p.z, 0, 1, 0, uvs[i][0], uvs[i][1]);
    b.col.push(...col);
  });
  void tiling;
  triUp(b, base, base + 1, base + 2);
  triUp(b, base, base + 2, base + 3);
}

export { addRows, vtx, triUp, curbProfile, gutterStrip, addProfileFace };
export function inAnyPoly(polys, x, z) {
  return polys.some((p) => pointInPoly(x, z, p));
}

// ---------------------------------------------------------------------------------------------
// Openings cut out of the built street meshes (a tram portal: the trough between the ramp walls)

/**
 * Cuts oriented rectangles out of built meshes, e.g. a tram portal opening over its trough.
 * rect: { cx, cz, dx, dz, halfAlong, halfAcross } (centre, unit direction along, half sizes; the
 * shape of transit/track.js `portal`). Only triangles with every corner in [yMin, yMax] are touched:
 * those wholly inside go, those across an edge are split on it (every attribute interpolated), so
 * the surface ends exactly on the rectangle; vertical faces go when their centre is inside.
 * Each mesh that changes gets a new geometry (the old one is disposed). Returns triangles removed.
 */
export function cutRects(meshes, rects, yMin = -1, yMax = 1.2) {
  let removed = 0;
  for (const r of rects) {
    if (!r || !(r.halfAlong > 0) || !(r.halfAcross > 0)) continue;
    const l = Math.hypot(r.dx, r.dz) || 1;
    const R = { cx: r.cx, cz: r.cz, ux: r.dx / l, uz: r.dz / l, ha: r.halfAlong, hb: r.halfAcross };
    const ext = Math.abs(R.ux) * R.ha + Math.abs(R.uz) * R.hb, ezt = Math.abs(R.uz) * R.ha + Math.abs(R.ux) * R.hb;
    for (const m of meshes) {
      const g = m.geometry;
      if (!g || !g.index) continue;
      if (!g.boundingBox) g.computeBoundingBox();
      const bb = g.boundingBox;
      if (bb.max.x < R.cx - ext || bb.min.x > R.cx + ext || bb.max.z < R.cz - ezt || bb.min.z > R.cz + ezt) continue;
      if (bb.min.y > yMax || bb.max.y < yMin) continue;
      const res = cutGeometry(g, R, yMin, yMax);
      if (!res) continue;
      removed += res.removed;
      m.geometry = res.geometry;
      g.dispose();
    }
  }
  return removed;
}

function cutGeometry(g, R, yMin, yMax) {
  const pos = g.attributes.position.array, idx = g.index.array;
  const A = (i) => (pos[i * 3] - R.cx) * R.ux + (pos[i * 3 + 2] - R.cz) * R.uz;
  const B = (i) => -(pos[i * 3] - R.cx) * R.uz + (pos[i * 3 + 2] - R.cz) * R.ux;
  const keep = [], verts = [], tris = [];
  let removed = 0;
  // half-planes of the rectangle's outside: s > 0 beyond that edge
  const S = [(p) => p.a - R.ha, (p) => -p.a - R.ha, (p) => p.b - R.hb, (p) => -p.b - R.hb];
  const clip = (poly, f, sign) => {
    const out = [];
    for (let k = 0; k < poly.length; k++) {
      const p = poly[k], q = poly[(k + 1) % poly.length];
      const fp = sign * f(p), fq = sign * f(q);
      if (fp >= 0) out.push(p);
      if (fp >= 0 !== fq >= 0) {
        const t = fp / (fp - fq);
        out.push({ a: p.a + (q.a - p.a) * t, b: p.b + (q.b - p.b) * t, w: [p.w[0] + (q.w[0] - p.w[0]) * t, p.w[1] + (q.w[1] - p.w[1]) * t, p.w[2] + (q.w[2] - p.w[2]) * t] });
      }
    }
    return out;
  };
  for (let t = 0; t < idx.length; t += 3) {
    const i0 = idx[t], i1 = idx[t + 1], i2 = idx[t + 2];
    const y0 = pos[i0 * 3 + 1], y1 = pos[i1 * 3 + 1], y2 = pos[i2 * 3 + 1];
    if (Math.min(y0, y1, y2) < yMin || Math.max(y0, y1, y2) > yMax) {
      keep.push(i0, i1, i2);
      continue;
    }
    const P = [{ a: A(i0), b: B(i0), w: [1, 0, 0] }, { a: A(i1), b: B(i1), w: [0, 1, 0] }, { a: A(i2), b: B(i2), w: [0, 0, 1] }];
    if (S.some((f) => P.every((p) => f(p) >= 0))) {
      keep.push(i0, i1, i2);
      continue;
    }
    removed++;
    if (P.every((p) => S.every((f) => f(p) < 0))) continue;
    const area = (P[1].a - P[0].a) * (P[2].b - P[0].b) - (P[2].a - P[0].a) * (P[1].b - P[0].b);
    if (Math.abs(area) < 1e-6) {
      // vertical face (a curb or wall strip): it goes if its centre is inside, else it stays
      const c = { a: (P[0].a + P[1].a + P[2].a) / 3, b: (P[0].b + P[1].b + P[2].b) / 3 };
      if (!S.every((f) => f(c) < 0)) {
        keep.push(i0, i1, i2);
        removed--;
      }
      continue;
    }
    // triangle minus rectangle: the part beyond edge k that is inside edges 0..k-1
    let rest = P;
    for (const f of S) {
      if (rest.length < 3) break;
      const piece = clip(rest, f, 1);
      rest = clip(rest, f, -1);
      if (piece.length < 3) continue;
      const base = verts.length;
      for (const p of piece) verts.push({ i: [i0, i1, i2], w: p.w });
      for (let k = 1; k + 1 < piece.length; k++) tris.push(base, base + k, base + k + 1);
    }
  }
  if (!removed) return null;
  const n0 = g.attributes.position.count, n = n0 + verts.length;
  const ng = new THREE.BufferGeometry();
  for (const [name, attr] of Object.entries(g.attributes)) {
    const k = attr.itemSize, src = attr.array;
    const arr = new Float32Array(n * k);
    arr.set(src.subarray(0, n0 * k));
    for (let j = 0; j < verts.length; j++) {
      const { i, w } = verts[j];
      for (let c = 0; c < k; c++) arr[(n0 + j) * k + c] = w[0] * src[i[0] * k + c] + w[1] * src[i[1] * k + c] + w[2] * src[i[2] * k + c];
      if (name === 'normal') {
        const o = (n0 + j) * 3, l = Math.hypot(arr[o], arr[o + 1], arr[o + 2]) || 1;
        arr[o] /= l;
        arr[o + 1] /= l;
        arr[o + 2] /= l;
      }
    }
    ng.setAttribute(name, new THREE.BufferAttribute(arr, k, attr.normalized));
  }
  const ix = new (n > 65535 ? Uint32Array : Uint16Array)(keep.length + tris.length);
  ix.set(keep);
  for (let j = 0; j < tris.length; j++) ix[keep.length + j] = n0 + tris[j];
  ng.setIndex(new THREE.BufferAttribute(ix, 1));
  ng.computeBoundingSphere();
  ng.computeBoundingBox();
  return { geometry: ng, removed };
}
