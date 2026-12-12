import * as THREE from 'three';

// Glazed entrance doors for the institutional landmarks (museum, libraries): bronze-framed glass
// leaves with a kick panel and a barred transom, and behind them a lit vestibule (one canvas:
// warm walls under a lantern, a coffered ceiling, the inner doors, a stone floor) so a doorway in
// a deep portico reads as an open, lit entrance rather than a black hole.

let vestTex = null;

/** Register the vestibule material (lit by day too, a little sky in the glass) as `name`. */
export function vestibuleMaterial(L, name) {
  vestTex ||= vestibuleTex();
  return L.define(name, { mapTex: vestTex, emissiveMap: vestTex, emissive: 0xffffff, emIntensity: 1.0, emDay: 0.55, color: 0xffffff, rough: 0.12, metal: 0.1, envBoost: 0.7, uv: 'keep', vertexColors: false, macro: 0, skyGlass: true, skyF0: 0.05 });
}

/**
 * Double glazed door in the opening hl (x centre, y sill, w, h), its glass plane at z (the frame
 * stands just in front). o.frame: frame material; o.vest: vestibule material; o.transom: transom
 * height (0 for none).
 */
export function glazedDoor(b, hl, z, o = {}) {
  const F = o.frame || 'bronze', tH = o.transom ?? 1.4, lH = tH > 0 ? hl.h - tH - 0.16 : hl.h;
  // vestibule: the whole opening behind the glass (an arched head's corners sit inside the wall)
  b.quad(hl.w, hl.h, o.vest, { x: hl.x, y: hl.y + hl.h / 2, z: z - 0.1, uvRect: [0, 0, 1, 1] });
  if (tH > 0) {
    b.box(hl.w, 0.16, 0.14, F, { x: hl.x, y0: hl.y + lH, z });
    b.inTier('mid', () => {
      const n = Math.max(2, Math.round(hl.w / 0.7));
      for (let i = 1; i < n; i++) b.box(0.06, tH, 0.07, F, { x: hl.x - hl.w / 2 + (hl.w * i) / n, y0: hl.y + lH + 0.16, z: z - 0.03 });
      b.box(hl.w, 0.06, 0.07, F, { x: hl.x, y0: hl.y + lH + 0.16 + tH * 0.5, z: z - 0.03 });
    });
  }
  for (const s of [-1, 1]) {
    const lw = hl.w / 2 - 0.03, lx = hl.x + (s * hl.w) / 4;
    b.box(lw, 0.95, 0.09, F, { x: lx, y0: hl.y, z: z - 0.02 }); // kick panel
    for (const sx of [-1, 1]) b.box(0.13, lH, 0.09, F, { x: lx + sx * (lw / 2 - 0.065), y0: hl.y, z: z - 0.02 });
    b.box(lw, 0.13, 0.09, F, { x: lx, y0: hl.y + lH - 0.13, z: z - 0.02 });
    b.inTier('mid', () => {
      b.box(lw, 0.08, 0.09, F, { x: lx, y0: hl.y + Math.min(2.35, lH * 0.55), z: z - 0.02 }); // lock rail
      b.box(lw - 0.3, 0.6, 0.03, F, { x: lx, y0: hl.y + 0.18, z: z + 0.04, tint: 0xb0a080 }); // raised panel
      b.box(0.05, 0.9, 0.06, F, { x: hl.x + s * 0.12, y0: hl.y + 1.4, z: z + 0.06 }); // pull
    });
  }
  b.aoStrip(hl.w, 1.4, { x: hl.x, y: hl.y + hl.h, z: z + 0.1, k: 0.45 });
}

/** The vestibule behind the doors: warm plaster walls lit from a lantern, a coffered ceiling, the
 * inner glazed doors and a stone floor, as one canvas (opening-sized). */
function vestibuleTex() {
  const c = document.createElement('canvas');
  c.width = 128;
  c.height = 320;
  const g = c.getContext('2d');
  const W = c.width, H = c.height;
  const wall = g.createLinearGradient(0, 0, 0, H);
  wall.addColorStop(0, '#6e5a40');
  wall.addColorStop(0.35, '#b89a6c');
  wall.addColorStop(0.7, '#8a7252');
  wall.addColorStop(1, '#3a3026');
  g.fillStyle = wall;
  g.fillRect(0, 0, W, H);
  // the lantern's pool of light and the darker side walls
  const glow = g.createRadialGradient(W / 2, H * 0.2, 4, W / 2, H * 0.3, W * 0.9);
  glow.addColorStop(0, 'rgba(255,236,196,0.9)');
  glow.addColorStop(0.4, 'rgba(240,206,150,0.35)');
  glow.addColorStop(1, 'rgba(0,0,0,0)');
  g.fillStyle = glow;
  g.fillRect(0, 0, W, H);
  for (const [x0, x1] of [[0, W * 0.14], [W, W * 0.86]]) {
    const sh = g.createLinearGradient(x0, 0, x1, 0);
    sh.addColorStop(0, 'rgba(20,14,8,0.65)');
    sh.addColorStop(1, 'rgba(20,14,8,0)');
    g.fillStyle = sh;
    g.fillRect(Math.min(x0, x1), 0, W * 0.14, H);
  }
  // coffered ceiling band
  g.fillStyle = 'rgba(60,46,30,0.6)';
  g.fillRect(0, 0, W, H * 0.08);
  g.fillStyle = 'rgba(255,230,180,0.35)';
  for (let x = 6; x < W; x += 20) g.fillRect(x, H * 0.02, 12, H * 0.04);
  // the lantern
  g.fillStyle = 'rgba(255,244,214,1)';
  g.beginPath();
  g.ellipse(W / 2, H * 0.14, 7, 10, 0, 0, Math.PI * 2);
  g.fill();
  // inner doors: dark bronze frames round pale glazing, a transom over
  const dx0 = W * 0.2, dx1 = W * 0.8, dy0 = H * 0.36, dy1 = H * 0.93;
  g.fillStyle = '#2c241a';
  g.fillRect(dx0 - 4, dy0 - 4, dx1 - dx0 + 8, dy1 - dy0 + 4);
  g.fillStyle = 'rgba(214,196,160,0.9)';
  const lw = (dx1 - dx0) / 2;
  for (const x of [dx0, dx0 + lw]) {
    g.fillRect(x + 5, dy0 + 4, lw - 10, (dy1 - dy0) * 0.62);
  }
  g.fillStyle = '#2c241a';
  g.fillRect(dx0, dy0 + (dy1 - dy0) * 0.66, dx1 - dx0, 3);
  // stone floor: darker, with a pale reflection of the lantern
  const fl = g.createLinearGradient(0, H * 0.93, 0, H);
  fl.addColorStop(0, '#5a4a36');
  fl.addColorStop(1, '#2a2218');
  g.fillStyle = fl;
  g.fillRect(0, H * 0.93, W, H * 0.07);
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  t.anisotropy = 4;
  return t;
}
