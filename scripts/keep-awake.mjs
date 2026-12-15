import { spawn } from "node:child_process";

/**
 * Keeps a Mac from napping while this process runs. An idle Mac sleeps for
 * seconds every 15 to 20 s even with the display on, performance.now() stops
 * meanwhile, and the nap shows up as one frame of 200 ms or more (and slower
 * frames around it). `-s` is needed: `-i` alone did not stop the naps on the
 * machine this was found on. `-w` ends caffeinate with this process, even if
 * it is killed. Does nothing off macOS. Returns a function that ends it.
 */
export function keepAwake() {
  if (process.platform !== "darwin") return () => {};
  const child = spawn("caffeinate", ["-s", "-i", "-w", String(process.pid)], {
    stdio: "ignore",
  });
  child.on("error", () => {});
  child.unref();
  return () => child.kill();
}
