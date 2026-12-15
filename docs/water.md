# Willowmere water

Every outdoor pool is registered with `createWaterSystem` in `src/render/water.js` (see [How it is drawn](#how-it-is-drawn)): the river through the village, the lower wishing-fountain basin, its upper basin, and, once the millpond streams in north of the village (`src/regions/millpond.js`), the millpond and the short stretch of brook between its weir and the village (`brook-north`), and, once the marsh streams in south of the village (`src/regions/marsh.js`), one body for the brook's stretch below the village and the reedy mere it opens into (`marsh`). They share one solver and optical shader, with separate dimensions, depth, absorption, current, wave amplitude, and boundaries. Fountain jets are owned by the same system and inject impacts into the basin they land in.

Open `/water-study.html` for a close view of the actual village water. Choose the river, fountain, millrace, bank, or village view; orbit and zoom; compare afternoon and blue hour; pause; and click the water to inject ripples. This page draws with the game's renderer, on WebGPU or, with `?backend=webgl`, on WebGL 2, and is included in the production build.

## How it is drawn

The water is drawn by `src/render/water.js`, with the TSL shaders in `src/render/water-nodes.js`, for WebGPU and WebGL 2 alike ([the code map](architecture.md#the-renderer)). It takes its pools, clock, impacts, quality levels, reflection turns and grids from `src/water-bodies.js`, and its reflections' cameras from `src/water-mirror.js`. A new constant, pool option or rule belongs there.

- **Reflection** is drawn within the main pass, as the surface is drawn, and cut at the water by the mirrored camera's near plane.
- **Refraction** is the finished opaque scene behind the surface, from one copy of Three's `viewportSharedTexture`, whose alpha holds each pixel's height ([Refraction from the main pass](#refraction-from-the-main-pass)).
- **One material** draws every body, loaded with each body's values as it is drawn.

Three things are easy to undo by accident:

- **One material.** Three copies the finished scene for refraction once per material and frame. With a material for each body, every surface in view would copy the whole screen again, and take the surfaces drawn before it for part of its bed. The shader also asks for the copy once: each `viewportSharedTexture` or `sample()` of it takes a copy of its own.
- **The scene's alpha is a height.** The main pass writes the world height of each opaque surface into its colour's alpha (`src/render/pipeline.js`; the sky writes one far above), so the one copy of the colour serves for depth as well. Each copy ends the multisampled pass and starts it again. A material with a fragment of its own that draws before the water must write a height there too; materials that blend keep their alpha and draw after it.
- **The reflection's target** has the scene's own format and samples, so that it draws with what the scene compiled ([Compiling ahead](architecture.md#the-renderer)).
- **The reflection is drawn inside the main pass**, after the sun's shadow map. Drawn earlier it would be the first to need the map, and the map would then miss the leaves that reflections leave out.

## Fluid model

The GPU stores height perturbation, two face velocities, and foam in a pair of RGBA16F render targets per body. Each step runs a momentum pass followed by a continuity pass. Pressure gradients accelerate the face velocities; depth-weighted flux divergence updates height. Semi-Lagrangian backtracing transports perturbations and foam along the imposed river current and local velocity. Neighbouring cells share face fluxes. Dry cells and the fountain's central stone columns impose closed boundaries. The river ends use damping zones.

Timesteps are subdivided according to the two-dimensional gravity-wave CFL bound for each body's depth and cell dimensions. Frame deltas are capped at 50 ms to avoid catch-up spirals after a stall. Local velocity, height, and foam have finite safety bounds. Impacts use a positive centre and negative surround to avoid steadily adding water. Momentum and foam decay over time. The field is inspected only on an explicit diagnostic request; animation performs no CPU readback.

This is a linearized shallow-water simulation around a prescribed steady current, intended for small real-time village waterways. It is not a full 3D Navier–Stokes solver, a conservative flood model, an ocean FFT, or a simulation of breaking waves. Semi-Lagrangian transport, damping, and safety clamps introduce numerical dissipation. River obstacle deflection and wake circulation are prescribed approximations; impact ripples evolve in the solver.

## Surface and light

- Seven directional gravity waves use physical dispersion, augmented by short capillary detail. Height displaces the tessellated surface; analytical derivatives and the simulated height gradient produce normals.
- Two-phase flow mapping carries fine surface detail along the local current without accumulating texture stretching. Pixel derivatives fade detail that would alias at a distance.
- Planar scene reflections use the same camera type as the caller, including the village's orthographic camera. Geometry below each water plane is left out. Each body owns its reflection matrix and cached texture.
- A copy of the main pass's linear colour supplies refraction, rather than a separate render (see [Refraction from the main pass](#refraction-from-the-main-pass)). World positions reconstructed from the height in its alpha determine optical path length. Foreground samples are rejected to keep banks and bridge rails from bleeding into the water.
- Beer–Lambert absorption creates depth-dependent color. Schlick Fresnel uses water's 1.333 index of refraction, and GGX sunlight uses normal derivatives to reduce sparkling aliasing. The material receives the village's shadows and fog and follows its lighting changes.
- Animated procedural caustics approximate light concentration on submerged surfaces. They are not photon-traced caustics. Advected foam accumulates at impacts and compression, with sparse contact foam along the depth field's edges.

The river has a recessed bed, sloping banks, submerged pebbles, and partially submerged stones with darker, smoother wet edges. Its bathymetry and obstacle mask come from the same field used by the simulation. The fountain has enclosed stone walls and lower floors, so refraction sees real submerged geometry. Ballistic jets and instanced droplets terminate at each basin's water level. Lily pads move with the dominant surface wave.

## Quality and lifecycle

| Setting     | River grid | Each basin grid | Millpond grid | Brook above the village | Marsh grid | Reflection cap | Reflection interval |
| ----------- | ---------- | --------------- | ------------- | ----------------------- | ---------- | -------------- | ------------------- |
| High        | 64 × 640   | 96 × 96         | 112 × 78      | 64 × 48                 | 120 × 90   | 768²           | at least 1/24 s     |
| Balanced    | 48 × 480   | 64 × 64         | 84 × 59       | 48 × 36                 | 90 × 68    | 512²           | at least 1/15 s     |
| Performance | 24 × 240   | 32 × 32         | 42 × 29       | 24 × 18                 | 45 × 34    | 256²           | at least 1/8 s      |

The millpond's reflection interval is three times the table's, the marsh's twice. The marsh's body is one water from the village's south edge to the mere's far shore: it meets the village's brook under the marsh footbridge at the same level and shoreline, with a gentler current (0.16 m/s against the brook's 0.44), since the mere drains slowly into the reeds.

Refraction always matches the main pass's resolution; its cost is a copy, not a render.

Orthographic village captures crop the mirrored view to each pool’s projected bounds, including a guard band for waves and distortion. Targets follow that footprint in 64-pixel increments up to the reflection cap; the projected texture coordinates and distortion scale follow the crop. Perspective captures, which first person uses too, keep the full-size target and the uncropped texture matrix, so each texel is the one a full capture would give, but draw only the rectangle the surface's bounds cover, with a guard band, through a frustum cropped to it (`limitPerspective` in `src/water-mirror.js`). A surface that is a sliver across the view therefore culls most of the scene. The first capture into a new target draws all of it, so a sample past the guard band never finds nothing.

After initial captures, at most one body's reflection updates per frame; visible bodies take turns. Refraction updates once per frame. Bodies outside the camera frustum, tested by the surface's flat bounding box (a long pool's bounding sphere reaches far past its banks), suspend simulation, and stale offscreen impulses are discarded. The solver's steps and each reflection restore the renderer's state as `RendererUtils` keeps it (render target, clear colour, tone mapping and the rest), the sun's shadow-update policy and the scene-transform update policy. Reflections reuse the frame's shadows.

Turning off decorative motion freezes fluid time and jet motion while allowing camera and lighting changes. Quality changes recreate bounded simulation resources and reset ripples, and so does `restore()`, for a renderer that takes the place of a lost one. The bakery runs in its own scene, suspending the outdoor water update. The scene itself is drawn into a half-float target, so the water needs no fallback for a GPU without one. `dispose()` releases all water-owned targets, textures, geometries, and materials.

## Refraction from the main pass

The water shader needs the opaque scene behind each surface: its linear color and depth. Rendering the scene a second time for this would double the village's geometry work, so the water takes them from the main pass instead, with Three's own nodes: every surface has a very high `renderOrder`, so when the first of them is drawn the opaque scene is finished, and `viewportSharedTexture` copies its whole color then, once a frame. The copy splits the multisampled pass in two. The color's alpha holds the world height of the surface each pixel shows, written by every opaque material through the pass's output (`mrt` in `src/render/pipeline.js`), and the shader finds the point behind the water where the view ray reaches that height. A copy of the depth as well would split the pass a second time.

The opaque scene is rasterized once. Transparent objects (jets, droplets, the player's see-through silhouette) are not in the refraction texture; they draw over the water, and none sit below a surface.

## Adding another pool

Call `water.addBody` with a unique `id`, centre (`x`, `y`, `z`), `depth`, and either `size: [width, length]` or `radius`. It can be called during world creation or later, when a region streams in; the surface uses the same material as every other pool, so a new body compiles nothing. Optional settings include a central `hole`, obstacle circles in local coordinates, `flow`, `amplitude`, RGB absorption coefficients, scattering color, and roughness, and:

- `shore(x, z)`: the shoreline as metres inside the water at a local point (negative on dry ground), instead of the river's straight banks or a basin's circle. `ramp` sets how far from the shore the water reaches its full `depth` (0.72 m for the river).
- `grid: [columns, rows]`: the body's own simulation grid at high quality, scaled to 75% on balanced and 37.5% on performance. Without it a rectangular body takes the river's grid and a round one the basins'. Size it to the body: the village's brook keeps 6.6 cm cells, the millpond's still water uses about 16 cm.
- `segments: [x, z]`: the surface mesh's subdivisions (the river's 48 × 384 by default).
- `openEnds`: whether waves fade out at the body's two short ends (the default for rectangular bodies, where one stretch of brook meets the next) or reflect from closed edges.
- `reflectionEvery`: multiplies the quality's reflection interval for this body; the still millpond refreshes its reflection a third as often as the brook.

Neighbouring stretches of one waterway can be separate bodies, so each suspends on its own when it leaves the view. Give them the same level, flow, amplitude and shoreline function where they meet, and hide the seam under something (the millpond's brook meets the village's under a footbridge); bodies at different levels meet under a weir or similar, with a cascade drawn over the drop. Build the bed below the given surface height and enclose the edges. Register an impact using `addSource`, or use `addJet` with its start and landing point. Call `disturb(id, worldX, worldZ, strength, radius)` for a discrete interaction.

The world already calls `water.update(dt)`. Immediately before the main scene render, call `water.render(renderer, camera, { dt, dusk })`. The water takes the `sun` when it is created, since its shader is built around the sun's shadow. If the caller disables `scene.matrixWorldAutoUpdate`, it must update scene transforms before calling `water.render`; otherwise water updates them before its captures. Surfaces are tagged as dynamic to exclude them from world static-geometry batching. Pass dense scenery that the captures barely resolve, such as individual leaves, to `water.excludeFromCaptures(...objects)`. Each listed object is hidden during reflection captures, then its own visibility is restored. It still casts shadows and appears in the main render, including the refraction taken from it. Flat things lying on the ground, such as the village's soft contact shadows, belong there too: a reflection sees the ground from below, so they never show in one and only cost draws.

`water.excludeFromFarCaptures(...objects)` lists what a reflection only shows as a pixel or two once the overview is zoomed far out: the people and animals (`src/life.js` registers every figure), the village's grass blades and meadow blossoms, and the fountain's jets and drops. They are hidden from reflection captures, and only those, while `water.setFarCaptures(true)` holds. The world turns it on with the rest of the far detail, from height 30 (`setOverviewDetail` in `src/world.js`, `FAR_DETAIL_VIEW_HEIGHT` in `src/game/detail.js`), and off in first person. At the cap the river's capture is the dearest, and the frame it falls on is the view's most expensive; `diagnostics().bodies` gives each pool's `inView`, its count of `reflections` and the draws and triangles of its `lastCapture`, so a test can sample until every pool in view has taken its turn.

## Verification

`npx playwright test tests/water.spec.js` checks boundary constraints, CFL scaling and the mirrored camera's cut at the water without a browser. On both of the renderer's backends it checks a real GPU impulse's propagation and decay, dry-cell isolation, renderer-state restoration, what a frame's captures draw and leave out, every registered village pool, quality changes, paused motion, resize, perspective views and blue-hour rendering. It strikes each of the world's six waters once and checks that it moves and looks the same on WebGPU as on WebGL 2, inside its banks, and changes the picture where it lies. The WebGPU tests skip themselves where the browser has no WebGPU. `npm test` also exercises the existing village, bridge, trees, puppy, and bakery flows.

The study exposes `window.__waterStudy.diagnostics()` and `inspect(id)` for explicit numerical checks. The village exposes `window.__willowmere.getWater()` without reading back the GPU, and `inspectWater(id)`, which does.

## References

The real-time approach draws on NVIDIA's [Effective Water Simulation from Physical Models](https://developer.nvidia.com/gpugems/gpugems/part-i-natural-effects/chapter-1-effective-water-simulation-physical-models), [Fast Fluid Dynamics Simulation on the GPU](https://developer.nvidia.com/gpugems/gpugems/part-vi-beyond-triangles/chapter-38-fast-fluid-dynamics-simulation-gpu), and [Generic Refraction Simulation](https://developer.nvidia.com/gpugems/gpugems2/part-ii-shading-lighting-and-shadows/chapter-19-generic-refraction-simulation). The installed Three.js water implementation provides the reference for camera mirroring and renderer-state management; this implementation also handles orthographic cameras and multiple independent water levels.
