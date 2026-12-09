import { smin, smax, sphere, ellipsoid, rcone, loft, torus, noise3, clamp, smoothstep } from './sdf.js';
import { B, makeRig, ARM_ANGLE } from './skeleton.js';
import { REGION, MAT, OPT, buildPart, pairWeights, marchTo, sourceWeights } from './humangeo.js';

// Procedural body generator: a sculpted SDF anatomy (lofted torso + tapered limb cones + muscle
// masses) dressed in clothing shells (offset surfaces with hems, cuffs, collars, quilting...),
// polygonized with Surface Nets and skinned with smooth distance-based weights.

// Torso cross-sections [y, rx, rz, cz] in metres (male reference 1.78 m, female 1.65 m).
const M_ROWS = [
  [0.8, 0.1, 0.075, 0.018], [0.86, 0.158, 0.104, 0.022], [0.93, 0.164, 0.101, 0.012], [1.01, 0.147, 0.093, 0.002],
  [1.09, 0.149, 0.096, -0.004], [1.18, 0.159, 0.104, -0.01], [1.27, 0.169, 0.106, -0.012], [1.34, 0.167, 0.097, -0.006],
  [1.41, 0.138, 0.077, 0.004], [1.465, 0.06, 0.05, 0.012],
];
const F_ROWS = [
  [0.74, 0.1, 0.075, 0.018], [0.8, 0.166, 0.107, 0.024], [0.86, 0.163, 0.099, 0.014], [0.93, 0.126, 0.082, 0.002],
  [1.0, 0.128, 0.085, -0.004], [1.08, 0.139, 0.091, -0.008], [1.16, 0.146, 0.092, -0.008], [1.23, 0.145, 0.085, -0.004],
  [1.3, 0.121, 0.069, 0.004], [1.355, 0.055, 0.046, 0.012],
];
const LIMBS = {
  m: { ua: [0.047, 0.037], fa: [0.039, 0.027], th: [0.088, 0.054], ca: [0.05, 0.031], cb: 0.05, delt: [0.05, 0.074, 0.06], hand: 1, foot: 1 },
  f: { ua: [0.041, 0.032], fa: [0.034, 0.024], th: [0.09, 0.052], ca: [0.046, 0.029], cb: 0.046, delt: [0.044, 0.064, 0.054], hand: 0.9, foot: 0.9 },
  k: { ua: [0.032, 0.026], fa: [0.027, 0.02], th: [0.062, 0.04], ca: [0.037, 0.024], cb: 0.036, delt: [0.034, 0.05, 0.042], hand: 0.74, foot: 0.74 },
};

export const TOPS = {
  tee: { t: 0.004, hem: 'hip', mat: MAT.COTTON, collar: 'crew' },
  sweater: { t: 0.009, hem: 'hip', mat: MAT.KNIT, collar: 'crew', ribs: true },
  hoodie: { t: 0.011, hem: 'hip', mat: MAT.COTTON, collar: 'hood', ribs: true, pocket: true },
  jacket: { t: 0.015, hem: 'belt', mat: MAT.JACKET, collar: 'stand', band: true },
  puffer: { t: 0.03, hem: 'hip', mat: MAT.NYLON, collar: 'standBig', quilt: true },
  overcoat: { t: 0.016, hem: 'knee', mat: MAT.WOOL, collar: 'lapel' },
  blazer: { t: 0.011, hem: 'crotch', mat: MAT.WOOL, collar: 'lapel', vneck: true },
  athletic: { t: 0.003, hem: 'hip', mat: MAT.NYLON, collar: 'mock' },
};
export const BOTTOMS = {
  jeans: { t: 0.006, mat: MAT.DENIM, straight: 0.056, belt: true, fade: true },
  chinos: { t: 0.007, mat: MAT.COTTON, straight: 0.058, belt: true },
  slacks: { t: 0.007, mat: MAT.WOOL, straight: 0.057, belt: true },
  leggings: { t: 0.0025, mat: MAT.KNIT },
  joggers: { t: 0.011, mat: MAT.COTTON, cuff: true },
  skirt: { t: 0.004, mat: MAT.WOOL, skirt: true },
};

const V = (a, b, t) => [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t];
const add = (a, b, s = 1) => [a[0] + b[0] * s, a[1] + b[1] * s, a[2] + b[2] * s];
const norm = (a) => {
  const l = Math.hypot(a[0], a[1], a[2]) || 1;
  return [a[0] / l, a[1] / l, a[2] / l];
};
const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];

/** Oriented rounded box with axes (unit vectors) a0,a1,a2 and half extents h. */
function obox(c, a0, a1, a2, h, r) {
  const hx = h[0] - r, hy = h[1] - r, hz = h[2] - r;
  return (x, y, z) => {
    const px = x - c[0], py = y - c[1], pz = z - c[2];
    const qx = Math.abs(px * a0[0] + py * a0[1] + pz * a0[2]) - hx;
    const qy = Math.abs(px * a1[0] + py * a1[1] + pz * a1[2]) - hy;
    const qz = Math.abs(px * a2[0] + py * a2[1] + pz * a2[2]) - hz;
    const mx = Math.max(qx, 0), my = Math.max(qy, 0), mz = Math.max(qz, 0);
    return Math.sqrt(mx * mx + my * my + mz * mz) + Math.min(Math.max(qx, qy, qz), 0) - r;
  };
}

/** Hand frame in bind pose: d = along fingers, t = thumb side (forward), n = palm normal. */
export function handFrame(side) {
  const sa = Math.sin(ARM_ANGLE), ca = Math.cos(ARM_ANGLE);
  return { d: [side * sa, -ca, 0], t: [0, 0, -1], n: [-side * ca, -sa, 0] };
}

/** Build the anatomy SDF groups for a body type. */
function anatomy(type, build, rig) {
  const kid = type === 'k';
  const K = kid ? { x: 0.68, y: 0.73 } : { x: 1, y: 1 };
  const L = LIMBS[type];
  const bw = 1 + 0.07 * build;
  const belly = Math.max(build, 0);
  const rows = (type === 'f' ? F_ROWS : M_ROWS).map(([y, rx, rz, cz]) => {
    const yy = y * K.y;
    const mid = type === 'f' ? 0.98 : 1.04;
    const bel = 1 + 0.16 * belly * Math.exp(-(((y - mid) / 0.12) ** 2));
    return { y: yy, rx: rx * K.x * bw * (1 + 0.04 * belly * Math.exp(-(((y - mid) / 0.12) ** 2))), rz: rz * K.x * bw * bel, cz: cz * K.x - 0.012 * belly * (bel - 1) * 4 };
  });
  const P = (x, y, z) => [x * K.x, y * K.y, z * K.x];
  const R = (r) => r * K.x;
  const torsoLoft = loft(rows);
  const ex = []; // torso extras
  if (type === 'm') {
    ex.push(ellipsoid(...P(-0.062, 1.265, -0.086), 0.072 * bw, 0.052, 0.03 * bw), ellipsoid(...P(0.062, 1.265, -0.086), 0.072 * bw, 0.052, 0.03 * bw));
  }
  if (type === 'f') {
    ex.push(ellipsoid(-0.058, 1.152, -0.07, 0.062, 0.058, 0.05, 0, -0.2), ellipsoid(0.058, 1.152, -0.07, 0.062, 0.058, 0.05, 0, 0.2));
  }
  const gy = type === 'f' ? 0.79 : 0.855;
  ex.push(ellipsoid(...P(-0.068, gy, 0.052), R(0.085) * bw, 0.09 * K.y, R(0.07) * bw), ellipsoid(...P(0.068, gy, 0.052), R(0.085) * bw, 0.09 * K.y, R(0.07) * bw));
  const sy = type === 'f' ? 1.2 : 1.3;
  ex.push(ellipsoid(...P(-0.07, sy, 0.068), R(0.068), 0.085 * K.y, R(0.03)), ellipsoid(...P(0.07, sy, 0.068), R(0.068), 0.085 * K.y, R(0.03)));
  const N = rig.v(B.neck);
  const arms = [], legs = [], traps = [];
  for (const side of [-1, 1]) {
    const sfx = side < 0 ? '_L' : '_R';
    const S = rig.v(B['upperarm' + sfx]), E = rig.v(B['forearm' + sfx]), W = rig.v(B['hand' + sfx]);
    const J = rig.v(B['thigh' + sfx]), Kn = rig.v(B['shin' + sfx]), A = rig.v(B['foot' + sfx]);
    const trap = rcone([side * R(0.03), N[1] - 0.005, N[2] + 0.008], [S[0] * 0.9, S[1] + 0.028 * K.y, S[2]], R(type === 'f' ? 0.038 : 0.045), R(type === 'f' ? 0.03 : 0.034));
    traps.push(trap);
    const delt = ellipsoid(S[0] + side * R(0.012), S[1] - 0.012 * K.y, S[2], L.delt[0] * bw, L.delt[1], L.delt[2] * bw, 0, 0, side * 0.5);
    const ua = rcone(S, E, L.ua[0] * bw, L.ua[1] * bw);
    const bic = rcone(V(S, E, 0.2), V(S, E, 0.75), L.ua[0] * 0.98 * bw, L.ua[1] * 1.04 * bw, 0.9, [0, 0, 1]);
    const fa = rcone(E, W, L.fa[0] * bw, L.fa[1] * bw, 0.82, handFrame(side).n);
    const fab = rcone(V(E, W, 0.08), V(E, W, 0.45), L.fa[0] * 1.08 * bw, L.fa[1] * 1.15 * bw, 0.85, handFrame(side).n);
    const th = rcone([J[0] - side * 0.008, J[1] + 0.035 * K.y, J[2]], Kn, L.th[0] * bw, L.th[1] * bw);
    const quad = ellipsoid(...V(J, Kn, 0.45), L.th[0] * 0.78 * bw, (J[1] - Kn[1]) * 0.42, L.th[0] * 0.72 * bw);
    const knee = sphere(Kn[0], Kn[1], Kn[2] - 0.006, L.ca[0] * 1.02 * bw);
    const ca = rcone(Kn, A, L.ca[0] * bw, L.ca[1] * bw);
    const cm = ellipsoid(...add(V(Kn, A, 0.3), [0, 0, 0.018 * K.x]), L.cb * 1.02 * bw, (Kn[1] - A[1]) * 0.26, L.cb * 0.98 * bw);
    const box = { x0: Math.min(S[0], W[0]) - 0.09, x1: Math.max(S[0], W[0]) + 0.09, y0: W[1] - 0.09, y1: S[1] + 0.12 };
    arms.push({
      side, S, E, W, ua, fa, delt,
      d(x, y, z) {
        if (x < box.x0 || x > box.x1 || y < box.y0 || y > box.y1) return 0.12;
        return smin(smin(smin(delt(x, y, z), ua(x, y, z), 0.03), bic(x, y, z), 0.02), smin(fa(x, y, z), fab(x, y, z), 0.02), 0.02);
      },
    });
    const ly1 = J[1] + 0.2;
    legs.push({
      side, J, Kn, A, th, ca, knee, quad, cm,
      d(x, y, z) {
        if (y > ly1 || Math.abs(x - Kn[0]) > 0.2) return 0.15;
        return smin(smin(th(x, y, z), quad(x, y, z), 0.04), smin(smin(knee(x, y, z), ca(x, y, z), 0.03), cm(x, y, z), 0.03), 0.035);
      },
    });
  }
  const neckStub = rcone([N[0], N[1] - 0.04, N[2] + 0.01], [N[0], N[1] + 0.06 * K.y, N[2] + 0.012], R(type === 'f' ? 0.043 : 0.05), R(type === 'f' ? 0.04 : 0.046));
  const ty0 = rows[0].y - 0.05;
  const torso = (x, y, z) => {
    if (y < ty0) return ty0 - y + 0.05;
    let d = torsoLoft(x, y, z);
    for (let i = 0; i < ex.length; i++) d = smin(d, ex[i](x, y, z), 0.035);
    d = smin(d, traps[0](x, y, z), 0.04);
    d = smin(d, traps[1](x, y, z), 0.04);
    return d;
  };
  return { rows, torso, torsoLoft, arms, legs, neckStub, traps, K, L, N, bw };
}

/**
 * Build all parts of a body archetype.
 * spec: { type:'m'|'f'|'k', build, top, bottom, shoes, coatLen?, opts:[OPT...] }
 * lod: 0 (crowd near), 1 (crowd mid), 2 (crowd far), 'hero' (player).
 */
export function buildBody(spec, lod = 0) {
  const type = spec.type;
  const rig = makeRig(type);
  const A = anatomy(type, spec.build || 0, rig);
  const kid = type === 'k';
  const sc = kid ? 0.72 : type === 'f' ? 0.94 : 1; // clothing thickness scale
  const top = TOPS[spec.top];
  const bot = BOTTOMS[spec.bottom];
  const [Jl, Jr] = [A.legs[0].J, A.legs[1].J];
  const hipY = Jl[1];
  const kneeY = A.legs[0].Kn[1];
  const ankY = A.legs[0].A[1];
  const waistY = hipY + (type === 'f' ? 0.1 : 0.105) * (kid ? 0.75 : 1);
  const hemY = { belt: waistY - 0.07, hip: hipY - 0.012, crotch: hipY - 0.085 * (kid ? 0.7 : 1), knee: kneeY + 0.03 }[top.hem];
  const hems = { hem: hemY };
  const tT = top.t * sc;
  const tB = bot.t * sc;

  // ---- memoized anatomy groups
  let lx = NaN, ly = NaN, lz = NaN;
  const G = { torso: 0, aL: 0, aR: 0, lL: 0, lR: 0 };
  const g = (x, y, z) => {
    if (x === lx && y === ly && z === lz) return G;
    lx = x;
    ly = y;
    lz = z;
    G.torso = A.torso(x, y, z);
    G.aL = A.arms[0].d(x, y, z);
    G.aR = A.arms[1].d(x, y, z);
    G.lL = A.legs[0].d(x, y, z);
    G.lR = A.legs[1].d(x, y, z);
    return G;
  };
  const skin = (x, y, z) => {
    const q = g(x, y, z);
    return Math.min(smin(q.torso, q.aL, 0.03), smin(q.torso, q.aR, 0.03), smin(q.torso, q.lL, 0.035), smin(q.torso, q.lR, 0.035));
  };
  const upperBody = (x, y, z) => {
    const q = g(x, y, z);
    return Math.min(smin(q.torso, q.aL, 0.04), smin(q.torso, q.aR, 0.04));
  };

  // sleeve cut planes (beyond the cuff along the forearm)
  const cuffs = A.arms.map((a) => {
    const d = norm([a.W[0] - a.E[0], a.W[1] - a.E[1], a.W[2] - a.E[2]]);
    const c = add(a.W, d, -0.012);
    return (x, y, z) => (x - c[0]) * d[0] + (y - c[1]) * d[1] + (z - c[2]) * d[2];
  });
  const cuffDist = (x, y, z) => Math.min(-cuffs[0](x, y, z), -cuffs[1](x, y, z)); // distance before the cuff

  const layers = [];
  const sources = makeSources(A, rig, type);

  // ---- top
  const collar = makeCollar(top, A, sc);
  // fill the nape under stand-up collars and lapels so no skin notch shows at the back of the neck
  // (crew and mock necks too: the hero's sweater showed a skin keyhole there). It must reach ~5 mm
  // past the back of the head mesh's neck stub (z ~ N + 0.085) from the stub's cut up to the collar.
  const nape = ['stand', 'standBig', 'lapel', 'crew', 'mock'].includes(top.collar)
    ? ellipsoid(A.N[0], A.N[1] - 0.008, A.N[2] + 0.056 * A.K.x, 0.052 * A.K.x, 0.046, 0.03 * sc + 0.012)
    : null;
  const quilt = top.quilt ? (x, y, z) => {
    // horizontal baffles on the torso, ring baffles on the sleeves
    const onArm = Math.abs(x) > 0.2 * A.K.x;
    const u = onArm ? Math.hypot(x, y - A.arms[0].S[1]) / 0.075 : y / 0.085;
    return 0.009 * Math.sqrt(Math.abs(Math.sin(Math.PI * u)));
  } : null;
  const ribs = top.ribs;
  // the hero's knit, shaped (not only shaded): the body blousing over the hem rib in loose vertical
  // gathers, soft rings bunched at the elbows (deepest in the crease) and drag folds from the
  // armpits; wavelengths of 4-8 cm, so they show in the outline at the hero mesh's resolution
  const heroFolds = lod === 'hero' && ribs ? (() => {
    const arms = A.arms.map((a) => {
      const d = norm([a.W[0] - a.S[0], a.W[1] - a.S[1], a.W[2] - a.S[2]]);
      return { E: a.E, d, ph: a.side > 0 ? 0.7 : 2.1 };
    });
    return (x, y, z, q) => {
      let t = 0;
      const band = y - hemY;
      if (band > 0.04 && band < 0.17) {
        const th = Math.atan2(x, z - 0.01);
        const gat = 0.5 + 0.5 * Math.sin(th * 11 + 1.4 * Math.sin(th * 3 + 0.7));
        t += 0.0105 * Math.sin((Math.PI * (band - 0.04)) / 0.13) * (0.35 + 0.65 * gat);
      }
      const arm = Math.min(q.aL, q.aR);
      if (arm < q.torso - 0.004) {
        const a = arms[q.aL < q.aR ? 0 : 1];
        const u = (x - a.E[0]) * a.d[0] + (y - a.E[1]) * a.d[1] + (z - a.E[2]) * a.d[2];
        const env = Math.exp(-(((u + 0.01) / 0.085) ** 2));
        if (env > 0.02) {
          const crease = 0.45 + 0.55 * smoothstep(0.015, -0.035, z - a.E[2]);
          t += 0.0088 * env * crease * (0.5 + 0.5 * Math.sin((u * 2 * Math.PI) / 0.05 + a.ph));
        }
      } else if (Math.abs(x) > 0.09 && band > 0.12 && y < A.arms[0].S[1] - 0.06) {
        const env = smoothstep(0.09, 0.14, Math.abs(x)) * smoothstep(0.12, 0.2, band);
        t += 0.0044 * env * (0.5 + 0.5 * Math.sin(((band - (Math.abs(x) - 0.1) * 1.3) * 2 * Math.PI) / 0.07));
      }
      return t;
    };
  })() : null;
  const topShell = (x, y, z) => {
    let t = tT;
    if (heroFolds) t += heroFolds(x, y, z, g(x, y, z));
    if (quilt) t += quilt(x, y, z) * sc;
    if (ribs) {
      const band = y - hemY;
      if (band < 0.05) t -= 0.004 * sc;
      else if (band < 0.11) t += 0.003 * sc * Math.sin(((band - 0.05) / 0.06) * Math.PI);
      const cd = cuffDist(x, y, z);
      if (cd < 0.055) t -= 0.003 * sc;
    }
    if (top.band && y - hemY < 0.045) t += 0.003;
    let d = upperBody(x, y, z) - t;
    if (y < waistY + 0.04) {
      const q = g(x, y, z);
      const lower = Math.min(smin(q.torso, q.lL, 0.035), smin(q.torso, q.lR, 0.035)) - (tB + 0.0065 + (ribs && y - hemY < 0.05 ? -0.001 : 0.002));
      d = Math.min(d, lower + 0.04 * smoothstep(waistY - 0.01, waistY + 0.035, y));
    }
    d = smax(smax(smax(d, hemY - y, 0.012), cuffs[0](x, y, z), 0.01), cuffs[1](x, y, z), 0.01);
    if (collar) d = smin(d, collar(x, y, z), top.collar === 'lapel' ? 0.035 : 0.012);
    if (nape) d = smin(d, nape(x, y, z), 0.02);
    if (top.pocket) {
      // kangaroo pocket: a slightly proud panel on the belly
      const px = Math.abs(x) - 0.11 * A.K.x, py = Math.abs(y - (hemY + 0.11)) - 0.07;
      if (z < 0 && px < 0 && py < 0) d -= 0.003 * smoothstep(0, -0.015, Math.max(px, py));
    }
    if (top.vneck) {
      // V opening down to the chest reveals the shirt (+ tie) underneath
      const N = A.N;
      const w = (N[1] + 0.02 - y) * 0.42;
      const v = Math.max(Math.abs(x) - w, y - (N[1] + 0.06), N[1] - 0.24 - y, z + 0.02);
      d = smax(d, -v, 0.006);
    }
    return d;
  };
  const coatLower = top.hem === 'knee' ? skirtLoft(A, waistY + 0.03, hemY, tT + 0.02, 1.14) : null;
  layers.push({
    d: coatLower ? (x, y, z) => smin(topShell(x, y, z), Math.max(coatLower(x, y, z), y - (waistY + 0.02)), 0.015) : topShell,
    region: REGION.TOP,
    mat: top.mat,
    paint(x, y, z, res) {
      // rib-knit hem band, cuffs and crew neck (vertical ribbing in the shader)
      if (ribs && (y - hemY < 0.05 || cuffDist(x, y, z) < 0.055)) res.mat = MAT.RIB;
      if (collar && collar(x, y, z) < 0.004 && top.collar === 'crew') res.mat = MAT.RIB;
    },
    // coat tails follow hips + thighs like a skirt; automatic weights above the waist
    weights: coatLower
      ? (x, y, z, out) => (y < waistY - 0.02 && coatLower(x, y, z) < topShell(x, y, z) + 0.01 ? skirtWeights(x, y, z, hipY, hemY, out) : sourceWeights(sources, x, y, z, 0.02, out))
      : undefined,
  });
  if (top.vneck) {
    // shirt + tie in the V
    const N = A.N;
    layers.push({
      d: (x, y, z) => Math.max(g(x, y, z).torso - 0.004 * sc, y - (N[1] + 0.05), N[1] - 0.28 - y),
      region: REGION.TOP2,
      mat: MAT.COTTON,
      paint(x, y, z, res) {
        if (Math.abs(x) < 0.012 + (N[1] - 0.04 - y) * 0.02 && y < N[1] - 0.03 && z < 0) {
          res.region = REGION.ACC;
          res.mat = MAT.COTTON;
        }
      },
    });
  }

  // ---- bottom
  if (bot.skirt) {
    const sk = skirtLoft(A, waistY, kneeY + 0.07 * (kid ? 0.7 : 1), 0.008 * sc, 1.1);
    layers.push({ d: (x, y, z) => Math.max(sk(x, y, z), y - waistY), region: REGION.BOTTOM, mat: bot.mat, weights: (x, y, z, out) => skirtWeights(x, y, z, hipY, kneeY, out) });
    // tights
    layers.push({ d: (x, y, z) => Math.max(skin(x, y, z) - 0.0015, y - waistY + 0.02, ankY + 0.02 - y), region: REGION.LEG, mat: MAT.KNIT });
  } else {
    const straight = bot.straight ? A.legs.map((l) => rcone([l.Kn[0], l.Kn[1] + 0.06, l.Kn[2]], [l.A[0], ankY + 0.03, l.A[2] + 0.004], bot.straight * A.bw * (kid ? 0.72 : type === 'f' ? 0.94 : 1), bot.straight * 0.97 * A.bw * (kid ? 0.72 : type === 'f' ? 0.94 : 1))) : null;
    const pHem = bot.cuff ? ankY + 0.045 : ankY + 0.03;
    const cuffRing = bot.cuff ? A.legs.map((l) => rcone([l.A[0], pHem, l.A[2]], [l.A[0], pHem + 0.05, l.A[2]], 0.04 * sc, 0.042 * sc)) : null;
    const leg = (i, x, y, z) => {
      const q = g(x, y, z);
      let d = i ? q.lR : q.lL;
      if (straight) d = smin(d, straight[i](x, y, z), 0.05);
      if (cuffRing && y < pHem + 0.07) d = smin(d + 0.006, cuffRing[i](x, y, z), 0.02);
      return d;
    };
    layers.push({
      d: (x, y, z) => {
        const q = g(x, y, z);
        let t = tB;
        if (bot.belt && y > waistY - 0.04) t += 0.003;
        // pooling folds above the shoe
        if (bot.straight && y < ankY + 0.12) t += 0.0025 * Math.sin(y * 160 + x * 40);
        const d = Math.min(smin(q.torso, leg(0, x, y, z), 0.035), smin(q.torso, leg(1, x, y, z), 0.035)) - t;
        return smax(Math.max(d, y - waistY), pHem - y, 0.01);
      },
      region: REGION.BOTTOM,
      mat: bot.mat,
      paint(x, y, z, res) {
        if (bot.belt && y > waistY - 0.036 && y < waistY - 0.004) {
          res.region = REGION.BLACK;
          res.mat = MAT.LEATHER;
          res.shade = 1.6;
          if (Math.abs(x) < 0.025 && z < 0) {
            res.region = REGION.METAL;
            res.mat = MAT.METAL;
          }
        } else if (bot.fade) {
          // worn denim: lighter thigh fronts and knees, darker creases
          for (const l of A.legs) {
            if (Math.abs(x - l.Kn[0]) > 0.12) continue;
            const front = smoothstep(0.0, -0.05, z - l.Kn[2]);
            const thigh = smoothstep(l.Kn[1] - 0.05, l.Kn[1] + 0.08, y) * smoothstep(l.J[1] + 0.02, l.J[1] - 0.12, y);
            const knee = Math.exp(-(((y - l.Kn[1]) / 0.05) ** 2));
            res.shade = 1 + 0.28 * front * Math.max(thigh, knee * 0.8) + 0.05 * noise3(x * 30, y * 30, z * 30);
          }
        }
      },
    });
  }

  // ---- shoes
  const shoes = makeShoes(spec.shoes, A, type);
  layers.push(...shoes.layers);
  // bare skin (only visible where nothing covers it)
  layers.push({ d: skin, region: REGION.SKIN, mat: MAT.SKIN });

  const hero = lod === 'hero';
  const h = hero ? 0.0115 : [0.033, 0.046, 0.085][lod];
  const bodySDF = (x, y, z) => {
    let m = Infinity;
    for (const L of layers) m = Math.min(m, L.d(x, y, z));
    return m;
  };
  const headBlob = sphere(A.N[0], A.N[1] + 0.2 * A.K.y, A.N[2], 0.1 * A.K.x);
  const neckBlob = rcone([A.N[0], A.N[1] - 0.05, A.N[2] + 0.01], [A.N[0], A.N[1] + 0.12, A.N[2] + 0.02], 0.05 * A.K.x, 0.045 * A.K.x);
  const aoSDF = (x, y, z) => Math.min(bodySDF(x, y, z), headBlob(x, y, z), neckBlob(x, y, z));
  const xr = Math.abs(A.arms[1].W[0]) + 0.12;
  const topY = A.N[1] + 0.1;
  const parts = [];
  parts.push(buildPart({ layers, sources, bounds: { min: [-xr, -0.005, -0.3 * A.K.x], max: [xr, topY, 0.24 * A.K.x] }, h, aoSDF, falloff: 0.02 * A.K.x }));
  // hands
  // near LOD crowd hands get real (relaxed, curled) fingers and a separate thumb; farther ones a mitten
  // (the hero's are a size up: at play distance true-scale hands read as undersized)
  for (const side of [-1, 1]) parts.push(cachedHand(rig, side, type, hero || lod === 0 ? 'fingers' : 'mitten', hero ? 0.0042 : [0.0075, 0.016, 0.032][lod], hero ? 1.13 : 1));
  // optional accessories
  const opts = new Set(spec.opts || []);
  const accH = hero ? 0.009 : [0.02, 0.04, 0.06][lod];
  if (opts.has(OPT.SCARF)) parts.push(buildScarf(A, bodySDF, accH, rig, hero || lod === 0));
  if (opts.has(OPT.BACKPACK)) parts.push(buildBackpack(A, bodySDF, accH, rig));
  if (opts.has(OPT.BAG)) parts.push(buildCrossBag(A, bodySDF, accH, rig, hipY));
  if (opts.has(OPT.CAMERA)) parts.push(buildCamera(A, bodySDF, hero || lod === 0 ? 0.012 : lod === 1 ? 0.018 : 0.03, rig));
  if (lod === 0 || hero) {
    if (opts.has(OPT.CUP)) parts.push(buildCup(rig, Math.min(accH, 0.011)));
    if (opts.has(OPT.PHONE)) parts.push(buildPhone(rig, Math.min(accH, 0.008)));
  }
  if (opts.has(OPT.SHOPBAG)) parts.push(buildShopBag(rig, accH));
  if (opts.has(OPT.BRIEFCASE)) parts.push(buildBriefcase(rig, accH));
  return { parts, rig, waistY, hemY: hems.hem, sdf: bodySDF };
}


function makeSources(A, rig, type) {
  const src = [];
  const rows = A.rows;
  const hy = rig.pos[B.hips * 3 + 1], sy = rig.pos[B.spine * 3 + 1], cy = rig.pos[B.chest * 3 + 1];
  const seg = (y0, y1, bone) => {
    const yc = (y0 + y1) / 2, hl = (y1 - y0) / 2;
    src.push({ bone, d: (x, y, z) => A.torsoLoft(x, y, z) + 0.6 * Math.max(0, Math.abs(y - yc) - hl) });
  };
  seg(rows[0].y - 0.1, (hy + sy) / 2, B.hips);
  seg((hy + sy) / 2, (sy + cy) / 2 + 0.02, B.spine);
  seg((sy + cy) / 2 + 0.02, rows[rows.length - 1].y + 0.1, B.chest);
  for (const a of A.arms) {
    const s = a.side < 0 ? '_L' : '_R';
    src.push({ bone: B['upperarm' + s], d: a.ua });
    src.push({ bone: B['upperarm' + s], d: a.delt, bias: 0.004 });
    src.push({ bone: B['forearm' + s], d: a.fa });
    src.push({ bone: B['clavicle' + s], d: A.traps[a.side < 0 ? 0 : 1], bias: 0.006 });
  }
  for (const l of A.legs) {
    const s = l.side < 0 ? '_L' : '_R';
    src.push({ bone: B['thigh' + s], d: l.th });
    src.push({ bone: B['thigh' + s], d: l.quad });
    src.push({ bone: B['shin' + s], d: l.ca });
    src.push({ bone: B['shin' + s], d: l.cm });
    src.push({ bone: B['shin' + s], d: l.knee, bias: 0.01 });
    const T = rig.v(B['toe' + s]);
    src.push({ bone: B['foot' + s], d: rcone([l.A[0], l.A[1] - 0.03, l.A[2] + 0.05], [T[0], 0.03, T[2] + 0.02], 0.045, 0.04) });
    src.push({ bone: B['toe' + s], d: sphere(T[0], 0.03, T[2] - 0.05, 0.045), bias: 0.004 });
  }
  return src;
}

function skirtLoft(A, y0, y1, t, flare) {
  const rows = [];
  const n = 6;
  for (let i = 0; i <= n; i++) {
    const y = y0 + ((y1 - y0) * i) / n;
    const s = A.torsoLoft.sample(Math.max(y, A.rows[1].y));
    const f = i / n;
    const hipW = A.torsoLoft.sample(A.rows[1].y).rx;
    const rx = Math.max(s.rx, hipW * (1 + (flare - 1) * f)) + t + 0.012 * f;
    const rz = Math.max(s.rz, A.torsoLoft.sample(A.rows[1].y).rz * (1 + (flare - 1) * f * 1.3)) + t + 0.01 * f;
    rows.push({ y, rx, rz, cz: s.cz + 0.008 * f, cx: 0 });
  }
  rows.reverse();
  return loft(rows);
}

function skirtWeights(x, y, z, hipY, hemY, out) {
  const f = Math.pow(clamp((hipY + 0.02 - y) / (hipY + 0.02 - hemY), 0, 1), 0.85) * 0.85;
  const side = smoothstep(-0.06, 0.06, x);
  return pairWeights([[B.hips, 1 - f], [B.thigh_R, f * side], [B.thigh_L, f * (1 - side)]], out);
}

function makeCollar(top, A, sc) {
  const N = A.N;
  const k = A.K.x;
  switch (top.collar) {
    case 'crew':
      return torus([N[0], N[1] - 0.005, N[2] + 0.004], 0.058 * k, 0.011 * sc, -0.25, 1.08, 1);
    case 'mock':
      return torus([N[0], N[1] + 0.005, N[2] + 0.006], 0.052 * k, 0.012 * sc, -0.1, 1.05, 1);
    case 'stand':
      return smin(torus([N[0], N[1] + 0.005, N[2] + 0.004], 0.064 * k, 0.014 * sc, -0.18, 1.06, 1), torus([N[0], N[1] + 0.038, N[2] + 0.008], 0.063 * k, 0.012 * sc, -0.18, 1.06, 1), 0.02);
    case 'standBig':
      return smin(torus([N[0], N[1] + 0.01, N[2] + 0.006], 0.072 * k, 0.022 * sc, -0.15, 1.05, 1), torus([N[0], N[1] + 0.05, N[2] + 0.01], 0.07 * k, 0.018 * sc, -0.15, 1.05, 1), 0.03);
    case 'hood': {
      const hood = ellipsoid(N[0], N[1] + 0.01, N[2] + 0.07 * k, 0.12 * k, 0.06 * k, 0.065 * k, -0.3);
      const ring = torus([N[0], N[1] - 0.005, N[2] + 0.01], 0.07 * k, 0.018 * sc, -0.2, 1.08, 1);
      const strings = [rcone([-0.035 * k, N[1] - 0.02, -0.075 * k], [-0.04 * k, N[1] - 0.2 * k, -0.095 * k], 0.0045, 0.004), rcone([0.035 * k, N[1] - 0.02, -0.075 * k], [0.042 * k, N[1] - 0.19 * k, -0.095 * k], 0.0045, 0.004)];
      return (x, y, z) => Math.min(smin(hood(x, y, z), ring(x, y, z), 0.03), strings[0](x, y, z), strings[1](x, y, z));
    }
    case 'lapel': {
      const l = [-1, 1].map((s) => ellipsoid(s * 0.062 * k, N[1] - 0.1 * k, -0.098 * k, 0.04 * k, 0.11 * k, 0.012, 0.15, 0, s * 0.45));
      const ring = torus([N[0], N[1] - 0.005, N[2] + 0.01], 0.068 * k, 0.016 * sc, -0.35, 1.08, 1);
      return (x, y, z) => smin(Math.min(l[0](x, y, z), l[1](x, y, z)), ring(x, y, z), 0.03);
    }
  }
  return null;
}

function makeShoes(kind, A, type) {
  const fs = LIMBS[type].foot;
  const soles = [], uppers = [];
  const soleH = { sneakers: 0.03, runners: 0.034, boots: 0.03, dress: 0.018, tallboots: 0.03 }[kind] * fs;
  for (const l of A.legs) {
    const a = l.A;
    const heel = [a[0], soleH * 0.5, a[2] + 0.06 * fs];
    const toe = [a[0] + l.side * 0.006, soleH * 0.5, a[2] - 0.16 * fs];
    soles.push(rcone(heel, toe, 0.043 * fs, 0.046 * fs, soleH / (0.09 * fs), [0, 1, 0]));
    const up = [];
    up.push(sphere(a[0], a[1] - 0.018 * fs, a[2] + 0.034 * fs, 0.046 * fs));
    up.push(rcone([a[0], a[1] - 0.012 * fs, a[2]], [a[0] + l.side * 0.004, soleH + 0.024 * fs, a[2] - 0.12 * fs], 0.046 * fs, 0.04 * fs));
    up.push(ellipsoid(a[0] + l.side * 0.006, soleH + 0.015 * fs, a[2] - 0.148 * fs, 0.043 * fs, 0.03 * fs, 0.058 * fs));
    if (kind === 'dress') up.push(ellipsoid(a[0] + l.side * 0.006, soleH + 0.012 * fs, a[2] - 0.16 * fs, 0.04 * fs, 0.024 * fs, 0.06 * fs));
    if (kind === 'boots') up.push(rcone([a[0], a[1] - 0.01, a[2] + 0.012], [a[0], a[1] + 0.12 * fs, a[2] + 0.014], 0.05 * fs, 0.052 * fs));
    if (kind === 'tallboots') up.push(rcone([a[0], a[1] - 0.01, a[2] + 0.012], [l.Kn[0], l.Kn[1] - 0.06, l.Kn[2] + 0.01], 0.05 * fs, 0.058 * fs));
    else up.push(rcone([a[0], a[1] - 0.01, a[2] + 0.01], [a[0], a[1] + 0.035 * fs, a[2] + 0.012], 0.043 * fs, 0.042 * fs));
    uppers.push(up);
  }
  const mat = kind === 'sneakers' || kind === 'runners' ? MAT.CANVAS : MAT.LEATHER;
  const upperD = (x, y, z) => {
    let m = Infinity;
    for (const up of uppers) {
      let d = up[0](x, y, z);
      for (let i = 1; i < up.length; i++) d = smin(d, up[i](x, y, z), 0.025);
      d = Math.max(d, soleH * 0.6 - y);
      if (d < m) m = d;
    }
    return m;
  };
  const soleD = (x, y, z) => Math.min(soles[0](x, y, z), soles[1](x, y, z));
  return {
    layers: [
      {
        d: upperD,
        region: REGION.SHOES,
        mat,
        paint(x, y, z, res) {
          if ((kind === 'sneakers' || kind === 'runners') && y < soleH + 0.022) {
            // toe cap + side stripe in the accent color
            res.region = REGION.SOLE;
            res.shade = 0.97;
          }
        },
      },
      { d: soleD, region: REGION.SOLE, mat: MAT.RUBBER },
    ],
  };
}

// ---------------------------------------------------------------- hands
const HANDS = new Map();
function cachedHand(rig, side, type, style, h, scale = 1) {
  const key = `${type}|${side}|${style}|${h}|${scale}`;
  let p = HANDS.get(key);
  if (!p) HANDS.set(key, (p = buildHand(rig, side, type, style, h, scale)));
  return p; // read-only: parts are copied when merged
}

export function buildHand(rig, side, type, style, h, scale = 1) {
  const s = side < 0 ? '_L' : '_R';
  const hs = LIMBS[type].hand * scale;
  const { d, t, n } = handFrame(side);
  const W = rig.v(B['hand' + s]);
  const palmC = add(W, d, 0.048 * hs);
  const palm = obox(palmC, d, t, n, [0.046 * hs, 0.041 * hs, 0.0135 * hs], 0.011 * hs);
  const wrist = rcone(add(W, d, -0.07 * hs), add(W, d, 0.012 * hs), 0.027 * hs, 0.025 * hs, 0.78, n);
  const fingers = [];
  const rot = (a, b, ang) => norm(add(a.map((v) => v * Math.cos(ang)), b, Math.sin(ang)));
  if (style === 'fingers') {
    // relaxed cascade: three phalanges per finger, each joint a little more bent from index to pinky,
    // so the hand at rest is softly curled (the fingers bone only adds to this)
    const offs = [0.0245, 0.0083, -0.0079, -0.0232], len = [[0.04, 0.025, 0.02], [0.044, 0.028, 0.021], [0.041, 0.027, 0.02], [0.033, 0.021, 0.018]];
    const rr = [0.0086, 0.0089, 0.0084, 0.0074];
    const bend = [[0.22, 0.42, 0.24], [0.28, 0.5, 0.28], [0.33, 0.58, 0.31], [0.38, 0.66, 0.34]];
    const fan = [0.06, 0.0, -0.05, -0.11];
    for (let i = 0; i < 4; i++) {
      const df = rot(d, t, fan[i]);
      let k = add(add(W, d, (0.088 - (i === 3 ? 0.006 : 0)) * hs), t, offs[i] * hs);
      let ang = 0;
      for (let j = 0; j < 3; j++) {
        ang += bend[i][j];
        const k2 = add(k, rot(df, n, ang), len[i][j] * hs);
        const r0 = rr[i] * (1 - j * 0.09) * hs, r1 = rr[i] * (0.91 - j * 0.09) * hs;
        fingers.push(rcone(k, k2, r0, r1));
        k = k2;
      }
    }
  } else {
    // curled mitten: proximal and distal blocks bent toward the palm, thumb kept apart
    const dA = rot(d, n, 0.38), nA = rot(n, d, -0.38);
    const dB = rot(d, n, 1.05), nB = rot(n, d, -1.05);
    const k0 = add(add(W, d, 0.084 * hs), t, -0.002 * hs);
    const kA = add(k0, dA, 0.046 * hs);
    fingers.push(obox(add(k0, dA, 0.023 * hs), dA, t, nA, [0.024 * hs, 0.037 * hs, 0.0105 * hs], 0.0095 * hs));
    fingers.push(obox(add(kA, dB, 0.019 * hs), dB, t, nB, [0.02 * hs, 0.034 * hs, 0.009 * hs], 0.0085 * hs));
  }
  const mit = style !== 'fingers';
  const tb = add(add(add(W, d, 0.024 * hs), t, 0.026 * hs), n, 0.009 * hs);
  const tm = add(tb, norm([d[0] * 0.5 + t[0] * 0.72 + n[0] * 0.38, d[1] * 0.5 + t[1] * 0.72 + n[1] * 0.38, d[2] * 0.5 + t[2] * 0.72 + n[2] * 0.38]), (mit ? 0.046 : 0.042) * hs);
  const tt = add(tm, norm([d[0] * 0.78 + t[0] * 0.28 + n[0] * 0.52, d[1] * 0.78 + t[1] * 0.28 + n[1] * 0.52, d[2] * 0.78 + t[2] * 0.28 + n[2] * 0.52]), 0.032 * hs);
  const thumb = [rcone(tb, tm, 0.0125 * hs, 0.0105 * hs), rcone(tm, tt, 0.0105 * hs, 0.0088 * hs)];
  const fd = (x, y, z) => {
    let m = Infinity;
    for (const f of fingers) m = Math.min(m, f(x, y, z));
    return m;
  };
  const sdf = (x, y, z) => smin(smin(smin(palm(x, y, z), fd(x, y, z), 0.008 * hs), Math.min(thumb[0](x, y, z), thumb[1](x, y, z)), 0.014 * hs), wrist(x, y, z), 0.016 * hs);
  const c = add(W, d, 0.05 * hs);
  const r = 0.14 * hs;
  const sources = [
    { bone: B['forearm' + s], d: wrist, bias: 0.004 },
    { bone: B['hand' + s], d: palm },
    { bone: B['hand' + s], d: (x, y, z) => Math.min(thumb[0](x, y, z), thumb[1](x, y, z)) },
    { bone: B['fingers' + s], d: fd },
  ];
  return buildPart({ layers: [{ d: sdf, region: REGION.SKIN, mat: MAT.SKIN }], sources, bounds: { min: [c[0] - r, c[1] - r, c[2] - r * 0.75], max: [c[0] + r, c[1] + r, c[2] + r * 0.75] }, h, falloff: 0.009 * hs, aoScale: 0.006 });
}

// ---------------------------------------------------------------- accessories
function surfacePoint(sdf, x, y, dirZ, off) {
  // march along z toward the body from in front (dirZ=+1) or from behind (dirZ=-1)
  const z0 = dirZ > 0 ? -0.5 : 0.5;
  const t = marchTo(sdf, x, y, z0, 0, 0, dirZ, 1);
  return z0 + dirZ * t - dirZ * off;
}

/**
 * A strap or tail lying on the clothed body: the x/y path is resampled every `step` meters and each
 * point is lifted onto the body surface (front dirZ=+1, back -1) plus `off`, so it rides over collars,
 * quilting and bellies instead of cutting through them. Returns the capsule SDFs of the chain.
 */
function surfaceChain(sdf, path, dirZ, off, r0, r1 = r0, flat = 1, axis = [0, 0, 1], step = 0.035) {
  const xy = [];
  for (let i = 0; i < path.length - 1; i++) {
    const [ax, ay] = path[i], [bx, by] = path[i + 1];
    const n = Math.max(1, Math.ceil(Math.hypot(bx - ax, by - ay) / step));
    for (let j = 0; j < n; j++) xy.push([ax + ((bx - ax) * j) / n, ay + ((by - ay) * j) / n]);
  }
  xy.push(path[path.length - 1]);
  const P = xy.map(([x, y]) => [x, y, surfacePoint(sdf, x, y, dirZ, off)]);
  const out = [];
  for (let i = 1; i < P.length; i++) {
    const t0 = (i - 1) / (P.length - 1), t1 = i / (P.length - 1);
    out.push(rcone(P[i - 1], P[i], r0 + (r1 - r0) * t0, r0 + (r1 - r0) * t1, flat, axis));
  }
  out.points = P;
  return out;
}
const minOf = (fs) => (x, y, z) => {
  let m = Infinity;
  for (const f of fs) m = Math.min(m, f(x, y, z));
  return m;
};

function buildScarf(A, sdf, h, rig, near = true) {
  const N = A.N, k = A.K.x;
  // the wrap sits outside whatever is at the neck: bare neck, crew collar, stand-up collar or hood
  const neck = rcone([N[0], N[1] - 0.05, N[2] + 0.01], [N[0], N[1] + 0.12, N[2] + 0.02], 0.05 * k, 0.045 * k);
  const body = (x, y, z) => Math.min(sdf(x, y, z), neck(x, y, z));
  const ringR = (yc, zc) => {
    let R = 0.05 * k;
    for (let i = 0; i < 12; i++) {
      const a = (i / 12) * Math.PI * 2, dx = Math.sin(a), dz = Math.cos(a);
      R = Math.max(R, 0.12 - marchTo(body, N[0] + dx * 0.12, yc, zc + dz * 0.12, -dx, 0, -dz, 0.12));
    }
    return Math.min(R, 0.095 * k);
  };
  const y1 = N[1] + 0.006, y2 = N[1] + 0.036 * k, z1 = N[2] + 0.004, z2 = N[2] + 0.006;
  const R1 = ringR(y1, z1) + 0.02 * k, R2 = ringR(y2, z2) + 0.017 * k;
  const ring = torus([N[0], y1, z1], R1, 0.022 * k, -0.16, 1.05, 1);
  const ring2 = torus([N[0], y2, z2], R2, 0.019 * k, -0.1, 1.04, 1);
  const wrap = (x, y, z) => smin(ring(x, y, z), ring2(x, y, z), 0.02);
  // a loose knot under the chin, then two flat knit tails hanging over the chest (the front one
  // shorter and slightly twisted), each following the body's surface
  const kz = z1 - R1 * Math.cos(0.16) - 0.012 * k;
  const knot = ellipsoid(-0.014 * k, y1 - 0.03 * k, kz, 0.03 * k, 0.027 * k, 0.021 * k);
  const tailA = surfaceChain(sdf, [[-0.022 * k, y1 - 0.05 * k], [-0.04 * k, N[1] - 0.17 * k], [-0.05 * k, N[1] - 0.31 * k]], 1, 0.016 * k, 0.03 * k, 0.035 * k, 0.4);
  const tailB = surfaceChain(sdf, [[0.0, y1 - 0.055 * k], [0.008 * k, N[1] - 0.15 * k], [0.014 * k, N[1] - 0.235 * k]], 1, 0.03 * k, 0.028 * k, 0.032 * k, 0.4, [0.3, 0, 0.95]);
  const tA = minOf(tailA), tB = minOf(tailB);
  const ends = [tailA.points[tailA.points.length - 1][1], tailB.points[tailB.points.length - 1][1]];
  const d = near
    ? (x, y, z) => smin(smin(wrap(x, y, z), knot(x, y, z), 0.012), Math.min(tA(x, y, z), tB(x, y, z)), 0.008)
    : (x, y, z) => smin(wrap(x, y, z), knot(x, y, z), 0.012);
  return buildPart({
    layers: [{
      d, region: REGION.ACC, mat: MAT.KNIT,
      paint: (x, y, z, res) => {
        // knit ribs: bands around the wrap, lengthwise ribs and a fringe on the tails
        if (y < y1 - 0.05 * k && near) {
          res.shade = 0.9 + 0.1 * Math.sin(x * 300 + y * 12);
          const end = tB(x, y, z) < tA(x, y, z) ? ends[1] : ends[0];
          if (y < end + 0.025 * k) res.shade *= 0.78 + 0.22 * Math.abs(Math.sin(x * 480));
          else if (y < end + 0.034 * k) res.shade *= 0.8; // the row where the fringe is knotted on
        } else res.shade = 0.88 + 0.12 * Math.sin(y * 150 + Math.atan2(x, z - N[2]) * 2);
      },
    }],
    sources: [],
    bounds: { min: [-0.15 * k, N[1] - 0.37 * k, -0.25 * k], max: [0.15 * k, N[1] + 0.09 * k, 0.15 * k] },
    h: near ? Math.min(h, 0.01) : Math.min(h, 0.03),
    opt: OPT.SCARF,
    rigid: B.chest,
    postWeights: (x, y, z, out) => {
      if (y > N[1] - 0.02) pairWeights([[B.neck, 0.5], [B.chest, 0.5]], out);
    },
  });
}

function buildBackpack(A, sdf, h, rig) {
  // Daypack: rounded body with a domed top, padded bulge, zippered front pocket, webbing straps over
  // the shoulders, a top grab handle and a dark base panel. Seams and zippers are painted per vertex.
  const k = A.K.x;
  const X = [1, 0, 0], Y = [0, 1, 0], Z = [0, 0, 1];
  const y = rig.pos[B.chest * 3 + 1] + 0.0 * k;
  const bz = surfacePoint(sdf, 0, y, -1, 0.0);
  const zc = bz + 0.068 * k;
  const yb = y - 0.2 * k, yt = y + 0.205 * k; // base and crown
  const body = obox([0, y - 0.055 * k, zc], X, Y, Z, [0.135 * k, 0.15 * k, 0.058 * k], 0.05 * k);
  const dome = ellipsoid(0, y + 0.07 * k, zc, 0.128 * k, 0.135 * k, 0.056 * k);
  const bulge = ellipsoid(0, y - 0.03 * k, zc + 0.026 * k, 0.11 * k, 0.16 * k, 0.05 * k);
  const pocket = obox([0, y - 0.105 * k, zc + 0.066 * k], X, Y, Z, [0.098 * k, 0.07 * k, 0.026 * k], 0.022 * k);
  const handle = torus([0, yt - 0.006 * k, zc - 0.012 * k], 0.024 * k, 0.0065, Math.PI / 2);
  const main = (x, yy, z) => smin(smin(body(x, yy, z), dome(x, yy, z), 0.05 * k), bulge(x, yy, z), 0.03 * k);
  const straps = [];
  for (const sd of [-1, 1]) {
    const x = sd * 0.075 * k;
    const p0 = [x, y + 0.15 * k, bz + 0.03];
    const topY = A.N[1] - 0.005;
    const p1 = [sd * 0.095 * k, topY + 0.014, 0.0];
    const fy = y + 0.08 * k;
    const p2 = [sd * 0.105 * k, fy, surfacePoint(sdf, sd * 0.105 * k, fy, 1, 0.006)];
    const p3 = [sd * 0.125 * k, y - 0.13 * k, surfacePoint(sdf, sd * 0.16 * k, y - 0.13 * k, 1, 0.0) + 0.035 * k];
    const sh = [sd * 0.105 * k, A.N[1] - 0.03, surfacePoint(sdf, sd * 0.105 * k, A.N[1] - 0.03, 1, 0.007)];
    straps.push(
      rcone(p0, p1, 0.013, 0.013, 0.3, [0, 1, 0]), rcone(p1, sh, 0.013, 0.013, 0.3, [0, 1, 0]),
      rcone(sh, p2, 0.013, 0.012, 0.3, [0, 0, 1]), rcone(p2, p3, 0.009, 0.009, 0.35, [0, 0, 1]),
      rcone(p3, [sd * 0.12 * k, yb + 0.03 * k, bz + 0.03], 0.008, 0.008),
    );
  }
  const strapD = (x, yy, z) => {
    let m = handle(x, yy, z);
    for (const st of straps) m = Math.min(m, st(x, yy, z));
    return m;
  };
  const zipZ = zc + 0.03 * k; // main zipper runs over the crown and down the sides
  return buildPart({
    layers: [
      { d: strapD, region: REGION.BLACK, mat: MAT.CANVAS },
      {
        d: pocket, region: REGION.ACC, mat: MAT.CANVAS, shade: 0.9,
        paint: (x, yy, z, res) => {
          const top = y - 0.105 * k + 0.07 * k;
          if (Math.abs(yy - (top - 0.012 * k)) < 0.0055 && z > zc + 0.07 * k) res.shade = 0.4; // pocket zipper
          else if (Math.abs(Math.abs(x) - 0.094 * k) < 0.005) res.shade = 0.72; // side seams
        },
      },
      {
        d: main, region: REGION.ACC, mat: MAT.CANVAS,
        paint: (x, yy, z, res) => {
          if (yy < yb + 0.035 * k) { res.region = REGION.BLACK; return; } // base panel
          if (yy > y - 0.08 * k && Math.abs(z - zipZ) < 0.0055) res.shade = 0.42; // main zipper
          else if (Math.abs(z - (zc - 0.04 * k)) < 0.0045) res.shade = 0.7; // back-panel piping
        },
      },
    ],
    sources: [],
    bounds: { min: [-0.2 * k, yb - 0.08 * k, -0.2 * k], max: [0.2 * k, A.N[1] + 0.06, bz + 0.2 * k] },
    h: h <= 0.02 ? Math.min(h, 0.011) : h,
    opt: OPT.BACKPACK,
    rigid: B.chest,
  });
}

function buildCrossBag(A, sdf, h, rig, hipY) {
  const k = A.K.x;
  const by = hipY + 0.06 * k;
  const bx = 0.17 * k;
  const bz = surfacePoint(sdf, bx, by, 1, 0) + 0.0;
  const bag0 = obox([bx + 0.03 * k, by, bz - 0.01], [0.94, 0, 0.34], [0, 1, 0], [-0.34, 0, 0.94], [0.12 * k, 0.09 * k, 0.03 * k], 0.026 * k);
  // a flap folds over the front face of the pouch
  const flap = obox([bx + 0.03 * k + 0.34 * 0.03 * k, by + 0.035 * k, bz - 0.01 - 0.94 * 0.03 * k], [0.94, 0, 0.34], [0, 1, 0], [-0.34, 0, 0.94], [0.122 * k, 0.058 * k, 0.005], 0.004);
  const bag = (x, y, z) => smin(bag0(x, y, z), flap(x, y, z), 0.006);
  // the strap must survive the coarse LODs: a finer grid for this part and a strap at least ~0.7 cells thick
  const hb = h <= 0.02 ? Math.min(h, 0.011) : h <= 0.04 ? 0.022 : 0.035;
  const sr = Math.max(0.01, hb * 0.7);
  // flat webbing lying on the clothes, clear of the body mesh (coarser LODs cut deeper chords)
  const off = sr * 0.5 + 0.004 + h * 0.36;
  const fl = clamp(hb / (1.6 * sr), 0.6, 1); // never thinner than the grid can hold
  const sx = -0.105 * k;
  const topY = A.N[1] + 0.2 - marchTo(sdf, sx, A.N[1] + 0.2, 0.0, 0, -1, 0, 0.4) + off;
  const front = surfaceChain(sdf, [[sx, A.N[1] - 0.06], [-0.02 * k, A.N[1] - 0.22 * k], [0.12 * k, hipY + 0.2 * k]], 1, off, sr, sr, fl);
  const backC = surfaceChain(sdf, [[sx, A.N[1] - 0.06], [0.1 * k, hipY + 0.25 * k]], -1, off, sr, sr, fl);
  const fp = front.points[0], bp = backC.points[0];
  const over = [rcone(fp, [sx, topY, 0.0], sr, sr, fl, [0, 1, 0]), rcone([sx, topY, 0.0], bp, sr, sr, fl, [0, 1, 0])];
  // the last stretch past the hip runs straight down to the bag's top corners
  const fEnd = front.points[front.points.length - 1], bEnd = backC.points[backC.points.length - 1];
  const strap = [...front, ...backC, ...over, rcone(fEnd, [bx, by + 0.08 * k, bz - 0.01], sr * 0.9, sr * 0.9), rcone(bEnd, [bx + 0.05 * k, by + 0.08 * k, bz + 0.03], sr * 0.9, sr * 0.9)];
  const sd = minOf(strap);
  return buildPart({
    layers: [
      { d: bag, region: REGION.ACC, mat: MAT.LEATHER, paint: (x, y, z, res) => (res.shade = flap(x, y, z) < 0.002 ? (Math.abs(y - (by - 0.023 * k)) < 0.006 ? 0.6 : 0.84) : 1) },
      { d: sd, region: REGION.ACC, mat: MAT.LEATHER, shade: 0.55 },
    ],
    sources: [],
    bounds: { min: [-0.2 * k, by - 0.12 * k, -0.22 * k], max: [0.25 * k, A.N[1] + 0.05, 0.2 * k] },
    h: hb,
    opt: OPT.BAG,
    rigid: B.chest,
    postWeights: (x, y, z, out) => {
      if (y < hipY + 0.16 * k) pairWeights([[B.hips, 0.7], [B.spine, 0.3]], out);
      else if (y < hipY + 0.3 * k) pairWeights([[B.spine, 0.6], [B.chest, 0.4]], out);
    },
  });
}

function buildCamera(A, sdf, h, rig) {
  const k = A.K.x;
  const cy = A.N[1] - 0.27 * k;
  const fz = surfacePoint(sdf, 0, cy, 1, 0);
  const body = obox([0, cy, fz - 0.032], [1, 0, 0], [0, 1, 0], [0, 0, 1], [0.064, 0.044, 0.028], 0.008);
  const lens = rcone([0, cy - 0.004, fz - 0.05], [0, cy - 0.004, fz - 0.105], 0.03, 0.028);
  const cr = Math.max(0.006, h * 0.45);
  const strap = [-1, 1].map((s) => rcone([s * 0.055, cy + 0.03, fz - 0.03], [s * 0.075 * k, A.N[1] + 0.005, surfacePoint(sdf, s * 0.075 * k, A.N[1] - 0.01, 1, 0.003) - (cr - 0.006)], cr, cr));
  const strapBack = torus([0, A.N[1] + 0.005, A.N[2] + 0.006], 0.07 * k, 0.006, -0.2, 1.06, 1);
  const sd = (x, y, z) => Math.min(strap[0](x, y, z), strap[1](x, y, z), Math.max(strapBack(x, y, z), -z - 0.02));
  return buildPart({
    layers: [
      { d: (x, y, z) => smin(body(x, y, z), lens(x, y, z), 0.006), region: REGION.BLACK, mat: MAT.PLASTIC, paint: (x, y, z, res) => { if (z < fz - 0.1) { res.region = REGION.METAL; res.mat = MAT.METAL; } } },
      { d: sd, region: REGION.BLACK, mat: MAT.CANVAS },
    ],
    sources: [],
    bounds: { min: [-0.12 * k, cy - 0.07, fz - 0.13], max: [0.12 * k, A.N[1] + 0.05, 0.1 * k] },
    h,
    opt: OPT.CAMERA,
    rigid: B.chest,
  });
}

function buildCup(rig, h) {
  const { d, t, n } = handFrame(1);
  const W = rig.v(B.hand_R);
  const hs = rig.type === 'k' ? 0.74 : rig.type === 'f' ? 0.9 : 1;
  const c = add(add(W, d, 0.062 * hs), n, 0.042 * hs);
  const a = add(c, t, -0.062), b = add(c, t, 0.058);
  const cup = rcone(a, b, 0.029, 0.037);
  const lid = rcone(b, add(b, t, 0.012), 0.039, 0.035);
  return buildPart({
    layers: [
      { d: cup, region: REGION.WHITE, mat: MAT.PAPER, paint: (x, y, z, res) => { const s = (x - c[0]) * t[0] + (y - c[1]) * t[1] + (z - c[2]) * t[2]; if (s > -0.03 && s < 0.025) res.region = REGION.ACC; } },
      { d: lid, region: REGION.WHITE, mat: MAT.PLASTIC, shade: 0.92 },
    ],
    sources: [],
    bounds: { min: [c[0] - 0.09, c[1] - 0.09, c[2] - 0.09], max: [c[0] + 0.09, c[1] + 0.09, c[2] + 0.09] },
    h,
    opt: OPT.CUP,
    rigid: B.hand_R,
  });
}

function buildPhone(rig, h) {
  const { d, t, n } = handFrame(-1);
  const W = rig.v(B.hand_L);
  const hs = rig.type === 'k' ? 0.74 : rig.type === 'f' ? 0.9 : 1;
  const c = add(add(W, d, 0.07 * hs), n, 0.018 * hs);
  const body = obox(c, d, t, n, [0.072, 0.035, 0.0048], 0.004);
  return buildPart({
    layers: [{ d: body, region: REGION.BLACK, mat: MAT.PLASTIC, paint: (x, y, z, res) => { const s = (x - c[0]) * n[0] + (y - c[1]) * n[1] + (z - c[2]) * n[2]; if (s > 0.0035) res.region = REGION.SCREEN; } }],
    sources: [],
    bounds: { min: [c[0] - 0.09, c[1] - 0.09, c[2] - 0.09], max: [c[0] + 0.09, c[1] + 0.09, c[2] + 0.09] },
    h,
    opt: OPT.PHONE,
    rigid: B.hand_L,
  });
}

function buildShopBag(rig, h) {
  const { d, t, n } = handFrame(-1);
  const W = rig.v(B.hand_L);
  const c = add(W, d, 0.32);
  // soft paper: a little wider at the base, the broad faces bowing out under the weight
  const body = obox(c, d, t, n, [0.145, 0.125, 0.05], 0.014);
  const base = obox(add(c, d, 0.07), d, t, n, [0.075, 0.135, 0.058], 0.02);
  const bag = (x, y, z) => {
    const s = (x - c[0]) * d[0] + (y - c[1]) * d[1] + (z - c[2]) * d[2];
    const ct = (x - c[0]) * t[0] + (y - c[1]) * t[1] + (z - c[2]) * t[2];
    return smin(body(x, y, z), base(x, y, z), 0.03) - 0.008 * Math.max(0, 1 - (s / 0.14) ** 2) * Math.max(0, 1 - (ct / 0.125) ** 2);
  };
  // two rope handles run from the rim into the curled fingers
  const hb = h <= 0.02 ? 0.013 : h <= 0.04 ? 0.024 : 0.035;
  const hr = Math.max(0.0075, hb * 0.5);
  const grip = add(W, d, 0.085);
  const ropes = [-1, 1].map((s) => rcone(add(add(c, d, -0.145), t, s * 0.05), add(grip, t, s * 0.008), hr, hr));
  return buildPart({
    layers: [
      { d: bag, region: REGION.ACC, mat: MAT.PAPER, paint: (x, y, z, res) => { const s = (x - c[0]) * d[0] + (y - c[1]) * d[1] + (z - c[2]) * d[2]; if (Math.abs(s + 0.02) < 0.035) res.region = REGION.WHITE; if (s < -0.118) res.shade = 0.8; if (Math.abs(s + 0.118) < 0.004) res.shade = 0.6; } },
      { d: (x, y, z) => Math.min(ropes[0](x, y, z), ropes[1](x, y, z)), region: REGION.BLACK, mat: MAT.COTTON },
    ],
    sources: [],
    bounds: { min: [c[0] - 0.25, c[1] - 0.3, c[2] - 0.25], max: [c[0] + 0.25, c[1] + 0.3, c[2] + 0.25] },
    h: hb,
    opt: OPT.SHOPBAG,
    rigid: B.hand_L,
  });
}

function buildBriefcase(rig, h) {
  const { d, t, n } = handFrame(1);
  const W = rig.v(B.hand_R);
  const c = add(W, d, 0.24);
  const box = obox(c, d, t, n, [0.14, 0.2, 0.042], 0.012);
  const handle = rcone(add(add(c, d, -0.15), t, -0.045), add(add(c, d, -0.15), t, 0.045), 0.009, 0.009);
  const h1 = rcone(add(add(c, d, -0.15), t, -0.045), add(add(c, d, -0.135), t, -0.05), 0.008, 0.008);
  const h2 = rcone(add(add(c, d, -0.15), t, 0.045), add(add(c, d, -0.135), t, 0.05), 0.008, 0.008);
  return buildPart({
    layers: [
      { d: box, region: REGION.ACC, mat: MAT.LEATHER, paint: (x, y, z, res) => { const s = (x - c[0]) * d[0] + (y - c[1]) * d[1] + (z - c[2]) * d[2]; if (Math.abs(s + 0.09) < 0.006) res.region = REGION.METAL; } },
      { d: (x, y, z) => Math.min(handle(x, y, z), h1(x, y, z), h2(x, y, z)), region: REGION.BLACK, mat: MAT.LEATHER },
    ],
    sources: [],
    bounds: { min: [c[0] - 0.27, c[1] - 0.27, c[2] - 0.27], max: [c[0] + 0.27, c[1] + 0.27, c[2] + 0.27] },
    h: Math.max(h, 0.02),
    opt: OPT.BRIEFCASE,
    rigid: B.hand_R,
  });
}
