import { test } from "@playwright/test";
import { skipWithoutWebGPU } from "./backends.js";

// The pages that play the game: the game's own, and /next.html on each of the
// new renderer's backends (docs/architecture.md, "The new renderer").
export const PAGES = {
  game: "/?",
  webgpu: "/next.html?",
  webgl: "/next.html?backend=webgl&",
};

/**
 * The same test on every page that plays the game. `body` takes Playwright's
 * `page` and `browser`, the page's name, `on`, and its `address` before the
 * query; `details` are the test's own, such as a tag.
 */
export function testOnEach(title, ...rest) {
  const body = rest.pop(),
    [details = {}] = rest;
  for (const [on, address] of Object.entries(PAGES))
    test(`${title}, on ${on === "game" ? "the game's page" : `the new page with ${on}`}`, details, async ({ page, browser }) => {
      await skipWithoutWebGPU(page, on);
      await body({ page, browser, on, address });
    });
}

/**
 * Counts what the page compiles from its next address on. Answers with what
 * takes the names of everything compiled since it was last asked.
 */
export async function watchCompiling(page) {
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
  return () => page.evaluate(() => window.compiled.splice(0));
}

export const frames = (page, count) =>
  page.evaluate(async (count) => {
    for (let i = 0; i < count; i++) await new Promise(requestAnimationFrame);
  }, count);

/**
 * The middle of the picture, averaged over 35 x 19 blocks. `options` are
 * page.screenshot's, to leave out what is laid over the canvas there.
 */
export async function blocks(page, options) {
  const png = await page.screenshot({
    clip: { x: 300, y: 268, width: 1120, height: 608 },
    ...options,
  });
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

export const average = (values) => values.reduce((sum, value) => sum + value) / values.length;
