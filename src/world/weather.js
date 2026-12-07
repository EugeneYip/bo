import * as THREE from 'three';
import { getNoiseTexture } from '../render/noise.js';

// Weather: clear / cloudy / rain / snow / fog with smooth transitions.
//   ctx.weather.set(name, instant?)   ctx.weather.current   ctx.weather.wetness 0..1
//   ctx.weather.precipitation 0..1    ctx.weather.wind (strength multiplier)
// Drives the sky (cloud cover, overcast, haze), fog density, rain streaks / snowfall around the
// camera, water ripples, foliage wind and a global wet-surface look (darker albedo, glossy
// up-facing surfaces, puddles) patched into scene materials while it rains. Opt a material out
// with material.userData.noWet = true. Views without a `weather` key reset to the default (clear).

const PRESETS = {
  clear: { cover: 0.44, cirrus: 0.1, overcast: 0, fogDensity: 1, fogFalloff: 1, rain: 0, snow: 0, wet: 0, wind: 1 },
  cloudy: { cover: 0.72, cirrus: 0.15, overcast: 0.5, fogDensity: 1.8, fogFalloff: 1, rain: 0, snow: 0, wet: 0, wind: 1.3 },
  rain: { cover: 0.92, cirrus: 0, overcast: 0.88, fogDensity: 3.2, fogFalloff: 1.2, rain: 1, snow: 0, wet: 1, wind: 1.8 },
  snow: { cover: 0.85, cirrus: 0, overcast: 0.72, fogDensity: 3.8, fogFalloff: 1.2, rain: 0, snow: 1, wet: 0.25, wind: 0.6 },
  fog: { cover: 0.55, cirrus: 0, overcast: 0.55, fogDensity: 16, fogFalloff: 3.2, rain: 0, snow: 0, wet: 0.3, wind: 0.4 },
};

const PRECIP_VERT = /* glsl */ `
attribute vec3 aSeed;
uniform float uTime;
uniform vec3 uCenter;
uniform vec3 uBox;
uniform float uSpeed;
uniform vec2 uWind;
uniform float uSnow;
uniform float uLen;
varying vec2 vUv;
varying float vFade;
void main() {
	vUv = position.xy * 0.5 + 0.5;
	vec3 p = aSeed * uBox;
	float t = uTime * uSpeed * (0.85 + 0.3 * fract(aSeed.x * 17.0));
	p.y -= t;
	p.xz += uWind * t / max(uSpeed, 0.1);
	// snow drifts sideways
	p.x += uSnow * sin(uTime * 0.9 + aSeed.z * 40.0) * 0.6;
	p.z += uSnow * cos(uTime * 0.7 + aSeed.x * 40.0) * 0.6;
	// wrap into a box that follows the camera
	p = mod(p - uCenter + uBox * 0.5, uBox) + uCenter - uBox * 0.5;
	vec3 fall = normalize(vec3(uWind.x, -uSpeed, uWind.y));
	vec4 mv = viewMatrix * vec4(p, 1.0);
	vec3 fallV = normalize((viewMatrix * vec4(fall, 0.0)).xyz);
	vec3 side = normalize(cross(fallV, vec3(0.0, 0.0, 1.0)));
	float w = mix(0.012, 0.035, uSnow);
	float l = mix(uLen, 0.035, uSnow);
	mv.xyz += side * position.x * w + fallV * position.y * l;
	float d = -mv.z;
	vFade = smoothstep(0.5, 2.0, d) * (1.0 - smoothstep(uBox.x * 0.32, uBox.x * 0.5, d));
	gl_Position = projectionMatrix * mv;
}`;

const PRECIP_FRAG = /* glsl */ `
varying vec2 vUv;
varying float vFade;
uniform vec3 uColor;
uniform float uSnow;
uniform float uOpacity;
void main() {
	vec2 c = vUv - 0.5;
	float a = uSnow > 0.5 ? smoothstep(0.5, 0.15, length(c)) : smoothstep(0.5, 0.0, abs(c.x)) * smoothstep(0.5, 0.2, abs(c.y));
	gl_FragColor = vec4(uColor * a * vFade * uOpacity, a * vFade * uOpacity);
}`;

export function createWeather(ctx) {
  const { scene, camera } = ctx.engine;
  const s = ctx.quality.settings;
  const state = { ...PRESETS.clear };
  let target = { ...PRESETS.clear };
  const wetU = { value: 0 };
  const noise = getNoiseTexture();

  // ------------------------------------------------------------------ precipitation particles
  const N = Math.round(14000 * (s.particles ?? 1));
  const quad = new THREE.PlaneGeometry(2, 2);
  const geo = new THREE.InstancedBufferGeometry();
  geo.index = quad.index;
  geo.setAttribute('position', quad.attributes.position);
  const seeds = new Float32Array(N * 3);
  // deterministic low-discrepancy seeds (no world-shaping randomness, but keep captures stable)
  for (let i = 0; i < N; i++) {
    seeds[i * 3] = (i * 0.7548776662) % 1;
    seeds[i * 3 + 1] = (i * 0.5698402910) % 1;
    seeds[i * 3 + 2] = (i * 0.3819660113 + 0.5) % 1;
  }
  geo.setAttribute('aSeed', new THREE.InstancedBufferAttribute(seeds, 3));
  geo.instanceCount = 0;
  const pmat = new THREE.ShaderMaterial({
    name: 'wfb-precip',
    vertexShader: PRECIP_VERT,
    fragmentShader: PRECIP_FRAG,
    uniforms: {
      uTime: { value: 0 },
      uCenter: { value: new THREE.Vector3() },
      uBox: { value: new THREE.Vector3(36, 22, 36) },
      uSpeed: { value: 11 },
      uWind: { value: new THREE.Vector2(1.5, 0.8) },
      uSnow: { value: 0 },
      uLen: { value: 0.55 },
      uColor: { value: new THREE.Color(0.75, 0.8, 0.88) },
      uOpacity: { value: 0.35 },
    },
    transparent: true,
    depthWrite: false,
  });
  const precip = new THREE.Mesh(geo, pmat);
  precip.frustumCulled = false;
  precip.renderOrder = 20;
  precip.name = 'precipitation';
  scene.add(precip);

  // ------------------------------------------------------------------ wet surfaces
  const patched = new WeakSet();
  const tideU = { value: ctx.world?.waterLevel ?? -1.2 };
  // [perf] materials are patched at load (prepareMaterials, before the GPU warm-up) so rain onset
  // never recompiles every material in the city. The tide line used to appear only once a rain
  // scan had patched a material; this gate keeps clear-weather frames identical until first wet.
  const tideOnU = { value: 0 };
  let lastScan = -1e9;
  function patchMaterial(m) {
    if (patched.has(m) || m.userData?.noWet || !(m.isMeshStandardMaterial || m.isMeshPhysicalMaterial)) return;
    if (m.transparent || m.alphaTest > 0) return;
    patched.add(m);
    const prev = m.onBeforeCompile;
    const prevKey = m.customProgramCacheKey;
    m.onBeforeCompile = (shader, renderer) => {
      if (prev) prev.call(m, shader, renderer);
      shader.uniforms.uWfbWet = wetU;
      shader.uniforms.uWfbTide = tideU;
      shader.uniforms.uWfbTideOn = tideOnU;
      shader.uniforms.tWfbNoise = { value: noise };
      shader.fragmentShader = shader.fragmentShader
        .replace('void main() {', 'uniform float uWfbWet;\nuniform float uWfbTide;\nuniform float uWfbTideOn;\nuniform sampler2D tWfbNoise;\nvoid main() {')
        .replace(
          '#include <normal_fragment_maps>',
          `#include <normal_fragment_maps>
	#ifdef USE_FOG
	if (uWfbTideOn > 0.5) {
		// tide line: seawalls, piers and embankments are dark, glossy and a little green just
		// above the waterline (always on; ground and streets sit well above it)
		vec3 wfbT = vFogOffset + cameraPosition;
		float wfbTn = texture2D(tWfbNoise, wfbT.xz * 0.11 + wfbT.y * 0.3).r;
		float wfbTide = 1.0 - smoothstep(0.35, 0.95, wfbT.y - uWfbTide + (wfbTn - 0.5) * 0.3);
		wfbTide *= step(uWfbTide - 0.6, wfbT.y);
		if (wfbTide > 0.0) {
			float wfbAlgae = 1.0 - smoothstep(0.0, 0.3, wfbT.y - uWfbTide + (wfbTn - 0.5) * 0.15);
			diffuseColor.rgb *= mix(vec3(1.0), mix(vec3(0.55, 0.52, 0.48), vec3(0.32, 0.38, 0.26), wfbAlgae), wfbTide);
			roughnessFactor = mix(roughnessFactor, 0.28, wfbTide * 0.85);
		}
	}
	if (uWfbWet > 0.001) {
		vec3 wfbWorld = vFogOffset + cameraPosition;
		vec3 wfbN = inverseTransformDirection(normal, viewMatrix);
		float wfbUp = smoothstep(0.55, 0.92, wfbN.y);
		float wfbP = texture2D(tWfbNoise, wfbWorld.xz * 0.045).r * 0.7 + texture2D(tWfbNoise, wfbWorld.xz * 0.21).g * 0.3;
		float wfbPuddle = smoothstep(0.52, 0.62, wfbP) * wfbUp;
		float wfbW = uWfbWet * mix(0.45, 1.0, wfbUp);
		diffuseColor.rgb *= mix(1.0, 0.58, wfbW) * mix(1.0, 0.75, wfbPuddle * uWfbWet);
		roughnessFactor = mix(roughnessFactor, mix(0.22, 0.03, wfbPuddle), wfbW * wfbUp);
	}
	#endif`,
        );
    };
    m.customProgramCacheKey = () => (prevKey ? prevKey.call(m) : '') + '|wfbwet';
    m.needsUpdate = true;
  }
  function scanMaterials() {
    lastScan = ctx.engine.time;
    tideOnU.value = 1;
    scene.traverse((o) => {
      if (!o.isMesh || !o.material) return;
      if (Array.isArray(o.material)) o.material.forEach(patchMaterial);
      else patchMaterial(o.material);
    });
  }

  const api = {
    name: 'weather',
    /** [perf] patch every wet-capable material now (end of boot, before the warm-up compiles). */
    prepareMaterials() {
      const t = lastScan;
      scanMaterials();
      lastScan = t;
      tideOnU.value = state.wet > 0.02 ? 1 : 0;
    },
    current: 'clear',
    wetness: 0,
    precipitation: 0,
    wind: 1,
    presets: PRESETS,
    set(name, instant = false) {
      if (!PRESETS[name]) return;
      api.current = name;
      target = { ...PRESETS[name] };
      if (instant) Object.assign(state, target);
      apply();
    },
    update(dt) {
      if (dt > 0) {
        const k = 1 - Math.exp(-dt * 0.35);
        let diff = 0;
        for (const key in target) {
          const d = target[key] - state[key];
          diff = Math.max(diff, Math.abs(d));
          state[key] = Math.abs(d) < 2e-3 ? target[key] : state[key] + d * k;
        }
        if (diff > 0) apply();
      }
      const u = pmat.uniforms;
      u.uTime.value = ctx.engine.time;
      u.uCenter.value.copy(camera.position);
      // precipitation picks up the ambient light (and lamps at night)
      const amb = ctx.sky?.ambientColor;
      if (amb && precip.visible) u.uColor.value.copy(amb).multiplyScalar(u.uSnow.value ? 2.2 : 1.6).addScalar(0.04 + (ctx.sky.nightFactor || 0) * 0.05);
      const p = Math.max(state.rain, state.snow);
      geo.instanceCount = Math.round(N * Math.min(1, p * 1.2));
      precip.visible = geo.instanceCount > 0;
      if (state.wet > 0.02 && ctx.engine.time - lastScan > 3) scanMaterials();
    },
  };

  function apply() {
    ctx.sky?.setWeather?.({ cover: state.cover, cirrus: state.cirrus, overcast: state.overcast, fogDensity: state.fogDensity, fogFalloff: state.fogFalloff });
    wetU.value = state.wet;
    api.wetness = state.wet;
    api.precipitation = Math.max(state.rain, state.snow);
    api.wind = state.wind;
    ctx.water?.setRain?.(state.rain);
    ctx.vegetation?.setWind?.(state.wind);
    const u = pmat.uniforms;
    const snow = state.snow > state.rain;
    u.uSnow.value = snow ? 1 : 0;
    u.uSpeed.value = snow ? 1.3 : 11;
    u.uWind.value.set(1.5 * state.wind, 0.8 * state.wind);
    u.uOpacity.value = snow ? 0.9 : 0.32;
    if (state.wet > 0.02 && lastScan < 0) scanMaterials();
  }

  ctx.events.on('view:applied', (v) => api.set(v.weather || 'clear', true));
  apply();
  return api;
}
