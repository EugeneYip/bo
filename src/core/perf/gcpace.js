// [perf] Keep V8's memory-reducer watchdog collection out of play (experiment: ?perfdbg=gcpace).
//
// The one long freeze of a soak (70-150 ms) is V8's memory-reducer watchdog: a memory-reducing full
// compaction it starts when 100 s pass without a full collection (perf/heapsettle.js header). After
// loading, V8 sets the next collection limit at 4x the live heap, so play (~0.8 MB/s into the old
// generation) never reaches it and the watchdog fires ~100 s after the load-end collection. After one
// full collection in play the limit is ~1.1x and ordinary ones (13-20 ms) follow every 20-40 s, which
// keeps the watchdog from ever firing again.
// This pacer provokes that first ordinary full collection itself, before the watchdog's 100 s: when no
// full collection has been seen for `gapS` s, it holds a few large ArrayBuffers (never written: no
// pages are touched) so V8's external-memory accounting starts an ordinary incremental collection
// (64 MB over its baseline in a node test), and drops them as soon as one has run, or at 128 MB (held
// buffers keep that pressure up: past the first collection they would start more). Full collections are detected with canaries: an object held
// for HOLD_MS (promoted by play's scavenges meanwhile), then left to a FinalizationRegistry, so only a
// full mark-compact can free it.
//
// Result (s9, fin8 west soak, headless shell 1243): NEGATIVE. In the browser 128 MB of held buffers
// started no collection (failed at 55 s and 85 s; the third attempt met a natural one), and the
// watchdog still fired at 138 s (99 ms). Kept behind the flag only as a record; not for production.
//
//   createGcPacer(ctx)   -> the system (engine.add) or null; stats on .stats

const ON = typeof location !== 'undefined' && (new URLSearchParams(location.search).get('perfdbg') || '').split(',').includes('gcpace');
const HOLD_MS = 5000; // a canary is held this long before it is released (old generation by then)
const EVERY_MS = 4000; // a new canary this often (so some released canary is always waiting)

export function createGcPacer(ctx, { gapS = 55, chunkMB = 16, maxMB = 128, backoffS = 30 } = {}) {
  if (!ON || typeof FinalizationRegistry === 'undefined') return null;
  const now = () => performance.now();
  const stats = { majors: 0, provoked: 0, failed: 0, log: [] };
  let lastMajor = now(); // (the load-end heap settle has just collected)
  const reg = new FinalizationRegistry(() => {
    lastMajor = now();
    stats.majors++;
  });
  const held = []; // [{ t, o }] canaries still held strongly
  let lastCanary = -Infinity;
  let hold = null; // ArrayBuffers held while provoking
  let provokeT = 0, provokeMB = 0, pauseUntil = 0;
  const t0 = now();
  const sec = (t) => Math.round((t - t0) / 100) / 10;
  return {
    name: 'perf.gcPace',
    stats,
    update() {
      const t = now();
      if (t - lastCanary >= EVERY_MS) {
        lastCanary = t;
        const o = { wfbGcCanary: t };
        reg.register(o, 0);
        held.push({ t, o });
      }
      while (held.length && t - held[0].t >= HOLD_MS) held.shift(); // released: only a full GC frees it now
      if (hold) {
        if (lastMajor > provokeT) {
          stats.provoked++;
          stats.log.push({ at: sec(provokeT), mb: provokeMB, ms: Math.round(lastMajor - provokeT) });
          hold = null;
        } else if (provokeMB < maxMB) {
          hold.push(new ArrayBuffer(chunkMB * 1048576));
          provokeMB += chunkMB;
        } else {
          stats.failed++;
          stats.log.push({ at: sec(provokeT), mb: provokeMB, failed: true });
          hold = null;
          pauseUntil = t + backoffS * 1000;
        }
        return;
      }
      if (t >= pauseUntil && t - lastMajor > gapS * 1000) {
        hold = [];
        provokeT = t;
        provokeMB = 0;
      }
    },
  };
}
