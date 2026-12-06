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

// fair-weather cumulus layer; returns rgb (premultiplied) + alpha
const mat2 CR1 = mat2(0.8, 0.6, -0.6, 0.8);
float cloudField(vec2 p) {
	// low-frequency domain warp breaks up the texture tiling
	vec2 w = vec2(texture2D(tNoise, p * 0.071 + 0.37).g, texture2D(tNoise, p * 0.063 - 0.21).a) - 0.5;
	p += w * 0.75;
	float mask = texture2D(tNoise, CR1 * p * 0.19 + 0.13).r;
	// very low-frequency coverage: clustered cloud fields and wide clear gaps instead of evenly spaced puffs
	float field = texture2D(tNoise, p * 0.043 + 0.61).g;
	float cell = texture2D(tNoise, p * 0.83).b;
	float det = texture2D(tNoise, CR1 * p * 2.1 + 0.31).g;
	float fine = texture2D(tNoise, p * 5.7 - 0.17).a;
	float base = mask * 0.5 + cell * 0.3 + (field - 0.5) * 0.42 + 0.02;
	// gentle billowy erosion of the margins (strong erosion tears clouds into sprite-like scraps)
	return base + (det * 0.11 + fine * 0.04 - 0.075) * (1.25 - base);
}
vec4 cumulus(vec3 dir, float cosSun) {
	if (dir.y <= 0.0) return vec4(0.0);
	float t = 2.0 / (dir.y + 0.1);
	vec2 p = dir.xz * t * 0.13 + uWind * uTime;
	float n = cloudField(p);
	// clouds bank up toward the horizon (long sight lines through the layer)
	float lo = 1.0 - uCloudCover - 0.05 * (1.0 - smoothstep(0.03, 0.32, dir.y));
	float d = smoothstep(lo, lo + 0.26 + uOvercast * 0.35, n);
	if (d <= 0.001) return vec4(0.0);
	// short light march toward the sun: lit tops / edges, shadowed cores and undersides
	vec2 sstep = normalize(uSunDir.xz + 1e-5) * (0.035 + (1.0 - abs(uSunDir.y)) * 0.05);
	float od = 0.0;
	for (int i = 1; i <= 3; i++) od += max(cloudField(p + sstep * float(i)) - lo, 0.0);
	float thick = max(n - lo, 0.0);
	float light = exp(-od * 4.5 * uCloudDensity) * (1.0 - uOvercast * 0.6);
	float powder = 1.0 - exp(-thick * 9.0);
	float core = smoothstep(0.0, 0.35, thick);
	float silver = (pow(max(cosSun, 0.0), 6.0) * 1.4 + pow(max(cosSun, 0.0), 48.0) * 4.0) * (1.0 - d * 0.6);
	vec3 col = uCloudAmb * mix(1.05, 0.6, core) * (0.75 + 0.25 * dir.y) + uCloudSun * (light * (0.25 + 1.1 * powder) + silver * light);
	float a = d * smoothstep(0.015, 0.14, dir.y);
	return vec4(col * a, a);
}

vec4 cirrus(vec3 dir, float cosSun) {
	if (dir.y <= 0.0 || uCirrus <= 0.0) return vec4(0.0);
	float t = 9.0 / (dir.y + 0.03);
	vec2 p = dir.xz * t * 0.008 + uWind * uTime * 0.5;
	// streaks stretched along the wind
	mat2 r = mat2(0.94, 0.34, -0.34, 0.94);
	vec2 q = r * p;
	q += (vec2(texture2D(tNoise, p * 0.05 + 0.3).g, texture2D(tNoise, p * 0.045 + 0.6).r) - 0.5) * 0.45;
	float n = texture2D(tNoise, q * vec2(0.8, 1.5)).g * 0.65 + texture2D(tNoise, q * vec2(2.2, 3.4) + 0.2).a * 0.35;
	float m = texture2D(tNoise, p * 0.25 + 0.7).r;
	float d = smoothstep(0.55, 0.9, n) * smoothstep(0.42, 0.78, m) * uCirrus;
	float a = d * smoothstep(0.08, 0.35, dir.y) * 0.4;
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

	#ifndef ENV_MODE
	// sun disc with limb darkening + tight aureole
	float sunR = 0.0085;
	float sd = acos(clamp(cosSun, -1.0, 1.0));
	float disc = smoothstep(sunR, sunR * 0.85, sd);
	float limb = sqrt(max(0.0, 1.0 - (sd / sunR) * (sd / sunR)));
	col += uSunDisc * disc * (0.45 + 0.55 * limb) * (1.0 - uOvercast);
	col += uSunDisc * 0.0025 * exp(-sd * 90.0) * (1.0 - uOvercast);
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
	col = mix(col, vec3(dot(col, vec3(0.2126, 0.7152, 0.0722))), 0.14);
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
