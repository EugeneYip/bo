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
// in the far west, the Harbor and Seaport to the east.
//
// Consumers:
//   world/roads.js       builds the road graph (splits polylines at crossings)
//   world/blocks.js      extracts city blocks/lots from the graph
//   world/buildings/*    fills lots according to district style
//   world/landmarks/*    one builder per landmark id
//   vehicles/traffic.js  drives on the road graph
//   ui/minimap.js        draws roads/parks/water/POIs
// =============================================================================

export const P = (x, n) => ({ x, z: -n });
const poly = (...pts) => pts.map(([x, n]) => P(x, n));
const line = (...pts) => pts.map(([x, n]) => P(x, n));

export const WORLD_BOUNDS = { minX: -1750, maxX: 1350, minZ: -1150, maxZ: 500 }; // z = -n

// Road classes. width = full carriageway width (curb to curb), metres.
export const ROAD_TYPES = {
  highway: { width: 22, lanes: 4, speed: 22, sidewalk: 0, markings: 'highway' }, // Storrow / Memorial Dr
  boulevard: { width: 34, lanes: 4, speed: 14, sidewalk: 5, markings: 'boulevard', median: 12 }, // Comm Ave (tree mall)
  avenue: { width: 16, lanes: 4, speed: 14, sidewalk: 4.5, markings: 'avenue' },
  street: { width: 11, lanes: 2, speed: 11, sidewalk: 3.5, markings: 'street' },
  lane: { width: 7, lanes: 1, speed: 7, sidewalk: 2.2, markings: 'none', surface: 'cobble' }, // Beacon Hill / North End
  bridge: { width: 18, lanes: 4, speed: 18, sidewalk: 3, markings: 'avenue', elevated: true },
};

// --- Roads -------------------------------------------------------------------
// { name, type, pts: [{x,z}...], oneway?: bool, bridge?: {deck: metres above water} }
// Roads that cross are split into graph edges automatically by world/roads.js.
export const ROADS = [
  // ---------------- Back Bay (east–west) ----------------
  { name: 'Storrow Drive', type: 'highway', pts: line([-1720, 215], [-420, 215], [-300, 300], [-250, 420], [-190, 520]) },
  { name: 'Beacon Street', type: 'street', pts: line([-1450, 165], [-160, 165], [60, 170], [200, 175]) },
  { name: 'Marlborough Street', type: 'street', pts: line([-1200, 115], [-400, 115]) },
  { name: 'Commonwealth Avenue', type: 'boulevard', pts: line([-1720, 60], [-1460, 70], [-400, 60]) },
  { name: 'Newbury Street', type: 'street', pts: line([-1200, -40], [-400, -40]) },
  { name: 'Boylston Street', type: 'avenue', pts: line([-1500, -140], [-160, -140], [170, -140]) },
  { name: 'St James Avenue', type: 'street', pts: line([-1000, -250], [-400, -250]) },
  { name: 'Columbus Avenue', type: 'avenue', pts: line([-1200, -360], [-400, -330], [200, -300]) },
  { name: 'Huntington Avenue', type: 'avenue', pts: line([-700, -250], [-900, -330], [-1250, -470]) },

  // ---------------- Back Bay (north–south, alphabetical) ----------------
  { name: 'Arlington Street', type: 'avenue', pts: line([-400, -330], [-400, 215]) },
  { name: 'Berkeley Street', type: 'street', pts: line([-500, -330], [-500, 215]) },
  { name: 'Clarendon Street', type: 'street', pts: line([-600, -330], [-600, 215]) },
  { name: 'Dartmouth Street', type: 'street', pts: line([-700, -330], [-700, 215]) },
  { name: 'Exeter Street', type: 'street', pts: line([-800, -250], [-800, 215]) },
  { name: 'Fairfield Street', type: 'street', pts: line([-900, -140], [-900, 215]) },
  { name: 'Gloucester Street', type: 'street', pts: line([-1000, -140], [-1000, 215]) },
  { name: 'Hereford Street', type: 'street', pts: line([-1100, -140], [-1100, 215]) },
  { name: 'Massachusetts Avenue', type: 'avenue', pts: line([-1200, -470], [-1200, 215]) },
  { name: 'Harvard Bridge', type: 'bridge', pts: line([-1200, 215], [-1200, 590]), bridge: { deck: 7 } },

  // ---------------- Kenmore / Fenway ----------------
  { name: 'Brookline Avenue', type: 'avenue', pts: line([-1460, 70], [-1560, -100], [-1640, -330]) },
  { name: 'Lansdowne Street', type: 'street', pts: line([-1560, -100], [-1380, -150], [-1200, -150]) },
  { name: 'Jersey Street', type: 'street', pts: line([-1640, -330], [-1380, -330], [-1200, -330]) },
  { name: 'Ipswich Street', type: 'street', pts: line([-1380, -150], [-1380, -330]) },

  // ---------------- Common / Beacon Hill ----------------
  { name: 'Charles Street', type: 'street', pts: line([-160, -140], [-160, 165], [-170, 300], [-200, 360]) },
  { name: 'Park Street', type: 'street', pts: line([120, 170], [200, 140]) },
  { name: 'Tremont Street', type: 'avenue', pts: line([200, -470], [235, -140], [235, 40], [200, 175], [260, 330], [300, 420]) },
  { name: 'Mount Vernon Street', type: 'lane', pts: line([-160, 230], [180, 230]) },
  { name: 'Pinckney Street', type: 'lane', pts: line([-165, 275], [180, 275]) },
  { name: 'Joy Street', type: 'lane', pts: line([20, 170], [20, 340]) },
  { name: 'Walnut Street', type: 'lane', pts: line([-60, 166], [-60, 340]) },
  { name: 'Bowdoin Street', type: 'lane', pts: line([180, 175], [180, 340]) },
  { name: 'Cambridge Street', type: 'avenue', pts: line([-200, 360], [-170, 340], [260, 330]) },
  { name: 'Longfellow Bridge', type: 'bridge', pts: line([-200, 360], [-330, 470], [-480, 610]), bridge: { deck: 9 } },

  // ---------------- West End / North Station ----------------
  { name: 'Blossom Street', type: 'street', pts: line([-100, 340], [-100, 520]) },
  { name: 'Staniford Street', type: 'street', pts: line([100, 333], [100, 520]) },
  { name: 'Causeway Street', type: 'avenue', pts: line([-190, 520], [100, 520], [300, 500], [520, 470]) },
  { name: 'Leonard P. Zakim Bridge', type: 'bridge', pts: line([180, 505], [190, 600], [200, 700], [210, 830]), bridge: { deck: 14 } },
  { name: 'Charlestown Bridge', type: 'bridge', pts: line([480, 480], [500, 620], [520, 820]), bridge: { deck: 8 } },

  // ---------------- Downtown / Financial District ----------------
  { name: 'Washington Street', type: 'street', pts: line([330, -470], [330, -20], [345, 240], [360, 330]) },
  { name: 'Summer Street', type: 'street', pts: line([235, -20], [330, -20], [520, -60], [720, -170], [950, -250]) },
  { name: 'Essex Street', type: 'street', pts: line([200, -250], [520, -250], [740, -250]) },
  { name: 'Milk Street', type: 'street', pts: line([330, 120], [520, 110], [720, 120], [840, 130]) },
  { name: 'State Street', type: 'avenue', pts: line([345, 240], [520, 240], [700, 250], [880, 250]) },
  { name: 'Congress Street', type: 'avenue', pts: line([520, -250], [520, 240], [470, 340], [430, 470]) },
  { name: 'Devonshire Street', type: 'street', pts: line([430, -20], [430, 240]) },
  { name: 'Federal Street', type: 'street', pts: line([620, -170], [620, 245]) },
  { name: 'Atlantic Avenue', type: 'avenue', pts: line([740, -350], [790, -170], [840, 130], [880, 250], [880, 500], [800, 640], [700, 700]) },
  { name: 'Surface Road', type: 'street', pts: line([700, -350], [740, -170], [780, 100], [800, 250], [800, 420]) },

  // ---------------- Government Center / North End ----------------
  { name: 'Hanover Street', type: 'street', pts: line([470, 340], [560, 420], [680, 530], [790, 640]) },
  { name: 'North Street', type: 'lane', pts: line([560, 330], [700, 400], [880, 430]) },
  { name: 'Salem Street', type: 'lane', pts: line([520, 470], [640, 560], [740, 660]) },
  { name: 'Commercial Street', type: 'street', pts: line([520, 470], [600, 640], [700, 700]) },
  { name: 'Prince Street', type: 'lane', pts: line([600, 640], [680, 530], [800, 500]) },

  // ---------------- Chinatown / South End ----------------
  { name: 'Beach Street', type: 'street', pts: line([330, -330], [520, -330], [700, -350]) },
  { name: 'Harrison Avenue', type: 'street', pts: line([420, -470], [420, -250]) },
  { name: 'Kneeland Street', type: 'street', pts: line([200, -400], [520, -420], [740, -440]) },
  { name: 'Dartmouth Street South', type: 'street', pts: line([-700, -330], [-700, -470]) },
  { name: 'Clarendon Street South', type: 'street', pts: line([-600, -330], [-600, -470]) },
  { name: 'Tremont Street South', type: 'street', pts: line([-1200, -470], [-400, -430], [200, -470]) },

  // ---------------- Seaport ----------------
  { name: 'Seaport Boulevard', type: 'avenue', pts: line([840, 130], [980, -80], [1300, -160]) },
  { name: 'Congress Street Seaport', type: 'avenue', pts: line([950, -250], [1300, -300]) },
  { name: 'D Street', type: 'street', pts: line([1150, -110], [1150, -420]) },
  { name: 'Northern Avenue', type: 'street', pts: line([980, -80], [1060, -380]) },

  // ---------------- Cambridge (north bank) ----------------
  { name: 'Memorial Drive', type: 'highway', pts: line([-1720, 590], [-480, 610], [-380, 700], [-200, 800]) },
  { name: 'Massachusetts Avenue Cambridge', type: 'avenue', pts: line([-1200, 590], [-1200, 900], [-1250, 1100]) },
  { name: 'Main Street', type: 'street', pts: line([-480, 610], [-700, 800], [-1200, 900]) },
  { name: 'Vassar Street', type: 'street', pts: line([-1500, 760], [-700, 760]) },

  // ---------------- Charlestown ----------------
  { name: 'Rutherford Avenue', type: 'avenue', pts: line([210, 830], [100, 950], [0, 1100]) },
  { name: 'Chelsea Street', type: 'street', pts: line([210, 830], [520, 820], [800, 900]) },
  { name: 'Main Street Charlestown', type: 'street', pts: line([210, 830], [240, 960], [300, 1100]) },
  { name: 'Monument Avenue', type: 'street', pts: line([240, 960], [420, 990]) },
];

// --- Districts -----------------------------------------------------------------
// Buildings inside a block take the style of the district containing the block centroid.
// style ids are implemented in world/buildings/styles/*.js
export const DISTRICTS = [
  { id: 'backbay', name: 'Back Bay', style: 'brownstone', floors: [4, 5], poly: poly([-1200, -140], [-400, -140], [-400, 215], [-1200, 215]) },
  { id: 'copley', name: 'Copley Square', style: 'highrise', floors: [8, 40], poly: poly([-1200, -470], [-400, -470], [-400, -140], [-1200, -140]) },
  { id: 'kenmore', name: 'Kenmore', style: 'brick_commercial', floors: [4, 8], poly: poly([-1750, -100], [-1200, -100], [-1200, 215], [-1750, 215]) },
  { id: 'fenway', name: 'Fenway', style: 'brick_commercial', floors: [3, 7], poly: poly([-1750, -500], [-1200, -500], [-1200, -100], [-1750, -100]) },
  { id: 'beaconhill', name: 'Beacon Hill', style: 'federal_brick', floors: [3, 5], poly: poly([-200, 165], [200, 165], [260, 340], [-200, 345]) },
  { id: 'westend', name: 'West End', style: 'midrise_modern', floors: [6, 20], poly: poly([-260, 345], [300, 335], [300, 520], [-200, 530]) },
  { id: 'downtown', name: 'Downtown Crossing', style: 'classic_commercial', floors: [6, 16], poly: poly([235, -330], [520, -330], [520, 240], [345, 240], [235, 40]) },
  { id: 'financial', name: 'Financial District', style: 'skyscraper', floors: [18, 50], poly: poly([520, -250], [800, -250], [880, 250], [520, 245]) },
  { id: 'govcenter', name: 'Government Center', style: 'civic', floors: [4, 12], poly: poly([260, 330], [520, 245], [560, 420], [300, 500]) },
  { id: 'northend', name: 'North End', style: 'tenement', floors: [4, 6], poly: poly([520, 420], [880, 420], [880, 520], [760, 700], [520, 520]) },
  { id: 'chinatown', name: 'Chinatown', style: 'tenement', floors: [4, 9], poly: poly([235, -500], [760, -500], [760, -250], [235, -250]) },
  { id: 'southend', name: 'South End', style: 'brownstone', floors: [3, 5], poly: poly([-1200, -520], [235, -520], [235, -330], [-1200, -330]) },
  { id: 'seaport', name: 'Seaport', style: 'glass_modern', floors: [6, 22], poly: poly([950, -500], [1350, -500], [1350, -60], [950, -60]) },
  { id: 'cambridge', name: 'Cambridge', style: 'campus', floors: [4, 12], poly: poly([-1750, 600], [-480, 620], [-200, 820], [-200, 1150], [-1750, 1150]) },
  { id: 'charlestown', name: 'Charlestown', style: 'federal_brick', floors: [3, 4], poly: poly([-100, 830], [900, 840], [900, 1150], [-100, 1150]) },
];

// --- Parks & plazas -----------------------------------------------------------
export const PARKS = [
  { id: 'common', name: 'Boston Common', kind: 'park', poly: poly([-150, -130], [228, -130], [228, 40], [195, 160], [-150, 160]) },
  { id: 'publicgarden', name: 'Public Garden', kind: 'garden', poly: poly([-392, -132], [-168, -132], [-168, 157], [-392, 157]) },
  { id: 'esplanade', name: 'Charles River Esplanade', kind: 'park', poly: poly([-1720, 225], [-420, 225], [-300, 310], [-262, 260], [-262, 250], [-1720, 250]) },
  { id: 'copleysq', name: 'Copley Square', kind: 'plaza', poly: poly([-692, -244], [-608, -244], [-608, -148], [-692, -148]) },
  { id: 'greenway', name: 'Rose Kennedy Greenway', kind: 'park', poly: poly([745, -160], [775, -160], [795, 240], [792, 410], [770, 410], [765, 240]) },
  { id: 'cityhallplaza', name: 'City Hall Plaza', kind: 'plaza', poly: poly([330, 345], [440, 345], [460, 450], [330, 470]) },
  { id: 'reveremall', name: 'Paul Revere Mall', kind: 'plaza', poly: poly([700, 580], [740, 600], [720, 630], [690, 610]) },
  { id: 'christiansci', name: 'Christian Science Plaza', kind: 'plaza', poly: poly([-1000, -400], [-880, -360], [-860, -260], [-990, -300]) },
  { id: 'bunkerhill', name: 'Bunker Hill Monument Park', kind: 'park', poly: poly([250, 960], [330, 960], [330, 1040], [250, 1040]) },
  { id: 'killian', name: 'Killian Court', kind: 'park', poly: poly([-1020, 615], [-880, 618], [-880, 700], [-1020, 700]) },
];

// --- Water -------------------------------------------------------------------
export const WATER = [
  {
    id: 'charles',
    name: 'Charles River',
    poly: poly(
      [-1750, 252], [-262, 252], [-232, 400], [-150, 540], [50, 590], [400, 600], [650, 640], [900, 680],
      [900, 820], [700, 805], [400, 800], [0, 805], [-250, 805], [-420, 700], [-500, 580], [-1750, 575],
    ),
  },
  {
    id: 'harbor',
    name: 'Boston Harbor',
    poly: poly([900, 680], [900, 520], [905, 260], [880, -60], [935, -60], [940, -560], [1500, -560], [1500, 1200], [900, 1200], [900, 820]),
  },
  { id: 'lagoon', name: 'Public Garden Lagoon', poly: poly([-340, -60], [-300, -85], [-235, -70], [-205, -20], [-215, 40], [-260, 60], [-320, 40], [-350, -10]) },
  { id: 'frogpond', name: 'Frog Pond', poly: poly([20, -30], [55, -40], [75, -15], [60, 15], [25, 15]) },
  { id: 'fortpoint', name: 'Fort Point Channel', poly: poly([880, -60], [935, -60], [940, -560], [895, -560]) },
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
