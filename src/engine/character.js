// @ts-check
import { paceOf } from "./actions.js";
import { createTrack, turnBetween } from "./blend.js";

// The visitor's body, in the village and in every room: where they stand, how
// they walk and slide along what is in the way, and where they look. The rules
// move it in fixed steps; `pose(alpha)` is the picture between the last two.
//
// A place may also give `rail(x, z)`, the line a walker on a ladder keeps to
// (src/windmill/layout.js): there the walking keys go along the line, up it
// when facing up it and down it when facing down it, at `pace` of a walk, and
// the walked distance counts rungs, not metres.

// Against a curved wall or a turned box neither axis may be free when the way
// along the surface is: a blocked push turns by as little of these as frees it.
const SLIDE_TURNS = [0.4, -0.4, 0.8, -0.8, 1.2, -1.2],
  // The longest move tested at once, in metres, so nothing thin is stepped over.
  STRIDE = 0.06,
  // Below this speed, in metres a second, a visitor who is not walking stands still.
  STANDSTILL = 0.025,
  // How fast held keys turn the head: radians a second.
  KEY_TURN = 1.65,
  KEY_TILT = 1;

/** @typedef {{ x: number, z: number, yaw?: number, pitch?: number }} Stance */

/**
 * `blocked(x, z, clearance)` is the place's walking test. `ease` is how
 * quickly, per second, the feet take up the pace asked. `ground(x, z)` gives
 * the height to stand at, where the place has one, as the position's `y`.
 * @param {object} options
 * @param {(x: number, z: number, clearance?: number) => boolean} options.blocked
 * @param {Stance} options.spawn
 * @param {number} options.walk  metres a second
 * @param {number} options.run
 * @param {number} options.ease
 * @param {number} options.pitchLimit  radians
 * @param {(x: number, z: number) => any} [options.rail]
 * @param {(x: number, z: number) => number} [options.ground]
 */
export function createCharacter({ blocked, spawn, walk, run, ease, pitchLimit, rail, ground }) {
  /** @type {{ x: number, z: number, y?: number }} */
  const position = { x: spawn.x, z: spawn.z };
  const velocity = { x: 0, z: 0 };
  let yaw = 0,
    pitch = 0,
    heading = 0,
    distance = 0;
  const stand = () => {
    if (ground) position.y = ground(position.x, position.z);
  };
  const clampPitch = (value) => Math.max(-pitchLimit, Math.min(pitchLimit, value));
  const track = createTrack(
    () => ({ ...position, yaw, pitch, heading, distance }),
    ["yaw", "heading"],
  );
  function stop() {
    velocity.x = velocity.z = 0;
  }
  /** Stands the visitor somewhere at once: no slide is drawn on the way. */
  function place({ x = position.x, z = position.z, yaw: y = yaw, pitch: p = pitch }) {
    position.x = x;
    position.z = z;
    yaw = y;
    pitch = p;
    stop();
    stand();
    track.jump();
  }
  function reset() {
    distance = 0;
    place({ pitch: 0, yaw: 0, ...spawn });
  }
  reset();

  /** Walks for `dt` seconds toward the velocity asked, and returns the metres gone. */
  function advance(dt, vx, vz, take, pace = 1) {
    velocity.x += (vx - velocity.x) * take;
    velocity.z += (vz - velocity.z) * take;
    if (!vx && !vz && Math.hypot(velocity.x, velocity.z) < STANDSTILL) stop();
    const speed = Math.hypot(velocity.x, velocity.z),
      parts = Math.max(1, Math.ceil((speed * dt) / STRIDE)),
      startX = position.x,
      startZ = position.z;
    for (let i = 0; i < parts; i++) {
      const sx = (velocity.x * dt) / parts,
        sz = (velocity.z * dt) / parts,
        freeX = !blocked(position.x + sx, position.z),
        freeZ = !blocked(position.x + (freeX ? sx : 0), position.z + sz);
      if (freeX) position.x += sx;
      if (freeZ) position.z += sz;
      // Keeping only the part of the push that goes the turned way, walking
      // straight at a surface stays stopped and walking at a slant slides.
      if (!freeX && !freeZ && (sx || sz)) {
        const way = SLIDE_TURNS.map((turn) => {
          const c = Math.cos(turn),
            s = Math.sin(turn);
          return { x: (sx * c - sz * s) * c, z: (sx * s + sz * c) * c };
        }).find((part) => !blocked(position.x + part.x, position.z + part.z));
        if (way) {
          position.x += way.x;
          position.z += way.z;
          continue;
        }
      }
      if (!freeX) velocity.x = 0;
      if (!freeZ) velocity.z = 0;
    }
    // The body turns to face the way it went, along a wall rather than into it.
    if (Math.hypot(velocity.x, velocity.z) > 0.001)
      heading += turnBetween(heading, Math.atan2(velocity.x, velocity.z)) * (1 - Math.exp(-dt * 12));
    stand();
    const moved = Math.hypot(position.x - startX, position.z - startZ);
    distance += moved / pace;
    return moved;
  }

  return {
    /** Where the visitor stands: `{ x, z }`, and `y` where the place has ground. */
    position,
    velocity,
    blocked,
    get yaw() {
      return yaw;
    },
    get pitch() {
      return pitch;
    },
    /** The way the body faces; 0 looks along +z. */
    get heading() {
      return heading;
    },
    /** Metres walked, or rungs' worth on a ladder. */
    get distance() {
      return distance;
    },
    get speed() {
      return Math.hypot(velocity.x, velocity.z);
    },
    /** The visitor's paces, for whatever works out a speed. */
    walk,
    run,
    stop,
    place,
    reset,
    /** Turns the body at once. */
    face(angle) {
      heading = angle;
      track.jump();
    },
    /** Turns the head at once, as a pointer does: the picture does not ease into it. */
    look(horizontal, vertical) {
      const before = pitch;
      yaw += horizontal;
      pitch = clampPitch(pitch + vertical);
      track.shift({ yaw: horizontal, pitch: pitch - before });
    },
    /** Turns the head over a step, as held keys do. */
    turn(horizontal, vertical) {
      yaw += horizontal;
      pitch = clampPitch(pitch + vertical);
    },
    /** Starts a step: what stood until now is what the picture blends from. */
    mark: track.mark,
    /** Walks a step along a direction on the map, at `speed` metres a second. */
    go(dt, x, z, speed) {
      return advance(dt, x * speed, z * speed, 1 - Math.exp(-dt * ease));
    },
    /** Walks a step relative to where the visitor looks: -1 to 1 forward and to the right. */
    stride(dt, forward, strafe, speed) {
      const length = Math.max(1, Math.hypot(forward, strafe)),
        line = rail?.(position.x, position.z);
      if (line) {
        const facing = -Math.sin(yaw) * line.x - Math.cos(yaw) * line.z,
          going = (facing < -0.2 ? -forward : forward) * speed * line.pace,
          settle = 1 - Math.exp(-dt * 10);
        position.x += line.dx * settle;
        position.z += line.dz * settle;
        // A ladder is taken at once at its own pace, so no walking pace carries
        // the eye up it in a lurch.
        return advance(dt, line.x * going, line.z * going, 1, line.pace);
      }
      return advance(
        dt,
        ((-Math.sin(yaw) * forward + Math.cos(yaw) * strafe) / length) * speed,
        ((-Math.cos(yaw) * forward - Math.sin(yaw) * strafe) / length) * speed,
        1 - Math.exp(-dt * ease),
      );
    },
    /**
     * The picture `alpha` of the way from the step before last to the last, with
     * the turns of the head no step has taken up yet (`ahead`, from actions.js).
     */
    pose(alpha, ahead = { yaw: 0, pitch: 0 }) {
      const drawn = track.at(alpha);
      drawn.yaw += ahead.yaw;
      drawn.pitch = clampPitch(drawn.pitch + ahead.pitch);
      return drawn;
    },
  };
}

/** @typedef {ReturnType<typeof createCharacter>} Character */

/**
 * One step at eye level, outdoors or in a room: the actions turn the head and
 * walk the feet. Returns the metres walked.
 * @param {Character} character
 * @param {ReturnType<typeof import("./actions.js").createActions>} actions
 * @param {number} dt
 */
export function steer(character, actions, dt) {
  const { yaw, pitch, look } = actions.turning(),
    walking = actions.walking();
  character.look(look.yaw, look.pitch);
  character.turn(yaw * dt * KEY_TURN, pitch * dt * KEY_TILT);
  return character.stride(
    dt,
    -walking.down,
    walking.right,
    paceOf(walking, character.walk, character.run),
  );
}
