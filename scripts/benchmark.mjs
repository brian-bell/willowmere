import { chromium } from "@playwright/test";
import { existsSync, mkdirSync, writeFileSync } from "node:fs";
import { keepAwake } from "./keep-awake.mjs";

// An idle Mac naps mid-run, and a nap shows up as one long frame.
keepAwake();

// Measures the village against a running dev or preview server, with other
// browser tests stopped.
// Usage: node scripts/benchmark.mjs <label> [--ablate]
//   BENCHMARK_URL     server (default http://127.0.0.1:5173)
//   BENCHMARK_PAGE    page (default /, on WebGPU where the browser has it);
//                     /?backend=webgl draws with the renderer's WebGL 2 backend
//   BENCHMARK_SCALE   device scale factor (default 1)
//   BENCHMARK_UNCAP=1 launch Chrome without the frame-rate limit and vsync
//   BENCHMARK_ROUNDS  passes over every configuration (default 1)
const url = process.env.BENCHMARK_URL || "http://127.0.0.1:5173";
const chrome = "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome";
const address = new URL(process.env.BENCHMARK_PAGE || "/", url);
// Fixed resolution keeps each quality at its own pixel ratio.
address.searchParams.set("resolution", "fixed");
const label = process.argv[2] || "latest";
const ablate = process.argv.includes("--ablate");
if (!/^[a-zA-Z0-9_-]+$/.test(label))
  throw Error("Use a simple filename for the report label.");
const deviceScaleFactor = Number(process.env.BENCHMARK_SCALE || 1);
const uncapped = process.env.BENCHMARK_UNCAP === "1";
const rounds = Number(process.env.BENCHMARK_ROUNDS || 1);
// Ablations on high at the default view: each removes or freezes one part of
// the frame through window.__willowmere.tune, then the view itself changes.
const ablations = {
  "MSAA off": { samples: 0 },
  "foliage hidden": { foliage: false },
  "coarse leaves": { leafDetail: 1 },
  "pixel ratio 1": { pixelRatio: 1 },
  "water skipped": { water: false },
  "shadow map frozen": { shadowUpdate: false },
  "bloom off": { bloom: false },
  "open country hidden": { fields: false },
  "open-country grass hidden": { fields: "ground" },
  "shadows, water and bloom off": {
    shadowUpdate: false,
    water: false,
    bloom: false,
  },
};
const configs = [];
for (const quality of ["high", "balanced", "performance"])
  configs.push({ name: quality, quality, tune: {}, view: "default" });
// The millpond from its bank, at the default height (phase 3's gate), the
// orchard hill from beside its bench, at the default height and at eye level
// looking back over the village (phase 4's gate), the market square at the
// default height and at eye level looking along the lane (phase 5's), and the
// marsh from its boardwalk, the old wood from its clearing, the
// allotments from their cross path, the stone quarry from its floor and
// the village school from its playground, each at the default height and at
// eye level.
configs.push(
  { name: "high, millpond", quality: "high", tune: {}, view: "millpond" },
  { name: "high, orchard", quality: "high", tune: {}, view: "orchard" },
  { name: "high, orchard, first person", quality: "high", tune: {}, view: "orchard-first-person" },
  { name: "high, market", quality: "high", tune: {}, view: "market" },
  { name: "high, market, first person", quality: "high", tune: {}, view: "market-first-person" },
  { name: "high, heron", quality: "high", tune: {}, view: "heron" },
  { name: "high, heron, first person", quality: "high", tune: {}, view: "heron-first-person" },
  { name: "high, marsh", quality: "high", tune: {}, view: "marsh" },
  { name: "high, marsh, first person", quality: "high", tune: {}, view: "marsh-first-person" },
  { name: "high, wood", quality: "high", tune: {}, view: "wood" },
  { name: "high, wood, first person", quality: "high", tune: {}, view: "wood-first-person" },
  { name: "high, allotments", quality: "high", tune: {}, view: "allotments" },
  { name: "high, allotments, first person", quality: "high", tune: {}, view: "allotments-first-person" },
  { name: "high, quarry", quality: "high", tune: {}, view: "quarry" },
  { name: "high, quarry, first person", quality: "high", tune: {}, view: "quarry-first-person" },
  { name: "high, school", quality: "high", tune: {}, view: "school" },
  { name: "high, school, first person", quality: "high", tune: {}, view: "school-first-person" },
  // The lamps shine only at blue hour: all six stand on and about the green, and
  // the market square has its own.
  { name: "high, blue hour", quality: "high", tune: {}, view: "default", day: "dusk" },
  { name: "high, blue hour, first person", quality: "high", tune: {}, view: "first-person", day: "dusk" },
  { name: "high, market, blue hour", quality: "high", tune: {}, view: "market", day: "dusk" },
  { name: "high, market, blue hour, first person", quality: "high", tune: {}, view: "market-first-person", day: "dusk" },
);
if (ablate) {
  for (const [name, tune] of Object.entries(ablations))
    // Forcing a ratio the screen already has measures nothing.
    if (!(tune.pixelRatio >= deviceScaleFactor))
      configs.push({
        name: `high, ${name}`,
        quality: "high",
        tune,
        view: "default",
      });
  for (const view of ["first-person", "zoomed-out"])
    configs.push({
      name: `high, ${view.replace("-", " ")}`,
      quality: "high",
      tune: {},
      view,
    });
  // Height 30 on every revision (the zoom cap from the map's growth until
  // zoom detail lifted it to 39; four zoom steps from the default), with and
  // without the open country. "zoomed out" is whatever the cap is.
  configs.push(
    { name: "high, millpond, height 30", quality: "high", tune: {}, view: "millpond-30" },
    { name: "high, millpond, water skipped", quality: "high", tune: { water: false }, view: "millpond" },
    { name: "high, orchard, height 30", quality: "high", tune: {}, view: "orchard-30" },
    { name: "high, market, height 30", quality: "high", tune: {}, view: "market-30" },
    { name: "high, heron, height 30", quality: "high", tune: {}, view: "heron-30" },
    { name: "high, marsh, height 30", quality: "high", tune: {}, view: "marsh-30" },
    { name: "high, wood, height 30", quality: "high", tune: {}, view: "wood-30" },
    { name: "high, allotments, height 30", quality: "high", tune: {}, view: "allotments-30" },
    { name: "high, quarry, height 30", quality: "high", tune: {}, view: "quarry-30" },
    { name: "high, school, height 30", quality: "high", tune: {}, view: "school-30" },
    { name: "high, height 30", quality: "high", tune: {}, view: "height-30" },
    {
      name: "high, height 30, open-country grass hidden",
      quality: "high",
      tune: { fields: "ground" },
      view: "height-30",
    },
    {
      name: "high, height 30, open country hidden",
      quality: "high",
      tune: { fields: false },
      view: "height-30",
    },
  );
}

const browser = await chromium.launch({
  executablePath:
    process.env.CHROME_PATH || (existsSync(chrome) ? chrome : undefined),
  // Uncapped frames expose throughput; vsync would hide anything under 16.7 ms.
  args: uncapped ? ["--disable-frame-rate-limit", "--disable-gpu-vsync"] : [],
});
try {
  const page = await browser.newPage({
    viewport: { width: 1600, height: 1000 },
    deviceScaleFactor,
  });
  const errors = [];
  page.on("pageerror", (error) => errors.push(error.message));
  await page.addInitScript(() => {
    const requestFrame = window.requestAnimationFrame;
    window.__benchmarkSamples = [];
    window.requestAnimationFrame = (callback) =>
      requestFrame.call(window, (now) => {
        const start = performance.now();
        callback(now);
        if (window.__willowmere && window.__benchmarkRecording) {
          window.__benchmarkSamples.push({
            now,
            cpuMs: performance.now() - start,
            ...window.__willowmere.getDiagnostics(),
          });
        }
      });
  });
  await page.goto(address.href);
  await page.waitForFunction(() => !!window.__willowmere);
  await page.locator("#start").click();
  // The view and zoom controls below fold behind this on desktop.
  await page.locator("#camera-toggle").click();
  await page.waitForTimeout(2500);
  const gpu = await page.evaluate(() => {
    // Not the page's own canvas, which may be drawn with WebGPU.
    const gl = document.createElement("canvas").getContext("webgl2");
    const info = gl?.getExtension("WEBGL_debug_renderer_info");
    return info ? gl.getParameter(info.UNMASKED_RENDERER_WEBGL) : "unknown";
  });
  // Which of the renderer's backends drew: "webgpu", or "webgl" where WebGPU
  // was asked for and is missing.
  const backend = await page.evaluate(() => window.__willowmere.getDiagnostics().backend);
  // Where each view stands: the millpond views on its south bank, by the
  // jetty, the orchard views on the hill's path by the bench, facing the
  // village, the market views in the square, facing west along the lane past
  // the stalls and the tea room, the inn's views on its forecourt, facing its
  // door, the marsh views on the boardwalk, facing the
  // hide across the mere, the wood views in its clearing, facing west past
  // the fairy ring, the allotment views on the cross path by the east beds,
  // facing west along it, the quarry views on its floor by the block stacks,
  // facing the faces, the school views on the playground's edge by Miss
  // Juniper, facing down the pitch, the rest at the spawn on the village
  // green.
  const MILLPOND = { x: 8.6, z: -25.8 },
    ORCHARD = { x: -21, z: -27.6, heading: 0.65 },
    MARKET = { x: 36.5, z: 3.2, heading: -1.75 },
    HERON = { x: 35, z: -8.2, heading: Math.PI },
    MARSH = { x: 7.8, z: 31.2, heading: 1.2 },
    WOOD = { x: -35.5, z: 0, heading: -2 },
    ALLOTMENTS = { x: -6.5, z: 28.6, heading: -1.5 },
    QUARRY = { x: -34, z: 34, heading: -2.3 },
    SCHOOL = { x: 36.6, z: 27, heading: 0.15 },
    SPAWN = { x: -2.8, z: 6.2 };
  let at = SPAWN,
    hour = "day";
  const setHour = async (day) => {
    if (day === hour) return;
    await page.locator("#settings").click();
    await page.locator("#day-select").selectOption(day);
    await page.locator("#settings-dialog .close-modal").click();
    hour = day;
    // The light eases over; after six seconds a ten-thousandth of it is left.
    await page.waitForTimeout(6000);
  };
  const setView = async (view) => {
    const place = view.startsWith("millpond")
      ? MILLPOND
      : view.startsWith("orchard")
        ? ORCHARD
        : view.startsWith("market")
          ? MARKET
          : view.startsWith("heron")
            ? HERON
          : view.startsWith("marsh")
            ? MARSH
            : view.startsWith("wood")
              ? WOOD
              : view.startsWith("allotments")
                ? ALLOTMENTS
                : view.startsWith("quarry")
                  ? QUARRY
                  : view.startsWith("school")
                    ? SCHOOL
                    : SPAWN;
    // Revisions without the hook stay at the spawn.
    if (place !== at && (await page.evaluate(() => !!window.__willowmere.moveTo))) {
      await page.evaluate(
        ({ x, z, heading }) => window.__willowmere.moveTo(x, z, heading),
        place,
      );
      at = place;
      // Let the overview follow the player there, and the region stream in.
      await page.waitForFunction(() => !window.__willowmere.getStreaming().pending);
      await page.waitForTimeout(3500);
    }
    const mode = () => page.evaluate(() => window.__willowmere.getView().mode);
    const wantFirstPerson = view.endsWith("first-person");
    if (((await mode()) === "first-person") !== wantFirstPerson)
      await page.locator("#view-toggle").click();
    if (wantFirstPerson) return;
    if (view === "zoomed-out")
      while (!(await page.locator("#zoom-out").isDisabled()))
        await page.locator("#zoom-out").click();
    else if (!(await page.locator("#zoom-reset").isDisabled()))
      await page.locator("#zoom-reset").click();
    if (view.endsWith("-30"))
      for (let i = 0; i < 4; i++) await page.locator("#zoom-out").click();
    // The overview eases to its height; sample once it has arrived.
    await page.waitForFunction(
      () => {
        const camera = window.__willowmere.getDiagnostics().camera;
        return Math.abs(camera.viewHeight - camera.targetViewHeight) < 0.01;
      },
      null,
      { timeout: 10000 },
    );
  };
  const raw = {};
  // Interleave rounds so drift from thermals spreads across configurations.
  for (let round = 0; round < rounds; round++)
    for (const { name, quality, tune, view, day = "day" } of configs) {
      await page.locator("#settings").click();
      await page.locator("#quality").selectOption(quality);
      await page.locator("#settings-dialog .close-modal").click();
      // Revisions before the tuning hook can still run the presets.
      const tuned = await page.evaluate((tune) => {
        if (!window.__willowmere.tune) return false;
        window.__willowmere.tune({
          shadowUpdate: null,
          water: null,
          bloom: null,
          samples: null,
          pixelRatio: null,
          foliage: null,
          leafDetail: null,
          fields: null,
          ...tune,
        });
        return true;
      }, tune);
      if (ablate && !tuned)
        throw Error("This revision has no window.__willowmere.tune.");
      await setHour(day);
      await setView(view);
      await page.waitForTimeout(1800);
      await page.evaluate(() => {
        window.__benchmarkSamples = [];
        window.__benchmarkRecording = true;
      });
      await page.waitForTimeout(4000);
      const samples = await page.evaluate(() => {
        window.__benchmarkRecording = false;
        return window.__benchmarkSamples;
      });
      raw[name] ??= { quality, view, day, tune, samples: [], frameMs: [] };
      raw[name].samples.push(...samples);
      raw[name].frameMs.push(
        ...samples.slice(1).map((s, i) => s.now - samples[i].now),
      );
    }
  const summary = (values) => {
    values.sort((a, b) => a - b);
    return {
      mean: values.reduce((a, b) => a + b, 0) / values.length,
      p50: values[Math.floor(values.length * 0.5)],
      p95: values[Math.floor(values.length * 0.95)],
    };
  };
  const results = {};
  for (const [name, row] of Object.entries(raw))
    results[name] = {
      quality: row.quality,
      view: row.view,
      day: row.day,
      tune: row.tune,
      render: row.samples.at(-1).render,
      frames: row.samples.length,
      frameMs: summary(row.frameMs),
      cpuMs: summary(row.samples.map((s) => s.cpuMs)),
      drawCalls: summary(row.samples.map((s) => s.drawCalls)),
      triangles: summary(row.samples.map((s) => s.triangles)),
      geometries: Math.max(...row.samples.map((s) => s.geometries)),
    };
  mkdirSync("output", { recursive: true });
  const path = `output/performance-${label}.json`;
  writeFileSync(
    path,
    JSON.stringify(
      {
        url: address.href,
        browser: browser.version(),
        gpu,
        backend,
        deviceScaleFactor,
        uncapped,
        rounds,
        results,
        errors,
      },
      null,
      2,
    ),
  );
  const pacing = uncapped ? "uncapped" : "vsync";
  console.log(`Device scale ${deviceScaleFactor}, ${pacing} (${gpu}, ${backend})`);
  console.table(
    Object.entries(results).map(([config, sample]) => ({
      config,
      buffer: sample.render
        ? `${sample.render.width}×${sample.render.height}`
        : "?",
      fps: (1000 / sample.frameMs.mean).toFixed(1),
      "frame mean (ms)": sample.frameMs.mean.toFixed(2),
      "frame p95 (ms)": sample.frameMs.p95.toFixed(1),
      "CPU mean (ms)": sample.cpuMs.mean.toFixed(1),
      "draw calls": Math.round(sample.drawCalls.mean),
      triangles: Math.round(sample.triangles.mean),
    })),
  );
  console.log(`Saved ${path}`);
  if (errors.length) throw Error(errors.join("\n"));
} finally {
  await browser.close();
}
