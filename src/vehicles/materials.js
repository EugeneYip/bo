import * as THREE from 'three';
import { detailAtlas, lightsAtlas, blobTexture, beamTexture, BOX_LIVERIES } from './textures.js';
import { TYPES } from './specs.js';

// Vehicle materials. Per-instance data arrives as InstancedBufferAttributes shared by every part of
// a (type, LOD) batch:
//   aPaint vec4  rgb paint colour, a = metalness
//   aMisc  vec4  x = licence plate code (see textures.js plateCode), y = dirt, z = fade,
//                w = seed (0..999) + 1000 * livery cell
//   aLight vec4  x = headlights, y = brake, z = indicator bits (1 L, 2 R), w = misc bits
//                (1 reverse, 2 police A, 4 police B, 8 roof sign, 16 engine off)

// Per-fragment plate text: 7 slots across the text band (slot 3 is the gap), each picks a glyph cell.
const PLATE_FS = `varying vec2 vPlUv;
flat varying float vPlate;
vec2 plateGlyphUv(vec2 p, float code, vec2 base) {
  float sx = (p.x - 0.06) / 0.88 * 7.0, sy = (p.y - 0.11) / 0.54;
  if (sx < 0.0 || sx >= 7.0 || sy < 0.0 || sy >= 1.0) return base;
  int slot = int(sx);
  if (slot == 3) return base;
  int k = slot < 3 ? slot : slot - 1;
  int c = int(code + 0.5);
  int L = c / 1000, D = c - L * 1000;
  int form = (L + D) % 4;
  int mask = form == 0 ? 14 : form == 1 ? 44 : form == 2 ? 19 : 56; // bit k set: letter
  bool isL = ((mask >> k) & 1) == 1;
  int idx = 0;
  for (int j = 0; j < 5; j++) if (j < k && (((mask >> j) & 1) == 1) == isL) idx++;
  int gl = isL ? 10 + (idx == 0 ? L % 21 : idx == 1 ? (L / 21) % 21 : L / 441) : (idx == 0 ? D / 100 : idx == 1 ? (D / 10) % 10 : D % 10);
  int cell = 1 + gl / 16, col = gl % 8, row = (gl % 16) / 8;
  return vec2(float(cell) * 0.25 + (float(col) + fract(sx)) * 0.03125, 0.875 - float(row + 1) * 0.0625 + sy * 0.0625);
}
`;

const PAINT_VS = [
  'attribute vec4 aPaint;\nattribute vec4 aMisc;\nvarying vec4 vPaint;\nvarying vec4 vMisc;\n',
  'vPaint = aPaint;\nvMisc = aMisc;\n',
];

function inject(shader, { vsHead = '', vsMain = '', fsHead = '', replace = [] }) {
  shader.vertexShader = vsHead + shader.vertexShader.replace('#include <begin_vertex>', `#include <begin_vertex>\n${vsMain}`);
  shader.fragmentShader = fsHead + shader.fragmentShader;
  for (const [stage, find, rep] of replace) {
    const key = stage === 'vs' ? 'vertexShader' : 'fragmentShader';
    if (!shader[key].includes(find)) console.warn('[vehicles] shader chunk missing', find);
    shader[key] = shader[key].replace(find, rep);
  }
}


// Shared art-directed city reflection: the sky colour above a crisp skyline of block silhouettes (two
// rows, hashed per azimuth step), a bright haze at the horizon and the street below. w = edge softness.
const VEH_CITY = `
float vcHash(float n) { return fract(sin(n * 91.3458) * 47453.5453); }
vec3 vehCity(vec3 R, float w, vec3 sky, vec3 hor, vec3 bld, vec3 gnd) {
  float az = atan(R.z, R.x) * 0.15915494;
  float y = R.y;
  // footprint of one pixel in the reflected direction: on tight curves (roof edges, wheel arches,
  // a car further off) one pixel spans several blocks or window rows, where the pattern only aliases
  // into sparkle, so it fades to its average there (fract() hides the atan seam from the derivative)
  float fa = min(fwidth(az), fwidth(fract(az + 0.5)));
  float fy = fwidth(y);
  w += fy * 0.75;
  float blk = 1.0 - smoothstep(0.2, 0.6, fa * 47.0);
  float winAA = (1.0 - smoothstep(0.15, 0.45, fa * 145.0)) * (1.0 - smoothstep(0.15, 0.45, fy * 17.0));
  vec3 c = mix(hor, sky, smoothstep(0.0, 0.3, y));
  // a street canyon: near facades rise well above the horizon (a flat hood mirrors a single
  // direction, so low silhouettes never reach it), broken by cross-street gaps of open sky, each block
  // its own shade with rows of windows catching the sky; distant towers fill some gaps
  float f2 = floor(az * 47.0);
  float h2 = mix(0.135, (0.12 + 0.3 * vcHash(f2 + 17.0)) * step(0.5, vcHash(f2 + 3.0)), blk);
  float f1 = floor(az * 29.0);
  // (tall enough that a bonnet seen from eye height, which mirrors 10-25 degrees up, mostly sees
  // facades across the street rather than a flat pale sky)
  float h1 = mix(0.39, (0.26 + 0.46 * vcHash(f1)) * step(0.2, vcHash(f1 + 41.0)), blk);
  float b2 = 1.0 - smoothstep(h2 - w, h2 + w, y), b1 = 1.0 - smoothstep(h1 - w, h1 + w, y);
  float win = smoothstep(0.35, 0.5, fract(y * 17.0)) * (1.0 - smoothstep(0.82, 0.95, fract(y * 17.0)));
  win *= smoothstep(0.2, 0.32, fract(az * 29.0 * 5.0)) * (1.0 - smoothstep(0.7, 0.82, fract(az * 29.0 * 5.0)));
  vec3 fac = bld * mix(1.0, 0.65 + 0.7 * vcHash(f1 + 9.0), blk);
  fac = mix(fac, hor * 0.8, mix(0.42, win, winAA) * (1.0 - min(1.0, w * 12.0)) * 0.35);
  c = mix(c, bld * mix(1.35, 1.1 + 0.5 * vcHash(f2 + 29.0), blk), b2 * 0.75);
  c = mix(c, fac, b1);
  // the street: a sharp dark edge at the horizon (the line a lacquered door is read by)
  c = mix(c, gnd, 1.0 - smoothstep(-w - 0.004, 0.0, y));
  return c;
}
`;

export function createVehicleMaterials(ctx) {
  const qn = ctx.quality?.name;
  const detail = detailAtlas(qn === 'high' || qn === 'ultra' ? 2 : 1);
  const la = lightsAtlas();
  const mats = {};

  // ---- car paint: clearcoat over a tinted base; livery alpha decides what takes the paint colour
  // The clear coat samples the vehicles' own street probe (live sky + a skyline ring + dark ground),
  // so roofs, hoods and shoulders mirror a horizon line and building silhouettes instead of a flat
  // sky sheen; the base layer and diffuse fill keep using the atmosphere's scene.environment.
  mats.ccEnv = { uCCEnv: { value: null }, uCCSky: { value: null }, uCCEnvOn: { value: 0 } };
  // sky / horizon / ground colours of the live sky (fed each frame), shared by the coat and the glass
  mats.glassUniforms = {
    uGlassHor: { value: new THREE.Color(0.75, 0.8, 0.86) },
    uGlassZen: { value: new THREE.Color(0.3, 0.45, 0.75) },
    uGlassGnd: { value: new THREE.Color(0.06, 0.06, 0.06) },
  };
  mats.makePaint = (livery) => {
    const cellInv = 1 / ((livery && livery.userData.cells) || 1);
    const m = new THREE.MeshPhysicalMaterial({
      map: livery,
      color: 0xffffff,
      vertexColors: true,
      roughness: 0.38,
      metalness: 0.0,
      clearcoat: 1.0,
      clearcoatRoughness: 0.045,
      envMapIntensity: 1.0,
    });
    m.onBeforeCompile = (sh) => {
      Object.assign(sh.uniforms, mats.ccEnv, mats.glassUniforms);
      sh.uniforms.uLivInv = { value: cellInv };
      inject(sh, {
        vsHead: PAINT_VS[0] + 'uniform float uLivInv;\n',
        vsMain: PAINT_VS[1],
        fsHead: 'varying vec4 vPaint;\nvarying vec4 vMisc;\nuniform samplerCube uCCEnv;\nuniform samplerCube uCCSky;\nuniform float uCCEnvOn;\nuniform vec3 uGlassHor;\nuniform vec3 uGlassZen;\nuniform vec3 uGlassGnd;\n' + VEH_CITY,
        replace: [
          // a multi-livery type stacks one texture cell per livery: pick this instance's cell
          ['vs', '#include <uv_vertex>', `#include <uv_vertex>
#ifdef USE_MAP
vMapUv.y = (vMapUv.y + floor(aMisc.w / 1000.0)) * uLivInv;
#endif`],
          ['fs', '#include <map_fragment>', `#include <map_fragment>
float pMask = 1.0;
#ifdef USE_MAP
pMask = sampledDiffuseColor.a;
#endif
diffuseColor.rgb *= mix(vec3(1.0), vPaint.rgb, pMask);
// road grime: strongest low on the body (baked AO in vColor.r), a light film everywhere
float dirtMask = vMisc.y * (0.18 + 0.82 * (1.0 - smoothstep(0.0, 0.6, vColor.r - 0.4)));
diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.16, 0.14, 0.11) * (0.6 + 0.4 * diffuseColor.rgb), clamp(dirtMask * 0.85, 0.0, 0.7));
diffuseColor.a = 1.0;`],
          ['fs', '#include <metalnessmap_fragment>', `#include <metalnessmap_fragment>
metalnessFactor = vPaint.a * pMask;`],
          ['fs', '#include <roughnessmap_fragment>', `#include <roughnessmap_fragment>
float pAge = smoothstep(0.45, 1.0, fract(vMisc.w * 0.618034 + 0.13));
roughnessFactor = mix(0.55, roughnessFactor, pMask) + vPaint.a * 0.08 + dirtMask * 0.35 + pAge * 0.12 * pMask;`],
          ['fs', '#include <lights_physical_fragment>', `#include <lights_physical_fragment>
#ifdef USE_CLEARCOAT
material.clearcoat *= 1.0 - clamp(dirtMask, 0.0, 0.8) * 0.6;
#ifdef USE_MAP
material.clearcoat *= mix(1.0, smoothstep(0.06, 0.4, max(sampledDiffuseColor.r, max(sampledDiffuseColor.g, sampledDiffuseColor.b))), pMask);
#endif
material.clearcoatRoughness = clamp(material.clearcoatRoughness + dirtMask * 0.3 + pAge * 0.07, 0.0, 1.0);
material.clearcoat *= 1.0 - pAge * 0.25;
// art-directed coat: a little more facing reflectance than a bare 1.5 IOR so the sky reads on roofs
material.clearcoatF0 = vec3(0.065);
#endif`],
          // sun glints: the base coat's broad lobe is mostly hidden under the clear coat (a wide white
          // smear reads as plastic); the clear coat keeps a tight, bright glint, capped below the
          // bloom threshold so a car in direct sun never blows out into a glare blob
          ['fs', '#include <lights_fragment_end>', `#include <lights_fragment_end>
{
  const vec3 LUM = vec3(0.2126, 0.7152, 0.0722);
  reflectedLight.directSpecular *= mix(1.0, 0.22 + 0.3 * vPaint.a, pMask);
  float bsL = dot(reflectedLight.directSpecular, LUM);
  reflectedLight.directSpecular *= min(1.0, 0.3 / max(bsL, 1e-4));
  #ifdef USE_CLEARCOAT
  float ccL = dot(clearcoatSpecularDirect, LUM);
  // a tight sun glint on the lacquer is allowed to bloom a little on smooth panels; where the normal
  // turns fast across a pixel (edges, small radii) a glint is sub-pixel and only sparkles, so it is
  // held below the bloom threshold there
  float ccCv = length(fwidth(geometryClearcoatNormal));
  clearcoatSpecularDirect *= min(1.0, mix(4.5, 1.2, smoothstep(0.03, 0.2, ccCv)) / max(ccL, 1e-4));
  #endif
}`],
          // ground occlusion: reflections that point below the horizon see dark asphalt, not sky
          ['fs', '#include <lights_fragment_maps>', `#include <lights_fragment_maps>
{
  vec3 gRw = inverseTransformDirection(reflect(-geometryViewDir, geometryNormal), viewMatrix);
  float gOcc = clamp(1.0 + gRw.y * 2.2, 0.1, 1.0);
  // the base coat's own sheen stays faint: the street reads in the clear coat above it
  radiance *= gOcc * mix(1.0, 0.45, pMask);
  #ifdef USE_CLEARCOAT
  #ifdef ENVMAP_TYPE_PMREM
  if (uCCEnvOn > 0.5) {
    vec3 ccR = reflect(-geometryViewDir, geometryClearcoatNormal);
    ccR = normalize(mix(ccR, geometryClearcoatNormal, pow4(material.clearcoatRoughness)));
    ccR = inverseTransformDirection(ccR, viewMatrix);
    // the coat mirrors a clean city: the live sky above a crisp skyline of block silhouettes with a
    // bright haze line at the horizon, and the street below (the street probe, desaturated and kept
    // dark). Crisp edges and a horizon line read as lacquer; a blurred probe picture read as a decal.
    const vec3 CCL = vec3(0.2126, 0.7152, 0.0722);
    float ccRo = material.clearcoatRoughness;
    // both probes are read at a soft mip: at the coat's own roughness a small bright texel (the sun disk,
    // a lit sign in the street probe) aliased into speckle on curved panels
    vec3 ccSky = textureLod(uCCSky, envMapRotation * normalize(vec3(ccR.x, max(ccR.y, 0.38), ccR.z)), roughnessToMip(max(ccRo, 0.16))).rgb;
    vec3 ccLoc = textureLod(uCCEnv, envMapRotation * vec3(ccR.x, min(ccR.y, -0.05), ccR.z), roughnessToMip(max(ccRo, 0.3))).rgb;
    float ccLl = dot(ccLoc, CCL), ccHl = dot(uGlassHor, CCL);
    ccSky *= min(1.0, ccHl * 1.25 / max(dot(ccSky, CCL), 1e-4));
    vec3 ccGnd = mix(uGlassGnd, vec3(ccLl) * 0.7 + ccLoc * 0.3, 0.6);
    ccGnd *= min(1.0, ccHl * 0.18 / max(dot(ccGnd, CCL), 1e-4));
    vec3 ccHor = mix(uGlassHor, ccSky, 0.5) * 1.05;
    vec3 ccBld = uGlassHor * vec3(0.3, 0.29, 0.28);
    clearcoatRadiance = vehCity(ccR, 0.006 + ccRo * 0.45, ccSky, ccHor, ccBld, ccGnd) * envMapIntensity * 1.75;
    // grounded in the street probe: deep in a shaded canyon the open-sky colours that feed the city
    // above would outshine the shaded body (a liquid-chrome ghost car), so the reflection is held to
    // a little above what the local probe actually sees around that direction
    vec3 ccAmb = textureLod(uCCEnv, envMapRotation * ccR, roughnessToMip(0.75)).rgb;
    float ccCap = (dot(ccAmb, CCL) * 2.2 + 0.003) * envMapIntensity * 1.75;
    clearcoatRadiance *= min(1.0, ccCap / max(dot(clearcoatRadiance, CCL), 1e-4));
    // at extreme grazing (a hood seen from eye height) the Fresnel rise would wash the whole panel
    // out to the sky colour; held back there so the paint colour still carries the panel
    float ccNV = clamp(dot(geometryClearcoatNormal, geometryViewDir), 0.0, 1.0);
    clearcoatRadiance *= mix(0.38, 1.0, smoothstep(0.03, 0.32, ccNV));
  } else
  #endif
  clearcoatRadiance *= gOcc;
  #endif
}`],
        ],
      });
    };
    m.customProgramCacheKey = () => 'veh-paint';
    return m;
  };

  // ---- tinted glass with a Fresnel-driven opacity (reflective at grazing angles)
  // The env probe alone is too soft to read as glass from the chase camera, so a sky/horizon/ground
  // gradient (colours fed from the live sky each frame) is reflected on top with Schlick Fresnel.
  mats.glass = new THREE.MeshStandardMaterial({ color: 0x0a0d10, roughness: 0.03, metalness: 0.0, transparent: true, opacity: 0.5, envMapIntensity: 1.6, side: THREE.DoubleSide });
  mats.glass.onBeforeCompile = (sh) => {
    Object.assign(sh.uniforms, mats.glassUniforms, mats.ccEnv);
    inject(sh, {
      fsHead: 'uniform vec3 uGlassHor;\nuniform vec3 uGlassZen;\nuniform vec3 uGlassGnd;\nuniform samplerCube uCCEnv;\nuniform float uCCEnvOn;\n' + VEH_CITY,
      replace: [['fs', '#include <opaque_fragment>', `vec3 gN = normalize(normal), gV = normalize(vViewPosition);
float gNdV = clamp(abs(dot(gN, gV)), 0.0, 1.0);
float vfres = 0.1 + 0.9 * pow(1.0 - gNdV, 3.0);
vec3 gR = inverseTransformDirection(reflect(-gV, gN * sign(dot(gN, gV) + 1e-4)), viewMatrix);
// the same crisp skyline as the paint: windows show the sky, block silhouettes and a horizon line
vec3 gRefl = vehCity(gR, 0.005, uGlassZen, uGlassHor * 1.05, uGlassHor * vec3(0.26, 0.25, 0.25), uGlassGnd);
#ifdef ENVMAP_TYPE_PMREM
// (held to the street probe's brightness like the paint: no glowing windows in a shaded canyon)
if (uCCEnvOn > 0.5) {
  const vec3 GL3 = vec3(0.2126, 0.7152, 0.0722);
  vec3 gAmb = textureLod(uCCEnv, envMapRotation * gR, roughnessToMip(0.75)).rgb;
  gRefl *= min(1.0, (dot(gAmb, GL3) * 2.2 + 0.003) / max(dot(gRefl, GL3), 1e-4));
}
#endif
outgoingLight += gRefl * (0.16 + 0.84 * vfres) * 0.9;
gl_FragColor = vec4(outgoingLight, mix(diffuseColor.a, 0.98, vfres));`]],
    });
  };
  mats.glass.customProgramCacheKey = () => 'veh-glass';

  // ---- detail atlas (trim, tyres, rims, plates, interior)
  mats.detail = new THREE.MeshStandardMaterial({ map: detail.map, roughnessMap: detail.orm, metalnessMap: detail.orm, roughness: 1, metalness: 1, vertexColors: true, envMapIntensity: 1.0 });
  mats.detail.onBeforeCompile = (sh) => {
    inject(sh, {
      vsHead: 'attribute vec4 aMisc;\nattribute vec4 aLight;\nvarying vec2 vPlUv;\nflat varying float vPlate;\n',
      fsHead: PLATE_FS,
      replace: [['fs', '#include <map_fragment>', `#ifdef USE_MAP
  vec2 mUv = vMapUv;
  if (vPlUv.x > -0.5) mUv = plateGlyphUv(vPlUv, vPlate, vMapUv);
  vec4 sampledDiffuseColor = textureGrad(map, mUv, dFdx(vMapUv), dFdy(vMapUv));
  diffuseColor *= sampledDiffuseColor;
#endif`], ['vs', '#include <begin_vertex>', `#include <begin_vertex>
if (uv.y > 1.5 && (mod(floor(aLight.w / 16.0), 2.0) > 0.5 || mod(floor(aLight.w / 32.0), 2.0) > 0.5)) transformed = vec3(0.0);`],
      ['vs', '#include <uv_vertex>', `#include <uv_vertex>
{
  vec2 dUv = uv;
  if (dUv.y > 1.5) dUv.y -= 2.0;
  vPlUv = vec2(-1.0);
  vPlate = aMisc.x;
  if (dUv.x > 1.5) {
    dUv.x -= 2.0;
    vPlUv = vec2(dUv.x / 0.25, (dUv.y - 0.75) / 0.125);
  }
  #ifdef USE_MAP
  vMapUv = dUv;
  #endif
  #ifdef USE_ROUGHNESSMAP
  vRoughnessMapUv = dUv;
  #endif
  #ifdef USE_METALNESSMAP
  vMetalnessMapUv = dUv;
  #endif
}`]],
    });
  };
  mats.detail.customProgramCacheKey = () => 'veh-detail';

  // wheels use the detail atlas without per-instance plates
  mats.wheel = new THREE.MeshStandardMaterial({ map: detail.map, roughnessMap: detail.orm, metalnessMap: detail.orm, roughness: 1, metalness: 1, vertexColors: true });

  // ---- lamps: lens base colour + emissive pattern scaled per lamp type and instance state
  mats.lights = new THREE.MeshStandardMaterial({ map: la.map, emissiveMap: la.emissive, emissive: 0xffffff, roughness: 0.06, metalness: 0.0, envMapIntensity: 1.2 });
  mats.lights.onBeforeCompile = (sh) => {
    inject(sh, {
      vsHead: 'attribute vec4 aLight;\nattribute vec4 aMisc;\nvarying vec4 vLight;\nvarying float vSideX;\nvarying float vFade;\n',
      vsMain: 'vLight = aLight;\nvSideX = position.x;\nvFade = aMisc.z;\n',
      fsHead: 'varying vec4 vLight;\nvarying float vSideX;\nvarying float vFade;\n',
      replace: [['fs', '#include <clipping_planes_fragment>', `#include <clipping_planes_fragment>
if (vFade > 0.001 && fract(52.9829189 * fract(dot(gl_FragCoord.xy, vec2(0.06711056, 0.00583715)))) < vFade) discard;`], ['fs', '#include <emissivemap_fragment>', `#include <emissivemap_fragment>
{
  float band = floor((1.0 - vEmissiveMapUv.y) * 8.0);
  float lu = vEmissiveMapUv.x;
  float head = vLight.x, brake = vLight.y, ind = vLight.z, misc = vLight.w;
  float indL = mod(ind, 2.0), indR = mod(floor(ind / 2.0), 2.0);
  float rev = mod(misc, 2.0), polA = mod(floor(misc / 2.0), 2.0), polB = mod(floor(misc / 4.0), 2.0);
  float sgn = mod(floor(misc / 8.0), 2.0), off = mod(floor(misc / 16.0), 2.0);
  // running tail lamps (lit with the daytime lamps, without the headlamps)
  float tl = max(head, mod(floor(misc / 64.0), 2.0));
  float myInd = vSideX < 0.0 ? indL : indR;
  float k = 0.0;
  // by day an unlit headlamp still shows a little reflector sparkle; the DRL strip is always on
  if (band < 0.5) k = 0.22 + head * 2.2;
  else if (band < 1.5) k = 1.0;
  else if (band < 2.5) k = myInd * 6.0;
  // tail lamps are dark red lenses by day: they light with the headlamps, or as brake lamps
  // tail and brake read apart: a dim running glow, the brake well above it (kept below the tone
  // curve's shoulder so the lens pattern survives instead of flattening into a glowing block)
  else if (band < 3.5) k = tl * 1.1 + brake * 2.0;
  else if (band < 4.5) k = brake * 2.7;
  else if (band < 5.5) k = rev * 3.5;
  else if (band < 6.5) k = myInd * 6.0;
  else {
    if (lu < 0.25) k = polA * 12.0;
    else if (lu < 0.5) k = polB * 12.0;
    else if (lu < 0.75) k = 0.5 + sgn * 2.5;
    else k = 2.5;
  }
  if (off > 0.5 && band > 0.5 && band < 6.5 && band != 2.0 && band != 6.0) k = 0.0;
  if (off > 0.5 && band < 0.5) k = 0.0;
  totalEmissiveRadiance *= k;
  // red lamps: the lens itself glows faintly around the bulb cores (ribs / reflector cups read lit)
  if (band > 2.5 && band < 4.5) {
    float lensK = band < 3.5 ? (off > 0.5 ? 0.0 : tl * 0.4 + brake * 0.75) : brake * 0.8;
    totalEmissiveRadiance += diffuseColor.rgb * lensK;
    // keep red lamps red through the filmic tone curve (bright reds drift toward salmon / orange)
    totalEmissiveRadiance *= vec3(1.0, 0.075, 0.07);
  }
}`]],
    });
  };
  mats.lights.customProgramCacheKey = () => 'veh-lights';

  // ---- far LOD: vertex colours; pure-white vertices take the instance paint
  mats.lod1 = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.22, metalness: 0.0, envMapIntensity: 1.25 });
  // the far LODs bake the first livery's main colour into their vertex colours; other liveries swap it
  const livSec = (TYPES.van.liveries || ['parcel']).map((n) => new THREE.Vector3(...BOX_LIVERIES[n].lod));
  while (livSec.length < 4) livSec.push(livSec[0].clone());
  mats.lod1.onBeforeCompile = (sh) => {
    sh.uniforms.uLivSec = { value: livSec.slice(0, 4) };
    inject(sh, {
      vsHead: 'attribute vec4 aPaint;\nattribute vec4 aMisc;\nvarying vec4 vPaint;\nvarying float vFade;\nuniform vec3 uLivSec[4];\n',
      vsMain: 'vPaint = aPaint;\nvFade = aMisc.z;\n',
      fsHead: 'varying vec4 vPaint;\nvarying float vFade;\n',
      replace: [['vs', '#include <color_vertex>', `#include <color_vertex>
#ifdef USE_COLOR
{
  float lv = floor(aMisc.w / 1000.0);
  vec3 d0 = abs(color.rgb - uLivSec[0]);
  if (lv > 0.5 && d0.r + d0.g + d0.b < 0.03) vColor.rgb = lv < 1.5 ? uLivSec[1] : lv < 2.5 ? uLivSec[2] : uLivSec[3];
}
#endif`],['fs', '#include <clipping_planes_fragment>', `#include <clipping_planes_fragment>
if (vFade > 0.001 && fract(52.9829189 * fract(dot(gl_FragCoord.xy, vec2(0.06711056, 0.00583715)))) < vFade) discard;`],
      ['fs', '#include <color_fragment>', `float tintM = step(2.985, vColor.r + vColor.g + vColor.b);
#include <color_fragment>
diffuseColor.rgb = mix(diffuseColor.rgb, vPaint.rgb, tintM);`]],
    });
  };
  mats.lod1.customProgramCacheKey = () => 'veh-lod1';

  // ---- contact shadow blob
  // headlight pools on the road at dusk / night (additive; per-instance colour carries the strength)
  mats.beam = new THREE.MeshBasicMaterial({ map: beamTexture(), color: 0xffe7c6, transparent: true, blending: THREE.AdditiveBlending, depthWrite: false, fog: false, polygonOffset: true, polygonOffsetFactor: -3, polygonOffsetUnits: -3 });
  mats.blob = new THREE.MeshBasicMaterial({ map: blobTexture(), color: 0x000000, transparent: true, opacity: 0.92, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -2 });

  // lamp glow: a soft camera-facing halo over each lit lamp (brake, tail, head / DRL), so lamps read
  // as light sources by day too, where the bloom threshold sits above any lamp
  mats.glow = new THREE.ShaderMaterial({
    vertexShader: `varying vec3 vC;
varying vec2 vUv;
void main() {
  vec4 c = modelViewMatrix * instanceMatrix * vec4(0.0, 0.0, 0.0, 1.0);
  float s = length(instanceMatrix[0].xyz);
  c.xyz += normalize(-c.xyz) * min(0.35, s * 0.6);
  c.xy += position.xy * s;
  vC = vec3(1.0);
#ifdef USE_INSTANCING_COLOR
  vC = instanceColor;
#endif
  vUv = uv;
  gl_Position = projectionMatrix * c;
}`,
    fragmentShader: `varying vec3 vC;
varying vec2 vUv;
void main() {
  vec2 p = vUv * 2.0 - 1.0;
  float r2 = dot(p, p);
  if (r2 > 1.0) discard;
  // a hot core with a fast falloff: a soft disc of even glow read as a pink halo
  float a = (exp(-r2 * 24.0) * 0.85 + exp(-r2 * 7.0) * 0.15) * (1.0 - r2);
  gl_FragColor = vec4(vC * a, 1.0);
}`,
    transparent: true,
    blending: THREE.AdditiveBlending,
    depthWrite: false,
  });

  // wheels keep the brighter atmosphere probe (their rims face the ground half of the street probe)
  mats.envTargets = [mats.glass, mats.detail, mats.lights, mats.lod1];
  return mats;
}

/**
 * Reflection environment for car paint / glass / chrome. Built from the live sky (ctx.sky.envCube,
 * the same sky atmosphere uses for scene.environment) plus a ring of city silhouettes and an
 * asphalt ground, rendered into a small cube and prefiltered with PMREM. A pure sky probe leaves
 * clearcoat with nothing but a highlight; the horizon line, building band and lit windows give the
 * paint real reflections. Falls back to a procedural sky when atmosphere offers no sky cube.
 * Rebuilt when the hour / weather changes.
 */
export function createVehicleEnv(ctx, materials) {
  const renderer = ctx.engine.renderer;
  const pmrem = new THREE.PMREMGenerator(renderer);
  // 256 faces: the PMREM then has the same mip chain (ENVMAP_MAX_LOD) as the atmosphere's probe
  const cubeRT = new THREE.WebGLCubeRenderTarget(256, { type: THREE.HalfFloatType, generateMipmaps: false });
  const cubeCam = new THREE.CubeCamera(0.5, 1500, cubeRT);
  cubeCam.position.set(0, 1.1, 0);
  const envScene = new THREE.Scene();
  let pm = null;
  const last = { h: -99, cover: -1, src: null };

  // ---- fallback procedural sky (equirect HDR) used only when ctx.sky.envCube is missing
  const FW = 128, FH = 64;
  const fdata = new Uint16Array(FW * FH * 4);
  const ftex = new THREE.DataTexture(fdata, FW, FH, THREE.RGBAFormat, THREE.HalfFloatType);
  ftex.mapping = THREE.EquirectangularReflectionMapping;
  ftex.colorSpace = THREE.LinearSRGBColorSpace;
  ftex.magFilter = ftex.minFilter = THREE.LinearFilter;
  const toHalf = THREE.DataUtils.toHalfFloat;
  function buildFallback(day, sd) {
    const warm = 1 - THREE.MathUtils.smoothstep(sd.y, 0.02, 0.4);
    const zen = [0.05 + 0.13 * day, 0.07 + 0.28 * day, 0.14 + 0.62 * day];
    const hor = [0.06 + (0.75 + 0.25 * warm) * day, 0.07 + (0.74 - 0.08 * warm) * day, 0.1 + (0.78 - 0.3 * warm) * day];
    const sunI = 30 * THREE.MathUtils.smoothstep(sd.y, -0.03, 0.08);
    for (let y = 0; y < FH; y++) {
      const el = (0.5 - (y + 0.5) / FH) * Math.PI;
      for (let x = 0; x < FW; x++) {
        const az = ((x + 0.5) / FW) * Math.PI * 2;
        const dx = Math.cos(el) * Math.sin(az), dy = Math.sin(el), dz = Math.cos(el) * Math.cos(az);
        const k = Math.pow(Math.min(1, Math.max(0, el) / (Math.PI / 2)), 0.5);
        let r = THREE.MathUtils.lerp(hor[0], zen[0], k), g = THREE.MathUtils.lerp(hor[1], zen[1], k), b = THREE.MathUtils.lerp(hor[2], zen[2], k);
        const cs = dx * sd.x + dy * sd.y + dz * sd.z;
        if (cs > 0) {
          const glow = Math.pow(cs, 8) * 0.8 * day + Math.pow(cs, 600) * sunI;
          r += glow;
          g += glow * (0.85 - 0.3 * warm);
          b += glow * (0.7 - 0.45 * warm);
        }
        const i = (y * FW + x) * 4;
        fdata[i] = toHalf(r);
        fdata[i + 1] = toHalf(g);
        fdata[i + 2] = toHalf(b);
        fdata[i + 3] = toHalf(1);
      }
    }
    ftex.needsUpdate = true;
  }

  // ---- city silhouettes: one merged ring of boxes (deterministic), facade + night-window layers
  let seed = 1337;
  const rnd = () => ((seed = (seed * 16807) % 2147483647) / 2147483647);
  const boxes = [];
  for (let a = 0; a < Math.PI * 2;) {
    const r = 55 + rnd() * 70;
    const w = 12 + rnd() * 22;
    const da = w / r;
    // mostly low: the band of sky above ~15 degrees is what a roof or hood reflects in daylight
    const h = r * Math.tan((3 + rnd() * rnd() * 22) * (Math.PI / 180));
    const box = new THREE.BoxGeometry(w, h, 12);
    // uv.y in metres/3 so the window grid keeps a floor height; uv.x per 3 m bay
    const uv = box.attributes.uv;
    for (let k = 0; k < uv.count; k++) uv.setXY(k, uv.getX(k) * (w / 3.2), uv.getY(k) * (h / 3.4));
    const m = new THREE.Matrix4().makeRotationY(-(a + da / 2)).multiply(new THREE.Matrix4().makeTranslation(0, h / 2, -r));
    box.applyMatrix4(m);
    // per-building tone in the colour attribute
    const tone = 0.55 + rnd() * 0.6;
    const warmth = rnd();
    const col = new Float32Array(box.attributes.position.count * 3);
    for (let k = 0; k < col.length; k += 3) {
      col[k] = tone * (1 + warmth * 0.25);
      col[k + 1] = tone * (1 + warmth * 0.05);
      col[k + 2] = tone * (1 - warmth * 0.12);
    }
    box.setAttribute('color', new THREE.BufferAttribute(col, 3));
    boxes.push(box);
    a += da + rnd() * 0.05;
  }
  const ringGeo = mergeBoxes(boxes);
  for (const b of boxes) b.dispose();
  const facadeTex = windowsTexture(false), litTex = windowsTexture(true);
  const facadeMat = new THREE.MeshBasicMaterial({ map: facadeTex, vertexColors: true, color: 0x808080, fog: false });
  const litMat = new THREE.MeshBasicMaterial({ map: litTex, color: 0x000000, blending: THREE.AdditiveBlending, transparent: true, depthWrite: false, fog: false });
  const ring = new THREE.Mesh(ringGeo, facadeMat);
  const ringLit = new THREE.Mesh(ringGeo, litMat);
  const groundMat = new THREE.MeshBasicMaterial({ color: 0x202020, fog: false });
  const ground = new THREE.Mesh(new THREE.CircleGeometry(1400, 48).rotateX(-Math.PI / 2), groundMat);
  envScene.add(ring, ringLit, ground);

  const _c = new THREE.Color(), _sun = new THREE.Color();
  function build() {
    const s = ctx.sky;
    const day = s ? 1 - s.nightFactor : 1;
    const sd = s?.sunDir || new THREE.Vector3(0.3, 0.6, 0.4);
    if (s?.envCube) envScene.background = s.envCube;
    else {
      buildFallback(day, sd);
      envScene.background = ftex;
    }
    // facade light: haze colour (what the eye sees at the horizon) dimmed, plus a little sun
    const fog = ctx.engine.scene.fog;
    _c.copy(fog ? fog.color : new THREE.Color(0.7, 0.75, 0.82));
    if (s?.sunColor) _sun.copy(s.sunColor).multiplyScalar(Math.max(0, sd.y) * 0.08);
    else _sun.setRGB(0, 0, 0);
    // dark silhouettes against a bright sky: the contrast is what makes a clear coat read as gloss
    facadeMat.color.copy(_c).multiplyScalar(0.3).add(_sun.multiplyScalar(0.6));
    groundMat.color.copy(_c).multiplyScalar(0.05).add(_sun.multiplyScalar(0.25));
    litMat.color.setRGB(0.9, 0.7, 0.45).multiplyScalar(THREE.MathUtils.smoothstep(1 - day, 0.25, 0.8));
    const prevAuto = renderer.shadowMap.autoUpdate;
    renderer.shadowMap.autoUpdate = false;
    cubeCam.update(renderer, envScene);
    renderer.shadowMap.autoUpdate = prevAuto;
    pm = pmrem.fromCubemap(cubeRT.texture, pm);
  }

  // ---- local reflection probe: the real street (facades, shopfronts, trees, sky) captured around the
  // subject car, so clear coat and glass mirror what actually stands there. A view cut or a teleport
  // captures all six faces at once (and once more as the streamed scene settles); while driving, one
  // face per frame as the car moves on. Vehicles are hidden from their own probe.
  const LQ = ctx.quality.settings.name;
  const locOn = LQ !== 'low';
  const locRT = locOn ? new THREE.WebGLCubeRenderTarget(256, { type: THREE.HalfFloatType, generateMipmaps: false }) : null;
  const locCam = locOn ? new THREE.CubeCamera(0.35, LQ === 'medium' ? 160 : 240, locRT) : null;
  let locPM = null;
  const loc = { ok: false, x: 0, z: 0, h: -99, face: -1, again: 0, step: LQ === 'medium' ? 70 : 40 };
  const withCapture = (hide, fn) => {
    const prevAuto = renderer.shadowMap.autoUpdate, prevNeed = renderer.shadowMap.needsUpdate;
    renderer.shadowMap.autoUpdate = false;
    renderer.shadowMap.needsUpdate = false;
    const vis = hide ? hide.visible : true, ac = renderer.autoClear;
    if (hide) hide.visible = false;
    // the sky comes from the atmosphere's own probe (no sun disc: a PMREM'd disc would wash every
    // rough reflection white); the dome is hidden for the capture
    const sc = ctx.engine.scene, dome = sc.getObjectByName('sky-dome'), bg = sc.background, env = ctx.sky?.envCube;
    const dv = dome ? dome.visible : false;
    if (env) {
      if (dome) dome.visible = false;
      sc.background = env;
    }
    renderer.autoClear = true;
    fn();
    renderer.autoClear = ac;
    if (env) {
      if (dome) dome.visible = dv;
      sc.background = bg;
    }
    if (hide) hide.visible = vis;
    renderer.shadowMap.autoUpdate = prevAuto;
    renderer.shadowMap.needsUpdate = prevNeed;
  };
  const locFull = (p, hide) => {
    loc.x = p.x;
    loc.z = p.z;
    loc.h = ctx.sky?.hours ?? 16;
    loc.face = -1;
    locCam.position.set(p.x, p.y, p.z);
    locCam.updateMatrixWorld();
    withCapture(hide, () => locCam.update(renderer, ctx.engine.scene));
    locPM = pmrem.fromCubemap(locRT.texture, locPM);
    loc.ok = true;
  };
  const locFace = (hide) => {
    if (locCam.coordinateSystem !== renderer.coordinateSystem) {
      locCam.coordinateSystem = renderer.coordinateSystem;
      locCam.updateCoordinateSystem();
    }
    const rt = renderer.getRenderTarget(), rf = renderer.getActiveCubeFace(), rm = renderer.getActiveMipmapLevel();
    withCapture(hide, () => {
      renderer.setRenderTarget(locRT, loc.face);
      renderer.render(ctx.engine.scene, locCam.children[loc.face]);
    });
    renderer.setRenderTarget(rt, rf, rm);
    if (++loc.face === 6) {
      loc.face = -1;
      locPM = pmrem.fromCubemap(locRT.texture, locPM);
    }
  };

  const extra = new Set();
  const api = {
    texture: null,
    /** Keep the local probe on the subject: p = {x, y, z}; cut = a view change or teleport. */
    local(p, dt, cut, hide) {
      if (!locOn || !p) return;
      if (cut || !loc.ok) {
        locFull(p, hide);
        loc.again = 0.6;
        return;
      }
      if (loc.again > 0 && (loc.again -= dt) <= 0) {
        locFull(p, hide);
        return;
      }
      if (loc.face < 0) {
        const h = ctx.sky?.hours ?? 16;
        if (Math.hypot(p.x - loc.x, p.z - loc.z) < loc.step && Math.abs(h - loc.h) < 0.2) return;
        loc.x = p.x;
        loc.z = p.z;
        loc.h = h;
        loc.face = 0;
        locCam.position.set(p.x, p.y, p.z);
        locCam.updateMatrixWorld();
      }
      locFace(hide);
    },
    register(m) {
      extra.add(m);
      if (api.texture) m.envMap = api.texture;
    },
    update(force = false) {
      const s = ctx.sky;
      // glass reflection gradient follows the live sky every frame (cheap uniforms)
      const gu = materials.glassUniforms;
      if (gu) {
        const fog = ctx.engine.scene.fog;
        const hz = fog ? fog.color : _c.setRGB(0.7, 0.75, 0.82);
        gu.uGlassHor.value.copy(hz).multiplyScalar(1.05);
        gu.uGlassZen.value.copy(hz).multiply(_sun.setRGB(0.55, 0.72, 1.05));
        gu.uGlassGnd.value.copy(hz).multiplyScalar(0.12);
      }
      // street probe: the live sky cube (atmosphere) as background + skyline ring + ground, rebuilt
      // when the sky changes. The paint base layer keeps inheriting scene.environment (envMap null);
      // its clear coat, glass, trim, wheels and the far LOD reflect the probe.
      const h = s?.hours ?? 16, cover = s?.weather?.cover ?? 0;
      const src = s?.envCube || null;
      if (force || !pm || Math.abs(h - last.h) > 0.08 || Math.abs(cover - last.cover) > 0.04 || src !== last.src) {
        last.h = h;
        last.cover = cover;
        last.src = src;
        build();
      }
      // the street probe feeds only the clear coat's flank reflections; glass, trim, wheels, the far
      // LOD and the coat's up-facing half keep the clean sky probe (no canopy smears on windows)
      materials.ccEnv.uCCEnv.value = loc.ok && locPM ? locPM.texture : pm.texture;
      materials.ccEnv.uCCSky.value = pm.texture;
      materials.ccEnv.uCCEnvOn.value = 1;
      const target = pm.texture;
      const envI = ctx.engine.scene.environment ? ctx.engine.scene.environmentIntensity ?? 1 : 1;
      for (const m of [...materials.envTargets, ...extra]) {
        if (m.userData.envBase == null) m.userData.envBase = m.envMapIntensity;
        m.envMapIntensity = m.userData.envBase * envI;
      }
      if (target !== api.texture || force) {
        api.texture = target;
        for (const m of [...materials.envTargets, ...extra]) {
          m.envMap = target;
          m.needsUpdate = true;
        }
      }
    },
    dispose() {
      pm?.dispose();
      locPM?.dispose();
      locRT?.dispose();
      cubeRT.dispose();
      ftex.dispose();
      ringGeo.dispose();
      ground.geometry.dispose();
      facadeTex.dispose();
      litTex.dispose();
      for (const m of [facadeMat, litMat, groundMat]) m.dispose();
      pmrem.dispose();
    },
  };
  return api;
}

function mergeBoxes(list) {
  let nv = 0, ni = 0;
  for (const g of list) {
    nv += g.attributes.position.count;
    ni += g.index.count;
  }
  const pos = new Float32Array(nv * 3), uv = new Float32Array(nv * 2), col = new Float32Array(nv * 3), idx = new Uint32Array(ni);
  let ov = 0, oi = 0;
  for (const g of list) {
    pos.set(g.attributes.position.array, ov * 3);
    uv.set(g.attributes.uv.array, ov * 2);
    col.set(g.attributes.color.array, ov * 3);
    const src = g.index.array;
    for (let k = 0; k < src.length; k++) idx[oi + k] = src[k] + ov;
    ov += g.attributes.position.count;
    oi += src.length;
  }
  const out = new THREE.BufferGeometry();
  out.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  out.setAttribute('uv', new THREE.BufferAttribute(uv, 2));
  out.setAttribute('color', new THREE.BufferAttribute(col, 3));
  out.setIndex(new THREE.BufferAttribute(idx, 1));
  return out;
}

/** 64x64 tile: one 3.2 m bay x 3.4 m floor. Facade = light wall + dark glazing; lit = warm windows at night. */
function windowsTexture(lit) {
  const c = document.createElement('canvas');
  c.width = c.height = 64;
  const g = c.getContext('2d');
  g.fillStyle = lit ? '#000' : '#d8d4cc';
  g.fillRect(0, 0, 64, 64);
  if (lit) {
    g.fillStyle = '#ffe0a8';
    g.fillRect(10, 12, 44, 34);
  } else {
    g.fillStyle = '#2a3138';
    g.fillRect(10, 12, 44, 34);
    g.fillStyle = '#56606a';
    g.fillRect(10, 12, 44, 8);
  }
  const t = new THREE.CanvasTexture(c);
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.colorSpace = THREE.SRGBColorSpace;
  return t;
}
