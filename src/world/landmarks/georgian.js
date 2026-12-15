import * as THREE from 'three';

// Shared pieces for the Georgian and Georgian Revival campus buildings (Harvard Yard, HBS):
// brick walls with white-trimmed sash windows, cupolas with a plain arrow weathervane, gambrel
// roofs and chimneys. Everything faces +z in the caller's local frame.

/**
 * Brick wall (front at z=0, x in [-w/2, w/2], y in [0, h]) with a grid of sash windows.
 * rows: [{ y, h, arch }]; skip(c, r) leaves an opening out; extra: more holes (doors...).
 */
export function sashWall(b, w, h, brick, o) {
  const { cols, rows, ww = 1.1, margin = 1.2, skip, trim = 'whitePaint', win = 'winSash', lit = 0.4, t = 0.45, extra = [], paneTier, keystone = true } = o;
  const step = (w - margin * 2) / cols;
  const holes = [];
  rows.forEach((r, ri) => {
    for (let c = 0; c < cols; c++) {
      if (skip && skip(c, ri)) continue;
      holes.push({ x: -w / 2 + margin + step * (c + 0.5), y: r.y, w: r.w ?? ww, h: r.h, arch: r.arch });
    }
  });
  b.wall(w, h, t, [...holes, ...extra], brick);
  b.glaze(holes, win, { recess: 0.2, aoTop: 0.4, litRatio: lit, trim, keystone, paneTier });
  return holes;
}

/** Projecting brick belt course along a wall front (z=0). */
export function belt(b, w, y, brick, h = 0.3, p = 0.08) {
  b.box(w, h, p + 0.05, brick, { y0: y, z: (p - 0.05) / 2, tier: 'mid' });
}

/** Chimney stack with a corbelled cap. */
export function chimney(b, x, z, y0, h, brick, w = 1.5, d = 0.9) {
  b.box(w, h, d, brick, { x, y0, z });
  b.box(w + 0.24, 0.3, d + 0.24, brick, { x, y0: y0 + h - 0.45, z, tier: 'mid' });
  b.box(w - 0.3, 0.12, d - 0.3, 'black', { x, y0: y0 + h, z, tier: 'mid' });
}

/** Gambrel roof over a w (x) by d (z) block: steep lower slopes rising h1 over r1, flatter upper to the ridge. */
export function gambrel(b, w, d, y0, h1, r1, h2, mat) {
  const s = new THREE.Shape();
  s.moveTo(-d / 2, 0).lineTo(d / 2, 0).lineTo(d / 2 - r1, h1).lineTo(0, h1 + h2).lineTo(-d / 2 + r1, h1).lineTo(-d / 2, 0);
  b.at({ x: w / 2, y: y0, ry: Math.PI / 2 }, () => b.extrude(s, w, mat));
}

/** Plain arrow weathervane (no emblem) with compass arms, base at y. */
export function vane(b, y, s = 1) {
  b.inTier('mid', () => {
    b.cyl(0.05 * s, 1.6 * s, 'gold', { y0: y, seg: 6 });
    b.sphere(0.2 * s, 'gold', { y: y + 0.5 * s, seg: 10, rings: 6 });
    b.box(1.6 * s, 0.06 * s, 0.05 * s, 'gold', { y0: y + 1.25 * s });
    b.box(0.3 * s, 0.4 * s, 0.03 * s, 'gold', { x: -0.75 * s, y0: y + 1.1 * s });
    b.add(new THREE.ConeGeometry(0.14 * s, 0.32 * s, 4), 'gold', { x: 0.9 * s, y: y + 1.28 * s, rz: -Math.PI / 2 });
    b.box(0.9 * s, 0.04 * s, 0.04 * s, 'gold', { y0: y + 0.85 * s });
    b.box(0.04 * s, 0.04 * s, 0.9 * s, 'gold', { y0: y + 0.85 * s });
  });
}

/**
 * Georgian cupola at the current origin (base y = 0): square base of side a, an open octagonal
 * belfry with columns, a domed (or bell) roof, and a finial with the vane. Returns the top height.
 */
export function cupola(b, a, o = {}) {
  const white = o.white || 'whitePaint', roof = o.roof || 'copper', s = a / 4.4;
  b.box(a, 2.6 * s, a, white, { y0: 0 });
  b.ring(a, a, [[0, 0], [0.3 * s, 0.25 * s], [0.15 * s, 0.4 * s]], white, { y: 2.2 * s, out: true });
  b.box(a * 0.9, 0.3 * s, a * 0.9, white, { y0: 2.6 * s, tier: 'mid' });
  const rC = a * 0.37;
  for (let i = 0; i < 8; i++) {
    const ang = ((i + 0.5) / 8) * Math.PI * 2;
    b.cyl(0.13 * s, 3.0 * s, white, { x: Math.sin(ang) * rC, y0: 2.6 * s, z: Math.cos(ang) * rC, seg: 8, tier: 'mid' });
  }
  b.cyl(a * 0.28, 3.0 * s, 'louver', { y0: 2.6 * s, seg: 8 });
  b.cyl(a * 0.45, 0.5 * s, white, { y0: 5.6 * s, seg: 8 });
  const y = 6.1 * s;
  if (o.bell) b.lathe([[a * 0.43, y], [a * 0.36, y + 0.5 * s], [a * 0.3, y + 1.3 * s], [a * 0.12, y + 1.9 * s], [a * 0.05, y + 2.3 * s]], roof, { seg: 16 });
  else b.lathe([[a * 0.43, y], [a * 0.41, y + 0.6 * s], [a * 0.33, y + 1.3 * s], [a * 0.18, y + 1.9 * s], [a * 0.05, y + 2.15 * s]], roof, { seg: 16 });
  const top = y + 2.2 * s;
  vane(b, top, s);
  return top + 1.6 * s;
}
