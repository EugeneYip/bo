// Pedestrians: a pooled, LOD-scheduled crowd simulation on the sidewalk network, rendered by the
// GPU-skinned instanced crowd renderer (crowd.js).
//
// ctx.peds contract:
//   count                      active pedestrians
//   list                       active pedestrian records (read-only): { id, position: Vector3, heading, speed, state }
//   nearest(pos, r)            closest active pedestrian within r metres (or null)
//   scare(pos, radius)         pedestrians inside radius flee (returns how many)
//   impact(pos, radius, vel)   knock pedestrians down (vehicle hits, explosions); vel = {x, z} m/s
//   knockdown(ped, dirX, dirZ, speed)
//   nearby(pos, r)             active pedestrians within r metres (array, for traffic avoidance)
//   respawn(seed?)             rebuild the population around ctx.focus
//   spawnNamed(id, { x, z, heading, outfit?, act? }) -> handle for story characters ('dot', 'kevin',
//       'sal' presets, or any id with an outfit { body, hair, sex, colors: { skin, hair, top, top2,
//       bottom, shoes, acc } }). Named characters never despawn or flee. handle: { id, position,
//       heading, setPosition(x, z, heading), setAction('talk'|'listen'|'wave'|'phone'|'coffee'|'none'),
//       walkTo(x, z) -> Promise, lookAt(x, y, z) | lookAt(null), remove() }
//   spawnSeated({ x, z, y?, heading? | rot?, seatH?, outfit?: { role, sex, colors }, act?, seed? })
//       -> ticket id | null (null when an ambient patron already holds that seat; ambient café and
//       bench patrons are seated by this module itself). act: 'talk'|'listen'|'phone'|'coffee'|'feed'|'none'
//   despawn(id)                remove a spawnSeated sitter (no-op once it has gone)
// Events emitted: 'peds:knockdown' { ped, position }
import * as THREE from 'three';
import { RNG, hashString, hash2 } from '../core/rng.js';
import { PARKS, ROADS, LANDMARKS } from '../world/mapdata.js';
import { pointInPoly, polyBounds } from '../world/geom.js';
import { humanLibrary, BODY_ARCHETYPES, HEAD_ARCHETYPES } from './humans.js';
import { createCrowdRenderer, writeXform } from './crowd.js';
import { ROW, ROW_W } from './humanmat.js';
import { OPT } from './humangeo.js';
import { B } from './skeleton.js';
import { canonicalRig } from './headgen.js';
import {
  Pose, animRig, locomotion, gaitParams, blendPose, applyLook, clamp, smooth, poseMatrices,
  clipPhone, clipTalk, clipListen, clipWave, clipCoffee, clipPhoto, clipCarry, clipSit, clipStagger, clipFlinch,
  clipPockets, clipCrossed, clipBehind, clipFeed, IDLE_FIT,
  UPPER_MASK, RIGHT_ARM_MASK, LEFT_ARM_MASK,
} from './anim.js';

const TAU = Math.PI * 2;
const wrap = (a) => Math.atan2(Math.sin(a), Math.cos(a));
const headingOf = (vx, vz) => Math.atan2(-vx, -vz);
const bit = (o) => 1 << (o - 1);

// ------------------------------------------------------------------ density
const ROAD_DENSITY = [
  [/^Newbury Street/, 2.4], [/^Washington Street$/, 2.3], [/^Summer Street$/, 2.0], [/^Winter Street/, 2.0],
  [/^Tremont Street$/, 1.9], [/^Boylston Street/, 1.9], [/^Charles Street/, 1.6], [/^State Street/, 1.4],
  [/^Hanover Street|^Salem Street/, 1.6], [/^Congress Street$/, 1.2], [/^School Street|^Court Street/, 1.4],
  [/Bridge|Storrow|Memorial Drive|Expressway|Turnpike/, 0.25],
];
const DISTRICT_DENSITY = { downtown: 1.75, theatre: 1.5, backbay: 1.45, northend: 1.35, chinatown: 1.3, financial: 1.15, beaconhill: 1.1, govcenter: 1.1, copley: 1.2, fenway: 1.0, kenmore: 1.0, southend: 0.85, westend: 0.8, seaport: 0.8, cambridge: 0.9, charlestown: 0.6 };
const HOTSPOTS = [
  { x: 610, z: -303, r: 170, w: 2.3 }, // Quincy Market / Faneuil Hall
  { x: 330, z: 15, r: 150, w: 1.8 }, // Downtown Crossing
  { x: 225, z: -110, r: 120, w: 1.6 }, // Park Street
  { x: -650, z: 196, r: 120, w: 1.5 }, // Copley Square
  { x: 40, z: 150, r: 200, w: 1.7 }, // Boylston Street through the Theatre District
  { x: -950, z: -660, r: 110, w: 1.6 }, // MIT, Killian Court and Mass Ave
  { x: 712, z: -600, r: 90, w: 1.4 }, // Paul Revere Mall / Old North Church
];
const PARK_DENSITY = { common: 0.16, publicgarden: 0.1, greenway: 0.07, esplanade: 0.05, copleysq: 0.08, cityhallplaza: 0.05, killian: 0.1, reveremall: 0.08 };
const PAIR_GAP = 0.8; // shoulder-to-shoulder spacing of companions walking abreast

const SPOT_NEAR = (x, z) => {
  let w = 1;
  for (const h of HOTSPOTS) {
    const d = Math.hypot(x - h.x, z - h.z);
    if (d < h.r) w = Math.max(w, 1 + (h.w - 1) * (1 - d / h.r));
  }
  return w;
};

// ------------------------------------------------------------------ palettes (sRGB hex)
const SKIN = [['#f2cdb4', 3], ['#e9b996', 4], ['#dca582', 4], ['#c98b66', 3], ['#b37556', 3], ['#94603f', 2], ['#764732', 2], ['#5c3627', 2], ['#41271b', 1]];
const HAIR = [['#17110e', 4], ['#2b1d14', 5], ['#4a3020', 4], ['#6e4c30', 2], ['#7a3a1e', 1], ['#a8844f', 1.5], ['#86663f', 1.5]];
const GRAY_HAIR = ['#8f8b86', '#b4b0aa', '#cfcbc4', '#6f6b67'];
const TOP_COLORS = {
  jacket: ['#1f2a44', '#4b5132', '#5e1f26', '#3c4f6b', '#2f4536', '#6b4a32', '#7a2e1f', '#3b5a7a', '#8a6a2a', '#9c8462'],
  puffer: ['#1b1b1d', '#1f2840', '#46503a', '#6b1f2a', '#9e2a2b', '#a3824a', '#9fa3a7', '#24402f', '#7a2e1f', '#a8553a'],
  overcoat: ['#a5784a', '#8a6646', '#a5784a', '#3a3b3e', '#252d3f', '#5a2228', '#3d4a35', '#6b6a68', '#7a5236'],
  hoodie: ['#8a8b8e', '#232c45', '#5a1e24', '#2c4a35', '#8e1c2a', '#a0522d', '#9c7f4e', '#4d5a6b', '#3a5a40'],
  sweater: ['#8b4a2f', '#a08048', '#2e4934', '#3e5a66', '#26304a', '#7d7f84', '#7d7064', '#46602f', '#5b5a3c', '#d6cdb8'],
  blazer: ['#1f2740', '#36373a', '#8f7350', '#4a3a2c', '#5a2a2e', '#3a4632'],
  athletic: ['#1b1b1d', '#2a6db0', '#c23b3b', '#e0e0e0', '#3a8a5f', '#c47038', '#6d6f73'],
  tee: ['#e8e6e1', '#1c1c1e', '#7d7f84'],
};
const _hsl = { h: 0, s: 0, l: 0 };
const BLANKETS = ['#7a2f2a', '#2f4a6b', '#a3362e', '#8a6a3a', '#5a3a5a', '#c9b68a', '#9a8a6a'];
const HERO_TOP = new THREE.Color('#6e2b32'); // the player's sweater (player.js PLAYER_PALETTE[2])
const TOP2 = ['#e8e6e1', '#b9c9de', '#9a9a9a', '#1d1d1f', '#d9d0bd', '#c4c8cc'];
const BOTTOM_COLORS = {
  jeans: ['#2f3f5c', '#3d5577', '#4a6688', '#22252b', '#5b6e8a', '#33394a'],
  chinos: ['#a8946f', '#5a5a3e', '#2b3346', '#b9ae98', '#5e4a36'],
  slacks: ['#343538', '#262c3c', '#5d5e61', '#1c1c1e'],
  leggings: ['#1b1b1d', '#2e2f33', '#1f2436'],
  joggers: ['#5f6064', '#1c1c1e', '#232a3d'],
  skirt: ['#1c1c1e', '#36373a', '#8c6a4a', '#5b2129', '#2a3242'],
};
const SHOE_COLORS = {
  sneakers: ['#ecebe6', '#ecebe6', '#1c1c1e', '#8a8c90', '#26304a', '#a8322d'],
  runners: ['#e8e8e8', '#2b6bd6', '#d23c3c', '#1c1c1e', '#3dbb85', '#f08a2a'],
  boots: ['#5b3a22', '#6a4428', '#1d1d1d', '#3f2a1c'],
  dress: ['#1a1a1a', '#4a2c1a', '#2a1d16'],
  tallboots: ['#1b1b1b', '#4a2e1c', '#5c321c'],
};
const ACC = ['#8f2a2a', '#a8875a', '#22304d', '#c09030', '#2f4a36', '#d4cbb8', '#1c1c1e', '#6b2a4a', '#4f5a3a', '#a0522d', '#7a1f2b', '#c4a35a', '#1f3d5a'];
const IRIS = [['#4b3424', 5], ['#2a1a10', 3], ['#6b5a2e', 2], ['#4f6a3a', 1], ['#4a6a8f', 2], ['#6d7780', 1]];
const _c = new THREE.Color();

// ------------------------------------------------------------------ roles
const ROLE_WEIGHTS = [['business', 0.2], ['student', 0.22], ['casual', 0.3], ['tourist', 0.12], ['elder', 0.08], ['jogger', 0.04], ['family', 0.04]];
const STYLE = {
  business: { swing: 0.85, bounce: 0.8, cadence: 1.04 },
  student: { swing: 1.1, bounce: 1.1, slouch: 0.08 },
  casual: { swing: 1, bounce: 1 },
  tourist: { swing: 0.9, bounce: 0.95, cadence: 0.93 },
  elder: { swing: 0.65, bounce: 0.6, stoop: 0.09, slouch: 0.04, cadence: 0.88, width: 1.15 },
  jogger: { swing: 1, bounce: 1.1 },
  kid: { swing: 1.4, bounce: 1.5, cadence: 1.16, width: 1.15, elbow: 1.2 },
};
const CRUISE = { business: [1.4, 1.7], student: [1.2, 1.55], casual: [1.1, 1.45], tourist: [0.9, 1.2], elder: [0.75, 1.0], jogger: [2.9, 3.6], kid: [1.1, 1.4] };

// Story characters (see game/story.js)
const NAMED = {
  dot: { role: 'elder', sex: 'f', body: 'f_puffer', hair: 'bob', colors: { top: '#e2a62a', top2: '#1f2a44', bottom: '#28324a', hair: '#cfcbc4', acc: '#22304d', skin: '#e3b08e' }, opts: [OPT.GLASSES, OPT.SCARF] },
  kevin: { role: 'student', sex: 'm', body: 'm_hoodie', hair: 'cap', colors: { top: '#1d4f91', bottom: '#2f3f5c', hair: '#1b1b1d', shoes: '#ecebe6', skin: '#e9b996' }, opts: [] },
  sal: { role: 'casual', sex: 'm', body: 'm_sweater', hair: 'balding', colors: { top: '#ece6d8', bottom: '#3a3b3e', hair: '#4a3a30', skin: '#d7a27c', shoes: '#2a1d16' }, opts: [OPT.BEARD] },
};
const PAL_SLOT = { skin: 0, hair: 1, top: 2, top2: 3, bottom: 4, shoes: 5, sole: 6, acc: 7, iris: 8, leg: 9 };

export async function createPeds(ctx) {
  const lib = await humanLibrary();
  const { scene, camera } = ctx.engine;
  const quality = () => ctx.quality?.settings || {};
  const POOL = 230;
  const renderer = createCrowdRenderer(scene, lib, POOL, { farShadows: (quality().pedestrianCount || 60) >= 150 });
  const data = renderer.data;
  const ars = lib.bodies.map((b) => Object.assign(animRig(b.rig), { idle: IDLE_FIT[b.spec.id] || null }));
  // resting heights of the ankle and toe joints, for the contact pads under the feet
  const footRest = lib.bodies.map((b) => [b.rig.v(B.foot_L)[1], b.rig.v(B.toe_L)[1]]);
  /** Contact pads under both feet, from the posed foot/toe joints in this ped's bone row. */
  function feetShadows(p) {
    const o = p.row * ROW_W * 4, c = Math.cos(p.heading), sn = Math.sin(p.heading), sc = p.scale;
    const [ry, rt] = footRest[p.body];
    for (const [fb, tb] of [[B.foot_L, B.toe_L], [B.foot_R, B.toe_R]]) {
      const f = o + (ROW.BONES + fb * 3) * 4, t = o + (ROW.BONES + tb * 3) * 4;
      const fx = data[f + 3], fy = data[f + 7], fz = data[f + 11];
      const tx = data[t + 3], ty = data[t + 7], tz = data[t + 11];
      const mx = (fx + tx) * 0.5, mz = (fz + tz) * 0.5;
      const lift = Math.min(fy - ry, ty - rt) * sc;
      renderer.foot(p.x + (c * mx + sn * mz) * sc, p.y, p.z + (-sn * mx + c * mz) * sc, p.heading, lift, sc);
    }
  }
  const _fv = new THREE.Vector3(), _tv = new THREE.Vector3();
  const canon = canonicalRig();
  const tmp = new Pose();
  const world = ctx.world || {};
  const groundHeight = world.groundHeight || (() => 0);
  // (the world counts set-back building aprons and gaps between buildings as walkable ground:
  // only footprints and stoop strips are lot)
  const baseWalkable = world.isWalkable || (() => true);
  // Shop houses (Newbury) drop the stoop, garden bed and fence: their front yard is an open paved
  // forecourt up to the shop window. Inside the lot for the world, it is walked like the sidewalk.
  const FCG = 8, fcGrid = new Map();
  for (const pl of ctx.buildings?.plans || []) {
    const F = pl.F;
    if (!F || pl.fam !== 'row' || !pl.shop || !(pl.yard > 0.8) || !(pl.W > 1)) continue;
    const r = { F, u0: 0.25, u1: pl.W - 0.25, v0: 0.45, v1: pl.yard + 0.6 };
    let x0 = Infinity, z0 = Infinity, x1 = -Infinity, z1 = -Infinity;
    for (const [u, v] of [[r.u0, r.v0], [r.u1, r.v0], [r.u0, r.v1], [r.u1, r.v1]]) {
      const x = F.ox + F.rx * u + F.nx * v, z = F.oz + F.rz * u + F.nz * v;
      x0 = Math.min(x0, x); x1 = Math.max(x1, x); z0 = Math.min(z0, z); z1 = Math.max(z1, z);
    }
    for (let i = Math.floor(x0 / FCG); i <= Math.floor(x1 / FCG); i++)
      for (let j = Math.floor(z0 / FCG); j <= Math.floor(z1 / FCG); j++) {
        const k = i * 100003 + j;
        let a = fcGrid.get(k);
        if (!a) fcGrid.set(k, (a = []));
        a.push(r);
      }
  }
  function forecourt(x, z) {
    const rs = fcGrid.get(Math.floor(x / FCG) * 100003 + Math.floor(z / FCG));
    if (rs) for (const r of rs) {
      const dx = x - r.F.ox, dz = z - r.F.oz;
      const u = dx * r.F.rx + dz * r.F.rz, v = dx * r.F.nx + dz * r.F.nz;
      if (u > r.u0 && u < r.u1 && v > r.v0 && v < r.v1) return true;
    }
    return false;
  }
  const isWalkable = fcGrid.size ? (x, z) => baseWalkable(x, z) || forecourt(x, z) : baseWalkable;
  const classAt = world.groundClassAt || null, surfAt = world.surfaceAt || null;

  // ---------------------------------------------------------------- sidewalk network
  const roadByName = new Map(ROADS.map((r) => [r.name, r]));
  const edges = world.roadGraph?.edges || [];
  const pedNodes = world.sidewalks?.nodes || null;
  const paths = [];
  const pathByLink = new Map();
  const KIND_W = { sidewalk: 1, crosswalk: 0.12, walkway: 0.6, path: 0.9 };
  // highways (Storrow Drive, Memorial Drive) have no sidewalks: carriageway, shoulder and verge are
  // off limits, so nothing spawns, stands or wanders there
  const HWY = ROADS.filter((r) => r.type === 'highway' && r.pts?.length > 1).map((r) => {
    const half = (typeof r.width === 'number' ? r.width : 22) / 2 + 5.5;
    let x0 = Infinity, z0 = Infinity, x1 = -Infinity, z1 = -Infinity;
    for (const q of r.pts) {
      x0 = Math.min(x0, q.x); x1 = Math.max(x1, q.x);
      z0 = Math.min(z0, q.z); z1 = Math.max(z1, q.z);
    }
    return { pts: r.pts, half, x0: x0 - half, x1: x1 + half, z0: z0 - half, z1: z1 + half };
  });
  function nearHighway(x, z, y) {
    if (y != null && y > 3) return false; // up on a bridge deck
    for (const h of HWY) {
      if (x < h.x0 || x > h.x1 || z < h.z0 || z > h.z1) continue;
      for (let i = 1; i < h.pts.length; i++) if (closestOnSeg(x, z, h.pts[i - 1], h.pts[i]).d < h.half) return true;
    }
    return false;
  }
  for (const [li, sw] of (world.sidewalks || []).entries()) {
    const pts = sw.pts;
    if (!pts || pts.length < 2) continue;
    const cum = new Float64Array(pts.length);
    for (let i = 1; i < pts.length; i++) cum[i] = cum[i - 1] + Math.hypot(pts[i].x - pts[i - 1].x, pts[i].z - pts[i - 1].z);
    const len = cum[pts.length - 1];
    if (len < 0.5) continue;
    const kind = sw.kind || 'sidewalk';
    const name = sw.road || '';
    if (roadByName.get(name)?.type === 'highway') continue;
    let inHwy = 0;
    for (const q of pts) if (nearHighway(q.x, q.z, q.y ?? sw.y)) inHwy++;
    if (inHwy * 2 > pts.length) continue;
    let w = KIND_W[kind] ?? 1;
    if (kind === 'path') w *= (PARK_DENSITY[sw.park] ?? 0.03) * 22;
    for (const [re, k] of ROAD_DENSITY) if (re.test(name)) { w *= k; break; }
    // which side of the path is the roadway (+1 = path-right)
    let roadSide = sw.roadSide || 0;
    const rpts = sw.edge != null && edges[sw.edge] ? edges[sw.edge].pts : roadByName.get(name)?.pts;
    if (!roadSide && rpts && kind !== 'crosswalk') {
      const m = Math.max(1, (pts.length / 2) | 0), a = pts[m - 1], b = pts[m];
      const tx = b.x - a.x, tz = b.z - a.z, l = Math.hypot(tx, tz) || 1;
      const mx = (a.x + b.x) / 2, mz = (a.z + b.z) / 2;
      let best = Infinity, bx = mx, bz = mz;
      for (let i = 1; i < rpts.length; i++) {
        const c = closestOnSeg(mx, mz, rpts[i - 1], rpts[i]);
        if (c.d < best) { best = c.d; bx = c.x; bz = c.z; }
      }
      roadSide = ((bx - mx) * (-tz / l) + (bz - mz) * (tx / l)) >= 0 ? 1 : -1;
    }
    const ys = pts[0].y != null ? Float32Array.from(pts, (q) => q.y ?? sw.y ?? 0.15) : null;
    const path = { i: paths.length, link: sw.id ?? li, pts, cum, len, ys, width: Math.max(1.2, sw.width || 3), y: sw.y ?? pts[0].y ?? 0.15, road: name, kind, w, roadSide: roadSide || 1, a: sw.a, b: sw.b, signal: sw.signal ?? null, edge: sw.edge ?? null, next: sw.next };
    paths.push(path);
    pathByLink.set(path.link, path);
  }
  // static street furniture to walk around (and never stand inside)
  const OBST_R = { lamp: 0.22, tree: 0.55, parkTree: 0.6, hydrant: 0.25, bin: 0.35, meter: 0.2, signal: 0.25, sign: 0.12, bench: 0.8, bikeDock: 0.7 };
  const OCELL = 4;
  const obst = new Map();
  for (const [k, list] of Object.entries(world.slots || {})) {
    const r = OBST_R[k];
    if (!r || !Array.isArray(list)) continue;
    for (const o of list) {
      const q = o.placed && typeof o.placed === 'object' ? o.placed : o;
      if (q.x == null) continue;
      const key = Math.floor(q.x / OCELL) * 100003 + Math.floor(q.z / OCELL);
      let arr = obst.get(key);
      if (!arr) obst.set(key, (arr = []));
      arr.push({ x: q.x, z: q.z, r });
    }
  }
  const _obs = [], _seg = { x: 0, z: 0, r: 0 };
  function obstaclesNear(x, z, fn) {
    const q = ctx.props?.obstaclesNear;
    if (q) {
      _obs.length = 0;
      const arr = q(x, z, 4.5, _obs) || _obs;
      for (const o of arr) {
        if (o.x2 == null) fn(o);
        else {
          // segment obstacles (benches, fences, planters): their closest point
          const c = closestOnSeg(x, z, { x: o.x, z: o.z }, { x: o.x2, z: o.z2 });
          _seg.x = c.x;
          _seg.z = c.z;
          _seg.r = o.r;
          fn(_seg);
        }
      }
    }
    const ix = Math.floor(x / OCELL), iz = Math.floor(z / OCELL);
    for (let a = -1; a <= 1; a++) {
      for (let b = -1; b <= 1; b++) {
        const arr = obst.get((ix + a) * 100003 + iz + b);
        if (arr) for (const o of arr) fn(o);
      }
    }
  }
  /** Free distance (m) from (x,z) along unit (dx,dz) before a building lot, water or a solid prop. */
  function freeRun(x, z, dx, dz, max = 1.2) {
    let lim = max;
    obstaclesNear(x, z, (o) => {
      const ox = o.x - x, oz = o.z - z, t = ox * dx + oz * dz;
      if (t < -o.r) return;
      const perp2 = ox * ox + oz * oz - t * t, r = o.r + 0.2;
      if (perp2 < r * r) lim = Math.min(lim, Math.max(0, t - Math.sqrt(r * r - perp2)));
    });
    for (let d = 0.15; d < lim; d += 0.15) if (!isWalkable(x + dx * d, z + dz * d)) return d - 0.15;
    return lim;
  }
  /** A standing ped never stares into a wall or a trunk: turn toward the most open side. */
  function openFacing(x, z, h, need = 0.9) {
    if (freeRun(x, z, -Math.sin(h), -Math.cos(h), need) >= need) return h;
    let best = h + Math.PI, bd = -1;
    for (const da of [Math.PI, Math.PI / 2, -Math.PI / 2, 2.4, -2.4, 0.8, -0.8]) {
      const a = h + da, f = freeRun(x, z, -Math.sin(a), -Math.cos(a), 2.5);
      if (f > bd + 0.2) {
        bd = f;
        best = a;
      }
    }
    return best;
  }
  /** Step a standing ped out to at least `min` m from building faces, trunks and poles. */
  function standoff(p, min = 0.5) {
    let px = 0, pz = 0;
    for (let i = 0; i < 8; i++) {
      const a = (i / 8) * TAU, dx = Math.sin(a), dz = Math.cos(a);
      const f = freeRun(p.x, p.z, dx, dz, min);
      if (f < min) {
        px -= dx * (min - f);
        pz -= dz * (min - f);
      }
    }
    const l = Math.hypot(px, pz);
    if (l < 0.02) return;
    const k = Math.min(1, 0.7 / l);
    const nx = p.x + px * k, nz = p.z + pz * k;
    if (!isWalkable(nx, nz)) return;
    if (p.path && p.mode === 'path') {
      const [lo, hi] = latLimAt(p.path, p.s, 0, 0);
      pathPoint(p.path, p.s);
      p.lat = p.latT = clamp(p.lat + (px * -PP.tz + pz * PP.tx) * k, Math.min(lo, p.lat), Math.max(hi, p.lat));
      p.x = PP.x + -PP.tz * p.lat;
      p.z = PP.z + PP.tx * p.lat;
    } else {
      p.x = nx;
      p.z = nz;
    }
  }
  function clearance(x, z) {
    let m = Infinity;
    obstaclesNear(x, z, (o) => {
      m = Math.min(m, Math.hypot(x - o.x, z - o.z) - o.r);
    });
    return m;
  }
  /** How far the paved, walkable ground of a sidewalk reaches on its wall side, per meter of the
   * path, relative to the nominal wall edge: positive over a building apron, negative where a lawn
   * (the Common along Tremont) or a lot cuts in before it, ~0 at a flush facade. The minimum over
   * +-3 m (a narrow gap between two buildings is no place to walk into); an apron tapers to nothing
   * near the path ends, so walkers are back on the sidewalk proper by the corner. */
  const PP3 = { x: 0, y: 0, z: 0, tx: 1, tz: 0 };
  function pathExt(path) {
    if (path.ext !== undefined) return path.ext;
    path.ext = null;
    if (path.kind !== 'sidewalk' || !path.roadSide || !classAt || path.len < 4) return null;
    const n = Math.ceil(path.len) + 1;
    const raw = new Float32Array(n);
    const ws = -Math.sign(path.roadSide), w2 = path.width / 2;
    for (let i = 0; i < n; i++) {
      pathPoint(path, Math.min(path.len, i), PP3);
      const wx = -PP3.tz * ws, wz = PP3.tx * ws;
      let run = 0;
      for (let d = 0.25; d <= w2 + 4.5; d += 0.25) {
        const x = PP3.x + wx * d, z = PP3.z + wz * d;
        if (!isWalkable(x, z) || (surfAt && surfAt(x, z) === 'grass') || (d > w2 && clearance(x, z) < 0.35)) break;
        run = d;
      }
      raw[i] = run - w2;
    }
    const ext = new Float32Array(n);
    let any = false;
    for (let i = 0; i < n; i++) {
      let m = Infinity;
      for (let j = Math.max(0, i - 3); j <= Math.min(n - 1, i + 3); j++) m = Math.min(m, raw[j]);
      if (m > 0) m *= clamp((Math.min(i, n - 1 - i) - 2) / 6, 0, 1);
      ext[i] = Math.abs(m) < 0.3 ? 0 : m;
      if (ext[i]) any = true;
    }
    path.ext = any ? ext : null;
    return path.ext;
  }
  function extAt(path, s) {
    const e = path.ext === undefined ? pathExt(path) : path.ext;
    if (!e) return 0;
    const f = clamp(s, 0, e.length - 1), i = Math.floor(f), t = f - i;
    return i + 1 < e.length ? e[i] + (e[i + 1] - e[i]) * t : e[i];
  }
  /** latLim with the wall side following the paved ground: widened over a building apron, pulled
   * in where a lawn borders the walk (looking `look` m ahead along `dir`, so a walker out on the
   * apron is back on the sidewalk before a flush facade). */
  function latLimAt(path, s, wall, curb, dir = 0, look = 6) {
    const lim = latLim(path, wall, curb);
    if (path.kind !== 'sidewalk') return lim;
    let e = extAt(path, s);
    if (e && dir) e = Math.min(e, extAt(path, s + dir * look * 0.5), extAt(path, s + dir * look));
    if (!e) return lim;
    const w2 = path.width / 2;
    let w = e > 0 ? Math.max(w2 - wall, w2 + e - 0.55) : Math.min(w2 - wall, w2 + e - 0.35);
    if (path.roadSide > 0) lim[0] = Math.min(-w, lim[1] - 0.3);
    else lim[1] = Math.max(w, lim[0] + 0.3);
    return lim;
  }
  // segment hash
  const CELL = 16;
  const segHash = new Map();
  const ckey = (ix, iz) => ix * 100003 + iz;
  for (const p of paths) {
    for (let i = 1; i < p.pts.length; i++) {
      const a = p.pts[i - 1], b = p.pts[i];
      const n = Math.max(1, Math.ceil(Math.hypot(b.x - a.x, b.z - a.z) / (CELL * 0.5)));
      const seen = new Set();
      for (let k = 0; k <= n; k++) {
        const x = a.x + ((b.x - a.x) * k) / n, z = a.z + ((b.z - a.z) * k) / n;
        const key = ckey(Math.floor(x / CELL), Math.floor(z / CELL));
        if (seen.has(key)) continue;
        seen.add(key);
        let arr = segHash.get(key);
        if (!arr) segHash.set(key, (arr = []));
        arr.push(p.i, i);
      }
    }
  }
  function closestOnSeg(x, z, a, b) {
    const dx = b.x - a.x, dz = b.z - a.z, l2 = dx * dx + dz * dz || 1e-9;
    const t = clamp(((x - a.x) * dx + (z - a.z) * dz) / l2, 0, 1);
    const px = a.x + dx * t, pz = a.z + dz * t;
    return { x: px, z: pz, t, d: Math.hypot(x - px, z - pz) };
  }
  /** Nearest sidewalk point within r: { path, s, d, lat } or null. */
  function projectToPaths(x, z, r, exclude = -1) {
    let best = null;
    const ix0 = Math.floor((x - r) / CELL), ix1 = Math.floor((x + r) / CELL);
    const iz0 = Math.floor((z - r) / CELL), iz1 = Math.floor((z + r) / CELL);
    for (let ix = ix0; ix <= ix1; ix++) {
      for (let iz = iz0; iz <= iz1; iz++) {
        const arr = segHash.get(ckey(ix, iz));
        if (!arr) continue;
        for (let k = 0; k < arr.length; k += 2) {
          const p = paths[arr[k]];
          if (p.i === exclude) continue;
          const i = arr[k + 1];
          const a = p.pts[i - 1], b = p.pts[i];
          const c = closestOnSeg(x, z, a, b);
          if (c.d < r && (!best || c.d < best.d)) {
            const L = p.cum[i] - p.cum[i - 1];
            const tx = (b.x - a.x) / (L || 1), tz = (b.z - a.z) / (L || 1);
            best = { path: p, s: p.cum[i - 1] + c.t * L, d: c.d, lat: (x - c.x) * -tz + (z - c.z) * tx };
          }
        }
      }
    }
    return best;
  }
  const PP = { x: 0, y: 0, z: 0, tx: 1, tz: 0 };
  const PP2 = { x: 0, y: 0, z: 0, tx: 1, tz: 0 };
  function pathPoint(p, s, out = PP) {
    const cum = p.cum;
    s = clamp(s, 0, p.len);
    let lo = 0, hi = cum.length - 1;
    while (hi - lo > 1) {
      const m = (lo + hi) >> 1;
      if (cum[m] <= s) lo = m;
      else hi = m;
    }
    const a = p.pts[lo], b = p.pts[hi];
    const L = cum[hi] - cum[lo] || 1e-6;
    const t = (s - cum[lo]) / L;
    out.x = a.x + (b.x - a.x) * t;
    out.z = a.z + (b.z - a.z) * t;
    out.tx = (b.x - a.x) / L;
    out.tz = (b.z - a.z) / L;
    out.y = p.ys ? p.ys[lo] + (p.ys[hi] - p.ys[lo]) * t : p.y;
    return out;
  }
  const layoutGround = !!(world.groundHeight && world.surfaceAt);
  function groundAt(x, z, yHint) {
    if (layoutGround) return world.groundHeight(x, z, yHint);
    if (world.surfaceHeight) return world.surfaceHeight(x, z);
    const pr = projectToPaths(x, z, 4);
    if (pr && Math.abs(pr.lat) < pr.path.width / 2 + 0.05) return pr.path.y;
    return groundHeight(x, z) || 0;
  }

  // parks for free wanderers
  const parks = PARKS.filter((p) => PARK_DENSITY[p.id]).map((p) => ({ p, b: polyBounds(p.poly), dens: PARK_DENSITY[p.id] }));
  const inPark = (x, z) => {
    for (const k of parks) if (x > k.b.minX && x < k.b.maxX && z > k.b.minZ && z < k.b.maxZ && pointInPoly(x, z, k.p.poly)) return k;
    return null;
  };

  // ---------------------------------------------------------------- pool
  const peds = [];
  for (let i = 0; i < POOL; i++) {
    peds.push({
      id: i, row: i, active: false, position: new THREE.Vector3(), pose: new Pose(),
      x: 0, y: 0, z: 0, heading: 0, speed: 0, vx: 0, vz: 0, state: 'walk', mode: 'path',
    });
  }
  const active = [];
  let rng = new RNG(1);

  function writeRowStatic(p) {
    const o = p.row * ROW_W * 4;
    for (let i = 0; i < 40; i++) data[o + ROW.PAL * 4 + i] = p.pal[i];
    // head re-seat offsets (see humanmat HUMAN_HEAD)
    const rig = lib.bodies[p.body].rig, s = p.headScale;
    for (const [bone, tx] of [[B.neck, ROW.MISC + 1], [B.chest, ROW.MISC + 2]]) {
      for (let c = 0; c < 3; c++) {
        const d = rig.pos[B.head * 3 + c] - rig.pos[bone * 3 + c] - s * (canon.pos[B.head * 3 + c] - canon.pos[bone * 3 + c]);
        data[o + tx * 4 + c] = d;
      }
    }
    data[o + ROW.MISC * 4 + 1] = p.plaid || 0;
    writeMask(p);
  }
  function writeMask(p) {
    let m = p.optBase;
    if (p.act === 'phone' || p.act === 'photo') m |= bit(OPT.PHONE);
    if (p.act === 'coffee') m |= bit(OPT.CUP);
    // seated: the backpack comes off (it would push through the backrest or read as worn in front)
    if (p.state === 'sit') m &= ~bit(OPT.BACKPACK);
    if (p.mask !== m) {
      p.mask = m;
      data[p.row * ROW_W * 4 + ROW.MISC * 4] = m;
    }
  }

  function color(hex, out, o, a = 1) {
    _c.set(hex);
    out[o] = _c.r;
    out[o + 1] = _c.g;
    out[o + 2] = _c.b;
    out[o + 3] = a;
  }

  /** Decide archetypes, palette, props and gait style for a role. */
  function cast(p, role, opts = {}) {
    const kid = role === 'kid';
    let type = kid ? 'k' : opts.sex || (rng.bool(0.5) ? 'm' : 'f');
    const tagRole = role === 'family' ? 'casual' : role;
    let cands = BODY_ARCHETYPES.map((a, i) => [a, i]).filter(([a]) => a.type === type && a.tags.includes(tagRole));
    if (!cands.length) cands = BODY_ARCHETYPES.map((a, i) => [a, i]).filter(([a]) => a.type === type);
    const [arch, bi] = rng.pick(cands);
    p.body = bi;
    p.role = role;
    const elder = role === 'elder';
    const sex = type === 'k' ? (rng.bool() ? 'm' : 'f') : type;
    let heads = HEAD_ARCHETYPES.map((h, i) => [h, i]).filter(([h]) => h.sex === sex);
    if (elder) heads = heads.filter(([h]) => ['short', 'balding', 'bald', 'cap', 'bob', 'bun', 'beanie'].includes(h.hair));
    else if (role === 'jogger') heads = heads.filter(([h]) => ['short', 'buzz', 'ponytail', 'cap', 'bun'].includes(h.hair));
    else heads = heads.filter(([h]) => !['balding', 'bald'].includes(h.hair) || rng.bool(0.3));
    const [hd, hi] = rng.pick(heads);
    p.head = hi;
    p.scale = type === 'k' ? rng.float(0.82, 1.08) : clamp(1 + rng.normal() * 0.058, 0.86, 1.14);
    // build: slighter or stockier around the same skeleton (widths only)
    p.girth = type === 'k' ? 1 : clamp(1 + rng.normal() * 0.055 + (role === 'business' || role === 'elder' ? 0.025 : 0), 0.9, 1.13);
    // children: a big head for their height (about 1/5.5), the smaller the child the bigger
    p.headScale = type === 'k' ? 1.1 + (1.08 - p.scale) * 0.35 : 1;
    // palette
    const pal = p.pal || (p.pal = new Float32Array(40));
    const variant = elder ? 3 : sex === 'f' ? 2 : rng.bool(0.45) ? 1 : 0;
    color(rng.weighted(SKIN), pal, 0);
    // hair alpha carries the face variant; its fraction is a per-person expression (brows, mouth corners)
    color(elder ? rng.pick(GRAY_HAIR) : rng.weighted(HAIR), pal, 4, variant + clamp(rng.normal() * 0.17, -0.38, 0.38));
    {
      const opts = TOP_COLORS[arch.top] || TOP_COLORS.jacket;
      const sk = [pal[0], pal[1], pal[2]];
      let hex = rng.pick(opts);
      for (let k = 0; k < 6; k++) {
        _c.set(hex);
        // (not skin-toned, and not the player's oxblood: nobody in the street dresses like the hero)
        if (Math.hypot(_c.r - sk[0], _c.g - sk[1], _c.b - sk[2]) > 0.22 && !(_c.r > _c.g && _c.g > _c.b && _c.r - _c.b > 0.08 && _c.r - _c.b < 0.32 && _c.r > 0.45) && Math.hypot(_c.r - HERO_TOP.r, _c.g - HERO_TOP.g, _c.b - HERO_TOP.b) > 0.05) break;
        hex = rng.pick(opts);
      }
      // a muted autumn street: most tops lose a little saturation, a few stay as bright accents
      _c.set(hex);
      if (!rng.bool(0.14)) {
        _c.getHSL(_hsl);
        _c.setHSL(_hsl.h, _hsl.s * 0.78, _hsl.l);
      }
      pal[8] = _c.r; pal[9] = _c.g; pal[10] = _c.b; pal[11] = 1;
      p.plaid = ['jacket', 'sweater', 'hoodie'].includes(arch.top) && rng.bool(0.22) ? 1 : 0;
    }
    color(rng.pick(TOP2), pal, 12);
    color(rng.pick(BOTTOM_COLORS[arch.bottom] || BOTTOM_COLORS.jeans), pal, 16);
    color(rng.pick(SHOE_COLORS[arch.shoes] || SHOE_COLORS.sneakers), pal, 20);
    color(arch.shoes === 'sneakers' || arch.shoes === 'runners' ? rng.pick(['#e6e4de', '#e6e4de', '#cfcac0']) : rng.pick(['#2a2522', '#5a3d26', '#1c1c1c']), pal, 24);
    color(rng.pick(ACC), pal, 28);
    color(rng.weighted(IRIS), pal, 32);
    color(arch.bottom === 'skirt' ? rng.pick(['#1c1c1e', '#2a2a2e', '#3a2a24']) : arch.shoes === 'runners' ? '#e8e8e8' : rng.pick(['#2a2a2c', '#4a4a4e', '#e0ded8']), pal, 36);
    // props present in this archetype
    const has = new Set(arch.opts);
    let m = 0;
    const want = (o, pr) => has.has(o) && rng.bool(pr);
    if (want(OPT.SCARF, role === 'jogger' ? 0 : 0.55)) m |= bit(OPT.SCARF);
    if (want(OPT.BACKPACK, role === 'student' || kid ? 0.75 : 0.2)) m |= bit(OPT.BACKPACK);
    if (!(m & bit(OPT.BACKPACK)) && want(OPT.BAG, sex === 'f' ? 0.55 : 0.25)) m |= bit(OPT.BAG);
    if (want(OPT.CAMERA, role === 'tourist' ? 0.8 : 0.05)) m |= bit(OPT.CAMERA);
    p.carry = 0;
    if (want(OPT.BRIEFCASE, role === 'business' ? 0.45 : 0.05)) { m |= bit(OPT.BRIEFCASE); p.carry = 1; }
    else if (want(OPT.SHOPBAG, opts.shopping ? 0.45 : 0.15)) { m |= bit(OPT.SHOPBAG); p.carry = -1; }
    p.hasPhone = has.has(OPT.PHONE) && p.carry !== -1;
    p.hasCup = has.has(OPT.CUP) && p.carry !== 1;
    if (sex === 'm' && !kid && hd.hair !== 'beanie' && rng.bool(elder ? 0.38 : 0.34)) m |= bit(OPT.BEARD);
    if (!kid && rng.bool(elder ? 0.6 : 0.2)) m |= bit(OPT.GLASSES);
    if (hd.hair === 'beanie' && rng.bool(0.5)) m |= bit(OPT.POMPOM);
    p.optBase = m;
    p.mask = -1;
    // gait
    const st = STYLE[role] || STYLE.casual;
    // every walker gets their own gait: arm swing, bounce, cadence (stride follows from speed),
    // stance width, elbow bend and posture (upright, slouched, forward-leaning)
    const posture = rng.next();
    p.style = {
      swing: (st.swing || 1) * rng.float(0.8, 1.45),
      bounce: (st.bounce || 1) * rng.float(0.65, 1.4),
      cadence: (st.cadence || 1) * rng.float(0.91, 1.09),
      slouch: (st.slouch || 0) + (posture < 0.3 ? rng.float(0.03, 0.09) : posture > 0.8 ? -0.03 : 0),
      stoop: (st.stoop || 0) + (posture > 0.55 && posture < 0.8 ? rng.float(0.02, 0.07) : 0),
      width: (st.width || 1) * rng.float(0.82, 1.2),
      armOut: (arch.top === 'puffer' ? 0.08 : arch.top === 'overcoat' ? 0.03 : 0) + rng.float(0.01, 0.09),
      elbow: rng.float(0.75, 1.35),
      stagger: rng.float(0.6, 1.4),
      // hips that sway and turn with the stride, shoulders countering, a firm or soft heel strike
      hips: (st.stoop ? 0.8 : 1) * rng.float(0.95, 1.5),
      counter: rng.float(0.95, 1.45),
      heel: rng.float(0.9, 1.25),
      lift: rng.float(0.85, 1.4),
    };
    const cr = CRUISE[role] || CRUISE.casual;
    p.cruise = rng.float(cr[0], cr[1]) * (type === 'k' ? 1 : p.scale);
    p.ar = ars[p.body];
  }

  function activate(p) {
    p.active = true;
    active.push(p);
    p.act = 'none';
    p.actNext = 'none';
    p.actW = 0;
    p.actT = 0;
    p.flinch = 0;
    p.phase = rng.next();
    p.idleT = rng.float(0, 20);
    p.turnLean = 0;
    p.stepping = 0;
    p.turning = false;
    p.accum = rng.float(0, 0.05);
    p.lookW = 0;
    p.lookYaw = 0;
    p.lookPitch = 0;
    p.leader = null;
    p.group = null;
    p.t = 0;
    p.dur = 0;
    p.nextEvent = rng.float(4, 14);
    p.slideX = p.slideZ = 0;
    p.scared = 0;
    p.speed = 0;
    p.vx = p.vz = 0;
    p.animated = false;
    p.named = null;
    p.ticket = 0;
    p.lookTarget = null;
    p.glanceT = 0;
    p.beatT = undefined;
    p.win = false;
    p.onArrive = null;
    p.slot = null;
    p.pick = null;
    p.waitedT = 0;
    p.commute = null;
    writeRowStatic(p);
  }
  function deactivate(p) {
    p.active = false;
    p.shStamp = 0;
    const i = active.indexOf(p);
    if (i >= 0) active.splice(i, 1);
    for (const q of active) if (q.leader === p) promoteFollower(q);
  }
  function freePed() {
    for (const p of peds) if (!p.active) return p;
    return null;
  }

  function pickRole(x, z) {
    const tour = SPOT_NEAR(x, z) > 1.3 ? 1.8 : 1;
    const park = inPark(x, z) ? 2.5 : 1;
    return rng.weighted(ROLE_WEIGHTS.map(([r, w]) => [r, r === 'tourist' ? w * tour : r === 'jogger' ? w * park : w]));
  }

  // ---------------------------------------------------------------- spawning
  function placeOnPath(p, path, s, dir, lat) {
    p.mode = 'path';
    p.path = path;
    p.s = clamp(s, 0.5, path.len - 0.5);
    p.dir = dir;
    p.lane = Math.abs(lat);
    p.latT = lat;
    p.lat = lat;
    pathPoint(path, p.s);
    p.x = PP.x + -PP.tz * lat;
    p.z = PP.z + PP.tx * lat;
    p.y = groundAt(p.x, p.z, PP.y);
    p.waitSignal = false;
    p.heading = headingOf(PP.tx * dir, PP.tz * dir);
  }
  function laneFor(path, dir, s) {
    const half = Math.max(0.4, path.width / 2 - 0.55);
    // park paths: anywhere across the width; sidewalks: mostly keep right, but the flows overlap
    if (path.kind === 'path') return rng.float(-1, 1) * half;
    const [lo, hi] = latLim(path, 0.55, 0.8);
    if (s == null) return clamp((rng.float(-1.08, 1.08) + dir * 0.12) * half, lo, hi);
    // over a wide building apron some walk the shop-front side, either way
    const [alo, ahi] = latLimAt(path, s, 0.55, 0.8, dir, 8);
    const e = Math.max(lo - alo, ahi - hi);
    if (e > 0.6 && rng.bool(Math.min(0.42, 0.12 + e * 0.08))) return path.roadSide > 0 ? rng.float(alo, lo) : rng.float(hi, ahi);
    // over the whole width (only a slight keep-right), so walkers never string out in one file
    return clamp((rng.float(-1.08, 1.08) + dir * 0.12) * half, alo, ahi);
  }
  /** Lateral limits on a path: `wall` off the building side, `curb` off the curb (sidewalks only:
   * nobody walks the curb edge, where the parked cars hide their legs). */
  function latLim(path, wall, curb) {
    const w = path.width / 2;
    const b = Math.max(0.15, w - wall);
    if (path.kind !== 'sidewalk') return [-b, b];
    const r = Math.max(0.15, w - curb);
    return path.roadSide > 0 ? [-b, r] : [-r, b];
  }

  function spawnWalker(path, s, dir, opts = {}) {
    const p = freePed();
    if (!p) return null;
    const role = opts.role || pickRole(path.pts[0].x, path.pts[0].z);
    cast(p, role === 'family' ? (rng.bool(0.5) ? 'casual' : 'elder') : role, { shopping: /Newbury/.test(path.road), sex: opts.sex });
    if (p.role === 'elder' && role === 'family') p.role = 'casual';
    let lat = opts.lat ?? laneFor(path, dir, s);
    if (opts.lat == null) {
      // never fall in right behind (or ahead of) someone going the same way: take the free lane
      // (fresh random lanes, not a fixed set: fixed candidates line the crowd up in files)
      let best = lat, bestGap = -1;
      for (const cand of [lat, laneFor(path, dir, s), laneFor(path, dir, s), -lat + rng.float(-0.35, 0.35)]) {
        let gap = 9;
        for (const q of active) {
          if (q.path !== path || q.dir !== dir || Math.abs(q.s - s) > 6) continue;
          gap = Math.min(gap, Math.abs(q.lat - cand) + Math.abs(q.s - s) * 0.12);
        }
        if (gap > bestGap + 0.05) {
          bestGap = gap;
          best = cand;
        }
      }
      const [clo, chi] = latLimAt(path, s, 0.42, 0.45);
      lat = clamp(best, Math.min(clo, lat), Math.max(chi, lat));
    }
    placeOnPath(p, path, s, dir, lat);
    activate(p);
    p.state = role === 'jogger' ? 'jog' : 'walk';
    if (role !== 'jogger') {
      const r = rng.next();
      if (opts.act) p.act = opts.act;
      else if (r < 0.16 && p.hasPhone) p.act = 'phone';
      else if (r < 0.32 && p.hasCup) p.act = 'coffee';
      p.actNext = p.act;
      p.actW = p.act !== 'none' ? 1 : 0;
      writeMask(p);
    }
    p.speed = p.cruise;
    // companions: couples, friends, parent + kid
    if (!opts.alone && role !== 'jogger') {
      const g = role === 'family' ? 1 : rng.next() < 0.22 ? 1 : 0;
      if (g) spawnFollower(p, role === 'family' ? 'kid' : rng.pick(['casual', 'student', p.role]), rng.bool() ? 1 : -1);
    }
    return p;
  }
  function spawnFollower(leader, role, side) {
    const q = freePed();
    if (!q) return null;
    for (let k = 0; k < 6; k++) {
      cast(q, role);
      if (q.body !== leader.body && q.head !== leader.head) break;
    }
    const [flo, fhi] = latLimAt(leader.path, leader.s, 0.3, 0.3);
    let flat = leader.lat + side * leader.dir * PAIR_GAP;
    if (flat < flo || flat > fhi) flat = leader.lat - side * leader.dir * PAIR_GAP;
    placeOnPath(q, leader.path, leader.s - leader.dir * 0.1, leader.dir, clamp(flat, flo, fhi));
    activate(q);
    q.mode = 'follow';
    q.leader = leader;
    q.side = side;
    q.state = 'walk';
    q.cruise = leader.cruise;
    q.speed = leader.speed;
    q.phase = (leader.phase + 0.35 + rng.float(0, 0.3)) % 1;
    if (rng.bool(0.35) && q.hasCup) {
      q.act = q.actNext = 'coffee';
      q.actW = 1;
      writeMask(q);
    }
    return q;
  }
  function promoteFollower(q) {
    q.leader = null;
    if (q.mode !== 'follow') return;
    const pr = projectToPaths(q.x, q.z, 12);
    if (pr) {
      q.mode = 'path';
      q.path = pr.path;
      q.s = pr.s;
      q.lat = q.latT = clamp(pr.lat, -pr.path.width / 2 + 0.3, pr.path.width / 2 - 0.3);
      pathPoint(pr.path, pr.s);
      q.dir = (PP.tx * -Math.sin(q.heading) + PP.tz * -Math.cos(q.heading)) >= 0 ? 1 : -1;
      q.state = 'walk';
    } else {
      startWander(q);
    }
  }
  function clearSpot(path, s, lat) {
    for (const ds of [0, 1.6, -1.6, 3.2, -3.2]) {
      const ss = clamp(s + ds, 0.5, path.len - 0.5);
      pathPoint(path, ss, PP2);
      const x = PP2.x + -PP2.tz * lat, z = PP2.z + PP2.tx * lat;
      if (clearance(x, z) > 0.9 && !pedNear(x, z, 1.1)) return ss;
    }
    return -1;
  }
  function pedNear(x, z, r) {
    for (const q of active) if ((q.x - x) ** 2 + (q.z - z) ** 2 < r * r) return true;
    return false;
  }
  function idleNear(x, z, r) {
    for (const q of active) if ((q.state === 'stand' || q.state === 'talk') && (q.x - x) ** 2 + (q.z - z) ** 2 < r * r) return true;
    return false;
  }
  /** 'none' becomes one of the resting stances so nobody stands with dead straight arms. */
  function idleAct(p, act) {
    if (act !== 'none') return act;
    const r = rng.next();
    if (p.role === 'elder') return r < 0.5 ? 'behind' : r < 0.75 ? 'pockets' : 'crossed';
    return r < 0.45 ? 'pockets' : r < 0.7 ? 'crossed' : r < 0.85 ? 'pockets1' : 'none';
  }
  function spawnStander(path, s, act, opts = {}) {
    if (path.kind === 'crosswalk') return null;
    s = clearSpot(path, s, -path.roadSide * (path.width / 2 - 0.5));
    if (s < 0) return null;
    const p = freePed();
    if (!p) return null;
    cast(p, opts.role || pickRole(path.pts[0].x, path.pts[0].z));
    const half = path.width / 2 - 0.45;
    const side = -path.roadSide; // building side
    // stand near the shop fronts but never inside a doorway recess; over a building apron, often
    // right at the shop window
    let lat = opts.lat, face = opts.face, win = false, wl = half;
    if (lat == null && path.kind === 'sidewalk') {
      const [alo, ahi] = latLimAt(path, s, 0, 0);
      wl = side > 0 ? ahi : -alo;
      if (wl > path.width / 2 + 1 && (opts.window || rng.bool(0.5))) {
        lat = side * (wl + 0.2 - rng.float(0, 0.2));
        face = face ?? -1;
        win = face < 0;
        p.win = win;
      } else if (opts.window) lat = side * Math.max(0, wl - 0.5);
    }
    placeOnPath(p, path, s, 1, lat ?? side * Math.max(0, Math.min(half, wl - 0.45)) * rng.float(0.1, 0.5));
    activate(p);
    p.state = 'stand';
    p.dur = opts.dur ?? rng.float(12, 40);
    p.act = p.actNext = idleAct(p, act === 'phone' && !p.hasPhone ? 'none' : act === 'coffee' && !p.hasCup ? 'none' : act);
    p.actW = 1;
    writeMask(p);
    // face the street (people-watching) or the shop windows
    pathPoint(path, p.s);
    standoff(p);
    pathPoint(path, p.s);
    face = face ?? (rng.bool(0.5) ? 1 : -1);
    const rx = -PP.tz * path.roadSide * face, rz = PP.tx * path.roadSide * face;
    // never squarely at the street (a row of idlers all facing out reads as a lineup): look up or
    // down the block at an angle
    const off = (rng.bool(0.5) ? 1 : -1) * rng.float(0.45, 1.25);
    // (at the glass: looking in, a little along the display)
    if (win) p.heading = p.faceH = headingOf(rx, rz) + off * 0.15;
    else p.heading = p.faceH = openFacing(p.x, p.z, headingOf(rx, rz) + off, face < 0 ? 1.1 : 0.8);
    // someone else idling close by: turn toward them instead of standing side by side in a row
    let mate = null, md = 3.2;
    neighbors(p, (q) => {
      if (q === p || q.state !== 'stand' || q.mode === 'free') return;
      const d = Math.hypot(q.x - p.x, q.z - p.z);
      if (d < md && d > 0.6) {
        md = d;
        mate = q;
      }
    });
    if (mate && !mate.group) {
      p.heading = p.faceH = headingOf(mate.x - p.x, mate.z - p.z);
      mate.faceH = headingOf(p.x - mate.x, p.z - mate.z);
      p.act = p.actNext = 'talk';
      mate.act = mate.actNext = 'listen';
      p.talkSeed = mate.talkSeed = p.id * 3 + 1;
      writeMask(p);
      writeMask(mate);
    }
    p.speed = 0;
    return p;
  }
  function spawnTalkGroup(path, s, n) {
    if (path.kind === 'crosswalk') return [];
    s = clearSpot(path, s, -path.roadSide * (path.width / 2 - 0.5) * 0.45);
    if (s < 0) return [];
    const half = path.width / 2 - 0.5;
    const side = -path.roadSide;
    pathPoint(path, s);
    const cl = side * half * 0.45;
    const cx = PP.x + -PP.tz * cl, cz = PP.z + PP.tx * cl;
    if (pedNear(cx, cz, 2.2) || clearance(cx, cz) < 1.2) return [];
    const members = [];
    const a0 = rng.float(0, TAU);
    const group = { cx, cz, speaker: 0, swap: rng.float(2, 5), members };
    for (let k = 0; k < n; k++) {
      const p = freePed();
      if (!p) break;
      cast(p, k === 0 ? pickRole(cx, cz) : rng.pick(['casual', 'student', 'business', 'tourist']));
      const a = a0 + (k / n) * TAU + rng.float(-0.25, 0.25);
      const r = n === 2 ? 0.5 : n === 3 ? 0.66 : 0.78;
      p.mode = 'fixed';
      p.path = path;
      p.s = s;
      p.dir = 1;
      p.x = cx + Math.sin(a) * r;
      p.z = cz + Math.cos(a) * r;
      p.y = path.y;
      p.heading = p.faceH = headingOf(cx - p.x, cz - p.z);
      activate(p);
      p.state = 'talk';
      p.group = group;
      p.dur = rng.float(40, 120);
      p.act = p.actNext = k === 0 ? 'talk' : 'listen';
      p.actW = 1;
      p.talkSeed = rng.float(0, 10);
      if (p.hasCup && rng.bool(0.3)) p.cup = true;
      standoff(p, 0.4);
      p.heading = p.faceH = headingOf(cx - p.x, cz - p.z);
      members.push(p);
    }
    return members;
  }
  function startWander(p) {
    p.mode = 'free';
    p.state = p.role === 'jogger' ? 'jog' : 'walk';
    pickWaypoint(p);
  }
  /** True when a straight walk from (x0, z0) to (x1, z1) crosses no wall, fence or water. */
  function lineClear(x0, z0, x1, z1) {
    const L = Math.hypot(x1 - x0, z1 - z0), n = Math.ceil(L / 1.2);
    for (let i = 1; i <= n; i++) {
      const t = i / n, x = x0 + (x1 - x0) * t, z = z0 + (z1 - z0) * t;
      if (!isWalkable(x, z) || (t * L > 1 && clearance(x, z) < 0.3)) return false;
    }
    return true;
  }
  function pickWaypoint(p) {
    const k = inPark(p.x, p.z);
    p.wBest = Infinity;
    p.wStuck = 0;
    if (k && !p.named && p.role !== 'jogger') {
      // off a lawn: make for the nearest path, then walk on along it
      const pr = projectToPaths(p.x, p.z, 40);
      if (pr && pr.path.kind !== 'crosswalk') {
        const [lo, hi] = latLimAt(pr.path, pr.s, 0.4, 0.5);
        if (pr.lat > lo - 0.6 && pr.lat < hi + 0.6) {
          pathPoint(pr.path, pr.s);
          p.mode = 'path';
          p.path = pr.path;
          p.s = clamp(pr.s, 0.5, pr.path.len - 0.5);
          p.lat = p.latT = clamp(pr.lat, lo, hi);
          p.dir = PP.tx * -Math.sin(p.heading) + PP.tz * -Math.cos(p.heading) >= 0 ? 1 : -1;
          p.waitSignal = false;
          return;
        }
        pathPoint(pr.path, pr.s);
        p.wx = PP.x + -PP.tz * clamp(pr.lat, lo, hi);
        p.wz = PP.z + PP.tx * clamp(pr.lat, lo, hi);
        return;
      }
    }
    for (let i = 0; i < 12; i++) {
      const a = rng.float(0, TAU), r = rng.float(10, 45);
      const x = p.x + Math.sin(a) * r, z = p.z + Math.cos(a) * r;
      if ((k ? pointInPoly(x, z, k.p.poly) : true) && isWalkable(x, z) && !nearHighway(x, z) && clearance(x, z) > 1.0 && (i > 8 || lineClear(p.x, p.z, x, z))) {
        p.wx = x;
        p.wz = z;
        return;
      }
    }
    p.wx = p.x + rng.float(-5, 5);
    p.wz = p.z + rng.float(-5, 5);
  }
  function spawnParkWalker(x, z, role) {
    // on the park's path network, not across the grass (a lawn walker reads as spawn noise)
    const pr = projectToPaths(x, z, 30);
    if (pr && pr.path.kind !== 'crosswalk') {
      pathPoint(pr.path, pr.s);
      const [lo, hi] = latLimAt(pr.path, pr.s, 0.4, 0.5);
      const w = spawnWalker(pr.path, pr.s, rng.bool() ? 1 : -1, { role: role || pickRole(x, z), lat: rng.float(lo, hi), alone: role === 'jogger' });
      if (w && !inCamNear(w.x, w.z, 5, 0.9, 3.2) && !haloGap(w.x, w.z)) return w;
      if (w) deactivate(w);
      return null;
    }
    const p = freePed();
    if (!p) return null;
    cast(p, role || pickRole(x, z));
    p.x = x;
    p.z = z;
    p.y = groundAt(x, z);
    p.heading = rng.float(-Math.PI, Math.PI);
    activate(p);
    startWander(p);
    if (p.role !== 'jogger') {
      const r = rng.next();
      p.act = p.actNext = r < 0.15 && p.hasPhone ? 'phone' : r < 0.3 && p.hasCup ? 'coffee' : 'none';
      p.actW = p.act !== 'none' ? 1 : 0;
      writeMask(p);
    }
    p.speed = p.cruise;
    if (p.role !== 'jogger' && rng.bool(0.25)) {
      const q = freePed();
      if (q) {
        cast(q, p.role === 'family' ? 'kid' : rng.pick(['casual', 'student', 'tourist']));
        q.x = x + PAIR_GAP;
        q.z = z;
        q.y = p.y;
        q.heading = p.heading;
        activate(q);
        q.mode = 'follow';
        q.leader = p;
        q.side = 1;
        q.state = 'walk';
        q.cruise = p.cruise;
      }
    }
    return p;
  }
  /** One or two people sitting on the grass (knees up, leaning back), chatting or on the phone. */
  function spawnLawnSitters(x, z) {
    const n = rng.bool(0.55) ? 2 : 1;
    const h0 = rng.float(-Math.PI, Math.PI);
    const out = [];
    // most bring a blanket: it lies under the pair (or the one), along the first sitter's facing
    const blanket = rng.bool(0.7) ? { x: x + (n === 2 ? Math.sin(h0 + 1.2) * 0.42 : -Math.sin(h0) * 0.22), z: z + (n === 2 ? Math.cos(h0 + 1.2) * 0.42 : -Math.cos(h0) * 0.22), y: groundAt(x, z), rot: h0 + (n === 2 ? 1.2 : 0), w: n === 2 ? 1.45 : 1.2, l: n === 2 ? 1.85 : 1.4, hex: rng.pick(BLANKETS), frame: -1 } : null;
    for (let k = 0; k < n; k++) {
      const a = h0 + (k ? 2.2 : 0);
      const sx = x + (k ? Math.sin(h0 + 1.2) * 0.85 : 0), sz = z + (k ? Math.cos(h0 + 1.2) * 0.85 : 0);
      if (!isWalkable(sx, sz) || clearance(sx, sz) < 0.9) continue;
      const slot = { x: sx, z: sz, y: groundAt(sx, sz) + (blanket ? 0.012 : 0), rot: a, seatH: 0.03, depth: 0, along: 0, reach: 0.44, taken: null, partner: null, busy: false, lawn: true, blanket };
      const p = spawnSitter(slot);
      if (!p) break;
      if (p.act !== 'phone' && p.act !== 'coffee') { p.act = p.actNext = 'none'; writeMask(p); }
      out.push(p);
    }
    if (out.length === 2) {
      // face each other a little and talk
      const [a, b] = out;
      a.heading = a.faceH = headingOf(b.x - a.x, b.z - a.z) * 0.6 + a.heading * 0.4;
      b.heading = b.faceH = headingOf(a.x - b.x, a.z - b.z) * 0.6 + b.heading * 0.4;
      a.act = a.actNext = 'talk';
      b.act = b.actNext = 'listen';
      a.talkSeed = b.talkSeed = a.id * 3 + 1;
      writeMask(a);
      writeMask(b);
    }
    return out;
  }
  /** A conversation circle standing on the lawn: inward facing, speakers take turns. */
  function spawnLawnGroup(cx, cz, n) {
    const members = [];
    const a0 = rng.float(0, TAU);
    const group = { cx, cz, speaker: 0, swap: rng.float(2, 5), members };
    for (let k = 0; k < n; k++) {
      const a = a0 + (k / n) * TAU + rng.float(-0.2, 0.2);
      const r = n === 2 ? 0.5 : n === 3 ? 0.66 : 0.78;
      const x = cx + Math.sin(a) * r, z = cz + Math.cos(a) * r;
      if (!isWalkable(x, z) || clearance(x, z) < 0.6) continue;
      const p = freePed();
      if (!p) break;
      cast(p, k === 0 ? pickRole(cx, cz) : rng.pick(['casual', 'student', 'tourist', 'casual']));
      p.mode = 'fixed';
      p.x = x;
      p.z = z;
      p.y = groundAt(x, z);
      p.heading = p.faceH = headingOf(cx - x, cz - z) + rng.float(-0.15, 0.15);
      activate(p);
      p.state = 'talk';
      p.group = group;
      p.dur = rng.float(60, 160);
      p.act = p.actNext = k === 0 ? 'talk' : 'listen';
      p.actW = 1;
      p.talkSeed = rng.float(0, 10);
      writeMask(p);
      members.push(p);
    }
    return members;
  }
  function spawnSitter(slot, caster = null) {
    const p = freePed();
    if (!p) return null;
    if (caster) caster(p);
    else cast(p, rng.pick(slot.cafe ? ['casual', 'casual', 'student', 'tourist', 'business', 'elder'] : ['elder', 'casual', 'student', 'tourist', 'business']));
    const b = slot.bench || slot;
    const rot = b.rot ?? 0;
    const fx = -Math.sin(rot), fz = -Math.cos(rot); // the way the seat faces (model local -z)
    const rx = Math.cos(rot), rz = -Math.sin(rot);
    const depth = slot.depth ?? 0.08;
    const along = slot.along ?? 0;
    p.x = b.x + fx * depth + rx * along;
    p.z = b.z + fz * depth + rz * along;
    p.y = b.y ?? groundAt(b.x, b.z);
    p.heading = p.faceH = headingOf(fx, fz);
    p.mode = 'fixed';
    activate(p);
    p.state = 'sit';
    p.seatH = slot.seatH ?? 0.47;
    p.reach = slot.reach ?? 0.36;
    p.slot = slot;
    slot.taken = p;
    if (slot.cafe) {
      // café patrons: chat with whoever sits across the table, otherwise sip a coffee or scroll
      const mate = slot.partner && slot.partner.taken;
      if (mate && mate.active && mate.slot === slot.partner) {
        p.act = p.actNext = 'talk';
        p.talkSeed = mate.talkSeed = p.id * 7 + 3;
        if (mate.act !== 'coffee') { mate.act = mate.actNext = 'listen'; writeMask(mate); }
      } else {
        p.act = p.actNext = p.hasCup && rng.bool(0.6) ? 'coffee' : p.hasPhone && rng.bool(0.7) ? 'phone' : p.hasCup ? 'coffee' : 'none';
      }
      p.dur = rng.float(120, 400);
    } else {
      // bench: chat with the neighbor, feed the pigeons, read the phone or sip a coffee
      const mate = slot.partner && slot.partner.taken;
      const r = rng.next();
      if (mate && mate.active && mate.slot === slot.partner) {
        p.act = p.actNext = 'talk';
        p.talkSeed = mate.talkSeed = p.id * 5 + 1;
        if (mate.act !== 'coffee' && mate.act !== 'feed') { mate.act = mate.actNext = 'listen'; writeMask(mate); }
        // turn a little toward each other
        p.heading = p.faceH = headingOf(fx, fz) + (slot.along > 0 ? 0.25 : -0.25);
        mate.heading = mate.faceH = headingOf(fx, fz) + (slot.along > 0 ? -0.25 : 0.25);
      } else if (r < (p.role === 'elder' ? 0.45 : 0.18)) p.act = p.actNext = 'feed';
      else if (r < 0.6 && p.hasPhone) p.act = p.actNext = 'phone';
      else if (r < 0.75 && p.hasCup) p.act = p.actNext = 'coffee';
      else p.act = p.actNext = 'none';
      p.dur = rng.float(60, 240);
    }
    p.actW = 1;
    writeMask(p);
    return p;
  }

  // ---------------------------------------------------------------- population management
  let cand = null;
  let lastCand = [Infinity, Infinity];
  const SPAWN_R = 50;
  function refreshCandidates(fx, fz, R) {
    const segs = [];
    let total = 0;
    const ix0 = Math.floor((fx - R) / CELL), ix1 = Math.floor((fx + R) / CELL);
    const iz0 = Math.floor((fz - R) / CELL), iz1 = Math.floor((fz + R) / CELL);
    const seen = new Set();
    for (let ix = ix0; ix <= ix1; ix++) {
      for (let iz = iz0; iz <= iz1; iz++) {
        const arr = segHash.get(ckey(ix, iz));
        if (!arr) continue;
        for (let k = 0; k < arr.length; k += 2) {
          const key = arr[k] * 4096 + arr[k + 1];
          if (seen.has(key)) continue;
          seen.add(key);
          const p = paths[arr[k]], i = arr[k + 1];
          const a = p.pts[i - 1], b = p.pts[i];
          const c = closestOnSeg(fx, fz, a, b);
          if (c.d > R) continue;
          // clip the segment to the circle approximately: weight by in-circle length
          const L = p.cum[i] - p.cum[i - 1];
          const inLen = Math.min(L, 2 * Math.sqrt(Math.max(0, R * R - c.d * c.d)));
          const mx = (a.x + b.x) / 2, mz = (a.z + b.z) / 2;
          if (nearHighway(mx, mz, p.y)) continue;
          const d = world.districtAt ? world.districtAt(mx, mz) : null;
          // favor the blocks right around the player so the street reads busy where it is seen
          const w = inLen * p.w * SPOT_NEAR(mx, mz) * (d ? DISTRICT_DENSITY[d.id] ?? 1 : 1) * (p.width / 3.5) * (1.7 - c.d / R);
          segs.push({ p, i, w });
          total += w;
        }
      }
    }
    // parks: sample a grid inside the circle
    const parkPts = [];
    let parkW = 0;
    for (let x = fx - R; x <= fx + R; x += 8) {
      for (let z = fz - R; z <= fz + R; z += 8) {
        if ((x - fx) ** 2 + (z - fz) ** 2 > R * R) continue;
        const k = inPark(x, z);
        if (!k) continue;
        if (projectToPaths(x, z, 3) || nearHighway(x, z)) continue;
        parkPts.push(x, z);
        parkW += 64 * k.dens * 0.35;
      }
    }
    // benches (only those actually standing in the world): two seats each
    const seats = [];
    for (const b of world.slots?.bench || []) if (b.placed && (b.x - fx) ** 2 + (b.z - fz) ** 2 < R * R) seats.push(...seatsOf(b));
    cand = { fx, fz, R, segs, total, parkPts, parkW, chairs: cafeChairsNear(fx, fz, R).concat(seats) };
  }

  // ---------------------------------------------------------------- café patrons
  // Café chairs come from the street-prop layer (each placed facing its table). Every chair gets a
  // persistent slot so occupancy survives candidate refreshes, and whether a chair is in use is a
  // stable hash of its position, so the same tables are busy every time the player walks past.
  const chairSlots = [];
  function cafeChairsNear(fx, fz, R) {
    const L = ctx.props?.layers?.cafeChair;
    const out = [];
    if (!L || !L.pos) return out;
    for (let i = 0; i < L.count; i++) {
      const x = L.pos[i * 3], z = L.pos[i * 3 + 2];
      if ((x - fx) ** 2 + (z - fz) ** 2 > R * R) continue;
      let s = chairSlots[i];
      if (!s) {
        const e = L.mats, o = i * 16;
        // chair local -z faces its table; the sitter convention wants the facing as (sin rot, cos rot)
        const rot = Math.atan2(e[o + 8], e[o]);
        s = chairSlots[i] = {
          x, y: L.pos[i * 3 + 1], z, rot, seatH: 0.485, depth: 0.08, along: 0, reach: 0.27,
          cafe: L, id: i, taken: null, partner: null, busy: hash2(Math.round(x * 4), Math.round(z * 4), 41) < 0.62,
        };
      }
      out.push(s);
    }
    for (const s of out) {
      if (s.partner) continue;
      for (const q of out) if (q !== s && (q.x - s.x) ** 2 + (q.z - s.z) ** 2 < 1.6 * 1.6) {
        s.partner = q;
        q.partner = s;
        // tables are mostly shared: a busy chair usually has company across the table
        if (s.busy !== q.busy && hash2(Math.round(s.x * 4), Math.round(s.z * 4), 77) < 0.7) s.busy = q.busy = true;
        break;
      }
    }
    return out;
  }
  const benchSeats = new Map();
  function seatsOf(b) {
    let s = benchSeats.get(b);
    if (!s) {
      const hs = hash2(Math.round(b.x * 4), Math.round(b.z * 4), 53);
      const rot = b.rot ?? 0;
      s = [-0.42, 0.42].map((along) => ({
        bench: b, along, seatH: b.seatH ?? 0.47, depth: 0.08, reach: 0.36, taken: null, partner: null, busy: false,
        x: b.x + Math.cos(rot) * along, z: b.z - Math.sin(rot) * along,
      }));
      s[0].busy = hs < 0.6;
      s[1].busy = hs < 0.22 || (hs > 0.6 && hs < 0.74);
      s[0].partner = s[1];
      s[1].partner = s[0];
      benchSeats.set(b, s);
    }
    return s;
  }
  // gameplay-requested sitters (mission patrons), by ticket id
  const ticketed = new Map();
  let nextTicket = 1;
  function seatHeld(x, z, r) {
    for (const p of active) if (p.state === 'sit' && (p.x - x) ** 2 + (p.z - z) ** 2 < r * r) return true;
    return false;
  }
  const seatKnocked = (s) => (s.cafe ? !!s.cafe.hidden[s.id] : s.bench ? !s.bench.placed : false);
  const seated = (s) => s.taken && s.taken.active && s.taken.slot === s;
  /** Seat patrons on the busy chairs near the focus. viewSafe: skip chairs the camera can see up close. */
  function fillCafes(fx, fz, viewSafe) {
    if (!cand?.chairs) return;
    for (const s of cand.chairs) {
      if (!s.busy || seated(s) || seatKnocked(s) || active.length >= POOL - 4) continue;
      if (ticketed.size && seatHeld(s.x, s.z, 0.4)) continue;
      const d = Math.hypot(s.x - fx, s.z - fz);
      if (d > 44) continue;
      if (viewSafe && d < 32 && inView(s.x, s.z, 80)) continue;
      if (inCamNear(s.x, s.z) || haloGap(s.x, s.z)) continue;
      spawnSitter(s);
    }
  }
  // ---------------------------------------------------------------- State House stair and lawn
  // People sit on the granite stair, on the lawn embankment beside it and stand at its foot and on
  // the terrace whenever the focus is nearby. The numbers mirror world/landmarks/statehouse.js:
  // 14 treads from the Beacon St sidewalk up to the 3 m terrace, 13 m wide, facing the Common (+z).
  const SHL = LANDMARKS.find((l) => l.id === 'statehouse' && !l.rot);
  let shGen = 0, shStamps = [];
  function fillStateHouse(fx, fz) {
    if (!SHL) return;
    const ox = SHL.pos.x, oz = SHL.pos.z;
    if (Math.hypot(fx - ox, fz - (oz + 24)) > 150) {
      for (const [q, st] of shStamps) if (q.active && q.shStamp === st) deactivate(q);
      shStamps = [];
      return;
    }
    if (shStamps.some(([q, st]) => q.active && q.shStamp === st) || active.length > POOL - 14) return;
    shStamps = [];
    const r2 = new RNG(hashString('statehouse-stair'));
    const ZT = 17.4, ZF = 23.4, N = 14, run = 6.6 / N, rise = 2.85 / N;
    const front = (i) => oz + ZT + (N - i) * run; // front edge of tread i (0 = lowest)
    const top = (i) => 0.15 + rise * (i + 1);
    const lawnY = (z) => 2.95 + (0.75 - 2.95) * clamp((z - oz - (ZT - 0.3)) / (ZF - ZT + 0.3), 0, 1);
    const keep = (p) => {
      if (!p) return;
      p.shStamp = ++shGen;
      shStamps.push([p, p.shStamp]);
    };
    const roles = ['tourist', 'student', 'tourist', 'casual', 'elder'];
    const sit = (x, z, y, seatH) => {
      if (inCamNear(x, z)) return null;
      const slot = { x, z, y, rot: Math.PI, seatH, depth: 0, along: 0, reach: 0.3, taken: null, partner: null, busy: false, step: true };
      const p = spawnSitter(slot, (q) => cast(q, r2.pick(roles)));
      if (p) keep(p);
      return p;
    };
    // on the stair: feet on the tread below, seat on the tread's front edge
    for (const [i, dx] of [[2, -4.6], [2, -3.9], [5, 3.2], [8, -1.6], [11, 4.4]]) sit(ox + dx + r2.float(-0.15, 0.15), front(i), top(i - 1), rise + 0.02);
    // on the lawn embankment: knees up, feet planted down the slope
    for (const dx of [-14.5, -13.7, 11.5, 22]) {
      const z = oz + r2.float(20.6, 21.8);
      sit(ox + dx, z, lawnY(z + 0.3), lawnY(z - 0.13) - lawnY(z + 0.3) + 0.02);
    }
    const stand = (x, z, y, h, act) => {
      if (inCamNear(x, z) || haloGap(x, z)) return null;
      const p = freePed();
      if (!p) return null;
      cast(p, r2.pick(roles));
      p.mode = 'fixed';
      p.x = x;
      p.z = z;
      p.y = y;
      p.heading = p.faceH = h;
      activate(p);
      p.state = 'stand';
      p.dur = 1e9;
      p.act = p.actNext = act;
      p.actW = act === 'none' ? 0 : 1;
      p.talkSeed = r2.float(0, 10);
      writeMask(p);
      keep(p);
      return p;
    };
    // a tourist photographing the facade from the sidewalk, a pair chatting on the terrace
    stand(ox + 5.2, oz + 26.2, groundAt(ox + 5.2, oz + 26.2), 0.12, 'photo');
    const a = stand(ox - 3.3, oz + 15.4, 3.0, -Math.PI / 2 + 0.25, 'talk');
    const b = stand(ox - 2.5, oz + 15.6, 3.0, Math.PI / 2 + 0.25, 'listen');
    if (a && b) a.talkSeed = b.talkSeed;
  }
  // ---------------------------------------------------------------- T headhouse commuters
  // People come up the stairs of the Park Street / Boylston headhouses and set off along the
  // sidewalk; others turn off the sidewalk, walk in at the door and go down. The flight drops from
  // just inside the door (the street side, local -z) toward the back wall; once below the floor the
  // ground hides them. u: meters along the flight from its top step (negative: out toward the door).
  let heads = null;
  const HH_TOP = 2.45, HH_MOUTH = -1.65, HH_BOTTOM = 3.4;
  function headhouses() {
    if (heads && heads.length) return heads;
    const L = ctx.props?.layers?.headhouse;
    heads = [];
    if (!L || !L.pos || !L.count) return heads;
    for (let i = 0; i < L.count; i++) {
      const e = L.mats, o = i * 16;
      const fl = Math.hypot(e[o + 8], e[o + 10]) || 1, rl = Math.hypot(e[o], e[o + 2]) || 1;
      heads.push({ x: L.pos[i * 3], y: L.pos[i * 3 + 1], z: L.pos[i * 3 + 2], fx: -e[o + 8] / fl, fz: -e[o + 10] / fl, rx: e[o] / rl, rz: e[o + 2] / rl, t: rng.float(0, 2) });
    }
    return heads;
  }
  function flightY(h, u) {
    return u < 0 ? h.y + 0.155 * smooth(-0.95, -0.6, u) : h.y + 0.155 - u * (0.17 / 0.3);
  }
  function spawnCommuter(h, ph, u) {
    const p = freePed();
    if (!p) return null;
    cast(p, rng.pick(['business', 'student', 'casual', 'business', 'tourist', 'casual']));
    const lx = rng.float(-0.45, 0.45), dist = HH_TOP - u;
    p.x = h.x + h.fx * dist + h.rx * lx;
    p.z = h.z + h.fz * dist + h.rz * lx;
    p.y = flightY(h, u);
    p.heading = ph === 1 ? headingOf(-h.fx, -h.fz) : headingOf(h.fx, h.fz);
    activate(p);
    p.mode = 'commute';
    p.state = 'walk';
    p.commute = { h, ph, u, lx, t: 0, wx: 0, wz: 0 };
    commuteTarget(p);
    if (ph === 3) {
      p.x = h.x + h.fx * (HH_TOP - HH_MOUTH + 0.6) + h.rx * lx;
      p.z = h.z + h.fz * (HH_TOP - HH_MOUTH + 0.6) + h.rz * lx;
      p.y = groundAt(p.x, p.z);
    }
    p.speed = p.cruise * 0.7;
    if (p.hasPhone && rng.bool(0.25)) {
      p.act = p.actNext = 'phone';
      p.actW = 1;
    }
    writeMask(p);
    return p;
  }
  /** Where someone coming out of the station joins the sidewalk (spread up and down the block). */
  function commuteTarget(p) {
    const c = p.commute, h = c.h, k = HH_TOP - HH_MOUTH + 1.5;
    const mx = h.x + h.fx * k, mz = h.z + h.fz * k;
    const pr = projectToPaths(mx, mz, 12);
    if (pr) {
      pathPoint(pr.path, clamp(pr.s + rng.float(-3, 3), 0.5, pr.path.len - 0.5), PP2);
      c.wx = PP2.x;
      c.wz = PP2.z;
    } else {
      c.wx = mx + h.fx * 2;
      c.wz = mz + h.fz * 2;
    }
  }
  function commute(p, dt, pl) {
    const c = p.commute, h = c.h;
    if (c.ph === 0 || c.ph === 3) {
      const mk = HH_TOP - HH_MOUTH;
      const tx = c.ph === 0 ? h.x + h.fx * mk + h.rx * c.lx : c.wx, tz = c.ph === 0 ? h.z + h.fz * mk + h.rz * c.lx : c.wz;
      const d = steerFree(p, dt, pl, tx, tz, p.cruise);
      c.t += dt;
      if (c.ph === 0 && (d < 0.9 || c.t > 25)) {
        c.ph = 1;
        c.u = HH_MOUTH;
      } else if (c.ph === 3 && (d < 0.8 || c.t > 25)) {
        p.commute = null;
        promoteToWalker(p);
      }
      return;
    }
    // on the flight: 1 going down, 2 coming up
    const down = c.ph === 1, v = c.u < 0 ? p.cruise * 0.9 : 0.55;
    c.u += (down ? 1 : -1) * v * dt;
    const dist = HH_TOP - c.u;
    const tx = h.x + h.fx * dist + h.rx * c.lx, tz = h.z + h.fz * dist + h.rz * c.lx;
    const k = Math.min(1, dt * 6);
    moveTo(p, p.x + (tx - p.x) * k, p.z + (tz - p.z) * k, dt);
    p.y = flightY(h, c.u);
    p.speed = v;
    if (down && c.u > HH_BOTTOM) deactivate(p);
    else if (!down && c.u < HH_MOUTH) {
      c.ph = 3;
      c.t = 0;
    }
  }
  /** Keep a trickle of commuters at the station entrances near the focus. */
  function fillHeadhouses(fx, fz, boot) {
    for (const h of headhouses()) {
      if (Math.hypot(h.x - fx, h.z - fz) > (boot ? 70 : 85)) continue;
      if (boot) {
        spawnCommuter(h, 2, rng.float(1.6, 2.4));
        spawnCommuter(h, 2, rng.float(-0.4, 0.6));
        spawnCommuter(h, 1, rng.float(-1.2, -0.2));
        spawnCommuter(h, 3, 0);
        h.t = rng.float(2, 4);
        continue;
      }
      if ((h.t -= 0.3) > 0) continue;
      h.t = rng.float(2.5, 6.5);
      let n = 0;
      for (const q of active) if (q.commute && q.commute.h === h) n++;
      if (n >= 4 || active.length > POOL - 8) continue;
      if (rng.bool(0.55)) {
        spawnCommuter(h, 2, HH_BOTTOM - 0.1); // still below the floor: they come up into view
        continue;
      }
      // someone walking past turns in to take the train
      const mk = HH_TOP - HH_MOUTH, mx = h.x + h.fx * mk, mz = h.z + h.fz * mk;
      for (const q of active) {
        if (q.mode !== 'path' || q.state !== 'walk' || q.named || q.leader || q.group || hasFollowers(q)) continue;
        const d = Math.hypot(q.x - mx, q.z - mz);
        if (d < 5 || d > 22) continue;
        q.mode = 'commute';
        q.commute = { h, ph: 0, u: 0, lx: rng.float(-0.45, 0.45), t: 0, wx: 0, wz: 0 };
        break;
      }
    }
  }
  function cafeCount() {
    let n = 0;
    for (const p of active) if (p.slot && (p.slot.cafe || p.slot.bench)) n++;
    return n;
  }
  function targetCount() {
    const n = Math.min(POOL - 24, Math.round((quality().pedestrianCount ?? 60) * 1.3));
    if (!cand) return n;
    return Math.round(n * clamp((cand.total + cand.parkW) / 270, 0.45, 1));
  }
  const _fr = new THREE.Frustum(), _m4 = new THREE.Matrix4(), _sph = new THREE.Sphere();
  const _vis = [];
  const CROWD_TRIS = 300000; // the crowd's share of a frame's triangles (main pass)
  function spawnOne(fx, fz, rMin, rMax, avoidView) {
    if (!cand) return false;
    const tw = cand.total + cand.parkW;
    if (tw <= 0) return false;
    for (let tries = 0; tries < 10; tries++) {
      let r = rng.next() * tw;
      if (r >= cand.total) {
        const n = cand.parkPts.length / 2;
        const k = rng.int(0, n - 1);
        const x = cand.parkPts[k * 2] + rng.float(-4, 4), z = cand.parkPts[k * 2 + 1] + rng.float(-4, 4);
        const d = Math.hypot(x - fx, z - fz);
        // (never right against a fence or hedge: a walker there wanders along it, pinned)
        if (d < rMin || d > rMax || !isWalkable(x, z) || !inPark(x, z) || nearHighway(x, z) || inCamNear(x, z, 5, 0.9, 3.2) || haloGap(x, z) || pedNear(x, z, 2.4) || clearance(x, z) < 1.4) continue;
        if (avoidView ? inView(x, z, 70) : inFrameEdge(x, z)) continue;
        const u = rng.next();
        // people on the move, and on the lawns sitters and small chatting groups
        if (u < 0.15) spawnLawnSitters(x, z);
        else if (u < 0.26) spawnLawnGroup(x, z, rng.weighted([[2, 0.45], [3, 0.4], [4, 0.15]]));
        else if (u < 0.36) {
          const j = spawnParkWalker(x, z, 'jogger');
          if (j) j.cruise = j.speed = rng.float(2.6, 3.4);
        } else spawnParkWalker(x, z);
        return true;
      }
      let seg = null;
      for (const sg of cand.segs) if ((r -= sg.w) <= 0) { seg = sg; break; }
      if (!seg) seg = cand.segs[cand.segs.length - 1];
      const p = seg.p;
      const s = p.cum[seg.i - 1] + rng.next() * (p.cum[seg.i] - p.cum[seg.i - 1]);
      pathPoint(p, s);
      const d = Math.hypot(PP.x - fx, PP.z - fz);
      // (well clear of the lens: walkers placed nearer walk into the frame edge within a second)
      if (d < rMin || d > rMax || nearHighway(PP.x, PP.z, p.y) || inCamNear(PP.x, PP.z, 5, 0.9, 3.2) || haloGap(PP.x, PP.z) || pedNear(PP.x, PP.z, 1.7)) continue;
      if (avoidView ? inView(PP.x, PP.z, 66) : edgeOnPath(p, s)) continue;
      // idlers keep apart: one group or lingerer per stretch of sidewalk, never a knot of them
      // (walkers only need a step of room: they spread out on their own once moving)
      let u = rng.next();
      if (u < 0.14 && (idleNear(PP.x, PP.z, 7) || pedNear(PP.x, PP.z, 2.8))) u = 1;
      if (u < 0.1) spawnTalkGroup(p, s, rng.weighted([[2, 0.55], [3, 0.35], [4, 0.1]]));
      else if (u < 0.14) spawnStander(p, s, rng.pick(['phone', 'coffee', 'coffee', 'none', 'none', 'photo']));
      else spawnWalker(p, s, rng.bool() ? 1 : -1);
      return true;
    }
    return false;
  }
  function inView(x, z, maxD) {
    const c = camera.position;
    const d = Math.hypot(x - c.x, z - c.z);
    if (d > maxD) return false;
    _sph.center.set(x, 1, z);
    _sph.radius = 1.5;
    return _fr.intersectsSphere(_sph);
  }
  function updateFrustum() {
    camera.updateMatrixWorld();
    _m4.multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse);
    _fr.setFromProjectionMatrix(_m4);
  }

  function focusXZ() {
    const f = ctx.focus || ctx.player?.position || camera.position;
    // a low camera: center the population a little ahead along the view, so the same number of
    // people fills the street in frame instead of the blocks behind it
    camera.getWorldDirection(_fdir);
    const l = Math.hypot(_fdir.x, _fdir.z);
    if (l > 0.3 && camera.position.y - groundAt(camera.position.x, camera.position.z, camera.position.y) < 6) return [f.x + (_fdir.x / l) * 12, f.z + (_fdir.z / l) * 12];
    return [f.x, f.z];
  }
  const _fdir = new THREE.Vector3();

  function respawn(seed, cx, cz, camHint = null) {
    for (const p of [...active]) if (!p.named) deactivate(p);
    for (const arr of benchSeats.values()) for (const s of arr) s.taken = null;
    rng = new RNG(seed ?? 1);
    const [fx, fz] = cx != null ? [cx, cz] : focusXZ();
    lastCand = [fx, fz];
    refreshCandidates(fx, fz, SPAWN_R);
    updateFrustum();
    updateCam(ctx.player && ctx.player.object?.visible !== false ? ctx.player : null);
    if (camHint) {
      CAM.x = camHint.x;
      CAM.z = camHint.z;
      CAM.fx = camHint.fx;
      CAM.fz = camHint.fz;
      CAM.on = camHint.on;
      CAM.tanH = Math.tan((camHint.fov * Math.PI) / 360) * (camera.aspect || 1.78);
    }
    fillCafes(fx, fz, false);
    fillHeadhouses(fx, fz, true);
    const n = targetCount() + cafeCount();
    let guard = 0;
    while (active.length < n && guard++ < n * 3) spawnOne(fx, fz, 2.5, SPAWN_R, false);
    fillLawns(fx, fz);
  }
  /** Lawns near the focus get their picnickers and chatting circles up front (the population pass
   *  only adds people far out, and a sparse sprinkle of walkers leaves a big lawn reading empty):
   *  a few clusters well apart, on open grass, mostly where the camera looks. */
  function fillLawns(fx, fz) {
    if (!cand || !cand.parkPts.length) return;
    const pts = [];
    for (let k = 0; k < cand.parkPts.length; k += 2) {
      const x = cand.parkPts[k] + rng.float(-3, 3), z = cand.parkPts[k + 1] + rng.float(-3, 3);
      const d = Math.hypot(x - fx, z - fz);
      if (d > 42) continue;
      const park = inPark(x, z);
      if (!park || park.dens < 0.08 || !isWalkable(x, z) || clearance(x, z) < 2.6 || inCamNear(x, z, 7, 1.2, 9) || inFrameEdge(x, z)) continue;
      let w = rng.next() * (1.2 - d / 42);
      if (CAM.fx != null) {
        const df = (x - CAM.x) * CAM.fx + (z - CAM.z) * CAM.fz;
        if (df > 8 && df < 45) w += 0.6;
      }
      pts.push([w, x, z]);
    }
    pts.sort((a, b) => b[0] - a[0]);
    const placed = [];
    const want = Math.min(7, Math.round(pts.length * 0.12) + 2);
    for (const [, x, z] of pts) {
      if (placed.length >= want) break;
      if (placed.some(([qx, qz]) => Math.hypot(qx - x, qz - z) < 9) || pedNear(x, z, 4)) continue;
      placed.push([x, z]);
      const u = rng.next();
      if (u < 0.5) spawnLawnSitters(x, z);
      else if (u < 0.85) spawnLawnGroup(x, z, rng.weighted([[2, 0.4], [3, 0.4], [4, 0.2]]));
      else spawnParkWalker(x, z);
    }
  }

  // ---------------------------------------------------------------- staging for character close-up views
  // Frame the café cluster nearest the player: stand a few meters down the sidewalk, facing it.
  function stageCafe() {
    const pl = ctx.player;
    const L = ctx.props?.layers?.cafeChair;
    if (!pl || !L || !L.count) return;
    let best = 0, bd = Infinity;
    for (let i = 0; i < L.count; i++) {
      const d = (L.pos[i * 3] - pl.position.x) ** 2 + (L.pos[i * 3 + 2] - pl.position.z) ** 2;
      if (d < bd) { bd = d; best = i; }
    }
    const cx = L.pos[best * 3], cz = L.pos[best * 3 + 2];
    const pr = projectToPaths(cx, cz, 8);
    if (!pr) return;
    for (const sg of [1, -1]) {
      pathPoint(pr.path, pr.s + sg * 6);
      if (!isWalkable(PP.x, PP.z)) continue;
      const x = PP.x + (cx - PP.x) * 0.12, z = PP.z + (cz - PP.z) * 0.12;
      pl.teleport(x, z, headingOf(cx - x, cz - z) + sg * 0.18);
      ctx.cameraRig?.snap?.();
      respawn(hashString(`cafe${best}`), x, z);
      return;
    }
  }
  function stage(kind, v) {
    if (kind === 'lineup' && v.camera) return lineup(v);
    if (kind === 'cafe') return stageCafe();
    const pl = ctx.player;
    if (!pl) return;
    const px = pl.position.x, pz = pl.position.z;
    const pr = projectToPaths(px, pz, 10);
    if (!pr) return;
    const path = pr.path;
    pathPoint(path, pr.s);
    const fwdX = -Math.sin(pl.heading), fwdZ = -Math.cos(pl.heading);
    const ahead = PP.tx * fwdX + PP.tz * fwdZ >= 0 ? 1 : -1; // path dir that points where the player looks
    // ambient (any on-foot view without its own staging): the sidewalk under the player gets its
    // share of the block's foot traffic around whoever is already there; otherwise clear the area
    // in front of the camera
    const ambient = kind === 'ambient';
    if (!ambient) for (const p of [...active]) if (!p.named && !(p.slot && (p.slot.cafe || p.slot.bench)) && Math.hypot(p.x - px, p.z - pz) < 40) deactivate(p);
    const S = (a) => pr.s + ahead * a;
    const half = path.width / 2 - 0.45;
    const bld = -path.roadSide;
    rng = new RNG(hashString('stage:' + kind));
    if (kind === 'jogger') {
      const j = spawnWalker(path, S(12.5), -ahead, { role: 'jogger', alone: true, lat: clamp(pr.lat - ahead * 1.1, -half, half), sex: 'f' });
      if (j) j.cruise = j.speed = 3.3;
      spawnWalker(path, S(24), -ahead, { role: 'casual', alone: true, lat: -ahead * half * 0.5 });
      spawnWalker(path, S(30), ahead, { role: 'business', alone: true });
      spawnStander(path, S(19), 'phone', { dur: 60 });
      return;
    }
    // busy sidewalk: a Saturday crowd. Two-way flow at mixed speeds, scattered (not spaced out) over
    // the block ahead and across the whole width, curb side included; a good share walking in
    // pairs; a few people stopped (a window shopper, someone on the phone by the curb, a chat by the
    // shop fronts); and the sidewalk across the street just as busy.
    const taken = [], idlers = [];
    const mark = (q) => q && idlers.push([q.x, q.z]);
    const span = clamp((ahead > 0 ? path.len - pr.s : pr.s) - 1.5, 14, 48);
    const move = v.characters?.move;
    const closing = move === 'sprint' ? 9 : move === 'walk' ? 2 : 0; // the camera moves too
    const roles = ['casual', 'student', 'business', 'tourist', 'casual', 'student', 'elder', 'business', 'casual', 'family', 'tourist', 'casual'];
    const free = (P, ss, lat, sp = 1.6) => {
      pathPoint(P, ss, PP2);
      const x = PP2.x + -PP2.tz * lat, z = PP2.z + PP2.tx * lat;
      if (Math.hypot(x - px, z - pz) < 1.6 || clearance(x, z) < 0.5 || inCamNear(x, z, 4, 0.8, 3) || haloGap(x, z)) return false;
      if (ambient && (pedNear(x, z, 2.6) || edgeOnPath(P, ss))) return false;
      for (const t of idlers) if (Math.hypot(t[0] - x, t[1] - z) < 3) return false;
      for (const t of taken) if (Math.hypot(t[0] - x, t[1] - z) < (ambient ? 2.6 : sp)) return false;
      taken.push([x, z]);
      return true;
    };
    if (!ambient) {
      // the lingerers first (the flow keeps clear of them), each somewhere different
      const a1 = rng.float(11, Math.min(20, span * 0.6));
      for (const m of spawnTalkGroup(path, S(a1), rng.bool(0.6) ? 2 : 3)) mark(m);
      const a2 = clamp(a1 + rng.float(7, 13) * (rng.bool(0.5) ? 1 : -1), 6, span - 2);
      mark(spawnStander(path, S(a2), 'none', { dur: 60, face: -1, window: true })); // at the shop window
      const [lo0, hi0] = latLim(path, 0.42, 0.45);
      const curbLat = path.roadSide > 0 ? hi0 : lo0;
      const a3 = clamp(Math.max(a1, a2) + rng.float(5, 10), 8, span - 1);
      mark(spawnStander(path, S(a3), kind === 'crowd' ? 'coffee' : 'phone', { dur: 60, face: 1, lat: curbLat })); // by the curb
    }
    const n = ambient ? Math.max(5, Math.round((11 * span) / 48)) : Math.max(10, Math.round(((kind === 'crowd' ? 30 : 24) * span) / 48));
    // people coming toward the camera start well ahead (they close a few meters before the shot
    // settles); those going the player's way start a few steps off, and ahead of a sprinting player
    // beyond where the sprint ends, off the line the player runs (nobody gets run into)
    const a0T = Math.min(9 + closing, span * 0.55);
    const a0A = ambient ? 6 : move === 'sprint' ? closing + 5 : 3;
    // (each walker's lateral spot comes from the paved width where it starts: apron, lawn edge)
    const flow = (P, sOf, fwd, count, a0t, a0a, avoidLat, aMax = span) => {
      const nA = Math.round(count * 0.45);
      for (let k = 0; k < count; k++) {
        const toward = k >= nA;
        const dir = toward ? -fwd : fwd;
        for (let tries = 0; tries < 10; tries++) {
          const a0 = toward ? a0t : a0a;
          const a = rng.float(a0, Math.max(a0 + 2, aMax));
          // (over a building apron, the shop-front side too)
          const [alo, ahi] = latLimAt(P, sOf(a), 0.42, 0.45, dir, 8);
          const lat = rng.float(alo, ahi);
          if (avoidLat != null && !toward && Math.abs(lat - avoidLat) < 1.1) continue;
          if (!free(P, sOf(a), lat, toward ? 1.6 : 2.6)) continue;
          const w = spawnWalker(P, sOf(a), dir, { role: rng.pick(roles), lat, alone: rng.bool(0.58) });
          if (w) {
            w.phase = rng.next();
            w.laneT = rng.float(6, 14); // keep the staged lane for a while
            w.cruise = w.speed = w.cruise * rng.float(0.86, 1.14);
            for (const q of active) if (q.leader === w) taken.push([q.x, q.z]);
          }
          break;
        }
      }
    };
    flow(path, S, ahead, n, a0T, a0A, move === 'sprint' ? pr.lat : null);
    if (ambient) return;
    // the sidewalk across the street
    pathPoint(path, pr.s);
    const nx = -PP.tz * path.roadSide, nz = PP.tx * path.roadSide; // toward the road
    let opp = null;
    for (const d of [9, 12, 15, 18, 22, 26]) {
      const q = projectToPaths(px + nx * d, pz + nz * d, 4, path.i);
      if (q && q.path.kind === 'sidewalk' && q.path.road === path.road) { opp = q; break; }
    }
    if (opp) {
      const P2 = opp.path;
      pathPoint(P2, opp.s);
      const ahead2 = PP.tx * fwdX + PP.tz * fwdZ >= 0 ? 1 : -1;
      const S2 = (a) => opp.s + ahead2 * (a - 4);
      mark(spawnStander(P2, S2(rng.float(10, 22)), rng.bool(0.5) ? 'phone' : 'none', { dur: 60, face: -1 }));
      const max2 = Math.min(span, (ahead2 > 0 ? P2.len - opp.s : opp.s) + 4 - 1.5);
      if (max2 > 10) flow(P2, S2, ahead2, Math.max(6, Math.round((n * 0.55 * max2) / span)), 6, 0, null, max2);
    }
    void bld;
  }

  /** A row of standing characters facing a fixed camera (character sheet for close-up review). */
  function lineup(v) {
    const [tx, , tz] = v.camera.target, [cx, , cz] = v.camera.pos;
    for (const p of [...active]) if (!p.named && Math.hypot(p.x - tx, p.z - tz) < 12) deactivate(p);
    const dx = tx - cx, dz = tz - cz, d = Math.hypot(dx, dz) || 1;
    const rx = -dz / d, rz = dx / d;
    const cast6 = v.characters.cast || [['business', 'm', 'phone'], ['student', 'f', 'coffee'], ['tourist', 'm', 'photo'], ['elder', 'f', 'none'], ['casual', 'm', 'talk'], ['casual', 'f', 'none']];
    cast6.forEach(([role, sex, act, mask, bodyId, headIdx], i) => {
      const p = freePed();
      if (!p) return;
      cast(p, role, { sex });
      if (bodyId) {
        p.body = BODY_ARCHETYPES.findIndex((a) => a.id === bodyId);
        p.ar = ars[p.body];
      }
      if (headIdx != null) p.head = headIdx;
      if (mask != null) p.optBase = mask;
      const o = (i - (cast6.length - 1) / 2) * 0.95;
      const back = (i % 2) * 0.5;
      p.mode = 'fixed';
      p.x = tx + rx * o + (dx / d) * back;
      p.z = tz + rz * o + (dz / d) * back;
      p.y = groundAt(p.x, p.z);
      p.heading = p.faceH = headingOf(-dx, -dz) + (i - 2.5) * 0.08 + (v.characters.turn || 0);
      activate(p);
      p.state = 'stand';
      p.dur = 1e9;
      p.act = p.actNext = act;
      p.actW = act === 'none' ? 0 : 1;
      p.talkSeed = i;
      writeMask(p);
    });
  }

  ctx.events?.on?.('view:applied', (v) => {
    // (a drive view gives only the car: center on it, not on the map origin, or the sidewalks it
    // drives past start out empty)
    const pl = v.player || v.vehicle || (v.camera ? { x: v.camera.pos[0], z: v.camera.pos[2] } : { x: 0, z: 0 });
    // where the camera will be once it settles (the rig has not moved yet): the view's own camera,
    // or the chase camera behind the player; the population is centered a little ahead of it
    let hint = null;
    if (v.camera) {
      const [px, py, pz] = v.camera.pos, [tx, , tz] = v.camera.target;
      const l = Math.hypot(tx - px, tz - pz) || 1;
      hint = { x: px, z: pz, fx: (tx - px) / l, fz: (tz - pz) / l, on: py - groundAt(px, pz, py) < 3.5, fov: v.camera.fov || 55 };
    } else if (v.player || v.vehicle) {
      const h = pl.heading ?? 0, fx = -Math.sin(h), fz = -Math.cos(h);
      const back = v.player ? 3.8 : 6.5;
      hint = { x: pl.x - fx * back, z: pl.z - fz * back, fx, fz, on: true, fov: camera.fov || 62 };
    }
    // a moving car covers ground before the shot settles: center the crowd on where it will be
    const ahead = hint && hint.on ? 12 + (v.player ? 0 : Math.min(20, (v.vehicle?.speed || 0) * 1.5)) : 0;
    CAM.hasP = !!v.player;
    if (v.player) { CAM.px = pl.x; CAM.pz = pl.z; }
    respawn(hashString(`${Math.round(pl.x)},${Math.round(pl.z)}`), pl.x + (hint ? hint.fx * ahead : 0), pl.z + (hint ? hint.fz * ahead : 0), hint);
    if (v.characters?.stage) stage(v.characters.stage, v);
    else if (v.player) stage('ambient', v);
    settleT = 6;
  });
  // A freshly applied view is a composed still: for its first seconds, anyone in the near field cut
  // by the frame (half a figure at a side edge, a head poking up from the bottom edge, a face
  // sliced at the lens) leaves before the shot settles. (Ordinary play never applies a view.)
  let settleT = 0, frameNo = 0;
  const _pv = new THREE.Vector3();
  function cutByFrame(p) {
    const c = camera.position;
    const d = Math.hypot(p.x - c.x, p.z - c.z);
    if (d > 26) return false;
    // the figure's box (a striding foot reaches ~0.3 m past the body): cut if it overlaps the frame
    // without fitting in it, or reaches behind the minimap in the lower left corner
    const h = 1.72 * p.scale * (p.state === 'sit' ? 0.72 : 1);
    let behind = 0, n = 0, x0 = Infinity, x1 = -Infinity, y0 = Infinity, y1 = -Infinity, map = false;
    for (let k = 0; k < 8; k++) {
      _pv.set(p.x + (k & 1 ? 0.3 : -0.3), p.y + (k & 4 ? h : 0.02), p.z + (k & 2 ? 0.3 : -0.3)).applyMatrix4(camera.matrixWorldInverse);
      if (_pv.z > -camera.near - 0.05) { behind++; continue; }
      _pv.applyMatrix4(camera.projectionMatrix);
      n++;
      x0 = Math.min(x0, _pv.x); x1 = Math.max(x1, _pv.x);
      y0 = Math.min(y0, _pv.y); y1 = Math.max(y1, _pv.y);
      if (_pv.x < -0.6 && _pv.x > -1 && _pv.y < -0.2 && _pv.y > -1) map = true;
    }
    if (!n || x1 < -1 || x0 > 1 || y1 < -1 || y0 > 1) return false; // out of the frame altogether
    // (a figure grazing the side or bottom edge, feet on the frame line, reads as cut too)
    return map || behind > 0 || x0 < -0.97 || x1 > 0.97 || y0 < -0.93 || y1 > 1;
  }

  // ---------------------------------------------------------------- per-frame simulation
  const GRID = 2.5;
  const grid = new Map();
  function buildGrid() {
    // [perf] cells were never removed: every cell a pedestrian ever stood in stayed in the map and
    // was walked every frame, so the cost grew with distance travelled. Start over now and then.
    if (grid.size > 4 * active.length + 64) grid.clear();
    for (const arr of grid.values()) arr.length = 0;
    for (const p of active) {
      const key = ckey(Math.floor(p.x / GRID), Math.floor(p.z / GRID));
      let arr = grid.get(key);
      if (!arr) grid.set(key, (arr = []));
      arr.push(p);
    }
  }
  function neighbors(p, fn) {
    const ix = Math.floor(p.x / GRID), iz = Math.floor(p.z / GRID);
    for (let a = -1; a <= 1; a++) {
      for (let b = -1; b <= 1; b++) {
        const arr = grid.get(ckey(ix + a, iz + b));
        if (!arr) continue;
        for (const q of arr) if (q !== p) fn(q);
      }
    }
  }

  function setAct(p, act) {
    if (act === 'phone' && !p.hasPhone) act = 'none';
    if (act === 'coffee' && !p.hasCup) act = 'none';
    p.actNext = act;
  }
  function updateAct(p, dt) {
    if (p.actNext !== p.act) {
      p.actW = Math.max(0, p.actW - dt * 3);
      if (p.actW === 0) {
        p.act = p.actNext;
        p.actT = 0;
        writeMask(p);
      }
    } else if (p.act !== 'none') p.actW = Math.min(1, p.actW + dt * 2.5);
    p.actT += dt;
  }

  function steerPath(p, dt, pl, noFlip = false) {
    const path = p.path;
    pathPoint(path, p.s);
    const fx = PP.tx * p.dir, fz = PP.tz * p.dir;
    const rx = -fz, rz = fx;
    let push = 0, slow = 1, blockLat = null;
    let v0 = p.state === 'jog' ? p.cruise : p.state === 'stand' ? 0 : p.cruise;
    // wait at the curb for the walk signal
    if (p.waitSignal) {
      const nearStart = p.dir > 0 ? p.s < 1.6 : p.s > path.len - 1.6;
      const st = nearStart && path.signal != null ? world.roadGraph?.signalState?.(path.signal, ctx.engine.time || 0) : null;
      if (st && st.walk && st.walk[path.edge] === false) {
        v0 = 0;
        if (!p.waitCounted && !p.named && !p.leader && !hasFollowers(p)) {
          p.waitCounted = true;
          let n = 0;
          neighbors(p, (q) => {
            if (q !== p && q.path === path && q.dir === p.dir && q.waitSignal) n++;
          });
          if (n >= 3) {
            p.dir = -p.dir;
            p.waitSignal = false;
            p.waitCounted = false;
          }
        }
      } else if (!nearStart || !st || st.walk?.[path.edge]) {
        p.waitSignal = false;
        p.waitCounted = false;
      }
    }
    // approaching a crossing with a red walk signal: stop on the sidewalk, a step back from the
    // curb (spread along it), and wait there
    if (path.kind !== 'crosswalk') {
      const rem = p.dir > 0 ? path.len - p.s : p.s;
      if (rem < 4 && !(p.pick && p.pick.from === path && p.pick.dir === p.dir)) {
        p.pick = choosePick(p) || { from: path, dir: p.dir, q: null };
        p.curbOff = rng.float(0.7, 1.7);
      }
      if (rem < 4 && p.pick && p.pick.from === path && p.pick.q && redFor(p.pick.q) && !p.named) {
        const room = Math.max(0, rem - (p.curbOff || 1));
        v0 = Math.min(v0, Math.sqrt(2 * 2.2 * room));
        if (room < 0.05) {
          v0 = 0;
          if (!p.waitedT && !noFlip && !p.leader && !hasFollowers(p)) {
            // a few already wait at this corner: go another way instead of adding to the knot
            let n = 0;
            neighbors(p, (q) => {
              if (q !== p && q.waitedT > 0 && q.pick && q.pick.q === p.pick.q) n++;
            });
            if (n >= 3) {
              p.dir = -p.dir;
              p.pick = null;
              p.latT = laneFor(path, p.dir, p.s);
              return steerPath(p, dt, pl, true);
            }
          }
          p.waitedT = (p.waitedT || 0) + dt;
          if (p.act === 'none' && p.waitedT > 1.2 && p.waitedT - dt <= 1.2 && rng.bool(0.5)) setAct(p, p.hasPhone && rng.bool(0.6) ? 'phone' : 'pockets1');
        }
      } else if (p.waitedT > 0 && p.pick?.q && !redFor(p.pick.q) && p.act === 'pockets1') setAct(p, 'none');
    }
    const look = p.state === 'jog' ? 4.5 : 3;
    const consider = (qx, qz, qvx, qvz, rad, strength, solid, lk = look) => {
      const dx = qx - p.x, dz = qz - p.z;
      const df = dx * fx + dz * fz, dl = dx * rx + dz * rz;
      if (df < -0.3 || df > lk || Math.abs(dl) > rad) return;
      const k = (1 - Math.max(0, df) / lk) * strength;
      const side = dl > 0.08 ? -1 : dl < -0.08 ? 1 : 1;
      push += side * (rad - Math.abs(dl)) * k * 2.2;
      const qv = qvx * fx + qvz * fz;
      if (!solid && df < 1.3 && Math.abs(dl) < rad * 0.6 && qv < v0 * 0.8) {
        const s = clamp((df - 0.5) / 0.9, 0, 1) + Math.max(0, qv) / Math.max(0.1, v0);
        if (s < slow) {
          slow = s;
          blockLat = p.lat + dl * p.dir; // the blocker's lateral position on the path
        }
      }
    };
    neighbors(p, (q) => {
      if (q === p.leader || q.leader === p || (p.leader && q.leader === p.leader)) return;
      consider(q.x, q.z, q.vx, q.vz, 0.85, 1);
    });
    // the player: seen from further off and given a wider berth (an early, visible sidestep)
    if (pl) {
      consider(pl.position.x, pl.position.z, pl.velocity?.x || 0, pl.velocity?.z || 0, 1.35, 1.8, false, look + 2.5);
      // someone running up from behind: heard a few steps off, room made before they draw level
      const dx = pl.position.x - p.x, dz = pl.position.z - p.z;
      const df = dx * fx + dz * fz, dl = dx * rx + dz * rz;
      const pv = (pl.velocity?.x || 0) * fx + (pl.velocity?.z || 0) * fz;
      if (df < 0.3 && df > -7 && Math.abs(dl) < 1.6 && pv > v0 + 0.8) push += (dl > 0 ? -1 : 1) * (1.6 - Math.abs(dl)) * (1 + df / 7) * 3.5;
    }
    obstaclesNear(p.x, p.z, (o) => consider(o.x, o.z, 0, 0, o.r + 0.42, 1.8, true));
    // keep clear of the camera and of the sight line from the camera to the player
    if (camNear(p)) {
      consider(CAM.x, CAM.z, 0, 0, 1.3, 2.4, true);
      if (CAM.seg) consider(CAM.qx, CAM.qz, 0, 0, 1.0, 2.0, true);
    }
    // and off the line just past the player, where they would walk through his silhouette on screen
    if (CAM.on && CAM.hasP && Math.abs(p.x - CAM.px) + Math.abs(p.z - CAM.pz) < 12) {
      const sx = CAM.px - CAM.x, sz = CAM.pz - CAM.z, L = Math.hypot(sx, sz);
      if (L > 0.8) for (const t of [1.2, 3.4, 5.6]) consider(CAM.px + (sx / L) * t, CAM.pz + (sz / L) * t, 0, 0, (0.31 * (L + t)) / L + 0.42, 1.3, true);
    }
    // drift between lanes now and then so same-direction walkers never settle into a file
    p.laneT = (p.laneT ?? rng.float(2, 9)) - dt;
    if (p.laneT < 0) {
      p.laneT = rng.float(5, 13);
      p.latT = laneFor(path, p.dir, p.s);
    }
    const [lo, hi] = latLimAt(path, p.s, 0.3, 0.6, p.dir);
    if (blockLat != null && slow < 0.8 && !p.waitSignal) {
      p.blockT = (p.blockT || 0) + dt;
      if (p.blockT > 1.1) {
        // overtake on whichever side has more room
        const left = blockLat - 0.75, right = blockLat + 0.75;
        const roomL = left - lo, roomR = hi - right;
        if (Math.max(roomL, roomR) > -0.15) p.latT = roomR >= roomL ? Math.min(right, hi) : Math.max(left, lo);
        p.laneT = rng.float(4, 8);
        p.blockT = 0;
      }
    } else p.blockT = 0;
    const target = clamp(p.latT + push * p.dir, lo, hi);
    const dLat = clamp(target - p.lat, -1, 1) * 1.8;
    const nl = p.lat + clamp(dLat, -0.9, 0.9) * dt;
    p.lat = clamp(nl, Math.min(lo - 0.08, p.lat), Math.max(hi + 0.08, p.lat));
    const want = v0 * slow;
    p.speed += clamp(want - p.speed, -3.5 * dt, 1.8 * dt);
    p.s += p.dir * p.speed * dt;
    if (p.s <= 0 || p.s >= path.len) pathEnd(p);
    pathPoint(p.path, p.s);
    let nx = PP.x + -PP.tz * p.lat, nz = PP.z + PP.tx * p.lat;
    // never walk through furniture: slide out of any obstacle we still touch
    obstaclesNear(nx, nz, (o) => {
      const dx = nx - o.x, dz = nz - o.z, d = Math.hypot(dx, dz), m = o.r + 0.3;
      if (d < m && d > 1e-4) {
        const k = (m - d) / d;
        nx += dx * k;
        nz += dz * k;
        p.lat += (dx * -PP.tz + dz * PP.tx) * k;
      }
    });
    moveTo(p, nx, nz, dt);
    p.y = groundAt(nx, nz, PP.y);
  }
  /** Where a walker goes at the node ahead: [path, fromA] (picked early, so it can wait for the
   * walk signal on the sidewalk before a crosswalk instead of out in the road). */
  function choosePick(p) {
    const path = p.path;
    const nodeId = p.dir > 0 ? path.b : path.a;
    if (!pedNodes || nodeId == null || !pedNodes[nodeId]) return null;
    pathPoint(path, p.dir > 0 ? path.len : 0, PP2);
    const ox = PP2.tx * p.dir, oz = PP2.tz * p.dir;
    const opts = [];
    let tot = 0;
    for (const id of pedNodes[nodeId].links) {
      const q = pathByLink.get(id);
      if (!q || q === path) continue;
      const fromA = q.a === nodeId;
      pathPoint(q, fromA ? Math.min(2, q.len / 2) : Math.max(q.len - 2, q.len / 2), PP2);
      const straight = (PP2.tx * ox + PP2.tz * oz) * (fromA ? 1 : -1);
      let w = q.kind === 'crosswalk' ? 0.5 : q.kind === 'path' ? 0.9 : 1;
      if (p.role === 'jogger' && q.kind === 'path') w *= 3;
      w *= 0.3 + Math.max(0, straight);
      opts.push([q, fromA, w]);
      tot += w;
    }
    if (!opts.length) return null;
    let r = rng.next() * tot, pick = opts[opts.length - 1];
    for (const o of opts) if ((r -= o[2]) <= 0) { pick = o; break; }
    return { from: path, dir: p.dir, q: pick[0], fromA: pick[1] };
  }
  /** Red for this crosswalk right now? */
  function redFor(q) {
    if (q.kind !== 'crosswalk' || q.signal == null) return false;
    const st = world.roadGraph?.signalState?.(q.signal, ctx.engine.time || 0);
    return !!(st && st.walk && st.walk[q.edge] === false);
  }
  function pathEnd(p) {
    const path = p.path;
    const atEnd = p.s >= path.len;
    const nodeId = atEnd ? path.b : path.a;
    if (pedNodes && nodeId != null && pedNodes[nodeId]) {
      const pk = p.pick && p.pick.from === path && p.pick.dir === p.dir ? p.pick : choosePick(p);
      p.pick = null;
      pathPoint(path, p.s);
      if (pk && pk.q) {
        const { q, fromA } = pk;
        const waited = p.waitedT > 0;
        p.waitedT = 0;
        p.path = q;
        p.dir = fromA ? 1 : -1;
        p.s = fromA ? Math.min(0.3, q.len / 2) : Math.max(q.len - 0.3, q.len / 2);
        pathPoint(q, p.s);
        const half = Math.max(0.3, q.width / 2 - 0.3);
        p.lat = clamp((p.x - PP.x) * -PP.tz + (p.z - PP.z) * PP.tx, -half, half);
        p.latT = laneFor(q, p.dir);
        // (someone who already waited on the curb steps off at once, even if it just turned red)
        p.waitSignal = q.kind === 'crosswalk' && q.signal != null && !waited;
        return;
      }
    }
    const e = atEnd ? path.pts[path.pts.length - 1] : path.pts[0];
    // continue on a connecting sidewalk if there is one
    let next = null;
    if (Array.isArray(path.next) && path.next.length) {
      const n = paths.find((q) => q.i === rng.pick(path.next));
      if (n) next = { path: n, s: 0.5, lat: p.lat };
    }
    if (!next) {
      const pr = projectToPaths(e.x, e.z, 9, path.i);
      if (pr && rng.bool(0.85)) next = pr;
    }
    if (next) {
      const ox = PP.tx * p.dir, oz = PP.tz * p.dir;
      p.path = next.path;
      p.s = clamp(next.s, 0.5, next.path.len - 0.5);
      pathPoint(p.path, p.s);
      const straight = PP.tx * ox + PP.tz * oz;
      p.dir = Math.abs(straight) > 0.5 ? (straight > 0 ? 1 : -1) : rng.bool() ? 1 : -1;
      if (p.s < 1) p.dir = 1;
      else if (p.s > p.path.len - 1) p.dir = -1;
      p.latT = laneFor(p.path, p.dir, p.s);
      const [nlo, nhi] = latLimAt(p.path, p.s, 0, 0);
      p.lat = clamp(next.lat ?? p.lat, nlo, nhi);
    } else {
      p.dir = -p.dir;
      p.s = clamp(p.s, 0.5, path.len - 0.5);
      p.latT = -p.latT;
    }
  }
  function moveTo(p, nx, nz, dt) {
    const dx = nx - p.x, dz = nz - p.z;
    if (dt > 0) {
      p.vx = dx / dt;
      p.vz = dz / dt;
    }
    p.x = nx;
    p.z = nz;
    if (p.mode !== 'path') p.y = groundAt(nx, nz, p.y);
    const d2 = dx * dx + dz * dz;
    if (d2 > 1e-8) turnToward(p, headingOf(dx, dz), dt, 7);
  }
  function turnToward(p, h, dt, rate) {
    const dh = wrap(h - p.heading);
    const step = dh * Math.min(1, dt * rate);
    p.heading = wrap(p.heading + step);
    p.turnRate = dt > 0 ? step / dt : 0;
    return Math.abs(dh);
  }
  function steerFree(p, dt, pl, tx, tz, v) {
    let dx = tx - p.x, dz = tz - p.z;
    const d = Math.hypot(dx, dz) || 1;
    dx /= d;
    dz /= d;
    let sx = 0, sz = 0;
    neighbors(p, (q) => {
      if (q === p.leader || q.leader === p) return;
      const ox = p.x - q.x, oz = p.z - q.z, dd = Math.hypot(ox, oz);
      if (dd < 1.0 && dd > 1e-4) {
        sx += (ox / dd) * (1.0 - dd) * 2;
        sz += (oz / dd) * (1.0 - dd) * 2;
      }
    });
    if (pl) {
      const ox = p.x - pl.position.x, oz = p.z - pl.position.z, dd = Math.hypot(ox, oz);
      if (dd < 1.6 && dd > 1e-4) {
        sx += (ox / dd) * (1.6 - dd) * 2.5;
        sz += (oz / dd) * (1.6 - dd) * 2.5;
      }
    }
    if (camNear(p)) {
      // (a null entry here used to throw "not iterable" every frame while driving past peds, which
      // aborted the frame: the scene froze). Index loop: no per-pedestrian array allocation.
      for (let k = 0, n = CAM.seg ? 2 : 1; k < n; k++) {
        const qx = k ? CAM.qx : CAM.x, qz = k ? CAM.qz : CAM.z, rr = k ? 1.1 : 1.4;
        const ox = p.x - qx, oz = p.z - qz, dd = Math.hypot(ox, oz);
        if (dd < rr && dd > 1e-4) {
          sx += (ox / dd) * (rr - dd) * 3;
          sz += (oz / dd) * (rr - dd) * 3;
        }
      }
    }
    // trees, posts, benches: sidestep on the side we already lean to, and never walk into one
    obstaclesNear(p.x, p.z, (o) => {
      const ox = p.x - o.x, oz = p.z - o.z, dd = Math.hypot(ox, oz), r = o.r + 0.42;
      if (dd > r + 1.4 || dd < 1e-4) return;
      const ahead = -(ox * dx + oz * dz) / dd;
      if (ahead > 0.15) {
        const side = ox * dz - oz * dx >= 0 ? 1 : -1;
        const w = (1 - Math.max(0, dd - r) / 1.4) * ahead * Math.max(v, 0.8) * 1.5;
        sx += dz * side * w;
        sz += -dx * side * w;
      }
      if (dd < r) {
        sx += (ox / dd) * (r - dd) * 5;
        sz += (oz / dd) * (r - dd) * 5;
      }
    });
    let vx = dx * v + sx, vz = dz * v + sz;
    // stay out of buildings / water
    const ahx = p.x + vx * 0.6, ahz = p.z + vz * 0.6;
    if (!isWalkable(ahx, ahz)) {
      const a = (p.id & 1 ? 1 : -1) * 1.2;
      const c = Math.cos(a), s = Math.sin(a);
      [vx, vz] = [vx * c - vz * s, vx * s + vz * c];
      if (!isWalkable(p.x + vx * 0.6, p.z + vz * 0.6)) {
        vx = -vx;
        vz = -vz;
        if (p.state === 'flee') { p.fleeX = -p.fleeX; p.fleeZ = -p.fleeZ; }
        else pickWaypoint(p);
      }
    }
    const sp = Math.hypot(vx, vz);
    p.speed += clamp(sp - p.speed, -4 * dt, 3 * dt);
    const k = sp > 1e-3 ? p.speed / sp : 0;
    moveTo(p, p.x + vx * k * dt, p.z + vz * k * dt, dt);
    return d;
  }

  // camera position (ground plane) and, per ped, the nearest point on the camera -> player segment
  const CAM = { x: 0, z: 0, on: false, px: 0, pz: 0, hasP: false, seg: false, qx: 0, qz: 0 };
  function updateCam(pl) {
    const c = camera.position;
    CAM.x = c.x;
    CAM.z = c.z;
    CAM.on = c.y - groundAt(c.x, c.z, c.y) < 3.5;
    CAM.hasP = !!pl;
    if (pl) { CAM.px = pl.position.x; CAM.pz = pl.position.z; }
    // horizontal view direction and half-width of the frustum, for the near-frame wedge
    camera.getWorldDirection(_cdir);
    const l = Math.hypot(_cdir.x, _cdir.z) || 1;
    CAM.fx = _cdir.x / l;
    CAM.fz = _cdir.z / l;
    CAM.tanH = Math.tan(((camera.fov || 60) * Math.PI) / 360) * (camera.aspect || 1.78);
  }
  /** The low camera's near field: a ring around the lens plus the first 4.5 m of the view wedge,
   *  padded past the frame edges. Nobody is placed there (no heads cut by the frame or the lens). */
  function inCamNear(x, z, depth = 3.2, pad = 0.55, ring2 = 2.6) {
    if (!CAM.on || CAM.fx == null) return false;
    const dx = x - CAM.x, dz = z - CAM.z;
    if (dx * dx + dz * dz < ring2) return true;
    const df = dx * CAM.fx + dz * CAM.fz;
    if (df <= 0 || df > depth) return false;
    return Math.abs(dx * -CAM.fz + dz * CAM.fx) < df * CAM.tanH + pad;
  }
  /** Near the left or right frame edge within ~16 m: a figure placed there is cut in half by the
   *  frame (or hidden behind the minimap at the bottom left). */
  function inFrameEdge(x, z) {
    if (!CAM.on || CAM.fx == null) return false;
    const dx = x - CAM.x, dz = z - CAM.z;
    const df = dx * CAM.fx + dz * CAM.fz;
    if (df <= 0 || df > 16) return false;
    const lat = dx * -CAM.fz + dz * CAM.fx, hw = df * CAM.tanH;
    // (the minimap covers the lower left corner: a near figure there is hidden behind it)
    const inner = lat < 0 && df < 9 ? 0.62 : 0.8;
    return Math.abs(lat) > hw * inner && Math.abs(lat) < hw + 1.2;
  }
  /** A walker placed at s on a path reaches the frame edge within the next couple of seconds
   *  (either way along the path, as the direction is picked later). */
  function edgeOnPath(path, s) {
    for (const o of [0, -2.4, 2.4]) {
      pathPoint(path, clamp(s + o, 0, path.len));
      if (inFrameEdge(PP.x, PP.z)) return true;
    }
    pathPoint(path, s);
    return false;
  }
  function camNear(p) {
    if (!CAM.on) return false;
    const dx = p.x - CAM.x, dz = p.z - CAM.z;
    if (dx * dx + dz * dz > 81) return false;
    CAM.seg = false;
    if (CAM.hasP) {
      const sx = CAM.px - CAM.x, sz = CAM.pz - CAM.z, L2 = sx * sx + sz * sz;
      if (L2 > 0.25) {
        const t = clamp((dx * sx + dz * sz) / L2, 0, 0.85);
        CAM.qx = CAM.x + sx * t;
        CAM.qz = CAM.z + sz * t;
        CAM.seg = true;
      }
    }
    return true;
  }
  const _cdir = new THREE.Vector3();
  const movable = (p) => !p.named && p.state !== 'sit' && p.state !== 'down' && p.state !== 'getup' && !(p.commute && (p.commute.ph === 1 || p.commute.ph === 2));
  /** Seen from the camera, nobody walks just past the player inside his silhouette (with the lens
   *  at head height, a figure a few meters beyond him has its head beside his and reads as growing
   *  out of his shoulder; further off it is small enough to read as passing behind): from a meter
   *  before him to 5.5 m past him, a ped keeps off the camera->player ray by both half-widths,
   *  scaled with depth. Returns the shortfall (m, < 0) and the side to step to, or null when clear. */
  function haloGap(x, z) {
    if (!CAM.on || !CAM.hasP) return null;
    const sx = CAM.px - CAM.x, sz = CAM.pz - CAM.z, L = Math.hypot(sx, sz);
    if (L < 0.8) return null;
    const ux = sx / L, uz = sz / L, dx = x - CAM.x, dz = z - CAM.z;
    const f = dx * ux + dz * uz;
    if (f < L - 1 || f > L + 5.5) return null;
    const l = dx * -uz + dz * ux;
    const gap = Math.abs(l) - ((0.31 * f) / L + 0.3);
    return gap < 0 ? { gap, rx: -uz * (l >= 0 ? 1 : -1), rz: ux * (l >= 0 ? 1 : -1) } : null;
  }
  /** Push a walker out of the near part of the view (the wedge between the lens and ~3 m), where they
   * would be cut off by the bottom or side edges of the frame. */
  function wedgeOut(p) {
    const dx = p.x - CAM.x, dz = p.z - CAM.z;
    const df = dx * CAM.fx + dz * CAM.fz;
    if (df <= -0.2 || df > 3.2) return;
    const rx = -CAM.fz, rz = CAM.fx;
    const dl = dx * rx + dz * rz;
    const lim = Math.max(0, df) * CAM.tanH + 0.45;
    if (Math.abs(dl) >= lim) return;
    // leave the player's own spot alone (the camera->player line is handled by the keep-out)
    const sd = dl === 0 ? (p.id & 1 ? 1 : -1) : Math.sign(dl);
    const k = Math.min(0.08, lim - Math.abs(dl));
    const nx = rx * sd * k, nz = rz * sd * k;
    if (p.mode === 'free' && !isWalkable(p.x + nx, p.z + nz)) return;
    shove(p, nx, nz);
  }
  function shove(p, ox, oz) {
    p.x += ox;
    p.z += oz;
    if (p.mode === 'path' && p.path) {
      pathPoint(p.path, p.s, PP2);
      // (never shoved off the curb or into the shop fronts)
      const [lo, hi] = latLimAt(p.path, p.s, 0.25, 0.5);
      p.lat = clamp(p.lat + ox * -PP2.tz + oz * PP2.tx, Math.min(lo, p.lat), Math.max(hi, p.lat));
      p.s = clamp(p.s + ox * PP2.tx + oz * PP2.tz, 0.01, p.path.len - 0.01);
    }
  }
  /** Bodies never interpenetrate: resolve overlaps pairwise, and keep everyone out of the camera. */
  function separate(pl) {
    for (const p of active) {
      if (!movable(p)) continue;
      const rp = 0.29 * p.scale; // shoulders plus coat and bag: bodies never touch
      neighbors(p, (q) => {
        const qm = movable(q);
        if (qm && q.id < p.id) return; // each movable pair once
        const dx = p.x - q.x, dz = p.z - q.z, d2 = dx * dx + dz * dz;
        const m = rp + 0.29 * q.scale + 0.06;
        if (d2 >= m * m) return;
        const d = Math.sqrt(d2) || 1e-3, over = m - d;
        const ux = d2 > 1e-8 ? dx / d : Math.cos(p.id), uz = d2 > 1e-8 ? dz / d : Math.sin(p.id);
        if (qm) {
          shove(p, ux * over * 0.5, uz * over * 0.5);
          shove(q, -ux * over * 0.5, -uz * over * 0.5);
        } else shove(p, ux * over, uz * over);
      });
      if (pl) {
        const idle = p.state === 'stand' || p.state === 'talk';
        const dx = p.x - pl.position.x, dz = p.z - pl.position.z, d = Math.hypot(dx, dz);
        const hard = rp + 0.42, soft = rp + (idle ? 0.62 : 0.55);
        if (d < soft && d > 1e-4) {
          const k = d < hard ? hard - d : Math.min(soft - d, 0.03);
          shove(p, (dx / d) * k, (dz / d) * k);
          if (p.state === 'stand' && p.mode !== 'fixed' && p.dur > p.t + 0.8) p.dur = p.t + 0.8; // and moves on
        }
      }
      if (pl && (p.mode === 'path' || p.mode === 'free' || p.mode === 'follow')) {
        const h = haloGap(p.x, p.z);
        if (h) {
          const k = Math.min(-h.gap, 0.06);
          if (p.mode !== 'free' || isWalkable(p.x + h.rx * k, p.z + h.rz * k)) shove(p, h.rx * k, h.rz * k);
          if (p.mode === 'path' && p.latT != null) p.latT = p.lat; // (and keeps the new line)
        }
      }
      // only walkers on a sidewalk band get pushed off the camera (the band keeps them out of the
      // road); anyone else simply dissolves in the near-camera fade
      if (CAM.on && (p.mode === 'path' || p.mode === 'free') && CAM.fx != null) wedgeOut(p);
      if (p.mode === 'path' && camNear(p)) {
        const pts = CAM.seg ? [[CAM.x, CAM.z, 0.95], [CAM.qx, CAM.qz, 0.6]] : [[CAM.x, CAM.z, 0.95]];
        for (const [qx, qz, r] of pts) {
          const dx = p.x - qx, dz = p.z - qz, d = Math.hypot(dx, dz);
          if (d < r && d > 1e-4) shove(p, (dx / d) * (r - d), (dz / d) * (r - d));
        }
      }
    }
  }

  function think(p, dt, pl) {
    p.t += dt;
    if (p.commute && p.mode !== 'commute') p.commute = null; // (scared or knocked off the way in)
    updateAct(p, dt);
    if (p.flinch > 0) p.flinch = Math.max(0, p.flinch - dt * 1.4);
    p.turning = false;
    switch (p.state) {
      case 'walk':
      case 'jog': {
        if (p.mode === 'path') steerPath(p, dt, pl);
        else if (p.mode === 'follow') followLeader(p, dt, pl);
        else if (p.mode === 'commute') commute(p, dt, pl);
        else {
          const d = steerFree(p, dt, pl, p.wx, p.wz, p.cruise);
          if (!p.named && p.state !== 'flee') {
            // no headway for a few seconds (pinned against a fence, a hedge or a crowd): pick another
            // goal instead of treading in place
            if (d < (p.wBest ?? Infinity) - 0.4) {
              p.wBest = d;
              p.wStuck = 0;
            } else if ((p.wStuck = (p.wStuck || 0) + dt) > 3) pickWaypoint(p);
          }
          if (p.named && d < 0.6) {
            p.mode = 'fixed';
            p.state = 'stand';
            p.dur = Infinity;
            p.faceH = p.heading;
            p.speed = 0;
            const cb = p.onArrive;
            p.onArrive = null;
            cb?.();
          } else if (d < 1.2 && !p.named) {
            if (p.role !== 'jogger' && rng.bool(0.35)) {
              p.state = 'stand';
              p.dur = rng.float(3, 10);
              p.t = 0;
              standoff(p);
              p.faceH = openFacing(p.x, p.z, p.heading + rng.float(-1.2, 1.2));
              if (rng.bool(0.4)) setAct(p, rng.pick(['phone', 'coffee', 'photo']));
            }
            pickWaypoint(p);
          }
        }
        // occasional events: stop to look at a window / check the phone, start or stop texting
        if (!p.named && p.mode !== 'follow' && p.mode !== 'commute' && p.role !== 'jogger' && (p.nextEvent -= dt) <= 0) {
          p.nextEvent = rng.float(8, 22);
          const r = rng.next();
          // stop to look at a shop window only from the building half (never idling at the curb)
          if (r < 0.12 && p.mode === 'path' && !hasFollowers(p) && p.hasPhone && p.act !== 'coffee') {
            // stops dead to read a message, then walks on
            p.state = 'stand';
            p.t = 0;
            p.dur = rng.float(2.5, 6);
            p.faceH = p.heading;
            setAct(p, 'phone');
          } else if (r < 0.32 && p.mode === 'path' && !hasFollowers(p) && p.lat * p.path.roadSide < 0.15) {
            p.state = 'stand';
            p.t = 0;
            p.dur = rng.float(3, 9);
            const side = -p.path.roadSide;
            standoff(p, 0.6);
            pathPoint(p.path, p.s);
            p.faceH = openFacing(p.x, p.z, headingOf(-PP.tz * side, PP.tx * side), 0.65);
            if (rng.bool(0.4)) setAct(p, 'phone');
          } else if (r < 0.45) setAct(p, p.act === 'phone' ? 'none' : 'phone');
          else if (r < 0.55) setAct(p, p.act === 'coffee' ? 'none' : 'coffee');
        }
        break;
      }
      case 'stand': {
        p.speed = Math.max(0, p.speed - dt * 3);
        p.vx = p.vz = 0;
        // standing still is never frozen: every few seconds a new beat (a half step round, the
        // phone out or put away, arms folded or a hand in a pocket, a look along the block)
        if (!p.named && !p.group && (p.beatT = (p.beatT ?? rng.float(0.6, 3)) - dt) <= 0) {
          p.beatT = rng.float(3, 7);
          const r = rng.next();
          if (r < 0.3) p.faceH = wrap(p.faceH + (p.win ? rng.float(-0.25, 0.25) : rng.float(-0.7, 0.7)));
          else if (r < 0.55 && p.hasPhone) setAct(p, p.act === 'phone' ? 'none' : 'phone');
          else if (r < 0.8 && p.act !== 'phone' && p.act !== 'coffee' && p.act !== 'photo') setAct(p, rng.pick(['pockets1', 'crossed', 'pockets', 'none']));
          else {
            p.glanceT = rng.float(1.4, 3);
            p.glanceY = rng.float(0.55, 1.2) * (rng.bool() ? 1 : -1);
          }
        }
        if (p.mode === 'path' && p.speed > 0.01) {
          p.s += p.dir * p.speed * dt;
          p.s = clamp(p.s, 0.5, p.path.len - 0.5);
          pathPoint(p.path, p.s);
          p.x = PP.x + -PP.tz * p.lat;
          p.z = PP.z + PP.tx * p.lat;
        }
        if (p.speed < 0.3) p.turning = turnToward(p, p.faceH, dt, 2.5) > 0.25;
        if (p.t > p.dur && p.dur > 0) {
          p.state = p.mode === 'free' || p.mode === 'path' ? (p.role === 'jogger' ? 'jog' : 'walk') : 'walk';
          p.t = 0;
          if (p.act === 'photo') setAct(p, 'none');
          if (p.mode === 'fixed') promoteToWalker(p);
        }
        lookAround(p, pl);
        break;
      }
      case 'talk': {
        const g = p.group;
        if (g && g.members[0] === p) {
          g.swap -= dt;
          if (g.swap <= 0) {
            g.speaker = (g.speaker + 1 + (rng.next() < 0.3 ? 1 : 0)) % g.members.length;
            g.swap = rng.float(2.5, 6);
            g.members.forEach((m, i) => m.state === 'talk' && setAct(m, i === g.speaker ? 'talk' : 'listen'));
          }
        }
        p.turning = turnToward(p, p.faceH, dt, 2) > 0.3;
        p.speed = 0;
        p.vx = p.vz = 0;
        if (g) {
          const sp = g.members[g.speaker];
          if (sp && sp !== p) lookAt(p, sp.x, sp.y + 1.55 * sp.scale, sp.z, 0.9);
          else lookAt(p, g.cx, p.y + 1.5, g.cz, 0.3);
        }
        if (p.t > p.dur) {
          // the group breaks up and walks off together
          const lead = g.members[0];
          for (const m of g.members) {
            if (!m.active || m.state !== 'talk') continue;
            m.group = null;
            setAct(m, 'none');
            if (m === lead) promoteToWalker(m);
            else {
              m.mode = 'follow';
              m.leader = lead;
              m.side = rng.bool() ? 1 : -1;
              m.state = 'walk';
              m.cruise = lead.cruise;
            }
          }
        }
        break;
      }
      case 'sit':
        p.speed = 0;
        p.vx = p.vz = 0;
        if (p.slot && seatKnocked(p.slot)) {
          // someone sent the chair or bench flying
          p.y = groundAt(p.x, p.z);
          scareOne(p, p.x - Math.sin(p.heading) * 0.5, p.z - Math.cos(p.heading) * 0.5, true);
          break;
        }
        lookAround(p, pl);
        if (p.t > p.dur) {
          p.slot && (p.slot.taken = null);
          p.y = groundAt(p.x, p.z);
          promoteToWalker(p);
          setAct(p, 'none');
        }
        break;
      case 'flee': {
        const v = p.fleeSpeed * (p.t < p.dur ? 1 : clamp(1 - (p.t - p.dur) / 1.5, 0.3, 1));
        const x0 = p.x, z0 = p.z;
        steerFree(p, dt, pl, p.x + p.fleeX * 10, p.z + p.fleeZ * 10, v);
        // running into a fence, hedge or wall: break along it instead of treading in place against it
        const made = dt > 0 ? ((p.x - x0) * p.fleeX + (p.z - z0) * p.fleeZ) / dt : v;
        p.fleeStuck = made < v * 0.3 ? (p.fleeStuck || 0) + dt : 0;
        if (p.fleeStuck > 0.6) {
          const sd = p.id & 1 ? 1 : -1;
          [p.fleeX, p.fleeZ] = [-p.fleeZ * sd, p.fleeX * sd];
          p.fleeStuck = 0;
        }
        p.y += (groundAt(p.x, p.z) - p.y) * Math.min(1, dt * 10);
        if (p.t > p.dur + 1.5) {
          p.state = 'walk';
          setAct(p, 'none');
          promoteToWalker(p);
        }
        break;
      }
      case 'down': {
        const k = Math.exp(-dt * 3.5);
        p.slideX *= k;
        p.slideZ *= k;
        p.x += p.slideX * dt;
        p.z += p.slideZ * dt;
        p.speed = 0;
        p.vx = p.vz = 0;
        if (p.t > p.dur) {
          p.state = 'getup';
          p.t = 0;
        }
        break;
      }
      case 'getup':
        if (p.t > 0.6) {
          p.t = 0;
          if (p.scared > 0) scareOne(p, p.x - Math.sin(p.heading), p.z - Math.cos(p.heading), true);
          else {
            p.state = 'walk';
            promoteToWalker(p);
          }
        }
        break;
    }
    // bumped by the player
    if (pl && p.state !== 'down' && p.state !== 'getup') {
      const dx = p.x - pl.position.x, dz = p.z - pl.position.z, d = Math.hypot(dx, dz);
      if (d < 0.62 && d > 1e-4) {
        const ps = Math.hypot(pl.velocity?.x || 0, pl.velocity?.z || 0);
        if (ps > 5.2) knockdown(p, dx / d, dz / d, ps * 0.6);
        else {
          const push = (0.62 - d) * 0.8;
          if (p.mode === 'path') p.lat = clamp(p.lat + push * Math.sign((dx * -PP.tz + dz * PP.tx) || 1), -p.path.width / 2, p.path.width / 2);
          else {
            p.x += (dx / d) * push;
            p.z += (dz / d) * push;
          }
          if (p.flinch < 0.3 && ps > 1) p.flinch = 1;
          p.lookTimer = 2.5;
        }
      }
    }
    if (p.state === 'walk' || p.state === 'jog') lookAround(p, pl);
  }
  function hasFollowers(p) {
    for (const q of active) if (q.leader === p) return true;
    return false;
  }
  function promoteToWalker(p) {
    const pr = projectToPaths(p.x, p.z, 14);
    if (pr) {
      p.mode = 'path';
      p.path = pr.path;
      p.s = clamp(pr.s, 0.5, pr.path.len - 0.5);
      p.lat = clamp(pr.lat, -pr.path.width / 2 + 0.3, pr.path.width / 2 - 0.3);
      pathPoint(pr.path, pr.s);
      const fx = -Math.sin(p.heading), fz = -Math.cos(p.heading);
      p.dir = PP.tx * fx + PP.tz * fz >= 0 ? 1 : -1;
      if (Math.abs(PP.tx * fx + PP.tz * fz) < 0.3) p.dir = rng.bool() ? 1 : -1;
      p.latT = laneFor(pr.path, p.dir);
      p.state = p.role === 'jogger' ? 'jog' : 'walk';
    } else startWander(p);
  }
  function followLeader(p, dt, pl) {
    const L = p.leader;
    if (!L || !L.active) return promoteFollower(p);
    const lf = [-Math.sin(L.heading), -Math.cos(L.heading)];
    const rx = -lf[1], rz = lf[0];
    const gap = PAIR_GAP * (p.slot2 ? 2 : 1);
    let tx = L.x + rx * p.side * gap - lf[0] * 0.12, tz = L.z + rz * p.side * gap - lf[1] * 0.12;
    if (L.mode === 'path' && L.path) {
      // walk on whichever side of the leader keeps both feet on the sidewalk, never off the curb
      pathPoint(L.path, L.s);
      const [flo, fhi] = latLimAt(L.path, L.s, 0.3, 0.3, L.dir);
      pathPoint(L.path, L.s);
      const lat = (tx - PP.x) * -PP.tz + (tz - PP.z) * PP.tx;
      if (lat < flo || lat > fhi) {
        p.side = -p.side;
        tx = L.x + rx * p.side * gap - lf[0] * 0.12;
        tz = L.z + rz * p.side * gap - lf[1] * 0.12;
        const lat2 = (tx - PP.x) * -PP.tz + (tz - PP.z) * PP.tx;
        if (lat2 < flo || lat2 > fhi) {
          // too narrow to walk abreast: fall in just behind
          tx = L.x - lf[0] * (1.15 + (p.slot2 ? 1.1 : 0));
          tz = L.z - lf[1] * (1.15 + (p.slot2 ? 1.1 : 0));
        }
      }
    }
    const ex = tx - p.x, ez = tz - p.z;
    let vx = L.vx + ex * 2.2, vz = L.vz + ez * 2.2;
    const sp = Math.hypot(vx, vz), maxV = Math.max(2.2, L.speed * 1.4);
    if (sp > maxV) {
      vx *= maxV / sp;
      vz *= maxV / sp;
    }
    // light separation from others
    neighbors(p, (q) => {
      if (q === L || q.leader === L) return;
      const ox = p.x - q.x, oz = p.z - q.z, dd = Math.hypot(ox, oz);
      if (dd < 0.8 && dd > 1e-4) {
        vx += (ox / dd) * (0.8 - dd) * 3;
        vz += (oz / dd) * (0.8 - dd) * 3;
      }
    });
    // companions step around the player and around posts, meters and trunks too
    if (pl) {
      const ox = p.x - pl.position.x, oz = p.z - pl.position.z, dd = Math.hypot(ox, oz);
      if (dd < 1.4 && dd > 1e-4) {
        vx += (ox / dd) * (1.4 - dd) * 3;
        vz += (oz / dd) * (1.4 - dd) * 3;
      }
    }
    obstaclesNear(p.x, p.z, (o) => {
      const ox = p.x - o.x, oz = p.z - o.z, dd = Math.hypot(ox, oz), r = o.r + 0.36;
      if (dd < r && dd > 1e-4) {
        vx += (ox / dd) * (r - dd) * 6;
        vz += (oz / dd) * (r - dd) * 6;
      }
    });
    const nx = p.x + vx * dt, nz = p.z + vz * dt;
    p.speed = Math.hypot(vx, vz);
    if (p.speed > 0.25) moveTo(p, nx, nz, dt);
    else {
      p.x = nx;
      p.z = nz;
      p.vx = vx;
      p.vz = vz;
      p.speed = Math.hypot(vx, vz) < 0.12 ? 0 : p.speed;
      p.turning = turnToward(p, L.state === 'stand' ? headingOf(L.x - p.x, L.z - p.z) * 0.5 + L.heading * 0.5 : L.heading, dt, 2.5) > 0.3;
      if (L.state === 'stand' && p.act === 'none') setAct(p, 'talk');
    }
    if (L.state !== 'stand' && p.act === 'talk') setAct(p, 'none');
    if (L.mode === 'path') p.y = L.y;
    if (L.state === 'flee' || L.state === 'down') scareOne(p, L.x + lf[0], L.z + lf[1], false);
  }
  function lookAt(p, x, y, z, w) {
    const dx = x - p.x, dz = z - p.z;
    const yaw = wrap(headingOf(dx, dz) - p.heading);
    const eye = p.y + 1.58 * p.scale;
    p.lookYawT = yaw;
    p.lookPitchT = Math.atan2(eye - y, Math.hypot(dx, dz));
    p.lookWT = Math.abs(yaw) < 1.6 ? w : 0;
  }
  function lookAround(p, pl) {
    p.lookWT = 0;
    if (p.lookTarget) return lookAt(p, p.lookTarget[0], p.lookTarget[1], p.lookTarget[2], 1);
    if (pl && p.state !== 'talk') {
      const d = Math.hypot(pl.position.x - p.x, pl.position.z - p.z);
      if (d < 7 && ((p.id * 7) % 10 < 5 || (p.lookTimer || 0) > 0)) lookAt(p, pl.position.x, pl.position.y + 1.55, pl.position.z, smooth(7, 3, d));
    }
    if (p.act === 'phone' || p.act === 'photo') p.lookWT = 0;
    else if (p.glanceT > 0 && !(p.lookWT > 0)) {
      // a look down the block or at a passer-by
      p.lookYawT = p.glanceY;
      p.lookPitchT = -0.05;
      p.lookWT = 1;
    }
  }

  function knockdown(p, dirX, dirZ, speed = 4) {
    if (!p.active || p.state === 'down' || p.named) return;
    p.group = null;
    p.leader = null;
    p.mode = 'fixed';
    p.state = 'down';
    p.t = 0;
    p.dur = rng.float(1.1, 1.9);
    const fx = -Math.sin(p.heading), fz = -Math.cos(p.heading);
    p.fallDir = dirX * fx + dirZ * fz > 0 ? -1 : 1; // pushed from behind -> falls forward
    // a short stumble, not a slide across the pavement
    p.slideX = dirX * Math.min(speed * 0.3, 1.4);
    p.slideZ = dirZ * Math.min(speed * 0.3, 1.4);
    p.scared = 1;
    p.act = p.actNext = 'none';
    p.actW = 0;
    writeMask(p);
    ctx.events?.emit?.('peds:knockdown', { ped: p, position: p.position });
  }
  function scareOne(p, sx, sz, force) {
    if (!p.active || p.state === 'down' || p.state === 'getup') return;
    if (p.named) {
      p.flinch = 1;
      p.lookTimer = 3;
      return;
    }
    if (p.state === 'flee' && !force) return;
    let dx = p.x - sx, dz = p.z - sz;
    const d = Math.hypot(dx, dz) || 1;
    dx /= d;
    dz /= d;
    const a = rng.float(-0.6, 0.6), c = Math.cos(a), s = Math.sin(a);
    p.fleeX = dx * c - dz * s;
    p.fleeZ = dx * s + dz * c;
    p.group = null;
    if (p.slot) p.slot.taken = null;
    p.leader = null;
    p.mode = 'free';
    p.state = 'flee';
    p.t = 0;
    p.dur = rng.float(3.5, 7);
    p.fleeSpeed = p.role === 'elder' ? rng.float(1.8, 2.4) : rng.float(4.2, 6.0);
    p.scared = 1;
    p.flinch = 1;
    setAct(p, 'none');
    p.act = 'none';
    p.actW = 0;
    writeMask(p);
  }

  // ---------------------------------------------------------------- animation
  const over = tmp;
  function animate(p, dt) {
    const ar = p.ar;
    // the gait follows the ground speed actually covered (path speed plus lane drift, pair
    // keeping and shoves), so planted feet never skate
    const mdx = p.x - (p.ax ?? p.x), mdz = p.z - (p.az ?? p.z), md = Math.hypot(mdx, mdz);
    p.ax = p.x;
    p.az = p.z;
    if (dt > 0 && md < 1) {
      const vAct = Math.min(md / dt, 6);
      p.vg = (p.vg ?? p.speed) + (vAct - (p.vg ?? p.speed)) * Math.min(1, dt * 10);
    } else p.vg = p.speed;
    const moving = p.state === 'walk' || p.state === 'jog';
    // (the stride is laid out in the model's own units: the figure's scale front to back included)
    const vm = (moving ? Math.max(p.vg, p.speed * 0.6) : p.speed) / (p.scale * (1 + ((p.girth || 1) - 1) * 0.5));
    const { f } = gaitParams(vm, ar.legLen, p.style);
    p.stepping += ((vm > 0.05 || p.turning ? 1 : 0) - p.stepping) * Math.min(1, dt * 6);
    const rate = vm > 0.05 ? f : p.turning ? 1.5 : 0;
    p.phase = (p.phase + rate * dt) % 1;
    p.idleT += dt;
    p.turnLean += (clamp((p.turnRate || 0) * vm * 0.012, -0.15, 0.15) - p.turnLean) * Math.min(1, dt * 5);
    const pose = p.pose;
    locomotion(pose, ar, { phase: p.phase, speed: vm, idleT: p.idleT, style: p.style, turnLean: p.turnLean, lean: 0, stepping: Math.max(p.stepping, smooth(0.04, 0.5, vm)) });
    let upright = true;
    if (p.state === 'sit') {
      clipSit(pose, ar, p.idleT, p.seatH, p.slot && p.slot.lawn ? 3 : p.slot && p.slot.cafe ? 0 : p.id % 3 === 1 ? 1 : 0, p.reach ?? 0.36, p.id);
    } else if (p.state === 'down') {
      clipStagger(pose, ar, smooth(0, 0.3, p.t), p.fallDir, p.t);
      upright = false;
    } else if (p.state === 'getup') {
      clipStagger(pose, ar, 1 - smooth(0, 0.6, p.t), p.fallDir, p.t);
      upright = false;
    }
    if (upright) {
      if (p.actW > 0.01 && p.act !== 'none') {
        over.copy(pose);
        let mask = UPPER_MASK;
        switch (p.act) {
          case 'phone': clipPhone(over, p.actT + p.id * 0.73); break;
          case 'coffee': clipCoffee(over, p.actT + p.id); mask = RIGHT_ARM_MASK; break;
          case 'talk': clipTalk(over, p.actT, p.talkSeed || p.id); break;
          case 'listen': clipListen(over, p.actT, (p.talkSeed || 0) + p.id * 0.37, p.ar.idle); break;
          case 'pockets': clipPockets(over, p.actT + p.id, p.ar.idle); break;
          case 'pockets1': clipPockets(over, p.actT + p.id, p.ar.idle, p.id & 1 ? 1 : -1); break;
          case 'crossed': clipCrossed(over, p.actT + p.id, p.ar.idle); break;
          case 'behind': clipBehind(over, p.actT + p.id, p.ar.idle); break;
          case 'feed': clipFeed(over, p.actT + p.id * 0.7); break;
          case 'photo': clipPhoto(over, p.actT); break;
          case 'wave': clipWave(over, p.actT); mask = RIGHT_ARM_MASK; break;
        }
        blendPose(pose, pose, over, smooth(0, 1, p.actW), mask);
      }
      if (p.carry && p.state !== 'sit') {
        over.copy(pose);
        clipCarry(over, p.carry, p.idleT, p.phase, smooth(0.1, 0.8, vm));
        blendPose(pose, pose, over, 1, p.carry > 0 ? RIGHT_ARM_MASK : LEFT_ARM_MASK);
      }
      if (p.flinch > 0.01) {
        over.copy(pose);
        clipFlinch(over, Math.sin(Math.min(1, p.flinch) * Math.PI * 0.5));
        blendPose(pose, pose, over, Math.min(1, p.flinch * 1.5), UPPER_MASK);
      }
      const k = Math.min(1, dt * 4);
      p.lookYaw += ((p.lookYawT || 0) - p.lookYaw) * k;
      p.lookPitch += ((p.lookPitchT || 0) - p.lookPitch) * k;
      p.lookW += ((p.lookWT || 0) - p.lookW) * k;
      applyLook(pose, p.lookYaw, p.lookPitch, p.lookW);
    }
    poseMatrices(pose, ar, data, renderer.boneOffset(p.row), p.headScale);
  }

  // ---------------------------------------------------------------- named story characters
  const named = new Map();
  function spawnNamed(id, o = {}) {
    const key = String(id).toLowerCase();
    named.get(key)?.remove();
    const preset = { ...(NAMED[key] || { role: 'casual' }), ...(o.outfit || {}) };
    const p = freePed();
    if (!p) return null;
    const keep = rng;
    rng = new RNG(hashString('named:' + key));
    cast(p, preset.role || 'casual', { sex: preset.sex });
    rng = keep;
    if (preset.body) {
      const bi = BODY_ARCHETYPES.findIndex((a) => a.id === preset.body);
      if (bi >= 0) {
        p.body = bi;
        p.ar = ars[bi];
      }
    }
    if (preset.hair) {
      const hi = HEAD_ARCHETYPES.findIndex((h) => h.hair === preset.hair && h.sex === (preset.sex || HEAD_ARCHETYPES[p.head].sex));
      if (hi >= 0) p.head = hi;
    }
    for (const [k, hex] of Object.entries(preset.colors || {})) if (PAL_SLOT[k] != null) color(hex, p.pal, PAL_SLOT[k] * 4, k === 'hair' ? p.pal[7] : 1);
    if (preset.opts) {
      p.optBase = 0;
      for (const op of preset.opts) p.optBase |= bit(op);
    }
    p.x = o.x ?? 0;
    p.z = o.z ?? 0;
    p.y = groundAt(p.x, p.z);
    p.heading = p.faceH = o.heading ?? 0;
    p.mode = 'fixed';
    activate(p);
    p.named = key;
    p.state = 'stand';
    p.dur = Infinity;
    p.act = p.actNext = o.act || 'none';
    p.actW = p.act === 'none' ? 0 : 1;
    p.talkSeed = 3;
    writeMask(p);
    const h = {
      id: key,
      ped: p,
      get position() {
        return p.position;
      },
      get heading() {
        return p.heading;
      },
      setPosition(x, z, heading = p.heading) {
        p.x = x;
        p.z = z;
        p.y = groundAt(x, z);
        p.heading = p.faceH = heading;
        p.position.set(p.x, p.y, p.z);
      },
      setAction(act = 'none') {
        setAct(p, act);
      },
      walkTo(x, z) {
        p.mode = 'free';
        p.state = 'walk';
        p.wx = x;
        p.wz = z;
        return new Promise((res) => (p.onArrive = res));
      },
      lookAt(x, y, z) {
        p.lookTarget = x == null ? null : [x, y, z];
      },
      remove() {
        if (named.get(key) === h) named.delete(key);
        p.named = null;
        p.lookTarget = null;
        p.onArrive = null;
        if (p.active) deactivate(p);
      },
    };
    named.set(key, h);
    return h;
  }

  // ---------------------------------------------------------------- system
  let popTimer = 0;
  const api = {
    name: 'peds', // [perf] system label in error isolation / frame breakdowns (was "anon")
    object: renderer.group,
    get count() {
      return active.length;
    },
    get list() {
      return active;
    },
    nearest(pos, r = Infinity) {
      let best = null, bd = r;
      for (const p of active) {
        const d = Math.hypot(p.x - pos.x, p.z - pos.z);
        if (d < bd) {
          bd = d;
          best = p;
        }
      }
      return best;
    },
    scare(pos, radius = 15) {
      let n = 0;
      for (const p of active) {
        const d = Math.hypot(p.x - pos.x, p.z - pos.z);
        if (d < radius) {
          scareOne(p, pos.x, pos.z, false);
          n++;
        }
      }
      return n;
    },
    impact(pos, radius, vel = { x: 0, z: 0 }) {
      let n = 0;
      const sp = Math.hypot(vel.x || 0, vel.z || 0);
      for (const p of active) {
        const dx = p.x - pos.x, dz = p.z - pos.z, d = Math.hypot(dx, dz);
        if (d >= radius) continue;
        const ux = sp > 0.5 ? vel.x / sp : dx / (d || 1), uz = sp > 0.5 ? vel.z / sp : dz / (d || 1);
        knockdown(p, ux, uz, Math.max(2, sp * 0.5));
        n++;
      }
      if (n) api.scare(pos, radius * 4);
      return n;
    },
    nearby(pos, r = 30) {
      const out = [];
      // [perf] box test first (hypot >= either leg: the same people pass), Math.hypot only near
      for (const p of active) {
        const ex = p.x - pos.x, ez = p.z - pos.z;
        if (ex < r && ex > -r && ez < r && ez > -r && Math.hypot(ex, ez) < r) out.push(p);
      }
      return out;
    },
    spawnNamed,
    /**
     * Seat a gameplay-requested NPC: { x, z, y?, heading? (or rot), seatH?, outfit?, act?, seed? }.
     * The seat faces local -z rotated by heading (the bench/chair convention). Returns a ticket id, or
     * null when an ambient patron already holds that seat (ambient café and bench patrons stay owned
     * here). The sitter stands and flees like any other when the seat is knocked over.
     */
    spawnSeated(o = {}) {
      const x = +o.x, z = +o.z;
      if (!Number.isFinite(x) || !Number.isFinite(z) || seatHeld(x, z, 0.4)) return null;
      let slot = null;
      if (o.snap !== false) {
        // nobody sits on thin air: use the free seat of a placed bench within reach of the request
        let bd = 3;
        for (const b of world.slots?.bench || []) {
          if (!b.placed) continue;
          for (const s of seatsOf(b)) {
            const d = Math.hypot(s.x - x, s.z - z);
            if (d < bd && !s.taken && !seatHeld(s.x, s.z, 0.35)) {
              bd = d;
              slot = s;
            }
          }
        }
      }
      if (slot) slot.mission = true;
      else slot = {
        x, z, y: o.y ?? groundAt(x, z), rot: o.heading ?? o.rot ?? 0, seatH: o.seatH ?? 0.47,
        depth: o.depth ?? 0.08, along: 0, reach: 0.32, taken: null, partner: null, busy: false, mission: true,
      };
      const preset = o.outfit || {};
      const p = spawnSitter(slot, (q) => {
        const keep = rng;
        rng = new RNG(hashString('seat:' + (o.seed ?? x * 31 + z)));
        cast(q, preset.role || rng.pick(['casual', 'student', 'tourist', 'business', 'elder']), { sex: preset.sex });
        rng = keep;
        for (const [k, hex] of Object.entries(preset.colors || {})) if (PAL_SLOT[k] != null) color(hex, q.pal, PAL_SLOT[k] * 4, k === 'hair' ? q.pal[7] : 1);
      });
      if (!p) return null;
      if (o.act) {
        p.act = p.actNext = o.act;
        writeMask(p);
      }
      p.ticket = nextTicket++;
      ticketed.set(p.ticket, p);
      return p.ticket;
    },
    /** Remove a sitter spawned by spawnSeated (accepts the ticket id; a no-op once it has gone). */
    despawn(id) {
      const t = typeof id === 'object' && id ? id.ticket ?? id.id : id;
      const p = ticketed.get(t);
      ticketed.delete(t);
      if (p && p.active && p.ticket === t) {
        if (p.slot) p.slot.taken = null;
        deactivate(p);
      }
    },
    knockdown,
    respawn,
    stats: () => ({ active: active.length, ...renderer.stats }),
    /** Debug: the sidewalk path under (x, z): { width, roadSide, kind, lat, s, len } or null. */
    pathAt(x, z) {
      const pr = projectToPaths(x, z, 10);
      return pr ? { width: pr.path.width, roadSide: pr.path.roadSide, kind: pr.path.kind, lat: pr.lat, s: pr.s, len: pr.path.len, road: pr.path.road } : null;
    },
    update(dt) {
      dt = Math.min(dt, 0.1);
      const pl = ctx.player && ctx.player.object?.visible !== false ? ctx.player : null;
      const [fx, fz] = focusXZ();
      const count = quality().pedestrianCount ?? 60;
      const lod0D = Math.min(20, 8 + count * 0.08);
      const lod1D = count <= 30 ? 30 : 40;
      const cullD = 70 + count * 0.15;
      updateFrustum();
      // population
      popTimer -= dt;
      if (popTimer <= 0 && dt > 0) {
        popTimer = 0.3;
        if (Math.hypot(fx - lastCand[0], fz - lastCand[1]) > 10) {
          refreshCandidates(fx, fz, SPAWN_R);
          lastCand = [fx, fz];
        }
        for (const p of [...active]) {
          const d = Math.hypot(p.x - fx, p.z - fz);
          if (!p.named && !p.shStamp && (d > SPAWN_R + 14 || (d > SPAWN_R + 4 && !inView(p.x, p.z, 200)))) deactivate(p);
          // anyone right at the lens would be cut by the frame or the near plane (walkers cannot
          // always be pushed clear: the sidewalk band holds them): they leave
          // (the wedge is padded well past the frame edges: a figure half out of the frame at the
          // bottom corners reads as a blob at the lens)
          else if (!p.named && !p.shStamp && inCamNear(p.x, p.z, 2.8, 0.8, 1.9)) deactivate(p);
        }
        fillCafes(fx, fz, true);
        fillStateHouse(fx, fz);
        fillHeadhouses(fx, fz, false);
        const n = targetCount() + cafeCount();
        for (let k = 0; k < 4 && active.length < n; k++) spawnOne(fx, fz, 34, SPAWN_R, true);
      }
      buildGrid();
      updateCam(pl);
      if (dt > 0) {
        for (let i = 0; i < active.length; i++) think(active[i], dt, pl);
        separate(pl);
        // the lens check also runs every frame: a fast chase camera closes on people between passes
        if (settleT > 0) {
          settleT -= dt;
          camera.updateMatrixWorld();
        }
        for (let i = active.length - 1; i >= 0; i--) {
          const p = active[i];
          if (!p.named && !p.shStamp && p.state !== 'sit' && inCamNear(p.x, p.z, 2.8, 0.8, 1.9)) deactivate(p);
          else if (settleT > 0 && !p.named && !p.shStamp && cutByFrame(p)) deactivate(p);
        }
      }
      // render
      renderer.begin();
      frameNo++;
      const c = camera.position;
      // LOD by triangle budget: everyone in view starts at the far LOD, then, nearest first, people
      // are raised to the LOD their distance asks for while the crowd's share of the frame allows
      // (a dense sidewalk or a café terrace would otherwise fill the frame with full-detail bodies)
      _vis.length = 0;
      let slack = CROWD_TRIS;
      for (const p of active) {
        p.lodPrev = p.lodNow ?? -1;
        p.lodNow = -1;
        const d = Math.hypot(p.x - c.x, p.z - c.z);
        if (d > (p.shStamp ? 175 : cullD)) continue;
        _sph.center.set(p.x, p.y + 0.9, p.z);
        _sph.radius = d < lod0D ? 3.5 : 1.3; // generous near the camera so off-screen shadows stay
        if (!_fr.intersectsSphere(_sph)) continue;
        p.camD = d;
        p.lodNow = 2;
        slack -= renderer.cost(p.body, p.head, 2);
        _vis.push(p);
      }
      _vis.sort((a, b) => a.camD - b.camD);
      for (const p of _vis) {
        // seated patrons hold still and are few: they keep their full-detail body farther out
        const want = p.camD < (p.state === 'sit' ? lod0D * 1.6 : lod0D) ? 0 : p.camD < lod1D ? 1 : 2;
        const base = renderer.cost(p.body, p.head, 2);
        for (let l = want; l < 2; l++) {
          const extra = renderer.cost(p.body, p.head, l) - base;
          // (a little hysteresis: whoever already has this LOD keeps it through small swings)
          if (extra <= slack + (p.lodPrev === l ? 8000 : 0)) {
            slack -= extra;
            p.lodNow = l;
            break;
          }
        }
      }
      for (const p of active) {
        p.position.set(p.x, p.y, p.z);
        p.lookTimer = Math.max(0, (p.lookTimer || 0) - dt);
        if (p.glanceT > 0) p.glanceT -= dt;
        p.accum += dt;
        if (p.lodNow < 0) continue; // culled (the State House stair reads from across the Common)
        const d = p.camD;
        if (p.state !== 'sit') renderer.blob(p.x, p.y, p.z, p.heading, 0.92 * p.scale, 0.76 * p.scale, 0.8);
        else if (p.slot?.lawn) {
          renderer.blob(p.x, p.y, p.z, p.heading, 0.85 * p.scale, 1.05 * p.scale, 0.62);
          const bk = p.slot.blanket;
          if (bk && bk.frame !== frameNo) {
            bk.frame = frameNo;
            renderer.blanket(bk.x, bk.y, bk.z, bk.rot, bk.w, bk.l, bk.hex);
          }
        }
        const interval = d < 14 ? 0 : d < 28 ? 1 / 30 : d < 45 ? 1 / 20 : d < 70 ? 1 / 12 : 1 / 8;
        if (p.accum >= interval || !p.animated) {
          animate(p, Math.min(p.accum, 0.25));
          p.accum = 0;
          p.animated = true;
        }
        writeMask(p); // cheap compare; picks up sit/stand prop changes
        writeXform(data, p.row * ROW_W * 4, p.x, p.y, p.z, p.heading, p.scale, p.girth || 1, 1 + ((p.girth || 1) - 1) * 0.5);
        if (d < 40 && p.animated) feetShadows(p);
        renderer.add(p.row, p.body, p.head, p.lodNow);
      }
      if (pl && pl.object?.visible !== false) {
        const gy = pl.position.y;
        // the player's contact shadow is tighter than a pedestrian's: a body blob, a core under the
        // stance and a pad per foot, all soft enough that his sun shadow reads as the shadow (and
        // lighter still on the run, when the feet are mostly in the air)
        const run = 1 - 0.5 * clamp(((pl.speed || 0) - 2) / 4, 0, 1);
        renderer.blob(pl.position.x, gy, pl.position.z, pl.heading, 0.7, 0.62, 0.42 * run);
        const bn = pl.bones;
        if (bn && bn.foot_L && bn.toe_L && pl.grounded !== false) {
          let mx = 0, mz = 0;
          for (const [f, t] of [[bn.foot_L, bn.toe_L], [bn.foot_R, bn.toe_R]]) {
            f.getWorldPosition(_fv);
            t.getWorldPosition(_tv);
            const fx = (_fv.x + _tv.x) * 0.5, fz = (_fv.z + _tv.z) * 0.5;
            mx += fx * 0.5;
            mz += fz * 0.5;
            renderer.foot(fx, gy, fz, pl.heading, Math.min(_fv.y - gy - 0.089, _tv.y - gy - 0.022), 1.2, 0.8);
          }
          renderer.blob(mx, gy, mz, pl.heading, 0.4, 0.46, 0.3 * run);
        }
      }
      renderer.end(active.length);
    },
  };

  respawn(hashString('boot'));
  return api;
}
