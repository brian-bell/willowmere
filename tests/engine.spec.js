// The engine under src/engine/: the clock, the states, the actions, the events
// and the visitor's body. The intents are the engine plan's: one set of rules
// in fixed steps, so a slow frame changes how smooth the game looks and never
// what happens; every state says what it accepts; game code hears of actions,
// never of keys; and one body walks the village and the rooms.
import { test, expect } from "@playwright/test";
import { createActions } from "../src/engine/actions.js";
import { createTrack } from "../src/engine/blend.js";
import { createCharacter, steer } from "../src/engine/character.js";
import { collides, createColliderGrid } from "../src/engine/colliders.js";
import { createEvents } from "../src/engine/events.js";
import { createLoop } from "../src/engine/loop.js";
import { createStates } from "../src/engine/states.js";
import { createNavigation } from "../src/game/navigation.js";
import { createWalk } from "../src/game/walk.js";
import { createInteriorWalker } from "../src/interior-movement.js";
import { POST_OFFICE, postOfficeLayout } from "../src/post-office/layout.js";
import { regionColliders } from "../src/regions/index.js";
import { WORLD } from "../src/world-layout.js";

/** Frames of one length for `seconds`. */
const framesAt = (rate, seconds) => Array(rate * seconds).fill(1000 / rate);
// Milliseconds between frames of the village in Chrome, its processor slowed twelvefold.
const SLOWED = [
  50, 49.9, 66.7, 33.4, 66.6, 50, 66.7, 50, 50, 50, 33.3, 50, 50, 33.3, 50.1, 50, 49.9, 66.7, 50, 49.9, 50, 50.1, 33.3,
  66.6, 33.5, 33.2, 66.7, 50, 33.4, 49.9, 33.3, 50.1, 50, 33.3, 50, 50, 50, 33.3, 50.1, 33.3, 50, 50, 33.2, 50.1, 50,
  33.3, 83.3, 66.7, 66.7, 33.3, 66.6, 50.1, 50, 49.9, 33.4, 50, 33.3, 66.6, 33.4, 66.7, 33.3, 50, 50, 50, 66.6, 50,
  50.1, 66.7, 49.9, 50, 33.3, 50, 50, 33.4, 66.6, 33.4, 50, 50, 33.3, 50,
];
/** The slowed computer's frames, over and over for at least `seconds`. */
function slowedFrames(seconds) {
  const frames = [];
  for (let i = 0, t = 0; t < seconds * 1000; i++) t += frames[frames.push(SLOWED[i % SLOWED.length]) - 1];
  return frames;
}

/** A visit to the village on its region's colliders, stepped as src/game.js steps it. */
function village({ view = "firstPerson", spawn = { x: -3, z: 5 }, goal = null } = {}) {
  const states = createStates({ started: true, view }),
    actions = createActions({ accepts: states.accepts }),
    { blocked, findPath } = createNavigation({ walk: WORLD.walk, colliders: regionColliders() }),
    visitor = createCharacter({ blocked, spawn, walk: 3, run: 5.1, ease: 14, pitchLimit: 1.35 }),
    path = goal ? findPath(visitor.position, goal) : [],
    // The overview looks north-west, so its axes lie on the map's diagonals.
    overview = { screenRight: { x: Math.SQRT1_2, y: -Math.SQRT1_2 }, screenDown: { x: Math.SQRT1_2, y: Math.SQRT1_2 } },
    walk = createWalk({ visitor, actions, states, overview, path, events: createEvents() });
  return { states, actions, visitor, path, step: walk.step };
}
/** A visit to the post office, stepped as src/interior.js steps it. */
function postOffice() {
  const states = createStates({ started: true });
  states.knock("post-office");
  states.enter();
  const actions = createActions({ accepts: states.accepts }),
    visitor = createInteriorWalker(postOfficeLayout());
  return {
    states,
    actions,
    visitor,
    step(dt) {
      visitor.mark();
      steer(visitor, actions, dt);
    },
  };
}
/**
 * Plays a visit in frames of these lengths, in milliseconds. `script` is what
 * the player does and when, as `[time, method of actions, ...arguments]`; the
 * browser delivers each before the frame that covers it, stamped with its own
 * time. Returns where the visitor stood after each step, and each picture.
 */
function play(visit, frames, script = []) {
  const { actions, visitor } = visit,
    steps = [],
    pictures = [],
    loop = createLoop({
      step(dt, until) {
        actions.advance(until);
        visit.step(dt);
        steps.push({ ...visitor.position, yaw: visitor.yaw, pitch: visitor.pitch });
      },
      draw: ({ alpha }) => pictures.push(visitor.pose(alpha, actions.ahead())),
    });
  let now = 0,
    heard = 0;
  for (const length of frames) {
    now += length;
    for (; heard < script.length && script[heard][0] <= now; heard++) {
      const [time, method, ...given] = script[heard];
      actions[method](...given, time);
    }
    loop.advance(length / 1000, now);
  }
  return { steps, pictures };
}

test.describe("the same inputs give the same positions at any frame rate", { tag: "@logic" }, () => {
  /** Plays the script at 30, 60 and 144 FPS and on the slowed computer; returns the steps they share. */
  function atEveryRate(visit, seconds, script) {
    const { steps } = play(visit(), framesAt(60, seconds), script);
    expect(steps).toHaveLength(60 * seconds);
    for (const frames of [framesAt(30, seconds), framesAt(144, seconds), slowedFrames(seconds)])
      expect(play(visit(), frames, script).steps.slice(0, steps.length)).toEqual(steps);
    return steps;
  }

  test("at eye level in the village: walking, running, sidling and looking about", () => {
    const steps = atEveryRate(village, 8, [
      [130, "keyDown", "w"],
      [1412, "keyDown", "d"],
      [1733, "keyUp", "d"],
      [2051, "keyDown", "Shift"],
      [2704, "turnHead", -0.21, 0.04],
      [2711, "turnHead", -0.18, 0.02],
      [2725, "turnHead", -0.16, -0.01],
      [4460, "keyDown", "ArrowLeft"],
      [4838, "keyUp", "ArrowLeft"],
      [5907, "keyUp", "Shift"],
      [7211, "keyUp", "w"],
    ]);
    // It went somewhere, and the hand's three turns of the head all counted,
    // with the key's 0.378 s at 1.65 radians a second, to the nearest step.
    expect(Math.hypot(steps.at(-1).x + 3, steps.at(-1).z - 5)).toBeGreaterThan(15);
    expect(steps.at(-1).yaw).toBeCloseTo(-0.55 + 0.378 * 1.65, 1);
  });

  test("from above, along the route a click laid out", () => {
    // From the green across the brook and up the hill to the orchard.
    const goal = { x: 35.5, z: 34.5 };
    const steps = atEveryRate(() => village({ view: "overview", spawn: { x: 16, z: 18 }, goal }), 20);
    expect(Math.hypot(steps.at(-1).x - goal.x, steps.at(-1).z - goal.z)).toBeLessThan(0.2);
  });

  test("by thumbstick in a room, sliding along its furniture", () => {
    const { counter } = POST_OFFICE;
    // Lean at the counter and slide along it, through the gap at its flap.
    const steps = atEveryRate(postOffice, 6, [
      [217, "setStick", -0.1, -0.7],
      [1905, "setStick", 0.5, -0.6],
      [4330, "setStick", 0.05, -0.98],
      [5218, "setStick", 0, 0],
    ]);
    expect(steps.some(({ z }) => z > counter.maxZ && z < counter.maxZ + 0.3)).toBe(true);
    expect(steps.at(-1).z).toBeLessThan(counter.minZ);
  });
});

test.describe("the clock", { tag: "@logic" }, () => {
  test("walks at 3 m/s on any computer, a slow one included", () => {
    for (const frames of [framesAt(30, 2), framesAt(60, 2), framesAt(144, 2), slowedFrames(2)]) {
      const seconds = frames.reduce((sum, length) => sum + length, 0) / 1000,
        { steps } = play(village(), frames, [[0, "keyDown", "w"]]);
      // Setting off, the feet take 1/14 s to come up to pace: a fifth of a metre.
      expect(Math.abs(5 - steps.at(-1).z - (3 * seconds - 0.2))).toBeLessThan(0.1);
      expect(steps.at(-1).x).toBe(-3);
    }
  });

  test("plays a frame longer than a quarter of a second as a quarter", () => {
    const loop = createLoop({ step() {}, draw() {} });
    loop.advance(0.2, 200);
    expect(loop.steps).toBe(12);
    // A computer that slept for a minute wakes to fifteen steps, not 3,600.
    loop.advance(60, 60200);
    expect(loop.steps).toBe(27);
  });

  test("draws a steady walk in even strides between the steps", () => {
    const { pictures } = play(village(), framesAt(144, 2), [[0, "keyDown", "w"]]),
      strides = pictures.slice(144).map(({ z }, i, all) => (i ? all[i - 1].z - z : 3 / 144));
    for (const stride of strides) expect(stride).toBeCloseTo(3 / 144, 4);
  });

  test("shows a turn of the head in the frame that brought it, once", () => {
    const turns = [[503, 0.02], [509, 0.03], [516, 0.05], [524, 0.04], [540, -0.06]],
      { pictures } = play(village(), framesAt(144, 1), turns.map(([time, yaw]) => [time, "turnHead", yaw, 0]));
    pictures.forEach(({ yaw }, i) => {
      const now = ((i + 1) * 1000) / 144,
        turned = turns.reduce((sum, [time, by]) => sum + (time <= now ? by : 0), 0);
      expect(yaw, `${now.toFixed()} ms`).toBeCloseTo(turned, 9);
    });
  });

  test("shows a visitor put somewhere else there at once", () => {
    const { visitor } = village();
    visitor.mark();
    visitor.place({ x: 4, z: -9 });
    expect(visitor.pose(0)).toMatchObject({ x: 4, z: -9 });
  });

  test("blends an angle the short way round", () => {
    let angle = 3.1;
    const track = createTrack(() => ({ angle }), ["angle"]);
    angle = -3.1;
    // A turn of 0.083 past due south, not 6.2 back through north.
    expect(Math.abs(track.at(0.5).angle)).toBeCloseTo(Math.PI, 6);
  });
});

test.describe("the states", { tag: "@logic" }, () => {
  /** Brings a visit to a place. */
  const AT = {
    title: () => createStates(),
    village: () => createStates({ started: true }),
    door() {
      const states = AT.village();
      states.knock("mill");
      return states;
    },
    room() {
      const states = AT.door();
      states.enter();
      return states;
    },
  };
  const CHANGES = {
    begin: (states) => states.begin(),
    "take the eye-level view": (states) => states.setView("firstPerson"),
    knock: (states) => states.knock("bakery"),
    enter: (states) => states.enter(),
    "turn away": (states) => states.turnAway(),
    leave: (states) => states.leave(),
    "open the dialogue": (states) => states.open("dialogue"),
    "open the journal": (states) => states.open("journal"),
    pause: (states) => states.open("pause"),
    "take a photo": (states) => states.open("photo"),
  };
  // What has the input after each change that can happen; any other is refused.
  const LEADS_TO = {
    title: {
      begin: "overview",
      "take the eye-level view": "title",
      "open the dialogue": "dialogue",
      "open the journal": "journal",
      pause: "pause",
      "take a photo": "photo",
    },
    village: {
      "take the eye-level view": "firstPerson",
      knock: "door",
      "open the dialogue": "dialogue",
      "open the journal": "journal",
      pause: "pause",
      "take a photo": "photo",
    },
    door: { enter: "room", "turn away": "overview" },
    room: { leave: "overview", pause: "pause", "take a photo": "photo" },
  };
  for (const [place, leadsTo] of Object.entries(LEADS_TO))
    test(`from the ${place}, only the changes that can happen there do`, () => {
      for (const [change, make] of Object.entries(CHANGES)) {
        const states = AT[place](),
          before = { name: states.name, room: states.room },
          heard = [];
        states.on((name) => heard.push(name));
        const happened = make(states);
        expect(happened, change).toBe(change in leadsTo);
        expect(heard.length, change).toBe(happened ? 1 : 0);
        if (happened) expect(states.name, change).toBe(leadsTo[change]);
        else expect({ name: states.name, room: states.room }, change).toEqual(before);
      }
    });

  test("the village keeps its view while the visitor is in a room", () => {
    const states = AT.village();
    states.setView("firstPerson");
    states.knock("bakery");
    expect(states.setView("overview")).toBe(false);
    states.enter();
    expect([states.name, states.room]).toEqual(["room", "bakery"]);
    states.leave();
    expect([states.name, states.room]).toEqual(["firstPerson", null]);
  });

  test("the newest overlay has the input, and the one under it takes it back", () => {
    const states = AT.village();
    states.open("photo");
    states.open("dialogue");
    expect(states.name).toBe("dialogue");
    expect(states.open("photo")).toBe(false);
    states.close("dialogue");
    expect(states.name).toBe("photo");
    states.close("photo");
    expect(states.clear).toBe(true);
    expect(states.close("photo")).toBe(false);
  });

  test("one dialog is open at a time, and nothing is on top on the way through a door", () => {
    const states = AT.village();
    states.open("journal");
    expect(states.open("pause")).toBe(false);
    expect(states.knock("bakery")).toBe(false);
    states.close("journal");
    states.open("pause");
    expect(states.open("journal")).toBe(false);
    const room = AT.room();
    room.open("pause");
    room.leave();
    expect(room.clear).toBe(true);
  });
});

test.describe("the actions", { tag: "@logic" }, () => {
  const PRESSES = ["interact", "view", "journal", "photo", "cancel", "hand", "flowers", "seeds", "water"];
  /** What a key asks for in a state: the press it answers, or what it does to the step that covers it. */
  function meaning(states, key) {
    const actions = createActions({ accepts: states.accepts });
    let asked = null;
    for (const action of PRESSES) actions.on(action, () => (asked = action));
    const taken = actions.keyDown(key, 0);
    actions.advance(1000 / 60);
    const { right, down } = actions.walking(),
      { yaw, pitch } = actions.turning();
    asked ??= { "0,-1": "walks on", "-1,0": "sidles left" }[`${right},${down}`] ?? null;
    asked ??= { "1,0": "turns left", "0,1": "looks up" }[`${yaw},${pitch}`] ?? null;
    // A key that means nothing here is left to the browser.
    expect(taken, key).toBe(asked !== null);
    return asked;
  }
  const keys = ["w", "ArrowLeft", "PageUp", "E", " ", "v", "j", "p", "2", "Escape"];
  const outdoors = ["interact", "interact", "view", "journal", "photo", "flowers", "cancel"],
    nothing = Array(keys.length).fill(null),
    only = (wanted) => keys.map((key) => wanted[key] ?? null);
  const inVillage = (view, ...overlays) => {
      const states = createStates({ started: true, view });
      overlays.forEach(states.open);
      return states;
    },
    inRoom = (...overlays) => {
      const { states } = postOffice();
      overlays.forEach(states.open);
      return states;
    };
  const atDoor = createStates({ started: true });
  atDoor.knock("bakery");
  for (const [where, states, wanted] of [
    ["from above", inVillage("overview"), ["walks on", "sidles left", null, ...outdoors]],
    ["at eye level", inVillage("firstPerson"), ["walks on", "turns left", "looks up", ...outdoors]],
    [
      "in a room",
      inRoom(),
      ["walks on", "turns left", "looks up", "interact", "interact", null, null, "photo", null, "cancel"],
    ],
    ["at a door", atDoor, nothing],
    ["in a conversation", inVillage("firstPerson", "dialogue"), only({ E: "interact", " ": "interact", Escape: "cancel" })],
    ["in the journal", inVillage("overview", "journal"), only({ Escape: "cancel" })],
    ["in the settings", inVillage("overview", "pause"), only({ Escape: "cancel" })],
    ["in a room's pause menu", inRoom("pause"), only({ p: "photo", Escape: "cancel" })],
    ["framing a photo", inVillage("firstPerson", "photo"), ["walks on", "turns left", "looks up", ...outdoors]],
  ])
    test(`each key means what it should ${where}`, () => {
      expect(Object.fromEntries(keys.map((key) => [key, meaning(states, key)]))).toEqual(
        Object.fromEntries(keys.map((key, i) => [key, wanted[i]])),
      );
    });

  test("a tap shorter than a step still walks one", () => {
    const { actions } = village();
    actions.keyDown("w", 20);
    actions.keyUp("w", 24);
    const walked = [1, 2, 3].map((step) => {
      actions.advance((step * 1000) / 60);
      return actions.walking().down;
    });
    expect(walked).toEqual([0, -1, 0]);
  });

  test("a thumb on the stick walks while it leans, but not in a photo", () => {
    const { states, actions } = village();
    actions.setStick(0.3, -0.4, 5);
    actions.advance(1000 / 60);
    expect(actions.walking()).toEqual({ right: 0.6, down: -0.8, lean: 0.5, run: false });
    states.open("photo");
    expect(actions.walking().lean).toBe(0);
  });

  test("a held key stops counting when a dialog opens, and letting go drops everything", () => {
    const { states, actions } = village();
    actions.keyDown("w", 0);
    actions.keyDown("Shift", 0);
    actions.advance(1000 / 60);
    expect(actions.walking()).toMatchObject({ down: -1, run: true });
    states.open("journal");
    expect(actions.walking()).toMatchObject({ down: 0, run: false });
    states.close("journal");
    // A stick and a turn no step has taken up yet go too.
    actions.setStick(1, 0, 20);
    actions.turnHead(0.5, 0, 20);
    actions.release();
    actions.advance(2000 / 60);
    expect(actions.walking()).toMatchObject({ right: 0, down: 0, lean: 0, run: false });
    expect(actions.turning().look).toEqual({ yaw: 0, pitch: 0 });
  });
});

test.describe("the colliders' grid", { tag: "@logic" }, () => {
  test("answers as the whole list does, everywhere on the map", () => {
    const colliders = regionColliders(),
      grid = createColliderGrid(colliders),
      { minX, maxX, minZ, maxZ } = WORLD.walk,
      differ = [];
    let hits = 0;
    for (let x = minX; x <= maxX; x += 0.37)
      for (let z = minZ; z <= maxZ; z += 0.37)
        for (const [r, walking] of [[0.27, true], [0.6, false]]) {
          const listed = collides(colliders, x, z, r, walking);
          hits += listed;
          if (grid.collides(x, z, r, walking) !== listed) differ.push([x, z, r, walking]);
        }
    expect(hits).toBeGreaterThan(1000);
    expect(differ).toEqual([]);
    // The village's own colliders join after the grid is made.
    expect(grid.collides(0, 0, 0.27)).toBe(false);
    colliders.push({ x: 0, z: 0, r: 1.5 });
    expect(grid.collides(0, 0, 0.27)).toBe(true);
  });

  test("looks only at the ground near the walker", () => {
    let looks = 0;
    const faraway = {
        x: 30,
        z: 30,
        get r() {
          looks++;
          return 1;
        },
      },
      grid = createColliderGrid([faraway]);
    expect(grid.collides(30, 30)).toBe(true);
    looks = 0;
    expect(grid.collides(-30, -30)).toBe(false);
    expect(looks).toBe(0);
  });
});

test("quest, save and sound events reach everyone listening, and no other kind exists", { tag: "@logic" }, () => {
  const events = createEvents(),
    heard = [];
  const stop = events.on("quest", ({ done }) => heard.push(["counters", done]));
  events.on("quest", ({ done }) => heard.push(["journal", done]));
  events.on("save", () => heard.push(["saved"]));
  events.on("sound", ({ cue }) => heard.push(["heard", cue]));
  events.emit("quest", { done: "flower" });
  events.emit("save");
  stop();
  events.emit("quest", {});
  events.emit("sound", { cue: "chime" });
  expect(heard).toEqual([
    ["counters", "flower"],
    ["journal", "flower"],
    ["saved"],
    ["journal", undefined],
    ["heard", "chime"],
  ]);
  expect(() => events.emit("quests")).toThrow('Unknown event "quests"');
  expect(() => events.on("quests", () => {})).toThrow('Unknown event "quests"');
});
