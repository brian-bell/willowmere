import { Sphere } from "three";

const shown = (object) => !object || (object.visible && shown(object.parent));

/**
 * The meshes in `scene` that may cast, so that around a shadow map's update
 * those whose shadow misses the view can sit it out (src/game/caster-reach.js
 * says which). Both renderers' passes keep one.
 */
export function createCasters(scene) {
  const sphere = new Sphere(),
    // Every mesh, whether it casts now or not: figures and thin detail turn
    // their shadows on and off as the view zooms.
    meshes = new Set(),
    held = [];
  scene.addEventListener("childremoved", ({ child }) =>
    child.traverse((object) => meshes.delete(object)),
  );
  return {
    /** A mesh never added always casts. */
    add: (mesh) => meshes.add(mesh),
    /** Stops each caster whose world bounding sphere `reaches` turns down, until `release`. */
    hold(reaches) {
      for (const object of meshes) {
        if (!object.castShadow || !object.frustumCulled || !shown(object)) continue;
        const bounds = object.boundingSphere === undefined ? object.geometry : object;
        if (!bounds.boundingSphere) bounds.computeBoundingSphere();
        if (reaches(sphere.copy(bounds.boundingSphere).applyMatrix4(object.matrixWorld))) continue;
        object.castShadow = false;
        held.push(object);
      }
    },
    release() {
      for (const object of held) object.castShadow = true;
      held.length = 0;
    },
  };
}
