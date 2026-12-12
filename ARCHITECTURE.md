# Wicked Fast: Boston — Architecture & Contracts

An open-world Boston you play in the browser. Three.js (WebGL2) + Rapier physics + Vite. No
frameworks, plain ES modules. Every visual asset is procedural or CC0 (Poly Haven textures/HDRIs).

## Art direction

**Boston, mid-October, golden hour.** Low warm sun raking across red brick and brownstone, long soft
shadows, fall foliage (scarlet maples, orange oaks, yellow elms/ginkgos) against a clear cobalt sky,
the State House's gold dome glinting, granite and copper-green trim, the Charles and the Harbor
deep blue with sparkling highlights. At night: warm sodium/acorn gas-lamp pools of light, lit
windows with visible interiors, neon on Newbury and the Kenmore sign.

Rendering goal: *stylised realism that beats the reference game in a blind side-by-side.* PBR
materials everywhere, soft shadows, ambient occlusion, aerial perspective, bloom on emissive
lights, filmic tone mapping with a warm grade, dense believable street detail. Never flat colours,
never untextured boxes, never z-fighting, never floating objects, never visible seams.

Iconic Boston must-haves: brick sidewalks, granite curbs, the red-brick **Freedom Trail line**,
acorn-top street lamps, brownstones with bow fronts and stoops, Beacon Hill brick rowhouses with
black shutters and gas lamps, cobbled Acorn Street, triple-deckers, the gold-domed State House,
the Zakim's inverted-Y towers, the Citgo-style Kenmore sign, Fenway's green wall, the Custom House
tower, the Hancock's mirror glass, the Pru, Old North Church's white steeple, Quincy Market's
dome, swan boats, MBTA "T" signs, Green Line trolleys, yellow-and-white taxis, duck tour boats,
Dunkin'-style coffee shops (use generic names — no real trademarks or logos).

## Performance budgets (High tier, mid-range laptop GPU, 1080p)

| Metric | Budget |
| --- | --- |
| Frame time | 60 fps target on High, 30 fps floor on Low / phones |
| Draw calls | ≤ 900 visible (instancing + merged chunks) |
| Triangles | ≤ 3.5 M visible |
| Texture memory | ≤ 400 MB GPU; tiling textures 1k WebP, hero 2k max |
| Download | ≤ 40 MB total (excluding nothing) |
| World build | ≤ 6 s on a mid-range laptop (generation runs once at load) |

Every system must scale with `ctx.quality.settings` (see `src/core/quality.js`). Use
`InstancedMesh` for repeated props/trees/windows, merge static geometry per chunk & material, and
cull by distance (`settings.drawDistance`). Dispose what you create.

## Shared context (`ctx`)

| Key | Owner | Contract |
| --- | --- | --- |
| `engine` | core | `scene`, `camera`, `renderer`, `add(system, order)`, `time`, `renderFn` (post replaces it), `stats` |
| `events` | core | `on/once/off/emit` — see event list below |
| `input` | core | `axis('moveX'|'moveY'|'lookX'|'lookY')`, `down(action)`, `pressed(action)`, `throttle()`, `brake()`, `virtual` (touch) |
| `quality` | core | `settings` (tier preset), `set(tier)`, `onChange(fn)` |
| `physics` | core | `{ RAPIER, world }`, helpers in `core/physics.js` (`GROUP`, `groups()`, `addStaticBox`) |
| `cameraRig` | core | `follow(target)`, `yaw`, `pitch`, `shake`, `fovKick`; `ctx.cameraOverride = {pos, target, fov}` for free cams |
| `focus` | core | `Vector3` the world streams/culls/shadows around (player or camera) |
| `sky` | atmosphere | `setTime(h)`, `hours`, `sunDir`, `sun` (DirectionalLight), `nightFactor` 0..1, `timeScale` |
| `post` | atmosphere | composer; `setEnabled(effect, bool)` |
| `weather` | atmosphere | `set('clear'|'cloudy'|'rain'|'snow'|'fog')`, `wetness` 0..1 |
| `world` | layout | `roadGraph`, `lots`, `sidewalks`, `slots`, `districtAt(x,z)`, `groundHeight(x,z)`, `isWalkable(x,z)`, `isWater(x,z)` |
| `buildings` | buildings | `{ count, chunks, setNight(f) }` |
| `landmarks` | landmarks | `Map id -> { object, def }` |
| `player` | characters | `position`, `heading`, `velocity`, `teleport(x,z,h)`, `setActive(bool)`, `getCameraTarget(out)`, `cameraProfile`, `object`, `rigidBody`, `health` |
| `peds` | characters | crowd system: `count`, `nearest(pos, r)`, `scare(pos, radius)` |
| `vehicles` | vehicles | `spawnPlayerVehicle({x,z,heading,model})`, `exitPlayerVehicle(instant)`, `current` (player's vehicle or null), `models` |
| `traffic` | vehicles | AI traffic on `world.roadGraph` |
| `ui` | ui | `setLoading(p,label)`, `hideLoading()`, `setHudVisible(b)`, `modalOpen`, `toast(text)`, `dialogue(speaker,text)`, `objective(text)`, `prompt(key,text)` |
| `missions` | gameplay | story/side missions, `money`, `addMoney(n, reason)` |
| `audio` | gameplay | `play(name, opts)`, `listener`, engine/footstep/ambience hooks |

### World data (produced by `world/` layout, consumed by everyone)

```js
ctx.world.roadGraph = {
  nodes: [{ id, x, z, edges: [edgeId], signal?: { phase } }],     // intersections & dead ends
  edges: [{ id, a, b, pts:[{x,z}], type, width, lanes, oneway, name, length, bridge? }],
  lanes: [{ id, edge, dir: +1|-1, offset, pts:[{x,z,y}], next:[laneId], speed }], // driving lanes
};
ctx.world.lots      = [{ poly:[{x,z}], front:{a:{x,z}, b:{x,z}}, district, style, block }];
ctx.world.sidewalks = [{ pts:[{x,z}], width, next:[...] }];      // pedestrian paths (polylines)
ctx.world.slots     = { lamp:[{x,z,rot}], tree:[...], hydrant:[...], bench:[...], signal:[...], sign:[...], bin:[...], meter:[...], bikeDock:[...] };
ctx.world.groundHeight(x, z) -> y      ctx.world.isWater(x, z) -> bool
```

Static ground surfaces are at **y = 0**; road surface y = 0.0, sidewalk top y = 0.15 (granite curb),
water surface y = -1.2 with stone embankments. Bridges carry their deck height in `edge.bridge.deck`.

### Events

`game:ready`, `game:start` (menu → play), `game:pause`, `game:resume`, `time:changed(h)`,
`view:applied(view)`, `vehicle:enter(v)`, `vehicle:exit(v)`, `player:damage(amount)`,
`money:changed(total, delta)`, `mission:start/update/complete(m)`, `poi:enter(poi)`,
`district:enter(district)`, `collectible:found(item)`, `quality:changed(settings)`, `resize(w,h)`.

## Directory ownership

| Owner (agent) | Owns | Notes |
| --- | --- | --- |
| core (orchestrator) | `src/core/*`, `src/main.js` skeleton, `tools/*`, `index.html` | Agents edit only their bracketed section in `main.js` |
| layout | `src/world/mapdata.js` (ROADS/DISTRICTS/PARKS/WATER/WORLD_BOUNDS), `src/world/mapdataWest.js` (westward extension: Fenway/Longwood, Northeastern, BU/Allston/Brighton, HBS and the athletics fields, Harvard Square and Yard, the river houses, Cambridgeport, Western Ave; tramways B/E), `world/world.js`, `world/roads*.js`, `world/blocks.js`, `world/ground.js`, `world/geom.js`, `world/outskirts.js` (world-edge band: low-detail street ribbons, placeholder masses and tree masses on the land round the built map, outside the road graph, with no traffic and no colliders; publishes `world.outskirts.lots` for building impostors) | Landmarks agent owns the LANDMARKS array; gameplay owns POIS/SPAWN |
| buildings | `src/world/buildings/**` | consumes `world.lots` |
| landmarks | `src/world/landmarks/**`, LANDMARKS array | one file per landmark id |
| atmosphere | `src/render/**`, `src/world/water.js`, `src/world/vegetation.js`, `src/world/weather.js` | sky, light, shadows, post, water, trees, weather |
| characters | `src/actors/**` | player, procedural humans, animation, pedestrians |
| vehicles | `src/vehicles/**` | models, physics, enter/exit, traffic AI |
| streetprops | `src/world/props/**` | street furniture models + instancing from `world.slots` |
| ui | `src/ui/**`, fonts | menus, HUD, minimap, map, touch controls |
| gameplay | `src/game/**`, `src/audio/**` | missions, story, economy, save, audio |
| transit | `src/transit/**` | surface Green Line: light-rail cars, street track, overhead wire, surface stops, tram running; track corridors are requested from layout |

## Conventions

* **Deterministic generation**: use `core/rng.js` (`RNG`, `hash2`, `fbm2`) — never `Math.random()` for
  anything that shapes the world, so every load and screenshot is identical.
* Orientation: heading/yaw 0 = facing north (−z); three.js `rotation.y = heading`. Models face −z.
* Units are metres; a storey is 3.2–3.6 m; a car is ~4.6 m long; a person 1.55–1.95 m tall.
* Shared textures go through `core/assets.js` (`loadTexture`, `loadPBR`). Fetch CC0 textures with
  `npm run fetch-texture -- <polyhaven_id> --res 1k` (WebP output in `public/assets/tex/`).
* Generated canvas textures are fine (signage, windows, decals) — build them once and atlas them.
* No external network requests at runtime (except none). Everything ships in the bundle/public.
* No real-world trademarks/logos (use generic shop names, generic team styling: "Boston" not "Red Sox").
* Each system: `{ name, fixedUpdate?, update?, lateUpdate?, dispose? }` registered via `engine.add`.
* Keep the console clean: zero errors, zero warnings in `tools/shot.mjs` reports.

## Tooling

* `npm run dev` — dev server. `npm run build` — production build (must pass).
* `node tools/shot.mjs --views spawn,statehouse --quality high --out .shots/<name>` — deterministic
  screenshots of named views (`src/core/views.js`), report in `report.json` (errors, draw calls, tris).
* `node tools/compare.mjs ours.png reference.png pair.png` — blind side-by-side (A/B random) for critics.
* `node tools/probe.mjs "<js expression>"` — evaluate an expression in the running game (e.g. counts, stats).
* `window.__game` in the browser console: `view(name)`, `setTime(h)`, `teleport(x,z,h)`, `stats()`.
