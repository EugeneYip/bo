import * as THREE from 'three';
import { LAYER_METRES } from './textures.js';

// Building materials. All are MeshStandardMaterial with shader patches so they get three's lights,
// shadows, fog and tone mapping for free.
//   facade  : texture-array PBR (photo scans + procedural layers), per-vertex tint, baked AO,
//             procedural grime streaks / ground splash, wetness.
//   window  : interior mapping (fake rooms with furniture, curtains, lamps that switch on at
//             night), muntins/frames, sky + street-canyon reflections with Fresnel.
//   sign    : atlas textured, emissive at night.
// LOD1 variants hide vertices of cells currently drawn at LOD0 (cell mask texture), so far
// buildings can live in a few large merged meshes without double drawing.

const CELL_HIDE_PARS = /* glsl */ `
attribute float aCell;
#ifdef BLD_LOD1
uniform sampler2D uCellMask;
uniform vec4 uCellGrid;
#endif
`;
const CELL_HIDE = /* glsl */ `
#ifdef BLD_LOD1
{
  int ci = int(aCell + 0.5);
  int cw = int(uCellGrid.x);
  if (texelFetch(uCellMask, ivec2(ci - (ci / cw) * cw, ci / cw), 0).r > 0.5) gl_Position = vec4(2.0, 2.0, 2.0, 1.0);
}
#endif
`;

export function createShared(cellMask, cellsX, cellsZ) {
  return {
    uCellMask: { value: cellMask },
    uCellGrid: { value: new THREE.Vector4(cellsX, cellsZ, 0, 0) },
    uNight: { value: 0 },
    uTime: { value: 0 },
    uDayLight: { value: 1 },
    uWet: { value: 0 },
    uSkyZenith: { value: new THREE.Color(0.2, 0.38, 0.75) },
    uSkyHorizon: { value: new THREE.Color(0.75, 0.8, 0.85) },
    uGroundRefl: { value: new THREE.Color(0.08, 0.08, 0.08) },
    uOppColor: { value: new THREE.Color(0.32, 0.2, 0.15) },
    uSignGlow: { value: 0.2 },
    uBounce: { value: new THREE.Color(0.3, 0.28, 0.25) },
    uStreetGlow: { value: new THREE.Color(0, 0, 0) },
  };
}

// ------------------------------------------------------------------------------------------------
export function createFacadeMaterial(arrays, shared, { lod1 = false } = {}) {
  const m = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 1, metalness: 0 });
  m.name = lod1 ? 'bld-facade-lod1' : 'bld-facade';
  if (lod1) m.defines = { BLD_LOD1: '' };
  const scales = LAYER_METRES.map((v) => 1 / v);
  m.onBeforeCompile = (s) => {
    s.uniforms.uPhotoA = { value: arrays.photo.A };
    s.uniforms.uPhotoB = { value: arrays.photo.B };
    s.uniforms.uProcA = { value: arrays.proc.A };
    s.uniforms.uProcB = { value: arrays.proc.B };
    s.uniforms.uScale = { value: scales };
    s.uniforms.uCellMask = shared.uCellMask;
    s.uniforms.uCellGrid = shared.uCellGrid;
    s.uniforms.uWet = shared.uWet;
    s.uniforms.uBounce = shared.uBounce;
    s.uniforms.uStreetGlow = shared.uStreetGlow;
    s.vertexShader = s.vertexShader
      .replace(
        '#include <common>',
        `#include <common>
attribute vec4 aMat;
uniform float uScale[19];
varying vec2 vTexUv;
varying vec2 vUvM;
flat varying float vLayer;
varying vec4 vMatP;
varying vec3 vWPos;
${CELL_HIDE_PARS}`,
      )
      .replace(
        '#include <begin_vertex>',
        `#include <begin_vertex>
vLayer = aMat.x;
vUvM = uv;
vTexUv = uv * uScale[int(aMat.x + 0.5)];
vMatP = aMat / 255.0;`,
      )
      .replace(
        '#include <project_vertex>',
        `#include <project_vertex>
vWPos = (modelMatrix * vec4(transformed, 1.0)).xyz;
${CELL_HIDE}`,
      );
    s.fragmentShader = s.fragmentShader
      .replace(
        '#include <common>',
        `#include <common>
uniform highp sampler2DArray uPhotoA;
uniform highp sampler2DArray uPhotoB;
uniform highp sampler2DArray uProcA;
uniform highp sampler2DArray uProcB;
uniform float uWet;
uniform vec3 uBounce;
uniform vec3 uStreetGlow;
varying vec2 vTexUv;
varying vec2 vUvM;
flat varying float vLayer;
varying vec4 vMatP;
varying vec3 vWPos;
float bHash(vec2 p) { p = fract(p * vec2(123.34, 456.21)); p += dot(p, p + 45.32); return fract(p.x * p.y); }
float bNoise(vec2 p) {
  vec2 i = floor(p), f = fract(p);
  vec2 u = f * f * (3.0 - 2.0 * f);
  return mix(mix(bHash(i), bHash(i + vec2(1.0, 0.0)), u.x), mix(bHash(i + vec2(0.0, 1.0)), bHash(i + vec2(1.0, 1.0)), u.x), u.y);
}
mat3 bTangentFrame(vec3 eye_pos, vec3 surf_norm, vec2 uv) {
  vec3 q0 = dFdx(eye_pos); vec3 q1 = dFdy(eye_pos);
  vec2 st0 = dFdx(uv); vec2 st1 = dFdy(uv);
  vec3 N = surf_norm;
  vec3 q1perp = cross(q1, N); vec3 q0perp = cross(N, q0);
  vec3 T = q1perp * st0.x + q0perp * st1.x;
  vec3 B = q1perp * st0.y + q0perp * st1.y;
  float det = max(dot(T, T), dot(B, B));
  float sc = (det == 0.0) ? 0.0 : inversesqrt(det);
  return mat3(T * sc, B * sc, N);
}`,
      )
      .replace(
        '#include <map_fragment>',
        `// slight negative LOD bias keeps brick and stone crisp at street level
vec2 bdx = dFdx(vTexUv) * 0.7, bdy = dFdy(vTexUv) * 0.7;
vec4 texA, texB;
bool photoL = vLayer < 3.5 || vLayer > 15.5;
float pl = vLayer > 15.5 ? vLayer - 12.0 : vLayer;
if (photoL) {
  texA = textureGrad(uPhotoA, vec3(vTexUv, pl), bdx, bdy);
  texB = textureGrad(uPhotoB, vec3(vTexUv, pl), bdx, bdy);
} else {
  texA = textureGrad(uProcA, vec3(vTexUv, vLayer - 4.0), bdx, bdy);
  texB = textureGrad(uProcB, vec3(vTexUv, vLayer - 4.0), bdx, bdy);
}
vec3 alb = texA.rgb;
float bLum = dot(alb, vec3(0.299, 0.587, 0.114));
alb = mix(alb, vec3(bLum) * 1.35, vMatP.y);
// per-building identity from the vertex tint (drives mortar tone and weathering character)
float bId = fract(sin(dot(vColor.rgb, vec3(12.9898, 78.233, 37.719))) * 43758.5453);
bool brickL = vLayer < 0.5 || vLayer > 15.5;
if (brickL) {
  // mortar: AO grooves pick up a per-building mortar colour (light lime, grey cement or dark tuck)
  float mortar = 1.0 - smoothstep(0.42, 0.8, texA.a);
  vec3 mortC = bId < 0.45 ? vec3(0.62, 0.58, 0.52) : (bId < 0.8 ? vec3(0.42, 0.41, 0.4) : vec3(0.2, 0.17, 0.15));
  alb = mix(alb, mortC * 0.5, mortar * 0.55);
}
// macro variation: breaks texture repetition over several metres (fading, patch repairs, soot)
float macroA = bNoise(vUvM * vec2(0.23, 0.31) + bId * 17.0);
float macroB = bNoise(vUvM * vec2(0.9, 1.3) + 5.3);
alb *= 0.84 + 0.24 * macroA + 0.1 * (macroB - 0.5);
alb.r *= 1.0 + (bNoise(vUvM * 0.17 + 9.1) - 0.5) * 0.12;
// stone / metal cladding: panel-to-panel tonal variation so large walls don't read as wallpaper
if (!brickL && (vLayer < 3.5 || abs(vLayer - 10.0) < 0.5)) {
  vec2 pc = floor(vUvM / vec2(1.52, 1.26));
  float amp = vLayer > 0.5 && vLayer < 1.5 ? 0.08 : 0.16;
  alb *= 1.0 - amp * 0.5 + amp * bHash(pc + bId * 31.0);
}
float gA = vMatP.w;
float streak = bNoise(vec2(vUvM.x * 2.7, vWPos.y * 0.11)) * bNoise(vec2(vUvM.x * 0.61 + 3.1, vWPos.y * 0.045 + 1.7));
float blot = bNoise(vec2(vUvM.x * 0.13, vWPos.y * 0.09) + vWPos.xz * 0.02);
float splash = 1.0 - smoothstep(0.0, 1.3, vWPos.y);
float dirt = min(gA, 0.75) * (smoothstep(0.25, 0.75, streak) * 0.32 + blot * 0.16 + splash * 0.22);
// rain drips: zones under sills and cornices carry grime > 0.75 at their top edge (per-vertex)
float dripZ = smoothstep(0.62, 1.0, gA);
if (dripZ > 0.0) {
  float dn = bNoise(vec2(vUvM.x * 13.0, vWPos.y * 0.6)) * 0.7 + bNoise(vec2(vUvM.x * 31.0, vWPos.y * 1.7)) * 0.3;
  dirt += dripZ * smoothstep(0.38, 0.72, dn) * 0.55;
}
alb *= 1.0 - min(dirt, 0.8);
alb *= 1.0 - uWet * 0.3;
diffuseColor.rgb *= alb;`,
      )
      .replace('#include <color_fragment>', '#include <color_fragment>\ndiffuseColor.rgb *= 2.0;')
      .replace(
        '#include <roughnessmap_fragment>',
        `float roughnessFactor = clamp(texB.b + gA * 0.05, 0.04, 1.0);
roughnessFactor = mix(roughnessFactor, 0.14, uWet * 0.85);`,
      )
      .replace('#include <metalnessmap_fragment>', 'float metalnessFactor = texB.a;')
      .replace(
        '#include <normal_fragment_maps>',
        `{
  vec3 mapN = vec3(texB.rg * 2.0 - 1.0, 0.0);
  mapN.z = sqrt(max(0.0, 1.0 - dot(mapN.xy, mapN.xy)));
  mat3 btbn = bTangentFrame(-vViewPosition, normal, vTexUv);
  normal = normalize(btbn * mapN);
}`,
      )
      .replace(
        '#include <aomap_fragment>',
        `{
  float bAO = texA.a * vMatP.z;
  // contact occlusion where facades meet the sidewalk
  float contact = mix(0.42, 1.0, smoothstep(0.08, 1.25, vWPos.y));
  bAO *= contact;
  reflectedLight.directDiffuse *= mix(1.0, contact, 0.5);
  // street-canyon bounce light (facades in shade are lit by the sunlit street and opposite walls)
  reflectedLight.indirectDiffuse += diffuseColor.rgb * uBounce;
  // night: warm wash from street lighting and shop windows, fading with height
  reflectedLight.indirectDiffuse += diffuseColor.rgb * uStreetGlow * exp(-max(vWPos.y, 0.0) * 0.11);
  reflectedLight.indirectDiffuse *= bAO;
  reflectedLight.indirectSpecular *= bAO;
  reflectedLight.directDiffuse *= mix(1.0, vMatP.z, 0.4);
}`,
      );
  };
  m.customProgramCacheKey = () => (lod1 ? 'bld-facade-1' : 'bld-facade-0');
  return m;
}

/** Shadow depth material for LOD1 meshes (same cell hiding as the visible material). */
export function createLod1DepthMaterial(shared) {
  const m = new THREE.MeshDepthMaterial({ depthPacking: THREE.RGBADepthPacking });
  m.defines = { BLD_LOD1: '' };
  m.onBeforeCompile = (s) => {
    s.uniforms.uCellMask = shared.uCellMask;
    s.uniforms.uCellGrid = shared.uCellGrid;
    s.vertexShader = s.vertexShader
      .replace('#include <common>', `#include <common>\n${CELL_HIDE_PARS}`)
      .replace('#include <project_vertex>', `#include <project_vertex>\n${CELL_HIDE}`);
  };
  m.customProgramCacheKey = () => 'bld-depth-1';
  return m;
}

// ------------------------------------------------------------------------------------------------
const WINDOW_FRAG_PARS = /* glsl */ `
float bldEnvMul = 1.0;
varying vec2 vGUv;
flat varying vec4 vGrid;
flat varying vec4 vWin;
flat varying vec4 vWin2;
varying vec3 vWPos;
varying vec3 vWNrm;
uniform float uNight;
uniform float uTime;
uniform float uDayLight;
uniform float uWet;
uniform vec3 uSkyZenith;
uniform vec3 uSkyHorizon;
uniform vec3 uGroundRefl;
uniform vec3 uOppColor;

float wh(vec2 p) { p = fract(p * vec2(443.897, 441.423)); p += dot(p, p.yx + 19.19); return fract((p.x + p.y) * p.x); }
vec3 wallPalette(float t) {
  if (t < 0.18) return vec3(0.80, 0.74, 0.62);
  if (t < 0.34) return vec3(0.84, 0.83, 0.79);
  if (t < 0.46) return vec3(0.58, 0.66, 0.72);
  if (t < 0.58) return vec3(0.60, 0.66, 0.52);
  if (t < 0.68) return vec3(0.74, 0.50, 0.38);
  if (t < 0.76) return vec3(0.24, 0.34, 0.30);
  if (t < 0.84) return vec3(0.22, 0.26, 0.40);
  if (t < 0.92) return vec3(0.86, 0.76, 0.48);
  return vec3(0.55, 0.22, 0.20);
}
vec3 curtainPalette(float t) {
  if (t < 0.3) return vec3(0.92, 0.88, 0.78);
  if (t < 0.5) return vec3(0.95, 0.95, 0.93);
  if (t < 0.62) return vec3(0.78, 0.68, 0.52);
  if (t < 0.72) return vec3(0.55, 0.12, 0.10);
  if (t < 0.82) return vec3(0.18, 0.25, 0.42);
  if (t < 0.9) return vec3(0.35, 0.45, 0.30);
  return vec3(0.85, 0.75, 0.40);
}
vec3 framePalette(float i) {
  if (i < 0.5) return vec3(0.86, 0.85, 0.80);
  if (i < 1.5) return vec3(0.035, 0.035, 0.035);
  if (i < 2.5) return vec3(0.04, 0.12, 0.07);
  if (i < 3.5) return vec3(0.16, 0.09, 0.05);
  if (i < 4.5) return vec3(0.78, 0.72, 0.58);
  if (i < 5.5) return vec3(0.10, 0.08, 0.06);
  if (i < 6.5) return vec3(0.55, 0.57, 0.60);
  return vec3(0.30, 0.05, 0.04);
}
`;

const WINDOW_FRAG_MAIN = /* glsl */ `
{
  vec2 cs = vGrid.xy;
  vec2 cid = floor(vGUv / cs);
  vec2 lp = vGUv - cid * cs;
  float winW = vGrid.z, winH = vGrid.w;
  float x0 = (cs.x - winW) * 0.5;
  vec2 wp = lp - vec2(x0, vWin.x);
  float seed = mod(floor(vWin.y + 0.5), 997.0);
  float kind = vWin.z;
  float flags = vWin.w;
  float pattern = mod(flags, 16.0);
  float frameIdx = mod(floor(flags / 16.0), 8.0);
  float archF = mod(floor(flags / 128.0), 2.0);
  float solidSp = mod(floor(flags / 256.0), 2.0);
  float tintIdx = mod(floor(flags / 512.0), 8.0);
  bool inWin = wp.x >= 0.0 && wp.y >= 0.0 && wp.x <= winW && wp.y <= winH;
  if (archF > 0.5 && inWin) {
    float r = winW * 0.5;
    float yc = winH - r;
    if (wp.y > yc && length(vec2(wp.x - r, wp.y - yc)) > r) inWin = false;
  }
  if (!inWin && solidSp < 0.5) discard;
  vec2 sd = vec2(seed * 0.731, seed * 0.317);
  float r0 = wh(cid + sd);
  float r1 = wh(cid + sd + 3.7);
  float r2 = wh(cid + sd + 7.1);
  float r3 = wh(cid + sd + 11.3);
  float rf = wh(vec2(cid.y, seed) + 5.5); // per floor

  vec3 N = normalize(vWNrm);
  vec3 T = normalize(cross(vec3(0.0, 1.0, 0.0), N));
  vec3 V = normalize(vWPos - cameraPosition);
  vec2 wuv = wp / vec2(winW, winH);

  // ---- frame & muntins ----
  float bar = 0.0;
  float edge = min(min(wp.x, winW - wp.x), min(wp.y, winH - wp.y));
  float fw = kind > 0.5 && kind < 1.5 ? 0.035 : 0.06;
  if (pattern > 7.5) fw = 0.04;
  if (edge < fw) bar = 1.0;
  float mw = 0.022;
  if (pattern > 0.5 && pattern < 3.5 && abs(wp.y - winH * 0.5) < 0.035) bar = 1.0;
  if (pattern > 1.5 && pattern < 2.5 && abs(wp.x - winW * 0.5) < mw) bar = 1.0;
  if (pattern > 2.5 && pattern < 3.5) {
    float gx = fract(wuv.x * 3.0), gy = fract(wuv.y * 4.0);
    if (min(gx, 1.0 - gx) * winW / 3.0 < mw * 0.5 || min(gy, 1.0 - gy) * winH / 4.0 < mw * 0.5) bar = 1.0;
  }
  if (pattern > 3.5 && pattern < 4.5 && abs(wp.x - winW * 0.5) < 0.04) bar = 1.0;
  if (pattern > 4.5 && pattern < 5.5 && (abs(wp.y - winH * 0.78) < 0.035 || (wp.y < winH * 0.78 && abs(wp.x - winW * 0.5) < 0.035))) bar = 1.0;
  if (pattern > 5.5 && pattern < 6.5) {
    float n = max(1.0, floor(winW / 1.5 + 0.5));
    float gx = fract(wuv.x * n);
    if (min(gx, 1.0 - gx) * winW / n < 0.03 || abs(wp.y - winH * 0.82) < 0.025) bar = 1.0;
  }
  if (pattern > 6.5 && pattern < 7.5) {
    float n = max(1.0, floor(winW / 2.0 + 0.5));
    float gx = fract(wuv.x * n);
    if (min(gx, 1.0 - gx) * winW / n < 0.04 || abs(wp.y - (winH - 0.55)) < 0.04) bar = 1.0;
  }
  if (!inWin) bar = 0.0;

  // ---- tangent-space view ray ----
  vec3 d = vec3(dot(V, T), V.y, -dot(V, N));
  d.z = max(d.z, 0.02);
  bool office = kind > 0.5 && kind < 1.5;
  bool shop = kind > 1.5 && kind < 2.5;
  bool hall = kind > 2.5 && kind < 3.5;
  bool resto = kind > 3.5;
  // rooms can span several cells horizontally
  float roomCells = office ? 2.0 + floor(rf * 4.0) : (shop || hall || resto ? 1.0 : (r3 < 0.35 ? 2.0 : 1.0));
  float roomIdx = floor(cid.x / roomCells);
  float RW = roomCells * cs.x;
  float rx = lp.x + (cid.x - roomIdx * roomCells) * cs.x;
  vec2 rid = vec2(roomIdx, cid.y);
  float q0 = wh(rid + sd + 1.3), q1 = wh(rid + sd + 2.9), q2 = wh(rid + sd + 4.1), q3 = wh(rid + sd + 6.7), q4 = wh(rid + sd + 9.9);
  float RH = max(2.4, cs.y - 0.25);
  float D = vWin2.z * (0.95 + 0.6 * q1);
  vec3 P = vec3(rx, lp.y, 0.0);
  vec3 inv = 1.0 / (d + vec3(sign(d.x) * 1e-4 + 1e-6, sign(d.y) * 1e-4 + 1e-6, 0.0));
  float tx = d.x > 0.0 ? (RW - P.x) * inv.x : -P.x * inv.x;
  float ty = d.y > 0.0 ? (RH - P.y) * inv.y : -P.y * inv.y;
  float tz = D * inv.z;
  float t = min(min(tx, ty), tz);
  vec3 H = P + d * t;

  // ---- lighting state ----
  float litP = vWin2.y;
  float lr = office ? mix(r0, rf, 0.75) : r0;
  bool lit = lr < uNight * litP;
  if (office && q4 < 0.22 && rf < 0.7) lit = true; // scattered offices keep lights on all day
  if (!office && !shop && r3 > 0.8) lit = true;    // some homes have a lamp on even by day
  if (shop || resto) lit = uNight > 0.02 || q4 < 0.85;
  if (hall) lit = uNight > 0.15 || q4 < 0.5;
  vec3 lampC = office ? vec3(0.85, 0.93, 1.0) : (q2 < 0.7 ? vec3(1.0, 0.72, 0.42) : vec3(1.0, 0.86, 0.66));
  if (shop) lampC = q2 < 0.5 ? vec3(1.0, 0.9, 0.75) : vec3(1.0, 0.8, 0.55);
  float lampI = lit ? (office ? 0.95 : (shop ? 1.15 : (resto ? 1.0 : 0.9))) : 0.0;
  vec3 lampP = vec3(RW * (0.35 + 0.3 * q3), RH - 0.15, D * 0.45);

  // ---- surfaces ----
  vec3 wallC = wallPalette(q0);
  if (office) wallC = vec3(0.78, 0.78, 0.76);
  if (shop) wallC = wallPalette(fract(q0 * 3.1)) * 0.9 + 0.08;
  vec3 col;
  float isCeil = 0.0;
  if (t == tz) {
    col = wallC;
    vec2 bw = H.xy;
    if (office) {
      if (bw.y < 1.15 && fract(bw.x / 2.4) < 0.9) col = vec3(0.42, 0.44, 0.47);
    } else if (shop) {
      float sh = fract(bw.y / 0.45);
      if (bw.y > 0.3 && bw.y < 2.3) {
        vec3 prod = wallPalette(wh(floor(vec2(bw.x / 0.18, bw.y / 0.45)) + sd));
        col = sh < 0.12 ? vec3(0.22, 0.17, 0.13) : prod * (0.4 + 0.35 * sh);
      }
    } else {
      float px = RW * (0.3 + 0.4 * q2);
      if (q3 < 0.55 && abs(bw.x - px) < 0.38 && bw.y > 1.25 && bw.y < 1.95) {
        bool frm = abs(bw.x - px) > 0.33 || bw.y < 1.3 || bw.y > 1.9;
        col = frm ? vec3(0.12, 0.08, 0.05) : wallPalette(fract(q1 * 7.3)) * 0.8;
      }
      if (q4 < 0.35 && bw.x < 1.3 && bw.x > 0.15 && bw.y < 2.0) {
        float row = floor(bw.y / 0.36);
        float sh = fract(bw.y / 0.36);
        col = sh < 0.1 ? vec3(0.22, 0.14, 0.08) : wallPalette(wh(vec2(floor(bw.x / 0.045), row) + sd)) * 0.7;
      }
      if (q4 > 0.7 && bw.x > RW - 1.15 && bw.x < RW - 0.25 && bw.y < 2.1) col = vec3(0.1, 0.08, 0.06);
    }
  } else if (t == tx) {
    col = wallC * 0.85;
    if (shop) {
      // side-wall shelving (what you mostly see through a shop window at an angle)
      vec2 sw = H.zy;
      float sh = fract(sw.y / 0.42);
      if (sw.y > 0.25 && sw.y < 2.2) {
        vec2 pcell = floor(vec2(sw.x / (0.09 + 0.1 * wh(vec2(floor(sw.y / 0.42), 2.0) + sd)), sw.y / 0.42));
        float ph = wh(pcell + sd + 5.0);
        vec3 prod = wallPalette(ph) * (0.55 + 0.45 * wh(pcell + 1.3));
        float top = smoothstep(0.75, 0.7, sh - 0.25 * wh(pcell + 2.9));
        col = sh < 0.14 ? vec3(0.2, 0.15, 0.11) : (ph < 0.12 || top < 0.5 ? vec3(0.06, 0.05, 0.05) : prod * (0.35 + 0.35 * sh));
      }
    }
  } else if (d.y < 0.0) {
    vec2 fl = H.xz;
    if (office) col = vec3(0.28, 0.29, 0.31);
    else if (shop || hall) col = mix(vec3(0.75, 0.73, 0.7), vec3(0.32, 0.3, 0.28), step(0.5, fract(floor(fl.x / 0.5) * 0.5 + floor(fl.y / 0.5) * 0.5)));
    else {
      float plank = wh(vec2(floor(fl.x / 0.14), floor(fl.y / 1.2 + floor(fl.x / 0.14) * 0.37)));
      col = vec3(0.42, 0.27, 0.15) * (0.75 + 0.4 * plank);
      if (q1 < 0.5 && abs(fl.x - RW * 0.5) < RW * 0.3 && fl.y > D * 0.25 && fl.y < D * 0.8) col = wallPalette(fract(q2 * 5.7)) * 0.6;
    }
  } else {
    col = vec3(0.6, 0.58, 0.55);
    isCeil = 1.0;
    // crown molding line where the ceiling meets the back wall
    if (H.z > D - 0.12) col *= 0.7;
    if (office && (fract(H.x / 1.2) < 0.08 || fract(H.z / 1.2) < 0.08)) col *= 0.8;
  }

  // furniture card
  float fz = D * (shop ? 0.55 : 0.62);
  float tf = fz * inv.z;
  if (tf < t && !hall) {
    vec3 Fp = P + d * tf;
    float fx0 = RW * (0.15 + 0.2 * q2), fx1 = RW * (0.6 + 0.3 * q3);
    if (Fp.x > fx0 && Fp.x < fx1) {
      if (office) {
        if (Fp.y < 0.74 && Fp.y > 0.70) { col = vec3(0.55, 0.5, 0.45); H = Fp; t = tf; }
        else if (Fp.y > 0.82 && Fp.y < 1.18 && fract(Fp.x / 1.6) < 0.35) { col = vec3(0.03); H = Fp; t = tf; if (lit) col += vec3(0.12, 0.18, 0.28); }
        else if (Fp.y < 0.7 && fract(Fp.x / 1.6) < 0.08) { col = vec3(0.2); H = Fp; t = tf; }
      } else if (shop) {
        if (Fp.y < 1.0) { col = Fp.y > 0.92 ? vec3(0.65, 0.5, 0.35) : wallPalette(wh(floor(vec2(Fp.x / 0.25, Fp.y / 0.3)) + sd + 2.0)) * 0.8; H = Fp; t = tf; }
      } else if (resto) {
        if (Fp.y < 0.78 && (Fp.y > 0.72 || fract(Fp.x / 1.1) < 0.06)) { col = vec3(0.92, 0.9, 0.86); H = Fp; t = tf; }
      } else {
        float seatTop = 0.45, backTop = 0.85;
        bool back = Fp.y < backTop && (Fp.x < fx0 + 0.12 || Fp.x > fx1 - 0.12 || Fp.y > seatTop);
        if (Fp.y < seatTop || back) {
          vec3 sofa = wallPalette(fract(q4 * 11.0)) * 0.55;
          col = Fp.y > seatTop ? sofa : sofa * 0.75;
          H = Fp; t = tf;
        }
      }
    }
  }

  // shop display window: mannequins / display stands just behind the glass
  if (shop) {
    float tz2 = 0.75 * inv.z;
    if (tz2 < t) {
      vec3 Q = P + d * tz2;
      float slot = floor(Q.x / 1.15 + q1 * 3.0);
      float cx = fract(Q.x / 1.15 + q1 * 3.0) - 0.5;
      float on = step(wh(vec2(slot, 9.0) + sd), 0.65);
      float body = step(abs(cx), 0.07 + 0.06 * step(Q.y, 1.25)) * step(0.45, Q.y) * step(Q.y, 1.72);
      float head = step(length(vec2(cx * 1.15, Q.y - 1.84)), 0.085);
      float stand = step(abs(cx), 0.25) * step(Q.y, 0.42) * step(0.3, Q.y);
      if (on * (body + head + stand) > 0.5) {
        col = stand > 0.5 ? vec3(0.2, 0.18, 0.16) : (head > 0.5 ? vec3(0.85, 0.8, 0.74) : wallPalette(wh(vec2(slot, 4.0) + sd)) * 0.85);
        H = Q;
        t = tz2;
      }
    }
  }
  // light: daylight falling off with depth + lamps
  float depthF = clamp(H.z / D, 0.0, 1.0);
  vec3 dayL = vec3(1.0, 0.97, 0.93) * uDayLight * (shop ? 0.45 : (office ? 0.28 : 0.26)) * (1.0 - 0.85 * depthF);
  vec3 dl = lampP - H;
  float dist2 = dot(dl, dl);
  vec3 lampL = lampC * lampI * (0.2 + 1.1 / (1.0 + 0.35 * dist2));
  if (office && lit) lampL = lampC * lampI * 0.85;
  vec3 room = col * (dayL * (isCeil > 0.5 ? 0.55 : 1.0) + lampL + vec3(0.004, 0.005, 0.008));
  // ceiling fixtures
  if (lit && isCeil > 0.5) {
    if (office) {
      if (fract(H.x / 2.4) < 0.25 && fract(H.z / 1.8) < 0.35) room += lampC * 2.6;
    } else if (shop) {
      if (length(fract(H.xz / 1.2) - 0.5) < 0.1) room += lampC * 5.0;
    } else if (length(H.xz - lampP.xz) < 0.22) room += lampC * 5.0;
  }
  // TV flicker in some dark rooms at night
  if (!lit && uNight > 0.5 && q4 < 0.08) room += col * vec3(0.25, 0.35, 0.7) * (0.6 + 0.4 * sin(uTime * 9.0 + seed)) * 0.5;

  // ---- curtains / blinds ----
  float cover = 0.0;
  vec3 curC = curtainPalette(r1);
  float ctype = r2 < vWin2.w ? floor(r3 * 4.0) + 1.0 : 0.0;
  if (office) ctype = r2 < 0.35 ? 3.0 : 0.0;
  if (shop || hall || resto) ctype = 0.0;
  if (ctype > 0.5 && ctype < 1.5) {
    float cw = 0.1 + 0.22 * r0;
    float dx = min(wuv.x, 1.0 - wuv.x);
    float fold = sin(wuv.x * 70.0 + r0 * 6.0);
    float fa = clamp(fwidth(wuv.x * 70.0) * 0.6, 0.0, 1.0);
    if (dx < cw) cover = 0.92 - 0.25 * (0.5 + 0.5 * mix(fold, 0.0, fa));
  } else if (ctype > 1.5 && ctype < 2.5) {
    if (wuv.y > 1.0 - (0.15 + 0.6 * r0)) cover = 0.96;
  } else if (ctype > 2.5 && ctype < 3.5) {
    float sy = wp.y / 0.03;
    float sa = clamp(fwidth(sy) * 1.5, 0.0, 1.0);
    if (wuv.y > 1.0 - (0.3 + 0.7 * r0)) cover = mix(fract(sy) < 0.75 ? 0.9 : 0.25, 0.74, sa);
    curC = office ? vec3(0.75, 0.75, 0.73) : vec3(0.88, 0.86, 0.8);
  } else if (ctype > 3.5) {
    cover = 0.55;
    curC = vec3(0.93, 0.92, 0.88);
  }
  vec3 curL = curC * (vec3(1.0, 0.97, 0.92) * uDayLight * 0.3 + lampC * lampI * 0.55 + 0.006);
  vec3 interior = mix(room, curL, cover);
  interior /= 1.0 + 0.35 * max(interior.r, max(interior.g, interior.b)); // keep lit rooms from clipping to white

  // ---- glass reflection ----
  // per-pane normal jitter (old crown glass is wavy, curtain-wall panels are slightly out of plane)
  float paneId = office ? 0.0 : step(0.5, wuv.y);
  float j1 = wh(cid + sd + paneId * 13.1 + 21.7), j2 = wh(cid + sd + paneId * 7.3 + 33.1);
  float jitter = office ? 0.018 : 0.045;
  vec3 Np = normalize(N + T * (j1 - 0.5) * jitter + vec3(0.0, (j2 - 0.5) * jitter, 0.0));
  if (!office) Np = normalize(Np + T * sin(wp.y * 9.0 + wp.x * 3.0 + seed) * 0.006);
  vec3 R = reflect(V, Np);
  float hl = length(R.xz) + 1e-4;
  float tanUp = R.y / hl;
  vec3 envC = mix(uSkyHorizon, uSkyZenith, smoothstep(0.02, 0.7, R.y));
#if defined( USE_ENVMAP ) && defined( ENVMAP_TYPE_PMREM )
  envC = textureLod(envMap, envMapRotation * R, roughnessToMip(office ? 0.02 : 0.05)).rgb * envMapIntensity;
#endif
  vec3 refl = envC;
  // the street canyon: buildings across the street fill the lower part of the reflection
  float az = atan(R.x, R.z);
  float elev = (vWin2.x - vWPos.y) / 15.0; // opposite street wall roughly one street width away
  float colId = floor(az * 7.0 + seed * 0.13);
  float ch = wh(vec2(colId, 3.1));
  float skyline = elev * (0.55 + 0.9 * ch);
  if (tanUp < skyline) {
    vec3 fac = ch < 0.4 ? vec3(0.3, 0.16, 0.11) : (ch < 0.72 ? vec3(0.52, 0.47, 0.41) : vec3(0.22, 0.27, 0.32));
    float sc = 16.0 + 20.0 * wh(vec2(colId, 7.7));
    vec2 fu = vec2(az * sc, tanUp * sc * 1.25);
    float wpat = step(0.42, fract(fu.x)) * step(0.32, fract(fu.y));
    vec3 b = fac * (0.12 + 0.6 * uDayLight) * mix(vec3(1.0), vec3(0.4, 0.45, 0.55), wpat);
    b += wpat * uNight * vec3(1.0, 0.7, 0.4) * 0.5 * step(0.62, wh(floor(fu) + colId));
    refl = mix(envC, b, smoothstep(skyline, skyline - 0.05, tanUp) * 0.9);
  }
  if (R.y < 0.0) refl = mix(refl, uGroundRefl, smoothstep(0.0, -0.25, R.y));
  float cosT = clamp(-dot(V, Np), 0.0, 1.0);
  float F0 = office ? 0.09 : (shop ? 0.08 : 0.055);
  vec3 gtint = vec3(1.0);
  if (office) {
    if (tintIdx < 0.5) gtint = vec3(0.55, 0.68, 0.72);
    else if (tintIdx < 1.5) gtint = vec3(0.45, 0.55, 0.62);
    else if (tintIdx < 2.5) gtint = vec3(0.62, 0.55, 0.45);
    else if (tintIdx < 3.5) gtint = vec3(0.42, 0.45, 0.48);
    else gtint = vec3(0.6, 0.66, 0.66);
  }
  float Fr = F0 + (1.0 - F0) * pow(1.0 - cosT, 5.0);
  // the window reveal and lintel shade the top of the pane from the sky
  float revealOcc = mix(0.55, 1.0, smoothstep(1.0, 0.82, wuv.y));
  Fr = min(1.0, Fr * 1.15);
  vec3 glass = interior * gtint * 0.9 * (1.0 - Fr) + refl * revealOcc * Fr * mix(vec3(1.0), gtint * 1.35, office ? 0.6 : 0.0);
  if (!inWin) {
    // opaque spandrel panel behind glass
    glass = vec3(0.012) * gtint + refl * Fr * gtint * 1.3;
  }
  // grime on lower panes
  float grime = smoothstep(0.25, 0.0, wuv.y) * 0.25 * (1.0 - float(office));
  glass *= 1.0 - grime;
#ifdef BLD_LOD1
  // far LOD windows sit flush with the wall: fake the reveal shadow (head + jambs) and a sill line
  if (inWin && !office) {
    float rev = mix(0.4, 1.0, smoothstep(0.0, 0.2, winH - wp.y)) * mix(0.6, 1.0, smoothstep(0.0, 0.12, min(wp.x, winW - wp.x)));
    glass *= rev;
  }
#endif
  if (bar > 0.5) {
    diffuseColor.rgb = framePalette(frameIdx);
    roughnessFactor = 0.55;
    metalnessFactor = frameIdx > 5.5 && frameIdx < 6.5 ? 0.6 : 0.0;
    // light leaking onto the bars at night
    totalEmissiveRadiance = lampC * lampI * 0.015;
  } else {
    diffuseColor.rgb = vec3(0.0);
    roughnessFactor = office ? 0.04 : 0.06;
    metalnessFactor = 0.0;
    totalEmissiveRadiance = glass;
    bldEnvMul = 0.0; // reflection already composed above (keeps the canyon band from being washed out)
  }
}
`;

export function createWindowMaterial(shared, { lod1 = false, interiors = true } = {}) {
  const m = new THREE.MeshStandardMaterial({ color: 0x000000, roughness: 0.08, metalness: 0 });
  m.name = lod1 ? 'bld-window-lod1' : 'bld-window';
  m.defines = {};
  if (lod1) m.defines.BLD_LOD1 = '';
  m.onBeforeCompile = (s) => {
    for (const k of ['uCellMask', 'uCellGrid', 'uNight', 'uTime', 'uDayLight', 'uWet', 'uSkyZenith', 'uSkyHorizon', 'uGroundRefl', 'uOppColor']) s.uniforms[k] = shared[k];
    s.vertexShader = s.vertexShader
      .replace(
        '#include <common>',
        `#include <common>
attribute vec4 aGrid;
attribute vec4 aWin;
attribute vec4 aWin2;
varying vec2 vGUv;
flat varying vec4 vGrid;
flat varying vec4 vWin;
flat varying vec4 vWin2;
varying vec3 vWPos;
varying vec3 vWNrm;
${CELL_HIDE_PARS}`,
      )
      .replace(
        '#include <begin_vertex>',
        `#include <begin_vertex>
vGUv = uv; vGrid = aGrid; vWin = aWin; vWin2 = aWin2;
vWNrm = normalize(mat3(modelMatrix) * objectNormal);`,
      )
      .replace(
        '#include <project_vertex>',
        `#include <project_vertex>
vWPos = (modelMatrix * vec4(transformed, 1.0)).xyz;
${CELL_HIDE}`,
      );
    s.fragmentShader = s.fragmentShader
      .replace('#include <common>', `#include <common>\n${WINDOW_FRAG_PARS}`)
      .replace('#include <emissivemap_fragment>', WINDOW_FRAG_MAIN)
      .replace(
        '#include <envmap_physical_pars_fragment>',
        THREE.ShaderChunk.envmap_physical_pars_fragment.replace('return envMapColor.rgb * envMapIntensity;', 'return envMapColor.rgb * envMapIntensity * bldEnvMul;'),
      );
  };
  m.customProgramCacheKey = () => (lod1 ? 'bld-win-1' : 'bld-win-0') + (interiors ? 'i' : 'f');
  return m;
}

// ------------------------------------------------------------------------------------------------
export function createSignMaterial(atlas, shared, { lod1 = false } = {}) {
  const m = new THREE.MeshStandardMaterial({ map: atlas.texture, roughness: 0.6, metalness: 0, side: THREE.DoubleSide });
  m.name = lod1 ? 'bld-sign-lod1' : 'bld-sign';
  if (lod1) m.defines = { BLD_LOD1: '' };
  m.onBeforeCompile = (s) => {
    s.uniforms.uSignGlow = shared.uSignGlow;
    s.uniforms.uCellMask = shared.uCellMask;
    s.uniforms.uCellGrid = shared.uCellGrid;
    s.vertexShader = s.vertexShader
      .replace('#include <common>', `#include <common>\nattribute float aGlow;\nvarying float vGlow;\n${CELL_HIDE_PARS}`)
      .replace('#include <begin_vertex>', '#include <begin_vertex>\nvGlow = aGlow;')
      .replace('#include <project_vertex>', `#include <project_vertex>\n${CELL_HIDE}`);
    s.fragmentShader = s.fragmentShader
      .replace('#include <common>', '#include <common>\nuniform float uSignGlow;\nvarying float vGlow;')
      .replace('#include <emissivemap_fragment>', '#include <emissivemap_fragment>\ntotalEmissiveRadiance += diffuseColor.rgb * vGlow * uSignGlow;');
  };
  m.customProgramCacheKey = () => (lod1 ? 'bld-sign-1' : 'bld-sign-0');
  return m;
}
