// Transparent double-sided materials without per-pass program rebuilds.
//
// three draws a transparent DoubleSide material in two passes (back faces, then front faces) and
// flips `material.side` with `needsUpdate = true` around each pass. The version bump sends every
// such draw through a full getProgram() round: a parameters object of ~100 fields, the program
// cache-key string, and a fresh uniform list. For the car glass (one draw per model) and the
// shelter glass that is two rounds per draw per frame, all of it garbage.
//
// Here each pass draws with a cached single-sided twin of the material instead. A twin is an object
// whose prototype is the original material: every property reads the original's current value
// (colour, opacity, maps, envMapIntensity, defines, onBeforeCompile, ...), so it never goes stale.
// It has its own id, uuid, version, listeners and `side`. Its program parameters, and so its program
// cache key, are the ones three computes for that pass of the original; it reuses the same compiled
// programs and refreshes its uniforms from the same values. The output is the same draws in the same
// order with the same programs and uniforms.
//
// A real update of the original (`needsUpdate` set outside the render) is passed on to the twins.
// Off with ?perfdbg=notwopass.
import * as THREE from 'three';
import { perfOn } from './switches.js';

const OFF = typeof location !== 'undefined' && (new URLSearchParams(location.search).get('perfdbg') || '').split(',').includes('notwopass');

export function installTwoPassTwins(renderer) {
  if (OFF || renderer._wfbTwoPass) return;
  renderer._wfbTwoPass = true;
  const twins = new WeakMap();
  let pending = null; // the material whose double pass is about to run
  const makeTwin = (m, side) => {
    const t = Object.create(m);
    const fresh = new THREE.Material(); // a unique material id for the twin
    Object.defineProperty(t, 'id', { value: fresh.id });
    t.uuid = fresh.uuid;
    t.version = 0;
    t._listeners = undefined;
    t.side = side;
    return t;
  };
  const twinsOf = (m) => {
    let tw = twins.get(m);
    if (!tw) {
      tw = { back: makeTwin(m, THREE.BackSide), front: makeTwin(m, THREE.FrontSide), version: m.version };
      // the twins' GPU-side state goes with the original's
      m.addEventListener('dispose', () => {
        tw.back.dispatchEvent({ type: 'dispose' });
        tw.front.dispatchEvent({ type: 'dispose' });
        twins.delete(m);
      });
      twins.set(m, tw);
    }
    return tw;
  };
  // renderObject calls material.onBeforeRender right before its double-pass test; materials with an
  // onBeforeRender of their own keep three's stock path
  const proto = THREE.Material.prototype;
  const obr = proto.onBeforeRender;
  proto.onBeforeRender = function (r_, scene, camera, geometry, object, group) {
    if (perfOn.twopass && this.transparent === true && this.side === THREE.DoubleSide && this.forceSinglePass === false && !this.isShaderMaterial && !(this.transmission > 0)) {
      pending = this;
      const tw = twinsOf(this);
      if (tw.version !== this.version) {
        // changed since its last draw (outside three's own pass flips): the twins rebuild too
        tw.back.needsUpdate = true;
        tw.front.needsUpdate = true;
      }
    } else pending = null;
    return obr.call(this, r_, scene, camera, geometry, object, group);
  };
  const rbd = renderer.renderBufferDirect;
  renderer.renderBufferDirect = function (camera, scene, geometry, material, object, group) {
    if (material === pending) {
      const tw = twins.get(material);
      if (material.side === THREE.BackSide) return rbd.call(this, camera, scene, geometry, tw.back, object, group);
      if (material.side === THREE.FrontSide) {
        pending = null;
        const r = rbd.call(this, camera, scene, geometry, tw.front, object, group);
        tw.version = material.version; // three's two bumps for this draw are done
        return r;
      }
    }
    return rbd.call(this, camera, scene, geometry, material, object, group);
  };
}
