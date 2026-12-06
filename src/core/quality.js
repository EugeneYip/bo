// Graphics quality tiers. Every system reads ctx.quality.settings to scale its cost.
// Tier is chosen automatically from the GPU/device on first load, can be overridden by
// the settings menu (persisted in localStorage) or by ?quality=low|medium|high|ultra.

export const QUALITY_PRESETS = {
  low: {
    name: 'low',
    pixelRatio: 0.75,
    maxPixelRatio: 1,
    shadows: true,
    shadowMapSize: 1024,
    shadowDistance: 60,
    shadowCascades: 1,
    ao: false,
    bloom: false,
    smaa: false,
    drawDistance: 450,
    fogDensityScale: 1.4,
    pedestrianCount: 30,
    trafficCount: 18,
    treeDensity: 0.5,
    propDensity: 0.5,
    anisotropy: 2,
    reflections: false,
    windowInteriors: false,
    particles: 0.3,
  },
  medium: {
    name: 'medium',
    pixelRatio: 1,
    maxPixelRatio: 1.25,
    shadows: true,
    shadowMapSize: 2048,
    shadowDistance: 110,
    shadowCascades: 2,
    ao: true,
    bloom: true,
    smaa: true,
    drawDistance: 750,
    fogDensityScale: 1.1,
    pedestrianCount: 60,
    trafficCount: 32,
    treeDensity: 0.8,
    propDensity: 0.8,
    anisotropy: 4,
    reflections: true,
    windowInteriors: true,
    particles: 0.6,
  },
  high: {
    name: 'high',
    pixelRatio: 1,
    maxPixelRatio: 1.5,
    shadows: true,
    shadowMapSize: 4096,
    shadowDistance: 160,
    shadowCascades: 3,
    ao: true,
    bloom: true,
    smaa: true,
    drawDistance: 1100,
    fogDensityScale: 1.0,
    pedestrianCount: 100,
    trafficCount: 50,
    treeDensity: 1,
    propDensity: 1,
    anisotropy: 8,
    reflections: true,
    windowInteriors: true,
    particles: 1,
  },
  ultra: {
    name: 'ultra',
    pixelRatio: 1,
    maxPixelRatio: 2,
    shadows: true,
    shadowMapSize: 4096,
    shadowDistance: 260,
    shadowCascades: 4,
    ao: true,
    bloom: true,
    smaa: true,
    drawDistance: 1600,
    fogDensityScale: 0.85,
    pedestrianCount: 150,
    trafficCount: 70,
    treeDensity: 1,
    propDensity: 1,
    anisotropy: 16,
    reflections: true,
    windowInteriors: true,
    particles: 1,
  },
};

const STORAGE_KEY = 'wfb-quality-v1'; // explicit choice from the settings menu (never overridden)
const LEARNED_KEY = 'wfb-quality-learned-v1'; // { tier, gpu } learned by core/perf/adaptive.js
const ORDER = ['low', 'medium', 'high', 'ultra'];

function gpuString(renderer) {
  try {
    const gl = renderer.getContext();
    const ext = gl.getExtension('WEBGL_debug_renderer_info');
    return ext ? String(gl.getParameter(ext.UNMASKED_RENDERER_WEBGL)) : String(gl.getParameter(gl.RENDERER) || '');
  } catch {
    return '';
  }
}

function detectTier(gpu) {
  const isMobile = /Android|iPhone|iPad|iPod|Mobile/i.test(navigator.userAgent) || (navigator.maxTouchPoints > 1 && /Mac/.test(navigator.platform));
  const g = gpu.toLowerCase();
  if (/swiftshader|llvmpipe|software/.test(g)) return 'medium'; // headless capture: still look good
  if (isMobile) return /apple gpu|adreno \(tm\) 7|mali-g7/.test(g) ? 'medium' : 'low';
  let tier = 'medium';
  if (/rtx|radeon rx [5-9]\d{3}|apple m[2-9]|arc a7|gtx 10[6-8]0|gtx 16[6-9]0/.test(g)) tier = 'high';
  else if (/iris\(r\) xe|iris xe|apple m1|radeon rx|radeon pro|gtx|quadro|arc/.test(g)) tier = 'medium';
  // integrated graphics without much headroom: HD/UHD, older Iris, AMD APUs (Vega / "Radeon Graphics"), Mali/Adreno on ChromeOS
  else if (/intel/.test(g) || /radeon\(tm\) graphics|radeon graphics|vega \d|mali|adreno/.test(g)) tier = 'low';
  // few cores / little memory: one tier lower (the CPU streams the city and runs the crowds)
  const cores = navigator.hardwareConcurrency || 8, mem = navigator.deviceMemory || 8;
  if ((cores < 4 || mem < 4) && tier !== 'low') tier = ORDER[ORDER.indexOf(tier) - 1];
  return tier;
}

function readJSON(key) {
  try {
    const v = localStorage.getItem(key);
    return v ? JSON.parse(v) : null;
  } catch {
    return null;
  }
}

export class Quality {
  constructor(renderer) {
    const url = new URLSearchParams(location.search).get('quality');
    let saved = null;
    try {
      saved = localStorage.getItem(STORAGE_KEY);
    } catch {
      /* ignore */
    }
    this.gpu = gpuString(renderer);
    this.detected = detectTier(this.gpu);
    // a tier adaptive.js learned on this very GPU (it could not hold the frame rate last time)
    const learned = readJSON(LEARNED_KEY);
    const learnedOk = learned && learned.gpu === this.gpu && QUALITY_PRESETS[learned.tier] && ORDER.indexOf(learned.tier) < ORDER.indexOf(this.detected);
    /** tier used when the player has not chosen one (shown in the settings panel as "auto-detected") */
    this.auto = learnedOk ? learned.tier : this.detected;
    const urlOk = url && QUALITY_PRESETS[url];
    const savedOk = saved && QUALITY_PRESETS[saved];
    /** true when the tier was picked by the player (or forced by URL): adaptive code never changes it */
    this.explicit = !!(urlOk || savedOk);
    this.source = urlOk ? 'url' : savedOk ? 'user' : learnedOk ? 'learned' : 'detected';
    const tier = (urlOk && url) || (savedOk && saved) || this.auto;
    // one settings object for the whole session, mutated in place on change, so systems that
    // captured `ctx.quality.settings` at creation always read the current tier
    this.settings = { ...QUALITY_PRESETS[tier] };
    this.listeners = new Set();
  }
  get tier() {
    return this.settings.name;
  }
  /**
   * Switch tier. Called by the settings menu (explicit, persisted, never overridden afterwards).
   * set('auto') returns to the automatic tier and lets adaptive quality work again.
   */
  set(tier) {
    if (tier === 'auto') {
      try {
        localStorage.removeItem(STORAGE_KEY);
      } catch {
        /* ignore */
      }
      this.explicit = false;
      this.source = 'detected';
      tier = this.auto;
    } else {
      if (!QUALITY_PRESETS[tier]) return;
      this.explicit = true;
      this.source = 'user';
      try {
        localStorage.setItem(STORAGE_KEY, tier);
      } catch {
        /* ignore */
      }
    }
    this._apply(tier);
  }
  /** adaptive.js: remember a lower tier for this GPU; takes effect on the next load. */
  learn(tier) {
    if (this.explicit || !QUALITY_PRESETS[tier]) return;
    try {
      localStorage.setItem(LEARNED_KEY, JSON.stringify({ tier, gpu: this.gpu, at: Date.now() }));
    } catch {
      /* ignore */
    }
  }
  _apply(tier) {
    if (tier === this.settings.name) return;
    Object.assign(this.settings, QUALITY_PRESETS[tier]);
    for (const fn of this.listeners) fn(this.settings);
  }
  onChange(fn) {
    this.listeners.add(fn);
    return () => this.listeners.delete(fn);
  }
}
