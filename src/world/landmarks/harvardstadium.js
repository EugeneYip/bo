import * as THREE from 'three';

// Harvard Stadium (Allston, 1903): a horseshoe of reinforced concrete. Stepped concrete stands
// round a grass field, open at one end; outside, two storeys of round-arched arcades, and along
// the top rim a continuous open colonnade of Doric columns under a plain entablature. Field
// markings are plain white lines (no lettering or emblems). Fitted to the layout's site (68 x 86,
// the horseshoe at about half the real size): local +z = the open end, +x across the field.

const RI = 18.5; // field edge (inner face of the stands)
const DEPTH = 11.4; // stands depth
const ZC = -8.8; // centre of the curved end
const ZE = 42.6; // open end of the arms
const ROWS = 19, RUN = DEPTH / ROWS, RISE = 0.52, Y0 = 1.4; // seating steps
const TOP = Y0 + ROWS * RISE; // rim of the stands

export default function build(b) {
  const L = b.lib;
  L.define('hs_conc', { pbr: 'concrete_wall_008', arm: true, scale: 5, rgb: [1.38, 1.34, 1.24], macro: 0.14, grime: 0.3, soilY: 0, soilH: 4 });
  L.define('hs_seat', { pbr: 'concrete_wall_008', arm: true, scale: 3, rgb: [1.25, 1.22, 1.15], macro: 0.1, grime: 0.15 });
  L.define('hs_turf', { pbr: 'leafy_grass', scale: 4, color: 0x8fae70, rough: 0.95, macro: 0.25 });
  L.define('hs_line', { color: 0xf2f2ee, rough: 0.8 });

  L.define('hs_riser', { pbr: 'concrete_wall_008', arm: true, scale: 3, rgb: [0.86, 0.84, 0.8], macro: 0.12, grime: 0.35 });
  L.define('hs_rail', { color: 0x2e3133, metal: 0.6, rough: 0.45 });
  const path = uPath(0);
  // seating: stepped section swept round the horseshoe; the treads (the seats) pale and worn, the
  // risers in their own shade so the rows read as rows from across the field
  const tread = [], riser = [[0, 0], [0, Y0]];
  b.add(sweep(path, riser, true), 'hs_riser', { uv: 'box' });
  for (let i = 0; i < ROWS; i++) {
    const o0 = i * RUN, o1 = (i + 1) * RUN, y = Y0 + i * RISE;
    tread.push([[o0, y], [o1, y]]);
    b.add(sweep(path, [[o1, y], [o1, y + RISE]], true), 'hs_riser', { uv: 'box', tier: i % 2 ? 'mid' : undefined });
  }
  // each row a slightly different tone, darker into the corner under the next riser (dirt and
  // shade collect there), the front edge worn pale
  b.add(mergeSweeps(path, tread, (r, k) => (0.93 + 0.09 * fract(Math.sin(r * 12.9898) * 43758.5453)) * (k ? 0.8 : 1.04)), 'hs_seat', { uv: 'box' });
  aisles(b, path);
  // the rim walkway behind the top row
  b.add(sweep(path, [[DEPTH, TOP], [DEPTH + 3.2, TOP]], true), 'hs_conc', { uv: 'box' });
  // ends of the two arms: the stepped section, one block per row (a triangulated outline of the
  // staircase leaves zero-area triangles whose normals light up as hot spots)
  for (const s of [-1, 1]) {
    for (let i = 0; i < ROWS; i++) b.box(RUN, Y0 + i * RISE, 0.4, 'hs_conc', { x: s * (RI + (i + 0.5) * RUN), y0: 0, z: ZE + 0.2 });
    b.box(3.2, TOP, 0.4, 'hs_conc', { x: s * (RI + DEPTH + 1.6), y0: 0, z: ZE + 0.2 });
  }
  outerArcade(b);
  colonnade(b);
  field(b);
  colliders(b);
  return { lod: { near: 160, mid: 1000, cull: 4500 } };
}

/** Horseshoe centre line offset o outward from the field edge: [{x, z, nx, nz}] from one arm end round to the other. */
function uPath(o) {
  const r = RI + o, pts = [];
  pts.push({ x: r, z: ZE, nx: 1, nz: 0 }, { x: r, z: ZC, nx: 1, nz: 0 });
  const n = 24;
  for (let i = 1; i < n; i++) {
    const a = (i / n) * Math.PI; // 0 = +x, PI/2 = -z, PI = -x
    pts.push({ x: Math.cos(a) * r, z: ZC - Math.sin(a) * r, nx: Math.cos(a), nz: -Math.sin(a) });
  }
  pts.push({ x: -r, z: ZC, nx: -1, nz: 0 }, { x: -r, z: ZE, nx: -1, nz: 0 });
  return pts;
}

/**
 * Sweep a profile [[offset outward, y], ...] along the path: quads between stations. Unflipped,
 * a segment of rising y faces outward and one of growing offset faces down (a closed loop listed
 * bottom, outer side, top, inner side faces out); flip turns every face round.
 */
function sweep(path, prof, flip = false) {
  const pos = [];
  const v = (p, [o, y]) => [p.x + p.nx * o, y, p.z + p.nz * o];
  for (let i = 0; i < path.length - 1; i++) {
    const a = path[i], c = path[i + 1];
    for (let j = 0; j < prof.length - 1; j++) {
      const a0 = v(a, prof[j]), a1 = v(a, prof[j + 1]), c0 = v(c, prof[j]), c1 = v(c, prof[j + 1]);
      if (flip) pos.push(...a0, ...c1, ...c0, ...a0, ...a1, ...c1);
      else pos.push(...a0, ...c0, ...c1, ...a0, ...c1, ...a1);
    }
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.computeVertexNormals();
  return g;
}

const fract = (v) => v - Math.floor(v);

/** Several swept two-point profiles in one geometry (one draw for all the treads); aoFn(row, end)
 * shades each profile's front (0) and back (1) edge. */
function mergeSweeps(path, profs, aoFn) {
  const parts = profs.map((pr) => sweep(path, pr, true));
  const n = parts.reduce((a, g) => a + g.attributes.position.count, 0);
  const pos = new Float32Array(n * 3), nor = new Float32Array(n * 3), ao = new Float32Array(n);
  const END = [0, 1, 0, 0, 1, 1]; // profile point per vertex of a flipped quad: a0 c1 c0 a0 a1 c1
  let k = 0;
  parts.forEach((g, r) => {
    const c = g.attributes.position.count;
    pos.set(g.attributes.position.array, k * 3);
    nor.set(g.attributes.normal.array, k * 3);
    for (let i = 0; i < c; i++) ao[k + i] = aoFn ? aoFn(r, END[i % 6]) : 1;
    k += c;
    g.dispose();
  });
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  g.setAttribute('normal', new THREE.BufferAttribute(nor, 3));
  g.setAttribute('ao', new THREE.BufferAttribute(ao, 1));
  return g;
}

/** Aisle stairs down the stands every ~11 m: half-height steps in the darker concrete, a steel
 * handrail down the middle following the steps' slope on posts standing on the treads. */
function aisles(b, path) {
  const len = [];
  let tot = 0;
  for (let i = 0; i < path.length - 1; i++) {
    const l = Math.hypot(path[i + 1].x - path[i].x, path[i + 1].z - path[i].z);
    len.push(l);
    tot += l;
  }
  const n = Math.round(tot / 11);
  b.inTier('mid', () => {
    for (let k = 1; k < n; k++) {
      let d = (tot * k) / n, i = 0;
      while (d > len[i]) d -= len[i++];
      const a = path[i], c = path[i + 1], t = d / len[i];
      const x = a.x + (c.x - a.x) * t, z = a.z + (c.z - a.z) * t, nx = a.nx + (c.nx - a.nx) * t, nz = a.nz + (c.nz - a.nz) * t;
      const ry = Math.atan2(nx, nz);
      b.at({ x, z, ry }, () => {
        for (let r = 0; r < ROWS; r++) b.box(1.3, RISE * 0.5, RUN * 0.5, 'hs_riser', { y0: Y0 + r * RISE, z: (r + 0.75) * RUN, tint: 0xd8d8d8 });
        // the handrail runs 0.9 m over the line of the nosings, on a post at each end (the ends
        // turned down onto the steps, nothing hanging in the air) and one every third row
        const zA = 0.15, zB = DEPTH - 0.3, railY = (z) => Y0 + (z * RISE) / RUN + 0.9;
        const floorY = (z) => Y0 + Math.min(ROWS - 1, Math.floor(z / RUN)) * RISE;
        b.strut(new THREE.Vector3(0, railY(zA), zA), new THREE.Vector3(0, railY(zB), zB), 0.065, 'hs_rail');
        const posts = [zA];
        for (let r = 3; r < ROWS - 1; r += 3) posts.push(r * RUN + 0.15);
        posts.push(zB);
        for (const z of posts) b.box(0.06, railY(z) - floorY(z), 0.06, 'hs_rail', { y0: floorY(z), z });
      });
    }
  });
}

/** Outer wall: two storeys of round arches, on each straight run and on the facets of the curve. */
function outerArcade(b) {
  const R = RI + DEPTH + 3.2, H = TOP, T = 0.9;
  const face = (w, nArch) => {
    const bay = w / nArch, holes = [];
    for (let i = 0; i < nArch; i++) {
      const x = -w / 2 + bay * (i + 0.5);
      holes.push({ x, y: 0, w: bay * 0.58, h: 5.4, arch: true, open: true }, { x, y: 7.0, w: bay * 0.5, h: 3.4, arch: true, open: true });
    }
    b.wall(w, H, T, holes, 'hs_conc');
    b.box(w, 0.5, 0.3, 'hs_conc', { y0: 6.1, z: 0.1, tier: 'mid' });
    b.box(w, 0.6, 0.4, 'hs_conc', { y0: H - 0.6, z: 0.15, tier: 'mid' }); // cornice under the colonnade
    b.inTier('mid', () => {
      // flat pilasters between the arches, archivolt keystones
      for (let i = 0; i <= nArch; i++) {
        const x = -w / 2 + bay * i;
        b.box(Math.min(0.7, bay * 0.18), H - 0.6, 0.22, 'hs_conc', { x, y0: 0, z: 0.11, tint: 0xf2efe8 });
      }
      for (const hl of holes) b.box(0.32, 0.5, 0.18, 'hs_conc', { x: hl.x, y0: hl.y + hl.h - 0.06, z: 0.09 });
    });
    b.aoStrip(w, 1.0, { y: H - 0.6, z: 0.02, k: 0.35 });
  };
  // straight runs (arms): wall faces outward
  for (const s of [-1, 1]) b.at({ x: s * R, z: (ZE + ZC) / 2, ry: (s * Math.PI) / 2 }, () => face(ZE - ZC, 14));
  // curve: 12 flat facets whose outer corners lie on the radius of the straight runs
  const n = 12, th = Math.PI / n;
  const w = 2 * R * Math.sin(th / 2), dist = R * Math.cos(th / 2);
  for (let i = 0; i < n; i++) {
    const a = (i + 0.5) * th;
    b.at({ x: Math.cos(a) * dist, z: ZC - Math.sin(a) * dist, ry: Math.atan2(Math.cos(a), -Math.sin(a)) }, () => face(w, 3));
  }
  // dark interior behind the arches (the vaulted passages under the stands)
  b.add(sweep(uPath(DEPTH + 1.2), [[0, 0], [0, H - 0.4]]), 'black', { uv: 'box', tier: 'mid' });
}

/** Open Doric colonnade along the rim with a plain entablature. */
function colonnade(b) {
  const h = 4.4, y0 = TOP;
  const path = uPath(DEPTH + 1.6);
  // columns every ~3.4 m along the path
  let acc = 0;
  for (let i = 0; i < path.length - 1; i++) {
    const a = path[i], c = path[i + 1];
    const len = Math.hypot(c.x - a.x, c.z - a.z);
    while (acc < len) {
      const t = acc / len;
      b.colonnade(1, a.x + (c.x - a.x) * t, 0, a.z + (c.z - a.z) * t, y0, h, 0.46, 'hs_conc', { order: 'doric', fluted: false });
      acc += 3.4;
    }
    acc -= len;
  }
  b.add(sweep(path, [[-0.7, y0 + h], [0.7, y0 + h], [0.7, y0 + h + 1.0], [-0.7, y0 + h + 1.0], [-0.7, y0 + h]]), 'hs_conc', { uv: 'box' });
}

/** Turf with plain white yard lines and side lines. */
function field(b) {
  const sh = new THREE.Shape();
  sh.moveTo(RI, ZE);
  sh.lineTo(RI, ZC);
  sh.absarc(0, ZC, RI, 0, -Math.PI, true);
  sh.lineTo(-RI, ZE).lineTo(RI, ZE);
  // shape is in (x, z) -> lay it flat: shape y = world -z after rx -PI/2, so mirror z
  const flat = new THREE.Shape(sh.getPoints(32).map((p) => new THREE.Vector2(p.x, -p.y)));
  b.pane(flat, 'hs_turf', { y: 0.24, rx: -Math.PI / 2, uvRect: [0, 0, 12, 20] }); // over the site's paving (0.16)
  b.inTier('mid', () => {
    for (let k = 0; k <= 10; k++) b.box(30, 0.02, 0.16, 'hs_line', { y0: 0.25, z: -22 + k * 6.1 });
    for (const s of [-1, 1]) b.box(0.16, 0.02, 61, 'hs_line', { x: s * 15, y0: 0.25, z: 8.5 });
    // short marks every 1.22 m along the sidelines and the two inbound rows
    for (let z = -22 + 1.22; z < 39 - 0.6; z += 1.22) {
      for (const x of [-14.6, -3.4, 3.4, 14.6]) b.box(0.6, 0.02, 0.1, 'hs_line', { x, y0: 0.25, z });
    }
    // goalposts behind each end line: a padded gooseneck post, the crossbar and two tall uprights
    for (const [zl, d] of [[-22, -1], [39, 1]]) {
      const zb = zl + d * 1.1;
      b.box(0.32, 1.8, 0.32, 'hs_line', { y0: 0.24, z: zb, tint: 0x9a9a96 }); // pad
      b.cyl(0.09, 2.7, 'hs_line', { y0: 0.24, z: zb, seg: 8 });
      b.box(0.14, 0.14, 1.2, 'hs_line', { y0: 2.8, z: zb - d * 0.55 });
      b.box(3.6, 0.14, 0.14, 'hs_line', { y0: 2.8, z: zl });
      for (const sx of [-1, 1]) b.cyl(0.06, 5.4, 'hs_line', { x: sx * 1.73, y0: 2.85, z: zl, seg: 6 });
    }
  });
}

function colliders(b) {
  const R0 = RI, R1 = RI + DEPTH + 3.2, hy = TOP / 2;
  for (const s of [-1, 1]) b.collider(s * (R0 + R1) / 2, hy, (ZE + ZC) / 2, (R1 - R0) / 2, hy, (ZE - ZC) / 2);
  const n = 8;
  for (let i = 0; i < n; i++) {
    const a = (i + 0.5) * (Math.PI / n), rm = (R0 + R1) / 2;
    const chord = 2 * R1 * Math.sin(Math.PI / n / 2) + 1;
    b.collider(Math.cos(a) * rm, hy, ZC - Math.sin(a) * rm, (R1 - R0) / 2, hy, chord / 2, Math.atan2(Math.cos(a), -Math.sin(a)) + Math.PI / 2);
  }
}
