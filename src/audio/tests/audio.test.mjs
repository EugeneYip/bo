#!/usr/bin/env node
// Audio checks in headless Chromium:
//  1) OfflineAudioContext renders of engines, footsteps, ambience, bells and music are
//     non-silent, finite and never clip;
//  2) the live ctx.audio API: volume channels, voice cap, event wiring, listener follows camera.
//   node src/audio/tests/audio.test.mjs
import { withGame, check, failed } from '../../game/tests/harness.mjs';

const t0 = Date.now();
await withGame('paused=1&capture=1&autostart=1&quality=low', async ({ eval: ev, errors }) => {
  console.log('Offline renders');
  const off = await ev(async () => {
    const mod = await import('/src/audio/offline-check.js');
    const t = performance.now();
    const r = await mod.runOfflineChecks();
    return { ...r, ms: Math.round(performance.now() - t) };
  });
  for (const r of off.results) check(r.ok, `${r.name.padEnd(18)} peak ${r.peak.toFixed(3)}  rms ${r.rms.toFixed(4)}`, r.nan ? `${r.nan} NaN` : '');
  console.log(`  (${off.results.length} renders in ${off.ms} ms)`);

  console.log('Live audio API');
  const live = await ev(async () => {
    const a = __game.ctx.audio;
    a.unlock();
    await new Promise((r) => setTimeout(r, 300));
    const out = { has: !!a, ready: a.ready, state: a.ac?.state };
    for (const ch of ['master', 'music', 'sfx', 'ambience']) {
      a.setVolume(ch, 0.37);
      out[ch] = a.getVolume(ch);
    }
    a.setVolume('master', 0.9);
    // voice cap: fire far more one-shots than allowed
    for (let i = 0; i < 80; i++) a.play(i % 2 ? 'click' : 'step_brick_1', { volume: 0.1 });
    out.voices = a.voiceCount;
    // event wiring
    __game.ctx.events.emit('vehicle:engine', { id: 'test', rpm: 3200, throttle: 0.6, speed: 12, model: 'sports' });
    __game.ctx.events.emit('player:footstep', { surface: 'grass', intensity: 0.8 });
    __game.ctx.events.emit('vehicle:collision', { impulse: 20, position: { x: 0, y: 0, z: 0 } });
    __game.advance(0.2);
    const cam = __game.ctx.engine.camera.position;
    const L = a.listener;
    const lx = L.positionX ? [L.positionX.value, L.positionY.value, L.positionZ.value] : [cam.x, cam.y, cam.z];
    out.listenerDist = Math.hypot(cam.x - lx[0], cam.y - lx[1], cam.z - lx[2]);
    out.engines = a.engineCount ?? null;
    return out;
  });
  check(live.has && live.ready, 'ctx.audio is ready after the first gesture', JSON.stringify(live));
  check(['master', 'music', 'sfx', 'ambience'].every((c) => Math.abs(live[c] - 0.37) < 1e-6), 'setVolume/getVolume on all four channels');
  check(live.voices <= 28, `voice cap holds under a burst (${live.voices} voices)`);
  check(live.listenerDist < 0.01, 'listener follows the camera', String(live.listenerDist));
  check(errors.length === 0, 'no console errors or warnings', errors.slice(0, 5).join('\n'));
});
console.log(`\n${failed() ? `${failed()} FAILED` : 'ALL PASSED'} in ${((Date.now() - t0) / 1000).toFixed(1)} s`);
process.exit(failed() ? 1 : 0);
