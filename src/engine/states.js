// @ts-check
// Where the visit stands, and what it listens to there. One place at a time
// (the title, the village, a room, or the door between them while a room
// loads), with overlays on top of it, the newest of which has the input.
//
//   title ── begin ──▶ village ── knock ──▶ door ── enter ──▶ room
//                         ▲                  │ turnAway         │ leave
//                         └──────────────────┴──────────────────┘
//
// The village is seen from above or at eye level; the view stays as it was
// left while the visitor is in a room. A change that cannot happen from here
// returns false and leaves everything as it was.

/** @typedef {"title" | "village" | "door" | "room"} Place */
/** @typedef {"overview" | "firstPerson"} View */
/** @typedef {"dialogue" | "journal" | "pause" | "photo"} Overlay */
/**
 * @typedef {"begin" | "view" | "knock" | "enter" | "turnAway" | "leave" | "open" | "close"} Change
 */

const WALK = ["forward", "back", "left", "right", "run", "interact", "photo", "cancel"],
  // Turning the head by key, pointer or thumb, and walking by thumb.
  EYES = ["turnLeft", "turnRight", "lookUp", "lookDown", "look", "stick"],
  VILLAGE = ["view", "journal", "hand", "flowers", "seeds", "water"];

/**
 * What each view or place accepts (the actions are in actions.js).
 * @type {Record<View | "door" | "room", Set<string>>}
 */
const ACCEPTS = {
  overview: new Set([...WALK, ...VILLAGE, "point", "zoom"]),
  firstPerson: new Set([...WALK, ...VILLAGE, ...EYES]),
  room: new Set([...WALK, ...EYES]),
  door: new Set(),
};

/**
 * What an overlay accepts itself, and what it leaves to whatever is under it.
 * A photo hides the thumbstick with the rest of the interface.
 * @type {Record<Overlay, { takes: string[], passes: (action: string) => boolean }>}
 */
const OVERLAYS = {
  dialogue: { takes: ["interact", "cancel"], passes: (action) => action === "zoom" },
  journal: { takes: ["cancel"], passes: () => false },
  pause: { takes: ["cancel"], passes: () => false },
  photo: { takes: ["photo", "cancel"], passes: (action) => action !== "stick" },
};

/** @param {{ started?: boolean, view?: View }} [options] */
export function createStates({ started = false, view = "overview" } = {}) {
  /** @type {Place} */
  let place = started ? "village" : "title";
  /** @type {string | null} */
  let room = null;
  /** @type {Overlay[]} */
  const overlays = [];
  /** @type {Set<(change: Change, what?: string) => void>} */
  const listeners = new Set();
  const outdoors = () => place === "title" || place === "village";
  /** @param {Change} change @param {string} [what] */
  function changed(change, what) {
    for (const listener of [...listeners]) listener(change, what);
    return true;
  }
  return {
    get place() {
      return place;
    },
    get view() {
      return view;
    },
    /** The room the visitor is in or at the door of. */
    get room() {
      return room;
    },
    /** True once the visit has begun. */
    get started() {
      return place !== "title";
    },
    /** True at the village's eye level, whatever is on top of it. */
    get firstPerson() {
      return view === "firstPerson";
    },
    get inRoom() {
      return place === "room";
    },
    /** True while a room is open or opening. */
    get indoors() {
      return place === "room" || place === "door";
    },
    /** What has the input: the newest overlay, else the place, the village by its view. */
    get name() {
      return overlays.at(-1) ?? (place === "village" ? view : place);
    },
    /** @param {Overlay} overlay */
    has: (overlay) => overlays.includes(overlay),
    /** True when nothing is on top of the place. */
    get clear() {
      return !overlays.length;
    },
    /** Whether an action does anything here. */
    accepts(/** @type {string} */ action) {
      for (let i = overlays.length - 1; i >= 0; i--) {
        const { takes, passes } = OVERLAYS[overlays[i]];
        // A room's pause menu offers the photo; P goes to it from there too.
        if (takes.includes(action) || (overlays[i] === "pause" && place === "room" && action === "photo"))
          return true;
        if (!passes(action)) return false;
      }
      return ACCEPTS[outdoors() ? view : /** @type {"door" | "room"} */ (place)].has(action);
    },
    /** The visit begins: the title gives way to the village. */
    begin() {
      if (place !== "title") return false;
      place = "village";
      return changed("begin");
    },
    /** @param {View} next */
    setView(next) {
      if (!outdoors() || next === view) return false;
      view = next;
      return changed("view", next);
    },
    /** Someone is at a room's door while it loads; nothing is on top of the village then. */
    knock(/** @type {string} */ id) {
      if (place !== "village" || overlays.length) return false;
      place = "door";
      room = id;
      return changed("knock", id);
    },
    /** The room is ready. */
    enter() {
      if (place !== "door") return false;
      place = "room";
      return changed("enter", room);
    },
    /** The room could not open. */
    turnAway() {
      if (place !== "door") return false;
      place = "village";
      room = null;
      return changed("turnAway");
    },
    /** Back out to the village, leaving anything open in the room behind. */
    leave() {
      if (place !== "room") return false;
      place = "village";
      room = null;
      overlays.length = 0;
      return changed("leave");
    },
    /**
     * Puts an overlay on top. A room has no conversations or journal of this
     * kind, and one dialog is open at a time.
     * @param {Overlay} overlay
     */
    open(overlay) {
      if (place === "door" || overlays.includes(overlay)) return false;
      if (place === "room" && (overlay === "dialogue" || overlay === "journal")) return false;
      if ((overlay === "journal" && overlays.includes("pause")) || (overlay === "pause" && overlays.includes("journal")))
        return false;
      overlays.push(overlay);
      return changed("open", overlay);
    },
    /** Takes an overlay off, whether or not it is the newest. @param {Overlay} overlay */
    close(overlay) {
      const at = overlays.indexOf(overlay);
      if (at < 0) return false;
      overlays.splice(at, 1);
      return changed("close", overlay);
    },
    /** Runs after every change, with its name and what it names. */
    on(/** @type {(change: Change, what?: string) => void} */ listener) {
      listeners.add(listener);
    },
  };
}
