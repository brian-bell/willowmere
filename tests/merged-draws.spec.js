import { test, expect } from "@playwright/test";
import * as THREE from "three";
import { batchPieces } from "../src/batched.js";
import { createFlowerFactory } from "../src/flowers.js";

// Intent: merging the village's draws keeps every picture as it is.

const drawn = (scene) =>
  scene.children
    .filter((child) => child.isInstancedMesh && child.visible)
    .map((mesh) =>
      Array.from({ length: mesh.count }, (_, i) => {
        const matrix = new THREE.Matrix4();
        mesh.getMatrixAt(i, matrix);
        const at = new THREE.Vector3(),
          size = new THREE.Vector3();
        matrix.decompose(at, new THREE.Quaternion(), size);
        return [at.x, Number(size.x.toFixed(2)), at.z];
      }),
    );

test("bouquets draw where they stand, at their size, until gathered", { tag: "@logic" }, () => {
  const scene = new THREE.Scene(),
    make = createFlowerFactory(scene);
  const wild = make(2, 3),
    planted = make(-4, 5, true);
  planted.scale.setScalar(0.7);
  make.sync();
  // Stems, centres and petals for both; a halo only under the wild one.
  const both = [
    [2, 1, 3],
    [-4, 0.7, 5],
  ];
  expect(drawn(scene)).toEqual([both, both, both, [[2, 1, 3]]]);
  planted.scale.setScalar(1.35);
  scene.remove(wild);
  make.sync();
  const grown = [[-4, 1.35, 5]];
  expect(drawn(scene)).toEqual([grown, grown, grown]);
});

test("planting more bouquets than the meshes first held draws every one", { tag: "@logic" }, () => {
  const scene = new THREE.Scene(),
    make = createFlowerFactory(scene);
  for (let i = 0; i < 20; i++) make(i, 0, true);
  make.sync();
  for (let i = 20; i < 70; i++) make(i, 0, true);
  make.sync();
  const every = Array.from({ length: 70 }, (_, i) => i);
  expect(drawn(scene).map((mesh) => mesh.map(([x]) => x))).toEqual([every, every, every]);
});

test("a batch draws every piece's triangles, and hides a piece by its place in the list", { tag: "@logic" }, () => {
  // Merged tree and bank parts arrive non-indexed, reeds indexed.
  const pieces = [new THREE.BoxGeometry(1, 1, 1).toNonIndexed(), new THREE.BoxGeometry(2, 2, 2).translate(10, 0, 0)];
  const mesh = batchPieces(THREE, pieces, new THREE.MeshStandardMaterial());
  const corner = new THREE.Vector3();
  const reach = (piece) => {
    const { start, count } = mesh.getGeometryRangeAt(piece);
    let furthest = 0;
    for (let i = start; i < start + count; i++)
      furthest = Math.max(furthest, corner.fromBufferAttribute(mesh.geometry.attributes.position, mesh.geometry.index.getX(i)).x);
    return [count, furthest];
  };
  expect([reach(0), reach(1)]).toEqual([
    [36, 0.5],
    [36, 11],
  ]);
  mesh.setVisibleAt(1, false);
  expect([mesh.getVisibleAt(0), mesh.getVisibleAt(1)]).toEqual([true, false]);
});
