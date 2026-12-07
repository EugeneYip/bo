import * as THREE from 'three';
import { RNG } from '../core/rng.js';
import { TYPES, TRAFFIC_MIX } from './specs.js';
import { signalState } from './lanes.js';
import { clamp, lerp, wrapAngle } from './curves.js';
import { VehicleBody } from './dynamics.js';

// Traffic AI on the lane network: pooled spawn/despawn around ctx.focus, IDM car following, curve
// speed limits, signals, yielding to cross traffic / the player / pedestrians, honking, indicators.
// Cars are kinematic bodies near the player (so they push and can be rammed) and pure visuals far
// away; a hard hit turns a car into a passive dynamic wreck.

const _p = { x: 0, y: 0, z: 0, tx: 0, tz: 0 }, _p2 = { x: 0, y: 0, z: 0, tx: 0, tz: 0 };
const _q = new THREE.Quaternion(), _e = new THREE.Euler(), _v = new THREE.Vector3(), _s = new THREE.Vector3(1, 1, 1);

export function createTraffic(ctx, vs) {
  const net = vs.net;
  const rng = new RNG('traffic-v1');
  const cars = [];
  const S = ctx.quality.settings;
  // instanced LOD1 cars are cheap: run denser than the tier's nominal count, concentrated near the focus
  const DENSITY = 1.6;
  let target = Math.round((S.trafficCount ?? 30) * DENSITY);
  const R_SPAWN = Math.min(160, (S.drawDistance ?? 750) * 0.13 + 40);
  const R_DESPAWN = R_SPAWN * 1.3;
  const R_PHYS = 70;
  const sigTime = () => ctx.engine.time ?? time; // same clock as the street-props signal heads
  let lastFocus = null;
  let time = 0;
  let uid = 1;

  const usable = new Set(net.lanes.filter((l) => l.parking !== 'dedicated' && l.junction == null && l.len > 25 && l.type !== 'lane'));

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
    const good = opts.filter(laneOk);
    const pool = good.length ? good : opts;
    return pool[Math.floor(car.rng.next() * pool.length)];
  }

  function makeSeg(lane) {
    return { path: lane, lane, len: lane.len };
  }

  function spawnAt(lane, s, type) {
    const spec = TYPES[type];
    const model = vs.models[type];
    const colors = spec.colors;
    const r = new RNG(`tcar-${uid}`);
    const col = colors[r.int(0, colors.length - 1)];
    const metal = r.bool(spec.metallic ? 0.7 : 0) ? spec.metallic + r.float(-0.1, 0.25) : 0.0;
    const car = vs.makeCar(type, {
      paint: [col[0], col[1], col[2], metal],
      plate: r.int(0, 7),
      dirt: r.float(0, 0.35),
    });
    car.role = 'traffic';
    car.uid = uid++;
    car.rng = r;
    car.seg = makeSeg(lane);
    car.prevSeg = null;
    car.nextSeg = null;
    car.s = s;
    car.v = lane.speed * r.float(0.55, 0.9);
    car.vMul = r.float(0.82, 1.06) * (type === 'bus' || type === 'van' ? 0.85 : 1);
    // per-driver temperament: following distance, headway and launch vary so queues never look cloned
    car.idmA = car.spec.kind === 'car' ? r.float(1.6, 2.7) : r.float(1.0, 1.5);
    car.idmS0 = r.float(1.5, 3.6);
    car.idmT = r.float(0.85, 1.9);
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
    cars.push(car);
    return car;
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
    const latT = lateralFor(car.seg);
    car.lat = dt ? lerp(car.lat, latT, 1 - Math.exp(-dt * 1.5)) : latT;
    const hx = _p.x - _p2.x, hz = _p.z - _p2.z;
    const hl = Math.hypot(hx, hz) || 1;
    const nx = -hz / hl, nz = hx / hl; // right normal
    const x = (_p.x + _p2.x) / 2 + nx * car.lat, z = (_p.z + _p2.z) / 2 + nz * car.lat;
    const yawT = Math.atan2(-hx, -hz);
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

  function despawn(car) {
    const i = cars.indexOf(car);
    if (i >= 0) cars.splice(i, 1);
    if (car.body) {
      car.body.dispose();
      car.body = null;
    }
    vs.releaseCar(car);
  }

  function trySpawn(near) {
    const f = ctx.focus || ctx.engine.camera.position;
    // pick a random lane segment from the grid around the focus
    const rMin = near ? 8 : R_SPAWN * 0.55, rMax = near ? Math.min(R_SPAWN * 0.9, 140) : R_SPAWN;
    // favour the camera's view direction so the street ahead of the player looks busy
    const me = ctx.engine.camera.matrixWorld.elements;
    const camAng = Math.atan2(-me[10], -me[8]);
    for (let attempt = 0; attempt < 12; attempt++) {
      const ang = rng.bool(0.7) ? camAng + rng.float(-0.6, 0.6) : rng.float(0, Math.PI * 2);
      const u = rng.next();
      const rad = rMin + (rMax - rMin) * (near ? u * u : u);
      const px = f.x + Math.cos(ang) * rad, pz = f.z + Math.sin(ang) * rad;
      const cands = net.near(px, pz, 30).filter(([l]) => usable.has(l));
      if (!cands.length) continue;
      const [lane, si] = cands[Math.floor(rng.next() * cands.length)];
      const s = clamp(lane.cum[si - 1] + rng.float(0, lane.cum[si] - lane.cum[si - 1]), 4, lane.len - 4);
      net.sample(lane, s, _p);
      // keep clear of the player and other cars
      const pv = vs.current;
      if (pv) {
        const dx = pv.x - _p.x, dz = pv.z - _p.z, d = Math.hypot(dx, dz);
        if (d < 12) continue;
        // never spawn up the lane behind the player's car: it could not stop in time
        if (d < 45 && dx * _p.tx + dz * _p.tz > 0.8 * d) continue;
      }
      if (ctx.player?.active && Math.hypot(_p.x - ctx.player.position.x, _p.z - ctx.player.position.z) < 6) continue;
      let clash = false;
      for (const c of cars) if (Math.abs(c.x - _p.x) < 14 && Math.abs(c.z - _p.z) < 14 && Math.hypot(c.x - _p.x, c.z - _p.z) < 13) {
        clash = true;
        break;
      }
      if (clash) continue;
      if (vs.parkedNear && vs.parkedNear(_p.x, _p.z, 3.0)) continue;
      return spawnAt(lane, s, pickType(lane));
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
    for (const o of obstacles) {
      if (o.car === car) continue;
      const dx = o.x - car.x, dz = o.z - car.z;
      if (dx * dx + dz * dz > (look + 12) * (look + 12)) continue;
      if (o.car && o.car.role === 'traffic') {
        // same-path leaders are handled by IDM; only consider crossing traffic
        if (o.car.seg.path === seg.path || (car.nextSeg && o.car.seg.path === car.nextSeg.path)) continue;
        const dyaw = Math.abs(wrapAngle(o.car.yaw - car.yaw));
        if (dyaw < 0.5) continue;
      }
      const rr = hw + o.r + 0.35;
      for (let k = 0; k < nPts; k += 3) {
        const ex = pts[k] - o.x, ez = pts[k + 1] - o.z;
        if (ex * ex + ez * ez < rr * rr) {
          const g = pts[k + 2] - half - o.r;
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
    const night = ctx.sky ? ctx.sky.nightFactor : 0;
    const head = night > 0.45 || (ctx.weather?.wetness || 0) > 0.6 ? 1 : 0;
    const brake = car.acc < -0.8 || car.v < 0.25 ? 1 : 0;
    const blinkOn = (time * 1.6 + car.blink) % 1 < 0.5;
    const ind = car.indicator && blinkOn ? car.indicator : 0;
    let misc = 0;
    if (car.policeLights) {
      const ph = (time * 3 + car.blink) % 1;
      misc |= ph < 0.5 ? 2 : 4;
    }
    if (car.sign) misc |= 8;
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
    setDensity(n) {
      target = n;
    },
    /** Remove a traffic car from AI control (player takes it / it is wrecked). */
    release(car) {
      const i = cars.indexOf(car);
      if (i >= 0) cars.splice(i, 1);
    },
    clear() {
      for (const c of [...cars]) despawn(c);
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
      target = ctx.quality.settings.trafficCount ?? target;
      const f = ctx.focus || ctx.engine.camera.position;
      // teleport / view change: repopulate around the new focus
      if (!lastFocus || Math.hypot(f.x - lastFocus.x, f.z - lastFocus.z) > 150) {
        api.clear();
        for (let i = 0; i < target * 3 && cars.length < target; i++) trySpawn(true);
        lastFocus = { x: f.x, z: f.z };
      }
      lastFocus.x = f.x;
      lastFocus.z = f.z;
      // despawn far / stuck cars
      for (const car of [...cars]) {
        const d = Math.hypot(car.x - f.x, car.z - f.z);
        if (d > R_DESPAWN || (!car.nextSeg && car.s >= car.seg.len - 0.5 && d > 40) || (car.wait > 40 && d > 50)) despawn(car);
        // recycle cars well behind the camera so the budget stays in front of the player
        else if (d > R_SPAWN * 0.6 && cars.length >= target) {
          const me = ctx.engine.camera.matrixWorld.elements;
          if ((car.x - f.x) * -me[8] + (car.z - f.z) * -me[10] < -0.5 * d) despawn(car);
        }
      }
      let budget = 3;
      while (cars.length < target && budget-- > 0) trySpawn(false);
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
      for (const car of cars) {
        think(car, dt, byPath, obstacles);
        place(car, dt);
        lights(car);
        // wheel visuals
        car.wheelSpin = (car.wheelSpin || 0) + (car.v / car.spec.wheelR) * dt;
        car.setWheels(car.wheelSpin, car.steerVis);
        // physics proxy near the player
        const pv = vs.current || ctx.player?.position;
        const dp = pv ? Math.hypot(car.x - pv.x, car.z - pv.z) : 1e9;
        if (dp < R_PHYS && !car.body) {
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
  return api;
}
