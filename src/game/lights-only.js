import * as THREE from "three";

/** A layer that only lights are on. */
export const LIGHTS_ONLY = 31;

/**
 * A camera that sees the scene's lights and draws nothing. Every light is on its
 * layer, because Three looks every lit material's program up again whenever the
 * number of lights changes from one render to the next.
 */
export function createLightsOnlyCamera(scene) {
  scene.traverse((object) => object.isLight && object.layers.enable(LIGHTS_ONLY));
  const camera = new THREE.Camera();
  camera.layers.set(LIGHTS_ONLY);
  return camera;
}
