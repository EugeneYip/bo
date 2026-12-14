#!/usr/bin/env node
// End-to-end drive test. For every bridge in the road graph (both directions) and a set of long
// cross-district city routes, the player car is spawned on the approach lane, aligned with it, and
// driven along the lane centreline by a Stanley-style lane follower (path heading + cross-track
// correction, ~13 m/s, slowing for curvature), with traffic off. A BLOCKER is the car stopping,
// getting stuck, flipping, falling through the world, ending up in the water or leaving the lane
// corridor. At each blocker the run records it (what was hit, a 1280x720 chase-camera screenshot),
// respawns the car on the route past it and carries on, so one run lists every blocker on a route.
// A route PASSES with no blockers.
//
//   node tools/drive_test.mjs [--only <regex on route name>] [--quality high] [--speed 13]
//                             [--no-city] [--no-bridges] [--first-blocker] [--out .qa/drive_test]
//
// Writes <out>/results.json and <out>/fail_<route>[_<n>].png; exit code 1 if any route fails.
//
// --popin (or tools/popin_probe.mjs): traffic and parked cars stay on and the run counts VISIBLE POPS
// instead: a traffic / parked car that appears or disappears while it is drawn at least half opaque
// (the renderer's own dissolve value), inside the camera view and not hidden behind static
// architecture (camera rays vs the STATIC colliders). Measured independently of the vehicle
// module's own spawn rules. The first 3 s after each (re)spawn of the test car are not counted
// (teleport). Blockers are informational here (waiting in traffic is normal). City routes only by
// default (--bridges adds the bridge crossings). A route passes with <= --max-pops pops (default 0).
// --popin-selftest removes one visible parked car by hand on the first route and checks that the
// probe reports it (that pop makes the route fail, as it should).
// Writes <out>/results.json (default out .qa/popin_probe).
import fs from 'node:fs';
import path from 'node:path';
import { launchGame, parseArgs, root, ensureDir } from './qa_common.mjs';

const args = parseArgs();
const popin = !!args.popin;
const out = ensureDir(path.resolve(root, args.out || (popin ? '.qa/popin_probe' : '.qa/drive_test')));
const t0 = Date.now();
const log = (...a) => console.log(`[${((Date.now() - t0) / 1000).toFixed(0)}s]`, ...a);

// Long city routes, authored as [x, n] (n = metres north; z = -n) like mapdata.js.
const CITY = [
  { name: 'city: Fenway -> Financial District', from: [-1560, -175], to: [800, 249] },
  { name: 'city: Cambridge Main St -> Charlestown', from: [-700, 800], to: [300, 845] },
  { name: 'city: Seaport -> Back Bay', from: [1150, -262], to: [-900, 62] },
  { name: 'city: South End -> North End', from: [-500, -446], to: [700, 618] },
  { name: 'city: Charlestown -> Kenmore', from: [190, 1000], to: [-1450, 72] },
  { name: 'city: Storrow Drive west -> east', from: [-1650, 213], to: [-90, 540] },
  { name: 'city: Memorial Drive east -> west', from: [-560, 630], to: [-1662, 379] },
  { name: 'city: Kenmore -> Allston (Comm Ave)', from: [-1460, 76], to: [-2900, 425] },
  { name: 'city: Allston -> Kenmore (Comm Ave)', from: [-2900, 425], to: [-1460, 70] },
  { name: 'city: Kenmore -> Union Sq (Brighton Ave)', from: [-1460, 76], to: [-3040, 702] },
  { name: 'city: Huntington outbound (Mass Ave -> Longwood)', from: [-1200, -380], to: [-1880, -852] },
  { name: 'city: Huntington inbound (Longwood -> Mass Ave)', from: [-1880, -858], to: [-1200, -380] },
  { name: 'city: BU -> MIT via BU Bridge', from: [-1673, 94], to: [-1150, 605] },
  { name: 'city: Allston Cambridge St -> Memorial Dr via River St Bridge', from: [-2500, 822], to: [-1884, 723] },
  { name: 'city: Fenway -> Mission Hill (Longwood Ave)', from: [-1560, -175], to: [-1700, -950] },
  // phase 2: Harvard, HBS / athletics, Cambridgeport
  { name: 'city: Harvard Sq -> HBS via Anderson Bridge', from: [-1953, 1630], to: [-2230, 1335] },
  { name: 'city: HBS -> Harvard Sq via Anderson Bridge', from: [-2232, 1325], to: [-1950, 1636] },
  { name: 'city: Memorial Dr west -> Harvard Sq', from: [-1768, 1100], to: [-1853, 1680] },
  { name: 'city: Cambridgeport Mass Ave -> Harvard Sq', from: [-1300, 1150], to: [-1853, 1690] },
  { name: 'city: Western Ave Bridge -> Central Sq', from: [-1990, 1069], to: [-1300, 1095] },
  { name: 'city: Central Sq -> Western Ave Bridge (Allston)', from: [-1320, 1103], to: [-2250, 1137] },
];

// ------------------------------------------------------------------------------------------------
// In-page helpers (serialised; no node-scope references)
function pagePlan(o) {
  const ctx = window.__game.ctx;
  const RG = ctx.world.roadGraph;
  const L = RG.lanes;
  const len = (pts) => {
    let s = 0;
    for (let i = 1; i < pts.length; i++) s += Math.hypot(pts[i].x - pts[i - 1].x, pts[i].z - pts[i - 1].z);
    return s;
  };
  // predecessor connectors: lane id -> [connector ids whose next is this lane]
  const preds = new Map();
  for (const c of L) if (c.edge == null && c.next && c.next.length) {
    const t = c.next[0];
    if (!preds.has(t)) preds.set(t, []);
    preds.get(t).push(c.id);
  }
  const turnRank = (c) => (c.turn === 'straight' ? 0 : c.turn === 'right' ? 1 : c.turn === 'left' ? 2 : 3);
  const edgeName = (lane) => (lane.edge != null ? RG.edges[lane.edge].name : null);
  // extend backwards from lane id until >= need metres (prefer straight, same road name)
  function back(id, need) {
    const seq = [];
    let cur = id, acc = 0, guard = 0;
    while (acc < need && guard++ < 12) {
      const cs = (preds.get(cur) || []).map((c) => L[c]).filter((c) => c.prev != null && c.turn !== 'uturn');
      if (!cs.length) break;
      const nm = edgeName(L[cur]);
      cs.sort((a, b) => turnRank(a) - turnRank(b) || (edgeName(L[b.prev]) === nm) - (edgeName(L[a.prev]) === nm));
      const c = cs[0];
      seq.unshift(c.prev, c.id);
      acc += len(c.pts) + len(L[c.prev].pts);
      cur = c.prev;
    }
    return seq;
  }
  function fwd(id, need) {
    const seq = [];
    let cur = id, acc = 0, guard = 0;
    while (acc < need && guard++ < 12) {
      const cs = (L[cur].next || []).map((c) => L[c]).filter((c) => c.next && c.next.length && c.turn !== 'uturn');
      if (!cs.length) break;
      const nm = edgeName(L[cur]);
      cs.sort((a, b) => turnRank(a) - turnRank(b) || (edgeName(L[b.next[0]]) === nm) - (edgeName(L[a.next[0]]) === nm));
      const c = cs[0];
      seq.push(c.id, c.next[0]);
      acc += len(c.pts) + len(L[c.next[0]].pts);
      cur = c.next[0];
    }
    return seq;
  }
  const routes = [];
  if (o.bridges) {
    for (const e of RG.edges) {
      if (!e.bridge) continue;
      for (const [dirName, ids] of [['fwd', e.lanesFwd || []], ['back', e.lanesBack || []]]) {
        if (!ids.length) continue;
        // outermost lane (curb side) and innermost: test the curb lane, it is the one most likely to clip
        const laneId = ids[ids.length - 1];
        const seq = [...back(laneId, 70), laneId, ...fwd(laneId, 45)];
        const from = L[laneId].from, to = L[laneId].to;
        routes.push({ name: `bridge: ${e.name} ${dirName} (node ${from} -> ${to})`, lanes: seq, bridge: e.name, mainLane: laneId });
      }
    }
  }
  // city routes via Dijkstra on lanes (cost = travel time)
  const nearestLane = (x, z) => {
    let best = null, bd = 1e9;
    for (const l of L) {
      if (l.edge == null) continue;
      for (const p of l.pts) {
        const d = Math.hypot(p.x - x, p.z - z);
        if (d < bd) {
          bd = d;
          best = l.id;
        }
      }
    }
    return best;
  };
  for (const c of o.city || []) {
    const a = nearestLane(c.from[0], -c.from[1]), b = nearestLane(c.to[0], -c.to[1]);
    const dist = new Float64Array(L.length).fill(Infinity), prev = new Int32Array(L.length).fill(-1);
    const done = new Uint8Array(L.length);
    dist[a] = 0;
    const heap = [[0, a]];
    while (heap.length) {
      let bi = 0;
      for (let i = 1; i < heap.length; i++) if (heap[i][0] < heap[bi][0]) bi = i;
      const [d, u] = heap.splice(bi, 1)[0];
      if (done[u]) continue;
      done[u] = 1;
      if (u === b) break;
      for (const v of L[u].next || []) {
        const lv = L[v];
        const w = len(lv.pts) / Math.max(4, lv.speed || 10) + (lv.turn === 'left' || lv.turn === 'right' ? 4 : 0) + (lv.turn === 'uturn' ? 300 : 0);
        if (d + w < dist[v]) {
          dist[v] = d + w;
          prev[v] = u;
          heap.push([dist[v], v]);
        }
      }
    }
    if (!done[b]) {
      routes.push({ name: c.name, lanes: [], error: 'no lane path' });
      continue;
    }
    const seq = [];
    for (let u = b; u !== -1; u = prev[u]) seq.unshift(u);
    routes.push({ name: c.name, lanes: seq, city: true });
  }
  // build polylines
  for (const r of routes) {
    const pts = [];
    for (const id of r.lanes) for (const p of L[id].pts) {
      const q = pts[pts.length - 1];
      if (!q || Math.hypot(q.x - p.x, q.z - p.z) > 0.3) pts.push({ x: p.x, z: p.z, y: p.y ?? 0, lane: id });
    }
    const dense = [];
    for (let i = 0; i < pts.length; i++) {
      if (i > 0) {
        const a = pts[i - 1], b = pts[i];
        const n = Math.floor(Math.hypot(b.x - a.x, b.z - a.z) / 2);
        for (let k = 1; k <= n; k++) {
          const t = k / (n + 1);
          dense.push({ x: a.x + (b.x - a.x) * t, z: a.z + (b.z - a.z) * t, y: a.y + (b.y - a.y) * t, lane: b.lane });
        }
      }
      dense.push(pts[i]);
    }
    r.pts = dense;
    r.length = Math.round(len(dense));
    r.roads = [...new Set(r.lanes.map((id) => edgeName(L[id])).filter(Boolean))];
  }
  return routes;
}

function pageDriveInit(o) {
  const ctx = window.__game.ctx;
  const { RAPIER, world } = ctx.physics;
  if (!o.popin) {
    if (ctx.quality && ctx.quality.settings) ctx.quality.settings.trafficCount = 0;
    if (ctx.traffic) {
      if (ctx.traffic.setDensity) ctx.traffic.setDensity(0);
      if (ctx.traffic.clear) ctx.traffic.clear();
    }
  }
  const keep = /vehic|prop|camera|player|traffic|hazard|fleet/i;
  const drop = /build|landmark|ped|crowd|veget|tree|water|light|weather|sky|post|^ui$|hud|audio|gameplay|layout|^world$|atmos/i;
  const systems = ctx.engine.systems.map((s) => s.name || '?');
  window.__qaDrive = { keep, drop, systems, collisions: [] };
  if (o.popin) {
    // ---- visible-pop probe (independent of the vehicle module's own hidden-spawn rules) ----
    const SENT = -7;
    const G = ((0xffff & 0xffff) << 16) | 1; // query vs STATIC colliders (buildings, landmarks, walls)
    const cam = ctx.engine.camera;
    const v = cam.position.clone();
    const ray = new RAPIER.Ray({ x: 0, y: 0, z: 0 }, { x: 0, y: 0, z: 1 });
    const clearTo = (x, y, z) => {
      const cp = cam.position;
      const dx = x - cp.x, dy = y - cp.y, dz = z - cp.z, d = Math.hypot(dx, dy, dz);
      if (d < 1) return true;
      ray.origin.x = cp.x; ray.origin.y = cp.y; ray.origin.z = cp.z;
      ray.dir.x = dx / d; ray.dir.y = dy / d; ray.dir.z = dz / d;
      const h = world.castRay(ray, d, true, undefined, G);
      return !h || h.timeOfImpact <= 0.3 || h.timeOfImpact >= d - 1.0;
    };
    const onScreen = (x, y, z) => {
      v.set(x, y, z).project(cam);
      return v.z > -1 && v.z < 1 && Math.abs(v.x) <= 1.0 && Math.abs(v.y) <= 1.0;
    };
    // is car c visible this frame? (drawn by the fleet at < 0.5 dissolve, a point on screen with a clear ray)
    const seen = (c) => {
      const f = c.misc ? c.misc[2] : 0;
      if (f === SENT || !(f < 0.5)) return false;
      const L = (c.spec && c.spec.L) || 4.6, tx = -Math.sin(c.yaw || 0), tz = -Math.cos(c.yaw || 0), y = (c.y || 0) + 1.0;
      for (const k of [0, 0.45, -0.45]) {
        const x = c.x + tx * L * k, z = c.z + tz * L * k;
        if (onScreen(x, y, z) && clearTo(x, y, z)) return true;
      }
      return false;
    };
    const P = { prev: new Map(), events: [], spawns: 0, despawns: 0, visSum: 0, steps: 0 };
    window.__qaDrive.pop = P;
    // before a step: mark every car's dissolve slot so "not drawn this frame" can be told apart
    P.pre = () => {
      for (const c of ctx.vehicles.cars) if (c.misc) {
        c.__qaFade = c.misc[2];
        c.misc[2] = SENT;
      }
    };
    // after a step: diff the car set (pooled records that jump count as removed + created)
    P.post = (t, counting) => {
      cam.updateMatrixWorld();
      const cp = cam.position;
      const cur = new Map();
      for (const c of ctx.vehicles.cars) {
        const drawn = c.misc && c.misc[2] !== SENT;
        if (c.misc && !drawn) c.misc[2] = c.__qaFade;
        if (c === ctx.vehicles.current) continue;
        cur.set(c, drawn);
      }
      const tracked = (st) => st.role === 'traffic' || st.role === 'parked';
      const rec = (ev, c, st) => P.events.push({ ev, t: Math.round(t * 100) / 100, role: st.role, type: st.type, x: Math.round(st.x * 10) / 10, z: Math.round(st.z * 10) / 10, d: Math.round(Math.hypot(st.x - cp.x, st.z - cp.z)), fade: Math.round((st.fade ?? 0) * 100) / 100 });
      for (const [c, st] of P.prev) {
        if (cur.has(c) && Math.hypot(c.x - st.x, c.z - st.z) < 40) continue;
        P.prev.delete(c);
        if (!counting || !tracked(st)) continue;
        P.despawns++;
        if (st.vis) rec('pop-out', c, st);
      }
      let nVis = 0;
      for (const [c, drawn] of cur) {
        const vis = drawn && seen(c);
        if (vis) nVis++;
        const st = { x: c.x, z: c.z, role: c.role, type: c.type, vis, fade: drawn ? c.misc[2] : null };
        if (!P.prev.has(c) && counting && tracked(st)) {
          P.spawns++;
          if (vis) rec('pop-in', c, st);
        }
        P.prev.set(c, st);
        // --popin-selftest: remove one visible parked car by hand; the probe must report it next step
        if (o.popinSelftest && counting && !P.self && vis && c.role === 'parked' && ctx.vehicles.parked && ctx.vehicles.parked.release) {
          P.self = { x: Math.round(c.x * 10) / 10, z: Math.round(c.z * 10) / 10, t: Math.round(t * 100) / 100 };
          // what a careless despawn does: drop the car from the slot manager and the car set at once
          ctx.vehicles.parked.release(c);
          ctx.vehicles.cars.delete(c);
          if (c.body) {
            if (ctx.vehicles.unregisterBody) ctx.vehicles.unregisterBody(c);
            c.body.dispose();
            c.body = null;
          }
        }
      }
      if (counting) {
        P.visSum += nVis;
        P.steps++;
      }
    };
  }
  if (!window.__qaDrive.hooked) {
    ctx.events.on('vehicle:collision', (ev) => {
      const D = window.__qaDrive;
      if (!D.route) return;
      const p = ev.point || ev.position;
      let what = null;
      if (p && ev.intensity > 1.5) {
        const tags = window.__qa ? window.__qa.tags : new Map();
        const seen = [];
        world.intersectionsWithShape({ x: p.x, y: p.y, z: p.z }, { x: 0, y: 0, z: 0, w: 1 }, new RAPIER.Ball(0.35), (c) => {
          const t = tags.get(c.handle);
          if (t && (t.phase === 'vehicles' || t.phase === 'runtime')) return true;
          const tr = c.translation();
          seen.push({ phase: t ? t.phase : '?', seq: t ? t.seq : -1, shape: c.shape.type, x: Math.round(tr.x * 10) / 10, y: Math.round(tr.y * 10) / 10, z: Math.round(tr.z * 10) / 10 });
          return true;
        }, RAPIER.QueryFilterFlags.EXCLUDE_DYNAMIC | RAPIER.QueryFilterFlags.EXCLUDE_KINEMATIC | RAPIER.QueryFilterFlags.EXCLUDE_SENSORS);
        what = seen.slice(0, 3);
      }
      let car = null;
      if (p && ev.other === 'vehicle' && ctx.vehicles && ctx.vehicles.cars) {
        let bd = 8;
        for (const c of ctx.vehicles.cars) {
          if (c === ctx.vehicles.current) continue;
          const d = Math.hypot(c.x - p.x, c.z - p.z);
          if (d < bd) {
            bd = d;
            car = { role: c.role, type: c.type, x: Math.round(c.x * 10) / 10, z: Math.round(c.z * 10) / 10 };
          }
        }
      }
      if (ev.intensity > 1.5 && D.t > 0.2) D.collisions.push({ car, t: Math.round(D.t * 100) / 100, intensity: Math.round(ev.intensity * 10) / 10, other: ev.other, x: p ? Math.round(p.x * 10) / 10 : null, y: p ? Math.round(p.y * 100) / 100 : null, z: p ? Math.round(p.z * 10) / 10 : null, speed: Math.round(ev.vehicleSpeed * 10) / 10, colliders: what });
    });
    window.__qaDrive.hooked = true;
  }
  return systems;
}

function pageDriveStart({ r, o }) {
  const ctx = window.__game.ctx;
  const D = window.__qaDrive;
  const P = r.pts;
  // cumulative s and curvature-limited speed profile
  const cum = [0];
  for (let i = 1; i < P.length; i++) cum.push(cum[i - 1] + Math.hypot(P[i].x - P[i - 1].x, P[i].z - P[i - 1].z));
  const vmax = new Float64Array(P.length).fill(o.speed);
  for (let i = 1; i < P.length - 1; i++) {
    // heading change over +-6 m
    let a = i, b = i;
    while (a > 0 && cum[i] - cum[a] < 6) a--;
    while (b < P.length - 1 && cum[b] - cum[i] < 6) b++;
    const h1 = Math.atan2(P[i].x - P[a].x, P[i].z - P[a].z), h2 = Math.atan2(P[b].x - P[i].x, P[b].z - P[i].z);
    let dh = Math.abs(h2 - h1);
    if (dh > Math.PI) dh = 2 * Math.PI - dh;
    const ds = cum[b] - cum[a] || 1;
    const k = dh / ds;
    if (k > 1e-3) vmax[i] = Math.min(o.speed, Math.max(3.5, Math.sqrt(2.6 / k)));
  }
  for (let i = P.length - 2; i >= 0; i--) vmax[i] = Math.min(vmax[i], Math.sqrt(vmax[i + 1] ** 2 + 2 * 3.0 * (cum[i + 1] - cum[i])));
  // start point: first point, aligned with the path
  const s0 = 0;
  const i1 = Math.min(P.length - 1, P.findIndex((p, i) => cum[i] > 4) || 1);
  const tx = P[i1].x - P[0].x, tz = P[i1].z - P[0].z;
  const heading = Math.atan2(-tx, -tz);
  const v0 = Math.min(o.speed, vmax[0]);
  // disable heavy render-only systems for the drive
  for (const s of ctx.engine.systems) s.disabled = !!(s.name && D.drop.test(s.name) && !D.keep.test(s.name));
  if (!o.popin && ctx.traffic && ctx.traffic.clear) ctx.traffic.clear();
  const car = ctx.vehicles.spawnPlayerVehicle({ x: P[0].x, z: P[0].z, heading, model: o.model || 'sedan', speed: v0 });
  ctx.vehicles.current.cruise = 0;
  D.route = { name: r.name, P, cum, vmax, idx: 0, s: s0, s0, t0: 0, best: 0, bestT: 0, lowT: 0, maxDev: 0, maxDy: 0, len: cum[cum.length - 1], car, done: false, result: null, trace: [] };
  D.collisions = [];
  D.t = 0;
  return { heading, v0, len: D.route.len };
}

function pageDriveRun(o) {
  const ctx = window.__game.ctx;
  const D = window.__qaDrive;
  const R = D.route;
  const E = ctx.engine;
  const dt = E.fixedDt;
  const inp = ctx.input;
  const wrap = (a) => {
    while (a > Math.PI) a -= 2 * Math.PI;
    while (a < -Math.PI) a += 2 * Math.PI;
    return a;
  };
  const steps = Math.round(o.chunk / dt);
  for (let n = 0; n < steps && !R.done; n++) {
    const car = ctx.vehicles.current;
    if (!car) {
      R.done = true;
      R.result = { ok: false, reason: 'no player vehicle' };
      break;
    }
    const b = car.body.body;
    const t = b.translation();
    // project onto the path (search forward window)
    const P = R.P;
    let bi = R.idx, bd = Infinity;
    for (let i = Math.max(0, R.idx - 3); i < P.length && R.cum[i] < R.cum[R.idx] + 30; i++) {
      const d = Math.hypot(P[i].x - t.x, P[i].z - t.z);
      if (d < bd) {
        bd = d;
        bi = i;
      }
    }
    R.idx = bi;
    // segment projection for s and lateral deviation
    const j = Math.min(P.length - 1, bi + 1), i0 = j - 1;
    const ax = P[i0].x, az = P[i0].z, sx = P[j].x - ax, sz = P[j].z - az, sl = Math.hypot(sx, sz) || 1;
    const u = Math.max(0, Math.min(sl, ((t.x - ax) * sx + (t.z - az) * sz) / sl));
    const s = R.cum[i0] + u;
    const lat = Math.abs((-(t.x - ax) * sz + (t.z - az) * sx) / sl);
    const pathY = P[i0].y + (P[j].y - P[i0].y) * (u / sl);
    R.s = s;
    R.maxDev = Math.max(R.maxDev, lat);
    R.maxDy = Math.max(R.maxDy, Math.abs(t.y - 0.5 - pathY));
    // lookahead target
    const v = Math.hypot(b.linvel().x, b.linvel().z);
    const look = Math.max(2, Math.min(6, v * 0.35 + 1));
    let k = bi;
    while (k < P.length - 1 && R.cum[k] < s + look) k++;
    const k0 = Math.max(0, k - 1);
    const pathHead = Math.atan2(-(P[k].x - P[k0].x), -(P[k].z - P[k0].z));
    // signed cross-track error (+ = car is left of the path)
    const eSigned = ((t.x - ax) * sz - (t.z - az) * sx) / sl;
    const yaw = car.yaw;
    const want = pathHead - Math.atan2(1.2 * eSigned, v + 2);
    const err = wrap(want - yaw);
    const steer = Math.max(-1, Math.min(1, -err * 2.6));
    let vt = R.vmax[bi];
    if (o.popin) {
      const fx = -Math.sin(car.yaw), fz = -Math.cos(car.yaw);
      for (const c of ctx.vehicles.cars) {
        if (c === car) continue;
        const dx = c.x - t.x, dz = c.z - t.z;
        const ahead = dx * fx + dz * fz;
        if (ahead < 0 || ahead > 30 || Math.abs(dx * fz - dz * fx) > 2.4) continue;
        vt = Math.min(vt, Math.max(0, (ahead - 7.5) * 0.7));
      }
    }
    let thr = 0, brk = 0;
    if (v < vt) thr = Math.max(0, Math.min(1, 0.35 + (vt - v) * 0.4));
    else if (v > vt + 1.5 || (vt < 0.5 && v > 0.2)) brk = Math.min(1, Math.max(0.4, (v - vt) * 0.3));
    inp.virtual.moveY = thr > 0 ? thr : -brk;
    inp.virtual.moveX = steer;
    // step the simulation (same order as engine.advance, without rendering)
    // (engine._step = fixedUpdate + physics + postPhysics when the engine has it)
    if (D.pop) D.pop.pre();
    if (typeof E._step === 'function' && E.fixedDt === dt) E._step(ctx);
    else {
      for (const sy of E.systems) if (sy.fixedUpdate && !sy.disabled) sy.fixedUpdate(dt, ctx);
      if (E.physicsStep) E.physicsStep(dt);
      for (const sy of E.systems) if (sy.postPhysics && !sy.disabled) sy.postPhysics(dt, ctx);
    }
    E.alpha = 1;
    for (const sy of E.systems) if (sy.update && !sy.disabled) sy.update(dt, ctx);
    for (const sy of E.systems) if (sy.lateUpdate && !sy.disabled) sy.lateUpdate(dt, ctx);
    E.time += dt;
    inp.endFrame();
    D.t += dt;
    if (D.pop) D.pop.post(D.t, D.t - R.t0 > 3);
    // checks
    const tt = b.translation();
    if (R.trace.length === 0 || D.t - R.trace[R.trace.length - 1].t >= 0.25) R.trace.push({ t: Math.round(D.t * 100) / 100, x: Math.round(tt.x * 10) / 10, y: Math.round(tt.y * 100) / 100, z: Math.round(tt.z * 10) / 10, v: Math.round(v * 10) / 10, s: Math.round(s), lat: Math.round(lat * 10) / 10, pathY: Math.round(pathY * 100) / 100, steer: Math.round(steer * 100) / 100, err: Math.round(err * 100) / 100, thr: Math.round(inp.virtual.moveY * 100) / 100 });
    if (s > R.best + 1) {
      R.best = s;
      R.bestT = D.t;
    }
    if (v < 1.0) R.lowT += dt;
    else R.lowT = 0;
    const fail = (reason, extra = {}) => {
      R.done = true;
      R.result = { ok: false, reason, x: Math.round(tt.x * 10) / 10, y: Math.round(tt.y * 100) / 100, z: Math.round(tt.z * 10) / 10, s: Math.round(s), pathY: Math.round(pathY * 100) / 100, t: Math.round(D.t * 10) / 10, speed: Math.round(v * 10) / 10, ...extra };
    };
    if (s >= R.len - 4) {
      R.done = true;
      R.result = { ok: true, t: Math.round(D.t * 10) / 10 };
    } else if (car.body.isFlipped()) fail('flipped');
    else if (car.body.inWater || (tt.y < -0.9 && pathY > -0.5)) fail('in water');
    else if (tt.y < -2.2) fail('fell through the world');
    else if (lat > 9) fail('left the lane corridor', { lateral: Math.round(lat * 10) / 10 });
    else if ((D.t - R.t0 > 1.5 && R.lowT > (o.popin ? 45 : 2.5)) || (D.t - R.bestT > (o.popin ? 50 : 4) && v < 3)) {
      // blocked: compare with the lane profile just ahead (a step up the car cannot climb)
      let ahead = pathY;
      for (let q = bi; q < P.length && R.cum[q] < s + 8; q++) ahead = Math.max(ahead, P[q].y);
      if (ahead - tt.y > 0.3) fail(`blocked by a ${(ahead - tt.y).toFixed(2)} m step up (car y ${tt.y.toFixed(2)}, lane profile y ${ahead.toFixed(2)} within 8 m)`, { stepAhead: Math.round((ahead - tt.y) * 100) / 100 });
      else fail(R.lowT > 2.5 ? 'stopped' : 'stuck (no progress for 4 s)');
    }
    else if (D.t - R.t0 > (R.len - R.s0) / (o.popin ? 3 : 5) + 20) fail('timeout');
  }
  inp.virtual.moveY = 0;
  inp.virtual.moveX = 0;
  return { done: R.done, s: Math.round(R.s), len: Math.round(R.len), t: Math.round(D.t * 10) / 10, result: R.result };
}

// after a blocker: collisions + trace of the blocked segment (systems on for the screenshot)
function pageDriveBlocker() {
  const ctx = window.__game.ctx;
  const D = window.__qaDrive;
  const R = D.route;
  const res = { collisions: D.collisions.slice(0, 6), trace: R.trace.slice(-12) };
  for (const s of ctx.engine.systems) s.disabled = false;
  return res;
}

// respawn on the route `skip` metres past the blocker and keep driving
function pageDriveResume({ skip, o }) {
  const ctx = window.__game.ctx;
  const D = window.__qaDrive;
  const R = D.route;
  const P = R.P, cum = R.cum;
  const target = (R.result && R.result.s != null ? R.result.s : R.s) + skip;
  if (target >= R.len - 8) return { ok: false };
  let k = 0;
  while (k < P.length - 1 && cum[k] < target) k++;
  let k2 = k;
  while (k2 < P.length - 1 && cum[k2] - cum[k] < 4) k2++;
  const heading = Math.atan2(-(P[k2].x - P[k].x), -(P[k2].z - P[k].z));
  for (const s of ctx.engine.systems) s.disabled = !!(s.name && D.drop.test(s.name) && !D.keep.test(s.name));
  try {
    ctx.vehicles.exitPlayerVehicle(true);
  } catch (e) {}
  if (!o.popin && ctx.traffic && ctx.traffic.clear) ctx.traffic.clear();
  R.car = ctx.vehicles.spawnPlayerVehicle({ x: P[k].x, z: P[k].z, heading, model: o.model || 'sedan', speed: Math.min(o.speed, R.vmax[k]) });
  ctx.vehicles.current.cruise = 0;
  Object.assign(R, { idx: k, s: cum[k], s0: cum[k], t0: D.t, best: cum[k], bestT: D.t, lowT: 0, done: false, result: null });
  D.collisions = [];
  return { ok: true, s: Math.round(cum[k]) };
}

function pageDriveEnd(withShot) {
  const ctx = window.__game.ctx;
  const D = window.__qaDrive;
  const R = D.route;
  const res = { result: R.result, maxLateral: Math.round(R.maxDev * 10) / 10, collisions: D.collisions.slice(0, 12), trace: R.trace.slice(-24) };
  if (D.pop) {
    // visibleCars: mean number of traffic / parked cars the probe saw per step (sanity: > 0)
    res.pop = { spawns: D.pop.spawns, despawns: D.pop.despawns, visibleCars: Math.round((D.pop.visSum / Math.max(1, D.pop.steps)) * 10) / 10, events: D.pop.events.slice(0, 40), pops: D.pop.events.length };
    D.pop.visSum = D.pop.steps = 0;
    if (D.pop.self && !D.pop.selfReported) {
      const S = D.pop.self;
      res.pop.selftest = { ...S, detected: D.pop.events.some((e) => e.ev === 'pop-out' && Math.hypot(e.x - S.x, e.z - S.z) < 1) };
      D.pop.selfReported = true;
    }
    D.pop.events = [];
    D.pop.spawns = D.pop.despawns = 0;
    D.pop.prev.clear();
  }
  for (const s of ctx.engine.systems) s.disabled = false;
  if (!withShot) {
    ctx.vehicles.exitPlayerVehicle(true);
    D.route = null;
  }
  return res;
}

// what the car hit at a blocker, e.g. "prop props#4133 @(-1190.9,-213.4)" or "parked van @(x,z)"
function blockerWhat(b) {
  const c = (b.collisions || []).filter((h) => h.other !== 'ground')[0] || (b.collisions || [])[0];
  if (!c) return b.stepAhead ? 'step up' : 'no collision recorded';
  if (c.car) return `${c.car.role} ${c.car.type} @(${c.car.x},${c.car.z})`;
  const k = (c.colliders || []).find((q) => !(q.phase === 'layout' && q.seq === 0)) || (c.colliders || [])[0];
  return k ? `${c.other} ${k.phase}#${k.seq} @(${k.x},${k.z})` : `${c.other} @(${c.x},${c.z})`;
}

// ------------------------------------------------------------------------------------------------
const quality = args.quality || 'high';
const opts = { speed: +(args.speed || 13), chunk: 2, popin, popinSelftest: popin && !!args['popin-selftest'], bridges: popin ? !!args.bridges : !args['no-bridges'], city: args['no-city'] ? [] : CITY };
const maxPops = +(args['max-pops'] || 0);
log(`launching game (quality ${quality})`);
const game = await launchGame({ quality, url: args.url, label: popin ? 'qa popin_probe' : 'qa drive_test' });
const results = [];
let code = 0;
try {
  log(`game ready in ${(game.loadMs / 1000).toFixed(0)}s`);
  const page = game.page;
  const systems = await page.evaluate(pageDriveInit, opts);
  log(`systems: ${systems.join(', ')}`);
  let routes = await page.evaluate(pagePlan, opts);
  if (args.only) routes = routes.filter((r) => new RegExp(args.only, 'i').test(r.name));
  log(`${routes.length} routes`);
  for (const r of routes) {
    const rec = { name: r.name, length: r.length, roads: r.roads, lanes: r.lanes.length, start: r.pts[0] ? { x: +r.pts[0].x.toFixed(1), z: +r.pts[0].z.toFixed(1) } : null, end: r.pts.length ? { x: +r.pts[r.pts.length - 1].x.toFixed(1), z: +r.pts[r.pts.length - 1].z.toFixed(1) } : null };
    if (r.error || r.pts.length < 2) {
      rec.ok = false;
      rec.reason = r.error || 'empty route';
      results.push(rec);
      log(`✗ ${r.name}: ${rec.reason}`);
      continue;
    }
    const tr = Date.now();
    await page.evaluate(pageDriveStart, { r, o: opts });
    // drive to the end; at each blocker record it, screenshot it, respawn past it and carry on
    // (--first-blocker stops at the first one), so one run lists every blocker on the route
    const blockers = [];
    const slug = r.name.replace(/[^a-z0-9]+/gi, '_').replace(/^_|_$/g, '').toLowerCase();
    let st, skip = 15, tries = 0;
    for (;;) {
      do st = await page.evaluate(pageDriveRun, opts);
      while (!st.done);
      if (st.result.ok) break;
      const b = { ...st.result, ...(await page.evaluate(pageDriveBlocker)) };
      const prev = blockers[blockers.length - 1];
      const again = !!prev && b.s < prev.s + skip + 6; // blocked again right after the respawn
      skip = again ? Math.min(120, skip * 2) : 15; // still blocked: jump further
      if (again && blockerWhat(b) === blockerWhat(prev)) {
        // same obstacle (respawned inside or next to it): one blocker, not two
        prev.repeats = (prev.repeats || 0) + 1;
        log(`  (same obstacle again at s=${b.s}, skipping ${skip} m)`);
      } else {
        // screenshot from the chase camera: systems are back on, let the camera / streaming settle
        if (blockers.length < 6 && !popin) {
          await page.evaluate(() => {
            window.__game.advance(0.05);
            window.__game.advance(0.05);
          });
          b.screenshot = path.join(out, `fail_${slug}${blockers.length ? `_${blockers.length + 1}` : ''}.png`);
          await page.screenshot({ path: b.screenshot, timeout: 180000 });
        }
        blockers.push(b);
        log(`  blocker ${blockers.length}: ${b.reason} at (${b.x}, ${b.y}, ${b.z}) s=${b.s}/${r.length}  ${blockerWhat(b)}`);
      }
      if (args['first-blocker'] || ++tries >= 20) break;
      const rs = await page.evaluate(pageDriveResume, { skip, o: opts });
      if (!rs.ok) break;
    }
    const fin = await page.evaluate(pageDriveEnd, false);
    const first = blockers[0] || {};
    Object.assign(rec, blockers.length ? first : st.result, {
      ok: !blockers.length && !!st.result.ok, reachedEnd: !!st.result.ok, maxLateral: fin.maxLateral,
      blockers: blockers.map((b) => ({ ...b, what: blockerWhat(b) })), collisions: blockers.length ? first.collisions : fin.collisions,
      trace: blockers.length ? first.trace : undefined, screenshot: first.screenshot, wallMs: Date.now() - tr,
    });
    if (popin) {
      rec.pop = fin.pop;
      rec.blockersInfo = rec.blockers.length;
      rec.ok = fin.pop.pops <= maxPops;
    }
    if (!rec.ok) code = 1;
    results.push(rec);
    if (popin) {
      log(`${rec.ok ? '✓ PASS' : '✗ FAIL'} ${r.name}  ${rec.length} m  visible pops ${fin.pop.pops} (spawns ${fin.pop.spawns}, removals ${fin.pop.despawns}, ~${fin.pop.visibleCars} cars in view)${blockers.length ? `  [${blockers.length} stop(s), info]` : ''}`);
      if (fin.pop.selftest) log(`    self-test: removed a visible parked car at (${fin.pop.selftest.x}, ${fin.pop.selftest.z}) by hand: ${fin.pop.selftest.detected ? 'DETECTED (probe works)' : 'NOT DETECTED (probe broken)'}`);
      for (const e of fin.pop.events.slice(0, 8)) log(`    ${e.ev} ${e.role} ${e.type} at (${e.x}, ${e.z}) ${e.d} m from camera, dissolve ${e.fade}, t=${e.t}`);
      continue;
    }
    log(`${rec.ok ? '✓ PASS' : '✗ FAIL'} ${r.name}  ${rec.length} m  ${rec.ok ? `${rec.t}s` : `${blockers.length} blocker(s), first: ${rec.reason} at (${rec.x}, ${rec.y}, ${rec.z}) s=${rec.s}/${rec.length}${rec.reachedEnd ? ', reached the end' : ''}`}  lat≤${rec.maxLateral}m`);
  }
} catch (e) {
  console.error('drive test failed:', e);
  code = 2;
} finally {
  await game.close();
}
fs.writeFileSync(path.join(out, 'results.json'), JSON.stringify({ date: new Date().toISOString(), mode: popin ? 'popin' : 'drive', quality, speed: opts.speed, errors: game.errors, results }, null, 1));
if (popin) {
  const pops = results.reduce((n, r) => n + (r.pop ? r.pop.pops : 0), 0);
  const sp = results.reduce((n, r) => n + (r.pop ? r.pop.spawns + r.pop.despawns : 0), 0);
  console.log(`\npop-in probe: ${pops} visible pops in ${sp} spawns/removals over ${results.length} routes  RESULT: ${code ? 'FAIL' : 'PASS'}`);
  console.log(`wrote ${path.join(out, 'results.json')}`);
  log('done');
  process.exit(code);
}
const pass = results.filter((r) => r.ok).length;
console.log(`\n${pass}/${results.length} routes passed`);
console.log(`${results.reduce((n, r) => n + (r.blockers ? r.blockers.length : 0), 0)} blockers`);
for (const r of results.filter((x) => !x.ok)) {
  if (!r.blockers || !r.blockers.length) console.log(`  FAIL ${r.name}: ${r.reason}`);
  else for (const b of r.blockers) console.log(`  FAIL ${r.name}: ${b.reason} at (${b.x}, ${b.y}, ${b.z}) s=${b.s}/${r.length}  ${b.what}${b.screenshot ? `  ${b.screenshot}` : ''}`);
}
console.log(`wrote ${path.join(out, 'results.json')}`);
log('done');
process.exit(code);
