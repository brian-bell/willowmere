// Three's classes by name: handing the whole namespace to a function would put
// the old renderer in every page that builds a batch (tests/build.spec.js).
import { BatchedMesh, BufferAttribute } from "three";
import { weldVertices } from "./geometry-weld.js";

/**
 * Several opaque geometries of one material as one THREE.BatchedMesh, so the
 * renderer sets up that material once while each piece is still left out of
 * the views and shadows that miss it. A piece's instance id, for
 * `setVisibleAt`, is its place in `geometries`, which are consumed.
 */
export function batchPieces(geometries, material) {
  let vertices = 0,
    indices = 0;
  for (const geometry of geometries) {
    // The world welds its meshes' geometry, and cannot inside a batch.
    if (!geometry.index) weldVertices({ BufferAttribute }, geometry);
    vertices += geometry.attributes.position.count;
    indices += geometry.index.count;
  }
  const mesh = new BatchedMesh(geometries.length, vertices, indices, material);
  for (const geometry of geometries) {
    mesh.addInstance(mesh.addGeometry(geometry));
    geometry.dispose();
  }
  // Nothing here is see-through, so the order they draw in does not show.
  mesh.sortObjects = false;
  mesh.computeBoundingSphere();
  mesh.matrixAutoUpdate = false;
  return mesh;
}
