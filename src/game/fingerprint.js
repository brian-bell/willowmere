// What an object looks like, as a line of text: its transform, and hashes of
// its geometry, material and instances. Refactors that must not change the
// world compare these.

// FNV-1a over the bytes of typed arrays (or plain number lists).
function hash(...arrays) {
  let h = 0x811c9dc5;
  for (const a of arrays) {
    if (!a) {
      h = Math.imul(h ^ 0xff, 0x01000193);
      continue;
    }
    const bytes = ArrayBuffer.isView(a)
      ? new Uint8Array(a.buffer, a.byteOffset, a.byteLength)
      : new Uint8Array(Float64Array.from(a).buffer);
    for (let i = 0; i < bytes.length; i++) h = Math.imul(h ^ bytes[i], 0x01000193);
  }
  return (h >>> 0).toString(16);
}

function geometryPrint(geometry) {
  if (!geometry) return "-";
  const names = Object.keys(geometry.attributes).sort();
  return [
    names.map((name) => `${name}=${hash(geometry.attributes[name].array)}`).join(","),
    hash(geometry.index?.array),
    geometry.drawRange.start,
    geometry.drawRange.count,
    geometry.groups.length,
  ].join(":");
}

const ownPrint = (material) => [
  material.id,
  material.type,
  material.name,
  material.color?.getHexString(),
  material.emissive?.getHexString(),
  material.emissiveIntensity,
  material.roughness,
  material.metalness,
  material.opacity,
  material.transparent,
  material.vertexColors,
  material.side,
  material.depthWrite,
  material.map?.id,
  material.customProgramCacheKey?.(),
];

function materialPrint(material) {
  if (!material) return "-";
  return [].concat(material).map((each) => ownPrint(each).join(":")).join("+");
}

/** One object, down to its own and its material's number and shader key. */
export function fingerprint(o) {
  // Points drawn as squares in their places print as the points (src/render/shading.js).
  const { points } = o.userData;
  const instances = o.isInstancedMesh
    ? hash(
        o.instanceMatrix.array.subarray(0, o.count * 16),
        o.instanceColor?.array.subarray(0, o.count * 3),
      )
    : "-";
  return [
    o.id,
    points ? "Points" : o.type,
    o.name,
    o.visible,
    o.castShadow,
    o.receiveShadow,
    o.frustumCulled,
    o.renderOrder,
    o.matrixAutoUpdate,
    o.children.length,
    hash(o.matrixWorld.elements),
    geometryPrint(points ?? o.geometry),
    materialPrint(o.material),
    o.isInstancedMesh ? o.count : "",
    instances,
  ].join("|");
}
