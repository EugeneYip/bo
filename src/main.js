import { Engine } from './core/engine.js';
import { Events } from './core/events.js';
import { Input } from './core/input.js';
import { Quality } from './core/quality.js';
import { initPhysics } from './core/physics.js';
import { installDebug, applyView } from './core/debug.js';
import { VIEWS } from './core/views.js';
import { createCameraRig } from './core/camera.js';
import { SPAWN } from './world/mapdata.js';
import { createWarmer } from './core/perf/warmup.js';
import { createAdaptive } from './core/perf/adaptive.js';
import { releaseStaticTextures } from './core/perf/texrelease.js';
import { releaseStaticGeometry } from './core/perf/georelease.js';
import { dropPlanData } from './core/perf/plandrop.js';
import { armHeapProbe, settleHeap, armIdleProbe, idleUntilCollected } from './core/perf/heapsettle.js';
import { createGcPacer } from './core/perf/gcpace.js';
// --- [atmosphere] imports ---
import { createSky } from './render/sky.js';
import { createPost } from './render/post.js';
import { createVegetation } from './world/vegetation.js';
import { createWater } from './world/water.js';
import { createLights } from './render/lights.js';
import { createWeather } from './world/weather.js';
// --- [/atmosphere] ---
// --- [layout] imports ---
import { buildWorld } from './world/world.js';
// --- [/layout] ---
// --- [buildings] imports ---
import { createBuildings, prefetchBuildingTextures } from './world/buildings/index.js';
// --- [/buildings] ---
// --- [landmarks] imports ---
import { buildLandmarks } from './world/landmarks/index.js';
// --- [/landmarks] ---
// --- [characters] imports ---
import { createPlayer } from './actors/player.js';
import { createPeds } from './actors/peds.js';
// --- [/characters] ---
// --- [vehicles] imports ---
import { createVehicles } from './vehicles/index.js';
// --- [/vehicles] ---
// --- [streetprops] imports ---
import { createProps } from './world/props/index.js';
// --- [/streetprops] ---
// --- [ui] imports ---
import { createUI } from './ui/hud.js';
// --- [/ui] ---
// --- [gameplay] imports ---
import { createGameplay } from './game/index.js';
// --- [/gameplay] ---
// --- [transit] imports ---
import { createTransit } from './transit/index.js';
// --- [/transit] ---

// Boot sequence. `ctx` is the shared game context passed to every system — see ARCHITECTURE.md.
// Each specialist owns ONE bracketed section below ([atmosphere], [layout], ...). Edit only your
// own sections so parallel branches merge cleanly.
//
// URL parameters (all optional):
//   ?view=<name>     start at a named view (core/views.js)
//   ?autostart=1     skip the title menu
//   ?paused=1        deterministic capture mode (no real-time simulation; use __game.advance)
//   ?capture=1       screenshot mode (no fades, preserveDrawingBuffer)
//   ?time=<hour>     time of day
//   ?hud=0           hide HUD
//   ?quality=<tier>  low | medium | high | ultra (explicit: adaptive quality never overrides it)
//   ?noadapt         no adaptive resolution (it never runs with ?paused / ?capture either)
//   ?nowarm / ?warm=1  skip the load-time GPU warm-up in play / force it in paused mode

const params = new URLSearchParams(location.search);

async function boot() {
  const heapProbe = armHeapProbe(); // [perf] see settleHeap below
  const idleProbe = armIdleProbe(); // [perf] ?perfdbg=idlegc experiment only (perf/heapsettle.js)
  const ctx = { events: new Events(), params };
  const canvas = document.getElementById('game-canvas');
  ctx.engine = new Engine(canvas, ctx);
  ctx.quality = new Quality(ctx.engine.renderer);
  ctx.engine.setPixelRatio(Math.min(devicePixelRatio * ctx.quality.settings.pixelRatio, ctx.quality.settings.maxPixelRatio));
  ctx.input = new Input(canvas);
  const debug = installDebug(ctx);
  const progress = (p, label) => ctx.ui?.setLoading?.(p, label);

  // --- [ui] early (loading screen) ---
  ctx.ui = createUI(ctx);
  // --- [/ui] ---
  progress(0.02, 'Starting physics');
  prefetchBuildingTextures(ctx); // [perf] facade arrays start on worker threads now, ready by the buildings step

  ctx.physics = await initPhysics();
  ctx.engine.physicsStep = () => ctx.physics.world.step();

  // --- [atmosphere] sky, lighting, post-processing, weather, water, vegetation ---
  progress(0.06, 'Raising the sun over the Harbor');
  ctx.sky = createSky(ctx);
  ctx.engine.add(ctx.sky, 10);
  ctx.post = createPost(ctx);
  ctx.engine.add(ctx.post, 950);
  // --- [/atmosphere] ---

  // --- [layout] roads, sidewalks, blocks, lots, ground, bridges ---
  ctx.world = await buildWorld(ctx, (p) => progress(0.08 + p * 0.5, 'Paving the cow paths'));
  if (ctx.world.update) ctx.engine.add(ctx.world, 20);
  // --- [/layout] ---

  // --- [buildings] ---
  ctx.buildings = await createBuildings(ctx, (p) => progress(0.58 + p * 0.2, 'Laying brownstone and brick'));
  ctx.engine.add(ctx.buildings, 25);
  // --- [/buildings] ---

  // --- [landmarks] ---
  ctx.landmarkSystem = await buildLandmarks(ctx, (p) => progress(0.6 + p * 0.08, 'Gilding the State House dome'));
  ctx.engine.add(ctx.landmarkSystem, 25);
  // --- [/landmarks] ---

  // --- [atmosphere] late: vegetation, water, street lights, weather (need ctx.world) ---
  progress(0.62, 'Turning the maples scarlet');
  ctx.vegetation = createVegetation(ctx);
  ctx.engine.add(ctx.vegetation, 25);
  ctx.water = createWater(ctx);
  ctx.engine.add(ctx.water, 26);
  ctx.lights = createLights(ctx);
  ctx.engine.add(ctx.lights, 27);
  ctx.weather = createWeather(ctx);
  ctx.engine.add(ctx.weather, 12);
  // --- [/atmosphere] ---

  // --- [streetprops] lamps, signals, hydrants, benches, signage ---
  ctx.props = await createProps(ctx, (p) => progress(0.6 + p * 0.06, 'Lighting the gas lamps'));
  ctx.engine.add(ctx.props, 950); // lateUpdate after the camera rig (900): culls against the final camera
  // --- [/streetprops] ---

  // --- [characters] player + pedestrians ---
  ctx.cameraRig = createCameraRig(ctx);
  ctx.player = await createPlayer(ctx);
  ctx.engine.add(ctx.player, 30);
  ctx.cameraRig.follow(ctx.player);
  ctx.player.teleport(SPAWN.pos.x, SPAWN.pos.z, SPAWN.heading);
  ctx.peds = await createPeds(ctx);
  ctx.engine.add(ctx.peds, 35);
  // --- [/characters] ---

  // --- [vehicles] player vehicles + traffic ---
  {
    const veh = createVehicles(ctx);
    ctx.engine.add(veh.system, 40);
    ctx.engine.add(veh.hazardSys, 41);
    ctx.engine.add(veh.render, 950);
  }
  // --- [/vehicles] ---

  // --- [transit] surface Green Line (light rail on street tracks) ---
  progress(0.92, 'Stringing the trolley wire');
  ctx.transit = createTransit(ctx);
  ctx.engine.add(ctx.transit, 42);
  // --- [/transit] ---

  // --- [gameplay] missions, economy, collectibles, save, audio ---
  progress(0.93, 'Hiding medallions along the Freedom Trail');
  const gameplay = createGameplay(ctx); // sets ctx.missions + ctx.audio
  ctx.engine.add(gameplay.system, 500);
  ctx.engine.add(gameplay.audio, 950); // listener follows the camera (after cameraRig @900)
  // --- [/gameplay] ---

  // --- [ui] late (HUD, menus, minimap) ---
  ctx.engine.add(ctx.cameraRig, 900);
  ctx.engine.add(ctx.ui, 1000);
  // --- [/ui] ---

  progress(0.97, 'Brewing coffee');
  const viewName = params.get('view');
  if (viewName && VIEWS[viewName]) applyView(ctx, VIEWS[viewName]);
  if (params.has('time')) ctx.sky.setTime(parseFloat(params.get('time')));
  if (params.get('hud') === '0') debug.hud(false);

  // --- [perf] GPU warm-up (every shader variant + texture + buffer before the loading screen
  // goes, so play never stalls on a first-use compile/upload) and adaptive resolution ---
  ctx.perf = { monitor: ctx.engine.monitor, warmer: createWarmer(ctx), adaptive: createAdaptive(ctx) };
  ctx.perf.warm = (object) => ctx.perf.warmer.warm(object);
  ctx.engine.add(ctx.perf.adaptive, 990);
  // capture/paused mode renders frames on demand (no real-time hitches to avoid): skip the warm-up
  // there (8-18 s on SwiftShader) unless ?warm=1; ?nowarm skips it in play
  ctx.weather?.prepareMaterials?.(); // wet-surface shader patch now, so rain onset never recompiles the city
  // static world geometry (outskirts band, layout streets and ground, transit lines) frees its vertex /
  // index arrays as they reach the GPU (perf/georelease.js; MB hooked / freed by owner)
  ctx.perf.geoRelease = releaseStaticGeometry(ctx);
  const warm = params.has('warm') || (!params.has('nowarm') && !params.has('paused'));
  if (warm) ctx.perf.warmStats = await ctx.perf.warmer.run((p) => progress(0.97 + p * 0.03, 'Warming up the city'));
  // perf s10: plan data no one reads after load (outskirts lots / trees) goes before the settle (perf/plandrop.js)
  ctx.perf.planDrop = dropPlanData(ctx);
  // the loading's garbage is collected now, not 40-90 s into play (perf/heapsettle.js; play only)
  if (!params.has('paused')) ctx.perf.heapSettle = await settleHeap(heapProbe);
  // static generated textures drop their CPU pixel copies once uploaded (perf/texrelease.js)
  ctx.perf.texFreedMB = Math.round(releaseStaticTextures(ctx) / 1048576);
  if (idleProbe) ctx.perf.idleGc = await idleUntilCollected(idleProbe, (+params.get('idlegc') || 30) * 1000);
  // ?perfdbg=gcpace experiment: an ordinary full GC provoked before V8's memory-reducer watchdog (perf/gcpace.js)
  const gcPacer = params.has('paused') ? null : createGcPacer(ctx);
  if (gcPacer) {
    ctx.engine.add(gcPacer, 996);
    ctx.perf.gcPace = gcPacer.stats;
  }
  // --- [/perf] ---

  if (params.has('paused')) {
    ctx.engine.paused = true;
    ctx.engine.advance(0.5);
  }
  ctx.engine.start();
  // let a couple of frames render (shader compilation) before reporting ready
  await new Promise((r) => setTimeout(r, 50));
  ctx.engine.advance(0);
  ctx.ui.hideLoading();
  debug.ready = true;
  ctx.events.emit('game:ready');
}

boot().catch((err) => {
  console.error(err);
  window.__game && window.__game.errors.push(String(err.stack || err));
  const root = document.getElementById('ui-root');
  if (root) root.insertAdjacentHTML('beforeend', `<pre style="position:fixed;inset:20px;color:#f66;background:#000c;padding:20px;white-space:pre-wrap;pointer-events:auto">${String(err.stack || err)}</pre>`);
});
