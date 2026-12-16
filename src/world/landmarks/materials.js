import * as THREE from 'three';
import { loadPBR } from '../../core/assets.js';
import { windowAtlas, noiseNormal, patinaMap, fallbackSkyEquirect, louverTexture, blindAtlas, blindGlow, brickMaps, ashlarMap, goldLeafMaps, formConcreteMaps, gildMaps } from './textures.js';
import { stoneMaps, STONES } from './stone.js';

// Landmark material library. One shared instance per material name; builders refer to materials by
// name and may register landmark-specific variants with lib.define(name, def).
//
// All materials get a small shader patch (see patch()) that adds:
//   * macro albedo variation from world-space noise (breaks texture tiling at distance)
//   * night floodlighting: emissive = albedo * flood colour * night * height falloff, which reads as
//     uplighting on facades and domes without any real light sources (zero extra lights)
//   * day/night emissive scaling (windows, clocks, neon only glow when the sky is dark)
// Shared uniforms NIGHT / TIME are driven by the landmarks system every frame.

export const NIGHT = { value: 0 };
export const TIME = { value: 0 };

// def fields: pbr (Poly Haven id), arm (has ARM map), scale (metres per texture repeat), color,
// rough, metal, macro (albedo variation), flood {color, intensity, y0, y1, top}, emissive, emDay,
// win (window atlas style), uv ('box'|'keep'), ao (vertex AO), envBoost, side, transparent...
const DEFS = {
  brick: { proc: 'brick', scale: 4.2, rgb: [1.3, 1.12, 1.06], rough: 0.88, macro: 0.2, normalScale: 1.1, grime: 0.22 },
  brickOld: { proc: 'brick', scale: 4.2, rgb: [1.08, 0.94, 0.88], rough: 0.9, macro: 0.24, normalScale: 1.0, grime: 0.2 },
  brickPale: { proc: 'brick', scale: 4.2, rgb: [1.55, 1.38, 1.26], rough: 0.88, macro: 0.12, normalScale: 0.8, grime: 0.1 },
  granite: { pbr: 'medieval_blocks_03', arm: true, scale: 3.4, rgb: [2.4, 2.35, 2.25], macro: 0.1, grime: 0.14, soilH: 1.6, splash: 0.45, splashH: 0.7 },
  graniteDark: { pbr: 'medieval_blocks_03', arm: true, scale: 3.4, rgb: [1.6, 1.58, 1.55], macro: 0.12, grime: 0.1, soilH: 1.6 },
  graniteWarm: { pbr: 'medieval_blocks_03', arm: true, scale: 3.4, rgb: [2.6, 2.2, 1.95], macro: 0.1, grime: 0.14, soilH: 1.6, splash: 0.45, splashH: 0.7 },
  limestone: { pbr: 'beige_wall_001', noDiff: true, proc: 'ashlar', scale: 9.6, color: 0xf1ebdf, rough: 0.82, macro: 0.12, grime: 0.2 },
  marble: { pbr: 'beige_wall_001', noDiff: true, proc: 'ashlar', scale: 9.6, color: 0xfaf8f4, rough: 0.5, macro: 0.12, grime: 0.12 },
  formConcrete: { proc: 'formconc', scale: 6, color: 0xdfe2e5, rough: 1, macro: 0.07, grime: 0.12 },
  whitePaint: { pbr: 'beige_wall_001', noDiff: true, scale: 3, color: 0xfdfcf8, rough: 0.5, macro: 0.03 },
  creamPaint: { pbr: 'beige_wall_001', noDiff: true, scale: 3, color: 0xf2e6cf, rough: 0.55, macro: 0.04 },
  concrete: { pbr: 'concrete_wall_008', arm: true, scale: 5, rgb: [1.32, 1.4, 1.72], macro: 0.1 },
  concreteWarm: { pbr: 'concrete_wall_008', arm: true, scale: 5, rgb: [1.3, 1.3, 1.4], macro: 0.12 },
  slate: { pbr: 'roof_slates_02', scale: 2.6, color: 0x8d939b, rough: 0.72, macro: 0.08 },
  clayTile: { pbr: 'clay_roof_tiles_02', scale: 2.4, color: 0xd09078, rough: 0.78, macro: 0.12 },
  wood: { pbr: 'wood_planks', scale: 3, color: 0xcdb89c, rough: 0.8 },
  woodDark: { pbr: 'wood_planks', scale: 3, color: 0x6f5a48, rough: 0.8 },
  cobble: { pbr: 'cobblestone_floor_04', scale: 2.4, color: 0xd8d2c8, rough: 0.9 },
  sandstone: { pbr: 'red_sandstone_wall', scale: 3.2, rgb: [1.5, 1.22, 1.02], rough: 0.92, macro: 0.12 },
  brownstone: { pbr: 'red_sandstone_wall', scale: 2.4, color: 0xa86650, rough: 0.9, macro: 0.12 },
  gold: { color: 0xf2ad3e, metal: 1, rough: 0.22, noise: 0.9, envBoost: 1.4, macro: 0.05 },
  goldLeaf: { proc: 'gold', scale: 1.6, color: 0xffc552, metal: 1, rough: 1.05, noise: 1.2, envBoost: 2.3, macro: 0.04, physical: { clearcoat: 0.3, clearcoatRoughness: 0.1 } },
  copper: { color: 0xffffff, map: 'patina', rough: 0.62, metal: 0.15, scale: 3, macro: 0.08 },
  bronze: { color: 0x6a6448, metal: 0.85, rough: 0.42, noise: 1.2, macro: 0.1 },
  iron: { color: 0x1d1e20, metal: 0.65, rough: 0.48 },
  steel: { color: 0x9aa2a9, metal: 0.85, rough: 0.32 },
  steelDark: { color: 0x3c4146, metal: 0.8, rough: 0.4 },
  greenSteel: { color: 0x1f4a35, metal: 0.35, rough: 0.5 },
  monsterGreen: { color: 0x2a5e3c, rough: 0.72, macro: 0.05 },
  cable: { color: 0xf7f7f4, metal: 0.3, rough: 0.28, emissive: 0xcfe2ff, emDay: 0, emIntensity: 1.6, minPx: 0.0007, baseR: 0.16 },
  glassBlue: { color: 0x6f8aa3, metal: 0.9, rough: 0.08, envBoost: 1.2 },
  glassDark: { color: 0x2a3540, metal: 0.6, rough: 0.12, skyGlass: true },
  black: { color: 0x141414, rough: 0.6 },
  hullBlack: { color: 0x121314, rough: 0.55, metal: 0.05 },
  white: { color: 0xf3f2ee, rough: 0.5 },
  red: { color: 0xa8231c, rough: 0.55 },
  yellow: { color: 0xf0c419, rough: 0.5 },
  sail: { color: 0xf1ebdf, rough: 0.85 },
  awnRed: { color: 0x9e2424, rough: 0.85, side: 'double' },
  awnGreen: { color: 0x1f5a3a, rough: 0.85, side: 'double' },
  awnNavy: { color: 0x1c2a4e, rough: 0.85, side: 'double' },
  rope: { color: 0x3a2d22, rough: 0.9 },
  water: { color: 0x2c4c5e, rough: 0.08, metal: 0.2 },
  lamp: { color: 0xfff3d6, emissive: 0xffd9a0, emDay: 0.15, emIntensity: 2.6, rough: 0.3 },
  lampRed: { color: 0xff3020, emissive: 0xff2010, emDay: 0.3, emIntensity: 4, rough: 0.4 },
  neonRed: { color: 0xc81e1e, emissive: 0xff1a12, emDay: 0.25, emIntensity: 3.2, rough: 0.35 },
  neonWhite: { color: 0xf4f4f4, emissive: 0xffffff, emDay: 0.15, emIntensity: 2.2, rough: 0.35 },
  neonBlue: { color: 0x1e3c9c, emissive: 0x2a5cff, emDay: 0.2, emIntensity: 2.6, rough: 0.35 },
  lampCool: { color: 0xf6f8ff, emissive: 0xeaf2ff, emDay: 0.0, emIntensity: 3.2, rough: 0.3 },
  winSash: { win: 'sash' },
  winSashDark: { win: 'sashDark' },
  winSteel: { win: 'steel' },
  blind: { tex: 'blinds', color: 0xffffff, rough: 0.92, ao: false, uv: 'keep', emissive: 0xffffff, emIntensity: 1.1, emDay: 0 }, // (lit from behind after dark: blindGlow)
  goldSmooth: { color: 0xf3c25e, metal: 1, rough: 0.3, envBoost: 2.2, macro: 0.025 },
  winFan: { win: 'fan' },
  winModern: { win: 'modern' },
  winOffice: { win: 'office' },
  winChurch: { win: 'church' },
  door: { win: 'door' },
  louver: { tex: 'louver', rough: 0.8, uv: 'keep', vertexColors: false },
};

export function createMaterialLibrary(ctx) {
  const defs = { ...DEFS };
  const mats = new Map();
  const glossy = []; // materials that need an environment map
  let fallbackEnv = null;
  const scene = ctx.engine.scene;

  function envFor(def) {
    if (scene.environment) return null;
    if (!fallbackEnv) {
      const pm = new THREE.PMREMGenerator(ctx.engine.renderer);
      const eq = fallbackSkyEquirect();
      eq.mapping = THREE.EquirectangularReflectionMapping;
      fallbackEnv = pm.fromEquirectangular(eq).texture;
      eq.dispose();
      pm.dispose();
    }
    return fallbackEnv;
  }

  function create(name) {
    const d = defs[name];
    if (!d) throw new Error(`[landmarks] unknown material ${name}`);
    let m;
    let stoneSet = null;
    if (d.custom) {
      m = d.custom();
    } else {
      const p = { color: d.color ?? 0xffffff, roughness: d.rough ?? 1, metalness: d.metal ?? 0, vertexColors: d.vertexColors !== false };
      if (d.pbr) {
        const set = loadPBR(d.pbr, { maps: d.arm ? ['diff', 'nor_gl', 'arm'] : d.noDiff ? ['nor_gl'] : ['diff', 'nor_gl'] });
        Object.assign(p, set);
        if (d.arm) {
          p.roughness = d.rough ?? 1;
          p.metalness = 0;
          delete p.metalnessMap;
          p.aoMapIntensity = 0.8;
        }
        p.normalScale = new THREE.Vector2(d.normalScale ?? 1, d.normalScale ?? 1);
      }
      if (d.proc === 'brick') {
        const bm = brickMaps();
        p.map = bm.map;
        p.normalMap = bm.normalMap;
        p.normalScale = new THREE.Vector2(d.normalScale ?? 1, d.normalScale ?? 1);
      } else if (d.proc === 'ashlar') {
        const am = ashlarMap();
        p.map = am.map;
        p.normalMap = am.normalMap;
        p.normalScale = new THREE.Vector2(d.normalScale ?? 0.8, d.normalScale ?? 0.8);
      } else if (d.proc === 'stone' && d.mapTex) {
        // a variant that brings its own map (column flutes, carved panels): keep the stone's tone
        const preset = typeof d.stone === 'string' ? STONES[d.stone] : d.stone;
        const t = preset.tone || [205, 198, 186];
        p.color = new THREE.Color().setRGB(t[0] / 255, t[1] / 255, t[2] / 255, THREE.SRGBColorSpace).multiply(new THREE.Color(d.color ?? 0xffffff));
      } else if (d.proc === 'stone') {
        // per-building walling (see stone.js): own coursing, metric normal map, per-block tint
        const preset = typeof d.stone === 'string' ? STONES[d.stone] : d.stone;
        const sm = stoneMaps(d.stoneKey || (typeof d.stone === 'string' ? d.stone : name), { ...preset, tile: d.scale ?? preset.tile });
        p.map = sm.map;
        p.normalMap = sm.normalMap;
        p.roughnessMap = sm.roughnessMap;
        p.normalScale = new THREE.Vector2(d.normalScale ?? 1, d.normalScale ?? 1);
        stoneSet = sm;
      } else if (d.proc === 'gold') {
        const gm = goldLeafMaps();
        p.map = gm.map;
        p.roughnessMap = gm.roughnessMap;
      } else if (d.proc === 'gild') {
        const gm = gildMaps();
        p.map = gm.map;
        p.roughnessMap = gm.roughnessMap;
        p.normalMap = gm.normalMap;
        p.normalScale = new THREE.Vector2(d.normalScale ?? 0.6, d.normalScale ?? 0.6);
      } else if (d.proc === 'formconc') {
        const cm = formConcreteMaps();
        p.map = cm.map;
        p.roughnessMap = cm.roughnessMap;
        p.normalMap = cm.normalMap;
        p.normalScale = new THREE.Vector2(d.normalScale ?? 0.9, d.normalScale ?? 0.9);
      }
      if (d.map === 'patina') p.map = patinaMap();
      if (d.tex === 'louver') p.map = louverTexture();
      if (d.tex === 'blinds') {
        p.map = blindAtlas();
        p.emissiveMap = blindGlow();
      }
      if (d.noise || d.normalTexNoise) {
        p.normalMap = noiseNormal(d.noise || d.normalTexNoise);
        p.normalScale = new THREE.Vector2(0.35, 0.35);
      }
      if (d.win) {
        const atlas = windowAtlas(d.win);
        p.map = atlas.map;
        p.emissiveMap = atlas.emissiveMap;
        p.roughnessMap = atlas.roughnessMap;
        p.roughness = 1;
        p.metalness = 0.0;
        p.emissive = new THREE.Color(0xffffff);
        p.emissiveIntensity = 1.5;
        p.vertexColors = false;
      }
      if (d.emissive != null) {
        p.emissive = new THREE.Color(d.emissive);
        p.emissiveIntensity = d.emIntensity ?? 1;
      }
      if (d.emissiveMap) p.emissiveMap = d.emissiveMap;
      if (d.mapTex) p.map = d.mapTex;
      if (d.roughMap) p.roughnessMap = d.roughMap;
      if (d.normalTex) {
        p.normalMap = d.normalTex;
        if (d.normalScale != null) p.normalScale = new THREE.Vector2(d.normalScale, d.normalScale);
      }
      // sharp at grazing angles (procedural canvases too, not just the PBR set)
      for (const k of ['map', 'normalMap', 'aoMap', 'roughnessMap', 'emissiveMap']) if (p[k] && p[k].anisotropy < 8) p[k].anisotropy = 8;
      // aniso 'ground': a photo set the layout also lays as walkable paving takes the layout's
      // anisotropy (roadsMaterials anisoHi), so three keys both to one GPU upload, not two
      if (d.aniso === 'ground') {
        const qa = ctx.quality.settings.anisotropy || 4, maxA = ctx.engine.renderer.capabilities.getMaxAnisotropy?.() || 8;
        const a = qa >= 8 ? maxA : Math.max(1, Math.min(qa, maxA));
        for (const k of ['map', 'normalMap', 'aoMap', 'roughnessMap']) if (p[k]) p[k].anisotropy = a;
      }
      if (d.alphaTest) {
        p.alphaTest = d.alphaTest;
        p.side = THREE.DoubleSide;
      }
      if (d.side === 'double') p.side = THREE.DoubleSide;
      if (d.transparent) {
        p.transparent = true;
        p.opacity = d.opacity ?? 1;
        p.depthWrite = d.depthWrite ?? false;
      }
      m = d.physical ? new THREE.MeshPhysicalMaterial({ ...p, ...d.physical }) : new THREE.MeshStandardMaterial(p);
      if (d.rgb) m.color.setRGB(d.rgb[0], d.rgb[1], d.rgb[2]);
    }
    m.name = `lm:${name}`;
    if ((d.metal ?? 0) > 0.4 || d.win || d.envBoost) {
      m.envMapIntensity = d.envBoost ?? 1;
      const env = envFor(d);
      if (env) m.envMap = env;
      glossy.push(m);
    }
    if (d.toneMapped === false) m.toneMapped = false;
    if (stoneSet) m.userData.lmStone = stoneSet;
    if (d.prepare) d.prepare(m, ctx);
    patch(m, d, ctx);
    return m;
  }

  return {
    defs,
    def(name) {
      return defs[name] || DEFS.white;
    },
    define(name, def) {
      if (!defs[name]) defs[name] = def;
      return name;
    },
    /** Variant of an existing material with overrides (e.g. a floodlit copy for one landmark). */
    variant(base, name, over) {
      if (!defs[name]) defs[name] = { ...defs[base], ...over };
      return name;
    },
    get(name) {
      if (!mats.has(name)) mats.set(name, create(name));
      return mats.get(name);
    },
    update(night) {
      // drop the fallback environment once atmosphere provides a real one; dim it at night
      for (const m of glossy) {
        if (scene.environment && m.envMap === fallbackEnv && fallbackEnv) {
          m.envMap = null;
          m.needsUpdate = true;
        }
        if (m.envMap === fallbackEnv && fallbackEnv) m.envMapIntensity = (m.userData.envBase ?? 1) * (1 - 0.85 * night);
      }
    },
    dispose() {
      for (const m of mats.values()) m.dispose();
      mats.clear();
      fallbackEnv?.dispose();
    },
  };
}

// ------------------------------------------------------------------ shader patch
const VERT_HEAD = /* glsl */ `
varying vec3 vLmW;
`;
// skyGlass: window glass reflects the live sky as the eye sees it (Fresnel, a floor of ~12% so a
// window seen square-on still carries a sheen), the street below the horizon, and a per-pane tone
// from the vertex tint; the reflection gives way to lit interiors after dark
const SKY_GLASS_FRAG = /* glsl */ `
#ifndef FLAT_SHADED
{
  vec3 Ng = normalize(inverseTransformDirection(normalize(vNormal) * faceDirection, viewMatrix));
  vec3 Vw = normalize(cameraPosition - vLmW);
  vec3 R = reflect(-Vw, Ng);
  vec3 sky = textureCube(uLmSkyRefl, normalize(vec3(R.x, max(R.y, 0.02), R.z))).rgb;
  sky = mix(sky, vec3(0.045) + sky * 0.22, smoothstep(0.03, -0.25, R.y));
  float F = uLmSkyF0 + (1.0 - uLmSkyF0) * pow(1.0 - clamp(dot(Ng, Vw), 0.0, 1.0), 5.0);
  #ifdef USE_COLOR
  F *= clamp(vColor.g, 0.6, 1.4);
  #endif
  outgoingLight = mix(outgoingLight, sky, clamp(F, 0.0, 1.0) * (1.0 - 0.6 * uLmNight));
}
#endif
`;

const FRAG_HEAD = /* glsl */ `
varying vec3 vLmW;
uniform float uLmNight;
uniform float uLmMacro;
uniform vec3 uLmFlood;
uniform vec3 uLmFloodY;
uniform float uLmFloodP;
uniform float uLmGrime;
uniform float uLmEmDay;
uniform float uLmSat;
uniform vec2 uLmCourse;
uniform vec2 uLmSoil;
uniform vec2 uLmSplash;
uniform vec4 uLmPatina;
float lmHash(vec2 p) { return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }
float lmNoise(vec2 p) {
  vec2 i = floor(p), f = fract(p);
  f = f * f * (3.0 - 2.0 * f);
  return mix(mix(lmHash(i), lmHash(i + vec2(1.0, 0.0)), f.x), mix(lmHash(i + vec2(0.0, 1.0)), lmHash(i + vec2(1.0)), f.x), f.y);
}
`;

function patch(m, d, ctx) {
  const macro = d.macro ?? 0;
  const fl = d.flood;
  const floodColor = new THREE.Color(fl ? fl.color ?? 0xffe2b0 : 0x000000).multiplyScalar(fl ? fl.intensity ?? 1 : 0);
  const uniforms = {
    uLmNight: NIGHT,
    uLmMacro: { value: macro },
    uLmFlood: { value: floodColor },
    uLmFloodY: { value: new THREE.Vector3(fl?.y0 ?? 0, fl?.y1 ?? 30, fl?.top ?? 0.25) },
    uLmFloodP: { value: fl?.pow ?? 1 },
    uLmGrime: { value: d.grime ?? 0 },
    uLmEmDay: { value: d.emDay ?? (d.win ? 0 : 1) },
    uLmSat: { value: d.sat ?? 1 },
    uLmSoil: { value: new THREE.Vector2(d.soilY ?? 0, d.soilH ?? 3.5) },
    uLmSplash: { value: new THREE.Vector2(d.splash ?? 0, d.splashH ?? 0.6) },
    uLmPatina: { value: new THREE.Vector4(...new THREE.Color(d.patina?.color ?? 0x4f8a73).toArray(), d.patina?.amount ?? 0) },
    uLmCourse: { value: new THREE.Vector2(d.courses ?? (d.proc === 'ashlar' ? 16 : 0), d.courseVar ?? (d.proc === 'ashlar' ? 0.07 : 0)) },
    uLmMinW: { value: new THREE.Vector2(d.minPx ?? 0, d.baseR ?? 0) },
    uLmIdMap: { value: m.userData.lmStone?.idMap ?? null },
    uLmBlock: { value: new THREE.Vector3(d.blockVar ?? 0.07, d.blockHue ?? 0.025, m.userData.lmStone?.texels ?? 1024) },
  };
  if (d.skyGlass) {
    uniforms.uLmSkyRefl = { get value() { return ctx?.sky?.reflCube ?? ctx?.sky?.envCube ?? null; } };
    uniforms.uLmSkyF0 = { value: d.skyF0 ?? 0.12 };
  }
  if (d.far) {
    // far field: once a texel run shrinks below a pixel the map's mip average takes over (mortar and
    // brick blend to tan); steer the albedo to the material's true far-off tone instead and relax
    // the normal map so the wall stops speckling
    uniforms.uLmFarCol = { value: new THREE.Color(d.far.color ?? 0xffffff) };
    uniforms.uLmFarPx = { value: new THREE.Vector3(d.far.px?.[0] ?? 20, d.far.px?.[1] ?? 64, d.far.flat ?? 0.6) };
    uniforms.uLmFarTex = { get value() { return m.map?.image?.width ?? 1024; } };
  }
  for (const [k, v] of Object.entries(d.uniforms || {})) uniforms[k] = v;
  m.userData.lmUniforms = uniforms;
  m.userData.envBase = d.envBoost ?? 1;
  m.onBeforeCompile = (shader) => {
    Object.assign(shader.uniforms, uniforms);
    let vs = shader.vertexShader;
    if (d.minPx) {
      // thin cables: grow the tube radius with distance so it never drops below ~1 px (no moire)
      vs = vs.replace(
        '#include <begin_vertex>',
        `#include <begin_vertex>
        {
          #ifdef USE_BATCHING
          vec3 wpC = (modelMatrix * batchingMatrix * vec4(transformed, 1.0)).xyz;
          #else
          vec3 wpC = (modelMatrix * vec4(transformed, 1.0)).xyz;
          #endif
          float need = length(wpC - cameraPosition) * uLmMinW.x;
          transformed += objectNormal * max(0.0, need - uLmMinW.y);
          vLmCov = uLmMinW.y / max(need, uLmMinW.y);
        }`,
      );
    }
    if (d.coverage) {
      // widened cables fade to their true pixel coverage, so a fan of converging stays stays smooth
      shader.fragmentShader = shader.fragmentShader.replace('#include <color_fragment>', '#include <color_fragment>\n diffuseColor.a *= clamp(vLmCov * 1.15, 0.12, 1.0);');
      shader.fragmentShader = 'varying float vLmCov;\n' + shader.fragmentShader;
    }
    shader.vertexShader = 'uniform vec2 uLmMinW;\nvarying float vLmCov;\n' + VERT_HEAD + vs.replace(
      '#include <project_vertex>',
      // (in a site batch the instance's own matrix comes first: batch.js)
      '#include <project_vertex>\n#ifdef USE_BATCHING\n vLmW = (modelMatrix * batchingMatrix * vec4(transformed, 1.0)).xyz;\n#else\n vLmW = (modelMatrix * vec4(transformed, 1.0)).xyz;\n#endif',
    );
    const stoneHead = m.userData.lmStone ? '#define LM_STONE\nuniform sampler2D uLmIdMap;\nuniform vec3 uLmBlock;\n' : '';
    const skyHead = d.skyGlass ? 'uniform samplerCube uLmSkyRefl;\nuniform float uLmSkyF0;\n' : '';
    const farHead = d.far ? (d.far.color != null ? '#define LM_FAR_COL\n' : '') + '#define LM_FAR\nuniform vec3 uLmFarCol;\nuniform vec3 uLmFarPx;\nuniform float uLmFarTex;\n' : '';
    shader.fragmentShader = stoneHead + skyHead + farHead + (d.fragHead || '') + FRAG_HEAD + shader.fragmentShader
      .replace(
        '#include <color_fragment>',
        `float lmPat = 0.0;
        float lmFarK = 0.0;
        #include <color_fragment>
        {
          float n1 = lmNoise(vLmW.xz * 0.045 + vLmW.y * 0.06);
          float n2 = lmNoise(vLmW.xy * 0.23 + vLmW.zx * 0.17);
          diffuseColor.rgb *= 1.0 + uLmMacro * ((n1 - 0.5) * 1.6 + (n2 - 0.5) * 0.8);
          #ifdef USE_MAP
          if (uLmCourse.y > 0.0) {
            // per-course tint that drifts along the wall (never repeats with the texture tile). Each
            // pixel averages the courses its footprint covers (a hard step per row aliases into
            // moire on far roofs and walls), so the courses stay crisp down to a pixel or two and
            // only then fade out
            float cy = vMapUv.y * uLmCourse.x, row = floor(cy), fy = cy - row;
            float rowPx = max(fwidth(cy), 1e-4), sw = (vLmW.x + vLmW.z) * 0.11;
            float rn = lmNoise(vec2(sw + row * 5.3, row * 1.7));
            float wN = clamp((fy + rowPx * 0.5 - 1.0) / rowPx, 0.0, 1.0), wP = clamp((rowPx * 0.5 - fy) / rowPx, 0.0, 1.0);
            rn = rn * (1.0 - wN - wP) + lmNoise(vec2(sw + (row + 1.0) * 5.3, (row + 1.0) * 1.7)) * wN + lmNoise(vec2(sw + (row - 1.0) * 5.3, (row - 1.0) * 1.7)) * wP;
            diffuseColor.rgb *= 1.0 + uLmCourse.y * (rn - 0.5) * 1.6 * (1.0 - smoothstep(0.6, 1.0, rowPx));
          }
          #endif
          #if defined(LM_STONE) && defined(USE_MAP)
          {
            // every block of every tile gets its own tone (ids from a nearest-filtered map; the tile
            // index comes from the block's own start so a block straddling the seam stays one block)
            vec4 bid = texture2D(uLmIdMap, vMapUv);
            float fu = fract(vMapUv.x);
            float tx = floor(vMapUv.x) - (bid.g > fu + 0.004 ? 1.0 : 0.0);
            float ty = floor(vMapUv.y);
            float h1 = lmHash(vec2(bid.r * 255.0 + tx * 17.0, ty * 31.0 - bid.r * 41.0));
            float h2 = lmHash(vec2(h1 * 91.7 + ty, tx * 3.1 + bid.r * 13.0));
            vec2 dd = max(abs(dFdx(vMapUv)), abs(dFdy(vMapUv))) * uLmBlock.z;
            float fade = 1.0 - smoothstep(24.0, 96.0, max(dd.x, dd.y));
            diffuseColor.rgb *= 1.0 + uLmBlock.x * (h1 - 0.5) * 2.0 * fade;
            float hw = uLmBlock.y * (h2 - 0.5) * 2.0 * fade;
            diffuseColor.rgb *= vec3(1.0 + hw, 1.0 + hw * 0.2, 1.0 - hw);
          }
          #endif
          #if defined(LM_FAR) && defined(USE_MAP)
          {
            vec2 fdd = max(abs(dFdx(vMapUv)), abs(dFdy(vMapUv))) * uLmFarTex;
            lmFarK = smoothstep(uLmFarPx.x, uLmFarPx.y, max(fdd.x, fdd.y));
            #ifdef LM_FAR_COL
            vec3 avg = textureLod(map, vMapUv, 16.0).rgb * diffuse;
            diffuseColor.rgb *= mix(vec3(1.0), uLmFarCol / max(avg, vec3(0.004)), lmFarK);
            #endif
          }
          #endif
          diffuseColor.rgb = mix(vec3(dot(diffuseColor.rgb, vec3(0.299, 0.587, 0.114))), diffuseColor.rgb, uLmSat);
          if (uLmGrime > 0.0) {
            // weathering: rain streaks (narrow across, long down the wall) + soiling near the ground
            float hz = vLmW.x + vLmW.z;
            float s1 = lmNoise(vec2(hz * 0.85, vLmW.y * 0.045));
            float s2 = lmNoise(vec2(hz * 2.7 + 3.1, vLmW.y * 0.11));
            float streak = smoothstep(0.52, 0.92, s1 * 0.6 + s2 * 0.4);
            float soil = 1.0 - smoothstep(uLmSoil.x, uLmSoil.x + uLmSoil.y, vLmW.y);
            // large soft stains (damp patches, soot shadows) so a long wall never reads as one clean tile
            float bl = smoothstep(0.55, 0.9, lmNoise(vec2(hz * 0.13 + 7.0, vLmW.y * 0.19 + 3.0)) * 0.7 + n2 * 0.3);
            // weathering gradient: splash-back and soot darken the lower storey, fading upward
            float rise = 1.0 - smoothstep(uLmSoil.x, uLmSoil.x + 3.0 * uLmSoil.y + 5.0, vLmW.y);
            diffuseColor.rgb *= 1.0 - uLmGrime * (0.75 * streak + 0.55 * soil * (0.6 + 0.4 * n2) + 0.32 * bl + 0.38 * rise * (0.7 + 0.3 * n1));
            if (uLmSplash.x > 0.0) {
              // splash-back: rain throws grit up the foot of the wall, a flecked band with a ragged top
              // edge, darkest in a thin contact line where the stone meets the paving
              float sy = vLmW.y - uLmSoil.x;
              float fl = lmNoise(vec2(hz * 6.0, vLmW.y * 9.0)) * 0.6 + lmNoise(vec2(hz * 19.0 + 4.0, vLmW.y * 27.0)) * 0.4;
              float band = 1.0 - smoothstep(0.0, uLmSplash.y * (0.7 + 0.6 * lmNoise(vec2(hz * 0.9, 1.7))), sy);
              float edge = 1.0 - smoothstep(0.0, 0.09, sy);
              float sk = uLmSplash.x * (0.62 * band * (0.45 + 0.55 * fl) + 0.3 * edge);
              diffuseColor.rgb *= (1.0 - sk) * mix(vec3(1.0), vec3(1.0, 0.95, 0.86), min(1.0, sk * 1.5));
            }
            #ifdef LM_STONE
            // stone: warm-grey soiling in the joints' lee, a little hue so it is dirt, not shadow
            diffuseColor.rgb *= mix(vec3(1.0), vec3(1.0, 0.97, 0.9), uLmGrime * (0.6 * rise + 0.5 * streak));
            #endif
          }
          #ifndef FLAT_SHADED
          if (uLmPatina.a > 0.0) {
            // bronze: verdigris collects on up-facing surfaces and runs down in streaks; the rest stays dark
            vec3 nWp = inverseTransformDirection(normalize(vNormal), viewMatrix);
            float pn = lmNoise(vLmW.xz * 3.1 + vLmW.y * 2.3) * 0.6 + lmNoise(vLmW.xy * 9.0 + vLmW.z * 4.0) * 0.4;
            float up = smoothstep(-0.05, 0.75, nWp.y);
            lmPat = uLmPatina.a * clamp(up * (0.45 + 0.8 * pn) + 0.3 * (pn - 0.45), 0.0, 1.0);
            diffuseColor.rgb = mix(diffuseColor.rgb, uLmPatina.rgb, lmPat);
          }
          #endif
        }`,
      )
      .replace(
        '#include <normal_fragment_maps>',
        `#include <normal_fragment_maps>
        #ifdef LM_FAR
        normal = normalize(mix(normal, nonPerturbedNormal, lmFarK * uLmFarPx.z));
        #endif`,
      )
      .replace(
        '#include <metalnessmap_fragment>',
        `#include <metalnessmap_fragment>
        roughnessFactor = mix(roughnessFactor, 0.82, lmPat);
        metalnessFactor = mix(metalnessFactor, 0.08, lmPat);`,
      )
      .replace(
        '#include <emissivemap_fragment>',
        `#include <emissivemap_fragment>
        totalEmissiveRadiance *= mix(uLmEmDay, 1.0, uLmNight);
        {
          vec3 nW = inverseTransformDirection(normal, viewMatrix);
          float hh = clamp((vLmW.y - uLmFloodY.x) / max(uLmFloodY.y - uLmFloodY.x, 0.001), 0.0, 1.0);
          float fall = mix(uLmFloodY.z, 1.0, pow(1.0 - hh, uLmFloodP)) * (vLmW.y > uLmFloodY.y + 2.0 ? 0.0 : 1.0);
          float facing = 0.55 + 0.45 * (1.0 - abs(nW.y));
          totalEmissiveRadiance += diffuseColor.rgb * uLmFlood * uLmNight * fall * facing;
        }`,
      );
    if (d.decalAlpha) {
      // the decal's strength rides in the vertex colour: alpha, not tint
      shader.fragmentShader = shader.fragmentShader
        .replace('#include <color_fragment>', 'float lmDecalA = 1.0;\n#ifdef USE_COLOR\nlmDecalA = vColor.r;\n#endif')
        .replace('#include <alphamap_fragment>', '#include <alphamap_fragment>\ndiffuseColor.a *= lmDecalA;');
    }
    if (d.onShader) d.onShader(shader);
    if (d.skyGlass) shader.fragmentShader = shader.fragmentShader.replace('#include <opaque_fragment>', `${SKY_GLASS_FRAG}\n#include <opaque_fragment>`);
  };
  m.customProgramCacheKey = () => (d.minPx ? 'lm-v2-cable' : 'lm-v2') + (d.decalAlpha ? '-decal' : '') + (m.userData.lmStone ? '-stone' : '') + (d.shaderKey ? `-${d.shaderKey}` : '') + (d.skyGlass ? '-sky' : '') + (d.far ? (d.far.color != null ? '-farc' : '-far') : '');
}
