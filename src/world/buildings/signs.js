import * as THREE from 'three';
import { releaseAfterUpload } from '../../core/perf/texrelease.js';
import { RNG } from '../../core/rng.js';

// Canvas-generated signage atlas: shop fascia signs, blade (projecting) signs, awning fabrics and
// lamp glow. All names are invented, Boston-flavored, generic — no real brands.
//
// Layout (2048 x 3328, scaled for low quality):
//   rows 0..9   : fascia signs 512x128 (4 per row)               -> 40 signs
//   rows 10..11 : blade signs 256x256 at y=1280 (8 per row)       -> 16 signs
//   row 12      : awning fabrics 256x256 at y=1792 (7) + lamp cell -> 7 awnings, 1 lamp
//   y=2048..3328: letters-only cells 512x128 (4 per row)          -> raised letters, window gilding

const ITALIAN = [
  ['Caffè Lucia', 'ESPRESSO · PASTRY'],
  ['Pasticceria Rosa', 'CANNOLI · SFOGLIATELLE'],
  ['Trattoria Nonna Teresa', 'CUCINA CASALINGA'],
  ['Salumeria Ferrante', 'IMPORTED MEATS & CHEESE'],
  ['Pizzeria Vesuvio', 'BRICK OVEN · SINCE 1951'],
  ['Hanover Cannoli Co.', 'FILLED TO ORDER'],
  ['Panificio Benedetto', 'BREAD · BISCOTTI'],
  ['Enoteca Strada', 'WINE BAR'],
  ['Ristorante Amalfi', 'SEAFOOD · PASTA'],
  ['Gelateria Sorrento', 'GELATO · GRANITA'],
  ['Osteria del Porto', 'FRESH PASTA DAILY'],
  ['Forno Santangelo', 'BAKERY · EST. 1938'],
];
const CHINATOWN = [
  ['Golden Lantern', 'NOODLE HOUSE'],
  ['Jade Garden', 'DIM SUM · BBQ'],
  ['Lucky Dumpling House', 'HAND MADE DAILY'],
  ['Silk Road Teas', 'TEA · HERBS'],
  ['Red Phoenix Bakery', 'BUNS · EGG TARTS'],
  ['Harmony Market', 'GROCERY · PRODUCE'],
];
const GENERIC = [
  ['Back Bay Oyster Bar', 'OYSTERS · CHOWDER · RAW BAR'],
  ['Beacon Books', 'NEW & RARE'],
  ['Hub Coffee & Donuts', 'OPEN 5AM'],
  ['Harborside Chowder', 'CLAM SHACK'],
  ['Tremont Pharmacy', 'PRESCRIPTIONS'],
  ['Copley Cleaners', 'TAILORING · SAME DAY'],
  ['Old Colony Tavern', 'ALES · EST. 1897'],
  ['Emerald Isle Pub', 'LIVE MUSIC NIGHTLY'],
  ['Patriot Hardware', 'KEYS CUT'],
  ['Bunker Hill Bagels', 'BOILED & BAKED'],
  ['Common Grounds Café', 'COFFEE · TEA'],
  ['Atlantic Fish Market', 'LOBSTER · SCALLOPS'],
  ['Esplanade Florist', 'FLOWERS & PLANTS'],
  ['Paper Moon Stationers', 'PENS · PAPER · INK'],
  ['Acorn Street Antiques', 'FURNITURE · SILVER'],
  ['Minuteman Market', 'GROCERY · DELI'],
  ['Swan Boat Sweets', 'CANDY · FUDGE'],
  ['Cod & Kettle', 'FISH & CHIPS'],
  ['Liberty Tea Room', 'AFTERNOON TEA'],
  ['Longfellow Optical', 'EYE EXAMS'],
  ['Revere Silversmiths', 'JEWELRY · REPAIR'],
  ['Bay State Barbers', 'HOT TOWEL SHAVES'],
];

// [background, text, accent, font, style]
const SCHEMES = [
  ['#10140f', '#d9b65a', '#d9b65a', 'serif', 'gold'],
  ['#163a2a', '#e8d9a8', '#c9a64a', 'serif', 'gold'],
  ['#5a1416', '#f2e6c9', '#d2a650', 'serif', 'gold'],
  ['#14223d', '#ffffff', '#c9d6ee', 'sans', 'flat'],
  ['#efe6d0', '#1f2a24', '#7a2a1c', 'serif', 'painted'],
  ['#b3271e', '#ffffff', '#ffd9a0', 'sans', 'flat'],
  ['#0d0d10', '#ff5a7a', '#5ae0ff', 'script', 'neon'],
  ['#d9d2c0', '#2a2622', '#2a2622', 'sans', 'brass'],
  ['#1e1e1e', '#f4f0e6', '#c8102e', 'sans', 'flat'],
  ['#2d4a3a', '#f6efe0', '#f6efe0', 'script', 'painted'],
];

const FONT = {
  serif: (w, s) => `${w} ${s}px Georgia, "DejaVu Serif", "Times New Roman", serif`,
  sans: (w, s) => `${w} ${s}px "Helvetica Neue", Arial, "Liberation Sans", "DejaVu Sans", sans-serif`,
  script: (w, s) => `italic ${w} ${s}px Georgia, "DejaVu Serif", serif`,
};

function fitText(g, text, fontFn, weight, maxW, maxSize) {
  let s = maxSize;
  g.font = fontFn(weight, s);
  const w = g.measureText(text).width;
  if (w > maxW) s = Math.max(8, Math.floor((s * maxW) / w));
  g.font = fontFn(weight, s);
  return s;
}

// mode: 'full' (painted board), 'shadow' (board + the soft shadow that raised letters cast on it),
// or 'letters' (the main line alone on a transparent ground, for raised letters and window gilding)
function drawFascia(g, x, y, W, H, name, sub, scheme, k, mode = 'full') {
  const [bg, fg, accent, font, style] = scheme;
  g.save();
  g.translate(x, y);
  if (mode === 'letters') {
    g.textAlign = 'center';
    g.textBaseline = 'middle';
    const main = style === 'flat' || font === 'sans' ? name.toUpperCase() : name;
    const size = fitText(g, main, FONT[font], '700', W * 0.86, H * (sub ? 0.46 : 0.6));
    const ty = sub ? H * 0.42 : H * 0.52;
    g.lineJoin = 'round';
    g.lineWidth = Math.max(1.5, size * 0.07);
    g.strokeStyle = 'rgba(0,0,0,0.85)';
    g.strokeText(main, W / 2, ty);
    if (style === 'gold' || style === 'brass') {
      const grd = g.createLinearGradient(0, ty - size / 2, 0, ty + size / 2);
      grd.addColorStop(0, '#f8e7a8');
      grd.addColorStop(0.5, style === 'brass' ? '#c9a24a' : fg);
      grd.addColorStop(1, '#8a6a26');
      g.fillStyle = grd;
    } else g.fillStyle = fg;
    g.fillText(main, W / 2, ty);
    g.restore();
    return;
  }
  g.fillStyle = bg;
  g.fillRect(0, 0, W, H);
  if (style === 'painted') {
    const grd = g.createLinearGradient(0, 0, 0, H);
    grd.addColorStop(0, 'rgba(255,255,255,0.08)');
    grd.addColorStop(1, 'rgba(0,0,0,0.15)');
    g.fillStyle = grd;
    g.fillRect(0, 0, W, H);
  }
  // border (on a neon cabinet only a thin unlit tube: a full-strength accent frame read as a glowing
  // cyan rectangle around the lettering)
  g.strokeStyle = accent;
  g.lineWidth = Math.max(2, H * (style === 'neon' ? 0.016 : 0.03));
  if (style === 'neon') g.globalAlpha = 0.45;
  g.strokeRect(H * 0.06, H * 0.06, W - H * 0.12, H - H * 0.12);
  g.globalAlpha = 1;
  if (style === 'gold') {
    g.lineWidth = 1;
    g.strokeRect(H * 0.11, H * 0.11, W - H * 0.22, H - H * 0.22);
  }
  g.textAlign = 'center';
  g.textBaseline = 'middle';
  const fontFn = FONT[font];
  const weight = font === 'sans' ? '700' : '700';
  const main = style === 'flat' || font === 'sans' ? name.toUpperCase() : name;
  const size = fitText(g, main, fontFn, weight, W * 0.86, H * (sub ? 0.46 : 0.6));
  const ty = sub ? H * 0.42 : H * 0.52;
  if (style === 'neon') {
    g.shadowColor = fg;
    g.shadowBlur = H * 0.12;
    g.fillStyle = fg;
    g.fillText(main, W / 2, ty);
    g.shadowBlur = H * 0.04;
    g.fillStyle = '#fff';
    g.globalAlpha = 0.6;
    g.fillText(main, W / 2, ty);
    g.globalAlpha = 1;
  } else if (mode === 'shadow') {
    // raised letters stand off the board: only their soft shadow is painted here
    // (a tight, close shadow: seen at a slant the letters' own parallax already shifts them off it,
    // and a long painted offset doubles every letter)
    g.shadowColor = 'rgba(0,0,0,0.5)';
    g.shadowBlur = size * 0.06;
    g.shadowOffsetX = 0;
    g.shadowOffsetY = size * 0.02;
    g.fillStyle = 'rgba(0,0,0,0.22)';
    g.fillText(main, W / 2 + size * 0.012, ty + size * 0.03);
    g.shadowColor = 'transparent';
    g.shadowBlur = g.shadowOffsetX = g.shadowOffsetY = 0;
  } else {
    if (style === 'gold' || style === 'brass') {
      g.fillStyle = 'rgba(0,0,0,0.5)';
      g.fillText(main, W / 2 + size * 0.04, ty + size * 0.05);
    }
    if (style === 'gold') {
      const grd = g.createLinearGradient(0, ty - size / 2, 0, ty + size / 2);
      grd.addColorStop(0, '#f6e3a0');
      grd.addColorStop(0.5, fg);
      grd.addColorStop(1, '#8a6a26');
      g.fillStyle = grd;
    } else g.fillStyle = fg;
    g.fillText(main, W / 2, ty);
  }
  if (sub) {
    g.shadowBlur = 0;
    const s2 = fitText(g, sub, FONT.sans, '600', W * 0.7, H * 0.15);
    g.fillStyle = style === 'neon' ? accent : accent;
    g.globalAlpha = 0.95;
    g.fillText(sub.split('').join(String.fromCharCode(8202)), W / 2, H * 0.76 + (s2 < H * 0.15 ? 0 : 0));
    g.globalAlpha = 1;
  }
  g.restore();
}

const ICONS = ['cup', 'slice', 'book', 'cross', 'fish', 'glass', 'scissors', 'key', 'donut', 'lantern', 'cannoli', 'pint'];

function drawIcon(g, icon, cx, cy, r, fg) {
  g.save();
  g.translate(cx, cy);
  g.fillStyle = fg;
  g.strokeStyle = fg;
  g.lineWidth = r * 0.12;
  g.lineCap = 'round';
  g.beginPath();
  switch (icon) {
    case 'cup':
      g.moveTo(-r * 0.55, -r * 0.3);
      g.lineTo(r * 0.45, -r * 0.3);
      g.lineTo(r * 0.35, r * 0.45);
      g.lineTo(-r * 0.45, r * 0.45);
      g.closePath();
      g.fill();
      g.beginPath();
      g.arc(r * 0.5, 0, r * 0.22, -Math.PI / 2, Math.PI / 2);
      g.stroke();
      g.beginPath();
      for (const dx of [-0.25, 0, 0.25]) {
        g.moveTo(dx * r, -r * 0.45);
        g.quadraticCurveTo(dx * r + r * 0.12, -r * 0.62, dx * r, -r * 0.8);
      }
      g.lineWidth = r * 0.07;
      g.stroke();
      break;
    case 'slice':
      g.moveTo(-r * 0.6, -r * 0.45);
      g.quadraticCurveTo(0, -r * 0.75, r * 0.6, -r * 0.45);
      g.lineTo(0, r * 0.7);
      g.closePath();
      g.fill();
      g.fillStyle = 'rgba(0,0,0,0.45)';
      for (const [x, y] of [[-0.2, -0.25], [0.18, -0.2], [0, 0.15]]) {
        g.beginPath();
        g.arc(x * r, y * r, r * 0.1, 0, Math.PI * 2);
        g.fill();
      }
      break;
    case 'book':
      g.moveTo(0, -r * 0.35);
      g.quadraticCurveTo(-r * 0.4, -r * 0.55, -r * 0.75, -r * 0.4);
      g.lineTo(-r * 0.75, r * 0.45);
      g.quadraticCurveTo(-r * 0.4, r * 0.3, 0, r * 0.5);
      g.quadraticCurveTo(r * 0.4, r * 0.3, r * 0.75, r * 0.45);
      g.lineTo(r * 0.75, -r * 0.4);
      g.quadraticCurveTo(r * 0.4, -r * 0.55, 0, -r * 0.35);
      g.fill();
      break;
    case 'cross':
      g.fillRect(-r * 0.2, -r * 0.65, r * 0.4, r * 1.3);
      g.fillRect(-r * 0.65, -r * 0.2, r * 1.3, r * 0.4);
      break;
    case 'fish':
      g.ellipse(-r * 0.1, 0, r * 0.55, r * 0.3, 0, 0, Math.PI * 2);
      g.fill();
      g.beginPath();
      g.moveTo(r * 0.35, 0);
      g.lineTo(r * 0.75, -r * 0.3);
      g.lineTo(r * 0.75, r * 0.3);
      g.closePath();
      g.fill();
      break;
    case 'glass':
      g.moveTo(-r * 0.4, -r * 0.6);
      g.lineTo(r * 0.4, -r * 0.6);
      g.quadraticCurveTo(r * 0.4, 0, 0, r * 0.05);
      g.quadraticCurveTo(-r * 0.4, 0, -r * 0.4, -r * 0.6);
      g.fill();
      g.fillRect(-r * 0.05, 0, r * 0.1, r * 0.5);
      g.fillRect(-r * 0.3, r * 0.5, r * 0.6, r * 0.1);
      break;
    case 'scissors':
      g.arc(-r * 0.3, r * 0.4, r * 0.2, 0, Math.PI * 2);
      g.moveTo(r * 0.5, r * 0.4);
      g.arc(r * 0.3, r * 0.4, r * 0.2, 0, Math.PI * 2);
      g.stroke();
      g.beginPath();
      g.moveTo(-r * 0.2, r * 0.2);
      g.lineTo(r * 0.35, -r * 0.7);
      g.moveTo(r * 0.2, r * 0.2);
      g.lineTo(-r * 0.35, -r * 0.7);
      g.stroke();
      break;
    case 'key':
      g.arc(-r * 0.4, 0, r * 0.28, 0, Math.PI * 2);
      g.stroke();
      g.beginPath();
      g.moveTo(-r * 0.12, 0);
      g.lineTo(r * 0.7, 0);
      g.moveTo(r * 0.45, 0);
      g.lineTo(r * 0.45, r * 0.25);
      g.moveTo(r * 0.65, 0);
      g.lineTo(r * 0.65, r * 0.2);
      g.stroke();
      break;
    case 'donut':
      g.arc(0, 0, r * 0.6, 0, Math.PI * 2);
      g.arc(0, 0, r * 0.22, 0, Math.PI * 2, true);
      g.fill('evenodd');
      break;
    case 'lantern':
      g.ellipse(0, 0, r * 0.45, r * 0.55, 0, 0, Math.PI * 2);
      g.fill();
      g.fillRect(-r * 0.25, -r * 0.7, r * 0.5, r * 0.15);
      g.fillRect(-r * 0.25, r * 0.55, r * 0.5, r * 0.15);
      break;
    case 'cannoli':
      g.rotate(-0.5);
      g.fillRect(-r * 0.6, -r * 0.2, r * 1.2, r * 0.4);
      g.beginPath();
      g.arc(-r * 0.6, 0, r * 0.2, 0, Math.PI * 2);
      g.arc(r * 0.6, 0, r * 0.2, 0, Math.PI * 2);
      g.fill();
      break;
    case 'pint':
      g.moveTo(-r * 0.35, -r * 0.6);
      g.lineTo(r * 0.35, -r * 0.6);
      g.lineTo(r * 0.28, r * 0.6);
      g.lineTo(-r * 0.28, r * 0.6);
      g.closePath();
      g.fill();
      break;
  }
  g.restore();
}

function drawBlade(g, x, y, S, icon, scheme, label) {
  const [bg, fg, accent] = scheme;
  g.save();
  g.translate(x, y);
  g.clearRect(0, 0, S, S);
  g.fillStyle = '#1a1a1a';
  g.fillRect(0, 0, S, S);
  g.fillStyle = bg;
  g.beginPath();
  g.arc(S / 2, S / 2, S * 0.46, 0, Math.PI * 2);
  g.fill();
  g.strokeStyle = accent;
  g.lineWidth = S * 0.03;
  g.stroke();
  drawIcon(g, icon, S / 2, S * 0.43, S * 0.24, fg);
  g.textAlign = 'center';
  g.textBaseline = 'middle';
  fitText(g, label, FONT.sans, '700', S * 0.6, S * 0.1);
  g.fillStyle = fg;
  g.fillText(label, S / 2, S * 0.76);
  g.restore();
}

function drawAwning(g, x, y, S, kind) {
  g.save();
  g.translate(x, y);
  // [ground, stripe, stripe count]: mostly solid canvas, a couple of striped ones
  const pals = [
    ['#b3241f', '#f3ede0', 8],
    ['#1f4d33', null, 0],
    ['#1b2a4a', null, 0],
    ['#151515', null, 0],
    ['#2c5b3e', '#e8e0c8', 16],
    ['#6b1a22', null, 0],
    ['#9a8158', null, 0],
  ];
  const [c1, c2, n] = pals[kind];
  g.fillStyle = c1;
  g.fillRect(0, 0, S, S);
  if (c2) {
    g.fillStyle = c2;
    for (let i = 0; i < n; i++) if (i % 2) g.fillRect((i * S) / n, 0, S / n, S);
  }
  // canvas is sewn from widths: faint seams, a sun-faded slope near the head rail and soiling
  // toward the hem, so a solid awning never reads as one flat sheet of color
  const slope = g.createLinearGradient(0, 0, 0, S * 0.75);
  slope.addColorStop(0, 'rgba(255,248,235,0.1)');
  slope.addColorStop(0.55, 'rgba(0,0,0,0)');
  slope.addColorStop(1, 'rgba(20,14,8,0.16)');
  g.fillStyle = slope;
  g.fillRect(0, 0, S, S * 0.75);
  g.fillStyle = 'rgba(0,0,0,0.13)';
  for (let i = 1; i < 6; i++) g.fillRect(Math.round((i * S) / 6) - 1, 0, 2, S * 0.75);
  // valance band (bottom quarter of the cell maps to the vertical flap): hem line + scalloped edge
  g.fillStyle = 'rgba(0,0,0,0.18)';
  g.fillRect(0, S * 0.75, S, 2);
  g.fillStyle = 'rgba(255,255,255,0.22)';
  g.fillRect(0, S * 0.79, S, 3);
  if (kind % 2 === 0) {
    g.save();
    g.globalCompositeOperation = 'destination-out';
    const n = 8, r = S / n / 2;
    for (let i = 0; i < n; i++) {
      g.beginPath();
      g.arc((i + 0.5) * (S / n), S + r * 0.35, r, 0, Math.PI * 2);
      g.fill();
    }
    g.restore();
  }
  // fabric weave noise
  const img = g.getImageData(0, 0, S, S);
  const d = img.data;
  for (let i = 0; i < d.length; i += 4) {
    const px = (i / 4) % S, py = Math.floor(i / 4 / S);
    const w = ((px + py) % 3 === 0 ? -6 : 0) + ((px * 7 + py * 13) % 11) - 5;
    d[i] = Math.max(0, Math.min(255, d[i] + w));
    d[i + 1] = Math.max(0, Math.min(255, d[i + 1] + w));
    d[i + 2] = Math.max(0, Math.min(255, d[i + 2] + w));
  }
  g.putImageData(img, 0, 0);
  g.restore();
}

/** Interior merchandise type from a shop's name and tagline. */
function shopTypeOf(t) {
  if (/Barber|Salon|Hair|Nails/.test(t)) return 7;
  if (/Book|Stationer|Paper/.test(t)) return 6;
  if (/Optical|Optician|EYE|Spectacle/.test(t)) return 10;
  if (/Cleaners|Tailor|Outfitter|Apparel/.test(t)) return 0;
  if (/Pharmacy|Hardware|Drug|Apothecary/.test(t)) return 5;
  // jewelers and silversmiths: the gallery type with a flag in its fraction (vitrines, counters, busts)
  if (/Silversmith|JEWELRY|Jewel|Goldsmith|Watch/i.test(t)) return 4.5;
  // antique dealers: the gallery type with a smaller fraction (oils, furniture, a rug, a clock)
  if (/Antique|Furniture|Curio/i.test(t)) return 4.25;
  if (/Gallery/.test(t)) return 4;
  if (/Bakery|Forno|Sweets|BUNS|Bagels|Donuts|Cannoli|Pastry|Pasticceria|Salumeria|Deli|CHEESE|Panificio/i.test(t)) return 3;
  if (/Market|PRODUCE|GROCERY|Grocer|Bodega/.test(t)) return 11;
  if (/Florist|FLOWERS/.test(t)) return 2;
  if (/Tavern|Pub|Enoteca|WINE|ALES/.test(t)) return 8;
  if (/Coffee|Café|Tea|Kettle|Gelat|Bar|Pizzeria|Trattoria|Ristorante|Osteria|Chowder|Fish|Oyster|Noodle|Dim Sum|Dumpling|Lantern|Jade/.test(t)) return 1;
  return 0;
}

/**
 * Build the atlas. Returns { texture, fascia(i), blade(i), awning(i), lamp, counts, pickFascia(theme, h) }.
 * uv rects are [u0, v0, u1, v1] with v up (CanvasTexture flipY).
 */
export function createSignAtlas(size = 2048, anisotropy = 8) {
  // 2048 x 3328 layout: fascias, blades, awnings, then a band of letters-only cells at the fascias'
  // own resolution (raised letters drawn at three-quarter scale read soft next to their board)
  const AH = 3328;
  const c = document.createElement('canvas');
  c.width = size;
  c.height = Math.round((size * AH) / 2048);
  const g = c.getContext('2d', { willReadFrequently: true });
  const k = size / 2048;
  g.scale(k, k);
  const rng = new RNG('boston-signs');
  const all = [];
  const themed = { italian: [], chinatown: [], generic: [] };
  const lists = [...ITALIAN.map((n) => ['italian', n]), ...CHINATOWN.map((n) => ['chinatown', n]), ...GENERIC.map((n) => ['generic', n])];
  for (let i = 0; i < 40 && i < lists.length; i++) {
    const [theme, [name, sub]] = lists[i];
    let scheme = SCHEMES[(i * 7 + 3) % SCHEMES.length];
    if (theme === 'chinatown') scheme = [['#8a1010', '#f6d36a', '#f6d36a', 'serif', 'gold'], ['#101010', '#ff4040', '#ffcc33', 'sans', 'neon'], ['#0f3b2a', '#f2d48a', '#f2d48a', 'serif', 'gold']][i % 3];
    const x = (i % 4) * 512, y = Math.floor(i / 4) * 128;
    // sign construction: raised letters (gilded and brass boards, some flat ones), internally lit
    // cabinets (neon and some flat ones), or a plain painted board
    // (painted boards alternate with raised lettering, so few signs read as a flat decal)
    const st = scheme[4] === 'gold' || scheme[4] === 'brass' ? 'raised' : scheme[4] === 'neon' ? 'lit' : scheme[4] === 'flat' ? ['lit', 'raised', 'raised'][i % 3] : i % 2 ? 'raised' : 'flat';
    drawFascia(g, x + 4, y + 4, 504, 120, name, sub, scheme, rng.next(), st === 'raised' ? 'shadow' : 'full');
    drawFascia(g, x + 4, 2048 + y + 4, 504, 120, name, sub, scheme, 0, 'letters');
    const fgL = parseInt(scheme[1].slice(1, 3), 16) + parseInt(scheme[1].slice(3, 5), 16) + parseInt(scheme[1].slice(5, 7), 16);
    all.push({ theme, name, type: shopTypeOf(name + ' ' + sub), style: st, glass: fgL > 360 });
    themed[theme].push(i);
  }
  const bladeIcons = [];
  for (let i = 0; i < 16; i++) {
    const icon = ICONS[i % ICONS.length];
    const scheme = SCHEMES[(i * 3 + 1) % SCHEMES.length];
    const labels = { cup: 'COFFEE', slice: 'PIZZA', book: 'BOOKS', cross: 'PHARMACY', fish: 'OYSTERS', glass: 'WINE', scissors: 'BARBER', key: 'KEYS', donut: 'DONUTS', lantern: 'NOODLES', cannoli: 'CANNOLI', pint: 'PUB' };
    drawBlade(g, (i % 8) * 256 + 4, 1280 + Math.floor(i / 8) * 256 + 4, 248, icon, scheme, labels[icon]);
    bladeIcons.push(icon);
  }
  for (let i = 0; i < 7; i++) drawAwning(g, i * 256, 1792, 256, i);
  // lamp glow cell
  const lg = g.createRadialGradient(7 * 256 + 128, 1792 + 128, 4, 7 * 256 + 128, 1792 + 128, 128);
  lg.addColorStop(0, '#fffaf0');
  lg.addColorStop(0.6, '#ffe2a8');
  lg.addColorStop(1, '#ffcf80');
  g.fillStyle = lg;
  g.fillRect(7 * 256, 1792, 256, 256);

  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = anisotropy;
  tex.generateMipmaps = true;
  tex.minFilter = THREE.LinearMipmapLinearFilter;
  releaseAfterUpload(tex); // [perf] drawn once: the 22 MB canvas is shrunk after the upload
  const rect = (x, y, w, h, pad = 6) => [(x + pad) / 2048, 1 - (y + h - pad) / AH, (x + w - pad) / 2048, 1 - (y + pad) / AH];
  return {
    texture: tex,
    fascia: (i) => rect((i % 4) * 512, Math.floor(i / 4) * 128, 512, 128, 4),
    /** the sign's main line alone (transparent ground), aligned like the fascia rect */
    letters: (i) => rect((i % 4) * 512, 2048 + Math.floor(i / 4) * 128, 512, 128, 4),
    /** 'raised' | 'lit' | 'flat' */
    signStyle: (i) => (all[i] ? all[i].style : 'flat'),
    /** light letters that read when gilded onto shop glass */
    glassLetters: (i) => !!(all[i] && all[i].glass),
    blade: (i) => rect((i % 8) * 256, 1280 + Math.floor(i / 8) * 256, 256, 256, 8),
    awning: (i) => rect(i * 256, 1792, 256, 256, 6),
    lamp: rect(7 * 256, 1792, 256, 256, 60),
    themed,
    bladeIcons,
    /** interior type for a fascia index (see shopWallC in materials.js): 0..10 */
    shopType: (i) => (all[i] ? all[i].type : 0),
    dispose() {
      tex.dispose();
    },
  };
}
