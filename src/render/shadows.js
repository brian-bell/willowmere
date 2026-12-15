// How the sun's shadow map is drawn by WebGPURenderer, for createSunShadow
// (src/game/shadows.js). The light's own shadow node draws it as part of the
// frame, with each material's own moving vertices and mask; this decides in
// which frames it needs drawing, and what casts in it.

import { ShadowNode } from "three/webgpu";
import { createCasters } from "../game/casters.js";
import { makePipelinesAside, showWhole } from "./whole.js";

class FrameShadowNode extends ShadowNode {
  constructor(light, around) {
    super(light);
    this.around = around;
  }

  renderShadow(frame) {
    this.around(() => super.renderShadow(frame), frame.renderer);
  }
}

/**
 * Shows all of `root`, and has what casts only close to the view cast, which its
 * owner marks with `userData.castsShadow`. Returns what puts it back.
 */
function castWhole(root) {
  const restore = showWhole(root),
    quiet = [];
  root.traverse((object) => {
    if (object.userData.castsShadow && !object.castShadow) quiet.push(object);
  });
  for (const object of quiet) object.castShadow = true;
  return () => {
    restore();
    for (const object of quiet) object.castShadow = false;
  };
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
    newcomers = [],
    // What is to join the scene once it can cast: [{ objects, done }].
    joining = [];
  shadow.autoUpdate = false;
  shadow.shadowNode = new FrameShadowNode(sun, (drawMap, renderer) => {
    readyNewcomers(drawMap, renderer);
    casters.hold(reachesView);
    shaping.before();
    const { render } = renderer.info,
      start = render.drawCalls;
    drawMap();
    pass.draws = render.drawCalls - start;
    shaping.after();
    casters.release();
    pass.maps++;
  });
  // What has joined since the last map, and what is to join, is first drawn
  // into this one by itself and whole, so that no frame stops to compile what is
  // the first to cast in it: three compiles the scene's own shaders ahead, but
  // not its shadows'. Their pipelines are made aside (makePipelinesAside), and
  // the map is drawn again once they are, for what sat this one out.
  function readyNewcomers(drawMap, renderer) {
    const here = newcomers.splice(0).filter(({ parent }) => parent === scene),
      coming = joining.splice(0),
      all = [...here, ...coming.flatMap(({ objects }) => objects)];
    if (!all.length) return;
    const { children } = scene,
      restore = all.map(castWhole),
      aside = makePipelinesAside(renderer);
    scene.children = all;
    drawMap();
    scene.children = children;
    aside.stop();
    for (const each of restore) each();
    const ready = aside.ready();
    for (const { done } of coming) ready.then(done);
    if (!aside.whole()) ready.then(() => (shadow.needsUpdate = true));
  }
  const pass = {
    /** Whether the map follows what moves; otherwise it keeps what it last showed. */
    live: true,
    /** How many have been drawn. */
    maps: 0,
    /** How many draws the last one took, newcomers drawn whole before it aside. */
    draws: 0,
    /** Takes what joins the scene, whole; one left out always casts. */
    prepare(root) {
      root.traverse((object) => object.geometry && casters.add(object));
      newcomers.push(...(root === scene ? scene.children : [root]));
    },
    /**
     * Resolves once `objects`, which are to join the scene, can first cast in
     * the map without stopping a frame: with the next map, which this asks for.
     */
    compile(objects) {
      shadow.needsUpdate = true;
      return new Promise((done) => joining.push({ objects, done }));
    },
    resize: () => rebindShadows(scene),
    /**
     * Has the map drawn with the next frame if something in it may have changed:
     * always while the wind is `moving` what casts, and otherwise once a caster
     * has come, gone or moved, or `camera` has. Only casters whose world
     * bounding sphere `reaches` accepts are drawn, between `shape.before()` and
     * `shape.after()`.
     */
    draw(renderer, reaches, { moving, camera, shape }) {
      reachesView = reaches;
      shaping = shape;
      if (!this.live) return;
      const now = [...camera.matrixWorld.elements, ...camera.projectionMatrix.elements].join();
      if (moving || now !== shown || casters.changed()) shadow.needsUpdate = true;
      shown = now;
    },
  };
  return pass;
}
