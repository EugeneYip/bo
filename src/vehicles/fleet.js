import * as THREE from 'three';
import { buildWheel } from './wheels.js';

// Instanced renderer for every vehicle in the city (player, traffic, parked). Each frame the
// vehicle systems call begin(), draw(car) for each visible car, end(). Cars are packed into
// per-(type, LOD) InstancedMeshes whose parts share one set of instance attributes, so the whole
// fleet costs roughly (types x parts) draw calls regardless of how many cars are on screen.

const _m = new THREE.Matrix4(), _w = new THREE.Matrix4(), _q = new THREE.Quaternion(), _e = new THREE.Euler(), _s = new THREE.Vector3(), _t = new THREE.Vector3();
const Y_AXIS = new THREE.Vector3(0, 1, 0);
const _c = new THREE.Color();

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
      // LOD0
      {
        const cap = id === 'bus' || id === 'duck' ? 8 : cap0;
        const attrs = { matrix: new THREE.InstancedBufferAttribute(new Float32Array(cap * 16), 16), aPaint: instAttr(cap, 4), aMisc: instAttr(cap, 4), aLight: instAttr(cap, 4) };
        attrs.matrix.setUsage(THREE.DynamicDrawUsage);
        const paintMat = mats.makePaint(model.livery);
        mats.paintMaterials = mats.paintMaterials || [];
        mats.paintMaterials.push(paintMat);
        const parts = { paint: paintMat, glass: mats.glass, detail: mats.detail, lights: mats.lights };
        const meshes = [];
        for (const [part, mat] of Object.entries(parts)) {
          const geo = model.lod0[part];
          if (!geo || geo.attributes.position.count === 0) continue;
          for (const k of ['aPaint', 'aMisc', 'aLight']) geo.setAttribute(k, attrs[k]);
          const mesh = new THREE.InstancedMesh(geo, mat, cap);
          mesh.instanceMatrix = attrs.matrix;
          mesh.count = 0;
          mesh.frustumCulled = false;
          mesh.castShadow = shadows && part === 'paint';
          mesh.receiveShadow = part !== 'lights';
          mesh.name = `veh-${id}-${part}`;
          if (part === 'glass') mesh.renderOrder = 2;
          this.group.add(mesh);
          meshes.push(mesh);
        }
        b.lod0 = { cap, attrs, meshes, n: 0 };
      }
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
      this.batches[id] = b;
    }
    // wheels: one InstancedMesh per wheel style
    const styles = new Set(Object.values(models).map((m) => m.spec.wheel));
    for (const st of styles) {
      const cap = (cap0 + 8) * 6;
      const mesh = new THREE.InstancedMesh(buildWheel(st, 1), mats.wheel, cap);
      mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
      mesh.count = 0;
      mesh.frustumCulled = false;
      mesh.castShadow = false; // the body shadow + contact blob cover the wheels
      mesh.receiveShadow = true;
      mesh.name = `veh-wheels-${st}`;
      this.group.add(mesh);
      this.wheelBatches[st] = { mesh, cap, n: 0 };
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
    this.drawn = 0;
  }

  begin() {
    for (const b of Object.values(this.batches)) {
      b.lod0.n = 0;
      b.lod1.n = 0;
    }
    for (const w of Object.values(this.wheelBatches)) w.n = 0;
    this.blobN = 0;
    this.beamN = 0;
    // pools show from low sun on (0 above 10 deg, full a little after sunset)
    const el = this.ctx.sky ? this.ctx.sky.sunElevation : 45;
    const dk = Math.min(1, Math.max(0, (10 - el) / 16));
    this.beamGain = dk * dk * (3 - 2 * dk) * 0.6;
    this.drawn = 0;
  }

  /**
   * car: { type, matrix (Matrix4 world, model origin at ground under the body centre), lod (0|1),
   *        paint [r,g,b,metal], misc [plate,dirt,0,seed], light [head,brake,ind,misc],
   *        wheelState: [{ y (centre height, model space), steer, spin }] (LOD0), groundY, yaw, x, z }
   */
  draw(car) {
    const b = this.batches[car.type];
    if (!b) return;
    let lodSet = car.lod === 0 ? b.lod0 : b.lod1;
    if (lodSet.n >= lodSet.cap) {
      lodSet = b.lod1;
      if (lodSet.n >= lodSet.cap) return;
    }
    const i = lodSet.n++;
    const A = lodSet.attrs;
    car.matrix.toArray(A.matrix.array, i * 16);
    const p = car.paint, mi = car.misc, li = car.light;
    A.aPaint.array.set(p, i * 4);
    A.aMisc.array.set(mi, i * 4);
    A.aLight.array.set(li, i * 4);
    this.drawn++;
    // wheels
    if (lodSet === b.lod0) {
      const model = b.model;
      const wb = this.wheelBatches[model.spec.wheel];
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
    for (const b of Object.values(this.batches)) {
      for (const set of [b.lod0, b.lod1]) {
        const n = set.n;
        for (const m of set.meshes) {
          m.count = n;
          m.visible = n > 0;
        }
        if (n > 0) {
          set.attrs.matrix.needsUpdate = true;
          set.attrs.matrix.clearUpdateRanges();
          set.attrs.matrix.addUpdateRange(0, n * 16);
          for (const k of ['aPaint', 'aMisc', 'aLight']) {
            const a = set.attrs[k];
            a.clearUpdateRanges();
            a.addUpdateRange(0, n * 4);
            a.needsUpdate = true;
          }
        }
      }
    }
    for (const w of Object.values(this.wheelBatches)) {
      w.mesh.count = w.n;
      w.mesh.visible = w.n > 0;
      if (w.n) w.mesh.instanceMatrix.needsUpdate = true;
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
