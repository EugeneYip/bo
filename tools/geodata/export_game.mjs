// Dump the hand-authored city (src/world/mapdata.js) to JSON for the geodata pipeline.
// Usage: node tools/geodata/export_game.mjs [path/to/mapdata.js] > out.json
// All coordinates stay in the game frame {x, z} (metres, +x east, -z north).
import { pathToFileURL } from 'node:url';
import path from 'node:path';

const file = path.resolve(process.argv[2] || 'src/world/mapdata.js');
const M = await import(pathToFileURL(file).href);
const strip = (o) => JSON.parse(JSON.stringify(o));
const out = {
  WORLD_BOUNDS: M.WORLD_BOUNDS,
  ROAD_TYPES: M.ROAD_TYPES,
  ROADS: strip(M.ROADS),
  DISTRICTS: strip(M.DISTRICTS),
  PARKS: strip(M.PARKS),
  WATER: strip(M.WATER),
  LANDMARKS: strip(M.LANDMARKS.map(({ id, name, pos, rot, footprint, footprintPoly }) => ({ id, name, pos, rot, footprint, footprintPoly }))),
  POIS: strip(M.POIS),
  FREEDOM_TRAIL: strip(M.FREEDOM_TRAIL),
};
process.stdout.write(JSON.stringify(out));
