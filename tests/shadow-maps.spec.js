import { test, expect } from "@playwright/test";
import { testOnEach } from "./pages.js";

for (const light of ["directional", "spot"])
  test(`a ${light} light's map, drawn depth only in its own pass, casts a soft-edged shadow`, async ({ page }) => {
    // Any page on the dev server will do; the fixture brings its own renderer.
    await page.goto("/package.json");
    const result = await page.evaluate(async (light) => {
      const { renderShadow } = await import("/tests/shadow-maps-fixture.js");
      return renderShadow(light);
    }, light);
    expect(result.error).toBe(0);
    // The casters left the map's colour as it was cleared: no fragment wrote any.
    expect(result.mapColours).toBe(1);
    const { row } = result,
      shadowed = row[row.length >> 1],
      lit = row[4];
    // A box a quarter of the floor's width darkens the middle and not the sides.
    expect(lit).toBeGreaterThan(shadowed + 30);
    // The edge steps through values between the two rather than jumping.
    expect(row.some((value) => value > shadowed + 3 && value < lit - 3)).toBe(true);
    // A caster whose shadow misses the view sits the map out, for that map only.
    expect(new Set(result.rowWithoutCasters)).toEqual(new Set([lit]));
    expect(result.stillCasts).toBe(true);
    expect(result.resized).toBe(true);
    expect(result.errorAfterResize).toBe(0);
    // And it all comes back after a lost context, exactly as it was.
    expect(result.errorAfterRestore).toBe(0);
    expect(result.rowAfterRestore).toEqual(row);
  });

for (const kind of ["tree", "reed"])
  test(`a ${kind}'s leaves in the wind cast a shadow, and write no colour to its map either`, async ({ page }) => {
    await page.goto("/package.json");
    const { row, mapColours } = await page.evaluate(async (kind) => {
      const { renderWindShadow } = await import("/tests/shadow-maps-fixture.js");
      return renderWindShadow(kind);
    }, kind);
    expect(Math.max(...row)).toBeGreaterThan(Math.min(...row) + 30);
    expect(mapColours).toBe(1);
  });

// Sent again in the middle of the view, they cost a whole frame's store and load (src/posed-skeleton.js).
for (const [kind, figures] of [
  ["deer", 2],
  ["schoolchildren", 1],
])
  test(`the moving ${kind} send their bones to the GPU once a frame, for the map and the view alike`, async ({ page }) => {
    await page.goto("/package.json");
    const frames = await page.evaluate(async (kind) => {
      const { countBoneUploads } = await import("/tests/shadow-maps-fixture.js");
      return countBoneUploads(kind);
    }, kind);
    expect(frames).toEqual(Array(4).fill(Array(figures).fill(1)));
  });

// Both hold their maps from one frame to the next, so nothing else redraws them.
for (const [name, url] of [
  ["room", "/?interior=bakery&resolution=fixed"],
  ["pub study", "/pub-study.html"],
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
      let most = 0;
      for (let frame = 0; frame < 10; frame++) {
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
  // With motion on, both pages draw the sun's map with every frame; the new
  // page draws a still one only once.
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
