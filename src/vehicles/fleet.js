import * as THREE from 'three';
import { buildWheel } from './wheels.js';
import { setUpdateRange } from '../core/perf/ranges.js'; // perf s9

// Instanced renderer for every vehicle in the city (player, traffic, parked). Each frame the
// vehicle systems call begin(), draw(car) for each visible car, end(). Cars are packed into
// per-(type, LOD) InstancedMeshes whose parts share one set of instance attributes, so the whole
// fleet costs roughly (types x parts) draw calls regardless of how many cars are on screen.

const _m = new THREE.Matrix4(), _w = new THREE.Matrix4(), _q = new THREE.Quaternion(), _e = new THREE.Euler(), _s = new THREE.Vector3(), _t = new THREE.Vector3();
const Y_AXIS = new THREE.Vector3(0, 1, 0);
const _c = new THREE.Color();
const _qI = new THREE.Quaternion();

// perf s9: one batch set's per-frame counts and uploads (was the body of a loop over a new array in end())
const SET_ATTRS = ['aPaint', 'aMisc', 'aLight'];
function endSet(set) {
  if (!set) return;
  const n = set.n;
  for (const m of set.meshes) {
    m.count = n;
    m.visible = n > 0;
  }
  if (n > 0) {
    set.attrs.matrix.needsUpdate = true;
    setUpdateRange(set.attrs.matrix, 0, n * 16);
    for (let i = 0; i < SET_ATTRS.length; i++) {
      const a = set.attrs[SET_ATTRS[i]];
      setUpdateRange(a, 0, n * 4);
      a.needsUpdate = true;
    }
  }
}

function instAttr(cap, size) {
  const a = new THREE.InstancedBufferAttribute(new Float32Array(cap * size), size);
  a.setUsage(THREE.DynamicDrawUsage);
  return a;
}

export class Fleet {
  constructor(ctx, mats, models, opts = {}) {
    this.ctx = ctx;
    this.mats = mats;
    this.models = models;
    this.group = new THREE.Group();
    this.group.name = 'vehicles';
    ctx.engine.scene.add(this.group);
    this.batches = {};
    this.wheelBatches = {};
    const cap0 = opts.capLod0 ?? 40, cap1 = opts.capLod1 ?? 90;
    const shadows = ctx.quality.settings.shadows;
    for (const [id, model] of Object.entries(models)) {
      const b = { id, model, lod0: null, lod1: null };
      // LOD0 (and the hero set: the same parts from the finer body, for the nearest two cars)
      const paintMat = mats.makePaint(model.livery);
      mats.paintMaterials = mats.paintMaterials || [];
      mats.paintMaterials.push(paintMat);
      const lod0Set = (lod0, cap, tag) => {
        const attrs = { matrix: new THREE.InstancedBufferAttribute(new Float32Array(cap * 16), 16), aPaint: instAttr(cap, 4), aMisc: instAttr(cap, 4), aLight: instAttr(cap, 4) };
        attrs.matrix.setUsage(THREE.DynamicDrawUsage);
        const parts = { paint: paintMat, glass: mats.glass, detail: mats.detail, lights: mats.lights };
        const meshes = [];
        for (const [part, mat] of Object.entries(parts)) {
          const geo = lod0[part];
          if (!geo || geo.attributes.position.count === 0) continue;
          for (const k of ['aPaint', 'aMisc', 'aLight']) geo.setAttribute(k, attrs[k]);
          const mesh = new THREE.InstancedMesh(geo, mat, cap);
          mesh.instanceMatrix = attrs.matrix;
          mesh.count = 0;
          mesh.frustumCulled = false;
          mesh.castShadow = false; // the shadow proxy below casts for the whole car
          mesh.receiveShadow = part !== 'lights';
          mesh.name = `veh-${id}${tag}-${part}`;
          if (part === 'glass') mesh.renderOrder = 2;
          this.group.add(mesh);
          meshes.push(mesh);
        }
        if (shadows) {
          // shadow caster: the far LOD's closed body (~3.5k tris) on the shadow-only layer stands in
          // for the ~19k-tri paint shell in every cascade; same instances, so it follows each car
          const mesh = new THREE.InstancedMesh(model.lod1, mats.lod1, cap);
          mesh.instanceMatrix = attrs.matrix;
          mesh.count = 0;
          mesh.frustumCulled = false;
          mesh.castShadow = true;
          mesh.receiveShadow = false;
          mesh.layers.set(5);
          mesh.name = `veh-${id}${tag}-shadow`;
          this.group.add(mesh);
          meshes.push(mesh);
        }
        return { cap, attrs, meshes, n: 0 };
      };
      b.lod0 = lod0Set(model.lod0, id === 'bus' || id === 'duck' ? 8 : cap0, '');
      const hero = opts.heroModels && opts.heroModels[id];
      if (hero) b.lod0h = lod0Set(hero.lod0, 3, '-hero');
      // LOD1
      {
        const cap = id === 'bus' || id === 'duck' ? 12 : cap1;
        const attrs = { matrix: new THREE.InstancedBufferAttribute(new Float32Array(cap * 16), 16), aPaint: instAttr(cap, 4), aMisc: instAttr(cap, 4), aLight: instAttr(cap, 4) };
        attrs.matrix.setUsage(THREE.DynamicDrawUsage);
        const meshes = [];
        const lightsGeo = model.lod0.lights.clone();
        for (const [geo, mat, name] of [[model.lod1, mats.lod1, 'body'], [lightsGeo, mats.lights, 'lights']]) {
          for (const k of ['aPaint', 'aMisc', 'aLight']) geo.setAttribute(k, attrs[k]);
          const mesh = new THREE.InstancedMesh(geo, mat, cap);
          mesh.instanceMatrix = attrs.matrix;
          mesh.count = 0;
          mesh.frustumCulled = false;
          // far cars: the contact blob carries the grounding; a sun-shadow pass over every far instance
          // (all cascades, no culling) cost more triangles than the cars themselves
          mesh.castShadow = false;
          mesh.receiveShadow = name === 'body';
          mesh.name = `veh-${id}-lod1-${name}`;
          this.group.add(mesh);
          meshes.push(mesh);
        }
        b.lod1 = { cap, attrs, meshes, n: 0 };
      }
      // LOD2: distant cars, a coarser body (~1/3 of the LOD1 triangles) with the same lamps
      {
        const cap = id === 'bus' || id === 'duck' ? 12 : cap1;
        const attrs = { matrix: new THREE.InstancedBufferAttribute(new Float32Array(cap * 16), 16), aPaint: instAttr(cap, 4), aMisc: instAttr(cap, 4), aLight: instAttr(cap, 4) };
        attrs.matrix.setUsage(THREE.DynamicDrawUsage);
        const meshes = [];
        const bodyGeo = model.lod2 || model.lod1.clone();
        const lightsGeo = model.lod0.lights.clone();
        for (const [geo, mat, name] of [[bodyGeo, mats.lod1, 'body'], [lightsGeo, mats.lights, 'lights']]) {
          for (const k of ['aPaint', 'aMisc', 'aLight']) geo.setAttribute(k, attrs[k]);
          const mesh = new THREE.InstancedMesh(geo, mat, cap);
          mesh.instanceMatrix = attrs.matrix;
          mesh.count = 0;
          mesh.frustumCulled = false;
          mesh.castShadow = false;
          mesh.receiveShadow = name === 'body';
          mesh.name = `veh-${id}-lod2-${name}`;
          this.group.add(mesh);
          meshes.push(mesh);
        }
        b.lod2 = { cap, attrs, meshes, n: 0 };
      }
      this.batches[id] = b;
    }
    // wheels: one InstancedMesh per wheel style
    const styles = new Set(Object.values(models).map((m) => m.spec.wheel));
    // (plus a lighter wheel for full-detail cars past ~13 m: ~0.75k instead of ~2k triangles)
    for (const st of styles) {
      for (const lo of [false, true]) {
        const cap = (cap0 + 8) * 6;
        const mesh = new THREE.InstancedMesh(buildWheel(st, lo ? 0 : 1), mats.wheel, cap);
        mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
        mesh.count = 0;
        mesh.frustumCulled = false;
        mesh.castShadow = false; // the body shadow + contact blob cover the wheels
        mesh.receiveShadow = true;
        mesh.name = `veh-wheels-${st}${lo ? '-lo' : ''}`;
        this.group.add(mesh);
        this.wheelBatches[st + (lo ? ':lo' : '')] = { mesh, cap, n: 0 };
      }
    }
    // contact shadows
    const blobGeo = new THREE.PlaneGeometry(1, 1).rotateX(-Math.PI / 2);
    this.blobCap = cap0 + cap1 + 20;
    this.blobs = new THREE.InstancedMesh(blobGeo, mats.blob, this.blobCap);
    this.blobs.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    this.blobs.count = 0;
    this.blobs.frustumCulled = false;
    this.blobs.renderOrder = 1;
    this.blobs.name = 'veh-blobs';
    this.group.add(this.blobs);
    this.blobN = 0;
    // headlight pools
    const beamGeo = new THREE.PlaneGeometry(1, 1).rotateX(-Math.PI / 2).translate(0, 0, -0.5);
    this.beamCap = cap0 + cap1;
    this.beams = new THREE.InstancedMesh(beamGeo, mats.beam, this.beamCap);
    this.beams.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    this.beams.setColorAt(0, new THREE.Color(0, 0, 0));
    this.beams.instanceColor.setUsage(THREE.DynamicDrawUsage);
    this.beams.count = 0;
    this.beams.frustumCulled = false;
    this.beams.renderOrder = 2;
    this.beams.name = 'veh-beams';
    this.group.add(this.beams);
    this.beamN = 0;
    this.beamGain = 0;
    // lamp halos (one camera-facing quad per lit lamp, one draw call for the whole fleet)
    this.glowCap = (cap0 + cap1) * 4;
    this.glows = new THREE.InstancedMesh(new THREE.PlaneGeometry(1, 1), mats.glow, this.glowCap);
    this.glows.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    this.glows.setColorAt(0, new THREE.Color(0, 0, 0));
    this.glows.instanceColor.setUsage(THREE.DynamicDrawUsage);
    this.glows.count = 0;
    this.glows.frustumCulled = false;
    this.glows.renderOrder = 3;
    this.glows.name = 'veh-glows';
    this.group.add(this.glows);
    this.glowN = 0;
    this.glowNight = 0;
    this.drawn = 0;
  }

  begin() {
    for (const b of Object.values(this.batches)) {
      b.lod0.n = 0;
      b.lod1.n = 0;
      b.lod2.n = 0;
      if (b.lod0h) b.lod0h.n = 0;
    }
    for (const w of Object.values(this.wheelBatches)) w.n = 0;
    this.blobN = 0;
    this.beamN = 0;
    // pools show from low sun on (0 above 10 deg, full a little after sunset)
    const el = this.ctx.sky ? this.ctx.sky.sunElevation : 45;
    const dk = Math.min(1, Math.max(0, (10 - el) / 16));
    this.beamGain = dk * dk * (3 - 2 * dk) * 0.6;
    this.glowN = 0;
    this.glowNight = Math.min(1, Math.max(0, (8 - el) / 14));
    this.drawn = 0;
  }

  /** Lamp halos for car c: tail / brake at the rear, head or DRL at the front (model-space anchors). */
  glow(car, model) {
    const gp = model.glow;
    if (!gp || (car.light[3] & 16) || this.glowN > this.glowCap - 4) return;
    const cp = this.ctx.engine.camera.position;
    const dc = Math.hypot(car.x - cp.x, car.z - cp.z);
    // close to the lens the lamp's own emission carries it: a halo there reads as a neon blob
    const fk = (1 - (car.misc[2] || 0)) * (dc < 60 ? 1 : Math.max(0, 1 - (dc - 60) / 100)) * Math.min(1, Math.max(0.2, (dc - 3) / 10));
    if (fk < 0.02) return;
    const n = this.glowNight, head = car.light[0] > 0, brake = car.light[1] > 0;
    const sy = Math.sin(car.yaw), cy = Math.cos(car.yaw);
    const put = (p, side, nz, size, r, g, b2, k) => {
      // through the car's own matrix: the halo follows the body's brake dive / roll with the lamp
      _t.set(p[0] * side, p[1], p[2]).applyMatrix4(car.matrix);
      const wx = _t.x, wy = _t.y, wz = _t.z;
      // lamp axis: model +z (rear) or -z (front) in world space
      const ax = sy * nz, az = cy * nz;
      const tx = cp.x - wx, ty = cp.y - wy, tz = cp.z - wz, tl = Math.hypot(tx, ty, tz) || 1;
      const f = (ax * tx + az * tz) / tl;
      const face = f <= -0.1 ? 0 : f >= 0.45 ? 1 : ((f + 0.1) / 0.55) ** 2 * (3 - 2 * ((f + 0.1) / 0.55));
      const kk = k * fk * face;
      if (kk < 0.01) return;
      _s.set(size, size, size);
      _w.compose(_t, _qI, _s);
      this.glows.setMatrixAt(this.glowN, _w);
      this.glows.setColorAt(this.glowN++, _c.setRGB(r * kk, g * kk, b2 * kk));
    };
    const run = (car.light[3] & 64) !== 0;
    if (gp.tail && (brake || head || run)) {
      // a tight red bloom around the lens, not a neon halo: brake clearly above the running tail
      // (deep red: a bright additive red drifts to pink through the tone curve)
      const k = brake ? 0.85 + n * 0.5 : 0.06 + n * 0.3, size = brake ? 0.44 : 0.34;
      for (const side of [-1, 1]) put(gp.tail, side, 1, size, 1.0, 0.012, 0.008, k);
    }
    if (gp.head) {
      // (dipped lamps by day read as lit lenses, not glowing orbs: the halo grows with the dark)
      const k = head ? 0.3 + n * 1.1 : 0.16, size = head ? 0.6 : 0.34;
      for (const side of [-1, 1]) put(gp.head, side, -1, size, 1.0, 0.94, 0.84, k);
    }
  }

  /**
   * car: { type, matrix (Matrix4 world, model origin at ground under the body centre), lod (0|1),
   *        paint [r,g,b,metal], misc [plate,dirt,0,seed], light [head,brake,ind,misc],
   *        wheelState: [{ y (centre height, model space), steer, spin }] (LOD0), groundY, yaw, x, z }
   */
  draw(car) {
    const b = this.batches[car.type];
    if (!b) return;
    let lodSet = car.lod === 0 ? (car.hero && b.lod0h && b.lod0h.n < b.lod0h.cap ? b.lod0h : b.lod0) : car.lod === 2 ? b.lod2 : b.lod1;
    if (lodSet.n >= lodSet.cap) {
      lodSet = car.lod === 2 ? b.lod1 : b.lod2;
      if (lodSet.n >= lodSet.cap) return;
    }
    const i = lodSet.n++;
    const A = lodSet.attrs;
    car.matrix.toArray(A.matrix.array, i * 16);
    const p = car.paint, mi = car.misc, li = car.light;
    this.glow(car, b.model);
    A.aPaint.array.set(p, i * 4);
    A.aMisc.array.set(mi, i * 4);
    A.aMisc.array[i * 4 + 3] = (mi[3] % 1000) + (car.livery | 0) * 1000;
    A.aLight.array.set(li, i * 4);
    this.drawn++;
    // wheels
    if (lodSet === b.lod0 || lodSet === b.lod0h) {
      const model = b.model;
      const wb = (car.wheelLo && this.wheelBatches[model.spec.wheel + ':lo']) || this.wheelBatches[model.spec.wheel];
      const ws = car.wheelState;
      for (let k = 0; k < model.wheels.length; k++) {
        if (wb.n >= wb.cap) break;
        const w = model.wheels[k];
        const st = ws ? ws[k] : null;
        const y = st ? st.y : w.y;
        const steer = st ? st.steer : 0;
        const spin = st ? st.spin : 0;
        _e.set(w.side < 0 ? spin : -spin, steer + (w.side < 0 ? Math.PI : 0), 0, 'YXZ');
        _q.setFromEuler(_e);
        _s.set(w.w, w.r, w.r);
        _t.set(w.x, y, w.z);
        _w.compose(_t, _q, _s);
        _m.multiplyMatrices(car.matrix, _w);
        wb.mesh.setMatrixAt(wb.n++, _m);
      }
    }
    // contact shadow (flat on the ground, yaw only)
    if (this.blobN < this.blobCap && car.blob !== false) {
      const model = b.model;
      _q.setFromAxisAngle(Y_AXIS, car.yaw);
      const k = 1 - (car.misc[2] || 0);
      _s.set(model.dims.W * 1.22 * k, 1, model.dims.L * 1.1 * k);
      _t.set(car.x, (car.groundY ?? 0) + 0.035, car.z);
      _w.compose(_t, _q, _s);
      this.blobs.setMatrixAt(this.blobN++, _w);
    }
    // headlight pool ahead of the bumper, fading out with distance from the camera
    if (car.light[0] > 0 && this.beamGain > 0.01 && this.beamN < this.beamCap) {
      const cp = this.ctx.engine.camera.position;
      const dc = Math.hypot(car.x - cp.x, car.z - cp.z);
      const k = this.beamGain * (1 - (car.misc[2] || 0)) * (car.beamK ?? 1) * (dc < 90 ? 1 : Math.max(0, 1 - (dc - 90) / 70));
      if (k > 0.01) {
        const model = b.model;
        _q.setFromAxisAngle(Y_AXIS, car.yaw);
        const fo = model.dims.L / 2 - 0.25;
        _s.set(Math.max(3.6, model.dims.W * 2.1), 1, 14);
        _t.set(car.x - Math.sin(car.yaw) * fo, (car.groundY ?? 0) + 0.04, car.z - Math.cos(car.yaw) * fo);
        _w.compose(_t, _q, _s);
        this.beams.setMatrixAt(this.beamN, _w);
        this.beams.setColorAt(this.beamN++, _c.setScalar(k));
      }
    }
  }

  end() {
    // perf s9: no arrays per frame (Object.values, the set and attribute-name literals, the upload
    // range objects): the batch lists are read once (batches and wheel batches are only made in the
    // constructor), same sets in the same order
    if (!this._endLists) this._endLists = [Object.values(this.batches), Object.values(this.wheelBatches)];
    const batches = this._endLists[0];
    for (let i = 0; i < batches.length; i++) {
      const b = batches[i];
      endSet(b.lod0);
      endSet(b.lod1);
      endSet(b.lod2);
      endSet(b.lod0h);
    }
    for (const w of this._endLists[1]) {
      w.mesh.count = w.n;
      w.mesh.visible = w.n > 0;
      if (w.n) w.mesh.instanceMatrix.needsUpdate = true;
    }
    this.glows.count = this.glowN;
    this.glows.visible = this.glowN > 0;
    if (this.glowN) {
      this.glows.instanceMatrix.needsUpdate = true;
      this.glows.instanceColor.needsUpdate = true;
    }
    this.beams.count = this.beamN;
    this.beams.visible = this.beamN > 0;
    if (this.beamN) {
      this.beams.instanceMatrix.needsUpdate = true;
      this.beams.instanceColor.needsUpdate = true;
    }
    this.blobs.count = this.blobN;
    this.blobs.visible = this.blobN > 0;
    if (this.blobN) this.blobs.instanceMatrix.needsUpdate = true;
  }

  dispose() {
    this.group.traverse((o) => {
      if (o.isMesh) o.geometry.dispose();
    });
    this.ctx.engine.scene.remove(this.group);
  }
}
