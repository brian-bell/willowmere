import * as THREE from "three";
import { WebGPURenderer } from "three/webgpu";
import { shadow } from "three/tsl";
import { EffectComposer } from "three/addons/postprocessing/EffectComposer.js";
import { OutputPass } from "three/addons/postprocessing/OutputPass.js";
import { RenderPass } from "three/addons/postprocessing/RenderPass.js";
import { marshJobs } from "../src/regions/marsh.js";
import { millpondJobs } from "../src/regions/millpond.js";
import { createPipeline } from "../src/render/pipeline.js";
import { tslShading } from "../src/render/shading.js";
import { createWaterSystem as createNodeWater } from "../src/render/water.js";
import { glslShading } from "../src/scenery-shading.js";
import { createWaterSystem as createGlslWater } from "../src/water.js";
import { createWorld } from "../src/world.js";

// Water on a canvas of its own, drawn as the game draws it ("game") or by
// either backend of the new renderer ("webgpu", "webgl"). Served by Vite and
// imported in a page by tests/water.spec.js, so it runs on a real GPU.

async function createStage(drawnBy, width, height = width) {
  const game = drawnBy === "game",
    renderer = game
      ? new THREE.WebGLRenderer()
      : new WebGPURenderer({ forceWebGL: drawnBy === "webgl" }),
    scene = new THREE.Scene(),
    sun = new THREE.DirectionalLight("#fff0d6", 2.4);
  if (!game) await renderer.init();
  renderer.setSize(width, height);
  renderer.shadowMap.enabled = true;
  renderer.shadowMap.type = THREE.PCFShadowMap;
  scene.background = new THREE.Color("#abc2a1");
  sun.position.set(-16, 32, 15);
  if (!game) sun.shadow.shadowNode = shadow(sun);
  scene.add(sun, new THREE.HemisphereLight("#eaf2df", "#607b66", 1.5));
  let water, frame;
  function createFrame(camera) {
    if (!game) {
      const pipeline = createPipeline(renderer, scene, camera);
      pipeline.setBloom(false);
      return {
        render: () => pipeline.render(),
        setCamera: (next) => pipeline.setCamera(next),
      };
    }
    // As src/village-picture.js composes it, without the glow.
    const composer = new EffectComposer(
        renderer,
        new THREE.WebGLRenderTarget(width, height, { type: THREE.HalfFloatType, samples: 4 }),
      ),
      view = new RenderPass(scene, camera);
    composer.addPass(view);
    composer.addPass(new OutputPass());
    return {
      get target() {
        return composer.readBuffer;
      },
      setCamera: (next) => (view.camera = next),
      render: () => composer.render(),
    };
  }
  return {
    renderer,
    scene,
    sun,
    createWater: (into = scene, quality = "high") =>
      (water = (game ? createGlslWater : createNodeWater)(into, { quality, sun })),
    /**
     * One whole frame, a sixtieth of a second after the last. It waits for the
     * page's next one, as the new renderer draws a pass once in each.
     */
    async draw(camera) {
      const dt = 1 / 60;
      await new Promise(requestAnimationFrame);
      frame ??= createFrame(camera);
      frame.setCamera(camera);
      water.update(dt);
      water.render(renderer, camera, { dt, sun, target: frame.target });
      frame.render();
    },
    inspect: async (id) => water.inspect(renderer, id),
    dispose() {
      water.dispose();
      renderer.dispose();
    },
  };
}

function lookFrom(camera, eye, target) {
  camera.position.set(...eye);
  camera.lookAt(...target);
  camera.updateMatrixWorld();
  return camera;
}

/** A basin left still, struck once and left to settle, and what the water does to its renderer. */
export async function probeWater(drawnBy) {
  const stage = await createStage(drawnBy, 128),
    { renderer, scene } = stage,
    camera = lookFrom(new THREE.PerspectiveCamera(45, 1, 0.1, 20), [0, 3, 3], [0, 0, 0]),
    system = stage.createWater(scene, "balanced");
  system.addBody({
    id: "test",
    x: 0,
    y: 0.2,
    z: 0,
    radius: 1,
    hole: 0.12,
    depth: 0.2,
    amplitude: 0,
  });
  await stage.draw(camera);
  const rest = await stage.inspect("test"),
    accepted = system.disturb("test", 0.45, 0, 0.045, 0.08),
    dryRejected = !system.disturb("test", 0, 0, 0.04, 0.1),
    invalidRejected = !system.disturb("test", NaN, 0);
  const advance = async (frames) => {
    for (let i = 0; i < frames; i++) await stage.draw(camera);
    return stage.inspect("test");
  };
  const impact = await advance(1),
    propagated = await advance(24),
    settled = await advance(180);

  const target =
    drawnBy === "game" ? new THREE.WebGLRenderTarget(128, 128) : new THREE.RenderTarget(128, 128);
  renderer.setRenderTarget(target);
  renderer.setViewport(3, 4, 90, 80);
  renderer.setScissor(7, 8, 70, 60);
  renderer.setScissorTest(true);
  renderer.setClearColor("#ab2345", 0.37);
  renderer.toneMapping = THREE.ACESFilmicToneMapping;
  const clipping = [new THREE.Plane(new THREE.Vector3(1, 0, 0), 3)];
  if (drawnBy === "game") renderer.clippingPlanes = clipping;
  const steps = system.diagnostics().steps;
  system.update(1 / 60);
  system.render(renderer, camera, { dt: 1 / 60 });
  const vector = new THREE.Vector4(),
    restored = {
      stepped: system.diagnostics().steps > steps,
      transforms: scene.matrixWorldAutoUpdate,
      target: renderer.getRenderTarget() === target,
      clipping: drawnBy !== "game" || renderer.clippingPlanes === clipping,
      scissorTest: renderer.getScissorTest(),
      toneMapping: renderer.toneMapping === THREE.ACESFilmicToneMapping,
      viewport: renderer.getViewport(vector).toArray().join() === "3,4,90,80",
      scissor: renderer.getScissor(vector).toArray().join() === "7,8,70,60",
      clearAlpha: Math.abs(renderer.getClearAlpha() - 0.37) < 0.0001,
      clearColor: renderer.getClearColor(new THREE.Color()).getHexString() === "ab2345",
    };
  scene.matrixWorldAutoUpdate = false;
  system.render(renderer, camera, { dt: 1 / 60 });
  restored.manualTransforms = scene.matrixWorldAutoUpdate === false;
  target.dispose();
  // Disposing of it again must do no harm.
  system.dispose();
  stage.dispose();
  return { rest, accepted, dryRejected, invalidRejected, impact, propagated, settled, restored };
}

/** How often a frame with two pools in view draws each of three boxes, and copies the picture. */
export async function probeCaptures(drawnBy) {
  const stage = await createStage(drawnBy, 64),
    { renderer, scene } = stage,
    camera = lookFrom(new THREE.PerspectiveCamera(45, 1, 0.1, 20), [0, 3, 3], [0, 0, 0]),
    system = stage.createWater(scene, "performance");
  for (const x of [-0.6, 0.6])
    system.addBody({ id: `pool ${x}`, x, y: 0, z: 0, radius: 0.5, depth: 0.2 });
  const box = () =>
      new THREE.Mesh(new THREE.BoxGeometry(0.3, 0.3, 0.3), new THREE.MeshBasicMaterial()),
    [kept, excluded, hidden] = [box(), box(), box()],
    draws = new Map();
  kept.position.set(-0.5, 0.5, 0);
  excluded.position.set(0.5, 0.5, 0);
  hidden.visible = false;
  for (const mesh of [kept, excluded, hidden]) {
    draws.set(mesh, 0);
    mesh.onBeforeRender = () => draws.set(mesh, draws.get(mesh) + 1);
    scene.add(mesh);
  }
  system.excludeFromCaptures(excluded, hidden);
  let copies = 0;
  const copy = renderer.copyFramebufferToTexture;
  renderer.copyFramebufferToTexture = function (...args) {
    copies++;
    return copy.apply(this, args);
  };
  await stage.draw(camera);
  const result = {
    captures: system.diagnostics().captures,
    kept: draws.get(kept),
    excluded: draws.get(excluded),
    hidden: draws.get(hidden),
    visible: excluded.visible && !hidden.visible,
    copies,
  };
  stage.dispose();
  return result;
}

/** The game's water where a GPU has no half-float targets to simulate in. */
export async function probeFallback() {
  const { getExtension } = WebGL2RenderingContext.prototype;
  WebGL2RenderingContext.prototype.getExtension = function (name) {
    return name === "EXT_color_buffer_float" ? null : getExtension.call(this, name);
  };
  try {
    const stage = await createStage("game", 128),
      camera = lookFrom(new THREE.PerspectiveCamera(45, 1, 0.1, 20), [0, 3, 3], [0, 0, 0]),
      system = stage.createWater();
    system.addBody({ id: "basin", x: 0, y: 0, z: 0, radius: 1, depth: 0.15 });
    for (let i = 0; i < 6; i++) await stage.draw(camera);
    system.setQuality("performance");
    for (let i = 0; i < 12; i++) await stage.draw(camera);
    const diagnostics = system.diagnostics();
    stage.dispose();
    return diagnostics;
  } finally {
    WebGL2RenderingContext.prototype.getExtension = getExtension;
  }
}

const WIDTH = 640,
  HEIGHT = 400,
  // The size of the blocks a picture is averaged over, in pixels.
  BLOCK = 20;

/** A picture's colours, averaged over its blocks. */
function blockColours(canvas) {
  const width = canvas.width / BLOCK,
    height = canvas.height / BLOCK,
    small = new OffscreenCanvas(width, height).getContext("2d");
  small.imageSmoothingQuality = "high";
  small.drawImage(canvas, 0, 0, width, height);
  return [...small.getImageData(0, 0, width, height).data].filter((_, i) => i % 4 < 3);
}

const VIEWS = {
  river: { bodies: ["river"], eye: [13.7, 1.45, 12.7], target: [11.7, 0.12, 7.3] },
  fountain: {
    bodies: ["fountain-lower", "fountain-upper"],
    eye: [0.3, 2.9, 4.1],
    target: [-1, 0.8, 2.5],
  },
  millpond: { bodies: ["millpond"], eye: [12.7, 4, -22.5], target: [12.7, 0, -30] },
  "brook-north": { bodies: ["brook-north"], eye: [16, 4, -19], target: [12, 0, -22.6] },
  // Where the sun glints on it.
  marsh: { bodies: ["marsh"], eye: [15.1, 4.2, 27], target: [13, 0, 29] },
  // As the overview sees them, without perspective.
  "river from above": { bodies: ["river"], eye: [36, 34, 31], target: [12, 0, 6], height: 5 },
  "fountain from above": {
    bodies: ["fountain-lower", "fountain-upper"],
    eye: [23, 34.6, 27.5],
    target: [-1, 0.6, 2.5],
    height: 4,
  },
};

/**
 * Each of the world's six waters in its own bed, two thirds of a second after a
 * splash: the colours of the picture, those of the same view when the water is
 * `dry`, the solver's numbers, and how much of its picture each reflection drew.
 */
export async function drawWaters(drawnBy, pictures = false) {
  const stage = await createStage(drawnBy, WIDTH, HEIGHT),
    { renderer, scene, sun } = stage,
    results = {};
  renderer.toneMapping = THREE.ACESFilmicToneMapping;
  sun.castShadow = true;
  sun.shadow.mapSize.set(2048, 2048);
  Object.assign(sun.shadow.camera, { left: -45, right: 45, top: 45, bottom: -45, near: 1, far: 110 });
  sun.shadow.bias = -0.00015;
  sun.shadow.normalBias = 0.035;
  const world = createWorld(THREE, scene, {
    createWater: (into) => stage.createWater(into),
    shading: drawnBy === "game" ? glslShading : tslShading,
  });
  // Only the regions' pools and the ground they lie in: the rest, the marsh's
  // willows first, has no shading on the new renderer yet.
  const bare = { ...world, trees: { materials: { grounded() {} } } };
  for (const { key, step } of [...millpondJobs(THREE, bare), ...marshJobs(THREE, bare).jobs]) {
    if (!/^(millpond|marsh) (ground|water)$/.test(key)) continue;
    const built = [step(Infinity)].flat();
    if (key.endsWith("ground")) scene.add(...built);
  }
  // The new renderer shades the back of a blade or leaf a little lighter
  // (docs/performance.md), which tests/next.spec.js allows for.
  scene.traverse((object) => {
    if (object.material?.side === THREE.DoubleSide) object.visible = false;
  });
  for (const [name, { bodies, eye, target, height }] of Object.entries(VIEWS)) {
    const camera = height
      ? new THREE.OrthographicCamera(
          (-height * WIDTH) / HEIGHT / 2,
          (height * WIDTH) / HEIGHT / 2,
          height / 2,
          -height / 2,
          0.1,
          160,
        )
      : new THREE.PerspectiveCamera(45, WIDTH / HEIGHT, 0.1, 150);
    lookFrom(camera, eye, target);
    for (const id of bodies) {
      const { x, z } = world.water.group.children.find(
        ({ userData }) => userData.waterBody === id,
      ).position;
      // Off centre, clear of the fountain's columns.
      world.water.disturb(id, x + 0.35, z, 0.04, 0.15);
    }
    for (let i = 0; i < 40; i++) await stage.draw(camera);
    // In the same task as the render, before the canvas is handed on and cleared.
    const picture = pictures && renderer.domElement.toDataURL(),
      colours = blockColours(renderer.domElement),
      fields = {},
      reflected = {};
    for (const { id, reflectionDrawn, reflectionSize } of world.water.diagnostics().bodies)
      if (bodies.includes(id)) reflected[id] = { drawn: reflectionDrawn, size: reflectionSize };
    for (const id of bodies) fields[id] = await stage.inspect(id);
    world.water.group.visible = false;
    await stage.draw(camera);
    world.water.group.visible = true;
    results[name] = { colours, dry: blockColours(renderer.domElement), fields, reflected, picture };
  }
  stage.dispose();
  return results;
}
