import * as THREE from 'three';
import { canvasTex, font } from './textures.js';
import { mulberry32 } from '../../core/rng.js';

// Fenway-style ballpark (generic, no team branding): brick exterior with arched openings, steel
// grandstand with roof and light towers, outfield bleachers, the tall green left-field wall with a
// manual scoreboard, and a striped field. Local frame: Lansdowne St (the wall) along local -z.
// Home plate at local (HX, HZ); the left-field line runs toward -z, the right-field line toward +x.

const HX = -40, HZ = 24.5;
const FW = 172, FD = 137; // footprint
const FIELD = { x0: -FW / 2, z0: -FD / 2, w: FW, d: FD }; // the field texture's extent
const INFIELD = { x0: HX - 12, z0: HZ - 52, w: 64, d: 64 }; // the sharper infield canvas round home plate
const WALL_Z = HZ - 92; // face of the left-field wall
const WALL_H = 11.3;
const ROWS = 24, ROW_D = 0.88, ROW_H = 0.43;

// field-relative polar point: phi from the left-field line toward right field
const polar = (phi, d) => [HX + d * Math.sin(phi), HZ - d * Math.cos(phi)];

export default function build(b) {
  const L = b.lib;
  // the whole field at 1024 (17 cm a texel: the outfield is seen from the stands and the air), and
  // the infield round home plate, which the stands look down on from 15 m, on its own 768 canvas
  // (8.3 cm a texel, as sharp as the old 2048 field): 8.3 MB in all, where one 2048 canvas was 21.3
  const fieldOpts = { rough: 0.92, uv: 'keep', ao: false, vertexColors: false, flood: { color: 0xeef4ff, intensity: 1.15, y0: -1, y1: 2, top: 1 } };
  L.define('fp_field', { mapTex: fieldTexture(1024, FIELD), ...fieldOpts });
  L.define('fp_infield', { mapTex: fieldTexture(768, INFIELD), ...fieldOpts, prepare: (m) => Object.assign(m, { polygonOffset: true, polygonOffsetFactor: -1, polygonOffsetUnits: -2 }) });
  const seats = seatTexture();
  L.define('fp_seats', { mapTex: seats, rough: 0.8, uv: 'keep', flood: { color: 0xeef4ff, intensity: 0.7, y0: 0, y1: 20, top: 0.8 } });
  L.define('fp_board', { mapTex: scoreboardTexture(), rough: 0.7, uv: 'keep', flood: { color: 0xffffff, intensity: 0.9, y0: 0, y1: 12, top: 1 } });
  L.define('fp_lights', { mapTex: lightBankTexture(), emissiveMap: lightBankTexture(), emissive: 0xffffff, emIntensity: 3.5, emDay: 0.0, rough: 0.4, uv: 'keep', toneMapped: true });
  L.define('fp_screen', { color: 0x101418, emissiveMap: screenTexture(), emissive: 0xffffff, emIntensity: 1.6, emDay: 0.45, rough: 0.3, uv: 'keep' });
  const brick = L.variant('brick', 'fp_brick', { flood: { color: 0xffd2a0, intensity: 0.8, y0: 0, y1: 14, top: 0.2 } });
  const green = L.variant('greenSteel', 'fp_green', { flood: { color: 0xeef4ff, intensity: 0.6, y0: 0, y1: 30, top: 0.6 } });
  const monster = L.variant('monsterGreen', 'fp_monster', { flood: { color: 0xeef4ff, intensity: 0.9, y0: 0, y1: 14, top: 1 } });

  // ---------------------------------------------------------------- field
  const fg = new THREE.PlaneGeometry(FW, FD, 1, 1).rotateX(-Math.PI / 2);
  b.add(fg, 'fp_field', { y: 0.12, uv: 'keep', ao: false });
  const ig = new THREE.PlaneGeometry(INFIELD.w, INFIELD.d, 1, 1).rotateX(-Math.PI / 2);
  b.add(ig, 'fp_infield', { x: INFIELD.x0 + INFIELD.w / 2, y: 0.12, z: INFIELD.z0 + INFIELD.d / 2, uv: 'keep', ao: false });

  // ---------------------------------------------------------------- grandstand (3B side, home, 1B side)
  const rel = (pts) => pts.map(([x, z]) => [HX + x, HZ + z]);
  const gsInner = smooth(rel([[-12, -86], [-12, -50], [-12, -20], [-13, -6], [-11, 5], [-6, 11.5], [0, 14.5], [7, 13], [14, 12], [40, 12], [68, 12], [84, 9.5], [94, 3], [99, -6], [103, -17], [104.5, -27]]), 3);
  const gs = band(gsInner, ROWS, ROW_D, ROW_H, 0.9, [HX + 40, HZ - 40]);
  b.add(gs.geo, 'fp_seats', { uv: 'keep' });
  // front wall (box-seat wall) along the field edge
  b.add(ribbonWall(gsInner, 0, 1.2, gs.normals, -0.15), 'fp_green', { uv: 'box' });
  // outer brick wall with arched gates (ground) and windows (upper), steel above to the roof
  const outer = gs.outer;
  const outerN = gs.normals;
  facadeAlong(b, outer, outerN, brick, green);
  // roof over the upper rows + steel columns + press box
  const roofIn = offsetLine(gsInner, gs.normals, 9.5), roofOut = offsetLine(gsInner, gs.normals, ROWS * ROW_D + 1.5);
  b.add(ribbonFlat(roofIn, roofOut, 19.4, 0.7), green, { uv: 'box' });
  b.add(ribbonWall(roofIn, 18.4, 19.4, gs.normals, 0), green, { uv: 'box' });
  for (let i = 2; i < roofIn.length - 1; i += 4) {
    const [x, z] = offsetPt(gsInner[i], gs.normals[i], 10.2);
    b.box(0.45, 19.4 - (1 + 10.2 / ROW_D * ROW_H), 0.45, green, { x, y0: 1 + (10.2 / ROW_D) * ROW_H * 0.9, z, tier: 'mid' });
  }
  // press box / club glass box on the roof behind home plate
  const homeIdx = gsInner.reduce((best, p, i) => (Math.hypot(p[0] - HX, p[1] - HZ - 14) < Math.hypot(gsInner[best][0] - HX, gsInner[best][1] - HZ - 14) ? i : best), 0);
  for (let i = Math.max(1, homeIdx - 7); i < Math.min(gsInner.length - 1, homeIdx + 8); i++) {
    const a = offsetPt(gsInner[i], gs.normals[i], 12), c = offsetPt(gsInner[i + 1], gs.normals[i + 1], 12);
    const len = Math.hypot(c[0] - a[0], c[1] - a[1]);
    const ang = Math.atan2(c[0] - a[0], c[1] - a[1]);
    b.box(len + 0.05, 4.2, 9, 'glassDark', { x: (a[0] + c[0]) / 2 + gs.normals[i][0] * 4.5, y0: 19.8, z: (a[1] + c[1]) / 2 + gs.normals[i][1] * 4.5, ry: ang + Math.PI / 2 });
    b.box(len + 0.05, 0.5, 9.6, green, { x: (a[0] + c[0]) / 2 + gs.normals[i][0] * 4.5, y0: 24, z: (a[1] + c[1]) / 2 + gs.normals[i][1] * 4.5, ry: ang + Math.PI / 2 });
  }

  // ---------------------------------------------------------------- outfield bleachers
  const blInner = smooth([polar(0.80, 121), polar(0.92, 119), polar(1.06, 116), polar(1.2, 112), polar(1.34, 106), polar(1.45, 101)].map(([x, z]) => [x, z]), 3);
  const bl = band(blInner, 18, 0.95, 0.5, 1.4, [HX + 40, HZ - 40], { maxX: FW / 2 - 2, minZ: -FD / 2 + 1 });
  b.add(bl.geo, 'fp_seats', { uv: 'keep' });
  b.add(ribbonWall(blInner, 0, 1.6, bl.normals, -0.1), 'fp_monster', { uv: 'box' });
  b.add(ribbonWall(bl.outer, 0, 11, bl.normals, 0.3), brick, { uv: 'box' });
  b.add(ribbonWall(bl.outer, 11, 12.4, bl.normals, 0.3), green, { uv: 'box' });
  // big video board above the centre-field bleachers
  {
    const i = Math.floor(bl.outer.length * 0.35);
    const p = bl.outer[i], n = bl.normals[i];
    const ang = Math.atan2(n[0], n[1]);
    b.at({ x: p[0] - n[0] * 1.5, y: 0, z: p[1] - n[1] * 1.5, ry: ang + Math.PI }, () => {
      b.box(30, 11, 1.2, green, { y0: 12.4 });
      b.quad(28, 9.4, 'fp_screen', { y: 17.9, z: 0.62 });
      for (const sx of [-12, 12]) b.box(0.8, 12.4, 0.8, green, { x: sx, y0: 0 });
    });
    b.solid(30, 23, 2, { x: p[0] - n[0] * 1.5, z: p[1] - n[1] * 1.5, ry: ang });
  }

  // ---------------------------------------------------------------- the left-field wall
  const wx0 = HX - 1, wx1 = polar(0.80, 121)[0] + 2;
  const wlen = wx1 - wx0, wcx = (wx0 + wx1) / 2;
  b.box(wlen, WALL_H, 1.0, monster, { x: wcx, y0: 0, z: WALL_Z - 0.5 });
  b.solid(wlen, WALL_H + 3, 1.6, { x: wcx, y0: 0, z: WALL_Z - 0.5 });
  // manual scoreboard set into the wall
  b.quad(24, 7.2, 'fp_board', { x: HX + 26, y: 4.6, z: WALL_Z + 0.03 });
  b.box(24.6, 0.25, 0.3, 'fp_monster', { x: HX + 26, y0: 8.2, z: WALL_Z + 0.1, tier: 'mid' });
  // ladder (near)
  b.inTier('near', () => {
    for (const lx of [-0.25, 0.25]) b.box(0.05, WALL_H - 3, 0.05, 'fp_green', { x: HX + 12 + lx, y0: 3, z: WALL_Z + 0.08 });
    for (let y = 3.3; y < WALL_H; y += 0.35) b.box(0.55, 0.04, 0.04, 'fp_green', { x: HX + 12, y0: y, z: WALL_Z + 0.08 });
  });
  // seats on top of the wall
  b.at({ x: wcx, y: WALL_H, z: WALL_Z - 1 }, () => {
    for (let r = 0; r < 4; r++) b.box(wlen - 4, 0.45 * (r + 1), 0.9, 'fp_seats', { y0: 0, z: -r * 0.9 - 0.45 });
    b.box(wlen, 1.0, 0.12, 'fp_green', { y0: 0, z: 0.4, tier: 'mid' });
    for (let x = -wlen / 2 + 2; x < wlen / 2; x += 9) b.box(0.25, 5, 0.25, 'fp_green', { x, y0: 0, z: -3.7, tier: 'mid' });
    b.box(wlen - 2, 0.3, 4.4, 'fp_green', { y0: 5, z: -2 });
  });

  // ---------------------------------------------------------------- light towers
  const towerSpots = [
    [offsetPt(gsInner[2], gs.normals[2], 24), 40],
    [offsetPt(gsInner[Math.floor(gsInner.length * 0.22)], gs.normals[Math.floor(gsInner.length * 0.22)], 24), 40],
    [offsetPt(gsInner[homeIdx], gs.normals[homeIdx], 24), 42],
    [offsetPt(gsInner[Math.floor(gsInner.length * 0.66)], gs.normals[Math.floor(gsInner.length * 0.66)], 24), 40],
    [offsetPt(gsInner[gsInner.length - 3], gs.normals[gsInner.length - 3], 24), 40],
    [[HX + 10, WALL_Z - 4], 36],
    [[polar(0.8, 121)[0] - 4, WALL_Z - 4], 36],
    [bl.outer[Math.floor(bl.outer.length * 0.75)], 38],
  ];
  const center = new THREE.Vector3(HX + 45, 0, HZ - 45);
  for (const [[x, z], h] of towerSpots) lightTower(b, x, z, h, center);

  // ---------------------------------------------------------------- foul poles, dugouts, bullpen
  b.cyl(0.25, 20, 'yellow', { x: HX - 0.6, y0: 0, z: WALL_Z + 0.6, seg: 10 });
  b.cyl(0.25, 14, 'yellow', { x: HX + 92.5, y0: 0, z: HZ - 0.6, seg: 10 });
  for (const [dx, dz, ry] of [[-11.5, -16, 0], [16, 11.2, Math.PI / 2]]) {
    b.box(dz < 0 ? 2.4 : 14, 1.4, dz < 0 ? 14 : 2.4, 'fp_green', { x: HX + dx, y0: 0, z: HZ + dz, ry: 0 });
  }
  b.solid(4, 12, 4, { x: HX - 0.6, z: WALL_Z + 0.6 });

  // colliders along the outer perimeter
  for (const line of [outer, bl.outer]) {
    for (let i = 0; i < line.length - 1; i += 2) {
      const a = line[i], c = line[Math.min(i + 2, line.length - 1)];
      const len = Math.hypot(c[0] - a[0], c[1] - a[1]);
      b.collider((a[0] + c[0]) / 2, 6, (a[1] + c[1]) / 2, len / 2 + 0.5, 6, 0.8, Math.atan2(c[0] - a[0], c[1] - a[1]) - Math.PI / 2);
    }
  }
  return { lod: { near: 160, mid: 900, cull: 2600 } };
}

// ------------------------------------------------------------------ helpers
function smooth(pts, sub) {
  const curve = new THREE.CatmullRomCurve3(pts.map(([x, z]) => new THREE.Vector3(x, 0, z)), false, 'centripetal');
  const n = (pts.length - 1) * sub;
  return curve.getSpacedPoints(n).map((v) => [v.x, v.z]);
}

function normalsFor(line, away) {
  const out = [];
  for (let i = 0; i < line.length; i++) {
    const a = line[Math.max(0, i - 1)], c = line[Math.min(line.length - 1, i + 1)];
    let nx = c[1] - a[1], nz = -(c[0] - a[0]);
    const l = Math.hypot(nx, nz) || 1;
    nx /= l;
    nz /= l;
    // point away from the field centre
    if ((line[i][0] - away[0]) * nx + (line[i][1] - away[1]) * nz < 0) {
      nx = -nx;
      nz = -nz;
    }
    out.push([nx, nz]);
  }
  return out;
}

const offsetPt = (p, n, d) => [p[0] + n[0] * d, p[1] + n[1] * d];
const offsetLine = (line, ns, d) => line.map((p, i) => offsetPt(p, ns[i], d));

/** Stepped seating band rising away from the field. UV: u = metres/9.2 along, riser v 0..0.5, tread 0.5..1. */
function band(inner, rows, rowD, rowH, y0, away, clamp) {
  const normals = normalsFor(inner, away);
  const pos = [], uv = [], nor = [];
  const lens = [0];
  for (let i = 1; i < inner.length; i++) lens.push(lens[i - 1] + Math.hypot(inner[i][0] - inner[i - 1][0], inner[i][1] - inner[i - 1][1]));
  const pt = (i, r) => {
    let [x, z] = offsetPt(inner[i], normals[i], r * rowD);
    if (clamp) {
      x = Math.min(x, clamp.maxX);
      z = Math.max(z, clamp.minZ);
    }
    return [x, z];
  };
  const quad = (a, b2, c, d, uvs, n) => {
    for (const k of [0, 1, 2, 0, 2, 3]) {
      const v = [a, b2, c, d][k];
      pos.push(v[0], v[1], v[2]);
      uv.push(uvs[k][0], uvs[k][1]);
      nor.push(n[0], n[1], n[2]);
    }
  };
  for (let r = 0; r < rows; r++) {
    const yLo = y0 + r * rowH, yHi = y0 + (r + 1) * rowH;
    for (let i = 0; i < inner.length - 1; i++) {
      const p0 = pt(i, r), p1 = pt(i + 1, r), q0 = pt(i, r + 1), q1 = pt(i + 1, r + 1);
      const u0 = lens[i] / 9.2, u1 = lens[i + 1] / 9.2;
      const nn = normals[i];
      // riser (faces the field)
      quad([p0[0], yLo, p0[1]], [p1[0], yLo, p1[1]], [p1[0], yHi, p1[1]], [p0[0], yHi, p0[1]], [[u0, 0], [u1, 0], [u1, 0.5], [u0, 0.5]], [-nn[0], 0, -nn[1]]);
      // tread
      quad([p0[0], yHi, p0[1]], [p1[0], yHi, p1[1]], [q1[0], yHi, q1[1]], [q0[0], yHi, q0[1]], [[u0, 0.5], [u1, 0.5], [u1, 1], [u0, 1]], [0, 1, 0]);
    }
  }
  // back wall behind the top row down to the ground (concourse face)
  const top = y0 + rows * rowH;
  for (let i = 0; i < inner.length - 1; i++) {
    const p0 = pt(i, rows), p1 = pt(i + 1, rows);
    quad([p1[0], 0, p1[1]], [p0[0], 0, p0[1]], [p0[0], top, p0[1]], [p1[0], top, p1[1]], [[0, 0], [0, 0], [0, 0], [0, 0]], [normals[i][0], 0, normals[i][1]]);
  }
  // under-face (seen from the front edge): front wall from ground to first row
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('normal', new THREE.Float32BufferAttribute(nor, 3));
  g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
  fixWind(g);
  const outer = inner.map((_, i) => pt(i, rows));
  return { geo: g, normals, outer };
}

function fixWind(g) {
  const p = g.attributes.position.array, n = g.attributes.normal.array, u = g.attributes.uv.array;
  const a = new THREE.Vector3(), b = new THREE.Vector3(), c = new THREE.Vector3();
  for (let i = 0, t = 0; i < p.length; i += 9, t += 6) {
    a.fromArray(p, i);
    b.fromArray(p, i + 3);
    c.fromArray(p, i + 6);
    const f = b.sub(a).cross(c.sub(a));
    if (f.x * n[i] + f.y * n[i + 1] + f.z * n[i + 2] < 0) {
      for (let k = 0; k < 3; k++) [p[i + 3 + k], p[i + 6 + k]] = [p[i + 6 + k], p[i + 3 + k]];
      for (let k = 0; k < 2; k++) [u[t + 2 + k], u[t + 4 + k]] = [u[t + 4 + k], u[t + 2 + k]];
    }
  }
}

/** Vertical ribbon wall along a polyline between heights y0..y1 (double faced via thickness). */
function ribbonWall(line, y0, y1, normals, off = 0, thick = 0.35) {
  const pos = [], nor = [];
  const push = (v, n) => {
    pos.push(...v);
    nor.push(...n);
  };
  for (let i = 0; i < line.length - 1; i++) {
    for (const side of [-1, 1]) {
      const d = off + (side * thick) / 2;
      const a = offsetPt(line[i], normals[i], d), c = offsetPt(line[i + 1], normals[i + 1], d);
      const n = [normals[i][0] * side, 0, normals[i][1] * side];
      const A = [a[0], y0, a[1]], B = [c[0], y0, c[1]], C = [c[0], y1, c[1]], D = [a[0], y1, a[1]];
      for (const v of [A, B, C, A, C, D]) push(v, n);
    }
    // top cap
    const a0 = offsetPt(line[i], normals[i], off - thick / 2), a1 = offsetPt(line[i], normals[i], off + thick / 2);
    const c0 = offsetPt(line[i + 1], normals[i + 1], off - thick / 2), c1 = offsetPt(line[i + 1], normals[i + 1], off + thick / 2);
    for (const v of [[a0[0], y1, a0[1]], [c0[0], y1, c0[1]], [c1[0], y1, c1[1]], [a0[0], y1, a0[1]], [c1[0], y1, c1[1]], [a1[0], y1, a1[1]]]) push(v, [0, 1, 0]);
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('normal', new THREE.Float32BufferAttribute(nor, 3));
  g.setAttribute('uv', new THREE.Float32BufferAttribute(new Float32Array((pos.length / 3) * 2), 2));
  fixWind(g);
  return g;
}

/** Horizontal slab between two polylines at height y (thickness t). */
function ribbonFlat(a, c, y, t) {
  const pos = [], nor = [];
  for (let i = 0; i < a.length - 1; i++) {
    for (const [yy, ny] of [[y, 1], [y - t, -1]]) {
      const v = [[a[i][0], yy, a[i][1]], [a[i + 1][0], yy, a[i + 1][1]], [c[i + 1][0], yy, c[i + 1][1]], [a[i][0], yy, a[i][1]], [c[i + 1][0], yy, c[i + 1][1]], [c[i][0], yy, c[i][1]]];
      for (const p of v) {
        pos.push(...p);
        nor.push(0, ny, 0);
      }
    }
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('normal', new THREE.Float32BufferAttribute(nor, 3));
  g.setAttribute('uv', new THREE.Float32BufferAttribute(new Float32Array((pos.length / 3) * 2), 2));
  fixWind(g);
  return g;
}

/** Brick exterior with arched gates and windows along the stands' outer edge, steel frame above. */
function facadeAlong(b, outer, normals, brick, green) {
  b.add(ribbonWall(outer, 0, 11.4, normals, 0.2, 0.5), brick, { uv: 'box' });
  // cornice + steel upper framing
  b.add(ribbonWall(outer, 11.4, 12.0, normals, 0.35, 0.8), 'creamPaint', { uv: 'box' });
  b.add(ribbonWall(outer, 18.0, 19.4, normals, 0.2, 0.4), green, { uv: 'box' });
  let acc = 0;
  for (let i = 0; i < outer.length - 1; i++) {
    const a = outer[i], c = outer[i + 1];
    const len = Math.hypot(c[0] - a[0], c[1] - a[1]);
    const n = normals[i];
    const ry = Math.atan2(n[0], n[1]);
    // steel columns
    b.box(0.4, 6, 0.4, green, { x: a[0] + n[0] * 0.3, y0: 12, z: a[1] + n[1] * 0.3, tier: 'mid' });
    // arched openings: framed recessed panels (gates / windows) every ~5.5 m
    for (let s = (5.5 - (acc % 5.5)); s < len; s += 5.5) {
      const t = s / len;
      const x = a[0] + (c[0] - a[0]) * t + n[0] * 0.48, z = a[1] + (c[1] - a[1]) * t + n[1] * 0.48;
      b.at({ x, y: 0, z, ry }, () => {
        const gate = { x: 0, y: 0.0, w: 3.0, h: 4.6, arch: true };
        const win = { x: 0, y: 6.2, w: 2.4, h: 3.6, arch: true };
        b.pane(openingPathShape(gate), 'door', { z: -0.02, uvRect: [0, 0, 0.5, 1], tier: 'mid' });
        b.pane(openingPathShape(win), 'winFan', { z: -0.02, uvRect: [0, 0, 0.5, 1], tier: 'mid' });
        b.box(3.6, 0.3, 0.25, 'creamPaint', { y0: 5.4, z: 0.05, tier: 'mid' });
        b.box(0.5, 0.7, 0.2, 'creamPaint', { y0: 4.5, z: 0.06, tier: 'mid' });
      });
    }
    acc += len;
  }
}

function openingPathShape(h) {
  const s = new THREE.Shape();
  const r = h.w / 2;
  s.moveTo(h.x - r, h.y).lineTo(h.x + r, h.y).lineTo(h.x + r, h.y + h.h - r);
  s.absarc(h.x, h.y + h.h - r, r, 0, Math.PI, false);
  s.lineTo(h.x - r, h.y);
  return s;
}

function lightTower(b, x, z, h, center) {
  const ang = Math.atan2(center.x - x, center.z - z);
  b.at({ x, y: 0, z, ry: ang }, () => {
    // tapered steel lattice mast
    const legs = [[-0.9, -0.9], [0.9, -0.9], [0.9, 0.9], [-0.9, 0.9]];
    for (const [lx, lz] of legs) b.strut(new THREE.Vector3(lx * 1.6, 0, lz * 1.6), new THREE.Vector3(lx * 0.6, h - 4, lz * 0.6), 0.22, 'steelDark');
    b.inTier('mid', () => {
      for (let y = 2; y < h - 6; y += 3.2) {
        const k0 = 1.6 - (y / (h - 4)) * 1.0, k1 = 1.6 - ((y + 3.2) / (h - 4)) * 1.0;
        for (let i = 0; i < 4; i++) {
          const [ax, az] = legs[i], [bx, bz] = legs[(i + 1) % 4];
          b.strut(new THREE.Vector3(ax * k0, y, az * k0), new THREE.Vector3(bx * k1, y + 3.2, bz * k1), 0.08, 'steelDark');
        }
      }
    });
    // light bank facing the field, tilted down
    b.at({ x: 0, y: h, z: 0.8, rx: 0.35 }, () => {
      b.box(10.4, 6.4, 0.5, 'steelDark', { y: 0, z: -0.3 });
      b.quad(10, 6, 'fp_lights', { y: 0, z: 0.01 });
    });
  });
}

// ------------------------------------------------------------------ textures
/** The field drawn over the local rectangle r {x0, z0, w, d} (metres) into an S x S canvas. */
function fieldTexture(S, r) {
  const W = S, H = S;
  const sx = W / r.w, sz = H / r.d;
  return canvasTex(W, H, (g) => {
    // grass with diamond mowing pattern
    g.fillStyle = '#3f7a2f';
    g.fillRect(0, 0, W, H);
    g.save();
    g.scale(sx, sz);
    g.translate(HX - r.x0, HZ - r.z0);
    g.rotate(Math.PI / 4);
    for (let k = -40; k < 40; k++) {
      g.fillStyle = k % 2 ? 'rgba(255,255,230,0.07)' : 'rgba(0,30,0,0.06)';
      g.fillRect(k * 5, -300, 5, 600);
      g.fillRect(-300, k * 5, 600, 5);
    }
    g.restore();
    // subtle noise: 25 cm flecks, the same density on either canvas
    const rnd = mulberry32(5);
    g.save();
    g.scale(sx, sz);
    for (let i = 0, n = Math.round(r.w * r.d * 0.38); i < n; i++) {
      g.fillStyle = rnd() < 0.5 ? 'rgba(20,50,10,0.12)' : 'rgba(150,190,90,0.08)';
      g.fillRect(rnd() * r.w, rnd() * r.d, 0.25, 0.25);
    }
    g.translate(-r.x0, -r.z0);
    const P = (phi, d) => polar(phi, d);
    // warning track along the outfield wall
    const fence = [];
    for (let k = 0; k <= 40; k++) {
      const phi = (k / 40) * (Math.PI / 2);
      fence.push(fenceDist(phi));
    }
    g.fillStyle = '#9a6a45';
    g.beginPath();
    g.moveTo(HX, HZ);
    fence.forEach((d, k) => g.lineTo(...P((k / 40) * (Math.PI / 2), d + 1)));
    g.closePath();
    g.fill();
    g.fillStyle = '#41802f';
    g.beginPath();
    g.moveTo(HX, HZ);
    fence.forEach((d, k) => g.lineTo(...P((k / 40) * (Math.PI / 2), d - 4.5)));
    g.closePath();
    g.fill();
    // redraw the mowing pattern inside the outfield grass (clip)
    g.save();
    g.clip();
    g.translate(HX, HZ);
    g.rotate(Math.PI / 4);
    for (let k = -40; k < 40; k++) {
      g.fillStyle = k % 2 ? 'rgba(255,255,220,0.09)' : 'rgba(0,30,0,0.07)';
      g.fillRect(k * 5, -300, 5, 600);
      g.fillRect(-300, k * 5, 600, 5);
    }
    g.restore();
    // infield dirt arc around the mound
    const mound = P(Math.PI / 4, 18.4);
    g.fillStyle = '#a5714a';
    g.beginPath();
    g.moveTo(HX, HZ);
    g.arc(mound[0], mound[1], 29, Math.PI / 4 - Math.PI / 2 - 0.9 + Math.PI, Math.PI / 4 + Math.PI / 2 + 0.9 + Math.PI, false);
    g.closePath();
    g.fill();
    // infield grass square
    const B = 27.43;
    const base = (bx, bz) => [HX + bx, HZ + bz];
    g.fillStyle = '#448634';
    g.beginPath();
    const inset = 1.6;
    g.moveTo(...base(inset * 1.4, -inset * 1.4 + 0.0));
    g.lineTo(...base(B - inset, -inset));
    g.lineTo(...base(B - inset, -(B - inset)));
    g.lineTo(...base(inset, -(B - inset)));
    g.closePath();
    g.fill();
    // home plate circle, mound, base cut-outs
    g.fillStyle = '#a5714a';
    for (const [c, r] of [[[HX, HZ], 4.0], [mound, 2.8], [base(B, 0), 2.0], [base(B, -B), 2.0], [base(0, -B), 2.0]]) {
      g.beginPath();
      g.arc(c[0], c[1], r, 0, Math.PI * 2);
      g.fill();
    }
    // foul lines and batter's boxes
    g.strokeStyle = '#f4f4ee';
    g.lineWidth = 0.12;
    g.beginPath();
    g.moveTo(HX, HZ);
    g.lineTo(...P(0, 92));
    g.moveTo(HX, HZ);
    g.lineTo(...P(Math.PI / 2, 92.5));
    g.stroke();
    g.strokeRect(HX - 1.6, HZ - 0.4, 1.2, 1.8);
    g.strokeRect(HX + 0.4, HZ - 0.4, 1.2, 1.8);
    g.fillStyle = '#ffffff';
    for (const c of [base(B, 0), base(B, -B), base(0, -B)]) g.fillRect(c[0] - 0.19, c[1] - 0.19, 0.38, 0.38);
    g.fillRect(HX - 0.2, HZ - 0.2, 0.4, 0.4);
    g.fillRect(mound[0] - 0.3, mound[1] - 0.08, 0.6, 0.16);
    // on-deck circles
    for (const c of [base(-8, 8), base(8, 8)]) {
      g.beginPath();
      g.arc(c[0], c[1], 0.9, 0, Math.PI * 2);
      g.fillStyle = '#a5714a';
      g.fill();
    }
    g.restore();
  });
}

function fenceDist(phi) {
  // left-field wall is straight (perpendicular to the LF line), then centre and right field curve in
  const mon = 92 / Math.cos(Math.min(phi, 0.8));
  if (phi <= 0.8) return mon;
  const pts = [[0.8, 121], [0.92, 119], [1.06, 116], [1.2, 112], [1.34, 106], [1.45, 101], [1.5708, 93]];
  for (let i = 1; i < pts.length; i++) {
    if (phi <= pts[i][0]) {
      const t = (phi - pts[i - 1][0]) / (pts[i][0] - pts[i - 1][0]);
      return pts[i - 1][1] + (pts[i][1] - pts[i - 1][1]) * t;
    }
  }
  return 93;
}

function seatTexture() {
  return canvasTex(1024, 256, (g, w, h) => {
    const rnd = mulberry32(77);
    // tread (top half in canvas = v 0.5..1): concrete walkway + seat pans
    g.fillStyle = '#8d8a84';
    g.fillRect(0, 0, w, h / 2);
    // riser (bottom half = v 0..0.5): seat backs
    g.fillStyle = '#6f6c66';
    g.fillRect(0, h / 2, w, h / 2);
    const seatW = (w * 0.5) / 9.2; // 0.5 m seats in a 9.2 m tile
    const n = 16;
    const shirts = ['#1d2c55', '#c8202f', '#f1efe8', '#2a2a2a', '#1f6f45', '#8a8f99', '#d9b26a', '#4867a8'];
    for (let i = 0; i < n; i++) {
      const x = i * seatW + 4;
      // seat backs (riser)
      g.fillStyle = '#1e4d33';
      g.fillRect(x, h * 0.56, seatW - 8, h * 0.4);
      // seat pans (tread, near the riser foot = bottom of the top half)
      g.fillStyle = '#21563a';
      g.fillRect(x, h * 0.32, seatW - 8, h * 0.16);
      if (rnd() < 0.42) {
        // spectator: shirt on the riser, head/shoulders on the tread edge
        g.fillStyle = shirts[Math.floor(rnd() * shirts.length)];
        g.fillRect(x + 4, h * 0.6, seatW - 16, h * 0.34);
        g.fillRect(x + 6, h * 0.22, seatW - 20, h * 0.26);
        g.fillStyle = ['#e2b896', '#b98563', '#7a4f33', '#f0cfb0'][Math.floor(rnd() * 4)];
        g.beginPath();
        g.arc(x + seatW / 2 - 4, h * 0.14, seatW * 0.2, 0, Math.PI * 2);
        g.fill();
      }
    }
    // aisle stairs
    g.fillStyle = '#a5a29b';
    g.fillRect(w * (8 / 9.2), 0, w * (1.2 / 9.2), h);
    g.fillStyle = '#e6c84a';
    g.fillRect(w * (8 / 9.2), h * 0.47, w * (1.2 / 9.2), 6);
  }, { repeat: true });
}

function scoreboardTexture() {
  return canvasTex(1024, 320, (g, w, h) => {
    g.fillStyle = '#245b39';
    g.fillRect(0, 0, w, h);
    g.fillStyle = '#f3f1e6';
    g.font = font(40);
    g.textBaseline = 'middle';
    const innings = 9;
    const x0 = 250, cw = 62;
    for (let i = 0; i < innings; i++) g.fillText(String(i + 1), x0 + i * cw + 18, 40);
    g.fillText('R', x0 + 9 * cw + 30, 40);
    g.fillText('H', x0 + 10 * cw + 30, 40);
    g.fillText('E', x0 + 11 * cw + 30, 40);
    const rows = [['VISITORS', [0, 1, 0, 0, 2, 0, 0]], ['BOSTON', [1, 0, 0, 3, 0, 1, 0]]];
    rows.forEach(([name, runs], r) => {
      const y = 110 + r * 90;
      g.fillStyle = '#f3f1e6';
      g.font = font(44);
      g.fillText(name, 22, y);
      for (let i = 0; i < innings; i++) {
        g.fillStyle = '#123322';
        g.fillRect(x0 + i * cw + 4, y - 32, cw - 10, 64);
        if (i < runs.length) {
          g.fillStyle = '#f3f1e6';
          g.font = font(48);
          g.fillText(String(runs[i]), x0 + i * cw + 20, y + 2);
        }
      }
      const tot = runs.reduce((a, c) => a + c, 0);
      for (const [k, v] of [[9, tot], [10, tot + 4 + r], [11, r]]) {
        g.fillStyle = '#123322';
        g.fillRect(x0 + k * cw + 14, y - 32, cw - 6, 64);
        g.fillStyle = '#f3f1e6';
        g.fillText(String(v), x0 + k * cw + 28, y + 2);
      }
    });
    g.fillStyle = '#f3f1e6';
    g.font = font(30);
    g.fillText('BALL  ●●○   STRIKE  ●○   OUT  ●○', 250, 292);
  });
}

function lightBankTexture() {
  return canvasTex(256, 160, (g, w, h) => {
    g.fillStyle = '#222';
    g.fillRect(0, 0, w, h);
    for (let r = 0; r < 5; r++) {
      for (let c = 0; c < 8; c++) {
        const x = 16 + c * 30, y = 16 + r * 30;
        const gr = g.createRadialGradient(x, y, 1, x, y, 13);
        gr.addColorStop(0, '#ffffff');
        gr.addColorStop(0.6, '#f4f6ff');
        gr.addColorStop(1, '#556');
        g.fillStyle = gr;
        g.beginPath();
        g.arc(x, y, 12, 0, Math.PI * 2);
        g.fill();
      }
    }
  });
}

function screenTexture() {
  return canvasTex(512, 170, (g, w, h) => {
    const gr = g.createLinearGradient(0, 0, w, h);
    gr.addColorStop(0, '#0d2a5c');
    gr.addColorStop(1, '#0a1630');
    g.fillStyle = gr;
    g.fillRect(0, 0, w, h);
    g.fillStyle = '#ffffff';
    g.font = font(64);
    g.textAlign = 'center';
    g.textBaseline = 'middle';
    g.fillText('WELCOME TO THE BALLPARK', w / 2, h * 0.38);
    g.fillStyle = '#e8c547';
    g.font = font(40);
    g.fillText('EST. 1912  ·  BOSTON', w / 2, h * 0.75);
  });
}
