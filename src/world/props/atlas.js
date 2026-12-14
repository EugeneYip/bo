import * as THREE from 'three';
import barlow600 from '@fontsource/barlow-condensed/files/barlow-condensed-latin-600-normal.woff2?url';
import barlow700 from '@fontsource/barlow-condensed/files/barlow-condensed-latin-700-normal.woff2?url';

// Procedural signage atlas (one 2048² canvas texture). Everything is drawn here once at load:
// street-name blades for every street in ROADS, station name panels, regulatory signs, newspaper
// box headers, shelter posters... Consumers ask for a UV rect by key: atlas.rect('stop') ->
// [u0, v0, du, dv] for flipY'd canvas textures.

const SIZE = 2048;
const MAX_SIDE = 8192; // WebGL2 guarantees at least 2048; every desktop and mobile GPU we target has 8192+
const PAD = 6;
export const LINE_COLORS = { red: '#da291c', green: '#00843d', orange: '#ed8b00', blue: '#003da5', silver: '#7c878e' };
const FONT = '"WFB Barlow", "Barlow Condensed", "Arial Narrow", "Liberation Sans Narrow", "DejaVu Sans Condensed", sans-serif';

let fontPromise = null;
function loadFonts() {
  if (fontPromise) return fontPromise;
  fontPromise = (async () => {
    try {
      const faces = [new FontFace('WFB Barlow', `url(${barlow600})`, { weight: '600' }), new FontFace('WFB Barlow', `url(${barlow700})`, { weight: '700' })];
      await Promise.all(faces.map((f) => f.load()));
      for (const f of faces) document.fonts.add(f);
    } catch {
      /* fall back to system condensed fonts */
    }
  })();
  return fontPromise;
}

/** "Commonwealth Avenue Cambridge" -> { name: 'COMMONWEALTH', suffix: 'AVE' } */
export function streetLabel(full) {
  const words = full.replace(/\./g, '').split(/\s+/);
  const SUF = { Street: 'ST', Avenue: 'AVE', Boulevard: 'BLVD', Drive: 'DR', Road: 'RD', Place: 'PL', Square: 'SQ', Way: 'WAY', Lane: 'LN', Court: 'CT', Bridge: 'BR' };
  let k = words.findIndex((w, i) => i > 0 && SUF[w]);
  if (k < 0) return { name: full.toUpperCase(), suffix: '' };
  return { name: words.slice(0, k).join(' ').toUpperCase(), suffix: SUF[words[k]] };
}

export function streetKey(full) {
  const l = streetLabel(full);
  return `street:${l.name} ${l.suffix}`.trim();
}

/** Shelf layout of all requested rects, tallest first. Returns key -> {x, y, w, h} and total height. */
function layoutRects(reqs, W) {
  const sorted = [...reqs].sort((a, b) => b.h - a.h || b.w - a.w);
  const out = new Map();
  let x = 0, y = 0, rowH = 0;
  for (const r of sorted) {
    const w = r.w + PAD * 2, h = r.h + PAD * 2;
    if (x + w > W) {
      x = 0;
      y += rowH;
      rowH = 0;
    }
    out.set(r.key, { x: x + PAD, y: y + PAD, w: r.w, h: r.h });
    x += w;
    rowH = Math.max(rowH, h);
  }
  return { rects: out, height: y + rowH };
}

function fitFont(g, text, maxW, size, weight = 700) {
  let s = size;
  g.font = `${weight} ${s}px ${FONT}`;
  while (g.measureText(text).width > maxW && s > 8) {
    s -= 1;
    g.font = `${weight} ${s}px ${FONT}`;
  }
  return s;
}

function roundRect(g, x, y, w, h, r) {
  g.beginPath();
  g.moveTo(x + r, y);
  g.arcTo(x + w, y, x + w, y + h, r);
  g.arcTo(x + w, y + h, x, y + h, r);
  g.arcTo(x, y + h, x, y, r);
  g.arcTo(x, y, x + w, y, r);
  g.closePath();
}

function noiseFill(g, x, y, w, h, base, amp, seed = 1) {
  g.fillStyle = base;
  g.fillRect(x, y, w, h);
  let s = seed * 9301 + 49297;
  const rnd = () => ((s = (s * 9301 + 49297) % 233280) / 233280);
  g.globalAlpha = amp;
  for (let i = 0; i < (w * h) / 60; i++) {
    const v = rnd();
    g.fillStyle = v > 0.5 ? '#fff' : '#000';
    g.fillRect(x + rnd() * w, y + rnd() * h, 1 + rnd() * 2, 1);
  }
  g.globalAlpha = 1;
}

function drawBus(g, cx, cy, s, color = '#111') {
  g.fillStyle = color;
  roundRect(g, cx - s * 0.5, cy - s * 0.38, s, s * 0.62, s * 0.08);
  g.fill();
  g.fillStyle = '#fff';
  g.fillRect(cx - s * 0.42, cy - s * 0.3, s * 0.38, s * 0.22);
  g.fillRect(cx + s * 0.04, cy - s * 0.3, s * 0.38, s * 0.22);
  g.fillStyle = color;
  g.beginPath();
  g.arc(cx - s * 0.28, cy + s * 0.26, s * 0.1, 0, Math.PI * 2);
  g.arc(cx + s * 0.28, cy + s * 0.26, s * 0.1, 0, Math.PI * 2);
  g.fill();
}

function drawRoundel(g, cx, cy, r) {
  g.fillStyle = '#ffffff';
  g.beginPath();
  g.arc(cx, cy, r, 0, Math.PI * 2);
  g.fill();
  g.strokeStyle = '#111';
  g.lineWidth = r * 0.16;
  g.beginPath();
  g.arc(cx, cy, r * 0.88, 0, Math.PI * 2);
  g.stroke();
  g.fillStyle = '#111';
  const t = r * 0.22;
  g.fillRect(cx - r * 0.5, cy - r * 0.52, r, t);
  g.fillRect(cx - t / 2, cy - r * 0.52, t, r * 1.08);
}

function drawArrow(g, x, y, w, h, dir) {
  // white arrow with "ONE WAY" text in black inside the shaft
  g.save();
  if (dir < 0) {
    g.translate(x + w, y);
    g.scale(-1, 1);
    g.translate(-x, -y);
  }
  g.fillStyle = '#fff';
  g.beginPath();
  const sh = h * 0.42, hy = y + h / 2;
  g.moveTo(x + w * 0.06, hy - sh / 2);
  g.lineTo(x + w * 0.72, hy - sh / 2);
  g.lineTo(x + w * 0.72, y + h * 0.12);
  g.lineTo(x + w * 0.95, hy);
  g.lineTo(x + w * 0.72, y + h * 0.88);
  g.lineTo(x + w * 0.72, hy + sh / 2);
  g.lineTo(x + w * 0.06, hy + sh / 2);
  g.closePath();
  g.fill();
  g.restore();
  g.fillStyle = '#000';
  const tx = dir > 0 ? x + w * 0.08 : x + w * 0.3;
  fitFont(g, 'ONE WAY', w * 0.6, Math.floor(sh * 0.78), 700);
  g.textBaseline = 'middle';
  g.textAlign = 'left';
  g.fillText('ONE WAY', tx, y + h / 2 + 2);
}

const POSTERS = [
  { bg: ['#0c3b5e', '#0a6a8a'], title: 'HARBOR AQUARIUM', sub: 'Say hi to the seals', art: 'waves', fg: '#ffe9b0' },
  { bg: ['#7a1f12', '#d9641c'], title: 'FALL ON THE CHARLES', sub: 'Sunset river cruises', art: 'leaves', fg: '#fff3dc' },
  { bg: ['#f2e6c9', '#e0c58f'], title: 'WICKED GOOD CHOWDER', sub: 'Since 1922 • Faneuil Hall', art: 'bowl', fg: '#3a2414' },
  { bg: ['#123d2a', '#2f7a4a'], title: 'SWAN SEASON', sub: 'Public Garden boats', art: 'swan', fg: '#f7f3e3' },
  { bg: ['#1b1b2f', '#4b2a6a'], title: 'NIGHT AT THE SYMPHONY', sub: 'Huntington Ave', art: 'notes', fg: '#f5d48a' },
  { bg: ['#e9edf0', '#b9c6cf'], title: 'GO GREEN LINE', sub: 'Ride to the game', art: 'trolley', fg: '#0b4b2a' },
];

function drawPoster(g, r, p, seed) {
  const grd = g.createLinearGradient(r.x, r.y, r.x, r.y + r.h);
  grd.addColorStop(0, p.bg[0]);
  grd.addColorStop(1, p.bg[1]);
  g.fillStyle = grd;
  g.fillRect(r.x - 2, r.y - 2, r.w + 4, r.h + 4);
  const cx = r.x + r.w / 2, cy = r.y + r.h * 0.42;
  g.save();
  g.globalAlpha = 0.9;
  if (p.art === 'waves') {
    g.strokeStyle = p.fg;
    g.lineWidth = 4;
    for (let i = 0; i < 3; i++) {
      g.beginPath();
      for (let x = 0; x <= r.w; x += 3) g.lineTo(r.x + x, cy + 18 + i * 15 + Math.sin(x * 0.06 + i) * 5);
      g.stroke();
    }
    // seal on a rock, catching a ball
    g.fillStyle = '#1d2a30';
    g.beginPath();
    g.ellipse(cx - 8, cy + 10, 52, 12, 0, Math.PI, Math.PI * 2);
    g.fill();
    g.fillStyle = '#3a3f44';
    g.beginPath();
    g.moveTo(cx - 40, cy + 4);
    g.quadraticCurveTo(cx - 34, cy - 30, cx + 4, cy - 38);
    g.quadraticCurveTo(cx + 16, cy - 40, cx + 18, cy - 30);
    g.quadraticCurveTo(cx + 2, cy - 20, cx - 2, cy + 4);
    g.closePath();
    g.fill();
    g.beginPath();
    g.ellipse(cx + 16, cy - 36, 13, 9, -0.25, 0, Math.PI * 2);
    g.fill();
    g.fillStyle = '#111';
    g.beginPath();
    g.arc(cx + 28, cy - 39, 2.2, 0, Math.PI * 2);
    g.arc(cx + 17, cy - 40, 1.6, 0, Math.PI * 2);
    g.fill();
    g.fillStyle = '#e8402a';
    g.beginPath();
    g.arc(cx + 30, cy - 58, 9, 0, Math.PI * 2);
    g.fill();
    g.fillStyle = '#ffffff';
    g.fillRect(cx + 21, cy - 59.5, 18, 3);
  } else if (p.art === 'leaves') {
    let s = seed;
    const rnd = () => ((s = (s * 9301 + 49297) % 233280) / 233280);
    for (let i = 0; i < 26; i++) {
      g.fillStyle = ['#ffcf4a', '#ff8a2a', '#e8401c', '#fff0b0'][i % 4];
      g.beginPath();
      g.ellipse(r.x + rnd() * r.w, r.y + rnd() * r.h * 0.7, 9 + rnd() * 9, 5 + rnd() * 4, rnd() * 3, 0, Math.PI * 2);
      g.fill();
    }
  } else if (p.art === 'bowl') {
    const by = cy - 26;
    g.fillStyle = '#ffffff';
    g.beginPath();
    g.ellipse(cx, by, 70, 20, 0, 0, Math.PI * 2);
    g.fill();
    g.fillStyle = '#efe0b8';
    g.beginPath();
    g.ellipse(cx, by, 60, 14, 0, 0, Math.PI * 2);
    g.fill();
    g.fillStyle = '#7a4a2a';
    g.beginPath();
    g.arc(cx, by + 6, 70, 0, Math.PI);
    g.fill();
  } else if (p.art === 'swan') {
    g.fillStyle = '#ffffff';
    g.beginPath();
    g.ellipse(cx, cy + 20, 60, 26, 0, 0, Math.PI * 2);
    g.fill();
    g.lineWidth = 12;
    g.strokeStyle = '#ffffff';
    g.beginPath();
    g.moveTo(cx + 40, cy + 10);
    g.quadraticCurveTo(cx + 70, cy - 60, cx + 40, cy - 50);
    g.stroke();
    g.fillStyle = '#f28a1a';
    g.fillRect(cx + 26, cy - 54, 14, 6);
  } else if (p.art === 'notes') {
    g.fillStyle = p.fg;
    for (let i = 0; i < 3; i++) {
      g.beginPath();
      g.ellipse(cx - 50 + i * 45, cy + 20 - i * 12, 14, 10, -0.4, 0, Math.PI * 2);
      g.fill();
      g.fillRect(cx - 38 + i * 45, cy - 50 - i * 12, 5, 70);
    }
  } else if (p.art === 'trolley') {
    g.fillStyle = '#0b6b3a';
    roundRect(g, cx - 75, cy - 30, 150, 70, 12);
    g.fill();
    g.fillStyle = '#d8eef5';
    for (let i = 0; i < 4; i++) g.fillRect(cx - 65 + i * 34, cy - 20, 26, 24);
    g.strokeStyle = '#333';
    g.lineWidth = 3;
    g.beginPath();
    g.moveTo(cx, cy - 30);
    g.lineTo(cx + 30, cy - 70);
    g.stroke();
  }
  g.restore();
  g.fillStyle = p.fg;
  g.textAlign = 'center';
  g.textBaseline = 'alphabetic';
  const words = p.title.split(' ');
  const mid = Math.ceil(words.length / 2);
  const l1 = words.slice(0, mid).join(' '), l2 = words.slice(mid).join(' ');
  fitFont(g, l1.length > l2.length ? l1 : l2, r.w - 24, 46, 700);
  g.fillText(l1, cx, r.y + r.h * 0.68);
  g.fillText(l2, cx, r.y + r.h * 0.68 + 40);
  fitFont(g, p.sub, r.w - 30, 22, 600);
  g.globalAlpha = 0.85;
  g.fillText(p.sub, cx, r.y + r.h - 22);
  // fine print + inner keyline so the poster holds up close
  g.globalAlpha = 0.55;
  g.font = `600 7px ${FONT}`;
  g.fillText('LIMITED SEASON  •  SEE YOU THERE', cx, r.y + r.h - 8);
  g.globalAlpha = 0.35;
  g.strokeStyle = p.fg;
  g.lineWidth = 1;
  g.strokeRect(r.x + 6.5, r.y + 6.5, r.w - 13, r.h - 13);
  g.globalAlpha = 1;
}

/**
 * Build the atlas.
 * @param {string[]} streets  full street names (ROADS names)
 * @param {{name:string, line:string[]}[]} stations
 */
export async function createAtlas(streets, stations, anisotropy = 8) {
  await loadFonts();
  // pass 1: measure every request; pass 2: draw into the laid-out canvas
  const reqs = [];
  const dummy = document.createElement('canvas').getContext('2d');
  drawAll(dummy, (key, w, h) => {
    reqs.push({ key, w, h });
    return { x: 0, y: 0, w, h };
  }, streets, stations);
  // keep the canvas inside the GPU texture limit: a taller layout is laid out again twice as wide
  // (three.js would otherwise downscale the whole atlas and blur every sign)
  let W = SIZE;
  let { rects: layout, height } = layoutRects(reqs, W);
  while (height > MAX_SIDE && W < MAX_SIDE) {
    W *= 2;
    ({ rects: layout, height } = layoutRects(reqs, W));
  }
  const H = Math.ceil(height / 256) * 256;
  const canvas = document.createElement('canvas');
  canvas.width = W;
  canvas.height = H;
  const g = canvas.getContext('2d');
  g.clearRect(0, 0, W, H);
  const rects = new Map();
  drawAll(g, (key, w, h) => {
    const r = layout.get(key);
    rects.set(key, [r.x / W, 1 - (r.y + r.h) / H, r.w / W, r.h / H]);
    return r;
  }, streets, stations);

  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  texture.anisotropy = anisotropy;
  texture.generateMipmaps = true;
  texture.minFilter = THREE.LinearMipmapLinearFilter;
  texture.magFilter = THREE.LinearFilter;
  texture.needsUpdate = true;
  // [perf] the atlas is drawn once: after its upload the canvas backing store (W x H x 4 bytes of
  // RAM, more than 50 MB) is only dead weight, so it is shrunk to a pixel (nothing re-uploads it)
  texture.onUpdate = () => {
    texture.onUpdate = null;
    canvas.width = canvas.height = 1;
  };

  return {
    texture,
    has: (key) => rects.has(key),
    rect: (key) => rects.get(key) || rects.get('back'),
    dispose() {
      texture.dispose();
    },
  };
}

function drawAll(g, put, streets, stations) {
  // --- generic plates first (small) ---
  const back = put('back', 64, 64);
  noiseFill(g, back.x - 4, back.y - 4, back.w + 8, back.h + 8, '#9ea3a6', 0.12, 3);
  const white = put('white', 32, 32);
  g.fillStyle = '#f2f0ea';
  g.fillRect(white.x - 4, white.y - 4, white.w + 8, white.h + 8);

  // --- regulatory signs ---
  {
    const r = put('stop', 192, 192);
    const cx = r.x + r.w / 2, cy = r.y + r.h / 2, R = r.w / 2 - 1;
    const oct = (rad) => {
      g.beginPath();
      for (let i = 0; i < 8; i++) {
        const a = Math.PI / 8 + (i * Math.PI) / 4;
        g.lineTo(cx + Math.cos(a) * rad, cy + Math.sin(a) * rad);
      }
      g.closePath();
    };
    g.fillStyle = '#ffffff';
    oct(R);
    g.fill();
    g.fillStyle = '#c8102e';
    oct(R * 0.9);
    g.fill();
    g.fillStyle = '#ffffff';
    g.textAlign = 'center';
    g.textBaseline = 'middle';
    fitFont(g, 'STOP', R * 1.45, 74, 700);
    g.fillText('STOP', cx, cy + 4);
  }
  {
    const r = put('troundel', 192, 192);
    drawRoundel(g, r.x + r.w / 2, r.y + r.h / 2, r.w / 2 - 1);
  }
  {
    const r = put('roadwork', 256, 256);
    const cx = r.x + r.w / 2, cy = r.y + r.h / 2, R = r.w / 2 - 1;
    const dia = (rad) => {
      g.beginPath();
      g.moveTo(cx, cy - rad);
      g.lineTo(cx + rad, cy);
      g.lineTo(cx, cy + rad);
      g.lineTo(cx - rad, cy);
      g.closePath();
    };
    g.fillStyle = '#111';
    dia(R);
    g.fill();
    g.fillStyle = '#f47a1f';
    dia(R * 0.9);
    g.fill();
    g.fillStyle = '#111';
    g.textAlign = 'center';
    g.textBaseline = 'middle';
    fitFont(g, 'AHEAD', R * 0.98, 50, 700);
    g.fillText('ROAD', cx, cy - 44);
    g.fillText('WORK', cx, cy + 2);
    g.fillText('AHEAD', cx, cy + 46);
  }
  for (const dir of [1, -1]) {
    const r = put(dir > 0 ? 'oneway_r' : 'oneway_l', 384, 128);
    g.fillStyle = '#0c0c0c';
    g.fillRect(r.x - 3, r.y - 3, r.w + 6, r.h + 6);
    g.strokeStyle = '#eee';
    g.lineWidth = 4;
    g.strokeRect(r.x + 5, r.y + 5, r.w - 10, r.h - 10);
    drawArrow(g, r.x + 8, r.y + 8, r.w - 16, r.h - 16, dir);
  }
  const tallSign = (key, draw) => {
    const r = put(key, 160, 248);
    g.fillStyle = '#f4f3ee';
    g.fillRect(r.x - 3, r.y - 3, r.w + 6, r.h + 6);
    draw(r, r.x + r.w / 2);
    return r;
  };
  const lineText = (txt, cx, y, size, color, w) => {
    g.fillStyle = color;
    g.textAlign = 'center';
    g.textBaseline = 'middle';
    fitFont(g, txt, w, size, 700);
    g.fillText(txt, cx, y);
  };
  tallSign('towzone', (r, cx) => {
    g.strokeStyle = '#c8102e';
    g.lineWidth = 5;
    g.strokeRect(r.x + 6, r.y + 6, r.w - 12, r.h - 12);
    // circle-P-slash
    g.fillStyle = '#111';
    g.textAlign = 'center';
    g.textBaseline = 'middle';
    fitFont(g, 'P', 80, 74, 700);
    g.fillText('P', cx, r.y + 58);
    g.strokeStyle = '#c8102e';
    g.lineWidth = 9;
    g.beginPath();
    g.arc(cx, r.y + 58, 40, 0, Math.PI * 2);
    g.moveTo(cx - 28, r.y + 30);
    g.lineTo(cx + 28, r.y + 86);
    g.stroke();
    lineText('TOW ZONE', cx, r.y + 130, 44, '#c8102e', r.w - 20);
    lineText('NO PARKING', cx, r.y + 170, 34, '#111', r.w - 20);
    lineText('ANY TIME', cx, r.y + 202, 30, '#111', r.w - 24);
    g.fillStyle = '#111';
    g.beginPath();
    g.moveTo(cx - 40, r.y + 226);
    g.lineTo(cx + 30, r.y + 226);
    g.lineTo(cx + 30, r.y + 218);
    g.lineTo(cx + 46, r.y + 228);
    g.lineTo(cx + 30, r.y + 238);
    g.lineTo(cx + 30, r.y + 230);
    g.lineTo(cx - 40, r.y + 230);
    g.fill();
  });
  for (const hood of ['BACK BAY', 'BEACON HILL', 'SOUTH END', 'NORTH END']) {
    tallSign(`permit:${hood}`, (r, cx) => {
      g.strokeStyle = '#0b6b3a';
      g.lineWidth = 5;
      g.strokeRect(r.x + 6, r.y + 6, r.w - 12, r.h - 12);
      // few, big words so the plate still reads from a moving car
      lineText('RESIDENT', cx, r.y + 32, 32, '#0b6b3a', r.w - 22);
      lineText('PERMIT', cx, r.y + 78, 56, '#0b6b3a', r.w - 18);
      lineText('PARKING', cx, r.y + 124, 40, '#0b6b3a', r.w - 20);
      g.fillStyle = '#0b6b3a';
      g.fillRect(r.x + 12, r.y + 150, r.w - 24, 46);
      lineText(hood, cx, r.y + 174, 32, '#ffffff', r.w - 30);
      lineText('8AM - 6PM', cx, r.y + 222, 28, '#111', r.w - 26);
    });
  }
  tallSign('busstop', (r, cx) => {
    g.fillStyle = '#ffffff';
    g.fillRect(r.x, r.y, r.w, r.h);
    drawRoundel(g, cx, r.y + 40, 30);
    drawBus(g, cx, r.y + 112, 92);
    lineText('BUS STOP', cx, r.y + 172, 34, '#111', r.w - 22);
    g.fillStyle = '#111';
    g.fillRect(r.x + 12, r.y + 196, r.w - 24, 40);
    lineText('39  55  57', cx, r.y + 216, 28, '#ffcc1a', r.w - 40);
  });
  tallSign('speed25', (r, cx) => {
    g.strokeStyle = '#111';
    g.lineWidth = 5;
    g.strokeRect(r.x + 7, r.y + 7, r.w - 14, r.h - 14);
    lineText('SPEED', cx, r.y + 44, 40, '#111', r.w - 30);
    lineText('LIMIT', cx, r.y + 84, 40, '#111', r.w - 30);
    lineText('25', cx, r.y + 166, 120, '#111', r.w - 30);
  });
  tallSign('noturn', (r, cx) => {
    g.strokeStyle = '#111';
    g.lineWidth = 5;
    g.strokeRect(r.x + 7, r.y + 7, r.w - 14, r.h - 14);
    lineText('NO', cx, r.y + 46, 46, '#111', r.w - 30);
    lineText('TURN', cx, r.y + 96, 46, '#111', r.w - 30);
    lineText('ON', cx, r.y + 146, 46, '#111', r.w - 30);
    g.fillStyle = '#c8102e';
    g.beginPath();
    g.arc(cx, r.y + 202, 30, 0, Math.PI * 2);
    g.fill();
  });

  // --- small labels ---
  {
    const r = put('mail', 160, 56);
    g.fillStyle = '#1d4a8f';
    g.fillRect(r.x - 3, r.y - 3, r.w + 6, r.h + 6);
    lineText('MAIL', r.x + r.w / 2, r.y + r.h / 2 + 2, 44, '#ffffff', r.w - 20);
  }
  {
    const r = put('barricade', 320, 52);
    g.save();
    g.beginPath();
    g.rect(r.x - 3, r.y - 3, r.w + 6, r.h + 6);
    g.clip();
    g.fillStyle = '#f4f2ec';
    g.fillRect(r.x - 3, r.y - 3, r.w + 6, r.h + 6);
    g.fillStyle = '#f2601d';
    for (let x = -80; x < r.w + 80; x += 52) {
      g.beginPath();
      g.moveTo(r.x + x, r.y + r.h + 3);
      g.lineTo(r.x + x + 26, r.y + r.h + 3);
      g.lineTo(r.x + x + 26 + r.h + 6, r.y - 3);
      g.lineTo(r.x + x + r.h + 6, r.y - 3);
      g.closePath();
      g.fill();
    }
    g.restore();
  }
  {
    const r = put('paykiosk', 128, 160);
    g.fillStyle = '#20262c';
    g.fillRect(r.x - 3, r.y - 3, r.w + 6, r.h + 6);
    g.fillStyle = '#1d4a8f';
    g.fillRect(r.x + 10, r.y + 8, r.w - 20, 56);
    lineText('P', r.x + r.w / 2, r.y + 38, 54, '#ffffff', 60);
    g.fillStyle = '#7fd3a0';
    g.fillRect(r.x + 16, r.y + 76, r.w - 32, 36);
    lineText('PAY HERE', r.x + r.w / 2, r.y + 132, 26, '#e8e8e8', r.w - 16);
  }
  const newsNames = [
    ['BAY STATE TIMES', '#c62828', '#ffffff'],
    ['THE HARBOR GAZETTE', '#1d4a8f', '#ffffff'],
    ['HUB WEEKLY', '#f2c21b', '#111111'],
    ['BACK BAY BUGLE', '#2e7d32', '#ffffff'],
    ['COMMON LEDGER', '#efefef', '#1a1a1a'],
  ];
  newsNames.forEach(([name, bg, fg], i) => {
    const r = put(`news${i}`, 256, 64);
    g.fillStyle = bg;
    g.fillRect(r.x - 3, r.y - 3, r.w + 6, r.h + 6);
    lineText(name, r.x + r.w / 2, r.y + r.h / 2 + 2, 40, fg, r.w - 20);
  });

  // --- chalkboard sandwich boards ---
  const CHALK = [
    ['ESPRESSO', 'cold brew', 'pumpkin latte'],
    ['OPEN', 'come on in', 'fall sale 20%'],
    ['BRUNCH', 'lobster benny', 'mimosas'],
    ['CHOWDER', 'clam chowda', 'cup  \u2022  bowl'],
  ];
  const CHALK_ACC = ['#f6bd4a', '#94dcd3', '#f59a9a', '#f7e483'];
  CHALK.forEach((lines, i) => {
    const r = put(`chalk${i}`, 160, 228);
    // dusty slate (lighter than a fresh board so the face reads in shade) with wiped haze
    g.fillStyle = '#3a4a43';
    g.fillRect(r.x - 3, r.y - 3, r.w + 6, r.h + 6);
    g.save();
    g.beginPath();
    g.rect(r.x, r.y, r.w, r.h);
    g.clip();
    for (let k = 0; k < 7; k++) {
      const cx = r.x + ((k * 47 + i * 23) % r.w), cy = r.y + ((k * 71 + i * 37) % r.h);
      const gr = g.createRadialGradient(cx, cy, 0, cx, cy, 46);
      gr.addColorStop(0, 'rgba(232,238,230,0.12)');
      gr.addColorStop(1, 'rgba(232,238,230,0)');
      g.fillStyle = gr;
      g.fillRect(r.x, r.y, r.w, r.h);
    }
    g.lineCap = 'round';
    g.strokeStyle = 'rgba(232,238,230,0.07)';
    g.lineWidth = 10;
    for (let k = 0; k < 6; k++) {
      const y0 = r.y + 18 + k * 37 + ((k * 13) % 9);
      g.beginPath();
      g.moveTo(r.x + 8 + ((k * 29) % 26), y0);
      g.quadraticCurveTo(r.x + r.w / 2, y0 - 9 + (k % 3) * 9, r.x + r.w - 10, y0 + 5);
      g.stroke();
    }
    // hand-drawn chalk border
    g.strokeStyle = 'rgba(246,243,232,0.7)';
    g.lineWidth = 2;
    g.setLineDash([7, 4]);
    g.strokeRect(r.x + 8, r.y + 8, r.w - 16, r.h - 16);
    g.setLineDash([]);
    g.textAlign = 'center';
    g.textBaseline = 'middle';
    // chalk lettering: a soft offset pass under the crisp one gives a dusty edge
    const chalk = (t, y, size, color, weight) => {
      fitFont(g, t, r.w - 28, size, weight);
      g.fillStyle = color;
      g.globalAlpha = 0.12;
      g.fillText(t, r.x + r.w / 2 + 3.5, y - 1.5); // smudged by a sleeve
      g.fillText(t, r.x + r.w / 2 - 2.5, y + 2.5);
      g.globalAlpha = 0.35;
      g.fillText(t, r.x + r.w / 2 + 1.2, y + 1.2);
      g.globalAlpha = 0.92;
      g.fillText(t, r.x + r.w / 2, y);
      g.globalAlpha = 1;
    };
    chalk(lines[0], r.y + 48, 46, '#fdfaf0', 800);
    g.strokeStyle = CHALK_ACC[i];
    g.lineWidth = 3;
    g.beginPath();
    g.moveTo(r.x + 24, r.y + 76);
    g.quadraticCurveTo(r.x + r.w / 2, r.y + 88, r.x + r.w - 24, r.y + 74);
    g.stroke();
    chalk(lines[1], r.y + 114, 30, CHALK_ACC[i], 700);
    chalk(lines[2], r.y + 156, 26, '#fdfaf0', 700);
    // a little star and an arrow pointing at the door
    g.fillStyle = CHALK_ACC[(i + 1) % 4];
    for (const [sx, sy] of [[24, 192]]) {
      g.beginPath();
      for (let k = 0; k < 10; k++) {
        const a = (k / 10) * Math.PI * 2 - Math.PI / 2, rr = k % 2 ? 2.6 : 6.5;
        g.lineTo(r.x + sx + Math.cos(a) * rr, r.y + sy + Math.sin(a) * rr);
      }
      g.fill();
    }
    g.strokeStyle = '#fdfaf0';
    g.lineWidth = 3;
    g.beginPath();
    g.moveTo(r.x + 40, r.y + 192);
    g.lineTo(r.x + r.w - 46, r.y + 192);
    g.moveTo(r.x + r.w - 58, r.y + 183);
    g.lineTo(r.x + r.w - 44, r.y + 192);
    g.lineTo(r.x + r.w - 58, r.y + 201);
    g.stroke();
    // chalk grain: slate shows through the strokes in tiny gaps, loose dust settles low on the board
    let sd = 101 + i * 17;
    const rnd = () => ((sd = (sd * 9301 + 49297) % 233280) / 233280);
    g.fillStyle = '#3a4a43';
    g.globalAlpha = 0.5;
    for (let k = 0; k < 520; k++) g.fillRect(r.x + rnd() * r.w, r.y + rnd() * r.h, 1 + rnd() * 1.5, 1);
    g.fillStyle = '#e8ece4';
    g.globalAlpha = 0.18;
    for (let k = 0; k < 140; k++) g.fillRect(r.x + rnd() * r.w, r.y + r.h * (0.6 + rnd() * 0.4), 1, 1);
    g.globalAlpha = 1;
    g.restore();
  });
  // --- posters (bus shelters, kiosks) ---
  // drawn at 2x (about 330 px per meter on the shelter panel)
  POSTERS.forEach((p, i) => {
    const r = put(`ad${i}`, 400, 600);
    g.save();
    g.translate(r.x, r.y);
    g.scale(2, 2);
    drawPoster(g, { x: 0, y: 0, w: 200, h: 300 }, p, 17 + i * 31);
    g.restore();
  });
  {
    const r = put('bikemap', 200, 300);
    g.fillStyle = '#eef1f0';
    g.fillRect(r.x - 3, r.y - 3, r.w + 6, r.h + 6);
    g.fillStyle = '#1f6f78';
    g.fillRect(r.x, r.y, r.w, 54);
    lineText('BIKE SHARE', r.x + r.w / 2, r.y + 28, 36, '#ffffff', r.w - 20);
    g.strokeStyle = '#c9d1cf';
    g.lineWidth = 3;
    for (let i = 0; i < 9; i++) {
      g.beginPath();
      g.moveTo(r.x + 10, r.y + 70 + i * 24);
      g.lineTo(r.x + r.w - 10, r.y + 64 + i * 26);
      g.stroke();
      g.beginPath();
      g.moveTo(r.x + 14 + i * 22, r.y + 62);
      g.lineTo(r.x + 22 + i * 21, r.y + r.h - 10);
      g.stroke();
    }
    g.fillStyle = '#9fcf8f';
    g.fillRect(r.x + 30, r.y + 140, 60, 50);
    g.fillStyle = '#8fc0e0';
    g.fillRect(r.x + 120, r.y + 70, 70, 40);
    g.fillStyle = '#1f6f78';
    for (let i = 0; i < 7; i++) {
      g.beginPath();
      g.arc(r.x + 30 + ((i * 53) % 150), r.y + 90 + ((i * 71) % 190), 6, 0, Math.PI * 2);
      g.fill();
    }
    g.fillStyle = '#d94a2a';
    g.beginPath();
    g.arc(r.x + r.w / 2, r.y + 200, 9, 0, Math.PI * 2);
    g.fill();
  }

  // --- street name blades (Boston green, white border) ---
  const seen = new Set();
  for (const full of streets) {
    const key = streetKey(full);
    if (seen.has(key)) continue;
    seen.add(key);
    const { name, suffix } = streetLabel(full);
    const r = put(key, 384, 84);
    g.fillStyle = '#0d6a3c';
    g.fillRect(r.x - 4, r.y - 4, r.w + 8, r.h + 8);
    g.strokeStyle = '#f4f4f0';
    g.lineWidth = 3;
    roundRect(g, r.x + 5, r.y + 5, r.w - 10, r.h - 10, 7);
    g.stroke();
    g.fillStyle = '#f7f7f2';
    g.textBaseline = 'alphabetic';
    g.textAlign = 'left';
    const avail = r.w - 36;
    g.font = `600 34px ${FONT}`;
    const sufW = suffix ? g.measureText(suffix).width + 10 : 0;
    const ns = fitFont(g, name, avail - sufW, 60, 700);
    const nameW = g.measureText(name).width;
    const total = nameW + sufW;
    const x0 = r.x + (r.w - total) / 2;
    const base = r.y + r.h / 2 + ns * 0.36;
    g.fillText(name, x0, base);
    if (suffix) {
      g.font = `600 ${Math.round(ns * 0.6)}px ${FONT}`;
      g.fillText(suffix, x0 + nameW + 10, base);
    }
  }

  // --- station name panels (dark panel, line color stripes, roundel) ---
  for (const st of stations) {
    const r = put(`station:${st.name}`, 480, 90);
    g.fillStyle = '#16191d';
    g.fillRect(r.x - 4, r.y - 4, r.w + 8, r.h + 8);
    const lines = st.line?.length ? st.line : ['green'];
    const sw = r.h / lines.length;
    lines.forEach((l, i) => {
      g.fillStyle = LINE_COLORS[l] || '#888';
      g.fillRect(r.x - 4, r.y + i * sw - (i === 0 ? 4 : 0), 22, sw + (i === 0 || i === lines.length - 1 ? 4 : 0));
    });
    drawRoundel(g, r.x + 62, r.y + r.h / 2, 30);
    g.fillStyle = '#ffffff';
    g.textAlign = 'left';
    g.textBaseline = 'middle';
    fitFont(g, st.name.toUpperCase(), r.w - 120, 54, 700);
    g.fillText(st.name.toUpperCase(), r.x + 104, r.y + r.h / 2 + 3);
  }

  // --- headhouse stair well: wayfinding band and system map ---
  drawWellSign(g, put('wellSign', 1024, 248));
  drawWellMap(g, put('wellMap', 512, 690));
}

// Headhouse stair well prints (sampled by the well portal shader): the wayfinding band across the
// passage lintel and the framed rapid transit map on the cross wall beside it.
function drawWellSign(g, r) {
  const { x, y, w, h } = r;
  const bg = g.createLinearGradient(0, y, 0, y + h);
  bg.addColorStop(0, '#232a31');
  bg.addColorStop(1, '#151a1f');
  g.fillStyle = bg;
  g.fillRect(x - 4, y - 4, w + 8, h + 8);
  // brushed aluminium trims top and bottom
  for (const ty of [y, y + h - 12]) {
    const tg = g.createLinearGradient(0, ty, 0, ty + 12);
    tg.addColorStop(0, '#c4c9cc');
    tg.addColorStop(1, '#80868a');
    g.fillStyle = tg;
    g.fillRect(x - 4, ty, w + 8, 12);
  }
  drawRoundel(g, x + 108, y + h / 2, 78);
  g.fillStyle = '#ffffff';
  g.textAlign = 'left';
  g.textBaseline = 'middle';
  fitFont(g, 'TO TRAINS', 390, 128, 700);
  g.fillText('TO TRAINS', x + 212, y + h / 2 + 6);
  const tag = (tx, color, label) => {
    g.fillStyle = color;
    roundRect(g, tx, y + 50, 118, h - 100, 14);
    g.fill();
    g.fillStyle = '#ffffff';
    g.textAlign = 'center';
    fitFont(g, label, 100, 44, 700);
    g.fillText(label, tx + 59, y + h / 2 + 3);
    g.textAlign = 'left';
  };
  tag(x + 618, LINE_COLORS.red, 'RED');
  tag(x + 748, LINE_COLORS.green, 'GREEN');
  // arrow: straight ahead and down the steps
  g.fillStyle = '#ffffff';
  const ax = x + 940, ay = y + h / 2, s = 62;
  g.beginPath();
  g.moveTo(ax - s * 0.3, ay - s);
  g.lineTo(ax + s * 0.3, ay - s);
  g.lineTo(ax + s * 0.3, ay + s * 0.1);
  g.lineTo(ax + s * 0.75, ay + s * 0.1);
  g.lineTo(ax, ay + s);
  g.lineTo(ax - s * 0.75, ay + s * 0.1);
  g.lineTo(ax - s * 0.3, ay + s * 0.1);
  g.closePath();
  g.fill();
  // soot along the lower edge and a few scuffs
  const dg = g.createLinearGradient(0, y + h * 0.55, 0, y + h);
  dg.addColorStop(0, 'rgba(30,24,18,0)');
  dg.addColorStop(1, 'rgba(30,24,18,0.38)');
  g.fillStyle = dg;
  g.fillRect(x, y, w, h);
  let sd = 7;
  const rnd = () => ((sd = (sd * 9301 + 49297) % 233280) / 233280);
  g.fillStyle = 'rgba(255,255,255,0.05)';
  for (let i = 0; i < 40; i++) g.fillRect(x + rnd() * w, y + 14 + rnd() * (h - 28), 6 + rnd() * 40, 1 + rnd() * 2);
}

function drawWellMap(g, r) {
  const { x, y, w, h } = r;
  g.fillStyle = '#efece3';
  g.fillRect(x - 4, y - 4, w + 8, h + 8);
  // header
  g.fillStyle = '#1d2329';
  g.fillRect(x - 4, y - 4, w + 8, 78);
  drawRoundel(g, x + 40, y + 37, 26);
  g.fillStyle = '#ffffff';
  g.textAlign = 'left';
  g.textBaseline = 'middle';
  fitFont(g, 'RAPID TRANSIT', w - 100, 46, 700);
  g.fillText('RAPID TRANSIT', x + 78, y + 40);
  const fx0 = x + 18, fy0 = y + 92, fw = w - 36, fh = h - 214;
  const M = (u, v) => [fx0 + u * fw, fy0 + v * fh];
  const poly = (pts, fill) => {
    g.fillStyle = fill;
    g.beginPath();
    pts.forEach(([u, v], i) => (i ? g.lineTo(...M(u, v)) : g.moveTo(...M(u, v))));
    g.closePath();
    g.fill();
  };
  // harbor, the Charles, the Common
  poly([[0.74, 0], [1, 0], [1, 1], [0.93, 1], [0.86, 0.74], [0.76, 0.58], [0.7, 0.4], [0.8, 0.2]], '#cfe1ea');
  g.strokeStyle = '#cfe1ea';
  g.lineWidth = 26;
  g.lineCap = 'round';
  g.beginPath();
  g.moveTo(...M(0, 0.3));
  g.lineTo(...M(0.35, 0.22));
  g.lineTo(...M(0.6, 0.12));
  g.lineTo(...M(0.76, 0.06));
  g.stroke();
  poly([[0.34, 0.47], [0.46, 0.44], [0.48, 0.56], [0.36, 0.6]], '#d6e7c9');
  const line = (color, pts, lw = 9) => {
    g.strokeStyle = color;
    g.lineWidth = lw;
    g.lineJoin = 'round';
    g.lineCap = 'round';
    g.beginPath();
    pts.forEach(([u, v], i) => (i ? g.lineTo(...M(u, v)) : g.moveTo(...M(u, v))));
    g.stroke();
  };
  line(LINE_COLORS.silver, [[0.58, 0.64], [0.62, 0.86], [0.7, 1]], 7);
  line(LINE_COLORS.blue, [[1, 0.16], [0.8, 0.28], [0.62, 0.4]]);
  line(LINE_COLORS.orange, [[0.5, 0], [0.56, 0.36], [0.56, 0.5], [0.48, 0.74], [0.42, 1]]);
  line(LINE_COLORS.green, [[0, 0.62], [0.28, 0.58], [0.42, 0.52], [0.5, 0.5], [0.56, 0.4], [0.62, 0.22], [0.7, 0]]);
  line(LINE_COLORS.green, [[0.28, 0.58], [0.14, 0.78], [0.06, 1]]);
  line(LINE_COLORS.green, [[0.2, 0.6], [0, 0.82]]);
  line(LINE_COLORS.red, [[0.28, 0], [0.3, 0.2], [0.45, 0.42], [0.5, 0.5], [0.58, 0.64], [0.58, 1]]);
  line(LINE_COLORS.red, [[0.58, 0.8], [0.86, 1]]);
  const stops = [
    [0.3, 0.2, 'Kendall', 1], [0.4, 0.34, 'Charles', 1], [0.5, 0.5, 'Park St', 2], [0.56, 0.44, 'Downtown Crossing', 2], [0.56, 0.36, 'State', 2],
    [0.62, 0.22, 'Haymarket', 1], [0.67, 0.1, 'North Station', 2], [0.42, 0.52, 'Boylston', 1], [0.28, 0.58, 'Copley', 1], [0.14, 0.6, 'Kenmore', 1],
    [0.58, 0.64, 'South Station', 2], [0.52, 0.66, 'Chinatown', 1], [0.47, 0.77, 'Back Bay', 1], [0.8, 0.28, 'Aquarium', 1], [0.92, 0.2, 'Airport', 1],
    [0.58, 0.9, 'Andrew', 1], [0.74, 0.92, 'JFK', 1], [0.1, 0.84, 'Fenway', 1],
  ];
  g.font = `600 15px ${FONT}`;
  for (const [u, v, name, big] of stops) {
    const [px, py] = M(u, v);
    g.fillStyle = '#ffffff';
    g.strokeStyle = '#1b1b1b';
    g.lineWidth = big > 1 ? 3.5 : 2.5;
    g.beginPath();
    g.arc(px, py, big > 1 ? 9 : 5.5, 0, Math.PI * 2);
    g.fill();
    g.stroke();
    g.fillStyle = '#26282a';
    g.textAlign = u > 0.6 ? 'right' : 'left';
    g.fillText(name, px + (u > 0.6 ? -12 : 12), py - 1);
  }
  // you are here
  const [hx, hy] = M(0.5, 0.5);
  g.strokeStyle = '#da291c';
  g.lineWidth = 4;
  g.beginPath();
  g.arc(hx, hy, 17, 0, Math.PI * 2);
  g.stroke();
  // legend
  const ly = y + h - 108;
  g.fillStyle = '#dedbd2';
  g.fillRect(x, ly - 6, w, 2);
  const leg = [['red', 'Red Line'], ['green', 'Green Line'], ['orange', 'Orange Line'], ['blue', 'Blue Line'], ['silver', 'Silver Line']];
  g.font = `600 19px ${FONT}`;
  g.textAlign = 'left';
  leg.forEach(([k, name], i) => {
    const lx = x + 22 + (i % 2) * 240, yy = ly + 18 + Math.floor(i / 2) * 30;
    g.fillStyle = LINE_COLORS[k];
    g.fillRect(lx, yy - 6, 34, 12);
    g.fillStyle = '#26282a';
    g.fillText(name, lx + 44, yy);
  });
  // aged print: yellowed edges, a faint glare across the glazing
  const eg = g.createRadialGradient(x + w / 2, y + h / 2, Math.min(w, h) * 0.3, x + w / 2, y + h / 2, Math.max(w, h) * 0.75);
  eg.addColorStop(0, 'rgba(120,96,50,0)');
  eg.addColorStop(1, 'rgba(120,96,50,0.22)');
  g.fillStyle = eg;
  g.fillRect(x, y, w, h);
  const gl = g.createLinearGradient(x, y, x + w, y + h);
  gl.addColorStop(0.3, 'rgba(255,255,255,0)');
  gl.addColorStop(0.42, 'rgba(255,255,255,0.1)');
  gl.addColorStop(0.5, 'rgba(255,255,255,0)');
  g.fillStyle = gl;
  g.fillRect(x, y, w, h);
}

