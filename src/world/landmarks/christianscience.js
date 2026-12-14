// Christian Science plaza: the Romanesque granite original church with its bell tower, the domed
// Renaissance-style extension with a Corinthian portico, and the long reflecting pool in front.
// Local +z = south (plaza and pool).

import * as THREE from 'three';
import { domeProfile, openingPath } from './kit.js';
import { stainedMaterial, windowMaterials } from './glass.js';

export default function build(b) {
  const L = b.lib;
  // the extension's walling: the shared smooth Indiana-limestone ashlar (fine joints, long blocks)
  const lime = L.define('cs_lime', { proc: 'stone', stone: 'neu', scale: 4.8, color: 0xf2ede3, rough: 0.86, grime: 0.36, soilH: 3, splash: 0.55, splashH: 1.0, macro: 0.14, blockVar: 0.05, blockHue: 0.012, flood: { color: 0xfff2dc, intensity: 0.9, y0: 0, y1: 36, top: 0.4 } });
  // the dome is coursed Indiana limestone (the shared smooth-ashlar walling: long blocks, fine
  // joints, per-block tone), streaked under the lantern; no soiling band at its foot, so it runs
  // clean into the drum cornice
  // Weathered as a dome weathers: each of the sixteen panels between the ribs a slightly different
  // stone, rain washing dark channels down beside every rib and in streaks over the haunches, the
  // lower shell soiled and the crown bleached; larger blocks, so it reads as masonry, not tiling
  const rot = b.def.rot || 0, dY = (b.def.y ?? 0) + 40.7;
  const dC = new THREE.Vector3(b.def.pos.x + -14 * Math.cos(rot) + -12 * Math.sin(rot), b.def.pos.z - -14 * Math.sin(rot) + -12 * Math.cos(rot), rot);
  const domeM = L.define('cs_dome', {
    proc: 'stone', stone: 'neu', scale: 5.4, color: 0xf2eee6, rough: 0.82, macro: 0.1, grime: 0.22, soilY: 0, soilH: 0.1, blockVar: 0.04, blockHue: 0.01, flood: { color: 0xf4f6ff, intensity: 1.2, y0: 30, y1: 68, top: 0.8 },
    shaderKey: 'csdome',
    fragHead: 'uniform vec3 uCsC;\nuniform vec2 uCsY;\n',
    uniforms: { uCsC: { value: dC }, uCsY: { value: new THREE.Vector2(dY, 15.5) } },
    onShader: (sh) => {
      sh.fragmentShader = sh.fragmentShader.replace('#include <roughnessmap_fragment>', `{
        vec2 q = vLmW.xz - uCsC.xy;
        float u = (atan(q.x, q.y) - uCsC.z) * 2.5464791; // 16 panels a turn, ribs on whole numbers
        float pf = fract(u), edge = min(pf, 1.0 - pf);
        float h = clamp((vLmW.y - uCsY.x) / uCsY.y, 0.0, 1.0);
        float ph = lmHash(vec2(mod(floor(u), 16.0), 3.7));
        diffuseColor.rgb *= 1.0 + 0.07 * (ph - 0.5) * 2.0;
        float chan = exp(-edge * 9.0);
        float st = smoothstep(0.5, 0.85, lmNoise(vec2(u * 7.0, vLmW.y * 0.22)) * 0.7 + lmNoise(vec2(u * 23.0, vLmW.y * 0.6)) * 0.3);
        float wash = (0.6 * chan + 0.5 * st) * (1.0 - 0.7 * h);
        diffuseColor.rgb *= (1.0 - 0.2 * wash) * mix(vec3(0.86, 0.85, 0.82), vec3(1.03), smoothstep(0.0, 0.75, h));
      }
      #include <roughnessmap_fragment>`);
    },
  });
  // roofs and the bell-tower spire: grey slate (not walling stretched up a pyramid)
  const slate = L.variant('slate', 'cs_slate', { color: 0xaeb3b9, macro: 0.16, grime: 0.2, soilY: 0, soilH: 0.1 });
  windowMaterials(L);
  // drum and lantern lights: dark leaded glass (the dome is dim inside) with a little sky in it
  L.define('cs_drumGlass', { color: 0x1c1f22, rough: 0.14, metal: 0.3, envBoost: 0.9, macro: 0, uv: 'keep', skyGlass: true, skyF0: 0.08 });
  stainedMaterial(L, 'cs_rose', 'cs_rose', { lights: [0.5], lightW: 0.92, seed: 91, palette: 'roman' });
  const granite = L.variant('graniteWarm', 'cs_granite', { flood: { color: 0xffe8c8, intensity: 0.8, y0: 0, y1: 40, top: 0.4 } });

  // ---------------------------------------------------------------- domed extension
  const EX = -14, EZ = -12, EW = 44;
  b.box(EW - 2, 26, EW - 2, lime, { x: EX, y0: 0, z: EZ });
  b.solid(EW, 26, EW, { x: EX, z: EZ });
  for (let k = 0; k < 4; k++) {
    b.at({ x: EX, z: EZ, ry: (k * Math.PI) / 2 }, () => {
      b.at({ z: EW / 2 }, () => {
        const holes = [];
        for (let i = 0; i < 5; i++) {
          const x = -16 + i * 8;
          holes.push({ x, y: 2, w: 2.4, h: 4.2, g: 1 });
          holes.push({ x, y: 9.5, w: 3.2, h: 9.5, arch: true });
        }
        b.wall(EW, 26, 0.5, holes, lime, { z: 0.02 });
        b.glaze(holes.filter((h) => h.g), 'winSashDark', { trim: lime, litRatio: 0.4 });
        b.glaze(holes.filter((h) => !h.g), 'winChurch', { trim: lime, litRatio: 0.7, blinds: false });
        b.inTier('mid', () => {
          for (let i = 0; i <= 5; i++) b.box(1.2, 18, 0.35, lime, { x: -20 + i * 8, y0: 7, z: 0.2 });
        });
        // wash-down under the cornice, bay by bay between the pilasters, above the arched heads
        for (let i = 0; i < 5; i++) b.stain(6.4, 5.0, { x: -16 + i * 8, y: 24.9, z: 0.05, k: 0.55 });
      });
    });
  }
  b.ring(EW, EW, [[0, 0], [0.4, 0.4], [0.8, 0.9], [0.2, 1.1]], lime, { x: EX, y: 25, z: EZ });
  // moulded base course: the walls stand on a projecting plinth that the portico steps run into
  b.ring(EW, EW, [[0.45, 0], [0.45, 1.05], [0.3, 1.2], [0.3, 1.32], [0.02, 1.5]], lime, { x: EX, y: 0, z: EZ, tint: 0xdcd6cc });
  b.balustrade(EW - 2, 1.2, lime, { x: EX, y0: 26.1, z: EZ + EW / 2 - 0.6 });
  // the roof deck round the drum (seen from the tower and the avenue's upper floors): a lead-coated
  // membrane in standing-seam bays, mottled and streaked toward the drains, a gutter inside the
  // cornice, hatches and vent stacks
  L.define('cs_roof', { color: 0x7d7f7b, rough: 0.78, metal: 0.15, macro: 0.32, grime: 0.0 });
  L.define('cs_seam', { color: 0x9a9c97, rough: 0.6, metal: 0.3, macro: 0.1 });
  const RD = EW - 2.6;
  b.box(RD, 0.1, RD, 'cs_roof', { x: EX, y0: 26, z: EZ });
  b.inTier('mid', () => {
    for (let i = 1; i < 26; i++) {
      const x = -RD / 2 + (i * RD) / 26;
      if (Math.abs(x) < 14.3) {
        // seams stop at the drum
        const zc = Math.sqrt(14.4 * 14.4 - x * x), half = (RD / 2 - zc) / 2;
        for (const sz of [-1, 1]) b.box(0.07, 0.07, RD / 2 - zc, 'cs_seam', { x: EX + x, y0: 26.1, z: EZ + sz * (zc + half) });
      } else b.box(0.07, 0.07, RD, 'cs_seam', { x: EX + x, y0: 26.1, z: EZ });
    }
    for (let k = 0; k < 4; k++) {
      b.at({ x: EX, z: EZ, ry: (k * Math.PI) / 2 }, () => {
        b.box(RD, 0.16, 0.5, 'iron', { y0: 26.02, z: RD / 2 - 0.25 }); // gutter
        b.box(1.4, 0.55, 1.1, 'cs_seam', { x: -15.5, y0: 26.1, z: 17.2 }); // roof hatch
        for (const x of [12.5, 17.2]) b.cyl(0.14, 1.1, 'steelDark', { x, y0: 26.1, z: 16.6, seg: 8 }); // vent stacks
      });
      b.aoShape('blob', 9, 9, { x: EX + Math.sin((k + 0.5) * Math.PI / 2) * 19, y: 26.105, z: EZ + Math.cos((k + 0.5) * Math.PI / 2) * 19, rx: -Math.PI / 2, k: 0.25 });
    }
  });
  // drum with paired columns, dome, lantern
  b.cyl(14.5, 4, lime, { x: EX, y0: 26, z: EZ, seg: 40 });
  b.cyl(13.2, 9, lime, { x: EX, y0: 30, z: EZ, seg: 40 });
  b.inTier('mid', () => {
    for (let i = 0; i < 16; i++) {
      const a = (i / 16) * Math.PI * 2;
      b.cyl(0.42, 8.2, lime, { x: EX + Math.sin(a) * 13.7, y0: 30.3, z: EZ + Math.cos(a) * 13.7, seg: 8 });
      const a2 = a + Math.PI / 16;
      b.at({ x: EX + Math.sin(a2) * 13.22, z: EZ + Math.cos(a2) * 13.22, ry: a2 }, () => {
        // set back in a deep reveal: dark leaded glass with a mullion and transoms, the arch soffit
        // and jambs standing 0.5 m proud of it, shade under the head
        const w = { x: 0, y: 31.8, w: 1.7, h: 5.2, arch: true }, r = w.w / 2;
        b.pane(openingPath(w, true), 'cs_drumGlass', { z: 0.0, uvRect: [0, 0, 1, 1] });
        b.box(0.07, w.h - 0.1, 0.06, 'lm_sash', { y0: w.y, z: 0.04 });
        for (const fy of [0.3, 0.58]) b.box(w.w, 0.07, 0.06, 'lm_sash', { y0: w.y + w.h * fy, z: 0.04 });
        b.aoStrip(w.w, 1.8, { y: w.y + w.h, z: 0.06, k: 0.55 });
        const ring = new THREE.Shape();
        const cy = w.y + w.h - r;
        ring.absarc(0, cy, r + 0.25, 0, Math.PI, false);
        ring.lineTo(-r, cy);
        ring.absarc(0, cy, r, Math.PI, 0, true);
        ring.lineTo(r + 0.25, cy);
        b.extrude(ring, 0.5, lime, { z: 0.5 });
        for (const sd of [-1, 1]) b.box(0.25, w.h - r, 0.5, lime, { x: sd * (r + 0.125), y0: w.y, z: 0.25 });
        b.box(2.2, 0.18, 0.62, lime, { y0: w.y - 0.18, z: 0.31 }); // sill
        b.box(0.36, 0.5, 0.3, lime, { y0: w.y + w.h - 0.05, z: 0.4 }); // keystone
      });
    }
  });
  b.cyl(14.2, 1.2, lime, { x: EX, y0: 39, z: EZ, seg: 40 });
  // blocking course and a sloped wash carry the drum cornice up into the dome's springing
  b.lathe([[14.2, 40.2], [14.32, 40.3], [14.32, 40.5], [13.95, 40.62], [13.62, 40.75]], lime, { x: EX, z: EZ, seg: 48 });
  // the shell: courses diminish toward the crown (each about 0.55 of the springing course's height
  // at the top) and sixteen low stone ribs rise over the drum's columns to the lantern
  const prof = domeProfile(13.6, 15.5, 24, 2.2);
  taperCourses(b.lathe(prof, domeM, { x: EX, y: 40.7, z: EZ, seg: 48 }), 0.45);
  b.inTier('mid', () => {
    for (let k = 0; k < 16; k++) {
      const a = (k / 16) * Math.PI * 2;
      const pts = prof.filter(([r]) => r > 2.5).map(([r, y]) => new THREE.Vector3(EX + Math.sin(a) * (r + 0.02), 40.7 + y + 0.02, EZ + Math.cos(a) * (r + 0.02)));
      b.tube(pts, 0.2, domeM, { segments: 24, radial: 5, tint: 0xf7f4ee });
    }
  });
  // lantern: a colonnaded drum of arched lights, cornice, small dome, gilded ball and finial
  const ly = 40.7 + 15.2;
  b.cyl(3.4, 1.0, lime, { x: EX, y0: ly - 0.4, z: EZ, seg: 24 });
  b.cyl(2.3, 6.2, lime, { x: EX, y0: ly + 0.6, z: EZ, seg: 16 });
  b.inTier('mid', () => {
    for (let i = 0; i < 8; i++) {
      const a = (i / 8) * Math.PI * 2, am = a + Math.PI / 8;
      b.cyl(0.2, 5.6, lime, { x: EX + Math.sin(a) * 2.75, y0: ly + 0.6, z: EZ + Math.cos(a) * 2.75, seg: 8 });
      b.at({ x: EX + Math.sin(am) * 2.31, z: EZ + Math.cos(am) * 2.31, ry: am }, () => {
        // lantern lights in shallow reveals with glazing bars
        const w = { x: 0, y: ly + 1.2, w: 1.0, h: 4.0, arch: true };
        b.pane(openingPath(w, true), 'cs_drumGlass', { z: 0.01, uvRect: [0, 0, 1, 1] });
        b.box(0.05, w.h - 0.1, 0.05, 'lm_sash', { y0: w.y, z: 0.04 });
        for (const fy of [0.33, 0.62]) b.box(w.w, 0.05, 0.05, 'lm_sash', { y0: w.y + w.h * fy, z: 0.04 });
        for (const sd of [-1, 1]) b.box(0.14, w.h - 0.5, 0.3, lime, { x: sd * 0.57, y0: w.y, z: 0.15 });
        const ring = new THREE.Shape();
        ring.absarc(0, w.y + w.h - 0.5, 0.64, 0, Math.PI, false);
        ring.lineTo(-0.5, w.y + w.h - 0.5);
        ring.absarc(0, w.y + w.h - 0.5, 0.5, Math.PI, 0, true);
        ring.lineTo(0.64, w.y + w.h - 0.5);
        b.extrude(ring, 0.3, lime, { z: 0.3 });
        b.aoStrip(w.w, 1.2, { y: w.y + w.h, z: 0.06, k: 0.5 });
      });
    }
  });
  b.lathe([[3.0, ly + 6.2], [3.25, ly + 6.5], [3.25, ly + 6.85], [2.6, ly + 7.0]], lime, { x: EX, z: EZ, seg: 24 });
  b.lathe(domeProfile(2.7, 2.6, 8, 0.25), domeM, { x: EX, y: ly + 7.0, z: EZ, seg: 20 });
  b.sphere(0.45, 'gold', { x: EX, y: ly + 10.0, z: EZ, seg: 12, rings: 8 });
  b.cyl(0.08, 2.4, 'gold', { x: EX, y0: ly + 10.3, z: EZ, seg: 6 });

  // Corinthian portico on the south face of the extension
  b.at({ x: EX, z: EZ + EW / 2 }, () => {
    for (let i = 0; i < 4; i++) b.box(34 - i * 0.8, 0.45, 9 - i * 0.6, lime, { y0: i * 0.45, z: 4.5 - i * 0.3, tint: 0xd8d2c7 });
    b.colonnade(6, -13.5, 13.5, 7.6, 1.8, 16.6, 0.9, lime, { order: 'corinthian' });
    // architrave in three fasciae under a projecting taenia
    b.box(29.6, 0.42, 8.8, lime, { y0: 18.4, z: 4.1 });
    b.box(29.72, 0.48, 8.92, lime, { y0: 18.82, z: 4.16 });
    b.box(29.84, 0.5, 9.04, lime, { y0: 19.3, z: 4.22 });
    b.box(30.1, 0.16, 9.3, lime, { y0: 19.8, z: 4.35, tint: 0xe8e3da });
    // frieze set back, with a carved roundel over each column
    b.box(29.6, 1.45, 8.8, lime, { y0: 19.96, z: 4.1, tint: 0xe9e4da });
    // cornice: bed moulding, dentils, a deep corona and the crowning cyma
    b.box(30.0, 0.18, 9.2, lime, { y0: 21.41, z: 4.3 });
    b.box(29.9, 0.26, 9.25, lime, { y0: 21.59, z: 4.325, tint: 0xcfc9be });
    b.ring(30.4, 9.4, [[0, 0], [0.42, 0.06], [0.48, 0.5], [0.56, 0.56], [0.72, 0.82], [0.66, 0.92], [0.0, 0.94]], lime, { y: 21.85, z: 4.4 });
    b.inTier('mid', () => {
      for (let i = 0; i < 6; i++) {
        const x = -13.5 + i * 5.4;
        b.add(new THREE.CylinderGeometry(0.36, 0.36, 0.12, 16), lime, { x, y: 20.68, z: 8.56, rx: Math.PI / 2 });
        b.add(new THREE.TorusGeometry(0.4, 0.06, 6, 20), lime, { x, y: 20.68, z: 8.54 });
        // coffer beams from each column back to the wall under the porch ceiling
        b.box(1.3, 0.62, 7.7, lime, { x, y0: 17.78, z: 3.85 });
      }
      for (let x = -14.7; x <= 14.71; x += 0.42) b.box(0.22, 0.26, 0.24, lime, { x, y0: 21.59, z: 9.02 });
      for (const sx of [-1, 1]) for (let z = -0.1; z <= 8.9; z += 0.42) b.box(0.24, 0.26, 0.22, lime, { x: sx * 14.97, y0: 21.59, z });
    });
    // pediment: tympanum set back inside raking cornices
    b.gable(9.0, 30.4, 4.6, lime, { y0: 22.79, z: 4.2, ry: Math.PI / 2 });
    for (const sx of [-1, 1]) {
      const run = 15.7, rise = 4.75, len = Math.hypot(run, rise);
      b.box(len + 0.3, 0.62, 1.05, lime, { x: sx * (run / 2 - 0.14), y: 22.79 + rise / 2 + 0.16, z: 9.2, rz: sx * -Math.atan2(rise, run) });
    }
    b.collider(0, 1, 4.5, 17, 1, 4.5);
  });

  // ---------------------------------------------------------------- original church (Romanesque)
  const OX = 28, OZ = -16;
  b.box(20.4, 14, 30, granite, { x: OX, y0: 0, z: OZ });
  b.solid(22, 22, 30, { x: OX, z: OZ });
  b.gable(30.6, 22.8, 8, slate, { x: OX, y0: 14, z: OZ, ry: Math.PI / 2 });
  for (const s of [-1, 1]) {
    b.at({ x: OX + (s * 11), z: OZ, ry: (s * Math.PI) / 2 }, () => {
      const holes = [0, 1, 2, 3].map((i) => ({ x: -10.5 + i * 7, y: 4, w: 2.2, h: 6, arch: true }));
      b.wall(30, 14, 0.4, holes, granite, { z: 0.02 });
      b.glaze(holes, 'winChurch', { trim: granite, litRatio: 0.8, blinds: false });
    });
  }
  b.at({ x: OX, z: OZ + 15 }, () => {
    // rose window: stained glass set back behind a stone grille (centre roundel, twelve foiled lights)
    b.pane(roseShape(3.2), 'cs_rose', { y: 9.5, z: -0.2 });
    const g = roseShape(3.25);
    g.holes.push(circlePath(0, 0, 0.85));
    for (let i = 0; i < 12; i++) {
      const a = (i / 12) * Math.PI * 2;
      g.holes.push(circlePath(Math.sin(a) * 2.2, Math.cos(a) * 2.2, 0.62));
      g.holes.push(circlePath(Math.sin(a + Math.PI / 12) * 1.45, Math.cos(a + Math.PI / 12) * 1.45, 0.24));
    }
    b.extrude(g, 0.3, granite, { y: 9.5, z: 0.12, curveSegments: 10 });
    b.add(new THREE.TorusGeometry(3.35, 0.24, 8, 40), granite, { y: 9.5, z: 0.14 });
    b.quad(3, 4.4, 'door', { y: 2.2, z: 0.04, uvRect: [0, 0, 0.5, 1] });
  });
  // bell tower with pyramid roof
  const TX = OX + 13, TZ = OZ + 12;
  b.box(8, 34, 8, granite, { x: TX, y0: 0, z: TZ });
  b.solid(8, 34, 8, { x: TX, z: TZ });
  b.inTier('mid', () => {
    for (let k = 0; k < 4; k++) {
      b.at({ x: TX, z: TZ, ry: (k * Math.PI) / 2 }, () => {
        b.quad(1.2, 5, 'louver', { x: -1.6, y: 28, z: 4.03, uvRect: [0, 0, 1, 1] });
        b.quad(1.2, 5, 'louver', { x: 1.6, y: 28, z: 4.03, uvRect: [0, 0, 1, 1] });
        b.quad(0.8, 3, 'winChurch', { y: 16, z: 4.03, uvRect: [0, 0, 0.5, 1] });
      });
    }
  });
  b.ring(8, 8, [[0, 0], [0.4, 0.3], [0.4, 0.8], [0, 1]], granite, { x: TX, y: 33, z: TZ });
  // corbel table under the eaves, a tall stone spire with a gabled lucarne on each face, corner
  // pinnacles on square shafts and an iron finial
  b.inTier('mid', () => {
    for (let k = 0; k < 4; k++) b.at({ x: TX, z: TZ, ry: (k * Math.PI) / 2 }, () => {
      for (let i = 0; i < 9; i++) b.box(0.3, 0.4, 0.3, granite, { x: -3.6 + i * 0.9, y0: 32.4, z: 4.1 });
      b.at({ z: 3.4, y: 34.2 }, () => {
        b.box(2.2, 2.6, 1.6, granite, { y0: 0, z: -0.2 });
        b.pane(openingPath({ x: 0, y: 0.3, w: 1.0, h: 1.9, arch: true }, true), 'glassDark', { z: 0.61 });
        b.gable(1.9, 2.5, 1.4, slate, { y0: 2.6, z: -0.2, ry: Math.PI / 2 });
      });
    });
  });
  b.add(new THREE.ConeGeometry(5.6, 16, 4, 1, true), slate, { x: TX, y: 34 + 8, z: TZ, ry: Math.PI / 4 });
  b.add(new THREE.ConeGeometry(0.5, 1.2, 4), 'copper', { x: TX, y: 34 + 16.3, z: TZ, ry: Math.PI / 4 });
  b.cyl(0.07, 2.6, 'iron', { x: TX, y0: 50.8, z: TZ, seg: 6 });
  for (const sx of [-1, 1]) for (const sz of [-1, 1]) {
    b.box(1.1, 2.4, 1.1, granite, { x: TX + sx * 3.9, y0: 34, z: TZ + sz * 3.9 });
    b.add(new THREE.ConeGeometry(0.8, 3.4, 4), granite, { x: TX + sx * 3.9, y: 34 + 2.4 + 1.7, z: TZ + sz * 3.9, ry: Math.PI / 4 });
  }

  // ---------------------------------------------------------------- reflecting pool
  b.box(98, 0.5, 15, 'granite', { y0: 0, z: 22 });
  b.box(96.4, 0.06, 13.4, 'water', { y0: 0.42, z: 22 });
  b.solid(98, 0.5, 15, { z: 22 });
  return { lod: { near: 130, mid: 900, cull: 3500 } };
}

/** Remap a lathe's v (arc length up the profile) so its courses shrink toward the top: course height
 * falls linearly from 1 at the springing to 1 - k at the crown. */
function taperCourses(g, k) {
  const uv = g.attributes.uv;
  let v0 = Infinity, v1 = -Infinity;
  for (let i = 0; i < uv.count; i++) {
    v0 = Math.min(v0, uv.getY(i));
    v1 = Math.max(v1, uv.getY(i));
  }
  const span = v1 - v0 || 1;
  for (let i = 0; i < uv.count; i++) {
    const t = (uv.getY(i) - v0) / span;
    uv.setY(i, v0 + (span * -Math.log(1 - k * t)) / k);
  }
}

function roseShape(r) {
  const s = new THREE.Shape();
  s.absarc(0, 0, r, 0, Math.PI * 2, false);
  return s;
}

function circlePath(x, y, r) {
  const p = new THREE.Path();
  p.absarc(x, y, r, 0, Math.PI * 2, true);
  return p;
}
