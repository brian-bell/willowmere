import { test, expect } from "@playwright/test";
import { showCameraControls } from "./camera-controls.js";

// /next.html draws the village's scenery on WebGPURenderer, on WebGPU or on its
// WebGL 2 backend, and shows the world the game shows (docs/architecture.md,
// "The new renderer").

const BACKENDS = { webgpu: "", webgl: "&backend=webgl" };

/** The page's errors and warnings from here on. */
function watchConsole(page) {
  const complaints = [];
  page.on("pageerror", (error) => complaints.push(String(error)));
  page.on("console", (message) => {
    if (["error", "warning"].includes(message.type())) complaints.push(message.text());
  });
  return complaints;
}

async function skipWithoutWebGPU(page, backend) {
  if (backend !== "webgpu") return;
  // Asked on the server's own origin: WebGPU needs a secure context.
  await page.goto("/package.json");
  const adapter = await page.evaluate(async () => !!(await navigator.gpu?.requestAdapter()));
  test.skip(!adapter, "This browser has no WebGPU.");
}

const diagnostics = (page) => page.evaluate(() => window.__willowmere.getDiagnostics());
const frames = (page, count) =>
  page.evaluate(async (count) => {
    for (let i = 0; i < count; i++) await new Promise(requestAnimationFrame);
  }, count);

/** Opens the new page with nothing moving by itself. */
async function openStill(page, backend = "webgpu") {
  await page.emulateMedia({ reducedMotion: "reduce" });
  await page.goto(`/next.html?resolution=fixed${BACKENDS[backend]}`);
  await expect(page.locator("#loading")).toHaveClass(/loaded/);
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

/** Whether a part of the picture differs from one moment to the next. */
async function changes(page, clip) {
  await frames(page, 4);
  const before = await page.screenshot({ clip });
  await page.waitForTimeout(400);
  return !before.equals(await page.screenshot({ clip }));
}

/** The middle of the picture, clear of the controls and messages, averaged over 35 x 19 blocks. */
async function blocks(page) {
  const png = await page.screenshot({ clip: { x: 300, y: 268, width: 1120, height: 608 } });
  return page.evaluate(async (png) => {
    const width = 35,
      height = 19,
      picture = await (await fetch(`data:image/png;base64,${png}`)).blob(),
      small = await createImageBitmap(picture, {
        resizeWidth: width,
        resizeHeight: height,
        resizeQuality: "high",
      }),
      context = new OffscreenCanvas(width, height).getContext("2d");
    context.drawImage(small, 0, 0);
    return [...context.getImageData(0, 0, width, height).data].filter((_, i) => i % 4 < 3);
  }, png.toString("base64"));
}

/** How far apart two pictures' blocks are, of 255: on average, and in the worst. */
function distance(a, b) {
  const apart = a.map((value, i) => Math.abs(value - b[i]));
  return {
    mean: apart.reduce((sum, value) => sum + value) / apart.length,
    most: Math.max(...apart),
  };
}

for (const backend of Object.keys(BACKENDS)) {
  test(`the village draws on ${backend} in every view and quality with a clean console`, async ({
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
  test(`${backend} compiles the scenery before its first picture, whatever comes into view later`, async ({
    page,
  }) => {
    await skipWithoutWebGPU(page, backend);
    await page.addInitScript(() => {
      window.compiled = [];
      const note = (owner, name, label) => {
        const make = owner[name];
        owner[name] = function (...args) {
          window.compiled.push(label(...args));
          return make.apply(this, args);
        };
      };
      if (window.GPUDevice)
        for (const name of ["createRenderPipeline", "createRenderPipelineAsync"])
          note(GPUDevice.prototype, name, ({ label }) => label);
      note(WebGL2RenderingContext.prototype, "linkProgram", () => "program");
    });
    await openStill(page, backend);
    await frames(page, 4);
    const before = await page.evaluate(() => window.compiled.splice(0).length);
    // Fifty-odd when this was written; none would say that nothing is counted.
    expect(before).toBeGreaterThan(30);
    await page.locator("#view-toggle").click();
    for (const [x, z] of [[-2.8, 6.2], [8.2, 8.2], [-14, 12]])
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
    expect(await page.evaluate(() => window.compiled)).toEqual([]);
  });

  test(`${backend} draws the same picture as the game`, async ({ page }) => {
    await skipWithoutWebGPU(page, backend);
    // Beside a lamp on the way to the kitchen garden, with no water or people
    // in view: light, shade, leaves and sky by day, and the lamps at blue hour.
    const shoot = async () => {
      await page.locator("#view-toggle").click();
      await page.evaluate(() => window.__willowmere.moveTo(-8, 14, -2.4));
      await page.waitForTimeout(500);
      const day = await blocks(page);
      await page.locator("#settings").click();
      await page.locator("#day-select").selectOption("dusk");
      await page.locator("#settings-dialog .close-modal").click();
      // The light eases over; after six seconds a ten-thousandth of it is left.
      await page.waitForTimeout(6000);
      return { day, dusk: await blocks(page) };
    };
    await openStill(page, backend);
    const next = await shoot();
    // The country around the village is not on the new page yet.
    await page.route(
      /\/src\/regions\/(millpond|orchard|market|heron|marsh|wood|allotments|quarry|barrows|school|outskirts)\.js/,
      (route) => route.abort(),
    );
    await page.goto("/?resolution=fixed");
    await page.waitForFunction(() => window.__willowmere);
    await page.locator("#start").click();
    await showCameraControls(page);
    const game = await shoot();
    for (const hour of ["day", "dusk"]) {
      const { mean, most } = distance(game[hour], next[hour]);
      // Measured: half a level, and 23 in the block where some of the game's
      // wildflowers stand.
      expect(mean, hour).toBeLessThan(1);
      expect(most, hour).toBeLessThan(40);
    }
  });

  test(`${backend} draws each of the village's own materials as the game does`, async ({ page }) => {
    await skipWithoutWebGPU(page, backend);
    // Any page on the dev server will do; the fixture brings its own renderers.
    await page.goto("/package.json");
    const [game, next] = await page.evaluate(async (backend) => {
      const { drawSpecimens } = await import("/tests/next-materials-fixture.js");
      return [await drawSpecimens("game"), await drawSpecimens(backend)];
    }, backend);
    for (const [specimen, colours] of Object.entries(game)) {
      const { mean, most } = distance(colours, next[specimen]);
      // Measured: three quarters of a level, and 25 where the two smooth a
      // thin blade's edge differently.
      expect(mean, specimen).toBeLessThan(1);
      expect(most, specimen).toBeLessThan(40);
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

test("the new page's scenery is the game's, object for object", async ({ page }) => {
  await page.emulateMedia({ reducedMotion: "reduce" });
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
  await page.goto("/next.html?resolution=fixed&backend=webgl");
  await page.waitForFunction(() => window.__willowmere);
  const next = await print();
  await page.goto("/?resolution=fixed");
  await page.waitForFunction(() => window.__willowmere);
  await page.locator("#start").click();
  const game = await print();
  // 374 objects when this was written; an empty list would equal another.
  expect(game.length).toBeGreaterThan(300);
  expect(next).toEqual(game);
});

test("the sun's map is drawn again only when something in it may have changed", async ({ page }) => {
  await openStill(page, "webgl");
  await page.locator("#view-toggle").click();
  const draws = (count, pose) =>
    page.evaluate(
      async ({ count, pose }) => {
        if (pose) window.__willowmere.moveTo(...pose);
        const seen = [];
        for (let i = 0; i < count; i++) {
          await new Promise(requestAnimationFrame);
          seen.push(window.__willowmere.getDiagnostics().drawCalls);
        }
        return seen;
      },
      { count, pose },
    );
  // At the grove, first along its edge and then back over the village.
  await draws(4, [-14, 12, 0]);
  const [turning, ...after] = await draws(6, [-14, 12, Math.PI]),
    [still] = after;
  expect(after).toEqual(Array(5).fill(still));
  expect(turning).toBeGreaterThan(still);
  await setMotion(page, true);
  // Every frame draws it while the wind blows.
  expect(new Set(await draws(5))).toEqual(new Set([turning]));
  await setMotion(page, false);
  expect(new Set(await draws(5))).toEqual(new Set([still]));
});

test("what stands behind the eye sits the sun's map out", async ({ page }) => {
  await openStill(page, "webgl");
  await page.locator("#view-toggle").click();
  // What the map draws at the grove's edge, looking one way or the other.
  const casters = async (heading) => {
    const draws = async (motion) => {
      await setMotion(page, motion);
      await frames(page, 4);
      return (await diagnostics(page)).drawCalls;
    };
    await page.evaluate((heading) => window.__willowmere.moveTo(-14, 12, heading), heading);
    return (await draws(true)) - (await draws(false));
  };
  const outward = await casters(0),
    overTheVillage = await casters(Math.PI / 2);
  // The map covers the same ground around the eye either way.
  expect(outward).toBeGreaterThan(0);
  expect(outward).toBeLessThan(overTheVillage / 3);
});

for (const [plant, pose, clip] of [
  ["reeds", [8.2, 8.2, 1.2], { x: 480, y: 680, width: 280, height: 300 }],
  ["grass", [14, 14, 0], { x: 40, y: 620, width: 500, height: 340 }],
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
