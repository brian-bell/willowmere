// How the rooms' own effects are drawn by the live game's renderer: their fires,
// skies, shafts of light, soft shadows and dust, as GLSL. Every room's builder
// asks for each of these by name, so another renderer can draw the same room
// with a set of its own (src/render/room-shading.js, for /next.html).
//
// A uniform is an object whose `value` the room moves on.

import { AdditiveBlending, BackSide, Color, DoubleSide, Points, ShaderMaterial } from "three";

const FACE = /* glsl */ `
  varying vec2 vUv;
  void main() {
    vUv = uv;
    gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
  }`;
const NOISE = /* glsl */ `
  float hash(vec2 p) { return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }
  float noise(vec2 p) {
    vec2 i = floor(p), f = fract(p);
    f = f * f * (3.0 - 2.0 * f);
    return mix(mix(hash(i), hash(i + vec2(1, 0)), f.x),
               mix(hash(i + vec2(0, 1)), hash(i + vec2(1, 1)), f.x), f.y);
  }`;

/**
 * The inside of a sky dome: `bottom` at its horizon, turning to `top` between
 * the heights `from` and `to` of a unit sphere.
 */
function gradientSky({ top, bottom }, from, to) {
  return new ShaderMaterial({
    side: BackSide,
    depthWrite: false,
    uniforms: { top, bottom, from: { value: from }, to: { value: to } },
    vertexShader: /* glsl */ `
      varying float h;
      void main() {
        h = normalize(position).y;
        gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
      }`,
    fragmentShader: /* glsl */ `
      uniform vec3 top;
      uniform vec3 bottom;
      uniform float from;
      uniform float to;
      varying float h;
      void main() {
        gl_FragColor = vec4(mix(bottom, top, smoothstep(from, to, h)), 1.0);
      }`,
  });
}

/** The fire across the mouth of the bakery's oven, on one upright sheet. */
function ovenFlame(time) {
  return new ShaderMaterial({
    transparent: true,
    depthWrite: false,
    side: DoubleSide,
    blending: AdditiveBlending,
    uniforms: { time },
    vertexShader: FACE,
    fragmentShader: /* glsl */ `
      varying vec2 vUv;
      uniform float time;
      ${NOISE}
      void main() {
        vec2 p = vUv;
        float n = noise(vec2(p.x * 7.0, p.y * 4.0 - time * 1.8)) * 0.65 + noise(vec2(p.x * 16.0, p.y * 7.0 - time * 3.0)) * 0.35;
        float envelope = pow(max(0.0, 1.0 - abs(p.x - 0.5) * 1.95), 0.5);
        float heat = envelope * (1.0 - p.y) - n * 0.55;
        float alpha = smoothstep(0.04, 0.22, heat) * smoothstep(0.0, 0.1, p.y);
        vec3 color = mix(vec3(1.0, 0.16, 0.015), vec3(2.4, 1.6, 0.5), smoothstep(0.22, 0.6, heat));
        gl_FragColor = vec4(color, alpha * 0.92);
      }`,
  });
}

/** One of the crossed sheets of a log's flame: a noise-torn teardrop that rises. */
function hearthFlame(time, seed) {
  return new ShaderMaterial({
    transparent: true,
    depthWrite: false,
    side: DoubleSide,
    blending: AdditiveBlending,
    uniforms: { time, seed: { value: seed } },
    vertexShader: FACE,
    fragmentShader: /* glsl */ `
      uniform float time;
      uniform float seed;
      varying vec2 vUv;
      ${NOISE}
      float fbm(vec2 p) {
        return 0.55 * noise(p) + 0.3 * noise(p * 2.1) + 0.15 * noise(p * 4.3);
      }
      void main() {
        vec2 uv = vUv;
        float t = time * 1.5 + seed * 7.0;
        float torn = fbm(vec2(uv.x * 4.0 + seed * 3.0, uv.y * 2.8 - t * 1.6));
        float sway = (fbm(vec2(uv.y * 1.6 - t * 0.7, seed)) - 0.5) * uv.y * 0.55;
        float x = abs(uv.x - 0.5 + sway) * 2.0;
        float width = (1.0 - pow(uv.y, 1.35)) * (0.72 + torn * 0.5);
        float body = smoothstep(width, width - 0.34, x);
        float fade = smoothstep(0.0, 0.05, uv.y);
        float cut = smoothstep(0.1, 0.5, torn + (1.0 - uv.y) * 0.62);
        float a = body * fade * cut;
        vec3 outer = vec3(0.85, 0.22, 0.03);
        vec3 inner = vec3(1.7, 0.95, 0.28);
        vec3 c = mix(outer, inner, smoothstep(0.34, 0.95, body * (1.0 - uv.y * 0.65)));
        gl_FragColor = vec4(c * a, a);
      }`,
  });
}

/** The shade a whole room casts on the ground it stands over, fading all round. */
function groundShade() {
  return new ShaderMaterial({
    transparent: true,
    depthWrite: false,
    vertexShader: FACE,
    fragmentShader: /* glsl */ `
      varying vec2 vUv;
      void main() {
        vec2 p = (vUv - 0.5) * 2.0;
        float r = dot(p, p);
        // Half a level of noise hides the bands so dark a fade would show.
        float dither = fract(sin(dot(gl_FragCoord.xy, vec2(12.9898, 78.233))) * 43758.5453) / 255.0;
        float a = exp(-r * 3.5) * 0.5 * (1.0 - smoothstep(0.65, 1.0, r));
        gl_FragColor = vec4(0.025, 0.06, 0.045, max(0.0, a - dither));
      }`,
  });
}

/** A soft round shadow under something that moves, in place of a moving caster. */
function contactShadow() {
  return new ShaderMaterial({
    transparent: true,
    depthWrite: false,
    vertexShader: FACE,
    fragmentShader: /* glsl */ `
      varying vec2 vUv;
      void main() {
        float r = length(vUv - 0.5) * 2.0;
        gl_FragColor = vec4(0.08, 0.06, 0.04, 0.42 * (1.0 - smoothstep(0.2, 1.0, r)));
      }`,
  });
}

/** Light slanting in through a window, on flat sheets that run down along `uv.y`. */
function windowRays(strength) {
  return new ShaderMaterial({
    transparent: true,
    depthWrite: false,
    side: DoubleSide,
    blending: AdditiveBlending,
    uniforms: { strength },
    vertexShader: FACE,
    fragmentShader: /* glsl */ `
      varying vec2 vUv;
      uniform float strength;
      void main() {
        float edge = pow(max(0.0, 1.0 - abs(vUv.x - 0.5) * 2.0), 2.0);
        float end = smoothstep(0.0, 0.12, vUv.y) * (1.0 - smoothstep(0.6, 1.0, vUv.y));
        gl_FragColor = vec4(1.0, 0.79, 0.43, edge * end * strength);
      }`,
  });
}

/**
 * The same light through a tall tower, where the eye stands among the shafts: a
 * sheet fades as it turns edge on and as the eye comes up to it.
 */
function sunShafts(strength) {
  return new ShaderMaterial({
    transparent: true,
    blending: AdditiveBlending,
    depthWrite: false,
    side: DoubleSide,
    uniforms: { strength, tint: { value: new Color("#ffdca8") } },
    vertexShader: /* glsl */ `
      varying vec2 vFace;
      varying vec3 vNormal2;
      varying vec3 vView;
      void main() {
        vFace = uv;
        vec4 mv = modelViewMatrix * vec4(position, 1.0);
        vNormal2 = normalMatrix * normal;
        vView = -mv.xyz;
        gl_Position = projectionMatrix * mv;
      }`,
    fragmentShader: /* glsl */ `
      uniform float strength;
      uniform vec3 tint;
      varying vec2 vFace;
      varying vec3 vNormal2;
      varying vec3 vView;
      void main() {
        float across = sin(clamp(vFace.x, 0.0, 1.0) * 3.14159);
        float left = clamp(1.0 - vFace.y, 0.0, 1.0);
        float along = left * sqrt(left) * smoothstep(0.0, 0.05, vFace.y);
        float onFace = abs(dot(vNormal2, vView)) / max(length(vNormal2) * length(vView), 1e-4);
        float nearEye = smoothstep(0.2, 1.6, length(vView));
        float a = across * across * along * onFace * onFace * nearEye;
        gl_FragColor = vec4(tint * a * strength * 0.1, 1.0);
      }`,
  });
}

/**
 * Flour hanging in the air at `geometry`'s points, each wandering and glinting by
 * its own `seed` (a phase and a pace). `scale` is the view's height in pixels.
 */
function flourDust(geometry, { time, strength, scale }) {
  const material = new ShaderMaterial({
    transparent: true,
    depthWrite: false,
    blending: AdditiveBlending,
    uniforms: { time, strength, scale, tint: { value: new Color("#ffe6bd") } },
    vertexShader: /* glsl */ `
      attribute vec2 seed;
      uniform float time;
      uniform float scale;
      varying float fade;
      void main() {
        vec3 p = position;
        p.x += sin(time * 0.11 * seed.y + seed.x) * 0.42;
        p.y += sin(time * 0.07 * seed.y + seed.x * 1.7) * 0.5;
        p.z += cos(time * 0.09 * seed.y + seed.x * 2.3) * 0.42;
        vec4 mv = modelViewMatrix * vec4(p, 1.0);
        gl_Position = projectionMatrix * mv;
        float d = max(0.3, -mv.z);
        gl_PointSize = clamp(0.011 * seed.y * scale / d, 1.0, 6.0);
        fade = smoothstep(0.3, 1.2, d) * (0.45 + 0.55 * sin(time * 0.4 * seed.y + seed.x * 5.0) * sin(time * 0.4 * seed.y + seed.x * 5.0));
      }`,
    fragmentShader: /* glsl */ `
      uniform vec3 tint;
      uniform float strength;
      varying float fade;
      void main() {
        float d = length(gl_PointCoord - 0.5) * 2.0;
        float a = smoothstep(1.0, 0.1, d);
        gl_FragColor = vec4(tint * a * fade * strength * 0.24, 1.0);
      }`,
  });
  return new Points(geometry, material);
}

export const glslRoomShading = {
  gradientSky,
  ovenFlame,
  hearthFlame,
  groundShade,
  contactShadow,
  windowRays,
  sunShafts,
  flourDust,
  points: (geometry, material) => new Points(geometry, material),
};
