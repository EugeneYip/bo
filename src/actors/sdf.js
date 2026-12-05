// Signed-distance sculpting toolkit for procedural humans: primitives, smooth booleans and a
// narrow-band Surface Nets polygonizer that produces smooth, watertight meshes with analytic normals.
// All distances in metres, negative inside.

export function smin(a, b, k) {
  if (k <= 0) return a < b ? a : b;
  const h = Math.max(k - Math.abs(a - b), 0) / k;
  return (a < b ? a : b) - h * h * k * 0.25;
}
export function smax(a, b, k) {
  return -smin(-a, -b, k);
}
export const clamp = (x, a, b) => (x < a ? a : x > b ? b : x);
export const smoothstep = (a, b, x) => {
  const t = clamp((x - a) / (b - a), 0, 1);
  return t * t * (3 - 2 * t);
};

export function sphere(cx, cy, cz, r) {
  return (x, y, z) => {
    const dx = x - cx, dy = y - cy, dz = z - cz;
    return Math.sqrt(dx * dx + dy * dy + dz * dz) - r;
  };
}

/** Axis-aligned (optionally yaw/pitch rotated) ellipsoid, iq's bound approximation. */
export function ellipsoid(cx, cy, cz, rx, ry, rz, rotX = 0, rotY = 0, rotZ = 0) {
  const cX = Math.cos(rotX), sX = Math.sin(rotX), cY = Math.cos(rotY), sY = Math.sin(rotY), cZ = Math.cos(rotZ), sZ = Math.sin(rotZ);
  const rot = rotX || rotY || rotZ;
  return (x, y, z) => {
    let px = x - cx, py = y - cy, pz = z - cz;
    if (rot) {
      // inverse rotation: Z, then X, then Y (object rotation = Ry * Rx * Rz)
      let t = px * cY - pz * sY;
      pz = px * sY + pz * cY;
      px = t;
      t = py * cX + pz * sX;
      pz = -py * sX + pz * cX;
      py = t;
      t = px * cZ + py * sZ;
      py = -px * sZ + py * cZ;
      px = t;
    }
    const ax = px / rx, ay = py / ry, az = pz / rz;
    const k0 = Math.sqrt(ax * ax + ay * ay + az * az);
    const bx = ax / rx, by = ay / ry, bz = az / rz;
    const k1 = Math.sqrt(bx * bx + by * by + bz * bz);
    return k1 < 1e-9 ? -Math.min(rx, ry, rz) : (k0 * (k0 - 1)) / k1;
  };
}

/**
 * Round cone between a (radius ra) and b (radius rb). Optional `flat` < 1 squashes the cross-section
 * along `flatAxis` (unit vector roughly perpendicular to the segment).
 */
export function rcone(a, b, ra, rb, flat = 1, flatAxis = [0, 0, 1]) {
  let bax = b[0] - a[0], bay = b[1] - a[1], baz = b[2] - a[2];
  const l2 = bax * bax + bay * bay + baz * baz;
  const rr = ra - rb;
  const a2 = l2 - rr * rr;
  const il2 = 1 / l2;
  const sgnrr = Math.sign(rr);
  // flatten frame
  let fx = 0, fy = 0, fz = 0;
  if (flat !== 1) {
    const l = Math.sqrt(l2);
    const dx = bax / l, dy = bay / l, dz = baz / l;
    const d = flatAxis[0] * dx + flatAxis[1] * dy + flatAxis[2] * dz;
    fx = flatAxis[0] - d * dx;
    fy = flatAxis[1] - d * dy;
    fz = flatAxis[2] - d * dz;
    const fl = Math.hypot(fx, fy, fz) || 1;
    fx /= fl;
    fy /= fl;
    fz /= fl;
  }
  const inv = 1 / flat - 1;
  const ax0 = a[0], ay0 = a[1], az0 = a[2];
  return (x, y, z) => {
    let pax = x - ax0, pay = y - ay0, paz = z - az0;
    if (flat !== 1) {
      const f = (pax * fx + pay * fy + paz * fz) * inv;
      pax += fx * f;
      pay += fy * f;
      paz += fz * f;
    }
    const yy = pax * bax + pay * bay + paz * baz;
    const zz = yy - l2;
    const qx = pax * l2 - bax * yy, qy = pay * l2 - bay * yy, qz = paz * l2 - baz * yy;
    const x2 = qx * qx + qy * qy + qz * qz;
    const y2 = yy * yy * l2;
    const z2 = zz * zz * l2;
    const k = sgnrr * rr * rr * x2;
    let d;
    if (Math.sign(zz) * a2 * z2 > k) d = Math.sqrt(x2 + z2) * il2 - rb;
    else if (Math.sign(yy) * a2 * y2 < k) d = Math.sqrt(x2 + y2) * il2 - ra;
    else d = (Math.sqrt(x2 * a2 * il2) + yy * rr) * il2 - ra;
    return flat !== 1 ? d * flat : d;
  };
}

export function capsule(a, b, r) {
  return rcone(a, b, r, r);
}

/** Rounded box with center c, half extents h, rounding r, rotated by yaw (Y) then pitch (X). */
export function rbox(c, h, r, yaw = 0, pitch = 0, roll = 0) {
  const cy = Math.cos(yaw), sy = Math.sin(yaw), cp = Math.cos(pitch), sp = Math.sin(pitch), cr = Math.cos(roll), sr = Math.sin(roll);
  const hx = h[0] - r, hy = h[1] - r, hz = h[2] - r;
  return (x, y, z) => {
    let px = x - c[0], py = y - c[1], pz = z - c[2];
    let t = px * cy - pz * sy;
    pz = px * sy + pz * cy;
    px = t;
    t = py * cp + pz * sp;
    pz = -py * sp + pz * cp;
    py = t;
    t = px * cr + py * sr;
    py = -px * sr + py * cr;
    px = t;
    const qx = Math.abs(px) - hx, qy = Math.abs(py) - hy, qz = Math.abs(pz) - hz;
    const mx = Math.max(qx, 0), my = Math.max(qy, 0), mz = Math.max(qz, 0);
    return Math.sqrt(mx * mx + my * my + mz * mz) + Math.min(Math.max(qx, qy, qz), 0) - r;
  };
}

/** Torus in the XZ plane (around +Y) at center c, optionally tilted about X. */
export function torus(c, R, r, tiltX = 0, sx = 1, sz = 1) {
  const ct = Math.cos(tiltX), st = Math.sin(tiltX);
  return (x, y, z) => {
    let px = x - c[0], py = y - c[1], pz = z - c[2];
    const t = py * ct + pz * st;
    pz = -py * st + pz * ct;
    py = t;
    const q = Math.sqrt((px / sx) * (px / sx) + (pz / sz) * (pz / sz)) * Math.min(sx, sz) - R;
    return Math.sqrt(q * q + py * py) - r;
  };
}

/**
 * Lofted elliptical tube along Y: rows [{y, rx, rz, cz, cx?}] sorted by y. Cross-section radii are
 * Catmull-Rom interpolated, so the silhouette is smooth. Ends are rounded by the last row radii.
 */
export function loft(rows) {
  const n = rows.length;
  const Y = rows.map((r) => r.y);
  const get = (i, key) => rows[Math.max(0, Math.min(n - 1, i))][key] ?? 0;
  const cr = (p0, p1, p2, p3, t) => {
    const t2 = t * t, t3 = t2 * t;
    return 0.5 * (2 * p1 + (-p0 + p2) * t + (2 * p0 - 5 * p1 + 4 * p2 - p3) * t2 + (-p0 + 3 * p1 - 3 * p2 + p3) * t3);
  };
  const y0 = Y[0], y1 = Y[n - 1];
  const out = { rx: 0, rz: 0, cz: 0, cx: 0 };
  function sample(y) {
    let i = 0;
    while (i < n - 2 && y > Y[i + 1]) i++;
    const t = clamp((y - Y[i]) / (Y[i + 1] - Y[i]), 0, 1);
    for (const key of ['rx', 'rz', 'cz', 'cx']) out[key] = cr(get(i - 1, key), get(i, key), get(i + 1, key), get(i + 2, key), t);
    return out;
  }
  const f = (x, y, z) => {
    const yc = y < y0 ? y0 : y > y1 ? y1 : y;
    const s = sample(yc);
    const px = x - s.cx, pz = z - s.cz;
    const ax = px / s.rx, az = pz / s.rz;
    const k0 = Math.sqrt(ax * ax + az * az);
    const k1 = Math.sqrt((ax / s.rx) * (ax / s.rx) + (az / s.rz) * (az / s.rz));
    let d = k1 < 1e-9 ? -Math.min(s.rx, s.rz) : (k0 * (k0 - 1)) / k1;
    const dy = y - yc;
    if (dy !== 0) d = d > 0 ? Math.sqrt(d * d + dy * dy) : Math.max(d, Math.abs(dy));
    return d;
  };
  f.sample = sample;
  return f;
}

/** Cheap deterministic 3D value noise in [-1, 1]. */
function h3(x, y, z) {
  let h = Math.imul(x | 0, 374761393) ^ Math.imul(y | 0, 668265263) ^ Math.imul(z | 0, 2147483647);
  h = Math.imul(h ^ (h >>> 13), 1274126177);
  return ((h ^ (h >>> 16)) >>> 0) / 2147483648 - 1;
}
export function noise3(x, y, z) {
  const xi = Math.floor(x), yi = Math.floor(y), zi = Math.floor(z);
  const xf = x - xi, yf = y - yi, zf = z - zi;
  const u = xf * xf * (3 - 2 * xf), v = yf * yf * (3 - 2 * yf), w = zf * zf * (3 - 2 * zf);
  const l = (a, b, t) => a + (b - a) * t;
  return l(
    l(l(h3(xi, yi, zi), h3(xi + 1, yi, zi), u), l(h3(xi, yi + 1, zi), h3(xi + 1, yi + 1, zi), u), v),
    l(l(h3(xi, yi, zi + 1), h3(xi + 1, yi, zi + 1), u), l(h3(xi, yi + 1, zi + 1), h3(xi + 1, yi + 1, zi + 1), u), v),
    w,
  );
}

/**
 * Narrow-band Surface Nets. `sdf(x,y,z)` -> distance. bounds = {min:[x,y,z], max:[x,y,z]}, h = cell size.
 * Returns { positions: Float32Array, normals: Float32Array, indices: Uint32Array }.
 */
export function polygonize(sdf, bounds, h, opts = {}) {
  const C = 4; // coarse block size (cells)
  const min = bounds.min;
  const dims = [0, 1, 2].map((k) => Math.ceil((bounds.max[k] - min[k]) / h / C) * C + 1);
  const [nx, ny, nz] = dims;
  const N = nx * ny * nz;
  const vals = new Float32Array(N);
  const flag = new Uint8Array(N);
  const idx = (i, j, k) => (k * ny + j) * nx + i;
  const X = (i) => min[0] + i * h, Y = (j) => min[1] + j * h, Z = (k) => min[2] + k * h;
  // coarse pass
  const cnx = (nx - 1) / C + 1, cny = (ny - 1) / C + 1, cnz = (nz - 1) / C + 1;
  const coarse = new Float32Array(cnx * cny * cnz);
  for (let k = 0; k < cnz; k++) for (let j = 0; j < cny; j++) for (let i = 0; i < cnx; i++) coarse[(k * cny + j) * cnx + i] = sdf(X(i * C), Y(j * C), Z(k * C));
  const thr = C * h * 1.732 * (opts.band || 1.6);
  const cv = new Float32Array(8);
  for (let ck = 0; ck < cnz - 1; ck++)
    for (let cj = 0; cj < cny - 1; cj++)
      for (let ci = 0; ci < cnx - 1; ci++) {
        let far = true;
        for (let c = 0; c < 8; c++) {
          const v = coarse[((ck + (c >> 2)) * cny + cj + ((c >> 1) & 1)) * cnx + ci + (c & 1)];
          cv[c] = v;
          if (Math.abs(v) < thr) far = false;
        }
        for (let kk = 0; kk <= C; kk++)
          for (let jj = 0; jj <= C; jj++)
            for (let ii = 0; ii <= C; ii++) {
              const i = ci * C + ii, j = cj * C + jj, k = ck * C + kk;
              const id = idx(i, j, k);
              if (far) {
                if (flag[id]) continue;
                const u = ii / C, v = jj / C, w = kk / C;
                const a = cv[0] + (cv[1] - cv[0]) * u, b = cv[2] + (cv[3] - cv[2]) * u;
                const c2 = cv[4] + (cv[5] - cv[4]) * u, d = cv[6] + (cv[7] - cv[6]) * u;
                const e = a + (b - a) * v, f = c2 + (d - c2) * v;
                vals[id] = e + (f - e) * w;
                flag[id] = 1;
              } else if (flag[id] < 2) {
                vals[id] = sdf(X(i), Y(j), Z(k));
                flag[id] = 2;
              }
            }
      }
  // cell vertices
  const cx = nx - 1, cy = ny - 1, cz = nz - 1;
  const cellVert = new Int32Array(cx * cy * cz).fill(-1);
  const pos = [];
  const corner = new Float32Array(8);
  const EDGES = [[0, 1], [2, 3], [4, 5], [6, 7], [0, 2], [1, 3], [4, 6], [5, 7], [0, 4], [1, 5], [2, 6], [3, 7]];
  const cOff = [[0, 0, 0], [1, 0, 0], [0, 1, 0], [1, 1, 0], [0, 0, 1], [1, 0, 1], [0, 1, 1], [1, 1, 1]];
  for (let k = 0; k < cz; k++)
    for (let j = 0; j < cy; j++)
      for (let i = 0; i < cx; i++) {
        let mask = 0;
        for (let c = 0; c < 8; c++) {
          const v = vals[idx(i + cOff[c][0], j + cOff[c][1], k + cOff[c][2])];
          corner[c] = v;
          if (v < 0) mask |= 1 << c;
        }
        if (mask === 0 || mask === 255) continue;
        let sx = 0, sy = 0, sz = 0, cnt = 0;
        for (const [a, b] of EDGES) {
          const va = corner[a], vb = corner[b];
          if (va < 0 === vb < 0) continue;
          const t = va / (va - vb);
          sx += cOff[a][0] + (cOff[b][0] - cOff[a][0]) * t;
          sy += cOff[a][1] + (cOff[b][1] - cOff[a][1]) * t;
          sz += cOff[a][2] + (cOff[b][2] - cOff[a][2]) * t;
          cnt++;
        }
        cellVert[(k * cy + j) * cx + i] = pos.length / 3;
        pos.push(X(i) + (sx / cnt) * h, Y(j) + (sy / cnt) * h, Z(k) + (sz / cnt) * h);
      }
  const cell = (i, j, k) => cellVert[(k * cy + j) * cx + i];
  const tris = [];
  const P = pos;
  const quad = (a, b, c, d, flip) => {
    if (a < 0 || b < 0 || c < 0 || d < 0) return;
    if (flip) [b, d] = [d, b];
    const dac = (P[a * 3] - P[c * 3]) ** 2 + (P[a * 3 + 1] - P[c * 3 + 1]) ** 2 + (P[a * 3 + 2] - P[c * 3 + 2]) ** 2;
    const dbd = (P[b * 3] - P[d * 3]) ** 2 + (P[b * 3 + 1] - P[d * 3 + 1]) ** 2 + (P[b * 3 + 2] - P[d * 3 + 2]) ** 2;
    if (dac < dbd) tris.push(a, b, c, a, c, d);
    else tris.push(a, b, d, b, c, d);
  };
  for (let k = 0; k < nz; k++)
    for (let j = 0; j < ny; j++)
      for (let i = 0; i < nx; i++) {
        const v0 = vals[idx(i, j, k)] < 0;
        if (i < cx && j > 0 && k > 0 && j < cy && k < cz) {
          const v1 = vals[idx(i + 1, j, k)] < 0;
          if (v0 !== v1) quad(cell(i, j - 1, k - 1), cell(i, j, k - 1), cell(i, j, k), cell(i, j - 1, k), v1);
        }
        if (j < cy && i > 0 && k > 0 && i < cx && k < cz) {
          const v1 = vals[idx(i, j + 1, k)] < 0;
          if (v0 !== v1) quad(cell(i - 1, j, k - 1), cell(i - 1, j, k), cell(i, j, k), cell(i, j, k - 1), v1);
        }
        if (k < cz && i > 0 && j > 0 && i < cx && j < cy) {
          const v1 = vals[idx(i, j, k + 1)] < 0;
          if (v0 !== v1) quad(cell(i - 1, j - 1, k), cell(i, j - 1, k), cell(i, j, k), cell(i - 1, j, k), v1);
        }
      }
  // project onto the surface + analytic normals
  const nv = pos.length / 3;
  const positions = new Float32Array(pos);
  const normals = new Float32Array(nv * 3);
  const e = h * 0.15;
  const g = [0, 0, 0];
  const grad = (x, y, z) => {
    g[0] = sdf(x + e, y, z) - sdf(x - e, y, z);
    g[1] = sdf(x, y + e, z) - sdf(x, y - e, z);
    g[2] = sdf(x, y, z + e) - sdf(x, y, z - e);
    const l = Math.hypot(g[0], g[1], g[2]) || 1;
    g[0] /= l;
    g[1] /= l;
    g[2] /= l;
  };
  const iters = opts.project ?? 2;
  for (let v = 0; v < nv; v++) {
    let x = positions[v * 3], y = positions[v * 3 + 1], z = positions[v * 3 + 2];
    const x0 = x, y0 = y, z0 = z;
    for (let it = 0; it < iters; it++) {
      const d = sdf(x, y, z);
      grad(x, y, z);
      x -= g[0] * d;
      y -= g[1] * d;
      z -= g[2] * d;
    }
    const mv = Math.hypot(x - x0, y - y0, z - z0);
    if (mv > h * 0.9) {
      const s = (h * 0.9) / mv;
      x = x0 + (x - x0) * s;
      y = y0 + (y - y0) * s;
      z = z0 + (z - z0) * s;
    }
    positions[v * 3] = x;
    positions[v * 3 + 1] = y;
    positions[v * 3 + 2] = z;
    grad(x, y, z);
    normals[v * 3] = g[0];
    normals[v * 3 + 1] = g[1];
    normals[v * 3 + 2] = g[2];
  }
  return { positions, normals, indices: new Uint32Array(tris) };
}

/** SDF ambient occlusion estimate at a surface point with normal n (iq-style). */
export function sdfAO(sdf, x, y, z, nx, ny, nz, scale = 0.012, steps = 5) {
  let occ = 0, w = 1;
  for (let i = 1; i <= steps; i++) {
    const hh = scale * i * i * 0.5 + scale * 0.3;
    const d = sdf(x + nx * hh, y + ny * hh, z + nz * hh);
    occ += Math.max(0, hh - d) * w / hh;
    w *= 0.62;
  }
  return clamp(1 - occ * 0.55, 0, 1);
}
