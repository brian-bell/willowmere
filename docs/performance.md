# Rendering performance

Willowmere is GPU bound. JavaScript, including movement, collision, route finding and character animation, takes about 4 ms per frame; the rest of the frame is rasterization, and it scales with the drawing buffer's pixel count and with how many times the scene is submitted. This document records how each frame is built, where its time goes, how to measure a change, and what to keep in mind when adding scenery, lights or passes. [Water rendering](water.md) covers the water system's own costs.

## Frame anatomy

The outdoor view, in the order `src/game.js` runs it each frame: the steps the frame's time covers (`step()`), then one picture (`draw()`), as [the engine](architecture.md#the-engine) describes. Steps 2 to 5 are the game's page; [the new renderer](architecture.md#the-new-renderer) draws the reflection and the shadow map within the main pass, the map only when something in it may have changed.

1. **Simulation and bookkeeping (JavaScript, about 4 ms).** The steps: input, player collision against `colliders`, the residents', deer's and football match's rules, and a scan for something to interact with every eighth step. Then the picture: `life.update` for residents, cats, puppy, birds and butterflies, `world.update` for the mill, reeds and water bookkeeping, planting growth, dusk blending, `playerVisibility`, `fitShadow`, the levels of detail by zoom or distance (`src/game/detail.js`: `trees.setDetail`, `bushes.setDetail`, first person's detail range through `world.setDetailFocus`, the overview's far-zoom detail through `world.setOverviewDetail` and `trees.setGroundDetail`), a 4 ms slice of streaming (`streamer.update`, until the open country is built), and `updateResolution`. The scene has `matrixWorldAutoUpdate` off, so `scene.updateMatrixWorld()` runs once here and every pass reuses the transforms.
2. **Water (`world.water.render`).** The GPU shallow-water simulation steps each visible pool in small ping-pong targets (a few draws). At most one pool whose reflection is overdue re-renders the mirrored scene, cropped to the pool's bounds on screen; tree leaves, shrubs and the ground's contact shadows are hidden for that capture, and zoomed far out the people, animals, grass, blossoms and fountain jets too. Refraction is not rendered here: the call arms a one-shot resolve for the main pass.
3. **Shadow pass.** The sun's shadow map (2048 on high in the overview, 4096 in first person) is rendered every frame over a frustum fitted to the receivers in view, writing depth only, drawing only the casters whose shadow can reach the view. It is a render of its own (`src/game/shadow-pass.js`), so what casts can differ from what the main pass draws. Ground slabs, roads and the riverbed receive only.
4. **Main pass (`RenderPass`).** The opaque scene draws into a 4x multisampled 11-11-10 float target (`src/scene-target.js`). Water surfaces have the highest `renderOrder`; the first one blits the parts of the target's color and depth those surfaces can refract from into the refraction texture, then the surfaces and transparent objects draw on top. In first person the sky (`src/sky.js`) draws after the opaque scene and before the water, pinned to the far plane, so it shades only pixels nothing else covered. The overview never sees the horizon and skips it.
5. **Bloom and output.** `SoftBloomPass` runs entirely at quarter resolution or below, and `BloomOutputPass` adds it while tone mapping to the canvas. Nothing touches the multisampled target again at full resolution.

At the default view this is roughly 700 draw calls and 2.3–2.6 million submitted triangles per frame on high quality, spread over the shadow, reflection and main passes. First person from the green submits about 260 draws and 1.1 million triangles. The bakery interior has its own chain, described under [Bakery interior](#bakery-interior).

## Where the time goes (2026-10-30)

Measured on the merged `main` at `08aca42` on an Apple M5 in headless Chrome 156, 1600 × 1000 CSS pixels, `?resolution=fixed`, with `--disable-frame-rate-limit --disable-gpu-vsync` so throughput above 60 FPS is visible, and with no other browser or benchmark using the GPU. Each row changes one thing from the high preset at the default spawn view and records three seconds. Values are mean frame intervals in milliseconds; the saving in parentheses is against the baseline row.

| High quality, one change at a time | DPR 2 (2000 × 1250) ms | DPR 1 (1600 × 1000) ms |
| ---------------------------------- | ---------------------- | ---------------------- |
| Baseline                           | 8.8                    | 7.1                    |
| MSAA off (4x → none)               | 6.3 (−2.5)             | 5.4 (−1.7)             |
| Tree leaf instances hidden         | 6.7 (−2.1)             | 5.3 (−1.8)             |
| All instanced meshes hidden        | 6.2 (−2.6)             | 4.9 (−2.2)             |
| Pixel ratio forced to 1            | 7.0 (−1.8)             | same as baseline       |
| Water simulation and reflection skipped | 7.6 (−1.2)        | 6.3 (−0.8)             |
| Shadow map frozen                  | 7.8 (−1.0)             | 6.4 (−0.7)             |
| Bloom off                          | 8.8 (0)                | 7.0 (−0.1)             |
| Shadows, water and bloom all off   | 6.9 (−1.9)             | 5.8 (−1.3)             |
| First-person view                  | 5.4                    | 4.4                    |
| Overview zoomed out (height 39)    | 9.3                    | 8.0                    |

`BENCHMARK_SCALE=2 BENCHMARK_UNCAP=1 npm run benchmark -- label --ablate` repeats this table through the permanent `window.__willowmere.tune` hook (see [Measuring](#measuring)). A rerun later the same day, two interleaved rounds per row with the desktop browser and the Claude app also drawing on the GPU, reproduced every row's ordering and saving within 0.8 ms, inside the ±1 ms run-to-run noise seen on unchanged code, so the table stands. Every absolute time, the baseline included, was 1–1.6 ms higher in that rerun (9.7 ms at DPR 2, 8.7 ms at DPR 1), which is the cost of the other GPU work rather than of the hook: with no overrides set it adds nothing to the frame. The foliage row there hid both tree leaves and shrubs. Forcing the coarse leaf level at the default view, a row the original run did not have, saved 0.8 ms at DPR 2 and 1.1 ms at DPR 1.

The same method on the previous `main` (`1a2624c`), measured earlier the same day, gave 22.1 ms at DPR 2 (high rendered at pixel ratio 1.75, a 2800 × 1750 buffer) and 12.5 ms at DPR 1. Part of the DPR 2 gain is the pixel-ratio cap; the rest is the single scene submission for refraction, the quarter-resolution bloom, the fitted shadow map and the foliage changes. Balanced measured 8.6 ms and performance 6.5 ms at DPR 2.

With vsync on and dynamic resolution enabled, as a retina laptop runs it, all three presets hold 60 FPS at the default view with a frame p95 of 16.7–16.8 ms, and the animation callback takes 3.8–4.0 ms.

This table predates the [lantern range check and the compact scene target](#cheaper-fragments-and-a-compact-scene-target-2026-11-04) and the [depth-only shadow maps and cropped reflections](#depth-only-shadow-maps-and-cropped-reflections-2026-11-05), so its absolute times are high and its proportions are out of date; [Three.js 0.187](#threejs-0187-without-patches-2026-12-13) then gave some of both back. Rerun it before relying on a row. The [welded geometry entry](#welded-geometry-dark-lanterns-by-day-and-coarse-shrub-shadows-2026-11-06) has each part's share as of 2026-11-06: lighting first, then foliage, multisampling, shadows and water.

What this table says about the next change:

- **Multisampling is now the largest single GPU cost.** The village keeps 4x because 2x visibly steps roof edges and dashes shingle grooves at pixel ratios of 1 and 1.25 (see the antialiasing notes below). A cheaper edge treatment that preserves those grooves would be worth more than any other single pass.
- **Foliage is next.** The remaining detailed tree leaves are about 2 ms at the default view. The coarse level already applies when zoomed out or far away; a further level for the default view, or fewer leaves per tree, is the remaining lever.
- **The frame is no longer purely fill bound.** JavaScript plus draw submission is about 4–6 ms, against 7–9 ms of total frame time uncapped. From here, GPU-only savings return less, and submission cost (about 790 draws) and per-frame JavaScript matter as much. In the uncapped runs above, the measured callback time tracks the frame interval because the driver blocks on queued GPU work, so JavaScript cost can only be read from vsync-on runs.
- **Bloom is small.** It costs almost nothing at retina. Shadows and water were listed here as small too, and were not: see [the entry below](#depth-only-shadow-maps-and-cropped-reflections-2026-11-05). The shadow section explains why a static shadow cache does not pay.

Startup is not optimized and has no regression test: from navigation to the loading screen dismissing takes 1.1–1.6 s in headless Chrome on this machine (DOM content loaded at about 0.7 s), spent generating procedural textures, building and baking the village, and uploading about 53,000 leaf instances. The open country around the village is not part of that: it streams in over the following frames (see [Streaming and distance limits](#streaming-and-distance-limits-2026-10-31)). The production bundle is about 700 KB of Three.js (180 KB gzipped) plus about 400 KB (155 KB gzipped) of game code, split into village, world, interior and water-study chunks and one chunk per streamed region.

Not yet measured: mobile GPUs, Windows integrated graphics, Safari and Firefox, and thermal throttling over long sessions. The narrow-screen path starts on balanced and relies on the resolution scaler. Measure on those devices before tightening budgets or changing the presets.

## Measuring

Measure before and after every rendering change, on an idle machine, and compare differences rather than absolute times.

- **Standard benchmark.** Start `npm run dev`, then run `npm run benchmark -- label` in another terminal. Set `BENCHMARK_URL` if the server is on another port, for example `BENCHMARK_URL=http://127.0.0.1:5174 npm run benchmark -- after`. The script uses the same Chrome selection as the regression tests (`CHROME_PATH`, installed Chrome on macOS, or Playwright Chromium). It opens a fresh browser at 1600 × 1000 and device pixel ratio 1 with `?resolution=fixed`, enters the village, lets the view settle, and samples four seconds at each quality setting, then on high at each region's viewpoint and, at blue hour, when the lamps shine, at the green and the market square from above and in first person. It reports frame intervals, animation-callback CPU duration, draw calls, and submitted triangles, then saves the measurements in `output/performance-label.json`. `BENCHMARK_PAGE=/next.html` measures [the new renderer's page](architecture.md#the-new-renderer) instead, and `BENCHMARK_PAGE='/next.html?backend=webgl'` its WebGL 2 backend.
- **Retina and uncapped runs.** The standard benchmark runs at pixel ratio 1 with vsync, so it saturates at 60 FPS and never exercises the retina caps. For a change that affects fill rate, set `BENCHMARK_SCALE=2` for a device scale factor of 2 and `BENCHMARK_UNCAP=1` to launch Chrome with `--disable-frame-rate-limit --disable-gpu-vsync`. The script keeps `?resolution=fixed`, or the scaler would step down during the run. Headless Chrome paces uncapped frames unevenly, so compare means, not p95. `BENCHMARK_ROUNDS` interleaves several passes over every configuration so drift spreads across them.
- **Interior.** `node scripts/benchmark-interior.mjs label --ablate` measures the bakery at both device scales and can undo each optimization in turn through `window.__willowmere.tuneInterior`. See [Measure the interior](#measure-the-interior).
- **Outdoor ablation.** `BENCHMARK_SCALE=2 BENCHMARK_UNCAP=1 npm run benchmark -- label --ablate` reproduces the table above. After the three presets it runs high quality with one change at a time through `window.__willowmere.tune(settings)`: `samples` (MSAA on the composer's two targets), `foliage` (tree leaf and shrub instances hidden), `leafDetail` (forces `trees.setDetail` to a level), `pixelRatio` (forced, with the scaler standing aside), `water` (skips `world.water.render`), `shadowUpdate` (freezes the sun's shadow map), `bloom`, `sky` (hides the first-person sky), then all of shadows, water and bloom off, followed by the unchanged high preset in first person and at the zoomed-out view. The standard run also measures each region's viewpoint ("high, millpond", "high, orchard", "high, market", "high, marsh", and first person at the orchard, market and marsh), and `--ablate` adds each region at height 30. Each row reports the mean and p95 frame interval, draw calls and triangles. Pass `null` for a key to restore its default; `getDiagnostics().render` reports the effective state, including the number of drawn leaves. Normal play never calls `tune`, and `tests/tune.spec.js` checks that every override toggles and restores.
- **Deterministic counters.** `window.__willowmere.getDiagnostics()` reports `drawCalls`, `triangles`, `geometries`, `textures`, the `resolution` state and the sun's `shadow` bounds. Draw calls and triangles do not depend on machine load, so quote them alongside any timing; they are what the regression tests assert.
- **Sleep.** An idle Mac naps for 2 to 8 s every 15 to 20 s, display on or not. `performance.now()` stops meanwhile, so a nap is one frame of 200 ms or more, and frames between naps run slower too. `caffeinate -i` alone does not stop it; `caffeinate -s -i` does. The Playwright run (`tests/global-setup.js`) and the benchmark and frame-gap scripts start `scripts/keep-awake.mjs`, which runs `caffeinate -s -i -w <pid>` on macOS. Start it yourself for any other timing. `tests/streaming.spec.js` leaves out a gap in which the wall clock ran on while `performance.now()` stood still and annotates the test as slept.
- **Contention.** Numbers taken while another browser, test run or benchmark is rendering are inflated and noisy. Several of the dated comparisons under [Change history](#change-history) were taken that way and say so; the table above was not.
- **What does not work here.** WebGL timer queries (`EXT_disjoint_timer_query_webgl2`) return elapsed times longer than the frame because Apple's tile-based GPU overlaps passes, so they cannot isolate a pass. Updating shadows on alternate frames raises p95 frame time through uneven workload. FPS from any single machine does not transfer; re-run on the target device, especially at higher device pixel ratios.

## Checklist for changes

Each item names the mechanism in the code that a new change has to work with.

- **Static scenery.** Add plain meshes under `createWorld`; the bake (`bakeScenery` in `src/bake.js`, called at the end of `createWorld`) merges them into one draw per chunk, material and shadow role, and removes the originals. Chunks are 16 × 14 m (`WORLD.chunk` in `src/world-layout.js`; the village is the 3 × 3 around the origin), and each batch's bounds hug its chunk, so the main, shadow and reflection passes cull chunks out of view. A chunk's share of a material under 4,000 triangles (`MIN_BATCH_TRIANGLES`) joins the same material's batch in a neighbouring chunk rather than drawing alone. Plain `MeshStandardMaterial`s (no maps, no emissive, no shader hooks, opaque) that differ only in colour are baked onto one vertex-coloured material per finish, so a new colour costs no extra draw. Animated or later-modified objects must set `userData.dynamic = true` or they are frozen into the bake. Transparent materials are not merged. Give flat receivers (ground, roads, beds) `castShadow = false`; the bake honors per-mesh flags. After the bake, `createWorld` welds every non-indexed mesh geometry in the scene (`weldVertices` in `src/geometry-weld.js`), and `world.addStreamed` does the same for a streamed mesh, so making parts non-indexed to merge them costs nothing at draw time. Welded geometry is indexed: code that edits a mesh's vertices after it is built must not assume three vertices per triangle. Seat new placements on `terrainHeight(x, z)` from `src/world-layout.js`; the village is flat, and regions bring their own heights as data (the millpond's banks, the orchard hill).
- **Beyond the village.** The village builds before the loading screen lifts; everything outside it streams in afterwards, as region jobs (the contract is in [the code map](architecture.md#regions)). The streamer in `src/streaming.js` runs the job nearest the player for 4 ms of each frame (joining a finished piece counts against it, and a started job runs to its end before the next begins), welds each finished mesh in slices, compiles each finished object's materials with `renderer.compileAsync` (the water's reflection capture programs too, `water.compileCaptures`) and only then adds it to the scene, so a streamed piece never stalls a frame on its first draw. On `/next.html` it also draws the piece's shadow once beforehand, with its pipelines made aside. **No single step of a builder may take more than one 60 Hz frame (16.7 ms), at full speed or with the processor slowed 1.5 times; aim for 3 ms.** A builder with more work than that is a generator wrapped in `sliced()` (`src/regions/sliced.js`) that yields between its parts; each slice runs parts until the streamer's deadline, and a step called with no deadline runs to its end. Copy a shape to stamp from with `plain()` from the same file: `clone()` on one of Three's own shapes builds a default shape first. `tests/streaming.spec.js` holds the longest gap between frames while the map loads under 45 ms. To see the margin on a fast computer, slow the processor (Chrome DevTools Performance panel, CPU 1.5× to 3× slowdown) and read the longest script time of a frame. Streamed pieces do not go through the static bake, so build them already merged: one mesh per chunk and material, or one instanced mesh per chunk; the parts kit in `src/regions/kit.js` does this for structures, and its `splitByChunk` splits a region's scattered instances. One mesh across a whole region has a bounding sphere that reaches into the village's views, which then draw it unseen. Register them with `world.addStreamed(mesh, { detail })` so they join their chunk, and seed new chunks with `chunkRandom(cx, cz)`, never the village's legacy random stream. Trees in a region share the village trees' resources through `world.trees`: `materials.wood` (bark), `materials.crown` (distant crowns), `materials.shade` (the shade shells inside a region's crowns) and `blades` (the two leaf blades). Leaves on raised ground take `materials.grounded(shake)`, whose wind counts shelter from a per-instance `groundLift` attribute (the ground's height under the tree) rather than from y = 0; register them with `world.trees.adopt()` so they follow the zoom and distance levels of detail. `src/regions/orchard.js` does both.
- **Materials.** Reuse shared materials; every distinct textured, emissive or customised material is at least one extra draw per chunk and pass. Avoid cloning materials per object. Materials with emissive color are registered with their chunk (`chunk.glow`) at bake time and collected into `glowMaterials` for the dusk glow, so a new lantern's glass needs no extra code.
- **Animation.** Register a moving object with `animate(x, z, update)` (the village's kit, or `world.animate` for a streamed region); it runs only while its chunk is inside the view or the sun's shadow frustum. Make it a function of the time or of the world's `clock` argument (which pauses with reduced motion), not of accumulated `dt`, so a paused chunk resumes in step. A skinned figure takes a `PosedSkeleton` (`src/posed-skeleton.js`), not Three's `Skeleton`, which sends its bones to the GPU again in every render of the frame. On the new renderer a skinned shader is built for its skeleton's number of bones, so `src/life.js` gives every figure's skeleton 24 (`SKELETON_BONES`), and they share their shaders; a skeleton with a number of its own compiles its reflection's shader in the frame that first shows it. Use the global `animated` list only for map-wide effects such as wind.
- **Dense instanced detail.** The bake splits every instanced mesh outside the trees into per-chunk meshes, clustering sparse chunks to the same 4,000-triangle minimum. Keep `matrixAutoUpdate = false` and tight bounding spheres so each part culls as a unit. First person hides grass, blossoms, pebbles and bank tufts whose parts lie wholly beyond 30 m (`DETAIL_RANGE` in `src/bake.js`); add new small detail to `DETAIL_NAMES`, or stream it with `addStreamed(mesh, { detail: true })`. The overview zoomed out to height 30 or more (past `FAR_DETAIL_VIEW_HEIGHT`, 27, in `src/game/detail.js`) also hides the pebbles and tufts (`FAR_HIDDEN`) and the litter and moss at the trees' feet, and drops the shadows of thin casters (`FINE_CASTERS`: reeds, cattails, shrub stems and blossoms; streamed ones join through `addStreamed`) and of the people and animals; grass and blossoms stay, because their speckle is the meadow's texture from above. Name new thin casters so they match `FINE_CASTERS`, or stream them with `addStreamed(mesh, { fineShadow: true })`; `addStreamed(mesh, { far: true })` hides a streamed mesh there. Register it with `water.excludeFromCaptures()` unless it must appear in reflections. Prefer `FrontSide` with `shadowSide: DoubleSide` for thin blades. If it covers few pixels at the default view, give it a coarse level like `trees.setDetail()`.
- **People.** A new person is a look on the shared figure (see [the code map](architecture.md#the-world)), not new geometry. Give a small part the smallest shape that holds up (`bead`, 36 triangles, then `soft`, `ball`), and leave a joint out unless it moves: a joint costs no draw, since it is a bone of the figure's skeleton, but its matrix goes to the GPU in every frame it moves. A new colour costs nothing, since colours bake into vertex colours. Keep a standing figure under 10,500 triangles (`tests/people.spec.js`).
- **Lights.** Each shadow-casting light renders the scene again every frame. The village has one; the bakery caches its two because they never move. The renderer's shadow type is `PCFShadowMap` on every page. A moving caster needs an accurate bounding sphere, since the sun's map skips a caster whose sphere, swept away from the sun, misses the view (`src/game/caster-reach.js`). A new shadow caster outdoors needs the same fitting and caching argument as `fitShadow()`, or a measured budget. Never add a visible `PointLight` outdoors: every lit material compiles again for a new number of them, on the main thread, and each runs its full shading in every lit fragment of the frame, in its `distance` or not, about 0.4–0.7 ms each at 2000 × 1250. The lamps are a fixed pool of six that Three never sees (`visible` is false): `src/village/lamp-light.js` adds a loop of the game's own to every lit material, which skips a lamp out of reach, and all six by day, and no lit material compiles again at dusk. Add a lantern with `lamp(x, z)` in `src/village/lamps.js` or `world.addLamps`; `placeLanterns` moves the pool to the lamps nearest the view each frame. Raise the pool only with a measured budget. Whatever joins the scene takes the lamps' light and its place among the sun's casters by itself (`join` in `src/game.js`, which the scene calls), so add a group once it is whole. A mesh added later to a group already in the scene must be passed to `world.lightByLamps` and `sunShadow.prepare` before it first draws.
- **Post-processing.** Do not add a full-resolution pass that reads or writes the multisampled scene target. Follow `src/bloom.js`: work at quarter resolution and composite in the output pass. On the new renderer each pass costs tens of microseconds of script whatever its size, many times the game's, so do in one pass what fits in one: `src/render/bloom.js` blurs each level both ways at once. A new composer's scene target takes `sceneTargetOptions` from `src/scene-target.js`; its depth does not survive the pass, and its colour has no alpha.
- **Water.** Read [docs/water.md](water.md) first. Each pool adds simulation targets and a reflection capture at the quality's interval; refraction comes from the main pass and costs a blit, not a render.
- **Resolution.** Never call `renderer.setPixelRatio` directly outdoors. Go through `QUALITY_PIXEL_RATIO`, `resetResolution` and the scaler, and keep `?resolution=fixed` working for the benchmark and tests. The bakery applies its quality's cap on entry and restores the scaler's ratio on exit.
- **Per-frame JavaScript.** No allocations, `scene.traverse`, or material changes inside `step()` or `draw()`. Precompute at build time; throttle scans the way `scanNearby` runs every eighth step.
- **Verify and record.** Run the standard benchmark and a retina run before and after, quote draw calls and triangles, update the budgets in `tests/performance.spec.js`, `tests/trees.spec.js`, `tests/shadows.spec.js` and `tests/interior.spec.js` only when the new work is intended, and add the result to [Change history](#change-history).

## Work reduction in the current build

- Every figure in `src/life.js` is skinned (`skinParts`), as the deer and the school's children are: each joint that holds parts is a bone of the figure's skeleton, its parts bind rigidly to it, and they merge into one mesh per finish and shadow role, with colours as vertex colours. A person is two such meshes (what casts a shadow, and the eyes) and a contact shadow, and casts once; a cat or Pip is three and casts twice; the butterflies, the birds and Lily's leash are one skeleton each. The village's inhabitants and wildlife use 32 meshes and about 73,000 triangles (149 meshes when each joint drew its own), and a resident from a region is built the same way. Only the traveler and Lily keep hips, knees and elbows. Arms, legs, ears, paws, tails, scarf and leash keep their joints, which the animation poses as before.
- The soft contact shadows laid on the ground under the village's buildings, plants and yards are one mesh (`layContacts` in `src/village/ground.js`), where each of the 76 patches drew on its own. Every patch is the same colour, so where two overlap they blend alike in either order; the mesh draws first among the see-through things (`renderOrder` −1), since it lies on the ground under them.
- Wildflower and planted bouquets share three baked geometries and materials. Each bouquet needs three draws instead of 35, plus a shared halo for gatherable flowers. Planting does not allocate another set of petal geometry.
- Doorstep pots, window boxes and the beds along house walls come from `src/planters.js`. Every leaf, petal, pot and edging stone carries a vertex color and shares one material, so all of the village's planting bakes into a single draw per pass (about 69,000 triangles for four houses, roughly 17,000 per house). It replaced about 57,000 triangles of flat-colored sphere clumps spread over several materials, and the scene now submits about 14 fewer draws per frame for about 12,000 more static triangles. Leaf normals bend toward each clump's center and colors darken toward its base, which shades a mound as one rounded plant at no runtime cost. New buildings should add a scheme to `plantings` in `src/world.js` rather than new materials.
- Each tree retains separate bark, detail, leaf, and litter bounds. Materials, leaf geometry, textures, and wind uniforms are shared. Offscreen trees can be rejected independently in the main camera, shadows, and water reflections.
- Tree leaves and shrub pockets are left out of water reflection captures, and out of the separate refraction capture used when the main pass cannot supply refraction, through `water.excludeFromCaptures()`. They still cast shadows and appear in the main view, which also supplies refraction. The pools do not resolve individual leaves, and the reflections barely change. Trunks and branches still reflect.
- Each tree's leaves are ordered so that even-numbered leaves come first. `trees.setDetail()` can draw only that half, using a broader 4-triangle diamond blade with the same fold instead of the 8-triangle detailed blade, so canopy coverage and wind motion stay similar. The village switches every tree to this coarse level above an orthographic view height of 24 (the default is 18). In first person, it switches trees whose canopy center is more than 18 m from the eye. Canopy bounds for player visibility are unchanged, and leaf culling spheres enclose both blades.
- In first person, trees whose canopy centre is more than 40 m from the eye (`CROWN_DISTANCE`, deep in the fog) draw their crown instead of their leaves: one lumpy shell per leaf cluster, merged per tree (about 1,300 triangles against about 19,000 for a village tree's coarse leaves), in a shared vertex-coloured material that casts ordinary shadows. Its shader (`src/crown-material.js`) breaks each shell into leaf-sized cells, each tilted and toned on its own, and drops whole cells toward the silhouette, so a crown never reads as a smooth ball. The tree's litter and foot details hide with its leaves at that distance. The overview never uses crowns. Crowns live in their own group (`trees.crowns`), beside each tree's four batches, and are left out of water captures.
- Shrub leaves have a coarse level too: `bushes.setDetail()` swaps each chunk's leaves to a two-triangle leaf folded along the midrib (a third of the folded leaf's six), at the same levels as the trees' coarse leaves (overview above height 24, first person beyond 18 m). Every leaf still draws, so crowns keep their fullness; at height 39 this takes the shrubs from about 364,000 to 121,000 triangles per frame across the main and shadow passes.
- Shrub leaves are single-sided. Each blade turns its upper face away from its crown's center, so the side facing the viewer stays as full as before. Their material casts shadows from both faces. Shrub leaves cost less than 1 ms per frame in total, so they keep their own shadows instead of using proxy volumes, which would darken each crown's interior.
- Orthographic water reflections crop the mirrored camera to the pool's projected bounds, with a margin for displaced waves and normal distortion. Capture textures follow the visible footprint, rounded to 64-pixel increments and capped by the chosen quality. The reflection matrix and distortion scale preserve texture projection. Perspective views, first person's included, draw only the part of a full-size target that the surface's bounds cover ([water](water.md)).
- The village and bakery update scene transforms once before their rendering passes. The water system respects manually updated scenes and temporarily suppresses repeated automatic updates during its own captures. The bakery's costs are described under [Bakery interior](#bakery-interior).
- Water refraction reuses the main scene pass instead of rendering the scene a second time. Water surfaces draw last among opaque objects; the first one resolves the composer's multisampled color and depth into the refraction texture with a single blit. See [docs/water.md](water.md#refraction-from-the-main-pass).
- The sun's shadow map covers only the receivers the overview can see. See [Outdoor shadows](#outdoor-shadows).
- Shadow maps are depth textures that Three's `PCFShadowMap` reads through a comparison sampler, five bilinear fetches on a disk it turns for each pixel. Outdoors the casters write no colour (`depthOnlyFor` in `src/game/shadow-pass.js`), so the GPU skips their fragment shader; that saved 5–6% in first person. Three still gives each map a colour texture nothing reads, so a 4096 map takes about 128 MB, half of it unused.
- The sun's map draws a caster only if its bounding sphere, swept away from the sun to the lowest receiver, enters the view. First person's map covers a village-sized box whichever way the eye looks, so this leaves out about half of what it drew. The test uses a wedge of ground in first person and the sides and bottom of the screen in the overview, and never the top or a tilted plane, because a water reflection can see more of those.
- The final canvas does not request a second multisampled framebuffer or a depth buffer, or preserve its drawing buffer. The composer's multisampled scene target still supplies antialiasing. The starting quality and resolution policy are described under [Resolution and default quality](#resolution-and-default-quality).
- The village scene target keeps 4x MSAA at every quality. Every quality now caps the pixel ratio at 1.25 or below. At ratios of 1 and 1.25, 2x visibly steps roof edges and the fountain rims and breaks roof shingle grooves into dashes. Without MSAA, the grooves dash even at a pixel ratio of 1.75, and FXAA erases them. At a ratio of 1.75, 2x came close to 4x.
- Three evaluates every point light's shading in every lit fragment, although the light's window function is exactly zero past its `distance`. The lamps' own loop (`src/village/lamp-light.js`) first asks how far each lamp stands over the ground, so a lit fragment away from the lamps costs six short tests, and by day one. See the checklist's lights.
- Merged geometry is welded (`src/geometry-weld.js`): vertices that are copies of one another, which `toNonIndexed` makes of every shared corner so parts can merge, become one indexed vertex. The village's meshes go from 1.31M to 0.54M vertices, or from 2.80M to 1.77M counting each instance, and every pass that draws them shades that many fewer. The same triangles draw from the same values.
- The sun's map draws shrubs with their two-triangle leaf whatever level the view uses (`bushes.shadowLevel`, run around each shadow update by `src/game/shadow-pass.js`). Every leaf still casts, so the shadow keeps its outline and density.
- The scene target (`sceneTargetOptions` in `src/scene-target.js`) is 11-11-10 float where the GPU can multisample it at the sample count needed, and otherwise RGBA16F, so each sample takes half the memory and half the resolve. `getDiagnostics().render.format` reports which. It does not resolve depth at the end of the pass, which nothing reads, and water's refraction texture takes the same colour format. `BloomOutputPass` does not swap the composer's buffers, so the second multisampled target is never allocated.
- Water resolves refraction only over the visible surfaces' bounds on screen, per body, joined where that costs no more (`src/water-bounds.js`). `diagnostics().refractionResolved` reports the share of the screen: about half at the default view, 25% from the bridge in first person, and 76% over the marsh.
- Village bloom (`src/bloom.js`) runs every pass at quarter resolution or below: a thresholded downsample, five blurred levels, and a composite. `BloomOutputPass` adds the result while tone mapping. UnrealBloomPass blended its result back into the full-resolution multisampled scene target and composited at half resolution. The strength, radius, and threshold keep their UnrealBloomPass meaning, including that pass's alpha-weighted blend. On a synthetic HDR frame at 2800 × 1750, the total added light differs by 6%. Around lights 40 pixels and larger, the radial falloff agrees within 15%. A 4-pixel point light gets a slightly softer core. Performance quality still disables bloom. The bakery interior uses the same pass.

## Resolution and default quality

The outdoor view submits the scene about three times per frame: shadows, a water reflection at a limited interval, and the multisampled main pass plus bloom. The main pass also supplies water refraction. Most passes fill the full drawing buffer, so frame time follows pixel count more than JavaScript work, which takes 4–5 ms per frame.

- **Pixel ratio caps.** High and balanced render at `min(devicePixelRatio, 1.25)`; performance renders at `min(devicePixelRatio, 1)`. High previously used 1.75, which gives a 2800 × 1750 buffer on a 1600 × 1000 retina window. The caps are defined in `QUALITY_PIXEL_RATIO` in `src/game/resolution.js`. The bakery renders at its quality's cap; see [Bakery interior](#bakery-interior).
- **Starting quality.** Screens narrower than 760 CSS pixels, or with more than 2.6 million native pixels (`innerWidth × innerHeight × devicePixelRatio²`), start on balanced. Other screens start on high. Under this rule, retina laptops and 1440p monitors start on balanced. 1x screens up to about 1920 × 1200, and small windows on dense screens, start on high. Changing the setting overrides the default for the session.
- **Dynamic resolution.** The scaler in `src/game/resolution.js` collects outdoor frame intervals in one-second windows. It starts 3 seconds after load and skips the bakery and hidden tabs. A window whose p95 exceeds 20 ms lowers the pixel ratio by 0.125, down to 0.75. Five consecutive windows with a p95 under 18 ms raise it by one step, up to the chosen quality's cap. When a window is slow within 10 seconds of a step up, the required run doubles, up to 60 windows. A single step down is not judged, because vsync can keep frames at 33 ms until the GPU fits within one refresh. If the mean frame time is no better once the floor is reached, the scaler concludes that something other than fill rate sets the pace (for example a 30 Hz cap or a busy CPU). It restores the cap and pauses for 30 seconds, doubling the pause on each later failed descent up to 5 minutes. Changing quality resets the ratio to the new cap.
- **Opting out.** Add `?resolution=fixed` to the URL, or call `window.__willowmere.setAdaptiveResolution(false)`, to keep each quality at its cap. `npm run benchmark` uses the query parameter. `getDiagnostics().resolution` reports `adaptive`, `pixelRatio`, `ceiling`, `floor`, the last window's `p95` and `mean`, `upWindows`, and `drawingBuffer`.

## Outdoor shadows

The measurements in this section predate the resolution, bloom, refraction, and foliage changes above. They used the baseline `1a2624c` and high quality at pixel ratio 1.75, and the caster counts are from before shrub leaves became single-sided and distant tree leaves became coarse.

One sun casts the village's shadows. Its direction never changes, so `fit()` in `src/game/shadows.js` reshapes only its orthographic shadow camera:

- **Fit to the view.** Each frame traces the overview camera's four corner rays from the soil rim (y −1.4) up to the tallest canopy (9.5 m) above the highest ground in the view's footprint (`terrainMaxIn` in `src/world-layout.js`, from 4 × 4 m tile maxima), so the orchard hill raises the ceiling only for views that include it. It projects those eight points into light space and adds a one-unit margin. Light-space x follows the screen's right edge for the current yaw step, so the visible footprint fills the map instead of a rotated box. The roll changes once per yaw click, not during the rotation animation.
- **Stable edges.** Each axis takes one of 17 sizes, from 0.32 of the village's light-space extent (`WORLD.shadowReference`, the original island's receivers) to about twice it, about 12% apart; a view wider than that takes the whole map. The sizes refer to the village, not the map, so growing the map changes no texel. It grows immediately and shrinks only when the view is 4% inside the next smaller size. The start of each axis snaps to whole texels. Following the player and panning therefore move the map by whole texels without changing its size, and edges do not shimmer. Shadows update every frame; updating on alternate frames was measured earlier to raise p95 frame time.
- **Map sizes.** The overview uses 2048 (high), 1536 (balanced), and 1024 (performance). First person keeps the earlier 4096, 2048, and 1024 over a village-sized box of ground (49.2 × 42 m) centred 10 m ahead of the eye and raised to the ground under it, which is the whole village from its middle and the same texel density as before on a map of any size. Turning and walking move that box in whole texels without changing its size; the fog hides the ground beyond it. With 2048 over the fitted view, a bench's shadow at eye level was visibly blurrier than the 4096 baseline. Switching views reallocates the map once. `PCFShadowMap` reads `shadow.radius`, left at its default of one texel.
- **Casters.** Ground slabs, roads, and the riverbed only receive shadows. Three.js renders the back faces of front-sided materials into shadow maps, so the slabs' undersides filled the entire map every frame. Roads and the 47,040-triangle riverbed face the sun and were culled after vertex work. The static bake now groups meshes by material and shadow flags instead of forcing every batch to cast. Grass blades, pebbles, and stepping stones already did not cast.

Texel size in world centimetres (light-space x × y). Before, the map was 4096 over a fixed 70 × 64 box: 1.7 × 1.6 at every zoom.

| View                            | Shadow area (world units) | Texel (cm) |
| ------------------------------- | ------------------------- | ---------- |
| Overview zoomed in (height 10)  | 26 × 35                   | 1.3 × 1.7  |
| Overview default (height 18)    | 41 × 50                   | 2.0 × 2.4  |
| Overview zoomed out (height 39) | 58 × 62                   | 2.9 × 3.0  |
| First person                    | 58 × 62                   | 1.4 × 1.5  |

The overview's zoom-out now stops at height 30 (see [Streaming and distance limits](#streaming-and-distance-limits-2026-10-31)); the height 39 row is kept for comparison with the measurements above.

Screenshots at 1600 × 1000 compared cottage eaves, fence pickets, dappled tree shadows on the lawn, characters, the bridge and riverbanks, yaw 135°, and tilt 75°. The views were taken in the golden afternoon and blue hour, at default, zoomed-in, and zoomed-out heights, and in first person. They match the 4096 baseline. At 2.5× magnification the default view's fence shadows are marginally softer.

Measured on an Apple M5 in headless Chrome at device scale factor 2, high quality, with `--disable-frame-rate-limit --disable-gpu-vsync`. Each page alternated 0.9-second windows with the shadow map updating and frozen, 10 times each, so the difference isolates the shadow pass from drift between runs. Four rounds per revision:

| Revision          | Shadow pass cost per frame, ms (rounds)  | Mean |
| ----------------- | ---------------------------------------- | ---- |
| Before (`1a2624c`) | 1.47, 1.88, 1.62, 1.98                   | 1.74 |
| After             | 0.56, 1.30, 0.93, 1.28                   | 1.02 |

Whole-frame benchmarks could not resolve this difference. Over three interleaved runs per revision at device scale factor 2, uncapped, mean frame time varied by up to 9 ms between runs of the same revision. Median frame p95 was 85.0 → 85.2 ms (high), 44.4 → 43.9 ms (balanced), and 30.2 → 30.8 ms (performance). The stock `npm run benchmark` at device pixel ratio 1 ran at the 30 FPS cap for both revisions. It showed 3.86M → 3.77M submitted triangles and 1,267 → 1,262 draw calls at high quality. WebGL timer queries around the shadow pass reported about 10 ms on this GPU because Apple's tile-based renderer overlaps passes. They are not usable for this measurement.

Further caster trimming has little left to gain:

- Shrub leaves (182,250 triangles) must cast. Without them, bushes lose their contact shadow and self-shading and look pasted onto the lawn.
- Shrub blossoms and stems (41,400 triangles) changed only 64 pixels in a zoomed view when they stopped casting.
- Disabling all tree-leaf or all shrub casters changed frame time by less than run-to-run noise.

### Static shadow cache: investigated, not implemented

A cache would render static casters once and composite moving casters (characters, cats, wind-blown leaves and reeds, the mill wheel, planted flowers) each frame. In Three.js r180 this needs three things:

- A second render target for the static map.
- A full-screen copy that restores both the packed RGBA depth and the depth buffer (`gl_FragDepth` from the unpacked value).
- A shadow pass for the moving casters without the clear that `WebGLShadowMap.render()` always performs. That means suppressing `renderer.clear()` around the call, plus toggling `castShadow` on the static meshes every frame.

It does not pay off here, nor on the new page, where one was [built and measured](#three-ways-to-cut-the-new-renderers-script-none-of-which-paid-2026-12-16). The reasons on the game's page:

- The fitted frustum moves whenever the overview follows the player, which invalidates the cache. Re-rendering it on those frames would bring back the uneven per-frame workload that alternate-frame updates caused.
- Only about 513,000 of 1,058,000 caster triangles are static (baked buildings, shrubs, tree bark, rocks). The 422,000 triangles of wind-animated tree leaves must render every frame.
- The whole shadow pass now costs about 1 ms. A cache could save at most part of that, minus the full-map copy.

A fixed whole-village frustum would keep a cache valid but would give up the fitted texel density above.

The shadow fit is approximate in one place. Water reflections can show casters just beyond the screen's top edge. Beyond the one-unit margin, their reflected surfaces have no sun shadow.

## Bakery interior

The walkable bakery (`src/bakery.js`, `src/interior.js`) shares the village's renderer and its quality setting. Its static props are merged by material, but one render of the room is still about 135 draws and 600,000 triangles, so each extra scene render is expensive. Before these changes, every frame rendered the room four times: the sun's shadow map, the window light's shadow map, the multisampled color pass, and the normal and depth pass for ambient occlusion. That is 460 draws and 2.30 million triangles per frame. Postprocessing then ran 16-sample SSAO at full resolution and UnrealBloomPass.

- **Cached shadow maps.** The sun and the window spot light never move, and nearly everything they light is static. Their shadow maps have `autoUpdate` off. The interior renders both maps on entry, after any resize or quality change, and when reduced motion is turned on or off. While motion is on, it refreshes one map every 0.125 seconds, alternating, so each map follows the sleeping cat and the star mobile four times a second. Both move slowly enough that this is not visible. With reduced motion they are still, so neither map renders again. A frame now renders the room about twice: 285 draws and 1.23 million triangles on high and balanced.
- **Half-resolution ambient occlusion.** `InteriorAO` renders its normal and depth pass, its 12-sample SSAO, and its blur at half the scene target's width and height. The result is upsampled when it is blended. The occlusion radius is a few centimeters and the result is blurred, so contact shadows under the chairs, table, bench and counter keep their shape.
- **Shadow map sizes.** The sun's map is 2048 on high and 1024 on balanced and performance (formerly 4096 and 2048). The window light keeps its 1024 map. With the maps cached, size changes rendering time very little (4096 measured about 0.3 ms slower). A 4096 map takes about 64 MB of GPU memory, depth alone; a 2048 map takes a quarter of that.
- **MSAA by quality.** High keeps 4x MSAA. Balanced and performance use 2x. At a pixel ratio of 1.25, 2x makes the chair's curved back and the round window's diagonals step a little when zoomed in; otherwise the frames match.
- **Bloom.** The interior uses the village's quarter-resolution `SoftBloomPass` and `BloomOutputPass` with its own settings (strength 0.13, radius 0.4, threshold 1.3). Performance quality still disables bloom and ambient occlusion.
- **Pixel ratio.** The outdoor resolution scaler does not measure the bakery. On entry the village applies the quality's full ratio (1.25 on high and balanced, 1 on performance, never above the device ratio). On exit it restores the ratio the scaler had reached outdoors. Without this, a visit after a slow stretch outdoors stayed at whatever lower ratio the scaler had reached, as low as 0.75.

`window.__willowmere.getInterior().render` reports the composer's pixel ratio, target size, MSAA samples, the AO target width and kernel size, whether bloom is on, the sun's shadow map size, and whether the shadow maps update every frame. `window.__willowmere.tuneInterior(settings)` overrides these for measurements: `ao`, `bloom`, `samples`, `sunShadow`, `windowShadow`, `aoScale`, `aoSamples`, `pixelRatio`, and `shadowRefresh` (seconds between map refreshes; 0 renders both every frame). Pass `null` to restore a default. Normal play never calls it.

### Measure the interior

Start `npm run dev`, then run:

```sh
BENCHMARK_URL=http://127.0.0.1:5173 node scripts/benchmark-interior.mjs label --ablate
```

The script opens `/?interior=bakery&resolution=fixed` at 1600 × 1000 CSS pixels, at device scale 1 and then 2 (`BENCHMARK_SCALES` overrides this). `BENCHMARK_ROOM` picks another room (`rosewood`, `heron`, `windmill`, `post-office`, `thistledown`, `copper-kettle` or `mill`), and `BENCHMARK_POSE` stands the visitor somewhere other than the door, as JSON for `placeInterior`. Chrome is launched with `--disable-frame-rate-limit --disable-gpu-vsync`, so frame intervals show throughput above 60 FPS. The view stays at the entrance, facing the counter and the room. Each configuration settles for 0.8 seconds and records 2 seconds. Four rounds (`BENCHMARK_ROUNDS`) cycle through all configurations, so drift is spread across them. It reports the mean and p95 frame interval, callback CPU time, draw calls, and triangles, and saves `output/interior-label.json`. `--ablate` adds rows on high that undo one optimization or change or remove one feature. Revisions without `tuneInterior` can still run the three presets.

`BENCHMARK_PAGE=/next.html` measures the same room on the new renderer, and `BENCHMARK_PAGE='/next.html?backend=webgl'` on its WebGL 2 backend. `tuneInterior` takes the same settings there, though WebGPU multisamples by four or not at all, so `samples: 2` gives four.

The callback CPU time tracks the frame interval because the driver blocks on the queued GPU work, so it does not measure JavaScript cost. Headless Chrome paces uncapped frames unevenly, so p95 values are high even for fast configurations; compare means. GPU timer queries (`EXT_disjoint_timer_query_webgl2`) are available on ANGLE Metal, but they returned elapsed times longer than the frame interval, so the script does not use them.

### Interior comparison (2026-10-30)

Apple M5, headless Chrome 156. The baseline is `origin/main` at `8226960`; the after runs are this branch merged with it. Both were served side by side and run alternately three times, with no other test browsers. The machine's speed drifted between pairs, and both revisions slowed together. The table gives the range of mean frame intervals over the three pairs. The before drawing buffer was already 2000 × 1250 at scale 2 on high and balanced, because the village caps the pixel ratio at 1.25.

| Quality     | Scale | Draws / triangles before → after | Frame ms before → after |
| ----------- | ----- | -------------------------------- | ----------------------- |
| High        | 1     | 460 / 2.30M → 285 / 1.23M        | 16.7–21.3 → 14.5–15.3   |
| Balanced    | 1     | 460 / 2.30M → 284 / 1.22M        | 16.3–20.5 → 13.0–13.3   |
| Performance | 1     | 323 / 1.72M → 146 / 0.63M        | 11.0–13.4 → 9.9–10.2    |
| High        | 2     | 460 / 2.30M → 288 / 1.24M        | 25.3–28.6 → 18.9–20.0   |
| Balanced    | 2     | 460 / 2.30M → 286 / 1.23M        | 25.1–26.9 → 16.7–17.4   |
| Performance | 2     | 323 / 1.72M → 146 / 0.63M        | 13.0–14.1 → 9.9–10.6    |

Within each pair, frame time fell 13–33% on high, 20–38% on balanced and 9–28% on performance. The smallest reductions came from the first pair at scale 1, run while the machine was quieter. Performance quality has no AO or bloom, so only the shadow cache applies to it.

Ablations on high at scale 2 (2000 × 1250, one run, 18.9 ms with all changes):

| Change from the new defaults | Frame ms | Difference |
| ---------------------------- | -------- | ---------- |
| Full-resolution 16-sample AO | 21.8     | +2.9       |
| Both shadow maps every frame | 20.8     | +1.9       |
| Sun shadow map 4096          | 19.2     | +0.3       |
| 2x MSAA                      | 16.8     | −2.2       |
| Bloom off                    | 17.9     | −1.0       |
| AO off                       | 15.3     | −3.7       |
| MSAA off                     | 13.7     | −5.2       |
| Pixel ratio 1 (1600 × 1000)  | 14.6     | −4.3       |

At scale 1 (1600 × 1000, 14.5 ms), full-resolution AO added 1.9 ms, per-frame shadows 2.6 ms, and the 4096 sun map 0.3 ms. 2x MSAA saved 1.5 ms, turning AO off 2.5 ms, and turning MSAA off 3.6 ms.

What remains on high is mostly the multisampled color pass at 2000 × 1250 and the AO normal pass. That pass renders the full 600,000-triangle room again, even at half resolution. Baking occlusion into the merged furniture's vertex colors would remove it. That would require a ray-cast bake over about 600,000 vertices when the bakery opens, or a stored asset, and it would lose the occlusion on the cat and the mobile.

Screenshots at device scale 2 with reduced motion compare the counter, the oven corner and the display case in front of the arched window, in the golden afternoon and after hours. Before and after match within a mean absolute difference of 1.5–2.2 levels out of 255. Under 1.5% of pixels differ by more than 16 levels, mostly along edges where the 2x MSAA used on balanced resolves differently. The warm oven glow, the window's light on the floor, and the soft contact shadows under the furniture are unchanged.

### Rosewood interior

Rosewood (`src/rosewood.js`) goes through the same chain and settings as the bakery. Its two shadow casters, the sun over the back garden and the spot light through the living room's front window, render once when the room opens and after a resize or quality change: the room sets `staticShadows`, so the interior never refreshes them on a timer. Everything that moves (Bark, the ball, the fish, the record, the clock's pendulum and the washing) casts no shadow into those maps, so nothing is left behind where it stood; Bark carries a soft blob shadow instead. The fire, the kitchen pendant and the bedside lamp are its three point lights, fixed for the visit, so dusk changes their intensity and compiles nothing. Bark is one merged vertex-coloured figure per moving part, sharing one material.

Counted in the cloud container (SwiftShader, 1000 × 625 CSS pixels, high): 299 draws and about 0.4M triangles at the front door looking down the hall, 196 draws and 0.29M in the living room by the aquarium, 344 draws and 0.51M from the kitchen looking out into the garden, and 91 draws by Bark's kennel. The bakery's entrance view is 285. Its exterior adds the kitchen extension and the back garden to the village: behind Rosewood at height 18, 813 draws and 2.47M triangles against `main`'s 792 and 2.50M (the meadow grass under the extension and patio is cleared). The bakery itself is unchanged by sharing its helpers (`src/interior-kit.js`): 275 draws and 1,161,370 triangles before and after at the same view.

### The post office

The post office (`src/post-office/`) goes through the same chain and settings. It is the most thickly dressed room and the cheapest to draw, because its small parts were built to be cheap: 2,512 meshes bake down to 150 and about 208,000 triangles, which the colour and occlusion passes each draw once.

- **Sharp boxes.** A rounded box with the kit's default radius is 300 triangles, and with its smallest radius 108. Letters, drawers, doors, parcels and shelves are plain 12-triangle boxes (`b` in `parts.js`). Rounded edges are kept for what the eye runs along: the counter's top, the rails and the armchair.
- **One atlas for all the lettering.** Each kit `plaque` is a 1024 px canvas and a material of its own, and so at least a draw per pass. Signs, notices, labels, stamps and postcards share one 2048 sheet instead, on planes that bake into one mesh. The map has its own 1040 × 860 sheet, since it is too large to share.
- **Moving parts merged.** The bake leaves moving groups alone, so `mergeGroup` merges each one by material first. The postcard rack alone would otherwise be about 100 draws per pass.
- **One shadow map, kept.** The sun is the only shadow caster. Everything that moves stays out of its map, so the room sets `staticShadows` and draws it once on opening and after a resize or quality change. The five pendants, the stove and the two window fills are its eight point lights, fixed for the visit, each with a short `distance`, so evening changes their intensity and compiles nothing.
- **Glass in one sheet.** Every window's pane and the door's are merged into one transparent mesh, and the jars' shells into another, because transparent meshes do not bake.

### Thistledown interior

Thistledown (`src/thistledown/room.js`) goes through the same chain and settings as the other rooms, and is the largest of them: two floors, eight furnished rooms and a garden. The sun is its only shadow caster, rendered once when the room opens and after a resize or quality change (`staticShadows`), and nothing that moves casts into it. Three things keep it cheap:

- **Rooms draw only from where they can be seen.** Each furnished room is its own merged group, and `SEEN_FROM` in `layout.js` lists which others show through its doors, hatch and stairwell. Each floor's walls hide the same way. The frame the sun's map renders, everything is shown so all of it casts: `room.update` checks `sun.shadow.needsUpdate`. A new doorway or sight line has to be added to that list, or a room pops in as you reach it.
- **Flat colours share materials.** `paintFlat` in `src/interior-kit.js` folds every flat-coloured mesh into one vertex-coloured material per finish, so its hundreds of colours bake into a handful of draws. Every small picture, label and notice is a rectangle of one 2048 px sheet (`createSheet`), and `fuse` in `parts.js` makes each moving figure a single draw.
- **The lamps are a fixed pool of seven.** The hall, back hall and landing lights stay put; the other four move between floors at the stair's halfway point, dimmed there, so neither the hour nor the floor compiles a program.

`node scripts/benchmark-interior.mjs <label>` measures it with `BENCHMARK_ROOM=thistledown`. Counted on high at 1280 × 800 CSS pixels: 398 draws and 0.45M triangles at the front door looking down the hall, its costliest view; 184 to 233 draws in the breakfast room, kitchen and sitting room; 315 on the stairs; 122 to 271 upstairs.

### The Copper Kettle

The Copper Kettle (`src/copper-kettle/`) goes through the same chain and settings, and is built the post office's way from its parts kit: sharp boxes for small things, every label, card and photograph on one 2048 sheet, moving groups merged with `mergeGroup`, flat colours folded into vertex-coloured materials with `paintFlat`, and every pane in one transparent mesh. The sun is its only shadow caster, drawn once on opening and after a resize or quality change (`staticShadows`). Its lights are a fixed pool: five pendants, the fire and three window fills, so lighting the lamps changes intensities and compiles nothing. Two things are its own:

- **The cake re-merges.** The sponge is eight wedges merged into one mesh, rebuilt when a slice comes off, so it stays one draw at any count.
- **One steam cloud.** The range kettle, the urn when it is drawn and a freshly poured cup share one `Points` cloud of 18 puffs, so steam is one draw however many things are steaming.

Counted in the cloud container on SwiftShader at 1000 × 625 CSS pixels: 124 draws and 0.33M triangles on high from the door, its costliest view after the kitchen's 134 looking out through the doorway; 118 from the fireside looking back at the counter; 60 draws and 0.17M triangles from the door on performance.

### Willow Mill

Willow Mill (`src/mill/`) is built the Copper Kettle's way: sharp boxes, moving trains merged with `mergeGroup` (the water wheel outside, the pit wheel, the upright shaft with its wallower and spur wheel, the stone nut and quant, the shoe, the hoist's sack, the rocking chair, the crank, the lever, the mouse), flat colours folded with `paintFlat`, every pane in one transparent mesh, and nothing that moves in the sun's map, which is drawn once (`staticShadows`). Its lights are a fixed pool: four lanterns, the stove and five window fills. The kettle's steam, the bolter's flour, the meal spout's dust and the spray off the wheel share one `Points` cloud of 30 puffs. Outdoors the mill gained only a small west window (17 boxes, about 200 triangles, in materials the house already draws), and the wheel now reads its angle from the shared `millWheel`.

Counted in the cloud container on SwiftShader at 1200 × 750 CSS pixels on high: 127 draws and 0.11M triangles from the door, its costliest view; 123 from Amos's corner looking across the gearing; 130 from the back looking out to the front; 61 draws and 0.05M triangles from the door on performance.

## Regression budgets

These tests assert rendering work and behaviour instead of a machine-dependent FPS threshold. The outdoor tests run on the game's page and on [the new renderer](architecture.md#the-new-renderer) with each of its backends, under the same budgets. The village diagnostics expose `drawCalls`, `triangles`, `geometries`, `textures`, and `shadow` (`mapSize`, light-space `bounds`, how many `maps` it has drawn and the last one's `draws`); water diagnostics include each pool's `reflectionSize`.

- **Draw budgets.** `tests/performance.spec.js` holds the village with live water and 30 planted bouquets under 1,600 draws, 3.2M triangles and 320 geometries. The new page may hold 600 geometries there: it takes in the whole map as it streams, hidden or not, where the game takes in each thing once it is seen and holds as many after a walk around. With every region streamed in, it holds the green and the inside of the village's edge facing each region under the same draws and triangles: a region's scenery, water and shadows add to the village's views there, which the regions' own viewpoints never see. It holds each region's benchmark viewpoint under 1,000 draws and 2.5M triangles at height 18: the millpond's south bank (8.6, −25.8), the orchard's bench, the market square (36.5, 3.2), the marsh's boardwalk (7.8, 31.2), the old wood's clearing (−35.5, 0), the allotments' cross path (−6.5, 28.6), with every bed growing, the stone quarry's floor (−34, 34) and the school's playground (36.6, 27), the last six also at height 30. It holds the village zoomed out to the cap of 39, with every region in, under 1,100 draws and 2.65M triangles over enough frames that every pool in view takes its turn to capture a reflection, with the far detail hidden there and back at height 27. Its `@logic` tests check that character batches keep their detailed geometry and moving joints, and that flower bouquets share bounded resources and grow independently. `tests/people.spec.js` (`@logic`) holds every standing resident to six meshes wherever they come from, and each one's far copy to two meshes with no shadow, about two-fifths of the triangles and the same height.
- **Zoom detail.** `tests/detail.spec.js` (`@logic`) checks that zooming out only ever coarsens the overview, that the default view keeps its ground detail, that coarse shrub leaves keep every leaf and its outline, and that shrubs cast with their coarse leaves while the view keeps its own level.
- **Welding.** `tests/geometry-weld.spec.js` (`@logic`) checks that welding draws every triangle corner with the same values, merges only copies, remaps an existing index and leaves geometry with nothing to share alone.
- **Measurement hooks.** `tests/tune.spec.js` checks that each outdoor `tune` override takes effect in the diagnostics and the submitted work, that `null` restores every default, and that the quality presets still apply their own settings afterwards.
- **Trees.** `tests/trees.spec.js` checks independent culling, shared wind materials, and that coarse leaf detail halves the drawn leaves without changing canopy bounds. `tests/orchard.spec.js` checks that in first person trees beyond 40 m draw crowns that cast shadows while nearer ones keep their leaves, and that the overview gives every tree its leaves back.
- **Water.** `tests/water.spec.js` covers small fountain capture allocations, refraction resolved from the village's main pass over part of the screen, excluded scenery staying out of captures, first person's reflections drawing only part of their target, and restoration of both automatic and manual scene-transform policies. `tests/water-bounds.spec.js` (`@logic`) checks that a surface's bounds cover everything a camera can see of it, including a long pool running behind the eye.
- **Resolution.** `tests/resolution.spec.js` covers the starting quality on 1x and 2x screens, the pixel ratio caps, and the scaler's step down and backoff, using synthetic frame timestamps; its `@logic` tests drive `src/game/resolution.js` directly with recorded intervals.
- **Shadows.** `tests/shadows.spec.js` checks that the sun's shadow bounds keep their size and move in whole texels while the player walks, shrink when zoomed in, grow when zoomed out, and switch to the finer first-person map over a village-sized box that keeps its size and moves in whole texels while the view turns. `tests/shadow-maps.spec.js` checks with a small fixture that the shadow pass casts a directional and a spot light's soft-edged shadow without writing the map's colour, leaves out a caster that doesn't reach the view and puts it back, and survives a resize and a lost context, and that first person at the spawn stays under 400 draws. `tests/caster-reach.spec.js` (`@logic`) checks which casters count as reaching the view.
- **The new renderer.** `tests/water.spec.js` holds each frame there to one copy of the scene's color for refraction, whose alpha carries the height of what it shows, however many pools are in view, and to no more captures than the game's. `tests/next.spec.js` checks on `/next.html` that nothing compiles after the first picture, that on WebGPU no frame asks for a pipeline within it from the first frame until the map is in, that the sun's map is drawn only in frames where something in it may have changed, and that what stands behind the eye sits it out. `tests/next-rooms.spec.js` opens all eight rooms on each backend and checks that nothing is compiled after a room's first pictures, whichever way the visitor turns, by day and in the evening. The rooms' own tests below hold each of them to one set of budgets on the game's page and on both backends of the new one. `tests/build.spec.js` (`@logic`) checks that each page of the build downloads only its own renderer.
- **Chunks.** `tests/chunks.spec.js` checks that the village bakes into its nine chunks with each batch near its chunk, that grass, blossoms and shrubs split per chunk, that glowing materials are registered, and that a chunk out of view and out of the sun's shadow pauses its animations and resumes when it returns.
- **Streaming.** `tests/streaming.spec.js` checks that the open country's 16 grass patches and the route grid stream in after startup, that first person's fog closes before its 72 m far plane, and that neither the streaming nor a walk from the green across two chunk borders into the fields at the zoom cap ever misses two display refreshes in a row (a gap of 45 ms or more between animation frames; a single missed refresh at 33 ms is load, not a stall). The first zoom-out after starting is left out of that timing: it has stalled for 50–70 ms once since before the map grew. The test skips itself where the median frame takes over 20 ms, as with software WebGL in cloud containers.
- **Lanterns.** `tests/routing.spec.js` checks that the lanterns keep a fixed pool of point lights, dark by day, that the green's are the lamps nearest it, that blue hour, begun while the map is still streaming in, compiles no lit shader that the same visit by day does without, that the day's return compiles no program at all, and that a lantern lights the ground in its reach at blue hour against the same ground by day.
- **Bakery.** `tests/interior.spec.js` checks that the bakery's shadow maps stay cached, that its AO runs at half the scene target's width, the MSAA and sun-map size for each quality, and median draw budgets of under 330 on high and under 180 on performance.
- **Rosewood.** `tests/rosewood.spec.js` checks that Rosewood's shadow maps stay cached with a 2048 sun map on high, and median draws at the front door under 400 on high and under 250 on performance.
- **The post office.** `tests/post-office.spec.js` holds the views from the door, the hall's far end and the back room to a median under 360 draws and 0.6M triangles on high, with its shadow map cached, and the door's view under 220 draws on performance.
- **The Drowsy Heron.** `tests/pub.spec.js` holds each of the study's views under 450 draws and 1.8M triangles and checks that blue hour compiles no new program. In the game it holds the inn's forecourt under 1,000 draws and 2.5M triangles at the default height and zoomed out, and its room at a median under 420 draws with its shadow maps cached.
- **The old windmill.** `tests/windmill.spec.js` holds the room at a median under 120 draws and under 0.6M triangles looking up the well and out of the top window, and checks that its sun map stays cached and that evening compiles no new program.
- **Thistledown.** `tests/thistledown.spec.js` holds its front door at a median under 420 draws and 0.5M triangles on high and under 250 draws on performance, with its shadow maps cached and a 2048 sun map on high, and checks that a room out of sight stops drawing.
- **Willow Mill.** `tests/mill.spec.js` holds the views from the door, from Amos's corner across the gearing and from the back to a median under 180 draws and 0.3M triangles on high, with its shadow map cached, and the door's view under 110 draws on performance.
- **The Copper Kettle.** `tests/copper-kettle.spec.js` holds the views from the door, from the fireside back to the counter and from the kitchen out through its doorway to a median under 200 draws and 0.5M triangles on high, with its shadow map cached, and the door's view under 110 draws on performance.

## Change history

Measurements recorded as each change landed, newest first, each against the `main` it was merged into. Several were taken while other benchmarks shared the GPU and say so; use them for the shape of each change and for its draw and triangle deltas, and use [Where the time goes](#where-the-time-goes-2026-10-30) for the combined baseline. Entries counted in the cloud container ran on SwiftShader, so they give draw calls and triangles but no timings.

### Three ways to cut the new renderer's script, none of which paid (2026-12-16)

Three changes meant to bring `/next.html` level with the game were built and measured. None made a frame faster by more than the runs' noise, so none is in the code.

Built pages (`vite preview`) on an Apple M5 in headless Chrome, 1600 × 1000, uncapped, each page in a browser of its own and the pages taking turns while the others wait paused. Other work loaded the computer. Over the standard benchmark's 24 views, three 1.5 s windows each, `main`'s new page took this much of the game's frame time (geometric mean of the views' ratios):

| Device scale factor | WebGPU | WebGL 2 |
| --- | --- | --- |
| 1 | 1.18 | 1.27 |
| 2 | 1.19 | 1.27 |

**A sun map kept for what holds still.** Once the sun's camera had held for three frames, the casters that had not moved were drawn once into a map of their own, and each frame copied it and drew only what moves on top. The pictures matched `main`'s. It took up to about 90 draws from a frame, but not time:

| Frame time against `main`'s new page | WebGPU | WebGL 2 |
| --- | --- | --- |
| 24 views, scale 1 / 2 | 1.06 / 0.98 | 1.04 / 1.07 |
| The 12 views from above among them, scale 1 / 2 | 1.02 / 0.97 | 0.99 / 1.02 |
| The 12 views in first person, scale 1 / 2 | 1.12 / 0.99 | 1.13 / 1.13 |
| 8 views from above again, eight windows each, scale 1 | 1.01 | 0.99 |

The likely reason is that copying the map and starting a second shadow pass cost about what the skipped draws saved. In first person the map is 4096 and holds few casters in some views, where WebGL 2 took up to half again as long.

**Trimming Three's per-draw work** in a patched copy of `three.webgpu.js`: no per-draw-buffer blend calls where every output takes the material's blending, a number in place of a string as the key of a uniform buffer binding, and the render object's dynamic cache key kept until its parts change. Over six views WebGL 2 took 1.01 of the unpatched page's frame time (ten windows each), and WebGPU stood where it was (six windows). Chrome's profiler shows Three's script spread over many small functions (`_renderObjectDirect`, `project`, `RenderObjects.get`, the bindings update, `needsRefresh`), with no one of them large.

**Render bundles,** which Three 0.187 records on WebGPU alone. The baked scenery, a `BundleGroup` a chunk (33 meshes), took 1.01–1.09 of `main`'s frame time over four views. Every opaque mesh in cells of 24 m (203 meshes) took 1.08 of it over six: a bundle is drawn whole, so what the view cannot see is updated and drawn too, and Three still runs each object's updates when it replays one. A bundle also kept the shadow map's old texture after the map changed size, and WebGPU refused those frames.

The new page's frame-locked pictures differ a little from one run of `main` to another, so compare a change with several runs.

### Fewer draws and passes for the new renderer (2026-12-15)

The new page spent its extra time in the script Three runs for each draw and each pass: uncapped, the page's script was busy through the whole of each frame. At the millpond, by Chrome's profiler, Three's own script took 1.6 ms of the game's frame and the browser's WebGL calls 1.4 ms more; on the new page Three's script took 2.5 ms on WebGPU and 3.1 ms on WebGL 2, for the same draws. A full-screen pass costs the new renderer tens of microseconds of script, the game's a few. So this change cuts draws and passes, on both pages where the code is shared:

- **Figures.** Every figure in `src/life.js` is one skinned mesh per finish and shadow role, its joints the skeleton's bones, where each joint that held parts drew on its own: the village's inhabitants and wildlife went from 149 meshes to 32. Every skeleton has 24 bones, so all of them share their shaders.
- **Contact shadows.** The 76 soft patches on the ground under the village draw as one mesh.
- **Glow.** The new page draws the game's soft bloom in TSL (`src/render/bloom.js`): a quarter-resolution bright pass, five blur levels each blurred both ways in one pass, and the composite, seven passes where Three's `BloomNode` took twelve from half resolution. The rooms use it too.
- **Refraction.** The scene's alpha holds the height of each opaque surface, so the water takes one copy of the scene in the middle of its pass where it took two, and the multisampled pass is split once ([water](water.md#refraction-from-the-main-pass)).
- **Compiling.** Three's `compileAsync` sets the target and outputs it began with again between its waits and leaves them set. Each frame and the rooms' surroundings now start with none set, which the scene's outputs made necessary.

All six pages open at once on an Apple M5, Chrome 159, 1600 × 1000 at device scale 1, uncapped, on the development server, each in a browser of its own: the game, WebGPU and WebGL 2, before and after. For each of the standard benchmark's 24 views, every page is set up, then each takes three 1.5 s windows in turn while the others wait paused, so load that comes and goes falls on all of them alike. A ratio is the median over the windows of the page's frame time over the game's before this change. Other work loaded the computer throughout, so the milliseconds are high; the ratios are what to compare.

| View | The game | WebGPU, before | WebGPU, after | WebGL 2, before | WebGL 2, after | Draws, game, before → after |
| --- | --- | --- | --- | --- | --- | --- |
| High, from above | 0.80 | 1.12 | 0.95 | 1.24 | 1.19 | 728 → 470 |
| High, the millpond | 0.98 | 1.54 | 1.29 | 1.48 | 1.28 | 348 → 302 |
| High, the heron | 1.00 | 1.55 | 1.30 | 1.52 | 1.47 | 326 → 277 |
| High, the market in first person | 0.92 | 1.41 | 1.06 | 1.31 | 1.26 | 1,000 → 701 |
| High, the orchard in first person | 0.97 | 1.56 | 1.42 | 1.42 | 1.28 | 1,035 → 765 |
| High, blue hour, first person | 1.00 | 1.40 | 1.29 | 1.46 | 1.35 | 273 → 253 |
| All 24 views, geometric mean | 0.97 | 1.31 | 1.15 | 1.34 | 1.23 | 102 fewer on average |

- **Not yet level.** Over the 24 views WebGPU now takes 15% more than the game where it took 31%, and WebGL 2 23% more where it took 34%; WebGPU is level with the game or faster in 2 views, WebGL 2 in none. What remains is Three's per-draw and per-pass script, which this project cannot change without patching Three: in the profile its `_renderObjectDirect`, `project`, `RenderObjects.get`, bindings update and `needsRefresh` lead, and on WebGL 2 a uniform buffer is bound for each draw. Fewer draws narrow the gap further, as these did.
- **The game.** It draws the same pictures with 102 fewer draws a frame on average, and its frame time moved by less than the run's noise: 3% less over the 24 views.
- **The bakery.** `node scripts/benchmark-interior.mjs` at device scale 1, four cycles of all five pages, each cycle in another order, on a computer that other work loaded heavily; ratios are medians over the cycles of each run's frame time over the game's in the same cycle. On high, balanced and performance, WebGPU went from 1.24, 0.99 and 0.64 to 1.11, 0.93 and 0.62, and WebGL 2 from 1.08, 1.08 and 0.92 to 0.97, 1.03 and 0.90. Runs of the game itself differed by up to 14% between cycles, so the bakery is level with the game within that noise on both backends.
- **What differs to the eye.** Frame-locked pictures of the millpond, the heron and the default view are on average 0.05 to 0.17 levels of 255 from those before, on both backends, nearly all of it on the water and the fountain; the bakery 0.2.

### No stop as a first visit opens on WebGPU (2026-12-15)

On a first visit to `/next.html` on WebGPU, with every shader new to the browser, the page stopped for three seconds just after the loading view lifted. `compileAsync` had compiled the scene's materials, but not what only a frame draws: the sun's map, the glow, the output and the water's solver. The first frames asked for those 19 pipelines within them, and the browser drew nothing more until each had compiled, one after another. Three of the regions' shadows then did the same as they streamed in. Now the frames until the village is first shown have those pipelines made aside, side by side, and leave out what is not ready; the loading view lifts after three frames in a row have drawn whole. A streamed piece's shadow is drawn once into the map alone, hidden, with its pipelines made aside, before the piece joins (`makePipelinesAside` in `src/render/whole.js`).

The built page (`vite preview`) on an Apple M5, Chrome 159, 1600 × 1000 with vsync, five fresh browsers on each build in turn. Each shader was made new to the browser by changing a constant in it, as for [the scenery](#the-scenery-on-webgpurenderer-2026-12-14). Other work loaded the computer throughout.

| First visit on WebGPU | Before | After |
| --- | --- | --- |
| Loading view lifted after, median | 8.3 s | 9.8 s |
| First frame after the lift | 2.95–3.88 s | at most 42 ms |
| Longest frame from the lift until the map was in, and 2 s more | 2.95–3.88 s | 56–77 ms |
| Frames over 100 ms after the first | 3 a visit, up to 472 ms | none |
| Map in, after the lift, median | 19.6 s | 15.5 s |
| Pipelines asked for within a frame, from the first frame until the map was in | 22 | 0 |

- **Sooner to play.** From the first frame, the loading view now stays 1.0–1.6 s while the 19 pipelines compile side by side, where it stayed 0.2 s. The page then moves at once, so a first visitor can play about 2 s sooner.
- **A busier hour.** An hour later, with more work on the computer, three more visits on each build in turn: before, the stop took 2.5–2.9 s and two to five later frames a visit took 133–358 ms; after, two of the three visits had one frame over 100 ms, of 249 and 286 ms. Later visits showed the same single frame then, in four of five visits before and five of five after, with nothing compiling. Chrome's trace has its GPU process waiting 250–310 ms for Metal to schedule the frame's commands, with the page's script idle. This change does not remove that frame.
- **Later visits.** With the shaders kept from an earlier visit, the first frame comes 0.1–0.4 s before the lift on both builds, and the longest frame from the lift until the map was in was 50–66 ms before and 46–66 ms after, three visits each.
- **WebGL 2.** Its backend makes these pipelines aside the same way. Its first visits lifted after 4.4–4.8 s before and 4.1–4.6 s after, and still had frames over 100 ms while the regions streamed in: four to eight of 106–556 ms a visit before, two of 109–365 ms after, three visits each.

### The whole outdoor game on WebGPURenderer (2026-12-15)

`/next.html` is the whole game on WebGPU or its WebGL 2 backend: the 11 regions, the people and animals, the lanterns, photo mode, both times of day and the sound, from the game's save. Both pages run `src/game.js`; [the code map](architecture.md#the-new-renderer) describes it. The game's page draws as it did.

`npm run benchmark` on an Apple M5, Chrome 159, 1600 × 1000 at device scale 1, uncapped, on the development server, two rounds a run. The first pass ran the game before this change, the game, WebGPU and WebGL 2 in that order, and the second pass in reverse; the two numbers are the two passes. Other work loaded the computer throughout, more in the second pass, so compare the columns rather than the milliseconds.

| View | The game before, ms | The game, ms | New, WebGPU, ms | New, WebGL 2, ms | Draws | Triangles |
| --- | --- | --- | --- | --- | --- | --- |
| High, from above | 10.19, 16.10 | 9.92, 11.85 | 6.56, 9.31 | 9.69, 11.63 | 756 | 2.63M |
| Performance, from above | 9.78, 10.41 | 8.84, 9.37 | 7.29, 9.67 | 8.36, 10.38 | 684 | 2.48M |
| High, the marsh | 8.43, 9.79 | 7.36, 8.36 | 8.05, 7.76 | 8.17, 8.34 | 372 | 1.66M |
| High, the orchard in first person | 11.07, 12.35 | 11.45, 11.80 | 12.06, 10.32 | 10.86, 14.33 | 1,057 | 3.02M |
| High, the market in first person | 9.85, 10.78 | 9.90, 11.71 | 10.77, 8.84 | 9.55, 12.23 | 1,041 | 2.47M |
| High, from above, blue hour | 10.40, 13.58 | 9.96, 14.67 | 9.39, 9.41 | 10.87, 10.03 | 751 | 2.63M |
| High, the market in first person, blue hour | 10.47, 11.56 | 10.23, 16.03 | 10.41, 11.51 | 10.14, 9.08 | 1,045 | 2.48M |

Draws and triangles are the game's, as means over the first pass; the new page's are within 5% of them in all 24 of the benchmark's views.

- **Level with the game.** Over all 24 views, by the geometric mean of both passes, the game takes what it took before this change (a ratio of 1.00; 0.93 in the first pass and 1.06 in the second), WebGPU 8% less than the game (+3% and −16%), and WebGL 2 the same (+10% and −9%). With the people, the regions and the water in, the WebGL 2 backend no longer costs more than the game, as it did on the [scenery alone](#the-scenery-on-webgpurenderer-2026-12-14).
- **Streaming.** With vsync, from the end of the loading view until every region had joined, five fresh browsers on each page: the map was in after a median 3.3 s in the game, 3.8 s on WebGPU and 3.9 s on WebGL 2. No frame took longer than two refreshes (33 ms) in the game or on WebGPU. On WebGL 2 one or two frames a visit took three (50 ms), and in one visit a single frame took four (67 ms). The loading view went after a median 1.8 s in the game, 2.1 s on WebGPU and 2.2 s on WebGL 2. The streamer keeps the game's 4 ms of each frame on both pages, and the new page compiles a piece with `compileAsync` before it joins.
- **Geometries.** Through the benchmark, which visits every region, the game held at most 577 geometries and the new page 589. The new page takes in each region as it streams, hidden or not; the game takes in each thing once it is first seen ([draw budgets](#regression-budgets)).
- **What differs to the eye.** Over eight views by day and at blue hour, five of them in first person, the new page is on average 0.9 to 1.9 levels of 255 from the game on WebGPU and 0.6 to 1.2 on WebGL 2, nearly all of it where edges are smoothed.

### The eight rooms on WebGPURenderer (2026-12-14)

`/next.html` opens all eight rooms, on WebGPU and on its WebGL 2 backend, with the rooms' fires, skies, shafts and dust in TSL and Three's `GTAONode` for the contact shade; [the code map](architecture.md#the-new-renderer) describes it. The game keeps `WebGLRenderer`, and its rooms look as they did but for the painted textures below.

The bakery's frame times from its door on an Apple M5, Chrome 159, 1600 × 1000 at device scale 1, uncapped, on the development server. Each figure is the median of five rounds. Other work shared the computer, the same for every column.

| Preset | The game before, ms | The game, ms | New, WebGPU, ms | New, WebGL 2, ms |
| --- | --- | --- | --- | --- |
| High | 7.63 | 8.04 | 7.07 | 8.25 |
| Balanced | 6.66 | 7.31 | 6.78 | 7.62 |
| Performance | 5.97 | 6.20 | 4.23 | 5.17 |

Each draws the same 1.16M triangles in 275–278 draws. At device scale 2 on high, over three rounds, the game took 11.2 ms, WebGPU 12.4 ms and WebGL 2 12.1 ms. All are well inside the 20.5 ms the bakery took when this move was planned.

- **Plain lamps, not clustered ones.** Three's `ClusteredLighting` sorts lamps into cells of the view, so that a pixel adds up only those near it. A room's dozen small lamps do not repay the sorting: the bakery on high went from 7.07 to 7.48 ms on WebGPU and from 8.25 to 11.04 ms on WebGL 2, and the inn, which has the most lamps, from 7.31 to 8.27 ms and from 7.91 to 12.63 ms.
- **First visits.** With no shader kept from an earlier visit, the game's bakery stops everything for 3.3 s as its door opens. The new page compiles a room behind its door and opens it after 1.5–3.8 s on WebGPU and 1.1–5.3 s on WebGL 2, with the village moving outside but for one stop while the room is built: 0.2–0.8 s on WebGPU, 0.7–3.1 s on WebGL 2. The room's own first picture then stops for 0.5–1.0 s on WebGPU and 0.7–1.6 s on WebGL 2; without the compiling ahead it was 2.8–3.9 s and 2.4–4.5 s for the bakery, the inn and the windmill. That last stop compiles what Three 0.187 cannot compile ahead: the plain shapes the contact shade reads, the shadow casters and the full-screen steps. Later visits open a door within 0.2–1.1 s, and the room then stops for no more than 0.12 s. Medians of three first visits to each of the eight rooms, on the built page, one of the three while other work loaded the computer.
- **What differs to the eye.** Without its contact shade a room is on average 0.3–1.0 levels of 255 from the game's. The shade itself is drawn another way: the game's has a fixed crosshatch, the new page's a fine grain, set to the same overall weight to within 2.5 levels.
- **Painted textures.** When the browser restarts its graphics process it empties every ordinary 2D canvas, and the textures painted on them came back black in the rooms and in the village. `src/paper.js` paints them where the processor keeps them. That costs the opening of a room in the game 40–160 ms more for the bakery and about 0.3 s more for The Drowsy Heron. The processor also rounds the faintest strokes of wood grain and mottle another way than the graphics card: the same view of a room is 0.2–1.1 levels of 255 from what it was, the village 0.1–0.2, and nearly always darker.

### The water on WebGPURenderer (2026-12-14)

`/next.html` and `/water-study.html` draw the water with Three's `WebGPURenderer`; [the water notes](water.md#two-renderers) say how it differs from the game's. The solver, the surface and their quality levels are the game's own, in TSL. The game draws as it did.

What the water adds to a frame, on an Apple M5 in Chrome 159 at 1600 × 1000, device scale 1, `?resolution=fixed`, uncapped, on the development server. Each page drew the village's scenery without people or regions, and switched its water off and on every 0.4 s, so that each reading is paired with its neighbours. The two numbers are two runs. Other work shared the GPU, so compare the columns rather than the milliseconds: the one time it was free, WebGPU's frame from above on high went from 2.6 ms to 4.0.

| View | The game, ms | New, WebGPU, ms | New, WebGL 2, ms |
| --- | --- | --- | --- |
| High, from above | +1.9, +1.5 | +1.8, +2.1 | +1.4, +2.5 |
| Performance, from above | +1.2, +1.2 | +1.3, +1.3 | +1.3, +1.8 |
| High, first person at the river | +0.4, +0.5 | +0.7, +0.6 | +0.7, +0.8 |
| Performance, first person at the river | +0.4, +0.4 | +0.7, +0.6 | +0.5, +0.5 |

- **A little dearer than the game's.** Pages that kept their water on or off throughout showed more between them: from above on high 3.3 ms on WebGPU and 2.5 on WebGL 2, against the game's 1.1. The refraction copy is the largest part on WebGPU, 0.8–1 ms: it splits the multisampled scene pass in two, so every sample is stored and loaded again. Three copies the whole screen, where the game resolves only the parts its surfaces cover.
- **60 FPS.** With vsync both backends hold 60 frames a second from above on each quality and in first person at the river on high and performance, without one late frame in 10 s of each.
- **The solver's JavaScript** for ten steps takes 0.3 ms on WebGL 2 and 0.4 on WebGPU, against 0.1 in the game. A whole frame's takes about as long on both pages, 3.1–3.4 ms.
- **First visits.** The water adds 8 shaders to the 66 that a visit to the page compiles on WebGPU, and 8 to 60 on WebGL 2, all before the first picture. With every shader new to the browser, the picture was up after 4.3 s instead of 4.0 on WebGPU and 2.6 s instead of 2.7 on WebGL 2; the longest frame at the river in first person was 25 ms as before on WebGPU and 190 ms instead of 170 on WebGL 2. Just after the first picture, the first visit's longest frame on WebGPU was 1.8 s instead of 1.5. Medians of five, on the built page.
- **Reflections share the scene's shaders.** Three builds each material again for a target of another format or number of samples, so single-sample reflections built 134 shaders more before the first frame and made every later visit 0.8 s longer. With the scene's four samples they need none, and the extra samples cost less than two runs differ by.
- **What differs to the eye.** Each of the six waters, drawn both ways after the same impacts and seconds, is on average 0.2 to 1.1 levels of 255 from the game's on WebGPU and at most 0.4 on WebGL 2, nearly all of it where edges are smoothed. Reflected edges are smoother than the game's, which takes one sample a pixel there. The study's sky is now tone mapped like the rest of its picture, as the game's is, so it is a little paler.

### The scenery on WebGPURenderer (2026-12-14)

`/next.html` draws the village's scenery with Three's `WebGPURenderer`, on WebGPU or on its WebGL 2 backend; [the code map](architecture.md#the-new-renderer) describes it. `/tree-study.html` draws with it too. The game keeps `WebGLRenderer` and draws exactly what it did: the same 1,307 objects and 88 programs, and nine views of its scenery nowhere more than one level of 255 apart.

Frame times on an Apple M5, Chrome 159, 1600 × 1000 at device scale 1, `?resolution=fixed`, uncapped, on the development server. The game drew its village scenery alone, with the water, the people and the regions hidden, so all three draw the same. Each figure is the median of three rounds, with the lowest and highest beside it.

| View | The game, ms | New, WebGPU, ms | New, WebGL 2, ms | Draws | Triangles |
| --- | --- | --- | --- | --- | --- |
| High, from above | 3.34 (3.23–3.92) | 3.27 (2.44–3.62) | 4.27 (3.68–4.64) | 318 | 1.91M |
| Balanced, from above | 3.54 (3.21–3.88) | 3.23 (2.45–3.48) | 4.23 (3.66–4.47) | 317 | 1.91M |
| Performance, from above | 3.35 (3.11–3.76) | 2.29 (2.05–3.46) | 3.97 (3.48–4.17) | 306 | 1.91M |
| High, first person | 2.07 (1.96–2.26) | 2.23 (1.52–2.41) | 2.91 (2.57–3.31) | 114 | 0.63M |
| High, from above, blue hour | 3.83 (3.50–4.38) | 3.56 (2.71–3.59) | 4.89 (3.96–4.96) | 318 | 1.91M |
| High, first person, blue hour | 2.20 (2.19–2.42) | 2.35 (1.59–2.47) | 3.16 (2.65–3.27) | 114 | 0.63M |

- **Level on WebGPU, dearer on WebGL 2.** On the same scenery WebGPU takes about the time the game does, and the WebGL 2 backend 20–30% more from above and 40% more in first person. With vsync both hold 60 FPS in every view.
- **First visits.** A browser compiles each shader the first time it meets it and keeps it for later visits, so a computer that has seen the page before does not show that cost; changing a number in each shader as it is made brings it back. The page now compiles all its scenery before the first frame, at once where the browser can. On WebGPU a first visitor's first switch to first person went from a frame of 3.2 s to 25 ms, and the picture is up after 4.0 s instead of 5.6 s. On WebGL 2 the switch went from 0.88 s to 0.14 s, the game's own figure, and the picture from 2.2 s to 1.9 s. Later visits have the picture up in 0.75 s. Medians of five, on the built page.
- **Casters.** Leaving out casters whose shadow misses the view (`src/game/casters.js`, now shared by both pages) took the new page from 379 draws to 318 from above, and from 264 draws and 1.28M triangles to 114 and 0.63M in first person.
- **The sun's map** is drawn only in frames where something in it may have changed. With motion reduced and the view at rest, that leaves it out altogether.
- **Tried and left out.** From above on high, WebGPU took 3.8 ms; without resolving the scene's depth 3.5 ms, with its bloom at quarter resolution 3.3 ms, and without multisampling 3.3 ms. The water will need the depth, and the other two show. The game's packed 11-11-10 scene target saves 6–8% on the WebGL 2 backend, but on WebGPU Three 0.187 draws transparent materials into it with a shader that fails validation.
- **What differs to the eye.** Over nine views the new page is on average 1.0 to 2.0 levels of 255 from the game on WebGPU and 0.7 to 1.3 on WebGL 2, nearly all of it where edges are smoothed. The backs of reeds and leaves are a little lighter: the new renderer offsets a shadow's lookup by the side that faces the eye, so a blade no longer shades its own back.
- **Two sharp edges in Three 0.187.** After a shadow map changes size and back, what sat out the size between keeps drawing with a map that is gone; `resize()` in `src/render/shadows.js` has every material bind again. And `normalView` is the finished normal wherever a material reads it outside its own `normalNode`; `normalViewGeometry` is the surface's own.

Three comes in three files now, so a page fetches only its renderer. The game's two are 759 kB (197 kB gzipped) where its one was 753 kB (193 kB). The new page's are 1,133 kB (314 kB gzipped), of which it shares the core's 390 kB with the game.

### One loop, state machine and input map (2026-12-14)

`src/engine/` runs the village and its rooms: rules in fixed steps of 1/60 s, and one picture a frame, drawn between the last two. What was in `src/main.js` and `src/interior.js` twice, such as the frame loop, the walking and the keys, is there once. `docs/architecture.md` describes it.

- **The frame rate decides nothing.** The old loops moved everything by each frame's own length and cut a long frame to 45 ms, so the same keys led elsewhere at another frame rate, and below 22 FPS the whole game ran slow. Both builds were given a virtual clock, seeded random numbers and the same keys for 24 s in the village: walking, sidling, running and turning. Then 33 numbers were compared with the same build's at 60 FPS: where the visitor stands and looks, the deer, the children and their football.

| Frame rate | Visitor's distance from the 60 FPS run, before | Numbers that differ, before | Distance, now | Numbers that differ, now |
| --- | --- | --- | --- | --- |
| 20 FPS | 2.57 m | 22 of 33 | 0 | 0 |
| 30 FPS | 0.17 m | 22 of 33 | 0 | 0 |
| 144 FPS | 6.76 m | 23 of 33 | 0 | 0 |

- **Rooms.** Each room is a chunk of its own (`src/rooms.js`), fetched with what it shares as its door first opens. All eight came together before, whichever door was first: 660 kB of JavaScript, 256 kB gzipped. The page itself fetches 10 kB more (4 kB gzipped) than it did.

| First door opened | Fetched now, kB | Gzipped, kB |
| --- | --- | --- |
| The bakery | 63 | 25 |
| Willow Mill | 84 | 33 |
| The Drowsy Heron | 92 | 37 |
| Rosewood | 101 | 39 |
| The windmill | 108 | 43 |
| The Copper Kettle | 114 | 45 |
| The post office | 150 | 58 |
| Thistledown | 175 | 66 |

- **Colliders.** A step asks the colliders filed under the map chunks the visitor's circle touches (`src/engine/colliders.js`), where every frame used to go through the whole list.

Frame times on an Apple M5, Chrome 159, 1600 × 1000 CSS pixels at device scale 2, high, `?resolution=fixed`, uncapped, on production builds. Both builds were open at once and took turns for seven rounds a view, with 1.5 s of rest before each sample of 60 frames, on the virtual clock at one step a frame. The change is the median of the rounds' own, beside the lowest and highest.

| View | Before, ms | Now, ms | Change, ms | Rounds |
| --- | --- | --- | --- | --- |
| Village spawn | 5.08 | 5.05 | −0.02 | −0.12 to +0.07 |
| Market square | 2.99 | 3.01 | +0.03 | −0.05 to +0.20 |
| Marsh boardwalk | 4.71 | 4.68 | −0.03 | −0.10 to +0.15 |
| Old wood | 4.19 | 4.18 | −0.04 | −0.17 to +0.14 |
| The school | 2.89 | 2.92 | +0.04 | −0.17 to +0.09 |
| The school, first person | 1.59 | 1.63 | +0.02 | −0.09 to +0.08 |
| Village spawn, first person | 3.09 | 3.08 | 0.00 | −0.12 to +0.06 |
| Market square, first person | 4.53 | 4.51 | −0.03 | −0.20 to +0.24 |
| Village spawn at blue hour | 5.48 | 5.49 | +0.01 | −0.09 to +0.17 |
| Market square at blue hour, first person | 4.83 | 4.89 | +0.06 | −0.15 to +0.23 |
| The bakery | 5.65 | 5.66 | +0.01 | −0.07 to +0.12 |
| Rosewood | 3.12 | 3.13 | 0.00 | −0.09 to +0.08 |
| The Drowsy Heron | 5.26 | 5.18 | −0.02 | −0.13 to +0.01 |
| The windmill | 3.61 | 3.62 | +0.01 | −0.03 to +0.07 |
| The post office | 4.26 | 4.22 | −0.02 | −0.11 to +0.02 |
| Thistledown | 3.46 | 3.44 | −0.03 | −0.12 to +0.08 |
| The Copper Kettle | 3.82 | 3.84 | +0.03 | −0.07 to +0.05 |
| Willow Mill | 3.78 | 3.77 | +0.01 | −0.06 to +0.07 |

A picture costs what it did. Draws and triangles are the same too: 16 of the 18 views end on the same counts, and the two in the market in first person, where shadow and water passes take turns over eight frames, average within 0.05% over 240. Frame-locked at 1600 × 1000, with the same random numbers for the ambient occlusion's noise, the rooms match the old build's pictures but for a few pixels, once the two mills' wheels are brought to the same frame. Outdoors, people, animals, leaves and water are caught up to a step apart, and nothing that stands still differs.

### Three.js 0.187 without patches (2026-12-13)

Three.js 0.180 to 0.187, and the end of `src/shader-chunks.js` and `src/shadow-maps.js`, which rewrote Three's own shader text for every material and swapped its shadow targets. What they did now enters through Three's public API. One tie to its shader text is left: the lamps' loop joins through `Material.onBeforeCompile`, which is public, but shades by the names Three's `lights_fragment_begin` chunk declares (`RE_Direct`, `directLight`, `geometryPosition` and the like), which are not. If an upgrade renames one, the outdoor programs fail to compile and the console names it. (The water's refraction copy still reads the renderer's framebuffers, as before.)

- **Shadow maps.** Three draws depth-texture shadows itself since 0.182, so every page uses `PCFShadowMap`. The sun's map has a pass of its own (`src/game/shadow-pass.js`): the casters `src/game/caster-reach.js` rules out have `castShadow` switched off around it, in place of an override of the shadow frustum's `intersectsSphere`, and casters use depth materials that write no colour. Both are set up as an object joins the scene; each frame only asks which of the listed meshes casts and reaches the view. As that pass is a render of its own, Three would send a moving figure's bones again in the middle of the main picture, and a tile-based GPU stores the picture and loads it back for that. `PosedSkeleton` (`src/posed-skeleton.js`) sends them only when a bone has moved since, which brought the old wood with the doe and fawn in view from 0.93 ms over 0.180 to 0.39.
- **Lamps.** The six lamps are lights that Three never sees. `src/village/lamp-light.js` adds a loop of the game's own to each lit outdoor material through `Material.onBeforeCompile`, as the water and the leaves already take theirs: it asks how far each lamp stands over the ground, and gives the few in reach to Three's own shading. As six of Three's lights, which shade every fragment wherever they stand, they took the green at blue hour from 9.13 ms to 13.19, and each new number of them compiled every lit program again. Choosing blue hour now compiles no lit shader that a day does without, even while the map is still streaming in. Against Three's own lights, the pictures match to within 0.05 of 255 levels on average.
- **Bloom.** `BloomOutputPass` carries its own short shader instead of editing `OutputPass`'s.
- **Rooms.** Three moved the model room that `RoomEnvironment` lights a scene from, which brightened the windmill by 8 levels; the rooms put it back, and the pub study, closer to 0.180 without, does not. The rooms' lamps are as they were, and so is when their shadow maps are drawn: the bakery's two in turn, a few times a second, for what moves in it, and the other rooms' on entry, on a resize and when the quality or reduced motion changes. The rooms and the pub study now also draw them again after the browser resets a lost WebGL context.

Frame times on an Apple M5, Chrome 159, 1600 × 1000 CSS pixels at device scale 2, high, `?resolution=fixed`, uncapped, on the dev server. Both versions were open at once. A virtual clock and seeded random numbers took each through the same script, and outdoors no time passed while the map loaded, so the same people and animals stood in view. The last frame of every round was compared: the same draws, and the same triangles to the nearest thousand. In the rooms the clock ran on while each version loaded, so what moves there, such as the bakery's fire, may have stood at another moment. A shorter run of the same views then held the clock there too and compared each of 120 frames by its time, draws and exact triangles; all were the same. The old wood was timed again with the doe and fawn set down in view. A sample is 60 frames back to back, until the GPU has finished them. The versions took turns, there and back, for seven rounds a view, with 2.5 s of rest before each sample; the change is the median of the rounds' own, beside the lowest and highest. The last column is the change without the rests. The GPU then heats up and the same frame takes up to about half as long again, so compare the columns, not this table with another run's.

| View | 0.180 ms | 0.187 ms | Change, ms | Rounds | Change without rests |
| --- | --- | --- | --- | --- | --- |
| Village spawn | 4.59 | 4.99 | +0.40 | +0.32 to +0.44 | +0.43 |
| Market square | 2.53 | 2.77 | +0.23 | +0.23 to +0.26 | +0.30 |
| Marsh boardwalk | 4.07 | 4.55 | +0.48 | +0.44 to +0.51 | +0.65 |
| Old wood | 3.60 | 3.95 | +0.36 | +0.33 to +1.08 | +0.53 |
| Old wood, the deer in view | 4.66 | 5.08 | +0.39 | +0.36 to +0.46 | +0.44 |
| Village spawn, first person | 3.62 | 3.97 | +0.35 | +0.32 to +0.38 | +0.41 |
| Market square, first person | 5.39 | 5.68 | +0.29 | +0.24 to +0.36 | +0.48 |
| Village spawn at blue hour | 6.46 | 7.04 | +0.56 | +0.41 to +0.69 | +0.84 |
| Market square at blue hour | 3.72 | 3.94 | +0.22 | +0.15 to +0.38 | +0.45 |
| Old wood at blue hour | 5.01 | 5.43 | +0.41 | +0.37 to +0.44 | +0.57 |
| Old wood at blue hour, the deer in view | 5.04 | 5.41 | +0.38 | +0.31 to +0.42 | +0.44 |
| Village spawn at blue hour, first person | 3.97 | 4.26 | +0.24 | +0.17 to +0.34 | +0.58 |
| Market square at blue hour, first person | 5.81 | 6.10 | +0.32 | +0.27 to +0.34 | +0.57 |
| Old wood at blue hour, first person | 3.07 | 3.33 | +0.26 | +0.15 to +0.36 | +0.36 |
| Old wood at blue hour, first person, the deer in view | 3.09 | 3.33 | +0.26 | +0.12 to +0.34 | +0.30 |
| The bakery | 7.23 | 7.74 | +0.50 | +0.46 to +0.56 | +0.91 |
| Rosewood | 4.18 | 4.35 | +0.20 | +0.15 to +0.24 | +0.25 |
| The Drowsy Heron | 7.18 | 7.10 | −0.08 | −0.16 to +0.05 | −0.09 |
| The windmill | 4.37 | 4.92 | +0.55 | +0.53 to +0.65 | +0.70 |
| The post office | 5.42 | 5.86 | +0.44 | +0.39 to +0.48 | +0.58 |
| Thistledown | 4.66 | 4.75 | +0.09 | +0.07 to +0.12 | +0.12 |
| The Copper Kettle | 4.86 | 5.31 | +0.43 | +0.34 to +0.49 | +0.71 |
| Willow Mill | 4.70 | 5.24 | +0.54 | +0.51 to +0.56 | +0.70 |

No view's change reaches 1 ms, rested or not, and the green and the market pay at most 0.16 ms more for the upgrade at blue hour than by day (0.41 ms without the rests). Single rounds did pass 1 ms: one of 161 with the rests, the old wood's, at 1.08, and nine of 161 without, at most 1.60, in the market in first person. What is left is inside Three's shaders and out of public API's reach. With the sun's shadow off, the two versions take the same time: Three's filter takes five fetches and works out where in every fragment, and the patch took four at fixed places.

Draws and triangles are the same: frame-locked at 2000 × 1250, the same frame of each of 26 views (15 outdoors, the eight rooms, three of the pub study) submits exactly as many in both versions, 725 draws and 2.69M triangles at the spawn. In pictures of those and of six views of the water and tree studies, two runs of 0.180 matched to the pixel. Against it, 0.187 is an even 1–2 levels of 255 darker outdoors and in the rooms, because Three now takes the light a surface mirrors out of what it scatters. Its rewritten environment maps also spread a room's light a little differently: the windmill is 2.6 levels lighter, and in the pub study's parlour 1% of pixels are more than 16 levels apart. Everywhere else about 0.5% at most are, on the edges of shadows.

`getSceneFingerprint()` lists the same 1,307 objects in the same order, and field by field they are equal but for three things. The six lamps are not `visible`. The shader key of each of the 713 lit outdoor meshes gains the lamps' mark. And 251 meshes that hold spheres, tori or lathes hash differently, because Three rounds those formulas differently now and gives the normals at a lathe's ends their full length, in the same direction. Three of the 251 weld into fewer vertices, with the same triangles in the same order. The 54 textures hang on the same materials with the same settings, and the 40 the game doesn't draw as it runs hold the same pixels.

Paired triangle by triangle in the world, the schoolchildren in their pose, no corner moved by more than 0.005 mm, and colours and the directions of normals agree to rounding. Hair and beards needed help for that. They are cut and combed by the angle around a sphere, and Three now puts a sphere's lowest ring exactly on its pole, where there is no angle: the underside of 24 people's hair moved by up to 0.65 mm, inside the head, and it and two beards changed shade. `combed` in `src/people/shapes.js` keeps that ring a billionth of the radius wide, so each vertex has its own angle, as rounding left it before.

Tried and dropped: Three's lights switched on only while the view can show them (the green and the market still took half as long again), splitting the scene by layers so only what a lamp reaches pays for it (each change of the number of lights within a frame makes Three look up every lit material again, 1.3 ms), a light probe grid, and a spot light with a painted map for the pools of light (both change the look).

### The village school (2026-11-09)

The map's south-east corner, south of the market lane and east of the marsh: a stone schoolroom with a bellcote and porch, the schoolhouse beside it, a tarmac playground with swings and chalked hopscotch, a football pitch with two goals, railings round the lot, Miss Juniper and eleven children: eight playing a match the player can join by walking into the ball, one on a swing, one skipping and one at hopscotch. The layout, colliders and grass mask load with the village from `src/regions/school-layout.js`; four jobs stream in from `src/regions/school.js`. Nothing there goes into the water's captures.

- **Draws.** The buildings, fences and playthings are vertex-coloured kit meshes, each with a detail layer (`far`, `fineShadow`) and glass; the grounds cast no shadow. The children cost three draws together: every child's people-kit parts are bound rigidly to bones of one shared skeleton (174 bones, the ball and the swing seats among them), so the eleven draw as one skinned mesh of about 68,000 triangles up close, with the contact shadows in one instanced mesh. Far out (`world.farDetail()`, the overview past height 27) a second skinned mesh of about 15,000 triangles on the same skeleton draws instead, with no shadow. Each child is built in its own streamer slice, then the merge in one more. It adds no texture and no new shader program; the gate's lamp joins the lamps' light pool through `world.addLamps`.
- **Motion.** The children's poses update in one `world.animate` callback registered on the pitch's chunks, so they cost nothing when the school is out of view (the match's rules step on out of sight), and the bone matrices are the only per-frame upload. The culling sphere is set from the children's positions each frame instead of computed from the skinned vertices.
- **The fields.** The school's planting mask keeps the open fields' flowers outside its railings, and the open country's grass gains its cut-out.

Counted in the cloud container with headless Chromium (SwiftShader) at 1200 × 750, `?resolution=fixed`, frame-locked, with the whole map streamed in, against `main` (`1377131`). Draws and triangles do not depend on the GPU, but the smaller viewport sees less than the Mac's 1600 × 1000.

| View | `main` draws / triangles | Village school draws / triangles |
| --- | --- | --- |
| School (36, 29), height 18 | 281 / 1.349M (empty field) | 331 / 1.513M |
| School, zoomed in three steps | 113 / 0.543M | 157 / 0.754M |
| School, height 30 | 375 / 1.368M | 387 / 1.390M |
| Village (−3, 5), height 39 (the cap) | 925 (790) / 2.521M | 935 (800) / 2.541M |
| First person on the pitch by the west goal | 28 / 0.083M | 57 / 0.247M |

The cap row gives the most over 8 frames and, in brackets, the fewest, where a frame without a water reflection differs; the other rows are one frame each. The village zoomed out to the cap keeps 109,000 triangles and 165 draws of room under its 2.65M and 1,100.

`tests/performance.spec.js` holds the school's playground under 1,000 draws and 2.5M triangles at heights 18 and 30, and the village's south-east corner (21, 18) with the other edges. `npm run benchmark` measures it as "high, school" and "high, school, first person"; `--ablate` adds it at height 30.

### Leafy canopy shells (2026-11-08)

The orchard's and the old wood's trees fill their crowns with a shade shell inside each leaf cluster, so a modest number of leaves reads as a full canopy. The shells were smooth, lit like balls, and showed through the leaves as dark spheres in the overview (and as pale ones against the sky in first person). They now draw with `materials.shade` (`src/crown-material.js`): the shader cuts each shell into world-space cells about 0.28 m across, keeps an angular leaf in the middle of most cells with its own tilt and tone, leaves the gaps and some whole cells open, and drops cells toward the silhouette. The distant crowns get the same treatment closed (0.42 m cells, some in shade, a ragged edge). Where a cell covers fewer than about three pixels the pattern gives way to a plain shell with a soft edge, so it never shimmers. Same meshes, same draws and triangles at every view of the frame-locked probe (orchard at heights 12, 18, 30 and 39; first person in the orchard, the wood and the village); three more programs. The shells' fragments now discard, at the cost of an 8-cell search per shell fragment.

### Cheaper reflections zoomed out (2026-11-08)

At the zoom cap all six pools are in view and take turns capturing a reflection, one a frame. The river's capture drew 311 draws and 616,000 triangles, so every sixth frame reached 1,076 draws and 2.63M triangles against the cap test's 1,100 and 2.65M; the test sampled four frames and caught that frame in about four runs of six. Of the river's 311 draws, about 130 were things no reflection seen from up there resolves: the people, cats, dog, birds and butterflies (one draw per part), the village's soft contact shadows, and the fountain's jets and drops. Three changes:

- **Contact shadows left out of every capture.** A reflection sees the ground from below, so the flat shadow decals under buildings and shrubs never showed in one, at any zoom; they were transparent, so the bake never merged them, and each cost a draw.
- **Far captures** (`water.excludeFromFarCaptures` and `setFarCaptures` in `src/water.js`; [water](water.md)). From height 30, with the rest of the far detail, reflections leave out every figure from `src/life.js`, the village's grass blades and meadow blossoms, and the fountain's jets. The main pass still draws them.
- **The fountain's drops culled.** Each jet's twelve drops were an instanced mesh with culling turned off, a draw in every pass and capture wherever the camera looked. They now cull by the stream's bounds, grown by a drop's size.

Counted in the cloud container (SwiftShader, so no timings) at 1600 × 1000, high quality, `?resolution=fixed`, frame-locked, with every region streamed in, against `main` (`90c1c84`). Each cell is the most over 6 to 14 frames, which covers every pool's turn; the river's own capture is in brackets.

| View | Before | After |
| --- | --- | --- |
| Overview at the cap (39) | 1,076 / 2.63M (311 / 616k) | 922 / 2.51M (157 / 496k) |
| Overview at 30 | 1,016 / 2.48M | 871 / 2.36M (153 / 471k) |
| Default overview (18) | 891 / 2.92M (232 / 529k) | 861 / 2.91M (204 / 528k) |
| River, overview at 10 | 614 / 1.76M | 600 / 1.76M |
| River, first person | 558 / 1.83M | 527 / 1.82M |
| Millpond jetty, first person | 220 / 0.89M | 196 / 0.88M |

Screenshots of the same frames match `main` in every view: none differs by more than 3 of 255 in any channel, and at most 86 pixels differ at all (the cap's view); both first-person views are identical. The cap test now samples until every pool in view has captured a reflection, rather than four frames, so it always measures the dearest frame.

### Market stalls in more detail (2026-11-08)

The four stalls on the market square were rebuilt in more detail by `stall()` in `src/regions/market.js`: posts on footings with rails along their tops and a cross brace behind, a plank counter on trestles under a cloth hemmed in the awning's colour, a shelf on brackets, an awning that bellies between the back rail and the front with a scalloped valance and canvas side cheeks, a painted name board over each awning, and fuller wares (seed packets with labels on a stepped rack, seedlings in pots, hung lavender, a chalked slate and a watering can; ribbed, capped and tasselled paper lanterns and a tin lantern; boaters with bows, a bonnet, ribbon spools and hatboxes; slatted crates of apples, carrots with their tops, cabbages in their leaves and onions, jam, the marrow, a ribbed pumpkin, a basket and a hanging scale). Like the tea room it is split: the frame, counter and awning stay in "Market stalls and bunting", and the wares, scallops and small fittings go to "Market stalls detail" (about 17,000 triangles), which the overview hides zoomed far out (`far`) with the name boards ("Market stall boards", all four from one 512 × 512 canvas, painted on both faces, one draw). The wares that used to sit in the main mesh moved to the detail mesh too, so the main mesh went from about 16,300 triangles to 13,400 and the village zoomed out to the cap is lighter than before.

Counted in the cloud container (SwiftShader, so no timings) at 1200 × 750, high quality, `?resolution=fixed`, frame-locked, against `main` (`3dbf795`):

| View | `main` draws / triangles | Stalls draws / triangles |
| --- | --- | --- |
| Overview over the square, height 18 | 470 / 1.60M | 475 / 1.64M |
| First person, north stalls | 261 / 1.09M | 266 / 1.13M |
| First person at the seed stall | 253 / 1.14M | 258 / 1.18M |
| Zoomed out to the cap (39) | 677 / 1.882M | 677 / 1.876M |

### The post office's outside (2026-11-08)

The post office's outside moved from `market.js` to `src/regions/post-office.js` and was rebuilt in more detail: quoins, a sill band and an eaves band in the brick and a scatter of odd bricks, a coursed slate roof with ridge tiles, gutters, downpipes, bargeboards and finials, a stack with pots, a painted shopfront (pilasters, fascia, consoles, cornice, panelled stall riser, a three-light window with notices in it), a half-glazed door flanked by box balls in pots, hanging baskets, a stamp machine, a bench, parcels, a noticeboard, a bicycle and a more detailed pillar box. Its two blob shrubs became a planted bed (`MARKET.postGarden`: hydrangea, lavender, laurel, rose, box) built from leaves, flattened diamonds whose normals lean to the bush's outward normal so each bush shades as one soft mass. Like the tea room it is two meshes plus glass: the building (about 2,100 triangles, the plants' smooth cores included) and its detail (about 18,000), which the overview hides zoomed far out (`far`). Zoomed out to the cap it draws about 1,000 triangles fewer than before, since the old shrubs' 13 balls each were visible there; the Mac counted 859 draws and 2.38M triangles at the cap with it.

### The Copper Kettle (2026-11-08)

Hazel's tea room on the market lane now opens a walkable room: the tea room, the space behind its counter and the kitchen. How it stays cheap is under [The Copper Kettle](#the-copper-kettle). Outdoors, `teaRoom()` in `src/regions/market.js` was rebuilt in more detail: a coursed roof with ridge tiles, finials, bargeboards, gutters and downpipes, a stack with pots and a copper cowl, a glazed bay under a scalloped awning, a half-glazed door with a fanlight, a climbing rose, a window box, shuttered side windows, the kitchen's rear window, a hanging copper kettle on an iron bracket, an A-board and laid terrace tables. It is two vertex-coloured meshes and the glazed layer: the building, and its small round things and fittings (flowers, the rose, knobs, cups, brackets, the hanging kettle and the A-board, about 10,000 of its 13,000 triangles), which the overview hides zoomed far out (`far`), where each is a pixel. The first version kept them all in one mesh and pushed the village zoomed out to the cap about 24,000 triangles over its 2.65M budget on the Mac; with the split the building adds about 900 triangles there over `main`'s.

Counted in the cloud container on SwiftShader at 1200 × 750, high quality, `?resolution=fixed`, with the frame-locked probe and every region streamed in, against `main` (`9707714`). The first two rows were counted again after the detail split, which adds three draws there (the detail mesh's colour, depth and shadow); the rear and overview rows are from before it:

| View | `main` draws / triangles | The Copper Kettle draws / triangles |
| --- | --- | --- |
| First person on the lane, facing the front | 293 / 1.256M | 296 / 1.290M |
| First person at the terrace's corner | 555 / 1.848M | 558 / 1.881M |
| First person behind, facing the rear and side | 337 / 1.333M | 338 / 1.368M |
| Overview over the tea room, zoomed in | 363 / 1.208M | 363 / 1.241M |
| Room, inside the door, high | | 124 / 0.333M |
| Room, the kitchen looking out, high | | 134 / 0.340M |
| Room, inside the door, performance | | 60 / 0.167M |

### Stone quarry (2026-11-07)

South of the old wood and west of the allotments, in the map's south-west corner: a ridge with two lifts of bedded stone cut into it, its floor, a derrick crane, the mason's lean-to and banker, stacks of dressed blocks, a spoil heap, a stone cart, gorse, a cart track to the allotments' west gate and a footpath to the wood's south trail, and Agnes, the mason, who lends the player a hammer for fossil hunting. The layout, terrain, colliders and grass mask load with the village from `src/regions/quarry-layout.js`; seven jobs stream in from `src/regions/quarry.js` (the ground, the faces, the paths, the works, the rubble, the gorse and Agnes). Nothing there goes into the water's captures.

- **Draws.** About 29,000 triangles in ten meshes: the ground (6,000) on the fields' grass material; the faces (2,200: a backing and blocks of stone, with ivy and moss), the works (5,500) and the gorse (5,800), each one vertex-coloured mesh; the derrick's load, which sways, and the lantern's glass; and the rubble's 450 stones (9,000), one instanced mesh per chunk. `splitByChunk` (`src/regions/kit.js`) now takes `least`: a chunk with fewer instances joins the part nearest it, which saved the rubble a fourth draw for two stones. It adds no texture and no new shader program. The lantern joins the lamps' light pool through `world.addLamps`.
- **Zoom cap.** Zoomed far out the rubble hides (`far`) and the works, faces and gorse drop their shadows (`fineShadow`). The spoil heap is a mound of painted blocks in the works mesh, so it still reads as rubble there.
- **The village.** The quarry stays out of the village scatter's colliders; `node scripts/world-fingerprint.mjs` matches `main`'s scene except the open country's grass, which gains the quarry's cut-out.

Counted on an M-series Mac in headless Chrome at 1600 × 1000, high quality, `?resolution=fixed`, with the whole map streamed in, against `main` (`08accfe`). Each cell is the most over 24 frames; the brackets give the fewest, where a frame without a water reflection differs.

| View | `main` draws / triangles | Stone quarry draws / triangles |
| --- | --- | --- |
| Village spawn (−2.8, 6.2), height 18 | 882 (707) / 2.739M | 882 (707) / 2.739M |
| Village spawn, height 39 | 1,066 (796) / 2.626M | 1,069 (799) / 2.633M |
| Village's south-west corner (−21, 18), height 18 | 355 / 1.601M | 356 / 1.581M |
| Allotments' cross path (−6.5, 28.6), height 18 | 475 (453) / 1.932M | 479 (457) / 1.946M |
| Quarry floor (−34, 34), height 18 | 143 / 0.494M (empty field) | 168 / 0.551M |
| Quarry floor, height 30 | 222 (184) / 0.845M | 235 (197) / 0.906M |
| First person on the quarry floor, facing the faces | 84 / 0.273M | 97 / 0.314M |
| First person at the allotments' west gate (−24, 28.6), facing west | 63 / 0.188M | 88 / 0.245M |

`tests/performance.spec.js` holds the quarry floor under 1,000 draws and 2.5M triangles at heights 18 and 30, and the village's south-west corner (−21, 18) with the other edges. The village zoomed out to the cap keeps 17,000 triangles of room under its 2.65M. `npm run benchmark` measures the quarry as "high, quarry" and "high, quarry, first person"; `--ablate` adds it at height 30.

### The doe and fawn (2026-11-07)

Two roaming deer (`src/deer.js`, rules in `src/game/deer.js`). Each is one `SkinnedMesh`, about forty painted parts bound rigidly to fifteen bones, so in view an animal costs one draw, one sun-shadow draw and a transparent contact shadow, and out of view nothing: the doe is about 6,300 triangles and the fawn 8,800. Their bounding spheres are computed once in the rest pose and grown by a third, which holds a lowered head or a bound. They join through the streamer, so the skinned programs compile before their first draw, drop their cast shadows zoomed far out like the people and animals, and stay out of the water's captures. Their rules run every frame in well under 0.01 ms; a hop's decision tests up to sixteen candidate segments against colliders filed in 4 m cells, at most about 0.4 ms in Node. Every budget in `tests/performance.spec.js` passed on the Mac unchanged.

### Welded geometry, dark lanterns by day and coarse shrub shadows (2026-11-06)

A hunt for 25%. Each part of the frame was priced alone in one page, in alternating windows so drift cancels (−35% means the frame took 35% less time without it), on high at device scale 2 against `main` (`26bab6c`):

| Removed | Spawn | First person | Zoomed out | Market, first person |
| --- | --- | --- | --- | --- |
| All lighting (every lit material drawn unlit) | −35% | −27% | −38% | −34% |
| Foliage | −27% | −19% | −18% | −13% |
| MSAA | −20% | −17% | −19% | −16% |
| Shadow map updates | −17% | −11% | −10% | −14% |
| Water surfaces (and so their refraction copy) | −12% | | −15% | −13% |
| Pixel ratio 1.25 → 1 (36% fewer pixels) | −14% | | −15% | −10% |

Halving the sun's map's resolution saved 1%, so the shadow pass costs its casters' geometry, not its texels. A Chrome trace at the spawn had the page's main thread waiting on the GPU 63% of the time, with about 2 ms of JavaScript a frame. Three changes, none of which changes what is drawn by more than a few levels on a few pixels:

- **Welded geometry** (`src/geometry-weld.js`, called by `createWorld` after the bake and by `world.addStreamed`). Alone: −6.6% at the spawn, −5% in first person. The village's 106 non-indexed geometries go from 1.31M to 0.54M vertices, and the streamed regions' 79 from 0.84M to 0.30M; most of it is the baked scenery, the trees' bark and hollows, the kit's shared sphere, pebbles and crowns. It costs about 53 ms of the village's build in Chrome (620 → 660 ms for `createWorld` in Node) and about 31 ms spread over streaming, at most 5.3 ms for one mesh.
- **Lanterns dark by day** (`lightLanterns` in `src/village/lamps.js`, the branch in `src/shader-chunks.js`). Alone: −6.2% at the spawn, −5% in first person. Moving all six lanterns out of reach saved nothing, so the cost was the loop, not the lighting. Taking them out of the scene saved 8%, but every program recompiles each time they come or go.
- **Shrubs cast with their coarse leaves** (`bushes.shadowLevel`). About 1–2%, not measured alone.

Mean frame intervals on an Apple M5, headless Chrome, 1600 × 1000 CSS pixels at device scale 2, `?resolution=fixed`, uncapped, on the dev server. Each run took a fresh browser after a discarded warm-up, the revisions alternating over four rounds; the change is the median of the rounds' own differences. The first round, which ran `main` first, favoured the change least (−1% to −12%); the other three agreed within about 2%.

| View | Before ms | After ms | Change | Draws | Triangles |
| --- | --- | --- | --- | --- | --- |
| Village spawn, height 18, high | 7.55 | 6.58 | −12.8% | 730 → 726 | 2.49M → 2.37M |
| Village spawn, balanced | 7.35 | 6.45 | −11.5% | 703 → 698 | 2.43M → 2.31M |
| Village spawn, performance | 5.94 | 5.33 | −10.0% | 669 → 667 | 2.37M → 2.26M |
| Village spawn, first person | 4.02 | 3.67 | −8.7% | 264 → 263 | 1.10M → 1.06M |
| Village spawn, zoomed out to 39 | 9.19 | 7.95 | −12.2% | 873 → 867 | 2.29M → 2.27M |
| Millpond's bank | 5.83 | 5.07 | −12.1% | 350 → 347 | 1.64M → 1.55M |
| Orchard, first person | 7.93 | 6.97 | −12.1% | 1,016 → 1,002 | 2.66M → 2.62M |
| Market square | 3.96 | 3.51 | −11.0% | 319 → 318 | 1.17M → 1.11M |
| Market square, first person | 7.48 | 6.18 | −16.4% | 1,012 → 990 | 2.29M → 2.24M |
| Marsh boardwalk | 6.35 | 5.61 | −11.3% | 383 → 381 | 1.56M → 1.50M |
| Old wood's clearing | 5.14 | 4.47 | −12.6% | 271 → 271 | 1.66M → 1.60M |

Every comparison of pixels is frame-locked (reduced motion, seeded `Math.random` that skips three's `generateUUID`, frames of exactly 1/60 s, the canvas read in the task that drew it) at 2000 × 1250, over nine views: the spawn, height 30, the orchard, beside a lamp by day and at blue hour, the spawn at blue hour, and three in first person. Two runs of `main` matched to within one level. Against `main`, eight views differ by a mean of at most 0.04 levels of 255 with at most 0.3% of pixels more than 4 levels apart; first person among the shrubs differs on 1.5% of pixels (mean 0.14), all on shrub leaves and the speckle beneath them, and the two look the same side by side. By day the lanterns' 0.1 intensity had lit only the lamp's hood and the top of a hat beneath it.

Tried and dropped:

- **Tree leaves casting at level 1**, half of them as the broader blade: −1.7% at the spawn, but with half the leaves casting, canopies shade themselves less and read lighter and flatter.
- **The fill light folded into a spherical-harmonics light probe**: 2% slower than the light it replaced. Without the fill the frame is 3% faster, so a diffuse-only fill is the remaining option.
- **A cheaper water shader.** A trivial one saves only 1.4–3.3%; the long waves in the vertex shader and a foam hash without sines saved 0.7%. The water's cost is its passes, not its shading.
- **Leaves merged out of instancing** (−0.6%), **Lambert leaves** (−1.8%; Lambert everywhere is −7.6% but looks different), **no clipping plane in reflection captures** (no change) and **a half-resolution shadow map** (−1%).

Left to look at, by what each saved at the spawn: a four-triangle leaf blade at the default view (−4.4%), shrubs at their coarse level there (−2.1%), and temporal antialiasing in place of 4x MSAA, which a stand-in resolve pass put at −14% at the spawn and −7% in first person.

### Depth-only shadow maps and cropped reflections (2026-11-05)

A second hunt for 10%. Toggling each part of the frame on and off in one page, in alternating windows so drift cancels, showed the earlier claim that shadows and water cost "around 1 ms" had gone stale as the rest of the frame got cheaper. Against `main` (`539d8da`), on high at device scale 2 at the spawn and in first person: writing the sun's map was 19% and 30% of the frame, and reading it 12% and 13%. At the market and orchard in first person the water was 20–23%, because every capture re-rendered the whole mirrored scene for a sliver of river. Three changes, none of which changes what is drawn:

- **Depth-only shadow maps** (`src/shadow-maps.js`). No colour attachment and no fragment work when writing, and four comparison fetches in place of sixteen fetches and unpacks when reading (`GET_SHADOW` in `src/shader-chunks.js`). Alone: −9.3% at the spawn, −17.5% in first person, −9.8% zoomed out. It also frees the colour target, 64 MB at 4096 and 16 MB at 2048 by arithmetic. Three r180 has no setting for this. It makes a shadow map only where a light has none and binds `map.texture`, so that is where this hooks in. Rooms never rewrite their cached maps, so they gain only from the reads.
- **Casters that can reach the view** (`src/game/caster-reach.js`, wired in `src/game/shadows.js`). Alone, measured in one page: −14.1% in first person, with 500 → 259 draws; −3.2% at the spawn; nothing measurable zoomed out or at the market in first person.
- **Reflections drawn only where the surface lies** (`limitReflection` in `src/water.js`), in first person. At the market, the river's capture drew 685 × 76 of its 768 × 768 target. Alone: about −16 to −20% at the market and orchard, from 1,364 to 936 draws at the market.

Mean frame intervals on an Apple M5, headless Chrome, 1600 × 1000 CSS pixels, `?resolution=fixed`, uncapped, on the dev server. Each run took a fresh browser, revisions alternating, after a discarded warm-up. The change is the median of the rounds' own differences: four rounds on high at scale 2, three on the others. Each view's first round on high at scale 2 favoured the change least (−3.8% at the millpond, −4.2% zoomed out, −8.6% at the spawn), as the run straight after a rest does; the other three agreed within about 3%. Draws and triangles are one frame's, the last of the window, so they shift with whether a reflection capture fell on it, which is why zoomed out shows more draws. Compare them only as a rough shape.

| View (high, device scale 2) | Before ms | After ms | Change | Draws | Triangles |
| --- | --- | --- | --- | --- | --- |
| Village spawn, height 18 | 8.97 | 7.44 | −15.5% | 826 → 735 | 2.86M → 2.57M |
| Village spawn, first person | 5.73 | 4.02 | −28.9% | 500 → 264 | 1.72M → 1.06M |
| Village spawn, zoomed out to 39 | 10.45 | 9.26 | −11.4% | 873 → 1,080 | 2.37M → 2.62M |
| Market square | 4.53 | 3.96 | −12.3% | 339 → 309 | 1.25M → 1.13M |
| Market square, first person | 9.45 | 7.50 | −19.2% | 1,399 → 1,019 | 2.92M → 2.30M |
| Orchard, first person | 10.12 | 7.96 | −20.6% | 1,405 → 898 | 3.25M → 2.53M |
| Marsh boardwalk | 7.59 | 6.37 | −14.6% | 467 → 353 | 1.92M → 1.48M |
| Old wood's clearing | 6.38 | 5.16 | −18.3% | 358 → 275 | 2.06M → 1.66M |
| Millpond's bank | 6.96 | 5.83 | −15.1% | 449 → 323 | 1.81M → 1.55M |

| Other settings at the spawn | Height 18 ms | First person ms | Zoomed out ms |
| --- | --- | --- | --- |
| Balanced, scale 2 | 8.75 → 7.45 (−14.7%) | 5.10 → 3.94 (−22.6%) | 10.38 → 9.00 (−13.3%) |
| Performance, scale 2 | 7.16 → 6.13 (−14.4%) | 4.08 → 3.19 (−21.8%) | 8.36 → 7.20 (−13.4%) |
| High, scale 1 | 7.61 → 6.59 (−13.7%) | 5.02 → 3.54 (−29.4%) | 9.14 → 8.11 (−11.2%) |

| Room, inside the door (high, scale 2) | Before ms | After ms | Change |
| --- | --- | --- | --- |
| The bakery | 8.66 | 7.51 | −13.0% |
| Rosewood | 4.64 | 4.12 | −10.9% |
| The post office | 5.66 | 5.22 | −7.7% |
| Thistledown | 4.72 | 4.41 | −6.5% |
| The Drowsy Heron | 7.78 | 7.33 | −4.8% |

Every comparison of pixels is frame-locked (seeded `Math.random`, a virtual clock, a fixed frame count, read in the task that drew it) at 2000 × 1250, over 17 still views (13 outdoors, by day and at blue hour, and four rooms) and eight in first person while turning up to 0.3 radians a frame or pitched between −0.82 and +1.35. Two runs of `main` matched exactly on all 17. On the still views the mean difference is at most 0.008 levels of 255, and no pixel differs by more than 16; every view but Rosewood stays within 10. On the first-person eight the mean is at most 0.005 and the largest difference is 6. In earlier runs a few pixels differed by up to 170, all on a resident whose idle pose was a fraction of a pixel off, since it depends on how many frames streaming took. `Math.random` has to skip three's `generateUUID` in such a comparison: one more texture otherwise shifts everything seeded after it, which looked like a broad change in the rooms' ambient occlusion and the residents' poses.

What a frame was made of afterwards, one change at a time in one page, on high at scale 2, at the spawn and in first person: tree leaves and shrubs hidden −25% and −17%, MSAA off −17% and −20%, the shadow map frozen −12% and −10%, water skipped −11% and −5% (−13% at the market in first person), and coarse leaves −11% and −5%. These windows were noisier than the earlier ones, up to about ±10 points. Foliage and multisampling are the largest again.

Tried and dropped:

- **A 16-bit depth map.** No change at the spawn or in first person (+0.1%, +0.2%), and it would cost the rooms' perspective maps precision. It would halve the map's memory.
- **Skipping the shadow lookup on surfaces facing away from the sun.** The same pixels by construction, and no measurable saving.
- **A vertex array per instanced mesh.** Instanced meshes that share a geometry share a VAO in three, which makes about 700 `vertexAttribPointer` calls a frame. Giving each its own saved 2% at the spawn and under 1% in first person, on an M5 where the frame is GPU bound. It may pay better where the driver costs more, and would need a wrapper for every instanced mesh and leaf level.

Left to look at: about 156 program lookups a frame (`getProgram`, about 0.5 ms of JavaScript), where a material is shared by plain and instanced meshes. That won't move a GPU-bound frame, but it is the largest single line in a JavaScript profile.

Not measured: anything but this M5 in Chrome, including Safari, Firefox, Windows and mobile GPUs. The reads and the culling should carry over. Doing without the colour store is a tile-based GPU's saving, so an immediate-mode GPU may gain less there. Comparison samplers and depth-only framebuffers are core WebGL 2, but only Chrome has run them here.

### Thistledown, the village's bed & breakfast (2026-11-04)

A new room, so the other rooms are untouched. Frame means on an Apple M5 at the front door, three interleaved rounds each, against Rosewood at its front door in the same session:

| | Thistledown 1x | Rosewood 1x | Thistledown 2x | Rosewood 2x |
| --- | --- | --- | --- | --- |
| High | 7.86 ms | 11.06 ms | 8.25 ms | 8.21 ms |
| Balanced | 6.72 ms | 10.70 ms | 7.35 ms | 8.79 ms |
| Performance | 5.47 ms | 8.65 ms | 4.04 ms | 10.98 ms |
| Draws, high | 398 | 318 | 398 | 318 |
| Triangles, high | 0.44M | 0.51M | 0.44M | 0.51M |

Take these as the shape rather than exact figures: these runs are noisy, and Rosewood's performance row at 2x is slower than its high row. Opening the room from the village took 2.6 to 2.7 s against 4.0 to 5.0 s for Rosewood and 2.8 to 4.2 s for the bakery, on the dev server.

Outside, the cottage gains its sign and a board at the door: two label materials and two objects in `scripts/world-fingerprint.mjs`, whose colliders, lamps and ground hashes match `main` (`c9336d8`). No random stream moved.

### People with trades of their own (2026-11-04)

Every person was one body in a different coat. Each now has their own clothes, hair, hat and something in hand, on the same chunky proportions (`src/people/`). Hair, beards and straw take their colour from a per-vertex tone, so none of it adds a texture or a material.

Most of it paid for itself. A tiny part drew a 192-triangle sphere before, so a button now costs 36 and there is room for far more parts. Regional residents were the larger saving: `batchParts` only knew the colours in use when the village was built, so anyone streaming in later with a new colour never merged, at about 23 draws per pass against the village's 10. `mat` now registers every colour, and a standing figure folds its legs and bent arms into the parts that move, which makes it six meshes for anyone. Far copies were cut from already merged geometry, so their parts could not be coarsened; they are now cut first, drop trim under 9 cm tall, and the village's Mabel, Finn and Elio get them too.

Also fixed: everyone's feet floated about 7 cm above the ground, and side hair over a brim's shadow read as a dark band across the eyes from the overview. The walk gains knees and elbows, its hips ride on the back foot's toes so the feet stay down, and residents now blink and turn their heads toward you before their shoulders follow.

Per figure: 6,900–9,700 triangles against 4,400–12,600 before, and far copies 2,400–3,100 against 2,700–3,500. Building them is no slower: in Chrome, the median of seven page loads per revision, `addResident` takes 4.4–5.6 ms against 3.1–8.1 ms before, and `createLife` 69–78 ms against 77–90 ms. `tests/streaming.spec.js`'s stall test skips itself where headless frames take over 20 ms, as they did here, so that timing stands in for it.

Mean over each view's samples, the median of four interleaved rounds, on an Apple M5 in headless Chrome at 1600 × 1000 CSS pixels, device scale 2, uncapped, against `main` (`c9336d8`).

| View (high) | Before draws / triangles | After draws / triangles |
| --- | --- | --- |
| Village spawn | 851 / 2.783M | 822 / 2.788M |
| Millpond's bank | 486 / 1.886M | 462 / 1.897M |
| Orchard, first person | 1,566 / 3.153M | 1,345 / 3.145M |
| Market square | 469 / 1.269M | 359 / 1.289M |
| Market square, first person | 1,530 / 2.803M | 1,323 / 2.802M |
| The inn's forecourt | 458 / 1.262M | 351 / 1.285M |
| Marsh boardwalk | 437 / 1.670M | 398 / 1.688M |
| Old wood's clearing | 382 / 2.052M | 347 / 2.062M |
| Allotments | 597 / 2.103M | 546 / 2.123M |
| Village spawn, zoomed out to 39 (most over 8 frames, one run) | 1,146 / 2.643M | 1,128 / 2.634M |

Frame time is not resolved. Rounds of the same pair differed by +19% to −64%, and the fourth round's before run slowed badly partway through, so these runs show neither a saving nor a cost. The median change across the views was +1.6%, inside that noise. Not measured: anything but this M5, or the interior benchmark, since no room has a person in it.

### The post office (2026-11-04)

The green door on the market lane now opens a walkable room with three spaces: the public hall, the sorting office behind the counter and a back room. How it stays cheap is under [The post office](#the-post-office). Outdoors it adds only a window in the rear wall, five boxes merged into the building's existing meshes.

Counted on an Apple M5 in headless Chrome at 1600 × 1000, high quality, `?resolution=fixed`, against `main` (`c9336d8`). Outdoors, the most over twelve frames after every region had streamed in. The most over a few frames depends on which fell on a water reflection capture, and that varies by more than this change adds, so the green comes out lower than `main`. The door's quiet frames are the clean comparison: 350 draws both ways, and 108 more triangles.

| View | `main` draws / triangles | With the room draws / triangles |
| --- | --- | --- |
| The post office's door (42.1, −3.6), height 18 | 418 / 1.186M | 424 / 1.186M |
| Market square (36.5, 3.2), height 18 | 573 / 1.548M | 579 / 1.550M |
| Village spawn, height 18 | 1,048 / 3.125M | 1,044 / 3.120M |
| Room, inside the door | | 245 / 0.400M |
| Room, along the hall from the flap | | 236 / 0.397M |
| Room, facing the stove | | 237 / 0.391M |
| Room, the sorting frame | | 183 / 0.314M |
| Room, inside the door, performance quality | | 120 / 0.200M |

Mean frame intervals uncapped at device scale 2, inside each room's door: the median of three runs of two rounds, the two rooms taking turns, because another process was using the GPU throughout. The bakery's figure on high here is well above its 9.69 ms in [the comparison below](#cheaper-fragments-and-a-compact-scene-target-2026-11-04), so read these only against each other.

| Quality | The post office ms | The bakery ms |
| --- | --- | --- |
| High | 9.23 | 15.48 |
| Balanced | 8.30 | 14.24 |
| Performance | 5.32 | 8.72 |

Building the room takes about 1 s on the main thread, against about 1.4 s for the bakery, three builds of each in one page.

### The old windmill (2026-11-04)

The windmill's door opens a walkable tower with five levels joined by four ladders. It is rendered by the same chain as the other rooms. All its static parts merge to one mesh per material (stone, timber, iron, sacking, glass, lantern glass), which with the tally's slate and the spare stone's face makes eight draws per pass however much of the tower is in view, and each moving train of the machinery is one more. Nothing that moves casts into the sun's map, which renders once. Its six lanterns are a fixed set whose strength changes with the light. Its shafts of sun and flour dust are one additive draw each, skipped by the occlusion pass. Outside, the hill's one merged mesh gains three windows, about 110 triangles and no draws.

Measured on an Apple M5 at 1600 × 1000 CSS pixels with `BENCHMARK_ROUNDS=3` and a shared dev server:

| High, device scale 2 | Frame ms | Draws | Triangles |
| --- | --- | --- | --- |
| Windmill, inside the door | 9.1 | 48 | 313k |
| Windmill, looking up the well | 10.8 | 66 | 342k |
| Bakery, inside the door, same session | 16.7 | 286 | 1.23M |

### Cheaper fragments and a compact scene target (2026-11-04)

A hunt for a 10% saving, measured one suspect at a time, found most of the cost in work that drew nothing. Draw calls and triangles are unchanged; this is all fragment and resolve work.

- **Lantern range check** (`src/shader-chunks.js`). Six lanterns reaching 4 m ran a full BRDF each in every lit fragment of the frame, and added exactly nothing to nearly all of them. The largest single saving. The rooms gain too, since their lamps have a `distance`.
- **11-11-10 scene target** (`src/scene-target.js`), with no alpha to store and half the bytes per sample to resolve, in the village and the rooms. Falls back to RGBA16F.
- **No end-of-pass depth resolve.** Three resolves a multisampled target's depth by default, and nothing read it.
- **No depth on the canvas.** Only a full-screen pass reaches it.
- **Refraction resolves the surfaces' parts of the screen** (`src/water-bounds.js`). A 1 × 1 blit saved nearly what skipping the blit did, so the cost is the resolve itself, not splitting the pass in two, and it follows the area resolved.
- **One composer target.** No time saved, but about 200 MB less GPU memory at 2000 × 1250 by arithmetic (one target at 40 bytes per pixel against two at 60), with the formats above.

Mean frame intervals on an Apple M5, headless Chrome 156, 1600 × 1000 CSS pixels, `?resolution=fixed`, uncapped, against `main` (`b9e85b5`). Each run took a fresh browser, and the revisions alternated: four rounds on high at device scale 2, three on the others. The percentage is the median of the rounds' own differences, because the machine drifted by up to about 30% between rounds (the first run after a rest ran fastest, whatever its code). Every round of every row favoured the change, by 13.7% at the least.

| View (high, device scale 2) | Before ms | After ms | Change |
| --- | --- | --- | --- |
| Village spawn, height 18 | 12.00 | 8.45 | −27.8% |
| Village spawn, first person | 8.40 | 5.62 | −31.3% |
| Village spawn, zoomed out to 39 | 14.32 | 10.32 | −26.8% |
| Market square | 6.94 | 4.62 | −33.3% |
| Market square, first person | 12.27 | 9.69 | −20.3% |
| Marsh boardwalk | 10.97 | 7.49 | −31.3% |
| Millpond's bank | 9.87 | 6.94 | −29.6% |
| Old wood's clearing | 8.78 | 6.32 | −27.7% |
| Old wood's clearing, first person | 5.63 | 4.09 | −27.3% |

| Other settings at the spawn | Height 18 ms | First person ms | Zoomed out ms |
| --- | --- | --- | --- |
| Balanced, scale 2 | 12.04 → 8.60 (−28.7%) | 7.87 → 5.17 (−34.4%) | 14.38 → 10.36 (−27.5%) |
| Performance, scale 2 | 9.36 → 7.12 (−23.3%) | 5.81 → 4.21 (−26.7%) | 11.16 → 8.33 (−25.2%) |
| High, scale 1 | 10.12 → 7.59 (−24.7%) | 6.93 → 5.06 (−27.0%) | 12.04 → 9.15 (−24.0%) |

| Room, inside the door (high, scale 2) | Before ms | After ms | Change |
| --- | --- | --- | --- |
| The bakery | 11.48 | 9.69 | −15.6% |
| Rosewood | 6.86 | 5.44 | −20.7% |
| The Drowsy Heron | 10.27 | 8.79 | −14.0% |

Each change alone, three rounds on high at scale 2, spawn and first person: the range check −16.3% and −13.8%, the 11-11-10 target −7.2% and −8.9%, no depth resolve −5.8% and −4.4%, no canvas depth −5.0% and −4.6%, and per-body refraction rectangles about −4% in the overview on top of the first three. They overlap, so they do not add up.

Every comparison of pixels below is frame-locked: seeded `Math.random`, a virtual clock, a fixed frame count, and the canvas read in the task that drew it, over 18 views (15 outdoors, by day and at blue hour, and the three rooms) at 2000 × 1250. Two runs of `main` matched exactly on all 18.

- **Everything but the 11-11-10 target.** At most 30 of the 2.5 million pixels differed in any view, by one level of 255.
- **Resolving part of the screen.** With everything else equal, the final build matches a full-frame blit exactly, with no pixel different, on all 15 outdoor views, first person included.
- **With it.** Mean difference 0.38–0.55 levels outdoors and 0.49–0.75 in the rooms. At most 0.033% of pixels (in the bakery) differ by more than 4 levels. The rooms' largest difference is 8. Outdoors the largest is 120, on a handful of isolated pixels that are specks in `main` itself (`[0, 0, 0]` in foliage, say) and look right with the new format, most likely because it clamps the negative values behind them. No banding shows at 6× contrast in the first-person sky by day and at blue hour, or at 3× on the rooms' walls and the water.

Tried and dropped:

- **Probing the shadow filter.** Six of `PCFSoftShadowMap`'s sixteen taps first, and the rest only when they disagree, saved 2.5–4%, but moved up to 0.9% of pixels by more than 4 levels, in the finest dappling under trees. A shadow's straight edge always reaches a corner of the filter's footprint, but a detail smaller than the footprint can slip between the taps. Single-tap shadows, as an upper bound, saved 11% at the spawn and 3% in first person.
- **Discarding depth** on the shadow map and reflection targets after their passes with `invalidateFramebuffer`. No measurable saving.

Not measured: anything but this M5, including Windows and mobile GPUs. The range check and the resolve savings should carry over, but an immediate-mode GPU pays differently for bandwidth, so the format's share may differ there.

### The Drowsy Heron on the map (2026-11-03)

The inn joins the map north of the market square, and its door opens a walkable room with two storeys and a balcony. Its outside is `exteriorSections` from the study's own design, built lean in `src/regions/heron.js`: flat colours merged into one vertex-coloured structure and one of trim, about 2,350 two-face tiles (four triangles each) in one instanced mesh, the village's glass, and only the brick and herringbone painted, at 1024 and 512. Nothing inside is built. One job runs a section per slice, none over about 30 ms on this machine; each merges what it made, so the last merge joins only a few long pieces.

- **Shadows.** Only the structure and the walls cast: the tiles and trim add nothing to the shadow pass, because the roof slabs and walls already throw the same shape.
- **Zoomed far out.** The trim (every part under 1.6 m across, which is most studs, all balusters, cames and plants) and the tiles hide from height 30 (`far`), leaving the walls and bare roof slabs, about 10,000 triangles. Nothing there casts a shadow.
- **The site.** It stands where the village's own views do not reach it: from the spawn, height 18 counts exactly what `main` does. A first site south of the square put its bounding sphere in that view, over the 3.2M budget, and showed the overview only its back, since the camera looks in from the south-east.
- **The room.** Rendered by the same chain as the bakery. Its sun and fire shadow maps stay cached, and its seven point lights are fixed for the visit.

`node scripts/world-fingerprint.mjs` against `main` (`154c295`) matches on the scene, animations, chunks, lamps, interactables and textures; only `colliders` and `ground` (the planting grid) differ, by the inn's own footing.

Counted on an Apple M5 in headless Chrome at 1600 × 1000, high quality, `?resolution=fixed`, the most over the frames counted, against the same revision without the inn. The first three rows include a water reflection where one fell in the sample.

| View | Before draws / triangles | With the inn draws / triangles |
| --- | --- | --- |
| Village spawn (−2.8, 6.2), height 18 | 996 / 3.119M | 996 / 3.119M |
| Village spawn, height 39 | 1,079 / 2.638M | 1,080 / 2.636M |
| Market square (36.5, 3.2), height 18 | 321 / 1.004M | 375 / 1.081M |
| Forecourt (35, −8.2), height 18 | | 444 / 1.191M |
| Room, inside the door | | 262 / 1.158M |
| Room, by the hearth | | 294 / 1.096M |
| Room, the loft | | 299 / 1.172M |

Mean frame intervals uncapped, at device scale 1 and 2 (pixel ratio 1.25): forecourt 4.8 and 6.3 ms, inside the door 5.7 and 7.0 ms, by the hearth 4.8 and 6.1 ms. `npm run benchmark` measures it as "high, heron" and "high, heron, first person"; `--ablate` adds it at height 30.

### The Drowsy Heron study (2026-11-03)

A separate page (`/pub-study.html`), so the game's frame is unchanged: the only code the two share and this touched is the rooms' occlusion pass, moved as it was from `src/interior.js` to `src/interior-ao.js`. The building merges to about 250 meshes in three parts; its roof is about 5,800 clay tiles, in two instanced meshes (the main roofs and the kitchen). Its sun and fire shadow maps render only when the cutaway changes, and its seven point lights are a fixed set, so blue hour compiles nothing. Occlusion runs only while the eye is indoors or a cutaway is up.

Apple M5, headless Chrome, 1600 × 1000 CSS pixels, uncapped, with the desktop app also on the GPU: mean frame interval over 2.5 s, at pixel ratio 1 and at device scale 2 (capped to 1.25, as the village is).

| View | Draws / triangles | Scale 1 ms | Scale 2 ms |
| --- | --- | --- | --- |
| From the street | 289 / 0.66M | 10.7 | 13.5 |
| The great room | 362 / 1.28M | 12.6 | 17.1 |
| The bar | 231 / 1.20M | 11.4 | 16.0 |
| The sleeping loft | 293 / 1.23M | 13.1 | 18.1 |

The scale 1 column was taken at a pixel ratio of 1 and is unaffected by the cap; the triangles indoors are about twice the outdoor count because the occlusion pass draws the room again.

### Allotments (2026-11-03)

The map expansion's last region. South of the kitchen garden, between the open fields and the marsh, a flat fenced square of eight raised beds on the fields' own grass (no ground box, like the market lane): a gravel path from the garden road to a potting shed, a cross path through the east and west gates, cold frames, compost bays, a water butt, a noticeboard, a wheelbarrow and a scarecrow. Four beds are the neighbours' (cabbages, sunflowers, potatoes, rhubarb); four are to let, and the player rents, sows, waters and harvests carrots, lettuces, runner beans and pumpkins there. Basil, the allotment keeper, joins by the shed through `life.addResident`. The layout, colliders and grass mask load with the village from `src/regions/allotments-layout.js`; five jobs stream in from `src/regions/allotments.js` (the paths, the west and east halves, the rentable beds' crops, and Basil). Nothing there goes into the water's captures.

- **Crops.** Each rentable bed's crop is one instanced mesh, at full size when it is added (its bounding sphere is computed then), scaled by growth afterwards, and drawn only while something grows there: `count` drops to 0 rather than toggling `visible`, which the detail system owns. The neighbours' crops are one merged mesh. Both hide zoomed far out (`far`), and every structure drops its shadow there (`fineShadow`).
- **Residents zoomed far out.** From height 30, where the detail system turns fine shadows off, each region's resident (Rowan, Hazel, Bram, Wren and Basil) draws as one merged, vertex-coloured copy of its body in its resting pose, instead of about 23 jointed batches (`farFigure` in `src/life.js`). The copy rebuilds spheres and cylinders with at most 8 segments and leaves out parts under 4 cm across, so it counts about 3,400 triangles against the figure's 5,200. The village's own people are unchanged. This took about 40 draws off the village at the cap, which Rosewood's yard had put 20 over the test's 1,100.
- **The village.** The allotments stay out of the village scatter's colliders, and the village's views gain only what they see of the region.

Counted in the cloud container (SwiftShader, so no timings) at 1200 × 750, high quality, `?resolution=fixed`, with the frame-locked probe, against `main` (`137a491`), with a fresh save (no beds rented) unless it says otherwise. Each cell is the most over the frames counted; the brackets give a frame without a water reflection where that differs.

| View | `main` draws / triangles | Allotments draws / triangles |
| --- | --- | --- |
| Village spawn (−2.8, 6.2), height 39 | 1,120 / 2.633M (904 / 2.38M) | 1,079 / 2.638M (862 / 2.38M) |
| Village spawn, height 18 | 969 / 3.10M | 996 / 3.12M |
| Village's south-west edge (−12, 18), height 18 | 647 / 2.55M | 702 / 2.58M |
| Cross path (−6.5, 28.6), height 18 | 555 / 2.20M (empty field) | 618 / 2.23M |
| Cross path, height 30 | 792 / 1.93M | 786 / 1.94M |
| Cross path, height 18, every bed growing | | 616 / 2.27M |
| First person at the east gate (−2.5, 28.6), facing in | 400 / 1.10M | 453 / 1.13M |
| First person by the carrots (−12.6, 24), facing the village | 1,285 / 2.64M | 1,315 / 2.66M |

`tests/performance.spec.js` holds the cross path under 1,000 draws and 2.5M triangles at heights 18 and 30 with every bed growing, and the village's edge facing the allotments with the other edges. `npm run benchmark` measures it as "high, allotments" and "high, allotments, first person"; `--ablate` adds it at height 30.

### Old wood (2026-11-03)

Phase 5's third region. West of the wildflower meadow, from the village's edge to the map's rim and between the orchard hill and the south-west fields, a strip of woodland on a gently rolling floor (never more than about a metre, level in the clearing and flat at the village's edge): three earth trails, 64 oaks and amber beeches (16 of them young trees between the crowns), the great oak, a mossy clearing with a fairy ring whose mushrooms glow at blue hour, a hollow log, stumps and fallen branches, ferns, toadstools, a fingerpost, soft shafts of sunlight, and patches of seven woodland flowers that the player presses into the journal. Rowan, who forages here, joins at her stump table through `life.addResident`. The wood's shape, heights, trees, colliders and grass mask load with the village from `src/regions/wood-layout.js`; fourteen jobs stream in from `src/regions/wood.js` (the floor, six stands of trees and the great oak, the logs, stumps and Rowan's table, the ferns, the mushrooms and fairy ring, the flowers, the light shafts, and Rowan).

- **Trees.** Built a limb per slice into one bark mesh, one shell mesh, one instanced leaf mesh and one distant-crown mesh per stand, each stand one level of detail. Every stand but the great oak draws the coarse blade even up close: twice a fine leaf's area for half its triangles, so half as many leaves cover a crown. A first draft with fine blades added about 1M triangles at the wood's overview. (The shells and leaves were reworked the same day; see "Old wood crowns" below.)
- **Floor and small scenery.** One 0.4 m grid with vertex-coloured moss, litter and trails, like the orchard's. Along the meadow and the fields to the north and south, the floor's moss and litter fade into the lawn over a few metres, across a border that wanders in and out (`woodFloor` in `src/regions/wood-layout.js`), and the open country's grass thins out across the same band, since scattered blades deeper in read as spikes. Ferns, flowers and toadstools only take shadows, and split into one instanced mesh per chunk (`splitByChunk` in `src/regions/kit.js`): built as one mesh each across the wood, their bounding spheres reached into the village green's view, which drew all of them without seeing any. The six tree stands stay six for the same reason: merged into two, they put the green 46,000 triangles over its 3.2M.
- **Zoom cap.** Zoomed far out (from height 30), the ferns, toadstools, flowers and light shafts hide and the logs, stumps and Rowan's table stop casting shadows, through the `far` and `fineShadow` options of `world.addStreamed`; the trees take the coarse leaves and their shells hide with the village trees' ground detail. The wood is in view from the village at the cap, where it still adds about 50 draws and 107,000 triangles, leaving that test (1,100 draws and 2.65M) about 5 draws and 25,000 triangles of room on the frames that render a reflection.
- **Light shafts.** Six open tubes along the sun's direction in one additive mesh, a small shader of their own, faded out by blue hour. The wood overview compiles 74–75 shader programs against `main`'s 72 there.
- **The village.** Every region after the orchard's stays out of the village scatter's colliders (`laterSet` in `src/world.js`), so the village's random stream is unchanged; its scene fingerprint matches `main`'s except the open country's grass, which gains the wood's notch.

Counted in the cloud container (SwiftShader, so no timings) at 1200 × 750, high quality, `?resolution=fixed`, with the frame-locked probe, against `main` (`822ef31`). The height 39 rows are frames that render a water reflection.

| View | `main` draws / triangles | Old wood draws / triangles |
| --- | --- | --- |
| Clearing (−35.5, 0), height 18 | 271 / 1.69M (empty field) | 368 / 1.93M |
| Clearing, height 30 | 449 / 1.57M | 497 / 1.67M |
| Clearing, height 39 | 749 / 1.93M | 798 / 2.04M |
| Trail by Rowan's table (−31.5, 2.5), height 18 | 353 / 1.81M | 448 / 2.06M |
| Village spawn (−2.8, 6.2), height 18 | 778 / 2.77M | 791 / 2.82M |
| Village spawn, height 39 | 1,046 / 2.52M | 1,095 / 2.62M |
| Village's west edge (−21, 2), height 18 | 592 / 2.64M | 673 / 2.87M |
| First person by Rowan's table (−30.4, 3.6), facing the clearing | 212 / 0.72M | 285 / 0.96M |
| First person on the trail from the meadow (−24.6, 5.1) | 225 / 0.75M | 327 / 0.96M |
| First person by the great oak (−35.8, −5.2) | 180 / 0.54M | 243 / 0.73M |
| First person in the clearing at blue hour | 181 / 0.65M | 240 / 0.83M |

In `tests/performance.spec.js`'s own run on an M5 (1600 × 1000, the most over six frames), the village's green counted 942 draws and 3.05M triangles against `main`'s 929 and 3.00M, the edge facing the wood 673 and 2.87M, and the north-west edge by the orchard 552 and 2.59M against 530 and 2.48M. The test holds the benchmark's wood viewpoint, the clearing (−35.5, 0), under 1,000 draws and 2.5M triangles at heights 18 and 30, and the village's edge facing the wood with the other edges. `npm run benchmark` measures it as "high, wood" and "high, wood, first person"; `--ablate` adds the wood at height 30. On the M5 at 60 fps, before the small scenery split, those measured 355 draws, 1.93M triangles and 2.0 ms; 199, 725k and 2.5 ms; and 519, 1.71M and 3.5 ms.

### Old wood crowns (2026-11-03)

The wood's crowns read as smooth balls with leaves scattered round them: each leaf cluster sat on a shell at 0.8 of its radius in 1.3 times the leaves' colour, and its 30 coarse blades stood out radially from it, so from above most showed an edge or a tip. Now, in `src/regions/wood.js`:

- **Leaves lie on the crown.** Each leaf lies over the cluster's surface like a shingle (`shingle`): face out, tip drooping roughly downhill and lifted 10–40° off the crown, so from above it shows its whole face. They cover the top and flanks down to 0.72 of the radius below the centre (the great oak's, which walkers stand under, all the way round), between 0.68 and 1.04 of the radius out.
- **A leaf-shaped blade.** The coarse blade, a rhombus, reads as a square lying face up; the wood draws a copy reshaped as a kite (`kite`), broadest a third of the way up and narrower, with the same four triangles, 10% larger.
- **Twice the leaves up close, the same zoomed out.** 60 leaves a cluster instead of 30. The leaves are ordered every fourth first, and `trees.adopt()` takes a `far` share: at the coarse level (above height 24) the wood draws a quarter of them, as many as it drew before, so heights 27 to 39, where the zoom-cap budget is tight, count exactly what `main` does.
- **Shade, not balls.** The shells sit at 0.56 of the radius in 0.6 times the leaves' colour, squat underneath (`stretch` 0.75), and `crownShells` takes a `rough` amount: broader lumps, a mottled colour, and normals turned mostly upward, so a shell takes the light evenly instead of shading round like a ball. Every other caller passes no `rough` and is unchanged.

Counted in the cloud container (SwiftShader) at 1200 × 750, high quality, `?resolution=fixed`, with a frame-locked probe, against `main` (`7ccb6f7`):

| View | `main` draws / triangles | Crowns draws / triangles |
| --- | --- | --- |
| Wood by the trail (−30, 6), height 18 | 447 / 2.08M | 447 / 2.19M |
| Same, height 10 | 286 / 1.45M | 286 / 1.55M |
| Clearing (−35.5, 0), height 24 | 534 / 2.26M | 534 / 2.37M |
| Clearing, heights 27 and 30 | 645 / 1.90M; 481 / 1.63M | the same |
| Village spawn (−3, 5), height 18 | 812 / 2.90M | 812 / 2.94M |
| Village spawn, height 39 | 877 / 2.36M | the same |
| First person by Rowan's table (−31.5, 2.5), facing the village | 1,505 / 3.01M | 1,505 / 3.08M |

Up close the wood's leaves come to about 115,000 more triangles (half of them in the shadow pass); no draws are added.

### Zoom detail (2026-11-02)

Phase 6 of the map expansion: the overview's zoom cap returns from 30 to 39. The plan feared that at height 39 the larger map would put about twice the village's content on screen. Measured, it holds less than that, because the overview's camera clamp keeps the village in the frame and the regions around it are sparser, but it still costs more than the village did: with the marsh in, `main` at 39 counts up to 1,254 draws and 3.07M triangles, against 856–1,104 draws and 2.11–2.41M triangles for the village at 39 before the map grew. Three levels of detail, chosen in `src/game/detail.js`, bring it back under that:

- **Coarse shrub leaves** above height 24, with the trees' coarse leaves (see [Work reduction](#work-reduction-in-the-current-build)): about −240,000 triangles at 39, and the same at every view from 24 to 30 that was already allowed.
- **Far detail** from height 30 (above 27): the brook's pebbles, its banks' shingle and grass tufts, and the fallen leaves, moss and hollows at every tree's foot hide (`FAR_HIDDEN` in `src/bake.js`, `trees.setGroundDetail`); the people and animals stop casting shadows and keep their soft contact shadows (`life.setCastShadows`); and the reeds, cattails and the shrubs' stems and blossoms stop casting shadows, which at 39 are lines a pixel wide (`FINE_CASTERS`). Together about −500,000 triangles and −250 draws at 39. This first started above 30, leaving the old cap's views as they were, but the full suite on an M5 showed the marsh's height 30 view over its budget once the zoom snapped there: under reduced motion the zoom used to ease, so the test had sampled on the way out. Settled at 30 with every region in, that view peaks at 1,157 draws and 2.57M triangles on `main` and with zoom detail alike, against its 1,000 and 2.5M; starting the far detail at 30 brings it to 910 draws and 2.12M. Hiding the meadow's grass blades and blossoms as well was tried and dropped: at 39 the lawn lost its speckle and looked flat, for about 190,000 triangles.
- **Nothing new to compile.** Each level hides meshes, turns off shadow casting, or swaps to a geometry the shrubs share, so zooming compiles no program.

Counted in the cloud container (SwiftShader, so no timings) at 1200 × 750, high quality, `?resolution=fixed`, frame-locked, against `main` (`7e38f0f`, with the marsh) with the cap lifted for the comparison. Counts include a water reflection on the frames that render one.

| View | `main` draws / triangles | Zoom detail draws / triangles |
| --- | --- | --- |
| Spawn, height 18 | 766 / 2.83M | 766 / 2.83M (identical pixels) |
| Spawn, height 30 | 996 / 2.80M | 738 / 2.09M |
| Spawn, height 39 | 1,079 / 3.00M | 790 / 2.27M |
| Village centre (0, −4), height 39 | 1,062 / 2.94M | 776 / 2.21M |
| Marsh boardwalk (7.8, 31.2), height 30 | 840 / 2.39M | 609 / 1.75M |
| Marsh boardwalk, height 39 | 1,241 / 3.07M | 947 / 2.32M |
| Millpond bank, height 39 | 1,254 / 3.07M | 957 / 2.30M |
| Orchard bench, height 39 | 766 / 2.51M | 523 / 1.83M |
| Market square, height 39 | 934 / 2.49M | 673 / 1.84M |
| Fields (−36, 30), height 39 | 746 / 2.32M | 520 / 1.76M |

In `tests/performance.spec.js`'s own run at 1600 × 1000 (the most over six frames, reflection frames included, with every region streamed in), the village at 39 counts 1,019 draws and 2.54M triangles: under the old village's draws at 39 and within 5% of its triangles. The test zooms the village out to the cap and checks that the far detail is hidden, that the view stays under 1,100 draws and 2.65M triangles, and that zooming back in to 27 brings every pebble and fallen leaf back; `tests/detail.spec.js` (`@logic`) checks that zooming out only ever coarsens the view, that the default view keeps its fine detail, and that the coarse shrub leaf keeps every leaf and its outline at a third of the triangles.

On the Apple M5 (`npm run benchmark -- <label> --ablate` at device scale 2, uncapped, two rounds, on mains power, one revision after another with nothing else on the GPU), the zoomed-out row at 39 measured 17.5 ms mean and 37 ms p95 with 859 draws and 2.24M triangles, against 19.2 ms, 35 ms, 1,071 and 2.91M for `main` at its cap of 30, and 20.2 ms, 36 ms, 1,148 and 2.98M for `main` with the cap lifted to 39. That run measured before the far detail moved down to 30. The machine ran every row slower that day than when the 9.3 ms row above was taken (the default view's "high" row ranged 12.5–17.5 ms across the three revisions, against 8.8 ms in October), and the first revision after a rest ran fastest whatever its code, so read the mean as no slower than `main` at its old cap rather than as a saving; the draws and triangles are the firm result. At the default height the frame's work is unchanged. In first person, shrubs beyond 18 m now take the coarse leaf as trees do, for 4–10% fewer triangles (the orchard's first-person view 3.26M → 2.96M, the market's 3.03M → 2.80M) at the same draws.

### Willow marsh (2026-11-02)

Phase 5's second region. South of the village the brook runs on under a third footbridge into a shallow mere with two reedy islands, a boardwalk on stilts across its western shallows, a little bird hide with a turf roof on the south bank, a bench, four weeping willows, a heron that wades and strikes, lily pads, loosestrife and iris, and fireflies at blue hour. Wren, who watches birds by the bench, joins through `life.addResident`. The marsh's shape, heights, decks, colliders and grass mask load with the village from `src/regions/marsh-layout.js`; eleven jobs stream in from `src/regions/marsh.js` (the ground, the water, the crossings, the hide and bench, a job of willows on each bank, the reeds, the lilies and flowers, the heron, the fireflies, and Wren).

- **Water.** One more water body, `marsh`, with its own 120 × 90 grid (see [the water notes](water.md)). Its seam with the village brook hides under the new footbridge. It reflects every second frame, like the millpond. Bodies now count as in view by their surface's flat box rather than its bounding sphere: the marsh's sphere reached past the village's south edge, so from the green it simulated and captured a reflection of the whole scene while out of sight.
- **Willows.** Each is its own job and its own wood, leaves and distant crown, so the two by the village's south edge cull apart from those across the mere. Built as instanced grounded leaves (about 2,300 a tree), with distant crowns for first person beyond 40 m. They have no shade shells inside the crowns: through a willow's thin curtains these show as dark balls.
- **Reeds.** The village's reed builder now takes its segment counts, so each of the marsh's reeds uses about half a village reed's triangles (82k for all of them), and they build twelve plants per slice. They batch in 5 m squares (the builder's `cell`), not the village's 7 m bands along the brook, so batches out of view, and their shadows, cull.
- **Fireflies.** One instanced mesh of 80 small icosahedra in an additive basic material, hidden until blue hour. The heron's body and neck are two meshes. The marsh overview compiles 71 shader programs against `main`'s 67 there.
- **The village.** The scatter still tests the colliders it always had, so the village's random stream is unchanged. Its field grass gives way where the marsh ground begins, and the brook's south piece now stops at the new footbridge.

Counted in the cloud container (SwiftShader, so no timings) at 1200 × 750, high quality, `?resolution=fixed`, with the frame-locked probe, against `main` (`db3b858`):

| View | `main` draws / triangles | Willow marsh draws / triangles |
| --- | --- | --- |
| Marsh overview from the east trail (22.9, 29.2), height 18 | 304 / 1.28M (empty field) | 413 / 1.77M |
| Marsh overview, height 30 | 369 / 1.46M | 465 / 1.97M |
| Village's south edge (10, 18), height 18 | 710 / 2.22M | 770 / 2.65M |
| First person on the boardwalk (7.1, 29.6) | 257 / 0.68M | 395 / 1.23M |
| First person by the hide (11, 34.4), facing the village | 705 / 1.67M | 829 / 2.23M |
| First person on the boardwalk at blue hour | 323 / 0.94M | 449 / 1.50M |

At the green with every region streamed in (frame-locked, the same frames), the marsh first raised the peak from 2.77M to 3.31M triangles while none of it was in view; the visibility and batching changes above bring it to 3.00M, on the frames that capture a water reflection, and the others to 2.74–2.77M. The inside of the village's south edge peaks at 2.79M, its other edges at 2.62M or less, and the marsh's benchmark viewpoint at 507 draws and 1.96M triangles.

### Market lane (2026-11-02)

Phase 5 of the map expansion. A gravel lane leaves the mill road just east of the village's bridge and runs east to the map's rim, through a market square with four stalls under striped awnings and bunting, past the Copper Kettle tea room and the post office, to a signpost, a parked cart and hedgerows where it leaves the map. A second footbridge crosses the brook south of the first, with paths to the square and to the kitchen gardens' road. The lane is flat and has no ground mesh of its own: its shape, colliders, decks and grass mask load with the village from `src/regions/market-layout.js`, and everything else streams in from `src/regions/market.js` (seven jobs: the gravel, the footbridge, the tea room, the post office, the stalls with bunting, lamps and shrubs, the lane's end, and the residents Hazel and Bram, who join through `life.addResident`).

- **Draws.** Each piece is one vertex-coloured mesh with one shared material, plus one mesh on the village's lamp glass for its windows, paper lanterns and lamps (so they glow at blue hour) and a painted sign or two. The gravel is one mesh in the village paths' material. No new shader programs.
- **Lamps.** The lane's three lamps join the fixed pool of six point lights through `world.addLamps`; the pool still moves to the lamps nearest the view.
- **The village.** The paths that reach into the village clear its grass after the scatter, and the scatter itself still tests the colliders it always had (the brook in one piece, no footbridge), so the village's random stream is unchanged. A frame-locked comparison against `main` shows identical pixels at spawn and on the orchard hill; elsewhere only the new gravel and footbridge differ.

Counted in the cloud container (SwiftShader, so no timings) at 1200 × 750, high quality, `?resolution=fixed`, against `main` (`5c01565`):

| View | `main` draws / triangles | Market lane draws / triangles |
| --- | --- | --- |
| Village overview at spawn, height 18 | 753 / 2.58M | 757 / 2.60M |
| Market square (33.5, 3), height 18 | 437 / 1.50M (empty field) | 541 / 1.56M |
| Market square, height 30 | 630 / 1.77M | 732 / 1.82M |
| First person in the square, facing west along the lane | 1,208 / 2.62M | 1,307 / 2.65M |

### Orchard hill (2026-11-01)

Phase 4 of the map expansion. A hill about 3.6 m high rises north-west of the village (`src/regions/orchard-layout.js`: its height, path, trees, hives, colliders and grass mask load with the village); its slopes reach the lawn again before the village, the millpond's ground and the map's rim. A path climbs from the cottage lane to a stone windmill on the summit, past a bench that looks back over the village. Ten apple and six pear trees stand on the south and east slopes, three beehives on the west. Everything streams in after the village from `src/regions/orchard.js` (six jobs: the hill's ground, each kind's trees, the windmill with hives and bench, the bees, the clover and wildflowers).

- **Draws.** The hill's ground is one 11,000-triangle mesh that tints the open country's grass texture, warmer up the slope and turned toward or away from the sun so its shape reads from above. Each kind of tree is five meshes: bark, the shade inside the crowns (castShadow off), leaves (one instanced mesh in the village's blade, about 9,200 apple and 4,800 pear leaves), the distant crowns (first person only) and fruit. The windmill, hives, bench and gateposts share one vertex-coloured mesh; the sails, bees and flowers are one draw each. Since the windmill's exterior rework (2026-11-08, `src/regions/orchard-windmill.js`) the windmill adds its glass (one draw, no shadow) and a detail mesh (coursed stones over a plain shell, ironwork, rails, about 4,400 triangles) that the overview hides zoomed far out; at the zoom cap it added no draws and about 13k triangles in the container.
- **Wind on the hill.** The village's wind shader counts each leaf's shelter from y = 0, which on the hill would let every leaf sway fully. Orchard leaves use `trees.materials.grounded()`, the same shader with a per-instance `groundLift`; the same uniform lets a shaken tree's leaves tremble. These are the orchard's only new programs (leaf and leaf depth).
- **Distant crowns.** In first person, any tree, village or orchard, whose canopy centre is more than 40 m away draws its crown shells instead of leaves (see [Work reduction](#work-reduction-in-the-current-build)). From the bench looking over the village, that takes draws below `main`'s at the same spot despite the orchard in view.
- **Shadows.** The overview's shadow ceiling now counts only the ground under the view, so the hill does not coarsen shadows elsewhere; the reference box keeps the flat village's 9.5 m ceiling, and first person's box rises with the ground under the eye. Chunk bounds include their tallest ground.
- **Camera.** The overview's target rises with the ground under the player, so the player stays framed on the hill.

Counted in the cloud container (SwiftShader, so no timings) at 1200 × 750, high quality, `?resolution=fixed`, against `main` (`46d7f90`):

| View | `main` draws / triangles | Orchard draws / triangles |
| --- | --- | --- |
| Village overview at spawn, height 18 | 739 / 2.52M | 728 / 2.50M |
| First person at spawn, facing the hill | 724 / 2.24M | 754 / 2.46M |
| Orchard overview by the bench (−21, −27.6), height 18 | 392 / 1.77M (empty field) | 349 / 2.00M |
| Orchard overview, height 30 | | 568 / 2.11M |
| First person by the bench, facing the village | 1,217 / 2.61M | 1,189 / 2.91M |

### Millpond (2026-11-01)

Phase 3 of the map expansion. The brook now runs on past the village's north edge, under a footbridge, to a stone weir; above the weir it widens into a still pond about 17 × 11 m with a fishing jetty, a boathouse, a moored boat, reeds and lilies. Everything streams in after the village from `src/regions/millpond.js` (six jobs: banks and bed, water and cascade, structures, stones, lilies, reeds), plus the fishing float. The pond's shape, its banks and bed as terrain data (about half a metre of bank, the first heights outside the flat village), its colliders and the jetty's and footbridge's decks load with the village from `src/regions/millpond-layout.js`.

- **Water.** Two new bodies instead of extending the village brook's 64 × 640 grid: the pond (112 × 78 cells of about 16 cm, closed edges, a third of the brook's reflection rate) and the 3.1 m of brook between the weir and the village (64 × 48, the village brook's cell size). `addBody` gained per-body `grid`, `segments`, `shore`, `ramp`, `openEnds` and `reflectionEvery` (see [docs/water.md](water.md#adding-another-pool)). The new surfaces use the existing water program.
- **Draws.** The banks and bed are one 25,000-triangle mesh that tints the open country's grass texture, so it meets the fields without a seam; the weir, footbridge, jetty, boathouse, boat and bench share one vertex-coloured mesh. Shore stones, lily pads and lily flowers are one instanced mesh each; the reeds use the village's reed builder.

Counted in the cloud container (SwiftShader, so no timings) at 1200 × 750, high quality, `?resolution=fixed`:

| View | Draw calls | Triangles |
| --- | --- | --- |
| Pond overview, player at (9, −25), height 18 | 744 | 2.44M |
| Pond overview, height 30 | 669 | 1.85M |

### Streaming and distance limits (2026-10-31)

Phase 2 of the map expansion: the map grows to 96 × 84 m (`WORLD.ground`), four times the village's area, with the village unchanged in the middle (`WORLD.village`) and open, empty fields around it. The walk box, camera clamp, route grid, plantable area and shadow extent follow the new rim; the overview follows the player out to it. The brook still ends at the village's edge, against a grass bank. The fields' grass top is one surface with the village cut out, so no seams cross it.

- **Streaming.** The village still builds before the loading screen lifts. After it, `src/regions/outskirts.js` loads with `import()` and hands 16 grass patches, one per chunk around the village (about 600–850 blades each, from `chunkRandom`), to the streamer in `src/streaming.js`, which builds the nearest for 4 ms of each frame and adds each patch once `compileAsync` reports its shaders ready, one patch per frame. Shaders compile for the composer's render target the scene is drawn into: compiled for the screen, the patches built a program they never used, in a 60–80 ms long task. The patches share the village's grass material, so no new program is compiled at all. The 139 × 117 route grid streams in the same way instead of being sampled on the first click; a click before it finishes completes it. Patches are left out of the brook's reflection captures.
- **Zoom cap.** The overview stops zooming out at height 30 instead of 39 until zoom-based detail reduction exists. (Lifted back to 39 with [zoom detail](#zoom-detail-2026-11-02).)
- **First-person distance.** The fog is now linear: near 0 and far 693 m in the overview, whose quadratic onset matches the old exponential haze (density 0.0025) within half a percent over the overview's depths, and 30–70 m in first person, whose far plane drops from 160 to 72 m. Below the horizon the sky turns to the fog's colour, so the meadow fades into it without an edge. Grass, blossoms and pebbles whose parts lie wholly beyond 30 m are hidden in first person.
- **Shadows.** Sizes are fractions of the village's light-space extent rather than the map's, from 0.32 to about twice it, so no texel changed. First person fits its 4096 map to a village-sized box 10 m ahead of the eye instead of the whole map.

Counted in the cloud container (SwiftShader, so no timings) at 1600 × 1000, high quality, `?resolution=fixed`, against `main` at `b0319de`. Ranges are over five consecutive frames.

| View | Draw calls before → after | Triangles before → after |
| --- | --- | --- |
| Default overview at spawn (height 18) | 714–866 → 738–890 | 2.43–2.64M → 2.46–2.66M |
| Zoomed out as far as allowed (39 → 30) | 856–1,104 → 876–1,115 | 2.11–2.41M → 2.14–2.43M |
| First person at spawn | 742–745 → 758–761 | 1.87M → 1.88M |
| First person on the bridge, facing east | 967–970 → 985–988 | 2.29–2.31M → 2.30–2.32M |
| First person at the village's west edge, facing east | 1,136–1,140 → 1,154–1,158 | 2.56–2.57M → 2.56–2.57M |
| Fields at (−36, −30), height 18 | (no ground there before) → 208 | → 1.09M |
| Fields at (−36, −30), height 30 | → 455 | → 1.49M |
| First person in the fields at (−44, 3), facing the village | 1,243 (160 m far plane) → 1,170 | 2.59M → 2.32M |
| First person in the fields at (−30, 3), facing west | 294 → 212 | 0.85M → 0.68M |

Views of the village gain 1–3% draws and up to 1% triangles, all from the fields now drawn where the view used to show the void past the soil rim; screenshots of the default and first-person views differ from `main` only there. Views of the empty fields cost a quarter to a half of a village view. Shader programs rose by one (63 → 64 in the overview) and geometries by eight. The overview's fog change leaves village pixels within 8 levels of `main`.

### Chunked world groundwork (2026-10-31)

Groundwork for the larger map, with no new content. `src/world-layout.js` now holds the world's bounds (walk box, camera clamp, shadow extent, plantable area), the 16 × 14 m chunk grid, the region table behind the location label, and a flat one-sample-per-metre terrain field that residents, animals, flowers, effects, contact shadows, trees, shrubs, grass and the click-to-move ray all read. The static bake groups by chunk, material and shadow role, gives plain coloured materials one shared vertex-coloured material per finish, and folds batches under 4,000 triangles into a neighbouring chunk's; that took the village from 50 map-wide batches to 26 chunk batches. The 11 instanced meshes of grass, blossoms, cobbles, pebbles, riverbank detail and shrubs became 33 per-chunk meshes, so the village has 71 static scenery objects instead of 73, each culled on its own. Planted flowers are keyed by id, glowing materials are registered per chunk, and animations other than wind, reeds and dust run only for chunks inside the view or the sun's shadow frustum. The shadow camera's near and far planes now span the world's receivers along the light (about 11.7 to 59.2 m instead of 1 to 85 m), with the depth bias held at the same 1.26 cm.

Counted in the cloud container (SwiftShader, so no timings) at 1600 × 1000, high quality, `?resolution=fixed`, against `main` at `34bfea7`. Ranges are over five consecutive frames, because the reflection capture alternates between pools.

| View | Draw calls before → after | Triangles before → after |
| --- | --- | --- |
| Default overview at spawn (height 18) | 737–900 → 708–863 | 2.57–2.70M → 2.39–2.60M |
| Zoomed out (height 39) | 882–1,131 → 855–1,103 | 2.23–2.44M → 2.11–2.41M |
| Overview at the mill (17, 1) | 649–896 → 622–866 | 2.27–2.47M → 2.04–2.35M |
| First person at spawn | 669–686 → 629–646 | 2.07–2.08M → 1.83M |
| First person on the bridge | 512 → 499 | 2.00M → 1.68M |

Shader programs fell from 64–67 to 62–65 and geometries from 302–335 to 278–311. Screenshots at each view match `main`; at most 0.19% of pixels differ by more than 8 levels, all on characters caught at another point of their idle animation. `createWorld` took a median of 1,805 ms before and 1,679 ms after over five fresh loads each in the container, so startup is unchanged within its noise.

### Kitchen garden (2026-10-31)

The fenced kitchen garden moved into `src/garden.js` and gained mixed vegetables, a cutting border, a rose arch, a scarecrow and props. Plants share one vertex-coloured material and painted props another; timber reuses the village's wood, dark wood, trim and path materials, so the bake gains two batches. The garden's static geometry grew from about 6,000 to 33,000 triangles. Counts only, measured in a GPU-less container with SwiftShader at 1200 × 750, high quality, against `529e708`; frame times there are not meaningful.

| View                   | Draw calls before → after | Triangles before → after |
| ---------------------- | ------------------------- | ------------------------ |
| Default (spawn)        | 1,077 → 1,079             | 2.787M → 2.836M          |
| Garden framed, zoomed in | 515 → 517               | 1.975M → 2.025M          |

### Route grid and lantern pool (2026-10-31)

`findPath` used to re-check every collider for each cell it visited, sort its open list on every step and stop after 5,000 steps. It now samples the 65 × 53 route grid's walkability once, on the first click (about 3,400 `blocked` calls), and searches with a binary heap and no step cap. From spawn in headless Chromium: a route to the far bank at (19, −2.5) took 3.2 ms before and 0.2 ms after, (−19, −15) took 10.7 ms and 0.3 ms, and an unreachable click behind the mill took 39 ms and 1.8 ms to give up. Routes are the same length. The six lanterns' `PointLight`s became a fixed pool of six (see the checklist); draw calls, triangles and shader programs at the default view and in first person are unchanged.

### Water refraction from the main pass (2026-10-30)

Before is `1a2624c`; after renders refraction from the main pass. Both predate the resolution and bloom changes, so high quality ran at pixel ratio 1.75. Runs alternated before and after while holding the shared GPU lock, so no other benchmark or test browser was rendering: two pairs at DPR 1 with `npm run benchmark`, and three pairs at DPR 2 with a copy of the script using `deviceScaleFactor: 2` and Chrome's `--disable-frame-rate-limit --disable-gpu-vsync`. Values are medians of the per-run means.

| Quality     | DPR 1 frame ms (FPS)      | DPR 2 uncapped frame ms (FPS) | Draw calls  | Triangles     |
| ----------- | ------------------------- | ----------------------------- | ----------- | ------------- |
| High        | 35.7 → 29.7 (28.0 → 33.7) | 52.5 → 40.4 (19.1 → 24.7)     | 1,268 → 878 | 3.86M → 2.83M |
| Balanced    | 32.2 → 26.3 (31.1 → 38.0) | 32.8 → 26.8 (30.4 → 37.3)     | 1,246 → 844 | 3.85M → 2.76M |
| Performance | 25.9 → 23.4 (38.6 → 42.8) | 20.5 → 16.8 (48.9 → 59.5)     | 1,159 → 767 | 3.57M → 2.51M |

Every paired run favored the after build. DPR 1 frame intervals snap to display refresh multiples, so the uncapped DPR 2 runs show the GPU saving more directly: 12 ms per frame at high quality. Each frame submits about 390 fewer draws and 1.0–1.1M fewer triangles at the spawn view. Performance quality saves the least time because its separate capture was already at half resolution.

### Foliage comparison (2026-10-30)

These are sequential headless Chrome runs at 1600 × 1000, with frame-rate limiting and vsync disabled. Before is `1a2624c` and after is the foliage change alone, so both predate the refraction, resolution, and bloom changes. The two changes overlap: the refraction saving here came from removing foliage from a refraction capture that the main pass now supplies, so foliage exclusion now saves only its share of the reflection captures and the fallback capture. Each sampled frame ends with a one-pixel `readPixels`, so the time covers GPU completion. Values are medians of two runs at high quality. In these runs, frames on unchanged code varied by about ±1 ms.

| View                     | DPR 1 ms before → after | DPR 2 ms before → after | Triangles before → after |
| ------------------------ | ----------------------- | ----------------------- | ------------------------ |
| Default (view height 18) | 37.1 → 32.8             | 59.8 → 55.8             | 3.86M → 3.09M            |
| Zoomed in (10)           | 28.4 → 28.1             | 47.7 → 45.7             | 3.19M → 2.63M            |
| Zoomed out (39)          | 39.8 → 32.8             | 58.6 → 48.3             | 4.45M → 2.86M            |
| First person             | 25.4 → 21.7             | 39.0 → 34.9             | 2.82M → 2.08M            |

Interleaved A/B toggles in a single page measured each change's share at DPR 1, default view. Leaving foliage out of the water captures saved 3.6 ms (5.7 ms at DPR 2). Coarse leaves at maximum zoom-out saved 3.5 ms (4.6 ms at DPR 2). At the default view, the remaining detailed tree leaves cost about 3.5 ms, and all shrub leaves together cost about 0.7 ms. Absolute times include contention from other local GPU work, so compare the differences rather than the totals.

### Local comparison (2026-10-29)

Sequential headless Chrome runs at 1600 × 1000, DPR 1, with a fresh save and the camera settled at spawn. The baseline was commit `d52ccce`; the after run added the first of the reductions under [Work reduction](#work-reduction-in-the-current-build). Values are means except the last column.

| Quality     | FPS before → after | CPU ms before → after | Draw calls before → after | Triangles before → after | Frame p95 ms before → after |
| ----------- | ------------------ | --------------------- | ------------------------- | ------------------------ | --------------------------- |
| High        | 26.1 → 30.3        | 37.9 → 7.6            | 2,768 → 1,034             | 3.78M → 2.70M            | 50.1 → 50.0                 |
| Balanced    | 26.2 → 44.1        | 37.9 → 6.9            | 2,753 → 986               | 3.78M → 2.61M            | 50.1 → 50.0                 |
| Performance | 41.5 → 47.7        | 23.1 → 4.6            | 2,367 → 931               | 3.32M → 2.50M            | 49.9 → 33.4                 |

High quality remains limited by rendering on this setup; lower submission cost does not guarantee 60 FPS. Re-run the benchmark on the target device, especially at higher device pixel ratios. The raw local reports are `output/performance-before.json` and `output/performance-after.json` (ignored build artifacts).

### Resolution comparison (2026-10-29)

Headless Chrome at 1600 × 1000 CSS pixels and device pixel ratio 2, on an Apple M5. The baseline is commit `1a2624c` (high at pixel ratio 1.75); the after runs use the policy under [Resolution and default quality](#resolution-and-default-quality). Baseline and branch were served side by side and measured alternately. Other test browsers were running on the machine, so absolute values vary between rounds. The figures below come from the two quietest rounds, where CPU time per frame returned to 4–5 ms.

Fixed resolution (`?resolution=fixed`), Chrome launched with `--disable-frame-rate-limit --disable-gpu-vsync`, four seconds per quality:

| Quality     | Drawing buffer before → after | FPS before → after       | Frame p95 ms before → after |
| ----------- | ----------------------------- | ------------------------ | --------------------------- |
| High        | 2800 × 1750 → 2000 × 1250     | 32.5, 32.1 → 44.7, 47.6  | 63.1, 64.0 → 44.3, 50.7     |
| Balanced    | 2000 × 1250 (unchanged)       | 54.8, 54.6 → 52.1, 55.4  | 26.6, 24.5 → 26.6, 33.2     |
| Performance | 1600 × 1000 (unchanged)       | 85.2, 86.5 → 83.8, 86.3  | 26.6, 26.0 → 26.6, 26.6     |

Default settings over 20 seconds with vsync, as a retina laptop would run them: the baseline started on high at 2800 × 1750 and ran 22.9, 30.9 and 31.8 FPS (frame p95 33–67 ms). The branch starts on balanced with dynamic resolution and ran 59.1, 58.4 and 58.3 FPS (frame p95 16.7–16.8 ms). It settled between pixel ratios 0.875 and 1.125 in those runs.

With vsync disabled, headless Chrome paces frames unevenly: even performance quality at 86 FPS has a p95 of 26 ms. The scaler therefore steps to its 0.75 floor in uncapped runs (80 FPS, against 31 FPS for the baseline default). Use `?resolution=fixed` for uncapped measurements.

At device pixel ratio 1, `npm run benchmark` gives the same results before and after (high 55.7 → 57.2 FPS; balanced and performance at the 60 FPS vsync limit), because the caps only differ above a ratio of 1.25. The raw reports are `output/performance-{base,new}-*.json` (ignored build artifacts).

### Antialiasing and bloom comparison (2026-10-29)

Headless Chrome at 1600 × 1000 CSS pixels and device pixel ratio 2, launched with `--disable-frame-rate-limit --disable-gpu-vsync`. Runs alternated between `1a2624c` and the bloom change, twice each. These runs predate the 1.25 pixel-ratio cap. The high row also used 2x MSAA at a pixel ratio of 1.75, a change later dropped because no quality reaches that ratio now. The balanced row isolates the bloom change at the 2000 × 1250 buffer that high and balanced now use. Other sessions were rendering on the same GPU, so absolute times are inflated and noisy. The table gives the range of the two mean frame intervals.

| Quality (buffer)          | Frame ms before → after | MSAA before → after |
| ------------------------- | ----------------------- | ------------------- |
| High (2800 × 1750)        | 50.7–57.8 → 34.5–37.3   | 4x → 2x             |
| Balanced (2000 × 1250)    | 29.0–33.8 → 22.3–25.3   | 4x → 4x             |
| Performance (1600 × 1000) | 23.2–24.6 → 29.6–31.0   | 4x → 4x, no bloom   |

Performance quality runs the same passes as before, plus one bloom-texture lookup in the output pass from a 1 × 1 texture. Its slower result is most likely contention, but this run cannot confirm that. The standard DPR 1 benchmark (`npm run benchmark`) was within noise: 39.3/32.0/32.0 FPS before and 36.8/33.0/29.8 after.

Postprocessing alone, on a nearly empty 2800 × 1750 frame, measured with WebGL timer queries. Values are the median and 25th-percentile GPU ms per frame:

| Pipeline                   | Bloom on   | Bloom off |
| -------------------------- | ---------- | --------- |
| UnrealBloomPass, 4x MSAA   | 23.3 (12.4) | 6.0 (3.0) |
| Quarter-res bloom, 4x MSAA | 15.3 (7.7)  | —         |
| Quarter-res bloom, 2x MSAA | 9.0 (2.9)   | 3.8 (1.8) |

Repeat both comparisons on an idle machine before relying on the absolute values.
