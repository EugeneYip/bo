// Surface Green Line: fallback alignment data (pure data, import-safe in node tools).
//
// The track corridors come from layout once it publishes them:
//   ctx.world.streetInfo.tramways = [{ name, pts: [[x, z], ...], width, stops: [{ name, s, side }],
//                                      portals: [{ s, dir }] }]
// (see transit/corridors.js). Until then each line below follows an existing road centreline BY
// ROAD NAME (every road-graph edge called `road`, chained end to end), so when layout extends or
// re-routes the street the track follows it with no edit here. Anchors are world points [x, z]
// that are projected onto that centreline:
//   portal  where the line leaves the tunnel (the ramp climbs from here in the outbound direction)
//   stops   surface stops in outbound order; a stop that falls off the street is dropped
//   end     outbound end of the surface section ('road' = as far as the street goes); without a far
//           portal the line ends in a stub terminal (crossover + bumpers) at the last stop
// Coordinates are game metres: +x east, z = -north (world/mapdata.js).

export const TRAM_GAUGE = 1.435; // standard gauge (inner rail faces)
export const TRACK_CENTRES = 3.4; // centre-to-centre of the two running tracks
export const RAIL_TOP = 0.17; // rail head above the street (y 0) on the reservation
export const TUNNEL_RAIL = -5.4; // rail head in the tunnel below the street
export const CONTACT_H = 5.5; // contact wire above the rail head on the street
export const TUNNEL_CONTACT_H = 4.35; // ... in the tunnel

export const LINES = [
  {
    id: 'E',
    branch: 'E',
    road: 'Huntington Avenue',
    width: 8.2, // reservation curb to curb (covers the inner lanes of today's 16 m avenue)
    platformWidth: 1.75, // narrow side platforms until the avenue is widened (layout request)
    portal: { at: [-905, 288] },
    stops: [
      { name: 'Northeastern University', at: [-1048, 315] },
      { name: 'Museum of Fine Arts', at: [-1146, 334] },
    ],
    end: 'road',
    dest: { out: 'E  Heath Street', in: 'E  Park Street' },
    headway: 170, // s between trains (game-compressed; ~6 min in reality)
    keepLanesClear: true, // fallback only: keep traffic out of the inner lanes under the reservation
  },
  {
    id: 'B',
    branch: 'B',
    road: 'Commonwealth Avenue',
    width: 7.5,
    platformWidth: 2.4,
    portal: { at: [-1488, -69] }, // Blandford St portal, just west of Kenmore Square
    stops: [
      { name: 'BU East', at: [-1590, -65] },
      { name: 'BU Central', at: [-1690, -61] },
      { name: 'Amory Street', at: [-1850, -58] },
      { name: 'Babcock Street', at: [-1990, -55] },
      { name: "Packard's Corner", at: [-2120, -52] },
      { name: 'Harvard Avenue', at: [-2260, -50] },
    ],
    end: 'road',
    dest: { out: 'B  Boston College', in: 'B  Government Ctr' },
    headway: 150,
    // the Comm Ave mall (elms, benches, lamps) still fills this median west of Kenmore: the line
    // is only laid where its corridor is clear (layout / atmosphere / props request in the report)
    requireClear: true,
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
