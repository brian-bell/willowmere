// How the village's living and weathered materials are drawn by the live
// game's renderer: GLSL added to Three's own materials through
// Material.onBeforeCompile. The builders ask for each of these by name, so
// another renderer can draw the same world with a set of its own
// (src/render/shading.js, for /next.html).
//
// Each takes a plain material and returns the one to draw with. `time` is an
// object whose `value` the builder moves on.

import { Points } from "three";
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

export const glslShading = {
  leafWind,
  groundedLeafWind,
  reedWind,
  // The live game's meadow stands still.
  grassWind: (material) => material,
  wetStone,
  crown: crownMaterial,
  shade: shadeMaterial,
  points: (geometry, material) => new Points(geometry, material),
};
