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
    uSunDir: { value: new THREE.Vector3(0, 1, 0) },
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
    s.uniforms.uNight = shared.uNight;
    s.uniforms.uSkyHorizon = shared.uSkyHorizon;
    s.vertexShader = s.vertexShader
      .replace(
        '#include <common>',
        `#include <common>
attribute vec4 aMat;
attribute vec2 aBld;
uniform float uScale[20];
varying vec2 vTexUv;
varying vec2 vUvM;
flat varying float vLayer;
flat varying vec2 vBld;
varying vec4 vMatP;
varying vec3 vWPos;
${CELL_HIDE_PARS}`,
      )
      .replace(
        '#include <begin_vertex>',
        `#include <begin_vertex>
vLayer = aMat.x;
vBld = aBld;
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
uniform float uNight;
uniform vec3 uSkyHorizon;
varying vec2 vTexUv;
varying vec2 vUvM;
flat varying float vLayer;
flat varying vec2 vBld;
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
        `// per-building identity from the vertex tint and the building's own hash (drives brick scale, mortar
// tone and weathering: two buildings cut from the same stone still weather and tone differently)
float bId = fract(sin(dot(vColor.rgb, vec3(12.9898, 78.233, 37.719))) * 43758.5453 + vBld.y * 0.0028827);
bool brickL = vLayer < 0.5 || (vLayer > 15.5 && vLayer < 18.5);
// brick: every building gets its own brick size and coursing offset, so neighbors never line up
vec2 tUv = brickL ? vTexUv * (0.84 + 0.32 * fract(bId * 3.71)) + vec2(fract(bId * 11.3), 0.0) : vTexUv;
// brick keeps a slight negative LOD bias (crisp at street level); the rough stone scans get a
// positive one, so their fine grain never shimmers into static at a distance
bool roughStone = vLayer > 0.5 && vLayer < 2.5;
// (rock-faced granite most of all: its speckle read as static from across the street)
// (brick only up close: once a course is a few pixels tall the sharper mip aliases the mortar lines
// into speckle and horizontal streaks, so it hands over to a slightly blurred one)
float bFar = brickL ? smoothstep(0.006, 0.02, length(fwidth(vTexUv))) : 0.0;
float gK = brickL ? mix(0.85, 1.35, bFar) : (roughStone ? (vLayer > 1.5 ? 2.6 : 1.6) : 1.0);
vec2 bdx = dFdx(tUv) * gK, bdy = dFdy(tUv) * gK;
vec4 texA, texB;
bool photoL = vLayer < 3.5 || (vLayer > 15.5 && vLayer < 18.5);
float procL = vLayer < 15.5 ? vLayer - 4.0 : vLayer - 7.0;
float pl = vLayer > 15.5 ? vLayer - 12.0 : vLayer;
if (photoL) {
  texA = textureGrad(uPhotoA, vec3(tUv, pl), bdx, bdy);
  texB = textureGrad(uPhotoB, vec3(tUv, pl), bdx, bdy);
  // anti-tiling: a second, half-tile-shifted sample blended in irregular patches (courses stay aligned)
  float tb = smoothstep(0.42, 0.58, bNoise(vUvM * vec2(0.37, 0.53) + 3.7));
  if (tb > 0.0) {
    vec4 texA2 = textureGrad(uPhotoA, vec3(tUv + vec2(0.5, 0.0), pl), bdx, bdy);
    texA = mix(texA, texA2, tb);
  }
  // the evenly coursed scans (an even number of courses per tile) also swap in a half-tile vertical
  // shift in a second, independent patch set, so no stretch of wall repeats the same blotches
  if (vLayer < 0.5 || abs(vLayer - 17.0) < 0.5) {
    float tc = smoothstep(0.44, 0.6, bNoise(vUvM * vec2(0.27, 0.43) + 11.3 + bId * 5.0));
    if (tc > 0.0) texA = mix(texA, textureGrad(uPhotoA, vec3(tUv + vec2(0.0, 0.5), pl), bdx, bdy), tc);
  }
} else {
  texA = textureGrad(uProcA, vec3(vTexUv, procL), bdx, bdy);
  texB = textureGrad(uProcB, vec3(vTexUv, procL), bdx, bdy);
}
vec3 alb = texA.rgb;
// brick once its courses are two or three pixels tall: the scan's brick-to-brick contrast only
// aliases into speckle and horizontal streaks there, so it eases toward the wall's mean tone
if (brickL) alb = mix(alb, textureLod(uPhotoA, vec3(tUv, pl), 7.0).rgb, 0.45 * smoothstep(0.014, 0.04, length(fwidth(vTexUv))));
if (roughStone) {
  // pull the scan's high-frequency contrast toward its own mean tone (dressed stone, not gravel);
  // the mean comes from a mip coarse enough to hold no course banding (a 4.4 m tile in 4 x 4 texels)
  vec3 mA = textureLod(uPhotoA, vec3(tUv, pl), 8.0).rgb;
  float sFar = smoothstep(0.004, 0.022, length(fwidth(vUvM)));
  alb = mix(mA, alb, vLayer < 1.5 ? mix(0.38, 0.1, sFar) : mix(0.09, 0.02, smoothstep(0.004, 0.02, length(fwidth(vUvM)))));
  // granite downtown is a light, silvery stone: lifted a little so a shaded canyon is not one dull grey
  if (vLayer > 1.5) alb *= 1.12;
}
float bLum = dot(alb, vec3(0.299, 0.587, 0.114));
alb = mix(alb, vec3(bLum) * 1.35, vMatP.y);
float bMortar = 0.0;
if (brickL) {
  // mortar: AO grooves pick up a per-building mortar colour (light lime, grey cement or dark tuck)
  float mortar = 1.0 - smoothstep(0.42, 0.8, texA.a);
  bMortar = mortar * (1.0 - 0.6 * bFar);
  vec3 mortC = bId < 0.45 ? vec3(0.62, 0.58, 0.52) : (bId < 0.8 ? vec3(0.42, 0.41, 0.4) : vec3(0.2, 0.17, 0.15));
  alb = mix(alb, mortC * 0.5, mortar * mix(0.55, 0.3, bFar));
  // scans with a regular coursing: course-to-course tone drift, and a darker header course
  // every sixth course on some walls (common bond)
  if (vLayer < 0.5 || abs(vLayer - 17.0) < 0.5) {
    float cy = tUv.y * (vLayer < 0.5 ? 14.0 : 16.0);
    float course = floor(cy);
    // fades out once a course is under a pixel or two tall, so distant brick never speckles
    float cF = 1.0 - smoothstep(0.14, 0.36, fwidth(cy));
    alb *= 1.0 + cF * (0.12 * bHash(vec2(course, bId * 91.0)) - 0.06);
    if (bId > 0.6 && mod(course, 6.0) < 0.5) alb *= mix(vec3(1.0), vec3(0.84, 0.8, 0.82), cF);
  }
  // per-building brick: each wall was laid from a different kiln run (value and warmth differ)
  float bv = fract(bId * 7.77);
  alb *= mix(vec3(0.84, 0.82, 0.85), vec3(1.1, 1.03, 0.95), bv) * (0.92 + 0.16 * fract(bId * 13.1));
}
if (vLayer > 0.5 && vLayer < 1.5) {
  // dressed ashlar: course and head joints drawn analytically and pixel-filtered, so a wall reads as
  // large dressed blocks at any distance rather than the scan's fine banding (or a blank wall)
  float cH = 0.58 + 0.16 * fract(bId * 5.7);
  float cy = vUvM.y / cH, row = floor(cy);
  float bx = vUvM.x / (cH * 2.2) + 0.5 * mod(row, 2.0) + 0.3 * bHash(vec2(row, bId * 13.0));
  float dy = min(fract(cy), 1.0 - fract(cy)), dx = min(fract(bx), 1.0 - fract(bx));
  float jy = 0.011 / cH, jx = 0.011 / (cH * 2.2);
  float fy = max(fwidth(cy), 1e-4), fx = max(fwidth(bx), 1e-4);
  float covY = mix(clamp((jy - dy) / fy + 0.5, 0.0, 1.0), 2.0 * jy, smoothstep(0.5 * jy, 3.0 * jy, fy));
  float covX = mix(clamp((jx - dx) / fx + 0.5, 0.0, 1.0), 2.0 * jx, smoothstep(0.5 * jx, 3.0 * jx, fx));
  float bt = bHash(vec2(floor(bx), row) + bId * 17.0);
  alb *= 1.0 + (bt - 0.5) * 0.14 * (1.0 - smoothstep(0.2, 0.8, max(fx, fy)));
  alb *= 1.0 - 0.5 * max(covX, covY);
}
if (vLayer > 1.5 && vLayer < 2.5) {
  // granite: each course was cut from its own block, so course-to-course tone drifts and the 4.4 m
  // repeat of the scan never stacks into an obvious tile up a tall wall
  float cy = tUv.y * 9.0;
  float cF = 1.0 - smoothstep(0.12, 0.42, fwidth(cy));
  alb *= 1.0 + cF * (0.08 * bHash(vec2(floor(cy), bId * 53.0 + floor(vUvM.x / 4.4 + 0.5 * floor(cy)))) - 0.04);
  // dressed blocks: head joints staggered course to course, and every block cut from its own stone
  // (grey, pinkish or buff, lighter or darker), so a granite wall never reads as one speckled sheet
  float row = floor(cy);
  float bw = 1.1 + 0.6 * bHash(vec2(row, bId * 7.0));
  float bx = vUvM.x / bw + bHash(vec2(row, bId * 29.0));
  float bt = bHash(vec2(floor(bx), row) + bId * 41.0), bt2 = bHash(vec2(floor(bx), row + 0.5) + bId * 43.0);
  float fxB = max(fwidth(bx), 1e-4);
  float blockF = cF * (1.0 - smoothstep(0.12, 0.4, fxB));
  vec3 stoneT = mix(vec3(0.9, 0.92, 0.96), bt2 < 0.5 ? vec3(1.1, 1.01, 0.97) : vec3(1.06, 1.03, 0.94), bt) * (0.93 + 0.14 * bt2);
  alb *= mix(vec3(1.0), stoneT, blockF);
  float dxB = min(fract(bx), 1.0 - fract(bx));
  float jxB = 0.012 / bw;
  float covB = mix(clamp((jxB - dxB) / fxB + 0.5, 0.0, 1.0), 2.0 * jxB, smoothstep(0.5 * jxB, 3.0 * jxB, fxB));
  alb *= 1.0 - 0.55 * covB * cF;
  // banded rustication: every course is a smooth dressed face with a deep, crisp channel at its bed,
  // drawn analytically and pixel-filtered (it settles to an even tone once a channel is under a pixel)
  // (the box-filtered channel stays a crisp line of one pixel or so down to courses four pixels tall,
  // so the banding still reads from across the street; only below that does it settle to an even tone)
  float dC = min(fract(cy), 1.0 - fract(cy));
  float jC = 0.055, fC = max(fwidth(cy), 1e-4);
  float covC = mix(clamp((jC - dC) / fC + 0.5, 0.0, 1.0), 2.0 * jC, smoothstep(0.22, 0.42, fC));
  alb *= 1.0 - 0.62 * covC;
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
// every stone, concrete or stucco building has its own tone and warmth (quarry, mix and age), so a
// street of the same stone never reads as one continuous sheet (brick has its kiln runs above)
bool masonL = brickL || vLayer < 3.5 || abs(vLayer - 12.0) < 0.5;
if (masonL && !brickL) alb *= mix(vec3(0.86, 0.88, 0.94), vec3(1.12, 1.04, 0.9), fract(bId * 3.17)) * (0.84 + 0.3 * fract(bId * 9.71));
float gA = vMatP.w;
float streak = bNoise(vec2(vUvM.x * 2.7, vWPos.y * 0.11)) * bNoise(vec2(vUvM.x * 0.61 + 3.1, vWPos.y * 0.045 + 1.7));
float blot = bNoise(vec2(vUvM.x * 0.13, vWPos.y * 0.09) + vWPos.xz * 0.02);
float splash = 1.0 - smoothstep(0.0, 1.3, vWPos.y);
float baseD = 1.0 - smoothstep(0.0, 3.8, vWPos.y);
// some walls were cleaned recently, others carry decades of soot
float dirtK = 0.65 + 0.8 * fract(bId * 5.31);
vec3 gNf = normalize(cross(dFdx(vWPos), dFdy(vWPos)));
float vertF = 1.0 - smoothstep(0.45, 0.8, abs(gNf.y));
float dirt = min(gA, 0.75) * dirtK * (smoothstep(0.25, 0.75, streak) * 0.46 * vertF + blot * 0.2 + splash * 0.34 + baseD * 0.22);
// rising damp and street splash: a darker band along the foot of every wall with a ragged tide line
// (stronger on porous brick and stone), whatever the wall's own grime
{
  float tide = 0.3 + 0.42 * bNoise(vec2(vUvM.x * 0.7, bId * 7.0 + 3.1)) + 0.12 * bNoise(vec2(vUvM.x * 3.1, bId * 3.0));
  float tw = max(fwidth(vWPos.y), 0.02);
  float damp = 1.0 - smoothstep(tide - tw - 0.06, tide + tw, vWPos.y);
  float line = (1.0 - smoothstep(0.0, 0.05 + tw, abs(vWPos.y - tide + 0.03))) * 0.5;
  float porous = brickL || vLayer < 3.5 ? 1.0 : 0.55;
  dirt += vertF * porous * (0.5 + 0.6 * dirtK * 0.5) * (damp * (0.2 + 0.12 * bNoise(vec2(vUvM.x * 2.3, vWPos.y * 3.0))) + line * 0.08);
}
// rain drips: zones under sills and cornices carry grime > 0.75 at their top edge (per-vertex)
float dripZ = smoothstep(0.62, 1.0, gA) * vertF;
if (dripZ > 0.0) {
  // the finest drip octave fades with distance so streaks never alias
  float dF = 1.0 - smoothstep(0.3, 0.8, fwidth(vUvM.x * 31.0));
  float dn = bNoise(vec2(vUvM.x * 13.0, vWPos.y * 0.6)) * (1.0 - 0.3 * dF) + bNoise(vec2(vUvM.x * 31.0, vWPos.y * 1.7)) * 0.3 * dF;
  // broad stains run from each sill corner and fan out; the fine drips sit inside them
  float br = bNoise(vec2(vUvM.x * 5.0 + 1.3, vWPos.y * 0.3));
  dirt += dripZ * (smoothstep(0.38, 0.72, dn) * 0.85 + smoothstep(0.35, 0.7, br) * 0.3 + 0.26) * dirtK; // streaks plus a soot band under cornices and sills
}
// building-scale weathering that reads from across the street: soot gathers under the roof line and
// rain washes it down the wall in broad stains of uneven length (a wall cleaned recently carries
// little of either); the foot of the wall is darkened by splash
{
  float topY = max(vBld.x * 0.6, 3.0);
  float relH = clamp(vWPos.y / topY, 0.0, 1.0);
  if (masonL && topY < 75.0) {
    float age = fract(bId * 2.93);
    float sootTop = smoothstep(0.64, 0.97, relH + 0.1 * (bNoise(vec2(vUvM.x * 0.7, bId * 5.0)) - 0.5));
    float sx = vUvM.x * 0.85 + bId * 13.0;
    float sCol = bNoise(vec2(sx, 0.5)) * 0.75 + bNoise(vec2(sx * 3.1, 1.5)) * 0.25;
    float sLen = 0.3 + 0.55 * bNoise(vec2(sx * 0.6 + 4.0, 2.0));
    float wash = smoothstep(0.5, 0.78, sCol) * smoothstep(1.0 - sLen, 1.0 - sLen * 0.45, relH);
    dirt += vertF * (0.18 + 0.42 * age) * (sootTop * 0.5 + wash * 0.42);
    dirt += vertF * splash * (0.12 + 0.12 * age);
  }
}
alb *= 1.0 - min(dirt, 0.8);
alb *= 1.0 - uWet * 0.3;
vec3 bldFarEm = vec3(0.0);
#ifdef BLD_LOD1
// far skyline: once real windows shrink under ~2 px they hand off to this filtered window grid,
// so distant walls keep a window rhythm instead of reading as blank boxes (and never shimmer)
{
  float fpx = max(fwidth(vUvM.x), fwidth(vWPos.y));
  float farW = smoothstep(0.45, 0.7, fpx);
  bool wallL = vLayer < 4.5 || abs(vLayer - 10.0) < 0.5 || abs(vLayer - 12.0) < 0.5 || abs(vLayer - 14.0) < 0.5 || vLayer > 15.5;
  vec3 gN = normalize(cross(dFdx(vWPos), dFdy(vWPos)));
  if (farW > 0.0 && wallL && abs(gN.y) < 0.4 && vWPos.y > 3.2) {
    float rowP = 3.4 + 0.5 * bId, colP = 2.3 + 0.8 * fract(bId * 7.3);
    float ry = fract(vWPos.y / rowP), cx = fract(vUvM.x / colP);
    float aay = fwidth(vWPos.y) / rowP, aax = fwidth(vUvM.x) / colP;
    float rowM = smoothstep(0.3 - aay, 0.3 + aay, ry) * smoothstep(0.82 + aay, 0.82 - aay, ry);
    float colM = smoothstep(0.24 - aax, 0.24 + aax, cx) * smoothstep(0.76 + aax, 0.76 - aax, cx);
    float cellA = smoothstep(0.25, 0.5, max(aax, aay));
    rowM = mix(rowM, 0.52, smoothstep(0.25, 0.5, aay));
    colM = mix(colM, 0.52, smoothstep(0.25, 0.5, aax));
    // each far window keeps its own state: dark room, a pane catching the sky, a drawn shade or a
    // pale curtain; once windows shrink under a pixel the mix settles to its average tone
    vec2 wid = vec2(floor(vUvM.x / colP), floor(vWPos.y / rowP));
    float wv = bHash(wid + vec2(bId * 97.0, bId * 31.0));
    vec3 wDark = vec3(0.045, 0.055, 0.07);
    vec3 wc = wv < 0.5 ? wDark * (0.75 + 0.6 * fract(wv * 13.0)) : wv < 0.72 ? mix(wDark, uSkyHorizon * 0.32, 0.55) : wv < 0.88 ? vec3(0.21, 0.2, 0.17) : vec3(0.12, 0.1, 0.085);
    vec3 wAvg = vec3(0.085, 0.09, 0.095) + uSkyHorizon * 0.04;
    alb = mix(alb, mix(wc, wAvg, cellA), rowM * colM * 0.9 * farW);
    // lit rooms at night
    float wl = bHash(wid + vec2(bId * 53.0 + 7.0, 3.0));
    float litF = mix(step(wl, 0.42 * uNight), 0.42 * uNight, cellA);
    bldFarEm = vec3(1.0, 0.72, 0.42) * 0.55 * litF * rowM * colM * farW * smoothstep(0.2, 0.6, uNight);
  }
}
#endif
diffuseColor.rgb *= alb;`,
      )
      .replace(
        '#include <color_fragment>',
        `#include <color_fragment>
{
  // painted and timber trim keeps its hue when it saturates (cream, buff and colored paint used to
  // clip to the same flat white); masonry keeps the per-channel clamp its tints were tuned for
  vec3 dc = diffuseColor.rgb * 2.0;
  bool paintL = abs(vLayer - 4.0) < 0.5 || abs(vLayer - 8.0) < 0.5 || abs(vLayer - 9.0) < 0.5 || abs(vLayer - 13.0) < 0.5 || vLayer > 18.5;
  diffuseColor.rgb = paintL ? dc * min(1.0, 0.82 / max(max(dc.r, dc.g), max(dc.b, 1e-4))) : min(dc, vec3(0.82));
}`,
      )
      .replace(
        '#include <roughnessmap_fragment>',
        `float roughnessFactor = clamp(texB.b + gA * 0.05, 0.04, 1.0);
// (rough stone: the scan's grain in roughness sparkles as static past a few metres; it settles to
// an even matte)
if (vLayer > 0.5 && vLayer < 2.5) roughnessFactor = mix(roughnessFactor, 0.82, smoothstep(0.004, 0.02, length(fwidth(vUvM))));
roughnessFactor = mix(roughnessFactor, 0.14, uWet * 0.85);`,
      )
      .replace('#include <metalnessmap_fragment>', 'float metalnessFactor = texB.a;')
      .replace(
        '#include <normal_fragment_maps>',
        `{
  vec3 mapN = vec3(texB.rg * 2.0 - 1.0, 0.0);
  // brick: stronger relief so raked mortar joints read as grooves in raking light
  // (eased off with distance, where the boosted relief only sparkles)
  if (brickL) mapN.xy *= mix(1.9, 0.45, smoothstep(0.006, 0.03, length(fwidth(vTexUv))));
  else if (vLayer > 0.5 && vLayer < 1.5) mapN.xy *= mix(0.75, 0.12, smoothstep(0.006, 0.03, length(fwidth(vUvM))));
  // rock-faced granite courses bulge strongly (the scan's normals swing from up to down within each
  // course): beyond arm's length that relief only reads as horizontal stripes, so it eases off by the
  // wall's real pixel footprint
  else if (vLayer > 1.5 && vLayer < 2.5) {
    mapN.xy *= mix(0.1, 0.0, smoothstep(0.004, 0.02, length(fwidth(vUvM))));
    // banded rustication (see the albedo): flat block faces whose top and bottom arrises are chamfered
    // into the channel, so each course catches the sky along its top edge and shades its bottom edge
    float cyN = vTexUv.y * 9.0, gN = fract(cyN), fN = max(fwidth(cyN), 1e-4);
    float tilt = smoothstep(0.84, 0.95, gN) - (1.0 - smoothstep(0.05, 0.16, gN));
    mapN.y += 0.55 * tilt * (1.0 - smoothstep(0.08, 0.3, fN));
  }
  mapN.z = sqrt(max(0.0, 1.0 - dot(mapN.xy, mapN.xy)));
  mat3 btbn = bTangentFrame(-vViewPosition, normal, vTexUv);
  normal = normalize(btbn * mapN);
}`,
      )
      .replace(
        '#include <aomap_fragment>',
        `{
  // the rough stone scans bake deep course grooves into their AO: keep only a trace of it, or every
  // stone wall reads as horizontal stripes at a distance
  // (and past a few metres the scan's grain in that AO settles to its mean: it was the speckle that
  // read as static on granite and limestone fronts from across the street)
  float sAO = texA.a;
  if (vLayer > 0.5 && vLayer < 2.5) sAO = mix(1.0, mix(texA.a, textureLod(uPhotoA, vec3(tUv, pl), 8.0).a, smoothstep(0.003, 0.015, length(fwidth(vUvM)))), 0.3);
  float bAO = sAO * vMatP.z;
  // contact occlusion where facades meet the sidewalk
  float contact = mix(0.36, 1.0, smoothstep(0.04, 1.0, vWPos.y));
  bAO *= contact;
  reflectedLight.directDiffuse *= mix(1.0, contact, 0.7);
  // a street canyon sees little sky at its foot and much more higher up: upper floors catch the
  // skylight and the bounce off sunlit walls across the street
  bAO *= mix(0.9, 1.22, smoothstep(2.0, 42.0, vWPos.y));
  // night: warm wash from street lighting and shop windows, fading with height
  reflectedLight.indirectDiffuse += diffuseColor.rgb * uStreetGlow * exp(-max(vWPos.y, 0.0) * 0.11);
  reflectedLight.indirectDiffuse *= bAO;
  reflectedLight.indirectSpecular *= bAO;
  reflectedLight.directDiffuse *= mix(1.0, vMatP.z, 0.4);
  // recessed joints sit partly in the shadow of the brick arrises
  reflectedLight.directDiffuse *= 1.0 - 0.4 * bMortar;
  reflectedLight.indirectDiffuse += bldFarEm;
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
float bldSpecMul = 1.0;
// world-space pixel footprint at the interior hit point: fine merchandise, shelf boards and ceiling
// lights fade to their average once they fall under a pixel or two, so shop rooms never stipple
float bldShopFp = 0.0;
// jewelers and silversmiths: the gallery type with a flag in the fraction of the shop type
float bldJewel = 0.0;
// antique dealers: the gallery type with a smaller fraction (salon-hung oils, furniture, a rug)
float bldAntq = 0.0;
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
uniform vec3 uSunDir;

float bandCov(float e, float h, float w) { return clamp((min(e + 0.5 * w, h) - max(e - 0.5 * w, -h)) / w, 0.0, 1.0); }
float wh(vec2 p) { p = fract(p * vec2(443.897, 441.423)); p += dot(p, p.yx + 19.19); return fract((p.x + p.y) * p.x); }
float wn(vec2 p) {
  vec2 i = floor(p), f = fract(p);
  f = f * f * (3.0 - 2.0 * f);
  return mix(mix(wh(i), wh(i + vec2(1.0, 0.0)), f.x), mix(wh(i + vec2(0.0, 1.0)), wh(i + vec2(1.0, 1.0)), f.x), f.y);
}
vec3 bloomC(float t) {
  if (t < 0.25) return vec3(0.78, 0.36, 0.5);
  if (t < 0.45) return vec3(0.85, 0.74, 0.3);
  if (t < 0.65) return vec3(0.86, 0.85, 0.8);
  if (t < 0.8) return vec3(0.68, 0.16, 0.15);
  return vec3(0.55, 0.4, 0.7);
}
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
// galleries and dealers: a warm white box on some, a deep painted feature wall (charcoal, oxblood,
// teal, sage) on most, so the window reads as a lit room hung with work rather than a blank sheet
// cafes and bakeries: dark wood, deep green, terracotta or navy behind the counter, the odd cream
// room (a pale wall behind bright daytime glass read as a flat milky panel)
vec3 cafeWall(vec2 sd) {
  float g = wh(sd + 29.0);
  return g < 0.3 ? vec3(0.27, 0.16, 0.09) : g < 0.55 ? vec3(0.13, 0.23, 0.16) : g < 0.75 ? vec3(0.46, 0.2, 0.11) : g < 0.9 ? vec3(0.14, 0.16, 0.27) : vec3(0.72, 0.66, 0.54);
}
// bakeries are warm mid-toned rooms (sand, tile, sage, terracotta, the odd dark wood one): light
// enough to glow as a lit room after dark, not so pale that daytime glass reads as a milky panel
vec3 bakeryWall(vec2 sd) {
  float g = wh(sd + 31.0);
  return g < 0.36 ? vec3(0.52, 0.42, 0.29) : g < 0.58 ? vec3(0.58, 0.56, 0.5) : g < 0.74 ? vec3(0.34, 0.41, 0.31) : g < 0.88 ? vec3(0.5, 0.27, 0.16) : vec3(0.27, 0.16, 0.09);
}
vec3 antiqueWall(vec2 sd) {
  float g = wh(sd + 23.0);
  return g < 0.3 ? vec3(0.3, 0.1, 0.08) : g < 0.55 ? vec3(0.12, 0.2, 0.14) : g < 0.8 ? vec3(0.4, 0.3, 0.15) : vec3(0.15, 0.17, 0.22);
}
vec3 galleryWall(vec2 sd) {
  float gw = wh(sd + 19.0);
  return gw < 0.3 ? vec3(0.66, 0.64, 0.6) : gw < 0.52 ? vec3(0.19, 0.2, 0.21) : gw < 0.72 ? vec3(0.34, 0.14, 0.12) : gw < 0.88 ? vec3(0.12, 0.24, 0.25) : vec3(0.36, 0.4, 0.31);
}
// shop interiors: 0 boutique, 1 cafe, 2 florist, 3 bakery, 4 gallery, 5 pharmacy, 6 bookshop,
// 7 barber / salon, 8 bar, 9 empty, 10 optical, 11 grocery
vec3 shopWallC(vec2 w, float sv, vec3 base, vec2 sd) {
  vec3 col = base;
  // fitted shops: merchandise stands in separate units with uprights and a plinth, with bare wall,
  // a poster or the back-room door between them, never one shelf pattern from wall to wall
  if (sv == 2.0 || sv == 3.0 || sv == 5.0 || sv == 6.0 || sv == 8.0 || sv > 10.5) {
    float uw = sv == 6.0 ? 0.95 : (sv == 8.0 ? 1.5 : 1.2);
    float uf = w.x / uw + 0.37 + wh(sd + 3.3);
    float ui = floor(uf), ux = (uf - ui) * uw;
    float g = wh(vec2(ui, 23.0) + sd);
    float topY = 1.9 + 0.4 * wh(vec2(ui, 29.0) + sd);
    // chemists and grocers use nearly every metre of wall for stock
    if (g < (sv == 5.0 || sv > 10.5 ? 0.09 : 0.17) || w.y > topY + 0.05) {
      float pc = abs(ux - uw * 0.5);
      if (g < 0.05 && pc < 0.42 && w.y < 2.05) return pc > 0.38 || w.y > 2.0 ? base * 0.6 : vec3(0.05, 0.045, 0.04);
      if (g < 0.17 && pc < 0.3 && abs(w.y - 1.5) < 0.38) return pc > 0.27 || abs(w.y - 1.5) > 0.35 ? vec3(0.1) : wallPalette(wh(floor(vec2(ux * 4.0, w.y * 3.0)) + ui + sd)) * 0.75;
      return w.y < 0.1 ? base * 0.45 : base;
    }
    vec3 upC = sv == 5.0 || sv > 10.5 ? vec3(0.8, 0.81, 0.82) : (sv == 2.0 ? vec3(0.3, 0.3, 0.29) : vec3(0.2, 0.12, 0.07));
    if (ux < 0.045 || ux > uw - 0.045 || w.y < 0.12 || w.y > topY) return upC * (w.y < 0.12 ? 0.6 : 1.0);
  }
  if (sv > 10.5) {
    // grocery: lit refrigerated cases on some units, dry goods on the rest
    float ui = floor(w.x / 1.2 + 0.37 + wh(sd + 3.3));
    float row = floor((w.y - 0.12) / 0.36), sh = fract((w.y - 0.12) / 0.36);
    if (wh(vec2(ui, 31.0) + sd) < 0.45) {
      col = vec3(1.05, 1.1, 1.12);
      float pi = floor(w.x / 0.085), pr = wh(vec2(pi, row) + sd);
      if (sh < 0.07) col = vec3(0.62, 0.64, 0.66);
      else if (abs(fract(w.x / 0.085) - 0.5) < 0.36 && sh < 0.4 + 0.45 * pr) col = wallPalette(fract(pr * 3.3)) * 0.95 + 0.08;
      if (abs(fract(w.x / 0.6) - 0.5) > 0.465) col = vec3(0.22);
    } else {
      col = vec3(0.8);
      float pw = 0.07 + 0.08 * wh(vec2(floor(w.x / 0.3), row) + sd);
      float pr = wh(vec2(floor(w.x / pw), row + 7.0) + sd);
      if (sh < 0.07) col = vec3(0.86);
      else if (pr > 0.1 && sh < 0.45 + 0.4 * pr) col = wallPalette(fract(pr * 5.1)) * (0.6 + 0.3 * pr);
      col *= mix(1.0, 0.6, smoothstep(0.75, 1.0, sh));
    }
  } else if (sv > 9.5) {
    // optician: white walls lined with thin glass shelves, a row of eyeglass frames on each
    col = vec3(0.86, 0.86, 0.84);
    if (w.y > 0.95 && w.y < 2.15) {
      float sh = fract((w.y - 0.95) / 0.24);
      float fx = fract(w.x / 0.19), fi = wh(floor(vec2(w.x / 0.19, (w.y - 0.95) / 0.24)) + sd);
      if (sh < 0.05) col = vec3(0.62, 0.7, 0.7);
      else if (sh > 0.25 && sh < 0.55 && fi < 0.85) {
        // two lenses and a bridge
        vec2 q = vec2(fx - 0.5, (sh - 0.4) * 0.24 / 0.19);
        float lens = abs(length(vec2(abs(q.x) - 0.2, q.y) * vec2(1.0, 1.4)) - 0.15);
        if (lens < 0.035 || (abs(q.x) < 0.06 && abs(q.y - 0.03) < 0.015)) col = fi < 0.4 ? vec3(0.05) : (fi < 0.6 ? vec3(0.35, 0.18, 0.08) : vec3(0.55, 0.45, 0.25));
      }
      // the frames are a few millimetres thick: once a frame spans only a few pixels the shelves
      // resolve to their average tone, or the rows break up into coloured dots across the glass
      col = mix(col, vec3(0.74, 0.74, 0.72), smoothstep(0.004, 0.016, bldShopFp));
    }
    if (w.y < 0.9) col = w.y > 0.86 ? vec3(0.75) : vec3(0.93, 0.93, 0.92) * (abs(fract(w.x / 0.6) - 0.5) > 0.48 || abs(w.y - 0.45) < 0.008 ? 0.7 : 1.0);
    // a wood or painted feature: frieze over the shelves and piers between the bays of frames
    vec3 feat = wh(sd + 5.0) < 0.5 ? vec3(0.42, 0.28, 0.16) : wallPalette(wh(sd + 7.0)) * 0.55;
    if (w.y > 2.25 || (fract(w.x / 2.4 + wh(sd + 9.0)) < 0.11 && w.y > 0.9)) col = feat * (w.y > 2.25 && w.y < 2.3 ? 0.6 : 1.0);
  } else if (sv < 0.5) {
    // boutique: garments on a rail, each with its own length, sloping shoulders and folds, in
    // separate rails with bare wall between
    float ri = floor(w.x / 1.6 + wh(sd + 1.7));
    if (w.y > 0.8 && w.y < 1.8 && wh(vec2(ri, 4.0) + sd) > 0.2) {
      float gx = w.x / 0.13, gi = floor(gx), fx = fract(gx) - 0.5;
      float h = wh(vec2(gi, 3.0) + sd);
      float yy = 1.74 - w.y;
      float halfW = 0.36 + 0.14 * smoothstep(0.0, 0.09, yy);
      if (yy > 0.0 && yy < 0.45 + 0.45 * h && abs(fx) < halfW && h < 0.86) {
        col = wallPalette(fract(h * 5.3)) * (0.45 + 0.4 * wh(vec2(gi, 8.0) + sd));
        col *= 0.62 + 0.38 * cos(fx * 3.4) * (0.85 + 0.15 * sin(w.y * 40.0 + h * 9.0));
      }
      if (abs(w.y - 1.77) < 0.012) col = vec3(0.62, 0.6, 0.56);
    }
    if (w.y > 1.98 && w.y < 2.04) col = vec3(0.16, 0.12, 0.1);
    else if (w.y > 2.04 && w.y < 2.28 && fract(w.x / 0.45) < 0.62) col = wallPalette(wh(vec2(floor(w.x / 0.45), 1.0) + sd)) * 0.7;
  } else if (sv < 1.5) {
    // cafe / trattoria: dark wood wainscot, warm plaster, a shelf of jars and bottles, one framed
    // chalkboard and a few framed pictures; nothing repeats on a fixed grid
    if (w.y < 1.05) col = w.y > 0.98 ? vec3(0.42, 0.3, 0.2) : vec3(0.2, 0.12, 0.07) * (0.85 + 0.25 * wn(vec2(w.x * 3.0, w.y * 0.5) + sd));
    else {
      float bx = 0.8 + 2.2 * wh(sd + 11.0);
      vec2 bq = vec2(w.x - bx, w.y - 1.45);
      if (bq.x > 0.0 && bq.x < 1.1 && bq.y > 0.0 && bq.y < 0.8) {
        col = (bq.x < 0.05 || bq.x > 1.05 || bq.y < 0.05 || bq.y > 0.75) ? vec3(0.3, 0.2, 0.12) : vec3(0.05, 0.06, 0.055);
        float ln = floor((bq.y - 0.1) / 0.09), ly = fract((bq.y - 0.1) / 0.09);
        if (bq.x > 0.12 && bq.y > 0.1 && bq.y < 0.66 && ly < 0.22 && bq.x < 0.2 + 0.8 * wh(vec2(ln, 5.0) + sd)) col = mix(col, vec3(0.75, 0.74, 0.7), 0.5 * wn(vec2(bq.x * 60.0, ln)));
      } else if (w.y > 1.32 && w.y < 1.36) col = vec3(0.32, 0.22, 0.13);
      else if (w.y > 1.36 && w.y < 1.62) {
        float jx = w.x / 0.16, ji = wh(vec2(floor(jx), 2.0) + sd);
        if (ji < 0.8 && abs(fract(jx) - 0.5) < 0.18 + 0.15 * ji && w.y < 1.46 + 0.16 * ji) col = mix(vec3(0.2, 0.32, 0.18), vec3(0.6, 0.42, 0.2), wh(vec2(floor(jx), 7.0) + sd)) * 0.8;
      } else if (w.y > 1.8 && w.y < 2.3) {
        float pi = floor(w.x / 1.9), px = fract(w.x / 1.9) * 1.9 - 0.95 + 0.4 * (wh(vec2(pi, 9.0) + sd) - 0.5);
        if (abs(px) < 0.28 && wh(vec2(pi, 3.0) + sd) < 0.7) col = abs(px) > 0.24 || w.y < 1.84 || w.y > 2.26 ? vec3(0.25, 0.17, 0.08) : wallPalette(wh(floor(vec2(px * 6.0, w.y * 5.0)) + pi + sd)) * 0.7;
      }
    }
  } else if (sv < 2.5) {
    // florist: tiered wooden shelves of potted plants and bunches
    col = base * 0.8;
    if (w.y > 0.4 && w.y < 2.4) {
      float row = floor((w.y - 0.4) / 0.5), sh = fract((w.y - 0.4) / 0.5);
      float px = w.x / 0.34 + row * 0.37, cx = fract(px) - 0.5;
      float pid = wh(vec2(floor(px), row) + sd);
      float r = length(vec2(cx, (sh - 0.62) * 0.5 / 0.34));
      if (sh < 0.05) col = vec3(0.3, 0.21, 0.13);
      else if (sh < 0.3 && abs(cx) < 0.22 - sh * 0.25) col = vec3(0.48, 0.25, 0.15) * (0.8 + 0.3 * step(0.0, cx));
      else if (r < 0.34 + 0.08 * (wn(w * 22.0) - 0.5)) {
        float lf = wn(w * 30.0 + pid * 7.0);
        col = mix(vec3(0.07, 0.16, 0.06), vec3(0.18, 0.3, 0.11), lf);
        if (pid > 0.45 && wn(w * 26.0 + 3.1) > 0.58) col = bloomC(fract(pid * 3.7)) * 0.8;
      }
    }
    if (w.y < 0.4) col = vec3(0.22, 0.24, 0.25);
  } else if (sv < 3.5) {
    // bakery / deli: each fitted unit holds its own stock (round loaves, baguettes standing in
    // baskets, trays of rolls, or boxed cakes and tins) at its own shelf pitch, with a few gaps
    col = base * 0.85;
    float ui = floor(w.x / 1.2 + 0.37 + wh(sd + 3.3));
    float kd = wh(vec2(ui, 37.0) + sd);
    float rp = 0.34 + 0.12 * wh(vec2(ui, 39.0) + sd);
    if (w.y > 0.4 && w.y < 2.0) {
      float row = floor((w.y - 0.4) / rp), sh = fract((w.y - 0.4) / rp);
      vec3 crust = mix(vec3(0.72, 0.48, 0.22), vec3(0.45, 0.25, 0.1), wh(vec2(ui, row + 41.0) + sd));
      if (sh < 0.06) col = vec3(0.3, 0.2, 0.12);
      else if (kd < 0.4) {
        float px = w.x / (0.2 + 0.12 * wh(vec2(row, ui) + sd)) + row * 0.43;
        float pid = wh(vec2(floor(px), row) + sd);
        float cx = fract(px) - 0.5;
        if (pid < 0.14) col = vec3(0.4, 0.29, 0.18) * mix(1.0, 0.55, smoothstep(0.7, 1.0, sh));
        else {
          float hgt = 0.3 + 0.28 * pid;
          float loaf = length(vec2(cx * (0.85 + 0.5 * pid), (sh - 0.06 - hgt * 0.5) / hgt * 0.5));
          if (loaf < 0.42 + 0.06 * (wn(w * 40.0) - 0.5)) {
            col = mix(crust, crust * vec3(0.8, 0.7, 0.6), fract(pid * 5.3));
            col *= 0.8 + 0.35 * smoothstep(0.42, 0.0, loaf);
            if (fract(pid * 9.7) < 0.4 && abs(fract(cx * 3.0 + 0.5) - 0.5) < 0.06) col *= 0.7; // scored tops
          }
        }
      } else if (kd < 0.6) {
        // baguettes standing in a wicker basket, leaning every which way
        float bx = w.x / 0.065, bi = floor(bx);
        float bl = wh(vec2(bi, row) + sd);
        float lean = (bl - 0.5) * 0.5;
        float cx = fract(bx + lean * sh * 3.0) - 0.5;
        if (sh < 0.36) col = vec3(0.42, 0.3, 0.16) * (0.8 + 0.25 * step(0.5, fract(w.x / 0.03 + step(0.5, fract(sh * 12.0)) * 0.5)));
        else if (bl > 0.15 && abs(cx) < 0.32 && sh < 0.62 + 0.36 * fract(bl * 7.0)) col = crust * (0.75 + 0.4 * cos(cx * 4.0));
      } else if (kd < 0.8) {
        // trays of small rolls, two to a row
        float rx = w.x / 0.12 + 0.5 * mod(row, 2.0), ri = floor(rx);
        float rr = wh(vec2(ri, row) + sd);
        float d = length(vec2(fract(rx) - 0.5, (sh - 0.08) / 0.32 * 0.6));
        if (sh < 0.1) col = vec3(0.55, 0.55, 0.53);
        else if (rr > 0.1 && d < 0.4 && sh > 0.08) col = crust * (1.1 - 0.5 * d) * (0.85 + 0.3 * fract(rr * 3.1));
      } else {
        // boxed cakes and biscuit tins in pastel and dark colors, tied with ribbon
        float bw = 0.24 + 0.14 * wh(vec2(row, ui + 3.0) + sd);
        float bx = w.x / bw, bi = floor(bx), fx = fract(bx);
        float bk = wh(vec2(bi, row) + sd);
        float bh = 0.4 + 0.45 * fract(bk * 5.1);
        if (bk > 0.12 && fx > 0.06 && fx < 0.94 && sh < bh) {
          col = bk < 0.4 ? vec3(0.86, 0.72, 0.74) : bk < 0.6 ? vec3(0.78, 0.84, 0.86) : bk < 0.8 ? vec3(0.88, 0.85, 0.76) : vec3(0.22, 0.12, 0.1);
          if (abs(fx - 0.5) < 0.03 || abs(sh - bh * 0.55) < 0.015) col = vec3(0.55, 0.1, 0.12);
          col *= 0.85 + 0.15 * step(fx, 0.85);
        }
      }
    }
  } else if (sv < 4.5 && bldAntq > 0.5) {
    // antique dealer: a paneled wainscot under a dado rail, and above it the wall hung close with
    // gilt-framed oils (dark varnished landscapes and portraits) and the odd mirror, skied two rows high
    if (w.y < 0.92) {
      float px = fract(w.x / 0.7);
      col = vec3(0.2, 0.12, 0.07) * (px < 0.06 || px > 0.94 || w.y < 0.16 || w.y > 0.84 ? 0.68 : 1.0);
      if (w.y < 0.1) col = vec3(0.08, 0.05, 0.03);
    } else if (w.y < 0.98) {
      col = vec3(0.3, 0.19, 0.1);
    } else {
      float row = w.y < 1.86 ? 0.0 : 1.0;
      float cw = row < 0.5 ? 0.95 : 0.8;
      float cu = w.x / cw + row * 0.5 + wh(sd + 9.0);
      float ci = floor(cu), cx = (fract(cu) - 0.5) * cw;
      float r1 = wh(vec2(ci, 40.0 + row) + sd), r2 = wh(vec2(ci, 42.0 + row) + sd);
      float pw = cw * (0.28 + 0.15 * r1), ph = row < 0.5 ? 0.28 + 0.12 * r2 : 0.22 + 0.1 * r2;
      vec2 pc = vec2(cx, w.y - (row < 0.5 ? 1.42 : 2.27));
      if (r1 < 0.88 && abs(pc.x) < pw && abs(pc.y) < ph) {
        vec2 u = vec2(pc.x / pw, pc.y / ph) * 0.5 + 0.5;
        float fr = 0.06;
        float n = wn(u * vec2(6.0, 4.0) + ci * 2.3);
        vec3 pcol;
        if (r2 < 0.45) {
          // landscape: a pale varnished sky over dark trees and fields
          float hz = 0.42 + 0.15 * wh(vec2(ci, 44.0) + sd) + 0.08 * (n - 0.5);
          pcol = u.y > hz ? mix(vec3(0.62, 0.55, 0.38), vec3(0.42, 0.46, 0.42), u.y) : mix(vec3(0.1, 0.12, 0.06), vec3(0.3, 0.25, 0.12), smoothstep(0.0, hz, u.y) * n);
        } else if (r2 < 0.8) {
          // portrait: a dark ground, a lit face and a dark coat
          pcol = vec3(0.09, 0.07, 0.05) * (0.8 + 0.4 * n);
          if (length((u - vec2(0.5, 0.64)) * vec2(1.0, 0.8)) < 0.15) pcol = vec3(0.62, 0.46, 0.34);
          else if (u.y < 0.46 && abs(u.x - 0.5) < 0.42 - u.y * 0.3) pcol = vec3(0.05, 0.045, 0.04);
        } else {
          // a gilt mirror: the room behind it, dim and warm
          pcol = vec3(0.34, 0.3, 0.26) * (0.8 + 0.3 * u.y);
        }
        bool frm = abs(pc.x) > pw - fr || abs(pc.y) > ph - fr;
        col = frm ? vec3(0.6, 0.45, 0.2) * (abs(pc.x) > pw - fr * 0.5 || abs(pc.y) > ph - fr * 0.5 ? 1.0 : 0.6) : pcol;
      }
    }
    if (w.y > 2.62 && w.y < 2.72) col = vec3(0.5, 0.45, 0.38);
  } else if (sv < 4.5 && bldJewel > 0.5) {
    // jeweler / silversmith: walnut paneling with lit wall vitrines, each with glass shelves of silver,
    // gold and stones catching the downlights; cabinets below, a dark frieze above
    col = vec3(0.2, 0.12, 0.07) * (0.85 + 0.15 * step(0.5, fract(w.x / 0.55)));
    float vu = w.x / 1.25 + wh(sd + 4.1), vi = floor(vu), vx = fract(vu) * 1.25;
    if (vx > 0.12 && vx < 1.13 && w.y > 0.95 && w.y < 2.15) {
      bool rim = vx < 0.16 || vx > 1.09 || w.y < 0.99 || w.y > 2.11;
      float sh = fract((w.y - 0.95) / 0.3);
      vec3 vc = vec3(0.92, 0.84, 0.68) * (0.75 + 0.25 * smoothstep(2.15, 1.2, w.y));
      if (sh < 0.05) vc = vec3(0.98, 0.96, 0.9);
      else if (sh < 0.36) {
        // a row of pieces on each shelf: rings, cups and chains in silver and gold, the odd stone
        float pi = floor(vx / 0.11), pr = wh(vec2(pi + vi * 13.0, floor((w.y - 0.95) / 0.3)) + sd);
        float px = fract(vx / 0.11) - 0.5;
        if (pr > 0.25 && abs(px) < 0.22 && sh < 0.12 + 0.22 * pr)
          vc = pr < 0.55 ? vec3(0.78, 0.8, 0.84) : pr < 0.85 ? vec3(0.86, 0.66, 0.26) : wallPalette(fract(pr * 7.7)) * 0.9;
      }
      vc = mix(vc, vec3(0.86, 0.78, 0.62), smoothstep(0.02, 0.06, bldShopFp));
      col = rim ? vec3(0.32, 0.22, 0.12) : vc;
    } else if (w.y < 0.95) col *= (abs(fract(vu * 2.0) - 0.5) > 0.47 || abs(w.y - 0.48) < 0.01) ? 0.55 : 1.0;
    else if (w.y > 2.3) col = vec3(0.12, 0.08, 0.05) * (abs(w.y - 2.35) < 0.02 ? 2.2 : 1.0);
    if (w.y < 0.1) col = vec3(0.06, 0.04, 0.03);
  } else if (sv < 4.5) {
    // gallery: a white box or a painted feature wall hung close with large canvases, a dark skirting
    // and a track-light rail, so the room reads as a gallery rather than a blank grey box
    col = galleryWall(sd);
    float gp = 1.15;
    float pi = floor(w.x / gp);
    float pw = 0.3 + 0.2 * wh(vec2(pi, 2.0) + sd), ph = 0.32 + 0.34 * wh(vec2(pi, 4.0) + sd);
    vec2 pc = vec2(fract(w.x / gp) * gp - gp * 0.5, w.y - 1.5);
    // track lights throw a soft pool over each canvas
    col *= 0.86 + 0.26 * exp(-pc.x * pc.x * 2.2 - (w.y - 1.85) * (w.y - 1.85) * 1.6);
    if (abs(pc.x) < pw && abs(pc.y) < ph && wh(vec2(pi, 6.0) + sd) < 0.95) {
      // landscapes, color-field abstracts and loose gestural work, each painted rather than flat blocks
      vec2 u = vec2(pc.x / pw, pc.y / ph) * 0.5 + 0.5;
      float st = wh(vec2(pi, 8.0) + sd);
      vec3 c1 = wallPalette(wh(vec2(pi, 10.0) + sd)), c2 = wallPalette(wh(vec2(pi, 12.0) + sd)), c3 = wallPalette(wh(vec2(pi, 14.0) + sd));
      float n = wn(u * vec2(7.0, 5.0) + pi * 3.1);
      vec3 pcol;
      if (st < 0.35) {
        float hz = 0.35 + 0.3 * wh(vec2(pi, 16.0) + sd) + 0.06 * (wn(vec2(u.x * 5.0, pi)) - 0.5);
        pcol = u.y > hz ? mix(vec3(0.75, 0.72, 0.62), vec3(0.42, 0.55, 0.7), smoothstep(hz, 1.0, u.y)) : mix(c1 * vec3(0.6, 0.8, 0.5), c2 * 0.6, smoothstep(0.0, hz, u.y + 0.2 * (n - 0.5)));
      } else if (st < 0.7) {
        float b = smoothstep(0.42, 0.58, u.y + 0.08 * (n - 0.5));
        pcol = mix(c1, c2, b) * (0.85 + 0.2 * n);
        pcol = mix(pcol, c3, smoothstep(0.5, 0.7, 1.0 - abs(u.y - 0.5) * 2.4 + 0.15 * n) * step(0.5, fract(st * 7.0)));
      } else {
        pcol = mix(mix(c1, c2, smoothstep(0.35, 0.65, n)), c3 * 1.1, smoothstep(0.55, 0.75, wn(u * vec2(13.0, 9.0) + pi * 5.0)));
      }
      // black or gilt frames (gilt reads against a dark feature wall)
      col = (abs(pc.x) > pw - 0.035 || abs(pc.y) > ph - 0.035) ? (wh(vec2(pi, 18.0) + sd) < 0.4 ? vec3(0.52, 0.4, 0.2) : vec3(0.08)) : pcol;
    }
    if (w.y < 0.1) col = vec3(0.16, 0.15, 0.14);
    if (abs(w.y - 2.55) < 0.025) col = vec3(0.12);
  } else if (sv < 5.5) {
    col = vec3(0.8, 0.83, 0.85);
    float sh = fract(w.y / 0.32);
    if (w.y > 0.2 && w.y < 2.0) col = sh < 0.1 ? vec3(0.92) : wallPalette(wh(floor(vec2(w.x / 0.07, w.y / 0.32)) + sd)) * (0.8 - 0.3 * smoothstep(0.6, 1.0, sh)) + 0.08;
    if (w.y > 2.1 && w.y < 2.36) col = vec3(0.08, 0.42, 0.32);
  } else if (sv < 6.5) {
    float sh = fract(w.y / 0.36);
    if (w.y > 0.1 && w.y < 2.25) {
      vec2 bc = floor(vec2(w.x / 0.042, w.y / 0.36));
      col = sh < 0.08 ? vec3(0.25, 0.15, 0.08) : wallPalette(wh(bc + sd)) * (0.6 - 0.25 * smoothstep(0.6, 1.0, sh)) * (0.75 + 0.4 * wh(bc + sd + 5.0));
      if (sh > 0.6 + 0.35 * wh(bc + sd + 3.0)) col = vec3(0.1, 0.07, 0.05);
    }
  } else if (sv > 8.5) {
    // empty unit: bare plaster, a patch of primer, a ladder leaning on the wall
    col = vec3(0.7, 0.68, 0.64) * (0.9 + 0.1 * wh(floor(w * 3.0) + sd));
    if (abs(w.x - 1.3 - 2.0 * wh(sd)) < 0.6 && w.y > 0.6 && w.y < 1.9) col = vec3(0.82, 0.82, 0.8);
    if (w.y < 0.1) col = vec3(0.35);
  } else if (sv > 7.5) {
    // bar: back bar shelves of bottles over a dark counter, a mirror band
    col = vec3(0.12, 0.08, 0.06);
    if (w.y < 1.05) col = w.y > 0.98 ? vec3(0.35, 0.22, 0.12) : vec3(0.1, 0.06, 0.04);
    else if (w.y > 1.25 && w.y < 2.2) {
      float sh = fract((w.y - 1.25) / 0.32);
      vec2 bc = floor(vec2(w.x / 0.085, (w.y - 1.25) / 0.32));
      float bt = wh(bc + sd);
      col = sh < 0.07 ? vec3(0.25, 0.18, 0.1) : (abs(fract(w.x / 0.085) - 0.5) < 0.3 && sh < 0.55 + 0.35 * bt ? mix(vec3(0.15, 0.3, 0.12), vec3(0.55, 0.35, 0.12), bt) * 1.2 : vec3(0.3, 0.32, 0.33));
    }
  } else {
    if (w.y > 1.0 && w.y < 1.9) col = mix(vec3(0.3, 0.34, 0.38), vec3(0.62, 0.66, 0.7), smoothstep(0.2, 0.8, fract(w.x * 0.31 + w.y * 0.17)));
    else if (w.y < 0.95) col = (fract(w.x / 0.15) < 0.06 || fract(w.y / 0.15) < 0.06) ? vec3(0.55, 0.55, 0.52) : vec3(0.78, 0.8, 0.78);
    else if (w.y < 1.0) col = vec3(0.9);
  }
  float ds = (sv == 5.0 || sv == 6.0 || sv == 8.0 || sv > 9.5) ? 0.05 : (sv < 3.5 ? 0.09 : (sv == 4.0 ? 0.32 : 0.14));
  col = mix(col, mix(base, vec3(0.3, 0.27, 0.24), 0.6), smoothstep(0.4 * ds, 1.3 * ds, bldShopFp));
  return col;
}
vec3 curtainPalette(float t) {
  if (t < 0.3) return vec3(0.92, 0.88, 0.78);
  if (t < 0.5) return vec3(0.95, 0.95, 0.93);
  if (t < 0.62) return vec3(0.78, 0.68, 0.52);
  if (t < 0.72) return vec3(0.46, 0.2, 0.16);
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
  // sash color: mostly the building's paint, with the odd replacement window in white vinyl or bronze
  vec3 frameC = framePalette(frameIdx);
  float fvar = wh(cid + sd + 51.7);
  if (kind < 0.5 && fvar < 0.1) frameC = vec3(0.84, 0.84, 0.81);
  else if (kind < 0.5 && fvar < 0.14) frameC = vec3(0.12, 0.1, 0.08);
  // a few double-hung windows stand open: the lower sash is pushed up behind the upper one
  bool openW = kind < 0.5 && pattern > 0.5 && pattern < 3.5 && wh(cid + sd + 57.3) < 0.1;
  float openY = winH * (0.28 + 0.2 * wh(cid + sd + 59.1));

  // ---- frame & muntins ----
  // coverage of frame and muntins, box-filtered over the pixel footprint so they never alias
  float bar = 0.0;
  float edge = min(min(wp.x, winW - wp.x), min(wp.y, winH - wp.y));
  float fw = kind > 0.5 && kind < 1.5 ? 0.035 : 0.06;
  if (pattern > 7.5) fw = 0.04;
  float pxw = max(max(fwidth(wp.x), fwidth(wp.y)), 1e-4);
  float mw = 0.022;
  float barCov = bandCov(abs(edge - fw * 0.5), fw * 0.5, pxw);
  if (pattern > 0.5 && pattern < 3.5) barCov = max(barCov, bandCov(abs(wp.y - winH * 0.5), 0.035, pxw));
  if (openW) barCov = max(barCov, bandCov(abs(wp.y - openY), 0.03, pxw));
  if (pattern > 1.5 && pattern < 2.5) barCov = max(barCov, bandCov(abs(wp.x - winW * 0.5), mw, pxw));
  if (pattern > 2.5 && pattern < 3.5) {
    float gx = fract(wuv.x * 3.0), gy = fract(wuv.y * 4.0);
    barCov = max(barCov, max(bandCov(min(gx, 1.0 - gx) * winW / 3.0, mw * 0.5, pxw), bandCov(min(gy, 1.0 - gy) * winH / 4.0, mw * 0.5, pxw)));
  }
  if (pattern > 3.5 && pattern < 4.5) barCov = max(barCov, bandCov(abs(wp.x - winW * 0.5), 0.04, pxw));
  if (pattern > 4.5 && pattern < 5.5) barCov = max(barCov, max(bandCov(abs(wp.y - winH * 0.78), 0.035, pxw), wp.y < winH * 0.78 ? bandCov(abs(wp.x - winW * 0.5), 0.035, pxw) : 0.0));
  if (pattern > 5.5 && pattern < 6.5) {
    float n = max(1.0, floor(winW / 1.5 + 0.5));
    float gx = fract(wuv.x * n);
    barCov = max(barCov, max(bandCov(min(gx, 1.0 - gx) * winW / n, 0.03, pxw), bandCov(abs(wp.y - winH * 0.82), 0.025, pxw)));
  }
  if (pattern > 6.5 && pattern < 7.5) {
    float n = max(1.0, floor(winW / 2.0 + 0.5));
    float gx = fract(wuv.x * n);
    barCov = max(barCov, max(bandCov(min(gx, 1.0 - gx) * winW / n, 0.04, pxw), bandCov(abs(wp.y - (winH - 0.55)), 0.04, pxw)));
  }
  // aluminum storm windows over many old sashes: a silver frame round the opening and the storm
  // sash's own meeting rail wherever it was left, so neighboring windows never quite match
  float stormCov = 0.0;
  if (kind < 0.5 && pattern > 0.5 && pattern < 3.5 && !openW && wh(cid + sd + 81.3) < 0.36) {
    float sr = wh(cid + sd + 83.9);
    float sy = winH * (sr < 0.5 ? 0.3 + 0.24 * sr : 0.46 + 0.24 * sr);
    stormCov = max(bandCov(abs(edge - 0.018), 0.018, pxw), bandCov(abs(wp.y - sy), 0.02, pxw));
  }
  if (!inWin) { barCov = 0.0; stormCov = 0.0; }
  // near: crisp, properly lit bars; once a frame is under ~2 px wide its color blends into the pane
  float rdv = max(0.03, floor(vWin2.y) * 0.01);
  float revSh = 0.0;
  {
    vec3 sl = vec3(dot(uSunDir, T), uSunDir.y, dot(uSunDir, N));
    if (inWin && sl.z > 0.03 && uSunDir.y > 0.0) {
      vec2 hp = wp + sl.xy / sl.z * rdv;
      float m = min(min(hp.x, winW - hp.x), winH - hp.y);
      revSh = 1.0 - smoothstep(-0.015, 0.015, m);
    }
  }
  bool crisp = pxw < fw * 0.45;
  float farN = smoothstep(0.05, 0.2, pxw / max(min(winW, winH), 0.3));
#ifdef BLD_LOD1
  // distant punched windows hand off to the facade's filtered window grid (see the facade shader)
  if (solidSp < 0.5 && pxw > 0.6) discard;
#endif
  if (crisp && barCov > 0.5) bar = 1.0;
  bool stormB = crisp && stormCov > 0.5 && (barCov <= 0.5 || edge < 0.036);
  if (stormB) bar = 1.0;
  float barMix = crisp ? 0.0 : barCov;

  // ---- tangent-space view ray ----
  vec3 d = vec3(dot(V, T), V.y, -dot(V, N));
  d.z = max(d.z, 0.02);
  bool office = kind > 0.5 && kind < 1.5;
  bool shop = kind > 1.5 && kind < 2.5;
  bool hall = kind > 2.5 && kind < 3.5;
  bool resto = kind > 3.5;
  // tower bases: some deep ground-floor bays are a cafe, pharmacy or shop rather than the lobby
  if (hall && vWin2.z > 8.0 && wh(vec2(seed, 91.0)) < 0.35) { hall = false; shop = true; }
  // rooms can span several cells horizontally
  float roomCells = office ? 2.0 + floor(rf * 4.0) : (shop || hall || resto ? 1.0 : (r3 < 0.35 ? 2.0 : 1.0));
  float roomIdx = floor(cid.x / roomCells);
  float RW = roomCells * cs.x;
  float rx = lp.x + (cid.x - roomIdx * roomCells) * cs.x;
  // a shop or lobby is far wider than one pane: the glass looks into a wide, deep room, so a
  // window seen at an angle shows floor, fittings and the far wall instead of a side wall up close
  if (shop || hall) {
    float RW2 = max(RW, hall ? 20.0 : 7.5);
    rx += (RW2 - RW) * (0.2 + 0.6 * wh(vec2(seed, 61.0)));
    RW = RW2;
  }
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
  bldShopFp = length(fwidth(H));

  // ---- lighting state ----
  float litP = fract(vWin2.y);
  float lr = office ? mix(r0, rf, 0.75) : r0;
  bool lit = lr < uNight * litP;
  // by day almost every room is dark behind the reflection; only a few keep a lamp on
  if (office && q4 < 0.08 && rf < 0.5) lit = true;
  // offices in masonry blocks keep whole floors lit through the working day: their ceiling lights
  // read through the glass from the street, floor by floor
  if (office && pattern < 7.5 && solidSp < 0.5 && rf > 0.72 && q4 < 0.9) lit = true;
  if (!office && !shop && r3 > 0.88) lit = true;
  if (shop || resto) lit = uNight > 0.02 || q4 < 0.85;
  if (hall) lit = true; // lobbies stay lit around the clock
  // shop type: storefronts pass it in vWin2.w (1 + type, curtains are unused on shop glass)
  float sv = vWin2.w > 0.99 ? floor(vWin2.w + 0.01) - 1.0 : floor(wh(vec2(seed, 17.0)) * 11.0);
  bldJewel = shop && sv == 4.0 && fract(vWin2.w + 0.01) > 0.4 ? 1.0 : 0.0;
  bldAntq = shop && sv == 4.0 && fract(vWin2.w + 0.01) > 0.15 && fract(vWin2.w + 0.01) < 0.4 ? 1.0 : 0.0;
  // lamp color per room: warm incandescent, neutral, or cool LED
  vec3 lampC = q2 < 0.45 ? vec3(1.0, 0.7, 0.42) : (q2 < 0.8 ? vec3(1.0, 0.85, 0.66) : vec3(0.9, 0.95, 1.0));
  if (office) lampC = q2 < 0.7 ? vec3(0.85, 0.93, 1.0) : vec3(1.0, 0.93, 0.82);
  if (shop) lampC = (sv > 3.5 && sv < 5.5) || sv > 9.5 ? vec3(0.95, 0.97, 1.0) : (sv == 1.0 || sv == 3.0 || sv == 8.0 ? vec3(1.0, 0.76, 0.5) : vec3(1.0, 0.88, 0.72));
  float lampI = lit ? (office ? 0.95 : (shop ? 1.1 : (resto ? 1.0 : (hall ? 1.0 : 0.9)))) * (0.7 + 0.45 * q3) : 0.0;
  if (shop) lampI *= mix(0.7, 1.35, uNight); // modest against daylight, a glowing room after dark
  if (shop && sv > 8.5 && sv < 9.5) lampI = 0.0; // empty unit, lights off
  if (shop && sv > 9.5) lampI = max(lampI, 0.6); // opticians keep the shop brightly lit
  if (bldJewel > 0.5) { lampI = max(lampI, 0.55); lampC = vec3(1.0, 0.9, 0.76); }
  if (bldAntq > 0.5) { lampI = max(lampI, 0.5); lampC = vec3(1.0, 0.76, 0.5); }
  vec3 lampP = vec3(RW * (0.35 + 0.3 * q3), RH - 0.15, D * 0.45);

  // ---- surfaces ----
  vec3 wallC = wallPalette(q0);
  if (office) wallC = vec3(0.78, 0.78, 0.76);
  // opticians are white boxes, galleries white or a painted feature wall; pharmacies and grocers a
  // duller grey-green behind the fixtures
  if (shop) wallC = bldJewel > 0.5 ? vec3(0.2, 0.12, 0.07) : bldAntq > 0.5 ? antiqueWall(sd) : sv == 4.0 ? galleryWall(sd) * 1.1 : sv == 10.0 ? vec3(0.82, 0.82, 0.8)  : sv == 5.0 || sv > 10.5 ? vec3(0.62, 0.65, 0.62) : sv == 3.0 ? bakeryWall(sd) : sv == 1.0 ? cafeWall(sd) : wallPalette(fract(seed * 0.37)) * 0.75 + 0.05;
  if (hall) wallC = q0 < 0.5 ? vec3(0.56, 0.5, 0.43) : vec3(0.36, 0.33, 0.3);
  vec3 col;
  float isCeil = 0.0;
  if (t == tz) {
    col = wallC;
    vec2 bw = H.xy;
    if (office) {
      if (bw.y < 1.15 && fract(bw.x / 2.4) < 0.9) col = vec3(0.42, 0.44, 0.47);
    } else if (shop) {
      col = shopWallC(bw, sv, wallC, sd);
      // shelving stands 28 cm out from the wall: a ray dropping onto a row of stock first meets the
      // top of the board above it, a rising one the underside of the board below (depth, not a mural)
      if (sv == 5.0 || sv == 6.0 || sv > 10.5) {
        float sy0 = sv == 6.0 ? 0.1 : (sv == 5.0 ? 0.0 : 0.12), sp = sv == 6.0 ? 0.36 : (sv == 5.0 ? 0.32 : 0.36);
        float sTop = sv == 5.0 ? 2.0 : 2.25;
        float uw = sv == 6.0 ? 0.95 : 1.2;
        float ui = floor(bw.x / uw + 0.37 + wh(sd + 3.3));
        float topY = 1.9 + 0.4 * wh(vec2(ui, 29.0) + sd);
        float k = floor((bw.y - sy0) / sp);
        float sl = d.y / d.z;
        float yb = sy0 + (k + (sl < 0.0 ? 1.0 : 0.0)) * sp + (sl < 0.0 ? 0.03 : 0.0);
        float dzB = abs(yb - bw.y) / max(abs(sl), 1e-4);
        bool unit = wh(vec2(ui, 23.0) + sd) >= (sv == 5.0 || sv > 10.5 ? 0.09 : 0.17);
        if (unit && dzB < 0.28 && yb > 0.15 && yb < min(topY, sTop)) {
          vec3 bc = sv == 6.0 ? vec3(0.4, 0.27, 0.15) : vec3(0.78, 0.79, 0.8);
          col = mix(sl < 0.0 ? bc : bc * 0.3, col, smoothstep(0.03, 0.08, bldShopFp));
        }
      }
    } else if (hall) {
      // lobby: stone wall, reception desk, a lit artwork panel
      if (bw.y < 1.1 && abs(bw.x - RW * 0.5) < min(RW * 0.35, 2.8)) col = bw.y > 1.04 ? vec3(0.7, 0.68, 0.64) : vec3(0.12, 0.1, 0.09);
      else if (bw.y > 1.5 && bw.y < 2.6 && abs(bw.x - RW * 0.5) < 0.7) col = wallPalette(fract(seed * 0.71)) * 0.8;
      else if (q1 < 0.55 && bw.y < 2.3 && abs(fract(bw.x / 1.8) - 0.5) < 0.3) {
        // elevator bank: brushed steel doors with a center seam
        float ex = abs(fract(bw.x / 1.8) - 0.5);
        col = ex > 0.28 || bw.y > 2.24 ? vec3(0.2) : vec3(0.58, 0.59, 0.6) * (ex < 0.006 ? 0.3 : 0.9 + 0.1 * wn(vec2(bw.x * 40.0, bw.y * 2.0)));
      } else col *= 0.85 + 0.15 * step(0.5, fract(bw.y / 0.6));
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
    // side walls carry the shop's merchandise too (what you mostly see through a window at an angle)
    if (shop) col = shopWallC(vec2(H.z + 3.0 * step(0.0, d.x), H.y), sv, wallC * 0.85, sd) * 0.9;
    // lobby side walls: large stone panels with dark joints and a bronze base band
    if (hall) col *= (fract(H.z / 1.5) < 0.02 || fract(H.y / 1.2) < 0.02 ? 0.45 : 0.9 + 0.2 * wh(floor(H.zy / vec2(1.5, 1.2)) + sd)) * (H.y < 0.15 ? 0.4 : 1.0);
  } else if (d.y < 0.0) {
    vec2 fl = H.xz;
    if (office) col = vec3(0.28, 0.29, 0.31);
    else if (hall || (shop && (sv == 5.0 || sv == 7.0))) col = vec3(0.52, 0.5, 0.47) * (0.85 + 0.3 * wh(floor(fl * 40.0))) * (fract(fl.x / 1.2) < 0.015 || fract(fl.y / 1.2) < 0.015 ? 0.6 : 1.0);
    else if (shop && bldAntq > 0.5) {
      // dark old boards under a worn oriental rug: a border, a field of small motifs, a central medallion
      col = vec3(0.26, 0.16, 0.09) * (0.75 + 0.4 * wh(vec2(floor(fl.x / 0.13), floor(fl.y / 1.4 + floor(fl.x / 0.13) * 0.37))));
      vec2 rq = vec2(fl.x - RW * 0.5, fl.y - D * 0.5);
      vec2 rh = vec2(min(RW * 0.36, 1.6), D * 0.28);
      if (abs(rq.x) < rh.x && abs(rq.y) < rh.y) {
        vec2 e = rh - abs(rq);
        float bd = min(e.x, e.y);
        vec3 rc = wh(sd + 37.0) < 0.6 ? vec3(0.34, 0.07, 0.06) : vec3(0.1, 0.12, 0.24);
        vec2 m = fract(rq / 0.22) - 0.5;
        col = bd < 0.18 ? (bd < 0.04 || abs(bd - 0.12) < 0.02 ? vec3(0.62, 0.5, 0.32) : vec3(0.12, 0.1, 0.16)) : rc * (0.85 + 0.3 * step(abs(m.x) + abs(m.y), 0.22));
        if (length(rq / rh) < 0.35) col = mix(vec3(0.6, 0.47, 0.28), rc * 0.6, step(0.25, length(rq / rh)));
        col = mix(col, rc * 0.9 + 0.03, smoothstep(0.03, 0.1, bldShopFp)) * 0.85;
      }
    }
    else if (shop) col = bldJewel > 0.5 ? vec3(0.14, 0.09, 0.1) : sv == 4.0 ? vec3(0.3, 0.29, 0.28) * (0.9 + 0.2 * wh(floor(fl * 0.8))) : sv == 9.0 ? vec3(0.46, 0.45, 0.42) : sv == 10.0 ? vec3(0.5, 0.36, 0.24) * (0.8 + 0.3 * wh(vec2(floor(fl.x / 0.12), floor(fl.y / 0.9 + floor(fl.x / 0.12) * 0.37)))) : vec3(0.36, 0.24, 0.14) * (0.75 + 0.4 * wh(vec2(floor(fl.x / 0.16), floor(fl.y / 1.1 + floor(fl.x / 0.16) * 0.37))));
    else {
      float plank = wh(vec2(floor(fl.x / 0.14), floor(fl.y / 1.2 + floor(fl.x / 0.14) * 0.37)));
      col = vec3(0.42, 0.27, 0.15) * (0.75 + 0.4 * plank);
      if (q1 < 0.5 && abs(fl.x - RW * 0.5) < RW * 0.3 && fl.y > D * 0.25 && fl.y < D * 0.8) col = wallPalette(fract(q2 * 5.7)) * 0.6;
    }
  } else {
    col = shop ? vec3(0.4, 0.39, 0.37) : vec3(0.6, 0.58, 0.55);
    isCeil = 1.0;
    // crown molding line where the ceiling meets the back wall
    if (H.z > D - 0.12) col *= 0.7;
    if (office && (fract(H.x / 1.2) < 0.08 || fract(H.z / 1.2) < 0.08)) col *= 0.8;
  }

  // contact occlusion where walls, floor and ceiling meet (what makes the room read as a box)
  {
    float ex = min(H.x, RW - H.x), ey = min(H.y, RH - H.y), ez = D - H.z;
    float m = t == tz ? min(ex, ey) : (t == tx ? min(ey, ez) : min(ex, ez));
    col *= mix(0.42, 1.0, smoothstep(0.0, 0.6, m));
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
        float u = Fp.x;
        bool hitF = false;
        vec3 fc = vec3(0.0);
        if (sv == 1.0) { // cafe tables and chairs
          float cx = fract(u / 1.1) - 0.5;
          if (Fp.y > 0.72 && Fp.y < 0.77 && abs(cx) < 0.32) { fc = vec3(0.6, 0.5, 0.4); hitF = true; }
          else if (Fp.y < 0.72 && abs(cx) < 0.03) { fc = vec3(0.1); hitF = true; }
          else if (Fp.y < 0.92 && abs(abs(cx) - 0.42) < 0.05 && (Fp.y > 0.45 || abs(abs(cx) - 0.42) < 0.015)) { fc = vec3(0.12, 0.08, 0.06); hitF = true; }
        } else if (sv == 4.0 && bldAntq > 0.5) { // dealer's floor: bureaus, chairs, a case clock, a lamp table
          float uu = u / 1.5 + q1, ui = floor(uu), ux = (fract(uu) - 0.5) * 1.5;
          float k = wh(vec2(ui, 51.0) + sd);
          vec3 wood = vec3(0.22, 0.12, 0.06) * (0.85 + 0.3 * wh(vec2(ui, 53.0) + sd));
          if (k < 0.35) { // bureau: drawers with brass pulls, on bracket feet
            if (abs(ux) < 0.5 && Fp.y < 1.05) {
              float dy = fract((Fp.y - 0.12) / 0.24);
              fc = Fp.y > 0.99 ? wood * 1.25 : (Fp.y > 0.12 && (dy < 0.07 || abs(ux) > 0.46)) ? wood * 0.55 : wood;
              if (Fp.y > 0.12 && Fp.y < 0.99 && dy > 0.4 && dy < 0.6 && abs(abs(ux) - 0.25) < 0.03) fc = vec3(0.7, 0.55, 0.25);
              hitF = Fp.y > 0.12 || abs(ux) > 0.4;
            }
          } else if (k < 0.62) { // a pair of upholstered chairs
            float cx = abs(ux) - 0.36;
            vec3 uph = wh(vec2(ui, 55.0) + sd) < 0.5 ? vec3(0.36, 0.08, 0.07) : vec3(0.14, 0.22, 0.13);
            if (abs(cx) < 0.23 && Fp.y > 0.4 && Fp.y < 0.5) { fc = uph; hitF = true; }
            else if (abs(cx) < 0.18 && Fp.y >= 0.5 && Fp.y < 0.98) { fc = Fp.y > 0.93 ? wood : uph * 0.85; hitF = true; }
            else if (Fp.y <= 0.4 && abs(abs(cx) - 0.19) < 0.025) { fc = wood; hitF = true; }
          } else if (k < 0.78) { // tall case clock: hood and dial, a glazed trunk with the pendulum
            if (abs(ux) < 0.24 && Fp.y < 2.05) {
              fc = Fp.y > 1.55 ? wood * 1.1 : wood;
              float dd = length(vec2(ux, Fp.y - 1.79));
              if (dd < 0.15) fc = dd > 0.135 ? vec3(0.6, 0.46, 0.22) : vec3(0.86, 0.8, 0.64) * (abs(fract(atan(ux, Fp.y - 1.79) / 0.5236) - 0.5) > 0.45 && dd > 0.11 ? 0.3 : 1.0);
              if (abs(ux) < 0.09 && Fp.y > 0.6 && Fp.y < 1.35) fc = length(vec2(ux, Fp.y - 0.75)) < 0.06 ? vec3(0.75, 0.6, 0.28) : vec3(0.05, 0.04, 0.03);
              hitF = true;
            }
          } else { // lamp table with a lit silk shade
            if (abs(ux) < 0.3 && Fp.y > 0.66 && Fp.y < 0.72) { fc = wood * 1.2; hitF = true; }
            else if (Fp.y <= 0.66 && abs(abs(ux) - 0.26) < 0.025) { fc = wood; hitF = true; }
            else if (abs(ux) < 0.035 && Fp.y >= 0.72 && Fp.y < 1.05) { fc = vec3(0.6, 0.47, 0.22); hitF = true; }
            else if (Fp.y >= 1.05 && Fp.y < 1.3 && abs(ux) < 0.18 - (Fp.y - 1.05) * 0.28) { fc = vec3(0.95, 0.78, 0.5) * (1.0 + 1.6 * lampI); hitF = true; }
          }
          if (hitF) fc = mix(fc, wood * 0.9, smoothstep(0.04, 0.1, bldShopFp));
        } else if (sv == 4.0 && bldJewel > 0.5) { // glass-topped display counters, lit inside
          float cx = fract(u / 2.6 + q1) - 0.5;
          if (abs(cx) < 0.4) {
            if (Fp.y < 0.72) { fc = vec3(0.17, 0.1, 0.06) * (abs(abs(cx) - 0.2) < 0.01 ? 0.5 : 1.0); hitF = true; }
            else if (Fp.y < 0.98) {
              float it = wh(vec2(floor(u / 0.09), 3.0) + sd);
              fc = Fp.y > 0.955 || abs(cx) > 0.385 ? vec3(0.75, 0.74, 0.7) : (Fp.y < 0.79 && it > 0.35 && fract(u / 0.09) < 0.55 ? (it < 0.7 ? vec3(0.9, 0.91, 0.94) : vec3(0.95, 0.75, 0.32)) : vec3(0.62, 0.55, 0.46));
              fc = mix(fc, vec3(0.7, 0.64, 0.55), smoothstep(0.02, 0.06, bldShopFp));
              hitF = true;
            }
          }
        } else if (sv == 4.0) { // gallery plinths
          float cx = fract(u / 2.2) - 0.5;
          bool on = wh(vec2(floor(u / 2.2), 5.0) + sd) < 0.6;
          if (on && abs(cx) < 0.12 && Fp.y < 1.0) { fc = vec3(0.9); hitF = true; }
          else if (on && abs(cx) < 0.09 && Fp.y < 1.35) { fc = vec3(0.25, 0.2, 0.18); hitF = true; }
        } else if (sv == 5.0 || sv == 6.0 || sv == 11.0) { // gondola shelving / book stacks
          float gi = floor(u / 1.6 + q1);
          if (Fp.y < (sv == 6.0 ? 1.3 : 1.5) && fract(u / 1.6 + q1) < 0.82) {
            float sh = fract(Fp.y / 0.3);
            fc = sh < 0.12 ? vec3(0.85) : wallPalette(wh(floor(vec2(u / (sv == 6.0 ? 0.045 : 0.08), Fp.y / 0.3)) + sd + 7.0 + gi)) * (0.65 - 0.25 * smoothstep(0.6, 1.0, sh)) + (sv == 6.0 ? 0.0 : 0.1);
            if (Fp.y > (sv == 6.0 ? 1.25 : 1.45)) fc = vec3(0.75);
            fc = mix(fc, vec3(0.42, 0.4, 0.38), smoothstep(0.02, 0.065, bldShopFp));
            hitF = true;
          }
        } else if (sv == 7.0) { // barber chairs
          float cx = fract(u / 1.3) - 0.5;
          if ((Fp.y > 0.42 && Fp.y < 0.62 && abs(cx) < 0.26) || (Fp.y > 0.62 && Fp.y < 1.18 && abs(cx) < 0.2) || (Fp.y < 0.42 && abs(cx) < 0.05)) { fc = Fp.y < 0.42 ? vec3(0.6) : vec3(0.32, 0.05, 0.04); hitF = true; }
        } else if (sv == 8.0) { // bar counter
          if (Fp.y < 1.08) { fc = Fp.y > 1.02 ? vec3(0.32, 0.2, 0.1) : vec3(0.1, 0.06, 0.04); hitF = true; }
        } else if (sv == 10.0) { // optician: white fitting tables
          if (Fp.y < 0.76 && (Fp.y > 0.72 || abs(fract(u / 1.4) - 0.5) > 0.44)) { fc = vec3(0.9, 0.9, 0.88); hitF = true; }
        } else if (sv == 9.0) { // empty unit: nothing but a stepladder
          float lx = abs(u - fx0 - 0.4);
          if (Fp.y < 1.6 && abs(lx - 0.22 * (1.0 - Fp.y / 1.6)) < 0.025) { fc = vec3(0.5, 0.5, 0.48); hitF = true; }
        } else if (sv == 2.0 || sv == 3.0) { // tiered stands / work counter
          if (Fp.y < 0.95) { fc = Fp.y > 0.88 ? vec3(0.55, 0.45, 0.35) : vec3(0.25, 0.18, 0.12); hitF = true; }
        } else if (Fp.y < 0.85) { // boutique: low table with folded stacks
          fc = Fp.y > 0.72 ? wallPalette(wh(floor(vec2(u / 0.3, 1.0)) + sd + 2.0)) * 0.7 : vec3(0.18, 0.13, 0.1);
          hitF = Fp.y > 0.68 || abs(fract(u / 1.2) - 0.5) > 0.42;
        }
        if (hitF) { col = fc; H = Fp; t = tf; }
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

  if (shop && sv != 9.0) {
    float tc = D * 0.8 * inv.z;
    if (tc < t) {
      vec3 Cp = P + d * tc;
      float cx0 = q2 < 0.5 ? RW * 0.08 : RW * 0.52, cx1 = cx0 + RW * 0.4;
      if (Cp.x > cx0 && Cp.x < cx1 && Cp.y < 1.25) {
        if (Cp.y < 0.96) { col = mix(vec3(0.16, 0.1, 0.06), wallC * 0.6, step(0.5, q3)) * (0.85 + 0.15 * step(0.5, fract(Cp.x / 0.6))); H = Cp; t = tc; }
        else if (Cp.y < 1.02) { col = (q1 < 0.5 ? vec3(0.42, 0.38, 0.33) : vec3(0.3, 0.2, 0.12)) * (Cp.y < 0.975 ? 0.6 : 1.0); H = Cp; t = tc; }
        else if (abs(Cp.x - cx0 - 0.5) < 0.18) { col = vec3(0.08); H = Cp; t = tc; if (lit) col += lampC * 0.15; }
      }
    }
  }
  // shop display window: mannequins / display stands just behind the glass
  if (shop) {
    float tz2 = 0.75 * inv.z;
    if (tz2 < t) {
      vec3 Q = P + d * tz2;
      bool hitD = false;
      vec3 dc = vec3(0.0);
      if (sv == 0.0) { // mannequins
        float slot = floor(Q.x / 1.15 + q1 * 3.0);
        float cx = fract(Q.x / 1.15 + q1 * 3.0) - 0.5;
        float on = step(wh(vec2(slot, 9.0) + sd), 0.65);
        float body = step(abs(cx), 0.07 + 0.06 * step(Q.y, 1.25)) * step(0.45, Q.y) * step(Q.y, 1.72);
        float head = step(length(vec2(cx * 1.15, Q.y - 1.84)), 0.085);
        float stand = step(abs(cx), 0.25) * step(Q.y, 0.42) * step(0.3, Q.y);
        if (on * (body + head + stand) > 0.5) { dc = stand > 0.5 ? vec3(0.2, 0.18, 0.16) : (head > 0.5 ? vec3(0.85, 0.8, 0.74) : wallPalette(wh(vec2(slot, 4.0) + sd)) * 0.85); hitD = true; }
      } else if (sv == 2.0) { // flower buckets
        float b = floor(Q.x / 0.42);
        float top = 0.62 + 0.4 * wh(vec2(b, 1.0) + sd);
        if (Q.y < 0.34 && abs(fract(Q.x / 0.42) - 0.5) < 0.36) { dc = vec3(0.35, 0.37, 0.38); hitD = true; }
        else if (Q.y < top + 0.12 && Q.y > 0.3) {
          // a bunch per bucket: stems below, a rounded head of blooms and leaves on top
          float cx = fract(Q.x / 0.42) - 0.5;
          float head = length(vec2(cx, (Q.y - top + 0.06) * 0.42 / 0.5));
          float n = wn(Q.xy * 28.0 + b * 3.3);
          if (head < 0.2 + 0.05 * (n - 0.5)) { dc = n > 0.45 ? bloomC(wh(vec2(b, 3.0) + sd)) * 0.85 : vec3(0.1, 0.22, 0.08); hitD = true; }
          else if (Q.y < top - 0.05 && abs(cx) < 0.12 && fract(Q.x / 0.035) < 0.4) { dc = vec3(0.16, 0.28, 0.1); hitD = true; }
        }
      } else if (sv == 3.0) { // bakery case: trays of rolls, croissants, tarts, iced cakes and loaves
        if (Q.y < 0.55) { dc = vec3(0.3, 0.2, 0.12); hitD = true; }
        else if (Q.y < 1.1) {
          float tr = floor((Q.y - 0.55) / 0.275), y = fract((Q.y - 0.55) / 0.275) * 0.275;
          // each tray holds one kind at its own pitch; pieces differ in size, place and bake, a few are sold
          float ti = floor(Q.x / 0.95 + 0.4 * tr);
          float kt = wh(vec2(ti, tr) + sd + 15.0);
          float pitch = kt < 0.25 ? 0.15 : kt < 0.45 ? 0.2 : kt < 0.65 ? 0.17 : kt < 0.82 ? 0.14 : 0.3;
          float px = Q.x / pitch + tr * 0.37, pi = floor(px);
          float pr = wh(vec2(pi, tr) + sd + 19.0);
          float s2 = 0.78 + 0.34 * fract(pr * 7.3);
          float cx = (fract(px) - 0.5 + (fract(pr * 13.1) - 0.5) * 0.16) * pitch;
          float hw = pitch * 0.42 * s2, hh = (kt < 0.25 ? 0.06 : kt < 0.45 ? 0.045 : kt < 0.65 ? 0.03 : kt < 0.82 ? 0.075 : 0.085) * s2;
          float yy = y - 0.018;
          float r = length(vec2(cx / hw, yy / hh));
          if (y < 0.018) { dc = vec3(0.72, 0.73, 0.72); hitD = true; } // tray on its glass shelf
          else if (pr > 0.13 && r < 1.0 && yy > 0.0) {
            float top = smoothstep(1.0, 0.2, r);
            vec3 c = mix(vec3(0.74, 0.5, 0.22), vec3(0.46, 0.25, 0.09), fract(pr * 3.1));
            if (kt >= 0.25 && kt < 0.45) c *= 0.82 + 0.3 * step(0.5, fract(cx / hw * 2.2 + 0.25)); // croissant ridges
            else if (kt >= 0.45 && kt < 0.65 && yy > hh * 0.45) c = fract(pr * 5.7) < 0.4 ? vec3(0.5, 0.06, 0.1) : fract(pr * 5.7) < 0.7 ? vec3(0.86, 0.72, 0.2) : vec3(0.22, 0.12, 0.06); // tart fillings
            else if (kt >= 0.65 && kt < 0.82 && yy > hh * 0.5) c = fract(pr * 4.3) < 0.35 ? vec3(0.9, 0.86, 0.8) : fract(pr * 4.3) < 0.65 ? vec3(0.86, 0.6, 0.66) : vec3(0.32, 0.18, 0.1); // icing
            else if (kt >= 0.82) c *= 0.85 + 0.25 * step(0.3, fract(cx / hw * 1.6)); // scored loaves
            dc = c * (0.72 + 0.45 * top);
            hitD = true;
          }
        }
      } else if (sv == 6.0) { // book table
        float cx = fract(Q.x / 1.6) - 0.5;
        if (abs(cx) < 0.36 && Q.y < 0.95) {
          dc = Q.y < 0.76 ? vec3(0.22, 0.14, 0.08) : wallPalette(wh(floor(vec2(Q.x / 0.18, Q.y / 0.05)) + sd)) * 0.75;
          hitD = Q.y > 0.7 || abs(abs(cx) - 0.33) < 0.03;
        }
      } else if (sv == 11.0) { // produce stand: crates of fruit tipped toward the window
        float ci = floor(Q.x / 0.55 + q2), cx = fract(Q.x / 0.55 + q2);
        float ft = wh(vec2(ci, 13.0) + sd);
        if (Q.y < 0.62) { dc = vec3(0.42, 0.3, 0.18) * (fract(Q.y / 0.13) < 0.16 ? 0.55 : 1.0) * (cx < 0.03 || cx > 0.97 ? 0.6 : 1.0); hitD = true; }
        else if (Q.y < 0.9 - 0.05 * ft && cx > 0.03 && cx < 0.97) {
          vec2 fq = vec2(Q.x / 0.085, (Q.y - 0.62) / 0.075);
          vec2 fc2 = fract(fq + vec2(0.5 * mod(floor(fq.y), 2.0), 0.0)) - 0.5;
          float fr = length(fc2);
          vec3 fruit = ft < 0.22 ? vec3(0.62, 0.08, 0.06) : ft < 0.42 ? vec3(0.85, 0.42, 0.05) : ft < 0.58 ? vec3(0.85, 0.75, 0.15) : ft < 0.78 ? vec3(0.3, 0.55, 0.12) : vec3(0.32, 0.1, 0.22);
          dc = fruit * mix(fr < 0.46 ? 0.75 + 0.6 * (0.46 - fr) : 0.3, 0.62, smoothstep(0.035, 0.1, bldShopFp));
          hitD = true;
        }
      } else if (sv == 4.0 && bldAntq > 0.5) { // antiques window: a tilt-top table with silver candlesticks and a mantel clock
        float ei = floor(Q.x / 1.3 + q2), ex = (fract(Q.x / 1.3 + q2) - 0.5) * 1.3;
        if (wh(vec2(ei, 61.0) + sd) < 0.75) {
          vec3 wd = vec3(0.24, 0.13, 0.06);
          vec3 silver = vec3(0.82, 0.83, 0.85);
          float sx = abs(abs(ex) - 0.2);
          if (Q.y > 0.7 && Q.y < 0.75 && abs(ex) < 0.34) { dc = wd * 1.2; hitD = true; }
          else if (Q.y <= 0.7 && (abs(ex) < 0.035 || (Q.y < 0.07 && abs(ex) < 0.22))) { dc = wd; hitD = true; }
          else if (Q.y >= 0.75 && Q.y < 0.78 && sx < 0.045) { dc = silver; hitD = true; }
          else if (Q.y >= 0.78 && Q.y < 1.05 && sx < 0.014 + 0.01 * step(Q.y, 0.84)) { dc = silver * (0.8 + 0.3 * step(0.5, fract(Q.y / 0.06))); hitD = true; }
          else if (Q.y >= 1.05 && Q.y < 1.17 && sx < 0.011) { dc = vec3(0.9, 0.86, 0.74); hitD = true; }
          else if (Q.y >= 0.75 && Q.y < 1.0 + 0.04 * (1.0 - abs(ex) / 0.12) && abs(ex) < 0.12) {
            float dd = length(vec2(ex, Q.y - 0.88));
            dc = dd < 0.06 ? (dd > 0.052 ? vec3(0.65, 0.5, 0.24) : vec3(0.88, 0.84, 0.72)) : wd * 0.9;
            hitD = true;
          }
        }
      } else if (sv == 4.0 && bldJewel > 0.5) { // jeweler window: velvet risers and busts with pieces on them
        float ei = floor(Q.x / 0.72 + q2), ex = (fract(Q.x / 0.72 + q2) - 0.5) * 0.72;
        float kind2 = wh(vec2(ei, 31.0) + sd);
        vec3 vel = wh(sd + 33.0) < 0.5 ? vec3(0.05, 0.05, 0.12) : vec3(0.16, 0.04, 0.06);
        if (Q.y < 0.92 && Q.y > 0.84 && abs(ex) < 0.34) { dc = vel * 1.4; hitD = true; } // velvet-lined shelf
        else if (kind2 < 0.5) {
          // a neck bust with a chain
          float by = Q.y - 0.92;
          float wB = by < 0.16 ? 0.11 - by * 0.2 : by < 0.34 ? 0.045 : 0.0;
          if (by > 0.0 && abs(ex) < wB) { dc = vel; hitD = true; if (abs(length(vec2(ex, by - 0.2) * vec2(1.0, 1.6)) - 0.075) < 0.008) dc = kind2 < 0.25 ? vec3(0.95, 0.78, 0.36) : vec3(0.88, 0.9, 0.94); }
        } else {
          // stepped risers with rings and cuffs
          float tier = Q.y < 1.02 ? 0.3 : Q.y < 1.14 ? 0.2 : 0.0;
          if (Q.y > 0.92 && abs(ex) < tier) {
            dc = vel * (0.9 + 0.2 * step(1.02, Q.y));
            float rx = fract(ex / 0.07 + 0.5);
            if ((abs(Q.y - 1.035) < 0.012 || abs(Q.y - 1.155) < 0.012) && rx < 0.5) dc = wh(vec2(floor(ex / 0.07), ei) + sd) < 0.5 ? vec3(0.95, 0.8, 0.4) : vec3(0.9, 0.92, 0.96);
            hitD = true;
          }
        }
      } else if (sv == 4.0) { // gallery window: a canvas on a floor easel facing the street
        float ei = floor(Q.x / 2.3 + q2), ex = (fract(Q.x / 2.3 + q2) - 0.5) * 2.3;
        if (wh(vec2(ei, 21.0) + sd) < 0.75) {
          float cw = 0.34 + 0.14 * wh(vec2(ei, 22.0) + sd), ch = 0.3 + 0.16 * wh(vec2(ei, 24.0) + sd), cy = 1.08 + ch;
          vec2 u = vec2(ex / cw, (Q.y - cy) / ch);
          if (abs(u.x) < 1.0 && abs(u.y) < 1.0) {
            vec3 c1 = wallPalette(wh(vec2(ei, 25.0) + sd)), c2 = wallPalette(wh(vec2(ei, 26.0) + sd));
            float n = wn(u * vec2(4.0, 3.0) + ei * 2.7);
            bool frm = abs(u.x) > 1.0 - 0.05 / cw || abs(u.y) > 1.0 - 0.05 / ch;
            dc = frm ? vec3(0.06) : mix(c1, c2 * 0.7, smoothstep(0.35, 0.65, u.y * 0.5 + 0.5 + 0.25 * (n - 0.5))) * (0.8 + 0.35 * n);
            hitD = true;
          } else if (abs(ex) < 0.025 && Q.y < cy + ch + 0.22) { dc = vec3(0.3, 0.2, 0.12); hitD = true; } // mast
          else if (Q.y > 1.0 && Q.y < 1.08 && abs(ex) < cw * 0.9) { dc = vec3(0.3, 0.2, 0.12); hitD = true; } // ledge
          else if (Q.y < 1.08 && abs(abs(ex) - (1.08 - Q.y) * 0.3) < 0.022) { dc = vec3(0.26, 0.18, 0.1); hitD = true; } // splayed legs
        }
      } else if (sv == 1.0) { // pastry counter end with a cake stand
        float cx = fract(Q.x / 2.4) - 0.5;
        if (abs(cx) < 0.12 && Q.y > 0.95 && Q.y < 1.2) { dc = vec3(0.85, 0.7, 0.55); hitD = true; }
        else if (abs(cx) < 0.25 && Q.y < 0.95) { dc = vec3(0.25, 0.16, 0.1); hitD = true; }
      }
      if (hitD) { col = dc; H = Q; t = tz2; }
    }
  }
  // light: daylight falling off with depth + lamps
  float depthF = clamp(H.z / D, 0.0, 1.0);
  vec3 dayL = vec3(1.0, 0.97, 0.93) * uDayLight * (shop ? 0.32 : (office ? 0.3 : 0.46)) * (1.0 - 0.66 * depthF);
  vec3 dl = lampP - H;
  float dist2 = dot(dl, dl);
  vec3 lampL = lampC * lampI * (0.2 + 1.1 / (1.0 + 0.35 * dist2));
  // (by day a lit office is still dim beside the sunlit street: the fixtures show, the room stays low)
  if (office && lit) lampL = lampC * lampI * 0.85 * mix(0.45, 1.0, smoothstep(0.1, 0.5, uNight));
  if (shop && lit) {
    // rows of downlights: each throws a pool on the floor and a scallop of light down the walls
    vec2 fxz = (floor(H.xz / 1.2) + 0.5) * 1.2;
    fxz.y = min(fxz.y, D - 0.5);
    vec3 fl = vec3(fxz.x, RH, fxz.y) - H;
    // the downlights are aimed down: pools on the floor and scallops down the walls, with the tops of
    // the walls and the ceiling left in shade (an evenly lit box read as a flat pale panel behind glass)
    float cone = smoothstep(0.35, 0.85, fl.y / max(length(fl), 1e-3));
    // (after dark the whole room glows from the street: more fill, so the walls and stock read too)
    lampL = lampC * lampI * (0.2 + 0.35 * uNight + 1.25 * cone / (1.0 + 0.9 * dot(fl, fl)));
  }
  vec3 room = col * (dayL * (isCeil > 0.5 ? 0.55 : 1.0) + lampL + vec3(0.004, 0.005, 0.008));
  // ceiling fixtures
  if (lit && isCeil > 0.5) {
    if (office) {
      if (fract(H.x / 2.4) < 0.25 && fract(H.z / 1.8) < 0.35) room += lampC * 2.6;
    } else if (shop) {
      // downlight discs, coverage-filtered (they average out to a soft glow far away)
      float dd = length(fract(H.xz / 1.2) - 0.5) * 1.2;
      float cov = clamp((0.12 - dd) / max(bldShopFp, 1e-4) + 0.5, 0.0, 1.0);
      room += lampC * 5.0 * mix(cov, 0.031, smoothstep(0.05, 0.18, bldShopFp));
    } else if (hall) {
      float lx = abs(fract(H.x / 1.5) * 1.5 - 0.075);
      float cov = clamp((0.075 - lx) / max(bldShopFp, 1e-4) + 0.5, 0.0, 1.0);
      room += lampC * 2.5 * mix(cov, 0.1, smoothstep(0.04, 0.15, bldShopFp));
    } else if (length(H.xz - lampP.xz) < 0.22) room += lampC * 5.0;
  }
  // TV flicker in some dark rooms at night
  if (!lit && uNight > 0.5 && q4 < 0.08) room += col * vec3(0.25, 0.35, 0.7) * (0.6 + 0.4 * sin(uTime * 9.0 + seed)) * 0.5;

  // ---- curtains / blinds ----
  float cover = 0.0;
  vec3 curC = curtainPalette(r1);
  // residential: drapes, roller shades, blinds, sheers, cafe curtains and drawn drapes, each at its
  // own height; most windows on a street show some fabric, as they do
  float ctype = r2 < vWin2.w * (office ? 0.7 : 0.9) ? floor(r3 * 6.0) + 1.0 : 0.0;
  // some floors share one tenant's window shades or blinds, each pulled to its own height
  if (!office && rf < 0.14 && r2 < 0.85) ctype = rf < 0.07 ? 2.0 : 3.0;
  // office blinds go floor by floor (one tenant each), pulled to many heights
  if (office) ctype = r2 < 0.2 + 0.45 * rf ? 3.0 : 0.0;
  if (shop || hall || resto) ctype = 0.0;
  float fold = sin(wuv.x * 70.0 + r0 * 6.0);
  float fa = clamp(fwidth(wuv.x * 70.0) * 0.6, 0.0, 1.0);
  float foldS = 0.5 + 0.5 * mix(fold, 0.0, fa);
  if (ctype > 0.5 && ctype < 1.5) {
    float cw = 0.1 + 0.22 * r0;
    float dx = min(wuv.x, 1.0 - wuv.x);
    // tied-back drapes: the panel narrows to its tie at mid-height
    cw *= 1.0 - 0.45 * smoothstep(0.55, 0.35, abs(wuv.y - 0.45)) * step(0.5, fract(r0 * 7.0));
    if (dx < cw) cover = 0.92 - 0.25 * foldS;
  } else if (ctype > 1.5 && ctype < 2.5) {
    // (never pulled the whole way: a pale shade filling the sash read as a blank, blown-out pane)
    float sdrop = 0.15 + 0.55 * r0;
    // linen lets some light through: brighter toward its hem, where it hangs clear of the head
    if (wuv.y > 1.0 - sdrop) cover = 0.9 + 0.06 * smoothstep(1.0 - sdrop, 1.0, wuv.y);
    // the shade's bottom rail and pull
    if (abs(wuv.y - (1.0 - sdrop)) < 0.012) cover = 1.0;
    curC = r1 < 0.3 ? vec3(0.8, 0.74, 0.6) : r1 < 0.45 ? vec3(0.66, 0.64, 0.58) : r1 < 0.6 ? vec3(0.3, 0.32, 0.25) : curC;
  } else if (ctype > 4.5 && ctype < 5.5) {
    // cafe curtains across the lower sash
    if (wuv.y < 0.42 + 0.08 * r0) cover = 0.9 - 0.2 * foldS;
  } else if (ctype > 5.5) {
    // drapes drawn closed, a narrow gap of room light between them
    float gap = abs(wuv.x - 0.5 - 0.1 * (r0 - 0.5));
    if (gap > 0.03 + 0.1 * r0) cover = 0.95 - 0.22 * foldS;
  } else if (ctype > 2.5 && ctype < 3.5) {
    float sy = wp.y / 0.03;
    float sa = clamp(fwidth(sy) * 1.5, 0.0, 1.0);
    if (wuv.y > 1.0 - (0.3 + (office ? 0.7 : 0.55) * r0)) cover = mix(fract(sy) < 0.75 ? 0.9 : 0.25, 0.74, sa);
    curC = office ? vec3(0.75, 0.75, 0.73) : r1 < 0.4 ? vec3(0.58, 0.45, 0.3) : vec3(0.8, 0.78, 0.72);
  } else if (ctype > 3.5) {
    cover = 0.38;
    curC = vec3(0.8, 0.79, 0.75);
  }
  curC = mix(vec3(dot(curC, vec3(0.33))), curC, 0.7); // muted fabrics
  // fabric behind sunlit glass is lit through the window itself (and glows from a lamp behind it)
  // (a drawn shade or blind is lit mostly from the room side and sits in the reveal's shadow: kept
  // well under a sunlit wall, or it reads as a blown-out white pane)
  vec3 curL = curC * (vec3(1.0, 0.97, 0.92) * uDayLight * (0.5 + 0.2 * r0) * (ctype > 1.5 && ctype < 3.5 && !office ? 0.62 : 1.0) + lampC * lampI * 0.55 + 0.006);
  // far windows (a few pixels wide) settle to their room's average tone by day (wall and floor in
  // daylight, plus the lamp if one is on) so interiors never read as colored noise; curtains and
  // blinds stay, so the grid keeps its window-to-window variety
  vec3 farTone = (mix(wallC, vec3(0.36, 0.25, 0.16), 0.35) * vec3(1.0, 0.97, 0.93) * uDayLight * (office ? 0.09 : 0.13) + lampC * lampI * 0.28) * (0.6 + 0.8 * r0) + 0.004;
  if (!(lit && uNight > 0.3)) room = mix(room, farTone, farN);
  vec3 interior = mix(room, curL, cover);
  // potted plants on some residential sills, standing just behind the glass
  if (!office && !shop && !hall && !resto && wh(cid + sd + 41.3) < 0.16 && winW > 0.6) {
    float px = winW * (0.25 + 0.5 * wh(cid + sd + 43.9));
    float ps = 0.8 + 0.5 * wh(cid + sd + 47.1);
    vec2 q = (wp - vec2(px, 0.0)) / ps;
    float pa = max(fwidth(q.x), 1e-4);
    float pot = (1.0 - smoothstep(0.08 - pa, 0.08 + pa, abs(q.x) + q.y * 0.15)) * step(q.y, 0.16) * step(0.0, q.y);
    float lv = 0.035 * sin(atan(q.y - 0.27, q.x) * 9.0 + seed);
    float d = min(length(q - vec2(0.0, 0.3)) - 0.13 - lv, min(length(q - vec2(-0.11, 0.23)) - 0.08, length(q - vec2(0.1, 0.25)) - 0.09));
    float leaf = 1.0 - smoothstep(-pa, pa, d);
    vec3 plL = vec3(1.0, 0.97, 0.92) * uDayLight * 0.22 + lampC * lampI * 0.3 + 0.004;
    interior = mix(interior, vec3(0.42, 0.2, 0.12) * plL, pot);
    interior = mix(interior, mix(vec3(0.08, 0.15, 0.06), vec3(0.18, 0.26, 0.1), wh(floor(q * 30.0) + sd)) * plL, leaf * (1.0 - pot));
  }
  interior /= 1.0 + 0.35 * max(interior.r, max(interior.g, interior.b)); // keep lit rooms from clipping to white
  // a shop seen from the bright street by day is a dim room behind the reflections
  // (lit lobbies too: a room lit at a few hundred lux reads dark against a sunlit street)
  // (shops keep their display lighting up all day, so their rooms read clearly through the glass)
  if (shop || hall) interior *= mix(shop ? 0.5 : 0.44, 1.0, smoothstep(0.1, 0.5, uNight));

  // ---- glass reflection ----
  // per-pane normal jitter (old crown glass is wavy, curtain-wall panels are slightly out of plane)
  float paneId = office ? 0.0 : step(0.5, wuv.y);
  float j1 = wh(cid + sd + paneId * 13.1 + 21.7), j2 = wh(cid + sd + paneId * 7.3 + 33.1);
  // (shop and lobby plate glass is flat: a jittered or wavy normal there swept the reflected street
  // into swirls at grazing angles). Old sashes also sit a little out of plumb window to window, so
  // some catch the sky and others the darker wall across the street.
  float cosV = clamp(-dot(V, N), 0.0, 1.0);
  float jitter = (office ? 0.03 : (shop || hall || resto) ? 0.0 : 0.05) * (1.0 - farN);
  float tiltW = (shop || hall || resto || office) ? 0.0 : (wh(cid + sd + 71.9) - 0.5) * 0.07 * (1.0 - 0.6 * farN);
  vec3 Np = normalize(N + T * (j1 - 0.5) * jitter + vec3(0.0, (j2 - 0.5) * jitter + tiltW, 0.0));
  if (!office && !shop && !hall && !resto) Np = normalize(Np + T * sin(wp.y * 7.0 + j1 * 6.283) * 0.0025 * smoothstep(0.35, 0.7, cosV) * (1.0 - farN));
  vec3 R = reflect(V, Np);
  float hl = length(R.xz) + 1e-4;
  float tanUp = R.y / hl;
  vec3 envC = mix(uSkyHorizon, uSkyZenith, smoothstep(0.02, 0.7, R.y));
#if defined( USE_ENVMAP ) && defined( ENVMAP_TYPE_PMREM )
  envC = textureLod(envMap, envMapRotation * R, roughnessToMip(office ? 0.02 : 0.05)).rgb * envMapIntensity;
#endif
  vec3 refl = envC;
  vec3 gC = uGroundRefl;
  // the street canyon: the reflected ray is traced to an opposite street wall one street width away,
  // so the buildings, windows and shopfronts across the street appear in the glass with the right
  // perspective (strongly compressed along a grazing ray)
  {
    vec2 Nh = normalize(N.xz + vec2(1e-5));
    vec2 Rh = R.xz / hl;
    vec2 Th = vec2(Nh.y, -Nh.x);
    float Dw = 15.0 / max(dot(Rh, Nh), 0.08);
    // a ray falling to the street meets the sidewalk in front of this wall, the curb, the asphalt
    // with its lane line, then the far sidewalk: the glass mirrors bands of pale paving and dark road
    // rather than one flat grey
    if (tanUp < -0.002) {
      float perp = vWPos.y / -tanUp * max(dot(Rh, Nh), 0.08);
      float aG = max(fwidth(perp), 0.02);
      float walk = max(1.0 - smoothstep(3.7 - aG, 3.9 + aG, perp), smoothstep(11.2 - aG, 11.4 + aG, perp));
      float curb = max(1.0 - smoothstep(0.0, 0.12 + aG, abs(perp - 3.8)), 1.0 - smoothstep(0.0, 0.12 + aG, abs(perp - 11.3)));
      float lane = (1.0 - smoothstep(0.0, 0.07 + aG, abs(perp - 7.55))) * (1.0 - smoothstep(0.5, 2.0, aG));
      float gLt = 0.1 + 0.62 * uDayLight;
      gC = mix(vec3(0.085, 0.087, 0.092), vec3(0.3, 0.27, 0.24), walk) * gLt;
      gC = mix(gC, vec3(0.42, 0.41, 0.39) * gLt, curb * 0.55 + lane * 0.5);
      gC = mix(gC, uGroundRefl, smoothstep(30.0, 90.0, perp));
    }
    float along = dot(vWPos.xz + Rh * Dw, Th);
    float hgt = vWPos.y + tanUp * Dw;
    // downtown the far side is a row of separate towers with lower buildings and sky between them
    bool towerD = vWin2.x > 40.0;
    float colId = floor(along / (towerD ? 26.0 : 9.0));
    float ch = wh(vec2(colId, 3.1));
    // a grazing ray sweeps many metres of the far wall per pixel along the street, but hardly any up
    // it: past the point where the buildings and window columns blur together, they resolve to their
    // average while the floors keep reading as bands of dark window rows (as a street seen at a glance)
    float awA = fwidth(along), awH = fwidth(hgt);
    float bBlur = smoothstep(2.0, 8.0, awA), cBlur = smoothstep(0.5, 2.0, awA);
    float Hop = max(vWin2.x, 6.0) * mix(0.55 + 0.9 * ch, 1.0, bBlur);
    if (towerD) Hop = mix(ch < 0.32 ? 16.0 + 30.0 * ch : vWin2.x * (0.3 + 1.2 * ch), vWin2.x * 0.7, bBlur);
    float wk = (1.0 - farN) * (1.0 - smoothstep(0.5, 1.6, awH)) * (1.0 - 0.45 * cBlur);
    if (hgt < Hop) {
      vec3 fac = ch < 0.4 ? vec3(0.3, 0.16, 0.11) : (ch < 0.72 ? vec3(0.52, 0.47, 0.41) : vec3(0.22, 0.27, 0.32));
      // reflected towers: pale stone, or glass that itself mirrors the sky
      if (towerD && ch >= 0.32) fac = ch < 0.6 ? vec3(0.58, 0.56, 0.52) : mix(uSkyHorizon * 0.55, vec3(0.2, 0.25, 0.3), 0.4);
      // (shop glass at street level mirrors the far side's shaded ground floors: darker, so the lit
      // shop behind the pane reads through it instead of a pale sheet)
      fac = mix(fac, shop ? vec3(0.22, 0.19, 0.17) : vec3(0.35, 0.29, 0.26), bBlur);
      vec3 facN = mix(vec3(dot(fac, vec3(0.333))), fac, 0.45);
      vec2 fu = vec2(along / (2.2 + 0.8 * ch), hgt / 3.4);
      // (soft-edged: the far wall is seen through wavy float glass and out of focus behind the shop,
      // so its windows never print as hard grey squares)
      float eS = shop ? 0.07 : 0.03;
      float wRow = smoothstep(0.35 - eS, 0.35 + eS, fract(fu.y)) * (1.0 - smoothstep(1.0 - eS, 1.0, fract(fu.y)));
      float wpat = mix(smoothstep(0.45 - eS, 0.45 + eS, fract(fu.x)) * (1.0 - smoothstep(1.0 - eS, 1.0, fract(fu.x))), 0.55, cBlur) * wRow;
      float wpk = (shop ? 0.36 : 0.55) * wk;
      // each reflected window has its own depth of tone (sky in some, a dark room in others) and a
      // center mullion, so the far wall in the glass never reads as a grid of identical grey blocks
      float wTone = 0.22 + 0.4 * wh(floor(fu) + colId * 3.1 + 7.0) + 0.25 * smoothstep(0.7, 1.0, fract(fu.y));
      float mul = 1.0 - (1.0 - smoothstep(0.0, 0.03 + fwidth(fu.x), abs(fract(fu.x) - 0.725))) * (1.0 - cBlur);
      vec3 b = facN * (0.12 + 0.75 * uDayLight) * mix(1.0, mix(0.4, wTone, 1.0 - cBlur), wpat * wpk * mul);
      b += wpat * wpk * uNight * vec3(1.0, 0.7, 0.4) * 0.6 * mix(step(0.62, wh(floor(fu) + colId)), 0.38, cBlur);
      if (hgt < 4.2) {
        // ground floor across the street: dark shop glass, signboards and the odd awning
        // (sunlit piers between the shop windows, painted signboards, and the shop glass itself,
        // which reflects the sky and the street behind the viewer)
        float sfu = along / 4.5 + 0.5 * ch;
        float sk = wh(vec2(floor(sfu), 5.3));
        bool pier = abs(fract(sfu) - 0.5) > 0.4;
        // (real shop glass over there mirrors this sunlit side of the street back: a mid grey with
        // the sky in its upper part, never a black slab)
        vec3 sGlass = vec3(0.1, 0.104, 0.11) + uSkyHorizon * 0.26 * smoothstep(0.4, 2.8, hgt) + 0.07 * uDayLight;
        vec3 sf = hgt > 3.2 ? wallPalette(sk) * 0.45 : pier ? facN * (0.12 + 0.75 * uDayLight) : (sk < 0.3 ? wallPalette(fract(sk * 7.0)) * 0.3 : sGlass);
        sf = mix(sf, hgt > 3.2 ? vec3(0.2, 0.17, 0.15) : mix(vec3(0.1, 0.095, 0.095) + 0.06 * uDayLight, facN * 0.6, 0.2), cBlur);
        b = mix(b, sf * (0.35 + 0.65 * uDayLight), 0.85 * (1.0 - farN) * (1.0 - smoothstep(0.5, 1.6, awH)));
      }
      refl = mix(envC, b, smoothstep(Hop + awH, Hop - 1.5 - awH, hgt) * 0.9);
    }
    // the street and sidewalk below
    refl = mix(refl, gC, smoothstep(0.3, -0.4, hgt));
  }
  if (R.y < 0.0) refl = mix(refl, gC, smoothstep(0.0, -0.25, R.y));
  // the near curb: street trees stand between the glass and the street a few metres out, nearer than
  // the far wall, so they cover it in the reflection (dark trunks and canopy against the sky). The
  // slots are hashed in world space along the street, so neighboring windows agree; once a trunk
  // spans only a few pixels of the reflection it resolves to its average coverage
  if (!office) {
    vec2 Nh = normalize(N.xz + vec2(1e-5));
    vec2 Rh = R.xz / hl;
    vec2 Th = vec2(Nh.y, -Nh.x);
    float cosR = max(dot(Rh, Nh), 0.08);
    float nearK = (1.0 - farN) * (solidSp > 0.5 ? 0.0 : 1.0);
    // downtown canyons have few street trees
    float treeP = vWin2.x > 40.0 ? 0.0 : 0.66;
    // the far curb's row first, then the near one in front of it
    for (int li = 0; li < 2; li++) {
    float Dt = (li == 0 ? 11.4 : 3.8) / cosR;
    float hT = vWPos.y + tanUp * Dt;
    // cars parked along the curb (the far one first): painted bodies, dark glass, tires in shadow.
    // They are what makes a shop window read as a mirror of the street from the sidewalk
    float dC = Dt + (li == 0 ? -1.0 : 1.0) / cosR;
    float hC = vWPos.y + tanUp * dC;
    if (nearK > 0.0 && hC > 0.0 && hC < 1.5) {
      float aC = dot(vWPos.xz + Rh * dC, Th);
      float cu = aC / 5.8 + float(li) * 0.61, ci = floor(cu);
      float cr = wh(vec2(ci, 71.0 + float(li) * 3.0));
      if (cr < 0.7) {
        float cx = (fract(cu) - 0.5) * 5.8;
        float halfL = 2.05 + 0.4 * fract(cr * 5.3);
        float awC = max(fwidth(aC), 1e-3), ahC = max(fwidth(hC), 1e-3);
        float inL = 1.0 - smoothstep(halfL - awC, halfL + awC, abs(cx));
        float cab = halfL * (0.5 - 0.22 * clamp((hC - 0.95) / 0.5, 0.0, 1.0));
        float cabin = (1.0 - smoothstep(cab - awC, cab + awC, abs(cx + 0.15 * halfL * (fract(cr * 9.1) - 0.5)))) * smoothstep(0.93 - ahC, 0.95 + ahC, hC) * (1.0 - smoothstep(1.42 - ahC, 1.44 + ahC, hC));
        float body = smoothstep(0.24 - ahC, 0.26 + ahC, hC) * (1.0 - smoothstep(0.94 - ahC, 0.96 + ahC, hC));
        float wx = abs(abs(cx) - halfL * 0.68);
        float wheel = (1.0 - smoothstep(0.3 - awC, 0.3 + awC, length(vec2(wx, hC - 0.3)))) + (1.0 - smoothstep(0.24 - ahC, 0.26 + ahC, hC)) * 0.6;
        float pk = fract(cr * 13.7);
        vec3 paint = pk < 0.22 ? vec3(0.62, 0.62, 0.6) : pk < 0.4 ? vec3(0.42, 0.43, 0.45) : pk < 0.55 ? vec3(0.05, 0.05, 0.055) : pk < 0.68 ? vec3(0.07, 0.1, 0.2) : pk < 0.8 ? vec3(0.38, 0.06, 0.05) : pk < 0.9 ? vec3(0.45, 0.4, 0.3) : vec3(0.13, 0.2, 0.15);
        vec3 carC = paint * (0.2 + 0.7 * uDayLight) * (0.8 + 0.35 * smoothstep(0.6, 0.92, hC));
        vec3 glassC = mix(vec3(0.02, 0.022, 0.025), uSkyHorizon * 0.35, 0.35) * (0.4 + 0.6 * uDayLight);
        vec3 cc = cabin > 0.5 ? glassC : (wheel > 0.5 ? vec3(0.015) : carC);
        float cov = inL * min(1.0, max(max(body, cabin), wheel));
        // once a car is a few pixels long it averages to a dull band
        float farC = smoothstep(0.4, 1.5, awC);
        refl = mix(refl, mix(cc, paint * 0.25 * (0.2 + 0.7 * uDayLight), farC), cov * nearK * mix(1.0, 0.55, farC));
      }
    }
    if (nearK > 0.0 && hT > 0.0 && hT < 11.5) {
      float aT = dot(vWPos.xz + Rh * Dt, Th);
      float tu = aT / 8.6 + float(li) * 0.37, ti = floor(tu);
      float tr = wh(vec2(ti, 43.0 + float(li) * 5.0));
      if (tr < treeP) {
        float tx = (fract(tu) - 0.5) * 8.6 + (fract(tr * 7.9) - 0.5) * 2.4;
        float aw = max(fwidth(aT), 1e-3);
        float trunk = (1.0 - smoothstep(0.16 - aw, 0.16 + aw, abs(tx))) * (1.0 - smoothstep(3.0, 3.8, hT));
        float n = wn(vec2(aT, hT) * 1.6 + ti * 7.1);
        vec2 cq = vec2(tx / (2.4 + 0.8 * fract(tr * 3.3)), (hT - 6.4 - 1.2 * fract(tr * 5.1)) / 3.0);
        float can = 1.0 - smoothstep(0.82, 1.02, length(cq) + 0.3 * (n - 0.5));
        // sky shows through between the leaf clumps
        float gapK = smoothstep(0.06, 0.3, max(aw, fwidth(hT)));
        can *= mix(smoothstep(0.32, 0.58, wn(vec2(aT, hT) * 9.0 + ti * 3.0) * 0.6 + wn(vec2(aT, hT) * 3.1 + ti) * 0.4), 0.62, gapK);
        float leafS = fract(tr * 11.3);
        vec3 leafC = leafS < 0.3 ? vec3(0.3, 0.17, 0.07) : leafS < 0.55 ? vec3(0.32, 0.26, 0.09) : leafS < 0.72 ? vec3(0.26, 0.11, 0.07) : vec3(0.11, 0.14, 0.07);
        // a canopy in the glass is mostly its shaded underside: dull, darker than the sky behind it
        leafC = mix(vec3(dot(leafC, vec3(0.333))), leafC, 0.6) * (0.2 + 0.45 * uDayLight) * (0.7 + 0.5 * n);
        float k = smoothstep(1.0, 3.5, aw);
        float cov = mix(max(trunk, can), 0.3 * (1.0 - smoothstep(8.0, 10.5, hT)), k);
        vec3 tc = trunk > can ? vec3(0.05, 0.04, 0.035) * (0.4 + 0.6 * uDayLight) : leafC;
        refl = mix(refl, mix(tc, leafC * 0.8, k), cov * nearK * (li == 0 ? 0.85 : 1.0));
      }
    }
    }
  }
  float cosT = clamp(-dot(V, Np), 0.0, 1.0);
  // coated curtain-wall glass reflects far more than plain sash glass (reflective tints most), and a
  // distant tower integrates sky and cloud over many panes, so it reads lighter still
  // (punched office windows in a masonry wall are plain or lightly tinted glass: a coated-glass
  // reflection there turned a whole brick block into one even grid of pale sky)
  bool punchedO = office && pattern < 7.5 && solidSp < 0.5;
  float F0 = punchedO ? 0.09 + 0.1 * farN : office ? ((tintIdx < 1.5 || tintIdx > 3.5) ? 0.32 : 0.22) + 0.08 * farN : (shop ? 0.17 : 0.065);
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
  if (!office) {
    // (shop glass is clear float glass: even edge-on it lets the lit shop through rather than a milky
    // sheet of the street)
    Fr = min(Fr, shop ? 0.46 : hall ? 0.48 : 0.6);
    // dust and wiping marks make the reflection uneven across a pane
    if (shop) Fr *= 0.88 + 0.22 * wn(wp * vec2(1.4, 0.9) + sd) * (1.0 - farN);
    float gv = wh(cid + sd + 63.1);
    gtint = gv < 0.25 ? vec3(0.9, 1.0, 0.95) : gv < 0.5 ? vec3(0.93, 0.97, 1.05) : gv < 0.62 ? vec3(1.05, 0.98, 0.88) : vec3(1.0);
    refl *= shop || hall ? 0.78 + 0.44 * wh(cid + sd + 67.7) : 0.55 + 0.8 * wh(cid + sd + 67.7) * (1.0 - 0.4 * farN);
  } else if (solidSp > 0.5) {
    // curtain walls catch a brighter sky higher up and the darker city lower down
    refl *= mix(0.78, 1.15, smoothstep(8.0, 140.0, vWPos.y));
  }
  // curtain-wall panels sit slightly out of plane: reflections vary panel to panel
  // (only slightly: a strong per-panel swing read as a grey patchwork instead of one reflected sky)
  if (office) refl *= 0.9 + 0.2 * j1 * (1.0 - 0.5 * farN);
  // punched sashes sit a little out of plumb window to window, as in older walls
  // (gently: a strong swing turned a granite office front into a checkerboard of light and dark panes)
  if (punchedO) refl *= 0.86 + 0.24 * wh(cid + sd + 67.7) * (1.0 - 0.4 * farN);
  // a soft knee keeps a bright sky (or the sun's halo) in coated glass from clipping to a white slab
  // when a tower is seen edge-on toward the light
  {
    float rm = max(refl.r, max(refl.g, refl.b));
    float kn = office ? 1.05 : 0.85;
    if (rm > kn) refl *= (kn + (rm - kn) / (1.0 + 2.5 * (rm - kn))) / rm;
  }
  vec3 glass = interior * gtint * 0.85 * (1.0 - Fr) + refl * revealOcc * Fr * mix(vec3(1.0), gtint * 1.35, office ? 0.6 : 0.0);
  if (openW && wp.y < openY - 0.03) glass = interior; // open sash: no pane in front of the room
  vec3 mulC = frameC * (uSkyHorizon * 0.8 + vec3(0.3) * uDayLight);
  if (solidSp > 0.5) {
    // opaque spandrel panel behind glass: dark glass, or a light fritted / metal panel on some towers.
    // Vision glass and spandrel are blended by their pixel coverage, so distant curtain walls resolve
    // to an even floor banding instead of aliasing into moire.
    bool lightSp = (tintIdx > 0.5 && tintIdx < 1.5) || tintIdx > 3.5;
    vec3 spC = (lightSp ? mulC * 0.85 : vec3(0.012) * gtint) + refl * Fr * gtint * (lightSp ? 0.6 : 1.3);
    float vcx = bandCov(abs(wp.x - winW * 0.5), winW * 0.5, max(fwidth(wp.x), 1e-4));
    float vcy = bandCov(abs(wp.y - winH * 0.5), winH * 0.5, max(fwidth(wp.y), 1e-4));
    glass = mix(spC, glass, crisp ? float(inWin) : vcx * vcy);
  }
  // plant floors: every dozen or so storeys a tower's mechanical floor is a band of louvers instead of
  // vision glass, which breaks the curtain wall's even tiling the way real towers do
  if (office && (pattern > 7.5 || solidSp > 0.5)) {
    float mp = 10.0 + floor(wh(vec2(seed, 77.0)) * 9.0);
    float mo = floor(wh(vec2(seed, 79.0)) * mp);
    if (cid.y > 2.5 && mod(cid.y + mo, mp) < 0.5) {
      float ly = lp.y / 0.13;
      float la = clamp(fwidth(ly) * 1.2, 0.0, 1.0);
      float sl = mix(smoothstep(0.3, 0.62, fract(ly)), 0.55, la);
      vec3 louv = mix(frameC, vec3(0.34, 0.35, 0.36), 0.5) * (uSkyHorizon * 0.55 + vec3(0.28) * uDayLight) * mix(0.32, 1.0, sl);
      glass = louv;
    }
  }
#ifdef BLD_LOD1
  if (pattern > 7.5) {
    // curtain wall at a distance: deep fins every (pattern - 6) modules, pixel-filtered so they never shimmer
    float per = (pattern - 6.0) * cs.x;
    float ex = abs(mod(vGUv.x + per * 0.5, per) - per * 0.5);
    float pxu = max(fwidth(vGUv.x), 1e-4);
    float hw = 0.1;
    float cov = clamp((hw - ex) / pxu + 0.5, 0.0, 1.0) * (1.0 - smoothstep(hw * 3.0, hw * 10.0, pxu));
    glass = mix(glass, mulC, cov);
  }
#endif
  glass = mix(glass, mulC + lampC * lampI * 0.015, barMix);
  if (!crisp) glass = mix(glass, vec3(0.62, 0.63, 0.64) * (uSkyHorizon * 0.8 + vec3(0.3) * uDayLight), stormCov * 0.85);
  // grime on lower panes
  float grime = smoothstep(0.25, 0.0, wuv.y) * 0.25 * (1.0 - float(office));
  glass *= 1.0 - grime;
#ifdef BLD_LOD1
  // far LOD windows sit flush with the wall: fake the reveal shadow (head + jambs) and a sill line
  if (inWin && (!office || solidSp < 0.5)) {
    float rev = mix(0.4, 1.0, smoothstep(0.0, 0.2, winH - wp.y)) * mix(0.6, 1.0, smoothstep(0.0, 0.12, min(wp.x, winW - wp.x)));
    glass *= rev;
  }
#endif
  // soft occlusion where the glass meets the frame, and the reveal's cast shadow on the sash
  glass *= mix(1.0, 0.72, smoothstep(fw + 0.05, fw, edge) * float(inWin));
  glass *= 1.0 - 0.25 * revSh * uDayLight;
  if (bar > 0.5) {
    diffuseColor.rgb = (stormB ? vec3(0.6, 0.61, 0.62) : frameC) * mix(1.0, 0.3, revSh) * (edge < fw ? mix(0.7, 1.06, smoothstep(fw, fw * 0.3, edge)) : 0.92);
    roughnessFactor = stormB ? 0.4 : 0.55;
    metalnessFactor = stormB ? 0.45 : frameIdx > 5.5 && frameIdx < 6.5 ? 0.6 : 0.0;
    // light leaking onto the bars at night
    totalEmissiveRadiance = lampC * lampI * 0.015;
  } else {
    diffuseColor.rgb = vec3(0.0);
    roughnessFactor = office ? 0.09 : 0.07;
    metalnessFactor = 0.0;
    totalEmissiveRadiance = glass;
    bldEnvMul = 0.0; // reflection already composed above (keeps the canyon band from being washed out)
    bldSpecMul = office ? 0.3 : 0.55; // tame the sun glint so it never streaks white down a tower
  }
}
`;

export function createWindowMaterial(shared, { lod1 = false, interiors = true } = {}) {
  const m = new THREE.MeshStandardMaterial({ color: 0x000000, roughness: 0.08, metalness: 0 });
  m.name = lod1 ? 'bld-window-lod1' : 'bld-window';
  m.defines = {};
  if (lod1) m.defines.BLD_LOD1 = '';
  m.onBeforeCompile = (s) => {
    for (const k of ['uCellMask', 'uCellGrid', 'uNight', 'uTime', 'uDayLight', 'uWet', 'uSkyZenith', 'uSkyHorizon', 'uGroundRefl', 'uOppColor', 'uSunDir']) s.uniforms[k] = shared[k];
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
      .replace('#include <lights_physical_fragment>', '#include <lights_physical_fragment>\nmaterial.specularColor *= bldSpecMul;\nmaterial.specularF90 *= bldSpecMul;')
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
  // alpha test cuts the scalloped awning valances; alpha to coverage keeps those edges smooth under MSAA
  const m = new THREE.MeshStandardMaterial({ map: atlas.texture, roughness: 0.6, metalness: 0, side: THREE.DoubleSide, alphaTest: 0.5, alphaToCoverage: true });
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
      .replace(
        '#include <emissivemap_fragment>',
        `#include <emissivemap_fragment>
totalEmissiveRadiance += diffuseColor.rgb * (vGlow * uSignGlow + step(0.9, vGlow) * 0.18); // lit cabinets glow faintly by day too
// awning canvas (unlit): the underside reads as shaded cloth, darker toward the wall where the hem's
// shadow and the frame close in, rather than the same flat color as the sunlit top
if (vGlow < 0.05) {
  vec3 wN = inverseTransformDirection(normal, viewMatrix);
  float under = smoothstep(-0.05, -0.45, wN.y);
  diffuseColor.rgb *= 1.0 - 0.5 * under;
}`,
      );
  };
  m.customProgramCacheKey = () => (lod1 ? 'bld-sign-1' : 'bld-sign-0');
  return m;
}
