import * as THREE from 'three';

// Geometry accumulator used by every vehicle part. All vehicle geometries share the same attribute
// layout (position, normal, uv, color) so they can be merged per material and instanced.

const _v = new THREE.Vector3();
const _n = new THREE.Vector3();
const _m3 = new THREE.Matrix3();

export class Geo {
  constructor() {
    this.pos = [];
    this.nor = [];
    this.uv = [];
    this.col = [];
    this.idx = [];
  }
  get count() {
    return this.pos.length / 3;
  }
  vert(x, y, z, nx, ny, nz, u = 0, v = 0, r = 1, g = 1, b = 1) {
    this.pos.push(x, y, z);
    this.nor.push(nx, ny, nz);
    this.uv.push(u, v);
    this.col.push(r, g, b);
    return this.pos.length / 3 - 1;
  }
  tri(a, b, c) {
    this.idx.push(a, b, c);
  }
  quad(a, b, c, d) {
    // a-b-c-d counter-clockwise seen from the front
    this.idx.push(a, b, c, a, c, d);
  }
  /**
   * Merge a three.js BufferGeometry. opts: { matrix, uvRect:[u0,v0,u1,v1] (remaps 0..1 uv), color:[r,g,b], uv:[u,v] (constant uv) }
   */
  add(geo, opts = {}) {
    const base = this.count;
    const P = geo.attributes.position, N = geo.attributes.normal, U = geo.attributes.uv, C = geo.attributes.color;
    const m = opts.matrix;
    if (m) _m3.getNormalMatrix(m);
    const flip = m ? m.determinant() < 0 : false;
    const rect = opts.uvRect, cu = opts.uv, col = opts.color || [1, 1, 1];
    for (let i = 0; i < P.count; i++) {
      _v.fromBufferAttribute(P, i);
      if (N) _n.fromBufferAttribute(N, i);
      else _n.set(0, 1, 0);
      if (m) {
        _v.applyMatrix4(m);
        _n.applyMatrix3(_m3).normalize();
      }
      let u = 0, w = 0;
      if (cu) {
        u = cu[0];
        w = cu[1];
      } else if (U) {
        u = U.getX(i);
        w = U.getY(i);
        if (rect) {
          u = rect[0] + (rect[2] - rect[0]) * u;
          w = rect[1] + (rect[3] - rect[1]) * w;
        }
      }
      let r = col[0], g = col[1], b = col[2];
      if (C) {
        r *= C.getX(i);
        g *= C.getY(i);
        b *= C.getZ(i);
      }
      this.vert(_v.x, _v.y, _v.z, _n.x, _n.y, _n.z, u, w, r, g, b);
    }
    if (geo.index) {
      const I = geo.index.array;
      for (let i = 0; i < I.length; i += 3) {
        if (flip) this.idx.push(base + I[i], base + I[i + 2], base + I[i + 1]);
        else this.idx.push(base + I[i], base + I[i + 1], base + I[i + 2]);
      }
    } else {
      for (let i = 0; i < P.count; i += 3) {
        if (flip) this.idx.push(base + i, base + i + 2, base + i + 1);
        else this.idx.push(base + i, base + i + 1, base + i + 2);
      }
    }
    return this;
  }
  merge(other) {
    const base = this.count;
    this.pos.push(...other.pos);
    this.nor.push(...other.nor);
    this.uv.push(...other.uv);
    this.col.push(...other.col);
    for (const i of other.idx) this.idx.push(i + base);
    return this;
  }
  build() {
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(this.pos, 3));
    g.setAttribute('normal', new THREE.Float32BufferAttribute(this.nor, 3));
    g.setAttribute('uv', new THREE.Float32BufferAttribute(this.uv, 2));
    g.setAttribute('color', new THREE.Float32BufferAttribute(this.col, 3));
    const n = this.count;
    g.setIndex(n > 65535 ? new THREE.Uint32BufferAttribute(this.idx, 1) : new THREE.Uint16BufferAttribute(this.idx, 1));
    g.computeBoundingSphere();
    g.computeBoundingBox();
    return g;
  }
}

/** Rounded box BufferGeometry (smoothly rounded edges and corners), centered at the origin. */
export function roundedBox(w, h, d, r = 0.02, seg = 3) {
  r = Math.min(r, w / 2 - 1e-4, h / 2 - 1e-4, d / 2 - 1e-4);
  const sx = r > 0 ? seg * 2 + 1 : 1;
  const g = new THREE.BoxGeometry(w, h, d, sx, sx, sx);
  if (r <= 0) return g;
  const P = g.attributes.position, N = g.attributes.normal;
  const hx = w / 2 - r, hy = h / 2 - r, hz = d / 2 - r;
  const v = new THREE.Vector3(), c = new THREE.Vector3();
  for (let i = 0; i < P.count; i++) {
    v.fromBufferAttribute(P, i);
    // remap the grid so that most rows sit inside the flat area and the outer rows form the bevel
    const remap = (x, half, hr) => {
      const k = Math.round(((x + half) / (2 * half)) * sx);
      if (k <= seg) return -half + (half - hr) * (k / seg);
      if (k >= sx - seg) return hr + (half - hr) * ((k - (sx - seg)) / seg);
      return 0;
    };
    v.x = remap(v.x, w / 2, hx);
    v.y = remap(v.y, h / 2, hy);
    v.z = remap(v.z, d / 2, hz);
    c.set(Math.max(-hx, Math.min(hx, v.x)), Math.max(-hy, Math.min(hy, v.y)), Math.max(-hz, Math.min(hz, v.z)));
    const n = v.clone().sub(c);
    if (n.lengthSq() < 1e-12) n.fromBufferAttribute(N, i);
    n.normalize();
    v.copy(c).addScaledVector(n, r);
    P.setXYZ(i, v.x, v.y, v.z);
    N.setXYZ(i, n.x, n.y, n.z);
  }
  return g;
}
