import * as T from "three";
import {
  simulationVertex,
  simulationFragment,
  waterVertex,
  waterFragment,
} from "./water-shaders.js";
import { STEP_IMPULSES, createWaterBodies, waterTimeStep } from "./water-bodies.js";
import { boundsToPixels, clipBoxBounds, mergeRects } from "./water-bounds.js";
import { sampleWaterField } from "./water-field.js";
import { createMirror } from "./water-mirror.js";
export { sampleWaterField, waterTimeStep };

export function createWaterSystem(scene, { quality = "high" } = {}) {
  const pools = createWaterBodies(scene, { quality, surface: surfaceMaterial, jet: jetMaterial }),
    { bodies } = pools,
    reflect = createMirror();
  const zero = new T.DataTexture(new Uint8Array(4), 1, 1);
  zero.needsUpdate = true;
  const sceneTarget = new T.WebGLRenderTarget(1, 1, { type: T.HalfFloatType });
  sceneTarget.depthTexture = new T.DepthTexture(1, 1, T.UnsignedIntType);
  const simScene = new T.Scene(),
    simCamera = new T.Camera();
  const simMaterial = new T.ShaderMaterial({
    name: "Shallow water · staggered velocity / continuity",
    vertexShader: simulationVertex,
    fragmentShader: simulationFragment,
    depthTest: false,
    depthWrite: false,
    uniforms: {
      uState: { value: zero },
      uField: { value: zero },
      uTexel: { value: new T.Vector2() },
      uSize: { value: new T.Vector2() },
      uDt: { value: 0 },
      uTime: { value: 0 },
      uPass: { value: 0 },
      uOpenEnds: { value: 0 },
      uImpulses: { value: Array.from({ length: STEP_IMPULSES }, () => new T.Vector4()) },
    },
  });
  const quad = new T.Mesh(new T.PlaneGeometry(2, 2), simMaterial);
  quad.frustumCulled = false;
  simScene.add(quad);
  const projectionView = new T.Matrix4(),
    clipCorner = new T.Vector4(),
    clipCorners = new Float64Array(24),
    clipBounds = { minX: 0, minY: 0, maxX: 0, maxY: 0 },
    refractionRects = [];
  // How far the water shader's refraction samples can land from a surface's
  // pixel, in normalized device coordinates: its largest offset is 0.014 of the
  // screen, or 0.028 here. The rest covers the sampler's filtering.
  const REFRACTION_REACH = 0.032;
  let refractionResolved = 1;
  const clipPlane = new T.Plane(new T.Vector3(0, 1, 0), 0);
  const savedViewport = new T.Vector4(),
    savedScissor = new T.Vector4();
  const savedClear = new T.Color(),
    viewDirection = new T.Vector3(),
    drawingBufferSize = new T.Vector2();
  let renderFrame = 0,
    initialized = false,
    gpuSimulation = true;
  let disposed = false,
    lastCaptureCount = 0,
    totalSteps = 0,
    shared = null,
    refractionSource = "scene capture";

  // The targets and uniforms that go with a body's grid, for a new one.
  function allocate(body) {
    for (const target of body.states || []) target.dispose();
    const [width, height] = body.resolution,
      { reflection } = pools.settings;
    body.states = Array.from(
      { length: 2 },
      () =>
        new T.WebGLRenderTarget(width, height, {
          type: T.HalfFloatType,
          minFilter: T.LinearFilter,
          magFilter: T.LinearFilter,
          depthBuffer: false,
        }),
    );
    body.read = 0;
    body.needsClear = true;
    const u = body.mesh.material.uniforms;
    u.uField.value = body.field;
    u.uState.value = zero;
    u.uTexel.value.set(1 / width, 1 / height);
    body.reflection.setSize(reflection, reflection);
    u.uReflectionReady.value = 0;
  }

  function surfaceMaterial(config) {
    const uniforms = T.UniformsUtils.merge([
      T.UniformsLib.lights,
      T.UniformsLib.fog,
      {
        uTime: { value: pools.time },
        uAmplitude: { value: config.amplitude },
        uSize: { value: new T.Vector2(...config.size) },
        uTexel: { value: new T.Vector2() },
        uField: { value: zero },
        uState: { value: zero },
        uReflection: { value: null },
        uReflectionMatrix: { value: new T.Matrix4() },
        uReflectionScale: { value: new T.Vector2(1, 1) },
        uScene: { value: null },
        uDepth: { value: null },
        uInvProjection: { value: new T.Matrix4() },
        uCameraWorld: { value: new T.Matrix4() },
        uViewport: { value: new T.Vector2(1, 1) },
        uViewDirection: { value: new T.Vector3() },
        uIsOrthographic: { value: 1 },
        uReflectionReady: { value: 0 },
        uAbsorption: { value: new T.Vector3(...config.absorption) },
        uScatter: { value: new T.Color(config.scatter) },
        uSunDirection: { value: new T.Vector3(-16, 32, 15).normalize() },
        uSunColor: { value: new T.Color("#fff0d6").multiplyScalar(2.4) },
        uSkyColor: { value: new T.Color("#abc2a1") },
        uDusk: { value: 0 },
        uRoughness: { value: config.roughness },
      },
    ]);
    // UniformsUtils clones textures: these render targets must remain live shared inputs.
    uniforms.uScene.value = sceneTarget.texture;
    uniforms.uDepth.value = sceneTarget.depthTexture;
    return new T.ShaderMaterial({
      name: `Physical water · ${config.id}`,
      uniforms,
      vertexShader: waterVertex,
      fragmentShader: waterFragment,
      lights: true,
      fog: true,
    });
  }

  // A falling stream glints along its length.
  function jetMaterial(look, body) {
    const material = new T.MeshPhysicalMaterial(look);
    material.onBeforeCompile = (shader) => {
      shader.uniforms.uJetTime = body.mesh.material.uniforms.uTime;
      shader.vertexShader = "varying float vJetAlong;\n" + shader.vertexShader;
      shader.vertexShader = shader.vertexShader.replace(
        "#include <begin_vertex>",
        "#include <begin_vertex>\nvJetAlong = uv.x;",
      );
      shader.fragmentShader =
        "uniform float uJetTime; varying float vJetAlong;\n" +
        shader.fragmentShader;
      shader.fragmentShader = shader.fragmentShader.replace(
        "#include <alphamap_fragment>",
        "#include <alphamap_fragment>\ndiffuseColor.a *= .68 + .32 * sin(vJetAlong * 105.0 - uJetTime * 24.0);",
      );
    };
    return material;
  }

  function addBody(options) {
    const body = pools.addBody(options),
      { reflection } = pools.settings;
    body.reflection = new T.WebGLRenderTarget(reflection, reflection, {
      type: T.HalfFloatType,
    });
    body.mesh.material.uniforms.uReflection.value = body.reflection.texture;
    body.mesh.onBeforeRender = resolveSharedScene;
    allocate(body);
    return body;
  }

  function update(dt) {
    if (disposed) return;
    pools.update(dt);
    for (const body of bodies) body.mesh.material.uniforms.uTime.value = pools.time;
  }

  function simulate(renderer, body, dt) {
    if (body.needsClear) {
      renderer.setClearColor(0, 0);
      for (const target of body.states) {
        renderer.setRenderTarget(target);
        renderer.clear();
      }
      body.needsClear = false;
    }
    if (!gpuSimulation) return;
    const u = simMaterial.uniforms;
    u.uField.value = body.field;
    u.uTexel.value.set(1 / body.resolution[0], 1 / body.resolution[1]);
    u.uSize.value.set(...body.config.size);
    u.uOpenEnds.value = (body.config.openEnds ?? !body.config.radius) ? 1 : 0;
    const count = Math.ceil(dt / body.maxStep);
    if (count) {
      u.uDt.value = dt / count;
      for (let step = 0; step < count; step++) {
        for (const impulse of u.uImpulses.value) impulse.set(0, 0, 1, 0);
        if (step === 0)
          body.impulses
            .splice(0, STEP_IMPULSES)
            .forEach((p, i) => u.uImpulses.value[i].copy(p));
        for (let pass = 0; pass < 2; pass++) {
          u.uPass.value = pass;
          u.uState.value = body.states[body.read].texture;
          renderer.setRenderTarget(body.states[1 - body.read]);
          renderer.render(simScene, simCamera);
          body.read = 1 - body.read;
        }
        totalSteps++;
      }
    }
    body.mesh.material.uniforms.uState.value = body.states[body.read].texture;
  }

  function captureReflection(renderer, camera, body) {
    const { reflection } = body,
      u = body.mesh.material.uniforms,
      view = reflect(
        camera,
        body,
        pools.settings.reflection,
        renderer.getDrawingBufferSize(drawingBufferSize),
      );
    u.uReflectionScale.value.copy(view.scale);
    u.uReflectionMatrix.value
      .set(0.5, 0, 0, 0.5, 0, 0.5, 0, 0.5, 0, 0, 0.5, 0.5, 0, 0, 0, 1)
      .multiply(view.toClip);
    const { x0, y0, x1, y1 } = view.part ?? {
      x0: 0,
      y0: 0,
      x1: reflection.width,
      y1: reflection.height,
    };
    reflection.viewport.set(x0, y0, x1 - x0, y1 - y0);
    reflection.scissor.copy(reflection.viewport);
    reflection.scissorTest = !!view.part;
    clipPlane.constant = -body.config.y + 0.015;
    renderer.clippingPlanes = [clipPlane];
    renderer.setRenderTarget(reflection);
    if (!renderer.autoClear) renderer.clear();
    const { info } = renderer,
      calls = info.autoReset ? 0 : info.render.calls,
      triangles = info.autoReset ? 0 : info.render.triangles;
    renderer.render(scene, view.camera);
    pools.reflected(body, info.render.calls - calls, info.render.triangles - triangles);
    u.uReflectionReady.value = 1;
    lastCaptureCount++;
  }

  // The caller's main pass can supply refraction when its target has one RGBA or
  // 11-11-10 color attachment and a 24-bit depth buffer that blit into sceneTarget's formats.
  function canShare(renderer, target) {
    return (
      gpuSimulation &&
      target?.isWebGLRenderTarget === true &&
      !target.isWebGLCubeRenderTarget &&
      !target.isWebGL3DRenderTarget &&
      !target.isWebGLArrayRenderTarget &&
      target.textures.length === 1 &&
      (target.texture.format === T.RGBAFormat ||
        target.texture.type === T.UnsignedInt101111Type) &&
      !target.texture.generateMipmaps &&
      target.depthBuffer &&
      !target.stencilBuffer &&
      (!target.depthTexture ||
        target.depthTexture.type === T.UnsignedIntType) &&
      // Reading a render-to-texture multisampled target ends its multisampling.
      !(
        target.samples > 0 &&
        renderer.extensions.has("WEBGL_multisampled_render_to_texture")
      )
    );
  }

  // The screen rectangles the visible surfaces can refract from, in pixels of
  // sceneTarget: each body's bounds, grown by how far the shader's refraction
  // offset reaches, in `refractionRects`. Returns how many are in use.
  function findRefractionRects(visible, width, height) {
    let count = 0;
    for (const body of visible) {
      const box = body.mesh.geometry.boundingBox;
      for (let i = 0; i < 8; i++) {
        clipCorner
          .set(
            i & 1 ? box.max.x : box.min.x,
            i & 2 ? box.max.y : box.min.y,
            i & 4 ? box.max.z : box.min.z,
            1,
          )
          .applyMatrix4(body.mesh.matrixWorld)
          .applyMatrix4(projectionView);
        clipCorners[i * 3] = clipCorner.x;
        clipCorners[i * 3 + 1] = clipCorner.y;
        clipCorners[i * 3 + 2] = clipCorner.w;
      }
      if (!clipBoxBounds(clipCorners, clipBounds)) continue;
      const rect = (refractionRects[count] ??= { x0: 0, y0: 0, x1: 0, y1: 0 });
      if (boundsToPixels(clipBounds, REFRACTION_REACH, width, height, rect)) count++;
    }
    return mergeRects(refractionRects, count);
  }

  // Runs as the first visible surface is drawn into the armed target: every opaque
  // object is already rasterized, so a blit of the surfaces' parts of the screen
  // resolves their color and depth. Resolving is a large share of the water's cost,
  // and nothing samples sceneTarget outside these rectangles.
  function resolveSharedScene(renderer, _scene, camera) {
    if (
      !shared ||
      camera !== shared.camera ||
      renderer.getRenderTarget() !== shared.target
    )
      return;
    const gl = renderer.getContext(),
      state = renderer.state;
    const source = renderer.properties.get(shared.target);
    const read =
      source.__webglMultisampledFramebuffer || source.__webglFramebuffer;
    const draw = renderer.properties.get(sceneTarget).__webglFramebuffer;
    const { visible } = shared;
    shared = null;
    if (!read || !draw) return;
    refractionSource = "main pass";
    const scissor = renderer.getScissorTest();
    if (scissor) state.setScissorTest(false);
    state.bindFramebuffer(gl.READ_FRAMEBUFFER, read);
    state.bindFramebuffer(gl.DRAW_FRAMEBUFFER, draw);
    const { width, height } = sceneTarget,
      count = findRefractionRects(visible, width, height);
    let resolved = 0;
    for (let i = 0; i < count; i++) {
      const { x0, y0, x1, y1 } = refractionRects[i];
      gl.blitFramebuffer(
        x0,
        y0,
        x1,
        y1,
        x0,
        y0,
        x1,
        y1,
        gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT,
        gl.NEAREST,
      );
      resolved += (x1 - x0) * (y1 - y0);
    }
    refractionResolved = resolved / (width * height);
    state.bindFramebuffer(gl.READ_FRAMEBUFFER, null);
    state.bindFramebuffer(gl.DRAW_FRAMEBUFFER, read);
    if (scissor) state.setScissorTest(true);
  }

  function setSceneTarget(renderer, width, height, format, type) {
    if (sceneTarget.texture.type !== type) {
      sceneTarget.texture.format = format;
      sceneTarget.texture.type = type;
      sceneTarget.dispose();
    }
    if (sceneTarget.width !== width || sceneTarget.height !== height)
      sceneTarget.setSize(width, height);
    renderer.initRenderTarget(sceneTarget);
  }

  function render(renderer, camera, { dt = 0, dusk = 0, sun, target } = {}) {
    shared = null;
    if (disposed) return;
    if (!initialized) {
      gpuSimulation = renderer.extensions.has("EXT_color_buffer_float");
      if (!gpuSimulation) {
        // Keep the same optical/wave model on GPUs without float render attachments;
        // the refraction capture switches to bytes in setSceneTarget.
        for (const body of bodies)
          body.reflection.texture.type = T.UnsignedByteType;
      }
      initialized = true;
    }
    pools.passTime(dt);
    camera.updateMatrixWorld();
    if (scene.matrixWorldAutoUpdate) scene.updateMatrixWorld();
    projectionView.multiplyMatrices(
      camera.projectionMatrix,
      camera.matrixWorldInverse,
    );
    const visible = pools.see(camera),
      step = pools.takePending();
    lastCaptureCount = 0;
    if (!visible.length) return;
    const previousTarget = renderer.getRenderTarget(),
      previousToneMapping = renderer.toneMapping;
    const previousClipping = renderer.clippingPlanes,
      previousShadow = renderer.shadowMap.autoUpdate;
    const previousMatrixUpdate = scene.matrixWorldAutoUpdate;
    const previousXr = renderer.xr.enabled,
      previousScissorTest = renderer.getScissorTest();
    const previousClearAlpha = renderer.getClearAlpha();
    const shown = [];
    renderer.getClearColor(savedClear);
    renderer.getViewport(savedViewport);
    renderer.getScissor(savedScissor);
    try {
      renderer.xr.enabled = false;
      scene.matrixWorldAutoUpdate = false;
      renderer.shadowMap.autoUpdate = false;
      renderer.toneMapping = T.NoToneMapping;
      renderer.setScissorTest(false);
      for (const body of visible) {
        if (gpuSimulation) simulate(renderer, body, step);
        else body.impulses.length = 0;
      }
      shown.push(pools.hideForCapture({ reflection: false }));
      renderer.setClearColor(savedClear, previousClearAlpha);
      renderer.clippingPlanes = [];
      let width, height;
      if (canShare(renderer, target)) {
        // The caller's pass rasterizes the opaque scene once; the surfaces resolve
        // it at full resolution (a multisample resolve cannot scale). WebGL
        // truncates fractional composer sizes, so the blit rectangles match.
        width = Math.floor(target.width);
        height = Math.floor(target.height);
        setSceneTarget(renderer, width, height, target.texture.format, target.texture.type);
        shared = { target, camera, visible };
        // Confirmed by resolveSharedScene once the caller's pass draws a surface.
        refractionSource = "unresolved";
      } else {
        const size = renderer.getDrawingBufferSize(drawingBufferSize);
        width = Math.max(1, Math.round(size.x * pools.settings.refraction));
        height = Math.max(1, Math.round(size.y * pools.settings.refraction));
        setSceneTarget(
          renderer,
          width,
          height,
          T.RGBAFormat,
          gpuSimulation ? T.HalfFloatType : T.UnsignedByteType,
        );
        renderer.setRenderTarget(sceneTarget);
        if (!renderer.autoClear) renderer.clear();
        renderer.render(scene, camera);
        refractionSource = "scene capture";
      }
      // Zoomed far out, the reflections leave out what they would show as a
      // pixel or two; the main pass, and refraction from it, still draw them.
      shown.push(pools.hideForCapture({ reflection: true }));
      for (const body of pools.dueReflections(visible)) captureReflection(renderer, camera, body);
      camera.getWorldDirection(viewDirection).negate();
      for (const body of visible) {
        const u = body.mesh.material.uniforms;
        u.uInvProjection.value.copy(camera.projectionMatrixInverse);
        u.uCameraWorld.value.copy(camera.matrixWorld);
        u.uViewport.value.set(width, height);
        u.uViewDirection.value.copy(viewDirection);
        u.uIsOrthographic.value = camera.isOrthographicCamera ? 1 : 0;
        u.uDusk.value = dusk;
        if (scene.background?.isColor) u.uSkyColor.value.copy(scene.background);
        if (sun) {
          u.uSunDirection.value
            .copy(sun.position)
            .sub(sun.target.position)
            .normalize();
          u.uSunColor.value.copy(sun.color).multiplyScalar(sun.intensity);
        }
      }
      renderFrame++;
    } finally {
      for (const show of shown) show();
      renderer.clippingPlanes = previousClipping;
      renderer.toneMapping = previousToneMapping;
      renderer.shadowMap.autoUpdate = previousShadow;
      scene.matrixWorldAutoUpdate = previousMatrixUpdate;
      renderer.xr.enabled = previousXr;
      renderer.setClearColor(savedClear, previousClearAlpha);
      renderer.setRenderTarget(previousTarget);
      renderer.setViewport(savedViewport);
      renderer.setScissor(savedScissor);
      renderer.setScissorTest(previousScissorTest);
    }
  }

  // Starts compiling the programs a reflection capture draws `objects` with: the
  // capture clips at the waterline, and that is a program of its own.
  function compileCaptures(renderer, objects, camera) {
    const body = bodies[0],
      previous = renderer.getRenderTarget(),
      { clippingPlanes } = renderer;
    if (!body) return [];
    renderer.clippingPlanes = [clipPlane];
    renderer.setRenderTarget(body.reflection);
    const compiled = objects
      .filter((object) => !pools.captureExcluded.has(object))
      .map((object) => renderer.compileAsync(object, camera, scene));
    renderer.clippingPlanes = clippingPlanes;
    renderer.setRenderTarget(previous);
    return compiled;
  }

  function setQuality(value) {
    if (pools.setQuality(value)) for (const body of bodies) allocate(body);
  }

  function diagnostics() {
    return {
      ...pools.diagnostics(),
      simulation: gpuSimulation ? "GPU RGBA16F" : "analytic fallback",
      steps: totalSteps,
      captures: lastCaptureCount,
      frame: renderFrame,
      refraction: [sceneTarget.width, sceneTarget.height],
      refractionSource,
      // The share of the screen the last main-pass resolve covered.
      refractionResolved,
    };
  }

  // Explicitly requested diagnostics only: no GPU readback in the animation loop.
  function inspect(renderer, id) {
    const body = bodies.find((b) => b.config.id === id);
    if (!body || !gpuSimulation || body.needsClear) return null;
    const [w, h] = body.resolution,
      pixels = new Uint16Array(w * h * 4);
    renderer.readRenderTargetPixels(body.states[body.read], 0, 0, w, h, pixels);
    return pools.measure(body, pixels);
  }

  function dispose() {
    if (disposed) return;
    disposed = true;
    pools.dispose();
    for (const body of bodies) {
      body.reflection.dispose();
      for (const target of body.states) target.dispose();
    }
    sceneTarget.dispose();
    zero.dispose();
    quad.geometry.dispose();
    simMaterial.dispose();
  }
  return {
    get time() {
      return pools.time;
    },
    group: pools.group,
    addBody,
    addSource: pools.addSource,
    addJet: pools.addJet,
    disturb: pools.disturb,
    update,
    render,
    excludeFromCaptures: pools.excludeFromCaptures,
    compileCaptures,
    excludeFromFarCaptures: pools.excludeFromFarCaptures,
    setFarCaptures: pools.setFarCaptures,
    setQuality,
    diagnostics,
    inspect,
    dispose,
  };
}
