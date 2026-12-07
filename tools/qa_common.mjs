// Shared launcher for the drivability QA tools (road_audit.mjs, drive_test.mjs).
//
// Starts a Vite dev server (HMR and file watching off, so edits in the tree cannot reload the page
// mid-run), launches ONE headless Chromium (SwiftShader WebGL), loads the game in capture mode and
// waits for __game.ready.
//
// Collider ownership hook (tool side only, no game code changes): an init script intercepts
// `window.__game` (installed by core/debug.js) to reach `ctx`, then watches the ctx keys main.js
// assigns in boot order (physics, world, buildings, landmarkSystem, weather, props, player, ...).
// `world.createCollider` is wrapped as soon as `ctx.physics` exists, and every collider handle is
// tagged with the boot phase that created it plus a per-phase sequence number:
//   layout     (world.js: ground base trimesh, street trimesh, bridge trimesh, riverbed box, placeholders)
//   buildings  (buildings/index.js cuboids)
//   landmarks  (landmarks/index.js addStaticBox)
//   props      (props/physics.js static colliders)
//   characters / vehicles / runtime (dynamic bodies)
// The map is exposed as window.__qa.tags (handle -> { phase, seq }).
import { createRequire } from 'node:module';
import { createServer } from 'vite';
import path from 'node:path';
import fs from 'node:fs';
import { fileURLToPath } from 'node:url';
import { acquireBrowserSlot } from './slots.mjs';

const require = createRequire(import.meta.url);
const { chromium } = require('playwright');
export const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

export function parseArgs(argv = process.argv.slice(2)) {
  const out = {};
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (!a.startsWith('--')) continue;
    const k = a.slice(2);
    const v = argv[i + 1] && !argv[i + 1].startsWith('--') ? argv[++i] : '1';
    out[k] = v;
  }
  return out;
}

const INIT_HOOK = () => {
  const tags = new Map();
  const seq = {};
  let phase = 'boot';
  const qa = { tags, phase: () => phase, phases: [] };
  window.__qa = qa;
  const setPhase = (p) => {
    phase = p;
    qa.phases.push([p, performance.now()]);
  };
  const hookCtx = (ctx) => {
    if (!ctx || ctx.__qaHooked) return;
    ctx.__qaHooked = true;
    // key assigned -> phase that starts after it (main.js boot order)
    const next = { physics: 'layout', world: 'buildings', buildings: 'landmarks', landmarkSystem: 'atmosphere', weather: 'props', props: 'characters', peds: 'vehicles', traffic: 'gameplay' };
    for (const key of Object.keys(next)) {
      let val = ctx[key];
      Object.defineProperty(ctx, key, {
        configurable: true,
        enumerable: true,
        get: () => val,
        set: (v) => {
          val = v;
          if (key === 'physics' && v && v.world && !v.world.__qaWrapped) {
            const w = v.world;
            const orig = w.createCollider.bind(w);
            w.__qaWrapped = true;
            w.createCollider = (desc, parent) => {
              const c = orig(desc, parent);
              const n = (seq[phase] = (seq[phase] || 0) + 1) - 1;
              tags.set(c.handle, { phase, seq: n });
              return c;
            };
          }
          setPhase(next[key]);
        },
      });
    }
    ctx.events?.on?.('game:ready', () => setPhase('runtime'));
  };
  let g;
  Object.defineProperty(window, '__game', {
    configurable: true,
    get: () => g,
    set: (v) => {
      g = v;
      try {
        hookCtx(v && v.ctx);
      } catch (e) {
        console.warn('[qa] hook failed', e);
      }
    },
  });
};

/**
 * Launch the game headless. Returns { page, browser, server, errors, base, close }.
 * opts: { quality='high', query: {..extra params}, width=1280, height=720, url }
 */
export async function launchGame(opts = {}) {
  const quality = opts.quality || 'high';
  let server = null;
  let base = opts.url;
  if (!base) {
    server = await createServer({ root, logLevel: 'error', server: { port: 6700 + Math.floor(Math.random() * 600), host: '127.0.0.1', hmr: false, watch: null } });
    await server.listen();
    base = server.resolvedUrls.local[0];
  }
  // machine-wide browser cap + free-memory floor (tools/slots.mjs); may wait for a slot
  const release = await acquireBrowserSlot({ label: opts.label || 'qa' });
  let browser;
  try {
    browser = await chromium.launch({
      args: ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist', '--disable-gpu-sandbox'],
    });
  } catch (e) {
    release();
    if (server) await server.close();
    throw e;
  }
  const errors = [];
  let closed = false;
  const close = async () => {
    if (closed) return;
    closed = true;
    try {
      await browser.close();
    } catch {}
    release();
    if (server) await server.close();
  };
  try {
    const page = await browser.newPage({ viewport: { width: opts.width || 1280, height: opts.height || 720 }, deviceScaleFactor: 1 });
    page.on('console', (m) => {
      if (m.type() === 'error' || (m.type() === 'warning' && !/GL Driver|GPU stall|swiftshader/i.test(m.text()))) errors.push(`[${m.type()}] ${m.text().slice(0, 300)}`);
    });
    page.on('pageerror', (e) => errors.push(`[pageerror] ${String(e.stack || e).slice(0, 500)}`));
    if (!process.env.QA_NOHOOK) await page.addInitScript(INIT_HOOK);
    const q = new URLSearchParams({ paused: '1', capture: '1', autostart: '1', quality, hud: '0', ...(opts.query || {}) });
    const t0 = Date.now();
    await page.goto(`${base}?${q}`, { waitUntil: 'domcontentloaded', timeout: 180000 });
    await page.waitForFunction(() => window.__game && (window.__game.ready || window.__game.errors.length), null, { timeout: 300000, polling: 500 });
    const bootErrors = await page.evaluate(() => window.__game.errors.slice());
    if (bootErrors.length) errors.push(...bootErrors.map((e) => `[boot] ${e.slice(0, 400)}`));
    return { page, browser, server, errors, base, close, loadMs: Date.now() - t0 };
  } catch (e) {
    await close();
    throw e;
  }
}

export function ensureDir(d) {
  fs.mkdirSync(d, { recursive: true });
  return d;
}

export const fmt = (v, n = 1) => (Number.isFinite(v) ? +v.toFixed(n) : v);
