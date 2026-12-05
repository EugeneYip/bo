import * as THREE from 'three';
import { detailAtlas, lightsAtlas, blobTexture } from './textures.js';

// Vehicle materials. Per-instance data arrives as InstancedBufferAttributes shared by every part of
// a (type, LOD) batch:
//   aPaint vec4  rgb paint colour, a = metalness
//   aMisc  vec4  x = licence plate cell, y = dirt, z = spare, w = seed
//   aLight vec4  x = headlights, y = brake, z = indicator bits (1 L, 2 R), w = misc bits
//                (1 reverse, 2 police A, 4 police B, 8 roof sign, 16 engine off)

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

export function createVehicleMaterials(ctx) {
  const detail = detailAtlas();
  const la = lightsAtlas();
  const mats = {};

  // ---- car paint: clearcoat over a tinted base; livery alpha decides what takes the paint colour
  mats.makePaint = (livery) => {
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
      inject(sh, {
        vsHead: PAINT_VS[0],
        vsMain: PAINT_VS[1],
        fsHead: 'varying vec4 vPaint;\nvarying vec4 vMisc;\n',
        replace: [
          ['fs', '#include <map_fragment>', `#include <map_fragment>
float pMask = 1.0;
#ifdef USE_MAP
pMask = sampledDiffuseColor.a;
#endif
diffuseColor.rgb *= mix(vec3(1.0), vPaint.rgb, pMask);
diffuseColor.rgb = mix(diffuseColor.rgb, diffuseColor.rgb * vec3(0.55, 0.5, 0.45), vMisc.y * (1.0 - smoothstep(0.0, 0.6, vColor.r - 0.4)));
diffuseColor.a = 1.0;`],
          ['fs', '#include <metalnessmap_fragment>', `#include <metalnessmap_fragment>
metalnessFactor = vPaint.a * pMask;`],
          ['fs', '#include <roughnessmap_fragment>', `#include <roughnessmap_fragment>
roughnessFactor = mix(0.55, roughnessFactor, pMask) + vPaint.a * 0.08;`],
          // ground occlusion: reflections that point below the horizon see dark asphalt, not sky
          ['fs', '#include <lights_fragment_maps>', `#include <lights_fragment_maps>
{
  vec3 gRw = inverseTransformDirection(reflect(-geometryViewDir, geometryNormal), viewMatrix);
  float gOcc = clamp(1.0 + gRw.y * 2.2, 0.1, 1.0);
  radiance *= gOcc;
  #ifdef USE_CLEARCOAT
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
  mats.glass = new THREE.MeshStandardMaterial({ color: 0x0b1015, roughness: 0.02, metalness: 0.0, transparent: true, opacity: 0.42, envMapIntensity: 1.6 });
  mats.glass.onBeforeCompile = (sh) => {
    inject(sh, {
      replace: [['fs', '#include <opaque_fragment>', `float vfres = pow(1.0 - clamp(abs(dot(normalize(normal), normalize(vViewPosition))), 0.0, 1.0), 3.0);
gl_FragColor = vec4(outgoingLight, mix(diffuseColor.a, 1.0, vfres * 0.85));`]],
    });
  };
  mats.glass.customProgramCacheKey = () => 'veh-glass';

  // ---- detail atlas (trim, tyres, rims, plates, interior)
  mats.detail = new THREE.MeshStandardMaterial({ map: detail.map, roughnessMap: detail.orm, metalnessMap: detail.orm, roughness: 1, metalness: 1, vertexColors: true, envMapIntensity: 1.0 });
  mats.detail.onBeforeCompile = (sh) => {
    inject(sh, {
      vsHead: 'attribute vec4 aMisc;\n',
      replace: [['vs', '#include <uv_vertex>', `#include <uv_vertex>
{
  vec2 dUv = uv;
  if (dUv.x > 1.5) {
    dUv.x -= 2.0;
    float pc = aMisc.x;
    dUv += vec2(mod(pc, 4.0) * 0.25, floor(pc / 4.0) * 0.125);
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
  mats.lights = new THREE.MeshStandardMaterial({ map: la.map, emissiveMap: la.emissive, emissive: 0xffffff, roughness: 0.16, metalness: 0.0, envMapIntensity: 0.55 });
  mats.lights.onBeforeCompile = (sh) => {
    inject(sh, {
      vsHead: 'attribute vec4 aLight;\nvarying vec4 vLight;\nvarying float vSideX;\n',
      vsMain: 'vLight = aLight;\nvSideX = position.x;\n',
      fsHead: 'varying vec4 vLight;\nvarying float vSideX;\n',
      replace: [['fs', '#include <emissivemap_fragment>', `#include <emissivemap_fragment>
{
  float band = floor((1.0 - vEmissiveMapUv.y) * 8.0);
  float lu = vEmissiveMapUv.x;
  float head = vLight.x, brake = vLight.y, ind = vLight.z, misc = vLight.w;
  float indL = mod(ind, 2.0), indR = mod(floor(ind / 2.0), 2.0);
  float rev = mod(misc, 2.0), polA = mod(floor(misc / 2.0), 2.0), polB = mod(floor(misc / 4.0), 2.0);
  float sgn = mod(floor(misc / 8.0), 2.0), off = mod(floor(misc / 16.0), 2.0);
  float myInd = vSideX < 0.0 ? indL : indR;
  float k = 0.0;
  if (band < 0.5) k = mix(0.18, 5.0, head);
  else if (band < 1.5) k = 2.6;
  else if (band < 2.5) k = myInd * 6.0;
  else if (band < 3.5) k = 0.2 + head * 0.6 + brake * 1.2;
  else if (band < 4.5) k = brake * 1.8;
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
  // keep red lamps red through the filmic tone curve (bright reds drift toward orange)
  if (band > 2.5 && band < 4.5) totalEmissiveRadiance *= vec3(1.0, 0.35, 0.4);
}`]],
    });
  };
  mats.lights.customProgramCacheKey = () => 'veh-lights';

  // ---- far LOD: vertex colours; pure-white vertices take the instance paint
  mats.lod1 = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.3, metalness: 0.1, envMapIntensity: 1.0 });
  mats.lod1.onBeforeCompile = (sh) => {
    inject(sh, {
      vsHead: 'attribute vec4 aPaint;\nvarying vec4 vPaint;\n',
      vsMain: 'vPaint = aPaint;\n',
      fsHead: 'varying vec4 vPaint;\n',
      replace: [['fs', '#include <color_fragment>', `float tintM = step(2.985, vColor.r + vColor.g + vColor.b);
#include <color_fragment>
diffuseColor.rgb = mix(diffuseColor.rgb, vPaint.rgb, tintM);`]],
    });
  };
  mats.lod1.customProgramCacheKey = () => 'veh-lod1';

  // ---- contact shadow blob
  mats.blob = new THREE.MeshBasicMaterial({ map: blobTexture(), color: 0x000000, transparent: true, opacity: 0.62, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -2 });

  mats.envTargets = [mats.glass, mats.detail, mats.wheel, mats.lights, mats.lod1];
  return mats;
}

/**
 * Vehicle reflection environment. Uses scene.environment when the atmosphere system provides one,
 * otherwise renders a small HDR equirect (sky gradient, sun, city skyline band, asphalt) into a PMREM
 * and refreshes it as the time of day changes.
 */
export function createVehicleEnv(ctx, materials) {
  const renderer = ctx.engine.renderer;
  const pmrem = new THREE.PMREMGenerator(renderer);
  let rt = null;
  let lastHour = -99;
  const W = 256, H = 128;
  const data = new Uint16Array(W * H * 4);
  const tex = new THREE.DataTexture(data, W, H, THREE.RGBAFormat, THREE.HalfFloatType);
  tex.mapping = THREE.EquirectangularReflectionMapping;
  tex.colorSpace = THREE.LinearSRGBColorSpace;
  tex.magFilter = THREE.LinearFilter;
  // deterministic skyline heights
  const sky = new Float32Array(W);
  let seed = 1337;
  const rnd = () => ((seed = (seed * 16807) % 2147483647) / 2147483647);
  for (let x = 0; x < W;) {
    const w = 2 + Math.floor(rnd() * 7), h = 0.02 + rnd() * rnd() * 0.16;
    for (let k = 0; k < w && x < W; k++, x++) sky[x] = h;
  }
  const extra = new Set();
  const toHalf = THREE.DataUtils.toHalfFloat;
  const ONE = toHalf(1);

  function build() {
    const s = ctx.sky;
    const day = s ? 1 - s.nightFactor : 1;
    const sd = s ? s.sunDir : new THREE.Vector3(0.3, 0.6, 0.4);
    const warm = 1 - THREE.MathUtils.smoothstep(sd.y, 0.02, 0.4);
    const zen = [0.05 + 0.13 * day, 0.07 + 0.28 * day, 0.14 + 0.62 * day];
    const hor = [0.06 + (0.75 + 0.25 * warm) * day, 0.07 + (0.74 - 0.08 * warm) * day, 0.1 + (0.78 - 0.3 * warm) * day];
    const ground = [0.05 + 0.1 * day, 0.05 + 0.095 * day, 0.055 + 0.09 * day];
    const city = [0.04 + 0.22 * day, 0.04 + 0.21 * day, 0.05 + 0.22 * day];
    const sunCol = [1, 0.85 - 0.3 * warm, 0.7 - 0.45 * warm];
    const sunI = 30 * THREE.MathUtils.smoothstep(sd.y, -0.03, 0.08);
    for (let y = 0; y < H; y++) {
      const v = 1 - (y + 0.5) / H; // 1 top .. 0 bottom
      const el = (v - 0.5) * Math.PI; // elevation
      for (let x = 0; x < W; x++) {
        const az = ((x + 0.5) / W) * Math.PI * 2;
        const dx = Math.cos(el) * Math.sin(az), dy = Math.sin(el), dz = Math.cos(el) * Math.cos(az);
        let r, g, b;
        if (el < 0) {
          const k = Math.min(1, -el * 3);
          r = THREE.MathUtils.lerp(hor[0] * 0.5, ground[0], k);
          g = THREE.MathUtils.lerp(hor[1] * 0.5, ground[1], k);
          b = THREE.MathUtils.lerp(hor[2] * 0.5, ground[2], k);
        } else {
          const k = Math.pow(Math.min(1, el / (Math.PI / 2)), 0.5);
          r = THREE.MathUtils.lerp(hor[0], zen[0], k);
          g = THREE.MathUtils.lerp(hor[1], zen[1], k);
          b = THREE.MathUtils.lerp(hor[2], zen[2], k);
          if (el < sky[x] * 1.6) {
            r = city[0];
            g = city[1];
            b = city[2];
            // lit windows at night
            if (day < 0.6 && ((x * 7 + y * 13) % 11) === 0) {
              r += 1.2 * (1 - day);
              g += 0.9 * (1 - day);
              b += 0.5 * (1 - day);
            }
          }
        }
        const cs = dx * sd.x + dy * sd.y + dz * sd.z;
        if (cs > 0) {
          const glow = Math.pow(cs, 8) * 0.8 * day + Math.pow(cs, 600) * sunI;
          r += sunCol[0] * glow;
          g += sunCol[1] * glow;
          b += sunCol[2] * glow;
        }
        const i = (y * W + x) * 4;
        data[i] = toHalf(r);
        data[i + 1] = toHalf(g);
        data[i + 2] = toHalf(b);
        data[i + 3] = ONE;
      }
    }
    tex.needsUpdate = true;
    const next = pmrem.fromEquirectangular(tex);
    if (rt) rt.dispose();
    rt = next;
  }

  const api = {
    texture: null,
    register(m) {
      extra.add(m);
      if (api.texture !== undefined) m.envMap = api.texture;
    },
    update(force = false) {
      const se = ctx.engine.scene.environment;
      let target;
      if (se) target = null; // inherit scene.environment
      else {
        const h = ctx.sky?.hours ?? 16;
        if (force || !rt || Math.abs(h - lastHour) > 0.25) {
          lastHour = h;
          build();
        }
        target = rt.texture;
      }
      if (target !== api.texture || force) {
        api.texture = target;
        for (const m of materials.envTargets) {
          m.envMap = target;
          m.needsUpdate = true;
        }
        for (const m of extra) {
          m.envMap = target;
          m.needsUpdate = true;
        }
      }
    },
    dispose() {
      rt?.dispose();
      tex.dispose();
      pmrem.dispose();
    },
  };
  return api;
}
