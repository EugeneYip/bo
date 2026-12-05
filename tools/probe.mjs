// Evaluate a JS expression in the running game: node tools/probe.mjs "JSON.stringify(__game.stats())"
import { createRequire } from 'node:module';
import { createServer } from 'vite';
const require = createRequire(import.meta.url);
const { chromium } = require('playwright');
const server = await createServer({ root: process.cwd(), logLevel: 'error', server: { port: 5990, strictPort: false } });
await server.listen();
const b = await chromium.launch({ args: ['--use-gl=angle','--use-angle=swiftshader','--enable-unsafe-swiftshader'] });
const p = await b.newPage();
await p.goto(server.resolvedUrls.local[0] + '?paused=1&capture=1');
await p.waitForFunction(() => window.__game?.ready, null, { timeout: 120000 });
console.log(await p.evaluate(process.argv[2] || '1'));
await b.close(); await server.close();
