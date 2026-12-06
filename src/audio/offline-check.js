// Offline render checks for the procedural audio (used by src/audio/tests/audio.test.mjs and handy
// from the console: `(await import('./src/audio/offline-check.js')).runOfflineChecks()`).
// Renders engine ramps, footstep sequences, ambience beds, church bells and both music cues
// through OfflineAudioContext with the same modules the game uses, then measures each result.
import { createBank, SURFACES, SR } from './synth.js';
import { createEngineVoice, ENGINE_PRESETS } from './engine.js';
import { createMusic } from './music.js';

/** Peak / RMS / NaN statistics over all channels of an AudioBuffer. */
export function measure(buf) {
  let peak = 0, sum = 0, n = 0, nan = 0;
  for (let c = 0; c < buf.numberOfChannels; c++) {
    const d = buf.getChannelData(c);
    for (let i = 0; i < d.length; i++) {
      const v = d[i];
      if (!Number.isFinite(v)) {
        nan++;
        continue;
      }
      const a = Math.abs(v);
      if (a > peak) peak = a;
      sum += v * v;
      n++;
    }
  }
  return { peak: +peak.toFixed(4), rms: +Math.sqrt(sum / Math.max(1, n)).toFixed(4), nan };
}

async function render(seconds, build) {
  const ac = new OfflineAudioContext({ numberOfChannels: 2, length: Math.ceil(seconds * SR), sampleRate: SR });
  const at = (t, fn) => ac.suspend(t).then(() => {
    fn();
    ac.resume();
  });
  await build(ac, at);
  return ac.startRendering();
}

export async function runOfflineChecks({ minRms = 0.004 } = {}) {
  const bank = createBank();
  const results = [];
  const add = (name, buf, extra = {}) => {
    const m = measure(buf);
    results.push({ name, ...m, ok: m.nan === 0 && m.peak < 0.999 && m.rms > minRms, ...extra });
  };

  // 1) engines: idle -> full throttle sweep -> lift off, for every vehicle class
  for (const preset of Object.keys(ENGINE_PRESETS)) {
    const p = ENGINE_PRESETS[preset];
    const buf = await render(3.2, (ac, at) => {
      const v = createEngineVoice(ac, bank, ac.destination, preset);
      const steps = 12;
      for (let i = 1; i <= steps; i++) at(0.6 + (i / steps) * 1.6, () => v.set({ rpm: p.idle + (p.max - p.idle) * (i / steps), throttle: 1, speed: i * 2.5 }));
      at(2.6, () => v.set({ rpm: p.idle * 1.4, throttle: 0, speed: 20 }, 0.2));
    });
    add(`engine:${preset}`, buf);
  }

  // 2) footsteps: a walking cadence on every surface (alternating variants, varied intensity)
  for (const surf of SURFACES) {
    const buf = await render(2.4, (ac) => {
      for (let i = 0; i < 5; i++) {
        const s = new AudioBufferSourceNode(ac, { buffer: bank.get(`step_${surf}_${i % 4}`), playbackRate: 0.96 + (i % 3) * 0.03 });
        s.connect(new GainNode(ac, { gain: 0.6 + (i % 2) * 0.3 })).connect(ac.destination);
        s.start(0.1 + i * 0.45);
      }
    });
    add(`footsteps:${surf}`, buf);
  }

  // 3) ambience beds as the mixer layers them (street, park, harbor, rainy night)
  const beds = {
    street: { traffic: 0.55, crowd: 0.35, wind: 0.12 },
    park: { leaves: 0.4, wind: 0.2, traffic: 0.12 },
    harbor: { water: 0.6, wind: 0.3, traffic: 0.1 },
    night: { crickets: 0.4, rain: 0.35, traffic: 0.15 },
    northEndCafe: { cafe: 0.5, crowd: 0.3, traffic: 0.25 },
    ballpark: { stadium: 0.6, traffic: 0.3, crowd: 0.2 },
    rainOnRoofs: { roofrain: 0.5, rain: 0.35, traffic: 0.15 },
  };
  for (const [name, mix] of Object.entries(beds)) {
    const buf = await render(3, (ac) => {
      for (const [loop, g] of Object.entries(mix)) {
        const s = new AudioBufferSourceNode(ac, { buffer: bank.get(`amb_${loop}`), loop: true });
        s.connect(new GainNode(ac, { gain: g })).connect(ac.destination);
        s.start(0, Math.random() * 2);
      }
      for (const [i, ev] of (name === 'harbor' ? ['gull0', 'foghorn'] : name === 'ballpark' ? ['cheer'] : ['chirp1', 'hornDistant']).entries()) {
        if (!bank.has(ev)) continue;
        const s = new AudioBufferSourceNode(ac, { buffer: bank.get(ev) });
        s.connect(new GainNode(ac, { gain: 0.25 })).connect(ac.destination);
        s.start(0.5 + i * 0.8);
      }
    });
    add(`ambience:${name}`, buf);
  }

  // 4) the church bell peal (8 bells, change-ringing order) + hour strikes
  {
    const buf = await render(6, (ac) => {
      const order = [0, 1, 2, 3, 4, 5, 6, 7, 1, 0, 3, 2, 5, 4, 7, 6];
      order.forEach((b, i) => {
        const s = new AudioBufferSourceNode(ac, { buffer: bank.get('churchBell'), playbackRate: 1.5 - b * 0.07 });
        s.connect(new GainNode(ac, { gain: 0.32 })).connect(ac.destination);
        s.start(i * 0.28);
      });
    });
    add('bells:peal', buf);
  }

  // 5) one-shot polish: payout roll-up, checkpoint chimes, gear change
  {
    const buf = await render(3, (ac) => {
      const at = (name, t, rate = 1, g = 0.6) => {
        const s = new AudioBufferSourceNode(ac, { buffer: bank.get(name), playbackRate: rate });
        s.connect(new GainNode(ac, { gain: g })).connect(ac.destination);
        s.start(t);
      };
      for (let i = 0; i < 10; i++) at('payTick', 0.05 + i * 0.07, 1 + i * 0.025, 0.4);
      at('payDone', 0.8);
      for (let i = 0; i < 4; i++) at('checkpoint', 1.6 + i * 0.25, 2 ** (i / 12));
      at('finish', 2.6);
      at('shift', 0.3, 1, 0.3);
    });
    add('sfx:payout+chimes', buf);
  }
  for (const kind of ['intro', 'complete', 'job']) {
    const ac = new OfflineAudioContext({ numberOfChannels: 2, length: 4 * SR, sampleRate: SR });
    const music = createMusic(ac, ac.destination, bank.get('amb_rain'));
    music.stinger(kind);
    add(`sting:${kind}`, await ac.startRendering());
    music.dispose();
  }

  // 6) music cues through the real sequencer
  for (const song of ['title', 'race']) {
    const secs = 8;
    const ac = new OfflineAudioContext({ numberOfChannels: 2, length: secs * SR, sampleRate: SR });
    const music = createMusic(ac, ac.destination, bank.get('amb_rain'));
    music.renderOffline(song, secs);
    add(`music:${song}`, await ac.startRendering());
    music.dispose();
  }
  return { ok: results.every((r) => r.ok), results };
}
