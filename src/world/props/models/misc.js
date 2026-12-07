import * as THREE from 'three';
import { Kit, S, CH, T, surf, lathe } from '../kit.js';

// Iron park fence, construction gear, utility poles + wires, bike share, sign posts.

const iron = S.ironBlack;
const ironP = S.ironBlack;

/** Fence panel spanning x in [-1.2, 1.2] (scale x per instance), spear-top pickets on a granite curb. */
export const FENCE_PANEL = 2.4;
// variant 0: true panel (slightly uneven picket spacing); variant 1: old, repaired panel with a
// bent picket, a lost spear, a replacement picket and a sagging top rail; variant 2: a recently
// repainted panel (glossier green-black, one picket fewer). Older paint rusts at the picket feet.
const PICKET_JITTER = [0.01, -0.012, 0.006, 0.014, -0.004, -0.01, 0.012, -0.015, 0.003, 0.009, -0.007, 0.015, -0.011, 0.004, -0.002, 0.011, -0.013, 0.007];
export function buildFencePanel(lod = 0, variant = 0) {
  const k = new Kit();
  const L = FENCE_PANEL;
  const worn = variant === 1;
  const fresh = variant === 2;
  const iron = fresh ? { color: 0x1d2a23, rough: 0.28, metal: 0.08, grime: 0.4 } : ironP;
  k.boxB(L, 0.4, 0.34, surf(S.graniteBlock, { color: 0xa19e98 }), 0, -0.2, 0);
  const ry = lod === 2 ? [0.32, 1.02] : [0.3, 0.98];
  for (const y of ry) {
    if (worn && y > 0.9 && lod === 0) {
      k.box(L / 2, 0.045, 0.03, iron, -L / 4, y, 0);
      k.box(L / 2, 0.045, 0.03, iron, L / 4, y - 0.02, 0, [0, 0, -0.016]);
    } else k.box(L, 0.045, 0.03, iron, 0, y, 0);
  }
  const n = lod === 0 ? (fresh ? 17 : 18) : lod === 1 ? 12 : 8;
  const rust = surf(iron, { color: 0x3a2f28, rough: 0.7 });
  const scale = surf(ironP, { color: 0x4a3426, rough: 0.85, grime: 1.4 });
  for (let i = 0; i < n; i++) {
    const x = -L / 2 + (L / n) * (i + 0.5) + (lod === 0 ? PICKET_JITTER[i % PICKET_JITTER.length] * (variant ? 1.0 : 0.7) : 0);
    const pw = lod === 0 ? 0.022 : 0.03;
    const bent = worn && lod === 0 && i === 11;
    const replaced = worn && lod === 0 && i === 4;
    const lost = worn && lod === 0 && i === 15;
    const top = bent ? 1.238 : 1.24;
    k.box(pw, 0.98, pw, replaced ? rust : iron, x, 0.2 + 0.49, 0, bent ? [0.09, 0, 0.07] : null);
    if (lod === 0 && !fresh && (i * 7 + variant) % 3 !== 0) k.box(pw + 0.004, 0.035 + (i % 4) * 0.012, pw + 0.004, scale, x, 0.22 + (i % 4) * 0.006, 0);
    if (lost) continue;
    if (lod === 0) k.add(new THREE.ConeGeometry(0.03, 0.12, 4).rotateY(Math.PI / 4), replaced ? rust : iron, T(x - (bent ? 0.038 : 0), top, bent ? 0.049 : 0, bent ? [0.09, 0, 0.07] : null));
    else if (lod === 1) k.add(new THREE.ConeGeometry(0.035, 0.1, 3), iron, T(x, 1.22, 0));
  }
  if (lod === 0) {
    // decorative rings between the rails
    for (let i = 0; i < n - 1; i += 2) {
      const x = -L / 2 + (L / n) * (i + 1);
      k.torus(0.045, 0.008, iron, 3, 7, x, 0.38, 0, null);
    }
  }
  return k.build();
}

/** Low interlocking iron hoop edging along a lawn (2.4 m section along x, scale x per instance). */
export const HOOP_EDGE = 2.4;
export function buildHoopEdge(lod = 0) {
  const k = new Kit();
  const n = lod === 0 ? 8 : 4;
  const R = HOOP_EDGE / n;
  for (let i = 0; i < n; i++) {
    const x = -HOOP_EDGE / 2 + R * (i + 0.5);
    k.add(new THREE.TorusGeometry(R, lod === 0 ? 0.008 : 0.011, 3, lod === 0 ? 9 : 5, Math.PI), iron, T(x, -0.03, 0, null, [1, 0.42 / R, 1]));
  }
  return k.build();
}

/** Wrought-iron gate leaf (1.5 m) hinged at x = 0, extending along +x; swung open per instance. */
export function buildGateLeaf(lod = 0) {
  const k = new Kit();
  const L = 1.5;
  for (const y of [0.15, 0.55, 1.45]) k.box(L, 0.045, 0.035, iron, L / 2, y, 0);
  k.boxB(0.06, 1.7, 0.06, iron, 0.03, 0.05, 0);
  k.boxB(0.05, 1.55, 0.05, iron, L - 0.03, 0.05, 0);
  const n = lod === 0 ? 12 : 6;
  for (let i = 1; i < n; i++) {
    const x = (L / n) * i;
    const top = 1.55 + Math.sin((i / n) * Math.PI) * 0.22; // arched top line
    k.box(0.02, top - 0.12, 0.02, iron, x, 0.12 + (top - 0.12) / 2, 0);
    if (lod === 0) k.add(new THREE.ConeGeometry(0.028, 0.1, 4).rotateY(Math.PI / 4), iron, T(x, top + 0.04, 0));
  }
  if (lod === 0) for (let i = 1; i < n; i += 2) k.torus(0.07, 0.01, iron, 3, 12, (L / n) * (i + 0.5), 1.0, 0, null);
  return k.build();
}

export function buildFencePost(lod = 0) {
  const k = new Kit();
  k.boxB(0.09, 1.35, 0.09, iron, 0, 0, 0);
  k.boxB(0.13, 0.05, 0.13, iron, 0, 1.3, 0);
  if (lod === 0) {
    k.lathe([[0, 1.35], [0.05, 1.35], [0.035, 1.38], [0.055, 1.43, 1], [0.035, 1.48], [0.0, 1.52]], iron, 10);
  } else k.sphere(0.05, iron, 6, 4, 0, 1.42);
  return k.build();
}

/** Square-section moulding: a lathe profile ([half-width, y]) turned with four flat faces. */
function squareLathe(profile) {
  const g = lathe(profile.map(([r, y]) => [r * Math.SQRT2, y]), 4).rotateY(Math.PI / 4).toNonIndexed();
  g.deleteAttribute('normal');
  g.computeVertexNormals();
  return g;
}

/** Granite gate pier (park entrances): rusticated shaft with channelled joints, moulded base and
 *  cornice cap, low pyramid top with a ball finial, bronze tablets on the faces. */
export function buildGatePillar(lod = 0) {
  const k = new Kit();
  const g = surf(S.graniteBlock, { color: 0xaaa69f, grime: 2.6 });
  const trim = surf(S.granite, { color: 0xb3afa7 });
  const dark = surf(S.graniteDark, { color: 0x75726d, grime: 2.8 });
  k.boxB(0.86, 0.3, 0.86, dark, 0, -0.15, 0); // footing, weathered where it meets the ground
  if (lod === 0) k.add(squareLathe([[0.4, 0.15], [0.4, 0.21], [0.37, 0.24], [0.355, 0.26], [0.33, 0.27], [0.33, 0.3]]), trim);
  else k.boxB(0.74, 0.15, 0.74, trim, 0, 0.15, 0);
  // rusticated shaft: course blocks proud of a recessed core, the joints read as channels
  k.boxB(0.58, 1.75, 0.58, dark, 0, 0.3, 0);
  const courses = [0.36, 0.3, 0.36, 0.3, 0.33];
  let y = 0.3;
  for (let i = 0; i < courses.length; i++) {
    const hgt = courses[i] - 0.03;
    const wv = i % 2 ? 0.63 : 0.65;
    // drafted margin: a slim chamfer round each block face
    if (lod === 0) k.add(squareLathe([[wv / 2 - 0.015, y + 0.015], [wv / 2, y + 0.035], [wv / 2, y + hgt - 0.005], [wv / 2 - 0.015, y + hgt + 0.015]]), g);
    else k.boxB(wv, hgt, wv, g, 0, y + 0.015, 0);
    y += courses[i];
  }
  // cornice: cyma moulding and fascia, low pyramid cap, necked ball finial
  if (lod === 0) k.add(squareLathe([[0.31, 2.05], [0.34, 2.07], [0.36, 2.09], [0.39, 2.12], [0.43, 2.14], [0.44, 2.16], [0.44, 2.25], [0.42, 2.26]]), trim);
  else k.boxB(0.84, 0.21, 0.84, trim, 0, 2.05, 0);
  k.add(new THREE.ConeGeometry(0.58, 0.2, 4).rotateY(Math.PI / 4), trim, T(0, 2.36, 0));
  k.lathe([[0, 2.42], [0.1, 2.42], [0.1, 2.46], [0.07, 2.49], [0.06, 2.53], [0.08, 2.56], [0, 2.56]], trim, lod === 0 ? 10 : 6);
  k.sphere(0.14, trim, lod === 0 ? 14 : 8, lod === 0 ? 10 : 6, 0, 2.69);
  if (lod === 0) {
    const bronze = surf(S.darkSteel, { color: 0x4e4a32, rough: 0.45, metal: 0.7, grime: 1.2 });
    const raised = surf(bronze, { color: 0x857c52 });
    for (const sz of [-1, 1]) {
      k.box(0.36, 0.24, 0.02, bronze, 0, 1.47, sz * 0.335);
      k.box(0.3, 0.02, 0.012, raised, 0, 1.53, sz * 0.346);
      k.box(0.24, 0.015, 0.012, raised, 0, 1.47, sz * 0.346);
      k.box(0.28, 0.015, 0.012, raised, 0, 1.42, sz * 0.346);
    }
  }
  return k.build();
}

/** Curbside pile of tied plastic trash bags (about 1.2 x 0.8 m). */
export function buildTrashBags(lod = 0) {
  const k = new Kit();
  // x, z, radius, color, seed, lean
  // a fuller pile (about 1.4 x 0.95 m) so it keeps a readable silhouette at 10-15 m: big black
  // contractor bags, a white kitchen bag and a blue recycling bag
  const bags = [
    [-0.4, 0.04, 0.42, 0x1f2227, 0.0, 0.12], [0.12, -0.12, 0.46, 0x24272c, 1.1, -0.08], [0.6, 0.12, 0.34, 0xe6e6de, 2.3, 0.2],
    [-0.08, 0.34, 0.34, 0x1b1d21, 3.4, -0.15], [0.34, 0.4, 0.3, 0x2f5c8e, 4.6, 0.1], [-0.62, 0.42, 0.27, 0x22252a, 5.2, 0.18],
  ];
  const n = lod === 0 ? bags.length : 4;
  for (let b = 0; b < n; b++) {
    const [x, z, r, col, seed, lean] = bags[b];
    const g = new THREE.SphereGeometry(r, lod === 0 ? 22 : 10, lod === 0 ? 16 : 7);
    const p = g.attributes.position;
    for (let i = 0; i < p.count; i++) {
      const vx = p.getX(i), vy = p.getY(i), vz = p.getZ(i);
      const u = vy / r; // -1 bottom .. 1 top
      const a = Math.atan2(vz, vx);
      // sack: wide settled bottom, shoulders gathered into the neck in pinched pleats
      const taper = u > 0.3 ? 1 - Math.pow((u - 0.3) / 0.7, 1.45) * 0.88 : 1 + (0.3 - u) * 0.14;
      const pleat = u > 0.2 ? 0.11 * Math.pow((u - 0.2) / 0.8, 0.8) * (Math.abs(Math.sin(a * 4 + seed)) - 0.5) : 0;
      // stretched film: sharp folds where the contents press out, softer dents between
      const fold = 0.06 * (1 - Math.abs(Math.sin(a * 3 + seed * 1.7 + u * 2.2))) * (1 - u * u);
      const dent = 0.035 * Math.sin(a * 7 + seed * 3.1) * Math.sin(u * 5.5 + seed) + 0.03 * Math.sin(vy * 23 + a * 2 + seed);
      const k2 = taper * (1 + pleat - fold + dent);
      const yy = (u < -0.55 ? -0.55 * r + (vy + 0.55 * r) * 0.35 : vy) * 1.05;
      p.setXYZ(i, vx * k2, yy, vz * k2);
    }
    g.computeVertexNormals();
    // glossy polyethylene (white kitchen bags are matte-er)
    // (glossy film catches the sky along its folds)
    const bag = col > 0xc00000 ? { color: col, rough: 0.38, metal: 0, grime: 0.35 } : { color: col, rough: 0.12, metal: 0.05, grime: 0.15, ch: CH.FILM };
    const base = r * 0.55;
    k.add(g, bag, T(x, base, z, [lean, seed, lean * 0.5]));
    // gathered neck, knot and two tie ears
    const ny = base + r * 1.06, nx = x + lean * r * 0.9;
    k.add(new THREE.CylinderGeometry(r * 0.06, r * 0.13, r * 0.22, lod === 0 ? 8 : 5), bag, T(nx, ny, z, [lean, 0, 0]));
    k.add(new THREE.SphereGeometry(r * 0.11, lod === 0 ? 8 : 5, lod === 0 ? 6 : 4), bag, T(nx + lean * r * 0.15, ny + r * 0.16, z, [lean, seed, 0], [1.25, 0.8, 1]));
    if (lod === 0) {
      for (const s of [-1, 1]) {
        const ear = new THREE.ConeGeometry(r * 0.1, r * 0.42, 5).scale(1, 1, 0.35);
        k.add(ear, bag, T(nx + lean * r * 0.2 + s * r * 0.14, ny + r * 0.3, z + s * r * 0.03, [lean + s * 0.25, seed + s, s * 1.05]));
      }
    }
  }
  return k.build();
}

/** Generic bronze standing figure in a frock coat on a granite plinth; faces -z. */
export const STATUE = { plinth: 2.05 };
export function buildStatue(lod = 0) {
  let k = new Kit();
  const hi = lod === 0;
  const seg = hi ? 20 : 8;
  const g = surf(S.graniteBlock, { color: 0xa8a49c, grime: 4.6 });
  const trim = surf(S.granite, { color: 0xb2aea6 });
  const dark = surf(S.graniteDark, { color: 0x77736d, grime: 2.8 });
  // stepped granite base in a ring of low curbing, die with sunk panels, moulded cornice
  k.boxB(3.1, 0.12, 3.1, surf(S.granite, { color: 0x8f8b84 }), 0, -0.06, 0); // paved surround
  k.boxB(2.3, 0.2, 2.3, dark, 0, -0.05, 0);
  k.boxB(1.9, 0.3, 1.9, dark, 0, 0.0, 0);
  k.boxB(1.6, 0.16, 1.6, trim, 0, 0.25, 0);
  k.boxB(1.3, 1.36, 1.3, g, 0, 0.41, 0);
  {
    // sunk die panels with a raised fillet, kept at mid range so the pedestal never reads as a block
    const sunk = surf(S.graniteBlock, { color: 0x8a867f, grime: 4.6 });
    for (const [x, z, w, d] of [[0, 0.656, 0.95, 0.02], [0, -0.656, 0.95, 0.02], [0.656, 0, 0.02, 0.95], [-0.656, 0, 0.02, 0.95]]) {
      k.box(w, 0.95, d, sunk, x, 1.09, z);
      if (hi) {
        const fw = w > 0.5 ? 1.03 : 0.035, fd = d > 0.5 ? 1.03 : 0.035;
        for (const yy of [0.59, 1.59]) k.box(fw, 0.04, fd, trim, x * 1.02, yy, z * 1.02);
      }
    }
    // corner pilaster strips and a bed moulding under the cornice
    for (const sx of [-1, 1]) for (const sz of [-1, 1]) k.boxB(0.1, 1.36, 0.1, trim, sx * 0.62, 0.41, sz * 0.62);
    k.boxB(1.4, 0.06, 1.4, trim, 0, 1.71, 0);
  }
  k.boxB(1.52, 0.12, 1.52, trim, 0, 1.77, 0);
  k.boxB(1.42, 0.16, 1.42, trim, 0, 1.89, 0);
  // weathered bronze: green-black with verdigris on the upper surfaces (reads against bark)
  const bronze = { color: 0x3b4a3f, rough: 0.45, metal: 0.6, grime: 0.9 };
  const patina = { color: 0x6a9a82, rough: 0.55, metal: 0.3, grime: 0.8 };
  k.box(0.62, 0.4, 0.03, { color: 0x5b4e2e, rough: 0.4, metal: 0.75, grime: 0.7 }, 0, 1.1, -0.68); // bronze tablet
  // the figure is modelled at life size from its own base and set on the pedestal heroically scaled
  const pedestal = k;
  k = new Kit();
  const y0 = 0;
  k.boxB(0.75, 0.08, 0.6, bronze, 0, y0, 0); // bronze base slab
  // legs and shoes
  for (const sx of [-1, 1]) {
    k.cyl(0.075, 0.085, 0.62, bronze, hi ? 10 : 6, sx * 0.11, y0 + 0.08, sx * 0.04);
    k.box(0.12, 0.08, 0.26, bronze, sx * 0.11, y0 + 0.12, sx * 0.04 - 0.06);
  }
  // frock coat (lathe) with patina streaks on the shoulders
  k.lathe([[0.27, y0 + 0.62], [0.25, y0 + 0.75], [0.2, y0 + 1.05], [0.19, y0 + 1.2], [0.22, y0 + 1.4], [0.24, y0 + 1.5, 1], [0.16, y0 + 1.6], [0.07, y0 + 1.64]], bronze, seg);
  k.lathe([[0.22, y0 + 1.36], [0.245, y0 + 1.47, 1], [0.17, y0 + 1.58], [0.0, y0 + 1.62]], patina, seg);
  // head on a collar
  k.cyl(0.06, 0.07, 0.08, bronze, hi ? 10 : 6, 0, y0 + 1.62);
  k.sphere(0.115, bronze, hi ? 14 : 8, hi ? 10 : 6, 0, y0 + 1.8, -0.01, [0.92, 1.08, 1]);
  k.sphere(0.118, patina, hi ? 12 : 6, hi ? 6 : 4, 0, y0 + 1.84, 0.01, [0.95, 0.6, 1]);
  // one arm at the side, one across the chest holding a rolled document
  const V = (x, y, z) => new THREE.Vector3(x, y, z);
  k.rod(V(0.24, y0 + 1.48, 0), V(0.29, y0 + 1.1, 0.02), 0.06, bronze, hi ? 8 : 5);
  k.rod(V(0.29, y0 + 1.1, 0.02), V(0.27, y0 + 0.86, -0.02), 0.05, bronze, hi ? 8 : 5);
  k.rod(V(-0.24, y0 + 1.48, 0), V(-0.24, y0 + 1.16, -0.1), 0.06, bronze, hi ? 8 : 5);
  k.rod(V(-0.24, y0 + 1.16, -0.1), V(0.02, y0 + 1.24, -0.2), 0.05, bronze, hi ? 8 : 5);
  k.add(new THREE.CylinderGeometry(0.035, 0.035, 0.34, hi ? 8 : 5).rotateZ(Math.PI / 2 - 0.3), patina, T(0.08, y0 + 1.27, -0.22));
  pedestal.merge(k, T(0, STATUE.plinth, 0, null, 1.3));
  return pedestal.build();
}

export function buildCone(lod = 0) {
  const k = new Kit();
  const o = surf(S.orange, { color: 0xf2581b, rough: 0.6 });
  const w = surf(S.white, { color: 0xf1f1ee, rough: 0.3 });
  const rub = surf(S.rubber, { color: 0x262624, rough: 0.9, grime: 0.9 });
  const seg = lod === 0 ? 16 : 7;
  // moulded rubber base: an octagon with a bevelled rim and a raised collar round the cone foot
  k.add(lathe([[0, 0], [0.2, 0], [0.205, 0.01], [0.198, 0.024], [0.18, 0.032], [0.165, 0.033], [0.165, 0.045], [0, 0.045]], 8).rotateY(Math.PI / 8), rub);
  k.add(new THREE.CylinderGeometry(0.15, 0.162, 0.045, seg, 1, true).translate(0, 0.055, 0), rub);
  k.add(new THREE.CylinderGeometry(0.035, 0.15, 0.68, seg, 1, true).translate(0, 0.39, 0), o);
  k.cyl(0.03, 0.036, 0.02, o, seg, 0, 0.72);
  if (lod === 0) {
    k.add(new THREE.CylinderGeometry(0.084, 0.1, 0.12, seg, 1, true).translate(0, 0.45, 0).scale(1.02, 1, 1.02), w);
    k.add(new THREE.CylinderGeometry(0.06, 0.07, 0.07, seg, 1, true).translate(0, 0.605, 0).scale(1.03, 1, 1.03), w);
  }
  return k.build();
}

/** Orange-and-white channelizer drum. */
export function buildDrum(lod = 0) {
  const k = new Kit();
  const seg = lod === 0 ? 18 : 8;
  k.cyl(0.36, 0.36, 0.08, S.rubber, seg, 0, 0);
  const bands = [0xf2581b, 0xf2f2ef, 0xf2581b, 0xf2f2ef, 0xf2581b];
  for (let i = 0; i < 5; i++) k.add(new THREE.CylinderGeometry(0.27 - i * 0.004, 0.28 - i * 0.004, 0.17, seg, 1, i > 0).translate(0, 0.16 + i * 0.17, 0), { color: bands[i], rough: i % 2 ? 0.3 : 0.6, grime: 0.6 });
  k.cyl(0.25, 0.26, 0.04, surf(S.orange, { color: 0xf2581b }), seg, 0, 0.92);
  k.cyl(0.05, 0.08, 0.06, surf(S.orange, { color: 0xf2581b }), 8, 0, 0.96);
  return k.build();
}

/** Type III barricade: two A-frame legs, three boards (striped faces via sign instances). */
export const BARRICADE = { w: 1.9, boards: [0.45, 0.85, 1.25], boardH: 0.2 };
export function buildBarricade() {
  const k = new Kit();
  const leg = surf(S.galv, { color: 0xb8bcbd });
  for (const sx of [-1, 1]) {
    const x = sx * (BARRICADE.w / 2 - 0.25);
    k.bar(new THREE.Vector3(x, 0, -0.35), new THREE.Vector3(x, 1.38, 0), 0.05, 0.035, leg);
    k.bar(new THREE.Vector3(x, 0, 0.35), new THREE.Vector3(x, 1.38, 0), 0.05, 0.035, leg);
    k.boxB(0.12, 0.06, 0.8, S.rubber, x, 0, 0);
  }
  for (const y of BARRICADE.boards) k.box(BARRICADE.w, BARRICADE.boardH, 0.025, S.white, 0, y, 0);
  return k.build();
}

/** Folding sign stand for the 48-inch diamond "road work ahead" sign (face centred at y 1.45),
 *  with a pair of orange flags on the top corner. */
export const SIGN_STAND = { y: 1.45, size: 1.2 };
export function buildSignStand() {
  const k = new Kit();
  const m = surf(S.galv, { color: 0xb0b4b5 });
  k.bar(new THREE.Vector3(-0.42, 0, -0.34), new THREE.Vector3(0, 0.82, 0), 0.032, 0.032, m);
  k.bar(new THREE.Vector3(0.42, 0, -0.34), new THREE.Vector3(0, 0.82, 0), 0.032, 0.032, m);
  k.bar(new THREE.Vector3(0, 0, 0.5), new THREE.Vector3(0, 0.82, 0), 0.032, 0.032, m);
  k.box(0.045, 1.95, 0.035, m, 0, 0.98, 0.02);
  k.box(0.9, 0.035, 0.03, m, 0, SIGN_STAND.y, 0.03);
  for (const x of [-0.42, 0.42]) k.boxB(0.16, 0.05, 0.16, S.rubber, x, 0, -0.34);
  k.boxB(0.16, 0.05, 0.16, S.rubber, 0, 0, 0.5);
  const flag = surf(S.orange, { color: 0xff6a1a, rough: 0.7 });
  for (const sx of [-1, 1]) {
    k.bar(new THREE.Vector3(0, 1.98, 0.03), new THREE.Vector3(sx * 0.28, 2.38, 0.03), 0.012, 0.012, m);
    k.box(0.26, 0.2, 0.006, flag, sx * 0.36, 2.36, 0.03, [0, 0, sx * -0.95]);
  }
  return k.build();
}

/** Trailer-mounted arrow board: two-wheel trailer, mast and a lamp matrix showing a merge-left
 *  arrow (towards local +x as seen by drivers approaching the -z face). */
export function buildArrowBoard(lod = 0) {
  const k = new Kit();
  const paint = surf(S.yellow, { color: 0xe39a1a, rough: 0.5, grime: 1.3 });
  const blk = surf(S.darkSteel, { color: 0x1c1e20, rough: 0.6, metal: 0.2 });
  const tire = S.rubber;
  const seg = lod === 0 ? 14 : 7;
  // chassis, fenders and axle
  k.box(1.25, 0.28, 1.5, paint, 0, 0.62, 0);
  for (const sx of [-1, 1]) {
    k.add(new THREE.CylinderGeometry(0.3, 0.3, 0.18, seg).rotateZ(Math.PI / 2), tire, T(sx * 0.73, 0.3, 0.1));
    k.add(new THREE.CylinderGeometry(0.17, 0.17, 0.19, 8).rotateZ(Math.PI / 2), surf(S.galv, { color: 0xb5b8b8 }), T(sx * 0.73, 0.3, 0.1));
    k.box(0.24, 0.04, 0.72, paint, sx * 0.73, 0.64, 0.1);
    // stabiliser jacks at the corners
    for (const sz of [-1, 1]) {
      k.box(0.06, 0.48, 0.06, blk, sx * 0.55, 0.3, sz * 0.62);
      k.boxB(0.16, 0.02, 0.16, blk, sx * 0.55, 0, sz * 0.62);
    }
  }
  // tongue with a jack stand, towing eye downstream (+z)
  k.bar(new THREE.Vector3(-0.4, 0.55, 0.75), new THREE.Vector3(0, 0.5, 1.85), 0.07, 0.07, paint);
  k.bar(new THREE.Vector3(0.4, 0.55, 0.75), new THREE.Vector3(0, 0.5, 1.85), 0.07, 0.07, paint);
  k.cyl(0.03, 0.03, 0.5, blk, 6, 0, 0.0, 1.6);
  k.add(new THREE.TorusGeometry(0.06, 0.018, 5, 10), blk, T(0, 0.5, 1.92, [Math.PI / 2, 0, 0]));
  // battery box, mast and the board
  k.box(0.7, 0.32, 0.5, blk, 0, 0.92, 0.3);
  for (const sx of [-1, 1]) k.boxB(0.08, 1.85, 0.08, paint, sx * 0.16, 0.76, -0.3);
  const by = 2.95, bw = 2.4, bh = 1.2;
  k.box(bw, bh, 0.1, blk, 0, by, -0.36);
  k.box(bw + 0.06, 0.05, 0.14, paint, 0, by + bh / 2, -0.36);
  k.box(bw + 0.06, 0.05, 0.14, paint, 0, by - bh / 2, -0.36);
  // lamp matrix: lit amber lamps on the arrow, dark lamps elsewhere, each under a little hood
  const lit = surf(S.white, { color: 0xff9a10, ch: CH.SCREEN, rough: 0.2, grime: 0 });
  const off = surf(S.darkSteel, { color: 0x151515, rough: 0.3, metal: 0.1, grime: 0.3 });
  const arrow = new Set();
  for (let c = 1; c <= 11; c++) arrow.add(`${c},2`);
  arrow.add('10,1').add('10,3').add('9,0').add('9,4');
  const cols = 13, rows = 5;
  for (let c = 0; c < cols; c++) {
    for (let r = 0; r < rows; r++) {
      const on = arrow.has(`${c},${r}`);
      if (lod > 0 && !on) continue;
      const x = -bw / 2 + 0.17 + (c * (bw - 0.34)) / (cols - 1), yy = by - bh / 2 + 0.18 + (r * (bh - 0.36)) / (rows - 1);
      k.add(new THREE.CylinderGeometry(0.055, 0.055, 0.03, lod === 0 ? 10 : 6).rotateX(Math.PI / 2), on ? lit : off, T(x, yy, -0.42));
      if (lod === 0) k.add(new THREE.CylinderGeometry(0.075, 0.075, 0.09, 8, 1, true, Math.PI / 2, Math.PI).rotateX(Math.PI / 2), blk, T(x, yy + 0.005, -0.46));
    }
  }
  // solar panel on top of the board
  k.box(1.1, 0.04, 0.62, surf(S.glassDark, { color: 0x1b2a44 }), 0, by + bh / 2 + 0.25, -0.2, [-0.5, 0, 0]);
  k.bar(new THREE.Vector3(0, by + bh / 2, -0.36), new THREE.Vector3(0, by + bh / 2 + 0.24, -0.25), 0.04, 0.04, blk);
  return k.build();
}

/** Steel road plate over a trench (2.4 x 1.3 m) with cold-patch asphalt ramps along its edges. */
export function buildRoadPlate() {
  const k = new Kit();
  const steel = { color: 0x5f5b55, rough: 0.6, metal: 0.55, grime: 1.6 };
  const patch = { color: 0x1e1f1f, rough: 0.95, metal: 0, grime: 0.8 };
  k.boxB(1.3, 0.028, 2.4, steel, 0, 0.0, 0);
  // lifting holes and weld beads
  for (const sz of [-1, 1]) k.cyl(0.035, 0.035, 0.03, { color: 0x111111, rough: 1, grime: 0 }, 8, 0, 0.002, sz * 1.0);
  k.box(1.2, 0.006, 0.02, surf(steel, { color: 0x77706a }), 0, 0.03, 0);
  // ramps: wedges from the plate edge down to the road
  const wedge = (len, x, z, ry) => {
    const sh = new THREE.Shape();
    sh.moveTo(0, 0);
    sh.lineTo(0.16, 0);
    sh.lineTo(0, 0.03);
    sh.closePath();
    k.extrude(sh, len, patch, T(x, 0, z, [0, ry, 0]));
  };
  wedge(2.4, 0.65, 0, 0);
  wedge(2.4, -0.65, 0, Math.PI);
  wedge(1.3, 0, 1.2, -Math.PI / 2);
  wedge(1.3, 0, -1.2, Math.PI / 2);
  return k.build();
}

/** Mini excavator (about 1.4 m wide): tracks and dozer blade, an upper structure slewed a little
 *  off the track line with the engine hood on one side, the cab on the other and a bent boom, stick
 *  and bucket between them reaching forward (local -z) to the ground. */
export function buildExcavator(lod = 0) {
  const k = new Kit();
  const paint = surf(S.yellow, { color: 0xe2a917, rough: 0.45, grime: 1.5 });
  const blk = surf(S.darkSteel, { color: 0x262829, rough: 0.6, metal: 0.3, grime: 1.2 });
  const glass = surf(S.glassDark, { color: 0x2b3a40 });
  const chrome = surf(S.steel, { color: 0xc8c8c4 });
  const seg = lod === 0 ? 12 : 6;
  // tracks with idler / sprocket ends and a dozer blade at the rear
  for (const sx of [-1, 1]) {
    k.box(0.3, 0.36, 1.45, blk, sx * 0.55, 0.18, 0);
    for (const sz of [-0.72, 0.72]) k.add(new THREE.CylinderGeometry(0.18, 0.18, 0.3, seg).rotateZ(Math.PI / 2), blk, T(sx * 0.55, 0.18, sz));
    if (lod === 0) for (let i = 0; i < 4; i++) k.add(new THREE.CylinderGeometry(0.07, 0.07, 0.32, 8).rotateZ(Math.PI / 2), surf(S.galv, { color: 0x6c6e6e }), T(sx * 0.55, 0.1, -0.45 + i * 0.3));
  }
  k.box(0.8, 0.22, 1.2, blk, 0, 0.28, 0);
  k.box(1.4, 0.34, 0.1, paint, 0, 0.22, 0.98);
  k.bar(new THREE.Vector3(-0.3, 0.3, 0.6), new THREE.Vector3(-0.3, 0.33, 0.94), 0.08, 0.08, paint);
  k.bar(new THREE.Vector3(0.3, 0.3, 0.6), new THREE.Vector3(0.3, 0.33, 0.94), 0.08, 0.08, paint);
  k.cyl(0.42, 0.42, 0.1, blk, seg, 0, 0.4);
  // upper structure (slewed below): deck, rounded counterweight, engine hood with louvres and stack
  const u = new Kit();
  u.box(1.2, 0.14, 1.25, paint, 0, 0.57, 0.1);
  u.add(new THREE.CylinderGeometry(0.6, 0.6, 0.46, seg, 1, false, -Math.PI / 2, Math.PI), paint, T(0, 0.73, 0.72, null, [1, 1, 0.42]));
  u.box(0.52, 0.4, 0.95, paint, -0.33, 0.84, 0.25);
  u.box(0.5, 0.04, 0.9, surf(paint, { color: 0xd39c12 }), -0.33, 1.06, 0.25);
  if (lod === 0) for (let i = 0; i < 5; i++) u.box(0.01, 0.035, 0.5, blk, -0.595, 0.7 + i * 0.06, 0.32);
  u.cyl(0.035, 0.04, 0.32, blk, 8, -0.48, 1.08, 0.55); // exhaust stack
  // cab: lower body, framed glazing on four posts, roof with a drip edge, door handle, seat
  const cx = 0.28, cw = 0.66, cz0 = -0.5, cz1 = 0.42, cy0 = 0.95, cy1 = 1.9;
  const czm = (cz0 + cz1) / 2, cd = cz1 - cz0;
  u.box(cw, 0.31, cd, paint, cx, 0.79, czm);
  for (const [x, z] of [[cx - cw / 2 + 0.03, cz0 + 0.03], [cx + cw / 2 - 0.03, cz0 + 0.03], [cx - cw / 2 + 0.03, cz1 - 0.03], [cx + cw / 2 - 0.03, cz1 - 0.03]]) {
    u.boxB(0.055, cy1 - cy0, 0.055, blk, x, cy0, z);
  }
  u.box(cw - 0.08, cy1 - cy0 - 0.06, 0.02, glass, cx, (cy0 + cy1) / 2, cz0 + 0.03); // windscreen
  u.box(cw - 0.08, cy1 - cy0 - 0.06, 0.02, glass, cx, (cy0 + cy1) / 2, cz1 - 0.03);
  for (const sx of [-1, 1]) u.box(0.02, cy1 - cy0 - 0.06, cd - 0.08, glass, cx + sx * (cw / 2 - 0.03), (cy0 + cy1) / 2, czm);
  u.box(cw + 0.08, 0.07, cd + 0.1, paint, cx, cy1 + 0.035, czm - 0.02);
  u.box(cw + 0.02, 0.03, cd + 0.04, blk, cx, cy1 - 0.005, czm - 0.02);
  if (lod === 0) {
    u.box(0.012, 0.03, cd - 0.1, blk, cx + cw / 2 - 0.02, 1.35, czm); // door rail
    u.box(0.02, 0.025, 0.12, chrome, cx + cw / 2 - 0.005, 1.3, cz0 + 0.18); // handle
    u.box(0.02, 0.6, 0.02, blk, cx + cw / 2 - 0.02, 1.25, cz0 + 0.32); // door frame
    u.box(0.4, 0.08, 0.38, blk, cx, 1.1, czm + 0.08); // seat
    u.box(0.4, 0.4, 0.07, blk, cx, 1.34, czm + 0.26);
    u.box(0.05, 0.05, 0.05, surf(S.orange, { color: 0xff8a10, ch: CH.SCREEN }), cx, cy1 + 0.1, czm + 0.3); // beacon
  }
  // bent boom on a swing bracket, stick with its heel, rams and hoses, bucket with teeth
  const V = (x, y, z) => new THREE.Vector3(x, y, z);
  const bx = -0.22;
  u.box(0.3, 0.36, 0.24, paint, bx, 0.75, -0.6);
  const pv = V(bx, 0.82, -0.66), elbow = V(bx, 1.78, -1.05), knee = V(bx, 2.24, -1.72), wrist = V(bx, 0.5, -2.3);
  const heel = knee.clone().add(knee.clone().sub(wrist).normalize().multiplyScalar(0.28));
  u.bar(pv, elbow, 0.16, 0.24, paint);
  u.bar(elbow, knee, 0.15, 0.2, paint);
  u.bar(heel, wrist, 0.12, 0.15, paint);
  u.bar(V(bx, 0.92, -0.74), V(bx, 1.62, -1.12), 0.075, 0.075, chrome); // boom ram
  u.bar(V(bx, 1.95, -1.02), heel.clone().add(V(0, 0.02, 0.02)), 0.065, 0.065, chrome); // stick ram
  u.bar(knee.clone().lerp(wrist, 0.25).add(V(0, 0.02, 0.1)), wrist.clone().add(V(0, 0.08, 0.06)), 0.055, 0.055, chrome); // bucket ram
  if (lod === 0) {
    const hose = surf(S.rubber, { color: 0x161616 });
    for (const sx of [-1, 1]) {
      u.bar(V(bx + sx * 0.1, 0.9, -0.8), V(bx + sx * 0.1, 1.86, -1.05), 0.025, 0.025, hose);
      u.bar(V(bx + sx * 0.1, 1.86, -1.05), V(bx + sx * 0.09, 2.3, -1.72), 0.025, 0.025, hose);
    }
  }
  const bucket = new THREE.Shape();
  bucket.moveTo(0, 0);
  bucket.lineTo(0.42, 0.04);
  bucket.lineTo(0.38, 0.32);
  bucket.quadraticCurveTo(0.05, 0.42, 0, 0.2);
  bucket.closePath();
  u.extrude(bucket, 0.5, blk, T(bx, 0.02, -2.18, [0, Math.PI / 2, 0]));
  if (lod === 0) for (let i = 0; i < 4; i++) u.box(0.04, 0.03, 0.08, blk, bx - 0.18 + i * 0.12, 0.03, -2.62);
  k.merge(u, T(0, 0, 0, [0, -0.3, 0]));
  return k.build();
}

/** Spoil heap of dug earth and broken asphalt beside an excavation (about 2.1 x 1.5 m), spread
 *  low at the foot, lumpy on top. */
export function buildSpoilPile(lod = 0) {
  const k = new Kit();
  const R = 1.05;
  const g = new THREE.SphereGeometry(R, lod === 0 ? 28 : 10, lod === 0 ? 12 : 5, 0, Math.PI * 2, 0, Math.PI / 2);
  const p = g.attributes.position;
  for (let i = 0; i < p.count; i++) {
    const x = p.getX(i), y = p.getY(i), z = p.getZ(i);
    const n = 1 + 0.16 * Math.sin(x * 6.1 + z * 3.3) * Math.cos(z * 5.7 - x * 2.1) + 0.08 * Math.sin(x * 19 + z * 13) + 0.04 * Math.sin(x * 41 - z * 37);
    const foot = 1 + 0.22 * (1 - y / R) ** 2; // slumped toe
    p.setXYZ(i, x * n * foot, y * 0.5 * n, z * 0.72 * n * foot);
  }
  g.deleteAttribute('normal');
  g.computeVertexNormals();
  k.add(g, { color: 0x75614a, rough: 1, metal: 0, grime: 1.6 });
  if (lod === 0) {
    const chunks = [[0.45, 0.36, -0.25, 0.3], [-0.4, 0.38, 0.15, 1.2], [0.08, 0.5, 0.22, 2.1], [-0.78, 0.14, -0.34, 0.7], [0.86, 0.12, 0.32, 2.6], [0.2, 0.2, -0.62, 1.7], [-0.15, 0.28, 0.5, 0.2]];
    for (const [x, y, z, r] of chunks) k.box(0.3, 0.07, 0.22, { color: 0x232425, rough: 0.95, grime: 0.6 }, x, y, z, [0.4, r, 0.25]);
    for (let i = 0; i < 16; i++) {
      const a = i * 2.39, rr = 0.25 + (i % 4) * 0.22;
      k.add(new THREE.DodecahedronGeometry(0.05 + (i % 3) * 0.03), surf(S.granite, { color: 0x8d8a84 }), T(Math.cos(a) * rr, 0.45 - rr * 0.38, Math.sin(a) * rr * 0.72, [a, a * 0.7, 0]));
    }
  }
  return k.build();
}

/** Wooden utility pole: crossarm along x (wires run along z), cobra-head light reaching over -x.
 *  variant 1 adds a transformer can. */
export const UTIL = { h: 10.2, armY: 9.6, wires: [[-1.05, 9.72], [1.05, 9.72], [0, 10.32]], cable: [0, 7.2] };
export function buildUtilityPole(lod = 0, variant = 0) {
  const k = new Kit();
  const seg = lod === 0 ? 10 : 6;
  k.cyl(0.11, 0.15, UTIL.h + 0.3, S.pole, seg, 0, -0.3);
  k.box(2.4, 0.11, 0.09, surf(S.woodRaw, { color: 0x6a5642 }), 0, UTIL.armY, 0);
  if (lod < 2) {
    const ins = surf(S.white, { color: 0x6f8f86, rough: 0.2 });
    for (const [x, y] of UTIL.wires) k.cyl(0.035, 0.045, 0.12, ins, 6, x, y - 0.1);
    k.bar(new THREE.Vector3(-0.7, UTIL.armY - 0.03, 0.06), new THREE.Vector3(0, UTIL.armY - 0.7, 0.06), 0.04, 0.02, S.galv);
    k.bar(new THREE.Vector3(0.7, UTIL.armY - 0.03, 0.06), new THREE.Vector3(0, UTIL.armY - 0.7, 0.06), 0.04, 0.02, S.galv);
    k.box(0.2, 0.08, 0.12, S.darkSteel, 0, UTIL.cable[1], 0);
    // cobra-head light arm over the street (-x)
    k.add(new THREE.CylinderGeometry(0.035, 0.04, 1.8, 6).rotateZ(Math.PI / 2 + 0.15), S.galv, T(-0.85, 7.95, 0));
    k.add(new THREE.SphereGeometry(0.22, lod === 0 ? 12 : 6, 6).scale(1.6, 0.4, 0.85), S.galv, T(-1.95, 8.05, 0));
    k.add(new THREE.SphereGeometry(0.18, lod === 0 ? 12 : 6, 4, 0, Math.PI * 2, Math.PI / 2, Math.PI / 2).scale(1.5, 0.35, 0.8), S.lampGlass, T(-1.95, 8.02, 0));
    if (variant === 1) {
      k.cyl(0.28, 0.28, 0.85, surf(S.galv, { color: 0x7d8586 }), seg, 0.36, 8.3, 0);
      k.cyl(0.29, 0.29, 0.06, S.darkSteel, seg, 0.36, 9.15, 0);
    }
  }
  return k.build();
}

/** Wire span: unit length along -z (scale z per instance), three primaries + one sagging telecom cable. */
export function buildWireSpan() {
  const k = new Kit();
  const segs = 10;
  const wire = { color: 0x1a1a1a, rough: 0.6, metal: 0.2, grime: 0 };
  const lines = [...UTIL.wires.map(([x, y]) => [x, y, 0.45, 0.018]), [UTIL.cable[0], UTIL.cable[1], 0.7, 0.035]];
  for (const [x, y, sag, th] of lines) {
    for (let i = 0; i < segs; i++) {
      const t0 = i / segs, t1 = (i + 1) / segs;
      const y0 = y - sag * 4 * t0 * (1 - t0), y1 = y - sag * 4 * t1 * (1 - t1);
      const g = new THREE.BoxGeometry(th, th, 1);
      const pos = g.attributes.position;
      for (let v = 0; v < pos.count; v++) {
        const zz = pos.getZ(v);
        const t = zz < 0 ? t0 : t1;
        const yy = (zz < 0 ? y0 : y1) + pos.getY(v);
        pos.setXYZ(v, x + pos.getX(v), yy, -t);
      }
      g.computeVertexNormals();
      k.add(g, wire);
    }
  }
  return k.build();
}

/** Generic share bike (step-through, fenders, front basket). Faces -z. */
export function buildBike(lod = 0) {
  const k = new Kit();
  const fr = surf(S.galv, { color: 0x2f7480, rough: 0.35, metal: 0.4 });
  const dark = S.plasticBlack;
  const R = 0.33, wz = 0.56, hubY = R;
  const wseg = lod === 0 ? 20 : 8;
  for (const z of [-wz, wz]) {
    k.torus(R - 0.02, 0.024, S.rubber, lod === 0 ? 6 : 3, wseg, 0, hubY, z, [0, Math.PI / 2, 0]);
    k.torus(R - 0.05, 0.01, S.steel, 3, wseg, 0, hubY, z, [0, Math.PI / 2, 0]);
    k.cyl(0.04, 0.04, 0.09, S.darkSteel, 8, -0.045, hubY, z, [0, 0, Math.PI / 2]);
    if (lod === 0) {
      for (let i = 0; i < 8; i++) {
        const a = (i / 8) * Math.PI * 2;
        k.bar(new THREE.Vector3(0, hubY, z), new THREE.Vector3(0, hubY + Math.cos(a) * (R - 0.05), z + Math.sin(a) * (R - 0.05)), 0.004, 0.004, S.steel);
      }
      // fender arc
      k.torus(R + 0.03, 0.025, fr, 3, 10, 0, hubY, z, [0, Math.PI / 2, 0], Math.PI * 0.75);
    }
  }
  const P = (y, z) => new THREE.Vector3(0, y, z);
  const head = P(0.86, -0.38), bb = P(0.3, 0.02), seat = P(0.86, 0.18);
  k.tube([head, P(0.55, -0.22), bb], 0.03, fr, 6, 4);
  k.bar(bb, seat, 0.038, 0.038, fr);
  k.bar(bb, P(hubY, wz), 0.025, 0.025, fr);
  k.bar(seat.clone().add(P(-0.12, 0.03)), P(hubY, wz), 0.022, 0.022, fr);
  k.bar(P(hubY, -wz), head, 0.03, 0.03, fr);
  k.bar(head, P(1.06, -0.32), 0.03, 0.03, dark);
  k.box(0.56, 0.025, 0.025, dark, 0, 1.06, -0.3);
  k.box(0.17, 0.05, 0.27, dark, 0, 0.92, 0.2);
  // front basket
  k.boxB(0.36, 0.2, 0.28, surf(S.darkSteel, { color: 0x30363a }), 0, 0.82, -0.62);
  // chain guard
  k.box(0.04, 0.12, 0.42, fr, 0.08, 0.3, 0.24);
  // kickstand-free: dock holds the bike; front fork lug
  k.box(0.06, 0.12, 0.08, dark, 0, 0.55, -0.66);
  return k.build();
}

/** One docking point: low post with lock head and LED; faces -z (bike slots in from -z). */
export function buildDockPost(lod = 0) {
  const k = new Kit();
  const g = surf(S.galv, { color: 0x6b7378 });
  k.boxB(0.6, 0.06, 0.9, surf(S.darkSteel, { color: 0x3a3f43 }), 0, -0.02, 0.15);
  k.boxB(0.14, 0.62, 0.18, g, 0, 0, 0.2);
  k.add(new THREE.BoxGeometry(0.16, 0.24, 0.3).rotateX(0.35), g, T(0, 0.66, 0.1));
  if (lod === 0) k.box(0.05, 0.02, 0.02, { color: 0x34e07a, ch: CH.SCREEN, grime: 0 }, 0, 0.78, 0.0);
  return k.build();
}

export const KIOSK = { panelY: 1.25, panelW: 0.62, panelH: 0.93 };
export function buildBikeKiosk() {
  const k = new Kit();
  const g = surf(S.galv, { color: 0x2f7480, rough: 0.35, metal: 0.35 });
  k.boxB(0.75, 0.08, 0.5, S.concrete, 0, -0.05, 0);
  k.boxB(0.7, 2.1, 0.22, g, 0, 0, 0);
  k.add(new THREE.BoxGeometry(0.8, 0.03, 0.5).rotateX(-0.35), surf(S.glassDark, { color: 0x1a2a44, ch: CH.GLASS }), T(0, 2.2, 0));
  k.box(0.3, 0.18, 0.02, { color: 0x6fd0e0, ch: CH.SCREEN, rough: 0.2 }, 0, 1.85, 0.115);
  return k.build();
}

/** Galvanized regulatory sign post. */
export function buildSignPost() {
  const k = new Kit();
  k.cyl(0.03, 0.03, 3.0, surf(S.galv, { color: 0xaeb3b4 }), 8, 0, -0.15);
  k.cyl(0.036, 0.036, 0.04, S.darkSteel, 8, 0, 2.85);
  return k.build();
}

/** Black decorative street-name post with a finial; blades mount at y 2.75 / 2.98. */
export const NAMEPOST = { y0: 2.78, y1: 3.02 };
export function buildNamePost(lod = 0) {
  const k = new Kit();
  const seg = lod === 0 ? 12 : 6;
  k.lathe([[0, -0.15], [0.11, -0.15], [0.11, 0.06], [0.08, 0.12], [0.065, 0.3], [0.05, 0.34]], iron, seg);
  k.cyl(0.042, 0.05, 2.85, iron, seg, 0, 0.3);
  k.cyl(0.05, 0.05, 0.06, iron, seg, 0, NAMEPOST.y0 - 0.15);
  k.lathe([[0.04, 3.14], [0.06, 3.16], [0.04, 3.2], [0.035, 3.25, 1], [0.0, 3.33]], iron, seg);
  return k.build();
}
