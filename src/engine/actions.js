// @ts-check
import { stickSpeed } from "../game/touch.js";

// What the player asks for, whichever device asks. The adapters (input.js for
// keys and the pointer, src/game/touch-controls.js for fingers) feed it, the
// state machine says which actions count now, and the game reads actions, never
// keys.
//
// Held actions, the thumbstick and turns of the head wait in a queue with the
// time they happened, and the step that covers that time takes them up. A slow
// frame then runs its steps on the input each one really had, and the same
// input walks the same way at any frame rate. Presses are answered at once:
// they act on the world the player was looking at.

/**
 * The actions each key asks for; the first one accepted where the visit
 * stands is the one it means.
 * @type {Record<string, string[]>}
 */
export const KEYS = {
  w: ["forward"],
  arrowup: ["forward"],
  s: ["back"],
  arrowdown: ["back"],
  a: ["left"],
  d: ["right"],
  arrowleft: ["turnLeft", "left"],
  arrowright: ["turnRight", "right"],
  pageup: ["lookUp"],
  pagedown: ["lookDown"],
  shift: ["run"],
  e: ["interact"],
  " ": ["interact"],
  v: ["view"],
  j: ["journal"],
  p: ["photo"],
  escape: ["cancel"],
  1: ["hand"],
  2: ["flowers"],
  3: ["seeds"],
  4: ["water"],
};

const HELD = new Set([
  "forward",
  "back",
  "left",
  "right",
  "turnLeft",
  "turnRight",
  "lookUp",
  "lookDown",
  "run",
]);
/** The held actions that set the visitor walking. */
export const WALKING = new Set(["forward", "back", "left", "right", "turnLeft", "turnRight"]);

/**
 * @typedef {object} Walking
 * @property {number} right  across the screen, or to the visitor's right at eye level: -1 to 1
 * @property {number} down  down the screen, or backward at eye level: -1 to 1
 * @property {number} lean  how far a thumb leans on the stick, or 0 for keys
 * @property {boolean} run
 */

/**
 * `accepts(action)` is the state machine's answer. Times are in milliseconds
 * on the clock of `event.timeStamp`.
 * @param {{ accepts: (action: string) => boolean }} options
 */
export function createActions({ accepts }) {
  /** @type {Map<string, () => void>} */
  const answers = new Map();
  /** @type {((action: string) => void)[]} */
  const onWalking = [];
  // What each key, button or finger holds down.
  /** @type {Map<string, string>} */
  const holds = new Map();
  /** @type {{ time: number, source: string, hold?: string | null, stick?: { x: number, y: number }, look?: { yaw: number, pitch: number } }[]} */
  let queue = [];
  let stick = { x: 0, y: 0 },
    look = { yaw: 0, pitch: 0 };

  /** @param {string} action */
  function press(action) {
    if (!accepts(action)) return false;
    answers.get(action)?.();
    return true;
  }
  /**
   * A key, button or finger takes hold of an action until `letGo(source)`.
   * @param {string} source @param {string} action @param {number} time
   */
  function hold(source, action, time) {
    if (!accepts(action)) return false;
    queue.push({ time, source, hold: action });
    if (WALKING.has(action)) for (const listener of onWalking) listener(action);
    return true;
  }
  /** @param {string} source @param {number} time */
  function letGo(source, time) {
    queue.push({ time, source, hold: null });
  }
  /** @param {string} action */
  function held(action) {
    if (!accepts(action)) return 0;
    for (const one of holds.values()) if (one === action) return 1;
    return 0;
  }

  return {
    /** `answer()` runs when `action` is pressed and accepted. */
    on(/** @type {string} */ action, /** @type {() => void} */ answer) {
      answers.set(action, answer);
    },
    /** Runs when a held action that walks or turns begins. */
    whenWalking(/** @type {(action: string) => void} */ listener) {
      onWalking.push(listener);
    },
    press,
    hold,
    letGo,
    /** A key went down; true when it means something here. */
    keyDown(/** @type {string} */ key, /** @type {number} */ time, repeat = false) {
      const name = key.toLowerCase(),
        action = KEYS[name]?.find(accepts);
      if (!action) return false;
      if (HELD.has(action)) return hold(name, action, time);
      return repeat || press(action);
    },
    keyUp(/** @type {string} */ key, /** @type {number} */ time) {
      const name = key.toLowerCase();
      if (KEYS[name]) letGo(name, time);
    },
    /** The thumbstick's deflection from `stickVector`: x right, y down. */
    setStick(/** @type {number} */ x, /** @type {number} */ y, /** @type {number} */ time) {
      queue.push({ time, source: "stick", stick: { x, y } });
    },
    /** Turns the head by a pointer's movement, in radians. */
    turnHead(/** @type {number} */ yaw, /** @type {number} */ pitch, /** @type {number} */ time) {
      if (accepts("look")) queue.push({ time, source: "look", look: { yaw, pitch } });
    },
    /** Takes up what happened before the clock time `until`, for the step that ends then. */
    advance(/** @type {number} */ until) {
      look = { yaw: 0, pitch: 0 };
      const later = [],
        // A tap shorter than a step still counts for one: what took hold in
        // this step lets go in the next.
        fresh = new Set(),
        waiting = new Set();
      for (const event of queue) {
        const { source } = event;
        if (event.time > until + 1e-6 || waiting.has(source) || (event.hold === null && fresh.has(source))) {
          waiting.add(source);
          later.push(event);
        } else if (event.look) {
          look.yaw += event.look.yaw;
          look.pitch += event.look.pitch;
        } else if (event.stick) stick = event.stick;
        else if (event.hold) {
          if (holds.get(source) !== event.hold) fresh.add(source);
          holds.set(source, event.hold);
        } else holds.delete(source);
      }
      queue = later;
    },
    /** What the keys and the thumbstick ask of the feet this step. @returns {Walking} */
    walking() {
      const run = !!held("run"),
        lean = accepts("stick") ? Math.hypot(stick.x, stick.y) : 0;
      if (lean > 0) return { right: stick.x / lean, down: stick.y / lean, lean, run };
      const right = held("right") - held("left"),
        down = held("back") - held("forward"),
        length = Math.hypot(right, down) || 1;
      return { right: right / length, down: down / length, lean: 0, run };
    },
    /** What this step turns the head by: keys as a rate from -1 to 1, a pointer in radians. */
    turning: () => ({
      yaw: held("turnLeft") - held("turnRight"),
      pitch: held("lookUp") - held("lookDown"),
      look,
    }),
    /**
     * The turns of the head no step has taken up yet. The picture adds them, so
     * the view answers the pointer in the same frame.
     */
    ahead() {
      let yaw = 0,
        pitch = 0;
      for (const event of queue)
        if (event.look) {
          yaw += event.look.yaw;
          pitch += event.look.pitch;
        }
      return { yaw, pitch };
    },
    /** Lets go of everything, as when a dialog opens or the window loses focus. */
    release() {
      holds.clear();
      queue = [];
      stick = { x: 0, y: 0 };
      look = { yaw: 0, pitch: 0 };
    },
  };
}

/**
 * The speed a step asks for: a thumb walks as far as it leans and runs at the
 * stick's rim, and a key runs while the run key is down.
 * @param {Walking} walking @param {number} walk @param {number} run
 */
export const paceOf = (walking, walk, run) =>
  walking.lean > 0 ? stickSpeed(walking.lean, walk, run) : walking.run ? run : walk;
