// The water's shaders as TSL node materials, for WebGPURenderer: the solver's
// two passes and the surface, the same model and looks as the GLSL in
// src/water-shaders.js. docs/water.md says what each part is for.
//
// A screen or picture coordinate here starts at the top left on both backends,
// so wherever the GLSL adds an offset upward, these take it away.

import {
  Color,
  FloatType,
  DataTexture,
  HalfFloatType,
  LinearFilter,
  Matrix4,
  MeshPhysicalNodeMaterial,
  NoBlending,
  Node,
  NodeMaterial,
  NodeUpdateType,
  RGBAFormat,
  RenderTarget,
  Vector2,
  Vector3,
  Vector4,
} from "three/webgpu";
import {
  Discard,
  Fn,
  If,
  Loop,
  abs,
  all,
  cameraPosition,
  cameraProjectionMatrix,
  cameraProjectionMatrixInverse,
  cameraViewMatrix,
  cameraWorldMatrix,
  clamp,
  cos,
  dFdx,
  dFdy,
  dot,
  exp,
  float,
  floor,
  fract,
  fwidth,
  getViewPosition,
  int,
  ivec2,
  length,
  materialOpacity,
  max,
  min,
  mix,
  nodeObject,
  normalize,
  positionGeometry,
  positionWorld,
  pow,
  reflector,
  screenSize,
  screenUV,
  select,
  sin,
  smoothstep,
  texture,
  textureLoad,
  uniform,
  uniformArray,
  uv,
  vec2,
  vec3,
  vec4,
  viewportSharedTexture,
} from "three/tsl";
import { GRAVITY, STEP_IMPULSES } from "../water-bodies.js";

// What a body's own textures stand in for until it is drawn. A shader is built
// for a texture's type and filters, so these must have the real ones'.
const stillField = () => new DataTexture(new Float32Array(4), 1, 1, RGBAFormat, FloatType),
  stillState = () => new RenderTarget(1, 1, { type: HalfFloatType, depthBuffer: false }).texture;

const falls = (edge0, edge1, x) => smoothstep(edge0, edge1, x).oneMinus();

/**
 * The shallow-water solver: two full-screen passes, each from one of a body's
 * two state textures into the other, so a step ends where it began. A state
 * holds height, two face velocities and foam; the passes keep the pressure
 * gradient and the continuity update coupled.
 */
export function createSolverNodes() {
  const field = texture(stillField()),
    state = texture(stillState()),
    texel = uniform(new Vector2()),
    size = uniform(new Vector2()),
    dt = uniform(0),
    openEnds = uniform(0),
    impulses = uniformArray(Array.from({ length: STEP_IMPULSES }, () => new Vector4())),
    impulseCount = uniform(0, "int");
  // Every sample names its level, as WGSL asks of one inside a branch.
  const stateAt = (at) => state.sample(at).level(0),
    // Beyond the grid is dry.
    fieldAt = Fn(([at]) =>
      select(
        all(at.greaterThanEqual(0)).and(all(at.lessThanEqual(1))),
        field.sample(at).level(0),
        vec4(0),
      ),
    );

  const momentum = Fn(() => {
    const at = screenUV.toVar(),
      f = fieldAt(at).toVar(),
      next = vec4(0).toVar();
    If(f.a.greaterThanEqual(0.5), () => {
      const c = stateAt(at).toVar(),
        dx = vec2(texel.x, 0),
        dz = vec2(0, texel.y),
        toRight = fieldAt(at.add(dx)).a.toVar(),
        toTop = fieldAt(at.add(dz)).a.toVar(),
        // Semi-Lagrangian transport by the prescribed current + local wave velocity.
        back = at.sub(f.yz.add(c.yz).mul(dt).div(size)).toVar(),
        moved = stateAt(clamp(back, texel.mul(0.5), texel.mul(0.5).oneMinus())),
        advected = select(fieldAt(back).a.lessThan(0.5), c, moved).toVar(),
        right = select(toRight.greaterThan(0.5), stateAt(at.add(dx)).r, c.r),
        top = select(toTop.greaterThan(0.5), stateAt(at.add(dz)).r, c.r),
        pressure = vec2(right, top).sub(c.r).div(size.mul(texel)),
        velocity = advected.yz
          .sub(pressure.mul(dt).mul(GRAVITY))
          .mul(exp(dt.negate().mul(float(0.025).div(max(f.r, 0.015)).add(0.48))))
          .mul(vec2(toRight, toTop));
      next.assign(vec4(advected.r, clamp(velocity, -1.5, 1.5), advected.a));
    });
    return next;
  });

  const continuity = Fn(() => {
    const at = screenUV.toVar(),
      f = fieldAt(at).toVar(),
      next = vec4(0).toVar();
    If(f.a.greaterThanEqual(0.5), () => {
      const dx = vec2(texel.x, 0),
        dz = vec2(0, texel.y),
        cell = size.mul(texel),
        c = stateAt(at).toVar(),
        left = stateAt(at.sub(dx)).g,
        bottom = stateAt(at.sub(dz)).b,
        fr = fieldAt(at.add(dx)).toVar(),
        ft = fieldAt(at.add(dz)).toVar(),
        fl = fieldAt(at.sub(dx)).toVar(),
        fb = fieldAt(at.sub(dz)).toVar(),
        // Fluxes through shared faces use the same average resting depth on both cells.
        across = f.r.add(fr.r).mul(c.g).mul(fr.a).sub(f.r.add(fl.r).mul(left).mul(fl.a)),
        along = f.r.add(ft.r).mul(c.b).mul(ft.a).sub(f.r.add(fb.r).mul(bottom).mul(fb.a)),
        divergence = across.mul(0.5).div(cell.x).add(along.mul(0.5).div(cell.y)).toVar(),
        height = c.r.sub(dt.mul(divergence)).toVar(),
        impact = float(0).toVar(),
        p = at.sub(0.5).mul(size).toVar();
      Loop(impulseCount, ({ i }) => {
        const impulse = impulses.element(i).toVar(),
          away = p.sub(impulse.xy).toVar(),
          d = dot(away, away).div(impulse.z.mul(impulse.z)).toVar();
        // Zero-integral Mexican-hat impulse avoids adding water at every splash.
        height.addAssign(d.oneMinus().mul(exp(d.negate())).mul(impulse.w));
        impact.addAssign(exp(d.mul(-0.5)).mul(abs(impulse.w)).mul(6));
      });
      const sponge = openEnds.mul(falls(0, 0.045, min(at.y, at.y.oneMinus())));
      height.mulAssign(exp(dt.negate().mul(sponge.mul(8).add(0.22))));
      const compression = max(0, divergence.negate().sub(0.28)).mul(0.055),
        foam = c.a.mul(exp(dt.mul(-0.9))).add(compression.mul(dt)).add(impact),
        most = min(0.12, f.r.mul(0.45));
      next.assign(vec4(clamp(height, most.negate(), most), c.yz, clamp(foam, 0, 1)));
    });
    return next;
  });

  const pass = (name, node) => {
    const material = new NodeMaterial();
    material.name = `Shallow water · ${name}`;
    material.fragmentNode = node();
    material.depthTest = material.depthWrite = material.fog = false;
    // The fourth number is foam, not how much to cover.
    material.blending = NoBlending;
    return material;
  };
  return {
    momentum: pass("momentum", momentum),
    continuity: pass("continuity", continuity),
    field,
    state,
    texel,
    size,
    dt,
    openEnds,
    impulses,
    impulseCount,
  };
}

// Directional gravity waves and their short capillary detail, in metres:
// direction, wavelength, share of the amplitude, phase.
const WAVES = [
  [0.28, 0.96, 1.74, 0.32, 0.0],
  [-0.6, 0.8, 0.93, 0.23, 1.7],
  [0.91, 0.4146, 0.51, 0.15, 4.1],
  [-0.89, 0.456, 0.29, 0.1, 2.3],
  [0.78, -0.626, 1.19, 0.12, 5.2],
  [-0.32, -0.947, 0.67, 0.07, 0.8],
  [0.54, 0.842, 0.38, 0.04, 3.6],
];

const hash = /*@__PURE__*/ Fn(([p]) => fract(sin(dot(p, vec2(127.1, 311.7))).mul(43758.5453)));
const noise = /*@__PURE__*/ Fn(([p]) => {
  const i = floor(p).toVar(),
    whole = fract(p).toVar(),
    f = whole.mul(whole).mul(whole.mul(-2).add(3)).toVar();
  return mix(
    mix(hash(i), hash(i.add(vec2(1, 0))), f.x),
    mix(hash(i.add(vec2(0, 1))), hash(i.add(1)), f.x),
    f.y,
  );
});
// The part of light a face turned `cosine` from the eye gives back; air to water, IOR 1.333.
const fresnel = (cosine) => pow(clamp(cosine.oneMinus(), 0, 1), 5).mul(0.97963).add(0.02037);

/** Runs `before` as each surface is about to draw, ahead of what its shader reads. */
class BeforeSurface extends Node {
  static get type() {
    return "BeforeSurface";
  }

  constructor(before) {
    super();
    this.before = before;
    this.updateBeforeType = NodeUpdateType.OBJECT;
  }

  updateBefore(frame) {
    this.before(frame);
  }
}

/**
 * The one material every body's surface draws with. `before(frame)` runs as a
 * surface is about to draw; it has to `take` up that surface's body, and may
 * draw its reflection first. `sun` is the light whose shadow falls on the water;
 * its shadow must already have its node when the first surface draws.
 */
export function createSurfaceNodes(sun, before) {
  const time = uniform(0),
    dusk = uniform(0),
    sunDirection = uniform(new Vector3()),
    sunColor = uniform(new Color()),
    skyColor = uniform(new Color()),
    // A body's own.
    field = texture(stillField()),
    state = texture(stillState()),
    texel = uniform(new Vector2()),
    size = uniform(new Vector2()),
    centre = uniform(new Vector2()),
    amplitude = uniform(0),
    roughness = uniform(0),
    absorption = uniform(new Vector3()),
    scatter = uniform(new Color()),
    toReflection = uniform(new Matrix4()),
    reflectionScale = uniform(new Vector2()),
    reflectionReady = uniform(0),
    // Three's own reflector draws the whole scene at full size for every
    // surface in every frame, with a clip plane for perspective views alone.
    // This one's picture comes from `before`.
    reflection = reflector({ defaultTexture: stillState(), reflector: new BeforeSurface(before) });
  let opaqueScene;

  // Height and slope, by gravity-wave dispersion.
  const waves = Fn(([p]) => {
    const sum = vec3(0).toVar();
    for (const [x, z, wavelength, share, phase] of WAVES) {
      const k = (2 * Math.PI) / wavelength,
        omega = Math.sqrt(GRAVITY * k + 0.000074 * k ** 3),
        angle = dot(p, vec2(x, z)).mul(k).sub(time.mul(omega)).add(phase).toVar();
      sum.addAssign(vec3(sin(angle), vec2(x, z).mul(cos(angle).mul(k))).mul(share));
    }
    return sum.mul(amplitude);
  });

  const position = Fn(() => {
    const still = field.sample(uv()).level(0).toVar(),
      edge = smoothstep(0, 0.1, still.r).mul(still.a),
      lift = waves(vec2(positionGeometry.x, positionGeometry.z).add(centre)).x.add(
        state.sample(uv()).level(0).r,
      );
    return vec3(positionGeometry.x, positionGeometry.y.add(lift.mul(edge)), positionGeometry.z);
  });
  const caustic = Fn(([from]) => {
    const p = from.mul(7).toVar();
    p.addAssign(
      vec2(
        sin(p.y.mul(0.68).add(time.mul(0.64))),
        cos(p.x.mul(0.59).sub(time.mul(0.51))),
      ).mul(0.8),
    );
    const a = abs(sin(p.x.add(p.y.mul(0.38))).mul(sin(p.y.sub(p.x.mul(0.24)))));
    return pow(a.oneMinus(), 18);
  });
  const ripple = (p) =>
    vec2(
      sin(p.x.mul(43).add(p.y.mul(17)).add(sin(p.y.mul(11)))),
      cos(p.y.mul(37).sub(p.x.mul(21)).add(sin(p.x.mul(9)))),
    );
  // The opaque scene's alpha is the height of the surface it shows at each pixel
  // (src/render/pipeline.js); `scene` is the copy of it the surfaces read.
  const shownHeight = (scene, at) => textureLoad(scene, ivec2(at.mul(screenSize)), int(0)).a;
  /** The point at `height` that the opaque scene shows at `at` on the screen. */
  const behindAt = (at, height) => {
    const onRay = (depth) =>
        cameraWorldMatrix.mul(vec4(getViewPosition(at, depth, cameraProjectionMatrixInverse), 1)).xyz,
      near = onRay(0.25).toVar(),
      along = onRay(0.75).sub(near).toVar(),
      // A level ray meets every height nowhere, or everywhere.
      rise = select(along.y.greaterThanEqual(0), max(along.y, 1e-6), min(along.y, -1e-6));
    return near.add(along.mul(height.sub(near.y).div(rise)));
  };

  const paint = Fn(() => {
    const still = field.sample(uv()).level(0).toVar();
    If(still.a.lessThan(0.5), () => {
      Discard();
    });
    const water = state.sample(uv()).level(0).toVar(),
      heightAt = (x, z) => state.sample(uv().add(vec2(texel.x.mul(x), texel.y.mul(z)))).level(0).r,
      place = positionWorld.xz.toVar(),
      slope = vec2(heightAt(1, 0).sub(heightAt(-1, 0)), heightAt(0, 1).sub(heightAt(0, -1)))
        .div(texel.mul(size).mul(2))
        .add(waves(place).yz)
        .toVar();
    // Two-phase flow mapping transports micro-ripples without unbounded UV stretching.
    const phase = fract(time.mul(0.16)).toVar(),
      phaseB = fract(time.mul(0.16).add(0.5)),
      footprint = max(length(dFdx(place)), length(dFdy(place)));
    slope.addAssign(
      mix(
        ripple(place.sub(still.yz.mul(phase).mul(6.25)).toVar()),
        ripple(place.sub(still.yz.mul(phaseB).mul(6.25)).toVar()),
        abs(phase.mul(2).sub(1)),
      )
        .mul(min(amplitude.mul(2.8), 0.055))
        .mul(falls(0.02, 0.12, footprint)),
    );
    slope.mulAssign(smoothstep(0, 0.07, still.r));
    const N = normalize(vec3(slope.x.negate(), 1, slope.y.negate())).toVar(),
      // A view without perspective, whose matrix ends in 1, looks along the
      // camera's own axis from every point.
      flat = cameraProjectionMatrix.element(3).w,
      V = normalize(
        mix(cameraPosition.sub(positionWorld), cameraWorldMatrix.element(2).xyz, flat),
      ).toVar(),
      NoV = max(dot(N, V), 0.05).toVar();

    // The opaque scene as drawn so far. Every surface shares this material, so a
    // frame copies it once, at the first surface; but each node of this kind
    // takes a copy, and sample() would make it two. The rest read its texture.
    const refractedAt = screenUV.toVar(),
      opaque = viewportSharedTexture(refractedAt, int(0)),
      scene = opaque.value,
      at = screenUV,
      behind = shownHeight(scene, at).toVar(),
      verticalDepth = clamp(positionWorld.y.sub(behind), 0, 3),
      bend = cameraViewMatrix.mul(vec4(N, 0)).xy.mul(vec2(1, -1)),
      offset = bend.mul(0.014).mul(min(verticalDepth, 1)),
      pixel = vec2(1).div(screenSize);
    refractedAt.assign(clamp(at.add(offset), pixel, pixel.oneMinus()));
    const refracted = shownHeight(scene, refractedAt).toVar();
    // Reject foreground samples: a bank or bridge must never smear into the water.
    If(refracted.greaterThan(positionWorld.y.sub(0.012)), () => {
      refractedAt.assign(at);
      refracted.assign(behind);
    });
    const thickness = clamp(
        positionWorld.y.sub(refracted).div(max(V.y, 0.25)),
        0,
        4,
      ).toVar(),
      transmission = exp(absorption.negate().mul(thickness)).toVar(),
      shade = float(nodeObject(sun.shadow.shadowNode)).toVar(),
      focus = caustic(behindAt(refractedAt, refracted).xz.add(slope.mul(min(thickness, 0.8)))),
      bed = opaque.rgb
        .mul(
          focus
            .mul(0.34)
            .mul(exp(thickness.mul(-0.7)))
            .mul(dusk.mul(0.85).oneMinus())
            .mul(shade)
            .add(1),
        ),
      underwater = bed
        .mul(transmission)
        .add(scatter.mul(transmission.oneMinus()).mul(shade.mul(0.45).add(0.55)));

    opaqueScene = scene;
    opaqueScene.minFilter = opaqueScene.magFilter = LinearFilter;

    const mirrored = toReflection.mul(vec4(positionWorld, 1)).toVar();
    reflection.uvNode = clamp(
      mirrored.xy.div(mirrored.w).add(slope.mul(vec2(0.018, -0.018)).mul(reflectionScale)),
      0.002,
      0.998,
    );
    const reflected = mix(skyColor, reflection.rgb, reflectionReady),
      color = mix(underwater, reflected, fresnel(NoV)).toVar();

    // GGX sunlight with derivative-based specular antialiasing.
    const H = normalize(V.add(sunDirection)).toVar(),
      NoL = max(dot(N, sunDirection), 0).toVar(),
      NoH = max(dot(N, H), 0).toVar(),
      rough = clamp(roughness.add(length(fwidth(N)).mul(0.35)), 0.09, 0.45).toVar(),
      alpha2 = pow(rough, 4).toVar(),
      denom = NoH.mul(NoH).mul(alpha2.sub(1)).add(1).toVar(),
      D = alpha2.div(max(denom.mul(denom).mul(Math.PI), 0.00001)),
      k = pow(rough.add(1), 2).div(8).toVar(),
      G = NoV.div(NoV.mul(k.oneMinus()).add(k)).mul(NoL.div(NoL.mul(k.oneMinus()).add(k))),
      F = fresnel(max(dot(V, H), 0));
    color.addAssign(
      sunColor.mul(min(D.mul(G).mul(F).div(max(NoV.mul(4), 0.05)), 3)).mul(shade),
    );

    const foamAt = place.sub(still.yz.mul(time).mul(0.6)).toVar(),
      broken = noise(foamAt.mul(19)).mul(0.6).add(noise(foamAt.mul(43)).mul(0.4)).toVar(),
      shore = falls(0.012, 0.065, still.r).mul(smoothstep(0.38, 0.7, broken)).mul(0.45),
      foam = clamp(
        water.a.mul(smoothstep(0.22, 0.72, broken)).mul(1.6).add(shore),
        0,
        0.75,
      ),
      foamColor = vec3(0.69, 0.77, 0.7)
        .mul(shade.mul(0.55).add(0.45))
        .mul(dusk.mul(0.55).oneMinus());
    return vec4(mix(color, foamColor, foam), 1);
  });

  let stream;
  const material = new NodeMaterial();
  material.name = "Physical water";
  material.positionNode = position();
  material.fragmentNode = paint();
  return {
    material,
    /**
     * Readies the surface for another renderer. While that compiles, Three gives
     * the copy of the opaque scene the canvas's format, and makes it again in
     * the scene's own only for a frame of another size than the copy has.
     */
    restore() {
      if (opaqueScene) Object.assign(opaqueScene.image, { width: 1, height: 1 });
    },
    /** Has the surface about to draw be `body`'s. */
    take({ config, field: depths, states, reflection: picture, resolution, ...body }) {
      field.value = depths;
      state.value = states[0].texture;
      reflection.value = picture.texture;
      texel.value.set(1 / resolution[0], 1 / resolution[1]);
      size.value.set(...config.size);
      centre.value.set(config.x, config.z);
      amplitude.value = config.amplitude;
      roughness.value = config.roughness;
      absorption.value.set(...config.absorption);
      scatter.value.set(config.scatter);
      toReflection.value.copy(body.toReflection);
      reflectionScale.value.copy(body.reflectionScale);
      reflectionReady.value = body.reflectionReady ? 1 : 0;
    },
    /** The clock and the light, the same for every body. */
    light(now, atDusk, background) {
      time.value = now;
      dusk.value = atDusk;
      sunDirection.value.copy(sun.position).sub(sun.target.position).normalize();
      sunColor.value.copy(sun.color).multiplyScalar(sun.intensity);
      if (background?.isColor) skyColor.value.copy(background);
    },
    /** The one material the falling streams share; they glint along their length. */
    jet(look) {
      if (!stream) {
        stream = new MeshPhysicalNodeMaterial(look);
        const glint = sin(uv().x.mul(105).sub(time.mul(24)));
        stream.opacityNode = materialOpacity.mul(glint.mul(0.32).add(0.68));
      }
      return stream;
    },
  };
}
