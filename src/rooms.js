// The rooms with a door from the village, by id. Each one's builder is a chunk
// of its own, fetched the first time its door opens; src/interior.js walks the
// visitor round whichever is open.
//
// A room is what its builder returns:
//
//   scene, sun, shadowLights, exposure, environmentIntensity, staticShadows
//                 what is drawn, and how its lights' shadows refresh.
//   layout        its walls (`bounds`), `colliders`, where the visitor
//                 enters (`spawn`), and the `rail` of a ladder.
//   points, interact(point)
//                 what E answers at, and the answer: a note, a sound, the hour.
//   step(dt, walker)  its rules, one fixed step: which floor the visitor is on,
//                 and whatever follows or waits for them.
//   eyeAt(walker) how high the eye stands, in a room with stairs.
//   update(time, motion, { dt, alpha, eye })  its picture, `alpha` of the way
//                 between the last two steps, seen from `eye`.
//   takeNote()    something to say that no press asked for.
//   enter(), leave(), place(pose), setNight(on), diagnostics()
//
// Its builder takes the visit's progress (`state`, `save`) and `shading`, which
// draws its fires, skies and dust for the page's renderer (src/render/room-shading.js).
//
// `door` is the village landmark that opens it, by the id the landmark has in
// the world, and `invitation` what that door says.

/** @typedef {{ name: string, door: string, invitation: string, load: () => Promise<Function> }} Room */
/** @type {Record<string, Room>} */
export const ROOMS = {
  bakery: {
    name: "The bakery",
    door: "bakery",
    invitation: "Enter The Daily Loaf",
    load: () => import("./bakery.js").then((room) => room.createBakery),
  },
  rosewood: {
    name: "Rosewood",
    door: "home",
    invitation: "Step inside Rosewood",
    load: () => import("./rosewood.js").then((room) => room.createRosewood),
  },
  heron: {
    name: "The Drowsy Heron",
    door: "heron",
    invitation: "Step into The Drowsy Heron",
    load: () => import("./pub/room.js").then((room) => room.createHeronRoom),
  },
  windmill: {
    name: "The old windmill",
    door: "windmill",
    invitation: "Step inside the old windmill",
    load: () => import("./windmill/room.js").then((room) => room.createWindmillRoom),
  },
  "post-office": {
    name: "The post office",
    door: "post-office",
    invitation: "Step into the post office",
    load: () => import("./post-office/room.js").then((room) => room.createPostOffice),
  },
  thistledown: {
    name: "Thistledown",
    door: "thistledown",
    invitation: "Step into Thistledown, the B&B",
    load: () => import("./thistledown/room.js").then((room) => room.createThistledownRoom),
  },
  "copper-kettle": {
    name: "The Copper Kettle",
    door: "tea-room",
    invitation: "Step into the Copper Kettle",
    load: () => import("./copper-kettle/room.js").then((room) => room.createCopperKettle),
  },
  mill: {
    name: "Willow Mill",
    door: "mill",
    invitation: "Step inside Willow Mill",
    load: () => import("./mill/room.js").then((room) => room.createMill),
  },
};

/** The room a village landmark's door opens, if it has one: its id in ROOMS. */
export const roomBehind = (/** @type {string} */ landmark) =>
  Object.keys(ROOMS).find((id) => ROOMS[id].door === landmark);
