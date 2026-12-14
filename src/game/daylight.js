import * as THREE from "three";

// The outdoor day, whichever page and renderer draw it: the sun and the sky's
// light, the sky itself, the haze, and how each eases into blue hour and back.

// Linear fog that starts at the eye in the overview, where its quadratic
// onset matches the light exponential haze this used to be (density 0.0025),
// and closes in first person so the far plane's edge vanishes into it.
const FOG = {
  overview: { near: 0, far: 693 },
  firstPerson: { near: 30, far: 70 },
};
// First person draws only as far as its fog lets anything show.
export const FIRST_PERSON_FAR = 72;

const SKY = "#abc2a1",
  HEMISPHERE = "#eaf2df",
  SUN = "#fff0d6",
  duskHemisphere = new THREE.Color("#8dacef"),
  duskSun = new THREE.Color("#ffa572"),
  duskSky = new THREE.Color("#566782"),
  { lerp } = THREE.MathUtils;

/** How strongly lit windows and lamp glass glow, from day (0) to blue hour (1). */
export const glowAt = (dusk) => lerp(0.25, 2.0, dusk);

/**
 * Lights `scene`. `createSky(sun)` makes the sky that the page's renderer can
 * paint (src/sky.js or src/render/sky.js).
 */
export function createDaylight(scene, createSky) {
  scene.background = new THREE.Color(SKY);
  scene.fog = new THREE.Fog("#b5c2a0", FOG.overview.near, FOG.overview.far);
  const hemi = new THREE.HemisphereLight(HEMISPHERE, "#607b66", 1.5);
  scene.add(hemi);
  scene.add(new THREE.AmbientLight("#ccdabb", 0.22));
  const sun = new THREE.DirectionalLight(SUN, 2.4);
  sun.position.set(-16, 32, 15);
  sun.castShadow = true;
  sun.shadow.normalBias = 0.045;
  scene.add(sun);
  scene.add(sun.target);
  // Only first person sees the horizon; the overview looks down on the village.
  const sky = createSky(sun);
  scene.add(sky.mesh);
  const fill = new THREE.DirectionalLight("#dae9ec", 0.6);
  fill.position.set(15, 14, -20);
  scene.add(fill);
  let dusk = 0,
    skyTime = 0;
  return {
    sun,
    sky,
    /** How far into blue hour the day is: 0 to 1. */
    get dusk() {
      return dusk;
    },
    /** The renderer's exposure at this hour. */
    get exposure() {
      return lerp(1.05, 0.95, dusk);
    },
    setView(firstPerson) {
      Object.assign(scene.fog, firstPerson ? FOG.firstPerson : FOG.overview);
    },
    /** Eases toward blue hour, or back; the clouds drift only with `motion`. */
    update(dt, toDusk, motion) {
      dusk = lerp(dusk, toDusk ? 1 : 0, 1 - Math.exp(-dt * 1.5));
      sun.intensity = lerp(2.4, 0.6, dusk);
      hemi.intensity = lerp(1.5, 1.0, dusk);
      hemi.color.set(HEMISPHERE).lerp(duskHemisphere, dusk);
      sun.color.set(SUN).lerp(duskSun, dusk);
      scene.background.set(SKY).lerp(duskSky, dusk);
      scene.fog.color.copy(scene.background);
      if (motion) skyTime += dt;
      sky.update(dusk, skyTime, scene.fog.color);
    },
  };
}
