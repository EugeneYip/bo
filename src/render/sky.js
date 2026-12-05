import * as THREE from 'three';
import { Sky } from 'three/addons/objects/Sky.js';

// PLACEHOLDER sky / sun / time-of-day. Owned by the lighting & atmosphere agent, who will
// replace internals. Public contract (keep stable):
//   ctx.sky.setTime(hours)    0..24
//   ctx.sky.hours             current time
//   ctx.sky.sunDir            THREE.Vector3 (normalized, pointing TO the sun)
//   ctx.sky.sun               THREE.DirectionalLight (casts shadows, follows player)
//   ctx.sky.nightFactor       0 (day) .. 1 (full night) — used by windows/streetlights
//   ctx.sky.timeScale         game minutes per real second (default 1 → 24 min days)
//   event 'time:changed'      (hours)

const BOSTON_LAT = 42.36 * (Math.PI / 180);

export function createSky(ctx) {
  const { scene } = ctx.engine;
  const sky = new Sky();
  sky.scale.setScalar(10000);
  scene.add(sky);
  const u = sky.material.uniforms;
  u.turbidity.value = 4;
  u.rayleigh.value = 1.4;
  u.mieCoefficient.value = 0.004;
  u.mieDirectionalG.value = 0.82;

  const hemi = new THREE.HemisphereLight(0xbfd8ff, 0x6b5a48, 0.9);
  scene.add(hemi);
  const sun = new THREE.DirectionalLight(0xfff1dd, 3.2);
  sun.castShadow = true;
  const q = ctx.quality.settings;
  sun.shadow.mapSize.set(q.shadowMapSize, q.shadowMapSize);
  const d = q.shadowDistance / 2;
  Object.assign(sun.shadow.camera, { left: -d, right: d, top: d, bottom: -d, near: 1, far: 800 });
  sun.shadow.bias = -0.0004;
  sun.shadow.normalBias = 0.6;
  scene.add(sun, sun.target);

  scene.fog = new THREE.FogExp2(0xc9d6e3, 0.0011 * q.fogDensityScale);

  const api = {
    name: 'sky',
    hours: 16,
    timeScale: 1,
    sunDir: new THREE.Vector3(),
    sun,
    hemi,
    nightFactor: 0,
    frozen: false,
    setTime(h) {
      api.hours = ((h % 24) + 24) % 24;
      apply();
      ctx.events.emit('time:changed', api.hours);
    },
    update(dt) {
      if (!api.frozen && dt > 0) {
        api.hours = (api.hours + (dt * api.timeScale) / 60) % 24;
        apply();
      }
      // shadow camera follows the focus point
      const f = ctx.focus || ctx.engine.camera.position;
      sun.target.position.set(f.x, 0, f.z);
      sun.position.copy(sun.target.position).addScaledVector(api.sunDir, 400);
    },
  };

  function apply() {
    const h = api.hours;
    // simple solar model. The game is set in mid-October (fall foliage): declination ≈ -9°,
    // solar noon ≈ 12:45 EDT, so sunset lands near 18:15 and golden hour around 17:00–18:00.
    const decl = -9 * (Math.PI / 180);
    const ha = ((h - 12.75) / 12) * Math.PI;
    const sinEl = Math.sin(BOSTON_LAT) * Math.sin(decl) + Math.cos(BOSTON_LAT) * Math.cos(decl) * Math.cos(ha);
    const el = Math.asin(sinEl);
    const az = Math.atan2(Math.sin(ha), Math.cos(ha) * Math.sin(BOSTON_LAT) - Math.tan(decl) * Math.cos(BOSTON_LAT));
    // az: 0 = south, + = west. Convert to world: south = +z, west = -x
    const cosEl = Math.cos(el);
    api.sunDir.set(-Math.sin(az) * cosEl, Math.sin(el), Math.cos(az) * cosEl).normalize();
    u.sunPosition.value.copy(api.sunDir);
    const day = THREE.MathUtils.smoothstep(sinEl, -0.12, 0.15);
    api.nightFactor = 1 - day;
    const warm = 1 - THREE.MathUtils.smoothstep(sinEl, 0.02, 0.35);
    sun.intensity = 3.4 * THREE.MathUtils.smoothstep(sinEl, -0.02, 0.12);
    sun.color.setRGB(1, 0.93 - warm * 0.35, 0.85 - warm * 0.55);
    hemi.intensity = 0.15 + 0.85 * day;
    hemi.color.setRGB(0.55 + 0.2 * day, 0.62 + 0.25 * day, 0.85 + 0.15 * day).multiplyScalar(day * 0.9 + 0.1);
    scene.fog.color.setRGB(0.05 + 0.75 * day, 0.07 + 0.78 * day, 0.12 + 0.8 * day).lerp(new THREE.Color(1, 0.72, 0.5), warm * day * 0.35);
    ctx.engine.renderer.toneMappingExposure = 0.75 + 0.35 * day;
  }

  api.setTime(16);
  return api;
}
