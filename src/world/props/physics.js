import * as THREE from 'three';
import { GROUP, groups, quatY } from '../../core/physics.js';

// Prop physics.
//  * Static props (lamps, signal poles, fences, shelters, headhouses...) get fixed colliders at load.
//    Membership GROUP.PROP so a camera ray filtered to GROUP.STATIC ignores thin poles.
//  * Knockable props (hydrants, cones, drums, barricades, bins, benches, news boxes, meters, café
//    furniture, bikes) stay plain instances until something fast comes close. Then a sleeping
//    Rapier dynamic body is spawned at the instance transform and the instance is hidden; Rapier
//    wakes it on contact. Bodies that never moved are folded back into instances; knocked-over
//    props are reset when far from the player and out of sight. Pool size is capped.

const _m = new THREE.Matrix4();
const _q = new THREE.Quaternion();
const _p = new THREE.Vector3();
const _s = new THREE.Vector3(1, 1, 1);
const _e = new THREE.Euler();

// mass (kg) per knockable layer; light props are also pushed by the player on foot
const MASS = {
  hydrant: 160, cone: 4, drum: 14, barricade: 18, compactor: 90, compactorBlue: 90, bench: 55, newsrowA: 45, newsrowB: 45, mailbox: 70,
  meter: 25, paystation: 110, cafeTable: 12, cafeChair: 5, bike: 18, signStand: 9, aframe: 6, trashBags: 9,
};

export function createPropPhysics(ctx, layers, knockables, opts = {}) {
  const { RAPIER, world } = ctx.physics;
  const maxActive = opts.maxActive ?? 48;
  const staticBodies = [];

  function addStatic(c) {
    const body = world.createRigidBody(RAPIER.RigidBodyDesc.fixed().setTranslation(c.x, c.y + (c.kind === 'cyl' ? c.h / 2 : 0), c.z).setRotation(quatY(c.rot || 0)));
    const desc = c.kind === 'cyl' ? RAPIER.ColliderDesc.cylinder(c.h / 2, c.r) : RAPIER.ColliderDesc.cuboid(c.hx, c.hy, c.hz);
    desc.setCollisionGroups(groups(GROUP.PROP, 0xffff)).setFriction(0.6).setRestitution(0.1);
    world.createCollider(desc, body);
    staticBodies.push(body);
  }

  // shape per knockable layer from its LOD0 geometry bounds (above-ground part only)
  const shapes = {};
  for (const key of Object.keys(MASS)) {
    const L = layers[key];
    if (!L) continue;
    const bb = L.lods[0].geometry.boundingBox;
    const minY = Math.max(0, bb.min.y);
    const hx = Math.max(0.05, (bb.max.x - bb.min.x) / 2), hz = Math.max(0.05, (bb.max.z - bb.min.z) / 2), hy = Math.max(0.05, (bb.max.y - minY) / 2);
    shapes[key] = { hx, hy, hz, cx: (bb.max.x + bb.min.x) / 2, cy: minY + hy, cz: (bb.max.z + bb.min.z) / 2 };
  }

  // spatial hash of knockables
  const CELL = 8;
  const grid = new Map();
  const items = [];
  for (const k of knockables) {
    if (!shapes[k.layer]) continue;
    const L = layers[k.layer];
    const e = L.mats.subarray(k.id * 16, k.id * 16 + 16);
    const item = { layer: k.layer, id: k.id, x: e[12], y: e[13], z: e[14], rot: Math.atan2(e[8], e[10]), body: null, since: 0, moved: false, slot: k.slot || null };
    items.push(item);
    const key = Math.floor(item.x / CELL) * 92821 + Math.floor(item.z / CELL);
    let c = grid.get(key);
    if (!c) grid.set(key, (c = []));
    c.push(item);
  }

  // dynamic render meshes (one small InstancedMesh per knockable layer)
  const dyn = {};
  for (const key of Object.keys(shapes)) {
    const L = layers[key];
    const mesh = new THREE.InstancedMesh(L.lods[0].geometry, L.material, maxActive);
    mesh.name = `props:${key}:dynamic`;
    mesh.count = 0;
    mesh.frustumCulled = false;
    mesh.castShadow = true;
    mesh.receiveShadow = true;
    mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    ctx.engine.scene.add(mesh);
    dyn[key] = mesh;
  }

  const active = [];
  // [perf] keyed by the body objects: a handle is a float64, and reading it for thousands of bodies
  // every other step boxed a heap number each time (~2.5 MB/s of garbage)
  const ownBodies = new WeakSet();
  const fixedBodies = new WeakSet();
  const lastPos = new WeakMap(); // by body object: despawned traffic bodies drop out (was a growing Map)
  let stepN = 0;
  const movers = []; // [body, handle, ...] candidates for the fast-mover scan
  let moversAt = -1;

  // the prop's contact blob stays under the resting instance only
  function blob(item, hide) {
    const c = layers.contact, ci = layers[item.layer].contactOf?.[item.id];
    if (!c || ci == null || ci < 0) return;
    c.hidden[ci] = hide;
    c.needsRefresh = true;
  }

  function activate(item, time) {
    if (active.length >= maxActive) {
      // recycle the oldest resting body
      let oldest = null;
      for (const a of active) if (!oldest || a.since < oldest.since) oldest = a;
      if (!oldest) return;
      deactivate(oldest);
    }
    const sh = shapes[item.layer];
    const cos = Math.cos(item.rot), sin = Math.sin(item.rot);
    const ox = sh.cx * cos + sh.cz * sin, oz = -sh.cx * sin + sh.cz * cos;
    const desc = RAPIER.RigidBodyDesc.dynamic()
      .setTranslation(item.x + ox, item.y + sh.cy + 0.002, item.z + oz)
      .setRotation(quatY(item.rot))
      .setLinearDamping(0.25)
      .setAngularDamping(0.5)
      .setCanSleep(true)
      .setSleeping(true);
    const body = world.createRigidBody(desc);
    const vol = sh.hx * sh.hy * sh.hz * 8;
    const col = RAPIER.ColliderDesc.cuboid(sh.hx, sh.hy, sh.hz)
      .setDensity(MASS[item.layer] / vol)
      .setFriction(0.7)
      .setRestitution(0.15)
      .setCollisionGroups(groups(GROUP.PROP, 0xffff));
    world.createCollider(col, body);
    item.body = body;
    item.since = time;
    item.moved = false;
    ownBodies.add(body);
    layers[item.layer].hidden[item.id] = 1;
    layers[item.layer].needsRefresh = true;
    blob(item, 1);
    active.push(item);
  }

  function deactivate(item) {
    if (item.body) {
      ownBodies.delete(item.body);
      world.removeRigidBody(item.body);
    }
    item.body = null;
    item.moved = false;
    if (item.slot) item.slot.placed = true;
    layers[item.layer].hidden[item.id] = 0;
    layers[item.layer].needsRefresh = true;
    blob(item, 0);
    const i = active.indexOf(item);
    if (i >= 0) active.splice(i, 1);
  }

  function nearby(x, z, r, cb) {
    const x0 = Math.floor((x - r) / CELL), x1 = Math.floor((x + r) / CELL);
    const z0 = Math.floor((z - r) / CELL), z1 = Math.floor((z + r) / CELL);
    for (let i = x0; i <= x1; i++) {
      for (let j = z0; j <= z1; j++) {
        const c = grid.get(i * 92821 + j);
        if (!c) continue;
        for (const it of c) if (Math.abs(it.x - x) < r && Math.abs(it.z - z) < r) cb(it);
      }
    }
  }

  const api = {
    name: 'props-physics',
    staticCount: 0,
    get activeCount() {
      return active.length;
    },
    buildStatics(colliders) {
      for (const c of colliders) addStatic(c);
      api.staticCount = staticBodies.length;
    },
    /** Called at 60 Hz. */
    fixedUpdate(dt, time, focus, camera) {
      stepN++;
      if (stepN % 2 === 0 && items.length) {
        // find fast movers (vehicles: heavy dynamic bodies; any kinematic body: player / AI)
        // [perf] the city has thousands of fixed bodies: the candidate list (non-fixed bodies that are
        // not our own props) is rebuilt from the whole body set twice a second, not every other step
        if (stepN - moversAt >= 30 || moversAt < 0) {
          moversAt = stepN;
          movers.length = 0;
          world.bodies.forEach((b) => {
            if (ownBodies.has(b) || fixedBodies.has(b)) return;
            if (b.isFixed()) {
              fixedBodies.add(b); // a fixed body never changes type
              return;
            }
            movers.push(b, b.handle);
          });
        }
        for (let i = 0; i < movers.length; i += 2) {
          const b = movers[i];
          if (ownBodies.has(b) || world.bodies.get(movers[i + 1]) !== b) continue; // removed since the rebuild
          const dynamic = b.isDynamic();
          if (!dynamic && !b.isKinematic()) continue;
          if (dynamic && b.mass() < 250) continue;
          const t = b.translation();
          let speed;
          if (dynamic) {
            const v = b.linvel();
            speed = Math.hypot(v.x, v.z);
          } else {
            const lp = lastPos.get(b);
            speed = lp ? Math.hypot(t.x - lp.x, t.z - lp.z) / (dt * 2) : 0;
            if (lp) {
              lp.x = t.x;
              lp.z = t.z;
            } else lastPos.set(b, { x: t.x, z: t.z });
          }
          if (speed > 70) continue; // a teleport, not a vehicle
          const heavy = dynamic || speed > 7; // kinematic + fast = AI vehicle
          if (speed < (heavy ? 1.0 : 0.6)) continue;
          const r = heavy ? 3.6 + speed * 0.12 : 1.3;
          nearby(t.x, t.z, r, (it) => {
            if (it.body) return;
            if (!heavy && MASS[it.layer] > 30) return;
            activate(it, time);
          });
        }
      }
    },
    /** Called per frame: sync dynamic meshes, retire bodies. */
    update(time, focus, frustum) {
      for (const key in dyn) dyn[key].count = 0;
      for (let i = active.length - 1; i >= 0; i--) {
        const it = active[i];
        const b = it.body;
        const t = b.translation();
        const r = b.rotation();
        const sh = shapes[it.layer];
        _q.set(r.x, r.y, r.z, r.w);
        // body centre -> model origin
        _p.set(-sh.cx, -sh.cy, -sh.cz).applyQuaternion(_q).add(t);
        if (!it.moved) {
          const d = Math.hypot(_p.x - it.x, _p.y - it.y, _p.z - it.z);
          if (d > 0.05 || !b.isSleeping()) it.moved = d > 0.05 || it.moved;
          if (it.moved && it.slot) it.slot.placed = false; // nobody sits on a toppled bench
        }
        const far = Math.hypot(t.x - focus.x, t.z - focus.z);
        if (b.isSleeping() && !it.moved && time - it.since > 1.5) {
          deactivate(it);
          continue;
        }
        if (it.moved && far > 90 && b.isSleeping()) {
          deactivate(it); // the city tidies up behind you
          continue;
        }
        if (t.y < -20) {
          deactivate(it);
          continue;
        }
        const mesh = dyn[it.layer];
        _m.compose(_p, _q, _s);
        mesh.setMatrixAt(mesh.count++, _m);
      }
      for (const key in dyn) {
        const m = dyn[key];
        m.visible = m.count > 0;
        if (m.count) m.instanceMatrix.needsUpdate = true;
      }
    },
    dispose() {
      for (const a of [...active]) deactivate(a);
      for (const b of staticBodies) world.removeRigidBody(b);
      staticBodies.length = 0;
      for (const key in dyn) {
        dyn[key].removeFromParent();
        dyn[key].dispose();
      }
    },
  };
  return api;
}

export { _e };
