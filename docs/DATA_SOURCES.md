# Data sources and licences

The city layout in `src/world/mapdata.js` is hand-authored. Real-world map data is used only as a
**reference** for it: by the geodata pipeline in `tools/geodata/`, in the reference files in
`src/world/geo/`, and in the comparison images in `.shots/geodata/`. Raw downloads are never
committed. To regenerate everything, run `tools/geodata/run.sh`.

## Datasets used

| Dataset | Publisher | URL | Licence | Used for |
|---|---|---|---|---|
| Boston Street Segments (SAM system) | City of Boston, DoIT | https://data.boston.gov/dataset/boston-street-segments-sam-system (ArcGIS service `gisportal.boston.gov/.../SAM/Live_SAM_Address/FeatureServer/3`) | [ODC-PDDL 1.0](https://opendatacommons.org/licenses/pddl/1-0/) | street centrelines, names, CFCC class, one-way flags, z-levels (bridges/tunnels) |
| Boston Buildings with Roof Breaks | City of Boston / Boston Planning (BPDA) | https://data.boston.gov/dataset/boston-buildings-with-roof-breaks (`gis.bostonplans.org/.../Boston_Building_Roofprints/FeatureServer/15`) | ODC-PDDL 1.0 | building footprints and heights, landmark anchors |
| Open Space | City of Boston, Parks and Recreation | https://data.boston.gov/dataset/open-space | ODC-PDDL 1.0 | parks, plazas, Common, Public Garden, Esplanade |
| Hydrography (polygon) | City of Boston | https://data.boston.gov/dataset/hydrography-polygon | ODC-PDDL 1.0 | Charles River, harbour shoreline, Fort Point Channel, ponds |
| Park Features | City of Boston, Parks and Recreation | https://data.boston.gov/dataset/park-features | ODC-PDDL 1.0 | Parkman Bandstand anchor |
| Street Centerline | City of Cambridge GIS | https://data.cambridgema.gov/d/3d3q-sfd6 | ODC-PDDL 1.0 | Cambridge streets (Memorial Dr, Main St, Mass Ave, the Cambridge halves of the Longfellow and Harvard bridges) |
| Buildings | City of Cambridge GIS | https://data.cambridgema.gov/d/5zhg-nwb3 | ODC-PDDL 1.0 | Cambridge footprints and heights, MIT Great Dome anchor |

All seven are public-domain dedications (ODC-PDDL). Attribution is **not legally required**, but we
credit the publishers as a courtesy. The derived files in `src/world/geo/` carry a `license` and
`attribution` field saying where they come from.

Two published coordinates are used **only as seeds** to pick a building out of the data: Fenway Park
(42.3465 N, 71.0975 W) and the MIT Great Dome (42.35961 N, 71.09213 W). The anchor itself is the
footprint of the building found in the data. One anchor has no polygon in any dataset used: the
**USS Constitution** (a ship at Pier 1, Charlestown Navy Yard). Its anchor is its published berth
coordinate (42.3725 N, 71.0561 W), its `how` field in
`src/world/geo/transform.json` says so, and it is a soft anchor (low weight) in the warp.

## Derived files

| File | Content | Size |
|---|---|---|
| `src/world/geo/streets.json` | centrelines in the game frame (anchor-locked warp), class, name, one-way, level; delta-encoded ints, 0.1 m | ~195 KB |
| `src/world/geo/water_parks.json` | water and open-space polygons in the game frame, plus three derived open spaces (phase 5) | ~75 KB |
| `src/world/geo/buildings_guide.json` | 25 m grid of coverage and median/max real height over the recommended phase-5 bounds, towers >= 60 m with real and game heights, vertical rule | ~185 KB |
| `src/world/geo/transform.json` | projection, similarity, thin-plate-spline warp, anchors with residuals; `extension`: the continuation warp and the phase-5 anchors | ~60 KB |
| `src/world/geo/tramways.json` | Green Line E and B surface alignments, stops, portals, cross-section widths (phase 5) | ~6 KB |
| `src/world/geo/extension_brief.json` | phase 5: recommended WORLD_BOUNDS, seam check, per-district statistics and authoring brief, data gaps | ~15 KB |
| `tools/geodata/report/discrepancies.json` | ranked discrepancies between `mapdata.js` and the reference | ~0.5 MB |

These files contain no raw attributes, only geometry, names and the classes we derived.

`tools/geodata/report/` measures the current `mapdata.js` (warp refitted to its landmarks). The reference
files keep the phase 1-4 warp (`run.sh` passes `--frozen-transform`), so the existing reference does not
move when landmarks are re-aimed.

## Phase 5: westward extension (Northeastern, Allston, HBS, Harvard)

* **Area.** The fetch box was widened west to 71.142 W (Cambridge: to 42.380 N). The same seven
  datasets are used; nothing else was downloaded.
* **Warp.** Inside the current WORLD_BOUNDS the reference is unchanged. Outside, a continuation spline
  is pinned to the existing warp in a band along the west edge and the west parts of the south and north
  edges, and relaxes to a uniform similarity (real to game scale ~0.54, the compression the map has at
  its west edge). The formula and parameters are in `transform.json` (`extension`).
* **Anchors.** Approximate published coordinates (from memory of public maps, 30 to 370 m off in
  places) are used **only as seeds**: Widener Library, Memorial Church, Massachusetts Hall, the Harvard
  Square kiosk, Baker Library, Harvard Stadium, Marsh Chapel, Ell Hall, the MFA, Packard's Corner and the
  river bridges. Each anchor is the footprint, SAM node or bridge crossing found in the data near its
  seed, and the rule is in its `how` field (with `seed_offset_m`). None of the Harvard, BU or Northeastern
  buildings is named in the data; the Ell Hall identification is uncertain and marked tier 2.
* **Green Line.** No transit dataset was used. The alignment is the midline between the two carriageway
  centrelines of Huntington Ave and Commonwealth Ave in the City of Boston SAM segments. MBTA stop and
  portal locations (public) are seeds only, snapped onto that midline; each stop's `how` field gives the
  seed.
* **Derived open space.** No PDDL polygon exists for Harvard Yard, the HBS campus or Centennial Common
  (Cambridge open space is still not used). Harvard Yard and the HBS campus are street-bounded blocks
  (flood fill between street centrelines); Centennial Common is the open ground between Northeastern
  roofprints near a seed (approximate). Their names end in "(derived)".
* **Gaps.** Brookline (south of Comm Ave between BU and Packard's Corner, and west of the Riverway and
  Longwood) is in neither city's data; `extension_brief.json` lists the empty areas (`data_gaps`).

### Considered and not used

* **OpenStreetMap** (© OpenStreetMap contributors, ODbL 1.0). This was the preferred source, but
  during this work (three attempts on 2026-12-06, with backoff) Overpass was unavailable: overpass-api.de reset every connection, and the
  kumi.systems and private.coffee mirrors returned a server-side database error (`osm3s_osm_base`
  missing). The OSM usage policy forbids bulk downloads from api.openstreetmap.org, and Geofabrik
  was unreachable. **No OSM data is in this repository.** If OSM data is added later, ODbL applies:
  * credit "© OpenStreetMap contributors" in the UI, linking to https://www.openstreetmap.org/copyright;
  * mark every derived file "Contains information from OpenStreetMap, which is made available under
    the ODbL 1.0";
  * offer the derived database (`src/world/geo/*.json`) under ODbL 1.0.
* **Cambridge Open Space** (data.cambridgema.gov `88i7-ga9f`): no licence is stated, so it is not used.
* **MassDOT Road Inventory** (lane counts and widths, mirrored on `gisportal.boston.gov`): no licence
  statement was found, so it is not used.

## Credit line for the UI

Show this in the credits or about screen, and at the foot of the minimap legend if there is room:

> Map reference data: City of Boston and City of Cambridge open data (ODC-PDDL).

If OpenStreetMap data is ever used, add: "© OpenStreetMap contributors (ODbL)".
