import { collides } from "./engine/colliders.js";
import { createCharacter } from "./engine/character.js";

// How the visitor walks in a room: the engine's character at an indoor pace,
// inside the room's walls. `colliders` is read live, so a room with floors
// swaps them in place as the visitor climbs.
const RADIUS = 0.24;

export function createInteriorWalker({ bounds, colliders, spawn, rail }) {
  const walker = createCharacter({
    blocked: (x, z, clearance = RADIUS) =>
      x < bounds.minX + clearance ||
      x > bounds.maxX - clearance ||
      z < bounds.minZ + clearance ||
      z > bounds.maxZ - clearance ||
      collides(colliders, x, z, clearance),
    spawn: { pitch: -0.035, ...spawn },
    walk: 2.5,
    run: 3.7,
    ease: 18,
    pitchLimit: 1.25,
    rail,
  });
  return Object.assign(walker, {
    /** Walks for `dt` seconds, however long a frame that is (the pub study and the layout tests). */
    update: (dt, forward, strafe, run = false) =>
      walker.stride(dt, forward, strafe, run ? walker.run : walker.walk),
  });
}
