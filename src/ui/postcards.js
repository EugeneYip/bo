// Procedural "postcard" illustrations of Boston neighborhoods (canvas 2D). Used for mission
// cards, the pause screen and the title sheet. Deterministic per key; cached per size.

const cache = new Map();

const MOODS = {
  golden: { sky: ['#24365f', '#b8654f', '#f4c27c'], sun: '#ffe1a0', haze: '#f0b483', far: '#6b5a76', glow: 0.9 },
  dusk: { sky: ['#141f40', '#5e4475', '#e08a66'], sun: '#ffc48a', haze: '#c97a6e', far: '#3e3a5e', glow: 0.7 },
  night: { sky: ['#050a17', '#13244a', '#2f3557'], sun: '#f3ead7', haze: '#2a3456', far: '#1b2547', glow: 0.25 },
  day: { sky: ['#3d78bd', '#8db8e2', '#efe3cb'], sun: '#fff6dc', haze: '#d8d4c4', far: '#8a93a8', glow: 0.5 },
};

const NAVY = '#14223b';
const WIN = '#ffcf7a';

function rng(seed) {
  let s = 0;
  for (const c of String(seed)) s = (s * 31 + c.charCodeAt(0)) | 0;
  return () => {
    s = (s * 1103515245 + 12345) & 0x7fffffff;
    return s / 0x7fffffff;
  };
}

/** Returns a canvas (cached) with the illustration for `kind` (district / scene id). */
export function postcard(kind, w, h, dpr = 1, mood) {
  const m = mood || SCENE_MOOD[kind] || 'golden';
  const key = `${kind}|${m}|${w}|${h}|${dpr}`;
  let c = cache.get(key);
  if (c) return c;
  c = document.createElement('canvas');
  c.width = Math.round(w * dpr);
  c.height = Math.round(h * dpr);
  const g = c.getContext('2d');
  g.scale(dpr, dpr);
  paint(g, kind, w, h, MOODS[m], rng(kind));
  cache.set(key, c);
  return c;
}

const SCENE_MOOD = {
  northend: 'dusk', fenway: 'night', kenmore: 'night', chinatown: 'night', seaport: 'day', cambridge: 'day',
  charlestown: 'golden', beaconhill: 'golden', backbay: 'golden', copley: 'dusk', financial: 'dusk', downtown: 'golden',
  southend: 'golden', govcenter: 'day', westend: 'dusk',
};

function paint(g, kind, w, h, M, R) {
  const H = h * 0.68; // horizon
  // sky
  const sky = g.createLinearGradient(0, 0, 0, H);
  sky.addColorStop(0, M.sky[0]);
  sky.addColorStop(0.62, M.sky[1]);
  sky.addColorStop(1, M.sky[2]);
  g.fillStyle = sky;
  g.fillRect(0, 0, w, h);
  // stars at night
  if (M === MOODS.night) {
    g.fillStyle = 'rgba(243,234,215,0.7)';
    for (let i = 0; i < 40; i++) g.fillRect(R() * w, R() * H * 0.6, 1, 1);
  }
  // sun / moon glow
  const sx = w * (0.62 + R() * 0.2), sy = H * (M === MOODS.day ? 0.3 : 0.78);
  const glow = g.createRadialGradient(sx, sy, 0, sx, sy, w * 0.45);
  glow.addColorStop(0, hexA(M.sun, 0.75 * M.glow));
  glow.addColorStop(0.25, hexA(M.sun, 0.25 * M.glow));
  glow.addColorStop(1, hexA(M.sun, 0));
  g.fillStyle = glow;
  g.fillRect(0, 0, w, h);
  g.beginPath();
  g.arc(sx, sy, h * 0.07, 0, Math.PI * 2);
  g.fillStyle = M.sun;
  g.fill();
  // far skyline
  g.fillStyle = hexA(M.far, 0.75);
  let x = -5;
  while (x < w) {
    const bw = 8 + R() * 20, bh = h * (0.08 + R() * 0.22);
    g.fillRect(x, H - bh, bw, bh + 2);
    x += bw + R() * 3;
  }
  // haze band
  const hz = g.createLinearGradient(0, H - h * 0.18, 0, H);
  hz.addColorStop(0, hexA(M.haze, 0));
  hz.addColorStop(1, hexA(M.haze, 0.55));
  g.fillStyle = hz;
  g.fillRect(0, H - h * 0.18, w, h * 0.18);

  const S = { g, w, h, H, R, M };
  const scene = SCENES[kind] || SCENES.default;
  scene(S);

  // vignette + frame
  const v = g.createRadialGradient(w / 2, h / 2, h * 0.3, w / 2, h / 2, w * 0.75);
  v.addColorStop(0, 'rgba(6,13,24,0)');
  v.addColorStop(1, 'rgba(6,13,24,0.5)');
  g.fillStyle = v;
  g.fillRect(0, 0, w, h);
  g.strokeStyle = 'rgba(243,234,215,0.35)';
  g.lineWidth = 1;
  g.strokeRect(4.5, 4.5, w - 9, h - 9);
}

function hexA(hex, a) {
  const n = parseInt(hex.slice(1), 16);
  return `rgba(${(n >> 16) & 255},${(n >> 8) & 255},${n & 255},${a})`;
}

// --- building blocks ---------------------------------------------------------------
function building(S, x, w, top, opts = {}) {
  const { g, H, R } = S;
  g.fillStyle = opts.color || NAVY;
  g.fillRect(x, top, w, H - top + (opts.below || 0) + 1);
  if (opts.windows !== false) {
    const cw = opts.cell || 5, ch = opts.cellH || 6;
    for (let yy = top + 4; yy < H - 4; yy += ch) {
      for (let xx = x + 2.5; xx < x + w - 3; xx += cw) {
        if (R() < (opts.lit ?? 0.35)) {
          g.fillStyle = hexA(opts.win || WIN, 0.45 + R() * 0.5);
          g.fillRect(xx, yy, cw * 0.5, ch * 0.5);
        }
      }
    }
  }
  if (opts.rim) {
    g.fillStyle = hexA(S.M.sun, 0.35);
    g.fillRect(x + w - 1.5, top, 1.5, H - top);
  }
}
function rowhouses(S, x0, x1, base, var_, opts = {}) {
  const { g, H, R } = S;
  let x = x0;
  while (x < x1) {
    const w = 16 + R() * 10, top = H - (base + R() * var_);
    building(S, x, w, top, { color: opts.color || '#3a1f1c', lit: 0.5, cell: 5.5, cellH: 7, win: opts.win });
    g.fillStyle = opts.trim || '#1d0f0e';
    g.fillRect(x - 1, top - 2, w + 2, 2.5); // cornice
    if (opts.bays) {
      g.beginPath();
      g.arc(x + w / 2, H - 2, w * 0.3, Math.PI, 0);
      g.fillStyle = opts.color || '#3a1f1c';
      g.fill();
    }
    if (R() < 0.6) {
      g.fillStyle = opts.trim || '#1d0f0e';
      g.fillRect(x + w * 0.7, top - 6, 3, 5); // chimney
    }
    x += w;
  }
}
function tower(S, x, w, top, opts = {}) {
  building(S, x, w, top, { color: opts.color || '#1b2c4a', lit: opts.lit ?? 0.25, cell: 4, cellH: 4.5, rim: true, win: opts.win || '#ffe2a6' });
  if (opts.antenna) {
    S.g.fillStyle = opts.color || '#1b2c4a';
    S.g.fillRect(x + w / 2 - 0.6, top - opts.antenna, 1.2, opts.antenna);
  }
}
function spire(S, cx, base, w, hgt, color = NAVY) {
  const g = S.g;
  g.fillStyle = color;
  g.fillRect(cx - w / 2, base - hgt * 0.45, w, hgt * 0.45 + (S.H - base) + 1);
  g.fillRect(cx - w * 0.36, base - hgt * 0.62, w * 0.72, hgt * 0.18);
  g.beginPath();
  g.moveTo(cx - w * 0.3, base - hgt * 0.62);
  g.lineTo(cx, base - hgt);
  g.lineTo(cx + w * 0.3, base - hgt * 0.62);
  g.fill();
}
function trees(S, x0, x1, y, r, color = '#1c3324') {
  const { g, R } = S;
  for (let x = x0; x < x1; x += r * 1.3) {
    g.beginPath();
    g.arc(x, y - R() * r * 0.4, r * (0.8 + R() * 0.4), 0, Math.PI * 2);
    g.fillStyle = color;
    g.fill();
  }
}
function lamps(S, x0, x1, step) {
  const { g, H } = S;
  for (let x = x0; x < x1; x += step) {
    g.fillStyle = '#0b1424';
    g.fillRect(x, H - 2 + S.h * 0.06, 1.4, -S.h * 0.17);
    const gl = g.createRadialGradient(x + 0.7, H - S.h * 0.11, 0, x + 0.7, H - S.h * 0.11, 9);
    gl.addColorStop(0, 'rgba(255,214,140,0.95)');
    gl.addColorStop(1, 'rgba(255,214,140,0)');
    g.fillStyle = gl;
    g.fillRect(x - 9, H - S.h * 0.11 - 9, 19, 18);
  }
}
function water(S, color = '#16294a') {
  const { g, w, h, H, R, M } = S;
  const wg = g.createLinearGradient(0, H, 0, h);
  wg.addColorStop(0, color);
  wg.addColorStop(1, '#070e1c');
  g.fillStyle = wg;
  g.fillRect(0, H, w, h - H);
  // reflections
  for (let i = 0; i < 70; i++) {
    const y = H + 2 + R() * (h - H - 4), x = R() * w, l = 4 + R() * 18;
    g.fillStyle = hexA(R() < 0.5 ? M.sun : WIN, 0.15 + R() * 0.35);
    g.fillRect(x, y, l, 1);
  }
}
function street(S) {
  const { g, w, h, H } = S;
  g.fillStyle = '#5a2a20';
  g.fillRect(0, H, w, h * 0.06); // brick sidewalk
  g.fillStyle = '#9a948a';
  g.fillRect(0, H + h * 0.06, w, 1.5); // granite curb
  const rg = g.createLinearGradient(0, H + h * 0.06, 0, h);
  rg.addColorStop(0, '#2a2b33');
  rg.addColorStop(1, '#0d0f16');
  g.fillStyle = rg;
  g.fillRect(0, H + h * 0.065, w, h);
  g.fillStyle = 'rgba(240,199,102,0.6)';
  for (let x = 0; x < w; x += 24) g.fillRect(x, h - (h - H) * 0.35, 12, 1.5);
}
function dome(S, cx, base, r) {
  const g = S.g;
  g.beginPath();
  g.arc(cx, base, r, Math.PI, 0);
  const dg = g.createLinearGradient(cx - r, 0, cx + r, 0);
  dg.addColorStop(0, '#8a6420');
  dg.addColorStop(0.55, '#f6d27a');
  dg.addColorStop(1, '#b7862e');
  g.fillStyle = dg;
  g.fill();
  g.fillStyle = '#e8c062';
  g.fillRect(cx - r * 0.12, base - r * 1.45, r * 0.24, r * 0.5);
}

// --- scenes ---------------------------------------------------------------------------
const SCENES = {
  beaconhill(S) {
    const { g, w, H } = S;
    rowhouses(S, -4, w * 0.3, S.h * 0.18, S.h * 0.08);
    rowhouses(S, w * 0.7, w + 10, S.h * 0.18, S.h * 0.08);
    const cx = w * 0.5, bw = w * 0.42, top = H - S.h * 0.22;
    building(S, cx - bw / 2, bw, top, { color: '#5b2a20', lit: 0.45, cell: 7, cellH: 8 });
    g.fillStyle = '#e9dcc0';
    for (let i = 0; i < 6; i++) g.fillRect(cx - bw * 0.22 + i * bw * 0.088, top + 4, 2.2, S.h * 0.12);
    g.beginPath();
    g.moveTo(cx - bw * 0.26, top + 2);
    g.lineTo(cx, top - S.h * 0.06);
    g.lineTo(cx + bw * 0.26, top + 2);
    g.fillStyle = '#efe4cc';
    g.fill();
    dome(S, cx, top - S.h * 0.06, S.h * 0.13);
    lamps(S, 8, w, w / 5);
    street(S);
  },
  backbay(S) {
    const { w } = S;
    tower(S, w * 0.66, w * 0.08, S.H - S.h * 0.55, { antenna: S.h * 0.12 });
    tower(S, w * 0.8, w * 0.07, S.H - S.h * 0.6, { color: '#2a4466' });
    rowhouses(S, -4, w + 10, S.h * 0.22, S.h * 0.08, { bays: true, color: '#4a2a22' });
    trees(S, 6, w, S.H + S.h * 0.02, S.h * 0.07, '#2a3a1c');
    lamps(S, 14, w, w / 4);
    street(S);
  },
  southend(S) {
    SCENES.backbay(S);
  },
  northend(S) {
    const { g, w, H } = S;
    rowhouses(S, -4, w + 10, S.h * 0.26, S.h * 0.12, { color: '#43251d' });
    spire(S, w * 0.3, H - S.h * 0.3, w * 0.07, S.h * 0.62, '#1e1a22');
    // string lights
    g.strokeStyle = 'rgba(20,20,30,0.8)';
    g.lineWidth = 0.6;
    for (let k = 0; k < 2; k++) {
      const y0 = H - S.h * (0.14 + k * 0.06);
      g.beginPath();
      g.moveTo(0, y0);
      g.quadraticCurveTo(w / 2, y0 + 10, w, y0);
      g.stroke();
      for (let x = 4; x < w; x += 9) {
        const t = x / w, y = y0 + 4 * (1 - (2 * t - 1) ** 2) * 2.5;
        g.fillStyle = 'rgba(255,214,140,0.95)';
        g.fillRect(x, y, 1.6, 1.6);
      }
    }
    street(S);
  },
  fenway(S) {
    const { g, w, H, h } = S;
    tower(S, w * 0.05, w * 0.1, H - h * 0.32, { lit: 0.4 });
    tower(S, w * 0.82, w * 0.12, H - h * 0.36, { lit: 0.4 });
    g.fillStyle = '#123321';
    g.fillRect(w * 0.12, H - h * 0.2, w * 0.76, h * 0.2 + 2); // the wall
    g.fillStyle = 'rgba(243,234,215,0.85)';
    for (let i = 0; i < 9; i++) g.fillRect(w * 0.2 + i * w * 0.06, H - h * 0.15, w * 0.035, h * 0.05); // scoreboard slots
    for (const lx of [0.2, 0.5, 0.8]) {
      g.fillStyle = '#0b1424';
      g.fillRect(w * lx - 1, H - h * 0.55, 2, h * 0.36);
      g.fillStyle = '#f7f1dc';
      g.fillRect(w * lx - 9, H - h * 0.6, 18, 7);
      const gl = g.createRadialGradient(w * lx, H - h * 0.57, 0, w * lx, H - h * 0.57, 40);
      gl.addColorStop(0, 'rgba(255,248,220,0.6)');
      gl.addColorStop(1, 'rgba(255,248,220,0)');
      g.fillStyle = gl;
      g.fillRect(w * lx - 40, H - h * 0.57 - 40, 80, 80);
    }
    street(S);
  },
  kenmore(S) {
    SCENES.fenway(S);
  },
  chinatown(S) {
    const { g, w, H, h } = S;
    rowhouses(S, -4, w + 10, h * 0.28, h * 0.1, { color: '#3a2420' });
    const cx = w / 2, gw = w * 0.5, top = H - h * 0.34;
    g.fillStyle = '#7a1d17';
    g.fillRect(cx - gw * 0.38, top + 6, 5, H - top);
    g.fillRect(cx + gw * 0.38 - 5, top + 6, 5, H - top);
    for (const [yy, ww] of [[top, gw], [top + 12, gw * 0.85]]) {
      g.beginPath();
      g.moveTo(cx - ww / 2 - 6, yy + 4);
      g.quadraticCurveTo(cx, yy - 6, cx + ww / 2 + 6, yy + 4);
      g.lineTo(cx + ww / 2, yy + 8);
      g.lineTo(cx - ww / 2, yy + 8);
      g.fillStyle = '#2a5a3a';
      g.fill();
    }
    g.fillStyle = '#d9a845';
    g.fillRect(cx - 9, top + 9, 18, 4);
    for (let x = 10; x < w; x += 22) {
      g.beginPath();
      g.arc(x, H - h * 0.18, 3.2, 0, Math.PI * 2);
      g.fillStyle = '#e0452f';
      g.fill();
    }
    street(S);
  },
  seaport(S) {
    const { w, H, h } = S;
    tower(S, w * 0.08, w * 0.14, H - h * 0.42, { color: '#2c4a6c', lit: 0.2 });
    tower(S, w * 0.26, w * 0.1, H - h * 0.3, { color: '#365a80', lit: 0.2 });
    tower(S, w * 0.6, w * 0.16, H - h * 0.48, { color: '#2a4466', lit: 0.2 });
    tower(S, w * 0.8, w * 0.12, H - h * 0.36, { color: '#33557a', lit: 0.2 });
    water(S, '#1f4266');
  },
  financial(S) {
    const { g, w, H, h } = S;
    tower(S, w * 0.05, w * 0.13, H - h * 0.5, {});
    tower(S, w * 0.2, w * 0.1, H - h * 0.36, { color: '#24385a' });
    tower(S, w * 0.62, w * 0.14, H - h * 0.58, { color: '#1f3354' });
    tower(S, w * 0.8, w * 0.12, H - h * 0.44, {});
    // Custom House tower
    const cx = w * 0.45;
    building(S, cx - w * 0.04, w * 0.08, H - h * 0.46, { color: '#5e5446', lit: 0.3, cell: 4, cellH: 5 });
    g.beginPath();
    g.moveTo(cx - w * 0.045, H - h * 0.46);
    g.lineTo(cx, H - h * 0.6);
    g.lineTo(cx + w * 0.045, H - h * 0.46);
    g.fillStyle = '#3c6e62';
    g.fill();
    g.beginPath();
    g.arc(cx, H - h * 0.42, 3.5, 0, Math.PI * 2);
    g.fillStyle = '#f6e7b8';
    g.fill();
    street(S);
  },
  downtown(S) {
    const { g, w, H, h } = S;
    tower(S, w * 0.02, w * 0.16, H - h * 0.46, {});
    tower(S, w * 0.72, w * 0.18, H - h * 0.52, { color: '#203556' });
    building(S, w * 0.36, w * 0.24, H - h * 0.2, { color: '#6a2f22', lit: 0.5, cell: 6, cellH: 7 });
    spire(S, w * 0.48, H - h * 0.2, w * 0.06, h * 0.36, '#3a2a22');
    g.fillStyle = '#d9a845';
    g.fillRect(w * 0.37, H - h * 0.22, 5, 4); // lion & unicorn hint
    g.fillRect(w * 0.59 - 5, H - h * 0.22, 5, 4);
    lamps(S, 10, w, w / 5);
    street(S);
  },
  govcenter(S) {
    const { g, w, H, h } = S;
    const cx = w / 2;
    // brutalist city hall: stepped, wider at top
    for (const [y, ww, hh] of [[H - h * 0.3, w * 0.62, h * 0.07], [H - h * 0.23, w * 0.54, h * 0.06], [H - h * 0.17, w * 0.46, h * 0.17]]) {
      g.fillStyle = '#5c584f';
      g.fillRect(cx - ww / 2, y, ww, hh + 1);
      g.fillStyle = 'rgba(10,15,25,0.55)';
      for (let x = cx - ww / 2 + 3; x < cx + ww / 2 - 3; x += 6) g.fillRect(x, y + 2, 3, hh - 3);
    }
    tower(S, w * 0.04, w * 0.12, H - h * 0.4, {});
    tower(S, w * 0.84, w * 0.12, H - h * 0.46, {});
    street(S);
  },
  westend(S) {
    SCENES.govcenter(S);
  },
  copley(S) {
    const { g, w, H, h } = S;
    // glass slab
    const sg = g.createLinearGradient(w * 0.6, 0, w * 0.8, 0);
    sg.addColorStop(0, '#5f83ad');
    sg.addColorStop(1, '#22406a');
    g.fillStyle = sg;
    g.beginPath();
    g.moveTo(w * 0.6, H);
    g.lineTo(w * 0.62, H - h * 0.62);
    g.lineTo(w * 0.8, H - h * 0.6);
    g.lineTo(w * 0.79, H);
    g.fill();
    // romanesque church tower
    const cx = w * 0.32;
    building(S, cx - w * 0.2, w * 0.4, H - h * 0.18, { color: '#5a3324', lit: 0.3, cell: 7, cellH: 8 });
    building(S, cx - w * 0.07, w * 0.14, H - h * 0.36, { color: '#5a3324', lit: 0.2, cell: 6, cellH: 7 });
    g.beginPath();
    g.moveTo(cx - w * 0.08, H - h * 0.36);
    g.lineTo(cx, H - h * 0.46);
    g.lineTo(cx + w * 0.08, H - h * 0.36);
    g.fillStyle = '#2f1c16';
    g.fill();
    trees(S, 6, w, H + 2, h * 0.06, '#26361c');
    street(S);
  },
  charlestown(S) {
    const { g, w, H, h } = S;
    // bridge
    const deck = H - h * 0.08;
    g.fillStyle = '#0f1a2e';
    g.fillRect(0, deck, w, 3);
    g.strokeStyle = 'rgba(243,234,215,0.65)';
    g.lineWidth = 0.6;
    for (const tx of [w * 0.32, w * 0.68]) {
      const top = H - h * 0.55;
      g.fillStyle = '#e9e3d4';
      g.beginPath();
      g.moveTo(tx - 9, H + 4);
      g.lineTo(tx - 1.5, H - h * 0.32);
      g.lineTo(tx - 1, top);
      g.lineTo(tx, top - 6);
      g.lineTo(tx + 1, top);
      g.lineTo(tx + 1.5, H - h * 0.32);
      g.lineTo(tx + 9, H + 4);
      g.lineTo(tx + 6, H + 4);
      g.lineTo(tx, H - h * 0.26);
      g.lineTo(tx - 6, H + 4);
      g.fill();
      g.beginPath();
      for (let k = 1; k <= 8; k++) {
        const yy = top + 4 + k * 3;
        g.moveTo(tx, yy);
        g.lineTo(tx - 10 - k * 7, deck);
        g.moveTo(tx, yy);
        g.lineTo(tx + 10 + k * 7, deck);
      }
      g.stroke();
    }
    // obelisk far right
    g.fillStyle = '#c9c0ae';
    g.beginPath();
    g.moveTo(w * 0.9 - 4, H);
    g.lineTo(w * 0.9 - 2.5, H - h * 0.4);
    g.lineTo(w * 0.9, H - h * 0.44);
    g.lineTo(w * 0.9 + 2.5, H - h * 0.4);
    g.lineTo(w * 0.9 + 4, H);
    g.fill();
    water(S);
  },
  cambridge(S) {
    const { g, w, H, h } = S;
    const cx = w * 0.5;
    building(S, cx - w * 0.3, w * 0.6, H - h * 0.16, { color: '#8c8574', lit: 0.25, cell: 7, cellH: 8, win: '#fff0c8' });
    g.fillStyle = '#e6dfcf';
    for (let i = 0; i < 8; i++) g.fillRect(cx - w * 0.12 + i * w * 0.034, H - h * 0.24, 2.4, h * 0.1);
    g.fillRect(cx - w * 0.14, H - h * 0.26, w * 0.28, 3);
    g.beginPath();
    g.arc(cx, H - h * 0.26, h * 0.1, Math.PI, 0);
    g.fillStyle = '#d6cfbe';
    g.fill();
    water(S, '#24507a');
  },
  default(S) {
    const { w, H, h } = S;
    for (let i = 0; i < 7; i++) tower(S, w * (0.02 + i * 0.14), w * 0.1, H - h * (0.25 + S.R() * 0.3), {});
    water(S);
  },
};

const PARK_SCENE = { common: 'beaconhill', publicgarden: 'beaconhill', frogpond: 'beaconhill', lagoon: 'beaconhill', esplanade: 'backbay', copleysq: 'copley', greenway: 'financial', cityhallplaza: 'govcenter', reveremall: 'northend', christiansci: 'backbay', bunkerhill: 'charlestown', fortpoint: 'seaport' };

/** Picks the illustration key for an area (park or district id) with a district fallback. */
export function sceneFor(areaId, districtId) {
  if (areaId && SCENES[areaId]) return areaId;
  if (areaId && PARK_SCENE[areaId]) return PARK_SCENE[areaId];
  if (districtId && SCENES[districtId]) return districtId;
  return 'default';
}
