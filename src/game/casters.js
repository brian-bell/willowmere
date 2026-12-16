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
    held = [],
    // A batch and the id of a piece of it, in turn.
    pieces = [],
    known = [];
  scene.addEventListener("childremoved", ({ child }) =>
    child.traverse((object) => meshes.delete(object)),
  );
  // A batch's pieces are never moved, so each one's bounds are its geometry's.
  function holdPieces(batch, reaches) {
    for (let id = 0; id < batch.instanceCount; id++) {
      if (!batch.getVisibleAt(id)) continue;
      batch.getBoundingSphereAt(batch.getGeometryIdAt(id), sphere).applyMatrix4(batch.matrixWorld);
      if (reaches(sphere)) continue;
      batch.setVisibleAt(id, false);
      pieces.push(batch, id);
    }
  }
  return {
    /** A mesh never added always casts. */
    add: (mesh) => meshes.add(mesh),
    /** Stops each caster whose world bounding sphere `reaches` turns down, until `release`. */
    hold(reaches) {
      for (const object of meshes) {
        if (!object.castShadow || !object.frustumCulled || !shown(object)) continue;
        const bounds = object.boundingSphere === undefined ? object.geometry : object;
        if (!bounds.boundingSphere) bounds.computeBoundingSphere();
        if (!reaches(sphere.copy(bounds.boundingSphere).applyMatrix4(object.matrixWorld))) {
          object.castShadow = false;
          held.push(object);
        } else if (object.isBatchedMesh) holdPieces(object, reaches);
      }
    },
    release() {
      for (const object of held) object.castShadow = true;
      held.length = 0;
      for (let i = 0; i < pieces.length; i += 2) pieces[i].setVisibleAt(pieces[i + 1], true);
      pieces.length = 0;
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
        if (object.isBatchedMesh) for (let i = 0; i < object.instanceCount; i++) note(object.getVisibleAt(i));
        for (const element of object.matrixWorld.elements) note(element);
      }
      if (known.length !== at) different = true;
      known.length = at;
      return different;
    },
  };
}
