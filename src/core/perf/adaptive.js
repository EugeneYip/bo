// Adaptive performance: dynamic resolution driven by measured frame time, plus a learned tier
// step-down for the next load when even the lowest resolution cannot hold the frame rate.
//
// Rules
//   * Only runs while the graphics tier is automatic. An explicit choice (settings menu or
//     ?quality=, or a render scale below 100%) is never overridden and resets the dynamic scale;
//     ?noadapt disables it; capture / paused modes never adapt.
//   * Resolution levels 100% / 85% / 72% / 60% / 50% of the tier's pixel ratio. Step down after
//     ~2 s below ~50 fps (GPU-bound frames only: when the main thread is the bottleneck a smaller
//     framebuffer does not help); step up after ~10 s holding 60 fps. Frames come in whole vsync
//     periods, so a 15-20 ms main-thread tick shows up as 33 ms frames: the test is whether the
//     main thread alone misses the 60 Hz budget about as often as frames come out slow, not the
//     mean-to-mean ratio (that misread CPU-bound sessions as GPU-bound, and every needless step
//     cost a 100-250 ms render-target reallocation stall). A step up that fails within
//     8 s locks that level out for a minute (no oscillation). At least 2.5 s between changes:
//     every change reallocates the post-processing targets.
//   * Still too slow at 50% for ~8 s: remember one tier lower for this GPU (applied on the next
//     load, where nothing has to be rebuilt mid-game) and switch ambient occlusion off now. A
//     CPU-bound session (main thread is the bottleneck) only remembers the lower tier (fewer
//     pedestrians / cars / props next time).

const LEVELS = [1, 0.85, 0.72, 0.6, 0.5];
const ORDER = ['low', 'medium', 'high', 'ultra'];

export function createAdaptive(ctx) {
  const eng = ctx.engine;
  const q = ctx.quality;
  const params = ctx.params || new URLSearchParams(location.search);
  const disabled = params.has('noadapt') || params.has('paused') || params.has('capture');
  const st = {
    level: 0,
    lastChange: 0,
    lastUp: -1e9,
    lockedLevel: -1, // levels <= this index are locked out until lockUntil
    lockUntil: 0,
    slow: 0,
    fast: 0,
    floorSlow: 0,
    framesAtChange: 0,
    nextEval: 0,
    started: 0,
    learned: false,
    aoOff: false,
    log: [],
  };

  // the player's own choices win: an explicit tier, or a render scale moved off 100% in settings
  const userChose = () => q.explicit || (ctx.ui?.settings?.values?.renderScale ?? 1) < 0.999;

  function active() {
    if (disabled || userChose()) return false;
    if (document.visibilityState !== 'visible') return false;
    if (eng.paused || ctx.ui?.modalOpen) return false;
    return true;
  }

  function setLevel(i, why) {
    i = Math.max(0, Math.min(LEVELS.length - 1, i));
    if (i === st.level) return;
    const now = performance.now();
    if (i < st.level) st.lastUp = now;
    else if (now - st.lastUp < 8000) {
      // the last step up could not be held: lock it out for a minute
      st.lockedLevel = i - 1;
      st.lockUntil = now + 60000;
    }
    st.level = i;
    st.lastChange = now;
    st.slow = st.fast = 0;
    st.framesAtChange = eng.frame;
    eng.setDynamicScale(LEVELS[i]);
    st.log.push({ t: Math.round(now), scale: LEVELS[i], why });
    if (st.log.length > 40) st.log.shift();
  }

  function learnLower(gpuBound) {
    if (st.learned) return;
    st.learned = true;
    const i = ORDER.indexOf(q.tier);
    if (i > 0) q.learn?.(ORDER[i - 1]);
    // GPU-bound at the lowest resolution: drop the most expensive full-screen pass right away
    if (gpuBound && !st.aoOff && ctx.post?.setEnabled && q.settings.ao) {
      st.aoOff = true;
      ctx.post.setEnabled('ao', false);
    }
    st.log.push({ t: Math.round(performance.now()), learned: i > 0 ? ORDER[i - 1] : q.tier, aoOff: st.aoOff });
  }

  const system = {
    name: 'adaptiveQuality',
    stats: st,
    levels: LEVELS,
    lateUpdate() {
      const now = performance.now();
      if (!active()) {
        st.started = 0;
        if (st.level && userChose()) system.reset();
        return;
      }
      if (!st.started) {
        st.started = now;
        st.nextEval = now + 4000; // let warm-up stragglers and streaming settle
        st.framesAtChange = eng.frame;
      }
      if (now < st.nextEval) return;
      st.nextEval = now + 1000;
      const since = eng.frame - st.framesAtChange;
      const mon = eng.monitor;
      const w = mon.window(Math.min(since, 150));
      if (w.n < 40) return;
      const c = mon.window(Math.min(since, 150), 'cpu');
      const slow = w.trimmed > 20 || w.p90 > 30; // below ~50 fps
      const fast = w.trimmed < 17.6 && w.p90 < 19; // holding a 60 Hz vsync (or better)
      // CPU ticks over ~14 ms miss a 60 Hz vsync on their own; GPU-bound means slow frames that
      // the main thread does not explain (it would have made the vsync)
      const n = Math.min(since, 150);
      const slowFrames = mon.over(n, 'dt', 25);
      const cpuMisses = mon.over(n, 'cpu', 14);
      const gpuBound = c.trimmed < w.trimmed * 0.75 && cpuMisses < slowFrames * 0.5;
      if (slow) {
        st.slow++;
        st.fast = 0;
      } else if (fast) {
        st.fast++;
        st.slow = 0;
      } else {
        st.slow = Math.max(0, st.slow - 1);
        st.fast = 0;
      }
      if (now - st.lastChange < 2500) return;
      if (st.slow >= 2 && gpuBound && st.level < LEVELS.length - 1) {
        setLevel(st.level + 1, `slow ${w.trimmed.toFixed(1)}ms p90 ${w.p90.toFixed(1)}`);
        return;
      }
      if (st.slow >= 2 && (st.level === LEVELS.length - 1 || !gpuBound)) {
        st.floorSlow++;
        if (st.floorSlow >= 8) learnLower(gpuBound);
      } else if (!slow) st.floorSlow = 0;
      const lockedOut = now < st.lockUntil && st.level - 1 <= st.lockedLevel;
      if (st.fast >= 10 && st.level > 0 && !lockedOut) setLevel(st.level - 1, `fast ${w.trimmed.toFixed(1)}ms`);
    },
    /** Reset to full resolution (e.g. after the user changes quality explicitly). */
    reset() {
      if (st.level) st.log.push({ t: Math.round(performance.now()), scale: 1, why: 'reset' });
      st.level = 0;
      st.slow = st.fast = st.floorSlow = 0;
      eng.setDynamicScale(1);
    },
  };
  q.onChange?.(() => {
    if (q.explicit) system.reset();
  });
  return system;
}
