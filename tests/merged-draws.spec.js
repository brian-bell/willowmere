import { test, expect } from "@playwright/test";
import * as THREE from "three";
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
  scene.remove(wild);
  make.sync();
  const left = [[-4, 0.7, 5]];
  expect(drawn(scene)).toEqual([left, left, left]);
});
