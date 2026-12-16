import * as THREE from 'three';
import { CONTACT_H, TUNNEL_CONTACT_H } from './lines.js';
import { smoothstep } from './path.js';
import { RNG } from '../core/rng.js';
import { col, frameAt, WALL_IN, WALL_OUT, TUNNEL_CEIL } from './track.js';

// Overhead contact system for one line:
//   street: centre poles between the tracks (on the island at island stops) with a double
//           cantilever (main arm, stay, insulators, drop tube, registration arm), simple catenary
//           (messenger + droppers) above a staggered contact wire;
//   trough: brackets on the trough walls / on short posts on the parapets, trolley wire only;
//   tunnel: ceiling hangers.
// Wires are screen-space ribbons (materials.wire): never thinner than a pixel, alpha = coverage.

const STAGGER = 0.2;
const SPAN = 22; // (urban street spans: a support is seldom far out of a street-level frame)
const SYS_H = 1.1; // messenger above the contact wire at a support
const R_CONTACT = 0.0062, R_MESS = 0.0055, R_DROP = 0.0022;
const PRESAG = 1 / 900; // contact wire midspan sag per metre of span (street spans)

/** Contact wire height (world y) above the track at s. */
export function contactY(L, s) {
  if (L.sMouth == null) return L.rail(s) + CONTACT_H;
  const h = TUNNEL_CONTACT_H + (CONTACT_H - TUNNEL_CONTACT_H) * smoothstep(L.sMouth + 4, L.sMouth + 46, s);
  return L.rail(s) + h;
}

/** Signed curvature of the line centre at s (1/m; > 0: turning toward +lat). */
export function curvatureAt(L, s) {
  const a = L.P(s - 2.5, 0, {}), b = L.P(s + 2.5, 0, {});
  return (a.tx * b.tz - a.tz * b.tx) / 5;
}
// the pantograph's working width: the contact wire may stray this far either side of the track
// centre (registrations pulled off outward by up to this much, the chord between them bowing
// inward by as much)
const PANTO_TOL = 0.38;
// longest span whose straight contact wire stays within PANTO_TOL of the track centre either side
// of its pulled-off registrations (sagitta span^2 / 8R <= 2 PANTO_TOL): on a curve the registration
// does the work, not extra poles (a forest of poles on a tight corner); never under 12 m
const spanFor = (L, s, end) => {
  let k = 0;
  for (let q = s; q <= Math.min(end, s + SPAN); q += 2) k = Math.max(k, Math.abs(curvatureAt(L, q)));
  return k > 1e-4 ? Math.max(12, Math.min(SPAN, Math.sqrt((16 * PANTO_TOL) / k))) : SPAN;
};

/** Support stations on the street section (centre poles), avoiding crossover / crossings / shelters;
 * closer together on curves. */
export function poleStations(L) {
  const bad = [];
  if (L.xover) bad.push([L.xover.s0 - 2.5, L.xover.s1 + 2.5]);
  if (L.source !== 'layout') {
    for (const st of L.stops) {
      bad.push([st.r0 - 3.5, st.r0 + 0.8]); // paved crossing + ramp foot
      if (!st.terminal) bad.push([st.r1 - 0.8, st.r1 + 3.5]);
      bad.push([st.c - 6, st.c + 6]); // shelter
    }
  }
  // (layout corridors: centre poles on the bed only, never in a junction box)
  for (const j of L.junctions) bad.push([j.a - (L.source === 'layout' ? 1.5 : 1), j.b + (L.source === 'layout' ? 1.5 : 1)]);
  const isBad = (s) => bad.find(([a, b]) => s > a && s < b);
  const out = [];
  let s = L.sTop + 1.5;
  const end = L.sEnd - 1.4;
  while (isBad(s)) s = isBad(s)[1] + 0.5;
  out.push(s);
  for (let guard = 0; guard < 200 && s < end - 1; guard++) {
    let n = Math.min(end, s + spanFor(L, s, end));
    const z = isBad(n);
    if (z) {
      n = z[0] - 0.5;
      if (n < s + 8) n = z[1] + 0.5;
    }
    if (n >= end - 6) n = end;
    out.push(n);
    s = n;
  }
  return out;
}

/** Wall / parapet bracket stations on the ramp, ceiling hangers in the tunnel. */
function rampStations(L) {
  const out = [];
  if (L.sMouth == null) return out;
  for (let s = L.sMouth + 5; s < L.sTop - 6; s += 19) out.push(s);
  return out;
}

export function buildCatenary(ctx, L, M, B) {
  const group = new THREE.Group();
  group.name = `transit-ocs-${L.id}`;
  const g = B.cast, d = B.flat;
  const wires = { p: [], o: [], w: [], idx: [] };
  const colliders = [];
  const paint = col(0.23, 0.29, 0.26); // dark green-grey poles
  const galv = col(0.55, 0.57, 0.56);
  const insul = col(0.36, 0.2, 0.12);
  const armC = col(0.16, 0.19, 0.18); // painted cantilever tubes: dark against the sky, like the poles

  const wire = (a, b, r) => {
    const base = wires.p.length / 3;
    // v0 (a, +), v1 (a, -), v2 (b, -> + side), v3 (b, -> - side): at b the screen direction flips,
    // so the b end carries its side as +-2 (the shader takes the sign for the offset and flips it
    // back for the coverage ramp, which must run the same way along both long edges)
    for (const [P, O, side] of [[a, b, 1], [a, b, -1], [b, a, -2], [b, a, 2]]) {
      wires.p.push(P[0], P[1], P[2]);
      wires.o.push(O[0], O[1], O[2]);
      wires.w.push(side, r);
    }
    wires.idx.push(base, base + 1, base + 2, base + 1, base + 3, base + 2);
  };
  const polyWire = (pts, r) => {
    for (let i = 0; i < pts.length - 1; i++) wire(pts[i], pts[i + 1], r);
  };
  const at = (s, lat, y) => {
    const f = L.P(s, 0, {});
    return [f.x - f.tz * lat, y, f.z + f.tx * lat];
  };
  const atW = at;

  // ------------------------------------------------------------------ supports
  const surf = poleStations(L);
  const ramp = rampStations(L);
  const tunnel = [];
  if (L.sMouth != null) for (let s = L.sMouth - 3; s > L.sStart + 4; s -= 12) tunnel.unshift(s);
  // registration points (contact wire lateral offset at each support), per track
  const trackLat = (tr, s) => (tr === 'A' ? L.latA(s) : L.latB(s));
  const regs = { A: [], B: [] };
  // (no two supports alike: system height, stay angle, arm overhang and steady-arm reach vary by a
  // few centimetres per cantilever, each pole leans a little its own way, and the droppers are
  // spaced unevenly along each span, so the line does not read as one support stamped down the street)
  const rng = new RNG(`ocs-${L.id}`);
  const stations = [...tunnel.map((s) => ({ s, kind: 'tunnel' })), ...ramp.map((s) => ({ s, kind: 'ramp' })), ...surf.map((s) => ({ s, kind: 'pole' }))];
  stations.forEach((st, i) => {
    // on a curve the wire runs in straight chords between registrations, so each one is pulled off
    // to the outside of the curve by half the chord's sagitta (the chord then crosses the track
    // centre and bows inside it by as much: the wire stays over the pantograph); on the straight,
    // the usual alternating stagger
    let pull = 0;
    if (st.kind === 'pole') {
      const k = curvatureAt(L, st.s);
      const nb = [stations[i - 1], stations[i + 1]].filter((q) => q && q.kind === 'pole').map((q) => Math.abs(q.s - st.s));
      const span = nb.length ? Math.max(...nb) : SPAN;
      const sag = (span * span * Math.abs(k)) / 8;
      if (sag > 0.06) pull = -Math.sign(k) * Math.min(PANTO_TOL, sag / 2);
    }
    for (const tr of ['A', 'B']) {
      const stg = pull ? pull : (i % 2 ? 1 : -1) * STAGGER * (tr === 'A' ? 1 : -1);
      const lat = trackLat(tr, st.s) + stg;
      regs[tr].push({ s: st.s, lat, y: contactY(L, st.s), kind: st.kind, tr, sys: SYS_H + rng.float(-0.07, 0.07), stay: 0.62 + rng.float(-0.07, 0.09), over: 0.35 + rng.float(-0.06, 0.1), reach: 0.55 + rng.float(-0.07, 0.07) });
    }
  });

  // poles: dull weathered paint (dielectric, flag 9: mottling, rain streaks, chips, grime at the
  // foot), not a smooth metallic tube
  const paintP = col(0.165, 0.205, 0.185), poleM = [0.62, 0.05, 0, 9];
  const _m = new THREE.Matrix4();
  const pole = (s, idx) => {
    const f = frameAt(L, () => 0, s);
    const y0 = 0.02 + Math.max(0, L.rail(s) - 0.2);
    const onIsland = L.stops.some((st) => st.kind === 'island' && s > st.r0 && s < st.r1);
    // the foundation stands flush with the ground it is set in (layout corridors: the six-foot
    // ballast between the tracks, under the car bodies' skirt line; a collar standing 0.2 m proud
    // there showed under the nose of a passing car as a grey box between the rails)
    const yG = L.source === 'layout' ? Math.max(L.bedY + 0.014, L.rail(s) - 0.241) : y0;
    const base = onIsland ? 0.47 : yG + 0.035;
    const top = contactY(L, s) + SYS_H + 0.75;
    // lean: 1.5-4.5 cm off plumb at the top, its own direction per pole
    const la = rng.float(0, Math.PI * 2), lm = rng.float(0.015, 0.045);
    const lx = Math.cos(la) * lm, lz = Math.sin(la) * lm;
    const shift = (y) => { const t = Math.max(0, Math.min(1.1, (y - base) / (top - base))); return [lx * t, lz * t]; };
    const P = (y) => { const d = shift(y); return [f.x + d[0], y, f.z + d[1]]; };
    const PB = 0.03; // base plate thickness
    g.color(col(0.55, 0.55, 0.53)).set('aMat', [0.9, 0, 0, 2]);
    if (!onIsland) g.cyl([f.x, base - 0.3, f.z], [f.x, base, f.z], 0.34, 10); // concrete foundation collar
    g.color(paintP).set('aMat', poleM);
    g.cyl(P(base + PB), P(base + 0.2), [0.128, 0.112], 12, false); // butt collar
    g.cyl(P(base + 0.2), P(top), [0.11, 0.075], 12, false);
    g.cyl(P(top), P(top + 0.12), [0.085, 0.02], 8); // finial
    // pole-local frame at height y: x along the track, z toward +lat (the side carrying the
    // fittings below alternates between the tracks), origin on the (leaning) pole axis
    const rAt = (y) => 0.11 - (0.035 * (y - base - 0.2)) / (top - base - 0.2);
    const ang = Math.atan2(f.tx, f.tz) - Math.PI / 2;
    const frameA = (y, a) => { const p = P(y); return _m.makeRotationY(ang + a).setPosition(p[0], y, p[2]); };
    const frame = (y, side = 1) => frameA(y, side > 0 ? 0 : Math.PI);
    // base plate square to the track, an anchor bolt with nut and washer at each corner, a gusset
    // from the plate to the butt between each pair of bolts
    d.transform(frame(base));
    d.color(paintP).set('aMat', poleM);
    d.box(-0.22, 0, -0.22, 0.22, PB, 0.22, { skip: '-y' });
    for (const [ux, uz] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
      const px = -uz * 0.008, pz = ux * 0.008;
      const r0 = 0.105, r1 = 0.205, ya = PB, yb = 0.24;
      for (const sd of [-1, 1]) {
        const o = [px * sd, pz * sd], n = [-uz * sd, 0, ux * sd];
        d.quadN([ux * r0 + o[0], ya, uz * r0 + o[1]], [ux * r1 + o[0], ya, uz * r1 + o[1]], [ux * r0 + o[0], yb, uz * r0 + o[1]], [ux * r0 + o[0], yb, uz * r0 + o[1]], n);
      }
      const e = Math.hypot(r1 - r0, yb - ya), n = [(ux * (yb - ya)) / e, (r1 - r0) / e, (uz * (yb - ya)) / e];
      d.quadN([ux * r1 - px, ya, uz * r1 - pz], [ux * r1 + px, ya, uz * r1 + pz], [ux * r0 + px, yb, uz * r0 + pz], [ux * r0 - px, yb, uz * r0 - pz], n);
    }
    d.color(galv).set('aMat', [0.55, 0.55, 0, 2]);
    for (const [bx, bz] of [[1, 1], [1, -1], [-1, 1], [-1, -1]]) {
      const x = bx * 0.165, z = bz * 0.165;
      d.cyl([x, PB, z], [x, PB + 0.006, z], 0.036, 8, 'b'); // washer
      d.cyl([x, PB + 0.006, z], [x, PB + 0.034, z], 0.029, 6, 'b'); // nut
      d.cyl([x, PB + 0.034, z], [x, PB + 0.07, z], 0.013, 5, 'b'); // bolt end
    }
    d.transform(null);
    // fittings toward one track (alternate poles, alternate tracks): an enamelled pole-number
    // plate at eye height, a bonding cable from the base up to a clamp, and on every other pole a
    // small galvanised feeder cabinet on two strap bands with its conduit down into the foundation
    const side = idx % 2 ? 1 : -1;
    {
      const yP = base + 2.35, r = rAt(yP);
      d.transform(frame(yP, side));
      d.color(col(0.86, 0.84, 0.76)).set('aMat', [0.35, 0, 0, 0]);
      d.box(-0.05, 0, r - 0.004, 0.05, 0.26, r + 0.008, { skip: '-z' });
      d.color(col(0.03, 0.03, 0.03)).set('aMat', [0.5, 0, 0, 0]);
      for (let k = 0; k < 3; k++) d.box(-0.025, 0.035 + k * 0.075, r + 0.008, 0.025, 0.085 + k * 0.075, r + 0.0095, { skip: '-z' });
      d.transform(null);
    }
    {
      // bonding cable on the far side from the plate (copper going brown), held by three clamps
      const ya = base + PB, yb = base + 2.0;
      const off = (y) => rAt(Math.max(y, base + 0.2)) + 0.018;
      d.color(col(0.33, 0.21, 0.13)).set('aMat', [0.45, 0.6, 0, 2]);
      const cA = frame(ya, -side), pts = [[0.2, PB + 0.012, 0], [0.135, 0.24, 0], [off(base + 0.5), 0.5, 0], [off(yb), yb - base, 0]];
      const w = pts.map(([z, y]) => { const v = new THREE.Vector3(0, y, z).applyMatrix4(cA); return [v.x, base + y, v.z]; });
      // (the pole leans: each point follows the axis at its own height)
      for (let k = 0; k < w.length; k++) { const dd = shift(w[k][1]), d0 = shift(ya); w[k][0] += dd[0] - d0[0]; w[k][2] += dd[1] - d0[1]; }
      for (let k = 0; k < w.length - 1; k++) d.cyl(w[k], w[k + 1], 0.009, 5, false);
      d.color(galv).set('aMat', [0.5, 0.6, 0, 2]);
      for (const y of [base + 0.7, base + 1.35, base + 1.95]) {
        d.transform(frame(y, -side));
        const r = rAt(y);
        d.box(-0.025, -0.015, r - 0.003, 0.025, 0.015, r + 0.032, { skip: '-z' });
        d.transform(null);
      }
    }
    if (idx % 4 < 2) {
      // (on the side along the track: clear of the cars' swept envelope)
      const yC = base + 1.05, r = rAt(yC + 0.2);
      d.transform(frameA(yC, (side * Math.PI) / 2));
      d.color(galv).set('aMat', [0.55, 0.45, 0, 2]);
      d.box(-0.12, 0, r + 0.025, 0.12, 0.36, r + 0.16); // cabinet
      d.color(col(0.4, 0.41, 0.4)).set('aMat', [0.5, 0.4, 0, 2]);
      d.box(-0.13, 0.36, r + 0.015, 0.13, 0.38, r + 0.175); // drip cap
      d.box(0.1, 0.06, r + 0.16, 0.112, 0.3, r + 0.168, { skip: '-z' }); // hinge strip
      d.color(col(0.08, 0.08, 0.08)).set('aMat', [0.5, 0.3, 0, 0]);
      d.box(-0.1, 0.16, r + 0.16, -0.085, 0.2, r + 0.172, { skip: '-z' }); // lock
      d.color(galv).set('aMat', [0.5, 0.6, 0, 2]);
      for (const yb of [0.07, 0.29]) d.cyl([0, yb, 0], [0, yb + 0.03, 0], r + 0.012, 12, false); // strap bands
      d.cyl([0.06, 0, r + 0.08], [0.06, base + PB - yC + 0.02, r + 0.08], 0.022, 6, false); // conduit
      d.transform(null);
    }
    colliders.push({ c: { x: f.x, y: base + 1.5, z: f.z }, h: { x: 0.14, y: 1.5, z: 0.14 }, yaw: 0, thin: true });
    return { f, top, shift };
  };

  // cantilever from a mount point (lat m, height ym) toward one track at s. The tubes (arm, stay,
  // drop tube) are cast props (shadows, seen from afar); the small fittings (clamps, insulators,
  // the registration arm) go to the detail batch: no shadow pass, culled at range with the rails
  const cantilever = (s, mLat, reg, withMessenger, shift = null) => {
    const latT = reg.lat;
    const cY = reg.y;
    const yArm = withMessenger ? cY + reg.sys : cY + 0.42;
    const sg = Math.sign(latT - mLat) || 1;
    const tip = latT + sg * reg.over;
    const yStay = yArm + reg.stay;
    // (a leaning pole carries the arm roots with it: the offset fades out toward the arm tip)
    const root = mLat + sg * 0.1;
    const at = (s_, lat, y) => {
      const p = atW(s_, lat, y);
      if (!shift) return p;
      const k = Math.max(0, Math.min(1, (tip - lat) / (tip - root))), dd = shift(y);
      return [p[0] + dd[0] * k, p[1], p[2] + dd[1] * k];
    };
    // pole bracket (hinge clamp) where the arm and the stay meet the mount
    d.color(paintP).set('aMat', poleM);
    for (const y of [yArm, yStay]) {
      const p = at(s, root, y);
      d.box(p[0] - 0.07, y - 0.06, p[2] - 0.07, p[0] + 0.07, y + 0.06, p[2] + 0.07, { skip: '-y' });
    }
    // main arm (tube) and the stay (tie rod) above it
    g.color(armC).set('aMat', [0.45, 0.6, 0, 2]);
    g.cyl(at(s, root, yArm), at(s, tip, yArm), 0.046, 8);
    const s0p = [root, yStay], s1p = [mLat + (tip - mLat) * 0.68, yArm + 0.03];
    const stayAt = (t) => at(s, s0p[0] + (s1p[0] - s0p[0]) * t, s0p[1] + (s1p[1] - s0p[1]) * t);
    g.cyl(stayAt(0), stayAt(1), 0.032, 6); // stay
    // brown porcelain insulators: on the arm near the mount, and on the stay
    d.color(insul).set('aMat', [0.35, 0.1, 0, 0]);
    const ins = mLat + sg * 0.36;
    for (let k = -1; k <= 1; k++) d.cyl(at(s, ins + sg * (k * 0.07 - 0.02), yArm), at(s, ins + sg * (k * 0.07 + 0.02), yArm), 0.064, 8); // sheds
    d.cyl(at(s, ins - sg * 0.13, yArm), at(s, ins + sg * 0.13, yArm), 0.05, 8, false);
    d.cyl(stayAt(0.1), stayAt(0.22), 0.044, 8, false);
    if (withMessenger) {
      // messenger support: a cap insulator and clamp hanging from the arm over the track
      const mp = at(s, trackLat(reg.tr, s), yArm);
      d.color(insul).set('aMat', [0.35, 0.1, 0, 0]);
      d.cyl([mp[0], yArm - 0.02, mp[2]], [mp[0], yArm - 0.12, mp[2]], 0.045, 8);
      d.color(galv).set('aMat', [0.4, 0.85, 0, 2]);
      d.box(mp[0] - 0.03, yArm - 0.16, mp[2] - 0.03, mp[0] + 0.03, yArm - 0.12, mp[2] + 0.03, { skip: '+y' });
    }
    // drop tube, steady-arm insulator and the registration (steady) arm to the contact wire
    const dLat = latT - sg * reg.reach;
    g.color(armC).set('aMat', [0.45, 0.6, 0, 2]);
    g.cyl(at(s, dLat, yArm), at(s, dLat, cY + 0.3), 0.03, 8, false);
    d.color(galv).set('aMat', [0.4, 0.85, 0, 2]);
    d.box(...(() => { const p = at(s, dLat, cY + 0.3); return [p[0] - 0.045, cY + 0.25, p[2] - 0.045, p[0] + 0.045, cY + 0.33, p[2] + 0.045]; })()); // hinge clip
    d.color(insul).set('aMat', [0.35, 0.1, 0, 0]);
    const iA = at(s, dLat + (reg.lat - dLat) * 0.12, cY + 0.3 - 0.28 * 0.12), iB = at(s, dLat + (reg.lat - dLat) * 0.4, cY + 0.3 - 0.28 * 0.4);
    d.cyl(iA, iB, 0.032, 8);
    d.color(galv).set('aMat', [0.4, 0.85, 0, 2]);
    d.cyl(at(s, dLat, cY + 0.3), iA, 0.02, 6, false);
    d.cyl(iB, at(s, reg.lat, cY + 0.025), 0.02, 6, false);
    d.color(col(0.6, 0.45, 0.3)).set('aMat', [0.3, 0.9, 0, 0]);
    const cp = at(s, reg.lat, cY + 0.02);
    d.box(cp[0] - 0.03, cp[1] - 0.022, cp[2] - 0.03, cp[0] + 0.03, cp[1] + 0.03, cp[2] + 0.03); // clamp
    return { yArm };
  };

  stations.forEach((st, i) => {
    const s = st.s;
    if (st.kind === 'pole') {
      const { shift } = pole(s, i);
      for (const tr of ['A', 'B']) {
        const reg = regs[tr][i];
        cantilever(s, 0, reg, true, shift);
      }
    } else if (st.kind === 'ramp') {
      for (const tr of ['A', 'B']) {
        const reg = regs[tr][i];
        const side = tr === 'A' ? 1 : -1;
        const yArm = reg.y + 0.42;
        const parapetTop = 1.05;
        let mLat = side * WALL_IN;
        if (yArm > parapetTop - 0.15) {
          // short post on the parapet
          mLat = side * (WALL_IN + WALL_OUT) / 2;
          g.color(paint).set('aMat', [0.5, 0.55, 0, 2]);
          g.cyl(at(s, mLat, parapetTop), at(s, mLat, yArm + 0.75), [0.08, 0.06], 10);
          colliders.push({ c: { x: at(s, mLat, 0)[0], y: parapetTop + 1, z: at(s, mLat, 0)[2] }, h: { x: 0.1, y: 1, z: 0.1 }, yaw: 0, thin: true });
        } else {
          g.color(galv).set('aMat', [0.4, 0.85, 0, 2]);
          const p0 = at(s, mLat, yArm - 0.25), p1 = at(s, mLat, yArm + 0.7);
          g.cyl(p0, p1, 0.05, 6); // wall plate / bracket stem
        }
        cantilever(s, mLat, reg, false);
      }
    } else {
      // tunnel: ceiling hanger per track
      for (const tr of ['A', 'B']) {
        const reg = regs[tr][i];
        g.color(galv).set('aMat', [0.4, 0.85, 0, 2]);
        g.cyl(at(s, reg.lat, TUNNEL_CEIL), at(s, reg.lat, reg.y + 0.12), 0.02, 6);
        g.color(insul).set('aMat', [0.35, 0.1, 0, 0]);
        g.cyl(at(s, reg.lat, reg.y + 0.3), at(s, reg.lat, reg.y + 0.12), 0.04, 8);
      }
    }
  });

  // ------------------------------------------------------------------ wires
  // stations along a street span (contact wire points = dropper points), unevenly spaced
  const spanU = new Map();
  const spanStations = (tr, a, b) => {
    const key = `${tr}:${a.s}`;
    if (!spanU.has(key)) {
      const n = Math.max(4, Math.round((b.s - a.s) / 4.5));
      const us = [0];
      for (let j = 1; j < n; j++) us.push((j + rng.float(-0.2, 0.2)) / n);
      us.push(1);
      spanU.set(key, us);
    }
    return spanU.get(key);
  };
  // lateral position of the contact wire along a span: the straight chord between the two
  // registrations where it stays over the track (within 0.4 m of the centre); across a long span on
  // a curve (a junction box, where no pole may stand) it keeps to the track instead
  const chordLats = (tr, a, b, us) => {
    const A = at(a.s, a.lat, 0), Bp = at(b.s, b.lat, 0);
    const out = us.map((u) => {
      const s = a.s + (b.s - a.s) * u, f = L.P(s, 0, {});
      const x = A[0] + (Bp[0] - A[0]) * u, z = A[2] + (Bp[2] - A[2]) * u;
      return -(x - f.x) * f.tz + (z - f.z) * f.tx;
    });
    const dev = Math.max(...out.map((l, j) => Math.abs(l - trackLat(tr, a.s + (b.s - a.s) * us[j]))));
    return dev <= 0.4 ? out : us.map((u) => a.lat + (b.lat - a.lat) * u);
  };
  for (const tr of ['A', 'B']) {
    const R = regs[tr];
    // contact wire: straight between registrations (from the tunnel end to the last pole)
    const pts = [at(L.sStart + 2, R[0].lat, contactY(L, L.sStart + 2))];
    R.forEach((r, k) => {
      const p = R[k - 1];
      if (p && p.kind === 'pole' && r.kind === 'pole') {
        const span = r.s - p.s, us = spanStations(tr, p, r);
        const ch = chordLats(tr, p, r, us);
        for (let j = 1; j < us.length - 1; j++) {
          const u = us[j], s = p.s + span * u;
          pts.push(at(s, ch[j], p.y + (r.y - p.y) * u - PRESAG * span * 4 * u * (1 - u)));
        }
      }
      pts.push(at(r.s, r.lat, r.y));
    });
    polyWire(pts, R_CONTACT);
    // messenger + droppers on the street section
    const surfR = R.filter((r) => r.kind === 'pole');
    for (let k = 0; k < surfR.length - 1; k++) {
      const a = surfR[k], b = surfR[k + 1];
      const span = b.s - a.s;
      const us = spanStations(tr, a, b), n = us.length - 1;
      const chL = chordLats(tr, a, b, us);
      const mPts = [];
      for (let j = 0; j <= n; j++) {
        const u = us[j], s = a.s + span * u;
        const latM = trackLat(tr, s);
        const yC = a.y + (b.y - a.y) * u;
        const sysU = a.sys + (b.sys - a.sys) * u;
        const yM = yC + sysU - (sysU - 0.32) * 4 * u * (1 - u);
        mPts.push(at(s, latM, yM));
        if (j > 0 && j < n) {
          const latC = chL[j];
          const yW = yC - PRESAG * span * 4 * u * (1 - u);
          wire(at(s, latM, yM), at(s, latC, yW + 0.01), R_DROP);
        }
      }
      polyWire(mPts, R_MESS);
    }
  }
  // crossover wire (A -> B), supported by the supports either side of the crossover
  if (L.xover) {
    const a = L.xover.s0 - 3, b = L.xover.s1 + 3;
    const pts = [];
    for (let j = 0; j <= 8; j++) {
      const s = a + ((b - a) * j) / 8;
      const lat = L.latX(s); // (clamped: one track before the crossover, the other after it)
      pts.push(at(s, lat, contactY(L, s) + 0.02));
    }
    polyWire(pts, R_CONTACT);
  }

  // contact wire sag below the registration line at s (street spans), for the pantographs
  L.contactSag = (s) => {
    if (s <= surf[0] || s >= surf[surf.length - 1]) return 0;
    let lo = 0, hi = surf.length - 1;
    while (hi - lo > 1) {
      const m = (lo + hi) >> 1;
      if (surf[m] <= s) lo = m;
      else hi = m;
    }
    const span = surf[hi] - surf[lo], u = (s - surf[lo]) / span;
    return PRESAG * span * 4 * u * (1 - u);
  };

  // ------------------------------------------------------------------ wire mesh
  const wg = new THREE.BufferGeometry();
  wg.setAttribute('position', new THREE.Float32BufferAttribute(wires.p, 3));
  wg.setAttribute('aOther', new THREE.Float32BufferAttribute(wires.o, 3));
  wg.setAttribute('aWire', new THREE.Float32BufferAttribute(wires.w, 2));
  wg.setIndex(wires.idx);
  wg.computeBoundingSphere();
  const wm = new THREE.Mesh(wg, M.wire);
  wm.name = `transit-wires-${L.id}`;
  wm.castShadow = false;
  wm.receiveShadow = false;
  wm.renderOrder = 2;
  group.add(wm);

  return { group, colliders, regs, stations };
}
