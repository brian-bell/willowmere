// How the sun's shadow map is drawn by WebGPURenderer, for createSunShadow
// (src/game/shadows.js). The light's own shadow node draws it as part of the
// frame, with each material's own moving vertices and mask; this decides in
// which frames it needs drawing, and what casts in it.

import { ShadowNode } from "three/webgpu";
import { createCasters } from "../game/casters.js";
import { showWhole } from "./whole.js";

class FrameShadowNode extends ShadowNode {
  constructor(light, around) {
    super(light);
    this.around = around;
  }

  renderShadow(frame) {
    this.around.before();
    super.renderShadow(frame);
    this.around.after();
  }
}

let rebinds = 0;
/**
 * Has everything lit in `scene` take up a shadow map of a new size, which its
 * light's node makes by itself. Three 0.187 binds it again only for what it last
 * drew with a map of another size, so what saw one size, sat out a second and
 * comes back to the first would draw with a map that is gone. A changed material
 * binds again whenever it next draws; nothing here has an environment map of its
 * own, which is all that reads this property.
 */
export function rebindShadows(scene) {
  rebinds++;
  scene.traverse(({ material }) => {
    if (material) for (const each of [].concat(material)) each.envMapIntensity = 1 + rebinds;
  });
}

export function createFrameShadow(sun, scene) {
  const { shadow } = sun,
    casters = createCasters(scene);
  let shown = "",
    reachesView,
    shaping,
    // The first map takes in every caster, so that no later one stops a frame
    // to compile what it is the first to draw. The next frame draws its own.
    first = true,
    restore;
  shadow.autoUpdate = false;
  shadow.shadowNode = new FrameShadowNode(sun, {
    before() {
      if (first) {
        restore = showWhole(scene);
        return;
      }
      casters.hold(reachesView);
      shaping.before();
    },
    after() {
      if (first) {
        restore();
        first = false;
        shown = "";
        return;
      }
      shaping.after();
      casters.release();
    },
  });
  return {
    /** Whether the map follows what moves; otherwise it keeps what it last showed. */
    live: true,
    /** Takes what joins the scene, whole; one left out always casts. */
    prepare(root) {
      root.traverse((object) => object.geometry && casters.add(object));
    },
    resize: () => rebindShadows(scene),
    /**
     * Has the map drawn with the next frame if something in it may have changed:
     * `moving` says whether anything moves by itself, and otherwise only a view
     * from elsewhere changes it. Which leaves and small things cast follows from
     * `camera`'s view too. Only casters whose world bounding sphere `reaches`
     * accepts are drawn, between `shape.before()` and `shape.after()`.
     */
    draw(renderer, reaches, { moving, camera, shape }) {
      reachesView = reaches;
      shaping = shape;
      if (!this.live) return;
      const now = [...camera.matrixWorld.elements, ...camera.projectionMatrix.elements].join();
      if (moving || now !== shown) shadow.needsUpdate = true;
      shown = now;
    },
  };
}
