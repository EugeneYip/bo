import * as THREE from 'three';

// Prudential Tower: 228 m slab on a 13 m shopping-centre podium. The shaft is a tight grid of
// projecting aluminium piers (every 1.5 m) and spandrels (every 4 m floor) round dark glass; the
// facade pattern is shaded per pixel and box-filtered (crisp close up, an honest average from across
// the city, no shimmer), the windows reflect the sky with Fresnel, and close up real pier fins stand
// proud of it. The 50th-floor skywalk is a band of tall glazing under a bronze-dark cornice; above
// the top floors a recessed mechanical crown behind aluminium louvre fins carries the lattice mast
// and antennas. The podium has stone piers, a glazed arcade and a cornice.

const PRU_HEAD = /* glsl */ `
uniform vec4 uPru;
uniform vec2 uPru2;
uniform vec3 uPruO;
uniform samplerCube uPruRefl;
float pruI(float u, float w) { return floor(u) * w + min(fract(u), w); }
float pruBand(float x, float w, float fw) {
  float a = x - fw * 0.5;
  return (pruI(a + fw, w) - pruI(a, w)) / fw;
}
`;

const PRU_FRAG = /* glsl */ `
#ifndef FLAT_SHADED
{
  vec3 Ng = normalize(inverseTransformDirection(normalize(vNormal) * faceDirection, viewMatrix));
  if (abs(Ng.y) < 0.5) {
    vec3 Vw = normalize(cameraPosition - vLmW);
    vec3 Th = normalize(vec3(-Ng.z, 0.0, Ng.x) + vec3(1e-5, 0.0, 0.0));
    vec2 pc = vec2(dot(vLmW.xz - uPruO.xz, Th.xz) / uPru.x + uPru.z * 0.5, (vLmW.y - uPruO.y) / uPru.y);
    vec2 fw = max(fwidth(pc), vec2(1e-4));
    float pier = pruBand(pc.x, uPru.z, fw.x);
    float pierAvg = uPru.z;
    if (uPru2.x > 0.0) {
      // the column lines: every few bays a broad pier stands among the slim mullions
      float x2 = (pc.x - uPru.z * 0.5) / uPru2.x + uPru2.y * 0.5;
      pier = max(pier, pruBand(x2, uPru2.y, fw.x / uPru2.x));
      pierAvg = (uPru2.y * uPru2.x + (uPru2.x - 1.0) * uPru.z) / uPru2.x;
    }
    float span = pruBand(pc.y, uPru.w, fw.y);
    float alu = 1.0 - (1.0 - pier) * (1.0 - span);
    vec2 cell = floor(pc);
    // per-window variation only while a window spans a few pixels; beyond that it would alias
    // into moire, so it fades out and the grid itself settles to its average
    float fwm = max(fw.x, fw.y);
    float nearK = 1.0 - smoothstep(0.12, 0.45, fwm);
    float r1 = mix(0.5, lmHash(cell + 0.5), nearK), r2 = lmHash(cell.yx * 1.7 + 3.3);
    // occupancy in runs of three windows on a floor: still several pixels across from the plaza,
    // so blinds and glass tone vary without aliasing; per-window detail joins in close up
    float gK = 1.0 - smoothstep(0.12, 0.45, max(fw.x / 3.0, fw.y));
    vec2 gc = vec2(floor(pc.x / 3.0), cell.y);
    float g1 = lmHash(gc * 1.13 + 9.7), g2 = lmHash(gc.yx * 0.77 + vec2(2.1, floor(gc.x / 4.0) * 0.37));
    float bG = step(0.64, g2) * (0.55 + 0.45 * g1);
    float bW = step(0.8, r2) * (0.45 + 0.55 * lmHash(cell + 4.1));
    float blind = mix(0.2, mix(bG, max(bG * 0.75, bW), nearK), gK);
    float gTone = mix(1.0, 0.78 + 0.44 * g1, gK);
    float aluAvg = 1.0 - (1.0 - pierAvg) * (1.0 - uPru.w);
    alu = mix(alu, aluAvg, smoothstep(0.3, 0.9, fwm));
    vec3 R = reflect(-Vw, Ng);
    vec3 sky = textureCube(uPruRefl, normalize(vec3(R.x, max(R.y, 0.02), R.z))).rgb;
    sky = mix(sky, vec3(0.05, 0.06, 0.07) + sky * 0.2, smoothstep(0.02, -0.3, R.y));
    float F = 0.07 + 0.93 * pow(1.0 - clamp(dot(Ng, Vw), 0.0, 1.0), 5.0);
    vec3 win = outgoingLight * 0.07 * vec3(0.75, 0.85, 0.95) + sky * F * (0.8 + 0.4 * r1) * gTone;
    // interior: blinds drawn in runs by day (pale, a little warm), offices lit by night
    win = mix(win, outgoingLight * (0.38 + 0.2 * g1) * vec3(1.0, 0.98, 0.94), blind * (1.0 - uLmNight));
    float lit = step(0.66, lmHash(vec2(cell.y * 2.3, floor(cell.x / 3.0) + 0.5))) * step(0.2, r1);
    win += vec3(1.0, 0.9, 0.74) * 0.75 * lit * uLmNight;
    outgoingLight = mix(win, outgoingLight, alu);
  }
}
#endif
`;

export default function build(b) {
  const L = b.lib;
  const ctx = b.ctx;
  const O = new THREE.Vector3(b.def.pos.x, b.def.y ?? 0, b.def.pos.z);
  const refl = { get value() { return ctx.sky?.reflCube ?? ctx.sky?.envCube ?? null; } };
  const facade = (name, bay, floor, pier, span, col = 0, colW = 0) =>
    L.define(name, {
      color: 0xb3b1ab,
      rough: 0.46,
      metal: 0.35,
      macro: 0.03,
      shaderKey: 'pru',
      fragHead: PRU_HEAD,
      uniforms: { uPru: { value: new THREE.Vector4(bay, floor, pier / bay, span / floor) }, uPru2: { value: new THREE.Vector2(col, col ? colW / (col * bay) : 0) }, uPruO: { value: O }, uPruRefl: refl },
      onShader: (shader) => {
        shader.fragmentShader = shader.fragmentShader.replace('#include <opaque_fragment>', `${PRU_FRAG}\n#include <opaque_fragment>`);
      },
      prepare: (m) => {
        m.envMapIntensity = 0.6;
      },
    });
  facade('pru_facade', 1.5, 3.96, 0.42, 1.05, 4, 0.85); // broad piers on the 6 m column lines
  facade('pru_skywalk', 3.0, 9.0, 0.32, 0.9);
  L.define('pru_alu', { color: 0xc4c2bb, metal: 0.55, rough: 0.38, macro: 0.03 });
  L.define('pru_aluLight', { color: 0xdedcd6, metal: 0.45, rough: 0.34, macro: 0.03 });
  L.define('pru_plant', { color: 0x8e8d89, metal: 0.2, rough: 0.6, macro: 0.05 });
  L.define('pru_bronze', { color: 0x3b3833, metal: 0.6, rough: 0.42, macro: 0.03 });
  L.define('pru_stone', { proc: 'stone', stone: 'neu', scale: 4.8, color: 0xf2efe8, rough: 0.9, grime: 0.14, macro: 0.04, blockVar: 0.035, blockHue: 0.012, flood: { color: 0xfff0dc, intensity: 0.6, y0: 0, y1: 16, top: 0.3 } });
  const stone = 'pru_stone';
  const W = 48;
  // ---------------------------------------------------------------- podium (shopping centre)
  b.box(117, 13, 81, stone, { y0: 0 });
  b.solid(118, 13, 82);
  // all four faces: stone piers every ~6 m, a glazed arcade at street level, glazing above, cornice
  for (let k = 0; k < 4; k++) {
    const w = k % 2 === 0 ? 118 : 82, off = k % 2 === 0 ? 41 : 59;
    b.at({ ry: (k * Math.PI) / 2 }, () => {
      b.at({ z: off - 0.5 }, () => {
        b.box(w - 2, 4.4, 0.3, 'glassDark', { y0: 0.6, z: 0.15 });
        b.box(w - 2, 3.4, 0.3, 'glassDark', { y0: 6.8, z: 0.15 });
        b.box(w - 2, 0.5, 0.5, 'pru_bronze', { y0: 5.0, z: 0.3, tier: 'mid' });
        const n = Math.round(w / 6);
        for (let i = 0; i <= n; i++) b.box(1.0, 12.2, 0.9, stone, { x: -w / 2 + (w * i) / n, y0: 0, z: 0.45 });
        b.box(w + 0.6, 0.8, 1.5, stone, { y0: 12.2, z: 0.5 });
        b.box(w + 0.9, 0.22, 1.7, stone, { y0: 13.0, z: 0.55, tint: 0xeeeae2 });
        b.aoStrip(w, 1.2, { y: 12.2, z: 0.31, k: 0.45 });
      });
    });
  }
  // glazed entrance canopy facing Boylston (local -z = north), kept on the sidewalk
  b.box(30, 0.5, 7, 'steel', { y0: 5.5, z: -44.5 });
  for (const x of [-14, -7, 0, 7, 14]) b.cyl(0.25, 5.5, 'steel', { x, y0: 0, z: -47.5, seg: 8, tier: 'mid' });
  // ---------------------------------------------------------------- tower shaft
  const yS = 196;
  b.prism(sq(W), 13, yS, 'pru_facade', { caps: 'none' });
  b.solid(W, 215, W, { y0: 13 });
  // corner piers (solid, slightly proud) give the slab its crisp edges
  for (const sx of [-1, 1]) for (const sz of [-1, 1]) b.box(1.3, yS - 13, 1.3, 'pru_alu', { x: sx * (W / 2 - 0.45), y0: 13, z: sz * (W / 2 - 0.45) });
  // pier fins standing proud of the facade (close range only)
  b.inTier('near', () => {
    for (let k = 0; k < 4; k++) {
      b.at({ ry: (k * Math.PI) / 2 }, () => {
        for (let i = 1; i < 32; i++) {
          const col = i % 4 === 0;
          b.box(col ? 0.85 : 0.3, yS - 13 - 0.4, col ? 0.6 : 0.4, 'pru_alu', { x: -W / 2 + i * 1.5, y0: 13.2, z: W / 2 + (col ? 0.3 : 0.2) });
        }
      });
    }
  });
  // skywalk (the observation level): tall dark glazing set back between bright aluminium fascias,
  // a shadow gap under each, so it reads as one articulated band below the crown
  b.ring(W, W, [[0, 0], [0.1, 0.05], [0.1, 0.3]], 'pru_bronze', { y: yS - 1.6, caps: 'none' });
  b.ring(W, W, [[0.1, 0], [0.6, 0.1], [0.6, 1.0], [0, 1.3]], 'pru_aluLight', { y: yS - 1.3 });
  b.prism(sq(W - 1), yS, yS + 9, 'pru_skywalk', { caps: 'none' });
  b.ring(W, W, [[0, 0], [0.15, 0.08], [0.15, 0.3]], 'pru_bronze', { y: yS + 9, caps: 'none' });
  b.ring(W, W, [[0.15, 0], [0.7, 0.1], [0.7, 1.1], [0.1, 1.3]], 'pru_aluLight', { y: yS + 9.3 });
  // top floors (restaurant) and the crown
  const yT = yS + 10.6, yC = 221;
  b.prism(sq(W - 3), yT, yC, 'pru_facade', { caps: 'none' });
  b.ring(W - 3, W - 3, [[0, 0], [0.55, 0.4], [0.55, 1.3], [0, 1.6]], 'pru_alu', { y: yC });
  // mechanical crown: recessed penthouse behind a screen of aluminium louvre fins
  const CW = W - 8, yM = yC + 1.6, CH = 7.2;
  // light hierarchy at the top: bright aluminium crown and louvres over a mid-grey plant room, so
  // the skywalk is the one dark band
  b.box(CW - 1.2, CH, CW - 1.2, 'pru_plant', { y0: yM });
  b.inTier('mid', () => {
    for (let k = 0; k < 4; k++) {
      b.at({ ry: (k * Math.PI) / 2 }, () => {
        for (let i = 0; i <= 40; i++) b.box(0.24, CH - 0.4, 0.8, 'pru_aluLight', { x: -CW / 2 + (CW * i) / 40, y0: yM + 0.2, z: CW / 2 - 0.4 });
      });
    }
  });
  b.ring(CW, CW, [[0, 0], [0.35, 0.2], [0.35, 0.7], [0, 0.8]], 'pru_alu', { y: yM + CH - 0.6 });
  b.box(CW - 1.6, 0.3, CW - 1.6, 'concrete', { y0: yM + CH - 0.3, tint: 0x8c8c8a });
  // ---------------------------------------------------------------- antennas
  b.at({ y: yM + CH - 0.1 }, () => {
    // main lattice mast
    const legs = [[-1, -1], [1, -1], [1, 1], [-1, 1]];
    for (const [lx, lz] of legs) b.strut(new THREE.Vector3(lx * 1.8 + 6, 0, lz * 1.8), new THREE.Vector3(lx * 0.35 + 6, 30, lz * 0.35), 0.32, 'red');
    b.inTier('mid', () => {
      for (let y = 0; y < 28; y += 2.8) {
        const k = 1.8 - (y / 30) * 1.45, k2 = 1.8 - ((y + 2.8) / 30) * 1.45;
        for (let i = 0; i < 4; i++) {
          const [ax, az] = legs[i], [bx, bz] = legs[(i + 1) % 4];
          b.strut(new THREE.Vector3(ax * k + 6, y, az * k), new THREE.Vector3(bx * k2 + 6, y + 2.8, bz * k2), 0.1, 'white');
        }
      }
    });
    b.cyl(0.18, 10, 'white', { x: 6, y0: 30, seg: 6 });
    b.sphere(0.4, 'lampRed', { x: 6, y: 40.2 });
    b.cyl(0.35, 18, 'steel', { x: -12, y0: 0, z: 8, seg: 8 });
    b.cyl(0.3, 12, 'steel', { x: -14, y0: 0, z: -10, seg: 8 });
    b.box(4, 3, 4, 'steelDark', { x: -6, y0: 0, z: -8 });
    b.sphere(0.3, 'lampRed', { x: -12, y: 18.3, z: 8 });
  });
  return { lod: { near: 320, mid: 1200, cull: 6000 } };
}

const sq = (w) => [[-w / 2, w / 2], [w / 2, w / 2], [w / 2, -w / 2], [-w / 2, -w / 2]];
