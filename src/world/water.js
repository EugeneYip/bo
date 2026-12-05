import * as THREE from 'three';
import { Pass, CopyMaterial } from 'postprocessing';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { WATER } from './mapdata.js';
import { pointInPoly } from './geom.js';
import { RNG } from '../core/rng.js';
import { getWaveNormalTexture, getNoiseTexture } from '../render/noise.js';
import { FOG_UNIFORMS } from '../render/chunks.js';

// Charles River, Harbor, Fort Point Channel, Public Garden lagoon and Frog Pond.
// Water is drawn by a post pass after AO so it can read the scene colour + depth:
//   screen-space reflections (High/Ultra; Medium uses fewer steps), sky-cube fallback, Fresnel,
//   animated multi-scale normals, sun/moon glitter, depth-aware refraction & absorption,
//   shoreline foam from a precomputed distance-to-shore field, height fog.
// Surface heights: river/harbor y = world.waterLevel ?? -1.2, ponds y = -0.3
// (URL ?waterlevel=<y> overrides both for checking water on the placeholder ground).
// ctx.water = { level, pondLevel, shoreDistance(x,z), boats, isWater(x,z) }

const BOUNDS = { minX: -1780, maxX: 1520, minZ: -1220, maxZ: 580 };
const SHORE_RES = 4; // metres per texel
const SHORE_MAX = 60;

function buildShoreField() {
  const w = Math.ceil((BOUNDS.maxX - BOUNDS.minX) / SHORE_RES), h = Math.ceil((BOUNDS.maxZ - BOUNDS.minZ) / SHORE_RES);
  const inside = new Uint8Array(w * h);
  const bbs = WATER.map((wt) => {
    let a = Infinity, b = -Infinity, c = Infinity, d = -Infinity;
    for (const p of wt.poly) {
      a = Math.min(a, p.x);
      b = Math.max(b, p.x);
      c = Math.min(c, p.z);
      d = Math.max(d, p.z);
    }
    return { a, b, c, d };
  });
  for (let j = 0; j < h; j++) {
    const z = BOUNDS.minZ + (j + 0.5) * SHORE_RES;
    for (let i = 0; i < w; i++) {
      const x = BOUNDS.minX + (i + 0.5) * SHORE_RES;
      for (let k = 0; k < WATER.length; k++) {
        const bb = bbs[k];
        if (x < bb.a || x > bb.b || z < bb.c || z > bb.d) continue;
        if (pointInPoly(x, z, WATER[k].poly)) {
          inside[j * w + i] = 1;
          break;
        }
      }
    }
  }
  // two-pass chamfer distance (in texels) from the nearest land texel
  const INF = 1e6;
  const dist = new Float32Array(w * h);
  for (let i = 0; i < w * h; i++) dist[i] = inside[i] ? INF : 0;
  const D1 = 1, D2 = Math.SQRT2;
  for (let j = 0; j < h; j++) for (let i = 0; i < w; i++) {
    const k = j * w + i;
    if (!dist[k]) continue;
    let v = dist[k];
    if (i > 0) v = Math.min(v, dist[k - 1] + D1);
    if (j > 0) {
      v = Math.min(v, dist[k - w] + D1);
      if (i > 0) v = Math.min(v, dist[k - w - 1] + D2);
      if (i < w - 1) v = Math.min(v, dist[k - w + 1] + D2);
    }
    dist[k] = v;
  }
  for (let j = h - 1; j >= 0; j--) for (let i = w - 1; i >= 0; i--) {
    const k = j * w + i;
    if (!dist[k]) continue;
    let v = dist[k];
    if (i < w - 1) v = Math.min(v, dist[k + 1] + D1);
    if (j < h - 1) {
      v = Math.min(v, dist[k + w] + D1);
      if (i < w - 1) v = Math.min(v, dist[k + w + 1] + D2);
      if (i > 0) v = Math.min(v, dist[k + w - 1] + D2);
    }
    dist[k] = v;
  }
  const data = new Uint8Array(w * h);
  for (let i = 0; i < w * h; i++) data[i] = Math.round(Math.min(1, (dist[i] * SHORE_RES) / SHORE_MAX) * 255);
  const tex = new THREE.DataTexture(data, w, h, THREE.RedFormat, THREE.UnsignedByteType);
  tex.magFilter = THREE.LinearFilter;
  tex.minFilter = THREE.LinearFilter;
  tex.needsUpdate = true;
  tex.name = 'wfb-shore';
  return {
    tex,
    sample(x, z) {
      const i = Math.floor((x - BOUNDS.minX) / SHORE_RES), j = Math.floor((z - BOUNDS.minZ) / SHORE_RES);
      if (i < 0 || j < 0 || i >= w || j >= h) return 0;
      return (data[j * w + i] / 255) * SHORE_MAX;
    },
  };
}

const VERT = /* glsl */ `
varying vec3 vWorld;
varying float vPond;
attribute float pond;
void main() {
	vec4 wp = modelMatrix * vec4(position, 1.0);
	vWorld = wp.xyz;
	vPond = pond;
	gl_Position = projectionMatrix * viewMatrix * wp;
}`;

const FRAG = /* glsl */ `
precision highp float;
varying vec3 vWorld;
varying float vPond;
uniform sampler2D tScene;
uniform sampler2D tDepth;
uniform sampler2D tWaves;
uniform sampler2D tNoise;
uniform sampler2D tShore;
uniform samplerCube tEnv;
uniform vec2 uRes;
uniform float uNear;
uniform float uFar;
uniform float uTime;
uniform vec3 uSunDir;
uniform vec3 uSunColor;
uniform vec3 uAmbient;
uniform vec4 uShoreBounds;
uniform vec3 uDeep;
uniform vec3 uShallow;
uniform float uRain;
uniform float uChop;
uniform vec3 fogColor;
uniform float fogDensity;
uniform vec4 wfbFogParams;
uniform vec3 wfbFogSunDir;
uniform vec3 wfbFogSunColor;
uniform mat4 uProj;
uniform mat4 uView;

float linZ(float d) {
	float z = d * 2.0 - 1.0;
	return (2.0 * uNear * uFar) / (uFar + uNear - z * (uFar - uNear));
}

vec3 waveN(vec2 p, float dist) {
	// slow large-scale flow warps the coordinates; octaves are rotated against each other and
	// modulated by a low-frequency "wind patch" mask so the normal map never visibly tiles
	vec2 flow = (texture2D(tNoise, p * 0.0021 + uTime * 0.0015).gb - 0.5) * 26.0;
	vec2 q = p + flow;
	vec2 q2 = mat2(0.82, -0.57, 0.57, 0.82) * q;
	vec2 q3 = mat2(0.34, 0.94, -0.94, 0.34) * q;
	vec2 w1 = texture2D(tWaves, q * 0.027 + uTime * vec2(0.010, 0.006)).xy * 2.0 - 1.0;
	vec2 w2 = texture2D(tWaves, q2 * 0.071 + uTime * vec2(-0.017, 0.012)).xy * 2.0 - 1.0;
	vec2 w3 = texture2D(tWaves, q3 * 0.19 + uTime * vec2(0.024, -0.031)).xy * 2.0 - 1.0;
	vec2 w4 = texture2D(tWaves, q2 * 0.53 + uTime * vec2(-0.05, -0.04)).xy * 2.0 - 1.0;
	float patchy = texture2D(tNoise, p * 0.0047 - uTime * 0.002).r;
	float gust = 0.55 + 0.9 * smoothstep(0.3, 0.75, patchy);
	float fade = 1.0 / (1.0 + dist * 0.012);
	vec2 n = (w1 * 0.5 + w2 * 0.4) * (0.4 + 0.6 * fade) + (w3 * 0.35 * fade + w4 * 0.22 * fade * fade) * gust;
	n *= uChop * mix(1.0, 0.45, vPond) * mix(0.85, 1.1, patchy);
	// rain rings: high-frequency jitter
	n += (texture2D(tNoise, p * 1.7 + uTime * 0.7).ga - 0.5) * uRain * 0.6 * fade;
	return normalize(vec3(n.x, 1.0, n.y));
}

#ifdef SSR_STEPS
vec4 traceSSR(vec3 wpos, vec3 R) {
	vec3 pos = (uView * vec4(wpos, 1.0)).xyz;
	vec3 dir = normalize((uView * vec4(R, 0.0)).xyz);
	float stepLen = 1.2;
	vec3 prev = pos;
	for (int i = 0; i < SSR_STEPS; i++) {
		prev = pos;
		pos += dir * stepLen;
		stepLen *= 1.16;
		vec4 clip = uProj * vec4(pos, 1.0);
		if (clip.w <= 0.0) break;
		vec2 uv = clip.xy / clip.w * 0.5 + 0.5;
		if (uv.x < 0.0 || uv.x > 1.0 || uv.y < 0.0 || uv.y > 1.0) break;
		float sz = linZ(texture2D(tDepth, uv).r);
		float rz = -pos.z;
		if (rz > sz && rz - sz < stepLen * 2.0 + 1.5 && sz < uFar * 0.95) {
			// binary refinement
			vec3 a = prev, b = pos;
			for (int k = 0; k < 5; k++) {
				vec3 m = (a + b) * 0.5;
				vec4 c2 = uProj * vec4(m, 1.0);
				vec2 u2 = c2.xy / c2.w * 0.5 + 0.5;
				if (-m.z > linZ(texture2D(tDepth, u2).r)) b = m; else a = m;
			}
			vec4 cb = uProj * vec4(b, 1.0);
			vec2 hit = cb.xy / cb.w * 0.5 + 0.5;
			vec2 e = smoothstep(0.0, 0.08, hit) * smoothstep(1.0, 0.92, hit);
			float conf = e.x * e.y * (1.0 - float(i) / float(SSR_STEPS) * 0.5);
			return vec4(texture2D(tScene, hit).rgb, conf);
		}
	}
	return vec4(0.0);
}
#endif

void main() {
	vec2 suv = gl_FragCoord.xy / uRes;
	float sceneZ = linZ(texture2D(tDepth, suv).r);
	float waterZ = linZ(gl_FragCoord.z);
	if (sceneZ < waterZ - 0.02) discard;

	vec3 toCam = cameraPosition - vWorld;
	float dist = length(toCam);
	vec3 V = toCam / dist;
	vec3 N = waveN(vWorld.xz, dist);
	float NdV = max(dot(N, V), 0.0);
	float F = 0.02 + 0.98 * pow(1.0 - NdV, 5.0);
	// distant water reads as a glossy mirror (sub-pixel waves average out toward grazing reflection)
	F = mix(F, max(F, 0.55), smoothstep(60.0, 400.0, dist));

	vec3 R = reflect(-V, N);
	R.y = abs(R.y) + 0.002;
	vec3 refl = textureCube(tEnv, R).rgb;
	float ssrA = 0.0;
	#ifdef SSR_STEPS
	// calmer normal for the trace keeps reflections coherent (stretched, gently broken)
	vec3 Ns = normalize(mix(vec3(0.0, 1.0, 0.0), N, 0.22));
	vec3 Rs = reflect(-V, Ns);
	Rs.y = abs(Rs.y) + 0.002;
	vec4 ssr = traceSSR(vWorld, normalize(Rs));
	ssrA = ssr.a;
	refl = mix(refl, ssr.rgb, ssr.a);
	#endif

	// shore distance -> depth estimate
	vec2 suvS = (vWorld.xz - uShoreBounds.xy) / uShoreBounds.zw;
	float shore = texture2D(tShore, suvS).r * ${SHORE_MAX.toFixed(1)};
	float depthEst = mix(clamp(shore * 0.32, 0.25, 9.0), clamp(shore * 0.5, 0.2, 1.4), vPond);

	// water body: in-scattered light (sky ambient + sun) through a coloured medium
	float sunUp = max(uSunDir.y, 0.0);
	vec3 lightIn = uAmbient * 0.9 + uSunColor * (0.25 + 0.75 * sunUp) * 0.35;
	vec3 body = mix(uShallow, uDeep, 1.0 - exp(-depthEst * 0.35)) * lightIn;
	// refraction of the real bed when it is close below the surface
	float thick = max(sceneZ - waterZ, 0.0);
	vec3 refr = texture2D(tScene, clamp(suv + N.xz * 0.025 / (1.0 + dist * 0.02), 0.001, 0.999)).rgb;
	vec3 trans = exp(-thick * vec3(0.9, 0.45, 0.35)) * smoothstep(0.0, 0.3, thick);
	vec3 under = refr * trans + body * (1.0 - trans);

	// sun glitter, masked where the reflection ray is blocked
	vec3 H = normalize(uSunDir + V);
	float NdH = max(dot(N, H), 0.0);
	float spec = pow(NdH, 1200.0) * 60.0 + pow(NdH, 180.0) * 3.0;
	vec3 glitter = uSunColor * spec * (1.0 - ssrA) * step(0.0, uSunDir.y + 0.02);

	vec3 col = mix(under, refl, F) + glitter;

	// shoreline foam lapping against the embankments
	float fn = texture2D(tNoise, vWorld.xz * 0.06 + uTime * 0.01).r;
	float band = smoothstep(3.2, 0.0, shore + (fn - 0.5) * 2.0) * 0.6 + smoothstep(1.1, 0.15, shore + (fn - 0.5) * 0.5) * 0.7;
	float lap = 0.5 + 0.5 * sin(shore * 2.6 - uTime * 1.3 + fn * 6.0);
	float foam = band * mix(0.35, 1.0, lap) * smoothstep(0.35, 0.75, texture2D(tNoise, vWorld.xz * 0.35 + uTime * 0.03).a + band * 0.3);
	foam *= 1.0 - vPond * 0.6;
	col = mix(col, (uAmbient * 1.5 + uSunColor * sunUp * 0.7) * 0.9, clamp(foam, 0.0, 1.0) * 0.85);

	// height fog (same model as the scene)
	{
		vec3 rd = -V;
		float fb = wfbFogParams.x;
		float h0 = max(cameraPosition.y - wfbFogParams.y, -30.0);
		float k = fb * rd.y * dist;
		float integ = abs(k) > 1e-3 ? (1.0 - exp(-k)) / k : 1.0 - 0.5 * k;
		float od = fogDensity * exp(-fb * h0) * dist * integ;
		float ff = (1.0 - exp(-od)) * (wfbFogParams.w > 0.0 ? wfbFogParams.w : 1.0);
		vec3 fc = fogColor + wfbFogSunColor * pow(max(dot(rd, wfbFogSunDir), 0.0), 5.0) * wfbFogParams.z;
		col = mix(col, fc, ff);
	}
	#ifdef SSR_DEBUG
	col = vec3(ssrA, fract(sceneZ * 0.01), 0.0) * 2.0;
	#endif
	gl_FragColor = vec4(col, 1.0);
}`;

class WaterPass extends Pass {
  constructor(waterScene, camera, material) {
    super('WaterPass');
    this.waterScene = waterScene;
    this.viewCamera = camera;
    this.material = material;
    this.needsDepthTexture = true;
    this.needsSwap = true;
    this.copy = new CopyMaterial();
    this.fullscreenMaterial = this.copy;
  }
  setDepthTexture(depthTexture) {
    this.material.uniforms.tDepth.value = depthTexture;
  }
  setSize(w, h) {
    this.material.uniforms.uRes.value.set(w, h);
  }
  render(renderer, inputBuffer, outputBuffer) {
    this.copy.inputBuffer = inputBuffer.texture;
    renderer.setRenderTarget(this.renderToScreen ? null : outputBuffer);
    renderer.render(this.scene, this.camera);
    const u = this.material.uniforms;
    u.tScene.value = inputBuffer.texture;
    const cam = this.viewCamera;
    u.uNear.value = cam.near;
    u.uFar.value = cam.far;
    u.uProj.value.copy(cam.projectionMatrix);
    u.uView.value.copy(cam.matrixWorldInverse);
    const ac = renderer.autoClear, sm = renderer.shadowMap.autoUpdate;
    renderer.autoClear = false;
    renderer.shadowMap.autoUpdate = false;
    renderer.render(this.waterScene, cam);
    renderer.autoClear = ac;
    renderer.shadowMap.autoUpdate = sm;
  }
}

// ----------------------------------------------------------------------------- boats
function sailboatGeometry() {
  const parts = [];
  const color = (g, c) => {
    const col = new THREE.Color(c);
    const n = g.attributes.position.count;
    const arr = new Float32Array(n * 3);
    for (let i = 0; i < n; i++) arr.set([col.r, col.g, col.b], i * 3);
    g.setAttribute('color', new THREE.BufferAttribute(arr, 3));
    return g;
  };
  // hull: lathe-like tapered box, pointed bow toward -z
  const hullShape = new THREE.Shape();
  hullShape.moveTo(0, -2.6);
  hullShape.quadraticCurveTo(0.95, -1.2, 0.85, 1.2);
  hullShape.lineTo(0.6, 2.2);
  hullShape.lineTo(-0.6, 2.2);
  hullShape.lineTo(-0.85, 1.2);
  hullShape.quadraticCurveTo(-0.95, -1.2, 0, -2.6);
  const hull = new THREE.ExtrudeGeometry(hullShape, { depth: 0.55, bevelEnabled: true, bevelThickness: 0.12, bevelSize: 0.08, bevelSegments: 2, curveSegments: 6 });
  hull.rotateX(Math.PI / 2);
  hull.translate(0, 0.45, 0);
  parts.push(color(hull, 0xf2f0ea));
  const stripe = new THREE.BoxGeometry(1.75, 0.08, 3.9).translate(0, 0.12, 0.2);
  parts.push(color(stripe, 0x1d3557));
  const mast = new THREE.CylinderGeometry(0.035, 0.05, 7.2, 6).translate(0, 4.0, -0.6);
  parts.push(color(mast, 0xc9ccd1));
  const boom = new THREE.CylinderGeometry(0.03, 0.03, 2.6, 5).rotateX(Math.PI / 2).translate(0, 1.4, 0.65);
  parts.push(color(boom, 0xc9ccd1));
  // mainsail: triangle with slight camber
  const sail = new THREE.BufferGeometry();
  const sv = [];
  const rows = 6;
  for (let r = 0; r < rows; r++) {
    const t0 = r / rows, t1 = (r + 1) / rows;
    const y0 = 1.45 + t0 * 6.0, y1 = 1.45 + t1 * 6.0;
    const w0 = 2.5 * (1 - t0), w1 = 2.5 * (1 - t1);
    const c0 = Math.sin(Math.PI * 0.5) * 0.25 * (1 - t0), c1 = 0.25 * (1 - t1);
    sv.push(0, y0, -0.6, c0, y0, -0.6 + w0, 0, y1, -0.6);
    sv.push(c0, y0, -0.6 + w0, c1, y1, -0.6 + w1, 0, y1, -0.6);
  }
  sail.setAttribute('position', new THREE.Float32BufferAttribute(sv, 3));
  sail.computeVertexNormals();
  sail.setAttribute('uv', new THREE.Float32BufferAttribute(new Array((sv.length / 3) * 2).fill(0), 2));
  parts.push(color(sail, 0xf7f3e8));
  const jib = new THREE.BufferGeometry();
  jib.setAttribute('position', new THREE.Float32BufferAttribute([0, 1.1, -0.65, 0, 6.6, -0.65, 0.15, 1.05, -2.5], 3));
  jib.computeVertexNormals();
  jib.setAttribute('uv', new THREE.Float32BufferAttribute([0, 0, 0, 0, 0, 0], 2));
  parts.push(color(jib, 0xece6d8));
  const g = mergeGeometries(parts.map((p) => (p.index ? p.toNonIndexed() : p)));
  return g;
}

function motorboatGeometry() {
  const parts = [];
  const color = (g, c) => {
    const col = new THREE.Color(c);
    const n = g.attributes.position.count;
    const arr = new Float32Array(n * 3);
    for (let i = 0; i < n; i++) arr.set([col.r, col.g, col.b], i * 3);
    g.setAttribute('color', new THREE.BufferAttribute(arr, 3));
    return g;
  };
  const s = new THREE.Shape();
  s.moveTo(0, -6);
  s.quadraticCurveTo(2.2, -3, 2.0, 3);
  s.lineTo(1.8, 5.5);
  s.lineTo(-1.8, 5.5);
  s.lineTo(-2.0, 3);
  s.quadraticCurveTo(-2.2, -3, 0, -6);
  const hull = new THREE.ExtrudeGeometry(s, { depth: 1.4, bevelEnabled: true, bevelThickness: 0.2, bevelSize: 0.15, bevelSegments: 2, curveSegments: 6 });
  hull.rotateX(Math.PI / 2);
  hull.translate(0, 1.1, 0);
  parts.push(color(hull, 0xe9e6df));
  parts.push(color(new THREE.BoxGeometry(4.25, 0.25, 9.5).translate(0, 0.3, 0.6), 0x8a1c1c));
  parts.push(color(new THREE.BoxGeometry(3.0, 1.8, 4.2).translate(0, 2.0, 1.2), 0xf4f2ec));
  parts.push(color(new THREE.BoxGeometry(3.05, 0.6, 4.25).translate(0, 2.35, 1.2), 0x24343f));
  parts.push(color(new THREE.BoxGeometry(3.3, 0.15, 4.6).translate(0, 2.95, 1.2), 0xdedad2));
  return mergeGeometries(parts.map((p) => (p.index ? p.toNonIndexed() : p)));
}

// ----------------------------------------------------------------------------- main
export function createWater(ctx) {
  const { camera } = ctx.engine;
  const params = ctx.params || new URLSearchParams();
  const override = params.has('waterlevel') ? parseFloat(params.get('waterlevel')) : null;
  const level = override ?? ctx.world?.waterLevel ?? -1.2;
  const pondLevel = override != null ? override + 0.01 : ctx.world?.pondLevel ?? -0.3;
  const shore = buildShoreField();

  const geos = [];
  for (const w of WATER) {
    const shape = new THREE.Shape(w.poly.map((p) => new THREE.Vector2(p.x, -p.z)));
    const g = new THREE.ShapeGeometry(shape);
    g.rotateX(-Math.PI / 2);
    const isPond = w.id === 'lagoon' || w.id === 'frogpond';
    g.translate(0, isPond ? pondLevel : level, 0);
    const n = g.attributes.position.count;
    g.setAttribute('pond', new THREE.BufferAttribute(new Float32Array(n).fill(isPond ? 1 : 0), 1));
    g.deleteAttribute('uv');
    g.deleteAttribute('normal');
    geos.push(g);
  }
  const geo = mergeGeometries(geos);

  const s = ctx.quality.settings;
  const ssrSteps = !s.reflections ? 0 : s.name === 'medium' ? 18 : s.name === 'ultra' ? 40 : 30;
  const material = new THREE.ShaderMaterial({
    name: 'wfb-water',
    vertexShader: VERT,
    fragmentShader: FRAG,
    defines: Object.assign(ssrSteps ? { SSR_STEPS: ssrSteps } : {}, params.has('ssrdebug') ? { SSR_DEBUG: 1 } : {}),
    uniforms: {
      tScene: { value: null },
      tDepth: { value: null },
      tWaves: { value: getWaveNormalTexture() },
      tNoise: { value: getNoiseTexture() },
      tShore: { value: shore.tex },
      tEnv: { value: ctx.sky.envCube },
      uRes: { value: new THREE.Vector2(1, 1) },
      uNear: { value: 0.1 },
      uFar: { value: 4000 },
      uTime: { value: 0 },
      uSunDir: { value: new THREE.Vector3(0, 1, 0) },
      uSunColor: { value: new THREE.Color() },
      uAmbient: { value: new THREE.Color() },
      uShoreBounds: { value: new THREE.Vector4(BOUNDS.minX, BOUNDS.minZ, BOUNDS.maxX - BOUNDS.minX, BOUNDS.maxZ - BOUNDS.minZ) },
      uDeep: { value: new THREE.Color(0.012, 0.05, 0.065) },
      uShallow: { value: new THREE.Color(0.05, 0.11, 0.09) },
      uRain: { value: 0 },
      uChop: { value: 0.42 },
      uProj: { value: new THREE.Matrix4() },
      uView: { value: new THREE.Matrix4() },
      fogColor: { value: ctx.engine.scene.fog.color },
      fogDensity: { value: 0.0003 },
      wfbFogParams: { value: FOG_UNIFORMS.wfbFogParams },
      wfbFogSunDir: { value: FOG_UNIFORMS.wfbFogSunDir },
      wfbFogSunColor: { value: FOG_UNIFORMS.wfbFogSunColor },
    },
    depthTest: false,
    depthWrite: false,
  });
  const mesh = new THREE.Mesh(geo, material);
  mesh.name = 'water';
  mesh.frustumCulled = false;
  const waterScene = new THREE.Scene();
  waterScene.add(mesh);
  const pass = new WaterPass(waterScene, camera, material);
  if (ctx.post) ctx.post.addPass(pass, 'afterAO');

  // ------------------------------------------------------------------ boats
  const boatMat = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.45, metalness: 0.05, side: THREE.DoubleSide });
  const sailGeo = sailboatGeometry();
  const motorGeo = motorboatGeometry();
  const rng = new RNG('boats');
  const charles = WATER.find((w) => w.id === 'charles');
  const harbor = WATER.find((w) => w.id === 'harbor');
  const pickPoint = (poly, minShore, tries = 400) => {
    let bb = { a: Infinity, b: -Infinity, c: Infinity, d: -Infinity };
    for (const p of poly) bb = { a: Math.min(bb.a, p.x), b: Math.max(bb.b, p.x), c: Math.min(bb.c, p.z), d: Math.max(bb.d, p.z) };
    for (let i = 0; i < tries; i++) {
      const x = rng.float(bb.a, bb.b), z = rng.float(bb.c, bb.d);
      if (pointInPoly(x, z, poly) && shore.sample(x, z) >= minShore) return { x, z };
    }
    return null;
  };
  const boats = [];
  const sails = [];
  for (let i = 0; i < 16; i++) {
    const p = pickPoint(charles.poly, 30);
    if (p) sails.push({ ...p, heading: rng.float(-Math.PI, Math.PI), speed: rng.float(0.6, 1.6), phase: rng.float(0, 6.28), heel: rng.float(0.12, 0.26), kind: 'sail' });
  }
  const motors = [];
  for (let i = 0; i < 7; i++) {
    const p = pickPoint(harbor.poly, 40);
    if (p) motors.push({ ...p, heading: rng.float(-Math.PI, Math.PI), speed: rng.float(0, 2.5), phase: rng.float(0, 6.28), heel: 0, kind: 'motor' });
  }
  const sailIM = new THREE.InstancedMesh(sailGeo, boatMat, Math.max(1, sails.length));
  const motorIM = new THREE.InstancedMesh(motorGeo, boatMat, Math.max(1, motors.length));
  sailIM.count = sails.length;
  motorIM.count = motors.length;
  for (const im of [sailIM, motorIM]) {
    im.castShadow = true;
    im.receiveShadow = true;
    im.frustumCulled = false;
    ctx.engine.scene.add(im);
  }
  sailIM.name = 'sailboats';
  motorIM.name = 'harbor-boats';
  boats.push(...sails, ...motors);
  const _m = new THREE.Matrix4(), _q = new THREE.Quaternion(), _e = new THREE.Euler(), _p = new THREE.Vector3(), _s = new THREE.Vector3(1, 1, 1);
  function placeBoats(t, dt) {
    const place = (list, im) => {
      list.forEach((b, i) => {
        if (dt > 0 && b.speed > 0) {
          const nx = b.x - Math.sin(b.heading) * b.speed * dt, nz = b.z - Math.cos(b.heading) * b.speed * dt;
          if (shore.sample(nx, nz) > 18) {
            b.x = nx;
            b.z = nz;
          } else b.heading += Math.PI * 0.6;
        }
        const bob = Math.sin(t * 0.9 + b.phase) * 0.06;
        _e.set(Math.sin(t * 0.7 + b.phase) * 0.03, b.heading, b.heel + Math.sin(t * 0.5 + b.phase) * 0.03, 'YXZ');
        _q.setFromEuler(_e);
        _m.compose(_p.set(b.x, level + bob - 0.25, b.z), _q, _s);
        im.setMatrixAt(i, _m);
      });
      im.instanceMatrix.needsUpdate = true;
    };
    place(sails, sailIM);
    place(motors, motorIM);
  }
  placeBoats(0, 0);

  const api = {
    name: 'water',
    level,
    pondLevel,
    pass,
    material,
    boats,
    shoreDistance: (x, z) => shore.sample(x, z),
    isWater: (x, z) => WATER.some((w) => pointInPoly(x, z, w.poly)),
    setRain(v) {
      material.uniforms.uRain.value = v;
      material.uniforms.uChop.value = 0.42 + v * 0.4;
    },
    update(dt) {
      const t = ctx.engine.time;
      const u = material.uniforms;
      u.uTime.value = t;
      const sky = ctx.sky;
      u.uSunDir.value.copy(sky.sun.position).normalize();
      u.uSunColor.value.copy(sky.sun.color).multiplyScalar(sky.sun.intensity);
      u.uAmbient.value.copy(sky.ambientColor);
      u.fogDensity.value = ctx.engine.scene.fog.density;
      placeBoats(t, dt);
    },
    dispose() {
      ctx.post?.removePass(pass);
      geo.dispose();
      material.dispose();
      shore.tex.dispose();
      for (const im of [sailIM, motorIM]) {
        ctx.engine.scene.remove(im);
        im.geometry.dispose();
      }
      boatMat.dispose();
    },
  };
  return api;
}
