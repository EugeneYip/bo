import * as THREE from 'three';
import { Pass, CopyMaterial } from 'postprocessing';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { WATER, WORLD_BOUNDS } from './mapdata.js';
import { pointInPoly } from './geom.js';
import { RNG } from '../core/rng.js';
import { getWaveNormalTexture, getNoiseTexture } from '../render/noise.js';
import { FOG_UNIFORMS } from '../render/chunks.js';

// Charles River, Harbor, Fort Point Channel, Public Garden lagoon and Frog Pond.
// Water is drawn by a post pass after AO so it can read the scene colour + depth:
//   screen-space reflections (High/Ultra; Medium uses fewer steps), sky-cube fallback, Fresnel,
//   animated multi-scale normals, sun/moon glitter, depth-aware refraction & absorption,
//   a thin broken wet line at the waterline (from the depth below the surface), height fog. The
//   distance-to-shore field drives the depth estimate (body colour).
// Surface heights: river/harbor y = world.waterLevel ?? -1.2, ponds y = -0.3
// (URL ?waterlevel=<y> overrides both for checking water on the placeholder ground).
// ctx.water = { level, pondLevel, shoreDistance(x,z), boats, isWater(x,z) }

// shore-field extent: the bbox of the water shapes, clipped to the world bounds plus a margin (the
// outer harbour runs on for kilometres; past the field's edge the shader treats water as open)
const SHORE_MARGIN = 400;
const BOUNDS = (() => {
  let minX = Infinity, maxX = -Infinity, minZ = Infinity, maxZ = -Infinity;
  for (const wt of WATER) for (const p of wt.poly) {
    minX = Math.min(minX, p.x); maxX = Math.max(maxX, p.x);
    minZ = Math.min(minZ, p.z); maxZ = Math.max(maxZ, p.z);
  }
  const WB = WORLD_BOUNDS || { minX, maxX, minZ, maxZ };
  return {
    minX: Math.floor(Math.max(minX, WB.minX - SHORE_MARGIN)) - 40,
    maxX: Math.ceil(Math.min(maxX, WB.maxX + SHORE_MARGIN)) + 40,
    minZ: Math.floor(Math.max(minZ, WB.minZ - SHORE_MARGIN)) - 40,
    maxZ: Math.ceil(Math.min(maxZ, WB.maxZ + SHORE_MARGIN)) + 40,
  };
})();
const SHORE_RES = 4; // metres per texel
const SHORE_MAX = 60;

function buildShoreField() {
  const w = Math.ceil((BOUNDS.maxX - BOUNDS.minX) / SHORE_RES), h = Math.ceil((BOUNDS.maxZ - BOUNDS.minZ) / SHORE_RES);
  const inside = new Uint8Array(w * h);
  // scanline fill per shape (even-odd crossings, same rule as pointInPoly): linear in the texel
  // count, so the larger extended map costs no more than the old per-texel polygon tests
  const xs = [];
  for (const wt of WATER) {
    const poly = wt.poly, n = poly.length;
    for (let j = 0; j < h; j++) {
      const z = BOUNDS.minZ + (j + 0.5) * SHORE_RES;
      xs.length = 0;
      for (let k = 0, m = n - 1; k < n; m = k++) {
        const a = poly[m], b = poly[k];
        if (a.z > z !== b.z > z) xs.push(a.x + ((z - a.z) / (b.z - a.z)) * (b.x - a.x));
      }
      if (xs.length < 2) continue;
      xs.sort((p, q) => p - q);
      for (let s = 0; s + 1 < xs.length; s += 2) {
        const i0 = Math.max(0, Math.ceil((xs[s] - BOUNDS.minX) / SHORE_RES - 0.5));
        const i1 = Math.min(w - 1, Math.floor((xs[s + 1] - BOUNDS.minX) / SHORE_RES - 0.5));
        for (let i = i0; i <= i1; i++) inside[j * w + i] = 1;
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
uniform vec4 wfbFogAerial;
uniform mat4 uProj;
uniform mat4 uView;
uniform sampler2D tSsr;
uniform vec2 uSsrRes;

float linZ(float d) {
	float z = d * 2.0 - 1.0;
	return (2.0 * uNear * uFar) / (uFar + uNear - z * (uFar - uNear));
}

vec2 gNLow = vec2(0.0);
// the long swell alone (the mid swell at a third), which steers the traced reflection
vec2 gNTr = vec2(0.0);
vec3 waveN(vec2 p, float dist, float fp) {
	// slow large-scale flow warps the coordinates; octaves are rotated against each other and
	// modulated by a low-frequency "wind patch" mask so the normal map never visibly tiles
	vec2 flow = (texture2D(tNoise, p * 0.0021 + uTime * 0.0015).gb - 0.5) * 26.0;
	vec2 q = p + flow;
	// a prevailing south-westerly: the swell octaves are stretched across the wind, so crests
	// line up and the surface reads with one coherent direction
	vec2 qw = mat2(0.6, -0.8, 0.8, 0.6) * q * vec2(1.0, 0.55);
	vec2 q2 = mat2(0.82, -0.57, 0.57, 0.82) * q;
	vec2 q3 = mat2(0.34, 0.94, -0.94, 0.34) * q;
	vec2 w1 = texture2D(tWaves, qw * 0.027 + uTime * vec2(0.0, 0.011)).xy * 2.0 - 1.0;
	// (the swell blends two decorrelated samples under a large mask: no repeat across the river)
	vec2 w1b = texture2D(tWaves, mat2(0.94, 0.34, -0.34, 0.94) * qw * 0.021 + vec2(0.37, 0.71) + uTime * vec2(0.003, 0.009)).xy * 2.0 - 1.0;
	w1 = mix(w1, w1b, smoothstep(0.15, 0.85, texture2D(tNoise, p * 0.0036 + 0.17).b));
	vec2 w2 = texture2D(tWaves, mat2(0.97, -0.24, 0.24, 0.97) * qw * 0.071 + uTime * vec2(0.004, 0.02)).xy * 2.0 - 1.0;
	// (the mid swell too: a third, differently rotated and scaled sample under its own mask, so
	// the 14 m ripple tile never lines up across the river)
	vec2 w2b = texture2D(tWaves, mat2(0.53, 0.85, -0.85, 0.53) * qw * 0.059 + vec2(0.61, 0.13) + uTime * vec2(-0.012, 0.016)).xy * 2.0 - 1.0;
	w2 = mix(w2, mat2(0.53, -0.85, 0.85, 0.53) * w2b, smoothstep(0.12, 0.88, texture2D(tNoise, p * 0.0081 - 0.29).r));
	w1 = mat2(0.6, 0.8, -0.8, 0.6) * w1;
	w2 = mat2(0.6, 0.8, -0.8, 0.6) * w2;
	vec2 w3 = texture2D(tWaves, q3 * 0.19 + uTime * vec2(0.024, -0.031)).xy * 2.0 - 1.0;
	// the short octaves ride a slow warp a few metres across (up to about a third of a metre): their
	// tiles, a metre or two wide, lined up into a regular lattice of crescents (fish scales) under
	// a bright reflection in the near water
	vec2 jw = (texture2D(tNoise, p * 0.057 + vec2(0.23, 0.67) + uTime * 0.003).rg - 0.5) * 0.7;
	vec2 q2j = q2 + jw, q3j = q3 + vec2(-jw.y, jw.x);
	vec2 w4 = texture2D(tWaves, q2j * 0.53 + uTime * vec2(-0.05, -0.04)).xy * 2.0 - 1.0;
	// each fine octave blends two decorrelated samples under an irregular mask: no visible repeat
	vec2 w3b = texture2D(tWaves, q2 * 0.157 + vec2(0.31, 0.77) + uTime * vec2(-0.021, 0.027)).xy * 2.0 - 1.0;
	vec2 w4b = texture2D(tWaves, q3j * 0.61 + vec2(0.53, 0.19) + uTime * vec2(0.043, -0.052)).xy * 2.0 - 1.0;
	w3 = mix(w3, w3b, smoothstep(0.15, 0.85, texture2D(tNoise, p * 0.013 + 0.21).g));
	w4 = mix(w4, w4b, smoothstep(0.15, 0.85, texture2D(tNoise, p * 0.037 - 0.37).b));
	float patchy = texture2D(tNoise, p * 0.0047 - uTime * 0.002).r;
	float gust = 0.55 + 0.9 * smoothstep(0.3, 0.75, patchy);
	float fade = 1.0 / (1.0 + dist * 0.012);
	// near the camera: small wind ripples (sub-metre) over gentler swell
	float nearF = 1.0 - smoothstep(6.0, 40.0, dist);
	vec2 w5 = texture2D(tWaves, q3j * 1.43 + vec2(0.11, 0.6) + uTime * vec2(0.071, 0.058)).xy * 2.0 - 1.0;
	// (the near ripples blend two differently rotated, scaled samples: no visible tile repeat)
	vec2 w5b = texture2D(tWaves, (qw.yx + jw * 1.6) * 1.17 + vec2(0.47, 0.29) + uTime * vec2(-0.063, 0.069)).xy * 2.0 - 1.0;
	// (and a third near sample, at a scale no other octave shares, under its own mask)
	vec2 w5c = texture2D(tWaves, mat2(0.17, -0.99, 0.99, 0.17) * (q + jw) * 0.89 + vec2(0.83, 0.41) + uTime * vec2(0.052, -0.074)).xy * 2.0 - 1.0;
	w5 = mix(w5, w5b, smoothstep(0.15, 0.85, texture2D(tNoise, p * 0.09 + 0.53).r));
	w5 = mix(w5, mat2(0.17, 0.99, -0.99, 0.17) * w5c, 0.45 * smoothstep(0.2, 0.8, texture2D(tNoise, p * 0.071 - 0.19).g));
	// each octave fades once a pixel covers a sizeable part of its wavelength (no sparkle/aliasing)
	float k2 = 1.0 - smoothstep(0.12, 0.6, fp * 0.071 * 4.0);
	float k3 = 1.0 - smoothstep(0.12, 0.6, fp * 0.19 * 4.0);
	float k4 = 1.0 - smoothstep(0.12, 0.6, fp * 0.55 * 4.0);
	float k5 = 1.0 - smoothstep(0.12, 0.6, fp * 1.43 * 4.0);
	// and the fine octaves leave the mid-distance entirely (no grainy, shimmering ripples there)
	float kd = 1.0 - smoothstep(50.0, 460.0, dist);
	k3 *= kd; k4 *= kd; k5 *= kd; k2 *= 1.0 - 0.6 * smoothstep(120.0, 900.0, dist);
	vec2 n = (w1 * 0.45 + w2 * 0.4 * k2) * (0.4 + 0.6 * fade) * mix(1.0, 0.8, nearF) + (w3 * 0.35 * fade * k3 + w4 * (0.24 + 0.1 * nearF) * fade * fade * k4) * gust + w5 * 0.32 * nearF * gust * k5;
	// far water calms toward a glossy mirror (reflections stay coherent, no glitter noise)
	// wind slicks and rough cat's-paw patches over the whole swell: the even repeat breaks up into
	// large calm and ruffled areas, as on a real river basin
	float slick = smoothstep(0.25, 0.75, texture2D(tNoise, p * 0.0013 + vec2(0.37, 0.11) + uTime * 0.0009).a);
	float amp = uChop * mix(1.0, 0.45, vPond) * mix(0.85, 1.1, patchy) * mix(0.5, 1.25, slick) * mix(1.0, 0.32, smoothstep(25.0, 220.0, dist));
	n *= amp;
	// (the swell alone: smooth over many pixels, it steers the reflection without per-pixel noise)
	gNLow = (w1 * 0.45 + w2 * 0.4 * k2) * (0.4 + 0.6 * fade) * mix(1.0, 0.8, nearF) * amp;
	gNTr = (w1 * 0.45 + w2 * 0.13 * k2) * (0.4 + 0.6 * fade) * mix(1.0, 0.8, nearF) * amp;
	// rain rings: high-frequency jitter
	n += (texture2D(tNoise, p * 1.7 + uTime * 0.7).ga - 0.5) * uRain * 0.6 * fade;
	return normalize(vec3(n.x, 1.0, n.y));
}

vec3 envRefl(vec3 R) {
	float dn = max(-R.y, 0.0);
	vec3 e = textureCube(tEnv, normalize(vec3(R.x, max(R.y, 0.0) + 0.004, R.z))).rgb;
	return e * (1.0 - 0.45 * smoothstep(0.0, 0.25, dn));
}

#ifdef SSR_STEPS
vec2 gSsrHit = vec2(0.5);
// (1 for a hit; dimmer for a ray that ran on behind a solid surface: see traceSSR)
float gSsrDim = 1.0;
// j0 in [0, 1): the march starts a fraction of a growth step later (stratified per 2x2 pixel
// block in the pre-pass, averaged back by the resolve: a hit/miss decision that hung on where
// the fixed steps happened to land read as blocky, step-banded camouflage on thin cables and
// skylines; four interleaved step phases filter into a smooth partial reflection)
vec4 traceSSR(vec3 wpos, vec3 R, float j0) {
	vec3 pos = (uView * vec4(wpos, 1.0)).xyz;
	vec3 dir = normalize((uView * vec4(R, 0.0)).xyz);
	float stepLen = (1.6 + length(wpos - cameraPosition) * 0.01) * pow(1.2, j0);
	vec3 prev = pos;
	float szPrev = -pos.z, rzPrev = -pos.z;
	// a ray that runs on behind a solid surface for two steps or more (up under an arch, behind the
	// spandrel the camera sees) reflects that surface's hidden, shaded side, not the sky: as a miss
	// it fell back to the bright sky and drew white smears under the bridge arches
	float behindRun = 0.0;
	vec2 occUv = vec2(-1.0), runUv = vec2(-1.0);
	for (int i = 0; i < SSR_STEPS; i++) {
		prev = pos;
		pos += dir * stepLen;
		stepLen *= 1.2;
		vec4 clip = uProj * vec4(pos, 1.0);
		if (clip.w <= 0.0) break;
		vec2 uv = clip.xy / clip.w * 0.5 + 0.5;
		if (uv.x < 0.0 || uv.x > 1.0 || uv.y < 0.0 || uv.y > 1.0) break;
		// (a miss keeps where its ray left the screen: the footprint below stays continuous across
		// hit/miss edges instead of jumping to the screen centre, which ringed hits with a blur halo)
		gSsrHit = uv;
		float sz = linZ(texture2D(tDepth, uv).r);
		float rz = -pos.z;
		bool hitHere = rz > sz && rz - sz < stepLen * 2.0 + 1.5 && sz < uFar * 0.95;
		// a long step whose end sees much farther scene than its start (sky, or a far bank behind
		// a crown) crossed a silhouette on screen and may have skipped the top of a building or
		// crown: look for it in between, so reflected skylines and crowns end on their own
		// silhouette instead of in step-sized stairs
		if (!hitHere && sz - szPrev > 2.0 * (rz - rzPrev) + 4.0) {
			vec3 a = prev, b = pos;
			float zMid = 0.5 * (szPrev + min(sz, uFar * 0.95));
			for (int k = 0; k < 4; k++) {
				vec3 m = (a + b) * 0.5;
				vec4 c2 = uProj * vec4(m, 1.0);
				vec2 u2 = c2.xy / c2.w * 0.5 + 0.5;
				float mz = linZ(texture2D(tDepth, u2).r);
				if (mz > zMid) b = m;
				else if (-m.z > mz && -m.z - mz < stepLen + 1.5) {
					pos = m;
					hitHere = true;
					break;
				} else a = m;
			}
			prev = a;
		}
		szPrev = sz;
		rzPrev = rz;
		if (!hitHere && rz > sz + stepLen * 2.0 + 1.5 && sz < uFar * 0.95) {
			behindRun += 1.0;
			if (behindRun == 1.0) runUv = uv;
			if (behindRun >= 2.0 && occUv.x < 0.0) occUv = runUv;
		} else behindRun = 0.0;
		if (hitHere) {
			// binary refinement, then a secant step between the last points in front of and behind
			// the scene: the hit moves continuously instead of in step/32 jumps (a reflection
			// quantized into horizontal streaks and stair-steps, worst under the bridges)
			vec3 a = prev, b = pos;
			float ga = 0.0, gb = 0.0;
			for (int k = 0; k < 6; k++) {
				vec3 m = (a + b) * 0.5;
				vec4 c2 = uProj * vec4(m, 1.0);
				vec2 u2 = c2.xy / c2.w * 0.5 + 0.5;
				float gm = -m.z - linZ(texture2D(tDepth, u2).r);
				if (gm > 0.0) { b = m; gb = gm; } else { a = m; ga = -gm; }
			}
			vec3 hp = ga > 0.0 && gb > 0.0 ? mix(a, b, ga / (ga + gb)) : b;
			vec4 cb = uProj * vec4(hp, 1.0);
			vec2 hit = cb.xy / cb.w * 0.5 + 0.5;
			vec2 e = smoothstep(0.0, 0.08, hit) * smoothstep(vec2(1.0), vec2(0.92, 0.78), hit);
			float conf = e.x * e.y * (1.0 - 0.5 * smoothstep(0.7, 1.0, float(i) / float(SSR_STEPS)));
			gSsrHit = hit;
			return vec4(texture2D(tScene, hit).rgb, conf);
		}
	}
	if (occUv.x >= 0.0) {
		gSsrHit = occUv;
		gSsrDim = 0.35;
		vec2 e = smoothstep(0.0, 0.08, occUv) * smoothstep(vec2(1.0), vec2(0.92, 0.78), occUv);
		return vec4(texture2D(tScene, occUv).rgb, e.x * e.y * 0.85);
	}
	return vec4(0.0);
}
#endif

#ifdef SSR_STEPS
// one scene tap for the reflection, with its weight: a texel that is not a finite, positive
// radiance (a NaN or infinity some material wrote, or the zero left where one was flushed) is
// left out. Blurred here and resolved over 5x5, one such texel grew into an opaque black blob
vec4 ssrTap(vec2 uv) {
	vec3 c = texture2D(tScene, clamp(uv, 0.001, 0.999)).rgb;
	float s = c.r + c.g + c.b;
	return s > 1e-5 && s < 3e4 ? vec4(max(c, vec3(0.0)), 1.0) : vec4(0.0);
}
// the reflection colour (premultiplied by its confidence) for this water pixel; run by the
// reflection pre-pass only
vec4 ssrTrace(vec3 N, float dist, vec3 V) {
	// the trace follows the swell only: neighbouring pixels march alike, so reflected silhouettes
	// (crowns, rooflines) stay continuous instead of breaking into stair-steps
	// It follows the long swell, and mostly along the view: there a tilt stretches and wobbles the
	// reflection up and down, as on real water. Across the view the tilt is held to a third, and the
	// mid swell's metre-scale crests are left out: at full strength they zig-zagged reflected facade
	// edges, broke railings and bridge cables into combs and bands, and swirled reflected crowns
	// into confetti
	vec2 vh = normalize(V.xz + vec2(1e-5));
	float nAl = dot(gNTr, vh), nAc = dot(gNTr, vec2(-vh.y, vh.x));
	vec2 ns = (vh * nAl + vec2(-vh.y, vh.x) * nAc * 0.35) * 0.16 * mix(1.0, 0.6, smoothstep(30.0, 220.0, dist));
	vec3 Ns = normalize(vec3(ns.x, 1.0, ns.y));
	vec3 Rs = reflect(-V, Ns);
	Rs.y = abs(Rs.y) + 0.002;
	// 2x2 ordered step phases: 0 and 1/2 on one diagonal, 1/4 and 3/4 on the other (see traceSSR)
	vec2 cell = mod(floor(gl_FragCoord.xy), 2.0);
	float j0 = (cell.x * 2.0 + abs(cell.x - cell.y)) * 0.25;
	vec4 ssr = traceSSR(vWorld, normalize(Rs), j0);
	// footprint of the reflected hit on screen (taken here, outside any branch): at grazing angles
	// neighbouring water rows reflect scene points several pixels apart, so the reflection was
	// undersampled into blocky stairs and broken streaks (near water under the bridges). The blur
	// below widens to cover the gap past one pixel; clamped, as across a hit/miss edge
	// the derivative means little
	vec2 hfp = clamp(fwidth(gSsrHit) - 1.0 / uSsrRes, vec2(0.0), vec2(6.0) / uSsrRes);
	if (ssr.a > 0.0) {
		// the swell wobbles the reflection smoothly and the fine ripples blur it (stretched along
		// the vertical, as on real water) instead of jittering it per pixel, which read as a
		// dithered, scanline-broken reflection
		vec2 jit = vec2(nAc * 0.35, nAl) * 0.03 / (1.0 + dist * 0.005);
		float rough = min(length(N.xz - gNLow), 0.35);
		// (r19: two thirds of the r18 blur: the reflections had gone soft and low in detail)
		vec2 rb = max(vec2(0.0004 + 0.0027 * rough, 0.0008 + 0.0067 * rough) / (1.0 + dist * 0.004), hfp * vec2(0.5, 0.7));
		vec2 hu = gSsrHit + jit;
		vec4 acc = ssrTap(hu) * 0.24;
		acc += (ssrTap(hu + vec2(0.0, 0.5 * rb.y)) + ssrTap(hu - vec2(0.0, 0.5 * rb.y))) * 0.17;
		acc += (ssrTap(hu + vec2(0.0, rb.y)) + ssrTap(hu - vec2(0.0, rb.y))) * 0.12;
		acc += (ssrTap(hu + vec2(rb.x, 0.0)) + ssrTap(hu - vec2(rb.x, 0.0))) * 0.09;
		ssr.rgb = acc.rgb / max(acc.a, 1e-3) * gSsrDim;
		ssr.a *= smoothstep(0.2, 0.5, acc.a);
	}
	return vec4(ssr.rgb * ssr.a, ssr.a);
}

// depth-aware resolve of the traced reflection: a 5x5 gather over the pre-pass texels that are
// water (alpha >= 1 marks water; alpha - 1 is the hit confidence), so piers, hulls and banks in
// front of the water never bleed in. Where the taps agree (a coherent reflected facade) a narrow
// kernel keeps the reflection crisp; where hits and misses mix (thin cables, the top of a skyline,
// the four step phases) a wider one filters them into a smooth partial reflection instead of the
// blocky, step-banded camouflage of a per-pixel hit/miss decision
vec4 resolveSSR() {
	ivec2 c = ivec2(gl_FragCoord.xy);
	ivec2 hi = ivec2(uSsrRes) - 1;
	vec3 csN = vec3(0.0), csW = vec3(0.0);
	float cwN = 0.0, cwW = 0.0, wsN = 0.0, wsW = 0.0, m2 = 0.0;
	for (int j = -2; j <= 2; j++) {
		for (int i = -2; i <= 2; i++) {
			vec4 t = texelFetch(tSsr, clamp(c + ivec2(i, j), ivec2(0), hi), 0);
			// (a non-finite texel counts as no water: it must not poison the whole gather)
			float tv = t.r + t.g + t.b + t.a;
			t = tv >= 0.0 && tv < 3e4 ? t : vec4(0.0);
			float v = step(0.5, t.a), cf = t.a - 1.0;
			float r2 = float(i * i + j * j);
			float wN = exp(-1.5 * r2) * v, wW = exp(-0.22 * r2) * v;
			csN += t.rgb * wN; cwN += cf * wN; wsN += wN;
			csW += t.rgb * wW; cwW += cf * wW; wsW += wW;
			m2 += cf * cf * wW;
		}
	}
	if (wsW < 1e-4) return vec4(0.0);
	float mc = cwW / wsW;
	float k = smoothstep(0.01, 0.06, m2 / wsW - mc * mc);
	vec4 rN = wsN > 1e-4 && cwN > 1e-4 ? vec4(csN / cwN, cwN / wsN) : vec4(0.0);
	vec4 rW = cwW > 1e-4 ? vec4(csW / cwW, mc) : vec4(0.0);
	vec4 r = mix(rN, rW, k);
	// (a colour from one side and a confidence from the other must not meet at zero weight)
	if (r.a < 1e-3) return vec4(0.0);
	r.rgb = mix(rN.a > 1e-4 ? rN.rgb : rW.rgb, rW.a > 1e-4 ? rW.rgb : rN.rgb, k);
	return r;
}
#endif

#ifdef SSR_PASS
void main() {
	vec2 suv = gl_FragCoord.xy / uSsrRes;
	float sceneZ = linZ(texture2D(tDepth, suv).r);
	float waterZ = linZ(gl_FragCoord.z);
	if (sceneZ < waterZ - 0.02) discard;
	vec3 toCam = cameraPosition - vWorld;
	float dist = length(toCam);
	vec2 dpx = fwidth(vWorld.xz);
	vec3 N = waveN(vWorld.xz, dist, max(dpx.x, dpx.y));
	vec4 r = ssrTrace(N, dist, toCam / dist);
	gl_FragColor = vec4(r.rgb, 1.0 + r.a);
}
#else
void main() {
	vec2 suv = gl_FragCoord.xy / uRes;
	float sceneZ = linZ(texture2D(tDepth, suv).r);
	float waterZ = linZ(gl_FragCoord.z);
	if (sceneZ < waterZ - 0.02) discard;

	vec3 toCam = cameraPosition - vWorld;
	float dist = length(toCam);
	vec3 V = toCam / dist;
	// pixel footprint on the water (metres), grows fast at grazing angles
	vec2 dpx = fwidth(vWorld.xz);
	float fp = max(dpx.x, dpx.y);
	vec3 N = waveN(vWorld.xz, dist, fp);
	// fresnel from a calmer normal: grazing ripples facing away from the eye would otherwise flip
	// between mirror and body per pixel (a grainy, oily sheen)
	// (close to the camera the ripple facets keep more of their own fresnel: sky glints in the near chop)
	float NdV = max(dot(normalize(mix(vec3(0.0, 1.0, 0.0), N, mix(0.6, 0.85, 1.0 - smoothstep(15.0, 60.0, dist)))), V), 0.0);
	float F = 0.02 + 0.98 * pow(1.0 - NdV, 5.0);
	// distant water seen at grazing angles reads as a glossy mirror (sub-pixel waves average out
	// toward grazing reflection). Seen from above it keeps its own low fresnel: from an aerial view
	// the river is dark blue-grey water with a sky sheen, not a white mirror of the hazy sky
	F = mix(F, max(F, 0.55), smoothstep(60.0, 400.0, dist) * (1.0 - smoothstep(0.06, 0.25, V.y)));

	// (the sky reflection follows the fine ripples at a quarter strength: at full strength, grazing
	// rays flipped between the bright horizon haze and the blue above per pixel, a dithered,
	// scanline-like glitter over the whole surface)
	vec2 nr = mix(N.xz, gNLow, 0.75);
	vec3 R = reflect(-V, normalize(vec3(nr.x, 1.0, nr.y)));
	// a ripple facet that turns the ray below the horizon sees the next wave, not the sky: its
	// reflection stays at the horizon colour and darkens (it was folded back up into the sky, so
	// every facet edge crossed the bright horizon band: blotches of sky ringed by one-pixel light
	// contour lines). And the reflection is averaged over the pixel's footprint of reflected
	// directions (four taps across it), so ripples finer than a pixel blend instead of aliasing
	// into blocky, hard-edged patches. The taps are also spread in elevation (the glossy spread of
	// the ripples finer than the swell): near the horizon the sky's brightness changes within a
	// degree or two, and a ray crossing it split the water into hard-edged light and dark patches
	vec3 dRx = dFdx(R), dRy = dFdy(R);
	vec3 fa = 0.35 * (dRx + dRy), fb = 0.35 * (dRx - dRy), ge = vec3(0.0, 0.011, 0.0);
	vec3 refl = 0.25 * (envRefl(R + fa + 3.0 * ge) + envRefl(R - fa + ge) + envRefl(R + fb - ge) + envRefl(R - fb - 3.0 * ge));
	float ssrA = 0.0;
	#ifdef SSR_STEPS
	// screen-space reflection, traced by the pre-pass and resolved here
	vec4 ssr = resolveSSR();
	ssrA = ssr.a;
	refl = mix(refl, ssr.rgb, ssr.a);
	#endif

	// shore distance -> depth estimate
	vec2 suvS = (vWorld.xz - uShoreBounds.xy) / uShoreBounds.zw;
	// (past the field's edge the water is open: no shore band where the field runs out)
	vec2 sEdge = min(suvS, 1.0 - suvS) * uShoreBounds.zw;
	float shore = mix(${SHORE_MAX.toFixed(1)}, texture2D(tShore, suvS).r * ${SHORE_MAX.toFixed(1)}, smoothstep(0.0, 40.0, min(sEdge.x, sEdge.y)));
	float depthEst = mix(clamp(shore * 0.32, 0.25, 9.0), clamp(shore * 0.5, 0.2, 1.4), vPond);

	// water body: in-scattered light (sky ambient + sun) through a coloured medium
	float sunUp = max(uSunDir.y, 0.0);
	vec3 lightIn = uAmbient * 0.9 + uSunColor * (0.25 + 0.75 * sunUp) * 0.35;
	vec3 body = mix(uShallow, uDeep, 1.0 - exp(-depthEst * 0.35)) * lightIn;
	// angle colour: looking down into the water the in-scattered light is a clear blue-green;
	// toward grazing the body darkens and the reflection takes over (no flat murky brown)
	// (seen from the air, hundreds of metres off, the river reads darker and greyer than the clear
	// water under a bank-side camera: dark blue-grey, not a saturated teal)
	float steep = smoothstep(0.2, 0.85, NdV);
	vec3 clearTint = mix(vec3(0.95, 1.45, 1.6), vec3(0.8, 1.0, 1.08), smoothstep(120.0, 600.0, dist));
	body *= mix(vec3(0.85, 0.92, 0.95), clearTint, steep) * mix(0.85, 1.15, texture2D(tNoise, vWorld.xz * 0.0063 + 0.41).g);
	// refraction of the real bed when it is close below the surface
	float thick = max(sceneZ - waterZ, 0.0);
	vec3 refr = texture2D(tScene, clamp(suv + N.xz * 0.025 / (1.0 + dist * 0.02), 0.001, 0.999)).rgb;
	float refrS = refr.r + refr.g + refr.b;
	refr = refrS >= 0.0 && refrS < 3e4 ? refr : body;
	vec3 trans = exp(-thick * vec3(0.9, 0.45, 0.35)) * smoothstep(0.0, 0.3, thick);
	vec3 under = refr * trans + body * (1.0 - trans);

	// sun glitter, masked where the reflection ray is blocked
	vec3 H = normalize(uSunDir + V);
	float NdH = max(dot(N, H), 0.0);
	// (the lobe widens and dims with the pixel footprint: a soft glitter path, never sparkle noise)
	// (right under the camera the lobe tightens: the path breaks into sparkles, no smeared pool)
	float shin = 1200.0 / (1.0 + fp * 120.0) * (1.0 + 1.5 * (1.0 - smoothstep(6.0, 40.0, dist)));
	float spec = (pow(NdH, shin) * 60.0 * (shin / 1200.0) + pow(NdH, 180.0) * 2.4 * (0.35 + 0.65 * smoothstep(8.0, 45.0, dist))) / (1.0 + fp * 6.0);
	vec3 Hc = normalize(mix(vec3(0.0, 1.0, 0.0), N, 0.55));
	// (gated by the mirror direction: the footprint-widened lobe lit far water facing away from the
	// sun as a white band along the horizon)
	float path = pow(max(dot(Hc, H), 0.0), 90.0 / (1.0 + fp * 2.0)) * smoothstep(-0.1, 0.45, dot(reflect(-V, vec3(0.0, 1.0, 0.0)), uSunDir));
	// (a path glow under the glints, never noise-masked: masked sparkle blobs read as stacked
	// blocky rectangles across the path. It follows the swell and half the ripple, so the path
	// breaks into bright and darker wave bands instead of one flat sheet)
	vec3 Nh = normalize(vec3(mix(gNLow, N.xz, 0.5), 1.0).xzy);
	float band = smoothstep(0.3, 0.95, pow(max(dot(Nh, H), 0.0), 120.0 / (1.0 + fp * 3.0)));
	float spark = path * (0.25 + 0.4 * band);
	vec3 glitter = uSunColor * (spec + spark) * (1.0 - ssrA) * step(0.0, uSunDir.y + 0.02);
	// soft cap: the glare of a low sun stays bright, sun-coloured water instead of clipping to flat
	// white (the cap scales with the light, so dusk glints stay warm and dim). The wave bands are
	// applied after the cap, so a capped path still shows the waves instead of one flat sheet
	float sunL = dot(uSunColor, vec3(0.2126, 0.7152, 0.0722));
	float glL = dot(glitter, vec3(0.2126, 0.7152, 0.0722));
	// (a lower cap and deeper wave bands: at 0.3 and half depth, a low sun's path near the camera
	// read as one flat, clipped cream sheet)
	float glCap = 0.22 * sunL + 0.04;
	glitter *= inversesqrt(1.0 + (glL / glCap) * (glL / glCap)) * (0.3 + 0.7 * smoothstep(0.1, 0.8, pow(max(dot(Nh, H), 0.0), 40.0 / (1.0 + fp * 3.0))));

	vec3 col = mix(under, refl, F) + glitter;

	// waterline: a thin, broken, low-contrast wet line where the surface meets quay walls, piles,
	// rocks, banks and hulls. The view ray, continued below the surface, meets that geometry only a
	// little under the waterline (the flat bed lies metres down), so the line is where that depth is
	// under about one and a half pixels: thin at any distance, gone once a pixel spans most of a
	// metre, and broken by drifting noise. (A foam band as wide as the depth difference up to 1.3 m
	// plus 5% of the distance read as a plastic hose along the river walls and covered the whole
	// river in white from the air; foam from the coarse 4 m shore field broke into angular shards.)
	float pxW = dist * 2.0 / (uProj[1][1] * uRes.y);
	float tolD = min(0.03 + 1.5 * pxW, mix(1.0, 0.3, vPond));
	float contact = (1.0 - smoothstep(0.0, tolD, thick * max(V.y, 0.0))) * step(0.001, thick) * (1.0 - smoothstep(0.3, 0.7, pxW));
	float brk = smoothstep(0.38, 0.72, texture2D(tNoise, vWorld.xz * 0.23 + vec2(uTime * 0.03, -uTime * 0.02)).a);
	float wet = contact * brk * (1.0 - vPond * 0.5);
	col = mix(col, col * 1.3 + uAmbient * 0.12, wet * 0.5);

	// height fog (same model as the scene)
	{
		vec3 rd = -V;
		float fb = wfbFogParams.x;
		float h0 = max(cameraPosition.y - wfbFogParams.y, -30.0);
		float fdist = dist * dist / (dist + 320.0);
		float k = fb * rd.y * fdist;
		float integ = abs(k) > 1e-3 ? (1.0 - exp(-k)) / k : 1.0 - 0.5 * k;
		float od = fogDensity * exp(-fb * h0) * fdist * integ;
		float ff = (1.0 - exp(-od)) * (wfbFogParams.w > 0.0 ? wfbFogParams.w : 1.0);
		float hd = max(dist - 40.0, 0.0);
		float hz = (0.27 * (1.0 - exp(-hd / 260.0)) + 0.46 * (1.0 - exp(-hd / 1600.0))) * exp(-max(cameraPosition.y, 0.0) / 150.0) * min(fogDensity * 3000.0, 3.0);
		ff = 1.0 - (1.0 - ff) * (1.0 - hz);
		ff = max(ff, smoothstep(700.0, 3200.0, dist) * 0.62);
		ff *= 1.0 - 0.75 * F * ssrA;
		float fmu = max(dot(rd, wfbFogSunDir), 0.0);
		vec3 fc = fogColor + wfbFogSunColor * (pow(fmu, 4.0) * 0.16 + pow(fmu, 32.0) * 1.2) * wfbFogParams.z;
		fc *= mix(vec3(1.0), vec3(0.9, 0.97, 1.08), 1.0 - smoothstep(400.0, 2600.0, dist));
		// (aerial perspective from altitude: the same model as the scene fog, chunks.js)
		float ak = smoothstep(60.0, 300.0, cameraPosition.y) * wfbFogAerial.x;
		if (ak > 0.0) {
			float aw = fogDensity * 3125.0;
			float ah = mix(wfbFogAerial.z, 1.0, smoothstep(1.0, 3.0, aw)) * (1.0 - exp(-pow(max(dist - 400.0, 0.0) / wfbFogAerial.y, 2.0) * aw));
			ah = max(ah, 0.97 * smoothstep(3500.0, 8000.0, dist));
			float af = smoothstep(1500.0, 6000.0, dist);
			vec3 ac = mix(fc * mix(vec3(1.0), vec3(0.8, 0.92, 1.16), wfbFogAerial.w), fc * vec3(1.1, 1.12, 1.12), af);
			float asn = dot(normalize(rd.xz + 1e-5), normalize(wfbFogSunDir.xz + 1e-5));
			ac *= 1.0 + 0.2 * asn * (0.4 + 0.6 * af);
			ac += wfbFogSunColor * (0.45 * pow(asn * 0.5 + 0.5, 3.0) * af);
			ac *= 1.0 + 0.16 * af * (1.0 - smoothstep(0.03, 0.22, -rd.y));
			ff = mix(ff, ah * (wfbFogParams.w > 0.0 ? wfbFogParams.w : 1.0) * (1.0 - 0.75 * F * ssrA), ak);
			fc = mix(fc, ac, ak);
		}
		// (far water stays a touch darker and bluer than the horizon sky: a horizon line, not a void)
		col = mix(col, fc * mix(vec3(1.0), vec3(0.8, 0.86, 0.93), smoothstep(250.0, 1800.0, dist)), ff);
	}
	#ifdef SSR_DEBUG
	col = vec3(ssrA, fract(sceneZ * 0.01), 0.0) * 2.0;
	#endif
	// (last guard: whatever went non-finite above, the water stays its body colour, never a black hole)
	float colS = col.r + col.g + col.b;
	gl_FragColor = vec4(colS >= 0.0 && colS < 3e4 ? col : body, 1.0);
}
#endif`;

// (with SSR, a pre-pass first draws the water with ssrMaterial, which traces the reflections into
// ssrTarget; the water material then resolves them with a depth-aware filter). With no body of
// water in the view frustum (boxes: one per body) the pass only copies its input: neither the
// pre-pass nor the water is drawn
const _wFrustum = new THREE.Frustum();
const _wPV = new THREE.Matrix4();
class WaterPass extends Pass {
  constructor(waterScene, camera, material, ssrMaterial, boxes) {
    super('WaterPass');
    this.waterScene = waterScene;
    this.boxes = boxes || null;
    this.viewCamera = camera;
    this.material = material;
    this.ssrMaterial = ssrMaterial;
    this.ssrTarget = ssrMaterial
      ? new THREE.WebGLRenderTarget(1, 1, { type: THREE.HalfFloatType, minFilter: THREE.NearestFilter, magFilter: THREE.NearestFilter, depthBuffer: false, generateMipmaps: false })
      : null;
    if (this.ssrTarget) {
      this.ssrTarget.texture.name = 'wfb-water-ssr';
      material.uniforms.tSsr.value = this.ssrTarget.texture;
    }
    this.needsDepthTexture = true;
    this.needsSwap = true;
    this.copy = new CopyMaterial();
    this.fullscreenMaterial = this.copy;
    this._clear = new THREE.Color();
  }
  setDepthTexture(depthTexture) {
    this.material.uniforms.tDepth.value = depthTexture;
  }
  setSize(w, h) {
    this.material.uniforms.uRes.value.set(w, h);
    this.material.uniforms.uSsrRes.value.set(w, h);
    if (this.ssrTarget) this.ssrTarget.setSize(w, h);
  }
  render(renderer, inputBuffer, outputBuffer) {
    const u = this.material.uniforms;
    u.tScene.value = inputBuffer.texture;
    const cam = this.viewCamera;
    u.uNear.value = cam.near;
    u.uFar.value = cam.far;
    u.uProj.value.copy(cam.projectionMatrix);
    u.uView.value.copy(cam.matrixWorldInverse);
    let inView = true;
    if (this.boxes) {
      _wFrustum.setFromProjectionMatrix(_wPV.multiplyMatrices(cam.projectionMatrix, cam.matrixWorldInverse));
      inView = this.boxes.some((b) => _wFrustum.intersectsBox(b));
    }
    const ac = renderer.autoClear, sm = renderer.shadowMap.autoUpdate;
    renderer.shadowMap.autoUpdate = false;
    if (this.ssrTarget && inView) {
      // cleared to transparent black: alpha 0 marks "no water here" for the resolve
      renderer.getClearColor(this._clear);
      const ca = renderer.getClearAlpha();
      renderer.setRenderTarget(this.ssrTarget);
      renderer.setClearColor(0x000000, 0);
      renderer.clear(true, false, false);
      renderer.setClearColor(this._clear, ca);
      renderer.autoClear = false;
      this.waterScene.overrideMaterial = this.ssrMaterial;
      renderer.render(this.waterScene, cam);
      this.waterScene.overrideMaterial = null;
      renderer.autoClear = ac;
    }
    this.copy.inputBuffer = inputBuffer.texture;
    renderer.setRenderTarget(this.renderToScreen ? null : outputBuffer);
    renderer.render(this.scene, this.camera);
    if (inView) {
      renderer.autoClear = false;
      renderer.render(this.waterScene, cam);
      renderer.autoClear = ac;
    }
    renderer.shadowMap.autoUpdate = sm;
  }
}

// ----------------------------------------------------------------------------- boats
// Lofted hulls (flared topsides, V bottom, sheer rising to the bow, transom stern), boot stripe
// and antifouling by height, decks, cockpits, masts with spreaders, cambered sails with seams.
// Waterline at y = 0, bow toward -z.
function paint(g, fn) {
  const p = g.attributes.position;
  const arr = new Float32Array(p.count * 3);
  const c = new THREE.Color();
  for (let i = 0; i < p.count; i++) {
    fn(c, p.getX(i), p.getY(i), p.getZ(i));
    arr.set([c.r, c.g, c.b], i * 3);
  }
  g.setAttribute('color', new THREE.BufferAttribute(arr, 3));
  if (!g.attributes.uv) g.setAttribute('uv', new THREE.BufferAttribute(new Float32Array(p.count * 2), 2));
  return g.index ? g.toNonIndexed() : g;
}
const solid = (hex) => {
  const col = new THREE.Color(hex);
  return (c) => c.copy(col);
};

function loftHull({ L, B, D, draft, transom = 0.72, bowRise = 0.35, stations = 14, ribs = 7 }) {
  const pos = [], idx = [];
  const ring = [];
  for (let i = 0; i <= stations; i++) {
    const t = i / stations; // 0 bow .. 1 stern
    const z = -L / 2 + t * L;
    const half = (B / 2) * Math.min(1, Math.pow(Math.sin(Math.min(1, t * 1.7) * Math.PI * 0.5), 0.75)) * (t > 0.75 ? 1 - (1 - transom) * ((t - 0.75) / 0.25) ** 2 : 1);
    const top = D + bowRise * (1 - t) ** 2;
    const keel = -draft * (0.55 + 0.45 * Math.sin(Math.min(1, t * 1.15) * Math.PI)) * (t < 0.04 ? t / 0.04 : 1);
    const pts = [];
    for (let k = 0; k <= ribs; k++) {
      const s = k / ribs; // 0 sheer .. 1 keel
      const x = half * (1.04 - 0.04 * s) * (1 - Math.pow(s, 2.4));
      const y = top + (keel - top) * (1 - Math.cos((s * Math.PI) / 2)) ** 0.85;
      pts.push([x, y, z]);
    }
    ring.push(pts);
  }
  // both sides
  for (const side of [1, -1]) {
    const base = pos.length / 3;
    for (const pts of ring) for (const [x, y, z] of pts) pos.push(x * side, y, z);
    const W = ribs + 1;
    for (let i = 0; i < stations; i++)
      for (let k = 0; k < ribs; k++) {
        const a = base + i * W + k, b = a + W;
        if (side > 0) idx.push(a, b, a + 1, a + 1, b, b + 1);
        else idx.push(a, a + 1, b, a + 1, b + 1, b);
      }
  }
  // transom
  {
    const last = ring[stations];
    const base = pos.length / 3;
    for (const [x, y, z] of last) pos.push(x, y, z);
    for (const [x, y, z] of last) pos.push(-x, y, z);
    const W = ribs + 1;
    for (let k = 0; k < ribs; k++) idx.push(base + k, base + W + k, base + k + 1, base + k + 1, base + W + k, base + W + k + 1);
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setIndex(idx);
  g.computeVertexNormals();
  // deck: strip between the sheer lines, slightly inset
  const dpos = [], didx = [];
  for (let i = 0; i <= stations; i++) {
    const [x, y, z] = ring[i][0];
    dpos.push(-x * 0.98, y - 0.02, z, x * 0.98, y - 0.02, z);
    if (i < stations) {
      const a = i * 2;
      didx.push(a, a + 2, a + 1, a + 1, a + 2, a + 3);
    }
  }
  const deck = new THREE.BufferGeometry();
  deck.setAttribute('position', new THREE.Float32BufferAttribute(dpos, 3));
  deck.setIndex(didx);
  deck.computeVertexNormals();
  return { hull: g, deck, ring };
}

function cambered(luff0, luff1, clew, rows, cols, camber) {
  // luff from luff0 (tack) to luff1 (head); clew is the aft lower corner; camber along the chord
  const pos = [], idx = [];
  const side = new THREE.Vector3();
  for (let r = 0; r <= rows; r++) {
    const v = r / rows;
    const a = new THREE.Vector3().lerpVectors(luff0, luff1, v);
    const b = new THREE.Vector3().lerpVectors(clew, luff1, v);
    const chord = a.distanceTo(b);
    side.set(1, 0, 0);
    for (let c = 0; c <= cols; c++) {
      const u = c / cols;
      const p = new THREE.Vector3().lerpVectors(a, b, u);
      p.addScaledVector(side, camber * chord * 4 * u * (1 - u) * (0.6 + 0.4 * (1 - v)));
      pos.push(p.x, p.y, p.z);
    }
  }
  for (let r = 0; r < rows; r++)
    for (let c = 0; c < cols; c++) {
      const a = r * (cols + 1) + c, b = a + cols + 1;
      idx.push(a, b, a + 1, a + 1, b, b + 1);
    }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setIndex(idx);
  g.computeVertexNormals();
  return g;
}

function sailboatGeometry() {
  const parts = [];
  const L = 6.6, B = 2.2;
  const { hull, deck } = loftHull({ L, B, D: 0.62, draft: 0.38, transom: 0.7, bowRise: 0.28 });
  const top = new THREE.Color(0xf4f2ec), boot = new THREE.Color(0x1d3557), anti = new THREE.Color(0x7a1f1f);
  parts.push(paint(hull, (c, x, y) => c.copy(y < -0.02 ? anti : y < 0.12 ? boot : top)));
  parts.push(paint(deck, solid(0xd9d3c4)));
  // cockpit well and a low cabin trunk
  parts.push(paint(new THREE.BoxGeometry(1.2, 0.08, 1.6).translate(0, 0.58, 1.6), solid(0x5a4a3a)));
  parts.push(paint(new THREE.BoxGeometry(1.25, 0.32, 1.5).translate(0, 0.78, -0.35), solid(0xece9e1)));
  parts.push(paint(new THREE.BoxGeometry(1.27, 0.09, 1.2).translate(0, 0.8, -0.35), solid(0x22303a))); // ports
  // rig: mast, spreaders, boom, forestay
  const mastZ = -0.9, mastH = 8.4;
  parts.push(paint(new THREE.CylinderGeometry(0.045, 0.06, mastH, 6).translate(0, 0.6 + mastH / 2, mastZ), solid(0xc9ccd1)));
  parts.push(paint(new THREE.BoxGeometry(1.4, 0.04, 0.05).translate(0, 5.4, mastZ), solid(0xc9ccd1)));
  parts.push(paint(new THREE.CylinderGeometry(0.035, 0.035, 2.8, 5).rotateX(Math.PI / 2).translate(0, 1.55, mastZ + 1.4), solid(0xc9ccd1)));
  const stay = new THREE.CylinderGeometry(0.01, 0.01, 1, 3);
  const top3 = new THREE.Vector3(0, 0.6 + mastH - 0.4, mastZ), bow3 = new THREE.Vector3(0, 0.75, -L / 2 + 0.15);
  stay.translate(0, 0.5, 0).applyMatrix4(new THREE.Matrix4().makeBasis(new THREE.Vector3(1, 0, 0), bow3.clone().sub(top3), new THREE.Vector3(0, 0, 1)).setPosition(top3));
  parts.push(paint(stay, solid(0x9aa0a6)));
  // mainsail and jib with camber + seam bands
  const sailCol = new THREE.Color(0xf6f2e6), seam = new THREE.Color(0xd9d3c3);
  const seams = (c, x, y) => c.copy(Math.abs(((y * 1.1) % 1) - 0.5) > 0.47 ? seam : sailCol);
  parts.push(paint(cambered(new THREE.Vector3(0, 1.62, mastZ + 0.05), new THREE.Vector3(0, 0.6 + mastH - 0.2, mastZ + 0.05), new THREE.Vector3(0, 1.62, mastZ + 2.75), 7, 5, 0.08), seams));
  parts.push(paint(cambered(new THREE.Vector3(0, 0.95, -L / 2 + 0.3), new THREE.Vector3(0, 0.6 + mastH - 1.1, mastZ - 0.1), new THREE.Vector3(0, 1.0, mastZ + 0.9), 6, 4, 0.1), seams));
  return mergeGeometries(parts);
}

function motorboatGeometry() {
  const parts = [];
  const L = 11, B = 3.8;
  const { hull, deck } = loftHull({ L, B, D: 1.35, draft: 0.75, transom: 0.86, bowRise: 0.55, stations: 16, ribs: 8 });
  const top = new THREE.Color(0xf1efe9), boot = new THREE.Color(0x8a1c1c), anti = new THREE.Color(0x2a2f36);
  parts.push(paint(hull, (c, x, y) => c.copy(y < -0.02 ? anti : y < 0.22 ? boot : top)));
  parts.push(paint(deck, solid(0xcfc6b2)));
  // cabin with a dark window band, flybridge and rail
  parts.push(paint(new THREE.BoxGeometry(2.9, 1.5, 4.4).translate(0, 2.05, 0.6), solid(0xf4f2ec)));
  parts.push(paint(new THREE.BoxGeometry(2.95, 0.55, 4.0).translate(0, 2.3, 0.5), solid(0x1f2b33)));
  parts.push(paint(new THREE.BoxGeometry(3.1, 0.12, 4.8).translate(0, 2.86, 0.6), solid(0xdedad2)));
  parts.push(paint(new THREE.BoxGeometry(2.4, 0.5, 0.06).translate(0, 3.15, -1.6), solid(0x1f2b33))); // windscreen
  parts.push(paint(new THREE.BoxGeometry(0.06, 0.45, 3.6).translate(1.4, 3.1, 0.8), solid(0xc9ccd1)));
  parts.push(paint(new THREE.BoxGeometry(0.06, 0.45, 3.6).translate(-1.4, 3.1, 0.8), solid(0xc9ccd1)));
  parts.push(paint(new THREE.CylinderGeometry(0.05, 0.05, 1.6, 5).translate(0, 3.7, 1.6), solid(0xc9ccd1))); // radar mast
  return mergeGeometries(parts);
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
  // per-body bounds for the pass's frustum test (a little above and below the surface)
  const boxes = geos.map((g) => {
    g.computeBoundingBox();
    return g.boundingBox.clone().expandByVector(new THREE.Vector3(0, 0.5, 0));
  });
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
      tEnv: { value: ctx.sky.reflCube || ctx.sky.envCube },
      uRes: { value: new THREE.Vector2(1, 1) },
      uNear: { value: 0.1 },
      uFar: { value: 4000 },
      uTime: { value: 0 },
      uSunDir: { value: new THREE.Vector3(0, 1, 0) },
      uSunColor: { value: new THREE.Color() },
      uAmbient: { value: new THREE.Color() },
      uShoreBounds: { value: new THREE.Vector4(BOUNDS.minX, BOUNDS.minZ, BOUNDS.maxX - BOUNDS.minX, BOUNDS.maxZ - BOUNDS.minZ) },
      uDeep: { value: new THREE.Color(0.026, 0.06, 0.078) },
      uShallow: { value: new THREE.Color(0.06, 0.11, 0.1) },
      uRain: { value: 0 },
      uChop: { value: 0.42 },
      uProj: { value: new THREE.Matrix4() },
      uView: { value: new THREE.Matrix4() },
      tSsr: { value: null },
      uSsrRes: { value: new THREE.Vector2(1, 1) },
      fogColor: { value: ctx.engine.scene.fog.color },
      fogDensity: { value: 0.0003 },
      wfbFogParams: { value: FOG_UNIFORMS.wfbFogParams },
      wfbFogSunDir: { value: FOG_UNIFORMS.wfbFogSunDir },
      wfbFogSunColor: { value: FOG_UNIFORMS.wfbFogSunColor },
      wfbFogAerial: { value: FOG_UNIFORMS.wfbFogAerial },
    },
    depthTest: false,
    depthWrite: false,
  });
  const mesh = new THREE.Mesh(geo, material);
  mesh.name = 'water';
  mesh.frustumCulled = false;
  const waterScene = new THREE.Scene();
  waterScene.add(mesh);
  // the reflection pre-pass shares the water material's uniforms (same objects)
  const ssrMaterial = ssrSteps
    ? new THREE.ShaderMaterial({
        name: 'wfb-water-ssr',
        vertexShader: VERT,
        fragmentShader: FRAG,
        defines: { SSR_STEPS: ssrSteps, SSR_PASS: 1 },
        uniforms: material.uniforms,
        depthTest: false,
        depthWrite: false,
      })
    : null;
  const pass = new WaterPass(waterScene, camera, material, ssrMaterial, boxes);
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
    // a mixed fleet: dinghies to small keelboats, heeled to the breeze, sailcloth from white to tan
    if (p) sails.push({ ...p, heading: rng.float(-Math.PI, Math.PI), speed: rng.float(0.6, 1.6), phase: rng.float(0, 6.28), heel: rng.pick([-1, 1]) * rng.float(0.1, 0.32), size: rng.float(0.75, 1.35), tint: rng.pick(['#ffffff', '#fff6e6', '#f2e6cf', '#e9eef5', '#f7efe0', '#dfd2bc']), kind: 'sail' });
  }
  const motors = [];
  for (let i = 0; i < 7; i++) {
    const p = pickPoint(harbor.poly, 40);
    if (p) motors.push({ ...p, heading: rng.float(-Math.PI, Math.PI), speed: rng.float(0, 2.5), phase: rng.float(0, 6.28), heel: 0, size: rng.float(0.85, 1.25), tint: rng.pick(['#ffffff', '#f4f1ea', '#e8edf2']), kind: 'motor' });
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
  const tc = new THREE.Color();
  sails.forEach((b, i) => sailIM.setColorAt(i, tc.set(b.tint)));
  motors.forEach((b, i) => motorIM.setColorAt(i, tc.set(b.tint)));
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
        _m.compose(_p.set(b.x, level + bob, b.z), _q, _s.setScalar(b.size ?? 1));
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
