import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { PropLayer } from './layer.js';
import { planProps } from './placement.js';
import { createAtlas, streetKey } from './atlas.js';
import { createPropMaterial, createSignMaterial, createPanelMaterial, createLightPoolMaterial, signQuadGeometry, PROP_UNIFORMS } from './materials.js';
import { createPropPhysics } from './physics.js';
import { createPropQueries } from './queries.js';
import { createSignalController } from './signalctl.js';
import { buildAcorn, buildGasLamp } from './models/lamps.js';
import { buildSignalPole, buildSignalArm, buildSignalHead, buildPedHead } from './models/signals.js';
import {
  buildHydrant, buildMailbox, buildNewsbox, buildCompactor, buildBench, buildBollard, buildMeter, buildPayStation, buildPlanter, buildCafeTable, buildCafeChair, buildUmbrella, buildBikeHoop, buildFireAlarm, buildAFrame,
} from './models/furniture.js';
import { buildHeadhouse, buildHeadhouseWell, HEADHOUSE, HEADHOUSE_WELL, buildPylon, buildEntrance, buildShelterFrame, buildShelterGlass } from './models/transit.js';
import {
  buildFencePanel, buildHoopEdge, buildFencePost, buildGatePillar, buildGateLeaf, buildTrashBags, buildStatue, buildCone, buildDrum, buildBarricade, buildSignStand, buildArrowBoard, buildRoadPlate, buildExcavator, buildSpoilPile, buildUtilityPole, buildWireSpan, buildBike, buildDockPost, buildBikeKiosk, buildSignPost, buildNamePost,
} from './models/misc.js';

// Street props system (owner: streetprops). Entry point: `await createProps(ctx, onProgress)`.
//
// ctx.props = {
//   signals: { intersections, query(x, z, dirX, dirZ, maxDist), stateFor(id, dirX, dirZ) }   // traffic API
//   lamps:   [{x, y, z, gas, ground}]  lamp head positions (for lighting / atmosphere systems)
//   obstaclesNear(x, z, r, out?) -> [{x, z, r} | {x, z, x2, z2, r}]  static props (pedestrian avoidance)
//   parkingBlocked(x, z, halfLen?) -> bool, noParkingZones  hydrant / bus stop / dock / cafe / roadwork curb zones
//   solidAt(x, z) -> bool  inside a paved/solid prop footprint (headhouse + apron, statue plinth): no grass there
//   laneAudit  placement check of props against travel lanes and junction turn connectors
//   Benches and hydrants actually placed get slot.placed = true (slot x/z updated if moved).
//   layers:  Map name -> PropLayer, stats(), count, dispose()
// }
// One draw call per visible (model, LOD); everything instanced from ctx.world.slots plus placements
// derived from roads, intersections, POIs and parks (see placement.js).

function newsrow(lod, variants) {
  const gs = variants.map((v, i) => buildNewsbox(lod, v).translate((i - 1) * 0.5, 0, 0));
  const g = mergeGeometries(gs, false);
  gs.forEach((x) => x.dispose());
  g.computeBoundingBox();
  g.computeBoundingSphere();
  return g;
}

// name: [builder(lod), lod switch distances (m), cull distance (m), options]
const SPECS = {
  acorn: [buildAcorn, [28, 110, Infinity], 480],
  gaslamp: [buildGasLamp, [24, 90, Infinity], 320],
  signalPole: [buildSignalPole, [35, 140, Infinity], 520],
  signalArm: [buildSignalArm, [60, Infinity], 520],
  signalHead: [buildSignalHead, [30, 120, Infinity], 460, { state: true }],
  pedHead: [buildPedHead, [22, 70, Infinity], 170, { state: true }],
  hydrant: [buildHydrant, [22, Infinity], 140],
  mailbox: [buildMailbox, [22, Infinity], 140],
  newsrowA: [(l) => newsrow(l, [0, 1, 2]), [20, Infinity], 120],
  newsrowB: [(l) => newsrow(l, [3, 4, 0]), [20, Infinity], 120],
  compactor: [(l) => buildCompactor(l, false), [22, Infinity], 160],
  compactorBlue: [(l) => buildCompactor(l, true), [22, Infinity], 160],
  bench: [buildBench, [22, Infinity], 150],
  bollard: [buildBollard, [18, Infinity], 110],
  meter: [buildMeter, [16, Infinity], 110],
  paystation: [buildPayStation, [20, Infinity], 140],
  planter: [buildPlanter, [22, Infinity], 160],
  cafeTable: [buildCafeTable, [18, Infinity], 110],
  cafeChair: [buildCafeChair, [18, Infinity], 110],
  umbrellaGreen: [(l) => buildUmbrella(l, [0x24452f, 0xe9e1cc]), [26, Infinity], 200],
  umbrellaRed: [(l) => buildUmbrella(l, [0x7a1d22, 0xe9e1cc]), [26, Infinity], 200],
  bike: [buildBike, [20, Infinity], 120],
  bikeHoop: [buildBikeHoop, [16, Infinity], 100],
  fireAlarm: [buildFireAlarm, [20, Infinity], 140],
  aframe: [(l) => buildAFrame(l), [14, Infinity], 90],
  dockPost: [buildDockPost, [18, Infinity], 110],
  bikeKiosk: [() => buildBikeKiosk(), [Infinity], 150],
  headhouse: [buildHeadhouse, [45, 160, Infinity], 600],
  pylon: [buildPylon, [40, Infinity], 300],
  entrance: [buildEntrance, [40, Infinity], 250],
  shelterFrame: [buildShelterFrame, [40, Infinity], 300],
  shelterGlass: [() => buildShelterGlass(), [Infinity], 220, { glass: true, shadow: false }],
  fencePanel: [buildFencePanel, [22, 70, Infinity], 300],
  fencePanelB: [(l) => buildFencePanel(l, 1), [22, 70, Infinity], 300],
  fencePanelC: [(l) => buildFencePanel(l, 2), [22, 70, Infinity], 300],
  hoopEdge: [buildHoopEdge, [16, Infinity], 70, { shadow: false }],
  gateLeaf: [buildGateLeaf, [30, Infinity], 200],
  trashBags: [buildTrashBags, [20, Infinity], 120],
  statue: [buildStatue, [45, Infinity], 400],
  fencePost: [buildFencePost, [22, Infinity], 200],
  gatePillar: [buildGatePillar, [40, Infinity], 300],
  cone: [buildCone, [18, Infinity], 120],
  drum: [buildDrum, [20, Infinity], 150],
  barricade: [() => buildBarricade(), [Infinity], 150],
  signStand: [() => buildSignStand(), [Infinity], 120],
  arrowBoard: [buildArrowBoard, [30, Infinity], 260],
  roadPlate: [() => buildRoadPlate(), [Infinity], 120, { shadow: false }],
  excavator: [buildExcavator, [35, Infinity], 260],
  spoilPile: [buildSpoilPile, [20, Infinity], 140],
  utilityPole: [(l) => buildUtilityPole(l, 0), [40, 150, Infinity], 500],
  utilityPoleT: [(l) => buildUtilityPole(l, 1), [40, 150, Infinity], 500],
  wireSpan: [() => buildWireSpan(), [Infinity], 260, { shadow: false }],
  signPost: [() => buildSignPost(), [Infinity], 160],
  namePost: [buildNamePost, [25, Infinity], 220],
};

const LOD_SCALE = { low: 0.6, medium: 0.8, high: 1, ultra: 1.3 };
const POINT_LIGHTS = { low: 0, medium: 4, high: 8, ultra: 12 };
const LAMP_2700K = 0xffa957; // incandescent / 2700K LED street lighting

const _mat = new THREE.Matrix4();
const _q = new THREE.Quaternion();
const _pos = new THREE.Vector3();
const _scl = new THREE.Vector3();
const _yAxis = new THREE.Vector3(0, 1, 0);
const _frustum = new THREE.Frustum();
const _pm = new THREE.Matrix4();
const _fwd = new THREE.Vector3();

const _qx = new THREE.Quaternion();
const _xAxis = new THREE.Vector3(1, 0, 0);
// layers that keep LOD1 shadows (tall or large silhouettes)
const TALL_SHADOW = new Set(['arrowBoard', 'excavator', 'acorn', 'gaslamp', 'signalPole', 'signalArm', 'utilityPole', 'utilityPoleT', 'headhouse', 'shelterFrame', 'entrance', 'pylon', 'gatePillar', 'umbrellaGreen', 'umbrellaRed', 'statue']);
// contact-shadow blob size relative to each layer's LOD0 footprint
// solid footprints for solidAt(): layer, half extents (local x, z) and the local z offset of the centre
const SOLID = [
  ['headhouse', HEADHOUSE.w / 2 + 0.6, HEADHOUSE.d / 2 + 1.1, -0.5],
  ['statue', 1.0, 1.0, 0],
];
const CONTACT = {
  bench: 1.15, compactor: 1.35, compactorBlue: 1.35, mailbox: 1.5, newsrowA: 1.15, newsrowB: 1.15, planter: 1.1, cafeTable: 1.5,
  aframe: 1.4, hydrant: 1.7, trashBags: 1.15, fireAlarm: 1.7, paystation: 1.4, bikeKiosk: 1.2,
  bikeHoop: 1.3, bike: 0.95, dockPost: 1.5, cafeChair: 1.25, meter: 2.2, statue: 1.15,
  acorn: 1.25, gaslamp: 1.4, cone: 1.3, drum: 1.2, excavator: 1.0, arrowBoard: 0.75, spoilPile: 1.1, gatePillar: 1.12,
};
// tall, thin occluders that dither out between the camera and the player (bins, benches and
// other low furniture never do)
const FADE_LAYERS = new Set(['acorn', 'gaslamp', 'signalPole', 'signPost', 'namePost', 'utilityPole', 'utilityPoleT', 'pylon', 'bollard', 'fencePost']);
let _contactMat = null;
// Stair well portal: the well lies below grade, where the ground would hide it. It is drawn before
// everything else; each fragment below grade is kept only if its view ray crosses the headhouse floor
// opening, and it writes the depth of that crossing point, so the ground (behind the opening plane)
// loses the depth test there while the headhouse walls, people and cars in front still cover it. The
// well's own surfaces keep their depth order inside a thin band behind the crossing point (decals
// therefore never overlap a wall: they sit in holes cut for them). Above grade (the tiled walls
// inside the kiosk) it draws like any surface. Light is baked into the vertex colours; the shader
// adds tile, grime, wear and an analytic contact occlusion along every floor / wall / riser corner.
function wellMaterial(stair, atlas) {
  const W = HEADHOUSE_WELL;
  const rect = (k) => new THREE.Vector4(...(atlas?.has(k) ? atlas.rect(k) : [0, 0, 0, 0]));
  return new THREE.ShaderMaterial({
    name: 'prop-well',
    vertexColors: true,
    side: THREE.FrontSide,
    uniforms: {
      uOpen: { value: new THREE.Vector4(W.x0, W.x1, W.z0, W.z1) },
      uY: { value: W.y },
      uStair: { value: new THREE.Vector4(stair.z0, stair.run, stair.rise, stair.yBot) },
      uMouth: { value: new THREE.Vector4(stair.zl, stair.zm, stair.zs, stair.yP) },
      uPass: { value: new THREE.Vector4(stair.zF, stair.yTop, stair.mx, 0) },
      uPrint: { value: atlas?.texture || null },
      uMapRect: { value: rect('wellMap') },
      uSignRect: { value: rect('wellSign') },
    },
    vertexShader: /* glsl */ `
      attribute float aKind;
      attribute vec2 aUv;
      varying vec3 vCol;
      varying vec3 vLocal;
      varying vec3 vWorld;
      varying vec3 vCamL;
      varying float vKind;
      varying vec2 vUv;
      void main() {
        mat4 M = modelMatrix * instanceMatrix;
        vec4 w = M * vec4(position, 1.0);
        vCol = color;
        vKind = aKind;
        vUv = aUv;
        vLocal = position;
        vWorld = w.xyz;
        vCamL = (inverse(M) * vec4(cameraPosition, 1.0)).xyz;
        gl_Position = projectionMatrix * viewMatrix * w;
      }`,
    fragmentShader: /* glsl */ `
      uniform mat4 projectionMatrix;
      uniform vec4 uOpen;
      uniform float uY;
      uniform vec4 uStair;
      uniform vec4 uMouth;
      uniform vec4 uPass;
      uniform sampler2D uPrint;
      uniform vec4 uMapRect;
      uniform vec4 uSignRect;
      varying vec3 vCol;
      varying vec3 vLocal;
      varying vec3 vWorld;
      varying vec3 vCamL;
      varying float vKind;
      varying vec2 vUv;
      float wHash(vec2 p) { return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }
      float wNoise(vec2 p) {
        vec2 i = floor(p), f = fract(p);
        f = f * f * (3.0 - 2.0 * f);
        return mix(mix(wHash(i), wHash(i + vec2(1.0, 0.0)), f.x), mix(wHash(i + vec2(0.0, 1.0)), wHash(i + vec2(1.0, 1.0)), f.x), f.y);
      }
      // walking surface under z: top floor, treads, landing, passage flight, passage
      float floorAt(float z) {
        if (z < uStair.x) return uY;
        if (z < uMouth.x) return uY - (floor((z - uStair.x) / uStair.y) + 1.0) * uStair.z;
        if (z < uMouth.y) return uStair.w;
        if (z < uMouth.z) return uStair.w - (floor((z - uMouth.y) / uStair.y) + 1.0) * uStair.z;
        return uMouth.w;
      }
      // pitch line through the nosings (the tile band and skirting follow it)
      float pitchAt(float z) {
        float y = max(uY - max(z - uStair.x, 0.0) / uStair.y * uStair.z, uStair.w);
        if (z > uMouth.y) y = max(uStair.w - (z - uMouth.y) / uStair.y * uStair.z, uMouth.w);
        return y;
      }
      // the map niche beside the mouth stays at landing level
      bool inNiche(vec3 p) { return p.x > uPass.z && p.z > uMouth.y - 0.06 && p.z < uOpen.w + 0.05; }
      void main() {
        if (vLocal.y < uY - 1e-3) {
          vec3 d = vLocal - vCamL;
          if (vCamL.y <= uY + 0.02 || d.y >= -1e-4) discard;
          float t = (uY - vCamL.y) / d.y;
          vec3 h = vCamL + d * t;
          if (h.x < uOpen.x || h.x > uOpen.y || h.z < uOpen.z || h.z > uOpen.w) discard;
          // depth of the crossing point, with the well's own depth order kept in a band behind it
          // (thin enough that the well stays in front of the paving 0.12 m below the opening plane)
          vec4 clip = projectionMatrix * viewMatrix * vec4(cameraPosition + (vWorld - cameraPosition) * (t + (1.0 - t) * 0.03), 1.0);
          gl_FragDepth = clamp(0.5 * clip.z / clip.w + 0.5, 0.0, 1.0);
        } else {
          gl_FragDepth = gl_FragCoord.z;
        }
        vec3 p = vLocal;
        vec3 nrm = cross(dFdx(p), dFdy(p));
        nrm /= max(length(nrm), 1e-9);
        vec3 c = vCol;
        float k = vKind;
        float fl = inNiche(p) ? uStair.w : floorAt(p.z);
        float dW = min(p.x - uOpen.x, uOpen.y - p.x);
        if (k > 1.5 && k < 3.5) {
          // printed map / wayfinding band from the signage atlas
          vec4 R = k < 2.5 ? uMapRect : uSignRect;
          c *= texture2D(uPrint, R.xy + vUv * R.zw).rgb;
        }
        if (k > 0.5 && k < 1.5) {
          // cream subway tile in running bond: per-tile glaze variation, a few stained tiles, grout
          // that darkens towards the floor, rising soot and seep streaks, green band, dark skirting
          bool side = abs(nrm.x) > 0.7;
          vec2 uv = side ? p.zy : p.xy;
          float above = p.y - (inNiche(p) ? uStair.w : pitchAt(p.z));
          vec2 g = uv / vec2(0.15, 0.075);
          g.x += step(1.0, mod(floor(g.y), 2.0)) * 0.5;
          vec2 id = floor(g), f = fract(g);
          float aa = clamp(1.0 - max(fwidth(g.x), fwidth(g.y)) * 1.5, 0.0, 1.0);
          float grout = max(1.0 - smoothstep(0.0, 0.07, min(f.x, 1.0 - f.x)), 1.0 - smoothstep(0.0, 0.12, min(f.y, 1.0 - f.y)));
          float th = wHash(id + (side ? vec2(sign(p.x) * 37.0, 0.0) : vec2(0.0, 91.0)));
          c *= mix(1.0, 0.95 + 0.09 * th, aa);
          if (th > 0.972) c *= mix(vec3(1.0), vec3(0.88, 0.84, 0.72), aa);
          float low = 1.0 - smoothstep(0.0, 0.8, above);
          c *= 1.0 - (0.22 + 0.22 * low) * grout * aa;
          float n1 = wNoise(uv * vec2(2.3, 4.0));
          c *= mix(vec3(1.0), vec3(0.74, 0.7, 0.62) + 0.12 * n1, low * (0.45 + 0.55 * n1));
          float col = wNoise(vec2(uv.x * 5.5, uv.y * 0.45)) * wNoise(vec2(uv.x * 17.0 + 3.0, uv.y * 0.9));
          float seep = smoothstep(0.22, 0.5, col) * exp(-max(uY - p.y, 0.0) * 0.7) * step(p.y, uY);
          c *= mix(vec3(1.0), vec3(0.8, 0.76, 0.66), seep * 0.7);
          float band = smoothstep(1.17, 1.185, above) * (1.0 - smoothstep(1.295, 1.31, above));
          c *= mix(vec3(1.0), vec3(0.3, 0.52, 0.38), band);
          c *= mix(1.0, 0.55, 1.0 - smoothstep(0.13, 0.145, above));
        }
        if (k > 3.5 && k < 4.5) {
          // granite treads and stone flags: mottle, a polished worn path down the middle, grit, gum
          vec2 q = p.xz;
          c *= 0.9 + 0.12 * wNoise(q * 5.0) + 0.06 * wNoise(q * 21.0);
          c *= 1.0 + 0.09 * (1.0 - smoothstep(0.2, 0.7, abs(p.x)));
          if (p.z > uMouth.x - 0.01 && (p.z < uMouth.y - 0.06 || p.z > uMouth.z - 0.01 || p.x > uPass.z)) {
            vec2 fg = q / 0.45;
            vec2 ff = fract(fg);
            float jt = 1.0 - smoothstep(0.0, 0.035, min(min(ff.x, 1.0 - ff.x), min(ff.y, 1.0 - ff.y)));
            c *= (0.93 + 0.1 * wHash(floor(fg))) * (1.0 - 0.3 * jt * clamp(1.0 - fwidth(fg.x) * 3.0, 0.0, 1.0));
          }
          vec2 gc = q * 6.0;
          vec2 gi = floor(gc);
          float gr = length(fract(gc) - 0.5 - (vec2(wHash(gi + 3.1), wHash(gi + 7.7)) - 0.5) * 0.5);
          if (wHash(gi) > 0.86) c *= mix(0.62, 1.0, smoothstep(0.035, 0.05 + fwidth(gc.x) * 0.5, gr));
        }
        if (k > 6.5) {
          // abrasive nosing strip: grooves along the edge, the yellow worn grey in the walking line
          float gz = abs(fract(vUv.y * 3.0) - 0.5) * 2.0;
          c *= 0.78 + 0.22 * smoothstep(0.25, 0.6, gz);
          float wear = (1.0 - smoothstep(0.15, 0.65, abs(p.x))) * wNoise(p.xz * vec2(14.0, 3.0));
          c = mix(c, vec3(dot(c, vec3(0.33))) * 0.9, wear * 0.55);
        }
        // contact occlusion: floors darken against walls and risers, walls and risers against floors
        if (k < 4.5 || k > 6.5) {
          float ao = 1.0;
          if (abs(nrm.y) > 0.7) {
            ao *= 0.56 + 0.44 * smoothstep(0.0, 0.4, dW);
            float zr = -1.0;
            if (p.z > uStair.x && p.z < uMouth.x) zr = mod(p.z - uStair.x, uStair.y);
            if (p.z > uMouth.y && p.z < uMouth.z && p.x < uPass.z) zr = mod(p.z - uMouth.y, uStair.y);
            if (zr >= 0.0) ao *= 0.6 + 0.4 * smoothstep(0.0, 0.11, zr);
            ao *= 0.66 + 0.34 * smoothstep(0.0, 0.35, uPass.x - p.z);
            if (p.x > uPass.z && p.z < uOpen.w) ao *= 0.66 + 0.34 * smoothstep(0.0, 0.3, uOpen.w - p.z);
          } else if (abs(nrm.x) > 0.7) {
            ao *= 0.5 + 0.5 * smoothstep(0.0, 0.55, p.y - fl);
            ao *= 0.7 + 0.3 * smoothstep(0.0, 0.4, uPass.y - p.y);
          } else {
            ao *= 0.62 + 0.38 * smoothstep(0.0, 0.3, dW);
            ao *= 0.6 + 0.4 * smoothstep(0.0, 0.5, p.y - (inNiche(p) ? uStair.w : floorAt(p.z + 0.02)));
            ao *= 0.7 + 0.3 * smoothstep(0.0, 0.4, uPass.y - p.y);
          }
          c *= ao;
        }
        gl_FragColor = vec4(c, 1.0);
        #include <tonemapping_fragment>
        #include <colorspace_fragment>
      }`,
  });
}

function contactMaterial() {
  if (_contactMat) return _contactMat;
  // contact occlusion hugging the footprint (a rectangle about 0.68 of the quad): dense
  // at the base line, gone within a few centimeters to a couple of decimeters outside it
  const N = 128;
  const c = document.createElement('canvas');
  c.width = c.height = N;
  const g = c.getContext('2d');
  const img = g.createImageData(N, N);
  for (let j = 0; j < N; j++) {
    for (let i = 0; i < N; i++) {
      const px = Math.abs((i + 0.5) / N - 0.5), pz = Math.abs((j + 0.5) / N - 0.5);
      const qx = Math.max(px - 0.34, 0), qz = Math.max(pz - 0.34, 0);
      const d = Math.hypot(qx, qz); // distance outside a rectangle with rounded outer corners
      const a = Math.pow(1 - Math.min(1, d / 0.15), 1.8);
      const o = (j * N + i) * 4;
      img.data[o] = img.data[o + 1] = img.data[o + 2] = Math.round(255 * a);
      img.data[o + 3] = 255;
    }
  }
  g.putImageData(img, 0, 0);
  const tex = new THREE.CanvasTexture(c);
  _contactMat = new THREE.MeshBasicMaterial({
    color: 0x000000, transparent: true, opacity: 0.42, alphaMap: tex, depthWrite: false, fog: false,
    polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -2, name: 'prop-contact',
  });
  return _contactMat;
}

function compose(x, y, z, rot, s, pitch = 0) {
  _pos.set(x, y, z);
  _q.setFromAxisAngle(_yAxis, rot || 0);
  if (pitch) _q.multiply(_qx.setFromAxisAngle(_xAxis, pitch));
  if (s) _scl.set(s[0], s[1], s[2]);
  else _scl.set(1, 1, 1);
  return _mat.compose(_pos, _q, _scl);
}

export async function createProps(ctx, onProgress = () => {}) {
  const t0 = performance.now();
  const { scene, camera } = ctx.engine;
  const q = ctx.quality.settings;
  const plan = planProps(ctx, { density: q.propDensity ?? 1 });
  onProgress(0.3);

  // street-name blades only for names some sign actually shows (every ROADS name overflowed the
  // atlas once the map grew west)
  const shown = new Set();
  for (const s of [...plan.signs, ...plan.panels]) shown.add(s.front).add(s.back);
  const streetNames = [...new Set([...plan.roads.roads.filter((r) => r.type !== 'highway').map((r) => r.name), ...(ctx.world?.slots?.sign || []).flatMap((q) => [q.street, q.cross]).filter(Boolean)])].filter((n) => shown.has(streetKey(n)));
  const atlas = await createAtlas(streetNames, plan.stations, q.anisotropy || 8);
  onProgress(0.5);

  const mats = {
    base: createPropMaterial({ name: 'prop' }),
    state: createPropMaterial({ state: true, name: 'prop-signal' }),
    glass: createPropMaterial({ transparent: true, name: 'prop-glass' }),
    pole: createPropMaterial({ fade: true, name: 'prop-pole' }),
    sign: createSignMaterial(atlas.texture),
    panel: createPanelMaterial(atlas.texture),
    pool: createLightPoolMaterial(),
  };

  const layers = {};
  const wells = [];
  const lodScale = LOD_SCALE[q.name] ?? 1;
  const knockables = [];
  for (const [key, list] of Object.entries(plan.inst)) {
    const spec = SPECS[key];
    if (!spec || !list.length) continue;
    const [build, dists, far, o = {}] = spec;
    // small props cast shadows from LOD0 only (about 20-28 m); tall or large ones keep LOD1 shadows
    const shadowLods = o.shadowLods ?? (TALL_SHADOW.has(key) ? 2 : 1);
    const lods = dists.map((d, l) => ({ geometry: build(l), dist: d, shadow: l < shadowLods }));
    const layer = new PropLayer({
      name: key,
      lods,
      material: o.glass ? mats.glass : o.state ? mats.state : FADE_LAYERS.has(key) ? mats.pole : mats.base,
      maxDist: far,
      attrs: o.state ? { iState: 1 } : null,
      castShadow: o.shadow ?? true,
      renderOrder: o.glass ? 2 : 0,
    });
    layer.distScale = lodScale;
    for (const it of list) {
      const id = layer.add(compose(it.x, it.y, it.z, it.rot, it.s, it.pitch), o.state ? { iState: 0 } : null);
      if (it.knock) knockables.push({ layer: key, id, slot: it.slot || null });
    }
    layer.build(scene);
    layers[key] = layer;
  }
  onProgress(0.7);

  // atlas quads: signs (retroreflective) and backlit panels
  function quadLayer(name, list, material, far) {
    if (!list.length) return null;
    const layer = new PropLayer({ name, lods: [{ geometry: signQuadGeometry(), dist: Infinity }], material, maxDist: far, attrs: { iUV: 4, iUVb: 4 }, castShadow: false });
    layer.distScale = lodScale;
    for (const s of list) layer.add(compose(s.x, s.y, s.z, s.rot, [s.w, s.h, 1], s.pitch), { iUV: atlas.rect(s.front), iUVb: atlas.rect(s.back) });
    layer.build(scene);
    return layer;
  }
  layers.signs = quadLayer('signs', plan.signs, mats.sign, 170);
  layers.panels = quadLayer('panels', plan.panels, mats.panel, 320);
  if (!layers.signs) delete layers.signs;
  if (!layers.panels) delete layers.panels;

  // soft contact shadows under street furniture (one transparent draw call): they ground the
  // props where the shadow map is too coarse, in overcast light and beyond the shadow-casting range
  {
    const layer = new PropLayer({
      name: 'contact', lods: [{ geometry: new THREE.PlaneGeometry(1, 1).rotateX(-Math.PI / 2), dist: Infinity, shadow: false }],
      material: contactMaterial(), maxDist: 70, castShadow: false, receiveShadow: false, renderOrder: 1,
    });
    for (const [key, f] of Object.entries(CONTACT)) {
      const L = layers[key];
      if (!L) continue;
      const g = L.lods[0].geometry;
      if (!g.boundingBox) g.computeBoundingBox();
      const bb = g.boundingBox;
      const lx = (bb.min.x + bb.max.x) / 2, lz = (bb.min.z + bb.max.z) / 2;
      const sx = Math.max(0.32, (bb.max.x - bb.min.x) * f), sz = Math.max(0.32, (bb.max.z - bb.min.z) * f);
      L.contactOf = new Int32Array(L.count);
      for (let i = 0; i < L.count; i++) {
        L.contactOf[i] = layer.count;
        const e = L.mats.subarray(i * 16, i * 16 + 16);
        const rot = Math.atan2(e[8], e[10]);
        const kx = Math.hypot(e[0], e[1], e[2]), kz = Math.hypot(e[8], e[9], e[10]); // instance scale
        const c = Math.cos(rot), s = Math.sin(rot);
        const ox = c * lx * kx + s * lz * kz, oz = -s * lx * kx + c * lz * kz;
        layer.add(compose(e[12] + ox, e[13] + 0.014, e[14] + oz, rot, [sx * kx, 1, sz * kz]));
      }
    }
    if (layer.count) {
      layer.build(scene);
      layers.contact = layer;
    }
  }

  // stair wells under the headhouse floors (one small instanced draw, never casts shadows)
  if (layers.headhouse && layers.headhouse.count) {
    const g = buildHeadhouseWell();
    const L = layers.headhouse;
    const mesh = new THREE.InstancedMesh(g, wellMaterial(g.userData.stair, atlas), L.count);
    const m4 = new THREE.Matrix4();
    for (let i = 0; i < L.count; i++) mesh.setMatrixAt(i, m4.fromArray(L.mats, i * 16));
    mesh.instanceMatrix.needsUpdate = true;
    mesh.computeBoundingSphere();
    mesh.name = 'props:headhouseWell';
    mesh.renderOrder = -10; // before the ground, which then fails the depth test inside the opening
    mesh.castShadow = mesh.receiveShadow = false;
    scene.add(mesh);
    wells.push(mesh);
  }

  // light pools under lamps
  if (plan.lamps.length) {
    const g = new THREE.PlaneGeometry(1, 1).rotateX(-Math.PI / 2);
    const layer = new PropLayer({
      name: 'lightpool', lods: [{ geometry: g, dist: Infinity }], material: mats.pool, maxDist: 260,
      castShadow: false, receiveShadow: false, renderOrder: 1, attrs: { iCurbA: 4, iCurbB: 4 },
    });
    const noB = [0, 0, 0, 0];
    for (const l of plan.lamps) {
      const p = l.pool || { R: l.gas ? 4.5 : 6.5, a: null, b: null, roadY: l.ground };
      const d = p.R * 2;
      const B = p.b ? [...p.b, 1] : noB;
      if (!p.a) {
        layer.add(compose(l.x, l.ground + 0.012, l.z, 0, [d, 1, d]), { iCurbA: [0, 0, 0, 0], iCurbB: noB });
        continue;
      }
      // sidewalk half on the lamp's ground, carriageway half on the road surface
      layer.add(compose(l.x, l.ground + 0.012, l.z, 0, [d, 1, d]), { iCurbA: [...p.a, -1], iCurbB: B });
      layer.add(compose(l.x, p.roadY + 0.012, l.z, 0, [d, 1, d]), { iCurbA: [...p.a, 1], iCurbB: B });
    }
    layer.build(scene);
    layers.lightpool = layer;
  }

  // physics
  const physics = createPropPhysics(ctx, layers, knockables, { maxActive: q.name === 'low' ? 24 : 48 });
  physics.buildStatics(plan.colliders);

  // signals
  for (const h of plan.signalHeads) h.layerId = h.idx;
  for (const h of plan.pedHeads) h.layerId = h.idx;
  const signals = createSignalController(plan, layers.signalHead, layers.pedHead);

  // pooled point lights for the nearest lamps at night
  // A fixed set added once and never toggled (.visible changes would recompile every lit shader);
  // unused lights just sit at intensity 0.
  const lights = [];
  const nLights = plan.lamps.length ? POINT_LIGHTS[q.name] ?? 4 : 0;
  for (let i = 0; i < nLights; i++) {
    const L = new THREE.PointLight(LAMP_2700K, 0, 20, 2);
    L.name = `props:lamp-light:${i}`;
    L.castShadow = false;
    L.position.set(0, -50, 0);
    scene.add(L);
    lights.push(L);
  }
  const lampPos = plan.lamps;

  const state = { lastCam: new THREE.Vector3(1e9, 0, 0), lastFwd: new THREE.Vector3(), lastT: -1e9, night: -1 };
  const layerList = Object.values(layers);

  function refreshAll(force) {
    camera.updateMatrixWorld();
    _pm.multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse);
    _frustum.setFromProjectionMatrix(_pm);
    const cam = camera.position;
    camera.getWorldDirection(_fwd);
    const t = ctx.engine.time;
    const moved = cam.distanceToSquared(state.lastCam) > 2.5 * 2.5;
    const turned = _fwd.dot(state.lastFwd) < 0.996;
    const stale = t - state.lastT > 0.35;
    const dd = q.drawDistance || 1000;
    for (const L of layerList) {
      if (force || moved || turned || stale || L.needsRefresh) {
        L.refresh(cam, _frustum, dd);
        L.needsRefresh = false;
      }
    }
    if (force || moved || turned || stale) {
      state.lastCam.copy(cam);
      state.lastFwd.copy(_fwd);
      state.lastT = t;
      assignLights(cam);
    }
  }

  function assignLights(cam) {
    const night = PROP_UNIFORMS.uNight.value;
    if (!lights.length) return;
    if (night < 0.05) {
      for (const L of lights) L.intensity = 0;
      return;
    }
    // nearest lamps, biased to what is in front of the camera
    const ax = cam.x + _fwd.x * 10, az = cam.z + _fwd.z * 10;
    const best = [];
    for (let i = 0; i < lampPos.length; i++) {
      const l = lampPos[i];
      const d = (l.x - ax) ** 2 + (l.z - az) ** 2;
      if (d > 70 * 70) continue;
      if (best.length < lights.length) best.push([d, l]);
      else {
        let wi = 0;
        for (let k = 1; k < best.length; k++) if (best[k][0] > best[wi][0]) wi = k;
        if (d < best[wi][0]) best[wi] = [d, l];
      }
    }
    lights.forEach((L, i) => {
      const b = best[i];
      L.intensity = 0;
      if (b) {
        L.position.set(b[1].x, b[1].y - 0.15, b[1].z);
        L.intensity = (b[1].gas ? 9 : 16) * night;
        L.distance = b[1].gas ? 14 : 20;
      }
    });
  }

  const queries = createPropQueries(plan, knockables, layers);
  const api = {
    name: 'props',
    layers,
    atlas,
    signals,
    lamps: plan.lamps,
    /** placement check: props found in drive lanes (knockables are dropped, static ones counted) */
    laneAudit: plan.laneAudit,
    physics,
    obstaclesNear: queries.obstaclesNear,
    /** Posted speed limit (mph) of the road nearest (x, z): 25 on city streets (Boston default). */
    speedLimitAt(x, z) {
      const n = plan.roads.nearest(x, z, null, 60);
      if (!n) return 25;
      const r = n.road;
      if (r.type === 'highway') return /Storrow|Memorial|Drive/.test(r.name || '') ? 40 : 45;
      return 25;
    },
    parkingBlocked: queries.parkingBlocked,
    noParkingZones: queries.noParkingZones,
    /**
     * true inside a solid prop footprint that stands on the ground and paves it (headhouse with its
     * apron, statue plinths): ground cover such as grass tufts should skip these spots.
     */
    solidAt(x, z) {
      for (const [key, hx, hz, oz] of SOLID) {
        const L = layers[key];
        if (!L) continue;
        for (let i = 0; i < L.count; i++) {
          const e = L.mats;
          const o = i * 16;
          const dx = x - e[o + 12], dz = z - e[o + 14];
          if (Math.abs(dx) > 9 || Math.abs(dz) > 9) continue;
          const c = e[o], sn = -e[o + 2]; // rotation about y (local x axis in world)
          const lx = dx * c - dz * sn, lz = dx * sn + dz * c;
          if (Math.abs(lx) < hx && Math.abs(lz - oz) < hz) return true;
        }
      }
      return false;
    },
    plan: { intersections: plan.intersections.length, colliders: plan.colliders.length, knockables: knockables.length },
    count: layerList.reduce((n, L) => n + L.count, 0),
    buildMs: 0,
    fixedUpdate(dt) {
      physics.fixedUpdate(dt, ctx.engine.time, ctx.focus || camera.position, camera);
    },
    lateUpdate() {
      const night = ctx.sky?.nightFactor ?? 0;
      PROP_UNIFORMS.uNight.value = night;
      // globes switch on as the sun drops below about 7 degrees and are fully lit just after sunset
      const sunEl = ctx.sky?.sunDir ? (Math.asin(Math.max(-1, Math.min(1, ctx.sky.sunDir.y))) * 180) / Math.PI : 90;
      const dusk = 1 - THREE.MathUtils.smoothstep(sunEl, -1.5, 7);
      PROP_UNIFORMS.uLamp.value = Math.max(night, dusk * 0.85);
      PROP_UNIFORMS.uTime.value = ctx.engine.time;
      // occluder fade toward the followed player/vehicle (third-person boom only)
      const f = ctx.focus;
      const boom = f && f !== camera.position ? Math.hypot(f.x - camera.position.x, f.z - camera.position.z) : 0;
      PROP_UNIFORMS.uFadeOn.value = boom > 0.8 && boom < 12 ? 1 : 0;
      if (PROP_UNIFORMS.uFadeOn.value) {
        PROP_UNIFORMS.uFadeCam.value.copy(camera.position);
        PROP_UNIFORMS.uFadeTgt.value.set(f.x, (f.y ?? 0) + 1, f.z);
      }
      if (ctx.sky?.hemi) PROP_UNIFORMS.uSkyColor.value.copy(ctx.sky.hemi.color).multiplyScalar(0.9);
      if (layers.lightpool) layers.lightpool.material.visible = night > 0.01;
      refreshAll(false);
      signals.update(ctx.engine.time);
      physics.update(ctx.engine.time, ctx.focus || camera.position, _frustum);
      if (Math.abs(night - state.night) > 0.02) {
        state.night = night;
        assignLights(camera.position);
      }
    },
    /** Visible prop stats at the current frame. */
    stats() {
      let calls = 0, tris = 0, inst = 0;
      for (const L of layerList) {
        for (const m of L.meshes) {
          if (!m.count || !m.visible || !m.material.visible) continue;
          calls += m.castShadow ? 2 : 1;
        }
        tris += L.trianglesVisible();
        inst += L.visibleCounts().reduce((a, b) => a + b, 0);
      }
      return { calls, tris: Math.round(tris), visibleInstances: inst, total: api.count, activeBodies: physics.activeCount, staticColliders: physics.staticCount };
    },
    dispose() {
      for (const L of layerList) L.dispose();
      for (const m of wells) {
        m.removeFromParent();
        m.geometry.dispose();
        m.material.dispose();
      }
      for (const L of lights) L.removeFromParent();
      physics.dispose();
      atlas.dispose();
      for (const m of Object.values(mats)) m.dispose();
    },
  };
  ctx.quality.onChange?.((s) => {
    const sc = LOD_SCALE[s.name] ?? 1;
    for (const L of layerList) L.distScale = sc;
    refreshAll(true);
  });
  refreshAll(true);
  api.buildMs = Math.round(performance.now() - t0);
  onProgress(1);
  return api;
}
