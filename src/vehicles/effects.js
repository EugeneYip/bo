import * as THREE from 'three';
import { smokeTexture } from './textures.js';

// Vehicle effects: tyre smoke (instanced soft billboards), skid marks (ring-buffer decal strip),
// sparks (additive streaks). Pools scale with quality.settings.particles.

const _v = new THREE.Vector3(), _c = new THREE.Color();

export function createEffects(ctx) {
  const scene = ctx.engine.scene;
  const q = ctx.quality.settings;
  const scale = Math.max(0.2, q.particles ?? 1);

  // ---------------- smoke ----------------
  const SM = Math.round(220 * scale);
  const quad = new THREE.PlaneGeometry(1, 1);
  const sgeo = new THREE.InstancedBufferGeometry();
  sgeo.index = quad.index;
  sgeo.setAttribute('position', quad.attributes.position);
  sgeo.setAttribute('uv', quad.attributes.uv);
  const aPos = new THREE.InstancedBufferAttribute(new Float32Array(SM * 3), 3);
  const aData = new THREE.InstancedBufferAttribute(new Float32Array(SM * 4), 4); // size, alpha, rot, shade
  aPos.setUsage(THREE.DynamicDrawUsage);
  aData.setUsage(THREE.DynamicDrawUsage);
  sgeo.setAttribute('aPos', aPos);
  sgeo.setAttribute('aData', aData);
  sgeo.instanceCount = 0;
  const smokeMat = new THREE.ShaderMaterial({
    uniforms: { map: { value: smokeTexture() }, uLight: { value: new THREE.Color(1, 1, 1) }, fogColor: { value: new THREE.Color() }, fogDensity: { value: 0 } },
    vertexShader: `attribute vec3 aPos; attribute vec4 aData; varying vec2 vUv; varying float vA; varying float vShade; varying float vDepth;
      void main(){
        vUv = uv; vA = aData.y; vShade = aData.w;
        vec4 mv = modelViewMatrix * vec4(aPos, 1.0);
        float c = cos(aData.z), s = sin(aData.z);
        vec2 p = vec2(c * position.x - s * position.y, s * position.x + c * position.y) * aData.x;
        mv.xy += p;
        vDepth = -mv.z;
        gl_Position = projectionMatrix * mv;
      }`,
    fragmentShader: `uniform sampler2D map; uniform vec3 uLight; uniform vec3 fogColor; uniform float fogDensity; varying vec2 vUv; varying float vA; varying float vShade; varying float vDepth;
      void main(){
        vec4 t = texture2D(map, vUv);
        vec3 col = uLight * vShade;
        float f = 1.0 - exp(-fogDensity * fogDensity * vDepth * vDepth);
        col = mix(col, fogColor, f);
        gl_FragColor = vec4(col, t.a * vA);
      }`,
    transparent: true,
    depthWrite: false,
  });
  const smoke = new THREE.Mesh(sgeo, smokeMat);
  smoke.frustumCulled = false;
  smoke.renderOrder = 5;
  scene.add(smoke);
  const sp = [];
  for (let i = 0; i < SM; i++) sp.push({ life: 0, max: 1, x: 0, y: 0, z: 0, vx: 0, vy: 0, vz: 0, size: 1, grow: 1, rot: 0, vr: 0, a: 0.5, shade: 0.85 });
  let sNext = 0;

  // ---------------- skid marks ----------------
  const SK = Math.round(1800 * Math.max(0.5, scale));
  const kpos = new Float32Array(SK * 4 * 3), kcol = new Float32Array(SK * 4 * 4);
  const kidx = new Uint32Array(SK * 6);
  for (let i = 0; i < SK; i++) {
    const b = i * 4;
    kidx.set([b, b + 2, b + 1, b + 1, b + 2, b + 3], i * 6);
  }
  const kgeo = new THREE.BufferGeometry();
  const kposA = new THREE.BufferAttribute(kpos, 3).setUsage(THREE.DynamicDrawUsage);
  const kcolA = new THREE.BufferAttribute(kcol, 4).setUsage(THREE.DynamicDrawUsage);
  kgeo.setAttribute('position', kposA);
  kgeo.setAttribute('color', kcolA);
  kgeo.setIndex(new THREE.BufferAttribute(kidx, 1));
  const skidMat = new THREE.MeshBasicMaterial({ vertexColors: true, transparent: true, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -3, polygonOffsetUnits: -3 });
  const skids = new THREE.Mesh(kgeo, skidMat);
  skids.frustumCulled = false;
  skids.renderOrder = 1;
  scene.add(skids);
  let kNext = 0, kUsed = 0;
  const trails = new Map(); // key -> { x, z, lx, lz, rx, rz }

  // ---------------- sparks ----------------
  const SPK = Math.round(140 * scale);
  const sparkGeo = new THREE.BoxGeometry(0.018, 0.018, 1);
  const sparkMat = new THREE.MeshBasicMaterial({ color: new THREE.Color(6, 3.2, 1.2), toneMapped: false, blending: THREE.AdditiveBlending, transparent: true, depthWrite: false });
  const sparks = new THREE.InstancedMesh(sparkGeo, sparkMat, SPK);
  sparks.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
  sparks.frustumCulled = false;
  sparks.count = 0;
  scene.add(sparks);
  const kp = [];
  for (let i = 0; i < SPK; i++) kp.push({ life: 0, x: 0, y: 0, z: 0, vx: 0, vy: 0, vz: 0 });
  let kpNext = 0;
  const _m = new THREE.Matrix4(), _q = new THREE.Quaternion(), _s = new THREE.Vector3(), _d = new THREE.Vector3(), _z = new THREE.Vector3(0, 0, 1);

  const fx = {
    name: 'vehicleEffects',
    smoke(x, y, z, vx, vz, strength = 1) {
      const p = sp[sNext];
      sNext = (sNext + 1) % SM;
      const r = Math.random;
      p.life = 0;
      p.max = 1.6 + r() * 1.4;
      p.x = x + (r() - 0.5) * 0.3;
      p.y = y + 0.15;
      p.z = z + (r() - 0.5) * 0.3;
      p.vx = vx * 0.25 + (r() - 0.5) * 1.2;
      p.vy = 0.5 + r() * 0.7;
      p.vz = vz * 0.25 + (r() - 0.5) * 1.2;
      p.size = 0.6 + r() * 0.5;
      p.grow = 1.8 + r() * 1.5;
      p.rot = r() * 6.28;
      p.vr = (r() - 0.5) * 1.2;
      p.a = Math.min(0.75, 0.32 * strength + 0.12);
      p.shade = 0.78 + r() * 0.18;
    },
    /** Extend the skid trail `key` to (x,z) with side vector (sx,sz) and tyre width w. */
    skid(key, x, y, z, sx, sz, w, alpha = 0.6) {
      let t = trails.get(key);
      const hx = sx * w * 0.5, hz = sz * w * 0.5;
      if (!t) {
        trails.set(key, { x, z, lx: x - hx, lz: z - hz, rx: x + hx, rz: z + hz, a: alpha, y, used: performance.now() });
        return;
      }
      t.used = performance.now();
      const dx = x - t.x, dz = z - t.z;
      if (dx * dx + dz * dz < 0.09) return;
      const i = kNext;
      kNext = (kNext + 1) % SK;
      kUsed = Math.min(SK, kUsed + 1);
      const yy = y + 0.012;
      const P = i * 12;
      kpos.set([t.lx, yy, t.lz, t.rx, yy, t.rz, x - hx, yy, z - hz, x + hx, yy, z + hz], P);
      const C = i * 16;
      const a0 = t.a, a1 = alpha;
      const c = 0.025;
      kcol.set([c, c, c, a0, c, c, c, a0, c, c, c, a1, c, c, c, a1], C);
      t.x = x;
      t.z = z;
      t.lx = x - hx;
      t.lz = z - hz;
      t.rx = x + hx;
      t.rz = z + hz;
      t.a = alpha;
      kposA.needsUpdate = true;
      kcolA.needsUpdate = true;
      kgeo.setDrawRange(0, kUsed * 6);
    },
    endSkid(key) {
      trails.delete(key);
    },
    sparks(x, y, z, nx, nz, speed, n = 8) {
      const r = Math.random;
      for (let k = 0; k < n; k++) {
        const p = kp[kpNext];
        kpNext = (kpNext + 1) % SPK;
        p.life = 0.25 + r() * 0.35;
        p.x = x;
        p.y = y;
        p.z = z;
        const sp2 = 2 + r() * Math.min(10, speed * 0.5);
        p.vx = nx * sp2 + (r() - 0.5) * 4;
        p.vy = 1 + r() * 3.5;
        p.vz = nz * sp2 + (r() - 0.5) * 4;
      }
    },
    update(dt) {
      const cam = ctx.engine.camera;
      // smoke
      let n = 0;
      const s = ctx.sky;
      const day = s ? 1 - s.nightFactor : 1;
      smokeMat.uniforms.uLight.value.setRGB(0.25 + 0.75 * day, 0.25 + 0.72 * day, 0.28 + 0.7 * day);
      const fog = scene.fog;
      if (fog && fog.isFogExp2) {
        smokeMat.uniforms.fogColor.value.copy(fog.color);
        smokeMat.uniforms.fogDensity.value = fog.density;
      }
      for (const p of sp) {
        if (p.life >= p.max) continue;
        p.life += dt;
        if (p.life >= p.max) continue;
        p.x += p.vx * dt;
        p.y += p.vy * dt;
        p.z += p.vz * dt;
        p.vx *= 1 - dt * 1.2;
        p.vz *= 1 - dt * 1.2;
        p.vy *= 1 - dt * 0.6;
        p.rot += p.vr * dt;
        const t = p.life / p.max;
        aPos.setXYZ(n, p.x, p.y, p.z);
        aData.setXYZW(n, p.size + p.grow * t * 2.2, p.a * Math.sin(Math.PI * Math.min(1, t * 1.15 + 0.05)) * (1 - t * 0.6), p.rot, p.shade);
        n++;
      }
      sgeo.instanceCount = n;
      if (n) {
        aPos.needsUpdate = true;
        aData.needsUpdate = true;
      }
      smoke.visible = n > 0;
      // sparks
      let m = 0;
      for (const p of kp) {
        if (p.life <= 0) continue;
        p.life -= dt;
        if (p.life <= 0) continue;
        p.vy -= 9.81 * dt;
        p.x += p.vx * dt;
        p.y += p.vy * dt;
        p.z += p.vz * dt;
        if (p.y < 0.02) {
          p.y = 0.02;
          p.vy *= -0.3;
          p.vx *= 0.6;
          p.vz *= 0.6;
        }
        _d.set(p.vx, p.vy, p.vz);
        const L = Math.max(0.05, _d.length() * 0.035);
        _q.setFromUnitVectors(_z, _d.normalize());
        _s.set(1, 1, L);
        _m.compose(_v.set(p.x, p.y, p.z), _q, _s);
        sparks.setMatrixAt(m++, _m);
      }
      sparks.count = m;
      sparks.visible = m > 0;
      if (m) sparks.instanceMatrix.needsUpdate = true;
      // forget stale skid trails
      const now = performance.now();
      for (const [k, t] of trails) if (now - t.used > 250) trails.delete(k);
      void cam;
    },
    dispose() {
      for (const o of [smoke, skids, sparks]) {
        scene.remove(o);
        o.geometry.dispose();
      }
      smokeMat.dispose();
      skidMat.dispose();
      sparkMat.dispose();
    },
  };
  void _c;
  return fx;
}
