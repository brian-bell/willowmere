// @ts-check
import { chunkCoords } from "../world-layout.js";

// What a walking body bumps into, outdoors and in the rooms: one test for
// every shape, and a grid that finds the few shapes near a point.

/**
 * A collider is a circle ({ x, z, r }), a box ({ x, z, w, d }, turned by
 * `rotation`), or a shape that tests itself ({ blocks(x, z, clearance) }),
 * within bounds ({ minX, maxX, minZ, maxZ }) where it has them.
 *
 * One marked `passable` (low shrubs and hedgerow clumps) still takes up
 * ground, so the deer go round it and seeds are not planted in it, but the
 * player walks through it: a `walking` test skips those.
 * @typedef {object} Collider
 * @property {number} [x]
 * @property {number} [z]
 * @property {number} [r]
 * @property {number} [w]
 * @property {number} [d]
 * @property {number} [rotation]
 * @property {number} [minX]
 * @property {number} [maxX]
 * @property {number} [minZ]
 * @property {number} [maxZ]
 * @property {(x: number, z: number, clearance: number) => boolean} [blocks]
 * @property {boolean} [passable]
 */

/**
 * Whether a circle of radius `r` at (x, z) overlaps one collider.
 * @param {Collider} c
 */
export function touches(c, x, z, r) {
  if (c.r !== undefined) return Math.hypot(x - c.x, z - c.z) < r + c.r;
  if (c.w !== undefined) {
    const cos = Math.cos(c.rotation || 0),
      sin = Math.sin(c.rotation || 0),
      u = (x - c.x) * cos - (z - c.z) * sin,
      v = (x - c.x) * sin + (z - c.z) * cos,
      dx = Math.max(Math.abs(u) - c.w / 2, 0),
      dz = Math.max(Math.abs(v) - c.d / 2, 0);
    return dx * dx + dz * dz < r * r;
  }
  if (!c.blocks) return false;
  // A shape without bounds compares with undefined, which is never true.
  if (x <= c.minX - r || x >= c.maxX + r || z <= c.minZ - r || z >= c.maxZ + r) return false;
  return c.blocks(x, z, r);
}

/**
 * Whether a circle of radius `r` at (x, z) overlaps any of `colliders`.
 * @param {Iterable<Collider>} colliders
 */
export function collides(colliders, x, z, r = 0.27, walking = false) {
  for (const c of colliders) if (!(walking && c.passable) && touches(c, x, z, r)) return true;
  return false;
}

/** The ground a collider covers, or null for a shape that gives no bounds. */
function footprint(c) {
  if (c.r !== undefined) return { minX: c.x - c.r, maxX: c.x + c.r, minZ: c.z - c.r, maxZ: c.z + c.r };
  if (c.w !== undefined) {
    const cos = Math.abs(Math.cos(c.rotation || 0)),
      sin = Math.abs(Math.sin(c.rotation || 0)),
      halfX = (c.w * cos + c.d * sin) / 2,
      halfZ = (c.w * sin + c.d * cos) / 2;
    return { minX: c.x - halfX, maxX: c.x + halfX, minZ: c.z - halfZ, maxZ: c.z + halfZ };
  }
  return c.minX === undefined ? null : c;
}

/**
 * Files each collider under every map chunk it covers, so a test looks only at
 * the chunks its circle reaches. `colliders` is the world's list; they never
 * move, and ones added later are filed at the next test.
 * @param {Collider[]} colliders
 */
export function createColliderGrid(colliders) {
  /** @type {Map<string, Collider[]>} */
  const cells = new Map();
  /** @type {Collider[]} */
  const unbounded = [];
  let filed = 0;
  function file(c) {
    const box = footprint(c);
    if (!box) return void unbounded.push(c);
    const [minCx, minCz] = chunkCoords(box.minX, box.minZ),
      [maxCx, maxCz] = chunkCoords(box.maxX, box.maxZ);
    for (let cx = minCx; cx <= maxCx; cx++)
      for (let cz = minCz; cz <= maxCz; cz++) {
        const key = `${cx},${cz}`;
        if (!cells.has(key)) cells.set(key, []);
        cells.get(key).push(c);
      }
  }
  return {
    /** The same answer as `collides` over the whole list. */
    collides(x, z, r = 0.27, walking = false) {
      while (filed < colliders.length) file(colliders[filed++]);
      const [minCx, minCz] = chunkCoords(x - r, z - r),
        [maxCx, maxCz] = chunkCoords(x + r, z + r);
      for (let cx = minCx; cx <= maxCx; cx++)
        for (let cz = minCz; cz <= maxCz; cz++) {
          const cell = cells.get(`${cx},${cz}`);
          if (cell && collides(cell, x, z, r, walking)) return true;
        }
      return collides(unbounded, x, z, r, walking);
    },
  };
}
