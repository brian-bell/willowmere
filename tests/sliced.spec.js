import { test, expect } from "@playwright/test";
import * as THREE from "three";
import { sliced } from "../src/regions/sliced.js";
import { weldInSlices, weldVertices } from "../src/geometry-weld.js";

// The step contract in docs/architecture.md: a step works until its deadline
// and returns nothing, or returns the finished objects; with no deadline it
// runs to its end.
test("a sliced step pauses at its deadline and finishes with the builder's result", { tag: "@logic" }, () => {
  let parts = 0;
  const step = sliced(function* () {
    for (let i = 0; i < 5; i++) {
      parts++;
      yield;
    }
    return ["done"];
  });
  // A deadline already passed still runs one part, so every call progresses.
  expect(step(0)).toBeUndefined();
  expect(parts).toBe(1);
  expect(step(0)).toBeUndefined();
  expect(parts).toBe(2);
  // A step without a deadline runs the rest and returns the result.
  expect(step()).toEqual(["done"]);
  expect(parts).toBe(5);
});

test("a sliced step starts its builder once, on the first call", { tag: "@logic" }, () => {
  let started = 0;
  const step = sliced(function* () {
    started++;
    yield;
    return 1;
  });
  expect(started).toBe(0);
  step(0);
  step(0);
  expect(started).toBe(1);
});

// Cubes laid over one another: enough repeated vertices for several
// 8,192-vertex slices.
const cubes = () => {
  const parts = [];
  for (let i = 0; i < 500; i++) parts.push(new THREE.BoxGeometry(1, 1, 1).translate(i % 7, 0, 0).toNonIndexed());
  const merged = new THREE.BufferGeometry(),
    count = parts.reduce((n, g) => n + g.attributes.position.count, 0);
  for (const name of ["position", "normal", "uv"]) {
    const { itemSize } = parts[0].attributes[name],
      array = new Float32Array(count * itemSize);
    let at = 0;
    for (const g of parts) {
      array.set(g.attributes[name].array, at);
      at += g.attributes[name].array.length;
    }
    merged.setAttribute(name, new THREE.BufferAttribute(array, itemSize));
  }
  return merged;
};

test("welding in slices gives the same geometry as welding whole, pausing between slices", { tag: "@logic" }, () => {
  const whole = cubes(),
    pieces = cubes();
  expect(pieces.attributes.position.count).toBeGreaterThan(8192 * 2);
  weldVertices(THREE, whole);
  let yields = 0;
  const run = weldInSlices(THREE, pieces);
  for (let next = run.next(); !next.done; next = run.next()) yields++;
  // 18,000 vertices: two pauses between three slices, one before the rebuild.
  expect(yields).toBe(3);
  expect(pieces.index.array).toEqual(whole.index.array);
  for (const name of Object.keys(whole.attributes)) {
    expect(pieces.attributes[name].array).toEqual(whole.attributes[name].array);
  }
});
