import { RoomEnvironment } from "three/addons/environments/RoomEnvironment.js";

/**
 * The soft light all round every room, as a texture for `scene.environment`,
 * from the renderer's own PMREMGenerator.
 */
export function createRoomEnvironment(pmrem) {
  const surroundings = new RoomEnvironment();
  // Three lowers this room by 3.5 m, which brings its ceiling lamps nearer and
  // over-lights ours: their colours are tuned to the room standing at zero.
  surroundings.position.y = 0;
  const { texture } = pmrem.fromScene(surroundings, 0.04);
  surroundings.dispose();
  pmrem.dispose();
  return texture;
}
