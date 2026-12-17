#!/usr/bin/env node
// Deterministic screenshot harness.
//   node tools/shot.mjs [--views spawn,statehouse|all] [--out .shots/run] [--quality high]
//                       [--w 1280] [--h 720] [--hud 1] [--settle 1.5] [--url http://...] [--prefix x]
//                       [--time 16.5] [--frames 1]
// Starts its own Vite dev server on a free port (unless --url is given), loads the game once in
// headless Chromium (SwiftShader WebGL), applies each named view, simulates `settle` seconds, and
// writes <out>/<prefix><view>.png plus <out>/report.json (errors, stats per view).
import { createRequire } from 'node:module';
import { createServer } from 'vite';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { acquireBrowserSlot } from './slots.mjs';

// Playwright is pre-installed globally in this environment; resolve it via CommonJS (honours NODE_PATH).
const require = createRequire(import.meta.url);
const { chromium } = require('playwright');

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const args = Object.fromEntries(
  process.argv.slice(2).reduce((acc, a, i, arr) => {
    if (a.startsWith('--')) acc.push([a.slice(2), arr[i + 1] !== undefined && !arr[i + 1].startsWith('--') ? arr[i + 1] : '1']); // '' is a value (e.g. --prefix '')
    return acc;
  }, []),
);
const out = path.resolve(root, args.out || '.shots/latest');
const W = +(args.w || 1280), H = +(args.h || 720);
const quality = args.quality || 'high';
const settle = +(args.settle ?? 1.5);
const prefix = args.prefix || '';
fs.mkdirSync(out, { recursive: true });

let server = null;
let base = args.url;
if (!base) {
  server = await createServer({ root, logLevel: 'error', server: { port: 5300 + Math.floor(Math.random() * 600), strictPort: false, host: '127.0.0.1' } });
  await server.listen();
  base = server.resolvedUrls.local[0];
}

// Machine-wide cap on concurrent headless browsers (each ~2.3 GB); see tools/slots.mjs.
const releaseSlot = await acquireBrowserSlot({ label: `shot ${path.relative(root, out)}` });
const browser = await chromium.launch({
  args: ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist', '--disable-gpu-sandbox'],
});
const page = await browser.newPage({ viewport: { width: W, height: H }, deviceScaleFactor: +(args.dpr || 1) });
const consoleErrors = [];
page.on('console', (m) => {
  if (m.type() === 'error' || m.type() === 'warning') consoleErrors.push(`[${m.type()}] ${m.text().slice(0, 400)}`);
});
page.on('pageerror', (e) => consoleErrors.push(`[pageerror] ${String(e.stack || e).slice(0, 800)}`));

const report = { base, quality, views: {}, consoleErrors, loadMs: 0 };
const t0 = Date.now();
const firstView = (args.views || '').split(',')[0];
const q = new URLSearchParams({ paused: '1', autostart: '1', capture: '1', quality, hud: args.hud === '0' ? '0' : '1' });
if (args.extra) for (const kv of args.extra.split('&')) { const [k, v] = kv.split('='); q.set(k, v ?? '1'); }
await page.goto(`${base}?${q}`, { waitUntil: 'domcontentloaded', timeout: 120000 });
try {
  await page.waitForFunction(() => window.__game && (window.__game.ready || window.__game.errors.length), null, { timeout: 240000, polling: 500 });
} catch (e) {
  consoleErrors.push('Timed out waiting for __game.ready');
}
report.loadMs = Date.now() - t0;
const bootErrors = await page.evaluate(() => (window.__game ? window.__game.errors : ['no __game']));
report.bootErrors = bootErrors;

let views = args.views;
const allViews = await page.evaluate(() => window.__game?.views || []);
if (!views) {
  const mod = await import(path.join(root, 'src/core/views.js'));
  views = mod.DEFAULT_SHOT_VIEWS.join(',');
}
if (views === 'all') views = allViews.join(',');
for (const v of views.split(',').filter(Boolean)) {
  const t1 = Date.now();
  try {
    await page.evaluate(
      ({ v, settle, time }) => {
        window.__game.view(v);
        if (time) window.__game.setTime(+time);
        window.__game.advance(settle);
      },
      { v, settle, time: args.time },
    );
    // extra frames so temporal effects / async textures settle
    for (let i = 0; i < +(args.frames || 1); i++) await page.evaluate(() => window.__game.advance(1 / 60));
    await page.waitForTimeout(100);
    const file = path.join(out, `${prefix}${v}.png`);
    await page.screenshot({ path: file });
    const stats = await page.evaluate(() => window.__game.stats());
    report.views[v] = { file, ms: Date.now() - t1, stats };
    console.log(`✓ ${v}  ${Date.now() - t1}ms  calls=${stats.drawCalls} tris=${stats.triangles}`);
  } catch (e) {
    report.views[v] = { error: String(e).slice(0, 500) };
    console.log(`✗ ${v}  ${String(e).slice(0, 200)}`);
  }
}
report.errors = await page.evaluate(() => window.__game?.errors || []);
fs.writeFileSync(path.join(out, 'report.json'), JSON.stringify(report, null, 2));
if (report.errors.length || consoleErrors.length) {
  console.log(`\n${report.errors.length} game errors, ${consoleErrors.length} console errors/warnings (see report.json)`);
  for (const e of [...report.errors, ...consoleErrors].slice(0, 12)) console.log('  ', e.slice(0, 300));
}
console.log(`load ${report.loadMs}ms → ${out}`);
await browser.close();
releaseSlot();
if (server) await server.close();
