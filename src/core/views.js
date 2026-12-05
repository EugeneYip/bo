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
  menu: { camera: { pos: [-60, 8, -520], target: [200, 60, -700] }, time: 18.2 },

  // Specialist-owned extra views: add yours ONLY inside your own section (keeps merges clean).
  // [layout] views
  // [/layout]
  // [buildings] views
  // [/buildings]
  // [landmarks] views
  // [/landmarks]
  // [atmosphere] views
  // [/atmosphere]
  // [characters] views
  char_closeup: { player: { x: 222, z: -118, heading: 1.13 }, camera: { pos: [219.86, 1.62, -117.62], target: [222, 1.3, -118], fov: 40 }, time: 16.4 },
  char_full: { player: { x: 222, z: -118, heading: 1.13 }, camera: { pos: [218.6, 1.3, -117.3], target: [222, 0.92, -118], fov: 45 }, time: 16.4 },
  char_crowd: { player: { x: 245.3, z: 52, heading: 0.0 }, time: 16.3, characters: { stage: 'crowd' } },
  char_lineup: { player: { x: 222, z: -118, heading: 1.13 }, camera: { pos: [245.3, 1.45, 60.2], target: [245.3, 1.05, 54], fov: 42 }, time: 16.4, characters: { stage: 'lineup' } },
  char_debug: { player: { x: 222, z: -118, heading: 1.13 }, camera: { pos: [245.3, 1.3, 57.6], target: [245.3, 1.05, 54], fov: 42 }, time: 16.4, characters: { stage: 'lineup', cast: [['business', 'm', 'none', 0, 'm_overcoat', 0], ['business', 'm', 'phone', 0, 'm_overcoat', 0], ['business', 'm', 'none', 512, 'm_overcoat', 0], ['business', 'm', 'phone', 0, 'm_jacket', 0]] } },
  char_jogger: { player: { x: 245.3, z: 90, heading: 0.0 }, time: 16.6, characters: { stage: 'jogger' } },
  // [/characters]
  // [vehicles] views
  // [/vehicles]
  // [streetprops] views
  // [/streetprops]
  // [ui] views
  // [/ui]
  // [gameplay] views
  // [/gameplay]
};

export const DEFAULT_SHOT_VIEWS = ['spawn', 'newbury_shops', 'statehouse', 'downtown_skyline', 'drive_boylston', 'night_newbury'];
