// @ts-check
// What the game's modules tell each other without knowing who listens.

/**
 * - `quest`: what the visitor has or has done changed, so the counters should.
 *   `done` names a welcome quest that was just finished.
 * - `save`: the visit's progress changed and should be kept.
 * - `sound`: something is heard; `cue` names it (see src/audio.js).
 * @typedef {{ quest: { done?: string }, save: {}, sound: { cue: string } }} GameEvents
 */

/** @type {(keyof GameEvents)[]} */
export const EVENTS = ["quest", "save", "sound"];

/** Listeners run at once, in the order they were added. */
export function createEvents() {
  const listeners = new Map(EVENTS.map((type) => [type, new Set()]));
  /** @param {keyof GameEvents} type */
  const of = (type) => {
    const heard = listeners.get(type);
    if (!heard) throw new Error(`Unknown event "${type}"`);
    return heard;
  };
  return {
    /**
     * @template {keyof GameEvents} Type
     * @param {Type} type
     * @param {(detail: GameEvents[Type]) => void} listener
     * @returns {() => void} stops listening
     */
    on(type, listener) {
      const heard = of(type);
      heard.add(listener);
      return () => heard.delete(listener);
    },
    /**
     * @template {keyof GameEvents} Type
     * @param {Type} type
     * @param {GameEvents[Type]} [detail]
     */
    emit(type, detail) {
      for (const listener of [...of(type)]) listener(detail ?? {});
    },
  };
}
