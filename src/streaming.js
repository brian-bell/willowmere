// Builds the world beyond the village after the game starts, a slice of each
// animation frame at a time, nearest the player first. Each finished piece
// joins the scene only once its shaders have compiled, so streaming never
// stalls a frame on a first draw. See docs/performance.md.
//
// Shaders compile for `target`, the render target the scene is drawn into
// (the composer's), since the program for the screen differs in colour space
// and tone mapping and would go unused.
//
// A job is { x, z, step(deadline) }. `step` works until performance.now()
// passes `deadline`, then returns nothing to be called again next slice, or
// the finished objects (an object, an array, or an empty array) when done.
// `prepare(object)` sees each of them before it compiles.
//
// A region's builder loads with import() and hands over its jobs later:
// `load(label, promise)` counts the promise as pending until its jobs are
// queued, so `pending` reaches 0 only once every builder has loaded and
// every job has joined the scene.
export function createStreamer(renderer, scene, { budget = 4, target = null, prepare = null, finish = null, variants = null } = {}) {
  const queue = [],
    // Compiled pieces join the scene one per frame, so their first draws and
    // buffer uploads spread out even when their shaders finish together.
    ready = [],
    parallel = renderer.extensions.has("KHR_parallel_shader_compile");
  // Built pieces whose meshes are still being finished (welded), one at a time.
  const finishing = [];
  let current = null,
    compiling = 0,
    loading = 0,
    finished = 0;
  // Jobs queued per loaded label.
  const loaded = {};
  function nearest(x, z) {
    let best = 0,
      bestDistance = Infinity;
    for (let i = 0; i < queue.length; i++) {
      const distance = (queue[i].x - x) ** 2 + (queue[i].z - z) ** 2;
      if (distance < bestDistance) {
        best = i;
        bestDistance = distance;
      }
    }
    return best;
  }
  function place(job, objects, camera) {
    if (!objects.length) {
      finished++;
      job.added?.(objects);
      return;
    }
    if (prepare) objects.forEach(prepare);
    compiling++;
    const join = () => {
      compiling--;
      ready.push(() => {
        finished++;
        for (const object of objects) scene.add(object);
        job.added?.(objects);
      });
    };
    // Shared materials are usually compiled already, and resolve at once.
    // Without parallel compiling, compileAsync would block anyway (and warn),
    // so compile directly. compileAsync starts each compile before it
    // returns, so the target only needs setting around the calls.
    const previous = renderer.getRenderTarget();
    renderer.setRenderTarget(target);
    if (!parallel) {
      for (const object of objects) renderer.compile(object, camera, scene);
      renderer.setRenderTarget(previous);
      Promise.resolve().then(join);
      return;
    }
    const compiled = objects.map((object) =>
      renderer.compileAsync(object, camera, scene),
    );
    // Programs other passes draw the piece with.
    if (variants) compiled.push(...variants(objects, camera));
    renderer.setRenderTarget(previous);
    Promise.all(compiled).then(join, join);
  }
  return {
    add(...jobs) {
      queue.push(...jobs);
    },
    /** Queues the jobs `promise` resolves to, under `label`. */
    load(label, promise) {
      loading++;
      return promise
        .then((jobs) => {
          loaded[label] = jobs.length;
          queue.push(...jobs);
        })
        .finally(() => loading--);
    },
    /** Builders still loading, and jobs still building or compiling. */
    get pending() {
      return loading + queue.length + (current ? 1 : 0) + finishing.length + compiling + ready.length;
    },
    /** How many jobs each loaded label queued. */
    get loaded() {
      return { ...loaded };
    },
    get finished() {
      return finished;
    },
    /**
     * Adds one compiled piece to the scene, then runs jobs for up to `budget`
     * milliseconds, nearest (x, z) first.
     */
    update(x, z, camera) {
      // What joining costs comes out of this frame's budget.
      const deadline = performance.now() + budget;
      ready.shift()?.();
      while ((finishing.length || current || queue.length) && performance.now() < deadline) {
        if (finishing.length) {
          const [{ job, objects, left }] = finishing;
          if (left.length) {
            if (left[0].next().done) left.shift();
          } else {
            finishing.shift();
            place(job, objects, camera);
          }
          continue;
        }
        // A started job runs to its end, so a region's builders never
        // interleave their draws from its random stream.
        current ??= queue.splice(nearest(x, z), 1)[0];
        const job = current,
          result = job.step(deadline);
        if (result == null) continue;
        current = null;
        const objects = [].concat(result),
          left = [];
        if (finish) for (const object of objects) if (object.isMesh) left.push(finish(object));
        finishing.push({ job, objects, left });
      }
    },
  };
}
