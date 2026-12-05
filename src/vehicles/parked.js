import { RNG } from '../core/rng.js';
import { TYPES, PARKED_MIX } from './specs.js';
import { VehicleBody } from './dynamics.js';

// Kerbside parked cars. Slots are derived once from the outer driving lanes of streets/avenues
// wherever lots front the street (no parking along parks, water, bridges, intersections or
// hydrants). Cars stream in/out around ctx.focus; the ones near the player get sleeping dynamic
// bodies so they can be shunted (and their new pose is remembered) or taken by the player.

const CELL = 50;

export function createParked(ctx, vs) {
  const net = vs.net;
  const world = ctx.world || {};
  const S = ctx.quality.settings;
  const maxCars = Math.round((S.trafficCount ?? 30) * 1.7);
  const R = Math.min(170, (S.drawDistance ?? 750) * 0.16 + 40);
  const R_PHYS = 55;
  const rng = new RNG('parked-v1');
  const slots = [];
  const grid = new Map();

  // lot frontage lookup
  const lotGrid = new Map();
  for (const lot of world.lots || []) {
    const f = lot.front;
    if (!f) continue;
    const mx = (f.a.x + f.b.x) / 2, mz = (f.a.z + f.b.z) / 2;
    const n = Math.max(1, Math.ceil(Math.hypot(f.b.x - f.a.x, f.b.z - f.a.z) / 6));
    for (let k = 0; k <= n; k++) {
      const x = f.a.x + ((f.b.x - f.a.x) * k) / n, z = f.a.z + ((f.b.z - f.a.z) * k) / n;
      const key = `${Math.floor(x / 20)},${Math.floor(z / 20)}`;
      if (!lotGrid.has(key)) lotGrid.set(key, []);
      lotGrid.get(key).push(x, z);
    }
    void mx;
    void mz;
  }
  const frontsNear = (x, z, r) => {
    const c0 = Math.floor((x - r) / 20), c1 = Math.floor((x + r) / 20), d0 = Math.floor((z - r) / 20), d1 = Math.floor((z + r) / 20);
    for (let i = c0; i <= c1; i++) for (let j = d0; j <= d1; j++) {
      const a = lotGrid.get(`${i},${j}`);
      if (!a) continue;
      for (let k = 0; k < a.length; k += 2) if (Math.hypot(a[k] - x, a[k + 1] - z) < r) return true;
    }
    return false;
  };
  const hydrants = (world.slots && world.slots.hydrant) || [];
  const hydrantNear = (x, z) => hydrants.some((h) => Math.abs(h.x - x) < 4 && Math.abs(h.z - z) < 4);
  const isWater = world.isWater || (() => false);

  const p = { x: 0, z: 0, y: 0, tx: 0, tz: 0 };
  for (const lane of net.lanes) {
    if (!lane.outer || lane.bridge || lane.type === 'highway' || lane.type === 'lane') continue;
    const curb = lane.perDir >= 2 ? lane.laneW / 2 : lane.roadWidth / 2 - lane.offset;
    if (curb < 0.9) continue;
    let any = false;
    let s = 14;
    while (s < lane.len - 14) {
      net.sample(lane, s, p);
      const nx = -p.tz, nz = p.tx;
      const type = rng.weighted(PARKED_MIX);
      const spec = TYPES[type];
      const half = 0.95;
      const off = curb - half - 0.22;
      const x = p.x + nx * off, z = p.z + nz * off;
      const step = spec.L + rng.float(1.0, 2.6);
      // keep clear of crossings: any lane of another road nearby
      let crossing = false;
      for (const [l2, i] of net.near(x, z, 16)) {
        if (l2.road === lane.road) continue;
        const a = l2.pts[i - 1], b = l2.pts[i];
        const dx = b.x - a.x, dz = b.z - a.z;
        const L2 = dx * dx + dz * dz || 1;
        let t = ((x - a.x) * dx + (z - a.z) * dz) / L2;
        t = Math.max(0, Math.min(1, t));
        if (Math.hypot(x - (a.x + dx * t), z - (a.z + dz * t)) < l2.roadWidth / 2 + 7) {
          crossing = true;
          break;
        }
      }
      const occupied = rng.bool(0.74);
      if (!crossing && occupied && frontsNear(x, z, 14) && !hydrantNear(x, z) && !isWater(x, z)) {
        const colors = spec.colors;
        const col = colors[rng.int(0, colors.length - 1)];
        const metal = rng.bool(spec.metallic ? 0.65 : 0) ? spec.metallic + rng.float(-0.1, 0.25) : 0;
        const slot = { x, z, yaw: Math.atan2(-p.tx, -p.tz) + (rng.bool(0.5) ? 0 : 0), type, paint: [col[0], col[1], col[2], metal], plate: rng.int(0, 7), dirt: rng.float(0, 0.5), car: null, gone: false };
        slots.push(slot);
        const key = `${Math.floor(x / CELL)},${Math.floor(z / CELL)}`;
        if (!grid.has(key)) grid.set(key, []);
        grid.get(key).push(slot);
        any = true;
      }
      s += step;
    }
    if (any) lane.parking = lane.perDir >= 2 ? 'dedicated' : 'shared';
  }

  const live = new Set();
  let timer = 0;

  function spawn(slot) {
    const car = vs.makeCar(slot.type, { paint: slot.paint, plate: slot.plate, dirt: slot.dirt });
    car.role = 'parked';
    car.slot = slot;
    car.x = slot.x;
    car.z = slot.z;
    car.y = world.groundHeight ? world.groundHeight(slot.x, slot.z) : 0;
    car.yaw = slot.yaw;
    car.groundY = car.y;
    car.light[3] = 16; // engine off
    car.updateMatrixFromPose();
    slot.car = car;
    live.add(car);
  }
  function despawn(car) {
    const slot = car.slot;
    if (car.body) {
      const t = car.body.body.translation();
      slot.x = t.x;
      slot.z = t.z;
      slot.yaw = car.yaw;
      vs.unregisterBody(car);
      car.body.dispose();
      car.body = null;
    }
    slot.car = null;
    live.delete(car);
    vs.releaseCar(car);
  }

  const api = {
    slots,
    live,
    /** Called when the player takes a parked car: it leaves the parking system for good. */
    release(car) {
      if (!live.has(car)) return;
      live.delete(car);
      if (car.slot) {
        car.slot.gone = true;
        car.slot.car = null;
      }
      car.slot = null;
    },
    near(x, z, r) {
      for (const c of live) if (Math.abs(c.x - x) < r + 2.5 && Math.abs(c.z - z) < r + 2.5 && Math.hypot(c.x - x, c.z - z) < r + 2.4) return true;
      return false;
    },
    update(dt, force = false) {
      timer -= dt;
      if (timer > 0 && !force) return;
      timer = 0.35;
      const f = ctx.focus || ctx.engine.camera.position;
      for (const car of [...live]) {
        const d = Math.hypot(car.x - f.x, car.z - f.z);
        if (d > R * 1.2) despawn(car);
      }
      // nearest free slots first
      const cands = [];
      const c0 = Math.floor((f.x - R) / CELL), c1 = Math.floor((f.x + R) / CELL), d0 = Math.floor((f.z - R) / CELL), d1 = Math.floor((f.z + R) / CELL);
      for (let i = c0; i <= c1; i++) for (let j = d0; j <= d1; j++) {
        const a = grid.get(`${i},${j}`);
        if (!a) continue;
        for (const s of a) {
          if (s.car || s.gone) continue;
          const d = Math.hypot(s.x - f.x, s.z - f.z);
          if (d < R) cands.push([d, s]);
        }
      }
      cands.sort((a, b) => a[0] - b[0]);
      const pv = vs.current;
      for (const [, s] of cands) {
        if (live.size >= maxCars) break;
        if (pv && Math.hypot(s.x - pv.x, s.z - pv.z) < 7) continue;
        spawn(s);
      }
      // physics bodies for cars near the player
      const pp = vs.current || ctx.player?.position || f;
      for (const car of live) {
        const d = Math.hypot(car.x - pp.x, car.z - pp.z);
        if (d < R_PHYS && !car.body) {
          car.body = new VehicleBody(ctx, car.model, { x: car.x, y: car.y, z: car.z, heading: car.yaw }, 'parked');
          car.body.body.sleep();
          vs.registerBody(car);
        } else if (d > R_PHYS + 20 && car.body) {
          const t = car.body.body.translation();
          car.slot.x = t.x;
          car.slot.z = t.z;
          car.slot.yaw = car.yaw;
          vs.unregisterBody(car);
          car.body.dispose();
          car.body = null;
        }
      }
    },
    clear() {
      for (const car of [...live]) despawn(car);
    },
  };
  return api;
}
