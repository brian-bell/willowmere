// How a frame reaches the screen: the scene at four samples a pixel, its glow,
// and then the tone-mapped picture.

import { RenderPipeline } from "three/webgpu";
import { pass } from "three/tsl";
import { bloom } from "three/addons/tsl/display/BloomNode.js";
import { compileJoining, compileWhole } from "./whole.js";

// The live page's bloom (src/bloom.js) scales its levels by their own sum as
// well as by its strength; this one does not, so its strength takes both in.
const BLOOM = { strength: 0.19 * 0.57, radius: 0.65, threshold: 1.15 };

/** How many samples each pixel of the scene takes. */
export const SAMPLES = 4;

export function createPipeline(renderer, scene, camera) {
  const pipeline = new RenderPipeline(renderer),
    scenePass = pass(scene, camera, { samples: SAMPLES }),
    glow = bloom(scenePass, BLOOM.strength, BLOOM.radius, BLOOM.threshold),
    withGlow = scenePass.add(glow);
  pipeline.outputNode = withGlow;
  return {
    /**
     * Compiles what draws each object of the scene from each of `cameras`, or
     * each of `objects`, which are to join it.
     */
    async compile(cameras, objects) {
      for (const each of cameras)
        await (objects
          ? compileJoining(renderer, scenePass, each, objects)
          : compileWhole(renderer, scenePass, each));
    },
    /** The camera the next frames are drawn from. */
    setCamera(next) {
      scenePass.camera = next;
    },
    /** Without its glow a frame skips those passes altogether. */
    setBloom(on) {
      const output = on ? withGlow : scenePass;
      if (pipeline.outputNode === output) return;
      pipeline.outputNode = output;
      pipeline.needsUpdate = true;
    },
    /** Another number of samples, for measuring what they cost: 0 or 4. */
    setSamples(count) {
      scenePass.options.samples = scenePass.renderTarget.samples = count;
    },
    render: () => pipeline.render(),
    diagnostics() {
      const { width, height, samples } = scenePass.renderTarget;
      return {
        width,
        height,
        samples,
        format: "RGBA16F",
        bloom: pipeline.outputNode === withGlow,
      };
    },
  };
}
