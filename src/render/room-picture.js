// How WebGPURenderer draws the rooms (src/interior.js, which says what a picture
// does): the scene, contact shade where things meet, its glow, and the
// tone-mapped picture. src/interior-picture.js draws them for the live game.

import {
  NodeMaterial,
  PMREMGenerator,
  RedFormat,
  RenderPipeline,
  Scene,
  UnsignedByteType,
} from "three/webgpu";
import { Fn, float, normalView, pass, rtt, textureSize, uv, vec2, vec4 } from "three/tsl";
import { bloom } from "three/addons/tsl/display/BloomNode.js";
import GTAONode from "three/addons/tsl/display/GTAONode.js";
import { createRoomEnvironment } from "../room-environment.js";
import { backendOf } from "./renderer.js";
import { tslRoomShading } from "./room-shading.js";
import { rebindShadows } from "./shadows.js";
import { compileWhole } from "./whole.js";

// The live game's bloom (src/bloom.js) scales its levels by their own sum as
// well as by its strength, and its blurs are narrower: this strength lights a
// room as much as its 0.13 does.
const BLOOM = { strength: 0.04, radius: 0.4, threshold: 1.3 },
  // How far a thing shades what it meets, in metres: the reach that darkens the
  // rooms as much, on the whole, as the live game's shade does.
  REACH = 0.6;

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

export function createRoomPicture(renderer, camera) {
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
    let output = picture;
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
    }
    if (glowing) {
      const glow = bloom(output, BLOOM.strength, BLOOM.radius, BLOOM.threshold);
      owned.push(glow);
      output = output.add(glow);
    }
    pipeline.outputNode = output;
    pipeline.needsUpdate = true;
  }

  return {
    shading: tslRoomShading,
    environment: createRoomEnvironment(new PMREMGenerator(renderer)),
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
