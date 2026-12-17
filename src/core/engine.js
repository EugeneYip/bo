import * as THREE from 'three';
import { FrameMonitor } from './perf/monitor.js';
import { installEmptyDrawSkip } from './perf/emptydraw.js';
import { installTwoPassTwins } from './perf/twopass.js';
import { installViewCull } from './perf/viewcull.js';
import { installBatchedGridCull } from './perf/batchcull.js';
import { installAOTransparencyPass } from './perf/aotransp.js';
import { installSlimShadowMaps } from './perf/slimshadow.js';
import { FrameRing } from './perf/framering.js';
import { installContextLossGuard } from './perf/ctxloss.js';

// Engine: owns the renderer, scene, main camera and the frame loop.
//
// Systems are plain objects registered with engine.add(system, order):
//   { name, fixedUpdate?(dt, ctx), update?(dt, ctx), lateUpdate?(dt, ctx), dispose?() }
// Order of a frame:
//   1. fixedUpdate for every system at a fixed 60 Hz (physics-driven logic), then physics.step()
//   2. update(dt)       (variable rate gameplay, animation)
//   3. lateUpdate(dt)   (camera follow, HUD, audio listener)
//   4. render           (engine.renderFn — replaced by render/post.js with the composer)
//
// Robustness (the loop must never stop rendering):
//   * every system call, the physics step and the render are guarded: an exception is logged once
//     per system/phase with its stack (console.error + window.__game.errors) and the frame goes on.
//     A method that throws on every frame for ~10 s is skipped for 5 s, then retried (circuit
//     breaker), so a broken system cannot flood the console or eat the frame. engine.errors lists
//     every failing system/phase with counts.
//   * if the post-processing renderFn throws, the frame falls back to a plain renderer.render so
//     the scene never freezes on screen.
//   * frame pacing: dt comes from the vsync-aligned rAF timestamp, is snapped to whole 60 Hz steps
//     when within 1 ms (no 0-step / 2-step judder on 60 Hz displays), at most 4 catch-up steps run
//     per frame (a slow frame no longer triggers a 6-step physics spiral), and returning to a
//     hidden tab or recovering from a stall never produces a giant dt.
//   * engine.alpha = leftover fixed-step fraction (0..1) for systems that interpolate render poses:
//     a system may define postPhysics(dt) (called after every physics step) to record the new
//     pose, then render lerp(previous, latest, engine.alpha) in update(). Without it a 60 Hz
//     simulation shown at 45-144 fps moves in uneven 0/1/2-step increments (judder).
//     advance() (capture mode) sets alpha = 1: captures show the latest state.
//
// Deterministic capture mode (?paused=1 or window.__game.pause()):
//   the RAF loop stops advancing time; window.__game.advance(seconds) steps the
//   simulation in fixed increments and renders exactly once. Used by tools/shot.mjs.

const MAX_STEPS = 4; // fixed steps per frame before the simulation slows down instead of spiralling
const BREAKER_FRAMES = 600; // consecutive throwing frames before a method is skipped
const BREAKER_PAUSE_MS = 5000;

export class Engine {
  constructor(canvas, ctx) {
    this.ctx = ctx;
    this.canvas = canvas;
    this.renderer = new THREE.WebGLRenderer({
      canvas,
      antialias: false,
      powerPreference: 'high-performance',
      stencil: false,
      depth: true,
      preserveDrawingBuffer: new URLSearchParams(location.search).has('capture'),
    });
    // perf s10: a lost WebGL context saves and reloads (released CPU copies cannot be uploaded again)
    installContextLossGuard(this);
    this.renderer.outputColorSpace = THREE.SRGBColorSpace;
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.renderer.toneMappingExposure = 1.0;
    this.renderer.shadowMap.enabled = true;
    this.renderer.shadowMap.type = THREE.PCFShadowMap; // r18x: PCF is soft-filtered; PCFSoft was removed
    // PCF maps get a one-byte color buffer instead of an unread RGBA8 one (see perf/slimshadow.js)
    installSlimShadowMaps(this.renderer);
    this.renderer.info.autoReset = false;
    // instanced / batched draws with nothing to draw skip the program and binding setup (installed
    // first: the two-pass twins below wrap it)
    installEmptyDrawSkip(this.renderer);
    // transparent double-sided materials: per-pass single-sided twins instead of a program rebuild per pass
    installTwoPassTwins(this.renderer);
    // map-wide batched meshes (trees) pre-cull their instances by ground cell in every pass (see perf/batchcull.js)
    installBatchedGridCull();
    // N8AO's two transparency coverage renders keep the beauty pass's shadow maps (see perf/aotransp.js)
    installAOTransparencyPass();
    // Shader errors are checked once per program at link time; with KHR_parallel_shader_compile
    // three polls completion instead of blocking (see perf/warmup.js).

    this.scene = new THREE.Scene();
    // instanced vehicle meshes: the camera draws only the instances in view (see perf/viewcull.js)
    installViewCull(this);
    this.camera = new THREE.PerspectiveCamera(62, 1, 0.1, 4000);
    this.camera.position.set(0, 20, 40);

    this.systems = [];
    this.fixedDt = 1 / 60;
    this.accumulator = 0;
    this.alpha = 0; // leftover fraction of a fixed step after this frame's steps (render interpolation)
    this.time = 0; // simulated seconds since start
    this.frame = 0;
    this.timeScale = 1;
    this.paused = false; // capture mode: RAF does not advance sim
    this.running = false;
    this.renderFn = () => this.renderer.render(this.scene, this.camera);
    this.stats = { fps: 60, frameMs: 16.7, cpuMs: 0, drawCalls: 0, triangles: 0, steps: 0, droppedMs: 0 };
    this._last = performance.now();
    this._fpsAcc = 0;
    this._fpsFrames = 0;
    this._resync = true; // next frame: do not trust the delta (start, tab return, stall)
    this.physicsStep = null; // set by main once physics exists
    this.monitor = new FrameMonitor();
    // error registry: key "system.phase" -> { count, consecutive, lastFrame, skipUntil, first }
    this.errors = new Map();
    // optional per-system timing (tools/perf_play.mjs, ?perfhud): name.phase -> ms this frame
    this.profile = null;
    // per-frame phase ring (perf/framering.js): ?perfring or enableRing() (tools/perf_freeze.mjs)
    this.ring = null;
    this.basePixelRatio = 1;
    this.dynamicScale = 1; // dynamic resolution factor (perf/adaptive.js), multiplies the base ratio

    this.resize = this.resize.bind(this);
    addEventListener('resize', this.resize);
    // Background tabs stop rAF; on return the first delta would be the whole hidden time.
    const resync = () => {
      this._resync = true;
      this.accumulator = 0;
    };
    document.addEventListener('visibilitychange', resync);
    addEventListener('pageshow', resync);
    addEventListener('focus', resync);
    this.resize();
    if (new URLSearchParams(location.search).has('perfring')) this.enableRing();
  }

  /** Per-frame phase timings for freeze hunting (perf/framering.js); turns on engine.profile. */
  enableRing() {
    if (!this.ring) this.ring = new FrameRing(this);
    return this.ring;
  }

  /** Base pixel ratio (quality tier x user render scale). The dynamic-resolution factor multiplies it. */
  setPixelRatio(ratio) {
    this.pixelRatio = ratio;
    this.basePixelRatio = ratio;
    this._applyPixelRatio();
  }

  /** Dynamic resolution (0.5..1); only perf/adaptive.js should call this. */
  setDynamicScale(scale) {
    const s = Math.max(0.4, Math.min(1, scale));
    if (Math.abs(s - this.dynamicScale) < 1e-3) return;
    this.dynamicScale = s;
    this._applyPixelRatio();
  }

  _applyPixelRatio() {
    const r = this.basePixelRatio * this.dynamicScale;
    if (Math.abs(this.renderer.getPixelRatio() - r) < 1e-4 && this._sized) return;
    this.renderer.setPixelRatio(r);
    this.resize();
  }

  resize() {
    const w = this.canvas.clientWidth || innerWidth;
    const h = this.canvas.clientHeight || innerHeight;
    this._sized = true;
    this.renderer.setSize(w, h, false);
    this.camera.aspect = w / h;
    this.camera.updateProjectionMatrix();
    this.ctx.events?.emit('resize', w, h);
  }

  add(system, order = 0) {
    system._order = order;
    this.systems.push(system);
    this.systems.sort((a, b) => a._order - b._order);
    return system;
  }

  remove(system) {
    const i = this.systems.indexOf(system);
    if (i >= 0) this.systems.splice(i, 1);
  }

  start() {
    if (this.running) return;
    this.running = true;
    this._resync = true;
    const loop = (ts) => {
      if (!this.running) return;
      const cb = this.ring ? performance.now() : 0;
      requestAnimationFrame(loop);
      // rAF's timestamp is the vsync-aligned frame start: far less jitter than performance.now()
      const now = typeof ts === 'number' && ts > 0 ? ts : performance.now();
      let raw = (now - this._last) / 1000;
      this._last = now;
      if (this._resync || raw < 0) {
        this._resync = false;
        raw = this.fixedDt;
      }
      this._fpsAcc += raw;
      this._fpsFrames++;
      if (this._fpsAcc > 0.5) {
        this.stats.fps = this._fpsFrames / this._fpsAcc;
        this.stats.frameMs = (this._fpsAcc / this._fpsFrames) * 1000;
        this._fpsAcc = 0;
        this._fpsFrames = 0;
      }
      if (this.paused) return;
      this.monitor.frame(raw * 1000);
      // a stall longer than 0.25 s (GC storm, tab switch, breakpoint): advance one step, not 0.1 s
      let dt = raw > 0.25 ? this.fixedDt : Math.min(raw, 0.1);
      // vsync snap: within 1 ms of a whole number of fixed steps -> exactly that many
      const k = Math.round(dt / this.fixedDt);
      if (k >= 1 && k <= 4 && Math.abs(dt - k * this.fixedDt) < 0.001) dt = k * this.fixedDt;
      this.tick(dt * this.timeScale);
      if (this.ring) this.ring.record(now, cb);
    };
    requestAnimationFrame(loop);
  }

  stop() {
    this.running = false;
  }

  /** Invoke system[phase](dt, ctx) with error isolation (and optional timing). */
  _call(s, phase, dt) {
    const key = s._errKeys?.[phase];
    if (key) {
      const e = this.errors.get(key);
      if (e && e.skipUntil && performance.now() < e.skipUntil) return;
    }
    const prof = this.profile;
    const t0 = prof ? performance.now() : 0;
    try {
      s[phase](dt, this.ctx);
      if (key) {
        const e = this.errors.get(key);
        if (e) e.consecutive = 0;
      }
    } catch (err) {
      this._fail(s, phase, err);
    }
    if (prof) {
      // per-system profile keys are built once (a template string per system per phase per frame
      // was the profiler's own garbage)
      const ks = s._profKeys || (s._profKeys = {});
      const k = ks[phase] || (ks[phase] = `${s.name || `system@${s._order}`}.${phase}`);
      prof[k] = (prof[k] || 0) + performance.now() - t0;
    }
  }

  _fail(s, phase, err) {
    const name = s.name || `system@${s._order}`; // unnamed systems: engine.add order from main.js
    const key = `${name}.${phase}`;
    if (!s._errKeys) s._errKeys = {};
    s._errKeys[phase] = key;
    let e = this.errors.get(key);
    if (!e) {
      e = { count: 0, consecutive: 0, lastFrame: -1, skipUntil: 0, first: String(err?.stack || err) };
      this.errors.set(key, e);
      console.error(`[engine] system "${name}" threw in ${phase} (frame ${this.frame}); the loop keeps running.\n`, err);
      try {
        window.__game?.errors?.push(`[engine] ${key}: ${String(err?.stack || err).slice(0, 1200)}`);
      } catch {
        /* ignore */
      }
    }
    e.count++;
    if (e.lastFrame !== this.frame) {
      e.consecutive++;
      e.lastFrame = this.frame;
    }
    if (e.consecutive >= BREAKER_FRAMES) {
      e.consecutive = 0;
      e.skipUntil = performance.now() + BREAKER_PAUSE_MS;
      console.warn(`[engine] ${key} has thrown for ${BREAKER_FRAMES} frames in a row (${e.count} total); skipping it for ${BREAKER_PAUSE_MS / 1000}s`);
    }
  }

  _step(ctx) {
    for (const s of this.systems) if (s.fixedUpdate && !s.disabled) this._call(s, 'fixedUpdate', this.fixedDt);
    if (this.physicsStep) {
      const t0 = this.profile ? performance.now() : 0;
      try {
        this.physicsStep(this.fixedDt);
      } catch (err) {
        this._fail({ name: 'physics' }, 'step', err);
      }
      if (this.profile) this.profile['physics.step'] = (this.profile['physics.step'] || 0) + performance.now() - t0;
    }
    // systems that interpolate render poses record the post-step state here (see engine.alpha)
    for (const s of this.systems) if (s.postPhysics && !s.disabled) this._call(s, 'postPhysics', this.fixedDt);
    void ctx;
  }

  _render(dt) {
    this.renderer.info.reset();
    this._fitNearPlane();
    const t0 = this.profile ? performance.now() : 0;
    try {
      this.renderFn(dt);
    } catch (err) {
      this._fail({ name: 'render' }, 'renderFn', err);
      // keep the picture alive without post-processing
      try {
        this.renderer.setRenderTarget(null);
        this.renderer.render(this.scene, this.camera);
      } catch (err2) {
        this._fail({ name: 'render' }, 'fallback', err2);
      }
    }
    if (this.profile) this.profile.render = (this.profile.render || 0) + performance.now() - t0;
    this.stats.drawCalls = this.renderer.info.render.calls;
    this.stats.triangles = this.renderer.info.render.triangles;
  }

  /**
   * Keep depth precision at altitude: near stays 0.1 m at street level and grows with camera height
   * only above 150 m (aerial and overview views), so water under the banks no longer streaks there.
   */
  _fitNearPlane() {
    const cam = this.camera;
    const h = cam.position.y;
    const near = h > 150 ? Math.min(4, 0.1 + (h - 150) * 0.0012) : 0.1;
    if (Math.abs(cam.near - near) > 1e-4) {
      cam.near = near;
      cam.updateProjectionMatrix();
    }
  }

  /** Advance simulation by dt seconds and render one frame. */
  tick(dt) {
    const t0 = performance.now();
    const ctx = this.ctx;
    this.accumulator += dt;
    let steps = 0;
    while (this.accumulator >= this.fixedDt - 1e-9 && steps < MAX_STEPS) {
      this._step(ctx);
      this.accumulator -= this.fixedDt;
      steps++;
    }
    if (this.accumulator >= this.fixedDt) {
      // too slow to keep up: drop the backlog (the game slows down briefly instead of spiralling)
      this.stats.droppedMs += (this.accumulator - (this.accumulator % this.fixedDt)) * 1000;
      this.accumulator %= this.fixedDt;
    }
    if (this.accumulator < 0) this.accumulator = 0;
    this.alpha = this.accumulator / this.fixedDt;
    this.stats.steps = steps;
    this.time += dt;
    for (const s of this.systems) if (s.update && !s.disabled) this._call(s, 'update', dt);
    for (const s of this.systems) if (s.lateUpdate && !s.disabled) this._call(s, 'lateUpdate', dt);
    ctx.input?.endFrame();
    this._render(dt);
    this.stats.cpuMs = performance.now() - t0;
    this.monitor.cpu(this.stats.cpuMs);
    this.frame++;
  }

  /** Capture-mode helper: simulate `seconds` in fixed steps, rendering only the final frame. */
  advance(seconds = 0) {
    const ctx = this.ctx;
    const steps = Math.max(0, Math.round(seconds / this.fixedDt));
    for (let i = 0; i < steps; i++) {
      this._step(ctx);
      for (const s of this.systems) if (s.update && !s.disabled) this._call(s, 'update', this.fixedDt);
      for (const s of this.systems) if (s.lateUpdate && !s.disabled) this._call(s, 'lateUpdate', this.fixedDt);
      this.time += this.fixedDt;
      ctx.input?.endFrame();
    }
    this.alpha = 1; // capture frames show the latest simulated state
    // Always run a zero-length update so cameras/HUD settle, then render.
    for (const s of this.systems) if (s.update && !s.disabled) this._call(s, 'update', 0);
    for (const s of this.systems) if (s.lateUpdate && !s.disabled) this._call(s, 'lateUpdate', 0);
    this._render(0);
    this.frame++;
  }
}
