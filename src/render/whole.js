/**
 * Shows every object of `scene`, whichever way the camera looks, and returns
 * what puts each back as it was. Drawing or compiling the scene in between
 * readies the shaders of all that is in it. A light that is off stays off,
 * since the lights that shine are part of every lit shader.
 */
export function showWhole(scene) {
  const before = [];
  scene.traverse((object) => {
    if (object.isLight) return;
    const { visible, frustumCulled } = object;
    before.push(() => Object.assign(object, { visible, frustumCulled }));
    Object.assign(object, { visible: true, frustumCulled: false });
  });
  return () => {
    for (const restore of before) restore();
  };
}

/**
 * Compiles what draws each object of `scenePass`'s scene from `camera`, in view
 * or not, so that no frame stops to compile what it is the first to show. Three
 * 0.187 compiles for one call at a time; two at once fail. It takes its list of
 * objects before its first wait, and whether there is depth from the renderer,
 * which has none, instead of the pass's target. Until the last wait is over it
 * leaves that target set, which frames drawn meanwhile must not draw into.
 */
export async function compileWhole(renderer, scenePass, camera = scenePass.camera) {
  const { camera: shown, scene } = scenePass,
    { depth } = renderer,
    target = renderer.getRenderTarget(),
    restore = showWhole(scene);
  scenePass.camera = camera;
  renderer.depth = true;
  const compiled = scenePass.compileAsync(renderer);
  renderer.setRenderTarget(target);
  renderer.depth = depth;
  scenePass.camera = shown;
  restore();
  await compiled;
}
