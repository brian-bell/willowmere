// How the rooms' own effects are drawn: their fires, skies, shafts of light,
// soft shadows and dust, as TSL node materials. Every room's builder asks for
// each of these by name.
//
// A uniform is an object whose `value` the room moves on.

import { BackSide } from "three/webgpu";
import {
  Fn,
  abs,
  attribute,
  cameraProjectionMatrix,
  clamp,
  color,
  cos,
  dot,
  exp,
  float,
  fract,
  length,
  max,
  mix,
  modelViewMatrix,
  normalViewGeometry,
  normalize,
  positionGeometry,
  positionView,
  positionViewDirection,
  pow,
  screenCoordinate,
  sin,
  smoothstep,
  sqrt,
  uniform,
  uv,
  varying,
  vec2,
  vec3,
  vec4,
  viewportSize,
} from "three/tsl";
import { GLOW, GLOWING_SHEET, clock, film, noise, squares, tslShading } from "./shading.js";

const fbm = /*@__PURE__*/ Fn(([p]) =>
  noise(p).mul(0.55).add(noise(p.mul(2.1)).mul(0.3)).add(noise(p.mul(4.3)).mul(0.15)),
);

/**
 * The inside of a sky dome: `bottom` at its horizon, turning to `top` between
 * the heights `from` and `to` of a unit sphere.
 */
function gradientSky({ top, bottom }, from, to) {
  const height = varying(normalize(positionGeometry).y);
  return film(
    vec4(mix(uniform(bottom.value), uniform(top.value), smoothstep(from, to, height)), 1),
    { transparent: false, side: BackSide },
  );
}

/** The fire across the mouth of the bakery's oven, on one upright sheet. */
function ovenFlame(time) {
  const paint = Fn(() => {
    const now = clock(time),
      p = uv(),
      n = noise(vec2(p.x.mul(7), p.y.mul(4).sub(now.mul(1.8))))
        .mul(0.65)
        .add(noise(vec2(p.x.mul(16), p.y.mul(7).sub(now.mul(3)))).mul(0.35)),
      envelope = sqrt(max(abs(p.x.sub(0.5)).mul(1.95).oneMinus(), 0)),
      heat = envelope.mul(p.y.oneMinus()).sub(n.mul(0.55)).toVar(),
      alpha = smoothstep(0.04, 0.22, heat).mul(smoothstep(0, 0.1, p.y));
    return vec4(
      mix(vec3(1, 0.16, 0.015), vec3(2.4, 1.6, 0.5), smoothstep(0.22, 0.6, heat)),
      alpha.mul(0.92),
    );
  });
  return film(paint(), GLOWING_SHEET);
}

/** One of the crossed sheets of a log's flame: a noise-torn teardrop that rises. */
function hearthFlame(time, seed) {
  const paint = Fn(() => {
    const p = uv(),
      t = clock(time).mul(1.5).add(seed * 7).toVar(),
      torn = fbm(vec2(p.x.mul(4).add(seed * 3), p.y.mul(2.8).sub(t.mul(1.6)))).toVar(),
      sway = fbm(vec2(p.y.mul(1.6).sub(t.mul(0.7)), seed)).sub(0.5).mul(p.y).mul(0.55),
      x = abs(p.x.sub(0.5).add(sway)).mul(2),
      width = pow(p.y, 1.35).oneMinus().mul(torn.mul(0.5).add(0.72)).toVar(),
      body = smoothstep(width.sub(0.34), width, x).oneMinus().toVar(),
      cut = smoothstep(0.1, 0.5, torn.add(p.y.oneMinus().mul(0.62))),
      a = body.mul(smoothstep(0, 0.05, p.y)).mul(cut).toVar(),
      c = mix(
        vec3(0.85, 0.22, 0.03),
        vec3(1.7, 0.95, 0.28),
        smoothstep(0.34, 0.95, body.mul(p.y.mul(0.65).oneMinus())),
      );
    return vec4(c.mul(a), a);
  });
  return film(paint(), GLOWING_SHEET);
}

/** The shade a whole room casts on the ground it stands over, fading all round. */
function groundShade() {
  const paint = Fn(() => {
    const p = uv().sub(0.5).mul(2),
      r = dot(p, p).toVar(),
      dither = fract(sin(dot(screenCoordinate.xy, vec2(12.9898, 78.233))).mul(43758.5453)).div(255),
      a = exp(r.mul(-3.5)).mul(0.5).mul(smoothstep(0.65, 1, r).oneMinus());
    return vec4(0.025, 0.06, 0.045, max(a.sub(dither), 0));
  });
  return film(paint());
}

/** A soft round shadow under something that moves, in place of a moving caster. */
function contactShadow() {
  const r = length(uv().sub(0.5)).mul(2);
  return film(vec4(0.08, 0.06, 0.04, smoothstep(0.2, 1, r).oneMinus().mul(0.42)));
}

/** Light slanting in through a window, on flat sheets that run down along `uv.y`. */
function windowRays(strength) {
  const across = max(abs(uv().x.sub(0.5)).mul(2).oneMinus(), 0),
    end = smoothstep(0, 0.12, uv().y).mul(smoothstep(0.6, 1, uv().y).oneMinus());
  return film(vec4(1, 0.79, 0.43, across.mul(across).mul(end).mul(clock(strength))), GLOWING_SHEET);
}

/**
 * The same light through a tall tower, where the eye stands among the shafts: a
 * sheet fades as it turns edge on and as the eye comes up to it.
 */
function sunShafts(strength) {
  const paint = Fn(() => {
    const face = uv(),
      across = sin(clamp(face.x, 0, 1).mul(Math.PI)),
      left = clamp(face.y.oneMinus(), 0, 1).toVar(),
      along = left.mul(sqrt(left)).mul(smoothstep(0, 0.05, face.y)),
      onFace = abs(dot(normalViewGeometry, positionViewDirection)),
      nearEye = smoothstep(0.2, 1.6, length(positionView)),
      a = across.mul(across).mul(along).mul(onFace).mul(onFace).mul(nearEye);
    return vec4(color("#ffdca8").mul(a).mul(clock(strength)).mul(0.1), 1);
  });
  return film(paint(), GLOWING_SHEET);
}

/**
 * Flour hanging in the air at `geometry`'s points, each wandering and glinting by
 * its own `seed` (a phase and a pace). `scale` is the view's height in pixels.
 */
function flourDust(geometry, { time, strength, scale }) {
  const seed = attribute("seed", "vec2"),
    phase = seed.x,
    pace = seed.y,
    now = clock(time).mul(pace).toVar(),
    wander = vec3(
      sin(now.mul(0.11).add(phase)).mul(0.42),
      sin(now.mul(0.07).add(phase.mul(1.7))).mul(0.5),
      cos(now.mul(0.09).add(phase.mul(2.3))).mul(0.42),
    ),
    seen = modelViewMatrix.mul(vec4(attribute("place", "vec3").add(wander), 1)).toVar(),
    away = max(seen.z.negate(), 0.3).toVar(),
    glint = sin(now.mul(0.4).add(phase.mul(5))),
    fade = varying(smoothstep(0.3, 1.2, away).mul(glint.mul(glint).mul(0.55).add(0.45))),
    speck = smoothstep(0.1, 1, length(uv().sub(0.5)).mul(2)).oneMinus();
  const dust = film(
    vec4(color("#ffe6bd").mul(speck).mul(fade).mul(clock(strength)).mul(0.24), 1),
    GLOW,
  );
  // A square of so many of the drawing's own pixels, faced to the screen.
  dust.vertexNode = Fn(() => {
    const at = cameraProjectionMatrix.mul(seen).toVar(),
      size = clamp(pace.mul(0.011).mul(clock(scale)).div(away), 1, 6);
    return vec4(at.xy.add(positionGeometry.xy.mul(size).mul(2).div(viewportSize).mul(at.w)), at.zw);
  })();
  return squares(geometry, dust);
}

export const tslRoomShading = {
  gradientSky,
  ovenFlame,
  hearthFlame,
  groundShade,
  contactShadow,
  windowRays,
  sunShafts,
  flourDust,
  points: tslShading.points,
};
