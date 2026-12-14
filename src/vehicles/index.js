import * as THREE from 'three';
import { TYPES, TYPE_IDS } from './specs.js';
import { buildModel } from './models.js';
import { createVehicleMaterials, createVehicleEnv } from './materials.js';
import { Fleet } from './fleet.js';
import { LaneNet } from './lanes.js';
import { VehicleBody } from './dynamics.js';
import { createParked } from './parked.js';
import { createTraffic } from './traffic.js';
import { createEffects } from './effects.js';
import { clamp, lerp, wrapAngle } from './curves.js';
import { plateCode, PLATE_CODES } from './textures.js';

// the player's own car: a fixed code from the top of the plate range, which the per-car counter never
// reaches, so it is stable between sessions / views and never shared with traffic or parked cars
const PLAYER_PLATE = plateCode(PLATE_CODES - 4712);

// Vehicles: procedural models + instanced fleet renderer, player driving (enter/exit, chase camera,
// effects, audio events), parked cars and AI traffic.
//
// Public contract:
//   ctx.vehicles.spawnPlayerVehicle({ x, z, heading, model })  -> car
//   ctx.vehicles.exitPlayerVehicle(instant)
//   ctx.vehicles.current          player's car or null; .speedMph, .speed (m/s), .type, .gear, .rpm
//   ctx.vehicles.models           type id -> { spec, dims, ... }
//   ctx.vehicles.enterNearest()   enter the closest car (same as pressing F/Enter on foot)
//   ctx.traffic                   { count, cars, signalState(node, heading, edgeId), setDensity(n) }
// Events: vehicle:enter(car), vehicle:exit(car), vehicle:engine({rpm, throttle, speed, speedMph, model, gear, load}),
//         vehicle:collision({vehicle, intensity, speed, point, other}), vehicle:horn({vehicle, position, source}),
//         vehicle:skid({vehicle, intensity})

const _v = new THREE.Vector3(), _v2 = new THREE.Vector3(), _q = new THREE.Quaternion(), _s1 = new THREE.Vector3(1, 1, 1);
const _frustum = new THREE.Frustum(), _pm = new THREE.Matrix4(), _sphere = new THREE.Sphere();
const _vis = [], _near = [];
const _spk = {};
const smooth01 = (x) => (x <= 0 ? 0 : x >= 1 ? 1 : x * x * (3 - 2 * x));
// candy red: a bright base with a light flake so the colour (not the reflection) carries it in daylight
const HERO_PAINT = [0.47, 0.028, 0.034, 0.3];

export function createVehicles(ctx) {
  const t0 = performance.now();
  const q = ctx.quality.settings;
  const models = {};
  const liveryK = q.name === 'high' || q.name === 'ultra' ? 2 : 1;
  for (const id of TYPE_IDS) models[id] = buildModel(id, TYPES[id], 1, liveryK);
  // high tiers: a finer body loft (round noses, fender crowns and roof edges with no facets) for the
  // hero cars only, the player's and the nearest two in view; the rest of the near street keeps the
  // standard full-detail body
  const heroModels = {};
  if (liveryK > 1) for (const id of TYPE_IDS) if (TYPES[id].kind === 'car') heroModels[id] = buildModel(id, TYPES[id], 2, liveryK, true);
  const buildMs = performance.now() - t0;

  const mats = createVehicleMaterials(ctx);
  const capScale = clamp((q.trafficCount ?? 30) / 50, 0.4, 1.5);
  const fleet = new Fleet(ctx, mats, models, { capLod0: Math.round(40 * capScale) + 6, capLod1: Math.round(110 * capScale) + 10, heroModels });
  const env = createVehicleEnv(ctx, mats);
  for (const m of mats.paintMaterials) mats.envTargets.push(m);
  env.update(true);
  const fx = createEffects(ctx);
  const net = new LaneNet(ctx.world);

  const cars = new Set();
  const colliderMap = new Map();
  let seed = 1;
  let plateN = 0;
  let probeKey = null, probeLast = null;

  let parkedRef = null;
  const vs = {
    /** A licence plate code no live car shares (textures.js plateCode). */
    nextPlate: () => plateCode(plateN++),
    models,
    net,
    current: null,
    cars,
    // a type with several liveries (box trucks): the one least seen among that type nearby (closer
    // ones count more), so two trucks in one street never carry the same livery
    pickLivery(type, x, z, self = null, list = cars) {
      const n = TYPES[type].liveries?.length || 0;
      if (n < 2) return 0;
      // a livery already on a truck within sight (~170 m) is out while another one is free; among the
      // rest the least seen further out wins
      const w = new Array(n).fill(0), seen = new Array(n).fill(false);
      const add = (c) => {
        if (c === self || c.type !== type) return;
        const d = Math.hypot(c.x - x, c.z - z);
        const lv = (c.livery | 0) % n;
        if (d < 170) seen[lv] = true;
        if (d < 320) w[lv] += 1 / (1 + d / 40);
      };
      for (const c of list) add(c);
      // live traffic picks also see the kerb's trucks that have not been filled yet
      // ([perf] every kerb slot in the city: the box test first, as add() ignores anything past 320 m)
      if (list === cars && parkedRef) for (const s of parkedRef.slots) if (Math.abs(s.x - x) < 320 && Math.abs(s.z - z) < 320 && !s.car && !s.gone && s.livery != null && TYPES[s.type].liveries) add(s);
      const s0 = Math.abs(Math.floor(x * 0.37 + z * 0.61)) % n;
      let best = -1;
      for (let k = 0; k < n; k++) {
        const i = (s0 + k) % n;
        if (!seen[i] && (best < 0 || w[i] < w[best] - 1e-6)) best = i;
      }
      if (best < 0) {
        best = s0;
        for (let k = 1; k < n; k++) if (w[(s0 + k) % n] < w[best] - 1e-6) best = (s0 + k) % n;
      }
      return best;
    },
    makeCar(type, opts = {}) {
      const model = models[type];
      const pos = new THREE.Vector3(), vel = new THREE.Vector3();
      const car = {
        id: seed,
        type,
        /** model id string (what audio / gameplay expect); the geometry definition is `def` */
        model: type,
        def: model,
        spec: model.spec,
        get position() {
          return pos.set(car.x, car.y, car.z);
        },
        get heading() {
          return car.yaw;
        },
        get velocity() {
          if (car.body && car.body.mode !== 'kinematic') {
            const v = car.body.body.linvel();
            return vel.set(v.x, v.y, v.z);
          }
          const sp = car.v ?? car.speed ?? 0;
          return vel.set(-Math.sin(car.yaw) * sp, 0, -Math.cos(car.yaw) * sp);
        },
        paint: opts.paint ? [...opts.paint] : [0.7, 0.7, 0.72, 0.4],
        misc: [opts.plate ?? vs.nextPlate(), opts.dirt ?? 0, 0, seed++ % 1000],
        livery: opts.livery | 0,
        light: [0, 0, 0, 0],
        matrix: new THREE.Matrix4(),
        quat: new THREE.Quaternion(),
        x: 0, y: 0, z: 0, yaw: 0, groundY: 0,
        wheelState: model.wheels.map((w) => ({ y: w.y, steer: 0, spin: 0 })),
        body: null,
        role: 'loose',
        speed: 0,
        speedMph: 0,
        gear: 1,
        rpm: 0,
        setWheels(spin, steer) {
          for (let i = 0; i < model.wheels.length; i++) {
            const ws = car.wheelState[i];
            ws.spin = spin;
            ws.steer = model.wheels[i].steer ? steer : 0;
            ws.y = model.wheels[i].y;
          }
        },
        updateMatrixFromPose() {
          car.quat.setFromAxisAngle(_v.set(0, 1, 0), car.yaw);
          car.matrix.compose(_v.set(car.x, car.y, car.z), car.quat, _s1);
        },
      };
      cars.add(car);
      return car;
    },
    releaseCar(car) {
      cars.delete(car);
      if (car.body) {
        vs.unregisterBody(car);
        car.body.dispose();
        car.body = null;
      }
    },
    registerBody(car) {
      if (!car.body) return;
      for (const c of [...car.body.colliders, ...car.body.wheelColliders]) colliderMap.set(c.handle, car);
    },
    unregisterBody(car) {
      if (!car.body) return;
      for (const c of [...car.body.colliders, ...car.body.wheelColliders]) colliderMap.delete(c.handle);
    },
    parkedNear: (x, z, r) => parked.near(x, z, r),
    /** Could the camera see a car at (x, z)? (frustum with margin, inside the car draw distance) */
    visibleAt(x, z, L = 5) {
      const cam = ctx.engine.camera;
      const d = Math.hypot(x - cam.position.x, z - cam.position.z);
      if (d > Math.min(q.drawDistance ?? 800, 420) + L) return false;
      cam.updateMatrixWorld();
      _pm.multiplyMatrices(cam.projectionMatrix, cam.matrixWorldInverse);
      _frustum.setFromProjectionMatrix(_pm);
      _sphere.center.set(x, 1, z);
      _sphere.radius = L * 0.6 + 4;
      return _frustum.intersectsSphere(_sphere);
    },
    /** Obstacles for traffic: player (on foot or driving), loose/wrecked cars, pedestrians near traffic. */
    obstacles() {
      const out = [];
      const pv = vs.current;
      if (pv) out.push({ x: pv.x, z: pv.z, r: pv.spec.L * 0.45, v: Math.max(0, pv.speed), car: pv, player: true });
      else if (ctx.player?.active) out.push({ x: ctx.player.position.x, z: ctx.player.position.z, r: 0.5, v: 0, player: true });
      for (const c of cars) if (c.role === 'loose' || c.role === 'wreck') out.push({ x: c.x, z: c.z, r: c.spec.L * 0.45, v: 0, car: c });
      const peds = ctx.peds;
      if (peds && typeof peds.nearby === 'function') {
        for (const p of peds.nearby(ctx.focus || ctx.engine.camera.position, 120) || []) {
          const pp = p.position || p;
          out.push({ x: pp.x, z: pp.z, r: 0.45, v: 0 });
        }
      }
      return out;
    },
  };

  /** Switch a car's body mode keeping the collider -> car map in sync (wheel colliders come and go). */
  function setMode(car, mode) {
    vs.unregisterBody(car);
    car.body.setMode(mode);
    vs.registerBody(car);
  }

  const parked = createParked(ctx, vs);
  parkedRef = parked;
  const traffic = createTraffic(ctx, vs);

  // ----------------------------------------------------------------------------------------
  // player driving
  const camTarget = {
    heading: 0,
    rigidBody: null,
    cameraProfile: { distance: 6.2, height: 2.0, lookHeight: 1.15, fov: 60, lag: 14, autoAlign: true, alignRate: 3.0 },
    getCameraTarget(out) {
      const c = vs.current;
      return c ? out.set(c.x, c.y, c.z) : out.set(0, 0, 0);
    },
  };
  function profileFor(car) {
    const L = car.spec.L, H = car.def.dims.H;
    const big = car.spec.kind !== 'car';
    camTarget.cameraProfile = {
      distance: big ? L * 0.95 + 2.5 : 3.9 + L * 0.46,
      height: big ? H * 0.95 + 0.7 : 1.62,
      lookHeight: big ? H * 0.7 : 1.22,
      fov: 60,
      lag: 14,
      autoAlign: true,
      alignRate: 3.2,
    };
  }

  let headSpot = null;
  function ensureHeadSpot() {
    if (headSpot) return headSpot;
    headSpot = new THREE.SpotLight(0xfff0dd, 0, 70, 0.55, 0.55, 1.4);
    headSpot.castShadow = false;
    ctx.engine.scene.add(headSpot, headSpot.target);
    return headSpot;
  }
  ensureHeadSpot();

  function becomePlayer(car) {
    if (!car.body) {
      car.body = new VehicleBody(ctx, car.def, { x: car.x, y: car.y, z: car.z, heading: car.yaw }, 'drive');
      vs.registerBody(car);
    } else setMode(car, 'drive');
    car.body.body.wakeUp();
    car.role = 'player';
    car.light[3] = 0;
    vs.current = car;
    camTarget.rigidBody = car.body.body;
    camTarget.heading = car.yaw;
    profileFor(car);
    ctx.player?.setActive?.(false);
    if (ctx.cameraRig) ctx.cameraRig.follow(camTarget);
    ctx.events.emit('vehicle:enter', car);
  }

  function spawnPlayerVehicle({ x, z, heading = 0, model = 'sedan', paint, speed = 0 } = {}) {
    if (vs.current) exitPlayerVehicle(true);
    const type = TYPES[model] ? model : 'sedan';
    const spec = TYPES[type];
    if (speed > 0) {
      // a rolling start has to be in a lane: snap to the nearest lane centre running the same way
      // (gp_drive's pose sat 3 m right of the kerb lane, in the parking lane, and hit a planter)
      const ln = net.nearest(x, z, 4.5, heading);
      if (ln) {
        net.sample(ln.lane, ln.s, _spk);
        x = _spk.x;
        z = _spk.z;
        const lh = Math.atan2(-_spk.tx, -_spk.tz);
        if (Math.abs(wrapAngle(lh - heading)) < 0.35) heading = lh;
      }
    }
    // no traffic car inside the spawn, nor (rolling start) in the first seconds of its path
    traffic.clearAround(x, z, heading, spec.L, speed * 2.5);
    const car = vs.makeCar(type, { paint: paint || (type === 'sedan' ? HERO_PAINT : [...spec.colors[0], spec.metallic]), plate: vs.playerPlate ?? PLAYER_PLATE, dirt: 0.06 });
    // the player's car is kept fresh: no aged / hazed clear coat (the paint ages per seed)
    car.misc[3] = 0;
    car.spawned = true;
    car.x = x;
    car.z = z;
    car.y = ctx.world?.groundHeight ? ctx.world.groundHeight(x, z) : 0;
    car.yaw = heading;
    car.updateMatrixFromPose();
    car.body = new VehicleBody(ctx, car.def, { x, y: car.y, z, heading }, 'drive');
    vs.registerBody(car);
    // clear anything parked on top of the spawn
    for (const c of [...parked.live]) if (Math.hypot(c.x - x, c.z - z) < car.spec.L + 2) {
      parked.release(c);
      vs.releaseCar(c);
    }
    becomePlayer(car);
    if (speed > 0) {
      // rolling start (views / missions): body velocity, wheel spin and a cruise hold
      // (through setVelocity: a bare setLinvel read as a 12 m/s impact on the first step, which shook
      // the camera, threw sparks and sent the crowd running at every rolling-start view)
      car.body.setVelocity(-Math.sin(heading) * speed, 0, -Math.cos(heading) * speed);
      for (const w of car.body.wheels) w.spinVel = speed / (w.def?.r || 0.33);
      car.speed = speed;
      car.cruise = speed;
    }
    if (ctx.player) {
      ctx.player.position?.set(x, car.y, z);
    }
    if (ctx.cameraRig) {
      ctx.cameraRig.yaw = heading;
      ctx.cameraRig.pitch = 0.04;
      ctx.cameraRig.snap();
    }
    return car;
  }

  function exitPlayerVehicle(instant = false) {
    const car = vs.current;
    if (!car) return;
    vs.current = null;
    camTarget.rigidBody = null;
    // find a free spot by the driver's door
    const right = _v.set(1, 0, 0).applyAxisAngle(_v2.set(0, 1, 0), car.yaw);
    const fwd = new THREE.Vector3(0, 0, -1).applyAxisAngle(_v2, car.yaw);
    const W = car.def.dims.W, L = car.spec.L;
    const cands = [[-1, 0.25], [1, 0.25], [-1, -0.8], [1, -0.8], [0, -1]];
    let px = car.x - right.x * (W / 2 + 0.7), pz = car.z - right.z * (W / 2 + 0.7);
    const { RAPIER, world } = ctx.physics;
    const ball = new RAPIER.Ball(0.35);
    for (const [sx, fz] of cands) {
      const ox = sx ? sx * (W / 2 + 0.7) : 0, oz = sx ? fz : -(L / 2 + 0.8);
      const x = car.x + right.x * ox + fwd.x * oz, z = car.z + right.z * ox + fwd.z * oz;
      const hit = world.intersectionWithShape({ x, y: 1.0, z }, { x: 0, y: 0, z: 0, w: 1 }, ball, undefined, undefined, undefined, car.body?.body);
      if (!hit && (!ctx.world?.isWater || !ctx.world.isWater(x, z))) {
        px = x;
        pz = z;
        break;
      }
    }
    if (car.spawned && instant) {
      vs.releaseCar(car);
    } else {
      car.role = 'loose';
      if (car.body) setMode(car, 'parked');
      car.light[0] = car.light[1] = car.light[2] = 0;
      car.light[3] = 16;
    }
    if (headSpot) headSpot.intensity = 0;
    if (ctx.cameraRig) ctx.cameraRig.fovKick = 0;
    if (ctx.player) {
      ctx.player.setActive?.(true);
      if (!instant) ctx.player.teleport?.(px, pz, car.yaw);
      if (ctx.cameraRig) ctx.cameraRig.follow(ctx.player);
    }
    ctx.events.emit('vehicle:exit', car);
  }

  function nearestEnterable(pos, maxD = 2.2) {
    let best = null, bd = maxD;
    for (const c of cars) {
      if (c === vs.current || c.role === 'wreck' && c.body?.isFlipped()) continue;
      const dx = pos.x - c.x, dz = pos.z - c.z;
      if (dx * dx + dz * dz > 100) continue;
      const cs = Math.cos(-c.yaw), sn = Math.sin(-c.yaw);
      const lx = dx * cs + dz * sn, lz = -dx * sn + dz * cs;
      const ex = Math.max(0, Math.abs(lx) - c.def.dims.W / 2), ez = Math.max(0, Math.abs(lz) - c.spec.L / 2);
      const d = Math.hypot(ex, ez);
      if (d < bd && (c.role !== 'traffic' || c.v < 6)) {
        bd = d;
        best = c;
      }
    }
    return best;
  }

  let entering = null;
  async function enterVehicle(car) {
    if (entering || !car) return;
    entering = car;
    if (car.role === 'traffic') {
      traffic.release(car);
      if (car.body) setMode(car, 'drive');
    } else if (car.role === 'parked') parked.release(car);
    car.role = 'entering';
    try {
      const pa = ctx.player?.playAction;
      if (typeof pa === 'function') {
        const r = pa.call(ctx.player, 'enterVehicle', { vehicle: car, door: { x: car.x, z: car.z } });
        if (r && typeof r.then === 'function') await Promise.race([r, new Promise((res) => setTimeout(res, 2500))]);
      }
    } catch (e) {
      console.warn('[vehicles] enterVehicle action failed', e);
    }
    becomePlayer(car);
    entering = null;
  }

  // ----------------------------------------------------------------------------------------
  let flipTimer = 0;
  let hornDown = false;
  let lastImpactT = 0;
  let simTime = 0;

  function controls() {
    const inp = ctx.input;
    const c = ctx.ui?.modalOpen || !inp
      ? { throttle: 0, brake: 0, steer: 0, handbrake: false }
      : { throttle: inp.throttle(), brake: inp.brake(), steer: inp.axis('moveX'), handbrake: inp.down('handbrake') };
    // cruise from a spawn with an initial speed: hold it until the player touches the controls
    const car = vs.current;
    if (car && car.cruise) {
      if (c.throttle > 0.05 || c.brake > 0.05 || Math.abs(c.steer) > 0.05 || c.handbrake) car.cruise = 0;
      else {
        const err = car.cruise - (car.speed || 0);
        c.throttle = clamp(0.3 + err * 0.6, 0, 1);
        c.brake = err < -1.5 ? 0.3 : 0;
      }
    }
    return c;
  }

  function syncFromBody(car) {
    const b = car.body;
    car.yaw = b.pose(car.matrix);
    const t = b.body.translation();
    car.x = t.x;
    car.y = t.y;
    car.z = t.z;
    const r = b.body.rotation();
    car.quat.set(r.x, r.y, r.z, r.w);
    if (b.mode === 'drive') {
      let gy = 0, n = 0;
      for (const w of b.wheels) if (w.contact) {
        gy += w.point.y;
        n++;
      }
      car.groundY = n ? gy / n : car.groundY;
      for (let i = 0; i < b.wheelState.length; i++) {
        const s = b.wheelState[i], d = car.wheelState[i];
        d.y = s.y;
        d.steer = s.steer;
        d.spin = s.spin;
      }
    } else car.groundY = ctx.world?.groundHeight ? ctx.world.groundHeight(t.x, t.z) : 0;
  }

  // [perf] render interpolation for the player's car: the body moves in 60 Hz steps, frames come
  // at any rate, so frames with 0 or 2 steps made the car (and the chase camera) judder. Render
  // lerp(previous step, latest step, engine.alpha) instead.
  const interp = { car: null, p: new THREE.Vector3(), c: new THREE.Vector3(), pq: new THREE.Quaternion(), cq: new THREE.Quaternion() };
  function recordStep() {
    const car = vs.current;
    if (!car || !car.body || car.body.mode !== 'drive') {
      interp.car = null;
      return;
    }
    const t = car.body.body.translation(), r = car.body.body.rotation();
    if (interp.car !== car || Math.abs(t.x - interp.c.x) + Math.abs(t.z - interp.c.z) > 6) {
      interp.car = car;
      interp.c.set(t.x, t.y, t.z);
      interp.cq.set(r.x, r.y, r.z, r.w);
    }
    interp.p.copy(interp.c);
    interp.pq.copy(interp.cq);
    interp.c.set(t.x, t.y, t.z);
    interp.cq.set(r.x, r.y, r.z, r.w);
  }
  function applyInterp(car) {
    if (interp.car !== car) return;
    const a = Math.max(0, Math.min(1, ctx.engine.alpha ?? 1));
    if (a >= 0.999) return;
    _v.lerpVectors(interp.p, interp.c, a);
    car.x = _v.x;
    car.y = _v.y;
    car.z = _v.z;
    car.quat.slerpQuaternions(interp.pq, interp.cq, a);
    car.matrix.compose(_v, car.quat, _s1);
    _v2.set(0, 0, -1).applyQuaternion(car.quat);
    car.yaw = Math.atan2(-_v2.x, -_v2.z);
  }

  const system = {
    name: 'vehicles',
    postPhysics: recordStep,
    fixedUpdate(dt) {
      simTime += dt;
      const car = vs.current;
      if (car && car.body && car.body.mode === 'drive') {
        car.body.stepDrive(dt, controls());
        const b = car.body;
        car.speed = b.speed;
        car.gear = b.gear;
        car.rpm = b.rpm;
        if (b.impact > 0) lastImpactT = Math.max(lastImpactT, b.impact);
      }
      traffic.fixedUpdate(dt);
    },
    update(dt) {
      const inp = ctx.input;
      const car = vs.current;
      parked.update(dt);
      traffic.update(dt);
      // passive bodies (parked/loose/wreck) report their pose
      for (const c of cars) if (c.body && c.body.mode === 'parked' && !c.body.body.isSleeping()) syncFromBody(c);
      if (car) {
        syncFromBody(car);
        applyInterp(car);
        const b = car.body;
        car.speedMph = Math.abs(car.speed) * 2.23694;
        // camera heading: blend toward the travel direction when sliding forward
        const lv = b.body.linvel();
        const sp = Math.hypot(lv.x, lv.z);
        let h = car.yaw;
        if (sp > 4 && car.speed > 2) {
          const vh = Math.atan2(-lv.x, -lv.z);
          h = car.yaw + wrapAngle(vh - car.yaw) * 0.45;
        }
        camTarget.heading = h;
        if (ctx.cameraRig) {
          ctx.cameraRig.fovKick = clamp((Math.abs(car.speed) - 8) / 34, 0, 1) * 13 + clamp(b.burnout, 0, 1) * 2;
          if (lastImpactT > 0) {
            ctx.cameraRig.shake = Math.min(0.55, (ctx.cameraRig.shake || 0) + lastImpactT * 0.035);
          }
        }
        if (ctx.player?.position) ctx.player.position.set(car.x, car.y, car.z);
        // collisions -> events, sparks, ram traffic
        if (lastImpactT > 0) {
          let other = 'static';
          let point = null;
          const { world } = ctx.physics;
          for (const col of b.colliders) {
            world.contactPairsWith(col, (o) => {
              const oc = colliderMap.get(o.handle);
              if (oc && oc !== car) {
                other = 'vehicle';
                if (oc.role === 'traffic') wreck(oc, car);
              } else if (!oc && ctx.transit?.isTramBody?.(o.parent())) other = 'tram';
              else if (!oc && other === 'static') other = (o.collisionGroups() >>> 16) & 2 ? 'prop' : 'static';
              world.contactPair(col, o, (m) => {
                if (!point && m.numSolverContacts() > 0) point = m.solverContactPoint(0);
              });
            });
          }
          const pt = point ? new THREE.Vector3(point.x, point.y, point.z) : new THREE.Vector3(car.x, car.y + 0.5, car.z);
          ctx.events.emit('vehicle:collision', { vehicle: car, intensity: lastImpactT, speed: lastImpactT, impulse: lastImpactT * 2, vehicleSpeed: Math.abs(car.speed), mass: car.spec.phys.mass, point: pt, position: pt, other });
          if (lastImpactT > 3 && (other === 'static' || other === 'vehicle' || other === 'tram')) {
            const nx = pt.x - car.x, nz = pt.z - car.z;
            const l = Math.hypot(nx, nz) || 1;
            fx.sparks(pt.x, Math.max(0.3, pt.y), pt.z, nx / l, nz / l, Math.abs(car.speed), Math.min(24, 6 + lastImpactT * 2));
          }
          ctx.peds?.scare?.(pt, 8);
          lastImpactT = 0;
        }
        // continuous scrape sparks: sliding along a wall
        if (Math.abs(car.speed) > 6 && simTime % 0.1 < dt) {
          const { world } = ctx.physics;
          for (const col of b.colliders) {
            world.contactPairsWith(col, (o) => {
              if (colliderMap.get(o.handle)) return;
              world.contactPair(col, o, (m) => {
                if (m.numSolverContacts() > 0) {
                  const p = m.solverContactPoint(0);
                  if (p.y > 0.15) fx.sparks(p.x, p.y, p.z, -Math.sin(car.yaw) * 0.3, -Math.cos(car.yaw) * 0.3, Math.abs(car.speed), 4);
                }
              });
            });
          }
        }
        // tyre smoke + skid marks
        const W = car.def.wheels;
        let skidI = 0;
        for (let i = 0; i < W.length; i++) {
          const wh = b.wheels[i];
          const slip = wh.contact ? Math.max(wh.slipLat - 2.2, wh.slipLong - 1.5, 0) : 0;
          const key = `p${i}`;
          if (slip > 0.3 && wh.contact) {
            const cx = wh.point.x, cz = wh.point.z;
            const side = _v.set(1, 0, 0).applyAxisAngle(_v2.set(0, 1, 0), car.yaw + (wh.steer || 0));
            fx.skid(key, cx, wh.point.y, cz, side.x, side.z, W[i].w * 0.85, clamp(0.25 + slip * 0.08, 0.25, 0.75));
            const n = clamp(slip / 6, 0, 1);
            if (Math.random() < n * dt * 60 * 0.5) fx.smoke(cx, wh.point.y, cz, lv.x, lv.z, n);
            skidI = Math.max(skidI, slip);
          } else fx.endSkid(key);
        }
        if (skidI > 0.3) ctx.events.emit('vehicle:skid', { vehicle: car, intensity: clamp(skidI / 8, 0, 1), slip: clamp(skidI / 8, 0, 1), speed: Math.abs(car.speed) });
        else ctx.events.emit('vehicle:skid', { vehicle: car, intensity: 0, slip: 0, speed: Math.abs(car.speed) });
        // input actions
        if (inp && !ctx.ui?.modalOpen) {
          if (inp.pressed('interact') && Math.abs(car.speed) < 7) exitPlayerVehicle(false);
          if (inp.pressed('reset')) b.upright();
          const hd = inp.down('horn');
          if (hd && !hornDown) {
            ctx.events.emit('vehicle:horn', { vehicle: car, position: new THREE.Vector3(car.x, car.y + 1, car.z), source: 'player' });
            ctx.peds?.scare?.(new THREE.Vector3(car.x, 0, car.z), 14);
            ctx.audio?.play?.('horn', { position: new THREE.Vector3(car.x, car.y + 1, car.z) });
          }
          hornDown = hd;
        }
        if (vs.current && b.isFlipped() && Math.abs(car.speed) < 2) {
          flipTimer += dt;
          if (flipTimer > 2.5) {
            b.upright();
            flipTimer = 0;
          }
        } else flipTimer = 0;
        // lamps
        if (vs.current) {
          const night = ctx.sky ? ctx.sky.nightFactor : 0;
          const head = (ctx.sky ? ctx.sky.sunElevation < 7 : false) || (ctx.weather?.wetness || 0) > 0.6 ? 1 : 0;
          const brakeLit = b.braking > 0.05 || (Math.abs(car.speed) < 0.3 && (b.throttleApplied < 0.05)) ? 1 : 0;
          car.light[0] = head;
          car.beamK = 1 - 0.7 * night; // the real headlight spot takes over at night
          car.light[1] = brakeLit;
          car.light[2] = 0;
          // auto lamps: the tail lamps run with the daytime lights whenever the headlamps are off
          car.light[3] = (b.reversing && car.speed < 0.5 ? 1 : 0) | (car.type === 'taxi' ? 8 : 0) | (head ? 0 : 64);
          if (car.type === 'police' && inp?.down('horn')) car.light[3] |= (simTime * 3) % 1 < 0.5 ? 2 : 4;
          const hs = headSpot;
          hs.intensity = head ? 2600 * night : 0;
          const fwd = _v.set(0, 0, -1).applyQuaternion(car.quat);
          hs.position.set(car.x + fwd.x * (car.spec.L / 2 - 0.2), car.y + 0.75, car.z + fwd.z * (car.spec.L / 2 - 0.2));
          hs.target.position.set(car.x + fwd.x * 22, car.y - 0.5, car.z + fwd.z * 22);
          hs.target.updateMatrixWorld();
          ctx.events.emit('vehicle:engine', { vehicle: car, rpm: car.rpm, throttle: b.throttleApplied, speed: Math.abs(car.speed), speedMph: car.speedMph, model: car.type, gear: car.gear, load: b.throttleApplied, inWater: b.inWater, burnout: b.burnout });
        }
      } else if (inp && !ctx.ui?.modalOpen && ctx.player?.active && inp.pressed('interact')) {
        const c = nearestEnterable(ctx.player.position);
        if (c) enterVehicle(c);
      }
      // loose cars far away are cleaned up
      const f = ctx.focus || ctx.engine.camera.position;
      for (const c of [...cars]) {
        if ((c.role === 'loose' || c.role === 'wreck') && Math.hypot(c.x - f.x, c.z - f.z) > 320) vs.releaseCar(c);
      }
      fx.update(dt);
      // local reflection probe on the subject: a scripted view's subject (a close target, or a point
      // ~20 m down the street), else the player's car, else the camera. Captured above the roof line
      // (~2.5 m) so the street ring reads as facades and the horizon rather than a bumper-height wall
      {
        const ov = ctx.cameraOverride;
        const gh = ctx.world?.groundHeight;
        let p;
        if (ov && ov.pos) {
          const t = ov.target || ov.pos, dx = t[0] - ov.pos[0], dz = t[2] - ov.pos[2], d = Math.hypot(dx, dz) || 1, s = Math.min(d, 20);
          const x = ov.pos[0] + (dx / d) * s, z = ov.pos[2] + (dz / d) * s;
          p = { x, y: (gh ? gh(x, z) : 0) + 2.5, z };
        } else if (car) p = { x: car.x, y: (car.groundY ?? car.y ?? 0) + 2.5, z: car.z };
        else {
          const cp = ctx.engine.camera.position;
          p = { x: cp.x, y: (gh ? gh(cp.x, cp.z) : 0) + 2.5, z: cp.z };
        }
        const key = ov && ov.pos ? ov.pos.join(',') + (ov.target ? '>' + ov.target.join(',') : '') : '';
        const cut = key !== probeKey || !probeLast || Math.hypot(p.x - probeLast.x, p.z - probeLast.z) > 60;
        probeKey = key;
        probeLast = p;
        env.local(p, dt, cut, fleet.group);
      }
      env.update(false);
    },
    lateUpdate() {
      // pack all visible cars into the instanced fleet (after the camera has moved)
      const cam = ctx.engine.camera;
      cam.updateMatrixWorld();
      _pm.multiplyMatrices(cam.projectionMatrix, cam.matrixWorldInverse);
      _frustum.setFromProjectionMatrix(_pm);
      const lod0D = q.name === 'low' ? 20 : q.name === 'medium' ? 32 : 44;
      // full detail for the nearest few cars only (the player's always): a jam filling the near street
      // would otherwise put ~20 full-detail cars (~45k tris each with wheels) in a single frame
      const lod0N = q.name === 'low' ? 4 : q.name === 'medium' ? 6 : 8;
      const lod2D = q.name === 'low' ? 50 : q.name === 'medium' ? 65 : 80;
      const vis = _vis;
      vis.length = 0;
      const maxD = Math.min(q.drawDistance ?? 800, 420);
      fleet.begin();
      const cx = cam.position.x, cz = cam.position.z;
      const fadeFar0 = maxD - 45;
      for (const c of cars) {
        if (c.body && c.body.mode === 'kinematic') {
          // pose already set by traffic
        } else if (c.body && (c.body.mode === 'drive')) {
          // synced in update
        } else if (!c.body) c.updateMatrixFromPose && c.role !== 'traffic' && c.updateMatrixFromPose();
        const d = Math.hypot(c.x - cx, c.z - cz);
        if (d > maxD) continue;
        _sphere.center.set(c.x, c.y + 1, c.z);
        _sphere.radius = c.spec.L * 0.55 + 6;
        if (!_frustum.intersectsSphere(_sphere)) continue;
        // rank key with hysteresis: a car already at full detail keeps it until another is 4 m closer
        c._d = d - (c.lod === 0 ? 4 : 0);
        // full-detail slots go to cars in (or just at the edge of) the view, not to cars beside or behind
        // the camera that the wide culling sphere above lets through
        _sphere.radius = c.spec.L * 0.55 + 1.5;
        c._inV = _frustum.intersectsSphere(_sphere);
        c.lod = d > lod2D ? 2 : 1;
        // dithered dissolve at the edge of the car draw distance (and the parked-car range), so cars
        // never pop in or out of existence at a range boundary
        let fade = d > fadeFar0 ? smooth01((d - fadeFar0) / 45) : 0;
        if (c.fadeNear) fade = Math.max(fade, smooth01((d - c.fadeNear * 0.8) / (c.fadeNear * 0.2)));
        if (c.fadeIn > 0) fade = Math.max(fade, smooth01(c.fadeIn));
        c.misc[2] = fade;
        if (fade > 0.995) continue;
        vis.push(c);
      }
      _near.length = 0;
      for (const c of vis) if (c._d < lod0D && (c._inV || c === vs.current)) _near.push(c);
      _near.sort((a, b) => a._d - b._d);
      let k0 = 0;
      for (const c of _near) if (c === vs.current || k0++ < lod0N) c.lod = 0;
      if (vs.current) vs.current.lod = 0;
      // hero bodies: the player's car and the two nearest full-detail cars (a held hero keeps it until
      // another car is 3 m closer)
      for (const c of vis) c._hk = c.lod === 0 && c !== vs.current ? c._d - (c.hero ? 3 : 0) : Infinity;
      _near.sort((a, b) => a._hk - b._hk);
      let kh = 0;
      for (const c of vis) c.hero = false;
      for (const c of _near) if (c._hk < Infinity && kh++ < 2) c.hero = true;
      if (vs.current) vs.current.hero = true;
      for (const c of vis) {
        c.wheelLo = c !== vs.current && c._d > 17;
        fleet.draw(c);
      }
      fleet.end();
    },
    dispose() {
      traffic.dispose();
      parked.clear();
      fleet.dispose();
      fx.dispose();
      env.dispose();
    },
  };

  function wreck(oc, by) {
    traffic.release(oc);
    oc.role = 'wreck';
    oc.light[2] = 3; // hazards
    oc.light[1] = 0;
    oc.hazard = true;
    if (oc.body) {
      const vx = -Math.sin(oc.yaw) * oc.v, vz = -Math.cos(oc.yaw) * oc.v;
      setMode(oc, 'parked');
      oc.body.setVelocity(vx, 0, vz);
      vs.registerBody(oc);
    }
    ctx.events.emit('vehicle:horn', { vehicle: oc, position: new THREE.Vector3(oc.x, 1, oc.z), source: 'traffic' });
    void by;
  }

  const render = { name: 'vehicleRender', lateUpdate: system.lateUpdate };
  delete system.lateUpdate;

  // hazard blinkers for wrecks
  const hazardSys = {
    name: 'vehicleHazards',
    update() {
      const on = (simTime * 1.5) % 1 < 0.5;
      for (const c of cars) if (c.hazard) c.light[2] = on ? 3 : 0;
    },
  };

  const api = {
    get current() {
      return vs.current;
    },
    models,
    types: TYPE_IDS,
    cars,
    spawnPlayerVehicle,
    exitPlayerVehicle,
    enterNearest() {
      if (vs.current || !ctx.player) return null;
      const c = nearestEnterable(ctx.player.position, 3);
      if (c) enterVehicle(c);
      return c;
    },
    nearestEnterable: (pos, r) => nearestEnterable(pos, r),
    /** Spawn a stationary display car (used by views / missions). */
    spawnParked({ x, z, heading = 0, model = 'sedan', paint }) {
      const type = TYPES[model] ? model : 'sedan';
      const c = vs.makeCar(type, { paint: paint || [...TYPES[type].colors[0], TYPES[type].metallic] });
      c.x = x;
      c.z = z;
      c.y = ctx.world?.groundHeight ? ctx.world.groundHeight(x, z) : 0;
      c.yaw = heading;
      c.role = 'loose';
      c.light[3] = 16;
      c.updateMatrixFromPose();
      return c;
    },
    stats() {
      return { cars: cars.size, traffic: traffic.count, parked: parked.live.size, slots: parked.slots.length, lanes: net.lanes.length, buildMs: Math.round(buildMs), drawn: fleet.drawn };
    },
    fx,
    env,
    fleet,
    parked,
  };
  ctx.vehicles = api;
  ctx.traffic = traffic;
  return { system, render, hazardSys, traffic };
}
