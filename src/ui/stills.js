// Live stills: renders one of the curated camera views (core/views.js) of the actual city through
// the game's own render pipeline — one extra frame, camera restored right after — and caches the
// result as a 2D canvas. Used for the pause card header and the mission cards.

import { VIEWS } from '../core/views.js';
import { pointInPoly } from './util.js';
import { DISTRICTS } from '../world/mapdata.js';

// area (park) or district id -> curated view
const AREA_VIEW = {
  common: 'lm_statehouse_close', publicgarden: 'public_garden', frogpond: 'lm_statehouse_close', esplanade: 'lm_longfellow', copleysq: 'copley',
  greenway: 'lm_customhouse', cityhallplaza: 'lm_cityhall', faneuil: 'lm_faneuil', reveremall: 'lm_oldnorth', christiansci: 'lm_csplaza',
  fenwaylot: 'fenway', bunkerhill: 'lm_bunkerhill', killian: 'lm_mitdome',
  beaconhill: 'statehouse', backbay: 'copley', copley: 'lm_trinity', kenmore: 'lm_kenmore', fenway: 'fenway', westend: 'lm_zakim_dusk',
  downtown: 'lm_oldstatehouse', financial: 'lm_customhouse', govcenter: 'lm_cityhall', northend: 'lm_oldnorth', chinatown: 'lm_chinatown',
  southend: 'lm_southstation', theatre: 'lm_hancock', seaport: 'lm_ica', cambridge: 'lm_mitdome', charlestown: 'lm_bunkerhill',
};

const cache = new Map();

/** Best curated view for a place: explicit mapping first, else the nearest framed landmark view. */
export function viewFor(areaId, districtId, x, z) {
  const pick = AREA_VIEW[areaId] || AREA_VIEW[districtId];
  if (pick && VIEWS[pick]?.camera) return pick;
  let best = null, bd = Infinity;
  for (const [name, v] of Object.entries(VIEWS)) {
    if (!v.camera || !/^(lm_|statehouse|harbor|fenway|copley|public_garden)/.test(name)) continue;
    const t = v.camera.target;
    const d = Math.hypot(t[0] - x, t[2] - z);
    const inside = DISTRICTS.some((dd) => dd.id === districtId && pointInPoly(t[0], t[2], dd.poly));
    const score = d * (inside ? 0.5 : 1);
    if (score < bd) {
      bd = score;
      best = name;
    }
  }
  return best;
}

/**
 * Renders `viewName` at the given CSS size (crop keeps the view's center, biased by cropY) and
 * returns a canvas, or null when the renderer is unavailable. Cached per view, size and hour.
 */
export function renderStill(ctx, viewName, w, h, opts = {}) {
  const view = VIEWS[viewName]?.camera;
  const eng = ctx.engine;
  if (!view || !eng?.renderer || !eng.renderFn) return null;
  const vt = opts.viewTime ? VIEWS[viewName]?.time : null;
  const hour = vt != null ? `t${vt}` : Math.round((ctx.sky?.hours ?? 12) * 2);
  const key = `${viewName}|${w}x${h}|${hour}`;
  if (cache.has(key)) return cache.get(key);
  // render at the view's authored hour (sky + environment refreshed), then put the clock back
  const savedHours = ctx.sky?.hours;
  const shift = vt != null && typeof ctx.sky?.setTime === 'function' && Math.abs((savedHours ?? vt) - vt) > 0.1;
  const cam = eng.camera;
  const saved = { p: cam.position.clone(), q: cam.quaternion.clone(), fov: cam.fov };
  // hide the player's own body / car so a nearby view never catches them
  const hidden = [];
  for (const o of [ctx.player?.object, ctx.player?.mesh, ctx.player?.group]) if (o?.visible) hidden.push(o);
  let out = null;
  try {
    for (const o of hidden) o.visible = false;
    cam.position.set(view.pos[0], view.pos[1], view.pos[2]);
    cam.fov = opts.fov || view.fov || 55;
    cam.updateProjectionMatrix();
    cam.lookAt(view.target[0], view.target[1], view.target[2]);
    cam.updateMatrixWorld(true);
    if (shift) {
      ctx.sky.setTime(vt);
      ctx.sky.update?.(0);
    }
    eng.renderFn(0);
    const src = eng.renderer.domElement;
    const sw = src.width, sh = src.height, ar = w / h;
    let cw = sw, ch = sw / ar;
    if (ch > sh) {
      ch = sh;
      cw = sh * ar;
    }
    const dpr = Math.min(2, devicePixelRatio || 1);
    out = document.createElement('canvas');
    out.width = Math.round(w * dpr);
    out.height = Math.round(h * dpr);
    const og = out.getContext('2d', { willReadFrequently: true });
    og.filter = 'contrast(1.07) saturate(1.1)';
    og.drawImage(src, (sw - cw) / 2, (sh - ch) * (opts.cropY ?? 0.42), cw, ch, 0, 0, out.width, out.height);
    og.filter = 'none';
    sharpen(og, out.width, out.height, 0.32);
  } catch {
    out = null;
  }
  for (const o of hidden) o.visible = true;
  if (shift) {
    try {
      ctx.sky.setTime(savedHours);
      ctx.sky.update?.(0);
    } catch {
      /* ignore */
    }
  }
  cam.position.copy(saved.p);
  cam.quaternion.copy(saved.q);
  cam.fov = saved.fov;
  cam.updateProjectionMatrix();
  cam.updateMatrixWorld(true);
  if (opts.restore !== false) {
    try {
      eng.renderFn(0); // put the live frame back before the browser composites
    } catch {
      /* ignore */
    }
  }
  if (out) cache.set(key, out);
  return out;
}

/** 4-neighbour unsharp pass (one-off per cached still; skipped for very large frames). */
function sharpen(g, w, h, amt) {
  if (w * h > 1.4e6 || w < 3 || h < 3) return;
  const img = g.getImageData(0, 0, w, h);
  const d = img.data, src = new Uint8ClampedArray(d), row = w * 4;
  for (let y = 1; y < h - 1; y++) {
    for (let x = 1, i = y * row + 4; x < w - 1; x++, i += 4) {
      for (let k = 0; k < 3; k++) {
        const j = i + k, c0 = src[j];
        d[j] = c0 + (4 * c0 - src[j - 4] - src[j + 4] - src[j - row] - src[j + row]) * amt;
      }
    }
  }
  g.putImageData(img, 0, 0);
}

// Deferred requests: rendered one per frame from the UI's update so opening a panel never stalls.
const queue = [];
export function requestStill(ctx, viewName, w, h, cb, opts = {}) {
  const vt = opts.viewTime ? VIEWS[viewName]?.time : null;
  const hour = vt != null ? `t${vt}` : Math.round((ctx.sky?.hours ?? 12) * 2);
  const hit = cache.get(`${viewName}|${w}x${h}|${hour}`);
  if (hit) {
    cb(hit);
    return;
  }
  const job = queue.find((j) => j.view === viewName && j.w === w && j.h === h);
  if (job) job.cbs.push(cb);
  else queue.push({ ctx, view: viewName, w, h, cbs: [cb], viewTime: !!opts.viewTime });
}
export function pumpStills() {
  const job = queue.shift();
  if (!job) return;
  const c = renderStill(job.ctx, job.view, job.w, job.h, { restore: false, viewTime: job.viewTime });
  for (const cb of job.cbs) cb(c);
}

/** Copies a cached still so the same image can live in several places in the DOM. */
export function copyCanvas(src) {
  const c = document.createElement('canvas');
  c.width = src.width;
  c.height = src.height;
  c.getContext('2d').drawImage(src, 0, 0);
  return c;
}
