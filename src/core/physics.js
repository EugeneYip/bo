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
  return { RAPIER, world };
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
