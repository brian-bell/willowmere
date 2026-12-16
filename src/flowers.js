import * as T from "three";
import { mergeGeometries } from "three/addons/utils/BufferGeometryUtils.js";

// Each look of every bouquet is one instanced draw: stems, centres, petals and
// the halos under wild ones. A bouquet itself is an empty group that the game
// moves, scales and removes; `sync` carries that to the instances.
export function createFlowerFactory(scene) {
  const materials = [
    new T.MeshStandardMaterial({ color: "#56733e" }),
    new T.MeshStandardMaterial({ color: "#d99a3e" }),
    new T.MeshStandardMaterial({ color: "#fff1b3", roughness: 0.8 }),
  ];
  const parts = materials.map(() => []);
  const dummy = new T.Object3D();
  for (let i = 0; i < 5; i++) {
    const a = i * 2.4,
      r = 0.14 + i * 0.035,
      x = Math.cos(a) * r,
      z = Math.sin(a) * r,
      h = 0.32 + (i % 3) * 0.11;
    parts[0].push(
      new T.CylinderGeometry(0.017, 0.02, h, 4).translate(x, h / 2, z),
    );
    parts[1].push(new T.SphereGeometry(0.055, 6, 4).translate(x, h, z));
    for (let p = 0; p < 5; p++) {
      const b = (p * Math.PI * 2) / 5;
      dummy.position.set(x + Math.cos(b) * 0.07, h, z + Math.sin(b) * 0.07);
      dummy.rotation.y = -b;
      dummy.scale.set(1, 0.35, 1.5);
      dummy.updateMatrix();
      parts[2].push(
        new T.SphereGeometry(0.065, 6, 4).applyMatrix4(dummy.matrix),
      );
    }
  }
  const geometries = parts.map((pieces) => {
    const geometry = mergeGeometries(pieces);
    pieces.forEach((piece) => piece.dispose());
    return geometry;
  });
  const haloGeometry = new T.RingGeometry(0.37, 0.4, 32);
  const haloMaterial = new T.MeshBasicMaterial({
    color: "#f6e5ae",
    transparent: true,
    opacity: 0.6,
    side: T.DoubleSide,
  });
  const flat = new T.Matrix4().makeRotationX(-Math.PI / 2).setPosition(0, 0.025, 0),
    placed = new T.Matrix4();
  const instanced = (geometry, material, capacity) => {
    const mesh = new T.InstancedMesh(geometry, material, capacity);
    mesh.name = "Bouquets";
    mesh.userData.dynamic = true;
    mesh.count = 0;
    scene.add(mesh);
    return mesh;
  };
  const looks = geometries.map((geometry, i) => ({ geometry, material: materials[i], local: null, wild: false }));
  looks.push({ geometry: haloGeometry, material: haloMaterial, local: flat, wild: true });
  for (const look of looks) look.mesh = instanced(look.geometry, look.material, 32);
  const bouquets = [];
  let stale = false;
  function sync() {
    for (let i = bouquets.length - 1; i >= 0; i--) {
      const bouquet = bouquets[i],
        { group } = bouquet;
      if (!group.parent) {
        bouquets.splice(i, 1);
        stale = true;
      } else if (bouquet.scale !== group.scale.x || bouquet.y !== group.position.y) {
        bouquet.scale = group.scale.x;
        bouquet.y = group.position.y;
        stale = true;
      }
    }
    if (!stale) return;
    stale = false;
    for (const look of looks) {
      if (look.mesh.instanceMatrix.count < bouquets.length) {
        scene.remove(look.mesh);
        look.mesh.dispose();
        look.mesh = instanced(look.geometry, look.material, bouquets.length * 2);
      }
      let count = 0;
      for (let i = 0; i < bouquets.length; i++) {
        const { group, planted } = bouquets[i];
        if (look.wild && planted) continue;
        group.updateMatrix();
        placed.copy(group.matrix);
        if (look.local) placed.multiply(look.local);
        look.mesh.setMatrixAt(count++, placed);
      }
      look.mesh.count = count;
      look.mesh.visible = count > 0;
      look.mesh.instanceMatrix.needsUpdate = true;
      if (count) look.mesh.computeBoundingSphere();
    }
  }
  /** A bouquet at (x, z); the caller sets its height and size before `sync`. */
  const make = (x, z, planted = false) => {
    const group = new T.Group();
    group.position.set(x, 0, z);
    scene.add(group);
    bouquets.push({ group, planted, scale: NaN, y: NaN });
    stale = true;
    return group;
  };
  make.sync = sync;
  return make;
}
