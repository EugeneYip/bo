#!/usr/bin/env node
// End-to-end drive test. For every bridge in the road graph (both directions) and a set of long
// cross-district city routes, the player car is spawned on the approach lane, aligned with it, and
// driven along the lane centreline by a pure-pursuit controller (steer toward a lookahead point,
// ~13 m/s, slowing for curvature). A route FAILS when the car stops, gets stuck, flips, falls through
// the world, ends up in the water or leaves the lane corridor before reaching the far end.
// Each failure gets a 1280x720 screenshot (deviceScaleFactor 1) from the chase camera.
//
//   node tools/drive_test.mjs [--only <regex on route name>] [--quality high] [--speed 13]
//                             [--no-city] [--no-bridges] [--out .qa/drive_test] [--url http://..]
//
// Writes <out>/results.json and <out>/fail_<route>.png; exit code 1 if any route fails.
import fs from 'node:fs';
import path from 'node:path';
import { launchGame, parseArgs, root, ensureDir } from './qa_common.mjs';

const args = parseArgs();
const out = ensureDir(path.resolve(root, args.out || '.qa/drive_test'));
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
  { name: 'city: Memorial Drive east -> west', from: [-560, 625], to: [-1650, 612] },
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
  if (ctx.quality && ctx.quality.settings) ctx.quality.settings.trafficCount = 0;
  if (ctx.traffic) {
    if (ctx.traffic.setDensity) ctx.traffic.setDensity(0);
    if (ctx.traffic.clear) ctx.traffic.clear();
  }
  const keep = /vehic|prop|camera|player|traffic|hazard|fleet/i;
  const drop = /build|landmark|ped|crowd|veget|tree|water|light|weather|sky|post|^ui$|hud|audio|gameplay|layout|^world$|atmos/i;
  const systems = ctx.engine.systems.map((s) => s.name || '?');
  window.__qaDrive = { keep, drop, systems, collisions: [] };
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
  if (ctx.traffic && ctx.traffic.clear) ctx.traffic.clear();
  const car = ctx.vehicles.spawnPlayerVehicle({ x: P[0].x, z: P[0].z, heading, model: o.model || 'sedan', speed: v0 });
  ctx.vehicles.current.cruise = 0;
  D.route = { name: r.name, P, cum, vmax, idx: 0, s: s0, best: 0, bestT: 0, lowT: 0, maxDev: 0, maxDy: 0, len: cum[cum.length - 1], car, done: false, result: null, trace: [] };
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
    const vt = R.vmax[bi];
    let thr = 0, brk = 0;
    if (v < vt) thr = Math.max(0, Math.min(1, 0.35 + (vt - v) * 0.4));
    else if (v > vt + 1.5) brk = Math.min(1, (v - vt) * 0.3);
    inp.virtual.moveY = thr > 0 ? thr : -brk;
    inp.virtual.moveX = steer;
    // step the simulation (same order as engine.advance, without rendering)
    // (engine._step = fixedUpdate + physics + postPhysics when the engine has it)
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
    else if ((D.t > 1.5 && R.lowT > 2.5) || (D.t - R.bestT > 4 && v < 3)) {
      // blocked: compare with the lane profile just ahead (a step up the car cannot climb)
      let ahead = pathY;
      for (let q = bi; q < P.length && R.cum[q] < s + 8; q++) ahead = Math.max(ahead, P[q].y);
      if (ahead - tt.y > 0.3) fail(`blocked by a ${(ahead - tt.y).toFixed(2)} m step up (car y ${tt.y.toFixed(2)}, lane profile y ${ahead.toFixed(2)} within 8 m)`, { stepAhead: Math.round((ahead - tt.y) * 100) / 100 });
      else fail(R.lowT > 2.5 ? 'stopped' : 'stuck (no progress for 4 s)');
    }
    else if (D.t > R.len / 5 + 20) fail('timeout');
  }
  inp.virtual.moveY = 0;
  inp.virtual.moveX = 0;
  return { done: R.done, s: Math.round(R.s), len: Math.round(R.len), t: Math.round(D.t * 10) / 10, result: R.result };
}

function pageDriveEnd(withShot) {
  const ctx = window.__game.ctx;
  const D = window.__qaDrive;
  const R = D.route;
  const res = { result: R.result, maxLateral: Math.round(R.maxDev * 10) / 10, collisions: D.collisions.slice(0, 12), trace: R.trace.slice(-24) };
  for (const s of ctx.engine.systems) s.disabled = false;
  if (!withShot) {
    ctx.vehicles.exitPlayerVehicle(true);
    D.route = null;
  }
  return res;
}

// ------------------------------------------------------------------------------------------------
const quality = args.quality || 'high';
const opts = { speed: +(args.speed || 13), chunk: 2, bridges: !args['no-bridges'], city: args['no-city'] ? [] : CITY };
log(`launching game (quality ${quality})`);
const game = await launchGame({ quality, url: args.url, label: 'qa drive_test' });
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
    let st;
    do st = await page.evaluate(pageDriveRun, opts);
    while (!st.done);
    const fin = await page.evaluate(pageDriveEnd, !st.result.ok);
    Object.assign(rec, st.result, { ok: !!st.result.ok, maxLateral: fin.maxLateral, collisions: fin.collisions, trace: st.result.ok ? undefined : fin.trace, wallMs: Date.now() - tr });
    if (!st.result.ok) {
      code = 1;
      // screenshot from the chase camera: re-enable everything, let the camera / streaming settle
      await page.evaluate(() => {
        window.__game.advance(0.05);
        window.__game.advance(0.05);
      });
      const file = path.join(out, `fail_${r.name.replace(/[^a-z0-9]+/gi, '_').replace(/^_|_$/g, '').toLowerCase()}.png`);
      await page.screenshot({ path: file });
      rec.screenshot = file;
      await page.evaluate(() => {
        window.__game.ctx.vehicles.exitPlayerVehicle(true);
        window.__qaDrive.route = null;
      });
    }
    results.push(rec);
    const hits = (rec.collisions || []).length;
    log(`${rec.ok ? '✓ PASS' : '✗ FAIL'} ${r.name}  ${rec.length} m  ${rec.ok ? `${rec.t}s` : `${rec.reason} at (${rec.x}, ${rec.y}, ${rec.z}) s=${rec.s}/${rec.length}`}  lat≤${rec.maxLateral}m  hits=${hits}`);
  }
} catch (e) {
  console.error('drive test failed:', e);
  code = 2;
} finally {
  await game.close();
}
fs.writeFileSync(path.join(out, 'results.json'), JSON.stringify({ date: new Date().toISOString(), quality, speed: opts.speed, errors: game.errors, results }, null, 1));
const pass = results.filter((r) => r.ok).length;
console.log(`\n${pass}/${results.length} routes passed`);
for (const r of results.filter((x) => !x.ok)) console.log(`  FAIL ${r.name}: ${r.reason} at (${r.x}, ${r.y}, ${r.z}) s=${r.s}/${r.length}${r.screenshot ? `  ${r.screenshot}` : ''}`);
console.log(`wrote ${path.join(out, 'results.json')}`);
log('done');
process.exit(code);
