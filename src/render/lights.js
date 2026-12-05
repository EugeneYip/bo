import * as THREE from 'three';

// Cheap night lighting for street lamps and other fixed light sources.
//   ctx.lights.addLamp({x, y, z}, opts?) -> id    y = height of the light (default 4.3 m)
//       opts: { color: 0xffd39a, intensity: 1, range: 16, groundY: 0.16, glow: true, pool: true }
//   ctx.lights.removeLamp(id)
//   ctx.lights.count
// Every lamp gets an additive glow halo (blooms) and a ground light-pool decal. The few lamps
// closest to the camera additionally drive a small fixed pool of real PointLights (count by
// quality tier, never changes => no shader recompiles), so nearby people, cars and facades are
// lit properly. Everything scales with ctx.sky.nightFactor. Lamp-head meshes, lit windows and car
// lights belong to their owners: make them emissive (emissiveIntensity 2-8) and they will bloom.
// opts.light = false keeps a lamp out of the PointLight pool (glow / pool only).
// Integration: if ctx.props.lamps exists (street-props system, which draws its own pools and
// point lights), only glow halos are added for those lamps. Otherwise, if nobody registers lamps
// by the first frame, lamps are auto-placed from world.slots.lamp. The first external addLamp()
// call removes these automatic lamps.

const MAX_LAMPS = 4096;

const HALO_VERT = /* glsl */ `
attribute vec4 aLamp;   // xyz position, w intensity
attribute vec3 aColor;
uniform float uNight;
uniform float uSize;
varying vec2 vUv;
varying vec3 vCol;
varying float vFade;
void main() {
	vUv = position.xy;
	vec4 mv = viewMatrix * vec4(aLamp.xyz, 1.0);
	float d = -mv.z;
	// keep a minimum on-screen size so distant lamps still sparkle
	float size = uSize * (1.0 + d * 0.004);
	mv.xy += position.xy * size;
	vCol = aColor * aLamp.w * uNight;
	vFade = 1.0 - smoothstep(600.0, 1100.0, d);
	gl_Position = projectionMatrix * mv;
}`;

const HALO_FRAG = /* glsl */ `
varying vec2 vUv;
varying vec3 vCol;
varying float vFade;
void main() {
	float r2 = dot(vUv, vUv);
	if (r2 > 1.0) discard;
	float core = exp(-r2 * 40.0) * 5.0;
	float halo = exp(-r2 * 6.0) * 0.45 + (1.0 - r2) * 0.05;
	gl_FragColor = vec4(vCol * (core + halo) * vFade, 1.0);
}`;

const POOL_VERT = /* glsl */ `
attribute vec4 aLamp;   // xyz position, w intensity
attribute vec3 aColor;
attribute vec2 aPool;   // x radius, y ground y
attribute float aWeight;
uniform float uNight;
varying vec2 vUv;
varying vec3 vCol;
varying float vDist;
void main() {
	vUv = position.xz;
	vec3 wp = vec3(aLamp.x + position.x * aPool.x, aPool.y + 0.025, aLamp.z + position.z * aPool.x);
	vCol = aColor * aLamp.w * uNight * aWeight;
	vec4 mv = viewMatrix * vec4(wp, 1.0);
	vDist = -mv.z;
	gl_Position = projectionMatrix * mv;
}`;

const POOL_FRAG = /* glsl */ `
varying vec2 vUv;
varying vec3 vCol;
varying float vDist;
uniform float uStrength;
void main() {
	float r = length(vUv);
	if (r > 1.0) discard;
	float f = pow(1.0 - r, 2.2) * (0.75 + 0.25 * smoothstep(0.0, 0.25, r));
	float fade = 1.0 - smoothstep(500.0, 900.0, vDist);
	gl_FragColor = vec4(vCol * f * uStrength * fade, 1.0);
}`;

export function createLights(ctx) {
  const { scene, camera } = ctx.engine;
  const lamps = []; // { id, x, y, z, color, intensity, range, groundY, glow, pool, auto }
  let nextId = 1;
  let dirty = true;
  let externalSeen = false;

  // instanced halos + pools share one attribute layout
  const quad = new THREE.PlaneGeometry(2, 2);
  const haloGeo = new THREE.InstancedBufferGeometry();
  haloGeo.index = quad.index;
  haloGeo.setAttribute('position', quad.attributes.position);
  const poolPlane = new THREE.PlaneGeometry(2, 2).rotateX(-Math.PI / 2);
  const poolGeo = new THREE.InstancedBufferGeometry();
  poolGeo.index = poolPlane.index;
  poolGeo.setAttribute('position', poolPlane.attributes.position);
  const aLamp = new THREE.InstancedBufferAttribute(new Float32Array(MAX_LAMPS * 4), 4);
  const aColor = new THREE.InstancedBufferAttribute(new Float32Array(MAX_LAMPS * 3), 3);
  const aPool = new THREE.InstancedBufferAttribute(new Float32Array(MAX_LAMPS * 2), 2);
  const aWeight = new THREE.InstancedBufferAttribute(new Float32Array(MAX_LAMPS).fill(1), 1);
  for (const a of [aLamp, aColor, aPool, aWeight]) a.setUsage(THREE.DynamicDrawUsage);
  haloGeo.setAttribute('aLamp', aLamp);
  haloGeo.setAttribute('aColor', aColor);
  poolGeo.setAttribute('aLamp', aLamp);
  poolGeo.setAttribute('aColor', aColor);
  poolGeo.setAttribute('aPool', aPool);
  poolGeo.setAttribute('aWeight', aWeight);
  const night = { value: 0 };
  const haloMat = new THREE.ShaderMaterial({
    name: 'wfb-lamp-halo',
    vertexShader: HALO_VERT,
    fragmentShader: HALO_FRAG,
    uniforms: { uNight: night, uSize: { value: 0.75 } },
    transparent: true,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
  });
  const poolMat = new THREE.ShaderMaterial({
    name: 'wfb-lamp-pool',
    vertexShader: POOL_VERT,
    fragmentShader: POOL_FRAG,
    uniforms: { uNight: night, uStrength: { value: 0.32 } },
    transparent: true,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
    polygonOffset: true,
    polygonOffsetFactor: -2,
    polygonOffsetUnits: -2,
  });
  const halos = new THREE.Mesh(haloGeo, haloMat);
  const pools = new THREE.Mesh(poolGeo, poolMat);
  halos.frustumCulled = pools.frustumCulled = false;
  halos.renderOrder = 10;
  pools.renderOrder = 5;
  halos.name = 'lamp-halos';
  pools.name = 'lamp-pools';
  scene.add(pools, halos);

  // fixed pool of real point lights near the camera
  const tier = ctx.quality.settings.name;
  const NPL = { low: 2, medium: 5, high: 8, ultra: 12 }[tier] ?? 6;
  // created lazily (only once some lamp may drive a real light) so unused lights cost nothing
  const pls = [];
  function ensurePointLights() {
    if (pls.length || !lamps.some((L) => L.light)) return;
    for (let i = 0; i < NPL; i++) {
      const l = new THREE.PointLight(0xffd39a, 0, 16, 2);
      l.castShadow = false;
      l.userData.lamp = null;
      scene.add(l);
      pls.push(l);
    }
  }

  function rebuildAttributes() {
    dirty = false;
    const n = Math.min(lamps.length, MAX_LAMPS);
    const c = new THREE.Color();
    for (let i = 0; i < n; i++) {
      const L = lamps[i];
      aLamp.setXYZW(i, L.x, L.y, L.z, L.glow ? L.intensity : 0);
      c.set(L.color);
      aColor.setXYZ(i, c.r, c.g, c.b);
      aPool.setXY(i, L.pool ? L.range * 0.62 : 0, L.groundY);
      L.index = i;
    }
    for (const a of [aLamp, aColor, aPool]) a.needsUpdate = true;
    haloGeo.instanceCount = n;
    poolGeo.instanceCount = n;
  }

  function addLampInternal(pos, opts = {}, auto = false) {
    if (lamps.length >= MAX_LAMPS) return -1;
    const L = {
      id: nextId++,
      x: pos.x,
      y: pos.y ?? 4.3,
      z: pos.z,
      color: opts.color ?? 0xffd39a,
      intensity: opts.intensity ?? 1,
      range: opts.range ?? 16,
      groundY: opts.groundY ?? 0.16,
      glow: opts.glow !== false,
      pool: opts.pool !== false,
      light: opts.light !== false,
      auto,
    };
    lamps.push(L);
    dirty = true;
    return L.id;
  }

  const lastAssign = new THREE.Vector3(1e9, 0, 0);
  let assignT = 0;
  function assignPointLights(force) {
    const f = camera.position;
    if (!force && f.distanceToSquared(lastAssign) < 9 && ctx.engine.time - assignT < 1) return;
    lastAssign.copy(f);
    assignT = ctx.engine.time;
    // nearest lamps (partial selection)
    const best = [];
    if (!pls.length) return;
    for (const L of lamps) {
      if (!L.light) continue;
      const d = (L.x - f.x) ** 2 + (L.z - f.z) ** 2 + (L.y - f.y) ** 2 * 0.5;
      if (best.length < NPL) {
        best.push([d, L]);
        best.sort((a, b) => a[0] - b[0]);
      } else if (d < best[best.length - 1][0]) {
        best[best.length - 1] = [d, L];
        best.sort((a, b) => a[0] - b[0]);
      }
    }
    const chosen = new Set(best.map((b) => b[1]));
    // keep lights already on chosen lamps, recycle the rest
    const free = [];
    for (const l of pls) {
      if (l.userData.lamp && chosen.has(l.userData.lamp)) chosen.delete(l.userData.lamp);
      else free.push(l);
    }
    for (const L of chosen) {
      const l = free.pop();
      if (!l) break;
      l.userData.lamp = L;
      l.position.set(L.x, L.y - 0.3, L.z);
      l.color.set(L.color);
      l.distance = L.range * 1.6;
      l.intensity = 0;
    }
    for (const l of free) l.userData.lamp = null;
    // pools under lamps that have a real light fade out (avoid double lighting)
    aWeight.array.fill(1);
    for (const l of pls) if (l.userData.lamp) aWeight.array[l.userData.lamp.index] = 0.25;
    aWeight.needsUpdate = true;
  }

  const api = {
    name: 'lights',
    get count() {
      return lamps.length;
    },
    lamps,
    pointLights: pls,
    addLamp(pos, opts) {
      if (!externalSeen) {
        externalSeen = true;
        // drop auto placeholders once a real owner registers lamps
        for (let i = lamps.length - 1; i >= 0; i--) if (lamps[i].auto) lamps.splice(i, 1);
        dirty = true;
      }
      return addLampInternal(pos, opts, false);
    },
    removeLamp(id) {
      const i = lamps.findIndex((L) => L.id === id);
      if (i >= 0) {
        lamps.splice(i, 1);
        dirty = true;
      }
    },
    autoPopulate() {
      if (lamps.length || externalSeen) return;
      const props = ctx.props?.lamps;
      if (props?.length) {
        for (const l of props) addLampInternal({ x: l.x, y: l.y, z: l.z }, { color: l.gas ? 0xffb46a : 0xffd8a8, intensity: l.gas ? 0.45 : 0.6, pool: false, light: false }, true);
        return;
      }
      const slots = ctx.world?.slots?.lamp || [];
      for (const s of slots) addLampInternal({ x: s.x, y: 4.4, z: s.z }, {}, true);
    },
    update(dt) {
      if (!externalSeen && lamps.length === 0 && !api._autoDone) {
        api._autoDone = true;
        api.autoPopulate();
      }
      if (dirty) {
        rebuildAttributes();
        ensurePointLights();
        assignPointLights(true);
      }
      const n = ctx.sky?.nightFactor ?? 0;
      // lamps switch on through dusk; slight warm-up delay
      night.value = THREE.MathUtils.smoothstep(n, 0.25, 0.85);
      if (night.value > 0) assignPointLights(false);
      const k = dt > 0 ? 1 - Math.exp(-dt * 4) : 1;
      for (const l of pls) {
        const L = l.userData.lamp;
        const target = L ? 15 * L.intensity * night.value : 0;
        l.intensity += (target - l.intensity) * k;
      }
      halos.visible = pools.visible = night.value > 0.001;
    },
    dispose() {
      scene.remove(halos, pools, ...pls);
      haloGeo.dispose();
      poolGeo.dispose();
      haloMat.dispose();
      poolMat.dispose();
    },
  };
  return api;
}
