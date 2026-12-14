// How the world's living and weathered materials are drawn by the live game's
// renderer: GLSL added to Three's own materials through
// Material.onBeforeCompile. The builders ask for each of these by name, so
// another renderer can draw the same world with a set of its own
// (src/render/shading.js, for /next.html).
//
// Each takes a plain material and returns the one to draw with. `time` is an
// object whose `value` the builder moves on.

import { AdditiveBlending, DoubleSide, Points, ShaderMaterial } from "three";
import { crownMaterial, shadeMaterial } from "./crown-material.js";

// Leaves on raised ground (GROUND_LIFT) carry the ground's height under
// their tree, so shelter still counts from the ground, not from sea level.
// They may also shake (uLeafShake: x, z, start time, strength), as a fruit
// tree does when someone gives it a shove.
const LEAF_WIND_PARS = /* glsl */ `uniform float uTreeTime;
      #ifdef GROUND_LIFT
        attribute float groundLift;
        uniform vec4 uLeafShake;
      #endif
      `;
const LEAF_WIND = /* glsl */ `
      #include <begin_vertex>
      #ifdef USE_INSTANCING
        vec3 anchor = instanceMatrix[3].xyz;
        float phase = anchor.x * 0.83 + anchor.z * 0.67;
        #ifdef GROUND_LIFT
          float shelter = smoothstep(0.5, 3.0, anchor.y - groundLift);
          float shaken = uTreeTime - uLeafShake.z;
          float shake = uLeafShake.w * step(0.0, shaken) * exp(-shaken * 2.6)
            * (1.0 - smoothstep(1.3, 2.3, distance(anchor.xz, uLeafShake.xy)));
        #else
          float shelter = smoothstep(0.5, 3.0, anchor.y);
          const float shake = 0.0;
          float shaken = 0.0;
        #endif
        vec3 breeze = vec3(
          sin(uTreeTime * 1.15 + phase) * 0.028,
          sin(uTreeTime * 1.7 + phase * 1.3) * 0.009,
          cos(uTreeTime * 0.94 + phase) * 0.019
        ) * shelter + vec3(
          sin(shaken * 31.0 + phase * 5.0),
          sin(shaken * 23.0 + phase * 3.0) * 0.5,
          cos(shaken * 27.0 + phase * 4.0)
        ) * shake;
        // Convert the world breeze into each rotated/scaled leaf's local basis.
        transformed += vec3(
          dot(instanceMatrix[0].xyz, breeze) / dot(instanceMatrix[0].xyz, instanceMatrix[0].xyz),
          dot(instanceMatrix[1].xyz, breeze) / dot(instanceMatrix[1].xyz, instanceMatrix[1].xyz),
          dot(instanceMatrix[2].xyz, breeze) / dot(instanceMatrix[2].xyz, instanceMatrix[2].xyz)
        );
        transformed.y += sin(uTreeTime * 2.7 + phase * 4.0) * 0.065
          * position.z * position.z * shelter;
      #endif
    `;

function leafWind(material, time) {
  material.onBeforeCompile = (shader) => {
    shader.uniforms.uTreeTime = time;
    shader.vertexShader =
      LEAF_WIND_PARS + shader.vertexShader.replace("#include <begin_vertex>", LEAF_WIND);
  };
  material.customProgramCacheKey = () => "willowmere-leaf-wind-v1";
  return material;
}

function groundedLeafWind(material, time, shake) {
  leafWind(material, time);
  const { onBeforeCompile } = material;
  material.defines = { GROUND_LIFT: "" };
  material.onBeforeCompile = (shader) => {
    onBeforeCompile(shader);
    shader.uniforms.uLeafShake = { value: shake };
  };
  material.customProgramCacheKey = () => "willowmere-leaf-wind-ground-v1";
  return material;
}

function reedWind(material, time) {
  material.onBeforeCompile = (shader) => {
    shader.uniforms.uReedTime = time;
    shader.vertexShader =
      "uniform float uReedTime;\nattribute vec3 reedWind;\n" +
      shader.vertexShader.replace(
        "#include <begin_vertex>",
        `#include <begin_vertex>
      float sway = sin(uReedTime * 1.15 + reedWind.z) * 0.055
        + sin(uReedTime * 0.47 + reedWind.z * 1.7) * 0.025;
      transformed.x += sway * reedWind.x;
      transformed.z += cos(uReedTime * 0.91 + reedWind.z) * 0.035 * reedWind.x;
      transformed.x += sin(uReedTime * 2.4 + reedWind.z * 3.0)
        * 0.012 * reedWind.y;`,
      );
  };
  material.customProgramCacheKey = () => "willowmere-reed-wind-v1";
  return material;
}

// Saturated stone is darker and smoother just below the lapping waterline.
function wetStone(material) {
  material.onBeforeCompile = (shader) => {
    shader.vertexShader =
      "varying float vStoneHeight;\n" +
      shader.vertexShader.replace(
        "#include <worldpos_vertex>",
        "#include <worldpos_vertex>\nvStoneHeight = (modelMatrix * vec4(transformed, 1.0)).y;",
      );
    shader.fragmentShader =
      "varying float vStoneHeight;\n" +
      shader.fragmentShader
        .replace(
          "#include <color_fragment>",
          "#include <color_fragment>\ndiffuseColor.rgb *= mix(0.62, 1.0, smoothstep(0.08, 0.22, vStoneHeight));",
        )
        .replace(
          "#include <roughnessmap_fragment>",
          "#include <roughnessmap_fragment>\nroughnessFactor = mix(0.34, roughnessFactor, smoothstep(0.08, 0.22, vStoneHeight));",
        );
  };
  material.customProgramCacheKey = () => "river-wet-stone";
  return material;
}

// The water falling over a weir, on a sheet whose uv is metres: across it, and
// down the brook from the crest. `nose`, `foot` and `tail` are how far down it
// leaves the crest, lands, and has lost its foam; the sheet's attribute `across`
// runs from 0 to 1 between its edges.
function cascade(material, time, { nose, foot, tail }) {
  const shared = /* glsl */ `
    uniform float uCascadeTime;
    varying vec2 vCascade;
    varying float vAcross;
    const float NOSE_D = ${nose.toFixed(3)}, FOOT_D = ${foot.toFixed(3)}, TAIL_D = ${tail.toFixed(3)};
    float cascadeHash(vec2 p) { return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }
    float cascadeNoise(vec2 p) {
      vec2 i = floor(p), f = fract(p);
      f = f * f * (3.0 - 2.0 * f);
      return mix(mix(cascadeHash(i), cascadeHash(i + vec2(1.0, 0.0)), f.x),
        mix(cascadeHash(i + vec2(0.0, 1.0)), cascadeHash(i + vec2(1.0)), f.x), f.y);
    }
  `;
  material.onBeforeCompile = (shader) => {
    shader.uniforms.uCascadeTime = time;
    shader.vertexShader = shared + "attribute float across;\n" + shader.vertexShader;
    // The foam heaves a little where the water lands.
    shader.vertexShader = shader.vertexShader.replace(
      "#include <begin_vertex>",
      /* glsl */ `#include <begin_vertex>
      vCascade = uv;
      vAcross = across;
      float churn = smoothstep(FOOT_D - 0.1, FOOT_D + 0.1, uv.y) * (1.0 - smoothstep(FOOT_D, TAIL_D, uv.y));
      transformed.y += churn * 0.012 * sin(uv.x * 9.0 + uCascadeTime * 6.0) * sin(uv.y * 11.0 - uCascadeTime * 4.3);`,
    );
    shader.fragmentShader = shared + "float cascadeWhite;\n" + shader.fragmentShader;
    shader.fragmentShader = shader.fragmentShader.replace(
      "#include <alphamap_fragment>",
      /* glsl */ `#include <alphamap_fragment>
      float dz = vCascade.y, ax = vCascade.x, t = uCascadeTime;
      // Over the crest: a clear, glassy tongue of the pond's water.
      // Down the face: streaks that quicken and whiten as the water falls.
      float fall = smoothstep(NOSE_D - 0.03, FOOT_D, dz);
      float lane = ax * 23.0 + sin(ax * 6.5) * 2.0;
      float streak = cascadeNoise(vec2(lane, dz * 5.0 - t * (1.2 + 6.0 * fall)));
      streak = mix(streak, cascadeNoise(vec2(lane * 2.3, dz * 9.0 - t * 8.0)), 0.4);
      // At the foot and below: churned foam that thins and drifts away.
      float pool = smoothstep(FOOT_D - 0.06, FOOT_D + 0.04, dz);
      float beyond = clamp((dz - FOOT_D) / (TAIL_D - FOOT_D), 0.0, 1.0);
      vec2 drift = vec2(ax * 4.0, (dz - t * 0.42) * 4.5);
      float foam = cascadeNoise(drift) * 0.6 + cascadeNoise(drift * 2.7 + 3.1) * 0.4;
      float cover = smoothstep(0.25 + 0.6 * beyond, 0.45 + 0.6 * beyond, foam) * (1.0 - smoothstep(0.55, 1.0, beyond));
      float white = mix(smoothstep(0.25, 0.95, fall) * (0.45 + 0.55 * streak), mix(1.0, cover, smoothstep(0.0, 0.25, beyond)), pool);
      float alpha = mix(mix(0.28 + 0.12 * streak, 0.62 + 0.3 * streak, fall), 0.92 * mix(1.0, cover, smoothstep(0.0, 0.2, beyond)), pool);
      cascadeWhite = white;
      vec3 glassy = vec3(0.42, 0.55, 0.52);
      diffuseColor.rgb = mix(glassy * (0.85 + 0.3 * streak), vec3(0.94, 0.97, 0.96), white);
      diffuseColor.a *= alpha
        * smoothstep(0.0, 0.06, dz + 0.06)
        * smoothstep(0.0, 0.012, vAcross) * (1.0 - smoothstep(0.985, 1.0, vAcross));`,
    );
    shader.fragmentShader = shader.fragmentShader.replace(
      "#include <roughnessmap_fragment>",
      /* glsl */ `#include <roughnessmap_fragment>
      roughnessFactor = mix(0.06, 0.7, cascadeWhite);`,
    );
  };
  material.customProgramCacheKey = () => "millpond-cascade-2";
  return material;
}

// Sunlight slanting through leaves, on an open tube along its way: brightest
// where the tube faces the eye, and fading at both its ends.
function lightShafts(strength) {
  return new ShaderMaterial({
    transparent: true,
    depthWrite: false,
    side: DoubleSide,
    blending: AdditiveBlending,
    uniforms: { strength },
    vertexShader: /* glsl */ `
      varying vec2 vUv;
      varying vec3 vNormal;
      varying vec3 vView;
      void main() {
        vUv = uv;
        vec4 mv = modelViewMatrix * vec4(position, 1.0);
        vView = -mv.xyz;
        vNormal = normalMatrix * normal;
        gl_Position = projectionMatrix * mv;
      }`,
    fragmentShader: /* glsl */ `
      varying vec2 vUv;
      varying vec3 vNormal;
      varying vec3 vView;
      uniform float strength;
      void main() {
        float facing = abs(dot(normalize(vNormal), normalize(vView)));
        float end = smoothstep(0.0, 0.25, vUv.y) * (1.0 - smoothstep(0.55, 0.95, vUv.y));
        gl_FragColor = vec4(vec3(1.0, 0.86, 0.58) * facing * facing * end * strength, 1.0);
      }`,
  });
}

export const glslShading = {
  leafWind,
  groundedLeafWind,
  reedWind,
  // The live game's meadow stands still.
  grassWind: (material) => material,
  wetStone,
  cascade,
  lightShafts,
  crown: crownMaterial,
  shade: shadeMaterial,
  points: (geometry, material) => new Points(geometry, material),
};
