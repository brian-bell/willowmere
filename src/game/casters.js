import { Sphere } from "three";

const shown = (object) => !object || (object.visible && shown(object.parent));

/**
 * The meshes in `scene` that may cast, so that around a shadow map's update
 * those whose shadow misses the view can sit it out (src/game/caster-reach.js
 * says which). The sun's shadow pass keeps one (src/render/shadows.js).
 */
export function createCasters(scene) {
  const sphere = new Sphere(),
    // Every mesh, whether it casts now or not: figures and thin detail turn
    // their shadows on and off as the view zooms.
    meshes = new Set(),
    held = [],
    known = [];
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
    /** Whether a caster has come, gone, moved or changed shape since this was last asked. */
    changed() {
      let at = 0,
        different = false;
      const note = (value) => {
        if (known[at] !== value) different = true;
        known[at++] = value;
      };
      for (const object of meshes) {
        if (!object.castShadow || !shown(object)) continue;
        note(object.id);
        note(object.geometry.id);
        note(object.count ?? 1);
        note(object.instanceMatrix?.version ?? 0);
        for (const element of object.matrixWorld.elements) note(element);
      }
      if (known.length !== at) different = true;
      known.length = at;
      return different;
    },
  };
}
