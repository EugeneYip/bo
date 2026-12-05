import * as THREE from 'three';

// PropLayer: one prop model instanced across the whole city with distance LODs.
//
// Instances live in a uniform grid. Periodically (camera moved / turned / timer) the layer walks
// the grid cells around the camera, frustum-tests each cell, picks a LOD per instance by distance
// and packs the visible matrices into one InstancedMesh per LOD (frustumCulled = false; the layer
// does its own culling). Per-instance float attributes (signal state, atlas rects) are packed the
// same way. Knocked-over props are hidden here and drawn by the physics pool instead.

const _box = new THREE.Box3();
const _v = new THREE.Vector3();

export class PropLayer {
  /**
   * @param {object} o
   * @param {string} o.name
   * @param {{geometry: THREE.BufferGeometry, dist: number, shadow?: boolean}[]} o.lods  near -> far
   * @param {THREE.Material} o.material
   * @param {number} o.maxDist      cull distance (m), further clamped by quality drawDistance
   * @param {Object<string, number>} [o.attrs]  per-instance attribute name -> item size
   * @param {boolean} [o.castShadow]
   * @param {number} [o.cell]
   */
  constructor(o) {
    this.name = o.name;
    this.lods = o.lods;
    this.material = o.material;
    this.maxDist = o.maxDist ?? 300;
    this.attrDefs = o.attrs || {};
    this.castShadow = o.castShadow ?? true;
    this.receiveShadow = o.receiveShadow ?? true;
    this.cell = o.cell ?? 48;
    this.renderOrder = o.renderOrder ?? 0;
    this.count = 0;
    this.cap = 64;
    this.mats = new Float32Array(this.cap * 16);
    this.pos = new Float32Array(this.cap * 3);
    this.attr = {};
    for (const [k, size] of Object.entries(this.attrDefs)) this.attr[k] = new Float32Array(this.cap * size);
    this.hidden = new Uint8Array(this.cap);
    this.meshes = [];
    this.visIds = [];
    this.dirtyAttrs = false;
    let r = 0;
    for (const l of this.lods) {
      if (!l.geometry.boundingSphere) l.geometry.computeBoundingSphere();
      r = Math.max(r, l.geometry.boundingSphere.radius + l.geometry.boundingSphere.center.length());
    }
    this.radius = r;
    this.maxScale = 1;
    this.distScale = 1;
  }

  _grow() {
    const cap = this.cap * 2;
    const grow = (a, n) => {
      const b = new a.constructor(cap * n);
      b.set(a);
      return b;
    };
    this.mats = grow(this.mats, 16);
    this.pos = grow(this.pos, 3);
    this.hidden = grow(this.hidden, 1);
    for (const [k, size] of Object.entries(this.attrDefs)) this.attr[k] = grow(this.attr[k], size);
    this.cap = cap;
  }

  /** Add an instance with a world matrix. attrs: { name: number | number[] }. Returns id. */
  add(matrix, attrs = null) {
    if (this.count >= this.cap) this._grow();
    const id = this.count++;
    matrix.toArray(this.mats, id * 16);
    const e = matrix.elements;
    this.pos[id * 3] = e[12];
    this.pos[id * 3 + 1] = e[13];
    this.pos[id * 3 + 2] = e[14];
    const sx = Math.hypot(e[0], e[1], e[2]), sy = Math.hypot(e[4], e[5], e[6]), sz = Math.hypot(e[8], e[9], e[10]);
    this.maxScale = Math.max(this.maxScale, sx, sy, sz);
    if (attrs) {
      for (const [k, v] of Object.entries(attrs)) {
        const size = this.attrDefs[k];
        if (!size) continue;
        if (size === 1) this.attr[k][id] = v;
        else for (let i = 0; i < size; i++) this.attr[k][id * size + i] = v[i];
      }
    }
    return id;
  }

  getMatrix(id, out) {
    return out.fromArray(this.mats, id * 16);
  }

  setAttr(id, k, v) {
    const size = this.attrDefs[k];
    if (size === 1) this.attr[k][id] = v;
    else for (let i = 0; i < size; i++) this.attr[k][id * size + i] = v[i];
    this.dirtyAttrs = true;
  }

  /** Finalize: build grid + instanced meshes. */
  build(scene) {
    // grid bounds
    let minX = Infinity, minZ = Infinity, maxX = -Infinity, maxZ = -Infinity, maxY = 0;
    for (let i = 0; i < this.count; i++) {
      const x = this.pos[i * 3], y = this.pos[i * 3 + 1], z = this.pos[i * 3 + 2];
      if (x < minX) minX = x;
      if (x > maxX) maxX = x;
      if (z < minZ) minZ = z;
      if (z > maxZ) maxZ = z;
      if (y > maxY) maxY = y;
    }
    if (!this.count) minX = minZ = maxX = maxZ = 0;
    this.gx0 = minX;
    this.gz0 = minZ;
    this.gw = Math.max(1, Math.ceil((maxX - minX) / this.cell) + 1);
    this.gh = Math.max(1, Math.ceil((maxZ - minZ) / this.cell) + 1);
    this.gMaxY = maxY;
    const buckets = new Array(this.gw * this.gh);
    for (let i = 0; i < this.count; i++) {
      const c = this._cellOf(this.pos[i * 3], this.pos[i * 3 + 2]);
      (buckets[c] ||= []).push(i);
    }
    this.cells = buckets.map((b) => (b ? Uint32Array.from(b) : null));

    this.radius *= this.maxScale;
    for (let k = 0; k < this.lods.length; k++) {
      const l = this.lods[k];
      const cap = Math.max(1, this.count);
      const mesh = new THREE.InstancedMesh(l.geometry, this.material, cap);
      mesh.name = `props:${this.name}:lod${k}`;
      mesh.count = 0;
      mesh.frustumCulled = false;
      mesh.castShadow = this.castShadow && (l.shadow ?? k < 2);
      mesh.receiveShadow = this.receiveShadow;
      mesh.renderOrder = this.renderOrder;
      mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
      mesh.matrixAutoUpdate = false;
      mesh.updateMatrix();
      for (const [name, size] of Object.entries(this.attrDefs)) {
        const a = new THREE.InstancedBufferAttribute(new Float32Array(cap * size), size);
        a.setUsage(THREE.DynamicDrawUsage);
        l.geometry.setAttribute(name, a);
      }
      scene.add(mesh);
      this.meshes.push(mesh);
      this.visIds.push(new Uint32Array(cap));
    }
    return this;
  }

  _cellOf(x, z) {
    let i = Math.floor((x - this.gx0) / this.cell), j = Math.floor((z - this.gz0) / this.cell);
    i = Math.max(0, Math.min(this.gw - 1, i));
    j = Math.max(0, Math.min(this.gh - 1, j));
    return j * this.gw + i;
  }

  /** Repack visible instances. cam: Vector3, frustum: THREE.Frustum, drawDistance: metres. */
  refresh(cam, frustum, drawDistance) {
    if (!this.meshes.length) return;
    const maxD = Math.min(this.maxDist * this.distScale, drawDistance);
    const maxD2 = maxD * maxD;
    const nLod = this.lods.length;
    const lodD2 = this.lods.map((l) => (l.dist * this.distScale) ** 2);
    const counts = new Array(nLod).fill(0);
    const arrs = this.meshes.map((m) => m.instanceMatrix.array);
    const attrArrs = this.meshes.map((m) => {
      const o = {};
      for (const name of Object.keys(this.attrDefs)) o[name] = m.geometry.attributes[name].array;
      return o;
    });
    const C = this.cell, R = this.radius;
    const i0 = Math.max(0, Math.floor((cam.x - maxD - this.gx0) / C)), i1 = Math.min(this.gw - 1, Math.floor((cam.x + maxD - this.gx0) / C));
    const j0 = Math.max(0, Math.floor((cam.z - maxD - this.gz0) / C)), j1 = Math.min(this.gh - 1, Math.floor((cam.z + maxD - this.gz0) / C));
    const near2 = 28 * 28; // keep everything near the camera (shadow casters behind it)
    for (let j = j0; j <= j1; j++) {
      for (let i = i0; i <= i1; i++) {
        const ids = this.cells[j * this.gw + i];
        if (!ids) continue;
        const bx0 = this.gx0 + i * C - R, bz0 = this.gz0 + j * C - R;
        _box.min.set(bx0, -2, bz0);
        _box.max.set(bx0 + C + 2 * R, this.gMaxY + R + 2, bz0 + C + 2 * R);
        // distance from camera to cell box (xz)
        const dx = Math.max(_box.min.x - cam.x, 0, cam.x - _box.max.x);
        const dz = Math.max(_box.min.z - cam.z, 0, cam.z - _box.max.z);
        const cd2 = dx * dx + dz * dz;
        if (cd2 > maxD2) continue;
        if (cd2 > near2 && !frustum.intersectsBox(_box)) continue;
        for (let n = 0; n < ids.length; n++) {
          const id = ids[n];
          if (this.hidden[id]) continue;
          const px = this.pos[id * 3] - cam.x, pz = this.pos[id * 3 + 2] - cam.z, py = this.pos[id * 3 + 1] - cam.y;
          const d2 = px * px + pz * pz + py * py * 0.25;
          if (d2 > maxD2) continue;
          if (d2 > near2) {
            _v.set(this.pos[id * 3], this.pos[id * 3 + 1] + R * 0.5, this.pos[id * 3 + 2]);
            if (!sphereInFrustum(frustum, _v, R)) continue;
          }
          let lod = 0;
          while (lod < nLod - 1 && d2 > lodD2[lod]) lod++;
          const k = counts[lod]++;
          this.visIds[lod][k] = id;
          const dst = arrs[lod], src = this.mats;
          const so = id * 16, d0 = k * 16;
          for (let q = 0; q < 16; q++) dst[d0 + q] = src[so + q];
          for (const [name, size] of Object.entries(this.attrDefs)) {
            const a = attrArrs[lod][name], s = this.attr[name];
            for (let q = 0; q < size; q++) a[k * size + q] = s[id * size + q];
          }
        }
      }
    }
    for (let l = 0; l < nLod; l++) {
      const m = this.meshes[l];
      m.count = counts[l];
      m.visible = counts[l] > 0;
      if (counts[l]) {
        m.instanceMatrix.clearUpdateRanges();
        m.instanceMatrix.addUpdateRange(0, counts[l] * 16);
        m.instanceMatrix.needsUpdate = true;
        for (const [name, size] of Object.entries(this.attrDefs)) {
          const a = m.geometry.attributes[name];
          a.clearUpdateRanges();
          a.addUpdateRange(0, counts[l] * size);
          a.needsUpdate = true;
        }
      }
    }
    this.dirtyAttrs = false;
  }

  /** Re-copy per-instance attributes for currently visible instances (cheap; for animated state). */
  syncAttrs() {
    for (let l = 0; l < this.meshes.length; l++) {
      const m = this.meshes[l];
      const n = m.count;
      if (!n) continue;
      const ids = this.visIds[l];
      for (const [name, size] of Object.entries(this.attrDefs)) {
        const a = m.geometry.attributes[name];
        const dst = a.array, src = this.attr[name];
        for (let k = 0; k < n; k++) for (let q = 0; q < size; q++) dst[k * size + q] = src[ids[k] * size + q];
        a.clearUpdateRanges();
        a.addUpdateRange(0, n * size);
        a.needsUpdate = true;
      }
    }
    this.dirtyAttrs = false;
  }

  /** Visible instance count per LOD (for stats). */
  visibleCounts() {
    return this.meshes.map((m) => m.count);
  }

  trianglesVisible() {
    let t = 0;
    for (let l = 0; l < this.meshes.length; l++) {
      const g = this.lods[l].geometry;
      const tris = (g.index ? g.index.count : g.attributes.position.count) / 3;
      t += tris * this.meshes[l].count;
    }
    return t;
  }

  dispose() {
    for (const m of this.meshes) {
      m.removeFromParent();
      m.geometry.dispose();
      m.dispose();
    }
    this.meshes = [];
  }
}

function sphereInFrustum(frustum, c, r) {
  const planes = frustum.planes;
  for (let i = 0; i < 6; i++) if (planes[i].distanceToPoint(c) < -r) return false;
  return true;
}
