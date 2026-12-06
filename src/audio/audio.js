// Audio manager (ctx.audio). Procedural WebAudio only — no files.
//
//   ctx.audio.play(name, { position:{x,y,z}, volume, rate, channel:'sfx'|'ui'|'ambience'|'music',
//                          loop, duration, refDistance, rolloff, maxDistance, airAbsorb, priority })
//   ctx.audio.setVolume('master'|'music'|'sfx'|'ambience', 0..1)   ctx.audio.getVolume(channel)
//   ctx.audio.music.play('title'|'race') / .stop() / .stinger('complete'|'fail')
//   ctx.audio.engineInput(sourceId, { rpm, throttle, speed, model, position } | null)
//   ctx.audio.footstep(surface, intensity, position)
//   ctx.audio.listener   (the AudioListener; follows the camera every frame)
//   ctx.audio.unlock()   (called automatically on the first user gesture — autoplay policy)
// Listens to: vehicle:engine, vehicle:collision, vehicle:horn, vehicle:skid, vehicle:enter/exit,
//   player:footstep, ui:click/hover/back/open/close, game:start/pause/resume.
import * as THREE from 'three';
import { createBank } from './synth.js';
import { createEngineVoice, createSkidVoice, presetFor } from './engine.js';
import { createAmbience } from './ambience.js';
import { createMusic } from './music.js';
import { surfaceAt } from '../game/geo.js';

const MAX_VOICES = 28;
const WARM = ['click', 'hover', 'back', 'blip', 'objective', 'checkpoint', 'step_brick_0', 'step_brick_1', 'step_brick_2', 'step_brick_3', 'chirp0', 'chirp1', 'hornDistant', 'purchase', 'door', 'medallion', 'discover', 'achievement', 'crash0', 'crash1', 'skid', 'step_grass_0', 'step_grass_1', 'step_cobble_0', 'step_cobble_1', 'gull0', 'missionStart', 'tick', 'beep', 'go', 'deny', 'turnstile', 'train', 'crash2', 'churchBell', 'hornCar', 'quack', 'splash', 'engineStart', 'fail', 'siren', 'gull1', 'gull2', 'chirp2', 'chirp3', 'hornDistant2'];

const _m = new THREE.Vector3(), _f = new THREE.Vector3(), _u = new THREE.Vector3(), _q = new THREE.Quaternion();

export function createAudio(ctx, { volumes = {}, onSettings = null } = {}) {
  const vol = { master: 0.9, music: 0.6, sfx: 0.9, ambience: 0.8, ...volumes };
  let ac = null, master = null, ambLP = null, ambience = null, music = null;
  const buses = {};
  const voices = [];
  const liveVoices = () => {
    let n = 0;
    for (const v of voices) if (!v.done) n++;
    return n;
  };
  const engines = new Map();
  let skid = null, horn = null, lastEngineEvt = -10, lastStepEvt = -10, lastSkidEvt = -10, skidOn = false, stride = 0, lastVariant = '', warmIdx = 0;
  let duckLevel = 1, duckTarget = 1, pauseLevel = 1, wantMusic = null;
  const bank = createBank();

  const audio = {
    name: 'audio',
    ready: false,
    bank,
    buses,
    listenerPos: { x: 0, y: 0, z: 0 },
    get ac() {
      return ac;
    },
    get ctx() {
      return ctx;
    },
    get listener() {
      return ac?.listener || null;
    },
    get time() {
      return ac ? ac.currentTime : 0;
    },
    get voiceCount() {
      return liveVoices();
    },
    get volumes() {
      return { ...vol };
    },
    unlock() {
      if (ac) {
        if (ac.state === 'suspended') ac.resume?.();
        return true;
      }
      const AC = window.AudioContext || window.webkitAudioContext;
      if (!AC) return false;
      try {
        ac = new AC({ latencyHint: 'interactive' });
      } catch {
        return false;
      }
      master = new GainNode(ac, { gain: 1 });
      const comp = new DynamicsCompressorNode(ac, { threshold: -16, knee: 8, ratio: 3.5, attack: 0.006, release: 0.25 });
      const limit = new DynamicsCompressorNode(ac, { threshold: -2, knee: 0, ratio: 20, attack: 0.001, release: 0.08 });
      master.connect(comp).connect(limit).connect(ac.destination);
      buses.sfx = new GainNode(ac);
      buses.ui = new GainNode(ac);
      buses.music = new GainNode(ac);
      buses.ambience = new GainNode(ac);
      buses.duck = new GainNode(ac);
      ambLP = new BiquadFilterNode(ac, { type: 'lowpass', frequency: 18000, Q: 0.5 });
      buses.sfx.connect(master);
      buses.ui.connect(master);
      buses.ambience.connect(ambLP).connect(buses.duck);
      buses.music.connect(buses.duck);
      buses.duck.connect(master);
      applyVolumes();
      music = createMusic(ac, buses.music, bank.get('amb_rain'));
      audio.music._attach(music);
      ambience = createAmbience(audio);
      audio.ambience = ambience;
      audio.ready = true;
      ambience.start();
      if (ac.state === 'suspended') ac.resume?.();
      ctx.events.emit('audio:ready', audio);
      return true;
    },
    play(name, opts = {}) {
      if (!audio.ready || !bank.has(name)) return null;
      const prio = opts.priority ?? 1;
      if (liveVoices() >= MAX_VOICES) {
        // steal the lowest-priority, oldest one-shot (stopped voices fade out and do not count)
        let worst = null;
        for (const v of voices) if (!v.done && !v.loop && (!worst || v.prio < worst.prio || (v.prio === worst.prio && v.t0 < worst.t0))) worst = v;
        if (!worst || worst.prio > prio) return null;
        worst.stop(0.03);
      }
      const t = ac.currentTime;
      const buf = bank.get(name);
      const src = new AudioBufferSourceNode(ac, { buffer: buf, loop: !!opts.loop, playbackRate: opts.rate ?? 1 });
      if (opts.detune) src.detune.value = opts.detune;
      const g = new GainNode(ac, { gain: opts.volume ?? 1 });
      let node = src.connect(g);
      const pos = opts.position;
      let panner = null;
      if (pos) {
        if (opts.airAbsorb) {
          const d = Math.hypot(pos.x - audio.listenerPos.x, (pos.y ?? 0) - audio.listenerPos.y, pos.z - audio.listenerPos.z);
          const lp = new BiquadFilterNode(ac, { type: 'lowpass', frequency: Math.max(700, 18000 * Math.exp(-d / 350)), Q: 0.5 });
          node = node.connect(lp);
        }
        panner = new PannerNode(ac, {
          panningModel: 'equalpower', distanceModel: 'inverse', refDistance: opts.refDistance ?? 5, rolloffFactor: opts.rolloff ?? 1.2,
          maxDistance: opts.maxDistance ?? 600, positionX: pos.x, positionY: pos.y ?? 1, positionZ: pos.z,
        });
        node = node.connect(panner);
      }
      node.connect(buses[opts.channel] || buses.sfx);
      src.start(t + (opts.delay || 0), opts.offset || 0);
      const v = {
        name, src, g, panner, prio, t0: t, loop: !!opts.loop, done: false,
        stop(fade = 0.05) {
          if (v.done) return;
          v.done = true;
          const now = ac.currentTime;
          g.gain.cancelScheduledValues(now);
          g.gain.setValueAtTime(g.gain.value, now);
          g.gain.linearRampToValueAtTime(0, now + fade);
          try {
            src.stop(now + fade + 0.01);
          } catch { /* ignore */ }
        },
        setVolume(x, tc = 0.05) {
          g.gain.setTargetAtTime(x, ac.currentTime, tc);
        },
        setPosition(p) {
          if (!panner || !p) return;
          panner.positionX.value = p.x;
          panner.positionY.value = p.y ?? 1;
          panner.positionZ.value = p.z;
        },
      };
      if (opts.duration) {
        g.gain.setValueAtTime(opts.volume ?? 1, t + Math.max(0, opts.duration - 0.35));
        g.gain.linearRampToValueAtTime(0, t + opts.duration);
        src.stop(t + opts.duration + 0.02);
      }
      src.onended = () => {
        v.done = true;
        const i = voices.indexOf(v);
        if (i >= 0) voices.splice(i, 1);
        try {
          g.disconnect();
          panner?.disconnect();
        } catch { /* ignore */ }
      };
      voices.push(v);
      return v;
    },
    setVolume(channel, v) {
      if (!(channel in vol)) return;
      vol[channel] = Math.max(0, Math.min(1, Number(v) || 0));
      applyVolumes();
      onSettings?.({ ...vol });
    },
    getVolume: (channel) => vol[channel],
    duck(amount = 0.7) {
      duckTarget = amount;
    },
    setAmbienceMuffle(freq) {
      if (ambLP) ambLP.frequency.setTargetAtTime(freq, ac.currentTime, 0.4);
    },
    engineInput(id, data) {
      if (!audio.ready) return;
      let e = engines.get(id);
      if (!data) {
        if (e) {
          e.voice.stop(0.5);
          engines.delete(id);
        }
        return;
      }
      const preset = presetFor(data.model || data.vehicle?.type || data.vehicle || data.class);
      if (e && e.voice.preset !== preset) {
        e.voice.stop(0.2);
        e = null;
      }
      if (!e) {
        if (engines.size >= 5) return;
        e = { voice: createEngineVoice(ac, bank, buses.sfx, preset, { spatial: !!data.spatial }), last: 0 };
        engines.set(id, e);
      }
      e.last = ac.currentTime;
      // gear changes reported by the vehicle: torque-cut dip on upshifts, blip on downshifts
      if (data.gear != null) {
        if (e.gear != null && data.gear !== e.gear && data.gear > 0 && e.gear > 0) {
          const up = data.gear > e.gear;
          e.voice.shift(up);
          if (id === 'player' && up && (data.throttle ?? 0) > 0.4) audio.play('shift', { volume: 0.22, rate: 0.95 + Math.random() * 0.1, priority: 1 });
        }
        e.gear = data.gear;
      }
      // vehicles report a generic 850-6800 rpm band: map it onto this engine's own range
      if (data.rpm != null && !data.nativeRpm) {
        const P = e.voice.params;
        data = { ...data, rpm: P.idle + Math.min(1.05, Math.max(0, (data.rpm - 850) / 5950)) * (P.max - P.idle) };
      }
      e.voice.set(data);
      if (data.spatial && data.position) e.voice.setPosition(data.position);
      if (id === 'player') {
        const slip = data.slip ?? data.skid ?? data.drift;
        if (slip != null) audio.skid(slip, data.speed);
      }
    },
    /** Cash-register roll-up for a payout: accelerating coin ticks, then the drawer chime. */
    payout(amount = 100) {
      if (!audio.ready || !(amount > 0)) return;
      const n = Math.max(5, Math.min(16, Math.round(Math.log2(amount / 8) * 2.6)));
      let t = 0.05;
      for (let i = 0; i < n; i++) {
        audio.play('payTick', { channel: 'ui', delay: t, volume: 0.32 + 0.3 * (i / n), rate: 1 + i * 0.025, priority: 2 });
        t += Math.max(0.035, 0.11 * (1 - i / n));
      }
      audio.play('payDone', { channel: 'ui', delay: t + 0.04, volume: 0.75, priority: 3 });
    },
    skid(slip, speed = 10) {
      if (!audio.ready) return;
      if (!skid) skid = createSkidVoice(ac, bank, buses.sfx);
      skid.set(slip, speed);
    },
    footstep(surface, intensity = 0.7, position = null) {
      if (!audio.ready) return;
      const surf = bank.has(`step_${surface}_0`) ? surface : 'brick';
      let v = Math.floor(Math.random() * 4);
      if (`${surf}${v}` === lastVariant) v = (v + 1) % 4;
      lastVariant = `${surf}${v}`;
      const p = position || ctx.player?.position;
      audio.play(`step_${surf}_${v}`, {
        position: p ? { x: p.x, y: (p.y ?? 0) + 0.05, z: p.z } : null,
        volume: (0.32 + 0.4 * Math.min(1, intensity)) * (ctx.weather?.wetness > 0.4 && surf !== 'grass' ? 1.1 : 1),
        rate: 0.92 + Math.random() * 0.16,
        refDistance: 3,
        priority: 1,
      });
    },
    music: {
      _impl: null,
      _attach(m) {
        this._impl = m;
        if (wantMusic) m.play(wantMusic);
      },
      play(name) {
        wantMusic = name;
        this._impl?.play(name);
      },
      stop(fade) {
        wantMusic = null;
        this._impl?.stop(fade);
      },
      stinger(kind) {
        this._impl?.stinger(kind);
      },
      get current() {
        return this._impl?.current || wantMusic;
      },
    },
    lateUpdate(dt) {
      if (!audio.ready) return;
      const cam = ctx.engine.camera;
      cam.matrixWorld.decompose(_m, _q, _u);
      _f.set(0, 0, -1).applyQuaternion(cam.quaternion);
      _u.set(0, 1, 0).applyQuaternion(cam.quaternion);
      const L = ac.listener;
      if (L.positionX) {
        L.positionX.value = _m.x;
        L.positionY.value = _m.y;
        L.positionZ.value = _m.z;
        L.forwardX.value = _f.x;
        L.forwardY.value = _f.y;
        L.forwardZ.value = _f.z;
        L.upX.value = _u.x;
        L.upY.value = _u.y;
        L.upZ.value = _u.z;
      } else {
        L.setPosition(_m.x, _m.y, _m.z);
        L.setOrientation(_f.x, _f.y, _f.z, _u.x, _u.y, _u.z);
      }
      const fp = ctx.player?.active !== false ? ctx.player?.position : null;
      const lp = fp || ctx.focus || _m;
      audio.listenerPos.x = lp.x;
      audio.listenerPos.y = _m.y;
      audio.listenerPos.z = lp.z;
      // warm the sound bank a little each frame
      if (warmIdx < WARM.length) bank.get(WARM[warmIdx++]);
      // ducking (dialogue / menus) and pause
      duckLevel += (duckTarget - duckLevel) * Math.min(1, dt * 3);
      buses.duck.gain.setTargetAtTime(duckLevel * pauseLevel, ac.currentTime, 0.05);
      updateVehicle(dt);
      updateFootsteps(dt);
      ambience.update(dt, ctx);
      // retire engine voices that stopped receiving input
      for (const [id, e] of engines) {
        if (ac.currentTime - e.last > 0.6) {
          e.voice.stop(0.5);
          engines.delete(id);
        }
      }
    },
    startAmbience() {
      ambience?.start();
    },
    dispose() {
      music?.dispose();
      for (const v of voices) v.stop(0.01);
      ac?.close?.();
    },
  };

  function applyVolumes() {
    if (!ac) return;
    const t = ac.currentTime;
    const c = (v) => v * v;
    master.gain.setTargetAtTime(c(vol.master), t, 0.03);
    buses.sfx.gain.setTargetAtTime(c(vol.sfx), t, 0.03);
    buses.ui.gain.setTargetAtTime(c(vol.sfx) * 0.8, t, 0.03);
    buses.music.gain.setTargetAtTime(c(vol.music) * 0.55, t, 0.03);
    buses.ambience.gain.setTargetAtTime(c(vol.ambience), t, 0.03);
  }

  function vehiclePos(v) {
    return v?.position || v?.object?.position || v?.mesh?.position || v?.group?.position || (typeof v?.x === 'number' ? v : null);
  }
  function vehicleSpeed(v) {
    if (!v) return 0;
    if (typeof v.speedMph === 'number' && v === ctx.vehicles?.current) return v.speedMph * 0.44704;
    if (typeof v.v === 'number') return Math.abs(v.v);
    if (typeof v.speed === 'number') return Math.abs(v.speed);
    const vel = v.velocity || v.linvel || v.body?.linvel?.() || v.rigidBody?.linvel?.();
    return vel ? Math.hypot(vel.x, vel.z) : 0;
  }

  function updateVehicle() {
    const v = ctx.vehicles?.current;
    const now = ac.currentTime;
    if (v) {
      if (now - lastEngineEvt > 0.5) {
        // vehicles system doesn't report engine state: derive it
        const speed = vehicleSpeed(v);
        audio.engineInput('player', { speed, throttle: ctx.input?.throttle?.() ?? 0, rpm: v.rpm, gear: v.gear, model: v.type || v.kind || v.model });
        const vel = v.velocity || v.body?.linvel?.() || v.rigidBody?.linvel?.();
        if (vel && Math.abs(speed) > 3 && typeof v.heading === 'number') {
          const rx = Math.cos(v.heading), rz = -Math.sin(v.heading);
          const lat = Math.abs(vel.x * rx + vel.z * rz) / Math.max(1, Math.hypot(vel.x, vel.z));
          audio.skid(lat, speed);
        }
      }
      // tire squeal follows vehicle:skid events and fades as soon as they stop
      if (skidOn && now - lastSkidEvt > 0.15) {
        skidOn = false;
        skid?.set(0, 0);
      }
      const hornDown = !ctx.ui?.modalOpen && ctx.input?.down?.('horn');
      const preset = presetFor(v.type || v.kind || v.model);
      if (hornDown && !horn) {
        if (preset === 'duckboat') {
          audio.play('quack', { volume: 0.9 });
          horn = { stop() {} };
        } else if (/police/.test(String(v.type))) {
          horn = audio.play('siren', { loop: true, volume: 0.6, priority: 3 });
        } else {
          const name = { taxi: 'hornTaxi', diesel: 'hornTruck', scooter: 'hornScooter', sports: 'hornSports' }[preset] || 'hornCar';
          horn = audio.play(name, { loop: true, volume: 0.75, priority: 3 });
        }
        ctx.events.emit('audio:horn', { vehicle: v });
      } else if (!hornDown && horn) {
        horn.stop?.(0.06);
        horn = null;
      }
    } else {
      if (horn) {
        horn.stop?.(0.06);
        horn = null;
      }
      if (skid) skid.set(0, 0);
    }
    // traffic engines: up to 3 nearest AI vehicles within 45 m
    const list = ctx.traffic?.vehicles || ctx.traffic?.cars || ctx.traffic?.agents || ctx.traffic?.list;
    if (list && (list.length || list.size)) {
      const p = audio.listenerPos;
      const near = [];
      for (const car of list) {
        const cp = vehiclePos(car);
        if (!cp || car === v) continue;
        const d = Math.hypot(cp.x - p.x, cp.z - p.z);
        if (d < 45) near.push([d, car, cp]);
      }
      near.sort((a, b) => a[0] - b[0]);
      for (let i = 0; i < Math.min(3, near.length); i++) {
        const [, car, cp] = near[i];
        audio.engineInput(`traffic${i}`, { speed: vehicleSpeed(car), throttle: 0.3, model: car.type || car.model, spatial: true, position: { x: cp.x, y: 0.6, z: cp.z } });
      }
    }
  }

  function updateFootsteps(dt) {
    const pl = ctx.player;
    if (!pl || pl.active === false || ctx.vehicles?.current) return;
    if (ac.currentTime - lastStepEvt < 1.5) return; // characters system emits its own footsteps
    const vel = pl.velocity;
    const sp = vel ? Math.hypot(vel.x, vel.z) : 0;
    if (sp < 0.6 || pl.grounded === false) {
      stride = 0.15;
      return;
    }
    stride -= dt * (sp > 4 ? 3.1 : 1.85) * Math.min(1.4, sp / (sp > 4 ? 6 : 2.6));
    if (stride <= 0) {
      stride += 1;
      audio.footstep(surfaceAt(pl.position.x, pl.position.z, ctx.world), sp > 4 ? 1 : 0.55, pl.position);
    }
  }

  // ---- event wiring ------------------------------------------------------------------------------
  const ev = ctx.events;
  ev.on('vehicle:engine', (d) => {
    if (!d || !audio.ready) return;
    const v = d.vehicle || d.v;
    if (v && ctx.vehicles?.current && v !== ctx.vehicles.current) {
      const p = d.position || vehiclePos(v);
      if (p) audio.engineInput(`ai_${v.id ?? 'x'}`, { ...d, spatial: true, position: p });
      return;
    }
    lastEngineEvt = ac.currentTime;
    audio.engineInput('player', d);
  });
  ev.on('vehicle:skid', (d) => {
    if (!audio.ready) return;
    lastSkidEvt = ac.currentTime;
    skidOn = true;
    // vehicles report intensity 0..1; older callers pass slip/amount
    const s = d?.intensity != null ? 0.2 + d.intensity * 1.1 : d?.slip ?? d?.amount ?? 0;
    audio.skid(s, d?.speed ?? vehicleSpeed(d?.vehicle || ctx.vehicles?.current) ?? 10);
  });
  ev.on('vehicle:collision', (d) => {
    if (!audio.ready) return;
    // intensity = impact delta-v in m/s (vehicles system); impulse/strength from older callers
    const dv = d?.intensity != null ? Number(d.intensity) : Math.abs(Number(d?.impulse ?? d?.strength ?? d?.force ?? 10) || 0) / 2.5;
    if (!(dv > 0.6)) return;
    const prop = d?.other === 'prop';
    const level = prop || dv < 4 ? 0 : dv < 9 ? 1 : 2;
    const p = d?.point || d?.position || vehiclePos(d?.vehicle) || vehiclePos(ctx.vehicles?.current);
    const pos = p ? { x: p.x, y: p.y ?? 0.8, z: p.z } : null;
    audio.play(`crash${level}`, { position: pos, volume: Math.min(1, 0.3 + dv / 14), rate: (prop ? 1.15 : 0.92) + Math.random() * 0.16, refDistance: 8, priority: 2 });
    if (level === 2 && dv > 14) audio.play('crash1', { position: pos, volume: 0.5, rate: 0.7, refDistance: 8, priority: 2, offset: 0.02 });
  });
  ev.on('vehicle:horn', (d) => {
    // the player's horn is a held loop driven by the horn input (see updateVehicle)
    if (!d || d.source === 'player' || d.vehicle === ctx.vehicles?.current) return;
    const p = d.position || vehiclePos(d.vehicle);
    const pr = presetFor(d.model || d.vehicle?.type || d.vehicle);
    audio.play(pr === 'diesel' ? 'hornTruck' : pr === 'taxi' ? 'hornTaxi' : 'hornCar', { position: p, volume: 0.7, duration: d.duration || 0.32 + Math.random() * 0.4, refDistance: 10 });
  });
  ev.on('vehicle:enter', () => audio.play('engineStart', { volume: 0.7 }));
  ev.on('vehicle:exit', () => audio.engineInput('player', null));
  ev.on('player:footstep', (d) => {
    if (!audio.ready) return;
    lastStepEvt = ac.currentTime;
    const p = d?.position || ctx.player?.position;
    const surf = d?.surface || (p ? surfaceAt(p.x, p.z, ctx.world) : 'brick');
    audio.footstep(surf, d?.intensity ?? (d?.speed > 4 || d?.running ? 1 : 0.55), p);
  });
  for (const [e, s] of [['ui:click', 'click'], ['ui:hover', 'hover'], ['ui:back', 'back'], ['ui:open', 'blip'], ['ui:close', 'back'], ['ui:deny', 'deny']]) {
    ev.on(e, () => audio.play(s, { channel: 'ui', priority: 4 }));
  }
  ev.on('game:pause', () => {
    pauseLevel = 0.35;
  });
  ev.on('game:resume', () => {
    pauseLevel = 1;
  });

  // first user gesture unlocks audio (autoplay policy)
  const gesture = () => {
    if (audio.unlock()) {
      for (const e of ['pointerdown', 'keydown', 'touchstart']) removeEventListener(e, gesture, true);
    }
  };
  for (const e of ['pointerdown', 'keydown', 'touchstart']) addEventListener(e, gesture, true);
  // automatic UI click/hover sounds for any button in the UI layer (gameplay menus play their own)
  let hoverT = 0;
  const uiEl = (t) => t?.closest?.('#ui-root button, #ui-root [role="button"], #ui-root .btn, #ui-root a[href]');
  addEventListener('pointerdown', (e) => {
    const el = uiEl(e.target);
    if (el && !el.closest('#wfg')) audio.play('click', { channel: 'ui', priority: 4 });
  }, true);
  addEventListener('pointerover', (e) => {
    const el = uiEl(e.target);
    const now = performance.now();
    if (el && !el.closest('#wfg') && now - hoverT > 70) {
      hoverT = now;
      audio.play('hover', { channel: 'ui', priority: 4, volume: 0.6 });
    }
  }, true);
  document.addEventListener('visibilitychange', () => {
    if (!ac) return;
    if (document.hidden) ac.suspend?.();
    else ac.resume?.();
  });
  return audio;
}
