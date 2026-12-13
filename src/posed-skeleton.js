import { Matrix4, Skeleton } from "three";

/**
 * A skeleton that sends its bones to the GPU only once one has moved. Three
 * sends them again in every render that draws the figure, and the sun's map is a
 * render of its own (src/game/shadow-pass.js). The second time falls in the
 * middle of the main pass, which a tile-based GPU then has to store and load
 * back whole: half a millisecond or more, however small the figure.
 */
export class PosedSkeleton extends Skeleton {
  #sent = [];

  update() {
    let moved = false;
    this.bones.forEach(({ matrixWorld }, i) => {
      if (this.#sent[i]?.equals(matrixWorld)) return;
      (this.#sent[i] ??= new Matrix4()).copy(matrixWorld);
      moved = true;
    });
    if (moved) super.update();
  }
}
