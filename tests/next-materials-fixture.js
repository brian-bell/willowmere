import * as THREE from "three";
import { EffectComposer } from "three/addons/postprocessing/EffectComposer.js";
import { RenderPass } from "three/addons/postprocessing/RenderPass.js";
import { WebGPURenderer } from "three/webgpu";
import { BloomOutputPass } from "../src/bloom.js";
import { weirCascade } from "../src/regions/millpond-weir.js";
import { MILLPOND } from "../src/regions/millpond-layout.js";
import { tslShading } from "../src/render/shading.js";
import { tslRoomShading } from "../src/render/room-shading.js";
import { createReeds } from "../src/reeds.js";
import { glslRoomShading } from "../src/room-shading.js";
import { glslShading } from "../src/scenery-shading.js";
import { createTrees, crownShells } from "../src/trees.js";

// What the village's, the regions' and the rooms' own materials draw, each by itself on plain
// ground, by the game's renderer or by either backend of the new one. Served by Vite and
// imported in a page by tests/next.spec.js.
const SIZE = 256,
  BLOCKS = 32,
  // A moment when every sway is well away from its rest.
  SECONDS = 3.7;

const only = (...objects) => new THREE.Group().add(...objects),
  uniform = (value) => ({ value }),
  /** A room's film (src/room-shading.js) on an upright sheet, face on. */
  sheet = (material) => ({
    object: only(new THREE.Mesh(new THREE.PlaneGeometry(1.6, 1.6).translate(0, 1, 0), material)),
    eye: [0, 1, 2.4],
    target: [0, 1, 0],
  }),
  /** The same lying on the ground, seen from above. */
  laid = (material) => ({
    object: only(
      new THREE.Mesh(
        new THREE.PlaneGeometry(1.6, 1.6).rotateX(-Math.PI / 2).translate(0, 0.02, 0),
        material,
      ),
    ),
    eye: [0, 2.2, 0.8],
    target: [0, 0, 0],
  });

/**
 * Each specimen, with where it is seen from and the point looked at, made with
 * the village's shading and the rooms'. The rooms' fainter lights are turned up,
 * so that a difference shows.
 */
const specimens = {
  "a room's sky": (shading, rooms) => ({
    object: only(
      new THREE.Mesh(
        new THREE.SphereGeometry(20, 24, 12),
        // The inn's afternoon (src/pub/setting.js).
        rooms.gradientSky(
          { top: uniform(new THREE.Color("#9dbcd0")), bottom: uniform(new THREE.Color("#e9e3c8")) },
          -0.02,
          0.5,
        ),
      ),
    ),
    eye: [0, 1, 4],
    target: [0, 4, 0],
  }),
  "the oven's fire": (shading, rooms) => sheet(rooms.ovenFlame(uniform(SECONDS))),
  "a log's flame": (shading, rooms) => sheet(rooms.hearthFlame(uniform(SECONDS), 2)),
  "light through a window": (shading, rooms) => sheet(rooms.windowRays(uniform(0.6))),
  "the shade under a room": (shading, rooms) => laid(rooms.groundShade()),
  "a soft shadow": (shading, rooms) => laid(rooms.contactShadow()),
  // Turned from the eye, which dims a shaft.
  "a shaft of sunlight": (shading, rooms) => ({
    ...sheet(rooms.sunShafts(uniform(6))),
    eye: [1.4, 1.2, 2],
  }),
  "flour in the air": (shading, rooms) => {
    const at = [],
      seeds = [];
    for (let i = 0; i < 60; i++) {
      at.push(((i * 7) % 12) / 8 - 0.7, ((i * 5) % 11) / 8 + 0.3, ((i * 3) % 7) / 8 - 0.4);
      seeds.push(i * 0.37, 0.6 + (i % 5) * 0.25);
    }
    const geometry = new THREE.BufferGeometry()
      .setAttribute("position", new THREE.BufferAttribute(new Float32Array(at), 3))
      .setAttribute("seed", new THREE.BufferAttribute(new Float32Array(seeds), 2));
    return {
      object: only(
        rooms.flourDust(geometry, {
          time: uniform(SECONDS),
          strength: uniform(8),
          scale: uniform(SIZE * 2),
        }),
      ),
      eye: [0, 1, 2.4],
      target: [0, 1, 0],
    };
  },
  "leaves in the wind": (shading) => {
    const trees = createTrees([[0, 0, 1]], () => 0, shading);
    trees.materials.time.value = SECONDS;
    return { object: trees.group, eye: [0, 3, 6], target: [0, 3.4, 0] };
  },
  // As the old wood and the marsh grow theirs, just after a shove.
  "a shaken tree on raised ground": (shading) => {
    const trees = createTrees([[0, 0, 1]], () => 0, shading),
      { leaf, depth } = trees.materials.grounded(new THREE.Vector4(0.4, 0, SECONDS - 0.3, 1.5));
    for (const mesh of trees.foliage) {
      const lift = new Float32Array(mesh.instanceMatrix.count).fill(1.5);
      mesh.geometry.setAttribute("groundLift", new THREE.InstancedBufferAttribute(lift, 1));
      mesh.material = leaf;
      mesh.customDepthMaterial = depth;
    }
    trees.materials.time.value = SECONDS;
    return { object: trees.group, eye: [0, 3, 6], target: [0, 3.4, 0] };
  },
  "water over the weir": (shading) => {
    const sheet = weirCascade(THREE, shading),
      { brookX, weir } = MILLPOND;
    sheet.userData.time.value = SECONDS;
    const object = only(sheet);
    object.position.set(-brookX, 0, -weir.downstream);
    return { object, eye: [0.6, 1.5, 2.6], target: [0, 0.2, 0.5] };
  },
  "a shaft of light through leaves": (shading) => ({
    object: only(
      new THREE.Mesh(
        new THREE.CylinderGeometry(0.35, 0.5, 3, 14, 1, true).translate(0, 1.5, 0),
        shading.lightShafts(uniform(0.6)),
      ),
    ),
    eye: [0, 1.5, 3.5],
    target: [0, 1.5, 0],
  }),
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

/** A canvas and what draws a scene on it. */
async function createDrawing(drawnBy) {
  if (drawnBy !== "game") {
    const renderer = new WebGPURenderer({ antialias: true, forceWebGL: drawnBy === "webgl" });
    await renderer.init();
    renderer.setSize(SIZE, SIZE);
    return { renderer, draw: (scene, camera) => renderer.render(scene, camera) };
  }
  // The game mixes light in a target of its own and only then turns it into the
  // screen's colours, as the new renderer does by itself.
  const renderer = new THREE.WebGLRenderer(),
    composer = new EffectComposer(
      renderer,
      new THREE.WebGLRenderTarget(SIZE, SIZE, { samples: 4, type: THREE.HalfFloatType }),
    ),
    pass = new RenderPass();
  renderer.setSize(SIZE, SIZE);
  composer.addPass(pass);
  composer.addPass(new BloomOutputPass({ enabled: false }));
  return {
    renderer,
    draw(scene, camera) {
      Object.assign(pass, { scene, camera });
      composer.render();
    },
  };
}

/** The colours of each specimen's picture, averaged over 8 x 8 pixels. */
export async function drawSpecimens(drawnBy) {
  const { renderer, draw } = await createDrawing(drawnBy),
    shadings =
      drawnBy === "game" ? [glslShading, glslRoomShading] : [tslShading, tslRoomShading],
    pictures = {};
  for (const [name, specimen] of Object.entries(specimens)) {
    const { object, eye, target } = specimen(...shadings),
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
    draw(scene, camera);
    const small = new OffscreenCanvas(BLOCKS, BLOCKS).getContext("2d");
    small.imageSmoothingQuality = "high";
    // In the same task as the render, before the canvas is handed on and cleared.
    small.drawImage(renderer.domElement, 0, 0, BLOCKS, BLOCKS);
    pictures[name] = [...small.getImageData(0, 0, BLOCKS, BLOCKS).data].filter((_, i) => i % 4 < 3);
  }
  renderer.dispose();
  return pictures;
}
