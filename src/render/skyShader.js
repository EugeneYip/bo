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
	return uHorizon + uHorizonSun * (pow(mu, 4.0) * 0.42 + pow(mu, 32.0) * 1.2);
}

// fair-weather cumulus / stratocumulus layer; returns rgb (premultiplied) + alpha.
// Shapes come from rotated worley cells (puffy cumulus heads) clustered by a low-frequency
// coverage field, and their margins are eroded by an in-shader value-noise fbm (crisp
// cauliflower edges rather than magnified, brush-like texture blur). Every octave is rotated
// differently so no direction dominates (no parallel streaks).
const mat2 CR1 = mat2(0.8, 0.6, -0.6, 0.8);
const mat2 CR2 = mat2(0.28, -0.96, 0.96, 0.28);
const mat2 CR3 = mat2(-0.5, 0.866, -0.866, -0.5);
float hash12(vec2 p) {
	vec3 p3 = fract(vec3(p.xyx) * 0.1031);
	p3 += dot(p3, p3.yzx + 33.33);
	return fract((p3.x + p3.y) * p3.z);
}
float vnoise(vec2 p) {
	vec2 i = floor(p), f = fract(p);
	vec2 u = f * f * f * (f * (f * 6.0 - 15.0) + 10.0);
	return mix(mix(hash12(i), hash12(i + vec2(1.0, 0.0)), u.x), mix(hash12(i + vec2(0.0, 1.0)), hash12(i + vec2(1.0, 1.0)), u.x), u.y);
}
float cloudDetail(vec2 p) {
	float s = vnoise(p) * 0.5;
	p = CR1 * p * 2.07 + 3.1;
	s += vnoise(p) * 0.27;
	p = CR3 * p * 2.11 - 1.3;
	s += vnoise(p) * 0.15;
	p = CR2 * p * 2.03 + 7.7;
	s += vnoise(p) * 0.08;
	return s;
}
float cloudBase(vec2 p) {
	// low-frequency domain warp: bent, irregular cloud streets instead of a regular lattice
	vec2 w = vec2(texture2D(tNoise, CR3 * p * 0.061 + 0.37).g, texture2D(tNoise, CR1 * p * 0.057 - 0.21).r) - 0.5;
	p += w * 1.1;
	float field = texture2D(tNoise, CR1 * p * 0.041 + 0.61).r;
	float cells = texture2D(tNoise, CR2 * p * 0.2 + 0.13).b;
	float cells2 = texture2D(tNoise, CR3 * p * 0.83 + 0.42).b;
	// (mean 0.42 + bias, sd 0.13: fair-weather cover of ~20-35% at the clear-day cover setting)
	return cells * 0.52 + cells2 * 0.26 + (field - 0.5) * 0.62 + 0.16;
}
float cloudField(vec2 p, float ds) {
	float b = cloudBase(p);
	// billowy margins: fine eroding detail at a screen-relative scale, so big clouds overhead get
	// crisp cauliflower edges too (instead of soft, smudged fringes)
	// (shape-scale billows keep each cloud coherent; the fine screen-scale layer only crisps edges)
	return b + (cloudDetail(p * 4.8) - 0.5) * 0.5 + (cloudDetail(p * ds + 5.3) - 0.5) * 0.16;
}
vec4 cumulus(vec3 dir, float cosSun) {
	if (dir.y <= 0.0) return vec4(0.0);
	// cloud layer in perspective, with a softened foreshortening (clouds are thick: toward the
	// horizon you see their sides, so they must not flatten into thin streaks)
	vec2 hd0 = dir.xz / max(length(dir.xz), 1e-4);
	vec2 p = hd0 * 0.3 * pow(dir.y + 0.1, -0.7) + uWind * uTime;
	float fw = max(length(fwidth(p)), 1e-5);
	float n = cloudField(p, clamp(0.05 / fw, 9.0, 40.0));
	// clouds bank up toward the horizon (long sight lines through the layer)
	float lo = 1.0 - uCloudCover - 0.05 * (1.0 - smoothstep(0.03, 0.32, dir.y));
	float d = smoothstep(lo, lo + 0.065 + uOvercast * 0.5, n);
	if (d <= 0.001) return vec4(0.0);
	// short light march toward the sun on the base shape: lit tops / edges, shadowed cores
	vec2 sstep = normalize(uSunDir.xz + 1e-5) * (0.05 + (1.0 - abs(uSunDir.y)) * 0.07);
	float od = 0.0;
	for (int i = 1; i <= 3; i++) od += max(cloudBase(p + sstep * float(i)) - lo, 0.0);
	float thick = max(n - lo, 0.0);
	float light = exp(-od * 4.0 * uCloudDensity) * (1.0 - uOvercast * 0.6);
	float powder = 1.0 - exp(-thick * 10.0);
	float core = smoothstep(0.0, 0.2, thick);
	float silver = (pow(max(cosSun, 0.0), 6.0) * 1.4 + pow(max(cosSun, 0.0), 48.0) * 4.0) * (1.0 - d * 0.6);
	// flat grey-blue bases overhead, brighter sun-facing flanks toward the horizon
	float side = 1.0 - smoothstep(0.05, 0.5, dir.y);
	// sun-facing side bright, anti-sun side dimmer; a low sun warms the shadowed undersides
	float toSun = 0.6 + 0.4 * (cosSun * 0.5 + 0.5);
	float lowSun = 1.0 - smoothstep(0.06, 0.4, uSunDir.y);
	vec3 col = uCloudAmb * mix(1.1, 0.5, core * (1.0 - side * 0.4)) * (0.78 + 0.22 * dir.y)
		+ uCloudSun * (light * (0.22 + 1.15 * powder) * (0.8 + 0.35 * side) * toSun + silver * light)
		+ uCloudSun * lowSun * (1.0 - light) * 0.3;
	float a = d * smoothstep(0.02, 0.16, dir.y);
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
	// lighter, less saturated zenith (the single-scattering LUT runs too deep a navy overhead)
	float zl = dot(col, vec3(0.2126, 0.7152, 0.0722));
	col = mix(col, vec3(zl) * vec3(0.86, 0.93, 1.08) * 1.3, 0.2 * smoothstep(0.15, 0.9, up) * (1.0 - uNight));

	#ifndef ENV_MODE
	// sun disc with limb darkening + tight aureole
	float sunR = 0.0085;
	float sd = acos(clamp(cosSun, -1.0, 1.0));
	float disc = smoothstep(sunR, sunR * 0.85, sd);
	float limb = sqrt(max(0.0, 1.0 - (sd / sunR) * (sd / sunR)));
	col += uSunDisc * disc * (0.45 + 0.55 * limb) * (1.0 - uOvercast);
	col += uSunDisc * 0.0025 * exp(-sd * 90.0) * (1.0 - uOvercast);
	// soft halo: the sky brightens broadly around the sun (forward scattering by haze)
	col += uSunDisc * (0.00045 * exp(-sd * 16.0) + 0.00009 * exp(-sd * 4.5)) * (1.0 - uOvercast * 0.7);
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

	// clouds
	vec4 cu = cumulus(dir, cosSun);
	vec4 ci = cirrus(dir, cosSun);
	col = col * (1.0 - ci.a) + ci.rgb;
	col = col * (1.0 - cu.a) + cu.rgb;

	// horizon haze matches the scene fog so distant geometry dissolves seamlessly
	vec3 fogC = horizonFog(dir);
	float haze = exp(-max(dir.y, 0.0) / max(uHazeHeight, 1e-3));
	col = mix(col, fogC, haze * 0.85);

	#ifdef ENV_MODE
	// image-based lighting: a little toward neutral, open shade keeps a cool sky-blue fill (never brown)
	col = mix(col, vec3(dot(col, vec3(0.2126, 0.7152, 0.0722))), 0.24);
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

export function createSkyMaterial(uniforms, envMode = false) {
  return new THREE.ShaderMaterial({
    name: envMode ? 'wfb-sky-env' : 'wfb-sky',
    uniforms,
    vertexShader: VERT,
    fragmentShader: FRAG,
    defines: envMode ? { ENV_MODE: 1 } : {},
    side: THREE.BackSide,
    depthWrite: false,
    depthTest: !envMode,
    fog: false,
    toneMapped: false,
  });
}
