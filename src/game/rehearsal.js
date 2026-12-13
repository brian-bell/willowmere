import * as THREE from "three";
import { sceneTargetOptions } from "../scene-target.js";
import { LIGHTS_ONLY, createLightsOnlyCamera } from "./lights-only.js";

// Three writes a material's program for the number of lights on and for whether a
// water reflection clips it, and the GPU's driver finishes a program only when
// something is drawn with it. The day's play uses one number of lamps, none, so
// the first lamps of blue hour would do all of that work in one frame: most of a
// second on a computer new to the game. This does it ahead of time: it compiles
// each kind of object for every number of lamps a little per frame, then draws
// with one new program per frame, into a pixel nobody sees.

/** `lamps` is `{ litCounts, withLanterns }` from src/village/lamps.js. */
export function createRehearsal(renderer, scene, lamps, { budget = 2 } = {}) {
  const parallel = renderer.extensions.has("KHR_parallel_shader_compile"),
    stage = createLightsOnlyCamera(scene),
    // The formats the main pass and a water reflection draw into, which a
    // finished program is also particular to.
    view = new THREE.WebGLRenderTarget(1, 1, { samples: 4, ...sceneTargetOptions(renderer, 4) }),
    reflection = new THREE.WebGLRenderTarget(1, 1, { type: THREE.HalfFloatType }),
    passes = lamps.litCounts.flatMap((count) => [
      { count, target: view, clip: [] },
      { count, target: reflection, clip: [new THREE.Plane(new THREE.Vector3(0, 1, 0), 0)] },
    ]),
    compiled = [];
  let todo = null,
    compiling = 0;
  // One object for each material and way of drawing it.
  function kinds() {
    const found = new Map();
    scene.traverse((object) => {
      if (!object.material) return;
      const ids = [].concat(object.material).map((material) => material.id);
      const key = [ids, object.isInstancedMesh, object.isSkinnedMesh, !!object.instanceColor].join();
      // One that is showing can be drawn as well as compiled.
      if (!found.has(key) || object.visible) found.set(key, object);
    });
    return [...found.values()];
  }
  function inPass({ count, target, clip }, act) {
    const previous = renderer.getRenderTarget(),
      previousClip = renderer.clippingPlanes;
    renderer.setRenderTarget(target);
    renderer.clippingPlanes = clip;
    try {
      return lamps.withLanterns(count, act);
    } finally {
      renderer.clippingPlanes = previousClip;
      renderer.setRenderTarget(previous);
    }
  }
  function compile({ object, pass }, camera) {
    const before = renderer.info.programs.length,
      ready = inPass(pass, () =>
        parallel
          ? renderer.compileAsync(object, camera, scene)
          : renderer.compile(object, camera, scene),
      );
    // Nothing new: it is in use already, or another object's program serves.
    if (renderer.info.programs.length === before) return;
    compiling++;
    const done = () => {
      compiling--;
      compiled.push({ object, pass });
    };
    Promise.resolve(ready).then(done, done);
  }
  function draw({ object, pass }) {
    const { mask } = object.layers,
      { frustumCulled } = object;
    object.layers.enable(LIGHTS_ONLY);
    object.frustumCulled = false;
    try {
      inPass(pass, () => renderer.render(scene, stage));
    } finally {
      object.layers.mask = mask;
      object.frustumCulled = frustumCulled;
    }
  }
  return {
    /** Programs still to compile or to draw with. */
    get pending() {
      return todo ? todo.length + compiling + compiled.length : Infinity;
    },
    /** Does the next little. Call once a frame, after everything has joined the scene. */
    step(camera) {
      todo ??= kinds().flatMap((object) => passes.map((pass) => ({ object, pass }))).reverse();
      const deadline = performance.now() + budget;
      while (todo.length && performance.now() < deadline) compile(todo.pop(), camera);
      if (compiled.length) draw(compiled.shift());
    },
  };
}
