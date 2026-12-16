import { test, expect } from "@playwright/test";
import { BoxGeometry, Group, InstancedMesh, Matrix4, Mesh, MeshStandardMaterial, Scene } from "three";
import { casterReachesView, viewWedge } from "../src/game/caster-reach.js";
import { batchPieces } from "../src/batched.js";
import { createCasters } from "../src/game/casters.js";

const FLOOR = -1.4;
// Straight overhead, so a shadow falls directly under its caster.
const OVERHEAD = { x: 0, y: 1, z: 0 };
// Low in the west, so a shadow falls a long way east (+x).
const LOW_WEST = { x: -Math.SQRT1_2, y: Math.SQRT1_2, z: 0 };
// Everything with x above zero is in view.
const EAST = [[1, 0, 0, 0]];

test("a caster outside the view, whose shadow falls away from it, is left out", { tag: "@logic" }, () => {
  expect(casterReachesView({ x: -5, y: 2, z: 0 }, 1, OVERHEAD, FLOOR, EAST)).toBe(false);
  // The sun behind the view: the shadow runs further out.
  const lowEast = { x: Math.SQRT1_2, y: Math.SQRT1_2, z: 0 };
  expect(casterReachesView({ x: -5, y: 2, z: 0 }, 1, lowEast, FLOOR, EAST)).toBe(false);
});

test("a caster outside the view still counts if its shadow can reach in", { tag: "@logic" }, () => {
  // 3.4 m above the floor at 45 degrees: the shadow runs up to 4.4 m east.
  expect(casterReachesView({ x: -4, y: 2, z: 0 }, 1, LOW_WEST, FLOOR, EAST)).toBe(true);
  // Twice as far off, it falls short.
  expect(casterReachesView({ x: -8, y: 2, z: 0 }, 1, LOW_WEST, FLOOR, EAST)).toBe(false);
});

test("a caster's size counts, whichever side its centre is on", { tag: "@logic" }, () => {
  expect(casterReachesView({ x: -0.5, y: 2, z: 0 }, 1, OVERHEAD, FLOOR, EAST)).toBe(true);
  expect(casterReachesView({ x: 3, y: 2, z: 0 }, 1, OVERHEAD, FLOOR, EAST)).toBe(true);
});

test("with no planes, every caster counts", { tag: "@logic" }, () => {
  expect(casterReachesView({ x: -500, y: 2, z: 0 }, 1, OVERHEAD, FLOOR, [])).toBe(true);
});

test("a view's wedge holds what's ahead and leaves out what's behind and beside", { tag: "@logic" }, () => {
  const eye = { x: 3, z: -2 },
    forward = { x: 0, z: -1 },
    // 90 degrees across, seen from above.
    rays = [
      { x: -1, z: -1 },
      { x: 1, z: -1 },
    ],
    planes = viewWedge(eye, forward, rays, 0, 0),
    at = (x, z) => casterReachesView({ x, y: 1, z }, 0.1, OVERHEAD, FLOOR, planes);
  expect(planes).toHaveLength(2);
  expect(at(3, -10)).toBe(true);
  expect(at(0, -10)).toBe(true);
  expect(at(6, -10)).toBe(true);
  expect(at(3, 5)).toBe(false);
  expect(at(-8, -2)).toBe(false);
  expect(at(14, -2)).toBe(false);
});

test("the wedge's margin and step back only ever widen it", { tag: "@logic" }, () => {
  const eye = { x: 0, z: 0 },
    forward = { x: 1, z: 0 },
    rays = [
      { x: 1, z: -1 },
      { x: 1, z: 1 },
    ],
    at = (planes, x, z) => casterReachesView({ x, y: 1, z }, 0, OVERHEAD, FLOOR, planes),
    tight = viewWedge(eye, forward, rays, 0, 0),
    wide = viewWedge(eye, forward, rays, 0.05, 0.5);
  expect(at(tight, -0.1, 0)).toBe(false);
  expect(at(wide, -0.1, 0)).toBe(true);
  expect(at(tight, 5, 5.2)).toBe(false);
  expect(at(wide, 5, 5.2)).toBe(true);
});

test("a view spanning a half turn or more has no wedge", { tag: "@logic" }, () => {
  const rays = [
    { x: -1, z: -0.01 },
    { x: 1, z: -0.01 },
    { x: 0, z: 1 },
  ];
  expect(viewWedge({ x: 0, z: 0 }, { x: 0, z: -1 }, rays, 0.05, 0.5)).toEqual([]);
});

// With decorative motion off the new renderer keeps the sun's map until what
// casts in it changes (docs/architecture.md, "The new renderer").
test("a still world's casters are known to have changed when one comes, goes or moves", { tag: "@logic" }, () => {
  const scene = new Scene(),
    visitor = new Group(),
    body = new Mesh(new BoxGeometry()),
    flowers = new InstancedMesh(new BoxGeometry(), undefined, 4),
    ground = new Mesh(new BoxGeometry()),
    casters = createCasters(scene);
  body.castShadow = flowers.castShadow = true;
  visitor.add(body);
  scene.add(visitor, flowers, ground);
  for (const mesh of [body, flowers, ground]) casters.add(mesh);
  const afterwards = (change) => {
    change();
    scene.updateMatrixWorld();
    return [casters.changed(), casters.changed()];
  };
  afterwards(() => {});
  const once = [true, false];
  expect(afterwards(() => {})).toEqual([false, false]);
  expect(afterwards(() => visitor.position.set(2, 0, 1)), "the visitor walked").toEqual(once);
  expect(
    afterwards(() => {
      flowers.setMatrixAt(3, new Matrix4().makeTranslation(1, 0, 4));
      flowers.instanceMatrix.needsUpdate = true;
    }),
    "a flower was planted",
  ).toEqual(once);
  expect(afterwards(() => (flowers.count = 2)), "two flowers were gathered").toEqual(once);
  expect(afterwards(() => (visitor.visible = false)), "the visitor was hidden").toEqual(once);
  expect(afterwards(() => scene.remove(flowers)), "the flowers were taken away").toEqual(once);
  expect(afterwards(() => ground.position.set(0, -1, 0)), "what casts nothing moved").toEqual([
    false,
    false,
  ]);
});

// The village's reeds and tree wood are batches that span it, so their shadows
// are left out a piece at a time.
test("a batch's pieces sit out a map their shadows miss, and come back", { tag: "@logic" }, () => {
  const scene = new Scene(),
    batch = batchPieces([new BoxGeometry(), new BoxGeometry().translate(20, 0, 0)], new MeshStandardMaterial()),
    casters = createCasters(scene);
  batch.castShadow = true;
  scene.add(batch);
  casters.add(batch);
  const shown = () => [batch.getVisibleAt(0), batch.getVisibleAt(1)];
  casters.changed();
  casters.hold((sphere) => sphere.center.x - sphere.radius < 5);
  expect([batch.castShadow, shown()]).toEqual([true, [true, false]]);
  casters.release();
  expect(shown()).toEqual([true, true]);
  expect(casters.changed(), "nothing is different once released").toBe(false);
  batch.setVisibleAt(1, false);
  expect(casters.changed(), "a piece was hidden").toBe(true);
});
