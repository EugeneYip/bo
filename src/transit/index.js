import * as THREE from 'three';
import { resolveTramways, layoutLine, reservationAt, LRV } from './corridors.js';
import { createTransitMaterials, MAX_PORTALS, DEST_ROWS } from './materials.js';
import { makeLrvAtlas, makeSignAtlas } from './textures.js';
import { buildTrack, createBatches } from './track.js';
import { buildCatenary } from './catenary.js';
import { buildStops } from './stops.js';
import { createLrvRenderer } from './lrv.js';
import { createSim } from './sim.js';
import { project } from './path.js';
import { addStaticBox, addStaticTrimesh, GROUP, groups } from '../core/physics.js';
import { pointInPoly } from '../world/geom.js';
import { hashString } from '../core/rng.js';

// Surface Green Line: light-rail trams running on street track in median reservations.
//
//   ctx.transit = createTransit(ctx); ctx.engine.add(ctx.transit, 42)
//
// Public contract (ctx.transit):
//   layouts                       resolved line layouts (see transit/corridors.js)
//   reservationAt(x, z, pad)      { line, s, lat, half } when (x, z) is on a tram reservation
//   trams()                       [{ x, z, yaw, len, width, v, line }] one entry per body section
//   status()                      { lines, trains: [{ line, route, s, v, state }] }
// View staging: view.transit = { trains: [{ line, route: 'out' | 'in', stop, state: 'dwell', t }] }
// The corridors come from world.streetInfo.tramways when layout publishes them; until then each
// line follows its road by name (transit/lines.js) and is only laid where that street is clear.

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
    for (let s = L.sMouth; s <= L.sEnd + 1.5; s += 2) {
      const f = L.P(s, 0, {});
      const h = L.half(s);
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
  for (const corr of resolveTramways(world)) {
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
  const maps = layouts.map((L) => ({ title: `${L.line.branch} Branch · ${L.name}`, stops: L.stops.map((s) => s.name), portal: 'to Kenmore & Downtown (subway)' }));
  const lrvAtlas = makeLrvAtlas(dests.slice(0, DEST_ROWS), numbers);
  const signAtlas = makeSignAtlas(names.length ? names : ['Station'], maps.length ? maps : [{ title: '', stops: [], portal: '' }]);
  const M = createTransitMaterials(ctx, { lrvAtlas, signAtlas: signAtlas.texture });
  const destRow = (t) => layouts.indexOf(t.L) * 2 + (t.route.key === 'out' ? 0 : 1);

  // ---------------------------------------------------------------- static build
  const bodies = [];
  const keepOuts = [];
  layouts.forEach((L, li) => {
    const B = createBatches();
    const track = buildTrack(ctx, L, M, B);
    const ocs = buildCatenary(ctx, L, M, B);
    const stops = buildStops(ctx, L, M, B, signAtlas, li, nameIndex);
    root.add(track.group, ocs.group);
    const mk = (geo, mat, name, cast) => {
      if (!geo.count) return;
      const mesh = new THREE.Mesh(geo.build(), mat);
      mesh.name = `transit-${name}-${L.id}`;
      mesh.castShadow = cast;
      mesh.receiveShadow = true;
      if (cast) mesh.userData.shadowClass = 'cascades';
      root.add(mesh);
    };
    mk(B.cast, M.props, 'props', true);
    mk(B.flat, M.props, 'detail', false);
    mk(B.ballast, M.ballast, 'ballast', false);
    mk(B.concrete, M.concrete, 'concrete', true);
    mk(B.granite, M.granite, 'granite', false);
    mk(B.signs, M.signs, 'signs', false);
    mk(B.glass, M.glass, 'glass', false);
    if (ctx.physics) {
      for (const c of [...track.colliders, ...ocs.colliders, ...stops.colliders]) bodies.push(addStaticBox(ctx.physics, c.c, c.h, c.yaw, GROUP.STATIC));
      for (const t of stops.tris) bodies.push(addStaticTrimesh(ctx.physics, new Float32Array(t.p), new Uint32Array(t.idx), GROUP.STATIC));
    }
    // portal opening for the cut shader
    if (li < MAX_PORTALS) {
      const P = track.portal;
      M.U.uPortA.value[li].set(P.cx, P.cz, P.dx, P.dz);
      M.U.uPortB.value[li].set(P.halfAlong, P.halfAcross, 0, 1);
    }
    // fallback corridors share the carriageway: keep traffic out of the lanes under the reservation
    if (L.source === 'fallback' && L.line.keepLanesClear && ctx.traffic?.addKeepOut) {
      for (let s = L.sMouth + 10; s < L.sEnd - 10; s += 45) {
        const f = L.P(s, 0, {});
        keepOuts.push(ctx.traffic.addKeepOut({ x: f.x, z: f.z, r: 0.75 }));
      }
    }
  });
  scene.add(root);

  // ---------------------------------------------------------------- trains
  const lrv = createLrvRenderer(ctx, M, 32);
  scene.add(lrv.group);
  const sim = createSim(ctx, layouts);
  const WARM = 420;
  sim.prerun(sim.seedFor('boot'), WARM);
  ctx.events?.on?.('view:applied', (v) => {
    const key = JSON.stringify(v.camera?.pos || v.player || v.vehicle || 'none');
    sim.prerun(hashString(`transit:${key}`), WARM);
    if (v.transit?.trains) sim.stage(v.transit.trains);
    sim.syncBodies(true);
  });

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
    trams() {
      const out = [];
      for (const t of sim.trains) {
        if (t.fade > 0.5) continue;
        for (const sc of sim.sections(t)) {
          const e = sc.m.elements;
          out.push({ x: e[12] + e[8] * -5.8, z: e[14] + e[10] * -5.8, yaw: Math.atan2(-e[8], -e[10]), len: 11, width: LRV.width, v: t.v, line: t.L.id });
        }
      }
      return out;
    },
    status() {
      return { lines: layouts.map((L) => ({ id: L.id, source: L.source, stops: L.stops.map((s) => s.name), length: Math.round(L.sEnd - L.sMouth) })), dropped, trains: sim.trains.map((t) => ({ line: t.L.id, route: t.route.key, s: Math.round(t.s * 10) / 10, v: Math.round(t.v * 10) / 10, state: t.state, fade: t.fade })) };
    },
    fixedUpdate(dt) {
      sim.collectObstacles();
      sim.tick(dt, false);
      sim.syncBodies();
    },
    update(dt) {
      timeAcc += dt;
      M.U.uTime.value = timeAcc;
      M.update(camera, renderer, ctx.sky?.nightFactor ?? 0);
      lrv.update(sim.renderList(destRow), camera);
      sim.updateAudio(camera);
    },
    dispose() {
      for (const k of keepOuts) k();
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

function cumOf(pts) {
  const c = [0];
  for (let i = 1; i < pts.length; i++) c.push(c[i - 1] + Math.hypot(pts[i].x - pts[i - 1].x, pts[i].z - pts[i - 1].z));
  return c;
}
