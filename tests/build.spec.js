import { test, expect } from "@playwright/test";
import { build } from "vite";

// While the game and /next.html are both on the site, each page downloads only
// the renderer it draws with (docs/architecture.md, "The new renderer").

const PAGES = {
  "index.html": "WebGLRenderer",
  "water-study.html": "WebGPURenderer",
  "pub-study.html": "WebGLRenderer",
  "next.html": "WebGPURenderer",
  "tree-study.html": "WebGPURenderer",
};
// A module only each renderer is made from.
const MADE_FROM = {
  WebGLRenderer: "/three/build/three.module.js",
  WebGPURenderer: "/three/build/three.webgpu.js",
};

/** Every module a page's script loads before it runs, or later on demand. */
function modulesOf(page, chunks) {
  const entry = chunks.find(({ facadeModuleId }) => facadeModuleId?.endsWith(`/${page}`)),
    reached = new Set(),
    modules = new Set(),
    follow = ({ fileName, moduleIds, imports, dynamicImports }) => {
      if (reached.has(fileName)) return;
      reached.add(fileName);
      for (const id of moduleIds) modules.add(id);
      for (const next of [...imports, ...dynamicImports])
        follow(chunks.find((chunk) => chunk.fileName === next));
    };
  follow(entry);
  return [...modules];
}

test("each page of the build downloads only its own renderer", { tag: "@logic" }, async () => {
  const { output } = await build({ logLevel: "silent", build: { write: false, minify: false } }),
    chunks = output.filter(({ type }) => type === "chunk");
  for (const [page, renderer] of Object.entries(PAGES)) {
    const modules = modulesOf(page, chunks),
      has = (path) => modules.some((id) => id.includes(path));
    expect(Object.keys(MADE_FROM).filter((name) => has(MADE_FROM[name])), page).toEqual([renderer]);
    // Three's Inspector is for development alone.
    expect(has("/jsm/inspector/"), page).toBe(false);
  }
});
