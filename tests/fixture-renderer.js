import { WebGPURenderer } from "three/webgpu";
import { backendOf } from "../src/render/renderer.js";

/**
 * A renderer of its own for a fixture, drawing on `backend`, "webgpu" or
 * "webgl". WebGPU can offer an adapter and still fail to open a device, and
 * Three then draws on WebGL 2 instead: this throws rather than let a comparison
 * of the two backends compare WebGL 2 with itself.
 */
export async function createFixtureRenderer(backend, options = {}) {
  const renderer = new WebGPURenderer({ ...options, forceWebGL: backend === "webgl" });
  await renderer.init();
  const drawn = backendOf(renderer);
  if (drawn !== backend) throw new Error(`Asked to draw on ${backend}, but ${drawn} draws`);
  return renderer;
}
