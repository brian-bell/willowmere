import { test, expect } from "@playwright/test";
import { build } from "vite";
import { ROOMS } from "../src/rooms.js";

// The engine plan: each room loads as a chunk of its own when its door opens.
test("the build gives each room a chunk of its own, which no page loads at the start", { tag: "@logic" }, async () => {
  const { output } = await build({ logLevel: "silent", build: { write: false, minify: false } });
  const chunks = new Map(output.filter((file) => file.type === "chunk").map((chunk) => [chunk.fileName, chunk]));
  /** Every chunk that arrives with this one. */
  const arriving = (name, found = new Set()) => {
    if (found.has(name)) return found;
    found.add(name);
    chunks.get(name).imports.forEach((next) => arriving(next, found));
    return found;
  };
  // Each room's builder, as src/rooms.js fetches it: the function its chunk gives.
  const builders = {
    bakery: "createBakery",
    rosewood: "createRosewood",
    heron: "createHeronRoom",
    windmill: "createWindmillRoom",
    "post-office": "createPostOffice",
    thistledown: "createThistledownRoom",
    "copper-kettle": "createCopperKettle",
    mill: "createMill",
  };
  expect(Object.keys(builders)).toEqual(Object.keys(ROOMS));
  const rooms = Object.values(builders).map((create) => {
    const giving = [...chunks.values()].filter((chunk) => chunk.exports.includes(create));
    expect(giving, create).toHaveLength(1);
    expect(giving[0].isDynamicEntry, create).toBe(true);
    return giving[0].fileName;
  });
  expect(new Set(rooms).size).toBe(rooms.length);
  for (const room of rooms)
    expect(rooms.filter((other) => arriving(room).has(other)), room).toEqual([room]);
  for (const page of [...chunks.values()].filter((chunk) => chunk.isEntry))
    expect(rooms.filter((room) => arriving(page.fileName).has(room)), page.name).toEqual([]);
});
