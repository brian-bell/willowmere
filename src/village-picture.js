// How the live game's WebGLRenderer draws the village (src/game.js, which says
// what a picture does): the scene into a multisampled target, its bloom, and the
// tone-mapped picture. src/render/village-picture.js draws it for /next.html.

import * as THREE from "three";
import { EffectComposer } from "three/addons/postprocessing/EffectComposer.js";
import { RenderPass } from "three/addons/postprocessing/RenderPass.js";
import { SoftBloomPass, BloomOutputPass } from "./bloom.js";
import { BLOOM } from "./bloom-shape.js";
import { createShadowPass } from "./game/shadow-pass.js";
import { sceneTargetOptions } from "./scene-target.js";
import { glslShading } from "./scenery-shading.js";
import { createSky } from "./sky.js";
import { createLampLight } from "./village/lamp-light.js";
import { createWaterSystem } from "./water.js";

export function createVillagePicture({ canvas, scene, cameras }) {
  const renderer = new THREE.WebGLRenderer({
    canvas,
    // The composer already renders into a multisampled target with its own
    // depth, and only a full-screen pass reaches the canvas.
    antialias: false,
    depth: false,
    powerPreference: "high-performance",
  });
  renderer.shadowMap.enabled = true;
  renderer.shadowMap.type = THREE.PCFShadowMap;
  renderer.outputColorSpace = THREE.SRGBColorSpace;
  renderer.toneMapping = THREE.ACESFilmicToneMapping;
  renderer.info.autoReset = false;
  const composer = new EffectComposer(
      renderer,
      new THREE.WebGLRenderTarget(innerWidth, innerHeight, {
        samples: 4,
        ...sceneTargetOptions(renderer, 4),
      }),
    ),
    scenePass = new RenderPass(scene, cameras[0]),
    bloom = new SoftBloomPass(BLOOM.strength, BLOOM.radius, BLOOM.threshold),
    parallel = renderer.extensions.has("KHR_parallel_shader_compile");
  composer.addPass(scenePass);
  composer.addPass(bloom);
  composer.addPass(new BloomOutputPass(bloom));
  let water = null;

  return {
    renderer,
    /** RenderPass draws into it, and the water resolves refraction from there. */
    target: composer.readBuffer,
    shading: glslShading,
    createSky,
    createWater: (scene) => (water = createWaterSystem(scene)),
    createLampLight,
    createShadowPass,
    setCamera(camera) {
      scenePass.camera = camera;
    },
    setPixelRatio(ratio) {
      renderer.setPixelRatio(ratio);
      composer.setPixelRatio(ratio);
    },
    setSize(width, height) {
      renderer.setSize(width, height);
      composer.setSize(width, height);
    },
    setBloom(on) {
      bloom.enabled = on;
    },
    setSamples(count) {
      for (const target of [composer.renderTarget1, composer.renderTarget2])
        if (target.samples !== count) {
          target.samples = count;
          target.dispose();
        }
    },
    // Shaders compile for the target the scene is drawn into, since the program
    // for the screen differs in colour space and tone mapping and would go
    // unused. Shared materials are usually compiled already, and resolve at
    // once. Without parallel compiling, compileAsync would block anyway (and
    // warn), so compile directly. compileAsync starts each compile before it
    // returns, so the target only needs setting around the calls.
    compile(objects, camera) {
      const previous = renderer.getRenderTarget();
      renderer.setRenderTarget(composer.readBuffer);
      let compiled = [];
      if (parallel)
        compiled = [
          ...objects.map((object) => renderer.compileAsync(object, camera, scene)),
          // Programs the reflections draw the piece with.
          ...water.compileCaptures(renderer, objects, camera),
        ];
      else for (const object of objects) renderer.compile(object, camera, scene);
      renderer.setRenderTarget(previous);
      return Promise.all(compiled);
    },
    render(exposure) {
      renderer.toneMappingExposure = exposure;
      composer.render();
    },
    loadRooms: () =>
      import("./interior-picture.js").then(
        ({ createInteriorPicture }) => (camera) => createInteriorPicture(renderer, camera),
      ),
    async start({ frame, restore }) {
      // The renderer starts over by itself when a lost WebGL context comes back.
      canvas.addEventListener("webglcontextrestored", () => restore());
      renderer.setAnimationLoop((now) => {
        renderer.info.reset();
        frame(now);
      });
    },
    diagnostics: () => ({
      backend: "webgl",
      drawCalls: renderer.info.render.calls,
      triangles: renderer.info.render.triangles,
      geometries: renderer.info.memory.geometries,
      textures: renderer.info.memory.textures,
      programs: renderer.info.programs.length,
      render: {
        pixelRatio: renderer.getPixelRatio(),
        width: composer.renderTarget1.width,
        height: composer.renderTarget1.height,
        samples: composer.renderTarget1.samples,
        format:
          composer.renderTarget1.texture.type === THREE.HalfFloatType ? "RGBA16F" : "R11F_G11F_B10F",
        bloom: bloom.enabled,
      },
    }),
  };
}
