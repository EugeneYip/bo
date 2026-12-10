// Vehicle type definitions: body profiles (side view top/belt/bottom curves and plan-view half
// width, as [metres from front bumper, value] control points), glazing layout, lights, livery and
// physics. No real brands: every shape is generic and every livery is invented.

const sedanBody = {
  // modern sports sedan: short front overhang, long low hood, the greenhouse well forward over a
  // long roof, a short high deck
  top: [[0, 0.68], [0.06, 0.765], [0.3, 0.825], [0.8, 0.868], [1.52, 0.935], [2.2, 1.385], [2.5, 1.44], [3.1, 1.447], [3.5, 1.405], [4.1, 1.03], [4.3, 1.022], [4.64, 1.005], [4.82, 0.955]],
  belt: [[0, 0.66], [0.3, 0.802], [0.8, 0.848], [1.52, 0.912], [3.0, 0.968], [4.1, 1.004], [4.64, 0.99], [4.82, 0.938]],
  bottom: [[0, 0.28], [0.2, 0.218], [0.5, 0.188], [4.2, 0.2], [4.5, 0.335], [4.82, 0.405]],
  halfW: [[0, 0.8], [0.2, 0.872], [0.6, 0.9], [1.0, 0.91], [2.6, 0.916], [3.8, 0.912], [4.5, 0.892], [4.82, 0.84]],
  roofHalfW: 0.69, ghFull: 0.45, shoulder: 0.052, bulge: 0.007, roll: 0.028, rocker: 0.065, roofR: 0.08,
  crownRoof: 0.035, crownHood: 0.016, endF: 0.11, endR: 0.11, kmin: 0.92, endFy: 0.045, endRy: 0.05, kminY: 0.93,
  archGap: 0.04, flare: 0.009,
};
// upright fleet notchback (taxi / police): boxy ends, tall glass, flat hood and deck
const notchBody = {
  top: [[0, 0.75], [0.05, 0.83], [0.3, 0.875], [0.8, 0.9], [1.58, 0.955], [2.12, 1.43], [2.4, 1.478], [3.3, 1.482], [3.55, 1.45], [3.95, 1.07], [4.15, 1.058], [4.68, 1.045], [4.82, 1.0]],
  belt: [[0, 0.73], [0.3, 0.862], [0.8, 0.885], [1.58, 0.935], [3.0, 0.965], [3.95, 1.035], [4.68, 1.03], [4.82, 0.985]],
  bottom: [[0, 0.3], [0.18, 0.232], [0.5, 0.2], [4.2, 0.21], [4.5, 0.355], [4.82, 0.42]],
  halfW: [[0, 0.85], [0.16, 0.895], [0.5, 0.912], [1.0, 0.918], [2.6, 0.922], [3.8, 0.918], [4.6, 0.905], [4.82, 0.875]],
  roofHalfW: 0.72, ghFull: 0.47, shoulder: 0.035, bulge: 0.006, roll: 0.022, rocker: 0.055, roofR: 0.055,
  crownRoof: 0.028, crownHood: 0.012, endF: 0.1, endR: 0.08, kmin: 0.92, endFy: 0.045, endRy: 0.045, kminY: 0.94,
  archGap: 0.045, flare: 0.01,
};
export const TYPES = {
  sedan: {
    label: 'Commonwealth GT', kind: 'car', L: 4.82, wheelR: 0.345, wheelW: 0.24, track: 1.54, axles: [0.85, 3.79],
    body: sedanBody,
    cabin: { cowl: 1.52, wsTop: 2.2, roofEnd: 3.5, deck: 4.1 },
    windows: [{ d0: [1.8, 1.7], d1: [2.79, 2.78] }, { d0: [2.905, 2.895], d1: [3.8, 3.55] }],
    doors: [1.58, 2.845, 3.78], hood: [0.24, 1.46], trunk: [4.16, 4.68],
    wheel: 'alloy', grille: 'slats', lightsStyle: 'sleek',
    colors: [[0.62, 0.05, 0.06], [0.08, 0.09, 0.11], [0.82, 0.83, 0.85], [0.1, 0.18, 0.35], [0.93, 0.93, 0.92], [0.35, 0.36, 0.38], [0.2, 0.3, 0.27], [0.5, 0.42, 0.33]],
    metallic: 0.4,
    phys: { mass: 1450, engine: 7800, top: 47, grip: 1.3, brake: 11000, steer: 0.62, drive: 'rwd', comY: 0.48, k: 42000, c: 2700, reverse: 9 },
  },
  wagon: {
    // estate: the sedan's nose with a long flat roof run out to a near-vertical tailgate
    label: 'Back Bay Estate', kind: 'car', L: 4.8, wheelR: 0.34, wheelW: 0.235, track: 1.545, axles: [0.92, 3.8],
    body: {
      top: [[0, 0.68], [0.06, 0.765], [0.3, 0.825], [0.8, 0.868], [1.52, 0.935], [2.2, 1.395], [2.5, 1.458], [3.6, 1.468], [4.42, 1.44], [4.6, 1.38], [4.7, 1.12], [4.8, 1.0]],
      belt: [[0, 0.66], [0.3, 0.802], [0.8, 0.848], [1.52, 0.912], [3.0, 0.97], [4.5, 1.005], [4.7, 0.99], [4.8, 0.95]],
      bottom: [[0, 0.28], [0.2, 0.218], [0.5, 0.19], [4.2, 0.2], [4.5, 0.34], [4.8, 0.42]],
      halfW: [[0, 0.8], [0.2, 0.872], [0.6, 0.9], [1.0, 0.91], [2.6, 0.916], [3.8, 0.912], [4.55, 0.9], [4.8, 0.865]],
      roofHalfW: 0.7, ghFull: 0.46, shoulder: 0.05, bulge: 0.01, roll: 0.028, rocker: 0.065, roofR: 0.075,
      crownRoof: 0.03, crownHood: 0.016, endF: 0.11, endR: 0.07, kmin: 0.92, endFy: 0.045, endRy: 0.04, kminY: 0.94,
      archGap: 0.055, flare: 0.014,
    },
    cabin: { cowl: 1.52, wsTop: 2.2, roofEnd: 4.5, deck: 4.72 },
    windows: [{ d0: [1.8, 1.7], d1: [2.79, 2.78] }, { d0: [2.905, 2.895], d1: [3.62, 3.62] }, { d0: [3.74, 3.74], d1: [4.42, 4.36] }],
    doors: [1.58, 2.845, 3.66], hood: [0.24, 1.46], trunk: [4.5, 4.75],
    wheel: 'alloy5', grille: 'honey', lightsStyle: 'sleek', rearStyle: 'tall', roofRails: true,
    colors: [[0.2, 0.3, 0.27], [0.5, 0.42, 0.33], [0.82, 0.83, 0.85], [0.1, 0.18, 0.35]],
    metallic: 0.35,
    phys: { mass: 1560, engine: 7600, top: 45, grip: 1.28, brake: 11000, steer: 0.62, drive: 'awd', comY: 0.5, k: 43000, c: 2800, reverse: 9 },
  },
  hatch: {
    label: 'Fenway Hatch', kind: 'car', L: 4.18, wheelR: 0.315, wheelW: 0.215, track: 1.53, axles: [0.86, 3.46],
    body: {
      top: [[0, 0.68], [0.07, 0.77], [0.3, 0.835], [0.7, 0.885], [1.42, 0.965], [2.02, 1.38], [2.3, 1.45], [3.0, 1.445], [3.42, 1.41], [3.95, 1.07], [4.08, 0.99], [4.18, 0.93]],
      belt: [[0, 0.66], [0.3, 0.81], [0.7, 0.86], [1.42, 0.942], [3.0, 0.995], [3.88, 1.035], [4.18, 0.91]],
      bottom: [[0, 0.29], [0.2, 0.225], [0.5, 0.19], [3.78, 0.2], [4.0, 0.34], [4.18, 0.41]],
      halfW: [[0, 0.78], [0.2, 0.85], [0.6, 0.88], [0.9, 0.89], [3.5, 0.895], [3.95, 0.87], [4.18, 0.81]],
      roofHalfW: 0.645, ghFull: 0.45, shoulder: 0.055, bulge: 0.02, roll: 0.032, rocker: 0.065, roofR: 0.09,
      crownRoof: 0.04, crownHood: 0.022, endF: 0.22, endR: 0.16, kmin: 0.82, endFy: 0.07, endRy: 0.06, kminY: 0.9,
      archGap: 0.06, flare: 0.02,
    },
    cabin: { cowl: 1.42, wsTop: 2.02, roofEnd: 3.42, deck: 3.95 },
    windows: [{ d0: [1.68, 1.56], d1: [2.53, 2.52] }, { d0: [2.645, 2.63], d1: [3.2, 3.15] }, { d0: [3.3, 3.27], d1: [3.6, 3.4], g: [0.12, 0.9] }],
    doors: [1.48, 2.585, 3.4], hood: [0.25, 1.36], trunk: [3.95, 4.05],
    wheel: 'alloy', grille: 'honey', lightsStyle: 'round',
    colors: [[0.85, 0.42, 0.06], [0.12, 0.35, 0.55], [0.9, 0.9, 0.88], [0.55, 0.06, 0.08], [0.16, 0.17, 0.18], [0.5, 0.62, 0.3], [0.62, 0.64, 0.66]],
    metallic: 0.35,
    phys: { mass: 1150, engine: 6400, top: 43, grip: 1.3, brake: 9500, steer: 0.66, drive: 'fwd', comY: 0.46, k: 36000, c: 2300, reverse: 9 },
  },
  suv: {
    label: 'Berkshire Trail', kind: 'car', L: 4.78, wheelR: 0.37, wheelW: 0.255, track: 1.6, axles: [0.98, 3.83],
    body: {
      top: [[0, 0.9], [0.08, 0.99], [0.35, 1.06], [0.9, 1.12], [1.62, 1.18], [2.18, 1.66], [2.5, 1.735], [4.1, 1.725], [4.45, 1.69], [4.64, 1.31], [4.72, 1.2], [4.78, 1.1]],
      belt: [[0, 0.88], [0.35, 1.035], [0.9, 1.095], [1.62, 1.155], [3.0, 1.19], [4.45, 1.22], [4.66, 1.19], [4.78, 1.08]],
      bottom: [[0, 0.38], [0.25, 0.29], [0.6, 0.25], [4.22, 0.26], [4.5, 0.42], [4.78, 0.5]],
      halfW: [[0, 0.82], [0.22, 0.9], [0.6, 0.93], [1.0, 0.945], [3.8, 0.95], [4.5, 0.935], [4.78, 0.88]],
      roofHalfW: 0.75, ghFull: 0.5, shoulder: 0.05, bulge: 0.018, roll: 0.03, rocker: 0.06, roofR: 0.09,
      crownRoof: 0.035, crownHood: 0.022, endF: 0.24, endR: 0.16, kmin: 0.84, endFy: 0.07, endRy: 0.05, kminY: 0.92,
      archGap: 0.07, flare: 0.028,
    },
    cabin: { cowl: 1.62, wsTop: 2.18, roofEnd: 4.45, deck: 4.68 },
    windows: [{ d0: [1.9, 1.76], d1: [2.86, 2.86] }, { d0: [2.98, 2.98], d1: [3.72, 3.72] }, { d0: [3.84, 3.84], d1: [4.4, 4.32] }],
    doors: [1.66, 2.92, 3.86], hood: [0.28, 1.56], trunk: [4.45, 4.7],
    wheel: 'alloy', grille: 'bars', lightsStyle: 'sleek', rearStyle: 'tall', cladding: true, roofRails: true,
    colors: [[0.16, 0.17, 0.18], [0.85, 0.86, 0.87], [0.22, 0.3, 0.22], [0.38, 0.06, 0.08], [0.12, 0.2, 0.36], [0.55, 0.5, 0.42], [0.45, 0.47, 0.5]],
    metallic: 0.5,
    phys: { mass: 1950, engine: 9800, top: 44, grip: 1.15, brake: 14000, steer: 0.6, drive: 'awd', comY: 0.62, k: 52000, c: 3600, reverse: 9 },
  },
  pickup: {
    label: 'Quincy Hauler', kind: 'car', L: 5.55, wheelR: 0.39, wheelW: 0.265, track: 1.7, axles: [1.12, 4.42],
    body: {
      top: [[0, 1.0], [0.08, 1.09], [0.4, 1.17], [1.0, 1.23], [1.78, 1.29], [2.3, 1.8], [2.55, 1.865], [3.35, 1.855], [3.44, 1.8], [3.52, 1.33], [3.62, 1.285], [5.4, 1.275], [5.55, 1.2]],
      belt: [[0, 0.98], [0.4, 1.15], [1.78, 1.265], [3.42, 1.28], [3.62, 1.262], [5.4, 1.255], [5.55, 1.18]],
      bottom: [[0, 0.45], [0.25, 0.35], [0.6, 0.31], [4.92, 0.33], [5.25, 0.5], [5.55, 0.55]],
      halfW: [[0, 0.88], [0.25, 0.96], [0.7, 0.99], [1.1, 1.0], [5.2, 1.0], [5.55, 0.97]],
      roofHalfW: 0.79, ghFull: 0.52, shoulder: 0.05, bulge: 0.015, roll: 0.03, rocker: 0.06, roofR: 0.09,
      crownRoof: 0.03, crownHood: 0.045, endF: 0.22, endR: 0.07, kmin: 0.86, endFy: 0.06, endRy: 0.04, kminY: 0.93,
      archGap: 0.08, flare: 0.03,
    },
    cabin: { cowl: 1.78, wsTop: 2.3, roofEnd: 3.44, deck: 3.53 },
    windows: [{ d0: [2.06, 1.92], d1: [2.86, 2.86] }, { d0: [2.98, 2.98], d1: [3.35, 3.35] }],
    bed: { d0: 3.64, d1: 5.42, floor: 0.74 },
    doors: [1.82, 2.92, 3.42], hood: [0.3, 1.72], trunk: [5.42, 5.42],
    wheel: 'truck', grille: 'bars', lightsStyle: 'square', cladding: true,
    colors: [[0.55, 0.05, 0.05], [0.1, 0.11, 0.12], [0.88, 0.88, 0.86], [0.12, 0.22, 0.4], [0.3, 0.32, 0.3], [0.62, 0.55, 0.42]],
    metallic: 0.45,
    phys: { mass: 2200, engine: 10800, top: 44, grip: 1.1, brake: 15000, steer: 0.56, drive: 'rwd', comY: 0.66, k: 56000, c: 3900, reverse: 8 },
  },
  crew: {
    // the four-door crew cab: a long cab and a short bed on a longer wheelbase, its own face (honeycomb
    // grille, slim lamps) and alloys, so two pickups down a street never read as one model recoloured
    label: 'Revere Crew', kind: 'car', L: 5.85, wheelR: 0.385, wheelW: 0.26, track: 1.72, axles: [1.1, 4.72],
    body: {
      top: [[0, 1.02], [0.08, 1.11], [0.4, 1.19], [1.0, 1.245], [1.76, 1.3], [2.32, 1.82], [2.58, 1.88], [3.95, 1.87], [4.04, 1.81], [4.12, 1.34], [4.22, 1.29], [5.7, 1.28], [5.85, 1.21]],
      belt: [[0, 1.0], [0.4, 1.17], [1.76, 1.275], [4.02, 1.29], [4.22, 1.268], [5.7, 1.26], [5.85, 1.19]],
      bottom: [[0, 0.46], [0.25, 0.36], [0.6, 0.32], [5.2, 0.34], [5.52, 0.5], [5.85, 0.56]],
      halfW: [[0, 0.9], [0.25, 0.97], [0.7, 1.0], [1.1, 1.01], [5.5, 1.01], [5.85, 0.98]],
      roofHalfW: 0.8, ghFull: 0.52, shoulder: 0.045, bulge: 0.012, roll: 0.03, rocker: 0.06, roofR: 0.08,
      crownRoof: 0.025, crownHood: 0.03, endF: 0.2, endR: 0.07, kmin: 0.87, endFy: 0.05, endRy: 0.04, kminY: 0.93,
      archGap: 0.075, flare: 0.026,
    },
    cabin: { cowl: 1.76, wsTop: 2.32, roofEnd: 4.04, deck: 4.13 },
    windows: [{ d0: [2.04, 1.9], d1: [2.88, 2.88] }, { d0: [3.0, 3.0], d1: [3.92, 3.84] }],
    bed: { d0: 4.24, d1: 5.72, floor: 0.75 },
    doors: [1.8, 2.94, 3.98], hood: [0.28, 1.7], trunk: [5.72, 5.72],
    wheel: 'alloy', grille: 'honey', lightsStyle: 'sleek', cladding: true,
    colors: [[0.1, 0.11, 0.12], [0.88, 0.88, 0.86], [0.2, 0.26, 0.2], [0.42, 0.44, 0.47], [0.05, 0.08, 0.19]],
    metallic: 0.5,
    phys: { mass: 2350, engine: 11400, top: 45, grip: 1.12, brake: 15500, steer: 0.55, drive: 'awd', comY: 0.66, k: 58000, c: 4000, reverse: 8 },
  },
  taxi: {
    label: 'Hub Cab', kind: 'car', base: 'sedan', livery: 'taxi', sign: 'taxi', rearStyle: 'classic', grille: 'bars', lightsStyle: 'square',
    body: notchBody, wheelR: 0.335, axles: [0.96, 3.8],
    cabin: { cowl: 1.58, wsTop: 2.12, roofEnd: 3.55, deck: 3.95 },
    windows: [{ d0: [1.84, 1.74], d1: [2.8, 2.79] }, { d0: [2.915, 2.905], d1: [3.72, 3.6] }],
    doors: [1.64, 2.855, 3.7], hood: [0.24, 1.52], trunk: [4.0, 4.7],
    colors: [[0.96, 0.7, 0.05]], metallic: 0.0,
    phys: { mass: 1500, engine: 7600, top: 45, grip: 1.28, brake: 11000, steer: 0.62, drive: 'rwd', comY: 0.5, k: 42000, c: 2700, reverse: 9 },
  },
  police: {
    label: 'Cruiser', kind: 'car', base: 'taxi', livery: 'police', lightbar: true, pushbar: true, wheelOverride: 'steel', rearStyle: 'cruiser', grille: 'honey',
    colors: [[0.94, 0.95, 0.96]], metallic: 0.0,
    phys: { mass: 1650, engine: 11000, top: 56, grip: 1.38, brake: 13000, steer: 0.62, drive: 'rwd', comY: 0.47, k: 48000, c: 3100, reverse: 10 },
  },
  van: {
    label: 'Parcel Box Truck', kind: 'truck', L: 6.6, wheelR: 0.4, wheelW: 0.25, track: 1.76, axles: [1.22, 4.9],
    body: {
      top: [[0, 1.02], [0.08, 1.14], [0.3, 1.24], [0.75, 1.31], [1.25, 2.1], [1.45, 2.22], [1.83, 2.24], [1.95, 2.95], [6.5, 2.97], [6.6, 2.92]],
      belt: [[0, 1.0], [0.3, 1.22], [0.75, 1.29], [1.83, 1.31], [1.95, 2.9], [6.5, 2.925], [6.6, 2.87]],
      bottom: [[0, 0.52], [0.3, 0.44], [1.0, 0.44], [1.83, 0.5], [1.95, 0.68], [6.45, 0.7], [6.6, 0.74]],
      halfW: [[0, 0.95], [0.3, 1.0], [1.0, 1.02], [1.83, 1.02], [1.95, 1.13], [6.6, 1.13]],
      roofHalfW: 0.92, ghFull: 0.85, shoulder: 0.03, bulge: 0.004, roll: 0.04, rocker: 0.05, roofR: 0.08,
      crownRoof: 0.02, crownHood: 0.022, endF: 0.24, endR: 0.05, kmin: 0.88, endFy: 0.06, endRy: 0.04, kminY: 0.96,
      archGap: 0.07, flare: 0.0,
    },
    cabin: { cowl: 0.75, wsTop: 1.25, roofEnd: 1.83, deck: 1.83 },
    windows: [{ d0: [1.02, 0.95], d1: [1.74, 1.74], g: [0.06, 0.95] }],
    doors: [0.8, 1.8], hood: [0.25, 0.7], trunk: [6.6, 6.6], box: { d0: 1.95 },
    wheel: 'truck', grille: 'mesh', lightsStyle: 'square', livery: 'parcel',
    // fleet liveries (textures.js BOX_LIVERIES): each truck picks the one least seen nearby
    liveries: ['parcel', 'movers', 'bakery', 'linen'],
    colors: [[0.95, 0.95, 0.94], [0.88, 0.85, 0.76], [0.7, 0.72, 0.74]], metallic: 0,
    phys: { mass: 4200, engine: 15000, top: 33, grip: 1.0, brake: 26000, steer: 0.55, drive: 'rwd', comY: 0.95, k: 110000, c: 8200, reverse: 7 },
  },
  bus: {
    label: 'City Transit Bus', kind: 'bus', L: 12.2, wheelR: 0.5, wheelW: 0.3, track: 2.08, axles: [2.6, 8.6],
    body: {
      top: [[0, 2.98], [0.15, 3.08], [0.4, 3.12], [11.8, 3.12], [12.05, 3.08], [12.2, 3.0]],
      belt: [[0, 1.15], [0.5, 1.18], [11.7, 1.22], [12.2, 1.2]],
      bottom: [[0, 0.42], [0.4, 0.36], [11.6, 0.37], [12.2, 0.48]],
      halfW: [[0, 1.2], [0.25, 1.26], [0.6, 1.275], [12.2, 1.275]],
      roofHalfW: 1.2, ghFull: 1.9, shoulder: 0.02, bulge: 0, roll: 0.02, rocker: 0.06, roofR: 0.2,
      crownRoof: 0.03, crownHood: 0.03, endF: 0.3, endR: 0.25, kmin: 0.9, endFy: 0.2, endRy: 0.2, kminY: 0.9,
      archGap: 0.08, flare: 0,
    },
    cabin: null,
    capGlass: { front: { x: 1.02, y0: 1.2, y1: 2.5 }, rear: { x: 0.8, y0: 1.85, y1: 2.55 } },
    windows: [],
    wheel: 'bus', grille: 'mesh', lightsStyle: 'bus', livery: 'bus',
    colors: [[0.8, 0.81, 0.83]], metallic: 0.6,
    phys: { mass: 12500, engine: 42000, top: 27, grip: 1.0, brake: 80000, steer: 0.6, drive: 'rwd', comY: 1.1, k: 320000, c: 26000, reverse: 5 },
  },
  duck: {
    label: 'Duck Tour Amphibian', kind: 'boat', L: 10.6, wheelR: 0.56, wheelW: 0.32, track: 1.92, axles: [2.1, 6.3, 7.7],
    body: {
      top: [[0, 1.42], [0.6, 1.78], [1.2, 1.9], [9.8, 1.9], [10.3, 1.86], [10.6, 1.74]],
      belt: [[0, 1.4], [0.6, 1.76], [1.2, 1.88], [9.8, 1.88], [10.3, 1.84], [10.6, 1.72]],
      bottom: [[0, 1.3], [0.7, 0.92], [1.6, 0.8], [9.0, 0.8], [10.0, 0.92], [10.6, 1.22]],
      keel: [[0, 0], [1.5, 0.12], [9, 0.12], [10.6, 0.02]],
      halfW: [[0, 0.32], [0.5, 0.82], [1.4, 1.16], [2.5, 1.24], [9.5, 1.24], [10.6, 1.02]],
      roofHalfW: 1.1, ghFull: 1, shoulder: 0.03, bulge: 0.03, roll: 0.05, rocker: 0.12, roofR: 0.05,
      crownRoof: 0.02, crownHood: 0.03, endF: 0.1, endR: 0.3, kmin: 0.6, endFy: 0.06, endRy: 0.12, kminY: 0.9,
      archGap: 0.08, flare: 0,
    },
    cabin: null, windows: [],
    deck: { d0: 2.7, d1: 10.05 },
    wheel: 'truck', grille: 'mesh', lightsStyle: 'round', livery: 'duck',
    colors: [[0.97, 0.97, 0.95]], metallic: 0,
    phys: { mass: 7200, engine: 22000, top: 24, grip: 0.95, brake: 40000, steer: 0.5, drive: 'awd', comY: 1.0, k: 150000, c: 13000, reverse: 5, boat: { thrust: 16000, top: 7.5 } },
  },
};

// Taxi builds on the sedan chassis with its own upright notchback body; police on the taxi.
for (const id of ['taxi', 'police']) {
  const t = TYPES[id];
  const b = TYPES[t.base];
  for (const k of ['L', 'wheelR', 'wheelW', 'track', 'axles', 'body', 'cabin', 'windows', 'doors', 'hood', 'trunk', 'grille', 'lightsStyle']) if (t[k] === undefined) t[k] = b[k];
  t.wheel = t.wheelOverride || b.wheel;
}

export const TYPE_IDS = Object.keys(TYPES);

/**
 * Street palette for private cars (a Boston mix: lots of white, silver, grey, black and dark blue,
 * some burgundy / green / beige, the occasional bright colour). [rgb, weight, metallic chance]
 */
export const CITY_PALETTE = [
  [[0.84, 0.85, 0.86], 5, 0.3], // white
  [[0.93, 0.93, 0.91], 1, 0.0], // bright white
  [[0.56, 0.58, 0.61], 7, 1.0], // silver
  [[0.42, 0.44, 0.47], 5, 1.0], // light grey metallic
  [[0.2, 0.21, 0.23], 8, 0.9], // dark grey
  [[0.035, 0.037, 0.042], 8, 0.6], // black
  [[0.05, 0.08, 0.19], 7, 0.9], // dark blue
  [[0.1, 0.18, 0.36], 8, 0.8], // mid blue
  [[0.3, 0.04, 0.055], 6, 0.9], // burgundy
  [[0.06, 0.13, 0.1], 5, 0.8], // dark green
  [[0.5, 0.45, 0.36], 2, 0.7], // beige / champagne
  [[0.17, 0.12, 0.09], 3, 0.8], // brown
  [[0.62, 0.05, 0.05], 8, 0.4], // red
  [[0.85, 0.4, 0.06], 3, 0.3], // orange
  [[0.92, 0.72, 0.08], 2, 0.2], // yellow
  [[0.22, 0.45, 0.66], 6, 0.6], // sky blue
  [[0.34, 0.5, 0.24], 4, 0.4], // green
  [[0.04, 0.26, 0.28], 4, 0.8], // teal
  [[0.2, 0.06, 0.2], 2, 0.9], // plum
  [[0.4, 0.015, 0.03], 3, 0.9], // deep cherry
  [[0.15, 0.19, 0.24], 4, 0.9], // gunmetal blue
  [[0.86, 0.84, 0.78], 1, 0.6], // pearl
  [[0.23, 0.25, 0.13], 3, 0.5], // olive
  [[0.4, 0.19, 0.09], 3, 0.9], // copper
  [[0.6, 0.58, 0.53], 2, 1.0], // champagne silver
  [[0.07, 0.2, 0.32], 3, 0.8], // petrol blue
];
const PALETTE_TYPES = new Set(['sedan', 'hatch', 'wagon', 'suv', 'pickup', 'crew']);
// colour families that read alike from the street: white / silver / light grey / beige / pearl /
// champagne all read cream in low sun (pL), black / dark grey / navy read dark (pD)
const famKey = (idx) => (idx <= 3 || idx === 10 || idx === 21 || idx === 24 ? 'pL' : idx <= 6 ? 'pD' : `p${idx}`);
/**
 * Pick a paint for a private car: returns { paint: [r,g,b,metal], key } where key identifies the colour
 * so neighbours can avoid repeating model + colour. `avoid` is a key to steer away from.
 */
export function pickPaint(rng, type, avoid = null) {
  const spec = TYPES[type];
  if (!PALETTE_TYPES.has(type)) {
    let i = rng.int(0, spec.colors.length - 1);
    if (avoid && spec.colors.length > 1 && (Array.isArray(avoid) ? avoid : [avoid]).includes(`${type}:${i}`)) i = (i + 1) % spec.colors.length;
    const c = spec.colors[i];
    const metal = spec.metallic && rng.bool(0.6) ? spec.metallic + rng.float(-0.1, 0.2) : 0;
    return { paint: [c[0], c[1], c[2], metal], key: `${type}:${i}` };
  }
  let idx = 0;
  for (let tries = 0; tries < 6; tries++) {
    let r = rng.next() * PALETTE_W;
    idx = 0;
    while (idx < CITY_PALETTE.length - 1 && r > CITY_PALETTE[idx][1]) r -= CITY_PALETTE[idx++][1];
    const k = famKey(idx); // white / silver / light grey read alike, as do black / dark grey / navy
    if (!avoid || (Array.isArray(avoid) ? !avoid.includes(k) : k !== avoid)) break;
  }
  const [c, , mc] = CITY_PALETTE[idx];
  // value and a slight hue drift: two cars of one palette colour are never quite the same shade
  const jit = rng.float(0.88, 1.08);
  // (a pale colour keeps a smaller hue drift: warmed up it read as cream)
  const hk = c[0] + c[1] + c[2] > 1.8 ? 0.4 : 1;
  const hr = 1 + (rng.float(0.94, 1.06) - 1) * hk, hb = 1 + (rng.float(0.94, 1.06) - 1) * hk;
  const metal = rng.bool(mc) ? rng.float(0.3, 0.55) : rng.float(0, 0.06);
  return { paint: [Math.min(1, c[0] * jit * hr), Math.min(1, c[1] * jit), Math.min(1, c[2] * jit * hb), metal], key: famKey(idx) };
}
const PALETTE_W = CITY_PALETTE.reduce((a, c) => a + c[1], 0);
/** Traffic mix weights (bus/duck/van are added by the traffic system with their own rules). */
// a mixed street: no one body dominates (sedan, taxi and police share a chassis, so sedans stay modest)
export const TRAFFIC_MIX = [['sedan', 17], ['hatch', 20], ['wagon', 12], ['suv', 22], ['pickup', 6], ['crew', 6], ['taxi', 7], ['police', 2], ['van', 8], ['bus', 2]];
export const PARKED_MIX = [['sedan', 18], ['hatch', 24], ['wagon', 14], ['suv', 24], ['pickup', 5], ['crew', 6], ['taxi', 3], ['police', 1], ['van', 5]];
