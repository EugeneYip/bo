// N8AO's transparency-aware pass with one shadow-map re-render instead of two, and one scene walk.
//
// With transparent materials in the scene (car and shelter glass, water, ...) N8AOPostPass renders
// the scene twice more every frame into two coverage targets (transparent surfaces that do / do not
// write depth), so that ambient occlusion is not laid over glass. Each of those renders is a full
// renderer.render(): it re-renders every sun cascade from scratch with only that render's
// transparent casters visible, and the pass walks the whole scene four times with a Map of every
// object's visibility.
//
// The compositor reads only the coverage (alpha) and the depth of those two targets, which do not
// depend on shadows, so the first coverage render keeps the shadow maps as they are. The second
// still re-renders them as before: the shadow atlas it leaves (its own casters only) is what the
// env-cube capture early in the next frame renders with (shadow maps frozen there), so the
// reflections stay exactly as they were. The visibility is saved and switched in one walk over an
// array. Same targets, same order of operations otherwise. Runtime switch perfOn.aotransp (A/B);
// off with ?perfdbg=noaotransp.
import * as THREE from 'three';
import { N8AOPostPass, DepthType } from 'n8ao';
import { perfOn } from './switches.js';

const OFF = typeof location !== 'undefined' && (new URLSearchParams(location.search).get('perfdbg') || '').split(',').includes('noaotransp');
const _clear = new THREE.Color(), _black = new THREE.Color(0, 0, 0);

export function installAOTransparencyPass() {
  const P = N8AOPostPass && N8AOPostPass.prototype;
  if (OFF || !P || P._wfbTransp || typeof P.renderTransparency !== 'function') return;
  P._wfbTransp = true;
  const stock = P.renderTransparency;
  P.renderTransparency = function (renderer) {
    if (!perfOn.aotransp || !this.depthCopyPass || !this.transparencyRenderTargetDWFalse || !this.transparencyRenderTargetDWTrue) return stock.call(this, renderer);
    const scene = this.scene, sm = renderer.shadowMap;
    // every object and its visibility, in traverse order (stock: a Map filled by a full traverse)
    const objs = this._wfbObjs || (this._wfbObjs = []), vis = this._wfbVis || (this._wfbVis = []);
    let n = 0;
    scene.traverse((o) => {
      objs[n] = o;
      vis[n++] = o.visible;
    });
    const oldBackground = scene.background;
    renderer.getClearColor(_clear);
    const oldClearAlpha = renderer.getClearAlpha();
    const oldAutoClearDepth = renderer.autoClearDepth;
    const shAuto = sm.autoUpdate, shNeeds = sm.needsUpdate;
    try {
      scene.background = null;
      renderer.autoClearDepth = false;
      renderer.setClearColor(_black, 0);
      const u = this.depthCopyPass.material.uniforms;
      u.depthTexture.value = this.depthTexture; // N8AOPostPass: the composer's depth (N8AOPass has its own beauty target)
      u.reverseDepthBuffer.value = this.configuration.depthBufferType === DepthType.Reverse;
      // first coverage render: the beauty pass's shadow maps stand (coverage and depth do not read them)
      sm.autoUpdate = false;
      sm.needsUpdate = false;
      renderer.setRenderTarget(this.transparencyRenderTargetDWFalse);
      for (let i = 0; i < n; i++) {
        const o = objs[i], m = o.material;
        if (m) o.visible = vis[i] && ((m.transparent && !m.depthWrite && !o.userData.treatAsOpaque) || !!o.userData.cannotReceiveAO);
      }
      renderer.clear(true, true, true);
      this.depthCopyPass.render(renderer);
      renderer.render(scene, this.camera);
      // second: shadow maps re-rendered as stock does (they are what the next env capture sees)
      sm.autoUpdate = shAuto;
      sm.needsUpdate = shNeeds;
      renderer.setRenderTarget(this.transparencyRenderTargetDWTrue);
      for (let i = 0; i < n; i++) {
        const o = objs[i], m = o.material;
        if (m) o.visible = vis[i] && m.transparent && m.depthWrite && !o.userData.treatAsOpaque;
      }
      renderer.clear(true, true, true);
      this.depthCopyPass.render(renderer);
      renderer.render(scene, this.camera);
    } finally {
      for (let i = 0; i < n; i++) objs[i].visible = vis[i];
      objs.length = vis.length = n;
      sm.autoUpdate = shAuto;
      sm.needsUpdate = shNeeds;
      renderer.setClearColor(_clear, oldClearAlpha);
      scene.background = oldBackground;
      renderer.autoClearDepth = oldAutoClearDepth;
    }
  };
}
