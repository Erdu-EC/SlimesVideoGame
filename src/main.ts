import "./style.css";
import { BIOME_ZONES, DOME_BUILD_CREW_SIZE, SLIME_CRITICAL_ENERGY } from "./game/gameConfig";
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
  (pt) => {
    world.focusWorld(pt.x, pt.y);
    input.queueRightClick(pt);
  },
  (pt) => input.queueFeedAt(pt),
  (pt) => {
    const targetDome = [...state.domes]
      .sort((a, b) => Math.hypot(a.x - pt.x, a.y - pt.y) - Math.hypot(b.x - pt.x, b.y - pt.y))[0];
    const targetBiome = BIOME_ZONES.find((biome) => biome.id === targetDome?.biomeId);
    const needsIceBreaker = targetDome?.biomeId === "frost" && state.barriers.some((barrier) =>
      barrier.kind === "ice-wall" && !barrier.cleared,
    );
    const needsRockBreaker = targetDome?.biomeId === "swamp" && state.barriers.some((barrier) =>
      barrier.kind === "rock-wall" && !barrier.cleared,
    );
    const crew = state.slimes
      .filter((slime) => slime.faction === "colony")
      .sort((a, b) => {
        const score = (slime: typeof a) => {
          const gateAffinity = needsIceBreaker && (slime.element === "fire" || slime.element === "magma") ||
            needsRockBreaker && (slime.element === "acid" || slime.element === "magma");
          const nativeAffinity = targetBiome?.nativeElements.includes(slime.element) ?? false;
          return (gateAffinity ? 2000 : 0) + (nativeAffinity ? 1000 : 0) +
            (slime.energy < SLIME_CRITICAL_ENERGY ? -500 : slime.energy * 100) -
            Math.hypot(slime.x - pt.x, slime.y - pt.y);
        };
        return score(b) - score(a);
      })
      .slice(0, DOME_BUILD_CREW_SIZE)
      .map((slime) => slime.id);
    world.focusWorld(pt.x, pt.y);
    input.setMode("command");
    input.queueSelectIds(crew, "replace");
    input.queueRightClick(pt);
  },
  (pt) => input.queueBuildAt(pt),
  (ids, mode) => input.queueSelectIds(ids, mode),
  (enabled) => world.setFogOfWarEnabled(enabled),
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
  if (document.visibilityState === "visible" && document.hasFocus()) {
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
