import { test, expect } from "@playwright/test";
import { BACKENDS, distance, skipWithoutWebGPU, watchConsole } from "./backends.js";
import { showCameraControls } from "./camera-controls.js";
import { PAGES, blocks, frames, watchCompiling } from "./pages.js";

// /next.html plays the whole game on WebGPURenderer, on WebGPU or on its WebGL 2
// backend, and shows the world the game shows (docs/architecture.md, "The new
// renderer"). The game's own tests play it there too (testOnEach in pages.js).

/** Where the two renderers' pictures are compared, with no people in view. */
const PLACES = {
  // Beside a lamp on the way to the kitchen garden: light, shade, leaves and
  // sky by day, and the lamps at blue hour.
  lamp: [-8, 14, -2.4],
  river: [8.4, 12, 0.9],
  // The millpond's weir, with the water falling over it.
  weir: [12, -20.6, 3.14],
  // Under the old wood's trees, where the light slants in.
  wood: [-35.5, 0, -2],
};

const diagnostics = (page) => page.evaluate(() => window.__willowmere.getDiagnostics());

/** Opens one of the pages with the whole map in and nothing moving by itself. */
async function openStill(page, on) {
  await page.emulateMedia({ reducedMotion: "reduce" });
  await page.goto(`${PAGES[on]}resolution=fixed`);
  await expect(page.locator("#loading")).toHaveClass(/loaded/);
  await page.waitForFunction(() => !window.__willowmere.getStreaming().pending);
  // A visitor whose save says they have started is not asked again.
  if (!(await page.locator("#game.playing").count())) await page.locator("#start").click();
  await showCameraControls(page);
}

async function setMotion(page, on) {
  await page.locator("#settings").click();
  await page.locator("#motion").setChecked(on);
  await page.locator("#settings-dialog .close-modal").click();
}

async function setQuality(page, quality) {
  await page.locator("#settings").click();
  await page.locator("#quality").selectOption(quality);
  await page.locator("#settings-dialog .close-modal").click();
}

/** Whether a part of the picture, without what lies over it, differs from one moment to the next. */
async function changes(page, clip) {
  const shoot = () =>
    page.screenshot({ clip, style: "canvas ~ * { visibility: hidden }" });
  await frames(page, 4);
  const before = await shoot();
  await page.waitForTimeout(400);
  return !before.equals(await shoot());
}

for (const backend of Object.keys(BACKENDS)) {
  test(`the game draws on ${backend} in every view and quality with a clean console`, async ({
    page,
  }) => {
    await skipWithoutWebGPU(page, backend);
    const complaints = watchConsole(page);
    await openStill(page, backend);
    expect((await diagnostics(page)).backend).toBe(backend);
    // Each size of shadow map comes back after another has taken its place.
    const sizes = [];
    const note = async () => {
      await frames(page, 4);
      sizes.push((await diagnostics(page)).shadow.mapSize);
    };
    await note();
    for (const quality of ["high", "performance", "balanced", "high"]) {
      await setQuality(page, quality);
      await note();
      await page.locator("#view-toggle").click();
      await note();
      await page.locator("#view-toggle").click();
      await note();
    }
    expect(sizes).toEqual([
      2048, 2048, 4096, 2048, 1024, 1024, 1024, 1536, 2048, 1536, 2048, 4096, 2048,
    ]);
    expect(complaints).toEqual([]);
  });

  // A first visitor's page stopped for three seconds when they first entered
  // first person, while WebGPU compiled what is seen only from there.
  test(`${backend} compiles what it draws before it is seen, wherever the visitor goes`, async ({
    page,
  }) => {
    await skipWithoutWebGPU(page, backend);
    const compiled = await watchCompiling(page);
    await openStill(page, backend);
    await frames(page, 4);
    // Over a hundred when this was written; none would say that nothing is counted.
    expect((await compiled()).length).toBeGreaterThan(60);
    await page.locator("#view-toggle").click();
    // About the village, and then in each of the regions.
    for (const [x, z] of [...Object.values(PLACES), [8.2, 8.2], [8.6, -25.8], [7.8, 31.2], [-6.5, 28.6], [-34, 34], [36.6, 27]])
      for (const heading of [0, 1.6, 3.1, 4.7]) {
        await page.evaluate((pose) => window.__willowmere.moveTo(...pose), [x, z, heading]);
        await frames(page, 4);
      }
    await page.locator("#settings").click();
    await page.locator("#day-select").selectOption("dusk");
    await page.locator("#settings-dialog .close-modal").click();
    await page.locator("#view-toggle").click();
    // All the way out, where the trees take their simplest shapes.
    for (let i = 0; i < 12; i++) await page.locator("#zoom-out").click({ force: true });
    await expect.poll(async () => (await diagnostics(page)).camera.viewHeight).toBeGreaterThan(38);
    await frames(page, 4);
    expect(await compiled()).toEqual([]);
  });

  // A first visitor's page stopped for over a second as its loading view lifted:
  // its first frames made the pipelines for the sun's map, the glow, the output
  // and the water's solver, and the browser draws nothing more until a pipeline
  // made within a frame has compiled. Later, each streamed piece's shadow
  // stopped a frame the same way. One made aside stops nothing.
  if (backend === "webgpu")
    test("WebGPU makes no pipeline within a frame, from the first frame until the map is in", async ({
      page,
    }) => {
      await skipWithoutWebGPU(page, backend);
      await page.addInitScript(() => {
        window.made = { within: [], aside: 0 };
        const { createRenderPipeline, createRenderPipelineAsync } = GPUDevice.prototype;
        // The game's hooks are set as its frames are about to begin.
        GPUDevice.prototype.createRenderPipeline = function (descriptor) {
          if (window.__willowmere) window.made.within.push(descriptor.label);
          return createRenderPipeline.call(this, descriptor);
        };
        GPUDevice.prototype.createRenderPipelineAsync = function (descriptor) {
          if (window.__willowmere) window.made.aside++;
          return createRenderPipelineAsync.call(this, descriptor);
        };
      });
      await page.goto(`${PAGES.webgpu}resolution=fixed`);
      // How long the page takes to open is not what this asks.
      await expect(page.locator("#loading")).toHaveClass(/loaded/, { timeout: 60000 });
      await page.waitForFunction(() => !window.__willowmere.getStreaming().pending);
      await frames(page, 10);
      const { within, aside } = await page.evaluate(() => window.made);
      expect(within).toEqual([]);
      // Some twenty for the first frames and more for the streamed pieces when
      // this was written; none would say that nothing is counted.
      expect(aside).toBeGreaterThan(30);
    });

  test(`${backend} draws the same picture as the game`, async ({ page }) => {
    await skipWithoutWebGPU(page, backend);
    const shoot = async () => {
      const pictures = {},
        visit = async (hour) => {
          for (const [place, pose] of Object.entries(PLACES)) {
            await page.evaluate((pose) => window.__willowmere.moveTo(...pose), pose);
            await page.waitForTimeout(500);
            pictures[`${place} by ${hour}`] = await blocks(page);
          }
        };
      await page.locator("#view-toggle").click();
      await visit("day");
      await page.locator("#settings").click();
      await page.locator("#day-select").selectOption("dusk");
      await page.locator("#settings-dialog .close-modal").click();
      // The light eases over; after six seconds a ten-thousandth of it is left.
      await page.waitForTimeout(6000);
      await visit("dusk");
      return pictures;
    };
    await openStill(page, backend);
    const next = await shoot();
    // In daylight and from above again.
    await page.evaluate(() => localStorage.clear());
    await openStill(page, "game");
    const game = await shoot();
    for (const [view, colours] of Object.entries(game)) {
      const { mean, most } = distance(colours, next[view]);
      // Measured: two thirds of a level, and 23 in the block where some of the
      // game's wildflowers stand.
      expect(mean, view).toBeLessThan(1);
      expect(most, view).toBeLessThan(40);
    }
  });

  test(`${backend} draws each of the village's, the regions' and the rooms' own materials as the game does`, async ({ page }) => {
    await skipWithoutWebGPU(page, backend);
    // Any page on the dev server will do; the fixture brings its own renderers.
    await page.goto("/package.json");
    const [game, next] = await page.evaluate(async (backend) => {
      const { drawSpecimens } = await import("/tests/next-materials-fixture.js");
      return [await drawSpecimens("game"), await drawSpecimens(backend)];
    }, backend);
    for (const [specimen, colours] of Object.entries(game)) {
      const { mean, most } = distance(colours, next[specimen]);
      // Measured: no difference on WebGL 2; on WebGPU up to nine tenths of a
      // level, and 22 where the two smooth a thin blade's edge differently.
      expect(mean, specimen).toBeLessThan(1.1);
      expect(most, specimen).toBeLessThan(30);
    }
  });

  test(`the tree study draws on ${backend}, and its breeze moves the leaves`, async ({ page }) => {
    await skipWithoutWebGPU(page, backend);
    const complaints = watchConsole(page);
    await page.goto(`/tree-study.html?${BACKENDS[backend]}`);
    await expect(page.locator("canvas")).toBeVisible();
    const crown = { x: 650, y: 250, width: 300, height: 250 };
    for (const tree of ["broadleaf", "amber", "willow"]) {
      await page.locator("#specimen").selectOption(tree);
      expect(await changes(page, crown), `${tree} in the breeze`).toBe(true);
      await page.locator("#wind").click();
      await page.waitForTimeout(300);
      expect(await changes(page, crown), `${tree} without it`).toBe(false);
      await page.locator("#wind").click();
    }
    expect(complaints).toEqual([]);
  });
}

// The engine plan: both pages read the same save.
test("what is done on either page is there on the other", async ({ page }) => {
  const state = () => page.evaluate(() => window.__willowmere.getState()),
    play = async (on) => {
      await openStill(page, on);
      return state();
    };
  const fresh = await play("game");
  expect(fresh.quests.mabel).toBe(false);
  // Mabel's quest on the game's page…
  await page.evaluate(() => window.__willowmere.moveTo(-5, 2));
  await expect(page.locator("#interaction")).toContainText("Mabel");
  await page.keyboard.press("e");
  await page.locator("#dialogue-next").click();
  const met = await state();
  expect(met.quests.mabel).toBe(true);
  // …counts on the new one, and the view taken there is the game's next.
  expect(await play("webgl")).toEqual(met);
  await page.locator("#view-toggle").click();
  const left = await state();
  expect(left.viewMode).toBe("first-person");
  expect(await play("game")).toEqual(left);
});

test("the new page's scenery is the game's, object for object", async ({ page }) => {
  const print = async () => {
    // What shows follows the zoom, and the lamps' lights go where the view is,
    // so both must have eased to the same height and place. A jump takes the
    // view straight there.
    await page.evaluate(() => window.__willowmere.moveTo(-2.8, 6.2));
    await frames(page, 2);
    await expect
      .poll(async () => (await diagnostics(page)).camera.viewHeight)
      .toBeCloseTo(18, 2);
    return page.evaluate(() => window.__willowmere.getSceneryFingerprint());
  };
  await openStill(page, "webgl");
  const next = await print();
  await openStill(page, "game");
  const game = await print();
  // 299 objects once the ground's contact shadows drew as one; an empty list
  // would equal another.
  expect(game.length).toBeGreaterThan(250);
  expect(next).toEqual(game);
});

// The engine plan: the regions' hooks and shader materials move to the
// material library, since the new renderer draws such a material plain.
test("the whole map, the regions' included, draws through the new page's own materials", async ({ page }) => {
  await openStill(page, "webgl");
  expect(await page.evaluate(() => window.__willowmere.getShaderHooks())).toEqual([]);
  await openStill(page, "game");
  // The game's own reeds in the marsh sway by a hook, so the list above could hold them.
  expect(await page.evaluate(() => window.__willowmere.getShaderHooks())).toContain("Cattail heads · Marsh reeds");
});

test("the sun's map is drawn again only when something in it may have changed", async ({ page }) => {
  await openStill(page, "webgl");
  await page.locator("#view-toggle").click();
  /** How many maps ten frames draw, the visitor turning to `heading` first if given. */
  const maps = (heading) =>
    page.evaluate(async (heading) => {
      const { getDiagnostics, moveTo } = window.__willowmere,
        before = getDiagnostics().shadow.maps;
      if (heading !== undefined) moveTo(-14, 12, heading);
      for (let i = 0; i < 10; i++) await new Promise(requestAnimationFrame);
      return getDiagnostics().shadow.maps - before;
    }, heading);
  await maps(0);
  expect(await maps()).toBe(0);
  expect(await maps(-2.8)).toBeGreaterThan(0);
  expect(await maps()).toBe(0);
  // Every frame draws it while things move.
  await setMotion(page, true);
  expect(await maps()).toBe(10);
  await setMotion(page, false);
  await maps();
  expect(await maps()).toBe(0);
});

test("what stands behind the eye sits the sun's map out", async ({ page }) => {
  await openStill(page, "webgl");
  await page.locator("#view-toggle").click();
  // What the map draws at the grove's edge, looking one way or the other: its
  // own draws in a frame that turns the eye a hair, which draws it once. Not the
  // frame's draws less those of the frame before: the reflections follow the eye
  // too, and draw a pool in some frames and not others. With motion off the
  // village's people stand still meanwhile, and their shadows with them.
  const casters = (heading) =>
    page.evaluate(async (heading) => {
      const { getDiagnostics, moveTo } = window.__willowmere,
        frame = () => new Promise(requestAnimationFrame);
      moveTo(-14, 12, heading);
      for (let i = 0; i < 4; i++) await frame();
      const before = getDiagnostics().shadow.maps;
      moveTo(-14, 12, heading + 0.001);
      await frame();
      const { shadow } = getDiagnostics();
      return shadow.maps === before + 1 ? shadow.draws : NaN;
    }, heading);
  const outward = await casters(0),
    overTheVillage = await casters(Math.PI / 2);
  // The map covers the same ground around the eye either way.
  expect(outward).toBeGreaterThan(0);
  expect(outward).toBeLessThan(overTheVillage / 3);
});

// The reeds on the bank, clear of the flowing river, and the grass below the
// willows' swaying shadows.
for (const [plant, pose, clip] of [
  ["reeds", [8.2, 8.2, 1.2], { x: 180, y: 470, width: 160, height: 190 }],
  ["grass", [14, 14, 0], { x: 40, y: 670, width: 500, height: 290 }],
])
  test(`the wind bends the ${plant}, and nothing else does`, async ({ page }) => {
    await openStill(page, "webgl");
    await page.locator("#view-toggle").click();
    // Nothing else in this part of the picture can move.
    await page.evaluate((pose) => window.__willowmere.moveTo(...pose), pose);
    expect(await changes(page, clip)).toBe(false);
    await setMotion(page, true);
    expect(await changes(page, clip)).toBe(true);
  });
