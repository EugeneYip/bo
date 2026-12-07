"""Load the raw downloads (paged GeoJSON written by fetch.py) into projected local metres.

Every loader takes the dataset directory as an argument; files are parsed as JSON only.
"""
import glob
import json
import os
import re

import numpy as np

from geo import lonlat_to_local

ST_TYPES = {
    'ST': 'Street', 'AVE': 'Avenue', 'AV': 'Avenue', 'BLVD': 'Boulevard', 'RD': 'Road', 'PL': 'Place', 'SQ': 'Square',
    'DR': 'Drive', 'BR': 'Bridge', 'BRG': 'Bridge', 'HWY': 'Highway', 'CT': 'Court', 'TER': 'Terrace', 'WHF': 'Wharf',
    'LN': 'Lane', 'ROW': 'Row', 'WAY': 'Way', 'PKWY': 'Parkway', 'PLZ': 'Plaza', 'CIR': 'Circle', 'PK': 'Park',
    'PIER': 'Pier', 'ALY': 'Alley', 'EXT': 'Extension', 'CONN': 'Connector', 'TUNL': 'Tunnel', 'XING': 'Crossing',
    'MALL': 'Mall', 'GRN': 'Green', 'WALK': 'Walk', 'STEPS': 'Steps', 'TPKE': 'Turnpike', 'EXPY': 'Expressway',
    'CRES': 'Crescent', 'OVAL': 'Oval', 'PATH': 'Path', 'DRWY': 'Driveway', 'RAMP': 'Ramp', 'ART': 'Artery',
    'FWY': 'Freeway', 'CSWY': 'Causeway', 'GDNS': 'Gardens', 'HL': 'Hill', 'PT': 'Point', 'CMNS': 'Commons',
}
CAMBRIDGE_TYPES = {'St': 'Street', 'Ave': 'Avenue', 'Blvd': 'Boulevard', 'Rd': 'Road', 'Pl': 'Place', 'Sq': 'Square',
                   'Dr': 'Drive', 'Ct': 'Court', 'Ter': 'Terrace', 'Ln': 'Lane', 'Pk': 'Park', 'Hwy': 'Highway',
                   'Way': 'Way', 'Row': 'Row', 'Plz': 'Plaza', 'Cir': 'Circle', 'Pkwy': 'Parkway', 'Aly': 'Alley'}


def _pages(d):
    feats = []
    for p in sorted(glob.glob(os.path.join(d, 'page_*.geojson'))):
        with open(p) as f:
            feats += json.load(f).get('features', [])
    return feats


def _rings(geom):
    """GeoJSON (Multi)Polygon -> list of polygons, each a list of rings in local metres."""
    if not geom:
        return []
    cs = geom['coordinates']
    polys = [cs] if geom['type'] == 'Polygon' else cs if geom['type'] == 'MultiPolygon' else []
    out = []
    for poly in polys:
        rings = []
        for r in poly:
            a = np.asarray(r, float)
            if len(a) >= 4:
                rings.append(lonlat_to_local(a[:, 0], a[:, 1]))
        if rings:
            out.append(rings)
    return out


def _lines(geom):
    if not geom:
        return []
    cs = geom['coordinates']
    ls = [cs] if geom['type'] == 'LineString' else cs if geom['type'] == 'MultiLineString' else []
    out = []
    for ln in ls:
        a = np.asarray(ln, float)
        if len(a) >= 2:
            out.append(lonlat_to_local(a[:, 0], a[:, 1]))
    return out


def road_class_boston(cfcc, zf, zt):
    c = (cfcc or '').strip()
    if c.startswith('A1'):
        k = 'motorway'
    elif c.startswith('A2'):
        k = 'primary'
    elif c.startswith('A3'):
        k = 'secondary'
    elif c.startswith('A4'):
        k = 'local'
    elif c == 'A63':
        k = 'ramp'
    elif c in ('A71', 'A72'):
        k = 'footway'
    elif c == 'A73':
        k = 'alley'
    elif c.startswith('A6') or c.startswith('A7'):
        k = 'service'
    else:
        k = 'local'
    return k


def boston_name(p):
    nm = (p.get('st_name') or '').strip()
    if not nm:
        return ''
    ty = ST_TYPES.get((p.get('st_type') or '').strip().upper(), (p.get('st_type') or '').strip().title())
    pre = (p.get('pre_dir') or '').strip()
    suf = (p.get('suf_dir') or '').strip()
    pre = {'N': 'North', 'S': 'South', 'E': 'East', 'W': 'West'}.get(pre.upper(), pre)
    suf = {'N': 'North', 'S': 'South', 'E': 'East', 'W': 'West'}.get(suf.upper(), suf)
    return ' '.join(x for x in (pre, nm, ty, suf) if x)


def load_boston_segments(d):
    out = []
    for f in _pages(d):
        p = f['properties']
        zf, zt = p.get('f_zlev') or 0, p.get('t_zlev') or 0
        for ln in _lines(f['geometry']):
            out.append({
                'src': 'boston', 'name': boston_name(p), 'cls': road_class_boston(p.get('cfcc'), zf, zt),
                'cfcc': (p.get('cfcc') or '').strip(), 'oneway': 1 if p.get('oneway') == 'FT' else 0,
                'zf': int(zf), 'zt': int(zt), 'pts': ln,
            })
    return out


def load_cambridge_streets(d):
    out = []
    for f in _pages(d):
        p = f['properties']
        label = (p.get('label') or p.get('street') or '').strip()
        parts = label.split(' ')
        if parts and parts[-1] in CAMBRIDGE_TYPES:
            parts[-1] = CAMBRIDGE_TYPES[parts[-1]]
        name = ' '.join(parts)
        major = int(float(p.get('majorroad') or 0))
        cls = {1: 'secondary', 2: 'local'}.get(major, 'local')
        if major == 2:
            cls = 'tertiary'
        if re.search(r'\bBridge\b', name):
            cls = 'secondary'
        dr = p.get('direction')
        for ln in _lines(f['geometry']):
            if dr == '-1':
                ln = ln[::-1]
            out.append({'src': 'cambridge', 'name': name, 'cls': cls, 'cfcc': '', 'oneway': 1 if dr in ('1', '-1') else 0,
                        'zf': 0, 'zt': 0, 'pts': ln})
    return out


def load_boston_buildings(d):
    out = []
    for f in _pages(d):
        p = f['properties']
        polys = _rings(f['geometry'])
        if not polys:
            continue
        h = p.get('Bld_Height_Ft')
        out.append({'src': 'boston', 'id': p.get('BLD_ID'), 'name': p.get('Name'), 'use': p.get('Bld_Use'),
                    'h': float(h) * 0.3048 if h is not None and h > 0 else None, 'polys': polys})
    return out


def load_cambridge_buildings(d):
    out = []
    for f in _pages(d):
        p = f['properties']
        polys = _rings(f['geometry'])
        if not polys:
            continue
        h = p.get('top_gl')
        try:
            h = float(h) * 0.3048 if h is not None and float(h) > 0 else None
        except ValueError:
            h = None
        out.append({'src': 'cambridge', 'id': p.get('bldgid'), 'name': None, 'use': p.get('type'), 'h': h, 'polys': polys})
    return out


def load_polys(d, name_key, type_key):
    out = []
    for f in _pages(d):
        p = f['properties']
        polys = _rings(f['geometry'])
        if polys:
            out.append({'name': (p.get(name_key) or '').strip(), 'type': (p.get(type_key) or '').strip(), 'polys': polys})
    return out


def load_points(d):
    out = []
    for f in _pages(d):
        g = f.get('geometry')
        if g and g['type'] == 'Point':
            out.append({'props': f['properties'], 'pt': lonlat_to_local(*g['coordinates'][:2])})
    return out


def meta(d):
    try:
        with open(os.path.join(d, 'meta.json')) as f:
            return json.load(f)
    except OSError:
        return {}
