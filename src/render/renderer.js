// The game's renderer: WebGPU where the browser has it, and the same
// renderer's WebGL 2 backend everywhere else.

import { ACESFilmicToneMapping, PCFShadowMap, WebGPURenderer } from "three/webgpu";

/**
 * Makes the renderer and waits until it can draw. In the page's address,
 * `?backend=webgl` takes the WebGL 2 backend even where WebGPU works (for tests
 * and benchmarks), and `?inspector` opens the Three.js Inspector on a
 * development server.
 *
 * A browser can take a page's graphics away at any time, when the computer
 * wakes or its driver restarts, and everything drawn into them goes too. Three's
 * renderer stops for good then, so a new one takes its place on the same canvas:
 * `onRemade(renderer)` takes it up, or `onGone(error)` hears that there is none.
 */
export async function createRenderer(options, { onRemade, onGone } = {}) {
  const query = new URLSearchParams(location.search);
  const renderer = new WebGPURenderer({
    powerPreference: "high-performance",
    // A browser without WebGPU at all goes straight to WebGL 2: Three's own
    // fallback would get there too, but warns in the console on the way. That
    // fallback still catches a browser whose WebGPU finds no graphics adapter.
    forceWebGL: query.get("backend") === "webgl" || !navigator.gpu,
    ...options,
  });
  // The build drops this branch, and the Inspector with it.
  if (import.meta.env.DEV && query.has("inspector")) {
    const { Inspector } = await import("three/addons/inspector/Inspector.js");
    renderer.inspector = new Inspector();
  }
  await renderer.init();
  renderer.shadowMap.enabled = true;
  renderer.shadowMap.type = PCFShadowMap;
  renderer.toneMapping = ACESFilmicToneMapping;
  if (onRemade)
    renderer.onDeviceLost = async ({ api }) => {
      // A canvas keeps its WebGL context, and draws again once that is back.
      const back =
        api === "WebGL" &&
        new Promise((done) =>
          renderer.domElement.addEventListener("webglcontextrestored", done, { once: true }),
        );
      try {
        await renderer.dispose();
        await back;
        await onRemade(await createRenderer(options, { onRemade, onGone }));
      } catch (error) {
        onGone(error);
      }
    };
  return renderer;
}

/** Which of its two backends a renderer draws with: "webgpu" or "webgl". */
export const backendOf = ({ backend }) => (backend.isWebGPUBackend ? "webgpu" : "webgl");
