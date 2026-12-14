// How the lamps' lights reach the ground: a loop of the game's own, which each
// lit material takes into its shader through Material.onBeforeCompile. Three's
// loop shades every light in full at every pixel, in its reach or not, which
// made blue hour's frames from above almost half as long again
// (docs/performance.md). This one first asks how far away each lamp stands over
// the ground. The shading itself is Three's, by the names its
// lights_fragment_begin chunk declares, so a lamp looks as it would as one of
// Three's lights; if an upgrade renames one, the program fails to compile and
// the console says which.

const AFTER = "#include <lights_fragment_begin>";

const declare = (count) => /* glsl */ `
uniform vec3 lampPositions[ ${count} ];
uniform vec3 lampColor;
`;

const shade = (count, reach) => /* glsl */ `
	if ( lampColor.r > 0.0 ) {
		vec3 lampRay = geometryPosition - viewMatrix[ 3 ].xyz;
		vec2 lampGround = vec2( dot( lampRay, viewMatrix[ 0 ].xyz ), dot( lampRay, viewMatrix[ 2 ].xyz ) );
		for ( int i = 0; i < ${count}; i ++ ) {
			vec2 lampAway = lampPositions[ i ].xz - lampGround;
			if ( dot( lampAway, lampAway ) < ${(reach * reach).toFixed(1)} ) {
				vec3 lampVector = ( viewMatrix * vec4( lampPositions[ i ], 1.0 ) ).xyz - geometryPosition;
				float lampDistance = length( lampVector );
				if ( lampDistance < ${reach.toFixed(1)} ) {
					directLight.color = lampColor * getDistanceAttenuation( lampDistance, ${reach.toFixed(1)}, 2.0 );
					directLight.direction = lampVector / lampDistance;
					directLight.visible = true;
					RE_Direct( directLight, geometryPosition, geometryNormal, geometryViewDir, geometryClearcoatNormal, material, reflectedLight );
				}
			}
		}
	}
`;

/**
 * Lights what `light` is given with `lamps`, equal PointLights that fall off
 * with the square of the distance and that Three itself must not see.
 */
export function createLampLight(T, lamps) {
  const uniforms = {
      lampPositions: { value: lamps.map((lamp) => lamp.position) },
      lampColor: { value: new T.Color(0) },
    },
    reach = lamps[0].distance,
    taken = new WeakSet();
  function take(material) {
    if (!material.isMeshStandardMaterial || taken.has(material)) return;
    taken.add(material);
    const { onBeforeCompile } = material,
      // Read before the hook changes: by default it is the hook's own text.
      key = material.customProgramCacheKey();
    material.onBeforeCompile = function (shader, renderer) {
      onBeforeCompile.call(this, shader, renderer);
      if (!shader.fragmentShader.includes(AFTER))
        throw Error(`Three's lit shader has no ${AFTER} any more; update src/village/lamp-light.js.`);
      Object.assign(shader.uniforms, uniforms);
      shader.fragmentShader =
        declare(lamps.length) +
        shader.fragmentShader.replace(AFTER, AFTER + shade(lamps.length, reach));
    };
    material.customProgramCacheKey = () => `${key}/lamps`;
  }
  return {
    /**
     * Gives an object's lit materials the lamps' light. They must not have
     * drawn or compiled yet, nor be baked afterwards (src/bake.js merges only
     * materials without a hook).
     */
    light(root) {
      root.traverse(({ material }) => {
        if (material) for (const each of [].concat(material)) take(each);
      });
    },
    /** Takes up the lamps' strength. Their places are read as they are drawn. */
    update() {
      uniforms.lampColor.value.copy(lamps[0].color).multiplyScalar(lamps[0].intensity);
    },
  };
}
