import { Group } from "three/webgpu";

/**
 * Shows every object under `root`, whichever way the camera looks, and returns
 * what puts each back as it was. Drawing or compiling them in between readies
 * the shaders of all that is there. A light that is off stays off, since the
 * lights that shine are part of every lit shader.
 */
export function showWhole(root) {
  const before = [];
  root.traverse((object) => {
    if (object.isLight) return;
    const { visible, frustumCulled } = object;
    before.push(() => Object.assign(object, { visible, frustumCulled }));
    Object.assign(object, { visible: true, frustumCulled: false });
  });
  return () => {
    for (const restore of before) restore();
  };
}

const turns = new WeakMap();
/** Three 0.187 compiles for one caller at a time; two at once fail. */
function inTurn(renderer, compile) {
  const turn = (turns.get(renderer) ?? Promise.resolve()).then(compile);
  turns.set(
    renderer,
    turn.catch(() => {}),
  );
  return turn;
}

/**
 * Compiles what draws each object of `scenePass`'s scene from `camera`, in view
 * or not, so that no frame stops to compile what it is the first to show. Three
 * takes its list of objects before its first wait, and whether there is depth
 * from the renderer, which has none, instead of the pass's target. Until the
 * last wait is over it leaves that target set, so a frame drawn meanwhile has to
 * set its own first.
 */
export const compileWhole = (renderer, scenePass, camera = scenePass.camera) =>
  inTurn(renderer, () => {
    const { camera: shown, scene } = scenePass,
      restore = showWhole(scene);
    // A mirrored mesh takes a pipeline of its own, told by its matrix. The game
    // brings the matrices up to date itself, with each frame, so three does not.
    scene.updateMatrixWorld();
    scenePass.camera = camera;
    const compiled = takingDepth(renderer, () => scenePass.compileAsync(renderer));
    scenePass.camera = shown;
    restore();
    return compiled;
  });

/** The same for `objects`, which are to join `scenePass`'s scene. */
export const compileJoining = (renderer, scenePass, camera, objects) =>
  inTurn(renderer, () => {
    const joining = new Group(),
      restore = objects.map(showWhole);
    // Children without a parent, so that nothing hears of them joining it.
    joining.children = objects;
    const compiled = takingDepth(renderer, () => {
      renderer.setRenderTarget(scenePass.renderTarget);
      return renderer.compileAsync(joining, camera, scenePass.scene);
    });
    for (const each of restore) each();
    return compiled;
  });

function takingDepth(renderer, compile) {
  const { depth } = renderer,
    target = renderer.getRenderTarget();
  renderer.depth = true;
  const compiled = compile();
  renderer.setRenderTarget(target);
  renderer.depth = depth;
  return compiled;
}

// Per backend, the pipeline maker it came with and whoever has its pipelines
// made aside now.
const asides = new WeakMap();

/**
 * Until `stop()`, has `renderer` make each pipeline a draw is the first to ask
 * for as compileAsync does, side by side and without waiting, and leave out what
 * draws with it until it is ready. Made within a frame, a pipeline stops the
 * browser's drawing until it has compiled: a first visitor's first frames ask
 * for some twenty that no compile ahead reaches, for the sun's map, the glow,
 * the output and the water's solver, and the page stopped for over a second as
 * its loading view went. Any number may be open at once, and each hears of all
 * that is asked for while it is.
 *
 * `whole()` says whether all that was drawn since it was last asked drew: no
 * pipeline was asked for, and none is still being made. `ready()` resolves once
 * those asked for so far are made.
 */
export function makePipelinesAside(renderer) {
  const { backend } = renderer;
  let shared = asides.get(backend);
  if (!shared) {
    const make = backend.createRenderPipeline,
      open = new Set();
    asides.set(backend, (shared = { make, open }));
    backend.createRenderPipeline = function (renderObject, promises) {
      // compileAsync's own come with somewhere to put them.
      if (promises) return make.call(this, renderObject, promises);
      const made = [];
      make.call(this, renderObject, made);
      for (const hear of open) hear(made);
    };
  }
  const making = new Set();
  let asked = 0;
  const hear = (made) => {
    asked++;
    for (const each of made) {
      making.add(each);
      each.then(() => making.delete(each));
    }
  };
  shared.open.add(hear);
  return {
    whole() {
      const whole = !asked && !making.size;
      asked = 0;
      return whole;
    },
    ready: () => Promise.all(making),
    stop() {
      if (!shared.open.delete(hear) || shared.open.size) return;
      backend.createRenderPipeline = shared.make;
      asides.delete(backend);
    },
  };
}
