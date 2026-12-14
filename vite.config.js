import { defineConfig } from "vite";

// Three's two renderers apart from what they share, so that a page downloads
// only the one it draws with.
const THREE_CHUNKS = {
  "three.core.js": "three",
  "three.module.js": "three-webgl",
  "three.webgpu.js": "three-webgpu",
  "three.tsl.js": "three-webgpu",
};

// three.module.js imports the core's classes and exports them again in one list
// with its own, so Rollup keeps the whole module, WebGL renderer included, for
// anything that takes a Vector3 from "three". Exported straight from the core,
// they leave it out.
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

export default defineConfig({
  plugins: [exportCoreDirectly],
  build: {
    rollupOptions: {
      input: { village: "index.html", next: "next.html", waterStudy: "water-study.html", treeStudy: "tree-study.html", pubStudy: "pub-study.html" },
      output: {
        manualChunks: (id) => THREE_CHUNKS[id.match(/\/three\/build\/([^/]+)$/)?.[1]],
        // Most rooms are a room.js in a folder of their own; the folder names the chunk.
        chunkFileNames: ({ facadeModuleId }) =>
          `assets/${facadeModuleId?.match(/([^/]+)\/room\.js$/)?.[1] ?? "[name]"}-[hash].js`,
      },
    },
  },
});
