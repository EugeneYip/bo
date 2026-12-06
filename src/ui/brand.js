// Wicked Fast: Boston — brand identity: palette, logo lockup, skyline art and line icons.
// Everything is vector (HTML/CSS/SVG) so it stays crisp at every resolution.

export const COLORS = {
  navy950: '#060d18',
  navy900: '#0a1424',
  navy800: '#0f1d33',
  navy700: '#16294a',
  navy600: '#1f3a63',
  brick: '#b5382a',
  brickHi: '#d2493a',
  brickLo: '#7c2219',
  cream: '#f3ead7',
  creamDim: '#cfc5b0',
  gold: '#d9a845',
  goldHi: '#f0c766',
  green: '#6f9a5a',
};

// --- Logo ---------------------------------------------------------------------
// "WICKED" over a heavy italic "FAST" with gold speed streaks, then the BOSTON lockup:
// hairline rules either side of letterspaced gold caps and a small gilded dome emblem.
export const DOME_SVG = `<svg viewBox="0 0 40 34" aria-hidden="true"><path fill="currentColor" d="M19 0h2v4.2c.9.3 1.6 1.1 1.6 2.1V8h-5.2V6.3c0-1 .7-1.8 1.6-2.1zM12.6 9.2h14.8v1.6H12.6zM8 22c0-7.1 5.4-11 12-11s12 3.9 12 11zM5.5 23.4h29V26h-29zM3 27.2h34V30H3zM0 31.2h40V34H0z"/><path fill="#0a1424" opacity=".35" d="M14 21.8c.4-4.6 2.6-8 6-9.4-2 2.2-3 5.4-3.2 9.4z"/></svg>`;

export function logoHTML(size = '') {
  return `<div class="wf-logo ${size}" aria-label="Wicked Fast: Boston">
    <div class="wf-logo-wicked">WICKED</div>
    <div class="wf-logo-fast"><span class="wf-logo-streaks"><i></i><i></i><i></i></span><span class="wf-logo-fasttext">FAST</span></div>
    <div class="wf-logo-lock"><i class="rule"></i><span class="dome">${DOME_SVG}</span><b>BOSTON</b><i class="rule"></i></div>
  </div>`;
}

// --- Skyline line art ---------------------------------------------------------
// A stylised Boston skyline (west → east): Back Bay rowhouses, the Pru, 200 Clarendon,
// the Public Garden, Beacon Hill and the gold State House dome, Custom House tower,
// Financial District, the Zakim's inverted-Y towers and the Bunker Hill obelisk.
export function skylineSVG(cls = '') {
  const W = 1600, G = 220;
  // [x, width, height]
  const rects = [
    [0, 26, 44], [24, 22, 52], [44, 30, 40], [72, 24, 58], [94, 28, 48], [120, 40, 72], [158, 14, 60],
    [172, 44, 168], [192, 4, 210], // Prudential + antenna
    [214, 40, 96], [252, 18, 70], [270, 34, 186], [286, 3, 196], // 200 Clarendon
    [306, 22, 54], [326, 20, 50], [344, 24, 58], [366, 20, 46], [384, 26, 54], [408, 18, 44],
    [530, 22, 56], [550, 20, 64], [568, 24, 70], [590, 14, 66],
    [604, 54, 62], [612, 38, 74], // State House base
    [668, 36, 112], [702, 28, 96], [728, 34, 128], [760, 24, 104],
    [786, 26, 150], // Custom House shaft
    [814, 40, 132], [852, 30, 172], [880, 44, 150], [922, 26, 186], [946, 38, 160], [982, 30, 122], [1010, 40, 140], [1048, 26, 96],
    [1074, 30, 70], [1102, 40, 60],
    [1410, 30, 44], [1438, 24, 52], [1500, 26, 48], [1524, 30, 40], [1552, 48, 46],
  ];
  const env = new Float32Array(W + 1);
  for (const [x, w, h] of rects) for (let i = Math.max(0, x); i <= Math.min(W, x + w); i++) env[i] = Math.max(env[i], h);
  // Public Garden tree canopy bumps
  for (let i = 430; i < 528; i++) {
    const t = (i - 430) / 98;
    env[i] = Math.max(env[i], 30 + 9 * Math.abs(Math.sin(t * Math.PI * 4.5)) + 6 * Math.sin(t * Math.PI));
  }
  let d = `M0 ${G}`;
  let prev = -1;
  for (let i = 0; i <= W; i++) {
    const y = Math.round(G - env[i]);
    if (y !== prev) {
      d += ` L${i} ${prev < 0 ? y : prev} L${i} ${y}`;
      prev = y;
    }
  }
  d += ` L${W} ${G} Z`;
  // details
  const custom = `M786 ${G - 150} L799 ${G - 176} L812 ${G - 150} Z M798 ${G - 176} h2 v-16 h-2 Z`;
  const dome = `M612 ${G - 74} a19 18 0 0 1 38 0 Z M629 ${G - 92} h4 v-12 h-4 Z`;
  const obelisk = `M1478 ${G - 44} L1482 ${G - 128} L1486 ${G - 136} L1490 ${G - 128} L1494 ${G - 44} Z`;
  // Zakim: deck + two inverted-Y towers + cable fans
  const deckY = G - 52;
  let zakim = `M1080 ${deckY} L1400 ${deckY} L1400 ${deckY + 5} L1080 ${deckY + 5} Z`;
  const cables = [];
  for (const tx of [1180, 1318]) {
    const top = G - 182;
    zakim += ` M${tx - 16} ${G} L${tx - 3} ${G - 112} L${tx - 2} ${top} L${tx} ${top - 10} L${tx + 2} ${top} L${tx + 3} ${G - 112} L${tx + 16} ${G} L${tx + 11} ${G} L${tx} ${G - 100} L${tx - 11} ${G} Z`;
    for (let k = 1; k <= 7; k++) {
      const yy = top + 8 + k * 6;
      cables.push(`M${tx} ${yy} L${tx - 18 - k * 13} ${deckY}`, `M${tx} ${yy} L${tx + 18 + k * 13} ${deckY}`);
    }
  }
  return `<svg class="wf-skyline ${cls}" viewBox="0 0 ${W} ${G}" preserveAspectRatio="xMidYMax slice" aria-hidden="true">
    <path class="sk-fill" d="${d} ${custom} ${obelisk}"/>
    <path class="sk-fill" d="${zakim}"/>
    <path class="sk-cable" d="${cables.join(' ')}"/>
    <path class="sk-line" d="${d}"/>
    <path class="sk-dome" d="${dome}"/>
  </svg>`;
}

// --- Line icons (24×24, currentColor) ------------------------------------------
const I = (body, extra = '') => `<svg viewBox="0 0 24 24" class="wf-ico" aria-hidden="true" ${extra}>${body}</svg>`;
export const ICONS = {
  phone: I('<path fill="currentColor" d="M6.6 2.8l3 .6 1.3 4.4-2.1 1.6a12.4 12.4 0 0 0 5.8 5.8l1.6-2.1 4.4 1.3.6 3c.1.7-.4 1.4-1.1 1.6-1 .3-2 .4-3 .3C9.9 18.6 5.4 14.1 4.7 7.9c-.1-1 0-2 .3-3 .2-.7.9-1.2 1.6-1.1z"/>'),
  home: I('<path fill="currentColor" d="M12 3.2l9 7.6-1.3 1.5-1.2-1V20h-5.3v-5.6h-2.4V20H5.5v-8.7l-1.2 1-1.3-1.5z"/>'),
  lock: I('<path fill="currentColor" d="M7.5 10V7.6a4.5 4.5 0 0 1 9 0V10h1.3c.6 0 1 .4 1 1v8.5c0 .6-.4 1-1 1H6.2c-.6 0-1-.4-1-1V11c0-.6.4-1 1-1zm2.2 0h4.6V7.6a2.3 2.3 0 0 0-4.6 0z"/>'),
  sun: I('<circle cx="12" cy="12" r="4.2" fill="currentColor"/><g stroke="currentColor" stroke-width="1.8" stroke-linecap="round"><path d="M12 2.5v2.6M12 18.9v2.6M2.5 12h2.6M18.9 12h2.6M5.3 5.3l1.8 1.8M16.9 16.9l1.8 1.8M5.3 18.7l1.8-1.8M16.9 7.1l1.8-1.8"/></g>'),
  moon: I('<path fill="currentColor" d="M15.8 3.2a8.6 8.6 0 1 0 5 13.9A7.4 7.4 0 0 1 15.8 3.2z"/>'),
  cloud: I('<path fill="currentColor" d="M7 19a4.6 4.6 0 0 1-.6-9.2A6 6 0 0 1 18 8.6 4.3 4.3 0 0 1 17.6 19z"/>'),
  rain: I('<path fill="currentColor" d="M7 15a4.4 4.4 0 0 1-.6-8.8A5.8 5.8 0 0 1 17.6 5 4.1 4.1 0 0 1 17.3 15z"/><g stroke="currentColor" stroke-width="1.8" stroke-linecap="round"><path d="M8 17.5l-1 3M12.5 17.5l-1 3M17 17.5l-1 3"/></g>'),
  snow: I('<path fill="currentColor" d="M7 14a4.4 4.4 0 0 1-.6-8.8A5.8 5.8 0 0 1 17.6 4 4.1 4.1 0 0 1 17.3 14z"/><g fill="currentColor"><circle cx="8" cy="18" r="1.3"/><circle cx="12.5" cy="20" r="1.3"/><circle cx="17" cy="18" r="1.3"/></g>'),
  fog: I('<g stroke="currentColor" stroke-width="2" stroke-linecap="round"><path d="M4 8h16M2.5 12h14M6 16h15M4 20h11"/></g>'),
  heart: I('<path fill="currentColor" d="M12 20.5s-7.8-4.6-7.8-10.3A4.4 4.4 0 0 1 12 7.6a4.4 4.4 0 0 1 7.8 2.6c0 5.7-7.8 10.3-7.8 10.3z"/>'),
  bolt: I('<path fill="currentColor" d="M13.2 2.5L5.5 13.4h5.3l-1 8.1 7.7-10.9h-5.3z"/>'),
  pin: I('<path fill="currentColor" d="M12 2.5a7 7 0 0 0-7 7c0 5.3 7 12 7 12s7-6.7 7-12a7 7 0 0 0-7-7zm0 9.6a2.6 2.6 0 1 1 0-5.2 2.6 2.6 0 0 1 0 5.2z"/>'),
  flag: I('<path fill="currentColor" d="M5 21.5V3h1.8v1.2c2.4-1 4.4-.3 6.3.4 1.8.7 3.4 1.3 5.4.3v9c-2.3 1.1-4.3.4-6.2-.3-1.8-.6-3.5-1.2-5.5-.4v8.3z"/>'),
  close: I('<g stroke="currentColor" stroke-width="2.2" stroke-linecap="round"><path d="M6 6l12 12M18 6L6 18"/></g>'),
  plus: I('<g stroke="currentColor" stroke-width="2.2" stroke-linecap="round"><path d="M12 5v14M5 12h14"/></g>'),
  minus: I('<g stroke="currentColor" stroke-width="2.2" stroke-linecap="round"><path d="M5 12h14"/></g>'),
  target: I('<g fill="none" stroke="currentColor" stroke-width="1.9"><circle cx="12" cy="12" r="7"/><path d="M12 2v4M12 18v4M2 12h4M18 12h4" stroke-linecap="round"/></g><circle cx="12" cy="12" r="2.2" fill="currentColor"/>'),
  play: I('<path fill="currentColor" d="M7 4.5v15l12-7.5z"/>'),
  map: I('<path fill="currentColor" d="M9 4.2L3 6.4v13.4l6-2.2 6 2.2 6-2.2V4.2l-6 2.2zM10 6.2l4 1.5v10.1l-4-1.5z"/>'),
  gear: I('<path fill="currentColor" d="M13.6 2.5l.5 2.4a7.6 7.6 0 0 1 1.9 1.1l2.3-.8 1.6 2.8-1.8 1.6a7.7 7.7 0 0 1 0 2.2l1.8 1.6-1.6 2.8-2.3-.8a7.6 7.6 0 0 1-1.9 1.1l-.5 2.4h-3.2l-.5-2.4A7.6 7.6 0 0 1 8 17.4l-2.3.8-1.6-2.8 1.8-1.6a7.7 7.7 0 0 1 0-2.2L4.1 10l1.6-2.8 2.3.8a7.6 7.6 0 0 1 1.9-1.1l.5-2.4zM12 9a3 3 0 1 0 0 6 3 3 0 0 0 0-6z"/>'),
  pad: I('<path fill="currentColor" d="M7.2 7h9.6a4.7 4.7 0 0 1 4.6 3.8l.9 5.1a2.7 2.7 0 0 1-4.6 2.4L15.4 16H8.6l-2.3 2.3a2.7 2.7 0 0 1-4.6-2.4l.9-5.1A4.7 4.7 0 0 1 7.2 7zM7 9.6v1.6H5.4v1.6H7v1.6h1.6v-1.6h1.6v-1.6H8.6V9.6zm9.6.4a1 1 0 1 0 0 2 1 1 0 0 0 0-2zm-2 2a1 1 0 1 0 0 2 1 1 0 0 0 0-2z"/>'),
  info: I('<circle cx="12" cy="12" r="9.5" fill="none" stroke="currentColor" stroke-width="1.8"/><path fill="currentColor" d="M11 10.5h2V17h-2zM12 6.6a1.3 1.3 0 1 1 0 2.6 1.3 1.3 0 0 1 0-2.6z"/>'),
  car: I('<path fill="currentColor" d="M5.6 6.6A2.4 2.4 0 0 1 7.9 5h8.2a2.4 2.4 0 0 1 2.3 1.6L20 11a2 2 0 0 1 1.5 1.9v4.6h-2v1.8a1.2 1.2 0 0 1-2.4 0v-1.8H6.9v1.8a1.2 1.2 0 0 1-2.4 0v-1.8h-2v-4.6A2 2 0 0 1 4 11zm1.6 4.2h9.6l-1-3.2a1 1 0 0 0-1-.7H9.2a1 1 0 0 0-1 .7zM6.3 13.3a1.3 1.3 0 1 0 0 2.6 1.3 1.3 0 0 0 0-2.6zm11.4 0a1.3 1.3 0 1 0 0 2.6 1.3 1.3 0 0 0 0-2.6z"/>'),
  horn: I('<path fill="currentColor" d="M3 9.5h3.5L14 4.5v15l-7.5-5H3z"/><g fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"><path d="M17 8.5a5 5 0 0 1 0 7M19.5 6a8.6 8.6 0 0 1 0 12"/></g>'),
  jump: I('<path fill="currentColor" d="M12 3.5l7 7.5h-4.4v7.5H9.4V11H5z"/>'),
  run: I('<circle cx="15" cy="4.6" r="2.1" fill="currentColor"/><path fill="none" stroke="currentColor" stroke-width="2.1" stroke-linecap="round" stroke-linejoin="round" d="M6 11.5l3.5-3.2 4 .8 2.4 3.4 3 .6M12.5 9.5l-2.2 5 3.4 2.6-1.2 4.4M10.2 14.6l-2.6 2.4-3.6-.4"/>'),
  pause: I('<path fill="currentColor" d="M6.5 4.5h4v15h-4zM13.5 4.5h4v15h-4z"/>'),
  coffee: I('<path fill="currentColor" d="M4 8h12v6.5A4.5 4.5 0 0 1 11.5 19h-3A4.5 4.5 0 0 1 4 14.5zM16 9.5h1.5a2.5 2.5 0 0 1 0 5H16v-1.8h1.5a.7.7 0 0 0 0-1.4H16zM7 3.5c1 1 1 2 0 3M10 3.5c1 1 1 2 0 3M13 3.5c1 1 1 2 0 3" stroke="currentColor" stroke-width="0"/>'),
  trophy: I('<path fill="currentColor" d="M7 3.5h10v2h3.5v2.2a4.5 4.5 0 0 1-4.2 4.5A5 5 0 0 1 13 15v2.5h3v3H8v-3h3V15a5 5 0 0 1-3.3-2.8 4.5 4.5 0 0 1-4.2-4.5V5.5H7zm-1.7 4v.2a2.5 2.5 0 0 0 1.8 2.4 9 9 0 0 1-.1-1.2V7.5zm13.4 0H17v1.4a9 9 0 0 1-.1 1.2 2.5 2.5 0 0 0 1.8-2.4z"/>'),
  cash: I('<path fill="currentColor" d="M2.5 6.5h19v11h-19zm2 2v7h15v-7zM12 9.3a2.7 2.7 0 1 1 0 5.4 2.7 2.7 0 0 1 0-5.4z"/>'),
};

export function weatherIcon(kind, night) {
  if (kind === 'rain') return ICONS.rain;
  if (kind === 'snow') return ICONS.snow;
  if (kind === 'fog') return ICONS.fog;
  if (kind === 'cloudy') return ICONS.cloud;
  return night ? ICONS.moon : ICONS.sun;
}

/** Keycap HTML for a key label. */
export function key(label, cls = '') {
  return `<kbd class="wf-key ${cls}">${label}</kbd>`;
}
