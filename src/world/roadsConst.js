// Shared constants for the street builders (no three.js / browser dependencies).

/** Texture tile sizes in metres. */
export const TILE = { asphalt: 5, brick: 1.4, concrete: 2.6, cobble: 2.4, grass: 3.5, granite: 1.2, path: 2.2, plaza: 1.6, curb: 2.2 };

// lane arrows: the decal quad (m) the arrow cells are drawn for (roadsMaterials) and laid at (roadsMesh)
export const ARROW_W = 1.4, ARROW_L = 3.6;

/** Decal atlas (4x4 cells of 256 px): manhole, drain, patch, arrows, tree pit, tactile, medallion... */
export const DECAL = {
  manhole: 0, drain: 1, patch: 2, arrowS: 3, seal: 4, seal2: 5, arrowSL: 6, arrowSR: 7, treepit: 8, tactile: 9, medallion: 10, patch2: 11, patch3: 12, stain: 13, grate: 14, leaves: 15,
};
