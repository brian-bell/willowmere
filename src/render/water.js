// The village's water for WebGPURenderer, behind the interface docs/water.md
// describes. src/water-bodies.js keeps the bodies, their clock and what falls
// into them; this steps the solver, draws the reflections and shows each body's
// surface with the shaders in water-nodes.js.

import { HalfFloatType, Matrix4, QuadMesh, RenderTarget, RendererUtils, Vector2 } from "three/webgpu";
import { STEP_IMPULSES, createWaterBodies } from "../water-bodies.js";
import { clipUnder, createMirror } from "../water-mirror.js";
import { SAMPLES, SCENE_OUTPUTS } from "./pipeline.js";
import { createSolverNodes, createSurfaceNodes } from "./water-nodes.js";

// From the [-1, 1] square to a picture's own coordinates, which start at the top left.
const TO_PICTURE = /*@__PURE__*/ new Matrix4().set(
  0.5, 0, 0, 0.5,
  0, -0.5, 0, 0.5,
  0, 0, 1, 0,
  0, 0, 0, 1,
); // prettier-ignore

/**
 * Water for `scene`, lit by `sun`. Each frame, after `update` has moved it on,
 * `render` steps the solver; the scene's own pass then draws the surfaces last
 * of everything opaque, and the first of them takes the finished picture for
 * refraction, the height of what it shows in its alpha.
 */
export function createWaterSystem(scene, { quality = "high", sun }) {
  const solver = createSolverNodes(),
    surface = createSurfaceNodes(sun, beforeSurface),
    pools = createWaterBodies(scene, { quality, surface: () => surface.material, jet: surface.jet }),
    { bodies } = pools,
    byMesh = new Map(),
    reflect = createMirror(),
    screen = new Vector2(),
    // The bodies whose reflection this frame draws, and the view it draws it for.
    due = new Set();
  let viewer = null,
    rendererState,
    disposed = false,
    frames = 0,
    captures = 0,
    steps = 0;

  // The targets that go with a body's grid, for a new one.
  function allocate(body) {
    for (const target of body.states ?? []) target.dispose();
    body.states = [0, 1].map(
      () => new RenderTarget(...body.resolution, { type: HalfFloatType, depthBuffer: false }),
    );
    body.still = true;
    body.reflection.setSize(pools.settings.reflection, pools.settings.reflection);
  }

  function addBody(options) {
    const body = pools.addBody(options),
      { reflection } = pools.settings;
    // Three compiles a material anew for a target of another format or number of
    // samples, or for other outputs; with the scene's own, a reflection draws
    // with what the scene does. The scene's outputs find their texture by name.
    body.reflection = new RenderTarget(reflection, reflection, {
      type: HalfFloatType,
      samples: SAMPLES,
    });
    body.reflection.texture.name = "output";
    body.toReflection = new Matrix4();
    body.reflectionScale = new Vector2(1, 1);
    body.passes = [new QuadMesh(solver.momentum), new QuadMesh(solver.continuity)];
    byMesh.set(body.mesh, body);
    allocate(body);
    return body;
  }

  function simulate(renderer, body, dt) {
    if (body.still) {
      renderer.setClearColor(0, 0);
      for (const target of body.states) {
        renderer.setRenderTarget(target);
        renderer.clear(true, false, false);
      }
      body.still = false;
    }
    const count = Math.ceil(dt / body.maxStep);
    if (!count) return;
    solver.field.value = body.field;
    solver.texel.value.set(1 / body.resolution[0], 1 / body.resolution[1]);
    solver.size.value.set(...body.config.size);
    solver.openEnds.value = (body.config.openEnds ?? !body.config.radius) ? 1 : 0;
    solver.dt.value = dt / count;
    const impulses = body.impulses.splice(0, STEP_IMPULSES);
    impulses.forEach((impulse, i) => solver.impulses.array[i].copy(impulse));
    for (let step = 0; step < count; step++) {
      solver.impulseCount.value = step ? 0 : impulses.length;
      body.passes.forEach((pass, i) => {
        solver.state.value = body.states[i].texture;
        renderer.setRenderTarget(body.states[1 - i]);
        pass.render(renderer);
      });
    }
    steps += count;
  }

  // Draws `body`'s reflection in the middle of the pass that shows the surface:
  // by then the sun's shadow map, which the pass's first lit object draws with
  // everything that casts, is ready to be used here without what is left out.
  function capture(renderer, camera, body) {
    const { reflection, config } = body,
      { info } = renderer,
      { drawCalls, triangles } = info.render,
      view = reflect(camera, body, pools.settings.reflection, renderer.getDrawingBufferSize(screen)),
      { projectionMatrix, projectionMatrixInverse, matrixWorld, coordinateSystem } = view.camera;
    body.toReflection.copy(TO_PICTURE).multiply(view.toClip);
    body.reflectionScale.copy(view.scale);
    const { width, height } = reflection,
      { x0, y0, x1, y1 } = view.part ?? { x0: 0, y0: 0, x1: width, y1: height };
    reflection.viewport.set(x0, height - y1, x1 - x0, y1 - y0);
    reflection.scissor.copy(reflection.viewport);
    reflection.scissorTest = !!view.part;
    // This renderer has no clipping planes of its own to leave out what lies
    // under the water.
    clipUnder(projectionMatrix, matrixWorld, config.y - 0.015, coordinateSystem);
    projectionMatrixInverse.copy(projectionMatrix).invert();

    const show = pools.hideForCapture({ reflection: true }),
      { matrixWorldAutoUpdate } = scene,
      { autoUpdate } = sun.shadow;
    rendererState = RendererUtils.resetRendererState(renderer, rendererState);
    scene.matrixWorldAutoUpdate = sun.shadow.autoUpdate = false;
    renderer.setRenderTarget(reflection);
    renderer.setMRT(SCENE_OUTPUTS);
    renderer.render(scene, view.camera);
    RendererUtils.restoreRendererState(renderer, rendererState);
    scene.matrixWorldAutoUpdate = matrixWorldAutoUpdate;
    sun.shadow.autoUpdate = autoUpdate;
    show();
    pools.reflected(body, info.render.drawCalls - drawCalls, info.render.triangles - triangles);
    captures++;
  }

  function beforeSurface({ renderer, camera, object }) {
    const body = byMesh.get(object);
    if (camera === viewer && due.delete(body)) capture(renderer, camera, body);
    surface.take(body);
  }

  /** Steps what `camera` sees up to `update`'s clock. Call it before the pass that draws the scene. */
  function render(renderer, camera, { dt = 0, dusk = 0 } = {}) {
    if (disposed) return;
    pools.passTime(dt);
    camera.updateMatrixWorld();
    if (scene.matrixWorldAutoUpdate) scene.updateMatrixWorld();
    const visible = pools.see(camera),
      step = pools.takePending();
    captures = 0;
    viewer = camera;
    due.clear();
    if (!visible.length) return;
    for (const body of pools.dueReflections(visible)) due.add(body);
    surface.light(pools.time, dusk, scene.background);
    rendererState = RendererUtils.resetRendererState(renderer, rendererState);
    for (const body of visible) simulate(renderer, body, step);
    RendererUtils.restoreRendererState(renderer, rendererState);
    frames++;
  }

  /** Starts over from still water, for a renderer that takes the place of a lost one. */
  function restore() {
    surface.restore();
    for (const body of bodies)
      Object.assign(body, { still: true, reflectionReady: false, lastReflection: -Infinity });
  }

  function setQuality(value) {
    if (pools.setQuality(value)) for (const body of bodies) allocate(body);
  }

  // Explicitly requested diagnostics only: no GPU readback in the animation loop.
  async function inspect(renderer, id) {
    const body = bodies.find((b) => b.config.id === id);
    if (!body || body.still) return null;
    const [width, height] = body.resolution,
      pixels = await renderer.readRenderTargetPixelsAsync(body.states[0], 0, 0, width, height);
    // WebGL reads a picture from its bottom row.
    return pools.measure(
      body,
      pixels,
      renderer.backend.isWebGPUBackend ? undefined : (z) => height - 1 - z,
    );
  }

  function dispose() {
    if (disposed) return;
    disposed = true;
    pools.dispose();
    solver.momentum.dispose();
    solver.continuity.dispose();
    for (const body of bodies) {
      body.reflection.dispose();
      for (const target of body.states) target.dispose();
    }
  }

  return {
    get time() {
      return pools.time;
    },
    group: pools.group,
    addBody,
    addSource: pools.addSource,
    addJet: pools.addJet,
    disturb: pools.disturb,
    update(dt) {
      if (!disposed) pools.update(dt);
    },
    render,
    restore,
    excludeFromCaptures: pools.excludeFromCaptures,
    excludeFromFarCaptures: pools.excludeFromFarCaptures,
    setFarCaptures: pools.setFarCaptures,
    setQuality,
    diagnostics: () => ({
      ...pools.diagnostics(),
      simulation: "GPU RGBA16F",
      steps,
      captures,
      frame: frames,
    }),
    inspect,
    dispose,
  };
}
