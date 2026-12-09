"""Compact reference files for the layout / buildings specialists (src/world/geo/*.json).

All coordinates are in the anchor-locked game frame: metres, +x east, z = -north, quantised to
Q metres and delta-encoded per polyline/ring as integers ([x0, z0, dx1, dz1, ...] * Q).
"""
import collections
import json
import math
import os

import numpy as np

from compare import ROI, in_roi
from geo import LAT0, LON0, M_PER_DEG_LAT, M_PER_DEG_LON, douglas_peucker, polys_centroid, ring_area

Q = 0.1
LICENSE = ('Derived from City of Boston open data (Boston Street Segments / SAM, Boston Buildings with Roof Breaks, Open Space, '
           'Hydrography) and City of Cambridge GIS open data (Street Centerline, Buildings), all under the Open Data Commons Public '
           'Domain Dedication and License (ODC-PDDL 1.0). Transformed into the Wicked Fast: Boston game frame. No OpenStreetMap data. '
           'See docs/DATA_SOURCES.md.')
ATTRIBUTION = 'Map reference data: City of Boston and City of Cambridge open data (ODC-PDDL)'
CLASSES = ['motorway', 'primary', 'secondary', 'tertiary', 'local', 'ramp', 'alley', 'service', 'footway']
LEVELS = ['ground', 'bridge', 'ramp', 'tunnel']
# Proposed vertical rule; the justification is written into buildings_guide.json (vertical_rule.why)
H_KNEE, H_FACTOR = 20.0, 0.8


def game_height(h):
    return h if h <= H_KNEE else H_KNEE + H_FACTOR * (h - H_KNEE)


def enc(p, tol):
    p = douglas_peucker(np.asarray(p, float), tol) if tol else np.asarray(p, float)
    q = np.round(np.stack([p[:, 0], -p[:, 1]], 1) / Q).astype(np.int64)  # (x, n) -> (x, z)
    d = np.vstack([q[:1], np.diff(q, axis=0)])
    keep = np.ones(len(d), bool)
    keep[1:] = (d[1:] != 0).any(1)
    return [int(v) for v in d[keep].ravel()]


def header(kind, extra=None):
    h = {'kind': kind, 'license': LICENSE, 'attribution': ATTRIBUTION,
         'frame': 'game: metres, +x east, z = -north (src/world/mapdata.js), anchor-locked (landmark anchors at their mapdata positions)',
         'encoding': f'polylines/rings are flat int arrays [x0, z0, dx1, dz1, ...]; multiply by q to get metres', 'q': Q,
         'generated_by': 'tools/geodata/build.py'}
    if extra:
        h.update(extra)
    return h


def chain(segs):
    """Join same-attribute segments that meet end to end (degree-2 junctions)."""
    ends = collections.defaultdict(list)
    for k, s in enumerate(segs):
        ends[tuple(np.round(s[0], 1))].append((k, 0))
        ends[tuple(np.round(s[-1], 1))].append((k, 1))
    used = [False] * len(segs)
    out = []
    for k in range(len(segs)):
        if used[k]:
            continue
        used[k] = True
        line = list(segs[k])
        for direction in (1, 0):
            while True:
                tip = tuple(np.round(line[-1] if direction else line[0], 1))
                cands = [(j, e) for j, e in ends[tip] if not used[j]]
                if len(ends[tip]) != 2 or len(cands) != 1:
                    break
                j, e = cands[0]
                used[j] = True
                seg = list(segs[j]) if (e == 0) == bool(direction) else list(segs[j])[::-1]
                line = line + seg[1:] if direction else seg[:-1] + line
        out.append(np.array(line))
    return out


def export_streets(W, out):
    groups = collections.defaultdict(list)
    for s in W['streets']:
        p = s['pts']
        if not in_roi(p, 30).any():
            continue
        groups[(s['name'], s['cls'], s['level'], s['oneway'], s['src'])].append(p)
    names = sorted({k[0] for k in groups})
    ni = {n: i for i, n in enumerate(names)}
    rows = []
    for (name, cls, lev, ow, src), segs in groups.items():
        for line in chain(segs):
            if len(line) < 2:
                continue
            rows.append([CLASSES.index(cls), ni[name], LEVELS.index(lev), int(ow)] + enc(line, 0.35))
    rows.sort(key=lambda r: (r[0], r[1]))
    doc = header('streets', {'fields': ['class', 'name', 'level', 'oneway', '...coords'], 'classes': CLASSES, 'levels': LEVELS,
                             'class_notes': {'motorway': 'interstate / limited access (CFCC A1x)', 'primary': 'US/state route (A2x)',
                                             'secondary': 'major arterial (A3x; Cambridge majorroad=1)', 'tertiary': 'Cambridge majorroad=2',
                                             'local': 'local street (A4x)', 'ramp': 'access ramp (A63)', 'alley': 'public alley (A73)',
                                             'service': 'service drive / driveway / unspecified special road', 'footway': 'pedestrian way or stairs'},
                             'level_notes': 'from SAM z-levels at both segment ends: bridge = both >= 1, tunnel = both < 0, ramp = mixed',
                             'oneway_notes': '1 = traffic flows in point order', 'names': names, 'streets': rows})
    return write(out, 'streets.json', doc)


def export_water_parks(W, out, extra_notes=''):
    water = []
    for rings in W['water']:
        rr = [enc(np.vstack([r, r[:1]]), 0.6) for r in rings if abs(ring_area(r)) > 30]
        if rr:
            water.append(rr)
    parks = []
    for o in W['parks']:
        polys = [[enc(np.vstack([r, r[:1]]), 0.6) for r in rings] for rings in o['polys'] if abs(ring_area(rings[0])) > 30]
        if polys:
            parks.append({'name': o['name'], 'type': o['type'], 'polys': polys})
    doc = header('water_parks', {'water_notes': 'open water (Charles River, harbour shoreline polygon, ponds); each polygon = [outer, ...holes], rings closed',
                                 'parks_notes': 'City of Boston open space (no Cambridge open space: no licence was stated for it)' + extra_notes,
                                 'water': water, 'parks': parks})
    return write(out, 'water_parks.json', doc)


def export_buildings(W, game, out, cell=25.0, grain=None, extent=None):
    wb = game['WORLD_BOUNDS']
    x0, z0 = wb['minX'], -1150.0  # include the river/Cambridge/Charlestown strip north of WORLD_BOUNDS
    x1, z1 = wb['maxX'], wb['maxZ']
    if extent is not None:  # phase 5: the recommended WORLD_BOUNDS of the westward extension
        x0, z0, x1, z1 = (float(v) for v in extent)
    nx, nz = int(math.ceil((x1 - x0) / cell)), int(math.ceil((z1 - z0) / cell))
    cov = np.zeros((nz, nx))
    hs = [[[] for _ in range(nx)] for _ in range(nz)]
    from PIL import Image, ImageDraw
    sub = 5  # 5 m raster for coverage
    Wd, Hd = nx * int(cell / sub), nz * int(cell / sub)
    img = Image.new('L', (Wd, Hd), 0)
    dr = ImageDraw.Draw(img)
    towers = collections.defaultdict(lambda: {'parts': [], 'h': 0.0, 'name': None, 'src': None})
    for b in W['buildings']:
        for rings in b['polys']:
            r = rings[0]
            dr.polygon([((x - x0) / sub, (-n - z0) / sub) for x, n in r], fill=255)
        c, a = polys_centroid(b['polys'])
        if c is None:
            continue
        i, j = int((-c[1] - z0) // cell), int((c[0] - x0) // cell)
        if 0 <= i < nz and 0 <= j < nx and b['h']:
            hs[i][j].append((b['h'], a))
        if b['h'] and b['h'] >= 60 and b['id']:
            t = towers[(b['src'], b['id'])]
            t['parts'].append((c, a, b['h']))
            if b['h'] > t['h']:
                t['h'] = b['h']
            t['name'] = t['name'] or b['name']
            t['src'] = b['src']
    raster = np.array(img, float) / 255
    k = int(cell / sub)
    cov = raster[:nz * k, :nx * k].reshape(nz, k, nx, k).mean(axis=(1, 3))
    h50 = np.zeros((nz, nx))
    hmax = np.zeros((nz, nx))
    for i in range(nz):
        for j in range(nx):
            v = hs[i][j]
            if v:
                arr = sorted(v)
                tot = sum(a for _, a in arr)
                acc = 0
                for h, a in arr:
                    acc += a
                    if acc >= tot / 2:
                        h50[i, j] = h
                        break
                hmax[i, j] = max(h for h, _ in arr)
    tw = []
    for (src, bid), t in towers.items():
        tall = [p for p in t['parts'] if p[2] >= 0.6 * t['h']] or t['parts']
        A = sum(p[1] for p in tall)
        c = sum(p[0] * p[1] for p in tall) / A
        tw.append({'x': round(float(c[0]), 1), 'z': round(float(-c[1]), 1), 'h_real': round(t['h'], 1), 'h_game': round(game_height(t['h']), 1),
                   'floors_est': int(round(t['h'] / 3.8)), 'footprint_m2_game_frame': round(A), 'name': t['name'], 'src': src})
    tw.sort(key=lambda t: -t['h_real'])
    doc = header('buildings_guide', {
        'grid': {'cell': cell, 'x0': x0, 'z0': z0, 'nx': nx, 'nz': nz, 'order': 'row-major, row = z index (north first), col = x index',
                 'coverage_pct': [int(round(v * 100)) for v in cov.ravel()],
                 'h50_real_m': [int(round(v)) for v in h50.ravel()], 'hmax_real_m': [int(round(v)) for v in hmax.ravel()]},
        'grid_notes': 'coverage_pct = share of the cell under real building footprints (warped into the game frame); h50 = footprint-area-weighted '
                      'median real roof height of buildings whose centroid is in the cell; hmax = tallest. 0 = no data / no buildings. '
                      'Heights are real metres above ground (Boston Bld_Height_Ft, Cambridge TOP_GL); apply vertical_rule for game metres.',
        'vertical_rule': {'formula': f'h_game = h if h <= {H_KNEE:g} else {H_KNEE:g} + {H_FACTOR:g} * (h - {H_KNEE:g})',
                          'why': 'Streets, doors, floors and cars are 1:1 in the game while plan distances are ~0.59; keeping low-rise 1:1 preserves real '
                                 'floor counts and street walls at street level, compressing towers by 0.8 keeps the skyline readable over the '
                                 'compressed plan (tower spacing shrinks 0.59x, heights 0.8x: slenderness exaggerated 1.36x instead of 1.7x at full height). '
                                 'Floor height ~3.5 m residential, ~3.8-4 m office.'},
        'districts': [{'id': g['id'], 'name': g['district'], 'height_median_m_real': g['height_median_m_real'],
                       'height_p90_m_real': g['height_p90_m_real'],
                       'floors_suggested': [max(1, round(game_height(g['height_median_m_real']) / 3.6)),
                                            max(1, round(game_height(g['height_p90_m_real']) / 3.6))],
                       'floors_in_mapdata': g['game_floors']} for g in (grain or []) if g.get('height_median_m_real')],
        'districts_notes': 'per DISTRICTS polygon: median and 90th-percentile real roof height of the buildings inside '
                           '(warped frame); floors_suggested = [median, p90] after vertical_rule at 3.6 m per floor.',
        'towers': tw, 'towers_notes': 'all real buildings >= 60 m (Boston BLD_ID / Cambridge bldgid groups); x/z = centroid of the tall parts; '
                                      'h_real includes rooftop structures where the source does (e.g. antennas)'})
    return write(out, 'buildings_guide.json', doc)


def export_transform(info, anchors, sim, tps, out):
    return write(out, 'transform.json', transform_doc(info, anchors, sim, tps))


def transform_doc(info, anchors, sim, tps):
    s, th, t = sim
    return header('transform', {
        'projection': {'type': 'local tangent plane (equirectangular on the WGS84 ellipsoid)', 'lat0': LAT0, 'lon0': LON0,
                       'm_per_deg_lat': M_PER_DEG_LAT, 'm_per_deg_lon': M_PER_DEG_LON, 'E': '(lon - lon0) * m_per_deg_lon', 'N': '(lat - lat0) * m_per_deg_lat'},
        'similarity': {'scale': s, 'theta_rad': th, 'tx': float(t[0]), 'tn': float(t[1]),
                       'formula': '[x, n] = scale * R(theta) [E, N] + [tx, tn]; game z = -n'},
        'tps': {'note': 'anchor-locked warp applied after the similarity: [x, n] += sum_i w_i U(|p - c_i|) + a0 + A p, U(r) = r^2 ln r',
                'centres': [[round(float(v), 3) for v in c] for c in tps.src], 'weights': [[float(v) for v in w] for w in tps.W]},
        'fit': info,
        'anchors': [{'id': a['id'], 'label': a['label'], 'tier': a['tier'], 'game': {'x': round(float(a['game'][0]), 1), 'z': round(float(-a['game'][1]), 1)},
                     'similarity_residual_m': round(a['res_m'], 1), 'how': a['how']} for a in anchors]})


def write(out, name, doc):
    p = os.path.join(out, name)
    with open(p, 'w') as f:
        json.dump(doc, f, separators=(',', ':'))
    n = os.path.getsize(p)
    print(f'  wrote {p}: {n / 1024:.0f} KB')
    return n


def export_geo(W, data, game, info, anchors, sim, tps, out, grain=None):
    os.makedirs(out, exist_ok=True)
    tot = (export_streets(W, out) + export_water_parks(W, out) + export_buildings(W, game, out, grain=grain)
           + export_transform(info, anchors, sim, tps, out))
    print(f'  total {tot / 1024:.0f} KB')
