import * as THREE from 'three';
import { RNG, hashString, mulberry32 } from '../core/rng.js';
import { TYPES, TRAFFIC_MIX, pickPaint } from './specs.js';
import { plateCode } from './textures.js';
import { signalState } from './lanes.js';
import { clamp, lerp, wrapAngle } from './curves.js';
import { VehicleBody } from './dynamics.js';
import { GROUP, groups } from '../core/physics.js';

// Traffic AI on the lane network: pooled spawn/despawn around ctx.focus, IDM car following, curve
// speed limits, signals, yielding to cross traffic / the player / pedestrians, honking, indicators.
// Cars are kinematic bodies near the player (so they push and can be rammed) and pure visuals far
// away; a hard hit turns a car into a passive dynamic wreck.

const _p = { x: 0, y: 0, z: 0, tx: 0, tz: 0 }, _p2 = { x: 0, y: 0, z: 0, tx: 0, tz: 0 };
const _pk = { x: 0, y: 0, z: 0, tx: 0, tz: 0 };
const _q = new THREE.Quaternion(), _e = new THREE.Euler(), _v = new THREE.Vector3(), _s = new THREE.Vector3(1, 1, 1);
const _fr = new THREE.Frustum(), _pm = new THREE.Matrix4(), _sph = new THREE.Sphere();
const OCCLUDE_GROUPS = groups(GROUP.CAMERA, GROUP.STATIC);

export function createTraffic(ctx, vs) {
  const net = vs.net;
  const rng = new RNG('traffic-v1');
  const cars = [];
  const S = ctx.quality.settings;
  // instanced LOD1 cars are cheap: run denser than the tier's nominal count, concentrated near the focus
  const DENSITY = 1.75;
  let target = Math.round((S.trafficCount ?? 30) * DENSITY);
  let densityOverride = null;
  const inBox = (seg) => !!seg && (seg.lane == null || seg.lane.junction != null);
  const R_SPAWN = Math.min(160, (S.drawDistance ?? 750) * 0.13 + 40);
  const R_DESPAWN = R_SPAWN * 1.3;
  const R_PHYS = 70;
  const sigTime = () => ctx.engine.time ?? time; // same clock as the street-props signal heads
  let lastFocus = null;
  let time = 0;
  let uid = 1;
  // [perf] capture mode (?capture=1): every view starts its street from a seed of its own (see the
  // view:applied handler below) instead of from whatever the views shot before it left behind
  const CAPTURE = typeof location !== 'undefined' && new URLSearchParams(location.search).has('capture');

  const usable = new Set(net.lanes.filter((l) => l.parking !== 'dedicated' && l.junction == null && l.len > 25 && l.type !== 'lane'));

  // ambient arterial flow: highways and bridges (Storrow, Memorial, the Zakim and its approaches) carry
  // traffic out to the car draw distance, not only around the player. Far cars run the same AI (no
  // physics bodies out there) and draw as instanced LOD1, so they cost no extra draw calls.
  const FAR_R = Math.min(420, (S.drawDistance ?? 750) * 0.5);
  const farTarget = () => Math.round((ctx.quality.settings.trafficCount ?? 30) * 1.2);
  const artSegs = [];
  for (const l of usable) {
    if (l.type !== 'highway' && l.type !== 'bridge' && !l.bridge) continue;
    for (let i = 1; i < l.pts.length; i++) {
      const a = l.pts[i - 1], b = l.pts[i], segL = l.cum[i] - l.cum[i - 1];
      const n = Math.max(1, Math.ceil(segL / 22));
      for (let k = 0; k < n; k++) {
        const u = (k + 0.5) / n;
        artSegs.push({ lane: l, s: l.cum[i - 1] + segL * u, x: a.x + (b.x - a.x) * u, y: a.y || 0, z: a.z + (b.z - a.z) * u });
      }
    }
  }
  let farCount = 0, farTimer = 0, farPopulate = 0;
  const farCands = [];
  // [perf] a teleport's populate (near cars, then the far arterial fill) runs in real-time play on a
  // time budget: the cut frame (and the far fill's first frame) up to CUT_MS placing cars in view (a
  // new view: nothing pops), then POP_MS a frame where the camera cannot see, dissolving in like the
  // top-ups. Capture mode (paused) still does all of it in the one step, as before.
  const POP_MS = 2, CUT_MS = 10;
  let popLeft = 0, popCut = false, farLeft = 0, farCut = false, updN = 0, farCandsKey = -1, farFillN = 0;
  const camFrustum = () => {
    const cam = ctx.engine.camera;
    const ov = ctx.cameraOverride;
    if (ov) {
      // scripted camera: use where it is going this frame (the camera system applies it after us)
      cam.position.set(ov.pos[0], ov.pos[1], ov.pos[2]);
      cam.lookAt(ov.target[0], ov.target[1], ov.target[2]);
    }
    cam.updateMatrixWorld();
    _pm.multiplyMatrices(cam.projectionMatrix, cam.matrixWorldInverse);
    _fr.setFromProjectionMatrix(_pm);
    return cam.position;
  };
  const inView = (x, y, z, r = 6) => {
    _sph.center.set(x, y + 1, z);
    _sph.radius = r;
    return _fr.intersectsSphere(_sph);
  };

  // ---- no visible pops: cars are only created or removed where the camera cannot see them --------
  // hidden = beyond the car draw distance, outside the view frustum (with a margin), or behind solid
  // architecture (two rays to the car's ends against the static colliders the camera also respects)
  const renderMaxD = () => Math.min(ctx.quality.settings.drawDistance ?? 800, 420);
  const MIN_HIDDEN_D = 26;
  let _ray = null;
  function occludedPt(cp, x, y, z) {
    const phys = ctx.physics;
    if (!phys || !phys.world || !phys.RAPIER) return false;
    const dx = x - cp.x, dy = y - cp.y, dz = z - cp.z;
    const d = Math.hypot(dx, dy, dz);
    if (d < 1) return false;
    if (!_ray) _ray = new phys.RAPIER.Ray({ x: 0, y: 0, z: 0 }, { x: 0, y: 0, z: 1 });
    _ray.origin.x = cp.x; _ray.origin.y = cp.y; _ray.origin.z = cp.z;
    _ray.dir.x = dx / d; _ray.dir.y = dy / d; _ray.dir.z = dz / d;
    const hit = phys.world.castRay(_ray, d, true, undefined, OCCLUDE_GROUPS);
    // a hit at ~0 means the camera sits inside a collider: treat as visible (conservative)
    return !!hit && hit.timeOfImpact > 0.3 && hit.timeOfImpact < d - 2.5;
  }
  /** True when a car of length L at (x, y, z) heading (tx, tz) cannot be seen this frame. */
  function hiddenAt(x, y, z, L = 5, tx = 0, tz = 1) {
    const cp = ctx.engine.camera.position;
    const d = Math.hypot(x - cp.x, z - cp.z);
    if (d > renderMaxD() + L) return true;
    if (!inView(x, y, z, L * 0.6 + 4)) return true;
    const h = L * 0.5;
    return occludedPt(cp, x + tx * h, y + 1.3, z + tz * h) && occludedPt(cp, x - tx * h, y + 1.3, z - tz * h) && occludedPt(cp, x, y + 1.6, z);
  }
  const carHidden = (c) => hiddenAt(c.x, c.y, c.z, c.spec.L, -Math.sin(c.yaw), -Math.cos(c.yaw));
  // [s7] last guard on the removal path, the pop probe's own visibility test: three points along the
  // car 1 m up, inside the projected view, with a clear line to the camera past every static
  // collider. hiddenAt's rays (higher up, against the camera-blocking colliders only) can pass a car
  // the eye still sees through a gap; such a car dissolves out instead of vanishing (see removeHidden)
  const SEE_GROUPS = groups(0xffff, GROUP.STATIC);
  const _sv = new THREE.Vector3();
  function seenAt(cam, x, y, z) {
    _sv.set(x, y, z).project(cam);
    if (!(_sv.z > -1 && _sv.z < 1 && Math.abs(_sv.x) <= 1 && Math.abs(_sv.y) <= 1)) return false;
    const phys = ctx.physics;
    if (!phys || !phys.world || !phys.RAPIER) return true;
    const cp = cam.position, dx = x - cp.x, dy = y - cp.y, dz = z - cp.z;
    const d = Math.hypot(dx, dy, dz);
    if (d < 1) return true;
    if (!_ray) _ray = new phys.RAPIER.Ray({ x: 0, y: 0, z: 0 }, { x: 0, y: 0, z: 1 });
    _ray.origin.x = cp.x; _ray.origin.y = cp.y; _ray.origin.z = cp.z;
    _ray.dir.x = dx / d; _ray.dir.y = dy / d; _ray.dir.z = dz / d;
    const hit = phys.world.castRay(_ray, d, true, undefined, SEE_GROUPS);
    return !hit || hit.timeOfImpact <= 0.3 || hit.timeOfImpact >= d - 1.0;
  }
  function carSeen(c) {
    const cam = ctx.engine.camera, h = c.spec.L * 0.45, tx = -Math.sin(c.yaw) * h, tz = -Math.cos(c.yaw) * h, y = (c.y || 0) + 1.0;
    return seenAt(cam, c.x, y, c.z) || seenAt(cam, c.x + tx, y, c.z + tz) || seenAt(cam, c.x - tx, y, c.z - tz);
  }
  /** Remove a car the hidden test passed: at once when nothing can see it, else dissolve it out. */
  function removeHidden(car, why) {
    if (!carSeen(car)) despawn(car, why);
    else {
      car.outWhy = why;
      logEv('dissolve', car, why);
    }
  }
  /** Optional spawn / despawn log for pop tests: ctx.traffic.log = [] turns it on. */
  function logEv(ev, c, extra) {
    if (!api.log) return;
    const cp = ctx.engine.camera.position;
    const d = Math.hypot(c.x - cp.x, c.z - cp.z);
    const strictView = d < renderMaxD() && inView(c.x, c.y, c.z, c.spec.L * 0.55);
    api.log.push({ t: +time.toFixed(2), ev, d: Math.round(d), inFrustum: strictView, occluded: strictView ? carHidden(c) : false, far: !!c.far, why: extra || '' });
  }
  // recycled car records (no per-spawn allocation)
  const pool = new Map();
  // ---- keep-out zones (race gates, mission set pieces): no spawns inside, no routing through, and
  // cars stop short of a zone on their path; a car already inside drives out
  const keepOut = new Set();
  const blockedPath = new Map();
  const inKeepOut = (x, z, pad = 0) => {
    for (const k of keepOut) if (Math.hypot(x - k.x, z - k.z) < k.r + pad) return true;
    return false;
  };
  // fixed capture cameras: only the lens footprint itself (and the camera's own lane just ahead) is kept
  // clear, plus anything that would stand between the lens and a close subject; near and mid-ground
  // traffic otherwise fills the frame as it would on the street
  const lens = { on: false, x: 0, z: 0, fx: 1, fz: 0, td: 99, key: '' };
  const updLens = () => {
    const ov = ctx.cameraOverride;
    lens.on = !!(ov && ov.pos);
    if (!lens.on) {
      lens.key = '';
      return;
    }
    lens.x = ov.pos[0];
    lens.z = ov.pos[2];
    let fx, fz;
    if (ov.target) {
      fx = ov.target[0] - ov.pos[0];
      fz = ov.target[2] - ov.pos[2];
    } else {
      const e = ctx.engine.camera.matrixWorld.elements;
      fx = -e[8];
      fz = -e[10];
    }
    const fl = Math.hypot(fx, fz) || 1;
    lens.fx = fx / fl;
    lens.fz = fz / fl;
    lens.td = ov.target ? fl : 99;
    // a view / probe camera was just set up: clear what now sits on the lens or blocks a close subject
    const key = ov.pos.join(',') + (ov.target ? '>' + ov.target.join(',') : '');
    if (key !== lens.key) {
      lens.key = key;
      for (const car of [...cars]) {
        const half = car.spec.L / 2;
        if (lensFoot(car.x, car.z, half) || lensLine(car.x, car.z, half)) despawn(car, 'lens');
      }
    }
  };
  // close subject (stairs, kerb, a car): nothing on the line of sight from the lens to it
  const lensLine = (x, z, pad = 0) => {
    if (lens.td > 30) return false;
    const dx = x - lens.x, dz = z - lens.z;
    const lf = dx * lens.fx + dz * lens.fz, ll = Math.abs(-dx * lens.fz + dz * lens.fx);
    return lf > 0.5 && lf < lens.td - 1.2 && ll < 1.1 + pad * 0.3;
  };
  // the lens footprint (~3 m) and the camera's own lane for a few metres ahead (a tailgate there
  // would fill the frame); every other lane runs right up past the camera
  const lensFoot = (x, z, half = 2.4) => {
    const dx = x - lens.x, dz = z - lens.z;
    if (Math.hypot(dx, dz) < 3 + half * 0.6) return true;
    const lf = dx * lens.fx + dz * lens.fz, ll = Math.abs(-dx * lens.fz + dz * lens.fx);
    return ll < 1.9 && lf > -half - 3 && lf < 6 + half;
  };
  const pathBlocked = (path) => {
    if (!keepOut.size || !path || !path.pts) return false;
    let b = blockedPath.get(path);
    if (b !== undefined) return b;
    b = false;
    const P = path.pts;
    for (let i = 1; i < P.length && !b; i++) {
      const ax = P[i - 1].x, az = P[i - 1].z, dx = P[i].x - ax, dz = P[i].z - az, l2 = dx * dx + dz * dz || 1;
      for (const k of keepOut) {
        const u = Math.max(0, Math.min(1, ((k.x - ax) * dx + (k.z - az) * dz) / l2));
        if (Math.hypot(ax + dx * u - k.x, az + dz * u - k.z) < k.r + 1.5) { b = true; break; }
      }
    }
    blockedPath.set(path, b);
    return b;
  };

  function pickType(lane) {
    let t = rng.weighted(TRAFFIC_MIX);
    if (t === 'bus' && lane.type !== 'avenue' && lane.type !== 'boulevard') t = 'sedan';
    if ((t === 'van' || t === 'bus') && lane.bridge) t = 'suv';
    return t;
  }

  function laneOk(l) {
    return l && l.parking !== 'dedicated';
  }

  function chooseNext(car, lane) {
    const opts = lane.next.map((id) => net.byId.get(id)).filter(Boolean);
    if (!opts.length) return null;
    let good = opts.filter(laneOk);
    if (keepOut.size) {
      const clear = (good.length ? good : opts).filter((nl) => !pathBlocked(nl) && !pathBlocked(net.connector(lane, nl)));
      if (!clear.length) return null; // every way on runs through a keep-out zone: stop at the line
      good = clear;
    }
    const pool = good.length ? good : opts;
    return pool[Math.floor(car.rng.next() * pool.length)];
  }

  function makeSeg(lane) {
    return { path: lane, lane, len: lane.len };
  }

  // the last few paint families: a queue of traffic never repeats a colour family back to back
  const recentPaint = [];
  function spawnAt(lane, s, type, v0 = null) {
    const r = new RNG(`tcar-${uid}`);
    const pk = pickPaint(r, type, recentPaint);
    recentPaint.push(pk.key);
    if (recentPaint.length > 3) recentPaint.shift();
    r.int(0, 7); // (keeps the paint / dirt sequence of earlier builds)
    // (capture: plates by the view's own spawn count, not the session-wide counter)
    const plate = CAPTURE ? plateCode(70001 + uid) : vs.nextPlate(), dirt = r.float(0, 0.35);
    let car = pool.get(type)?.pop();
    if (car) {
      vs.cars.add(car);
      for (let k = 0; k < 4; k++) car.paint[k] = pk.paint[k];
      car.misc[0] = plate;
      car.misc[1] = dirt;
      car.misc[2] = 0;
      car.light.fill(0);
      car.body = null;
      car.wheelSpin = 0;
    } else car = vs.makeCar(type, { paint: pk.paint, plate, dirt });
    car.role = 'traffic';
    if (CAPTURE) car.misc[3] = hashString(`tcar-${uid}`) % 1000; // (not the pooled record's build counter)
    car.uid = uid++;
    car.rng = r;
    car.seg = makeSeg(lane);
    car.prevSeg = null;
    car.nextSeg = null;
    car.s = s;
    car.v = v0 ?? lane.speed * r.float(0.55, 0.9);
    car.vMul = r.float(0.76, 1.12) * (type === 'bus' || type === 'van' ? 0.85 : 1);
    car.lcT = r.float(2, 12);
    car.lcD = 0;
    // per-driver temperament: following distance, headway and launch vary so queues never look cloned
    car.idmA = car.spec.kind === 'car' ? r.float(1.6, 2.7) : r.float(1.0, 1.5);
    car.idmS0 = r.float(1.6, 4.0);
    // headway: most drivers 1.1-1.9 s, a few tailgaters and a few who hang well back
    const ht = r.next();
    car.idmT = ht < 0.12 ? r.float(0.8, 1.05) : ht > 0.85 ? r.float(2.0, 2.9) : r.float(1.1, 1.9);
    // dusk: drivers switch their lamps on at slightly different sun heights
    car.lampEl = r.float(3, 9);
    // by day some drivers run dipped headlamps anyway (auto lamps, habit, dull light)
    car.dayLamp = r.next();
    // drivers hold their own line in the lane (a queue of cars dead on the centre line reads staged)
    car.laneBias = r.float(-0.24, 0.24);
    car.stopAt = -1;
    car.fadeIn = 0;
    car.outWhy = '';
    car.acc = 0;
    car.wait = 0;
    car.honk = 0;
    car.blink = r.float(0, 1);
    car.indicator = 0;
    car.lat = 0;
    car.pitch = 0;
    car.roll = 0;
    car.yawS = null;
    car.blockers = new Set();
    car.policeLights = type === 'police' && r.bool(0.35);
    car.sign = type === 'taxi' && r.bool(0.6);
    planNext(car);
    place(car, 0);
    car.livery = vs.pickLivery(type, car.x, car.z, car);
    // a car beside one of the same model and colour family (in traffic or at the kerb) reads as a
    // clone pair: it is repainted (palette types; fleet colours such as taxis stay as they are)
    car.paintKey = pk.key;
    for (let k = 0; k < 3 && car.paintKey[0] === 'p'; k++) {
      let clash = false;
      for (const o of vs.cars) {
        if (o !== car && o.type === type && o.paintKey === car.paintKey && Math.abs(o.x - car.x) + Math.abs(o.z - car.z) < 50) {
          clash = true;
          break;
        }
      }
      if (!clash) break;
      const pk2 = pickPaint(r, type, [car.paintKey, ...recentPaint]);
      for (let q = 0; q < 4; q++) car.paint[q] = pk2.paint[q];
      car.paintKey = pk2.key;
    }
    cars.push(car);
    return car;
  }

  // occasional lane changes on multi-lane carriageways: traffic shuffles instead of riding rails
  function laneChange(car, dt, byPath) {
    car.lcT -= dt;
    if (car.lcT > 0) return;
    car.lcT = car.rng.float(3, 12);
    const lane = car.seg.lane;
    if (!lane || car.lcD > 0 || car.v < 5 || car.type === 'bus' || !car.rng.bool(0.7)) return;
    const opts = [lane.nbrIn, lane.nbrOut].filter((l) => l && usable.has(l) && laneOk(l) && !(keepOut.size && pathBlocked(l)));
    if (!opts.length) return;
    const nl = opts[Math.floor(car.rng.next() * opts.length)];
    const s = car.s * (nl.len / lane.len);
    if (s < 10 || nl.len - s < 45) return;
    const half = car.spec.L / 2;
    for (const c of byPath.get(nl) || []) {
      const ds = c.s - s, need = half + c.spec.L / 2;
      if (ds > -(need + 6 + car.v * 1.3) && ds < need + 8 + car.v * 0.9) return;
    }
    net.sample(nl, s, _pk);
    const tl = Math.hypot(_pk.tx, _pk.tz) || 1, rx = -_pk.tz / tl, rz = _pk.tx / tl;
    const lat = (car.x - _pk.x) * rx + (car.z - _pk.z) * rz;
    if (Math.abs(lat) < 1.5 || Math.abs(lat) > 5.5) return;
    // the move is spread over distance, not time: the nose never turns more than ~7 deg off the lane
    const lcDist = clamp(Math.abs(lat) * 1.5 / 0.08, 36, 80);
    if (nl.len - s < lcDist + 12) return;
    if (lens.on && lensFoot(_pk.x, _pk.z, half)) return;
    car.seg = makeSeg(nl);
    car.s = s;
    car.lat = lat;
    car.lc0 = lat - lateralFor(car.seg);
    car.lcU = 0;
    car.lcD = lcDist;
    car.lcSide = lat < 0 ? 2 : 1;
    planNext(car);
  }

  function planNext(car) {
    const seg = car.seg;
    if (seg.lane) {
      const nl = chooseNext(car, seg.lane);
      if (!nl) {
        car.nextSeg = null;
        car.turn = 0;
        return;
      }
      const con = net.connector(seg.lane, nl);
      car.nextLane = nl;
      car.turn = net.turnAngle(seg.lane, nl);
      car.nextSeg = con ? { path: con, lane: null, len: con.len, to: nl } : makeSeg(nl);
    } else {
      car.nextSeg = makeSeg(seg.path.to);
      car.nextLane = null;
    }
  }

  // sample along the car's path at distance ds ahead (negative = behind)
  function samplePath(car, ds, out) {
    let s = car.s + ds;
    let seg = car.seg;
    if (s < 0 && car.prevSeg) {
      s += car.prevSeg.len;
      seg = car.prevSeg;
    } else if (s > seg.len && car.nextSeg) {
      s -= seg.len;
      seg = car.nextSeg;
      if (s > seg.len && seg.lane == null && seg.to) {
        // through the connector into the next lane
        s -= seg.len;
        return net.sample(seg.to, Math.min(s, seg.to.len), out);
      }
    }
    return net.sample(seg.path, s, out);
  }

  function lateralFor(seg) {
    const lane = seg.lane;
    if (!lane) return 0;
    return lane.parking === 'shared' ? -0.75 : 0;
  }

  function place(car, dt) {
    const spec = car.spec;
    const wb = (spec.axles[spec.axles.length - 1] - spec.axles[0]) * 0.5;
    samplePath(car, wb, _p);
    samplePath(car, -wb, _p2);
    // lateral shift (blend through connectors)
    const latT = lateralFor(car.seg) + (car.laneBias || 0) * (car.seg.lane == null ? 0.4 : 1);
    const lat0 = car.lat;
    if (car.lcD > 0) {
      // lane change: an S-curve from the old lane's line onto the new one
      car.lcU += (car.v * dt) / car.lcD;
      const u = Math.min(1, car.lcU);
      car.lat = latT + car.lc0 * (1 - u * u * (3 - 2 * u));
      if (u >= 1) car.lcD = 0;
    } else car.lat = dt ? lerp(car.lat, latT, 1 - Math.exp(-dt * 1.5)) : latT;
    const hx = _p.x - _p2.x, hz = _p.z - _p2.z;
    const hl = Math.hypot(hx, hz) || 1;
    const nx = -hz / hl, nz = hx / hl; // right normal
    const x = (_p.x + _p2.x) / 2 + nx * car.lat, z = (_p.z + _p2.z) / 2 + nz * car.lat;
    let yawT = Math.atan2(-hx, -hz);
    // heading follows the lateral drift (a lane change turns the nose, it does not slide sideways)
    if (dt && car.v > 1) {
      const lr = clamp((car.lat - lat0) / dt, -0.09 * car.v, 0.09 * car.v), fx = hx / hl, fz = hz / hl;
      yawT = Math.atan2(-(fx * car.v + nx * lr), -(fz * car.v + nz * lr));
    }
    car.yaw = yawT;
    // front-wheel steer from path curvature at the front axle
    samplePath(car, wb + 2, _p2);
    const ahead = Math.atan2(-(_p2.x - _p.x), -(_p2.z - _p.z));
    car.steerVis = clamp(wrapAngle(ahead - yawT) * 1.6, -0.6, 0.6);
    const gy = _p.y > 0.5 ? (_p.y + _p2.y) / 2 : 0;
    car.x = x;
    car.z = z;
    car.y = gy;
    car.groundY = gy;
    // fake suspension: pitch from acceleration, roll from lateral acceleration
    const latAcc = car.v * car.v * (car.steerVis / Math.max(2, spec.axles[spec.axles.length - 1] - spec.axles[0]));
    car.pitch = lerp(car.pitch, clamp(car.acc * 0.012, -0.04, 0.03), dt ? 1 - Math.exp(-dt * 6) : 1);
    car.roll = lerp(car.roll, clamp(-latAcc * 0.006, -0.04, 0.04), dt ? 1 - Math.exp(-dt * 5) : 1);
    _e.set(car.pitch, yawT, car.roll, 'YXZ');
    _q.setFromEuler(_e);
    car.quat.copy(_q);
    car.matrix.compose(_v.set(x, gy, z), _q, _s);
  }

  function despawn(car, why = '') {
    logEv('despawn', car, why);
    const i = cars.indexOf(car);
    if (i >= 0) cars.splice(i, 1);
    if (car.far) farCount--;
    car.far = false;
    if (car.body) {
      vs.unregisterBody(car);
      car.body.dispose();
      car.body = null;
    }
    vs.releaseCar(car);
    let p = pool.get(car.type);
    if (!p) pool.set(car.type, (p = []));
    if (p.length < 24) p.push(car);
  }

  // ---- trams (ctx.transit, when the surface Green Line is running): each train's body sections as
  // oriented boxes, and the track crossings a tram is on or due at within 8 s. Refreshed once per
  // update; everything below is a no-op while ctx.transit is absent.
  const tramBoxes = [], tramHolds = [];
  const boxOf = (x, z, yaw, hl, hw, v) => ({ x, z, fx: -Math.sin(yaw), fz: -Math.cos(yaw), rx: Math.cos(yaw), rz: -Math.sin(yaw), hl, hw, v });
  const inObb = (B, x, z, mL, mW) => {
    const ex = x - B.x, ez = z - B.z;
    return Math.abs(ex * B.fx + ez * B.fz) < B.hl + mL && Math.abs(ex * B.rx + ez * B.rz) < B.hw + mW;
  };
  function refreshTrams() {
    tramBoxes.length = 0;
    tramHolds.length = 0;
    const T = ctx.transit;
    if (!T) return;
    if (typeof T.trams === 'function') {
      for (const t of T.trams() || []) for (const s of t.sections || []) tramBoxes.push(boxOf(s.x, s.z, s.yaw, s.halfLen, s.halfWidth, t.v || 0));
    }
    if (typeof T.crossings === 'function') {
      for (const c of T.crossings() || []) if (c.occupied || c.eta < 8) {
        const B = boxOf(c.x, c.z, c.yaw, c.halfLen, c.halfWidth, 0);
        B.occupied = !!c.occupied;
        tramHolds.push(B);
      }
    }
  }
  /** On a tram reservation (with pad) or within `margin` m of a tram body section. */
  const tramNear = (x, z, margin = 6, pad = 1.0) => {
    const T = ctx.transit;
    if (!T) return false;
    for (const B of tramBoxes) if (inObb(B, x, z, margin, margin)) return true;
    return typeof T.reservationAt === 'function' && !!T.reservationAt(x, z, pad);
  };

  const queueTail = new Map();
  function clashAt(lane, half, v0) {
    // moving cars get a cruising headway plus a random extra, so spawns do not arrive as a clump
    const cruise = 10 + (lane.speed || 10) * 0.9 + rng.float(0, 14);
    for (const c of cars) {
      const dx = c.x - _p.x, dz = c.z - _p.z;
      if (Math.abs(dx) > 40 || Math.abs(dz) > 40) continue;
      const lon = Math.abs(dx * _p.tx + dz * _p.tz), latd = Math.abs(-dx * _p.tz + dz * _p.tx);
      // same lane: room for both cars plus a following gap; other lanes: just no overlap
      const sameLane = c.seg.path === lane;
      const need = c.spec.L / 2 + half + (sameLane ? (v0 === 0 && c.v < 0.5 ? 1.2 : cruise) : 1.0);
      if ((sameLane || latd < 2.6) && lon < need) return true;
    }
    return false;
  }
  /** Far arterial spawn: in view on a teleport, otherwise far away or off screen so cars never pop close. */
  function trySpawnFar(initial, fill = 0) {
    if (!artSegs.length) return null;
    const cp = camFrustum();
    // [perf] the candidate list depends only on the camera and the mode: built once per update (the
    // populate calls this dozens of times in one frame), or once per real-time far fill (`fill`, kept
    // over its frames: every spawn there still passes the hidden test against the live camera)
    const key = fill > 0 ? -2 * fill - (initial ? 1 : 0) : updN * 2 + (initial ? 1 : 0);
    if (farCandsKey !== key) {
      farCandsKey = key;
      farCands.length = 0;
      const r0 = initial ? R_SPAWN * 0.45 : R_SPAWN * 0.6;
      for (const a of artSegs) {
        const d = Math.hypot(a.x - cp.x, a.z - cp.z);
        if (d < r0 || d > FAR_R) continue;
        // populate: fill what the camera sees; afterwards: ahead but out of sight (or past the draw distance)
        if (initial ? inView(a.x, a.y, a.z) : d > renderMaxD() + 6 || !inView(a.x, a.y, a.z, 9)) farCands.push(a);
      }
    }
    for (let attempt = 0; attempt < 6 && farCands.length; attempt++) {
      const a = farCands[Math.floor(rng.next() * farCands.length)];
      const lane = a.lane;
      const s = clamp(a.s + rng.float(-10, 10), 4, lane.len - 4);
      if (keepOut.size && pathBlocked(lane)) continue;
      const type = pickType(lane);
      net.sample(lane, s, _p);
      if (clashAt(lane, TYPES[type].L / 2, null)) continue;
      if (ctx.transit && tramNear(_p.x, _p.z, TYPES[type].L / 2 + 6)) continue;
      if (!initial && !hiddenAt(_p.x, _p.y || 0, _p.z, TYPES[type].L, _p.tx, _p.tz)) continue;
      const car = spawnAt(lane, s, type, lane.speed * rng.float(0.7, 0.95));
      car.far = true;
      farCount++;
      // a top-up dissolves in (dithered) in case the hidden test was too kind on a long sightline
      if (!initial) {
        car.fadeIn = 1;
        logEv('spawn', car, 'far');
      }
      return car;
    }
    return null;
  }
  let curF = null;
  const _cands = [];
  /** near: the populate's placement (around the focus, favouring the view); hide: only where the
   *  camera cannot see, dissolving in (top-ups, and a populate going on after its cut frame). */
  function trySpawn(near, hide = !near) {
    const f = curF || ctx.focus || ctx.engine.camera.position;
    // pick a random lane segment from the grid around the focus
    const rMin = near ? 8 : MIN_HIDDEN_D, rMax = near ? Math.min(R_SPAWN * 0.9, 140) : R_SPAWN;
    // populate favours the view direction; top-ups go ahead round corners / behind buildings (they
    // only pass the hidden test there) or off to the sides and behind, never into plain sight
    const me = ctx.engine.camera.matrixWorld.elements;
    const camAng = Math.atan2(-me[10], -me[8]);
    if (hide) camFrustum();
    for (let attempt = 0; attempt < 12; attempt++) {
      const ang = rng.bool(near ? 0.82 : 0.5) ? camAng + rng.float(near ? -0.55 : -1.1, near ? 0.55 : 1.1) : rng.float(0, Math.PI * 2);
      const u = rng.next();
      const rad = near ? rMin + (rMax - rMin) * u * u : R_SPAWN * 0.45 + (rMax - R_SPAWN * 0.45) * u;
      const px = f.x + Math.cos(ang) * rad, pz = f.z + Math.sin(ang) * rad;
      // [perf] usable lanes only, into a reused array (same entries, order and picks as before)
      const cands = net.near(px, pz, 30, _cands, usable);
      if (!cands.length) continue;
      let pick = cands[Math.floor(rng.next() * cands.length)];
      // arterials carry most of the traffic: a boulevard / avenue lane near the pick usually wins
      if (pick[0].type !== 'boulevard' && pick[0].type !== 'avenue' && rng.bool(0.7)) {
        let nArt = 0;
        for (const e of cands) if (e[0].type === 'boulevard' || e[0].type === 'avenue') nArt++;
        if (nArt) {
          let k = Math.floor(rng.next() * nArt);
          for (const e of cands) {
            if (e[0].type !== 'boulevard' && e[0].type !== 'avenue') continue;
            if (k-- === 0) {
              pick = e;
              break;
            }
          }
        }
      }
      const lane = pick[0], si = pick[1];
      let s = clamp(lane.cum[si - 1] + rng.float(0, lane.cum[si] - lane.cum[si - 1]), 4, lane.len - 4);
      const type = pickType(lane);
      const half = TYPES[type].L / 2;
      let v0 = null;
      net.sample(lane, s, _p);
      // initial populate: a car that would face a red light joins the tidy queue at its stop line
      const sigs = ctx.props?.signals;
      if (near && sigs && typeof sigs.query === 'function') {
        const sq = sigs.query(_p.x, _p.z, _p.tx, _p.tz, 70);
        if (sq && sq.state !== 'green' && sq.distance < lane.len - s - 1) {
          let tail = queueTail.get(lane);
          if (tail === undefined) tail = s + sq.distance - 1.0;
          const sq0 = tail - half;
          if (sq0 < 4 || sq0 < s - 60) continue;
          s = sq0;
          v0 = 0;
          queueTail.set(lane, s - half - rng.float(1.3, 4.2));
          net.sample(lane, s, _p);
        }
      }
      // a lane segment can run well past the sample ring: keep the car inside the live band, and never
      // where it would at once be recycled (far behind), so top-ups do not churn spawn -> despawn
      {
        const fx = _p.x - f.x, fz = _p.z - f.z, fd = Math.hypot(fx, fz);
        if (fd > R_SPAWN) continue;
        if (!near && fd > R_SPAWN * 0.6 && fx * -me[8] + fz * -me[10] < -0.5 * fd) continue;
      }
      // keep clear of the player and other cars
      const pv = vs.current;
      if (pv) {
        const dx = pv.x - _p.x, dz = pv.z - _p.z, d = Math.hypot(dx, dz);
        if (d < 12) continue;
        // never spawn up the lane behind the player's car: it could not stop in time
        if (d < 45 && dx * _p.tx + dz * _p.tz > 0.8 * d) continue;
      }
      if (ctx.player?.active && Math.hypot(_p.x - ctx.player.position.x, _p.z - ctx.player.position.z) < 6) continue;
      // never right against the lens of a fixed camera (scripted views)
      if (lens.on && (lensFoot(_p.x, _p.z, half) || lensLine(_p.x, _p.z, half))) continue;
      if (clashAt(lane, half, v0)) continue;
      if (ctx.transit && tramNear(_p.x, _p.z, half + 6)) continue;
      if (keepOut.size && (pathBlocked(lane) || inKeepOut(_p.x, _p.z, half + 2))) continue;
      if (vs.parkedNear && vs.parkedNear(_p.x, _p.z, 3.0)) continue;
      if (hide) {
        const cp = ctx.engine.camera.position;
        if (Math.hypot(_p.x - cp.x, _p.z - cp.z) < MIN_HIDDEN_D || !hiddenAt(_p.x, _p.y || 0, _p.z, TYPES[type].L, _p.tx, _p.tz)) continue;
      }
      const car = spawnAt(lane, s, type, v0);
      if (hide) {
        car.fadeIn = 1;
        logEv('spawn', car, near ? 'populate' : 'local');
      }
      return car;
    }
    return null;
  }

  // ------------------------------------------------------------------------------------------
  const _corridor = new Float64Array(96); // up to 32 samples (look <= 48 m every 2.5 m needs 21)
  function think(car, dt, byPath, obstacles) {
    const spec = car.spec;
    const seg = car.seg;
    const lane = seg.lane || seg.path.from || seg.path.to;
    let vMax = (seg.lane ? seg.lane.speed : seg.path.speed || 9) * car.vMul;
    // curve limit: look at heading change over the next ~25 m
    samplePath(car, 4, _p);
    samplePath(car, 4 + Math.max(10, car.v * 2), _p2);
    const h0 = Math.atan2(_p.tx, _p.tz), h1 = Math.atan2(_p2.tx, _p2.tz);
    const dh = Math.abs(wrapAngle(h1 - h0));
    if (dh > 0.15) {
      const R = Math.max(6, Math.max(10, car.v * 2) / dh);
      vMax = Math.min(vMax, Math.sqrt(2.8 * R));
    }
    // leader (same path, then next path)
    let gap = 1e9, vLead = vMax;
    const half = spec.L / 2;
    const list = byPath.get(seg.path);
    if (list) {
      for (const o of list) {
        if (o === car || o.s <= car.s) continue;
        const g = o.s - car.s - (o.spec.L / 2 + half);
        if (g < gap) {
          gap = g;
          vLead = o.v;
        }
      }
    }
    if (gap > 1e8 && car.nextSeg) {
      const l2 = byPath.get(car.nextSeg.path);
      if (l2) for (const o of l2) {
        const g = seg.len - car.s + o.s - (o.spec.L / 2 + half);
        if (g < gap) {
          gap = g;
          vLead = o.v;
        }
      }
      if (car.nextSeg.lane == null && car.nextSeg.to) {
        const l3 = byPath.get(car.nextSeg.to);
        if (l3) for (const o of l3) {
          const g = seg.len - car.s + car.nextSeg.len + o.s - (o.spec.L / 2 + half);
          if (g < gap) {
            gap = g;
            vLead = o.v;
          }
        }
      }
    }
    // signals: the street-props controller (keeps us in sync with the drawn signal heads) when
    // present, else the road graph node at the end of the current lane
    const sigs = ctx.props?.signals;
    const node = seg.lane?.endNode;
    if (sigs && typeof sigs.query === 'function') {
      const sq = sigs.query(car.x, car.z, -Math.sin(car.yaw), -Math.cos(car.yaw), 60);
      if (sq && sq.state !== 'green') {
        const toLine = sq.distance - half;
        const canStop = toLine > (car.v * car.v) / (2 * 4.5);
        if ((sq.state === 'red' || canStop) && toLine > -1 && toLine < gap) {
          gap = Math.max(0.01, toLine);
          vLead = 0;
        }
      }
    } else if (node && node.signal) {
      samplePath(car, seg.len - car.s, _p);
      const st = signalState(node, Math.atan2(-_p.tx, -_p.tz), sigTime(), seg.lane.edge, net.signalStateFn);
      const toLine = seg.len - car.s - half - 1.5;
      const canStop = toLine > (car.v * car.v) / (2 * 4.5);
      if ((st === 'red' || (st === 'yellow' && canStop)) && toLine > -1 && toLine < gap) {
        gap = Math.max(0.01, toLine);
        vLead = 0;
      }
    }
    // keep-out zone ahead on the path: stop short of it (a car already inside drives on out)
    if (keepOut.size && !inKeepOut(car.x, car.z, half)) {
      for (let ds = 4; ds <= 34; ds += 5) {
        samplePath(car, ds, _pk);
        if (inKeepOut(_pk.x, _pk.z, half + 1)) {
          const g = ds - 4 - half;
          if (g < gap) {
            gap = Math.max(0.01, g);
            vLead = 0;
          }
          break;
        }
      }
    }
    // fixed capture camera: traffic coming up from behind the lens holds back out of frame rather
    // than rolling past the lens and queueing at the frame edge
    if (lens.on) {
      const dx = car.x - lens.x, dz = car.z - lens.z;
      const lf = dx * lens.fx + dz * lens.fz, ll = Math.abs(-dx * lens.fz + dz * lens.fx);
      const hx = -Math.sin(car.yaw), hz = -Math.cos(car.yaw);
      if (ll < 1.9 && lf < 2 && lf > -60 && hx * lens.fx + hz * lens.fz > 0.7) {
        const g = -3 - (lf + half);
        if (g > -0.5 && g < gap) {
          gap = Math.max(0.01, g);
          vLead = 0;
        }
      }
    }
    // dead end: stop at the end of the lane
    if (!car.nextSeg) {
      const g = seg.len - car.s - half;
      if (g < gap) {
        gap = Math.max(0.01, g);
        vLead = 0;
      }
    }
    // obstacles in the corridor ahead (player, pedestrians, wrecks, cross traffic)
    car.blockers.clear();
    const look = Math.min(48, 8 + car.v * 2.4);
    const hw = spec.L > 7 ? 1.35 : 1.0;
    // [perf] corridor samples in a reused buffer (was a new growing array per car per step)
    const pts = _corridor;
    let nPts = 0;
    for (let d = half; d <= look + half && nPts < pts.length; d += 2.5) {
      samplePath(car, d, _p);
      pts[nPts++] = _p.x;
      pts[nPts++] = _p.z;
      pts[nPts++] = d;
    }
    let blockedByPlayer = false;
    // junction box: a car already in it always clears it (never stalls at an angle across the lanes);
    // a car approaching it waits at the line while crossing traffic is in its way or its exit is full
    const boxNow = inBox(seg);
    const boxNext = !boxNow && inBox(car.nextSeg);
    const toLine = seg.len - car.s - half - 0.8;
    if (boxNext && toLine < 30) {
      const exitList = car.nextSeg.lane == null ? byPath.get(car.nextSeg.to) : byPath.get(car.nextSeg.path);
      if (exitList) for (const o of exitList) {
        const room = o.s - o.spec.L / 2;
        if (o.v < 2 && room < spec.L + 2.5 && toLine > -0.5 && toLine < gap) {
          gap = Math.max(0.01, toLine);
          vLead = 0;
        }
      }
    }
    for (const o of obstacles) {
      if (o.car === car) continue;
      const dx = o.x - car.x, dz = o.z - car.z;
      if (dx * dx + dz * dz > (look + 12) * (look + 12)) continue;
      let crossing = false;
      if (o.car && o.car.role === 'traffic') {
        // same-path leaders are handled by IDM; only consider crossing traffic
        if (o.car.seg.path === seg.path || (car.nextSeg && o.car.seg.path === car.nextSeg.path)) continue;
        const dyaw = Math.abs(wrapAngle(o.car.yaw - car.yaw));
        if (dyaw < 0.5) continue;
        if (boxNow) continue;
        crossing = true;
      }
      const rr = hw + o.r + 0.35;
      for (let k = 0; k < nPts; k += 3) {
        const ex = pts[k] - o.x, ez = pts[k + 1] - o.z;
        if (ex * ex + ez * ez < rr * rr) {
          let g = pts[k + 2] - half - o.r;
          // crossing traffic inside the junction: hold at the stop line, not halfway into the box
          if (crossing && boxNext && pts[k + 2] > seg.len - car.s) {
            if (toLine < -0.5) break;
            g = Math.max(0.01, toLine);
          }
          if (o.car && o.car.role === 'traffic') {
            car.blockers.add(o.car);
            // deadlock breaker: if it is also blocked by us, the lower id goes first
            if (o.car.blockers.has(car) && car.uid < o.car.uid) break;
            if (car.wait > 7) break;
          }
          if (g < gap) {
            gap = Math.max(0.01, g);
            vLead = o.v ?? 0;
            if (o.player) blockedByPlayer = true;
          }
          break;
        }
      }
    }
    // trams: a body section in the corridor ahead is a leader (moving along our way: follow it; across
    // it: wait); a crossing a tram is on, or due at within 8 s, holds us short of the box (a car
    // already on the crossing drives on off it; one too close to stop for a tram still 8 s out goes)
    if (tramBoxes.length || tramHolds.length) {
      const hx = -Math.sin(car.yaw), hz = -Math.cos(car.yaw);
      for (const B of tramBoxes) {
        const dx0 = B.x - car.x, dz0 = B.z - car.z, Rr = look + half + B.hl + 4;
        if (dx0 * dx0 + dz0 * dz0 > Rr * Rr) continue;
        for (let k = 0; k < nPts; k += 3) {
          if (!inObb(B, pts[k], pts[k + 1], 0.8, hw + 0.4)) continue;
          const g = pts[k + 2] - half - 1.5;
          if (g < gap) {
            gap = Math.max(0.01, g);
            vLead = Math.max(0, B.v * (B.fx * hx + B.fz * hz));
          }
          break;
        }
      }
      for (const C of tramHolds) {
        const dx0 = C.x - car.x, dz0 = C.z - car.z, Rr = look + half + C.hl + C.hw + 4;
        if (dx0 * dx0 + dz0 * dz0 > Rr * Rr) continue;
        if (inObb(C, car.x, car.z, 0.5, 0.5) || (nPts && inObb(C, pts[0], pts[1], 0.3, 0.3))) continue;
        for (let k = 0; k < nPts; k += 3) {
          if (!inObb(C, pts[k], pts[k + 1], 1.0, 1.2)) continue;
          const g = pts[k + 2] - half - 1.25;
          const canStop = g > (car.v * car.v) / (2 * 5.5);
          if ((C.occupied || canStop) && g < gap) {
            gap = Math.max(0.01, g);
            vLead = 0;
          }
          break;
        }
      }
    }
    // IDM
    const a = car.idmA ?? 2.2, b = 3.2, s0 = car.idmS0 ?? 2.2, Th = car.idmT ?? 1.25;
    const v = car.v;
    const sStar = s0 + Math.max(0, v * Th + (v * (v - vLead)) / (2 * Math.sqrt(a * b)));
    let acc = a * (1 - Math.pow(v / Math.max(0.5, vMax), 4) - (gap < 1e8 ? Math.pow(sStar / Math.max(0.1, gap), 2) : 0));
    acc = clamp(acc, -9, a);
    car.acc = acc;
    car.v = Math.max(0, v + acc * dt);
    if (gap < 0.5 && car.v > 0) car.v = Math.max(0, car.v - 12 * dt);
    // waiting / honking
    if (car.v < 0.3 && gap < 6) car.wait += dt;
    else car.wait = Math.max(0, car.wait - dt * 2);
    car.honk -= dt;
    if (blockedByPlayer && car.wait > 2.2 && car.honk <= 0) {
      car.honk = 4 + car.rng.next() * 4;
      ctx.events.emit('vehicle:horn', { vehicle: car, position: new THREE.Vector3(car.x, 1, car.z), source: 'traffic' });
    }
    // advance
    car.s += car.v * dt;
    while (car.s >= car.seg.len) {
      if (!car.nextSeg) {
        car.s = car.seg.len;
        break;
      }
      car.s -= car.seg.len;
      car.prevSeg = car.seg;
      car.seg = car.nextSeg;
      planNext(car);
    }
    // indicators: upcoming turn within 35 m, or while on a turning connector
    const turn = car.seg.lane == null ? car.seg.path.turn : car.turn || 0;
    const toEnd = car.seg.len - car.s;
    const signalling = Math.abs(turn) > 0.45 && (car.seg.lane == null || toEnd < 35);
    car.indicator = signalling ? (turn > 0 ? 2 : 1) : 0;
    void lane;
  }

  function lights(car) {
    const el = ctx.sky ? ctx.sky.sunElevation : 45;
    const w = ctx.weather;
    const dull = w && w.current && w.current !== 'clear' ? 1 : 0;
    // by day only a few drivers run dipped headlamps (more in dull weather and low sun); the rest show
    // their daytime running lamps
    const share = 0.07 + dull * 0.35 + (el < 12 ? 0.15 : 0);
    const head = el < (car.lampEl ?? 5) || (w?.wetness || 0) > 0.6 || (car.dayLamp ?? 1) < share ? 1 : 0;
    // brake lamps: on the pedal while slowing, and held while stopped or creeping in a queue
    // a few drivers ease off the pedal (parking brake) once they have sat at a light for a while
    if (car.v > 0.15) car.stopAt = -1;
    else if (!(car.stopAt >= 0)) car.stopAt = time;
    const eased = car.v <= 0.15 && car.stopAt >= 0 && time - car.stopAt > 1.2 && ((car.dayLamp ?? 0.5) * 9.73) % 1 < 0.45;
    const brake = car.acc < -0.45 || (car.v < 1.2 && !eased) ? 0.7 + (((car.dayLamp ?? 0.5) * 7.31) % 1) * 0.55 : 0;
    const blinkOn = (time * 1.6 + car.blink) % 1 < 0.5;
    const ind = car.indicator && blinkOn ? car.indicator : 0;
    let misc = 0;
    if (car.policeLights) {
      const ph = (time * 3 + car.blink) % 1;
      misc |= ph < 0.5 ? 2 : 4;
    }
    if (car.sign) misc |= 8;
    // auto lamps: a share of the cars without headlamps on run their tail lamps with the DRL
    if (!head && (car.dayLamp ?? 1) < share + 0.26) misc |= 64;
    car.light[0] = head;
    car.light[1] = brake;
    car.light[2] = ind;
    car.light[3] = misc;
  }

  const api = {
    name: 'traffic',
    cars,
    net,
    get count() {
      return cars.length;
    },
    signalState: (node, heading, edgeId) => signalState(node, heading, sigTime(), edgeId, net.signalStateFn),
    /** Persistent density override (target local car count); setDensity(null) restores the quality default. */
    setDensity(n) {
      densityOverride = n == null ? null : Math.max(0, Math.round(n));
    },
    /**
     * Keep traffic out of a circle { x, z, r } (race gates, mission set pieces): nothing spawns inside,
     * routes avoid it (a junction whose every exit crosses it becomes a stop line), cars stop short of
     * it, and cars caught inside a new zone drive out or are recycled once unseen. Returns remove().
     */
    /** On a tram reservation or within `margin` m of a tram (false while there are no trams). */
    tramNear: (x, z, margin, pad) => tramNear(x, z, margin, pad),
    addKeepOut({ x, z, r }) {
      const k = { x, z, r };
      keepOut.add(k);
      blockedPath.clear();
      for (const car of cars) if (car.nextSeg && (pathBlocked(car.nextSeg.path) || pathBlocked(car.nextLane))) planNext(car);
      return () => {
        keepOut.delete(k);
        blockedPath.clear();
      };
    },
    clearKeepOuts() {
      keepOut.clear();
      blockedPath.clear();
    },
    /**
     * Recycle traffic overlapping a spawn pose and, for a rolling start, the cars in its path for
     * `ahead` metres, so a car placed by a view or mission never starts inside or right behind another.
     */
    clearAround(x, z, heading = 0, L = 5, ahead = 0) {
      const fx = -Math.sin(heading), fz = -Math.cos(heading);
      for (const c of [...cars]) {
        const dx = c.x - x, dz = c.z - z;
        const lon = dx * fx + dz * fz, lat = Math.abs(dx * fz - dz * fx);
        if (Math.hypot(dx, dz) < (L + c.spec.L) / 2 + 3 || (lon > 0 && lon < ahead && lat < 2.6)) despawn(c, 'spawn');
      }
    },
    /** Remove a traffic car from AI control (player takes it / it is wrecked). */
    release(car) {
      const i = cars.indexOf(car);
      if (i >= 0) cars.splice(i, 1);
      if (car.far) farCount--;
      car.far = false;
    },
    log: null,
    clear() {
      for (const c of [...cars]) despawn(c, 'clear');
      farCount = 0;
    },
    fixedUpdate(dt) {
      // kinematic bodies follow the AI pose
      for (const car of cars) {
        if (!car.body) continue;
        car.body.setKinematicPose(car.x, car.y, car.z, car.quat);
      }
    },
    update(dt) {
      if (!net.lanes.length) return;
      time += dt;
      refreshTrams();
      target = densityOverride ?? Math.round((ctx.quality.settings.trafficCount ?? 30) * DENSITY);
      // the subject itself (not the camera rig's lagging focus) so a teleport repopulates in the same
      // frame the new location first renders
      const ov = ctx.cameraOverride;
      updLens();
      const f = ov ? { x: ov.pos[0], z: ov.pos[2] } : vs.current || (ctx.player?.active ? ctx.player.position : null) || ctx.focus || ctx.engine.camera.position;
      curF = f;
      updN++;
      // teleport / view change: repopulate around the new focus
      if (!lastFocus || Math.hypot(f.x - lastFocus.x, f.z - lastFocus.z) > 150) {
        api.clear();
        queueTail.clear();
        popLeft = target * 3;
        popCut = true;
        farLeft = 0;
        // far arterial fill needs the new camera: scripted views have it now, the chase rig next frame
        farPopulate = ctx.cameraOverride ? 1 : 2;
        lastFocus = { x: f.x, z: f.z };
      }
      // the populate (all of it at once in capture mode; see POP_MS)
      const rt = !ctx.engine.paused, t0 = rt && popLeft + farLeft + farPopulate > 0 ? performance.now() : 0;
      const popMs = popCut ? CUT_MS : POP_MS;
      while (popLeft > 0 && cars.length - farCount < target) {
        popLeft--;
        trySpawn(true, !popCut);
        if (rt && performance.now() - t0 > popMs) break;
      }
      if (cars.length - farCount >= target) popLeft = 0;
      popCut = false;
      lastFocus.x = f.x;
      lastFocus.z = f.z;
      // despawn far / stuck cars, but only where nobody can see them go
      const ft = farTarget();
      camFrustum();
      const me = ctx.engine.camera.matrixWorld.elements;
      for (const car of [...cars]) {
        if (car.outWhy) {
          // dissolving out (removeHidden): gone once fully dissolved
          if (car.fadeIn >= 1) despawn(car, car.outWhy);
          continue;
        }
        const d = Math.hypot(car.x - f.x, car.z - f.z);
        if (car.far) {
          // ambient arterial car: lives out to FAR_R; joins the local pool once it comes close
          if (d < R_SPAWN * 0.5) {
            car.far = false;
            farCount--;
            continue;
          }
          let why = '';
          if (d > FAR_R * 1.15) why = 'range';
          else if ((!car.nextSeg && car.s >= car.seg.len - 0.5) || car.wait > 40) why = 'stuck';
          else if (farCount > ft) why = 'budget';
          else if (d > R_SPAWN && rng.bool(dt * 0.05)) why = 'recycle';
          if (why && carHidden(car)) removeHidden(car, why);
          continue;
        }
        let why = '';
        if (d > R_DESPAWN) why = 'range';
        else if ((!car.nextSeg && car.s >= car.seg.len - 0.5 && d > 40) || (car.wait > 40 && d > 50)) why = 'stuck';
        // recycle cars well behind the camera so the budget is spent ahead of the player
        else if (d > R_SPAWN * 0.6 && cars.length - farCount >= target && (car.x - f.x) * -me[8] + (car.z - f.z) * -me[10] < -0.5 * d) why = 'recycle';
        else if (keepOut.size && inKeepOut(car.x, car.z, car.spec.L / 2)) why = 'keepout';
        // over the (possibly overridden) budget: thin out wherever nobody is looking
        else if (cars.length - farCount > target && d > MIN_HIDDEN_D) why = 'budget';
        if (why && carHidden(car)) removeHidden(car, why);
      }
      if (farPopulate > 0 && --farPopulate === 0) {
        farLeft = farTarget() * 2;
        farCut = true;
        farFillN++;
      }
      if (farLeft > 0) {
        const ftp = farTarget(), t1 = farCut && rt ? performance.now() : t0, farMs = farCut ? CUT_MS : POP_MS;
        while (farLeft > 0 && farCount < ftp) {
          farLeft--;
          trySpawnFar(farCut, rt ? farFillN : 0);
          if (rt && performance.now() - t1 > farMs) break;
        }
        if (farCount >= ftp) farLeft = 0;
        farCut = false;
      }
      // (top-ups wait while a populate is still going on: it does the same job)
      let budget = popLeft > 0 ? 0 : 3;
      while (cars.length - farCount < target && budget-- > 0) trySpawn(false);
      farTimer -= dt;
      if (farCount < ft && farTimer <= 0) {
        farTimer = 0.12;
        trySpawnFar(false);
      }
      if (dt <= 0) {
        for (const car of cars) {
          lights(car);
          place(car, 0);
        }
        return;
      }
      // per-path occupancy
      const byPath = new Map();
      for (const car of cars) {
        let l = byPath.get(car.seg.path);
        if (!l) byPath.set(car.seg.path, (l = []));
        l.push(car);
      }
      const obstacles = vs.obstacles();
      for (const car of cars) obstacles.push({ x: car.x, z: car.z, r: car.spec.L * 0.45, v: car.v, car });
      // [perf] in play a handful of new physics proxies a frame (a teleport would make one for every
      // car within R_PHYS in its first frame); the rest follow over the next frames
      let bodyLeft = rt ? 4 : Infinity;
      for (const car of cars) {
        laneChange(car, dt, byPath);
        think(car, dt, byPath, obstacles);
        if (car.lcD > 0 && car.lcU < 0.6) car.indicator = car.lcSide;
        place(car, dt);
        lights(car);
        if (car.outWhy) car.fadeIn = Math.min(1, car.fadeIn + dt);
        else if (car.fadeIn > 0) car.fadeIn = Math.max(0, car.fadeIn - dt);
        // wheel visuals
        car.wheelSpin = (car.wheelSpin || 0) + (car.v / car.spec.wheelR) * dt;
        car.setWheels(car.wheelSpin, car.steerVis);
        // physics proxy near the player
        const pv = vs.current || ctx.player?.position;
        const dp = pv ? Math.hypot(car.x - pv.x, car.z - pv.z) : 1e9;
        if (dp < R_PHYS && !car.body && bodyLeft-- > 0) {
          car.body = new VehicleBody(ctx, car.def, { x: car.x, y: car.y, z: car.z, heading: car.yaw }, 'kinematic');
          car.body.teleport(car.x, car.y, car.z, car.yaw);
          car.body.body.setRotation(car.quat, true);
          vs.registerBody(car);
        } else if (dp > R_PHYS + 25 && car.body) {
          vs.unregisterBody(car);
          car.body.dispose();
          car.body = null;
        }
      }
    },
    dispose() {
      api.clear();
    },
  };
  // [perf] capture: a view is self-contained. Clear the street, drop the pooled records, and restart
  // the RNG, spawn counter (per-car RNG, plates, shader seed) and lamp clock from the view's own seed;
  // the next update repopulates around the view in the fixed steps of advance(). So a capture depends
  // on the view (and the shared engine clock: signal phases), not on the views shot before it.
  if (CAPTURE) ctx.events?.on?.('view:applied', (v) => {
    api.clear();
    pool.clear();
    queueTail.clear();
    recentPaint.length = 0;
    rng.next = mulberry32(hashString(`traffic:${JSON.stringify(v.camera?.pos || v.player || v.vehicle || 'none')}`));
    uid = 1;
    time = 0;
    farTimer = 0;
    lastFocus = null;
  });
  return api;
}
