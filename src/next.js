// next.html: the village's scenery and its rooms on WebGPURenderer, beside the
// game, which draws with WebGLRenderer until everything in it has moved here.
// The people and the country around the village are still to come.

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
import { createDoors } from "./game/doors.js";
import { scenicPrint } from "./game/fingerprint.js";
import { createNavigation } from "./game/navigation.js";
import { DEFAULT_VIEW_HEIGHT, createOverviewCamera } from "./game/overview-camera.js";
import { createResolutionScaler, startingQuality } from "./game/resolution.js";
import { loadState, saveState } from "./game/save.js";
import { createSunShadow } from "./game/shadows.js";
import { toast } from "./game/toast.js";
import { createWalk } from "./game/walk.js";
import { createLampPool } from "./render/lamps.js";
import { createPipeline } from "./render/pipeline.js";
import { backendOf, createRenderer } from "./render/renderer.js";
import { tslShading } from "./render/shading.js";
import { createFrameShadow } from "./render/shadows.js";
import { createSky } from "./render/sky.js";
import { createWaterSystem } from "./render/water.js";
import { ROOMS, roomBehind } from "./rooms.js";
import { createWorld } from "./world.js";
import { WORLD } from "./world-layout.js";

const $ = (s) => document.querySelector(s),
  canvas = $("#scene"),
  scene = new THREE.Scene();
// Update transforms once, then reuse them for the shadow and the view.
scene.matrixWorldAutoUpdate = false;

// The pipeline draws the scene into a multisampled target of its own, and only
// a full-screen pass reaches the canvas.
let renderer = await createRenderer(
    { canvas, antialias: false, depth: false },
    {
      onRemade(next) {
        renderer = next;
        world.water.restore();
        return startDrawing();
      },
      onGone(error) {
        console.error("The graphics did not come back", error);
        toast("Your browser stopped drawing Willowmere. Please reload the page.");
      },
    },
  ),
  // How the village reaches the screen.
  pipeline;

// localStorage itself can throw where site data is blocked.
const storage = () => localStorage,
  { state } = loadState(storage);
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
const world = createWorld(THREE, scene, {
    createWater: (scene) => createWaterSystem(scene, { sun: daylight.sun }),
    shading: tslShading,
  }),
  lampPool = createLampPool(world.lanterns);
scene.add(lampPool.light);
const sunShadow = createSunShadow({
    scene,
    sun: daylight.sun,
    overviewCamera,
    firstPersonCamera,
    pass: createFrameShadow(daylight.sun, scene),
  });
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
const settings = $("#settings-dialog");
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
  doors.interior?.resize();
}
function setQuality(quality) {
  scaler.reset(quality);
  sunShadow.setMapSize(quality, states.firstPerson);
  world.water.setQuality(quality);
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
  pipeline?.setCamera(camera);
  nameView();
}
function nameView() {
  const { firstPerson } = states;
  $("#game").classList.toggle("first-person", firstPerson);
  $("#view-toggle").setAttribute("aria-pressed", String(firstPerson));
  $("#view-toggle").innerHTML = `${firstPerson ? "Village view" : "First person"} <kbd>V</kbd>`;
  $("#free-look").hidden = $("#view-help").hidden = !firstPerson;
  canvas.setAttribute(
    "aria-label",
    firstPerson
      ? "First-person village. WASD to walk, drag to look, E at a door, V to switch views."
      : "The village from above. Walk with WASD or arrow keys, E at a door, V for first person.",
  );
  overview.updateZoomControls();
  canvas.focus({ preventScroll: true });
}

const input = createInput({
  canvas,
  actions,
  states,
  touchMode: () => false,
  // A room's walls are near, so a locked pointer turns more slowly there.
  lockedLook: () => (states.inRoom ? 0.0025 : 0.0035),
  onPress: () => canvas.focus({ preventScroll: true }),
  onTap() {},
  onZoom: (pixels) => overview.setZoom(overview.targetViewHeight + pixels * 0.012),
  onLetGo: letGo,
});
events.on("save", () => saveState(storage, state));
const doors = createDoors({
  game: { canvas, states, actions, input, events, state },
  loadPicture: () =>
    import("./render/room-picture.js").then(
      ({ createRoomPicture }) => (camera) => createRoomPicture(renderer, camera),
    ),
  scaler,
  onKnock() {
    settings.close();
    states.close("pause");
  },
  onEnter: () => $("#loading").classList.add("loaded"),
  onLeave() {
    nameView();
    resize();
  },
});
function letGo() {
  input.release();
  actions.release();
  visitor.stop();
  doors.interior?.stop();
}
states.on((change, what) => {
  // A photo is framed on the move.
  if (what === "photo") return;
  letGo();
  if (change === "view") showView();
});
const switchView = () => states.setView(states.firstPerson ? "overview" : "firstPerson");
actions.on("view", switchView);
actions.on("interact", () => {
  if (states.inRoom) doors.interior.interact();
  else if (reachable) doors.enter(reachable);
});
actions.on("photo", () => states.inRoom && doors.interior.togglePhoto());
actions.on("cancel", () => (states.inRoom ? doors.interior.cancel() : settings.close()));
$("#interaction").onclick = () => actions.press("interact");
$("#view-toggle").onclick = switchView;
$("#free-look").onclick = () => input.toggleLock().catch(() => {});
input.onLock((locked) => $("#free-look").setAttribute("aria-pressed", String(locked)));
$("#settings").onclick = () => states.open("pause") && settings.showModal();
settings.onclose = () => states.close("pause");
settings.querySelector(".close-modal").onclick = () => settings.close();
// Some of the doors stand in the country that is still to come.
$("#rooms").append(
  ...Object.entries(ROOMS).map(([id, { name }]) => {
    const button = document.createElement("button");
    button.type = "button";
    button.className = "soft-button";
    button.textContent = name;
    button.onclick = () => doors.enter(id);
    return button;
  }),
);
$("#motion").checked = motion;
$("#motion").onchange = (e) => (motion = e.target.checked);
$("#quality").value = startQuality;
$("#quality").onchange = (e) => setQuality(e.target.value);
addEventListener("resize", () => setQuality($("#quality").value));

// The room whose door is within reach, if the visitor stands at one.
let reachable = null;
function findDoor() {
  const { x, z } = visitor.position,
    away = (door) => Math.hypot(door.x - x, door.z - z),
    door = world.interactables
      .filter((each) => roomBehind(each.id) && away(each) < (each.radius || 2.4))
      .sort((a, b) => away(a) - away(b))[0];
  reachable = door && states.clear ? roomBehind(door.id) : null;
  $("#interaction").hidden = !reachable;
  if (reachable) $("#interaction span").textContent = ROOMS[reachable].invitation;
}

// One step of the rules, ending at the clock time `until`.
function step(dt, until) {
  actions.advance(until);
  if (states.inRoom) {
    doors.interior.step(dt);
    return;
  }
  overview.step(dt, motion);
  walk.step(dt);
  findDoor();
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
function draw(frame) {
  frames++;
  if (states.inRoom) {
    doors.interior.draw(frame, motion);
    return;
  }
  const { dt, time, alpha } = frame,
    { firstPerson } = states,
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
  world.water.render(renderer, camera, { dt, dusk });
  // Shrubs cast with their coarse leaves.
  sunShadow.draw(renderer, { moving: motion, camera, shape: world.bushes.shadowLevel });
  pipeline.render();
  if (frames === 3) $("#loading").classList.add("loaded");
}
const loop = createLoop({ step, draw }),
  timer = new THREE.Timer();
// Time away from the page is not played.
timer.connect(document);
/** Takes up the page's renderer: the first, or one made after a lost context. */
async function startDrawing() {
  $("#backend").textContent = backendOf(renderer) === "webgpu" ? "WebGPU" : "WebGL 2";
  pipeline = createPipeline(renderer, scene, camera);
  setQuality($("#quality").value);
  // Its map went with the context.
  daylight.sun.shadow.needsUpdate = true;
  // One after the other: Three compiles for one caller at a time.
  await doors.interior?.restore();
  await pipeline.compile([overviewCamera, firstPersonCamera]);
  renderer.setAnimationLoop((now) => {
    timer.update(now);
    if (document.hidden) return;
    const seconds = timer.getDelta();
    if (!states.inRoom) scaler.update(now, seconds * 1000);
    loop.advance(seconds, now);
  });
}
overview.zoomAt(DEFAULT_VIEW_HEIGHT);
overview.bindControls();
showView();
// The loading screen stays up meanwhile.
await startDrawing();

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
  getPlayer: () => ({ x: visitor.position.x, z: visitor.position.z }),
  getState: () => structuredClone(state),
  getInterior: () => doors.interior?.diagnostics() ?? { active: false },
  tuneInterior: (settings) => doors.interior?.tune(settings),
  placeInterior: (pose) => doors.interior?.place(pose),
  getSceneryFingerprint: () => scenicPrint(world.scenery),
  getWater: () => world.water.diagnostics(),
  inspectWater: (id) => world.water.inspect(renderer, id),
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

const startRoom = new URLSearchParams(location.search).get("interior");
if (startRoom) doors.enter(startRoom);
