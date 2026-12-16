// Named camera views used by tools/shot.mjs, critics and the main menu backdrop.
// Every visual agent verifies its work against these exact views so results are comparable.
//
// A view either places the PLAYER (third-person camera follows) or sets a FREE camera.
//   player:  { x, z, heading }              heading in radians, 0 = facing north (-z)
//   vehicle: { x, z, heading, model }       spawn the player inside a vehicle (if vehicles exist)
//   camera:  { pos: [x,y,z], target: [x,y,z], fov? }
//   time:    hour of day (0-24), e.g. 16.5 = 4:30 PM
//   weather: 'clear' | 'cloudy' | 'rain' | 'snow' | 'fog' (optional)
// Coordinates are world metres (see world/mapdata.js — z = -north).

export const VIEWS = {
  // Gameplay-representative third-person views (compare directly with reference street shots)
  spawn: { player: { x: 222, z: -118, heading: 1.13 }, time: 16.2 },
  tremont_sidewalk: { player: { x: 244, z: -60, heading: 0.15 }, time: 15.5 },
  newbury_shops: { player: { x: -547.5, z: 32.2, heading: -1.5708 }, time: 14.8 }, // sun still clears the rooflines; [characters] off the tree line, the nearest trunk behind the camera
  commave_mall: { player: { x: -650, z: -60, heading: -1.5708 }, time: 16.8 },
  beaconhill_lane: { player: { x: -90, z: -230, heading: 1.5708 }, time: 15.0 },
  northend_street: { player: { x: 600, z: -470, heading: -0.8 }, time: 17.0 },
  drive_boylston: { vehicle: { x: -300, z: 145, heading: -1.5708, model: 'sedan', speed: 12 }, time: 16.0, gameplay: { mission: 'job_sals', step: 1, seed: 7, timeLeft: 104 } },
  night_newbury: { player: { x: -560, z: 33, heading: -1.5708 }, time: 21.0 },

  // Landmark / postcard views (free camera)
  statehouse: { camera: { pos: [40, 4, -40], target: [60, 22, -195] }, time: 16.5 },
  public_garden: { camera: { pos: [-330, 6, 70], target: [-260, 2, -20] }, time: 16.8 },
  copley: { camera: { pos: [-660, 3, 128], target: [-615, 22, 205] }, time: 16.0 },
  downtown_skyline: { camera: { pos: [160, 30, 140], target: [650, 80, -100] }, time: 17.6 },
  zakim_sunset: { camera: { pos: [-30, 6, -560], target: [200, 40, -680] }, time: 18.4 },
  fenway: { camera: { pos: [-1380, 6, 60], target: [-1470, 15, 240] }, time: 19.0 },
  harbor: { camera: { pos: [1020, 6, -150], target: [880, 30, -320] }, time: 14.0 }, // [atmosphere] early afternoon: the sun side-lights the warehouse front
  aerial: { camera: { pos: [-200, 320, 520], target: [200, 0, -150] }, time: 15.5 },
  night_skyline: { camera: { pos: [-560, 25, -420], target: [400, 60, -150] }, time: 21.5 },
  menu: { camera: { pos: [-420, 6, -430], target: [-890, 26, -262], fov: 50 }, time: 17.7 }, // up the Charles into the sun

  // Specialist-owned extra views: add yours ONLY inside your own section (keeps merges clean).
  // [layout] views
  layout_crosswalk: { camera: { pos: [-429, 1.7, 151], target: [-398, 0.4, 139.5], fov: 62 }, time: 15.8 },
  layout_curb_close: { camera: { pos: [-428.8, 1.6, 135.3], target: [-435.6, 0.45, 132.0], fov: 56 }, time: 15.8 },
  layout_curb_drive: { camera: { pos: [-452, 2.4, 143.4], target: [-478, 0.2, 147.3], fov: 62 }, time: 15.8 },
  layout_treepit_close: { camera: { pos: [-428.6, 1.55, 151.7], target: [-431.75, 0.05, 148.95], fov: 60 }, time: 15.8 },
  layout_beacon_check: { camera: { pos: [80.4, 1.45, -231.6], target: [77.9, 0.1, -235.0], fov: 60 }, time: 16.3 },
  layout_common_check: { camera: { pos: [163, 1.7, -14], target: [140, 0.2, 5], fov: 62 }, time: 16.3 },
  layout_edging_close: { camera: { pos: [225.6, 1.55, -115.8], target: [220.4, 0.1, -119.6], fov: 60 }, time: 16.2 },
  layout_esplanade: { camera: { pos: [-620, 1.8, -233], target: [-760, 0.4, -246], fov: 62 }, time: 17.2 },
  layout_storrow: { camera: { pos: [-700, 2.3, -214], target: [-800, 0.6, -236], fov: 62 }, time: 16.4 },
  layout_frogpond: { camera: { pos: [100, 3.5, 32], target: [45, 0.2, 10], fov: 58 }, time: 16.2 },
  layout_longfellow: { camera: { pos: [-292, 14, -424], target: [-420, 9, -556], fov: 58 }, time: 16.4 },
  layout_bridge: { camera: { pos: [-1182, 5.5, -238], target: [-1200, 6, -430], fov: 60 }, time: 17.0 },
  layout_aerial_backbay: { camera: { pos: [-520, 140, 300], target: [-420, 0, 40] }, time: 15.0 },
  // westward extension: the E branch at Northeastern (Forsyth St stop), the B branch at BU Central,
  // the Brighton Ave split at Packard's Corner, and an overview from above the Charles
  huntington_northeastern: { camera: { pos: [-1194, 5.5, 462], target: [-1238, 0.5, 628], fov: 60 }, time: 16.2 },
  commave_bu: { camera: { pos: [-1628, 5, -71], target: [-1790, 1, -104], fov: 60 }, time: 16.4 },
  packards_corner: { camera: { pos: [-2392, 7, -464], target: [-2512, 1.5, -490], fov: 62 }, time: 16.0 },
  layout_west_aerial: { camera: { pos: [-1500, 520, 350], target: [-2220, 0, -605], fov: 55 }, time: 15.5 }, // pitched up to show the hills and some sky
  // phase 2: Harvard Square (kiosk island), inside Harvard Yard (Widener steps), Baker Library across
  // Baker Lawn, the Anderson Memorial Bridge from the river downstream, and an overview of Cambridge
  harvard_square: { camera: { pos: [-1792, 5.5, -1590], target: [-1870, 3, -1662], fov: 60 }, time: 16.2 },
  harvard_yard: { camera: { pos: [-1785, 3, -1700], target: [-1745, 6, -1625], fov: 60 }, time: 16.0 },
  hbs_baker: { camera: { pos: [-2088, 3.5, -1185], target: [-2121, 8, -1262], fov: 58 }, time: 16.4 },
  anderson_bridge: { camera: { pos: [-2020, 5, -1408], target: [-2105, 3, -1438], fov: 58 }, time: 16.6 },
  layout_harvard_aerial: { camera: { pos: [-1550, 520, -800], target: [-2279, 0, -1748], fov: 55 }, time: 15.5 },
  // the river houses from the Weeks Footbridge, Cambridgeport along Magazine Street, and Western Avenue
  // running down to the Western Avenue Bridge
  layout_river_houses: { camera: { pos: [-1866, 6, -1316], target: [-1880, 10, -1440], fov: 60 }, time: 16.5 },
  layout_cambridgeport: { camera: { pos: [-1604, 2.4, -814], target: [-1510, 3, -905], fov: 60 }, time: 16.2 },
  layout_western_ave: { camera: { pos: [-1640, 4, -1061], target: [-1800, 3, -1040], fov: 60 }, time: 16.6 },
  // [/layout]
  // [buildings] views
  // level, street-height cameras with a natural focal length
  bld_beaconhill_facade: { camera: { pos: [100, 1.7, -279.4], target: [124, 4.8, -270], fov: 50 }, time: 15.5 },
  bld_fidi_canyon: { camera: { pos: [620, 1.8, -62], target: [621, 10, 40], fov: 52 }, time: 16.0 },
  bld_newbury_storefronts: { camera: { pos: [-671, 1.7, 33.4], target: [-648, 3.2, 29.6], fov: 50 }, time: 16.5 },
  bld_newbury_clarendon: { camera: { pos: [-555, 1.7, 41], target: [-595, 5, 33], fov: 50 }, time: 16.0 },
  bld_common_statehouse: { camera: { pos: [155, 1.7, -95], target: [75, 22, -203], fov: 50 }, time: 16.6 },
  // westward district style demos (temporary: these views add demo lots far west of the map)
  bld_demo_allston: { camera: { pos: [-3530, 1.7, 3], target: [-3555, 5, -13], fov: 55 }, time: 16.0 },
  bld_demo_brighton: { camera: { pos: [-3562, 1.7, -4], target: [-3538, 3.5, 9], fov: 55 }, time: 16.0 },
  bld_demo_bu: { camera: { pos: [-3448, 1.7, 2], target: [-3475, 6, -12], fov: 55 }, time: 16.0 },
  bld_demo_harvard: { camera: { pos: [-3492, 1.7, -3], target: [-3465, 5, 9], fov: 55 }, time: 16.0 },
  bld_demo_campus: { camera: { pos: [-3362, 1.7, 3], target: [-3392, 10, -9], fov: 55 }, time: 16.0 },
  bld_demo_tower: { camera: { pos: [-3406, 1.7, -6], target: [-3396, 22, 12], fov: 62 }, time: 16.0 },
  bld_demo_georgian: { camera: { pos: [-3314, 1.7, 2], target: [-3330, 8, -12], fov: 55 }, time: 16.0 },
  bld_demo_aerial: { camera: { pos: [-3436, 82, 118], target: [-3439, 0, -6], fov: 60 }, time: 16.0 },
  // [/buildings]
  // [landmarks] views
  lm_statehouse_close: { camera: { pos: [28, 4.2, -163], target: [80, 17, -203], fov: 56 }, time: 15.0 }, // three-quarter from Beacon St: east wing, stair, fence and lawn
  lm_bandstand: { camera: { pos: [122, 3.6, 106], target: [155, 5.5, 95], fov: 50 }, time: 16.5 },
  lm_statehouse_night: { camera: { pos: [40, 6, -120], target: [75, 24, -200], fov: 55 }, time: 21.2 },
  lm_zakim_close: { camera: { pos: [118, 6, -556], target: [200, 40, -690], fov: 60 }, time: 16.8 },
  lm_zakim_dusk: { camera: { pos: [96, 9, -548], target: [200, 44, -700], fov: 58 }, time: 18.1 },
  lm_zakim_north: { camera: { pos: [100, 5, -790], target: [219, 38, -704.7], fov: 55 }, time: 17.7 }, // from the Charlestown bank: both towers, arena and downtown behind
  lm_zakim_night: { camera: { pos: [100, 5, -790], target: [219, 38, -704.7], fov: 55 }, time: 21.0 },
  lm_fenway_inside: { camera: { pos: [-1527.6, 14, 298.8], target: [-1487, 8, 187], fov: 62 }, time: 19.1 },
  lm_fenway_aerial: { camera: { pos: [-1318.4, 95, 342.6], target: [-1483.7, 0, 251.4], fov: 55 }, time: 17.0 },
  lm_kenmore: { camera: { pos: [-1470, 3, -62], target: [-1405, 34, -122], fov: 55 }, time: 19.4 },
  lm_customhouse: { camera: { pos: [678, 3, -152], target: [735, 85, -212], fov: 62 }, time: 16.8 },
  lm_oldnorth: { camera: { pos: [691.3, 2.2, -583], target: [737.2, 21, -630.4], fov: 55 }, time: 16.5 }, // from Fleet St across the Paul Revere Mall: statue, sunlit nave, steeple
  lm_hancock: { camera: { pos: [-612, 2, 232], target: [-550, 140, 292], fov: 62 }, time: 16.0 },
  lm_hancock_copley: { camera: { pos: [-715, 20, 188], target: [-621.2, 66.5, 222.6], fov: 64 }, time: 16.0 }, // over Copley Square from the west: Trinity's west front, the glass tower's notched end and acute corner behind
  lm_pru: { camera: { pos: [-1110, 38, 330], target: [-983.7, 93, 216.3], fov: 54 }, time: 16.4 }, // raised over Huntington Ave, near level: the Mother Church dome and bell tower before the whole tower
  lm_bpl: { camera: { pos: [-668, 3, 168], target: [-750, 13, 196], fov: 58 }, time: 16.2 },
  lm_faneuil: { camera: { pos: [478, 4, -322], target: [560, 14, -293], fov: 62 }, time: 16.6 },
  lm_trinity: { camera: { pos: [-700, 3, 160], target: [-634, 24, 200], fov: 60 }, time: 16.3 },
  lm_longfellow: { camera: { pos: [-312, 11.5, -446], target: [-356, 17, -494], fov: 58 }, time: 17.0 },
  lm_bunkerhill: { camera: { pos: [252, 3, -948], target: [300, 42, -1010], fov: 60 }, time: 16.8 },
  lm_constitution: { camera: { pos: [748, 4, -728], target: [720, 18, -790], fov: 60 }, time: 17.2 },
  lm_mitdome: { camera: { pos: [-975, 5, -658], target: [-946, 22.5, -712], fov: 55 }, time: 16.5 }, // Killian Court from the southwest: portico, frieze, furnished court
  lm_oldstatehouse: { camera: { pos: [362, 3, -236], target: [314, 15, -240], fov: 60 }, time: 16.0 },
  lm_southstation: { camera: { pos: [768, 3, 212], target: [810, 17, 258], fov: 62 }, time: 16.2 },
  lm_acorn: { camera: { pos: [-142, 1.7, -199], target: [-100, 5, -199], fov: 62 }, time: 15.5 },
  lm_chinatown: { camera: { pos: [722, 2.2, 355.5], target: [690, 7.5, 354], fov: 60 }, time: 20.8 },
  lm_swanboats: { camera: { pos: [-248, 3, 72], target: [-263, 0, 38], fov: 60 }, time: 15.8 },
  lm_ica: { camera: { pos: [1112, 4, -2], target: [1080, 13, 58], fov: 62 }, time: 16.6 },
  lm_csplaza: { camera: { pos: [-999, 26, 322.2], target: [-1044.1, 24, 261.5], fov: 62 }, time: 16.2 },
  lm_cityhall: { camera: { pos: [378, 3, -345], target: [390, 20, -418], fov: 62 }, time: 16.4 },
  lm_marshchapel: { camera: { pos: [-1732.8, 10.5, -85.7], target: [-1712.1, 12.5, -145.1], fov: 48 }, time: 13.0 }, // across Comm Ave from above the catenary, so no pole or wire crosses the front
  lm_marshchapel_street: { camera: { pos: [-1708.0, 1.7, -106.3], target: [-1715.7, 8, -136.6], fov: 62 }, time: 13.0 }, // plaza edge, chapel portal
  lm_mfa: { camera: { pos: [-1384.4, 3.2, 801.4], target: [-1383.5, 11, 718.6], fov: 48 }, time: 11.0 }, // across Huntington
  lm_mfa_street: { camera: { pos: [-1382.3, 1.7, 758.8], target: [-1382.3, 12.2, 729.3], fov: 64 }, time: 11.0 }, // forecourt from the sidewalk, dome in frame
  lm_neu: { camera: { pos: [-1272.3, 3.2, 651.8], target: [-1231.0, 10, 687.1], fov: 46 }, time: 16.8 }, // across Huntington
  lm_neu_street: { camera: { pos: [-1236.9, 1.7, 660.6], target: [-1237.4, 7, 684.3], fov: 62 }, time: 16.8 }, // along the terrace from the sidewalk
  lm_widener: { camera: { pos: [-1784, 4.5, -1661], target: [-1733, 18.5, -1652], fov: 62 }, time: 15.6 }, // across Tercentenary Theatre from the west: Widener's portico right, Memorial Church and its steeple left
  lm_masshall: { camera: { pos: [-1792, 1.8, -1686], target: [-1822.5, 7, -1699.8], fov: 60 }, time: 15.6 }, // Old Yard side, three-quarter from the south
  lm_hsqkiosk: { camera: { pos: [-1870.7, 1.7, -1645.8], target: [-1864.2, 2.9, -1657.1], fov: 60 }, time: 16.2 }, // the kiosk on its island
  lm_baker: { camera: { pos: [-2128.7, 1.8, -1239.6], target: [-2119.9, 11, -1265.3], fov: 62 }, time: 16.4 }, // across the lawn: portico and cupola
  lm_stadium: { camera: { pos: [-2334.8, 14, -1405.9], target: [-2301.9, 5, -1344.2], fov: 62 }, time: 16.6 }, // raised over the open end of the U
  // [/landmarks]
  // [atmosphere] views
  // sunset up the Charles basin, facing the sun (proposed main-menu backdrop)
  menu_sunset: { camera: { pos: [-420, 6, -430], target: [-890, 26, -262], fov: 50 }, time: 17.7 },
  rain_newbury: { player: { x: -560, z: 33, heading: -1.5708 }, time: 16.8, weather: 'rain' },
  atmo_newbury_ginkgo: { player: { x: -560, z: 33, heading: -1.5708 }, time: 14.8 },
  // [/atmosphere]
  // [characters] views
  char_closeup: { player: { x: 222, z: -118, heading: 1.13 }, camera: { pos: [219.86, 1.62, -117.62], target: [222, 1.3, -118], fov: 40 }, time: 16.4 },
  char_full: { player: { x: 222, z: -118, heading: 1.13 }, camera: { pos: [218.6, 1.3, -117.3], target: [222, 0.92, -118], fov: 45 }, time: 16.4 },
  char_crowd: { player: { x: 244, z: -60, heading: 0.15 }, time: 16.3, characters: { stage: 'crowd' } },
  char_lineup: { player: { x: 222, z: -118, heading: 1.13 }, camera: { pos: [245.3, 1.45, 60.2], target: [245.3, 1.05, 54], fov: 42 }, time: 16.4, characters: { stage: 'lineup' } },
  char_debug: { player: { x: 222, z: -118, heading: 1.13 }, camera: { pos: [245.3, 1.3, 57.6], target: [245.3, 1.05, 54], fov: 42 }, time: 16.4, characters: { stage: 'lineup', cast: [['business', 'm', 'none', 0, 'm_overcoat', 0], ['business', 'm', 'phone', 0, 'm_overcoat', 0], ['business', 'm', 'none', 512, 'm_overcoat', 0], ['business', 'm', 'phone', 0, 'm_jacket', 0]] } },
  char_walk: { player: { x: -566, z: 32.2, heading: -1.5708 }, time: 15.8, characters: { stage: 'street', move: 'walk' } },
  char_sprint: { player: { x: -660, z: 32.2, heading: -1.5708 }, time: 15.8, characters: { stage: 'street', move: 'sprint' } },
  char_jogger: { player: { x: 244, z: -40, heading: 0.15 }, time: 16.6, characters: { stage: 'jogger' } },
  char_cafe: { player: { x: -560, z: 33, heading: -1.5708 }, time: 16.2, characters: { stage: 'cafe' } },
  // review sheets: idle stances (front / side / back) and near-LOD crowd faces
  char_idles: { player: { x: 222, z: -118, heading: 1.13 }, camera: { pos: [245.3, 1.25, 58.6], target: [245.3, 0.95, 54], fov: 42 }, time: 16.4, characters: { stage: 'lineup', cast: [['casual', 'm', 'pockets', 0, 'm_puffer'], ['business', 'm', 'behind', 0, 'm_overcoat'], ['casual', 'f', 'crossed', 0, 'f_jacket'], ['tourist', 'm', 'crossed', 0, 'm_sweater'], ['casual', 'f', 'pockets', 0, 'f_overcoat'], ['student', 'm', 'behind', 0, 'm_hoodie']] } },
  char_idles_side: { player: { x: 222, z: -118, heading: 1.13 }, camera: { pos: [245.3, 1.25, 58.6], target: [245.3, 0.95, 54], fov: 42 }, time: 16.4, characters: { stage: 'lineup', cast: [['casual', 'm', 'pockets', 0, 'm_puffer'], ['business', 'm', 'behind', 0, 'm_overcoat'], ['casual', 'f', 'crossed', 0, 'f_jacket'], ['tourist', 'm', 'crossed', 0, 'm_sweater'], ['casual', 'f', 'pockets', 0, 'f_overcoat'], ['student', 'm', 'behind', 0, 'm_hoodie']], turn: 1.5708 } },
  char_idles_back: { player: { x: 222, z: -118, heading: 1.13 }, camera: { pos: [245.3, 1.25, 58.6], target: [245.3, 0.95, 54], fov: 42 }, time: 16.4, characters: { stage: 'lineup', cast: [['casual', 'm', 'pockets', 0, 'm_puffer'], ['business', 'm', 'behind', 0, 'm_overcoat'], ['casual', 'f', 'crossed', 0, 'f_jacket'], ['tourist', 'm', 'crossed', 0, 'm_sweater'], ['casual', 'f', 'pockets', 0, 'f_overcoat'], ['student', 'm', 'behind', 0, 'm_hoodie']], turn: 3.1416 } },
  char_player_back: { player: { x: 222, z: -118, heading: 1.13 }, camera: { pos: [224.9, 1.45, -116.63], target: [222, 0.95, -118], fov: 40 }, time: 16.4 },
  char_boylston: { player: { x: 120, z: 150.5, heading: 1.5708 }, time: 16.0 }, // Theatre District sidewalk at 4 pm
  char_faces: { player: { x: 222, z: -118, heading: 1.13 }, camera: { pos: [245.3, 1.58, 55.9], target: [245.3, 1.5, 54], fov: 40 }, time: 16.4, characters: { stage: 'lineup' } },
  // [/characters]
  // [vehicles] views
  // 3 m up the kerb from the meters / bike racks so no post stands behind the hood; tight to the kerb
  // kerb edge is straight at z 148.0 here: kerb-side tyres sit 0.13 m off it, car parallel
  // classic 3/4 front from the sidewalk: the kerb runs through the foreground parallel to the car
  // parked in the Charles Street parking lane along the Public Garden (Boylston has no kerb parking)
  car_closeup: { vehicle: { x: -164.3, z: 84, heading: 3.1416, model: 'sedan' }, camera: { pos: [-168.0, 1.08, 88.45], target: [-164.55, 0.62, 84.25], fov: 40 }, time: 17.2 },
  traffic_boylston: { camera: { pos: [-560, 1.55, 140.0], target: [-470, 0.9, 141.2], fov: 55 }, time: 16.4 },
  traffic_dusk: { camera: { pos: [-560, 1.55, 140.0], target: [-470, 0.9, 141.2], fov: 55 }, time: 18.25 },
  duck_boat: { vehicle: { x: -820, z: -300, heading: 1.2, model: 'duck' }, camera: { pos: [-825.9, 3.0, -309.8], target: [-821.5, 1.3, -300.5], fov: 50 }, time: 16.8 },
  // [/vehicles]
  // [streetprops] views
  props_corner: { camera: { pos: [-389, 1.7, 166], target: [-404, 3.6, 139], fov: 58 }, time: 13.2 },
  props_newbury: { camera: { pos: [-688, 1.65, 52], target: [-705, 1.6, 44], fov: 58 }, time: 16.6 },
  props_common: { camera: { pos: [186.5, 1.7, -134.5], target: [195, 2.1, -126.5], fov: 58 }, time: 16.2 },
  props_night: { camera: { pos: [-389, 1.7, 166], target: [-404, 3.6, 139], fov: 58 }, time: 21.2 },
  // [/streetprops]
  // [ui] views (title-screen postcard shots; the title animates between these)
  menu_backbay: { camera: { pos: [-900, 4.3, -326], target: [-736, 85, 221], fov: 46 }, time: 17.3 },
  menu_statehouse: { camera: { pos: [52, 4.3, -27], target: [60, 22, -195], fov: 50 }, time: 16.6 },
  menu_harbor: { camera: { pos: [1058, 7.7, -137], target: [810, 56, -287], fov: 46 }, time: 17.1 },
  menu_zakim: { camera: { pos: [-5, 5.2, -766], target: [417, 63, -694], fov: 50 }, time: 18.75 },
  menu_longfellow: { camera: { pos: [-466, 4.7, -518], target: [-155, 39, -328], fov: 48 }, time: 17.5 },
  // [/ui]
  // [gameplay] views
  gp_meet: {
    player: { x: 203, z: -124, heading: 2.71 }, time: 16.2,
    gameplay: { mission: 'welcome_home', step: 0, say: [['Dot (on the phone)', "Hon? It's Dot. You out of Park Street yet? Ten years — I can't believe it."]] },
  },
  // walking up to Dot (on the phone) on the Frog Pond path; the objective ring sits at her feet
  gp_marker: { player: { x: 89.8, z: 5.8, heading: 0.68 }, time: 16.4, gameplay: { mission: 'welcome_home', step: 0 } },
  gp_drive: {
    vehicle: { x: 241, z: -12, heading: 0, model: 'sedan', speed: 12 }, player: { x: 241, z: -12, heading: 0 }, time: 16.8,
    gameplay: { mission: 'back_bay', step: 1, say: [['Dot', "Left on Boylston. And use your blinker, this isn't a demolition derby."]] },
  },
  gp_trail: {
    player: { x: 96, z: -161, heading: -1.33 }, time: 16.6,
    gameplay: { mission: 'freedom_trail', step: 4, say: [['Dot', "That dome is real gold leaf. They painted it gray during the war so bombers couldn't find it. Best disguise in Boston history."]] },
  },
  gp_coffee: { player: { x: 242.5, z: 2, heading: -1.57 }, time: 16.4, gameplay: { mission: 'coffee_run', step: 0, shopMenu: 'tremont_coffee' } },
  gp_transit: { player: { x: 202, z: -127, heading: 2.4 }, time: 16.4, gameplay: { transitMenu: 'park_street' } },
  gp_race: {
    vehicle: { x: -222.5, z: -352.1, heading: 2.726, model: 'hatch', speed: 22 }, player: { x: -222.5, z: -352.1, heading: 2.726 }, time: 17.4,
    gameplay: { mission: 'storrow_sprint', step: 3, raceClock: 8.5, clearDialogue: true },
  },
  gp_duck: {
    player: { x: -80, z: -532, heading: 0 }, time: 17.8,
    gameplay: { mission: 'duck_tour', step: 1, rideAt: 0.36, clearDialogue: true, say: [['Dot', 'Coming up on the Longfellow Bridge. See the towers? Everybody calls them the salt and pepper shakers.']] },
  },
  gp_medallion: {
    // play camera with the HUD: the player has just stepped past a bronze trail plaque (medal_30)
    // set in a granite stone in Mount Vernon Street's brick sidewalk; it sits in the foreground,
    // between camera and player, with the pickup prompt pinned above it
    player: { x: -108.3, z: -235.02, heading: 1.5708 }, time: 15.0,
    gameplay: {},
  },
  // [/gameplay]
  // [geodata] views (bridge re-aims: ground-level approaches at driver eye height, plus aerials)
  geo_harvard_south: { camera: { pos: [-1196, 1.5, -185], target: [-1149, 5, -417], fov: 60 }, time: 16.0 },
  geo_harvard_north: { camera: { pos: [-1093, 1.5, -640], target: [-1148, 5, -419], fov: 60 }, time: 16.0 },
  geo_charlestown_south: { camera: { pos: [478, 1.5, -470], target: [497, 4, -680], fov: 60 }, time: 16.0 },
  geo_charlestown_north: { camera: { pos: [282, 1.5, -862], target: [430, 5, -757], fov: 60 }, time: 16.0 },
  geo_charlestown_aerial: { camera: { pos: [640, 190, -470], target: [400, 0, -760], fov: 55 }, time: 15.5 },
  geo_harvard_aerial: { camera: { pos: [-980, 230, -290], target: [-1150, 0, -560], fov: 55 }, time: 15.5 },
  geo_zakim_south: { camera: { pos: [180, 1.6, -318], target: [190, 7, -520], fov: 60 }, time: 16.0 },
  geo_zakim_causeway: { camera: { pos: [140, 1.6, -519], target: [240, 5, -506], fov: 60 }, time: 16.0 },
  geo_zakim_north: { camera: { pos: [85, 1.6, -990], target: [190, 6, -850], fov: 60 }, time: 16.0 },
  geo_zakim_aerial: { camera: { pos: [520, 300, -560], target: [170, 0, -640], fov: 60 }, time: 15.5 },
  // [/geodata]
  // [transit] views (surface Green Line, E branch on Huntington Ave; staged trains via view.transit;
  // transit.cam re-places the camera relative to a stop mark / the portal on whatever alignment the
  // line is laid, the fixed camera is the fallback; transit.layout { cam, trains } replaces both on
  // the layout alignment, which runs south-west from the Columbus Ave portal: its shots look back
  // north-east, sun behind)
  transit_huntington: { camera: { pos: [-999.1, 1.7, 314.5], target: [-1030, 1.8, 312.7], fov: 60 }, time: 16.2, transit: { cam: { line: 'E', route: 'in', stop: 'Northeastern', eye: [7.96, 11.9, 1.62], look: [-22.06, 1.2, 1.7], fov: 60 }, trains: [{ line: 'E', route: 'in', stop: 'Northeastern', state: 'dwell', t: 7 }], layout: { cam: { line: 'E', route: 'out', stop: 'Northeastern', eye: [9, 3.9, 1.95], look: [-22, 1.5, 2.3], fov: 62 }, trains: [{ line: 'E', route: 'out', stop: 'Northeastern', state: 'dwell', t: 7 }, { line: 'E', route: 'in', stop: 'Northeastern', state: 'dwell', t: 4 }] } } },
  transit_closeup: { camera: { pos: [-997.5, 1.6, 310.2], target: [-1006.2, 1.9, 309.7], fov: 50 }, time: 17.4, transit: { cam: { line: 'E', route: 'in', stop: 'Northeastern', eye: [7.2, 3.4, 1.62], look: [-0.6, 1.35, 1.95], fov: 50 }, trains: [{ line: 'E', route: 'in', stop: 'Northeastern', state: 'dwell', t: 2 }], layout: { cam: { line: 'E', route: 'out', stop: 'Northeastern', eye: [-0.5, 5.0, 1.92], look: [-18, 2.0, 1.95], fov: 50 }, trains: [{ line: 'E', route: 'out', stop: 'Northeastern', before: 13, v: 3 }] } } },
  transit_wire: { camera: { pos: [-1014.4, 1.6, 299.0], target: [-957.4, 5.5, 298.9], fov: 60 }, time: 16.2, transit: { cam: { line: 'E', route: 'in', stop: 'Northeastern', eye: [-4.18, -10.55, 1.4], look: [51.84, 0, 5.5], fov: 60 }, trains: [{ line: 'E', route: 'in', stop: 'Northeastern', before: -31.9, v: 7 }], layout: { cam: { line: 'E', route: 'in', stop: 'Northeastern', eye: [-4.18, -7.2, 1.4], look: [51.84, 0, 5.5], fov: 60 } } } },
  transit_portal: { camera: { pos: [-974.0, 4.6, 308.3], target: [-908.6, -3.2, 289.2], fov: 56 }, time: 16.2, transit: { cam: { line: 'E', route: 'out', mouth: 0, eye: [91.78, -6.13, 4.4], look: [23.97, 0.43, -3.2], fov: 56 }, trains: [{ line: 'E', route: 'out', mouth: 47.7, v: 5 }], layout: { cam: { line: 'E', route: 'out', mouth: 0, eye: [40, 9.5, 6.0], look: [0, 0, -3], fov: 56 }, trains: [{ line: 'E', route: 'out', mouth: 24, v: 5 }] } } },
  transit_stop: { camera: { pos: [-1007.7, 2.12, 307.4], target: [-1037.3, 2.0, 314.0], fov: 60 }, time: 16.6, transit: { cam: { line: 'E', route: 'out', stop: 'Northeastern', eye: [-50.83, 1.04, 1.92], look: [-20.52, 0.09, 1.8], fov: 60 }, trains: [{ line: 'E', route: 'out', stop: 'Northeastern', state: 'dwell', t: 6 }], layout: { cam: { line: 'E', route: 'out', stop: 'Northeastern', eye: [0.5, 5.6, 1.8], look: [-36, 3.0, 1.5], fov: 58 }, trains: [{ line: 'E', route: 'out', stop: 'Northeastern', state: 'dwell', t: 6 }] } } },
  transit_aerial: { camera: { pos: [-930, 48, 352], target: [-1015, 0, 303], fov: 55 }, time: 15.5, transit: { cam: { line: 'E', route: 'out', stop: 'Northeastern', eye: [-118.84, -57.28, 48], look: [-44.48, 6.73, -0.2], fov: 55 }, layout: { cam: { line: 'E', route: 'out', stop: 'Northeastern', eye: [60, 30, 26], look: [-5, -2, 0], fov: 55 }, trains: [{ line: 'E', route: 'out', stop: 'Northeastern', state: 'dwell', t: 7 }, { line: 'E', route: 'in', stop: 'Northeastern', state: 'dwell', t: 7 }] } } },
  // [/transit]
};

export const DEFAULT_SHOT_VIEWS = ['spawn', 'newbury_shops', 'statehouse', 'downtown_skyline', 'drive_boylston', 'night_newbury'];
