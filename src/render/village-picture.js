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
import { makePipelinesAside } from "./whole.js";

// However long the first frames take to make what they draw, the page is shown
// after this many milliseconds and makes the rest as it goes.
const READYING_AT_MOST = 10000;

export async function createVillagePicture({ canvas, scene, cameras }) {
  let camera = cameras[0],
    bloom = true,
    samples = SAMPLES,
    water = null,
    shadows = null,
    running = null;
  // Until the village is first shown, its frames make their pipelines aside
  // and leave out what is not ready (makePipelinesAside). A room's frames and
  // all later ones make them as they go: a room draws its shadow maps once and
  // keeps them, so it must not leave a caster out.
  let aside = null,
    wholeFrames = 0,
    shown = false,
    readyBy = 0;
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
    aside?.stop();
    if (!shown) {
      aside = makePipelinesAside(renderer);
      wholeFrames = 0;
      readyBy = performance.now() + READYING_AT_MOST;
    }
    renderer.setAnimationLoop((now) => {
      // A compile in flight sets the scene's target and outputs again between
      // its waits (src/render/whole.js).
      renderer.setRenderTarget(null);
      renderer.setMRT(null);
      running.frame(now);
    });
  }

  function show() {
    aside?.stop();
    aside = null;
    return (shown = true);
  }
  // Whether the village can be shown after the frame just drawn: once three
  // frames in a row have drawn whole.
  function ready() {
    wholeFrames = aside.whole() ? wholeFrames + 1 : 0;
    return (wholeFrames >= 3 || performance.now() > readyBy) && show();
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
    createShadowPass: (...of) => (shadows = createFrameShadow(...of)),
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
    async compile(objects) {
      await pipeline.compile(cameras, objects);
      await shadows.compile(objects);
    },
    /** False while the first frames make what they draw, and leave it out. */
    render(exposure) {
      renderer.toneMappingExposure = exposure;
      pipeline.render();
      return shown || ready();
    },
    loadRooms() {
      show();
      return import("./room-picture.js").then(
        ({ createRoomPicture }) => (camera) => createRoomPicture(renderer, camera),
      );
    },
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
