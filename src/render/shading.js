// How the world's living and weathered materials are drawn: TSL node
// materials for WebGPURenderer. The renderer turns the world's plain materials
// into node materials by itself; only those with something of their own to
// draw are here. The builders ask for each of these by name.
//
// Each takes a plain material and returns the one to draw with. `time` is an
// object whose `value` the builder moves on.
//
// A position moved here moves in the shadow map too, and so does a mask, so
// nothing needs a depth material of its own.

import {
  AdditiveBlending,
  DoubleSide,
  InstancedBufferAttribute,
  InstancedBufferGeometry,
  Mesh,
  MeshStandardNodeMaterial,
  NodeMaterial,
  PlaneGeometry,
  PointsNodeMaterial,
} from "three/webgpu";
import {
  Fn,
  If,
  Loop,
  abs,
  attribute,
  bitAnd,
  cameraProjectionMatrix,
  cameraViewMatrix,
  clamp,
  cos,
  distance,
  dot,
  exp,
  float,
  floor,
  fract,
  fwidth,
  length,
  materialColor,
  materialPointSize,
  materialRoughness,
  max,
  mix,
  modelViewMatrix,
  normalViewGeometry,
  normalize,
  positionGeometry,
  positionLocal,
  positionView,
  positionViewDirection,
  positionWorld,
  referenceAttribute,
  renderGroup,
  screenDPR,
  shiftRight,
  sin,
  smoothstep,
  sqrt,
  step,
  struct,
  uint,
  uniform,
  uv,
  vec2,
  vec3,
  vec4,
  viewportSize,
} from "three/tsl";

/** A builder's clock, or anything else whose `value` it moves on, as a uniform. */
export const clock = (time) =>
  uniform(0)
    .setGroup(renderGroup)
    .onRenderUpdate(() => time.value);

/**
 * The material as a node material whose vertices stand at `position`. Depth
 * materials come back as they are: this renderer never asks for one.
 */
function swaying(material, position) {
  if (!material.isMeshStandardMaterial) return material;
  const swayed = new MeshStandardNodeMaterial().copy(material);
  swayed.positionNode = position;
  return swayed;
}

// By now `positionLocal` has been through the instance's matrix, so a sway in
// world directions is simply added to it.
const instance = referenceAttribute("instanceMatrix", "mat4");

/**
 * Each leaf rides the breeze, sheltered near the ground, and flutters at its
 * tip. `ground` is how high the ground lies under its tree, and `push` moves it
 * besides, by where it hangs, its own phase and the clock.
 */
const leafSway = (time, ground = 0, push = () => vec3(0)) =>
  Fn(() => {
    const now = clock(time),
      anchor = instance.element(3).xyz.toVar(),
      phase = anchor.x.mul(0.83).add(anchor.z.mul(0.67)).toVar(),
      shelter = smoothstep(0.5, 3, anchor.y.sub(ground)).toVar(),
      breeze = vec3(
        sin(now.mul(1.15).add(phase)).mul(0.028),
        sin(now.mul(1.7).add(phase.mul(1.3))).mul(0.009),
        cos(now.mul(0.94).add(phase)).mul(0.019),
      ),
      flutter = sin(now.mul(2.7).add(phase.mul(4)))
        .mul(0.065)
        .mul(positionGeometry.z)
        .mul(positionGeometry.z);
    return positionLocal
      .add(breeze.add(instance.element(1).xyz.mul(flutter)).mul(shelter))
      .add(push(anchor, phase, now));
  })();

const leafWind = (material, time) => swaying(material, leafSway(time));

/** A shove, at `shake`'s x and z, rattles the leaves near it and dies away. */
function groundedLeafWind(material, time, shake) {
  const shove = uniform(shake).setGroup(renderGroup);
  return swaying(
    material,
    leafSway(time, attribute("groundLift", "float"), (anchor, phase, now) => {
      const since = now.sub(shove.z).toVar(),
        strength = shove.w
          .mul(step(0, since))
          .mul(exp(since.mul(-2.6)))
          .mul(smoothstep(1.3, 2.3, distance(anchor.xz, shove.xy)).oneMinus());
      return vec3(
        sin(since.mul(31).add(phase.mul(5))),
        sin(since.mul(23).add(phase.mul(3))).mul(0.5),
        cos(since.mul(27).add(phase.mul(4))),
      ).mul(strength);
    }),
  );
}

/** Reeds bend from the root and their blades shiver, by each vertex's `reedWind`. */
function reedWind(material, time) {
  const position = Fn(() => {
    const now = clock(time),
      wind = attribute("reedWind", "vec3"),
      bend = wind.x,
      shiver = wind.y,
      phase = wind.z,
      sway = sin(now.mul(1.15).add(phase))
        .mul(0.055)
        .add(sin(now.mul(0.47).add(phase.mul(1.7))).mul(0.025));
    return positionLocal.add(
      vec3(
        sway.mul(bend).add(sin(now.mul(2.4).add(phase.mul(3))).mul(0.012).mul(shiver)),
        0,
        cos(now.mul(0.91).add(phase)).mul(0.035).mul(bend),
      ),
    );
  })();
  return swaying(material, position);
}

/** Meadow grass leans from its root with the leaves' breeze. */
function grassWind(material, time) {
  const BLADE = 0.32,
    LEAN = 0.05;
  const position = Fn(() => {
    const now = clock(time),
      anchor = instance.element(3).xyz,
      phase = anchor.x.mul(0.83).add(anchor.z.mul(0.67)).toVar(),
      // From the root (0) to the tip (1); the cone stands on its middle.
      height = positionGeometry.y.div(BLADE).add(0.5),
      lean = height.mul(height).mul(LEAN);
    return positionLocal.add(
      vec3(
        sin(now.mul(1.15).add(phase)).mul(lean),
        0,
        cos(now.mul(0.94).add(phase)).mul(lean).mul(0.7),
      ),
    );
  })();
  return swaying(material, position);
}

/** Saturated stone is darker and smoother just below the lapping waterline. */
function wetStone(material) {
  const stone = new MeshStandardNodeMaterial().copy(material),
    dry = smoothstep(0.08, 0.22, positionWorld.y);
  stone.colorNode = materialColor.mul(mix(0.62, 1, dry));
  stone.roughnessNode = mix(0.34, materialRoughness, dry);
  return stone;
}

/** A material that lays `paint`, a colour and its alpha, over what is behind it. */
export function film(paint, looks) {
  const material = new NodeMaterial();
  material.transparent = true;
  material.depthWrite = false;
  // These glow or shade by themselves, whatever the air between.
  material.fog = false;
  Object.assign(material, looks);
  material.fragmentNode = paint;
  return material;
}
export const GLOW = { blending: AdditiveBlending },
  GLOWING_SHEET = { ...GLOW, side: DoubleSide };

const hash = /*@__PURE__*/ Fn(([p]) => fract(sin(dot(p, vec2(127.1, 311.7))).mul(43758.5453)));
export const noise = /*@__PURE__*/ Fn(([p]) => {
  const i = floor(p).toVar(),
    part = fract(p).toVar(),
    f = part.mul(part).mul(part.mul(-2).add(3)).toVar();
  return mix(
    mix(hash(i), hash(i.add(vec2(1, 0))), f.x),
    mix(hash(i.add(vec2(0, 1))), hash(i.add(vec2(1, 1))), f.x),
    f.y,
  );
});

/**
 * The water falling over a weir, on a sheet whose uv is metres: across it, and
 * down the brook from the crest. `nose`, `foot` and `tail` are how far down it
 * leaves the crest, lands, and has lost its foam; the sheet's attribute `across`
 * runs from 0 to 1 between its edges.
 */
function cascade(material, time, { nose, foot, tail }) {
  const sheet = new MeshStandardNodeMaterial().copy(material),
    now = clock(time),
    across = attribute("across", "float"),
    ax = uv().x,
    dz = uv().y;
  // The foam heaves a little where the water lands.
  sheet.positionNode = positionLocal.add(
    vec3(
      0,
      smoothstep(foot - 0.1, foot + 0.1, dz)
        .mul(smoothstep(foot, tail, dz).oneMinus())
        .mul(0.012)
        .mul(sin(ax.mul(9).add(now.mul(6))))
        .mul(sin(dz.mul(11).sub(now.mul(4.3)))),
      0,
    ),
  );
  // Over the crest: a clear, glassy tongue of the pond's water.
  // Down the face: streaks that quicken and whiten as the water falls.
  const fall = smoothstep(nose - 0.03, foot, dz).toVar(),
    lane = ax.mul(23).add(sin(ax.mul(6.5)).mul(2)).toVar(),
    streak = mix(
      noise(vec2(lane, dz.mul(5).sub(now.mul(fall.mul(6).add(1.2))))),
      noise(vec2(lane.mul(2.3), dz.mul(9).sub(now.mul(8)))),
      0.4,
    ).toVar(),
    // At the foot and below: churned foam that thins and drifts away.
    pool = smoothstep(foot - 0.06, foot + 0.04, dz).toVar(),
    beyond = clamp(dz.sub(foot).div(tail - foot), 0, 1).toVar(),
    drift = vec2(ax.mul(4), dz.sub(now.mul(0.42)).mul(4.5)).toVar(),
    foam = noise(drift).mul(0.6).add(noise(drift.mul(2.7).add(3.1)).mul(0.4)),
    cover = smoothstep(beyond.mul(0.6).add(0.25), beyond.mul(0.6).add(0.45), foam)
      .mul(smoothstep(0.55, 1, beyond).oneMinus())
      .toVar(),
    white = mix(
      smoothstep(0.25, 0.95, fall).mul(streak.mul(0.55).add(0.45)),
      mix(1, cover, smoothstep(0, 0.25, beyond)),
      pool,
    ).toVar(),
    alpha = mix(
      mix(streak.mul(0.12).add(0.28), streak.mul(0.3).add(0.62), fall),
      mix(1, cover, smoothstep(0, 0.2, beyond)).mul(0.92),
      pool,
    );
  sheet.colorNode = mix(
    vec3(0.42, 0.55, 0.52).mul(streak.mul(0.3).add(0.85)),
    vec3(0.94, 0.97, 0.96),
    white,
  );
  sheet.opacityNode = alpha
    .mul(smoothstep(0, 0.06, dz.add(0.06)))
    .mul(smoothstep(0, 0.012, across))
    .mul(smoothstep(0.985, 1, across).oneMinus());
  sheet.roughnessNode = mix(0.06, 0.7, white);
  return sheet;
}

/**
 * Sunlight slanting through leaves, on an open tube along its way: brightest
 * where the tube faces the eye, and fading at both its ends.
 */
function lightShafts(strength) {
  const facing = abs(dot(normalViewGeometry, positionViewDirection)),
    end = smoothstep(0, 0.25, uv().y).mul(smoothstep(0.55, 0.95, uv().y).oneMinus());
  return film(
    vec4(vec3(1, 0.86, 0.58).mul(facing).mul(facing).mul(end).mul(clock(strength)), 1),
    GLOWING_SHEET,
  );
}

const crownHash = /*@__PURE__*/ Fn(([point]) => {
  const p = fract(point.mul(vec3(0.1031, 0.103, 0.0973))).toVar();
  p.addAssign(dot(p, p.yxz.add(33.33)));
  return fract(p.xxy.add(p.yxx).mul(p.zyx));
});

const LeafCell = /*@__PURE__*/ struct({ hash: "vec3", reach: "vec2" });

// The leaf cell nearest p: its hash, and how far p lies from the cell's own
// point (reach.x) and from the edge it shares with the next cell (reach.y).
// Searches the 2 x 2 x 2 cells around p's nearest corner, which is enough for
// points jittered within their cells.
const crownCell = /*@__PURE__*/ Fn(([p]) => {
  const base = floor(p.sub(0.5)).toVar(),
    hash = vec3(0).toVar(),
    f1 = float(8).toVar(),
    f2 = float(8).toVar();
  Loop({ start: uint(0), end: uint(8), type: "uint" }, ({ i }) => {
    const cell = base.add(vec3(bitAnd(i, 1), bitAnd(shiftRight(i, 1), 1), shiftRight(i, 2))),
      h = crownHash(cell).toVar(),
      away = cell.add(0.2).add(h.mul(0.6)).sub(p).toVar(),
      d = dot(away, away).toVar();
    If(d.lessThan(f1), () => {
      f2.assign(f1);
      f1.assign(d);
      hash.assign(h);
    }).ElseIf(d.lessThan(f2), () => {
      f2.assign(d);
    });
  });
  const nearest = sqrt(f1).toVar();
  return LeafCell(hash, vec2(nearest, sqrt(f2).sub(nearest)));
});

// A crown's shell broken into leaves. Lit as a plain smooth shell, a cluster
// reads as a ball among the leaves, so the shader breaks its surface into
// leaf-sized cells in world space, each with its own tilt and tone of green,
// and toward the silhouette whole cells drop out, so the edge is ragged with
// leaves instead of round. When a cell covers only a few pixels the pattern
// gives way to a plain shell with a soft edge, so it never shimmers.
//
// `cells` is how many leaves stand along a metre, and an `open` shell has gaps
// between them: `shade`, the shade shells inside the orchard's and the wood's
// crowns, where each cell keeps an angular leaf at its middle like the leaf
// blades around it. `crown`, every tree's distant crown in first person, stands
// in for all its leaves: larger cells, closed, some in shade.
function leafy(cells, open) {
  const material = new MeshStandardNodeMaterial({ vertexColors: true, roughness: 0.9 }),
    point = positionWorld.mul(cells).toVar(),
    cell = crownCell(point).toVar(),
    hash = cell.get("hash"),
    reach = cell.get("reach"),
    // 1 where a leaf covers enough pixels to draw, fading to 0.
    leaf = smoothstep(0.18, 0.45, length(fwidth(point))).oneMinus().toVar(),
    // The shell's own normal: elsewhere than in a normal's own graph,
    // `normalView` is the one made of it below.
    rim = abs(dot(normalViewGeometry, normalize(positionView))).oneMinus();
  const kept = open
    ? rim
        .lessThanEqual(hash.y.mul(0.5).add(0.45))
        .and(hash.x.greaterThanEqual(0.22))
        .and(reach.y.greaterThanEqual(0.16))
        .and(reach.x.lessThanEqual(hash.x.mul(0.2).add(0.48)))
    : rim.lessThanEqual(hash.y.mul(0.35).add(0.62));
  // Not select(): what a branch works out first is worked out again after it,
  // and `cell` is the dear part.
  const drawn = leaf.greaterThan(0.5);
  material.maskNode = drawn.and(kept).or(drawn.not().and(rim.lessThanEqual(0.8)));
  // Each leaf turns its own way; together they face the sky more than a
  // ball does, so the cluster takes the light evenly.
  const up = normalize(cameraViewMatrix.mul(vec4(0, 1, 0, 0)).xyz),
    turn = cameraViewMatrix.mul(vec4(hash.mul(2).sub(1), 0)).xyz;
  material.normalNode = normalize(mix(normalViewGeometry, up, 0.45).add(turn.mul(0.6).mul(leaf)));
  // Its own tone of green; on a closed crown, some leaves lie in shade.
  const tone = hash.z.mul(0.45).add(0.75),
    shaded = open ? tone : tone.mul(hash.x.lessThan(0.3).select(0.62, 1));
  material.colorNode = materialColor.mul(mix(0.92, shaded, leaf));
  return material;
}

/**
 * A square for each point of `geometry`, for a material that stands it at the
 * attribute `place` and takes the point's other attributes by their names.
 * WebGPU draws a point one pixel wide whatever its size.
 */
export function squares(geometry, material) {
  const each = new InstancedBufferGeometry().copy(new PlaneGeometry());
  for (const [name, { array, itemSize }] of Object.entries(geometry.attributes)) {
    const instanced = new InstancedBufferAttribute(array, itemSize);
    each.setAttribute(name === "position" ? "place" : name, instanced);
    // A builder that moves its points moves the squares with them.
    geometry.setAttribute(name, instanced);
  }
  each.instanceCount = geometry.attributes.position.count;
  // Worked out when they are first drawn, once a builder has placed them.
  each.computeBoundingSphere = () => {
    geometry.computeBoundingSphere();
    each.boundingSphere = geometry.boundingSphere;
  };
  const mesh = new Mesh(each, material);
  // What it stands for, which src/game/fingerprint.js prints.
  mesh.userData.points = geometry;
  return mesh;
}

/** Points that shrink with distance, as a perspective view's do, and never below a pixel. */
function points(geometry, material) {
  const sized = new PointsNodeMaterial().copy(material),
    place = attribute("place", "vec3"),
    away = modelViewMatrix.mul(vec4(place, 1)).z.negate(),
    // Pixels of the screen for each metre; a view without perspective, whose
    // matrix ends in 1, takes the size in pixels as it is. The material's own
    // attenuation would settle which of the two for every camera by the first.
    scale = mix(viewportSize.y.div(screenDPR).div(2).div(away), 1, cameraProjectionMatrix.element(3).w);
  sized.positionNode = place;
  sized.sizeAttenuation = false;
  sized.sizeNode = max(materialPointSize.mul(scale), screenDPR.reciprocal());
  return squares(geometry, sized);
}

export const tslShading = {
  leafWind,
  groundedLeafWind,
  reedWind,
  grassWind,
  wetStone,
  cascade,
  lightShafts,
  crown: () => leafy(2.4, false),
  shade: () => leafy(3.6, true),
  points,
};
