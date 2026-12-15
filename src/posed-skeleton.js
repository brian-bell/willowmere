import { Matrix4, Skeleton } from "three";

/**
 * A skeleton that works its bones' matrices out again only when a bone has
 * moved since it last did, so a figure standing still is not posed again every
 * frame.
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
