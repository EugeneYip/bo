import { VIEWS } from './views.js';
import { deckHeight } from '../world/roads.js';

// window.__game — automation & debugging API (used by tools/shot.mjs and critics).
//   __game.ready            true once the world is built and the first frames rendered
//   __game.pause()/resume() stop/start real-time simulation
//   __game.advance(sec)     simulate sec seconds in fixed steps, render one frame
//   __game.view(name)       apply a named view from core/views.js
//   __game.setTime(hour)    set time of day
//   __game.teleport(x,z,h)  move the player
//   __game.stats()          fps, draw calls, triangles, memory
//   __game.ctx              everything (for console debugging)
//   __game.deckHeight(e, s) the layout's bridge deck profile (QA tools work on dev and production builds)

export function installDebug(ctx) {
  const api = {
    ready: false,
    errors: [],
    ctx,
    deckHeight,
    pause() {
      ctx.engine.paused = true;
    },
    resume() {
      ctx.engine.paused = false;
    },
    advance(sec = 0) {
      ctx.engine.advance(sec);
    },
    setTime(hour) {
      ctx.sky?.setTime?.(hour);
    },
    setWeather(w) {
      ctx.weather?.set?.(w);
    },
    teleport(x, z, heading = 0) {
      ctx.player?.teleport?.(x, z, heading);
    },
    view(name) {
      const v = VIEWS[name];
      if (!v) throw new Error(`Unknown view "${name}". Known: ${Object.keys(VIEWS).join(', ')}`);
      return applyView(ctx, v);
    },
    applyView(v) {
      return applyView(ctx, v);
    },
    hud(visible) {
      ctx.ui?.setHudVisible?.(visible);
      const root = document.getElementById('ui-root');
      if (root) root.style.display = visible ? '' : 'none';
    },
    stats() {
      const r = ctx.engine.renderer;
      return {
        ...ctx.engine.stats,
        geometries: r.info.memory.geometries,
        textures: r.info.memory.textures,
        programs: r.info.programs?.length,
        quality: ctx.quality.tier,
        heapMB: performance.memory ? Math.round(performance.memory.usedJSHeapSize / 1048576) : null,
      };
    },
    /** Frame pacing / hitch stats, warm-up results, adaptive resolution state, system errors. */
    perf() {
      const e = ctx.engine;
      const w = e.monitor.window(600), c = e.monitor.window(600, 'cpu');
      const r1 = (v) => Math.round(v * 10) / 10;
      return {
        frame: { mean: r1(w.mean), p50: r1(w.p50), p90: r1(w.p90), p99: r1(w.p99), max: r1(w.max) },
        cpu: { mean: r1(c.mean), p90: r1(c.p90), max: r1(c.max) },
        hitches: e.monitor.hitches,
        bigHitches: e.monitor.bigHitches,
        lastHitch: e.monitor.lastHitch,
        droppedMs: Math.round(e.stats.droppedMs),
        dynamicScale: e.dynamicScale,
        pixelRatio: e.renderer.getPixelRatio(),
        quality: { tier: ctx.quality.tier, source: ctx.quality.source, explicit: ctx.quality.explicit, auto: ctx.quality.auto, detected: ctx.quality.detected, gpu: ctx.quality.gpu },
        adaptive: ctx.perf?.adaptive?.stats,
        warmup: ctx.perf?.warmStats,
        errors: Object.fromEntries([...e.errors].map(([k, v]) => [k, { count: v.count, first: v.first.split('\n').slice(0, 4).join(' | ') }])),
      };
    },
    views: Object.keys(VIEWS),
  };
  addEventListener('error', (e) => api.errors.push(String(e.message || e)));
  addEventListener('unhandledrejection', (e) => api.errors.push(String(e.reason?.stack || e.reason)));
  window.__game = api;
  return api;
}

export function applyView(ctx, v) {
  if (v.time != null) ctx.sky?.setTime?.(v.time);
  // Views are self-contained: weather and vehicle state never leak from the previous view.
  ctx.weather?.set?.(v.weather || 'clear');
  ctx.cameraOverride = null;
  if (v.vehicle && ctx.vehicles?.spawnPlayerVehicle) {
    ctx.vehicles.spawnPlayerVehicle(v.vehicle);
  } else {
    if (ctx.vehicles?.current && ctx.vehicles?.exitPlayerVehicle) ctx.vehicles.exitPlayerVehicle(true);
    if (v.player) ctx.player?.teleport?.(v.player.x, v.player.z, v.player.heading ?? 0);
  }
  if (v.camera) {
    ctx.cameraOverride = { pos: v.camera.pos, target: v.camera.target, fov: v.camera.fov };
  }
  ctx.events.emit('view:applied', v);
}
