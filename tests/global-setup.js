import { keepAwake } from "../scripts/keep-awake.mjs";

// A Mac that naps mid-run shows up as a long frame in the frame-timing tests.
export default function globalSetup() {
  return keepAwake();
}
