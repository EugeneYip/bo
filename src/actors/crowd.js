// GPU-skinned instanced crowd renderer.
// Every pedestrian owns one row of a float texture (world transform, palette, prop mask, head
// re-seat offsets, 24 bone matrices). Each archetype mesh (body or head, per LOD) is a single
// InstancedBufferGeometry whose per-instance attribute `aRow` points at a texture row, so the whole
// crowd costs one draw call per visible archetype mesh regardless of head count.
import * as THREE from 'three';
import { ROW, ROW_W, createCrowdMaterials } from './humanmat.js';
import { canonicalRig } from './headgen.js';
import { B } from './skeleton.js';

export function createCrowdRenderer(scene, lib, maxRows, opts = {}) {
  const data = new Float32Array(ROW_W * 4 * maxRows);
  const tex = new THREE.DataTexture(data, ROW_W, maxRows, THREE.RGBAFormat, THREE.FloatType);
  tex.minFilter = tex.magFilter = THREE.NearestFilter;
  tex.generateMipmaps = false;
  tex.needsUpdate = true;

  const canon = canonicalRig();
  const mats = {};
  const matFor = (type) => {
    if (!mats[type]) {
      const rig = lib.bodies.find((b) => b.spec.type === type).rig;
      mats[type] = createCrowdMaterials(tex, rig.pos, rig.v(B.head), false);
    }
    return mats[type];
  };
  const headMat = createCrowdMaterials(tex, canon.pos, canon.v(B.head), true);

  const group = new THREE.Group();
  group.name = 'crowd';
  scene.add(group);

  function makeMesh(geo, m, lod, name) {
    const ig = new THREE.InstancedBufferGeometry();
    ig.index = geo.index;
    for (const k in geo.attributes) ig.setAttribute(k, geo.attributes[k]);
    const rows = new Float32Array(maxRows);
    const attr = new THREE.InstancedBufferAttribute(rows, 1);
    attr.setUsage(THREE.DynamicDrawUsage);
    ig.setAttribute('aRow', attr);
    ig.instanceCount = 0;
    const mesh = new THREE.Mesh(ig, m.mat);
    mesh.customDepthMaterial = m.depth;
    mesh.frustumCulled = false;
    mesh.castShadow = lod === 0 || !!opts.farShadows;
    mesh.receiveShadow = true;
    mesh.visible = false;
    mesh.name = name;
    group.add(mesh);
    return { mesh, rows, attr, n: 0, tris: (geo.index.count / 3) | 0 };
  }

  const bodyMeshes = lib.bodies.map((b) => b.lod.map((g, lod) => makeMesh(g, matFor(b.spec.type), lod, `crowd_${b.spec.id}_${lod}`)));
  const headMeshes = lib.heads.map((h, i) => h.lod.map((g, lod) => makeMesh(g, headMat, lod, `crowd_head${i}_${lod}`)));
  const all = [...bodyMeshes.flat(), ...headMeshes.flat()];

  return {
    tex,
    data,
    group,
    rowOffset: (row) => row * ROW_W * 4,
    /** Bone texels start here within a row (floats). */
    boneOffset: (row) => (row * ROW_W + ROW.BONES) * 4,
    begin() {
      for (const m of all) m.n = 0;
    },
    add(row, body, head, lod) {
      const b = bodyMeshes[body][lod];
      b.rows[b.n++] = row;
      const h = headMeshes[head][lod];
      h.rows[h.n++] = row;
    },
    end(rowsUsed) {
      let tris = 0, calls = 0;
      for (const m of all) {
        const g = m.mesh.geometry;
        g.instanceCount = m.n;
        m.mesh.visible = m.n > 0;
        if (m.n > 0) {
          m.attr.clearUpdateRanges();
          m.attr.addUpdateRange(0, m.n);
          m.attr.needsUpdate = true;
          tris += m.tris * m.n;
          calls++;
        }
      }
      if (rowsUsed > 0) {
        // upload only the rows in use
        tex.needsUpdate = true;
      }
      this.stats = { tris, calls };
    },
    stats: { tris: 0, calls: 0 },
    dispose() {
      scene.remove(group);
      for (const m of all) m.mesh.geometry.dispose();
      for (const k in mats) {
        mats[k].mat.dispose();
        mats[k].depth.dispose();
      }
      headMat.mat.dispose();
      headMat.depth.dispose();
      tex.dispose();
    },
  };
}

/** Write a 3x4 world transform (yaw + uniform scale + translation) into texels 0..2 of a row. */
export function writeXform(data, o, x, y, z, yaw, s) {
  const c = Math.cos(yaw) * s, sn = Math.sin(yaw) * s;
  // rotation about +Y: [c 0 s; 0 1 0; -s 0 c]
  data[o] = c; data[o + 1] = 0; data[o + 2] = sn; data[o + 3] = x;
  data[o + 4] = 0; data[o + 5] = s; data[o + 6] = 0; data[o + 7] = y;
  data[o + 8] = -sn; data[o + 9] = 0; data[o + 10] = c; data[o + 11] = z;
}
