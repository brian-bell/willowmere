// A streamer step from a generator: the builder yields between its pieces of
// work, and each slice runs pieces until its deadline. What it returns is the
// job's finished objects. No piece should take more than about 3 ms.
export function sliced(build) {
  let work = null;
  return (deadline = Infinity) => {
    work ??= build();
    do {
      const { done, value } = work.next();
      if (done) return value;
    } while (performance.now() < deadline);
    return undefined;
  };
}

/**
 * A shape to stamp copies from. `clone()` on one of Three's own shapes builds
 * that class's default shape first and throws it away: 2.5 thousand numbers for
 * a sphere, for every bead. A plain geometry's clone only copies.
 */
export function plain(T, shape) {
  const geometry = new T.BufferGeometry().copy(shape);
  shape.dispose();
  return geometry;
}
