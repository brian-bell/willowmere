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
