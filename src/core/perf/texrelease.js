// [perf] Drop the CPU-side copy of a texture once it is on the GPU.
//
// Generated textures (canvases, Uint8Array layers) keep their full pixel data in the page's memory
// for as long as the texture lives, although WebGL never reads it again after the upload. For the
// city that is several hundred MB of RAM next to the same pixels in GPU memory (texture census:
// vehicle liveries 124 MB, building texture arrays 83 MB, shop-sign atlas 22 MB, ...).
//
//   releaseAfterUpload(texture)        the first upload frees the copy (canvas -> 1x1, data -> null)
//   releaseStaticTextures(ctx)         end of boot: the same for static textures owned elsewhere
//
// Only for textures that are drawn once and never updated again (no needsUpdate after creation):
// a later re-upload would send the emptied image. The props atlas does the same since s7.

function drop(texture) {
  const img = texture.image;
  if (!img) return 0;
  if (typeof HTMLCanvasElement !== 'undefined' && img instanceof HTMLCanvasElement) {
    const bytes = img.width * img.height * 4;
    img.width = img.height = 1;
    return bytes;
  }
  if (img.data && ArrayBuffer.isView(img.data)) {
    const bytes = img.data.byteLength;
    // width / height / depth stay: only the pixel array goes
    img.data = null;
    return bytes;
  }
  return 0;
}

/** Free `texture`'s CPU pixel copy right after its first upload. Returns the texture. */
export function releaseAfterUpload(texture) {
  if (!texture || !texture.isTexture) return texture;
  const prev = texture.onUpdate;
  texture.onUpdate = (t) => {
    texture.onUpdate = prev || null;
    prev?.(t);
    drop(texture);
  };
  return texture;
}

/**
 * Static textures of systems that do not release their own copies: freed now when already on the
 * GPU (after the warm-up), else at their first upload. Returns the bytes freed now.
 */
export function releaseStaticTextures(ctx) {
  const props = ctx.engine.renderer.properties;
  const list = [];
  // vehicle liveries: painted once per model at load (textures.js liveryTexture), DataTextures
  for (const m of Object.values(ctx.vehicles?.models || {})) if (m?.livery?.isTexture) list.push(m.livery);
  let freed = 0;
  for (const t of list) {
    const p = props.get(t);
    if (p.__webglTexture && p.__version === t.version) freed += drop(t);
    else releaseAfterUpload(t);
  }
  return freed;
}
