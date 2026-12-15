import { expect } from "@playwright/test";
import { testOnEach } from "./pages.js";

const BRIDGE = { minX: 9.1, maxX: 14.9, minZ: 1.25, maxZ: 4.75 };

testOnEach("click-to-move routes across the brook to the far bank", async ({ page, address }) => {
  const errors = [];
  page.on("pageerror", (error) => errors.push(error.message));
  await page.goto(`${address}resolution=fixed`);
  await page.waitForFunction(() => window.__willowmere);
  await page.locator("#start").click();

  const route = await page.evaluate(() => {
    const game = window.__willowmere;
    return game.findPath(game.getPlayer(), { x: 19, z: -2.5 });
  });
  expect(route.length).toBeGreaterThan(0);
  expect(route.at(-1)).toEqual({ x: 19, z: -2.5 });
  expect(
    route.some(
      (p) =>
        p.x > BRIDGE.minX &&
        p.x < BRIDGE.maxX &&
        p.z > BRIDGE.minZ &&
        p.z < BRIDGE.maxZ,
    ),
  ).toBe(true);
  const blocked = await page.evaluate(
    (route) => route.filter((p) => window.__willowmere.blocked(p.x, p.z, 0.3)),
    route,
  );
  expect(blocked).toEqual([]);
  for (let i = 1; i < route.length - 1; i++)
    expect(
      Math.hypot(route[i].x - route[i - 1].x, route[i].z - route[i - 1].z),
    ).toBeLessThan(0.93);

  // Click a far-bank spot that is on screen and walk there.
  const goal = await page.evaluate(() => {
    const game = window.__willowmere;
    for (let z = 6; z >= -10; z -= 1)
      for (let x = 19; x >= 16; x -= 1) {
        const s = game.project(x, z);
        if (
          !game.blocked(x, z, 0.6) &&
          s.x > 80 &&
          s.x < innerWidth - 80 &&
          s.y > 80 &&
          s.y < innerHeight - 80
        )
          return { x, z, screen: s };
      }
    return null;
  });
  expect(goal).not.toBeNull();
  await page.mouse.click(goal.screen.x, goal.screen.y);
  await page.waitForFunction(
    ({ x, z }) => {
      const p = window.__willowmere.getPlayer();
      return Math.hypot(p.x - x, p.z - z) < 0.6;
    },
    goal,
    { timeout: 30000 },
  );
  expect(errors).toEqual([]);
});

testOnEach("unreachable and blocked clicks return no route", async ({ page, address }) => {
  await page.goto(`${address}resolution=fixed`);
  await page.waitForFunction(() => window.__willowmere);
  const routes = await page.evaluate(() => {
    const game = window.__willowmere,
      from = game.getPlayer();
    return {
      // Mid-brook and beyond the map's rim.
      water: game.findPath(from, { x: 12, z: -8 }).length,
      outside: game.findPath(from, { x: 60, z: 0 }).length,
    };
  });
  expect(routes).toEqual({ water: 0, outside: 0 });
});

testOnEach("the open country and the pocket south of the mill are reachable", async ({ page, address }) => {
  await page.goto(`${address}resolution=fixed`);
  await page.waitForFunction(() => window.__willowmere);
  const routes = await page.evaluate(() => {
    const game = window.__willowmere,
      from = game.getPlayer();
    return [
      [30, 0],
      [-40, -35],
      [40, 35],
      // Sealed by the mill, its shrubs and the old walk box's edge until the
      // map grew.
      [20, -12],
    ].map(([x, z]) => game.findPath(from, { x, z }).length);
  });
  for (const length of routes) expect(length).toBeGreaterThan(1);
});

const pickHour = (page, hour) =>
  page.evaluate((hour) => {
    const select = document.querySelector("#day-select");
    select.value = hour;
    select.dispatchEvent(new Event("change"));
    return window.__willowmere.getStreaming().pending;
  }, hour);
const lampsAre = (page, dark) =>
  page.waitForFunction(
    (dark) => window.__willowmere.getDiagnostics().lanterns.dark === dark,
    dark,
  );

testOnEach("lamps share a fixed pool of point lights", async ({ page, address }) => {
  await page.goto(`${address}resolution=fixed`);
  await page.waitForFunction(() => window.__willowmere);
  await page.locator("#start").click();
  const lanterns = () =>
    page.evaluate(() => window.__willowmere.getDiagnostics().lanterns);
  const before = await lanterns();
  expect(before.pointLights).toBe(before.pool);
  expect(before.dark).toBe(true);
  // The village has no more lamps than the pool, so from the green every
  // village lamp is lit (the market lane's lamps may have streamed in, further off).
  const villageLamps = before.lampPositions.filter(
    ([x, , z]) => Math.abs(x) <= 24 && Math.abs(z) <= 21,
  );
  expect(villageLamps.length).toBeLessThanOrEqual(before.pool);
  for (const lamp of villageLamps)
    expect(
      before.lit.some(
        (p) =>
          Math.hypot(p[0] - lamp[0], p[1] - lamp[1], p[2] - lamp[2]) < 1e-3,
      ),
    ).toBe(true);
  await pickHour(page, "dusk");
  await lampsAre(page, false);
  expect((await lanterns()).pointLights).toBe(before.pool);
});

// A lit material that compiles again stalls a frame. What streams in compiles
// shaders of its own at any hour, so blue hour counts against the same visit by day.
testOnEach("blue hour, begun while the map streams in, compiles no lit shader the day does without", async ({ page, address }) => {
  await page.addInitScript(() => {
    localStorage.clear();
    window.__litShaders = new Set();
    const note = (source) => {
      // Three.js labels a program with the name of the first material to need it, and
      // materials that share one stream in in any order.
      if (source.includes("directDiffuse")) window.__litShaders.add(source.replace(/^#define SHADER_NAME .*$/m, ""));
    };
    const { shaderSource } = WebGL2RenderingContext.prototype;
    WebGL2RenderingContext.prototype.shaderSource = function (shader, source) {
      note(source);
      return shaderSource.call(this, shader, source);
    };
    if (!window.GPUDevice) return;
    const { createShaderModule } = GPUDevice.prototype;
    GPUDevice.prototype.createShaderModule = function (module) {
      note(module.code);
      return createShaderModule.call(this, module);
    };
  });
  const programs = () => page.evaluate(() => window.__willowmere.getDiagnostics().programs);
  /** Visits by day, or from blue hour's start, until the map is in; returns the lit shaders compiled. */
  const visit = async (dusk) => {
    await page.goto(`${address}resolution=fixed`);
    await page.waitForFunction(() => window.__willowmere);
    await page.locator("#start").click();
    if (dusk) {
      expect(await pickHour(page, "dusk")).toBeGreaterThan(0);
      await lampsAre(page, false);
    }
    await page.waitForFunction(() => !window.__willowmere.getStreaming().pending);
    await page.keyboard.down("d");
    await page.waitForTimeout(1500);
    await page.keyboard.up("d");
    await page.waitForTimeout(1000);
    return page.evaluate(() => [...window.__litShaders]);
  };
  const byDay = new Set(await visit(false));
  expect(byDay.size).toBeGreaterThan(0);
  const atDusk = await visit(true);
  expect(atDusk.filter((source) => !byDay.has(source)).length).toBe(0);
  // Nor does the day's return compile anything.
  const compiled = await programs();
  await pickHour(page, "day");
  await lampsAre(page, true);
  expect(await programs()).toBe(compiled);
});

testOnEach("a lantern lights the ground in its reach at blue hour, and only there", async ({ page, address }) => {
  await page.goto(`${address}resolution=fixed`);
  await page.waitForFunction(() => window.__willowmere);
  await page.locator("#start").click();
  // The lamp west of the fountain. Its lantern reaches 4 m from 2.4 m up. How
  // much brighter the ground under it is than the ground out of its reach,
  // which also depends on what each is made of, so it counts only against the
  // same ground by day.
  const contrast = () =>
    page.evaluate(
      ([lampX, lampZ]) =>
        new Promise((resolve) =>
          // Runs after the game's own callback, while the canvas still holds its frame.
          requestAnimationFrame(() => {
            const game = window.__willowmere,
              canvas = document.querySelector("#scene"),
              picture = new OffscreenCanvas(canvas.width, canvas.height).getContext("2d"),
              scale = canvas.width / canvas.clientWidth;
            picture.drawImage(canvas, 0, 0);
            const brightness = (x, z) => {
              const point = game.project(x, z),
                left = Math.round(point.x * scale) - 4,
                top = Math.round(point.y * scale) - 4,
                patch = picture.getImageData(left, top, 9, 9).data;
              let sum = 0;
              for (let i = 0; i < patch.length; i += 4) sum += patch[i] + patch[i + 1] + patch[i + 2];
              return sum / (3 * 81);
            };
            const ring = (radius) =>
              Array.from({ length: 8 }, (_, i) =>
                brightness(
                  lampX + Math.cos((i * Math.PI) / 4) * radius,
                  lampZ + Math.sin((i * Math.PI) / 4) * radius,
                ),
              ).sort((a, b) => a - b)[4];
            resolve(ring(0.9) / ring(5.5));
          }),
        ),
      [-4, -1],
    );
  // The view settles on the player first.
  await page.waitForTimeout(1500);
  const day = await contrast();
  await pickHour(page, "dusk");
  // The light eases in over a few seconds.
  await page.waitForTimeout(4000);
  const dusk = await contrast();
  expect(dusk / day).toBeGreaterThan(1.5);
});
