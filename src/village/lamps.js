// The village's lamps, and the fixed pool of lights that moves to the lamps
// nearest the view.

export function buildLamps(kit) {
  const { cyl, darkWood, stone, box, glass, mesh, T, colliders, scene } = kit;
  // Slim lanterns cast warm pools when the evening arrives.
  const lamps = [];
  function lamp(x, z) {
    cyl(darkWood, x, 1.1, z, 0.075, 2.2);
    cyl(stone, x, 0.18, z, 0.17, 0.25);
    box(darkWood, x, 2.23, z, 0.45, 0.07, 0.43);
    box(glass, x, 2.44, z, 0.3, 0.4, 0.3);
    for (let a of [-1, 1])
      for (let b of [-1, 1])
        box(darkWood, x + a * 0.17, 2.44, z + b * 0.17, 0.035, 0.43, 0.035);
    mesh(new T.ConeGeometry(0.35, 0.25, 4), darkWood, x, 2.76, z).rotation.y =
      Math.PI / 4;
    lamps.push(new T.Vector3(x, 2.4, z));
    colliders.push({ x, z, r: 0.18 });
  }
  for (const [x, z] of [
    [-4, -1],
    [5, -2],
    [-9, 5.5],
    [8.4, 5.6],
    [15.4, 5.6],
    [-10.5, 11.7],
  ])
    lamp(x, z);
  // A fixed pool of lights moves to the lamps nearest the view; the glass glows
  // on every lamp. Spare lights wait far below the ground, out of range. Each
  // light that is on costs every lit fragment its full shading, in its reach or
  // not, so only lamps whose light can show are on. Three writes each lit
  // material's program for the number of lights on, so that number takes few
  // values, and src/game/rehearsal.js readies every one.
  const LIT_COUNTS = [0, 2, 6],
    LANTERN_REACH = 4,
    LIT_FROM = 0.002,
    spareLight = new T.Vector3(0, -100, 0),
    lampsByDistance = [...lamps],
    focus = new T.Vector2(),
    focusDistance = (lamp) => (lamp.x - focus.x) ** 2 + (lamp.z - focus.y) ** 2,
    nearerFocus = (a, b) => focusDistance(a) - focusDistance(b),
    view = new T.Frustum(),
    viewMatrix = new T.Matrix4(),
    reach = new T.Sphere();
  const lanterns = Array.from({ length: LIT_COUNTS.at(-1) }, () => {
    const light = new T.PointLight("#ffcd82", 0.6, LANTERN_REACH, 2);
    scene.add(light);
    return light;
  });
  // A water reflection shows the world mirrored in the water, close to y = 0.
  function lightShows(lamp) {
    if (view.intersectsSphere(reach.set(lamp, LANTERN_REACH))) return true;
    reach.center.y *= -1;
    return view.intersectsSphere(reach);
  }
  function switchOn(count) {
    for (let i = 0; i < lanterns.length; i++) lanterns[i].visible = i < count;
  }
  /**
   * Moves the pool to the lamps nearest (x, z), and lights those whose light
   * `camera` can show (all of them without one) for how far into blue hour the
   * day is, 0 to 1.
   */
  function lightLanterns(dusk, { x, z } = { x: 0, z: 0 }, camera) {
    if (camera)
      view.setFromProjectionMatrix(
        viewMatrix.multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse),
      );
    focus.set(x, z);
    lampsByDistance.sort(nearerFocus);
    // The lamps that show take the first lights, which are the ones switched on.
    let on = 0,
      off = lanterns.length;
    for (let i = 0; i < lanterns.length; i++) {
      const lamp = lampsByDistance[i],
        lit = lamp && dusk > LIT_FROM && (!camera || lightShows(lamp));
      lanterns[lit ? on++ : --off].position.copy(lamp ?? spareLight);
    }
    switchOn(LIT_COUNTS.find((count) => count >= on));
    for (const light of lanterns) light.intensity = T.MathUtils.lerp(0.1, 18.0, dusk);
  }
  /** Runs `act` with `count` of the pool's lights on, whatever the hour. */
  function withLanterns(count, act) {
    const on = lanterns.filter((light) => light.visible).length;
    switchOn(count);
    try {
      return act();
    } finally {
      switchOn(on);
    }
  }
  lightLanterns(0);
  return { lamps, lampsByDistance, lanterns, lightLanterns, withLanterns, litCounts: LIT_COUNTS };
}
