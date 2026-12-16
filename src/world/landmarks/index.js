import * as THREE from 'three';
import { LANDMARKS } from '../mapdata.js';
import { addStaticBox } from '../../core/physics.js';
import { LandmarkBuilder } from './kit.js';
import { applyRange, applySlot, siteBatches, syncBatchMaterials, disposeBatchMaterials, FAR, MID, NEAR, SHADOW_LAYER } from './batch.js';
import { createMaterialLibrary, NIGHT, TIME } from './materials.js';
import { loadFont, brickMaps, ashlarMap, goldLeafMaps } from './textures.js';
import { assets } from '../../core/assets.js';

import statehouse from './statehouse.js';
import zakim from './zakim.js';
import fenwaypark from './fenwaypark.js';
import oldnorthchurch from './oldnorthchurch.js';
import customhouse from './customhouse.js';
import kenmoresign from './kenmoresign.js';
import hancock from './hancock.js';
import prudential from './prudential.js';
import trinitychurch from './trinitychurch.js';
import bpl from './bpl.js';
import faneuilhall from './faneuilhall.js';
import quincymarket from './quincymarket.js';
import longfellow from './longfellow.js';
import bunkerhill from './bunkerhill.js';
import ussconstitution from './ussconstitution.js';
import mitdome from './mitdome.js';
import parkstreetchurch from './parkstreetchurch.js';
import soldiersmonument from './soldiersmonument.js';
import swanboats from './swanboats.js';
import washingtonstatue from './washingtonstatue.js';
import christianscience from './christianscience.js';
import oldstatehouse from './oldstatehouse.js';
import cityhall from './cityhall.js';
import tdgarden from './tdgarden.js';
import chinatowngate from './chinatowngate.js';
import southstation from './southstation.js';
import longwharf from './longwharf.js';
import aquarium from './aquarium.js';
import ica from './ica.js';
import acornstreet from './acornstreet.js';
import parkmanbandstand from './parkmanbandstand.js';
import marshchapel from './marshchapel.js';
import mfa from './mfa.js';
import northeastern from './northeastern.js';
// phase 2 (Harvard Yard, HBS, athletics): builders ready, placed once layout publishes their sites
import widener from './widener.js';
import memorialchurch from './memorialchurch.js';
import masshall from './masshall.js';
import bakerlibrary from './bakerlibrary.js';
import harvardstadium from './harvardstadium.js';
import hsqkiosk from './hsqkiosk.js';

// Builds every landmark in mapdata LANDMARKS and runs their LOD / night / animation system.
// Contract: ctx.landmarks = Map(id -> { object, def, height, radius }).
// Each builder module default-exports build(b, def, ctx) -> optional { lod: {near, mid, cull}, update(t, night, entry) }.

const BUILDERS = {
  statehouse, zakim, fenwaypark, oldnorthchurch, customhouse, kenmoresign, hancock, prudential, trinitychurch, bpl,
  faneuilhall, quincymarket, longfellow, bunkerhill, ussconstitution, mitdome, parkstreetchurch, soldiersmonument,
  swanboats, washingtonstatue, christianscience, oldstatehouse, cityhall, tdgarden, chinatowngate, southstation,
  longwharf, aquarium, ica, acornstreet, parkmanbandstand, marshchapel, mfa, northeastern,
  widener, memorialchurch, masshall, bakerlibrary, harvardstadium, hsqkiosk,
};

const LOD_SCALE = { low: 0.55, medium: 0.8, high: 1, ultra: 1.3 };

export async function buildLandmarks(ctx, onProgress = () => {}) {
  const tBuild0 = performance.now();
  await loadFont();
  const { scene, camera } = ctx.engine;
  const lib = createMaterialLibrary(ctx);
  const root = new THREE.Group();
  root.name = 'landmarks';
  const map = new Map();
  const entries = [];
  let totalTris = 0;
  const box = new THREE.Box3();
  // the build is sliced: yield to the event loop every ~40 ms so the loading screen keeps painting
  // and no single main-thread block holds every landmark (and its procedural stone maps)
  let tSlice = performance.now(), maxMs = 0, maxId = '';
  // the shared procedural walling and gilding maps get slices of their own, so the first landmark
  // to use them (the State House) does not pay for all of them in one block
  const prewarm = {};
  for (const [k, fn] of [['brick', brickMaps], ['ashlar', ashlarMap], ['gold', goldLeafMaps]]) {
    await new Promise((r) => setTimeout(r, 0));
    const t0 = performance.now();
    fn();
    prewarm[k] = Math.round(performance.now() - t0);
  }
  tSlice = performance.now();

  for (let i = 0; i < LANDMARKS.length; i++) {
    const def = LANDMARKS[i];
    const fn = BUILDERS[def.id];
    if (!fn) continue;
    if (performance.now() - tSlice > 40) {
      await new Promise((r) => setTimeout(r, 0));
      tSlice = performance.now();
    }
    const t0 = performance.now();
    const b = new LandmarkBuilder(lib, def, ctx);
    let info = {};
    try {
      info = fn(b, def, ctx) || {};
    } catch (err) {
      console.error(`[landmarks] ${def.id} failed`, err);
      continue;
    }
    const { group, tiers, tris, ranged, bounds } = b.finish(def.id);
    totalTris += tris;
    group.position.set(def.pos.x, def.y ?? 0, def.pos.z);
    group.rotation.y = def.rot || 0;
    group.updateMatrixWorld(true);
    root.add(group);

    // static colliders (landmark-local boxes -> world)
    const cos = Math.cos(group.rotation.y), sin = Math.sin(group.rotation.y);
    for (const c of b.colliders) {
      const wx = def.pos.x + c.x * cos + c.z * sin;
      const wz = def.pos.z - c.x * sin + c.z * cos;
      addStaticBox(ctx.physics, { x: wx, y: (def.y ?? 0) + c.y, z: wz }, { x: c.hx, y: c.hy, z: c.hz }, group.rotation.y + c.ry);
    }

    box.copy(bounds);
    for (const m of tiers.base.children) {
      if (!m.geometry || m.layers.mask === 1 << SHADOW_LAYER) continue;
      m.geometry.computeBoundingBox();
      box.union(m.geometry.boundingBox);
    }
    const size = box.isEmpty() ? new THREE.Vector3(20, 20, 20) : box.getSize(new THREE.Vector3());
    const center = box.isEmpty() ? new THREE.Vector3() : box.getCenter(new THREE.Vector3());
    const worldCenter = center.clone().applyMatrix4(group.matrixWorld);
    const radius = size.length() / 2;
    const entry = {
      object: group,
      def,
      tiers,
      ranged,
      rangeState: NEAR,
      height: box.isEmpty() ? 20 : box.max.y,
      radius,
      center: worldCenter,
      lod: info.lod || {},
      update: info.update || null,
      state: { near: true, mid: true, visible: true },
      animated: b.animated,
      moves: !!info.moves, // the whole landmark moves (bobbing boats): never in a site batch
    };
    entries.push(entry);
    map.set(def.id, { object: group, def, height: entry.height, radius });
    const ms = performance.now() - t0;
    if (ms > maxMs) [maxMs, maxId] = [ms, def.id];
    onProgress((i + 1) / LANDMARKS.length);
  }
  // materials shared by neighbouring landmarks: one BatchedMesh per material per site (batch.js)
  const batches = siteBatches(entries, root);
  scene.add(root);
  const tGeo = performance.now() - tBuild0;
  await assets.whenIdle(); // textures decoded before the first frame (no empty-texture uploads)
  ctx.landmarkStats = { batches: batches.length, buildMs: Math.round(tGeo), totalMs: Math.round(performance.now() - tBuild0), tris: totalTris, maxSliceMs: Math.round(maxMs), maxSliceId: maxId, prewarm };
  if (typeof globalThis !== 'undefined') (globalThis.__lmStats ??= {}).build = ctx.landmarkStats;

  const system = {
    name: 'landmarks',
    root,
    stats: { landmarks: entries.length, triangles: totalTris },
    lib,
    update(dt) {
      const night = ctx.sky?.nightFactor ?? 0;
      NIGHT.value = night;
      TIME.value = ctx.engine.time;
      lib.update(night);
      syncBatchMaterials();
      const q = ctx.quality.settings;
      const k = LOD_SCALE[q.name] ?? 1;
      const cam = camera.position;
      for (const e of entries) {
        const d = Math.max(0, cam.distanceTo(e.center) - e.radius * 0.5);
        const near = (e.lod.near ?? 120) * k;
        const mid = (e.lod.mid ?? 600) * k;
        const cull = Math.max(e.lod.cull ?? 0, q.drawDistance * 1.3);
        const visible = d < cull;
        const showMid = visible && d < mid;
        e.object.visible = visible;
        e.tiers.mid.visible = showMid;
        e.tiers.far.visible = visible && !showMid;
        e.tiers.near.visible = visible && d < near;
        // one mesh per material across the tiers: the same state as a draw range (batch.js)
        const rs = !showMid ? FAR : d < near ? NEAR : MID;
        if (visible && rs !== e.rangeState) {
          e.rangeState = rs;
          for (const m of e.ranged) applyRange(m, rs);
        }
        for (const sl of e.slots) applySlot(sl, rs, visible);
        if (visible && e.update) e.update(ctx.engine.time, night, e, d);
      }
    },
    dispose() {
      scene.remove(root);
      root.traverse((o) => o.geometry?.dispose());
      disposeBatchMaterials();
      lib.dispose();
    },
  };
  ctx.landmarks = map;
  return system;
}
