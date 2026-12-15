import { test, expect } from "@playwright/test";
import { distance, skipWithoutWebGPU } from "./backends.js";
import { PAGES, blocks, frames } from "./pages.js";

// A browser takes a page's graphics away when the computer wakes or its driver
// restarts, and gives them back a moment later, empty. The village and a room on
// each page, the pub study and the water and tree studies then look as they did
// before, without a reload (docs/architecture.md, "When the browser takes the
// graphics away").

const inRoom = () => window.__willowmere?.getInterior().active,
  // The whole map, the regions' included, has streamed in.
  outside = () => window.__willowmere && !window.__willowmere.getStreaming().pending,
  waterStudy = () => window.__waterStudy?.diagnostics().frame > 8,
  treeStudy = () => window.__treeStudy;
// What lies over a page's canvas, which its picture leaves out. The tree study
// puts its canvas after the words that lie over it.
const OVERLAYS = "canvas ~ *, #bakery-view",
  TREE_OVERLAYS = "header, nav, footer";

const PLACES = {
  "a room in the game": { ready: inRoom, address: `${PAGES.game}interior=bakery&resolution=fixed` },
  "a room on the new page with webgpu": {
    on: "webgpu",
    ready: inRoom,
    address: `${PAGES.webgpu}interior=bakery&resolution=fixed`,
  },
  "a room on the new page with webgl": {
    ready: inRoom,
    address: `${PAGES.webgl}interior=bakery&resolution=fixed`,
  },
  "the pub study": { ready: () => window.__pubStudy, address: "/pub-study.html" },
  // Over the brook and the fountain, whose water copies the scene it stands in.
  "the village in the game": {
    ready: outside,
    address: `${PAGES.game}resolution=fixed`,
    over: [5, 8],
  },
  "the village on the new page with webgpu": {
    on: "webgpu",
    ready: outside,
    address: `${PAGES.webgpu}resolution=fixed`,
    over: [5, 8],
  },
  "the village on the new page with webgl": {
    ready: outside,
    address: `${PAGES.webgl}resolution=fixed`,
    over: [5, 8],
  },
  "the water study with webgpu": { on: "webgpu", ready: waterStudy, address: "/water-study.html" },
  "the water study with webgl": { ready: waterStudy, address: "/water-study.html?backend=webgl" },
  "the tree study with webgpu": {
    on: "webgpu",
    ready: treeStudy,
    address: "/tree-study.html",
    hide: TREE_OVERLAYS,
  },
  "the tree study with webgl": {
    ready: treeStudy,
    address: "/tree-study.html?backend=webgl",
    hide: TREE_OVERLAYS,
  },
};

for (const [place, { on, ready, address, over, hide = OVERLAYS }] of Object.entries(PLACES))
  test(`${place} looks the same once its graphics are back`, async ({
    playwright,
    launchOptions,
    baseURL,
    viewport,
  }) => {
    // Chrome gives up on the graphics card after a few restarts, so it gets a
    // browser to itself.
    const browser = await playwright.chromium.launch(launchOptions);
    try {
      const page = await browser.newPage({ baseURL, viewport, reducedMotion: "reduce" });
      await skipWithoutWebGPU(page, on);
      // Whether the graphics went, and how many frames were asked for since
      // they came back.
      await page.addInitScript(() => {
        window.graphics = { lost: 0, framesSince: 0 };
        const { graphics } = window,
          count = () => {
            graphics.framesSince++;
            requestAnimationFrame(count);
          };
        addEventListener("webglcontextlost", () => graphics.lost++, true);
        addEventListener("webglcontextrestored", count, true);
        const ask = window.GPUAdapter?.prototype.requestDevice;
        if (ask)
          GPUAdapter.prototype.requestDevice = async function (...args) {
            const device = await ask.apply(this, args);
            // The second is the one that takes the first's place.
            if (graphics.lost) count();
            device.lost.then(() => graphics.lost++);
            return device;
          };
      });
      await page.goto(address);
      await page.waitForFunction(ready);
      if (over) await page.evaluate((over) => window.__willowmere.moveTo(...over), over);
      await frames(page, 60);
      const look = () => blocks(page, { style: `${hide} { visibility: hidden }` }),
        before = await look();
      const cdp = await browser.newBrowserCDPSession();
      await cdp.send("Browser.crashGpuProcess");
      await page.waitForFunction(() => window.graphics.framesSince > 60);
      expect(await page.evaluate(() => window.graphics.lost)).toBe(1);
      // The new page compiles what it shows again before it draws it.
      await expect
        .poll(async () => distance(before, await look()).mean, { timeout: 30000 })
        .toBeLessThan(3);
    } finally {
      await browser.close();
    }
  });
