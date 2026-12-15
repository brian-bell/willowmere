// How the lamps' lights reach the ground: one light of the scene's own that
// loops over the lamps. Three's own lights would each be shaded in full at
// every pixel, in their reach or not, which made blue hour's frames from above
// almost half as long again (docs/performance.md). This one first asks how far
// away each lamp stands over the ground and shades only those in reach.

import { AnalyticLightNode, Light, Vector3 } from "three/webgpu";
import {
  If,
  Loop,
  cameraViewMatrix,
  dot,
  getDistanceAttenuation,
  length,
  positionWorld,
  renderGroup,
  uniformArray,
  vec4,
} from "three/tsl";

class LampPoolNode extends AnalyticLightNode {
  static get type() {
    return "LampPoolNode";
  }

  constructor(light) {
    super(light);
    this.places = uniformArray(light.lamps.map(() => new Vector3())).setGroup(renderGroup);
  }

  update(frame) {
    super.update(frame);
    this.light.lamps.forEach((lamp, i) => this.places.array[i].copy(lamp.position));
  }

  setup(builder) {
    const { lightingModel, reflectedLight } = builder.context,
      { lamps, reach } = this.light;
    If(this.colorNode.r.greaterThan(0), () => {
      Loop(lamps.length, ({ i }) => {
        const away = this.places.element(i).sub(positionWorld).toVar();
        If(dot(away.xz, away.xz).lessThan(reach * reach), () => {
          const lightDistance = length(away).toVar();
          lightingModel.direct(
            {
              lightDirection: cameraViewMatrix.mul(vec4(away.div(lightDistance), 0)).xyz.toVar(),
              lightColor: this.colorNode
                .mul(
                  getDistanceAttenuation({
                    lightDistance,
                    cutoffDistance: reach,
                    decayExponent: 2,
                  }),
                )
                .toVar(),
              lightNode: this,
              reflectedLight,
            },
            builder,
          );
        });
      });
    });
  }
}

class LampPool extends Light {
  constructor(lamps) {
    super(lamps[0].color, 0);
    this.lamps = lamps;
    this.reach = lamps[0].distance;
  }
}
LampPool.registerNode(LampPoolNode);

/**
 * Lights the scene with `lamps`, equal PointLights that fall off with the
 * square of the distance and that the renderer itself must not see, with one
 * light for all.
 */
export function createLampLight(T, lamps) {
  const pool = new LampPool(lamps);
  return {
    /** Lights `root` if it is the scene, and so whatever joins that later. */
    light(root) {
      if (root.isScene) root.add(pool);
    },
    /** Takes up the lamps' strength. Their places are read as they are drawn. */
    update() {
      pool.intensity = lamps[0].intensity;
    },
  };
}
