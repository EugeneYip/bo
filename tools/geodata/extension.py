"""Phase 5: reference data for the westward extension (Northeastern, Fenway-Longwood, BU, Allston, HBS, Harvard).

Warp. Inside WORLD_BOUNDS the frozen warp of phases 1-4 (similarity + anchor-locked TPS, read back from
src/world/geo/transform.json) is kept exactly, so the existing reference and the hand map built on it do not move.
Outside, a continuation TPS is fitted to (a) a band of points 5-180 m inside the west edge and the west parts of the
south and north edges, whose targets are the frozen warp (so position and slope carry across the seam), and (b) a soft
far-field grid whose target is the similarity that best fits that band (the same compression and orientation as the
map has at its west edge, instead of the frozen spline's extrapolation). The two are blended over BLEND_M m outside the
bounds; east of SPLIT_X the frozen warp is used everywhere.

Anchors. Footprints and crossings found in the data; published coordinates only seed the search (see `how`).

Green Line. No ODC-PDDL transit layer was used. The alignment is the midline between the two carriageway centrelines of
Huntington Ave (E) and Commonwealth Ave (B) in the City of Boston SAM street segments; published stop and portal
coordinates are seeds only, snapped to that midline.

Derived open space (no PDDL polygon exists for it): Harvard Yard and the HBS campus are street-bounded blocks (flood
fill between street centrelines); Centennial Common is the open ground between Northeastern roofprints around a seed.
"""
import collections
import json
import math
import os

import numpy as np

from geo import (TPS, apply_similarity, densify, douglas_peucker, fit_similarity, game_xy, lonlat_to_local,
                 points_in_polys, polyline_length, polys_centroid, resample, ring_area)

SPLIT_X = -700.0  # game x: the extension is exported west of this only (east of it the reference keeps the old extent)
SPLIT_W = 200.0   # the continuation fades out over this ramp east of SPLIT_X (outside the exported area)
BLEND_M = 150.0   # blend from the frozen warp to the continuation, metres outside WORLD_BOUNDS


def smoothstep(t):
    t = np.clip(t, 0.0, 1.0)
    return t * t * (3 - 2 * t)


def rect_out(p, rect):
    """Distance of points (x, n) outside rect (x0, n0, x1, n1); 0 inside."""
    x0, n0, x1, n1 = rect
    dx = np.maximum(np.maximum(x0 - p[:, 0], p[:, 0] - x1), 0)
    dn = np.maximum(np.maximum(n0 - p[:, 1], p[:, 1] - n1), 0)
    return np.hypot(dx, dn)


def jacobian(f, q, h=1.0):
    q = np.asarray(q, float).reshape(-1, 2)
    fx = (f(q + [h, 0]) - f(q - [h, 0])) / (2 * h)
    fy = (f(q + [0, h]) - f(q - [0, h])) / (2 * h)
    return fx, fy  # columns of the 2x2 Jacobian


def invert(f, g, iters=12):
    """Newton inverse of a smooth map f near the identity."""
    g = np.asarray(g, float)
    q = g.copy()
    for _ in range(iters):
        r = f(q) - g
        fx, fy = jacobian(f, q)
        det = fx[:, 0] * fy[:, 1] - fx[:, 1] * fy[:, 0]
        q = q - np.stack([(fy[:, 1] * r[:, 0] - fy[:, 0] * r[:, 1]) / det, (-fx[:, 1] * r[:, 0] + fx[:, 0] * r[:, 1]) / det], 1)
    return q


def local_frame(fx, fy):
    """Scale (sqrt of det), anisotropy (s1/s2) and rotation (deg) of 2x2 Jacobians given by their columns."""
    out = []
    for a, b in zip(fx, fy):
        J = np.array([[a[0], b[0]], [a[1], b[1]]])
        s = np.linalg.svd(J, compute_uv=False)
        rot = math.degrees(math.atan2(J[1, 0] - J[0, 1], J[0, 0] + J[1, 1]))
        out.append((float(math.sqrt(abs(np.linalg.det(J)))), float(s[0] / s[1]), rot, float(np.linalg.det(J))))
    return out


class FrozenWarp:
    """The similarity + TPS of an existing transform.json (q = similarity(real), game = tps(q))."""

    def __init__(self, T=None, sim=None, tps=None):
        if T is not None:
            sm, tp = T['similarity'], T['tps']
            sim = (sm['scale'], sm['theta_rad'], np.array([sm['tx'], sm['tn']], float))
            tps = TPS.__new__(TPS)
            tps.src = np.array(tp['centres'], float)
            tps.W = np.array(tp['weights'], float)
        self.sim, self.tps = sim, tps

    def q(self, p):
        return apply_similarity(p, *self.sim)

    def __call__(self, p):
        return self.tps(self.q(p))


class SeamWarp:
    """q (similarity frame) -> game frame: frozen TPS inside the world, continuation outside (see module doc)."""

    def __init__(self, cur, wb, depths=(5, 60, 120, 180), step=40.0, far_step=250.0, far_gap=250.0,
                 far_box=(-5200, -2600, SPLIT_X + SPLIT_W, 3400), lam_band=50.0, lam_far=3e5,
                 sim_sides=('west', 'south', 'north'), far_skip=()):
        self.cur, self.rect = cur, wb
        x0, n0, x1, n1 = wb
        pts, side = [], []
        for d in depths:
            w = [(x0 + d, n) for n in np.arange(n0 + d, n1 - d + 1e-6, step)]
            pts += w
            side += ['west'] * len(w)
            for x in np.arange(x0 + d + step, SPLIT_X + SPLIT_W + 100 + 1e-6, step):
                pts += [(x, n0 + d), (x, n1 - d)]
                side += ['south', 'north']
        g = np.array(pts)
        q = invert(cur, g)
        self.band_g, self.band_q = g, q
        use = np.isin(np.array(side), sim_sides)
        self.sim_sides = tuple(sim_sides)
        self.seam_sim = fit_similarity(q[use], g[use])
        s, th, t = self.seam_sim
        res = g[use] - apply_similarity(q[use], *self.seam_sim)
        self.seam_sim_rms = float(np.sqrt((res ** 2).sum(1).mean()))
        xs = np.arange(far_box[0], far_box[2] + 1e-6, far_step)
        ns = np.arange(far_box[1], far_box[3] + 1e-6, far_step)
        G = np.array([[x, n] for n in ns for x in xs])
        G = G[rect_out(G, wb) > far_gap]
        for r in far_skip:
            G = G[rect_out(G, r) > 0]
        self.far_skip = [list(map(float, r)) for r in far_skip]
        c, sn = math.cos(-th), math.sin(-th)
        Qf = ((G - t) / s) @ np.array([[c, -sn], [sn, c]]).T
        self.far_g, self.far_q = G, Qf
        self.lam = (lam_band, lam_far)
        self.ext = TPS(np.vstack([q, Qf]), np.vstack([g, G]), lam=np.r_[np.full(len(q), lam_band), np.full(len(Qf), lam_far)])
        self.band_res = np.hypot(*(self.ext(q) - g).T)
        self.far_res = np.hypot(*(self.ext(Qf) - G).T)

    def __call__(self, q):
        q = np.asarray(q, float)
        shp = q.shape
        q = q.reshape(-1, 2)
        gc = self.cur(q)
        out = gc.copy()
        wx = smoothstep((SPLIT_X + SPLIT_W - q[:, 0]) / SPLIT_W)
        far = rect_out(apply_similarity(q, *self.seam_sim), self.rect) > 2 * BLEND_M  # guards against the frozen TPS folding back
        sel = ((rect_out(gc, self.rect) > 0) | far) & (wx > 0)
        if sel.any():
            ge = self.ext(q[sel])
            beta = wx[sel] * smoothstep(rect_out(ge, self.rect) / BLEND_M)
            out[sel] = gc[sel] + beta[:, None] * (ge - gc[sel])
        return out.reshape(shp)

    def describe(self):
        s, th, t = self.seam_sim
        return {
            'method': 'game = cur(q) + beta(q) * (ext(q) - cur(q)), q = similarity(real) as in the top-level `similarity`; cur = the top-level '
                      '`tps` (unchanged); ext = the TPS below. beta = smoothstep((split_x + split_ramp_m - q.x) / split_ramp_m) * smoothstep(d / blend_m), '
                      'd = distance of ext(q) outside `seam_rect` (x0, n0, x1, n1 in game x / north); beta = 0 wherever cur(q) is inside seam_rect, '
                      'so the existing reference is unchanged there. smoothstep(t) = t^2 (3 - 2t) on [0, 1].',
            'seam_rect': [float(v) for v in self.rect], 'split_x': SPLIT_X, 'split_ramp_m': SPLIT_W, 'blend_m': BLEND_M,
            'band': {'note': 'ext is pinned to cur at these depths inside the west edge and the west parts of the south/north edges',
                     'depths_m': [5, 60, 120, 180], 'spacing_m': 40, 'points': int(len(self.band_q)), 'lambda': self.lam[0],
                     'max_residual_m': round(float(self.band_res.max()), 2), 'rms_residual_m': round(float(np.sqrt((self.band_res ** 2).mean())), 2)},
            'far_field': {'note': 'soft grid, target = seam similarity (fitted to the band on the sides listed in seam_similarity_sides): the '
                                  'scale/rotation the map has at its west edge; no target inside far_skip (game x, n rectangles)',
                          'spacing_m': 250, 'gap_m': 250, 'points': int(len(self.far_q)), 'lambda': self.lam[1], 'far_skip': self.far_skip,
                          'seam_similarity_sides': list(self.sim_sides),
                          'max_residual_m': round(float(self.far_res.max()), 1), 'median_residual_m': round(float(np.median(self.far_res)), 1)},
            'seam_similarity_q_to_game': {'scale': float(s), 'theta_rad': float(th), 'tx': float(t[0]), 'tn': float(t[1]),
                                          'fit_rms_m': round(self.seam_sim_rms, 1)},
            'ext_tps': {'centres': [[round(float(v), 2) for v in c] for c in self.ext.src], 'weights': [[float(f'{v:.9g}') for v in w] for w in self.ext.W]},
        }


def distortion(f, rect_g, inv_box, wb, step=60.0):
    """Jacobian statistics of real -> game over the part of rect_g outside the old world and west of SPLIT_X.
    inv_box: real-metre box to sample (covering rect_g)."""
    xs = np.arange(inv_box[0], inv_box[2], step)
    ns = np.arange(inv_box[1], inv_box[3], step)
    R = np.array([[x, n] for n in ns for x in xs])
    G = f(R)
    sel = (G[:, 0] >= rect_g[0]) & (G[:, 0] <= rect_g[2]) & (G[:, 1] >= rect_g[1]) & (G[:, 1] <= rect_g[3]) & (rect_out(G, wb) > 0) & (G[:, 0] < SPLIT_X)
    R, G = R[sel], G[sel]
    fx, fy = jacobian(f, R)
    lf = np.array(local_frame(fx, fy))
    k = int(np.argmax(lf[:, 1]))
    j = int(np.argmin(lf[:, 3]))
    return {'samples': int(len(R)), 'scale_real_to_game': {'min': round(float(lf[:, 0].min()), 3), 'median': round(float(np.median(lf[:, 0])), 3),
                                                           'max': round(float(lf[:, 0].max()), 3)},
            'anisotropy': {'median': round(float(np.median(lf[:, 1])), 3), 'p95': round(float(np.percentile(lf[:, 1], 95)), 3),
                           'max': round(float(lf[:, 1].max()), 3), 'at': {'x': round(float(G[k, 0])), 'z': round(float(-G[k, 1]))}},
            'rotation_deg': {'min': round(float(lf[:, 2].min()), 1), 'max': round(float(lf[:, 2].max()), 1)},
            'min_jacobian_det': round(float(lf[j, 3]), 4), 'folds': int((lf[:, 3] <= 0).sum())}


# ------------------------------------------------------------------------------ anchors
# Published coordinates (lon, lat). They only pick the feature out of the data; no anchor sits on a seed.
SEEDS = {
    'widener': (-71.11660, 42.37344), 'memorialchurch': (-71.11640, 42.37464), 'masshall': (-71.11846, 42.37443),
    'hsqkiosk': (-71.11903, 42.37331), 'bakerlibrary': (-71.12350, 42.36610), 'harvardstadium': (-71.12720, 42.36689),
    'andersonbridge': (-71.12251, 42.36863), 'weeksbridge': (-71.12120, 42.36940), 'riverstbridge': (-71.11750, 42.36450),
    'westernavebridge': (-71.11930, 42.36660), 'bubridge': (-71.11000, 42.35400), 'marshchapel': (-71.10676, 42.35030),
    'ellhall': (-71.08890, 42.33980), 'mfa': (-71.09400, 42.33940), 'packardscorner': (-71.12500, 42.35197),
    'centennialcommon': (-71.08900, 42.33900), 'harvardyard': (-71.11650, 42.37400), 'hbscampus': (-71.12300, 42.36700),
    # extent markers for the recommended bounds
    'unionsqallston': (-71.13740, 42.35330), 'harvardave_cambridgest': (-71.13340, 42.35830), 'ruggles': (-71.08890, 42.33640),
}


class BIndex:
    def __init__(self, data):
        allb = [('boston', b) for b in data['buildings_boston']] + [('cambridge', b) for b in data['buildings_cambridge']]
        self.b, cs, ar, seen = [], [], [], set()
        for src, b in allb:
            c, a = polys_centroid(b['polys'])
            if c is None:
                continue
            key = (src, round(float(c[0]), 1), round(float(c[1]), 1), round(float(a)))
            if key in seen:  # the roofprint service returns ~2% of the Boston parts twice
                continue
            seen.add(key)
            self.b.append((src, b))
            cs.append(c)
            ar.append(a or 0.0)
        self.c, self.a = np.array(cs, float), np.array(ar)

    def near(self, p, r, src=None):
        k = np.nonzero(np.hypot(*(self.c - p).T) < r)[0]
        return [i for i in k if src is None or self.b[i][0] == src]


def _water_crossing(lines, water_mask):
    from anchors import _water_crossing as wc
    return wc(lines, water_mask)


def _clip_x(ring, x0, x1):
    from compare import clip_ring_rect
    return clip_ring_rect(ring, x0, -1e7, x1, 1e7)


def find_anchors(data, bi):
    """Extension anchors in real metres: [{id, label, tier, real, how, seed_m}]."""
    out = []

    def add(aid, label, tier, real, how, extra=None):
        if real is None:
            print(f'  ext anchor {aid}: not found ({how})')
            return
        seed = lonlat_to_local(*SEEDS[aid]) if aid in SEEDS else None
        a = {'id': aid, 'label': label, 'tier': tier, 'real': np.asarray(real, float), 'how': how,
             'seed_offset_m': round(float(math.hypot(*(np.asarray(real) - seed))), 1) if seed is not None else None}
        a.update(extra or {})
        out.append(a)

    def S(k):
        return lonlat_to_local(*SEEDS[k])

    def containing(p, src, r=150):
        for i in bi.near(p, r, src):
            if points_in_polys(p[None], bi.b[i][1]['polys'])[0]:
                return i
        return None

    def cen(i):
        return bi.c[i]

    def desc(i):
        src, b = bi.b[i]
        return f"{src} roofprint {b['id']} ({bi.a[i]:.0f} m2, roof {b['h'] or 0:.1f} m)"

    # Harvard Yard
    i = containing(S('widener'), 'cambridge')
    if i is None or bi.a[i] < 2000:
        k = [j for j in bi.near(S('widener'), 60, 'cambridge') if bi.a[j] >= 2000]
        i = min(k, key=lambda j: math.hypot(*(bi.c[j] - S('widener')))) if k else None
    add('widener', 'Widener Library', 1, cen(i) if i is not None else None,
        f'centroid of the Cambridge building footprint under the published Widener coordinate: {desc(i) if i is not None else "-"}')
    k = bi.near(S('memorialchurch'), 80, 'cambridge')
    i = max(k, key=lambda j: bi.b[j][1]['h'] or 0) if k else None
    add('memorialchurch', 'Memorial Church (Harvard Yard)', 1, cen(i) if i is not None else None,
        f'tallest Cambridge footprint within 80 m of the published coordinate (the steeple): {desc(i) if i is not None else "-"}')
    i = containing(S('masshall'), 'cambridge')
    if i is None:
        k = bi.near(S('masshall'), 30, 'cambridge')
        i = min(k, key=lambda j: math.hypot(*(bi.c[j] - S('masshall')))) if k else None
    add('masshall', 'Massachusetts Hall', 2, cen(i) if i is not None else None, f'Cambridge footprint at the published coordinate: {desc(i) if i is not None else "-"}')
    k = [j for j in bi.near(S('hsqkiosk'), 40, 'cambridge') if 50 <= bi.a[j] <= 250]
    i = min(k, key=lambda j: math.hypot(*(bi.c[j] - S('hsqkiosk')))) if k else None
    add('hsqkiosk', 'Harvard Square kiosk', 1, cen(i) if i is not None else None,
        f'nearest free-standing 50-250 m2 Cambridge footprint to the published kiosk coordinate: {desc(i) if i is not None else "-"}')
    # HBS and athletics (City of Boston roofprints; none of them is named in the data)
    k = bi.near(S('bakerlibrary'), 90, 'boston')
    i = max(k, key=lambda j: bi.b[j][1]['h'] or 0) if k else None
    add('bakerlibrary', 'Baker Library (HBS)', 1, cen(i) if i is not None else None,
        f'tallest roofprint within 90 m of the published coordinate (the cupola block): {desc(i) if i is not None else "-"}')
    k = bi.near(S('harvardstadium'), 90, 'boston')
    i = max(k, key=lambda j: bi.a[j]) if k else None
    if i is not None:
        p = np.concatenate([r[0] for r in bi.b[i][1]['polys']])
        bb = (p.min(0) + p.max(0)) / 2
    add('harvardstadium', 'Harvard Stadium', 1, bb if i is not None else None,
        f'bbox centre of the largest roofprint within 90 m of the published coordinate (the horseshoe): {desc(i) if i is not None else "-"}')
    # BU, Northeastern, MFA
    i = containing(S('marshchapel'), 'boston')
    if i is None:
        k = [j for j in bi.near(S('marshchapel'), 60, 'boston') if bi.a[j] >= 1000]
        i = min(k, key=lambda j: math.hypot(*(bi.c[j] - S('marshchapel')))) if k else None
    real = None
    if i is not None:
        sx = S('marshchapel')[0]
        parts = [r for r in (_clip_x(rings[0], sx - 30, sx + 30) for rings in bi.b[i][1]['polys']) if r is not None]
        real = polys_centroid([[r] for r in parts])[0] if parts else cen(i)
    add('marshchapel', 'Marsh Chapel (BU, Marsh Plaza)', 1, real,
        f'centre section (+-30 m east-west of the seed) of the roofprint on the north side of Marsh Plaza: {desc(i) if i is not None else "-"}')
    k = [j for j in bi.near(S('ellhall'), 40, 'boston') if bi.a[j] >= 1000]
    i = min(k, key=lambda j: math.hypot(*(bi.c[j] - S('ellhall')))) if k else None
    add('ellhall', 'Northeastern: Ell Hall frontage (Huntington Ave at Forsyth St / Opera Pl)', 2, cen(i) if i is not None else None,
        f'nearest >=1000 m2 roofprint to the published Ell Hall coordinate; the data names no Northeastern building, so the identification '
        f'is uncertain (tier 2): {desc(i) if i is not None else "-"}')
    mfa = [j for j in bi.near(S('mfa'), 300, 'boston') if (bi.b[j][1]['name'] or '').strip().lower() == 'museum of fine arts']
    real = polys_centroid([rings for j in mfa for rings in bi.b[j][1]['polys']])[0] if mfa else None
    add('mfa', 'Museum of Fine Arts', 1, real, f'area-weighted centroid of the {len(mfa)} "Museum of Fine Arts" roofprint parts within 300 m of the seed')
    # Packard's Corner: SAM node shared by Commonwealth Ave and Brighton Ave
    segs = data['segments']
    sd = S('packardscorner')

    def ends(name):
        return np.array([p for s in segs if s['src'] == 'boston' and s['name'] == name for p in (s['pts'][0], s['pts'][-1])
                         if math.hypot(*(p - sd)) < 250])
    ca, ba = ends('Commonwealth Avenue'), ends('Brighton Avenue')
    real = None
    if len(ca) and len(ba):
        dm = np.hypot(*(ca[:, None, :] - ba[None, :, :]).transpose(2, 0, 1))
        shared = ca[(dm < 2.0).any(1)]
        if len(shared):
            k0 = shared[np.argmin(np.hypot(*(shared - sd).T))]
            real = shared[np.hypot(*(shared - k0).T) < 45].mean(0)
    add('packardscorner', "Packard's Corner (Comm Ave / Brighton Ave split)", 1, real,
        'mean of the SAM nodes shared by Commonwealth Avenue and Brighton Avenue segments nearest the seed (the split)')
    # crossings of the Charles
    wm = data['water_mask']
    for aid, label, tier, names, r in [
            ('andersonbridge', 'Anderson Memorial Bridge (JFK St / N Harvard St)', 1, ('Anderson Bridge', 'North Harvard Street', 'JFK Street'), 300),
            ('weeksbridge', 'Weeks Footbridge', 2, ('Weeks Footbridge',), 700),
            ('westernavebridge', 'Western Avenue Bridge', 2, ('Western Avenue', 'Western Avenue Bridge'), 500),
            ('riverstbridge', 'River Street Bridge', 2, ('River Street', 'River Street Bridge'), 900),
            ('bubridge', 'Boston University Bridge', 2, ('Boston University Bridge', 'BU Bridge'), 400)]:
        sd = S(aid)
        lines = [s['pts'] for s in segs if s['name'] in names and s['cls'] != 'ramp' and np.hypot(*(s['pts'] - sd).T).min() < r]
        rc = _water_crossing(lines, wm) if lines else None
        add(aid, label, tier, rc['mid'] if rc else None,
            f'midpoint of the longest water run of the {" / ".join(names)} centrelines within {r} m of the seed (both banks, both datasets)',
            {'crossing': rc} if rc else None)
    return out


# ------------------------------------------------------------------------------ Green Line
TRAM = {
    'E': {'name': 'Green Line E branch (Huntington Avenue)', 'street': {'Huntington Avenue'},
          'portal': ('E portal (Huntington Ave incline, Gainsborough St to Forsyth St)', (-71.08660, 42.34130)),
          'stops': [('Northeastern University', (-71.088806, 42.340401), ('Forsyth Street', 'Opera Place')),
                    ('Museum of Fine Arts', (-71.095512, 42.337711), ('Museum Road',)),
                    ('Longwood Medical Area', (-71.100050, 42.335960), ('Longwood Avenue',))],
          'tail_m': 120.0},
    'B': {'name': 'Green Line B branch (Commonwealth Avenue)', 'street': {'Commonwealth Avenue'},
          'portal': ('B portal (Blandford St, Comm Ave median)', (-71.10050, 42.34930)),
          'stops': [('Boston University East', (-71.103889, 42.349735), ('Granby Street', 'Silber Way')),
                    ('Boston University Central', (-71.106865, 42.350082), ('Silber Way', 'University Road')),
                    ('Amory Street', (-71.114000, 42.350900), ()),
                    ('Babcock Street', (-71.121300, 42.351800), ('Babcock Street',)),
                    ("Packard's Corner", (-71.125031, 42.351967), ('Brighton Avenue',)),
                    ('Harvard Avenue', (-71.131355, 42.350243), ('Harvard Avenue',))],
          'tail_m': 150.0},
}


def _tangents(p):
    d = np.gradient(p, axis=0)
    return d / np.maximum(np.hypot(*d.T), 1e-9)[:, None]


def _smooth(p, k):
    if len(p) < 2 * k + 1:
        return p
    q = p.copy()
    for i in range(1, len(p) - 1):
        a, b = max(0, i - k), min(len(p), i + k + 1)
        q[i] = p[a:b].mean(0)
    return q


def carriageway_midline(segs, names, guide, step=8.0):
    """Midline of a dual carriageway near a guide polyline (real metres). Lateral offsets of all same-name centreline
    points in a slab around each guide sample are clustered; the midline sits between the nearest cluster on either side
    (or on the single centreline where the street is undivided). Returns (polyline, separation per sample)."""
    pts = np.concatenate([densify(s['pts'], 2.0) for s in segs if s['name'] in names and s['cls'] not in ('footway', 'service', 'alley')])
    g = np.asarray(guide, float)
    sep = None
    for half in (90.0, 60.0, 45.0, 45.0):
        P = resample(g, step)
        T = _tangents(P)
        out, sep = [], []
        for p, t in zip(P, T):
            nrm = np.array([-t[1], t[0]])
            d = pts - p
            along, lat = d @ t, d @ nrm
            m = (np.abs(along) < step * 0.75) & (np.abs(lat) < half)
            if m.sum() < 1:
                out.append(p)
                sep.append(float('nan'))
                continue
            v = np.sort(lat[m])
            cl = np.split(v, np.nonzero(np.diff(v) > 4.0)[0] + 1)
            cs = np.array([c.mean() for c in cl])
            neg, pos = cs[cs < 0], cs[cs >= 0]
            if len(neg) and len(pos) and pos.min() - neg.max() < 45:
                a, b = neg.max(), pos.min()
            else:
                o = cs[np.argsort(np.abs(cs))]
                a = b = o[0]
                if len(o) > 1 and abs(o[1] - o[0]) < 40:
                    a, b = min(o[0], o[1]), max(o[0], o[1])
            out.append(p + nrm * (a + b) / 2)
            sep.append(float(b - a))
        g = _smooth(np.array(out), 3)
    return g, np.array(sep)


def _project_on(line, p):
    """(distance along, point, lateral distance) of p projected onto a polyline."""
    best = (None, None, 1e18)
    acc = 0.0
    for i in range(len(line) - 1):
        a, b = line[i], line[i + 1]
        ab = b - a
        L = float(math.hypot(*ab))
        t = float(np.clip(((p - a) @ ab) / max(L * L, 1e-9), 0, 1))
        q = a + ab * t
        d = float(math.hypot(*(p - q)))
        if d < best[2]:
            best = (acc + t * L, q, d)
        acc += L
    return best


def _cross(line, segs, names, near, r=90.0):
    """Nearest crossing of a polyline with the named street centrelines, within r of `near`."""
    from geo import intersections
    best = None
    for s in segs:
        if s['name'] not in names:
            continue
        p = s['pts']
        if np.hypot(*(p - near).T).min() > r + 200:
            continue
        for q in intersections(line, p):
            q = np.asarray(q[:2] if len(q) > 2 else q, float)
            d = float(math.hypot(*(q - near)))
            if d < r and (best is None or d < best[1]):
                best = (q, d)
    return best


def tramways(data, gfun, scale):
    """Green Line E and B surface alignments. gfun: real -> game."""
    segs = data['segments']
    lines = []
    for lid, L in TRAM.items():
        seeds = [lonlat_to_local(*L['portal'][1])] + [lonlat_to_local(*s[1]) for s in L['stops']]
        guide = densify(np.array(seeds), 10.0)
        mid, sep = carriageway_midline(segs, L['street'], guide)
        # trim to portal .. last stop + tail, measured along the midline
        s_p = _project_on(mid, seeds[0])[0]
        s_e = _project_on(mid, seeds[-1])[0] + L['tail_m']
        acc = np.r_[0, np.cumsum(np.hypot(*np.diff(mid, axis=0).T))]
        keep = (acc >= s_p - 1e-6) & (acc <= s_e)
        mid_r, sep_r = mid[keep], sep[keep]
        mid_r = douglas_peucker(mid_r, 0.4)
        gl = gfun(densify(mid_r, 4.0))
        gacc = np.r_[0, np.cumsum(np.hypot(*np.diff(gl, axis=0).T))]
        stops = []
        for (nm, ll, cross), sd in zip(L['stops'], seeds[1:]):
            s_r, q, off = _project_on(mid_r, sd)
            g = gfun(q[None])[0]
            ch = _project_on(gl, g)[0]
            st = {'name': nm, 'x': round(float(g[0]), 1), 'z': round(float(-g[1]), 1), 'chainage_m': round(ch, 1),
                  'how': f'published stop coordinate ({ll[1]:.5f} N, {-ll[0]:.5f} W) used as a seed, snapped {off:.0f} m onto the derived midline'}
            cx = _cross(mid_r, segs, set(cross), q) if cross else None
            if cx is not None:
                gc = gfun(cx[0][None])[0]
                st['cross_street'] = {'name': next(n for n in cross if any(s['name'] == n for s in segs)), 'x': round(float(gc[0]), 1),
                                      'z': round(float(-gc[1]), 1), 'offset_from_stop_game_m': round(float(math.hypot(*(gc - g))), 1)}
            stops.append(st)
        pg = gfun(mid_r[:1])[0]
        ok = np.isfinite(sep_r)
        lines.append({'id': lid, 'name': L['name'], 'street': sorted(L['street']), 'coords': None, '_game': gl,
                      'length_game_m': round(float(gacc[-1]), 1), 'length_real_m': round(float(polyline_length(mid_r)), 1),
                      'portal': {'name': L['portal'][0], 'x': round(float(pg[0]), 1), 'z': round(float(-pg[1]), 1),
                                 'how': f'published portal location ({L["portal"][1][1]:.5f} N, {-L["portal"][1][0]:.5f} W) as a seed, snapped onto the midline; '
                                        'the line is underground east of it'},
                      'stops': stops,
                      'carriageway_separation_real_m': {'p10': round(float(np.percentile(sep_r[ok], 10)), 1), 'median': round(float(np.median(sep_r[ok])), 1),
                                                        'p90': round(float(np.percentile(sep_r[ok], 90)), 1), 'undivided_share': round(float((sep_r[ok] < 3).mean()), 2)}})
    return lines


# ------------------------------------------------------------------------------ derived open space
def _raster(x0, y0, x1, y1, res):
    from PIL import Image
    w, h = int(math.ceil((x1 - x0) / res)), int(math.ceil((y1 - y0) / res))
    return Image.new('L', (w, h), 0)


def _trace_outer(mask):
    """Outer boundary of the largest 4-connected region in a boolean array, as a closed (col, row) vertex ring."""
    m = np.pad(mask, 1)
    edges = {}
    filled = np.nonzero(m)
    for i, j in zip(*filled):
        if not m[i - 1, j]:
            edges.setdefault((i, j), []).append((i, j + 1))
        if not m[i, j + 1]:
            edges.setdefault((i, j + 1), []).append((i + 1, j + 1))
        if not m[i + 1, j]:
            edges.setdefault((i + 1, j + 1), []).append((i + 1, j))
        if not m[i, j - 1]:
            edges.setdefault((i + 1, j), []).append((i, j))
    loops = []
    while edges:
        start = next(iter(edges))
        loop = [start]
        cur = start
        prev_d = None
        while True:
            outs = edges.get(cur)
            if not outs:
                break
            if len(outs) > 1 and prev_d is not None:
                # pinch vertex: take the right-most turn (keeps diagonal regions apart)
                outs.sort(key=lambda v: -((prev_d[0] * (v[1] - cur[1])) - (prev_d[1] * (v[0] - cur[0]))))
            nxt = outs.pop(0)
            if not outs:
                del edges[cur]
            prev_d = (nxt[0] - cur[0], nxt[1] - cur[1])
            cur = nxt
            if cur == start:
                break
            loop.append(cur)
        if len(loop) > 3:
            loops.append(np.array([(j - 1, i - 1) for i, j in loop], float))
    loops.sort(key=lambda r: -abs(ring_area(r)))
    return loops[0] if loops else None


def flood_region(seed, barriers_lines, barrier_polys, radius, res=2.0, line_half=5.0, poly_pad=1.5):
    """Region reachable from seed without crossing street centrelines (dilated by line_half) or footprints
    (dilated by poly_pad), limited to radius. Returns (outer ring in real metres, area, hit_radius)."""
    from PIL import ImageDraw
    x0, y0, x1, y1 = seed[0] - radius - 20, seed[1] - radius - 20, seed[0] + radius + 20, seed[1] + radius + 20
    img = _raster(x0, y0, x1, y1, res)
    dr = ImageDraw.Draw(img)

    def px(p):
        return [((x - x0) / res, (y1 - y) / res) for x, y in np.asarray(p, float)]
    for l in barriers_lines:
        if np.hypot(*(l - seed).T).min() < radius + 200:
            dr.line(px(l), fill=255, width=max(1, int(round(2 * line_half / res))))
    for r in barrier_polys:
        q = px(r)
        if len(q) >= 3:
            dr.polygon(q, fill=255, outline=255, width=max(1, int(round(2 * poly_pad / res))))
    c = px([seed])[0]
    rr = radius / res
    dr.ellipse([c[0] - rr, c[1] - rr, c[0] + rr, c[1] + rr], outline=200, width=2)
    seed_px = (int(c[0]), int(c[1]))
    if img.getpixel(seed_px) != 0:
        return None, 0.0, False
    ImageDraw.floodfill(img, seed_px, 128)
    a = np.array(img)
    region = a == 128
    near_ring = np.zeros_like(region)
    yy, xx = np.mgrid[0:a.shape[0], 0:a.shape[1]]
    near_ring = np.abs(np.hypot(xx - c[0], yy - c[1]) - rr) < 3
    hit = bool((region & near_ring).any())
    ring = _trace_outer(region)
    if ring is None:
        return None, 0.0, hit
    real = np.stack([x0 + ring[:, 0] * res, y1 - ring[:, 1] * res], 1)
    real = douglas_peucker(np.vstack([real, real[:1]]), 1.5)[:-1]
    return real, float(abs(ring_area(real))), hit


def derived_open_space(data, bi):
    """Harvard Yard, HBS campus, Centennial Common (real metres), as openspace-like records."""
    segs = data['segments']
    out, notes = [], []
    drivable = ('motorway', 'primary', 'secondary', 'tertiary', 'local', 'ramp')
    # Harvard Yard: block bounded by Cambridge street centrelines (Mass Ave, Quincy St, Cambridge St / Broadway, Peabody St)
    cam = [s['pts'] for s in segs if s['src'] == 'cambridge' and s['cls'] in drivable]
    seed = lonlat_to_local(*SEEDS['harvardyard'])
    ring, area, hit = flood_region(seed, cam, [], 420, line_half=6.0)
    if ring is not None and not hit:
        out.append({'name': 'Harvard Yard (derived)', 'type': 'derived: street-bounded block (Cambridge street centrelines, 6 m inset)', 'polys': [[ring]]})
        notes.append(f'Harvard Yard: {area:.0f} m2 real, the block between Massachusetts Ave, Quincy St, Cambridge St/Broadway and Peabody St, '
                     'inset 6 m from the centrelines; it includes the Yard buildings (Widener, Memorial Church, the halls)')
    else:
        notes.append(f'Harvard Yard: flood fill failed (area {area:.0f}, leaked {hit})')
    # HBS campus: bounded by Soldiers Field Rd, North Harvard St and Western Ave (internal campus ways ignored)
    hb = [s['pts'] for s in segs if s['src'] == 'boston' and (s['name'] in ('Soldiers Field Road', 'North Harvard Street', 'Western Avenue')
                                                               or (s['cls'] == 'ramp' and not s['name'])) and s['cls'] in drivable]
    seed = lonlat_to_local(*SEEDS['hbscampus'])
    ring, area, hit = flood_region(seed, hb, [rings[0] for rings in data['water_polys']], 850, line_half=9.0)
    if ring is not None and not hit:
        out.append({'name': 'Harvard Business School campus (derived)', 'type': 'derived: campus grounds bounded by Soldiers Field Rd, N Harvard St and '
                    'Western Ave (lawns = this block minus the roofprints)', 'polys': [[ring]]})
        notes.append(f'HBS campus: {area:.0f} m2 real; lawns are the block minus the building footprints in buildings_guide / the roofprints')
    else:
        notes.append(f'HBS campus: flood fill failed (area {area:.0f}, leaked {hit})')
    # Centennial Common: open ground between Northeastern roofprints around the seed
    seed = lonlat_to_local(*SEEDS['centennialcommon'])
    polys = [rings[0] for i in bi.near(seed, 260, 'boston') for rings in bi.b[i][1]['polys']]
    lines = [s['pts'] for s in segs if s['src'] == 'boston' and s['cls'] in drivable]
    ring, area, hit = flood_region(seed, lines, polys, 70, line_half=5.0, poly_pad=2.0)
    if ring is not None:
        out.append({'name': 'Centennial Common (derived, approximate)', 'type': 'derived: open ground between Northeastern roofprints, '
                    'flood-filled from a seed within 70 m', 'polys': [[ring]]})
        notes.append(f'Centennial Common: {area:.0f} m2 real, approximate (open ground between roofprints within 70 m of a seed; '
                     'paths and plazas are included)')
    return out, notes


# ------------------------------------------------------------------------------ district brief
DISTRICTS = [
    # id, name, (lon0, lat0, lon1, lat1), character
    ('northeastern', 'Northeastern / Huntington Ave', (-71.0935, 42.3350, -71.0840, 42.3425),
     'Mid-rise campus in red-brown brick and precast concrete (4-8 floors, a few 12-18 floor residence towers toward Columbus Ave / Ruggles); '
     'Huntington Ave is the spine: a 4-lane avenue with the E-branch tram in a planted median. North side: Symphony/Fenway brownstone and '
     'brick rowhouse blocks (5 floors) toward the Fens; south side: campus blocks with quads (Centennial Common), service lanes and garages. '
     'Forsyth St and Opera Pl are the cross streets at the Northeastern stop.'),
    ('fenway_longwood', 'MFA, Fens edge and Longwood', (-71.1060, 42.3330, -71.0935, 42.3445),
     'Monumental institutions on big parcels: the MFA (granite, 2-3 tall floors, long colonnaded front on Huntington Ave and on the Fens), '
     'the Gardner, Simmons/Wentworth/MassArt campuses, then the Longwood Medical Area: 8-15 floor hospital and lab slabs in glass, '
     'brick and concrete, skybridges. The Back Bay Fens (Olmsted, irregular water, reeds, footbridges) closes the north edge. '
     'Few through streets; Huntington Ave, Louis Prang St, Museum Rd, Longwood Ave, Brookline Ave, the Fenway and Park Dr.'),
    ('bu', 'Boston University / Comm Ave', (-71.1250, 42.3475, -71.0990, 42.3540),
     'A 2 km linear campus on Commonwealth Ave: a wide boulevard (two 2-3 lane carriageways, B-branch tram in the centre reservation). '
     'Brownstone and brick rowhouse dormitories (4-6 floors) on Bay State Rd and the side streets to the north, Collegiate Gothic '
     'limestone at Marsh Plaza (Marsh Chapel, CAS), towers along Comm Ave (Law tower ~80 m, the 26-floor Warren Towers further east, '
     'StuVi towers ~ 26 floors near the BU Bridge), Agganis Arena at the west end. The Mass Pike runs in a cut just south (edge only), '
     'Storrow Dr and the river just north. Short north-south side streets every 60-120 m real.'),
    ('allston', "Allston: Packard's Corner, Harvard Ave, Brighton Ave, Union Sq", (-71.1420, 42.3470, -71.1240, 42.3610),
     "Streetcar suburb. Wood-frame triple-deckers and two-families (3 floors, flat or gabled roofs, porches stacked on the front) on "
     "short irregular side streets; 1-2 floor brick and storefront commercial strips on Brighton Ave, Harvard Ave and Cambridge St; "
     "a few 4-6 floor brick apartment blocks near Packard's Corner and Comm Ave. Packard's Corner is the fork where Brighton Ave leaves "
     "Comm Ave; Union Sq is a small five-way junction. The Mass Pike / rail yards cut the north edge (Cambridge St crosses over)."),
    ('hbs_athletics', 'Harvard Business School and athletics (Allston riverfront)', (-71.1320, 42.3610, -71.1130, 42.3700),
     'Georgian Revival campus: red brick, white trim and cupolas, 3-5 floors, set around lawns and quadrangles (Baker Library with its '
     'cupola at the centre); dormitories along Soldiers Field Rd facing the river. West of N Harvard St: Harvard Stadium (concrete '
     'horseshoe), playing fields, low athletic buildings and car parks. Large superblocks with private campus ways; public streets are '
     'only N Harvard St, Western Ave and Soldiers Field Rd.'),
    ('harvard', 'Harvard Square, Harvard Yard and the river houses', (-71.1260, 42.3680, -71.1110, 42.3780),
     'Georgian red brick behind brick walls and iron gates: Harvard Yard is a walled precinct of 3-4 floor brick halls around lawns and '
     'elms, with Widener Library (limestone columns, 5 floors) facing Memorial Church (white steeple) across Tercentenary Theatre. '
     'Harvard Sq is an irregular junction of Mass Ave, JFK St and Brattle St with the kiosk and T headhouse in the middle, 2-6 floor '
     'brick and stone commercial buildings. South of it the river houses (Eliot, Winthrop, Lowell, Dunster, Leverett) are 4-6 floor '
     'brick courtyards with blue, gold and red cupola towers along Memorial Dr. Narrow crooked streets, short blocks.'),
    ('cambridgeport', 'Cambridgeport band (Memorial Dr to Mass Ave)', (-71.1150, 42.3540, -71.0990, 42.3700),
     'Low-density band: 2-3 floor wood-frame houses and triple-deckers on a rotated grid, brick apartment blocks on Memorial Dr and '
     'Magazine Beach park at the river; Central Sq on Mass Ave has 3-6 floor brick commercial frontages. Can be authored as a thin '
     'edge: Memorial Dr along the river, a few cross streets, Mass Ave as the inland edge.'),
]


def district_brief(data, gfun, scale, bi):
    segs = data['segments']
    out = []
    drivable = ('motorway', 'primary', 'secondary', 'tertiary', 'local', 'ramp')
    for did, name, (lo0, la0, lo1, la1), character in DISTRICTS:
        a0, a1 = lonlat_to_local(lo0, la0), lonlat_to_local(lo1, la1)
        x0, y0, x1, y1 = a0[0], a0[1], a1[0], a1[1]
        A = (x1 - x0) * (y1 - y0)
        inside = (bi.c[:, 0] >= x0) & (bi.c[:, 0] <= x1) & (bi.c[:, 1] >= y0) & (bi.c[:, 1] <= y1)
        ks = np.nonzero(inside)[0]
        hs = np.array([bi.b[k][1]['h'] or 0 for k in ks])
        ar = bi.a[ks]
        from geo import Mask
        cover = float(Mask([rings for k in ks for rings in bi.b[k][1]['polys']], x0, y0, x1, y1, 2.0).a.mean()) if len(ks) else 0.0
        ok = hs > 2.5
        hm = hp = None
        if ok.any():
            o = np.argsort(hs[ok])
            cw = np.cumsum(ar[ok][o]) / ar[ok].sum()
            hm = float(hs[ok][o][np.searchsorted(cw, 0.5)])
            hp = float(hs[ok][o][min(len(o) - 1, np.searchsorted(cw, 0.9))])
        by_cls = collections.Counter()
        names = collections.Counter()
        node_deg = collections.Counter()
        bear = np.zeros(18)
        for s in segs:
            if s['cls'] not in drivable:
                continue
            p = s['pts']
            m = p[len(p) // 2]
            if not (x0 <= m[0] <= x1 and y0 <= m[1] <= y1):
                continue
            L = polyline_length(p)
            by_cls[s['cls']] += L
            if s['cls'] in ('primary', 'secondary', 'motorway', 'tertiary'):
                names[s['name']] += L
            for e in (p[0], p[-1]):
                node_deg[(round(e[0]), round(e[1]))] += 1
            if s['cls'] in ('local', 'tertiary'):
                g = gfun(p)
                for a, b in zip(g[:-1], g[1:]):
                    v = b - a
                    bear[int(((math.degrees(math.atan2(v[0], v[1])) % 180) // 10)) % 18] += math.hypot(*v)
        nodes = sum(1 for v in node_deg.values() if v >= 3)
        blk = A / max(nodes, 1)
        top = np.argsort(-bear)[:2]
        corners = gfun(np.array([[x0, y0], [x1, y0], [x1, y1], [x0, y1]]))
        out.append({'id': did, 'name': name, 'character': character,
                    'game_bbox': {'minX': round(float(corners[:, 0].min())), 'maxX': round(float(corners[:, 0].max())),
                                  'minZ': round(float(-corners[:, 1].max())), 'maxZ': round(float(-corners[:, 1].min()))},
                    'real_area_km2': round(A / 1e6, 2),
                    'buildings': {'count': int(len(ks)), 'coverage_pct': round(100 * cover, 1),
                                  'footprint_median_m2_real': round(float(np.median(ar))) if len(ar) else None,
                                  'height_median_m_real': round(hm, 1) if hm else None, 'height_p90_m_real': round(hp, 1) if hp else None,
                                  'floors_suggested': [max(1, round(_gh(hm) / 3.5)), max(1, round(_gh(hp) / 3.5))] if hm else None},
                    'streets': {'km_real_by_class': {k: round(v / 1000, 2) for k, v in by_cls.most_common()},
                                'density_km_per_km2_real': round(sum(by_cls.values()) / 1000 / (A / 1e6), 1),
                                'intersections_per_km2_real': round(nodes / (A / 1e6)),
                                'typical_block_m_game': round(math.sqrt(blk) * scale),
                                'typical_block_m_real': round(math.sqrt(blk)),
                                'main_streets': [n for n, _ in names.most_common(8)],
                                'grain_bearings_deg_game': [int(top[0] * 10 + 5), int(top[1] * 10 + 5)]}})
    return out


def _gh(h):
    from export import game_height
    return game_height(h)


# ------------------------------------------------------------------------------ seam check
def seam_check(game, W, wb_rect):
    """Existing game road ends and the game river at the west/south-west/north-west edges vs the reference."""
    from compare import ALIASES, DRIVABLE
    x0, n0, x1, n1 = wb_rect
    rows = []
    for r in game['ROADS']:
        p = game_xy(r['pts'])
        for k, e in ((0, p[0]), (-1, p[-1])):
            d_edge = min(e[0] - x0, (e[1] - n0) if e[0] < SPLIT_X else 1e9, (n1 - e[1]) if e[0] < SPLIT_X else 1e9)
            if d_edge > 60:
                continue
            names = ALIASES.get(r['name'], [r['name']])
            lines = [s['pts'] for s in W['streets'] if s['name'] in names and s['cls'] in DRIVABLE and np.hypot(*(s['pts'] - e).T).min() < 400]
            row = {'road': r['name'], 'end': {'x': round(float(e[0])), 'z': round(float(-e[1]))}}
            if lines:
                best = min((_project_on(l, e) + (l,) for l in lines), key=lambda t: t[2])
                row['reference_at'] = {'x': round(float(best[1][0])), 'z': round(float(-best[1][1]))}
                row['offset_m'] = round(best[2], 1)
            else:
                row['offset_m'] = None
                row['note'] = 'no same-name reference street within 400 m'
            rows.append(row)
    # river: the Charles at the west edge, game polygon vs reference water
    from geo import Mask
    gw = [[game_xy(w['poly'])] for w in game['WATER'] if w.get('id') == 'charles']
    ns = np.arange(n0, n1, 2.0)
    pts = np.stack([np.full(len(ns), x0 + 1.0), ns], 1)
    gm = Mask(gw, x0 - 50, n0 - 50, x0 + 50, n1 + 50, 1.0).at(pts) if gw else np.zeros(len(ns), bool)
    rm = Mask(W['water'], x0 - 50, n0 - 50, x0 + 50, n1 + 50, 1.0).at(pts)

    def runs(m):
        out, i = [], 0
        while i < len(m):
            if m[i]:
                j = i
                while j + 1 < len(m) and m[j + 1]:
                    j += 1
                if ns[j] - ns[i] > 20:
                    out.append([round(float(-ns[j])), round(float(-ns[i]))])
                i = j + 1
            else:
                i += 1
        return out
    river = {'at_x': x0, 'game_water_z_ranges': runs(gm), 'reference_water_z_ranges': runs(rm)}
    return rows, river


# ------------------------------------------------------------------------------ exports
def export_tramways(lines, out, header, enc, write):
    rows = []
    for L in lines:
        d = {k: v for k, v in L.items() if not k.startswith('_')}
        d['coords'] = enc(L['_game'], 0.3)
        rows.append(d)
    doc = header('tramways', {
        'source_notes': 'No transit layer was used: none of the ODC-PDDL City of Boston / Cambridge datasets carries track geometry, and no other '
                        'transit data was downloaded. The alignment is the midline between the two carriageway centrelines of the named street in the City of '
                        'Boston SAM street segments (ODC-PDDL), smoothed; published stop and portal coordinates (MBTA, public) are seeds only, '
                        'snapped onto that midline (see each `how`).',
        'fields_notes': 'coords: the track centreline (midline of the reservation) from the portal westward; chainage_m along it in the game frame; '
                        'carriageway_separation_real_m = distance between the two carriageway centrelines in the real street (median + one lane), '
                        'undivided_share = share of the length where SAM has a single centreline',
        'cross_section_game_m': {'note': 'cross-sections are 1:1 in the game (only plan distances are compressed), so the reservation keeps its real width',
                                 'track_gauge': 1.435, 'track_centres': 3.7, 'vehicle_width': 2.69,
                                 'median_running': 8.0, 'median_running_why': '2 x 2.69 m cars on 3.7 m track centres + 0.6 m clearances and curbs each side',
                                 'median_at_stop_side_platforms': 14.0, 'median_at_stop_why': '8 m trackway + two 3 m low side platforms (the usual layout of the B and E '
                                 'median stops)', 'stop_platform_length': 70.0, 'stop_platform_length_why': 'two-car Type 7/8/9 train ~ 2 x 22 m + ramps',
                                 'game_boulevard_median': 12.0, 'game_boulevard_median_note': 'ROAD_TYPES.boulevard.median in mapdata.js; Comm Ave and Huntington Ave '
                                 'need it widened to ~14 m over each 70 m platform, 8-12 m elsewhere'},
        'lines': rows})
    return write(out, 'tramways.json', doc)


# ------------------------------------------------------------------------------ images (.shots/geodata, not committed)
def render(W, game, anchors, trams, bounds, wb_rect, qwarp, out, scale, ppm=0.5):
    import render as R
    x0, n0, x1, n1 = bounds['minX'], -bounds['maxZ'], bounds['maxX'], -bounds['minZ']
    x1 = min(x1, SPLIT_X + 400)
    imgs = []
    for kind in ('overview', 'distortion'):
        c = R.Canvas(x0, n0, x1, n1, ppm)
        R.draw_real(c, W, buildings=kind == 'overview')
        if kind == 'distortion':
            R.tissot(c, qwarp, (x0 - 600, n0 - 300, x1 + 200, n1 + 400), step=160, r=40)
        R.draw_game(c, game, labels=False)
        for rect, col in ((wb_rect, (0, 0, 0, 255)), ((x0 + 2, n0 + 2, bounds['maxX'], n1 - 2), (214, 30, 120, 255))):
            a, b, cc, d = rect
            c.line(np.array([[a, b], [cc, b], [cc, d], [a, d], [a, b]]), col, 3, over=True)
        for L in trams:
            c.line(L['_game'], (0, 150, 60, 255), 5, over=True)
            for st in L['stops']:
                q = c.px([[st['x'], -st['z']]])[0]
                c.do.rectangle([q[0] - 6, q[1] - 6, q[0] + 6, q[1] + 6], fill=(0, 150, 60, 255), outline=(255, 255, 255, 255))
                c.text((st['x'], -st['z'] + 18), st['name'], size=15, color=(0, 90, 30))
            p = L['portal']
            c.text((p['x'], -p['z']), 'P', size=22, color=(0, 90, 30), bold=True)
        for a in anchors:
            g = a['game_xn']
            q = c.px([g])[0]
            c.do.ellipse([q[0] - 7, q[1] - 7, q[0] + 7, q[1] + 7], fill=(214, 30, 120, 255), outline=(255, 255, 255, 255))
            c.text(g + np.array([0, 16]), a['id'], size=15, anchor='mb')
        notes = ['Westward extension (phase 5). Inside the black rectangle (WORLD_BOUNDS) the reference is the phase 1-4 anchor-locked warp, '
                 'unchanged; outside, a continuation warp pinned to it at the edge relaxes to a similarity '
                 f'(real -> game scale {scale:.3f}). Magenta: recommended new WORLD_BOUNDS. Green: Green Line E and B surface alignment, stops, portals (P).']
        if kind == 'distortion':
            notes.append('Ellipses: images of equal real circles; equal round ellipses = a uniform scale. Colour: red = locally larger than the '
                         'similarity frame, blue = smaller.')
        img = R.with_panel(c.finish(), 'Westward extension: ' + kind, R.LEGEND + [((214, 30, 120), 'dot', 'extension anchor'),
                                                                                  ((0, 150, 60), 'line', 'Green Line (derived)')], scale, notes + [R.NOTE_DATA])
        p = os.path.join(out, f'extension_{kind}.png')
        img.save(p, optimize=True)
        imgs.append(p)
    return imgs


# ------------------------------------------------------------------------------ bounds and data gaps
def recommend_bounds(points, wb, margin=120.0, step=50.0):
    p = np.asarray(points, float)
    mnx = min(wb['minX'], math.floor((p[:, 0].min() - margin) / step) * step)
    mxn = max(-wb['minZ'], math.ceil((p[:, 1].max() + margin) / step) * step)   # north = -minZ
    mnn = min(-wb['maxZ'], math.floor((p[:, 1].min() - margin) / step) * step)
    return {'minX': int(mnx), 'maxX': int(wb['maxX']), 'minZ': int(-mxn), 'maxZ': int(-mnn)}


def data_gaps(W, bounds, wb_rect, cell=50.0):
    """Cells of the extension with no street and no building of either city (outside the coverage of the data)."""
    from compare import components
    from geo import Mask
    x0, n0, x1, n1 = bounds['minX'], -bounds['maxZ'], SPLIT_X, -bounds['minZ']
    nx, nn = int(math.ceil((x1 - x0) / cell)), int(math.ceil((n1 - n0) / cell))
    occ = np.zeros((nn, nx), bool)

    def mark(p):
        j = ((p[:, 0] - x0) // cell).astype(int)
        i = ((n1 - p[:, 1]) // cell).astype(int)
        ok = (i >= 0) & (i < nn) & (j >= 0) & (j < nx)
        occ[i[ok], j[ok]] = True
    for s in W['streets']:
        mark(densify(s['pts'], cell / 2))
    for b in W['buildings']:
        mark(b['polys'][0][0][:1])
    cx = x0 + (np.arange(nx) + 0.5) * cell
    cn = n1 - (np.arange(nn) + 0.5) * cell
    P = np.array([[x, n] for n in cn for x in cx])
    wet = Mask(W['water'] + [rings for o in W['parks'] for rings in o['polys']], x0, n0, x1, n1, cell / 5).at(P).reshape(nn, nx)
    grown = occ.copy()  # one cell of slack around data (streets and buildings sit inside blocks)
    grown[1:] |= occ[:-1]
    grown[:-1] |= occ[1:]
    grown[:, 1:] |= occ[:, :-1]
    grown[:, :-1] |= occ[:, 1:]
    outside_old = (rect_out(P, wb_rect) > 0).reshape(nn, nx)
    gap = ~grown & ~wet & outside_old
    comps, _ = components(gap)
    out = []
    for c in comps:
        if len(c) < 12:
            continue
        xs, ns = cx[c[:, 1]], cn[c[:, 0]]
        south = ns.mean() < wb_rect[1] + 900  # south of the river: Brookline; north / far west: beyond the fetched area
        out.append({'game_bbox': {'minX': int(xs.min() - cell / 2), 'maxX': int(xs.max() + cell / 2), 'minZ': int(-ns.max() - cell / 2),
                                  'maxZ': int(-ns.min() + cell / 2)}, 'area_km2_game': round(len(c) * cell * cell / 1e6, 2),
                    'likely': 'Brookline (outside both cities)' if south else 'beyond the fetched area (north of 42.380 N or west of 71.142 W)'})
    out.sort(key=lambda g: -g['area_km2_game'])
    return out


# ------------------------------------------------------------------------------ driver (called from build.py --extension)
def run(data, game, refit, out_geo, out_shots, grain=None, frozen_doc=None):
    import compare as C
    import export as E
    wb = game['WORLD_BOUNDS']
    rect = (wb['minX'], -wb['maxZ'], wb['maxX'], -wb['minZ'])
    fw = FrozenWarp(frozen_doc) if frozen_doc else FrozenWarp(sim=refit['sim'], tps=refit['tps'])
    print('extension: continuation warp ...')
    # the uniform frame is fitted to the west and north edges; no far-field target south of the south edge, so the narrow
    # Northeastern / MFA / Longwood strip continues the frame the map has along its south edge (less shear there)
    sw = SeamWarp(fw.tps, rect, sim_sides=('west', 'north'), far_skip=[(rect[0] - 150, -1e5, 1e5, rect[1])])
    gfun = lambda p: sw(fw.q(p))  # noqa: E731
    s_seam, th_seam, _ = sw.seam_sim
    scale = fw.sim[0] * s_seam
    print(f'  band max residual {sw.band_res.max():.2f} m, far-field median {np.median(sw.far_res):.1f} m; extension scale {scale:.3f}')
    bi = BIndex(data)
    print('extension: anchors ...')
    anchors = find_anchors(data, bi)
    for a in anchors:
        g = gfun(a['real'][None])[0]
        a['game_xn'] = g
        fx, fy = jacobian(gfun, a['real'][None])
        sc, an, rot, _ = local_frame(fx, fy)[0]
        u = apply_similarity(fw.q(a['real'][None]), *sw.seam_sim)[0]
        a['uniform_residual_m'] = round(float(math.hypot(*(g - u))), 1)
        a['global_offset_m'] = round(float(math.hypot(*(g - fw.q(a['real'][None])[0]))), 1)
        a['local'] = {'scale': round(sc, 3), 'anisotropy': round(an, 3), 'rotation_deg': round(rot, 1)}
        a['inside_current_world'] = bool(rect_out(g[None], rect)[0] == 0)
        print(f"  {a['id']:18s} game ({g[0]:7.1f}, {-g[1]:7.1f})  uniform residual {a['uniform_residual_m']:6.1f} m  seed offset {a['seed_offset_m']} m")
    print('extension: Green Line ...')
    trams = tramways(data, gfun, scale)
    parks, park_notes = derived_open_space(data, bi)
    for n in park_notes:
        print('  ' + n)
    # recommended bounds: the named targets plus a margin
    pts = [a['game_xn'] for a in anchors] + [p for L in trams for p in L['_game'][[0, -1]]]
    pts += [gfun(lonlat_to_local(*SEEDS[k])[None])[0] for k in ('unionsqallston', 'harvardave_cambridgest', 'ruggles')]
    for o in parks:
        pts += list(gfun(o['polys'][0][0]))
    bounds = recommend_bounds(pts, wb)
    print('  recommended WORLD_BOUNDS', bounds)
    old_roi = C.ROI
    C.ROI = (bounds['minX'] - 50, -bounds['maxZ'] - 50, old_roi[2], -bounds['minZ'] + 50)
    C.ROI_EXCLUDE = [(SPLIT_X, old_roi[3], 1e6, 1e6), (SPLIT_X, -1e6, 1e6, old_roi[1])]
    try:
        d2 = dict(data)
        d2['openspace'] = data['openspace'] + parks
        print('extension: projecting ...')
        W = C.project_all(d2, gfun)
        seam_rows, river = seam_check(game, W, rect)
        brief = district_brief(data, gfun, scale, bi)
        gaps = data_gaps(W, bounds, rect)
        dist = distortion(gfun, (bounds['minX'], -bounds['maxZ'], SPLIT_X, -bounds['minZ']), (-7000, -3200, 0, 3300), rect)
        print('  distortion', dist)
        print('extension: exporting ...')
        tot = E.export_streets(W, out_geo)
        tot += E.export_water_parks(W, out_geo, extra_notes='; phase 5 adds open space derived from street centrelines and footprints where no '
                                                            'PDDL polygon exists (names ending "(derived)", see the type field)')
        tot += E.export_buildings(W, game, out_geo, grain=grain, extent=(bounds['minX'], bounds['minZ'], bounds['maxX'], bounds['maxZ']))
        tot += export_transform(fw, frozen_doc, refit, sw, anchors, dist, out_geo, E)
        tot += export_tramways(trams, out_geo, E.header, E.enc, E.write)
        tot += export_brief(bounds, wb, scale, th_seam + fw.sim[1], dist, seam_rows, river, brief, park_notes, gaps, anchors, out_geo, E)
        print(f'  total {tot / 1024:.0f} KB')
        imgs = render(W, game, anchors, trams, bounds, rect, sw, out_shots, scale)
        print('  images', imgs)
    finally:
        C.ROI, C.ROI_EXCLUDE = old_roi, []
    return {'bounds': bounds, 'anchors': anchors, 'trams': trams}


def _xz(g):
    return {'x': round(float(g[0]), 1), 'z': round(float(-g[1]), 1)}


def export_transform(fw, frozen_doc, refit, sw, anchors, dist, out, E):
    if frozen_doc:
        base = {k: frozen_doc[k] for k in ('projection', 'similarity', 'tps', 'fit', 'anchors')}
        base['frozen'] = ('similarity, tps, fit and anchors are the phase 1-4 warp, kept unchanged so the existing reference and the map built '
                          'on it do not move; tools/geodata/report measures the current mapdata.js with a refit')
        doc = E.header('transform', base)
    else:
        doc = E.transform_doc(refit['info'], refit['anchors'], refit['sim'], refit['tps'])
    gfun = lambda p: sw(fw.q(p))  # noqa: E731
    ext = sw.describe()
    s, th, _ = sw.seam_sim
    ext['effective_similarity_real_to_game'] = {'scale': round(fw.sim[0] * s, 4), 'rotation_deg': round(math.degrees(fw.sim[1] + th), 2),
                                                'note': 'the uniform frame the extension relaxes to away from the seam (= similarity then seam similarity)'}
    ext['distortion'] = dist
    ext['anchors'] = []
    for a in anchors:
        row = {'id': a['id'], 'label': a['label'], 'tier': a['tier'], 'game': _xz(a['game_xn']),
               'real_local_m': {'e': round(float(a['real'][0]), 1), 'n': round(float(a['real'][1]), 1)},
               'uniform_residual_m': a['uniform_residual_m'], 'global_similarity_offset_m': a['global_offset_m'],
               'seed_offset_m': a['seed_offset_m'], 'local': a['local'], 'inside_current_world': a['inside_current_world'], 'how': a['how']}
        if a.get('crossing'):
            rc = a['crossing']
            e = gfun(np.array(rc['ends']))
            row['crossing'] = {'length_real_m': round(rc['len'], 1), 'shore_a': _xz(e[0]), 'shore_b': _xz(e[1]),
                               'length_game_m': round(float(math.hypot(*(e[1] - e[0]))), 1)}
        ext['anchors'].append(row)
    ext['anchors_notes'] = ('game = the extension warp at the feature found in the data (layout places the landmark there). uniform_residual_m = '
                            'distance from the uniform extension frame (effective_similarity_real_to_game), i.e. how far the seam blend bends the '
                            'anchor; global_similarity_offset_m = distance from the phase-1 global similarity; seed_offset_m = real metres between the '
                            'approximate published seed coordinate and the feature found; local = scale / anisotropy / rotation (vs the similarity '
                            'frame) of the warp there.')
    doc['extension'] = ext
    return E.write(out, 'transform.json', doc)


def export_brief(bounds, wb, scale, rot, dist, seam_rows, river, districts, park_notes, gaps, anchors, out, E):
    old_area = (wb['maxX'] - wb['minX']) * (wb['maxZ'] - wb['minZ']) / 1e6
    new_area = (bounds['maxX'] - bounds['minX']) * (bounds['maxZ'] - bounds['minZ']) / 1e6
    corners = (bounds['maxX'] - SPLIT_X) * ((bounds['maxZ'] - bounds['minZ']) - (wb['maxZ'] - wb['minZ'])) / 1e6
    doc = E.header('extension_brief', {
        'bounds': {'current': wb, 'recommended': bounds,
                   'notes': 'Recommended WORLD_BOUNDS cover the phase-5 targets plus 120 m (Harvard Yard north edge, Union Sq Allston, Harvard Ave x '
                            f'Cambridge St, Longwood, Ruggles). The reference covers an L-shape: everything west of x = {SPLIT_X:g}, and the old '
                            f'extent east of it; the two corners east of x = {SPLIT_X:g} (north of z = -1180 and south of z = 560) have no reference '
                            'and can stay out of play (water, rail yards or a world edge).',
                   'area_km2_game': {'current': round(old_area, 2), 'recommended_rectangle': round(new_area, 2),
                                     'new_ground_with_reference': round(new_area - old_area - corners, 2)}},
        'frame': {'scale_real_to_game': round(scale, 3), 'rotation_deg': round(math.degrees(rot), 1),
                  'notes': 'Away from the seam the extension is a plain similarity: real distances x scale, the same compression as the map has at its '
                           'west edge (the old map averages 0.59). Cross-sections stay 1:1 (streets, sidewalks, the tram reservation, building heights '
                           'by the vertical rule in buildings_guide.json). Near the seam the warp bends to meet the existing reference: see distortion.',
                  'distortion': dist},
        'seam': {'roads': seam_rows, 'river': river,
                 'notes': 'Existing mapdata.js road ends within 60 m of the west edge (and of the south/north edges west of x = -700) vs the same street in '
                          'the extended reference: offset_m is how far the game road end is from the reference centreline. Inside WORLD_BOUNDS the '
                          "reference is unchanged, so these offsets are the hand map's own departures; the extension continues the reference, so "
                          'roads with a large offset need their last segment re-aimed to meet it. river: z ranges of water along x = minX in the '
                          'game WATER polygon and in the reference.'},
        'districts': districts,
        'districts_notes': 'Per district (a lon/lat box around the target area): real building stats (coverage, area-weighted median / p90 roof '
                           'height, floors after the vertical rule at 3.5 m), street km by class and density, intersections per km2, typical block '
                           '(sqrt of area per intersection) in real and game metres, the main streets, and the two dominant street bearings in the '
                           'game frame (degrees clockwise from north). character is an authoring brief.',
        'derived_open_space': park_notes,
        'data_gaps': gaps,
        'data_gaps_notes': 'Areas inside the recommended bounds (outside the current world) with no street and no building in either dataset: '
                           'Brookline (south of Comm Ave between BU and Packard\'s Corner, west of the Riverway / Longwood) is not covered by City of '
                           'Boston / Cambridge data, and the far corners lie beyond the fetched area. Author them as generic fabric (Brookline: '
                           'brick apartment blocks and two-families like Allston) or keep them off-map.',
        'anchors': [{'id': a['id'], 'label': a['label'], 'game': _xz(a['game_xn'])} for a in anchors]})
    return E.write(out, 'extension_brief.json', doc)
