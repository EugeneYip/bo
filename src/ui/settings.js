// Persisted player settings (localStorage) and their application to the engine / input / audio.
// Graphics tier itself is persisted by core/quality.js; everything else lives here.

const KEY = 'wfb-ui-settings-v1';

export const DEFAULTS = {
  renderScale: 1,
  masterVolume: 0.8,
  musicVolume: 0.6,
  sfxVolume: 0.8,
  ambienceVolume: 0.7,
  sensitivity: 1,
  invertY: false,
  subtitles: true,
  subtitleSize: 'medium', // small | medium | large
  minimapRotate: true,
  units: 'imperial', // imperial | metric
  cameraShake: true,
};

export function createSettings(ctx) {
  let saved = {};
  try {
    saved = JSON.parse(localStorage.getItem(KEY) || '{}') || {};
  } catch {
    saved = {};
  }
  const values = { ...DEFAULTS, ...saved };
  const listeners = new Set();

  const s = {
    values,
    get(k) {
      return values[k];
    },
    set(k, v) {
      if (values[k] === v) return;
      values[k] = v;
      try {
        localStorage.setItem(KEY, JSON.stringify(values));
      } catch {
        /* storage unavailable (private mode) */
      }
      apply(k);
      for (const fn of listeners) fn(k, v);
    },
    onChange(fn) {
      listeners.add(fn);
      return () => listeners.delete(fn);
    },
    applyAll() {
      for (const k of Object.keys(values)) apply(k);
    },
    applyPixelRatio,
  };

  function applyPixelRatio() {
    const q = ctx.quality?.settings;
    if (!q || !ctx.engine?.setPixelRatio) return;
    const r = Math.min(devicePixelRatio * q.pixelRatio * values.renderScale, q.maxPixelRatio);
    if (Math.abs((ctx.engine.pixelRatio || 0) - r) > 1e-3) ctx.engine.setPixelRatio(r);
  }

  function apply(k) {
    const v = values[k];
    switch (k) {
      case 'renderScale':
        applyPixelRatio();
        break;
      case 'sensitivity':
        if (ctx.input) ctx.input.sensitivity = v;
        break;
      case 'invertY':
        if (ctx.input) ctx.input.invertY = !!v;
        break;
      case 'masterVolume':
      case 'musicVolume':
      case 'sfxVolume':
      case 'ambienceVolume':
        ctx.audio?.setVolume?.(k.replace('Volume', ''), v);
        break;
    }
  }

  ctx.quality?.onChange?.(() => applyPixelRatio());
  return s;
}
