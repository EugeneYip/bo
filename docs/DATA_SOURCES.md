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
footprint of the building found in the data.

### Considered and not used

* **OpenStreetMap** (© OpenStreetMap contributors, ODbL 1.0). This was the preferred source, but
  during this work Overpass was unavailable: overpass-api.de reset every connection, and the
  kumi.systems and private.coffee mirrors returned a server-side database error (`osm3s_osm_base`
  missing). The OSM usage policy forbids bulk downloads from api.openstreetmap.org, and Geofabrik
  was unreachable. **No OSM data is in this repository.** If OSM data is added later, ODbL applies:
  * credit "© OpenStreetMap contributors" in the UI;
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
