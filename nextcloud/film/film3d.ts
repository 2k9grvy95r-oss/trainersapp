// The heavy part of the film: three.js, the players and the rally in metres. Loaded by film.ts when somebody looks.
import { createScene } from "../../src/lib/exercise-3d/scene";
import { loadHuman } from "../../src/lib/exercise-3d/human";
import { buildTimeline } from "../../src/lib/exercise-3d/timeline";

export const lib = { createScene, loadHuman, buildTimeline };
window.ttcFilm3d = lib;
