import * as THREE from "three";
import { WebGPURenderer } from "three/webgpu";
import { createReeds } from "../src/reeds.js";
import { createFrameShadow } from "../src/render/shadows.js";
import { createTrees } from "../src/trees.js";

// Casters over a lit floor, seen from above on either of the renderer's
// backends ("webgpu", "webgl"), with the sun's map drawn as the village draws
// it (src/render/shadows.js). Served by Vite and imported in a page by
// tests/shadow-maps.spec.js.
const SIZE = 64;

async function stage(backend, mapSize) {
  const renderer = new WebGPURenderer({ forceWebGL: backend === "webgl" });
  await renderer.init();
  renderer.setSize(SIZE, SIZE);
  renderer.shadowMap.enabled = true;
  renderer.shadowMap.type = THREE.PCFShadowMap;
  const scene = new THREE.Scene(),
    camera = new THREE.OrthographicCamera(-4, 4, 4, -4, 0.1, 40);
  camera.position.set(0, 20, 0);
  camera.lookAt(0, 0, 0);
  const light = new THREE.DirectionalLight("#fff", 3);
  light.position.set(0, 10, 0);
  light.castShadow = true;
  light.shadow.mapSize.setScalar(mapSize);
  Object.assign(light.shadow.camera, { near: 1, far: 20, left: -5, right: 5, top: 5, bottom: -5 });
  scene.add(light, light.target);
  const floor = new THREE.Mesh(
    new THREE.PlaneGeometry(10, 10).rotateX(-Math.PI / 2),
    new THREE.MeshStandardMaterial({ color: "#888" }),
  );
  floor.receiveShadow = true;
  scene.add(floor);
  // What casts but is not to be seen from above stands on layer 1, which only
  // the light's camera looks at.
  light.shadow.camera.layers.enable(1);
  const sun = createFrameShadow(light, scene),
    shape = { before() {}, after() {} };
  scene.addEventListener("childadded", ({ child }) => sun.prepare(child));
  const row = () => {
    const small = new OffscreenCanvas(SIZE, SIZE).getContext("2d");
    small.drawImage(renderer.domElement, 0, 0);
    const pixels = small.getImageData(0, SIZE / 2, SIZE, 1).data;
    return [...pixels].filter((_, i) => i % 4 === 0);
  };
  return {
    renderer,
    scene,
    /**
     * Draws frames until the map has been drawn with its casters, then a few
     * more, and answers with the red of a row across the middle of the last,
     * from left to right. The sun's map leaves a caster out until its
     * pipelines are ready (src/render/shadows.js).
     */
    async draw() {
      let drawn = 0;
      for (let frame = 0; frame < 600 && drawn < 4; frame++) {
        await new Promise(requestAnimationFrame);
        sun.draw(renderer, () => true, { moving: true, camera, shape });
        renderer.render(scene, camera);
        // In the same task as the render, before the canvas is handed on and cleared.
        const now = row();
        if (drawn || Math.max(...now) > Math.min(...now) + 30) drawn++;
        if (drawn === 4) return now;
      }
      return row();
    },
  };
}

/** A box a quarter as wide as the view, held above the floor, and the shadow it casts. */
export async function renderShadow(backend) {
  const { renderer, scene, draw } = await stage(backend, 32),
    box = new THREE.Mesh(new THREE.BoxGeometry(2, 0.2, 2), new THREE.MeshBasicMaterial());
  box.position.y = 2;
  box.castShadow = true;
  box.layers.set(1);
  scene.add(box);
  const row = await draw();
  renderer.dispose();
  return row;
}

/**
 * The shadow of what the wind moves, by its own shaders, at one moment of the
 * wind, at another, and at the first again.
 */
export async function renderWindShadow(backend, kind) {
  const { renderer, scene, draw } = await stage(backend, 256),
    rows = [];
  let blow, group;
  if (kind === "tree") {
    const trees = createTrees([[0, 0, 1]]);
    // Only the leaves cast: the trunk and branches stand still.
    group = trees.group;
    group.traverse((object) => (object.castShadow &&= trees.foliage.includes(object)));
    blow = (seconds) => (trees.materials.time.value = seconds);
  } else {
    const reeds = createReeds([-1, 0, 1].map((x) => ({ x, z: 0, height: 2 })), () => 0);
    group = reeds.group;
    blow = (seconds) => reeds.update(seconds);
  }
  group.traverse((object) => object.layers.set(1));
  scene.add(group);
  for (const seconds of [3.7, 5.2, 3.7]) {
    blow(seconds);
    rows.push(await draw());
  }
  renderer.dispose();
  return rows;
}
