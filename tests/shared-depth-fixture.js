import * as THREE from "three";
import { defaultState } from "../src/game/save.js";
import { createInteriorWalker } from "../src/interior-movement.js";
import { tslRoomShading } from "../src/render/room-shading.js";
import { ROOMS } from "../src/rooms.js";
import { PUB } from "../src/pub/layout.js";
import { INN } from "../src/thistledown/layout.js";
import { FLOORS, LADDERS } from "../src/windmill/layout.js";

// Finds where two surfaces that look different lie at one depth, so the depth
// test picks one or the other from one frame to the next and the place flickers
// as the visitor moves. Served by Vite and imported in a page by
// tests/room-surfaces.spec.js.
//
// From each eye it draws the six faces of a cube: first the depth of the
// nearest surface at each pixel, then every surface again with the depth test
// off, keeping only fragments within `EPSILON` of that nearest depth, once
// keeping the least of each look's numbers and once the most. Where they
// differ, two looks share the pixel's front.

// The game's 24-bit depth buffer, with its near plane at 0.06 m, tells apart
// depths z²/(0.06 · 2²⁴) ≈ 1e-6 · z² metres apart: 4 µm at 2 m, 0.1 mm at
// 10 m. Fragments within four of those steps can tie, and 0.05 mm more covers
// rounding in these passes. Surfaces that merely cross are then flagged only
// along a line, which the erosion below removes.
const EPSILON = 0.00005,
  EPSILON_PER_SQUARE_METRE = 4e-6;
// The eye's height in a room without stairs (src/interior.js).
const EYE = 2.45;

const vertexShader = /* glsl */ `
  varying float vViewZ;
  varying vec2 vUv;
  varying vec3 vTint;
  void main() {
    vec4 mv = vec4(position, 1.0);
    #ifdef USE_INSTANCING
      mv = instanceMatrix * mv;
    #endif
    mv = modelViewMatrix * mv;
    vViewZ = -mv.z;
    vUv = uv;
    vTint = vec3(1.0);
    #ifdef USE_COLOR
      vTint *= color.rgb;
    #endif
    #ifdef USE_INSTANCING_COLOR
      vTint *= instanceColor;
    #endif
    gl_Position = projectionMatrix * mv;
  }
`;
// A cut-out's clear parts are not a surface: leaves, lettering on glass.
const cutOut = /* glsl */ `
  uniform sampler2D cutMap;
  uniform mat3 cutTransform;
  uniform float cutBelow;
  uniform float cutOpacity;
  void cut() {
    if (cutBelow > 0.0 && texture2D(cutMap, (cutTransform * vec3(vUv, 1.0)).xy).a * cutOpacity < cutBelow) discard;
  }
`;
const depthShader = /* glsl */ `
  varying float vViewZ;
  varying vec2 vUv;
  varying vec3 vTint;
  ${cutOut}
  void main() {
    cut();
    gl_FragColor = vec4(vViewZ, 0.0, 0.0, 1.0);
  }
`;
// What each fragment near the front leaves: in red the look of a surface that
// writes depth, in green the look of one that does not (a see-through decal,
// which loses to whatever lies under it), in blue where a textured writer's
// texture lands and in alpha its tint. Others leave `neutral`, which neither
// the least nor the most keeps.
const lookShader = /* glsl */ `
  varying float vViewZ;
  varying vec2 vUv;
  varying vec3 vTint;
  uniform sampler2D front;
  uniform vec2 size;
  uniform float look;
  uniform float writes;
  uniform float textured;
  uniform float neutral;
  ${cutOut}
  void main() {
    cut();
    float nearest = texture2D(front, gl_FragCoord.xy / size).r;
    if (abs(vViewZ - nearest) > ${EPSILON} + nearest * nearest * ${EPSILON_PER_SQUARE_METRE}) discard;
    if (writes > 0.5)
      gl_FragColor = vec4(look, neutral, textured > 0.5 ? vUv.x * 3.17 + vUv.y : neutral, dot(vTint, vec3(0.299, 0.587, 0.114)));
    else gl_FragColor = vec4(neutral, look, neutral, neutral);
  }
`;

/** Builds a room as its door would, with the game's shading, and a walker for it. */
export async function openRoom(id) {
  const create = await ROOMS[id].load();
  const room = create({ state: defaultState(), save() {}, shading: tslRoomShading });
  room.enter?.();
  return { room, walker: createInteriorWalker(room.layout) };
}

/**
 * A spot on each storey above the door's, at the head of its stair or ladder,
 * for `reachableEyes`' `levels`.
 */
export function upperStoreys(id) {
  const atHead = ({ minX, maxX, topZ }) => ({ x: (minX + maxX) / 2, z: topZ - 0.4 });
  if (id === "heron") return [{ level: "loft", ...atHead(PUB.stair) }];
  if (id === "thistledown") return [{ level: "upper", ...atHead(INN.stair) }];
  if (id === "windmill") return LADDERS.map((l) => ({ level: FLOORS[l.to].id, ...l.head }));
  return [];
}

/**
 * Where a visitor's eye can be, every `step` metres of the floor they can walk
 * to from the door, and from each of `levels`: `{ level, x, z }`, a place on
 * another storey (the room's `place` stands the walker on it).
 */
export function reachableEyes({ room, walker }, { step = 0.8, levels = [] } = {}) {
  const eyes = [];
  for (const start of [room.layout.spawn, ...levels]) {
    if (start.level) room.place({ level: start.level });
    const from = nearestClear(walker, start);
    if (!from) throw new Error(`Nobody can stand near ${start.level} ${start.x}, ${start.z}`);
    const at = (i, j) => ({ x: from.x + i * step, z: from.z + j * step });
    // Every 5 cm of the way from one to the next is clear.
    const clear = (p, q) => {
      for (let t = 0; t <= 1; t += 0.05 / step)
        if (walker.blocked(p.x + (q.x - p.x) * t, p.z + (q.z - p.z) * t)) return false;
      return true;
    };
    const seen = new Set(["0,0"]),
      queue = [[0, 0]];
    while (queue.length) {
      const [i, j] = queue.shift(),
        p = at(i, j);
      walker.place(p);
      eyes.push({ x: p.x, y: room.eyeAt?.(walker) ?? EYE, z: p.z });
      for (const [di, dj] of [
        [1, 0],
        [-1, 0],
        [0, 1],
        [0, -1],
      ]) {
        const key = `${i + di},${j + dj}`;
        if (seen.has(key) || !clear(p, at(i + di, j + dj))) continue;
        seen.add(key);
        queue.push([i + di, j + dj]);
      }
    }
  }
  room.enter?.();
  return eyes;
}

/** The clear place nearest `p`, within a metre. */
function nearestClear(walker, p) {
  for (let r = 0; r <= 1; r += 0.05)
    for (let a = 0; a < Math.PI * 2; a += r ? 0.1 / r : 7) {
      const x = p.x + Math.cos(a) * r,
        z = p.z + Math.sin(a) * r;
      if (!walker.blocked(x, z)) return { x, z };
    }
  return null;
}

const FACES = [
  [1, 0, 0],
  [-1, 0, 0],
  [0, 0, 1],
  [0, 0, -1],
  [0, 1, 0],
  [0, -1, 0],
];

/**
 * Looks all round from each eye in `eyes` and returns where two different
 * looks share the front: per pair of looks and place, the pixels.
 */
export function sharedFronts(room, eyes, { size = 384 } = {}) {
  const probe = createProbe(room, size),
    camera = new THREE.PerspectiveCamera(90, 1, 0.06, 60),
    found = new Map();
  for (const eye of eyes) {
    probe.standAt(eye);
    camera.position.set(eye.x, eye.y, eye.z);
    for (const [fx, fy, fz] of FACES) {
      camera.up.set(0, fy ? 0 : 1, fy ? -1 : 0);
      camera.lookAt(eye.x + fx, eye.y + fy, eye.z + fz);
      camera.updateMatrixWorld();
      for (const spot of probe.look(camera)) {
        const place = spot.at.map((v) => Math.round(v * 4) / 4);
        const key = `${spot.looks}|${spot.kind}|${place}`;
        const entry = found.get(key) ?? { ...spot, from: eye, pixels: 0 };
        entry.pixels++;
        found.set(key, entry);
      }
    }
  }
  probe.dispose();
  return [...found.values()].sort((p, q) => q.pixels - p.pixels);
}

function createProbe(room, width, height = width) {
  const canvas = document.createElement("canvas");
  const renderer = new THREE.WebGLRenderer({ canvas, antialias: false, preserveDrawingBuffer: true });
  renderer.setPixelRatio(1);
  renderer.setSize(width, height, false);
  renderer.autoClear = false;
  // Keeping the least and the most of a float target blends it.
  renderer.extensions.get("EXT_float_blend");
  const gl = renderer.getContext();
  const clear = (value, depth) => {
    renderer.state.buffers.color.setMask(true);
    renderer.state.buffers.depth.setMask(true);
    gl.clearColor(value, value, value, value);
    gl.clearDepth(1);
    gl.clear(gl.COLOR_BUFFER_BIT | (depth ? gl.DEPTH_BUFFER_BIT : 0));
  };
  const target = () =>
    new THREE.WebGLRenderTarget(width, height, {
      type: THREE.FloatType,
      format: THREE.RGBAFormat,
      minFilter: THREE.NearestFilter,
      magFilter: THREE.NearestFilter,
    });
  const depthTarget = target(),
    leastTarget = target(),
    mostTarget = target();
  const { scene } = room;

  // Each material the room draws with is a look, numbered from 1.
  const looks = new Map(),
    names = [""];
  const passes = { depth: new Map(), least: new Map(), most: new Map() };
  function proxies(material, mesh) {
    if (looks.has(material)) return;
    const look = looks.size + 1;
    looks.set(material, look);
    names.push(nameOf(material, mesh));
    const map = material.map ?? material.alphaMap ?? null,
      cuts = !!map && (material.transparent || material.alphaTest > 0);
    if (map) map.updateMatrix();
    const shared = {
      cutMap: { value: map },
      cutTransform: { value: map ? map.matrix : new THREE.Matrix3() },
      cutBelow: { value: cuts ? Math.max(material.alphaTest, 0.02) : 0 },
      cutOpacity: { value: material.opacity },
    };
    // A surface with no depth test can lose to nothing; one with a depth
    // offset wins over what lies under it.
    const drawn = material.depthTest && !material.polygonOffset,
      writes = material.depthWrite;
    const make = (fragmentShader, extra) =>
      new THREE.ShaderMaterial({
        vertexShader,
        fragmentShader,
        side: material.side,
        vertexColors: material.vertexColors,
        uniforms: { ...shared, ...extra },
      });
    const depth = make(depthShader);
    depth.visible = material.depthTest && writes;
    passes.depth.set(material, depth);
    for (const [pass, equation, neutral] of [
      ["least", THREE.MinEquation, 1e9],
      ["most", THREE.MaxEquation, -1e9],
    ]) {
      const m = make(lookShader, {
        front: { value: depthTarget.texture },
        size: { value: new THREE.Vector2(width, height) },
        look: { value: look },
        writes: { value: writes ? 1 : 0 },
        textured: { value: material.map ? 1 : 0 },
        neutral: { value: neutral },
      });
      Object.assign(m, {
        visible: drawn,
        depthTest: false,
        depthWrite: false,
        blending: THREE.CustomBlending,
        blendEquation: equation,
        blendSrc: THREE.OneFactor,
        blendDst: THREE.OneFactor,
      });
      passes[pass].set(material, m);
    }
  }
  const originals = new Map(),
    hidden = [];
  const take = () =>
    scene.traverse((o) => {
      if (o.isMesh && !originals.has(o)) {
        originals.set(o, o.material);
        for (const m of [o.material].flat()) proxies(m, o);
      } else if ((o.isPoints || o.isLine || o.isSprite) && o.visible) {
        hidden.push(o);
        o.visible = false;
      }
    });
  take();
  const background = scene.background;
  const use = (pass) => {
    for (const [mesh, material] of originals)
      mesh.material = pass
        ? Array.isArray(material)
          ? material.map((m) => passes[pass].get(m))
          : passes[pass].get(material)
        : material;
  };

  const n = width * height,
    depth = new Float32Array(n * 4),
    least = new Float32Array(n * 4),
    most = new Float32Array(n * 4),
    flagged = new Uint8Array(n);
  const unproject = new THREE.Matrix4();
  return {
    /** The room as it is drawn with the eye here: all of a house's rooms, say. */
    standAt(eye) {
      if (room.sun?.shadow) room.sun.shadow.needsUpdate = true;
      // The room's own rules run on its own materials.
      use(null);
      scene.background = background;
      room.update?.(0, false, { dt: 1 / 60, alpha: 1, eye: new THREE.Vector3(eye.x, eye.y, eye.z) });
      scene.updateMatrixWorld(true);
      // A room may hide or swap meshes as the eye moves: take any it added.
      take();
    },
    /** Where two looks share the front in this camera's view, a pixel each. */
    look(camera) {
      scene.background = null;
      use("depth");
      renderer.setRenderTarget(depthTarget);
      clear(1e9, true);
      renderer.render(scene, camera);
      for (const [pass, fill, buffer, t] of [
        ["least", 1e9, least, leastTarget],
        ["most", -1e9, most, mostTarget],
      ]) {
        use(pass);
        renderer.setRenderTarget(t);
        clear(fill, false);
        renderer.render(scene, camera);
        renderer.readRenderTargetPixels(t, 0, 0, width, height, buffer);
      }
      renderer.readRenderTargetPixels(depthTarget, 0, 0, width, height, depth);
      use(null);
      scene.background = background;
      for (let i = 0; i < n; i++) {
        const k = i * 4;
        flagged[i] =
          least[k] < 1e8 &&
          (least[k] !== most[k] ||
            least[k + 1] < 1e8 ||
            (least[k + 2] < 1e8 && most[k + 2] - least[k + 2] > 0.01) ||
            most[k + 3] - least[k + 3] > 0.02)
            ? 1
            : 0;
      }
      // A line where two surfaces meet at an edge also shares a depth; a place
      // they cover together is at least three pixels across.
      const spots = [];
      unproject.copy(camera.projectionMatrixInverse);
      for (let y = 1; y < height - 1; y++)
        for (let x = 1; x < width - 1; x++) {
          const i = y * width + x;
          if (!flagged[i]) continue;
          let all = true;
          for (let dy = -1; dy <= 1 && all; dy++)
            for (let dx = -1; dx <= 1; dx++)
              if (!flagged[i + dy * width + dx]) {
                all = false;
                break;
              }
          if (!all) continue;
          const k = i * 4,
            decal = least[k + 1] < 1e8,
            a = decal ? least[k + 1] : least[k],
            b = decal ? least[k] : most[k],
            kind = decal
              ? "decal"
              : a !== b
                ? "looks"
                : most[k + 3] - least[k + 3] > 0.02
                  ? "tint"
                  : "mapping";
          const at = worldAt(x, y),
            across = worldAt(x + 1, y).sub(at),
            up = worldAt(x, y + 1).sub(at),
            facing = across.cross(up).normalize();
          spots.push({
            looks: [names[a], names[b]],
            kind,
            at: at.toArray().map((v) => +v.toFixed(3)),
            facing: facing.toArray().map((v) => +v.toFixed(2)),
          });
        }
      return spots;
      // Back along a pixel's ray to the front's distance.
      function worldAt(x, y) {
        const ray = new THREE.Vector3(((x + 0.5) / width) * 2 - 1, ((y + 0.5) / height) * 2 - 1, 1).applyMatrix4(unproject);
        return ray.multiplyScalar(depth[(y * width + x) * 4] / -ray.z).applyMatrix4(camera.matrixWorld);
      }
    },
    dispose() {
      use(null);
      for (const o of hidden) o.visible = true;
      scene.background = background;
      renderer.setRenderTarget(null);
      for (const t of [depthTarget, leastTarget, mostTarget]) t.dispose();
      for (const pass of Object.values(passes)) for (const m of pass.values()) m.dispose();
      renderer.dispose();
    },
  };
}

function nameOf(material, mesh) {
  const bits = [mesh.name || material.name || material.type];
  if (material.color) bits.push(`#${material.color.getHexString()}`);
  if (material.map) bits.push(`map ${material.map.image?.width ?? "?"}px`);
  if (material.vertexColors) bits.push("tinted");
  if (material.side === THREE.DoubleSide) bits.push("double");
  if (material.transparent) bits.push("see-through");
  return bits.join(" ");
}
