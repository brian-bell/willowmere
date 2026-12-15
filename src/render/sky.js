// Eye-level sky: a painted gradient with sun glow, drifting clouds, a ring of
// distant hazy hills that settles the island into a valley, and faint stars at
// blue hour. Everything is computed from the view direction, so the dome has no
// position: it draws at the far plane behind the scene, only on pixels nothing
// else covered, and works for any perspective camera, including water's
// mirrored reflection captures. The village overview never sees the horizon.

import { BackSide, Color, NodeMaterial } from "three/webgpu";
import {
  Fn,
  If,
  atan,
  asin,
  cameraProjectionMatrix,
  cameraViewMatrix,
  clamp,
  color,
  dot,
  exp,
  floor,
  fract,
  fwidth,
  length,
  max,
  mix,
  normalize,
  positionGeometry,
  pow,
  screenCoordinate,
  sin,
  smoothstep,
  sqrt,
  step,
  texture,
  uniform,
  vec2,
  vec3,
  vec4,
} from "three/tsl";

// Each colour by day and at blue hour.
const palette = {
  zenith: ["#5d8fc4", "#1d2a52"],
  mid: ["#93bad8", "#3d5185"],
  horizon: ["#e6e2c8", "#9c98b8"],
  glow: ["#ffd79a", "#f2a582"],
  cloud: ["#fffaf0", "#d9a6a8"],
  cloudShade: ["#c7cfd8", "#3e4670"],
  farHills: ["#9db4c6", "#4a5880"],
  midHills: ["#86a98f", "#36455f"],
  nearHills: ["#6b9160", "#26343e"],
};

// Tileable value-noise fbm, baked once so the shader samples instead of hashing.
function cloudNoise(T, size = 256) {
  let seed = 4271;
  const rand = () =>
    (seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0) / 4294967296;
  const field = new Float32Array(size * size);
  for (let octave = 0, amplitude = 0.5; octave < 5; octave++, amplitude /= 2) {
    const period = 8 << octave,
      lattice = Array.from({ length: period * period }, rand),
      at = (i, j) => lattice[(j % period) * period + (i % period)];
    for (let y = 0; y < size; y++)
      for (let x = 0; x < size; x++) {
        const u = (x / size) * period,
          v = (y / size) * period,
          i = Math.floor(u),
          j = Math.floor(v),
          fu = (u - i) ** 2 * (3 - 2 * (u - i)),
          fv = (v - j) ** 2 * (3 - 2 * (v - j)),
          top = at(i, j) + (at(i + 1, j) - at(i, j)) * fu,
          bottom = at(i, j + 1) + (at(i + 1, j + 1) - at(i, j + 1)) * fu;
        field[y * size + x] += amplitude * (top + (bottom - top) * fv);
      }
  }
  let min = Infinity,
    max = -Infinity;
  for (const value of field) {
    min = Math.min(min, value);
    max = Math.max(max, value);
  }
  const data = new Uint8Array(size * size);
  for (let i = 0; i < data.length; i++)
    data[i] = Math.round(((field[i] - min) / (max - min)) * 255);
  const texture = new T.DataTexture(data, size, size, T.RedFormat);
  texture.wrapS = texture.wrapT = T.RepeatWrapping;
  texture.minFilter = T.LinearMipmapLinearFilter;
  texture.magFilter = T.LinearFilter;
  texture.generateMipmaps = true;
  texture.needsUpdate = true;
  return texture;
}

/** The dome, drawn with `material`, which must ignore where it stands. */
function skyDome(T, material) {
  const mesh = new T.Mesh(new T.SphereGeometry(1, 48, 24), material);
  mesh.name = "sky";
  mesh.frustumCulled = false;
  mesh.matrixAutoUpdate = false;
  mesh.userData.dynamic = true;
  // After the opaque scene, so covered pixels skip the shader, and before the
  // water surfaces (renderOrder 1e6), so refraction and reflections include it.
  mesh.renderOrder = 1e5;
  mesh.raycast = () => {};
  return mesh;
}

const hash = /*@__PURE__*/ Fn(([point]) => {
  const p = fract(point.mul(vec2(123.34, 456.21))).toVar();
  p.addAssign(dot(p, p.add(45.32)));
  return fract(p.x.mul(p.y));
});
// Integer frequencies keep each ridge seamless around the full circle.
const ridge = (a, seed, f) =>
  sin(a.mul(f).add(seed))
    .mul(0.5)
    .add(sin(a.mul(f * 2).add(seed * 1.7)).mul(0.3))
    .add(sin(a.mul(f * 5).add(seed * 2.9)).mul(0.12))
    .add(sin(a.mul(f * 11).add(seed * 4.1)).mul(0.05));
const copses = (a) => {
  const n = a.div(2 * Math.PI).add(0.5).mul(260).toVar(),
    h = hash(vec2(floor(n), 3)).toVar(),
    x = fract(n).mul(2).sub(1).toVar();
  return sqrt(max(x.mul(x).oneMinus(), 0)).mul(step(0.45, h)).mul(h.mul(0.7).add(0.3));
};
const layer = (elevation, top, w) => smoothstep(top.sub(w), top.add(w), elevation).oneMinus();

/**
 * The sky dome for `T` (three/webgpu), its glow on `sun`'s side.
 * `update(dusk, time, fog)` sets how far into blue hour it is, the clouds'
 * clock and the colour of the fog below the horizon.
 */
export function createSky(T, sun) {
  const dusk = uniform(0),
    time = uniform(0),
    fog = uniform(new Color()),
    toSun = sun.position.clone().sub(sun.target.position).normalize(),
    sunDirection = vec3(toSun.x, toSun.y, toSun.z),
    sunFlat = normalize(sunDirection.xz),
    noise = cloudNoise(T),
    pick = ([day, night]) => mix(color(day), color(night), dusk);

  const paint = Fn(() => {
    const d = normalize(positionGeometry).toVar(),
      elevation = asin(clamp(d.y, -1, 1)).toVar(),
      edge = fwidth(elevation).mul(1.2).toVar(),
      sunSide = dot(normalize(d.xz.add(1e-5)), sunFlat).mul(0.5).add(0.5).toVar(),
      sunDot = max(dot(d, sunDirection), 0).toVar(),
      horizon = pick(palette.horizon).toVar(),
      glow = pick(palette.glow).toVar(),
      hills = pick(palette.nearHills).toVar();

    // Sky gradient, warmed along the horizon on the sun's side.
    const up = clamp(elevation.div(Math.PI / 2), 0, 1).toVar(),
      horizonBand = exp(max(elevation, 0).mul(-9)).toVar(),
      sky = mix(horizon, pick(palette.mid), smoothstep(0, 0.22, up)).toVar();
    sky.assign(mix(sky, pick(palette.zenith), smoothstep(0.18, 0.85, up)));
    sky.assign(mix(sky, glow, horizonBand.mul(sunSide.mul(sunSide)).mul(mix(0.55, 0.9, dusk))));
    sky.addAssign(glow.mul(pow(sunDot, 24)).mul(mix(0.35, 0.15, dusk)));
    // The sun's disc, bright enough for the bloom pass to soften.
    sky.addAssign(
      vec3(2.4, 2.1, 1.6).mul(smoothstep(0.99955, 0.99985, sunDot)).mul(dusk.oneMinus()),
    );

    // Stars come out at blue hour, thinning toward the horizon glow.
    If(dusk.greaterThan(0.4).and(elevation.greaterThan(0.15)), () => {
      const place = d.mul(140).toVar(),
        cell = floor(place).toVar(),
        star = hash(cell.xy.add(cell.z.mul(31.7))),
        offset = vec3(hash(cell.yz), hash(cell.zx.add(7)), hash(cell.xy.add(3)))
          .mul(0.6)
          .add(0.2)
          .toVar(),
        point = smoothstep(0, 0.3, length(place.sub(cell).sub(offset))).oneMinus();
      sky.addAssign(
        vec3(0.9, 0.92, 1)
          .mul(step(0.993, star))
          .mul(point)
          .mul(offset.x.mul(0.6).add(0.25))
          .mul(smoothstep(0.15, 0.7, elevation))
          .mul(smoothstep(0.4, 1, dusk)),
      );
    });

    // A thin layer of cumulus projected onto a plane overhead. It fades out
    // above the horizon, so the direction below it is never seen.
    const uv = d.xz
        .div(max(d.y, 0).add(0.12))
        .mul(0.11)
        .add(time.mul(vec2(0.0008, 0.0003)))
        .toVar(),
      // Two scales of the baked noise break up its tiling.
      density = texture(noise, uv).r.mul(0.7).add(texture(noise, uv.mul(2.7).add(0.37)).r.mul(0.3)).toVar(),
      lit = clamp(density.sub(texture(noise, uv.add(sunFlat.mul(0.015))).r).mul(5).add(0.55), 0, 1),
      cloud = mix(pick(palette.cloudShade), pick(palette.cloud), lit),
      cover = smoothstep(0.54, 0.74, density).mul(smoothstep(0.015, 0.18, elevation));
    sky.assign(mix(sky, mix(cloud, glow, sunSide.mul(horizonBand).mul(0.6)), cover.mul(0.92)));

    // Distant hills: farther ridges are taller and lost further in the haze.
    If(elevation.lessThan(0.08), () => {
      const azimuth = atan(d.z, d.x).toVar(),
        far = ridge(azimuth, 1.3, 2).mul(0.03).add(0.045).toVar(),
        middle = ridge(azimuth, 4.1, 4).mul(0.016).add(0.024),
        near = ridge(azimuth, 7.7, 7).mul(0.005).add(0.007).add(copses(azimuth).mul(0.004)),
        haze = mix(horizon, glow, sunSide.mul(sunSide).mul(0.5)).toVar(),
        farHaze = smoothstep(far.sub(0.03), far, elevation).mul(0.4).add(0.35),
        farColor = mix(pick(palette.farHills), haze, farHaze),
        midColor = mix(pick(palette.midHills), haze, 0.18),
        // Just below the horizon lies the meadow beyond the far plane, lost in
        // the scene's fog; further down, the valley floor emerges from the
        // haze toward the island's rim.
        misty = smoothstep(-0.012, 0.004, elevation).oneMinus(),
        below = smoothstep(-0.11, -0.03, elevation).oneMinus(),
        nearColor = mix(mix(mix(hills, haze, 0.42), fog, misty), hills.mul(0.92), below);
      sky.assign(mix(sky, farColor, layer(elevation, far, edge)));
      sky.assign(mix(sky, midColor, layer(elevation, middle, edge)));
      sky.assign(mix(sky, nearColor, layer(elevation, near, edge)));
    });

    // Break up gradient banding once the frame is quantized to 8 bits. The
    // alpha is a height, as for every opaque surface (src/render/pipeline.js),
    // far above anything the water could show beneath it.
    return vec4(sky.add(hash(screenCoordinate.xy).sub(0.5).div(255)), 1e4);
  });

  const material = new NodeMaterial();
  material.side = BackSide;
  material.depthWrite = false;
  material.fog = false;
  // Turned with the view but never moved, and pinned just inside the far plane
  // so every scene surface wins the depth test.
  material.vertexNode = Fn(() => {
    const turned = cameraViewMatrix.mul(vec4(positionGeometry, 0)).xyz,
      clip = cameraProjectionMatrix.mul(vec4(turned, 1)).toVar();
    return vec4(clip.xy, clip.w.mul(0.99999), clip.w);
  })();
  material.fragmentNode = paint();
  return {
    mesh: skyDome(T, material),
    update(nextDusk, nextTime, nextFog) {
      dusk.value = nextDusk;
      time.value = nextTime;
      if (nextFog) fog.value.copy(nextFog);
    },
  };
}
