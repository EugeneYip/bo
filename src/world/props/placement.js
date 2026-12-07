import { POIS, PARKS } from '../mapdata.js';
import { pointInPoly } from '../geom.js';
import { RNG, hash2 } from '../../core/rng.js';
import { RoadIndex, intersectionCorners, walkRoadSide } from './roadindex.js';
import { streetKey } from './atlas.js';
import { ARM_Y } from './models/signals.js';
import { HEADHOUSE, HEADHOUSE_SIGNS, PYLON, ENTRANCE, SHELTER, SHELTER_AD } from './models/transit.js';
import { FENCE_PANEL, BARRICADE, KIOSK, NAMEPOST, SIGN_STAND, HOOP_EDGE } from './models/misc.js';
import { ACORN_HEAD_Y, GAS_HEAD_Y } from './models/lamps.js';
import { AFRAME } from './models/furniture.js';
import { VIEWS } from '../../core/views.js';
import { curbHalf, sideWalkWidth, edgeFrame } from '../roads.js';

// Placement planner. Turns world data (slots, roads, intersections, POIs, parks) into a plan:
//   inst[layer]  -> [{x, y, z, rot, s?:[sx,sy,sz], knock?}]
//   signs/panels -> atlas quads {x, y, z, rot, w, h, front, back}
//   colliders    -> static colliders {kind:'cyl'|'box', ...}
//   lamps        -> lamp head positions (night lights)
//   signals      -> intersections + head bindings for the signal controller
// Everything deterministic (core/rng.js).

const SIDEWALK_Y = 0.15; // fallback walking height when the world has no groundHeight()
const faceRot = (dx, dz) => Math.atan2(-dx, -dz); // rotation.y so local -z faces (dx, dz)
const alignX = (dx, dz) => Math.atan2(-dz, dx); // rotation.y so local +x points along (dx, dz)

const COMMERCIAL = new Set(['downtown', 'financial', 'govcenter', 'chinatown', 'northend', 'copley', 'kenmore', 'backbay', 'seaport']);
const WIRED = new Set(['charlestown', 'cambridge', 'southend', 'fenway']);
const RESIDENTIAL = new Set(['backbay', 'beaconhill', 'southend', 'northend', 'fenway', 'kenmore', 'charlestown', 'southie', 'eastie']);
const TRASH_DAY = new Set(['northend', 'beaconhill', 'southend', 'backbay', 'charlestown', 'southie', 'eastie']);
const PERMIT = { backbay: 'BACK BAY', beaconhill: 'BEACON HILL', southend: 'SOUTH END', northend: 'NORTH END' };

class Occupancy {
  constructor() {
    this.cells = new Map();
  }
  _k(x, z) {
    return Math.floor(x / 4) * 73856093 ^ Math.floor(z / 4) * 19349663;
  }
  free(x, z, r) {
    for (let i = -1; i <= 1; i++) {
      for (let j = -1; j <= 1; j++) {
        const c = this.cells.get(this._k(x + i * 4, z + j * 4));
        if (!c) continue;
        for (const o of c) if (Math.hypot(o.x - x, o.z - z) < o.r + r) return false;
      }
    }
    return true;
  }
  add(x, z, r) {
    const k = this._k(x, z);
    let c = this.cells.get(k);
    if (!c) this.cells.set(k, (c = []));
    c.push({ x, z, r });
  }
}

export function planProps(ctx, opts = {}) {
  const world = ctx.world;
  const density = opts.density ?? 1;
  const rng = new RNG('streetprops-v1');
  const roads = new RoadIndex(world);
  const occ = new Occupancy();
  // tree trunks (vegetation system, else the layout's tree slots) are kept clear of furniture
  const treeOcc = new Occupancy();
  for (const t of ctx.vegetation?.trees || world.slots?.tree || []) treeOcc.add(t.x, t.z, 0.45 * Math.min(1.5, t.scale || 1));
  // crosswalk landings (curb ramps + tactile pads) stay clear
  const keepOut = new Occupancy();
  for (const e of world.roadGraph?.edges || []) {
    if (e.bridge || (!e.cwA && !e.cwB) || !e.cum) continue;
    const hw = curbHalf(e);
    const zones = [];
    if (e.cwA) zones.push([e.setA - 1.2, e.setA + e.cwA + 1.2]);
    if (e.cwB) zones.push([e.length - e.setB - e.cwB - 1.2, e.length - e.setB + 1.2]);
    for (const side of [-1, 1]) {
      const sw = sideWalkWidth(e, side);
      if (sw < 1) continue;
      const depth = Math.min(sw, Math.min(1.6, sw * 0.55) + 0.6);
      for (const [a, b] of zones) {
        for (let sa = Math.max(0, a); sa <= Math.min(e.length, b); sa += 0.8) {
          const f = edgeFrame(e, sa);
          for (let l = 0.3; l <= depth; l += 0.8) keepOut.add(f.x + f.nx * side * (hw + l), f.z + f.nz * side * (hw + l), 0.55);
        }
      }
    }
  }
  const free = (x, z, r) => occ.free(x, z, r) && treeOcc.free(x, z, r) && keepOut.free(x, z, r);
  // building frontage: a lot polygon just behind the sidewalk (falls back to "not park / water")
  const lotGrid = new Map();
  const LOT_CELL = 32;
  for (const lot of world.lots || []) {
    if (!lot.poly?.length) continue;
    let x0 = Infinity, x1 = -Infinity, z0 = Infinity, z1 = -Infinity;
    for (const q of lot.poly) {
      x0 = Math.min(x0, q.x); x1 = Math.max(x1, q.x); z0 = Math.min(z0, q.z); z1 = Math.max(z1, q.z);
    }
    for (let i = Math.floor(x0 / LOT_CELL); i <= Math.floor(x1 / LOT_CELL); i++) {
      for (let j = Math.floor(z0 / LOT_CELL); j <= Math.floor(z1 / LOT_CELL); j++) {
        const k = i * 100003 + j;
        let c = lotGrid.get(k);
        if (!c) lotGrid.set(k, (c = []));
        c.push(lot.poly);
      }
    }
  }
  const inLot = (x, z) => (lotGrid.get(Math.floor(x / LOT_CELL) * 100003 + Math.floor(z / LOT_CELL)) || []).some((poly) => pointInPoly(x, z, poly));
  const hasFrontage = (x, z, nx, nz) =>
    lotGrid.size ? inLot(x + nx * 2.5, z + nz * 2.5) || inLot(x + nx * 5, z + nz * 5) : !inPark(x + nx * 4, z + nz * 4) && !isWater(x + nx * 4, z + nz * 4);
  const inst = {};
  const signs = [];
  const panels = [];
  const colliders = [];
  const lamps = [];
  const noParking = []; // { x, z, r, kind } curb zones where cars must not park
  const knock = [];
  const isWater = (x, z) => (world.isWater ? world.isWater(x, z) : false);
  const gh = (x, z) => (world.groundHeight ? world.groundHeight(x, z) : 0) || 0;
  // Props stand on whatever groundHeight() reports once it reports raised sidewalks. A world that
  // draws curbs but reports 0 there (the placeholder) falls back to the sidewalk's own y.
  const swProbe = (world.sidewalks || []).filter((s) => s.pts?.length >= 2 && !(s.y > 1)).slice(0, 12);
  const reportsCurb = swProbe.some((s) => gh((s.pts[0].x + s.pts[1].x) / 2, (s.pts[0].z + s.pts[1].z) / 2) > 0.05);
  const swY = typeof swProbe[0]?.y === 'number' ? swProbe[0].y : SIDEWALK_Y;
  const walkY = reportsCurb ? gh : (x, z) => Math.max(gh(x, z), swY);
  // Keep the named gameplay views clear: the player spot and the trailing third-person camera.
  const viewKeep = Object.values(VIEWS)
    .map((v) => v.player || v.vehicle)
    .filter(Boolean)
    .map((p) => ({ x: p.x, z: p.z, bx: Math.sin(p.heading || 0) * 6, bz: Math.cos(p.heading || 0) * 6, pad: 0 }));
  // fixed-camera views: the near part of the frustum (6 m ahead of the lens) is kept wider
  for (const v of Object.values(VIEWS)) {
    if (!v.camera?.pos || !v.camera?.target) continue;
    const [cx, , cz] = v.camera.pos, [tx, , tz] = v.camera.target;
    const L = Math.hypot(tx - cx, tz - cz) || 1;
    viewKeep.push({ x: cx, z: cz, bx: ((tx - cx) / L) * 6, bz: ((tz - cz) / L) * 6, pad: 1.0 });
  }
  // fixed-camera views: nothing may stand where the lens is
  for (const v of Object.values(VIEWS)) if (v.camera?.pos) occ.add(v.camera.pos[0], v.camera.pos[2], 0.9);
  const nearView = (x, z, r = 3) =>
    viewKeep.some((v) => {
      const t = Math.max(0, Math.min(1, ((x - v.x) * v.bx + (z - v.z) * v.bz) / 36));
      return Math.hypot(x - v.x - v.bx * t, z - v.z - v.bz * t) < r + v.pad;
    });
  const district = (x, z) => world.districtAt?.(x, z)?.id || null;
  // Cafe furniture, planters, racks and other curbside furniture stand only on paved sidewalks and
  // plazas: never on the roadway, asphalt paths or parking, grass, lots or bridges.
  const PAVED = new Set(['brick', 'cobble', 'granite']);
  // Drive lanes across a road (|offset| from the centerline), mirroring roads.laneLayout: nothing
  // that stands on the ground may intrude on them.
  const driveBand = (r) => {
    const W = r.w, M = r.median || 0, park = r.parking ? 2.3 : 0.35, lanes = r.lanes || 2;
    if (r.oneway) {
      const n = Math.max(1, lanes), lw = Math.max(2.8, Math.min(3.8, (W - park * 2) / n));
      return [0, (n * lw) / 2];
    }
    const per = Math.max(1, Math.floor(lanes / 2)), lw = Math.max(2.6, Math.min(3.7, ((W - M) / 2 - park) / per));
    return [M / 2, M / 2 + per * lw];
  };
  // The vehicles' own lane graph: every travel lane and junction turn connector (the swept path
  // through the corner radius), with its width and height, in an 8 m segment grid.
  const LCELL = 8;
  const laneGrid = new Map();
  for (const L of world.roadGraph?.lanes || []) {
    const P = L.pts;
    if (!P || P.length < 2) continue;
    const hw = (L.width || 3.2) / 2;
    for (let i = 1; i < P.length; i++) {
      const a = P[i - 1], b = P[i];
      const s = { ax: a.x, az: a.z, ay: a.y ?? 0, bx: b.x, bz: b.z, by: b.y ?? 0, hw };
      for (let gx = Math.floor((Math.min(a.x, b.x) - hw - 1) / LCELL); gx <= Math.floor((Math.max(a.x, b.x) + hw + 1) / LCELL); gx++) {
        for (let gz = Math.floor((Math.min(a.z, b.z) - hw - 1) / LCELL); gz <= Math.floor((Math.max(a.z, b.z) + hw + 1) / LCELL); gz++) {
          const k = gx * 100003 + gz;
          if (!laneGrid.has(k)) laneGrid.set(k, []);
          laneGrid.get(k).push(s);
        }
      }
    }
  }
  /** true when (x, z) at height y lies within a graph lane's half width + pad (same level only) */
  const inGraphLane = (x, z, pad = 0.15, y = gh(x, z)) => {
    const c = laneGrid.get(Math.floor(x / LCELL) * 100003 + Math.floor(z / LCELL));
    if (!c) return false;
    for (const s of c) {
      const sx = s.bx - s.ax, sz = s.bz - s.az;
      const t = Math.max(0, Math.min(1, ((x - s.ax) * sx + (z - s.az) * sz) / (sx * sx + sz * sz || 1)));
      const dx = x - s.ax - sx * t, dz = z - s.az - sz * t;
      if (dx * dx + dz * dz < (s.hw + pad) * (s.hw + pad) && Math.abs(y - (s.ay + (s.by - s.ay) * t)) < 2.5) return true;
    }
    return false;
  };
  // signal poles stand at the corner: step one that falls inside a turn connector's swept path
  // back from the junction (arms and heads are built from the moved position)
  const clearPole = (x, z, cx, cz) => {
    if (!inGraphLane(x, z, 0.35)) return { x, z };
    const L = Math.hypot(x - cx, z - cz) || 1, ux = (x - cx) / L, uz = (z - cz) / L;
    for (let d = 0.25; d <= 4; d += 0.25) {
      const qx = x + ux * d, qz = z + uz * d;
      if (!inGraphLane(qx, qz, 0.35) && !(lotGrid.size && inLot(qx, qz))) return { x: qx, z: qz };
    }
    return null; // no clear spot on this corner: the junction keeps its other poles
  };
  const inDriveLane = (x, z, pad = 0.15) => {
    if (inGraphLane(x, z, pad)) return true;
    const n = roads.nearest(x, z, (r) => !r.bridge && r.type !== 'highway', 30);
    if (!n) return false;
    const [a, b] = driveBand(n.road);
    return n.d + pad > a && n.d - pad < b;
  };
  const onWalkway = (x, z) => {
    if (!world.groundClassAt || !world.surfaceAt) return true;
    const c = world.groundClassAt(x, z);
    return (c === 'sidewalk' || c === 'ground') && PAVED.has(world.surfaceAt(x, z));
  };
  const inPark = (x, z, ids = null) => PARKS.some((p) => (!ids || ids.includes(p.id)) && pointInPoly(x, z, p.poly));
  // Oriented footprints (half extents along local x and z) of street furniture. Every placed piece
  // registers one; optional pieces (bikes, sandwich boards, news boxes, bins, planters, trash bags,
  // benches, cafe sets) only go down where they keep a clearance from everything placed before them.
  const FOOT = {
    bike: [0.3, 0.89], bikeHoop: [0.42, 0.05], aframe: [0.31, 0.3], planter: [0.83, 0.43], compactor: [0.33, 0.34],
    compactorBlue: [0.33, 0.34], newsrowA: [0.75, 0.25], newsrowB: [0.75, 0.25], bench: [0.92, 0.32], trashBags: [0.75, 0.52],
    fireAlarm: [0.15, 0.15], hydrant: [0.22, 0.22], mailbox: [0.3, 0.3], meter: [0.12, 0.12], paystation: [0.25, 0.2],
    cafeTable: [0.38, 0.38], cafeChair: [0.24, 0.24], dockPost: [0.12, 0.3], bikeKiosk: [0.4, 0.2], statue: [0.75, 0.75],
  };
  const BIKE_IGNORE = new Set(['bikeHoop', 'dockPost']); // a parked bike leans on its own rack
  const FCELL = 6;
  const feet = new Map();
  const fkey = (i, j) => i * 73856 + j;
  const rect = (layer, x, z, rot, hx, hz) => ({ layer, x, z, c: Math.cos(rot), s: Math.sin(rot), hx, hz });
  // separating-axis test of two oriented rectangles, one grown by the clearance
  const overlaps = (a, b, clear) => {
    const dx = b.x - a.x, dz = b.z - a.z;
    for (const [ux, uz] of [[a.c, -a.s], [a.s, a.c], [b.c, -b.s], [b.s, b.c]]) {
      const ra = a.hx * Math.abs(a.c * ux - a.s * uz) + a.hz * Math.abs(a.s * ux + a.c * uz);
      const rb = b.hx * Math.abs(b.c * ux - b.s * uz) + b.hz * Math.abs(b.s * ux + b.c * uz);
      if (Math.abs(dx * ux + dz * uz) > ra + rb + clear) return false;
    }
    return true;
  };
  const cells = (f, pad, cb) => {
    const r = Math.hypot(f.hx, f.hz) + pad;
    for (let i = Math.floor((f.x - r) / FCELL); i <= Math.floor((f.x + r) / FCELL); i++) {
      for (let j = Math.floor((f.z - r) / FCELL); j <= Math.floor((f.z + r) / FCELL); j++) cb(fkey(i, j));
    }
  };
  const addFoot = (f) => cells(f, 0, (k) => {
    const c = feet.get(k);
    if (c) c.push(f);
    else feet.set(k, [f]);
  });
  const fitsRect = (f, clear = 0.15, ignore = null) => {
    let ok = true;
    cells(f, clear, (k) => {
      if (!ok) return;
      for (const o of feet.get(k) || []) {
        if (!(ignore && ignore.has(o.layer)) && overlaps(f, o, clear)) {
          ok = false;
          return;
        }
      }
    });
    return ok;
  };
  const footOf = (layer, x, z, rot, sc) => {
    const F = FOOT[layer];
    return F ? rect(layer, x, z, rot, F[0] * (sc ? sc[0] : 1), F[1] * (sc ? sc[2] : 1)) : null;
  };
  const put = (layer, x, y, z, rot, extra = {}) => {
    const f = footOf(layer, x, z, rot, extra.s);
    if (f) addFoot(f);
    (inst[layer] ||= []).push({ x, y, z, rot, ...extra });
    return inst[layer].length - 1;
  };
  const tryPut = (layer, x, y, z, rot, extra = {}, clear = 0.15, ignore = null) => {
    const f = footOf(layer, x, z, rot, extra.s);
    if (f && !fitsRect(f, clear, ignore)) return false;
    put(layer, x, y, z, rot, extra);
    return true;
  };
  const sign = (list, x, y, z, rot, w, h, front, back = front, pitch = 0) => list.push({ x, y, z, rot, w, h, front, back, pitch });
  const cyl = (x, y, z, r, h) => colliders.push({ kind: 'cyl', x, y, z, r, h });
  const box = (x, y, z, hx, hy, hz, rot = 0) => colliders.push({ kind: 'box', x, y, z, hx, hy, hz, rot });
  const onRoad = (x, z, margin = 0.3) => {
    const n = roads.nearest(x, z, (r) => !r.bridge, 30);
    return n && n.d < n.road.w / 2 + margin;
  };
  const nearIntersection = (x, z, extra = 6) => {
    const n = roads.nearestIntersection(x, z, 60);
    if (!n) return false;
    const w = Math.max(...n.it.arms.map((a) => a.road.w));
    return n.d < w / 2 + extra;
  };

  // ---------------------------------------------------------------- signals
  const intersections = [];
  const signalHeads = []; // { idx, inter, axis }
  const pedHeads = [];
  const slotSignals = world.slots?.signal || [];
  const G = world.roadGraph;
  const graphSignals = !!(G?.nodes?.length && slotSignals.some((s) => s.node != null && G.nodes[s.node]?.signal));
  const interOf = new Map();
  if (!graphSignals) {
  for (const s of slotSignals) {
    const n = roads.nearestIntersection(s.x, s.z, 40);
    if (!n) continue;
    let rec = interOf.get(n.it);
    if (!rec) {
      const roadsHere = [...new Set(n.it.arms.map((a) => a.road))];
      const node = world.roadGraph?.nodes?.find((nd) => nd.signal && Math.hypot(nd.x - n.it.x, nd.z - n.it.z) < 15);
      const phase = typeof node?.signal?.phase === 'number' ? node.signal.phase : hash2(Math.round(n.it.x), Math.round(n.it.z), 7) * 34;
      rec = { id: intersections.length, x: n.it.x, z: n.it.z, it: n.it, roads: roadsHere, phase, node: node || null, poles: [] };
      rec.axisOf = (road) => Math.max(0, roadsHere.indexOf(road)) % 2;
      intersections.push(rec);
      interOf.set(n.it, rec);
    }
    if (rec.poles.some((p) => Math.hypot(p.x - s.x, p.z - s.z) < 4)) continue;
    const q = clearPole(s.x, s.z, rec.x, rec.z);
    if (q) rec.poles.push(q);
  }
  for (const rec of intersections) {
    const C = rec;
    for (const P of rec.poles) {
      const rx = P.x - C.x, rz = P.z - C.z;
      // pick the approach arm whose traffic sees this pole on its far-right
      let best = null, bestScore = -Infinity;
      for (const arm of rec.it.arms) {
        const mx = -arm.dx, mz = -arm.dz; // traffic heading into the intersection from this arm
        const rgx = -mz, rgz = mx; // right of travel
        const along = rx * mx + rz * mz; // >0: beyond the centre (far side)
        const perp = rx * rgx + rz * rgz; // >0: right side
        const score = (along > 0 ? 2 : 0) + (perp > 0 ? 1 : 0) + Math.min(perp, 6) * 0.01;
        if (score > bestScore) {
          bestScore = score;
          best = { arm, mx, mz, rgx, rgz, perp };
        }
      }
      if (!best) continue;
      const road = best.arm.road;
      const y = walkY(P.x, P.z);
      const armDx = -best.rgx * Math.sign(best.perp || 1), armDz = -best.rgz * Math.sign(best.perp || 1);
      const dPerp = Math.abs(best.perp);
      const armLen = Math.max(2.5, Math.min(12, dPerp - 0.4));
      const poleRot = faceRot(armDx, armDz);
      put('signalPole', P.x, y, P.z, poleRot);
      put('signalArm', P.x, y + ARM_Y, P.z, poleRot, { s: [1, 1, armLen] });
      occ.add(P.x, P.z, 0.6);
      cyl(P.x, y, P.z, 0.2, 6.8);
      const axis = rec.axisOf(road);
      const headRot = faceRot(-best.mx, -best.mz);
      const perDir = Math.max(1, Math.floor(road.lanes / 2));
      const laneW = (road.w - road.median) / Math.max(2, road.lanes);
      let minD = armLen;
      for (let i = 0; i < perDir; i++) {
        const off = road.median / 2 + laneW * (i + 0.5);
        const d = Math.max(1.4, Math.min(armLen - 0.15, dPerp - off));
        minD = Math.min(minD, d);
        const idx = put('signalHead', P.x + armDx * d, y + ARM_Y - 0.03, P.z + armDz * d, headRot);
        signalHeads.push({ idx, inter: rec.id, phase: axis });
      }
      // near-side pole-mounted head
      {
        const idx = put('signalHead', P.x - best.mx * 0.25, y + 3.95, P.z - best.mz * 0.25, headRot);
        signalHeads.push({ idx, inter: rec.id, phase: axis });
      }
      // overhead street-name sign for the cross street
      const cross = rec.roads.find((r) => r !== road);
      if (cross && minD > 2.6) {
        const d = Math.max(1.3, minD - 1.35);
        sign(signs, P.x + armDx * d, y + ARM_Y - 0.36, P.z + armDz * d, alignX(armDx, armDz) + 0, 1.9, 0.42, streetKey(cross.name));
      }
      // pedestrian heads: across the approach road (walk with the cross axis) and across the cross road
      const pa = [
        [armDx, armDz, 1 - axis],
        [-best.mx, -best.mz, axis],
      ];
      for (const [fx, fz, ax] of pa) {
        const idx = put('pedHead', P.x + fx * 0.2, y + 2.65, P.z + fz * 0.2, faceRot(fx, fz));
        pedHeads.push({ idx, inter: rec.id, crossPhase: 1 - ax });
      }
    }
  }
  // synthetic two-phase plans for the controller
  for (const rec of intersections) {
    const cycle = 2 * (14 + 3.2 + 1.6);
    rec.sig = { phases: [{ green: 14, yellow: 3.2 }, { green: 14, yellow: 3.2 }], allRed: 1.6, cycle, offset: rec.phase };
    rec.arms = rec.it.arms.map((a) => {
      const cross = rec.it.arms.filter((b) => b.road !== a.road).reduce((m, b) => Math.max(m, b.road.w), 8);
      return { edge: null, dx: a.dx, dz: a.dz, phase: rec.axisOf(a.road), stop: cross / 2 + 2.5, halfW: a.road.w / 2 };
    });
  }
  } else {
    placeGraphSignals();
  }

  // Signals on the layout's junctions: one mast arm per approach on its far-right corner pole,
  // a head over every approach lane, the cross-street blade on the arm, pedestrian heads for the
  // two crosswalks at each corner. Phases are the node's own signal plan.
  function placeGraphSignals() {
    const byNode = new Map();
    for (const s of slotSignals) {
      const node = G.nodes[s.node];
      if (!node?.signal || !node.inc?.length) continue;
      let rec = byNode.get(node.id);
      if (!rec) {
        const arms = node.inc.map((it) => {
          const e = G.edges[it.edge];
          const lay = e.layout || { fwd: [], back: [] };
          const app = (it.out === 1 ? lay.back : lay.fwd) || [];
          const stop = (it.out === 1 ? (e.setA || 0) + (e.cwA || 0) : (e.setB || 0) + (e.cwB || 0)) + 1.0;
          const phase = node.signal.phases.findIndex((ph) => ph.edges?.includes(it.edge));
          return { edge: it.edge, e, name: e.name, dx: it.d.x, dz: it.d.z, app: app.map((o) => Math.abs(o)), stop, halfW: e.width / 2, phase };
        });
        rec = { id: intersections.length, x: node.x, z: node.z, node, arms, sig: node.signal, poles: [], roads: [...new Set(arms.map((a) => a.name))] };
        intersections.push(rec);
        byNode.set(node.id, rec);
      }
      if (rec.poles.some((q) => Math.hypot(q.x - s.x, q.z - s.z) < 3)) continue;
      const q = clearPole(s.x, s.z, rec.x, rec.z);
      if (q) rec.poles.push({ ...q, used: false, built: false });
    }
    const perpArm = (rec, arm) => {
      let best = null, bd = 0.35;
      for (const b of rec.arms) {
        if (b === arm || b.phase < 0) continue;
        const c = Math.abs(arm.dx * b.dz - arm.dz * b.dx) - (b.name === arm.name ? 1 : 0);
        if (c > bd) {
          bd = c;
          best = b;
        }
      }
      return best;
    };
    const buildPole = (P) => {
      if (P.built) return P.y;
      P.built = true;
      P.y = walkY(P.x, P.z);
      occ.add(P.x, P.z, 0.6);
      cyl(P.x, P.y, P.z, 0.2, 6.8);
      return P.y;
    };
    for (const rec of intersections) {
      for (const arm of rec.arms) {
        if (!arm.app.length || arm.phase < 0) continue;
        const mx = -arm.dx, mz = -arm.dz, rgx = -mz, rgz = mx;
        const farLane = Math.max(...arm.app);
        let best = null, bs = -Infinity;
        for (const P of rec.poles) {
          const rx = P.x - rec.x, rz = P.z - rec.z;
          const along = rx * mx + rz * mz, perp = rx * rgx + rz * rgz;
          if (perp < farLane * 0.5) continue; // must stand right of the approach lanes
          const score = (along > 0 ? 10 : 0) - (P.used ? 30 : 0) - Math.abs(along) * 0.02;
          if (score > bs) {
            bs = score;
            best = { P, along, perp };
          }
        }
        if (!best) continue;
        const { P, perp } = best;
        const y = buildPole(P);
        const headRot = faceRot(arm.dx, arm.dz);
        if (!P.used) {
          P.used = true;
          const armDx = -rgx, armDz = -rgz;
          const reach = Math.max(...arm.app.map((o) => perp - o));
          const armLen = Math.max(2.5, Math.min(12, reach + 0.7));
          const poleRot = faceRot(armDx, armDz);
          put('signalPole', P.x, y, P.z, poleRot);
          put('signalArm', P.x, y + ARM_Y, P.z, poleRot, { s: [1, 1, armLen] });
          let minD = armLen;
          for (const o of arm.app.slice(0, 4)) {
            const d = Math.max(1.4, Math.min(armLen - 0.15, perp - o));
            minD = Math.min(minD, d);
            const idx = put('signalHead', P.x + armDx * d, y + ARM_Y - 0.03, P.z + armDz * d, headRot);
            signalHeads.push({ idx, inter: rec.id, phase: arm.phase });
          }
          const cross = perpArm(rec, arm);
          if (cross && cross.name !== arm.name && minD > 2.6) {
            const d = Math.max(1.3, minD - 1.35);
            sign(signs, P.x + armDx * d, y + ARM_Y - 0.36, P.z + armDz * d, alignX(armDx, armDz), 1.9, 0.42, streetKey(cross.name));
          }
        }
        // pole-mounted head for the same approach
        const idx = put('signalHead', P.x + arm.dx * 0.25, y + 3.95, P.z + arm.dz * 0.25, headRot);
        signalHeads.push({ idx, inter: rec.id, phase: arm.phase });
      }
      // every corner pole: plain pole if it carries no arm, pedestrian heads for both crosswalks
      for (const P of rec.poles) {
        const y = buildPole(P);
        if (!P.used) put('signalPole', P.x, y, P.z, 0);
        const rx = P.x - rec.x, rz = P.z - rec.z;
        const pa = Math.atan2(rz, rx);
        // the two arms bracketing this corner
        let lo = null, hi = null, dlo = Infinity, dhi = Infinity;
        for (const a of rec.arms) {
          let d = Math.atan2(a.dz, a.dx) - pa;
          d = Math.atan2(Math.sin(d), Math.cos(d));
          if (d < 0 && -d < dlo) {
            dlo = -d;
            lo = a;
          } else if (d >= 0 && d < dhi) {
            dhi = d;
            hi = a;
          }
        }
        for (const a of [lo, hi]) {
          if (!a || a.phase < 0) continue;
          const t = rx * a.dx + rz * a.dz;
          let fx = -(rx - a.dx * t), fz = -(rz - a.dz * t);
          const l = Math.hypot(fx, fz);
          if (l < 0.5) continue;
          fx /= l;
          fz /= l;
          const idx = put('pedHead', P.x + fx * 0.2, y + 2.65, P.z + fz * 0.2, faceRot(fx, fz));
          pedHeads.push({ idx, inter: rec.id, crossPhase: a.phase });
        }
      }
    }
  }

  // ---------------------------------------------------------------- street lamps
  for (const s0 of world.slots?.lamp || []) {
    let s = s0;
    if (nearView(s.x, s.z, 1.1)) {
      const n0 = roads.nearest(s.x, s.z, (rd) => !rd.bridge, 30);
      const tx = n0 ? n0.tx : 1, tz = n0 ? n0.tz : 0;
      s = null;
      for (const o of [2, -2, 3.5, -3.5, 5, -5]) {
        const q = { ...s0, x: s0.x + tx * o, z: s0.z + tz * o };
        if (!nearView(q.x, q.z, 1.1) && !onRoad(q.x, q.z, 0.25)) {
          s = q;
          break;
        }
      }
      if (!s) continue;
    }
    // hand-set spacing: each post stands up to +-1.1 m off the regular pitch along the curb
    {
      const n0 = roads.nearest(s.x, s.z, (rd) => !rd.bridge, 30);
      const j = (hash2(Math.round(s0.x * 3), Math.round(s0.z * 3), 59) - 0.5) * 2.2;
      if (n0 && Math.abs(j) > 0.15) {
        const q = { ...s, x: s.x + n0.tx * j, z: s.z + n0.tz * j };
        if (!onRoad(q.x, q.z, 0.25) && !nearView(q.x, q.z, 1.1) && free(q.x, q.z, 0.9) && !inDriveLane(q.x, q.z, 0.4) && !isWater(q.x, q.z)) s = q;
      }
    }
    if (isWater(s.x, s.z) || !occ.free(s.x, s.z, 0.9)) continue;
    const n = roads.nearest(s.x, s.z, null, 40);
    const d = district(s.x, s.z);
    const gas = (n && n.road.type === 'lane') || d === 'beaconhill';
    const y = walkY(s.x, s.z);
    const rot = s.rot ?? 0;
    put(gas ? 'gaslamp' : 'acorn', s.x, y, s.z, rot);
    occ.add(s.x, s.z, 0.5);
    cyl(s.x, y, s.z, gas ? 0.12 : 0.16, gas ? 2.9 : 4.4);
    lamps.push({ x: s.x, y: y + (gas ? GAS_HEAD_Y : ACORN_HEAD_Y), z: s.z, gas, ground: y });
  }

  // ---------------------------------------------------------------- Commonwealth Avenue mall
  // benches facing the central path between the elms, acorn lamps along it, and a few generic
  // bronze figures on granite plinths at block ends (path splits around them)
  {
    const mallView = VIEWS.commave_mall?.player || { x: -650, z: -60 };
    const ends = [];
    for (const road of roads.roads) {
      if (road.type !== 'boulevard' || (road.median || 0) < 8 || road.bridge) continue;
      const pts = road.pts;
      for (let i = 1; i < pts.length; i++) {
        const a = pts[i - 1], b = pts[i];
        const L = Math.hypot(b.x - a.x, b.z - a.z);
        if (L < 30) continue;
        const tx = (b.x - a.x) / L, tz = (b.z - a.z) / L, nx = -tz, nz = tx;
        let k = 0;
        for (let d = 13; d < L - 13; d += 8, k++) {
          const side = k % 2 ? 1 : -1;
          const h = hash2(Math.round(a.x + tx * d), Math.round(a.z + tz * d), 71);
          const cx = a.x + tx * d, cz = a.z + tz * d;
          if (k % 3 === 2) {
            // lamp at the path edge, slid along the path past elms, pitch varying a little
            const o = [h * 2 - 1, 2.2, -2.2, 3.6, -3.6].find((u) => {
              const qx = cx + tx * u + nx * side * 2.35, qz = cz + tz * u + nz * side * 2.35;
              return free(qx, qz, 0.7) && !nearView(qx, qz, 1.1) && !viewKeep.some((v) => Math.hypot(qx - v.x, qz - v.z) < 7);
            });
            if (o === undefined) continue;
            const x = cx + tx * o + nx * side * 2.35, z = cz + tz * o + nz * side * 2.35;
            const y = walkY(x, z);
            put('acorn', x, y, z, 0);
            occ.add(x, z, 0.5);
            cyl(x, y, z, 0.16, 4.4);
            lamps.push({ x, y: y + ACORN_HEAD_Y, z, gas: false, ground: y });
          } else if (h < 0.8) {
            // slide along the path past elms
            const o = [0, 2.5, -2.5, 4].find((u) => {
              const qx = cx + tx * u + nx * side * 2.6, qz = cz + tz * u + nz * side * 2.6;
              return free(qx, qz, 0.95) && !nearView(qx, qz, 1.0);
            });
            if (o === undefined) continue;
            const x = cx + tx * o + nx * side * 2.6, z = cz + tz * o + nz * side * 2.6;
            const y = walkY(x, z);
            const rot = faceRot(-nx * side, -nz * side);
            const slot = { x, z, y, rot, heading: rot, seatH: 0.45, placed: true, source: 'props-mall' };
            put('bench', x, y, z, rot, { knock: true, slot });
            if (world.slots) (world.slots.bench ||= []).push(slot);
            occ.add(x, z, 1.0);
            // a litter bin at the end of some benches
            if (h < 0.4) {
              const bs = h < 0.2 ? 1 : -1;
              const bx = x + tx * bs * 1.45, bz = z + tz * bs * 1.45;
              if (free(bx, bz, 0.42) && !nearView(bx, bz, 1.0) && tryPut('compactor', bx, walkY(bx, bz), bz, rot, { knock: true }, 0.1)) occ.add(bx, bz, 0.45);
            }
          }
        }
        // low iron hoop edging along both lawns behind the benches (gaps at trees and furniture)
        for (const side of [-1, 1]) {
          for (let d = 9; d < L - 9; d += HOOP_EDGE) {
            const x = a.x + tx * (d + HOOP_EDGE / 2) + nx * side * 3.35, z = a.z + tz * (d + HOOP_EDGE / 2) + nz * side * 3.35;
            const clear = (u) => treeOcc.free(x + tx * u, z + tz * u, 0.3) && keepOut.free(x + tx * u, z + tz * u, 0.3);
            if (!clear(0) || !clear(0.9) || !clear(-0.9) || nearView(x, z, 1.5) || inDriveLane(x, z, 0.6)) continue;
            put('hoopEdge', x, walkY(x, z), z, alignX(tx, tz));
          }
        }
        // both block ends, with the direction pointing into this block
        ends.push({ x: a.x, z: a.z, tx, tz, L }, { x: b.x, z: b.z, tx: -tx, tz: -tz, L });
      }
    }
    // statue positions: 9.5 m into a block from a crossing, nearest to the mall view, one per crossing
    const cand = ends
      .map((e) => {
        const it = roads.nearestIntersection(e.x, e.z, 12);
        const d = Math.max(9.5, it ? Math.max(...it.it.arms.map((a) => a.road.w)) / 2 + 5.5 : 0);
        return { ...e, d, sx: e.x + e.tx * d, sz: e.z + e.tz * d };
      })
      .filter((e) => e.d < e.L * 0.4);
    cand.sort((p, q) => Math.hypot(p.sx - mallView.x, p.sz - mallView.z) - Math.hypot(q.sx - mallView.x, q.sz - mallView.z));
    const usedX = [];
    let placedStatues = 0;
    for (const e of cand) {
      if (placedStatues >= 3) break;
      if (usedX.some((u) => Math.hypot(u.x - e.x, u.z - e.z) < 20)) continue;
      const x = e.sx, z = e.sz;
      if (!occ.free(x, z, 1.2) || nearView(x, z, 2) || nearIntersection(x, z, 4)) continue;
      usedX.push({ x: e.x, z: e.z });
      placedStatues++;
      const y = walkY(x, z);
      const rot = faceRot(-e.tx, -e.tz); // looks toward the cross street
      put('statue', x, y, z, rot);
      box(x, y + 1.2, z, 0.95, 1.4, 0.95, rot);
      occ.add(x, z, 1.4);
    }
  }

  // ---------------------------------------------------------------- park footpaths
  // Benches facing the path, acorn lamps alternating sides and a bin beside some benches, at the
  // path edge on the grass (never on footbridges, in lanes or on the view start spots).
  const parkTrees = world.slots?.parkTree || [];
  for (const park of PARKS) {
    if (!park.paths || (park.kind !== 'park' && park.kind !== 'garden')) continue;
    let k = 0;
    for (const path of park.paths) {
      const pts = path.pts, hw = path.w / 2;
      for (let i = 1; i < pts.length; i++) {
        const a = pts[i - 1], b = pts[i];
        const L = Math.hypot(b.x - a.x, b.z - a.z);
        if (L < 20) continue;
        const tx = (b.x - a.x) / L, tz = (b.z - a.z) / L, nx = -tz, nz = tx;
        for (let d = 10; d < L - 10; d += 13, k++) {
          const side = k % 2 ? 1 : -1;
          const cx = a.x + tx * d, cz = a.z + tz * d;
          const h = hash2(Math.round(cx), Math.round(cz), 83);
          const ok = (x, z, r) =>
            pointInPoly(x, z, park.poly) && !isWater(x, z) && gh(x, z) < 0.4 && free(x, z, r) && !onRoad(x, z, 1.5) && !inDriveLane(x, z, 1) &&
            !nearView(x, z, r + 1) && !viewKeep.some((v) => Math.hypot(x - v.x, z - v.z) < 6) &&
            !parkTrees.some((t) => Math.abs(t.x - x) < r + 1.1 && Math.abs(t.z - z) < r + 1.1);
          if (k % 3 === 0) {
            const x = cx + nx * side * (hw + 0.45), z = cz + nz * side * (hw + 0.45);
            if (!ok(x, z, 0.7)) continue;
            const y = gh(x, z);
            put('acorn', x, y, z, 0);
            occ.add(x, z, 0.5);
            cyl(x, y, z, 0.16, 4.4);
            lamps.push({ x, y: y + ACORN_HEAD_Y, z, gas: false, ground: y });
          } else if (h < 0.8) {
            const x = cx + nx * side * (hw + 0.7), z = cz + nz * side * (hw + 0.7);
            if (!ok(x, z, 1.0)) continue;
            const y = gh(x, z);
            const rot = faceRot(-nx * side, -nz * side);
            const slot = { x, z, y, rot, heading: rot, seatH: 0.45, placed: true, source: 'props-park' };
            if (!tryPut('bench', x, y, z, rot, { knock: true, slot }, 0.2)) continue;
            if (world.slots) (world.slots.bench ||= []).push(slot);
            occ.add(x, z, 1.0);
            if (h < 0.3) {
              const bx = x + tx * 1.45, bz = z + tz * 1.45;
              if (ok(bx, bz, 0.45) && tryPut('compactor', bx, gh(bx, bz), bz, rot, { knock: true }, 0.1)) occ.add(bx, bz, 0.45);
            }
          }
        }
      }
    }
  }

  // ---------------------------------------------------------------- intersections: names, stops, corner furniture
  const RANK = { lane: 0, street: 1, avenue: 2, boulevard: 3 };
  // the layout's own sign slots (street-name corners, stop and one-way signs) replace the derived ones
  const layoutSigns = (world.slots?.sign || []).some((q) => q.street || q.kind);
  function putNamePost(x, z, roadA, roadB, rot, dA = null, dB = null) {
    const y = walkY(x, z);
    put('namePost', x, y, z, 0);
    cyl(x, y, z, 0.07, 3.3);
    occ.add(x, z, 0.4);
    const clips = (dx, dz) => lotGrid.size > 0 && [0.12, 0.45, 0.8, 0.95].some((t) => inLot(x + dx * t, z + dz * t));
    const blade = (r, yy, d) => {
      let dir = d || (r.pts ? dirAt(r, x, z) : { x: Math.cos(rot), z: -Math.sin(rot) });
      if (clips(dir.x, dir.z)) {
        if (clips(-dir.x, -dir.z)) return; // boxed in by buildings: leave the blade off
        dir = { x: -dir.x, z: -dir.z };
      }
      const key = streetKey(r.name || r);
      sign(signs, x + dir.x * 0.42, yy, z + dir.z * 0.42, alignX(dir.x, dir.z), 0.9, 0.2, key);
    };
    if (roadA) blade(roadA, y + NAMEPOST.y1, dA);
    if (roadB) blade(roadB, y + NAMEPOST.y0, dB);
  }
  function dirAt(r, x, z) {
    const n = roads.nearest(x, z, (q) => q === r, 80);
    return n ? { x: n.tx, z: n.tz } : { x: 1, z: 0 };
  }

  for (const it of roads.intersections) {
    if (isWater(it.x, it.z)) continue;
    const signal = intersections.find((r) => r.it === it);
    const corners = intersectionCorners(it, 0.9);
    const roadsHere = it.roads;
    // street-name post at the corner farthest from signal poles
    if (!layoutSigns && corners.length && roadsHere.length >= 2) {
      let best = null, bd = -1;
      for (const c of corners) {
        const d = signal ? Math.min(...signal.poles.map((p) => Math.hypot(p.x - c.x, p.z - c.z))) : 10 + hash2(Math.round(c.x), Math.round(c.z), 5);
        if (d > bd && !isWater(c.x, c.z) && !onRoad(c.x, c.z, 0.4)) {
          bd = d;
          best = c;
        }
      }
      if (best && free(best.x, best.z, 0.6)) putNamePost(best.x, best.z, best.a.road, best.b.road !== best.a.road ? best.b.road : roadsHere.find((r) => r !== best.a.road), 0);
    }
    // stop signs on the minor approaches of unsignalised junctions
    if (!signal && !layoutSigns) {
      const ranks = it.arms.map((a) => RANK[a.road.type] ?? 1);
      const maxR = Math.max(...ranks);
      const allSame = ranks.every((r) => r === maxR);
      for (const arm of it.arms) {
        const r = RANK[arm.road.type] ?? 1;
        let minor = r < maxR;
        if (allSame) minor = arm.road === [...roadsHere].sort((a, b) => (a.name < b.name ? 1 : -1))[0];
        if (!minor) continue;
        const major = it.arms.filter((a) => a.road !== arm.road).reduce((m, a) => Math.max(m, a.road.w), 0);
        const mx = -arm.dx, mz = -arm.dz;
        const back = major / 2 + 2.2;
        const side = arm.road.w / 2 + 0.6;
        const x = it.x - mx * back + -mz * side, z = it.z - mz * back + mx * side;
        if (isWater(x, z) || !free(x, z, 0.5) || onRoad(x, z, 0.2) || inDriveLane(x, z, 0.2)) continue;
        const y = walkY(x, z);
        put('signPost', x, y, z, 0);
        cyl(x, y, z, 0.05, 2.9);
        occ.add(x, z, 0.35);
        sign(signs, x, y + 2.3, z, faceRot(-mx, -mz), 0.75, 0.75, 'stop', 'back');
        if (arm.road.type === 'lane' || arm.road.oneway) {
          const t = dirAt(arm.road, x, z); // one-way along the lane's authored direction
          sign(signs, x, y + 1.75, z, alignX(t.x, t.z), 0.9, 0.3, 'oneway_l', 'oneway_r');
        }
      }
    }
    // mailbox + newspaper boxes on commercial corners
    const d = district(it.x, it.z);
    if (COMMERCIAL.has(d)) {
      for (const c of corners) {
        const h = hash2(Math.round(c.x * 2), Math.round(c.z * 2), 3);
        if (h > 0.42 * density) continue;
        const arm = h < 0.21 ? c.a : c.b;
        const curb = arm.road.w / 2 + 0.75;
        // walk along the arm from the corner, staying at the curb
        const nx = -arm.dz, nz = arm.dx;
        const sgn = Math.sign((c.x - it.x) * nx + (c.z - it.z) * nz) || 1;
        const base = (dist) => ({ x: it.x + arm.dx * dist + nx * sgn * curb, z: it.z + arm.dz * dist + nz * sgn * curb });
        const far = Math.max(...it.arms.filter((a) => a !== arm).map((a) => a.road.w)) / 2 + 4.5;
        const awayRot = faceRot(nx * sgn, nz * sgn);
        const m1 = base(far), m2 = base(far + 1.6);
        const walkRow = (q, hw) => onWalkway(q.x, q.z) && onWalkway(q.x + arm.dx * hw, q.z + arm.dz * hw) && onWalkway(q.x - arm.dx * hw, q.z - arm.dz * hw);
        if (free(m1.x, m1.z, 0.6) && !isWater(m1.x, m1.z) && walkRow(m1, 0.3) && tryPut('mailbox', m1.x, walkY(m1.x, m1.z), m1.z, awayRot, { knock: true })) {
          const my = walkY(m1.x, m1.z);
          occ.add(m1.x, m1.z, 0.5);
          sign(signs, m1.x - Math.sin(awayRot) * 0.257, my + 0.76, m1.z - Math.cos(awayRot) * 0.257, awayRot, 0.3, 0.105, 'mail', 'back');
        }
        const v = h < 0.14 ? 'newsrowB' : 'newsrowA';
        if (free(m2.x, m2.z, 0.9) && !isWater(m2.x, m2.z) && walkRow(m2, 0.75) && tryPut(v, m2.x, walkY(m2.x, m2.z), m2.z, awayRot, { knock: true })) {
          const rr = awayRot;
          occ.add(m2.x, m2.z, 0.85);
          const hdr = v === 'newsrowA' ? ['news0', 'news1', 'news2'] : ['news3', 'news4', 'news0'];
          for (let i = 0; i < 3; i++) {
            const lx = (i - 1) * 0.5;
            const fx = -Math.sin(rr), fz = -Math.cos(rr);
            const xx = m2.x + Math.cos(rr) * lx + fx * 0.205, zz = m2.z - Math.sin(rr) * lx + fz * 0.205;
            sign(signs, xx, walkY(m2.x, m2.z) + 0.83, zz, rr, 0.4, 0.1, hdr[i], 'back');
          }
        }
      }
      // bollards at busy downtown corners
      if (d === 'downtown' || d === 'financial' || d === 'govcenter' || d === 'chinatown') {
        for (const c of corners) {
          if (hash2(Math.round(c.x), Math.round(c.z), 9) > 0.5) continue;
          const px = -c.bz, pz = c.bx;
          for (let i = -2; i <= 2; i++) {
            const x = c.x - c.bx * 0.3 + px * i * 1.4, z = c.z - c.bz * 0.3 + pz * i * 1.4;
            if (!free(x, z, 0.25) || onRoad(x, z, 0.2)) continue;
            const y = walkY(x, z);
            put('bollard', x, y, z, 0);
            cyl(x, y, z, 0.1, 0.95);
            occ.add(x, z, 0.2);
          }
        }
      }
    }
  }

  // ---------------------------------------------------------------- T stations
  const stations = POIS.filter((p) => p.kind === 'tstation');
  const headhouseIds = new Set(['Park Street', 'Boylston']);
  for (const st of stations) {
    const n = roads.nearest(st.pos.x, st.pos.z, (r) => !r.bridge && r.type !== 'highway' && r.sw > 0, 120);
    if (!n) continue;
    const r = n.road;
    const tx = n.tx, tz = n.tz;
    const side = n.side;
    const nx = -tz * side, nz = tx * side; // away from road towards the POI side
    if (headhouseIds.has(st.name)) {
      // granite headhouse just inside the Common, entrance facing the street
      const off = r.w / 2 + r.swAt(side) + HEADHOUSE.d / 2 + 2.5;
      const x = n.px + nx * off, z = n.pz + nz * off;
      const rot = faceRot(-nx, -nz);
      const y = Math.max(gh(x, z), 0);
      put('headhouse', x, y, z, rot);
      box(x, y + HEADHOUSE.h / 2, z, HEADHOUSE.w / 2, HEADHOUSE.h / 2 + 0.5, HEADHOUSE.d / 2, rot);
      occ.add(x, z, Math.hypot(HEADHOUSE.w, HEADHOUSE.d) / 2 + 0.5);
      const fx = -Math.sin(rot), fz = -Math.cos(rot);
      const S = HEADHOUSE_SIGNS;
      sign(panels, x + fx * -S.panel.z, y + S.panel.y, z + fz * -S.panel.z, rot, S.panel.w, S.panel.h, `station:${st.name}`, 'back');
      sign(panels, x - fx * S.back.z, y + S.back.y, z - fz * S.back.z, rot + Math.PI, S.back.w, S.back.h, `station:${st.name}`, 'back');
      sign(panels, x - fx * S.inner.z, y + S.inner.y, z - fz * S.inner.z, rot, S.inner.w, S.inner.h, `station:${st.name}`, 'back');
      for (const sx of [-1, 1]) {
        const rx = Math.cos(rot) * sx, rz = -Math.sin(rot) * sx;
        const xx = x + rx * (HEADHOUSE.w / 2 + 0.03), zz = z + rz * (HEADHOUSE.w / 2 + 0.03);
        sign(panels, xx, y + S.roundel.y, zz, faceRot(rx, rz), S.roundel.size, S.roundel.size, 'troundel', 'troundel');
      }
      // pylon at the curb
      const px = n.px + nx * (r.w / 2 + 0.8) + tx * 4, pz = n.pz + nz * (r.w / 2 + 0.8) + tz * 4;
      putPylon(px, pz, st, faceRot(tx, tz));
      continue;
    }
    // sidewalk stair entrance on the building side of the sidewalk, long axis along the road
    let placed = false;
    for (const shift of [0, 8, -8, 16, -16, 24, -24]) {
      const offW = r.w / 2 + Math.max(ENTRANCE.w / 2 + 0.6, r.swAt(side) - ENTRANCE.w / 2 - 0.15);
      const x = n.px + tx * shift + nx * offW, z = n.pz + tz * shift + nz * offW;
      if (nearIntersection(x, z, 4) || !free(x, z, 2.2) || isWater(x, z)) continue;
      // the whole stair canopy stays out of every drive lane (a nearby cross street included)
      if ([-1, 0, 1].some((e) => inDriveLane(x + tx * e * (ENTRANCE.d / 2), z + tz * e * (ENTRANCE.d / 2), ENTRANCE.w / 2 + 0.2))) continue;
      const rot = faceRot(tx, tz);
      const y = walkY(x, z);
      put('entrance', x, y, z, rot);
      box(x, y + 0.6, z, ENTRANCE.w / 2, 0.6, ENTRANCE.d / 2, rot);
      occ.add(x, z, 2.5);
      const fx = -Math.sin(rot), fz = -Math.cos(rot);
      sign(panels, x + fx * (ENTRANCE.d / 2 + 0.16), y + ENTRANCE.h - 0.05, z + fz * (ENTRANCE.d / 2 + 0.16), rot, ENTRANCE.w + 0.1, 0.28, `station:${st.name}`, 'back');
      const px = x + tx * (ENTRANCE.d / 2 + 1.4) - nx * (offW - r.w / 2 - 0.8), pz = z + tz * (ENTRANCE.d / 2 + 1.4) - nz * (offW - r.w / 2 - 0.8);
      putPylon(px, pz, st, faceRot(tx, tz));
      placed = true;
      break;
    }
    if (!placed) putPylon(n.px + nx * (r.w / 2 + 0.8), n.pz + nz * (r.w / 2 + 0.8), st, faceRot(tx, tz));
  }
  function putPylon(x0, z0, st, rot) {
    // slide along the curb past trees / furniture
    const tx = -Math.sin(rot), tz = -Math.cos(rot);
    const o = [0, 1.2, -1.2, 2.4, -2.4, 3.6, -3.6].find((d) => free(x0 + tx * d, z0 + tz * d, 0.4) && !inDriveLane(x0 + tx * d, z0 + tz * d, 0.3));
    if (o === undefined) return;
    const x = x0 + tx * o, z = z0 + tz * o;
    const y = walkY(x, z);
    put('pylon', x, y, z, rot);
    cyl(x, y, z, 0.1, 3.8);
    occ.add(x, z, 0.4);
    // faces sit just outside the drum / lightbox on both sides
    const fx = -Math.sin(rot), fz = -Math.cos(rot);
    for (const sd of [1, -1]) {
      const r2 = sd > 0 ? rot : rot + Math.PI;
      sign(panels, x + fx * 0.056 * sd, y + PYLON.roundelY, z + fz * 0.056 * sd, r2, PYLON.roundelSize, PYLON.roundelSize, 'troundel', 'back');
      sign(panels, x + fx * 0.056 * sd, y + PYLON.panelY, z + fz * 0.056 * sd, r2, PYLON.panelW, PYLON.panelH, `station:${st.name}`, 'back');
    }
  }

  // ---------------------------------------------------------------- bike share docks near stations
  const dockSlots = world.slots?.bikeDock || [];
  const docks = dockSlots.length
    ? dockSlots.map((s) => ({ x: s.x, z: s.z, rot: s.rot ?? 0, n: s.n || 8, given: true }))
    : stations.map((st, i) => ({ st, i }));
  for (const dk of docks) {
    let x, z, along, away, n = 8;
    if (dk.given) {
      x = dk.x;
      z = dk.z;
      along = { x: Math.cos(dk.rot), z: -Math.sin(dk.rot) };
      away = { x: Math.sin(dk.rot), z: Math.cos(dk.rot) };
      n = dk.n;
    } else {
      const near = roads.nearest(dk.st.pos.x, dk.st.pos.z, (r) => !r.bridge && r.sw >= 4.4, 160);
      if (!near) continue;
      const shift = (dk.i % 2 ? -1 : 1) * 30;
      const sd = -near.side;
      const nx = -near.tz * sd, nz = near.tx * sd;
      const off = near.road.w / 2 + 0.55;
      x = near.px + near.tx * shift + nx * off;
      z = near.pz + near.tz * shift + nz * off;
      along = { x: near.tx, z: near.tz };
      away = { x: nx, z: nz };
      n = 6 + (dk.i % 4);
    }
    const L = n * 0.85 + 1.2;
    const okAt = (d) => {
      const qx = x + along.x * d + away.x * 1.05, qz = z + along.z * d + away.z * 1.05;
      if (nearIntersection(qx, qz, 3) || !free(qx, qz, L / 2) || isWater(qx, qz)) return false;
      const e = ((n - 1) / 2) * 0.85;
      return [-e, 0, e].every((t) => [0.35, 1.3].every((o) => onWalkway(x + along.x * (d + t) + away.x * o, z + along.z * (d + t) + away.z * o)));
    };
    const shiftD = (dk.given ? [0, 3, -3] : [0, 7, -7, 14, -14]).find(okAt);
    if (shiftD === undefined) continue;
    x += along.x * shiftD;
    z += along.z * shiftD;
    const cx = x + away.x * 1.05, cz = z + away.z * 1.05;
    occ.add(cx, cz, L / 2 + 0.3);
    noParking.push({ x: cx, z: cz, r: L / 2 + 1, kind: 'bikeDock' });
    const y = walkY(x, z);
    // posts face the curb; bikes point from the sidewalk into the posts
    const postRot = faceRot(away.x, away.z);
    const bikeRot = faceRot(-away.x, -away.z);
    for (let i = 0; i < n; i++) {
      const t = (i - (n - 1) / 2) * 0.85;
      const px = x + along.x * t + away.x * 0.35, pz = z + along.z * t + away.z * 0.35;
      put('dockPost', px, y, pz, postRot);
      if (hash2(Math.round(px * 7), Math.round(pz * 7), 21) < 0.72) {
        const bx = px + away.x * 0.95, bz = pz + away.z * 0.95;
        tryPut('bike', bx, y, bz, bikeRot, { knock: true }, 0.05, BIKE_IGNORE);
      }
    }
    const kx = x + along.x * (((n - 1) / 2) * 0.85 + 0.9) + away.x * 0.6, kz = z + along.z * (((n - 1) / 2) * 0.85 + 0.9) + away.z * 0.6;
    const kRot = faceRot(away.x, away.z);
    put('bikeKiosk', kx, y, kz, kRot);
    box(kx, y + 1.05, kz, 0.35, 1.05, 0.11, kRot);
    const fx = -Math.sin(kRot), fz = -Math.cos(kRot);
    sign(panels, kx - fx * 0.0 + fx * 0.115, y + KIOSK.panelY, kz + fz * 0.115, kRot, KIOSK.panelW, KIOSK.panelH, 'bikemap', 'back');
  }

  // Slot furniture goes after stations and docks so it slides out of their way.
  // ---------------------------------------------------------------- slot furniture
  // A slot that collides with a lamp, a tree or other furniture slides along the curb.
  const SLIDE = [0, 1.3, -1.3, 2.4, -2.4, 3.4, -3.4];
  const slide = (s0, r) => {
    const n = roads.nearest(s0.x, s0.z, (rd) => !rd.bridge, 30);
    const tx = n ? n.tx : 1, tz = n ? n.tz : 0;
    for (const o of SLIDE) {
      const x = s0.x + tx * o, z = s0.z + tz * o;
      if (free(x, z, r) && !isWater(x, z) && !(n && onRoad(x, z, 0.25))) return { ...s0, x, z };
    }
    return null;
  };
  for (const s0 of world.slots?.hydrant || []) {
    const s = slide(s0, 0.5);
    if (!s) continue;
    put('hydrant', s.x, walkY(s.x, s.z), s.z, (s.rot ?? 0), { knock: true });
    occ.add(s.x, s.z, 0.4);
    // parked cars keep clear of the hydrant where it actually stands
    s0.x = s.x;
    s0.z = s.z;
    s0.placed = true;
    noParking.push({ x: s.x, z: s.z, r: 3, kind: 'hydrant' });
  }
  for (const s0 of world.slots?.bin || []) {
    const s = slide(s0, 0.6);
    if (!s) continue;
    const y = walkY(s.x, s.z);
    const rot = (s.rot ?? 0) + Math.PI;
    put('compactor', s.x, y, s.z, rot, { knock: true });
    occ.add(s.x, s.z, 0.5);
    if (hash2(Math.round(s.x * 3), Math.round(s.z * 3), 11) < 0.55) {
      // recycling partner unit alongside
      const ox = Math.cos(rot) * 0.72, oz = -Math.sin(rot) * 0.72;
      if (free(s.x + ox, s.z + oz, 0.4) && tryPut('compactorBlue', s.x + ox, y, s.z + oz, rot, { knock: true }, 0)) {
        occ.add(s.x + ox, s.z + oz, 0.45);
      }
    }
  }
  for (const s0 of world.slots?.bench || []) {
    if (s0.source === 'props-mall') continue;
    const s = slide(s0, 1.0);
    if (!s) continue;
    const by = walkY(s.x, s.z);
    put('bench', s.x, by, s.z, s.rot ?? 0, { knock: true, slot: s0 });
    // characters sit on placed benches: report where it actually stands (seat faces local -z).
    // placed turns false while the bench is knocked over (physics.js) and back once it is restored.
    s0.x = s.x;
    s0.z = s.z;
    s0.y = by;
    s0.rot = s.rot ?? 0;
    s0.heading = s0.rot;
    s0.seatH = 0.45;
    s0.placed = true;
    occ.add(s.x, s.z, 1.0);
  }
  let meterI = 0;
  for (const s0 of world.slots?.meter || []) {
    const s = slide(s0, 0.45);
    if (!s) continue;
    const n = roads.nearest(s.x, s.z, null, 30);
    const kiosk = n && n.road.type === 'avenue' ? meterI % 2 === 0 : meterI % 4 === 0;
    meterI++;
    put(kiosk ? 'paystation' : 'meter', s.x, walkY(s.x, s.z), s.z, (s.rot ?? 0) + Math.PI, { knock: true });
    occ.add(s.x, s.z, 0.35);
  }
  for (const s of world.slots?.sign || []) {
    const y = walkY(s.x, s.z);
    if (s.kind !== 'stop' && nearView(s.x, s.z, 1.0)) continue;
    if (s.street || s.name) {
      // blades parallel to their streets, read from the junction's incident edges
      const node = s.node != null ? G?.nodes?.[s.node] : null;
      const dirOf = (name) => {
        const it = name && node?.inc?.find((q) => G.edges[q.edge]?.name === name);
        return it ? { x: it.d.x, z: it.d.z } : null;
      };
      const A = s.street || s.name;
      putNamePost(s.x, s.z, A, s.cross || null, s.rot ?? 0, dirOf(A), dirOf(s.cross));
      continue;
    }
    if (!free(s.x, s.z, 0.3) && s.kind !== 'stop') continue;
    if (inDriveLane(s.x, s.z, 0.2)) continue; // never a post in a travel lane
    put('signPost', s.x, y, s.z, s.rot ?? 0);
    cyl(s.x, y, s.z, 0.05, 2.9);
    let key = { stop: 'stop', oneway: 'oneway_r', noparking: 'towzone', speed: 'speed25', busstop: 'busstop' }[s.kind] || 'towzone';
    if (s.kind === 'oneway' && s.edge != null) {
      // arrow follows the edge's travel direction as seen from the roadway
      const n = roads.nearest(s.x, s.z, (r) => r.id === s.edge, 40);
      if (n) {
        const fx = -Math.sin(s.rot ?? 0), fz = -Math.cos(s.rot ?? 0);
        key = n.tx * fz + n.tz * -fx > 0 ? 'oneway_r' : 'oneway_l';
      }
    }
    const [w, h] = key === 'stop' ? [0.76, 0.76] : key.startsWith('oneway') ? [0.9, 0.3] : [0.5, 0.78];
    sign(signs, s.x, y + 2.25, s.z, s.rot ?? 0, w, h, key, 'back');
    occ.add(s.x, s.z, 0.3);
  }

  // ---------------------------------------------------------------- walk all road sides once for derived furniture
  let shelterCount = 0;
  for (const road of roads.roads) {
    if (road.bridge || road.type === 'highway' || !road.sw) continue;
    for (const side of [-1, 1]) {
      if (road.swAt(side) < 1.2) continue; // no sidewalk on this side (park edge, verge-less ramp)
      const mid = road.pts[Math.floor(road.pts.length / 2)];
      // bus shelters along avenues
      if (road.type === 'avenue') {
        walkRoadSide(road, side, 290, road.w / 2 + 0.55 + SHELTER.d / 2, side > 0 ? 70 : 215, (p) => {
          if (nearIntersection(p.x, p.z, 14) || isWater(p.x, p.z) || inPark(p.x, p.z)) return;
          for (const sh of [0, 6, -6, 12, -12]) {
            const x = p.x + p.tx * sh, z = p.z + p.tz * sh;
            if (!free(x, z, SHELTER.w / 2 + 0.2)) continue;
            const rot = faceRot(-p.nx, -p.nz);
            const y = walkY(x, z);
            put('shelterFrame', x, y, z, rot);
            noParking.push({ x, z, r: 11, kind: 'busStop' }); // the bus pulls in here
            put('shelterGlass', x, y, z, rot);
            box(x + p.nx * (SHELTER.d / 2 - 0.05), y + 1.2, z + p.nz * (SHELTER.d / 2 - 0.05), SHELTER.w / 2, 1.2, 0.05, rot);
            occ.add(x, z, SHELTER.w / 2 + 0.3);
            const rx = Math.cos(rot), rz = -Math.sin(rot);
            const ax = x + rx * SHELTER_AD.x, az = z + rz * SHELTER_AD.x;
            const ad = `ad${shelterCount % 6}`;
            const ad2 = `ad${(shelterCount + 3) % 6}`;
            sign(panels, ax + rx * 0.066, y + SHELTER_AD.y, az + rz * 0.066, faceRot(rx, rz), SHELTER_AD.w, SHELTER_AD.h, ad2, 'back');
            sign(panels, ax - rx * 0.066, y + SHELTER_AD.y, az - rz * 0.066, faceRot(-rx, -rz), SHELTER_AD.w, SHELTER_AD.h, ad, 'back');
            shelterCount++;
            // bus stop sign at the curb ahead of the shelter
            for (const se of [1, -1]) {
              const bx = x + rx * se * (SHELTER.w / 2 + 1.2) - p.nx * (SHELTER.d / 2 - 0.05), bz = z + rz * se * (SHELTER.w / 2 + 1.2) - p.nz * (SHELTER.d / 2 - 0.05);
              if (!free(bx, bz, 0.3) || onRoad(bx, bz, 0.3) || inDriveLane(bx, bz, 0.2)) continue;
              const by = walkY(bx, bz);
              put('signPost', bx, by, bz, 0);
              cyl(bx, by, bz, 0.05, 2.9);
              sign(signs, bx, by + 2.2, bz, faceRot(p.tx * -side, p.tz * -side), 0.42, 0.66, 'busstop', 'busstop');
              occ.add(bx, bz, 0.3);
              break;
            }
            break;
          }
        });
      }
      // regulatory parking signs on residential streets
      const dm = district(mid.x, mid.z);
      if ((road.type === 'street' || road.type === 'lane') && (PERMIT[dm] || dm === 'downtown' || dm === 'kenmore')) {
        walkRoadSide(road, side, 46 / density, road.w / 2 + 0.4, 18 + (side > 0 ? 9 : 31), (p) => {
          if (nearIntersection(p.x, p.z, 7) || isWater(p.x, p.z) || !free(p.x, p.z, 0.6) || inDriveLane(p.x, p.z, 0.2)) return;
          const d = district(p.x, p.z);
          const key = PERMIT[d] && hash2(Math.round(p.x), Math.round(p.z), 13) < 0.7 ? `permit:${PERMIT[d]}` : 'towzone';
          const y = walkY(p.x, p.z);
          put('signPost', p.x, y, p.z, 0);
          cyl(p.x, y, p.z, 0.05, 2.9);
          occ.add(p.x, p.z, 0.35);
          // face oncoming traffic in the curb lane
          const mx = p.tx * side, mz = p.tz * side;
          sign(signs, p.x, y + 2.2, p.z, faceRot(-mx, -mz) + 0.25 * side, 0.5, 0.78, key, 'back'); // full-size regulatory plate
        });
      }
      // speed limit reminders on avenues
      if (road.type === 'avenue' || road.type === 'boulevard') {
        walkRoadSide(road, side, 380, road.w / 2 + 0.4, side > 0 ? 120 : 260, (p) => {
          if (nearIntersection(p.x, p.z, 8) || isWater(p.x, p.z) || !free(p.x, p.z, 0.6) || inDriveLane(p.x, p.z, 0.2)) return;
          const y = walkY(p.x, p.z);
          put('signPost', p.x, y, p.z, 0);
          cyl(p.x, y, p.z, 0.05, 2.9);
          occ.add(p.x, p.z, 0.35);
          const mx = p.tx * side, mz = p.tz * side;
          sign(signs, p.x, y + 2.1, p.z, faceRot(-mx, -mz), 0.5, 0.62, 'speed25', 'back');
        });
      }
      // planters + café seating on shopping streets
      const shop = /Newbury|Charles Street$|Hanover|Salem Street|Prince Street|Richmond Street|Boylston/.test(road.name);
      const bistroSt = /Hanover|Salem Street|Prince Street|Richmond Street/.test(road.name); // North End restaurant rows
      if (shop) {
        // p runs 0.75 m off the building line; n points away from the carriageway
        const sideSw = road.swAt(side);
        const bOff = road.w / 2 + sideSw - 0.75;
        const walkable = (x, z, r = 0.4) => !onRoad(x, z, 0.55 + r) && !nearView(x, z, 3 + r) && onWalkway(x, z);
        walkRoadSide(road, side, bistroSt ? 8 : 11, bOff, 9 + (side > 0 ? 4 : 0), (p) => {
          if (nearIntersection(p.x, p.z, 6) || isWater(p.x, p.z) || inPark(p.x, p.z) || nearView(p.x, p.z, 3)) return;
          if (!hasFrontage(p.x, p.z, p.nx, p.nz)) return; // no shopfront here
          const h = hash2(Math.round(p.x), Math.round(p.z), 17);
          const rot = faceRot(-p.nx, -p.nz);
          const y = walkY(p.x, p.z);
          const h2 = hash2(Math.round(p.x * 3), Math.round(p.z * 3), 37);
          if (h2 < 0.45 * density) {
            // sandwich board out front, angled to catch walkers
            const bx = p.x + p.tx * 2.4 - p.nx * 0.45, bz = p.z + p.tz * 2.4 - p.nz * 0.45;
            if (free(bx, bz, 0.5) && walkable(bx, bz, 0.4) && lamps.every((l) => Math.hypot(l.x - bx, l.z - bz) > 2.2)) {
              const br = alignX(p.nx, p.nz) + (h2 - 0.15) * 1.2;
              if (tryPut('aframe', bx, y, bz, br, { knock: true }, 0.3)) {
                occ.add(bx, bz, 0.45);
                const fx = -Math.sin(br), fz = -Math.cos(br);
                const key = `chalk${Math.floor(h2 * 13) % 4}`;
                for (const sd of [1, -1]) {
                  sign(signs, bx + fx * AFRAME.faceZ * sd * 0.95, y + AFRAME.faceY, bz + fz * AFRAME.faceZ * sd * 0.95, sd > 0 ? br : br + Math.PI, AFRAME.w, AFRAME.h, key, 'back', AFRAME.tilt);
                }
              }
            }
          }
          // café cluster (wide sidewalks) or a bistro pair (narrow North End sidewalks); either falls through
          const cafe = () => {
            // café cluster hugging the building line: two tables with chairs, one umbrella.
            // Table row sits 1.3 m off the facade so the 1.25 m canopy clears the wall and the
            // curb side of the sidewalk stays free for walkers.
            const cx0 = p.x - p.nx * 0.55, cz0 = p.z - p.nz * 0.55;
            const foot = [-1.85, 0, 1.85].map((t) => [cx0 + p.tx * t, cz0 + p.tz * t]);
            if (!free(cx0, cz0, 2.0) || !foot.every(([x, z]) => walkable(x, z, 0.7))) return false;
            // corners of the tables-and-chairs footprint (arcades and facade setbacks read as lot behind it)
            const patio = [-1.8, 0, 1.8].flatMap((t) => [-0.6, 0.45].map((o) => [cx0 + p.tx * t + p.nx * o, cz0 + p.tz * t + p.nz * o]));
            if (!patio.every(([x, z]) => onWalkway(x, z))) return false;
            if (!fitsRect(rect('cafe', cx0, cz0, rot, 2.35, 0.95), 0.15)) return false;
            occ.add(cx0, cz0, 2.0);
            noParking.push({ x: cx0, z: cz0, r: 2.6, kind: 'cafe' });
            for (const t of [-0.95, 0.95]) {
              const x = cx0 + p.tx * t, z = cz0 + p.tz * t;
              put('cafeTable', x, y, z, rot, { knock: true });
              for (const cs of [-1, 1]) {
                const cx = x + p.tx * cs * 0.55 + p.nx * 0.05, cz = z + p.tz * cs * 0.55 + p.nz * 0.05;
                put('cafeChair', cx, y, cz, faceRot(-p.tx * cs, -p.tz * cs) + (h - 0.2) * 0.6 * cs, { knock: true });
              }
            }
            // low planters close the café ends
            for (const se of [-1, 1]) {
              const qx = cx0 + p.tx * se * 2.75 + p.nx * 0.15, qz = cz0 + p.tz * se * 2.75 + p.nz * 0.15;
              if (!free(qx, qz, 0.5) || !walkable(qx, qz, 0.4)) continue;
              const pr = alignX(p.nx, p.nz);
              if (!tryPut('planter', qx, y, qz, pr, { s: [0.5, 0.85, 0.7] })) continue;
              box(qx, y + 0.25, qz, 0.4, 0.3, 0.28, pr);
              occ.add(qx, qz, 0.5);
            }
            const pal = hash2(Math.round(p.x), Math.round(p.z), 19) < 0.5 ? 'umbrellaGreen' : 'umbrellaRed';
            put(pal, cx0 + p.tx * 0.95, y + 0.06, cz0 + p.tz * 0.95, rot);
            return true;
          };
          const bistro = () => {
            // narrow North End sidewalks: bistro tables with two chairs each flush against the
            // facade (a pair where the frontage allows), leaving the curb side clear for walkers
            const set = (t) => {
              const cx0 = p.x + p.nx * 0.2 + p.tx * t, cz0 = p.z + p.nz * 0.2 + p.tz * t;
              if (!free(cx0, cz0, 1.0) || !walkable(cx0, cz0, 0.5)) return false;
              const ends = [-0.75, 0.75].map((u) => [cx0 + p.tx * u, cz0 + p.tz * u]);
              if (!ends.every(([x, z]) => onWalkway(x, z) && onWalkway(x - p.nx * 0.45, z - p.nz * 0.45))) return false;
              if (!fitsRect(rect('cafe', cx0, cz0, rot, 0.95, 0.45), 0.1)) return false;
              occ.add(cx0, cz0, 0.95);
              put('cafeTable', cx0, y, cz0, rot, { knock: true });
              for (const cs of [-1, 1]) {
                const cx = cx0 + p.tx * cs * 0.55, cz = cz0 + p.tz * cs * 0.55;
                put('cafeChair', cx, y, cz, faceRot(-p.tx * cs, -p.tz * cs) + (h - 0.3 + t * 0.1) * 0.8 * cs, { knock: true });
              }
              return true;
            };
            if (!set(0)) return false;
            if (hasFrontage(p.x + p.tx * 2.05, p.z + p.tz * 2.05, p.nx, p.nz)) set(2.05);
            return true;
          };
          if (/Newbury|Hanover|Charles|Boylston/.test(road.name) && sideSw >= 3.2 && h < 0.5 * density && cafe()) {
            // placed
          } else if (bistroSt && sideSw >= 2.2 && h < 0.62 * density && bistro()) {
            // placed
          } else if (h > 0.7 && free(p.x, p.z, 1.0) && walkable(p.x, p.z, 0.8)) {
            const pr = alignX(p.tx, p.tz);
            if (tryPut('planter', p.x, y, p.z, pr)) {
              box(p.x, y + 0.3, p.z, 0.8, 0.35, 0.4, pr);
              occ.add(p.x, p.z, 1.0);
            }
          }
        });
      }
      // mid-block furniture on commercial streets: bike hoops, fire-alarm boxes, bins, news boxes, benches
      if ((road.type === 'street' || road.type === 'avenue' || road.type === 'boulevard') && COMMERCIAL.has(dm)) {
        walkRoadSide(road, side, (dm === 'northend' ? 7.5 : 10.5) / density, road.w / 2 + 0.75, 6 + (side > 0 ? 5 : 0), (p) => {
          if (nearIntersection(p.x, p.z, 8) || isWater(p.x, p.z) || inPark(p.x, p.z) || nearView(p.x, p.z, 3)) return;
          if (!onWalkway(p.x, p.z) || !onWalkway(p.x + p.nx * 0.6, p.z + p.nz * 0.6)) return;
          const h = hash2(Math.round(p.x * 1.7), Math.round(p.z * 1.7), 29);
          const y = walkY(p.x, p.z);
          const toWalk = faceRot(p.nx, p.nz);
          if (h < 0.14) {
            if (!free(p.x, p.z, 1.7)) return;
            if (!fitsRect(rect('rack', p.x + p.nx * 0.35 + p.tx * 0.1, p.z + p.nz * 0.35 + p.tz * 0.1, alignX(p.nx, p.nz), 0.9, 1.25), 0.2)) return;
            occ.add(p.x, p.z, 1.7);
            for (const t of [-0.95, 0, 0.95]) {
              const x = p.x + p.tx * t + p.nx * 0.35, z = p.z + p.tz * t + p.nz * 0.35;
              if (!onWalkway(x, z) || !onWalkway(x + p.nx * 0.9, z + p.nz * 0.9)) continue;
              put('bikeHoop', x, y, z, alignX(p.nx, p.nz));
              cyl(x, y, z, 0.05, 0.85);
              if (hash2(Math.round(x * 5), Math.round(z * 5), 31) < 0.45) {
                tryPut('bike', x + p.tx * 0.2, y, z + p.tz * 0.2, faceRot(-p.nx, -p.nz) + (t - 0.1) * 0.05, { knock: true }, 0.1, BIKE_IGNORE);
              }
            }
          } else if (h < 0.2) {
            if (!free(p.x, p.z, 0.5) || !tryPut('fireAlarm', p.x, y, p.z, toWalk)) return;
            cyl(p.x, y, p.z, 0.08, 2.0);
            occ.add(p.x, p.z, 0.4);
          } else if (h < 0.3) {
            if (!free(p.x, p.z, 1.2) || !tryPut('compactor', p.x, y, p.z, toWalk, { knock: true })) return;
            const ox = Math.cos(toWalk) * 0.72, oz = -Math.sin(toWalk) * 0.72;
            if (h < 0.26) tryPut('compactorBlue', p.x + ox, y, p.z + oz, toWalk, { knock: true }, 0);
            else if (h < 0.29 && TRASH_DAY.has(dm)) tryPut('trashBags', p.x + ox * 1.25, y, p.z + oz * 1.25, alignX(p.tx, p.tz) + h * 3, { knock: true }, 0.05); // overflow beside the bin
            occ.add(p.x, p.z, 1.1);
          } else if (h < 0.4) {
            const v = h < 0.35 ? 'newsrowA' : 'newsrowB';
            if (!free(p.x, p.z, 0.9) || !tryPut(v, p.x, y, p.z, toWalk, { knock: true })) return;
            occ.add(p.x, p.z, 0.85);
            const hdr = v === 'newsrowA' ? ['news0', 'news1', 'news2'] : ['news3', 'news4', 'news0'];
            const fx = -Math.sin(toWalk), fz = -Math.cos(toWalk);
            for (let i = 0; i < 3; i++) {
              const lx = (i - 1) * 0.5;
              sign(signs, p.x + Math.cos(toWalk) * lx + fx * 0.205, y + 0.83, p.z - Math.sin(toWalk) * lx + fz * 0.205, toWalk, 0.4, 0.1, hdr[i], 'back');
            }
          } else if (h < 0.46 && road.swAt(side) >= 4) {
            if (!free(p.x, p.z, 1.1) || !tryPut('bench', p.x + p.nx * 0.1, y, p.z + p.nz * 0.1, toWalk, { knock: true })) return;
            occ.add(p.x, p.z, 1.0);
          } else if (h < 0.62 && dm === 'northend') {
            // a lone hoop at the curb, usually with a bike locked to it
            const x = p.x + p.nx * 0.1, z = p.z + p.nz * 0.1;
            if (!free(x, z, 0.8) || !fitsRect(rect('rack', x + p.nx * 0.3, z + p.nz * 0.3, alignX(p.nx, p.nz), 0.45, 0.9), 0.15)) return;
            put('bikeHoop', x, y, z, alignX(p.nx, p.nz));
            cyl(x, y, z, 0.05, 0.85);
            occ.add(x, z, 0.75);
            if (h < 0.57) tryPut('bike', x + p.tx * 0.2, y, z + p.tz * 0.2, faceRot(-p.nx, -p.nz) + (h - 0.5), { knock: true }, 0.1, BIKE_IGNORE);
          }
        });
      }
      // residential side streets: a bike locked to a hoop, trash bags out at the curb
      if ((road.type === 'street' || road.type === 'lane') && RESIDENTIAL.has(dm) && road.swAt(side) >= 1.6) {
        walkRoadSide(road, side, 17 / density, road.w / 2 + 0.45, 7 + (side > 0 ? 3 : 11), (p) => {
          if (nearIntersection(p.x, p.z, 7) || isWater(p.x, p.z) || inPark(p.x, p.z) || nearView(p.x, p.z, 3)) return;
          if (!onWalkway(p.x, p.z) || !onWalkway(p.x + p.nx * 0.5, p.z + p.nz * 0.5)) return;
          const h = hash2(Math.round(p.x * 1.3), Math.round(p.z * 1.3), 61);
          const y = walkY(p.x, p.z);
          if (h < 0.22) {
            if (!free(p.x, p.z, 0.9)) return;
            if (!fitsRect(rect('rack', p.x + p.nx * 0.15 + p.tx * 0.1, p.z + p.nz * 0.15 + p.tz * 0.1, alignX(p.nx, p.nz), 0.9, 0.45), 0.2)) return;
            const x = p.x + p.nx * 0.15, z = p.z + p.nz * 0.15;
            put('bikeHoop', x, y, z, alignX(p.nx, p.nz));
            cyl(x, y, z, 0.05, 0.85);
            occ.add(x, z, 0.8);
            if (h < 0.17) tryPut('bike', x + p.tx * 0.2, y, z + p.tz * 0.2, faceRot(-p.nx, -p.nz) + (h - 0.1), { knock: true }, 0.1, BIKE_IGNORE);
          } else if (h < 0.4 && TRASH_DAY.has(dm)) {
            // bags wait against the building wall (out of the walking line), never at a lamp base
            const o = road.swAt(side) - 0.45 - 0.55;
            const bx = p.x + p.nx * o, bz = p.z + p.nz * o;
            if (o < 0.4 || !onWalkway(bx, bz) || (lotGrid.size && !inLot(bx + p.nx * 1.0, bz + p.nz * 1.0))) return;
            if (!free(bx, bz, 0.8) || !tryPut('trashBags', bx, walkY(bx, bz), bz, alignX(p.tx, p.tz) + (h - 0.3) * 0.8, { knock: true })) return;
            occ.add(bx, bz, 0.75);
          }
        });
      }
      // utility poles + wires in outer neighborhoods
      if ((road.type === 'street' || road.type === 'lane') && WIRED.has(dm) && side > 0) {
        let prev = null;
        walkRoadSide(road, side, 34, road.w / 2 + 0.45, 10, (p) => {
          if (isWater(p.x, p.z) || nearIntersection(p.x, p.z, 2)) {
            prev = null;
            return;
          }
          const ok = free(p.x, p.z, 0.6) && !nearView(p.x, p.z, 1.1);
          const x = ok ? p.x : p.x + p.tx * 1.5, z = ok ? p.z : p.z + p.tz * 1.5;
          if (inDriveLane(x, z, 0.35)) {
            prev = null;
            return;
          }
          const y = walkY(x, z);
          const rot = faceRot(p.tx, p.tz); // local -x reaches over the road (right side)
          const v = hash2(Math.round(x), Math.round(z), 23) < 0.25 ? 'utilityPoleT' : 'utilityPole';
          put(v, x, y, z, rot);
          cyl(x, y, z, 0.16, 10);
          occ.add(x, z, 0.5);
          if (prev) {
            const dx = x - prev.x, dz = z - prev.z, L = Math.hypot(dx, dz);
            if (L > 5 && L < 60) put('wireSpan', prev.x, prev.y, prev.z, faceRot(dx / L, dz / L), { s: [1, 1, L] });
          }
          prev = { x, y, z };
        });
      }
    }
  }

  // ---------------------------------------------------------------- iron fences around the Common + Public Garden
  for (const park of PARKS.filter((p) => p.id === 'common' || p.id === 'publicgarden')) {
    const poly = park.poly;
    // signed area -> inward normal direction
    let area = 0;
    for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) area += (poly[j].x - poly[i].x) * (poly[j].z + poly[i].z);
    const inwardSign = area > 0 ? 1 : -1;
    for (let i = 0; i < poly.length; i++) {
      const a = poly[i], b = poly[(i + 1) % poly.length];
      const L = Math.hypot(b.x - a.x, b.z - a.z);
      const tx = (b.x - a.x) / L, tz = (b.z - a.z) / L;
      let nx = -tz * inwardSign, nz = tx * inwardSign;
      // make sure n points into the park
      const mx = (a.x + b.x) / 2 + nx * 2, mz = (a.z + b.z) / 2 + nz * 2;
      if (!pointInPoly(mx, mz, poly)) {
        nx = -nx;
        nz = -nz;
      }
      // inset so the fence clears the street's sidewalk (keep each edge straight)
      let inset = 0.7;
      for (let q = 0.1; q <= 0.9; q += 0.2) {
        const sx = a.x + (b.x - a.x) * q, sz = a.z + (b.z - a.z) * q;
        const nr = roads.nearest(sx + nx * inset, sz + nz * inset, (r) => !r.bridge && r.type !== 'highway', 30);
        if (!nr) continue;
        const need = nr.road.w / 2 + nr.road.sw + 0.45;
        const along = Math.abs(nx * -nr.tz + nz * nr.tx); // how perpendicular the edge normal is to the road
        if (nr.d < need && along > 0.5) inset = Math.max(inset, inset + (need - nr.d) / along);
      }
      inset = Math.min(inset, 14);
      const gates = [];
      if (L > 40) for (let g = 1; g < Math.floor(L / 95) + 1; g++) gates.push((g * L) / (Math.floor(L / 95) + 1));
      if (L > 40 && !gates.length) gates.push(L / 2);
      const runs = [];
      let s0 = 4;
      for (const g of gates) {
        runs.push([s0, g - 3.2]);
        s0 = g + 3.2;
      }
      runs.push([s0, L - 4]);
      for (const g of gates) {
        for (const sg of [-3.6, 3.6]) {
          const x = a.x + tx * (g + sg) + nx * inset, z = a.z + tz * (g + sg) + nz * inset;
          if (onRoad(x, z, 0.4)) continue;
          const y = walkY(x, z);
          put('gatePillar', x, y, z, alignX(tx, tz));
          box(x, y + 1.1, z, 0.33, 1.1, 0.33, alignX(tx, tz));
          occ.add(x, z, 0.5);
          // gate leaf hinged on the pillar, swung open into the park
          const sgn = -Math.sign(sg); // leaf extends toward the gate centre
          const hx = x + tx * sgn * 0.34, hz = z + tz * sgn * 0.34;
          const open = 1.15 + hash2(Math.round(hx * 3), Math.round(hz * 3), 41) * 0.35;
          const ca = Math.cos(open), sa = Math.sin(open);
          const lx = tx * sgn * ca + nx * sa, lz = tz * sgn * ca + nz * sa; // leaf direction
          put('gateLeaf', hx, y, hz, alignX(lx, lz));
        }
      }
      for (const [r0, r1] of runs) {
        const len = r1 - r0;
        if (len < 2) continue;
        const n = Math.max(1, Math.round(len / FENCE_PANEL));
        const pl0 = len / n;
        const rot = alignX(tx, tz);
        // hand-set posts: interior spacing wanders by up to +-12 cm
        const posts = [];
        for (let k = 0; k <= n; k++) posts.push(r0 + k * pl0 + (k > 0 && k < n ? (hash2(i * 131 + k, Math.round(r0), 43) - 0.5) * 0.24 : 0));
        let runStart = null;
        for (let k = 0; k <= n; k++) {
          const s = posts[k];
          const pl = k < n ? posts[k + 1] - s : pl0;
          const x = a.x + tx * s + nx * inset, z = a.z + tz * s + nz * inset;
          const blocked = onRoad(x, z, 0.6) || isWater(x, z) || !occ.free(x, z, 0.15);
          if (!blocked) put('fencePost', x, walkY(x, z), z, rot);
          if (k < n) {
            const cx = a.x + tx * (s + pl / 2) + nx * inset, cz = a.z + tz * (s + pl / 2) + nz * inset;
            const cBlocked = onRoad(cx, cz, 0.6) || isWater(cx, cz) || !free(cx, cz, 0.3);
            if (!cBlocked) {
              const hv = hash2(Math.round(cx * 2), Math.round(cz * 2), 47);
              // ~1 in 5 panels is an old repaired one; half are turned around so patterns never line up
              put(hv < 0.2 ? 'fencePanelB' : hv < 0.36 ? 'fencePanelC' : 'fencePanel', cx, walkY(cx, cz), cz, rot + (hv > 0.6 ? Math.PI : 0), { s: [pl / FENCE_PANEL, 1, 1], pitch: (hash2(Math.round(cx * 2), Math.round(cz * 2), 53) - 0.5) * 0.05 });
              if (runStart == null) runStart = s;
            } else if (runStart != null) {
              addFenceCollider(a, tx, tz, nx, nz, inset, runStart, s);
              runStart = null;
            }
          }
        }
        if (runStart != null) addFenceCollider(a, tx, tz, nx, nz, inset, runStart, r1);
      }
      // granite end piers where the fence stops short of a corner (the gaps are walk-ins), so no
      // run ends on a bare post and the granite curb always dies into a pier
      for (const [sEnd, ok] of [[runs[0][0] + 0.25, runs[0][1] - runs[0][0] >= 2], [runs[runs.length - 1][1] - 0.25, runs[runs.length - 1][1] - runs[runs.length - 1][0] >= 2]]) {
        if (!ok) continue;
        const x = a.x + tx * sEnd + nx * inset, z = a.z + tz * sEnd + nz * inset;
        if (onRoad(x, z, 0.4) || isWater(x, z) || !occ.free(x, z, 0.3) || nearView(x, z, 1)) continue;
        const y = walkY(x, z);
        put('gatePillar', x, y, z, alignX(tx, tz));
        box(x, y + 1.1, z, 0.33, 1.1, 0.33, alignX(tx, tz));
        occ.add(x, z, 0.5);
      }
      // street furniture on the paving in front of the fence: benches with their backs to the
      // fence, bins beside them, planters and bike racks, so the walk outside the Common is dressed
      for (const [r0, r1] of runs) {
        let k = 0;
        for (let sd = r0 + 6 + hash2(i, Math.round(r0), 17) * 4; sd < r1 - 5; sd += 13 + hash2(i, Math.round(sd), 19) * 4, k++) {
          // first paved spot out from the fence (some blocks have a turf verge behind the walk)
          let x = 0, z = 0;
          const off = [1.3, 1.7, 2.2, 2.8, 3.4].find((d) => {
            x = a.x + tx * sd + nx * (inset - d);
            z = a.z + tz * sd + nz * (inset - d);
            return onWalkway(x, z) && onWalkway(x - nx * 0.8, z - nz * 0.8) && !onRoad(x, z, 1.2);
          });
          if (off == null) continue;
          const near = (r) => onRoad(x, z, 1.2) || inDriveLane(x, z, 1) || !free(x, z, r) || nearView(x, z, r + 0.6) ||
            viewKeep.some((v) => Math.hypot(x - v.x, z - v.z) < 4.5);
          const y = walkY(x, z);
          const toStreet = faceRot(-nx, -nz);
          const kind = (k + i) % 4;
          if (kind === 0 || kind === 2) {
            if (near(1.1)) continue;
            const slot = { x, z, y, rot: toStreet, heading: toStreet, seatH: 0.45, placed: true, source: 'props-parkedge' };
            if (!tryPut('bench', x, y, z, toStreet, { knock: true, slot }, 0.2)) continue;
            if (world.slots) (world.slots.bench ||= []).push(slot);
            occ.add(x, z, 1.0);
            const bx = x + tx * 1.5, bz = z + tz * 1.5;
            if (kind === 0 && onWalkway(bx, bz) && free(bx, bz, 0.45) && tryPut('compactor', bx, walkY(bx, bz), bz, toStreet, { knock: true }, 0.1)) occ.add(bx, bz, 0.45);
          } else if (kind === 1) {
            if (near(1.0)) continue;
            const pr = alignX(tx, tz);
            if (tryPut('planter', x, y, z, pr)) {
              box(x, y + 0.3, z, 0.8, 0.35, 0.4, pr);
              occ.add(x, z, 1.0);
            }
          } else {
            if (near(1.4)) continue;
            occ.add(x, z, 1.4);
            for (const t of [-0.8, 0.8]) {
              const hx = x + tx * t, hz = z + tz * t;
              if (!onWalkway(hx, hz)) continue;
              put('bikeHoop', hx, y, hz, alignX(nx, nz));
              cyl(hx, y, hz, 0.05, 0.85);
              if (hash2(Math.round(hx * 5), Math.round(hz * 5), 37) < 0.5) tryPut('bike', hx + tx * 0.2, y, hz + tz * 0.2, faceRot(nx, nz), { knock: true }, 0.1, BIKE_IGNORE);
            }
          }
        }
      }
    }
  }
  function addFenceCollider(a, tx, tz, nx, nz, inset, s0, s1) {
    const sm = (s0 + s1) / 2;
    const x = a.x + tx * sm + nx * inset, z = a.z + tz * sm + nz * inset;
    box(x, walkY(x, z) + 0.6, z, (s1 - s0) / 2, 0.75, 0.12, alignX(tx, tz));
  }

  // ---------------------------------------------------------------- construction zones
  const zoneRng = new RNG('streetprops-construction');
  // work zones close the curbside parking strip only (never a travel lane), so roads stay open
  const zoneRoads = roads.roads.filter((r) => (r.type === 'street' || r.type === 'avenue') && !r.bridge && r.length > 160 && r.w / 2 - driveBand(r)[1] >= 2.2);
  const nZones = Math.round(12 * density);
  for (let zi = 0, tries = 0; zi < nZones && tries < 80; tries++) {
    const r = zoneRng.pick(zoneRoads);
    const side = zoneRng.bool() ? 1 : -1;
    const s = zoneRng.float(40, r.length - 60);
    let ok = true;
    const cones = [];
    const stripW = r.w / 2 - driveBand(r)[1];
    const laneOff = r.w / 2 - stripW / 2; // centre of the parking strip
    walkRoadSide(r, side, 1000, laneOff, s, (p) => {
      if (nearIntersection(p.x, p.z, 12) || isWater(p.x, p.z) || !free(p.x, p.z, 2.5)) {
        ok = false;
        return false;
      }
      cones.push(p);
      return false;
    });
    if (!ok || !cones.length) continue;
    zi++;
    const p0 = cones[0];
    const m = { x: p0.tx * side, z: p0.tz * side }; // traffic direction in this lane
    const n = { x: p0.nx, z: p0.nz };
    const at = (along, out) => ({ x: p0.x + m.x * along + n.x * out, z: p0.z + m.z * along + n.z * out });
    occ.add(p0.x + m.x * 6, p0.z + m.z * 6, 9);
    for (let a = -28; a <= 20; a += 8) {
      const q = at(a, 0);
      noParking.push({ x: q.x, z: q.z, r: 4.5, kind: 'roadwork' });
    }
    // n points to the curb; the strip edge on the lane side is at -half. A readable work zone, in
    // traffic order: ROAD WORK AHEAD sign, a barricade closing the strip, a cone taper from the curb
    // to the lane edge, the arrow board behind it, drums along the lane edge past steel plates over
    // the trench, the excavator and its spoil heap, and a barricade closing the far end.
    const half = stripW / 2;
    const okZ = (q, pad) => !inDriveLane(q.x, q.z, pad) && onRoad(q.x, q.z, 0) && !nearIntersection(q.x, q.z, 2);
    const faceUp = faceRot(-m.x, -m.z); // faces oncoming traffic
    const along = faceRot(m.x, m.z) + Math.PI; // local -z points against traffic
    const barricadeAt = (q) => {
      put('barricade', q.x, gh(q.x, q.z), q.z, faceUp, { knock: true });
      const fx = -Math.sin(faceUp), fz = -Math.cos(faceUp);
      // striped boards face both ways (the far-end barricade is seen from behind by the next lane)
      for (const by of BARRICADE.boards) {
        for (const sd of [1, -1]) sign(signs, q.x + fx * 0.016 * sd, gh(q.x, q.z) + by, q.z + fz * 0.016 * sd, faceUp + (sd < 0 ? Math.PI : 0), BARRICADE.w, BARRICADE.boardH, 'barricade', 'barricade');
      }
    };
    {
      const q = at(-14.5, Math.min(0.2, half - 0.95));
      if (okZ(q, 0.3)) barricadeAt(q);
    }
    for (let i = 0; i < 6; i++) {
      const q = at(-12 + i * 2.4, half - 0.35 - i * ((2 * half - 0.75) / 5));
      if (okZ(q, 0.25)) put('cone', q.x, gh(q.x, q.z), q.z, zoneRng.float(0, 6.28), { knock: true });
    }
    {
      const q = at(1.2, half - 0.85);
      if (okZ(q, 0.75)) {
        put('arrowBoard', q.x, gh(q.x, q.z), q.z, faceUp);
        box(q.x, gh(q.x, q.z) + 1.6, q.z, 0.8, 1.6, 0.8, faceUp);
      }
    }
    for (let i = 0; i < 4; i++) {
      const q = at(3.5 + i * 4, -half + 0.6);
      if (okZ(q, 0.4)) put('drum', q.x, gh(q.x, q.z), q.z, zoneRng.float(0, 6.28), { knock: true });
    }
    for (const a of [6.2, 8.65]) {
      const q = at(a, half - 0.8);
      if (okZ(q, 0.7)) put('roadPlate', q.x, gh(q.x, q.z) + 0.004, q.z, along);
    }
    {
      const q = at(13.6, half - 0.85);
      if (okZ(q, 0.75)) {
        put('excavator', q.x, gh(q.x, q.z), q.z, faceUp);
        box(q.x, gh(q.x, q.z) + 1.0, q.z, 0.72, 1.0, 0.95, faceUp);
      }
      const sp = at(16.6, half - 0.75);
      if (okZ(sp, 0.75)) put('spoilPile', sp.x, gh(sp.x, sp.z), sp.z, zoneRng.float(0, 6.28));
    }
    {
      const q = at(19, Math.min(0.2, half - 0.95));
      if (okZ(q, 0.3)) barricadeAt(q);
    }
    const ws = at(-24, half - 0.55);
    put('signStand', ws.x, gh(ws.x, ws.z), ws.z, faceUp, { knock: true });
    sign(signs, ws.x, gh(ws.x, ws.z) + SIGN_STAND.y, ws.z, faceUp, SIGN_STAND.size, SIGN_STAND.size, 'roadwork', 'back');
  }

  // ---------------------------------------------------------------- light pools follow the ground
  // Each pool is split at up to two curb lines: the sidewalk part sits on the lamp's ground, the
  // carriageway part on the road surface, so no disc floats over the road below a raised curb.
  for (const l of lamps) {
    const R = (l.gas ? 9 : 13) / 2;
    const pool = { R, a: null, b: null, roadY: l.ground };
    const curb = (exclude) => {
      const n = roads.nearest(l.x, l.z, (r) => !r.bridge && r !== exclude, R + 30);
      if (!n || n.d < n.road.w / 2 + 0.2) return null; // lamp on the carriageway / median: no split
      const dc = n.d - n.road.w / 2;
      if (dc > R) return null;
      const nx = (n.px - l.x) / n.d, nz = (n.pz - l.z) / n.d;
      return { n, nx, nz, dc, v: [nx, nz, dc / R] };
    };
    const A = curb(null);
    if (A) {
      const rx = l.x + A.nx * (A.dc + 1.2), rz = l.z + A.nz * (A.dc + 1.2);
      const roadY = reportsCurb ? gh(rx, rz) : Math.max(gh(rx, rz), swY - 0.04);
      if (roadY < l.ground - 0.02) {
        pool.a = A.v;
        pool.roadY = roadY;
        const B = curb(A.n.road);
        if (B && B.nx * A.nx + B.nz * A.nz < 0.9) pool.b = B.v;
      }
    }
    l.pool = pool;
  }

  // ---------------------------------------------------------------- drive-lane sweep
  // Nothing that stands on the ground may sit in a travel lane or a junction turn connector.
  // Offenders are dropped together with their sign faces and colliders; only pieces whose removal
  // would orphan other geometry (wires, signal arms, canopies) are kept and counted.
  const OVERHEAD = new Set(['signalArm', 'signalHead', 'pedHead', 'wireSpan']);
  const FIXED = new Set(['signalPole', 'utilityPole', 'utilityPoleT', 'headhouse', 'entrance', 'shelterFrame', 'shelterGlass', 'statue']);
  const CARRIERS = new Set(['signPost', 'namePost', 'pylon', 'aframe', 'newsrowA', 'newsrowB', 'mailbox', 'barricade', 'signStand']); // carry sign faces
  const laneAudit = { checked: 0, removed: {}, staticInLane: {}, ex: [] };
  const goneAt = [], goneCol = [];
  for (const [layer, list] of Object.entries(inst)) {
    if (OVERHEAD.has(layer)) continue;
    const r = FOOT[layer] ? Math.min(0.6, Math.max(FOOT[layer][0], FOOT[layer][1])) : 0.15;
    const keep = [];
    for (const it of list) {
      laneAudit.checked++;
      if (!inDriveLane(it.x, it.z, 0.1) && !inGraphLane(it.x, it.z, r, it.y)) {
        keep.push(it);
        continue;
      }
      if (laneAudit.ex.length < 10) laneAudit.ex.push([layer, +it.x.toFixed(1), +it.z.toFixed(1)]);
      if (FIXED.has(layer)) {
        laneAudit.staticInLane[layer] = (laneAudit.staticInLane[layer] || 0) + 1;
        keep.push(it);
      } else {
        laneAudit.removed[layer] = (laneAudit.removed[layer] || 0) + 1;
        if (CARRIERS.has(layer)) goneAt.push(it.x, it.z);
        else goneCol.push(it.x, it.z);
      }
    }
    inst[layer] = keep;
  }
  // sign faces and panels mounted on removed posts / boxes
  const orphan = (q, rr = 0.95, list = goneAt) => {
    for (let i = 0; i < list.length; i += 2) if (Math.hypot(q.x - list[i], q.z - list[i + 1]) < rr) return true;
    return false;
  };
  const orphanCol = (c) => orphan(c, 0.3) || orphan(c, 0.3, goneCol);
  if (goneAt.length) {
    const n0 = signs.length + panels.length;
    for (const L of [signs, panels]) {
      const keep = L.filter((q) => !orphan(q));
      L.length = 0;
      L.push(...keep);
    }
    laneAudit.signsRemoved = n0 - signs.length - panels.length;
  }
  // colliders: the vehicles' lane volume is ~0.85 of the lane width; test the whole footprint
  const colliderInLane = (c) => {
    if (c.kind === 'cyl') return inGraphLane(c.x, c.z, (c.r || 0.1) + 0.05, c.y) || inDriveLane(c.x, c.z, c.r || 0.1) || orphanCol(c);
    if (c.kind === 'box') {
      const cs = Math.cos(c.rot || 0), sn = Math.sin(c.rot || 0);
      for (const [u, v] of [[0, 0], [1, 1], [1, -1], [-1, 1], [-1, -1], [1, 0], [-1, 0], [0, 1], [0, -1]]) {
        const lx = u * c.hx, lz = v * c.hz;
        const x = c.x + lx * cs + lz * sn, z = c.z - lx * sn + lz * cs;
        if (inGraphLane(x, z, 0.05, c.y) || inDriveLane(x, z, 0)) return true;
      }
      return orphanCol(c);
    }
    return inDriveLane(c.x, c.z, 0);
  };
  const keepC = [];
  laneAudit.collidersRemoved = {};
  for (const c of colliders) {
    if (colliderInLane(c)) laneAudit.collidersRemoved[c.kind] = (laneAudit.collidersRemoved[c.kind] || 0) + 1;
    else keepC.push(c);
  }
  colliders.length = 0;
  colliders.push(...keepC);
  laneAudit.collidersInLane = 0;

  return { inst, signs, panels, colliders, lamps, intersections, signalHeads, pedHeads, roads, stations, noParking, laneAudit };
}
