// Rapier physics wrapper. One world for the whole city.
// Collision groups (16-bit membership << 16 | filter):
export const GROUP = {
  STATIC: 1 << 0, // ground, buildings, landmarks
  PROP: 1 << 1, // knockable props (cones, bins, hydrants)
  PLAYER: 1 << 2,
  VEHICLE: 1 << 3,
  PED: 1 << 4,
  TRIGGER: 1 << 5,
  CAMERA: 1 << 6,
};

export function groups(member, filter) {
  return ((member & 0xffff) << 16) | (filter & 0xffff);
}

let RAPIER = null;

export async function initPhysics() {
  const mod = await import('@dimforge/rapier3d-compat');
  RAPIER = mod.default || mod;
  await RAPIER.init();
  const world = new RAPIER.World({ x: 0, y: -9.81, z: 0 });
  world.timestep = 1 / 60;
  trimStepBookkeeping(world);
  return { RAPIER, world };
}

/**
 * [perf] Rapier 0.21's World.step() ends with mapNewSoftBodies(), which re-syncs the JS-side body /
 * collider maps by walking EVERY rigid body and collider through wasm->JS callbacks and building a
 * getAll() array of each set, every step. With the city's ~5.3k fixed bodies and ~9.1k colliders
 * that was 3.0 of the 3.6 ms per step and ~80 MB/s of garbage (GC pauses, >200 ms steps).
 * RigidBodySet.remove() also rescans every collider after each removal.
 *
 * The JS maps are already kept in sync by createRigidBody / createCollider / removeRigidBody /
 * removeCollider (each maps or unmaps its own handles, and removing a body unmaps its colliders and
 * joints explicitly). Nothing here creates objects inside the wasm step (no soft bodies, snapshots or
 * deserialisation), so the per-step walk finds nothing. It is kept as a safety net every 3600 steps
 * (60 s; it is one 10-15 ms step, visible as a hitch every 10 s at the old 600), and on demand via
 * world.resyncMaps().
 */
function trimStepBookkeeping(world) {
  const cols = world.colliders;
  if (typeof world.mapNewSoftBodies !== 'function' || typeof cols?.unmapRemovedColliders !== 'function') return; // other Rapier versions: leave as is
  const fullSync = world.mapNewSoftBodies; // prototype method (World.step is its only caller)
  const noop = () => {};
  let steps = 0;
  const resync = () => {
    delete cols.unmapRemovedColliders; // back to the prototype's full scan for this one pass
    try {
      fullSync.call(world);
    } finally {
      cols.unmapRemovedColliders = noop;
    }
  };
  cols.unmapRemovedColliders = noop; // redundant after RigidBodySet.remove() unmapped the body's colliders
  world.mapNewSoftBodies = () => {
    if (++steps >= 3600) {
      steps = 0;
      resync();
    }
  };
  world.resyncMaps = resync;
}

export function getRapier() {
  return RAPIER;
}

/** Add an axis-aligned or rotated static box. center: Vector3-like, half: {x,y,z}, rotY radians. */
export function addStaticBox(physics, center, half, rotY = 0, group = GROUP.STATIC) {
  const { RAPIER, world } = physics;
  const body = world.createRigidBody(
    RAPIER.RigidBodyDesc.fixed().setTranslation(center.x, center.y, center.z).setRotation(quatY(rotY)),
  );
  const desc = RAPIER.ColliderDesc.cuboid(half.x, half.y, half.z).setCollisionGroups(groups(group, 0xffff)).setFriction(0.8);
  world.createCollider(desc, body);
  return body;
}

/** Static collider from triangle soup (Float32Array positions, Uint32Array indices). Use sparingly. */
export function addStaticTrimesh(physics, positions, indices, group = GROUP.STATIC) {
  const { RAPIER, world } = physics;
  const body = world.createRigidBody(RAPIER.RigidBodyDesc.fixed());
  const desc = RAPIER.ColliderDesc.trimesh(positions, indices).setCollisionGroups(groups(group, 0xffff));
  world.createCollider(desc, body);
  return body;
}

export function quatY(rad) {
  return { x: 0, y: Math.sin(rad / 2), z: 0, w: Math.cos(rad / 2) };
}
