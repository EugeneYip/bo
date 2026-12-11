import * as THREE from 'three';

// Harvard Stadium (Allston, 1903): a horseshoe of reinforced concrete. Stepped concrete stands
// round a grass field, open at one end; outside, two storeys of round-arched arcades, and along
// the top rim a continuous open colonnade of Doric columns under a plain entablature. Field
// markings are plain white lines (no lettering or emblems). Phase 2 (athletics, west of
// N Harvard St): nominal footprint w 108 x d 124, local +z = the open end, +x across the field.
// Not placed until layout publishes the site. Test-rendered (uncommitted) at the brief anchor as
// { id: 'harvardstadium', name: 'Harvard Stadium', pos: { x: -2302.9, z: -1345.9 }, rot: 2.4, footprint: { w: 108, d: 124 } };
// re-fit pos / rot to the published lot and its front street before committing the entry.

const RI = 27; // field edge (inner face of the stands)
const DEPTH = 24.5; // stands depth
const ZC = -9.4; // centre of the curved end
const ZE = 61.5; // open end of the arms
const ROWS = 26, RUN = DEPTH / ROWS, RISE = 0.52, Y0 = 1.4; // seating steps
const TOP = Y0 + ROWS * RISE; // rim of the stands

export default function build(b) {
  const L = b.lib;
  L.define('hs_conc', { pbr: 'concrete_wall_008', arm: true, scale: 5, rgb: [1.38, 1.34, 1.24], macro: 0.14, grime: 0.3, soilY: 0, soilH: 4 });
  L.define('hs_seat', { pbr: 'concrete_wall_008', arm: true, scale: 3, rgb: [1.25, 1.22, 1.15], macro: 0.1, grime: 0.15 });
  L.define('hs_turf', { pbr: 'leafy_grass', scale: 4, color: 0x8fae70, rough: 0.95, macro: 0.25 });
  L.define('hs_line', { color: 0xf2f2ee, rough: 0.8 });

  const path = uPath(0);
  // seating: stepped section swept round the horseshoe
  const prof = [[0, 0], [0, Y0]];
  for (let i = 0; i < ROWS; i++) prof.push([(i + 1) * RUN, Y0 + i * RISE], [(i + 1) * RUN, Y0 + (i + 1) * RISE]);
  b.add(sweep(path, prof, true), 'hs_seat', { uv: 'box' });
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

/** Outer wall: two storeys of round arches, on each straight run and on the facets of the curve. */
function outerArcade(b) {
  const R = RI + DEPTH + 3.2, H = TOP, T = 0.9;
  const face = (w, nArch) => {
    const bay = w / nArch, holes = [];
    for (let i = 0; i < nArch; i++) {
      const x = -w / 2 + bay * (i + 0.5);
      holes.push({ x, y: 0, w: bay * 0.58, h: 6.2, arch: true, open: true }, { x, y: 8.2, w: bay * 0.5, h: 4.0, arch: true, open: true });
    }
    b.wall(w, H, T, holes, 'hs_conc');
    b.box(w, 0.5, 0.3, 'hs_conc', { y0: 7.3, z: 0.1, tier: 'mid' });
    b.aoStrip(w, 1.0, { y: H, z: 0.02, k: 0.3 });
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
  const h = 5.2, y0 = TOP;
  const path = uPath(DEPTH + 1.6);
  // columns every ~4.2 m along the path
  let acc = 0;
  for (let i = 0; i < path.length - 1; i++) {
    const a = path[i], c = path[i + 1];
    const len = Math.hypot(c.x - a.x, c.z - a.z);
    while (acc < len) {
      const t = acc / len;
      b.colonnade(1, a.x + (c.x - a.x) * t, 0, a.z + (c.z - a.z) * t, y0, h, 0.55, 'hs_conc', { order: 'doric', fluted: false });
      acc += 4.2;
    }
    acc -= len;
  }
  b.add(sweep(path, [[-0.75, y0 + h], [0.75, y0 + h], [0.75, y0 + h + 1.1], [-0.75, y0 + h + 1.1], [-0.75, y0 + h]]), 'hs_conc', { uv: 'box' });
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
  b.pane(flat, 'hs_turf', { y: 0.05, rx: -Math.PI / 2, uvRect: [0, 0, 18, 30] });
  b.inTier('mid', () => {
    for (let k = 0; k <= 10; k++) b.box(44, 0.02, 0.18, 'hs_line', { y0: 0.06, z: -30 + k * 8.2 });
    for (const s of [-1, 1]) b.box(0.18, 0.02, 82, 'hs_line', { x: s * 22, y0: 0.06, z: 11 });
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
