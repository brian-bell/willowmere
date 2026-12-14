import * as THREE from "three";
import { WebGPURenderer } from "three/webgpu";
import { tslShading } from "../src/render/shading.js";
import { createReeds } from "../src/reeds.js";
import { glslShading } from "../src/scenery-shading.js";
import { createTrees, crownShells } from "../src/trees.js";

// What the village's own materials draw, each by itself on plain ground, by the
// game's renderer or by either backend of the new one. Served by Vite and
// imported in a page by tests/next.spec.js.
const SIZE = 256,
  BLOCKS = 32,
  // A moment when every sway is well away from its rest.
  SECONDS = 3.7;

const only = (...objects) => new THREE.Group().add(...objects);

/** Each specimen, with where it is seen from and the point looked at. */
const specimens = {
  "leaves in the wind": (shading) => {
    const trees = createTrees([[0, 0, 1]], () => 0, shading);
    trees.materials.time.value = SECONDS;
    return { object: trees.group, eye: [0, 3, 6], target: [0, 3.4, 0] };
  },
  "a distant crown": (shading) => {
    const trees = createTrees([[0, 0, 1]], () => 0, shading);
    trees.setDetail(2);
    return { object: only(trees.group, trees.crowns), eye: [0, 3, 8], target: [0, 3, 0] };
  },
  "the shade in a crown": (shading) => {
    const cluster = {
        center: new THREE.Vector3(0, 1.4, 0),
        radius: 1.2,
        color: new THREE.Color("#7c9a4e"),
      },
      shell = crownShells([cluster], 1, shading.shade(), new THREE.IcosahedronGeometry(1, 3), 0.1);
    shell.visible = true;
    return { object: only(shell), eye: [0, 1.8, 4], target: [0, 1.3, 0] };
  },
  "reeds in the wind": (shading) => {
    const reeds = createReeds(
      [-0.5, 0, 0.5].map((x) => ({ x, z: 0, height: 1.6 })),
      () => 0,
      shading,
    );
    reeds.update(SECONDS);
    return { object: reeds.group, eye: [0, 1.2, 3], target: [0, 0.9, 0] };
  },
  "stone at the waterline": (shading) => ({
    object: only(
      new THREE.Mesh(
        new THREE.SphereGeometry(0.4, 32, 24),
        shading.wetStone(new THREE.MeshStandardMaterial({ color: "#b9b2a0", roughness: 0.9 })),
      ).translateY(0.15),
    ),
    eye: [0, 0.5, 1.4],
    target: [0, 0.15, 0],
  }),
  // Nearer and further, the second against nothing but the sky.
  "points near and far": (shading) => ({
    object: only(
      shading.points(
        new THREE.BufferGeometry().setAttribute(
          "position",
          new THREE.BufferAttribute(new Float32Array([-0.6, 0.6, 1, 0.8, 1.4, -4, 0, 0.2, 0]), 3),
        ),
        new THREE.PointsMaterial({ color: "#f8e4b4", size: 0.4, transparent: true, opacity: 0.65 }),
      ),
    ),
    eye: [0, 0.6, 3],
    target: [0, 0.6, 0],
  }),
};

async function createRenderer(drawnBy) {
  if (drawnBy === "game") return new THREE.WebGLRenderer({ antialias: true });
  const renderer = new WebGPURenderer({ antialias: true, forceWebGL: drawnBy === "webgl" });
  await renderer.init();
  return renderer;
}

/** The colours of each specimen's picture, averaged over 8 x 8 pixels. */
export async function drawSpecimens(drawnBy) {
  const renderer = await createRenderer(drawnBy),
    shading = drawnBy === "game" ? glslShading : tslShading,
    pictures = {};
  renderer.setSize(SIZE, SIZE);
  for (const [name, specimen] of Object.entries(specimens)) {
    const { object, eye, target } = specimen(shading),
      scene = new THREE.Scene(),
      camera = new THREE.PerspectiveCamera(45, 1, 0.1, 50),
      sun = new THREE.DirectionalLight("#fff0d6", 2.4),
      ground = new THREE.Mesh(
        new THREE.PlaneGeometry(20, 20).rotateX(-Math.PI / 2),
        new THREE.MeshStandardMaterial({ color: "#86a35c" }),
      );
    scene.background = new THREE.Color("#abc2a1");
    sun.position.set(-4, 8, 6);
    scene.add(object, ground, sun, new THREE.HemisphereLight("#eaf2df", "#607b66", 1.5));
    camera.position.set(...eye);
    camera.lookAt(...target);
    renderer.render(scene, camera);
    const small = new OffscreenCanvas(BLOCKS, BLOCKS).getContext("2d");
    small.imageSmoothingQuality = "high";
    // In the same task as the render, before the canvas is handed on and cleared.
    small.drawImage(renderer.domElement, 0, 0, BLOCKS, BLOCKS);
    pictures[name] = [...small.getImageData(0, 0, BLOCKS, BLOCKS).data].filter((_, i) => i % 4 < 3);
  }
  renderer.dispose();
  return pictures;
}
