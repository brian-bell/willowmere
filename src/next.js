// next.html: the village's scenery on WebGPURenderer, beside the game, which
// draws with WebGLRenderer until everything in it has moved here. The water,
// the people, the country around the village and the rooms are still to come.

import * as THREE from "three/webgpu";
import "./style.css";
import { createActions } from "./engine/actions.js";
import { createCharacter } from "./engine/character.js";
import { createEvents } from "./engine/events.js";
import { createInput } from "./engine/input.js";
import { createLoop } from "./engine/loop.js";
import { createStates } from "./engine/states.js";
import { viewportSize } from "./game/browser.js";
import { FIRST_PERSON_FAR, createDaylight, glowAt } from "./game/daylight.js";
import { leafLevelAtDistance, overviewFineDetail, overviewLeafLevel } from "./game/detail.js";
import { scenicPrint } from "./game/fingerprint.js";
import { createNavigation } from "./game/navigation.js";
import { DEFAULT_VIEW_HEIGHT, createOverviewCamera } from "./game/overview-camera.js";
import { createResolutionScaler, startingQuality } from "./game/resolution.js";
import { createSunShadow } from "./game/shadows.js";
import { createWalk } from "./game/walk.js";
import { createLampPool } from "./render/lamps.js";
import { createPipeline } from "./render/pipeline.js";
import { backendOf, createRenderer } from "./render/renderer.js";
import { tslShading } from "./render/shading.js";
import { createFrameShadow } from "./render/shadows.js";
import { createSky } from "./render/sky.js";
import { createWorld } from "./world.js";
import { WORLD } from "./world-layout.js";

const $ = (s) => document.querySelector(s),
  canvas = $("#scene"),
  scene = new THREE.Scene();
// Update transforms once, then reuse them for the shadow and the view.
scene.matrixWorldAutoUpdate = false;

// The pipeline draws the scene into a multisampled target of its own, and only
// a full-screen pass reaches the canvas.
const renderer = await createRenderer({ canvas, antialias: false, depth: false });
$("#backend").textContent = backendOf(renderer) === "webgpu" ? "WebGPU" : "WebGL 2";

const states = createStates({ started: true }),
  actions = createActions({ accepts: states.accepts }),
  events = createEvents(),
  overviewCamera = new THREE.OrthographicCamera(-25, 25, 16, -16, 0.1, 160),
  firstPersonCamera = new THREE.PerspectiveCamera(66, 1, 0.06, FIRST_PERSON_FAR);
firstPersonCamera.rotation.order = "YXZ";
let camera = overviewCamera;
const overview = createOverviewCamera({
  camera: overviewCamera,
  isFirstPerson: () => states.firstPerson,
  onZoom: () => updateFrustum(),
});

const daylight = createDaylight(scene, (sun) => createSky(THREE, sun));
// The brook, the fountain and the basins tell the water where they are; until
// it is drawn here their beds stay dry, and the lily pads keep still.
const undrawnWater = () => ({
  time: 0,
  addBody() {},
  addSource() {},
  addJet() {},
  excludeFromCaptures() {},
  excludeFromFarCaptures() {},
  setFarCaptures() {},
  update() {},
});
const world = createWorld(THREE, scene, { createWater: undrawnWater, shading: tslShading }),
  lampPool = createLampPool(world.lanterns);
scene.add(lampPool.light);
const sunShadow = createSunShadow({
    scene,
    sun: daylight.sun,
    overviewCamera,
    firstPersonCamera,
    pass: createFrameShadow(daylight.sun, scene),
  }),
  pipeline = createPipeline(renderer, scene, camera);

sunShadow.prepare(scene);

const { blocked } = createNavigation({ walk: WORLD.walk, colliders: world.colliders });
const visitor = createCharacter({
    blocked,
    ground: world.getGroundHeight,
    spawn: world.spawn,
    walk: 3,
    run: 5.1,
    ease: 14,
    pitchLimit: 1.35,
  }),
  walk = createWalk({ visitor, actions, states, overview, path: [], events });

const overrides = {},
  startQuality = startingQuality(innerWidth, innerHeight, devicePixelRatio),
  scaler = createResolutionScaler({
    // ?resolution=fixed keeps the quality's pixel ratio for benchmarks and tests.
    adaptive: new URLSearchParams(location.search).get("resolution") !== "fixed",
    quality: startQuality,
    density: () => devicePixelRatio,
    now: performance.now(),
    setPixelRatio: (ratio) => renderer.setPixelRatio(ratio),
    resize: () => resize(),
    overrides,
  });
let motion = !matchMedia("(prefers-reduced-motion: reduce)").matches;

function updateFrustum() {
  const { width, height } = viewportSize(),
    aspect = width / height;
  overview.fit(aspect);
  firstPersonCamera.aspect = aspect;
  firstPersonCamera.fov = aspect < 0.8 ? 78 : 66;
  firstPersonCamera.updateProjectionMatrix();
}
function resize() {
  const { width, height } = viewportSize();
  renderer.setSize(width, height);
  updateFrustum();
}
function setQuality(quality) {
  scaler.reset(quality);
  sunShadow.setMapSize(quality, states.firstPerson);
  pipeline.setBloom(overrides.bloom ?? quality !== "performance");
  resize();
}
function showView() {
  const { firstPerson } = states;
  if (firstPerson) visitor.place({ yaw: visitor.heading + Math.PI, pitch: -0.08 });
  daylight.setView(firstPerson);
  daylight.sky.mesh.visible = firstPerson;
  sunShadow.setMapSize($("#quality").value, firstPerson);
  camera = firstPerson ? firstPersonCamera : overviewCamera;
  pipeline.setCamera(camera);
  $("#game").classList.toggle("first-person", firstPerson);
  $("#view-toggle").setAttribute("aria-pressed", String(firstPerson));
  $("#view-toggle").innerHTML = `${firstPerson ? "Village view" : "First person"} <kbd>V</kbd>`;
  $("#free-look").hidden = $("#view-help").hidden = !firstPerson;
  canvas.setAttribute(
    "aria-label",
    firstPerson
      ? "First-person village. WASD to walk, drag to look, V to switch views."
      : "The village from above. Walk with WASD or arrow keys, V for first person.",
  );
  overview.updateZoomControls();
  canvas.focus({ preventScroll: true });
}

const input = createInput({
  canvas,
  actions,
  states,
  touchMode: () => false,
  onPress: () => canvas.focus({ preventScroll: true }),
  onTap() {},
  onZoom: (pixels) => overview.setZoom(overview.targetViewHeight + pixels * 0.012),
  onLetGo: letGo,
});
function letGo() {
  input.release();
  actions.release();
  visitor.stop();
}
states.on((change) => {
  letGo();
  if (change === "view") showView();
});
const switchView = () => states.setView(states.firstPerson ? "overview" : "firstPerson"),
  settings = $("#settings-dialog");
actions.on("view", switchView);
$("#view-toggle").onclick = switchView;
$("#free-look").onclick = () => input.toggleLock().catch(() => {});
input.onLock((locked) => $("#free-look").setAttribute("aria-pressed", String(locked)));
$("#settings").onclick = () => states.open("pause") && settings.showModal();
settings.onclose = () => states.close("pause");
settings.querySelector(".close-modal").onclick = () => settings.close();
$("#motion").checked = motion;
$("#motion").onchange = (e) => (motion = e.target.checked);
$("#quality").value = startQuality;
$("#quality").onchange = (e) => setQuality(e.target.value);
addEventListener("resize", () => setQuality($("#quality").value));

overview.zoomAt(DEFAULT_VIEW_HEIGHT);
overview.bindControls();
showView();
setQuality(startQuality);

// One step of the rules, ending at the clock time `until`.
function step(dt, until) {
  actions.advance(until);
  overview.step(dt, motion);
  walk.step(dt);
}
const viewFrustum = new THREE.Frustum(),
  shadowFrustum = new THREE.Frustum(),
  animationFrustums = [viewFrustum, shadowFrustum],
  frustumMatrix = new THREE.Matrix4(),
  frustumOf = (frustum, from) =>
    frustum.setFromProjectionMatrix(
      frustumMatrix.multiplyMatrices(from.projectionMatrix, from.matrixWorldInverse),
      from.coordinateSystem,
    ),
  leafDetailFromEye = (center) =>
    leafLevelAtDistance(center.distanceTo(firstPersonCamera.position));
let frames = 0;
function draw({ dt, time, alpha }) {
  const { firstPerson } = states,
    p = visitor.pose(alpha, actions.ahead()),
    { dusk } = daylight;
  overview.follow(dt, motion, p, true, alpha);
  firstPersonCamera.position.copy(p).y += 1.65;
  firstPersonCamera.rotation.set(p.pitch, p.yaw, 0, "YXZ");
  // Chunks animate while the view or the sun's shadow can see them.
  camera.updateMatrixWorld();
  frustumOf(viewFrustum, camera);
  frustumOf(shadowFrustum, sunShadow.camera);
  world.update(motion ? dt : 0, motion ? time : 0, animationFrustums);

  daylight.update(dt, $("#day-select").value === "dusk", motion);
  const eye = firstPerson ? p : overview.viewTarget;
  world.placeLanterns(eye.x, eye.z);
  world.lightLanterns(dusk);
  lampPool.update();
  for (const material of world.glowMaterials) material.emissiveIntensity = glowAt(dusk);
  renderer.toneMappingExposure = daylight.exposure;

  const leaves = firstPerson ? leafDetailFromEye : overviewLeafLevel(overview.viewHeight),
    fineDetail = firstPerson || overviewFineDetail(overview.viewHeight);
  world.trees.setDetail(leaves);
  world.bushes.setDetail(leaves);
  if (firstPerson) world.setDetailFocus(p.x, p.z);
  else world.setOverviewDetail(fineDetail);
  world.trees.setGroundDetail(fineDetail);

  sunShadow.fit({ firstPerson, yaw: p.yaw, targetYaw: overview.targetYaw });
  scene.updateMatrixWorld();
  // Shrubs cast with their coarse leaves.
  sunShadow.draw(renderer, { moving: motion, camera, shape: world.bushes.shadowLevel });
  pipeline.render();
  if (++frames === 3) $("#loading").classList.add("loaded");
}
// The loading screen stays up meanwhile.
await pipeline.compile([overviewCamera, firstPersonCamera]);
const loop = createLoop({ step, draw }),
  timer = new THREE.Timer();
// Time away from the page is not played.
timer.connect(document);
renderer.setAnimationLoop((now) => {
  timer.update(now);
  if (document.hidden) return;
  const seconds = timer.getDelta();
  scaler.update(now, seconds * 1000);
  loop.advance(seconds, now);
});

// The hooks the browser tests and the benchmark drive, by the names the game
// gives them (src/game/debug-api.js).
window.__willowmere = {
  moveTo(x, z, heading) {
    visitor.place({ x, z });
    if (heading !== undefined) {
      visitor.face(heading);
      visitor.place({ yaw: heading + Math.PI });
    }
    overview.snap();
  },
  getView: () => ({
    mode: states.firstPerson ? "first-person" : "overview",
    position: camera.position.toArray(),
  }),
  getSceneryFingerprint: () => scenicPrint(world.scenery),
  getDiagnostics: () => ({
    backend: backendOf(renderer),
    frames,
    drawCalls: renderer.info.render.drawCalls,
    triangles: renderer.info.render.triangles,
    geometries: renderer.info.memory.geometries,
    render: {
      pixelRatio: renderer.getPixelRatio(),
      width: canvas.width,
      height: canvas.height,
      bloom: pipeline.bloom,
    },
    shadow: sunShadow.diagnostics(),
    camera: overview.diagnostics(),
  }),
};
