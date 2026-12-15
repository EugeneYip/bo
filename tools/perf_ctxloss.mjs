// perf s10: WebGL context-loss check (src/core/perf/ctxloss.js) on a served build.
//
//   node tools/perf_ctxloss.mjs --url http://127.0.0.1:PORT/ [--quality low] [--out dir]
//
// A fresh profile (empty localStorage) loads ?save=1&autostart=1, walks the player to Newbury St
// (teleport) and then:
//   A  restore: WEBGL_lose_context.loseContext() -> the notice shows, the loop stops, the game is
//      saved; restoreContext() -> the page reloads and the player is back where they stood
//   B  no restore: loseContext() only -> the page reloads by itself (ctxloss.js fallback) and the
//      player is back again
// Passes with 0 page errors and 0 console errors over the whole run, the world drawing after each
// reload (triangles > 0) and the player within 1 m of the saved position. Writes result.json.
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
if (!args.url) {
  console.error('usage: node tools/perf_ctxloss.mjs --url http://127.0.0.1:PORT/ [--quality low] [--out dir]');
  process.exit(2);
}
const out = path.resolve(root, args.out || '.shots/ctxloss');
fs.mkdirSync(out, { recursive: true });
const URL_ = `${args.url.replace(/\/?$/, '/')}?save=1&autostart=1&quality=${args.quality || 'low'}`;
const TARGET = { x: -547.5, z: 32.2, heading: -1.5708 }; // core/views.js newbury_shops
const T0 = Date.now();
const log = (...a) => console.log(`[${((Date.now() - T0) / 1000).toFixed(0)}s]`, ...a);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const release = await acquireBrowserSlot({ label: `ctxloss ${path.basename(out)}` });
const browser = await chromium.launch({
  args: ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist', '--disable-gpu-sandbox'],
});
const result = { url: URL_, ok: false, checks: [], pageErrors: [], consoleErrors: [], warnings: [] };
const check = (name, ok, info = '') => {
  result.checks.push({ name, ok, info });
  log(`${ok ? 'ok  ' : 'FAIL'} ${name}${info ? `  (${info})` : ''}`);
};
try {
  const page = await browser.newPage({ viewport: { width: 960, height: 540 }, deviceScaleFactor: 1 });
  page.on('pageerror', (e) => result.pageErrors.push(String(e.stack || e).slice(0, 1500)));
  page.on('crash', () => result.pageErrors.push('PAGE CRASHED'));
  page.on('console', (m) => {
    if (m.type() === 'error') result.consoleErrors.push(m.text().slice(0, 400));
    else if (m.type() === 'warning') result.warnings.push(m.text().slice(0, 200));
  });
  const ready = async (what) => {
    await page.waitForFunction(() => window.__game?.ready === true, null, { timeout: 300000, polling: 500 });
    log(`${what}: ready`);
  };
  const pose = () =>
    page.evaluate(() => {
      const c = window.__game.ctx;
      const p = c.player.position;
      return { x: p.x, z: p.z, heading: c.player.heading, inVehicle: !!c.missions?.game?.inVehicle?.() };
    });
  const saved = () => page.evaluate(() => JSON.parse(localStorage.getItem('wfb-save-v2') || 'null')?.player || null);
  const drawing = async () => {
    await sleep(1500);
    return page.evaluate(() => ({ tris: window.__game.ctx.engine.stats.triangles, calls: window.__game.ctx.engine.stats.drawCalls, freed: window.__game.ctx.perf?.geoRelease?.freed || null, running: window.__game.ctx.engine.running }));
  };
  const near = (a, b) => (a && b ? Math.hypot(a.x - b.x, a.z - b.z) : Infinity);
  const reloaded = () => page.waitForEvent('load', { timeout: 120000 });

  await page.goto(URL_, { timeout: 120000 });
  await ready('first load');
  await sleep(2000);
  await page.evaluate((t) => window.__game.teleport(t.x, t.z, t.heading), TARGET);
  await sleep(2500);
  const p0 = await pose();
  log('player before the loss', JSON.stringify(p0));
  check('player on foot at the target', !p0.inVehicle && near(p0, TARGET) < 2, `${near(p0, TARGET).toFixed(2)} m`);

  // ---- A: lose, then restore
  await page.evaluate(() => {
    const gl = window.__game.ctx.engine.renderer.getContext();
    window.__lc = gl.getExtension('WEBGL_lose_context');
    window.__lc.loseContext();
  });
  await sleep(1000);
  const a = await page.evaluate(() => ({
    note: document.getElementById('wfb-context-lost')?.textContent || null,
    running: window.__game.ctx.engine.running,
    state: window.__game.ctx.engine.contextLoss,
  }));
  const sA = await saved();
  check('A: notice shown', !!a.note, a.note || '');
  check('A: frame loop stopped', a.running === false);
  check('A: saved at the loss', a.state?.saved >= 1 && near(sA, p0) < 0.05, JSON.stringify(sA));
  const navA = reloaded();
  await page.evaluate(() => window.__lc.restoreContext()).catch(() => {});
  await navA;
  log('A: reloaded after restoreContext');
  await ready('A reload');
  const p1 = await pose();
  check('A: player back at the saved position', near(p1, p0) < 1, `${near(p1, p0).toFixed(2)} m, heading ${p1.heading.toFixed(2)} vs ${p0.heading.toFixed(2)}`);
  const dA = await drawing();
  check('A: world drawing after the reload', dA.tris > 0 && dA.running, JSON.stringify(dA));
  await page.screenshot({ path: path.join(out, 'after_restore.png') });

  // ---- B: lose, no restore -> the fallback reloads
  const tB = Date.now();
  const navB = reloaded();
  await page.evaluate(() => window.__game.ctx.engine.renderer.getContext().getExtension('WEBGL_lose_context').loseContext());
  await navB;
  log(`B: reloaded by the fallback after ${((Date.now() - tB) / 1000).toFixed(1)} s`);
  await ready('B reload');
  const p2 = await pose();
  check('B: player back at the saved position', near(p2, p0) < 1, `${near(p2, p0).toFixed(2)} m`);
  const dB = await drawing();
  check('B: world drawing after the reload', dB.tris > 0 && dB.running, JSON.stringify(dB));
  await page.screenshot({ path: path.join(out, 'after_fallback.png') });

  check('no page errors', result.pageErrors.length === 0, result.pageErrors.slice(0, 3).join(' | '));
  check('no console errors', result.consoleErrors.length === 0, result.consoleErrors.slice(0, 3).join(' | '));
  result.ok = result.checks.every((c) => c.ok);
} catch (e) {
  result.pageErrors.push(`TOOL: ${String(e.stack || e).slice(0, 800)}`);
  log('FAIL', e.message);
} finally {
  await browser.close().catch(() => {});
  release();
}
fs.writeFileSync(path.join(out, 'result.json'), JSON.stringify(result, null, 1));
log(`RESULT: ${result.ok ? 'PASS' : 'FAIL'}  (warnings ${result.warnings.length}: ${[...new Set(result.warnings)].slice(0, 4).join(' | ')})`);
process.exit(result.ok ? 0 : 1);
