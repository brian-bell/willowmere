// @ts-check
import { paceOf } from "../engine/actions.js";
import { steer } from "../engine/character.js";

// How the visitor gets about outdoors, one step at a time: from above, along
// the screen's axes or the route a click laid out; at eye level, wherever they
// face.

// A waypoint this close, in metres, is reached.
const ARRIVED = 0.16,
  // Below this speed, in metres a second, the visitor is not walking.
  STIRRING = 0.08,
  // Seconds between footfalls.
  FOOTFALL = 0.33;

/** Whether a character is walking, for footfalls and the figure's stride. */
export const isWalking = (/** @type {{ speed: number }} */ character) => character.speed > STIRRING;

/**
 * `overview` gives the screen's axes on the ground (`screenRight` and
 * `screenDown`, whose `y` is the map's z); `path` is the route ahead, its
 * waypoints taken off the front as the visitor reaches them.
 * @param {object} game
 * @param {import("../engine/character.js").Character} game.visitor
 * @param {ReturnType<typeof import("../engine/actions.js").createActions>} game.actions
 * @param {{ firstPerson: boolean }} game.states
 * @param {{ screenRight: { x: number, y: number }, screenDown: { x: number, y: number } }} game.overview
 * @param {{ x: number, z: number }[]} game.path
 * @param {ReturnType<typeof import("../engine/events.js").createEvents>} game.events
 */
export function createWalk({ visitor, actions, states, overview, path, events }) {
  let sinceFootfall = 0;

  /** @param {number} dt */
  function stepFromAbove(dt) {
    const walking = actions.walking(),
      { screenRight, screenDown } = overview,
      p = visitor.position;
    let x = screenRight.x * walking.right + screenDown.x * walking.down,
      z = screenRight.y * walking.right + screenDown.y * walking.down;
    if (!x && !z) {
      while (path.length && Math.hypot(path[0].x - p.x, path[0].z - p.z) < ARRIVED) path.shift();
      if (path.length) {
        x = path[0].x - p.x;
        z = path[0].z - p.z;
        const away = Math.hypot(x, z);
        x /= away;
        z /= away;
      }
    }
    visitor.go(dt, x, z, paceOf(walking, visitor.walk, visitor.run));
  }

  return {
    /** @param {number} dt */
    step(dt) {
      visitor.mark();
      if (states.firstPerson) steer(visitor, actions, dt);
      else stepFromAbove(dt);
      sinceFootfall += dt;
      if (isWalking(visitor) && sinceFootfall > FOOTFALL) {
        events.emit("sound", { cue: "step" });
        sinceFootfall = 0;
      }
    },
  };
}
