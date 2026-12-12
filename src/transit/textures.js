import * as THREE from 'three';

// Canvas textures for the surface Green Line (built once at load, no external assets):
//   LRV atlas 1024 x 2048: top half = 8 amber dot-matrix destination rows (1024 x 128 each),
//     next quarter = 8 car-number decals (256 x 64 each, left column), bottom quarter = interior
//     posters / door stickers.
//   Sign atlas 1024 x 2048: top half = up to 8 station name boards (1024 x 128), bottom half = the
//     line map boards (512 x 512 each) and small panels.
// Original designs only: green band + white type + a generic tram pictogram roundel.

const FONT = (w, px, fam = 'Inter') => `${w} ${px}px ${fam}, "Helvetica Neue", Arial, sans-serif`;

function canvas(w, h) {
  const c = document.createElement('canvas');
  c.width = w;
  c.height = h;
  return c;
}

function tex(c, { srgb = true, mips = true } = {}) {
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = srgb ? THREE.SRGBColorSpace : THREE.NoColorSpace;
  t.anisotropy = 8;
  t.generateMipmaps = mips;
  t.minFilter = mips ? THREE.LinearMipmapLinearFilter : THREE.LinearFilter;
  t.needsUpdate = true;
  return t;
}

/** Dot-matrix LED rendering of `text` into a w x h box at (x, y) on ctx g. */
function ledText(g, text, x, y, w, h, { cols = 160, rows = 20, letter = null } = {}) {
  const grid = canvas(cols, rows);
  const q = grid.getContext('2d');
  q.fillStyle = '#000';
  q.fillRect(0, 0, cols, rows);
  q.fillStyle = '#fff';
  q.textBaseline = 'middle';
  let x0 = 2;
  if (letter) {
    // route letter in an outlined box
    q.fillRect(1, 1, 17, rows - 2);
    q.fillStyle = '#000';
    q.fillRect(2, 2, 15, rows - 4);
    q.fillStyle = '#fff';
    q.font = FONT(800, 15, '"Barlow Condensed"');
    q.textAlign = 'center';
    q.fillText(letter, 9.5, rows / 2 + 1);
    x0 = 23;
  }
  q.font = FONT(700, 15, '"Barlow Condensed"');
  q.textAlign = 'left';
  const tw = q.measureText(text).width;
  const room = cols - x0 - 2;
  q.save();
  if (tw > room) {
    q.translate(x0, 0);
    q.scale(room / tw, 1);
    q.fillText(text, 0, rows / 2 + 1);
  } else q.fillText(text, x0 + (room - tw) / 2, rows / 2 + 1);
  q.restore();
  // threshold to lit / dark cells and scale up as solid blocks (no sub-cell detail, so the mip chain
  // is a clean average); the round lamps are drawn by the display shader (lLed in materials.js)
  const img = q.getImageData(0, 0, cols, rows);
  const px = img.data;
  for (let k = 0; k < px.length; k += 4) {
    const v = px[k] > 110 ? 255 : 0;
    px[k] = px[k + 1] = px[k + 2] = v;
    px[k + 3] = 255;
  }
  q.putImageData(img, 0, 0);
  g.save();
  g.imageSmoothingEnabled = false;
  g.drawImage(grid, x, y, w, h);
  g.restore();
}

/** LRV atlas; destinations = up to 8 strings like 'E  Heath Street' (first char = route letter). */
export function makeLrvAtlas(destinations, numbers) {
  const W = 1024, H = 2048;
  const c = canvas(W, H);
  const g = c.getContext('2d');
  g.fillStyle = '#000';
  g.fillRect(0, 0, W, H);
  // destination rows
  for (let r = 0; r < 8; r++) {
    const d = destinations[r];
    if (!d) continue;
    const letter = d[0];
    const text = d.slice(1).trim();
    ledText(g, text, 0, r * 128, W, 128, { letter });
  }
  // car numbers: dark grey type on transparent-white (multiplies the livery)
  for (let r = 0; r < 8; r++) {
    const y = 1024 + r * 64;
    g.fillStyle = '#fff';
    g.fillRect(0, y, 256, 64);
    g.fillStyle = '#2a2f31';
    g.font = FONT(700, 44, '"Barlow Condensed"');
    g.textAlign = 'center';
    g.textBaseline = 'middle';
    g.fillText(String(numbers[r] ?? ''), 128, y + 34);
  }
  // white everywhere else in that quarter (decals multiply)
  g.fillStyle = '#fff';
  g.fillRect(256, 1024, 768, 512);
  // interior posters (bottom quarter): 4 generic colourful panels 256 x 512
  const posters = [
    ['#e9e2cf', '#1f6f8b', 'READ', 'MORE', 'Public Library'],
    ['#f3c64b', '#24323a', 'FALL', 'FAIR', 'Sat & Sun'],
    ['#2c6e49', '#f4f1de', 'PARK', 'WEEK', 'Oct 18-26'],
    ['#b8442f', '#fff6e8', 'JAZZ', 'NIGHT', 'Thursdays'],
  ];
  posters.forEach(([bg, fg, a, b, sub], i) => {
    const x = i * 256, y = 1536;
    g.fillStyle = bg;
    g.fillRect(x, y, 256, 512);
    g.fillStyle = fg;
    g.globalAlpha = 0.18;
    g.beginPath();
    g.arc(x + 180, y + 150, 120, 0, Math.PI * 2);
    g.fill();
    g.globalAlpha = 1;
    g.font = FONT(900, 92, '"Barlow Condensed"');
    g.textAlign = 'left';
    g.textBaseline = 'alphabetic';
    g.fillText(a, x + 22, y + 260);
    g.fillText(b, x + 22, y + 350);
    g.font = FONT(600, 30);
    g.fillText(sub, x + 24, y + 420);
    g.fillRect(x + 24, y + 440, 120, 6);
  });
  return tex(c);
}

/** Tram pictogram roundel (generic, no agency marks). */
function roundel(g, cx, cy, R) {
  g.fillStyle = '#fff';
  g.beginPath();
  g.arc(cx, cy, R, 0, Math.PI * 2);
  g.fill();
  g.fillStyle = '#1c7a45';
  g.beginPath();
  g.arc(cx, cy, R * 0.86, 0, Math.PI * 2);
  g.fill();
  // tram front: body, windscreen, wheels, pantograph
  g.fillStyle = '#fff';
  const w = R * 0.95, h = R * 0.95;
  const x = cx - w / 2, y = cy - h * 0.36;
  const rr = w * 0.18;
  g.beginPath();
  g.moveTo(x + rr, y);
  g.lineTo(x + w - rr, y);
  g.quadraticCurveTo(x + w, y, x + w, y + rr);
  g.lineTo(x + w, y + h * 0.78);
  g.lineTo(x, y + h * 0.78);
  g.lineTo(x, y + rr);
  g.quadraticCurveTo(x, y, x + rr, y);
  g.fill();
  g.fillStyle = '#1c7a45';
  g.fillRect(x + w * 0.14, y + h * 0.14, w * 0.72, h * 0.3);
  g.beginPath();
  g.arc(x + w * 0.24, y + h * 0.6, w * 0.07, 0, Math.PI * 2);
  g.arc(x + w * 0.76, y + h * 0.6, w * 0.07, 0, Math.PI * 2);
  g.fill();
  g.strokeStyle = '#fff';
  g.lineWidth = R * 0.07;
  g.beginPath();
  g.moveTo(cx, y);
  g.lineTo(cx - w * 0.18, y - h * 0.22);
  g.lineTo(cx + w * 0.12, y - h * 0.34);
  g.moveTo(cx - w * 0.3, y - h * 0.34);
  g.lineTo(cx + w * 0.3, y - h * 0.34);
  g.stroke();
  g.fillStyle = '#fff';
  g.fillRect(x + w * 0.1, y + h * 0.82, w * 0.8, h * 0.07);
}

/**
 * Sign atlas. names: station names (<= 8). maps: [{ title, stops: [names], portal: 'to Downtown' }]
 * Returns { texture, nameUV(i) -> [u0, v0, u1, v1], mapUV(i), panelUV(k) }.
 */
export function makeSignAtlas(names, maps) {
  const W = 1024, H = 2048;
  const c = canvas(W, H);
  const g = c.getContext('2d');
  g.fillStyle = '#183d2a';
  g.fillRect(0, 0, W, H);
  names.slice(0, 8).forEach((name, i) => {
    const y = i * 128;
    const grd = g.createLinearGradient(0, y, 0, y + 128);
    grd.addColorStop(0, '#1d8a4f');
    grd.addColorStop(1, '#156b3c');
    g.fillStyle = grd;
    g.fillRect(0, y, W, 128);
    g.fillStyle = 'rgba(255,255,255,0.9)';
    g.fillRect(0, y + 6, W, 3);
    g.fillRect(0, y + 119, W, 3);
    roundel(g, 66, y + 64, 46);
    g.fillStyle = '#fff';
    g.textAlign = 'left';
    g.textBaseline = 'middle';
    let px = 64;
    g.font = FONT(700, px);
    while (g.measureText(name).width > W - 150 && px > 30) {
      px -= 2;
      g.font = FONT(700, px);
    }
    g.fillText(name, 130, y + 66);
  });
  // map boards
  maps.slice(0, 2).forEach((m, i) => {
    const x = i * 512, y = 1024;
    g.fillStyle = '#f4f2ec';
    g.fillRect(x, y, 512, 512);
    g.fillStyle = '#1c7a45';
    g.fillRect(x, y, 512, 70);
    g.fillStyle = '#fff';
    g.font = FONT(700, 34);
    g.textAlign = 'left';
    g.textBaseline = 'middle';
    g.fillText(m.title, x + 24, y + 36);
    const st = m.stops;
    const x0 = x + 70, y0 = y + 120, y1 = y + 470;
    g.strokeStyle = '#1c7a45';
    g.lineWidth = 16;
    g.lineCap = 'round';
    g.beginPath();
    g.moveTo(x0, y0 - 20);
    g.lineTo(x0, y1);
    g.stroke();
    g.setLineDash([10, 10]);
    g.lineWidth = 6;
    g.beginPath();
    g.moveTo(x0, y0 - 20);
    g.lineTo(x0, y0 - 46);
    g.stroke();
    g.setLineDash([]);
    g.fillStyle = '#333';
    g.font = FONT(500, 20);
    g.fillText(m.portal, x0 + 26, y0 - 34);
    st.forEach((s, k) => {
      const yy = y0 + ((y1 - y0) * (k + 0.5)) / Math.max(1, st.length);
      g.fillStyle = '#fff';
      g.beginPath();
      g.arc(x0, yy, 13, 0, Math.PI * 2);
      g.fill();
      g.strokeStyle = '#1c7a45';
      g.lineWidth = 5;
      g.stroke();
      g.fillStyle = '#222';
      g.font = FONT(600, 26);
      g.fillText(s, x0 + 30, yy + 1);
    });
    g.fillStyle = '#666';
    g.font = FONT(500, 18);
    g.fillText('Trains every 6-8 min  ·  First 5:00  Last 0:45', x + 24, y + 496);
  });
  // small panels (row at y 1536): 0 fare machine screen, 1 'Mind the gap' strip, 2 timetable
  {
    const y = 1536;
    g.fillStyle = '#0d1b26';
    g.fillRect(0, y, 256, 256);
    g.fillStyle = '#2fb36b';
    g.fillRect(16, y + 16, 224, 40);
    g.fillStyle = '#fff';
    g.font = FONT(700, 26);
    g.textAlign = 'center';
    g.fillText('TAP HERE', 128, y + 37);
    g.fillStyle = '#9bd2b4';
    g.font = FONT(500, 20);
    g.fillText('Card  ·  Phone  ·  Cash', 128, y + 100);
    g.fillStyle = '#fff';
    g.beginPath();
    g.arc(128, y + 170, 46, 0, Math.PI * 2);
    g.stroke();
    g.fillStyle = '#ffcc00';
    g.fillRect(256, y, 768, 64);
    g.fillStyle = '#111';
    g.font = FONT(800, 40);
    g.fillText('STAND BEHIND THE YELLOW LINE', 640, y + 34);
    g.fillStyle = '#f4f2ec';
    g.fillRect(256, y + 64, 256, 448);
    g.fillStyle = '#1c7a45';
    g.fillRect(256, y + 64, 256, 44);
    g.fillStyle = '#fff';
    g.font = FONT(700, 22);
    g.fillText('NEXT TRAINS', 384, y + 87);
    g.fillStyle = '#333';
    g.font = FONT(500, 20);
    for (let k = 0; k < 9; k++) {
      g.textAlign = 'left';
      g.fillText(`${['5', '12', '19', '26', '33', '40', '47', '54', '01'][k]}`.padStart(2, '0'), 276, y + 140 + k * 40);
      g.fillText(':' + ['05', '12', '20', '27', '35', '42', '50', '57', '05'][k], 300, y + 140 + k * 40);
    }
    g.textAlign = 'center';
  }
  // backlit shelter poster (x 512..768, y 1600..2048): a generic, fictional community notice
  {
    const x = 512, y = 1600, w = 256, h = 448;
    const grd = g.createLinearGradient(x, y, x, y + h);
    grd.addColorStop(0, '#f6c445');
    grd.addColorStop(1, '#e8743b');
    g.fillStyle = grd;
    g.fillRect(x, y, w, h);
    g.fillStyle = 'rgba(255,255,255,0.22)';
    g.beginPath();
    g.arc(x + 190, y + 120, 92, 0, Math.PI * 2);
    g.fill();
    g.fillStyle = '#20302a';
    g.textAlign = 'left';
    g.textBaseline = 'alphabetic';
    g.font = FONT(800, 44);
    g.fillText('Read', x + 22, y + 250);
    g.fillText('local.', x + 22, y + 298);
    g.font = FONT(500, 19);
    g.fillText('Your neighborhood library:', x + 22, y + 350);
    g.fillText('books, music, events.', x + 22, y + 374);
    g.fillRect(x + 22, y + 398, 120, 4);
    g.font = FONT(700, 18);
    g.fillText('Free card at any branch', x + 22, y + 428);
  }
  // countdown display under the shelter roof (x 768..1024, y 1600..1664): amber LEDs on black
  {
    const x = 768, y = 1600;
    g.fillStyle = '#050403';
    g.fillRect(x, y, 256, 64);
    g.fillStyle = '#ffb02e';
    g.textBaseline = 'middle';
    g.font = FONT(700, 22, 'monospace');
    g.textAlign = 'left';
    g.fillText('Next train', x + 10, y + 17);
    g.fillText('Following', x + 10, y + 47);
    g.textAlign = 'right';
    g.fillText('2 min', x + 246, y + 17);
    g.fillText('9 min', x + 246, y + 47);
    g.textAlign = 'center';
  }
  const texture = tex(c);
  return {
    texture,
    posterUV: [512 / W, 1 - 2048 / H, 768 / W, 1 - 1600 / H],
    ledUV: [768 / W, 1 - 1664 / H, 1, 1 - 1600 / H],
    nameUV: (i) => [0, 1 - ((i + 1) * 128) / H, 1, 1 - (i * 128) / H],
    mapUV: (i) => [(i * 512) / W, 1 - (1024 + 512) / H, ((i + 1) * 512) / W, 1 - 1024 / H],
    panelUV: (k) => [[0, 1 - (1536 + 256) / H, 256 / W, 1 - 1536 / H], [256 / W, 1 - (1536 + 64) / H, 1, 1 - 1536 / H], [256 / W, 1 - (1536 + 512) / H, 512 / W, 1 - (1536 + 64) / H]][k],
  };
}
