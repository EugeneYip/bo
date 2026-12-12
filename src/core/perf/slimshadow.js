import * as THREE from 'three';

// [perf] PCF shadow maps without a full-size RGBA color buffer.
//
// three r187 renders a PCF shadow map into a WebGLRenderTarget(w, h) plus a DepthTexture. The
// shadow lookup samples only the depth texture (WebGLLights takes map.depthTexture before
// map.texture), yet the target also allocates a full-size RGBA8 color texture that nothing reads
// (the depth materials' color output lands there). For the 4096x2048 cascade atlas and the
// 2048x2048 far-shadow map that is 48 MB of GPU memory.
//
// installSlimShadowMaps(renderer) creates each directional / spot light's map just before three
// would, with a one-byte red color buffer (12 MB for both maps) and the depth texture set up
// exactly as three sets it up; three keeps a map it finds and resizes it if the size differs.
// Nothing sampled changes. Point lights (cube maps) and VSM maps are left to three.

export function installSlimShadowMaps(renderer) {
  const sm = renderer.shadowMap;
  if (sm.__wfbSlim) return;
  sm.__wfbSlim = true;
  const render = sm.render;
  sm.render = function (lights, scene, camera) {
    // same gates as WebGLShadowMap.render, so a map is never created earlier than three would
    if (this.enabled && this.type === THREE.PCFShadowMap && !(this.autoUpdate === false && this.needsUpdate === false)) {
      for (let i = 0; i < lights.length; i++) {
        const l = lights[i], s = l.shadow;
        if (!s || s.map !== null || l.isPointLight || (s.autoUpdate === false && s.needsUpdate === false)) continue;
        s.map = slimMap(renderer, l);
      }
    }
    return render.call(this, lights, scene, camera);
  };
}

function slimMap(renderer, light) {
  const s = light.shadow;
  const ext = s.getFrameExtents();
  const w = s.mapSize.x * ext.x, h = s.mapSize.y * ext.y;
  const map = new THREE.WebGLRenderTarget(w, h, { format: THREE.RedFormat, type: THREE.UnsignedByteType });
  map.texture.name = light.name + '.shadowColor';
  const d = (map.depthTexture = new THREE.DepthTexture(w, h, THREE.UnsignedIntType));
  d.name = light.name + '.shadowMap';
  d.format = THREE.DepthFormat;
  d.compareFunction = renderer.state.buffers.depth.getReversed() ? THREE.GreaterEqualCompare : THREE.LessEqualCompare;
  d.minFilter = THREE.LinearFilter;
  d.magFilter = THREE.LinearFilter;
  s.camera.updateProjectionMatrix();
  return map;
}
