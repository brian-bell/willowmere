// How a frame reaches the screen: the scene at four samples a pixel, its glow,
// and then the tone-mapped picture.

import { RenderPipeline } from "three/webgpu";
import { pass } from "three/tsl";
import { bloom } from "three/addons/tsl/display/BloomNode.js";
import { showWhole } from "./whole.js";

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
     * Compiles what draws each object of the scene from each of `cameras`, in
     * view or not, so that no frame stops to compile what it is the first to
     * show. Three 0.187 compiles for one call at a time; two at once fail. It
     * takes its list of objects before its first wait, and whether there is
     * depth from the renderer, which has none, instead of the pass's target.
     */
    async compile(cameras) {
      for (const each of cameras) {
        const { camera } = scenePass,
          { depth } = renderer,
          restore = showWhole(scene);
        scenePass.camera = each;
        renderer.depth = true;
        const compiled = scenePass.compileAsync(renderer);
        renderer.depth = depth;
        scenePass.camera = camera;
        restore();
        await compiled;
      }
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
    get bloom() {
      return pipeline.outputNode === withGlow;
    },
    render: () => pipeline.render(),
  };
}
