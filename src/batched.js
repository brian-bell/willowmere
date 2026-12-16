import { weldVertices } from "./geometry-weld.js";

/**
 * Several opaque geometries of one material as one THREE.BatchedMesh, so the
 * renderer sets up that material once while each piece is still left out of
 * the views and shadows that miss it. A piece's instance id, for
 * `setVisibleAt`, is its place in `geometries`, which are consumed.
 * @param {typeof import("three")} T
 */
export function batchPieces(T, geometries, material) {
  let vertices = 0,
    indices = 0;
  for (const geometry of geometries) {
    // The world welds its meshes' geometry, and cannot inside a batch.
    if (!geometry.index) weldVertices(T, geometry);
    vertices += geometry.attributes.position.count;
    indices += geometry.index.count;
  }
  const mesh = new T.BatchedMesh(geometries.length, vertices, indices, material);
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
