// @ts-check
// Drawing between two steps: a value where it was at the step before last, a
// value where it is now, and how far along the picture stands.

/** @param {number} from @param {number} to @param {number} alpha */
export const mix = (from, to, alpha) => from + (to - from) * alpha;

/** The signed turn from one angle to another the short way round, in radians. */
export const turnBetween = (from, to) => Math.atan2(Math.sin(to - from), Math.cos(to - from));

/** Angles blend the short way round. @param {number} from @param {number} to @param {number} alpha */
export const mixAngle = (from, to, alpha) => from + turnBetween(from, to) * alpha;

/**
 * Keeps the last two steps of something that moves, as plain numbers by name.
 * `read()` says where it stands now; `angles` names the numbers that are
 * angles. Call `mark()` at the start of each step, and `jump()` after a move
 * that must not show as a slide.
 * @template {Record<string, number>} Pose
 * @param {() => Pose} read
 * @param {string[]} [angles]
 */
export function createTrack(read, angles = []) {
  let before = read();
  return {
    mark() {
      before = read();
    },
    jump() {
      before = read();
    },
    /** Moves the step before along with a change that should show whole at once. */
    shift(/** @type {Partial<Pose>} */ by) {
      before = { ...before };
      for (const name in by) /** @type {Record<string, number>} */ (before)[name] += by[name];
    },
    /** @param {number} alpha @returns {Pose} */
    at(alpha) {
      const now = read(),
        pose = /** @type {Record<string, number>} */ ({});
      for (const name in now)
        pose[name] = (angles.includes(name) ? mixAngle : mix)(before[name], now[name], alpha);
      return /** @type {Pose} */ (pose);
    },
  };
}
