import * as THREE from 'three';
import { GROUP, groups } from './physics.js';

// Third-person camera rig shared by on-foot and vehicle play.
// Contract:
//   ctx.cameraRig.follow(target)  target implements getCameraTarget(out: Vector3) and
//                                 optional cameraProfile { distance, height, lookHeight, fov, lag, autoAlign }
//   ctx.cameraRig.yaw / pitch     orbit angles (yaw 0 = camera behind a north-facing target)
//   ctx.cameraOverride            { pos:[x,y,z], target:[x,y,z], fov? } -> free camera (views, cutscenes, menu)
// Collision: the boom is shortened by a physics ray cast so walls never block the view.

const CAMERA_RAY_GROUPS = groups(GROUP.CAMERA, GROUP.STATIC);
const _t = new THREE.Vector3();
const _desired = new THREE.Vector3();
const _dir = new THREE.Vector3();
const _right = new THREE.Vector3();
const _look = new THREE.Vector3();

export function createCameraRig(ctx) {
  const cam = ctx.engine.camera;
  const rig = {
    name: 'cameraRig',
    target: null,
    yaw: 0,
    pitch: 0.18,
    distance: 4.6,
    currentDistance: 4.6,
    focus: new THREE.Vector3(),
    shake: 0,
    fovKick: 0,
    follow(target) {
      rig.target = target;
      if (target?.heading != null) rig.yaw = target.heading;
    },
    snap() {
      rig._snap = true;
    },
    lateUpdate(dt) {
      const ov = ctx.cameraOverride;
      if (ov) {
        cam.position.set(ov.pos[0], ov.pos[1], ov.pos[2]);
        cam.lookAt(ov.target[0], ov.target[1], ov.target[2]);
        const f = ov.fov || 55;
        if (cam.fov !== f) {
          cam.fov = f;
          cam.updateProjectionMatrix();
        }
        ctx.focus = cam.position;
        return;
      }
      const t = rig.target;
      if (!t) return;
      const p = t.cameraProfile || {};
      const distance = p.distance ?? 4.6;
      const height = p.height ?? 1.55;
      const lookHeight = p.lookHeight ?? 1.45;
      const baseFov = p.fov ?? 62;

      // input
      const input = ctx.input;
      if (!ctx.ui?.modalOpen) {
        rig.yaw -= input.axis('lookX');
        rig.pitch += input.axis('lookY');
        const w = input.consumeWheel();
        if (w) rig.distanceScale = THREE.MathUtils.clamp((rig.distanceScale || 1) + w * 0.12, 0.55, 2.2);
      }
      rig.pitch = THREE.MathUtils.clamp(rig.pitch, -0.55, 1.2);
      if (p.autoAlign && t.heading != null && rig._idleLook > 0.6) {
        // vehicles: gently swing behind the direction of travel when the player is not steering the camera
        let d = t.heading - rig.yaw;
        d = Math.atan2(Math.sin(d), Math.cos(d));
        rig.yaw += d * Math.min(1, dt * (p.alignRate ?? 2.5));
      }
      rig._idleLook = Math.abs(input.axis('lookX')) + Math.abs(input.axis('lookY')) > 0.0005 ? 0 : (rig._idleLook || 0) + dt;

      t.getCameraTarget(_t);
      _t.y += lookHeight;
      if (rig._snap || dt === 0) rig.focus.copy(_t);
      else rig.focus.lerp(_t, 1 - Math.exp(-dt * (p.lag ?? 18)));

      const dist = distance * (rig.distanceScale || 1);
      _dir.set(Math.sin(rig.yaw) * Math.cos(rig.pitch), Math.sin(rig.pitch), Math.cos(rig.yaw) * Math.cos(rig.pitch));
      // collision
      let allowed = dist;
      const phys = ctx.physics;
      if (phys) {
        const { RAPIER, world } = phys;
        // one reusable ray (no per-frame allocation)
        const ray = (rig._ray ||= new RAPIER.Ray({ x: 0, y: 0, z: 0 }, { x: 0, y: 0, z: 1 }));
        ray.origin.x = rig.focus.x;
        ray.origin.y = rig.focus.y;
        ray.origin.z = rig.focus.z;
        ray.dir.x = _dir.x;
        ray.dir.y = _dir.y;
        ray.dir.z = _dir.z;
        // Only solid architecture (GROUP.STATIC) blocks the camera; thin props, peds and cars do not.
        let hit = world.castRay(ray, dist + 0.3, true, undefined, CAMERA_RAY_GROUPS, undefined, t.rigidBody || undefined);
        // A focus point embedded in a collider (an overhanging or misplaced block) reports a hit at 0
        // and would pin the boom to its minimum; ignore that one collider and cast again.
        if (hit && hit.timeOfImpact < 1e-3) {
          hit = world.castRay(ray, dist + 0.3, true, undefined, CAMERA_RAY_GROUPS, hit.collider, t.rigidBody || undefined);
        }
        if (hit) allowed = Math.max(0.6, hit.timeOfImpact - 0.3);
      }
      rig.currentDistance = allowed < rig.currentDistance || rig._snap ? allowed : THREE.MathUtils.lerp(rig.currentDistance, allowed, 1 - Math.exp(-dt * 4));
      _desired.copy(rig.focus).addScaledVector(_dir, rig.currentDistance);
      _desired.y += height - lookHeight;
      if (_desired.y < 0.3) _desired.y = 0.3;
      // Over-the-shoulder framing on foot (profile.shoulder, metres to the camera's right) keeps the
      // character off the vanishing point; vehicles (autoAlign) stay centred. Scaled down when the
      // boom is shortened by a wall so the offset never pushes the camera into geometry.
      const shoulder = (p.shoulder ?? (p.autoAlign ? 0 : 0.42)) * Math.min(1, rig.currentDistance / Math.max(0.01, dist));
      _right.set(Math.cos(rig.yaw), 0, -Math.sin(rig.yaw));
      _desired.addScaledVector(_right, shoulder);
      _look.copy(rig.focus).addScaledVector(_right, shoulder);
      cam.position.copy(_desired);
      if (rig.shake > 0) {
        cam.position.x += (Math.random() - 0.5) * rig.shake;
        cam.position.y += (Math.random() - 0.5) * rig.shake;
        rig.shake = Math.max(0, rig.shake - dt * 2);
      }
      cam.lookAt(_look);
      const fov = baseFov + rig.fovKick;
      if (Math.abs(cam.fov - fov) > 0.01) {
        cam.fov = THREE.MathUtils.lerp(cam.fov, fov, dt === 0 ? 1 : 1 - Math.exp(-dt * 5));
        cam.updateProjectionMatrix();
      }
      ctx.focus = rig.focus;
      rig._snap = false;
    },
  };
  return rig;
}
