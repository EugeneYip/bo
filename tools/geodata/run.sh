#!/usr/bin/env bash
# Reproduce the geodata reference files end to end.
#   tools/geodata/run.sh [SCRATCH_ROOT]      (default /tmp)
# Each download goes into its own new, empty directory SCRATCH_ROOT/geodata-<dataset>/ (untrusted data,
# parsed as JSON only). Outputs: src/world/geo/*.json, .shots/geodata/*.png, tools/geodata/report/.
# Raw downloads are deleted at the end unless KEEP_RAW=1. Needs python3 (numpy, Pillow) and node.
set -euo pipefail
ROOT="${1:-/tmp}"
REPO="$(cd "$(dirname "$0")/../.." && pwd)"
cd "$REPO"
DATASETS="boston_segments cambridge_streets boston_buildings cambridge_buildings boston_openspace boston_hydro boston_parkfeatures"
for d in $DATASETS; do
  dir="$ROOT/geodata-$d"
  if [ -d "$dir" ] && [ -n "$(ls -A "$dir")" ]; then echo "reusing $dir"; continue; fi
  python3 -I tools/geodata/fetch.py "$d" "$dir"
done
WORK="$(mktemp -d "$ROOT/geodata-work.XXXXXX")"
node tools/geodata/export_game.mjs src/world/mapdata.js > "$WORK/game.json"
python3 -I tools/geodata/build.py --game "$WORK/game.json" \
  --segments "$ROOT/geodata-boston_segments" --cambridge-streets "$ROOT/geodata-cambridge_streets" \
  --buildings "$ROOT/geodata-boston_buildings" --cambridge-buildings "$ROOT/geodata-cambridge_buildings" \
  --openspace "$ROOT/geodata-boston_openspace" --hydro "$ROOT/geodata-boston_hydro" \
  --parkfeatures "$ROOT/geodata-boston_parkfeatures" \
  --out-geo src/world/geo --out-shots .shots/geodata --out-report tools/geodata/report \
  --extension --frozen-transform src/world/geo/transform.json
# --extension: phase 5 westward extension (tramways.json, extension_brief.json, extended grid and streets); --frozen-transform keeps
# the phase 1-4 warp of the committed transform.json, so the existing reference does not move (drop it to refit to mapdata.js)
rm -rf "$WORK"
if [ "${KEEP_RAW:-0}" != "1" ]; then
  for d in $DATASETS; do rm -rf "$ROOT/geodata-$d"; done
fi
