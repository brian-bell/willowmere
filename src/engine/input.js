// The keyboard and pointer adapters: they turn the browser's events into
// actions (actions.js) and into pointer moves on the canvas. Fingers have their
// own adapter in src/game/touch-controls.js, which takes the canvas over while
// touch mode is on.

// Radians the head turns for each CSS pixel: dragged, and with the pointer
// locked, where the hand travels further.
const DRAG_LOOK = 0.0035,
  // Escape frees a locked pointer before the page hears the key, so a press
  // this soon after, in milliseconds, was the one that freed it.
  FREED_BY_ESCAPE = 250;

/**
 * `lockedLook()` is the locked pointer's rate of turn where the visit stands.
 * `onPress()` runs when the pointer goes down on the canvas, before what it
 * means is worked out; `onTap(event)` when it pressed a point on the map, and
 * `onZoom(pixels)` when the wheel turns over it. `onLetGo()` runs when the window loses
 * the player's attention and everything held must be let go.
 */
export function createInput({
  canvas,
  actions,
  states,
  touchMode,
  lockedLook = () => DRAG_LOOK,
  onPress,
  onTap,
  onZoom,
  onLetGo,
}) {
  const lockListeners = [];
  let dragging = null,
    // When the browser freed the pointer, and whether the game asked for it.
    freedAt = -Infinity,
    letting = false;
  const locked = () => document.pointerLockElement === canvas;
  function unlock() {
    letting = true;
    document.exitPointerLock();
  }

  window.addEventListener("keydown", (e) => {
    // A browser shortcut is the browser's, and typing is the field's.
    if (e.ctrlKey || e.metaKey || e.altKey) return;
    if (e.target.matches?.("input,select,textarea")) return;
    // A button reached with the keyboard is pressed with it.
    if ([" ", "Enter"].includes(e.key) && e.target.closest?.("button,a")?.matches(":focus-visible")) return;
    if (e.key === "Escape" && (locked() || performance.now() - freedAt < FREED_BY_ESCAPE)) {
      if (locked()) unlock();
      e.preventDefault();
      return;
    }
    if (actions.keyDown(e.key, e.timeStamp, e.repeat)) e.preventDefault();
  });
  window.addEventListener("keyup", (e) => actions.keyUp(e.key, e.timeStamp));
  window.addEventListener("blur", onLetGo);
  document.addEventListener("visibilitychange", () => document.hidden && onLetGo());

  document.addEventListener("pointerlockchange", () => {
    if (!locked()) {
      if (!letting) freedAt = performance.now();
      letting = false;
      onLetGo();
    }
    for (const listener of lockListeners) listener(locked());
  });

  canvas.addEventListener("pointerdown", (e) => {
    if (touchMode() || e.button !== 0) return;
    if (!states.accepts("look") && !states.accepts("point")) return;
    // Touch screens have no P or Escape key, so a tap ends the village's photo mode.
    if (states.has("photo") && !states.inRoom && e.pointerType !== "mouse") {
      actions.press("photo");
      return;
    }
    onPress(e);
    if (locked()) actions.press("interact");
    else if (states.accepts("point")) onTap(e);
    else if (!dragging) {
      dragging = { id: e.pointerId, x: e.clientX, y: e.clientY };
      canvas.setPointerCapture(e.pointerId);
    }
  });
  document.addEventListener("pointermove", (e) => {
    if (locked()) {
      const rate = lockedLook();
      actions.turnHead(-e.movementX * rate, -e.movementY * rate, e.timeStamp);
    } else if (dragging?.id === e.pointerId) {
      actions.turnHead(
        -(e.clientX - dragging.x) * DRAG_LOOK,
        -(e.clientY - dragging.y) * DRAG_LOOK,
        e.timeStamp,
      );
      dragging.x = e.clientX;
      dragging.y = e.clientY;
    }
  });
  for (const type of ["pointerup", "pointercancel", "lostpointercapture"])
    canvas.addEventListener(type, (e) => {
      if (dragging?.id === e.pointerId) dragging = null;
    });
  canvas.addEventListener(
    "wheel",
    (e) => {
      if (!states.accepts("zoom")) return;
      e.preventDefault();
      onZoom(e.deltaY);
    },
    { passive: false },
  );

  return {
    get locked() {
      return locked();
    },
    /** Runs with whether the pointer is locked, each time that changes. */
    onLock(listener) {
      lockListeners.push(listener);
    },
    /** Locks the pointer to look around freely, or frees it; throws where it cannot. */
    async toggleLock() {
      if (locked()) {
        unlock();
        return;
      }
      if (!canvas.requestPointerLock) throw new Error("Pointer lock unavailable");
      await canvas.requestPointerLock();
    },
    /** A button that holds an action down while it is pressed. */
    holdButton(button, action) {
      button.addEventListener("pointerdown", (e) => {
        e.preventDefault();
        if (actions.hold(`pointer ${e.pointerId}`, action, e.timeStamp)) button.setPointerCapture(e.pointerId);
      });
      for (const type of ["pointerup", "pointercancel", "lostpointercapture"])
        button.addEventListener(type, (e) => actions.letGo(`pointer ${e.pointerId}`, e.timeStamp));
    },
    /** Frees the pointer and ends a drag. */
    release() {
      if (dragging && canvas.hasPointerCapture(dragging.id)) canvas.releasePointerCapture(dragging.id);
      dragging = null;
      if (locked()) unlock();
    },
  };
}
