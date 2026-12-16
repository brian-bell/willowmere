// How WebGPURenderer draws the rooms (src/interior.js, which says what a picture
// does): the scene, contact shade where things meet, its glow, and the
// tone-mapped picture.

import {
  NodeMaterial,
  PMREMGenerator,
  RedFormat,
  RenderPipeline,
  Scene,
  UnsignedByteType,
} from "three/webgpu";
import { Fn, float, normalView, pass, rtt, textureSize, uv, vec2, vec4 } from "three/tsl";
import GTAONode from "three/addons/tsl/display/GTAONode.js";
import { ROOM_BLOOM } from "../bloom-shape.js";
import { createRoomEnvironment } from "../room-environment.js";
import { softBloom } from "./bloom.js";
import { backendOf } from "./renderer.js";
import { tslRoomShading } from "./room-shading.js";
import { rebindShadows } from "./shadows.js";
import { compileWhole } from "./whole.js";

// How far a thing shades what it meets, in metres: the reach that darkens the
// rooms as much, on the whole, as the earlier WebGLRenderer's shade did.
const REACH = 0.6;

/** GTAO drawn at `size` of the picture's size, the size of the shapes it reads. */
class ContactShadeNode extends GTAONode {
  constructor(shapes, camera, size) {
    super(shapes.getTextureNode("depth"), shapes.getTextureNode(), camera);
    this.size = size;
  }

  // Its own resolutionScale is for shapes drawn at full size: it takes the
  // nearest of four depths for each pixel, which here would be its neighbours'.
  setSize(width, height) {
    super.setSize(Math.floor(width * this.size), Math.floor(height * this.size));
  }
}

/** The average of each texel's 5 x 5 neighbourhood, which its noise repeats over. */
const smoothed = (shade, size) =>
  rtt(
    Fn(() => {
      const texel = vec2(textureSize(shade, 0)).reciprocal().toVar(),
        sum = float(0).toVar();
      for (let x = -2; x <= 2; x++)
        for (let y = -2; y <= 2; y++)
          sum.addAssign(shade.sample(uv().add(texel.mul(vec2(x, y)))).r);
      return vec4(sum.div(25));
    })(),
    null,
    null,
    { resolutionScale: size, format: RedFormat, type: UnsignedByteType, depthBuffer: false },
  );

/**
 * `environment` lights the rooms all round; a page with its own light all round
 * passes that instead, so the renderer makes only the one.
 */
export function createRoomPicture(
  renderer,
  camera,
  environment = surroundings(renderer),
) {
  const pipeline = new RenderPipeline(renderer),
    // What a thing's shape is, for its contact shade.
    shape = new NodeMaterial();
  shape.fragmentNode = vec4(normalView, 1);
  let scene = new Scene(),
    quality = {},
    // The passes over the scene, and everything else the pipeline owns.
    passes = [],
    owned = [],
    built = "";

  function build({ samples, ao, aoScale, aoSamples, bloom: glowing, scale }) {
    for (const node of owned) node.dispose();
    const picture = pass(scene, camera, { samples }).setResolutionScale(scale);
    passes = [picture];
    owned = [picture];
    const drawn = picture.getTextureNode();
    let output = picture,
      colorAt = (at) => drawn.sample(at);
    if (ao) {
      // Glass, steam and firelight take no shade and give none.
      const shapes = pass(scene, camera, { samples: 0 }).setResolutionScale(scale * aoScale),
        shade = new ContactShadeNode(shapes, camera, scale * aoScale),
        smooth = smoothed(shade.getTextureNode(), scale * aoScale);
      shapes.overrideMaterial = shape;
      shapes.transparent = false;
      shade.samples.value = aoSamples;
      shade.radius.value = REACH;
      passes.push(shapes);
      owned.push(shapes, shade, smooth);
      output = vec4(picture.rgb.mul(smooth.r), 1);
      colorAt = (at) => drawn.sample(at).rgb.mul(smooth.sample(at).r);
    }
    if (glowing) {
      // The glow takes the picture after its contact shade, so the shade dims it too.
      const glow = softBloom(colorAt, ROOM_BLOOM);
      owned.push(glow);
      output = output.add(glow);
    }
    pipeline.outputNode = output;
    pipeline.needsUpdate = true;
  }

  return {
    shading: tslRoomShading,
    environment,
    show(next) {
      scene = next;
      for (const each of passes) each.scene = scene;
    },
    resize({ width, height, pixelRatio, ...next }) {
      const scale = (pixelRatio ?? renderer.getPixelRatio()) / renderer.getPixelRatio();
      // WebGPU multisamples by four or not at all.
      if (backendOf(renderer) === "webgpu") next.samples = next.samples > 1 ? 4 : 0;
      quality = { ...next, scale };
      const wanted = JSON.stringify(quality);
      if (wanted === built) return;
      built = wanted;
      build(quality);
    },
    resizeShadow: () => rebindShadows(scene),
    compile: () => compileWhole(renderer, passes[0]),
    draw(exposure) {
      renderer.toneMappingExposure = exposure;
      pipeline.render();
    },
    diagnostics: () => ({
      drawCalls: renderer.info.render.drawCalls,
      triangles: renderer.info.render.triangles,
      programs: renderer.info.memory.programs,
      render: {
        pixelRatio: renderer.getPixelRatio() * quality.scale,
        width: passes[0]?.renderTarget.width,
        height: passes[0]?.renderTarget.height,
        samples: quality.samples,
        ao: quality.ao,
        aoWidth: passes[1]?.renderTarget.width,
        aoSamples: quality.aoSamples,
        bloom: quality.bloom,
      },
    }),
  };
}

// Three's PMREMGenerator draws the room's surroundings with whatever outputs
// the renderer has, and a compile of the village leaves the scene's set while
// it waits (src/render/whole.js). Drawn into a cube, which has no texture of
// theirs, they make shaders that write nothing.
function surroundings(renderer) {
  const outputs = renderer.getMRT();
  renderer.setMRT(null);
  const texture = createRoomEnvironment(new PMREMGenerator(renderer));
  renderer.setMRT(outputs);
  return texture;
}
