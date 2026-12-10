// N8AO's transparency-aware pass without the shadow-map re-renders and the scene walks.
//
// With transparent materials in the scene (car and shelter glass, water, ...) N8AOPostPass renders
// the scene twice more every frame into two coverage targets (transparent surfaces that do / do not
// write depth), so that ambient occlusion is not laid over glass. Each of those renders is a full
// renderer.render(): it re-rendered every sun cascade from scratch (only the transparent casters
// visible at that moment, so after the AO pass the shadow atlas held a glass-only map that later
// shadow-reading captures of the same frame saw), and the pass walked the whole scene four times
// with a Map of every object's visibility.
//
// The compositor reads only the coverage (alpha) and the depth of those two targets, which do not
// depend on shadows: here the shadow maps are left as the beauty pass rendered them for the two
// renders, and the visibility is saved and switched in one walk over an array. Same targets, same
// order of operations otherwise. Runtime switch perfOn.aotransp (A/B); off with ?perfdbg=noaotransp.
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
    scene.background = null;
    renderer.autoClearDepth = false;
    renderer.setClearColor(_black, 0);
    const u = this.depthCopyPass.material.uniforms;
    u.depthTexture.value = this.beautyRenderTarget.depthTexture;
    u.reverseDepthBuffer.value = this.configuration.depthBufferType === DepthType.Reverse;
    // the beauty pass's shadow maps stand: coverage and depth do not read them
    sm.autoUpdate = false;
    sm.needsUpdate = false;
    try {
      renderer.setRenderTarget(this.transparencyRenderTargetDWFalse);
      for (let i = 0; i < n; i++) {
        const o = objs[i], m = o.material;
        if (m) o.visible = vis[i] && ((m.transparent && !m.depthWrite && !o.userData.treatAsOpaque) || !!o.userData.cannotReceiveAO);
      }
      renderer.clear(true, true, true);
      this.depthCopyPass.render(renderer);
      renderer.render(scene, this.camera);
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
    }
    renderer.setClearColor(_clear, oldClearAlpha);
    scene.background = oldBackground;
    renderer.autoClearDepth = oldAutoClearDepth;
  };
}
