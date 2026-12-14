import * as THREE from 'three';
import { GROUP, groups } from '../core/physics.js';
import { PARKS } from '../world/mapdata.js';
import { pointInPoly, polyBounds } from '../world/geom.js';
import { BONES, B, NB, PARENT } from './skeleton.js';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { playerGeometry, PLAYER_SPEC } from './humans.js';
import { createSkinnedHumanMaterial } from './humanmat.js';
import {
  Pose, animRig, locomotion, gaitParams, blendPose, applyLook, clamp, smooth, setArm,
  clipPhone, clipCall, clipTalk, clipWave, clipCoffee, clipPhoto, clipSit, clipDrive, clipAir,
  clipDown, clipGetUp, clipEnterVehicle, clipPockets, clipCrossed, IDLE_FIT, UPPER_MASK, ARMS_MASK, RIGHT_ARM_MASK,
} from './anim.js';

// The player: a procedural, skinned protagonist (oxblood cable-knit sweater, jeans, white sneakers) on the
// shared human skeleton, driven by a responsive third-person controller.
//
// Public contract (stable, see ARCHITECTURE.md):
//   position (feet, Vector3), heading (0 = north/-z), velocity (Vector3), teleport(x, z, heading),
//   setActive(bool), getCameraTarget(out), cameraProfile, object (root Object3D), rigidBody, health
// Additions:
//   stamina 0..1, maxHealth, grounded, speed, bones (name -> THREE.Bone, attach props to hands),
//   damage(amount, source), heal(n), knockdown(dirX, dirZ)
//   playAction(name, opts) -> Promise   names: 'wave' | 'phone' | 'call' | 'talk' | 'photo' | 'coffee'
//       (upper-body, opts.duration seconds, Infinity = until stopAction), 'sit' {x,z,heading,seatH},
//       'enterVehicle' {door:{x,z}, seat:{x,y,z}, heading, duration}, 'exitVehicle' {door:{x,z}, heading},
//       'drive' {steer?: () => -1..1} (holds the driving pose until stopAction), 'knockdown' {dirX,dirZ},
//       'getUp'
//   stopAction()  ends the current looping action (resolves its promise)
// Events: 'player:footstep' { surface, position, foot, speed }, 'player:damage' (amount),
//         'player:land' { speed }, 'player:jump'

export { PLAYER_SPEC };
const PLAYER_PALETTE = ['#c4957a', '#2a1c13', '#6e2b32', '#d8d4cc', '#3d5878', '#f1f0ec', '#c9cbcf', '#7d2a2a', '#4b3424', '#262626'];

const parkBoxes = PARKS.filter((p) => p.kind !== 'plaza').map((p) => ({ p, b: polyBounds(p.poly) }));
export function surfaceAt(ctx, x, y, z) {
  if (ctx.world?.surfaceAt) return ctx.world.surfaceAt(x, z);
  for (const { p, b } of parkBoxes) if (x > b.minX && x < b.maxX && z > b.minZ && z < b.maxZ && pointInPoly(x, z, p.poly)) return 'grass';
  return y > 0.08 ? 'sidewalk' : 'road';
}

// the player's walk: a loose, confident gait with a clear weight transfer (the hips swinging over the
// standing leg and turning with the stride, the shoulders countering), a firm heel strike and a
// full arm swing
const _gait = { swing: 1.6, bounce: 1.2, elbow: 1.25, armOut: 0.09, idleOut: 0.05, hips: 1.6, counter: 1.6, heel: 1.3, lift: 1.4, crouch: 0 }; // arms carried clear of the body, a clear step
const lerp = (a, b, t) => a + (b - a) * t;
const PLAYER_GAIT = (crouch) => ((_gait.crouch = crouch), _gait);

/** The hero's hair cards (see headgen heroHairCards): alpha-cut strands, a few per card, with an
 *  anisotropic highlight running across them; tips a touch lighter than the roots. */
function buildHairCards(cards, color, skeleton, bindMatrix) {
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.BufferAttribute(cards.position, 3));
  g.setAttribute('normal', new THREE.BufferAttribute(cards.normal, 3));
  g.setAttribute('tangent', new THREE.BufferAttribute(cards.tangent, 4));
  g.setAttribute('aCardUv', new THREE.BufferAttribute(cards.cuv, 3));
  const nv = cards.position.length / 3;
  const si = new Uint16Array(nv * 4), sw = new Float32Array(nv * 4);
  for (let i = 0; i < nv; i++) {
    si[i * 4] = B.head;
    sw[i * 4] = 1;
  }
  g.setAttribute('skinIndex', new THREE.BufferAttribute(si, 4));
  g.setAttribute('skinWeight', new THREE.BufferAttribute(sw, 4));
  g.setIndex(new THREE.BufferAttribute(cards.index, 1));
  g.computeBoundingSphere();
  const mat = new THREE.MeshPhysicalMaterial({
    color: new THREE.Color(color).multiplyScalar(1.2),
    roughness: 0.46,
    metalness: 0,
    specularIntensity: 0.8,
    anisotropy: 0.85,
    anisotropyRotation: Math.PI / 2, // rough across the strands: the highlight runs across them
    side: THREE.DoubleSide,
  });
  mat.onBeforeCompile = (sh) => {
    sh.vertexShader = sh.vertexShader
      .replace('#include <common>', '#include <common>\nattribute vec3 aCardUv;\nvarying vec3 vCardUv;')
      .replace('#include <begin_vertex>', '#include <begin_vertex>\nvCardUv = aCardUv;');
    sh.fragmentShader = sh.fragmentShader
      .replace('#include <common>', '#include <common>\nvarying vec3 vCardUv;')
      .replace(
        '#include <alphatest_fragment>',
        `{
          // two or three strands per card, each its own length and width, tapering to the tip
          float sx = vCardUv.x * (fract(vCardUv.z * 0.618) < 0.5 ? 2.0 : 3.0);
          float id = floor(sx), f = fract(sx);
          float h = fract(sin((id * 7.13 + vCardUv.z * 1.618) * 12.9898) * 43758.5453);
          float h2 = fract(h * 91.3 + vCardUv.z * 0.37);
          float t = vCardUv.y / mix(0.62, 1.0, h);
          float wid = mix(0.46, 0.14, smoothstep(0.35, 1.0, t)) * mix(0.85, 1.15, h2);
          if (t > 1.0 || abs(f - 0.5 + (h2 - 0.5) * 0.2) > wid) discard;
          diffuseColor.rgb *= mix(0.88, 1.08, h2) * mix(0.95, 1.12, t);
        }`,
      );
  };
  const mesh = new THREE.SkinnedMesh(g, mat);
  mesh.name = 'player_hair_cards';
  mesh.bind(skeleton, bindMatrix);
  mesh.frustumCulled = false;
  mesh.castShadow = false;
  mesh.receiveShadow = true;
  return mesh;
}

export function buildPlayerMesh(gen) {
  const cards = gen.head.userData?.cards;
  const geo = mergeGeometries([gen.body, gen.head]);
  gen.body.dispose();
  gen.head.dispose();
  const pal = PLAYER_PALETTE.map((h, i) => {
    const c = new THREE.Color(h);
    return new THREE.Vector4(c.r, c.g, c.b, i === 1 ? 1.12 : 1); // hair alpha: stubble face variant, a hint of a smile
  });
  const rig = gen.rig;
  const mat = createSkinnedHumanMaterial(pal, rig.v(B.head));
  const mesh = new THREE.SkinnedMesh(geo, mat);
  const bones = BONES.map(([name]) => {
    const b = new THREE.Bone();
    b.name = name;
    return b;
  });
  for (let i = 0; i < NB; i++) {
    const p = PARENT[i];
    const pp = p >= 0 ? rig.pos.subarray(p * 3, p * 3 + 3) : [0, 0, 0];
    bones[i].position.set(rig.pos[i * 3] - pp[0], rig.pos[i * 3 + 1] - pp[1], rig.pos[i * 3 + 2] - pp[2]);
    if (p >= 0) bones[p].add(bones[i]);
  }
  mesh.add(bones[0]);
  mesh.updateMatrixWorld(true);
  const skeleton = new THREE.Skeleton(bones);
  mesh.bind(skeleton);
  mesh.receiveShadow = true;
  // [perf] view-culled against a fixed sphere that holds every pose (the hips only shift by small
  // pose offsets), so an off-screen player costs no ~94k-triangle draw; the shadow proxy below is a
  // child and is tested on its own
  mesh.boundingSphere = new THREE.Sphere(new THREE.Vector3(0, 0.9, 0), 2.4);
  mesh.frustumCulled = true;
  // Shadow caster: a crowd-LOD1 copy (~5k tris instead of ~93k) skinned to the same skeleton, drawn
  // only by the sun's shadow cascades (layer 5), like the crowd's shadow proxies in crowd.js.
  mesh.castShadow = !(gen.shadowBody && gen.shadowHead);
  let shadow = null;
  if (!mesh.castShadow) {
    shadow = new THREE.SkinnedMesh(mergeGeometries([gen.shadowBody, gen.shadowHead]), mat);
    gen.shadowBody.dispose();
    gen.shadowHead.dispose();
    shadow.name = 'player_shadow';
    shadow.bind(skeleton, mesh.bindMatrix);
    shadow.layers.set(5); // shadow passes only
    shadow.castShadow = true;
    shadow.receiveShadow = false;
    shadow.frustumCulled = false;
    mesh.add(shadow);
  }
  if (cards) mesh.add(buildHairCards(cards, PLAYER_PALETTE[1], skeleton, mesh.bindMatrix));
  return { mesh, shadow, bones, rig, material: mat, uniforms: mat.userData.uniforms };
}

/** Resolves once the player's hero mesh has been sculpted (in a worker). */
export async function createPlayer(ctx) {
  const gen = await playerGeometry();
  const { scene } = ctx.engine;
  const { RAPIER, world } = ctx.physics;
  const radius = 0.3, halfHeight = 0.56;

  const object = new THREE.Group();
  object.name = 'player';
  const built = buildPlayerMesh(gen);
  object.add(built.mesh);
  scene.add(object);
  const ar = animRig(built.rig);
  ar.idle = IDLE_FIT.player;
  const boneMap = Object.fromEntries(built.bones.map((b) => [b.name, b]));
  const hipsBind = new THREE.Vector3().copy(built.bones[B.hips].position);

  const rigidBody = world.createRigidBody(RAPIER.RigidBodyDesc.kinematicPositionBased().setTranslation(0, 2, 0));
  const collider = world.createCollider(
    RAPIER.ColliderDesc.capsule(halfHeight, radius).setCollisionGroups(groups(GROUP.PLAYER, 0xffff & ~GROUP.PLAYER & ~GROUP.TRIGGER)),
    rigidBody,
  );
  const controller = world.createCharacterController(0.04);
  controller.enableAutostep(0.42, 0.18, true);
  controller.enableSnapToGround(0.45);
  controller.setMaxSlopeClimbAngle((48 * Math.PI) / 180);
  controller.setMinSlopeSlideAngle((38 * Math.PI) / 180);
  controller.setApplyImpulsesToDynamicBodies(true);

  // animation state
  const pose = new Pose(), tmp = new Pose(), over = new Pose();
  const anim = { phase: 0, idleT: 0, air: 0, land: 0, look: 0, lookYaw: 0, lookPitch: 0, upper: 0, full: 0, turnLean: 0, stepping: 0, lastT: [0, 0.5] };
  let action = null; // { name, t, dur, opts, resolve, full, upper }
  let coyote = 0, jumpBuf = 0, airTime = 0, fallSpeed = 0;
  let staminaDelay = 0, exhausted = false;
  const desired = new THREE.Vector3();

  const player = {
    name: 'player',
    object,
    mesh: built.mesh,
    bones: boneMap,
    rigidBody,
    collider,
    position: new THREE.Vector3(),
    velocity: new THREE.Vector3(),
    heading: 0,
    active: true,
    speedMultiplier: 1, // gameplay buffs (e.g. caffeine)
    grounded: true,
    speed: 0,
    health: 100,
    maxHealth: 100,
    stamina: 1,
    locked: false,
    cameraProfile: { distance: 3.7, height: 1.62, lookHeight: 1.42, fov: 60, lag: 16 },
    teleport(x, z, heading = 0) {
      const y = (ctx.world?.groundHeight?.(x, z) ?? 0) + 0.05;
      player.position.set(x, y, z);
      player.heading = heading;
      player.velocity.set(0, 0, 0);
      anim.stillT = 0;
      rigidBody.setNextKinematicTranslation({ x, y: y + halfHeight + radius, z });
      rigidBody.setTranslation({ x, y: y + halfHeight + radius, z }, true);
      object.position.copy(player.position);
      object.rotation.y = heading;
      anim.phase = 0;
      anim.air = 0;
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
      out.copy(object.position);
      // gentle over-the-shoulder framing: shift the focus to the camera's right
      const yaw = ctx.cameraRig ? ctx.cameraRig.yaw : player.heading;
      out.x += Math.cos(yaw) * 0.16;
      out.z -= Math.sin(yaw) * 0.16;
      return out;
    },
    damage(amount, source) {
      if (amount <= 0 || player.health <= 0) return;
      player.health = Math.max(0, player.health - amount);
      ctx.events.emit('player:damage', amount, source);
    },
    heal(n) {
      player.health = Math.min(player.maxHealth, player.health + n);
    },
    knockdown(dirX = 0, dirZ = 1) {
      return player.playAction('knockdown', { dirX, dirZ });
    },
    playAction(name, opts = {}) {
      if (action) finishAction(false);
      return new Promise((resolve) => {
        const upperNames = { wave: 2.2, phone: Infinity, call: Infinity, talk: 4, photo: 3, coffee: Infinity };
        const a = { name, t: 0, opts, resolve, dur: opts.duration ?? upperNames[name] ?? 1.2, full: !(name in upperNames) };
        if (name === 'enterVehicle') {
          a.dur = opts.duration ?? 1.25;
          a.from = player.position.clone();
          a.fromH = player.heading;
          a.door = opts.door ? new THREE.Vector3(opts.door.x, player.position.y, opts.door.z) : a.from.clone();
          a.to = opts.seat ? new THREE.Vector3(opts.seat.x, opts.seat.y ?? player.position.y, opts.seat.z) : a.door.clone();
          a.toH = opts.heading ?? opts.vehicle?.heading ?? player.heading;
        } else if (name === 'exitVehicle') {
          a.dur = opts.duration ?? 1.1;
          a.to = opts.door ? new THREE.Vector3(opts.door.x, 0, opts.door.z) : player.position.clone();
          a.toH = opts.heading ?? player.heading;
          player.setActive(true);
        } else if (name === 'drive') {
          a.dur = Infinity;
        } else if (name === 'sit') {
          a.dur = opts.duration ?? Infinity;
          if (opts.x != null) player.teleport(opts.x, opts.z, opts.heading ?? player.heading);
        } else if (name === 'knockdown') {
          a.dur = 3.2;
          const h = player.heading;
          // fall backwards if hit from the front
          const fx = -Math.sin(h), fz = -Math.cos(h);
          a.dir = (opts.dirX ?? 0) * fx + (opts.dirZ ?? 1) * fz > 0 ? -1 : 1;
          player.velocity.set((opts.dirX || 0) * 3, 2, (opts.dirZ || 0) * 3);
        } else if (name === 'getUp') {
          a.dur = 1.4;
          a.dir = 1;
        }
        action = a;
        player.locked = a.full;
      });
    },
    stopAction() {
      if (action) finishAction(true);
    },
    get action() {
      return action ? action.name : null;
    },
    fixedUpdate(dt) {
      if (!player.active) return;
      const input = ctx.input;
      const blocked = ctx.ui?.modalOpen || player.locked;
      const yaw = ctx.cameraRig ? ctx.cameraRig.yaw : player.heading;
      let mx = blocked ? 0 : input.axis('moveX'), my = blocked ? 0 : input.axis('moveY');
      if (player.demo) {
        // scripted forward motion for capture views (characters.move = 'walk' | 'sprint')
        mx = 0;
        my = 1;
      }
      const len = Math.hypot(mx, my);
      if (len > 1) {
        mx /= len;
        my /= len;
      }
      const mag = Math.min(1, len);
      // camera-relative move: forward = direction the camera looks
      const fx = -Math.sin(yaw), fz = -Math.cos(yaw);
      const rx = -fz, rz = fx;
      desired.set(fx * my + rx * mx, 0, fz * my + rz * mx);
      if (desired.lengthSq() > 1e-6) desired.normalize();
      // speeds & stamina
      const wantSprint = (!blocked && input.down('sprint') && mag > 0.5) || player.demo === 'sprint';
      if (wantSprint && !exhausted) {
        player.stamina = Math.max(0, player.stamina - dt * 0.16);
        staminaDelay = 0.9;
        if (player.stamina <= 0) exhausted = true;
      } else {
        staminaDelay -= dt;
        if (staminaDelay <= 0) player.stamina = Math.min(1, player.stamina + dt * 0.22);
        if (player.stamina > 0.35) exhausted = false;
      }
      const sprinting = wantSprint && !exhausted;
      const sm = player.speedMultiplier || 1;
      const walk = 1.9 * sm, jog = 3.7 * sm, sprint = 6.4 * sm;
      const target = mag < 0.05 ? 0 : sprinting ? sprint : wantSprint ? jog : walk * (mag < 0.6 ? 0.65 + mag * 0.5 : 1);
      // acceleration curves
      const hv = new THREE.Vector2(player.velocity.x, player.velocity.z);
      const cur = hv.length();
      const g = player.grounded ? 1 : 0.35;
      let next = cur;
      if (target > cur) next = Math.min(target, cur + dt * g * (cur < 2 ? 7 : sprinting ? 9 : 6));
      else next = Math.max(target, cur - dt * g * (target === 0 ? 11 : 6));
      // steer the velocity direction toward the desired direction (tight at low speed)
      let dirx = cur > 0.05 ? hv.x / cur : desired.x, dirz = cur > 0.05 ? hv.y / cur : desired.z;
      if (mag > 0.05) {
        const a0 = Math.atan2(dirx, dirz), a1 = Math.atan2(desired.x, desired.z);
        let d = a1 - a0;
        d = Math.atan2(Math.sin(d), Math.cos(d));
        if (Math.abs(d) > 2.4 && cur > 3.5) next = Math.max(0, next - dt * 14); // hard reversal: brake first
        const rate = (player.grounded ? 1 : 0.3) * (cur < 2 ? 14 : cur < 4 ? 8 : 5);
        const step = clamp(d, -rate * dt, rate * dt);
        const a = a0 + step;
        dirx = Math.sin(a);
        dirz = Math.cos(a);
      }
      player.velocity.x = dirx * next;
      player.velocity.z = dirz * next;
      // jump with coyote time + input buffer
      coyote = player.grounded ? 0.12 : coyote - dt;
      jumpBuf = !blocked && input.pressed('jump') ? 0.14 : jumpBuf - dt;
      if (jumpBuf > 0 && coyote > 0) {
        player.velocity.y = 4.9;
        coyote = 0;
        jumpBuf = 0;
        player.grounded = false;
        ctx.events.emit('player:jump');
      }
      player.velocity.y -= 9.81 * 1.75 * dt;
      if (player.velocity.y < -30) player.velocity.y = -30;
      const mv = { x: player.velocity.x * dt, y: player.velocity.y * dt, z: player.velocity.z * dt };
      controller.computeColliderMovement(collider, mv);
      const m = controller.computedMovement();
      const wasGrounded = player.grounded;
      player.grounded = controller.computedGrounded();
      if (!player.grounded) {
        airTime += dt;
        fallSpeed = Math.max(fallSpeed, -player.velocity.y);
      }
      if (player.grounded && player.velocity.y < 0) {
        if (!wasGrounded && airTime > 0.12) {
          anim.land = clamp(fallSpeed / 9, 0.25, 1);
          ctx.events.emit('player:land', { speed: fallSpeed });
          if (fallSpeed > 13) player.damage((fallSpeed - 13) * 9, 'fall');
          if (fallSpeed > 18) player.knockdown(0, 1);
        }
        player.velocity.y = 0;
        airTime = 0;
        fallSpeed = 0;
      }
      // blocked by walls: keep velocity consistent with actual motion
      if (dt > 0 && player.grounded) {
        const ax = m.x / dt, az = m.z / dt;
        const want = Math.hypot(player.velocity.x, player.velocity.z);
        const got = Math.hypot(ax, az);
        if (got < want * 0.6) {
          player.velocity.x = ax;
          player.velocity.z = az;
        }
      }
      const t = rigidBody.translation();
      const nx = { x: t.x + m.x, y: t.y + m.y, z: t.z + m.z };
      const gh = ctx.world?.groundHeight?.(nx.x, nx.z) ?? 0;
      if (nx.y < gh + halfHeight + radius - 0.6) {
        nx.y = gh + halfHeight + radius; // never fall through the world
        player.velocity.y = 0;
      }
      rigidBody.setNextKinematicTranslation(nx);
      player.position.set(nx.x, nx.y - halfHeight - radius, nx.z);
      player.speed = Math.hypot(player.velocity.x, player.velocity.z);
      // facing follows the velocity
      if (player.speed > 0.25 && !player.locked) {
        const tgt = Math.atan2(-player.velocity.x, -player.velocity.z);
        let d = tgt - player.heading;
        d = Math.atan2(Math.sin(d), Math.cos(d));
        const turn = d * Math.min(1, dt * (player.speed < 2.5 ? 11 : 8));
        player.heading += turn;
        anim.turnRate = turn / dt;
      } else anim.turnRate = 0;
    },
    update(dt) {
      object.position.copy(player.position);
      object.rotation.y = player.heading;
      animate(dt);
      // camera feel: pull back + widen while sprinting
      const sp = smooth(3.5, 6.2, player.speed);
      const cp = player.cameraProfile;
      cp.distance += (3.7 + sp * 0.75 - cp.distance) * Math.min(1, dt * 3);
      cp.lookHeight += (1.42 - sp * 0.08 - cp.lookHeight) * Math.min(1, dt * 3);
      if (ctx.cameraRig && ctx.cameraRig.target === player) ctx.cameraRig.fovKick += (sp * 7 - ctx.cameraRig.fovKick) * Math.min(1, dt * 3);
    },
    dispose() {
      scene.remove(object);
      built.mesh.geometry.dispose();
      built.material.dispose();
      world.removeCharacterController(controller);
      world.removeRigidBody(rigidBody);
    },
  };

  function finishAction(stopped) {
    const a = action;
    action = null;
    player.locked = false;
    if (a?.name === 'enterVehicle' && !stopped && a.opts.hideOnSeat !== false) {
      /* the vehicles system decides visibility via setActive */
    }
    a?.resolve?.(!stopped);
  }

  function animate(dt) {
    const v = player.speed;
    const { f } = gaitParams(v, ar.legLen);
    const turnStep = clamp(Math.abs(anim.turnRate || 0) / 3, 0, 1) * (1 - smooth(0.3, 0.8, v));
    anim.stepping += ((v > 0.05 ? 1 : turnStep > 0.15 ? 1 : 0) - anim.stepping) * Math.min(1, dt * 6);
    const rate = v > 0.05 ? f : turnStep > 0.15 ? 1.6 : 0;
    const prev = anim.phase;
    anim.phase = (anim.phase + rate * dt) % 1;
    anim.idleT += dt;
    // footsteps at heel strike
    if (player.grounded && rate > 0 && dt > 0) {
      for (let i = 0; i < 2; i++) {
        const o = i * 0.5;
        const a0 = (prev + o) % 1, a1 = (anim.phase + o) % 1;
        if (a1 < a0) {
          const side = i === 0 ? -1 : 1;
          const fx = player.position.x + Math.cos(player.heading) * side * 0.1;
          const fz = player.position.z - Math.sin(player.heading) * side * 0.1;
          ctx.events.emit('player:footstep', { surface: surfaceAt(ctx, fx, player.position.y, fz), position: new THREE.Vector3(fx, player.position.y, fz), foot: side < 0 ? 'left' : 'right', speed: v, intensity: clamp(0.3 + v / 7, 0.3, 1) });
        }
      }
    }
    // turning lean
    anim.turnLean += (clamp((anim.turnRate || 0) * v * 0.012, -0.18, 0.18) - anim.turnLean) * Math.min(1, dt * 5);
    // base locomotion
    const crouch = anim.land > 0 ? anim.land * 0.13 * Math.sin(Math.min(1, anim.land) * Math.PI * 0.5) : 0;
    anim.land = Math.max(0, anim.land - dt * 3.2);
    locomotion(pose, ar, { phase: anim.phase, speed: v, idleT: anim.idleT, style: PLAYER_GAIT(crouch), turnLean: anim.turnLean, lean: 0, stepping: Math.max(anim.stepping, smooth(0.04, 0.5, v)) });
    // air / landing
    const inAir = !player.grounded && airTime > 0.08;
    anim.air += ((inAir ? 1 : 0) - anim.air) * Math.min(1, dt * (inAir ? 10 : 14));
    if (anim.air > 0.01) {
      clipAir(tmp, ar, player.velocity.y, anim.idleT);
      blendPose(pose, pose, tmp, anim.air);
    }
    // idle while standing still: every stop opens on a look at the watch and then along the street,
    // then cycles stances (one hand in a pocket, arms folded, both hands in the pockets, arms
    // free), cross-faded, each with its own slow drift so nothing reads as a held pose
    const still = v < 0.05 && player.grounded && !action && anim.air < 0.05;
    anim.stillT = still ? (anim.stillT || 0) + dt : 0;
    {
      const OPEN = 7, cyc = 9, k = anim.stillT - 0.12, it = anim.idleT;
      if (k > 0 && k < OPEN) {
        over.copy(pose);
        // left wrist up in front of the chest, the watch face turned to the eyes; the right arm
        // loose, swinging a little with the weight shift
        const up = smooth(0.05, 0.7, k) * (1 - smooth(3.1, 3.9, k));
        const d = 0.04 * Math.sin(it * 1.1);
        setArm(over, -1, lerp(0.16, 0.5 + d, up), lerp(0.24, 0.3, up), lerp(0.72, 1.75 + d, up), lerp(-0.25, -0.9, up), lerp(0.15, -0.2, up), 0.42, lerp(0.02, 0.06, up), lerp(0.12, 0.62, up));
        setArm(over, 1, 0.12 + 0.09 * Math.sin(it * 0.83 + 0.6), 0.27 + 0.03 * Math.sin(it * 0.5), 0.62 + 0.14 * Math.sin(it * 0.83 + 1.4), -0.3, 0.16, 0.5, 0.02, 0.12);
        blendPose(pose, pose, over, smooth(0, 0.45, k) * (1 - smooth(OPEN - 0.8, OPEN, k)), ARMS_MASK);
        // the head drops to the wrist, then turns to look down the street one way and the other
        const look = smooth(3.4, 4.4, k) * (1 - smooth(OPEN - 1, OPEN, k));
        const yaw = -up * 0.15 + look * 0.7 * Math.sin((k - 3.4) * 0.75);
        applyLook(pose, yaw, up * 0.45 - look * 0.03, 1);
      } else if (k >= OPEN) {
        const kk = k - OPEN, ph = kk % cyc, vi = Math.floor(kk / cyc) % 4;
        const w = smooth(0, 0.7, ph) * (1 - smooth(cyc - 0.7, cyc, ph));
        if (vi !== 3 && w > 0.001) {
          over.copy(pose);
          if (vi === 2) clipPockets(over, it, ar.idle);
          else if (vi === 1) clipCrossed(over, it, ar.idle);
          else {
            // one hand in a pocket; the other arm relaxed, not hanging: elbow soft, the hand a little
            // forward of the thigh and clear of the hip, drifting with the weight shift
            clipPockets(over, it, ar.idle, 1);
            setArm(over, -1, 0.15 + 0.07 * Math.sin(it * 0.61), 0.31 + 0.03 * Math.sin(it * 0.43 + 1), 0.78 + 0.12 * Math.sin(it * 0.77), -0.28, 0.18, 0.55, 0.02, 0.14);
          }
          blendPose(pose, pose, over, w, ARMS_MASK);
        }
        // a look around now and then
        const g = Math.sin(it * 0.29) * Math.max(0, Math.sin(it * 0.11 + 1));
        applyLook(pose, g * 0.8, -0.02, 1);
      }
    }
    // actions
    if (action) {
      const a = action;
      a.t += dt;
      const k = a.t;
      over.copy(pose);
      let w = 1;
      switch (a.name) {
        case 'wave': clipWave(over, k); blendPose(pose, pose, over, envelope(a), RIGHT_ARM_MASK); break;
        case 'phone': clipPhone(over, k); blendPose(pose, pose, over, envelope(a), UPPER_MASK); break;
        case 'call': clipCall(over, k); blendPose(pose, pose, over, envelope(a), UPPER_MASK); break;
        case 'talk': clipTalk(over, k, 1); blendPose(pose, pose, over, envelope(a), UPPER_MASK); break;
        case 'photo': clipPhoto(over, k); blendPose(pose, pose, over, envelope(a), UPPER_MASK); break;
        case 'coffee': clipCoffee(over, k); blendPose(pose, pose, over, envelope(a), RIGHT_ARM_MASK); break;
        case 'sit': clipSit(over, ar, k, a.opts.seatH ?? 0.45, 0); blendPose(pose, pose, over, smooth(0, 0.6, k)); break;
        case 'drive': clipDrive(over, ar, a.opts.steer ? a.opts.steer() : 0, k); pose.copy(over); break;
        case 'enterVehicle': {
          const s = clamp(k / a.dur, 0, 1);
          clipEnterVehicle(over, ar, s);
          pose.copy(over);
          // root motion: step to the door, then slide into the seat
          const p1 = smooth(0, 0.3, s), p2 = smooth(0.3, 0.95, s);
          const x = a.from.x + (a.door.x - a.from.x) * p1 + (a.to.x - a.door.x) * p2;
          const z = a.from.z + (a.door.z - a.from.z) * p1 + (a.to.z - a.door.z) * p2;
          const y = a.from.y + (a.to.y - a.from.y) * p2;
          let dh = a.toH - a.fromH;
          dh = Math.atan2(Math.sin(dh), Math.cos(dh));
          player.heading = a.fromH + dh * smooth(0.15, 0.7, s);
          player.teleportSoft(x, y, z);
          break;
        }
        case 'exitVehicle': {
          const s = clamp(k / a.dur, 0, 1);
          clipEnterVehicle(over, ar, 1 - s);
          pose.copy(over);
          break;
        }
        case 'knockdown': {
          const fall = smooth(0, 0.55, k);
          if (k < 2.0) {
            clipDown(over, ar, fall, a.dir, k);
          } else {
            clipGetUp(over, ar, clamp((k - 2.0) / 1.2, 0, 1), a.dir);
          }
          pose.copy(over);
          break;
        }
        case 'getUp': clipGetUp(over, ar, clamp(k / a.dur, 0, 1), 1); pose.copy(over); break;
        default: w = 0;
      }
      if (k >= a.dur) finishAction(false);
      void w;
    }
    // head look toward where the camera is looking
    const cy = ctx.cameraRig ? ctx.cameraRig.yaw : player.heading;
    let rel = cy - player.heading;
    rel = Math.atan2(Math.sin(rel), Math.cos(rel));
    const canLook = !action?.full && player.grounded;
    const lw = canLook ? (1 - smooth(2.0, 2.7, Math.abs(rel))) * (1 - smooth(3, 6, v) * 0.6) : 0;
    anim.lookYaw += (clamp(rel, -1.0, 1.0) - anim.lookYaw) * Math.min(1, dt * 4);
    anim.look += (lw - anim.look) * Math.min(1, dt * 3);
    const cp = ctx.cameraRig ? -(ctx.cameraRig.pitch - 0.15) * 0.6 : 0;
    applyLook(pose, anim.lookYaw, cp, anim.look * 0.75);
    applyPose();
  }
  function envelope(a) {
    const inn = smooth(0, 0.3, a.t);
    const out = a.dur === Infinity ? 1 : 1 - smooth(a.dur - 0.35, a.dur, a.t);
    return inn * out;
  }
  player.teleportSoft = (x, y, z) => {
    player.position.set(x, y, z);
    rigidBody.setNextKinematicTranslation({ x, y: y + halfHeight + radius, z });
    object.position.copy(player.position);
  };
  function applyPose() {
    const bones = built.bones;
    for (let i = 0; i < NB; i++) bones[i].quaternion.fromArray(pose.q, i * 4);
    bones[B.hips].position.set(hipsBind.x + pose.hip[0], hipsBind.y + pose.hip[1], hipsBind.z + pose.hip[2]);
  }
  ctx.events?.on?.('view:applied', (v) => {
    player.demo = v.characters?.move || null;
  });
  void ARMS_MASK;
  void clipTalk;
  return player;
}
