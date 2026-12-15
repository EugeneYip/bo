#!/usr/bin/env node
// Freeze hunt: a profiler-free real-time drive with a per-frame phase ring (src/core/perf/framering.js).
// No CPU profiler, no allocation sampler, no tracing by default: nothing that perturbs the frame it measures.
//
//   node tools/perf_freeze.mjs --url http://127.0.0.1:5871/ [--route city|west] [--secs 600]
//                              [--out .shots/freeze] [--draw] [--quality high] [--alloc]
//                              [--progcount] [--jsflags trace-gc,trace-gc-nvp]
//
//   city  Back Bay -> Mass Ave -> Harvard Bridge -> Cambridge -> Longfellow -> Government Center -> North End
//   west  Allston (Union Square) -> Cambridge St -> North Harvard St -> Anderson Bridge -> Harvard Square
// The route is driven back and forth for --secs wall-clock seconds by a waypoint follower.
//
// Recorded per frame (the ring): rAF interval, lateness of the callback, tick ms, physics steps and
// step ms, input/camera, traffic, pedestrians, streaming/LOD, sky/weather/post, other systems, shadow
// renders, scene+post render, JS heap (a drop = a GC ran), geometries/textures/programs added, draw
// calls; per-system parts of every frame over 40 ms; PerformanceObserver long tasks; WebGL upload
// bytes and compiles (by time). From outside the page, every 10 ms: the renderer main thread's and
// the GPU process's CPU run time and run-queue wait (/proc schedstat), the renderer's major faults,
// and the machine's CPU and memory pressure (PSI): a frame that waited on the run queue was
// descheduled by the machine, not slowed by the game.
//
// Output: <out>/freeze.json and <out>/freeze.txt: histogram of frame intervals, p50/p95/p99/max
// (all frames, and steady = away from teleports/vehicle entry/unsticks), the 10 worst frames with
// their phase breakdown and the outside-the-page evidence for each.
// By default draw calls are no-ops (as tools/perf_play.mjs): SwiftShader rasterisation on this
// shared CPU-only machine would bury the main-thread work. --draw renders for real.
//
// --alloc (a separate diagnostic run: the sampler perturbs the timings it would measure): V8's
// sampling heap profiler over the drive, counting short-lived objects too (collected by scavenges
// and major GCs), so the bytes are the allocation churn that drives GC pauses. Writes alloc.txt:
// MB allocated per second of driving by function (source-mapped through the served .map files),
// with the two callers above each site. --alloc promoted counts only objects that outlive the
// scavenges (the ones a major GC has to reclaim): the sites that grow the old generation.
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
if (!args.url && !args.analyze) {
  console.error('usage: node tools/perf_freeze.mjs --url http://127.0.0.1:PORT/ [--route city|west] [--secs 600] [--out dir]');
  process.exit(2);
}
let ROUTE = args.route === 'west' ? 'west' : 'city';
const SECS = +(args.secs || 600);
const W = +(args.w || 1280), H = +(args.h || 720);
const NODRAW = !args.draw;
const out = path.resolve(root, args.out || `.shots/freeze-${ROUTE}`);
if (!args.analyze) fs.mkdirSync(out, { recursive: true });
const T0 = Date.now();
const log = (...a) => console.log(`[freeze ${((Date.now() - T0) / 1000).toFixed(0).padStart(4)}s]`, ...a);
const sleep = (s) => new Promise((r) => setTimeout(r, s * 1000));
const epoch = () => performance.timeOrigin + performance.now();

// ------------------------------------------------------------------ outside-the-page sampler
const readNum = (f) => {
  try {
    return fs.readFileSync(f, 'utf8');
  } catch {
    return null;
  }
};
const schedstat = (pid, tid) => {
  const s = readNum(`/proc/${pid}/task/${tid}/schedstat`);
  if (!s) return null;
  const [run, wait] = s.split(' ').map(Number);
  return [run / 1e6, wait / 1e6]; // ms
};
const majflt = (pid) => {
  const s = readNum(`/proc/${pid}/stat`);
  if (!s) return 0;
  const f = s.slice(s.lastIndexOf(')') + 2).split(' ');
  return +f[9]; // field 12 (majflt), counted from the state field (3)
};
const psi = (kind) => {
  const s = readNum(`/proc/pressure/${kind}`);
  const m = s && /some .* total=(\d+)/.exec(s);
  return m ? +m[1] / 1000 : 0; // ms of stall (some task waiting) since boot
};
const children = (pid) => {
  const out = [];
  for (const d of fs.readdirSync('/proc')) {
    if (!/^\d+$/.test(d)) continue;
    const s = readNum(`/proc/${d}/stat`);
    if (!s) continue;
    const ppid = +s.slice(s.lastIndexOf(')') + 2).split(' ')[1];
    if (ppid === pid) out.push(+d);
  }
  return out;
};
const cmdline = (pid) => (readNum(`/proc/${pid}/cmdline`) || '').replace(/\0/g, ' ');
function findProcs(browserPid) {
  const all = [];
  const walk = (p) => {
    for (const c of children(p)) {
      all.push(c);
      walk(c);
    }
  };
  walk(browserPid);
  const renderers = all.filter((p) => / --type=renderer/.test(cmdline(p)));
  const gpu = all.find((p) => / --type=gpu-process/.test(cmdline(p)));
  return { renderers, gpu };
}
const tids = (pid) => {
  try {
    return fs.readdirSync(`/proc/${pid}/task`).map(Number);
  } catch {
    return [];
  }
};

async function session() {
  // ------------------------------------------------------------------ browser
  const release = await acquireBrowserSlot({ label: `freeze ${ROUTE} ${path.basename(out)}` });
  const browser = await chromium.launch({
    args: [
      '--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist', '--disable-gpu-sandbox', '--enable-precise-memory-info',
      // --jsflags trace-gc,trace-gc-nvp: V8 flags for the page (read their output with DEBUG=pw:browser)
      ...(args.jsflags ? [`--js-flags=${String(args.jsflags).split(',').map((f) => '--' + f).join(' ')}`] : []),
    ],
  });
  const page = await browser.newPage({ viewport: { width: W, height: H }, deviceScaleFactor: 1 });
  const pageErrors = [];
  const consoleErrors = [];
  page.on('pageerror', (e) => pageErrors.push(String(e.stack || e).slice(0, 1500)));
  page.on('crash', () => pageErrors.push('PAGE CRASHED'));
  page.on('console', (m) => {
    if (m.type() === 'error') consoleErrors.push(m.text().slice(0, 400));
  });

  await page.addInitScript((NODRAW) => {
    // WebGL uploads and compiles by time (sparse: only frames that upload): [t, texMB, bufMB, links, ms]
    const G = (window.__freezeGL = { ev: [], tex: 0, buf: 0, link: 0, ms: 0 });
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
    const srcBytes = (s) => (s && typeof s === 'object' ? (s.width || s.videoWidth || 0) * (s.height || s.videoHeight || 0) * 4 || s.byteLength || 0 : 0);
    for (const proto of [WebGL2RenderingContext.prototype, WebGLRenderingContext.prototype]) {
      timed(proto, 'linkProgram', (a, ms) => { G.link++; G.ms += ms; });
      timed(proto, 'compileShader', (a, ms) => { G.ms += ms; });
      for (const n of ['getProgramParameter', 'getShaderParameter']) timed(proto, n, (a, ms) => { G.ms += ms; });
      for (const n of ['texImage2D', 'texImage3D', 'texSubImage2D', 'texSubImage3D']) timed(proto, n, (a, ms) => { const last = a[a.length - 1]; G.tex += last && typeof last === 'object' ? srcBytes(last) : 0; G.ms += ms; });
      timed(proto, 'bufferData', (a, ms) => { G.buf += typeof a[1] === 'number' ? 0 : a[1]?.byteLength || 0; G.ms += ms; });
      timed(proto, 'bufferSubData', (a, ms) => { G.buf += a[2]?.byteLength || 0; G.ms += ms; });
      if (NODRAW) for (const n of ['drawElements', 'drawArrays', 'drawElementsInstanced', 'drawArraysInstanced', 'drawRangeElements', 'blitFramebuffer']) if (proto[n]) proto[n] = function () {};
    }
    if (NODRAW) {
      for (const proto of [WebGL2RenderingContext.prototype, WebGLRenderingContext.prototype]) {
        const ge = proto.getExtension;
        proto.getExtension = function (name) {
          const ext = ge.call(this, name);
          if (ext && /multi_draw/i.test(name) && !ext.__freezePatched) {
            ext.__freezePatched = true;
            for (const k of ['multiDrawElementsWEBGL', 'multiDrawArraysWEBGL', 'multiDrawElementsInstancedWEBGL', 'multiDrawArraysInstancedWEBGL', 'multiDrawElementsInstancedBaseVertexBaseInstanceWEBGL']) if (ext[k]) ext[k] = function () {};
          }
          return ext;
        };
      }
    }
    let last = [0, 0, 0, 0];
    const flush = () => {
      if (G.tex !== last[0] || G.buf !== last[1] || G.link !== last[2]) {
        G.ev.push([performance.now(), +((G.tex - last[0]) / 1048576).toFixed(2), +((G.buf - last[1]) / 1048576).toFixed(2), G.link - last[2], +(G.ms - last[3]).toFixed(1)]);
        last = [G.tex, G.buf, G.link, G.ms];
      } else last[3] = G.ms;
      requestAnimationFrame(flush);
    };
    requestAnimationFrame(flush);
  }, NODRAW);

  const q = new URLSearchParams({ autostart: '1' });
  if (args.quality) q.set('quality', args.quality);
  const url = `${args.url}${args.url.includes('?') ? '&' : '?'}${q}`;
  log('loading', url, NODRAW ? '(draw calls are no-ops)' : '(real draws)');
  const tLoad = Date.now();
  await page.goto(url, { waitUntil: 'domcontentloaded', timeout: 180000 });
  await page.waitForFunction(() => window.__game && (window.__game.ready || window.__game.errors.length), null, { timeout: 400000, polling: 500 }).catch(() => {});
  const ready = await page.evaluate(() => ({ ready: !!window.__game?.ready, errors: window.__game?.errors || [] }));
  const loadMs = Date.now() - tLoad;
  // (with ?perfdbg=idlegc the load-end idle experiment's result rides along: perf/heapsettle.js)
  const heapSettle = await page.evaluate(() => {
    const p = window.__game?.ctx?.perf;
    return p?.heapSettle ? { ...p.heapSettle, ...(p.idleGc ? { idleGc: p.idleGc } : {}) } : null;
  }).catch(() => null);
  log(`ready=${ready.ready} in ${loadMs} ms; heap settle ${JSON.stringify(heapSettle)}`);
  if (!ready.ready) {
    fs.writeFileSync(path.join(out, 'freeze.json'), JSON.stringify({ url, loadMs, ready, pageErrors }, null, 1));
    await browser.close();
    release();
    process.exit(1);
  }

  const procs = findProcs(process.pid); // the browser is a child of this process
  const rssKB = (pid) => +(/VmRSS:\s+(\d+)/.exec(readNum(`/proc/${pid}/status`) || '') || [0, 0])[1];
  const rpid = procs.renderers.sort((a, b) => rssKB(b) - rssKB(a))[0]; // the game's renderer is the big one
  log(`renderer pid ${procs.renderers.join(',')} gpu pid ${procs.gpu}`);

  // ------------------------------------------------------------------ ring + driver
  await page.evaluate(() => {
    const G = window.__game, ctx = G.ctx, eng = ctx.engine;
    const ring = eng.enableRing();
    const D = (window.__freeze = { mode: 'idle', path: null, idx: 0, stuck: 0, resets: 0, done: false, ring });
    const keys = ctx.input.keys;
    const setKey = (code, on) => (on ? keys.add(code) : keys.delete(code));
    const releaseAll = () => ['KeyW', 'KeyA', 'KeyS', 'KeyD', 'ShiftLeft', 'Space'].forEach((k) => keys.delete(k));
    const wrap = (a) => Math.atan2(Math.sin(a), Math.cos(a));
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
    eng.add({
      name: 'freezeDriver',
      fixedUpdate(dt) {
        if (D.mode !== 'drive' || !D.path) return;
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
        const far = look(x, z, 32);
        const turn = Math.abs(wrap(Math.atan2(-(far.x - x), -(far.z - z)) - car.yaw));
        const target = turn > 0.9 ? 6 : turn > 0.45 ? 9 : turn > 0.2 ? 13 : 19;
        setKey('KeyA', err > 0.05);
        setKey('KeyD', err < -0.05);
        setKey('KeyW', sp < target);
        setKey('KeyS', sp > target + 2.5 && sp > 3);
        if (!D.anchor || Math.hypot(x - D.anchor.x, z - D.anchor.z) > 2) {
          D.anchor = { x, z };
          D.stuck = 0;
        } else D.stuck += dt;
        if (D.stuck > 5) {
          // wedged on traffic or a wall: respawn the car further along the route (a transition, marked)
          D.stuck = 0;
          D.resets++;
          const j = Math.min(D.path.length - 1, D.idx + 1);
          const a = D.path[j], b = D.path[Math.min(D.path.length - 1, j + 1)];
          const h = Math.atan2(-(b.x - a.x), -(b.z - a.z));
          ring.mark('unstick');
          ctx.vehicles.spawnPlayerVehicle({ x: a.x, z: a.z, heading: isFinite(h) ? h : car.yaw, model: car.type });
          D.idx = j;
          D.anchor = null;
        }
      },
    }, 29);
    // road-graph A* through the given waypoints
    D.route = (pts) => {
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
          if (d < bd && byId.get(n.id).adj.length) {
            bd = d;
            best = n;
          }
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
    D.drive = (pts) => Object.assign(D, { path: pts, idx: 0, done: false, stuck: 0, anchor: null, mode: 'drive' });
    D.stop = () => {
      D.mode = 'idle';
      releaseAll();
    };
    D.where = () => {
      const v = ctx.vehicles?.current, p = ctx.player?.position;
      return { x: Math.round(v ? v.x : p.x), z: Math.round(v ? v.z : p.z), speed: v ? +Math.abs(v.speed || 0).toFixed(1) : 0 };
    };
  });

  const WAYPOINTS = {
    city: [
      { x: -720, z: 40 }, { x: -1200, z: 40 }, { x: -1200, z: -560 }, { x: -600, z: -600 },
      { x: -215, z: -362 }, { x: 100, z: -336 }, { x: 300, z: -335 }, { x: 472, z: -411 }, { x: 640, z: -360 },
    ],
    west: [
      { x: -2953, z: -706 }, { x: -2700, z: -900 }, { x: -2350, z: -1150 }, { x: -2050, z: -1350 }, { x: -1870, z: -1560 }, { x: -1810, z: -1620 },
    ],
  };
  const route = await page.evaluate((pts) => window.__freeze.route(pts), WAYPOINTS[ROUTE]);
  const routeM = route.reduce((s, p, i) => s + (i ? Math.hypot(p.x - route[i - 1].x, p.z - route[i - 1].z) : 0), 0);
  log(`route ${ROUTE}: ${route.length} pts, ${routeM.toFixed(0)} m`);
  if (args.progcount) await page.evaluate(installProgCount);

  // ------------------------------------------------------------------ sampling loop
  const S = { t: [], rRun: [], rWait: [], rMaj: [], gRun: [], gWait: [], cpu: [], mem: [] };
  let gTids = tids(procs.gpu), gTidsAt = Date.now();
  const sampleOnce = () => {
    const r = schedstat(rpid, rpid);
    if (Date.now() - gTidsAt > 5000) {
      gTids = tids(procs.gpu);
      gTidsAt = Date.now();
    }
    let gr = 0, gw = 0;
    for (const t of gTids) {
      const s = schedstat(procs.gpu, t);
      if (s) {
        gr += s[0];
        gw += s[1];
      }
    }
    S.t.push(epoch());
    S.rRun.push(r ? r[0] : NaN);
    S.rWait.push(r ? r[1] : NaN);
    S.rMaj.push(majflt(rpid));
    S.gRun.push(gr);
    S.gWait.push(gw);
    S.cpu.push(psi('cpu'));
    S.mem.push(psi('memory'));
  };
  const sampler = setInterval(sampleOnce, 10);

  const pageOrigin = await page.evaluate(() => performance.timeOrigin);
  const rows = [], slow = [], longtasks = [], marks = [], glEv = [], where = [];
  let fields = null;
  async function drain() {
    const d = await page.evaluate(() => {
      const D = window.__freeze, G = window.__freezeGL;
      const r = D.ring.drain();
      return { ...r, gl: G.ev.splice(0), where: { t: performance.now(), ...D.where() }, done: D.done, resets: D.resets };
    });
    fields = d.fields;
    rows.push(...d.rows);
    slow.push(...d.slow);
    longtasks.push(...d.longtasks);
    marks.push(...d.marks);
    glEv.push(...d.gl);
    where.push(d.where);
    return d;
  }

  await sleep(3);
  await drain(); // discard boot frames
  rows.length = slow.length = longtasks.length = marks.length = glEv.length = 0;
  // stand next to a parked car at the start and enter it the normal way
  await page.evaluate((pts) => {
    const G = window.__game, ctx = G.ctx, D = window.__freeze;
    const a = pts[0], b = pts[Math.min(3, pts.length - 1)];
    const h = Math.atan2(-(b.x - a.x), -(b.z - a.z));
    D.ring.mark('teleport');
    G.teleport(a.x + 3, a.z, h);
    ctx.vehicles.spawnParked({ x: a.x, z: a.z, heading: h, model: 'sedan' });
    ctx.vehicles.enterNearest();
    D.ring.mark('enter');
  }, route);
  for (let i = 0; i < 20; i++) {
    await sleep(0.5);
    if (await page.evaluate(() => !!window.__game.ctx.vehicles.current)) break;
  }
  await page.evaluate((p) => {
    window.__freeze.ring.mark('drive');
    window.__freeze.drive(p);
  }, route);
  let cdp = null;
  if (args.alloc) {
    cdp = await page.context().newCDPSession(page);
    await cdp.send('HeapProfiler.enable');
    await cdp.send('HeapProfiler.startSampling', { samplingInterval: 16384, includeObjectsCollectedByMajorGC: true, includeObjectsCollectedByMinorGC: args.alloc !== 'promoted' });
  }
  const tDrive = Date.now();
  let leg = 0, resets = 0;
  while ((Date.now() - tDrive) / 1000 < SECS) {
    await sleep(5);
    const d = await drain();
    resets = d.resets;
    if (d.done) {
      leg++;
      await page.evaluate((p) => {
        window.__freeze.ring.mark('turnaround');
        window.__freeze.drive(p);
      }, leg % 2 ? route.slice().reverse() : route);
    }
  }
  let alloc = null;
  if (cdp) {
    const { profile } = await cdp.send('HeapProfiler.getSamplingProfile');
    await cdp.send('HeapProfiler.stopSampling');
    alloc = { profile, secs: (Date.now() - tDrive) / 1000 };
  }
  const prog = args.progcount ? await page.evaluate(readProgCount).catch((e) => ({ error: String(e) })) : null;
  await page.evaluate(() => window.__freeze.stop());
  await drain();
  clearInterval(sampler);
  const gameErrors = await page.evaluate(() => (window.__game.errors || []).slice(0, 20));
  const gcPace = await page.evaluate(() => window.__game.ctx.perf?.gcPace || null).catch(() => null);
  if (gcPace) log(`gc pacer (perf/gcpace.js): ${JSON.stringify(gcPace)}`);
  const adaptiveLog = await page.evaluate(() => window.__game.ctx.perf?.adaptive?.stats?.log || []).catch(() => []);
  await browser.close();
  release();

  if (alloc) await writeAlloc(alloc, url);
  if (prog) await writeProgCount(prog, url);
  return { fields, rows, slow, longtasks, marks, glEv, where, S, pageOrigin, url, routeM, loadMs, heapSettle, resets, leg, pageErrors, consoleErrors, gameErrors, adaptiveLog };
}

/**
 * --progcount (diagnostic run): how often materials go back through three's program resolution
 * (WebGLRenderer getProgram -> WebGLPrograms.getParameters, a ~100-field object and a cache-key string
 * per call) while driving, and what changed in the renderer's per-material state between two
 * resolutions of the same material: material.version (needsUpdate), the lights state version, the
 * instancing / batching / instance-colour / skinning flags, the env map, fog, tone mapping, colour space,
 * clipping. Counted through customProgramCacheKey, which getParameters calls once per resolution.
 * Also: programs created while driving, and uniform values replaced by a new object between frames.
 */
function installProgCount() {
  const G = window.__game, eng = G.ctx.engine, r = eng.renderer, scene = eng.scene;
  const P = (window.__prog = { n: 0, byMat: new Map(), f0: eng.frame, progs0: r.info.programs ? r.info.programs.length : -1, uni: new Map(), wrapped: 0 });
  const NAMES = ['mver', 'lsv', 'inst', 'instColor', 'batch', 'batchColor', 'skin', 'env', 'fog', 'vAlpha', 'vTan', 'tone', 'cs', 'clip', 'morphN', 'prog'];
  const note = (m) => {
    const mp = r.properties.get(m);
    let e = P.byMat.get(m);
    if (!e) P.byMat.set(m, (e = { key: `${m.type}:${m.name || ''}`, n: 0, prev: null, diffs: {}, rt: {}, stack: null }));
    e.n++;
    P.n++;
    const snap = [m.version, mp.lightsStateVersion, mp.instancing, mp.instancingColor, mp.batching, mp.batchingColor, mp.skinning, mp.envMap, mp.fog, mp.vertexAlphas, mp.vertexTangents, mp.toneMapping, mp.outputColorSpace, mp.numClippingPlanes, mp.morphTargetsCount, mp.currentProgram];
    if (e.prev) for (let i = 0; i < snap.length; i++) if (e.prev[i] !== snap[i]) e.diffs[NAMES[i]] = (e.diffs[NAMES[i]] || 0) + 1;
    e.prev = snap;
    const t = r.getRenderTarget();
    const rk = t ? `${t.texture && t.texture.name ? t.texture.name : 'rt'} ${t.width}x${t.height}` : 'screen';
    e.rt[rk] = (e.rt[rk] || 0) + 1;
    if (e.n === 20) e.stack = new Error().stack;
  };
  const MARK = Symbol('progcount');
  const wrapOn = (obj) => {
    if (!Object.prototype.hasOwnProperty.call(obj, 'customProgramCacheKey')) return;
    const f = obj.customProgramCacheKey;
    if (typeof f !== 'function' || f[MARK]) return;
    const w = function () {
      note(this);
      return f.call(this);
    };
    w[MARK] = true;
    obj.customProgramCacheKey = w;
    P.wrapped++;
  };
  const seen = new WeakSet();
  const wrapMat = (m) => {
    if (!m || seen.has(m)) return;
    seen.add(m);
    for (let o = m; o && o !== Object.prototype; o = Object.getPrototypeOf(o)) wrapOn(o);
  };
  const scan = () => {
    scene.traverse((o) => {
      if (Array.isArray(o.material)) o.material.forEach(wrapMat);
      else wrapMat(o.material);
      wrapMat(o.customDepthMaterial);
      wrapMat(o.customDistanceMaterial);
    });
    wrapMat(scene.overrideMaterial);
  };
  scan();
  P.scanTimer = setInterval(scan, 3000);
  // uniform values replaced by a new object between two looks one second apart (materials rendered since)
  const lastVal = new WeakMap();
  P.uniTimer = setInterval(() => {
    for (const [m, e] of P.byMat) {
      const u = r.properties.get(m).uniforms;
      if (!u) continue;
      let lv = lastVal.get(m);
      if (!lv) lastVal.set(m, (lv = {}));
      for (const k in u) {
        const v = u[k] && u[k].value;
        if (v === null || typeof v !== 'object') continue;
        if (lv[k] !== undefined && lv[k] !== v) {
          const key = `${e.key} ${k}`;
          P.uni.set(key, (P.uni.get(key) || 0) + 1);
        }
        lv[k] = v;
      }
    }
  }, 1000);
}
function readProgCount() {
  const P = window.__prog, eng = window.__game.ctx.engine, r = eng.renderer;
  clearInterval(P.scanTimer);
  clearInterval(P.uniTimer);
  const frames = eng.frame - P.f0;
  const mats = [...P.byMat.values()].sort((a, b) => b.n - a.n).slice(0, 30).map((e) => ({ key: e.key, n: e.n, diffs: e.diffs, rt: e.rt, stack: e.stack }));
  const byKey = {};
  for (const e of P.byMat.values()) byKey[e.key] = (byKey[e.key] || 0) + e.n;
  return { n: P.n, frames, materials: P.byMat.size, wrapped: P.wrapped, progs0: P.progs0, progs1: r.info.programs ? r.info.programs.length : -1, mats, byKey, uni: [...P.uni].sort((a, b) => b[1] - a[1]).slice(0, 30) };
}
async function writeProgCount(p, base) {
  const { SourceMapConsumer } = require('source-map-js');
  const maps = new Map();
  const mapLine = async (line) => {
    const m = /(https?:\/\/[^\s)]+?\.js):(\d+):(\d+)/.exec(line);
    if (!m) return line.trim();
    if (!maps.has(m[1])) {
      maps.set(m[1], null);
      try {
        const res = await fetch(m[1] + '.map');
        if (res.ok) maps.set(m[1], new SourceMapConsumer(await res.json()));
      } catch {
        /* minified */
      }
    }
    const c = maps.get(m[1]);
    const o = c && c.originalPositionFor({ line: +m[2], column: +m[3] - 1 });
    const fn = (/at (\S+) \(/.exec(line) || [])[1] || '';
    return o && o.source ? `${(o.name || fn)} ${o.source.replace(/^.*?(node_modules\/|src\/)/, '$1')}:${o.line}` : line.trim();
  };
  if (p.error) {
    fs.writeFileSync(path.join(out, 'prog.txt'), `progcount failed: ${p.error}\n`);
    return;
  }
  const L = [
    `program resolutions while driving (${base}): ${p.n} in ${p.frames} frames = ${(p.n / Math.max(1, p.frames)).toFixed(1)} per frame; ${p.materials} materials resolved; ${p.wrapped} customProgramCacheKey hooks; programs ${p.progs0} -> ${p.progs1}`,
    'by material type:name (calls):',
    ...Object.entries(p.byKey).sort((a, b) => b[1] - a[1]).slice(0, 25).map(([k, n]) => `  ${String(n).padStart(7)}  ${(n / Math.max(1, p.frames)).toFixed(2).padStart(6)}/frame  ${k}`),
    'top materials: calls, what changed between two resolutions of it (count), render target (count), call stack at its 20th resolution:',
  ];
  for (const m of p.mats) {
    L.push(`  ${String(m.n).padStart(7)}  ${m.key}  changed ${JSON.stringify(m.diffs)}  rt ${JSON.stringify(m.rt)}`);
    if (m.stack) {
      const lines = m.stack.split('\n').slice(3, 13);
      const mapped = [];
      for (const l of lines) mapped.push(await mapLine(l));
      L.push(`      at ${mapped.join(' < ')}`);
    }
  }
  L.push('uniform values replaced by a new object between looks 1 s apart (material uniform: times):');
  for (const [k, n] of p.uni) L.push(`  ${String(n).padStart(5)}  ${k}`);
  fs.writeFileSync(path.join(out, 'prog.txt'), L.join('\n') + '\n');
  console.log(L.slice(0, 40).join('\n'));
}

/** --alloc: allocation churn by source function (self bytes, MB per second of driving). */
async function writeAlloc({ profile, secs }, base) {
  const { SourceMapConsumer } = require('source-map-js');
  const maps = new Map();
  const mapFor = async (u) => {
    if (!u || !u.startsWith('http')) return null;
    if (!maps.has(u)) {
      maps.set(u, null);
      try {
        const r = await fetch(u + '.map');
        if (r.ok) maps.set(u, new SourceMapConsumer(await r.json()));
      } catch {
        /* no map: minified names */
      }
    }
    return maps.get(u);
  };
  const names = new Map();
  const name = async (cf) => {
    const k = `${cf.functionName}|${cf.url}|${cf.lineNumber}|${cf.columnNumber}`;
    if (names.has(k)) return names.get(k);
    let fn = cf.functionName || '(anon)', where = cf.url ? cf.url.split('/').pop() + ':' + (cf.lineNumber + 1) : '(native)';
    const c = await mapFor(cf.url);
    if (c) {
      const o = c.originalPositionFor({ line: cf.lineNumber + 1, column: Math.max(0, cf.columnNumber) });
      if (o && o.source) {
        where = o.source.replace(/^.*?(node_modules\/|src\/)/, '$1') + ':' + o.line;
        if (o.name && fn.length <= 2) fn = o.name;
      }
    }
    const v = `${fn} ${where}`;
    names.set(k, v);
    return v;
  };
  const self = new Map();
  const walk = async (n, chain) => {
    const me = await name(n.callFrame);
    const ch = [me, ...chain].slice(0, 3);
    if (n.selfSize) {
      const e = self.get(me) || { bytes: 0, callers: new Map() };
      e.bytes += n.selfSize;
      const ck = ch.slice(1).join(' < ');
      e.callers.set(ck, (e.callers.get(ck) || 0) + n.selfSize);
      self.set(me, e);
    }
    for (const c of n.children || []) await walk(c, ch);
  };
  await walk(profile.head, []);
  const total = [...self.values()].reduce((a, e) => a + e.bytes, 0);
  const lines = [`allocation ${args.alloc === 'promoted' ? 'promoted to the old generation' : 'churn'} while driving (${secs.toFixed(0)} s, ${base}): ${(total / 1048576 / secs).toFixed(2)} MB/s sampled (${args.alloc === 'promoted' ? 'objects that outlived the scavenges' : 'short-lived objects included'})`];
  for (const [k, e] of [...self].sort((a, b) => b[1].bytes - a[1].bytes).slice(0, 45)) {
    const top = [...e.callers].sort((a, b) => b[1] - a[1])[0];
    lines.push(`  ${(e.bytes / 1048576 / secs).toFixed(3).padStart(7)} MB/s ${((e.bytes / total) * 100).toFixed(1).padStart(5)}%  ${k}${top && top[0] ? `   < ${top[0]}` : ''}`);
  }
  fs.writeFileSync(path.join(out, 'alloc.txt'), lines.join('\n') + '\n');
  console.log(lines.slice(0, 25).join('\n'));
}

// --analyze <dir>: redo the analysis of a saved run (frames.json) with this version of the tool
const D = args.analyze
  ? { pageErrors: [], consoleErrors: [], gameErrors: [], url: '(saved run)', routeM: 0, loadMs: 0, resets: 0, leg: 0, ...JSON.parse(fs.readFileSync(path.join(path.resolve(args.analyze), 'frames.json'), 'utf8')) }
  : await session();
if (args.analyze) {
  D.S = D.sampler;
  ROUTE = D.route || (D.where?.some?.((w) => w.x < -1900) ? 'west' : ROUTE);
}
const { fields, rows, slow, longtasks, marks, glEv, where, S, pageOrigin, url, routeM, loadMs, heapSettle = null, resets, leg, pageErrors, consoleErrors, gameErrors, adaptiveLog = [] } = D;
const outDir = args.analyze ? path.resolve(args.analyze) : out;

// ------------------------------------------------------------------ analysis
const fi = Object.fromEntries(fields.map((f, i) => [f, i]));
const toEpoch = (t) => pageOrigin + t;
const r1 = (v) => Math.round(v * 10) / 10;
const pct = (a, p) => {
  if (!a.length) return 0;
  const s = Float64Array.from(a).sort();
  return s[Math.min(s.length - 1, Math.floor((p / 100) * s.length))];
};
// sampler lookup: value of series at epoch time (linear between samples)
const at = (series, te) => {
  const T = S.t;
  let lo = 0, hi = T.length - 1;
  if (hi < 0) return NaN;
  if (te <= T[0]) return series[0];
  if (te >= T[hi]) return series[hi];
  while (hi - lo > 1) {
    const m = (lo + hi) >> 1;
    if (T[m] <= te) lo = m;
    else hi = m;
  }
  const f = (te - T[lo]) / (T[hi] - T[lo] || 1);
  return series[lo] + (series[hi] - series[lo]) * f;
};
const delta = (series, a, b) => r1(at(series, toEpoch(b)) - at(series, toEpoch(a)));
// transitions: teleport, vehicle entry, unsticks, turnarounds are kept out of the steady figures
const TRANS = marks.filter((m) => /teleport|enter|unstick/.test(m[1])).map((m) => m[0]);
const isSteady = (t) => !TRANS.some((m) => t >= m - 500 && t <= m + 3000);
const dts = rows.slice(1).map((r) => r[fi.dt]);
const steadyRows = rows.slice(1).filter((r) => isSteady(r[fi.t]));
const sdts = steadyRows.map((r) => r[fi.dt]);
const BUCKETS = [17, 20, 25, 33, 50, 67, 100, 150, Infinity];
const hist = (a) => {
  const h = BUCKETS.map(() => 0);
  for (const v of a) h[BUCKETS.findIndex((b) => v < b)]++;
  return Object.fromEntries(BUCKETS.map((b, i) => [`<${b === Infinity ? 'inf' : b}`, h[i]]));
};
const stats = (a) => ({ n: a.length, p50: r1(pct(a, 50)), p95: r1(pct(a, 95)), p99: r1(pct(a, 99)), max: r1(a.length ? Math.max(...a) : 0), over33: a.filter((v) => v > 33).length, over50: a.filter((v) => v > 50).length, over100: a.filter((v) => v > 100).length });

// A long frame interval dt_i = ts_i - ts_(i-1) is the work of the frame BEFORE it: callback i-1 started
// late_(i-1) after its vsync, ran tick_(i-1), then the main thread was idle or busy elsewhere (gap) until
// callback i. So each worst interval is attributed to frame i-1's phases, plus the gap.
const worst = rows
  .map((r, i) => [r, i])
  .slice(2)
  .sort((a, b) => b[0][fi.dt] - a[0][fi.dt])
  .slice(0, 10)
  .map(([r, i]) => {
    const p = rows[i - 1], pp = rows[i - 2];
    const t = r[fi.t];
    const winA = p[fi.t] - p[fi.late]; // vsync of the frame that ran long
    const winB = t; // this callback
    const sl = slow.find((s) => Math.abs(s.t - p[fi.t]) < 0.01);
    const lts = longtasks.filter((l) => l[0] < winB && l[0] + l[1] > winA - 1).map((l) => `${r1(l[0] - winA)}+${r1(l[1])}`);
    const gl = glEv.filter((g) => g[0] >= winA - 1 && g[0] <= winB + 1);
    const w = where.reduce((b, q) => (Math.abs(q.t - t) < Math.abs((b?.t ?? Infinity) - t) ? q : b), null);
    const near = marks.filter((m) => Math.abs(m[0] - t) < 3000).map((m) => `${m[1]}@${r1((m[0] - t) / 1000)}s`);
    return {
      at: r1((t - (rows[0]?.[fi.t] || 0)) / 1000),
      dt: r[fi.dt],
      late: p[fi.late],
      tick: p[fi.tick],
      gap: r1(t - (p[fi.t] + p[fi.tick])), // after the long frame's tick: idle until vsync, other tasks, descheduling
      steps: p[fi.steps],
      phases: Object.fromEntries(['physics', 'input', 'traffic', 'peds', 'stream', 'env', 'other', 'shadow', 'render'].map((k) => [k, p[fi[k]]])),
      heapMB: p[fi.heapMB],
      heapDeltaMB: r1(p[fi.heapMB] - pp[fi.heapMB]), // over the long frame (negative: a GC ran)
      heapAfterMB: r1(r[fi.heapMB] - p[fi.heapMB]),
      uploads: gl.length ? { texMB: r1(gl.reduce((s, g) => s + g[1], 0)), bufMB: r1(gl.reduce((s, g) => s + g[2], 0)), links: gl.reduce((s, g) => s + g[3], 0), glMs: r1(gl.reduce((s, g) => s + g[4], 0)) } : null,
      added: { geo: p[fi.geo], tex: p[fi.tex], prog: p[fi.prog] },
      calls: p[fi.calls],
      tris: p[fi.tris],
      longtasks: lts,
      parts: sl ? sl.parts : null,
      // outside the page over [vsync of the long frame, next callback]
      window: r1(winB - winA),
      rendererRun: delta(S.rRun, winA, winB),
      rendererRunQueueWait: delta(S.rWait, winA, winB),
      rendererMajFaults: delta(S.rMaj, winA, winB),
      gpuRun: delta(S.gRun, winA, winB),
      psiCpuSome: delta(S.cpu, winA, winB),
      psiMemSome: delta(S.mem, winA, winB),
      steady: isSteady(t),
      near,
      where: w ? { x: w.x, z: w.z, speed: w.speed } : null,
    };
  });

// the same outside-the-page decomposition for all steady frames over 50 ms, and a baseline over all frames
const over50 = steadyRows.filter((r) => r[fi.dt] > 50).map((r) => {
  const i = rows.indexOf(r);
  const p = rows[i - 1];
  const a = p[fi.t] - p[fi.late], b = r[fi.t];
  const ph = ['physics', 'input', 'traffic', 'peds', 'stream', 'env', 'other', 'shadow', 'render'].map((k) => [k, p[fi[k]]]).sort((x, y) => y[1] - x[1])[0];
  const sl = slow.find((s) => Math.abs(s.t - p[fi.t]) < 0.01);
  return { at: r1((r[fi.t] - rows[0][fi.t]) / 1000), dt: r[fi.dt], late: p[fi.late], tick: p[fi.tick], gap: r1(r[fi.t] - p[fi.t] - p[fi.tick]), top: ph[0] + ' ' + ph[1], part: sl?.parts?.[0]?.join(' ') || null, run: delta(S.rRun, a, b), wait: delta(S.rWait, a, b), heap: r1(p[fi.heapMB] - (rows[i - 2]?.[fi.heapMB] ?? p[fi.heapMB])) };
});
const totalWall = rows.length > 1 ? rows[rows.length - 1][fi.t] - rows[0][fi.t] : 0;
const machine = {
  rendererCpuShare: r1((100 * delta(S.rRun, rows[0][fi.t], rows[rows.length - 1][fi.t])) / totalWall),
  rendererRunQueueShare: r1((100 * delta(S.rWait, rows[0][fi.t], rows[rows.length - 1][fi.t])) / totalWall),
  psiCpuSomeShare: r1((100 * delta(S.cpu, rows[0][fi.t], rows[rows.length - 1][fi.t])) / totalWall),
  psiMemSomeShare: r1((100 * delta(S.mem, rows[0][fi.t], rows[rows.length - 1][fi.t])) / totalWall),
  samples: S.t.length,
  sampleGapMaxMs: r1(S.t.slice(1).reduce((m, t, i) => Math.max(m, t - S.t[i]), 0)),
};
// GPU-heavy frames: draw calls are stubbed here (no GPU time in the interval), so frames whose
// triangle count spikes far over the median are listed: on a real GPU these are the stall candidates
const medTris = pct(steadyRows.map((r) => r[fi.tris]), 50), medCalls = pct(steadyRows.map((r) => r[fi.calls]), 50);
const gpuHeavy = steadyRows
  .filter((r) => r[fi.tris] > medTris * 1.6)
  .sort((a, b) => b[fi.tris] - a[fi.tris])
  .slice(0, 10)
  .map((r) => ({ at: r1((r[fi.t] - (rows[0]?.[fi.t] || 0)) / 1000), tris: r[fi.tris], calls: r[fi.calls], shadow: r[fi.shadow], render: r[fi.render], tick: r[fi.tick], dt: r[fi.dt] }));
const gpuHeavyCount = steadyRows.filter((r) => r[fi.tris] > medTris * 1.6).length;
const phaseMeans = Object.fromEntries(['tick', 'physics', 'input', 'traffic', 'peds', 'stream', 'env', 'other', 'shadow', 'render', 'steps'].map((k) => [k, r1((steadyRows.reduce((s, r) => s + r[fi[k]], 0) / (steadyRows.length || 1)) * 100) / 100]));
// GC hints from the JS heap series while driving: growth between drops is allocation; a drop of
// 5-60 MB is a scavenge (the young generation grows to ~2 x 32 MB), a bigger one a major GC (with
// the tick of the frame it landed in)
const gc = (() => {
  const tDrive = marks.find((m) => m[1] === 'drive')?.[0] ?? rows[0]?.[fi.t] ?? 0;
  let grow = 0, scav = 0, t1 = tDrive;
  const majors = [];
  for (let i = 1; i < rows.length; i++) {
    if (rows[i][fi.t] < tDrive) continue;
    t1 = rows[i][fi.t];
    const dh = rows[i][fi.heapMB] - rows[i - 1][fi.heapMB];
    if (dh > 0) grow += dh;
    else if (dh < -60) majors.push({ at: r1((rows[i][fi.t] - (rows[0]?.[fi.t] || 0)) / 1000), MB: r1(-dh), tick: rows[i][fi.tick], next: rows[i + 1]?.[fi.dt] ?? 0 });
    else if (dh < -5) scav++;
  }
  const secs = Math.max(1, (t1 - tDrive) / 1000);
  const heaps = rows.filter((r) => r[fi.t] >= tDrive).map((r) => r[fi.heapMB]);
  return { allocMBs: r1(grow / secs), scavenges: scav, majors, heapMin: Math.round(Math.min(...heaps)), heapMax: Math.round(Math.max(...heaps)) };
})();
const report = {
  url, route: ROUTE, routeM: Math.round(routeM), secs: SECS, nodraw: NODRAW, loadMs, heapSettle, resets, legs: leg + 1,
  frames: { all: stats(dts), steady: stats(sdts) },
  tick: { all: stats(rows.map((r) => r[fi.tick])), steady: stats(steadyRows.map((r) => r[fi.tick])) },
  hist: { all: hist(dts), steady: hist(sdts) },
  phaseMeans, machine, worst, gpu: { medTris, medCalls, heavyCount: gpuHeavyCount, heavy: gpuHeavy }, over50, marks: marks.map((m) => [r1((m[0] - (rows[0]?.[fi.t] || 0)) / 1000), m[1]]),
  longtasks: { n: longtasks.length, over100: longtasks.filter((l) => l[1] > 100).length },
  gc, adaptiveLog,
  pageErrors, consoleErrors: consoleErrors.slice(0, 20), gameErrors,
};
fs.writeFileSync(path.join(outDir, 'freeze.json'), JSON.stringify(report, null, 1));
if (!args.analyze) fs.writeFileSync(path.join(out, 'frames.json'), JSON.stringify({ route: ROUTE, secs: SECS, fields, rows, slow, longtasks, marks, glEv, where, sampler: S, pageOrigin, url, routeM, loadMs, heapSettle, resets, leg, adaptiveLog }));

const L = [];
L.push(`freeze soak ${new Date().toISOString()}  ${url}  route ${ROUTE} (${report.routeM} m, ${report.legs} legs, ${resets} unsticks)  ${SECS} s  ${NODRAW ? 'nodraw' : 'draw'}`);
for (const k of ['all', 'steady']) {
  const f = report.frames[k];
  L.push(`frame ms ${k.padEnd(6)} n=${f.n}  p50 ${f.p50}  p95 ${f.p95}  p99 ${f.p99}  max ${f.max}   >33: ${f.over33}  >50: ${f.over50}  >100: ${f.over100}`);
}
L.push(`tick ms  steady  p50 ${report.tick.steady.p50}  p99 ${report.tick.steady.p99}  max ${report.tick.steady.max}`);
L.push(`histogram (steady): ${Object.entries(report.hist.steady).map(([k, v]) => `${k} ${v}`).join('  ')}`);
L.push(`phase means (steady, ms): ${Object.entries(phaseMeans).map(([k, v]) => `${k} ${v}`).join('  ')}`);
L.push(`machine: renderer main thread on CPU ${machine.rendererCpuShare}% of wall, waiting on the run queue ${machine.rendererRunQueueShare}%; PSI cpu some ${machine.psiCpuSomeShare}%, memory some ${machine.psiMemSomeShare}%; sampler max gap ${machine.sampleGapMaxMs} ms`);
L.push(`triangles per frame (all passes) median ${(medTris / 1e6).toFixed(2)} M, draw calls ${medCalls}; frames over 1.6x the median: ${gpuHeavyCount}${gpuHeavy.length ? ' (top: ' + gpuHeavy.slice(0, 5).map((g) => `${g.at}s ${(g.tris / 1e6).toFixed(2)}M/${g.calls}`).join(', ') + ')' : ''}`);
L.push(`long tasks: ${report.longtasks.n} (>100 ms: ${report.longtasks.over100}); errors: page ${pageErrors.length}, game ${gameErrors.length}`);
L.push(`GC (JS heap while driving): ~${gc.allocMBs} MB/s allocated, heap ${gc.heapMin}-${gc.heapMax} MB, ${gc.scavenges} scavenge-size drops, ${gc.majors.length} major (>60 MB)${gc.majors.length ? ': ' + gc.majors.map((m) => `${m.at}s -${m.MB} MB tick ${m.tick}`).join(', ') : ''}`);
L.push(`load ${loadMs} ms; heap settle at load end (perf/heapsettle.js): ${heapSettle ? JSON.stringify(heapSettle) : 'none'}`);
L.push(`adaptive resolution changes: ${adaptiveLog.length ? adaptiveLog.map((e) => JSON.stringify(e)).join(' ') : 'none'}`);
L.push('10 worst frame intervals, each with the frame that ran before it (phases ms) and the main thread / machine over the interval:');
for (const w of worst) {
  L.push(`  ${String(w.at).padStart(6)}s interval ${w.dt}: frame before it late ${w.late} tick ${w.tick} steps ${w.steps}, then gap ${w.gap} ${w.steady ? '' : '[transition] '}@(${w.where?.x},${w.where?.z}) ${w.where?.speed} m/s`);
  L.push(`          phases ${Object.entries(w.phases).filter(([, v]) => v >= 0.5).map(([k, v]) => `${k} ${v}`).join(' ')}  heap ${w.heapMB} MB (${w.heapDeltaMB >= 0 ? '+' : ''}${w.heapDeltaMB}, then ${w.heapAfterMB >= 0 ? '+' : ''}${w.heapAfterMB})  calls ${w.calls} tris ${(w.tris / 1e6).toFixed(2)}M  added ${JSON.stringify(w.added)}${w.uploads ? '  gl ' + JSON.stringify(w.uploads) : ''}`);
  L.push(`          renderer main thread: run ${w.rendererRun} ms, run-queue wait ${w.rendererRunQueueWait} ms, major faults ${w.rendererMajFaults}; gpu run ${w.gpuRun}; PSI cpu ${w.psiCpuSome} mem ${w.psiMemSome} (window ${w.window} ms)${w.longtasks.length ? '  longtasks ' + w.longtasks.join(' ') : ''}${w.near.length ? '  near ' + w.near.join(' ') : ''}`);
  if (w.parts) L.push(`          parts ${w.parts.map(([k, v]) => `${k} ${v}`).join(', ')}`);
}
L.push(`steady intervals over 50 ms (${over50.length}): at s / interval / frame-before tick / its top part / gap / renderer run-queue wait:`);
for (const o of over50.slice(0, 40)) L.push(`  ${String(o.at).padStart(6)}s ${o.dt} tick ${o.tick} [${o.part || o.top}] gap ${o.gap} wait ${o.wait}${o.heap < -2 ? ` heap ${o.heap}` : ''}`);
const txt = L.join('\n');
fs.writeFileSync(path.join(outDir, 'freeze.txt'), txt + '\n');
console.log(txt);
process.exit(0);
