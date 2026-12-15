import { test, expect } from "@playwright/test";
import { ROOMS } from "../src/rooms.js";

// Where two surfaces that look different lie in one plane, the depth test shows
// one or the other from one frame to the next, and the place flickers as the
// visitor moves a few millimetres. From every place a visitor can stand in each
// room, on every storey, nothing they can see does
// (tests/shared-depth-fixture.js).
for (const id of Object.keys(ROOMS))
  test(`no two looks share a surface anywhere a visitor sees in ${ROOMS[id].name}`, async ({ page }) => {
    // Any page on the dev server will do; the fixture brings its own renderer.
    await page.goto("/package.json");
    const { eyes, found } = await page.evaluate(async (id) => {
      const { openRoom, reachableEyes, sharedFronts, upperStoreys } = await import("/tests/shared-depth-fixture.js");
      const built = await openRoom(id);
      const eyes = reachableEyes(built, { levels: upperStoreys(id) });
      return { eyes: eyes.length, found: sharedFronts(built.room, eyes) };
    }, id);
    expect(eyes).toBeGreaterThan(50);
    expect(
      found.map(({ looks, kind, at, facing, from, pixels }) => `${pixels} px of ${kind} at ${at} facing ${facing}, seen from ${[from.x, from.y, from.z].map((v) => v.toFixed(2))}: ${looks.join(" and ")}`),
    ).toEqual([]);
  });
