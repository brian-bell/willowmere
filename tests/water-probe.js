import * as THREE from "three";
import { WebGPURenderer } from "three/webgpu";
import { shadow } from "three/tsl";
import { createPipeline } from "../src/render/pipeline.js";
import { createWaterSystem } from "../src/render/water.js";

// Water on a canvas of its own, drawn by either of the renderer's backends
// ("webgpu", "webgl"). Served by Vite and imported in a page by
// tests/water.spec.js, so it runs on a real GPU.

async function createStage(backend, width, height = width) {
  const renderer = new WebGPURenderer({ forceWebGL: backend === "webgl" }),
    scene = new THREE.Scene(),
    sun = new THREE.DirectionalLight("#fff0d6", 2.4);
  await renderer.init();
  renderer.setSize(width, height);
  renderer.shadowMap.enabled = true;
  renderer.shadowMap.type = THREE.PCFShadowMap;
  scene.background = new THREE.Color("#abc2a1");
  sun.position.set(-16, 32, 15);
  sun.shadow.shadowNode = shadow(sun);
  scene.add(sun, new THREE.HemisphereLight("#eaf2df", "#607b66", 1.5));
  let water, pipeline;
  return {
    renderer,
    scene,
    sun,
    createWater: (into = scene, quality = "high") =>
      (water = createWaterSystem(into, { quality, sun })),
    /**
     * One whole frame, a sixtieth of a second after the last. It waits for the
     * page's next one, as the renderer draws a pass once in each.
     */
    async draw(camera) {
      const dt = 1 / 60;
      await new Promise(requestAnimationFrame);
      if (!pipeline) {
        pipeline = createPipeline(renderer, scene, camera);
        pipeline.setBloom(false);
      }
      pipeline.setCamera(camera);
      water.update(dt);
      water.render(renderer, camera, { dt, sun });
      pipeline.render();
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
export async function probeWater(backend) {
  const stage = await createStage(backend, 128),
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

  const target = new THREE.RenderTarget(128, 128);
  renderer.setRenderTarget(target);
  renderer.setViewport(3, 4, 90, 80);
  renderer.setScissor(7, 8, 70, 60);
  renderer.setScissorTest(true);
  renderer.setClearColor("#ab2345", 0.37);
  renderer.toneMapping = THREE.ACESFilmicToneMapping;
  const steps = system.diagnostics().steps;
  system.update(1 / 60);
  system.render(renderer, camera, { dt: 1 / 60 });
  const vector = new THREE.Vector4(),
    restored = {
      stepped: system.diagnostics().steps > steps,
      transforms: scene.matrixWorldAutoUpdate,
      target: renderer.getRenderTarget() === target,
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
export async function probeCaptures(backend) {
  const stage = await createStage(backend, 64),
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
