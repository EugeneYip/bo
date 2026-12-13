import { RNG } from '../core/rng.js';
import { TYPES, PARKED_MIX, pickPaint } from './specs.js';
import { VehicleBody } from './dynamics.js';
import { VIEWS } from '../core/views.js';

// Kerbside parked cars. Slots are derived once from the outer driving lanes of streets/avenues
// wherever lots front the street (no parking along parks, water, bridges, intersections or
// hydrants). Cars stream in/out around ctx.focus; the ones near the player get sleeping dynamic
// bodies so they can be shunted (and their new pose is remembered) or taken by the player.

const CELL = 50;
const sm01 = (x) => (x <= 0 ? 0 : x >= 1 ? 1 : x * x * (3 - 2 * x));

export function createParked(ctx, vs) {
  const net = vs.net;
  const world = ctx.world || {};
  const S = ctx.quality.settings;
  const maxCars = Math.round((S.trafficCount ?? 30) * 1.7);
  const R = Math.min(170, (S.drawDistance ?? 750) * 0.16 + 40);
  const R_PHYS = 55;
  const rng = new RNG('parked-v1');
  const CAPTURE = typeof location !== 'undefined' && new URLSearchParams(location.search).has('capture'); // [perf]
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
  const classAt = world.groundClassAt || null;
  const onRoad = (x, z) => !classAt || classAt(x, z) === 'road';
  // keep named view spots clear (the player / camera stands there)
  const keepClear = [];
  for (const v of Object.values(VIEWS)) {
    if (v.player) keepClear.push([v.player.x, v.player.z, 6.5]);
    if (v.vehicle) keepClear.push([v.vehicle.x, v.vehicle.z, 6.3]);
    if (v.camera) keepClear.push([v.camera.pos[0], v.camera.pos[2], 3.0]);
  }
  const nearView = (x, z) => keepClear.some(([vx, vz, r]) => Math.abs(vx - x) < r && Math.abs(vz - z) < r && Math.hypot(vx - x, vz - z) < r);
  // any fixed camera (views, probes), set up live: the lens footprint itself, and the line of sight to a
  // close subject (a car parked across it would hide the subject); the rest of the kerb stays parked up
  const lensPts = [];
  let lensKey = '';
  const SQUASH = 0.012;
  const wrapA = (a) => Math.atan2(Math.sin(a), Math.cos(a));
  const reseat = (car) => {
    const sl = car.slot;
    sl.x = sl.x0;
    sl.z = sl.z0;
    sl.yaw = sl.yaw0;
    car.x = sl.x;
    car.z = sl.z;
    car.yaw = sl.yaw;
    car.y = car.groundY = (world.groundHeight ? world.groundHeight(sl.x, sl.z) : 0) - SQUASH;
    if (car.body) car.body.teleport(car.x, car.y, car.z, car.yaw);
    car.updateMatrixFromPose();
  };
  const inLens = (x, z, L) => lensPts.some(([lx, lz, r]) => Math.hypot(x - lx, z - lz) < r + L * 0.45);
  const setLens = (ov) => {
    lensPts.length = 0;
    if (!ov || !ov.pos) return;
    const [px, , pz] = ov.pos, t = ov.target || ov.pos;
    const td = Math.hypot(t[0] - px, t[2] - pz), fx = td ? (t[0] - px) / td : 0, fz = td ? (t[2] - pz) / td : 0;
    lensPts.push([px, pz, 2.5]);
    if (td < 30) for (let s = 3.5; s <= td - 1; s += 2) lensPts.push([px + fx * s, pz + fz * s, 0.9]);
  };
  const overlaps = (x, z, L) => {
    const cx = Math.floor(x / CELL), cz = Math.floor(z / CELL);
    for (let i = cx - 1; i <= cx + 1; i++) for (let j = cz - 1; j <= cz + 1; j++) {
      const a = grid.get(`${i},${j}`);
      if (!a) continue;
      for (const o of a) if (Math.hypot(o.x - x, o.z - z) < (L + TYPES[o.type].L) / 2 + 0.35) return true;
    }
    return false;
  };
  // neighbours along a kerb never repeat model + colour: the type is re-rolled when it matches the
  // previous car, and the paint steers away from the colours of the last two cars of the same type
  let prev = [];
  const halfWidth = (type) => {
    const hw = TYPES[type].body?.halfW;
    return (hw ? Math.max(...hw.map((q) => q[1])) : 0.92) + 0.02;
  };
  const pickType = () => {
    let type = rng.weighted(PARKED_MIX);
    for (let k = 0; k < 3 && prev.length && type === prev[0].type && (k > 0 || rng.bool(0.8)); k++) type = rng.weighted(PARKED_MIX);
    if (prev.length && type === prev[0].type && (type === 'taxi' || type === 'police' || type === 'van')) type = prev[0].type === 'sedan' ? 'hatch' : 'sedan';
    return type;
  };
  const liveried = [];
  const addSlot = (x, z, yaw, type) => {
    const avoid = prev.map((q) => q.key);
    const pk = pickPaint(rng, type, avoid);
    prev = [{ type, key: pk.key }, ...prev].slice(0, 2);
    const slot = { x, z, yaw, x0: x, z0: z, yaw0: yaw, type, paint: pk.paint, key: pk.key, plate: (rng.int(0, 7), vs.nextPlate()), dirt: rng.float(0, 0.5), car: null, gone: false, livery: 0 };
    if (TYPES[type].liveries) {
      // (no rng draw: the kerb layout stays as it was)
      slot.livery = vs.pickLivery(type, x, z, null, liveried);
      liveried.push(slot);
    }
    slots.push(slot);
    const key = `${Math.floor(x / CELL)},${Math.floor(z / CELL)}`;
    if (!grid.has(key)) grid.set(key, []);
    grid.get(key).push(slot);
    return slot;
  };
  // tram stops (layout's world.streetInfo.tramways; absent without it, so nothing changes there): no
  // parked cars along a platform's span on either side of the street, nor where the platform side's
  // travel lanes swing out round it into the parking lane (its lead and taper).
  let stopBoxes = null;
  const atTramStop = (x, z) => {
    if (stopBoxes === null) {
      stopBoxes = [];
      const tw = ctx.world?.streetInfo?.tramways;
      if (Array.isArray(tw)) for (const L of tw) for (const st of L.stops || []) {
        if (!st.travel || !st.face || !(st.s1 > st.s0)) continue;
        stopBoxes.push({ x: st.x, z: st.z, tx: st.travel.x, tz: st.travel.z, fx: st.face.x, fz: st.face.z, hl: (st.s1 - st.s0) / 2 });
      }
    }
    for (const B of stopBoxes) {
      const ex = x - B.x, ez = z - B.z;
      // along the platform; lat > 0 out past the platform's own kerb (face points from it to its track)
      const al = Math.abs(ex * B.tx + ez * B.tz), lat = -(ex * B.fx + ez * B.fz);
      if (lat > -1 && lat < 16 && al < B.hl + 19) return true;
      if (lat > -26 && lat < 16 && al < B.hl + 3) return true;
    }
    return false;
  };
  // the whole footprint (all four corners) must be road surface, clear of the street-props no-parking
  // zones (hydrants, bus stops, bike docks, cafe kerbs) and of static props
  const _obs = [];
  const propHit = (x, z, tx, tz, L) => {
    const props = ctx.props;
    if (!props || typeof props.obstaclesNear !== 'function') return false;
    _obs.length = 0;
    const list = props.obstaclesNear(x, z, L / 2 + 1.5, _obs) || _obs;
    const hit = (ox, oz, r) => {
      const dx = ox - x, dz = oz - z;
      return Math.abs(dx * tx + dz * tz) < L / 2 + r + 0.2 && Math.abs(-dx * tz + dz * tx) < 0.95 + r + 0.1;
    };
    for (const o of list) {
      if (o.x2 !== undefined) {
        if (hit(o.x, o.z, o.r) || hit(o.x2, o.z2, o.r) || hit((o.x + o.x2) / 2, (o.z + o.z2) / 2, o.r)) return true;
      } else if (hit(o.x, o.z, o.r || 0.2)) return true;
    }
    // solid props (meters, posts, racks, cones) sampled over the footprint: nothing may stand
    // inside the body (a meter must never spear through a hood)
    if (typeof props.solidAt === 'function') {
      const hl = L / 2 + 0.1, hw = 1.0;
      for (let a = -1; a <= 1; a += 0.5) {
        for (const b of [-1, 0, 1]) if (props.solidAt(x + tx * hl * a - tz * hw * b, z + tz * hl * a + tx * hw * b)) return true;
      }
    }
    return false;
  };
  const okSpot = (x, z, tx, tz, L) => {
    const props = ctx.props;
    const hl = L * 0.47, hw = 0.92;
    if (!onRoad(x, z)) return false;
    for (const [a, b] of [[1, 1], [1, -1], [-1, 1], [-1, -1]]) if (!onRoad(x + tx * hl * a - tz * hw * b, z + tz * hl * a + tx * hw * b)) return false;
    if (hydrantNear(x, z) || isWater(x, z) || nearView(x, z) || overlaps(x, z, L)) return false;
    // street-props no-parking circles (hydrants, bus stops, docks, cafe kerbs, every roadwork zone)
    if (props && typeof props.parkingBlocked === 'function' && props.parkingBlocked(x, z, L / 2)) return false;
    // and static obstacles / solid props under the footprint
    return !propHit(x, z, tx, tz, L);
  };

  const edges = net.edges || [];
  if (edges.some((e) => e.layout)) {
    // real road graph: cars hug the kerb inside the edge's parking strip, both sides
    for (const e of edges) {
      // narrow cobbled lanes (Beacon Hill, North End) carry no traffic: park them along one kerb
      const oneSide = !e.parking && e.type === 'lane' && e.width >= 6.4;
      if (!oneSide && (!e.parking || !e.layout || !e.layout.park)) continue;
      if (e.bridge || e.type === 'highway' || !e.pts || e.pts.length < 2) continue;
      const pts = e.pts;
      const cum = [0];
      for (let i = 1; i < pts.length; i++) cum.push(cum[i - 1] + Math.hypot(pts[i].x - pts[i - 1].x, pts[i].z - pts[i - 1].z));
      const len = cum[cum.length - 1];
      // clear of the corners: cars turning in or out (and a wide-swinging player) sweep the first ~15 m
      // past the junction mouth; Beacon Hill lanes are slow and park closer
      const sb = oneSide ? 4 : 13;
      const s0 = (e.setA || 0) + sb, s1 = len - (e.setB || 0) - sb;
      if (s1 - s0 < 6) continue;
      for (const side of oneSide ? [rng.bool() ? 1 : -1] : [1, -1]) {
        const heading = e.oneway ? 1 : side; // two-way: cars face their side's travel direction
        let s = s0 + rng.float(0, 4);
        let seg = 1;
        prev = [];
        // slots are spaced centre to centre by both cars' half lengths, so a long truck after a short
        // car keeps the same bumper gap (spacing by the current car alone jammed them together)
        let nextType = null;
        while (s < s1) {
          while (seg < pts.length - 1 && cum[seg] < s) seg++;
          const a = pts[seg - 1], b = pts[seg];
          const sl = cum[seg] - cum[seg - 1] || 1;
          const u = (s - cum[seg - 1]) / sl;
          const tx = (b.x - a.x) / sl, tz = (b.z - a.z) / sl;
          const type = nextType || pickType();
          const L = TYPES[type].L;
          // a hand's width (16-26 cm) between the kerb face and the widest point of the body, so the
          // tyres never look jammed into the granite
          const lat = e.width / 2 - halfWidth(type) - (rng.bool(0.12) ? rng.float(0.34, 0.52) : rng.float(0.15, 0.32));
          // right of the edge direction is (-tz, tx)
          const x = a.x + (b.x - a.x) * u + -tz * lat * side, z = a.z + (b.z - a.z) * u + tx * lat * side;
          const occupied = rng.bool(oneSide ? 0.78 : 0.66);
          // the kerb must run straight under the whole car: a slot astride a polyline bend would sit
          // at an angle to the kerb it visibly parks against
          let straight = true;
          {
            const tan = (q) => {
              let i = 1;
              while (i < pts.length - 1 && cum[i] < q) i++;
              const l = cum[i] - cum[i - 1] || 1;
              return [(pts[i].x - pts[i - 1].x) / l, (pts[i].z - pts[i - 1].z) / l];
            };
            const ta = tan(s - L * 0.55), tb = tan(s + L * 0.55);
            straight = ta[0] * tb[0] + ta[1] * tb[1] > 0.9965 && ta[0] * tx + ta[1] * tz > 0.9965;
          }
          if (occupied && straight && okSpot(x, z, tx, tz, L)) {
            // nobody parks dead square: a slight toe in or out, now and then a sloppier one
            const yaw = Math.atan2(-tx * heading, -tz * heading) + (rng.bool(0.15) ? rng.float(-0.045, 0.045) : rng.float(-0.02, 0.02));
            addSlot(x, z, yaw, type);
          }
          nextType = pickType();
          s += (L + TYPES[nextType].L) / 2 + (oneSide ? rng.float(0.6, 2.4) : rng.float(0.8, 4.4)) + (rng.bool(oneSide ? 0.06 : 0.14) ? rng.float(4, 12) : 0);
        }
      }
    }
  } else {
    for (const lane of net.lanes) {
      if (!lane.outer || lane.bridge || lane.type === 'highway' || lane.type === 'lane') continue;
      const curb = lane.perDir >= 2 ? lane.laneW / 2 : lane.roadWidth / 2 - lane.offset;
      if (curb < 0.9) continue;
      let any = false;
      let s = 14;
      while (s < lane.len - 14) {
        net.sample(lane, s, p);
        const nx = -p.tz, nz = p.tx;
        const type = pickType();
        const spec = TYPES[type];
        const off = curb - halfWidth(type) - 0.22;
        const x = p.x + nx * off, z = p.z + nz * off;
        const step = spec.L + rng.float(0.8, 3.4) + (rng.bool(0.1) ? rng.float(5, 12) : 0);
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
        if (!crossing && rng.bool(0.68) && frontsNear(x, z, 14) && okSpot(x, z, p.tx, p.tz, spec.L)) {
          addSlot(x, z, Math.atan2(-p.tx, -p.tz) + rng.float(-0.025, 0.025), type);
          any = true;
        }
        s += step;
      }
      if (any) lane.parking = lane.perDir >= 2 ? 'dedicated' : 'shared';
    }
  }

  const live = new Set();
  let timer = 0;

  const slotBlocked = (s) => {
    const props = ctx.props, L = TYPES[s.type].L;
    if (props && typeof props.parkingBlocked === 'function' && props.parkingBlocked(s.x, s.z, L / 2)) return true;
    return propHit(s.x, s.z, -Math.sin(s.yaw), -Math.cos(s.yaw), L);
  };
  const pool = new Map();
  function spawn(slot) {
    let car = pool.get(slot.type)?.pop();
    if (car) {
      vs.cars.add(car);
      for (let k = 0; k < 4; k++) car.paint[k] = slot.paint[k];
      car.misc[0] = slot.plate;
      car.misc[1] = slot.dirt;
      car.misc[2] = 0;
      car.livery = slot.livery;
      car.paintKey = slot.key;
      car.light.fill(0);
      car.body = null;
    } else car = vs.makeCar(slot.type, { paint: slot.paint, plate: slot.plate, dirt: slot.dirt, livery: slot.livery });
    // parked cars dissolve in / out (dithered) over the outer band of their range instead of popping
    car.fadeNear = R;
    car.fadeIn = 0;
    car.paintKey = slot.key;
    car.role = 'parked';
    car.slot = slot;
    car.x = slot.x;
    car.z = slot.z;
    // tyres settle ~1 cm into their contact patch: never a sliver of light under a wheel
    car.y = (world.groundHeight ? world.groundHeight(slot.x, slot.z) : 0) - SQUASH;
    car.yaw = slot.yaw;
    car.groundY = car.y;
    car.light[3] = 16; // engine off
    if (CAPTURE) car.misc[3] = Math.abs(Math.round(slot.x0 * 7 + slot.z0 * 13)) % 1000; // (not the pooled record's)
    car.updateMatrixFromPose();
    slot.car = car;
    live.add(car);
  }
  function despawn(car) {
    const slot = car.slot;
    if (car.body) {
      // a car the player shoved is re-parked while nobody is around: the slot keeps its kerb pose
      vs.unregisterBody(car);
      car.body.dispose();
      car.body = null;
    }
    slot.car = null;
    live.delete(car);
    vs.releaseCar(car);
    car.fadeNear = 0;
    let p = pool.get(car.type);
    if (!p) pool.set(car.type, (p = []));
    if (p.length < 24) p.push(car);
  }
  let lastF = null;

  const api = {
    slots,
    live,
    log: null,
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
      // the subject itself, so a teleport fills the kerbs in the frame the new place first renders
      const ov = ctx.cameraOverride;
      const f = ov ? { x: ov.pos[0], z: ov.pos[2] } : vs.current || (ctx.player?.active ? ctx.player.position : null) || ctx.focus || ctx.engine.camera.position;
      const jumped = !lastF || Math.hypot(f.x - lastF.x, f.z - lastF.z) > 60;
      const lk = ov && ov.pos ? ov.pos.join(',') + (ov.target ? '>' + ov.target.join(',') : '') : '';
      let cut = jumped;
      if (lk !== lensKey) {
        // the camera was just set up: the frame is new, so clearing its lens is never a visible pop
        cut = true;
        lensKey = lk;
        setLens(ov);
        if (lensPts.length) for (const car of [...live]) if (inLens(car.x, car.z, car.spec.L)) despawn(car);
      }
      lastF = { x: f.x, z: f.z };
      if (timer > 0 && !force && !cut) return;
      timer = 0.35;
      // the live quality setting caps the kerb fill; trafficCount 0 (tests, drive checks) means no
      // ambient cars at all, so the kerbs are emptied too
      const cap = Math.min(maxCars, Math.round((ctx.quality.settings.trafficCount ?? 30) * 1.7));
      if (cap <= 0) {
        for (const car of [...live]) despawn(car);
        return;
      }
      // beyond R a parked car is fully dissolved (see fadeNear), so removing it is never visible
      for (const car of [...live]) {
        const d = Math.hypot(car.x - f.x, car.z - f.z);
        if (car.slot && slotBlocked(car.slot) && (jumped || !vs.visibleAt || !vs.visibleAt(car.x, car.z, car.spec.L))) {
          const sl = car.slot;
          despawn(car);
          sl.gone = true;
          continue;
        }
        if (d > R * 1.06) {
          if (api.log) api.log.push({ ev: 'despawn', d: Math.round(d), inView: vs.visibleAt ? vs.visibleAt(car.x, car.z, car.spec.L) : false, fade: 1 });
          despawn(car);
        }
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
          if (d < R * 1.04) cands.push([d, s]);
        }
      }
      cands.sort((a, b) => a[0] - b[0]);
      const pv = vs.current;
      const T = ctx.transit;
      const trams = T && typeof T.trams === 'function' ? T.trams() || [] : null;
      for (const [d, s] of cands) {
        if (live.size >= cap) break;
        if (s.tramStop === undefined) s.tramStop = atTramStop(s.x, s.z);
        if (s.tramStop) {
          s.gone = true;
          continue;
        }
        if (T) {
          if (s.tramRes === undefined) s.tramRes = typeof T.reservationAt === 'function' && !!T.reservationAt(s.x, s.z, 1.2);
          if (s.tramRes) {
            s.gone = true;
            continue;
          }
          if (trams && trams.some((t) => (t.sections || []).some((q) => Math.hypot(q.x - s.x, q.z - s.z) < q.halfLen + 4))) continue;
        }
        if (pv && Math.hypot(s.x - pv.x, s.z - pv.z) < 7) continue;
        if (lensPts.length && inLens(s.x, s.z, TYPES[s.type].L)) continue;
        // slots are picked up just beyond R (fully dissolved) and fade in as they near; inside the band
        // a slot appears only while still dissolved (>=99.7% at 0.99R), or out of view
        if (!jumped && d < R * 0.99 && vs.visibleAt && vs.visibleAt(s.x, s.z, TYPES[s.type].L)) continue;
        if (slotBlocked(s)) {
          s.gone = true;
          continue;
        }
        spawn(s);
        if (api.log && !jumped) api.log.push({ ev: 'spawn', d: Math.round(d), inView: vs.visibleAt ? vs.visibleAt(s.x, s.z, TYPES[s.type].L) : false, fade: +sm01((d - R * 0.8) / (R * 0.2)).toFixed(3) });
      }
      // physics bodies for cars near the player
      const pp = vs.current || ctx.player?.position || f;
      for (const car of live) {
        const d = Math.hypot(car.x - pp.x, car.z - pp.z);
        // immovable (kinematic) unless the player's car is close: traffic clipping a corner, peds or a
        // knocked prop can never shove a parked car askew; the player's own hits still push it
        const pc = vs.current;
        const mode = pc && Math.hypot(pc.x - car.x, pc.z - car.z) < car.spec.L + 18 ? 'parked' : 'kinematic';
        if (d < R_PHYS && !car.body) {
          car.body = new VehicleBody(ctx, car.def, { x: car.x, y: car.y, z: car.z, heading: car.yaw }, mode);
          if (mode === 'parked') car.body.body.sleep();
          vs.registerBody(car);
        } else if (car.body && car.body.mode !== mode && d < R_PHYS) {
          vs.unregisterBody(car); // wheel colliders come and go with the mode
          car.body.setMode(mode);
          vs.registerBody(car);
          if (mode === 'parked') car.body.body.sleep();
        } else if (d > R_PHYS + 20 && car.body) {
          vs.unregisterBody(car);
          car.body.dispose();
          car.body = null;
        }
        // knocked askew (the player's bumper, a traffic car's corner): once it is out of sight and
        // nothing is touching it, it is back square at the kerb (a view cut re-seats it at once)
        const sl = car.slot;
        if (sl && (Math.abs(wrapA(car.yaw - sl.yaw0)) > 0.05 || Math.hypot(car.x - sl.x0, car.z - sl.z0) > 0.35)) {
          const pd = pc ? Math.hypot(pc.x - car.x, pc.z - car.z) : 1e9;
          if (cut || (pd > car.spec.L + 6 && (!vs.visibleAt || !vs.visibleAt(car.x, car.z, car.spec.L)))) reseat(car);
        }
      }
    },
    clear() {
      for (const car of [...live]) despawn(car);
    },
  };
  // [perf] capture (?capture=1): a view starts with empty kerbs, every slot free again and fresh car
  // records; the next update fills around the view, so the kerbs do not depend on earlier views
  if (CAPTURE) ctx.events?.on?.('view:applied', () => {
    api.clear();
    pool.clear();
    for (const s of slots) s.gone = false;
    lastF = null;
    timer = 0;
  });
  return api;
}
