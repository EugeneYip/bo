#!/usr/bin/env python3
"""Fetch one reference dataset for the Boston geodata pipeline.

Usage:  python3 -I tools/geodata/fetch.py <dataset> <new-empty-output-dir>
        python3 -I tools/geodata/fetch.py --list

Each dataset is downloaded as paged GeoJSON (lon/lat, EPSG:4326) clipped to the game's study
area, into its own new, empty directory (page_000.geojson, page_001.geojson, ... + meta.json).
Downloads are untrusted data: nothing here executes them, they are only parsed as JSON by
tools/geodata/build.py. Never commit the raw pages (see docs/DATA_SOURCES.md for licences).

Only the Python standard library is used. Requests carry a generic User-Agent and no personal
information; pages are fetched sequentially with a polite delay.
"""
import json
import os
import sys
import time
import urllib.parse
import urllib.request

UA = 'wicked-fast-boston-geodata/1.0'
# Study area (lon/lat) covering the game's WORLD_BOUNDS after the ~0.55 compression, with margin, plus the
# westward extension (phase 5: Northeastern / Longwood, BU, Allston, HBS, Harvard Square and Yard).
BBOX = (-71.142, 42.330, -71.028, 42.384)  # minLon, minLat, maxLon, maxLat (phase 1-4: -71.112, 42.334, -71.028, 42.384)
# Cambridge: the strip opposite the Back Bay / West End (MIT, Kendall, East Cambridge), Cambridgeport and
# Harvard Square / Yard / the river houses (phase 1-4: -71.112, 42.352, -71.060, 42.374).
CAMBRIDGE_BBOX = (-71.142, 42.352, -71.060, 42.380)

DATASETS = {
    # City of Boston, Analyze Boston (ODC-PDDL 1.0)
    'boston_segments': {
        'kind': 'arcgis',
        'url': 'https://gisportal.boston.gov/arcgis/rest/services/SAM/Live_SAM_Address/FeatureServer/3/query',
        'fields': 'objectid,segment_id,st_name,st_type,pre_dir,suf_dir,cfcc,oneway,f_zlev,t_zlev,speedlimit,shield,hwy_num',
        'order': 'objectid',
        'license': 'ODC-PDDL-1.0',
        'source': 'City of Boston, Boston Street Segments (SAM system), data.boston.gov/dataset/boston-street-segments-sam-system',
    },
    'boston_buildings': {
        'kind': 'arcgis',
        'url': 'https://gis.bostonplans.org/hosting/rest/services/Boston_Building_Roofprints/FeatureServer/15/query',
        'fields': 'OBJECTID,BLD_ID,Name,Bld_Use,Gnd_Elev_Ft,Roof_Elev_Ft,Bld_Height_Ft,Shape__Area',
        'order': 'OBJECTID',
        'precision': 6,
        'license': 'ODC-PDDL-1.0',
        'source': 'City of Boston / BPDA, Boston Buildings with Roof Breaks, data.boston.gov/dataset/boston-buildings-with-roof-breaks',
    },
    'boston_openspace': {
        'kind': 'arcgis',
        'url': 'https://gisportal.boston.gov/arcgis/rest/services/BaseServices/Open_Space_Public/MapServer/0/query',
        'fields': 'objectid,site_name,typelong,acres',
        'order': 'objectid',
        'license': 'ODC-PDDL-1.0',
        'source': 'City of Boston, Open Space, data.boston.gov/dataset/open-space',
    },
    'boston_hydro': {
        'kind': 'arcgis',
        'url': 'https://gisportal.boston.gov/arcgis/rest/services/EnvironmentEnergy/OpenData/MapServer/5/query',
        'fields': 'objectid,type,name',
        'order': 'objectid',
        'license': 'ODC-PDDL-1.0',
        'source': 'City of Boston, Hydrography (polygon), data.boston.gov/dataset/hydrography-polygon',
    },
    'boston_parkfeatures': {
        'kind': 'arcgis',
        'url': 'https://gisportal.boston.gov/arcgis/rest/services/BaseServices/Park_Features/MapServer/0/query',
        'fields': 'objectid,park_name,play_name,asset,asset_deta',
        'order': 'objectid',
        'license': 'ODC-PDDL-1.0',
        'source': 'City of Boston Parks and Recreation, Park Features, data.boston.gov/dataset/park-features',
    },
    # City of Cambridge GIS, Cambridge Open Data (ODC-PDDL 1.0)
    'cambridge_streets': {
        'kind': 'socrata',
        'url': 'https://data.cambridgema.gov/resource/3d3q-sfd6.geojson',
        'select': 'the_geom,street,label,direction,roadways,majorroad,restrictio',
        'bbox': CAMBRIDGE_BBOX,
        'license': 'ODC-PDDL-1.0',
        'source': 'City of Cambridge GIS, Street Centerline, data.cambridgema.gov/d/3d3q-sfd6',
    },
    'cambridge_buildings': {
        'kind': 'socrata',
        'url': 'https://data.cambridgema.gov/resource/5zhg-nwb3.geojson',
        'select': 'the_geom,type,top_gl,elev_gl,bldgid',
        'bbox': CAMBRIDGE_BBOX,
        'license': 'ODC-PDDL-1.0',
        'source': 'City of Cambridge GIS, Buildings, data.cambridgema.gov/d/5zhg-nwb3',
    },
}


def get(url, params, tries=4):
    full = url + '?' + urllib.parse.urlencode(params)
    for k in range(tries):
        try:
            req = urllib.request.Request(full, headers={'User-Agent': UA, 'Accept': 'application/json'})
            with urllib.request.urlopen(req, timeout=120) as r:
                body = r.read()
            data = json.loads(body)
            if isinstance(data, dict) and 'error' in data:
                raise RuntimeError(str(data['error'])[:300])
            return data
        except Exception as e:  # noqa: BLE001 - report and back off
            wait = 5 * (2 ** k)
            print(f'  request failed ({e}); retry in {wait}s', file=sys.stderr)
            time.sleep(wait)
    raise SystemExit(f'giving up on {url}')


def fetch_arcgis(ds, out):
    page, offset, total = 0, 0, 0
    while True:
        params = {
            'where': '1=1',
            'geometry': ','.join(str(v) for v in BBOX),
            'geometryType': 'esriGeometryEnvelope',
            'inSR': 4326,
            'spatialRel': 'esriSpatialRelIntersects',
            'outFields': ds['fields'],
            'outSR': 4326,
            'returnGeometry': 'true',
            'geometryPrecision': ds.get('precision', 7),
            'orderByFields': ds['order'],
            'resultOffset': offset,
            'resultRecordCount': 2000,
            'f': 'geojson',
        }
        data = get(ds['url'], params)
        feats = data.get('features', [])
        with open(os.path.join(out, f'page_{page:03d}.geojson'), 'w') as f:
            json.dump({'type': 'FeatureCollection', 'features': feats}, f)
        total += len(feats)
        print(f'  page {page}: {len(feats)} features (total {total})')
        more = data.get('exceededTransferLimit') or data.get('properties', {}).get('exceededTransferLimit')
        if not feats or (not more and len(feats) < 2000):
            break
        offset += len(feats)
        page += 1
        time.sleep(1.5)
    return total


def fetch_socrata(ds, out):
    x0, y0, x1, y1 = ds['bbox']
    wkt = f'POLYGON(({x0} {y0}, {x1} {y0}, {x1} {y1}, {x0} {y1}, {x0} {y0}))'
    page, offset, total, size = 0, 0, 0, 5000
    while True:
        params = {
            '$select': ds['select'],
            '$where': f"intersects(the_geom, '{wkt}')",
            '$order': ':id',
            '$limit': size,
            '$offset': offset,
        }
        data = get(ds['url'], params)
        feats = data.get('features', [])
        with open(os.path.join(out, f'page_{page:03d}.geojson'), 'w') as f:
            json.dump({'type': 'FeatureCollection', 'features': feats}, f)
        total += len(feats)
        print(f'  page {page}: {len(feats)} features (total {total})')
        if len(feats) < size:
            break
        offset += size
        page += 1
        time.sleep(1.5)
    return total


def main():
    if len(sys.argv) == 2 and sys.argv[1] == '--list':
        for k, v in DATASETS.items():
            print(f'{k:20s} {v["license"]:12s} {v["source"]}')
        return
    if len(sys.argv) != 3 or sys.argv[1] not in DATASETS:
        raise SystemExit(__doc__)
    name, out = sys.argv[1], os.path.abspath(sys.argv[2])
    if os.path.exists(out) and os.listdir(out):
        raise SystemExit(f'{out} must be a new, empty directory')
    os.makedirs(out, exist_ok=True)
    ds = DATASETS[name]
    print(f'fetching {name} -> {out}')
    n = fetch_arcgis(ds, out) if ds['kind'] == 'arcgis' else fetch_socrata(ds, out)
    meta = {'dataset': name, 'source': ds['source'], 'license': ds['license'], 'url': ds['url'],
            'bbox': ds.get('bbox', BBOX), 'features': n, 'fetched': time.strftime('%Y-%m-%dT%H:%M:%SZ', time.gmtime())}
    with open(os.path.join(out, 'meta.json'), 'w') as f:
        json.dump(meta, f, indent=1)
    print(f'done: {n} features')


if __name__ == '__main__':
    main()
