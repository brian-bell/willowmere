// The view a camera has in a still surface, for both water systems
// (src/water.js and src/render/water.js): where the mirrored camera stands, how
// much of its picture the surface shows, and how large that picture needs to be.

import { Matrix4, Vector2, Vector3, Vector4, WebGPUCoordinateSystem } from "three";
import { boundsToPixels, clipBoxBounds } from "./water-bounds.js";

// How far past a surface's bounds its reflection can sample, in normalized
// device coordinates: the shader's offset of 0.018 at a steep wave's slope of 1.5.
const REACH = 0.06;

/**
 * Has `projection` cut away what lies under the world height `level`, by laying
 * its near plane there (Lengyel's oblique frustum), for a camera at `matrixWorld`.
 * What it draws lands on the same pixels; only its depth values change.
 * `coordinateSystem` is the camera's, which says where depth begins.
 */
export function clipUnder(projection, matrixWorld, level, coordinateSystem) {
  const m = matrixWorld.elements,
    p = projection.elements,
    // The plane y = level as the camera sees it.
    plane = [m[1], m[5], m[9], m[13] - level],
    inverse = projection.clone().invert(),
    i = inverse.elements,
    // The corner of the far plane highest above it must stay within reach.
    toward = (row) => {
      let sum = 0;
      for (let c = 0; c < 4; c++) sum += plane[c] * i[row * 4 + c];
      return Math.sign(sum) || 1;
    },
    corner = new Vector4(toward(0), toward(1), 1, 1).applyMatrix4(inverse),
    above =
      plane[0] * corner.x + plane[1] * corner.y + plane[2] * corner.z + plane[3] * corner.w;
  if (above <= 0) return projection;
  const fromZero = coordinateSystem === WebGPUCoordinateSystem,
    scale = (fromZero ? 1 : 2) / above;
  for (let c = 0; c < 4; c++)
    p[c * 4 + 2] = plane[c] * scale - (fromZero ? 0 : p[c * 4 + 3]);
  return projection;
}

export function createMirror() {
  const look = new Vector3(),
    direction = new Vector3(),
    point = new Vector3(),
    corner = new Vector4(),
    corners = new Float64Array(24),
    bounds = { minX: 0, minY: 0, maxX: 0, maxY: 0 },
    rect = { x0: 0, y0: 0, x1: 0, y1: 0 },
    crop = new Matrix4(),
    clip = new Matrix4(),
    scale = new Vector2();

  /** Has `mirror` draw only [x0, x1] x [y0, y1] of its picture's [-1, 1] square. */
  function cropTo(mirror, x0, y0, x1, y1) {
    const width = x1 - x0,
      height = y1 - y0;
    crop.set(
      2 / width, 0, 0, -(x1 + x0) / width,
      0, 2 / height, 0, -(y1 + y0) / height,
      0, 0, 1, 0,
      0, 0, 0, 1,
    ); // prettier-ignore
    mirror.projectionMatrix.premultiply(crop);
    mirror.projectionMatrixInverse.copy(mirror.projectionMatrix).invert();
  }
  const toClip = (mirror) =>
    clip.multiplyMatrices(mirror.projectionMatrix, mirror.matrixWorldInverse);

  // Only the reflected footprint of an orthographic view's pool is sampled by
  // its surface. Crop conservatively around the displaced geometry, keeping the
  // crop in the texture matrix so cached reflections remain aligned as the view
  // moves.
  function fitOrthographic(mirror, { mesh, reflection }, most, screen) {
    const box = mesh.geometry.boundingBox;
    let minX = Infinity,
      minY = Infinity,
      maxX = -Infinity,
      maxY = -Infinity;
    for (const x of [box.min.x, box.max.x])
      for (const y of [box.min.y, box.max.y])
        for (const z of [box.min.z, box.max.z]) {
          point.set(x, y, z).applyMatrix4(mesh.matrixWorld).project(mirror);
          minX = Math.min(minX, point.x);
          maxX = Math.max(maxX, point.x);
          minY = Math.min(minY, point.y);
          maxY = Math.max(maxY, point.y);
        }
    // Keep a guard band for normal distortion at the shoreline.
    minX = Math.max(-1, minX - 0.05);
    maxX = Math.min(1, maxX + 0.05);
    minY = Math.max(-1, minY - 0.05);
    maxY = Math.min(1, maxY + 0.05);
    const width = maxX - minX,
      height = maxY - minY;
    if (!(width > 0 && height > 0)) return;
    cropTo(mirror, minX, minY, maxX, maxY);
    scale.set(2 / width, 2 / height);
    // Quantize allocation sizes to avoid resizing targets for every zoom step.
    const pixels = (extent, size) =>
      Math.min(most, Math.max(64, Math.ceil((extent * size) / 2 / 64) * 64));
    reflection.setSize(pixels(width, screen.x), pixels(height, screen.y));
  }

  // A perspective mirror keeps the whole view's texture and texture matrix, but
  // draws only the part of it where this surface lies: the same texels, from a
  // frustum cropped to them, which culls most of the scene when the water is a
  // sliver across the view.
  function limitPerspective(mirror, { mesh, reflection }) {
    const { width, height } = reflection,
      box = mesh.geometry.boundingBox,
      toSurface = toClip(mirror).multiply(mesh.matrixWorld);
    for (let i = 0; i < 8; i++) {
      corner
        .set(
          i & 1 ? box.max.x : box.min.x,
          i & 2 ? box.max.y : box.min.y,
          i & 4 ? box.max.z : box.min.z,
          1,
        )
        .applyMatrix4(toSurface);
      corners[i * 3] = corner.x;
      corners[i * 3 + 1] = corner.y;
      corners[i * 3 + 2] = corner.w;
    }
    if (
      !clipBoxBounds(corners, bounds) ||
      !boundsToPixels(bounds, REACH, width, height, rect)
    )
      return null;
    cropTo(
      mirror,
      (2 * rect.x0) / width - 1,
      (2 * rect.y0) / height - 1,
      (2 * rect.x1) / width - 1,
      (2 * rect.y1) / height - 1,
    );
    return rect;
  }

  /**
   * The view `camera` has in `body`'s surface, and its reflection target sized
   * for it: at most `most` pixels either way, on a `screen` of so many. Returns
   *
   * - `camera`: draws it.
   * - `toClip`: takes a point in the world to the [-1, 1] square of the picture
   *   the target holds.
   * - `scale`: how much larger than in the caller's own view things are there.
   * - `part`: the pixels of the target that the camera fills, counted from its
   *   bottom left, or null for all of them.
   *
   * All but the camera are overwritten by the next call.
   */
  return function reflect(camera, body, most, screen) {
    const { config, reflection } = body;
    // Clone the camera type: orthographic village views require an orthographic mirror.
    if (!body.mirrorCamera || body.mirrorCamera.type !== camera.type)
      body.mirrorCamera = camera.clone();
    const mirror = body.mirrorCamera;
    mirror.copy(camera, false);
    camera.getWorldPosition(mirror.position);
    mirror.position.y = 2 * config.y - mirror.position.y;
    camera.getWorldDirection(direction);
    look.copy(camera.position).add(direction);
    look.y = 2 * config.y - look.y;
    mirror.up.set(0, -1, 0);
    mirror.lookAt(look);
    mirror.updateMatrixWorld(true);
    scale.set(1, 1);
    let part = null;
    if (camera.isOrthographicCamera) fitOrthographic(mirror, body, most, screen);
    else {
      // A resized target has lost what the surface might sample outside its bounds.
      if (reflection.width !== most) body.reflectionReady = false;
      reflection.setSize(most, most);
    }
    const sampled = toClip(mirror).clone();
    if (!camera.isOrthographicCamera && body.reflectionReady) part = limitPerspective(mirror, body);
    return { camera: mirror, toClip: sampled, scale, part };
  };
}
