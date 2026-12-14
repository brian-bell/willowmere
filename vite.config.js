import { defineConfig } from "vite";
export default defineConfig({
  build: {
    rollupOptions: {
      input: { village: "index.html", waterStudy: "water-study.html", treeStudy: "tree-study.html", pubStudy: "pub-study.html" },
      output: {
        manualChunks: { three: ["three"] },
        // Most rooms are a room.js in a folder of their own; the folder names the chunk.
        chunkFileNames: ({ facadeModuleId }) =>
          `assets/${facadeModuleId?.match(/([^/]+)\/room\.js$/)?.[1] ?? "[name]"}-[hash].js`,
      },
    },
  },
});
