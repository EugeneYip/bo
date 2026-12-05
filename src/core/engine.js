import * as THREE from 'three';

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
// Deterministic capture mode (?paused=1 or window.__game.pause()):
//   the RAF loop stops advancing time; window.__game.advance(seconds) steps the
//   simulation in fixed increments and renders exactly once. Used by tools/shot.mjs.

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
    this.renderer.outputColorSpace = THREE.SRGBColorSpace;
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.renderer.toneMappingExposure = 1.0;
    this.renderer.shadowMap.enabled = true;
    this.renderer.shadowMap.type = THREE.PCFShadowMap; // r18x: PCF is soft-filtered; PCFSoft was removed
    this.renderer.info.autoReset = false;

    this.scene = new THREE.Scene();
    this.camera = new THREE.PerspectiveCamera(62, 1, 0.1, 4000);
    this.camera.position.set(0, 20, 40);

    this.systems = [];
    this.fixedDt = 1 / 60;
    this.accumulator = 0;
    this.time = 0; // simulated seconds since start
    this.frame = 0;
    this.timeScale = 1;
    this.paused = false; // capture mode: RAF does not advance sim
    this.running = false;
    this.renderFn = () => this.renderer.render(this.scene, this.camera);
    this.stats = { fps: 60, frameMs: 16.7, cpuMs: 0, drawCalls: 0, triangles: 0 };
    this._last = performance.now();
    this._fpsAcc = 0;
    this._fpsFrames = 0;
    this.physicsStep = null; // set by main once physics exists

    this.resize = this.resize.bind(this);
    addEventListener('resize', this.resize);
    this.resize();
  }

  setPixelRatio(ratio) {
    this.pixelRatio = ratio;
    this.renderer.setPixelRatio(ratio);
    this.resize();
  }

  resize() {
    const w = this.canvas.clientWidth || innerWidth;
    const h = this.canvas.clientHeight || innerHeight;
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
    this._last = performance.now();
    const loop = () => {
      if (!this.running) return;
      requestAnimationFrame(loop);
      const now = performance.now();
      let dt = (now - this._last) / 1000;
      this._last = now;
      this._fpsAcc += dt;
      this._fpsFrames++;
      if (this._fpsAcc > 0.5) {
        this.stats.fps = this._fpsFrames / this._fpsAcc;
        this.stats.frameMs = (this._fpsAcc / this._fpsFrames) * 1000;
        this._fpsAcc = 0;
        this._fpsFrames = 0;
      }
      if (this.paused) return;
      dt = Math.min(dt, 0.1) * this.timeScale;
      this.tick(dt);
    };
    requestAnimationFrame(loop);
  }

  stop() {
    this.running = false;
  }

  /** Advance simulation by dt seconds and render one frame. */
  tick(dt) {
    const t0 = performance.now();
    const ctx = this.ctx;
    this.accumulator += dt;
    let steps = 0;
    while (this.accumulator >= this.fixedDt && steps < 6) {
      for (const s of this.systems) if (s.fixedUpdate && !s.disabled) s.fixedUpdate(this.fixedDt, ctx);
      if (this.physicsStep) this.physicsStep(this.fixedDt);
      this.accumulator -= this.fixedDt;
      steps++;
    }
    if (steps === 6) this.accumulator = 0;
    this.time += dt;
    for (const s of this.systems) if (s.update && !s.disabled) s.update(dt, ctx);
    for (const s of this.systems) if (s.lateUpdate && !s.disabled) s.lateUpdate(dt, ctx);
    ctx.input?.endFrame();
    this.renderer.info.reset();
    this.renderFn(dt);
    this.stats.drawCalls = this.renderer.info.render.calls;
    this.stats.triangles = this.renderer.info.render.triangles;
    this.stats.cpuMs = performance.now() - t0;
    this.frame++;
  }

  /** Capture-mode helper: simulate `seconds` in fixed steps, rendering only the final frame. */
  advance(seconds = 0) {
    const ctx = this.ctx;
    const steps = Math.max(0, Math.round(seconds / this.fixedDt));
    for (let i = 0; i < steps; i++) {
      for (const s of this.systems) if (s.fixedUpdate && !s.disabled) s.fixedUpdate(this.fixedDt, ctx);
      if (this.physicsStep) this.physicsStep(this.fixedDt);
      for (const s of this.systems) if (s.update && !s.disabled) s.update(this.fixedDt, ctx);
      for (const s of this.systems) if (s.lateUpdate && !s.disabled) s.lateUpdate(this.fixedDt, ctx);
      this.time += this.fixedDt;
      ctx.input?.endFrame();
    }
    // Always run a zero-length update so cameras/HUD settle, then render.
    for (const s of this.systems) if (s.update && !s.disabled) s.update(0, ctx);
    for (const s of this.systems) if (s.lateUpdate && !s.disabled) s.lateUpdate(0, ctx);
    this.renderer.info.reset();
    this.renderFn(0);
    this.stats.drawCalls = this.renderer.info.render.calls;
    this.stats.triangles = this.renderer.info.render.triangles;
    this.frame++;
  }
}
