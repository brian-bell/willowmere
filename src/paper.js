/**
 * A canvas to paint a texture on.
 *
 * A browser keeps an ordinary canvas beside the page's graphics and empties it
 * when it loses them, as when the graphics driver restarts: every texture sent
 * again from one would be black. An OffscreenCanvas that is to be read often
 * stays in the page's own memory. Safari has drawn on them since 16.4.
 */
export function createPaper(width, height) {
  if (typeof OffscreenCanvas === "undefined")
    return Object.assign(document.createElement("canvas"), { width, height });
  const paper = new OffscreenCanvas(width, height);
  // The first context asked for settles how it is kept.
  paper.getContext("2d", { willReadFrequently: true });
  return paper;
}
