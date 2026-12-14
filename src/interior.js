import * as T from "three";
import { mix } from "./engine/blend.js";
import { steer } from "./engine/character.js";
import { viewportSize } from "./game/browser.js";
import { EffectComposer } from "three/addons/postprocessing/EffectComposer.js";
import { RenderPass } from "three/addons/postprocessing/RenderPass.js";
import { RoomEnvironment } from "three/addons/environments/RoomEnvironment.js";
import { SoftBloomPass, BloomOutputPass } from "./bloom.js";
import { InteriorAO } from "./interior-ao.js";
import { sceneTargetOptions } from "./scene-target.js";
import { createInteriorWalker } from "./interior-movement.js";
import "./interior.css";

// The walkable interiors share one camera, postprocessing chain and panel. Each
// room (src/rooms.js) is built the first time it opens and supplies its scene,
// lights, walkable layout, the points E answers at, and its own rules and
// picture; `state` and `save` are the visit's progress.

// The eye's height over a room without stairs, and how far the visitor walks
// between footfalls, in metres.
const EYE = 2.45,
  FOOTFALL = 0.75;

/**
 * `states`, `actions`, `input` and `events` are the game's own (src/engine/).
 * `onExit()` leaves for the village.
 */
export function createInterior({
  renderer,
  states,
  actions,
  input,
  events,
  state,
  onExit,
}) {
  const rooms = new Map();
  let room = null,
    walker = null;
  const canvas = renderer.domElement;
  const camera = new T.PerspectiveCamera(
    66,
    innerWidth / innerHeight,
    0.06,
    60,
  );
  camera.rotation.order = "YXZ";
  const pmrem = new T.PMREMGenerator(renderer);
  const environment = new RoomEnvironment();
  // Three lowers this room by 3.5 m, which brings its ceiling lamps nearer and
  // over-lights ours: their colours are tuned to the room standing at zero.
  environment.position.y = 0;
  const environmentTarget = pmrem.fromScene(environment, 0.04);
  environment.dispose();
  pmrem.dispose();
  // Every room's shadowing lights are fixed and almost everything they light
  // is merged static geometry. Their maps refresh in turn a few times a
  // second for the slow movers (the bakery's cat and star mobile), instead of
  // re-rendering the room once per light every frame.
  let shadowLights = [];
  let shadowClock = 0,
    shadowTurn = 0,
    shadowMotion = true;
  function refreshShadows() {
    for (const light of shadowLights) light.shadow.needsUpdate = true;
    shadowClock = 0;
  }
  // A lost WebGL context takes every map's contents with it.
  canvas.addEventListener("webglcontextrestored", refreshShadows);
  const save = () => {
    events.emit("quest");
    events.emit("save");
  };
  const hear = (sound) => events.emit("sound", { cue: sound ?? "chime" });
  function openRoom(id, create) {
    if (!rooms.has(id)) {
      const built = create({ state, save });
      built.id = id;
      built.scene.matrixWorldAutoUpdate = false;
      built.scene.environment = environmentTarget.texture;
      built.scene.environmentIntensity = built.environmentIntensity ?? 0.24;
      for (const light of built.shadowLights) light.shadow.autoUpdate = false;
      rooms.set(id, { room: built, walker: createInteriorWalker(built.layout) });
    }
    ({ room, walker } = rooms.get(id));
    shadowLights = room.shadowLights;
    renderPass.scene = room.scene;
    ao.scene = room.scene;
  }
  const renderTarget = new T.WebGLRenderTarget(innerWidth, innerHeight, {
    samples: 2,
    ...sceneTargetOptions(renderer, 4),
  });
  const composer = new EffectComposer(renderer, renderTarget);
  const renderPass = new RenderPass(new T.Scene(), camera);
  composer.addPass(renderPass);
  const ao = new InteriorAO(renderPass.scene, camera, innerWidth, innerHeight, 12);
  ao.kernelRadius = 0.35;
  ao.minDistance = 0.001;
  ao.maxDistance = 0.035;
  composer.addPass(ao);
  const bloom = new SoftBloomPass(0.13, 0.4, 1.3);
  composer.addPass(bloom);
  composer.addPass(new BloomOutputPass(bloom));

  const panel = document.createElement("section");
  panel.id = "bakery-view";
  panel.setAttribute("aria-label", "Inside The Daily Loaf");
  panel.innerHTML = `
    <nav class="bakery-actions" aria-label="Room controls">
      <button id="bakery-look" aria-pressed="false">Free look <span aria-hidden="true">⌖</span></button>
      <button id="bakery-menu" aria-label="Pause your visit">Pause <kbd>Esc</kbd></button>
    </nav>
    <div class="bakery-crosshair" aria-hidden="true"><i></i></div>
    <button id="bakery-interact" hidden><kbd>E</kbd><span></span></button>
    <div id="bakery-note" role="status" hidden><span></span><p></p></div>
    <div class="bakery-touch" role="group">
      <button data-walk="forward" aria-label="Walk forward">↑</button>
      <button data-walk="left" aria-label="Step left">←</button>
      <button data-walk="back" aria-label="Walk backward">↓</button>
      <button data-walk="right" aria-label="Step right">→</button>
    </div>
    <button class="bakery-photo-return" hidden>Return to your visit <kbd>P</kbd></button>
    <dialog id="bakery-pause" aria-labelledby="bakery-pause-title">
      <span class="bakery-eyebrow">A MOMENT TO YOURSELF</span><h2 id="bakery-pause-title">Stay a little longer.</h2>
      <p class="desktop-only">Walk with WASD. Drag to look around, or turn with ← and →. Press E near something that catches your eye.</p><p class="touch-only">Hold the lower left of the screen and lean your thumb to walk, or to the rim to hurry. Drag anywhere else to look around, and tap the button that appears near something that catches your eye.</p>
      <button id="bakery-resume">Keep wandering <span>→</span></button>
      <div class="bakery-pause-options"><button id="bakery-light" aria-pressed="false">After hours</button><button id="bakery-photo" aria-pressed="false">Photo <kbd>P</kbd></button></div>
      <button id="bakery-exit">Return to the village</button>
    </dialog>
  `;
  document.querySelector("#game").append(panel);
  const $ = (selector) => panel.querySelector(selector);
  const pauseDialog = $("#bakery-pause");
  const prompt = $("#bakery-interact");
  let night = false,
    nearest = null,
    noteRemaining = 0,
    moving = false,
    lastFootfall = 0,
    bob = 0;
  // The eye's height now and the step before, in a room with stairs.
  let eye = EYE,
    eyeBefore = EYE;
  const seenFrom = new T.Vector3();
  const focusCanvas = () => canvas.focus({ preventScroll: true });
  function setPaused(value) {
    if (value) {
      if (states.open("pause")) pauseDialog.showModal();
    } else {
      pauseDialog.close();
      states.close("pause");
      focusCanvas();
    }
  }
  // However it closed. The event comes late, when the visitor may have left.
  pauseDialog.addEventListener("close", () => {
    if (!states.inRoom || pauseDialog.open) return;
    states.close("pause");
    focusCanvas();
  });
  pauseDialog.addEventListener("cancel", (e) => {
    e.preventDefault();
    setPaused(false);
  });
  function setPhoto(value) {
    if (value) {
      setPaused(false);
      states.open("photo");
    } else states.close("photo");
    panel.classList.toggle("is-photo", value);
    $(".bakery-photo-return").hidden = !value;
    $("#bakery-photo").setAttribute("aria-pressed", String(value));
  }
  function showNote(title, message) {
    $("#bakery-note span").textContent = title;
    $("#bakery-note p").textContent = message;
    $("#bakery-note").hidden = false;
    noteRemaining = 8;
  }
  const eyeHeight = () => room.eyeAt?.(walker) ?? EYE;
  function scanNearby() {
    const p = walker.position;
    let best = null,
      score = Infinity;
    for (const point of room.points) {
      if (point.available && !point.available()) continue;
      const dx = point.x - p.x,
        dz = point.z - p.z,
        distance = Math.hypot(dx, dz);
      const dy = point.y - eyeHeight();
      const facing =
        ((-Math.sin(walker.yaw) * dx - Math.cos(walker.yaw) * dz) *
          Math.cos(walker.pitch) +
          Math.sin(walker.pitch) * dy) /
        Math.max(Math.hypot(distance, dy), 0.001);
      if (distance > point.range || facing < 0.48) continue;
      // Reject interactions through another fixture, allowing the final approach
      // to the target's own surface (counter, table, bench or oven).
      let occluded = false;
      for (let d = 0.15; d < distance - 0.95; d += 0.15) {
        if (
          walker.blocked(
            p.x + (dx * d) / distance,
            p.z + (dz * d) / distance,
            0.02,
          )
        ) {
          occluded = true;
          break;
        }
      }
      // A fallback point (Rosewood's ball throw, which is always in front of
      // the visitor) answers only when nothing else does.
      const value = distance + (1 - facing) + (point.fallback ? 100 : 0);
      if (!occluded && value < score) {
        best = point;
        score = value;
      }
    }
    nearest = best;
    prompt.hidden = !best || !states.clear;
    if (best) prompt.querySelector("span").textContent = best.label;
    panel.classList.toggle("can-interact", !prompt.hidden);
  }
  function interact() {
    scanNearby();
    if (!nearest) return;
    if (nearest.id === "door") {
      onExit();
      return;
    }
    // A room answers its own activities; a plain point shows its note.
    const result = room.interact?.(nearest) ?? nearest;
    if (result.night !== undefined) setNight(result.night);
    if (result.title) showNote(result.title, result.text);
    hear(result.sound);
  }
  async function captureMouse() {
    try {
      await input.toggleLock();
    } catch {
      showNote(
        "LOOK AROUND",
        "Drag anywhere in the room to look around. Free look is unavailable in this browser.",
      );
    }
  }
  input.onLock((locked) => {
    panel.classList.toggle("mouse-captured", locked);
    $("#bakery-look").setAttribute("aria-pressed", String(locked));
  });
  for (const button of panel.querySelectorAll("[data-walk]"))
    input.holdButton(button, button.dataset.walk);
  $("#bakery-menu").onclick = () => setPaused(true);
  $("#bakery-resume").onclick = () => setPaused(false);
  $("#bakery-look").onclick = captureMouse;
  $("#bakery-interact").onclick = () => actions.press("interact");
  $("#bakery-exit").onclick = onExit;
  $("#bakery-photo").onclick = () => setPhoto(true);
  $(".bakery-photo-return").onclick = () => setPhoto(false);
  function setNight(value) {
    night = room.night = value;
    room.setNight(night);
    $("#bakery-light").textContent = room.nightLabels[night ? 1 : 0];
    $("#bakery-light").setAttribute("aria-pressed", String(night));
  }
  $("#bakery-light").onclick = () => setNight(!night);
  panel.hidden = true;
  // The way the visitor looks, the turns no step has taken up yet included.
  const looking = () => {
    const { yaw, pitch } = walker.pose(1, actions.ahead());
    return { yaw, pitch };
  };
  // Benchmark overrides for attributing render cost; empty in normal play.
  const overrides = {};

  return {
    /** Opens a room; `create` is its builder, from src/rooms.js. */
    enter(id, create) {
      openRoom(id, create);
      night = !!room.night;
      panel.setAttribute("aria-label", room.ariaLabel);
      $(".bakery-touch").setAttribute("aria-label", room.touchLabel);
      $("#bakery-menu").setAttribute("aria-label", room.pauseLabel);
      $("#bakery-light").textContent = room.nightLabels[night ? 1 : 0];
      $("#bakery-light").setAttribute("aria-pressed", String(night));
      room.enter?.();
      panel.hidden = false;
      walker.reset();
      eye = eyeBefore = eyeHeight();
      bob = 0;
      lastFootfall = 0;
      nearest = null;
      noteRemaining = 0;
      $("#bakery-note").hidden = true;
      document.querySelector("#game").classList.add("in-bakery");
      canvas.setAttribute(
        "aria-label",
        `${room.ariaLabel}. WASD to walk, drag to look, arrow keys to turn, E to interact, Escape to pause.`,
      );
      this.resize();
      focusCanvas();
    },
    exit() {
      room.leave?.();
      setPaused(false);
      setPhoto(false);
      panel.hidden = true;
      document.querySelector("#game").classList.remove("in-bakery");
    },
    interact,
    /** Escape: out of the photo, or into the pause menu and back. */
    cancel() {
      if (states.has("photo")) setPhoto(false);
      else setPaused(!states.has("pause"));
    },
    togglePhoto: () => setPhoto(!states.has("photo")),
    /** Stops the feet. */
    stop: () => walker?.stop(),
    resize() {
      const { width, height } = viewportSize();
      camera.aspect = width / height;
      camera.fov = camera.aspect < 0.8 ? 78 : 66;
      camera.updateProjectionMatrix();
      const quality = document.querySelector("#quality").value;
      ao.enabled = overrides.ao ?? quality !== "performance";
      bloom.enabled = overrides.bloom ?? quality !== "performance";
      ao.resolutionScale = overrides.aoScale ?? 0.5;
      ao.setKernelSize(overrides.aoSamples ?? 12);
      if (!room) return;
      const shadowSize =
        overrides.sunShadow ?? (quality === "high" ? 2048 : 1024);
      if (room.sun.shadow.mapSize.x !== shadowSize) {
        room.sun.shadow.mapSize.setScalar(shadowSize);
        room.sun.shadow.map?.dispose();
        room.sun.shadow.map = null;
      }
      if (room.windowLight)
        room.windowLight.castShadow = overrides.windowShadow ?? true;
      for (const light of shadowLights)
        light.shadow.autoUpdate = overrides.shadowRefresh === 0;
      refreshShadows();
      // 2x MSAA slightly steps curved edges at these ratios; high keeps 4x.
      const samples = overrides.samples ?? (quality === "high" ? 4 : 2);
      for (const target of [composer.renderTarget1, composer.renderTarget2])
        if (target.samples !== samples) {
          target.samples = samples;
          target.dispose();
        }
      // The village sets its quality's full pixel ratio while the bakery is open.
      composer.setPixelRatio(overrides.pixelRatio ?? renderer.getPixelRatio());
      composer.setSize(width, height);
    },
    place(pose) {
      if (!room) return;
      walker.place(pose);
      room.place?.(pose);
      eye = eyeBefore = eyeHeight();
    },
    tune(settings) {
      for (const [key, value] of Object.entries(settings))
        if (value == null) delete overrides[key];
        else overrides[key] = value;
      this.resize();
      return this.diagnostics().render;
    },
    /** One step of the room's rules: the visitor's feet, then whatever they set off. */
    step(dt) {
      walker.mark();
      moving = steer(walker, actions, dt) > 0.0001;
      room.step?.(dt, walker);
      eyeBefore = eye;
      eye = eyeHeight();
      if (walker.distance - lastFootfall > FOOTFALL) {
        hear("step");
        lastFootfall = walker.distance;
      }
      if (noteRemaining > 0 && !states.has("pause")) {
        noteRemaining -= dt;
        if (noteRemaining <= 0) $("#bakery-note").hidden = true;
      }
      // Things that happen on their own (Bark bringing the ball back) speak too.
      const note = room.takeNote?.();
      if (note) {
        if (note.title) showNote(note.title, note.text);
        hear(note.sound);
      }
      scanNearby();
    },
    /** Draws the room `alpha` of the way between the last two steps. */
    draw({ alpha, dt, time }, motion) {
      const pose = walker.pose(alpha, actions.ahead()),
        bobTarget = motion && moving ? Math.sin(pose.distance * 8) * 0.016 : 0;
      bob = T.MathUtils.lerp(bob, bobTarget, 1 - Math.exp(-dt * 12));
      seenFrom.set(pose.x, mix(eyeBefore, eye, alpha), pose.z);
      camera.position.copy(seenFrom).y += bob;
      camera.rotation.set(pose.pitch, pose.yaw, 0, "YXZ");
      shadowClock += dt;
      if (motion !== shadowMotion) {
        // Reduced motion poses the cat and mobile at rest; capture that once.
        shadowMotion = motion;
        refreshShadows();
      } else if (
        motion &&
        !room.staticShadows &&
        shadowClock > (overrides.shadowRefresh ?? 0.125)
      ) {
        shadowLights[shadowTurn].shadow.needsUpdate = true;
        shadowTurn = (shadowTurn + 1) % shadowLights.length;
        shadowClock = 0;
      }
      room.update(time, motion, { dt, alpha, eye: seenFrom });
      room.scene.updateMatrixWorld();
      renderer.toneMappingExposure = room.exposure ?? 1.05;
      renderer.info.reset();
      composer.render();
    },
    diagnostics: () => ({
      active: states.inRoom,
      room: room?.id ?? null,
      mode: "first-person",
      position: walker ? { ...walker.position } : null,
      ...(walker && looking()),
      nearest: nearest?.id || null,
      paused: states.has("pause"),
      night,
      photo: states.inRoom && states.has("photo"),
      pointerLocked: input.locked,
      drawCalls: renderer.info.render.calls,
      triangles: renderer.info.render.triangles,
      programs: renderer.info.programs?.length ?? 0,
      render: {
        pixelRatio: composer._pixelRatio,
        width: composer.renderTarget1.width,
        height: composer.renderTarget1.height,
        samples: composer.renderTarget1.samples,
        ao: ao.enabled,
        aoWidth: ao.width,
        aoSamples: ao.kernel.length,
        bloom: bloom.enabled,
        sunShadow: room?.sun.shadow.mapSize.x,
        shadowAutoUpdate: room?.sun.shadow.autoUpdate,
      },
      ...room?.diagnostics?.(),
    }),
  };
}
