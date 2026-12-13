import "./style.css";
import { InputController } from "./game/input";
import { createInitialState, updateSimulation } from "./game/simulation";
import { WorldRenderer } from "./scene/WorldRenderer";
import { Hud } from "./ui/Hud";

const canvas = document.querySelector<HTMLCanvasElement>("#game-canvas");
if (!canvas) throw new Error("No se encontró el canvas del juego.");
const viewport = canvas.parentElement;
if (!viewport) throw new Error("No se encontró el contenedor de la escena.");

const input = new InputController();
const state = createInitialState();
const world = new WorldRenderer(
  canvas,
  (pt, mode) => input.queueSelectAt(pt, mode),
  (ids, mode) => input.queueSelectIds(ids, mode),
  (pt) => input.queueLeftAction(pt),
  (pt) => input.queueRightClick(pt),
);
const hud = new Hud(
  viewport,
  (mode) => {
    input.setMode(mode);
    world.setCommandMode(mode);
  },
  () => input.queueBreed(),
  () => input.queueRetreatAll(),
  () => input.queueFuse(),
  (pt) => world.focusWorld(pt.x, pt.y),
  (ids, mode) => input.queueSelectIds(ids, mode),
);

const FIXED_STEP = 1 / 60;
const MAX_FRAME = 0.1;
let prevTime = 0;
let acc = 0;
let hudAcc = 0.1;
let raf = 0;

hud.update(state, world.getCameraTarget());

function frame(time: number): void {
  const dt = prevTime === 0 ? 0 : Math.min((time - prevTime) / 1000, MAX_FRAME);
  prevTime = time;
  if (document.visibilityState === "visible") {
    acc += dt;
    while (acc >= FIXED_STEP) {
      updateSimulation(state, input.read(), FIXED_STEP);
      world.setCommandMode(state.commandMode);
      input.consumeTransientEvents();
      acc -= FIXED_STEP;
    }
    hudAcc += dt;
    if (hudAcc >= 0.1) {
      hudAcc %= 0.1;
      hud.update(state, world.getCameraTarget());
    }
  } else {
    acc = 0;
    input.consumeTransientEvents();
  }
  world.render(state, dt);
  raf = window.requestAnimationFrame(frame);
}

raf = window.requestAnimationFrame(frame);

window.addEventListener("pagehide", () => {
  window.cancelAnimationFrame(raf);
  input.dispose();
  hud.dispose();
  world.dispose();
}, { once: true });
