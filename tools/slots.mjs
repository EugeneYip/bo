// Machine-wide limit on concurrent headless browsers.
//
// Every capture, test and profiling tool launches its own headless Chromium, which needs about
// 2.3 GB with SwiftShader. Many agents share one 16 GB machine with no swap, so unbounded launches
// crash it ("Target crashed" / OOM). acquireBrowserSlot() blocks until one of WFB_MAX_BROWSERS
// slots (default 3) is free AND MemAvailable is above WFB_MIN_FREE_MB (default 2600). A slot is
// an atomic mkdir under the OS temp dir, shared by every worktree. Slots held by dead processes
// are reclaimed automatically, and a slot is released on exit, SIGINT and SIGTERM.
//
//   import { acquireBrowserSlot } from './slots.mjs';
//   const release = await acquireBrowserSlot({ label: 'shot my-views' });
//   try { ...launch browser... } finally { release(); }
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const DIR = path.join(os.tmpdir(), 'wfb-browser-slots');
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

function memAvailableMB() {
  try {
    const m = /MemAvailable:\s+(\d+)\s+kB/.exec(fs.readFileSync('/proc/meminfo', 'utf8'));
    if (m) return +m[1] / 1024;
  } catch {
    /* not Linux */
  }
  return os.freemem() / 1048576;
}

function alive(pid) {
  if (!pid) return false;
  try {
    process.kill(pid, 0);
    return true;
  } catch (e) {
    return e.code === 'EPERM';
  }
}

function tryTake(i, label) {
  const slot = path.join(DIR, `slot${i}`);
  try {
    fs.mkdirSync(slot);
  } catch (e) {
    if (e.code !== 'EEXIST') throw e;
    let owner = null;
    try {
      owner = JSON.parse(fs.readFileSync(path.join(slot, 'owner.json'), 'utf8'));
    } catch {
      // Owner file not written yet (just taken) or corrupt: reclaim only if the dir is stale.
      const age = Date.now() - fs.statSync(slot).mtimeMs;
      if (age < 30000) return null;
    }
    if (owner && alive(owner.pid)) return null;
    fs.rmSync(slot, { recursive: true, force: true });
    return tryTake(i, label);
  }
  fs.writeFileSync(path.join(slot, 'owner.json'), JSON.stringify({ pid: process.pid, label, at: new Date().toISOString() }));
  return slot;
}

export async function acquireBrowserSlot({ label = path.basename(process.argv[1] || 'tool'), max, minFreeMB, timeoutMs = 45 * 60000 } = {}) {
  max = max ?? (+process.env.WFB_MAX_BROWSERS || 3);
  minFreeMB = minFreeMB ?? (+process.env.WFB_MIN_FREE_MB || 2600);
  if (process.env.WFB_NO_SLOTS) return () => {};
  fs.mkdirSync(DIR, { recursive: true });
  const t0 = Date.now();
  let told = false;
  for (;;) {
    if (memAvailableMB() >= minFreeMB) {
      for (let i = 0; i < max; i++) {
        const slot = tryTake(i, label);
        if (slot) {
          if (told) console.error(`[slots] got browser slot after ${((Date.now() - t0) / 1000).toFixed(0)} s`);
          let done = false;
          const release = () => {
            if (done) return;
            done = true;
            try {
              fs.rmSync(slot, { recursive: true, force: true });
            } catch {
              /* ignore */
            }
          };
          process.once('exit', release);
          for (const sig of ['SIGINT', 'SIGTERM']) process.once(sig, () => (release(), process.exit(130)));
          return release;
        }
      }
    }
    if (Date.now() - t0 > timeoutMs) {
      console.error('[slots] timed out waiting for a browser slot; continuing anyway');
      return () => {};
    }
    if (!told) {
      console.error(`[slots] waiting for a free headless-browser slot (max ${max}, need ${minFreeMB} MB available, have ${memAvailableMB().toFixed(0)} MB)`);
      told = true;
    }
    await sleep(3000 + Math.random() * 2000);
  }
}
