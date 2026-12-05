import * as THREE from 'three';

// Shared asset loading with caching + progress tracking.
//   const tex = loadTexture('tex/red_brick_03/red_brick_03_diff.webp', { srgb: true, repeat: [2, 2] });
//   const set = loadPBR('red_brick_03', { repeat: [4, 4] }) -> { map, normalMap, aoMap, roughnessMap, metalnessMap }
//   await assets.whenIdle()  -> resolves when every queued texture has finished loading
// Paths are relative to public/assets/. Textures are cached by path+options; cloned textures share
// the GPU image so different repeats cost no extra memory.

const BASE = `${import.meta.env.BASE_URL}assets/`;
const manager = new THREE.LoadingManager();
const loader = new THREE.TextureLoader(manager);
const images = new Map(); // path -> Texture (base, owns the image)
const waitingClones = new WeakMap(); // base Texture -> clones awaiting the image (kept out of userData, which clone() deep-copies)
let pending = 0;
let idleResolvers = [];
let anisotropy = 8;

export const assets = {
  setAnisotropy(a) {
    anisotropy = a;
  },
  get pending() {
    return pending;
  },
  whenIdle() {
    if (pending === 0) return Promise.resolve();
    return new Promise((r) => idleResolvers.push(r));
  },
};

function done() {
  pending--;
  if (pending <= 0) {
    pending = 0;
    const rs = idleResolvers;
    idleResolvers = [];
    rs.forEach((r) => r());
  }
}

export function loadTexture(path, { srgb = false, repeat = null, wrap = THREE.RepeatWrapping, flipY = true } = {}) {
  let base = images.get(path);
  if (!base) {
    pending++;
    const waiting = [];
    base = loader.load(
      BASE + path,
      () => {
        // Clones made before the image arrived are flagged for upload only now, so the renderer
        // never sees a texture marked for update without image data.
        for (const t of waiting) t.needsUpdate = true;
        waiting.length = 0;
        done();
      },
      undefined,
      (err) => {
        console.warn('[assets] failed', path, err);
        done();
      },
    );
    base.flipY = flipY;
    waitingClones.set(base, waiting);
    images.set(path, base);
  }
  const tex = base.clone();
  tex.source = base.source; // share GPU upload
  tex.colorSpace = srgb ? THREE.SRGBColorSpace : THREE.NoColorSpace;
  tex.wrapS = tex.wrapT = wrap;
  tex.anisotropy = anisotropy;
  if (repeat) tex.repeat.set(repeat[0], repeat[1]);
  if (base.image && (base.image.complete ?? true) && (base.image.width ?? 1) > 0) tex.needsUpdate = true;
  else waitingClones.get(base)?.push(tex);
  return tex;
}

/** Load a Poly Haven style PBR set fetched with tools/fetch-texture.mjs. */
export function loadPBR(id, { repeat = null, maps = ['diff', 'nor_gl', 'arm'] } = {}) {
  const p = (m) => `tex/${id}/${id}_${m}.webp`;
  const out = {};
  if (maps.includes('diff')) out.map = loadTexture(p('diff'), { srgb: true, repeat });
  if (maps.includes('nor_gl')) out.normalMap = loadTexture(p('nor_gl'), { repeat });
  if (maps.includes('arm')) {
    const arm = loadTexture(p('arm'), { repeat });
    out.aoMap = arm; // R = AO (needs uv1 or uses uv in r15x+ via aoMap channel)
    out.roughnessMap = arm; // G = roughness
    out.metalnessMap = arm; // B = metalness
  }
  if (maps.includes('rough')) out.roughnessMap = loadTexture(p('rough'), { repeat });
  return out;
}
