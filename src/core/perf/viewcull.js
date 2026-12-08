// Per-instance view culling for the main pass of instanced vehicle meshes.
//
// The fleet draws every car of a model with one InstancedMesh (frustumCulled off, all instances in
// range, including the cars behind the camera). Here each such mesh O gets a view twin V, a child of O
// drawn in O's place by the camera: before each render of the scene, the instances whose bounding
// sphere meets the camera frustum are copied, in order, into V's own instance buffers (matrix and every
// per-instance attribute). O moves to the shadow-only layer, so the sun cascades still draw it (and
// the shadow twins in sky.js still read its full instance list). V shares O's material, geometry
// buffers, render order and bounding sphere (so it sorts where O sorted); an instance whose sphere
// misses the frustum produces no fragment, and the instances drawn keep their order: the picture is
// the same. Off with ?perfdbg=noviewcull.
import * as THREE from 'three';

const OFF = typeof location !== 'undefined' && (new URLSearchParams(location.search).get('perfdbg') || '').split(',').includes('noviewcull');
const GROUPS = new Set(['vehicles']);
const SHADOW_LAYER = 5;
const MARGIN = 1.0; // m on every instance sphere (shader-side wobble, rounding)

const _pm = new THREE.Matrix4(), _fr = new THREE.Frustum(), _m = new THREE.Matrix4(), _w = new THREE.Matrix4(), _s = new THREE.Sphere();

function makeTwin(o) {
  const g = o.geometry;
  const tg = new THREE.BufferGeometry();
  tg.index = g.index;
  const pairs = []; // [source attribute, twin attribute]
  for (const k of Object.keys(g.attributes)) {
    const a = g.attributes[k];
    if (a.isInstancedBufferAttribute) {
      const t = new THREE.InstancedBufferAttribute(new a.array.constructor(a.array.length), a.itemSize, a.normalized, a.meshPerAttribute);
      t.setUsage(THREE.DynamicDrawUsage);
      tg.setAttribute(k, t);
      pairs.push([a, t]);
    } else tg.setAttribute(k, a);
  }
  for (const gr of g.groups) tg.addGroup(gr.start, gr.count, gr.materialIndex);
  tg.drawRange.start = g.drawRange.start;
  tg.drawRange.count = g.drawRange.count;
  if (!g.boundingSphere) g.computeBoundingSphere();
  tg.boundingSphere = g.boundingSphere;
  tg.boundingBox = g.boundingBox;
  const cap = o.instanceMatrix.count;
  const v = new THREE.InstancedMesh(tg, o.material, cap);
  v.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
  if (o.instanceColor) {
    v.instanceColor = new THREE.InstancedBufferAttribute(new Float32Array(o.instanceColor.array.length), o.instanceColor.itemSize);
    v.instanceColor.setUsage(THREE.DynamicDrawUsage);
    pairs.push([o.instanceColor, v.instanceColor]);
  }
  pairs.push([o.instanceMatrix, v.instanceMatrix]);
  v.name = `${o.name}:view`;
  v.count = 0;
  v.frustumCulled = false;
  v.castShadow = false;
  v.receiveShadow = o.receiveShadow;
  v.renderOrder = o.renderOrder;
  v.matrixAutoUpdate = false; // identity under O
  v.userData.wfbCaster = 'view';
  // same sort depth as O: V reads O's bounding sphere, and the renderer computes it (from O's whole
  // instance list) at the moment it would have for O, the first render that projects V
  Object.defineProperty(v, 'boundingSphere', {
    get: () => o.boundingSphere,
    set: (s) => {
      o.boundingSphere = s;
    },
  });
  v.computeBoundingSphere = () => o.computeBoundingSphere();
  o.add(v);
  o.layers.disable(0); // off the camera's layer (other layer bits, e.g. a far-caster layer, are kept)
  o.layers.enable(SHADOW_LAYER);
  return { o, v, pairs, gs: g.boundingSphere };
}

function fill(t, frustum) {
  const { o, v, pairs, gs } = t;
  const n = Math.min(o.count, o.instanceMatrix.count);
  const src = o.instanceMatrix.array;
  let k = 0;
  for (let i = 0; i < n; i++) {
    _m.fromArray(src, i * 16);
    _w.multiplyMatrices(o.matrixWorld, _m);
    _s.copy(gs).applyMatrix4(_w);
    _s.radius += MARGIN;
    if (!frustum.intersectsSphere(_s)) continue;
    for (let p = 0; p < pairs.length; p++) {
      const a = pairs[p][0], b = pairs[p][1], s = a.itemSize;
      const A = a.array, B = b.array;
      for (let c = 0, ai = i * s, bi = k * s; c < s; c++) B[bi + c] = A[ai + c];
    }
    k++;
  }
  v.count = k;
  if (k) {
    for (let p = 0; p < pairs.length; p++) {
      const b = pairs[p][1];
      b.clearUpdateRanges();
      b.addUpdateRange(0, k * b.itemSize);
      b.needsUpdate = true;
    }
  }
}

/** Installs the view twins on the scene's vehicle meshes (rescanned as meshes appear). */
export function installViewCull(engine) {
  if (OFF) return;
  const scene = engine.scene;
  const twins = [];
  const seen = new WeakSet();
  let scanFrame = -1e9;
  const scan = () => {
    for (const top of scene.children) {
      if (!GROUPS.has(top.name)) continue;
      top.traverse((o) => {
        if (!o.isInstancedMesh || o.isBatchedMesh || seen.has(o) || o.userData.wfbCaster === 'view' || o.userData.wfbCaster === 'twin') return;
        if (o.frustumCulled || o.morphTexture || o.isSkinnedMesh || Array.isArray(o.material) || !o.layers.isEnabled(0)) return;
        seen.add(o);
        twins.push(makeTwin(o));
      });
    }
  };
  const prev = scene.onBeforeRender;
  scene.onBeforeRender = function (renderer, sc, camera, target) {
    if (engine.frame - scanFrame > 120) {
      scanFrame = engine.frame;
      scan();
    }
    if (twins.length) {
      _pm.multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse);
      _fr.setFromProjectionMatrix(_pm, camera.coordinateSystem, camera.reversedDepth);
      for (const t of twins) if (t.o.visible) fill(t, _fr);
    }
    return prev.call(this, renderer, sc, camera, target);
  };
}
