import * as THREE from 'three';

// Shared materials for street props.
//
// PropMaterial: MeshStandardMaterial driven by per-vertex `color` + `surf` attributes (see kit.js) so
// every prop model is a single draw call. Adds procedural micro-detail (paint grime, roughness
// breakup, subtle bump), emissive channels (lamp glass at night, signal lenses driven by a
// per-instance `iState` attribute, backlit panels) and a cheap fresnel sheen for glass.
//
// All prop materials share one uniform block (PROP_UNIFORMS) updated once per frame.

export const PROP_UNIFORMS = {
  uNight: { value: 0 },
  uTime: { value: 0 },
  uLampColor: { value: new THREE.Color(0xffa957) }, // 2700K
  uLampGain: { value: 4.2 },
  uSignalGain: { value: 3.4 },
  uSkyColor: { value: new THREE.Color(0.55, 0.68, 0.85) },
  // occluder fade: props between the camera and the player, close to the lens, dither out
  uFadeCam: { value: new THREE.Vector3() },
  uFadeTgt: { value: new THREE.Vector3() },
  uFadeOn: { value: 0 },
  // street-light switch-on: photocells light the globes from late golden hour, before full night
  uLamp: { value: 0 },
};

const NOISE_GLSL = /* glsl */ `
float pHash3(vec3 p) {
  p = fract(p * 0.3183099 + 0.1);
  p *= 17.0;
  return fract(p.x * p.y * p.z * (p.x + p.y + p.z));
}
float pNoise3(vec3 x) {
  vec3 i = floor(x);
  vec3 f = fract(x);
  f = f * f * (3.0 - 2.0 * f);
  return mix(mix(mix(pHash3(i), pHash3(i + vec3(1.0, 0.0, 0.0)), f.x),
                 mix(pHash3(i + vec3(0.0, 1.0, 0.0)), pHash3(i + vec3(1.0, 1.0, 0.0)), f.x), f.y),
             mix(mix(pHash3(i + vec3(0.0, 0.0, 1.0)), pHash3(i + vec3(1.0, 0.0, 1.0)), f.x),
                 mix(pHash3(i + vec3(0.0, 1.0, 1.0)), pHash3(i + vec3(1.0, 1.0, 1.0)), f.x), f.y), f.z);
}
`;

/**
 * @param {object} opts
 * @param {boolean} opts.state  instances carry an `iState` float (signal heads / ped heads)
 * @param {boolean} opts.transparent  glass-like translucent variant (bus shelters)
 */
export function createPropMaterial({ state = false, transparent = false, fade = false, name = 'prop' } = {}) {
  const m = new THREE.MeshStandardMaterial({
    vertexColors: true,
    roughness: 1,
    metalness: 0,
    transparent,
    depthWrite: !transparent,
    side: transparent ? THREE.DoubleSide : THREE.FrontSide,
  });
  m.name = name;
  if (transparent) m.opacity = 0.35;
  m.defines = {};
  if (state) m.defines.PROP_STATE = '';
  if (transparent) m.defines.PROP_GLASS_PASS = '';
  if (fade) m.defines.PROP_FADE = '';
  m.onBeforeCompile = (shader) => {
    Object.assign(shader.uniforms, PROP_UNIFORMS);
    shader.vertexShader = shader.vertexShader
      .replace(
        '#include <common>',
        /* glsl */ `#include <common>
attribute vec4 surf;
varying vec4 vSurf;
varying vec3 vObj;
varying vec3 vPropW;
varying float vSeed;
#ifdef PROP_STATE
attribute float iState;
varying float vState;
#endif`,
      )
      .replace(
        '#include <begin_vertex>',
        /* glsl */ `#include <begin_vertex>
vSurf = surf;
vObj = position;
#ifdef USE_INSTANCING
vPropW = (modelMatrix * instanceMatrix * vec4(transformed, 1.0)).xyz;
vSeed = fract(sin(dot(instanceMatrix[3].xz, vec2(12.9898, 78.233))) * 43758.5453);
#else
vPropW = (modelMatrix * vec4(transformed, 1.0)).xyz;
vSeed = 0.5;
#endif
#ifdef PROP_STATE
vState = iState;
#endif`,
      );
    shader.fragmentShader = shader.fragmentShader
      .replace(
        '#include <common>',
        /* glsl */ `#include <common>
uniform float uNight;
uniform float uTime;
uniform vec3 uLampColor;
uniform float uLampGain;
uniform float uSignalGain;
uniform vec3 uSkyColor;
uniform vec3 uFadeCam;
uniform vec3 uFadeTgt;
uniform float uFadeOn;
uniform float uLamp;
varying vec4 vSurf;
varying vec3 vObj;
varying vec3 vPropW;
varying float vSeed;
float pBayer2(vec2 a) { a = floor(a); return fract(dot(a, vec2(0.5, a.y * 0.75))); }
float pBayer4(vec2 a) { return pBayer2(0.5 * a) * 0.25 + pBayer2(a); }
#ifdef PROP_STATE
varying float vState;
#endif
${NOISE_GLSL}`,
      )
      .replace(
        '#include <color_fragment>',
        /* glsl */ `#include <color_fragment>
#ifdef PROP_FADE
if (uFadeOn > 0.5) {
  vec2 fSeg = uFadeTgt.xz - uFadeCam.xz;
  float fL2 = max(dot(fSeg, fSeg), 1e-4);
  vec2 fD = vPropW.xz - uFadeCam.xz;
  float fT = dot(fD, fSeg) / fL2;
  float fLat = length(fD - fSeg * clamp(fT, 0.0, 1.0));
  float fade = (1.0 - smoothstep(0.75, 1.5, fLat)) * (1.0 - smoothstep(2.6, 3.8, length(fD)))
             * step(-0.35, fT * sqrt(fL2)) * step(fT, 0.9);
  if (fade * 0.9 > pBayer4(gl_FragCoord.xy) + 0.02) discard;
}
#endif
float pStone = step(1.5, vSurf.w);
float pMason = step(3.5, vSurf.w);
float grime = vSurf.w - 2.0 * pStone - 2.0 * pMason;
float pn1 = pNoise3(vObj * 7.0 + vSeed * 37.0);
float pn2 = pNoise3(vObj * 31.0 + 3.7);
float pLow = 1.0 - smoothstep(0.0, 0.55, vObj.y);
float pStreak = pNoise3(vec3(vObj.x * 22.0, vObj.y * 2.5, vObj.z * 22.0) + vSeed * 11.0);
float pDirt = clamp((pn1 - 0.35) * 0.6 + pLow * 0.45 + (pStreak - 0.5) * 0.25, 0.0, 1.0);
diffuseColor.rgb *= mix(vec3(1.0), mix(vec3(1.03, 1.02, 1.0), vec3(0.62, 0.56, 0.48), pDirt), grime * 0.85);
diffuseColor.rgb *= 1.0 + (vSeed - 0.5) * 0.1 * grime;
// granite grain: dense black mica flecks, milky feldspar, faint warm grains, cloudy mottling.
// Grain contrast fades out once it would alias (the average tone is kept).
float pGrain = 0.0;
float pMica = 0.0;
if (pStone > 0.5) {
  vec3 gp = vObj * 150.0;
  float gA = clamp(1.6 - length(fwidth(gp)) * 0.9, 0.0, 1.0);
  float g1 = pNoise3(gp);
  float g2 = pNoise3(gp * 0.83 + 17.3);
  float g3 = pNoise3(gp * 0.6 + 41.9);
  float cloud = pNoise3(vObj * 2.3 + 5.0) * 0.6 + pNoise3(vObj * 9.0) * 0.4;
  pMica = smoothstep(0.63, 0.7, g1) * gA;
  float spar = smoothstep(0.62, 0.7, g2) * gA;
  float warm = smoothstep(0.66, 0.72, g3) * gA;
  vec3 c = diffuseColor.rgb * (0.95 + cloud * 0.1);
  c *= mix(1.0, 0.96, 1.0 - gA); // keep the mean tone when grain fades
  c = mix(c, c * vec3(0.42, 0.42, 0.44), pMica * 0.55);
  c = mix(c, min(c * 1.2 + vec3(0.04), vec3(1.0)), spar * 0.55);
  c = mix(c, c * vec3(1.12, 0.98, 0.9), warm * 0.6);
  // coarser fleck band so the stone still reads speckled at mid range
  vec3 gq = vObj * 46.0;
  float gB = clamp(1.6 - length(fwidth(gq)) * 0.9, 0.0, 1.0);
  float m2 = smoothstep(0.64, 0.7, pNoise3(gq + 3.1)) * gB * (1.0 - gA * 0.6);
  c = mix(c, c * 0.62, m2 * 0.2);
  pGrain = (pMica - spar * 0.5) * 0.5 + g2 * 0.25 + cloud * 0.25;
  if (pMason > 0.5) {
    // ashlar courses on vertical faces: staggered blocks, tinted per block, recessed joints
    vec3 on = cross(dFdx(vObj), dFdy(vObj));
    on /= max(length(on), 1e-6);
    if (abs(on.y) < 0.7) {
      float u = abs(on.x) > abs(on.z) ? vObj.z : vObj.x;
      float row = floor(vObj.y / 0.38);
      float uu = u / 0.76 + row * 0.5;
      float col = floor(uu);
      vec2 f = vec2(fract(uu) * 0.76, fract(vObj.y / 0.38) * 0.38);
      float jd = min(min(f.x, 0.76 - f.x), min(f.y, 0.38 - f.y));
      float jw = 0.011 + length(fwidth(vObj)) * 0.6;
      float joint = (1.0 - smoothstep(jw * 0.5, jw, jd)) * clamp(1.4 - length(fwidth(vObj)) * 14.0, 0.0, 1.0);
      float tint = fract(sin(dot(vec2(row, col), vec2(12.9898, 78.233))) * 43758.5453);
      c *= 0.9 + tint * 0.17;
      c = mix(c, c * 0.5, joint * 0.8);
      pGrain = pGrain * 0.6 - joint * 0.8 + smoothstep(0.0, 0.06, jd) * 0.15;
    }
  }
  diffuseColor.rgb = c;
}
float pCh = vSurf.z;`,
      )
      .replace(
        '#include <roughnessmap_fragment>',
        /* glsl */ `float roughnessFactor = clamp(vSurf.x + ((pn2 - 0.5) * 0.22 + pDirt * 0.25) * grime - pMica * 0.35, 0.03, 1.0);`,
      )
      .replace('#include <metalnessmap_fragment>', /* glsl */ `float metalnessFactor = vSurf.y * (1.0 - pDirt * 0.5 * grime);`)
      .replace(
        '#include <normal_fragment_maps>',
        /* glsl */ `#include <normal_fragment_maps>
{
  float bumpFade = (1.0 - smoothstep(4.0, 22.0, length(vViewPosition))) * max(grime, pStone * 0.8);
  if (bumpFade > 0.01) {
    float h = mix(pNoise3(vObj * 85.0) * 0.6 + pn2 * 0.4, pGrain * 0.3, pStone);
    vec3 vSigmaX = normalize(dFdx(-vViewPosition));
    vec3 vSigmaY = normalize(dFdy(-vViewPosition));
    vec3 R1 = cross(vSigmaY, normal);
    vec3 R2 = cross(normal, vSigmaX);
    float fDet = dot(vSigmaX, R1);
    vec2 dH = vec2(dFdx(h), dFdy(h)) * 0.35 * bumpFade;
    vec3 vGrad = sign(fDet) * (dH.x * R1 + dH.y * R2);
    normal = normalize(abs(fDet) * normal - vGrad);
  }
}`,
      )
      .replace(
        '#include <emissivemap_fragment>',
        /* glsl */ `#include <emissivemap_fragment>
if (pCh > 0.5) {
  vec3 pV = normalize(vViewPosition);
  float pFres = pow(1.0 - clamp(abs(dot(normal, pV)), 0.0, 1.0), 3.0);
  if (pCh < 1.5) {
    // lamp glass. By day: ribbed clear glass (darker body seen through, sky caught in the rim,
    // the pale lamp inside showing at the centre). Dusk and night: glowing warm, hotter at the centre.
    float pDay = 1.0 - uLamp;
    float pCore = 1.0 - pFres;
    float pRib = 0.5 + 0.5 * sin(atan(vObj.z, vObj.x) * 26.0 + vObj.y * 3.0);
    float pBulb = smoothstep(0.5, 0.92, pCore) * smoothstep(0.0, 0.5, pCore);
    vec3 pGlass = mix(vec3(0.3, 0.32, 0.33), vec3(0.8, 0.79, 0.74), 0.18 + 0.3 * pRib + 0.45 * pBulb);
    diffuseColor.rgb = mix(diffuseColor.rgb, pGlass, pDay);
    totalEmissiveRadiance += uSkyColor * (0.06 + pFres * 0.7) * pDay;
    totalEmissiveRadiance += vec3(1.0, 0.95, 0.86) * pBulb * 0.1 * pDay;
    float core = 0.65 + 0.35 * pCore;
    totalEmissiveRadiance += uLampColor * uLamp * uLampGain * core * (0.85 + 0.3 * pn1);
  } else if (pCh < 4.5) {
    float lens = pCh - 2.0;
    vec3 lc = lens < 0.5 ? vec3(1.0, 0.06, 0.02) : (lens < 1.5 ? vec3(1.0, 0.42, 0.02) : vec3(0.05, 1.0, 0.55));
    float lit = 0.0;
#ifdef PROP_STATE
    lit = abs(vState - lens) < 0.5 ? 1.0 : 0.0;
#endif
    diffuseColor.rgb = lc * 0.05 + vec3(0.01);
    totalEmissiveRadiance += lc * (lit * uSignalGain * (0.8 + 0.4 * (1.0 - pFres)) + 0.03);
    totalEmissiveRadiance += uSkyColor * pFres * 0.25;
  } else if (pCh < 6.5) {
    // pedestrian signal icons: 5 = hand (orange), 6 = walking figure (white); iState 1 = hand, 2 = walk
    float which = pCh < 5.5 ? 1.0 : 2.0;
    vec3 lc = which < 1.5 ? vec3(1.0, 0.38, 0.06) : vec3(0.9, 0.95, 1.0);
    float lit = 0.0;
#ifdef PROP_STATE
    lit = abs(vState - which) < 0.5 ? 1.0 : 0.0;
#endif
    diffuseColor.rgb = vec3(0.02);
    totalEmissiveRadiance += lc * (lit * uSignalGain * 0.8 + 0.015);
  } else if (pCh < 7.5) {
    totalEmissiveRadiance += diffuseColor.rgb * (0.25 + uNight * 2.2);
  } else if (pCh < 8.5) {
    // glass: fake sky reflection so panes read as glass without an environment map
    totalEmissiveRadiance += uSkyColor * (0.06 + pFres * 0.55) * (1.0 - uNight * 0.85);
  } else if (pCh > 9.5) {
    // plastic film: sky caught only where the folds turn away from the viewer
    totalEmissiveRadiance += uSkyColor * pFres * 0.32 * (1.0 - uNight * 0.85);
  } else {
    totalEmissiveRadiance += diffuseColor.rgb * 1.6;
  }
}`,
      );
  };
  m.customProgramCacheKey = () => `wfb-prop-v5-${state ? 's' : ''}${transparent ? 't' : ''}${fade ? 'f' : ''}`;
  return m;
}

/**
 * Sign face material: atlas-mapped quads. Instances carry iUV (front rect) and iUVb (back rect),
 * geometry carries `side` (0 front, 1 back). Alpha-tested so octagons / roundels cut out cleanly.
 */
export function createSignMaterial(atlasTexture) {
  const m = new THREE.MeshStandardMaterial({
    map: atlasTexture,
    roughness: 0.42,
    metalness: 0.0,
    alphaTest: 0.5,
  });
  m.name = 'prop-sign';
  m.onBeforeCompile = (shader) => {
    Object.assign(shader.uniforms, PROP_UNIFORMS);
    shader.vertexShader = shader.vertexShader
      .replace(
        '#include <common>',
        /* glsl */ `#include <common>
attribute float side;
attribute vec4 iUV;
attribute vec4 iUVb;
varying float vGlow;`,
      )
      .replace(
        '#include <uv_vertex>',
        /* glsl */ `#include <uv_vertex>
{
  vec4 rr = side < 0.5 ? iUV : iUVb;
  vMapUv = rr.xy + uv * rr.zw;
  vGlow = 1.0 - side;
}`,
      );
    shader.fragmentShader = shader.fragmentShader
      .replace(
        '#include <common>',
        /* glsl */ `#include <common>
uniform float uNight;
varying float vGlow;`,
      )
      .replace(
        '#include <emissivemap_fragment>',
        /* glsl */ `#include <emissivemap_fragment>
// retroreflective sheeting: picks up headlights and street light at night
totalEmissiveRadiance += diffuseColor.rgb * uNight * 0.22 * vGlow;`,
      );
  };
  m.customProgramCacheKey = () => 'wfb-sign-v2';
  return m;
}

/** Backlit sign panels (station names, shelter ads): atlas mapped, emissive at night. */
export function createPanelMaterial(atlasTexture) {
  const m = new THREE.MeshStandardMaterial({ map: atlasTexture, roughness: 0.25, metalness: 0, alphaTest: 0.5 });
  m.name = 'prop-panel';
  m.onBeforeCompile = (shader) => {
    Object.assign(shader.uniforms, PROP_UNIFORMS);
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', /* glsl */ `#include <common>
attribute float side;
attribute vec4 iUV;
attribute vec4 iUVb;`)
      .replace('#include <uv_vertex>', /* glsl */ `#include <uv_vertex>
{
  vec4 rr = side < 0.5 ? iUV : iUVb;
  vMapUv = rr.xy + uv * rr.zw;
}`);
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', /* glsl */ `#include <common>
uniform float uNight;`)
      .replace('#include <emissivemap_fragment>', /* glsl */ `#include <emissivemap_fragment>
totalEmissiveRadiance += diffuseColor.rgb * (0.18 + uNight * 1.6);`);
  };
  m.customProgramCacheKey = () => 'wfb-panel-v1';
  return m;
}

/** Additive warm light pool on the ground under street lamps (night only). */
export function createLightPoolMaterial() {
  const m = new THREE.ShaderMaterial({
    uniforms: {
      ...THREE.UniformsUtils.clone(THREE.UniformsLib.fog),
      uNight: PROP_UNIFORMS.uNight,
      uColor: { value: new THREE.Color(0xffad5c) },
      uGain: { value: 0.55 },
    },
    vertexShader: /* glsl */ `
      attribute vec4 iCurbA; // curb A: direction to road (xz), distance / radius, keep side (-1 walk, +1 road, 0 all)
      attribute vec4 iCurbB; // curb B: direction, distance / radius, enabled
      varying vec2 vUv;
      varying vec2 vLocal;
      varying vec4 vCurbA;
      varying vec4 vCurbB;
      varying float vSeed;
      #include <common>
      #include <fog_pars_vertex>
      void main() {
        vUv = uv * 2.0 - 1.0;
        vLocal = position.xz * 2.0;
        vCurbA = iCurbA;
        vCurbB = iCurbB;
        vec4 wp = instanceMatrix * vec4(position, 1.0);
        vSeed = fract(sin(dot(instanceMatrix[3].xz, vec2(12.9898, 78.233))) * 43758.5453);
        vec4 mvPosition = viewMatrix * modelMatrix * wp;
        gl_Position = projectionMatrix * mvPosition;
        #include <fog_vertex>
      }`,
    fragmentShader: /* glsl */ `
      uniform float uNight;
      uniform vec3 uColor;
      uniform float uGain;
      varying vec2 vUv;
      varying vec2 vLocal;
      varying vec4 vCurbA;
      varying vec4 vCurbB;
      varying float vSeed;
      #include <common>
      #include <fog_pars_fragment>
      void main() {
        float r = length(vUv);
        if (r > 1.0) discard;
        if (abs(vCurbA.w) > 0.5) {
          float sA = dot(vLocal, vCurbA.xy) - vCurbA.z;
          float sB = vCurbB.w > 0.5 ? dot(vLocal, vCurbB.xy) - vCurbB.z : -1.0;
          float onRoad = max(sA, sB);
          if (onRoad * vCurbA.w < 0.0) discard;
        }
        float core = exp(-r * r * 3.2);
        float rim = smoothstep(1.0, 0.55, r);
        float a = (core * 0.85 + 0.15 * rim) * rim * uNight * uGain * (0.85 + 0.3 * vSeed);
        vec3 col = uColor * a;
        #ifdef USE_FOG
          // run the shared fog chunk on black and on white: (white - black) = 1 - fogFactor
          gl_FragColor = vec4(0.0, 0.0, 0.0, 1.0);
          #include <fog_fragment>
          vec3 fogBlack = gl_FragColor.rgb;
          gl_FragColor = vec4(1.0);
          #include <fog_fragment>
          col *= clamp(gl_FragColor.rgb - fogBlack, 0.0, 1.0);
        #endif
        gl_FragColor = vec4(col, 1.0);
      }`,
    transparent: true,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
    polygonOffset: true,
    polygonOffsetFactor: -2,
    polygonOffsetUnits: -2,
    fog: true,
  });
  m.name = 'prop-lightpool';
  return m;
}

/** Sign quad geometry: a front face (facing -z) and a back face (facing +z) with a `side` attribute. */
export function signQuadGeometry() {
  const front = new THREE.PlaneGeometry(1, 1).rotateY(Math.PI).translate(0, 0, -0.004);
  const back = new THREE.PlaneGeometry(1, 1).translate(0, 0, 0.004);
  const g = new THREE.BufferGeometry();
  const pos = [], nor = [], uv = [], side = [], idx = [];
  let base = 0;
  for (const [geo, s] of [[front, 0], [back, 1]]) {
    const p = geo.attributes.position, n = geo.attributes.normal, u = geo.attributes.uv;
    for (let i = 0; i < p.count; i++) {
      pos.push(p.getX(i), p.getY(i), p.getZ(i));
      nor.push(n.getX(i), n.getY(i), n.getZ(i));
      uv.push(u.getX(i), u.getY(i));
      side.push(s);
    }
    for (let i = 0; i < geo.index.count; i++) idx.push(geo.index.getX(i) + base);
    base += p.count;
  }
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('normal', new THREE.Float32BufferAttribute(nor, 3));
  g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
  g.setAttribute('side', new THREE.Float32BufferAttribute(side, 1));
  g.setIndex(idx);
  g.computeBoundingSphere();
  return g;
}
