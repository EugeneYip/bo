import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';

// Geometry kit for procedural street furniture.
//
// Every prop model is assembled from primitive parts. Each part carries its own surface description
// baked into vertex attributes so a whole model renders with ONE material / ONE draw call:
//   color  (vec3)  linear albedo
//   surf   (vec4)  x = roughness, y = metalness, z = emissive channel (see CH), w = grime/detail amount
// Models face -z (three.js "forward"), origin at the base centre, y up, metres.

export const CH = {
  NONE: 0,
  LAMP: 1, // warm lamp glass, lit at night
  RED: 2, // traffic lenses (lit by per-instance state)
  YELLOW: 3,
  GREEN: 4,
  HAND: 5, // pedestrian "don't walk" hand
  WALK: 6, // pedestrian "walk" figure
  PANEL: 7, // backlit panels (shelter ads, kiosks, station signs): glow at night, faint by day
  GLASS: 8, // clear/tinted glass (high gloss, slightly see-through look)
  SCREEN: 9, // small always-on screens/LEDs
  FILM: 10, // glossy plastic film (trash bags): a thin sky sheen along the folds, no tint
};

const _m = new THREE.Matrix4();
const _q = new THREE.Quaternion();
const _e = new THREE.Euler();
const _s = new THREE.Vector3();
const _p = new THREE.Vector3();

/** Build a transform. r = [rx, ry, rz] radians, s = number | [sx, sy, sz]. */
export function T(x = 0, y = 0, z = 0, r = null, s = null) {
  _p.set(x, y, z);
  if (r) _q.setFromEuler(_e.set(r[0] || 0, r[1] || 0, r[2] || 0, 'YXZ'));
  else _q.identity();
  if (s == null) _s.set(1, 1, 1);
  else if (typeof s === 'number') _s.set(s, s, s);
  else _s.set(s[0], s[1], s[2]);
  return new THREE.Matrix4().compose(_p, _q, _s);
}

const colorCache = new Map();
function lin(hex) {
  let c = colorCache.get(hex);
  if (!c) {
    c = new THREE.Color(hex); // sRGB hex -> linear working space
    colorCache.set(hex, c);
  }
  return c;
}

/** Surface presets (sRGB albedo, roughness, metalness, grime). */
export const S = {
  iron: { color: 0x2d3430, rough: 0.42, metal: 0.05, grime: 1 }, // painted cast iron, black-green
  ironGreen: { color: 0x24402e, rough: 0.42, metal: 0.05, grime: 1 },
  ironBlack: { color: 0x2b302e, rough: 0.4, metal: 0.05, grime: 1 },
  steel: { color: 0x8d9296, rough: 0.38, metal: 0.75, grime: 0.7 },
  galv: { color: 0x9a9f9f, rough: 0.55, metal: 0.6, grime: 0.9 },
  darkSteel: { color: 0x4a4f53, rough: 0.45, metal: 0.35, grime: 0.8 },
  chrome: { color: 0xd8dde0, rough: 0.12, metal: 1, grime: 0.2 },
  brass: { color: 0xb08a3e, rough: 0.3, metal: 0.95, grime: 0.6 },
  copper: { color: 0x5f9a85, rough: 0.7, metal: 0.1, grime: 1 }, // verdigris patina
  // stone presets store grime + 2: the shader adds granite grain (mica, feldspar, quartz) + relief
  granite: { color: 0xa3a19d, rough: 0.72, metal: 0, grime: 2.4 },
  graniteDark: { color: 0x7a7976, rough: 0.76, metal: 0, grime: 2.45 },
  // ashlar (grime + 4): granite grain plus staggered block courses with recessed joints
  graniteBlock: { color: 0xaeaba5, rough: 0.74, metal: 0, grime: 4.4 },
  concrete: { color: 0xa39e95, rough: 0.92, metal: 0, grime: 1 },
  rubber: { color: 0x1a1a1a, rough: 0.85, metal: 0, grime: 0.3 },
  plasticBlack: { color: 0x202224, rough: 0.55, metal: 0, grime: 0.5 },
  wood: { color: 0x2f5a36, rough: 0.62, metal: 0, grime: 1 }, // green-painted slats
  woodRaw: { color: 0x7a5a3a, rough: 0.8, metal: 0, grime: 1 },
  pole: { color: 0x5b4836, rough: 0.9, metal: 0, grime: 1 }, // creosoted utility pole
  glassClear: { color: 0x8fa3ad, rough: 0.05, metal: 0.1, grime: 0.15, ch: CH.GLASS },
  glassDark: { color: 0x1d262b, rough: 0.06, metal: 0.2, grime: 0.15, ch: CH.GLASS },
  lampGlass: { color: 0xfaf4e6, rough: 0.1, metal: 0, grime: 0.1, ch: CH.LAMP },
  white: { color: 0xe9e7e1, rough: 0.5, metal: 0, grime: 0.6 },
  orange: { color: 0xf0561a, rough: 0.55, metal: 0, grime: 0.6 },
  red: { color: 0xa3161a, rough: 0.4, metal: 0.05, grime: 0.8 },
  blue: { color: 0x1d4a8f, rough: 0.38, metal: 0.1, grime: 0.6 },
  yellow: { color: 0xe7b21a, rough: 0.45, metal: 0, grime: 0.6 },
  signalBody: { color: 0x2a2e2f, rough: 0.45, metal: 0.05, grime: 0.6 },
  soil: { color: 0x3a2a1e, rough: 1, metal: 0, grime: 0.5 },
};

/** Return a new surface preset derived from `base` with overrides. */
export function surf(base, over = {}) {
  return { ...base, ...over };
}

function ensureIndexed(g) {
  if (!g.index) {
    const n = g.attributes.position.count;
    const idx = new (n > 65535 ? Uint32Array : Uint16Array)(n);
    for (let i = 0; i < n; i++) idx[i] = i;
    g.setIndex(new THREE.BufferAttribute(idx, 1));
  }
  return g;
}

/** Collects parts and merges them into a single geometry with color + surf attributes. */
export class Kit {
  constructor() {
    this.parts = [];
  }

  /** Add a geometry with surface `s` (preset object), optional transform matrix. Returns this. */
  add(geo, s, matrix = null, keepUV = false) {
    let g = geo.index ? geo : ensureIndexed(geo);
    if (matrix) g.applyMatrix4(matrix);
    const n = g.attributes.position.count;
    const c = lin(s.color);
    const col = new Float32Array(n * 3);
    const sf = new Float32Array(n * 4);
    for (let i = 0; i < n; i++) {
      col[i * 3] = c.r;
      col[i * 3 + 1] = c.g;
      col[i * 3 + 2] = c.b;
      sf[i * 4] = s.rough ?? 0.6;
      sf[i * 4 + 1] = s.metal ?? 0;
      sf[i * 4 + 2] = s.ch ?? 0;
      sf[i * 4 + 3] = s.grime ?? 1;
    }
    for (const k of Object.keys(g.attributes)) if (k !== 'position' && k !== 'normal' && !(keepUV && k === 'uv')) g.deleteAttribute(k);
    if (!g.attributes.normal) g.computeVertexNormals();
    g.setAttribute('color', new THREE.BufferAttribute(col, 3));
    g.setAttribute('surf', new THREE.BufferAttribute(sf, 4));
    g.morphAttributes = {};
    this.parts.push(g);
    return this;
  }

  box(w, h, d, s, x = 0, y = 0, z = 0, r = null) {
    return this.add(new THREE.BoxGeometry(w, h, d), s, T(x, y, z, r));
  }

  /** Box whose bottom sits at y. */
  boxB(w, h, d, s, x = 0, y = 0, z = 0, r = null) {
    return this.add(new THREE.BoxGeometry(w, h, d).translate(0, h / 2, 0), s, T(x, y, z, r));
  }

  cyl(rTop, rBot, h, s, seg = 12, x = 0, y = 0, z = 0, r = null, open = false) {
    return this.add(new THREE.CylinderGeometry(rTop, rBot, h, seg, 1, open).translate(0, h / 2, 0), s, T(x, y, z, r));
  }

  sphere(rad, s, wSeg = 12, hSeg = 8, x = 0, y = 0, z = 0, scale = null) {
    return this.add(new THREE.SphereGeometry(rad, wSeg, hSeg), s, T(x, y, z, null, scale));
  }

  torus(R, r, s, radial = 6, tubular = 16, x = 0, y = 0, z = 0, rot = null, arc = Math.PI * 2) {
    return this.add(new THREE.TorusGeometry(R, r, radial, tubular, arc), s, T(x, y, z, rot));
  }

  /** Lathe from a profile [[radius, y, smooth?], ...] authored bottom -> top. */
  lathe(profile, s, seg = 16, matrix = null) {
    return this.add(lathe(profile, seg), s, matrix);
  }

  /** Extruded 2D shape (THREE.Shape in the x/y plane), extruded along +z by depth, centred on z. */
  extrude(shape, depth, s, matrix = null, bevel = 0) {
    const g = new THREE.ExtrudeGeometry(shape, {
      depth,
      bevelEnabled: bevel > 0,
      bevelThickness: bevel,
      bevelSize: bevel,
      bevelSegments: 1,
      curveSegments: 8,
    });
    g.translate(0, 0, -depth / 2);
    return this.add(g, s, matrix);
  }

  /** Flat shape (x/y plane, facing +z). */
  shape(shape, s, matrix = null) {
    return this.add(new THREE.ShapeGeometry(shape, 8), s, matrix);
  }

  /** Tube along a list of Vector3 points. */
  tube(points, radius, s, radial = 6, tubularPerSeg = 4, closed = false) {
    const curve = new THREE.CatmullRomCurve3(points, closed, 'catmullrom', 0.1);
    return this.add(new THREE.TubeGeometry(curve, Math.max(2, (points.length - 1) * tubularPerSeg), radius, radial, closed), s);
  }

  /** Straight rod between two points. */
  rod(a, b, radius, s, seg = 6) {
    const dir = new THREE.Vector3().subVectors(b, a);
    const L = dir.length();
    const g = new THREE.CylinderGeometry(radius, radius, L, seg, 1, true);
    g.translate(0, L / 2, 0);
    const q = new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0, 1, 0), dir.normalize());
    g.applyQuaternion(q);
    g.translate(a.x, a.y, a.z);
    return this.add(g, s);
  }

  /** Square-section bar between two points (cheaper and crisper than a rod for thin iron). */
  bar(a, b, w, h, s) {
    const dir = new THREE.Vector3().subVectors(b, a);
    const L = dir.length();
    const g = new THREE.BoxGeometry(w, L, h).translate(0, L / 2, 0);
    const q = new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0, 1, 0), dir.normalize());
    g.applyQuaternion(q);
    g.translate(a.x, a.y, a.z);
    return this.add(g, s);
  }

  /** Append another kit's parts with a transform. */
  merge(kit, matrix = null) {
    for (const p of kit.parts) {
      const g = p.clone();
      if (matrix) g.applyMatrix4(matrix);
      this.parts.push(g);
    }
    return this;
  }

  build() {
    if (!this.parts.length) return new THREE.BufferGeometry();
    const hasUV = this.parts.some((p) => p.attributes.uv);
    if (hasUV) {
      for (const p of this.parts) {
        if (!p.attributes.uv) p.setAttribute('uv', new THREE.BufferAttribute(new Float32Array(p.attributes.position.count * 2), 2));
      }
    }
    const g = mergeGeometries(this.parts, false);
    for (const p of this.parts) p.dispose();
    this.parts = [];
    g.computeBoundingSphere();
    g.computeBoundingBox();
    return g;
  }
}

/**
 * Lathe with hard edges between profile segments unless a point is flagged smooth.
 * profile: [[r, y, smooth?]] bottom -> top. Returns indexed BufferGeometry (position, normal).
 */
export function lathe(profile, seg = 16) {
  const n = profile.length;
  const segN = [];
  for (let i = 0; i < n - 1; i++) {
    const dr = profile[i + 1][0] - profile[i][0];
    const dy = profile[i + 1][1] - profile[i][1];
    const L = Math.hypot(dr, dy) || 1;
    segN.push([dy / L, -dr / L]);
  }
  const pos = [], nor = [], idx = [];
  for (let i = 0; i < n - 1; i++) {
    const p0 = profile[i], p1 = profile[i + 1];
    const nA = p0[2] && i > 0 ? avgN(segN[i - 1], segN[i]) : segN[i];
    const nB = p1[2] && i + 1 < n - 1 ? avgN(segN[i], segN[i + 1]) : segN[i];
    const base = pos.length / 3;
    for (let j = 0; j <= seg; j++) {
      const phi = (j / seg) * Math.PI * 2;
      const sx = Math.sin(phi), cz = Math.cos(phi);
      pos.push(p0[0] * sx, p0[1], p0[0] * cz);
      nor.push(nA[0] * sx, nA[1], nA[0] * cz);
      pos.push(p1[0] * sx, p1[1], p1[0] * cz);
      nor.push(nB[0] * sx, nB[1], nB[0] * cz);
    }
    for (let j = 0; j < seg; j++) {
      const a = base + j * 2, b = a + 1, c = a + 2, d = a + 3; // a=(i,j) b=(i+1,j) c=(i,j+1) d=(i+1,j+1)
      idx.push(a, c, b, b, c, d);
    }
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('normal', new THREE.Float32BufferAttribute(nor, 3));
  g.setIndex(idx);
  return g;
}

function avgN(a, b) {
  const x = a[0] + b[0], y = a[1] + b[1];
  const L = Math.hypot(x, y) || 1;
  return [x / L, y / L];
}

/** Regular polygon shape (for octagonal signs etc.), radius to vertices, first vertex rotated by rot. */
export function polygonShape(sides, radius, rot = 0) {
  const s = new THREE.Shape();
  for (let i = 0; i < sides; i++) {
    const a = rot + (i / sides) * Math.PI * 2;
    if (i === 0) s.moveTo(Math.cos(a) * radius, Math.sin(a) * radius);
    else s.lineTo(Math.cos(a) * radius, Math.sin(a) * radius);
  }
  s.closePath();
  return s;
}

/** Rounded rectangle shape centred at origin. */
export function roundRectShape(w, h, r) {
  const s = new THREE.Shape();
  const x = -w / 2, y = -h / 2;
  s.moveTo(x + r, y);
  s.lineTo(x + w - r, y);
  s.quadraticCurveTo(x + w, y, x + w, y + r);
  s.lineTo(x + w, y + h - r);
  s.quadraticCurveTo(x + w, y + h, x + w - r, y + h);
  s.lineTo(x + r, y + h);
  s.quadraticCurveTo(x, y + h, x, y + h - r);
  s.lineTo(x, y + r);
  s.quadraticCurveTo(x, y, x + r, y);
  return s;
}
