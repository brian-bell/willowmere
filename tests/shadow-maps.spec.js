import { test, expect } from "@playwright/test";
import { BACKENDS, skipWithoutWebGPU } from "./backends.js";
import { testOnEach } from "./pages.js";

/** Calls one of tests/shadow-maps-fixture.js's experiments, which bring their own renderers. */
async function fixture(page, experiment, ...args) {
  // Any page on the dev server will do.
  await page.goto("/package.json");
  return page.evaluate(
    async ({ experiment, args }) =>
      (await import("/tests/shadow-maps-fixture.js"))[experiment](...args),
    { experiment, args },
  );
}

// The rebuild keeps the world as it was, its shadows included: the sun's map,
// drawn as the village draws it, casts a shadow with a soft edge, and what the
// wind moves casts a shadow that moves with it.
for (const backend of Object.keys(BACKENDS)) {
  test(`the sun's map casts a soft-edged shadow on ${backend}`, async ({ page }) => {
    await skipWithoutWebGPU(page, backend);
    const row = await fixture(page, "renderShadow", backend),
      shadowed = row[row.length >> 1],
      lit = row[4];
    // A box a quarter as wide as the view darkens the middle and not the sides.
    expect(lit).toBeGreaterThan(shadowed + 30);
    // The edge steps through values between the two rather than jumping.
    expect(row.some((value) => value > shadowed + 3 && value < lit - 3)).toBe(true);
  });

  for (const kind of ["tree", "reed"])
    test(`a ${kind}'s leaves cast a shadow that moves with the wind on ${backend}`, async ({ page }) => {
      await skipWithoutWebGPU(page, backend);
      const [first, later, again] = await fixture(page, "renderWindShadow", backend, kind);
      expect(Math.max(...first)).toBeGreaterThan(Math.min(...first) + 30);
      expect(later).not.toEqual(first);
      expect(again).toEqual(first);
    });
}

// Both hold their maps from one frame to the next, so nothing else redraws them.
// A script can take a page's graphics away only on the WebGL 2 backend.
for (const [name, url] of [
  ["room", "/?backend=webgl&interior=bakery&resolution=fixed"],
  ["pub study", "/pub-study.html?backend=webgl"],
])
  test(`a still ${name} draws its shadow maps again after a lost context`, async ({ page }) => {
    await page.emulateMedia({ reducedMotion: "reduce" });
    await page.goto(url);
    await page.waitForFunction(
      () => window.__pubStudy || window.__willowmere?.getInterior().active,
    );
    await page.waitForTimeout(1000);
    const { still, most } = await page.evaluate(async () => {
      const drawCalls = () =>
          (window.__pubStudy?.diagnostics() ?? window.__willowmere.getInterior()).drawCalls,
        still = drawCalls(),
        canvas = document.querySelector("canvas"),
        context = canvas.getContext("webgl2").getExtension("WEBGL_lose_context"),
        event = (name) =>
          new Promise((resolve) => canvas.addEventListener(name, resolve, { once: true })),
        lost = event("webglcontextlost");
      context.loseContext();
      await lost;
      await new Promise((resolve) => setTimeout(resolve));
      const restored = event("webglcontextrestored");
      context.restoreContext();
      await restored;
      // A new renderer takes the lost one's place (src/render/renderer.js) and
      // compiles what it shows before it draws, which takes many frames.
      let most = 0;
      for (let frame = 0; frame < 600 && most <= still; frame++) {
        await new Promise((resolve) => requestAnimationFrame(resolve));
        most = Math.max(most, drawCalls());
      }
      return { still, most };
    });
    expect(most).toBeGreaterThan(still);
  });

testOnEach("first person draws only the casters it can see the shadows of", async ({
  page,
  address,
}) => {
  await page.goto(`${address}resolution=fixed`);
  await page.waitForFunction(() => window.__willowmere);
  await page.locator("#start").click();
  await page.waitForFunction(() => !window.__willowmere.getStreaming().pending, null, {
    timeout: 120000,
  });
  // With motion on, the sun's map is drawn with every frame; a still one is
  // drawn only once.
  await page.locator("#settings").click();
  await page.locator("#motion").setChecked(true);
  await page.locator("#settings-dialog .close-modal").click();
  await page.locator("#camera-toggle").click();
  await page.locator("#view-toggle").click();
  /** The middle draw-call count of the frames, among the next 30, that drew the sun's map. */
  const frames = () =>
    page.evaluate(
      () =>
        new Promise((resolve) => {
          const draws = [];
          let seen = 0,
            maps = window.__willowmere.getDiagnostics().shadow.maps;
          const frame = () => {
            const { drawCalls, shadow } = window.__willowmere.getDiagnostics();
            if (shadow.maps > maps) draws.push(drawCalls);
            maps = shadow.maps;
            if (++seen < 30) requestAnimationFrame(frame);
            else resolve(draws.sort((a, b) => a - b)[draws.length >> 1]);
          };
          requestAnimationFrame(frame);
        }),
    );
  await page.waitForTimeout(500);
  // From the green, drawing every caster in the sun's box took about 580.
  expect(await frames()).toBeLessThan(400);
});
