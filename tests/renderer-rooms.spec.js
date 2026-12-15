import { test, expect } from "@playwright/test";
import { HERON_DOOR } from "../src/regions/heron-layout.js";
import { MARKET } from "../src/regions/market-layout.js";
import { ORCHARD } from "../src/regions/orchard-layout.js";
import { ROOMS } from "../src/rooms.js";
import { skipWithoutWebGPU, watchConsole } from "./backends.js";
import { PAGES, frames, watchCompiling } from "./pages.js";

// All eight rooms open on both of the renderer's backends, with nothing left to
// compile once a room is first drawn. Each room's own tests play it on both.

const BACKENDS = ["webgpu", "webgl"],
  before = ({ x, z, d }, aside) => ({ x: x + aside, z: z + d / 2 + 0.6 }),
  // Where a visitor stands at each room's door.
  DOORSTEPS = {
    bakery: { x: 0.6, z: -5 },
    rosewood: { x: -7, z: -2.6 },
    heron: HERON_DOOR,
    windmill: { x: ORCHARD.windmill.x + 1.6, z: ORCHARD.windmill.z + 1.6 },
    "post-office": before(MARKET.postOffice, 0.7),
    thistledown: { x: -15, z: -0.1 },
    "copper-kettle": before(MARKET.teaRoom, 0),
    mill: { x: 17, z: -3.9 },
  };

const inside = (page) => page.evaluate(() => window.__willowmere.getInterior());

for (const backend of BACKENDS)
  test(`every room opens and lets you out again on ${backend}, with nothing left to compile and a clean console`, async ({
    page,
  }) => {
    test.setTimeout(300000);
    await skipWithoutWebGPU(page, backend);
    const complaints = watchConsole(page),
      compiled = await watchCompiling(page);
    await page.goto(`${PAGES[backend]}resolution=fixed`);
    await page.waitForFunction(() => window.__willowmere && !window.__willowmere.getStreaming().pending);
    await page.locator("#start").click();
    for (const [id, { invitation }] of Object.entries(ROOMS)) {
      await page.evaluate(({ x, z }) => window.__willowmere.moveTo(x, z), DOORSTEPS[id]);
      await expect(page.locator("#interaction")).toContainText(invitation);
      const outside = await page.evaluate(() => window.__willowmere.getPlayer());
      await page.keyboard.press("e");
      await page.waitForFunction((id) => {
        const { active, room } = window.__willowmere.getInterior();
        return active && room === id;
      }, id);
      await expect(page).toHaveURL(new RegExp(`interior=${id}`));
      await frames(page, 4);
      await compiled();
      // All the way round, up and down, and once more in the evening.
      const { position, night } = await inside(page);
      for (const light of [!night, night]) {
        await page.locator("#bakery-menu").click();
        await page.locator("#bakery-light").click();
        await page.locator("#bakery-resume").click();
        expect((await inside(page)).night, id).toBe(light);
        for (const pitch of [-0.7, 0.1, 0.8])
          for (const yaw of [0, 1.3, 2.6, 3.9, 5.2]) {
            await page.evaluate((pose) => window.__willowmere.placeInterior(pose), {
              ...position,
              yaw,
              pitch,
            });
            await frames(page, 2);
          }
      }
      expect(await compiled(), id).toEqual([]);
      await page.locator("#bakery-menu").click();
      await page.locator("#bakery-exit").click();
      await page.waitForFunction(() => !window.__willowmere.getInterior().active);
      await expect(page).not.toHaveURL(/interior=/);
      expect(await page.evaluate(() => window.__willowmere.getPlayer()), id).toEqual(outside);
    }
    expect(complaints).toEqual([]);
  });
