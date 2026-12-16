// How the live game's WebGLRenderer draws the rooms (src/interior.js, which says
// what a picture does): the scene, contact shade where things meet, bloom, and
// the tone-mapped picture. src/render/room-picture.js draws them for /next.html.

import * as T from "three";
import { EffectComposer } from "three/addons/postprocessing/EffectComposer.js";
import { RenderPass } from "three/addons/postprocessing/RenderPass.js";
import { SoftBloomPass, BloomOutputPass } from "./bloom.js";
import { ROOM_BLOOM } from "./bloom-shape.js";
import { InteriorAO } from "./interior-ao.js";
import { createRoomEnvironment } from "./room-environment.js";
import { glslRoomShading } from "./room-shading.js";
import { sceneTargetOptions } from "./scene-target.js";

export function createInteriorPicture(renderer, camera) {
  const composer = new EffectComposer(
    renderer,
    new T.WebGLRenderTarget(innerWidth, innerHeight, {
      samples: 2,
      ...sceneTargetOptions(renderer, 4),
    }),
  );
  const renderPass = new RenderPass(new T.Scene(), camera);
  composer.addPass(renderPass);
  const ao = new InteriorAO(renderPass.scene, camera, innerWidth, innerHeight, 12);
  ao.kernelRadius = 0.35;
  ao.minDistance = 0.001;
  ao.maxDistance = 0.035;
  composer.addPass(ao);
  const bloom = new SoftBloomPass(ROOM_BLOOM.strength, ROOM_BLOOM.radius, ROOM_BLOOM.threshold);
  composer.addPass(bloom);
  composer.addPass(new BloomOutputPass(bloom));

  return {
    shading: glslRoomShading,
    environment: createRoomEnvironment(new T.PMREMGenerator(renderer)),
    show(scene) {
      renderPass.scene = ao.scene = scene;
    },
    resize(quality) {
      ao.enabled = quality.ao;
      ao.resolutionScale = quality.aoScale;
      ao.setKernelSize(quality.aoSamples);
      bloom.enabled = quality.bloom;
      for (const target of [composer.renderTarget1, composer.renderTarget2])
        if (target.samples !== quality.samples) {
          target.samples = quality.samples;
          target.dispose();
        }
      composer.setPixelRatio(quality.pixelRatio ?? renderer.getPixelRatio());
      composer.setSize(quality.width, quality.height);
    },
    resizeShadow({ shadow }) {
      shadow.map?.dispose();
      shadow.map = null;
    },
    // WebGLRenderer compiles a room in the frame that first shows it.
    async compile() {},
    draw(exposure) {
      renderer.toneMappingExposure = exposure;
      renderer.info.reset();
      composer.render();
    },
    diagnostics: () => ({
      drawCalls: renderer.info.render.calls,
      triangles: renderer.info.render.triangles,
      programs: renderer.info.programs?.length ?? 0,
      render: {
        pixelRatio: composer._pixelRatio,
        width: composer.renderTarget1.width,
        height: composer.renderTarget1.height,
        samples: composer.renderTarget1.samples,
        ao: ao.enabled,
        aoWidth: ao.width,
        aoSamples: ao.kernel.length,
        bloom: bloom.enabled,
      },
    }),
  };
}
