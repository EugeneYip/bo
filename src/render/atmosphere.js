import * as THREE from 'three';

// Single-scattering atmosphere (Rayleigh + Mie + ozone absorption) with a cheap multiple-scattering
// term. Evaluated on the GPU into a small "sky-view" LUT (azimuth-to-sun x elevation) whenever the
// sun moves, and on the CPU (same maths, fewer steps) for the sun colour, fog colours and ambient.
// Distances in km.

export const ATMO = {
  Rg: 6360,
  Rt: 6460,
  betaR: [5.802e-3, 13.558e-3, 33.1e-3],
  HR: 8.0,
  betaMs: 3.996e-3,
  betaMe: 4.44e-3,
  HM: 1.2,
  betaO: [0.65e-3, 1.881e-3, 0.085e-3],
  g: 0.78,
  camH: 0.15,
  ms: 0.35,
};

export const ATMO_GLSL = /* glsl */ `
const float A_RG = ${ATMO.Rg.toFixed(1)};
const float A_RT = ${ATMO.Rt.toFixed(1)};
const vec3 A_BR = vec3(${ATMO.betaR.join(',')});
const float A_HR = ${ATMO.HR.toFixed(2)};
const float A_BMS = ${ATMO.betaMs};
const float A_BME = ${ATMO.betaMe};
const float A_HM = ${ATMO.HM.toFixed(2)};
const vec3 A_BO = vec3(${ATMO.betaO.join(',')});
const float A_G = ${ATMO.g};
const float A_MS = ${ATMO.ms};
const float A_PI = 3.14159265;

vec2 aRaySphere(vec3 ro, vec3 rd, float r) {
	float b = dot(ro, rd);
	float c = dot(ro, ro) - r * r;
	float d = b * b - c;
	if (d < 0.0) return vec2(-1.0, -1.0);
	d = sqrt(d);
	return vec2(-b - d, -b + d);
}
vec3 aDensity(float h) {
	return vec3(exp(-h / A_HR), exp(-h / A_HM), max(0.0, 1.0 - abs(h - 25.0) / 15.0));
}
vec3 aExtinction(vec3 od) {
	return exp(-(A_BR * od.x + A_BME * od.y + A_BO * od.z));
}
vec3 aSunTransmittance(vec3 p, vec3 sd) {
	vec2 tg = aRaySphere(p, sd, A_RG);
	if (tg.x > 0.0) return vec3(0.0);
	float tTop = aRaySphere(p, sd, A_RT).y;
	const int LS = 6;
	float dt = tTop / float(LS);
	vec3 od = vec3(0.0);
	for (int j = 0; j < LS; j++) {
		vec3 q = p + sd * ((float(j) + 0.5) * dt);
		od += aDensity(length(q) - A_RG) * dt;
	}
	return aExtinction(od);
}
float aPhaseR(float mu) { return 3.0 / (16.0 * A_PI) * (1.0 + mu * mu); }
float aPhaseM(float mu) {
	float g2 = A_G * A_G;
	return 3.0 / (8.0 * A_PI) * ((1.0 - g2) * (1.0 + mu * mu)) / ((2.0 + g2) * pow(1.0 + g2 - 2.0 * A_G * mu, 1.5));
}
// in-scattered radiance for unit solar irradiance
vec3 aScatter(vec3 rd, vec3 sd) {
	vec3 ro = vec3(0.0, A_RG + ${ATMO.camH}, 0.0);
	float tMax = aRaySphere(ro, rd, A_RT).y;
	vec2 tg = aRaySphere(ro, rd, A_RG);
	if (tg.x > 0.0) tMax = tg.x;
	const int VS = 24;
	float mu = dot(rd, sd);
	float pr = aPhaseR(mu), pm = aPhaseM(mu);
	vec3 od = vec3(0.0);
	vec3 sumR = vec3(0.0), sumM = vec3(0.0), sumMS = vec3(0.0);
	float tPrev = 0.0;
	for (int i = 0; i < VS; i++) {
		float f = (float(i) + 1.0) / float(VS);
		float t = tMax * f * f;
		float dt = t - tPrev;
		float tm = tPrev + 0.5 * dt;
		tPrev = t;
		vec3 p = ro + rd * tm;
		float h = length(p) - A_RG;
		vec3 dens = aDensity(h);
		od += dens * dt;
		vec3 tv = aExtinction(od);
		vec3 ts = aSunTransmittance(p, sd);
		vec3 sR = A_BR * dens.x * dt;
		vec3 sM = vec3(A_BMS * dens.y * dt);
		sumR += tv * ts * sR;
		sumM += tv * ts * sM;
		// crude multiple scattering: isotropic re-scatter of light that reached this altitude
		float up = clamp(normalize(p).y * 0.0 + sd.y * 4.0 + 0.35, 0.0, 1.0);
		sumMS += tv * (sR + sM) * (ts * 0.6 + up * 0.4 * ts.b);
	}
	return sumR * pr + sumM * pm + sumMS * A_MS / (4.0 * A_PI);
}
`;

// ---------------------------------------------------------------------------- CPU version
const exp = Math.exp;
// [perf] the JS scattering runs every frame (sky.apply): scratch arrays instead of a few hundred
// small arrays per call (~2.4 MB/s of garbage); same arithmetic, same results
const _rs = [0, 0], _dn = [0, 0, 0], _q = [0, 0, 0], _odT = [0, 0, 0], _pv = [0, 0, 0], _dv = [0, 0, 0];
function raySphere(ro, rd, r, out = [0, 0]) {
  const b = ro[0] * rd[0] + ro[1] * rd[1] + ro[2] * rd[2];
  const c = ro[0] * ro[0] + ro[1] * ro[1] + ro[2] * ro[2] - r * r;
  let d = b * b - c;
  if (d < 0) {
    out[0] = out[1] = -1;
    return out;
  }
  d = Math.sqrt(d);
  out[0] = -b - d;
  out[1] = -b + d;
  return out;
}
function density(h, out = [0, 0, 0]) {
  out[0] = exp(-h / ATMO.HR);
  out[1] = exp(-h / ATMO.HM);
  out[2] = Math.max(0, 1 - Math.abs(h - 25) / 15);
  return out;
}
function extinction(od, out) {
  const { betaR, betaMe, betaO } = ATMO;
  for (let k = 0; k < 3; k++) out[k] = exp(-(betaR[k] * od[0] + betaMe * od[1] + betaO[k] * od[2]));
  return out;
}
function sunTransmittance(p, sd, out = [0, 0, 0]) {
  const tg = raySphere(p, sd, ATMO.Rg, _rs);
  if (tg[0] > 0) {
    out[0] = out[1] = out[2] = 0;
    return out;
  }
  const tTop = raySphere(p, sd, ATMO.Rt, _rs)[1];
  const LS = 8;
  const dt = tTop / LS;
  const od = _odT;
  od[0] = od[1] = od[2] = 0;
  for (let j = 0; j < LS; j++) {
    const s = (j + 0.5) * dt;
    const q = _q;
    q[0] = p[0] + sd[0] * s;
    q[1] = p[1] + sd[1] * s;
    q[2] = p[2] + sd[2] * s;
    const d = density(Math.hypot(q[0], q[1], q[2]) - ATMO.Rg, _dn);
    od[0] += d[0] * dt;
    od[1] += d[1] * dt;
    od[2] += d[2] * dt;
  }
  return extinction(od, out);
}

/** Transmittance from the ground (city) toward direction d (unit, y up). */
export function transmittanceJS(d) {
  return sunTransmittance([0, ATMO.Rg + ATMO.camH, 0], [d.x, d.y, d.z]);
}

/** In-scattered radiance (unit solar irradiance) along view direction rd for sun direction sd. */
export function scatterJS(rd, sd) {
  const ro = [0, ATMO.Rg + ATMO.camH, 0];
  const r = [rd.x, rd.y, rd.z], s = [sd.x, sd.y, sd.z];
  let tMax = raySphere(ro, r, ATMO.Rt, _rs)[1];
  const tg = raySphere(ro, r, ATMO.Rg, _rs);
  if (tg[0] > 0) tMax = tg[0];
  const VS = 16;
  const mu = r[0] * s[0] + r[1] * s[1] + r[2] * s[2];
  const pr = (3 / (16 * Math.PI)) * (1 + mu * mu);
  const g = ATMO.g, g2 = g * g;
  const pm = ((3 / (8 * Math.PI)) * ((1 - g2) * (1 + mu * mu))) / ((2 + g2) * Math.pow(1 + g2 - 2 * g * mu, 1.5));
  const od = [0, 0, 0];
  const tv = [0, 0, 0], ts = [0, 0, 0];
  const sumR = [0, 0, 0], sumM = [0, 0, 0], sumMS = [0, 0, 0];
  let tPrev = 0;
  for (let i = 0; i < VS; i++) {
    const f = (i + 1) / VS;
    const t = tMax * f * f;
    const dt = t - tPrev;
    const tm = tPrev + 0.5 * dt;
    tPrev = t;
    const p = _pv;
    p[0] = ro[0] + r[0] * tm;
    p[1] = ro[1] + r[1] * tm;
    p[2] = ro[2] + r[2] * tm;
    const h = Math.hypot(p[0], p[1], p[2]) - ATMO.Rg;
    const d = density(h, _dv);
    od[0] += d[0] * dt;
    od[1] += d[1] * dt;
    od[2] += d[2] * dt;
    extinction(od, tv);
    sunTransmittance(p, s, ts);
    const up = Math.min(1, Math.max(0, s[1] * 4 + 0.35));
    for (let k = 0; k < 3; k++) {
      const sR = ATMO.betaR[k] * d[0] * dt;
      const sM = ATMO.betaMs * d[1] * dt;
      sumR[k] += tv[k] * ts[k] * sR;
      sumM[k] += tv[k] * ts[k] * sM;
      sumMS[k] += tv[k] * (sR + sM) * (ts[k] * 0.6 + up * 0.4 * ts[2]);
    }
  }
  const out = [0, 0, 0];
  for (let k = 0; k < 3; k++) out[k] = sumR[k] * pr + sumM[k] * pm + (sumMS[k] * ATMO.ms) / (4 * Math.PI);
  return out;
}

// ---------------------------------------------------------------------------- GPU LUT
// u: sqrt(|azimuth - sunAzimuth| / PI), v: sqrt(elevation / (PI/2)) (upper hemisphere only)
export const LUT_GLSL = /* glsl */ `
vec2 skyLutUv(vec3 dir, vec3 sunDir) {
	float el = asin(clamp(dir.y, 0.0, 1.0));
	vec2 a = normalize(dir.xz + vec2(1e-6, 0.0));
	vec2 s = normalize(sunDir.xz + vec2(1e-6, 0.0));
	float dphi = acos(clamp(dot(a, s), -1.0, 1.0));
	return vec2(sqrt(dphi / 3.14159265), sqrt(el / 1.5707963));
}
`;

export function createSkyLUT(renderer) {
  const W = 160, H = 112;
  const rt = new THREE.WebGLRenderTarget(W, H, {
    type: THREE.HalfFloatType,
    format: THREE.RGBAFormat,
    minFilter: THREE.LinearFilter,
    magFilter: THREE.LinearFilter,
    depthBuffer: false,
    generateMipmaps: false,
    wrapS: THREE.ClampToEdgeWrapping,
    wrapT: THREE.ClampToEdgeWrapping,
  });
  rt.texture.name = 'wfb-sky-lut';
  const mat = new THREE.ShaderMaterial({
    uniforms: { uSunEl: { value: 0.3 } },
    vertexShader: 'varying vec2 vUv; void main(){ vUv = uv; gl_Position = vec4(position.xy, 0.0, 1.0); }',
    fragmentShader: /* glsl */ `
      precision highp float;
      varying vec2 vUv;
      uniform float uSunEl;
      ${ATMO_GLSL}
      void main() {
        float dphi = vUv.x * vUv.x * 3.14159265;
        float el = vUv.y * vUv.y * 1.5707963;
        vec3 rd = vec3(cos(el) * cos(dphi), sin(el), cos(el) * sin(dphi));
        vec3 sd = vec3(cos(uSunEl), sin(uSunEl), 0.0);
        gl_FragColor = vec4(aScatter(rd, sd), 1.0);
      }`,
    depthTest: false,
    depthWrite: false,
  });
  const quad = new THREE.Mesh(new THREE.PlaneGeometry(2, 2), mat);
  quad.frustumCulled = false;
  const scene = new THREE.Scene();
  scene.add(quad);
  const cam = new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 1);
  return {
    texture: rt.texture,
    update(sunEl) {
      mat.uniforms.uSunEl.value = sunEl;
      const prev = renderer.getRenderTarget();
      const prevAuto = renderer.shadowMap.autoUpdate;
      renderer.shadowMap.autoUpdate = false;
      renderer.setRenderTarget(rt);
      renderer.render(scene, cam);
      renderer.setRenderTarget(prev);
      renderer.shadowMap.autoUpdate = prevAuto;
    },
    dispose() {
      rt.dispose();
      mat.dispose();
      quad.geometry.dispose();
    },
  };
}
