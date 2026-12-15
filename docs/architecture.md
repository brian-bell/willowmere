# Code map

Where Willowmere's code lives, how the world beyond the village plugs in, and how the tests reach the game. [Rendering performance](performance.md) covers what each frame costs and the rules for new scenery; [Water](water.md) covers the water system.

## Entry points

- `index.html` loads `src/main.js`, which starts the game (`src/game.js`) on [the renderer](#the-renderer). `/?interior=bakery` starts inside the bakery, `/?interior=rosewood` inside Rosewood, your cottage, `/?interior=heron` inside The Drowsy Heron, `/?interior=windmill` at the foot of the old windmill, `/?interior=post-office` inside the post office, `/?interior=thistledown` inside Thistledown, the village's bed & breakfast, `/?interior=copper-kettle` inside the Copper Kettle, the market lane's tea room, `/?interior=mill` inside Willow Mill, the water mill on the green.
- `water-study.html` loads `src/water-study.js`, a close-up view of the village water with diagnostics. It is part of the production build.
- `tree-study.html` is a close-up page (its script is inline) for the tree models. It is part of the production build.
- `pub-study.html` loads `src/pub-study.js`, the design study for The Drowsy Heron, the inn on the market square. It is part of the production build. See [The Drowsy Heron](#the-drowsy-heron).
- The settings dialog lists the studies: a button into the bakery interior and links to the three study pages.
- `/next.html`, where the game was tried out on its renderer before `/` served it, and `/next` lead to `/` (`public/_redirects`).

All art and audio are generated in code. `vite.config.js` splits Three.js into its own chunk, and each region's builder and each walkable room loads with `import()`, so it gets a chunk of its own.

## The outdoor game

`src/game.js` wires the outdoor game together: scene and lights, what each action and change of state does, the transitions into the walkable rooms, and the order of a step and of a picture. `src/main.js` hands it Three and the *picture* that draws the village ([the renderer](#the-renderer)). It runs on [the engine](#the-engine), and each subsystem it coordinates is a factory in `src/game/`:

| Module | Owns |
| --- | --- |
| `resolution.js` | the adaptive pixel ratio |
| `overview-camera.js` | yaw, tilt, pan, zoom and follow |
| `daylight.js` | the sun, the sky's light and the haze, and how they ease into blue hour |
| `shadows.js`, `casters.js` | fitting the sun's shadow to the view, and choosing what casts in it |
| `detail.js` | which levels of detail each zoom and distance draws, as pure thresholds |
| `navigation.js` | where the map lets the player walk, and route finding |
| `walk.js` | walking outdoors: along the screen's axes or a click's route from above, wherever the visitor faces at eye level, and the footfalls |
| `save.js` | the visit's progress in browser storage: a versioned save, merged field by field into the defaults, with migrations for changed fields |
| `doors.js` | in and out of the walkable rooms: fetching a room and what draws it, the changes of state, and the address that names the open room |
| `hud.js`, `toast.js` | the quest card, conversations and the journal; and toasts |
| `activities.js` | quests, flowers, fishing, the orchard harvest, the market's deliveries and stalls, birdwatching at the marsh's hide, pressing the old wood's flowers, the allotment beds, the quarry's fossils, the line Miss Juniper's pupils shout when the player scores |
| `market.js`, `marsh.js`, `wood.js`, `allotments.js`, `quarry.js` | the market's trade, the hide's birdwatching, the wood's flower pressing, the allotment beds' renting, sowing, growing and harvesting rules, and the quarry's fossil hunting with Agnes's hammer, as pure decisions on the save's state |
| `school.js` | the school's football match: eight children, a ball and two goals stepped as a pure simulation, with the player able to kick the ball |
| `rosewood.js` | Rosewood's treasures (what Bark digs up), the jigsaw, and the footstep trail Bark follows, as pure decisions |
| `interactions.js` | the prompt and what E does |
| `touch.js`, `touch-controls.js` | touch mode, which iPhones, iPads and other finger-first devices get instead of the mouse and keyboard: which devices get it (pure, in `touch.js`), the village view's tap, drag, pinch, twist and two-finger tilt, and the thumbstick that walks in first person and in the rooms |
| `browser.js` | the page as an app on phones and tablets: full screen, the Home Screen note, and resizing after a turn |
| `debug-api.js`, `fingerprint.js` | `window.__willowmere`, which tests and benchmarks use, and the line it prints for each object in the scene |

Game text lives in `src/content/` (journal, landmarks, neighbours, and one file per region with residents). Keep new logic out of `game.js`: add it to the module it belongs to, or a new one, and keep pure decisions free of three.js and the DOM so `@logic` tests can run them in Node.

### The engine

`src/engine/` holds what the village and the rooms share. Only `input.js` touches the DOM; the rest are pure and type-checked, and `tests/engine.spec.js` plays them without a browser.

| Module | Owns |
| --- | --- |
| `loop.js` | the clock: 60 steps a second whatever the frame rate, then one picture |
| `blend.js` | the picture between the last two steps: `mix`, `mixAngle` and `createTrack` |
| `states.js` | where the visit stands (title, village, a room's door, a room), the village's view, the overlays on top (dialogue, journal, pause, photo), and which actions each accepts |
| `actions.js` | the action map: what each key means, what is held, the thumbstick and turns of the head |
| `input.js` | the keyboard and pointer adapters, pointer lock included |
| `character.js` | the visitor's body: pace, collision and sliding, the ladder's line, where they look |
| `colliders.js` | the collision test for every shape, and the grid that files the outdoor colliders by map chunk |
| `events.js` | the three events modules tell each other: `quest`, `save` and `sound` |

`renderer.setAnimationLoop` calls the loop with the time since the last frame. It runs the steps that time covers, then draws once, `alpha` of the way between the last two steps. **Rules go in a step** (`step(dt)`, always 1/60 s): walking, residents who turn or stroll, the deer, the football match, fishing, what ripens, notes that time out. **Looks go in the picture** (`draw` or `update`): a pose, a swaying branch, a colour easing toward dusk. A step never asks how long the frame was, so a slow computer sees fewer pictures of the same events. A frame counts for at most 0.25 s, and time with the page hidden is not played.

Something that moves in steps keeps its last two: call `mark()` at the start of the step and draw `at(alpha)`, from `createTrack`. After a move that must not show as a slide, such as entering a room, call `jump()`.

Input waits in a queue with the time it happened, and the step that covers that time takes it up, so a slow frame's steps each see the keys as they were. Presses (E, J, a tool) act at once. The head turns in the frame that brought the pointer's move; the next step then takes it up. Game code asks `actions` for an action and never for a key: to add one, name it in `KEYS`, say which states accept it in `states.js`, and answer it with `actions.on(name, …)`.

A change of state goes through `states` (`knock`, `enter`, `leave`, `setView`, `open`, `close` and so on), which refuses one that cannot happen from where the visit stands. `game.js` listens with `states.on` to let go of every held key when the state changes.

### Touch mode

iPhones, iPads (including iPads whose Safari reports a Mac) and other devices whose main pointer is a finger start in touch mode; settings' Controls choice, or `?touch=1` / `?touch=0`, overrides it. Touch mode puts the class `touch` on `<html>`, and every rule for it in the stylesheets hangs off that class, so a desktop, which never gets it, keeps the mouse and keyboard controls exactly as they are. Elements marked `touch-only` or `desktop-only` show in one mode only.

In touch mode `touch-controls.js` reads the canvas instead of the engine's pointer adapter, and feeds the same actions: in the village view a tap walks or talks (on lifting, so a drag is not a tap), one finger pans, two pinch to zoom, twist to turn and slide up or down to tilt, and Reset view puts the view back; in first person, and in every room, a thumbstick takes a finger landing in the lower left, and any other finger looks around. The page itself neither scrolls, bounces nor zooms; `#game` is inset by the safe area, so the HUD clears the notch and the home bar while the scene fills the screen. `public/manifest.webmanifest` and the icons that `node scripts/make-icons.mjs` draws let the game open full screen from the Home Screen.

## The renderer

Every page draws with Three's `WebGPURenderer`, which draws with WebGPU where the browser has it and with its own WebGL 2 backend elsewhere. The game keeps its save under the key `willowmere.save.v1`, as it did when it drew with `WebGLRenderer`, so a visit carries on where it left off. The game's browser tests play on both backends ([tests](#tests-and-the-debug-api)).

| Module | Owns |
| --- | --- |
| `src/render/village-picture.js` | the village's *picture*: what `src/game.js` asks of the page that draws it, which it describes at its top |
| `src/render/renderer.js` | making the renderer, and [making it again](#when-the-browser-takes-the-graphics-away) when the browser has taken the graphics away. `?backend=webgl` in the address forces the WebGL 2 backend, and `?inspector` opens Three's Inspector on a development server; the build leaves the Inspector out |
| `src/render/pipeline.js` | a frame's way to the screen: the scene at four samples, with the height of each opaque surface in its alpha for the water, its bloom, then tone mapping; and compiling the scene ahead of its first frame |
| `src/render/bloom.js` | the village's and the rooms' bloom, at a quarter of the picture's resolution and below, in the shape `src/bloom-shape.js` gives it |
| `src/render/whole.js` | showing all of a scene, or of what is to join it, for a moment, to compile it or draw its first shadow map; and having a frame's new pipelines made aside, so that the frame does not wait for them |
| `src/render/shadows.js` | in which frames the sun's map is drawn, and what casts in it |
| `src/render/shading.js` | the village's own materials, in TSL |
| `src/render/sky.js` | first person's sky, in TSL |
| `src/render/lamps.js` | the lamps' light, as one light that loops over the lamps in reach |
| `src/render/water.js` | the water: stepping the solver, drawing reflections and showing each body's surface (see [Water](water.md#how-it-is-drawn)) |
| `src/render/water-nodes.js` | the solver's and the surface's shaders, in TSL |
| `src/render/room-picture.js` | a room's way to the screen, and the pub study's: the room, the contact shade of `ao()`, its bloom, then tone mapping |
| `src/render/room-shading.js` | the rooms' own effects, in TSL |

**Materials.** Three turns the world's plain materials into node materials by itself. The few that need a shader of the village's own go through `shading`, a set of functions that each take a plain material and give back the one to draw with: wind in the leaves, the reeds and the grass, wet stone, tree crowns, and points. `createWorld` takes the set, `tslShading` in `src/render/shading.js`, from the picture. A builder asks `shading` for the effect and never writes shader text itself; `tests/renderer.spec.js` checks that the whole map draws through the renderer's own materials, with no GLSL of its own and no hook into three's. A region's builder finds the set at `world.shading`.

**Rooms.** `src/interior.js` walks the visitor round a room and leaves the drawing to the room's *picture*, `src/render/room-picture.js`, which it describes at its top. A room's builder gets `shading` from its picture and asks it for fires, skies, shafts of light, soft shadows and dust, from `tslRoomShading` in `src/render/room-shading.js`. The shade where things meet is Three's GTAO, which darkens the crease itself. A room's lights are plain lights, each with its cached shadow map. The WebGL 2 backend multisamples by the number a quality asks for, WebGPU by four or not at all.

**Shadows.** A material's moving vertices and its mask apply in the shadow map too, so nothing has a depth material of its own there. `createSunShadow` in `src/game/shadows.js` fits the map; the picture hands it `createFrameShadow` (`src/render/shadows.js`), which has the map drawn within the frame, and only when something in it may have changed: every frame while the wind blows, and with decorative motion off when the view or a caster has moved.

**What a page downloads.** A module takes Three's classes from `three` or from `three/webgpu`, and both give the same ones from a shared core. `vite.config.js` keeps the core and `WebGPURenderer` with its node library in a file each, and leaves `WebGLRenderer` out, so no page fetches a renderer it does not draw with (`tests/build.spec.js`). A module must not import what only `WebGLRenderer` has, such as `ShaderChunk`, nor make a `ShaderMaterial`, which `WebGPURenderer` cannot draw. Nor may it import Three's whole namespace from `three` and hand that on: Rollup then keeps all of `three`, `WebGLRenderer` included. Import what a function needs where it stands, or take the namespace from the page, as `src/game.js` does: `src/main.js` hands it `three/webgpu`'s.

**Compiling ahead.** A shader compiled in the frame that first needs it stops that frame, and on a first visit a view's worth of them stops the page for seconds. So the page compiles everything before its first frame, behind the loading screen, and `tests/renderer.spec.js` walks all over the map to check that nothing compiles later. `pipeline.compile(cameras)` covers all that is in the scene by then, hidden or not, from each kind of camera; add what draws with a new material before that call, or through the streamer, which compiles a piece, its shadow included, before it joins. `compileAsync` cannot reach the rest of a frame: the shadow casters, the glow, the output and the water's solver. So until the village is first shown, its frames have the pipelines they are the first to need made aside (`makePipelinesAside`): a draw whose pipeline is not ready is left out, and the loading screen stays until three frames in a row have drawn whole. A pipeline asked for within a frame stops the browser's drawing until it has compiled, a second and more on a first visit, so `tests/renderer.spec.js` checks that none is, from the first frame until the map is in. A caster new to the scene by any other way is drawn into the next shadow map once by itself, hidden or not, with its pipeline made aside; the map is drawn again once it is ready. Mark a mesh that casts only close up with `userData.castsShadow`, as `src/deer.js` does. What draws elsewhere compiles its own:

- A scene of its own, such as a room, has a pipeline of its own: await its `compile` before the first frame that shows it. The village goes on behind a room's door meanwhile. `tests/renderer-rooms.spec.js` checks that a room compiles nothing once it is open, by day or in the evening.
- A pass that draws the scene into another target draws with what the scene compiled, as long as its target has the scene's format, samples, depth and stencil and its camera is of a kind the scene compiled for. Three compiles every material again for anything else. The water's reflections take four samples for this reason alone (`SAMPLES` in `src/render/pipeline.js`). A pass that cannot match needs `renderer.compileAsync(scene, camera)` with its target set and `renderer.depth` as the target has it.
- A compute pass needs `renderer.compileComputeAsync`.
- Await one such call before the next: in Three 0.187 they share their state, and two at once fail. While one runs it also leaves its target set, so a frame drawn meanwhile must set its own first.
- Give each texture slot of a material a texture of its own, such as a bump map that is a `clone()` of the map, which shares its picture. Three 0.187 gives two slots that hold the same texture one sampler. It judges that while it writes the shader, from a reference that all materials share and that each frame drawn during a paused compile sets again. So such a material comes out as one shader or another, and the other compiles again later.

### When the browser takes the graphics away

A computer that wakes, or a graphics driver that restarts, takes every texture, buffer and shader with it. The page is told, and gets empty graphics back a moment later. What was drawn once has to be drawn again, so that the village, a room, the pub study or the water and tree studies look as they did without a reload (`tests/context-loss.spec.js`).

- **The renderer.** `WebGPURenderer` stops for good, so `createRenderer` makes a new one on the same canvas and hands it to the page's `onRemade`. Never keep the renderer in a closure that outlives it.
- **Shadow maps and surroundings.** A map that is not redrawn every frame comes back empty, and a room's surrounding light too. `interior.restore()` draws them again; whatever else is drawn once and kept needs a place there.
- **The water.** `world.water.restore()` starts it over from still water, with new reflections and a new copy of the scene to refract.
- **Painted textures.** A restart of the browser's graphics process also empties every ordinary 2D canvas, so a texture painted on one would come back black. Paint on `createPaper(width, height)` from `src/paper.js`, which keeps its pixels in the page's own memory.

## The world

- `src/world-layout.js` holds the map's bounds (walk box, camera clamp, shadow extent, plantable area), the 16 × 14 m chunk grid, the named areas behind the location label, `terrainHeight(x, z)` and `chunkRandom(cx, cz)`. Read limits from here instead of hard-coding them.
- `src/world.js` puts the world together: it creates the water and the chunk grid, calls the village's builders, joins the brook's and the regions' colliders, bakes the village, and exposes `addStreamed`, `addLamps`, `animate` and `trees` to streamed regions.
- `src/village/` builds the village, one module per part: `kit.js` (the shared random stream, materials, textures and the `box`/`cyl`/`orb`/`beam`/`label` helpers), `ground.js`, `paths.js`, `brook.js` (and the bridge), `buildings.js`, `fountain.js`, `furniture.js` (benches, fences, the kitchen garden's enclosure), `lamps.js` (lamps and the fixed light pool, which `src/render/lamps.js` shades), `plants.js` (trees, shrubs, meadow, reeds, lavender, cobbles), `accents.js`, `rosewood-yard.js` (Rosewood's kitchen extension and back garden) and `rears.js` (the backs of the four houses, from the `HOUSES` table in `buildings.js`: rear gables, back doors, windows, gutters and what each household keeps out the back). The last two draw no random numbers; their small detail (climbing roses, pots, beds, knobs, logs, sacks) is built with `fine.js` into one vertex-coloured mesh per place, which `world.js` keeps out of the bake and registers like a streamed mesh with `far`, so it hides zoomed far out. The builders draw from one random stream in the order `world.js` calls them, so a new `rand()` call, or a reordered builder, moves everything placed after it. Give new village features their own seeded stream, as `garden.js` does. `node scripts/world-fingerprint.mjs <out.json>` hashes the whole world without a browser; compare its output on `main` and on a branch to show a refactor changed nothing.
- `src/bake.js` holds the chunk grid's bake, which merges the village's static meshes per chunk, material and shadow role, first person's detail range, and the small detail and thin shadow casters the overview drops when zoomed far out. `src/geometry-weld.js` then shares the vertices merging left as copies, for the village after the bake and for each streamed mesh.
- `src/streaming.js` builds everything beyond the village after the game starts, 4 ms of each frame at a time: the job nearest the player runs to its end, its meshes are welded in slices (`weldInSlices` in `src/geometry-weld.js`), and its shaders compile (including the water's reflection variants) before it joins the scene. A builder that cannot finish a step in a few milliseconds is a generator wrapped in `sliced()` (`src/regions/sliced.js`).
- Scenery: `src/trees.js` (branching trees, leaves, wind, levels of detail), `src/flowers.js`, `src/bushes.js`, `src/reeds.js`, `src/riverbank.js`, `src/planters.js` (pots, window boxes, beds), `src/garden.js` (the kitchen garden); first person's sky is `src/render/sky.js`.
- Life: `src/life.js` (the traveler, residents and wildlife), `src/people/` (how a person is built), `src/cats.js`, `src/deer.js` (the doe and fawn), `src/fishing.js` (the millpond's cast and bite).
- The doe and fawn roam the orchard hill, the old wood and the open fields south-west of it. Where they go is pure rules in `src/game/deer.js`: the doe grazes, looks up and walks on in short hops toward a far goal, stares at a visitor who comes near, and bounds away from one who comes closer or keeps coming; she forgives one who stands still. The fawn walks her trail of footprints a pace and a half behind her, and skips off to play near her while she grazes. Every step either takes is along a straight segment checked clear of the world's colliders, filed in 4 m cells. `src/deer.js` builds each animal as one `SkinnedMesh` (some forty painted parts bound rigidly to fifteen bones), so each is one draw and one shadow caster, and poses the bones every frame: a walk, trot or bound by speed, the legs upright on a slope, the head down to graze, ears and the white tail flag. They stream in through the streamer like a region's piece, so their skinned shaders compile off the main thread, and hold still with decorative motion off.
- People: a resident's definition (in `src/life.js`, or `src/content/` for those who stream in with a region) carries a look: `garment`, `hat`, `hairStyle`, `apron`, `carry` and so on, and an unknown name throws. `src/people/index.js` assembles a figure and animates it, `clothes.js` covers neck to boots, `heads.js` faces, hair and hats, `props.js` what is held or worn, `kit.js` the verbs they build with, and `shapes.js` the shared shapes. Clothes are laid over a body's profile (`panel`), so they follow its curve. Only `walks` keeps hips, knees and elbows; everyone else's fold into the parts that move. `src/life.js` then skins each figure (`skinParts`): every joint that holds parts is a bone, and the parts merge into one skinned mesh per finish and shadow role, so a figure draws twice and casts once however many joints it has. A shape's `tone` attribute paints pleats, combed hair and plaited straw into the vertex colours when the parts merge, for no draw or texture.
- Presentation: `src/paper.js` (the canvases that textures are painted on), `src/effects.js` (gathering, planting and watering particles), `src/visibility.js` (the player's silhouette behind scenery), `src/audio.js` (synthesized ambience), `src/icons.js` and `src/style.css`.
- Water: `src/water-bodies.js` (the pools and what falls into them), `src/water-mirror.js` (a reflection's camera), `src/water-field.js` (how deep a body of water is at rest, which the brook's bed and the reeds read too) and `src/water-bounds.js` (the part of the screen a surface covers) keep the water apart from how it is drawn; `src/render/water.js` and `src/render/water-nodes.js` draw it. All are described in [Water](water.md).
- The walkable rooms: `src/rooms.js` (the list of rooms, and what a room's builder returns), `src/interior.js` and `src/interior.css` (camera, interactions, pause menu, entry and exit, shared by every room), `src/render/room-picture.js` (how they are drawn: occlusion, bloom and quality), `src/render/room-shading.js` (the shaders of their fires, skies and dust), `src/room-environment.js` (the soft light all round them), `src/interior-movement.js` (the engine's character at an indoor pace, inside a room's walls), `src/interior-kit.js` (the rooms' seeded random stream, materials, primitives, `paintFlat`, which folds flat colours into a few vertex-coloured materials, and the bake that merges a dressed room by material), and one builder per room: `src/bakery.js` (The Daily Loaf), `src/rosewood.js` (your cottage: hall, living room, bedroom, kitchen and back garden, and Bark), `src/pub/room.js` (The Drowsy Heron), `src/windmill/room.js` (the old windmill), `src/post-office/room.js` (the post office), `src/thistledown/room.js` (the B&B), `src/copper-kettle/room.js` (the tea room) and `src/mill/room.js` (Willow Mill). A room returns its scene, shadowing lights, walkable layout, the points E answers at, and `update`, which draws it; it may add `step(dt, walker)` for its rules, `interact(point)` for activities, `takeNote()` for things that happen on their own, `staticShadows` when nothing that moves casts a shadow, and `diagnostics()`. Each builder is a chunk of its own, fetched with `src/interior.js` when a door first opens. A new room is a builder plus one entry in `ROOMS` in `src/rooms.js`; its words go in `src/content/<room>.js`. Two surfaces that look different and lie in one plane flicker as the visitor moves, the depth test showing one and then the other, so a part that overlaps another stands 3 mm proud of it (2 mm for a decal or an item stacked on another); `tests/room-surfaces.spec.js` looks for any such place from everywhere a visitor can stand.

## Regions

Each area beyond the village (the millpond, the orchard hill, the inn, the market lane, the willow marsh, the old wood, the allotments, the stone quarry, the village school, the old barrows either side of the millpond, and the open fields around them) is an entry in the registry, `src/regions/index.js`. The terrain field, the location label, the open country's grass and soil, walking and click heights, planting, colliders and streaming all loop that list, so a new region adds one line there instead of edits to the core files. The fields an entry may set are documented at the top of that file.

A region has two halves:

- **A layout module** (`*-layout.js`), loaded with the village and free of three.js. It exports the registry entry: label area, ground box, terrain height, decks, water, colliders, grass and planting masks, and `stream`. Anything whose shape matters before the meshes arrive lives here. Colliders can be a shape (`{ minX, maxX, minZ, maxZ, blocks(x, z, r) }`), which `blocked()` tests only inside its box.
- **A builder** that `stream(T, world, game)` loads with `import()` once the village is on screen. It resolves to `{ jobs, ...api }`. Each job is `{ x, z, step(deadline) }`: `step` works until `performance.now()` passes the deadline and returns nothing to be called again, or the finished objects; called with no deadline it runs to its end. `sliced(function* () { ... })` makes such a step from a generator that yields between parts, and no one part may take more than about 3 ms. The rest of the object goes to the region's game logic through `activities.regionLoaded`. `game` carries `life`, for residents (`life.addResident`), `visitor`, whose `position` is where the player stands, `dusk()`, how far into blue hour the day is, and `between()`, how far the picture stands between the last two steps.

Builders make their structures with the shared parts kit in `src/regions/kit.js` (painted boxes, posts, beams, rods and glass, merged into one vertex-coloured mesh plus one glass mesh) and their paths with `src/regions/lines.js`, rather than their own helpers. They register meshes with `world.addStreamed(mesh, { detail })`, animations with `world.animate(x, z, update)` and lamps with `world.addLamps`, seed their layout with `chunkRandom(cx, cz)` and seat placements on `terrainHeight(x, z)`. Trees on raised ground share the village trees' resources through `world.trees`, as `src/regions/orchard.js` shows. [Rendering performance](performance.md#checklist-for-changes) lists the rules that keep a streamed region cheap.

A region needs no ground of its own. The old barrows (`src/regions/barrows-layout.js`) are meshes laid over the ground other regions and the fields already have, and their `deck` is the mounds' surface, so the player walks up and over them; their grass mask keeps the meadow off the mounds and their builder grows the same blades on top. Their west side sits inside the millpond's and the orchard's label areas, so it has a label-only entry (`westBarrowsRegion`) ahead of those two in the list.

A region with gameplay usually also adds pure rules in `src/game/<region>.js`, its words in `src/content/<region>.js`, a benchmark viewpoint in `scripts/benchmark.mjs` and a draw budget in `tests/performance.spec.js`.

An interactable may carry `y`, the ground it stands on; it then answers only to a player standing within 0.9 m of that height, so a spot up on a ledge stays quiet to someone walking beneath it.

### The stone quarry

The map's south-west corner, south of the old wood and west of the allotments. `src/regions/quarry-layout.js` raises an L-shaped ridge along the west rim and the wood's south edge and cuts its inner corner away in two lifts: a bench 1.7 m above the floor, and the ridge's grassy top above that. Each lift drops at a straight face along a line of the ground mesh's 0.4 m grid, which is what makes the faces sheer: `liftAt(x, z)` says which lift a point is on, and the ground there is the ridge cut down to that lift's level (`liftHeight`), so the ground jumps at a face line instead of sloping. `FACES` samples each face's ground above and below every grid step; the builder fills that drop with a vertical backing and stands bedded blocks in front of it, and the walking collider is one shape that keeps walkers clear of every stretch taller than a stride, from above and below. Where the ridge tapers away, its faces shrink to a step and the bench's east end runs down into the flank, which is how walkers reach the bench and the top. The floor is level with the lawn and runs out into the fields.

`src/regions/quarry.js` streams in the ground (each grid cell on its own lift's heights), the faces, the cart track from the allotments' west gate and the footpath from the wood's south trail, the works (a derrick crane whose load sways, the mason's lean-to with a lantern, the banker, block stacks, a split block, the spoil heap, a stone cart, the board, ladders and a fence along the brow), rubble, gorse and Agnes, the mason. `src/game/quarry.js` holds the fossil rules: Agnes lends her hammer the first time you talk to her, and each of six fossils turns up once at its own spot on the floor, the bench or the ridge's top. Its words are in `src/content/quarry.js`.

### The village school

The map's south-east corner, south of the market lane and east of the marsh, on the open country's flat grass. `src/regions/school-layout.js` places the schoolroom (a tall stone room with a cross gable, a bellcote and a porch), the two-storey schoolhouse against its east gable, the tarmac playground in front, the football pitch beyond, the railings round the lot with the gate in their north side, and the path from the market's footpath to the gate; its colliders, grass and planting masks load with the village.

`src/regions/school.js` streams in four jobs: the grounds (pitch stripes and lines, tarmac, chalked hopscotch and the gravel path), the schoolroom with its sign and Miss Juniper, the schoolhouse with the fences, swings, goals and the rest, and the children. `src/regions/school-kids.js` builds the eleven children a child per slice: each one's people-kit parts are bound rigidly to bones of one shared skeleton, so all of them draw as one skinned mesh up close and one coarser skinned mesh far out (`world.farDetail()` says which), with their contact shadows in one instanced mesh. Eight play the match in `src/game/school.js` (each side a keeper and three runners); the others are on a swing, with a skipping rope and at hopscotch. The match plays on out of sight, a step at a time; the children are posed only while the pitch is in view. The player kicks the ball by walking into it, and a goal they score earns a line from `src/content/school.js`.

## The Drowsy Heron

The inn is designed once, as one continuous building inside and out, in `src/pub/`, and that design appears three ways: whole in its study, as a walkable room, and as a lean outside on the map.

- `layout.js` is the design on paper, with no three.js: dimensions, walls and their openings, every table and bed, the stair, the storeys' colliders and the walk's floor heights. The builders, the study's walk and the plan drawing all read it, so a table moved here moves everywhere. Set out from it, the plan is an E: a central range between two gabled wings, with the gallery (the front balcony) in the gap.
- `parts.js` paints the materials to known sizes in metres and holds the shared parts: hewn timbers, walls pierced by openings, leaded lights, twisted chimney shafts. `createStorey` wraps the rooms' kit (`src/interior-kit.js`) for each of the building's three parts.
- `exterior.js` builds the shell, the roof and the yard, `great-room.js` the ground floor, `loft.js` the sleeping loft and the roof's frame, and `props.js` the furniture they share. `index.js` assembles them into `ground`, `upper` and `roof` groups, which is what lets the study lift the roof and the loft away. `setting.js` is the sky, sun and lamps that the study and the room share.
- `plan.js` draws the measured plans as SVG from `layout.js`.
- `src/pub-study.js` is the page: views and their notes from `src/content/pub.js`, cutaways, the time of day, and walking with the interior walker (`src/interior-movement.js`), swapping colliders as the stair changes storey. It draws through the rooms' picture (`src/render/room-picture.js`), with the contact shade indoors.

The roof's pitches are chosen so its planes meet exactly: the wings' slopes run through the main slope, and the line where they cross is the valley. The wings' upper rooms have flat ceilings, so nothing of that junction shows indoors.

On the map it is a region like any other. `src/regions/heron-layout.js` sets the design down north of the market square, at 0.82 scale among its neighbours, facing south as every building does so the overview's camera sees its front. `src/regions/heron.js` runs the same `exteriorSections` from `exterior.js` with lean parts and flat colours, a section per slice of the streamer, so the outside cannot drift from the design. Nothing inside is built there; its door (E) opens the room.

The room is `src/pub/room.js`, one line in `ROOMS` like the others, with one addition to the room contract that any room may use: `eyeAt(walker)` says how high the eye stands, since the stair runs between storeys. The room swaps the walker's colliders as it climbs, and its points answer only on their own storey. It adds no save state: resting in a bed only changes the light of the visit.

## The old windmill

The windmill's door on the orchard hill opens a tower you can climb. Its middle is open from the flags to the cap, with the mill's machinery standing in it, and platforms wind up the wall in the direction of increasing bearing: along a crescent, up a ladder laid against the wall, and onto the start of the next crescent. In order they are the meal floor (the ground, where the flour comes down), the stone floor (with a gangway to a round deck holding the two pairs of stones), the bin floor, the landing with the window seat and the owl, and the dust floor under the cap, where the brake lever and the top windows are.

- `src/windmill/layout.js` is the design on paper, with no three.js: the tower's size (the outside's shape at 2.33 scale, so its proportions follow `ORCHARD.windmill`), floors, ladders, furniture and windows, plus the level rules below. Places are a bearing and a radius from the tower's axis, measured from the door. The outside (`src/regions/orchard-windmill.js`) reads its windows from here too, so a window seen from the path is one you can look out of.
- `parts.js` paints the materials and holds the batch the builders add parts to: every part of one material merged into one mesh, tinted by vertex colour, with UVs in metres and the grain along a timber's length.
- `tower.js` builds what stays still, `machinery.js` the moving trains (each wheel's speed follows from its radius and its neighbour's, with nothing that moves casting a shadow), and `setting.js` the sky, sun, shafts of light, flour dust and lanterns. The hill and fruit trees seen from the windows are the real ones from `orchard-layout.js` at the tower's scale, and past them is a painted panorama whose horizon stays at the eye.
- `room.js` is the room itself, one line in `ROOMS` like the others. It adds no save state.
- `sails.js` is the sails and their brake, with no three.js, shared by the room and the orchard's windmill: whichever is drawn steps them, so the brake leant on upstairs holds the sails seen from outside until it is let go. Like the room, it is not saved, so a reload lets the brake go.

A level is a floor or a ladder. `levelAt` moves a walker onto a ladder when it walks in between the rails from a floor that ladder touches, and off when it walks out past either end, so walking past a foot does not pick you up. `collidersFor` gives the shape for a level: a floor's boards and furniture, or a ladder's narrow lane. `railAt` gives the line a walker keeps to on a ladder, which the walker takes as the layout's `rail(x, z)`: the walking keys then go along the ladder, up it when you face up it and down it when you face down it, at a pace where one footstep's walking is one rung, and turning to look around does not stop you climbing. Any room may use `rail`, and the collider shape `{ blocks(x, z, clearance) }`. Rooms with more than one level may also add `place(pose)`, which lets a test or benchmark stand the walker on a level with `placeInterior({ level, ... })`.

Moving the walker along a curved wall or a turned box needed one general change: when neither axis alone is free, it now slides along the surface by the part of the push that goes that way, and walking straight at a surface still stops dead.

## The post office

The room behind the green door on the market lane, built in `src/post-office/`. Its plan is pure data, as the inn's is, so `@logic` tests walk the same floor the builders dress.

- `layout.js` is the plan, with no three.js: the three spaces (public hall, sorting office, back room), every opening, where each fitting stands and the colliders round it. `FIXTURES` gives the point each thing answers at, read by the builders and by the words in `src/content/post-office.js`, so the two cannot drift. Its door and big window are on the same sides as outside, and the chimney breast is under the roof's stack.
- `parts.js` adds to the rooms' kit what a room of many small parts needs: sharp boxes at 12 triangles, rods between points, boxes textured in metres so a wall's pieces line up, and `mergeGroup`, which merges a moving group's parts, since the room's bake leaves moving things alone.
- `surfaces.js` paints the repeating surfaces and colours, and a shared 2048 atlas that holds every sign, notice, label, stamp and postcard, so a hundred pieces of lettering cost one material. Pieces are collected first and packed tallest first when it is painted. `district-map.js` draws the framed map from the regions' own layouts, so a lane that moves on the map moves on the wall too.
- `shell.js` builds the fabric, with real openings that the sun comes through, and the painted views out of each window. `counter.js`, `sorting.js`, `hall.js` and `back-room.js` dress one space each and return what moves. `room.js` puts them together with the lamps and the sun, and answers E.

It adds no save state. `state` is read once on entering, to put Bram's loaf on his side table once you have delivered one. Everything that moves stays out of the bake and the shadow map, so its one sun map is drawn on opening and kept.

## Thistledown

The village's bed & breakfast, kept by Dot Pennyfeather, who is always just out of sight. Outside it is the cottage at (−15, −3), signed in `src/village/buildings.js`. Inside it is a two-floor house in `src/thistledown/`, set out in metres with the eye at 1.62 m, as in The Drowsy Heron.

- `layout.js` is the house on paper, with no three.js: each floor's walls and their doors and windows, where the big furniture stands, the stair, the floors' colliders and floor heights, which room a point is in (`zoneAt`), and what can be seen from each room (`SEEN_FROM`). The builders and the walker both read it.
- `materials.js` paints the wallpapers, floors and fabrics, and holds the sheet: one texture for every small picture, label and notice in the house, so a hundred of them are one material. `parts.js` is the furniture and tableware, bound to one room by `createParts`; a room is written in floor coordinates, and `fuse` merges a moving group into a single draw.
- `shell.js` builds what every room shares: walls with their finishes, doors, windows and curtains, floors, the roof's slopes and the stair. `ground-floor.js` dresses the hall, breakfast room, kitchen and sitting room; `upper-floor.js` the landing, Goldfinch, Linnet and the bathroom; `outside.js` is what the windows look out on.
- `room.js` puts them together and answers the room contract, including `eyeAt`: the walker's colliders swap as it climbs and points answer only in their own room, so nothing is reached through a wall or ceiling. Its words are in `src/content/thistledown.js`, and breakfast at the hatch is pure rules in `src/game/thistledown.js`. It adds no save state: a breakfast or a nap lasts only for the visit.

## The Copper Kettle

Hazel's tea room on the market lane, built in `src/copper-kettle/` the way the post office is, and from its parts kit (`src/post-office/parts.js`). Hazel is out on the terrace with a tray, so the visitor has the place to themselves.

- `layout.js` is the plan, with no three.js: the tea room, the space behind its counter and the kitchen, every opening, the tables and chairs, where each fitting stands and the colliders round it. Its door, bay, east window, side windows, rear window and chimney breast are where the outside has them (`src/regions/market.js`), scaled up as every room is. The room's scan lets the last metre of an approach pass through anything, a wall included, so `answersFrom` keeps each point to its own side of the partition, and the urn to the space behind the counter; the room's points read it through `available`.
- `surfaces.js` paints the boards, quarry tiles, sprigged wallpaper, sage matchboard, brick, gingham, chintz and rag rug, and one 2048 sheet for every label, card, photograph, page and the chalked menu.
- `shell.js` builds the fabric and the painted views out of each window; `tea-room.js` and `kitchen.js` dress the two spaces and return what moves; `room.js` adds the lamps and the sun, answers E and animates: a slice comes off the sponge (the cake is eight wedges, re-merged into one mesh on each cut), the pot pours and the cup fills, the scone tray fills, the oven door drops, the record turns, Crumpet purrs, and sitting by the fire brings the evening.

It adds no save state. `state` is read once on entering, to put Finn's loaf on the counter once Hazel has had one (`hazelHasLoaf` in `src/game/market.js`).

## Willow Mill

The water mill on the green, at (17, −7) with its wheel on the brook, opens from its front door as one big room: the ground floor, with the wheel's gearing turning in it. Amos the miller is out with the cart. It is built in `src/mill/` the way the Copper Kettle is, from the post office's parts kit.

- `layout.js` is the plan, with no three.js: every opening, the drive (the axle's height and place, the pit, the pit wheel, the upright shaft, the wallower, the great spur wheel, the stone nut and the stones), where each fitting stands and the colliders round it. Its door and windows are where the outside has them, scaled up (`MILL.scale`): the front and east windows in `src/village/buildings.js`, the back door and window in the house backs (`src/village/rears.js`), and a small west window onto the wheel, which `buildings.js` reads from this plan.
- `wheel.js` is the one water wheel, shared like the windmill's sails: the village's model steps it while its chunk is drawn, the room steps it while you are inside, and the sluice lever in the room drops the gate, so the wheel runs down and stands outside too. It has no three.js, so `@logic` tests run it.
- `surfaces.js` paints the flags, limewash, loft boards, hessian, chalkboard and bin stencils. `shell.js` builds the floor and the sunk pit, the walls, the loft's joists and the hoist's trapdoors, the doors, windows and painted views, and outside the west window the wheel itself in its race. `machinery.js` is the gearing, the tun, hopper, shoe and meal sack, and the sluice lever, each moving train merged by material; `fittings.js` is the rest; `room.js` lights it and answers E: the sluice stills everything, the hopper takes a scoop and the stones empty it into the meal sack, a full sack is tied off, the hoist lifts a sack up through the trapdoors, the bolter's crank turns, the mouse goes home, and the rocking chair brings the evening.

It adds no save state: the sluice, like the windmill's brake, is let go on a reload.

## Tests and the debug API

`npm test` runs every Playwright spec in `tests/` against a Vite server it starts on port 5174. Tests tagged `@logic` import pure modules and never open a page; `npm run test:logic` runs only those, in parallel, in seconds. `npm run typecheck` runs TypeScript over the JavaScript files that start with `// @ts-check`: the pure modules, where JSDoc types such as `SaveState` (`src/game/save.js`) and `Region` (`src/regions/index.js`) catch a misspelled field before it ships. Other files are not checked; add the line when a module is pure. A module a test imports into a page, such as `tests/water-probe.js`, ends in `-fixture.js` or `-probe.js`. When the dev server starts, it bundles the packages those modules import, as it does for the pages' scripts (`vite.config.js`), so no page meets a new package later and loads a second copy of three. CI (`.github/workflows/ci.yml`) builds, type-checks, runs the logic tier, and runs the one `@smoke` test in `tests/smoke.spec.js`, which suits software WebGL. Playwright uses `CHROME_PATH` when set, installed Chrome on macOS, or Playwright's Chromium (`npx playwright install chromium`).

Browser tests drive the game through `window.__willowmere` (`src/game/debug-api.js`). It reads state (`getState`, `getPlayer`, `getView`, `getDeer`, `getFishing`, `getOrchard`, `getMarket`, `getMarsh`, `getWood`, `getAllotments`, `getQuarry`, `getSchool`, `getChunks`, `getStreaming`, `getWater`, `getInterior`), moves the player (`moveTo`, `findPath`, `blocked`, and `placeInterior` indoors) and the school's ball (`placeSchoolBall`), reports rendering work (`getDiagnostics`), and overrides rendering for measurements (`tune`, `tuneInterior`, `setAdaptiveResolution`). `getSceneFingerprint()` hashes every object's transform, geometry, material and instances, so a refactor that must not change the world can compare it before and after, with frame-locked screenshots. Write a test that plays the game with `testOnEach` (`tests/pages.js`), which runs it on each of the renderer's backends; the WebGPU run skips itself where the browser has no WebGPU, as in CI.

| Spec | Covers |
| --- | --- |
| `smoke` | the village loads, draws and starts without errors (CI) |
| `engine` | the engine (logic): the same inputs give the same positions at any frame rate, each change of state, what each key means in each state, the collider grid and the events |
| `rooms`, `build` | the build gives each room a chunk of its own, and no page `WebGLRenderer` (logic) |
| `renderer` | what [the renderer](#the-renderer) adds to the game's own tests, on both backends: a clean console in every view and quality, the map's materials, that nothing compiles once it is seen, a save from before the switch to `WebGPURenderer`, when the sun's map is drawn and what casts in it, the wind, and the tree study; that WebGPU draws the village and each of its materials as WebGL 2 does; and that a browser without WebGPU opens on WebGL 2 with a clean console |
| `renderer-rooms` | the eight rooms, on both backends: in and out of each, a clean console, and nothing compiled after a room opens; and that WebGPU draws each room and its contact shade as WebGL 2 does |
| `context-loss` | the village, a room, the pub study, and the water and tree studies on both backends look the same after [the browser takes the graphics away](#when-the-browser-takes-the-graphics-away) |
| `village` | the welcome quest, interactions, garden, journal, photo mode and saved progress |
| `journal`, `save` | the journal's entries; saving, loading, old saves and blocked storage |
| `camera`, `first-person`, `mobile` | the overview camera, first person, and the phone HUD and touch mode's gestures and thumbstick |
| `navigation`, `routing` | collision and route finding; click-to-walk across the map and the lantern light pool |
| `world-layout`, `chunks`, `streaming` | the map's bounds, regions and terrain; the chunk bake; streaming and first person's distance limits |
| `millpond`, `orchard`, `market`, `marsh`, `wood`, `allotments`, `quarry`, `school` | each region's layout, crossings, routes and activities |
| `cats`, `puppy`, `trees` | wildlife, Lily and Pip, and tree geometry, culling and detail levels |
| `deer` | the doe and fawn's range, roaming, fleeing and following (logic), and their skinned models standing on the ground |
| `people` | that residents batch tightly wherever they come from, feet stay on the ground standing and walking, and each resident's far copy keeps their shape |
| `water` | the water solver, captures and refraction on both backends, the world's six waters on WebGPU against WebGL 2, and the study (see [Water](water.md#verification)) |
| `interior` | the walkable bakery and its rendering settings |
| `room-surfaces` | the eight rooms, looked at all round from every place a visitor can stand on every storey: no two surfaces that look different lie in one plane |
| `rosewood` | Rosewood's rules (logic), its front door, rooms, Bark's following, fetch, dig and the other activities, and its draw budget |
| `post-office` | the post office: that every fitting can be walked to and answers from where a visitor can stand, its words and signs (logic), its door on the lane, its activities, the loaf and its draw budget |
| `pub` | The Drowsy Heron: that every room and bed can be walked to, the stair's climb and the site's footprint (logic), the study's views, cutaways, draw budget and walk, and the door, stairs, balcony and draw budget of the room in the game |
| `windmill` | the old windmill: climbing every ladder up and down, reaching every floor and everything E answers to, staying out of the well, headroom and the windows' match with the outside (logic), and the brake bringing the sails to a stand and holding them (logic), and the door, the keys up all four ladders, the brake (still holding the sails outside), the window seat and its draw budget in the game |
| `copper-kettle` | The tea room: that every point can be walked to and answers only from its own side of the partition, its words, the loaf rule and its openings against the outside (logic), its door on the lane, its activities, the thumbstick on a touch screen, and its draw budget |
| `mill` | Willow Mill: that every corner and point can be walked to and nobody steps into the pit, its words, its openings and axle against the outside, and the sluice running the wheel down and back (logic), its door on the green, its activities, the sluice still holding the wheel outside, and its draw budget |
| `thistledown` | The B&B: that every room and point can be walked to, the stair's climb and breakfast's rules (logic), its front door, stairs, rooms and activities, and its draw budget |
| `performance`, `tune`, `resolution`, `shadows`, `shadow-maps` | rendering budgets and the measurement hooks (see [Regression budgets](performance.md#regression-budgets)) |
