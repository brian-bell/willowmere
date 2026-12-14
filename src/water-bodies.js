// The village's waters, whichever renderer draws them: which bodies there are,
// how finely each quality simulates them, their clock, what falls into them, and
// which of them a frame sees. src/water.js draws them with WebGLRenderer and
// src/render/water.js with WebGPURenderer.

import * as T from "three";
import { sampleWaterField } from "./water-field.js";

// `scale` sizes a body's own grid (addBody's `grid`, given for high quality).
const QUALITY = {
  high: {
    scale: 1,
    river: [64, 640],
    basin: 96,
    reflection: 768,
    refraction: 1,
    interval: 1 / 24,
  },
  balanced: {
    scale: 0.75,
    river: [48, 480],
    basin: 64,
    reflection: 512,
    refraction: 0.75,
    interval: 1 / 15,
  },
  performance: {
    scale: 0.375,
    river: [24, 240],
    basin: 32,
    reflection: 256,
    refraction: 0.5,
    interval: 1 / 8,
  },
};
// A falling stream's physical material.
const JET = {
  color: "#b7d9d0",
  roughness: 0.09,
  metalness: 0,
  transparent: true,
  opacity: 0.55,
  clearcoat: 1,
  depthWrite: false,
};
export const GRAVITY = 9.81;
/** How many impacts one step of the solver takes; the rest wait for the next frame. */
export const STEP_IMPULSES = 8;

export function waterTimeStep(size, resolution, depth) {
  const dx = size[0] / resolution[0],
    dz = size[1] / resolution[1];
  // Two-dimensional gravity-wave CFL bound, with headroom for imposed advection.
  return Math.min(
    1 / 60,
    0.5 / Math.sqrt(GRAVITY * depth * (1 / dx ** 2 + 1 / dz ** 2)),
  );
}

function surfaceGeometry(config) {
  const geometry = config.radius
    ? new T.RingGeometry(config.hole || 0.0001, config.radius, 96, 28).rotateX(
        -Math.PI / 2,
      )
    : new T.PlaneGeometry(...config.size, ...(config.segments || [48, 384])).rotateX(
        -Math.PI / 2,
      );
  const p = geometry.attributes.position,
    uv = geometry.attributes.uv;
  for (let i = 0; i < p.count; i++)
    uv.setXY(
      i,
      p.getX(i) / config.size[0] + 0.5,
      p.getZ(i) / config.size[1] + 0.5,
    );
  geometry.computeBoundingBox();
  geometry.boundingBox.min.y = -0.2;
  geometry.boundingBox.max.y = 0.2;
  geometry.computeBoundingSphere();
  geometry.boundingSphere.radius += 0.2;
  return geometry;
}

/** The still water of `config` as a texture: depth, current and whether a cell is wet. */
function fieldTexture(config, [width, height]) {
  const data = new Float32Array(width * height * 4);
  for (let z = 0; z < height; z++)
    for (let x = 0; x < width; x++) {
      const f = sampleWaterField(
        config,
        ((x + 0.5) / width - 0.5) * config.size[0],
        ((z + 0.5) / height - 0.5) * config.size[1],
      );
      data.set(f, (z * width + x) * 4);
    }
  const field = new T.DataTexture(data, width, height, T.RGBAFormat, T.FloatType);
  field.needsUpdate = true;
  return field;
}

/**
 * The waters of `scene`. The renderer's own system gives the materials:
 * `surface(config)` makes a body's, and `jet(look, body)` a falling stream's,
 * which is physical, with those parameters, and ripples along its length.
 */
export function createWaterBodies(scene, { quality = "high", surface, jet }) {
  const group = new T.Group();
  group.name = "Willowmere water · shared fluid model";
  group.userData.dynamic = true;
  scene.add(group);
  const bodies = [];
  // Dense scenery that the captures barely resolve, such as individual leaves.
  const captureExcluded = new Set();
  // What a reflection shows as a pixel or two once the overview is zoomed far
  // out: left out of reflection captures while setFarCaptures(true) holds.
  const farExcluded = new Set();
  const frustum = new T.Frustum(),
    projectionView = new T.Matrix4(),
    visibleBox = new T.Box3();
  let farCaptures = false,
    time = 0,
    pendingDt = 0,
    wallTime = 0,
    settings = QUALITY[quality] || QUALITY.high;

  /** Lays the still water out on the quality's grid, for a new body or a new quality. */
  function layField(body) {
    const { config } = body;
    body.field?.dispose();
    body.resolution = config.grid
      ? config.grid.map((n) => Math.max(8, Math.round(n * settings.scale)))
      : config.radius
        ? [settings.basin, settings.basin]
        : [...settings.river];
    body.field = fieldTexture(config, body.resolution);
    body.maxStep = waterTimeStep(config.size, body.resolution, config.depth);
    body.lastReflection = -Infinity;
    body.reflectionReady = false;
  }

  function addBody(options) {
    const config = {
      depth: 0.6,
      amplitude: 0.021,
      flow: 0,
      absorption: [1.45, 0.48, 0.29],
      scatter: "#2b6861",
      roughness: 0.18,
      ...options,
    };
    config.size ||= [config.radius * 2, config.radius * 2];
    if (bodies.some((b) => b.config.id === config.id))
      throw Error(`Duplicate water body: ${config.id}`);
    const material = surface(config),
      mesh = new T.Mesh(surfaceGeometry(config), material);
    mesh.name = `Water surface · ${config.id}`;
    mesh.position.set(config.x, config.y, config.z);
    mesh.receiveShadow = true;
    // Draw after every other opaque object, so the first surface in the main pass
    // can take the finished opaque scene as the refraction inputs.
    mesh.renderOrder = 1e6;
    mesh.userData.waterBody = config.id;
    group.add(mesh);
    const body = {
      config,
      mesh,
      impulses: [],
      sources: [],
      jets: [],
      lastReflection: -Infinity,
      reflectionReady: false,
      // For diagnostics: whether the last frame drew this surface, how many
      // reflections it has captured, and what the last one drew.
      inView: false,
      reflections: 0,
      lastCapture: [0, 0],
    };
    bodies.push(body);
    layField(body);
    return body;
  }

  function disturb(id, x, z, strength = 0.018, radius = 0.12) {
    const body = bodies.find((b) => b.config.id === id);
    if (!body || !Number.isFinite(x + z + strength + radius) || radius <= 0)
      return false;
    const localX = x - body.config.x,
      localZ = z - body.config.z;
    if (
      Math.abs(localX) > body.config.size[0] / 2 ||
      Math.abs(localZ) > body.config.size[1] / 2 ||
      !sampleWaterField(body.config, localX, localZ)[3]
    )
      return false;
    if (body.impulses.length >= 32) body.impulses.shift();
    body.impulses.push(
      new T.Vector4(
        localX,
        localZ,
        Math.max(0.04, radius),
        T.MathUtils.clamp(strength, -0.08, 0.08),
      ),
    );
    return true;
  }

  function addSource(
    id,
    { x, z, radius = 0.09, strength = 0.008, interval = 0.22, phase = 0 },
  ) {
    const body = bodies.find((b) => b.config.id === id);
    if (!body) throw Error(`Unknown water body: ${id}`);
    body.sources.push({ x, z, radius, strength, interval, next: time + phase });
  }

  function addJet(id, { start, end, arc = 0.25, radius = 0.014, phase = 0 }) {
    const body = bodies.find((b) => b.config.id === id);
    if (!body) throw Error(`Unknown water body: ${id}`);
    const origin = new T.Vector3(...start),
      landing = new T.Vector3(...end);
    // Ballistic trajectory reaches the actual water plane; droplet phase and impact
    // source have the same period, so ripples originate beneath falling water.
    const duration =
      Math.sqrt((2 * (Math.max(0, start[1] - end[1]) + arc)) / GRAVITY) +
      Math.sqrt((2 * arc) / GRAVITY);
    const velocityY =
      (end[1] - start[1] + 0.5 * GRAVITY * duration ** 2) / duration;
    const point = (f, p = new T.Vector3()) => {
      p.copy(origin).lerp(landing, f);
      p.y =
        origin.y +
        velocityY * f * duration -
        0.5 * GRAVITY * (f * duration) ** 2;
      return p;
    };
    const points = Array.from({ length: 41 }, (_, i) => point(i / 40));
    const material = jet(JET, body);
    const stream = new T.Mesh(
      new T.TubeGeometry(new T.CatmullRomCurve3(points), 40, radius, 6, false),
      material,
    );
    stream.name = `Water jet · ${id}`;
    group.add(stream);
    const drops = new T.InstancedMesh(
      new T.SphereGeometry(radius * 1.2, 6, 4),
      material,
      12,
    );
    // The drops fall along the stream, so the stream's bounds, grown by a
    // drop's size, hold every one of them wherever it is on its arc.
    stream.geometry.computeBoundingSphere();
    drops.boundingSphere = stream.geometry.boundingSphere.clone();
    drops.boundingSphere.radius += radius * 1.2 * 2.6;
    group.add(drops);
    farExcluded.add(stream).add(drops);
    const dummy = new T.Object3D();
    for (let i = 0; i < drops.count; i++) {
      dummy.position.copy(point(i / drops.count));
      dummy.scale.set(0.75, 1.2 + (i / drops.count) * 1.4, 0.75);
      dummy.updateMatrix();
      drops.setMatrixAt(i, dummy.matrix);
    }
    body.jets.push({ stream, drops, point, phase, duration, dummy });
    const period = duration / drops.count;
    addSource(id, {
      x: end[0],
      z: end[2],
      radius: 0.075,
      strength: 0.004,
      interval: period,
      phase: (period - (phase % period)) % period,
    });
    return stream;
  }

  function update(dt) {
    if (!Number.isFinite(dt) || dt <= 0) return;
    dt = Math.min(dt, 0.05);
    time += dt;
    pendingDt = Math.min(0.05, pendingDt + dt);
    for (const body of bodies) {
      for (const source of body.sources)
        if (time >= source.next) {
          disturb(
            body.config.id,
            source.x,
            source.z,
            source.strength,
            source.radius,
          );
          source.next +=
            source.interval *
            (Math.floor((time - source.next) / source.interval) + 1);
        }
      for (const jet of body.jets) {
        for (let i = 0; i < jet.drops.count; i++) {
          const f =
            ((time + jet.phase) / jet.duration + i / jet.drops.count) % 1;
          jet.point(f, jet.dummy.position);
          jet.dummy.scale.set(0.75, 1.2 + f * 1.4, 0.75);
          jet.dummy.updateMatrix();
          jet.drops.setMatrixAt(i, jet.dummy.matrix);
        }
        jet.drops.instanceMatrix.needsUpdate = true;
      }
    }
  }

  /**
   * The bodies `camera` sees; those it does not drop the impacts that were
   * waiting for them. The scene's transforms must be up to date.
   */
  function see(camera) {
    projectionView.multiplyMatrices(
      camera.projectionMatrix,
      camera.matrixWorldInverse,
    );
    frustum.setFromProjectionMatrix(projectionView, camera.coordinateSystem);
    // The surface's flat box, not its bounding sphere: a long pool's sphere
    // reaches far past its banks and would keep it capturing out of view.
    const visible = bodies.filter(
      (body) =>
        body.mesh.visible &&
        frustum.intersectsBox(
          visibleBox.copy(body.mesh.geometry.boundingBox).applyMatrix4(body.mesh.matrixWorld),
        ),
    );
    for (const body of bodies) {
      body.inView = visible.includes(body);
      if (!body.inView) body.impulses.length = 0;
    }
    return visible;
  }

  /** The simulated time the solver has yet to step through, taken once. */
  function takePending() {
    const dt = pendingDt;
    pendingDt = 0;
    return dt;
  }

  /**
   * Which of `visible` draw a new reflection this frame. One a frame after
   * warm-up; basins and river cache theirs independently.
   */
  function dueReflections(visible) {
    return visible
      .filter(
        (b) =>
          wallTime - b.lastReflection >=
          settings.interval * (b.config.reflectionEvery ?? 1),
      )
      .sort((a, b) => a.lastReflection - b.lastReflection)
      .filter((b, i) => !b.reflectionReady || i === 0);
  }

  /** Records `body`'s new reflection, and the draws and triangles it took. */
  function reflected(body, draws, triangles) {
    body.lastCapture[0] = draws;
    body.lastCapture[1] = triangles;
    body.reflections++;
    body.lastReflection = wallTime;
    body.reflectionReady = true;
  }

  /**
   * Hides every surface and what the captures leave out; a `reflection` also
   * leaves out what it would show as a pixel or two while the view is far out.
   * Returns what shows it all again.
   */
  function hideForCapture({ reflection }) {
    const hidden = [
      ...bodies.map((body) => body.mesh),
      ...captureExcluded,
      ...(reflection && farCaptures ? farExcluded : []),
    ].filter((object) => object.visible);
    for (const object of hidden) object.visible = false;
    return () => {
      for (const object of hidden) object.visible = true;
    };
  }

  function setQuality(value) {
    if (!QUALITY[value] || quality === value) return false;
    quality = value;
    settings = QUALITY[value];
    for (const body of bodies) layField(body);
    return true;
  }

  /** What every renderer's water reports alike. */
  function diagnostics() {
    return {
      model: "shallow-water + gravity/capillary waves",
      quality,
      time,
      farCaptures,
      bodies: bodies.map((b) => ({
        id: b.config.id,
        resolution: [...b.resolution],
        maxStep: b.maxStep,
        reflectionReady: b.reflectionReady,
        reflectionSize: [b.reflection.width, b.reflection.height],
        reflectionDrawn: [b.reflection.viewport.z, b.reflection.viewport.w],
        inView: b.inView,
        reflections: b.reflections,
        // Draw calls and triangles of its last reflection capture.
        lastCapture: [...b.lastCapture],
        impulses: b.impulses.length,
        sources: b.sources.length,
        vertices: b.mesh.geometry.attributes.position.count,
        surface: b.config.y,
      })),
    };
  }

  /**
   * What the half-float cells (height, two velocities, foam) read back from the
   * solver hold. `row(z)` says where the field's row z lies in them.
   */
  function measure(body, pixels, row = (z) => z) {
    const [width, height] = body.resolution,
      { data } = body.field.image;
    let maxHeight = 0,
      maxVelocity = 0,
      foam = 0,
      energy = 0,
      finite = true,
      dryError = 0,
      activeCells = 0;
    for (let z = 0; z < height; z++)
      for (let x = 0; x < width; x++) {
        const i = (row(z) * width + x) * 4,
          [h, vx, vz, f] = [0, 1, 2, 3].map((c) => T.DataUtils.fromHalfFloat(pixels[i + c]));
        finite &&= Number.isFinite(h + vx + vz + f);
        maxHeight = Math.max(maxHeight, Math.abs(h));
        maxVelocity = Math.max(maxVelocity, Math.hypot(vx, vz));
        foam = Math.max(foam, f);
        energy += h * h;
        if (Math.abs(h) > 0.00005) activeCells++;
        if (!data[(z * width + x) * 4 + 3])
          dryError = Math.max(dryError, Math.abs(h) + Math.abs(vx) + Math.abs(vz));
      }
    return { finite, maxHeight, maxVelocity, foam, energy, dryError, activeCells };
  }

  function dispose() {
    group.removeFromParent();
    const geometries = new Set(),
      materials = new Set();
    group.traverse((o) => {
      if (o.geometry) geometries.add(o.geometry);
      if (o.material) materials.add(o.material);
    });
    for (const geometry of geometries) geometry.dispose();
    for (const material of materials) material.dispose();
    for (const body of bodies) body.field.dispose();
  }

  return {
    group,
    bodies,
    captureExcluded,
    get time() {
      return time;
    },
    get settings() {
      return settings;
    },
    addBody,
    addSource,
    addJet,
    disturb,
    update,
    see,
    takePending,
    /** Moves on the clock that spaces reflections, which runs while the water stands still. */
    passTime(dt) {
      wallTime += Math.max(0, dt);
    },
    dueReflections,
    reflected,
    hideForCapture,
    // Hidden from refraction and reflection captures, kept in shadows and the main view.
    excludeFromCaptures(...objects) {
      for (const object of objects) if (object) captureExcluded.add(object);
    },
    // Hidden from reflection captures only while far captures are on: things a
    // reflection seen from the zoomed-out overview shrinks to a pixel or two.
    excludeFromFarCaptures(...objects) {
      for (const object of objects) if (object) farExcluded.add(object);
    },
    setFarCaptures(on) {
      farCaptures = on;
    },
    setQuality,
    diagnostics,
    measure,
    dispose,
  };
}
