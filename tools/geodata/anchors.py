"""Anchor points: features whose position exists both in the real data and in the hand map.

Real positions are derived from the downloaded datasets wherever possible (named roofprints, park
features, open-space polygons, bridge water crossings). Two use published coordinates as a seed
only (Fenway Park, MIT Great Dome): the seed picks the building in the data, and the anchor is that
building's footprint, not the seed. One tier-2 anchor (USS Constitution, a ship) uses a published berth
coordinate directly; it is flagged in the report. Game positions come from src/world/mapdata.js.
All points are (x, n): metres east / north (game z = -n).
"""
import math

import numpy as np

from geo import Mask, game_xy, lonlat_to_local, points_in_polys, polys_centroid, resample, ring_centroid


def _named(buildings, name):
    return [b for b in buildings if (b['name'] or '').strip().lower() == name.lower()]


def _aw_centroid(parts):
    c, _ = polys_centroid([rings for b in parts for rings in b['polys']])
    return c


def _tallest(parts):
    b = max(parts, key=lambda b: b['h'] or 0)
    return _aw_centroid([b])


def _bbox_center(parts):
    pts = np.concatenate([rings[0] for b in parts for rings in b['polys']])
    return (pts.min(0) + pts.max(0)) / 2


def _water_crossing(lines, water_mask, step=1.0, binw=2.0):
    """Main water crossing of a bridge given as any number of polylines (split segments, several
    carriageways, pieces from two datasets): samples are projected onto the bridge's principal axis,
    2 m bins are classed water/land, and the longest water run is the crossing (a deck that also
    spans a side inlet is measured on the main run only). Returns mid point, shore points, length
    and axis direction."""
    pts = np.concatenate([resample(l, step) for l in lines])
    w = water_mask.at(pts)
    if w.sum() < 3:
        return None
    c = pts[w].mean(0)
    ax = np.linalg.svd(pts[w] - c, full_matrices=False)[2][0]
    t = (pts - c) @ ax
    k = np.floor((t - t.min()) / binw).astype(int)
    n = k.max() + 1
    tot = np.bincount(k, minlength=n)
    wat = np.bincount(k, weights=w.astype(float), minlength=n)
    state = np.where(tot == 0, 0, np.where(wat >= 0.5 * np.maximum(tot, 1), 1, -1))  # 1 water, -1 land, 0 unknown
    best, i = None, 0
    while i < n:
        if state[i] == 1:
            j = i
            while j + 1 < n and state[j + 1] >= 0:
                j += 1
            while state[j] != 1:
                j -= 1
            if best is None or j - i > best[1] - best[0]:
                best = (i, j)
            i = j + 1
        else:
            i += 1
    t0, t1 = t.min() + best[0] * binw, t.min() + (best[1] + 1) * binw
    sel = (t >= t0) & (t <= t1)
    perp = np.array([-ax[1], ax[0]])
    off = float(((pts[sel] - c) @ perp).mean())
    a, b = c + ax * t0 + perp * off, c + ax * t1 + perp * off
    return {'mid': (a + b) / 2, 'ends': (a, b), 'len': float(t1 - t0), 'axis': ax}


def _game_road(game, name):
    return [game_xy(r['pts']) for r in game['ROADS'] if r['name'] == name]


def _game_landmark(game, lid):
    l = next(l for l in game['LANDMARKS'] if l['id'] == lid)
    return np.array([l['pos']['x'], -l['pos']['z']]), l


def _game_park_centroid(game, pid):
    p = next(p for p in game['PARKS'] if p['id'] == pid)
    c, _ = ring_centroid(game_xy(p['poly']))
    return c


def _road_point_at_n(lines, n):
    for p in lines:
        for i in range(1, len(p)):
            a, b = p[i - 1], p[i]
            if (a[1] - n) * (b[1] - n) <= 0 and a[1] != b[1]:
                t = (n - a[1]) / (b[1] - a[1])
                return a + (b - a) * t
    return None


def build_anchors(data, game):
    """Returns a list of dicts {id, label, tier, real, game, how} (tier 1 = required list)."""
    B = data['buildings_boston']
    CB = data['buildings_cambridge']
    segs = data['segments']
    out = []

    def add(aid, label, tier, real, gpos, how):
        if real is None or gpos is None:
            print(f'  anchor {aid}: not found ({how})')
            return
        out.append({'id': aid, 'label': label, 'tier': tier, 'real': np.asarray(real, float), 'game': np.asarray(gpos, float), 'how': how})

    def lm(lid):
        return _game_landmark(game, lid)[0]

    # --- named roofprints (City of Boston / BPDA buildings)
    sh = _named(B, 'State House')
    add('statehouse', 'State House (dome)', 1, _tallest(sh) if sh else None, lm('statehouse'), 'tallest "State House" roofprint part (the dome)')
    for lid, label, nm in [('parkstreetchurch', 'Park Street Church', 'Park Street Church'),
                           ('oldnorthchurch', 'Old North Church', 'Old North Church'),
                           ('faneuilhall', 'Faneuil Hall', 'Faneuil Hall'),
                           ('quincymarket', 'Quincy Market', 'Quincy Market'),
                           ('customhouse', 'Custom House Tower', 'Custom House'),
                           ('trinitychurch', 'Trinity Church (Copley Sq)', 'Trinity Church'),
                           ('tdgarden', 'TD Garden / North Station', 'Fleet Center/North Station')]:
        parts = _named(B, nm)
        add(lid, label, 1, _aw_centroid(parts) if parts else None, lm(lid), f'area-weighted centroid of "{nm}" roofprint parts')
    pru = _named(B, 'Prudential Center and Tower')
    add('prudential', 'Prudential Tower', 1, _tallest(pru) if pru else None, lm('prudential'), 'tallest "Prudential Center and Tower" part (the tower)')
    ss = [b for b in _named(B, 'South Station') if (b['h'] or 0) < 61]
    if ss:
        top = max(_aw_centroid([b])[1] for b in ss)
        ss = [b for b in ss if _aw_centroid([b])[1] > top - 40]  # northernmost low parts = the 1899 headhouse
    add('southstation', 'South Station headhouse', 1, _aw_centroid(ss) if ss else None, lm('southstation'), 'low (<61 m) northernmost "South Station" parts = headhouse')
    # Fenway Park: seed = published ballpark coordinate; anchor = bbox centre of the largest building near it
    seed = lonlat_to_local(-71.0975, 42.3465)
    near = {}
    for b in B:
        c = _aw_centroid([b])
        if math.hypot(*(c - seed)) < 200:
            near.setdefault(b['id'], []).append(b)
    if near:
        bid = max(near, key=lambda k: sum(abs(ring_centroid(r[0])[1]) for b in near[k] for r in b['polys']))
        add('fenwaypark', 'Fenway Park', 1, _bbox_center(near[bid]), lm('fenwaypark'), f'bbox centre of grandstand roofprints {bid} (seeded by published coordinate)')
    # MIT Great Dome: Cambridge building containing the published dome coordinate
    seed = lonlat_to_local(-71.09213, 42.35961)
    dome = [b for b in CB if points_in_polys(seed[None], b['polys'])[0]]
    g_mit, l_mit = _game_landmark(game, 'mitdome')
    add('mitdome', 'MIT Great Dome', 1, _aw_centroid(dome[:1]) if dome else seed, g_mit + np.array([0, 44.0]),
        'Cambridge building footprint under the published dome coordinate; game: dome sits 44 m north of the court centre')
    # Parkman Bandstand: Boston Parks "Bandstand" feature point on the Common
    bs = [p for p in data['parkfeatures'] if (p['props'].get('asset_deta') or '').lower() == 'bandstand' and 'common' in (p['props'].get('park_name') or '').lower()]
    add('parkmanbandstand', 'Parkman Bandstand (Common)', 1, bs[0]['pt'] if bs else None, lm('parkmanbandstand'), 'Boston Parks feature point "Bandstand"')
    # Open-space polygons
    def os_centroid(names):
        polys = [rings for o in data['openspace'] if o['name'] in names for rings in o['polys']]
        return polys_centroid(polys)[0] if polys else None
    add('publicgarden', 'Public Garden (centroid)', 1, os_centroid({'Public Garden'}), _game_park_centroid(game, 'publicgarden'), 'open-space polygon centroid vs PARKS.publicgarden centroid')
    add('copleysq', 'Copley Square (centroid)', 1, os_centroid({'Copley Square Park I', 'Copley Square Park II'}), _game_park_centroid(game, 'copleysq'), 'open-space polygon centroid vs PARKS.copleysq centroid')

    # --- bridges: midpoint of the water crossing, same definition on both sides
    wm = data['water_mask']
    gwater = [[game_xy(w['poly'])] for w in game['WATER']]
    gx = np.concatenate([r[0] for r in gwater])
    gm = Mask(gwater, gx[:, 0].min() - 10, gx[:, 1].min() - 10, gx[:, 0].max() + 10, gx[:, 1].max() + 10, 1.0)

    def real_lines(pred):
        return [s['pts'] for s in segs if pred(s)]

    bridges = [
        ('longfellow', 'Longfellow Bridge (mid-river)', lambda s: (s['src'] == 'boston' and s['name'] == 'Cambridge Street' and min(s['zf'], s['zt']) >= 1) or (s['src'] == 'cambridge' and s['name'] == 'Longfellow Bridge'), 'Longfellow Bridge'),
        ('harvardbridge', 'Harvard Bridge (mid-river)', lambda s: s['name'] == 'Harvard Bridge', 'Harvard Bridge'),
        ('charlestownbridge', 'Charlestown Bridge (mid-river)', lambda s: s['src'] == 'boston' and s['name'] == 'North Washington Street' and min(s['zf'], s['zt']) >= 1, 'Charlestown Bridge'),
        ('zakim', 'Zakim Bridge (main span)', lambda s: s['src'] == 'boston' and s['name'].startswith('Interstate 93') and min(s['zf'], s['zt']) >= 2, 'Leonard P. Zakim Bridge'),
        ('fpc_summer', 'Summer St Bridge (Fort Point Ch.)', lambda s: s['src'] == 'boston' and s['name'] == 'Summer Street' and s['pts'][:, 0].mean() < 1300 and s['pts'][:, 1].mean() > -700 and min(s['zf'], s['zt']) >= 1, 'Summer Street Bridge'),
        ('fpc_congress', 'Congress St Bridge (Fort Point Ch.)', lambda s: s['src'] == 'boston' and s['name'] == 'Congress Street' and s['pts'][:, 0].mean() > 800 and s['pts'][:, 0].mean() < 1300 and min(s['zf'], s['zt']) >= 1, 'Congress Street Bridge'),
        ('fpc_seaport', 'Moakley Bridge / Seaport Blvd (Fort Point Ch.)', lambda s: s['src'] == 'boston' and s['name'] == 'Seaport Boulevard' and s['pts'][:, 0].mean() < 1300 and max(s['zf'], s['zt']) >= 1, 'Seaport Boulevard Bridge'),
    ]
    data['bridges'] = {}
    for bid, label, pred, gname in bridges:
        rl = real_lines(pred)
        rc = _water_crossing(rl, wm) if rl else None
        gl = _game_road(game, gname)
        gc = _water_crossing(gl, gm) if gl else None
        data['bridges'][bid] = {'label': label, 'real': rc, 'game': gc, 'game_name': gname, 'real_lines': rl}
        if bid == 'zakim':
            # game: midway between the towers (zakim.js TN = [625, 770]); real: mid-river on the I-93 decks
            g = _road_point_at_n(gl, 697.5)
            add(bid, label, 1, rc['mid'] if rc else None, g, 'mid-river point of the I-93 cable-stayed decks vs midway between the game towers (n=625/770)')
        elif bid == 'charlestownbridge':
            add(bid, label, 2, rc['mid'] if rc else None, gc['mid'] if gc else None, 'midpoint of the water crossing (both sides)')
        else:
            add(bid, label, 1, rc['mid'] if rc else None, gc['mid'] if gc else None, 'midpoint of the water crossing (both sides)')

    # --- secondary anchors (other landmarks with a clear real counterpart)
    for lid, label, nm in [('oldstatehouse', 'Old State House', 'Old State House'), ('cityhall', 'Boston City Hall', 'City Hall'),
                           ('hancock', '200 Clarendon (Hancock)', 'John Hancock Tower'), ('christianscience', 'Mother Church', 'Christian Science Church'),
                           ('aquarium', 'New England Aquarium', 'New England Aquarium'), ('ica', 'ICA', 'Institute Of Contemporary Art'),
                           ('kenmoresign', 'CITGO sign (Kenmore)', 'CITGO Sign')]:
        parts = _named(B, nm)
        add(lid, label, 2, _aw_centroid(parts) if parts else None, lm(lid), f'area-weighted centroid of "{nm}" roofprint parts')
    bpl = [b for b in _named(B, 'Boston Public Library') if _aw_centroid([b])[0] > lonlat_to_local(-71.0784, 42.3494)[0]]
    add('bpl', 'Boston Public Library (McKim)', 2, _aw_centroid(bpl) if bpl else None, lm('bpl'), 'BPL roofprint parts east of Exeter-side Johnson building')
    add('bunkerhill', 'Bunker Hill Monument', 2, os_centroid({'Bunker Hill Monument'}), lm('bunkerhill'), 'open-space polygon centroid (monument square)')
    sh_real = _tallest(sh) if sh else np.zeros(2)
    acorn = [s['pts'] for s in segs if s['name'] == 'Acorn Street' and np.hypot(*(s['pts'].mean(0) - sh_real)) < 600]
    add('acornstreet', 'Acorn Street', 2, np.concatenate(acorn).mean(0) if acorn else None, lm('acornstreet'), 'mean of the Beacon Hill SAM "Acorn Street" vertices')
    # USS Constitution is a ship (no footprint in the data): published berth coordinate, tier 2 only
    add('ussconstitution', 'USS Constitution (Pier 1)', 2, lonlat_to_local(-71.0561, 42.3725), lm('ussconstitution'),
        'published coordinate of the berth (no footprint in the data); constrains Charlestown')
    add('common', 'Boston Common (centroid)', 2, os_centroid({'Boston Common'}), _game_park_centroid(game, 'common'), 'open-space polygon centroid vs PARKS.common centroid')
    return out
