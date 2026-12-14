import * as THREE from 'three';
import { openingPath } from './kit.js';
import { lampPost, lampMaterials } from './lamps.js';
import { stainedMaterial, variantRect } from './glass.js';
import { hedge, bench } from './furniture.js';
import { TIME } from './materials.js';
import { mulberry32 } from '../../core/rng.js';

// Marsh Chapel and Marsh Plaza (Boston University, Commonwealth Ave). Collegiate Gothic in pale
// limestone: a steep slate-roofed chapel whose gabled front (great pointed window over a deep
// moulded portal, octagonal pinnacled turrets) closes the plaza, two-storey cloister wings
// linking it to the neighbouring halls, and the paved plaza on the avenue round a planted granite
// drum at its centre. Local +z = south onto Comm Ave (footprint front edge on the sidewalk), +x = east.

const PY = 0.16; // plaza paving top (sidewalk height)
const DY = PY + 0.51; // chapel floor, three steps up
// crocket: a hard-edged, upturned leaf hook (four-sided spike), tilted out from the arris
const CROCKET = new THREE.ConeGeometry(0.15, 0.36, 4);
// the great west window (its sill course clear above the portal's gabled hood) and its tracery foils
const GW = { x: 0, y: 9.3, w: 5.8, h: 9.5, arch: 'pointed' };
const GW_LT = 4.85; // top of the lights' straight jambs above the sill (their heads then rise into the tracery)
const GW_LW = (GW.w - 0.4 - 3 * 0.22) / 4; // width of each of the four lights
const GW_XS = [0, 1, 2, 3].map((i) => -GW.w / 2 + 0.2 + GW_LW / 2 + i * (GW_LW + 0.22));
const GW_MID = (GW_XS[0] + GW_XS[1]) / 2;
// [x, y (above the sill), radius, lobes, rotation]: trefoils over the pairs, the cusped quatrefoil
// roundel in the head, two small trefoils beside it
const GW_FOILS = [[-GW_MID, 6.45, 0.42, 3, Math.PI / 2], [GW_MID, 6.45, 0.42, 3, Math.PI / 2], [0, 8.2, 1.2, 4, 0], [-2.0, 7.2, 0.3, 3, Math.PI / 2], [2.0, 7.2, 0.3, 3, Math.PI / 2]];

export default function build(b) {
  const L = b.lib;
  // own limestone walling: random-coursed ashlar (high and low courses), tooled, per-block tone
  const lime = L.define('mc_lime', { proc: 'stone', stone: 'marsh', scale: 4.8, color: 0xffffff, rough: 0.92, grime: 0.34, soilY: PY, soilH: 2.2, splash: 0.85, splashH: 1.3, macro: 0.14, blockVar: 0.045, blockHue: 0.012, flood: { color: 0xffe2bd, intensity: 0.9, y0: 0, y1: 22, top: 0.3 } });
  // the walk's vaults: stone in shade, lit warm from below by the hanging lanterns (strongest at night)
  L.variant('mc_lime', 'mc_vault', { side: 'double', emissive: 0x9a7a52, emIntensity: 0.32, emDay: 0.35, grime: 0.45, castShadow: false });
  L.variant('mc_lime', 'mc_walk', { emissive: 0x6e675c, emIntensity: 0.1, emDay: 1, grime: 0.5 }); // the cloister walk: a little plaza light bounced in, still a deep shaded recess
  // the foils glazed with jewel rosettes centred behind each cusped opening
  const roundels = GW_FOILS.map(([x, y, r, lobes, rot]) => ({ u: (x + GW.w / 2) / GW.w, v: y / GW.h, ru: r / GW.w, rv: r / GW.h, lobes, rot }));
  // one scheme across each window: the great window four canopied saints on one line with ruby-
  // bordered gold inscription bands; the side windows paired medallion lights; the lancets single
  // saints. Deep pot-metal colours in heavy lead cames, streaky antique glass; from the sunlit plaza
  // the glass reads dark, the sky glancing off it, only a hint of light coming through
  const glassOpts = { res: 2, antique: true, glow: false, came: 1.5, palette: 'jewel', label: '#7a5c1c', emDay: 0.03, tone: 0xa0a0a0, skyF0: 0.05 };
  const gwLights = [0.25 / GW.h, (0.25 + GW_LT + GW_LW * 0.62) / GW.h];
  stainedMaterial(L, 'mc_glassGreat', 'mc_great', { lights: [0.137, 0.379, 0.621, 0.863], lightW: 0.204, seed: 41, roundels, kinds: [0], lightV: gwLights, ...glassOpts });
  // the side windows and lancets are only seen from 10 m and more, above the sills: res 1 (16 MB less)
  stainedMaterial(L, 'mc_glassSide', 'mc_side', { lights: [0.27, 0.73], lightW: 0.44, seed: 57, variants: 4, kinds: [1], lightV: [0.02, 0.8], ...glassOpts, res: 1, emDay: 0.012, tone: 0x8c8c8c });
  stainedMaterial(L, 'mc_glassLancet', 'mc_lancet', { lights: [0.5], lightW: 0.86, seed: 63, variants: 4, kinds: [0], lightV: [0.02, 0.82], ...glassOpts, res: 1, emDay: 0.012, tone: 0x8c8c8c });
  L.define('mc_pave', { pbr: 'granite_tile_04', scale: 3.2, color: 0xd9d4cb, rough: 0.82, macro: 0.16, grime: 0.15 });
  L.define('mc_bronze', { color: 0x3c3428, metal: 0.8, rough: 0.38, noise: 1.0, macro: 0.12, envBoost: 1.3, patina: { color: 0x5f8f7c, amount: 0.35 } });
  L.define('mc_hedge', { pbr: 'leafy_grass', scale: 1.4, color: 0x6f8a5c, rough: 0.95, macro: 0.3 });
  L.define('mc_lampLit', { color: 0x3a3428, emissive: 0xffd08a, emIntensity: 1.6, emDay: 0.5, rough: 0.3, macro: 0 });
  L.define('mc_soil', { color: 0x3a2e24, rough: 1, macro: 0.2 });
  L.define('mc_void', { color: 0x15120f, rough: 1, macro: 0 });
  L.define('mc_lead', { color: 0x8b9094, rough: 0.55, metal: 0.3, macro: 0.1 }); // weathered lead rolls, flashings, gutters
  fountainMaterials(b);
  L.define('mc_oak', { pbr: 'wood_planks', scale: 2.4, color: 0x7a5638, rough: 0.72, macro: 0.1 });
  lampMaterials(L);

  plaza(b, lime);
  chapel(b, lime);
  for (const s of [-1, 1]) cloisterWing(b, lime, s);
  return { lod: { near: 120, mid: 750, cull: 3200 } };
}

/** Marsh Plaza: z 6..30, granite slabs with darker bands, compass medallion, dove sculpture,
 * stone benches, hedged beds along the sides, lanterns. */
function plaza(b, lime) {
  b.box(44, PY, 24.4, 'mc_pave', { y0: 0, z: 17.8 });
  // darker granite bands quartering the plaza, a border band at the sidewalk
  b.inTier('mid', () => {
    b.box(44, 0.02, 0.9, 'graniteDark', { y0: PY, z: 29.3 });
    for (const x of [-11, 11]) b.box(0.7, 0.02, 23, 'graniteDark', { x, y0: PY, z: 17.8 });
    b.box(44, 0.02, 0.7, 'graniteDark', { y0: PY, z: 9.2 });
  });
  // compass medallion round the sculpture: dark granite rings and an eight-point star
  const MZ = 18.5;
  b.cyl(5.2, 0.012, 'graniteDark', { y0: PY, z: MZ, seg: 48, tier: 'mid' });
  b.cyl(4.9, 0.02, 'mc_bronze', { y0: PY, z: MZ, seg: 48, tier: 'mid' });
  b.cyl(4.6, 0.028, 'mc_pave', { y0: PY, z: MZ, seg: 48, tier: 'mid' });
  fountain(b, 0, MZ);
  // slatted benches on cast-iron standards: four round the compass facing the sculpture, at its
  // sides and rear quarters so the approach from the avenue stays open, and a pair on each side
  // backed against the hedged beds along the cross paths
  for (const a of [Math.PI / 2, (3 * Math.PI) / 4, (5 * Math.PI) / 4, (3 * Math.PI) / 2]) {
    bench(b, Math.sin(a) * 7.2, PY, MZ + Math.cos(a) * 7.2, a + Math.PI);
  }
  // hedged beds along the sides
  for (const s of [-1, 1]) {
    for (const z of [13.2, 23.8]) bench(b, s * 15.35, PY, z, -s * Math.PI / 2);
    b.box(5.2, 0.5, 20, lime, { x: s * 18.6, y0: PY, z: 18.5 }); // raised bed kerb
    hedge(b, s * 18.6, PY + 0.45, 18.5, 4.7, 0.75, 19.4);
    b.solid(5.2, 1.0, 20, { x: s * 18.6, y0: 0, z: 18.5 });
    b.aoGround(20, 0.5, { x: s * 16.0, y: PY, z: 18.5, ry: -s * Math.PI / 2, k: 0.4 });
    for (const z of [10.5, 27]) lampPost(b, s * 13.2, PY, z);
  }
}

/** Water for the fountain. The pools: dark, the sky glancing off them, ring ripples spreading from
 * where the spill lands and from the jet, a churned white band under the falling sheet. The spill
 * and the jet: thin glassy sheets of strands streaming down (or up), clear where they face the eye,
 * bright and sky-lit at grazing, white where they leave the lip and break on the pool. */
function fountainMaterials(b) {
  const L = b.lib, ctx = b.ctx, def = b.def, rot = def.rot || 0, MZ = 18.5, Y = def.y ?? 0;
  const C = new THREE.Vector3(def.pos.x + MZ * Math.sin(rot), def.pos.z + MZ * Math.cos(rot), Y + PY + 1.0);
  const refl = { get value() { return ctx.sky?.reflCube ?? ctx.sky?.envCube ?? null; } };
  const head = 'uniform float uMcT;\nuniform vec3 uMcC;\nuniform samplerCube uMcRefl;\n';
  // sky off a surface with world normal nW, Fresnel weighted (k scales the reflectance)
  const skyFn = (k) => `{
    vec3 nW = normalize(inverseTransformDirection(normal, viewMatrix));
    vec3 Vw = normalize(cameraPosition - vLmW);
    vec3 Rw = reflect(-Vw, nW);
    vec3 sky = textureCube(uMcRefl, normalize(vec3(Rw.x, max(Rw.y, 0.03), Rw.z))).rgb;
    float F = 0.02 + 0.98 * pow(1.0 - clamp(abs(dot(nW, Vw)), 0.0, 1.0), 5.0);
    outgoingLight = mix(outgoingLight, sky, clamp(F * ${k}, 0.0, 1.0) * (1.0 - 0.6 * uLmNight));
    mcF = F;
  }`;
  const uniforms = { uMcT: TIME, uMcC: { value: C }, uMcRefl: refl };
  L.define('mc_water', {
    color: 0x1a2622, rough: 0.06, metal: 0.05, envBoost: 0.6, macro: 0, ao: false, castShadow: false, shaderKey: 'mcwater', fragHead: head, uniforms,
    onShader: (sh) => {
      sh.fragmentShader = sh.fragmentShader
        .replace('#include <roughnessmap_fragment>', `
        float mcFoam = 0.0;
        {
          // churned water under the spill (basin) and round the jet (tazza)
          vec2 q = vLmW.xz - uMcC.xy;
          float r = length(q), tz = step(uMcC.z, vLmW.y);
          float a = atan(q.y, q.x);
          float band = tz > 0.5 ? 1.0 - smoothstep(0.06, 0.32, r) : exp(-((r - 1.36) * (r - 1.36)) / 0.0196);
          float churn = 0.5 + 0.5 * sin(a * 23.0 + uMcT * 3.1) * sin(a * 9.0 - uMcT * 2.3 + r * 13.0);
          mcFoam = band * (0.45 + 0.55 * churn);
          diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.86, 0.9, 0.9), mcFoam * 0.75);
        }
        #include <roughnessmap_fragment>`)
        .replace('#include <normal_fragment_maps>', `#include <normal_fragment_maps>
        {
          // rings running out from the spill line (both ways) in the basin, from the jet in the tazza,
          // over a fine wind chop; the slope tilts the normal
          vec2 q = vLmW.xz - uMcC.xy;
          float r = max(length(q), 1e-3), tz = step(uMcC.z, vLmW.y);
          float r0 = tz > 0.5 ? 0.0 : 1.36;
          float dd = abs(r - r0);
          float amp = exp(-dd * (tz > 0.5 ? 2.4 : 1.1)) * (tz > 0.5 ? 0.18 : 0.2);
          float sl = cos(dd * 11.0 - uMcT * 6.0) * amp + cos(dd * 23.0 - uMcT * 9.5 + 1.3) * amp * 0.35;
          vec2 g = (q / r) * sign(r - r0) * sl;
          vec2 p = vLmW.xz;
          g += 0.035 * vec2(sin(p.x * 5.3 + p.y * 2.1 + uMcT * 1.9), sin(p.y * 4.7 - p.x * 1.7 - uMcT * 1.6));
          g += 0.03 * vec2(sin(p.y * 11.0 + uMcT * 3.3), sin(p.x * 12.0 - uMcT * 2.9));
          normal = normalize((viewMatrix * vec4(normalize(vec3(-g.x, 1.0, -g.y)), 0.0)).xyz);
        }`)
        .replace('#include <opaque_fragment>', `float mcF = 0.0;\n${skyFn('(1.0 - mcFoam * 0.8)')}\n#include <opaque_fragment>`);
    },
  });
  // falling strands: alpha only, tileable down the sheet; each strand runs in beads and breaks so
  // the motion reads
  const strands = () => {
    const c = document.createElement('canvas');
    c.width = 128;
    c.height = 128;
    const g = c.getContext('2d');
    const rnd = mulberry32(907);
    for (let x = 0; x < 128; x++) {
      const base = 0.05 + 0.38 * rnd() ** 2;
      for (let y = 0; y < 128; ) {
        const len = 4 + Math.floor(rnd() * 22);
        const a = Math.min(1, base * (0.5 + rnd() * 1.1) + (rnd() < 0.12 ? 0.35 : 0));
        g.fillStyle = `rgba(255,255,255,${a.toFixed(3)})`;
        g.fillRect(x, y, 1, len);
        y += len;
      }
    }
    const t = new THREE.CanvasTexture(c);
    t.wrapS = t.wrapT = THREE.RepeatWrapping;
    t.colorSpace = THREE.SRGBColorSpace;
    return t;
  };
  // scale: the sheet's height, so v runs 0 (foot) to 1 (lip) and the strands keep ~2 cm across
  const sheet = (name, flow, uScale, lipK, footK, scale) =>
    L.define(name, {
      mapTex: strands(), scale, uv: 'keep', side: 'double', color: 0xe8f0f2, transparent: true, opacity: 1, rough: 0.1, metal: 0, envBoost: 0.6, macro: 0, ao: false, vertexColors: false, castShadow: false, receiveShadow: false,
      shaderKey: `mcsheet${name}`, fragHead: head, uniforms,
      onShader: (sh) => {
        sh.fragmentShader = sh.fragmentShader
          .replace('#include <map_fragment>', `
          float mcA;
          {
            // two layers of strands streaming at different speeds; white at the lip and the break
            vec2 uv = vMapUv;
            float s1 = texture2D(map, vec2(uv.x * ${uScale.toFixed(3)}, uv.y * 0.9 + uMcT * ${(1.6 * flow).toFixed(2)})).a;
            float s2 = texture2D(map, vec2(uv.x * ${(uScale * 1.7).toFixed(3)} + 0.37, uv.y * 0.6 + uMcT * ${(1.1 * flow).toFixed(2)})).a;
            float lip = smoothstep(0.82, 1.0, uv.y) * ${lipK.toFixed(2)};
            float foot = (1.0 - smoothstep(0.0, 0.2, uv.y)) * ${footK.toFixed(2)};
            mcA = clamp(s1 * 0.75 + s2 * 0.55 + lip + foot, 0.0, 1.0);
            diffuseColor.rgb *= 0.75 + 0.25 * mcA;
          }`)
          .replace('#include <opaque_fragment>', `float mcF = 0.0;\n${skyFn('0.9')}
          // clear face-on (a sheet of water is glass), dense at grazing and where it is aerated
          diffuseColor.a = clamp(mcA * (0.3 + 0.7 * mcF) + mcA * mcA * 0.35, 0.0, 0.9);
          #include <opaque_fragment>`);
      },
    });
  sheet('mc_spill', 1, 0.35, 0.45, 0.6, 1.135);
  sheet('mc_jet', -1, 0.15, 0.5, 0.2, 1.05);
}

/** Fountain at the centre of the compass: a moulded granite basin with a broad coping holding dark
 * water, a baluster pedestal carrying a shallow tazza whose rim spills a thin sheet into the pool,
 * a jet rising from the tazza and falling back in a crown, rings spreading over both pools. */
function fountain(b, x, z) {
  const R = 2.9, WL = PY + 0.42, TL = PY + 1.5;
  // basin: plinth, die, projecting coping, the inner face down below the water
  b.lathe([[R + 0.08, PY], [R + 0.08, PY + 0.12], [R, PY + 0.18], [R, PY + 0.44], [R + 0.12, PY + 0.5], [R + 0.12, PY + 0.62], [R - 0.05, PY + 0.66], [R - 0.3, PY + 0.66], [R - 0.3, PY + 0.3]], 'granite', { x, z, seg: 48 });
  b.cyl(R - 0.29, 0.02, 'mc_water', { x, y0: WL - 0.02, z, seg: 40 });
  b.aoShape('blob', 2 * R + 1.6, 2 * R + 1.6, { x, y: PY + 0.012, z, rx: -Math.PI / 2, k: 0.45 });
  // pedestal and tazza
  b.lathe([[0.62, PY + 0.3], [0.62, PY + 0.5], [0.42, PY + 0.62], [0.3, PY + 0.8], [0.24, PY + 1.02], [0.3, PY + 1.12], [0.36, PY + 1.16], [0.22, PY + 1.2]], 'granite', { x, z, seg: 24 });
  b.lathe([[0.2, PY + 1.18], [0.6, PY + 1.24], [0.98, PY + 1.38], [1.12, PY + 1.48], [1.12, PY + 1.56], [1.0, PY + 1.56], [0.96, PY + 1.44]], 'granite', { x, z, seg: 36 });
  b.cyl(0.97, 0.02, 'mc_water', { x, y0: TL - 0.02, z, seg: 28, tier: 'mid' });
  b.inTier('mid', () => {
    // the spill: a thin sheet leaving the tazza lip, flaring a little as it falls
    b.cyl(1.36, PY + 1.555 - WL, 'mc_spill', { x, y0: WL, z, r2: 1.14, seg: 40, open: true });
    // the jet: a slim column of water from the bronze nozzle, falling back in a crown
    b.cyl(0.05, 0.08, 'mc_bronze', { x, y0: TL - 0.02, z, seg: 8, r2: 0.035 });
    b.cyl(0.035, 1.05, 'mc_jet', { x, y0: TL + 0.04, z, r2: 0.075, seg: 10, open: true });
    b.lathe([[0.48, TL + 0.02], [0.46, TL + 0.2], [0.4, TL + 0.6], [0.3, TL + 0.92], [0.16, TL + 1.1], [0.03, TL + 1.12]], 'mc_spill', { x, z, seg: 18 });
  });
  b.solid(2 * R + 0.3, 1.2, 2 * R + 0.3, { x, y0: 0, z });
}

/** The chapel: nave x +-9, front at z 6, east end at z -24; walls 14 m, slate roof rising 9 m. */
function chapel(b, lime) {
  const W = 18, ZF = 6, ZB = -24, H = 14, RH = 9.5;
  const len = ZF - ZB;
  // core mass (inside the walls) and roof
  b.box(W - 1.6, H, len - 2.2, lime, { y0: 0, z: (ZF - 1.4 + ZB + 0.8) / 2 }); // stops behind the deep west front
  b.solid(W + 1, H + 4, len, { y0: 0, z: (ZF + ZB) / 2 });
  // roof stops behind the front gable wall (which rises above it with coped edges): its end must
  // not stand inside the wall's thickness, where it showed through the great window's head
  const FD = 1.2; // front wall depth: deep reveals
  const rf = ZF - FD - 0.04, rb = ZB - 0.3;
  b.gable(rf - rb, W + 1.2, RH, 'slate', { y0: H + 0.6, z: (rf + rb) / 2, ry: Math.PI / 2 });
  b.box(0.35, 0.35, rf - rb - 0.6, 'copper', { y0: H + 0.6 + RH - 0.1, z: (rf + rb) / 2, tier: 'mid' }); // ridge
  // ---- west front (faces the plaza)
  const DOOR = { x: 0, y: DY, w: 3.4, h: 5.2, arch: 'pointed', door: true };
  b.at({ z: ZF, y: 0 }, () => {
    const lancets = [-5.6, 5.6].map((x) => ({ x, y: 2.4, w: 1.1, h: 3.2, arch: 'pointed' }));
    const VENT = { x: 0, y: 20.5, w: 0.8, h: 1.6, arch: 'pointed' }; // louvred roof-space vent high in the gable
    // one slab for the front and its gable (the great window rises into the gable)
    const front = new THREE.Shape();
    front.moveTo(-W / 2, 0).lineTo(W / 2, 0).lineTo(W / 2, H).lineTo(0, H + RH + 0.9).lineTo(-W / 2, H).lineTo(-W / 2, 0);
    for (const h of [DOOR, GW, VENT, ...lancets]) front.holes.push(openingPath(h));
    b.extrude(front, FD, lime, { curveSegments: 14 });
    // stained glass set deep in the reveals, stone tracery in front of it
    b.pane(openingPath(GW, true), 'mc_glassGreat', { z: -FD + 0.22, uvRect: [0, 0, 1, 1], tier: 'base', curveSegments: 14 });
    b.aoStrip(GW.w, 2.2, { y: GW.y + GW.h, z: -FD + 0.25, k: 0.55 });
    tracery(b, GW, lime, -0.36);
    for (const l of lancets) {
      b.pane(openingPath(l, true), 'mc_glassLancet', { z: -FD + 0.3, uvRect: variantRect(Math.floor(b.rand() * 4), 4) });
      orders(b, l, lime, [[0.18, 0.1], [0.16, 0.22]]);
    }
    for (const s of [-1, 1]) {
      const ang = Math.atan2(RH + 0.9, W / 2);
      const l = Math.hypot(W / 2, RH + 0.9);
      b.box(l + 0.3, 0.45, 1.4, lime, { x: (s * W) / 4, y: H + (RH + 0.9) / 2 + 0.2, z: -0.5, rz: -s * ang, tint: 0xf4efe6 });
    }
    // the gable: a louvred vent in a moulded ring, a cross on a block at the apex, shade under the
    // raking copings (the face is otherwise one plain triangle)
    b.pane(openingPath(VENT, true), 'mc_void', { z: -FD + 0.1, tier: 'mid' });
    b.inTier('mid', () => {
      for (let k = 0; k < 5; k++) b.box(VENT.w, 0.05, 0.34, lime, { y: VENT.y + 0.17 + k * 0.2, z: -0.5, rx: 0.75, tint: 0xb8b0a2 });
      b.box(0.8, 0.55, 1.1, lime, { y0: H + RH + 0.55, z: -0.5 });
      b.box(0.26, 2.0, 0.26, lime, { y0: H + RH + 1.1, z: -0.5 });
      b.box(1.05, 0.24, 0.26, lime, { y0: H + RH + 2.25, z: -0.5 });
    });
    orders(b, VENT, lime, [[0.14, 0.08], [0.12, 0.18]]);
    for (const s of [-1, 1]) {
      const ang = Math.atan2(RH + 0.9, W / 2);
      b.at({ x: (s * W) / 4, y: H + (RH + 0.9) / 2 - 0.05, z: 0.025, rz: -s * ang }, () => b.aoStrip(Math.hypot(W / 2, RH + 0.9) - 1.2, 0.9, { k: 0.4 }));
    }
    // great window: three stepped orders with jamb shafts, the outer one a hood mould
    orders(b, GW, lime, [[0.26, 0.12], [0.24, 0.26], [0.2, 0.4]], true);
    // portal: three orders with shafts, oak doors under a carved tympanum, gabled hood
    orders(b, DOOR, lime, [[0.3, 0.12], [0.28, 0.27], [0.26, 0.42]], true);
    portalDoors(b, DOOR, lime, -FD + 0.25);
    // the portal's gabled hood stops below the great window's sill course (never into the glass)
    const hood = new THREE.Shape();
    hood.moveTo(-3.3, 0).lineTo(3.3, 0).lineTo(0, 2.05).lineTo(-3.3, 0);
    b.extrude(hood, 0.55, lime, { y: DY + 5.85, z: 0.62, tier: 'mid' });
    for (const s of [-1, 1]) pinnacle(b, lime, s * 3.45, DY + 5.85, 0.4, 0.34, 1.7);
    // the great window's sill: a weathered course under the lights with a drip, shade beneath it
    b.box(GW.w + 1.6, 0.32, 0.5, lime, { y0: GW.y - 0.32, z: 0.2, tint: 0xf3eee4 });
    b.box(GW.w + 1.4, 0.1, 0.3, lime, { y0: GW.y - 0.42, z: 0.3, tier: 'mid' });
    b.aoStrip(GW.w + 1.4, 0.6, { y: GW.y - 0.42, z: 0.02, k: 0.45 });
    // wash-down on the solid wall only (a decal across an opening would float in front of it):
    // either side of the great window from the eaves, and under the string course between the
    // portal and the lancets and outside them
    for (const s of [-1, 1]) {
      b.stain(4.6, 4.2, { x: s * 6.25, y: H - 0.2, z: 0.02, k: 0.7 });
      b.stain(1.7, 2.6, { x: s * 3.55, y: 6.25, z: 0.02, k: 0.55 });
      b.stain(2.0, 3.0, { x: s * 7.85, y: 6.25, z: 0.02, k: 0.55 });
    }
    // string course and the base plinth
    b.box(W + 0.4, 0.35, 0.35, lime, { y0: 6.3, z: 0.15, tier: 'mid' });
    b.box(W + 0.4, 0.7, 0.3, lime, { y0: 0, z: 0.12, tint: 0xd8d0c0 });
    b.aoGround(W + 0.4, 0.8, { y: PY, z: 0.27, k: 0.7 });
  });
  // octagonal turrets at the front corners: slit lights, string courses, an open arcaded lantern
  // stage and a crocketed spire with corner pinnacles
  for (const s of [-1, 1]) {
    const x = s * (W / 2 + 0.3), z = ZF + 0.1;
    const oct = { x, z, seg: 8, thetaStart: Math.PI / 8, flat: true };
    b.cyl(1.35, 17.5, lime, { ...oct, y0: 0 });
    for (const yy of [6.3, 12.4]) b.cyl(1.5, 0.4, lime, { ...oct, y0: yy, tier: 'mid' });
    b.cyl(1.58, 0.55, lime, { ...oct, y0: 17.4 });
    const ap = 1.35 * Math.cos(Math.PI / 8);
    for (const yy of [8.2, 13.6]) {
      const sl = { x: 0, y: 0, w: 0.34, h: 1.7, arch: 'pointed' };
      b.at({ x, y: yy, z: z + ap + 0.01 }, () => {
        b.pane(openingPath(sl, true), 'glassDark', { z: 0, tier: 'mid' });
        orders(b, sl, lime, [[0.1, 0.06]]);
      });
    }
    // lantern stage: eight shafts carrying pointed arches round a dark core
    b.inTier('mid', () => {
      for (let i = 0; i < 8; i++) {
        const a = (i / 8) * Math.PI * 2;
        b.box(0.26, 2.3, 0.26, lime, { x: x + Math.sin(a) * 1.14, y0: 17.95, z: z + Math.cos(a) * 1.14, ry: a });
        const ac = a + Math.PI / 8;
        b.at({ x: x + Math.sin(ac) * 1.08, y: 19.85, z: z + Math.cos(ac) * 1.08, ry: ac }, () => {
          const arch = new THREE.Shape();
          arch.moveTo(-0.45, 0).lineTo(0.45, 0).lineTo(0.45, 0.85).lineTo(-0.45, 0.85).lineTo(-0.45, 0);
          arch.holes.push(openingPath({ x: 0, y: -0.2, w: 0.62, h: 0.85, arch: 'pointed' }));
          b.extrude(arch, 0.2, lime, { z: 0.1 });
        });
      }
    });
    b.cyl(0.8, 2.6, 'mc_void', { x, y0: 17.95, z, seg: 8, tier: 'mid' });
    // louvres in the belfry openings: canted stone slats between the shafts, shade on the dark core
    b.inTier('mid', () => {
      for (let i = 0; i < 8; i++) {
        const ac = (i / 8) * Math.PI * 2 + Math.PI / 8;
        for (let y = 18.1; y < 19.75; y += 0.21) b.box(0.66, 0.035, 0.2, lime, { x: x + Math.sin(ac) * 0.98, y0: y, z: z + Math.cos(ac) * 0.98, ry: ac, rx: 0.62, tint: 0xc9c2b6 });
      }
    });
    b.cyl(1.45, 0.42, lime, { ...oct, y0: 20.7 });
    const sp0 = 21.1, sh = 6.4, sr = 1.18;
    b.cyl(sr, sh, lime, { ...oct, y0: sp0, r2: 0.06 });
    b.inTier('mid', () => {
      // crockets up the eight arrises (close to only: further off they crawl)
      for (let i = 0; i < 8; i++) {
        const a = (i / 8) * Math.PI * 2 + Math.PI / 8;
        for (let k = 1; k <= 3; k++) {
          const t = k / 4.2, rr = sr + (0.06 - sr) * t + 0.1;
          b.add(CROCKET, lime, { x: x + Math.sin(a) * (rr + 0.07), y: sp0 + sh * t + 0.1, z: z + Math.cos(a) * (rr + 0.07), ry: a, rx: 0.68, s: 0.78, tier: 'near' });
        }
      }
      // finial: a cross of four upturned leaves round a pointed bud
      const fy = sp0 + sh + 0.05;
      b.box(0.3, 0.12, 0.3, lime, { x, y0: fy - 0.08, z, ry: Math.PI / 4 });
      for (let i = 0; i < 4; i++) {
        const a = (i / 4) * Math.PI * 2;
        b.add(CROCKET, lime, { x: x + Math.sin(a) * 0.18, y: fy + 0.14, z: z + Math.cos(a) * 0.18, ry: a, rx: 0.6, s: 0.8, tier: 'near' });
      }
      b.add(new THREE.ConeGeometry(0.11, 0.7, 4), lime, { x, y: fy + 0.38, z, ry: Math.PI / 4 });
    });
    // four pinnacles on the lantern cap
    for (let i = 0; i < 4; i++) {
      const a = (i / 4) * Math.PI * 2 + Math.PI / 4;
      pinnacle(b, lime, x + Math.sin(a) * 1.2, 21.12, z + Math.cos(a) * 1.2, 0.24, 1.9);
    }
    b.collider(x, 9, z, 1.4, 9, 1.4);
    b.aoShape('blob', 4.4, 4.4, { x, y: PY + 0.012, z, rx: -Math.PI / 2, k: 0.45 });
  }
  // ---- side walls: five bays of tall pointed windows between stepped buttresses
  for (const s of [-1, 1]) {
    b.at({ x: s * (W / 2), z: (ZF + ZB) / 2, ry: s * Math.PI / 2 }, () => {
      const holes = [];
      for (let i = 0; i < 5; i++) holes.push({ x: -12 + i * 6, y: 3.4, w: 2.5, h: 8.2, arch: 'pointed' });
      b.wall(len, H, 0.8, holes, lime);
      for (const hl of holes) b.pane(openingPath(hl, true), 'mc_glassSide', { z: -0.5, uvRect: variantRect(Math.floor(b.rand() * 4), 4) });
      for (const hl of holes) {
        pointedRing(b, hl.x, hl.y, hl.w, hl.h, 0.22, lime, 0.12);
        b.box(0.14, 5.6, 0.2, lime, { x: hl.x, y0: hl.y, z: -0.25, tier: 'mid' });
        b.stain(hl.w + 0.4, 3.2, { x: hl.x, y: hl.y - 0.1, z: 0.02, k: 0.55 });
      }
      for (let i = 0; i <= 5; i++) {
        const x = -15 + i * 6;
        if (Math.abs(x) > len / 2 - 0.6) continue;
        buttress(b, lime, x, H);
      }
      // parapet with a moulded coping along the eaves
      b.box(len, 0.9, 0.5, lime, { y0: H, z: 0.05 });
      b.box(len + 0.2, 0.18, 0.7, lime, { y0: H + 0.9, z: 0.05, tint: 0xf3eee4, tier: 'mid' });
      b.aoStrip(len - 1, 1.6, { y: H, z: 0.02, k: 0.35 });
      b.stain(len - 1, 2.0, { y: H - 0.1, z: 0.03, k: 0.6 }); // stops above the window heads
      b.box(len, 0.7, 0.3, lime, { y0: 0, z: 0.12, tint: 0xd8d0c0 });
    });
  }
  // ---- east end: blind wall with a rose window
  b.at({ z: ZB, ry: Math.PI }, () => {
    const holes = [{ x: 0, y: 6, w: 5, h: 7.5, arch: 'pointed' }];
    b.wall(W, H, 0.9, holes, lime);
    for (const hl of holes) b.pane(openingPath(hl, true), 'mc_glassSide', { z: -0.5, uvRect: variantRect(Math.floor(b.rand() * 4), 4) });
    const gab = new THREE.Shape();
    gab.moveTo(-W / 2, 0).lineTo(W / 2, 0).lineTo(0, RH + 0.6).lineTo(-W / 2, 0);
    b.extrude(gab, 0.9, lime, { y: H });
  });
  // three granite steps up to the portal
  for (let i = 0; i < 3; i++) {
    const d = 3.0 - i * 0.9;
    b.box(8 - i * 0.8, PY + 0.17 * (i + 1), d, 'granite', { y0: 0, z: ZF + d / 2 });
  }
}

/** Two-storey Gothic cloister wing between the chapel and the neighbouring hall (side s). */
function cloisterWing(b, lime, s) {
  // runs from the chapel's side wall (hidden behind the corner turret) to the neighbouring hall
  const x0 = 9.0, x1 = 22, ZF = 3.5, ZB = -16, H = 10.2;
  const w = x1 - x0, cx = s * (x0 + w / 2);
  b.box(w, H, ZF - 3.0 - ZB, lime, { x: cx, y0: 0, z: (ZF - 3.0 + ZB) / 2 }); // core behind the cloister walk
  b.solid(w, H + 1, ZF - ZB, { x: cx, y0: 0, z: (ZF + ZB) / 2 });
  // a slate roof over the front range behind the battlements: its ridge parallel to the plaza with a
  // lead roll, hipped (with lead hip rolls) at the outer end and dying into the chapel's side wall at
  // the inner end (its hip buried in the chapel, a stepped lead flashing up the wall); a lead gutter
  // behind the parapet and a flat lead roof behind the ridge
  const rd = ZF - 0.7 - (ZB + 0.2), rz = (ZF - 0.7 + ZB + 0.2) / 2;
  const FR = 7.2, fz = ZF - 0.7 - FR / 2, RH = 3.5, y0r = H + 0.15;
  const xin = 9.0 - FR / 2 - 0.2, xout = x1 + 0.1; // inner end buried in the chapel wall (x = 9)
  const rw = xout - xin, rcx = s * (xin + rw / 2), ridge = rw - FR;
  b.box(w, 0.3, rd, 'slate', { x: cx, y0: H - 0.1, z: rz, tint: 0x7d838a }); // flat behind
  b.hip(rw, FR, RH, 'slate', { x: rcx, y0: y0r, z: fz, ridge });
  b.box(w, 0.14, 0.7, 'mc_lead', { x: cx, y0: y0r - 0.1, z: ZF - 0.7 - 0.2 }); // gutter behind the parapet
  b.inTier('mid', () => {
    const xr1 = xout - FR / 2; // outer ridge end
    b.cyl(0.13, xr1 - 9.0 + 0.1, 'mc_lead', { x: s * ((9.0 + xr1) / 2), y: y0r + RH + 0.06, z: fz, rz: Math.PI / 2, seg: 8 });
    // ridge capping: lead dressed down both slopes under the roll
    {
      const th = Math.atan2(RH, FR / 2);
      for (const sz of [-1, 1]) b.box(xr1 - 9.0 + 0.1, 0.04, 0.36, 'mc_lead', { x: s * ((9.0 + xr1) / 2), y: y0r + RH - Math.sin(th) * 0.15 + 0.01, z: fz + sz * Math.cos(th) * 0.15, rx: sz * th });
    }
    for (const sz of [-1, 1]) {
      b.strut(new THREE.Vector3(s * xr1, y0r + RH + 0.02, fz), new THREE.Vector3(s * xout, y0r + 0.04, fz + (sz * FR) / 2), 0.17, 'mc_lead');
    }
    // stepped lead flashing where the slopes meet the chapel's side wall
    const th = Math.atan2(RH, FR / 2), L = Math.hypot(FR / 2, RH);
    for (const sz of [-1, 1]) {
      b.box(0.08, 0.32, L, 'mc_lead', { x: s * 9.04, y: y0r + RH / 2 + 0.1, z: fz + (sz * FR) / 4, rx: sz * th });
    }
  });
  const bays = [-3.9, 0, 3.9].map((x) => x + s * 0.6);
  b.at({ x: cx, z: ZF }, () => {
    const holes = [];
    // ground floor: an open three-bay arcade (the cloister walk); upper floor: paired lancets
    for (const x of bays) holes.push({ x, y: PY, w: 2.7, h: 4.2, arch: 'pointed', open: true, door: true });
    const lights = [];
    for (const x of bays) for (const dx of [-0.58, 0.58]) lights.push({ x: x + dx, y: 6.0, w: 0.86, h: 2.5, arch: 'pointed' });
    b.wall(w, H, 0.8, [...holes, ...lights], lime);
    for (const l of lights) {
      b.pane(openingPath(l, true), 'mc_glassLancet', { z: -0.45, uvRect: variantRect(Math.floor(b.rand() * 4), 4) });
      pointedRing(b, l.x, l.y, l.w, l.h, 0.14, lime, 0.08);
    }
    for (const x of bays) b.box(0.3, 0.3, 0.3, lime, { x, y0: 5.75, z: 0.1, tier: 'mid' }); // sill corbel under each pair
    b.box(w - 1.2, 4.4, 0.2, 'mc_walk', { y0: 0, z: -2.9, tint: 0xa49c90 }); // back wall of the walk, in shade
    b.box(w - 1.2, 0.2, 2.2, 'mc_walk', { y0: 4.5, z: -1.8, tint: 0x8a8378 }); // walk ceiling
    // a segmental stone vault over each bay, transverse ribs between, warm with the lanterns' light
    b.inTier('mid', () => {
      const VR = 2.2, half = Math.asin(1.85 / VR);
      const arc = { y: 4.48 - VR, rx: Math.PI / 2, open: true, seg: 14, thetaStart: Math.PI - half, thetaLength: 2 * half };
      for (const x of bays) b.cyl(VR, 2.25, 'mc_vault', { ...arc, x, z: -1.72 });
      for (const x of [bays[0] - 1.95, bays[0] + 1.95, bays[2] - 1.95, bays[2] + 1.95]) b.cyl(VR - 0.1, 0.24, 'mc_vault', { ...arc, x, z: -1.72, tint: 0xd8cfbf });
    });
    for (const x of bays) {
      // a small iron lantern hanging in each bay
      b.box(0.02, 0.5, 0.02, 'iron', { x, y0: 4.0, z: -1.5 });
      b.cyl(0.1, 0.3, 'mc_lampLit', { x, y0: 3.7, z: -1.5, seg: 6, tier: 'mid' });
      b.cyl(0.15, 0.12, 'iron', { x, y0: 4.0, z: -1.5, seg: 6, r2: 0.03, tier: 'mid' });
    }
    b.aoStrip(w - 1.2, 3.0, { y: 4.5, z: -2.78, k: 0.75 });
    // a pointed oak door in the back wall of the middle bay
    b.at({ x: bays[1], z: -2.78 }, () => {
      const dr = { x: 0, y: PY, w: 1.5, h: 2.7, arch: 'pointed' };
      b.pane(openingPath(dr, true), 'mc_oak', { z: 0.01, tier: 'mid' });
      pointedRing(b, 0, PY, 1.5, 2.7, 0.16, lime, 0.12);
    });
    for (const x of bays) orders(b, { x, y: PY, w: 2.7, h: 4.2 }, lime, [[0.2, 0.1], [0.16, 0.22]]);
    // string course, corbel table and battlements (parapet wall, merlons with copings)
    b.box(w, 0.3, 0.35, lime, { y0: 5.2, z: 0.15, tier: 'mid' });
    // the parapet stands out on the corbel table (0.4 m proud of the wall), thick enough to read
    b.box(w + 0.3, 0.32, 0.8, lime, { y0: H - 0.32, z: 0.0 });
    b.inTier('mid', () => {
      for (let x = -w / 2 + 0.35; x < w / 2 - 0.2; x += 0.62) b.box(0.22, 0.34, 0.4, lime, { x, y0: H - 0.66, z: 0.2 });
    });
    b.aoStrip(w, 1.1, { y: H - 0.32, z: 0.01, k: 0.5 });
    b.box(w + 0.2, 0.75, 0.75, lime, { y0: H, z: 0.02 });
    b.box(w + 0.3, 0.12, 0.88, lime, { y0: H + 0.75, z: 0.02, tint: 0xf3eee4 });
    b.inTier('mid', () => {
      const n = Math.floor(w / 1.75);
      const step = w / n;
      for (let i = 0; i < n; i++) {
        const x = -w / 2 + step * (i + 0.5);
        if (i % 2) {
          // a cross loop cut clean through the merlon, dark inside
          const m = new THREE.Shape();
          m.moveTo(-0.475, 0).lineTo(0.475, 0).lineTo(0.475, 0.72).lineTo(-0.475, 0.72).lineTo(-0.475, 0);
          const c = new THREE.Path(), vw = 0.045, hw = 0.13, ah = 0.035, cy = 0.42;
          c.moveTo(-vw, 0.13).lineTo(vw, 0.13).lineTo(vw, cy - ah).lineTo(hw, cy - ah).lineTo(hw, cy + ah).lineTo(vw, cy + ah).lineTo(vw, 0.6).lineTo(-vw, 0.6).lineTo(-vw, cy + ah).lineTo(-hw, cy + ah).lineTo(-hw, cy - ah).lineTo(-vw, cy - ah).lineTo(-vw, 0.13);
          m.holes.push(c);
          b.extrude(m, 0.72, lime, { x, y: H + 0.87, z: 0.38 });
          b.box(0.4, 0.6, 0.1, 'mc_void', { x, y0: H + 0.94, z: -0.05, tier: 'near' });
        } else b.box(0.95, 0.72, 0.72, lime, { x, y0: H + 0.87, z: 0.02 });
        b.box(1.05, 0.1, 0.86, lime, { x, y0: H + 1.59, z: 0.02, tint: 0xf3eee4 });
        b.gable(1.05, 0.86, 0.2, lime, { x, y0: H + 1.69, z: 0.02, tint: 0xf3eee4 }); // weathered coping
      }
    });
    b.stain(w - 1, 1.2, { y: H - 0.7, z: 0.02, k: 0.7 }); // above the lancets' heads only
    b.aoGround(w, 0.8, { y: PY, z: 0.0, k: 0.65 });
  });
  // corner buttress at the outer end with a pinnacle
  b.box(1.0, H + 0.9, 1.0, lime, { x: s * (x1 - 0.4), y0: 0, z: ZF + 0.25 });
  pinnacle(b, lime, s * (x1 - 0.4), H + 0.9, ZF + 0.25, 0.7, 2.4);
  b.aoShape('blob', 2.4, 2.4, { x: s * (x1 - 0.4), y: PY + 0.012, z: ZF + 0.25, rx: -Math.PI / 2, k: 0.45 });
}

function buttress(b, lime, x, H) {
  b.box(1.0, H * 0.55, 1.5, lime, { x, y0: 0, z: 0.75 });
  b.box(0.85, H * 0.45, 1.0, lime, { x, y0: H * 0.55, z: 0.5 });
  const wedge = new THREE.Shape();
  wedge.moveTo(0, 0).lineTo(1.5, 0).lineTo(0, 1.1).lineTo(0, 0);
  b.extrude(wedge, 1.0, lime, { x: x + 0.5, y: H * 0.55, z: 0, ry: -Math.PI / 2, tier: 'mid' });
  b.add(new THREE.ConeGeometry(0.42, 2.4, 4), lime, { x, y: H + 1.9, z: 0.45, ry: Math.PI / 4, tier: 'mid' });
  b.box(0.7, 0.9, 0.7, lime, { x, y0: H, z: 0.45, tier: 'mid' });
}

/** Moulded band round a pointed opening (o.w wide, o.h tall from y), standing proud by `proud`. */
function pointedRing(b, x, y, w, h, wd, mat, proud) {
  const outer = { x: 0, y: 0, w: w + wd * 2, h: h + wd * 1.2, arch: 'pointed' };
  const r = outer.w * 0.8, rise = Math.sqrt(r * r - (outer.w / 2) ** 2);
  const ri = w * 0.8, risei = Math.sqrt(ri * ri - (w / 2) ** 2);
  const s = new THREE.Shape();
  const ys = outer.h - rise, ysi = h - risei;
  const a = Math.acos((r - outer.w / 2) / r), ai = Math.acos((ri - w / 2) / ri);
  s.moveTo(outer.w / 2, ys);
  s.absarc(outer.w / 2 - r, ys, r, 0, a, false);
  s.absarc(-outer.w / 2 + r, ys, r, Math.PI - a, Math.PI, false);
  s.lineTo(-w / 2, ysi);
  s.absarc(-w / 2 + ri, ysi, ri, Math.PI, Math.PI - ai, true);
  s.absarc(w / 2 - ri, ysi, ri, ai, 0, true);
  s.lineTo(outer.w / 2, ys);
  b.extrude(s, 0.22, mat, { x, y, z: proud, tier: 'mid' });
}

/** Small Gothic pinnacle: square shaft, cap, crocketed spirelet with a bud finial. */
function pinnacle(b, mat, x, y, z, w0, h) {
  const w = Math.max(w0, 0.46);
  b.inTier('mid', () => {
    b.box(w, h * 0.42, w, mat, { x, y0: y, z });
    b.box(w * 1.25, h * 0.05, w * 1.25, mat, { x, y0: y + h * 0.42, z });
    b.add(new THREE.ConeGeometry(w * 0.72, h * 0.53, 4), mat, { x, y: y + h * 0.47 + h * 0.265, z, ry: Math.PI / 4 });
    // crisp crockets up the four arrises of the spirelet (close to only: further off they are a
    // pixel or two and crawl) and a pointed finial
    for (let i = 0; i < 4; i++) {
      const a = (i / 4) * Math.PI * 2 + Math.PI / 4;
      for (const t of [0.3, 0.62]) {
        const rr = w * 0.72 * (1 - t) + w * 0.12;
        b.add(CROCKET, mat, { x: x + Math.sin(a) * rr, y: y + h * (0.47 + 0.53 * t), z: z + Math.cos(a) * rr, ry: a, rx: 0.68, s: w * 1.05, tier: 'near' });
      }
    }
    b.add(new THREE.ConeGeometry(w * 0.16, w * 0.9, 4), mat, { x, y: y + h + w * 0.4, z, ry: Math.PI / 4 });
  });
}

/** Stepped moulded orders round a pointed opening hl: [[ring width, proud], ...] from the inside
 * out; with shafts, a slim jamb shaft with a capital stands in each step. */
function orders(b, hl, mat, list, shafts = false) {
  let w = hl.w, h = hl.h;
  for (const [wd, proud] of list) {
    pointedRing(b, hl.x, hl.y, w, h, wd, mat, proud);
    if (shafts) {
      const r = w * 0.8, rise = Math.sqrt(r * r - (w / 2) ** 2), spring = hl.y + h - rise;
      for (const s of [-1, 1]) {
        const sx = hl.x + s * (w / 2 + wd * 0.5);
        b.cyl(0.1, spring - hl.y - 0.3, mat, { x: sx, y0: hl.y, z: proud + 0.04, seg: 8, tier: 'mid' });
        b.box(0.3, 0.26, 0.3, mat, { x: sx, y0: spring - 0.3, z: proud - 0.02, tier: 'mid' });
      }
    }
    w += wd * 2;
    h += wd * 1.2;
  }
}

/** Geometric bar tracery for the great window hl (four lights): one extruded stone grille with
 * four lancet lights, two trefoils over the pairs, a cusped quatrefoil roundel in the head and two
 * small trefoils beside it. Front face at z. */
function tracery(b, hl, mat, z) {
  const sh = openingPath({ ...hl, x: 0, y: 0 }, true);
  const lw = GW_LW, xs = GW_XS;
  for (const x of xs) sh.holes.push(openingPath({ x, y: 0.25, w: lw, h: GW_LT + lw * 0.62, arch: 'pointed' }));
  const foil = (cx, cy, R, lobes, rot) => {
    const p = new THREE.Path();
    const n = 54;
    for (let i = 0; i <= n; i++) {
      const t = (i / n) * Math.PI * 2;
      const rr = R * (0.66 + 0.34 * Math.abs(Math.cos((lobes / 2) * (t - rot))) ** 0.7);
      const px = cx + Math.cos(t) * rr, py = cy + Math.sin(t) * rr;
      if (i === 0) p.moveTo(px, py);
      else if (i < n) p.lineTo(px, py);
    }
    p.closePath();
    return p;
  };
  for (const [x, y, r, lobes, rot] of GW_FOILS) sh.holes.push(foil(x, y, r, lobes, rot));
  b.extrude(sh, 0.3, mat, { x: hl.x, y: hl.y, z, tier: 'mid', curveSegments: 14 });
  // mullion fronts: a roll moulding down each mullion catches the light
  for (let i = 0; i < 3; i++) {
    const x = (xs[i] + xs[i + 1]) / 2;
    b.cyl(0.075, GW_LT - 0.2, mat, { x: hl.x + x, y0: hl.y + 0.25, z: z + 0.02, seg: 6, tier: 'mid' });
  }
  // a chamfered roll round each foil's eye so the cusping catches light and shade
  b.inTier('mid', () => {
    for (const [x, y, r] of GW_FOILS) b.add(new THREE.TorusGeometry(r * 1.02, 0.045, 4, 32), mat, { x: hl.x + x, y: hl.y + y, z: z + 0.01 });
  });
}

/** Oak double doors with iron strap hinges under a carved stone tympanum, set at z in a pointed
 * doorway hl. */
function portalDoors(b, hl, mat, z) {
  const r = hl.w * 0.8, rise = Math.sqrt(r * r - (hl.w / 2) ** 2), spring = hl.y + hl.h - rise;
  const dh = spring - hl.y - 0.28, lw = hl.w / 2 - 0.03;
  for (const s of [-1, 1]) {
    const cx = hl.x + s * (lw / 2 + 0.03);
    b.box(lw, dh, 0.12, 'mc_oak', { x: cx, y0: hl.y, z: z - 0.06 });
    b.inTier('mid', () => {
      for (let k = 0; k < 5; k++) b.box(0.05, dh - 0.1, 0.03, 'mc_oak', { x: cx - lw / 2 + 0.17 + k * ((lw - 0.34) / 4), y0: hl.y + 0.05, z: z + 0.01, tint: 0x8a8a8a });
      for (const hy of [0.35, dh * 0.5, dh - 0.45]) {
        b.box(lw * 0.78, 0.07, 0.025, 'lm_lampIron', { x: hl.x + s * (0.03 + lw * 0.5), y0: hl.y + hy, z: z + 0.035 });
        b.sphere(0.05, 'lm_lampIron', { x: hl.x + s * (lw * 0.17), y: hl.y + hy + 0.035, z: z + 0.05, seg: 6, rings: 4 });
      }
      b.cyl(0.11, 0.02, 'lm_lampIron', { x: hl.x + s * 0.28, y: hl.y + dh * 0.48, z: z + 0.05, rx: Math.PI / 2, seg: 10, open: true });
    });
  }
  // lintel and tympanum (the head of the doorway, carved roundel)
  b.box(hl.w + 0.1, 0.28, 0.4, mat, { x: hl.x, y0: spring - 0.28, z: z - 0.05 });
  const a = Math.acos((r - hl.w / 2) / r);
  const ty = new THREE.Shape();
  ty.moveTo(hl.w / 2, 0);
  ty.absarc(hl.w / 2 - r, 0, r, 0, a, false);
  ty.absarc(-hl.w / 2 + r, 0, r, Math.PI - a, Math.PI, false);
  ty.lineTo(hl.w / 2, 0);
  b.extrude(ty, 0.3, mat, { x: hl.x, y: spring, z: z - 0.1, tint: 0xe6dccb });
  b.inTier('mid', () => {
    b.cyl(0.62, 0.12, mat, { x: hl.x, y: spring + 0.95, z: z - 0.04, rx: Math.PI / 2, seg: 20, open: true });
    b.cyl(0.4, 0.08, mat, { x: hl.x, y: spring + 0.95, z: z - 0.06, rx: Math.PI / 2, seg: 16 });
  });
}
