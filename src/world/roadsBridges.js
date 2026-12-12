import { offsetPolylineMiter, cumLengths } from './geom.js';
import { deckHeight, onStreet } from './roads.js';
import { addWall, addRows, sliceE, CURB } from './roadsMesh.js';
import { TILE } from './roadsConst.js';
import { BED_Y } from './ground.js';

// Bridge decks: raised sidewalks, curbs, parapets with fascia, soffit, piers, plus a collision
// trimesh (deck + walkways + parapets) and lamp slots along the walkways.

const PARAPET_W = 0.42, PARAPET_H = 0.5, RAIL_H = 1.1, DECK_T = 1.3;

export function buildBridges(g, bat) {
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
      // parapet: inner face, top, outer fascia down to the soffit
      const parTop = ys.map((y) => y + CURB + PARAPET_H);
      addWall(bc, walkOut, parTop, topY, -side, 0.5, 0.5);
      addRows(bc, [
        walkOut.map((p, i) => ({ x: p.x, y: parTop[i], z: p.z, u: cc[i] / 2, v: 0 })),
        parOut.map((p, i) => ({ x: p.x, y: parTop[i], z: p.z, u: cc[i] / 2, v: 0.2 })),
      ]);
      addWall(bc, parOut, parTop, ys.map((y) => y - DECK_T), side, 0.5, 0.5);
      // steel railing on the parapet: posts + top and mid rails
      const st = bat.get('steel', mid.x, mid.z);
      const railLine = off(side * (hw + sw + PARAPET_W / 2));
      for (const [h, th] of [[RAIL_H, 0.09], [PARAPET_H + 0.32, 0.05]]) bar(st, railLine, ys.map((y) => y + CURB + h), th, 0.07);
      for (let s = 1; s < cc[cc.length - 1]; s += 2.4) {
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
