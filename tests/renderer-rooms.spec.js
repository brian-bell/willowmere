import { test, expect } from "@playwright/test";
import { HERON_DOOR } from "../src/regions/heron-layout.js";
import { MARKET } from "../src/regions/market-layout.js";
import { ORCHARD } from "../src/regions/orchard-layout.js";
import { ROOMS } from "../src/rooms.js";
import { distance, skipWithoutWebGPU, watchConsole } from "./backends.js";
import { PAGES, average, blocks, frames, watchCompiling } from "./pages.js";

// All eight rooms open on both of the renderer's backends, with nothing left to
// compile once a room is first drawn, and look the same on each. Each room's
// own tests play it on both.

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
  },
  // Where each room shows what its own materials and lights do.
  VIEWS = {
    bakery: { x: 0.5, z: 1.5, yaw: 0.9, pitch: -0.1 },
    rosewood: { x: 1.5, z: -5.6, yaw: 0.35, pitch: -0.05 },
    heron: { x: 1.5, z: 1, yaw: 1.3, pitch: 0 },
    windmill: { x: -1.9, z: 1.4, yaw: -0.85, pitch: 0.95 },
    "post-office": { x: 2.2, z: 2.6, yaw: 1.35, pitch: -0.12 },
    thistledown: { x: 3.2, z: 2.4, yaw: 0.6, pitch: -0.1 },
    "copper-kettle": { x: 3.2, z: 0.6, yaw: 1.4, pitch: -0.1 },
    mill: { x: 1, z: 0.6, yaw: 1.35, pitch: 0.05 },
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

// Two backends that both lost the contact shade would still match, so each
// has to show it too.
for (const [id, pose] of Object.entries(VIEWS))
  test(`${id} looks the same on WebGPU as on WebGL 2, and its contact shade darkens it on both`, async ({
    page,
  }) => {
    test.setTimeout(240000);
    await skipWithoutWebGPU(page, "webgpu");
    // Of 255. Measured on an Apple M5 in all eight rooms: the backends' pictures
    // lay at most 0.08 apart on average and 1 in one block; the shade darkened a
    // room by 2.56 (the mill) to 5.32, and by within 0.01 as much on each.
    const MEAN = 1,
      MOST = 16,
      SHADE = 1,
      APART = 0.5;
    await page.emulateMedia({ reducedMotion: "reduce" });
    const shoot = async (on) => {
      await page.goto(`${PAGES[on]}interior=${id}&resolution=fixed`);
      await page.waitForFunction(() => window.__willowmere?.getInterior().active);
      expect(await page.evaluate(() => window.__willowmere.getDiagnostics().backend)).toBe(on);
      const view = async (ao) => {
        await page.evaluate(
          ([pose, tune]) => {
            window.__willowmere.placeInterior(pose);
            window.__willowmere.tuneInterior(tune);
          },
          [pose, { ao }],
        );
        // Until it comes to rest: the mill's wheel takes a while to stop.
        for (let last, picture; ; last = picture) {
          await frames(page, 10);
          picture = await blocks(page, { style: "#bakery-view { visibility: hidden }" });
          if (last && distance(last, picture).most <= 1) return picture;
        }
      };
      return { bare: await view(false), shaded: await view(true) };
    };
    /** How much darker, in levels of 255, the contact shade makes the room. */
    const shade = ({ bare, shaded }) => average(bare) - average(shaded),
      webgl = await shoot("webgl"),
      webgpu = await shoot("webgpu"),
      { mean, most } = distance(webgl.bare, webgpu.bare);
    expect(mean).toBeLessThan(MEAN);
    expect(most).toBeLessThan(MOST);
    expect(shade(webgl), "on WebGL 2").toBeGreaterThan(SHADE);
    expect(shade(webgpu), "on WebGPU").toBeGreaterThan(SHADE);
    expect(Math.abs(shade(webgpu) - shade(webgl))).toBeLessThan(APART);
  });
