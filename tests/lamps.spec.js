import { test, expect } from "@playwright/test";
import * as THREE from "three";
import { buildLamps } from "../src/village/lamps.js";

// Every lamp that is lit costs each fragment on screen, so only those whose
// light the view can show are (docs/performance.md, the checklist's lights).
function village() {
  const scene = new THREE.Scene(),
    part = () => new THREE.Object3D(),
    built = buildLamps({ T: THREE, scene, colliders: [], cyl: part, box: part, mesh: part });
  const lit = (dusk, from, towards) => {
    const camera = new THREE.PerspectiveCamera(60, 1.6, 0.1, 72);
    camera.position.set(from[0], 1.6, from[1]);
    camera.lookAt(towards[0], 1.6, towards[1]);
    camera.updateMatrixWorld();
    built.lightLanterns(dusk, camera.position, camera);
    return built.lanterns.filter((light) => light.visible).map((light) => light.position.toArray());
  };
  return { lit, readied: built.litCounts };
}
// One of the lamps on the green, and where its lantern hangs.
const LAMP = [5, -2],
  LANTERN = [5, 2.4, -2];

test("at blue hour a lamp is lit while its light can show, and not by day", { tag: "@logic" }, () => {
  const { lit, readied } = village();
  const facing = lit(1, [5, 4], LAMP);
  expect(facing).toContainEqual(LANTERN);
  // Only numbers of lights whose programs are compiled ahead.
  expect(readied).toContain(facing.length);
  expect(lit(0, [5, 4], LAMP)).toEqual([]);
});

test("a lamp just behind the eye still lights the ground ahead", { tag: "@logic" }, () => {
  expect(village().lit(1, [5, -3.5], [5, -20])).toContainEqual(LANTERN);
});

test("a view that no lamp's light reaches lights none", { tag: "@logic" }, () => {
  // From behind the cottages, looking out of the village.
  expect(village().lit(1, [0, -14], [0, -30])).toEqual([]);
});
