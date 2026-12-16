import * as THREE from 'three';
import { sashWall, belt, chimney, gambrel } from './georgian.js';
import { openingPath } from './kit.js';
import { sashWindow } from './glass.js';

// Massachusetts Hall (Harvard Yard, 1720): the oldest hall in the Yard. Plain red brick, three
// storeys of small-paned sash windows under a slate gambrel roof with dormers, brick gambrel
// gables at the ends carrying paired chimneys, two doors on the Yard side with white surrounds.
// Phase 2 (Harvard Yard): nominal footprint w 32 x d 16, local +z = the Yard side (the front
// doors), +x along the hall. The builder draws no lawn or paths: the Yard ground is layout's.
// Not placed until layout publishes the site. Test-rendered (uncommitted) at the brief anchor as
// { id: 'masshall', name: 'Massachusetts Hall', pos: { x: -1822.5, z: -1699.8 }, rot: 1.31, footprint: { w: 32, d: 16 } };
// re-fit pos / rot to the published lot and its front street before committing the entry.

const W = 28, D = 11.6, H = 11.2; // eaves height
const R1 = 1.5, H1 = 2.8, H2 = 1.6; // gambrel: lower slope run and rise, upper rise

export default function build(b) {
  const L = b.lib;
  // three centuries of weather: soot in the joints, rain streaks under the eaves, splash-back over the
  // granite underpinning, the lower courses darker
  const brick = L.variant('brickOld', 'mh_brick', { rgb: [1.1, 0.88, 0.8], grime: 0.42, soilH: 2.6, splash: 0.7, splashH: 0.9, macro: 0.28, courses: 64, courseVar: 0.07, sat: 1.08 });
  L.define('mh_pipe', { color: 0x2a2724, rough: 0.55, metal: 0.4, macro: 0.05 });
  b.box(W - 0.9, H, D - 0.9, brick, { y0: 0 });
  b.solid(W, H + H1 + H2, D, { y0: 0 });
  b.ring(W, D, [[0.12, 0], [0.12, 0.55], [0, 0.62]], 'granite', { y: 0, out: true });

  // long faces: twelve bays, doors in the fourth bay from each end on the Yard side
  const rows = [{ y: 1.1, h: 2.1 }, { y: 4.5, h: 2.0 }, { y: 7.9, h: 1.9 }];
  for (const [z, ry, front] of [[D / 2, 0, true], [-D / 2, Math.PI, false]]) {
    b.at({ z, ry }, () => {
      const step = (W - 2) / 12;
      const doorX = [3, 8].map((c) => -W / 2 + 1 + step * (c + 0.5));
      const doors = front ? doorX.map((x) => ({ x, y: 0.62, w: 1.3, h: 2.6, door: true })) : [];
      sashWall(b, W, H, brick, { cols: 12, rows, ww: 1.05, margin: 1, trim: 'whitePaint', keystone: false, extra: doors, skip: (c, r) => front && r === 0 && (c === 3 || c === 8), paneTier: front ? undefined : 'mid' });
      if (front) {
        b.glaze(doors, 'door', { recess: 0.3 });
        for (const x of doorX) doorway(b, x);
      }
      belt(b, W, 3.75, brick);
      belt(b, W, 7.15, brick);
      b.aoStrip(W, 1.0, { y: H - 0.5, z: 0.02, k: 0.35 });
    });
  }
  // gambrel ends: brick gables with two windows a floor and paired chimneys
  for (const s of [-1, 1]) {
    b.at({ x: s * (W / 2), ry: (s * Math.PI) / 2 }, () => {
      sashWall(b, D - 0.9, H, brick, { cols: 2, rows, ww: 1.0, margin: 1.6, trim: 'whitePaint', keystone: false, paneTier: 'mid' });
      belt(b, D - 0.9, 3.75, brick);
      belt(b, D - 0.9, 7.15, brick);
      const g = new THREE.Shape(), d = D / 2 + 0.15;
      g.moveTo(-d, 0).lineTo(d, 0).lineTo(d - R1, H1 + 0.12).lineTo(0, H1 + H2 + 0.18).lineTo(-d + R1, H1 + 0.12).lineTo(-d, 0);
      b.extrude(g, 0.45, brick, { y: H });
      b.quad(1.0, 1.1, 'winSash', { y: H + 1.75, z: 0.02, uvRect: [0.5, 0, 1, 1], tier: 'mid' }); // attic light
    });
    for (const z of [-2.4, 2.4]) chimney(b, s * (W / 2 - 0.75), z, H - 1, H1 + H2 + 2.6, brick, 1.6, 1.0);
  }
  // white eaves cornice and the slate gambrel with dormers on both slopes
  b.ring(W, D, [[0, 0], [0.22, 0.12], [0.4, 0.32], [0.4, 0.46], [0, 0.52]], 'whitePaint', { y: H - 0.5, out: true });
  gambrel(b, W - 0.3, D + 0.7, H, H1, R1, H2, 'slate');
  b.inTier('mid', () => {
    for (const s of [-1, 1]) {
      for (let i = 0; i < 5; i++) {
        const x = -10 + i * 5;
        b.at({ x, y: H + 0.55, z: s * (D / 2 + 0.15), ry: s > 0 ? 0 : Math.PI }, () => {
          // dormer: painted cheeks, a framed front round a real six-over-six sash set in, a moulded
          // cornice under the slate gablet, lead flashing where it meets the roof
          const hl = { x: 0, y: 0.32, w: 0.92, h: 1.18 };
          b.box(1.5, 1.7, 1.3, 'whitePaint', { y0: 0, z: -0.95 });
          b.wall(1.5, 1.7, 0.14, [hl], 'whitePaint', { tint: 0xf6f4ef });
          sashWindow(b, hl, openingPath, { recess: 0.12, cols: 3, rows: 2, fw: 0.07, bw: 0.03, frame: 'whitePaint', stain: false, aoTop: 0.45 });
          b.box(1.72, 0.12, 0.2, 'whitePaint', { y0: 1.62, z: 0.04, tint: 0xe6e2da });
          b.box(1.6, 0.06, 0.12, 'whitePaint', { y0: 0.24, z: 0.05 }); // sill
          b.gable(1.9, 1.9, 0.75, 'slate', { y0: 1.74, z: -0.75, ry: Math.PI / 2 });
          b.box(1.62, 0.05, 0.3, 'mh_pipe', { y0: 0.0, z: 0.02, tint: 0x9a9a9a }); // lead apron
        });
      }
    }
  });
  // cast-iron downpipes at the four corners from the eaves gutter to the ground
  b.inTier('mid', () => {
    for (const sx of [-1, 1]) for (const sz of [-1, 1]) {
      b.cyl(0.07, H - 0.2, 'mh_pipe', { x: sx * (W / 2 - 0.35), y0: 0, z: sz * (D / 2 + 0.1), seg: 8 });
      b.box(0.5, 0.16, 0.24, 'mh_pipe', { x: sx * (W / 2 - 0.45), y0: H - 0.4, z: sz * (D / 2 + 0.12) }); // hopper head
    }
  });
  return { lod: { near: 90, mid: 600, cull: 2200 } };
}

/** White door surround: pilasters, entablature and a small pediment; two granite steps. */
function doorway(b, x) {
  b.inTier('mid', () => {
    for (const s of [-1, 1]) b.box(0.28, 2.9, 0.14, 'whitePaint', { x: x + s * 0.85, y0: 0.62, z: 0.07 });
    b.box(2.1, 0.4, 0.2, 'whitePaint', { x, y0: 3.5, z: 0.1 });
    const p = new THREE.Shape();
    p.moveTo(-1.2, 0).lineTo(1.2, 0).lineTo(0, 0.7).lineTo(-1.2, 0);
    b.extrude(p, 0.25, 'whitePaint', { x, y: 3.9, z: 0.25 });
  });
  b.box(2.4, 0.3, 1.4, 'granite', { x, y0: 0, z: 0.7 });
  b.box(2.0, 0.6, 0.7, 'granite', { x, y0: 0, z: 0.35 });
  b.solid(2.4, 0.6, 1.4, { x, y0: 0, z: 0.7 });
}
