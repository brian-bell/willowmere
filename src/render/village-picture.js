// How WebGPURenderer draws the village (src/game.js, which says what a picture
// does), on either of its backends. src/village-picture.js draws it for the live
// game.

import { Vector2 } from "three/webgpu";
import { toast } from "../game/toast.js";
import { createLampLight } from "./lamps.js";
import { SAMPLES, createPipeline } from "./pipeline.js";
import { backendOf, createRenderer } from "./renderer.js";
import { tslShading } from "./shading.js";
import { createFrameShadow } from "./shadows.js";
import { createSky } from "./sky.js";
import { createWaterSystem } from "./water.js";

export async function createVillagePicture({ canvas, scene, cameras }) {
  let camera = cameras[0],
    bloom = true,
    samples = SAMPLES,
    water = null,
    running = null;
  // The pipeline draws the scene into a multisampled target of its own, and only
  // a full-screen pass reaches the canvas.
  let renderer = await createRenderer(
      { canvas, antialias: false, depth: false },
      {
        async onRemade(next) {
          next.setPixelRatio(renderer.getPixelRatio());
          next.setSize(...renderer.getSize(new Vector2()));
          renderer = next;
          pipeline = createDrawing();
          if (!running) return;
          water.restore();
          await running.restore();
          await begin();
        },
        onGone(error) {
          console.error("The graphics did not come back", error);
          toast("Your browser stopped drawing Willowmere. Please reload the page.");
        },
      },
    ),
    pipeline = createDrawing();

  function createDrawing() {
    document.querySelector("#backend").textContent =
      backendOf(renderer) === "webgpu" ? "WebGPU" : "WebGL 2";
    const drawing = createPipeline(renderer, scene, camera);
    drawing.setBloom(bloom);
    drawing.setSamples(samples);
    return drawing;
  }
  async function begin() {
    await pipeline.compile(cameras);
    renderer.setAnimationLoop((now) => {
      // A compile in flight leaves its own target set (src/render/whole.js).
      renderer.setRenderTarget(null);
      running.frame(now);
    });
  }

  return {
    /** Another takes its place when the browser takes the page's graphics away. */
    get renderer() {
      return renderer;
    },
    shading: tslShading,
    createSky,
    createWater: (...where) => (water = createWaterSystem(...where)),
    createLampLight,
    createShadowPass: createFrameShadow,
    setCamera(next) {
      camera = next;
      pipeline.setCamera(next);
    },
    setPixelRatio: (ratio) => renderer.setPixelRatio(ratio),
    setSize: (width, height) => renderer.setSize(width, height),
    setBloom(on) {
      bloom = on;
      pipeline.setBloom(on);
    },
    setSamples(count) {
      samples = count;
      pipeline.setSamples(count);
    },
    // The overview's camera and first person's each take shaders of their own,
    // and the view may switch before a piece is next compiled.
    compile: (objects) => pipeline.compile(cameras, objects),
    render(exposure) {
      renderer.toneMappingExposure = exposure;
      pipeline.render();
    },
    loadRooms: () =>
      import("./room-picture.js").then(
        ({ createRoomPicture }) => (camera) => createRoomPicture(renderer, camera),
      ),
    start(how) {
      running = how;
      return begin();
    },
    diagnostics: () => ({
      backend: backendOf(renderer),
      drawCalls: renderer.info.render.drawCalls,
      triangles: renderer.info.render.triangles,
      geometries: renderer.info.memory.geometries,
      textures: renderer.info.memory.textures,
      programs: renderer.info.memory.programs,
      render: { pixelRatio: renderer.getPixelRatio(), ...pipeline.diagnostics() },
    }),
  };
}
