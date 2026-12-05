import * as THREE from 'three';
import { GROUP, groups } from '../core/physics.js';

// PLACEHOLDER player (capsule). Owned by the characters agent, who replaces the visual with a
// procedural rigged human and full animation. Public contract (keep stable):
//   ctx.player.position     THREE.Vector3 (feet position)
//   ctx.player.heading      yaw radians (0 = facing north / -z)
//   ctx.player.velocity     THREE.Vector3
//   ctx.player.teleport(x, z, heading)
//   ctx.player.setActive(bool)   hide + disable when the player is inside a vehicle
//   ctx.player.getCameraTarget(out)
//   ctx.player.cameraProfile
//   ctx.player.object       THREE.Object3D root
//   ctx.player.rigidBody    Rapier body (excluded from camera ray casts)

export function createPlayer(ctx) {
  const { scene } = ctx.engine;
  const { RAPIER, world } = ctx.physics;
  const radius = 0.32, halfHeight = 0.55;

  const object = new THREE.Group();
  const body = new THREE.Mesh(
    new THREE.CapsuleGeometry(radius, halfHeight * 2, 6, 12),
    new THREE.MeshStandardMaterial({ color: 0x1d2b4a, roughness: 0.7 }),
  );
  body.position.y = halfHeight + radius;
  body.castShadow = true;
  object.add(body);
  const nose = new THREE.Mesh(new THREE.BoxGeometry(0.18, 0.1, 0.25), new THREE.MeshStandardMaterial({ color: 0xc8102e }));
  nose.position.set(0, 1.55, -0.3);
  object.add(nose);
  scene.add(object);

  const rigidBody = world.createRigidBody(RAPIER.RigidBodyDesc.kinematicPositionBased().setTranslation(0, 2, 0));
  const collider = world.createCollider(
    RAPIER.ColliderDesc.capsule(halfHeight, radius).setCollisionGroups(groups(GROUP.PLAYER, 0xffff & ~GROUP.PLAYER & ~GROUP.TRIGGER)),
    rigidBody,
  );
  const controller = world.createCharacterController(0.05);
  controller.enableAutostep(0.45, 0.2, true);
  controller.enableSnapToGround(0.4);
  controller.setMaxSlopeClimbAngle((50 * Math.PI) / 180);
  controller.setApplyImpulsesToDynamicBodies(true);

  const player = {
    name: 'player',
    object,
    rigidBody,
    collider,
    position: new THREE.Vector3(),
    velocity: new THREE.Vector3(),
    heading: 0,
    active: true,
    grounded: true,
    cameraProfile: { distance: 4.4, height: 1.7, lookHeight: 1.45, fov: 62, lag: 20 },
    teleport(x, z, heading = 0) {
      player.position.set(x, 0.05, z);
      player.heading = heading;
      player.velocity.set(0, 0, 0);
      rigidBody.setNextKinematicTranslation({ x, y: 0.05 + halfHeight + radius, z });
      rigidBody.setTranslation({ x, y: 0.05 + halfHeight + radius, z }, true);
      object.position.copy(player.position);
      object.rotation.y = heading;
      if (ctx.cameraRig) {
        ctx.cameraRig.yaw = heading;
        ctx.cameraRig.pitch = 0.12;
        ctx.cameraRig.snap();
      }
    },
    setActive(on) {
      player.active = on;
      object.visible = on;
      collider.setEnabled(on);
    },
    getCameraTarget(out) {
      return out.copy(object.position);
    },
    fixedUpdate(dt) {
      if (!player.active) return;
      const input = ctx.input;
      const yaw = ctx.cameraRig ? ctx.cameraRig.yaw : player.heading;
      const mx = input.axis('moveX'), my = input.axis('moveY');
      const speed = input.down('sprint') ? 6.2 : 2.6;
      // camera-relative move: forward = direction camera looks (yaw + PI)
      const fx = -Math.sin(yaw), fz = -Math.cos(yaw);
      const rx = -fz, rz = fx;
      let vx = (fx * my + rx * mx) * speed;
      let vz = (fz * my + rz * mx) * speed;
      const len = Math.hypot(mx, my);
      if (len > 1) {
        vx /= len;
        vz /= len;
      }
      const k = 1 - Math.exp(-dt * 10);
      player.velocity.x += (vx - player.velocity.x) * k;
      player.velocity.z += (vz - player.velocity.z) * k;
      if (player.grounded && input.down('jump')) player.velocity.y = 4.6;
      player.velocity.y -= 9.81 * 1.6 * dt;
      const desired = { x: player.velocity.x * dt, y: player.velocity.y * dt, z: player.velocity.z * dt };
      controller.computeColliderMovement(collider, desired);
      const mv = controller.computedMovement();
      player.grounded = controller.computedGrounded();
      if (player.grounded && player.velocity.y < 0) player.velocity.y = 0;
      const t = rigidBody.translation();
      const next = { x: t.x + mv.x, y: t.y + mv.y, z: t.z + mv.z };
      if (next.y < halfHeight + radius - 0.5) next.y = halfHeight + radius; // never fall through the world
      rigidBody.setNextKinematicTranslation(next);
      player.position.set(next.x, next.y - halfHeight - radius, next.z);
      const hs = Math.hypot(player.velocity.x, player.velocity.z);
      if (hs > 0.3) {
        const target = Math.atan2(-player.velocity.x, -player.velocity.z);
        let d = target - player.heading;
        d = Math.atan2(Math.sin(d), Math.cos(d));
        player.heading += d * Math.min(1, dt * 12);
      }
    },
    update() {
      object.position.copy(player.position);
      object.rotation.y = player.heading;
    },
  };
  return player;
}
