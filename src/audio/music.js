// Light procedural music: a warm title theme, a driving race loop and short stingers.
// Notes are scheduled ahead with a lookahead clock; every instrument is a handful of native nodes.
const mtof = (m) => 440 * Math.pow(2, (m - 69) / 12);

// chords as MIDI note lists (root first)
const CH = {
  D: [50, 62, 66, 69], 'A/C#': [49, 61, 64, 69], Bm: [47, 62, 66, 71], G: [43, 62, 67, 71], Em: [40, 64, 67, 71], A: [45, 61, 64, 69],
  Em2: [40, 59, 64, 67], C2: [36, 60, 64, 67], G2: [43, 59, 62, 67], D2: [38, 57, 62, 66],
};

export const SONGS = {
  title: { bpm: 84, bars: ['D', 'A/C#', 'Bm', 'G', 'Em', 'G', 'A', 'A'], style: 'title' },
  race: { bpm: 124, bars: ['Em2', 'C2', 'G2', 'D2'], style: 'race' },
};

export function createMusic(ac, dest, noiseBuffer) {
  const bus = new GainNode(ac, { gain: 0 });
  bus.connect(dest);
  const verbSend = new GainNode(ac, { gain: 0.35 });
  const delay = new DelayNode(ac, { delayTime: 0.36, maxDelayTime: 1 });
  const fb = new GainNode(ac, { gain: 0.32 });
  const dlp = new BiquadFilterNode(ac, { type: 'lowpass', frequency: 2400 });
  verbSend.connect(delay).connect(dlp).connect(fb).connect(delay);
  dlp.connect(bus);
  let cur = null;
  let timer = null;

  function env(g, t, a, peak, d, sustain = 0, rel = 0.2, dur = 0) {
    g.gain.setValueAtTime(0, t);
    g.gain.linearRampToValueAtTime(peak, t + a);
    if (dur) {
      g.gain.setTargetAtTime(sustain * peak, t + a, d / 3);
      g.gain.setTargetAtTime(0, t + dur, rel / 3);
    } else g.gain.setTargetAtTime(0, t + a, d / 3);
  }
  function out(node, send = 0) {
    node.connect(bus);
    if (send) {
      const s = new GainNode(ac, { gain: send });
      node.connect(s).connect(verbSend);
    }
  }
  const I = {
    ep(t, m, dur, vel = 0.5) {
      const f = mtof(m);
      const car = new OscillatorNode(ac, { frequency: f });
      const mod = new OscillatorNode(ac, { frequency: f });
      const mg = new GainNode(ac, { gain: f * 2.2 });
      mg.gain.setTargetAtTime(f * 0.25, t, 0.25);
      mod.connect(mg).connect(car.frequency);
      const g = new GainNode(ac);
      env(g, t, 0.006, 0.16 * vel, 1.4, 0, 0.3);
      car.connect(g);
      out(g, 0.5);
      car.start(t);
      mod.start(t);
      car.stop(t + dur + 1.6);
      mod.stop(t + dur + 1.6);
    },
    pad(t, notes, dur, vel = 0.5) {
      const lp = new BiquadFilterNode(ac, { type: 'lowpass', frequency: 900, Q: 0.5 });
      const g = new GainNode(ac);
      env(g, t, 0.9, 0.05 * vel, 1, 0.85, 1.2, dur);
      lp.connect(g);
      out(g, 0.6);
      for (const m of notes) {
        for (const det of [-7, 7]) {
          const o = new OscillatorNode(ac, { type: 'sawtooth', frequency: mtof(m), detune: det });
          o.connect(lp);
          o.start(t);
          o.stop(t + dur + 1.8);
        }
      }
    },
    bass(t, m, dur, vel = 0.6) {
      const o = new OscillatorNode(ac, { type: 'triangle', frequency: mtof(m) });
      const s = new OscillatorNode(ac, { frequency: mtof(m) });
      const g = new GainNode(ac);
      env(g, t, 0.01, 0.2 * vel, 0.4, 0.6, 0.1, dur);
      o.connect(g);
      s.connect(g);
      out(g);
      o.start(t);
      s.start(t);
      o.stop(t + dur + 0.4);
      s.stop(t + dur + 0.4);
    },
    pluck(t, m, vel = 0.5) {
      const o = new OscillatorNode(ac, { type: 'square', frequency: mtof(m) });
      const lp = new BiquadFilterNode(ac, { type: 'lowpass', frequency: 3200, Q: 4 });
      lp.frequency.setTargetAtTime(500, t, 0.06);
      const g = new GainNode(ac);
      env(g, t, 0.003, 0.06 * vel, 0.18);
      o.connect(lp).connect(g);
      out(g, 0.4);
      o.start(t);
      o.stop(t + 0.5);
    },
    kick(t, vel = 1) {
      const o = new OscillatorNode(ac, { frequency: 140 });
      o.frequency.setTargetAtTime(45, t, 0.03);
      const g = new GainNode(ac);
      env(g, t, 0.002, 0.55 * vel, 0.32);
      o.connect(g);
      out(g);
      o.start(t);
      o.stop(t + 0.5);
    },
    hat(t, vel = 0.4, open = false) {
      const s = new AudioBufferSourceNode(ac, { buffer: noiseBuffer });
      const hp = new BiquadFilterNode(ac, { type: 'highpass', frequency: 7500 });
      const g = new GainNode(ac);
      env(g, t, 0.001, 0.12 * vel, open ? 0.18 : 0.045);
      s.connect(hp).connect(g);
      out(g);
      s.start(t, (t * 7.31) % 5);
      s.stop(t + 0.3);
    },
    clap(t, vel = 0.5) {
      const s = new AudioBufferSourceNode(ac, { buffer: noiseBuffer });
      const bp = new BiquadFilterNode(ac, { type: 'bandpass', frequency: 1500, Q: 1.2 });
      const g = new GainNode(ac);
      g.gain.setValueAtTime(0, t);
      for (let k = 0; k < 3; k++) {
        g.gain.setValueAtTime(0.25 * vel, t + k * 0.011);
        g.gain.setTargetAtTime(0, t + k * 0.011 + 0.001, 0.004);
      }
      g.gain.setValueAtTime(0.22 * vel, t + 0.035);
      g.gain.setTargetAtTime(0, t + 0.036, 0.06);
      s.connect(bp).connect(g);
      out(g, 0.3);
      s.start(t, (t * 3.7) % 5);
      s.stop(t + 0.4);
    },
  };

  /** Schedule one 16th step of the current song at time t. */
  function step(song, bar, s, t, spb) {
    const ch = CH[song.bars[bar % song.bars.length]];
    const root = ch[0];
    const tones = ch.slice(1);
    const loop = Math.floor(bar / song.bars.length);
    if (song.style === 'title') {
      if (s === 0) I.pad(t, tones.map((m) => m - 12), spb * 16 * 0.98, 0.9);
      if (s === 0 || s === 8) I.bass(t, root, spb * 7, 0.8);
      if (s % 2 === 0) {
        const seq = [0, 1, 2, 1, 0, 1, 2, 3];
        const idx = seq[(s / 2) % 8];
        const m = idx === 3 ? tones[0] + 12 : tones[idx] + (bar % 2 && s > 8 ? 12 : 0);
        I.ep(t, m, spb * 2, s % 4 === 0 ? 0.75 : 0.5);
      }
      const groove = bar % 8 >= 4 || loop > 0;
      if (groove && (s === 0 || s === 10)) I.kick(t, 0.5);
      if (groove && s % 4 === 2) I.hat(t, 0.3);
    } else {
      if (s % 2 === 0) I.bass(t, root + (s % 8 === 6 ? 12 : 0), spb * 1.6, 0.9);
      I.pluck(t, tones[(s * 3) % tones.length] + 12 * ((s >> 2) % 2), s % 4 === 0 ? 0.8 : 0.5);
      if (s % 4 === 0) I.kick(t, 0.9);
      if (s === 4 || s === 12) I.clap(t, 0.6);
      if (s % 4 === 2) I.hat(t, 0.5, s === 14);
      if (s === 0 && bar % 2 === 0) I.pad(t, tones, spb * 32 * 0.95, 0.5);
    }
  }

  function scheduleUntil(until) {
    if (!cur) return;
    const spb = 60 / cur.song.bpm / 4;
    while (cur.next < until) {
      step(cur.song, cur.bar, cur.s, cur.next, spb);
      cur.next += spb;
      if (++cur.s >= 16) {
        cur.s = 0;
        cur.bar++;
      }
    }
  }

  const music = {
    bus,
    get current() {
      return cur?.name || null;
    },
    play(name, fade = 2) {
      const song = SONGS[name];
      if (!song || cur?.name === name) return;
      const t = ac.currentTime;
      cur = { name, song, next: t + 0.1, bar: 0, s: 0 };
      bus.gain.cancelScheduledValues(t);
      bus.gain.setValueAtTime(bus.gain.value, t);
      bus.gain.linearRampToValueAtTime(1, t + fade);
      if (!timer && typeof setInterval === 'function' && !(ac instanceof OfflineAudioContext)) {
        timer = setInterval(() => scheduleUntil(ac.currentTime + 0.25), 60);
      }
    },
    stop(fade = 1.5) {
      if (!cur) return;
      const t = ac.currentTime;
      bus.gain.cancelScheduledValues(t);
      bus.gain.setValueAtTime(bus.gain.value, t);
      bus.gain.linearRampToValueAtTime(0, t + fade);
      const was = cur;
      setTimeout(() => {
        if (cur === was) {
          cur = null;
          if (timer) clearInterval(timer);
          timer = null;
        }
      }, fade * 1000 + 50);
    },
    stinger(kind) {
      const t = ac.currentTime + 0.02;
      bus.gain.cancelScheduledValues(t);
      bus.gain.setValueAtTime(Math.max(bus.gain.value, cur ? bus.gain.value : 1), t);
      if (kind === 'intro') {
        // mission start: plucked pickup into a held IV-V lift, kick + clap on the downbeat
        [57, 62, 66, 69, 74].forEach((m, i) => I.pluck(t + i * 0.075, m, 0.55));
        I.kick(t + 0.42, 0.9);
        I.clap(t + 0.42, 0.45);
        I.pad(t + 0.42, [55, 62, 67, 71], 0.9, 0.7);
        I.pad(t + 1.1, [57, 64, 69, 73], 1.3, 0.8);
        I.bass(t + 0.42, 43, 0.6, 0.7);
        I.bass(t + 1.1, 45, 1.1, 0.7);
        I.hat(t + 0.8, 0.25);
        I.hat(t + 0.95, 0.2);
      } else if (kind === 'complete' || kind === 'job') {
        // mission complete: snare-ish roll into a bright resolving cadence (shorter for side jobs)
        const big = kind === 'complete';
        if (big) for (let k = 0; k < 6; k++) I.clap(t + k * 0.06, 0.12 + k * 0.05);
        const t1 = t + (big ? 0.38 : 0.05);
        [62, 66, 69, 74, 78].slice(0, big ? 5 : 4).forEach((m, i) => I.ep(t1 + i * 0.085, m, 0.7, 0.9));
        I.kick(t1, 1);
        I.pad(t1 + 0.3, [62, 66, 69, 74], big ? 2.2 : 1.4, 1);
        I.bass(t1 + 0.3, 50, big ? 2 : 1.3, 0.8);
        if (big) {
          I.pluck(t1 + 0.75, 81, 0.4);
          I.pluck(t1 + 0.9, 78, 0.35);
          I.pluck(t1 + 1.05, 86, 0.4);
          I.hat(t1 + 0.3, 0.3, true);
        }
      } else if (kind === 'fail') {
        [64, 60, 57].forEach((m, i) => I.ep(t + i * 0.16, m, 0.5, 0.8));
        I.bass(t + 0.32, 45, 1.2, 0.8);
      }
      if (!cur) {
        bus.gain.setValueAtTime(1, t);
        bus.gain.setTargetAtTime(0, t + (kind === 'complete' ? 3.4 : 2.6), 0.5);
      }
    },
    /** Offline rendering / tests: schedule a song synchronously up to `seconds`. */
    renderOffline(name, seconds) {
      cur = { name, song: SONGS[name], next: 0.05, bar: 0, s: 0 };
      bus.gain.setValueAtTime(1, 0);
      scheduleUntil(seconds);
    },
    dispose() {
      if (timer) clearInterval(timer);
      timer = null;
      cur = null;
    },
  };
  return music;
}
