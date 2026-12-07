// UI content: Boston trivia, tips, neighborhood taglines, map overlays (Freedom Trail, subway
// lines) and the title-screen camera shots. All text is original.

import { P } from '../world/mapdata.js';

export const TRIVIA = [
  'Boston Common, set aside in 1634, is the oldest public park in the United States.',
  'The Public Garden’s Swan Boats have been pedaled around the lagoon since 1877.',
  'Boston opened America’s first subway tunnel in 1897, under Tremont Street.',
  'The State House dome is gilded in 23-karat gold. During World War II it was painted gray to hide it during blackouts.',
  'The Freedom Trail’s red-brick line links 16 historic sites over about 2.5 miles.',
  'In 1919 a molasses tank burst in the North End, sending a wave of syrup through the streets at 35 mph.',
  'Back Bay was a tidal marsh until the 1800s, when it was filled in with gravel hauled by train.',
  'From the Old North Church steeple came the signal: one lantern if by land, two if by sea.',
  'Locals call the subway “the T.” Nobody calls it anything else.',
  '“Wicked” is Boston for “very.” As in: wicked fast.',
  'Boston Light, out in the harbor, was the first lighthouse built in America, in 1716.',
  'Boston Latin School, founded in 1635, is the oldest public school in the country.',
  'The Zakim Bridge was the widest cable-stayed bridge in the world when it opened in 2003.',
  'At 790 feet, 200 Clarendon in Copley Square is the tallest building in New England.',
  'Old Ironsides, docked in Charlestown, is the oldest commissioned warship still afloat.',
  'Acorn Street on Beacon Hill is one of the most photographed lanes in America.',
  'Boston’s spring marathon, first run in 1897, is the oldest annual marathon in the world.',
  'Shoveled out a parking space after a storm? Tradition says a lawn chair holds it for you.',
  'Faneuil Hall has been a marketplace and a meeting hall since 1742.',
  'Legend says Boston’s crooked streets follow old cow paths. The truth is more complicated.',
  'The Fenway ballpark opened in 1912 and is the oldest in the big leagues.',
];

export const TIPS = [
  'Press M to open the city map, then click anywhere to drop a waypoint.',
  'Hold Shift to sprint. Watch the gold stamina arc around your minimap.',
  'Walk up to a car and press F to get in.',
  'Esc pauses the game. Graphics, audio and controls live in Settings.',
  'Follow the red-brick Freedom Trail to find 16 historic stops.',
  'Lost? The minimap always points the way your camera faces.',
  'Neighborhood banners tell you where you are. Boston has a lot of them.',
];

export const LOADING_LINES = [
  'Paving the cow paths',
  'Gilding the State House dome',
  'Re-pointing the brownstones',
  'Inflating the Swan Boats',
  'Lighting the gas lamps on Beacon Hill',
  'Shoveling out parking spaces',
  'Brewing a large regular',
];

// Neighborhood taglines shown on the district banner and in the pause screen.
export const AREA_INFO = {
  backbay: { tag: 'Brownstones, boutiques & Newbury Street', est: 'Filled 1857–1882' },
  copley: { tag: 'Trinity Church, the Library & the glass towers', est: 'Square laid out 1883' },
  kenmore: { tag: 'College crowds, neon & the big sign', est: 'Gateway to the Fenway' },
  fenway: { tag: 'Ballpark faithful & the Back Bay Fens', est: 'Ballpark opened 1912' },
  beaconhill: { tag: 'Gas lamps, brick lanes & the golden dome', est: 'Settled 1795' },
  westend: { tag: 'Hospitals, high-rises & the river breeze', est: 'Rebuilt 1960s' },
  downtown: { tag: 'Theaters, shopping & the old crossroads', est: 'Heart of the city' },
  financial: { tag: 'Towers of granite and glass', est: 'Rebuilt after 1872 fire' },
  govcenter: { tag: 'City Hall, Faneuil Hall & brick plazas', est: 'Market since 1742' },
  northend: { tag: 'Cannoli, cobblestones & Old North Church', est: 'Settled 1630' },
  chinatown: { tag: 'The gate, dim sum & late-night noodles', est: 'Since the 1890s' },
  southend: { tag: 'Victorian bow fronts & leafy squares', est: 'Built 1850–1875' },
  seaport: { tag: 'Waterfront glass & harbor breezes', est: 'Reinvented 2000s' },
  cambridge: { tag: 'Across the river: labs, domes & Kendall', est: 'Founded 1630' },
  charlestown: { tag: 'Navy Yard, Old Ironsides & Bunker Hill', est: 'Settled 1629' },
  // parks / special areas
  common: { tag: 'America’s oldest public park', est: 'Est. 1634' },
  publicgarden: { tag: 'Swan Boats & weeping willows', est: 'Est. 1837' },
  esplanade: { tag: 'Sailboats & sunsets on the Charles', est: 'Est. 1910' },
  greenway: { tag: 'A ribbon of parks where the highway used to run', est: 'Opened 2008' },
  cityhallplaza: { tag: 'Brick, concrete & big civic gatherings', est: 'Opened 1968' },
  copleysq: { tag: 'Fountains between Trinity and the Library', est: 'Est. 1883' },
  bunkerhill: { tag: 'Don’t fire until you see the whites of their eyes', est: 'Battle of 1775' },
};

// Freedom Trail (approximate, authored as [x, north]) — drawn as a red-brick dashed line.
const T = (...pts) => pts.map(([x, n]) => P(x, n));
export const FREEDOM_TRAIL = T(
  [212, 40], [214, 120], [200, 140], [150, 162], [86, 178], [150, 162], [212, 152], [232, 172], [250, 212],
  [300, 210], [336, 206], [345, 240], [372, 255], [440, 270], [505, 300], [515, 330],
  [470, 342], [530, 395], [560, 420], [612, 466], [680, 530], [735, 612], [705, 660], [610, 642], [505, 640],
  [512, 730], [520, 818], [610, 836], [700, 858], [600, 846], [470, 880], [360, 950], [290, 1000],
);

// Subway lines (underground). Colors are generic line colors.
export const TRANSIT_LINES = [
  { id: 'green', color: '#2f8f5b', pts: T([-1460, 55], [-1195, 40], [-1150, -110], [-690, -130], [-405, -130], [-160, -128], [230, -120], [218, 30], [200, 130], [300, 340], [470, 400], [380, 470], [250, 520]) },
  { id: 'red', color: '#d0402f', pts: T([-560, 660], [-330, 470], [-205, 340], [-60, 240], [200, 130], [340, -15], [520, -120], [740, -200]) },
  { id: 'orange', color: '#e58a2b', pts: T([250, 520], [470, 400], [420, 300], [370, 235], [345, 110], [340, -15], [335, -250], [320, -470]) },
  { id: 'blue', color: '#2f6db5', pts: T([300, 340], [370, 235], [620, 280], [870, 300], [1100, 430]) },
  { id: 'silver', color: '#9aa3ad', pts: T([740, -200], [960, -170], [1150, -200], [1300, -230]) },
];

// Map glyph per landmark id (falls back to 'star').
export const LANDMARK_GLYPH = {
  statehouse: 'dome', oldstatehouse: 'civic', faneuilhall: 'civic', cityhall: 'civic', quincymarket: 'civic',
  parkstreetchurch: 'steeple', oldnorthchurch: 'steeple', trinitychurch: 'steeple', christianscience: 'dome',
  soldiersmonument: 'monument', bunkerhill: 'monument', washingtonstatue: 'monument',
  zakim: 'bridge', longfellow: 'bridge', swanboats: 'swan', fenwaypark: 'ballpark', tdgarden: 'arena',
  hancock: 'tower', prudential: 'tower', customhouse: 'tower', bpl: 'book', mitdome: 'dome', aquarium: 'fish',
  ussconstitution: 'ship', longwharf: 'anchor', ica: 'museum', chinatowngate: 'gate', southstation: 'rail',
  kenmoresign: 'sign', acornstreet: 'star',
};

export const LANDMARK_SHORT = {
  statehouse: 'State House', parkstreetchurch: 'Park Street Church', soldiersmonument: 'Soldiers & Sailors Monument',
  swanboats: 'Swan Boats', washingtonstatue: 'Washington Statue', trinitychurch: 'Trinity Church', bpl: 'Public Library',
  hancock: '200 Clarendon', prudential: 'The Pru', christianscience: 'Mother Church', kenmoresign: 'Kenmore Sign',
  fenwaypark: 'The Ballpark', oldstatehouse: 'Old State House', faneuilhall: 'Faneuil Hall', quincymarket: 'Quincy Market',
  cityhall: 'City Hall', customhouse: 'Custom House', oldnorthchurch: 'Old North Church', tdgarden: 'The Arena',
  zakim: 'Zakim Bridge', longfellow: 'Longfellow Bridge', bunkerhill: 'Bunker Hill Monument', ussconstitution: 'Old Ironsides',
  mitdome: 'Great Dome', chinatowngate: 'Chinatown Gate', southstation: 'South Station', longwharf: 'Long Wharf',
  aquarium: 'Aquarium', ica: 'ICA', acornstreet: 'Acorn Street',
};

// Title-screen cinematic: slow camera moves across postcard views (world coords, z = -north).
// Captions name a landmark only when the world actually built it (see landmarkPresent in
// title.js); otherwise they fall back to the neighborhood the camera is in.
export const TITLE_SHOTS = [
  {
    id: 'zakim', lead: true, landmark: 'zakim', title: 'The Zakim Bridge', sub: 'Blue hour over the Charles', area: 'West End', areaSub: 'Blue hour over the Charles', time: 18.75, dur: 14, fov: 50,
    from: { pos: [-20, 5.0, -770], target: [404, 62, -698] },
    to: { pos: [10, 5.4, -762], target: [430, 64, -690] },
  },
  {
    id: 'backbay', title: 'Back Bay', sub: 'Across the Charles at golden hour', area: 'Back Bay', areaSub: 'Across the Charles at golden hour', time: 17.3, dur: 13, fov: 46,
    from: { pos: [-930, 4, -330], target: [-760, 85, 220] },
    to: { pos: [-870, 4.6, -322], target: [-712, 86, 222] },
  },
  {
    id: 'longfellow', landmark: 'longfellow', title: 'The Longfellow', sub: 'Salt-and-pepper towers, Beacon Hill beyond', area: 'Beacon Hill', areaSub: 'From the river basin', time: 17.5, dur: 13, fov: 48,
    from: { pos: [-480, 4.5, -528], target: [-160, 38, -330] },
    to: { pos: [-452, 5, -508], target: [-150, 40, -326] },
  },
  {
    id: 'statehouse', landmark: 'statehouse', title: 'The State House', sub: 'Beacon Hill from the Common', area: 'Beacon Hill', areaSub: 'Late afternoon from the Common', time: 16.6, dur: 12, fov: 50,
    from: { pos: [48, 3.2, 10], target: [60, 20, -195] },
    to: { pos: [57, 5.5, -64], target: [60, 24, -195] },
  },
  {
    id: 'harbor', title: 'Financial District', sub: 'Looking west from Fan Pier', area: 'Financial District', areaSub: 'Looking west from Fan Pier', time: 17.1, dur: 13, fov: 46,
    from: { pos: [1080, 7, -90], target: [830, 50, -275] },
    to: { pos: [1035, 8.5, -185], target: [790, 62, -300] },
  },
];

// Story chapters shown in the Missions menu when the gameplay system has not published a catalog.
export const FALLBACK_CHAPTERS = [
  { id: 'ch1', title: 'Welcome Home', district: 'Boston Common', scene: 'beaconhill', reward: 50, difficulty: 1, minutes: 4, desc: 'Ten years away. Dot is waiting for you on the Common.' },
  { id: 'ch2', title: 'The Long Way ’Round', district: 'Back Bay', scene: 'backbay', reward: 600, difficulty: 2, minutes: 9, desc: 'A rush delivery from Newbury Street to the Seaport — before the Pike backs up.' },
  { id: 'ch3', title: 'One If By Land', district: 'North End', scene: 'northend', reward: 900, difficulty: 2, minutes: 12, desc: 'Someone is leaving lanterns in the Old North Church. Again.' },
  { id: 'ch4', title: 'Bottom of the Ninth', district: 'Fenway', scene: 'fenway', reward: 1200, difficulty: 3, minutes: 14, desc: 'Game day. Thirty-seven thousand fans, one parking space, zero patience.' },
  { id: 'ch5', title: 'Pahk It', district: 'Beacon Hill', scene: 'beaconhill', reward: 1500, difficulty: 3, minutes: 12, desc: 'A lawn chair, a shoveled space and a neighborhood feud that goes back decades.' },
];

// Card art and pacing hints for gameplay missions (ids from src/game/story.js). The gameplay
// catalog supplies title/summary/reward/status; the UI adds where it happens and how long.
export const MISSION_ART = {
  welcome_home: { view: 'lm_bandstand', scene: 'beaconhill', where: 'Boston Common', difficulty: 1, minutes: 4 },
  coffee_run: { view: 'lm_oldstatehouse', scene: 'downtown', where: 'Downtown Crossing', difficulty: 1, minutes: 5 },
  back_bay: { view: 'bld_newbury_storefronts', scene: 'backbay', where: 'Back Bay', difficulty: 2, minutes: 7 },
  freedom_trail: { view: 'lm_faneuil', scene: 'northend', where: 'Downtown to the North End', difficulty: 2, minutes: 12 },
  cannoli_run: { view: 'lm_oldnorth', scene: 'northend', where: 'North End to Beacon Hill', difficulty: 2, minutes: 8 },
  storrow_sprint: { view: 'lm_longfellow', scene: 'cambridge', where: 'Storrow Drive', difficulty: 3, minutes: 5 },
  taxi_fare: { view: 'fenway', scene: 'fenway', where: 'Fenway', difficulty: 2, minutes: 8 },
  duck_tour: { view: 'lm_zakim_dusk', scene: 'charlestown', where: 'The Charles River', difficulty: 1, minutes: 10 },
  job_taxi_kenmore: { view: 'lm_kenmore', scene: 'kenmore', where: 'Kenmore Square', difficulty: 2, minutes: 5 },
  job_taxi_south_station: { view: 'lm_southstation', scene: 'southend', where: 'South Station', difficulty: 2, minutes: 5 },
  job_taxi_copley: { view: 'copley', scene: 'copley', where: 'Copley Square', difficulty: 2, minutes: 5 },
  job_sals: { view: 'lm_customhouse', scene: 'northend', where: 'North End', difficulty: 2, minutes: 6 },
  job_storrow: { view: 'lm_mitdome', scene: 'cambridge', where: 'Storrow Drive', difficulty: 3, minutes: 4 },
  job: { view: 'lm_csplaza', scene: 'downtown', where: 'Around town', difficulty: 2, minutes: 5 },
};

// Data credits shown on the pause screen and the city map. The geodata hand-over owns the exact wording:
// replace this line with theirs (an empty string hides the credit).
export const MAP_CREDIT = 'Map data © OpenStreetMap contributors, ODbL · City of Boston open data';
