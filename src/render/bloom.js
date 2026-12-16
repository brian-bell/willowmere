// The village's glow for WebGPURenderer, drawn as the game draws it
// (src/bloom.js, src/bloom-shape.js): every pass at a quarter of the picture's
// resolution or below. Three's own BloomNode starts at half resolution, which is
// four times the pixels, and points one blur material at another texture
// between passes, which makes its bindings anew every frame; here each pass has
// a material of its own. Each pass costs this renderer tens of microseconds on
// the CPU, many times what the game's does, and at these sizes far more than its
// taps cost the GPU, so a level blurs both ways in one pass where the game's
// takes two, across and then down, to the same sum.

import {
  HalfFloatType,
  Node,
  NodeMaterial,
  NodeUpdateType,
  QuadMesh,
  RenderTarget,
  RendererUtils,
  Vector2,
} from "three/webgpu";
import {
  Fn,
  Loop,
  abs,
  context,
  float,
  luminance,
  passTexture,
  smoothstep,
  texture,
  uniform,
  uniformArray,
  uv,
  vec2,
  vec3,
  vec4,
} from "three/tsl";
import { LEVELS, SIGMAS, blurWeights, levelFactors } from "../bloom-shape.js";

const quad = /*@__PURE__*/ new QuadMesh(),
  size = /*@__PURE__*/ new Vector2();
let rendererState;

function target(name) {
  const made = new RenderTarget(1, 1, { type: HalfFloatType, depthBuffer: false });
  made.texture.name = name;
  made.texture.generateMipmaps = false;
  return made;
}

// Samples `source` around each texel of the target, `texel` in size, with a
// level's weights both ways. Sampling a larger level bilinearly at this level's
// texel centres also halves it.
const blur = (source, texel, weights) => {
  const radius = weights.length - 1,
    down = uniformArray(weights);
  return Fn(() => {
    const at = uv(),
      sum = vec3(0).toVar();
    Loop({ start: -radius, end: radius, type: "int", condition: "<=" }, ({ i: row }) => {
      const y = texel.y.mul(float(row)),
        across = vec3(0).toVar();
      for (let i = -radius; i <= radius; i++)
        across.addAssign(source.sample(at.add(vec2(texel.x.mul(i), y))).level(0).rgb.mul(weights[Math.abs(i)]));
      sum.addAssign(across.mul(down.element(abs(row))));
    });
    return vec4(sum, 1);
  })();
};

class SoftBloomNode extends Node {
  static get type() {
    return "SoftBloomNode";
  }

  constructor(colorAt, { strength, radius, threshold }) {
    super("vec4");
    this.colorAt = colorAt;
    this.strength = strength;
    this.radius = radius;
    this.threshold = uniform(threshold);
    this.texel = uniform(new Vector2());
    this.factors = Array.from({ length: LEVELS }, () => uniform(0));
    this.bright = target("SoftBloom.bright");
    // Each level's target and the size of its texels.
    this.levels = Array.from({ length: LEVELS }, (_, i) => ({
      blurred: target(`SoftBloom.level${i}`),
      texel: uniform(new Vector2()),
    }));
    this.result = target("SoftBloom.result");
    this.passes = [];
    this.width = 0;
    this.height = 0;
    this.output = passTexture(this, this.result.texture);
    this.updateBeforeType = NodeUpdateType.FRAME;
  }

  getTextureNode() {
    return this.output;
  }

  setSize(width, height) {
    this.width = width;
    this.height = height;
    this.texel.value.set(1 / width, 1 / height);
    let w = Math.max(1, Math.round(width / 4)),
      h = Math.max(1, Math.round(height / 4));
    this.bright.setSize(w, h);
    this.result.setSize(w, h);
    for (const level of this.levels) {
      level.blurred.setSize(w, h);
      level.texel.value.set(1 / w, 1 / h);
      w = Math.max(1, Math.round(w / 2));
      h = Math.max(1, Math.round(h / 2));
    }
  }

  updateBefore({ renderer }) {
    renderer.getDrawingBufferSize(size);
    if (size.x !== this.width || size.y !== this.height) this.setSize(size.x, size.y);
    levelFactors(this.strength, this.radius).forEach((factor, i) => (this.factors[i].value = factor));
    rendererState = RendererUtils.resetRendererState(renderer, rendererState);
    for (const [material, output] of this.passes) {
      quad.material = material;
      renderer.setRenderTarget(output);
      quad.render(renderer);
    }
    RendererUtils.restoreRendererState(renderer, rendererState);
  }

  setup(builder) {
    if (this.passes.length) return this.output;
    const shared = context(builder.getSharedContext()),
      pass = (name, fragment, output) => {
        const material = new NodeMaterial();
        material.name = name;
        material.contextNode = shared;
        material.fragmentNode = fragment;
        this.passes.push([material, output]);
      };
    // Each quarter-resolution texel averages four thresholded 2 × 2 taps, the
    // same input UnrealBloomPass thresholds at half resolution.
    const { colorAt, threshold, texel } = this,
      bright = (dx, dy) => {
        const color = colorAt(uv().add(vec2(texel.x.mul(dx), texel.y.mul(dy)))).rgb;
        return color.mul(smoothstep(threshold, threshold.add(0.01), luminance(color)));
      };
    pass(
      "SoftBloom bright",
      Fn(() => vec4(bright(-1, -1).add(bright(1, -1)).add(bright(-1, 1)).add(bright(1, 1)).mul(0.25), 1))(),
      this.bright,
    );
    let source = this.bright;
    this.levels.forEach((level, i) => {
      pass(`SoftBloom level ${i}`, blur(texture(source.texture), level.texel, blurWeights(SIGMAS[i])), level.blurred);
      source = level.blurred;
    });
    // No alpha, so adding the glow to the picture leaves its alpha as it was.
    pass(
      "SoftBloom composite",
      Fn(() => {
        const sum = texture(this.levels[0].blurred.texture).rgb.mul(this.factors[0]).toVar();
        for (let i = 1; i < LEVELS; i++)
          sum.addAssign(texture(this.levels[i].blurred.texture).rgb.mul(this.factors[i]));
        return vec4(sum, 0);
      })(),
      this.result,
    );
    return this.output;
  }

  dispose() {
    super.dispose();
    for (const each of [this.bright, this.result, ...this.levels.map((level) => level.blurred)])
      each.dispose();
    for (const [material] of this.passes) material.dispose();
  }
}

/**
 * The glow of a picture in `shape` (src/bloom-shape.js), where `colorAt(at)`
 * gives the picture's colour at `at`, a node of a place on it from 0 to 1.
 */
export const softBloom = (colorAt, shape) => new SoftBloomNode(colorAt, shape);
