import * as THREE from 'three';
import { LUT_GLSL } from './atmosphere.js';

// Sky dome: physically based scattering (LUT) + sun disc & aureole + two animated cloud layers
// (fair-weather cumulus and high cirrus) + moon, stars and city light-pollution glow at night.
// Drawn at the far plane after opaque geometry (early-z keeps it cheap). ENV_MODE adds a lit
// ground hemisphere for image-based lighting captures.

export function createSkyUniforms(noiseTex, lutTex) {
  return {
    tLut: { value: lutTex },
    tNoise: { value: noiseTex },
    uSunDir: { value: new THREE.Vector3(0, 1, 0) },
    uMoonDir: { value: new THREE.Vector3(0, -1, 0) },
    uSkyScale: { value: 1 },
    uSunDisc: { value: new THREE.Color(1, 1, 1) },
    uNight: { value: 0 },
    uTime: { value: 0 },
    uCloudCover: { value: 0.36 },
    uCloudDensity: { value: 1 },
    uCloudSteps: { value: 12 },
    uCloudModel: { value: 0 },
    uCirrus: { value: 0.55 },
    uCloudSun: { value: new THREE.Color(1, 1, 1) },
    uCloudAmb: { value: new THREE.Color(0.5, 0.6, 0.8) },
    uCirrusColor: { value: new THREE.Color(1, 1, 1) },
    uWind: { value: new THREE.Vector2(0.012, 0.004) },
    uHorizon: { value: new THREE.Color(0.6, 0.7, 0.8) },
    uHorizonSun: { value: new THREE.Color(0, 0, 0) },
    uOvercast: { value: 0 },
    uMoonColor: { value: new THREE.Color(1, 1, 1) },
    uStars: { value: 0 },
    uNightZenith: { value: new THREE.Color(0.002, 0.004, 0.012) },
    uNightHorizon: { value: new THREE.Color(0.03, 0.028, 0.035) },
    uGround: { value: new THREE.Color(0.1, 0.09, 0.08) },
    uBounce: { value: new THREE.Color(0, 0, 0) },
    uHazeHeight: { value: 0.08 },
    uTwiZenith: { value: new THREE.Color(0, 0, 0) },
    uTwiHorizon: { value: new THREE.Color(0, 0, 0) },
    tClouds: { value: null },
    uCloudTex: { value: 0 },
    uCloudRot: { value: 0 },
  };
}

const VERT = /* glsl */ `
varying vec3 vWorldDir;
void main() {
	vec4 wp = modelMatrix * vec4(position, 1.0);
	vWorldDir = wp.xyz - cameraPosition;
	vec4 p = projectionMatrix * viewMatrix * wp;
	#ifdef ENV_MODE
	gl_Position = p;
	#else
	gl_Position = p.xyww; // far plane
	#endif
}`;

const FRAG = /* glsl */ `
precision highp float;
varying vec3 vWorldDir;
uniform sampler2D tLut;
uniform sampler2D tNoise;
uniform vec3 uSunDir;
uniform vec3 uMoonDir;
uniform float uSkyScale;
uniform vec3 uSunDisc;
uniform float uNight;
uniform float uTime;
uniform float uCloudCover;
uniform float uCloudDensity;
uniform float uCirrus;
uniform vec3 uCloudSun;
uniform vec3 uCloudAmb;
uniform vec3 uCirrusColor;
uniform vec2 uWind;
uniform vec3 uHorizon;
uniform vec3 uHorizonSun;
uniform float uOvercast;
uniform vec3 uMoonColor;
uniform float uStars;
uniform vec3 uNightZenith;
uniform vec3 uNightHorizon;
uniform vec3 uGround;
uniform vec3 uBounce;
uniform float uHazeHeight;
uniform vec3 uTwiZenith;
uniform vec3 uTwiHorizon;
${LUT_GLSL}

float hash13(vec3 p) {
	p = fract(p * 0.1031);
	p += dot(p, p.zyx + 31.32);
	return fract((p.x + p.y) * p.z);
}

vec3 horizonFog(vec3 dir) {
	float mu = max(dot(dir, uSunDir), 0.0);
	#ifdef ENV_MODE
	// the lighting capture leaves out the forward-scatter glow around the sun: it comes from the
	// sun's direction, so it belongs to the (shadowed) key light; in the IBL it lit every shadow
	// with unshadowed sunlight and flattened the sun shadows
	return uHorizon + uHorizonSun * (pow(mu, 4.0) * 0.08);
	#else
	return uHorizon + uHorizonSun * (pow(mu, 4.0) * 0.16 + pow(mu, 32.0) * 1.2);
	#endif
}

// fair-weather cumulus / stratocumulus layer; returns rgb (premultiplied) + alpha.
// Everything is evaluated analytically in the shader (no magnified texture: bilinear texels
// smeared into streaks and torn, blurry margins). Shapes are sums of jittered gaussian puffs
// (rounded cumulus heads, smooth everywhere) gathered into a few large formations by a
// low-frequency coverage field; the margins are softened by fbm whose octaves fade out at the
// pixel footprint (soft, wispy edges that never alias toward the horizon). Every octave is rotated differently
// so no direction dominates (no parallel streaks).
const mat2 CR1 = mat2(0.8, 0.6, -0.6, 0.8);
const mat2 CR2 = mat2(0.28, -0.96, 0.96, 0.28);
const mat2 CR3 = mat2(-0.5, 0.866, -0.866, -0.5);
float hash12(vec2 p) {
	vec3 p3 = fract(vec3(p.xyx) * 0.1031);
	p3 += dot(p3, p3.yzx + 33.33);
	return fract((p3.x + p3.y) * p3.z);
}
vec2 hash22(vec2 p) {
	vec3 p3 = fract(vec3(p.xyx) * vec3(0.1031, 0.103, 0.0973));
	p3 += dot(p3, p3.yzx + 33.33);
	return fract((p3.xx + p3.yz) * p3.zy);
}
float vnoise(vec2 p) {
	vec2 i = floor(p), f = fract(p);
	vec2 u = f * f * f * (f * (f * 6.0 - 15.0) + 10.0);
	return mix(mix(hash12(i), hash12(i + vec2(1.0, 0.0)), u.x), mix(hash12(i + vec2(0.0, 1.0)), hash12(i + vec2(1.0, 1.0)), u.x), u.y);
}
// rounded cumulus heads: jittered gaussian puffs of random size and weight (metaballs)
float puffs(vec2 p) {
	vec2 i = floor(p), f = fract(p);
	float s = 0.0;
	for (int y = -1; y <= 1; y++) {
		for (int x = -1; x <= 1; x++) {
			vec2 o = vec2(float(x), float(y));
			vec2 h = hash22(i + o);
			vec2 r = o + 0.1 + h * 0.8 - f;
			s += (0.55 + 0.45 * h.y) * exp(-dot(r, r) * (4.0 + 3.0 * h.x));
		}
	}
	return min(s, 1.2);
}
// soft wispy margins: smooth value-noise fbm (zero mean); fp = pixel footprint at the first octave
float cloudSoft(vec2 p, float fp) {
	float s = 0.0, a = 0.5;
	for (int o = 0; o < 5; o++) {
		s += (vnoise(p) - 0.5) * a * (1.0 - smoothstep(0.15, 0.5, fp));
		p = CR1 * p * 2.05 + 3.1;
		fp *= 2.05;
		a *= 0.5;
	}
	return s;
}
vec2 cloudWarp(vec2 p) {
	return p + (vec2(vnoise(CR3 * p * 1.2 + 0.37), vnoise(CR1 * p * 0.7 - 4.2)) - 0.5) * 0.3;
}
// coverage field: groups the puffs into a few large formations with clear sky between
float cloudCover(vec2 pw) {
	vec2 q = CR1 * pw * 0.45;
	float f = vnoise(q + 0.61) * 0.55;
	q = CR2 * q * 2.03;
	f += vnoise(q + 1.7) * 0.3;
	q = CR3 * q * 2.05;
	f += vnoise(q + 3.1) * 0.15;
	return f - 0.5;
}
float cloudHeads(vec2 pw) {
	return puffs(CR2 * pw * 1.5 + 0.13) * 0.6 + puffs(CR3 * pw * 4.0 + 0.42) * 0.15;
}
uniform float uCloudModel;
float cuFair = 0.0; // 1 when the soft model draws fair-weather clouds (fewer, darker-based)
vec4 cumulus(vec3 dir, float cosSun, vec2 p, float fw) {
	if (dir.y <= 0.0) return vec4(0.0);
	// clouds bank up a little toward the horizon (long sight lines through the layer)
	float lo = 1.0 - uCloudCover - 0.04 * (1.0 - smoothstep(0.03, 0.32, dir.y)) + cuFair * (0.11 + 0.2 * smoothstep(0.12, 0.5, dir.y));
	vec2 pw = cloudWarp(p);
	float cov = cloudCover(pw) + 0.06;
	// puffs swell where the coverage gathers them and stay weak in the clear patches (no scraps)
	float hm = 0.4 + 0.6 * smoothstep(-0.19, 0.26, cov);
	// fair weather: the coverage gathers the clouds into fields (more, bigger clouds where it is
	// high, fewer lone puffs out in the clear sky)
	float fld = cuFair * 0.1 * smoothstep(0.0, 0.25, cov);
	float b = cov + cloudHeads(pw) * hm + fld;
	float w = smoothstep(lo - 0.06, lo + 0.02, b);
	if (w <= 0.0) return vec4(0.0);
	float det = cloudSoft(p * 6.0, fw * 6.0);
	// (fair weather: the detail frays the margins only, it never eats holes into a cloud's body)
	det *= mix(1.0, det > 0.0 ? 1.0 : 1.0 - smoothstep(lo + 0.04, lo + 0.22, b), cuFair);
	float n = b + det * 0.42 * w;
	// soft margin, never narrower than the pixel footprint (no torn or noisy edges)
	float ew = min(fw * 8.0, 0.1) + 0.032 + uOvercast * 0.5;
	float d = smoothstep(lo - 0.01, lo + ew, n);
	if (d <= 0.001) return vec4(0.0);
	// Beer-Lambert march toward the sun across the formation: sun-facing flanks lit, far sides shaded
	float lowSun = 1.0 - smoothstep(0.06, 0.4, uSunDir.y);
	vec2 sdir = normalize(uSunDir.xz + 1e-5) * (1.0 + 0.5 * lowSun);
	float od = 0.0, tPrev = 0.0;
	for (int i = 1; i <= 4; i++) {
		float fi = float(i);
		float t = 0.025 * fi + 0.01 * fi * fi;
		od += max(cov + cloudHeads(pw + sdir * t) * hm + fld - lo, 0.0) * (t - tPrev);
		tPrev = t;
	}
	float Ls = exp(-od * 40.0 * uCloudDensity) * (1.0 - uOvercast * 0.6);
	float T = max(n - lo, 0.0);
	// transmittance up through the cloud to its sunlit top: thin parts glow, thick cores go grey
	float baseT = exp(-T * (9.0 + 5.0 * cuFair) * uCloudDensity);
	// overhead we see the bases, toward the horizon the flanks (lit on the side facing the sun;
	// looking away from the sun, the visible face is the sunlit one)
	float below = smoothstep(0.1, 0.55, dir.y);
	float sunTerm = mix(Ls, baseT * (0.55 + 0.45 * Ls), below);
	sunTerm = mix(sunTerm, max(sunTerm, 0.75 * (0.6 + 0.4 * baseT)), (1.0 - below) * max(-cosSun, 0.0) * 0.5);
	// silver lining: thin margins glow when the sun is behind the cloud
	float silver = (pow(max(cosSun, 0.0), 6.0) * 1.2 + pow(max(cosSun, 0.0), 40.0) * 3.0) * exp(-T * 16.0);
	vec3 col = uCloudAmb * (0.6 + 0.4 * baseT) + uCloudSun * (sunTerm * 0.95 + silver);
	// fair weather: tops kept out of the tone curve's shoulder so the grey bases and shaded flanks read
	col = mix(col, uCloudAmb * (0.4 + 0.4 * baseT) + uCloudSun * 0.62 * (sunTerm * (0.45 + 0.55 * baseT) + silver), cuFair);
	// distant clouds sink into the horizon haze above the treeline
	col = mix(col, horizonFog(dir), (1.0 - smoothstep(0.02, 0.3, dir.y)) * 0.65);
	// fair weather keeps its clouds low over the skyline: overhead only thin, faded scraps
	float a = d * smoothstep(0.02, 0.2, dir.y) * (1.0 - cuFair * 0.6 * smoothstep(0.2, 0.5, dir.y));
	return vec4(col * a, a);
}

// ---- fair-weather cumulus as a 2.5D height field marched through a slab (flat bases, heaped
// tops, real self-shadowing). Each heap is a union of sphere caps at three scales (big heaps,
// a second rotated lattice that breaks the grid, small turrets on top): where caps meet the
// surface creases, so billows read with shadowed crevices instead of one smooth cotton ball.
// Coordinates: p = horizontal position in units of the cloud-base altitude, q = p * CU_F0 (the
// pattern space), s = 0..1 through the slab.
const float CU_C = 0.12;   // projection offset (bounded distance at the horizon)
const float CU_TH = 0.5;   // slab thickness relative to the base altitude
const float CU_F0 = 1.0;   // pattern scale
const float CU_HS = 1.5 / (CU_F0 * CU_TH); // cap height (q units) -> slab fraction
uniform float uCloudSteps;
float cuThin = 0.0;        // per-pixel thinning of the field (clearer sky overhead)
// union of jittered sphere caps: height of the tallest cap over x (cell units)
float sphLat(vec2 x, float rad, float j, float rv) {
	vec2 i = floor(x), f = fract(x);
	float m = 0.0;
	for (int y = -1; y <= 1; y++) {
		for (int xx = -1; xx <= 1; xx++) {
			vec2 o = vec2(float(xx), float(y));
			vec2 h = hash22(i + o);
			vec2 r = o + 0.5 - j * 0.5 + h * j - f;
			float R = rad * (1.0 - rv + rv * h.y);
			m = max(m, R * R - dot(r, r));
		}
	}
	return sqrt(max(m, 0.0));
}
// coverage drive of the heaps at a warped position
float cuK(vec2 w) {
	return (cloudCover(w) + 0.06 + uCloudCover - 0.66 - cuThin) / 0.22;
}
// heap height (slab fraction) at warped position w for coverage drive k (0 in clear sky). The
// heaps switch on quickly with coverage: whole clouds or none, never a scatter of tiny pebbles.
float cuSph(vec2 w, float k) {
	k = clamp(k * 3.0, 0.0, 1.0);
	if (k <= 0.0) return 0.0;
	float hb = sphLat(CR2 * w * 1.5 + 0.13, 0.7 * k, 0.8, 0.5) * (1.0 / 1.5);
	hb = max(hb, sphLat(CR1 * w * 2.3 + vec2(0.71, 0.29), 0.6 * k, 0.8, 0.6) * (0.85 / 2.3));
	if (hb > 0.0) hb = max(hb, hb * 0.8 + sphLat(CR3 * w * 4.0 + 0.42, 0.5 * min(hb * 8.0, 1.0), 0.9, 0.5) * 0.25);
	return hb * CU_HS;
}
float cuField(vec2 q) {
	vec2 w = cloudWarp(q);
	return cuSph(w, cuK(w));
}
vec2 cuDq, cuOff;
// heap height along the current ray at slab fraction s
float cuRay(float s) {
	return cuField(cuDq * (1.0 + CU_TH * s) + cuOff);
}
float cuHG(float c, float g) {
	return (1.0 - g * g) / pow(1.0 + g * g - 2.0 * g * c, 1.5);
}
vec4 cumulus3(vec3 dir, float cosSun, vec2 dp, vec2 off, float fw) {
	if (dir.y <= 0.0) return vec4(0.0);
	vec2 dq = dp * CU_F0;
	// fewer heaps high overhead: the clouds bank toward the horizon, the top of the frame stays
	// open blue (no single huge blob above the camera)
	cuThin = 0.2 * smoothstep(0.16, 0.6, dir.y);
	// the low-frequency coverage at five points through the slab: rays that pass well clear of
	// every formation skip the march
	cuDq = dq;
	cuOff = off;
	float kMax = -1e3;
	for (int c = 0; c < 5; c++) kMax = max(kMax, cuK(cloudWarp(dq * (1.0 + CU_TH * float(c) * 0.25) + off)));
	if (kMax < -0.9) return vec4(0.0);
	#ifdef ENV_MODE
	float N = 8.0;
	#else
	// more steps low in the sky, where a ray crosses the slab over a long horizontal run
	float N = floor(uCloudSteps * (1.0 + 1.0 * (1.0 - smoothstep(0.08, 0.45, dir.y))));
	#endif
	// march up through the slab to the first crossing (bracketed, then refined by secant steps)
	float sa = -1.0, da = -1.0, sb = 0.0, db = 0.0;
	float dPrev = -1.0, sPrev = 0.0, pen = -1.0, sPen = 0.0;
	bool hit = false;
	for (int i = 0; i <= 32; i++) {
		if (float(i) > N) break;
		float s = float(i) / N;
		float f = cuRay(s);
		float d = f - s;
		if (f > 0.0 && d > pen) { pen = d; sPen = s; }
		if (d > 0.0) {
			if (i > 0) { sa = sPrev; da = dPrev; }
			sb = s; db = d; hit = true;
			break;
		}
		dPrev = d; sPrev = s;
	}
	if (!hit && pen < -0.2) return vec4(0.0);
	float sh = sPen;
	if (hit) {
		// how deep the ray goes in just past the crossing: solid interior vs a grazed rim
		float sIn = min(sb + 1.2 / N, 1.0);
		float dIn = cuRay(sIn) - sIn;
		pen = max(db, dIn);
		if (sa < 0.0) sh = 0.0; // entered through the flat base
		else {
			for (int r = 0; r < 3; r++) {
				float sm = sa + (sb - sa) * clamp(-da / max(db - da, 1e-5), 0.1, 0.9);
				float dm = cuRay(sm) - sm;
				if (dm > 0.0) { sb = sm; db = dm; } else { sa = sm; da = dm; }
			}
			sh = sa + (sb - sa) * clamp(-da / max(db - da, 1e-5), 0.0, 1.0);
		}
	}
	vec2 q = dq * (1.0 + CU_TH * sh) + off;
	vec2 wq = cloudWarp(q);
	float kq = cuK(wq);
	// fine billow detail: bumps the surface normal and frays the silhouette
	float det = cloudSoft(q * 6.0, fw * CU_F0 * 6.0);
	// surface normal of the heap (finite differences over p), or straight down on the base
	vec3 nrm = vec3(0.0, -1.0, 0.0);
	if (sh > 0.001) {
		const float dd = 0.01;
		vec2 ox = vec2(dd * CU_F0, 0.0), oz = vec2(0.0, dd * CU_F0);
		float h0 = cuSph(wq, kq) + det * 0.08;
		float hx = cuSph(wq + ox, kq) + cloudSoft((q + ox) * 6.0, fw * CU_F0 * 6.0) * 0.08;
		float hz = cuSph(wq + oz, kq) + cloudSoft((q + oz) * 6.0, fw * CU_F0 * 6.0) * 0.08;
		nrm = normalize(vec3(-(hx - h0) / dd, 1.0 / CU_TH, -(hz - h0) / dd));
	}
	float wrapL = clamp((dot(nrm, uSunDir) + 0.3) / 1.3, 0.0, 1.0);
	// light march toward the sun through neighbouring heaps (self-shadowing, dark crevices)
	vec2 sxz = normalize(uSunDir.xz + 1e-5);
	float tanEl = uSunDir.y / max(length(uSunDir.xz), 0.05);
	float secEl = sqrt(1.0 + tanEl * tanEl);
	float tl = 0.0, tp = 0.0;
	for (int j = 0; j < 5; j++) {
		float fj = float(j) + 1.0;
		float t = 0.018 * fj + 0.0125 * fj * fj;
		float sj = sh + tanEl * t / CU_TH;
		float hj = sj < 1.0 ? cuField(q + sxz * (t * CU_F0)) : 0.0;
		tl += smoothstep(0.0, 0.35, hj - sj) * (t - tp) * secEl;
		tp = t;
	}
	float od = tl * 24.0 * uCloudDensity;
	float Ls = exp(-od) * wrapL * (1.0 - uOvercast * 0.6);
	// many-times-scattered light: thick heaps transmit a soft grey glow (bases are grey, not black)
	float Lms = (0.75 + 0.25 * wrapL) / (1.0 + tl * 8.0);
	float phase = min(0.6 * cuHG(cosSun, 0.55) + 0.4 * cuHG(cosSun, -0.25), 4.0);
	// silver lining: thin rims glow when the sun is behind the cloud
	float rim = 3.0 * pow(max(cosSun, 0.0), 6.0) * exp(-max(pen, 0.0) * 12.0);
	float ao = 0.3 + 0.7 * smoothstep(0.0, 0.7, sh);
	vec3 col = uCloudSun * 0.7 * (Ls * phase + 0.6 * Lms + rim) + uCloudAmb * ao;
	col = mix(col, horizonFog(dir), (1.0 - smoothstep(0.02, 0.3, dir.y)) * 0.6);
	// soft, frayed margins (never a hard cut-out edge)
	float a = smoothstep(-0.12, 0.3, pen + det * 1.1) * smoothstep(0.0, 0.12, dir.y);
	return vec4(col * a, a);
}

vec4 cirrus(vec3 dir, float cosSun) {
	if (dir.y <= 0.0 || uCirrus <= 0.0) return vec4(0.0);
	float t = 9.0 / (dir.y + 0.03);
	vec2 p = dir.xz * t * 0.008 + uWind * uTime * 0.5;
	// faint high wisps; their orientation wanders across the sky (no parallel streak pattern)
	float ang = (texture2D(tNoise, p * 0.035 + 0.3).r - 0.5) * 3.2;
	vec2 cs = vec2(cos(ang), sin(ang));
	vec2 q = mat2(cs.x, cs.y, -cs.y, cs.x) * p;
	q += (vec2(texture2D(tNoise, p * 0.05 + 0.3).g, texture2D(tNoise, p * 0.045 + 0.6).r) - 0.5) * 0.6;
	float n = texture2D(tNoise, q * vec2(0.9, 1.25)).g * 0.6 + texture2D(tNoise, CR1 * q * 2.6 + 0.2).a * 0.4;
	float m = texture2D(tNoise, CR3 * p * 0.25 + 0.7).r;
	float d = smoothstep(0.58, 0.9, n) * smoothstep(0.45, 0.8, m) * uCirrus;
	float a = d * smoothstep(0.1, 0.4, dir.y) * 0.26;
	vec3 col = uCirrusColor * (1.0 + pow(max(cosSun, 0.0), 8.0) * 2.0) + uCloudAmb * 0.4;
	return vec4(col * a, a);
}

// fair weather: a photographed cloud layer instead of any procedural cloud field (puffs read as
// sprites, streaks fanned out around the sun, cell noise read as a print). The layer is the upper
// hemisphere of a CC0 Poly Haven sky (kloofendal_48d_partly_cloudy_puresky), separated offline
// into cloud coverage (alpha) and cloud lightness (rgb, stored as a square root) so it can be
// relit here: grey-blue sky-lit bases, sun-coloured lit parts, a silver lining on the thin
// margins toward the sun and warm underlighting from a low sun. The panorama is turned so its
// own (cleared) sun sector faces away from the game's sun, and drifts slowly
uniform sampler2D tClouds;
uniform float uCloudTex;
uniform float uCloudRot;
// The photo's own sun sector (u ~ 0.44-0.75: its cleared sun, then a sparse stretch) is near
// empty: looking that way, one lone puff hung in a blank sky. It is filled with the clouds of the
// crisp stretch before it (0.36 of a turn back, so never in view at the same time), laid over
// what is there (coverage union, lightness weighted by coverage). (Borrowed from half a turn away
// they were the photo's flat, front-lit side: soft-edged grey blobs that read as a lower
// resolution than the crisp clouds and lay over them.) They only fill open sky (none near a cloud
// already there), their coverage is firmed to the crisp clouds' edge, and lightness eased up a little
const vec2 FILL_OFF = vec2(-0.36, 0.0);
const float FILL_LIFT = 0.2;
float gFillK = 1.0, gFillCrisp = 1.0;
vec4 cloudTap(vec2 uv, vec2 gx, vec2 gy) {
	vec4 t = textureGrad(tClouds, uv, gx, gy);
	float u = fract(uv.x);
	float fw = smoothstep(0.4, 0.47, u) * (1.0 - smoothstep(0.73, 0.8, u)) * gFillK;
	if (fw > 0.0) {
		vec4 t2 = textureGrad(tClouds, uv + FILL_OFF, gx, gy);
		t2.rgb = 1.0 - (1.0 - t2.rgb) * (1.0 - FILL_LIFT);
		float a2 = mix(t2.a, smoothstep(0.1, 0.7, t2.a), gFillCrisp) * fw;
		float au = 1.0 - (1.0 - t.a) * (1.0 - a2);
		t.rgb = (t.rgb * t.a + t2.rgb * a2) / max(t.a + a2, 1e-4);
		t.a = au;
	}
	return t;
}
float cloudCovLod(vec2 uv, float lod) {
	float a = textureLod(tClouds, uv, lod).a;
	float u = fract(uv.x);
	float fw = smoothstep(0.4, 0.47, u) * (1.0 - smoothstep(0.73, 0.8, u)) * gFillK;
	if (fw > 0.0) a = 1.0 - (1.0 - a) * (1.0 - textureLod(tClouds, uv + FILL_OFF, lod).a * fw);
	return a;
}
vec4 photoClouds(vec3 dir, float cosSun, vec3 skyC) {
	// (derivatives taken before any branch; the azimuth seam picks the continuous of two
	// parameterizations, so mip selection never jumps there)
	float u1 = atan(dir.z, dir.x) * 0.15915494;
	float u2 = fract(u1);
	vec2 g1 = vec2(dFdx(u1), dFdy(u1)), g2 = vec2(dFdx(u2), dFdy(u2));
	vec2 gu = dot(g1, g1) < dot(g2, g2) ? g1 : g2;
	float v = asin(clamp(dir.y, 0.0, 1.0)) * 0.63661977;
	vec2 gv = vec2(dFdx(v), dFdy(v));
	vec2 uv = vec2(u1 + uCloudRot + uTime * 0.00012, v);
	vec2 gx = vec2(gu.x, gv.x), gy = vec2(gu.y, gv.y);
	gFillK = 1.0 - smoothstep(0.04, 0.2, textureLod(tClouds, uv, 4.5).a);
	vec4 t = cloudTap(uv, gx, gy);
	// the coverage separated from the photo keeps a per-texel grain in thin cloud (about one texel
	// per pixel on screen: stippled, dithered-looking undersides): four bilinear taps half a texel
	// off make a 3x3 tent, and the difference to it is cored, so grain below ~15 levels goes and
	// cloud edges keep their own step
	vec2 ho = vec2(0.5 / 4096.0, 0.5 / 1024.0);
	float tb = 0.25 * (cloudTap(uv + ho, gx, gy).a + cloudTap(uv - ho, gx, gy).a
		+ cloudTap(uv + vec2(ho.x, -ho.y), gx, gy).a + cloudTap(uv - vec2(ho.x, -ho.y), gx, gy).a);
	float td = t.a - tb;
	t.a = tb + td * smoothstep(0.06, 0.16, abs(td));
	// grain: thin cloud separated from the photo keeps a speckle a few texels across (moth-eaten,
	// dissolving veils). Where the coverage blurred over ~3 texels is smooth (no outline crosses it)
	// and not yet a thick body, the blurred coverage replaces the speckled one; outlines, small
	// puffs and thick bodies keep their own
	float grK = 1.0;
	{
		float tpp = max(length(gx * vec2(4096.0, 1024.0)), length(gy * vec2(4096.0, 1024.0)));
		float lb = log2(max(tpp, 1.0)) + 1.6;
		vec2 go = vec2(2.5 / 4096.0, 2.5 / 1024.0) * max(tpp, 1.0);
		float w0 = cloudCovLod(uv, lb);
		vec2 wg = vec2(cloudCovLod(uv + vec2(go.x, 0.0), lb) - cloudCovLod(uv - vec2(go.x, 0.0), lb),
			cloudCovLod(uv + vec2(0.0, go.y), lb) - cloudCovLod(uv - vec2(0.0, go.y), lb));
		float keep = max(smoothstep(0.12, 0.3, length(wg)), smoothstep(0.55, 0.8, w0));
		t.a = mix(t.a, w0, (1.0 - keep) * grK);
	}
	// pinholes: specks of open sky a texel or two across inside a cloud body (bright dots in a dusk
	// cloud, dark ones in a sunlit one) are closed. Where a ring of taps 1.6 texels out is cloud all
	// round, coverage comes up to the ring's minimum and the lightness to the ring's mean; a cloud's
	// outline is never grown (its ring always reaches open sky)
	float phK = 1.0;
	{
		vec2 rr = vec2(1.6 / 4096.0, 1.6 / 1024.0);
		vec4 q0 = cloudTap(uv + rr * vec2(1.0, 0.0), gx, gy), q1 = cloudTap(uv + rr * vec2(-1.0, 0.0), gx, gy);
		vec4 q2 = cloudTap(uv + rr * vec2(0.5, 0.87), gx, gy), q3 = cloudTap(uv + rr * vec2(-0.5, 0.87), gx, gy);
		vec4 q4 = cloudTap(uv + rr * vec2(0.5, -0.87), gx, gy), q5 = cloudTap(uv + rr * vec2(-0.5, -0.87), gx, gy);
		float rmin = min(min(min(q0.a, q1.a), min(q2.a, q3.a)), min(q4.a, q5.a));
		float pit = smoothstep(0.08, 0.25, rmin - t.a) * smoothstep(0.2, 0.45, rmin) * phK;
		t.a = mix(t.a, rmin, pit);
		t.rgb = mix(t.rgb, (q0.rgb + q1.rgb + q2.rgb + q3.rgb + q4.rgb + q5.rgb) / 6.0, pit);
	}
	// dusk: the outline softens (against the dim sky the photo's ragged, sunlit-cloud edge read as a
	// paper cut-out)
	float duskK = (1.0 - smoothstep(0.02, 0.14, uSunDir.y)) * (1.0 - uNight);
	const float DUSK_SOFT = 0.55;
	if (duskK > 0.0) t.a = mix(t.a, min(t.a, cloudCovLod(uv, 2.6) * 1.15), DUSK_SOFT * duskK);
	#ifdef REFL_MODE
	// (the water's sky: rippled water never mirrors a cloud's outline crisply; at full sharpness the
	// reflected clouds lay on the river as hard-edged, flat white patches)
	t.a = mix(t.a, cloudCovLod(uv, 3.0), 0.7);
	#endif
	float a = t.a * smoothstep(0.005, 0.07, dir.y) * uCloudTex;
	if (a <= 0.002) return vec4(0.0);
	float L = t.r * t.r;
	// relief: the coverage, blurred by the mip chain, read as a height field and lit from above and
	// from the sun's side at two scales (billows, then the whole cloud): sunlit tops and sun-facing
	// flanks bright, flat bases and far flanks in grey-blue shade
	float ce = sqrt(max(1.0 - dir.y * dir.y, 0.0025));
	vec3 eAz = vec3(-dir.z, 0.0, dir.x) / ce;
	vec3 eEl = cross(eAz, dir);
	vec2 ld = normalize(vec2(dot(uSunDir, eAz), max(dot(uSunDir, eEl), 0.0) + 0.8));
	vec2 lt = vec2(ld.x * 0.15915494 / ce, ld.y * 0.63661977);
	float d1 = cloudCovLod(uv + lt * 0.012, 2.5) - cloudCovLod(uv - lt * 0.012, 2.5);
	float d2 = cloudCovLod(uv + lt * 0.035, 4.2) - cloudCovLod(uv - lt * 0.035, 4.2);
	float lit = clamp(0.5 - 0.55 * d1 - 0.75 * d2, 0.0, 1.0);
	vec3 col = uCloudAmb * (0.45 + 0.35 * L) * (0.82 + 0.26 * lit) + uCloudSun * 0.62 * L * (0.25 + 0.75 * L) * (0.42 + 0.88 * lit);
	float fwd = max(cosSun, 0.0);
	// close to the sun a cloud is backlit: forward scattering makes the whole cloud glow, thin
	// parts most, and keeps its thick body near the brightness of the bright sky around the sun
	// (a body darkened 40% under a thin bright rim read as a dark smudge with a cut-out outline)
	col *= 1.0 - 0.2 * smoothstep(0.95, 0.998, fwd) * smoothstep(0.5, 0.95, t.a);
	col += uCloudSun * (0.2 * pow(fwd, 6.0) + 0.3 * pow(fwd, 40.0)) * (1.0 - 0.3 * smoothstep(0.3, 0.9, t.a));
	// a low sun lights the clouds near it from below, warm
	float lowS = 1.0 - smoothstep(0.04, 0.3, uSunDir.y);
	col += uCloudSun * 0.55 * pow(fwd, 3.0) * lowS * (0.4 + 0.6 * L);
	// dusk (the sun a few degrees up or already set): the clouds lose the direct sun but not the
	// glowing sky. They are lit by the sky around them, so they stay a little darker than it, blue-
	// grey, instead of black ink blots, and their flanks toward the set sun catch the warm afterglow
	if (duskK > 0.0) {
		vec2 hdc = normalize(dir.xz + vec2(1e-5));
		float ssc = max(dot(hdc, normalize(uSunDir.xz + vec2(1e-5))), 0.0);
		float thin = 1.0 - smoothstep(0.3, 0.9, t.a);
		float skl = dot(skyC, vec3(0.2126, 0.7152, 0.0722));
		vec3 glowH = uHorizonSun / max(dot(uHorizonSun, vec3(0.2126, 0.7152, 0.0722)), 1e-4);
		// the sun below the horizon lights the clouds from beneath: bases (cloud above, open sky
		// below) catch the warm afterglow, the billows keep the photo's own light and relief, so a
		// cloud has a lit underside and a shaded body instead of one flat mauve fill
		float dv = cloudCovLod(uv + vec2(0.0, 0.01), 2.5) - cloudCovLod(uv - vec2(0.0, 0.01), 2.5);
		float base = smoothstep(0.02, 0.3, dv);
		const float DUSK_REL = 1.0;
		// away from the set sun the body is a cooler blue-grey and the afterglow the pink of the
		// anti-twilight, faint off its lit side: the orange glow over the purple-blue body mixed to
		// muddy mauve-brown blobs in the eastern sky
		vec3 glowP = mix(vec3(1.06, 0.82, 0.92), glowH, ssc);
		vec3 skyN = mix(skyC, vec3(skl) * vec3(0.86, 0.95, 1.12), 0.35 * (1.0 - ssc));
		vec3 lift = skyN * (0.6 + 0.3 * thin) * mix(1.0, (0.7 + 0.6 * lit) * (0.78 + 0.44 * L), DUSK_REL)
			+ glowP * skl * (0.08 + 0.92 * ssc * ssc) * (0.25 + 0.75 * lit) * (0.4 + 0.6 * thin)
			+ glowP * skl * (0.1 + 0.55 * ssc) * base * 0.7 * DUSK_REL;
		col = mix(col, max(col, lift), duskK);
	}
	// distant clouds sink into the horizon haze
	col = mix(col, horizonFog(dir), (1.0 - smoothstep(0.02, 0.3, dir.y)) * 0.55);
	return vec4(col * a, a);
}

vec3 stars(vec3 dir) {
	vec3 acc = vec3(0.0);
	for (int l = 0; l < 2; l++) {
		float scale = l == 0 ? 160.0 : 330.0;
		vec3 p = dir * scale;
		vec3 c = floor(p);
		float h = hash13(c + float(l) * 17.0);
		if (h > 0.93) {
			vec3 jitter = vec3(hash13(c + 1.3), hash13(c + 2.7), hash13(c + 5.1)) * 0.6 + 0.2;
			float dist = length(fract(p) - jitter);
			float b = smoothstep(0.16, 0.0, dist) * (h - 0.93) * 14.0;
			float tw = 0.75 + 0.25 * sin(uTime * (2.0 + h * 5.0) + h * 40.0);
			vec3 tint = mix(vec3(0.75, 0.85, 1.0), vec3(1.0, 0.85, 0.7), hash13(c + 9.0));
			acc += tint * b * tw * (l == 0 ? 1.0 : 0.45);
		}
	}
	return acc;
}

void main() {
	vec3 dir = normalize(vWorldDir);
	float cosSun = dot(dir, uSunDir);
	vec3 sdir = vec3(dir.x, max(dir.y, 0.0015), dir.z);
	vec3 col = texture2D(tLut, skyLutUv(normalize(sdir), uSunDir)).rgb * uSkyScale;
	#ifdef ENV_MODE
	// clip the bright aureole around the sun out of the lighting capture (it is sunlight, and the
	// IBL is unshadowed): shadows keep their contrast instead of filling with sun-coloured light
	{
		float capL = dot(uHorizon, vec3(0.2126, 0.7152, 0.0722)) * 2.2;
		col *= capL / max(dot(col, vec3(0.2126, 0.7152, 0.0722)), capL);
	}
	#endif

	// overcast: flatten toward a grey dome
	float lum = dot(col, vec3(0.2126, 0.7152, 0.0722));
	col = mix(col, vec3(lum) * vec3(0.92, 0.95, 1.0) * 1.05, uOvercast * 0.85);

	// night sky: gradient + city light-pollution glow + moon halo
	float up = max(dir.y, 0.0);
	vec3 night = mix(uNightHorizon, uNightZenith, pow(up, 0.45));
	float cosMoon = dot(dir, uMoonDir);
	night += uMoonColor * (pow(max(cosMoon, 0.0), 12.0) * 0.02 + pow(max(cosMoon, 0.0), 300.0) * 0.08) * step(0.0, uMoonDir.y);
	col += night * uNight;
	// twilight (blue hour) multiple-scattering fill
	col += mix(uTwiHorizon, uTwiZenith, pow(up, 0.5));
	// lighter, cleaner zenith (the single-scattering LUT runs to a deep navy overhead, worst with a
	// low sun): lift it toward a moderately saturated sky blue, more so as the sun gets low
	float lowSunZ = (1.0 - smoothstep(0.08, 0.55, uSunDir.y)) * (1.0 - uNight);
	float zl = dot(col, vec3(0.2126, 0.7152, 0.0722));
	float zk = (0.28 + 0.27 * lowSunZ) * smoothstep(0.03, 0.55, up) * (1.0 - uNight) * (1.0 - uOvercast);
	#ifdef ENV_MODE
	// (the lighting capture only takes the cleaner hue, not the lift: a brighter dome would flood
	// the shade with fill and wash the sun shadows out)
	col = mix(col, vec3(zl) * vec3(0.9, 0.97, 1.06), zk * 0.6);
	#else
	col = mix(col, zl * vec3(0.8, 1.03, 1.29) * (1.5 + 0.3 * lowSunZ), zk);
	#endif
	// a low sun warms the whole sun-side sky (multiple scattering in the haze), not only a thin
	// band at the horizon
	vec2 hdz = normalize(dir.xz + vec2(1e-5));
	float sunSide = max(dot(hdz, normalize(uSunDir.xz + vec2(1e-5))), 0.0);
	// clear-air low sky away from the sun is a pale, cool blue (the single-scattering LUT runs
	// beige there); the sun side keeps its warm glow
	{
		float lc = dot(col, vec3(0.2126, 0.7152, 0.0722));
		float coolS = 0.55 * (1.0 - uOvercast) * (1.0 - uNight) * (1.0 - 0.75 * sunSide * sunSide * lowSunZ) * (1.0 - smoothstep(0.0, 0.55, up));
		#ifdef ENV_MODE
		coolS *= 0.5;
		#endif
		col = mix(col, lc * vec3(0.86, 0.99, 1.2), coolS);
	}
	#ifndef ENV_MODE
	// sunset bands: a warm wash over the sun-side sky and a deeper orange band just above the horizon
	col += uHorizonSun * (0.08 * sunSide * sunSide * pow(1.0 - up, 1.5) + 0.45 * sunSide * sunSide * sunSide * exp(-up * 10.0)) * lowSunZ;
	col += uHorizonSun * 0.14 * sunSide * exp(-up * 6.0) * (0.4 + 0.6 * lowSunZ) * (1.0 - uOvercast);
	{
		float ls = dot(col, vec3(0.2126, 0.7152, 0.0722));
		col = max(ls + (col - ls) * (1.0 + 0.45 * lowSunZ * (1.0 - uOvercast)), 0.0);
	}
	#endif

	#ifndef ENV_MODE
	// sun disc with limb darkening + tight aureole
	float sunR = 0.01;
	float sd = acos(clamp(cosSun, -1.0, 1.0));
	#ifdef REFL_MODE
	const float discK = 0.0; // (the reflection sky for the water: it draws its own sun glitter)
	// (and its halo is held under half: rippled water spreads the bright sky around a low sun into a
	// broad sheet, which at full strength clipped to a flat cream-white patch in the near water)
	const float haloK = 0.45;
	#else
	const float discK = 1.0;
	const float haloK = 1.0;
	#endif
	float disc = smoothstep(sunR * 1.2, sunR * 0.6, sd) * discK;
	float limb = sqrt(max(0.0, 1.0 - (sd / sunR) * (sd / sunR)));
	// (the disc is the bloom's source: in its full transmitted colour the bloom spread a salmon-pink
	// ring around a disc that the tone curve itself turns white-yellow. The disc and its tight
	// aureole keep part of their colour; the glare and the halo below keep all of it)
	vec3 sunW = mix(vec3(dot(uSunDisc, vec3(0.2126, 0.7152, 0.0722))), uSunDisc, 0.2);
	col += sunW * disc * (0.45 + 0.55 * limb) * (1.0 - uOvercast);
	col += sunW * 0.006 * exp(-sd * 90.0) * (1.0 - uOvercast) * discK;
	// glare around the disc: a bright core that blooms and a wide glow (a low sun in haze is a
	// blazing patch of sky, not a small hard disc)
	float lowG = 1.0 - smoothstep(0.05, 0.35, uSunDir.y);
	col += mix(sunW, uSunDisc, 0.5) * (0.0012 + 0.0042 * lowG) * exp(-sd * 34.0) * (1.0 - uOvercast) * discK;
	// soft halo: the sky brightens broadly around the sun (forward scattering by haze)
	col += uSunDisc * ((0.0012 + 0.0016 * lowG) * exp(-sd * 13.0) + 0.00012 * exp(-sd * 4.5)) * (1.0 - uOvercast * 0.7) * haloK;
	// stars
	if (uStars > 0.001 && dir.y > 0.0) col += stars(dir) * uStars * smoothstep(0.0, 0.25, dir.y);
	// moon disc
	float md = acos(clamp(cosMoon, -1.0, 1.0));
	float moonR = 0.011;
	if (md < moonR * 1.3 && uMoonDir.y > -0.05) {
		vec2 mp = vec2(dot(dir, normalize(cross(uMoonDir, vec3(0.0, 1.0, 0.0)))), dir.y - uMoonDir.y) / moonR;
		float maria = texture2D(tNoise, mp * 0.18 + 0.4).r;
		float crater = texture2D(tNoise, mp * 0.6 + 0.1).b;
		vec3 moonSurf = vec3(0.92, 0.9, 0.86) * (0.62 + 0.38 * smoothstep(0.35, 0.75, maria)) * (0.9 + 0.1 * crater);
		float mdisc = smoothstep(moonR, moonR * 0.9, md);
		col = mix(col, uMoonColor * moonSurf * 1.6, mdisc * smoothstep(-0.02, 0.02, uMoonDir.y));
	}
	#endif

	// clouds: the cumulus layer is a plane seen through an offset projection (regular at the
	// zenith: no pinch or swirl overhead), with moderate foreshortening toward the horizon
	// (cumulus are thick, near the horizon you see their sides, so they must not flatten into
	// thin streaks)
	vec2 cp = dir.xz * (0.42 / (max(dir.y, 0.0) + 0.4)) + uWind * uTime * 0.5;
	float cfw = max(length(fwidth(cp)), 1e-5);
	// fair weather: marched heaps; overcast: the soft layer model (blended through the change)
	vec2 dq = dir.xz / (max(dir.y, 0.0) + CU_C);
	float qfw = max(length(fwidth(dq)), 1e-5);
	float wSoft = max(smoothstep(0.3, 0.6, uOvercast), uCloudModel);
	cuFair = uCloudModel * (1.0 - smoothstep(0.3, 0.6, uOvercast));
	vec4 cu = vec4(0.0);
	if (wSoft < 1.0) cu = cumulus3(dir, cosSun, dq, uWind * uTime * 0.5 + vec2(3.7, 1.3), qfw);
	// (fair-weather soft clouds are drawn smaller: a finer pattern, higher in the sky)
	float fS = 1.0 + 0.8 * cuFair;
	if (wSoft > 0.0 && cuFair < 1.0) cu = mix(cu, cumulus(dir, cosSun, cp * fS, cfw * fS), wSoft);
	// fair weather draws no procedural puffs (they read as single objects): the photographed layer instead
	cu *= 1.0 - cuFair;
	if (cuFair > 0.0) cu += photoClouds(dir, cosSun, col) * cuFair;
	#ifdef ENV_MODE
	// (sky-dome clouds are graded bright for the eye; as a light source they must stay near their
	// physical radiance, or the sunlit cumulus flood every shadow with fill; the deck keeps the open
	// blue between its fields as the cool shade fill)
	cu *= vec4(vec3(0.28), 0.6);
	#endif
	vec4 ci = cirrus(dir, cosSun);
	col = col * (1.0 - ci.a) + ci.rgb;
	col = col * (1.0 - cu.a) + cu.rgb;

	// horizon haze matches the scene fog so distant geometry dissolves seamlessly
	vec3 fogC = horizonFog(dir);
	float akS = 0.0;
	#if !defined(ENV_MODE) && !defined(REFL_MODE)
	// seen from altitude the haze at the horizon (and the dome below it, past the world's edge) is
	// the far limit of the scene fog's aerial perspective (chunks.js): paler, lit toward the sun,
	// cooler away from it, brightest in a band along the horizon
	{
		akS = smoothstep(60.0, 300.0, cameraPosition.y);
		if (akS > 0.0) {
			float asn = dot(normalize(dir.xz + 1e-5), normalize(uSunDir.xz + 1e-5));
			vec3 fa = fogC * vec3(1.1, 1.12, 1.12) * (1.0 + 0.2 * asn) + uHorizonSun * (0.45 * pow(asn * 0.5 + 0.5, 3.0));
			fa *= 1.0 + 0.16 * (1.0 - smoothstep(0.03, 0.22, -dir.y));
			fogC = mix(fogC, fa, akS);
		}
	}
	#endif
	float haze = exp(-max(dir.y, 0.0) / max(uHazeHeight, 1e-3));
	// (from altitude the haze meets the dome below the horizon exactly: at 0.85 a seam ran across the
	// whole frame along the horizon)
	col = mix(col, fogC, haze * mix(0.85, 1.0, akS));

	#ifdef ENV_MODE
	// image-based lighting: a little toward neutral, open shade keeps a cool sky-blue fill (never brown)
	col = mix(col, vec3(dot(col, vec3(0.2126, 0.7152, 0.0722))), 0.18);
	#endif
	if (dir.y < 0.0) {
		#ifdef ENV_MODE
		float g = smoothstep(0.0, -0.12, dir.y);
		col = mix(fogC, uGround, g);
		#else
		col = fogC;
		#endif
	}
	#ifdef ENV_MODE
	// street-canyon bounce: sunlit facades opposite a shaded wall or sidewalk light it from the
	// horizon band on the side away from the sun
	vec2 hd = normalize(dir.xz + vec2(1e-5));
	vec2 sh = normalize(uSunDir.xz + vec2(1e-5));
	float band = smoothstep(0.38, 0.0, dir.y) * smoothstep(-0.55, -0.05, dir.y);
	col += uBounce * band * (0.3 + 0.7 * max(0.0, -dot(hd, sh)));
	#endif
	gl_FragColor = vec4(max(col, vec3(0.0)), 1.0);
}`;

export function createSkyMaterial(uniforms, envMode = false, reflMode = false) {
  return new THREE.ShaderMaterial({
    name: envMode ? 'wfb-sky-env' : reflMode ? 'wfb-sky-refl' : 'wfb-sky',
    uniforms,
    vertexShader: VERT,
    fragmentShader: FRAG,
    defines: envMode ? { ENV_MODE: 1 } : reflMode ? { REFL_MODE: 1 } : {},
    side: THREE.BackSide,
    depthWrite: false,
    depthTest: !envMode,
    fog: false,
    toneMapped: false,
  });
}
