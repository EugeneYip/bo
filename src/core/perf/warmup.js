import * as THREE from 'three';

// Load-time GPU warm-up: compile every shader program and upload every texture and vertex buffer
// the city will need BEFORE the loading screen goes away, so steady-state play never stalls on a
// first-use shader compile (hundreds of ms on laptop GPUs) or a 25 MB texture upload when the
// player walks into a new district.
//
//   await createWarmer(ctx).run(cb)    called once by main.js at the end of boot (?nowarm skips)
//   ctx.perf.warm(object3D)            for pooled templates created later (compiles + uploads in
//                                      the background with KHR_parallel_shader_compile)
//
// Three passes:
//   1. renderer.compileAsync over the whole scene (hidden objects included) with a render target
//      bound, so the variants match the post-processing main pass (linear output, no tone map).
//      KHR_parallel_shader_compile lets the driver compile in parallel without blocking.
//   2. renderer.initTexture for every texture referenced by a material (time-sliced).
//   3. one offscreen render with every object forced visible and frustum culling off: compiles the
//      shadow-depth variants (MeshDepthMaterial clones for alpha-tested / instanced / batched
//      casters, custom depth materials), uploads all geometry, and fills the shadow maps once.
//      Visibility and culling flags are restored immediately; nothing reaches the screen.
// Pass 1 only starts the compiles: with KHR_parallel_shader_compile the driver links them while
// pass 2 uploads (without it, the programs are created there and linked as the GPU process gets to
// them, as before).

// yield to the browser (loading screen animates); setTimeout fallback: rAF never fires in a background tab
const nextFrame = () => new Promise((r) => {
  let done = false;
  const go = () => {
    if (!done) {
      done = true;
      r();
    }
  };
  requestAnimationFrame(go);
  setTimeout(go, 50);
});
const timeout = (p, ms) => Promise.race([p, new Promise((r) => setTimeout(r, ms))]);

function collectTextures(root, out = new Set()) {
  root.traverse((o) => {
    const m = o.material;
    if (!m) return;
    for (const mm of Array.isArray(m) ? m : [m]) {
      for (const k in mm) {
        const v = mm[k];
        if (v && v.isTexture) out.add(v);
      }
      if (mm.uniforms) {
        for (const u of Object.values(mm.uniforms)) {
          const v = u && u.value;
          if (v && v.isTexture) out.add(v);
          else if (Array.isArray(v)) for (const x of v) if (x && x.isTexture) out.add(x);
        }
      }
    }
  });
  return out;
}

function uploadable(renderer, t) {
  if (t.isRenderTargetTexture || t.isVideoTexture || t.isDepthTexture) return false;
  if (renderer.properties.get(t).__webglTexture) return false;
  const im = t.image;
  if (t.isCubeTexture) return Array.isArray(im) && im.length === 6 && im.every((x) => x && (x.width || x.data));
  if (!im) return false;
  if (t.isDataTexture || t.isData3DTexture || t.isDataArrayTexture) return !!im.data;
  return (im.width || im.videoWidth || 0) > 0 && (im.complete !== false);
}

export function createWarmer(ctx) {
  const eng = ctx.engine;
  const renderer = eng.renderer;
  let rt = null;
  const target = () => (rt ||= new THREE.WebGLRenderTarget(16, 16, { type: THREE.HalfFloatType, depthBuffer: true }));

  /** Parallel-compile the materials of `root` against the live scene's lights/fog (main-pass state). */
  async function compile(root, maxWaitMs = 30000) {
    const prev = renderer.getRenderTarget();
    renderer.setRenderTarget(target());
    let p = null;
    try {
      const sceneArg = root === eng.scene ? null : eng.scene;
      // without KHR_parallel_shader_compile compileAsync only adds a console warning: compile
      // synchronously (the driver links on first use, which the forced render below triggers)
      if (renderer.extensions.has('KHR_parallel_shader_compile')) p = renderer.compileAsync(root, eng.camera, sceneArg);
      else renderer.compile(root, eng.camera, sceneArg);
    } catch (e) {
      console.warn('[perf] compileAsync failed', e);
    }
    renderer.setRenderTarget(prev);
    if (p) await timeout(p, maxWaitMs);
  }

  /** Upload textures of `root` that are not yet on the GPU, ~budgetMs per frame. */
  async function upload(root, budgetMs = 12, onProgress) {
    const list = [...collectTextures(root)].filter((t) => uploadable(renderer, t));
    let t0 = performance.now();
    for (let i = 0; i < list.length; i++) {
      try {
        renderer.initTexture(list[i]);
      } catch {
        /* exotic texture types: they upload on first use */
      }
      if (performance.now() - t0 > budgetMs) {
        onProgress?.(i / list.length);
        await nextFrame();
        t0 = performance.now();
      }
    }
    return list.length;
  }

  /**
   * Offscreen render of `root` with everything visible and unculled (shadow-depth variants, geometry
   * uploads). The scene's own lights/shadows are used; flags are restored right after.
   */
  function forceRender(root) {
    const saved = [];
    root.traverse((o) => {
      if (o.isLight) return; // a different light count would compile variants the game never uses
      saved.push(o, o.visible, o.frustumCulled);
      o.visible = true;
      o.frustumCulled = false;
    });
    const prev = renderer.getRenderTarget();
    const sm = renderer.shadowMap;
    const prevAuto = sm.autoUpdate, prevNeeds = sm.needsUpdate;
    // shadow maps that only refresh on demand (far-shadow carrier) must render once too
    const lights = [];
    eng.scene.traverse((o) => {
      if (o.isLight && o.castShadow && o.shadow) {
        lights.push(o, o.shadow.needsUpdate);
        o.shadow.needsUpdate = true;
      }
    });
    const drawEmpty = renderer.wfbDrawEmpty;
    try {
      sm.autoUpdate = true;
      renderer.wfbDrawEmpty = true; // empty instanced / batched draws compile their programs too (perf/emptydraw.js)
      renderer.setRenderTarget(target());
      renderer.render(root, eng.camera);
    } catch (e) {
      console.warn('[perf] warm-up render failed', e);
    } finally {
      renderer.wfbDrawEmpty = drawEmpty;
      renderer.setRenderTarget(prev);
      sm.autoUpdate = prevAuto;
      sm.needsUpdate = prevNeeds;
      for (let i = 0; i < lights.length; i += 2) if (lights[i].shadow.autoUpdate === false) lights[i].shadow.needsUpdate = true;
      for (let i = 0; i < saved.length; i += 3) {
        saved[i].visible = saved[i + 1];
        saved[i].frustumCulled = saved[i + 2];
      }
    }
  }

  const stats = { ms: 0, programsBefore: 0, programsAfter: 0, texturesUploaded: 0, compileMs: 0, uploadMs: 0, linkWaitMs: 0, forceMs: 0, renderMs: 0 };

  return {
    stats,
    compile,
    upload,
    forceRender,
    /** Full load-time warm-up of the live scene. */
    async run(onProgress) {
      const t0 = performance.now();
      stats.programsBefore = renderer.info.programs?.length ?? 0;
      onProgress?.(0);
      await nextFrame();
      // The sky builds scene.environment on its first update and landmarks then swap their fallback
      // env maps for it. Without this, every standard material would compile an env-less variant
      // here and ~70 programs would recompile in the first frames of play (measured).
      if (!eng.scene.environment) ctx.sky?.update?.(0);
      eng.systems.find((s) => s.name === 'landmarks')?.lib?.update?.(ctx.sky?.nightFactor ?? 0);
      let t = performance.now();
      // only started here: with KHR_parallel_shader_compile the driver links the programs while the
      // textures upload (one after the other before: up to the whole compile wait added to the load)
      const mainP = compile(eng.scene);
      stats.compileMs = Math.round(performance.now() - t);
      onProgress?.(0.1);
      t = performance.now();
      // 50 ms slices: the loading screen only redraws its progress bar, and every yield waits for a
      // frame (12 ms slices left ~0.7 s of the upload idle on a loaded machine, measured)
      stats.texturesUploaded = await upload(eng.scene, 50, (p) => onProgress?.(0.1 + p * 0.6));
      stats.uploadMs = Math.round(performance.now() - t);
      t = performance.now();
      await mainP;
      stats.linkWaitMs = Math.round(performance.now() - t);
      onProgress?.(0.7);
      await nextFrame();
      t = performance.now();
      // Stand-in casters for kinds that may not exist yet at load (streamed later): a plain mesh with
      // no normals (the buildings' LOD0 shadow proxies; its default depth variant compiled ~5.5 s into
      // play, measured) and one with normals. Degenerate triangles: nothing is rasterized.
      const stand = new THREE.Group();
      const mat = new THREE.MeshBasicMaterial({ colorWrite: false, depthWrite: false });
      const geos = [false, true].map((normals) => {
        const g = new THREE.BufferGeometry();
        g.setAttribute('position', new THREE.BufferAttribute(new Float32Array(9), 3));
        if (normals) g.setAttribute('normal', new THREE.BufferAttribute(new Float32Array(9), 3));
        const m = new THREE.Mesh(g, mat);
        m.castShadow = true;
        m.layers.set(5); // shadow-only layer: the main pass never draws (or compiles) these
        stand.add(m);
        return g;
      });
      eng.scene.add(stand);
      try {
        forceRender(eng.scene);
      } finally {
        eng.scene.remove(stand);
        for (const g of geos) g.dispose();
        mat.dispose();
      }
      stats.forceMs = Math.round(performance.now() - t);
      // one real frame through the post-processing chain (composer passes, bloom, AA, water SSR):
      // ~20 more programs that would otherwise compile on the first visible frame
      const drawEmpty = renderer.wfbDrawEmpty;
      try {
        renderer.wfbDrawEmpty = true;
        if (eng.renderFn) eng.renderFn(eng.fixedDt);
      } catch (e) {
        console.warn('[perf] warm-up post frame failed', e);
      } finally {
        renderer.wfbDrawEmpty = drawEmpty;
      }
      stats.renderMs = Math.round(performance.now() - t);
      onProgress?.(1);
      stats.programsAfter = renderer.info.programs?.length ?? 0;
      stats.ms = Math.round(performance.now() - t0);
      return stats;
    },
    /** Warm a pooled template / late-spawned object (never blocks a frame for long). */
    async warm(object) {
      if (!object) return;
      await compile(object);
      await upload(object, 4);
    },
    dispose() {
      rt?.dispose();
      rt = null;
    },
  };
}
