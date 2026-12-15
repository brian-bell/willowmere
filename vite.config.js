import { readFileSync } from "node:fs";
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

// next.html is index.html with the new renderer's script, so that what the game
// puts on the page is written once. While both are on the site, the settings say
// what this page draws with and lead back to the game's.
const nextFromIndex = {
  name: "next-from-index",
  transformIndexHtml: {
    order: "pre",
    handler(html, { filename }) {
      if (!filename.endsWith("/next.html")) return html;
      const swaps = {
        "/src/main.js": "/src/next.js",
        "A little place to slow down</title>": "The new renderer</title>",
        "<title>": '<meta name="robots" content="noindex" />\n    <title>',
        '<span class="eyebrow">SETTLE IN</span>': `<span class="eyebrow">THE NEW RENDERER · <span id="backend"></span></span>`,
        '<div class="settings-actions">':
          '<div class="settings-actions">\n          <a class="soft-button" href="/">Back to the game</a>',
      };
      return Object.entries(swaps).reduce((page, [from, to]) => {
        if (page.split(from).length !== 2) throw Error(`index.html has no single ${from} for next.html`);
        return page.replace(from, () => to);
      }, readFileSync(new URL("index.html", import.meta.url), "utf8"));
    },
  },
};

const PAGES = { village: "index.html", next: "next.html", waterStudy: "water-study.html", treeStudy: "tree-study.html", pubStudy: "pub-study.html" };

export default defineConfig({
  plugins: [exportCoreDirectly, nextFromIndex],
  // The dev server bundles what its entries import from node_modules when it
  // starts. A package it meets only later, such as three's OutputPass, which
  // only tests/water-probe.js imports, makes it bundle again and reload, and the
  // page that asked for it gets a second copy of three. So the modules tests
  // import into a page are entries too, named *-fixture.js or *-probe.js. The
  // tests' other files import @playwright/test, which a page cannot load. The
  // scan reads next.html as it is on disk, without its script, which
  // nextFromIndex adds, so that script is an entry of its own.
  optimizeDeps: {
    entries: [...Object.values(PAGES), "src/next.js", "tests/*-fixture.js", "tests/*-probe.js"],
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
