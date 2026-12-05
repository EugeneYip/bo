// City ambience bed: looping layers (traffic, wind, harbor water, crowd murmur, leaves, crickets,
// rain) mixed from the listener's surroundings 4x a second, plus scheduled one-shot events (birds
// in parks, gulls by the water, distant horns and sirens) and the Old North Church bells on the hour.
import { nearestRoad, distToPark, distToWater, districtAt } from '../game/geo.js';
import { LANDMARKS } from '../world/mapdata.js';
import { mulberry32 } from '../core/rng.js';

const DENSITY = { downtown: 1, financial: 0.8, northend: 0.95, chinatown: 0.9, backbay: 0.75, copley: 0.8, govcenter: 0.6, beaconhill: 0.45, seaport: 0.6, kenmore: 0.7, fenway: 0.6, westend: 0.4, southend: 0.5, cambridge: 0.5, charlestown: 0.35 };
const ROAD_W = { highway: 1, boulevard: 0.9, avenue: 0.85, bridge: 0.9, street: 0.6, lane: 0.25 };
const CHURCH = LANDMARKS.find((l) => l.id === 'oldnorthchurch')?.pos || { x: 735, z: -615 };
const BELL_SCALE = [1, 0.8909, 0.7937, 0.7492, 0.6674, 0.5946, 0.5297, 0.5]; // descending major scale, 8 bells

export function createAmbience(audio) {
  const { ac, bank } = audio;
  const bus = audio.buses.ambience;
  const rng = mulberry32(4242);
  const layers = {};
  const names = ['traffic', 'wind', 'water', 'crowd', 'leaves', 'crickets', 'rain'];
  const base = { traffic: 0.55, wind: 0.35, water: 0.5, crowd: 0.45, leaves: 0.3, crickets: 0.22, rain: 0.6 };
  let built = 0;
  let mixT = 0;
  let lastHour = null;
  let lastHrs = 0;
  let bellQueue = [];
  const timers = { bird: 2, gull: 4, horn: 6, siren: 40 };
  const env = { traffic: 0, park: 0, water: 0, harbor: 0, crowd: 0, night: 0, wind: 0, rain: 0, inCar: false };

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
      if (built < names.length) buildLayer(names[built++]);
      return built >= names.length;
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
      const r = nearestRoad(p.x, p.z);
      const edge = r ? Math.max(0, r.d - r.seg.half) : 120;
      const trafficCount = ctx.traffic ? Math.sqrt(Math.min(2, (ctx.traffic.count ?? ctx.traffic.cars?.length ?? 40) / 40)) : 1;
      env.traffic = Math.max(0.18, 1 - edge / 90) * (r ? ROAD_W[r.seg.type] ?? 0.6 : 0.3) * (1 - 0.4 * env.night) * trafficCount;
      env.park = Math.max(0, 1 - distToPark(p.x, p.z) / 45);
      const dw = distToWater(p.x, p.z);
      env.water = Math.max(0, 1 - dw / 70);
      env.harbor = Math.max(0, 1 - distToWater(p.x, p.z, ['harbor', 'fortpoint']) / 220);
      const d = districtAt(p.x, p.z);
      let crowd = (DENSITY[d?.id] ?? 0.25) * (1 - 0.55 * env.night);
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
      env.rain = w?.precipitation ?? (wname === 'rain' ? 1 : 0);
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
        rain: env.rain,
      };
      for (const n of names) layers[n]?.gain.setTargetAtTime(base[n] * target[n], ac.currentTime, 0.6);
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
      if (evt('bird', env.park * day + 0.08 * day)) {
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
