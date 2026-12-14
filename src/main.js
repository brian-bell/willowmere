// index.html: the game, drawn by WebGLRenderer.

import * as THREE from "three";
import { startGame } from "./game.js";
import { createVillagePicture } from "./village-picture.js";

startGame(THREE, createVillagePicture);
