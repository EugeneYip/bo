"""Project real data into the game frame and rank where the hand map departs from it."""
import collections
import json
import math
import os

import numpy as np

from geo import (Mask, SegIndex, densify, game_xy, intersections, points_in_polys, polyline_length, polys_centroid, resample,
                 ring_area, ring_centroid, seg_cross)

# Region of interest in the game frame (x, n): WORLD_BOUNDS plus the river/Charlestown strip north of it.
ROI = (-1800, -560, 1400, 1180)  # x0, n0, x1, n1

# Real names for game roads whose name differs from the reference datasets.
ALIASES = {
    # SAM names the Storrow Drive stretch between Charles Circle and Leverett Circle 'Charlesbank Road'
    'Storrow Drive': ['James J Storrow Memorial Drive', 'Charlesbank Road'],
    'Leonard P. Zakim Bridge': ['Interstate 93 North', 'Interstate 93 South'],
    'Harvard Bridge': ['Harvard Bridge'],
    'Longfellow Bridge': ['Longfellow Bridge', 'Cambridge Street'],
    'Charlestown Bridge': ['North Washington Street'],
    'Summer Street Bridge': ['Summer Street'],
    'Seaport Boulevard Bridge': ['Seaport Boulevard'],
    'Congress Street Bridge': ['Congress Street'],
    'Surface Road': ['John F. Fitzgerald Surface Road'],
    'St James Avenue': ['Saint James Avenue'],
    'New Sudbury Street': ['Sudbury Street', 'New Sudbury Street'],
}
DRIVABLE = ('motorway', 'primary', 'secondary', 'tertiary', 'local', 'ramp')
CLASS_W = {'motorway': 2.0, 'primary': 1.8, 'secondary': 1.6, 'tertiary': 1.3, 'local': 1.0, 'ramp': 0.6, 'alley': 0.5,
           'service': 0.3, 'footway': 0.2}
# Game road widths (carriageway) by class, for rasterising the game map.
GAME_W = {'highway': 22, 'boulevard': 34, 'avenue': 16, 'street': 11, 'lane': 7, 'bridge': 18}
# Rendering/analysis width of real roads in the game frame (game roads are full-size, so real
# carriageways are drawn at their typical full width, not scaled).
REAL_W = {'motorway': 20, 'primary': 16, 'secondary': 14, 'tertiary': 11, 'local': 9, 'ramp': 8, 'alley': 4, 'service': 4,
          'footway': 2}


# Rectangles (x0, n0, x1, n1) cut out of ROI: the westward extension (phase 5) widens ROI to its bounding box and cuts
# out the corners east of the extension, so streets, buildings and parks there keep the old extent.
ROI_EXCLUDE = []


def in_roi(p, pad=0):
    x0, n0, x1, n1 = ROI
    m = (p[:, 0] >= x0 - pad) & (p[:, 0] <= x1 + pad) & (p[:, 1] >= n0 - pad) & (p[:, 1] <= n1 + pad)
    for ex0, en0, ex1, en1 in ROI_EXCLUDE:
        m &= ~((p[:, 0] > ex0 + pad) & (p[:, 0] < ex1 - pad) & (p[:, 1] > en0 + pad) & (p[:, 1] < en1 - pad))
    return m


def level(s):
    lo, hi = min(s['zf'], s['zt']), max(s['zf'], s['zt'])
    if hi < 0:
        return 'tunnel'
    if lo >= 1:
        return 'bridge'
    if hi >= 1 or lo < 0:
        return 'ramp'
    return 'ground'


def clip_ring_rect(r, x0, y0, x1, y1):
    """Sutherland-Hodgman clip of a ring against an axis-aligned rectangle."""
    pts = [tuple(p) for p in np.asarray(r, float)]

    def clip(pts, inside, inter):
        out = []
        for i in range(len(pts)):
            a, b = pts[i - 1], pts[i]
            ia, ib = inside(a), inside(b)
            if ib:
                if not ia:
                    out.append(inter(a, b))
                out.append(b)
            elif ia:
                out.append(inter(a, b))
        return out

    def ix(xc):
        return lambda a, b: (xc, a[1] + (b[1] - a[1]) * (xc - a[0]) / (b[0] - a[0]))

    def iy(yc):
        return lambda a, b: (a[0] + (b[0] - a[0]) * (yc - a[1]) / (b[1] - a[1]), yc)

    for inside, inter in ((lambda p: p[0] >= x0, ix(x0)), (lambda p: p[0] <= x1, ix(x1)),
                          (lambda p: p[1] >= y0, iy(y0)), (lambda p: p[1] <= y1, iy(y1))):
        if not pts:
            break
        pts = clip(pts, inside, inter)
    return np.array(pts) if len(pts) >= 3 else None


def clip_polys(polys, pad=60):
    x0, n0, x1, n1 = ROI
    out = []
    for rings in polys:
        rr = []
        for k, r in enumerate(rings):
            c = clip_ring_rect(r, x0 - pad, n0 - pad, x1 + pad, n1 + pad)
            if c is not None and abs(ring_area(c)) > 1:
                rr.append(c)
            elif k == 0:
                break
        if rr:
            out.append(rr)
    return out


REAL_CLIP = (-6900, -3100, 4300, 3400)  # local metres around the study area (fetch bbox + margin; phase 5 west to Allston)


def project_all(data, f, light=False):
    """Densify in real metres (so straight edges follow the warp), then map into the game frame."""
    W = {}
    st = []
    for s in data['segments']:
        p = f(densify(s['pts'], 8.0))
        if not in_roi(p, 100).any():
            continue
        st.append({**s, 'pts': p, 'level': level(s)})
    W['streets'] = st

    def fpolys(polys, step):
        out = []
        for rings in polys:
            rr = []
            for k, r in enumerate(rings):
                c = clip_ring_rect(r, *REAL_CLIP)
                if c is None:
                    if k == 0:
                        break
                    continue
                rr.append(f(densify(c, step, closed=True)))
            if rr:
                out.append(rr)
        return out

    W['water'] = clip_polys(fpolys(data['water_polys'], 8.0))
    W['parks'] = []
    for o in data['openspace']:
        polys = clip_polys(fpolys(o['polys'], 8.0), pad=0)
        if ROI_EXCLUDE:
            polys = [rings for rings in polys if in_roi(rings[0]).any()]
        if polys:
            W['parks'].append({'name': o['name'], 'type': o['type'], 'polys': polys})
    bl = []
    for b in data['buildings_boston'] + data['buildings_cambridge']:
        c = f(b['polys'][0][0][:1])
        if not in_roi(c, 20).any():
            continue
        bl.append({**b, 'polys': [[f(densify(r, 12.0, closed=True)) for r in rings] for rings in b['polys']]})
    W['buildings'] = bl
    W['f'] = f
    return W


def fold_check(tps, wb):
    """Minimum Jacobian determinant of the TPS over the world (relative to identity); <0 = fold."""
    xs = np.linspace(wb['minX'] - 100, wb['maxX'] + 100, 64)
    ns = np.linspace(-wb['maxZ'] - 100, 1180, 48)
    g = np.array([[x, n] for n in ns for x in xs])
    h = 1.0
    fx = (tps(g + [h, 0]) - tps(g - [h, 0])) / (2 * h)
    fy = (tps(g + [0, h]) - tps(g - [0, h])) / (2 * h)
    det = fx[:, 0] * fy[:, 1] - fx[:, 1] * fy[:, 0]
    k = int(np.argmin(det))
    return {'min_jacobian': float(det.min()), 'max_jacobian': float(det.max()), 'at': [float(g[k, 0]), float(-g[k, 1])]}


# ------------------------------------------------------------------------------ helpers
def norm(n):
    return (n or '').lower().replace('.', '').replace('saint ', 'st ').strip()


def game_roads(game):
    out = []
    for i, r in enumerate(game['ROADS']):
        out.append({'i': i, 'name': r['name'], 'type': r['type'], 'pts': game_xy(r['pts']), 'bridge': r.get('bridge')})
    return out


def district_of(p, game):
    for d in game['DISTRICTS']:
        if points_in_polys(np.asarray(p, float)[None], [[game_xy(d['poly'])]])[0]:
            return d['name']
    best, bd = None, 1e9
    for d in game['DISTRICTS']:
        c, _ = ring_centroid(game_xy(d['poly']))
        dd = math.hypot(*(c - p))
        if dd < bd:
            best, bd = d['name'], dd
    return f'near {best}'


def gz(p):
    """(x, n) -> game {x, z} rounded."""
    return {'x': round(float(p[0]), 1), 'z': round(float(-p[1]), 1)}


def bearing(v):
    return math.degrees(math.atan2(v[0], v[1])) % 180


def components(mask):
    """4-connected components of a boolean array -> list of index arrays (pure numpy/python)."""
    lab = np.zeros(mask.shape, np.int32)
    comps = []
    h, w = mask.shape
    ys, xs = np.nonzero(mask)
    for y0, x0 in zip(ys, xs):
        if lab[y0, x0]:
            continue
        k = len(comps) + 1
        stack = [(y0, x0)]
        lab[y0, x0] = k
        cells = []
        while stack:
            y, x = stack.pop()
            cells.append((y, x))
            for yy, xx in ((y + 1, x), (y - 1, x), (y, x + 1), (y, x - 1)):
                if 0 <= yy < h and 0 <= xx < w and mask[yy, xx] and not lab[yy, xx]:
                    lab[yy, xx] = k
                    stack.append((yy, xx))
        comps.append(np.array(cells))
    return comps, lab


# ------------------------------------------------------------------------------ comparison
GAME_CLASS_W = {'highway': 1.3, 'boulevard': 1.2, 'avenue': 1.1, 'bridge': 1.3, 'street': 0.8, 'lane': 0.6}
# category base priority (0-100 scale): severity within a category adds 0..40
CAT_BASE = {'bridge': 60, 'bridge_missing': 45, 'water_outline': 35, 'intersection_offset': 30, 'misrouted_street': 25,
            'district_grain': 30, 'missing_street': 20, 'park_outline': 20, 'extra_street': 15, 'district_height': 10}


def sev(x, full):
    """0..40 severity: x relative to the value `full` that earns the maximum."""
    return 40.0 * min(1.0, max(0.0, x / full))


def real_nodes(streets):
    """Junction nodes of the (noded) reference networks: endpoint -> {names}, with levels."""
    nodes = collections.defaultdict(lambda: {'names': set(), 'levels': set(), 'p': None, 'deg': 0})
    for s in streets:
        for e in (s['pts'][0], s['pts'][-1]):
            k = (round(float(e[0]) * 2), round(float(e[1]) * 2))
            n = nodes[k]
            n['p'] = e
            n['deg'] += 1
            if s['name']:
                n['names'].add(norm(s['name']))
            n['levels'].add(s['level'])
    return nodes


def game_intersections(groads):
    """Crossings and T-junctions between differently named game roads -> (nameA, nameB, point, typeA, typeB)."""
    out = []
    for i in range(len(groads)):
        for j in range(i + 1, len(groads)):
            A, B = groads[i], groads[j]
            if A['name'] == B['name']:
                continue
            pts = []
            if not (A['bridge'] or B['bridge']):  # bridges only connect at their ends
                pts = list(intersections(A['pts'], B['pts']))
            for P, Q in ((A, B), (B, A)):
                for e in (P['pts'][0], P['pts'][-1]):
                    if (np.hypot(*(resample(Q['pts'], 2) - e).T) < 4).any():
                        pts.append(e)
            uniq = []
            for p in pts:
                if all(math.hypot(*(p - q)) > 15 for q in uniq):
                    uniq.append(p)
            for p in uniq:
                out.append((A['name'], B['name'], np.asarray(p, float), A['type'], B['type']))
    return out


def intersection_offsets(groads, streets, game):
    nodes = real_nodes(streets)
    by_pair = collections.defaultdict(list)
    for n in nodes.values():
        names = sorted(n['names'])
        for a in range(len(names)):
            for b in range(a + 1, len(names)):
                by_pair[(names[a], names[b])].append(n['p'])
    named = collections.defaultdict(list)
    for s in streets:
        if s['name']:
            named[norm(s['name'])].append(s)

    def grade_separated(na, nb, p, within):
        """Nearest point within `within` m where real streets A and B cross without a junction node.

        The SAM network is noded at every at-grade junction, so two segments whose interiors cross
        (away from their end points) pass over/under each other. Same-name pairs are skipped."""
        best = None
        if set(na) & set(nb):
            return None
        for x in na:
            for y in nb:
                for s in named.get(x, []):
                    if np.hypot(*(s['pts'] - p).T).min() > within + 150:
                        continue
                    for t in named.get(y, []):
                        if s['level'] == t['level'] or s['src'] != 'boston' or t['src'] != 'boston':
                            continue
                        ends = np.array([s['pts'][0], s['pts'][-1], t['pts'][0], t['pts'][-1]])
                        for c in intersections(s['pts'], t['pts']):
                            c = np.asarray(c, float)
                            if np.hypot(*(ends - c).T).min() < 6:
                                continue
                            dd = math.hypot(*(c - p))
                            if dd < within and (best is None or dd < best[0]):
                                best = (dd, c, s['level'], t['level'])
        return best

    rows, items = [], []
    for A, B, p, ta, tb in game_intersections(groads):
        na = [norm(x) for x in ALIASES.get(A, [A])]
        nb = [norm(x) for x in ALIASES.get(B, [B])]
        cand = []
        for x in na:
            for y in nb:
                cand += by_pair.get(tuple(sorted((x, y))), [])
        cand = np.array(cand) if cand else np.zeros((0, 2))
        d = np.hypot(*(cand - p).T) if len(cand) else np.array([1e9])
        k = int(np.argmin(d))
        gs = grade_separated(na, nb, p, min(float(d[k]), 150.0))
        if gs is not None:
            # the real streets cross here without meeting: an at-grade game junction is a structural difference
            dd, c, la, lb = gs
            w = max(GAME_CLASS_W.get(ta, 0.8), GAME_CLASS_W.get(tb, 0.8))
            rows.append({'a': A, 'b': B, 'game': gz(p), 'real': gz(c), 'offset_m': round(dd, 1), 'grade_separated': [la, lb],
                         'note': f'real streets cross here without meeting ({A}: {la}, {B}: {lb})'})
            items.append({'category': 'intersection_offset', 'score': CAT_BASE['intersection_offset'] * w + (10 + sev(dd, 150) * 0.5) * w,
                          'where': gz(p), 'district': district_of(p, game),
                          'title': f'{A} x {B}: at-grade junction in the game, grade-separated in reality ({la} / {lb}), {dd:.0f} m away',
                          'metrics': rows[-1]})
            continue
        if not len(cand):
            rows.append({'a': A, 'b': B, 'game': gz(p), 'real': None, 'offset_m': None, 'note': 'these streets do not meet in the reference data'})
            continue
        if d[k] > 300:
            rows.append({'a': A, 'b': B, 'game': gz(p), 'real': None, 'offset_m': None, 'nearest_real_m': round(float(d[k]))})
            continue
        q = cand[k]
        off = float(d[k])
        rows.append({'a': A, 'b': B, 'game': gz(p), 'real': gz(q), 'offset_m': round(off, 1),
                     'move_dx': round(float(q[0] - p[0]), 1), 'move_dz': round(float(-(q[1] - p[1])), 1)})
        w = max(GAME_CLASS_W.get(ta, 0.8), GAME_CLASS_W.get(tb, 0.8))
        if off > 25:
            items.append({'category': 'intersection_offset', 'score': CAT_BASE['intersection_offset'] * w + sev(off, 150) * w,
                          'where': gz(p), 'district': district_of(p, game),
                          'title': f'{A} x {B}: junction is {off:.0f} m from the real one (move by dx {q[0] - p[0]:+.0f}, dz {-(q[1] - p[1]):+.0f})',
                          'metrics': rows[-1]})
    return rows, items


def compare(data, W, game, anchors):
    items = []
    groads = game_roads(game)
    streets_all = [s for s in W['streets'] if s['cls'] in DRIVABLE + ('alley',)]
    streets = [s for s in streets_all if s['level'] != 'tunnel']
    real_idx = SegIndex([s['pts'] for s in streets], cell=40)
    by_name = collections.defaultdict(list)
    for k, s in enumerate(streets):
        by_name[norm(s['name'])].append(k)
    game_idx = SegIndex([r['pts'] for r in groads], cell=40)
    bmask_polys = [rings for b in W['buildings'] for rings in b['polys']]
    x0, n0, x1, n1 = ROI
    bmask = Mask(bmask_polys, x0 - 50, n0 - 50, x1 + 50, n1 + 50, 1.0)
    rwater = Mask(W['water'], x0 - 50, n0 - 50, x1 + 50, n1 + 50, 2.0)
    gwater_polys = [[game_xy(w['poly'])] for w in game['WATER']]
    gwater = Mask(gwater_polys, x0 - 50, n0 - 50, x1 + 50, n1 + 50, 2.0)

    bridge_items = bridges(data, W, game, groads, streets_all, rwater)
    items += bridge_items
    inter_rows, inter_items = intersection_offsets(groads, streets, game)
    items += inter_items

    # ---------------------------------------------------------------- per game road: misrouting
    road_stats = []
    for r in groads:
        names = [norm(n) for n in ALIASES.get(r['name'], [r['name']])]
        cand = [k for n in names for k in by_name.get(n, [])]
        if r['bridge']:
            continue
        p = resample(r['pts'], 5)
        if cand:
            idx = SegIndex([streets[k]['pts'] for k in cand], cell=40)
            d, _ = idx.nearest(p, 400)
        else:
            d = np.full(len(p), np.inf)
        dany, _ = real_idx.nearest(p, 60)
        inb = bmask.at(p)
        L = polyline_length(r['pts'])
        dd = np.where(np.isinf(d), 400, d)
        far = dd > 15
        st = {'name': r['name'], 'type': r['type'], 'len_m': round(L), 'max_dev_m': round(float(dd.max())),
              'mean_dev_m': round(float(dd.mean()), 1), 'frac_over_15m': round(float(far.mean()), 2),
              'frac_inside_real_buildings': round(float(inb.mean()), 2), 'frac_no_real_street_within_25m': round(float((dany > 25).mean()), 2),
              'has_real_name': bool(cand)}
        road_stats.append(st)
        w = GAME_CLASS_W.get(r['type'], 0.8)
        if not cand:
            items.append({'category': 'extra_street', 'score': CAT_BASE['extra_street'] + sev(L * st['frac_no_real_street_within_25m'], 300),
                          'where': gz(p[len(p) // 2]), 'district': district_of(p[len(p) // 2], game),
                          'title': f'{r["name"]}: no street of this name in the reference data near the game alignment',
                          'metrics': {'length_m': round(L), 'frac_without_any_real_street_25m': st['frac_no_real_street_within_25m']}})
            continue
        runs, i = [], 0
        while i < len(p):
            if far[i]:
                j = i
                while j + 1 < len(p) and far[j + 1]:
                    j += 1
                if (j - i + 1) * 5 >= 30:
                    runs.append((i, j))
                i = j + 1
            else:
                i += 1
        for i, j in runs:
            seg_d = dd[i:j + 1]
            mid = p[(i + j) // 2]
            run_len = (j - i + 1) * 5
            items.append({'category': 'misrouted_street',
                          'score': CAT_BASE['misrouted_street'] * w + sev(float(seg_d.mean()) * math.sqrt(run_len), 60 * math.sqrt(400)) * w,
                          'where': gz(mid), 'district': district_of(mid, game),
                          'title': f'{r["name"]} ({r["type"]}): {run_len} m stretch, mean {seg_d.mean():.0f} m / max {seg_d.max():.0f} m from the real {r["name"]}'
                                   + (' (no same-name street within 400 m)' if seg_d.max() >= 400 else ''),
                          'metrics': {'run_m': run_len, 'max_dev_m': round(float(seg_d.max())), 'mean_dev_m': round(float(seg_d.mean())),
                                      'from': gz(p[i]), 'to': gz(p[j]), 'frac_inside_real_buildings': round(float(inb[i:j + 1].mean()), 2)}})

    # ---------------------------------------------------------------- missing real streets
    miss = collections.defaultdict(lambda: {'len': 0.0, 'cls': None, 'pts': []})
    for s in streets:
        if s['cls'] not in ('motorway', 'primary', 'secondary', 'tertiary', 'local'):
            continue
        p = resample(s['pts'], 5)
        p = p[in_roi(p)]
        if len(p) < 3:
            continue
        d, _ = game_idx.nearest(p, 25)
        gone = d > 20
        if gone.sum() * 5 >= 25:
            key = (s['name'] or f'(unnamed {s["cls"]})', district_of(p[len(p) // 2], game))
            m = miss[key]
            m['len'] += gone.sum() * 5
            m['cls'] = s['cls'] if m['cls'] is None or CLASS_W[s['cls']] > CLASS_W[m['cls']] else m['cls']
            m['pts'].append(p[gone])
            m['level'] = s['level']
    for (name, dist), m in miss.items():
        if m['len'] < 50:
            continue
        pts = np.concatenate(m['pts'])
        c = pts[np.argmin(np.hypot(*(pts - pts.mean(0)).T))]
        items.append({'category': 'missing_street', 'score': CAT_BASE['missing_street'] * CLASS_W[m['cls']] / 1.6 + sev(m['len'] * CLASS_W[m['cls']], 800),
                      'where': gz(c), 'district': dist,
                      'title': f'{name} ({m["cls"]}{", elevated" if m.get("level") == "bridge" else ""}): {m["len"]:.0f} m of real street with no game road within 20 m',
                      'metrics': {'missing_m': round(m['len']), 'class': m['cls']}})

    items += water_diff(rwater, gwater, game)
    items += parks_diff(W, game)
    grain = grain_stats(W, game, streets, groads)
    items += grain['items']

    for it in items:
        it['score'] = round(float(it['score']), 1)
    items.sort(key=lambda it: -it['score'])
    for k, it in enumerate(items):
        it['rank'] = k + 1
    return {'items': items, 'road_stats': road_stats, 'grain': grain['table'], 'grain_measured': grain.get('measured'),
            'bridges': list(bridge_items), 'intersections': inter_rows}


CONTINUATIONS = {
    'Longfellow Bridge': ['Cambridge Street', 'Main Street', 'Longfellow Bridge'],
    'Harvard Bridge': ['Massachusetts Avenue', 'Harvard Bridge'],
    'Charlestown Bridge': ['North Washington Street'],
    'Leonard P. Zakim Bridge': ['Interstate 93 North', 'Interstate 93 South'],
    'Summer Street Bridge': ['Summer Street'], 'Congress Street Bridge': ['Congress Street'], 'Seaport Boulevard Bridge': ['Seaport Boulevard'],
}


def bridges(data, W, game, groads, streets_all, rwater):
    f = W['f']
    out = []
    gw = {r['name']: r for r in groads}
    nodes = real_nodes([s for s in streets_all if s['cls'] in DRIVABLE])
    for bid, b in data['bridges'].items():
        rc, gc = b['real'], b['game']
        if rc is None or gc is None:
            continue
        ra, rb = f(np.array(rc['ends']))
        rlen = float(math.hypot(*(rb - ra)))
        ga, gb = gc['ends']
        if np.dot(rb - ra, gb - ga) < 0:
            ga, gb = gb, ga
        dmid = float(math.hypot(*((ra + rb) / 2 - gc['mid'])))
        dbear = abs((bearing(rb - ra) - bearing(gb - ga) + 90) % 180 - 90)
        dA, dB = float(math.hypot(*(ra - ga))), float(math.hypot(*(rb - gb)))
        cont = [norm(x) for x in CONTINUATIONS.get(b['game_name'], [])]
        groad = gw[b['game_name']]
        real_lines = [f(densify(l, 8.0)) for l in b['real_lines']]

        def first_junction(shore):
            """Nearest real junction on the bridge's own street (>= 3 segment ends or a name change), on land, within 120 m."""
            best = None
            for n in nodes.values():
                if n['deg'] < 3 and len(n['names']) < 2:
                    continue
                if cont and not (n['names'] & set(cont)):
                    continue
                if rwater.at(n['p'][None])[0]:
                    continue
                dd = math.hypot(*(n['p'] - shore))
                if dd < 120 and (best is None or dd < best[0]):
                    best = (dd, n)
            if best is None:
                return None
            dd, n = best
            return {'at': gz(n['p']), 'dist_from_shore_m': round(dd), 'streets': sorted(n['names']), 'levels': sorted(n['levels'])}

        def game_end(e, shore):
            names = sorted({r['name'] for r in groads if r['name'] != groad['name'] and (np.hypot(*(resample(r['pts'], 2) - e).T) < 4).any()})
            return {'at': gz(e), 'dist_from_shore_m': round(float(math.hypot(*(e - shore)))), 'streets': names}

        # grade separations: real streets that properly cross the bridge's own chain (deck or approach ramps)
        under = set()
        near = lambda p: min(np.hypot(*(p - ra).T).min(), np.hypot(*(p - rb).T).min())  # noqa: E731
        chain = [s for s in streets_all if norm(s['name']) in cont and s['level'] in ('bridge', 'ramp') and near(s['pts']) < 250]
        for s in streets_all:
            if norm(s['name']) in cont or s['level'] == 'bridge' or near(s['pts']) > 250:
                continue
            for c in chain:
                if seg_cross(s['pts'], c['pts']):
                    under.add(f"{s['name'] or s['cls']} [{s['level']}]")
                    break
        e0, e1 = groad['pts'][0], groad['pts'][-1]
        g_end_a, g_end_b = (e0, e1) if math.hypot(*(e0 - ga)) < math.hypot(*(e1 - ga)) else (e1, e0)
        score = CAT_BASE['bridge'] + sev(abs(rlen - gc['len']) / max(rlen, 1), 0.6) * 0.4 + sev(dbear, 40) * 0.4 + sev(max(dA, dB), 80) * 0.2
        out.append({'category': 'bridge', 'id': bid, 'score': score, 'where': gz(gc['mid']), 'district': district_of(gc['mid'], game),
                    'title': f'{b["label"]}: over-water span {gc["len"]:.0f} m in game vs {rlen:.0f} m real (game frame), axis off by {dbear:.0f} deg, shores off by {dA:.0f} / {dB:.0f} m',
                    'metrics': {'game_len_m': round(gc['len']), 'real_len_m_in_game_frame': round(rlen), 'real_len_m_true': round(rc['len']),
                                'mid_offset_m': round(dmid), 'bearing_diff_deg': round(dbear), 'game_bearing_deg': round(bearing(gb - ga)), 'real_bearing_deg': round(bearing(rb - ra)),
                                'real_shore_a': gz(ra), 'real_shore_b': gz(rb), 'game_shore_a': gz(ga), 'game_shore_b': gz(gb),
                                'shore_offsets_m': [round(dA), round(dB)]},
                    'approaches': {'real_a': first_junction(ra), 'real_b': first_junction(rb), 'game_a': game_end(g_end_a, ga), 'game_b': game_end(g_end_b, gb),
                                   'real_grade_separated_crossings': sorted(under)},
                    'real_lines': [[gz(q) for q in l[::2]] for l in real_lines]})
    # real bridges with no game counterpart
    gbr = [r for r in groads if r['bridge']]
    seen = collections.defaultdict(float)
    where = {}
    for s in streets_all:
        if s['cls'] not in DRIVABLE or s['level'] == 'tunnel':
            continue
        p = resample(s['pts'], 4)
        p = p[in_roi(p)]
        if len(p) < 2:
            continue
        w = rwater.at(p)
        if w.sum() * 4 < 25 or (s['src'] == 'boston' and s['level'] == 'ground') or w.mean() < 0.5:
            continue
        # Cambridge centrelines carry no bridge flag, and the Boston hydro layer is not reliable on the
        # Cambridge bank (it put Memorial Drive 'over water'): only trust Cambridge streets named as bridges.
        if s['src'] == 'cambridge' and 'bridge' not in s['name'].lower():
            continue
        near_game = any((np.hypot(*(resample(r['pts'], 4)[:, None, :] - p[w][None, :, :]).transpose(2, 0, 1)) < 40).any() for r in gbr)
        if near_game:
            continue
        key = s['name'] or s['cls']
        seen[key] += w.sum() * 4
        where[key] = p[w][len(p[w]) // 2]
    for k, L in seen.items():
        out.append({'category': 'bridge_missing', 'score': CAT_BASE['bridge_missing'] + sev(L, 150), 'where': gz(where[k]), 'district': district_of(where[k], game),
                    'title': f'Real crossing over water not in the game: {k} ({L:.0f} m over water, game frame)', 'metrics': {'over_water_m': round(L)}})
    return out


def water_diff(rwater, gwater, game, res=2.0):
    """Connected regions where game water/land disagrees with reality (min 1500 m2)."""
    x0, n0, x1, n1 = ROI
    out = []
    a, b = rwater.a, gwater.a
    h, w = min(a.shape[0], b.shape[0]), min(a.shape[1], b.shape[1])
    a, b = a[:h, :w], b[:h, :w]
    # restrict to the world rectangle (the game ocean beyond it is arbitrary)
    wb = game['WORLD_BOUNDS']
    ii = np.arange(h)[:, None]
    jj = np.arange(w)[None, :]
    X = rwater.x0 + (jj + 0.5) * res
    N = rwater.y1 - (ii + 0.5) * res
    inside = (X >= wb['minX']) & (X <= wb['maxX']) & (N >= -wb['maxZ']) & (N <= 1150)
    # downsample 4x for labelling speed
    k = 4
    hh, ww = h // k, w // k

    def ds(m):
        return m[:hh * k, :ww * k].reshape(hh, k, ww, k).mean(axis=(1, 3)) > 0.5

    ins = ds(inside)
    for kind, m in (('game_water_on_real_land', ds(b & ~a) & ins), ('game_land_on_real_water', ds(a & ~b) & ins)):
        comps, _ = components(m)
        for c in comps:
            area = len(c) * (res * k) ** 2
            if area < 1500:
                continue
            cy, cx = c.mean(0)
            p = np.array([rwater.x0 + (cx + 0.5) * res * k, rwater.y1 - (cy + 0.5) * res * k])
            ext = (c.max(0) - c.min(0) + 1) * res * k
            out.append({'category': 'water_outline', 'score': CAT_BASE['water_outline'] + sev(area, 60000), 'where': gz(p), 'district': district_of(p, game),
                        'title': f'{kind.replace("_", " ")}: {area:.0f} m2 ({ext[1]:.0f} x {ext[0]:.0f} m)',
                        'metrics': {'area_m2': round(area), 'kind': kind, 'extent_m': [round(float(ext[1])), round(float(ext[0]))]}})
    return out


PARK_MATCH = {
    'common': ['Boston Common'], 'publicgarden': ['Public Garden'], 'copleysq': ['Copley Square Park I', 'Copley Square Park II'],
    'cityhallplaza': ['City Hall Plaza'], 'reveremall': ['Paul Revere Mall'], 'bunkerhill': ['Bunker Hill Monument'],
    'greenway': ['North End Park', 'Wharf District Park', 'Dewey Square Parks', 'Chinatown Park', 'Armenian Heritage Park', 'North Meadow on the Greenway', 'Rachel Revere Square', 'Mary Soo Hoo Park', 'Auntie Kay & Uncle Frank Chin Park'],
    'esplanade': ['Charles River Reservation'],
}


def parks_diff(W, game):
    out = []
    x0, n0, x1, n1 = ROI
    for pid, names in PARK_MATCH.items():
        gp = next((p for p in game['PARKS'] if p['id'] == pid), None)
        rp = [rings for o in W['parks'] if o['name'] in names for rings in o['polys']]
        if not gp or not rp:
            continue
        g = [[game_xy(gp['poly'])]]
        pts = np.concatenate([r[0] for r in rp] + [g[0][0]])
        bx0, by0 = pts.min(0) - 10
        bx1, by1 = pts.max(0) + 10
        if pid == 'esplanade':  # compare only along the game esplanade's extent
            gx = g[0][0]
            bx0, bx1 = gx[:, 0].min() - 10, gx[:, 0].max() + 10
        mr, mg = Mask(rp, bx0, by0, bx1, by1, 1.0), Mask(g, bx0, by0, bx1, by1, 1.0)
        inter = (mr.a & mg.a).sum()
        uni = (mr.a | mg.a).sum()
        iou = inter / max(uni, 1)
        cr, ar = polys_centroid(rp)
        cg, ag = ring_centroid(g[0][0])
        if pid == 'esplanade':
            ar = float(mr.a.sum())
            cr = cg
        off = float(math.hypot(*(cr - cg)))
        out.append({'category': 'park_outline', 'score': CAT_BASE['park_outline'] + sev((1 - iou) * math.sqrt(max(ag, ar)) * 0.8 + off, 200), 'where': gz(cg), 'district': district_of(cg, game),
                    'title': f'{gp["name"]}: overlap IoU {iou:.2f}, area game {ag:.0f} vs real {ar:.0f} m2, centroid offset {off:.0f} m',
                    'metrics': {'iou': round(float(iou), 3), 'game_area_m2': round(ag), 'real_area_m2': round(float(ar)), 'centroid_offset_m': round(off)}})
    return out


def grain_stats(W, game, streets, groads):
    """Per district: block (street-face) sizes from centrelines, street and alley density, building
    footprint size/depth and height, real vs game."""
    from PIL import Image, ImageDraw
    x0, n0, x1, n1 = ROI
    res = 2.0
    wpx, hpx = int((x1 - x0) / res), int((n1 - n0) / res)

    def face_sizes(lines, polymask):
        img = Image.new('1', (wpx, hpx), 0)
        dr = ImageDraw.Draw(img)
        for p in lines:
            px = [((x - x0) / res, (n1 - n) / res) for x, n in p]
            if len(px) >= 2:
                dr.line(px, fill=1, width=2)
        road = np.array(img, bool)
        free = ~road & polymask
        k = 2
        hh, ww = hpx // k, wpx // k
        free_ds = free[:hh * k, :ww * k].reshape(hh, k, ww, k).all(axis=(1, 3))
        comps, _ = components(free_ds)
        areas = [len(c) * (res * k) ** 2 for c in comps]
        # faces touching the district edge are partial; keep faces of plausible block size
        return [a for a in areas if 400 <= a <= 60000]

    rows, items = [], []
    real_lines_all = [s['pts'] for s in streets if s['cls'] in DRIVABLE + ('alley',)]
    game_lines_all = [r['pts'] for r in groads]
    bcent = np.array([polys_centroid(b['polys'][:1])[0] for b in W['buildings']])
    for d in game['DISTRICTS']:
        dp = game_xy(d['poly'])
        dm = Mask([[dp]], x0, n0, x1, n1, res).a[:hpx, :wpx]
        area = dm.sum() * res * res
        if area < 20000:
            continue
        def clip_len(lines, pred=lambda s: True):
            L = 0.0
            for p in lines:
                q = resample(p, 4)
                inside = points_in_polys(q, [[dp]])
                L += inside.sum() * 4
            return L
        rl = clip_len([s['pts'] for s in streets if s['cls'] in DRIVABLE and s['level'] != 'tunnel'])
        ra = clip_len([s['pts'] for s in streets if s['cls'] == 'alley'])
        gl = clip_len([r['pts'] for r in groads if r['type'] != 'lane'])
        ga = clip_len([r['pts'] for r in groads if r['type'] == 'lane'])
        rf = face_sizes(real_lines_all, dm)
        gf = face_sizes(game_lines_all, dm)
        inb = points_in_polys(bcent, [[dp]]) if len(bcent) else np.zeros(0, bool)
        bs = [W['buildings'][i] for i in np.nonzero(inb)[0]]
        fa = np.array([abs(ring_area(b['polys'][0][0])) for b in bs]) if bs else np.zeros(0)
        hs = np.array([b['h'] for b in bs if b['h']]) if bs else np.zeros(0)
        # footprint depth: short side of the minimum-area bounding rectangle (via principal axes)
        depths = []
        for b in bs[:4000]:
            r = b['polys'][0][0]
            c = r - r.mean(0)
            if len(c) < 3:
                continue
            ax = np.linalg.svd(c, full_matrices=False)[2]
            e = c @ ax.T
            ext = e.max(0) - e.min(0)
            depths.append(float(max(ext)))
        row = {'district': d['name'], 'id': d['id'], 'area_ha': round(area / 1e4, 1),
               'real_street_km_per_km2': round(rl / 1000 / (area / 1e6), 1), 'game_street_km_per_km2': round(gl / 1000 / (area / 1e6), 1),
               'real_alley_km_per_km2': round(ra / 1000 / (area / 1e6), 1), 'game_lane_km_per_km2': round(ga / 1000 / (area / 1e6), 1),
               'real_block_median_m2': round(float(np.median(rf))) if rf else None, 'game_block_median_m2': round(float(np.median(gf))) if gf else None,
               'real_blocks': len(rf), 'game_blocks': len(gf),
               'buildings_per_ha': round(len(bs) / (area / 1e4), 1), 'footprint_median_m2_game_frame': round(float(np.median(fa))) if len(fa) else None,
               'footprint_long_side_median_m': round(float(np.median(depths))) if depths else None,
               'height_median_m_real': round(float(np.median(hs)), 1) if len(hs) else None, 'height_p90_m_real': round(float(np.percentile(hs, 90)), 1) if len(hs) else None,
               'game_floors': d['floors']}
        rows.append(row)
        if row['real_block_median_m2'] and row['game_block_median_m2']:
            ratio = row['game_block_median_m2'] / row['real_block_median_m2']
            dens = row['real_street_km_per_km2'] / max(row['game_street_km_per_km2'], 0.1)
            if ratio > 1.6 or ratio < 0.6 or dens > 1.6:
                c, _ = ring_centroid(dp)
                items.append({'category': 'district_grain', 'score': CAT_BASE['district_grain'] + sev(abs(math.log(ratio)), math.log(12)),
                              'where': gz(c), 'district': d['name'],
                              'title': f'{d["name"]}: game blocks {row["game_block_median_m2"]} m2 median vs real {row["real_block_median_m2"]} m2; streets {row["game_street_km_per_km2"]} vs real {row["real_street_km_per_km2"]} km/km2; alleys/lanes {row["game_lane_km_per_km2"]} vs real {row["real_alley_km_per_km2"]}',
                              'metrics': row})
        # floors guide check: real median height vs the district's game floor range (3.5 m/floor)
        if len(hs) > 20:
            fl = np.median(hs) / 3.5
            lo, hi = d['floors']
            if fl < lo * 0.7 or fl > hi * 1.3:
                c, _ = ring_centroid(dp)
                items.append({'category': 'district_height', 'score': CAT_BASE['district_height'] + sev(abs(fl - (lo + hi) / 2), 10),
                              'where': gz(c), 'district': d['name'],
                              'title': f'{d["name"]}: real median building height {np.median(hs):.0f} m (~{fl:.0f} floors) vs game floors {lo}-{hi}',
                              'metrics': {'real_median_h_m': round(float(np.median(hs)), 1), 'real_p90_h_m': round(float(np.percentile(hs, 90)), 1), 'game_floors': [lo, hi]}})
    measured = {}
    for key, name, dist in (('backbay_dartmouth', 'Dartmouth Street', 'backbay'), ('backbay_commonwealth', 'Commonwealth Avenue', 'backbay'),
                            ('beaconhill_joy', 'Joy Street', 'beaconhill'), ('beaconhill_charles', 'Charles Street', 'beaconhill'),
                            ('northend_hanover', 'Hanover Street', 'northend'), ('northend_salem', 'Salem Street', 'northend')):
        d = next(x for x in game['DISTRICTS'] if x['id'] == dist)
        measured[key] = street_profile(name, game_xy(d['poly']), W['streets'], groads)
    return {'table': rows, 'items': items, 'measured': measured}


def street_profile(name, dpoly, streets, groads, pad=40):
    """Order and spacing of the junctions (streets, alleys, lanes) along one street inside a district,
    real (game frame) vs game. Spacings in game metres; divide real ones by the similarity scale for true metres."""
    lo, hi = dpoly.min(0) - pad, dpoly.max(0) + pad

    def inside(p):
        return (p[:, 0] >= lo[0]) & (p[:, 0] <= hi[0]) & (p[:, 1] >= lo[1]) & (p[:, 1] <= hi[1])

    real = [s for s in streets if norm(s['name']) == norm(name) and s['level'] != 'tunnel' and inside(s['pts']).any()]
    out = {}
    if real:
        pts = np.concatenate([s['pts'] for s in real])
        c = pts.mean(0)
        ax = np.linalg.svd(pts - c, full_matrices=False)[2][0]
        js = []
        for s in streets:
            if norm(s['name']) == norm(name) or s['level'] == 'tunnel' or s['cls'] in ('footway',):
                continue
            for e in (s['pts'][0], s['pts'][-1]):
                if not inside(e[None])[0]:
                    continue
                dmin = min(np.hypot(*(r['pts'] - e).T).min() for r in real)
                if dmin < 1.5:
                    js.append((float((e - c) @ ax), s['name'] or s['cls'], s['cls']))
        js.sort()
        uniq = []
        for t, n, k in js:
            if not uniq or t - uniq[-1][0] > 6 or n != uniq[-1][1]:
                uniq.append((t, n, k))
        out['real'] = [{'s': round(t - uniq[0][0], 1), 'street': n, 'class': k} for t, n, k in uniq] if uniq else []
        out['real_spacing'] = [round(b[0] - a[0], 1) for a, b in zip(uniq[:-1], uniq[1:])]
        out['real_alleys'] = sum(1 for _, _, k in uniq if k == 'alley')
    g = [r for r in groads if r['name'] == name and inside(r['pts']).any()]
    if g:
        pts = np.concatenate([r['pts'] for r in g])
        c = pts.mean(0)
        ax = np.linalg.svd(pts - c, full_matrices=False)[2][0]
        js = []
        for r in groads:
            if r['name'] == name:
                continue
            for G in g:
                for p in list(intersections(G['pts'], r['pts'])) + [e for e in (r['pts'][0], r['pts'][-1]) if np.hypot(*(resample(G['pts'], 2) - e).T).min() < 4]:
                    if inside(np.asarray(p)[None])[0]:
                        js.append((float((p - c) @ ax), r['name'], r['type']))
        js.sort()
        uniq = []
        for t, n, k in js:
            if not uniq or t - uniq[-1][0] > 6 or n != uniq[-1][1]:
                uniq.append((t, n, k))
        out['game'] = [{'s': round(t - uniq[0][0], 1), 'street': n, 'type': k} for t, n, k in uniq] if uniq else []
        out['game_spacing'] = [round(b[0] - a[0], 1) for a, b in zip(uniq[:-1], uniq[1:])]
        out['game_lanes'] = sum(1 for _, _, k in uniq if k == 'lane')
    return out


# ------------------------------------------------------------------------------ report
def write_report(info, anchors, disc, data, out):
    os.makedirs(out, exist_ok=True)
    anc = [{'id': a['id'], 'label': a['label'], 'tier': a['tier'], 'how': a['how'],
            'game': gz(a['game']), 'real_projected_similarity': gz(a['sim']),
            'residual_m': round(a['res_m'], 1), 'residual_dx': round(float(a['res'][0]), 1), 'residual_dz': round(float(-a['res'][1]), 1),
            'soft': a['soft'], 'tps_residual_m': round(a['warp_res_m'], 2), 'leave_one_out_m': round(a['loo_m'], 1),
            'leave_one_out_dx': round(float(a['loo'][0]), 1), 'leave_one_out_dz': round(float(-a['loo'][1]), 1)}
           for a in sorted(anchors, key=lambda a: -a['res_m'])]
    rep = {
        'about': 'Hand map (src/world/mapdata.js) vs City of Boston / City of Cambridge open data (ODC-PDDL), compared in the '
                 'anchor-locked game frame (similarity + thin-plate warp through the landmark anchors). Distances are game metres. '
                 'score = rough priority (bigger = fix first); bridges are weighted x2.',
        'sources': {k: {kk: v.get(kk) for kk in ('source', 'license', 'url', 'features', 'fetched')} for k, v in data['meta'].items()},
        'transform': info, 'anchors': anc, 'discrepancies': disc['items'], 'grain_by_district': disc['grain'],
        'street_rhythm': disc['grain_measured'], 'junctions': disc['intersections'], 'game_roads': disc['road_stats'],
    }
    with open(os.path.join(out, 'discrepancies.json'), 'w') as f:
        json.dump(rep, f, indent=1)
    cats = collections.Counter(i['category'] for i in disc['items'])
    print('  discrepancies:', dict(cats))
