// GPU-skinned instanced crowd renderer.
// Every pedestrian owns one row of a float texture (world transform, palette, prop mask, head
// re-seat offsets, 24 bone matrices). Each archetype mesh (body or head, per LOD) is a single
// InstancedBufferGeometry whose per-instance attribute `aRow` points at a texture row, so the whole
// crowd costs one draw call per visible archetype mesh regardless of head count.
import * as THREE from 'three';
import { ROW, ROW_W, createCrowdMaterials } from './humanmat.js';
import { canonicalRig } from './headgen.js';
import { B } from './skeleton.js';
import { setUpdateRange } from '../core/perf/ranges.js'; // perf s9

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

  // [perf] shadowGeo: the near characters cast with their LOD1 geometry (a shadow-only proxy on
  // layer 5 that shares the LOD0 mesh's instance rows), ~half the shadow triangles of the crowd
  function makeMesh(geo, m, lod, name, shadowGeo = null) {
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
    mesh.castShadow = (lod === 0 || !!opts.farShadows) && !shadowGeo;
    mesh.receiveShadow = true;
    mesh.visible = false;
    mesh.name = name;
    group.add(mesh);
    let proxy = null;
    if (shadowGeo) {
      const pg = new THREE.InstancedBufferGeometry();
      pg.index = shadowGeo.index;
      for (const k in shadowGeo.attributes) pg.setAttribute(k, shadowGeo.attributes[k]);
      pg.setAttribute('aRow', attr);
      pg.instanceCount = 0;
      proxy = new THREE.Mesh(pg, m.mat);
      proxy.customDepthMaterial = m.depth;
      proxy.frustumCulled = false;
      proxy.castShadow = true;
      proxy.visible = false;
      proxy.layers.set(5); // shadow passes only
      proxy.name = `${name}_shadow`;
      group.add(proxy);
    }
    return { mesh, proxy, rows, attr, n: 0, tris: (geo.index.count / 3) | 0 };
  }
  const shadowLod = (lods, lod) => (lod === 0 && !opts.fullShadows && lods[1] ? lods[1] : null);

  const bodyMeshes = lib.bodies.map((b) => b.lod.map((g, lod) => makeMesh(g, matFor(b.spec.type), lod, `crowd_${b.spec.id}_${lod}`, shadowLod(b.lod, lod))));
  const headMeshes = lib.heads.map((h, i) => h.lod.map((g, lod) => makeMesh(g, headMat, lod, `crowd_head${i}_${lod}`, shadowLod(h.lod, lod))));
  const farHeads = lib.farHeads.map((g, i) => makeMesh(g, headMat, 2, `crowd_farhead${i}`));
  const all = [...bodyMeshes.flat(), ...headMeshes.flat(), ...farHeads];

  // contact shadows, a single instanced draw: a broad soft occlusion blob under each character and a
  // small dark pad under each foot that fades as the foot lifts. They only darken what is beneath
  // them (no lighting), so they read in the shade as well as in the sun.
  const MAXB = (maxRows + 2) * 3;
  const blobGeo = new THREE.PlaneGeometry(1, 1).rotateX(-Math.PI / 2);
  const blobA = new THREE.InstancedBufferAttribute(new Float32Array(MAXB), 1);
  blobA.setUsage(THREE.DynamicDrawUsage);
  blobGeo.setAttribute('aAlpha', blobA);
  const blobMat = new THREE.ShaderMaterial({
    // the blob's local frame comes from the plane's own xz position (half-size 0.5), and the distance
    // fade is folded into the per-instance alpha in the vertex stage
    vertexShader: /* glsl */ `
      attribute float aAlpha;
      varying vec2 vP;
      varying float vA;
      void main() {
        vP = position.xz * 2.0;
        vec4 mv = modelViewMatrix * instanceMatrix * vec4(position, 1.0);
        vA = aAlpha * (1.0 - smoothstep(45.0, 85.0, -mv.z));
        gl_Position = projectionMatrix * mv;
      }`,
    fragmentShader: /* glsl */ `
      varying vec2 vP;
      varying float vA;
      void main() {
        // dark core with a soft rim: flat to 35% of the radius, then a smooth fade to the edge (alpha is
        // linear-light and the grade lifts blacks, so it has to be high to still read on dark brick)
        float a = (1.0 - smoothstep(0.35, 1.0, length(vP))) * vA;
        if (a < 0.004) discard;
        gl_FragColor = vec4(0.0, 0.0, 0.0, a);
      }`,
    transparent: true,
    depthWrite: false,
    polygonOffset: true,
    polygonOffsetFactor: -2,
    polygonOffsetUnits: -2,
  });
  const blobs = new THREE.InstancedMesh(blobGeo, blobMat, MAXB);
  blobs.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
  blobs.frustumCulled = false;
  blobs.count = 0;
  blobs.renderOrder = 5; // after the ground decal and marking layers (order 1-2), which would paint over it
  blobs.name = 'crowd_contact_shadows';
  group.add(blobs);
  const _bm = new THREE.Matrix4();
  let nb = 0;

  // picnic blankets under people sitting on the lawns: one instanced draw, a woven check in the
  // instance colour (lit, shadowed, laid just over the grass)
  const MAXK = 48;
  const blanketGeo = new THREE.PlaneGeometry(1, 1, 1, 1).rotateX(-Math.PI / 2);
  const blanketMat = new THREE.MeshStandardMaterial({ roughness: 0.96, metalness: 0, polygonOffset: true, polygonOffsetFactor: -1, polygonOffsetUnits: -1 });
  blanketMat.onBeforeCompile = (sh) => {
    sh.vertexShader = sh.vertexShader
      .replace('#include <common>', '#include <common>\nvarying vec2 vBk;')
      .replace('#include <begin_vertex>', '#include <begin_vertex>\nvBk = position.xz + 0.5;');
    sh.fragmentShader = sh.fragmentShader
      .replace('#include <common>', '#include <common>\nvarying vec2 vBk;')
      .replace(
        '#include <color_fragment>',
        `#include <color_fragment>
        {
          vec2 q = vBk * vec2(7.0, 9.0);
          float bx = step(0.62, fract(q.x)), by = step(0.62, fract(q.y));
          float edge = 1.0 - smoothstep(0.03, 0.06, min(min(vBk.x, 1.0 - vBk.x), min(vBk.y, 1.0 - vBk.y)));
          diffuseColor.rgb *= 1.0 - 0.28 * max(bx, by) - 0.14 * bx * by;
          diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.86, 0.83, 0.76), 0.55 * min(bx, by) + 0.4 * edge);
          float weave = sin(gl_FragCoord.x * 2.1) * sin(gl_FragCoord.y * 2.3);
          diffuseColor.rgb *= 0.97 + 0.03 * weave;
        }`,
      );
  };
  const blankets = new THREE.InstancedMesh(blanketGeo, blanketMat, MAXK);
  blankets.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
  blankets.setColorAt(0, new THREE.Color(1, 1, 1));
  blankets.frustumCulled = false;
  blankets.receiveShadow = true;
  blankets.count = 0;
  blankets.name = 'crowd_lawn_blankets';
  group.add(blankets);
  let nk = 0;
  const _kc = new THREE.Color();

  return {
    tex,
    data,
    group,
    rowOffset: (row) => row * ROW_W * 4,
    /** Bone texels start here within a row (floats). */
    boneOffset: (row) => (row * ROW_W + ROW.BONES) * 4,
    begin() {
      for (const m of all) m.n = 0;
      nb = 0;
      nk = 0;
    },
    /** A picnic blanket (w across, l along the heading) of colour `hex` laid on the ground at y. */
    blanket(x, y, z, heading, w, l, hex) {
      if (nk >= MAXK) return;
      const c = Math.cos(heading), s = Math.sin(heading);
      _bm.set(c * w, 0, s * l, x, 0, 1, 0, y + 0.018, -s * w, 0, c * l, z, 0, 0, 0, 1);
      blankets.setMatrixAt(nk, _bm);
      blankets.setColorAt(nk++, _kc.set(hex));
    },
    /** Main-pass triangles of one person drawn at `lod` (for the crowd's triangle budget). */
    cost(body, head, lod) {
      return bodyMeshes[body][lod].tris + (lod < 2 ? headMeshes[head][lod] : farHeads[lib.heads[head].far]).tris;
    },
    add(row, body, head, lod) {
      const b = bodyMeshes[body][lod];
      b.rows[b.n++] = row;
      const h = lod < 2 ? headMeshes[head][lod] : farHeads[lib.heads[head].far];
      h.rows[h.n++] = row;
    },
    /** Contact shadow: elliptical blob (sx across, sz along the heading) of peak darkness `alpha`. */
    blob(x, y, z, heading, sx, sz, alpha = 0.45) {
      if (nb >= MAXB) return;
      const c = Math.cos(heading), s = Math.sin(heading);
      _bm.set(c * sx, 0, s * sz, x, 0, 1, 0, y + 0.012, -s * sx, 0, c * sz, z, 0, 0, 0, 1);
      blobA.array[nb] = alpha;
      blobs.setMatrixAt(nb++, _bm);
    },
    /** Pad under one foot (ground position x/z, foot `lift` in meters above its resting height). */
    foot(x, y, z, heading, lift, scale = 1, peak = 0.85) {
      const a = peak * (1 - Math.min(1, Math.max(0, lift) / 0.13));
      if (a > 0.03) this.blob(x, y, z, heading, 0.15 * scale, 0.31 * scale, a);
    },
    end(rowsUsed) {
      let tris = 0, calls = 0;
      for (const m of all) {
        const g = m.mesh.geometry;
        g.instanceCount = m.n;
        m.mesh.visible = m.n > 0;
        if (m.proxy) {
          m.proxy.geometry.instanceCount = m.n;
          m.proxy.visible = m.n > 0;
        }
        if (m.n > 0) {
          setUpdateRange(m.attr, 0, m.n); // perf s9: a kept range object, not a new one per frame
          m.attr.needsUpdate = true;
          tris += m.tris * m.n;
          calls++;
        }
      }
      blankets.count = nk;
      if (nk) {
        blankets.instanceMatrix.needsUpdate = true;
        blankets.instanceColor.needsUpdate = true;
      }
      blobs.count = nb;
      if (nb) {
        blobs.instanceMatrix.needsUpdate = true;
        setUpdateRange(blobA, 0, nb); // perf s9
        blobA.needsUpdate = true;
      }
      if (rowsUsed > 0) {
        // upload only the rows in use
        tex.needsUpdate = true;
      }
      // perf s9: the same numbers in the same object (read only by peds' stats(), which copies them)
      this.stats.tris = tris;
      this.stats.calls = calls;
    },
    stats: { tris: 0, calls: 0 },
    dispose() {
      scene.remove(group);
      for (const m of all) {
        m.mesh.geometry.dispose();
        m.proxy?.geometry.dispose();
      }
      for (const k in mats) {
        mats[k].mat.dispose();
        mats[k].depth.dispose();
      }
      headMat.mat.dispose();
      headMat.depth.dispose();
      tex.dispose();
      blobGeo.dispose();
      blobMat.dispose();
      blanketGeo.dispose();
      blanketMat.dispose();
    },
  };
}

/** Write a 3x4 world transform (yaw + scale + translation) into texels 0..2 of a row; `gx` / `gz`
 *  widen or narrow the figure across and front to back around the same height. */
export function writeXform(data, o, x, y, z, yaw, s, gx = 1, gz = 1) {
  const c = Math.cos(yaw) * s, sn = Math.sin(yaw) * s;
  // rotation about +Y times diag(gx, 1, gz): [c*gx 0 s*gz; 0 1 0; -s*gx 0 c*gz]
  data[o] = c * gx; data[o + 1] = 0; data[o + 2] = sn * gz; data[o + 3] = x;
  data[o + 4] = 0; data[o + 5] = s; data[o + 6] = 0; data[o + 7] = y;
  data[o + 8] = -sn * gx; data[o + 9] = 0; data[o + 10] = c * gz; data[o + 11] = z;
}
