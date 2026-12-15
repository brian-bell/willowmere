import { defineConfig } from "vite";

// Three's core apart from its WebGPU renderer and node library.
const THREE_CHUNKS = {
  "three.core.js": "three",
  "three.webgpu.js": "three-webgpu",
  "three.tsl.js": "three-webgpu",
};

// three.module.js imports the core's classes and exports them again in one list
// with its own, so Rollup keeps the whole module, WebGLRenderer included, for
// anything that takes a Vector3 from "three". Exported straight from the core,
// they leave it out, and no page downloads a renderer it does not draw with.
const exportCoreDirectly = {
  name: "three-core-exports",
  transform(code, id) {
    if (!id.endsWith("/three/build/three.module.js")) return null;
    const names = (list) => list.split(",").map((name) => name.trim()),
      core = new Set(names(code.match(/^import \{(.+)\} from '\.\/three\.core\.js';$/m)[1]));
    return code.replace(/^export \{(.+)\};$/m, (_, list) => {
      const own = names(list).filter((name) => !core.has(name)),
        shared = names(list).filter((name) => core.has(name));
      return `export { ${own} };\nexport { ${shared} } from './three.core.js';`;
    });
  },
};

const PAGES = { village: "index.html", waterStudy: "water-study.html", treeStudy: "tree-study.html", pubStudy: "pub-study.html" };

export default defineConfig({
  plugins: [exportCoreDirectly],
  // The dev server bundles what its entries import from node_modules when it
  // starts. A package it meets only later, such as three's OutputPass, which
  // only tests/water-probe.js imports, makes it bundle again and reload, and the
  // page that asked for it gets a second copy of three. So the modules tests
  // import into a page are entries too, named *-fixture.js or *-probe.js. The
  // tests' other files import @playwright/test, which a page cannot load.
  optimizeDeps: {
    entries: [...Object.values(PAGES), "tests/*-fixture.js", "tests/*-probe.js"],
  },
  build: {
    rollupOptions: {
      input: PAGES,
      output: {
        manualChunks: (id) => THREE_CHUNKS[id.match(/\/three\/build\/([^/]+)$/)?.[1]],
        // Most rooms are a room.js in a folder of their own; the folder names the chunk.
        chunkFileNames: ({ facadeModuleId }) =>
          `assets/${facadeModuleId?.match(/([^/]+)\/room\.js$/)?.[1] ?? "[name]"}-[hash].js`,
      },
    },
  },
});
