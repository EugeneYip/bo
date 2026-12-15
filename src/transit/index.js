import * as THREE from 'three';
import { resolveTramways, layoutLine, reservationAt, sameStop, LRV, TRAIN_LEN } from './corridors.js';
import { createTransitMaterials, MAX_PORTALS, DEST_ROWS } from './materials.js';
import { makeLrvAtlas, makeSignAtlas } from './textures.js';
import { buildTrack, createBatches, fasteningGeometry, CHUNK } from './track.js';
import { buildCatenary } from './catenary.js';
import { buildStops } from './stops.js';
import { createLrvRenderer } from './lrv.js';
import { createSim } from './sim.js';
import { project } from './path.js';
import { addStaticBox, addStaticTrimesh, GROUP, groups } from '../core/physics.js';
import { pointInPoly } from '../world/geom.js';
import { hashString } from '../core/rng.js';
import { VIEWS } from '../core/views.js';

// Surface Green Line: light-rail trams running on street track in median reservations.
//
//   ctx.transit = createTransit(ctx); ctx.engine.add(ctx.transit, 42)
//
// Public contract (ctx.transit):
//   layouts                       resolved line layouts (see transit/corridors.js)
//   reservationAt(x, z, pad)      { line, s, lat, half } when (x, z) is on a tram reservation
//   trams()                       one entry per train in service: leading end, travel yaw (vehicles
//                                 convention), speed, accel, length, half width, holdIn, the four
//                                 body sections as oriented boxes, their kinematic bodies, path()
//   crossings()                   tram / road-lane crossings with occupied + eta, for traffic to hold
//   isTramBody(body)              is this Rapier rigid body a tram section?
//   status()                      { lines, trains: [{ line, route, s, v, state }] }
// Physics: every body section is a kinematicPositionBased rigid body with one cuboid collider
// (half 1.325 x 1.48 x 5.45 m, centred 1.78 m above the rail), collision group GROUP.VEHICLE,
// filter all groups; parked at y = -60 while a train is in the tunnel or fading.
// View staging: view.transit = { trains: [{ line, route: 'out' | 'in', stop, before?, mouth?, s?,
//   state: 'dwell', t, v }], cam?: { line, route, stop | mouth, eye: [ahead, right, up], look: [...],
//   fov } } (cam: the view's camera placed relative to a stop mark or the portal, so transit views
//   follow the line wherever layout routes it; the view's own camera is the fallback)
// The corridors come from world.streetInfo.tramways when layout publishes them (layout owns the
// reservation, platforms and lanes); a line layout has not published follows its road by name
// (transit/lines.js) and is only laid where that street is clear.

export function createTransit(ctx) {
  const scene = ctx.engine.scene;
  const world = ctx.world;
  const root = new THREE.Group();
  root.name = 'transit';

  // ---------------------------------------------------------------- corridors -> safe layouts
  const isClear = (L) => {
    // first blocked arc position on the open part of the line (trough + street), or null
    const blocks = (world.blocks || []).filter((b) => b.kind !== 'outer' && b.curb && b.curb.length > 2);
    const veg = ctx.vegetation;
    const ph = ctx.physics;
    const F = ph ? ph.RAPIER.QueryFilterFlags : null;
    const layoutBed = L.source === 'layout';
    for (let s = L.sMouth ?? L.sStart; s <= L.sEnd + 1.5; s += 2) {
      // (layout lines: only the bed spans; platforms and junction boxes are layout's own)
      if (layoutBed && (!L.beds.some(([a, b]) => s > a + 1 && s < b - 1) || L.stops.some((st) => s > st.s0 - 2 && s < st.s1 + 2))) continue;
      const f = L.P(s, 0, {});
      const h = layoutBed ? L.width / 2 - 0.4 : L.half(s);
      for (const lat of [-h + 0.2, -h / 2, 0, h / 2, h - 0.2]) {
        const x = f.x - f.tz * lat, z = f.z + f.tx * lat;
        for (const b of blocks) if (pointInPoly(x, z, b.curb)) return s;
      }
      if (veg?.isTree && veg.isTree(f.x, f.z, h + 0.6)) return s;
      if (ph) {
        const hit = ph.world.intersectionWithShape(
          { x: f.x, y: 1.95, z: f.z },
          { x: 0, y: Math.sin(Math.atan2(f.tx, f.tz) / 2), z: 0, w: Math.cos(Math.atan2(f.tx, f.tz) / 2) },
          new ph.RAPIER.Cuboid(h, 1.2, 1),
          F.EXCLUDE_DYNAMIC | F.EXCLUDE_KINEMATIC | F.EXCLUDE_SENSORS,
          groups(0xffff, GROUP.STATIC | GROUP.PROP),
        );
        if (hit) return s;
      }
    }
    return null;
  };
  const layouts = [];
  const dropped = [];
  const conflicts = [];
  const ground = typeof world.groundHeight === 'function' ? (x, z) => world.groundHeight(x, z, 0.3) : null;
  for (const corr of resolveTramways(world)) {
    if (corr.source === 'layout') {
      // layout's reservation: laid as published; anything standing on it is reported, not avoided
      const L = layoutLine(corr, { ground });
      if (!L) {
        dropped.push({ line: corr.id, at: null });
        continue;
      }
      const sb = isClear(L);
      if (sb != null) {
        const p = L.P(sb, 0, {});
        conflicts.push({ line: L.id, at: [Math.round(p.x), Math.round(p.z)] });
        console.info(`[transit] line ${L.id}: something stands on the reservation near (${Math.round(p.x)}, ${Math.round(p.z)})`);
      }
      // the portal trough (it may lie in the street the line continues under): trees standing in it,
      // or no lane-free stretch long enough for it
      if (L.sMouth != null) {
        const veg = ctx.vegetation;
        let tree = null;
        for (let s = L.sMouth; s <= L.sTop && !tree && veg?.isTree; s += 2) {
          const f = L.P(s, 0, {});
          for (const lat of [-3.2, -1.6, 0, 1.6, 3.2]) if (veg.isTree(f.x - f.tz * lat, f.z + f.tx * lat, 0.7)) tree = [Math.round(f.x - f.tz * lat), Math.round(f.z + f.tx * lat)];
        }
        if (tree) conflicts.push({ line: L.id, at: tree, what: 'tree in the portal trough' });
        if (L.trough?.lanesCross) conflicts.push({ line: L.id, at: null, what: 'car lanes cross the portal trough' });
        for (const c of conflicts) if (c.what && c.line === L.id) console.info(`[transit] line ${L.id}: ${c.what}${c.at ? ` near (${c.at[0]}, ${c.at[1]})` : ''}`);
      }
      layouts.push(L);
      continue;
    }
    let c = corr;
    let L = layoutLine(c);
    for (let k = 0; k < 4 && L; k++) {
      const sb = isClear(L);
      if (sb == null) break;
      // shorten the line to end before the obstruction (re-fit the stops), or drop it
      const p = L.P(sb, 0, {});
      const back = project(corr.pts, cumOf(corr.pts), p.x, p.z).s;
      c = { ...c, endS: Math.min(c.endS, back - 8), stops: c.stops.filter((st) => st.s < back - 40) };
      L = c.endS > c.portalS + 140 && c.stops.length ? layoutLine(c) : null;
      if (!L) dropped.push({ line: corr.id, at: [Math.round(p.x), Math.round(p.z)] });
    }
    if (L) layouts.push(L);
  }

  // ---------------------------------------------------------------- textures + materials
  const dests = [];
  for (const L of layouts) dests.push(L.line.dest.out, L.line.dest.in);
  while (dests.length < DEST_ROWS) dests.push('');
  const numbers = ['3812', '3827', '3846', '3859', '3903', '3917', '3924', '3941'];
  const names = [];
  for (const L of layouts) for (const st of L.stops) if (!names.includes(st.name)) names.push(st.name);
  const nameIndex = (n) => Math.max(0, names.indexOf(n));
  const maps = layouts.map((L) => ({ title: `${L.line.branch} Branch · ${L.name}`, stops: [...new Set([...L.routes.out.stops.map((x) => x.stop.name), ...L.stops.map((s) => s.name)])], portal: 'to Kenmore & Downtown (subway)' }));
  const lrvAtlas = makeLrvAtlas(dests.slice(0, DEST_ROWS), numbers);
  const signAtlas = makeSignAtlas(names.length ? names : ['Station'], maps.length ? maps : [{ title: '', stops: [], portal: '' }]);
  const M = createTransitMaterials(ctx, { lrvAtlas, signAtlas: signAtlas.texture });
  const destRow = (t) => layouts.indexOf(t.L) * 2 + (t.route.key === 'out' ? 0 : 1);

  // ---------------------------------------------------------------- static build
  const bodies = [];
  const keepOuts = [];
  const seatSets = [];
  // far culling of a line's small parts. Chunked meshes (and portal-local ones) go by their own
  // bounding sphere (MAX_DIST); whole-line meshes by the camera's distance to the nearest point of
  // the line (LINE_FAR), so a line across town costs no draw calls for its signs, glass and wires
  // (the wire shader has faded them out by then)
  const MAX_DIST = { detail: 450, ballast: 450, concrete: 520, slab: 450, granite: 450, signs: 350, glass: 350, deck: 450, tactile: 300 };
  // the boarding decks wear layout's platform materials (slabs, tactile strip), so they match the
  // platform they stand on (transit's own stand-ins where the world has none)
  const deckMat = world.materials?.concrete || M.granite, tactMat = world.materials?.tactile || M.granite;
  const LINE_FAR = { ballast: 600, granite: 450, signs: 350, glass: 350, wires: 460, over: 450 };
  const lineCulled = [];
  const lineSamples = layouts.map((L) => {
    const out = [];
    for (let s = L.sStart; s <= L.sEnd + 20; s += 20) {
      const f = L.P(Math.min(s, L.sEnd), 0, {});
      out.push(f.x, f.z);
    }
    return out;
  });
  // transparent parts without their own AO treatment: N8AO's transparency pass would draw each
  // of them once more per frame
  const opaqueForAO = (o) => (o.userData.treatAsOpaque = true);
  layouts.forEach((L, li) => {
    const B = createBatches();
    const track = buildTrack(ctx, L, M, B);
    seatSets.push(track.seats);
    const ocs = buildCatenary(ctx, L, M, B);
    const stops = buildStops(ctx, L, M, B, signAtlas, li, nameIndex);
    root.add(track.group, ocs.group);
    const wm = ocs.group.getObjectByName(`transit-wires-${L.id}`);
    if (wm) {
      opaqueForAO(wm);
      // (after the road paint and the junction-box overlay: drawn before them, a wire seen against
      // a crosswalk or a junction box from above lost those pixels to them)
      wm.renderOrder = 4;
      lineCulled.push({ o: wm, li, far: LINE_FAR.wires });
    }
    const mk = (geo, mat, name, cast) => {
      if (!geo.count) return;
      // long lines: one mesh per ground cell, so the view and the shadow cascades cull them apart
      // (the ballast stays one mesh, culled by its distance to the line: a call per cell would cost more
      // than its few thousand triangles)
      const parts = (geo.count > 20000 && name !== 'ballast') || ['props', 'detail', 'deck', 'tactile'].includes(name) ? geo.buildChunks(CHUNK) : [{ geo: geo.build() }];
      parts.forEach((pt, k) => {
        const mesh = new THREE.Mesh(pt.geo, mat);
        mesh.name = `transit-${name}-${L.id}${parts.length > 1 ? '-' + k : ''}`;
        mesh.castShadow = cast;
        mesh.receiveShadow = true;
        if (cast) mesh.userData.shadowClass = 'cascades';
        if (parts.length === 1 && LINE_FAR[name]) lineCulled.push({ o: mesh, li, far: LINE_FAR[name] });
        else if (MAX_DIST[name]) mesh.userData.maxDist = MAX_DIST[name];
        if (mat.transparent) opaqueForAO(mesh);
        if (name === 'over') mesh.renderOrder = 3; // (after layout's paint, 1, and decals, 2)
        root.add(mesh);
      });
    };
    mk(B.cast, M.props, 'props', true);
    mk(B.flat, M.props, 'detail', false);
    mk(B.over, M.propsOver, 'over', false);
    mk(B.ballast, M.ballast, 'ballast', false);
    mk(B.concrete, M.concrete, 'concrete', true);
    mk(B.slab, M.slab, 'slab', false);
    mk(B.granite, M.granite, 'granite', false);
    mk(B.signs, M.signs, 'signs', false);
    mk(B.glass, M.glass, 'glass', false);
    mk(B.deck, deckMat, 'deck', false);
    mk(B.tactile, tactMat, 'tactile', false);
    for (const k in B) B[k].release(); // perf s9: built for good; the builders' closures keep B reachable
    if (ctx.physics) {
      // thin furniture (poles, posts, railings, shelter screens, panels) joins GROUP.PROP like the
      // world's fixed street props: still solid to cars, player and peds, but camera / occlusion rays
      // filtered to GROUP.STATIC see through it (a pole does not hide a car)
      for (const c of [...track.colliders, ...ocs.colliders, ...stops.colliders]) bodies.push(addStaticBox(ctx.physics, c.c, c.h, c.yaw, c.thin ? GROUP.PROP : GROUP.STATIC));
      for (const t of stops.tris) bodies.push(addStaticTrimesh(ctx.physics, new Float32Array(t.p), new Uint32Array(t.idx), GROUP.STATIC));
    }
    // portal opening for the cut shader
    if (li < MAX_PORTALS) {
      const P = track.portal;
      if (P) {
        M.U.uPortA.value[li].set(P.cx, P.cz, P.dx, P.dz);
        M.U.uPortB.value[li].set(P.halfAlong, P.halfAcross, 0, 1);
      } else M.U.uPortB.value[li].set(0, 0, 0, 0);
    }
    // fallback corridors share the carriageway: keep traffic out of the lanes under the reservation
    if (L.source === 'fallback' && L.line.keepLanesClear && ctx.traffic?.addKeepOut) {
      for (let s = L.sMouth + 10; s < L.sEnd - 10; s += 45) {
        const f = L.P(s, 0, {});
        keepOuts.push(ctx.traffic.addKeepOut({ x: f.x, z: f.z, r: 0.75 }));
      }
    }
  });
  // rail fastening detail (shoulders + clips) on the sleepers within FAST_R of the camera: one
  // instanced mesh refilled as the camera moves (a few hundred instances, ~120 triangles each)
  const FAST_R = 32, FAST_CAP = 320;
  const fast = new THREE.InstancedMesh(fasteningGeometry(), M.sleeper, FAST_CAP);
  fast.name = 'transit-fastenings';
  fast.frustumCulled = false;
  fast.castShadow = false;
  fast.receiveShadow = true;
  fast.count = 0;
  fast.visible = false;
  root.add(fast);
  const fastAt = { x: Infinity, y: 0, z: Infinity };
  const refillFastenings = (cp) => {
    if (Math.abs(cp.x - fastAt.x) + Math.abs(cp.z - fastAt.z) + Math.abs(cp.y - fastAt.y) < 1.5) return;
    fastAt.x = cp.x;
    fastAt.y = cp.y;
    fastAt.z = cp.z;
    const dst = fast.instanceMatrix.array;
    let n = 0;
    const r2 = FAST_R * FAST_R;
    for (const set of seatSets) {
      for (let o = 0; o < set.length && n < FAST_CAP; o += 16) {
        const dx = set[o + 12] - cp.x, dy = set[o + 13] - cp.y, dz = set[o + 14] - cp.z;
        if (dx * dx + dy * dy + dz * dz > r2) continue;
        for (let k = 0; k < 16; k++) dst[n * 16 + k] = set[o + k];
        n++;
      }
    }
    fast.count = n;
    fast.visible = n > 0;
    fast.instanceMatrix.needsUpdate = true;
  };
  scene.add(root);
  const farCulled = [];
  const lineAt = { x: Infinity, z: Infinity };
  const lineDist = layouts.map(() => 0);
  root.traverse((o) => o.userData.maxDist && (o.geometry.computeBoundingSphere(), farCulled.push(o)));
  const unpainted = hideRoadPaint(scene, layouts.filter((L) => L.source === 'fallback'));

  // ---------------------------------------------------------------- trains
  const lrv = createLrvRenderer(ctx, M, 64);
  for (const m of lrv.meshes) if (m.material.transparent) opaqueForAO(m);
  scene.add(lrv.group);
  const sim = createSim(ctx, layouts);
  const WARM = 420;
  sim.prerun(sim.seedFor('boot'), WARM);
  // transit views: cameras placed relative to the line (resolved once the lines are laid)
  const camOf = (cam) => {
    const L = layouts.find((x) => x.id === cam.line);
    if (!L) return null;
    const R = cam.route === 'in' ? L.routes.in : L.routes.out;
    let s0;
    if (cam.stop) {
      const rs = R.stops.find((x) => sameStop(x.stop.name, cam.stop));
      if (!rs) return null;
      s0 = rs.at;
    } else if (cam.mouth != null) {
      if (L.sMouth == null) return null;
      s0 = L.sMouth + cam.mouth * R.dir;
    } else return null;
    const pt = ([ahead, right, up]) => {
      const s = s0 + R.dir * ahead;
      const f = L.P(s, 0, {});
      const lat = right * R.dir;
      return [f.x - f.tz * lat, Math.max(0, L.rail(s)) + up, f.z + f.tx * lat];
    };
    return { pos: pt(cam.eye), target: pt(cam.look), fov: cam.fov || 60 };
  };
  // (view.transit.layout: { cam, trains } used instead on the layout alignment, whose cross-section,
  // orientation and light differ from the fallback's)
  const onLayout = layouts.some((L) => L.source === 'layout');
  const specOf = (v) => (v && v.transit ? (onLayout && v.transit.layout ? { ...v.transit, ...v.transit.layout } : v.transit) : null);
  for (const v of Object.values(VIEWS)) {
    const T = specOf(v);
    if (!T || !T.cam) continue;
    const c = camOf(T.cam);
    if (c) v.camera = c;
  }
  ctx.events?.on?.('view:applied', (v) => {
    const key = JSON.stringify(v.camera?.pos || v.player || v.vehicle || 'none');
    sim.prerun(hashString(`transit:${key}`), WARM);
    const T = specOf(v);
    if (T?.trains) sim.stage(T.trains);
    sim.syncBodies(true);
  });

  // ---------------------------------------------------------------- queries for other systems
  /**
   * Trams in service (visible; spawning / despawning trains in the tunnel are left out), one entry per
   * train. Headings follow the vehicles convention: forward = (-sin yaw, -cos yaw).
   *   { id, line, route 'out' | 'in', state 'run' | 'dwell', x, y, z (leading end, track centre, rail
   *     head height), yaw (travel heading), v (m/s along the track, >= 0), a (m/s^2), len (m),
   *     halfWidth (m), holdIn (m until the train means to stop: stop mark, train ahead, signal,
   *     obstacle; 0 while dwelling; null = running free), sections [{ x, z, yaw, halfLen, halfWidth }]
   *     (the four body sections as oriented boxes, centres at rail level), bodies (Rapier kinematic
   *     bodies of the sections), path(dist = 60, step = 4) -> [{ x, z, yaw }] (track centre from the
   *     leading end forward, along the route the train will take) }
   */
  function trams() {
    const out = [];
    for (const t of sim.trains) {
      if (t.gone || t.fade > 0.5) continue;
      const d = t.route.dir;
      const f = sim.routePt(t, t.s, {});
      const f2 = sim.routePt(t, t.s + d * 0.5, {});
      const yaw = Math.atan2(-(f2.x - f.x), -(f2.z - f.z));
      const sections = [];
      for (const sc of sim.sections(t)) {
        const e = sc.m.elements; // local +z: nose -> articulation; section centre at z = SECT_MID
        const hx = sc.fwd ? -e[8] : e[8], hz = sc.fwd ? -e[10] : e[10];
        sections.push({ x: e[12] + e[8] * sim.SECT_MID, z: e[14] + e[10] * sim.SECT_MID, yaw: Math.atan2(-hx, -hz), halfLen: sim.SECT_HALF, halfWidth: LRV.width / 2 });
      }
      out.push({
        id: t.id,
        line: t.L.id,
        route: t.route.key,
        state: t.state,
        x: f.x,
        y: f.y,
        z: f.z,
        yaw,
        v: t.v,
        a: t.a,
        len: TRAIN_LEN,
        halfWidth: LRV.width / 2,
        holdIn: t.state === 'dwell' ? 0 : t.hold ?? null,
        sections,
        bodies: t.bodies,
        path: (dist = 60, step = 4) => {
          const pts = [];
          for (let k = 0; k <= dist + 1e-6; k += step) {
            const p = sim.routePt(t, t.s + d * k, {});
            const q = sim.routePt(t, t.s + d * (k + 0.5), {});
            pts.push({ x: p.x, z: p.z, yaw: Math.atan2(-(q.x - p.x), -(q.z - p.z)) });
          }
          return pts;
        },
      });
    }
    return out;
  }
  /**
   * Places where tram tracks cross road lanes (junction boxes on the reservation), for traffic to hold
   * at: [{ line, x, z, s0, s1, halfLen (along the track), halfWidth (across), yaw (track heading,
   * outbound), occupied (a tram is on it), eta (s until the next tram reaches it, Infinity if none
   * is approaching within 250 m) }]. Hold traffic when occupied or eta < ~8 s.
   */
  function crossings() {
    const out = [];
    for (const L of layouts) {
      const R = L.routes;
      const lo = Math.min(R.out.s0, R.in.s1), hi = Math.max(R.out.s1, R.in.s0 + TRAIN_LEN);
      for (const j of L.junctions) {
        if (j.b < lo || j.a > hi || j.a > L.sEnd - 0.5) continue; // only boxes the trams run across
        const sm = (j.a + j.b) / 2;
        const f = L.P(sm, 0, {});
        let occupied = false, eta = Infinity;
        for (const t of sim.trains) {
          if (t.L !== L || t.gone) continue;
          const head = t.s, tail = sim.tailS(t);
          const lo = Math.min(head, tail), hi = Math.max(head, tail);
          if (hi > j.a - 1 && lo < j.b + 1) occupied = true;
          const ahead = (t.route.dir > 0 ? j.a - head : head - j.b);
          if (ahead >= 0 && ahead < 250) eta = Math.min(eta, ahead / Math.max(t.v, t.state === 'dwell' ? 0.6 : 1.5));
        }
        out.push({ line: L.id, x: f.x, z: f.z, s0: j.a, s1: j.b, halfLen: (j.b - j.a) / 2, halfWidth: L.half(sm), yaw: Math.atan2(-f.tx, -f.tz), occupied, eta });
      }
    }
    return out;
  }
  const _handles = new Set();
  function tramBodies() {
    _handles.clear();
    for (const t of sim.trains) for (const b of t.bodies) if (b) _handles.add(b.handle);
    return _handles;
  }

  const camera = ctx.engine.camera;
  const renderer = ctx.engine.renderer;
  let timeAcc = 0;
  const api = {
    name: 'transit',
    group: root,
    layouts,
    dropped,
    materials: M,
    sim,
    reservationAt: (x, z, pad = 0) => reservationAt(layouts, x, z, pad),
    trams,
    crossings,
    isTramBody: (body) => !!body && tramBodies().has(body.handle),
    /** Camera { pos, target, fov } for a view.transit.cam spec (shot composition tools). */
    camFor: (cam) => camOf(cam),
    status() {
      return { lines: layouts.map((L) => ({ id: L.id, source: L.source, stops: L.stops.map((s) => s.name), length: Math.round(L.sEnd - (L.sMouth ?? L.sStart)), portal: L.sMouth != null, ramp: L.sMouth != null ? Math.round(L.sTop - L.sMouth) : null, terminal: !!L.termStop })), dropped, conflicts, trains: sim.trains.map((t) => ({ line: t.L.id, route: t.route.key, s: Math.round(t.s * 10) / 10, v: Math.round(t.v * 10) / 10, state: t.state, fade: t.fade })) };
    },
    fixedUpdate(dt) {
      sim.collectObstacles();
      sim.tick(dt, false);
      sim.syncBodies();
    },
    update(dt) {
      timeAcc += dt;
      sim.setView(camera);
      const cp = camera.position;
      refillFastenings(cp);
      for (const o of farCulled) {
        const bs = o.boundingSphere || o.geometry.boundingSphere;
        o.visible = !bs || bs.center.distanceTo(cp) - bs.radius < o.userData.maxDist;
      }
      if (Math.abs(cp.x - lineAt.x) + Math.abs(cp.z - lineAt.z) > 4) {
        lineAt.x = cp.x;
        lineAt.z = cp.z;
        for (let li = 0; li < lineSamples.length; li++) {
          const P = lineSamples[li];
          let d2 = Infinity;
          for (let k = 0; k < P.length; k += 2) d2 = Math.min(d2, (P[k] - cp.x) ** 2 + (P[k + 1] - cp.z) ** 2);
          lineDist[li] = Math.sqrt(d2);
        }
        for (const e of lineCulled) e.o.visible = lineDist[e.li] < e.far;
      }
      M.U.uTime.value = timeAcc;
      M.update(camera, renderer, ctx.sky?.nightFactor ?? 0);
      lrv.update(sim.renderList(destRow), camera);
      sim.updateAudio(camera);
    },
    dispose() {
      for (const k of keepOuts) k();
      unpainted();
      sim.clear();
      scene.remove(root, lrv.group);
      lrv.dispose();
      root.traverse((o) => o.geometry?.dispose?.());
      M.dispose();
      lrvAtlas.dispose();
      signAtlas.texture.dispose();
      if (ctx.physics) for (const b of bodies) ctx.physics.world.removeRigidBody(b);
    },
  };
  return api;
}

/**
 * Fallback corridors are laid on top of the carriageway, whose lane lines, tyre trails and stains
 * are drawn with large polygon offsets and would show through the ballast. Collapse those decal
 * triangles under the reservations (the road meshes are world-space, indexed). Returns restore().
 * Not needed once layout publishes streetInfo.tramways (it paints nothing on the reservation).
 */
function hideRoadPaint(scene, layouts) {
  if (!layouts.length) return () => {};
  const KEYS = new Set(['wfb-marks', 'wfb-decal', 'wfb-trail']);
  const box = new THREE.Box2(new THREE.Vector2(Infinity, Infinity), new THREE.Vector2(-Infinity, -Infinity));
  for (const L of layouts) {
    for (let s = L.sMouth - 2; s <= L.sEnd + 3; s += 2) {
      const f = L.P(s, 0, {});
      box.expandByPoint(new THREE.Vector2(f.x, f.z));
    }
  }
  box.expandByScalar(6);
  const saved = [];
  scene.traverse((o) => {
    if (!o.isMesh || !o.geometry?.index || !o.material?.customProgramCacheKey || !KEYS.has(o.material.customProgramCacheKey())) return;
    const g = o.geometry;
    if (!g.boundingBox) g.computeBoundingBox();
    const bb = g.boundingBox;
    if (bb.max.x < box.min.x || bb.min.x > box.max.x || bb.max.z < box.min.y || bb.min.z > box.max.y) return;
    const idx = g.index.array, p = g.attributes.position.array;
    let copy = null;
    for (let t = 0; t < idx.length; t += 3) {
      const a = idx[t], b = idx[t + 1], c = idx[t + 2];
      const x = (p[a * 3] + p[b * 3] + p[c * 3]) / 3, z = (p[a * 3 + 2] + p[b * 3 + 2] + p[c * 3 + 2]) / 3;
      if (x < box.min.x || x > box.max.x || z < box.min.y || z > box.max.y) continue;
      if (!reservationAt(layouts, x, z, 0.05)) continue;
      if (!copy) copy = idx.slice();
      idx[t + 1] = a;
      idx[t + 2] = a;
    }
    if (copy) {
      g.index.needsUpdate = true;
      saved.push({ g, copy });
    }
  });
  return () => {
    for (const { g, copy } of saved) {
      g.index.array.set(copy);
      g.index.needsUpdate = true;
    }
  };
}

function cumOf(pts) {
  const c = [0];
  for (let i = 1; i < pts.length; i++) c.push(c[i - 1] + Math.hypot(pts[i].x - pts[i - 1].x, pts[i].z - pts[i - 1].z));
  return c;
}
