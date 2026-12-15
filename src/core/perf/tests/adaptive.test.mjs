#!/usr/bin/env node
// Deterministic checks of the adaptive quality controller (core/perf/adaptive.js) with synthetic
// frame times on a simulated clock: no browser and no GPU needed.
//   node src/core/perf/tests/adaptive.test.mjs
// Proves: sustained GPU-bound load steps the resolution down (one level per >= 2.5 s), recovery
// steps it back up only after ~10 s of headroom, a failed step-up is locked out (no oscillation),
// the floor teaches a lower tier for the next load (+ AO off); CPU-bound load never shrinks the
// framebuffer; capture / paused modes, an explicit ?quality=, a saved user choice, a user render
// scale, a hidden tab, a paused engine or an open menu never change anything; picking a tier in the
// settings mid-session resets the dynamic scale.

// ---- simulated browser globals (before importing the modules) ----
let clock = 0;
Object.defineProperty(globalThis, 'performance', { value: { now: () => clock }, configurable: true, writable: true });
const store = new Map();
globalThis.localStorage = { getItem: (k) => (store.has(k) ? store.get(k) : null), setItem: (k, v) => store.set(k, String(v)), removeItem: (k) => store.delete(k) };
globalThis.document = { visibilityState: 'visible' };
Object.defineProperty(globalThis, 'navigator', { value: { userAgent: 'node', maxTouchPoints: 0, platform: 'Linux', hardwareConcurrency: 8, deviceMemory: 8 }, configurable: true });
globalThis.location = { search: '' };

const { FrameMonitor } = await import('../monitor.js');
const { createAdaptive } = await import('../adaptive.js');
const { Quality } = await import('../../quality.js');

const fakeRenderer = (gpu) => ({ getContext: () => ({ getExtension: () => ({ UNMASKED_RENDERER_WEBGL: 1 }), getParameter: () => gpu, RENDERER: 2 }) });

let failures = 0;
const check = (ok, msg, extra = '') => {
  console.log(`  ${ok ? 'ok  ' : 'FAIL'} ${msg}${extra ? `  (${extra})` : ''}`);
  if (!ok) failures++;
};

/** Fresh controller + simulated engine. opts: { search, saved, params, renderScale } */
function setup(opts = {}) {
  clock = 0;
  store.clear();
  if (opts.saved) store.set('wfb-quality-v1', opts.saved);
  location.search = opts.search || '';
  document.visibilityState = 'visible';
  const quality = new Quality(fakeRenderer(opts.gpu || 'ANGLE (NVIDIA GeForce RTX 3060)'));
  const scales = [];
  const eng = {
    monitor: new FrameMonitor(),
    frame: 0,
    paused: false,
    dynamicScale: 1,
    setDynamicScale(s) {
      this.dynamicScale = s;
      scales.push({ t: +(clock / 1000).toFixed(2), s });
    },
  };
  const post = { ao: true, setEnabled(name, on) { if (name === 'ao') this.ao = on; } };
  quality.settings.ao = true;
  const ctx = { engine: eng, quality, post, params: new URLSearchParams(opts.params || ''), ui: { modalOpen: false, settings: { values: { renderScale: opts.renderScale ?? 1 } } } };
  const ad = createAdaptive(ctx);
  /** run `seconds` of frames: frameMs between rAFs, cpuMs of main-thread work per frame */
  const run = (seconds, frameMs, cpuMs) => {
    const end = clock + seconds * 1000;
    while (clock < end) {
      clock += frameMs;
      eng.frame++;
      eng.monitor.frame(frameMs);
      eng.monitor.cpu(cpuMs);
      ad.lateUpdate();
    }
  };
  return { ad, eng, quality, post, ctx, scales, run };
}

// GPU-bound: 30 fps frames, 8 ms of main-thread work. Smooth: vsync 60 fps.
const SLOW = [33.3, 8], CPU_SLOW = [33.3, 30], SMOOTH = [16.67, 6];

console.log('Sustained GPU-bound load (automatic tier)');
{
  const { eng, scales, run, quality, post, ad } = setup();
  check(quality.explicit === false && quality.tier === 'high', `automatic tier ${quality.tier} (RTX), not explicit`);
  run(3.5, ...SLOW);
  check(eng.dynamicScale === 1, 'no change during the 4 s settle period', `scale ${eng.dynamicScale}`);
  run(3, ...SLOW);
  check(eng.dynamicScale === 0.85, 'first step down to 85% after ~2 s of slow frames', `at ${scales[0]?.t}s`);
  run(20, ...SLOW);
  check(eng.dynamicScale === 0.5, 'keeps stepping down to the 50% floor', scales.map((x) => `${x.s}@${x.t}s`).join(' '));
  let minGap = Infinity;
  for (let i = 1; i < scales.length; i++) minGap = Math.min(minGap, scales[i].t - scales[i - 1].t);
  check(minGap >= 2.5, 'at least 2.5 s between resolution changes', `min gap ${minGap.toFixed(2)} s`);
  run(12, ...SLOW);
  const learned = JSON.parse(store.get('wfb-quality-learned-v1') || 'null');
  check(learned?.tier === 'medium', 'still slow at the floor: remembers one tier lower for this GPU', JSON.stringify(learned));
  check(post.ao === false, 'GPU-bound at the floor: ambient occlusion switched off now');
  check(quality.tier === 'high', 'the running tier itself is not swapped mid-game (applies on next load)');

  console.log('Recovery with hysteresis');
  const nBefore = scales.length;
  run(8, ...SMOOTH);
  check(scales.length === nBefore, 'no step up before ~10 s of headroom', `scale ${eng.dynamicScale}`);
  run(4, ...SMOOTH);
  check(eng.dynamicScale === 0.6, 'steps up one level after sustained 60 fps', `scale ${eng.dynamicScale}`);
  // the step up cannot be held: slow again right away -> back down and that level locked out
  run(5, ...SLOW);
  check(eng.dynamicScale === 0.5, 'a step up that cannot be held goes back down', `scale ${eng.dynamicScale}`);
  const st = ad.stats;
  check(st.lockUntil > clock, 'the failed level is locked out', `locked level index <= ${st.lockedLevel} for ${((st.lockUntil - clock) / 1000).toFixed(0)} s`);
  const n2 = scales.length;
  run(30, ...SMOOTH);
  check(scales.length === n2, 'no oscillation: stays down during the lock-out despite smooth frames', `scale ${eng.dynamicScale}`);
  run(45, ...SMOOTH);
  check(eng.dynamicScale > 0.5, 'after the lock-out expires it recovers again', `scale ${eng.dynamicScale}`);
  run(90, ...SMOOTH);
  check(eng.dynamicScale === 1, 'full resolution restored under sustained headroom', scales.slice(-4).map((x) => `${x.s}@${x.t}s`).join(' '));
}

console.log('CPU-bound load (main thread is the bottleneck)');
{
  const { eng, run, post } = setup();
  run(30, ...CPU_SLOW);
  check(eng.dynamicScale === 1, 'never shrinks the framebuffer when the CPU is the bottleneck', `scale ${eng.dynamicScale}`);
  check(JSON.parse(store.get('wfb-quality-learned-v1') || 'null')?.tier === 'medium', 'remembers a lower tier (fewer crowds / props next load)');
  check(post.ao === true, 'keeps ambient occlusion (a GPU pass would not help)');
}

console.log('Vsync-quantized frames (every other frame misses the 60 Hz vsync)');
{
  // a 15-19 ms main-thread tick makes 16.7 / 33.3 ms frames: mean-to-mean the main thread looks
  // idle (CPU 17 ms vs frames 25 ms), but it alone misses the vsync, so a smaller framebuffer
  // cannot help and each step would only cost a render-target reallocation stall
  const { eng, run } = setup();
  for (let k = 0; k < 40; k++) {
    run(0.5, 16.67, 15);
    run(0.5, 33.33, 19);
  }
  check(eng.dynamicScale === 1, 'CPU-bound at the vsync edge: no resolution change', `scale ${eng.dynamicScale}`);
}
{
  // same frame pattern but the main thread finishes in 8 ms: the GPU is what misses the vsync
  const { eng, run } = setup();
  for (let k = 0; k < 20; k++) {
    run(0.5, 16.67, 8);
    run(0.5, 33.33, 8);
  }
  check(eng.dynamicScale < 1, 'GPU-bound at the vsync edge: steps the resolution down', `scale ${eng.dynamicScale}`);
}

const neverTouches = (label, opts, mutate) => {
  const s = setup(opts);
  mutate?.(s);
  s.run(60, ...SLOW);
  check(s.eng.dynamicScale === 1 && s.scales.length === 0 && !store.has('wfb-quality-learned-v1') && s.post.ao, `${label}: never adapts`, `scale ${s.eng.dynamicScale}, tier ${s.quality.tier}`);
  return s;
};
console.log('Modes that must never adapt');
neverTouches('capture mode (?capture=1)', { params: 'capture=1', search: '?capture=1' });
neverTouches('paused capture (?paused=1)', { params: 'paused=1&capture=1', search: '?paused=1&capture=1' });
neverTouches('?noadapt', { params: 'noadapt' });
{
  const s = neverTouches('explicit ?quality=low', { search: '?quality=low' });
  check(s.quality.tier === 'low' && s.quality.explicit && s.quality.source === 'url', 'explicit URL tier is applied and marked explicit');
}
{
  const s = neverTouches('saved user choice (settings menu)', { saved: 'ultra' });
  check(s.quality.tier === 'ultra' && s.quality.source === 'user', 'saved user tier is applied', s.quality.tier);
}
neverTouches('user render scale 80%', { renderScale: 0.8 });
neverTouches('hidden tab', {}, () => (document.visibilityState = 'hidden'));
neverTouches('paused engine', {}, (s) => (s.eng.paused = true));
neverTouches('menu open', {}, (s) => (s.ctx.ui.modalOpen = true));

console.log('Explicit choice mid-session');
{
  const { eng, run, quality } = setup();
  run(15, ...SLOW);
  check(eng.dynamicScale < 1, 'adapted while automatic', `scale ${eng.dynamicScale}`);
  quality.set('medium');
  run(1, ...SLOW);
  check(eng.dynamicScale === 1 && quality.explicit && quality.tier === 'medium', 'picking a tier in settings resets to 100% and adaptation stops');
  run(30, ...SLOW);
  check(eng.dynamicScale === 1, 'stays at the player’s choice under load');
  check(store.get('wfb-quality-v1') === 'medium', 'the choice is persisted');
  quality.set('auto');
  check(!quality.explicit && !store.has('wfb-quality-v1'), "set('auto') hands control back to adaptive");
}

console.log('Learned tier on the next load');
{
  store.clear();
  store.set('wfb-quality-learned-v1', JSON.stringify({ tier: 'medium', gpu: 'ANGLE (NVIDIA GeForce RTX 3060)' }));
  location.search = '';
  const q = new Quality(fakeRenderer('ANGLE (NVIDIA GeForce RTX 3060)'));
  check(q.tier === 'medium' && q.source === 'learned' && !q.explicit, 'same GPU starts at the learned tier', q.tier);
  const q2 = new Quality(fakeRenderer('ANGLE (AMD Radeon RX 7800 XT)'));
  check(q2.tier === 'high', 'a different GPU ignores it', q2.tier);
  store.set('wfb-quality-v1', 'ultra');
  const q3 = new Quality(fakeRenderer('ANGLE (NVIDIA GeForce RTX 3060)'));
  check(q3.tier === 'ultra' && q3.explicit, 'an explicit saved choice beats the learned tier', q3.tier);
}

console.log(failures ? `\n${failures} FAILED` : '\nall adaptive checks passed');
process.exit(failures ? 1 : 0);
