// Polyline helpers for track work (pure, no three.js). Points are { x, z } (plus optional y).

export function cum(pts) {
  const c = [0];
  for (let i = 1; i < pts.length; i++) c.push(c[i - 1] + Math.hypot(pts[i].x - pts[i - 1].x, pts[i].z - pts[i - 1].z));
  return c;
}

/** Index i with c[i] <= s < c[i+1] (clamped) by binary search. */
export function seg(c, s) {
  let lo = 0, hi = c.length - 2;
  if (s <= 0) return 0;
  if (s >= c[c.length - 1]) return Math.max(0, c.length - 2);
  while (lo < hi) {
    const m = (lo + hi + 1) >> 1;
    if (c[m] <= s) lo = m;
    else hi = m - 1;
  }
  return lo;
}

/**
 * Sample polyline at arc length s into out { x, z, tx, tz } (tangent unit). Extrapolates linearly
 * beyond either end so callers can look a little past the ends.
 */
export function sampleAt(pts, c, s, out = {}) {
  const i = seg(c, s);
  const a = pts[i], b = pts[i + 1];
  const L = c[i + 1] - c[i] || 1;
  const u = (s - c[i]) / L;
  out.tx = (b.x - a.x) / L;
  out.tz = (b.z - a.z) / L;
  out.x = a.x + (b.x - a.x) * u;
  out.z = a.z + (b.z - a.z) * u;
  if (a.y !== undefined) out.y = a.y + (b.y - a.y) * Math.max(0, Math.min(1, u));
  return out;
}

/** Closest point on polyline: { s, d (signed, + = right of travel), x, z }. */
export function project(pts, c, x, z) {
  let best = { s: 0, d: Infinity, x: pts[0].x, z: pts[0].z, ad: Infinity };
  for (let i = 0; i < pts.length - 1; i++) {
    const a = pts[i], b = pts[i + 1];
    const dx = b.x - a.x, dz = b.z - a.z, L2 = dx * dx + dz * dz || 1;
    const u = Math.max(0, Math.min(1, ((x - a.x) * dx + (z - a.z) * dz) / L2));
    const px = a.x + dx * u, pz = a.z + dz * u;
    const ad = Math.hypot(x - px, z - pz);
    if (ad < best.ad) {
      const L = Math.sqrt(L2);
      // right normal of (tx, tz) is (-tz, tx)
      const side = (x - px) * (-dz / L) + (z - pz) * (dx / L);
      best = { s: c[i] + u * L, d: side >= 0 ? ad : -ad, ad, x: px, z: pz };
    }
  }
  return best;
}

/**
 * Round the corners of a polyline with circular fillets (radius R, clamped so a fillet never uses
 * more than 45 % of either neighbouring segment) and resample every `step` metres.
 */
export function smooth(pts, R = 60, step = 2) {
  if (pts.length < 3) return resample(pts, step);
  const out = [pts[0]];
  for (let i = 1; i < pts.length - 1; i++) {
    const p = pts[i - 1], q = pts[i], r = pts[i + 1];
    const ax = q.x - p.x, az = q.z - p.z, bx = r.x - q.x, bz = r.z - q.z;
    const la = Math.hypot(ax, az), lb = Math.hypot(bx, bz);
    if (la < 1e-3 || lb < 1e-3) continue;
    const ux = ax / la, uz = az / la, vx = bx / lb, vz = bz / lb;
    const cr = ux * vz - uz * vx, dt = ux * vx + uz * vz;
    const th = Math.atan2(cr, dt); // signed turn
    if (Math.abs(th) < 0.004) {
      out.push(q);
      continue;
    }
    let T = R * Math.tan(Math.abs(th) / 2);
    T = Math.min(T, la * 0.45, lb * 0.45);
    const r0 = T / Math.tan(Math.abs(th) / 2);
    const s0 = { x: q.x - ux * T, z: q.z - uz * T };
    // centre: left/right of travel depending on the turn sign
    const nx = th > 0 ? -uz : uz, nz = th > 0 ? ux : -ux; // toward the centre
    const cx = s0.x + nx * r0, cz = s0.z + nz * r0;
    const a0 = Math.atan2(s0.z - cz, s0.x - cx);
    const n = Math.max(2, Math.ceil((Math.abs(th) * r0) / step));
    for (let k = 0; k <= n; k++) {
      const a = a0 + (th > 0 ? 1 : -1) * Math.abs(th) * (k / n) * (th > 0 ? 1 : 1);
      out.push({ x: cx + Math.cos(a) * r0, z: cz + Math.sin(a) * r0 });
    }
  }
  out.push(pts[pts.length - 1]);
  return resample(out, step);
}

/** Resample to roughly uniform spacing (keeps both ends). */
export function resample(pts, step = 2) {
  const c = cum(pts);
  const L = c[c.length - 1];
  const n = Math.max(1, Math.round(L / step));
  const out = [];
  const t = {};
  for (let k = 0; k <= n; k++) {
    sampleAt(pts, c, (L * k) / n, t);
    out.push({ x: t.x, z: t.z });
  }
  return out;
}

/** Offset a densely sampled polyline sideways (+d = right of travel), per-vertex averaged normals. */
export function offset(pts, d) {
  const out = [];
  for (let i = 0; i < pts.length; i++) {
    const a = pts[Math.max(0, i - 1)], b = pts[Math.min(pts.length - 1, i + 1)];
    const dx = b.x - a.x, dz = b.z - a.z, L = Math.hypot(dx, dz) || 1;
    out.push({ x: pts[i].x + (-dz / L) * d, z: pts[i].z + (dx / L) * d });
  }
  return out;
}

/** Sub-polyline between arc lengths s0 < s1 (dense input), endpoints interpolated. */
export function slice(pts, c, s0, s1) {
  const out = [];
  const t = {};
  sampleAt(pts, c, s0, t);
  out.push({ x: t.x, z: t.z });
  for (let i = 0; i < pts.length; i++) if (c[i] > s0 + 1e-3 && c[i] < s1 - 1e-3) out.push({ x: pts[i].x, z: pts[i].z });
  sampleAt(pts, c, s1, t);
  out.push({ x: t.x, z: t.z });
  return out;
}

export const clamp = (v, a, b) => (v < a ? a : v > b ? b : v);
export const smoothstep = (a, b, x) => {
  const t = clamp((x - a) / (b - a), 0, 1);
  return t * t * (3 - 2 * t);
};
