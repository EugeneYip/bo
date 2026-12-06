// Vehicle engine voices. Each voice loops a synthesized engine cycle (N exhaust pulses per two crank
// revolutions) whose playback rate follows rpm, through drive, load-dependent low-pass and a fixed
// exhaust resonance — plus an intake whine layer and a mechanical/road noise layer.
// Works on any BaseAudioContext (the offline render test uses the same code).
import { engineCycle, REF_RPM } from './synth.js';

const CROSSPLANE = [0, 0.11, 0.25, 0.36, 0.5, 0.64, 0.75, 0.89];
export const ENGINE_PRESETS = {
  sedan: { cyl: 4, irregular: 0.08, pulse: { f1: 150, f2: 380, decay: 0.007 }, idle: 750, max: 6500, lp: [520, 3600], res: 140, gain: 0.5, whine: 0.05, noise: 0.08, drive: 1.6 },
  hatch: { cyl: 4, irregular: 0.12, pulse: { f1: 185, f2: 470, decay: 0.006 }, idle: 850, max: 7200, lp: [700, 4600], res: 190, gain: 0.48, whine: 0.09, noise: 0.1, drive: 2.2 },
  sports: { cyl: 8, irregular: 0.35, firing: CROSSPLANE, pulse: { f1: 115, f2: 290, decay: 0.008 }, idle: 800, max: 7600, lp: [420, 5200], res: 92, gain: 0.66, whine: 0.04, noise: 0.1, drive: 3 },
  taxi: { cyl: 6, irregular: 0.06, pulse: { f1: 140, f2: 360, decay: 0.007 }, idle: 700, max: 6000, lp: [480, 3200], res: 120, gain: 0.5, whine: 0.05, noise: 0.08, drive: 1.5 },
  diesel: { cyl: 6, irregular: 0.25, pulse: { f1: 92, f2: 240, decay: 0.012 }, idle: 620, max: 2900, lp: [300, 1900], res: 70, gain: 0.66, whine: 0.03, noise: 0.22, drive: 2.4 },
  scooter: { cyl: 1, irregular: 0.1, pulse: { f1: 260, f2: 720, decay: 0.004 }, idle: 1900, max: 9500, lp: [1100, 6000], res: 420, gain: 0.42, whine: 0, noise: 0.16, drive: 4 },
  duckboat: { cyl: 6, irregular: 0.3, pulse: { f1: 80, f2: 205, decay: 0.014 }, idle: 600, max: 2600, lp: [260, 1500], res: 62, gain: 0.75, whine: 0.02, noise: 0.28, drive: 2.6 },
};

export function presetFor(model = '') {
  // accepts a type id ('sedan', 'pickup', ...) or a vehicle/model object with .type/.id/.name
  const raw = model && typeof model === 'object' ? model.type || model.id || model.name || '' : model;
  const m = String(raw).toLowerCase();
  if (/duck|boat|amphib/.test(m)) return 'duckboat';
  if (/taxi|cab/.test(m)) return 'taxi';
  if (/sport|coupe|muscle|gt|race|super|pickup|police|cruiser/.test(m)) return 'sports'; // V8 rumble
  if (/truck|bus|van|trolley|delivery|lorry|garbage|fire/.test(m)) return 'diesel';
  if (/suv|wagon|crossover/.test(m)) return 'taxi'; // smooth V6
  if (/scooter|moped|bike|motor|vespa/.test(m)) return 'scooter';
  if (/hatch|compact|mini|small/.test(m)) return 'hatch';
  return 'sedan';
}

/** Estimate rpm from road speed with a virtual 5-speed box when the vehicle doesn't report rpm. */
export function rpmFromSpeed(speed, throttle, p) {
  const s = Math.abs(speed);
  const bands = p.max < 4000 ? [0, 5, 10, 16, 24, 1e9] : [0, 8, 15, 23, 32, 1e9];
  let g = 0;
  while (g < 4 && s > bands[g + 1]) g++;
  const lo = bands[g], hi = Math.min(bands[g + 1], lo + 14);
  const f = Math.min(1, (s - lo) / (hi - lo));
  const top = p.max * 0.82;
  const base = g === 0 ? p.idle : p.idle + (top - p.idle) * 0.38;
  return Math.max(p.idle, base + (top - base) * f + throttle * 250);
}

function shaperCurve(drive) {
  const n = 1024, c = new Float32Array(n);
  const k = Math.tanh(drive);
  for (let i = 0; i < n; i++) {
    const x = (i / (n - 1)) * 2 - 1;
    c[i] = Math.tanh(x * drive) / k;
  }
  return c;
}

export function createEngineVoice(ac, bank, dest, presetName, { spatial = false } = {}) {
  const p = ENGINE_PRESETS[presetName] || ENGINE_PRESETS.sedan;
  const key = `engine_${presetName}`;
  const buf = bank.has(key) ? bank.get(key) : bank.put(key, engineCycle(p.cyl, p.irregular, presetName.length * 31 + 7, p.pulse, p.firing));
  const now = ac.currentTime;
  const src = new AudioBufferSourceNode(ac, { buffer: buf, loop: true, playbackRate: p.idle / REF_RPM });
  const shaper = new WaveShaperNode(ac, { curve: shaperCurve(p.drive), oversample: 'none' });
  const lp = new BiquadFilterNode(ac, { type: 'lowpass', frequency: p.lp[0], Q: 0.8 });
  const res = new BiquadFilterNode(ac, { type: 'peaking', frequency: p.res, Q: 1.4, gain: 7 });
  const body = new GainNode(ac, { gain: 1 });
  src.connect(shaper).connect(lp).connect(res).connect(body);
  const whineSrc = new AudioBufferSourceNode(ac, { buffer: buf, loop: true, playbackRate: (p.idle / REF_RPM) * 2 });
  const whineBp = new BiquadFilterNode(ac, { type: 'bandpass', frequency: 1400, Q: 2 });
  const whineG = new GainNode(ac, { gain: p.whine });
  whineSrc.connect(whineBp).connect(whineG);
  const noiseSrc = new AudioBufferSourceNode(ac, { buffer: bank.get('amb_rain'), loop: true });
  const noiseBp = new BiquadFilterNode(ac, { type: 'bandpass', frequency: 800, Q: 0.7 });
  const noiseG = new GainNode(ac, { gain: 0 });
  noiseSrc.connect(noiseBp).connect(noiseG);
  const out = new GainNode(ac, { gain: 0 });
  body.connect(out);
  whineG.connect(out);
  noiseG.connect(out);
  // separate gain for gear-change dips so per-frame set() automation never fights it
  const shiftG = new GainNode(ac, { gain: 1 });
  out.connect(shiftG);
  let panner = null;
  if (spatial) {
    panner = new PannerNode(ac, { panningModel: 'equalpower', distanceModel: 'inverse', refDistance: 6, rolloffFactor: 1.3, maxDistance: 300 });
    shiftG.connect(panner).connect(dest);
  } else shiftG.connect(dest);
  src.start(now);
  whineSrc.start(now, 0.013);
  noiseSrc.start(now, 1.3);

  const voice = {
    preset: presetName,
    params: p,
    rpm: p.idle,
    level: 1,
    alive: true,
    lastInput: 0,
    set({ rpm, throttle = 0, speed = 0, load } = {}, smooth = 0.05) {
      const t = ac.currentTime;
      const r = Math.min(p.max * 1.05, Math.max(p.idle * 0.85, rpm || rpmFromSpeed(speed, throttle, p)));
      voice.rpm = r;
      const rn = (r - p.idle) / (p.max - p.idle);
      const th = Math.min(1, Math.max(0, load ?? throttle));
      const rate = r / REF_RPM;
      src.playbackRate.setTargetAtTime(rate, t, smooth * 0.6);
      whineSrc.playbackRate.setTargetAtTime(rate * 2, t, smooth * 0.6);
      lp.frequency.setTargetAtTime(p.lp[0] + (p.lp[1] - p.lp[0]) * Math.min(1, th * 0.65 + rn * 0.45), t, smooth);
      whineBp.frequency.setTargetAtTime(900 + rn * 2400, t, smooth);
      whineG.gain.setTargetAtTime(p.whine * (0.3 + rn), t, smooth);
      noiseBp.frequency.setTargetAtTime(400 + Math.min(40, Math.abs(speed)) * 45, t, smooth);
      noiseG.gain.setTargetAtTime(p.noise * Math.min(1, 0.15 + Math.abs(speed) / 30), t, smooth * 2);
      const g = 0.74 * p.gain * (0.42 + 0.58 * th) * (0.75 + 0.35 * rn) * voice.level;
      out.gain.setTargetAtTime(g, t, smooth);
    },
    /** Gear change: a short torque cut (upshift) or a blip (downshift). */
    shift(up = true) {
      const t = ac.currentTime;
      shiftG.gain.cancelScheduledValues(t);
      shiftG.gain.setValueAtTime(1, t);
      if (up) {
        shiftG.gain.linearRampToValueAtTime(0.42, t + 0.035);
        shiftG.gain.linearRampToValueAtTime(1, t + 0.17);
      } else {
        shiftG.gain.linearRampToValueAtTime(1.25, t + 0.04);
        shiftG.gain.linearRampToValueAtTime(1, t + 0.2);
      }
    },
    setPosition(pos) {
      if (!panner || !pos) return;
      panner.positionX.value = pos.x;
      panner.positionY.value = pos.y ?? 0.6;
      panner.positionZ.value = pos.z;
    },
    fadeOut(sec = 0.4) {
      out.gain.setTargetAtTime(0, ac.currentTime, sec / 3);
    },
    stop(sec = 0.4) {
      if (!voice.alive) return;
      voice.alive = false;
      voice.fadeOut(sec);
      const end = ac.currentTime + sec + 0.1;
      for (const s of [src, whineSrc, noiseSrc]) {
        try {
          s.stop(end);
        } catch { /* ignore */ }
      }
      setTimeout?.(() => {
        try {
          out.disconnect();
          shiftG.disconnect();
          panner?.disconnect();
        } catch { /* ignore */ }
      }, (sec + 0.3) * 1000);
    },
  };
  voice.set({ rpm: p.idle, throttle: 0 }, 0.01);
  return voice;
}

/** Tire squeal voice: looping skid noise whose level/pitch follow slip (0..1). */
export function createSkidVoice(ac, bank, dest) {
  const src = new AudioBufferSourceNode(ac, { buffer: bank.get('skid'), loop: true });
  const g = new GainNode(ac, { gain: 0 });
  src.connect(g).connect(dest);
  src.start();
  return {
    set(slip, speed = 10) {
      const t = ac.currentTime;
      const s = Math.max(0, Math.min(1, (slip - 0.12) / 0.6)) * Math.min(1, Math.abs(speed) / 6);
      g.gain.setTargetAtTime(s * 0.55, t, 0.05);
      src.playbackRate.setTargetAtTime(0.85 + s * 0.3, t, 0.1);
    },
    stop() {
      try {
        src.stop(ac.currentTime + 0.2);
      } catch { /* ignore */ }
    },
  };
}
