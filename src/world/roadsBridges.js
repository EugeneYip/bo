import { offsetPolylineMiter, cumLengths, samplePolyline } from './geom.js';
import { deckHeight, onStreet } from './roads.js';
import { addWall, addRows, sliceE, CURB } from './roadsMesh.js';
import { TILE } from './roadsConst.js';
import { BED_Y, WATER_Y } from './ground.js';
import { RNG } from '../core/rng.js';

// Bridge decks: raised sidewalks, curbs, parapets with fascia, soffit, piers, plus a collision
// trimesh (deck + walkways + parapets) and lamp slots along the walkways.

const PARAPET_W = 0.42, PARAPET_H = 0.5, RAIL_H = 1.1, DECK_T = 1.3;

export function buildBridges(g, bat, { isWater = null } = {}) {
  const col = { pos: [], idx: [] };
  const lamps = [];
  const decks = [];
  const tri = (a, b, c) => {
    const base = col.pos.length / 3;
    col.pos.push(a.x, a.y, a.z, b.x, b.y, b.z, c.x, c.y, c.z);
    col.idx.push(base, base + 1, base + 2);
  };
  const quad = (a, b, c, d) => {
    tri(a, b, c);
    tri(a, c, d);
  };
  for (const e of g.edges) {
    if (!e.bridge) continue;
    const s0 = e.setA, s1 = e.length - e.setB;
    if (s1 - s0 < 2) continue;
    const c = sliceE(e, s0, s1, 5);
    const cc = cumLengths(c);
    const ys = cc.map((s) => deckHeight(e, s0 + s));
    const hw = e.width / 2;
    const swL = e.swL ?? 3, swR = e.swR ?? 3;
    const mid = c[Math.floor(c.length / 2)];
    const outerL = hw + swL + PARAPET_W, outerR = hw + swR + PARAPET_W;
    decks.push({ edge: e.id, name: e.name, pts: c, s0, ys, hw, swL, swR, surface: e.foot ? 'cobble' : 'asphalt', foot: !!e.foot });
    // expansion joints across the deck every ~45 m (steel, flush)
    if ((e.bridge.deck || 0) > 0) {
      const jb = bat.get('steel', mid.x, mid.z);
      for (let sj = 20; sj < cc[cc.length - 1] - 10; sj += 45) {
        let k = 1;
        while (k < cc.length - 1 && cc[k] < sj) k++;
        const t = (sj - cc[k - 1]) / (cc[k] - cc[k - 1] || 1);
        const a = c[k - 1], b = c[k];
        const dx = b.x - a.x, dz = b.z - a.z, l = Math.hypot(dx, dz) || 1;
        const y = ys[k - 1] + (ys[k] - ys[k - 1]) * t + 0.006;
        const px = a.x + dx * t, pz = a.z + dz * t, nx = -dz / l, nz = dx / l, tx = dx / l, tz = dz / l;
        const q = (o, u) => ({ x: px + nx * o + tx * u, z: pz + nz * o + tz * u, y });
        addRows(jb, [
          [{ ...q(-hw, -0.07), u: 0, v: 0 }, { ...q(hw, -0.07), u: 1, v: 0 }],
          [{ ...q(-hw, 0.07), u: 0, v: 0.1 }, { ...q(hw, 0.07), u: 1, v: 0.1 }],
        ]);
      }
    }
    const landmarkStructure = e.bridge.structure === 'landmark';
    // masonry arch bridge (bridge.arches: count): brick spandrels on arches over the river, stone
    // voussoirs and trim, a balustrade instead of the concrete parapet and steel railing
    const arch = !landmarkStructure && e.bridge.arches && isWater ? archPlan(e, s0, s1, isWater, e.bridge.arches) : null;
    const conc = bat.get('concrete', mid.x, mid.z);
    const curbB = bat.get('curb', mid.x, mid.z);
    const bc = bat.get('bridgeConcrete', mid.x, mid.z);
    const off = (d) => offsetPolylineMiter(c, d, 2);
    // carriageway collider
    const Lr = off(-hw), Rr = off(hw);
    for (let i = 1; i < c.length; i++) {
      const P = (arr, k, y) => ({ x: arr[k].x, y, z: arr[k].z });
      quad(P(Lr, i - 1, ys[i - 1]), P(Rr, i - 1, ys[i - 1]), P(Rr, i, ys[i]), P(Lr, i, ys[i]));
    }
    for (const side of [-1, 1]) {
      const sw = side > 0 ? swR : swL;
      const curb = off(side * hw), walkOut = off(side * (hw + sw)), parOut = off(side * (hw + sw + PARAPET_W));
      const topY = ys.map((y) => y + CURB);
      if (landmarkStructure) {
        // structure (barriers, fascia, girders) comes from the landmark; keep an invisible barrier collider
        for (let i = 1; i < c.length; i++) {
          const P = (arr, k, y) => ({ x: arr[k].x, y, z: arr[k].z });
          quad(P(curb, i - 1, ys[i - 1]), P(curb, i, ys[i]), P(curb, i, ys[i] + 1.1), P(curb, i - 1, ys[i - 1] + 1.1));
        }
        continue;
      }
      // curb face toward the road
      addWall(curbB, curb, topY, ys.map((y) => y - 0.02), -side, 1, 1);
      // walkway
      addRows(conc, [
        curb.map((p, i) => ({ x: p.x, y: topY[i], z: p.z, u: cc[i] / TILE.concrete, v: 0 })),
        walkOut.map((p, i) => ({ x: p.x, y: topY[i], z: p.z, u: cc[i] / TILE.concrete, v: sw / TILE.concrete })),
      ]);
      const parTop = ys.map((y) => y + CURB + PARAPET_H);
      if (arch) archSide(bat, e, arch, c, cc, ys, side, hw + sw, mid);
      // parapet: inner face, top, outer fascia down to the soffit
      if (!arch) addWall(bc, walkOut, parTop, topY, -side, 0.5, 0.5);
      if (!arch) {
        addRows(bc, [
          walkOut.map((p, i) => ({ x: p.x, y: parTop[i], z: p.z, u: cc[i] / 2, v: 0 })),
          parOut.map((p, i) => ({ x: p.x, y: parTop[i], z: p.z, u: cc[i] / 2, v: 0.2 })),
        ]);
        addWall(bc, parOut, parTop, ys.map((y) => y - DECK_T), side, 0.5, 0.5);
      }
      // steel railing on the parapet: posts + top and mid rails
      const st = bat.get('steel', mid.x, mid.z);
      const railLine = off(side * (hw + sw + PARAPET_W / 2));
      if (!arch) for (const [h, th] of [[RAIL_H, 0.09], [PARAPET_H + 0.32, 0.05]]) bar(st, railLine, ys.map((y) => y + CURB + h), th, 0.07);
      for (let s = 1; !arch && s < cc[cc.length - 1]; s += 2.4) {
        let k = 1;
        while (k < cc.length - 1 && cc[k] < s) k++;
        const t = (s - cc[k - 1]) / (cc[k] - cc[k - 1] || 1);
        const a = railLine[k - 1], b = railLine[k];
        const dx = b.x - a.x, dz = b.z - a.z, l = Math.hypot(dx, dz) || 1;
        const y = ys[k - 1] + (ys[k] - ys[k - 1]) * t + CURB;
        box(st, a.x + dx * t, a.z + dz * t, dx / l, dz / l, -dz / l, dx / l, 0.07, 0.07, y + PARAPET_H, y + RAIL_H);
      }
      // colliders: walkway + parapet inner face + curb face
      for (let i = 1; i < c.length; i++) {
        const P = (arr, k, y) => ({ x: arr[k].x, y, z: arr[k].z });
        quad(P(curb, i - 1, topY[i - 1]), P(walkOut, i - 1, topY[i - 1]), P(walkOut, i, topY[i]), P(curb, i, topY[i]));
        quad(P(walkOut, i - 1, topY[i - 1]), P(walkOut, i, topY[i]), P(walkOut, i, parTop[i] + 0.75), P(walkOut, i - 1, parTop[i - 1] + 0.75));
        quad(P(curb, i - 1, ys[i - 1]), P(curb, i, ys[i]), P(curb, i, topY[i]), P(curb, i - 1, topY[i - 1]));
      }
      // lamps on the walkway (curb side), every ~32 m
      for (let s = 12 + (side > 0 ? 16 : 0); sw >= 1 && s < s1 - s0 - 8; s += 32) {
        let k = 1;
        while (k < cc.length - 1 && cc[k] < s) k++;
        const t = (s - cc[k - 1]) / (cc[k] - cc[k - 1] || 1);
        const a = curb[k - 1], b = curb[k];
        const dx = b.x - a.x, dz = b.z - a.z, l = Math.hypot(dx, dz) || 1;
        const nx = (-dz / l) * side, nz = (dx / l) * side; // outward
        const x = a.x + dx * t + nx * 0.55, z = a.z + dz * t + nz * 0.55;
        lamps.push({ x, z, rot: Math.atan2(nx, nz), y: ys[k - 1] + (ys[k] - ys[k - 1]) * t + CURB, bridge: e.id });
      }
    }
    if (landmarkStructure) continue;
    if (arch) {
      archBarrel(bat, e, arch, c, cc, ys, outerL, outerR, mid);
      continue;
    }
    // soffit (facing down)
    const SL = off(-outerL), SR = off(outerR);
    const base = bc.pos.length / 3;
    for (let i = 0; i < c.length; i++) {
      for (const p of [SL[i], SR[i]]) {
        bc.pos.push(p.x, ys[i] - DECK_T, p.z);
        bc.nor.push(0, -1, 0);
        bc.uv.push(p.x / 4, p.z / 4);
      }
    }
    for (let i = 1; i < c.length; i++) {
      const a = base + (i - 1) * 2, b = a + 1, d = base + i * 2, f = d + 1;
      // choose winding so the face points down
      const p = bc.pos;
      const ax = p[b * 3] - p[a * 3], az = p[b * 3 + 2] - p[a * 3 + 2];
      const bx = p[d * 3] - p[a * 3], bz = p[d * 3 + 2] - p[a * 3 + 2];
      if (az * bx - ax * bz < 0) bc.idx.push(a, b, d, b, f, d);
      else bc.idx.push(a, d, b, b, d, f);
    }
    // piers under raised spans
    const D = e.bridge.deck || 0;
    // (a footbridge's low deck still stands on piers in the river)
    if (D >= 3 || (e.foot && D >= 2)) {
      const span = e.length > 300 ? 42 : 34;
      const total = cc[cc.length - 1];
      const pierAt = (s) => {
        let k = 1;
        while (k < cc.length - 1 && cc[k] < s) k++;
        const t = (s - cc[k - 1]) / (cc[k] - cc[k - 1] || 1);
        const a = c[k - 1], b = c[k];
        const dx = b.x - a.x, dz = b.z - a.z, l = Math.hypot(dx, dz) || 1;
        return { y: ys[k - 1] + (ys[k] - ys[k - 1]) * t, px: a.x + dx * t, pz: a.z + dz * t, tx: dx / l, tz: dz / l, nx: -dz / l, nz: dx / l };
      };
      for (let s = span / 2; s < total - 6; s += span) {
        // no intermediate piers under a cable-stayed main span; over a street (an overpass) the pier
        // slides up to 12 m along the deck to clear it, or is left out
        let pier = null;
        for (const ds of [0, -6, 6, -12, 12]) {
          const q = s + ds;
          if (q < 0 || q > total || (e.bridge.flat && s0 + q > e.bridge.flat[0] - 4 && s0 + q < e.bridge.flat[1] + 4)) continue;
          const f = pierAt(q);
          if ([-1, 1].some((sd) => onStreet(g, f.px + f.nx * sd * hw * 0.55, f.pz + f.nz * sd * hw * 0.55, 1.3))) continue;
          pier = f;
          break;
        }
        if (!pier || pier.y < (e.foot ? 1.6 : 2.6)) continue;
        const { y, px, pz, tx, tz, nx, nz } = pier;
        const top = y - DECK_T;
        // cap beam across the deck
        box(bc, px, pz, tx, tz, nx, nz, 1.6, outerL + outerR - 1.2, top - 1.1, top);
        for (const lat of [-(hw * 0.55), hw * 0.55]) box(bc, px + nx * lat, pz + nz * lat, tx, tz, nx, nz, 1.4, 2.2, BED_Y, top - 1.1);
      }
    }
  }
  return { collider: { pos: new Float32Array(col.pos), idx: new Uint32Array(col.idx) }, lamps, decks };
}

// ---------------------------------------------------------------------------------------------
// masonry arch bridges

const SPRING_Y = WATER_Y + 0.25; // arch springing, just clear of the water
const PIER_W = 2.4, VOUSSOIR_D = 0.72, PLINTH_H = 0.24, BAL_TOP = 0.95;

/**
 * Arches over the water: the river reach along the deck (edge parameter s) is split into `n` equal
 * spans with piers between them. -> { arches: [{ a, b, crown }], bottomAt(s, ysAt) } or null
 */
function archPlan(e, s0, s1, isWater, n) {
  let w0 = null, w1 = null;
  for (let s = s0; s <= s1; s += 0.5) {
    const p = samplePolyline(e.pts, s);
    if (isWater(p.x, p.z)) {
      if (w0 === null) w0 = s;
      w1 = s;
    }
  }
  if (w0 === null || w1 - w0 < n * 7) return null;
  const a0 = w0 - 0.6, W = w1 - w0 + 1.2;
  const span = (W - (n - 1) * PIER_W) / n;
  const arches = [];
  for (let k = 0; k < n; k++) {
    const a = a0 + k * (span + PIER_W), b = a + span;
    arches.push({ a, b, crown: deckHeight(e, (a + b) / 2) - 0.95 });
  }
  return { arches, s0 };
}

/** Intrados height at edge parameter s (BED_Y under a pier or abutment); deck: deck height there. */
function archBottom(plan, s, deck) {
  for (const A of plan.arches) {
    if (s < A.a - 1e-4 || s > A.b + 1e-4) continue;
    const t = (s - A.a) / (A.b - A.a);
    const y = SPRING_Y + (A.crown - SPRING_Y) * Math.sqrt(Math.max(0, 1 - (2 * t - 1) ** 2));
    return Math.min(y, deck - 0.55);
  }
  return BED_Y;
}

/** Dense samples along the deck (relative distance r from the slice start), arch ends doubled. */
function archSamples(plan, total) {
  const cuts = [];
  for (const A of plan.arches) cuts.push({ r: A.a - plan.s0, into: true }, { r: A.b - plan.s0, into: false });
  const out = [];
  let ci = 0;
  for (let r = 0; r <= total + 1e-6; r += 0.5) {
    while (ci < cuts.length && cuts[ci].r <= r + 1e-6) {
      const q = cuts[ci++];
      if (q.r <= 0 || q.r >= total) continue;
      // the pier side first, then the arch side (or the reverse leaving the arch)
      out.push({ r: q.r, pier: q.into }, { r: q.r, pier: !q.into });
    }
    if (!cuts.some((q) => Math.abs(q.r - r) < 1e-3)) out.push({ r });
  }
  return out;
}

/** Point at relative distance r along the slice c (cum lengths cc), its tangent, deck height. */
function alongDeck(c, cc, ys, r) {
  let k = 1;
  while (k < cc.length - 1 && cc[k] < r) k++;
  const t = Math.max(0, Math.min(1, (r - cc[k - 1]) / (cc[k] - cc[k - 1] || 1)));
  const a = c[k - 1], b = c[k];
  const dx = b.x - a.x, dz = b.z - a.z, l = Math.hypot(dx, dz) || 1;
  return { x: a.x + dx * t, z: a.z + dz * t, tx: dx / l, tz: dz / l, nx: -dz / l, nz: dx / l, y: ys[k - 1] + (ys[k] - ys[k - 1]) * t };
}

/** One flat quad with a given outward normal hint (winding chosen to face it). */
function quad4(b, P, hint, uv, col) {
  const v0 = b.pos.length / 3;
  const ux = P[1].x - P[0].x, uy = P[1].y - P[0].y, uz = P[1].z - P[0].z;
  const wx = P[2].x - P[0].x, wy = P[2].y - P[0].y, wz = P[2].z - P[0].z;
  let nx = uy * wz - uz * wy, ny = uz * wx - ux * wz, nz = ux * wy - uy * wx;
  const l = Math.hypot(nx, ny, nz) || 1;
  const flip = nx * hint.x + ny * hint.y + nz * hint.z < 0;
  nx = (nx / l) * (flip ? -1 : 1);
  ny = (ny / l) * (flip ? -1 : 1);
  nz = (nz / l) * (flip ? -1 : 1);
  for (let k = 0; k < 4; k++) {
    b.pos.push(P[k].x, P[k].y, P[k].z);
    b.nor.push(nx, ny, nz);
    b.uv.push(uv[k][0], uv[k][1]);
    if (b.col) b.col.push(...(col || [1, 1, 1, 1]));
  }
  if (flip) b.idx.push(v0, v0 + 2, v0 + 1, v0, v0 + 3, v0 + 2);
  else b.idx.push(v0, v0 + 1, v0 + 2, v0, v0 + 2, v0 + 3);
}

/** Spandrel face, voussoirs, string course, cutwaters and balustrade on one side of an arch bridge. */
function archSide(bat, e, plan, c, cc, ys, side, walkO, mid) {
  const total = cc[cc.length - 1];
  const rng = new RNG(`arch-${e.id}-${side}`);
  const wb = bat.get('campusWall', mid.x, mid.z), st = bat.get('bridgeConcrete', mid.x, mid.z), vb = bat.get('curb', mid.x, mid.z);
  const faceO = walkO + PARAPET_W;
  const S = archSamples(plan, total).map((q) => {
    const f = alongDeck(c, cc, ys, q.r);
    return { ...f, r: q.r, bot: q.pier === true ? BED_Y : archBottom(plan, plan.s0 + q.r, f.y) };
  });
  const at = (f, o) => ({ x: f.x + f.nx * side * o, z: f.z + f.nz * side * o });
  // brick spandrel and abutment face, from the intrados (or the river bed) up to the plinth top
  const face = S.map((f) => at(f, faceO));
  addWall(wb, face, S.map((f) => f.y + CURB + PLINTH_H), S.map((f) => f.bot), side, 1 / TILE.brick, 1 / TILE.brick);
  // plinth under the balustrade: brick inner face, stone top
  const inner = S.map((f) => at(f, walkO));
  addWall(wb, inner, S.map((f) => f.y + CURB + PLINTH_H), S.map((f) => f.y + CURB), -side, 1 / TILE.brick, 1 / TILE.brick);
  addRows(st, [
    inner.map((p, i) => ({ x: p.x, y: S[i].y + CURB + PLINTH_H, z: p.z, u: S[i].r / 2, v: 0 })),
    S.map((f, i) => ({ ...at(f, faceO + 0.04), y: S[i].y + CURB + PLINTH_H, u: S[i].r / 2, v: 0.25 })),
  ]);
  // stone string course at deck level, proud of the brick
  const sc0 = S.map((f) => at(f, faceO + 0.13));
  addWall(st, sc0, S.map((f) => f.y + 0.12), S.map((f) => f.y - 0.3), side, 0.5, 0.5);
  addRows(st, [S.map((f, i) => ({ ...face[i], y: f.y + 0.12, u: f.r / 2, v: 0 })), S.map((f, i) => ({ ...sc0[i], y: f.y + 0.12, u: f.r / 2, v: 0.13 }))]);
  // voussoirs round every arch (stone, each its own tone, mortar gaps), a deeper keystone
  const P3 = (r, y, o) => {
    const f = alongDeck(c, cc, ys, r);
    return { ...at(f, o), y };
  };
  const outN = { x: 0, y: 0, z: 0 };
  for (const A of plan.arches) {
    const ha = (A.b - A.a) / 2, rise = A.crown - SPRING_Y, m = (A.a + A.b) / 2 - plan.s0;
    const arcLen = Math.PI * Math.sqrt((ha * ha + rise * rise) / 2);
    const nV = Math.max(9, Math.round(arcLen / 0.55) | 1);
    for (let k = 0; k < nV; k++) {
      const key = k === (nV - 1) / 2;
      const gap = 0.022 / Math.max(ha, rise);
      const t0 = Math.PI * (1 - k / nV) - gap, t1 = Math.PI * (1 - (k + 1) / nV) + gap;
      const pt = (t, d) => {
        const cx = Math.cos(t), sy = Math.sin(t);
        let nx = cx / ha, ny = sy / Math.max(rise, 0.1);
        const nl = Math.hypot(nx, ny) || 1;
        nx /= nl;
        ny /= nl;
        const r = m + ha * cx + nx * d, y = SPRING_Y + rise * sy + ny * d;
        const f = alongDeck(c, cc, ys, r);
        return { r, y: Math.min(y, f.y - 0.32) };
      };
      const dep = key ? VOUSSOIR_D + 0.32 : VOUSSOIR_D * rng.float(0.92, 1.08);
      const i0 = pt(t0, 0), i1 = pt(t1, 0), o1 = pt(t1, dep), o0 = pt(t0, dep);
      if (i0.y >= o0.y - 0.05 || i1.y >= o1.y - 0.05) continue;
      const k2 = rng.float(0.84, 1.04);
      const P = [P3(i0.r, i0.y, faceO + 0.05), P3(i1.r, i1.y, faceO + 0.05), P3(o1.r, o1.y, faceO + 0.05), P3(o0.r, o0.y, faceO + 0.05)];
      const f = alongDeck(c, cc, ys, (i0.r + i1.r) / 2);
      outN.x = f.nx * side;
      outN.z = f.nz * side;
      quad4(vb, P, outN, [[i0.r / 2.2, 0], [i1.r / 2.2, 0], [o1.r / 2.2, dep / 2.2], [o0.r / 2.2, dep / 2.2]], [k2, k2, k2 * 0.97, 1]);
    }
  }
  // cutwaters: pointed stone noses on the piers, up to just over the springing, with a sloped cap
  for (let k = 0; k + 1 < plan.arches.length; k++) {
    const r = (plan.arches[k].b + plan.arches[k + 1].a) / 2 - plan.s0;
    const f = alongDeck(c, cc, ys, r);
    const base = (u) => ({ x: f.x + f.tx * u + f.nx * side * faceO, z: f.z + f.tz * u + f.nz * side * faceO });
    const L = base(-PIER_W / 2), R = base(PIER_W / 2), T = { x: f.x + f.nx * side * (faceO + 1.5), z: f.z + f.nz * side * (faceO + 1.5) };
    const top = SPRING_Y + 0.9;
    for (const [a, b] of [[L, T], [T, R]]) {
      const along = (f.tx * (a.x + b.x - 2 * T.x) + f.tz * (a.z + b.z - 2 * T.z)) / 2;
      // outward: away from the pier axis (the side of the nose this face is on) and away from the face
      const hint = { x: f.tx * Math.sign(along) * 0.5 + f.nx * side, y: 0, z: f.tz * Math.sign(along) * 0.5 + f.nz * side };
      quad4(st, [{ ...a, y: BED_Y }, { ...b, y: BED_Y }, { ...b, y: top }, { ...a, y: top }], hint, [[0, BED_Y / 2], [0.8, BED_Y / 2], [0.8, top / 2], [0, top / 2]]);
      // sloped cap: from the face (higher) out to the nose
      const apex = { x: f.x + f.nx * side * (faceO + 0.1), z: f.z + f.nz * side * (faceO + 0.1), y: top + 0.75 };
      quad4(st, [{ ...a, y: top }, { ...b, y: top }, apex, apex], { x: hint.x, y: 1, z: hint.z }, [[0, 0], [0.8, 0], [0.4, 0.4], [0.4, 0.4]]);
    }
  }
  // balustrade: brick posts with stone caps every ~4 m, stone balusters and a handrail between them
  const railL = S.map((f) => at(f, walkO + PARAPET_W / 2));
  bar(st, railL, S.map((f) => f.y + CURB + BAL_TOP + 0.1), 0.12, PARAPET_W - 0.04);
  const nPost = Math.max(2, Math.round(total / 4.2));
  const posts = [];
  for (let k = 0; k <= nPost; k++) posts.push(Math.min(total - 0.3, Math.max(0.3, (total * k) / nPost)));
  for (const r of posts) {
    const f = alongDeck(c, cc, ys, r);
    const p = at(f, walkO + PARAPET_W / 2);
    const y0 = f.y + CURB + PLINTH_H;
    box(wb, p.x, p.z, f.tx, f.tz, f.nx, f.nz, 0.55, PARAPET_W + 0.08, y0, y0 + BAL_TOP + 0.12);
    box(st, p.x, p.z, f.tx, f.tz, f.nx, f.nz, 0.66, PARAPET_W + 0.18, y0 + BAL_TOP + 0.12, y0 + BAL_TOP + 0.22);
  }
  for (let k = 0; k + 1 < posts.length; k++) {
    const a = posts[k] + 0.45, b = posts[k + 1] - 0.45;
    const n = Math.max(1, Math.round((b - a) / 0.3));
    for (let j = 0; j <= n; j++) {
      const f = alongDeck(c, cc, ys, a + ((b - a) * j) / n);
      const p = at(f, walkO + PARAPET_W / 2);
      const y0 = f.y + CURB + PLINTH_H;
      box(st, p.x, p.z, f.tx, f.tz, f.nx, f.nz, 0.13, 0.13, y0, y0 + BAL_TOP - PLINTH_H + 0.02);
    }
  }
}

/** Arch barrels (brick intrados between the two faces) and the pier faces between the arches. */
function archBarrel(bat, e, plan, c, cc, ys, outerL, outerR, mid) {
  const wb = bat.get('campusWall', mid.x, mid.z);
  const total = cc[cc.length - 1];
  const S = archSamples(plan, total).map((q) => {
    const f = alongDeck(c, cc, ys, q.r);
    return { ...f, r: q.r, bot: q.pier === true ? BED_Y : archBottom(plan, plan.s0 + q.r, f.y) };
  });
  const tb = 1 / TILE.brick;
  for (let i = 1; i < S.length; i++) {
    const p = S[i - 1], q = S[i];
    if (p.bot <= BED_Y + 1e-3 && q.bot <= BED_Y + 1e-3) continue;
    const L = (f) => ({ x: f.x - f.nx * outerL, z: f.z - f.nz * outerL });
    const R = (f) => ({ x: f.x + f.nx * outerR, z: f.z + f.nz * outerR });
    const P = [{ ...L(p), y: p.bot }, { ...R(p), y: p.bot }, { ...R(q), y: q.bot }, { ...L(q), y: q.bot }];
    let hint;
    if (Math.abs(q.r - p.r) < 1e-4) {
      // a pier face: it looks into the arch it bounds
      const into = q.bot > p.bot ? 1 : -1;
      hint = { x: p.tx * into, y: 0, z: p.tz * into };
    } else hint = { x: 0, y: -1, z: 0 };
    const w = outerL + outerR;
    quad4(wb, P, hint, [[p.r * tb, p.bot * tb], [p.r * tb, (p.bot + w) * tb], [q.r * tb, (q.bot + w) * tb], [q.r * tb, q.bot * tb]]);
  }
}

/** Thin rail bar along pts with top heights ys: two side faces + top. */
function bar(b, pts, ys, th, w) {
  const L = offsetPolylineMiter(pts, -w / 2, 2), R = offsetPolylineMiter(pts, w / 2, 2);
  const cc = cumLengths(pts);
  addWall(b, L, ys, ys.map((y) => y - th), -1, 1, 1);
  addWall(b, R, ys, ys.map((y) => y - th), 1, 1, 1);
  addRows(b, [L.map((p, i) => ({ x: p.x, y: ys[i], z: p.z, u: cc[i], v: 0 })), R.map((p, i) => ({ x: p.x, y: ys[i], z: p.z, u: cc[i], v: w }))]);
}

/** Axis box (4 sides + top) centred at (x,z) with tangent t / normal n: length along t, width along n. */
function box(b, x, z, tx, tz, nx, nz, len, wid, y0, y1) {
  const hl = len / 2, hw = wid / 2;
  const corner = (a, c) => ({ x: x + tx * a + nx * c, z: z + tz * a + nz * c });
  const ring = [corner(-hl, -hw), corner(hl, -hw), corner(hl, hw), corner(-hl, hw), corner(-hl, -hw)];
  // ring order: walk so the outside is on the right when the ring is clockwise; addWall facing +1 = right
  const area = (ring[1].x - ring[0].x) * (ring[2].z - ring[0].z) - (ring[1].z - ring[0].z) * (ring[2].x - ring[0].x);
  const f = area > 0 ? -1 : 1;
  addWall(b, ring, y1, y0, f, 0.5, 0.5);
  addRows(b, [
    [{ ...ring[0], y: y1, u: 0, v: 0 }, { ...ring[1], y: y1, u: len / 2, v: 0 }],
    [{ ...ring[3], y: y1, u: 0, v: wid / 2 }, { ...ring[2], y: y1, u: len / 2, v: wid / 2 }],
  ]);
}
