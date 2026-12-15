// Shared headless harness for gameplay/audio tests: starts a Vite dev server + headless Chromium,
// loads the game with the given query string and hands back { page, eval }. HMR and file watching are
// off so that a merge or edit in the tree while a suite runs cannot full-reload the page mid-test.
import { createRequire } from 'node:module';
import { createServer } from 'vite';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { acquireBrowserSlot } from '../../../tools/slots.mjs';

const require = createRequire(import.meta.url);
const { chromium } = require('playwright');
export const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../..');

// Chromium refuses some ports outright (net::ERR_UNSAFE_PORT); 6566 (SANE) is the one in 6100-6599.
const UNSAFE_PORTS = new Set([6566]);
function testPort() {
  let port;
  do port = 6100 + Math.floor(Math.random() * 500);
  while (UNSAFE_PORTS.has(port));
  return port;
}

export async function withGame(query, fn) {
  const server = await createServer({ root, logLevel: 'error', server: { port: testPort(), host: '127.0.0.1', hmr: false, watch: null } });
  await server.listen();
  const releaseSlot = await acquireBrowserSlot({ label: `test ${path.basename(process.argv[1] || '')}` });
  const browser = await chromium.launch({ args: ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--autoplay-policy=no-user-gesture-required'] });
  const errors = [];
  try {
    const page = await browser.newPage({ viewport: { width: 1280, height: 720 } });
    page.on('console', (m) => {
      if (m.type() === 'error' || (m.type() === 'warning' && !/GL Driver|GPU stall/.test(m.text()))) errors.push(`[${m.type()}] ${m.text().slice(0, 300)}`);
    });
    page.on('pageerror', (e) => errors.push(`[pageerror] ${String(e.stack || e).slice(0, 500)}`));
    await page.goto(`${server.resolvedUrls.local[0]}?${query}`, { waitUntil: 'domcontentloaded', timeout: 120000 });
    await page.waitForFunction(() => window.__game && (window.__game.ready || window.__game.errors.length), null, { timeout: 180000, polling: 300 });
    const ev = (f, arg) => page.evaluate(f, arg);
    return await fn({ page, eval: ev, errors });
  } finally {
    await browser.close();
    releaseSlot();
    await server.close();
  }
}

let failures = 0;
export function check(cond, label, extra = '') {
  if (cond) console.log(`  ok   ${label}`);
  else {
    failures++;
    console.log(`  FAIL ${label} ${extra}`);
  }
}
export const failed = () => failures;
