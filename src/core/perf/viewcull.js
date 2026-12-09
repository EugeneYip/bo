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
// the same. Meshes sharing one instance buffer share the selection, the twin buffers and the upload,
// and twin buffers whose content did not change are not uploaded again. Off with ?perfdbg=noviewcull.
import * as THREE from 'three';

const OFF = typeof location !== 'undefined' && (new URLSearchParams(location.search).get('perfdbg') || '').split(',').includes('noviewcull');
const GROUPS = new Set(['vehicles']);
const SHADOW_LAYER = 5;
const MARGIN = 1.0; // m on every instance sphere (shader-side wobble, rounding)

const _pm = new THREE.Matrix4(), _fr = new THREE.Frustum(), _m = new THREE.Matrix4(), _w = new THREE.Matrix4(), _s = new THREE.Sphere();
const _I = new THREE.Matrix4();

// The view twin sorts at O's depth: it shares O's bounding sphere, which the renderer computes (from
// O's whole instance list) at the moment it would have for O, the first render that projects V. (A
// prototype method, not an accessor on the instance: an accessor turns the object into a slow
// dictionary-mode object, and every scene walk that meets one runs slower for all objects.)
class ViewTwin extends THREE.InstancedMesh {
  constructor(geometry, material, src) {
    super(geometry, material, 1);
    this.src = src;
  }
  computeBoundingSphere() {
    if (this.src.boundingSphere === null) this.src.computeBoundingSphere();
    this.boundingSphere = this.src.boundingSphere;
  }
}

// Meshes that share one instance buffer (the parts of a car model: paint, glass, detail, lights)
// share one group: one frustum test per instance against the union of their geometry spheres, one
// copy into twin buffers that all their view twins read, one upload. A part draws a superset of the
// instances it needs (an instance outside the frustum produces no fragment), in the same order.
function makeGroup(o) {
  return { key: o.instanceMatrix, members: [], dst: new Map(), list: [], sphere: null, parent: o.parent, k: -1, sel: new Int32Array(o.instanceMatrix.count) };
}

function twinAttr(group, a) {
  let t = group.dst.get(a);
  if (!t) {
    t = new THREE.InstancedBufferAttribute(new a.array.constructor(a.array.length), a.itemSize, a.normalized, a.meshPerAttribute);
    t.setUsage(THREE.DynamicDrawUsage);
    group.dst.set(a, t);
    group.list.push([a, t]);
  }
  return t;
}

function addMember(group, o) {
  const g = o.geometry;
  const tg = new THREE.BufferGeometry();
  tg.index = g.index;
  for (const k of Object.keys(g.attributes)) {
    const a = g.attributes[k];
    tg.setAttribute(k, a.isInstancedBufferAttribute ? twinAttr(group, a) : a);
  }
  for (const gr of g.groups) tg.addGroup(gr.start, gr.count, gr.materialIndex);
  tg.drawRange.start = g.drawRange.start;
  tg.drawRange.count = g.drawRange.count;
  if (!g.boundingSphere) g.computeBoundingSphere();
  tg.boundingSphere = g.boundingSphere;
  tg.boundingBox = g.boundingBox;
  if (!group.sphere) group.sphere = g.boundingSphere.clone();
  else group.sphere.union(g.boundingSphere);
  const v = new ViewTwin(tg, o.material, o);
  v.instanceMatrix = twinAttr(group, o.instanceMatrix);
  if (o.instanceColor) v.instanceColor = twinAttr(group, o.instanceColor);
  v.name = `${o.name}:view`;
  v.count = 0;
  v.frustumCulled = false;
  v.castShadow = false;
  v.receiveShadow = o.receiveShadow;
  v.renderOrder = o.renderOrder;
  v.matrixAutoUpdate = false; // identity under O
  v.userData.wfbCaster = 'view';
  o.add(v);
  o.layers.disable(0); // off the camera's layer (other layer bits, e.g. a far-caster layer, are kept)
  o.layers.enable(SHADOW_LAYER);
  group.members.push({ o, v });
}

function fill(group, frustum) {
  const { members, list, sphere, sel } = group;
  // the instances any visible member draws
  let n = 0, any = false;
  for (const m of members) {
    if (!m.o.visible) continue;
    any = true;
    n = Math.max(n, Math.min(m.o.count, m.o.instanceMatrix.count));
  }
  if (!any) return;
  const mw = members[0].o.matrixWorld;
  const src = group.key.array;
  let k = 0, changed = false;
  for (let i = 0; i < n; i++) {
    _m.fromArray(src, i * 16);
    _w.multiplyMatrices(mw, _m);
    _s.copy(sphere).applyMatrix4(_w);
    _s.radius += MARGIN;
    if (!frustum.intersectsSphere(_s)) continue;
    for (let p = 0; p < list.length; p++) {
      const a = list[p][0], b = list[p][1], s = a.itemSize;
      const A = a.array, B = b.array;
      for (let c = 0, ai = i * s, bi = k * s; c < s; c++) {
        const x = A[ai + c];
        if (B[bi + c] !== x) {
          B[bi + c] = x;
          changed = true;
        }
      }
    }
    sel[k++] = i;
  }
  // each member draws the selected instances below its own count (they come first: selection order)
  for (const m of members) {
    const c = Math.min(m.o.count, m.o.instanceMatrix.count);
    let km = k;
    while (km > 0 && sel[km - 1] >= c) km--;
    m.v.count = km;
  }
  // upload only what changed: entries past a shrunken count are never read, a grown count re-uploads
  if (k && (changed || k > group.k)) {
    for (let p = 0; p < list.length; p++) {
      const b = list[p][1];
      b.clearUpdateRanges();
      b.addUpdateRange(0, k * b.itemSize);
      b.needsUpdate = true;
    }
  }
  group.k = k;
}

/** Installs the view twins on the scene's vehicle meshes (rescanned as meshes appear). */
export function installViewCull(engine) {
  if (OFF) return;
  const scene = engine.scene;
  const groups = [];
  const byKey = new Map();
  const seen = new WeakSet();
  let scanFrame = -1e9;
  const scan = () => {
    for (const top of scene.children) {
      if (!GROUPS.has(top.name)) continue;
      top.traverse((o) => {
        if (!o.isInstancedMesh || o.isBatchedMesh || seen.has(o) || o.userData.wfbCaster === 'view' || o.userData.wfbCaster === 'twin') return;
        if (o.frustumCulled || o.morphTexture || o.isSkinnedMesh || Array.isArray(o.material) || !o.layers.isEnabled(0)) return;
        seen.add(o);
        // members of a group share its world matrix: same parent, identity local transform
        const shareable = o.matrixAutoUpdate && o.matrix.equals(_I);
        let g = shareable ? byKey.get(o.instanceMatrix) : null;
        if (!g || g.parent !== o.parent) {
          g = makeGroup(o);
          if (shareable && !byKey.has(o.instanceMatrix)) byKey.set(o.instanceMatrix, g);
          groups.push(g);
        }
        addMember(g, o);
      });
    }
  };
  const prev = scene.onBeforeRender;
  scene.onBeforeRender = function (renderer, sc, camera, target) {
    if (engine.frame - scanFrame > 120) {
      scanFrame = engine.frame;
      scan();
    }
    if (groups.length) {
      _pm.multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse);
      _fr.setFromProjectionMatrix(_pm, camera.coordinateSystem, camera.reversedDepth);
      for (const g of groups) fill(g, _fr);
    }
    return prev.call(this, renderer, sc, camera, target);
  };
}
