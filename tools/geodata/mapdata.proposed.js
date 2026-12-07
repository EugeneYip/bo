// =============================================================================
//  PROPOSED PATCH — NOT APPLIED. Generated for review from the geodata report
//  (tools/geodata/report/discrepancies.json, .shots/geodata/bridges_insets.png).
//  Diff against the live file: tools/geodata/mapdata.proposed.diff
//
//  Rules kept: every LANDMARKS pos is unchanged (ZAKIM_MID / LONGFELLOW_MID still
//  resolve to the same points), the road-class schema (ROAD_TYPES, type names,
//  bridge fields) is unchanged, no water/park polygon moves.
//
//  1. Charlestown Bridge re-aimed at City Square. In the anchor-locked frame the
//     real North Washington St bridge runs NW (bearing ~-51 deg) and lands next to
//     the Zakim at the Main St / Chelsea St / Rutherford Ave junction; the game
//     bridge ran NNE and landed 220 m east of it on Water Street. Axis error
//     57 deg -> ~10 deg; it still passes within 5 m of the Freedom Trail stop
//     P(500, 700), keeps its Causeway St / North Washington St junction, and now
//     runs straight on into Main Street (a skewed four-way with Water Street, as
//     at the real City Square).
//  2. Harvard Bridge + Cambridge Mass Ave moved east to MIT's west side. Real
//     Mass Ave x Memorial Dr is ~103 m east of the game junction and Mass Ave x
//     Vassar ~170 m east (the Great Dome is ~95 m game-scale from Mass Ave, not
//     250 m). The bridge keeps its Boston end (Back Bay grid untouched) and now
//     lands on Memorial Dr at x = -1100; Mass Ave then runs past the MIT
//     footprint (>= 11 m clear of its west edge) and bends NW toward Central Sq.
//     Main Street re-joins Mass Ave at the moved junction.
//  Not proposed here (need a river/landmark rework, see the report): Zakim axis
//  (off 68 deg, zakim.js builds towers by northing), Longfellow over-water length
//  (324 m vs 222 m: game river too wide there), Fort Point Channel bridge angles.
// =============================================================================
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

export const P = (x, n) => ({ x, z: -n });
const poly = (...pts) => pts.map(([x, n]) => P(x, n));
const line = (...pts) => pts.map(([x, n]) => P(x, n));

export const WORLD_BOUNDS = { minX: -1750, maxX: 1350, minZ: -1150, maxZ: 500 }; // z = -n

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
  { name: 'Storrow Drive', type: 'highway', pts: line([-1720, 213], [-1200, 213], [-430, 213], [-340, 222], [-275, 255], [-238, 310], [-215, 362], [-198, 420], [-170, 470], [-130, 512], [-80, 540], [-60, 548]) },
  { name: 'Beacon Street', type: 'street', oneway: true, pts: line([243, 178], [200, 175], [115, 170], [-160, 170], [-400, 170], [-1200, 170]) },
  { name: 'Beacon Street', type: 'street', pts: line([-1200, 170], [-1450, 72]) },
  { name: 'Marlborough Street', type: 'street', oneway: true, pts: line([-1200, 120], [-400, 120]) },
  { name: 'Commonwealth Avenue', type: 'boulevard', pts: line([-1720, 60], [-1450, 70], [-1200, 62], [-400, 62]) },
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
  { name: 'Massachusetts Avenue', type: 'avenue', pts: line([-1200, -470], [-1200, 213]) },
  { name: 'Harvard Bridge', type: 'bridge', pts: line([-1200, 213], [-1100, 612.7]), bridge: { deck: 7 } }, // PROPOSED: Cambridge end 100 m east (real Mass Ave x Memorial Dr)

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
  { name: 'Leonard P. Zakim Bridge', type: 'bridge', pts: line([190, 512], [195, 600], [205, 700], [215, 840]), bridge: { deck: 9, mainSpan: [610, 780] }, width: 24, lanes: 6, sidewalk: [0, 0] }, // level cable-stayed span between the towers; towers, stays and girders by landmarks/zakim.js
  { name: 'North Washington Street', type: 'avenue', pts: line([472, 411], [480, 498]) },
  { name: 'Charlestown Bridge', type: 'bridge', pts: line([480, 498], [497, 640], [503, 680], [490, 715], [300, 845]), bridge: { deck: 8 } }, // PROPOSED: lands at City Square (Water St x Main St)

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
  { name: 'Memorial Drive', type: 'highway', pts: line([-1720, 612], [-1200, 612], [-1100, 612.7], [-640, 616], [-500, 630]) }, // PROPOSED: vertex at the moved Harvard Bridge landing
  { name: 'Land Boulevard', type: 'avenue', pts: line([-500, 630], [-420, 680], [-350, 752], [-250, 822], [-120, 880], [110, 930]) },
  { name: 'Massachusetts Avenue', type: 'avenue', pts: line([-1100, 612.7], [-1072, 700], [-1072, 760], [-1110, 900], [-1250, 1100]) }, // PROPOSED: past MIT's west side, then NW
  { name: 'Main Street', type: 'street', pts: line([-500, 630], [-600, 700], [-660, 760], [-700, 800], [-1110, 900]) }, // PROPOSED: meets the moved Mass Ave
  { name: 'Vassar Street', type: 'street', pts: line([-1500, 760], [-1200, 760], [-760, 760], [-660, 760]) },
  { name: 'Ames Street', type: 'street', pts: line([-760, 616], [-760, 760]) },

  // ---------------- Charlestown ----------------
  { name: 'Water Street', type: 'street', pts: line([215, 840], [300, 845], [518, 840], [640, 912], [850, 960]) },
  { name: 'Rutherford Avenue', type: 'avenue', pts: line([215, 840], [110, 930], [40, 1100]) },
  { name: 'Main Street', type: 'street', pts: line([300, 845], [235, 900], [190, 1000], [170, 1100]) },
  { name: 'Monument Avenue', type: 'street', pts: line([190, 1000], [238, 1000]) },
  { name: 'Monument Square', type: 'street', pts: line([238, 948], [342, 948], [342, 1052], [238, 1052], [238, 948]) },
  { name: 'Chelsea Street', type: 'street', pts: line([342, 990], [520, 950], [640, 912]) },
  { name: 'Bunker Hill Street', type: 'street', pts: line([342, 1052], [500, 1100]) },
];

// --- Districts -----------------------------------------------------------------
// Buildings inside a block take the style of the district containing the lot centre (first match).
// style ids are implemented in world/buildings/styles/*.js
export const DISTRICTS = [
  { id: 'beaconhill', name: 'Beacon Hill', style: 'federal_brick', floors: [3, 5], poly: poly([-200, 172], [115, 172], [244, 182], [262, 250], [290, 330], [-215, 350]) },
  { id: 'backbay', name: 'Back Bay', style: 'brownstone', floors: [4, 5], poly: poly([-1200, -140], [-400, -140], [-400, 225], [-1200, 225]) },
  { id: 'copley', name: 'Copley Square', style: 'highrise', floors: [8, 40], poly: poly([-1200, -470], [-400, -470], [-400, -140], [-1200, -140]) },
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
  { id: 'cambridge', name: 'Cambridge', style: 'campus', floors: [4, 12], poly: poly([-1750, 590], [-480, 600], [-250, 790], [-100, 850], [-100, 1150], [-1750, 1150]) },
  { id: 'charlestown', name: 'Charlestown', style: 'federal_brick', floors: [3, 4], poly: poly([-100, 820], [950, 820], [950, 1150], [-100, 1150]) },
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
      { w: 4, pts: line([214, 126], [130, 60], [60, 0], [-20, -60], [-148, -125]) }, // Park St → Boylston/Charles diagonal
      { w: 4, pts: line([105, 158], [80, 40], [60, -10], [40, -125]) },
      { w: 4.5, pts: line([-148, 158], [-60, 100], [20, 40], [130, 60]) },
      { w: 3.5, pts: line([-150, 20], [-60, 30], [10, 10], [20, -30]) },
      { w: 4, pts: line([212, -40], [140, -50], [110, -60], [40, -60], [-20, -60]) },
      { w: 5, pts: line([216, 100], [214, 20], [212, -40], [210, -125]) }, // Tremont St Mall
      { w: 3, pts: line([110, -60], [130, -90], [150, -125]) },
      { w: 3, pts: line([0, 5], [25, 25], [62, 22], [85, -10], [70, -45], [30, -50], [10, -25], [0, 5]) }, // Frog Pond loop
      { w: 3.5, pts: line([214, 20], [172, 2], [142, -28], [121, -49]) }, // Tremont → Flagstaff Hill
      { w: 3, pts: line([62, 22], [120, 32], [172, 40], [215, 52]) }, // Frog Pond → Tremont St Mall
      { w: 3, pts: line([85, -10], [128, -14], [172, 2]) }, // Frog Pond → Flagstaff Hill east path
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
      { w: 3, pts: line([-1720, 232], [-1220, 232]) },
      { w: 3, pts: line([-1180, 232], [-440, 232]) },
    ],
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
  // riverside lawn at the Zakim's north landing (the land wedge between the bank and Rutherford Ave),
  // kept 12 m clear of the deck so park trees never reach it
  {
    id: 'reverepark', name: 'Paul Revere Park', kind: 'park', poly: poly([10, 814], [185, 807], [188, 842], [100, 917], [10, 905]),
    paths: [{ w: 3.5, pts: line([12, 818], [100, 815], [183, 811]) }, { w: 3, pts: line([100, 815], [128, 858], [150, 884]) }],
  },
];

// --- Water -------------------------------------------------------------------
// Water surface is at y = -1.2 (rendered by world/water.js); the ground is cut away under
// these polygons and edged with granite embankments. Shared edges use identical vertices.
export const WATER = [
  {
    id: 'charles',
    name: 'Charles River',
    poly: poly(
      [-2650, 252], [-1750, 250], [-440, 248], [-355, 256], [-300, 282], [-268, 325], [-250, 365], [-234, 420], [-210, 468], [-175, 510],
      [-125, 548], [-60, 575], [40, 592], [150, 600], [300, 604], [430, 632], [560, 680], [680, 712], [780, 722], [900, 712],
      [900, 830], [760, 830], [760, 892], [640, 892], [640, 826], [420, 806], [260, 802], [120, 808], [0, 812], [-140, 800],
      [-260, 770], [-360, 700], [-430, 640], [-500, 592], [-640, 580], [-1000, 578], [-1750, 576], [-2650, 590],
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
];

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
  { id: 'parkstreetchurch', name: 'Park Street Church', pos: P(241, 150), rot: -Math.PI / 2, footprint: { w: 23, d: 34 } },
  { id: 'parkmanbandstand', name: 'Parkman Bandstand', pos: P(155, -95), rot: -Math.PI / 2, footprint: { w: 22, d: 22 } },
  { id: 'soldiersmonument', name: 'Soldiers and Sailors Monument', pos: P(110, -60), rot: 0, footprint: { w: 16, d: 16 } },
  { id: 'swanboats', name: 'Swan Boats', pos: P(-262, -42), rot: 0.35, footprint: { w: 30, d: 22 } },
  { id: 'washingtonstatue', name: 'George Washington Statue', pos: P(-372, 60), rot: -Math.PI / 2, footprint: { w: 9, d: 12 } },
  { id: 'trinitychurch', name: 'Trinity Church', pos: P(-634, -200), rot: -Math.PI / 2, footprint: { w: 52, d: 48 } },
  { id: 'bpl', name: 'Boston Public Library', pos: P(-750, -196), rot: Math.PI / 2, footprint: { w: 74, d: 70 } },
  { id: 'hancock', name: '200 Clarendon (Hancock Tower)', pos: P(-550, -291.5), rot: 0.5, footprint: { w: 76, d: 30 } },
  { id: 'prudential', name: 'Prudential Tower', pos: P(-930, -197), rot: 0, footprint: { w: 120, d: 84 } },
  { id: 'christianscience', name: 'Christian Science Mother Church', pos: P(-975, -294), rot: 0, footprint: { w: 100, d: 64 } },
  { id: 'kenmoresign', name: 'Kenmore Square Sign', pos: P(-1405, 122), rot: 0.35, footprint: { w: 34, d: 24 } },
  { id: 'fenwaypark', name: 'Fenway Park', pos: P(-1492, -231), rot: -0.27, footprint: { w: 172, d: 137 } },
  { id: 'oldstatehouse', name: 'Old State House', pos: P(314, 240), rot: Math.PI / 2, footprint: { w: 17, d: 34 } },
  { id: 'faneuilhall', name: 'Faneuil Hall', pos: P(536, 293), rot: -Math.PI / 2, footprint: { w: 25, d: 44 } },
  { id: 'quincymarket', name: 'Quincy Market', pos: P(645, 296), rot: 0, footprint: { w: 150, d: 64 } },
  { id: 'cityhall', name: 'Boston City Hall', pos: P(390, 418), rot: 0, footprint: { w: 66, d: 58 } },
  { id: 'customhouse', name: 'Custom House Tower', pos: P(735, 212), rot: 0, footprint: { w: 46, d: 46 } },
  { id: 'oldnorthchurch', name: 'Old North Church', pos: P(745.7, 633.2), rot: -2.356, footprint: { w: 21, d: 34 } },
  { id: 'tdgarden', name: 'Arena at North Station', pos: P(335, 556), rot: 0, footprint: { w: 132, d: 76 } },
  { id: 'zakim', name: 'Leonard P. Zakim Bunker Hill Memorial Bridge', pos: { x: ZAKIM_MID.x, z: ZAKIM_MID.z }, rot: ZAKIM_MID.rot, footprint: { w: 44, d: 170 }, deck: 14 },
  { id: 'longfellow', name: 'Longfellow Bridge', pos: { x: LONGFELLOW_MID.x, z: LONGFELLOW_MID.z }, rot: LONGFELLOW_MID.rot, footprint: { w: 40, d: 40 }, deck: 9 },
  { id: 'bunkerhill', name: 'Bunker Hill Monument', pos: P(300, 1010), rot: 0, footprint: { w: 36, d: 36 } },
  { id: 'ussconstitution', name: 'USS Constitution', pos: P(722, 788), rot: -Math.PI / 2, footprint: { w: 18, d: 84 } },
  { id: 'mitdome', name: 'MIT Great Dome', pos: P(-950, 682), rot: 0, footprint: { w: 196, d: 124 } },
  { id: 'chinatowngate', name: 'Chinatown Gate', pos: P(670, -346.7), rot: 1.46, footprint: { w: 18, d: 5 } },
  { id: 'southstation', name: 'South Station', pos: P(832, -287), rot: Math.PI, footprint: { w: 86, d: 100 } },
  { id: 'longwharf', name: 'Long Wharf', pos: P(980, 250), rot: -Math.PI / 2, footprint: { w: 36, d: 150 } },
  { id: 'aquarium', name: 'New England Aquarium', pos: P(950, 336), rot: -Math.PI / 2, footprint: { w: 46, d: 66 } },
  { id: 'ica', name: 'Institute of Contemporary Art', pos: P(1080, -60), rot: Math.PI, footprint: { w: 62, d: 44 } },
  { id: 'acornstreet', name: 'Acorn Street', pos: P(-111, 199), rot: 0, footprint: { w: 76, d: 44 } },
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
