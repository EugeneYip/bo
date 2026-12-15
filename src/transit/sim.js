import * as THREE from 'three';
import { LRV, TRAIN_LEN, sameStop } from './corridors.js';
import { PANTO_BASE } from './lines.js';
import { contactY } from './catenary.js';
import { project, clamp } from './path.js';
import { RNG, hashString } from '../core/rng.js';
import { GROUP, groups } from '../core/physics.js';

// Train running for every line:
//   outbound trains appear deep in the tunnel (dark, dissolving in over 1.2 s), climb the ramp,
//   serve every stop (doors on the platform side, 15-25 s dwell), cross over and terminate at the
//   stub terminal, change ends, run back inbound and disappear into the tunnel again (dissolve
//   100 m behind the mouth). Speed: 1.0 m/s2 traction, 1.0 service / 2.2 emergency braking,
//   35 km/h on the street, 15 km/h over the crossover; a train stops for anything on the track
//   ahead (player, player car, traffic, pedestrians), keeps its distance to the train ahead, and
//   waits at the home signal while the terminal track is occupied.
// A line end without a portal (layout corridors) is open: trams enter service there only while that
// stretch of track is out of view, and a tram that has run to the end waits there until it is out
// of view before it leaves service (after 60 s in view it dissolves over 1.2 s instead).
// The service is pre-run offline at boot and on every view, so trams are already out on the line
// (deterministic for a given view) and none ever appears in sight.

const A_MAX = 1.0, B_SVC = 1.0, B_MAX = 1.35, B_EMG = 2.2, JERK = 1.6;
const V_STREET = 9.7, V_RAMP = 8.5, V_XOVER = 4.2, V_TERM = 3.2;
const SECT_HALF = 5.45, SECT_MID = -5.81;
const FADE_T = 1.2;
const VIEW_WAIT = 60; // s an open-end spawn / despawn may wait for the camera to look away

export function createSim(ctx, layouts, opts = {}) {
  const trains = [];
  let nextId = 1;
  let rng = new RNG(0x51a7);
  const spawnT = new Map(); // line id -> seconds until next outbound departure
  const lineIndex = new Map(layouts.map((L, i) => [L.id, i]));

  const physics = ctx.physics;
  const pool = [];
  const makeBody = () => {
    if (!physics) return null;
    if (pool.length) return pool.pop();
    const { RAPIER, world } = physics;
    const body = world.createRigidBody(RAPIER.RigidBodyDesc.kinematicPositionBased().setTranslation(0, -60, 0));
    const desc = RAPIER.ColliderDesc.cuboid(LRV.width / 2 - 0.02, 1.48, SECT_HALF).setTranslation(0, 1.78, SECT_MID).setCollisionGroups(groups(GROUP.VEHICLE, 0xffff)).setFriction(0.6);
    world.createCollider(desc, body);
    return body;
  };
  const freeBody = (b) => {
    if (!b) return;
    b.setTranslation({ x: 0, y: -60, z: 0 }, false);
    b.setNextKinematicTranslation({ x: 0, y: -60, z: 0 });
    pool.push(b);
  };

  // ---------------------------------------------------------------- visibility (open line ends)
  const frustum = new THREE.Frustum(), _pv = new THREE.Matrix4(), _sph = new THREE.Sphere(), _cp = new THREE.Vector3();
  let viewSet = false;
  const setView = (camera) => {
    if (!camera) return void (viewSet = false);
    camera.updateMatrixWorld();
    _pv.multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse);
    frustum.setFromProjectionMatrix(_pv);
    _cp.setFromMatrixPosition(camera.matrixWorld);
    viewSet = true;
  };
  /** Could the camera see a train body between arcs a and b on lateral `lat` of line L? */
  const inView = (L, lat, a, b) => {
    if (!viewSet) return false;
    const lo = Math.min(a, b), hi = Math.max(a, b);
    for (let s = lo; s <= hi + 1e-6; s += 8) {
      const p = L.P(Math.min(s, hi), typeof lat === 'function' ? lat(s) : lat, _a);
      _sph.center.set(p.x, p.y + 1.8, p.z);
      _sph.radius = 6;
      if (_sph.center.distanceTo(_cp) < 420 && frustum.intersectsSphere(_sph)) return true;
    }
    return false;
  };

  // ---------------------------------------------------------------- placement
  const _a = {}, _b = {}, _zx = new THREE.Vector3(), _xx = new THREE.Vector3(), _yx = new THREE.Vector3(), _up = new THREE.Vector3(0, 1, 0);
  /** World point on the train's route at arc s. */
  const routePt = (t, s, o) => t.L.P(s, t.route.lat(s), o);
  /** Arc position of physical offset u (0 = the train's A end) for train t. */
  const sAt = (t, u) => t.s - t.route.dir * (t.flip ? TRAIN_LEN - u : u);
  /**
   * Section placements (front to back in physical order): [{ m: Matrix4, fwd (nose faces travel),
   * car, part 'A' | 'B', sP (pivot arc), sB (outer bogie arc) }]
   */
  const sections = (t) => {
    const out = t.sect;
    let k = 0;
    for (let c = 0; c < LRV.cars; c++) {
      const uc = LRV.carLen / 2 + c * LRV.pitch;
      for (const part of ['A', 'B']) {
        const sP = sAt(t, uc), sB = sAt(t, part === 'A' ? uc - LRV.bogie : uc + LRV.bogie);
        routePt(t, sP, _a);
        routePt(t, sB, _b);
        _zx.set(_a.x - _b.x, _a.y - _b.y, _a.z - _b.z).normalize(); // local +z: nose -> pivot
        _xx.crossVectors(_up, _zx).normalize(); // local +x
        _yx.crossVectors(_zx, _xx);
        const S = out[k] || (out[k] = { m: new THREE.Matrix4() });
        S.m.makeBasis(_xx, _yx, _zx).setPosition(_a.x, _a.y, _a.z);
        S.car = c;
        S.part = part;
        S.sP = sP;
        S.sB = sB;
        S.fwd = (part === 'A') !== t.flip;
        k++;
      }
    }
    return out;
  };

  // ---------------------------------------------------------------- trains
  const spawn = (L, opt = {}) => {
    const route = opt.route === 'in' ? L.routes.in : L.routes.out;
    const t = {
      id: nextId++,
      L,
      route,
      s: opt.s ?? route.s0,
      v: opt.v ?? 0,
      a: 0,
      state: opt.state || 'run',
      stopIdx: 0,
      dwell: 0,
      dwellTotal: 0,
      doors: 0,
      doorSide: 1,
      fade: opt.fade ?? 1,
      gone: false,
      flip: opt.flip ?? false,
      numbers: [rng.int(0, 7), rng.int(0, 7)],
      pax: [0, 0, 0, 0].map(() => paxMask(0.55)),
      bodies: physics ? [0, 1, 2, 3].map(() => makeBody()) : [],
      sect: [],
      bellT: 0,
      obstacle: null,
      voice: null,
    };
    while (t.numbers[1] === t.numbers[0]) t.numbers[1] = rng.int(0, 7);
    // next stop on the route ahead of s
    t.stopIdx = route.stops.findIndex((x) => (x.at - t.s) * route.dir > -0.5);
    if (t.stopIdx < 0) t.stopIdx = route.stops.length;
    trains.push(t);
    return t;
  };
  const paxMask = (p) => {
    let m = 0;
    for (let k = 0; k < 12; k++) if (rng.bool(k < 6 ? p : p * 0.6)) m |= 1 << k;
    return m;
  };
  const remove = (t) => {
    const i = trains.indexOf(t);
    if (i >= 0) trains.splice(i, 1);
    for (const b of t.bodies) freeBody(b);
    t.bodies = [];
    if (t.voice) {
      t.voice.stop(0.3);
      t.voice = null;
    }
  };

  /** Occupied arc interval of train t on lateral track (sign of its lat at s). */
  const tailS = (t) => t.s - t.route.dir * TRAIN_LEN;

  // ---------------------------------------------------------------- obstacles on the track ahead
  const obstacles = [];
  const collectObstacles = () => {
    obstacles.length = 0;
    const pl = ctx.player;
    const cur = ctx.vehicles?.current;
    if (pl && pl.position && !cur) obstacles.push({ x: pl.position.x, y: pl.position.y, z: pl.position.z, r: 0.3, who: 'player' });
    if (cur) obstacles.push({ x: cur.x ?? cur.position?.x, y: cur.y ?? cur.position?.y ?? 0, z: cur.z ?? cur.position?.z, r: 1.0, who: 'player-car' });
    const cars = ctx.vehicles?.cars;
    if (cars) for (const c of cars) if (c !== cur && c.x != null && c.role !== 'parked') obstacles.push({ x: c.x, y: c.y ?? 0, z: c.z, r: 0.95, who: 'car' });
    return obstacles;
  };
  const nearPeds = (x, z, r) => (ctx.peds?.nearby ? ctx.peds.nearby({ x, z }, r) : []);
  /** Clear distance ahead of train t (m) or Infinity. */
  const clearAhead = (t, look) => {
    const L = t.L, d = t.route.dir;
    const f = routePt(t, t.s, _a);
    let best = Infinity;
    const test = (ox, oy, oz, r) => {
      // [perf] box test first (hypot >= either leg, so the same cars pass): most of the city's cars
      // are far off, and Math.hypot was 1.7 MB/s of garbage here while driving
      const ex = ox - f.x, ez = oz - f.z, lim = look + 8;
      if (ex > lim || ex < -lim || ez > lim || ez < -lim || Math.hypot(ex, ez) > lim) return;
      const p = project(L.pts, L.c, ox, oz);
      const ahead = (p.s - t.s) * d;
      if (ahead < -1 || ahead > look) return;
      // only what is really in the swept envelope: not on the street above the tunnel / trough
      const rh = L.rail(p.s);
      if (oy < rh - 0.6 || oy > rh + 3.4) return;
      const lat = t.route.lat(p.s);
      if (Math.abs(p.d - lat) < LRV.width / 2 + 0.15 + r) best = Math.min(best, Math.max(0, ahead - r));
    };
    for (const o of obstacles) if (o.x != null) test(o.x, o.y ?? 0, o.z, o.r);
    const mid = routePt(t, t.s + d * look * 0.5, _b);
    for (const p of nearPeds(mid.x, mid.z, look * 0.5 + 6)) test(p.x, p.y ?? 0, p.z, 0.3);
    return best;
  };

  // ---------------------------------------------------------------- one train step
  const speedLimit = (t, s) => {
    const L = t.L;
    if (L.xover && s > L.xover.s0 - 3 && s < L.xover.s1 + 3) return V_XOVER;
    const T = L.termStop;
    if (T && s > T.s0 && t.route === L.routes.out) return V_TERM;
    if (L.sMouth != null && s < L.sTop) return V_RAMP;
    return V_STREET;
  };
  const allowed = (t, offline) => {
    const L = t.L, d = t.route.dir;
    let va = speedLimit(t, t.s);
    // limits ahead (sampled every 4 m over the braking distance)
    const look = Math.min(80, (t.v * t.v) / (2 * B_SVC) + 12);
    for (let k = 4; k <= look; k += 4) {
      const lim = speedLimit(t, t.s + d * k);
      va = Math.min(va, Math.sqrt(lim * lim + 2 * B_SVC * Math.max(0, k - 6)));
    }
    // next stop
    const st = t.route.stops[t.stopIdx];
    if (st) {
      const ds = (st.at - t.s) * d;
      va = Math.min(va, Math.sqrt(2 * B_SVC * 0.92 * Math.max(0, ds)) + (ds > 0.2 ? 0.08 : 0));
    }
    // end of the route (outbound terminal = last stop; inbound runs off into the tunnel; an open
    // end is a signal at the end of the track)
    let endIn = Infinity;
    if (t.route.endOpen) {
      endIn = (t.route.s1 - t.s) * d;
      va = Math.min(va, Math.sqrt(2 * B_SVC * 0.92 * Math.max(0, endIn)) + (endIn > 0.2 ? 0.08 : 0));
    }
    // the train ahead on the same track (and the terminal home signal)
    let gap = Infinity;
    for (const o of trains) {
      if (o === t || o.L !== L || o.gone) continue;
      const sameTrack = (o.route === t.route) || (o.route.lat(o.s) * t.route.lat(t.s) > 0 && Math.sign(o.route.dir) === Math.sign(d));
      if (!sameTrack) continue;
      const ahead = (tailS(o) - t.s) * d;
      if (ahead > -2 && ahead < 250) gap = Math.min(gap, ahead - 14);
    }
    if (L.xover && t.route === L.routes.out) {
      const home = L.xover.s0 - 10;
      const ahead = (home - t.s) * d;
      if (ahead > -0.5) {
        const occupied = trains.some((o) => o !== t && o.L === L && !o.gone && ((o.route === L.routes.out && o.s > home + 0.5) || (o.route === L.routes.in && tailS(o) > L.xover.s0 - 6)));
        if (occupied) gap = Math.min(gap, ahead);
      }
    }
    if (gap < Infinity) va = Math.min(va, Math.sqrt(2 * B_SVC * Math.max(0, gap)));
    // where the train means to stop next (stop mark, train ahead / home signal, obstacle)
    let hold = Math.min(gap, endIn);
    if (st) hold = Math.min(hold, (st.at - t.s) * d);
    // obstacles (not offline)
    t.obstacle = null;
    if (!offline) {
      const lookO = Math.min(70, (t.v * t.v) / (2 * B_SVC) + 22);
      const c = clearAhead(t, lookO);
      if (c < Infinity) {
        t.obstacle = c;
        va = Math.min(va, Math.sqrt(2 * B_EMG * 0.8 * Math.max(0, c - 4)));
        hold = Math.min(hold, c - 4);
      }
    }
    t.hold = hold < Infinity ? Math.max(0, hold) : null;
    return va;
  };

  const step = (t, dt, offline) => {
    const L = t.L, d = t.route.dir;
    if (t.fade > 0 && !t.gone) t.fade = Math.max(0, t.fade - dt / FADE_T);
    if (t.gone) {
      t.fade = Math.min(1, t.fade + dt / FADE_T);
      t.s += d * t.v * dt;
      if (t.fade >= 1) remove(t);
      return;
    }
    if (t.state === 'end') {
      // waiting at an open line end to leave service out of sight
      t.v = 0;
      t.a = 0;
      t.endWait = (t.endWait || 0) + dt;
      if (offline || !inView(L, t.route.lat, t.s, tailS(t))) remove(t);
      else if (t.endWait > VIEW_WAIT) t.gone = true;
      return;
    }
    if (t.state === 'dwell') {
      t.v = 0;
      t.a = 0;
      t.dwell -= dt;
      const el = t.dwellTotal - t.dwell;
      // doors: open from 1.2 s after stopping, close over the last 3.5 s (chime first)
      const target = el > 1.2 && t.dwell > 3.5 ? 1 : 0;
      t.doors = clamp(t.doors + (target ? dt / 2.4 : -dt / 2.8), 0, 1);
      if (!offline && t.dwell < 4.2 && !t.chimed) {
        t.chimed = true;
        sound(t, 'tram_chime', 0.5);
      }
      if (t.dwell <= 0 && t.doors <= 0) {
        const st = t.route.stops[t.stopIdx];
        t.chimed = false;
        if (st && st.terminal) {
          // change ends: the old rear is the new front, now on the inbound route
          const sNew = L.routes.in.s0;
          t.route = L.routes.in;
          t.s = sNew;
          t.flip = !t.flip;
          t.stopIdx = 0;
        } else t.stopIdx++;
        t.state = 'run';
        if (!offline) sound(t, 'tram_bell', 0.9);
      }
      return;
    }
    const va = allowed(t, offline);
    let aT = clamp((va - t.v) * 1.6, -(t.obstacle != null && t.obstacle < 18 ? B_EMG : B_MAX), A_MAX);
    if (t.v < 0.05 && aT < 0) aT = 0;
    t.a += clamp(aT - t.a, -JERK * dt * (aT < t.a && t.obstacle != null ? 3 : 1), JERK * dt);
    t.v = Math.max(0, t.v + t.a * dt);
    if (t.v === 0 && t.a < 0) t.a = 0;
    t.s += d * t.v * dt;
    // ring the bell for an obstacle
    if (!offline && t.obstacle != null && t.obstacle < 30 && t.v > 0.5 && t.bellT <= 0) {
      sound(t, 'tram_bell', 1.0);
      t.bellT = 3.5;
    }
    t.bellT -= dt;
    // arrive at a stop
    const st = t.route.stops[t.stopIdx];
    if (st) {
      const ds = (st.at - t.s) * d;
      if (ds < 0.35 && t.v < 0.25) {
        t.state = 'dwell';
        t.v = 0;
        t.a = 0;
        t.s = st.at; // settle on the mark
        t.dwellTotal = t.dwell = st.terminal ? rng.float(28, 36) : rng.float(15, 25);
        t.doorSide = st.side;
      }
    }
    // leave service: inbound into the tunnel, or at an open line end
    if (t.route.endOpen) {
      if ((t.route.s1 - t.s) * d < 0.4 && t.v < 0.25) {
        t.state = 'end';
        t.v = 0;
        t.a = 0;
        t.endWait = 0;
      }
    } else if (t.route === L.routes.in && t.s < t.route.s1) t.gone = true;
  };

  // ---------------------------------------------------------------- service
  const tick = (dt, offline) => {
    for (const L of layouts) {
      for (const R of [L.routes.out, L.routes.in]) {
        // trains enter service at the portal end (deep in the tunnel) and at open line ends
        if (R === L.routes.in && !R.startOpen) continue;
        const key = `${L.id}:${R.key}`;
        let tt = spawnT.get(key) ?? 0;
        tt -= dt;
        if (tt <= 0) {
          // dispatch when the track behind the spawn point is clear (and, at an open end, unseen)
          const clear = !trains.some((o) => o.L === L && o.route === R && (o.s - R.s0) * R.dir < TRAIN_LEN + 30);
          const waited = -tt;
          const seen = R.startOpen && !offline && inView(L, R.lat, R.s0, R.s0 - R.dir * TRAIN_LEN);
          if (clear && (!seen || waited > VIEW_WAIT)) {
            spawn(L, { route: R.key, fade: offline || (R.startOpen && !seen) ? 0 : 1 });
            tt = (L.line.headway || 160) * rng.float(0.9, 1.12);
          } else if (!clear) tt = 5;
          // (seen: keep counting down past zero; checked again every step)
        }
        spawnT.set(key, tt);
      }
    }
    for (const t of [...trains]) step(t, dt, offline);
  };

  /** Deterministic service state: run the timetable offline for `seconds`. */
  const prerun = (seed, seconds) => {
    for (const t of [...trains]) remove(t);
    rng = new RNG(seed >>> 0 || 1);
    spawnT.clear();
    layouts.forEach((L, i) => {
      spawnT.set(`${L.id}:out`, i * 37 + rng.float(0, 20));
      spawnT.set(`${L.id}:in`, i * 37 + rng.float(30, 70));
    });
    const dt = 0.25;
    for (let k = 0; k < seconds / dt; k++) tick(dt, true);
    for (const t of trains) t.fade = t.gone ? 1 : 0;
    for (const t of [...trains]) if (t.gone) remove(t);
  };

  /** Stage trains for a view: [{ line, route, stop | s, state: 'dwell' | 'run', v, t (s into the dwell) }]. */
  const stage = (list) => {
    for (const req of list || []) {
      const L = layouts.find((x) => x.id === (req.line || layouts[0]?.id));
      if (!L) continue;
      const route = req.route === 'in' ? L.routes.in : L.routes.out;
      let s = req.s;
      let rs = null;
      if (req.stop) {
        rs = route.stops.find((x) => x.stop.name === req.stop) || route.stops.find((x) => sameStop(x.stop.name, req.stop));
        if (rs) s = rs.at - route.dir * (req.before ?? 0);
        else if (req.s == null) continue;
      } else if (req.mouth != null) {
        if (L.sMouth == null) continue;
        s = L.sMouth + req.mouth;
      }
      if (s == null) continue;
      if (req.before && rs) rs = null; // running toward the stop, not dwelling at it
      // clear anything near on that route (and anything that would run into it)
      for (const o of [...trains]) if (o.L === L && (o.route === route ? Math.abs(o.s - s) < 120 : Math.abs(o.s - s) < 60 && req.clearBoth)) remove(o);
      const t = spawn(L, { route: req.route, s, v: req.v ?? 0, fade: 0, flip: req.route === 'in' ? !!L.xover : false });
      if (req.state === 'dwell' && rs) {
        t.state = 'dwell';
        t.stopIdx = route.stops.indexOf(rs);
        t.dwellTotal = req.dwell ?? 20;
        t.dwell = t.dwellTotal - (req.t ?? 6);
        t.doorSide = rs.side;
        t.doors = clamp(((req.t ?? 6) - 1.2) / 2.4, 0, 1);
      }
      if (req.pax != null) t.pax = t.pax.map(() => paxMask(req.pax));
    }
  };

  // ---------------------------------------------------------------- audio
  let audioReady = false;
  const sound = (t, name, vol) => {
    const au = ctx.audio;
    if (!au || !audioReady) return;
    const p = routePt(t, t.s - t.route.dir * 3, _b);
    au.play(name, { position: { x: p.x, y: p.y + 2.5, z: p.z }, volume: vol, refDistance: 9, rolloff: 1.1, maxDistance: 420, airAbsorb: true, priority: 2 });
  };
  const initAudio = () => {
    const au = ctx.audio;
    if (!au || !au.bank || audioReady) return;
    au.bank.put('tram_bell', synthBell());
    au.bank.put('tram_chime', synthChime());
    au.bank.put('tram_run', synthRun());
    audioReady = true;
  };
  const updateAudio = (camera) => {
    initAudio();
    const au = ctx.audio;
    if (!audioReady || !au.play) return;
    const cp = camera.position;
    const cand = trains.filter((t) => !t.gone && t.fade < 0.5).map((t) => ({ t, d: Math.hypot(routePt(t, t.s - t.route.dir * TRAIN_LEN * 0.5, _a).x - cp.x, _a.z - cp.z) })).sort((a, b) => a.d - b.d);
    const keep = new Set(cand.slice(0, 2).filter((c) => c.d < 160).map((c) => c.t));
    for (const t of trains) {
      if (!keep.has(t)) {
        if (t.voice) {
          t.voice.stop(0.4);
          t.voice = null;
        }
        continue;
      }
      if (!t.voice) t.voice = au.play('tram_run', { position: { x: 0, y: 1, z: 0 }, loop: true, volume: 0, refDistance: 10, rolloff: 1.0, maxDistance: 320, priority: 2 });
      if (!t.voice) continue;
      const p = routePt(t, t.s - t.route.dir * TRAIN_LEN * 0.5, _a);
      t.voice.setPosition({ x: p.x, y: p.y + 1.2, z: p.z });
      const k = clamp(t.v / V_STREET, 0, 1);
      t.voice.setVolume(0.1 + 0.55 * k + 0.25 * Math.max(0, t.a) * k, 0.12);
      if (t.voice.src?.playbackRate) t.voice.src.playbackRate.setTargetAtTime(0.55 + 0.75 * k, 0, 0.15);
    }
  };

  // ---------------------------------------------------------------- render / physics state
  const items = [];
  const renderList = (destRow) => {
    items.length = 0;
    for (const t of trains) {
      const S = sections(t);
      for (let k = 0; k < S.length; k++) {
        const sc = S[k];
        const lead = (!t.flip && sc.car === 0 && sc.part === 'A') || (t.flip && sc.car === LRV.cars - 1 && sc.part === 'B');
        const tail = (!t.flip && sc.car === LRV.cars - 1 && sc.part === 'B') || (t.flip && sc.car === 0 && sc.part === 'A');
        // doors: local +x = travel right when the nose faces travel
        const right = sc.fwd ? t.doorSide > 0 : t.doorSide < 0;
        let open = t.state === 'dwell' ? t.doors : 0;
        if (open > 0) {
          // only the doors alongside the platform open (a platform can be shorter than the train)
          const rs = t.route.stops[t.stopIdx];
          if (rs && rs.p0 != null) {
            const u0 = sc.car * LRV.pitch + (sc.part === 'A' ? 0 : LRV.carLen / 2);
            const a = sAt(t, u0 + 0.6), b = sAt(t, u0 + LRV.carLen / 2 - 0.6);
            if (Math.min(Math.max(a, b), rs.p1) - Math.max(Math.min(a, b), rs.p0) < 3.2) open = 0;
          }
        }
        let panto = -1;
        if (sc.part === 'A') {
          const sPan = sc.sP + (sc.sB - sc.sP) * (5.3 / LRV.bogie);
          panto = clamp(contactY(t.L, sPan) - (t.L.contactSag ? t.L.contactSag(sPan) : 0) - t.L.rail(sPan) - PANTO_BASE, 0.4, 2.3);
        }
        const it = items[items.length] || {};
        it.m = sc.m;
        it.i0 = [t.fade, right ? open : 0, right ? 0 : open, panto];
        it.i1 = [lead ? 1 : tail ? 2 : 0, destRow(t), t.pax[k] || 0, t.numbers[sc.car]];
        it.train = t;
        items.push(it);
      }
    }
    return items;
  };
  const _q = new THREE.Quaternion(), _pp = new THREE.Vector3(), _sc = new THREE.Vector3();
  const syncBodies = () => {
    for (const t of trains) {
      const S = sections(t);
      S.forEach((sc, k) => {
        const b = t.bodies[k];
        if (!b) return;
        sc.m.decompose(_pp, _q, _sc);
        const hide = t.fade > 0.5;
        b.setNextKinematicTranslation(hide ? { x: _pp.x, y: -60, z: _pp.z } : { x: _pp.x, y: _pp.y, z: _pp.z });
        b.setNextKinematicRotation({ x: _q.x, y: _q.y, z: _q.z, w: _q.w });
      });
    }
  };

  return {
    trains,
    lineIndex,
    tick,
    prerun,
    stage,
    renderList,
    syncBodies,
    updateAudio,
    collectObstacles,
    setView,
    inView,
    sections,
    routePt,
    tailS,
    SECT_HALF,
    SECT_MID,
    seedFor: (name) => hashString(`transit:${name || ''}`),
    clear() {
      for (const t of [...trains]) remove(t);
    },
  };
}

// ------------------------------------------------------------------ procedural sounds
const SRATE = 44100;
function synthBell() {
  // two strokes of a small gong bell (inharmonic partials, fast attack, long decay)
  const n = Math.floor(SRATE * 1.6);
  const out = new Float32Array(n);
  const parts = [[1, 1.0, 1.2], [2.76, 0.5, 0.7], [5.4, 0.25, 0.4], [8.93, 0.12, 0.25]];
  const f0 = 1180;
  for (const t0 of [0, 0.28]) {
    const s0 = Math.floor(t0 * SRATE);
    for (let i = s0; i < n; i++) {
      const t = (i - s0) / SRATE;
      let v = 0;
      for (const [r, a, d] of parts) v += a * Math.sin(2 * Math.PI * f0 * r * t) * Math.exp(-t / d);
      out[i] += v * Math.min(1, t * 900) * 0.32;
    }
  }
  return out;
}
function synthChime() {
  // door warning: three short two-tone beeps
  const n = Math.floor(SRATE * 1.5);
  const out = new Float32Array(n);
  for (let k = 0; k < 3; k++) {
    const s0 = Math.floor(k * 0.42 * SRATE), len = Math.floor(0.3 * SRATE);
    for (let i = 0; i < len && s0 + i < n; i++) {
      const t = i / SRATE;
      const f = t < 0.15 ? 1320 : 990;
      const env = Math.min(1, t * 200) * Math.min(1, (0.3 - t) * 60);
      out[s0 + i] += Math.sin(2 * Math.PI * f * t) * env * 0.22;
    }
  }
  return out;
}
function synthRun() {
  // seamless 4 s loop: rolling rumble (filtered noise), traction whine (inverter tone + harmonics),
  // a faint wheel/rail hiss; pitch follows playbackRate
  const n = SRATE * 4;
  const out = new Float32Array(n);
  let seed = 12345;
  const rnd = () => ((seed = (seed * 1664525 + 1013904223) >>> 0) / 4294967296) * 2 - 1;
  let lp1 = 0, lp2 = 0, hp = 0, prev = 0;
  for (let i = 0; i < n; i++) {
    const w = rnd();
    lp1 += (w - lp1) * 0.02;
    lp2 += (lp1 - lp2) * 0.05;
    hp = 0.97 * (hp + w - prev);
    prev = w;
    const t = i / SRATE;
    const whine = Math.sin(2 * Math.PI * 440 * t) * 0.05 + Math.sin(2 * Math.PI * 880 * t + 0.4) * 0.025 + Math.sin(2 * Math.PI * 1320 * t) * 0.012;
    out[i] = lp2 * 2.4 + hp * 0.012 + whine * (0.8 + 0.2 * Math.sin(2 * Math.PI * 0.5 * t));
  }
  // crossfade the loop ends
  const xf = Math.floor(SRATE * 0.2);
  for (let i = 0; i < xf; i++) {
    const a = i / xf;
    out[i] = out[i] * a + out[n - xf + i] * (1 - a);
  }
  return out.subarray(0, n - xf).slice();
}
