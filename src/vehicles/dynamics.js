import * as THREE from 'three';
import { GROUP, groups } from '../core/physics.js';
import { clamp, lerp } from './curves.js';

// Arcade-realistic vehicle dynamics on a Rapier rigid body:
//   * raycast suspension per wheel (spring + split compression/rebound damping, bump stop, anti-roll)
//   * tyre model with a slip-angle curve (peak then slide plateau), friction circle, traction
//     limit (burnouts), handbrake (rear lock + reduced lateral grip) and impulse limiting so it is
//     stable at 60 Hz
//   * engine with a 6-speed automatic (rpm for audio), aero drag, downforce
//   * steering with speed sensitivity and counter-steer assist
// Modes: 'drive' (player/physical), 'parked' (passive dynamic body on wheel colliders, sleeps),
//        'kinematic' (traffic following lanes; pushes dynamic bodies).

const _v = new THREE.Vector3(), _q = new THREE.Quaternion(), _up = new THREE.Vector3(), _fw = new THREE.Vector3(), _rt = new THREE.Vector3();
const _hp = new THREE.Vector3(), _cp = new THREE.Vector3(), _r = new THREE.Vector3(), _vel = new THREE.Vector3(), _av = new THREE.Vector3();
const _wf = new THREE.Vector3(), _ws = new THREE.Vector3(), _n = new THREE.Vector3(), _imp = new THREE.Vector3(), _com = new THREE.Vector3(), _tmp = new THREE.Vector3();
const _lv = new THREE.Vector3();

export const RAY_GROUPS = groups(GROUP.VEHICLE, GROUP.STATIC | GROUP.PROP | GROUP.VEHICLE);
export const VEH_GROUPS = groups(GROUP.VEHICLE, 0xffff & ~GROUP.TRIGGER);

export function quatFromYaw(yaw) {
  return { x: 0, y: Math.sin(yaw / 2), z: 0, w: Math.cos(yaw / 2) };
}

export class VehicleBody {
  constructor(ctx, model, pose, mode = 'parked') {
    this.ctx = ctx;
    this.model = model;
    this.spec = model.spec;
    this.phys = model.spec.phys;
    this.mode = null;
    const { RAPIER, world } = ctx.physics;
    this.RAPIER = RAPIER;
    this.world = world;
    const sp = this.spec;
    const P = this.phys;
    const nW = model.wheels.length;
    this.nW = nW;
    this.restLen = sp.kind === 'car' ? 0.2 : 0.26;
    this.sag = (P.mass * 9.81) / nW / P.k;
    this.L0 = this.restLen + this.sag;
    this.wheels = model.wheels.map((w) => ({
      def: w,
      len: this.restLen,
      comp: this.sag,
      contact: false,
      spin: 0,
      spinVel: 0,
      steer: 0,
      slipLat: 0,
      slipLong: 0,
      load: 0,
      point: new THREE.Vector3(),
      normal: new THREE.Vector3(0, 1, 0),
      groundCollider: null,
    }));
    this.wheelState = this.wheels.map((w) => ({ y: w.def.y, steer: 0, spin: 0 }));
    this.steer = 0;
    this.gear = 1;
    this.rpm = 900;
    this.speed = 0; // signed forward speed m/s
    this.throttleApplied = 0;
    this.braking = 0;
    this.reversing = false;
    this.handbrake = false;
    this.grounded = 0;
    this.airTime = 0;
    this.burnout = 0;
    this.drift = 0;
    this.lastVel = new THREE.Vector3();
    this.impact = 0;
    this.scrape = 0;
    this.inWater = false;

    const desc = RAPIER.RigidBodyDesc.dynamic()
      .setTranslation(pose.x, pose.y ?? 0, pose.z)
      .setRotation(quatFromYaw(pose.heading ?? 0))
      .setLinearDamping(0.02)
      .setAngularDamping(0.25)
      .setCanSleep(true);
    this.body = world.createRigidBody(desc);
    this.colliders = [];
    this.wheelColliders = [];
    this._buildColliders();
    this._setMass();
    this.setMode(mode);
  }

  _buildColliders() {
    const { RAPIER, world } = this;
    const m = this.model, sp = this.spec, surf = m.surf;
    const L = sp.L, hz = L / 2;
    const mid = surf.params(L / 2);
    const clearance = Math.max(0.12, mid.yB);
    const belt = mid.yBelt;
    const hw = m.dims.W / 2 - 0.03;
    const lowerH = (belt - clearance) / 2;
    const mk = (hx, hy, hzz, x, y, z, fr = 0.35) => {
      const d = RAPIER.ColliderDesc.roundCuboid(Math.max(0.05, hx - 0.05), Math.max(0.05, hy - 0.05), Math.max(0.05, hzz - 0.05), 0.05)
        .setTranslation(x, y, z)
        .setDensity(0)
        .setFriction(fr)
        .setRestitution(0.12)
        .setCollisionGroups(VEH_GROUPS);
      const c = world.createCollider(d, this.body);
      this.colliders.push(c);
      return c;
    };
    mk(hw, lowerH, hz - 0.04, 0, clearance + lowerH, 0);
    const cab = sp.cabin;
    if (cab) {
      const top = surf.params((cab.wsTop + cab.roofEnd) / 2).yTop;
      const ch = (top - belt) / 2;
      mk(sp.body.roofHalfW + 0.04, ch, (cab.deck - cab.cowl) / 2 - 0.1, 0, belt + ch, (cab.cowl + cab.deck) / 2 - hz);
    }
    if (sp.box) {
      const top = 2.95, d0 = sp.box.d0;
      mk(hw, (top - belt) / 2, (L - d0) / 2, 0, (top + belt) / 2, (d0 + L) / 2 - hz);
    }
    if (sp.kind === 'bus') mk(hw, (3.1 - belt) / 2, hz - 0.1, 0, (3.1 + belt) / 2, 0);
    if (sp.kind === 'boat') mk(1.2, 0.6, (sp.deck.d1 - sp.deck.d0) / 2, 0, 2.6, (sp.deck.d0 + sp.deck.d1) / 2 - hz, 0.3);
  }

  _setMass() {
    const P = this.phys, d = this.model.dims;
    const m = P.mass;
    const H = Math.min(d.H, 2.0);
    const ix = (m * (H * H + d.L * d.L)) / 12, iy = (m * (d.W * d.W + d.L * d.L)) / 12, iz = (m * (d.W * d.W + H * H)) / 12;
    this.body.setAdditionalMassProperties(m, { x: 0, y: P.comY, z: 0 }, { x: ix * 0.9, y: iy * 0.85, z: iz * 0.9 }, { x: 0, y: 0, z: 0, w: 1 }, true);
  }

  setMode(mode) {
    if (mode === this.mode) return;
    const { RAPIER, world } = this;
    const b = this.body;
    // wheel colliders are only used by passive (parked / wrecked) bodies
    for (const c of this.wheelColliders) world.removeCollider(c, true);
    this.wheelColliders.length = 0;
    if (mode === 'kinematic') {
      b.setBodyType(RAPIER.RigidBodyType.KinematicPositionBased, true);
    } else {
      b.setBodyType(RAPIER.RigidBodyType.Dynamic, true);
      this._setMass();
      b.setLinearDamping(mode === 'parked' ? 0.3 : 0.02);
      b.setAngularDamping(mode === 'parked' ? 1.2 : 0.25);
      if (mode === 'parked') {
        for (const w of this.model.wheels) {
          const d = RAPIER.ColliderDesc.cylinder(w.w / 2, w.r).setRotation({ x: 0, y: 0, z: Math.SQRT1_2, w: Math.SQRT1_2 })
            .setTranslation(w.x, w.r, w.z).setDensity(0).setFriction(1.1).setCollisionGroups(VEH_GROUPS);
          this.wheelColliders.push(world.createCollider(d, b));
        }
      }
    }
    b.setEnabledRotations(true, true, true, true);
    this.mode = mode;
    this.lastVel.set(0, 0, 0);
  }

  get position() {
    const t = this.body.translation();
    return _tmp.set(t.x, t.y, t.z);
  }

  /** Writes world pose into a Matrix4 and returns yaw. */
  pose(outMatrix) {
    const t = this.body.translation(), r = this.body.rotation();
    _q.set(r.x, r.y, r.z, r.w);
    outMatrix.compose(_v.set(t.x, t.y, t.z), _q, _tmp.set(1, 1, 1));
    _fw.set(0, 0, -1).applyQuaternion(_q);
    return Math.atan2(-_fw.x, -_fw.z);
  }

  teleport(x, y, z, heading) {
    this.body.setTranslation({ x, y, z }, true);
    this.body.setRotation(quatFromYaw(heading), true);
    this.body.setLinvel({ x: 0, y: 0, z: 0 }, true);
    this.body.setAngvel({ x: 0, y: 0, z: 0 }, true);
    if (this.mode === 'kinematic') {
      this.body.setNextKinematicTranslation({ x, y, z });
      this.body.setNextKinematicRotation(quatFromYaw(heading));
    }
    this.lastVel.set(0, 0, 0);
  }

  /**
   * Sets the body's velocity (a rolling start, a shove) and records it as the last known velocity,
   * so the next step does not read the jump as a crash (impact = unexplained velocity change).
   */
  setVelocity(x, y, z) {
    this.body.setLinvel({ x, y, z }, true);
    this.lastVel.set(x, y, z);
  }

  setKinematicPose(x, y, z, q) {
    this.body.setNextKinematicTranslation({ x, y, z });
    this.body.setNextKinematicRotation(q);
  }

  /** One fixed physics step in 'drive' mode. controls: { throttle, brake, steer (-1..1, +right), handbrake } */
  stepDrive(dt, c) {
    const b = this.body, P = this.phys, world = this.world, RAPIER = this.RAPIER;
    const t = b.translation(), r = b.rotation();
    _q.set(r.x, r.y, r.z, r.w);
    _up.set(0, 1, 0).applyQuaternion(_q);
    _fw.set(0, 0, -1).applyQuaternion(_q);
    _rt.set(1, 0, 0).applyQuaternion(_q);
    const lv = b.linvel(), av = b.angvel();
    _vel.set(lv.x, lv.y, lv.z);
    _av.set(av.x, av.y, av.z);
    _com.set(0, P.comY, 0).applyQuaternion(_q).add(_v.set(t.x, t.y, t.z));
    const mass = P.mass;
    const fwdSpeed = _vel.dot(_fw);
    const speedAbs = _vel.length();
    this.speed = fwdSpeed;

    // impact detection: unexplained velocity change since our last step
    const dv = _lv.copy(_vel).sub(this.lastVel);
    dv.y += 9.81 * dt;
    const dvm = dv.length() - (this._expectedDv || 0);
    this.impact = dvm > 2.2 ? dvm : 0;

    // ---------------- inputs -> drive / brake ----------------
    let throttle = clamp(c.throttle || 0, 0, 1), brake = clamp(c.brake || 0, 0, 1);
    let driveF = 0, brakeIn = 0;
    if (throttle > 0.02 && fwdSpeed > -1.0) {
      driveF = throttle;
      this.reversing = false;
    } else if (throttle > 0.02 && fwdSpeed <= -1.0) {
      brakeIn = throttle;
    }
    if (brake > 0.02) {
      if (fwdSpeed > 1.2 && !this.reversing) brakeIn = Math.max(brakeIn, brake);
      else {
        this.reversing = true;
        driveF = -brake;
      }
    }
    this.braking = brakeIn;
    this.throttleApplied = Math.abs(driveF);
    // engine force with top-speed falloff and gearbox
    const top = this.inWater && P.boat ? P.boat.top : P.top;
    let engineF = 0;
    if (driveF > 0) {
      const f = clamp(1 - Math.pow(Math.max(0, fwdSpeed) / top, 2.2), 0, 1);
      engineF = driveF * P.engine * (0.55 + 0.45 * f) * f ** 0.35;
      if (fwdSpeed > top) engineF = 0;
    } else if (driveF < 0) {
      const f = clamp(1 - Math.max(0, -fwdSpeed) / P.reverse, 0, 1);
      engineF = driveF * P.engine * 0.6 * f;
    }
    // gearbox for rpm
    const gears = [0, 0.16, 0.3, 0.46, 0.63, 0.81, 1.02];
    const vf = Math.abs(fwdSpeed) / P.top;
    if (this.reversing && fwdSpeed < 0) this.gear = -1;
    else {
      let g = 1;
      while (g < 6 && vf > gears[g]) g++;
      if (this.gear < 1) this.gear = 1;
      if (g > this.gear) this.gear = g;
      else if (g < this.gear - 0 && vf < gears[this.gear - 1] * 0.92) this.gear = Math.max(1, this.gear - 1);
    }
    const gi = Math.max(1, Math.abs(this.gear));
    const lo = gears[gi - 1], hi = gears[gi];
    const frac = clamp((vf - lo) / (hi - lo), 0, 1);
    const targetRpm = this.burnout > 0.3 ? 5800 + Math.random() * 300 : 1000 + frac * 5200 + throttle * (gi === 1 ? 600 : 300);
    this.rpm = lerp(this.rpm, Math.max(850, targetRpm), 1 - Math.exp(-dt * 12));

    // ---------------- steering ----------------
    const maxSteer = P.steer * lerp(1, 0.28, clamp(Math.abs(fwdSpeed) / 38, 0, 1));
    let target = -clamp(c.steer || 0, -1, 1) * maxSteer;
    // counter-steer assist while sliding
    const latV = _vel.dot(_rt);
    if (Math.abs(fwdSpeed) > 4) {
      const beta = Math.atan2(latV, Math.abs(fwdSpeed));
      target += clamp(-beta * 0.55, -0.35, 0.35) * Math.sign(fwdSpeed);
    }
    const rate = Math.abs(target) < Math.abs(this.steer) ? 4.2 : 2.8;
    this.steer += clamp(target - this.steer, -rate * dt, rate * dt);

    // ---------------- wheels ----------------
    const mu0 = P.grip * (1 - 0.22 * (this.ctx.weather?.wetness || 0));
    const nW = this.nW;
    const mEff = mass / nW;
    let grounded = 0;
    const driven = this.model.wheels.filter((w) => w.drive).length || 1;
    let burn = 0, drift = 0;
    this._expectedDv = 0;
    const axleComp = new Map();
    for (let i = 0; i < nW; i++) {
      const W = this.wheels[i], d = W.def;
      _hp.set(d.x, d.y + this.restLen, d.z).applyQuaternion(_q).add(_v.set(t.x, t.y, t.z));
      const ray = new RAPIER.Ray({ x: _hp.x, y: _hp.y, z: _hp.z }, { x: -_up.x, y: -_up.y, z: -_up.z });
      const maxToi = this.L0 + d.r;
      const hit = world.castRayAndGetNormal(ray, maxToi, true, undefined, RAY_GROUPS, undefined, b);
      W.steer = d.steer ? this.steer : 0;
      if (!hit) {
        W.contact = false;
        W.len = Math.min(this.L0, W.len + dt * 2.5);
        W.comp = 0;
        W.load = 0;
        W.slipLat = W.slipLong = 0;
        if (d.drive) W.spinVel = lerp(W.spinVel, driveF * 60, dt * 2);
        W.spin += W.spinVel * dt;
        continue;
      }
      grounded++;
      W.contact = true;
      W.groundCollider = hit.collider;
      const toi = hit.timeOfImpact;
      W.len = Math.max(0, toi - d.r);
      W.comp = this.L0 - W.len;
      _cp.copy(_hp).addScaledVector(_up, -toi);
      W.point.copy(_cp);
      _n.set(hit.normal.x, hit.normal.y, hit.normal.z);
      W.normal.copy(_n);
      // velocity at contact
      _r.subVectors(_cp, _com);
      _tmp.crossVectors(_av, _r);
      _vel.set(lv.x, lv.y, lv.z).add(_tmp);
      const vUp = _vel.dot(_up);
      const damp = vUp < 0 ? P.c : P.c * 1.35;
      let Fs = P.k * W.comp - damp * vUp;
      if (W.len < 0.025) Fs += Math.max(0, -vUp) * mEff / dt * 0.6; // bump stop
      Fs = clamp(Fs, 0, mass * 9.81 * 3.5);
      W.load = Fs;
      const key = d.z.toFixed(2);
      if (!axleComp.has(key)) axleComp.set(key, []);
      axleComp.get(key).push(i);
      _imp.copy(_up).multiplyScalar(Fs * dt);
      b.applyImpulseAtPoint({ x: _imp.x, y: _imp.y, z: _imp.z }, { x: _hp.x, y: _hp.y, z: _hp.z }, true);

      // ---- tyre ----
      _wf.copy(_fw);
      if (W.steer) _wf.applyAxisAngle(_up, W.steer);
      _wf.addScaledVector(_n, -_wf.dot(_n)).normalize();
      _ws.crossVectors(_wf, _n).normalize();
      const vLong = _vel.dot(_wf), vLat = _vel.dot(_ws);
      const Fz = Math.min(Fs, mass * 9.81 * 1.2);
      const rear = !d.front;
      const hb = c.handbrake && rear;
      let mu = mu0;
      // longitudinal
      let Fx = 0;
      let spinning = false;
      if (d.drive && engineF !== 0) {
        Fx = engineF / driven;
        const tract = mu * Fz * 1.05;
        if (Math.abs(Fx) > tract) {
          spinning = Math.abs(fwdSpeed) < 7 && throttle > 0.8; // launch chirp, not a 40 mph burnout
          Fx = Math.sign(Fx) * tract;
        }
      }
      if (brakeIn > 0 || hb) {
        const bf = hb ? P.brake * 0.9 / 2 : (brakeIn * P.brake) / nW;
        const cancel = Math.abs(vLong) * mEff / dt;
        Fx -= Math.sign(vLong) * Math.min(bf, cancel);
      }
      Fx -= vLong * 14; // rolling resistance
      if (this.inWater) Fx *= 0.05;
      // lateral: slip angle curve
      const slow = Math.abs(vLong) < 2.0;
      const alpha = Math.atan2(vLat, Math.max(Math.abs(vLong), 1.5));
      const ap = 0.13;
      const aa = Math.abs(alpha);
      let curve = aa < ap ? aa / ap : Math.max(0.74, 1 - (aa - ap) * 0.9);
      let latMul = hb ? 0.42 : 1;
      if (spinning) latMul *= 0.55;
      if (rear && !hb && aa > 0.25 && throttle > 0.5) latMul *= 0.88; // throttle-on oversteer
      let Fy = -Math.sign(alpha) * curve * mu * Fz * latMul;
      const cancelLat = -vLat * mEff / dt;
      if (slow) Fy = clamp(cancelLat, -mu * Fz, mu * Fz);
      else if (Math.abs(Fy) > Math.abs(cancelLat)) Fy = cancelLat;
      if (this.inWater) Fy *= 0.05;
      // parked/still: hold the car
      if (Math.abs(vLong) < 0.6 && engineF === 0 && !this.inWater) Fx = clamp(-vLong * mEff / dt, -mu * Fz, mu * Fz);
      // friction circle
      const maxF = mu * Fz * (hb ? 0.75 : 1.08);
      const tot = Math.hypot(Fx, Fy);
      if (tot > maxF && tot > 0) {
        const s = maxF / tot;
        Fx *= s;
        Fy *= s;
      }
      W.slipLat = Math.abs(vLat);
      W.slipLong = spinning ? 8 : hb && Math.abs(vLong) > 2 ? Math.abs(vLong) : brakeIn > 0.9 && Math.abs(vLong) > 6 ? 3 : 0;
      if (spinning) burn = Math.max(burn, 1);
      if (rear && Math.abs(vLat) > 2.5) drift = Math.max(drift, Math.abs(vLat));
      _imp.set(0, 0, 0).addScaledVector(_wf, Fx * dt).addScaledVector(_ws, Fy * dt);
      this._expectedDv += _imp.length() / mass;
      // apply at the contact point raised toward the centre of mass (limits body roll / roll-overs)
      const lift = _tmp.subVectors(_com, _cp).dot(_up) * 0.55;
      _tmp.copy(_cp).addScaledVector(_up, lift);
      b.applyImpulseAtPoint({ x: _imp.x, y: _imp.y, z: _imp.z }, { x: _tmp.x, y: _tmp.y, z: _tmp.z }, true);
      // wheel spin
      const targetSpin = spinning ? (Math.sign(engineF) * 70) : hb || (brakeIn > 0.95 && Math.abs(vLong) > 8 && Fx !== 0 && Math.abs(Fx) >= maxF * 0.99) ? 0 : vLong / d.r;
      W.spinVel = lerp(W.spinVel, targetSpin, 1 - Math.exp(-dt * 20));
      W.spin += W.spinVel * dt;
    }
    this.grounded = grounded;
    this.burnout = lerp(this.burnout, burn, 1 - Math.exp(-dt * 8));
    this.drift = drift;

    // anti-roll bars
    for (const idx of axleComp.values()) {
      if (idx.length !== 2) continue;
      const [a, c2] = idx;
      const A = this.wheels[a], C = this.wheels[c2];
      const diff = (A.comp - C.comp) * P.k * 0.55;
      for (const [Wh, s] of [[A, 1], [C, -1]]) { // stiffen the compressed side, relieve the other
        _hp.set(Wh.def.x, Wh.def.y + this.restLen, Wh.def.z).applyQuaternion(_q).add(_v.set(t.x, t.y, t.z));
        _imp.copy(_up).multiplyScalar(s * diff * dt);
        b.applyImpulseAtPoint({ x: _imp.x, y: _imp.y, z: _imp.z }, { x: _hp.x, y: _hp.y, z: _hp.z }, true);
      }
    }

    // aero drag + downforce
    _vel.set(lv.x, lv.y, lv.z);
    const drag = _vel.clone().multiplyScalar(-0.4 * speedAbs * dt);
    if (grounded) drag.addScaledVector(_up, -0.5 * speedAbs * speedAbs * dt);
    b.applyImpulse({ x: drag.x, y: drag.y, z: drag.z }, true);

    // yaw stabilisation (arcade) + air control
    const yawRate = _av.dot(_up);
    if (grounded >= 2) {
      const stab = -yawRate * mass * 0.35 * (c.handbrake ? 0.2 : 1) * clamp(1 - Math.abs(c.steer || 0) * 0.6, 0.3, 1);
      b.applyTorqueImpulse({ x: _up.x * stab * dt, y: _up.y * stab * dt, z: _up.z * stab * dt }, true);
      this.airTime = 0;
    } else if (grounded === 0) {
      this.airTime += dt;
      // gently level the car in the air
      const lvl = _tmp.crossVectors(_up, new THREE.Vector3(0, 1, 0)).multiplyScalar(mass * 1.6 * dt);
      b.applyTorqueImpulse({ x: lvl.x, y: lvl.y, z: lvl.z }, true);
    }

    // amphibious: buoyancy + propeller when the hull is in water
    if (P.boat) this._boat(dt, c, t);

    this.lastVel.set(lv.x, lv.y, lv.z);
    this._updateWheelState();
  }

  _boat(dt, c, t) {
    const world = this.ctx.world;
    const b = this.body, P = this.phys;
    const wl = world?.waterLevel ?? -1.2;
    const isW = world?.isWater ? world.isWater(t.x, t.z) : false;
    this.inWater = false;
    if (!isW) return;
    const L = this.spec.L, hz = L / 2;
    const pts = [[-0.9, -hz + 1.6], [0.9, -hz + 1.6], [-0.9, hz - 1.2], [0.9, hz - 1.2]];
    const hullBottom = 0.85;
    let sub = 0;
    for (const [x, z] of pts) {
      _hp.set(x, hullBottom, z).applyQuaternion(_q).add(_v.set(t.x, t.y, t.z));
      const depth = wl - _hp.y;
      if (depth <= 0) continue;
      sub++;
      const F = Math.min(depth, 1.2) * P.mass * 9.81 * 0.55;
      const vel = b.velocityAtPoint({ x: _hp.x, y: _hp.y, z: _hp.z });
      const Fd = -vel.y * P.mass * 0.35;
      b.applyImpulseAtPoint({ x: 0, y: (F + Fd) * dt, z: 0 }, { x: _hp.x, y: _hp.y, z: _hp.z }, true);
    }
    if (!sub) return;
    this.inWater = true;
    const lv = b.linvel();
    // water drag (strong sideways, mild forward)
    _vel.set(lv.x, 0, lv.z);
    const vf = _vel.dot(_fw), vs = _vel.dot(_rt);
    _imp.set(0, 0, 0).addScaledVector(_fw, -vf * Math.abs(vf) * 60 * dt).addScaledVector(_rt, -vs * P.mass * 0.9 * dt);
    b.applyImpulse({ x: _imp.x, y: 0, z: _imp.z }, true);
    // propeller + rudder
    const thr = clamp((c.throttle || 0) - (c.brake || 0) * 0.5, -0.5, 1);
    const top = P.boat.top;
    const k = clamp(1 - Math.max(0, vf) / top, 0, 1);
    _imp.copy(_fw).multiplyScalar(thr * P.boat.thrust * k * dt);
    b.applyImpulse({ x: _imp.x, y: 0, z: _imp.z }, true);
    const yawT = -(c.steer || 0) * P.mass * 2.2 * clamp(Math.abs(vf) / 3 + 0.25, 0, 1.4);
    b.applyTorqueImpulse({ x: 0, y: yawT * dt, z: 0 }, true);
    this.speed = vf;
  }

  _updateWheelState() {
    for (let i = 0; i < this.nW; i++) {
      const W = this.wheels[i], s = this.wheelState[i];
      s.y = W.def.y + this.restLen - W.len;
      s.steer = W.steer;
      s.spin = W.spin;
    }
  }

  /** Visual wheel state for a passive or kinematic body moving at `speed` (m/s), with steer angle. */
  rollWheels(dt, speed, steer = 0) {
    for (let i = 0; i < this.nW; i++) {
      const W = this.wheels[i];
      W.spin += (speed / W.def.r) * dt;
      W.steer = W.def.steer ? steer : 0;
      W.len = this.restLen;
    }
    this._updateWheelState();
  }

  upright() {
    const t = this.body.translation(), r = this.body.rotation();
    _q.set(r.x, r.y, r.z, r.w);
    _fw.set(0, 0, -1).applyQuaternion(_q);
    const yaw = Math.atan2(-_fw.x, -_fw.z);
    const gy = this.ctx.world?.groundHeight ? this.ctx.world.groundHeight(t.x, t.z) : 0;
    this.teleport(t.x, Math.max(gy, t.y) + 0.6, t.z, yaw);
  }

  isFlipped() {
    const r = this.body.rotation();
    _q.set(r.x, r.y, r.z, r.w);
    _up.set(0, 1, 0).applyQuaternion(_q);
    return _up.y < 0.35;
  }

  dispose() {
    this.world.removeRigidBody(this.body);
    this.colliders.length = 0;
    this.wheelColliders.length = 0;
  }
}
