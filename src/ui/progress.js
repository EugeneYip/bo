// Player progress as the UI sees it: story missions, landmarks visited, neighborhoods
// discovered, collectibles. Prefers a gameplay-owned source (ctx.missions.progress(),
// ctx.collectibles) when present; otherwise tracks what it can observe itself.

import { LANDMARKS, DISTRICTS } from '../world/mapdata.js';
import { FALLBACK_CHAPTERS } from './data.js';

const KEY = 'wfb-progress-v1';
const SEE_RADIUS = 55; // meters

export function createProgress(ctx) {
  let s = { districts: [], landmarks: [], missions: [], found: 0 };
  try {
    s = { ...s, ...JSON.parse(localStorage.getItem(KEY) || '{}') };
  } catch {
    /* fresh profile */
  }
  const sets = { districts: new Set(s.districts), landmarks: new Set(s.landmarks), missions: new Set(s.missions) };
  let dirty = false, saveT = 0;
  const save = () => {
    if (!dirty) return;
    dirty = false;
    try {
      localStorage.setItem(KEY, JSON.stringify({ districts: [...sets.districts], landmarks: [...sets.landmarks], missions: [...sets.missions], found: s.found }));
    } catch {
      /* storage full or blocked */
    }
  };
  const add = (set, id) => {
    if (!id || sets[set].has(id)) return false;
    sets[set].add(id);
    dirty = true;
    return true;
  };

  const p = {
    visitDistrict: (id) => add('districts', id),
    missionDone: (id) => add('missions', id || `m${sets.missions.size + 1}`),
    found() {
      s.found++;
      dirty = true;
    },
    /** Call a few times per second with the player position. */
    update(dt, x, z) {
      for (const l of LANDMARKS) if (Math.hypot(l.pos.x - x, l.pos.z - z) < SEE_RADIUS) add('landmarks', l.id);
      saveT += dt;
      if (saveT > 3) {
        saveT = 0;
        save();
      }
    },
    hasLandmark: (id) => sets.landmarks.has(id),
    snapshot() {
      const ext = ctx.missions?.progress?.();
      const cat = ctx.missions?.catalog;
      const catalog = Array.isArray(cat) && cat.length ? cat : FALLBACK_CHAPTERS;
      const story = catalog === cat ? cat.filter((m) => (m.kind ? m.kind === 'story' : (m.district || 'Story') === 'Story')) : catalog;
      const counts = ctx.missions?.counts;
      const mTotal = counts?.story ?? ext?.total ?? story.length;
      const fromCat = catalog === cat ? story.filter((m) => m.status === 'complete').length : 0;
      const mDone = Math.min(mTotal, ext?.done ?? Math.max(fromCat, sets.missions.size));
      const col = ctx.missions?.collectibles || ctx.collectibles;
      return {
        missions: { done: mDone, total: mTotal, pct: mTotal ? Math.round((mDone / mTotal) * 100) : 0 },
        landmarks: { done: sets.landmarks.size, total: LANDMARKS.length },
        districts: { done: Math.min(sets.districts.size, counts?.districts ?? DISTRICTS.length), total: counts?.districts ?? DISTRICTS.length },
        medallions: col || counts?.medallions ? { done: col?.found ?? s.found, total: counts?.medallions ?? col?.total ?? 0 } : null,
      };
    },
  };
  addEventListener('pagehide', save);
  return p;
}
