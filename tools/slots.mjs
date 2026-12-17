// Machine-wide limit on concurrent headless browsers.
//
// Every capture, test and profiling tool launches its own headless Chromium. On the phase-2 map one
// grows to about 4.2 GB with SwiftShader (2.4 GB GPU process + 1.8 GB renderer). Many agents share
// one 16 GB machine with no swap, so a third concurrent browser gets OOM-killed ("Target crashed").
// acquireBrowserSlot() blocks until one of WFB_MAX_BROWSERS slots (default 2) is free AND
// MemAvailable is above WFB_MIN_FREE_MB (default 3300). A slot is
// an atomic mkdir under the OS temp dir, shared by every worktree. Slots held by dead processes
// are reclaimed automatically, and a slot is released on exit, SIGINT and SIGTERM.
//
//   import { acquireBrowserSlot } from './slots.mjs';
//   const release = await acquireBrowserSlot({ label: 'shot my-views' });
//   try { ...launch browser... } finally { release(); }
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const DIR = process.env.WFB_SLOTS_DIR || path.join(os.tmpdir(), 'wfb-browser-slots'); // override only for tests
const QDIR = path.join(DIR, 'queue');
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

/** Indices of slots that are free now (missing, or held by a dead process). */
function freeSlots(max) {
  const out = [];
  for (let i = 0; i < max; i++) {
    const slot = path.join(DIR, `slot${i}`);
    if (!fs.existsSync(slot)) out.push(i);
    else {
      try {
        const o = JSON.parse(fs.readFileSync(path.join(slot, 'owner.json'), 'utf8'));
        if (!alive(o.pid)) out.push(i);
      } catch {
        /* being written: treat as taken */
      }
    }
  }
  return out;
}

/** Position of `ticket` among live waiting tickets, oldest first (dead waiters' tickets are removed). */
function queueRank(ticket) {
  const mine = path.basename(ticket);
  const live = [];
  for (const name of fs.readdirSync(QDIR).sort()) {
    const pid = +name.split('-')[1];
    if (name !== mine && !alive(pid)) {
      fs.rmSync(path.join(QDIR, name), { force: true });
      continue;
    }
    live.push(name);
  }
  const r = live.indexOf(mine);
  return r < 0 ? 0 : r;
}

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

/**
 * Removes `slot` if its owner is dead (or it was never claimed) and reports whether it is gone.
 * Two waiters can find the same dead slot at once: unguarded, one deleted the slot the other had
 * just re-taken (rmdir ENOTEMPTY crashed the tool, or two browsers shared one slot). A reclaim
 * lock (an atomic mkdir, dropped if older than 10 s) lets only one waiter check and delete.
 */
function reclaimIfStale(slot) {
  const lock = `${slot}.reclaim`;
  try {
    fs.mkdirSync(lock);
  } catch (e) {
    if (e.code !== 'EEXIST') return false;
    try {
      if (Date.now() - fs.statSync(lock).mtimeMs > 10000) fs.rmSync(lock, { recursive: true, force: true });
    } catch {
      /* another waiter removed it */
    }
    return false;
  }
  try {
    let owner = null;
    try {
      owner = JSON.parse(fs.readFileSync(path.join(slot, 'owner.json'), 'utf8'));
    } catch {
      // Owner file not written yet (just taken) or corrupt: reclaim only if the dir is stale.
      let age;
      try {
        age = Date.now() - fs.statSync(slot).mtimeMs;
      } catch {
        return true; // released meanwhile
      }
      if (age < 30000) return false;
    }
    if (owner && alive(owner.pid)) return false;
    fs.rmSync(slot, { recursive: true, force: true });
    return true;
  } catch {
    return false;
  } finally {
    try {
      fs.rmdirSync(lock);
    } catch {
      /* ignore */
    }
  }
}

function tryTake(i, label) {
  const slot = path.join(DIR, `slot${i}`);
  try {
    fs.mkdirSync(slot);
  } catch (e) {
    if (e.code !== 'EEXIST') throw e;
    if (!reclaimIfStale(slot)) return null;
    try {
      fs.mkdirSync(slot);
    } catch {
      return null; // another waiter took it first; try again on the next poll
    }
  }
  fs.writeFileSync(path.join(slot, 'owner.json'), JSON.stringify({ pid: process.pid, label, at: new Date().toISOString() }));
  return slot;
}

export async function acquireBrowserSlot({ label = path.basename(process.argv[1] || 'tool'), max, minFreeMB, timeoutMs = Infinity } = {}) {
  max = max ?? (+process.env.WFB_MAX_BROWSERS || 2);
  minFreeMB = minFreeMB ?? (+process.env.WFB_MIN_FREE_MB || 3300);
  if (process.env.WFB_NO_SLOTS) return () => {};
  fs.mkdirSync(QDIR, { recursive: true });
  const t0 = Date.now();
  // First-come, first-served: every waiter holds a ticket named by its arrival time; only the
  // oldest live tickets (as many as there are free slots) may take a slot, so long waiters are
  // never starved by newcomers that happen to poll at the right moment.
  const ticket = path.join(QDIR, `${String(t0).padStart(14, '0')}-${process.pid}-${Math.random().toString(36).slice(2, 6)}`);
  fs.writeFileSync(ticket, JSON.stringify({ pid: process.pid, label }));
  const dropTicket = () => fs.rmSync(ticket, { force: true });
  process.once('exit', dropTicket);
  let told = false;
  for (;;) {
    const free = freeSlots(max);
    const rank = queueRank(ticket);
    if (rank < free.length && memAvailableMB() >= minFreeMB) {
      for (const i of free) {
        const slot = tryTake(i, label);
        if (slot) {
          dropTicket();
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
      // Never fall through and launch anyway: a third phase-2 browser (about 4 GB each) is what
      // gets chrome processes OOM-killed in this container. Give up loudly instead.
      dropTicket();
      throw new Error(`[slots] no browser slot after ${((Date.now() - t0) / 60000).toFixed(0)} min; not launching a browser`);
    }
    if (!told) {
      console.error(`[slots] waiting for a free headless-browser slot (max ${max}, need ${minFreeMB} MB available, have ${memAvailableMB().toFixed(0)} MB)`);
      told = true;
    }
    await sleep(3000 + Math.random() * 2000);
  }
}
