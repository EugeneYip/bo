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
      const o = readRecord(path.join(slot, 'owner.json'));
      if (o) {
        if (!alive(o.pid, o.writtenMs)) out.push(i);
      } else if (ageMs(slot) > 30000) out.push(i); // never claimed (owner crashed before writing): reclaimable
      // else: owner file is being written; treat as taken
    }
  }
  return out;
}

/** Position of `ticket` among live waiting tickets, oldest first (dead waiters' tickets are removed). */
function queueRank(ticket) {
  const mine = path.basename(ticket);
  const live = [];
  for (const name of fs.readdirSync(QDIR).sort()) {
    if (name !== mine) {
      const file = path.join(QDIR, name);
      const rec = readRecord(file); // null while being written or just removed: judge by the name's pid
      if (!alive(rec?.pid ?? +name.split('-')[1], rec?.writtenMs)) {
        fs.rmSync(file, { force: true });
        continue;
      }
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

/** Parses a ticket or owner record and notes when it was written; null if missing or half-written. */
function readRecord(file) {
  try {
    const rec = JSON.parse(fs.readFileSync(file, 'utf8'));
    rec.writtenMs = fs.statSync(file).mtimeMs;
    return rec;
  } catch {
    return null;
  }
}

function ageMs(p) {
  try {
    return Date.now() - fs.statSync(p).mtimeMs;
  } catch {
    return Infinity;
  }
}

const BOOT_MS = (() => {
  try {
    return +/^btime\s+(\d+)/m.exec(fs.readFileSync('/proc/stat', 'utf8'))[1] * 1000;
  } catch {
    return 0; // not Linux: fall back to the pid check alone
  }
})();

/** Wall-clock start of process `pid` in ms (Linux; USER_HZ is 100), or 0 if unknown. */
function processStartMs(pid) {
  if (!BOOT_MS) return 0;
  try {
    const stat = fs.readFileSync(`/proc/${pid}/stat`, 'utf8');
    const ticks = +stat.slice(stat.lastIndexOf(')') + 2).split(' ')[19]; // field 22, starttime
    return Number.isFinite(ticks) ? BOOT_MS + ticks * 10 : 0;
  } catch {
    return 0;
  }
}

/**
 * Whether the process that wrote a record at `writtenMs` still runs. /tmp survives container
 * restarts and pids are reused, so a pid that answers is not proof: a process that started after
 * the record was written (1.5 s margin, since btime has 1 s resolution) cannot be its writer.
 */
function alive(pid, writtenMs) {
  if (!pid) return false;
  try {
    process.kill(pid, 0);
  } catch (e) {
    if (e.code !== 'EPERM') return false;
  }
  if (writtenMs) {
    const started = processStartMs(pid);
    if (started && started > writtenMs + 1500) return false;
  }
  return true;
}

/**
 * Removes `slot` if its owner is dead (or it was never claimed) and reports whether it is gone.
 * Two waiters can find the same dead slot at once: unguarded, one deleted the slot the other had
 * just re-taken (rmdir ENOTEMPTY crashed the tool, or two browsers shared one slot). A reclaim
 * lock (an atomic mkdir, dropped if older than 10 s) lets only one waiter check and delete.
 */
function reclaimIfStale(slot) {
  const lock = `${slot}.reclaim`;
  let lockIno;
  try {
    fs.mkdirSync(lock);
    lockIno = fs.statSync(lock).ino;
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
    const owner = readRecord(path.join(slot, 'owner.json'));
    if (!owner) {
      // Owner file not written yet (just taken) or corrupt: reclaim only if the dir is stale.
      const age = ageMs(slot);
      if (age === Infinity) return true; // released meanwhile
      if (age < 30000) return false;
    } else if (alive(owner.pid, owner.writtenMs)) return false;
    fs.rmSync(slot, { recursive: true, force: true });
    return true;
  } catch {
    return false;
  } finally {
    try {
      // Only drop our own lock: after a stall over 10 s another waiter may have replaced it.
      if (fs.statSync(lock).ino === lockIno) fs.rmdirSync(lock);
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
