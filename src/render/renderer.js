// The new game's renderer: WebGPU where the browser has it, and the same
// renderer's WebGL 2 backend everywhere else.

import { ACESFilmicToneMapping, PCFShadowMap, WebGPURenderer } from "three/webgpu";

/**
 * Makes the renderer and waits until it can draw. In the page's address,
 * `?backend=webgl` takes the WebGL 2 backend even where WebGPU works (for tests
 * and benchmarks), and `?inspector` opens the Three.js Inspector on a
 * development server.
 */
export async function createRenderer(options) {
  const query = new URLSearchParams(location.search);
  const renderer = new WebGPURenderer({
    powerPreference: "high-performance",
    forceWebGL: query.get("backend") === "webgl",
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
  return renderer;
}

/** Which of its two backends a renderer draws with: "webgpu" or "webgl". */
export const backendOf = ({ backend }) => (backend.isWebGPUBackend ? "webgpu" : "webgl");
