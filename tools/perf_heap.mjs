#!/usr/bin/env node
// Heap composition: which source functions allocated the memory that is still LIVE after load and a
// short tour (V8 sampling heap profiler started before the game boots, live objects only, after a
// forced GC). Answers "what is the 450-700 MB JS heap made of", which perf_play's allocation
// sampling (churn, collected objects included) does not.
//
//   node tools/perf_heap.mjs [--out .shots/heap] [--quality high] [--tour 1] [--extra k=v&k2=v2]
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

const server = await createServer({ root, logLevel: 'error', server: { port: 5900 + Math.floor(Math.random() * 90), strictPort: false, host: '127.0.0.1', hmr: false, watch: null } });
await server.listen();
const base = server.resolvedUrls.local[0];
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
  const walk = (n, appKey) => {
    const cf = n.callFrame;
    const u = rel(cf.url);
    const k = `${cf.functionName || '(anon)'} ${u}:${cf.lineNumber + 1}`;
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
    for (const c of n.children || []) walk(c, ak);
  };
  walk(profile.head, null);
  const mb = (v) => Math.round((v / 1048576) * 10) / 10;
  const top = (m, n) => [...m.entries()].sort((a, b) => b[1] - a[1]).slice(0, n).map(([k, v]) => [k, mb(v)]);
  report = {
    heapMB: { used: mb(usage.usedSize), total: mb(usage.totalSize), perfUsed: mb(mem.used || 0) },
    sampledLiveMB: mb(total),
    byFile: top(file, 30),
    byGameFunction: top(app, 40),
    bySelf: top(self, 30),
    errors,
  };
} finally {
  await browser.close();
  release();
  await server.close();
}
fs.writeFileSync(path.join(out, 'heap_report.json'), JSON.stringify(report, null, 1));
const L = [`JS heap after GC: ${report.heapMB.used} MB used (${report.heapMB.total} MB total); sampled live ${report.sampledLiveMB} MB`, 'by game file (MB):'];
for (const [k, v] of report.byFile) L.push(`  ${String(v).padStart(7)}  ${k}`);
L.push('by innermost game function (MB):');
for (const [k, v] of report.byGameFunction) L.push(`  ${String(v).padStart(7)}  ${k}`);
L.push('by allocating function (MB):');
for (const [k, v] of report.bySelf) L.push(`  ${String(v).padStart(7)}  ${k}`);
if (report.errors.length) L.push(`page errors: ${report.errors.length}`, ...report.errors.slice(0, 5));
fs.writeFileSync(path.join(out, 'heap_summary.txt'), L.join('\n') + '\n');
console.log(L.join('\n'));
process.exit(0);
