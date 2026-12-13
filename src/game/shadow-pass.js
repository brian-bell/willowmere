import * as THREE from "three";

// The sun's shadow map, drawn in a step of its own before the main pass. Between
// the two, what casts can differ from what the view draws: casters whose shadow
// misses the view sit the map out, and shrubs cast with their coarse leaves
// (world.bushes.shadowLevel). Both are put back before anything else is drawn.

// Only a map's depth is ever read. Leaving its colour alone saves the GPU a
// fragment shader wherever something casts. Each way of drawing has a material of
// its own, because Three looks a material's program up again whenever it passes
// from one way to another.
const depthOnly = new Map();
function depthOnlyFor({ isInstancedMesh, instanceColor, isSkinnedMesh }) {
  const way = [isInstancedMesh, !!instanceColor, isSkinnedMesh].join();
  if (!depthOnly.has(way)) depthOnly.set(way, new THREE.MeshDepthMaterial({ colorWrite: false }));
  return depthOnly.get(way);
}
// A layer that only lights are on, so the render that makes Three update the map
// draws nothing. Every light is on it, because Three looks every lit material's
// program up again whenever the number of lights changes from one render to the next.
const LIGHTS_ONLY = 31;
const castsWhole = (material) => !material.alphaTest && !material.alphaToCoverage;

/** Draws `sun`'s map when `draw` is called, and never as part of another render. */
export function createShadowPass(sun, scene) {
  const { shadow } = sun,
    camera = new THREE.Camera(),
    target = new THREE.WebGLRenderTarget(1, 1, { depthBuffer: false }),
    sphere = new THREE.Sphere(),
    held = [];
  scene.traverse((object) => object.isLight && object.layers.enable(LIGHTS_ONLY));
  camera.layers.set(LIGHTS_ONLY);
  // Casters are picked by the shadow camera's layers once it is on any but the
  // first, so they stay the scene's own.
  shadow.camera.layers.enable(LIGHTS_ONLY);
  shadow.autoUpdate = false;
  function hold(object, reaches) {
    if (!object.visible) return;
    if (object.castShadow && object.geometry) {
      if (!object.customDepthMaterial && [].concat(object.material).every(castsWhole))
        object.customDepthMaterial = depthOnlyFor(object);
      if (object.frustumCulled) {
        const bounds = object.boundingSphere === undefined ? object.geometry : object;
        if (!bounds.boundingSphere) bounds.computeBoundingSphere();
        if (!reaches(sphere.copy(bounds.boundingSphere).applyMatrix4(object.matrixWorld))) {
          object.castShadow = false;
          held.push(object);
        }
      }
    }
    for (const child of object.children) hold(child, reaches);
  }
  return {
    /** Whether every `draw` updates the map; otherwise only one after `shadow.needsUpdate`. */
    live: true,
    /**
     * Draws the map with the casters whose world bounding sphere `reaches`
     * accepts, between `shape.before()` and `shape.after()`.
     */
    draw(renderer, reaches, shape) {
      if (this.live) shadow.needsUpdate = true;
      if (!shadow.needsUpdate) return;
      const previous = renderer.getRenderTarget();
      hold(scene, reaches);
      shape.before();
      try {
        renderer.setRenderTarget(target);
        renderer.render(scene, camera);
      } finally {
        shape.after();
        for (const object of held) object.castShadow = true;
        held.length = 0;
        renderer.setRenderTarget(previous);
      }
    },
  };
}
