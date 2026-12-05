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

const STORAGE_KEY = 'wfb-quality-v1';

function detectTier(renderer) {
  const isMobile = /Android|iPhone|iPad|iPod|Mobile/i.test(navigator.userAgent) || (navigator.maxTouchPoints > 1 && /Mac/.test(navigator.platform));
  let gpu = '';
  try {
    const gl = renderer.getContext();
    const ext = gl.getExtension('WEBGL_debug_renderer_info');
    gpu = ext ? String(gl.getParameter(ext.UNMASKED_RENDERER_WEBGL)) : '';
  } catch {
    /* ignore */
  }
  const g = gpu.toLowerCase();
  if (/swiftshader|llvmpipe|software/.test(g)) return 'medium'; // headless capture: still look good
  if (isMobile) return /apple gpu|adreno \(tm\) 7|mali-g7/.test(g) ? 'medium' : 'low';
  if (/rtx|radeon rx [5-9]|apple m[2-9]|arc a7/.test(g)) return 'high';
  if (/intel.*(uhd|hd) graphics/.test(g)) return 'low';
  return 'medium';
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
    this.auto = detectTier(renderer);
    const tier = (url && QUALITY_PRESETS[url] && url) || (saved && QUALITY_PRESETS[saved] && saved) || this.auto;
    this.settings = { ...QUALITY_PRESETS[tier] };
    this.listeners = new Set();
  }
  get tier() {
    return this.settings.name;
  }
  set(tier) {
    if (!QUALITY_PRESETS[tier]) return;
    this.settings = { ...QUALITY_PRESETS[tier] };
    try {
      localStorage.setItem(STORAGE_KEY, tier);
    } catch {
      /* ignore */
    }
    for (const fn of this.listeners) fn(this.settings);
  }
  onChange(fn) {
    this.listeners.add(fn);
    return () => this.listeners.delete(fn);
  }
}
