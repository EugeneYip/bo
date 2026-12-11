// Surface Green Line: fallback alignment data (pure data, import-safe in node tools).
//
// The track corridors come from layout once it publishes them (world/roadsMesh.js buildTramways):
//   ctx.world.streetInfo.tramways = [{ name, width, bedY, trackOffset, pts: [{ x, y, z }], len, edges,
//     beds: [[s0, s1]], stops: [{ name, s0, s1, side, dir, inner, outer, height, ... }], portals? }]
// Layout then owns the reservation (curbs, ballast bed, platforms); transit lays the rails on it and
// adds the catenary, stop furniture, any portal and the trams (see transit/corridors.js). Until then
// each line below follows an existing road centreline BY
// ROAD NAME (every road-graph edge called `road`, chained end to end), so when layout extends or
// re-routes the street the track follows it with no edit here. Anchors are world points [x, z]
// that are projected onto that centreline:
//   portal  where the line leaves the tunnel (the ramp climbs from here in the outbound direction)
//   stops   surface stops in outbound order; a stop that falls off the street is dropped
//   end     outbound end of the surface section ('road' = as far as the street goes); without a far
//           portal the line ends in a stub terminal (crossover + bumpers) at the last stop
// Coordinates are game metres: +x east, z = -north (world/mapdata.js).

// cross-section numbers follow the reference (src/world/geo/tramways.json cross_section_game_m)
export const TRAM_GAUGE = 1.435; // standard gauge (inner rail faces)
export const TRACK_CENTRES = 3.7; // centre-to-centre of the two running tracks
export const RAIL_TOP = 0.2; // rail head above the street (y 0) on the reservation
export const TUNNEL_RAIL = -5.4; // rail head in the tunnel below the street
export const RAIL_ON_BED = 0.23; // layout corridors: rail head above layout's ballast bed (sleepers stand proud of the ballast)
export const RAIL_EMBED = 0.014; // rail head above the road where the track crosses a junction (grooved, flush)
export const CONTACT_H = 5.5; // contact wire above the rail head on the street
export const TUNNEL_CONTACT_H = 4.35; // ... in the tunnel
export const PANTO_BASE = 3.56; // pantograph frame height above the rail (LRV local y)
export const PANTO_H0 = 1.94; // modelled extension (collector head above the frame) = CONTACT_H - PANTO_BASE

export const LINES = [
  {
    id: 'E',
    branch: 'E',
    road: 'Huntington Avenue',
    width: 8.2, // reservation curb to curb (covers the inner lanes of today's 16 m avenue)
    // today's avenue has no room for the reference's 14 m stop (two 3 m side platforms): the
    // fallback spreads the tracks around a narrow island platform instead
    platformWidth: 3.0, // side platforms (layout corridor)
    islandWidth: 2.6, // island platform (narrow fallback)
    portal: { at: [-885, 285] },
    // compressed onto today's Copley - Mass Ave stretch; the reference stops (Northeastern
    // (-1107, 601), MFA (-1426, 802), Longwood (-1638, 860)) lie west of Mass Ave, off today's map
    stops: [
      { name: 'Northeastern University', at: [-1048, 315] },
      { name: 'Museum of Fine Arts', at: [-1146, 334] },
      { name: 'Longwood Medical Area', at: [-1638.1, 860.1] },
    ],
    end: 'road',
    dest: { out: 'E  Heath Street', in: 'E  Park Street' },
    headway: 125, // s between trains (game-compressed; ~6 min in reality)
    keepLanesClear: true, // fallback only: keep traffic out of the inner lanes under the reservation
  },
  {
    id: 'B',
    branch: 'B',
    road: 'Commonwealth Avenue',
    width: 8,
    platformWidth: 3.0,
    islandWidth: 2.8,
    // reference portal and stops (src/world/geo/tramways.json)
    portal: { at: [-1540.3, -64.1] }, // Blandford St portal, just west of Kenmore Square
    stops: [
      { name: 'BU East', at: [-1639.9, -74.8] },
      { name: 'BU Central', at: [-1729, -90.2] },
      { name: 'Amory Street', at: [-1982.8, -224.5] },
      { name: 'Babcock Street', at: [-2296.2, -418.1] },
      { name: "Packard's Corner", at: [-2458.3, -475.5] },
      { name: 'Harvard Avenue', at: [-2757.9, -456.5] },
    ],
    end: 'road',
    dest: { out: 'B  Boston College', in: 'B  Government Ctr' },
    headway: 150,
    // the Comm Ave mall (elms, benches, lamps) still fills this median west of Kenmore: like every
    // line, it is only laid where its corridor is clear of buildings, trees and props (transit/index.js)
  },
];

// Livery and signage colours (original design: no transit-agency marks)
export const LIVERY = {
  green: [0.05, 0.36, 0.2],
  greenDeep: [0.025, 0.2, 0.11],
  lime: [0.52, 0.74, 0.22],
  white: [0.86, 0.87, 0.85],
  band: [0.035, 0.04, 0.045],
  roundel: '#1c7a45',
};
