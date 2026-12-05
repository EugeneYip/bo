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
  newbury_shops: { player: { x: -560, z: 33, heading: -1.5708 }, time: 16.5 },
  commave_mall: { player: { x: -650, z: -60, heading: -1.5708 }, time: 16.8 },
  beaconhill_lane: { player: { x: -90, z: -230, heading: 1.5708 }, time: 15.0 },
  northend_street: { player: { x: 600, z: -470, heading: -0.8 }, time: 17.0 },
  drive_boylston: { vehicle: { x: -300, z: 145, heading: -1.5708, model: 'sedan' }, time: 16.0 },
  night_newbury: { player: { x: -560, z: 33, heading: -1.5708 }, time: 21.0 },

  // Landmark / postcard views (free camera)
  statehouse: { camera: { pos: [40, 4, -40], target: [60, 22, -195] }, time: 16.5 },
  public_garden: { camera: { pos: [-330, 6, 70], target: [-260, 2, -20] }, time: 16.8 },
  copley: { camera: { pos: [-660, 3, 128], target: [-615, 22, 205] }, time: 16.0 },
  downtown_skyline: { camera: { pos: [160, 30, 140], target: [650, 80, -100] }, time: 17.6 },
  zakim_sunset: { camera: { pos: [-30, 6, -560], target: [200, 40, -680] }, time: 18.4 },
  fenway: { camera: { pos: [-1380, 6, 60], target: [-1470, 15, 240] }, time: 19.0 },
  harbor: { camera: { pos: [1020, 6, -150], target: [880, 30, -320] }, time: 17.2 },
  aerial: { camera: { pos: [-200, 320, 520], target: [200, 0, -150] }, time: 15.5 },
  night_skyline: { camera: { pos: [-560, 25, -420], target: [400, 60, -150] }, time: 21.5 },
  menu: { camera: { pos: [-60, 8, -520], target: [200, 60, -700] }, time: 17.7 },

  // Specialist-owned extra views: add yours ONLY inside your own section (keeps merges clean).
  // [layout] views
  layout_crosswalk: { camera: { pos: [-414, 2.2, 124], target: [-399, 0, 141], fov: 60 }, time: 15.8 },
  layout_esplanade: { camera: { pos: [-620, 1.8, -233], target: [-760, 0.4, -246], fov: 62 }, time: 17.2 },
  layout_bridge: { camera: { pos: [-1182, 5.5, -238], target: [-1200, 6, -430], fov: 60 }, time: 17.0 },
  layout_aerial_backbay: { camera: { pos: [-520, 140, 300], target: [-420, 0, 40] }, time: 15.0 },
  // [/layout]
  // [buildings] views
  // [/buildings]
  // [landmarks] views
  // [/landmarks]
  // [atmosphere] views
  rain_newbury: { player: { x: -560, z: 33, heading: -1.5708 }, time: 16.8, weather: 'rain' },
  // [/atmosphere]
  // [characters] views
  // [/characters]
  // [vehicles] views
  // [/vehicles]
  // [streetprops] views
  props_corner: { camera: { pos: [-389, 1.7, 166], target: [-404, 3.6, 139], fov: 58 }, time: 13.2 },
  props_newbury: { camera: { pos: [-688, 1.65, 52], target: [-705, 1.6, 44], fov: 58 }, time: 16.6 },
  props_common: { camera: { pos: [186.5, 1.7, -134.5], target: [195, 2.1, -126.5], fov: 58 }, time: 16.2 },
  props_night: { camera: { pos: [-389, 1.7, 166], target: [-404, 3.6, 139], fov: 58 }, time: 21.2 },
  // [/streetprops]
  // [ui] views (title-screen postcard shots; the title animates between these)
  menu_backbay: { camera: { pos: [-1070, 15.5, -455], target: [-710, 55, 125], fov: 44 }, time: 17.3 },
  menu_statehouse: { camera: { pos: [52, 4.3, -27], target: [60, 22, -195], fov: 50 }, time: 16.6 },
  menu_harbor: { camera: { pos: [1058, 7.7, -137], target: [810, 56, -287], fov: 46 }, time: 17.1 },
  // [/ui]
  // [gameplay] views
  // [/gameplay]
};

export const DEFAULT_SHOT_VIEWS = ['spawn', 'newbury_shops', 'statehouse', 'downtown_skyline', 'drive_boylston', 'night_newbury'];
