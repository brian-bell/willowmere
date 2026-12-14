import { test, expect } from "@playwright/test";
import {
  Matrix4,
  OrthographicCamera,
  PerspectiveCamera,
  Vector3,
  WebGLCoordinateSystem,
  WebGPUCoordinateSystem,
} from "three";
import { sampleWaterField, waterTimeStep } from "../src/water.js";
import { clipUnder } from "../src/water-mirror.js";
import { BACKENDS, distance, skipWithoutWebGPU, watchConsole } from "./backends.js";

// docs/water.md says what the water does. The game's (src/water.js) and the new
// renderer's (src/render/water.js) must both do it, and look the same.

const DRAWN_BY = ["game", ...Object.keys(BACKENDS)];

/** Calls one of tests/water-probe.js's experiments, which bring their own renderers. */
async function probe(page, experiment, ...args) {
  // Any page on the dev server will do.
  await page.goto("/package.json");
  return page.evaluate(
    async ({ experiment, args }) =>
      (await import("/tests/water-probe.js"))[experiment](...args),
    { experiment, args },
  );
}

test("channel boundaries, obstacles and basin walls constrain the fluid", { tag: "@logic" }, () => {
  const river = {
    size: [4.2, 42],
    depth: 0.82,
    flow: 0.44,
    obstacles: [{ x: 0.5, z: 3, radius: 0.25 }],
  };
  expect(sampleWaterField(river, 2.2, 0)[3]).toBe(0);
  expect(sampleWaterField(river, 0.5, 3)[3]).toBe(0);
  expect(sampleWaterField(river, 0, 0)[0]).toBeGreaterThan(
    sampleWaterField(river, 1.95, 0)[0],
  );
  expect(sampleWaterField(river, 0, 0)[2]).toBeGreaterThan(0);
  const basin = { size: [2.64, 2.64], radius: 1.32, hole: 0.285, depth: 0.15 };
  expect(sampleWaterField(basin, 0, 0)[3]).toBe(0);
  expect(sampleWaterField(basin, 1.4, 0)[3]).toBe(0);
  expect(sampleWaterField(basin, 0.7, 0).slice(1)).toEqual([0, 0, 1]);
  for (const [x, z] of [
    [0, 0],
    [0.5, 3],
    [0.75, 3.01],
    [2.09, 20],
  ])
    expect(sampleWaterField(river, x, z).every(Number.isFinite)).toBe(true);
  const coarse = waterTimeStep(river.size, [24, 240], river.depth);
  const fine = waterTimeStep(river.size, [64, 640], river.depth);
  expect(fine).toBeLessThan(coarse);
  expect(
    fine * Math.sqrt(9.81 * river.depth) * Math.hypot(64 / 4.2, 640 / 42),
  ).toBeLessThan(1);
});

test("a mirrored camera leaves out what lies under the water", { tag: "@logic" }, () => {
  const level = 0.4;
  for (const coordinates of [WebGLCoordinateSystem, WebGPUCoordinateSystem])
    for (const camera of [
      new PerspectiveCamera(45, 1.6, 0.1, 150),
      new OrthographicCamera(-8, 8, 5, -5, 0.1, 150),
    ]) {
      camera.coordinateSystem = coordinates;
      camera.updateProjectionMatrix();
      // Where the mirror of an eye above the water stands: under it, looking up.
      camera.position.set(3, -5, 6);
      camera.lookAt(0, 2, 0);
      camera.updateMatrixWorld();
      const whole = camera.projectionMatrix.clone(),
        cut = clipUnder(whole.clone(), camera.matrixWorld, level, coordinates),
        nearest = coordinates === WebGPUCoordinateSystem ? 0 : -1,
        see = (projection, x, y, z) =>
          new Vector3(x, y, z).applyMatrix4(
            new Matrix4().multiplyMatrices(projection, camera.matrixWorldInverse),
          );
      for (const [x, z] of [
        [0, 0],
        [2, -3],
        [-1.5, 1],
      ]) {
        expect(see(cut, x, level, z).z).toBeCloseTo(nearest, 5);
        expect(see(cut, x, level - 0.05, z).z).toBeLessThan(nearest);
        for (const y of [level + 0.05, 2, 4]) {
          const before = see(whole, x, y, z),
            after = see(cut, x, y, z);
          expect(after.z).toBeGreaterThan(nearest);
          expect(after.z).toBeLessThan(1);
          expect(after.x).toBeCloseTo(before.x, 5);
          expect(after.y).toBeCloseTo(before.y, 5);
        }
      }
    }
});

for (const drawnBy of DRAWN_BY) {
  test(`GPU ripples propagate, dissipate, keep dry cells dry and restore renderer state (${drawnBy})`, async ({
    page,
  }) => {
    await skipWithoutWebGPU(page, drawnBy);
    const errors = watchConsole(page),
      result = await probe(page, "probeWater", drawnBy);
    expect(result.rest.energy).toBe(0);
    expect(result.accepted && result.dryRejected && result.invalidRejected).toBe(true);
    expect(result.impact.maxHeight).toBeGreaterThan(0.005);
    expect(result.propagated.activeCells).toBeGreaterThan(result.impact.activeCells * 2);
    expect(result.settled.energy).toBeLessThan(result.impact.energy * 0.15);
    for (const sample of [result.impact, result.propagated, result.settled]) {
      expect(sample.finite).toBe(true);
      expect(sample.dryError).toBe(0);
      expect(sample.maxHeight).toBeLessThan(0.1);
      expect(sample.maxVelocity).toBeLessThan(1.5);
    }
    for (const [state, kept] of Object.entries(result.restored)) expect(kept, state).toBe(true);
    expect(errors).toEqual([]);
  });

  test(`a frame captures little, leaves excluded scenery out and shows it again (${drawnBy})`, async ({
    page,
  }) => {
    await skipWithoutWebGPU(page, drawnBy);
    const errors = watchConsole(page),
      result = await probe(page, "probeCaptures", drawnBy);
    // With two pools in view, each reflection draws the kept box once, and the
    // picture itself draws it and the excluded one.
    expect(result.captures).toBe(2);
    expect(result.kept).toBe(3);
    expect(result.excluded).toBe(1);
    expect(result.hidden).toBe(0);
    expect(result.visible).toBe(true);
    // However many pools there are, the new water takes the picture's colour
    // and its depth once each.
    if (drawnBy !== "game") expect(result.copies).toBe(2);
    expect(errors).toEqual([]);
  });
}

for (const backend of Object.keys(BACKENDS))
  test(`the world's six waters move and look on ${backend} as they do in the game`, async ({
    page,
  }) => {
    await skipWithoutWebGPU(page, backend);
    const errors = watchConsole(page),
      game = await probe(page, "drawWaters", "game"),
      next = await probe(page, "drawWaters", backend);
    for (const [view, { colours, dry, fields, reflected }] of Object.entries(game)) {
      for (const [id, field] of Object.entries(fields)) {
        const moved = next[view].fields[id];
        expect(moved.finite, `${id} is finite`).toBe(true);
        expect(moved.dryError, `${id} outside its banks`).toBe(0);
        // Measured: within half a percent.
        for (const measure of ["maxHeight", "maxVelocity", "foam", "energy"]) {
          const ratio = moved[measure] / field[measure];
          expect(ratio, `${id}: ${measure}`).toBeGreaterThan(0.98);
          expect(ratio, `${id}: ${measure}`).toBeLessThan(1.02);
        }
      }
      // Each reflection draws the part of its picture that the surface can show.
      expect(next[view].reflected, view).toEqual(reflected);
      const wet = (_, i) => Math.abs(colours[i] - dry[i]) > 4,
        surface = colours.filter(wet);
      expect(surface.length, view).toBeGreaterThan(100);
      const { mean, most } = distance(surface, next[view].colours.filter(wet));
      // Measured: one level and 32 on WebGPU, whose smoothing of an edge
      // differs; a third of one and 5 on WebGL 2.
      expect(mean, view).toBeLessThan(1.5);
      expect(most, view).toBeLessThan(45);
    }
    expect(errors).toEqual([]);
  });

const getWater = (page) => page.evaluate(() => window.__willowmere.getWater());

/** Waits until each of the village's pools has a reflection at `quality`. */
const reflected = (page, quality) =>
  page.waitForFunction((quality) => {
    const water = window.__willowmere?.getWater();
    // The regions' pools stream in after the village's, and a pool only
    // captures a reflection while it is in view.
    return water?.quality === quality && water.bodies.slice(0, 3).every((b) => b.reflectionReady);
  }, quality);

/** Takes a page's pools through paused motion, each quality, dusk and a new window size. */
async function exercisePools(page, initial) {
  // The village's pools come first; the regions' pools (the millpond's, the
  // marsh's, any later region's) stream in after startup, each once, in
  // whatever order they arrive by the time of this read.
  const ids = initial.bodies.map((b) => b.id);
  expect(ids.slice(0, 3)).toEqual(["river", "fountain-lower", "fountain-upper"]);
  expect(new Set(ids).size).toBe(ids.length);
  expect(initial.simulation).toBe("GPU RGBA16F");
  for (const body of initial.bodies.filter((b) => b.id.startsWith("fountain"))) {
    expect(Math.max(...body.reflectionSize)).toBeLessThan(512);
    expect(Math.min(...body.reflectionSize)).toBeGreaterThanOrEqual(64);
  }
  await page.locator("#settings").click();
  await page.locator("#motion").uncheck();
  const frozen = await getWater(page);
  await page.waitForTimeout(350);
  expect((await getWater(page)).time).toBe(frozen.time);
  for (const quality of ["balanced", "high", "performance"]) {
    await page.locator("#quality").selectOption(quality);
    await reflected(page, quality);
    const current = await getWater(page);
    expect(current.bodies.length).toBeGreaterThanOrEqual(3);
    expect(current.time).toBe(frozen.time);
    if (quality === "performance")
      expect(current.bodies[0].resolution[0]).toBeLessThan(initial.bodies[0].resolution[0]);
  }
  await page.locator("#day-select").selectOption("dusk");
  await page.locator("#motion").check();
  await page.waitForFunction(
    (time) => window.__willowmere.getWater().time > time + 0.2,
    frozen.time,
  );
  await page.setViewportSize({ width: 700, height: 950 });
  await page.waitForTimeout(300);
}

test("every village pool shares the model across quality, lighting and paused motion", async ({
  page,
}) => {
  const errors = watchConsole(page);
  // Refraction targets follow the drawing buffer, so keep its size fixed.
  await page.goto("/?resolution=fixed");
  await reflected(page, "high");
  await page.locator("#start").click();
  const initial = await getWater(page);
  // Refraction comes from the composer's own scene pass, not a second scene render.
  expect(initial.refractionSource).toBe("main pass");
  // It resolves the parts of the screen the surfaces cover, not the whole frame.
  expect(initial.refractionResolved).toBeGreaterThan(0);
  expect(initial.refractionResolved).toBeLessThan(1);
  await exercisePools(page, initial);
  const last = await getWater(page);
  expect(last.refraction).toEqual([700, 950]);
  expect(last.refractionSource).toBe("main pass");
  expect(errors).toEqual([]);
});

for (const [backend, query] of Object.entries(BACKENDS)) {
  test(`the new page's pools share the model too, on ${backend}`, async ({ page }) => {
    await skipWithoutWebGPU(page, backend);
    const errors = watchConsole(page);
    await page.goto(`/next.html?resolution=fixed${query}`);
    await expect(page.locator("#loading")).toHaveClass(/loaded/);
    await reflected(page, "high");
    await exercisePools(page, await getWater(page));
    // Every pool still holds a fluid, moving inside its banks on its new grid.
    for (const id of ["river", "fountain-lower", "fountain-upper"]) {
      const field = await page.evaluate((id) => window.__willowmere.inspectWater(id), id);
      expect(field.finite).toBe(true);
      expect(field.maxVelocity).toBeGreaterThan(0);
      expect(field.dryError).toBe(0);
    }
    expect(errors).toEqual([]);
  });

  test(`the study renders each camera angle and blue hour with live, stable fields on ${backend}`, async ({
    page,
  }) => {
    await skipWithoutWebGPU(page, backend);
    const errors = watchConsole(page);
    await page.goto(`/water-study.html?${query}`);
    await page.waitForFunction(() => window.__waterStudy?.diagnostics().frame > 8);
    for (const view of ["fountain", "low", "mill", "river"]) {
      await page.locator("#view").selectOption(view);
      await page.locator("#ripple").click();
      await page.waitForTimeout(300);
    }
    await page.locator("#light").selectOption("dusk");
    await page.waitForTimeout(200);
    const samples = await page.evaluate(() =>
      Promise.all(
        ["river", "fountain-lower", "fountain-upper"].map((id) => window.__waterStudy.inspect(id)),
      ),
    );
    for (const sample of samples) {
      expect(sample.finite).toBe(true);
      expect(sample.maxHeight).toBeGreaterThan(0);
      expect(sample.maxHeight).toBeLessThan(0.12);
      expect(sample.dryError).toBe(0);
    }
    await page.screenshot({ path: `output/water-blue-hour-${backend}.png` });
    expect(errors).toEqual([]);
  });
}

test("the game's water retains its optical model without float color attachments", async ({
  page,
}) => {
  const errors = watchConsole(page),
    state = await probe(page, "probeFallback");
  expect(state.simulation).toBe("analytic fallback");
  expect(state.refractionSource).toBe("scene capture");
  expect(state.steps).toBe(0);
  expect(state.time).toBeGreaterThan(0);
  expect(state.bodies.map((b) => b.reflectionReady)).toEqual([true]);
  // Three.js reports the deliberately withheld extension once; no rendering errors
  // or other warnings are expected from the analytical fallback.
  expect(
    errors.filter(
      (message) =>
        message !== "THREE.WebGLRenderer: EXT_color_buffer_float extension not supported.",
    ),
  ).toEqual([]);
});

test("first person's reflections draw only where each surface lies, in the same texture", async ({
  page,
}) => {
  await page.emulateMedia({ reducedMotion: "reduce" });
  await page.goto("/?resolution=fixed");
  await page.waitForFunction(() => window.__willowmere);
  await page.locator("#start").click();
  await page.waitForFunction(() => !window.__willowmere.getStreaming().pending, null, {
    timeout: 120000,
  });
  await page.locator("#camera-toggle").click();
  await page.locator("#view-toggle").click();
  // The market, looking west along the lane to the river in the distance.
  await page.evaluate(() => window.__willowmere.moveTo(36.5, 3.2, -1.75));
  await page.waitForFunction(() => !window.__willowmere.getStreaming().pending, null, {
    timeout: 60000,
  });
  await expect
    .poll(async () => {
      const { bodies } = await page.evaluate(() => window.__willowmere.getWater());
      const river = bodies.find((body) => body.id === "river");
      return river.reflectionDrawn[1] / river.reflectionSize[1];
    })
    .toBeLessThan(0.5);
  const { bodies } = await page.evaluate(() => window.__willowmere.getWater());
  const river = bodies.find((body) => body.id === "river");
  expect(river.reflectionSize[0]).toBe(river.reflectionSize[1]);
});
