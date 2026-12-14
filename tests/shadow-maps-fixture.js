import * as THREE from "three";
import { createDeer } from "../src/deer.js";
import { createShadowPass } from "../src/game/shadow-pass.js";
import { createReeds } from "../src/reeds.js";
import { createKids } from "../src/regions/school-kids.js";
import { createTrees } from "../src/trees.js";

// Casters over a lit floor, their shadow map drawn by the game's shadow pass.
// Served by Vite and imported in a page by tests/shadow-maps.spec.js.
const SIZE = 64;

function stage(lightKind) {
  const canvas = document.createElement("canvas");
  canvas.width = canvas.height = SIZE;
  const renderer = new THREE.WebGLRenderer({ canvas, preserveDrawingBuffer: true });
  renderer.shadowMap.enabled = true;
  renderer.shadowMap.type = THREE.PCFShadowMap;
  const scene = new THREE.Scene(),
    camera = new THREE.OrthographicCamera(-4, 4, 4, -4, 0.1, 40);
  camera.position.set(0, 20, 0);
  camera.lookAt(0, 0, 0);
  const light =
    lightKind === "spot"
      ? new THREE.SpotLight("#fff", 200, 0, 0.6, 0, 1)
      : new THREE.DirectionalLight("#fff", 3);
  light.position.set(0, 10, 0);
  light.castShadow = true;
  // Coarse, so the filter's soft edge spans several of the picture's pixels.
  light.shadow.mapSize.setScalar(32);
  Object.assign(light.shadow.camera, { near: 1, far: 20, left: -5, right: 5, top: 5, bottom: -5 });
  scene.add(light, light.target);
  const floor = new THREE.Mesh(
    new THREE.PlaneGeometry(10, 10).rotateX(-Math.PI / 2),
    new THREE.MeshStandardMaterial({ color: "#888" }),
  );
  floor.receiveShadow = true;
  scene.add(floor);
  const pass = createShadowPass(light, scene),
    shape = { before() {}, after() {} };
  return {
    canvas,
    renderer,
    scene,
    light,
    draw(reaches = () => true) {
      pass.prepare(scene);
      pass.draw(renderer, reaches, { shape });
      renderer.render(scene, camera);
    },
    /** A row across the middle of the picture, from left to right. */
    readRow() {
      const gl = renderer.getContext(),
        pixels = new Uint8Array(SIZE * SIZE * 4),
        row = [];
      gl.bindFramebuffer(gl.FRAMEBUFFER, null);
      gl.readPixels(0, 0, SIZE, SIZE, gl.RGBA, gl.UNSIGNED_BYTE, pixels);
      for (let x = 0; x < SIZE; x++) row.push(pixels[(SIZE / 2) * SIZE * 4 + x * 4]);
      return row;
    },
    /** How many different values the map's colour holds: one if nothing wrote any. */
    mapColours() {
      const { map } = light.shadow,
        colour = new Uint8Array(map.width * map.height * 4);
      renderer.readRenderTargetPixels(map, 0, 0, map.width, map.height, colour);
      return new Set(colour).size;
    },
  };
}

/** The shadow of something the wind moves, which brings its own depth material. */
export function renderWindShadow(kind) {
  const { scene, renderer, draw, readRow, mapColours } = stage("directional"),
    { group } =
      kind === "tree"
        ? createTrees([[0, 0, 1]])
        : createReeds([-1, 0, 1].map((x) => ({ x, z: 0, height: 2 })), () => 0);
  // Only the wind's own casters, which never draw in the view.
  group.traverse((object) => {
    if (!object.isMesh) return;
    object.castShadow &&= !!object.customDepthMaterial;
    object.material = new THREE.MeshBasicMaterial({ colorWrite: false, depthWrite: false });
  });
  scene.add(group);
  draw();
  const result = { row: readRow(), mapColours: mapColours() };
  renderer.dispose();
  return result;
}

/** How often each moving figure's bones go to the GPU, frame by frame, when the map and the view both draw it. */
export function countBoneUploads(kind) {
  const { scene, renderer, draw } = stage("directional");
  let meshes, move;
  if (kind === "deer") {
    const deer = createDeer(THREE, { groundHeight: () => 0, colliders: [], avoid: () => [], seed: 3 });
    meshes = deer.meshes;
    move = () => deer.update(1 / 30, null);
  } else {
    const builder = createKids(THREE, { groundHeight: () => 0, obstacles: [] });
    meshes = builder.step(Infinity);
    move = (frame) => builder.kids.update(1 / 30, frame, false);
  }
  const skinned = meshes.filter((mesh) => mesh.isSkinnedMesh && mesh.visible);
  // They roam the whole map, so both renders draw them wherever they are.
  for (const mesh of skinned) mesh.frustumCulled = false;
  scene.add(...skinned);
  const gl = renderer.getContext(),
    sent = [];
  for (const name of ["texImage2D", "texSubImage2D"]) {
    const upload = gl[name];
    gl[name] = (...args) => {
      sent.push(args.at(-1));
      return upload.apply(gl, args);
    };
  }
  const frames = [];
  for (let frame = 0; frame < 4; frame++) {
    move(frame);
    sent.length = 0;
    draw();
    frames.push(skinned.map(({ skeleton }) => sent.filter((data) => data === skeleton.boneTexture.image.data).length));
  }
  renderer.dispose();
  return frames;
}

export async function renderShadow(lightKind) {
  const { canvas, renderer, scene, light, draw, readRow, mapColours } = stage(lightKind);
  const box = new THREE.Mesh(
    new THREE.BoxGeometry(2, 0.2, 2),
    new THREE.MeshBasicMaterial({ color: "#000" }),
  );
  box.position.y = 2;
  box.castShadow = true;
  // Seen from above, the box would hide its own shadow; it casts but isn't drawn.
  box.material.colorWrite = false;
  box.material.depthWrite = false;
  scene.add(box);
  draw();
  const gl = renderer.getContext(),
    error = gl.getError(),
    row = readRow(),
    map = light.shadow.map,
    result = { error, row, mapColours: mapColours() };
  draw(() => false);
  result.rowWithoutCasters = readRow();
  result.stillCasts = box.castShadow;
  // A light that resizes drops its map, and gets a new one of the new size.
  light.shadow.mapSize.setScalar(16);
  light.shadow.map.dispose();
  light.shadow.map = null;
  draw();
  result.resized = light.shadow.map !== map && light.shadow.map.width === 16;
  result.errorAfterResize = gl.getError();
  light.shadow.mapSize.setScalar(32);
  light.shadow.map.dispose();
  light.shadow.map = null;
  draw();
  // A lost context comes back with no GL objects. The light keeps its map, whose
  // contents went with them.
  const context = gl.getExtension("WEBGL_lose_context"),
    event = (name) =>
      new Promise((resolve, reject) => {
        canvas.addEventListener(name, resolve, { once: true });
        setTimeout(() => reject(Error(`No ${name}`)), 10000);
      }),
    lost = event("webglcontextlost");
  context.loseContext();
  await lost;
  // Chrome allows a restore only once the event's dispatch has finished.
  await new Promise((resolve) => setTimeout(resolve));
  const restored = event("webglcontextrestored");
  context.restoreContext();
  await restored;
  draw();
  result.errorAfterRestore = gl.getError();
  result.rowAfterRestore = readRow();
  renderer.dispose();
  return result;
}
