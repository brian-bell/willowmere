import * as THREE from "three";
import { EffectComposer } from "three/addons/postprocessing/EffectComposer.js";
import { RenderPass } from "three/addons/postprocessing/RenderPass.js";
import { SoftBloomPass, BloomOutputPass } from "./bloom.js";
import { sceneTargetOptions } from "./scene-target.js";
import "./style.css";
import { applyIcons } from "./icons.js";
applyIcons();
// iPhones and iPads get touch-first controls; see src/game/touch-controls.js.
applyTouchMode();
import { createActions } from "./engine/actions.js";
import { createCharacter } from "./engine/character.js";
import { createEvents } from "./engine/events.js";
import { createInput } from "./engine/input.js";
import { createLoop } from "./engine/loop.js";
import { createStates } from "./engine/states.js";
import { createWorld } from "./world.js";
import { createLife } from "./life.js";
import { createDeer } from "./deer.js";
import { createAudio } from "./audio.js";
import { createEffects } from "./effects.js";
import { createPlayerVisibility } from "./visibility.js";
import { createSky } from "./sky.js";
import { createStreamer } from "./streaming.js";
import { createFishing } from "./fishing.js";
import { createNavigation } from "./game/navigation.js";
import { createActivities } from "./game/activities.js";
import { createDebugApi } from "./game/debug-api.js";
import { createHud } from "./game/hud.js";
import { createInteractions } from "./game/interactions.js";
import {
  applyTouchMode,
  controlMode,
  createTouchControls,
  isTouchMode,
  saveControlMode,
  tipOnce,
} from "./game/touch-controls.js";
import { setupBrowser, viewportSize } from "./game/browser.js";
import { createWalk, isWalking } from "./game/walk.js";
import { leafLevelAtDistance, overviewFineDetail, overviewLeafLevel } from "./game/detail.js";
import { loadState, saveState } from "./game/save.js";
import { SHADOW_MAP_SIZES, createSunShadow } from "./game/shadows.js";
import {
  DEFAULT_VIEW_HEIGHT,
  createOverviewCamera,
} from "./game/overview-camera.js";
import { QUALITY_PIXEL_RATIO, createResolutionScaler, startingQuality } from "./game/resolution.js";
import { MILLPOND } from "./regions/millpond-layout.js";
import { regions } from "./regions/index.js";
import { ROOMS } from "./rooms.js";
import { WORLD, regionAt } from "./world-layout.js";
const $ = (s) => document.querySelector(s),
  $$ = (s) => [...document.querySelectorAll(s)];
const canvas = $("#scene"),
  scene = new THREE.Scene();
scene.background = new THREE.Color("#abc2a1");
// Linear fog that starts at the eye in the overview, where its quadratic
// onset matches the light exponential haze this used to be (density 0.0025),
// and closes in first person so the far plane's edge vanishes into it.
const FOG = {
    overview: { near: 0, far: 693 },
    firstPerson: { near: 30, far: 70 },
  },
  // First person draws only as far as its fog lets anything show.
  FIRST_PERSON_FAR = 72;
scene.fog = new THREE.Fog("#b5c2a0", FOG.overview.near, FOG.overview.far);
// Update transforms once, then reuse them for water, shadows and the final view.
scene.matrixWorldAutoUpdate = false;
const renderer = new THREE.WebGLRenderer({
  canvas,
  // The composer already renders into a multisampled target with its own
  // depth, and only a full-screen pass reaches the canvas.
  antialias: false,
  depth: false,
  powerPreference: "high-performance",
});
// Benchmark overrides for attributing render cost (window.__willowmere.tune);
// empty in normal play, so every `??` below takes its default.
const overrides = {};
const startQuality = startingQuality(innerWidth, innerHeight, devicePixelRatio);
const scaler = createResolutionScaler({
    // ?resolution=fixed keeps the quality's pixel ratio for benchmarks and tests.
    adaptive: new URLSearchParams(location.search).get("resolution") !== "fixed",
    quality: startQuality,
    density: () => devicePixelRatio,
    now: performance.now(),
    setPixelRatio(ratio) {
      renderer.setPixelRatio(ratio);
      composer.setPixelRatio(ratio);
    },
    resize: () => resize(),
    overrides,
  }),
  resolution = scaler.state;
renderer.setPixelRatio(resolution.ceiling);
renderer.shadowMap.enabled = true;
renderer.shadowMap.type = THREE.PCFShadowMap;
renderer.outputColorSpace = THREE.SRGBColorSpace;
renderer.toneMapping = THREE.ACESFilmicToneMapping;
renderer.toneMappingExposure = 1.2;
const overviewCamera = new THREE.OrthographicCamera(-25, 25, 16, -16, 0.1, 160),
  firstPersonCamera = new THREE.PerspectiveCamera(
    66,
    innerWidth / innerHeight,
    0.06,
    FIRST_PERSON_FAR,
  );
firstPersonCamera.rotation.order = "YXZ";
let camera = overviewCamera;
// localStorage itself can throw where site data is blocked.
const storage = () => localStorage;
const { state, nextPlantId } = loadState(storage);
// The visit: where it stands, what the player asks for, and what its parts
// tell each other.
const states = createStates({
    started: state.started,
    view: state.viewMode === "first-person" ? "firstPerson" : "overview",
  }),
  actions = createActions({ accepts: states.accepts }),
  events = createEvents();
const leafDetailFromEye = (center) =>
  leafLevelAtDistance(center.distanceTo(firstPersonCamera.position));
const leafDetail = () =>
  overrides.leafDetail ??
  (states.firstPerson ? leafDetailFromEye : overviewLeafLevel(overview.viewHeight));
const overview = createOverviewCamera({
  camera: overviewCamera,
  isFirstPerson: () => states.firstPerson,
  onZoom: () => updateFrustum(),
});
const hemi = new THREE.HemisphereLight("#eaf2df", "#607b66", 1.5);
scene.add(hemi);
const ambient = new THREE.AmbientLight("#ccdabb", 0.22);
scene.add(ambient);
const sun = new THREE.DirectionalLight("#fff0d6", 2.4);
sun.position.set(-16, 32, 15);
sun.castShadow = true;
sun.shadow.mapSize.setScalar(SHADOW_MAP_SIZES.high.overview);
sun.shadow.normalBias = 0.045;
scene.add(sun);
scene.add(sun.target);
// Only first person sees the horizon; the overview looks down on the village.
const sky = createSky(THREE, sun);
scene.add(sky.mesh);
const showSky = () => (sky.mesh.visible = states.firstPerson && (overrides.sky ?? true));
const fill = new THREE.DirectionalLight("#dae9ec", 0.6);
fill.position.set(15, 14, -20);
scene.add(fill);
const world = createWorld(THREE, scene),
  life = createLife(THREE, scene, world.terrainHeight, world.water),
  audio = createAudio();
const sunShadow = createSunShadow({ scene, sun, overviewCamera, firstPersonCamera }),
  shadowCamera = sunShadow.camera;
// The doe and fawn roam beyond the village, so they stream in like it.
const deer = createDeer(THREE, {
  groundHeight: world.terrainHeight,
  colliders: world.colliders,
  avoid: () => life.npcs,
  water: world.water,
});
const sceneTarget = new THREE.WebGLRenderTarget(innerWidth, innerHeight, {
  samples: 4,
  ...sceneTargetOptions(renderer, 4),
});
const composer = new EffectComposer(renderer, sceneTarget);
const scenePass = new RenderPass(scene, camera);
composer.addPass(scenePass);
const bloom = new SoftBloomPass(0.19, 0.65, 1.15);
composer.addPass(bloom);
composer.addPass(new BloomOutputPass(bloom));
renderer.info.autoReset = false;
// Everything beyond the village streams in after the first outdoor frames.
const streamer = createStreamer(renderer, scene, {
  target: composer.readBuffer,
  prepare: world.lightByLamps,
  finish: world.weld,
  variants: (objects, camera) => world.water.compileCaptures(renderer, objects, camera),
});
let openCountryRequested = false;
// Lit windows and lamp glass brighten at blue hour, streamed regions' too.
const glowMaterials = world.glowMaterials;
streamer.add(deer.job);
const startPos = world.spawn || { x: -3, z: 5 };
const colliders = world.colliders || [];
const { blocked, occupied, findPath, sampleRows: sampleRouteRows } = createNavigation({
  walk: WORLD.walk,
  colliders,
});
const visitor = createCharacter({
  blocked,
  ground: world.getGroundHeight,
  spawn: startPos,
  walk: 3,
  run: 5.1,
  ease: 14,
  pitchLimit: 1.35,
});
// The route a click or a tap laid out, its next waypoint first.
const clickPath = [];
const walk = createWalk({ visitor, actions, states, overview, path: clickPath, events });
const effects = createEffects(scene);
// The float and line stream in with the millpond's jetty.
const fishing = createFishing(THREE, {
    water: world.water,
    body: "millpond",
    surface: MILLPOND.surface,
  });
streamer.add({
  x: MILLPOND.jetty.x,
  z: MILLPOND.jetty.minZ,
  step: () => fishing.group,
});
const playerVisibility = createPlayerVisibility(
  scene,
  life.player,
  world.colliders,
  world.treeCanopies,
);
function save() {
  if (!saveState(storage, state))
    $("#save-status").textContent = "This visit cannot be saved";
}
events.on("save", save);
events.on("sound", ({ cue }) => audio.cue(cue));
const hud = createHud({ canvas, state, states, events }),
  { toast, updateUI } = hud;
let motion = !matchMedia("(prefers-reduced-motion: reduce)").matches;
const activities = createActivities({
  scene,
  world,
  visitor,
  setPipHat: (on) => life.setPipHat(on),
  state,
  nextPlantId,
  toast,
  events,
  effects,
  fishing,
  blocked: occupied,
  motion: () => motion,
});
let tool = "hand",
  day = "day";
// The rooms and the engine that draws them (src/interior.js) load when the
// first door opens.
let interior = null;
async function enterInterior(id = "bakery") {
  const room = ROOMS[id];
  if (!room || states.indoors) return;
  hud.dismissDialogue();
  hud.closeModal();
  setPhoto(false);
  begin();
  if (!states.knock(id)) return;
  try {
    const [{ createInterior }, create] = await Promise.all([import("./interior.js"), room.load()]);
    interior ??= createInterior({ renderer, states, actions, input, events, state, onExit: leaveInterior });
    // The scaler only measures the village, so the bakery uses the quality's
    // full ratio; the village resumes at its own ratio on the way out.
    resolution.outdoor = resolution.pixelRatio;
    scaler.apply(resolution.ceiling);
    interior.enter(id, create);
    states.enter();
    const url = new URL(location.href);
    url.searchParams.set("interior", id);
    history.replaceState(null, "", url);
    $("#loading").classList.add("loaded");
  } catch (error) {
    console.error(`Could not open ${id}`, error);
    states.turnAway();
    toast(`${room.name} couldn’t open. Please try again.`);
  }
}
function leaveInterior() {
  states.leave();
  interior.exit();
  audio.cue("music:off");
  scaler.apply(Math.min(resolution.outdoor, resolution.ceiling));
  const url = new URL(location.href);
  url.searchParams.delete("interior");
  history.replaceState(null, "", url);
  updateViewUI();
  resize();
}
$("#visit-bakery").onclick = () => enterInterior("bakery");
$("#motion").checked = motion;
function begin() {
  if (states.begin()) {
    overview.setZoom(DEFAULT_VIEW_HEIGHT);
    $("#game").classList.add("playing");
    state.started = true;
    $("#intro").classList.add("dismissed");
    save();
  }
  canvas.focus({ preventScroll: true });
}
if (states.started) {
  $("#intro").classList.add("dismissed");
  $("#game").classList.add("playing");
  overview.zoomAt(DEFAULT_VIEW_HEIGHT);
}
overview.bindControls();
$("#start").onclick = () => {
  begin();
  if (isTouchMode())
    tipOnce("village", () =>
      toast("Tap to wander. Drag the map, pinch to zoom, twist to turn."),
    );
  else toast("Follow the paths. A little adventure is all you need.");
};
function selectTool(value) {
  tool = value;
  $$(".tool").forEach((b) =>
    b.classList.toggle("active", b.dataset.tool === tool),
  );
}
$$(".tool").forEach(
  (b) =>
    (b.onclick = () => {
      begin();
      selectTool(b.dataset.tool);
      if (tool === "seeds")
        toast("Find an open patch of grass, then press E to plant.");
      if (tool === "water") toast("Stand beside a planted flower and press E.");
    }),
);
const interactions = createInteractions({
  world,
  life,
  hud,
  activities,
  fishing,
  states,
  visitor,
  session: {
    get tool() {
      return tool;
    },
    get dusk() {
      return day === "dusk";
    },
  },
  clickPath,
  begin,
  enterInterior,
});
const input = createInput({
  canvas,
  actions,
  states,
  touchMode: isTouchMode,
  // A room's walls are near, so a locked pointer turns more slowly there.
  lockedLook: () => (states.inRoom ? 0.0025 : 0.0035),
  onPress: begin,
  onTap: tapWorld,
  onZoom: (pixels) => overview.setZoom(overview.targetViewHeight + pixels * 0.012),
  onLetGo: letGo,
});
const touch = createTouchControls({
  canvas,
  host: $("#game"),
  overview,
  enabled: isTouchMode,
  states,
  actions,
  onPress: begin,
  onTap(e) {
    // Touch screens have no P or Escape key, so a tap ends the village's photo mode.
    if (states.has("photo") && !states.inRoom) actions.press("photo");
    else if (states.accepts("point")) tapWorld(e);
  },
});
// Nothing stays held, and nobody keeps walking on it.
function letGo() {
  input.release();
  touch.reset();
  actions.release();
  visitor.stop();
  interior?.stop();
}
states.on((change, what) => {
  // The visit begins with the key that begins it, and a photo is framed on the move.
  if (change === "begin" || what === "photo") return;
  letGo();
  clickPath.length = 0;
  interactions.pending = null;
  if (change === "view") showView();
});
actions.whenWalking(() => {
  if (!states.inRoom) begin();
  clickPath.length = 0;
  interactions.pending = null;
});
function updateViewUI() {
  const { firstPerson } = states;
  $("#game").classList.toggle("first-person", firstPerson);
  $("#view-toggle").setAttribute("aria-pressed", String(firstPerson));
  $("#view-toggle").innerHTML = firstPerson
    ? "Village view <kbd>V</kbd>"
    : "First person <kbd>V</kbd>";
  $("#free-look").hidden = !firstPerson;
  $("#view-help").hidden = !firstPerson;
  canvas.setAttribute(
    "aria-label",
    isTouchMode()
      ? firstPerson
        ? "First-person village. Hold the screen's lower left to walk, drag elsewhere to look."
        : "Interactive village. Tap to walk or talk; drag, pinch and twist to move the view."
      : firstPerson
      ? "First-person village. WASD to walk, drag to look, arrow keys to turn, Page Up and Page Down to look up and down, E to interact, V to switch views."
      : "Interactive village. Move with WASD or arrow keys, interact with E. V for first person.",
  );
  overview.updateZoomControls();
}
// Puts the picture, the figure and the page in the view the visit is in.
function showView() {
  const { firstPerson } = states;
  if (firstPerson) visitor.place({ yaw: visitor.heading + Math.PI, pitch: -0.08 });
  Object.assign(scene.fog, firstPerson ? FOG.firstPerson : FOG.overview);
  sunShadow.setMapSize($("#quality").value, firstPerson);
  camera = firstPerson ? firstPersonCamera : overviewCamera;
  scenePass.camera = camera;
  life.player.visible = !firstPerson;
  showSky();
  state.viewMode = firstPerson ? "first-person" : "overview";
  updateViewUI();
  save();
  canvas.focus({ preventScroll: true });
  if (firstPerson && states.started && isTouchMode())
    tipOnce("first-person", () =>
      toast("Your left thumb walks; drag anywhere else to look around."),
    );
}
showView();
function switchView() {
  begin();
  states.setView(states.firstPerson ? "overview" : "firstPerson");
}
$("#view-toggle").onclick = switchView;
$("#free-look").onclick = async () => {
  if (!states.accepts("look")) return;
  try {
    await input.toggleLock();
  } catch {
    toast(
      "Drag the scene to look around. You can also turn with the arrow keys.",
    );
  }
};
input.onLock((locked) => $("#free-look").setAttribute("aria-pressed", String(locked)));
hud.bindControls();
function openJournal() {
  hud.refreshJournal(regionAt(visitor.position.x, visitor.position.z).id);
  hud.openModal("journal");
}
$("#journal-button").onclick = openJournal;
$("#settings").onclick = () => hud.openModal("settings-dialog");
function setPhoto(value) {
  if (value) {
    begin();
    if (!states.open("photo")) return;
  } else if (!states.close("photo")) return;
  $("#game").classList.toggle("photo-mode", value);
  $("#photo-hint").hidden = !value;
  $("#photo-hint span").textContent = isTouchMode()
    ? "Tap anywhere to return"
    : states.firstPerson
      ? "Drag to look · V to switch views · Press P or Esc to return"
      : "Scroll to frame · Press P or Esc to return";
  canvas.focus({ preventScroll: true });
}
const togglePhoto = () => setPhoto(!states.has("photo"));
$("#photo-button").onclick = togglePhoto;
// What each press asks for. What walks, turns or looks is read by the steps.
for (const tool of ["hand", "flowers", "seeds", "water"]) actions.on(tool, () => selectTool(tool));
actions.on("view", switchView);
actions.on("journal", openJournal);
actions.on("photo", () => (states.inRoom ? interior.togglePhoto() : togglePhoto()));
actions.on("interact", () => (states.inRoom ? interior : interactions).interact());
actions.on("cancel", () => {
  if (states.inRoom) {
    interior.cancel();
    return;
  }
  hud.closeModal();
  setPhoto(false);
  if (states.has("dialogue")) hud.dismissDialogue();
});
$("#sound").onclick = async () => {
  try {
    const on = await audio.toggle();
    $("#sound").classList.toggle("on", on);
    $("#sound").setAttribute(
      "aria-label",
      on ? "Mute ambient audio" : "Enable ambient audio",
    );
  } catch {
    toast("Ambient audio is unavailable in this browser.");
  }
};
$("#controls-mode").value = controlMode();
$("#controls-mode").onchange = (e) => {
  saveControlMode(e.target.value);
  applyTouchMode(e.target.value);
  letGo();
  updateViewUI();
};
$("#volume").oninput = (e) => audio.setVolume(Number(e.target.value) / 100);
$("#motion").onchange = (e) => (motion = e.target.checked);
$("#quality").onchange = (e) => {
  const q = e.target.value;
  world.water.setQuality(q);
  // The chosen quality is the scaler's ceiling.
  scaler.reset(q);
  sunShadow.setMapSize(q, states.firstPerson);
  bloom.enabled = overrides.bloom ?? q !== "performance";
  resize();
};
$("#day-select").onchange = (e) => {
  day = e.target.value;
  $("#time-label").innerHTML =
    day === "day"
      ? "4:30 PM <i>·</i> Golden afternoon"
      : "7:45 PM <i>·</i> Blue hour";
  $("#weather-icon").textContent = day === "day" ? "☼" : "☾";
};
$("#reset-position").onclick = () => {
  visitor.place(startPos);
  hud.closeModal();
  toast("Back home, on the village green.");
};
$("#interaction").onclick = () => actions.press("interact");
// On phones the quest card folds down to its title row; a tap opens the list.
const phoneLayout = matchMedia("(max-width: 760px), (max-height: 500px)");
function updateQuestToggle() {
  $(".quest-toggle").setAttribute(
    "aria-expanded",
    String(!phoneLayout.matches || $("#game").classList.contains("quest-open")),
  );
}
$(".quest-toggle").onclick = () => {
  if (!phoneLayout.matches) return;
  $("#game").classList.toggle("quest-open");
  updateQuestToggle();
};
phoneLayout.addEventListener("change", updateQuestToggle);
updateQuestToggle();
// A grid search gives point-and-click movement a route around cottages and across the bridge.
// The grid streams in with the open country; a click before then finishes it.
streamer.add({
  x: 0,
  z: 0,
  step: (deadline) => (sampleRouteRows(deadline) ? [] : null),
});
const raycaster = new THREE.Raycaster(),
  mouse = new THREE.Vector2(),
  groundPlane = new THREE.Plane(new THREE.Vector3(0, 1, 0), 0),
  hit = new THREE.Vector3();
// Where a ray meets the ground, a deck or water: intersect a level plane, then
// move the plane to the surface's height under the hit and repeat. Flat ground needs one pass;
// gentle slopes settle within a few.
function pickGround(ray, out) {
  let height = 0;
  for (let i = 0; i < 6; i++) {
    groundPlane.constant = -height;
    if (!ray.intersectPlane(groundPlane, out)) return null;
    const next = world.surfaceHeight(out.x, out.z);
    if (Math.abs(next - height) < 0.005) return out;
    height = next;
  }
  return out;
}
const destination = new THREE.Mesh(
  new THREE.RingGeometry(0.25, 0.29, 32),
  new THREE.MeshBasicMaterial({
    color: "#fff3c8",
    transparent: true,
    opacity: 0.8,
    side: THREE.DoubleSide,
  }),
);
destination.rotation.x = -Math.PI / 2;
destination.visible = false;
scene.add(destination);
// A click or tap on the village view: walk to whoever or whatever is there,
// or to the spot on the ground.
function tapWorld(e) {
  const r = canvas.getBoundingClientRect();
  mouse.set(
    ((e.clientX - r.left) / r.width) * 2 - 1,
    (-(e.clientY - r.top) / r.height) * 2 + 1,
  );
  raycaster.setFromCamera(mouse, camera);
  const target =
    tool === "seeds" || tool === "water"
      ? null
      : interactions.pick(e.clientX - r.left, e.clientY - r.top, r, e.pointerType !== "mouse", camera);
  interactions.pending = target;
  if (target) {
    const { x, z } = target,
      p = visitor.position;
    // Someone standing behind a counter is reached from the nearest open side.
    const sides = Array.from({ length: 8 }, (_, i) => ({
      x: x + Math.cos((i * Math.PI) / 4) * 1.2,
      z: z + Math.sin((i * Math.PI) / 4) * 1.2,
    }))
      .filter((g) => !blocked(g.x, g.z, 0.3))
      .sort((a, b) => Math.hypot(a.x - p.x, a.z - p.z) - Math.hypot(b.x - p.x, b.z - p.z));
    let route = [];
    for (const goal of [{ x, z }, ...sides]) if ((route = findPath(p, goal)).length) break;
    clickPath.splice(0, clickPath.length, ...route);
    destination.position.set(x, world.terrainHeight(x, z) + 0.03, z);
    interactions.scan();
    return;
  }
  if (pickGround(raycaster.ray, hit)) {
    const route = findPath(visitor.position, { x: hit.x, z: hit.z });
    clickPath.splice(0, clickPath.length, ...route);
    if (route.length) {
      destination.position.set(hit.x, world.terrainHeight(hit.x, hit.z) + 0.03, hit.z);
      destination.visible = true;
    }
  }
}
function updateFrustum() {
  const { width: w, height: h } = viewportSize();
  const aspect = w / h;
  overview.fit(aspect);
  firstPersonCamera.aspect = aspect;
  firstPersonCamera.fov = aspect < 0.8 ? 78 : 66;
  firstPersonCamera.updateProjectionMatrix();
}
function resize() {
  const { width, height } = viewportSize();
  renderer.setSize(width, height);
  composer.setSize(width, height);
  updateFrustum();
  interior?.resize();
}
window.addEventListener("resize", () => {
  // Moving to a screen with another density changes the quality's ceiling.
  const q = $("#quality").value;
  if (Math.min(devicePixelRatio, QUALITY_PIXEL_RATIO[q]) !== resolution.ceiling)
    scaler.reset(q);
  resize();
});
setupBrowser({ canvas, onResize: resize, toast });
$("#quality").value = startQuality;
$("#quality").dispatchEvent(new Event("change"));
let frames = 0,
  // How far the picture being drawn stands between the last two steps.
  between = 1,
  duskMix = 0,
  skyTime = 0;
const duskHemi = new THREE.Color("#8dacef"),
  duskSun = new THREE.Color("#ffa572"),
  duskSky = new THREE.Color("#566782"),
  viewFrustum = new THREE.Frustum(),
  shadowFrustum = new THREE.Frustum(),
  animationFrustums = [viewFrustum, shadowFrustum],
  frustumMatrix = new THREE.Matrix4();
// One step of the rules, ending at the clock time `until`.
function step(dt, until) {
  actions.advance(until);
  if (states.inRoom) {
    interior.step(dt);
    return;
  }
  overview.step(dt, motion);
  walk.step(dt);
  if (motion) {
    life.step(dt);
    deer.step(dt, visitor.position);
  }
  activities.step(dt);
  interactions.step();
}
function draw(frame) {
  const { dt, time, alpha } = frame,
    { firstPerson } = states;
  frames++;
  between = alpha;
  if (states.inRoom) {
    // The Drowsy Heron's planting shares its material with the village's, so the
    // village's lamps would light the room wherever their coordinates meet.
    world.lightLanterns(0);
    interior.draw(frame, motion);
    return;
  }
  const p = visitor.pose(alpha, actions.ahead());
  life.player.position.copy(p);
  life.player.rotation.y = p.heading;
  life.setPlayerMotion(visitor.velocity.x, visitor.velocity.z);
  life.update(dt, time, isWalking(visitor), motion);
  if (motion) deer.draw(dt, alpha);
  overview.follow(dt, motion, p, states.started, alpha);
  firstPersonCamera.position.copy(p).y += 1.65;
  firstPersonCamera.rotation.set(p.pitch, p.yaw, 0, "YXZ");
  // Chunks animate while the view or the sun's shadow can see them.
  camera.updateMatrixWorld();
  viewFrustum.setFromProjectionMatrix(
    frustumMatrix.multiplyMatrices(
      camera.projectionMatrix,
      camera.matrixWorldInverse,
    ),
  );
  shadowFrustum.setFromProjectionMatrix(
    frustumMatrix.multiplyMatrices(
      shadowCamera.projectionMatrix,
      shadowCamera.matrixWorldInverse,
    ),
  );
  world.update(motion ? dt : 0, motion ? time : 0, animationFrustums);
  destination.visible = clickPath.length > 0;
  if (destination.visible) {
    destination.scale.setScalar(1 + Math.sin(time * 4) * 0.12);
    destination.material.opacity = 0.5 + Math.sin(time * 3) * 0.2;
  }
  activities.draw(dt, time, p);
  duskMix = THREE.MathUtils.lerp(
    duskMix,
    day === "dusk" ? 1 : 0,
    1 - Math.exp(-dt * 1.5),
  );
  sun.intensity = THREE.MathUtils.lerp(2.4, 0.6, duskMix);
  hemi.intensity = THREE.MathUtils.lerp(1.5, 1.0, duskMix);
  hemi.color.set("#eaf2df").lerp(duskHemi, duskMix);
  sun.color.set("#fff0d6").lerp(duskSun, duskMix);
  scene.background.set("#abc2a1").lerp(duskSky, duskMix);
  scene.fog.color.copy(scene.background);
  if (motion) skyTime += dt;
  sky.update(duskMix, skyTime, scene.fog.color);
  world.placeLanterns?.(
    firstPerson ? p.x : overview.viewTarget.x,
    firstPerson ? p.z : overview.viewTarget.z,
  );
  world.lightLanterns(duskMix);
  renderer.toneMappingExposure = THREE.MathUtils.lerp(1.05, 0.95, duskMix);
  effects.update(dt, motion);
  for (const material of glowMaterials)
    material.emissiveIntensity = THREE.MathUtils.lerp(0.25, 2.0, duskMix);
  playerVisibility.update(camera, !states.has("photo") && !firstPerson);
  world.trees.setDetail(leafDetail());
  world.bushes.setDetail(leafDetail());
  const fineDetail = firstPerson || overviewFineDetail(overview.viewHeight);
  if (firstPerson) world.setDetailFocus(p.x, p.z);
  else world.setOverviewDetail(fineDetail);
  world.trees.setGroundDetail(fineDetail);
  life.setCastShadows(fineDetail);
  deer.setCastShadows(fineDetail);
  streamer.update(p.x, p.z, camera);
  sunShadow.fit({ firstPerson, yaw: p.yaw, targetYaw: overview.targetYaw });
  scene.updateMatrixWorld();
  renderer.info.reset();
  // RenderPass draws into readBuffer; water resolves refraction from that pass.
  if (overrides.water ?? true)
    world.water.render(renderer, camera, {
      dt,
      dusk: duskMix,
      sun,
      target: composer.readBuffer,
    });
  // Shrubs cast with their coarse leaves.
  sunShadow.draw(renderer, world.bushes.shadowLevel);
  composer.render();
  if (frames === 3) $("#loading").classList.add("loaded");
  // Every region's builder, the open country's included, loads once the
  // village is on screen.
  if (frames >= 3 && !openCountryRequested) {
    openCountryRequested = true;
    for (const region of regions)
      if (region.stream)
        streamer.load(
          region.id,
          region
            .stream(THREE, world, { life, visitor, dusk: () => duskMix, between: () => between })
            .then(({ jobs, ...loaded }) => {
              activities.regionLoaded[region.id]?.(loaded);
              return jobs;
            }),
        );
  }
}
updateUI();
// What is here by now, and what joins later. The streamer compiles its pieces
// before they join, so it gives them the lamps' light itself.
function join(object) {
  world.lightByLamps(object);
  sunShadow.prepare(object);
}
join(scene);
scene.addEventListener("childadded", ({ child }) => join(child));
const loop = createLoop({ step, draw }),
  timer = new THREE.Timer();
// Time away from the page is not played.
timer.connect(document);
renderer.setAnimationLoop((now) => {
  timer.update(now);
  if (document.hidden) return;
  const seconds = timer.getDelta();
  if (!states.inRoom) scaler.update(now, seconds * 1000);
  loop.advance(seconds, now);
});
window.__willowmere = createDebugApi({
  scene,
  renderer,
  composer,
  bloom,
  sun,
  sky,
  world,
  life,
  deer,
  streamer,
  fishing,
  activities,
  overview,
  sunShadow,
  scaler,
  overrides,
  state,
  colliders,
  glowMaterials,
  firstPersonCamera,
  canvas,
  blocked,
  findPath,
  leafDetail,
  showSky,
  resize,
  quality: () => $("#quality").value,
  visitor,
  clickPath,
  states,
  actions,
  input,
  get camera() {
    return camera;
  },
  get interior() {
    return interior;
  },
});
const startRoom = new URLSearchParams(location.search).get("interior");
if (startRoom) enterInterior(startRoom);
