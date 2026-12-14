import { test } from "@playwright/test";

/** What each of the new renderer's two backends adds to a page's address. */
export const BACKENDS = { webgpu: "", webgl: "&backend=webgl" };

/** The page's errors and warnings from here on. */
export function watchConsole(page) {
  const complaints = [];
  page.on("pageerror", (error) => complaints.push(String(error)));
  page.on("console", (message) => {
    // Chrome asks for an icon that a plain file such as /package.json has not got.
    if (message.location().url.endsWith("/favicon.ico")) return;
    if (["error", "warning"].includes(message.type())) complaints.push(message.text());
  });
  return complaints;
}

export async function skipWithoutWebGPU(page, backend) {
  if (backend !== "webgpu") return;
  // Asked on the server's own origin: WebGPU needs a secure context.
  await page.goto("/package.json");
  const adapter = await page.evaluate(async () => !!(await navigator.gpu?.requestAdapter()));
  test.skip(!adapter, "This browser has no WebGPU.");
}

/** How far apart two pictures' colours are, of 255: on average, and in the worst. */
export function distance(a, b) {
  const apart = a.map((value, i) => Math.abs(value - b[i]));
  return {
    mean: apart.reduce((sum, value) => sum + value) / apart.length,
    most: Math.max(...apart),
  };
}
