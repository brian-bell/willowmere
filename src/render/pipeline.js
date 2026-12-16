// How a frame reaches the screen: the scene at four samples a pixel, its glow,
// and then the tone-mapped picture.

import { NoBlending, NormalBlending, RenderPipeline } from "three/webgpu";
import { Fn, mrt, output, pass, positionWorld, vec4 } from "three/tsl";
import { BLOOM } from "../bloom-shape.js";
import { softBloom } from "./bloom.js";
import { compileJoining, compileWhole } from "./whole.js";

/** How many samples each pixel of the scene takes. */
export const SAMPLES = 4;

// The scene's alpha holds the height in the world of the opaque surface each
// pixel shows, which is all the water needs to know of what lies behind it
// (src/render/water-nodes.js). The water then takes one copy of the scene
// halfway through the pass, its colour, where a copy of its depth as well would
// end and restart the multisampled pass a second time. A material that blends
// keeps its own alpha, which its blending reads; those draw after the water.
// Materials with a fragment of their own, the sky among them, write their own.
const blends = (material) =>
  material.blending !== NoBlending && (material.blending !== NormalBlending || material.transparent);
/** What the scene's pass writes, which a picture drawn with the scene's pipelines must write too. */
export const SCENE_OUTPUTS = mrt({
  output: Fn(({ material }) => vec4(output.rgb, blends(material) ? output.a : positionWorld.y))(),
});

export function createPipeline(renderer, scene, camera) {
  const pipeline = new RenderPipeline(renderer),
    scenePass = pass(scene, camera, { samples: SAMPLES });
  scenePass.setMRT(SCENE_OUTPUTS);
  const picture = scenePass.getTextureNode(),
    glow = softBloom((at) => picture.sample(at), BLOOM),
    // The scene's alpha is not for the screen.
    withGlow = vec4(scenePass.rgb.add(glow.rgb), 1),
    withoutGlow = vec4(scenePass.rgb, 1);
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
      const output = on ? withGlow : withoutGlow;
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
