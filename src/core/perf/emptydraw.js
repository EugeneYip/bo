// Draws that draw nothing skip three's per-draw setup.
//
// renderBufferDirect resolves and binds the program, uploads the material and object uniforms and
// sets up the vertex bindings before it reaches the draw count; an InstancedMesh with count 0, a
// BatchedMesh whose multi-draw list came out empty for this pass, or a mesh whose draw range (or
// group) is empty then draws nothing (the last still issues a zero-count draw call). The sun's
// 'near' casters (render/sky.js: shadow only in the first cascade; plain meshes get an empty draw
// range, instanced ones count 0 in the other cascades), shadow casters whose instances per-cascade
// twins draw, view twins with no instance in view (viewcull.js) and chunked casters with no cell in a
// pass went through all of that in every pass for nothing. Such a call now returns first: the same
// triangles reach the GPU, with the same state (three's state cache sets everything a later draw
// needs); renderer.info no longer counts the zero-count draw calls.
//
// The load-time warm-up renders with everything forced visible to compile the programs of meshes that
// are still empty (streamed props, the fleet); while `renderer.wfbDrawEmpty` is set the stock path
// runs for every call (see warmup.js). Off with ?perfdbg=noemptyskip.
import { perfOn } from './switches.js';

const OFF = typeof location !== 'undefined' && (new URLSearchParams(location.search).get('perfdbg') || '').split(',').includes('noemptyskip');

export function installEmptyDrawSkip(renderer) {
  if (OFF || renderer._wfbEmptySkip) return;
  renderer._wfbEmptySkip = true;
  renderer.wfbDrawEmpty = false;
  const rbd = renderer.renderBufferDirect;
  renderer.renderBufferDirect = function (camera, scene, geometry, material, object, group) {
    if (!this.wfbDrawEmpty && perfOn.emptyskip && (geometry.drawRange.count === 0 || (group != null && group.count === 0) || (object.isInstancedMesh === true ? object.count === 0 : object.isBatchedMesh === true && object._multiDrawCount === 0))) return;
    return rbd.call(this, camera, scene, geometry, material, object, group);
  };
}
