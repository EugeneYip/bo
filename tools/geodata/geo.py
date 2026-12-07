"""Small geometry toolkit for the geodata pipeline (numpy only).

Frames:
  * lon/lat  (WGS84 degrees) - raw data
  * local    (E, N) metres on a tangent plane centred on Boston Common; good to ~1e-5 here
  * game     (x, z) metres, +x east, -z north (src/world/mapdata.js), i.e. x = E', z = -N'
"""
import math

import numpy as np

LAT0, LON0 = 42.3550, -71.0640  # Boston Common
_A, _F = 6378137.0, 1 / 298.257223563
_E2 = _F * (2 - _F)
_phi = math.radians(LAT0)
_W = math.sqrt(1 - _E2 * math.sin(_phi) ** 2)
M_PER_DEG_LAT = math.radians(1) * _A * (1 - _E2) / _W ** 3  # meridional radius
M_PER_DEG_LON = math.radians(1) * _A / _W * math.cos(_phi)  # prime-vertical radius * cos(lat)


def lonlat_to_local(lon, lat):
    lon = np.asarray(lon, float)
    lat = np.asarray(lat, float)
    return np.stack([(lon - LON0) * M_PER_DEG_LON, (lat - LAT0) * M_PER_DEG_LAT], axis=-1)


def local_to_lonlat(e, n):
    return LON0 + np.asarray(e) / M_PER_DEG_LON, LAT0 + np.asarray(n) / M_PER_DEG_LAT


# ------------------------------------------------------------------ polygons
def ring_area(r):
    r = np.asarray(r, float)
    x, y = r[:, 0], r[:, 1]
    return 0.5 * float(np.dot(x, np.roll(y, -1)) - np.dot(y, np.roll(x, -1)))


def ring_centroid(r):
    r = np.asarray(r, float)
    x, y = r[:, 0], r[:, 1]
    x1, y1 = np.roll(x, -1), np.roll(y, -1)
    c = x * y1 - x1 * y
    a = c.sum() / 2
    if abs(a) < 1e-9:
        return r.mean(axis=0), 0.0
    return np.array([((x + x1) * c).sum() / (6 * a), ((y + y1) * c).sum() / (6 * a)]), abs(a)


def polys_centroid(polys):
    """Area-weighted centroid of a list of polygons (each a list of rings; holes subtract)."""
    acc, tot = np.zeros(2), 0.0
    for rings in polys:
        for k, r in enumerate(rings):
            c, a = ring_centroid(r)
            s = -1 if k > 0 else 1
            acc += s * a * c
            tot += s * a
    return acc / tot if tot else None, tot


def points_in_ring(pts, ring):
    """Vectorised even-odd test: pts (N,2), ring (M,2) -> bool (N,)."""
    pts = np.asarray(pts, float)
    ring = np.asarray(ring, float)
    x, y = pts[:, 0], pts[:, 1]
    inside = np.zeros(len(pts), bool)
    xj, yj = ring[-1]
    for xi, yi in ring:
        cond = (yi > y) != (yj > y)
        with np.errstate(divide='ignore', invalid='ignore'):
            xint = (xj - xi) * (y - yi) / (yj - yi) + xi
        inside ^= cond & (x < xint)
        xj, yj = xi, yi
    return inside


def points_in_polys(pts, polys):
    """polys: list of polygons, each a list of rings (outer + holes)."""
    pts = np.asarray(pts, float)
    res = np.zeros(len(pts), bool)
    for rings in polys:
        acc = np.zeros(len(pts), bool)
        for r in rings:
            acc ^= points_in_ring(pts, r)
        res |= acc
    return res


# ------------------------------------------------------------------ polylines
def polyline_length(p):
    p = np.asarray(p, float)
    return float(np.hypot(*np.diff(p, axis=0).T).sum()) if len(p) > 1 else 0.0


def resample(p, step):
    """Points every `step` metres along a polyline (always includes both ends)."""
    p = np.asarray(p, float)
    if len(p) < 2:
        return p
    d = np.hypot(*np.diff(p, axis=0).T)
    s = np.concatenate([[0], np.cumsum(d)])
    L = s[-1]
    if L == 0:
        return p[:1]
    n = max(1, int(math.ceil(L / step)))
    t = np.linspace(0, L, n + 1)
    return np.stack([np.interp(t, s, p[:, 0]), np.interp(t, s, p[:, 1])], axis=1)


def douglas_peucker(p, tol):
    p = np.asarray(p, float)
    if len(p) < 3:
        return p
    keep = np.zeros(len(p), bool)
    keep[0] = keep[-1] = True
    stack = [(0, len(p) - 1)]
    while stack:
        i, j = stack.pop()
        if j <= i + 1:
            continue
        a, b = p[i], p[j]
        ab = b - a
        L = math.hypot(*ab)
        seg = p[i + 1:j]
        if L < 1e-9:
            d = np.hypot(*(seg - a).T)
        else:
            d = np.abs(ab[0] * (seg[:, 1] - a[1]) - ab[1] * (seg[:, 0] - a[0])) / L
        k = int(np.argmax(d))
        if d[k] > tol:
            m = i + 1 + k
            keep[m] = True
            stack += [(i, m), (m, j)]
    return p[keep]


class SegIndex:
    """Uniform-grid index over line segments for nearest-distance queries."""

    def __init__(self, lines, cell=40.0, tags=None):
        a, b, t = [], [], []
        for k, ln in enumerate(lines):
            ln = np.asarray(ln, float)
            if len(ln) < 2:
                continue
            a.append(ln[:-1])
            b.append(ln[1:])
            t.append(np.full(len(ln) - 1, k if tags is None else tags[k]))
        self.a = np.concatenate(a) if a else np.zeros((0, 2))
        self.b = np.concatenate(b) if b else np.zeros((0, 2))
        self.tag = np.concatenate(t) if t else np.zeros(0, int)
        self.cell = cell
        self.grid = {}
        lo = np.minimum(self.a, self.b)
        hi = np.maximum(self.a, self.b)
        for i in range(len(self.a)):
            for gx in range(int(math.floor(lo[i, 0] / cell)), int(math.floor(hi[i, 0] / cell)) + 1):
                for gy in range(int(math.floor(lo[i, 1] / cell)), int(math.floor(hi[i, 1] / cell)) + 1):
                    self.grid.setdefault((gx, gy), []).append(i)

    def nearest(self, pts, radius):
        """For each point: (distance, segment index) to the nearest segment within radius (inf, -1 if none)."""
        pts = np.asarray(pts, float)
        out_d = np.full(len(pts), np.inf)
        out_i = np.full(len(pts), -1)
        r = int(math.ceil(radius / self.cell))
        for k, (x, y) in enumerate(pts):
            gx, gy = int(math.floor(x / self.cell)), int(math.floor(y / self.cell))
            cand = []
            for dx in range(-r, r + 1):
                for dy in range(-r, r + 1):
                    cand += self.grid.get((gx + dx, gy + dy), [])
            if not cand:
                continue
            c = np.array(cand)
            a, b = self.a[c], self.b[c]
            ab = b - a
            L2 = (ab ** 2).sum(1)
            L2[L2 == 0] = 1e-12
            t = np.clip(((x - a[:, 0]) * ab[:, 0] + (y - a[:, 1]) * ab[:, 1]) / L2, 0, 1)
            px = a[:, 0] + t * ab[:, 0] - x
            py = a[:, 1] + t * ab[:, 1] - y
            d = np.hypot(px, py)
            j = int(np.argmin(d))
            if d[j] <= radius:
                out_d[k] = d[j]
                out_i[k] = c[j]
        return out_d, out_i


def seg_intersections(p, ring):
    """Parameters s (arc length along polyline p) where p crosses the ring's edges."""
    p = np.asarray(p, float)
    ring = np.asarray(ring, float)
    q0, q1 = ring, np.roll(ring, -1, axis=0)
    out = []
    s0 = 0.0
    for i in range(len(p) - 1):
        a, b = p[i], p[i + 1]
        r = b - a
        L = math.hypot(*r)
        sv = q1 - q0
        den = r[0] * sv[:, 1] - r[1] * sv[:, 0]
        with np.errstate(divide='ignore', invalid='ignore'):
            t = ((q0[:, 0] - a[0]) * sv[:, 1] - (q0[:, 1] - a[1]) * sv[:, 0]) / den
            u = ((q0[:, 0] - a[0]) * r[1] - (q0[:, 1] - a[1]) * r[0]) / den
        ok = (np.abs(den) > 1e-12) & (t >= 0) & (t <= 1) & (u >= 0) & (u <= 1)
        out += list(s0 + t[ok] * L)
        s0 += L
    return sorted(out)


def point_at(p, s):
    p = np.asarray(p, float)
    d = np.hypot(*np.diff(p, axis=0).T)
    c = np.concatenate([[0], np.cumsum(d)])
    return np.array([np.interp(s, c, p[:, 0]), np.interp(s, c, p[:, 1])])


# ------------------------------------------------------------------ transforms
def fit_similarity(src, dst, w=None):
    """Least-squares similarity dst ~= s*R@src + t (Umeyama). Returns (s, theta, t)."""
    src = np.asarray(src, float)
    dst = np.asarray(dst, float)
    w = np.ones(len(src)) if w is None else np.asarray(w, float)
    w = w / w.sum()
    ms, md = (w[:, None] * src).sum(0), (w[:, None] * dst).sum(0)
    S, D = src - ms, dst - md
    a = (w * (S[:, 0] * D[:, 0] + S[:, 1] * D[:, 1])).sum()
    b = (w * (S[:, 0] * D[:, 1] - S[:, 1] * D[:, 0])).sum()
    th = math.atan2(b, a)
    s = math.hypot(a, b) / (w * (S ** 2).sum(1)).sum()
    R = np.array([[math.cos(th), -math.sin(th)], [math.sin(th), math.cos(th)]])
    t = md - s * R @ ms
    return s, th, t


def apply_similarity(p, s, th, t):
    R = np.array([[math.cos(th), -math.sin(th)], [math.sin(th), math.cos(th)]])
    return np.asarray(p, float) @ (s * R).T + t


def fit_affine(src, dst):
    src = np.asarray(src, float)
    A = np.hstack([src, np.ones((len(src), 1))])
    X, *_ = np.linalg.lstsq(A, np.asarray(dst, float), rcond=None)
    return X  # (3,2): dst = [x y 1] @ X


class TPS:
    """Thin-plate spline R^2 -> R^2 with regularisation `lam` (scalar or per point; 0 = exact interpolation)."""

    def __init__(self, src, dst, lam=0.0):
        src = np.asarray(src, float)
        dst = np.asarray(dst, float)
        n = len(src)
        K = self._U(np.hypot(*(src[:, None, :] - src[None, :, :]).transpose(2, 0, 1)))
        K += np.diag(np.broadcast_to(np.asarray(lam, float), (n,)))  # per-point regularisation allowed
        P = np.hstack([np.ones((n, 1)), src])
        L = np.zeros((n + 3, n + 3))
        L[:n, :n], L[:n, n:], L[n:, :n] = K, P, P.T
        Y = np.zeros((n + 3, 2))
        Y[:n] = dst
        self.W = np.linalg.solve(L, Y)
        self.src = src

    @staticmethod
    def _U(r):
        with np.errstate(divide='ignore', invalid='ignore'):
            u = r * r * np.log(r)
        return np.nan_to_num(u)

    def __call__(self, p):
        p = np.asarray(p, float)
        shp = p.shape
        p = p.reshape(-1, 2)
        out = np.empty_like(p)
        n = len(self.src)
        for i in range(0, len(p), 20000):
            q = p[i:i + 20000]
            U = self._U(np.hypot(q[:, None, 0] - self.src[None, :, 0], q[:, None, 1] - self.src[None, :, 1]))
            out[i:i + 20000] = U @ self.W[:n] + self.W[n] + q @ self.W[n + 1:]
        return out.reshape(shp)


def game_xy(p):
    """game {x, z} dicts or (x, z) pairs -> (x, n) array (n = -z, metres north)."""
    if len(p) and isinstance(p[0], dict):
        return np.array([[q['x'], -q['z']] for q in p], float)
    return np.array([[q[0], -q[1]] for q in p], float)


class Mask:
    """Boolean raster of polygons (with holes) over a rectangle, for fast point-in-area tests."""

    def __init__(self, polys, x0, y0, x1, y1, res=2.0):
        from PIL import Image, ImageDraw
        self.x0, self.y1, self.res = x0, y1, res
        self.w, self.h = int(math.ceil((x1 - x0) / res)), int(math.ceil((y1 - y0) / res))
        img = Image.new('1', (self.w, self.h), 0)
        dr = ImageDraw.Draw(img)
        for rings in polys:
            for k, r in enumerate(rings):
                px = [((x - x0) / res, (y1 - y) / res) for x, y in np.asarray(r, float)]
                if len(px) >= 3:
                    dr.polygon(px, fill=0 if k else 1)
        self.a = np.array(img, bool)

    def at(self, pts):
        pts = np.asarray(pts, float).reshape(-1, 2)
        i = np.floor((self.y1 - pts[:, 1]) / self.res).astype(int)
        j = np.floor((pts[:, 0] - self.x0) / self.res).astype(int)
        ok = (i >= 0) & (i < self.h) & (j >= 0) & (j < self.w)
        out = np.zeros(len(pts), bool)
        out[ok] = self.a[i[ok], j[ok]]
        return out


def chain_lines(lines, tol=1.5):
    """Join polylines end-to-end where exactly two of them meet at an endpoint (within tol)."""
    lines = [np.asarray(l, float) for l in lines if len(l) >= 2]
    changed = True
    while changed:
        changed = False
        ends = []
        for i, l in enumerate(lines):
            ends.append((i, 0, l[0]))
            ends.append((i, 1, l[-1]))
        for a in range(len(ends)):
            i, ei, pi = ends[a]
            mates = [(j, ej) for (j, ej, pj) in ends if j != i and math.hypot(*(pj - pi)) <= tol]
            same = [1 for (k, ek, pk) in ends if k != i and math.hypot(*(pk - pi)) <= tol]
            if len(mates) == 1 and len(same) == 1:
                j, ej = mates[0]
                li = lines[i] if ei == 1 else lines[i][::-1]
                lj = lines[j] if ej == 0 else lines[j][::-1]
                merged = np.vstack([li, lj[1:]])
                lines = [l for k, l in enumerate(lines) if k not in (i, j)] + [merged]
                changed = True
                break
    return lines


def densify(p, step, closed=False):
    """Insert points so no segment is longer than `step` (original vertices kept). Needed before a
    non-linear warp, otherwise long straight segments would not follow it."""
    p = np.asarray(p, float)
    if len(p) < 2:
        return p
    if closed:
        p = np.vstack([p, p[:1]])
    out = [p[:1]]
    for a, b in zip(p[:-1], p[1:]):
        L = math.hypot(*(b - a))
        k = max(1, int(math.ceil(L / step)))
        t = np.arange(1, k + 1)[:, None] / k
        out.append(a + (b - a) * t)
    q = np.vstack(out)
    return q[:-1] if closed else q


def seg_cross(p, q):
    """True if polylines p and q properly cross (interior intersection, not just touching ends)."""
    p = np.asarray(p, float)
    q = np.asarray(q, float)
    a, b = p[:-1], p[1:]
    c, d = q[:-1], q[1:]
    r = b - a
    s = d - c
    den = r[:, None, 0] * s[None, :, 1] - r[:, None, 1] * s[None, :, 0]
    w = c[None, :, :] - a[:, None, :]
    with np.errstate(divide='ignore', invalid='ignore'):
        t = (w[..., 0] * s[None, :, 1] - w[..., 1] * s[None, :, 0]) / den
        u = (w[..., 0] * r[:, None, 1] - w[..., 1] * r[:, None, 0]) / den
    ok = (np.abs(den) > 1e-9) & (t > 0.02) & (t < 0.98) & (u > 0.02) & (u < 0.98)
    return bool(ok.any())


def intersections(p, q):
    """All interior crossing points of polylines p and q."""
    p = np.asarray(p, float)
    q = np.asarray(q, float)
    a, b = p[:-1], p[1:]
    c, d = q[:-1], q[1:]
    r = b - a
    s = d - c
    den = r[:, None, 0] * s[None, :, 1] - r[:, None, 1] * s[None, :, 0]
    w = c[None, :, :] - a[:, None, :]
    with np.errstate(divide='ignore', invalid='ignore'):
        t = (w[..., 0] * s[None, :, 1] - w[..., 1] * s[None, :, 0]) / den
        u = (w[..., 0] * r[:, None, 1] - w[..., 1] * r[:, None, 0]) / den
    ok = (np.abs(den) > 1e-9) & (t >= 0) & (t <= 1) & (u >= 0) & (u <= 1)
    i, j = np.nonzero(ok)
    return a[i] + r[i] * t[i, j][:, None]
