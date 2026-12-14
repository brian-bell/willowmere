// In and out of the rooms (src/rooms.js). A room's builder, the engine that walks
// the visitor round it (src/interior.js) and the page's way of drawing it load
// when the first door opens. The page's address names the room that is open.

import { ROOMS } from "../rooms.js";

function nameInAddress(id) {
  const url = new URL(location.href);
  if (id) url.searchParams.set("interior", id);
  else url.searchParams.delete("interior");
  history.replaceState(null, "", url);
}

/**
 * `game` holds the game's own `canvas`, `states`, `actions`, `input`, `events`
 * and `state`. `loadPicture()` fetches what draws the rooms here, the
 * `createPicture` of src/interior.js. `onKnock()` clears the village away
 * before a door opens, and `onEnter()` and `onLeave()` run once the visitor is
 * through it; `toast(text)` says when it will not open.
 */
export function createDoors({ game, loadPicture, scaler, onKnock, onEnter, onLeave, toast }) {
  const { states } = game,
    resolution = scaler.state;
  let interior = null;

  function leave() {
    states.leave();
    interior.exit();
    scaler.apply(Math.min(resolution.outdoor, resolution.ceiling));
    nameInAddress(null);
    onLeave();
  }

  return {
    /** The rooms' engine, once the first door has opened. */
    get interior() {
      return interior;
    },
    async enter(id) {
      const room = ROOMS[id];
      if (!room || states.indoors) return;
      onKnock();
      if (!states.knock(id)) return;
      try {
        const [{ createInterior }, createPicture, create] = await Promise.all([
          import("../interior.js"),
          loadPicture(),
          room.load(),
        ]);
        interior ??= createInterior({ ...game, createPicture, onExit: leave });
        // The scaler only measures the village, so a room uses the quality's
        // full ratio; the village resumes at its own ratio on the way out.
        resolution.outdoor = resolution.pixelRatio;
        scaler.apply(resolution.ceiling);
        interior.enter(id, create);
        states.enter();
        nameInAddress(id);
        onEnter();
      } catch (error) {
        console.error(`Could not open ${id}`, error);
        states.turnAway();
        toast(`${room.name} couldn’t open. Please try again.`);
      }
    },
  };
}
