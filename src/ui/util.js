// Small DOM / math / formatting helpers shared by the UI modules. No three.js dependency.

export const clamp = (v, a, b) => (v < a ? a : v > b ? b : v);
export const lerp = (a, b, t) => a + (b - a) * t;
export const smooth = (t) => t * t * (3 - 2 * t);
export const easeInOut = (t) => (t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2);
export const now = () => performance.now() / 1000;

/** Write text only when it changed (avoids needless style/layout invalidation). */
export function setText(el, s) {
  if (!el) return;
  s = String(s);
  if (el._wfText !== s) {
    el._wfText = s;
    el.textContent = s;
  }
}

/** Set a style property only when it changed. */
export function setStyle(el, prop, v) {
  if (!el) return;
  const k = '_wf_' + prop;
  if (el[k] !== v) {
    el[k] = v;
    el.style[prop] = v;
  }
}

export function toggleClass(el, cls, on) {
  // checks the live class list (no cache), so direct classList edits elsewhere never desync it
  if (!el) return;
  on = !!on;
  if (el.classList.contains(cls) !== on) el.classList.toggle(cls, on);
}

/** Build a DOM fragment from an HTML string and return the first element. */
export function frag(html) {
  const t = document.createElement('template');
  t.innerHTML = html.trim();
  return t.content.firstElementChild;
}

export function esc(s) {
  return String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
}

// --- geometry on {x, z} --------------------------------------------------------

export function pointInPoly(x, z, poly) {
  let inside = false;
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
    const xi = poly[i].x, zi = poly[i].z, xj = poly[j].x, zj = poly[j].z;
    if (zi > z !== zj > z && x < ((xj - xi) * (z - zi)) / (zj - zi) + xi) inside = !inside;
  }
  return inside;
}

export function distToSeg(px, pz, ax, az, bx, bz) {
  const dx = bx - ax, dz = bz - az;
  const l2 = dx * dx + dz * dz || 1e-9;
  let t = ((px - ax) * dx + (pz - az) * dz) / l2;
  t = t < 0 ? 0 : t > 1 ? 1 : t;
  const cx = ax + t * dx - px, cz = az + t * dz - pz;
  return Math.sqrt(cx * cx + cz * cz);
}

export function distToPolyline(px, pz, pts) {
  let best = Infinity;
  for (let i = 1; i < pts.length; i++) {
    const d = distToSeg(px, pz, pts[i - 1].x, pts[i - 1].z, pts[i].x, pts[i].z);
    if (d < best) best = d;
  }
  return best;
}

export function distToPolyEdge(px, pz, poly) {
  let best = Infinity;
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
    const d = distToSeg(px, pz, poly[j].x, poly[j].z, poly[i].x, poly[i].z);
    if (d < best) best = d;
  }
  return best;
}

export function polyCentroid(poly) {
  // area-weighted centroid (falls back to the vertex mean for degenerate polygons)
  let a = 0, cx = 0, cz = 0;
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
    const f = poly[j].x * poly[i].z - poly[i].x * poly[j].z;
    a += f;
    cx += (poly[j].x + poly[i].x) * f;
    cz += (poly[j].z + poly[i].z) * f;
  }
  if (Math.abs(a) < 1e-6) {
    let x = 0, z = 0;
    for (const p of poly) {
      x += p.x;
      z += p.z;
    }
    return { x: x / poly.length, z: z / poly.length };
  }
  return { x: cx / (3 * a), z: cz / (3 * a) };
}

// --- formatting -----------------------------------------------------------------

/** Distance for HUD labels. Imperial by default (feet / miles), metric optional. */
export function fmtDistance(m, units = 'imperial') {
  if (!isFinite(m)) return '';
  if (units === 'metric') {
    if (m < 1000) return `${Math.max(5, Math.round(m / 5) * 5)} m`;
    return `${(m / 1000).toFixed(1)} km`;
  }
  const ft = m * 3.28084;
  if (ft < 1000) return `${Math.max(10, Math.round(ft / 10) * 10)} ft`;
  const mi = m / 1609.344;
  return `${mi < 10 ? mi.toFixed(1) : Math.round(mi)} mi`;
}

/** 12-hour clock: { time: '4:05', ampm: 'PM' } */
export function fmtClock(hours) {
  const h = ((hours % 24) + 24) % 24;
  let hh = Math.floor(h);
  const mm = Math.floor((h - hh) * 60);
  const ampm = hh >= 12 ? 'PM' : 'AM';
  hh = hh % 12 || 12;
  return { time: `${hh}:${String(mm).padStart(2, '0')}`, ampm };
}

export function fmtMoney(n) {
  return Math.round(n).toLocaleString('en-US');
}

/** Detect a coarse-pointer (touch-first) device. */
export function isTouchDevice() {
  try {
    return matchMedia('(pointer: coarse)').matches || (navigator.maxTouchPoints > 0 && !matchMedia('(pointer: fine)').matches);
  } catch {
    return false;
  }
}
