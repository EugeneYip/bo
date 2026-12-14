#!/usr/bin/env node
// Real-time performance soak: plays the PRODUCTION build (vite build + vite preview) in headless
// Chromium in real time (no capture mode) and writes a hitch report.
//
//   node tools/perf_play.mjs [--out .shots/perf] [--quality auto|low|medium|high|ultra]
//                            [--w 1280] [--h 720] [--scale 1] [--nobuild] [--noprofile]
//                            [--phases foot,drive,tab] [--url http://...] [--extra k=v&k2=v2] [--draw]
//                            [--noalloc] [--dist .shots/perf-dist]   (--nobuild --dist <old build>: A/B)
//                            [--allocmode old]  allocation sampling without objects that die young
//                            [--drive <sec>]  drive phase length (route re-driven back and forth)
//                            [--route west]  drive Kenmore -> BU -> Packard's Corner -> Allston instead
//                            [--tracegc]  V8 trace: every full GC (pause, phases, heap, reason) and the
//                                         CPU share of long main-thread tasks (the CPU profile is unreliable then)
// Takes a machine-wide headless-browser slot (tools/slots.mjs) for the whole session.
// By default draw calls are no-ops (see NODRAW below): this machine's GPU is CPU SwiftShader shared
// with other agents, so real rasterisation makes frames take seconds and buries the main-thread work.
//
// Session (sim time; headless SwiftShader runs slower than real time, so phases are bounded by
// wall-clock seconds * --scale):
//   foot   on foot: Downtown Crossing (Washington St), Boston Common diagonal, Back Bay (Newbury St)
//   drive  enter a car, drive an A* route over the road graph: Back Bay -> Mass Ave -> Harvard
//          Bridge -> Cambridge -> Longfellow Bridge -> Cambridge St -> Government Center -> North End
//   tab    hide the tab (page frozen) for 4 s, return, keep driving (catches giant-dt stalls)
//
// Recorded: rAF deltas, tick (main-thread frame) time with a per-system breakdown, long tasks,
// renderer.info.programs / memory.textures / memory.geometries deltas per frame (runtime shader
// compiles and uploads), JS heap, page errors and console errors/warnings, and a CDP CPU profile
// mapped through source maps so every hitch is attributed to source functions.
//
// Output: <out>/perf_report.json and <out>/perf_summary.txt (also printed).
// Absolute frame times under SwiftShader are meaningless; read hitches RELATIVE to the median frame
// ("excess" columns) and the attribution.
import { createRequire } from 'node:module';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { acquireBrowserSlot } from './slots.mjs';

const require = createRequire(import.meta.url);
const { chromium } = require('playwright');

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const args = Object.fromEntries(
  process.argv.slice(2).reduce((acc, a, i, arr) => {
    if (a.startsWith('--')) acc.push([a.slice(2), arr[i + 1] && !arr[i + 1].startsWith('--') ? arr[i + 1] : '1']);
    return acc;
  }, []),
);
const out = path.resolve(root, args.out || '.shots/perf');
const W = +(args.w || 1280), H = +(args.h || 720);
const SCALE = +(args.scale || 1);
const PHASES = (args.phases || 'foot,drive,tab').split(',');
const PROFILE = !args.noprofile;
const NODRAW = args.draw ? false : true; // --draw 1 renders for real (only meaningful on an idle machine)
const distDir = path.resolve(root, args.dist || '.shots/perf-dist'); // --dist <dir> --nobuild replays an older build (A/B)
fs.mkdirSync(out, { recursive: true });

const log = (...a) => console.log(`[perf ${((Date.now() - T0) / 1000).toFixed(0).padStart(4)}s]`, ...a);
const T0 = Date.now();

// ------------------------------------------------------------------ build + serve
let server = null;
let base = args.url;
if (!base) {
  const vite = await import('vite');
  if (!args.nobuild || !fs.existsSync(path.join(distDir, 'index.html'))) {
    log('building production bundle (with source maps) ->', path.relative(root, distDir));
    await vite.build({ root, logLevel: 'warn', build: { outDir: distDir, emptyOutDir: true, sourcemap: true } });
  }
  server = await vite.preview({
    root,
    logLevel: 'error',
    build: { outDir: distDir },
    preview: { port: 6100 + Math.floor(Math.random() * 500), strictPort: false, host: '127.0.0.1', open: false },
  });
  base = server.resolvedUrls.local[0];
}

const release = await acquireBrowserSlot({ label: `perf ${path.basename(out)}` });
const browser = await chromium.launch({
  args: ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist', '--disable-gpu-sandbox', '--enable-precise-memory-info', '--js-flags=--expose-gc'],
});
const page = await browser.newPage({ viewport: { width: W, height: H }, deviceScaleFactor: 1 });
const consoleErrors = [];
const pageErrors = [];
page.on('console', (m) => {
  if (m.type() === 'error' || m.type() === 'warning') consoleErrors.push({ t: Date.now() - T0, type: m.type(), text: m.text().slice(0, 600) });
});
page.on('pageerror', (e) => pageErrors.push({ t: Date.now() - T0, text: String(e.stack || e).slice(0, 1500) }));
page.on('crash', () => pageErrors.push({ t: Date.now() - T0, text: 'PAGE CRASHED' }));

// In-page recorders installed before any game code runs.
await page.addInitScript((NODRAW) => {
  const P = (window.__perf = { raf: [], longtasks: [], marks: [] });
  // WebGL accounting: shader compiles/links, sync program queries (where a compile is waited for),
  // texture / buffer upload bytes and the main-thread ms spent in those calls. With NODRAW the draw
  // calls become no-ops so the shared, CPU-only SwiftShader GPU process stops dominating the frame and
  // the main-thread work (JS, uploads, compiles, GC) becomes measurable in real time.
  const C = (window.__perfGL = { compile: 0, link: 0, syncMs: 0, syncN: 0, texBytes: 0, texMs: 0, texN: 0, bufBytes: 0, bufMs: 0, bufN: 0, draws: 0, allocBytes: 0 });
  const timed = (proto, name, acc) => {
    const o = proto[name];
    if (!o) return;
    proto[name] = function (...a) {
      const t = performance.now();
      try {
        return o.apply(this, a);
      } finally {
        acc(a, performance.now() - t);
      }
    };
  };
  // texImage* with no pixel source only allocates storage (render targets): counted as alloc, not upload
  const srcBytes = (src) => (src && typeof src === 'object' ? (src.width || src.videoWidth || 0) * (src.height || src.videoHeight || 0) * 4 || src.byteLength || 0 : 0);
  const texImgBytes = (a, is3D) => {
    const n = a.length;
    if (n >= (is3D ? 10 : 9) && typeof a[3] === 'number') {
      const b = a[3] * a[4] * (is3D ? a[5] : 1) * 4;
      return a[n - 1] == null ? [0, b] : [b, 0];
    }
    return [srcBytes(a[n - 1]), 0];
  };
  // texSubImage2D(target, level, x, y, w, h, format, type, pixels) | (target, level, x, y, format, type, source)
  const texSubBytes = (a, is3D) => {
    const n = a.length, wi = is3D ? 5 : 4;
    if (n >= (is3D ? 11 : 9) && typeof a[wi] === 'number') return a[wi] * a[wi + 1] * (is3D ? a[7] : 1) * 4;
    return srcBytes(a[n - 1]);
  };
  // the call sites of big uploads / allocations (mapped through source maps in the analysis)
  P.bigUploads = [];
  const note = (kind, bytes) => {
    if (bytes >= 2097152 && P.bigUploads.length < 300) P.bigUploads.push({ t: performance.now(), kind, MB: +(bytes / 1048576).toFixed(2), stack: String(new Error().stack).split('\n').slice(3, 14).join('\n') });
  };
  for (const proto of [WebGL2RenderingContext.prototype, WebGLRenderingContext.prototype]) {
    timed(proto, 'compileShader', () => C.compile++);
    timed(proto, 'linkProgram', () => C.link++);
    for (const n of ['getProgramParameter', 'getShaderParameter', 'getProgramInfoLog', 'getShaderInfoLog', 'getActiveUniform', 'getActiveAttrib', 'getUniformLocation', 'getAttribLocation']) timed(proto, n, (a, ms) => { C.syncMs += ms; C.syncN++; });
    for (const [n, is3D] of [['texImage2D', false], ['texImage3D', true]]) timed(proto, n, (a, ms) => { const [up, al] = texImgBytes(a, is3D); C.texN++; C.texMs += ms; C.texBytes += up; C.allocBytes += al; note(up ? n : `${n}(alloc)`, up || al); });
    for (const [n, is3D] of [['texSubImage2D', false], ['texSubImage3D', true]]) timed(proto, n, (a, ms) => { const b = texSubBytes(a, is3D); C.texN++; C.texMs += ms; C.texBytes += b; note(n, b); });
    for (const n of ['compressedTexImage2D', 'compressedTexSubImage2D']) timed(proto, n, (a, ms) => { C.texN++; C.texMs += ms; C.texBytes += a[a.length - 1]?.byteLength || 0; });
    timed(proto, 'texStorage2D', (a) => { C.allocBytes += a[3] * a[4] * 4; note('texStorage2D(alloc)', a[3] * a[4] * 4); });
    timed(proto, 'bufferData', (a, ms) => { C.bufN++; C.bufMs += ms; C.bufBytes += typeof a[1] === 'number' ? a[1] : a[1]?.byteLength || 0; });
    timed(proto, 'bufferSubData', (a, ms) => { C.bufN++; C.bufMs += ms; C.bufBytes += a[4] ? a[4] * (a[2]?.BYTES_PER_ELEMENT || 1) : a[2]?.byteLength || 0; });
    if (NODRAW) {
      for (const n of ['drawElements', 'drawArrays', 'drawElementsInstanced', 'drawArraysInstanced', 'drawRangeElements', 'blitFramebuffer']) if (proto[n]) proto[n] = function () { C.draws++; };
    }
  }
  if (NODRAW) {
    for (const proto of [WebGL2RenderingContext.prototype, WebGLRenderingContext.prototype]) {
      const ge = proto.getExtension;
      proto.getExtension = function (name) {
        const ext = ge.call(this, name);
        if (ext && /multi_draw/i.test(name) && !ext.__perfPatched) {
          ext.__perfPatched = true;
          for (const k of ['multiDrawElementsWEBGL', 'multiDrawArraysWEBGL', 'multiDrawElementsInstancedWEBGL', 'multiDrawArraysInstancedWEBGL', 'multiDrawElementsInstancedBaseVertexBaseInstanceWEBGL']) if (ext[k]) ext[k] = function () { C.draws++; };
        }
        return ext;
      };
    }
  }
  const loop = (t) => {
    P.raf.push(performance.now());
    requestAnimationFrame(loop);
  };
  requestAnimationFrame(loop);
  try {
    new PerformanceObserver((list) => {
      for (const e of list.getEntries()) P.longtasks.push([e.startTime, e.duration]);
    }).observe({ type: 'longtask', buffered: true });
  } catch {
    /* unsupported */
  }
  window.__perfMarker = function __perfMarker(ms) {
    const t0 = performance.now();
    while (performance.now() - t0 < ms) {
      /* busy */
    }
    return t0;
  };
}, NODRAW);

const cdp = await page.context().newCDPSession(page);
const q = new URLSearchParams({ autostart: '1' });
if (args.quality && args.quality !== 'auto') q.set('quality', args.quality);
if (args.extra) for (const kv of args.extra.split('&')) { const [k, v] = kv.split('='); q.set(k, v ?? '1'); }
const url = `${base}?${q}`;
log('loading', url);
const tLoad = Date.now();
await page.goto(url, { waitUntil: 'domcontentloaded', timeout: 180000 });
let loadOk = true;
try {
  await page.waitForFunction(() => window.__game && (window.__game.ready || window.__game.errors.length), null, { timeout: 300000, polling: 500 });
} catch {
  loadOk = false;
}
const loadMs = Date.now() - tLoad;
const boot = await page.evaluate(() => ({ ready: !!window.__game?.ready, errors: window.__game?.errors || [], stats: window.__game?.stats?.(), warm: window.__game?.ctx?.perf?.warmStats || null, texFreedMB: window.__game?.ctx?.perf?.texFreedMB ?? null }));
log(`ready=${boot.ready} in ${loadMs} ms`, JSON.stringify(boot.stats));
if (!loadOk || !boot.ready) {
  fs.writeFileSync(path.join(out, 'perf_report.json'), JSON.stringify({ url, loadMs, boot, pageErrors, consoleErrors }, null, 2));
  log('game failed to become ready; see report');
  await browser.close();
  release();
  if (server) await new Promise((r) => server.httpServer.close(r));
  process.exit(1);
}

// ------------------------------------------------------------------ in-page instrumentation + driver
await page.evaluate(() => {
  const G = window.__game, ctx = G.ctx, eng = ctx.engine, r = eng.renderer, P = window.__perf;
  P.frames = []; // [start, tickMs, dtSim, newPrograms, newTextures, newGeometries, heapMB]
  P.slow = []; // { i, start, ms, parts: [[name, ms]...] }
  P.sysTotals = {}; // name -> total ms
  P.samples = [];
  P.events = [];
  P.phase = 'boot';
  let cur = null; // per-frame part accumulator
  const add = (name, ms) => {
    if (cur) cur[name] = (cur[name] || 0) + ms;
  };
  const wrapSys = (s) => {
    if (s.__perfWrapped) return;
    s.__perfWrapped = true;
    for (const k of ['fixedUpdate', 'update', 'lateUpdate']) {
      const f = s[k];
      if (typeof f !== 'function') continue;
      const label = `${s.name || `system@${s._order}`}.${k === 'fixedUpdate' ? 'fixed' : k === 'update' ? 'upd' : 'late'}`;
      s[k] = function (...a) {
        const t = performance.now();
        try {
          return f.apply(this, a);
        } finally {
          add(label, performance.now() - t);
        }
      };
    }
  };
  const wrapAll = () => eng.systems.forEach(wrapSys);
  wrapAll();
  setInterval(wrapAll, 1000);
  const ps = eng.physicsStep;
  // Rapier's internal profiler: where the step time goes (broad/narrow phase, solver, islands...)
  P.rapier = { n: 0, wall: 0, step: 0, collision: 0, broad: 0, narrow: 0, solver: 0, islands: 0, user: 0, ccd: 0, max: 0, maxAt: 0 };
  const W = ctx.physics?.world;
  try {
    if (W) W.profilerEnabled = true;
  } catch {
    /* older rapier */
  }
  if (ps) eng.physicsStep = (dt) => {
    const t = performance.now();
    ps(dt);
    const ms = performance.now() - t;
    add('physics.step', ms);
    const R = P.rapier;
    R.n++;
    R.wall += ms;
    if (ms > R.max) {
      R.max = ms;
      R.maxAt = t;
    }
    try {
      R.step += W.timingStep();
      R.collision += W.timingCollisionDetection();
      R.broad += W.timingBroadPhase();
      R.narrow += W.timingNarrowPhase();
      R.solver += W.timingSolver();
      R.islands += W.timingIslandConstruction();
      R.user += W.timingUserChanges();
      R.ccd += W.timingCcd();
    } catch {
      /* profiler unavailable */
    }
  };
  let renderFnRef = null, wrappedRender = null;
  const wrapRender = () => {
    if (eng.renderFn === wrappedRender) return;
    renderFnRef = eng.renderFn;
    const rf = renderFnRef;
    wrappedRender = eng.renderFn = (dt) => { const t = performance.now(); rf(dt); add('render', performance.now() - t); };
  };
  wrapRender();
  // what is still lazily pending on the GPU right after load (warm-up coverage)
  P.pending = (() => {
    const props = r.properties;
    const mats = new Set(), texs = new Set();
    ctx.engine.scene.traverse((o) => {
      const m = o.material;
      if (!m) return;
      for (const mm of Array.isArray(m) ? m : [m]) {
        mats.add(mm);
        for (const k in mm) {
          const v = mm[k];
          if (v && v.isTexture) texs.add(v);
        }
        if (mm.uniforms) for (const u of Object.values(mm.uniforms)) if (u && u.value && u.value.isTexture) texs.add(u.value);
      }
    });
    const noProg = [], noTex = [];
    for (const m of mats) if (!props.get(m).currentProgram) noProg.push(`${m.type}:${m.name || ''}`);
    let mb = 0;
    for (const t of texs) {
      const tp = props.get(t);
      if (!tp.__webglTexture && !t.isRenderTargetTexture) {
        const im = t.image || {};
        const w = im.width || 0, h = im.height || 0, d = im.depth || 1;
        mb += (w * h * d * 4 * 1.33) / 1048576;
        noTex.push(`${t.name || t.constructor?.name || 'tex'} ${w}x${h}${d > 1 ? 'x' + d : ''}`);
      }
    }
    let objects = 0, meshes = 0;
    ctx.engine.scene.traverse((o) => { objects++; if (o.isMesh) meshes++; });
    return { objects, meshes, materials: mats.size, materialsWithoutProgram: noProg.length, noProg: noProg.slice(0, 80), textures: texs.size, texturesNotUploaded: noTex.length, notUploadedMB: +mb.toFixed(1), noTex: noTex.slice(0, 80), physics: (() => { try { const w = ctx.physics.world; let dyn = 0, kin = 0, awake = 0; w.bodies.forEach((b) => { if (b.isDynamic()) { dyn++; if (!b.isSleeping()) awake++; } else if (b.isKinematic()) kin++; }); return { bodies: w.bodies.len(), colliders: w.colliders.len(), dynamic: dyn, awake, kinematic: kin }; } catch (e) { return String(e); } })(), pointLights: (() => { let n = 0; ctx.engine.scene.traverse((o) => { if (o.isPointLight || o.isSpotLight) n++; }); return n; })() };
  })();
  P.newPrograms = [];
  let progSeen = new Set((r.info.programs || []).map((p) => p.id));
  const origTick = eng.tick.bind(eng);
  let medianEst = 30;
  eng.tick = (dt) => {
    wrapRender();
    const p0 = r.info.programs ? r.info.programs.length : 0, t0 = r.info.memory.textures, g0 = r.info.memory.geometries;
    const C = window.__perfGL, c0 = { ...C };
    cur = {};
    const s = performance.now();
    try {
      origTick(dt);
    } finally {
      const ms = performance.now() - s;
      const parts = cur;
      cur = null;
      const np = (r.info.programs ? r.info.programs.length : 0) - p0, nt = r.info.memory.textures - t0, ng = r.info.memory.geometries - g0;
      const i = P.frames.length;
      const gl = { link: C.link - c0.link, syncMs: C.syncMs - c0.syncMs, texMB: (C.texBytes - c0.texBytes) / 1048576, texMs: C.texMs - c0.texMs, bufMB: (C.bufBytes - c0.bufBytes) / 1048576, bufMs: C.bufMs - c0.bufMs, allocMB: (C.allocBytes - c0.allocBytes) / 1048576 };
      // [start, tickMs, dt, newPrograms, newTextures, newGeometries, calls, tris, links, syncMs, texMB, texMs, bufMB, bufMs, allocMB]
      P.frames.push([s, ms, dt, np, nt, ng, eng.stats.drawCalls, eng.stats.triangles, gl.link, +gl.syncMs.toFixed(2), +gl.texMB.toFixed(3), +gl.texMs.toFixed(2), +gl.bufMB.toFixed(3), +gl.bufMs.toFixed(2), +gl.allocMB.toFixed(2)]);
      for (const k in parts) P.sysTotals[k] = (P.sysTotals[k] || 0) + parts[k];
      if (np !== 0 && r.info.programs) {
        for (const pr of r.info.programs) {
          if (progSeen.has(pr.id)) continue;
          // why a new variant: token diff against the closest existing program (same name first)
          const k = String(pr.cacheKey), kt = k.split(',');
          let best = null, bestD = 1e9;
          for (const o of r.info.programs) {
            if (o === pr || !progSeen.has(o.id)) continue;
            const ot = String(o.cacheKey).split(',');
            let d = Math.abs(ot.length - kt.length) * 4 + (o.name === pr.name ? 0 : 2);
            for (let j = 0; j < Math.min(ot.length, kt.length); j++) if (ot[j] !== kt[j]) d++;
            if (d < bestD) {
              bestD = d;
              best = { o, ot };
            }
          }
          const diff = [];
          if (best) for (let j = 0; j < Math.max(best.ot.length, kt.length) && diff.length < 12; j++) if (best.ot[j] !== kt[j]) diff.push(`${j}:${String(best.ot[j]).slice(0, 40)}->${String(kt[j]).slice(0, 40)}`);
          // who draws with it: objects whose material currently holds this program
          const users = [];
          window.__game.ctx.engine.scene.traverse((o) => {
            if (users.length >= 4 || !o.material) return;
            for (const m of Array.isArray(o.material) ? o.material : [o.material]) {
              if (r.properties.get(m).currentProgram !== pr) continue;
              let top = o;
              while (top.parent && top.parent.type !== 'Scene') top = top.parent;
              users.push(`${top.name || top.type}/${o.name || o.type}${o.isInstancedMesh ? `[${o.count}]` : ''}`);
              break;
            }
          });
          if (!users.length && /^(depth|distance),/.test(k)) {
            // shadow-depth variants are not object materials: list casters drawn with a custom depth
            // material holding this program, else visible casters whose geometry matches the key
            const noNormals = /,(\d+),/.test(k) && kt[54] !== undefined && !(+kt[54] & (1 << 23));
            window.__game.ctx.engine.scene.traverse((o) => {
              if (users.length >= 6 || !o.castShadow || !(o.isMesh || o.isPoints || o.isLine)) return;
              const cd = o.customDepthMaterial || o.customDistanceMaterial;
              const hit = cd ? r.properties.get(cd).currentProgram === pr : noNormals && !o.geometry?.attributes?.normal && !o.isInstancedMesh;
              if (!hit) return;
              let top = o;
              while (top.parent && top.parent.type !== 'Scene') top = top.parent;
              users.push(`${cd ? 'depth of ' : 'caster '}${top.name || top.type}/${o.name || o.type}`);
            });
          }
          P.newPrograms.push({ t: s, name: pr.name, key: k.slice(0, 160), vs: best ? best.o.name : null, diff, users });
        }
        progSeen = new Set(r.info.programs.map((p) => p.id));
      }
      medianEst += (ms > medianEst ? 0.02 : -0.02) * medianEst; // running median-ish
      if (ms > 30 || np > 0 || nt > 0 || gl.link > 0 || gl.texMB > 0.5 || gl.bufMB > 1) {
        const arr = Object.entries(parts).filter(([, v]) => v > 0.5).sort((a, b) => b[1] - a[1]).slice(0, 10).map(([k, v]) => [k, +v.toFixed(1)]);
        P.slow.push({ i, start: s, ms: +ms.toFixed(1), np, nt, ng, gl, phase: P.phase, parts: arr });
      }
    }
  };
  // 1 Hz samples
  setInterval(() => {
    const v = ctx.vehicles?.current, pp = ctx.player?.position;
    const x = v ? v.x : pp?.x, z = v ? v.z : pp?.z;
    P.samples.push({
      t: performance.now(),
      phase: P.phase,
      programs: r.info.programs?.length,
      textures: r.info.memory.textures,
      geometries: r.info.memory.geometries,
      heapMB: performance.memory ? +(performance.memory.usedJSHeapSize / 1048576).toFixed(1) : null,
      calls: eng.stats.drawCalls,
      tris: eng.stats.triangles,
      fps: +eng.stats.fps.toFixed(1),
      x: x != null ? Math.round(x) : null,
      z: z != null ? Math.round(z) : null,
      district: (() => { try { const d = ctx.world?.districtAt?.(x, z); return d?.id || d?.name || d || null; } catch { return null; } })(),
      inCar: !!v,
      speed: v ? +Math.abs(v.speed || 0).toFixed(1) : +(ctx.player?.speed || 0).toFixed(1),
      quality: ctx.quality?.tier,
      pixelRatio: eng.renderer.getPixelRatio(),
      simTime: +eng.time.toFixed(1),
      phys: (() => {
        try {
          let active = 0;
          W.forEachActiveRigidBody(() => active++);
          return { bodies: W.bodies.len(), colliders: W.colliders.len(), active };
        } catch {
          return null;
        }
      })(),
    });
  }, 1000);

  // ---------------- driver: waypoint follower for walking and driving
  const D = (P.driver = { mode: 'idle', path: null, idx: 0, stuck: 0, lastProg: 0, resets: 0, target: 0 });
  const keys = ctx.input.keys;
  const setKey = (code, on) => (on ? keys.add(code) : keys.delete(code));
  const releaseAll = () => ['KeyW', 'KeyA', 'KeyS', 'KeyD', 'ShiftLeft', 'Space'].forEach((k) => keys.delete(k));
  D.releaseAll = releaseAll;
  const wrap = (a) => Math.atan2(Math.sin(a), Math.cos(a));
  // advance idx past waypoints we have reached; return a lookahead point
  function look(x, z, dist) {
    const p = D.path;
    while (D.idx < p.length - 1) {
      const a = p[D.idx], b = p[D.idx + 1];
      const abx = b.x - a.x, abz = b.z - a.z, L2 = abx * abx + abz * abz || 1;
      const t = ((x - a.x) * abx + (z - a.z) * abz) / L2;
      if (t > 1 || Math.hypot(b.x - x, b.z - z) < 4) D.idx++;
      else break;
    }
    let rem = dist, px = x, pz = z;
    for (let i = D.idx + 1; i < p.length; i++) {
      const d = Math.hypot(p[i].x - px, p[i].z - pz);
      if (d >= rem) return { x: px + ((p[i].x - px) * rem) / d, z: pz + ((p[i].z - pz) * rem) / d, end: false };
      rem -= d;
      px = p[i].x;
      pz = p[i].z;
    }
    return { x: p[p.length - 1].x, z: p[p.length - 1].z, end: true };
  }
  const driverSys = {
    name: 'perfDriver',
    fixedUpdate(dt) {
      if (D.mode === 'idle' || !D.path) return;
      if (D.mode === 'walk') {
        const pl = ctx.player;
        if (!pl || !pl.active) return;
        const x = pl.position.x, z = pl.position.z;
        const lp = look(x, z, 6);
        if (lp.end && Math.hypot(lp.x - x, lp.z - z) < 2) {
          releaseAll();
          D.done = true;
          return;
        }
        const want = Math.atan2(-(lp.x - x), -(lp.z - z));
        if (ctx.cameraRig) ctx.cameraRig.yaw += wrap(want - ctx.cameraRig.yaw) * Math.min(1, dt * 8);
        setKey('KeyW', true);
        setKey('ShiftLeft', true);
        // stuck: moved less than 1.5 m in 3 s -> hop forward (test artifact, logged)
        if (!D.anchor || Math.hypot(x - D.anchor.x, z - D.anchor.z) > 1.5) { D.anchor = { x, z }; D.stuck = 0; } else D.stuck += dt;
        if (D.stuck > 3) {
          D.stuck = 0;
          D.resets++;
          const nx = x + (lp.x - x) * 0.5, nz = z + (lp.z - z) * 0.5;
          pl.teleport(nx, nz, want);
          P.events.push({ t: performance.now(), ev: 'unstick-walk' });
        }
      } else if (D.mode === 'drive') {
        const car = ctx.vehicles?.current;
        if (!car) return;
        const x = car.x, z = car.z, sp = car.speed || 0;
        const lp = look(x, z, Math.max(9, Math.abs(sp) * 1.1));
        if (lp.end && Math.hypot(lp.x - x, lp.z - z) < 6) {
          releaseAll();
          setKey('KeyS', Math.abs(sp) > 1);
          D.done = true;
          return;
        }
        const want = Math.atan2(-(lp.x - x), -(lp.z - z));
        const err = wrap(want - car.yaw);
        // corner speed from the heading change over the next ~30 m
        const far = look(x, z, 32);
        D.idx = Math.max(0, D.idx); // look() advanced idx already
        const turn = Math.abs(wrap(Math.atan2(-(far.x - x), -(far.z - z)) - car.yaw));
        const target = turn > 0.9 ? 6 : turn > 0.45 ? 9 : turn > 0.2 ? 13 : 19;
        D.target = target;
        setKey('KeyA', err > 0.05);
        setKey('KeyD', err < -0.05);
        setKey('KeyW', sp < target);
        setKey('KeyS', sp > target + 2.5 && sp > 3);
        if (!D.anchor || Math.hypot(x - D.anchor.x, z - D.anchor.z) > 2) { D.anchor = { x, z }; D.stuck = 0; } else D.stuck += dt;
        if (D.stuck > 5) {
          // wedged on traffic or a wall: respawn the car further along the route (test artifact, logged)
          D.stuck = 0;
          D.resets++;
          const j = Math.min(D.path.length - 1, D.idx + 1);
          const a = D.path[j], b = D.path[Math.min(D.path.length - 1, j + 1)];
          const h = Math.atan2(-(b.x - a.x), -(b.z - a.z));
          ctx.vehicles.spawnPlayerVehicle({ x: a.x, z: a.z, heading: isFinite(h) ? h : car.yaw, model: car.type });
          D.idx = j;
          D.anchor = null;
          P.events.push({ t: performance.now(), ev: 'unstick-drive' });
        }
      }
    },
  };
  eng.add(driverSys, 29);

  // ---------------- road-graph A* (independent of the UI router)
  P.route = (pts) => {
    const rg = ctx.world.roadGraph;
    const byId = new Map(rg.nodes.map((n) => [n.id, { n, adj: [] }]));
    for (const e of rg.edges) {
      const A = byId.get(e.a), B = byId.get(e.b);
      if (!A || !B || !e.pts?.length) continue;
      const len = e.length || 1;
      A.adj.push({ to: e.b, len, e, rev: false });
      if (!e.oneway) B.adj.push({ to: e.a, len, e, rev: true });
    }
    const nearest = (x, z) => {
      let best = null, bd = Infinity;
      for (const n of rg.nodes) {
        const d = (n.x - x) ** 2 + (n.z - z) ** 2;
        if (d < bd && byId.get(n.id).adj.length) { bd = d; best = n; }
      }
      return best;
    };
    const outPts = [];
    for (let k = 0; k < pts.length - 1; k++) {
      const s = nearest(pts[k].x, pts[k].z), t = nearest(pts[k + 1].x, pts[k + 1].z);
      const g = new Map([[s.id, 0]]), came = new Map(), open = [[Math.hypot(s.x - t.x, s.z - t.z), s.id]];
      const closed = new Set();
      while (open.length) {
        open.sort((a, b) => a[0] - b[0]);
        const [, cid] = open.shift();
        if (cid === t.id) break;
        if (closed.has(cid)) continue;
        closed.add(cid);
        for (const a of byId.get(cid).adj) {
          const ng = g.get(cid) + a.len * (a.e.type === 'lane' ? 3 : 1);
          if (ng < (g.get(a.to) ?? Infinity)) {
            g.set(a.to, ng);
            came.set(a.to, { from: cid, a });
            const tn = byId.get(a.to).n;
            open.push([ng + Math.hypot(tn.x - t.x, tn.z - t.z), a.to]);
          }
        }
      }
      const seg = [];
      let c = t.id;
      while (came.has(c)) {
        const { from, a } = came.get(c);
        const ep = a.rev ? [...a.e.pts].reverse() : a.e.pts;
        seg.unshift(...ep.slice(1));
        c = from;
      }
      seg.unshift({ x: s.x, z: s.z });
      for (const p of seg) {
        const l = outPts[outPts.length - 1];
        if (!l || Math.hypot(l.x - p.x, l.z - p.z) > 0.5) outPts.push({ x: p.x, z: p.z });
      }
    }
    return outPts;
  };
  P.walk = (pts) => {
    D.path = pts;
    D.idx = 0;
    D.done = false;
    D.stuck = 0;
    D.anchor = null;
    D.mode = 'walk';
  };
  P.drive = (pts) => {
    D.path = pts;
    D.idx = 0;
    D.done = false;
    D.stuck = 0;
    D.anchor = null;
    D.mode = 'drive';
  };
  P.stop = () => {
    D.mode = 'idle';
    releaseAll();
  };
  P.mark = (ev) => P.events.push({ t: performance.now(), ev });
});

// ------------------------------------------------------------------ profiling helpers
const profiles = [];
async function profStart() {
  if (!PROFILE) return;
  await cdp.send('Profiler.enable');
  await cdp.send('Profiler.setSamplingInterval', { interval: 1000 });
  await cdp.send('Profiler.start');
  const t0 = await page.evaluate(() => window.__perfMarker(8));
  return t0;
}
async function profStop(label, markerStart) {
  if (!PROFILE) return;
  // the profile is serialized on the page's main thread (a few hundred ms long task): a tool stall,
  // marked as a transition so it is kept out of the steady-state figures
  await page.evaluate(() => window.__perf.mark('tool:profstop'));
  const t1 = await page.evaluate(() => window.__perfMarker(8));
  await new Promise((r) => setTimeout(r, 300)); // let the profiler's sample processor catch up (end marker)
  const { profile } = await cdp.send('Profiler.stop');
  profiles.push({ label, profile, markers: [markerStart, t1] });
}

const sleep = (s) => new Promise((r) => setTimeout(r, s * 1000));
async function setPhase(name) {
  await page.evaluate((n) => { window.__perf.phase = n; window.__perf.mark('phase:' + n); }, name);
  log('phase', name);
}
async function runWalk(name, pts, seconds) {
  await setPhase(name);
  await page.evaluate((p) => {
    const G = window.__game;
    if (G.ctx.vehicles?.current) G.ctx.vehicles.exitPlayerVehicle(true);
    const a = p[0], b = p[1];
    G.teleport(a.x, a.z, Math.atan2(-(b.x - a.x), -(b.z - a.z)));
    window.__perf.mark('teleport');
    window.__perf.walk(p);
  }, pts);
  const t = Date.now();
  while ((Date.now() - t) / 1000 < seconds * SCALE) {
    await sleep(1);
    if (await page.evaluate(() => window.__perf.driver.done)) break;
  }
  await page.evaluate(() => window.__perf.stop());
}

// ------------------------------------------------------------------ allocation sampling (GC churn)
let allocProfile = null;
const ALLOC = !args.noalloc;
async function allocStart() {
  if (!ALLOC) return;
  await cdp.send('HeapProfiler.enable');
  // --allocmode old: leave out objects that die young (scavenged), so the list shows what reaches the
  // old generation (promoted garbage drives the major GCs, and their pauses)
  await cdp.send('HeapProfiler.startSampling', { samplingInterval: 16384, includeObjectsCollectedByMajorGC: true, includeObjectsCollectedByMinorGC: args.allocmode !== 'old' });
}
async function allocStop() {
  if (!ALLOC) return;
  const { profile } = await cdp.send('HeapProfiler.stopSampling');
  allocProfile = profile;
}

// ------------------------------------------------------------------ GC trace (--tracegc)
// V8's per-collection record (pause, reason, phase times, heap sizes) from the trace category
// disabled-by-default-v8.gc; a user-timing mark maps trace time to performance.now()
// Long main-thread tasks (toplevel RunTask >= 40 ms) are kept with their wall and thread-CPU time:
// a task whose CPU time is far below its wall time was descheduled (machine contention), not busy.
const gcRecs = [], gcCal = [], longRuns = [];
async function gcTraceStart() {
  if (!args.tracegc) return;
  cdp.on('Tracing.dataCollected', (e) => {
    for (const ev of e.value) {
      if (ev.ph === 'X' && ev.dur >= 40000 && ev.cat === 'toplevel' && /RunTask/.test(ev.name)) longRuns.push({ ts: ev.ts, pid: ev.pid, tid: ev.tid, dur: ev.dur / 1000, tdur: ev.tdur != null ? ev.tdur / 1000 : null });
      else if (ev.name === 'V8.GCTraceGCNVP') {
        try {
          gcRecs.push({ ts: ev.ts, ...JSON.parse(ev.args.value) });
        } catch {
          /* malformed record */
        }
      } else if (ev.name === 'wfb-gc-cal' && ev.args?.data?.startTime != null) gcCal.push({ ts: ev.ts, t: ev.args.data.startTime, pid: ev.pid, tid: ev.tid });
    }
  });
  await cdp.send('Tracing.start', { traceConfig: { includedCategories: ['disabled-by-default-v8.gc', 'blink.user_timing', 'toplevel'], excludedCategories: ['*'] }, transferMode: 'ReportEvents' });
  await page.evaluate(() => performance.mark('wfb-gc-cal'));
}
async function gcTraceStop() {
  if (!args.tracegc) return;
  await page.evaluate(() => performance.mark('wfb-gc-cal'));
  const done = new Promise((r) => cdp.once('Tracing.tracingComplete', r));
  await cdp.send('Tracing.end');
  await Promise.race([done, sleep(30)]);
}

// ------------------------------------------------------------------ the session
await sleep(3); // let the first frames settle after ready
await gcTraceStart();
await allocStart();
const allocT0 = Date.now();
let mk = await profStart();
await setPhase('idle-spawn');
await sleep(5 * SCALE);
await profStop('idle-spawn', mk);

if (PHASES.includes('foot')) {
  mk = await profStart();
  // Downtown Crossing: up Washington Street (road centre: no lamp posts to snag on)
  await runWalk('foot-downtown', [{ x: 334, z: 20 }, { x: 338, z: -40 }, { x: 342, z: -120 }, { x: 350, z: -232 }, { x: 430, z: -232 }], 26);
  // Boston Common diagonal footpath (Park St -> Boylston/Charles)
  await runWalk('foot-common', [{ x: 214, z: -126 }, { x: 130, z: -60 }, { x: 60, z: 0 }, { x: -20, z: 60 }, { x: -148, z: 125 }], 26);
  // Back Bay: west along Newbury Street
  await runWalk('foot-backbay', [{ x: -405, z: 40 }, { x: -500, z: 40 }, { x: -600, z: 40 }, { x: -700, z: 40 }, { x: -800, z: 40 }], 26);
  await profStop('foot', mk);
}

if (PHASES.includes('drive') || PHASES.includes('tab')) {
  mk = await profStart();
  await setPhase('drive-enter');
  const route = await page.evaluate((west) => {
    const G = window.__game, ctx = G.ctx, P = window.__perf;
    // Back Bay -> Mass Ave -> Harvard Bridge -> Cambridge -> Longfellow -> Cambridge St -> Gov Center -> North End
    // (--route west: Kenmore -> Comm Ave past BU -> Packard's Corner -> Brighton Ave -> Union Sq, Allston)
    const pts = P.route(west ? [
      { x: -1450, z: -70 }, { x: -1603, z: -70 }, { x: -1775, z: -99 }, { x: -2050, z: -270 }, { x: -2445, z: -478 },
      { x: -2860, z: -672 }, { x: -2953, z: -706 },
    ] : [
      { x: -720, z: 40 }, { x: -1200, z: 40 }, { x: -1200, z: -560 }, { x: -600, z: -600 },
      { x: -215, z: -362 }, { x: 100, z: -336 }, { x: 300, z: -335 }, { x: 472, z: -411 }, { x: 640, z: -360 },
    ]);
    // stand next to a parked display car and enter it the normal way (enter animation + becomePlayer)
    const a = pts[0], b = pts[3];
    const h = Math.atan2(-(b.x - a.x), -(b.z - a.z));
    G.teleport(a.x + 3, a.z, h);
    ctx.vehicles.spawnParked({ x: a.x, z: a.z, heading: h, model: 'sedan' });
    ctx.vehicles.enterNearest();
    P.mark('enter');
    return pts;
  }, args.route === 'west');
  log(`route${args.route === 'west' ? ' (west)' : ''}: ${route.length} pts, ${route.reduce((s, p, i) => s + (i ? Math.hypot(p.x - route[i - 1].x, p.z - route[i - 1].z) : 0), 0).toFixed(0)} m`);
  // wait for the enter animation
  for (let i = 0; i < 20; i++) {
    await sleep(0.5);
    if (await page.evaluate(() => !!window.__game.ctx.vehicles.current)) break;
  }
  await setPhase('drive');
  await page.evaluate((p) => window.__perf.drive(p), route);
  const driveS = args.drive ? +args.drive : 100 * SCALE;
  let leg = 0;
  const t = Date.now();
  let tabDone = !PHASES.includes('tab');
  while ((Date.now() - t) / 1000 < driveS) {
    await sleep(1);
    if (!tabDone && (Date.now() - t) / 1000 > driveS * 0.75) {
      tabDone = true;
      await setPhase('tab-hidden');
      // freeze the page like a background tab (rAF stops), then come back
      await cdp.send('Page.setWebLifecycleState', { state: 'frozen' });
      await sleep(4);
      await cdp.send('Page.setWebLifecycleState', { state: 'active' });
      await setPhase('tab-return');
      await sleep(3);
      await setPhase('drive');
    }
    if (await page.evaluate(() => window.__perf.driver.done)) {
      // --drive longer than the route: drive it again the other way
      if (!args.drive || (Date.now() - t) / 1000 > driveS - 20) break;
      leg++;
      await page.evaluate((p) => window.__perf.drive(p), leg % 2 ? route.slice().reverse() : route);
    }
  }
  await page.evaluate(() => {
    window.__perf.mark('tool:stop');
    window.__perf.stop();
  });
  await profStop('drive', mk);
}
await setPhase('end');
await sleep(1);
await allocStop();
await gcTraceStop();
const allocSeconds = (Date.now() - allocT0) / 1000;

// ------------------------------------------------------------------ collect
const data = await page.evaluate(() => {
  const P = window.__perf;
  // materials with more than one program variant (drawn in several states: thrash candidates)
  const variants = [];
  const props = window.__game.ctx.engine.renderer.properties;
  const flags = new Map();
  window.__game.ctx.engine.scene.traverse((o) => {
    if (!o.material) return;
    for (const m of Array.isArray(o.material) ? o.material : [o.material]) {
      let f = flags.get(m);
      if (!f) flags.set(m, (f = new Set()));
      f.add(`${o.isInstancedMesh ? 'inst' : o.isBatchedMesh ? 'batch' : o.isSkinnedMesh ? 'skin' : 'mesh'}${o.receiveShadow ? '+rs' : ''}${o.geometry?.morphAttributes?.position ? '+morph' : ''}`);
    }
  });
  for (const [m, f] of flags) {
    const n = props.get(m).programs?.size || 0;
    if (n > 1 || f.size > 1) variants.push({ name: m.name || m.type, programs: n, states: [...f].join(' ') });
  }
  variants.sort((a, b) => b.programs - a.programs);
  const adaptiveLog = (window.__game.ctx.engine.systems || []).find((x) => x.name === 'adaptiveQuality')?.stats?.log || [];
  return { adaptiveLog, variants: variants.slice(0, 40), bigUploads: P.bigUploads, rapier: P.rapier, pending: P.pending, newPrograms: P.newPrograms, raf: P.raf, longtasks: P.longtasks, frames: P.frames, slow: P.slow, sysTotals: P.sysTotals, samples: P.samples, events: P.events, resets: P.driver.resets, gameErrors: window.__game.errors };
});
await browser.close();
release();
if (server) await new Promise((r) => server.httpServer.close(r));

// ------------------------------------------------------------------ analysis
const pct = (arr, p) => {
  if (!arr.length) return 0;
  const s = [...arr].sort((a, b) => a - b);
  return s[Math.min(s.length - 1, Math.floor((p / 100) * s.length))];
};
const r1 = (v) => Math.round(v * 10) / 10;

// phase lookup by time
const phaseMarks = data.events.filter((e) => e.ev.startsWith('phase:')).map((e) => ({ t: e.t, name: e.ev.slice(6) }));
const phaseAt = (t) => {
  let n = 'boot';
  for (const m of phaseMarks) if (m.t <= t) n = m.name;
  return n;
};
// transitions (teleport, vehicle enter/respawn, phase start, tab return, the tool's own profiler
// stops): exclude 2.5 s from "steady"
const transT = data.events.filter((e) => /teleport|enter|unstick|phase:|tool:/.test(e.ev)).map((e) => e.t);
const isTransition = (t) => transT.some((tt) => t >= tt - 50 && t <= tt + 2500);

const raf = data.raf;
const rafFrames = [];
const tStart = phaseMarks[0]?.t ?? 0;
for (let i = 1; i < raf.length; i++) {
  if (raf[i] < tStart) continue;
  rafFrames.push({ t0: raf[i - 1], t1: raf[i], dt: raf[i] - raf[i - 1] });
}
const tabWin = (() => {
  const h = phaseMarks.find((m) => m.name === 'tab-hidden'), rr = phaseMarks.find((m) => m.name === 'tab-return');
  return h && rr ? [h.t, rr.t + 100] : null;
})();
const inTab = (t) => tabWin && t >= tabWin[0] && t <= tabWin[1];
const steadyRaf = rafFrames.filter((f) => !isTransition(f.t1) && !inTab(f.t1) && phaseAt(f.t1) !== 'end');
const allDt = rafFrames.filter((f) => !inTab(f.t1)).map((f) => f.dt);
const steadyDt = steadyRaf.map((f) => f.dt);
const medDt = pct(steadyDt, 50);
const ticks = data.frames.filter((f) => f[0] >= tStart);
const steadyTicks = ticks.filter((f) => !isTransition(f[0]) && !inTab(f[0]));
const medTick = pct(steadyTicks.map((f) => f[1]), 50);

function counts(dts, med) {
  return {
    over50: dts.filter((d) => d > 50).length,
    over100: dts.filter((d) => d > 100).length,
    over250: dts.filter((d) => d > 250).length,
    excess50: dts.filter((d) => d - med > 50).length,
    excess100: dts.filter((d) => d - med > 100).length,
    excess250: dts.filter((d) => d - med > 250).length,
  };
}

// --- profile attribution
let sm = null;
const consumers = new Map();
function getConsumer(urlStr) {
  if (consumers.has(urlStr)) return consumers.get(urlStr);
  let c = null;
  try {
    const u = new URL(urlStr);
    const file = path.join(distDir, decodeURIComponent(u.pathname).replace(/^\//, ''));
    if (fs.existsSync(file + '.map')) {
      sm = sm || require(path.join(root, 'node_modules', 'source-map-js'));
      c = new sm.SourceMapConsumer(JSON.parse(fs.readFileSync(file + '.map', 'utf8')));
    }
  } catch {
    c = null;
  }
  consumers.set(urlStr, c);
  return c;
}
const frameNameCache = new Map();
function describe(cf) {
  const key = `${cf.functionName}|${cf.url}|${cf.lineNumber}|${cf.columnNumber}`;
  if (frameNameCache.has(key)) return frameNameCache.get(key);
  let d;
  if (!cf.url) d = { name: cf.functionName || '(anonymous)', src: '', app: false, native: true };
  else {
    const c = getConsumer(cf.url);
    let name = cf.functionName || '(anonymous)', src = cf.url.split('/').pop() + ':' + (cf.lineNumber + 1);
    if (c) {
      const o = c.originalPositionFor({ line: cf.lineNumber + 1, column: Math.max(0, cf.columnNumber) });
      if (o && o.source) {
        src = o.source.replace(/^.*?(node_modules\/|src\/)/, '$1') + ':' + o.line;
        if (o.name && (!cf.functionName || cf.functionName.length <= 2)) name = o.name;
      }
    }
    d = { name, src, app: /^src\//.test(src), native: false };
  }
  frameNameCache.set(key, d);
  return d;
}
const profIndex = []; // per profile: { times(ms perf.now clock), nodeOf, parent, nodesById }
for (const pr of profiles) {
  const p = pr.profile;
  const byId = new Map(p.nodes.map((n) => [n.id, n]));
  const parent = new Map();
  for (const n of p.nodes) for (const c of n.children || []) parent.set(c, n.id);
  // sample times in µs on the profiler clock
  const times = new Float64Array(p.samples.length);
  let t = p.startTime;
  for (let i = 0; i < p.samples.length; i++) {
    t += p.timeDeltas[i];
    times[i] = t;
  }
  // calibrate against the busy-loop markers (__perfMarker at known performance.now()). The marker
  // samples are split into clusters; the first belongs to the start marker and the last to the end
  // marker only if they are distinct clusters near the profile's start / end (a missing end cluster
  // used to be matched to the start one: offsets off by half the phase, i.e. 40-90 s for foot/drive).
  const inMarker = [];
  for (let i = 0; i < p.samples.length; i++) {
    let id = p.samples[i];
    while (id != null) {
      const n = byId.get(id);
      if (n.callFrame.functionName === '__perfMarker') {
        inMarker.push(times[i]);
        break;
      }
      id = parent.get(id);
    }
  }
  inMarker.sort((a, b) => a - b);
  const clusters = [];
  for (const x of inMarker) {
    const c = clusters[clusters.length - 1];
    if (c && x - c[c.length - 1] < 50000) c.push(x);
    else clusters.push([x]);
  }
  const pStart = times[0] ?? p.startTime, pEnd = times[times.length - 1] ?? p.endTime;
  const nearStart = (c) => c[0] - pStart < pEnd - c[c.length - 1];
  const offs = [];
  const pick = [clusters.find(nearStart), [...clusters].reverse().find((c) => !nearStart(c))];
  for (const [mi, mStart] of pr.markers.entries()) {
    const cluster = pick[mi];
    if (mStart == null || !cluster) continue;
    const mid = (cluster[0] + cluster[cluster.length - 1]) / 2 / 1000;
    offs.push(mid - (mStart + 4));
  }
  const off = offs.length ? offs.reduce((a, b) => a + b, 0) / offs.length : null;
  // garbage-collector time on the main thread: total, per second, longest uninterrupted run
  let gcUs = 0, run = 0, maxRun = 0;
  for (let i = 0; i < p.samples.length - 1; i++) {
    const dtUs = p.timeDeltas[i + 1];
    if (byId.get(p.samples[i]).callFrame.functionName === '(garbage collector)') {
      gcUs += dtUs;
      run += dtUs;
      if (run > maxRun) maxRun = run;
    } else run = 0;
  }
  pr.gc = { ms: Math.round(gcUs / 100) / 10, msPerSec: Math.round((gcUs / Math.max(1, p.endTime - p.startTime)) * 10000) / 10, maxRunMs: Math.round(maxRun / 100) / 10 };
  profIndex.push({ label: pr.label, gc: pr.gc, p, byId, parent, timesMs: Array.from(times, (x) => x / 1000 - (off ?? 0)), calibrated: off != null, calibSpread: offs.length > 1 ? Math.abs(offs[0] - offs[1]) : null });
}
function attribute(t0, t1) {
  const self = new Map(), app = new Map();
  let total = 0, gap = 0;
  for (const pi of profIndex) {
    if (!pi.calibrated) continue;
    const { p, byId, parent, timesMs } = pi;
    // binary search first sample >= t0
    let lo = 0, hi = timesMs.length;
    while (lo < hi) { const m = (lo + hi) >> 1; if (timesMs[m] < t0) lo = m + 1; else hi = m; }
    for (let i = lo; i < timesMs.length && timesMs[i] <= t1; i++) {
      const w = (timesMs[i + 1] ?? timesMs[i] + 1) - timesMs[i];
      const leaf = byId.get(p.samples[i]);
      const ld = describe(leaf.callFrame);
      // sampler gap: the 1 ms CPU sampler went silent this long. A gap close to the hitch length means
      // the renderer process was not scheduled (machine contention), not game code running long.
      if (w > gap) gap = w;
      if (ld.name === '(idle)') continue;
      total += w;
      const lk = `${ld.name} ${ld.src}`;
      self.set(lk, (self.get(lk) || 0) + w);
      // deepest app (src/) frame on the stack = the game code responsible
      let id = p.samples[i], ak = null;
      while (id != null) {
        const n = byId.get(id);
        const d = describe(n.callFrame);
        if (d.app) { ak = `${d.name} ${d.src}`; break; }
        id = parent.get(id);
      }
      ak = ak || (ld.native ? ld.name : `(lib) ${lk}`);
      app.set(ak, (app.get(ak) || 0) + w);
    }
  }
  const top = (m) => [...m.entries()].sort((a, b) => b[1] - a[1]).slice(0, 6).map(([k, v]) => [k, r1(v)]);
  return { sampledMs: r1(total), gapMs: r1(gap), self: top(self), app: top(app), _self: self, _app: app };
}

// hitch list: rAF frames well above the median (relative), plus slow ticks
const slowByStart = new Map(data.slow.map((s) => [Math.round(s.start), s]));
const findTick = (t0, t1) => data.slow.filter((s) => s.start >= t0 - 1 && s.start <= t1);
const hitchThresh = Math.max(medDt * 2, medDt + 50);
const hitches = [];
for (const f of rafFrames) {
  if (inTab(f.t1)) continue;
  if (f.dt < hitchThresh) continue;
  const ticksIn = findTick(f.t0, f.t1);
  const att = attribute(f.t0, f.t1);
  hitches.push({
    at: r1((f.t0 - tStart) / 1000),
    phase: phaseAt(f.t0),
    transition: isTransition(f.t1),
    dt: r1(f.dt),
    excess: r1(f.dt - medDt),
    tick: ticksIn.map((s) => ({ ms: s.ms, newPrograms: s.np, newTextures: s.nt, newGeometries: s.ng, parts: s.parts.slice(0, 6) })),
    longtask: data.longtasks.filter((l) => l[0] >= f.t0 - 5 && l[0] <= f.t1).map((l) => r1(l[1])),
    cpu: { sampledMs: att.sampledMs, gapMs: att.gapMs, self: att.self, app: att.app },
    _att: att,
  });
}
// main-thread (tick) hitches: robust to the GPU being slow / shared
const tickThresh = Math.max(medTick * 2.5, medTick + 40);
const tickHitches = [];
for (const f of ticks) {
  if (inTab(f[0]) || f[1] < tickThresh) continue;
  const sl = data.slow.find((s) => Math.abs(s.start - f[0]) < 0.01);
  const att = attribute(f[0], f[0] + f[1]);
  tickHitches.push({
    at: r1((f[0] - tStart) / 1000), phase: phaseAt(f[0]), transition: isTransition(f[0]), ms: r1(f[1]), excess: r1(f[1] - medTick),
    newPrograms: f[3], links: f[8], syncMs: f[9], texMB: f[10], texMs: f[11], bufMB: f[12], bufMs: f[13], allocMB: f[14], calls: f[6], tris: f[7],
    parts: sl ? sl.parts.slice(0, 6) : [], cpu: { sampledMs: att.sampledMs, gapMs: att.gapMs, self: att.self, app: att.app }, _att: att,
  });
}
// every frame over 33 ms (tab phase excluded) with its dominant cause: GC (CPU profile), shader /
// program compile (link + status sync), GPU uploads (texture / buffer), the game systems of that
// tick (physics, traffic, crowd, streaming/build, env/reflection, render, other), time outside the
// tick (waiting on the GPU / compositor) and sampler gaps (renderer process not scheduled)
const SLOW_MS = 33;
const sysClass = (k) => (k === 'physics.step' ? 'physics' : /^(vehicles|vehicleRender|traffic)/.test(k) ? 'traffic AI' : /^(peds|crowd|characters)/.test(k) ? 'crowd AI' : /^(buildings|props|vegetation|landmarks|world|layout)/.test(k) ? 'streaming/build' : /^(sky|weather|env|water|probe)/.test(k) ? 'env/reflection' : k === 'render' ? 'render' : 'other systems');
const slowFrames = [];
for (const f of rafFrames) {
  if (inTab(f.t1) || f.dt <= SLOW_MS) continue;
  const tk = ticks.filter((t) => t[0] >= f.t0 - 1 && t[0] < f.t1);
  const att = attribute(f.t0, f.t1);
  let gc = 0;
  for (const [k, v] of att._self) if (k.startsWith('(garbage collector)')) gc += v;
  const c = { GC: gc, 'shader compile': 0, 'GPU upload': 0 };
  let tickMs = 0;
  for (const t of tk) {
    tickMs += t[1];
    c['shader compile'] += t[9];
    c['GPU upload'] += t[11] + t[13];
    const sl = data.slow.find((x) => Math.abs(x.start - t[0]) < 0.01);
    for (const [k, v] of sl ? sl.parts : []) {
      const cl = sysClass(k);
      // uploads and program syncs happen inside render: only the rest is render's own
      c[cl] = (c[cl] || 0) + (cl === 'render' ? Math.max(0, v - t[9] - t[11] - t[13]) : v);
    }
  }
  // GC pauses run inside some system's time: taken out of the largest system bucket once
  if (gc > 0) {
    let big = null;
    for (const k in c) if (!['GC', 'shader compile', 'GPU upload'].includes(k) && (!big || c[k] > c[big])) big = k;
    if (big) c[big] = Math.max(0, c[big] - gc);
  }
  c['outside tick (GPU wait)'] = Math.max(0, f.dt - tickMs);
  if (att.gapMs > f.dt * 0.6) c['not scheduled (sampler gap)'] = att.gapMs;
  const [cause, ms] = Object.entries(c).sort((a, b) => b[1] - a[1])[0];
  slowFrames.push({ at: r1((f.t0 - tStart) / 1000), phase: phaseAt(f.t0), transition: isTransition(f.t1), dt: r1(f.dt), tick: r1(tickMs), cause, causeMs: r1(ms), parts: Object.fromEntries(Object.entries(c).filter(([, v]) => v >= 1).map(([k, v]) => [k, r1(v)])) });
}
const slowCauses = {};
for (const sf of slowFrames) {
  const e = (slowCauses[sf.cause] ||= { frames: 0, steady: 0, ms: 0, causeMs: 0 });
  e.frames++;
  if (!sf.transition) e.steady++;
  e.ms = r1(e.ms + sf.dt);
  e.causeMs = r1(e.causeMs + sf.causeMs);
}
const aggTickApp = new Map();
for (const h of tickHitches) if (!h.transition) for (const [k, v] of h._att._app) aggTickApp.set(k, (aggTickApp.get(k) || 0) + v);
for (const h of tickHitches) delete h._att;
// GPU-load proxies (draw calls / triangles incl. shadow passes) per frame
const medCalls = pct(steadyTicks.map((f) => f[6]), 50), medTris = pct(steadyTicks.map((f) => f[7]), 50);
const gpuSpikes = ticks.filter((f) => !inTab(f[0]) && (f[7] > medTris * 1.6 + 2e5 || f[6] > medCalls * 1.6 + 100)).map((f) => ({ at: r1((f[0] - tStart) / 1000), phase: phaseAt(f[0]), calls: f[6], tris: f[7] }));
const sum = (k) => r1(ticks.reduce((a, f) => a + f[k], 0));
const uploads = { linksAfterStart: ticks.reduce((a, f) => a + f[8], 0), syncMs: sum(9), texMB: sum(10), texMs: sum(11), bufMB: sum(12), bufMs: sum(13), allocMB: sum(14),
  topTexFrames: ticks.filter((f) => f[10] > 0.25).sort((a, b) => b[11] - a[11]).slice(0, 10).map((f) => ({ at: r1((f[0] - tStart) / 1000), phase: phaseAt(f[0]), MB: f[10], ms: f[11] })),
  topBufFrames: ticks.filter((f) => f[12] > 0.5).sort((a, b) => b[13] - a[13]).slice(0, 10).map((f) => ({ at: r1((f[0] - tStart) / 1000), phase: phaseAt(f[0]), MB: f[12], ms: f[13] })),
  linkFrames: ticks.filter((f) => f[8] > 0).map((f) => ({ at: r1((f[0] - tStart) / 1000), phase: phaseAt(f[0]), links: f[8], syncMs: f[9], tick: r1(f[1]) })) };

// global cause aggregation over steady-state hitches
const aggApp = new Map(), aggSelf = new Map();
for (const h of hitches) {
  if (h.transition) continue;
  for (const [k, v] of h._att._app) aggApp.set(k, (aggApp.get(k) || 0) + v);
  for (const [k, v] of h._att._self) aggSelf.set(k, (aggSelf.get(k) || 0) + v);
}
for (const h of hitches) delete h._att;
const topAgg = (m, n = 15) => [...m.entries()].sort((a, b) => b[1] - a[1]).slice(0, n).map(([k, v]) => [k, r1(v)]);

// allocation hot spots (sampled bytes allocated, including objects already collected = GC churn)
const allocTop = (() => {
  if (!allocProfile) return null;
  const self = new Map(), app = new Map();
  let total = 0;
  const walk = (n, stack) => {
    const d = describe(n.callFrame);
    const st = d.app ? [...stack, `${d.name} ${d.src}`] : stack;
    const sz = n.selfSize || 0;
    if (sz) {
      total += sz;
      const k = `${d.name} ${d.src}`;
      self.set(k, (self.get(k) || 0) + sz);
      const ak = st.length ? st[st.length - 1] : `(lib) ${k}`;
      app.set(ak, (app.get(ak) || 0) + sz);
    }
    for (const c of n.children || []) walk(c, st);
  };
  walk(allocProfile.head, []);
  const mb = (v) => Math.round((v / 1048576) * 10) / 10;
  const top = (m) => [...m.entries()].sort((a, b) => b[1] - a[1]).slice(0, 20).map(([k, v]) => [k, mb(v), +(mb(v) / allocSeconds).toFixed(2)]);
  return { seconds: Math.round(allocSeconds), totalMB: mb(total), MBperSec: +(mb(total) / allocSeconds).toFixed(2), byGameFunction: top(app), bySelf: top(self) };
})();

// runtime resource creation after load
const s0 = data.samples.find((s) => s.t >= tStart) || data.samples[0];
const sl = data.samples[data.samples.length - 1];
const progFrames = ticks.filter((f) => f[3] > 0).map((f) => ({ at: r1((f[0] - tStart) / 1000), phase: phaseAt(f[0]), n: f[3], ms: r1(f[1]) }));
const texFrames = ticks.filter((f) => f[4] > 0).map((f) => ({ at: r1((f[0] - tStart) / 1000), phase: phaseAt(f[0]), n: f[4], ms: r1(f[1]) }));
const heap = data.samples.map((s) => s.heapMB).filter((x) => x != null);
let gcDrops = 0;
for (let i = 1; i < heap.length; i++) if (heap[i] < heap[i - 1] - 8) gcDrops++;

const totalTicks = ticks.length || 1;
const sysCost = Object.entries(data.sysTotals).map(([k, v]) => [k, r1(v / totalTicks)]).sort((a, b) => b[1] - a[1]).slice(0, 25);
const byPhase = {};
for (const f of rafFrames) {
  const ph = phaseAt(f.t1);
  (byPhase[ph] = byPhase[ph] || []).push(f.dt);
}
const phaseStats = Object.fromEntries(Object.entries(byPhase).map(([k, v]) => [k, { frames: v.length, p50: r1(pct(v, 50)), p95: r1(pct(v, 95)), p99: r1(pct(v, 99)), max: r1(Math.max(...v)) }]));
const tabReturn = (() => {
  const rr = phaseMarks.find((m) => m.name === 'tab-return');
  if (!rr) return null;
  const after = rafFrames.filter((f) => f.t1 > rr.t && f.t1 < rr.t + 3000).map((f) => f.dt);
  const t = ticks.filter((f) => f[0] > rr.t && f[0] < rr.t + 3000);
  return { frames: after.length, maxDt: r1(Math.max(0, ...after.slice(1))), maxTick: r1(Math.max(0, ...t.map((f) => f[1]))), maxSimDt: r1(Math.max(0, ...t.map((f) => f[2] * 1000))) };
})();

// big texture uploads / allocations by call site (source-mapped JS stacks)
function mapStack(stack) {
  const out = [];
  for (const line of String(stack).split('\n')) {
    const m = /(https?:\/\/[^\s)]+):(\d+):(\d+)/.exec(line);
    if (!m) continue;
    const c = getConsumer(m[1]);
    const pos = c ? c.originalPositionFor({ line: +m[2], column: +m[3] - 1 }) : null;
    if (pos && pos.source) {
      const src = pos.source.replace(/^.*?(src\/|node_modules\/)/, '$1');
      if (src.startsWith('src/')) out.push(`${src}:${pos.line}`);
    }
  }
  return out;
}
const bigUploadSites = (() => {
  const g = new Map();
  for (const u of data.bigUploads || []) {
    if (u.t < tStart) continue;
    const frames = mapStack(u.stack);
    const key = `${u.kind} <- ${frames.slice(0, 3).join(' < ') || '(no src frame)'}`;
    const e = g.get(key) || { key, n: 0, MB: 0, first: r1((u.t - tStart) / 1000), phase: phaseAt(u.t) };
    e.n++;
    e.MB = +(e.MB + u.MB).toFixed(1);
    g.set(key, e);
  }
  return [...g.values()].sort((a, b) => b.MB - a.MB).slice(0, 20);
})();
const report = {
  slowFrames33: { count: slowFrames.length, byCause: Object.entries(slowCauses).sort((a, b) => b[1].ms - a[1].ms), frames: slowFrames },
  url,
  viewport: [W, H],
  loadMs,
  bootStats: boot.stats,
  loadEnd: { warm: boot.warm, texFreedMB: boot.texFreedMB },
  medianFrameMs: r1(medDt),
  medianTickMs: r1(medTick),
  frameTime: {
    all: { frames: allDt.length, p50: r1(pct(allDt, 50)), p95: r1(pct(allDt, 95)), p99: r1(pct(allDt, 99)), max: r1(Math.max(0, ...allDt)), ...counts(allDt, medDt) },
    steady: { frames: steadyDt.length, p50: r1(pct(steadyDt, 50)), p95: r1(pct(steadyDt, 95)), p99: r1(pct(steadyDt, 99)), max: r1(Math.max(0, ...steadyDt)), ...counts(steadyDt, medDt) },
  },
  tickTime: {
    all: { p50: r1(pct(ticks.map((f) => f[1]), 50)), p95: r1(pct(ticks.map((f) => f[1]), 95)), p99: r1(pct(ticks.map((f) => f[1]), 99)), max: r1(Math.max(0, ...ticks.map((f) => f[1]))) },
    steady: { p50: r1(medTick), p95: r1(pct(steadyTicks.map((f) => f[1]), 95)), p99: r1(pct(steadyTicks.map((f) => f[1]), 99)), max: r1(Math.max(0, ...steadyTicks.map((f) => f[1]))), ...counts(steadyTicks.map((f) => f[1]), medTick) },
  },
  phaseStats,
  tabReturn,
  hitchThresholdMs: r1(hitchThresh),
  hitchCount: { all: hitches.length, steady: hitches.filter((h) => !h.transition).length },
  topCausesApp: topAgg(aggApp),
  topCausesSelf: topAgg(aggSelf),
  systemCostMsPerFrame: sysCost,
  rapier: data.rapier && data.rapier.n ? Object.fromEntries(Object.entries(data.rapier).map(([k, v]) => [k, k === 'n' ? v : k === 'maxAt' ? r1((v - tStart) / 1000) : r1(k === 'max' ? v : v / data.rapier.n)])) : null,
  physicsSamples: (() => {
    const ph = data.samples.map((x) => x.phys).filter(Boolean);
    if (!ph.length) return null;
    const mx = (k) => Math.max(...ph.map((x) => x[k]));
    const mn = (k) => Math.min(...ph.map((x) => x[k]));
    return { bodies: [mn('bodies'), mx('bodies')], colliders: [mn('colliders'), mx('colliders')], active: [mn('active'), mx('active')] };
  })(),
  pendingAfterLoad: data.pending,
  adaptiveLog: data.adaptiveLog,
  newProgramsAfterStart: data.newPrograms.filter((p) => p.t >= tStart).map((p) => ({ at: r1((p.t - tStart) / 1000), phase: phaseAt(p.t), name: p.name, key: p.key, vs: p.vs, diff: p.diff, users: p.users })),
  runtime: {
    programsStart: s0?.programs, programsEnd: sl?.programs, texturesStart: s0?.textures, texturesEnd: sl?.textures, geometriesStart: s0?.geometries, geometriesEnd: sl?.geometries,
    framesWithNewPrograms: progFrames, framesWithNewTextures: texFrames.slice(0, 60), newTextureFrameCount: texFrames.length,
  },
  alloc: allocTop,
  bigUploadSites,
  materialVariants: data.variants,
  heap: { minMB: Math.min(...heap), maxMB: Math.max(...heap), gcDropsOver8MB: gcDrops },
  gcTrace: args.tracegc ? gcRecs.filter((g) => g.gc !== 's' || g.pause >= 10).map((g) => {
    const t = gcCal.length ? gcCal[0].t + (g.ts - gcCal[0].ts) / 1000 : 0;
    const k = (x) => r1(x || 0);
    return {
      at: r1((t - tStart) / 1000), phase: phaseAt(t), gc: g.gc, pauseMs: k(g.pause), reason: g.reason, collector: g.collector_reason, incremental: !!g.is_incremental, reduceMemory: !!g.reduce_memory,
      heapMB: [k(g.start_object_size / 1048576), k(g.end_object_size / 1048576)], limitMB: k(g.old_gen_allocation_limit / 1048576), promotedMB: k(g.promoted / 1048576),
      nvp: g.gc === 's' ? undefined : Object.fromEntries(Object.entries(g).filter(([kk, v]) => typeof v === 'number' && v >= 0.5 && /^(mark|clear|evacuate|finish|sweep|incremental|heap\.|epilogue|prologue|complete)/.test(kk)).map(([kk, v]) => [kk, k(v)])),
      parts: g.gc === 's' ? { scavenge: k(g.scavenge) } : { mark: k(g.mark), markFinishIncr: k(g['mark.finish_incremental']), ephemeron: k(g['mark.ephemeron.marking']), embedder: k(g['mark.embedder_tracing']), clear: k(g.clear), evacuate: k(g.evacuate), evacCopy: k(g['evacuate.copy']), updPtrs: k(g['evacuate.update_pointers']), sweep: k(g.sweep), finish: k(g.finish), incrementalSteps: k(g['incremental.steps_took'] ?? g.incremental) },
    };
  }) : undefined,
  // main-thread tasks >= 40 ms during play with their CPU share (--tracegc)
  longRunTasks: args.tracegc && gcCal.length ? longRuns.filter((r) => r.pid === gcCal[0].pid && r.tid === gcCal[0].tid).map((r) => {
    const t = gcCal[0].t + (r.ts - gcCal[0].ts) / 1000;
    return { at: r1((t - tStart) / 1000), phase: phaseAt(t), wallMs: r1(r.dur), cpuMs: r.tdur == null ? null : r1(r.tdur), cpuShare: r.tdur == null ? null : +(r.tdur / r.dur).toFixed(2) };
  }) : undefined,
  longTasks: { count: data.longtasks.length, over100: data.longtasks.filter((l) => l[1] > 100).length, over250: data.longtasks.filter((l) => l[1] > 250).length },
  driverResets: data.resets,
  profiles: profIndex.map((p) => ({ label: p.label, gc: p.gc, samples: p.p.samples.length, calibrated: p.calibrated, calibSpreadMs: p.calibSpread && r1(p.calibSpread) })),
  pageErrors,
  consoleErrors: consoleErrors.slice(0, 80),
  consoleErrorCount: consoleErrors.length,
  gameErrors: data.gameErrors.slice(0, 40),
  hitches: hitches.sort((a, b) => b.dt - a.dt).slice(0, 80),
  tickThresholdMs: r1(tickThresh),
  tickHitchCount: { all: tickHitches.length, steady: tickHitches.filter((h) => !h.transition).length, starvedSteady: tickHitches.filter((h) => !h.transition && h.cpu.gapMs >= 0.5 * h.excess).length },
  topTickCausesApp: topAgg(aggTickApp),
  tickHitches: tickHitches.sort((a, b) => b.ms - a.ms).slice(0, 80),
  gpu: { medianCalls: medCalls, medianTris: medTris, maxCalls: Math.max(0, ...ticks.map((f) => f[6])), maxTris: Math.max(0, ...ticks.map((f) => f[7])), spikes: gpuSpikes.length, spikeList: gpuSpikes.slice(0, 60) },
  uploads,
  samples: data.samples,
  events: data.events.map((e) => ({ at: r1((e.t - tStart) / 1000), ev: e.ev })),
};
fs.writeFileSync(path.join(out, 'perf_report.json'), JSON.stringify(report, null, 1));

// ------------------------------------------------------------------ text summary
const L = [];
const ft = report.frameTime, tt = report.tickTime;
L.push(`Wicked Fast perf soak  ${new Date().toISOString()}  ${url}`);
L.push(`viewport ${W}x${H}  load ${loadMs} ms  quality ${boot.stats?.quality}  boot programs=${boot.stats?.programs} textures=${boot.stats?.textures}`);
if (boot.warm) L.push(`load-end: warm-up ${boot.warm.ms} ms (compile ${boot.warm.compileMs}, upload ${boot.warm.uploadMs}, render ${boot.warm.renderMs}); texture CPU copies freed at ready ${boot.texFreedMB ?? '-'} MB`);
L.push(`rAF frame ms   all:    p50 ${ft.all.p50}  p95 ${ft.all.p95}  p99 ${ft.all.p99}  max ${ft.all.max}  (n=${ft.all.frames})`);
L.push(`               steady: p50 ${ft.steady.p50}  p95 ${ft.steady.p95}  p99 ${ft.steady.p99}  max ${ft.steady.max}  (n=${ft.steady.frames})`);
L.push(`  frames >50/100/250 ms (abs, all):        ${ft.all.over50} / ${ft.all.over100} / ${ft.all.over250}`);
L.push(`  frames excess >50/100/250 over median:   all ${ft.all.excess50} / ${ft.all.excess100} / ${ft.all.excess250}   steady ${ft.steady.excess50} / ${ft.steady.excess100} / ${ft.steady.excess250}`);
L.push(`main-thread tick ms  steady: p50 ${tt.steady.p50}  p95 ${tt.steady.p95}  p99 ${tt.steady.p99}  max ${tt.steady.max}   excess>50/100/250: ${tt.steady.excess50}/${tt.steady.excess100}/${tt.steady.excess250}   (all max ${tt.all.max})`);
L.push(`long tasks: ${report.longTasks.count} (>100ms ${report.longTasks.over100}, >250ms ${report.longTasks.over250})   heap ${report.heap.minMB}-${report.heap.maxMB} MB, GC drops>8MB: ${gcDrops}`);
L.push(`runtime programs ${report.runtime.programsStart} -> ${report.runtime.programsEnd} (${progFrames.length} frames compiled)  textures ${report.runtime.texturesStart} -> ${report.runtime.texturesEnd} (${texFrames.length} frames uploaded)  geometries ${report.runtime.geometriesStart} -> ${report.runtime.geometriesEnd}`);
if (tabReturn) L.push(`tab return: max dt ${tabReturn.maxDt} ms, max tick ${tabReturn.maxTick} ms, max sim dt ${tabReturn.maxSimDt} ms`);
L.push(`pending after load: ${data.pending.materialsWithoutProgram}/${data.pending.materials} materials without a program, ${data.pending.texturesNotUploaded}/${data.pending.textures} textures not uploaded (${data.pending.notUploadedMB} MB), ${data.pending.pointLights} point/spot lights`);
L.push(`scene: ${data.pending.objects} objects, ${data.pending.meshes} meshes; physics: ${JSON.stringify(data.pending.physics)}`);
L.push(`programs compiled during play: ${report.newProgramsAfterStart.map((p) => `${p.at}s ${p.name}`).join(', ')}`);
if (report.gcTrace) {
  const major = report.gcTrace.filter((g) => g.gc !== 's');
  L.push(`full GCs during the session (V8 trace): ${major.length}, pauses ${major.map((g) => g.pauseMs).join(', ') || '-'} ms; scavenges >= 10 ms: ${report.gcTrace.length - major.length}`);
  const lr = report.longRunTasks || [];
  const starved = lr.filter((r) => r.cpuShare != null && r.cpuShare < 0.7);
  L.push(`main-thread tasks >= 40 ms (trace): ${lr.length}, ${starved.length} of them with under 70% CPU time (descheduled: machine contention); >= 100 ms: ${lr.filter((r) => r.wallMs >= 100).map((r) => `${r.at}s ${r.wallMs}/${r.cpuMs} ms`).join(', ') || '-'}`);
  for (const g of report.gcTrace) L.push(`  ${String(g.at).padStart(6)}s ${String(g.phase).padEnd(12)} ${g.gc} pause ${g.pauseMs} ms  ${g.reason}${g.collector ? ' / ' + g.collector : ''}${g.incremental ? ' (incremental)' : ' (atomic)'}  heap ${g.heapMB[0]} -> ${g.heapMB[1]} MB (limit ${g.limitMB})  ${Object.entries(g.parts).filter(([, v]) => v >= 0.5).map(([k, v]) => k + ' ' + v).join(' ')}`);
}
L.push(`GC on the main thread (CPU profile): ${report.profiles.map((p) => `${p.label} ${p.gc.ms} ms (${p.gc.msPerSec} ms/s, longest ${p.gc.maxRunMs} ms)`).join('; ')}`);
L.push(`adaptive resolution changes: ${(report.adaptiveLog || []).map((e) => JSON.stringify(e)).join(' ') || 'none'}`);
for (const p of report.newProgramsAfterStart) L.push(`  ${p.at}s ${p.name || '(unnamed)'} vs ${p.vs || '-'}: ${(p.diff || []).join(' ')}  used by ${(p.users || []).join(', ') || '?'}`);
L.push(`errors: page ${pageErrors.length}, console ${consoleErrors.length}, game ${data.gameErrors.length}   driver resets ${data.resets}`);
for (const e of pageErrors.slice(0, 5)) L.push(`  PAGEERROR ${e.text.split('\n').slice(0, 3).join(' | ')}`);
for (const e of consoleErrors.slice(0, 5)) L.push(`  CONSOLE ${e.type} ${e.text.slice(0, 200)}`);
L.push('');
L.push('per phase (rAF ms):');
for (const [k, v] of Object.entries(phaseStats)) L.push(`  ${k.padEnd(14)} n=${String(v.frames).padStart(4)}  p50 ${v.p50}  p95 ${v.p95}  p99 ${v.p99}  max ${v.max}`);
if (allocTop) {
  L.push('');
  L.push(`allocation rate: ${allocTop.MBperSec} MB/s sampled over ${allocTop.seconds}s (${allocTop.totalMB} MB). Top game functions (MB, MB/s):`);
  for (const [k, v, r] of allocTop.byGameFunction.slice(0, 12)) L.push(`  ${String(v).padStart(7)} ${String(r).padStart(6)}  ${k}`);
}
L.push('');
L.push('main-thread cost per frame (ms, mean):');
L.push('  ' + sysCost.slice(0, 16).map(([k, v]) => `${k} ${v}`).join(' | '));
if (report.rapier) {
  const R = report.rapier;
  L.push(`rapier per step (ms, mean of ${R.n}): wall ${R.wall}  internal ${R.step} = collision ${R.collision} (broad ${R.broad}, narrow ${R.narrow}) + solver ${R.solver} + islands ${R.islands} + user changes ${R.user} + ccd ${R.ccd}; worst step ${R.max} ms at ${R.maxAt}s`);
}
if (report.physicsSamples) L.push(`physics bodies ${report.physicsSamples.bodies.join('-')}, colliders ${report.physicsSamples.colliders.join('-')}, active (awake non-fixed) ${report.physicsSamples.active.join('-')}`);
L.push('');
L.push(`frames over ${SLOW_MS} ms by dominant cause: ${report.slowFrames33.count} frames (cause: frames, steady, frame ms, cause ms)`);
for (const [k, v] of report.slowFrames33.byCause) L.push(`  ${k}: ${v.frames}, ${v.steady} steady, ${v.ms} ms, ${v.causeMs} ms`);
L.push(`hitches (rAF dt >= ${r1(hitchThresh)} ms; median ${r1(medDt)}): ${hitches.length} total, ${report.hitchCount.steady} steady-state`);
L.push('top steady-state causes (deepest game function on stack, ms sampled):');
for (const [k, v] of report.topCausesApp.slice(0, 12)) L.push(`  ${String(v).padStart(7)}  ${k}`);
L.push('top steady-state self time:');
for (const [k, v] of report.topCausesSelf.slice(0, 10)) L.push(`  ${String(v).padStart(7)}  ${k}`);
L.push('');
L.push(`GPU proxy: median ${medCalls} calls / ${(medTris / 1e6).toFixed(2)}M tris per frame (incl. shadow passes), max ${report.gpu.maxCalls} / ${(report.gpu.maxTris / 1e6).toFixed(2)}M, ${gpuSpikes.length} spike frames`);
for (const u of bigUploadSites.slice(0, 10)) L.push(`  big upload ${u.MB} MB x${u.n} from ${u.first}s (${u.phase}): ${u.key}`);
L.push(`materials with several program variants: ${(data.variants || []).slice(0, 12).map((v) => `${v.name} ${v.programs}p [${v.states}]`).join('; ')}`);
L.push(`uploads after start: textures ${uploads.texMB} MB (${uploads.texMs} ms main thread), buffers ${uploads.bufMB} MB (${uploads.bufMs} ms), RT alloc ${uploads.allocMB} MB, program links ${uploads.linksAfterStart} (sync wait ${uploads.syncMs} ms)`);
L.push('');
L.push(`main-thread hitches (tick >= ${r1(tickThresh)} ms; median ${r1(medTick)}): ${tickHitches.length} total, ${report.tickHitchCount.steady} steady-state (${report.tickHitchCount.starvedSteady} of them with a CPU-sampler gap >= half the excess: process not scheduled)`);
for (const [k, v] of report.topTickCausesApp.slice(0, 12)) L.push(`  ${String(v).padStart(7)}  ${k}`);
for (const h of report.tickHitches.slice(0, 20)) {
  L.push(`  t=${h.at}s ${h.phase}${h.transition ? ' (transition)' : ''} tick ${h.ms} (+${h.excess})${h.links ? ` links ${h.links} sync ${h.syncMs}ms` : ''}${h.texMB ? ` tex ${h.texMB}MB/${h.texMs}ms` : ''}${h.bufMB ? ` buf ${h.bufMB}MB/${h.bufMs}ms` : ''} [${h.parts.slice(0, 4).map((p) => p.join(' ')).join(', ')}]`);
  if (h.cpu.app.length) L.push(`      cpu (sampled ${h.cpu.sampledMs} ms${h.cpu.gapMs >= 8 ? `, sampler gap ${h.cpu.gapMs} ms` : ''}): ${h.cpu.app.slice(0, 6).map(([k, v]) => `${v}ms ${k}`).join(' ; ')}`);
}
L.push('');
L.push('worst rAF hitches:');
for (const h of report.hitches.slice(0, 15)) {
  const tk = h.tick[0];
  L.push(`  t=${h.at}s ${h.phase}${h.transition ? ' (transition)' : ''} dt ${h.dt} (+${h.excess})${tk ? ` tick ${tk.ms}${tk.newPrograms ? ` +${tk.newPrograms}prog` : ''}${tk.newTextures ? ` +${tk.newTextures}tex` : ''} [${tk.parts.slice(0, 4).map((p) => p.join(' ')).join(', ')}]` : ''}`);
  if (h.cpu.app.length) L.push(`      cpu (sampled ${h.cpu.sampledMs} ms${h.cpu.gapMs >= 8 ? `, sampler gap ${h.cpu.gapMs} ms` : ''}): ${h.cpu.app.slice(0, 6).map(([k, v]) => `${v}ms ${k}`).join(' ; ')}`);
}
const summary = L.join('\n');
fs.writeFileSync(path.join(out, 'perf_summary.txt'), summary + '\n');
console.log('\n' + summary);
log('report ->', path.relative(root, out));
// CI-style gate: any uncaught page error (or a system error caught by the engine) fails the soak
const gameErrs = (data.gameErrors || []).filter((e) => String(e).startsWith('[engine]'));
if (pageErrors.length || gameErrs.length) {
  log(`FAIL: ${pageErrors.length} page errors, ${gameErrs.length} engine-caught system errors`);
  process.exitCode = 1;
} else log('PASS: no page errors, no system errors');
