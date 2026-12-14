// How a frame reaches the screen: the scene at four samples a pixel, its glow,
// and then the tone-mapped picture.

import { RenderPipeline } from "three/webgpu";
import { pass } from "three/tsl";
import { bloom } from "three/addons/tsl/display/BloomNode.js";

// The live page's bloom (src/bloom.js) scales its levels by their own sum as
// well as by its strength; this one does not, so its strength takes both in.
const BLOOM = { strength: 0.19 * 0.57, radius: 0.65, threshold: 1.15 };

export function createPipeline(renderer, scene, camera) {
  const pipeline = new RenderPipeline(renderer),
    scenePass = pass(scene, camera, { samples: 4 }),
    glow = bloom(scenePass, BLOOM.strength, BLOOM.radius, BLOOM.threshold),
    withGlow = scenePass.add(glow);
  pipeline.outputNode = withGlow;
  return {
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
