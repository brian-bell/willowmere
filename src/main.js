// index.html: the game, drawn by WebGPURenderer on WebGPU or on its WebGL 2
// backend.

import * as THREE from "three/webgpu";
import { startGame } from "./game.js";
import { createVillagePicture } from "./render/village-picture.js";

startGame(THREE, createVillagePicture);
