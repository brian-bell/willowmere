// next.html: the same game as index.html's, drawn by WebGPURenderer.

import * as THREE from "three/webgpu";
import { startGame } from "./game.js";
import { createVillagePicture } from "./render/village-picture.js";

startGame(THREE, createVillagePicture);
