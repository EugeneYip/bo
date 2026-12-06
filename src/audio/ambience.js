// City ambience bed: looping layers (traffic, wind, harbor water, crowd murmur, leaves, crickets,
// rain, sidewalk-cafe chatter, the ballpark crowd, rain on roofs) mixed from the listener's
// surroundings, district, hour and weather 4x a second, plus scheduled one-shot events (birds on the
// Common and in parks with a dawn chorus, gulls and the foghorn by the harbor, cheers near the
// ballpark, distant horns and sirens) and the Old North Church bells on the hour.
import { nearestRoad, distToPark, distToWater, districtAt } from '../game/geo.js';
import { LANDMARKS } from '../world/mapdata.js';
import { mulberry32 } from '../core/rng.js';

const DENSITY = { downtown: 1, financial: 0.8, northend: 0.95, chinatown: 0.9, backbay: 0.75, copley: 0.8, govcenter: 0.6, beaconhill: 0.45, seaport: 0.6, kenmore: 0.7, fenway: 0.6, westend: 0.4, southend: 0.5, cambridge: 0.5, charlestown: 0.35 };
const ROAD_W = { highway: 1, boulevard: 0.9, avenue: 0.85, bridge: 0.9, street: 0.6, lane: 0.25 };
const CHURCH = LANDMARKS.find((l) => l.id === 'oldnorthchurch')?.pos || { x: 735, z: -615 };
const BALLPARK = LANDMARKS.find((l) => l.id === 'fenwaypark')?.pos || { x: -1492, z: 231 };
// sidewalk-cafe density per district (North End is the loudest)
const CAFE = { northend: 1, backbay: 0.55, copley: 0.45, chinatown: 0.5, beaconhill: 0.35, downtown: 0.3, southend: 0.45, cambridge: 0.4, seaport: 0.3, kenmore: 0.35 };
const BIRDS = { common: 1, beaconhill: 0.35, backbay: 0.3, cambridge: 0.35, charlestown: 0.3, southend: 0.25 };
const BELL_SCALE = [1, 0.8909, 0.7937, 0.7492, 0.6674, 0.5946, 0.5297, 0.5]; // descending major scale, 8 bells

export function createAmbience(audio) {
  const { ac, bank } = audio;
  const bus = audio.buses.ambience;
  const rng = mulberry32(4242);
  const layers = {};
  const names = ['traffic', 'wind', 'water', 'crowd', 'leaves', 'crickets', 'rain', 'cafe', 'stadium', 'roofrain'];
  const CORE = 7; // built progressively after unlock; the rest when a district first needs them
  const base = { traffic: 0.55, wind: 0.35, water: 0.5, crowd: 0.45, leaves: 0.3, crickets: 0.22, rain: 0.6, cafe: 0.42, stadium: 0.5, roofrain: 0.5 };
  let built = 0;
  let mixT = 0;
  let lastHour = null;
  let lastHrs = 0;
  let bellQueue = [];
  const timers = { bird: 2, gull: 4, horn: 6, siren: 40, fog: 12, cheer: 15 };
  const env = { traffic: 0, park: 0, water: 0, harbor: 0, crowd: 0, night: 0, wind: 0, rain: 0, cafe: 0, stadium: 0, birds: 0, fog: 0, hour: 12, district: null, inCar: false };

  function buildLayer(name) {
    const buf = bank.get(`amb_${name}`);
    const g = new GainNode(ac, { gain: 0 });
    g.connect(bus);
    // two decorrelated copies panned apart give a wide stereo bed from one mono loop
    for (const [pan, off] of [[-0.65, 0], [0.65, buf.duration * 0.47]]) {
      const s = new AudioBufferSourceNode(ac, { buffer: buf, loop: true, playbackRate: pan < 0 ? 1 : 0.985 });
      const p = new StereoPannerNode(ac, { pan });
      s.connect(p).connect(g);
      s.start(ac.currentTime + 0.05, off);
    }
    layers[name] = g;
  }

  function strike(at, rate, vol, dur) {
    bellQueue.push({ at, rate, vol, dur });
  }

  const amb = {
    env,
    layers,
    /** Build layers progressively (one per call) so the first frames after unlock stay smooth. */
    warm() {
      if (built < CORE) buildLayer(names[built++]);
      return built >= CORE;
    },
    ringHour(hour) {
      const h = ((Math.round(hour) + 11) % 12) + 1;
      const t0 = audio.time;
      // a quick round on the eight bells, then the hour on the tenor
      for (let r = 0; r < 2; r++) for (let b = 0; b < 8; b++) strike(t0 + (r * 8 + b) * 0.32, 1 / BELL_SCALE[7 - b] * 0.5, 0.55, 2.6);
      for (let k = 0; k < h; k++) strike(t0 + 5.6 + k * 2.3, 0.5, 1, 6.5);
      const d = Math.hypot(audio.listenerPos.x - CHURCH.x, audio.listenerPos.z - CHURCH.z);
      audio.ctx.events.emit('audio:bells', { hour: h, distance: d });
    },
    update(dt, ctx) {
      // church bells: on every in-game hour
      const hrs = ctx.sky?.hours;
      if (typeof hrs === 'number') {
        const H = Math.floor(hrs);
        // ring only when the clock ticks naturally past the hour (not on setTime jumps)
        if (lastHour !== null && H !== lastHour && (H - lastHour + 24) % 24 === 1 && Math.abs(hrs - lastHrs) < 0.25) amb.ringHour(H % 24);
        lastHour = H;
        lastHrs = hrs;
      }
      for (let i = bellQueue.length - 1; i >= 0; i--) {
        const b = bellQueue[i];
        if (audio.time >= b.at) {
          bellQueue.splice(i, 1);
          audio.play('churchBell', { position: { x: CHURCH.x, y: 45, z: CHURCH.z }, rate: b.rate, volume: b.vol, refDistance: 140, rolloff: 0.75, maxDistance: 4000, airAbsorb: true, duration: b.dur, priority: 3, channel: 'ambience' });
        }
      }
      if (!built) return;
      amb.warm();
      mixT -= dt;
      if (mixT > 0) return;
      mixT = 0.25;
      const p = audio.listenerPos;
      const camY = ctx.engine.camera.position.y;
      env.night = ctx.sky?.nightFactor ?? 0;
      const hr = (env.hour = typeof ctx.sky?.hours === 'number' ? ctx.sky.hours : 12);
      const lateNight = hr < 5 || hr > 23.5 ? 1 : 0;
      const rush = (hr > 7 && hr < 9.5) || (hr > 16 && hr < 18.5) ? 1.15 : 1;
      const dawn = Math.max(0, 1 - Math.abs(hr - 6.5) / 1.5); // dawn chorus 5:00-8:00
      const r = nearestRoad(p.x, p.z);
      const edge = r ? Math.max(0, r.d - r.seg.half) : 120;
      const trafficCount = ctx.traffic ? Math.sqrt(Math.min(2, (ctx.traffic.count ?? ctx.traffic.cars?.length ?? 40) / 40)) : 1;
      env.traffic = Math.max(0.18, 1 - edge / 90) * (r ? ROAD_W[r.seg.type] ?? 0.6 : 0.3) * (1 - 0.4 * env.night) * trafficCount * rush;
      env.park = Math.max(0, 1 - distToPark(p.x, p.z) / 45);
      const dw = distToWater(p.x, p.z);
      env.water = Math.max(0, 1 - dw / 70);
      env.harbor = Math.max(0, 1 - distToWater(p.x, p.z, ['harbor', 'fortpoint']) / 220);
      const d = districtAt(p.x, p.z);
      env.district = d?.id || null;
      let crowd = (DENSITY[d?.id] ?? 0.25) * (1 - 0.55 * env.night) * (1 - 0.6 * lateNight);
      // cafes: open from breakfast into the evening, busiest at lunch and dinner
      const open = hr > 7 && hr < 23 ? 0.55 + 0.45 * Math.max(Math.exp(-(((hr - 12.5) / 1.6) ** 2)), Math.exp(-(((hr - 19.5) / 1.8) ** 2))) : 0.08;
      env.cafe = (CAFE[d?.id] ?? 0) * open * (1 - Math.min(1, edge / 60) * 0.3);
      // the ballpark: heard for ~450 m, loudest on game nights
      const bp = Math.hypot(p.x - BALLPARK.x, p.z - BALLPARK.z);
      const gameOn = hr > 18.5 && hr < 22.5 ? 1 : hr > 12.5 && hr < 16 ? 0.7 : 0.18;
      env.stadium = Math.max(0, 1 - bp / 450) ** 1.5 * gameOn;
      env.birds = Math.max(env.park, BIRDS[d?.id] ?? 0.06) * (1 - env.night) * (1 + dawn * 1.5);
      if (ctx.peds?.nearest) {
        try {
          const n = ctx.peds.nearest(p, 25);
          const count = Array.isArray(n) ? n.length : n ? 1 : 0;
          crowd = Math.min(1, crowd * 0.4 + count / 8);
        } catch { /* ignore */ }
      }
      env.crowd = crowd * (1 - env.park * 0.6);
      const w = ctx.weather;
      const wname = w?.current || w?.name || w?.state || w?.type || 'clear';
      env.rain = (w?.precipitation ?? (wname === 'rain' ? 1 : 0)) * (wname === 'snow' ? 0.15 : 1);
      env.fog = wname === 'fog' ? 1 : wname === 'rain' || wname === 'cloudy' ? 0.35 : 0;
      env.wind = 0.14 + Math.min(0.5, Math.max(0, (camY - 12) / 80)) + env.water * 0.12 + (wname === 'snow' ? 0.25 : 0) + env.rain * 0.2;
      env.inCar = !!ctx.vehicles?.current;
      const car = env.inCar ? 0.55 : 1;
      const target = {
        traffic: env.traffic * car,
        wind: env.wind * (env.inCar ? 0.4 : 1),
        water: env.water * car,
        crowd: env.crowd * car,
        leaves: env.park * (1 - env.night * 0.5) * 0.8 * car,
        crickets: env.park * env.night * car,
        rain: env.rain * (env.inCar ? 0.35 : 1),
        cafe: env.cafe * car * (1 - env.rain * 0.6),
        stadium: env.stadium * car,
        // rain drumming on roofs/awnings on foot, on the car roof when driving
        roofrain: env.rain * (env.inCar ? 1.1 : 0.45 + 0.4 * Math.min(1, DENSITY[d?.id] ?? 0.3)),
      };
      let lazy = false;
      for (const n of names) {
        // district layers are synthesized on first need, one per mix tick
        if (!layers[n] && !lazy && target[n] > 0.02) {
          buildLayer(n);
          lazy = true;
        }
        layers[n]?.gain.setTargetAtTime(base[n] * target[n], ac.currentTime, 0.6);
      }
      audio.setAmbienceMuffle(env.inCar ? 2600 : 18000);
      // one-shot events
      const day = 1 - env.night;
      const evt = (key, rate) => {
        timers[key] -= 0.25 * rate;
        return timers[key] <= 0;
      };
      const around = (rmin, rmax, y = 6) => {
        const a = rng() * Math.PI * 2, dd = rmin + rng() * (rmax - rmin);
        return { x: p.x + Math.cos(a) * dd, y, z: p.z + Math.sin(a) * dd };
      };
      if (evt('bird', env.birds * (1 - env.rain * 0.8) + 0.04 * day)) {
        timers.bird = 0.8 + rng() * 2.6;
        audio.play(`chirp${Math.floor(rng() * 4)}`, { position: around(6, 35, 4 + rng() * 6), volume: 0.35 + rng() * 0.3, rate: 0.9 + rng() * 0.25, channel: 'ambience', refDistance: 6, priority: 0 });
      }
      if (evt('gull', env.harbor + env.water * 0.35)) {
        timers.gull = 3 + rng() * 7;
        audio.play(`gull${Math.floor(rng() * 3)}`, { position: around(20, 70, 12 + rng() * 15), volume: 0.45 + rng() * 0.3, rate: 0.92 + rng() * 0.16, channel: 'ambience', refDistance: 14, priority: 0 });
      }
      if (evt('horn', env.traffic * 0.8)) {
        timers.horn = 6 + rng() * 14;
        audio.play(rng() < 0.7 ? 'hornDistant' : 'hornDistant2', { position: around(60, 200, 2), volume: 0.4 + rng() * 0.3, rate: 0.9 + rng() * 0.2, channel: 'ambience', refDistance: 25, airAbsorb: true, priority: 0 });
      }
      if (evt('fog', env.harbor > 0.2 ? env.harbor * (0.4 + env.fog + env.night * 0.5) : 0)) {
        timers.fog = 30 + rng() * 40;
        audio.play('foghorn', { position: around(420, 700, 8), volume: 0.75, channel: 'ambience', refDistance: 120, rolloff: 0.8, maxDistance: 3000, airAbsorb: true, priority: 1 });
      }
      if (evt('cheer', env.stadium > 0.08 ? env.stadium * 1.5 : 0)) {
        timers.cheer = 14 + rng() * 30;
        audio.play('cheer', { position: { x: BALLPARK.x, y: 25, z: BALLPARK.z }, volume: 0.6 + rng() * 0.3, rate: 0.95 + rng() * 0.1, channel: 'ambience', refDistance: 90, rolloff: 0.9, airAbsorb: true, priority: 0 });
      }
      if (evt('siren', 0.4 + env.traffic)) {
        timers.siren = 70 + rng() * 120;
        audio.play('siren', { position: around(250, 500, 5), volume: 0.5, channel: 'ambience', refDistance: 60, airAbsorb: true, priority: 0 });
      }
    },
    start() {
      if (!built) amb.warm();
    },
  };
  return amb;
}
