import * as THREE from 'three';
import { Geo } from './geo.js';
import { TRAM_GAUGE, TUNNEL_RAIL } from './lines.js';
import { CURB_W } from './corridors.js';
import { smoothstep } from './path.js';
import { RNG } from '../core/rng.js';

// Permanent way for one line: rails (flat-bottom on the ballasted reservation, ramp and tunnel),
// concrete sleepers with fastenings (instanced), ballast bed, granite curbs, paved track crossings at
// the platform ends and junctions, the portal trough (walls, parapets, railings, headwall), the tunnel
// box behind the mouth (seen only through the opening), bumpers at the stub terminal.
//
// Shared helpers (sweep / frames / sampling) are exported for catenary.js and stops.js.

export const WALL_IN = 3.55; // trough / tunnel inner wall |lat|
export const WALL_OUT = 3.85; // trough wall outer face |lat| (+ 0.05 coping: corridors.js TROUGH_HALF)
export const TUNNEL_CEIL = TUNNEL_RAIL + 4.75; // tunnel ceiling (portal lintel underside)
export const PARAPET = 1.05; // trough parapet top above the street
const RAIL_H = 0.159;
const RAIL_C = TRAM_GAUGE / 2 + 0.036; // rail head centre from the track centre
const SLEEPER_STEP = 0.7;
const TIE = 0.022; // tie plate + pad under the rail foot
export const CHUNK = 256; // ground cell (m) for splitting long lines into separately culled meshes
const SLEEPER_FAR = 240; // sleepers are not drawn beyond this distance

const _c = new THREE.Color();
/** sRGB triple -> linear vertex colour. */
export const col = (r, g, b) => {
  _c.setRGB(r, g, b, THREE.SRGBColorSpace);
  return [_c.r, _c.g, _c.b];
};

/** Arc-length samples in [a, b]: 1 m where tracks bend (tapers, crossover, curves), else `coarse`. */
export function samples(L, a, b, coarse = 2.5) {
  const fine = (s) => {
    if (L.xover && s > L.xover.s0 - 2 && s < L.xover.s1 + 2) return true;
    const d = L.spread(s + 1) - L.spread(s - 1);
    if (Math.abs(d) > 1e-4) return true;
    const p = L.P(s - 2.5, 0, {}), q = L.P(s + 2.5, 0, {});
    return Math.abs(p.tx * q.tz - p.tz * q.tx) > 0.004;
  };
  const out = [a];
  let s = a;
  while (s < b - 1e-6) {
    s = Math.min(b, s + (fine(s) ? 1 : coarse));
    out.push(s);
  }
  return out;
}

/**
 * Frame of a lateral curve lat(s) at s: point (x, y = rail head, z), unit tangent (tx, tz) of the
 * curve itself and its right normal (nx, nz).
 */
export function frameAt(L, lat, s, o = {}) {
  const a = L.P(s - 0.4, lat(s - 0.4), _fa), b = L.P(s + 0.4, lat(s + 0.4), _fb);
  L.P(s, lat(s), o);
  const dx = b.x - a.x, dz = b.z - a.z, l = Math.hypot(dx, dz) || 1;
  o.tx = dx / l;
  o.tz = dz / l;
  o.nx = -o.tz;
  o.nz = o.tx;
  o.gy = (b.y - a.y) / l; // grade
  return o;
}
const _fa = {}, _fb = {};

/**
 * Sweep a 2D profile [[u (lateral, + right), v (up)], ...] along frames. Profiles run clockwise
 * (left -> over the top -> right) so the outward normal of segment (du, dv) is (-dv, du). Each
 * segment gets its own vertices (crisp edges across, smooth along).
 *   frames: [{ x, y, z, nx, nz, s }]; prof(i) -> profile for frame i (same point count each)
 *   seg(k) -> optional callback before segment k is emitted (set colour / aMat), false = skip
 */
export function sweep(g, frames, prof, { seg = null, uvS = 0.5, uvV = 0.5, yUp = null } = {}) {
  const P = frames.map((f, i) => prof(i).map(([u, v]) => [f.x + f.nx * u, f.y + v, f.z + f.nz * u]));
  const n = P[0].length;
  let vAcc = 0;
  for (let k = 0; k < n - 1; k++) {
    if (seg && seg(k) === false) continue;
    const pr = prof(0);
    const du = pr[k + 1][0] - pr[k][0], dv = pr[k + 1][1] - pr[k][1];
    const segLen = Math.hypot(du, dv) || 1;
    for (let i = 0; i < frames.length - 1; i++) {
      const f0 = frames[i], f1 = frames[i + 1];
      const N = (f, pk) => {
        const q = prof(pk);
        const eu = q[k + 1][0] - q[k][0], ev = q[k + 1][1] - q[k][1], el = Math.hypot(eu, ev) || 1;
        const nu = -ev / el, nv = eu / el;
        return [f.nx * nu, yUp ? nv : nv, f.nz * nu];
      };
      const n0 = N(f0, i), n1 = N(f1, i + 1);
      const s0 = (f0.s ?? i) * uvS, s1 = (f1.s ?? i + 1) * uvS;
      g.quadN(P[i][k], P[i][k + 1], P[i + 1][k + 1], P[i + 1][k], n0, n0, n1, n1, [[s0, vAcc * uvV], [s0, (vAcc + segLen) * uvV], [s1, (vAcc + segLen) * uvV], [s1, vAcc * uvV]]);
    }
    vAcc += segLen;
  }
}

/**
 * Oriented box on the ground: centre of its bottom face c, unit axes ax (across), up, al (along),
 * half sizes hx, h (full height), hz; the bottom face is left out.
 */
function obox(g, c, ax, up, al, hx, h, hz) {
  const P = (i, j, k) => [c[0] + ax[0] * i * hx + up[0] * j * h + al[0] * k * hz, c[1] + ax[1] * i * hx + up[1] * j * h + al[1] * k * hz, c[2] + ax[2] * i * hx + up[2] * j * h + al[2] * k * hz];
  const neg = (v) => [-v[0], -v[1], -v[2]];
  g.quadN(P(-1, 1, -1), P(1, 1, -1), P(1, 1, 1), P(-1, 1, 1), up);
  g.quadN(P(1, 0, -1), P(1, 0, 1), P(1, 1, 1), P(1, 1, -1), ax);
  g.quadN(P(-1, 0, -1), P(-1, 0, 1), P(-1, 1, 1), P(-1, 1, -1), neg(ax));
  g.quadN(P(-1, 0, 1), P(1, 0, 1), P(1, 1, 1), P(-1, 1, 1), al);
  g.quadN(P(-1, 0, -1), P(1, 0, -1), P(1, 1, -1), P(-1, 1, -1), neg(al));
}

// rail cross-section (relative to the head centre, v = 0 at the head top), clockwise
// (a flat-bottom rail: the foot's sloping top, the thin web leaning out to the underside of the
// head, which stays in shadow, then the head and its running band; the head is the only bright
// part, as on real track)
const RAIL_PROF = [
  [-0.075, -RAIL_H],
  [-0.011, -0.13],
  [-0.034, -0.047],
  [-0.03, 0],
  [0.03, 0],
  [0.034, -0.047],
  [0.011, -0.13],
  [0.075, -RAIL_H],
];
// per segment: 0 foot, 1 web + head underside, 2 head side, 4 head top shoulder, 3 running band,
// 4, 2, 1, 0 (railProf: the polished band narrows, widens and wanders across the head along the
// rail, as the wheels wear it; the shoulders either side stay duller)
const RAIL_SEG = [0, 1, 2, 4, 3, 4, 2, 1, 0];
const railProf = (w, c) => [...RAIL_PROF.slice(0, 4), [c - w, 0], [c + w, 0], ...RAIL_PROF.slice(4)];

/**
 * Per-line geometry batches shared by track / catenary / stops (one draw call each):
 *   cast: vertex-PBR props that cast shadows (poles, railings, shelters, bumpers)
 *   flat: vertex-PBR detail that does not (rails, grooves, tactile strips, lamps)
 *   over: vertex-PBR overlay drawn after the road paint (sett inlay, flangeways and rail heads
 *     across the junction boxes, materials.propsOver)
 *   ballast / concrete (casts) / granite / signs / glass
 *   deck / tactile: the boarding decks' slabs and tactile strips, drawn with layout's own platform
 *     materials (uv as layout lays them)
 */
export function createBatches() {
  return { cast: new Geo(['aMat']), flat: new Geo(['aMat']), over: new Geo(['aMat']), ballast: new Geo(), concrete: new Geo(), slab: new Geo(), granite: new Geo(), signs: new Geo(), glass: new Geo(), deck: new Geo(), tactile: new Geo() };
}

/**
 * Rail fastening detail for one sleeper (local frame as the sleeper: x across, z along, y up from the
 * sleeper top): cast shoulders either side of each rail foot with a galvanised spring clip bearing
 * on it. Drawn only for the sleepers near the camera (one small instanced mesh, transit/index.js).
 */
export function fasteningGeometry() {
  const g = new Geo();
  for (const r of [-RAIL_C, RAIL_C]) {
    for (const sx of [-1, 1]) {
      const x0 = r + sx * 0.078;
      const span = (a, b) => [Math.min(x0 + sx * a, x0 + sx * b), Math.max(x0 + sx * a, x0 + sx * b)];
      let [p, q2] = span(0, 0.05);
      g.color(col(0.24, 0.22, 0.2));
      g.box(p, 0.022, -0.035, q2, 0.062, 0.035, { skip: '-y' }); // shoulder
      g.color(col(0.5, 0.46, 0.4));
      [p, q2] = span(-0.022, 0.03);
      g.box(p, 0.04, -0.012, q2, 0.056, 0.012, { skip: '-y' }); // clip toe on the rail foot
      [p, q2] = span(0.03, 0.088);
      g.box(p, 0.03, -0.03, q2, 0.05, 0.03, { skip: '-y' }); // clip heel
    }
  }
  return g.build();
}

/** Build the track into batches B; returns { group (instanced sleepers, shadow slab), colliders }. */
export function buildTrack(ctx, L, M, B) {
  const group = new THREE.Group();
  group.name = `transit-track-${L.id}`;
  const props = B.flat;
  const cast = B.cast;
  const ballast = B.ballast;
  const concrete = B.concrete;
  const granite = B.granite;
  const colliders = [];
  const rail = L.rail;
  const surf0 = L.sTop, surf1 = L.sEnd;
  const T = L.termStop;
  // layout corridors: layout builds the bed, curbs, platforms and the road across the junction
  // boxes; transit adds rails, sleepers and flangeway grooves (and a portal only where one exists)
  const bedMode = L.source === 'layout';
  const hasPortal = L.sMouth != null;

  // ------------------------------------------------------------------ crossings (paved, no curbs)
  const crossings = [];
  if (!bedMode) {
    for (const st of L.stops) {
      crossings.push({ a: st.r0 - 3.2, b: st.r0 });
      if (!st.terminal) crossings.push({ a: st.r1, b: st.r1 + 3.2 }); // (the terminal ends at the bumpers)
    }
  }
  for (const j of L.junctions) crossings.push({ a: j.a, b: j.b, junction: true });
  const inCrossing = (s, pad = 0) => crossings.some((c) => s > c.a - pad && s < c.b + pad);

  // ------------------------------------------------------------------ rails
  // polished running band, worn steel head sides, a dark weathered web and foot (brown-grey, not orange)
  const steelTop = col(0.8, 0.8, 0.81), steelShoulder = col(0.52, 0.5, 0.48), steelHead = col(0.38, 0.36, 0.35), steelSide = col(0.16, 0.14, 0.13), steelFlank = col(0.21, 0.18, 0.16);
  const tracks = [
    { lat: L.latA, a: L.sStart, b: surf1 - 0.6 },
    { lat: L.latB, a: L.sStart, b: surf1 - 0.6 },
  ];
  if (L.xover) tracks.push({ lat: L.latX, a: L.xover.s0, b: L.xover.s1, x: true });
  const rng = new RNG(`rails-${L.id}`);
  for (const tr of tracks) {
    const ss = samples(L, tr.a, tr.b, tr.x ? 1 : 2.5);
    const fr = ss.map((s) => ({ ...frameAt(L, tr.lat, s), s }));
    for (const side of [-1, 1]) {
      const frames = fr.map((f) => ({ ...f, x: f.x + f.nx * side * RAIL_C, z: f.z + f.nz * side * RAIL_C }));
      // running band per frame: 2.2-4.4 cm wide, its centre drifting a few millimetres toward the
      // gauge face and back (slow waves along the rail, a little jitter per frame)
      const ph = rng.float(0, 6.28), ph2 = rng.float(0, 6.28);
      const bands = frames.map((f) => {
        const w = 0.016 + 0.0055 * (1 + Math.sin(f.s * 0.21 + ph)) + rng.float(0, 0.002);
        const c = -side * (0.004 + 0.003 * Math.sin(f.s * 0.09 + ph2));
        return railProf(w, Math.max(-0.028 + w, Math.min(0.028 - w, c)));
      });
      sweep(props, frames, (i) => bands[i], {
        uvS: 1,
        seg: (k) => {
          const t = RAIL_SEG[k];
          // (running band: bright, unmottled polished steel, so the head reads as one crisp line)
          if (t === 3) props.color(steelTop).set('aMat', [0.13, 0.95, 0, 7]);
          else if (t === 4) props.color(steelShoulder).set('aMat', [0.32, 0.85, 0, 1]);
          else if (t === 2) props.color(steelHead).set('aMat', [0.45, 0.7, 0, 1]);
          else if (t === 1) props.color(steelSide).set('aMat', [0.85, 0.2, 0, 1]);
          else props.color(steelFlank).set('aMat', [0.9, 0.15, 0, 1]);
        },
      });
    }
  }

  // ------------------------------------------------------------------ sleepers (instanced)
  const sleeperGeo = (() => {
    const g = new Geo();
    const Lh = 1.2, w0 = 0.13, w1 = 0.1, h = 0.19;
    // trapezoid concrete monoblock (local: x across the track, z along, y up; top at y = 0): pale
    // concrete (the texture is a dark warm grey: lifted and cooled to a light grey), well above the
    // ballast's tone so the sleepers read against it; the faces down into the ballast darker, dust
    // and shade, so the sleeper reads as a block with a thickness
    g.color([1.45, 1.55, 1.95]);
    const top = [[-Lh, 0, -w1], [Lh, 0, -w1], [Lh, 0, w1], [-Lh, 0, w1]];
    const bot = [[-Lh, -h, -w0], [Lh, -h, -w0], [Lh, -h, w0], [-Lh, -h, w0]];
    g.quad(top[3], top[2], top[1], top[0], [[0, 0], [2.4, 0], [2.4, 0.2], [0, 0.2]]);
    g.color([0.74, 0.76, 0.9]);
    g.quad(bot[0], bot[1], top[1], top[0], [[0, 0], [2.4, 0], [2.4, 0.2], [0, 0.2]]);
    g.quad(bot[2], bot[3], top[3], top[2], [[0, 0], [2.4, 0], [2.4, 0.2], [0, 0.2]]);
    g.quad(bot[3], bot[0], top[0], top[3], [[0, 0], [0.26, 0], [0.26, 0.2], [0, 0.2]]);
    g.quad(bot[1], bot[2], top[2], top[1], [[0, 0], [0.26, 0], [0.26, 0.2], [0, 0.2]]);
    // rail seats: a steel tie plate on its rubber pad (one box: the pad is the plate's dark lower
    // edge; the shoulders and spring clips are added near the camera by fasteningGeometry, see
    // transit/index.js)
    for (const r of [-RAIL_C, RAIL_C]) {
      g.color(col(0.2, 0.18, 0.16));
      g.box(r - 0.17, 0, -0.08, r + 0.17, 0.022, 0.08, { skip: '-y' }); // tie plate
    }
    return g.build();
  })();
  // the trough's slab track runs up to the street (on layout beds a little past the ramp top, under
  // the first crib)
  const slabEnd = hasPortal ? L.sTop + (bedMode ? 0.3 : -0.5) : -Infinity;
  // slab top (under the baseplates) and trough floor; the floor rises to just under the slab top
  // over the last metres, where the slab meets the street bed
  const slabY = (s) => {
    const yS = rail(s) - RAIL_H - 0.012;
    return [yS, yS - 0.03 - 0.21 * smoothstep(slabEnd, slabEnd - 6, s)];
  };
  const sl = [];
  for (const tr of tracks) {
    if (tr.x) continue;
    for (let s = tr.a + 0.4; s < tr.b - 0.2; s += SLEEPER_STEP) {
      if (inCrossing(s, 0.6) && s > L.sTop - 0.5) continue; // paved over: embedded rail, no sleepers
      // trough and tunnel: direct-fixation slab track (baseplates on the slab, below), no sleepers
      if (hasPortal && s < slabEnd) continue;
      if (bedMode && s >= L.sTop && !L.beds.some(([a, b]) => s > a + 0.7 && s < b - 0.7)) continue;
      // (layout beds: sleepers ride under the rails; where the rails dip into a junction box the
      // sleepers sink into the paving and are left out once buried)
      if (bedMode && s >= L.sTop && rail(s) - RAIL_H - TIE < L.bedY - 0.03) continue;
      sl.push({ ...frameAt(L, tr.lat, s), s });
    }
  }
  if (L.xover) for (let s = L.xover.s0 + 0.6; s < L.xover.s1 - 0.4; s += SLEEPER_STEP) if (!(bedMode && inCrossing(s, 0.6))) sl.push({ ...frameAt(L, L.latX, s), s });
  // one instanced mesh per ground cell: culled piece by piece, and dropped beyond SLEEPER_FAR
  // (transit/index.js) where a 0.2 m sleeper is under a pixel
  const cellOf = new Map();
  for (const f of sl) {
    const key = `${Math.floor(f.x / CHUNK)},${Math.floor(f.z / CHUNK)}`;
    if (!cellOf.has(key)) cellOf.set(key, []);
    cellOf.get(key).push(f);
  }
  const m4 = new THREE.Matrix4(), q = new THREE.Quaternion(), e = new THREE.Euler(), one = new THREE.Vector3(1, 1, 1), v = new THREE.Vector3();
  let ci = 0;
  const seats = new Float32Array(sl.length * 16);
  let ns = 0;
  // no two sleepers alike: a few millimetres of skew and shift as laid and tamped, and their own
  // concrete tone (weathered, a darker oil-soaked one now and then, the odd new replacement), so the
  // track does not read as one stamped repeat
  const rngS = new RNG(`sleepers-${L.id}`);
  const tint = new THREE.Color();
  for (const list of cellOf.values()) {
    const sleepers = new THREE.InstancedMesh(sleeperGeo, M.sleeper, list.length);
    list.forEach((f, i) => {
      // local z along the track: yaw so that local +z = tangent; pitch with the grade
      const yawJ = rngS.float(-0.009, 0.009), dz = rngS.float(-0.025, 0.025), dx = rngS.float(-0.012, 0.012);
      e.set(-Math.atan(f.gy), Math.atan2(f.tx, f.tz) + yawJ, 0, 'YXZ');
      q.setFromEuler(e);
      // (layout beds: the rail foot sits on the tie plate, sleeper tops proud of the ballast)
      v.set(f.x + f.tx * dz + f.tz * dx, bedMode && f.s >= L.sTop ? f.y - RAIL_H - TIE : f.y - RAIL_H, f.z + f.tz * dz - f.tx * dx);
      m4.compose(v, q, one);
      sleepers.setMatrixAt(i, m4);
      m4.toArray(seats, 16 * ns++);
      const r = rngS.next();
      const k = r < 0.1 ? rngS.float(0.56, 0.7) : r > 0.95 ? rngS.float(1.1, 1.2) : rngS.float(0.8, 1.06);
      const warm = rngS.float(-0.035, 0.05);
      tint.setRGB(k * (1 + warm), k, k * (1 - warm * 1.4));
      sleepers.setColorAt(i, tint);
    });
    if (sleepers.instanceColor) sleepers.instanceColor.needsUpdate = true;
    sleepers.instanceMatrix.needsUpdate = true;
    sleepers.computeBoundingSphere();
    sleepers.receiveShadow = true;
    sleepers.castShadow = false;
    sleepers.name = `transit-sleepers-${L.id}-${ci++}`;
    sleepers.userData.maxDist = SLEEPER_FAR;
    group.add(sleepers);
  }

  // ------------------------------------------------------------------ slab track (trough + tunnel)
  // a cast track slab under each track with chamfered edges (crisp light lines running down into
  // the portal), a lower floor between and beside them with a drainage channel on the centreline,
  // steel baseplates on rubber pads carrying the rails every 0.65 m
  if (hasPortal) {
    const ss = samples(L, L.sStart, slabEnd, 2);
    const CH = 0.035;
    const frames = ss.map((s) => {
      const f = L.P(s, 0, {});
      return { x: f.x, y: 0, z: f.z, nx: -f.tz, nz: f.tx, s };
    });
    const prof = (i) => {
      const s = frames[i].s, la = Math.abs(L.latA(s));
      const [yS, yF] = slabY(s);
      const SW = Math.min(1.3, la - 0.32), DR = Math.min(0.2, la - SW - 0.08);
      const o = la + SW, n = la - SW;
      return [
        [-WALL_IN, yF], [-o, yF], [-o, yS - CH], [-o + CH, yS], [-n - CH, yS], [-n, yS - CH], [-n, yF],
        [-DR, yF], [-DR, yF - 0.05], [DR, yF - 0.05], [DR, yF],
        [n, yF], [n, yS - CH], [n + CH, yS], [o - CH, yS], [o, yS - CH], [o, yF], [WALL_IN, yF],
      ];
    };
    const top = [1.25, 1.3, 1.5], edge = [1.45, 1.5, 1.7], side = [0.8, 0.83, 0.95], floor = [0.55, 0.56, 0.62], drain = [0.22, 0.22, 0.24];
    const segC = [floor, side, edge, top, edge, side, floor, drain, drain, drain, floor, side, edge, top, edge, side, floor];
    sweep(B.slab, frames, prof, { uvS: 0.5, uvV: 0.5, seg: (k) => B.slab.color(segC[k]) });
    // end faces where the slab meets the street bed (bed mode) / the ballast
    {
      const i = frames.length - 1, f = frames[i], P = prof(i);
      const tn = [f.nz, 0, -f.nx]; // along the line (+s)
      const at = (u, y) => [f.x + f.nx * u, y, f.z + f.nz * u];
      B.slab.color(side);
      for (const k of [1, 11]) {
        const a = P[k], b = P[k + 5];
        B.slab.quadN(at(a[0], a[1]), at(b[0], b[1]), at(b[0], P[k + 3][1]), at(a[0], P[k + 3][1]), tn);
      }
    }
    // baseplates (local frame of each rail seat: across, up, along; none deep in the dark tunnel)
    props.color(col(0.16, 0.15, 0.14)).set('aMat', [0.7, 0.4, 0, 0]);
    for (const tr of tracks) {
      if (tr.x) continue;
      for (let s = Math.max(tr.a, L.sMouth - 60) + 0.3; s < slabEnd - 0.2; s += 0.65) {
        const f = frameAt(L, tr.lat, s);
        const up = [-f.gy * f.tx, 1, -f.gy * f.tz];
        for (const r of [-RAIL_C, RAIL_C]) {
          const c = [f.x + f.nx * r, f.y - RAIL_H - 0.012, f.z + f.nz * r];
          obox(props, c, [f.nx, 0, f.nz], up, [f.tx, f.gy, f.tz], 0.17, 0.012, 0.09);
        }
      }
    }
  }

  // ------------------------------------------------------------------ ballast bed
  if (!bedMode) {
    const ss = samples(L, hasPortal ? slabEnd : L.sStart, surf1 + 0.8, 2.5);
    // lateral breakpoints at the rail seats and sleeper ends of both tracks (same count every row)
    const OFFS = [-1.9, -1.25, -RAIL_C - 0.22, -RAIL_C + 0.2, 0, RAIL_C - 0.2, RAIL_C + 0.22, 1.25, 1.9];
    const across = (hIn, la) => {
      const v = [0];
      for (const t of [-la, la]) for (const d of OFFS) v.push(Math.max(-hIn + 0.05, Math.min(hIn - 0.05, t + d)));
      return [-hIn, ...v.sort((p, q2) => p - q2), hIn];
    };
    // strip colour by what lies under it (d: from the nearer track centre): rust-brown under the rail
    // seats, darker oily four-foot, clean grey on the shoulders and the six-foot
    const tone = (d) => {
      if (Math.abs(d - RAIL_C) < 0.22) return col(0.7, 0.62, 0.55);
      if (d < RAIL_C) return col(0.68, 0.64, 0.6);
      if (d < 1.25) return col(0.74, 0.72, 0.69);
      return col(0.77, 0.76, 0.73);
    };
    const rows = ss.map((s) => {
      const la = L.latA(s), rh = rail(s);
      const hIn = s < L.sTop ? WALL_IN : L.half(s) - CURB_W;
      const f = L.P(s, 0, {});
      return across(hIn, Math.abs(la)).map((lat) => {
        const d = Math.min(Math.abs(lat - la), Math.abs(lat + la));
        // cribs filled to just under the sleeper tops; shoulders fall away from the sleeper ends,
        // a little lower again along the trough walls; on the street the bed never dips under the
        // road surface and is banked up against the curbs
        const y0 = rh - RAIL_H - 0.012 - 0.06 * smoothstep(1.2, 1.95, d);
        const yT = y0 - 0.02 * smoothstep(hIn - 0.6, hIn, Math.abs(lat));
        const yS = Math.max(y0, 0.02) + 0.07 * smoothstep(hIn - 0.9, hIn - 0.1, Math.abs(lat));
        const w = smoothstep(L.sTop - 1, L.sTop + 1, s);
        return [f.x - f.tz * lat, yT + (yS - yT) * w, f.z + f.tx * lat, d];
      });
    });
    for (let i = 0; i < rows.length - 1; i++) {
      for (let j = 0; j < rows[i].length - 1; j++) {
        ballast.color(tone((rows[i][j][3] + rows[i][j + 1][3]) / 2));
        const A = rows[i][j], B = rows[i][j + 1], C = rows[i + 1][j + 1], D = rows[i + 1][j];
        const uv = [A, B, C, D].map((p) => [p[0] / 2.2, p[2] / 2.2]);
        ballast.quadN(A.slice(0, 3), B.slice(0, 3), C.slice(0, 3), D.slice(0, 3), [0, 1, 0], [0, 1, 0], [0, 1, 0], [0, 1, 0], uv);
      }
    }
  }

  // ------------------------------------------------------------------ ballast crib / shoulders (layout beds)
  // over layout's flat bed: crib ballast 3 cm under the sleeper tops, shoulders falling from the
  // sleeper ends to the bed by the curbs, a low six-foot between the tracks (sunk to the bed where
  // the rails dip into a junction box)
  if (bedMode) {
    // each crib in three tones: cleaner stone outside the rails, rust-brown under the rail seats
    // (brake and wheel dust), a darker oily four-foot between the rails
    // (warm, varied rust staining between the sleepers, so they stand out pale against it; the
    // six-foot a plain mid grey: a light one read as a pale beige strip between the tracks)
    const cribO = col(0.74, 0.7, 0.64), rustC = col(0.62, 0.49, 0.38), oilC = col(0.54, 0.51, 0.47);
    const shC = col(0.74, 0.72, 0.69), sixC = col(0.66, 0.65, 0.62);
    const RS0 = RAIL_C - 0.2, RS1 = RAIL_C + 0.2;
    // the sleepers sit in the stone: cribs 5 cm under their tops (their dark sides show), the ballast
    // heaped over their ends (no bare end faces) and falling to a toe that dips under layout's bed (a
    // toe lying a few mm over the bed fought it in the depth buffer at range: a dark speckled fringe)
    const QC = [shC, shC, shC, cribO, cribO, rustC, oilC, rustC, cribO, cribO, sixC, sixC];
    const QCa = [...QC, ...QC.slice(0, -1).reverse()];
    for (const [a0, b0] of L.beds) {
      const a = Math.max(a0 + 0.2, L.sTop + 0.3), b = Math.min(b0 - 0.2, surf1);
      if (b - a < 2) continue;
      const rows = samples(L, a, b, 5).map((s) => {
        const la = Math.abs(L.latA(s)), f = L.P(s, 0, {});
        const yB = L.bedY + 0.004, yT = rail(s) - RAIL_H - TIE;
        const yC = Math.max(yB + 0.003, yT - 0.05), yCr = Math.max(yB + 0.01, yT + 0.004);
        const y6 = Math.max(yB + 0.01, yT - 0.06), yToe = Math.min(yCr, yB + 0.02);
        const yMid = yToe + 0.6 * (yCr - yToe);
        // one side, outer toe to the six-foot (lateral from the track centre, height)
        const half = [[la + 2.1, yB - 0.03], [la + 2.0, yToe], [la + 1.62, yMid], [la + 1.24, yCr], [la + 1.05, yC], [la + RS1, yC], [la + RS0, yC], [la - RS0, yC], [la - RS1, yC], [la - 1.05, yC], [la - 1.24, yCr], [Math.min(0.22, la - 1.3), y6]];
        const prof = [...half.map(([l, y]) => [-l, y]), ...half.slice().reverse().map(([l, y]) => [l, y])];
        return prof.map(([lat, y]) => [f.x - f.tz * lat, y, f.z + f.tx * lat]);
      });
      for (let i = 0; i < rows.length - 1; i++) {
        for (let j = 0; j < rows[i].length - 1; j++) {
          ballast.color(QCa[j]);
          const A = rows[i][j], Bq = rows[i][j + 1], C = rows[i + 1][j + 1], D = rows[i + 1][j];
          const uv = [A, Bq, C, D].map((p) => [p[0] / 2.2, p[2] / 2.2]);
          ballast.quadN(A, Bq, C, D, [0, 1, 0], [0, 1, 0], [0, 1, 0], [0, 1, 0], uv);
        }
      }
    }
  }

  // ------------------------------------------------------------------ curbs (surface only)
  const curbRuns = [];
  if (!bedMode) {
    let a = surf0;
    const cuts = crossings.filter((c) => c.b > surf0 && c.a < surf1).sort((p, q2) => p.a - q2.a);
    for (const c of cuts) {
      if (c.a > a + 0.5) curbRuns.push([a, c.a]);
      a = Math.max(a, c.b);
    }
    if (surf1 + 1 > a + 0.5) curbRuns.push([a, surf1 + 1]);
  }
  const curbTop = 0.22;
  for (const [a, b] of curbRuns) {
    const ss = samples(L, a, b, 2);
    for (const side of [-1, 1]) {
      const frames = ss.map((s) => {
        const f = L.P(s, 0, {});
        const h = L.half(s);
        return { x: f.x, y: 0, z: f.z, nx: -f.tz * side, nz: f.tx * side, s, h };
      });
      // profile in "outward" coordinates (u measured outward from the centreline)
      sweep(granite, frames, (i) => {
        const h = frames[i].h;
        const hi = h - CURB_W;
        return [[hi, -0.03], [hi, curbTop - 0.015], [hi + 0.02, curbTop], [h - 0.02, curbTop], [h, curbTop - 0.02], [h, -0.03]];
      }, { uvS: 0.6, uvV: 1.5, seg: (k) => granite.color(k === 2 ? col(0.8, 0.79, 0.77) : col(0.7, 0.69, 0.67)) });
      // colliders: one box per ~6 m
      for (let s = a; s < b - 0.5; s += 6) {
        const s1 = Math.min(b, s + 6), sm = (s + s1) / 2;
        const f = L.P(sm, 0, {});
        const h = L.half(sm) - CURB_W / 2;
        colliders.push({ c: { x: f.x - f.tz * side * h, y: curbTop / 2, z: f.z + f.tx * side * h }, h: { x: CURB_W / 2, y: curbTop / 2, z: (s1 - s) / 2 }, yaw: Math.atan2(f.tx, f.tz) });
      }
    }
  }
  // end nose across the reservation at the bumpers
  if (!bedMode) {
    const s = surf1 + 1;
    const f = L.P(s, 0, {});
    const h = L.half(s);
    const frames = [-h, h].map((lat) => ({ x: f.x - f.tz * lat, y: 0, z: f.z + f.tx * lat, nx: f.tx, nz: f.tz, s: lat }));
    sweep(granite, frames, () => [[-CURB_W, -0.03], [-CURB_W, curbTop - 0.015], [-CURB_W + 0.02, curbTop], [-0.02, curbTop], [0, curbTop - 0.02], [0, -0.03]], { uvS: 0.6, uvV: 1.5 });
    colliders.push({ c: { x: f.x + f.tx * -CURB_W / 2, y: curbTop / 2, z: f.z + f.tz * -CURB_W / 2 }, h: { x: h, y: curbTop / 2, z: CURB_W / 2 }, yaw: Math.atan2(f.tx, f.tz) });
  }

  // ------------------------------------------------------------------ paved crossings
  for (const cr of crossings) {
    if (cr.b < surf0 || cr.a > surf1) continue;
    if (bedMode) {
      const a = Math.max(surf0, cr.a + 0.6), b = Math.min(surf1, cr.b - 0.6);
      if (b < a + 1) continue;
      // (each piece twice: in the opaque detail batch, which writes depth, and in the overlay drawn
      // over the road paint, B.over: inlay, then flangeways, then rail heads, in that order)
      const over = B.over;
      const w = Math.abs(L.latA(cr.a)) + 1.05;
      // (on the road surface, under the rail heads; feathered into the asphalt at both ends)
      const ssP = samples(L, cr.a + 0.2, cr.b - 0.2, 1);
      const frP = ssP.map((s, i) => {
        const f = L.P(s, 0, {});
        const y = L.road ? Math.min(rail(s) - 0.004, L.road(s) + 0.009) : rail(s) - 0.003;
        return { x: f.x, y: i === 0 || i === ssP.length - 1 ? y - 0.011 : y, z: f.z, nx: -f.tz, nz: f.tx, s };
      });
      const lats = [[L.latA, a, b], [L.latB, a, b]];
      if (L.xover && L.xover.s1 > a && L.xover.s0 < b) lats.push([L.latX, Math.max(a, L.xover.s0), Math.min(b, L.xover.s1)]);
      // a strip along one track at lateral offset d from its centre, y above the rail top
      const strip = (G, lat, a1, b1, d, y, hw, c, m) => {
        const fr = samples(L, a1, b1, 1).map((s) => {
          const f = L.P(s, lat(s) + d, {});
          return { x: f.x, y: rail(s) + y, z: f.z, nx: -f.tz, nz: f.tx, s };
        });
        sweep(G, fr, () => [[-hw, 0], [hw, 0]], { seg: () => G.color(c).set('aMat', m) });
      };
      for (const G of [props, over]) {
        // granite sett inlay across the box (both tracks, dark edging) so the track reads on the
        // asphalt; the rail heads stand a few mm proud of it (vertex PBR with procedural setts,
        // flag 6: no textured batch)
        sweep(G, frP, () => [[-w - 0.2, -0.006], [-w, 0], [w, 0], [w + 0.2, -0.006]], { uvS: 1, uvV: 1, seg: (k) => G.color(k === 1 ? col(0.44, 0.43, 0.41) : col(0.28, 0.28, 0.27)).set('aMat', [0.82, 0, 0, k === 1 ? 6 : 0]) });
        // grooved rail across the road: a dark flangeway inside each rail head
        for (const [lat, a1, b1] of lats) for (const side of [-1, 1]) strip(G, lat, a1, b1, side * (RAIL_C - 0.052), 0.0015, 0.017, col(0.05, 0.05, 0.05), [0.9, 0, 0, 0]);
      }
      // (overlay only: the rail heads' running bands, over the paint like the rest)
      for (const [lat, a1, b1] of lats) for (const side of [-1, 1]) strip(over, lat, a1, b1, side * RAIL_C, 0.0008, 0.03, steelTop, [0.13, 0.95, 0, 0]);
      continue;
    }
    const ss = samples(L, Math.max(surf0, cr.a), Math.min(surf1 + 1, cr.b), 1);
    const frames = ss.map((s) => {
      const f = L.P(s, 0, {});
      return { x: f.x, y: rail(s) - 0.004, z: f.z, nx: -f.tz, nz: f.tx, s };
    });
    const h = (i) => L.half(ss[i]);
    // setts slab flush with the rail heads, sloping down to the street over the outer 0.35 m
    sweep(granite, frames, (i) => [[-h(i) - 0.25, 0.0 - (rail(ss[i]) - 0.004) + 0.005], [-h(i) + 0.1, 0], [h(i) - 0.1, 0], [h(i) + 0.25, -(rail(ss[i]) - 0.004) + 0.005]], {
      uvS: 1.6,
      uvV: 1.6,
      seg: () => granite.color(col(0.55, 0.53, 0.5)),
    });
    // flangeway grooves either side of each rail head (dark lines on the setts)
    for (const lat of [L.latA, L.latB]) {
      for (const side of [-1, 1]) {
        for (const g2 of [-1, 1]) {
          const off = (s) => lat(s) + side * (RAIL_C + g2 * 0.052);
          const fr = ss.map((s) => {
            const f = L.P(s, off(s), {});
            return { x: f.x, y: rail(s) + 0.0015, z: f.z, nx: -f.tz, nz: f.tx, s };
          });
          sweep(props, fr, () => [[-0.016, 0], [0.016, 0]], { seg: () => props.color(col(0.06, 0.06, 0.06)).set('aMat', [0.9, 0, 0, 0]) });
        }
      }
    }
  }

  // ------------------------------------------------------------------ portal trough + tunnel
  const parTop = (s) => (s < L.sMouth ? PARAPET : curbTop + (PARAPET - curbTop) * smoothstep(L.sTop, L.sTop - 24, s));
  if (hasPortal) {
    const ss = [...new Set([...samples(L, L.sStart, L.sMouth, 3), ...samples(L, L.sMouth, L.sTop, 2)])].sort((p, q2) => p - q2);
    for (const side of [-1, 1]) {
      const frames = ss.map((s) => {
        const f = L.P(s, 0, {});
        return { x: f.x, y: 0, z: f.z, nx: -f.tz * side, nz: f.tx * side, s };
      });
      // trough: inner face (floor -> parapet top), cap, outer face down to the street
      const tr = frames.filter((f) => f.s >= L.sMouth - 1e-6);
      // (precast coping on the parapet: 5 cm overhang either side, drip edge underneath)
      const CO = 0.05, CH = 0.09;
      sweep(concrete, tr, (i) => {
        const s = tr[i].s, top = parTop(s);
        return [[WALL_IN, rail(s) - 0.5], [WALL_IN, top - CH], [WALL_IN - CO, top - CH], [WALL_IN - CO, top], [WALL_OUT + CO, top], [WALL_OUT + CO, top - CH], [WALL_OUT, top - CH], [WALL_OUT, -0.05]];
      }, { uvS: 0.5, uvV: 0.5, seg: (k) => concrete.color(k >= 1 && k <= 5 ? col(0.7, 0.69, 0.66) : col(0.6, 0.59, 0.57)) });
      // tunnel: inner face up to the ceiling
      const tu = frames.filter((f) => f.s <= L.sMouth + 1e-6);
      sweep(concrete, tu, (i) => [[WALL_IN, rail(tu[i].s) - 0.5], [WALL_IN, TUNNEL_CEIL]], { uvS: 0.5, uvV: 0.5, seg: () => concrete.color(col(0.5, 0.5, 0.48)) });
      // parapet colliders (above the street) + railing on top where it is tall
      for (let s = L.sMouth; s < L.sTop - 1; s += 6) {
        const s1 = Math.min(L.sTop, s + 6), sm = (s + s1) / 2;
        const f = L.P(sm, 0, {});
        const lat = side * (WALL_IN + WALL_OUT) / 2;
        const top = parTop(sm);
        colliders.push({ c: { x: f.x - f.tz * lat, y: top / 2, z: f.z + f.tx * lat }, h: { x: (WALL_OUT - WALL_IN) / 2, y: top / 2, z: (s1 - s) / 2 }, yaw: Math.atan2(f.tx, f.tz) });
      }
      const railS = [];
      for (let s = L.sMouth + 0.15; s < L.sTop - 26; s += 2.0) railS.push(s);
      const paint = col(0.2, 0.26, 0.22);
      cast.color(paint).set('aMat', [0.55, 0.6, 0, 2]);
      const lat = side * (WALL_IN + WALL_OUT) / 2;
      const pt = (s, y) => {
        const f = L.P(s, 0, {});
        return [f.x - f.tz * lat, y, f.z + f.tx * lat];
      };
      for (const s of railS) cast.cyl(pt(s, parTop(s)), pt(s, parTop(s) + 0.42), 0.022, 6, false);
      for (let i = 0; i < railS.length - 1; i++) {
        const s0 = railS[i], s1 = railS[i + 1];
        cast.cyl(pt(s0, parTop(s0) + 0.42), pt(s1, parTop(s1) + 0.42), 0.026, 6, false);
        cast.cyl(pt(s0, parTop(s0) + 0.21), pt(s1, parTop(s1) + 0.21), 0.012, 5, false);
      }
      // safety walkway over the cable trough along each wall foot (precast lids, a lighter nosing)
      // through the trough and the tunnel; a handrail on brackets on the wall above it in the tunnel
      // (in the open trough a rail this thin aliases into a broken dotted line along the wall)
      const WK = 3.22, wkY = (s) => rail(s) + 0.27;
      const wf = frames.filter((f) => f.s < L.sTop - 4);
      sweep(concrete, wf, (i) => {
        const s = wf[i].s, y = wkY(s);
        return [[WK, rail(s) - 0.45], [WK, y - 0.025], [WK + 0.025, y], [WALL_IN, y]];
      }, { uvS: 0.5, uvV: 0.5, seg: (k) => concrete.color(k === 0 ? col(0.5, 0.5, 0.48) : col(0.66, 0.65, 0.62)) });
      const hS = [];
      for (let s = L.sStart + 3; s < L.sMouth - 1; s += 3) hS.push(s);
      const hl = side * (WALL_IN - 0.07);
      const hp = (s, dy) => {
        const f = L.P(s, 0, {});
        return [f.x - f.tz * hl, wkY(s) + dy, f.z + f.tx * hl];
      };
      // (painted dark like the parapet railings)
      props.color(col(0.2, 0.25, 0.22)).set('aMat', [0.6, 0.4, 0, 2]);
      for (let i = 0; i < hS.length - 1; i++) if (hS[i + 1] - hS[i] < 3.5) props.cyl(hp(hS[i], 1.0), hp(hS[i + 1], 1.0), 0.026, 5, false);
      for (const s of hS) {
        const f = L.P(s, 0, {});
        const q = (lat, dy) => [f.x - f.tz * lat, wkY(s) + dy, f.z + f.tx * lat];
        props.cyl(q(side * (WALL_IN - 0.005), 0.96), q(hl, 0.96), 0.014, 4, false);
      }
    }
    // drainage: a grated channel across the trough floor at the foot of the ramp, just outside the
    // mouth where the run-off collects (floor level, between and beside the track slabs)
    {
      const sD = L.sMouth + 1.2;
      const fD = L.P(sD, 0, {});
      const mt = new THREE.Matrix4().makeRotationY(Math.atan2(fD.tx, fD.tz));
      mt.setPosition(fD.x, slabY(sD)[1] + 0.002, fD.z); // (on the floor between the slabs)
      props.transform(mt);
      props.color(col(0.07, 0.07, 0.07)).set('aMat', [0.9, 0, 0, 2]);
      props.box(-3.2, -0.05, -0.26, 3.2, -0.004, 0.26, { skip: '-y' });
      props.color(col(0.3, 0.28, 0.26)).set('aMat', [0.55, 0.8, 0, 2]);
      for (let k = -9; k <= 9; k++) props.box(-3.2, -0.004, k * 0.026 - 0.006, 3.2, 0.008, k * 0.026 + 0.006, { skip: '-y' });
      props.transform(null);
    }
    // headwall: lintel face above the opening, end wall above the street (cars pass behind it)
    const f = L.P(L.sMouth, 0, {});
    const tx = f.tx, tz = f.tz, nx = -tz, nz = tx;
    const W = (lat, y, ds = 0) => [f.x + nx * lat + tx * ds, y, f.z + nz * lat + tz * ds];
    concrete.color(col(0.62, 0.61, 0.58));
    concrete.quadN(W(-WALL_OUT, TUNNEL_CEIL, 0), W(WALL_OUT, TUNNEL_CEIL, 0), W(WALL_OUT, PARAPET, 0), W(-WALL_OUT, PARAPET, 0), [tx, 0, tz], [tx, 0, tz], [tx, 0, tz], [tx, 0, tz], [[0, 0], [4, 0], [4, 1], [0, 1]]);
    // lintel soffit and the wall cap
    concrete.quadN(W(-WALL_IN, TUNNEL_CEIL, 0), W(WALL_IN, TUNNEL_CEIL, 0), W(WALL_IN, TUNNEL_CEIL, -0.6), W(-WALL_IN, TUNNEL_CEIL, -0.6), [0, -1, 0]);
    concrete.quadN(W(-WALL_OUT, PARAPET, 0), W(WALL_OUT, PARAPET, 0), W(WALL_OUT, PARAPET, -0.35), W(-WALL_OUT, PARAPET, -0.35), [0, 1, 0]);
    concrete.quadN(W(-WALL_OUT, -0.02, -0.35), W(WALL_OUT, -0.02, -0.35), W(WALL_OUT, PARAPET, -0.35), W(-WALL_OUT, PARAPET, -0.35), [-tx, 0, -tz]);
    colliders.push({ c: { x: f.x - tx * 0.175, y: PARAPET / 2, z: f.z - tz * 0.175 }, h: { x: WALL_OUT, y: PARAPET / 2, z: 0.175 }, yaw: Math.atan2(tx, tz) });
    // portal surround: a projecting lintel beam and pilasters framing the opening, the headwall
    // capped with the parapet coping
    {
      const mt = new THREE.Matrix4().makeRotationY(Math.atan2(tx, tz));
      mt.setPosition(f.x, 0, f.z);
      const yF = rail(L.sMouth) + 0.27; // (walkway level)
      concrete.transform(mt);
      concrete.color(col(0.66, 0.65, 0.62));
      // (local frame: x = -lateral, z = along the line toward the trough)
      concrete.box(-WALL_OUT, TUNNEL_CEIL - 0.02, 0, WALL_OUT, TUNNEL_CEIL + 0.5, 0.2, { skip: '-z', uvScale: 0.5 });
      for (const sx of [-1, 1]) {
        const x0 = sx * (WALL_IN - 0.1), x1 = sx * WALL_IN;
        concrete.box(Math.min(x0, x1), yF, 0, Math.max(x0, x1), TUNNEL_CEIL, 0.2, { skip: '-z+y', uvScale: 0.5 });
      }
      concrete.color(col(0.72, 0.71, 0.68));
      concrete.box(-WALL_OUT - 0.05, PARAPET, -0.4, WALL_OUT + 0.05, PARAPET + 0.09, 0.05, { uvScale: 0.5 });
      concrete.transform(null);
      // a lit strip under the lintel just inside the mouth (always on), so the opening reads as a
      // lit tunnel rather than a black void
      props.transform(mt);
      props.color(col(1.0, 0.9, 0.72)).set('aMat', [0.4, 0, 2.4, 0]);
      props.box(-2.9, TUNNEL_CEIL - 0.05, -0.75, 2.9, TUNNEL_CEIL - 0.005, -0.62, { skip: '+y' });
      props.transform(null);
    }
    // tunnel ceiling (seen from below through the mouth) and the back wall
    const ssT = samples(L, L.sStart, L.sMouth - 0.6, 3);
    const framesT = ssT.map((s) => {
      const g2 = L.P(s, 0, {});
      return { x: g2.x, y: 0, z: g2.z, nx: -g2.tz, nz: g2.tx, s };
    });
    sweep(concrete, framesT, () => [[WALL_IN, TUNNEL_CEIL], [-WALL_IN, TUNNEL_CEIL]], { seg: () => concrete.color(col(0.4, 0.4, 0.39)) });
    const b0 = L.P(L.sStart, 0, {});
    const Wb = (lat, y) => [b0.x - b0.tz * lat, y, b0.z + b0.tx * lat];
    concrete.color(col(0.3, 0.3, 0.3));
    concrete.quadN(Wb(-WALL_IN, TUNNEL_RAIL - 1), Wb(WALL_IN, TUNNEL_RAIL - 1), Wb(WALL_IN, TUNNEL_CEIL), Wb(-WALL_IN, TUNNEL_CEIL), [b0.tx, 0, b0.tz]);
  }
  // tunnel lamps (always on) with a cable tray above each
  if (hasPortal) {
    const mt = new THREE.Matrix4();
    for (let s = L.sMouth - 4; s > L.sStart + 3; s -= 9) {
      for (const side of [-1, 1]) {
        const g2 = L.P(s, 0, {});
        const lat = side * (WALL_IN - 0.05);
        mt.makeRotationY(Math.atan2(g2.tx, g2.tz));
        mt.setPosition(g2.x - g2.tz * lat, TUNNEL_RAIL + 3.4, g2.z + g2.tx * lat);
        props.transform(mt);
        props.color(col(1.0, 0.88, 0.66)).set('aMat', [0.4, 0, 2.6, 0]);
        props.box(-0.045, -0.06, -0.4, 0.045, 0.06, 0.4);
        props.color(col(0.25, 0.25, 0.25)).set('aMat', [0.7, 0.3, 0, 2]);
        props.box(-0.06, 0.06, -0.45, 0.06, 0.1, 0.45);
        props.transform(null);
      }
    }
  }
  // ------------------------------------------------------------------ bumpers at the stub end
  if (T) {
    const mt = new THREE.Matrix4();
    for (const lat of [L.latA, L.latB]) {
      const s = L.sEnd - 0.6;
      const f = frameAt(L, lat, s);
      mt.makeRotationY(Math.atan2(f.tx, f.tz));
      mt.setPosition(f.x, f.y, f.z);
      cast.transform(mt);
      // frame: two raking struts from the rails up to a buffer beam, painted yellow / black
      cast.color(col(0.13, 0.13, 0.13)).set('aMat', [0.6, 0.6, 0, 2]);
      for (const r of [-RAIL_C, RAIL_C]) {
        cast.cyl([r, 0, 0.4], [r, 0.82, -0.05], 0.05, 6);
        cast.cyl([r, 0, -0.9], [r, 0.8, -0.1], 0.04, 6);
      }
      cast.color(col(0.85, 0.66, 0.05)).set('aMat', [0.5, 0.2, 0, 2]);
      cast.box(-1.05, 0.62, -0.12, 1.05, 1.0, 0.08);
      cast.color(col(0.12, 0.12, 0.12)).set('aMat', [0.5, 0.2, 0, 2]);
      for (const k of [-0.75, -0.25, 0.25, 0.75]) cast.box(k - 0.08, 0.625, -0.125, k + 0.08, 0.995, -0.121);
      // buffers
      cast.color(col(0.35, 0.35, 0.36)).set('aMat', [0.35, 0.9, 0, 0]);
      for (const r of [-0.85, 0.85]) cast.cyl([r, 0.8, -0.12], [r, 0.8, -0.42], 0.11, 10);
      // red stop lamp (lit at night)
      cast.color(col(0.9, 0.05, 0.03)).set('aMat', [0.3, 0, 3.0, 4]);
      cast.cyl([0, 1.05, -0.05], [0, 1.2, -0.05], 0.07, 8);
      cast.transform(null);
      colliders.push({ c: { x: f.x - f.tx * 0.1, y: 0.6, z: f.z - f.tz * 0.1 }, h: { x: 1.05, y: 0.6, z: 0.3 }, yaw: Math.atan2(f.tx, f.tz) });
    }
  }

  // tunnel roof slab: shadow caster only, so the sun never lights the tunnel through the street
  if (hasPortal) {
    const s0 = L.sStart, s1 = L.sMouth;
    const a = L.P(s0, 0, {}), b = L.P(s1, 0, {});
    const len = s1 - s0;
    const slab = new THREE.Mesh(new THREE.BoxGeometry(WALL_OUT * 2 + 1, 0.6, len), M.proxy);
    slab.position.set((a.x + b.x) / 2, TUNNEL_CEIL + 0.3, (a.z + b.z) / 2);
    slab.rotation.y = Math.atan2(b.x - a.x, b.z - a.z);
    slab.castShadow = true;
    slab.receiveShadow = false;
    slab.layers.set(5);
    slab.userData.shadowClass = 'cascades';
    slab.name = `transit-tunnel-roof-${L.id}`;
    group.add(slab);
  }

  // portal opening for the cut shader (straight approximation over the ramp)
  let portal = null;
  if (hasPortal) {
    const pa = L.P(L.sMouth, 0, {}), pb = L.P(L.sTop, 0, {});
    const dl = Math.hypot(pb.x - pa.x, pb.z - pa.z) || 1;
    portal = { cx: (pa.x + pb.x) / 2, cz: (pa.z + pb.z) / 2, dx: (pb.x - pa.x) / dl, dz: (pb.z - pa.z) / dl, halfAlong: dl / 2, halfAcross: WALL_IN };
  }

  return { group, colliders, portal, parTop, seats };
}
