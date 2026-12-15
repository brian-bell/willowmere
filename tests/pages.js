import { test } from "@playwright/test";
import { skipWithoutWebGPU } from "./backends.js";

// The game's page on each of its renderer's backends: WebGPU, and the WebGL 2
// that browsers without it draw with (docs/architecture.md, "The renderer").
export const PAGES = {
  webgpu: "/?",
  webgl: "/?backend=webgl&",
};

/**
 * The same test on each backend. `body` takes Playwright's `page` and
 * `browser`, the backend's name, `on`, and the page's `address` before the
 * query; `details` are the test's own, such as a tag.
 */
export function testOnEach(title, ...rest) {
  const body = rest.pop(),
    [details = {}] = rest;
  for (const [on, address] of Object.entries(PAGES))
    test(`${title}, with ${on}`, details, async ({ page, browser }) => {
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
