// The village's living and weathered materials as TSL node materials: the same
// looks as the GLSL in src/scenery-shading.js, for WebGPURenderer. The renderer
// turns the world's plain materials into node materials by itself; only those
// with something of their own to draw are here.
//
// A position moved here moves in the shadow map too, and so does a mask, so
// nothing needs a depth material of its own.

import {
  InstancedBufferAttribute,
  InstancedBufferGeometry,
  Mesh,
  MeshStandardNodeMaterial,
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
  cos,
  dot,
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
  positionWorld,
  referenceAttribute,
  renderGroup,
  screenDPR,
  shiftRight,
  sin,
  smoothstep,
  sqrt,
  struct,
  uint,
  uniform,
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

/** Each leaf rides the breeze, sheltered near the ground, and flutters at its tip. */
function leafWind(material, time) {
  const position = Fn(() => {
    const now = clock(time),
      anchor = instance.element(3).xyz.toVar(),
      phase = anchor.x.mul(0.83).add(anchor.z.mul(0.67)).toVar(),
      shelter = smoothstep(0.5, 3, anchor.y).toVar(),
      breeze = vec3(
        sin(now.mul(1.15).add(phase)).mul(0.028),
        sin(now.mul(1.7).add(phase.mul(1.3))).mul(0.009),
        cos(now.mul(0.94).add(phase)).mul(0.019),
      ),
      flutter = sin(now.mul(2.7).add(phase.mul(4)))
        .mul(0.065)
        .mul(positionGeometry.z)
        .mul(positionGeometry.z);
    return positionLocal.add(breeze.add(instance.element(1).xyz.mul(flutter)).mul(shelter));
  })();
  return swaying(material, position);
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

// A crown's shell broken into leaves; src/crown-material.js says how and why.
// `cells` is how many leaves stand along a metre, and an `open` shell has gaps
// between them.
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

/** Points that shrink with distance as WebGLRenderer's do, and never below a pixel. */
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
  reedWind,
  grassWind,
  wetStone,
  crown: () => leafy(2.4, false),
  shade: () => leafy(3.6, true),
  points,
};
