import * as THREE from 'three';
import { WORLD_BOUNDS, SPAWN } from '../mapdata.js';
import { GROUP, groups } from '../../core/physics.js';
import { makeFootprints, sightlineCap } from './lots.js';
import { planBuilding, linkNeighbors, emitBuilding, colliders, capHeight } from './generate.js';
import { FacadeBuffer, WindowBuffer, SignBuffer, ProxyBuffer, mat } from './geo.js';
import { makeArraysAsync, prefetchArrays, LAYER as L, isBrick } from './textures.js';
import { createSignAtlas } from './signs.js';
import { createShared, createFacadeMaterial, createLod1DepthMaterial, createWindowMaterial, createSignMaterial } from './materials.js';

// Buildings system.
//   createBuildings(ctx, onProgress) -> ctx.buildings = { name, count, chunks, setNight(f|null), plans, ... }
// Streaming / LOD:
//   * The city is split into 100 m cells. Cells near the camera get a detailed LOD0 mesh set
//     (recessed windows, cornices, stoops, railings, storefronts, roof clutter), built lazily.
//   * Far geometry (LOD1: masses, flat interior-mapped window rows, simple cornices) is merged in
//     400 m regions — three draw calls per region. Vertices of cells currently shown at LOD0 are
//     collapsed in the LOD1 vertex shader through a small cell-mask texture, so nothing is drawn twice.

const CELL = 100;
const REGION = 4;

const LOD0_DIST = { low: 150, medium: 180, high: 200, ultra: 380 };
// LOD0 cells nearer than this get the fine detail pass (balusters, pickets, plants, dentils)
const FINE_DIST = { low: 0, medium: 60, high: 72, ultra: 150 };
// cells this close (camera to cell bounds) cast detailed facade shadows into the first cascade
// detailed facades cast into the near cascade only around the camera, and only at ultra;
// elsewhere the shadow proxies and the analytic window-reveal shadow carry the look
const NEAR_CAST_DIST = { low: 0, medium: 0, high: 0, ultra: 12 };

// facade array sizes per quality tier (photo layers, procedural layers)
const arraySizes = (tier) => (tier === 'low' ? { photo: 512, proc: 256 } : { photo: 1024, proc: 512 });

/** [perf] Start the facade-array workers at the start of boot (main.js); createBuildings picks them up. */
export function prefetchBuildingTextures(ctx) {
  const sz = arraySizes(ctx.quality.settings.name || 'high');
  prefetchArrays('photo', sz.photo);
  prefetchArrays('proc', sz.proc);
}

export async function createBuildings(ctx, onProgress = () => {}) {
  const q = ctx.quality.settings;
  const scene = ctx.engine.scene;
  const tier = q.name || 'high';
  const t0 = performance.now();

  // --- textures (start async loads first) ---
  // [perf] both arrays are generated on worker threads (textures.js makeArraysAsync)
  const sz = arraySizes(tier);
  const photoP = makeArraysAsync('photo', sz.photo, q.anisotropy || 4);
  const procP = makeArraysAsync('proc', sz.proc, q.anisotropy || 4);
  // signs are read at grazing angles down the street: full anisotropic filtering keeps them sharp
  const atlas = createSignAtlas(tier === 'low' ? 1024 : 2048, Math.max(8, q.anisotropy || 4) * 2);
  onProgress(0.1);

  // --- plans ---
  ctx.world.removePlaceholderBuildings?.();
  const fps = makeFootprints(ctx.world.lots || []);
  // temporary review lots for the westward district styles, far west of the map and only for the
  // ?view=bld_demo_* views (appended last, so no real building's plan index changes)
  const demo = typeof location !== 'undefined' && /^bld_demo/.test(new URLSearchParams(location.search).get('view') || '');
  if (demo) {
    fps.push(...demoFootprints());
    scene.add(demoGround());
  }
  const plans = [];
  for (let i = 0; i < fps.length; i++) {
    try {
      const pl = planBuilding(fps[i], plans.length);
      // keep landmark skylines clear: lower buildings that rise into a landmark view, drop the rest
      const cap = sightlineCap(fps[i]) - 1;
      if ((pl.top || pl.H) > cap && !capHeight(pl, cap)) continue;
      plans.push(pl);
    } catch (e) {
      /* skip degenerate footprint */
    }
  }
  linkNeighbors(plans);
  const tm = { plans: Math.round(performance.now() - t0) };
  onProgress(0.25);

  // --- cells & regions ---
  const minX = WORLD_BOUNDS.minX - 300, minZ = WORLD_BOUNDS.minZ - 300;
  const cellsX = Math.ceil((WORLD_BOUNDS.maxX + 300 - minX) / CELL);
  const cellsZ = Math.ceil((WORLD_BOUNDS.maxZ + 300 - minZ) / CELL);
  const maskData = new Uint8Array(cellsX * cellsZ);
  const maskTex = new THREE.DataTexture(maskData, cellsX, cellsZ, THREE.RedFormat, THREE.UnsignedByteType);
  maskTex.minFilter = maskTex.magFilter = THREE.NearestFilter;
  maskTex.generateMipmaps = false;
  maskTex.unpackAlignment = 1;
  maskTex.needsUpdate = true;

  const cells = new Map();
  for (const p of plans) {
    const F = p.F;
    const cxw = F.px(p.W / 2, -p.Dm / 2), czw = F.pz(p.W / 2, -p.Dm / 2);
    const ci = Math.max(0, Math.min(cellsX - 1, Math.floor((cxw - minX) / CELL)));
    const cj = Math.max(0, Math.min(cellsZ - 1, Math.floor((czw - minZ) / CELL)));
    p.cell = cj * cellsX + ci;
    let c = cells.get(p.cell);
    if (!c) {
      c = { id: p.cell, i: ci, j: cj, plans: [], lod0: null, want: false, shown: false, lastUsed: 0, minX: Infinity, maxX: -Infinity, minZ: Infinity, maxZ: -Infinity, maxY: 0 };
      cells.set(p.cell, c);
    }
    c.plans.push(p);
    const r = Math.max(p.W, p.Dm) * 0.75 + 4;
    c.minX = Math.min(c.minX, cxw - r);
    c.maxX = Math.max(c.maxX, cxw + r);
    c.minZ = Math.min(c.minZ, czw - r);
    c.maxZ = Math.max(c.maxZ, czw + r);
    c.maxY = Math.max(c.maxY, p.top || p.H);
  }

  // --- materials ---
  const photo = await photoP;
  const proc = await procP;
  tm.photo = Math.round(performance.now() - t0);
  onProgress(0.4);
  const arrays = { photo, proc };
  const shared = createShared(maskTex, cellsX, cellsZ);
  const interiors = q.windowInteriors !== false;
  const M = {
    facade0: createFacadeMaterial(arrays, shared),
    facade1: createFacadeMaterial(arrays, shared, { lod1: true }),
    window0: createWindowMaterial(shared, { interiors }),
    window1: createWindowMaterial(shared, { lod1: true, interiors }),
    sign0: createSignMaterial(atlas, shared),
    sign1: createSignMaterial(atlas, shared, { lod1: true }),
    depth1: createLod1DepthMaterial(shared),
  };
  for (const m of [M.window0, M.window1]) m.envMapIntensity = 0;
  M.window1.polygonOffset = true;
  M.window1.polygonOffsetFactor = -2;
  M.window1.polygonOffsetUnits = -4;
  M.sign1.polygonOffset = true;
  M.sign1.polygonOffsetFactor = -2;
  M.sign1.polygonOffsetUnits = -4;

  // shared material states for the generator
  const S = {
    iron: mat(L.IRON, [0.13, 0.13, 0.13], { grime: 0.25 }),
    brass: mat(L.IRON, [2.0, 1.45, 0.5], { grime: 0 }),
    foliage: mat(L.FOLIAGE, [1, 1, 1], { grime: 0 }),
    paver: mat(L.BRICK, [0.82, 0.78, 0.76], { grime: 0.6 }),
    tar: mat(L.TAR, [1, 1, 1], { grime: 0.2 }),
    slate: mat(L.SLATE, [1, 1, 1], { grime: 0.15 }),
    metal: mat(L.PANEL, [0.85, 0.85, 0.88], { grime: 0.35 }),
    grille: mat(L.GRILLE, [1, 1, 1], { grime: 0.25 }),
    darkGlass: mat(L.POLISHED, [0.3, 0.36, 0.42], { grime: 0 }),
    capStone: mat(L.ASHLAR, [1.1, 1.04, 0.94], { grime: 0.5 }),
    terracotta: mat(L.STUCCO, [0.95, 0.45, 0.28], { grime: 0.45 }),
    tankWood: mat(L.WOOD, [0.95, 0.88, 0.8], { grime: 0.55 }),
    tankRoof: mat(L.TAR, [0.85, 0.85, 0.85], { grime: 0.3 }),
    copper: mat(L.PAINT, [0.36, 0.64, 0.54], { grime: 0.45 }),
  };
  const defaultChimney = mat(L.BRICK, [0.9, 0.85, 0.82], { grime: 0.6 });
  S.chimneyBrick = (p) => (isBrick(p.wall.layer) ? p.wall : defaultChimney);

  const stats = { failed: 0, lod0Built: 0, lod0Tris: 0, lod1Tris: 0 };
  const makeE = (lod0, fine) => ({ f: new FacadeBuffer(lod0 ? 32768 : 8192), w: new WindowBuffer(lod0 ? 4096 : 2048), s: new SignBuffer(1024), px: lod0 ? new ProxyBuffer(2048) : null, pxFar: lod0 ? null : new ProxyBuffer(16384), atlas, lod0, fine, ...S });
  // shadow proxies are drawn only into shadow maps: the main pass writes neither color nor depth
  const proxyMat = new THREE.MeshBasicMaterial({ colorWrite: false, depthWrite: false });
  proxyMat.name = 'bld-shadow-proxy';
  function emitOne(p, E) {
    E.f.cell = E.w.cell = E.s.cell = p.cell;
    if (E.pxFar) E.pxFar.cell = p.cell;
    // roof line and identity for the facade shader's weathering (soot toward the top, per-building tone)
    E.f.setBuilding((p.fam === 'tower' ? p.H : p.H + (p.parapet || 0)) + (p.fp.y0 || 0), (p.seed * 0.6180339) % 1);
    try {
      emitBuilding(p, E);
    } catch (e) {
      stats.failed++;
      if (!stats.firstError) stats.firstError = String(e.stack || e);
    }
  }
  function emitList(list, lod0, fine = false) {
    const E = makeE(lod0, fine);
    for (const p of list) emitOne(p, E);
    return E;
  }
  function nearCascadeOnly(renderer, object, camera, shadowCamera, geometry) {
    const sun = ctx.sky?.sun;
    if (sun && shadowCamera !== sun.shadow.getCamera(0)) {
      object.userData.bldDraw = geometry.drawRange.count;
      geometry.drawRange.count = 0;
    }
  }
  function restoreDrawRange(renderer, object, camera, shadowCamera, geometry) {
    if (object.userData.bldDraw !== undefined) {
      geometry.drawRange.count = object.userData.bldDraw;
      object.userData.bldDraw = undefined;
    }
  }
  // [perf] a buffer's geometry, built once: pumpJob prebuilds them one per frame for streamed cells
  const geo = (B) => B._geo || (B._geo = B.geometry());
  function toGroup(E, lod1) {
    const g = new THREE.Group();
    g.matrixAutoUpdate = false;
    if (E.f.vcount) {
      const m = new THREE.Mesh(geo(E.f), lod1 ? M.facade1 : M.facade0);
      m.name = lod1 ? 'facade-lod1' : 'facade-lod0';
      // LOD1 casts with a depth material that skips cells shown at LOD0; LOD0 detail casts
      // through its low-poly proxy instead (see shadowProxy in generate.js)
      m.castShadow = !E.px && !E.pxFar;
      m.receiveShadow = true;
      if (lod1) m.customDepthMaterial = M.depth1;
      else {
        // the nearest cells also cast their real detail (window reveals, sills, railings), but only
        // into the first cascade; updateLOD toggles castShadow by distance
        m.userData.shadowClass = 'cascades';
        m.onBeforeShadow = nearCascadeOnly;
        m.onAfterShadow = restoreDrawRange;
        g.userData.facade = m;
      }
      m.matrixAutoUpdate = false;
      g.add(m);
    }
    // shadow proxies live on the shadow-only layer (5): the main pass never draws them.
    // Near cells' proxies cast into the first cascade; beyond it the coarse LOD1 proxies (box hull,
    // cornice and roof masses) cast for the whole city, with LOD0 cells masked in the first cascade.
    if (E.px && E.px.vcount) {
      const m = new THREE.Mesh(geo(E.px), proxyMat);
      m.castShadow = true;
      m.layers.set(5);
      m.userData.shadowClass = 'cascades';
      m.onBeforeShadow = nearCascadeOnly;
      m.onAfterShadow = restoreDrawRange;
      m.matrixAutoUpdate = false;
      g.add(m);
    }
    if (E.pxFar && E.pxFar.vcount) {
      const m = new THREE.Mesh(geo(E.pxFar), proxyMat);
      m.castShadow = true;
      m.layers.set(5);
      m.customDepthMaterial = M.depth1;
      m.matrixAutoUpdate = false;
      g.add(m);
      g.userData.pxFarTris = E.pxFar.tris;
    }
    if (E.w.vcount) {
      const m = new THREE.Mesh(geo(E.w), lod1 ? M.window1 : M.window0);
      m.name = lod1 ? 'windows-lod1' : 'windows-lod0';
      m.receiveShadow = true;
      m.matrixAutoUpdate = false;
      g.add(m);
    }
    if (E.s.vcount) {
      const m = new THREE.Mesh(geo(E.s), lod1 ? M.sign1 : M.sign0);
      m.name = lod1 ? 'signs-lod1' : 'signs-lod0';
      m.receiveShadow = true;
      m.matrixAutoUpdate = false;
      g.add(m);
    }
    g.userData.tris = E.f.tris + E.w.tris + E.s.tris;
    g.userData.proxyTris = E.px ? E.px.tris : 0;
    return g;
  }

  // --- LOD1 regions (built now, for the whole city) ---
  const root = new THREE.Group();
  root.name = 'buildings';
  root.matrixAutoUpdate = false;
  scene.add(root);
  const regions = new Map();
  for (const c of cells.values()) {
    const rid = Math.floor(c.j / REGION) * 1000 + Math.floor(c.i / REGION);
    if (!regions.has(rid)) regions.set(rid, { cells: [], group: null, minX: Infinity, maxX: -Infinity, minZ: Infinity, maxZ: -Infinity });
    const r = regions.get(rid);
    r.cells.push(c);
    r.minX = Math.min(r.minX, c.minX);
    r.maxX = Math.max(r.maxX, c.maxX);
    r.minZ = Math.min(r.minZ, c.minZ);
    r.maxZ = Math.max(r.maxZ, c.maxZ);
  }
  let k = 0;
  for (const r of regions.values()) {
    const list = r.cells.flatMap((c) => c.plans);
    const E = emitList(list, false);
    r.group = toGroup(E, true);
    stats.lod1Tris += r.group.userData.tris;
    root.add(r.group);
    onProgress(0.4 + (0.4 * ++k) / regions.size);
  }

  tm.lod1 = Math.round(performance.now() - t0);
  // --- colliders (one fixed body per cell) ---
  const { RAPIER, world } = ctx.physics;
  const bodies = [];
  const cg = groups(GROUP.STATIC, 0xffff);
  // Tilted stoop/ramp plates stay walkable (the player filter includes PROP) but must not block the
  // third-person camera ray, which only hits GROUP.STATIC; a 3 m stoop plate pulled the boom in on Newbury.
  const cgRamp = groups(GROUP.PROP, 0xffff);
  for (const c of cells.values()) {
    const body = world.createRigidBody(RAPIER.RigidBodyDesc.fixed());
    bodies.push(body);
    for (const p of c.plans) {
      for (const b of colliders(p)) {
        const cy = Math.cos(b.yaw / 2), sy = Math.sin(b.yaw / 2), cp = Math.cos(b.pitch / 2), sp = Math.sin(b.pitch / 2);
        const desc = RAPIER.ColliderDesc.cuboid(b.hx, b.hy, b.hz)
          .setTranslation(b.x, b.y, b.z)
          .setRotation({ x: cy * sp, y: sy * cp, z: -sy * sp, w: cy * cp })
          .setCollisionGroups(b.pitch ? cgRamp : cg)
          .setFriction(0.8);
        world.createCollider(desc, body);
      }
    }
  }

  // --- LOD0 streaming ---
  let lod0Dist = LOD0_DIST[tier] ?? 200;
  let fineDist = FINE_DIST[tier] ?? 72;
  let nearCast = NEAR_CAST_DIST[tier] ?? 0;
  let drawDist = q.drawDistance || 1100;
  const maxBuilt = tier === 'low' ? 16 : tier === 'medium' ? 26 : 40;
  let frame = 0;
  const lastCam = new THREE.Vector3(1e9, 0, 0);
  let maskDirty = false;
  let nightOverride = null;
  const dbg = ctx.params?.get('bld') || ''; // debug: 'lod0' hides far LOD, 'lod1' disables near LOD
  // tuning: ?bldlod=<lod0 distance>,<fine distance> overrides the quality tier's LOD ranges
  const lodTune = (ctx.params?.get('bldlod') || '').split(',').map(Number);
  const tuneLod = () => {
    if (lodTune[0] > 0) lod0Dist = lodTune[0];
    if (lodTune[1] >= 0 && lodTune.length > 1) fineDist = lodTune[1];
  };
  tuneLod();

  function buildCell(c, fine = false) {
    finishCell(c, fine, emitList(c.plans, true, fine));
  }
  // [perf] incremental LOD0 builds: one cell is emitted a few buildings per frame within a small
  // budget (a whole cell took 40-160 ms in one frame), then turned into meshes when complete.
  let job = null; // { c, fine, E, i }
  let lodDirty = false;
  function pumpJob(budget) {
    const t0 = performance.now();
    while (job && performance.now() - t0 < budget) {
      const { c, E } = job;
      const list = c.plans;
      while (job.i < list.length && performance.now() - t0 < budget) emitOne(list[job.i++], E);
      if (job.i >= list.length) {
        // [perf] buffers -> geometries one per frame (copy + bounds of a whole cell were one 50-70 ms
        // step while driving, measured), then the cell is assembled from the prebuilt ones
        const B = [E.f, E.w, E.s, E.px].find((b) => b && b.vcount && !b._geo);
        if (B) {
          if (performance.now() - t0 < budget * 0.5) geo(B); // else first thing next frame
          break;
        }
        finishCell(c, job.fine, E);
        job = null;
        lodDirty = true; // show it and start the next cell on the next pass
      }
    }
  }
  function finishCell(c, fine, E) {
    const g = toGroup(E, false);
    if (c.lod0) {
      // detail-tier swap: replace in place, keeping visibility
      g.visible = c.lod0.visible;
      root.remove(c.lod0);
      c.lod0.traverse((o) => o.geometry?.dispose());
    } else g.visible = false;
    c.lod0 = g;
    c.fine = fine;
    root.add(g);
    stats.lod0Built++;
  }
  function disposeCell(c) {
    if (!c.lod0) return;
    root.remove(c.lod0);
    c.lod0.traverse((o) => o.geometry?.dispose());
    c.lod0 = null;
    if (c.shown) {
      c.shown = false;
      maskData[c.id] = 0;
      maskDirty = true;
    }
  }
  function cellDist(c, cam) {
    const dx = Math.max(c.minX - cam.x, 0, cam.x - c.maxX);
    const dz = Math.max(c.minZ - cam.z, 0, cam.z - c.maxZ);
    const dy = Math.max(0, cam.y - c.maxY);
    return Math.hypot(dx, dy, dz);
  }

  function updateLOD(force) {
    const cam = ctx.engine.camera.position;
    const capture = ctx.engine.paused;
    if (!force && !lodDirty && cam.distanceToSquared(lastCam) < 16 && frame % 20 !== 0) return;
    lodDirty = false;
    lastCam.copy(cam);
    const need = [];
    for (const c of cells.values()) {
      const d = cellDist(c, cam);
      c.dist = d;
      if (c.lod0?.userData.facade) c.lod0.userData.facade.castShadow = d < nearCast;
      const want = dbg !== 'lod1' && d < lod0Dist + (c.shown ? 25 : 0);
      c.want = want;
      c.wantFine = want && d < fineDist + (c.fine ? 15 : 0);
      if (want && (!c.lod0 || c.fine !== c.wantFine)) need.push(c);
    }
    // missing cells first, then detail upgrades, then downgrades; nearest first within each
    const rank = (c) => (!c.lod0 ? 0 : c.wantFine ? 1 : 2);
    need.sort((a, b) => rank(a) - rank(b) || a.dist - b.dist);
    if (capture) {
      job = null;
      for (const c of need) buildCell(c, c.wantFine);
    } else {
      if (job && (!job.c.want || job.fine !== job.c.wantFine)) job = null; // stale: cancel
      if (!job && need.length) job = { c: need[0], fine: need[0].wantFine, E: makeE(true, need[0].wantFine), i: 0 };
    }
    for (const c of cells.values()) {
      const show = c.want && !!c.lod0;
      if (show) c.lastUsed = frame;
      if (c.lod0) c.lod0.visible = show;
      if (show !== c.shown) {
        c.shown = show;
        maskData[c.id] = show ? 255 : 0;
        maskDirty = true;
      }
    }
    // evict far LOD0 sets
    const built = [...cells.values()].filter((c) => c.lod0 && !c.want);
    if (stats.lod0Built > 0 && built.length > maxBuilt * 0.5) {
      built.sort((a, b) => b.dist - a.dist);
      for (let i = 0; i < built.length - maxBuilt * 0.5; i++) disposeCell(built[i]);
    }
    for (const r of regions.values()) {
      const dx = Math.max(r.minX - cam.x, 0, cam.x - r.maxX);
      const dz = Math.max(r.minZ - cam.z, 0, cam.z - r.maxZ);
      r.group.visible = dbg !== 'lod0' && Math.hypot(dx, dz) < drawDist;
    }
    if (maskDirty) {
      maskTex.needsUpdate = true;
      maskDirty = false;
    }
  }

  const tmpC = new THREE.Color();
  function updateUniforms() {
    const sky = ctx.sky;
    const night = nightOverride ?? (sky ? sky.nightFactor : 0);
    const day = 1 - night;
    shared.uNight.value = night;
    shared.uTime.value = ctx.engine.time;
    shared.uDayLight.value = Math.max(0, day);
    shared.uWet.value = ctx.weather?.wetness ?? 0;
    shared.uSignGlow.value = 0.12 + night * 2.4;
    const fog = scene.fog?.color;
    if (fog) shared.uSkyHorizon.value.copy(fog).multiplyScalar(0.25 + 0.95 * day);
    else shared.uSkyHorizon.value.setRGB(0.7, 0.75, 0.82).multiplyScalar(day);
    shared.uSkyZenith.value.setRGB(0.004 + 0.15 * day, 0.006 + 0.3 * day, 0.016 + 0.62 * day);
    if (fog) shared.uSkyZenith.value.lerp(tmpC.copy(fog).multiplyScalar(day), 0.2);
    shared.uGroundRefl.value.setRGB(0.05, 0.05, 0.052).multiplyScalar(0.15 + day);
    shared.uStreetGlow.value.setRGB(1.0, 0.68, 0.4).multiplyScalar(0.22 * night);
    shared.uOppColor.value.setRGB(0.3, 0.19, 0.14).multiplyScalar(0.2 + day * 0.8);
    if (sky?.sunDir) shared.uSunDir.value.copy(sky.sunDir);
  }

  // initial LOD0 around spawn (camera may not be placed yet)
  {
    const cam = { x: SPAWN.pos.x, y: 2, z: SPAWN.pos.z };
    if (dbg !== 'lod1') for (const c of cells.values()) {
      const d = cellDist(c, cam);
      if (d < Math.min(lod0Dist, 160)) buildCell(c, d < fineDist);
    }
  }
  onProgress(1);

  const unsubQ = ctx.quality.onChange?.((s) => {
    lod0Dist = LOD0_DIST[s.name] ?? 200;
    fineDist = FINE_DIST[s.name] ?? 72;
    nearCast = NEAR_CAST_DIST[s.name] ?? 0;
    tuneLod();
    drawDist = s.drawDistance || 1100;
    updateLOD(true);
  });

  const system = {
    name: 'buildings',
    count: plans.length,
    chunks: cells.size,
    plans,
    stats,
    buildMs: 0,
    root,
    setNight(f) {
      nightOverride = f == null ? null : Math.max(0, Math.min(1, f));
    },
    lateUpdate() {
      frame++;
      updateUniforms();
      updateLOD(frame < 3);
      if (job) pumpJob(3);
    },
    /** debug: { visibleLod0Cells, lod0Tris, lod1Tris } */
    info() {
      let n = 0, tris = 0, ptris = 0;
      for (const c of cells.values()) if (c.shown) {
        n++;
        tris += c.lod0.userData.tris;
        ptris += c.lod0.userData.proxyTris;
      }
      return { buildings: plans.length, cells: cells.size, lod0Cells: n, lod0TrisShown: tris, proxyTrisShown: ptris, lod1Tris: stats.lod1Tris, failed: stats.failed, firstError: stats.firstError, buildMs: system.buildMs, tm: stats.tm };
    },
    dispose() {
      unsubQ?.();
      scene.remove(root);
      root.traverse((o) => o.geometry?.dispose());
      for (const m of Object.values(M)) m.dispose();
      photo.A.dispose();
      photo.B.dispose();
      proc.A.dispose();
      proc.B.dispose();
      atlas.dispose();
      maskTex.dispose();
      for (const b of bodies) world.removeRigidBody(b);
    },
  };
  system.buildMs = Math.round(performance.now() - t0);
  tm.colliders = system.buildMs;
  stats.tm = tm;
  return system;
}

// ------------------------------------------------------------------------------------------------
// Demo lots for the westward district styles (review only; layout places the real ones)

// demo lots stand on raised slabs (open ground outside the map is turf, whose blade clumps would
// poke through a street laid at grade)
const DEMO_Y = 0.32;
/** Lots along a demo street at z = 0, x -3575 .. -3304 (clear of the westward map): north side faces south, south side north. */
function demoFootprints() {
  const out = [];
  let run = 90000;
  const row = (x0, widths, depth, style, north) => {
    const r = run++;
    const total = widths.reduce((a, b) => a + b, 0);
    let x = north ? x0 : x0 + total;
    widths.forEach((w, slot) => {
      const fr = north ? { ox: x, oz: -9, rx: 1, rz: 0, nx: 0, nz: 1 } : { ox: x, oz: 9, rx: -1, rz: 0, nx: 0, nz: -1 };
      out.push({ ...fr, y0: DEMO_Y, width: w, depth, style, district: 'bld_demo', street: 'Demo Street', endL: slot === 0, endR: slot === widths.length - 1, run: r, slot, key: [fr.ox, fr.oz] });
      x += north ? w : -w;
    });
  };
  row(-3575, [11.5, 10.4, 12.0, 10.8, 11.2, 10.0], 30, 'triple_decker', true);
  row(-3575, [18, 14, 22], 20, 'brighton_commercial', false);
  row(-3502, [7.2, 6.8, 7.6, 7.0, 8.0, 6.6, 7.4, 7.8], 22, 'bu_brownstone', true);
  row(-3502, [14, 11, 16, 12, 15], 20, 'harvard_sq_commercial', false);
  row(-3428, [34, 38], 26, 'campus_brick', true);
  row(-3428, [36], 24, 'midcentury_tower', false);
  row(-3388, [28], 22, 'midcentury_tower', false);
  row(-3350, [46], 17, 'georgian_hall', true);
  row(-3350, [38], 16, 'georgian_hall', false);
  return out;
}

/** Street, sidewalks and lawn under the demo lots. */
function demoGround() {
  const g = new THREE.Group();
  g.name = 'bld-demo-ground';
  const add = (x0, x1, z0, z1, top, color, rough) => {
    const m = new THREE.Mesh(new THREE.BoxGeometry(x1 - x0, top + 0.1, z1 - z0), new THREE.MeshStandardMaterial({ color, roughness: rough }));
    m.position.set((x0 + x1) / 2, (top - 0.1) / 2, (z0 + z1) / 2);
    m.receiveShadow = true;
    g.add(m);
  };
  add(-3600, -3290, -5, 5, DEMO_Y, 0x47484b, 0.92);
  add(-3600, -3290, -9, -5, DEMO_Y + 0.15, 0x9a968f, 0.95);
  add(-3600, -3290, 5, 9, DEMO_Y + 0.15, 0x9a968f, 0.95);
  add(-3600, -3290, -70, -9, DEMO_Y, 0x4f5f34, 1);
  add(-3600, -3290, 9, 70, DEMO_Y, 0x4f5f34, 1);
  return g;
}
