#!/usr/bin/env node
// Heap composition: which source functions allocated the memory that is still LIVE after load and a
// short tour (V8 sampling heap profiler started before the game boots, live objects only, after a
// forced GC). Answers "what is the 450-700 MB JS heap made of", which perf_play's allocation
// sampling (churn, collected objects included) does not.
//
//   node tools/perf_heap.mjs [--out .shots/heap] [--quality high] [--tour 1] [--extra k=v&k2=v2]
//                            [--url http://127.0.0.1:5871/] [--classes] [--geo] [--gl]
//
// --url: profile an already-served build (a dist with source maps) instead of starting the dev server;
// frames are named through the served .map files. --classes: also a heap snapshot after the GC,
// summarised by class (constructor name for objects, node type otherwise: shallow sizes, MB and counts,
// array buffer backing stores included); the snapshot is streamed and never written to disk. --geo:
// the CPU copies of geometry still held (every vertex / index / instance array reachable from the
// scene, counted once per ArrayBuffer) by top-level group and by mesh name, the attributes already
// released, and ctx.perf.geoRelease (perf/georelease.js).
// --gl (perf s10): the shader programs (renderer.info.programs): count, active uniforms (one
// WebGLUniformLocation each), grouped by shader name, the programs whose linked source is identical
// to another's (cache-key-only duplicates), the materials using each, and the programs acquired /
// released over 5 s of play (variant churn); plus three's geometry / texture counts.
//
// Runs the vite dev server (readable function names and paths; no HMR, so edits made while it runs
// do not reload the page). Takes a headless-browser slot.
// Output: <out>/heap_report.json and <out>/heap_summary.txt (also printed).
import { createRequire } from 'node:module';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createServer } from 'vite';
import { acquireBrowserSlot } from './slots.mjs';

const require = createRequire(import.meta.url);
const { chromium } = require('playwright');
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const args = {};
for (let i = 2; i < process.argv.length; i++) {
  const a = process.argv[i];
  if (a.startsWith('--')) args[a.slice(2)] = process.argv[i + 1] && !process.argv[i + 1].startsWith('--') ? process.argv[++i] : '1';
}
const out = path.resolve(root, args.out || '.shots/heap');
fs.mkdirSync(out, { recursive: true });
const T0 = Date.now();
const log = (...a) => console.log(`[heap ${((Date.now() - T0) / 1000).toFixed(0).padStart(4)}s]`, ...a);
const sleep = (s) => new Promise((r) => setTimeout(r, s * 1000));

const server = args.url ? null : await createServer({ root, logLevel: 'error', server: { port: 5900 + Math.floor(Math.random() * 90), strictPort: false, host: '127.0.0.1', hmr: false, watch: null } });
if (server) await server.listen();
const base = args.url ? args.url.replace(/\/?$/, '/') : server.resolvedUrls.local[0];
// --url: minified frames named through the served source maps
const { SourceMapConsumer } = require('source-map-js');
const maps = new Map();
async function mapFrame(cf) {
  if (!args.url || !cf.url || !cf.url.startsWith('http')) return null;
  if (!maps.has(cf.url)) {
    maps.set(cf.url, null);
    try {
      const r = await fetch(cf.url + '.map');
      if (r.ok) maps.set(cf.url, new SourceMapConsumer(await r.json()));
    } catch {
      /* no map */
    }
  }
  const c = maps.get(cf.url);
  const o = c && c.originalPositionFor({ line: cf.lineNumber + 1, column: Math.max(0, cf.columnNumber) });
  if (!o || !o.source) return null;
  return { fn: cf.functionName && cf.functionName.length > 2 ? cf.functionName : o.name || cf.functionName || '(anon)', u: '/' + o.source.replace(/^.*?(node_modules\/|src\/)/, '$1'), line: o.line };
}
const release = await acquireBrowserSlot({ label: `heap ${path.basename(out)}` });
const browser = await chromium.launch({
  args: ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist', '--disable-gpu-sandbox', '--enable-precise-memory-info', '--js-flags=--expose-gc'],
});
let report = null;
try {
  const page = await browser.newPage({ viewport: { width: 1280, height: 720 }, deviceScaleFactor: 1 });
  const errors = [];
  page.on('pageerror', (e) => errors.push(String(e).slice(0, 400)));
  // same-origin page first so the renderer process (and the profiler) survives the game navigation
  await page.goto(`${base}package.json`);
  const cdp = await page.context().newCDPSession(page);
  await cdp.send('HeapProfiler.enable');
  await cdp.send('HeapProfiler.startSampling', { samplingInterval: 32768 });
  const q = new URLSearchParams({ autostart: '1', quality: args.quality || 'high' });
  if (args.extra) for (const kv of args.extra.split('&')) { const [k, v] = kv.split('='); q.set(k, v ?? '1'); }
  await page.goto(`${base}?${q}`, { waitUntil: 'domcontentloaded', timeout: 120000 });
  await page.waitForFunction(() => window.__game && (window.__game.ready || window.__game.errors.length), null, { timeout: 300000, polling: 500 });
  log('ready');
  await sleep(8);
  if (args.tour !== '0') {
    // the soak's places: Downtown Crossing, Common, Back Bay, Cambridge, North End
    for (const [x, z] of [[338, -40], [130, -60], [-600, 40], [-1200, -560], [640, -360]]) {
      await page.evaluate(([x, z]) => window.__game.teleport(x, z, 0), [x, z]);
      await sleep(6);
    }
  }
  await page.evaluate(() => window.gc && window.gc());
  await cdp.send('HeapProfiler.collectGarbage');
  const usage = await cdp.send('Runtime.getHeapUsage');
  const mem = await page.evaluate(() => ({ used: performance.memory?.usedJSHeapSize, total: performance.memory?.totalJSHeapSize }));
  const { profile } = await cdp.send('HeapProfiler.stopSampling');

  // aggregate live sampled bytes: by allocating function (self), and by the innermost game frame
  const rel = (u) => (u || '').replace(base, '/').replace(/\?.*$/, '');
  const isApp = (u) => /\/src\//.test(u);
  const self = new Map(), app = new Map(), file = new Map();
  let total = 0;
  const walk = async (n, appKey) => {
    const cf = n.callFrame;
    const m = await mapFrame(cf);
    const u = m ? m.u : rel(cf.url);
    const k = m ? `${m.fn} ${m.u}:${m.line}` : `${cf.functionName || '(anon)'} ${u}:${cf.lineNumber + 1}`;
    const ak = isApp(u) ? k : appKey;
    const sz = n.selfSize || 0;
    if (sz) {
      total += sz;
      self.set(k, (self.get(k) || 0) + sz);
      const a = ak || `(lib) ${k}`;
      app.set(a, (app.get(a) || 0) + sz);
      const f = ak ? ak.split(' ')[1].replace(/:\d+$/, '') : '(lib)';
      file.set(f, (file.get(f) || 0) + sz);
    }
    for (const c of n.children || []) await walk(c, ak);
  };
  await walk(profile.head, null);
  const mb = (v) => Math.round((v / 1048576) * 10) / 10;
  const top = (m, n) => [...m.entries()].sort((a, b) => b[1] - a[1]).slice(0, n).map(([k, v]) => [k, mb(v)]);
  report = {
    heapMB: { used: mb(usage.usedSize), total: mb(usage.totalSize), perfUsed: mb(mem.used || 0), embedderUsed: mb(usage.embedderHeapUsedSize || 0), backingStorage: mb(usage.backingStorageSize || 0) },
    classes: null,
    sampledLiveMB: mb(total),
    byFile: top(file, 30),
    byGameFunction: top(app, 40),
    bySelf: top(self, 30),
    errors,
  };
  if (args.geo) report.geo = await page.evaluate(geoCensus).catch((e) => ({ error: String(e).slice(0, 300) }));
  if (args.gl) report.gl = await page.evaluate(glCensus).catch((e) => ({ error: String(e).slice(0, 300) }));
  writeReport();
  if (args.classes) {
    // after the owners are on disk: the snapshot can double the renderer's memory
    // and only with room to spare on the shared machine (a renderer killed mid-snapshot hangs the call)
    const availMB = +(/MemAvailable:\s+(\d+)/.exec(fs.readFileSync('/proc/meminfo', 'utf8')) || [0, 0])[1] / 1024;
    if (availMB < 6000) log(`no class snapshot: ${availMB.toFixed(0)} MB available (< 6000)`);
    else {
      log(`heap snapshot by class (${availMB.toFixed(0)} MB available)`);
      const timeout = new Promise((r) => setTimeout(() => r({ nodes: 0, totalMB: 0, top: [['(snapshot did not finish in 300 s)', 0, 0]] }), 300000));
      report.classes = await Promise.race([classSummary(cdp), timeout]);
      writeReport();
    }
  }
} finally {
  await browser.close();
  release();
  if (server) await server.close();
}
process.exit(0);

function writeReport() {
fs.writeFileSync(path.join(out, 'heap_report.json'), JSON.stringify(report, null, 1));
const L = [`JS heap after GC: ${report.heapMB.used} MB used (${report.heapMB.total} MB total); embedder (Blink) heap ${report.heapMB.embedderUsed} MB; array buffer backing stores ${report.heapMB.backingStorage} MB; sampled live ${report.sampledLiveMB} MB`, 'by game file (MB):'];
for (const [k, v] of report.byFile) L.push(`  ${String(v).padStart(7)}  ${k}`);
L.push('by innermost game function (MB):');
for (const [k, v] of report.byGameFunction) L.push(`  ${String(v).padStart(7)}  ${k}`);
L.push('by allocating function (MB):');
for (const [k, v] of report.bySelf) L.push(`  ${String(v).padStart(7)}  ${k}`);
if (report.classes) {
  L.push(`by class (heap snapshot, shallow sizes; ${report.classes.nodes} nodes, ${report.classes.totalMB} MB):`);
  for (const [k, v, n] of report.classes.top) L.push(`  ${String(v).padStart(7)}  ${String(n).padStart(8)}  ${k}`);
}
const G = report.geo;
if (G && G.error) L.push(`geometry census failed: ${G.error}`);
else if (G) {
  L.push(`geometry CPU copies reachable from the scene: ${G.totalMB} MB in ${G.buffers} array buffers; attributes released ${G.released}; perf/georelease.js ${JSON.stringify(G.release)}`);
  L.push('  by top-level group (MB, buffers, objects):');
  for (const [k, v, n, o] of G.byTop) L.push(`  ${String(v).padStart(7)}  ${String(n).padStart(6)}  ${String(o).padStart(6)}  ${k}`);
  L.push('  by mesh name (MB, buffers, objects):');
  for (const [k, v, n, o] of G.byName) L.push(`  ${String(v).padStart(7)}  ${String(n).padStart(6)}  ${String(o).padStart(6)}  ${k}`);
}
const P = report.gl;
if (P && P.error) L.push(`program census failed: ${P.error}`);
else if (P) {
  L.push(`programs: ${P.programs} (active uniforms ${P.uniforms}); geometries ${P.geometries}, textures ${P.textures}; source-identical duplicates ${P.dupPrograms} (${P.dupUniforms} uniforms); churn over ${P.churn.frames} frames: +${P.churn.added} / -${P.churn.removed} programs (${P.churn.addedNames.join(', ')})`);
  if (P.canvases) L.push(`  canvases: ${P.canvases.domCanvases} in the DOM, ${P.canvases.textureCanvases} behind scene textures: ${P.canvases.byOwner.map(([k, v]) => `${k} ${v}`).join(', ')}`);
  L.push(`  active uniforms by kind: ${(P.uniformKinds || []).map(([k, v]) => `${k} ${v}`).join(', ')}`);
  L.push('  by shader name (programs, uniforms, materials, users):');
  for (const [k, n, u, m, o] of P.byName) L.push(`  ${String(n).padStart(5)}  ${String(u).padStart(6)}  ${String(m).padStart(5)}  ${String(o).padStart(6)}  ${k}`);
  L.push('  source-identical groups (programs, uniforms each, shader name, cache keys differ by):');
  for (const [n, u, k, d] of P.dups) L.push(`  ${String(n).padStart(5)}  ${String(u).padStart(6)}  ${k}  ${d}`);
  L.push('  unused programs (no material in the scene, usedTimes):');
  L.push(`  ${P.orphans.length}: ${P.orphans.slice(0, 30).join(', ')}`);
}
if (report.errors.length) L.push(`page errors: ${report.errors.length}`, ...report.errors.slice(0, 5));
fs.writeFileSync(path.join(out, 'heap_summary.txt'), L.join('\n') + '\n');
console.log(L.join('\n'));
}

/** In the page: CPU geometry arrays still held, by top-level group and by mesh name (digits folded). */
function geoCensus() {
  const sc = window.__game.ctx.engine.scene;
  const seen = new Set(), byTop = new Map(), byName = new Map();
  let total = 0, buffers = 0, released = 0;
  const add = (m, k, b, o) => {
    let e = m.get(k);
    if (!e) m.set(k, (e = { b: 0, n: 0, o: new Set() }));
    e.b += b;
    e.n++;
    e.o.add(o);
  };
  sc.traverse((o) => {
    const g = o.geometry;
    if (!g || !g.attributes) return;
    let top = o;
    while (top.parent && top.parent !== sc) top = top.parent;
    let name = o.name;
    if (!name) {
      let p = o.parent;
      while (p && !p.name) p = p.parent;
      name = `${p ? p.name : ''}/(${o.type})`;
    }
    name = name.replace(/\d+/g, '#').slice(0, 64);
    const list = [...Object.values(g.attributes), g.index, o.instanceMatrix, o.instanceColor];
    for (const v of Object.values(g.morphAttributes || {})) list.push(...v);
    for (const a of list) {
      if (!a) continue;
      const arr = a.isInterleavedBufferAttribute ? a.data.array : a.array;
      if (!arr) {
        released++;
        continue;
      }
      if (!arr.buffer || seen.has(arr.buffer)) continue;
      seen.add(arr.buffer);
      const b = arr.buffer.byteLength;
      total += b;
      buffers++;
      add(byTop, top.name || top.type, b, o);
      add(byName, name, b, o);
    }
  });
  const mb = (v) => Math.round((v / 1048576) * 10) / 10;
  const list = (m, n) => [...m].sort((a, b) => b[1].b - a[1].b).slice(0, n).map(([k, e]) => [k, mb(e.b), e.n, e.o.size]);
  return { totalMB: mb(total), buffers, released, release: window.__game.ctx.perf?.geoRelease || null, byTop: list(byTop, 30), byName: list(byName, 50) };
}

/** In the page: shader programs, their uniforms, duplicates and churn (perf s10). */
async function glCensus() {
  const c = window.__game.ctx, r = c.engine.renderer, gl = r.getContext();
  const progs = r.info.programs || [];
  const hash = (str) => {
    let h = 2166136261;
    for (let i = 0; i < str.length; i++) h = Math.imul(h ^ str.charCodeAt(i), 16777619);
    return (h >>> 0).toString(36) + ':' + str.length;
  };
  const users = new Map(); // program -> { mats: Set, objs: n }
  c.engine.scene.traverse((o) => {
    const ms = Array.isArray(o.material) ? o.material : o.material ? [o.material] : [];
    for (const m of ms) {
      const pr = r.properties.get(m);
      const p = pr && pr.currentProgram;
      if (!p) continue;
      let e = users.get(p);
      if (!e) users.set(p, (e = { mats: new Set(), objs: 0 }));
      e.mats.add(m);
      e.objs++;
    }
    for (const k of ['customDepthMaterial', 'customDistanceMaterial']) {
      const m = o[k];
      const p = m && r.properties.get(m)?.currentProgram;
      if (!p) continue;
      let e = users.get(p);
      if (!e) users.set(p, (e = { mats: new Set(), objs: 0 }));
      e.mats.add(m);
      e.objs++;
    }
  });
  let uniforms = 0;
  const byName = new Map(), bySrc = new Map(), orphans = [];
  // active uniforms by kind: three's light block (one location per struct member and array) vs the rest
  const LIGHT = /^(pointLight|spotLight|directionalLight|directionalShadow|sunLight|sunShadow|hemisphereLight|rectAreaLight|ambientLightColor|lightProbe|spotShadow|pointShadow|ltc_)/;
  const kinds = new Map();
  for (const p of progs) {
    const n = gl.getProgramParameter(p.program, gl.ACTIVE_UNIFORMS) || 0;
    uniforms += n;
    for (let i = 0; i < n; i++) {
      const nm = gl.getActiveUniform(p.program, i)?.name || '';
      const k = LIGHT.test(nm) ? nm.replace(/\[\d+\]/g, '[]').replace(/\..*$/, '').replace(/\[\]$/, '') : 'other';
      kinds.set(k, (kinds.get(k) || 0) + 1);
    }
    const name = `${p.type || '?'}${p.name ? ':' + p.name : ''}`.replace(/\d+/g, '#').slice(0, 60);
    const u = users.get(p);
    let e = byName.get(name);
    if (!e) byName.set(name, (e = { n: 0, u: 0, m: 0, o: 0 }));
    e.n++;
    e.u += n;
    e.m += u ? u.mats.size : 0;
    e.o += u ? u.objs : 0;
    if (!u) orphans.push(`${name}(${p.usedTimes})`);
    const src = hash((gl.getShaderSource(p.vertexShader) || '') + '\u0000' + (gl.getShaderSource(p.fragmentShader) || ''));
    let d = bySrc.get(src);
    if (!d) bySrc.set(src, (d = []));
    d.push({ p, n, name });
  }
  const dups = [];
  let dupPrograms = 0, dupUniforms = 0;
  for (const list of bySrc.values()) {
    if (list.length < 2) continue;
    dupPrograms += list.length - 1;
    dupUniforms += (list.length - 1) * list[0].n;
    // where the cache keys differ (first differing comma field of the first two)
    const a = String(list[0].p.cacheKey).split(','), b = String(list[1].p.cacheKey).split(',');
    let diff = '';
    for (let i = 0; i < Math.max(a.length, b.length); i++) if (a[i] !== b[i]) { diff = `#${i}: ${String(a[i]).slice(0, 40)} | ${String(b[i]).slice(0, 40)}`; break; }
    dups.push([list.length, list[0].n, list[0].name, diff]);
  }
  dups.sort((x, y) => y[0] * y[1] - x[0] * x[1]);
  // canvases behind textures (each keeps its 2D context alive: Blink objects), by owner group and texture name
  const canvasBy = new Map(), seenTex = new Set();
  c.engine.scene.traverse((o) => {
    let top = o;
    while (top.parent && top.parent !== c.engine.scene) top = top.parent;
    const ms = Array.isArray(o.material) ? o.material : o.material ? [o.material] : [];
    for (const m of ms)
      for (const k in m) {
        const t = m[k];
        const img = t && t.isTexture ? t.image : null;
        if (!img || seenTex.has(t) || !(img instanceof HTMLCanvasElement || (typeof OffscreenCanvas !== 'undefined' && img instanceof OffscreenCanvas))) continue;
        seenTex.add(t);
        const key = `${top.name || top.type}/${(t.name || m.name || k).replace(/\d+/g, '#').slice(0, 40)}`;
        canvasBy.set(key, (canvasBy.get(key) || 0) + 1);
      }
  });
  const canvases = { domCanvases: document.querySelectorAll('canvas').length, textureCanvases: seenTex.size, byOwner: [...canvasBy].sort((a, b) => b[1] - a[1]).slice(0, 30) };
  // churn: programs acquired / released over 5 s of play
  const ids = () => new Map((r.info.programs || []).map((p) => [p.id, p]));
  let prev = ids(), added = 0, removed = 0, frames = 0;
  const addedNames = new Map();
  const t0 = performance.now();
  await new Promise((done) => {
    const step = () => {
      const cur = ids();
      for (const [id, p] of cur) if (!prev.has(id)) { added++; const k = `${p.type || '?'}${p.name ? ':' + p.name : ''}`.replace(/\d+/g, '#'); addedNames.set(k, (addedNames.get(k) || 0) + 1); }
      for (const id of prev.keys()) if (!cur.has(id)) removed++;
      prev = cur;
      frames++;
      if (performance.now() - t0 < 5000) requestAnimationFrame(step);
      else done();
    };
    requestAnimationFrame(step);
  });
  return {
    programs: progs.length,
    uniforms,
    geometries: r.info.memory.geometries,
    textures: r.info.memory.textures,
    dupPrograms,
    dupUniforms,
    byName: [...byName].sort((x, y) => y[1].u - x[1].u).slice(0, 80).map(([k, e]) => [k, e.n, e.u, e.m, e.o]),
    dups: dups.slice(0, 30),
    orphans,
    churn: { frames, added, removed, addedNames: [...addedNames].map(([k, v]) => `${k} ${v}`) },
    uniformKinds: [...kinds].sort((a, b) => b[1] - a[1]),
    canvases,
  };
}

/** Streams a heap snapshot and sums shallow sizes by class: { nodes, totalMB, top: [[class, MB, count]] }. */
async function classSummary(cdp) {
  let buf = '', phase = 'head', meta = null, F = 0, fi = 0, cur = 0, inNum = false;
  let typeIdx = 0, nameIdx = 1, sizeIdx = 3;
  let types = new Int32Array(1 << 20), names = new Int32Array(1 << 20), sizes = new Float64Array(1 << 20), n = 0;
  const strings = new Map(); // string index -> value, only for the names asked for
  let want = null, si = 0, strStart = -1, esc = false;
  const grow = () => {
    const t = new Int32Array(types.length * 2); t.set(types); types = t;
    const a = new Int32Array(names.length * 2); a.set(names); names = a;
    const z = new Float64Array(sizes.length * 2); z.set(sizes); sizes = z;
  };
  const feed = (chunk) => {
    buf += chunk;
    for (;;) {
      if (phase === 'head') {
        const k = buf.indexOf('"nodes":[');
        if (k < 0) return;
        const head = buf.slice(0, k).replace(/,\s*$/, '') + '}';
        meta = JSON.parse(head).snapshot.meta;
        F = meta.node_fields.length;
        typeIdx = meta.node_fields.indexOf('type');
        nameIdx = meta.node_fields.indexOf('name');
        sizeIdx = meta.node_fields.indexOf('self_size');
        buf = buf.slice(k + 9);
        phase = 'nodes';
      } else if (phase === 'nodes') {
        let i = 0;
        for (; i < buf.length; i++) {
          const c = buf.charCodeAt(i);
          if (c >= 48 && c <= 57) {
            cur = cur * 10 + (c - 48);
            inNum = true;
          } else if (inNum) {
            if (fi === 0 && n >= types.length) grow();
            if (fi === typeIdx) types[n] = cur;
            else if (fi === nameIdx) names[n] = cur;
            else if (fi === sizeIdx) sizes[n] = cur;
            cur = 0;
            inNum = false;
            if (++fi === F) {
              fi = 0;
              n++;
            }
            if (c === 93) break; // ]
          } else if (c === 93) break;
        }
        if (i < buf.length) {
          buf = buf.slice(i + 1);
          phase = 'skip';
          // names wanted: objects, natives and hidden/system nodes by name; the rest by type
          const T = meta.node_types[0];
          want = new Set();
          for (let j = 0; j < n; j++) {
            const t = T[types[j]];
            if (t === 'object' || t === 'native' || t === 'hidden' || t === 'array' || t === 'synthetic') want.add(names[j]);
          }
        } else {
          buf = '';
          return;
        }
      } else if (phase === 'skip') {
        const k = buf.indexOf('"strings":[');
        if (k < 0) {
          buf = buf.slice(Math.max(0, buf.length - 16));
          return;
        }
        buf = buf.slice(k + 11);
        phase = 'strings';
      } else if (phase === 'strings') {
        let i = 0;
        for (; i < buf.length; i++) {
          const c = buf.charCodeAt(i);
          if (strStart < 0) {
            if (c === 34) {
              strStart = i;
              esc = false;
            } else if (c === 93) {
              phase = 'done';
              break;
            }
          } else if (esc) esc = false;
          else if (c === 92) esc = true;
          else if (c === 34) {
            if (want.has(si)) {
              try {
                strings.set(si, JSON.parse(buf.slice(strStart, i + 1)).slice(0, 80));
              } catch {
                strings.set(si, '?');
              }
            }
            si++;
            strStart = -1;
          }
        }
        if (phase === 'done') return;
        if (strStart >= 0) {
          buf = buf.slice(strStart); // rescanned from its opening quote with the next chunk
          strStart = -1;
          esc = false;
        } else buf = '';
        return;
      } else return;
    }
  };
  const onChunk = (e) => feed(e.chunk);
  cdp.on('HeapProfiler.addHeapSnapshotChunk', onChunk);
  await cdp.send('HeapProfiler.takeHeapSnapshot', { reportProgress: false, captureNumericValue: false });
  cdp.off('HeapProfiler.addHeapSnapshotChunk', onChunk);
  const T = meta.node_types[0];
  const agg = new Map();
  let total = 0;
  for (let j = 0; j < n; j++) {
    const t = T[types[j]];
    let k;
    if (t === 'object' || t === 'native' || t === 'hidden' || t === 'synthetic') k = `${strings.get(names[j]) ?? '?'}${t === 'object' ? '' : ` (${t})`}`;
    else if (t === 'array') k = `(array) ${strings.get(names[j]) ?? ''}`;
    else k = `(${t})`;
    const e = agg.get(k) || [0, 0];
    e[0] += sizes[j];
    e[1]++;
    agg.set(k, e);
    total += sizes[j];
  }
  const mb = (v) => Math.round((v / 1048576) * 10) / 10;
  return { nodes: n, totalMB: mb(total), top: [...agg].sort((a, b) => b[1][0] - a[1][0]).slice(0, 45).map(([k, [b, c]]) => [k, mb(b), c]) };
}
