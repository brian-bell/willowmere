// @ts-check
// The game's clock. Rules run in steps of one fixed length, however long each
// frame took, so the same inputs give the same outcome at any frame rate; the
// frame then draws the moment between the last two steps that it stands for.
// No three.js or DOM: src/main.js feeds it three's Timer, and tests feed it
// any frame lengths they like.

/** Steps each second. */
export const STEP_RATE = 60;
/** Seconds one step takes. */
export const STEP = 1 / STEP_RATE;

/**
 * @typedef {object} Frame
 * @property {number} alpha  how far the picture stands from the step before last (0) to the last one (1)
 * @property {number} dt  seconds of game time since the last picture
 * @property {number} time  seconds of game time the picture stands at
 */

/**
 * `step(dt, until)` runs the rules for one step, which ends at the clock time
 * `until` (milliseconds, the clock events are stamped with). `draw(frame)`
 * draws once, after the steps. A frame longer than `longest` seconds plays as
 * one that long: the game slows rather than running ever more steps.
 * @param {{ step: (dt: number, until: number) => void, draw: (frame: Frame) => void, longest?: number }} options
 */
export function createLoop({ step, draw, longest = 0.25 }) {
  // Game time that has passed but is not stepped yet, in seconds.
  let left = 0,
    steps = 0;
  return {
    /** How many steps have run. */
    get steps() {
      return steps;
    },
    /** Plays a frame `seconds` long that ends at the clock time `now` (milliseconds). */
    advance(seconds, now) {
      const dt = Math.min(Math.max(seconds, 0), longest);
      left += dt;
      // Sixty frames of 1/60 s must give sixty steps, whatever rounding leaves.
      while (left >= STEP - 1e-9) {
        left -= STEP;
        steps++;
        step(STEP, now - left * 1000);
      }
      draw({
        alpha: Math.min(Math.max(left / STEP, 0), 1),
        dt,
        time: Math.max(0, (steps - 1) * STEP + left),
      });
    },
  };
}
