// @ts-check
// The shape of the village's glow and the rooms', which both renderers draw
// alike: the game's (src/bloom.js) and WebGPURenderer's (src/render/bloom.js).
// It has the response of UnrealBloomPass (strength, radius, threshold), but
// every pass runs at a quarter of the picture's resolution or below.

/** How strong the glow is, how far it spreads, and how bright a pixel must be to give any. */
export const BLOOM = { strength: 0.19, radius: 0.65, threshold: 1.15 };

/** The same for the rooms. */
export const ROOM_BLOOM = { strength: 0.13, radius: 0.4, threshold: 1.3 };

/** The glow is blurred at this many levels, each half the size of the one before. */
export const LEVELS = 5;

// Blur sigma per level, in that level's texels. Level 0 is a quarter of the
// drawing buffer; with the halving between levels these widths match
// UnrealBloomPass's five half-resolution-based mips.
export const SIGMAS = [0.8, 1.1, 1.6, 2.2, 2.7];
const BLOOM_FACTORS = [1.0, 0.8, 0.6, 0.4, 0.2];

/**
 * A level's Gaussian weights for a blur of `sigma` texels: the centre's first,
 * then one for each texel further out, which both sides take. Over both sides
 * they sum to one.
 * @param {number} sigma
 */
export function blurWeights(sigma) {
  const radius = Math.ceil(sigma * 2.5),
    weights = Array.from({ length: radius + 1 }, (_, i) => Math.exp((-0.5 * i * i) / (sigma * sigma))),
    sum = weights.reduce((a, w, i) => a + (i ? 2 * w : w), 0);
  return weights.map((w) => w / sum);
}

/**
 * How much of each level the picture adds.
 * @param {number} strength
 * @param {number} radius
 */
export function levelFactors(strength, radius) {
  const factors = BLOOM_FACTORS.map((f) => strength * ((1 - radius) * f + radius * (1.2 - f)));
  // UnrealBloomPass blends its composite with SRC_ALPHA, and that alpha is
  // the sum of these factors. Apply it too so the strength keeps its look.
  const alpha = factors.reduce((a, b) => a + b, 0);
  return factors.map((f) => f * alpha);
}
