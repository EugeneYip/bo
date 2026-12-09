#!/usr/bin/env python3
"""Boston geodata pipeline: project real reference data into the game frame and compare it with
the hand-authored map in src/world/mapdata.js.

Usage (from the repo root; every data path is an argument, nothing is read from the CWD):
  node tools/geodata/export_game.mjs > /tmp/geodata-work/game.json
  python3 -I tools/geodata/build.py \
      --game /tmp/geodata-work/game.json \
      --segments /tmp/geodata-boston_segments --cambridge-streets /tmp/geodata-cambridge_streets \
      --buildings /tmp/geodata-boston_buildings --cambridge-buildings /tmp/geodata-cambridge_buildings \
      --openspace /tmp/geodata-boston_openspace --hydro /tmp/geodata-boston_hydro \
      --parkfeatures /tmp/geodata-boston_parkfeatures \
      --out-geo src/world/geo --out-shots .shots/geodata --out-report tools/geodata/report

Requires Python 3.10+, numpy and Pillow. tools/geodata/run.sh runs fetch + build end to end; licences in docs/DATA_SOURCES.md.
"""
import argparse
import json
import math
import os
import sys

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))  # sibling modules (trusted, in-repo)

import numpy as np  # noqa: E402

import anchors as A  # noqa: E402
import compare as C  # noqa: E402
import export as E  # noqa: E402
import render as R  # noqa: E402
import sources as S  # noqa: E402
from geo import TPS, Mask, apply_similarity, fit_affine, fit_similarity  # noqa: E402


SOFT = {'parkmanbandstand', 'common', 'publicgarden', 'copleysq', 'acornstreet', 'ussconstitution', 'bunkerhill'}


def load(args):
    print('loading raw data ...')
    d = {}
    d['segments'] = S.load_boston_segments(args.segments) + S.load_cambridge_streets(args.cambridge_streets)
    d['buildings_boston'] = S.load_boston_buildings(args.buildings)
    d['buildings_cambridge'] = S.load_cambridge_buildings(args.cambridge_buildings)
    d['openspace'] = S.load_polys(args.openspace, 'site_name', 'typelong')
    d['hydro'] = S.load_polys(args.hydro, 'name', 'type')
    d['parkfeatures'] = S.load_points(args.parkfeatures)
    d['meta'] = {k: S.meta(getattr(args, k)) for k in ('segments', 'cambridge_streets', 'buildings', 'cambridge_buildings', 'openspace', 'hydro', 'parkfeatures')}
    # open water = Charles River + harbour shoreline polygon + named streams; not wetlands
    d['water_polys'] = [p for h in d['hydro'] if h['type'] in ('STREAM', 'SHORELINE', 'POND') for p in h['polys']]
    d['water_mask'] = Mask(d['water_polys'], -7000, -3200, 4500, 3500, 2.0)  # phase 5: west to Allston / Harvard
    for k in ('segments', 'buildings_boston', 'buildings_cambridge', 'openspace', 'hydro'):
        print(f'  {k}: {len(d[k])}')
    return d


def fit(anchors):
    src = np.array([a['real'] for a in anchors])
    dst = np.array([a['game'] for a in anchors])
    tier1 = np.array([a['tier'] == 1 for a in anchors])
    s, th, t = fit_similarity(src[tier1], dst[tier1])
    pred = apply_similarity(src, s, th, t)
    res = dst - pred
    for a, p, r in zip(anchors, pred, res):
        a['sim'] = p
        a['res'] = r
        a['res_m'] = float(math.hypot(*r))
    rms1 = float(np.sqrt((res[tier1] ** 2).sum(1).mean()))
    rms_all = float(np.sqrt((res ** 2).sum(1).mean()))
    s2, th2, t2 = fit_similarity(src, dst)
    aff = fit_affine(src[tier1], dst[tier1])
    # singular values of the affine's linear part = the hand map's anisotropic scale
    sv = np.linalg.svd(aff[:2].T, compute_uv=False)
    res_aff = dst[tier1] - (np.hstack([src[tier1], np.ones((tier1.sum(), 1))]) @ aff)
    info = {
        'similarity': {'scale': s, 'rotation_deg': math.degrees(th), 'tx': float(t[0]), 'tn': float(t[1]),
                       'rms_tier1_m': rms1, 'rms_all_m': rms_all, 'anchors_used': int(tier1.sum())},
        'similarity_all_anchors': {'scale': s2, 'rotation_deg': math.degrees(th2), 'tx': float(t2[0]), 'tn': float(t2[1])},
        'affine_tier1': {'matrix': aff.tolist(), 'singular_scales': sv.tolist(), 'rms_m': float(np.sqrt((res_aff ** 2).sum(1).mean()))},
    }
    return (s, th, t), info


def main():
    ap = argparse.ArgumentParser()
    for k in ('game', 'segments', 'cambridge-streets', 'buildings', 'cambridge-buildings', 'openspace', 'hydro', 'parkfeatures',
              'out-geo', 'out-shots', 'out-report'):
        ap.add_argument('--' + k, required=True)
    ap.add_argument('--tps-lambda', type=float, default=200.0)
    ap.add_argument('--soft-lambda', type=float, default=30000.0)
    ap.add_argument('--extension', action='store_true', help='phase 5: export the westward extension (tools/geodata/extension.py)')
    ap.add_argument('--frozen-transform', help='transform.json whose similarity + TPS the reference files keep (read before it is overwritten)')
    args = ap.parse_args()
    frozen = None
    if args.frozen_transform:
        with open(args.frozen_transform) as f:
            frozen = json.load(f)
    with open(args.game) as f:
        game = json.load(f)
    data = load(args)
    print('anchors ...')
    anchors = A.build_anchors(data, game)
    sim, info = fit(anchors)
    print(json.dumps(info['similarity'], indent=1))
    for a in sorted(anchors, key=lambda a: -a['res_m']):
        print(f"  {a['id']:18s} tier{a['tier']} residual {a['res_m']:6.1f} m  (dx {a['res'][0]:+6.1f}, dn {a['res'][1]:+6.1f})")
    # anchor-locked warp: similarity, then a regularised thin-plate spline through all anchors
    src = np.array([a['sim'] for a in anchors])
    dst = np.array([a['game'] for a in anchors])
    # hard anchors (buildings, bridges) are honoured to ~2 m; soft ones (point features or centroids whose game position
    # is a free design choice inside a larger feature) only guide the warp, so they cannot shear the streets around them
    lam = np.array([args.soft_lambda if a['id'] in SOFT else args.tps_lambda for a in anchors])
    for a, l in zip(anchors, lam):
        a['soft'] = bool(l > args.tps_lambda)
    tps = TPS(src, dst, lam=lam)
    for a in anchors:
        a['warp_res_m'] = float(math.hypot(*(tps(a['sim'][None])[0] - a['game'])))
    # leave-one-out: where would each anchor be, given only the others? (local consistency of the hand map)
    for i, a in enumerate(anchors):
        keep = [j for j in range(len(anchors)) if j != i]
        t_i = TPS(src[keep], dst[keep], lam=lam[keep])
        pred = t_i(a['sim'][None])[0]
        a['loo'] = a['game'] - pred
        a['loo_m'] = float(math.hypot(*a['loo']))
    warp = lambda p: tps(apply_similarity(p, *sim))  # noqa: E731
    simf = lambda p: apply_similarity(p, *sim)  # noqa: E731
    info['tps'] = {'lambda_hard': args.tps_lambda, 'lambda_soft': args.soft_lambda, 'soft_anchors': sorted(SOFT),
                   'max_hard_anchor_residual_m': max(a['warp_res_m'] for a in anchors if not a['soft']),
                   'max_soft_anchor_residual_m': max(a['warp_res_m'] for a in anchors if a['soft']),
                   'mean_leave_one_out_m': float(np.mean([a['loo_m'] for a in anchors]))}
    info['tps']['fold_check'] = C.fold_check(tps, game['WORLD_BOUNDS'])
    print('  TPS:', info['tps'])
    os.makedirs(args.out_report, exist_ok=True)
    os.makedirs(args.out_shots, exist_ok=True)
    os.makedirs(args.out_geo, exist_ok=True)
    print('projecting ...')
    W = C.project_all(data, warp)
    Ws = C.project_all(data, simf, light=True)
    print('comparing ...')
    disc = C.compare(data, W, game, anchors)
    disc['scale'] = sim[0]
    print('rendering ...')
    R.render_all(W, Ws, game, anchors, disc, args.out_shots, tps=tps, sim=sim)
    C.write_report(info, anchors, disc, data, args.out_report)
    print('exporting ...')
    if args.extension:
        import extension as X
        X.run(data, game, {'sim': sim, 'tps': tps, 'info': info, 'anchors': anchors}, args.out_geo, args.out_shots,
              grain=disc['grain'], frozen_doc=frozen)
    else:
        E.export_geo(W, data, game, info, anchors, sim, tps, args.out_geo, grain=disc['grain'])
    print('done')


if __name__ == '__main__':
    main()
