// [perf] Collect the loading's garbage behind the loading screen.
//
// Building the city leaves some 300-450 MB of dead JS objects in V8's old generation (staging arrays,
// plan records), interleaved with what stays alive. V8 only reclaims them at its first full
// mark-compact, which comes 40-90 s into play: its pause (compacting the fragmented pages) was the one
// long frame of a soak, 28 ms on an idle machine (tick 51 ms) and 100-175 ms on a busy one, while the
// later full collections of play cost 5-15 ms. A page cannot call the collector, so here, while the
// loading screen is still up, the old generation is filled to its limit with short-lived large arrays
// (large-object space counts toward it) until a sentinel object made at boot (old by then) is gone:
// the full collection has then run, the loading garbage with it, before the first frame of play.
// Bounded in MB and time; off with ?perfdbg=nosettle. Measured (SwiftShader, s9): the JS heap 0-40 s
// after ready is 0.90-0.94 GB with it and 1.11-1.17 GB without, for 0.8-1.1 s of load time. Caveat:
// arrays allocated while V8 is already marking survive that cycle (black allocation), so some of
// this garbage can remain for the first full GC of play; it is large-object space, freed without
// compaction.
// What the first long GC of play is (V8 GC trace, perf_freeze --jsflags trace-gc,trace-gc-nvp, s9): the
// memory reducer's watchdog, a reduce-memory full compaction (pause ~105 ms: evacuate 24, finish 24)
// started 100 s after the last mark-compact, i.e. ~100 s after this settle (or after loading's last
// collection without it). The load-end collection sees a very high allocation rate, so V8 sets the next
// limit at 4x the live heap (335 MB live -> 1371 MB); play grows the old generation ~0.8 MB/s and never
// reaches it, so no ordinary collection resets the watchdog. After that one the limit is 1.1x and the
// full collections of play are ordinary (14-34 ms). Page script cannot prevent it cheaply: reaching the
// limit needs ~1 GB of filler, ArrayBuffer pressure ~640 MB, and either burst sets the 4x limit again.
//
//   const probe = armHeapProbe()       at boot start (its sentinel must age into the old generation)
//   await settleHeap(probe)            at the end of loading; resolves { collected, ms, mb, steps, heapMB }

const OFF = typeof location !== 'undefined' && (new URLSearchParams(location.search).get('perfdbg') || '').split(',').includes('nosettle');
const CHUNK = 1 << 21; // elements per array: 8 MB with compressed pointers, so large-object space
const PER_STEP = 4; // arrays per step (then the page yields: concurrent marking runs meanwhile)

export function armHeapProbe() {
  if (OFF || typeof FinalizationRegistry === 'undefined') return null;
  // (a FinalizationRegistry, not a WeakRef: deref() during incremental marking would keep the target)
  const probe = { gone: false, target: { wfbHeapProbe: true } };
  probe.registry = new FinalizationRegistry(() => (probe.gone = true));
  probe.registry.register(probe.target, 0);
  return probe;
}

const yieldTask = () => new Promise((r) => setTimeout(r, 0));

/** @returns {Promise<{collected:boolean, ms:number, mb:number, steps:number}|null>} */
export async function settleHeap(probe, { maxMB = 768, maxMs = 3000 } = {}) {
  if (!probe) return null;
  probe.target = null;
  const t0 = performance.now();
  let mb = 0, steps = 0;
  // (a collection already under way or due may finish on its own: the first check comes after a yield)
  for (;;) {
    await yieldTask();
    if (probe.gone || mb >= maxMB || performance.now() - t0 >= maxMs) break;
    for (let i = 0; i < PER_STEP; i++) {
      const a = new Array(CHUNK); // holey: its backing store is written once, no per-element work
      a[CHUNK - 1] = steps;
      mb += 8;
    }
    steps++;
  }
  // the registry's callback runs in a task after the collection: give it a few
  for (let i = 0; i < 4 && !probe.gone; i++) await yieldTask();
  const heapMB = performance.memory ? Math.round(performance.memory.usedJSHeapSize / 1048576) : undefined;
  return { collected: probe.gone, ms: Math.round(performance.now() - t0), mb, steps, heapMB };
}

// Experiment (?perfdbg=idlegc[&idlegc=<s>], s9): does V8's memory reducer run its memory-reducing full GC
// while the page idles at the end of loading, before the first frame of play? A second probe made at
// boot (old generation by now, so only a full mark-compact frees it) is released after the settle and
// the main thread then only polls it, up to <s> seconds (default 30); ctx.perf.idleGc records when it
// went. Measurement only: play starts after it.
const IDLE = typeof location !== 'undefined' && (new URLSearchParams(location.search).get('perfdbg') || '').split(',').includes('idlegc');

/** The idle experiment's probe (null unless ?perfdbg=idlegc): arm at boot start, like armHeapProbe. */
export function armIdleProbe() {
  if (!IDLE || typeof FinalizationRegistry === 'undefined') return null;
  const probe = { gone: false, at: 0, target: { wfbIdleProbe: true } };
  probe.registry = new FinalizationRegistry(() => {
    probe.gone = true;
    probe.at = performance.now();
  });
  probe.registry.register(probe.target, 0);
  return probe;
}

/** Releases the probe and idles (100 ms polls) until a full collection frees it or `maxMs` pass. */
export async function idleUntilCollected(probe, maxMs = 30000) {
  if (!probe) return null;
  probe.target = null;
  const t0 = performance.now();
  let polls = 0;
  while (!probe.gone && performance.now() - t0 < maxMs) {
    await new Promise((r) => setTimeout(r, 100));
    polls++;
  }
  return { collected: probe.gone, ms: Math.round((probe.gone ? probe.at : performance.now()) - t0), polls, heapMB: performance.memory ? Math.round(performance.memory.usedJSHeapSize / 1048576) : undefined };
}
