// =============================================================================
//  BOSTON MAP DATA — the single source of truth for the city layout.
// =============================================================================
// Coordinate system: meters. +x = east, -z = north (three.js convention: the
// default camera looks down -z). For readability everything below is authored
// as [x, n] where n = metres NORTH, and converted with P() to {x, z: -n}.
//
// The layout is a compressed (~0.55 scale) but geographically faithful Boston:
// Back Bay grid in the west, the Common + Public Garden in the centre, Beacon
// Hill north of the Common, Downtown/Financial District to the east, the North
// End and North Station to the north-east, the Charles River curving along the
// north-west, Cambridge (MIT) and Charlestown across the river, Fenway/Kenmore
// in the far west, the Harbor and Seaport (across Fort Point Channel) to the east.
//
// Consumers:
//   world/roads.js       builds the road graph (splits polylines at crossings,
//                        snaps T-junctions, merges close nodes)
//   world/blocks.js      extracts city blocks/lots from the graph faces
//   world/buildings/*    fills lots according to district style
//   world/landmarks/*    one builder per landmark id
//   vehicles/traffic.js  drives on the road graph
//   ui/minimap.js        draws roads/parks/water/POIs
// =============================================================================

import { WEST_ROADS, HARVARD_ROADS } from './mapdataWest.js';

export const P = (x, n) => ({ x, z: -n });
const poly = (...pts) => pts.map(([x, n]) => P(x, n));
const line = (...pts) => pts.map(([x, n]) => P(x, n));

// west to Allston / Harvard, south to Longwood and Mission Hill (geodata extension_brief.json)
export const WORLD_BOUNDS = { minX: -3100, maxX: 1350, minZ: -1950, maxZ: 1000 }; // z = -n

// Road classes. width = full carriageway width (curb to curb), metres. sidewalk = per side.
// median = raised centre strip (Comm Ave mall / highway divider), parking = curbside parking lanes,
// verge = grass strip instead of a sidewalk (highways), curb = corner curb-return radius.
export const ROAD_TYPES = {
  highway: { width: 22, lanes: 4, speed: 24, sidewalk: 0, verge: 4, median: 2, markings: 'highway', curb: 9 }, // Storrow / Memorial Dr
  boulevard: { width: 34, lanes: 4, speed: 14, sidewalk: 5, median: 12, parking: true, markings: 'boulevard', curb: 6 }, // Comm Ave (tree mall)
  avenue: { width: 16, lanes: 4, speed: 14, sidewalk: 4.5, markings: 'avenue', curb: 6 },
  street: { width: 11, lanes: 2, speed: 11, sidewalk: 3.5, parking: true, markings: 'street', curb: 4.5 },
  lane: { width: 7, lanes: 1, speed: 7, sidewalk: 2.2, markings: 'none', surface: 'cobble', curb: 2 }, // Beacon Hill / North End
  bridge: { width: 18, lanes: 4, speed: 18, sidewalk: 3, markings: 'avenue', elevated: true, curb: 6 },
};

// --- Roads -------------------------------------------------------------------
// { name, type, pts: [{x,z}...], oneway?: true (traffic flows in point order),
//   bridge?: {deck: metres above street level}, width?/lanes?/sidewalk?: number | [left,right] overrides }
// Roads that cross are split into graph edges automatically by world/roads.js; endpoints
// within a few metres of another road are snapped onto it (T-junctions).
export const ROADS = [
  // ---------------- Back Bay (east–west) ----------------
  { name: 'Storrow Drive', type: 'highway', pts: line([-1824, 235], [-1789, 226], [-1720, 213], [-1200, 213], [-430, 213], [-340, 222], [-275, 255], [-238, 310], [-215, 362], [-198, 420], [-170, 470], [-130, 512], [-80, 540], [-60, 548]) },
  { name: 'Beacon Street', type: 'street', oneway: true, pts: line([243, 178], [200, 175], [115, 170], [-160, 170], [-400, 170], [-1200, 170]) },
  { name: 'Beacon Street', type: 'street', pts: line([-1200, 170], [-1450, 72]) },
  { name: 'Marlborough Street', type: 'street', oneway: true, pts: line([-1200, 120], [-400, 120]) },
  { name: 'Commonwealth Avenue', type: 'boulevard', pts: line([-1450, 70], [-1200, 62], [-400, 62]) },
  { name: 'Newbury Street', type: 'street', oneway: true, pts: line([-400, -40], [-1200, -40]) },
  { name: 'Newbury Street', type: 'street', pts: line([-1200, -40], [-1380, -50], [-1522, -55]) },
  { name: 'Boylston Street', type: 'avenue', oneway: true, pts: line([-1200, -140], [-400, -140], [-160, -140], [228, -140], [330, -140]) },
  { name: 'St James Avenue', type: 'street', pts: line([-700, -250], [-400, -250]) },
  { name: 'Huntington Avenue', type: 'avenue', pts: line([-700, -250], [-1200, -345]) },
  { name: 'Westland Avenue', type: 'street', pts: line([-1200, -345], [-1385, -332]) },
  { name: 'Columbus Avenue', type: 'avenue', pts: line([-1200, -420], [-700, -370], [-400, -338]) },
  { name: 'Stuart Street', type: 'avenue', pts: line([-400, -338], [-160, -330], [227, -325], [330, -330]) },
  { name: 'Tremont Street', type: 'avenue', pts: line([-750, -458], [-400, -442], [100, -425], [227, -325], [228, -140], [236, 138], [244, 182], [262, 250], [285, 305], [300, 335]), sidewalk: [7, 4.5] },

  // ---------------- Back Bay (north–south, alphabetical) ----------------
  { name: 'Arlington Street', type: 'avenue', pts: line([-400, -338], [-400, -250], [-400, -140], [-400, -40], [-400, 62], [-400, 120], [-400, 170]) },
  { name: 'Berkeley Street', type: 'street', pts: line([-500, -446], [-500, 170]) },
  { name: 'Clarendon Street', type: 'street', pts: line([-600, -450], [-600, 170]) },
  { name: 'Dartmouth Street', type: 'street', pts: line([-700, -454], [-700, 170]) },
  { name: 'Exeter Street', type: 'street', pts: line([-800, -269], [-800, 170]) },
  { name: 'Fairfield Street', type: 'street', pts: line([-900, -140], [-900, 170]) },
  { name: 'Gloucester Street', type: 'street', pts: line([-1000, -140], [-1000, 170]) },
  { name: 'Hereford Street', type: 'street', pts: line([-1100, -140], [-1100, 170]) },
  { name: 'Massachusetts Avenue', type: 'avenue', pts: line([-1200, -345], [-1200, 213]) }, // ends at Huntington Ave (the seam: further south the reference runs ~200 m east)
  { name: 'Harvard Bridge', type: 'bridge', pts: line([-1200, 213], [-1100, 612.7]), bridge: { deck: 7 } }, // lands on Memorial Dr at MIT's west side (real Mass Ave x Memorial Dr, geodata)

  // ---------------- Kenmore / Fenway ----------------
  { name: 'Brookline Avenue', type: 'avenue', pts: line([-1450, 72], [-1522, -55], [-1560, -175], [-1610, -332], [-1640, -480]) },
  { name: 'Lansdowne Street', type: 'street', pts: line([-1560, -175], [-1385, -175]) },
  { name: 'Ipswich Street', type: 'street', pts: line([-1380, -50], [-1385, -175], [-1385, -332]) },
  { name: 'Jersey Street', type: 'street', pts: line([-1610, -332], [-1385, -332]) },

  // ---------------- Common / Beacon Hill ----------------
  { name: 'Charles Street', type: 'street', pts: line([-160, -330], [-160, -140], [-160, 170], [-165, 300], [-215, 362]) },
  { name: 'Park Street', type: 'street', pts: line([115, 170], [236, 138]) },
  { name: 'Mount Vernon Street', type: 'lane', pts: line([-162, 230], [180, 230]) },
  { name: 'Pinckney Street', type: 'lane', pts: line([-164, 275], [180, 275]) },
  { name: 'Joy Street', type: 'lane', pts: line([20, 170], [20, 338]) },
  { name: 'Walnut Street', type: 'lane', pts: line([-60, 170], [-60, 230]) },
  { name: 'Bowdoin Street', type: 'lane', pts: line([180, 175], [180, 334]) },
  { name: 'Cambridge Street', type: 'avenue', pts: line([-215, 362], [-120, 345], [100, 336], [300, 335]) },
  { name: 'Longfellow Bridge', type: 'bridge', pts: line([-215, 362], [-330, 470], [-500, 630]), bridge: { deck: 9 } },

  // ---------------- West End / North Station / Government Center ----------------
  { name: 'Blossom Street', type: 'street', pts: line([-100, 345], [-100, 525]) },
  { name: 'Staniford Street', type: 'street', pts: line([100, 336], [100, 530]) },
  { name: 'Causeway Street', type: 'avenue', pts: line([-60, 548], [60, 530], [190, 512], [330, 505], [480, 498]) },
  { name: 'New Sudbury Street', type: 'street', pts: line([300, 335], [318, 440], [375, 470], [430, 465], [472, 411]) },
  { name: 'Court Street', type: 'street', pts: line([300, 335], [350, 232]) },
  // I-93: lands at Cambridge St x Bowdoin St and flies over Causeway St (no junction, like the real
  // viaduct) so each approach can climb ~180 m at ~6 %; the north end swings NW (8-10 deg per vertex,
  // so the landmark's 5 m deck segments follow it) over City Square onto Rutherford Ave. Level cable-stayed span between the towers; towers, stays and girders by
  // landmarks/zakim.js (northings must stay monotonic for it).
  { name: 'Leonard P. Zakim Bridge', type: 'bridge', pts: line([180, 335.6], [190, 512], [195, 600], [205, 700], [212, 800], [211.5, 814], [209.1, 827.8], [204.8, 841.1], [198.6, 853.7], [190.8, 865.3], [181.4, 875.7], [110, 930]), bridge: { deck: 9, mainSpan: [610, 780] }, width: 24, lanes: 6, sidewalk: [0, 0] },
  { name: 'North Washington Street', type: 'avenue', pts: line([472, 411], [480, 498], [497, 640]) }, // at grade to the bank; the bridge starts there
  { name: 'Charlestown Bridge', type: 'bridge', pts: line([497, 640], [503, 680], [490, 715], [300, 845]), bridge: { deck: 8 } }, // NW across the river to City Square (Water St x Main St), beside the Zakim landing (geodata)

  // ---------------- Downtown / Financial District ----------------
  { name: 'Washington Street', type: 'street', pts: line([330, -470], [330, -405], [330, -330], [330, -255], [330, -140], [334, -20], [342, 120], [350, 232]) },
  { name: 'Winter Street', type: 'street', pts: line([232, -20], [334, -20]) },
  { name: 'Summer Street', type: 'street', pts: line([334, -20], [430, -40], [520, -60], [620, -110], [718, -165]) },
  { name: 'Summer Street', type: 'avenue', pts: line([718, -165], [882, -200]) },
  { name: 'Summer Street Bridge', type: 'bridge', pts: line([882, -200], [948, -214]), bridge: { deck: 0 }, width: 16 },
  { name: 'Essex Street', type: 'street', pts: line([330, -140], [420, -144], [520, -150], [675, -158], [718, -165]) },
  { name: 'Milk Street', type: 'street', pts: line([342, 120], [430, 116], [520, 112], [620, 115], [700, 120], [785, 127], [835, 131]) },
  { name: 'State Street', type: 'avenue', pts: line([350, 232], [430, 232], [520, 232], [620, 239], [700, 245], [800, 249], [885, 250]) },
  { name: 'Congress Street', type: 'avenue', pts: line([520, -60], [520, 112], [520, 232], [468, 300], [458, 360], [472, 411]) },
  { name: 'Devonshire Street', type: 'street', pts: line([430, -40], [430, 232]) },
  { name: 'Federal Street', type: 'street', pts: line([620, -110], [620, 239]) },
  { name: 'Atlantic Avenue', type: 'avenue', pts: line([720, -470], [712, -355], [712, -300], [718, -165], [739, -100], [750, -60], [790, 40], [835, 131], [885, 250], [885, 380], [877, 415], [865, 470]) },
  { name: 'Surface Road', type: 'street', pts: line([672, -420], [670, -353], [668, -258], [675, -160], [705, -70], [745, 30], [785, 127], [800, 249], [805, 370], [790, 410]) },
  { name: 'North Street', type: 'street', pts: line([458, 360], [640, 360], [803, 360]) },
  { name: 'Cross Street', type: 'street', pts: line([877, 415], [790, 410], [740, 411], [640, 411], [614, 411], [549, 411], [484, 411], [472, 411]) },

  // ---------------- North End ----------------
  { name: 'Hanover Street', type: 'street', pts: line([549, 411], [605, 465], [735, 590], [806, 658]) },
  { name: 'Salem Street', type: 'lane', pts: line([484, 411], [574, 497.5], [700, 618], [759, 675]) },
  { name: 'North Street', type: 'lane', pts: line([614, 411], [636, 432.5], [770, 561], [858, 645]) },
  { name: 'Prince Street', type: 'lane', pts: line([565, 594], [617, 539], [648, 506.5], [740, 411]) },
  { name: 'Richmond Street', type: 'lane', pts: line([650, 570], [681, 538], [712, 505]) },
  { name: 'Fleet Street', type: 'lane', pts: line([682, 601], [713, 569], [744, 536]) },
  { name: 'Commercial Street', type: 'street', pts: line([865, 470], [875, 560], [860, 640], [790, 670], [720, 678], [640, 650], [560, 590], [480, 498]) },

  // ---------------- Chinatown / South End / Theatre District ----------------
  { name: 'Beach Street', type: 'street', pts: line([330, -255], [420, -255], [520, -255], [668, -258]) },
  { name: 'Harrison Avenue', type: 'street', pts: line([420, -470], [420, -405], [420, -335], [420, -255], [420, -144]) },
  { name: 'Kneeland Street', type: 'street', pts: line([330, -330], [420, -335], [520, -345], [670, -353], [712, -355]) },

  // ---------------- Seaport ----------------
  { name: 'Seaport Boulevard', type: 'avenue', pts: line([750, -60], [880, -62]) },
  { name: 'Seaport Boulevard Bridge', type: 'bridge', pts: line([880, -62], [948, -75]), bridge: { deck: 0 }, width: 16 },
  { name: 'Seaport Boulevard', type: 'avenue', pts: line([948, -75], [1000, -95], [1150, -132], [1340, -170]) },
  { name: 'Congress Street', type: 'street', pts: line([739, -100], [882, -128]) },
  { name: 'Congress Street Bridge', type: 'bridge', pts: line([882, -128], [948, -144]), bridge: { deck: 0 }, width: 12 },
  { name: 'Congress Street', type: 'street', pts: line([948, -144], [1000, -155], [1150, -192], [1340, -235]) },
  { name: 'Summer Street', type: 'avenue', pts: line([948, -214], [1000, -226], [1150, -262], [1340, -300]) },
  { name: 'Boston Wharf Road', type: 'street', pts: line([1000, -95], [1000, -480]) },
  { name: 'D Street', type: 'street', pts: line([1150, -132], [1150, -480]) },

  // ---------------- Cambridge (north bank) ----------------
  // west of MIT it follows the reference course: round Magazine Beach to the BU Bridge, then north along
  // the river to the River Street Bridge (the old straight run at n 612 sat 150 m off the real road)
  { name: 'Memorial Drive', type: 'highway', pts: line([-1800, 879], [-1845, 815], [-1876, 721], [-1887, 633], [-1878, 584], [-1865, 551], [-1778, 400], [-1726, 372], [-1662, 374], [-1614, 386], [-1543, 417], [-1408, 510], [-1300, 590], [-1200, 612], [-1100, 612.7], [-640, 616], [-500, 630]) },
  { name: 'Land Boulevard', type: 'avenue', pts: line([-500, 630], [-420, 680], [-350, 752], [-250, 822], [-120, 880], [110, 930]) },
  { name: 'Massachusetts Avenue', type: 'avenue', pts: line([-1100, 612.7], [-1072, 700], [-1072, 760], [-1110, 900], [-1250, 1100]) }, // past MIT's west side, then NW to Central Sq
  { name: 'Main Street', type: 'street', pts: line([-500, 630], [-600, 700], [-660, 760], [-700, 800], [-1110, 900]) },
  { name: 'Vassar Street', type: 'street', pts: line([-1500, 760], [-1200, 760], [-760, 760], [-660, 760]) },
  { name: 'Ames Street', type: 'street', pts: line([-760, 616], [-760, 760]) },

  // ---------------- Charlestown ----------------
  { name: 'Water Street', type: 'street', pts: line([300, 845], [518, 840], [640, 912], [850, 960]) }, // from City Square; the Zakim passes over its old west stub
  { name: 'Rutherford Avenue', type: 'avenue', pts: line([110, 930], [40, 1100]) }, // starts at the Zakim's north landing
  { name: 'Austin Street', type: 'street', pts: line([91.5, 975], [208, 960]) }, // Rutherford Ave to Main St
  { name: 'Main Street', type: 'street', pts: line([300, 845], [235, 900], [190, 1000], [170, 1100]) },
  { name: 'Monument Avenue', type: 'street', pts: line([190, 1000], [238, 1000]) },
  { name: 'Monument Square', type: 'street', pts: line([238, 948], [342, 948], [342, 1052], [238, 1052], [238, 948]) },
  { name: 'Chelsea Street', type: 'street', pts: line([342, 990], [520, 950], [640, 912]) },
  { name: 'Bunker Hill Street', type: 'street', pts: line([342, 1052], [500, 1100]) },
  // ---------------- Westward extension: Kenmore -> BU -> Allston (Comm Ave, Green Line B) ----------------
  // Kenmore to the B-branch portal (Blandford St): the boulevard's cross-section, but the portal trough runs
  // in its median, so the mall planting (elms, benches, lamps) ends at Kenmore: a plain grass median here (an
  // avenue with the boulevard's widths). West of the portal the surface Green Line runs in a curbed
  // reservation (the median) to the west edge, stops at junctions (tramways.json stop positions).
  { name: 'Commonwealth Avenue', type: 'avenue', pts: line([-1450, 70], [-1540, 64]), width: 34, sidewalk: 5, median: 12, parking: true },
  // an avenue, not a boulevard: the median is the track reservation, not a tree mall (no mall elms / benches)
  // the B dives into the subway at the Blandford St portal (east end) and runs on toward Boston College past the map edge
  { name: 'Commonwealth Avenue', type: 'avenue', pts: line([-1540, 64], [-1603, 70], [-1681, 82], [-1775, 99], [-1812, 111], [-1838, 126], [-1866, 146], [-1897, 168], [-2050, 270], [-2177, 351], [-2291, 416], [-2415, 477], [-2445, 478], [-2467, 475], [-2533, 444], [-2575, 435], [-2622, 440], [-2696, 466], [-2724, 460], [-2758, 456], [-2850, 428], [-2971, 388], [-3019, 400], [-3060, 428], [-3100, 452]), width: 34, sidewalk: 5, median: 8, parking: true, tram: { width: 8, ends: [{ at: [-1540, 64], kind: 'portal' }, { at: [-3100, 452], kind: 'hidden' }], stations: [{ name: 'Boston University East', at: [-1639.9, 74.8] }, { name: 'Boston University Central', at: [-1729, 90.2] }, { name: 'Amory Street', at: [-1982.8, 224.5] }, { name: 'Babcock Street', at: [-2296.2, 418.1] }, { name: "Packard's Corner", at: [-2458.3, 475.5] }, { name: 'Harvard Avenue', at: [-2757.9, 456.5] }] } },
  { name: 'Brighton Avenue', type: 'avenue', pts: line([-2445, 478], [-2500, 509], [-2860, 672], [-2953, 706]), width: 20, parking: true },
  { name: 'North Beacon Street', type: 'avenue', pts: line([-2953, 706], [-3099, 775]) },
  { name: 'Cambridge Street', type: 'avenue', pts: line([-3100, 686], [-3011, 703], [-2953, 706]) },
  { name: 'Cambridge Street', type: 'avenue', pts: line([-2953, 706], [-2707, 785], [-2600, 808], [-2428, 837], [-2257, 856], [-2150, 880], [-2094, 884], [-1978, 872], [-1930, 872]) },
  { name: 'Harvard Avenue', type: 'street', pts: line([-2738, 785], [-2744, 665], [-2748, 626], [-2750, 524], [-2745, 460], [-2739, 445], [-2710, 356]), width: 14 },
  { name: "Saint Mary's Street", type: 'street', pts: line([-1718, 87], [-1736, 38], [-1746, 5], [-1757, -40], [-1796, -169], [-1795, -241]) },
  { name: 'Mountfort Street', type: 'street', pts: line([-1757, -40], [-1627, -102], [-1615, -124]) },
  { name: 'Beacon Street', type: 'street', pts: line([-1543, -120], [-1615, -124], [-1716, -194], [-1750, -231], [-1795, -241]) },
  { name: 'Amory Street', type: 'street', pts: line([-1983, 225], [-1978, 115]) }, // into Brookline (off the reference)
  // the river: Storrow Dr becomes Soldiers Field Rd past the BU Bridge; the BU Bridge lands on Memorial Dr
  { name: 'Soldiers Field Road', type: 'highway', pts: line([-1824, 235], [-1906, 276], [-1946, 311], [-2060, 479], [-2080, 547], [-2078, 593], [-2062, 641], [-1966, 770], [-1946, 810], [-1930, 872]) },
  { name: 'Boston University Bridge', type: 'avenue', pts: line([-1866, 146], [-1846, 190], [-1824, 235]) }, // from Comm Ave over the rail cut to the river
  { name: 'Boston University Bridge', type: 'bridge', pts: line([-1824, 235], [-1802, 286], [-1786, 330], [-1778, 400]), bridge: { deck: 6 } },
  { name: 'River Street Bridge', type: 'bridge', pts: line([-1930, 872], [-1800, 879]), bridge: { deck: 4 } },
  { name: 'River Street', type: 'avenue', pts: line([-1800, 879], [-1700, 905], [-1600, 935]) }, // toward Central Sq (continued in phase 2)
  // ---------------- Westward extension, phase 2: Harvard, HBS / athletics, Cambridgeport ----------------
  // Hand-authored arterials from the geodata reference course (shared junction points); the bridges land on
  // Memorial Dr / Soldiers Field Rd T-junctions on dry land. Local streets: HARVARD_ROADS in mapdataWest.js.
  { name: 'Memorial Drive', type: 'highway', pts: line([-1800, 879], [-1792, 1037], [-1758, 1163], [-1770, 1239], [-1790, 1300], [-1835, 1376], [-1882, 1410], [-1933, 1432], [-2040, 1458], [-2064, 1472], [-2088, 1490], [-2116, 1531], [-2151, 1637], [-2198, 1725], [-2244, 1785], [-2290, 1822], [-2345, 1845], [-2410, 1850], [-2447, 1841], [-2517, 1803], [-2545, 1798]) }, // north along the Cambridge bank past the river houses to the Eliot Bridge landing
  { name: 'Gerrys Landing Road', type: 'avenue', pts: line([-2578, 1695], [-2581, 1715], [-2573, 1745], [-2545, 1798], [-2595, 1883], [-2640, 1925], [-2668, 1944]) },
  { name: 'Greenough Boulevard', type: 'avenue', pts: line([-2578, 1695], [-2606, 1607], [-2639, 1558], [-2676, 1532], [-2763, 1491], [-2862, 1430], [-2905, 1417], [-2938, 1419], [-2967, 1432], [-3039, 1476], [-3100, 1482]) }, // west along the north bank to Watertown
  { name: 'Soldiers Field Road', type: 'highway', pts: line([-1930, 872], [-1904, 1000], [-1892, 1052], [-1866, 1150], [-1866, 1200], [-1888, 1248], [-1917, 1276], [-1950, 1298], [-2084, 1355], [-2150, 1400], [-2198, 1448], [-2230, 1481], [-2247, 1512], [-2252, 1545], [-2249, 1640], [-2262, 1696], [-2298, 1733], [-2348, 1742], [-2384, 1714], [-2410, 1640], [-2418, 1573], [-2446, 1508], [-2501, 1442], [-2577, 1390], [-2678, 1353], [-2800, 1330], [-2935, 1327], [-3100, 1338]) }, // round the athletics bend inside the river loop, then west along the south bank
  { name: 'Western Avenue Bridge', type: 'bridge', pts: line([-1892, 1052], [-1792, 1037]), bridge: { deck: 4 } },
  { name: 'Western Avenue', type: 'avenue', pts: line([-1892, 1052], [-1950, 1065], [-2294, 1146], [-2497, 1181], [-2563, 1194], [-2612, 1224], [-2663, 1241], [-2925, 1262], [-3100, 1264]) }, // Barry's Corner and Lower Allston (an underpass of Soldiers Field Rd in reality; at grade here)
  { name: 'Western Avenue', type: 'avenue', pts: line([-1792, 1037], [-1523, 1075], [-1350, 1092], [-1265, 1113]) }, // to Central Sq
  { name: 'North Harvard Street', type: 'avenue', pts: line([-2428.2, 837], [-2440, 907], [-2534, 1083], [-2540, 1112], [-2531, 1142], [-2497, 1181], [-2275, 1299], [-2190, 1360], [-2150, 1400]) }, // Cambridge St to Barry's Corner and the Anderson Bridge
  { name: 'Anderson Memorial Bridge', type: 'bridge', pts: line([-2150, 1400], [-2064, 1472]), bridge: { deck: 4, arches: 3 }, width: 14 }, // red brick on three arches
  { name: 'Weeks Footbridge', type: 'lane', pts: line([-1890, 1296], [-1837, 1342]), bridge: { deck: 2.5 }, width: 5, sidewalk: 0, foot: true }, // pedestrians only: no lanes for traffic, landings in the riverside parks
  { name: 'JFK Street', type: 'avenue', pts: line([-2064, 1472], [-1983, 1550], [-1920, 1616], [-1893, 1650], [-1843, 1630]), width: 14 },
  { name: 'Brattle Square', type: 'street', oneway: true, pts: line([-1852, 1702], [-1893, 1650]), parking: false }, // the short branch past the kiosk island: one-way west, out of the square
  { name: 'Massachusetts Avenue', type: 'avenue', pts: line([-1250, 1100], [-1265, 1113], [-1403, 1229], [-1466, 1278], [-1599, 1360], [-1739, 1559], [-1843, 1630], [-1852, 1702], [-1856, 1780], [-1858, 1858], [-1860, 1914], [-1848, 1950]) }, // Central Sq to Putnam Sq, along the Yard to Harvard Sq and on north past Cambridge Common
  { name: 'River Street', type: 'avenue', pts: line([-1600, 935], [-1499, 1022], [-1346, 1052], [-1215, 1050]) }, // tees into Mass Ave short of Central Sq
  { name: 'Mount Auburn Street', type: 'avenue', pts: line([-1599, 1360], [-1629, 1379], [-1808, 1509], [-1873, 1561], [-1953, 1632], [-1991, 1647], [-2155, 1787], [-2300, 1862], [-2450, 1905], [-2560, 1930], [-2640, 1925]), width: 14 }, // past the river houses and JFK St to Gerrys Landing

  // ---------------- Westward extension: Huntington Ave (Green Line E), Northeastern, Fens, Longwood ----------------
  // Huntington turns down the old Mass Ave stub to Columbus Ave, then runs on the E-branch reservation (30 m
  // between curbs, no parking) to the Longwood stop; the reference line's east end (Opera Pl) lies ~150 m east
  // the E enters the subway at the Columbus Ave portal; its surface run ends past Longwood (cars change ends)
  { name: 'Huntington Avenue', type: 'avenue', pts: line([-1200, -345], [-1200, -420]) },
  { name: 'Huntington Avenue', type: 'avenue', pts: line([-1200, -420], [-1212, -540], [-1229, -588], [-1255, -659], [-1278, -705], [-1310, -742], [-1377, -778], [-1435, -804], [-1512, -834], [-1568, -849], [-1625, -858], [-1736, -866]), width: 30, sidewalk: 5, median: 8, parking: false, tram: { width: 8, ends: [{ at: [-1200, -420], kind: 'portal' }, { at: [-1736, -866], kind: 'terminus' }], stations: [{ name: 'Northeastern University', at: [-1229, -588] }, { name: 'Museum of Fine Arts', at: [-1435, -804] }, { name: 'Longwood Medical Area', at: [-1625, -858] }] } },
  { name: 'Huntington Avenue', type: 'avenue', pts: line([-1736, -866], [-1864, -851], [-1904, -854]) },
  { name: 'Park Drive', type: 'street', pts: line([-1733, -51], [-1733, -296], [-1727, -376], [-1712, -455], [-1690, -500], [-1654, -588], [-1614, -648], [-1588, -663], [-1537, -647], [-1500, -604], [-1431, -554], [-1406, -517], [-1398, -440], [-1385, -332]) },
  { name: 'Brookline Avenue', type: 'avenue', pts: line([-1640, -480], [-1690, -500], [-1739, -578], [-1781, -610], [-1900, -632], [-2016, -653]) },
  { name: 'Fenway', type: 'street', pts: line([-1278, -705], [-1325, -655], [-1374, -650], [-1450, -700], [-1483, -738], [-1527, -757], [-1581, -733], [-1615, -705], [-1641, -678], [-1666, -642], [-1687, -607], [-1714, -542]) },
  { name: 'Forsyth Street', type: 'street', pts: line([-1229, -588], [-1154, -754], [-1139, -813], [-1136, -858]) },
  { name: 'Ruggles Street', type: 'avenue', pts: line([-1435, -804], [-1336, -843], [-1278, -865], [-1198, -904], [-1143, -981]) },
  { name: 'Louis Prang Street', type: 'street', pts: line([-1435, -804], [-1527, -757]) },
  { name: 'Avenue Louis Pasteur', type: 'street', pts: line([-1641, -678], [-1696, -732], [-1757, -786]) },
  { name: 'Longwood Avenue', type: 'avenue', pts: line([-1625, -858], [-1665, -822], [-1739, -800], [-1851, -707], [-1896, -651], [-1996, -503]) },
  { name: 'Parker Street', type: 'street', pts: line([-1310, -742], [-1336, -843], [-1400, -926], [-1465, -995]) },
  { name: 'Tremont Street', type: 'avenue', pts: line([-750, -458], [-820, -545], [-930, -680], [-1060, -800], [-1136, -858], [-1198, -904], [-1250, -955], [-1300, -995]) },
  // right in / right out at Huntington: the median stays closed there (no left turns, no crosswalk over the E portal trough)
  { name: 'Gainsborough Street', type: 'street', pts: line([-1205, -475], [-1069, -462], [-904, -608], [-876, -614]), rightInOut: true },
  { name: 'Saint Botolph Street', type: 'street', pts: line([-900, -390], [-925, -470], [-963, -581], [-1033, -620], [-1110, -650], [-1190, -675]) },
  { name: 'Leon Street', type: 'street', pts: line([-1278, -705], [-1215, -760], [-1225, -890]) },
  { name: 'Greenleaf Street', type: 'street', pts: line([-1160, -740], [-1215, -760]) },
  // local streets (Allston, BU, Longwood, Mission Hill) imported from the reference: mapdataWest.js
  ...WEST_ROADS,
  ...HARVARD_ROADS,
];

// --- Districts -----------------------------------------------------------------
// Buildings inside a block take the style of the district containing the lot centre (first match).
// style ids are implemented in world/buildings/styles/*.js
export const DISTRICTS = [
  { id: 'beaconhill', name: 'Beacon Hill', style: 'federal_brick', floors: [3, 5], poly: poly([-200, 172], [115, 172], [244, 182], [262, 250], [290, 330], [-215, 350]) },
  { id: 'backbay', name: 'Back Bay', style: 'brownstone', floors: [4, 5], poly: poly([-1200, -140], [-400, -140], [-400, 225], [-1200, 225]) },
  { id: 'copley', name: 'Copley Square', style: 'highrise', floors: [8, 40], poly: poly([-1200, -470], [-400, -470], [-400, -140], [-1200, -140]) },
  // westward extension, ahead of Kenmore so BU takes the blocks west of the B-branch portal
  { id: 'bu_west', name: 'BU West Campus', style: 'midcentury_tower', floors: [8, 18], poly: poly([-2035, 290], [-2290, 435], [-2290, 520], [-2075, 520], [-1985, 370]) },
  { id: 'bu', name: 'Boston University', style: 'bu_brownstone', floors: [4, 6], poly: poly([-1545, 250], [-1830, 255], [-1950, 325], [-2035, 290], [-2000, 225], [-1880, 120], [-1770, 30], [-1760, -60], [-1545, -60]) },
  { id: 'kenmore', name: 'Kenmore', style: 'brick_commercial', floors: [4, 8], poly: poly([-1750, -60], [-1200, -60], [-1200, 225], [-1750, 225]) },
  { id: 'fenway', name: 'Fenway', style: 'brick_commercial', floors: [3, 7], poly: poly([-1750, -500], [-1200, -500], [-1200, -60], [-1750, -60]) },
  { id: 'westend', name: 'West End', style: 'midrise_modern', floors: [6, 20], poly: poly([-260, 340], [300, 335], [318, 440], [375, 470], [490, 470], [490, 560], [-200, 580]) },
  { id: 'downtown', name: 'Downtown Crossing', style: 'classic_commercial', floors: [6, 16], poly: poly([232, -330], [520, -330], [520, 240], [345, 240], [244, 182], [232, 40]) },
  { id: 'financial', name: 'Financial District', style: 'skyscraper', floors: [18, 50], poly: poly([520, -250], [890, -250], [890, 260], [520, 245]) },
  { id: 'govcenter', name: 'Government Center', style: 'civic', floors: [4, 12], poly: poly([244, 182], [520, 240], [520, 420], [430, 470], [300, 480]) },
  { id: 'northend', name: 'North End', style: 'tenement', floors: [4, 6], poly: poly([475, 405], [900, 405], [900, 720], [475, 720]) },
  { id: 'chinatown', name: 'Chinatown', style: 'tenement', floors: [4, 9], poly: poly([232, -500], [890, -500], [890, -250], [232, -250]) },
  { id: 'southend', name: 'South End', style: 'brownstone', floors: [3, 5], poly: poly([-1200, -520], [232, -520], [232, -330], [-1200, -330]) },
  { id: 'theatre', name: 'Theatre District', style: 'classic_commercial', floors: [5, 14], poly: poly([-400, -330], [232, -330], [232, -140], [-400, -140]) },
  { id: 'seaport', name: 'Seaport', style: 'glass_modern', floors: [6, 22], poly: poly([940, -560], [1350, -560], [1350, -40], [940, -40]) },
  // westward extension, phase 2 (ahead of the old map's Cambridge)
  // walled campuses: brick walls on the property line, open at the gates and where the campus ways meet the street
  { id: 'harvard_yard', name: 'Harvard Yard', style: 'georgian_hall', floors: [3, 4], poly: poly([-1739, 1559], [-1785.8, 1591], [-1819.2, 1613.7], [-1843, 1630], [-1852, 1702], [-1854.6, 1752], [-1856.3, 1793], [-1697, 1741], [-1647, 1678], [-1700, 1533]), wall: { h: 2.2, fence: true, gateW: 5, gates: [P(-1840.7, 1725), P(-1788, 1607.5), P(-1662.1, 1663.1), P(-1764.3, 1767.5)] } },
  { id: 'hbs', name: 'Harvard Business School', style: 'georgian_hall', floors: [3, 5], poly: poly([-1885, 1045], [-1950, 1060], [-2294, 1140], [-2505, 1178], [-2280, 1305], [-2190, 1365], [-2150, 1408], [-2090, 1365], [-1950, 1305], [-1905, 1265], [-1872, 1200], [-1870, 1100]), wall: { h: 1.4, streets: ['Western Avenue', 'North Harvard Street'] } },
  { id: 'harvard_sq', name: 'Harvard Square', style: 'harvard_sq_commercial', floors: [2, 5], poly: poly([-1995, 1650], [-1965, 1760], [-1905, 1800], [-1858, 1800], [-1851, 1705], [-1842, 1633], [-1739, 1561], [-1600, 1362], [-1630, 1381], [-1690, 1420], [-1808, 1509], [-1873, 1561], [-1927, 1609], [-2064, 1472], [-2165, 1560], [-2160, 1785], [-1991, 1645]) },
  { id: 'river_houses', name: 'Harvard river houses', style: 'georgian_hall', floors: [4, 6], poly: poly([-2064, 1472], [-1927, 1609], [-1873, 1561], [-1808, 1509], [-1690, 1420], [-1690, 1330], [-1790, 1300], [-1835, 1376], [-1882, 1410], [-1933, 1432], [-2040, 1458]) },
  { id: 'athletics', name: 'Harvard athletics', style: 'campus_brick', floors: [2, 3], poly: poly([-2500, 1185], [-2150, 1405], [-2200, 1460], [-2260, 1530], [-2260, 1750], [-2420, 1750], [-2440, 1500], [-2600, 1390], [-2700, 1355], [-2700, 1240], [-2600, 1222]) },
  { id: 'central_sq', name: 'Central Square', style: 'brick_commercial', floors: [3, 6], poly: poly([-1215, 1050], [-1250, 1100], [-1403, 1229], [-1466, 1278], [-1490, 1245], [-1420, 1190], [-1300, 1080], [-1240, 1020]) },
  { id: 'cambridgeport', name: 'Cambridgeport', style: 'triple_decker', floors: [2, 3], poly: poly([-1870, 560], [-1780, 400], [-1700, 420], [-1500, 600], [-1500, 772], [-1250, 850], [-1215, 1050], [-1250, 1100], [-1599, 1360], [-1690, 1420], [-1700, 1330], [-1790, 1300], [-1770, 1040], [-1800, 880], [-1850, 800]) },
  { id: 'midcambridge', name: 'Harvard north campus', style: 'campus_brick', floors: [4, 7], poly: poly([-1700, 1520], [-1450, 1380], [-1450, 1955], [-1700, 1955], [-1690, 1760]) },
  { id: 'westcam', name: 'West Cambridge', style: 'triple_decker', floors: [2, 3], poly: poly([-1965, 1700], [-1990, 1955], [-3100, 1955], [-3100, 1490], [-2600, 1600], [-2560, 1800], [-2155, 1787], [-1991, 1647]) },
  { id: 'allston_north', name: 'Lower Allston', style: 'triple_decker', floors: [2, 3], poly: poly([-3100, 905], [-2050, 905], [-1952, 900], [-1930, 1000], [-1916, 1052], [-2294, 1140], [-2500, 1178], [-2600, 1222], [-2700, 1240], [-2700, 1355], [-3100, 1345]) },
  { id: 'cambridge', name: 'Cambridge', style: 'campus', floors: [4, 12], poly: poly([-1750, 590], [-480, 600], [-250, 790], [-100, 850], [-100, 1150], [-1750, 1150]) },
  { id: 'charlestown', name: 'Charlestown', style: 'federal_brick', floors: [3, 4], poly: poly([-100, 820], [950, 820], [950, 1150], [-100, 1150]) },
  // ---------------- Westward extension ----------------
  { id: 'brightonave', name: "Brighton Ave / Packard's Corner", style: 'brighton_commercial', floors: [1, 4], poly: poly([-2464.6, 443.2], [-2517, 472.7], [-2876, 635.3], [-2968.9, 669.2], [-3116.1, 738.8], [-3081.9, 811.2], [-2937.1, 742.8], [-2844, 708.7], [-2483, 545.3], [-2425.4, 512.8]) },
  { id: 'harvardave', name: 'Harvard Avenue', style: 'brighton_commercial', floors: [1, 3], poly: poly([-2700, 783.1], [-2706.1, 662.6], [-2710, 624.4], [-2712, 524.7], [-2707.3, 465.3], [-2702.9, 457.1], [-2673.9, 367.8], [-2746.1, 344.2], [-2775.1, 432.9], [-2782.7, 454.7], [-2788, 523.3], [-2786, 627.6], [-2781.9, 667.4], [-2776, 786.9]) },
  { id: 'allston', name: 'Allston', style: 'triple_decker', floors: [2, 3], poly: poly([-3100, 905], [-2050, 905], [-2030, 640], [-2040, 480], [-1950, 320], [-1850, 232], [-1745, 205], [-1745, -120], [-3100, -120]) },
  { id: 'northeastern', name: 'Northeastern', style: 'campus_brick', floors: [4, 9], poly: poly([-1210, -425], [-1000, -520], [-800, -520], [-900, -660], [-1140, -870], [-1210, -905], [-1300, -870], [-1440, -815], [-1380, -770], [-1300, -735], [-1250, -640], [-1222, -530]) },
  { id: 'longwood', name: 'Longwood', style: 'midrise_modern', floors: [6, 14], poly: poly([-1440, -815], [-1600, -880], [-1920, -880], [-2060, -720], [-2060, -560], [-1700, -560], [-1610, -680], [-1520, -770]) },
  { id: 'missionhill', name: 'Mission Hill', style: 'triple_decker', floors: [3, 4], poly: poly([-1920, -875], [-1620, -870], [-1440, -815], [-1300, -860], [-1280, -1000], [-1920, -1000]) },
];

// --- Parks & plazas -----------------------------------------------------------
// kind: 'park' | 'garden' (grass) | 'plaza' (pavers) | 'parking' (surface lot).
// A city block mostly covered by a park becomes that park (no lots); smaller parks are
// patches inside blocks. paths: footpaths (polylines), width in metres.
export const PARKS = [
  {
    id: 'common', name: 'Boston Common', kind: 'park',
    poly: poly([-150, -127], [213, -127], [220, 128], [108, 160], [-150, 160]),
    paths: [
      // the two long diagonals meet the Frog Pond promenade instead of bridging the water
      { w: 4, pts: line([214, 126], [130, 60], [61.4, 17.9]) }, // Park St diagonal → Frog Pond
      { w: 4, pts: line([17.4, -31.9], [-20, -60], [-148, -125]) }, // Frog Pond → Boylston/Charles
      { w: 4, pts: line([105, 158], [80, 40], [87, 0], [78.2, -15.4]) }, // State House → Frog Pond (Dot waits here)
      { w: 4, pts: line([55.9, -43.1], [40, -125]) },
      { w: 4.5, pts: line([-148, 158], [-60, 100], [20, 40], [130, 60]) },
      { w: 3.5, pts: line([-150, 20], [-60, 30], [10, 10], [19.5, -16]) },
      { w: 4, pts: line([212, -40], [140, -50], [110, -60], [40, -60], [-20, -60]) },
      { w: 5, pts: line([216, 100], [214, 20], [212, -40], [210, -125]) }, // Tremont St Mall
      { w: 3, pts: line([110, -60], [130, -90], [150, -125]) },
      { w: 4, pts: line([17.4, -31.9], [55.9, -43.1], [78.2, -15.4], [61.4, 17.9], [22.9, 17.4], [17.4, -31.9]) }, // Frog Pond promenade
      { w: 3.5, pts: line([214, 20], [172, 2], [142, -28], [121, -49]) }, // Tremont → Flagstaff Hill
      { w: 3, pts: line([61.4, 17.9], [120, 32], [172, 40], [215, 52]) }, // Frog Pond → Tremont St Mall
      { w: 3, pts: line([78.2, -15.4], [128, -14], [172, 2]) }, // Frog Pond → Flagstaff Hill east path
      { w: 4, pts: line([-146, 151], [104, 151]) }, // Beacon Street Mall
      { w: 4, pts: line([-146, -119], [206, -119]) }, // Boylston Street Mall
      { w: 3, pts: line([-148, 70], [-80, 60], [-60, 100]) }, // Charles Street gate
    ],
  },
  {
    id: 'publicgarden', name: 'Public Garden', kind: 'garden',
    poly: poly([-387, -127], [-170, -127], [-170, 160], [-387, 160]),
    paths: [
      { w: 4, pts: line([-386, 60], [-340, 40], [-300, 20], [-277, 12], [-250, 5], [-205, -10], [-171, -30]) }, // central path + lagoon bridge
      { w: 3, pts: line([-386, -125], [-360, -100], [-300, -100], [-230, -95], [-190, -70], [-172, -126]) },
      { w: 3, pts: line([-386, 158], [-360, 110], [-320, 75], [-240, 80], [-195, 100], [-172, 158]) },
      { w: 3, pts: line([-280, 158], [-275, 95], [-262, 70]) },
      { w: 3, pts: line([-280, -126], [-282, -95]) },
      { w: 2.5, pts: line([-355, -10], [-345, -70], [-300, -95], [-230, -82], [-196, -20], [-208, 50], [-262, 72], [-330, 50], [-355, -10]) }, // lagoon loop
    ],
  },
  {
    id: 'esplanade', name: 'Charles River Esplanade', kind: 'park',
    poly: poly([-1720, 226], [-430, 226], [-345, 235], [-284, 266], [-250, 318], [-229, 360], [-250, 365], [-268, 325], [-300, 282], [-355, 256], [-440, 248], [-1720, 250]),
    paths: [
      { w: 4, pts: line([-1720, 244], [-440, 243], [-358, 251], [-304, 276], [-274, 320], [-256, 358]) }, // riverside path
    ],
    treeRows: [{ pts: line([-1700, 235.5], [-440, 235], [-380, 240], [-332, 252]), every: 11 }],
  },
  { id: 'copleysq', name: 'Copley Square', kind: 'plaza', poly: poly([-691, -241], [-609, -241], [-609, -153], [-691, -153]) },
  {
    id: 'greenway', name: 'Rose Kennedy Greenway', kind: 'park',
    poly: poly([682, -410], [680, -260], [686, -165], [715, -75], [755, 26], [796, 125], [811, 248], [816, 368], [866, 368], [873, 250], [826, 136], [780, 44], [740, -55], [706, -165], [700, -300], [708, -410]),
    paths: [{ w: 3.5, pts: line([694, -405], [692, -260], [697, -165], [727, -70], [767, 30], [810, 135], [840, 248], [842, 365]) }],
  },
  { id: 'cityhallplaza', name: 'City Hall Plaza', kind: 'plaza', poly: poly([318, 345], [445, 330], [452, 395], [432, 452], [378, 458], [326, 432]) },
  { id: 'faneuil', name: 'Faneuil Hall Marketplace', kind: 'plaza', poly: poly([480, 262], [790, 262], [792, 350], [474, 350]) },
  { id: 'reveremall', name: 'Paul Revere Mall', kind: 'plaza', poly: poly([700, 585], [728, 594], [735, 606], [705, 622], [692, 600]) },
  { id: 'christiansci', name: 'Christian Science Plaza', kind: 'plaza', poly: poly([-1010, -330], [-870, -305], [-850, -368], [-990, -392]) },
  { id: 'fenwaylot', name: 'Fenway Parking', kind: 'parking', poly: poly([-1516, -66], [-1393, -62], [-1395, -165], [-1550, -165]) },
  { id: 'bunkerhill', name: 'Bunker Hill Monument Park', kind: 'park', poly: poly([250, 960], [330, 960], [330, 1040], [250, 1040]), paths: [{ w: 3, pts: line([250, 1000], [330, 1000]) }, { w: 3, pts: line([290, 960], [290, 1040]) }] },
  { id: 'killian', name: 'Killian Court', kind: 'park', poly: poly([-1020, 628], [-880, 628], [-880, 705], [-1020, 705]), paths: [{ w: 4, pts: line([-950, 628], [-950, 700]) }] },
  // riverside lawn at the Zakim's north landing (the land wedge between the bank, Land Blvd and the
  // deck's NW swing onto Rutherford Ave), kept 12 m clear of the deck so park trees never reach it
  {
    id: 'reverepark', name: 'Paul Revere Park', kind: 'park', poly: poly([10, 814], [184, 807], [179, 836], [150, 867], [92, 910], [10, 905]),
    paths: [{ w: 3.5, pts: line([12, 818], [100, 815], [183, 811]) }, { w: 3, pts: line([100, 815], [124, 850], [140, 868]) }],
  },
  // ---------------- Westward extension ----------------
  { id: 'fens', name: 'Back Bay Fens', kind: 'park', poly: poly([-1387, -474], [-1404, -524.7], [-1422.1, -553], [-1490.8, -601.9], [-1534.1, -654.4], [-1571.3, -670.4], [-1599.7, -662], [-1615.2, -688.1], [-1612.1, -700.6], [-1584, -725.2], [-1549.2, -745.2], [-1531.9, -751.1], [-1510.9, -750.3], [-1490.8, -737.5], [-1464.6, -700.6], [-1444.3, -680.4], [-1412.9, -659.6], [-1378.4, -637.1], [-1325.9, -641.6], [-1318.4, -643.1], [-1288.4, -674.6], [-1274.9, -647.6], [-1234.4, -535.1], [-1223.9, -416.6], [-1216.4, -415.1], [-1216.4, -356.6], [-1373.9, -346.1]), paths: [{ w: 3, pts: line([-1221, -419.5], [-1244, -428.5], [-1266.6, -436], [-1272, -462], [-1277, -500], [-1285, -528], [-1294, -550], [-1306, -566], [-1324, -582]) }, { w: 2.5, pts: line([-1306, -566], [-1280, -577], [-1249.5, -583.5]) }] }, // out to the Huntington Ave walk (the lawn strip beside the avenue was treeless turf), with the promenade and an entrance at the Northeastern stop
  { id: 'riverway', name: 'Riverway', kind: 'park', poly: poly([-2002, -492.9], [-1995.7, -495.2], [-1981.1, -490.4], [-1964.8, -491.4], [-1863, -535.4], [-1847.5, -537.6], [-1834.1, -533.9], [-1785.9, -487.3], [-1742.4, -424.2], [-1734.8, -392.4], [-1736.7, -352.8], [-1786.1, -410.2], [-1783, -444.8], [-1821.8, -478.2], [-1834.2, -481.2], [-1865.4, -475.8], [-1898.3, -457.3], [-1903.9, -460], [-1914.4, -478.3], [-1972.9, -461.4], [-2004.1, -467.2], [-2019.5, -475.6]) },
  { id: 'riverway_west', name: 'Riverway', kind: 'park', poly: poly([-2102.8, -588], [-2071.7, -591.2], [-2048.9, -564], [-2030.6, -521.4], [-2006.7, -500.1], [-2024.5, -478.7], [-2044.5, -502.2], [-2059.5, -531.3], [-2105.7, -577.5]) },
  { id: 'ringer', name: 'Ringer Playground', kind: 'park', poly: poly([-2964.2, 558.1], [-2960.6, 561.1], [-2966.6, 571.2], [-2975.2, 607.2], [-3123.3, 567.9], [-3125.9, 553.9], [-3033.5, 453.1], [-3014, 475.7], [-3054.3, 512.2], [-3026.5, 542.6], [-2986.6, 505.7], [-2958.8, 537.5], [-2975.3, 550.1]) },
  { id: 'magazinebeach', name: 'Magazine Beach', kind: 'park', poly: poly([-1786.5, 384.2], [-1729.9, 354.4], [-1659.8, 356.1], [-1607.9, 369.1], [-1533.7, 401.6], [-1397.6, 495.3], [-1292.1, 573.8], [-1196.1, 594.4], [-1150, 575], [-1300, 538], [-1420, 474.9], [-1448, 458.1], [-1539.9, 393.3], [-1582, 367.5], [-1636.1, 354.5], [-1666.1, 351.4], [-1676, 343.5], [-1683.2, 342.1], [-1684.1, 339.4], [-1696.5, 338.4], [-1695.6, 341], [-1702.3, 343.4], [-1731, 337.5], [-1757.8, 316.1]) },
  { id: 'charlesbank_cambridgeport', name: 'Charles River Reservation', kind: 'park', poly: poly([-1814.7, 889.4], [-1861.2, 822.8], [-1893.5, 725], [-1905, 633.3], [-1895.4, 579.3], [-1880.8, 542.4], [-1793.6, 391], [-1871, 390.1], [-1907.3, 432.9], [-1938.9, 476.5], [-1940.9, 491.3], [-1950.4, 508.2], [-1955.6, 523.4], [-1955.1, 535], [-1949.5, 551.1], [-1943.1, 585.6], [-1943.5, 637], [-1919, 681.7], [-1894.7, 728.3], [-1889.1, 745.1], [-1851.9, 852.7], [-1851.4, 859.8], [-1855.8, 870], [-1847.7, 876]) },
  { id: 'fensgardens', name: 'Fenway Victory Gardens', kind: 'garden', poly: poly([-1635, -492], [-1604, -336], [-1390, -336], [-1402, -439], [-1410, -516], [-1434, -552], [-1503, -601], [-1540, -644], [-1588, -659], [-1612, -645], [-1651, -586], [-1683, -507]) }, // the whole block inside the Park Drive loop
  { id: 'beaconpark', name: 'Beacon Park Yard', kind: 'park', poly: poly([-2095, 655], [-2105, 770], [-2200, 765], [-2195, 624], [-2180, 620]) }, // the cleared yard behind the Cambridge St frontage, grassed over like the field beside it (a bare asphalt slab read as a dark hole from the air)
  { id: 'beaconpark_field', name: 'Beacon Park', kind: 'park', poly: poly([-2105, 770], [-2110, 845], [-2250, 832], [-2420, 805], [-2400, 700], [-2290, 640], [-2195, 624], [-2200, 765]) }, // the old rail yard gone back to field and scrub woods
  { id: 'nickerson', name: 'Nickerson Field', kind: 'park', poly: poly([-2120, 480], [-2150, 600], [-2280, 610], [-2330, 585], [-2240, 545], [-2180, 470]) },
  // ---------------- Westward extension, phase 2 ----------------
  { id: 'charlesbank_riverside', name: 'Charles River Reservation', kind: 'park', poly: poly([-1815.7, 905.8], [-1810.5, 1007.9], [-1813.5, 1007.2], [-1814.4, 989.8], [-1843, 886.9]), paths: [{ w: 3, pts: line([-1822.4, 907.7], [-1820.5, 941.7], [-1817.1, 963.7]) }] },
  { id: 'charlesbank_weeks', name: 'Charles River Reservation', kind: 'park', poly: poly([-1800.6, 1070.4], [-1774.9, 1164.4], [-1786.6, 1235.1], [-1805.4, 1292.7], [-1848, 1365.1], [-1890.4, 1395.2], [-1938, 1415.7], [-2041.9, 1441], [-2049, 1446], [-2057, 1450], [-2063.5, 1455.5], [-2068, 1455], [-2071.5, 1452], [-2075.5, 1449], [-2078.5, 1446], [-2080, 1444], [-2066.6, 1435.7], [-2025, 1429.6], [-1940.7, 1411.2], [-1905.4, 1396], [-1863.4, 1366.7], [-1851.9, 1354.9], [-1849.4, 1350.5], [-1848.1, 1346.6], [-1849, 1341.7], [-1845.9, 1334], [-1840.4, 1330.5], [-1835.3, 1330.1], [-1827.6, 1324.2], [-1818.5, 1308.6], [-1799.8, 1265.4], [-1790.6, 1237.6], [-1778.5, 1164.9], [-1804.2, 1068.7]), paths: [{ w: 3, pts: line([-1834.6, 1335.5], [-1840.8, 1344.3]) }, { w: 3, pts: line([-1840.8, 1344.3], [-1848.7, 1357.5], [-1855.9, 1365.4]) }, { w: 3.5, pts: line([-1840.8, 1344.3], [-1837, 1342]) }] },
  { id: 'charlesbank_houses', name: 'Charles River Reservation', kind: 'park', poly: poly([-2102, 1480.4], [-2131.6, 1524.3], [-2166.7, 1630.4], [-2212.4, 1716], [-2256.3, 1773.3], [-2298.7, 1807.4], [-2348.9, 1828.4], [-2409.3, 1833], [-2440.2, 1825.4], [-2509.7, 1787.6], [-2530.2, 1783.4], [-2508.5, 1784.5], [-2440.1, 1822], [-2408.2, 1829.8], [-2349.4, 1825.2], [-2302.3, 1805.5], [-2258, 1770.4], [-2213.6, 1711.8], [-2169, 1627.8], [-2138.5, 1535.4], [-2134, 1508], [-2116.5, 1480], [-2094.3, 1461]), paths: [{ w: 3, pts: line([-2108.2, 1477], [-2129.9, 1513.9]) }] },
  { id: 'soldiersfield_bank', name: 'Charles River Reservation', kind: 'park', poly: poly([-1908.6, 892.1], [-1881.7, 1020.9], [-1880.5, 1013], [-1906.3, 888.2]), paths: [] },
  { id: 'soldiersfield_weeks', name: 'Charles River Reservation', kind: 'park', poly: poly([-1868.4, 1074.7], [-1849.2, 1147.4], [-1849.4, 1203.7], [-1873.9, 1257.5], [-1906.3, 1289.2], [-1942.7, 1313.4], [-2076.6, 1370.3], [-2115.6, 1397.1], [-2110.8, 1397.7], [-2073.3, 1372.2], [-2009.2, 1344.9], [-1986.9, 1338.4], [-1975.8, 1338.5], [-1959.6, 1333.6], [-1946.1, 1333.4], [-1929.8, 1328.4], [-1909.3, 1314.3], [-1884.1, 1308.6], [-1877.5, 1301.2], [-1863.8, 1263.2], [-1851.9, 1219.2], [-1846.2, 1202.9], [-1846, 1197.2], [-1843, 1186.2], [-1842, 1165.2], [-1845.3, 1148.3], [-1846, 1121.5], [-1852, 1102.6], [-1850.3, 1095.9], [-1863.5, 1067.6]), paths: [{ w: 3, pts: line([-1863.1, 1078.5], [-1850.5, 1124.9]) }, { w: 3, pts: line([-1862.5, 1242.4], [-1871.7, 1263.6], [-1899.5, 1291]) }, { w: 3, pts: line([-1899.5, 1291], [-1916.5, 1304.3], [-1940.4, 1319.6], [-1980.2, 1333.9]) }, { w: 3.5, pts: line([-1899.5, 1291], [-1890, 1296]) }] },
  { id: 'soldiersfield_loop', name: 'Charles River Reservation', kind: 'park', poly: poly([-2159.2, 1433.2], [-2216.5, 1491.3], [-2230.9, 1517.5], [-2235, 1545.3], [-2232, 1641.1], [-2247, 1703.9], [-2290, 1748], [-2351.7, 1758.6], [-2398.5, 1722.8], [-2426.5, 1644], [-2434.4, 1577.5], [-2460.4, 1517.1], [-2512.4, 1454.6], [-2584.6, 1405.2], [-2682.4, 1369.4], [-2801.7, 1346.9], [-2934.5, 1344], [-3098.9, 1355], [-3100, 1417.1], [-3085.3, 1424.1], [-3069.3, 1425.4], [-3057.5, 1424.7], [-3033.3, 1417.6], [-3011.3, 1404.7], [-2983.8, 1380.7], [-2980.1, 1387.7], [-2965.1, 1375], [-2966.7, 1372.5], [-2968.3, 1373.9], [-2969.7, 1369.7], [-2943.6, 1357.5], [-2912.4, 1352], [-2872.8, 1354.1], [-2837, 1366.6], [-2791.9, 1397.6], [-2762.4, 1422.6], [-2714.9, 1452], [-2692.3, 1457.9], [-2691.6, 1460.8], [-2659.5, 1465.7], [-2646.4, 1470.9], [-2612, 1474.8], [-2570.6, 1487.3], [-2547.1, 1498], [-2497.5, 1528.6], [-2479.3, 1537.2], [-2465.7, 1547.5], [-2456.1, 1561.8], [-2448.3, 1582.8], [-2447.6, 1622.2], [-2452.5, 1658.4], [-2465.3, 1693.7], [-2476, 1713.7], [-2479.9, 1733], [-2475.8, 1757.7], [-2465.8, 1772.7], [-2447, 1785.2], [-2405.4, 1796.8], [-2384.7, 1797.7], [-2349.1, 1792.6], [-2315.6, 1779.9], [-2293.8, 1764.9], [-2263.8, 1729.7], [-2257.6, 1720.1], [-2245.4, 1707.2], [-2242.4, 1700.1], [-2238.6, 1683.8], [-2233.3, 1673.5], [-2227.3, 1651.8], [-2225.6, 1634], [-2229.6, 1580.9], [-2211.7, 1523.5], [-2204.4, 1525], [-2206.4, 1533.8], [-2203.8, 1534.2], [-2195.2, 1502.4], [-2205, 1500.4], [-2199.7, 1478.7], [-2155.2, 1433.4]), paths: [{ w: 3, pts: line([-2207.6, 1488.7], [-2218.6, 1506.8], [-2224, 1520.2], [-2229.7, 1564.7]) }, { w: 3, pts: line([-2286.9, 1750.6], [-2302.5, 1756.3], [-2343.6, 1764.2], [-2349, 1764], [-2364.7, 1754.8], [-2395.7, 1731], [-2407.1, 1714.7], [-2431.5, 1648.7], [-2434.1, 1637.5], [-2441.5, 1579.3], [-2464.8, 1523], [-2516.3, 1460.9], [-2581.8, 1415.2], [-2607.2, 1404.2], [-2691.8, 1374.3], [-2805.7, 1352.9], [-2850.2, 1352.5], [-2894.3, 1348.9]) }, { w: 3, pts: line([-2916.5, 1348.5], [-3099, 1362]) }] },
  { id: 'greenough', name: 'Charles River Reservation', kind: 'park', poly: poly([-2572.2, 1663.8], [-2592.5, 1600.6], [-2628, 1547.8], [-2668.9, 1518.8], [-2755.8, 1477.8], [-2855.1, 1416.7], [-2902.9, 1402.2], [-2941.5, 1404.4], [-2974.4, 1418.9], [-3044.3, 1462], [-3101.5, 1467.1], [-3100.3, 1465.5], [-3044.4, 1460], [-2975.4, 1417.8], [-2946.6, 1404.8], [-2933.2, 1401.6], [-2929.7, 1398.6], [-2905.3, 1392.5], [-2902.5, 1394.8], [-2893.4, 1394.4], [-2851.5, 1417.1], [-2753.7, 1477.1], [-2675.4, 1514], [-2670.6, 1515.6], [-2648.3, 1515.8], [-2599.4, 1531], [-2588.4, 1538.3], [-2559.9, 1550.4], [-2535.5, 1565.7], [-2519.5, 1582.6], [-2513.9, 1590.3], [-2504.3, 1613.6], [-2502.5, 1634.9]), paths: [{ w: 3, pts: line([-2565.5, 1665.7], [-2576.1, 1629.5], [-2587.8, 1599.5], [-2608.1, 1565.8], [-2626.3, 1541.5], [-2644.1, 1528.2], [-2659.8, 1520.5]) }] },
  { id: 'harvardsq', name: 'Harvard Square', kind: 'plaza', poly: poly([-1843, 1630], [-1893, 1650], [-1852, 1702]) }, // the kiosk island (site: hsqkiosk)
  { id: 'harvardyard', name: 'Harvard Yard', kind: 'park', poly: poly([-1809, 1662], [-1796, 1653], [-1770, 1650], [-1722, 1638], [-1696, 1641], [-1690, 1656], [-1712, 1668], [-1742, 1670], [-1746, 1700], [-1745, 1742], [-1770, 1752], [-1809, 1752]), paths: [{ w: 3.5, pts: line([-1840.7, 1725], [-1790, 1718], [-1772, 1712]) }, { w: 3.5, pts: line([-1788, 1607.5], [-1793, 1630], [-1790, 1652], [-1780, 1680], [-1772, 1712]) }, { w: 3, pts: line([-1772, 1712], [-1760, 1685], [-1752, 1655]) }, { w: 3.5, pts: line([-1752, 1655], [-1747, 1645]) }, { w: 3, pts: line([-1772, 1712], [-1764.3, 1767.5]) }, { w: 3.5, pts: line([-1752, 1655], [-1722, 1652], [-1662.1, 1663.1]) }] }, // Old Yard + Tercentenary Theatre
  { id: 'cambridgecommon', name: 'Cambridge Common', kind: 'park', poly: poly([-1856.3, 1793], [-1854.6, 1752], [-1920.7, 1822.8], [-1963.1, 1871.8], [-1981.4, 1922.8], [-1946, 1926.5], [-1859.9, 1914.4]), paths: [{ w: 4, pts: line([-1866, 1790], [-1900, 1840], [-1948, 1915]) }, { w: 3.5, pts: line([-1866, 1905], [-1900, 1840]) }, { w: 3.5, pts: line([-1900, 1840], [-1935, 1840]) }, { w: 3, pts: line([-1925, 1880], [-1968, 1890]) }] },
  { id: 'jfkpark', name: 'John F. Kennedy Memorial Park', kind: 'park', poly: poly([-2066, 1500], [-2008, 1552], [-2036, 1590], [-2072, 1612], [-2112, 1592], [-2134, 1552], [-2112, 1512], [-2088, 1503]), paths: [{ w: 3, pts: line([-2058, 1508], [-2048, 1550], [-2028, 1580]) }, { w: 3, pts: line([-2048, 1550], [-2012, 1554]) }, { w: 3, pts: line([-2048, 1550], [-2090, 1570], [-2106, 1590]) }] },
  { id: 'soldiersfield', name: 'Soldiers Field (athletic fields)', kind: 'park', poly: poly([-2390, 1520], [-2386, 1640], [-2366, 1700], [-2335, 1718], [-2296, 1714], [-2273, 1690], [-2271, 1545], [-2281, 1490], [-2330, 1470], [-2380, 1480]), paths: [{ w: 3, pts: line([-2330, 1470], [-2330, 1600], [-2318, 1716]) }] },
  { id: 'ohirifield', name: 'Ohiri Field', kind: 'park', poly: poly([-2440, 1330], [-2368, 1300], [-2364, 1400], [-2382, 1462], [-2440, 1452]) },
  { id: 'bakerlawn', name: 'Baker Lawn (HBS)', kind: 'park', poly: poly([-2141, 1257], [-2107, 1241], [-2072, 1236], [-2040, 1213], [-2041, 1172], [-2044, 1140], [-2066, 1133], [-2099, 1147], [-2131, 1158], [-2128, 1192]), paths: [{ w: 3.5, pts: line([-2124.5, 1250.5], [-2100, 1200], [-2082, 1142]) }, { w: 2.5, pts: line([-2127, 1190], [-2100, 1200], [-2042, 1192]) }] },
  { id: 'westernavegreen', name: 'Western Avenue Green', kind: 'park', poly: poly([-2021, 1036], [-2000, 1031], [-1960, 1026], [-1923, 1016], [-1926, 985], [-1931, 955], [-1937, 922], [-1942, 913], [-1985, 911], [-2010, 915], [-2021, 920]), paths: [{ w: 3, pts: line([-2018, 1033], [-1972, 968], [-1945, 916]) }, { w: 2.5, pts: line([-2020, 975], [-1927, 975]) }] },
  { id: 'packardsgreen', name: "Packard's Corner green", kind: 'park', poly: poly([-2449.3, 458.4], [-2427.5, 456.2], [-2429.6, 438.6], [-2444.8, 436]), paths: [{ w: 2.5, pts: line([-2447.8, 456.5], [-2439, 446], [-2440, 437.2]) }] },
  { id: 'smithplayground', name: 'Smith Playground', kind: 'park', poly: poly([-2551, 1198.2], [-2432.5, 1346.8], [-2457.7, 1367.8], [-2501.7, 1419.8], [-2534.3, 1395.4], [-2524.9, 1386.9], [-2615, 1230.9], [-2561.3, 1201]) },
  { id: 'robertsplayground', name: 'James H. Roberts Playground', kind: 'park', poly: poly([-2348.4, 895.3], [-2328.5, 897], [-2344.5, 937.3], [-2372.4, 932.2], [-2362.7, 893.7]) },
  { id: 'mellonepark', name: 'Raymond V. Mellone Park', kind: 'park', poly: poly([-2433, 989.7], [-2421.1, 994.6], [-2416.4, 984.7], [-2409.4, 987.5], [-2418.3, 1005.7], [-2413.4, 1007.7], [-2411.3, 1002.4], [-2394.9, 1007.7], [-2406, 1035.5], [-2447.1, 1015.9]) },
];

// --- Water -------------------------------------------------------------------
// Water surface is at y = -1.2 (rendered by world/water.js); the ground is cut away under
// these polygons and edged with granite embankments. Shared edges use identical vertices.
export const WATER = [
  {
    id: 'charles',
    name: 'Charles River',
    poly: poly(
      [-1750, 250], [-440, 248], [-355, 256], [-300, 282], [-268, 325], [-250, 365], [-234, 420], [-210, 468], [-175, 510],
      [-125, 548], [-60, 575], [40, 592], [150, 600], [300, 604], [430, 632], [560, 680], [680, 712], [780, 722], [900, 712],
      [900, 830], [760, 830], [760, 892], [640, 892], [640, 826], [420, 806], [260, 802], [120, 808], [0, 812], [-140, 800],
      [-260, 770], [-360, 700], [-430, 640], [-500, 592], [-640, 580], [-1000, 578],
      // west of the Harvard Bridge the river narrows onto the reference course (BU Bridge, the bend round
      // Magazine Beach, north past Allston to Harvard and Watertown), kept clear of the riverside roads
      [-1150, 575], [-1300, 538], [-1420, 474.9], [-1448, 458.1], [-1539.9, 393.3], [-1582, 367.5], [-1636.1, 354.5], [-1666.1, 351.4], [-1676, 343.5], [-1683.2, 342.1], [-1684.1, 339.4], [-1696.5, 338.4], [-1695.6, 341], [-1702.3, 343.4], [-1731, 337.5], [-1757.8, 316.1], [-1781.8, 315.6], [-1794.7, 318.3], [-1802.5, 323.9], [-1871, 390.1], [-1907.3, 432.9], [-1938.9, 476.5], [-1940.9, 491.3], [-1950.4, 508.2], [-1955.6, 523.4], [-1955.1, 535], [-1949.5, 551.1], [-1943.1, 585.6], [-1943.5, 637], [-1919, 681.7], [-1894.7, 728.3], [-1889.1, 745.1], [-1851.9, 852.7], [-1851.4, 859.8], [-1855.8, 870], [-1847.7, 876], [-1843, 886.9], [-1814.4, 989.8], [-1813.5, 1007.2], [-1814.5, 1011.5], [-1821.1, 1019.4], [-1825.3, 1030.2], [-1826, 1038], [-1824.1, 1048.3], [-1821.5, 1053.9], [-1816.7, 1060.4], [-1811.8, 1064.6], [-1804.2, 1068.7], [-1778.5, 1164.9], [-1790.6, 1237.6], [-1799.8, 1265.4], [-1818.5, 1308.6], [-1827.6, 1324.2], [-1831.1, 1327.5], [-1835.3, 1330.1], [-1840.4, 1330.5], [-1845.9, 1334], [-1849, 1341.7], [-1848.1, 1346.6], [-1849.4, 1350.5], [-1851.9, 1354.9], [-1863.4, 1366.7], [-1905.4, 1396], [-1940.7, 1411.2], [-2025, 1429.6], [-2066.6, 1435.7], [-2080, 1444], [-2094.3, 1461], [-2116.5, 1480], [-2134, 1508], [-2137, 1530.1], [-2138.5, 1535.4], [-2169, 1627.8], [-2213.6, 1711.8], [-2258, 1770.4], [-2302.3, 1805.5], [-2349.4, 1825.2], [-2408.2, 1829.8], [-2440.1, 1822], [-2508.5, 1784.5], [-2522.8, 1760.8], [-2530.9, 1739.2], [-2525.8, 1726.1], [-2523.2, 1725], [-2499.3, 1640], [-2502.5, 1634.9], [-2504.3, 1613.6], [-2513.9, 1590.3], [-2519.5, 1582.6], [-2535.5, 1565.7], [-2559.9, 1550.4], [-2588.4, 1538.3], [-2599.4, 1531], [-2648.3, 1515.8], [-2670.6, 1515.6], [-2675.4, 1514], [-2753.7, 1477.1], [-2851.5, 1417.1], [-2862.4, 1412], [-2893.4, 1394.4], [-2902.5, 1394.8], [-2905.3, 1392.5], [-2929.7, 1398.6], [-2933.2, 1401.6], [-2941.4, 1402.8], [-2946.6, 1404.8], [-2975.4, 1417.8], [-3044.4, 1460], [-3100, 1465.4], [-3100.3, 1465.5], [-3104.7, 1465.9], [-3111.3, 1466.4], [-3120, 1467.2], [-3130.9, 1468.1], [-3144.1, 1469.2], [-3159.4, 1470.5], [-3176.7, 1471.9], [-3194, 1473.6], [-3211.5, 1475.5], [-3229.2, 1477.6], [-3247, 1480], [-3265, 1482.6], [-3283.1, 1485.5], [-3301.4, 1488.5], [-3320.3, 1491.9], [-3339.7, 1494.9], [-3359, 1497.5], [-3378.4, 1499.5], [-3397.8, 1501], [-3417.2, 1502.1], [-3436.6, 1502.7], [-3456, 1502.8], [-3475.4, 1502.4], [-3494.9, 1501.4], [-3514.4, 1500], [-3533.8, 1498.1], [-3553.3, 1495.6], [-3572.8, 1492.6], [-3592.2, 1489.1], [-3611.7, 1485.1], [-3630.6, 1480.7], [-3648.9, 1476.7], [-3667.2, 1473.1], [-3685.5, 1469.9], [-3703.7, 1467], [-3722, 1464.4], [-3740.3, 1462.1], [-3758.5, 1460.2], [-3776.6, 1458.6], [-3794.4, 1457.6], [-3812.2, 1457.2], [-3829.8, 1457.2], [-3847.4, 1457.8], [-3864.8, 1459], [-3882.2, 1460.6], [-3899.5, 1462.8], [-3917.1, 1465.6], [-3933, 1468.1], [-3946.5, 1470.3], [-3957.9, 1472.1], [-3966.9, 1473.5], [-3973.7, 1474.6], [-3978.2, 1475.3], [-3980.5, 1475.7], [-3989.5, 1416.3], [-3987.2, 1416], [-3982.7, 1415.4], [-3975.9, 1414.4], [-3966.8, 1413], [-3955.5, 1411.4], [-3941.9, 1409.4], [-3926, 1407.1], [-3907.4, 1404.4], [-3888.3, 1402.3], [-3869.1, 1400.7], [-3849.8, 1399.7], [-3830.5, 1399.3], [-3811.1, 1399.5], [-3791.7, 1400.2], [-3772.1, 1401.6], [-3752.7, 1403.5], [-3733.5, 1405.8], [-3714.2, 1408.4], [-3695, 1411.4], [-3675.8, 1414.7], [-3656.6, 1418.4], [-3637.4, 1422.5], [-3618.2, 1426.8], [-3599.5, 1431.4], [-3581.5, 1435.4], [-3563.5, 1438.9], [-3545.4, 1441.9], [-3527.4, 1444.4], [-3509.4, 1446.5], [-3491.3, 1448.1], [-3473.3, 1449.1], [-3455.2, 1449.7], [-3437.2, 1449.9], [-3419.1, 1449.6], [-3401, 1448.8], [-3382.8, 1447.6], [-3364.7, 1446], [-3346.6, 1443.9], [-3328.4, 1441.3], [-3309.8, 1438.2], [-3291, 1435.3], [-3272.2, 1432.6], [-3253.6, 1430.1], [-3235.2, 1427.9], [-3216.9, 1425.9], [-3198.8, 1424.2], [-3180.8, 1422.7], [-3163.1, 1421.5], [-3147.8, 1420.4], [-3134.7, 1419.5], [-3123.7, 1418.7], [-3115, 1418.1], [-3108.4, 1417.6], [-3104, 1417.3], [-3100, 1417.1], [-3085.3, 1424.1], [-3069.3, 1425.4], [-3057.5, 1424.7], [-3033.3, 1417.6], [-3011.3, 1404.7], [-2983.8, 1380.7], [-2980.1, 1387.7], [-2965.1, 1375], [-2966.7, 1372.5], [-2968.3, 1373.9], [-2969.7, 1369.7], [-2943.6, 1357.5], [-2912.4, 1352], [-2872.8, 1354.1], [-2837, 1366.6], [-2791.9, 1397.6], [-2762.4, 1422.6], [-2714.9, 1452], [-2692.3, 1457.9], [-2691.6, 1460.8], [-2659.5, 1465.7], [-2646.4, 1470.9], [-2612, 1474.8], [-2570.6, 1487.3], [-2547.1, 1498], [-2497.5, 1528.6], [-2479.3, 1537.2], [-2465.7, 1547.5], [-2456.1, 1561.8], [-2448.3, 1582.8], [-2447.6, 1622.2], [-2452.5, 1658.4], [-2465.3, 1693.7], [-2476, 1713.7], [-2479.9, 1733], [-2475.8, 1757.7], [-2465.8, 1772.7], [-2447, 1785.2], [-2405.4, 1796.8], [-2384.7, 1797.7], [-2349.1, 1792.6], [-2315.6, 1779.9], [-2293.8, 1764.9], [-2263.8, 1729.7], [-2257.6, 1720.1], [-2245.4, 1707.2], [-2242.4, 1700.1], [-2238.6, 1683.8], [-2233.3, 1673.5], [-2227.3, 1651.8], [-2225.6, 1634], [-2229.6, 1580.9], [-2211.7, 1523.5], [-2204.4, 1525], [-2206.4, 1533.8], [-2203.8, 1534.2], [-2195.2, 1502.4], [-2205, 1500.4], [-2199.7, 1478.7], [-2196.2, 1474.9], [-2155.2, 1433.4], [-2151.6, 1432], [-2141, 1430.7], [-2131, 1425.7], [-2127.2, 1422.5], [-2116.5, 1409.7], [-2110.8, 1397.7], [-2073.3, 1372.2], [-2009.2, 1344.9], [-1986.9, 1338.4], [-1975.8, 1338.5], [-1959.6, 1333.6], [-1946.1, 1333.4], [-1929.8, 1328.4], [-1909.3, 1314.3], [-1884.1, 1308.6], [-1877.5, 1301.2], [-1863.8, 1263.2], [-1851.9, 1219.2], [-1846.2, 1202.9], [-1846, 1197.2], [-1843, 1186.2], [-1842, 1165.2], [-1845.3, 1148.3], [-1846, 1121.5], [-1852, 1102.6], [-1850.3, 1095.9], [-1863.5, 1067.6], [-1861.5, 1051.9], [-1857.3, 1049.8], [-1859, 1039.8], [-1861.9, 1040], [-1880.5, 1013], [-1906.3, 888.2], [-1908, 883.9], [-1906.6, 879], [-1906.9, 866.7], [-1911.3, 864.3], [-1912.4, 860.2], [-1924.8, 812], [-1937.9, 781.6], [-1941, 775.3], [-1959.8, 744.9], [-2013.1, 673.2], [-2039.3, 638.1], [-2056.7, 593.5], [-2059.8, 550.1], [-2054.8, 532.2], [-2044.2, 496], [-2032.4, 474], [-2001, 427.7], [-1939.2, 336.7], [-1920.7, 315.4], [-1889.6, 290.2], [-1847.1, 268.9], [-1833.3, 262], [-1830.7, 262.6], [-1808.9, 254.9], [-1808, 251.5], [-1801, 249.7], [-1800.7, 249.6], [-1785.6, 245.8], [-1755.9, 250.9],
    ),
  },
  {
    id: 'harbor',
    name: 'Boston Harbor',
    poly: poly([900, 712], [905, 620], [900, 520], [908, 400], [905, 260], [895, 120], [890, -40], [940, -40], [1000, -45], [1200, -50], [1500, -50], [2350, -50], [2350, 2050], [950, 2050], [950, 1200], [950, 830], [900, 830]),
  },
  { id: 'lagoon', name: 'Public Garden Lagoon', poly: poly([-340, -60], [-300, -85], [-235, -70], [-205, -20], [-215, 40], [-260, 60], [-320, 40], [-350, -10]) },
  { id: 'frogpond', name: 'Frog Pond', poly: poly([20, -30], [55, -40], [75, -15], [60, 15], [25, 15]) },
  { id: 'fortpoint', name: 'Fort Point Channel', poly: poly([890, -40], [890, -560], [940, -560], [940, -40]) },
  // Fens and Muddy River (reference hydrography)
  { id: 'fens', name: 'Back Bay Fens', poly: poly([-1359.3, -466.3], [-1366.2, -461.4], [-1367, -459.1], [-1365.6, -456.5], [-1366.5, -456.1], [-1371.7, -459.4], [-1375, -463.4], [-1376.3, -470.3], [-1374.1, -471.9], [-1373.6, -475.9], [-1375.9, -484.8], [-1379.9, -492.6], [-1378.7, -496.7], [-1372.3, -494.8], [-1367.2, -491.6], [-1362.9, -491.1], [-1360.7, -487.8], [-1357.5, -487.7], [-1353.9, -484.6], [-1349.3, -475.8], [-1347.1, -474.2], [-1344.7, -474.3], [-1339.2, -476.4], [-1329.5, -483.9], [-1324.7, -495.4], [-1322.4, -505.1], [-1325.2, -521.7], [-1329, -530.8], [-1332.8, -533.5], [-1341.5, -533.1], [-1344.4, -537.2], [-1343.8, -557.1], [-1351.5, -571.8], [-1359.7, -581.8], [-1358.2, -594.5], [-1359.2, -598.4], [-1355.6, -601.2], [-1345.1, -595.5], [-1338.7, -588.5], [-1336, -583], [-1332.3, -580.8], [-1317.9, -562.8], [-1315.2, -561.5], [-1313.6, -563.9], [-1311.8, -563.4], [-1300.5, -551.4], [-1299.3, -547.3], [-1306.8, -549.5], [-1308.9, -536.1], [-1304.1, -524.7], [-1301.6, -523.7], [-1289.5, -503.4], [-1288.2, -498.3], [-1287.2, -477.5], [-1288.4, -468.5], [-1290.6, -462.6], [-1299.5, -456.5], [-1312.2, -459.7], [-1322, -456.6], [-1326.9, -458], [-1340.6, -456.1], [-1348, -459.3], [-1356.1, -465.7]) },
  { id: 'fens_south', name: 'Back Bay Fens', poly: poly([-1390.2, -620.7], [-1396, -617], [-1400, -608], [-1408.5, -603.2], [-1418.4, -602.9], [-1426.6, -607.8], [-1429.7, -611.3], [-1433.1, -622.6], [-1431.8, -631.6], [-1428, -636.5], [-1429.3, -641.8], [-1440, -650.7], [-1442.7, -651.5], [-1452.6, -661.3], [-1452.7, -665.2], [-1448.1, -666.7], [-1439.7, -663.4], [-1436.8, -661.1], [-1433, -654.4], [-1425.3, -647.7], [-1404.6, -638.1], [-1390.4, -628], [-1376.5, -620.3], [-1356.9, -602.6], [-1360.5, -600.1], [-1363.8, -601.6], [-1374.4, -602.6], [-1376.4, -605.5], [-1376.3, -611.9], [-1378.1, -615.7], [-1384, -619.4]) },
  { id: 'fens_west', name: 'Back Bay Fens', poly: poly([-1453.9, -661.5], [-1462.5, -658.7], [-1469.7, -661.1], [-1474.7, -665.4], [-1480.8, -676.5], [-1480.9, -682.3], [-1483.1, -684], [-1488.8, -683.6], [-1495.4, -691], [-1500.3, -705.3], [-1501.6, -715.1], [-1508.2, -731], [-1513.1, -735.2], [-1520.9, -737], [-1525.1, -734.5], [-1530.3, -723.5], [-1538.5, -718.3], [-1542.8, -717.8], [-1554.3, -724.2], [-1565.8, -716.8], [-1565.9, -708.9], [-1567.4, -708.7], [-1565.7, -707.6], [-1565.9, -705.9], [-1570.5, -697.4], [-1570.1, -692.1], [-1571.6, -686.9], [-1576.7, -679.4], [-1579.1, -678], [-1582.2, -678.1], [-1584.6, -679.7], [-1583.7, -681.5], [-1584.6, -682], [-1595.8, -678.8], [-1600.9, -675.8], [-1603.5, -678.1], [-1594.1, -684.2], [-1582.6, -685.5], [-1576.4, -689.7], [-1575.2, -692.6], [-1575.3, -698.6], [-1578.1, -700.4], [-1573.8, -710.3], [-1573.6, -716.7], [-1568.4, -724.7], [-1564.6, -727.8], [-1556.2, -729.5], [-1547.5, -727.4], [-1537.4, -728], [-1534.6, -736], [-1532.4, -738.4], [-1525.1, -740.9], [-1521.8, -739.7], [-1519.3, -741.7], [-1510.1, -738.1], [-1501.9, -731.7], [-1489.8, -713.6], [-1486, -704.4], [-1485.4, -698.5], [-1470.4, -686.4], [-1469.3, -681.3], [-1472.5, -675.4], [-1471.7, -670.2], [-1466.6, -667.2], [-1458.6, -667.1], [-1454, -665.4]) },
  { id: 'muddyriver_fenway', name: 'Muddy River', poly: poly([-1682.2, -568.4], [-1687, -562.1], [-1690.6, -564.1], [-1690.8, -565.9], [-1687.8, -575.2], [-1680.8, -578.8], [-1675.7, -585.8], [-1673.1, -597.4], [-1673.1, -601.9], [-1675.2, -601.1], [-1674.8, -606.9], [-1666.2, -614.3], [-1662.3, -624.7], [-1659.8, -625], [-1649.4, -635.4], [-1648.2, -635.1], [-1645.2, -630.9], [-1649.1, -620.9], [-1654.2, -617.6], [-1659.6, -603.8], [-1661.8, -603.6], [-1663.5, -607.3], [-1659.4, -614.4], [-1661.1, -614.3], [-1665.9, -608.9], [-1669.6, -602.1], [-1673.7, -573.9], [-1678.9, -569], [-1679.7, -570.1]) },
  { id: 'muddyriver', name: 'Muddy River', poly: poly([-1759.7, -419.9], [-1760.2, -418.7], [-1760.8, -420.1], [-1762, -419.4], [-1764.3, -420.8], [-1768.2, -427.2], [-1774, -432.2], [-1777.7, -441.1], [-1782.3, -443.2], [-1782.6, -446.1], [-1784.6, -444.6], [-1784.7, -446.2], [-1786.3, -447.1], [-1792.1, -444.7], [-1796.1, -445.5], [-1799.2, -449.4], [-1799.5, -453.3], [-1800.9, -452], [-1807, -453.8], [-1810.2, -457.6], [-1814.2, -458.3], [-1816.6, -462.1], [-1820.6, -464.3], [-1823.5, -470.4], [-1827.2, -474], [-1838.7, -474.1], [-1847.1, -469.8], [-1850.3, -470.4], [-1851.9, -472.6], [-1856.6, -469.7], [-1863.5, -471.4], [-1870, -463.5], [-1873.8, -462.1], [-1875.9, -459.4], [-1886.5, -455.9], [-1889.3, -457.7], [-1896.2, -456.3], [-1896.8, -458], [-1900.4, -459], [-1904.1, -456.8], [-1910.2, -457.9], [-1908.9, -462.2], [-1904.4, -462.1], [-1903.2, -464.7], [-1907.8, -475.2], [-1914.9, -475.6], [-1912.3, -481.5], [-1905.9, -481.9], [-1904.5, -479.9], [-1904.8, -477.7], [-1900.8, -472.9], [-1899, -467.8], [-1896.1, -465.4], [-1890.7, -465.5], [-1887.5, -471.2], [-1885.6, -479.5], [-1887.6, -481.9], [-1890.1, -482.2], [-1889.3, -485], [-1876.7, -499.5], [-1868.1, -507.3], [-1861.8, -510.9], [-1856.4, -511.6], [-1843.4, -502.3], [-1840.5, -498], [-1838.4, -497.5], [-1836.5, -500], [-1835.3, -499.9], [-1821.9, -489.8], [-1815.7, -488.5], [-1812, -484], [-1808.3, -484.1], [-1806.8, -481.9], [-1807, -476.4], [-1804.9, -475.3], [-1804.4, -471.5], [-1801.9, -470.7], [-1800.8, -467.9], [-1798.9, -468.2], [-1792.9, -464.3], [-1790.1, -463.8], [-1788.3, -464.9], [-1786, -460.6], [-1783.7, -461.2], [-1780.6, -458], [-1778.3, -446.8], [-1771.3, -433.5], [-1768.1, -432], [-1764.4, -433.3], [-1760.5, -430.5], [-1756.7, -431.7], [-1754.6, -430.4], [-1752.4, -431.1], [-1751.1, -429], [-1751.8, -427.7], [-1747.9, -421.9], [-1749.4, -423.4], [-1751.2, -420.6], [-1751.5, -424.2], [-1752.5, -422.1], [-1754.1, -424.8], [-1756.8, -422.6], [-1757.7, -419.7]) },
  { id: 'riverway', name: 'Muddy River (Riverway)', poly: poly([-1916, -482], [-1914.1, -481.6], [-1916.6, -475.8], [-1920.2, -475.8], [-1934.8, -468], [-1940.3, -460.7], [-1943.9, -460], [-1946.5, -463.5], [-1954.8, -457.9], [-1962.1, -455.8], [-1979, -457], [-1981.2, -460.2], [-1998, -462.3], [-2010.7, -466], [-2019, -470.9], [-2022.3, -471], [-2027.1, -477.9], [-2031.1, -481.2], [-2033.2, -484.8], [-2032.8, -486.8], [-2035.8, -489.1], [-2038.7, -495.4], [-2045.5, -500.1], [-2050.8, -507], [-2056.8, -521.6], [-2060.2, -525.7], [-2060.3, -529.7], [-2063.5, -533.4], [-2063.1, -534.6], [-2065.8, -534.6], [-2065.9, -536.1], [-2082.4, -550.1], [-2084.1, -553.4], [-2093, -561.7], [-2098.5, -564.3], [-2102.5, -568.9], [-2107.2, -570.5], [-2106.8, -572], [-2109.2, -571.4], [-2111.1, -575.6], [-2110.8, -579.4], [-2106.6, -583.9], [-2103.4, -589.8], [-2104.8, -585.8], [-2101, -585.4], [-2102.1, -582.7], [-2101.3, -574.5], [-2099, -578], [-2092.6, -573.9], [-2087.3, -566.3], [-2081.1, -561.1], [-2081.1, -559.1], [-2078.2, -558.4], [-2073, -553.9], [-2072.8, -552.2], [-2065.6, -547.6], [-2062.5, -542], [-2054, -533.8], [-2048.6, -518], [-2041, -503.5], [-2031.9, -496.6], [-2026.5, -485.7], [-2014.9, -475.2], [-2003, -469.9], [-1993.5, -467.9], [-1971.8, -467.7], [-1964.8, -464.6], [-1960, -466.3], [-1952.8, -465.3], [-1923.1, -480.4]) },
  { id: 'riverway_south', name: 'Muddy River (Riverway)', poly: poly([-2096, -605.4], [-2094.2, -602.7], [-2096, -596.2], [-2097.8, -592.5], [-2101.5, -592.9], [-2098.6, -598.7], [-2100.7, -599.5], [-2104.3, -606.5], [-2107.9, -608.1], [-2106.2, -612.6], [-2093.1, -626.9], [-2091.8, -633.4], [-2089.9, -636.1], [-2090.6, -639.4], [-2089.6, -641.5], [-2084.1, -646.8], [-2079.4, -648.8], [-2080.6, -646.7], [-2083.7, -645.8], [-2088.3, -641.2], [-2090.7, -629.7], [-2097.1, -618.7], [-2095.5, -615.2], [-2093.3, -615.5], [-2092.8, -614.4], [-2095.4, -613.6], [-2097.7, -614.9], [-2099.6, -613.6], [-2094.5, -607.4]) },
];

// --- Reserved landmark sites (layout) ---------------------------------------------
// Flat, clear of roads and lots, at the geodata anchors (extension_brief.json). blocks.js keeps lots off
// them until the landmarks agent adds the same ids to LANDMARKS (pos / rot / footprint as LANDMARKS).
export const LANDMARK_SITES = [
  { id: 'widener', name: 'Widener Library', pos: P(-1752.4, 1619.1), rot: -0.257, footprint: { w: 48, d: 38 } },
  { id: 'memorialchurch', name: 'Memorial Church (Harvard Yard)', pos: P(-1717.8, 1700.8), rot: -0.257, footprint: { w: 26, d: 48 } },
  { id: 'masshall', name: 'Massachusetts Hall', pos: P(-1822.5, 1699.8), rot: 0.035, footprint: { w: 14, d: 30 } },
  { id: 'hsqkiosk', name: 'Harvard Square kiosk', pos: P(-1864.2, 1657.1), rot: -0.914, footprint: { w: 10, d: 5.5 } },
  { id: 'bakerlibrary', name: 'Baker Library (HBS)', pos: P(-2118.6, 1268.1), rot: -0.44, footprint: { w: 43, d: 32 } },
  { id: 'harvardstadium', name: 'Harvard Stadium', pos: P(-2306.6, 1353), rot: 0.49, footprint: { w: 68, d: 86 } },
];
for (const l of LANDMARK_SITES) {
  const c = Math.cos(l.rot), s = Math.sin(l.rot), { w, d } = l.footprint;
  l.footprintPoly = [[-w / 2, -d / 2], [w / 2, -d / 2], [w / 2, d / 2], [-w / 2, d / 2]].map(([x, z]) => ({ x: l.pos.x + x * c + z * s, z: l.pos.z - x * s + z * c }));
  const xs = l.footprintPoly.map((p) => p.x), zs = l.footprintPoly.map((p) => p.z);
  l.bounds = { minX: Math.min(...xs), maxX: Math.max(...xs), minZ: Math.min(...zs), maxZ: Math.max(...zs) };
}

// --- Boat ramps ---------------------------------------------------------------
// Concrete ramp into the water for the duck-tour amphibians. start: on land at the road edge;
// dir: heading of the ramp (x, z); the slab begins where the axis meets the bank.
export const RAMPS = [{ id: 'duck', name: 'Duck Tour Ramp', start: P(-81.5, 556), dir: { x: -0.38, z: -0.92 }, w: 8, len: 30, drop: 2.8 }];

// --- Freedom Trail ------------------------------------------------------------
// Stops along the real route; world/roadsTrail.js routes a continuous red-brick line between
// them over the pedestrian network (sidewalks, crosswalks, park paths, bridge walkways).
export const FREEDOM_TRAIL = [
  { name: 'Boston Common', pos: P(214, 40) },
  { name: 'Massachusetts State House', pos: P(70, 166) },
  { name: 'Park Street Church', pos: P(222, 150) },
  { name: 'Granary Burying Ground', pos: P(232, 168) },
  { name: "King's Chapel", pos: P(258, 222) },
  { name: 'Old South Meeting House', pos: P(342, 112) },
  { name: 'Old State House', pos: P(355, 244) },
  { name: 'Faneuil Hall', pos: P(478, 290) },
  { name: 'Paul Revere House', pos: P(616, 470) },
  { name: 'Old North Church', pos: P(712, 600) },
  { name: 'Charlestown Bridge', pos: P(500, 700) },
  { name: 'USS Constitution', pos: P(640, 905) },
  { name: 'Bunker Hill Monument', pos: P(290, 958) },
];

// --- Landmarks ----------------------------------------------------------------
// [landmarks] section — owned by the landmarks agent.
// Builders live in world/landmarks/<id>.js and receive (b, def, ctx). rot = yaw in radians (three.js
// rotation.y); in landmark-local space the main facade faces +z, so rot 0 = facade faces south,
// PI = north, -PI/2 = west, PI/2 = east.
// footprint {w, d}: metres along the landmark's LOCAL x / z axes (before rot), centred on pos. Every
// entry also gets `footprintPoly` (4 world-space corners) and `bounds` (world AABB) computed below so
// layout/buildings can keep these lots clear without re-deriving the rotation.
// Bridge landmarks (Zakim, Longfellow) derive pos/rot from their road so towers meet the deck.
const roadPts = (name) => ROADS.find((r) => r.name === name).pts;
function alongRoad(name, n) {
  // point on a mostly north-running road polyline at northing n (z = -n), plus its heading
  const pts = roadPts(name);
  for (let i = 1; i < pts.length; i++) {
    const a = pts[i - 1], b = pts[i];
    const t = (-n - a.z) / (b.z - a.z);
    if (t >= 0 && t <= 1) return { x: a.x + (b.x - a.x) * t, z: -n, rot: Math.atan2(-(b.x - a.x), -(b.z - a.z)) };
  }
  return { x: pts[0].x, z: pts[0].z, rot: 0 };
}
const ZAKIM_MID = alongRoad('Leonard P. Zakim Bridge', 700);
const LONGFELLOW_MID = alongRoad('Longfellow Bridge', 494);

export const LANDMARKS = [
  { id: 'statehouse', name: 'Massachusetts State House', pos: P(75, 203), rot: 0, district: 'beaconhill', footprint: { w: 96, d: 42 } },
  { id: 'parkstreetchurch', name: 'Park Street Church', pos: P(267, 150), rot: -Math.PI / 2, footprint: { w: 23, d: 34 } }, // east of Tremont St, steeple front behind its sidewalk
  { id: 'parkmanbandstand', name: 'Parkman Bandstand', pos: P(155, -95), rot: -Math.PI / 2, footprint: { w: 22, d: 22 } },
  { id: 'soldiersmonument', name: 'Soldiers and Sailors Monument', pos: P(110, -60), rot: 0, footprint: { w: 16, d: 16 } },
  { id: 'swanboats', name: 'Swan Boats', pos: P(-262, -42), rot: 0.35, footprint: { w: 30, d: 22 } },
  { id: 'washingtonstatue', name: 'George Washington Statue', pos: P(-372, 60), rot: -Math.PI / 2, footprint: { w: 9, d: 12 } },
  { id: 'trinitychurch', name: 'Trinity Church', pos: P(-634, -200), rot: -Math.PI / 2, footprint: { w: 52, d: 48 } },
  { id: 'bpl', name: 'Boston Public Library', pos: P(-750, -196), rot: Math.PI / 2, footprint: { w: 74, d: 70 } },
  { id: 'hancock', name: '200 Clarendon (Hancock Tower)', pos: P(-550, -291.5), rot: 0.5, footprint: { w: 76, d: 30 } },
  { id: 'prudential', name: 'Prudential Tower', pos: P(-930, -197), rot: 0, footprint: { w: 120, d: 84 } },
  { id: 'christianscience', name: 'Christian Science Mother Church', pos: P(-1032.4, -269.5), rot: 0.188, footprint: { w: 100, d: 64 } }, // pool front parallel to Huntington Ave (north side), west of the Pru podium
  { id: 'kenmoresign', name: 'Kenmore Square Sign', pos: P(-1405, 122), rot: 0.35, footprint: { w: 34, d: 24 } },
  { id: 'fenwaypark', name: 'Fenway Park', pos: P(-1480, -253.5), rot: 0, footprint: { w: 172, d: 137 } }, // left-field wall parallel to Lansdowne St, between Lansdowne and Jersey
  { id: 'oldstatehouse', name: 'Old State House', pos: P(314, 240), rot: Math.PI / 2, footprint: { w: 17, d: 34 } },
  { id: 'faneuilhall', name: 'Faneuil Hall', pos: P(536, 293), rot: -Math.PI / 2, footprint: { w: 25, d: 44 } },
  { id: 'quincymarket', name: 'Quincy Market', pos: P(645, 296), rot: 0, footprint: { w: 150, d: 64 } },
  { id: 'cityhall', name: 'Boston City Hall', pos: P(390, 418), rot: 0, footprint: { w: 66, d: 58 } },
  { id: 'customhouse', name: 'Custom House Tower', pos: P(735, 212), rot: 0, footprint: { w: 46, d: 46 } },
  // plant: linden rows for the Paul Revere Mall tree pits (landmark-local [x, z, species]); for vegetation
  { id: 'oldnorthchurch', name: 'Old North Church', pos: P(745.7, 633.2), rot: -2.356, footprint: { w: 47, d: 34 }, plant: { y: 0.16, trees: [36.25, 42.75, 49.25, 55.75].flatMap((x) => [[x, -6, 'green'], [x, 12, 'elm']]) } },
  { id: 'tdgarden', name: 'Arena at North Station', pos: P(335, 556), rot: 0, footprint: { w: 132, d: 76 } },
  { id: 'zakim', name: 'Leonard P. Zakim Bunker Hill Memorial Bridge', pos: { x: ZAKIM_MID.x, z: ZAKIM_MID.z }, rot: ZAKIM_MID.rot, footprint: { w: 44, d: 170 } }, // deck height comes from the road (bridge.deck)
  { id: 'longfellow', name: 'Longfellow Bridge', pos: { x: LONGFELLOW_MID.x, z: LONGFELLOW_MID.z }, rot: LONGFELLOW_MID.rot, footprint: { w: 40, d: 40 }, deck: 9 },
  { id: 'bunkerhill', name: 'Bunker Hill Monument', pos: P(300, 1010), rot: 0, footprint: { w: 36, d: 36 } },
  { id: 'ussconstitution', name: 'USS Constitution', pos: P(722, 788), rot: -Math.PI / 2, footprint: { w: 18, d: 84 } },
  { id: 'mitdome', name: 'MIT Great Dome', pos: P(-950, 682), rot: 0, footprint: { w: 196, d: 124 } },
  { id: 'chinatowngate', name: 'Chinatown Gate', pos: P(690, -353.95), rot: 1.523, footprint: { w: 18, d: 5 } }, // spans Kneeland St east of Surface Rd: columns on the sidewalks
  { id: 'southstation', name: 'South Station', pos: P(832, -287), rot: Math.PI, footprint: { w: 86, d: 100 } },
  { id: 'longwharf', name: 'Long Wharf', pos: P(980, 250), rot: -Math.PI / 2, footprint: { w: 36, d: 150 } },
  { id: 'aquarium', name: 'New England Aquarium', pos: P(950, 336), rot: -Math.PI / 2, footprint: { w: 46, d: 66 } },
  { id: 'ica', name: 'Institute of Contemporary Art', pos: P(1080, -60), rot: Math.PI, footprint: { w: 62, d: 44 } },
  { id: 'acornstreet', name: 'Acorn Street', pos: P(-111, 199), rot: 0, footprint: { w: 76, d: 44 } },
  // westward extension (game x, z from the layout lots, not P()): plaza on Comm Ave behind its sidewalk
  { id: 'marshchapel', name: 'Marsh Chapel', pos: { x: -1712.8, z: -141.2 }, rot: -0.18, district: 'bu', footprint: { w: 44, d: 60 }, plant: { y: 0.16, trees: [[-18.6, 11.5, 'redMaple'], [18.6, 11.5, 'redMaple'], [-18.6, 25.5, 'elm'], [18.6, 25.5, 'elm']] } },
  { id: 'mfa', name: 'Museum of Fine Arts', pos: { x: -1387, z: 720.5 }, rot: 0.493, district: 'northeastern', footprint: { w: 120, d: 60 }, plant: { y: 0.16, trees: [[-50, 12, 'oak'], [50, 12, 'oak'], [-50, 25.5, 'green'], [50, 25.5, 'green']] } }, // forecourt on Huntington, colonnade on the Fenway
  { id: 'northeastern', name: 'Northeastern University', pos: { x: -1232, z: 684.5 }, rot: -1.98, district: 'northeastern', footprint: { w: 66, d: 22 }, plant: { y: 0.16, trees: [[-31, 8.6, 'redMaple'], [31, 8.6, 'redMaple']] } }, // Huntington frontage between Forsyth St and the avenue
  // phase 2 (Harvard Yard, Harvard Square, HBS, athletics) on the layout's reserved sites (LANDMARK_SITES):
  // same pos and world rectangle; rot turned by PI or PI/2 (w/d swapped) where the builder's front (+z) needs it
  { id: 'widener', name: 'Widener Library', pos: P(-1752.4, 1619.1), rot: -0.257 + Math.PI, footprint: { w: 48, d: 38 } }, // portico north onto Tercentenary Theatre
  { id: 'memorialchurch', name: 'Memorial Church (Harvard Yard)', pos: P(-1717.8, 1700.8), rot: -0.257, footprint: { w: 26, d: 48 } }, // portico and steeple south, facing Widener
  { id: 'masshall', name: 'Massachusetts Hall', pos: P(-1822.5, 1699.8), rot: 0.035 + Math.PI / 2, footprint: { w: 30, d: 14 } }, // doors east into the Old Yard
  { id: 'hsqkiosk', name: 'Harvard Square kiosk', pos: P(-1864.2, 1657.1), rot: -0.914, footprint: { w: 10, d: 5.5 } },
  { id: 'bakerlibrary', name: 'Baker Library (HBS)', pos: P(-2118.6, 1268.1), rot: -0.44, footprint: { w: 43, d: 32 } }, // portico onto the lawn
  { id: 'harvardstadium', name: 'Harvard Stadium', pos: P(-2306.6, 1353), rot: 0.49 + Math.PI, footprint: { w: 68, d: 86 } }, // open end of the U to the north
];
for (const l of LANDMARKS) {
  const c = Math.cos(l.rot || 0), s = Math.sin(l.rot || 0);
  const { w, d } = l.footprint;
  l.footprintPoly = [[-w / 2, -d / 2], [w / 2, -d / 2], [w / 2, d / 2], [-w / 2, d / 2]].map(([x, z]) => ({ x: l.pos.x + x * c + z * s, z: l.pos.z - x * s + z * c }));
  const xs = l.footprintPoly.map((p) => p.x), zs = l.footprintPoly.map((p) => p.z);
  l.bounds = { minX: Math.min(...xs), maxX: Math.max(...xs), minZ: Math.min(...zs), maxZ: Math.max(...zs) };
}
// [/landmarks]

// --- Points of interest for the minimap / missions -----------------------------
// Owned by gameplay. kind: 'tstation' | 'coffee' | 'food' | 'shop' | 'taxi' | 'duck' | 'hospital' | 'police' | 'garage' | 'landmark'
// Shop/food/coffee POIs sit on the sidewalk in front of the storefront; `facing` = heading (radians,
// 0 = north) from the sidewalk spot towards the shop door, so facades/signage can be placed there.
// All shop names are invented (no real brands).
export const POIS = [
  { id: 'park_street', kind: 'tstation', name: 'Park Street', pos: P(200, 130), line: ['red', 'green'] },
  { id: 'boylston', kind: 'tstation', name: 'Boylston', pos: P(230, -120), line: ['green'] },
  { id: 'arlington', kind: 'tstation', name: 'Arlington', pos: P(-405, -130), line: ['green'] },
  { id: 'copley', kind: 'tstation', name: 'Copley', pos: P(-690, -130), line: ['green'] },
  { id: 'hynes', kind: 'tstation', name: 'Hynes Convention Center', pos: P(-1195, 40), line: ['green'] },
  { id: 'kenmore', kind: 'tstation', name: 'Kenmore', pos: P(-1460, 55), line: ['green'] },
  { id: 'charles_mgh', kind: 'tstation', name: 'Charles/MGH', pos: P(-205, 340), line: ['red'] },
  { id: 'government_center', kind: 'tstation', name: 'Government Center', pos: P(300, 340), line: ['green', 'blue'] },
  { id: 'state', kind: 'tstation', name: 'State', pos: P(370, 235), line: ['orange', 'blue'] },
  { id: 'downtown_crossing', kind: 'tstation', name: 'Downtown Crossing', pos: P(340, -15), line: ['red', 'orange'] },
  { id: 'haymarket', kind: 'tstation', name: 'Haymarket', pos: P(470, 400), line: ['orange', 'green'] },
  { id: 'north_station', kind: 'tstation', name: 'North Station', pos: P(250, 520), line: ['orange', 'green'] },
  { id: 'aquarium', kind: 'tstation', name: 'Aquarium', pos: P(870, 300), line: ['blue'] },
  { id: 'south_station', kind: 'tstation', name: 'South Station', pos: P(740, -200), line: ['red', 'silver'] },
  { id: 'chinatown', kind: 'tstation', name: 'Chinatown', pos: P(335, -250), line: ['orange'] },
  { id: 'kendall', kind: 'tstation', name: 'Kendall/MIT', pos: P(-560, 660), line: ['red'] },

  // Coffee
  { id: 'tremont_coffee', kind: 'coffee', name: 'Tremont Corner Coffee', pos: P(245.3, -4), facing: -Math.PI / 2 },
  { id: 'newbury_beans', kind: 'coffee', name: 'Newbury Beans', pos: P(-608, -32.8), facing: 0 },
  { id: 'harbor_roast', kind: 'coffee', name: 'Harbor Roast', pos: P(869.8, 262.5), facing: Math.PI / 2 },
  { id: 'kendall_coffee', kind: 'coffee', name: 'Kendall Coffee Lab', pos: P(-596.4, 720.1), facing: -0.71 },
  { id: 'summer_st_coffee', kind: 'coffee', name: 'Summer Street Perk', pos: P(663.2, -147), facing: -2.07 + Math.PI / 2 },
  // Food
  { id: 'sals_pasticceria', kind: 'food', name: "Sal's Pasticceria", pos: P(611.9, 477.4), facing: 0.74 },
  { id: 'lansdowne_franks', kind: 'food', name: 'Lansdowne Franks', pos: P(-1346.7, -157.3), facing: Math.PI },
  { id: 'golden_dumpling', kind: 'food', name: 'Golden Dumpling House', pos: P(441.3, -337.3), facing: Math.PI },
  { id: 'copley_deli', kind: 'food', name: 'Copley Square Deli', pos: P(-581.5, -150.3), facing: Math.PI },
  { id: 'dock_square_chowder', kind: 'food', name: 'Dock Square Chowder Co.', pos: P(560, 284), facing: Math.PI },
  { id: 'causeway_slice', kind: 'food', name: 'Causeway Slice', pos: P(236.1, 496.1), facing: Math.PI },
  { id: 'kenmore_pizza', kind: 'food', name: 'Kenmore Square Pizza', pos: P(-1502.4, 18.2), facing: 2.61 + Math.PI / 2 },
  // Shops
  { id: 'charles_st_market', kind: 'shop', name: 'Charles Street Market', pos: P(-172.8, 239.8), facing: Math.PI / 2 },
  // Taxi stands (repeatable fares) and the duck-tour dock
  { id: 'taxi_kenmore', kind: 'taxi', name: 'Kenmore Taxi Stand', pos: P(-1473.5, 26.8) },
  { id: 'taxi_south_station', kind: 'taxi', name: 'South Station Taxi Stand', pos: P(754.6, -259) },
  { id: 'taxi_copley', kind: 'taxi', name: 'Copley Taxi Stand', pos: P(-660, -129.8) },
  { id: 'duck_dock', kind: 'duck', name: 'Duck Tour Dock', pos: P(-80, 532) },

  { id: 'mgh', kind: 'hospital', name: 'Mass General Hospital', pos: P(-120, 430) },
  { id: 'police_hq', kind: 'police', name: 'Police HQ', pos: P(-600, -400) },
];

// Player spawn: stepping out of Park Street station onto the Tremont St sidewalk, facing the State House.
export const SPAWN = { pos: P(203, 124), heading: 1.13 }; // heading: 0 = north (-z), +PI/2 = west (three.js rotation.y)
