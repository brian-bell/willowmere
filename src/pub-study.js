import * as T from "three/webgpu";
import { OrbitControls } from "three/addons/controls/OrbitControls.js";
import { RoomEnvironment } from "three/addons/environments/RoomEnvironment.js";
import { createInteriorWalker } from "./interior-movement.js";
import { createRenderer } from "./render/renderer.js";
import { createRoomPicture } from "./render/room-picture.js";
import { tslRoomShading } from "./render/room-shading.js";
import { createTrees } from "./trees.js";
import { PUB_CUTAWAYS, PUB_SUMMARY, PUB_VIEWS } from "./content/pub.js";
import { createPub } from "./pub/index.js";
import { PUB, WALK, YARD, floorHeight, groundColliders, insideTheHouse, levelAt, loftColliders } from "./pub/layout.js";
import { planFacts, planPoint, planSvg } from "./pub/plan.js";
import { createPubSetting } from "./pub/setting.js";

const $ = (s) => document.querySelector(s);
const scene = new T.Scene();
const canvas = document.createElement("canvas");
canvas.setAttribute(
  "aria-label",
  "Interactive 3D model of a Tudor pub. Drag to rotate and scroll to zoom.",
);
document.body.prepend(canvas);
// The picture draws the scene into a multisampled target of its own, and only a
// full-screen pass reaches the canvas.
let renderer = await createRenderer(
  { canvas, antialias: false, depth: false },
  {
    onRemade(next) {
      renderer = next;
      return startDrawing();
    },
    onGone(error) {
      console.error("The graphics did not come back", error);
    },
  },
);
let picture;

function lightAllRound() {
  const pmrem = new T.PMREMGenerator(renderer),
    room = new RoomEnvironment();
  scene.environment = pmrem.fromScene(room, 0.04).texture;
  room.dispose();
  pmrem.dispose();
  return scene.environment;
}

const camera = new T.PerspectiveCamera(42, innerWidth / innerHeight, 0.08, 200);
camera.rotation.order = "YXZ";
const controls = new OrbitControls(camera, renderer.domElement);
controls.enableDamping = true;
controls.dampingFactor = 0.08;
controls.minDistance = 0.4;
controls.maxDistance = 58;

const pub = createPub({ shading: tslRoomShading });
scene.add(pub.group);
const setting = createPubSetting(scene, pub.materials.glass, { shading: tslRoomShading });

// A few of the village's own trees, so the building is seen in its world.
const trees = YARD.trees.map(({ x, z, placement }) => {
  const tree = createTrees([placement]);
  tree.group.position.set(x - placement[0], 0, z - placement[1]);
  scene.add(tree.group);
  return tree;
});

// How dusky the day is, and how far indoors the eye is. Both ease.
const state = {
  dusk: 0,
  duskTarget: 0,
  indoors: 0,
  indoorsTarget: 0,
  cutaway: "whole",
  mode: "orbit",
};

function setCutaway(id) {
  state.cutaway = id;
  pub.groups.roof.visible = id === "whole";
  pub.groups.upper.visible = id !== "loft";
  $("#cutaway").value = id;
  setting.refreshShadows();
}

function setViewNote(view) {
  $("#note strong").textContent = view.label;
  $("#note p").textContent = view.note;
}

function setView(id) {
  const view = PUB_VIEWS.find((v) => v.id === id) || PUB_VIEWS[0];
  leaveWalk();
  if (state.cutaway !== "whole") setCutaway("whole");
  camera.position.set(...view.position);
  controls.target.set(...view.target);
  // A tall, narrow screen stands further back to keep the whole front in frame.
  if (view.group === "Outside" && camera.aspect < 1)
    camera.position.sub(controls.target).multiplyScalar(1.7).add(controls.target);
  controls.update();
  $("#view").value = view.id;
  setViewNote(view);
  // Indoors, the orbit may look up into the rafters; outdoors, not below ground.
  controls.maxPolarAngle = view.group === "Outside" ? Math.PI * 0.495 : Math.PI * 0.9;
  syncIndoors(true);
}

function syncIndoors(immediately = false) {
  const inside =
    insideTheHouse(camera.position.x, camera.position.y, camera.position.z) ||
    state.cutaway !== "whole";
  state.indoorsTarget = inside ? 1 : 0;
  if (immediately) state.indoors = state.indoorsTarget;
}

// The cutaways look down from above.
function viewCutaway(id) {
  setCutaway(id);
  leaveWalk();
  if (id === "whole") {
    setView("street");
    return;
  }
  camera.position.set(14, id === "loft" ? 15 : 17.5, 17);
  controls.target.set(0, id === "loft" ? 1 : 3.2, 0.5);
  controls.maxPolarAngle = Math.PI * 0.495;
  controls.update();
  const label = PUB_CUTAWAYS.find((c) => c.id === id).label;
  $("#note strong").textContent = label;
  $("#note p").textContent =
    id === "loft"
      ? "With the upper storey lifted away: the hearth, the long table and the bar's L, as the carpenter set them out."
      : "With the roof lifted away: the well's rail, the cots along the walls and the two four-posters in the gables.";
  syncIndoors(true);
}

// Walking: the village's own interior walker, with the storey's colliders
// swapped in as the stairs carry you between them.
const walkColliders = { ground: groundColliders(), loft: loftColliders() };
const active = [...walkColliders.ground];
const walker = createInteriorWalker({ bounds: WALK.bounds, colliders: active, spawn: WALK.spawn });
const keys = new Set();
let level = "ground";
function useLevel(next) {
  level = next;
  active.length = 0;
  active.push(...walkColliders[next]);
}
function enterWalk() {
  state.mode = "walk";
  controls.enabled = false;
  if (state.cutaway !== "whole") setCutaway("whole");
  useLevel("ground");
  walker.reset();
  $("#walk").setAttribute("aria-pressed", "true");
  $("#walk").textContent = "Stop walking";
  $("#note strong").textContent = "Walk through";
  $("#note p").textContent =
    "The front door stands open. Mind the hearth, climb the stairs by the east wall, and go out through the loft onto the balcony.";
  syncHint();
}
function leaveWalk() {
  if (state.mode !== "walk") return;
  state.mode = "orbit";
  keys.clear();
  controls.enabled = true;
  const look = camera.getWorldDirection(new T.Vector3());
  controls.target.copy(camera.position).addScaledVector(look, 2);
  controls.update();
  $("#walk").setAttribute("aria-pressed", "false");
  $("#walk").textContent = "Walk through";
  syncHint();
}
function syncHint() {
  $("#hint").textContent =
    state.mode === "walk"
      ? "WASD or arrows to walk · drag to look · shift to hurry"
      : "Drag to turn · scroll to look closer · right-drag to pan";
}
addEventListener("keydown", (e) => {
  if (state.mode !== "walk" || e.target.matches?.("select")) return;
  keys.add(e.code);
  if (e.code.startsWith("Arrow") || e.code === "Space") e.preventDefault();
});
addEventListener("keyup", (e) => keys.delete(e.code));
addEventListener("blur", () => keys.clear());
let dragging = false;
canvas.addEventListener("pointerdown", (e) => {
  if (state.mode !== "walk") return;
  dragging = true;
  canvas.setPointerCapture(e.pointerId);
});
canvas.addEventListener("pointerup", () => (dragging = false));
canvas.addEventListener("pointermove", (e) => {
  if (state.mode === "walk" && dragging) walker.look(-e.movementX * 0.0034, -e.movementY * 0.0034);
});
function walkStep(dt) {
  const f = (keys.has("KeyW") || keys.has("ArrowUp") ? 1 : 0) - (keys.has("KeyS") || keys.has("ArrowDown") ? 1 : 0),
    s = (keys.has("KeyD") || keys.has("ArrowRight") ? 1 : 0) - (keys.has("KeyA") || keys.has("ArrowLeft") ? 1 : 0);
  walker.update(dt, f, s, keys.has("ShiftLeft") || keys.has("ShiftRight"));
  const next = levelAt(level, walker.position.x, walker.position.z);
  if (next !== level) useLevel(next);
  camera.position.set(
    walker.position.x,
    floorHeight(level, walker.position.x, walker.position.z) + PUB.eye,
    walker.position.z,
  );
  camera.rotation.set(walker.pitch, walker.yaw, 0);
}

// The page's controls.
function fillSelect(select, items) {
  for (const item of items) {
    const o = document.createElement("option");
    o.value = item.id;
    o.textContent = item.label;
    select.append(o);
  }
}
const groups = ["Outside", "Inside", "Upstairs"];
for (const name of groups) {
  const optgroup = document.createElement("optgroup");
  optgroup.label = name;
  fillSelect(optgroup, PUB_VIEWS.filter((v) => v.group === name));
  $("#view").append(optgroup);
}
fillSelect($("#cutaway"), PUB_CUTAWAYS);
$("#tagline").textContent = PUB_SUMMARY.tagline;
$("#view").onchange = (e) => setView(e.target.value);
$("#cutaway").onchange = (e) => viewCutaway(e.target.value);
$("#light").onclick = (e) => {
  state.duskTarget = state.duskTarget ? 0 : 1;
  e.target.setAttribute("aria-pressed", String(!!state.duskTarget));
  e.target.textContent = state.duskTarget ? "Golden afternoon" : "Blue hour";
};
$("#walk").onclick = () => (state.mode === "walk" ? leaveWalk() : enterWalk());
const plans = $("#plans");
plans.innerHTML = `<h2>Ground floor</h2>${planSvg("ground")}<h2>Loft and gallery</h2>${planSvg("loft")}<dl>${planFacts()
  .map(([k, v]) => `<dt>${k}</dt><dd>${v}</dd>`)
  .join("")}</dl><p style="font-size:12px;line-height:1.5;margin:0">${PUB_SUMMARY.placement}</p>`;
const dots = { ground: plans.querySelectorAll("[data-you]")[0], loft: plans.querySelectorAll("[data-you]")[1] };
$("#plan").onclick = (e) => {
  plans.hidden = !plans.hidden;
  e.target.setAttribute("aria-pressed", String(!plans.hidden));
};

// Contact shade only indoors, where furniture would otherwise float. The
// picture builds its passes again only when what it is asked for changes.
const sizePicture = () =>
  picture.resize({
    width: innerWidth,
    height: innerHeight,
    samples: 4,
    ao: state.indoors > 0.5,
    aoScale: 0.5,
    aoSamples: 12,
    bloom: true,
  });
function resize() {
  renderer.setPixelRatio(Math.min(devicePixelRatio, 1.25));
  renderer.setSize(innerWidth, innerHeight);
  camera.aspect = innerWidth / innerHeight;
  camera.fov = innerWidth < 760 ? 58 : 42;
  camera.updateProjectionMatrix();
  sizePicture();
}
addEventListener("resize", resize);

// Takes up the page's renderer: the first, or one made after a lost context,
// which has lost what was drawn once: the light all round, and both maps. It
// draws once everything in view has compiled, so that no frame waits on it.
async function startDrawing() {
  setting.refreshShadows();
  picture = createRoomPicture(renderer, camera, lightAllRound());
  picture.show(scene);
  resize();
  await picture.compile();
  renderer.setAnimationLoop(frame);
}

const still = matchMedia("(prefers-reduced-motion: reduce)").matches;
let last = performance.now(),
  elapsed = 0;
function frame(now) {
  const dt = Math.min((now - last) / 1000, 0.05);
  last = now;
  if (document.hidden) return;
  if (!still) elapsed += dt;
  const t = elapsed;
  if (state.mode === "walk") walkStep(dt);
  else controls.update();
  syncIndoors();
  const ease = 1 - Math.exp(-dt * 3.5);
  state.dusk += (state.duskTarget - state.dusk) * ease;
  state.indoors += (state.indoorsTarget - state.indoors) * (1 - Math.exp(-dt * 6));
  setting.apply(state.dusk, state.indoors, t, camera.position);
  pub.update(t);
  for (const tree of trees) tree.update(t);
  const dot = dots[level];
  if (state.mode === "walk" && !plans.hidden) {
    const { cx, cy } = planPoint(walker.position.x, walker.position.z);
    dot.setAttribute("cx", cx);
    dot.setAttribute("cy", cy);
    dots[level === "ground" ? "loft" : "ground"].setAttribute("cx", "-20");
  }
  sizePicture();
  picture.draw(1.02);
}

setView(new URLSearchParams(location.search).get("view") || "street");
syncHint();
await startDrawing();
$("#loading").hidden = true;

window.__pubStudy = {
  scene,
  camera,
  get renderer() {
    return renderer;
  },
  controls,
  pub,
  setView,
  setCutaway: viewCutaway,
  setDusk(on) {
    state.duskTarget = state.dusk = on ? 1 : 0;
  },
  walk: {
    place: (pose) => walker.place(pose),
    position: () => ({ ...walker.position, level }),
  },
  diagnostics: () => ({
    ...picture.diagnostics(),
    geometries: renderer.info.memory.geometries,
    textures: renderer.info.memory.textures,
  }),
};
