// Versioned, corruption-tolerant save game in localStorage.
//
// Layout (SAVE_VERSION 2):
//   { version, savedAt, playTime, money,
//     story: { completed: [missionId], active: missionId|null, checkpoint: stepIndex, records: {id: {...}} },
//     discoveries: { landmarks: [id], stations: [id], districts: [id], shops: [id] },
//     collectibles: [id], achievements: [id],
//     stats: { walked, driven, purchases, fares, rides, medallions, ... numbers },
//     player: { x, z, heading } | null,
//     settings: { volume: { master, music, sfx, ambience }, subtitles: bool } }
//
// Loading never throws: unparsable JSON is moved aside to `<key>-corrupt` and a fresh save starts;
// every field is type-checked and clamped, unknown fields are dropped, older versions are migrated.

export const SAVE_VERSION = 2;
/** Versioned localStorage key; older keys are read once and migrated forward on the next save. */
export const SAVE_KEY = `wfb-save-v${SAVE_VERSION}`;
export const LEGACY_SAVE_KEYS = ['wfb-save-v1', 'wfb-save'];

export function defaultSave() {
  return {
    version: SAVE_VERSION,
    savedAt: 0,
    playTime: 0,
    money: 200,
    story: { completed: [], active: null, checkpoint: 0, records: {} },
    discoveries: { landmarks: [], stations: [], districts: [], shops: [] },
    collectibles: [],
    achievements: [],
    stats: { walked: 0, driven: 0, purchases: 0, fares: 0, rides: 0, deliveries: 0, honks: 0, quacks: 0 },
    player: null,
    settings: { volume: { master: 0.9, music: 0.6, sfx: 0.9, ambience: 0.8 }, subtitles: true },
  };
}

const MIGRATIONS = {
  // v1 (early prototype) stored money/discoveries flat and volumes as 0..100.
  1: (d) => {
    const out = { ...d, version: 2 };
    out.discoveries = { landmarks: d.landmarks || [], stations: d.stations || [], districts: d.districts || [], shops: [] };
    if (d.volume) out.settings = { volume: Object.fromEntries(Object.entries(d.volume).map(([k, v]) => [k, v / 100])) };
    delete out.landmarks;
    delete out.stations;
    delete out.districts;
    delete out.volume;
    return out;
  },
};

const isObj = (v) => v && typeof v === 'object' && !Array.isArray(v);
const num = (v, d, min = -Infinity, max = Infinity) => (typeof v === 'number' && Number.isFinite(v) ? Math.min(max, Math.max(min, v)) : d);
const strArr = (v, max = 500) => (Array.isArray(v) ? [...new Set(v.filter((s) => typeof s === 'string' && s.length < 80))].slice(0, max) : []);

/** Validate + normalise arbitrary parsed data into a well-formed save. */
export function sanitize(raw) {
  const d = defaultSave();
  if (!isObj(raw)) return d;
  let src = raw;
  let v = num(src.version, 1, 0, 1000) | 0;
  while (v < SAVE_VERSION && MIGRATIONS[v]) {
    try {
      src = MIGRATIONS[v](src);
    } catch {
      return d;
    }
    v = num(src.version, v + 1) | 0;
  }
  d.savedAt = num(src.savedAt, 0, 0);
  d.playTime = num(src.playTime, 0, 0);
  d.money = Math.round(num(src.money, d.money, 0, 1e9) * 100) / 100;
  if (isObj(src.story)) {
    d.story.completed = strArr(src.story.completed, 100);
    d.story.active = typeof src.story.active === 'string' ? src.story.active : null;
    d.story.checkpoint = num(src.story.checkpoint, 0, 0, 100) | 0;
    if (isObj(src.story.records)) {
      for (const [k, r] of Object.entries(src.story.records)) {
        if (!isObj(r) || k.length > 60) continue;
        const rec = {};
        for (const [rk, rv] of Object.entries(r)) if (typeof rv === 'number' && Number.isFinite(rv)) rec[rk] = rv;
        else if (typeof rv === 'string' && rv.length < 40) rec[rk] = rv;
        d.story.records[k] = rec;
      }
    }
  }
  if (isObj(src.discoveries)) for (const k of Object.keys(d.discoveries)) d.discoveries[k] = strArr(src.discoveries[k]);
  d.collectibles = strArr(src.collectibles, 200);
  d.achievements = strArr(src.achievements, 200);
  if (isObj(src.stats)) for (const [k, sv] of Object.entries(src.stats)) if (k.length < 40) d.stats[k] = num(sv, 0, 0, 1e12);
  if (isObj(src.player)) {
    const x = num(src.player.x, NaN), z = num(src.player.z, NaN);
    if (Number.isFinite(x) && Number.isFinite(z) && Math.abs(x) < 5000 && Math.abs(z) < 5000) d.player = { x, z, heading: num(src.player.heading, 0) };
  }
  if (isObj(src.settings)) {
    if (isObj(src.settings.volume)) for (const k of Object.keys(d.settings.volume)) d.settings.volume[k] = num(src.settings.volume[k], d.settings.volume[k], 0, 1);
    if (typeof src.settings.subtitles === 'boolean') d.settings.subtitles = src.settings.subtitles;
  }
  return d;
}

/**
 * createSaveStore({ enabled, key, storage }) — `enabled: false` keeps everything in memory
 * (capture/screenshot mode stays deterministic and never touches the player's real save).
 */
export function createSaveStore({ enabled = true, key = SAVE_KEY, storage = null } = {}) {
  let ls = null;
  if (enabled) {
    try {
      ls = storage || window.localStorage;
      const probe = `${key}-probe`;
      ls.setItem(probe, '1');
      ls.removeItem(probe);
    } catch {
      ls = null; // private mode / disabled storage: run in memory
    }
  }
  const store = {
    key,
    persistent: !!ls,
    data: defaultSave(),
    lastError: null,
    loadedFromDisk: false,
    load() {
      store.loadedFromDisk = false;
      if (!ls) return (store.data = defaultSave());
      let text = null;
      try {
        text = ls.getItem(key);
        if (!text && key === SAVE_KEY) for (const k of LEGACY_SAVE_KEYS) if ((text = ls.getItem(k))) break;
      } catch (e) {
        store.lastError = String(e);
      }
      if (!text) return (store.data = defaultSave());
      try {
        store.data = sanitize(JSON.parse(text));
        store.loadedFromDisk = true;
      } catch (e) {
        store.lastError = `corrupt save: ${e.message}`;
        try {
          ls.setItem(`${key}-corrupt`, text.slice(0, 200000));
        } catch { /* ignore */ }
        store.data = defaultSave();
      }
      return store.data;
    },
    save() {
      store.data.savedAt = Date.now();
      store.data.version = SAVE_VERSION;
      if (!ls) return false;
      try {
        ls.setItem(key, JSON.stringify(store.data));
        return true;
      } catch (e) {
        store.lastError = String(e);
        return false;
      }
    },
    reset() {
      store.data = defaultSave();
      if (ls) {
        try {
          ls.removeItem(key);
        } catch { /* ignore */ }
      }
      return store.data;
    },
  };
  return store;
}
