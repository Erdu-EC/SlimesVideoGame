import {
  BASE_VISCOSITY,
  BIOME_ZONES,
  BREED_COST_NUTRIENTS,
  CROSS_COST_NUTRIENTS,
  DOME_BUILD_CREW_RADIUS,
  DOME_BUILD_CREW_SIZE,
  DOME_RECOVERY_RATE,
  DOME_SAFE_RADIUS,
  DOME_BUILD_COST_MINERALS,
  CONSISTENCY_LABELS,
  ELEMENT_COLORS,
  EXPEDITION_ENERGY_DRAIN,
  ELEMENT_LABELS,
  FEED_COST_NUTRIENTS,
  FOG_COLS,
  FOG_ROWS,
  getRiverCenterX,
  isInRiver,
  MEADOW_TREES,
  MEADOW_TREE_TRUNK_RADIUS,
  MAX_DROPPED_FOOD,
  MAX_PATCHES,
  MAX_SLIMES,
  RIVER_HALF_WIDTH,
  RECRUITMENT_BAIT_APPROACH_RANGE,
  RECRUITMENT_BAIT_AMOUNT,
  RECRUITMENT_BAIT_CALM_SECONDS,
  RECRUITMENT_BOND_RANGE,
  SLIME_CARGO_MINERALS,
  SLIME_GROWTH_RATE,
  SLIME_GROWTH_SCALE_RANGE,
  SLIME_MIN_GROWTH_SCALE,
  SLIME_REPRODUCTIVE_ANIMATION_SECONDS,
  WORLD_X_LIMIT,
  WORLD_CONTENT_SCALE,
  WORLD_Y_LIMIT,
  worldToFogIndex,
} from "./gameConfig";
import type {
  GameInput,
  GameState,
  JournalCategory,
  JournalEntry,
  PatchType,
  SlimeConsistency,
  SlimeElement,
  SlimeFaction,
  SlimeSpeciesRecord,
  SlimeState,
  WorldPoint,
} from "./model";
import { getBiomeSettlementStatuses } from "./restoration";
import { createBaseGenome, getGenomeTraits, getSpeciesId, mixGenomes } from "./genetics";
import {
  getSlimeContactFriction,
  getSlimeCurrentResponse,
  getSlimeFluidity,
  getSlimeRestitution,
  getSlimeThermalStress,
  getSlimeViscosity,
} from "./slimePhysics";
import { getFieldResearchStatus } from "./research";

export type * from "./model";

export const BASE_BODY_RADIUS: Readonly<Record<SlimeConsistency, number>> = {
  shield: 0.62,
  slippery: 0.54,
  gelatin: 0.57,
};

const SLIME_BASE_MASS: Readonly<Record<SlimeConsistency, number>> = {
  shield: 1.65,
  slippery: 0.72,
  gelatin: 1.0,
};

const GLOW_CAVE = BIOME_ZONES.find((biome) => biome.id === "glow-caves")!;
const ACID_SWAMP = BIOME_ZONES.find((biome) => biome.id === "swamp")!;
const CLIFF_PASSAGE_BARRIERS: Readonly<Record<string, string>> = {
  "c-sw-1": "rock-wall-1",
  "c-sw-2": "rock-wall-1",
  "c-ne-1": "ice-wall-1",
  "c-ne-2": "ice-wall-1",
};

/** Exact visual + physical radius matching SlimeActor geometry & growthScale. */
export function getSlimeRadius(slime: Pick<SlimeState, "consistency" | "growth">): number {
  const growthScale = SLIME_MIN_GROWTH_SCALE + slime.growth * SLIME_GROWTH_SCALE_RANGE;
  return BASE_BODY_RADIUS[slime.consistency] * growthScale;
}

function defendWildSlime(state: GameState, challenger: SlimeState, wild: SlimeState, delta: number): void {
  const dx = challenger.x - wild.x;
  const dy = challenger.y - wild.y;
  const distance = Math.max(0.001, Math.hypot(dx, dy));
  const nx = dx / distance;
  const ny = dy / distance;
  const consistencyForce = wild.consistency === "shield" ? 1.25 : wild.consistency === "slippery" ? 0.82 : 1;
  wild.impact = Math.min(1, Math.max(wild.impact, 0.65));
  wild.impactX = nx;
  wild.impactY = ny;
  wild.agitation = Math.min(1, wild.agitation + 0.8);
  wild.reaction = "attacking";
  wild.reactionTime = 0.62;
  wild.socialCooldown = 2.6;
  wild.targetX = wild.x;
  wild.targetY = wild.y;
  wild.velocityX = wild.velocityX * 0.55 + nx * 0.24;
  wild.velocityY = wild.velocityY * 0.55 + ny * 0.24;

  switch (wild.element) {
    case "fire":
    case "magma":
      launchCombatProjectile(state, wild, challenger, distance, nx, ny);
      wild.solidification = Math.min(1, wild.solidification + 0.18);
      spawnBurst(state, wild.x + nx * 0.65, wild.y + ny * 0.65, "spark", wild.element === "magma" ? 0xff4511 : 0xff7022);
      break;
    case "acid":
      launchCombatProjectile(state, wild, challenger, distance, nx, ny);
      spawnBurst(state, wild.x + nx * 0.65, wild.y + ny * 0.65, "spark", 0xa7f52f);
      break;
    case "ice":
      launchCombatProjectile(state, wild, challenger, distance, nx, ny);
      spawnBurst(state, wild.x + nx * 0.65, wild.y + ny * 0.65, "spark", 0x8ce6ff);
      break;
    case "glow":
    case "flash":
      launchCombatProjectile(state, wild, challenger, distance, nx, ny);
      wild.velocityX += -ny * 1.6 * consistencyForce;
      wild.velocityY += nx * 1.6 * consistencyForce;
      spawnBurst(state, wild.x + nx * 0.65, wild.y + ny * 0.65, "spark", ELEMENT_COLORS[wild.element]);
      break;
    default:
      const receivedForce = challenger.consistency === "shield" ? 0.68 : challenger.consistency === "slippery" ? 1.12 : 0.94;
      const hit = 0.72 * consistencyForce * receivedForce;
      challenger.velocityX += nx * (2.4 * hit);
      challenger.velocityY += ny * (2.4 * hit);
      challenger.impact = Math.min(1, Math.max(challenger.impact, 0.55 + hit * 0.22));
      challenger.impactX = nx;
      challenger.impactY = ny;
      challenger.energy = Math.max(0.08, challenger.energy - 0.045 * hit);
      challenger.agitation = Math.min(1, challenger.agitation + 0.7);
      challenger.reaction = "hurt";
      challenger.reactionTime = 0.42;
      challenger.targetX = clamp(challenger.x + nx * 2.4, -WORLD_X_LIMIT, WORLD_X_LIMIT);
      challenger.targetY = clamp(challenger.y + ny * 2.4, -WORLD_Y_LIMIT, WORLD_Y_LIMIT);
      wild.velocityX += nx * 2.1 * consistencyForce;
      wild.velocityY += ny * 2.1 * consistencyForce;
      const attackSpeed = Math.hypot(wild.velocityX, wild.velocityY) || 1;
      wild.targetX = clamp(wild.x + (wild.velocityX / attackSpeed) * 1.7, -WORLD_X_LIMIT, WORLD_X_LIMIT);
      wild.targetY = clamp(wild.y + (wild.velocityY / attackSpeed) * 1.7, -WORLD_Y_LIMIT, WORLD_Y_LIMIT);
      wild.decisionTimer = Math.max(wild.decisionTimer, 0.65);
      wild.solidification = Math.min(1, wild.solidification + 0.12);
      spawnBurst(state, (wild.x + challenger.x) / 2, (wild.y + challenger.y) / 2, "spark", ELEMENT_COLORS[wild.element]);
      break;
  }

  if (wild.consistency === "gelatin" && wild.element === "neutral") {
    wild.velocityX -= nx * 1.2;
    wild.velocityY -= ny * 1.2;
  } else if (wild.consistency === "slippery" && wild.element === "neutral") {
    wild.velocityX += -ny * 1.0;
    wild.velocityY += nx * 1.0;
  } else if (wild.consistency === "shield" && wild.element === "neutral") {
    wild.solidification = Math.min(1, wild.solidification + delta * 0.4);
  }
  logLaw(
    state,
    "wild-resist",
    `¡El slime salvaje de ${wild.label} contraataca! Su elemento y consistencia definen su defensa.`,
    { category: "ecology", location: wild, specimenId: wild.id, speciesId: wild.speciesId },
  );
}

function getWildAttackRange(wild: SlimeState, challenger: SlimeState): number {
  if (wild.element === "fire" || wild.element === "magma") return 9;
  if (wild.element === "acid" || wild.element === "glow" || wild.element === "flash") return 7.5;
  if (wild.element === "ice") return 6;
  return getSlimeRadius(challenger) + getSlimeRadius(wild) + 0.08;
}

function isWildCalmedBy(state: GameState, wild: SlimeState, challenger: SlimeState): boolean {
  const fedNearby = state.droppedFood.some((food) =>
    food.amount > 0 && (!food.targetSlimeId || food.targetSlimeId === wild.id) &&
    dist(food.x, food.y, wild.x, wild.y) < RECRUITMENT_BAIT_APPROACH_RANGE,
  );
  const calmedByElement = (wild.element === "fire" && challenger.element === "ice")
    || (wild.element === "acid" && challenger.consistency === "shield");
  return wild.baitCalmRemaining > 0 || fedNearby || calmedByElement;
}

function launchCombatProjectile(
  state: GameState,
  shooter: SlimeState,
  target: SlimeState,
  distance: number,
  directionX: number,
  directionY: number,
): void {
  const speed = shooter.element === "magma" ? 7 : shooter.element === "acid" ? 8 : shooter.element === "ice" ? 10 : 9;
  const consistencySpeed = shooter.consistency === "slippery" ? 1.2 : shooter.consistency === "shield" ? 0.86 : 1;
  const projectileSpeed = speed * consistencySpeed;
  const radius = shooter.consistency === "shield" ? 0.3 : shooter.element === "magma" ? 0.34 : 0.22;
  state.sequence += 1;
  state.projectiles.push({
    id: `projectile-${state.sequence}`,
    targetId: target.id,
    element: shooter.element,
    x: shooter.x + directionX * 0.72,
    y: shooter.y + directionY * 0.72,
    velocityX: directionX * projectileSpeed,
    velocityY: directionY * projectileSpeed,
    radius,
    damage: shooter.element === "magma" ? 0.11 : shooter.element === "fire" ? 0.08 : 0.07,
    life: Math.max(0.12, distance / projectileSpeed),
    duration: Math.max(0.12, distance / projectileSpeed),
  });
  if (state.projectiles.length > 64) state.projectiles.shift();
}

function updateCombatProjectiles(state: GameState, delta: number): void {
  for (const projectile of state.projectiles) {
    projectile.x += projectile.velocityX * delta;
    projectile.y += projectile.velocityY * delta;
    projectile.life -= delta;

    const target = state.slimes.find((slime) => slime.id === projectile.targetId);
    if (!target || target.faction !== "colony") {
      projectile.life = 0;
      continue;
    }

    if (dist(projectile.x, projectile.y, target.x, target.y) <= getSlimeRadius(target) + projectile.radius) {
      const speed = Math.hypot(projectile.velocityX, projectile.velocityY) || 1;
      const nx = projectile.velocityX / speed;
      const ny = projectile.velocityY / speed;
      const baseForce = projectile.element === "magma" ? 4.2 : projectile.element === "fire" ? 3.5 : 2.7;
      const consistencyForce = target.consistency === "shield" ? 0.64 : target.consistency === "slippery" ? 1.2 : 1;
      const recoil = baseForce * consistencyForce / getSlimeMass(target);
      target.velocityX += nx * recoil;
      target.velocityY += ny * recoil;
      target.energy = Math.max(0.08, target.energy - projectile.damage);
      target.impact = Math.min(1, Math.max(target.impact, 0.92));
      target.impactX = nx;
      target.impactY = ny;
      target.agitation = Math.min(1, target.agitation + 0.8);
      target.reaction = projectile.element === "ice" ? "chilled" : "hurt";
      target.reactionTime = 0.68;
      target.targetX = target.x + nx * (1.7 + recoil * 0.24);
      target.targetY = target.y + ny * (1.7 + recoil * 0.24);

      if (projectile.element === "fire" || projectile.element === "magma") {
        addPatch(state, "scorch", target.x, target.y, 1.15, 3);
      } else if (projectile.element === "acid") {
        addPatch(state, "acid-pool", target.x, target.y, 1.45, 3.2);
        target.liquefaction = Math.min(1, target.liquefaction + 0.65);
      } else if (projectile.element === "ice") {
        addPatch(state, "frost", target.x, target.y, 1.8, 3.8);
        target.solidification = Math.min(1, target.solidification + 0.55);
      } else if (projectile.element === "glow" || projectile.element === "flash") {
        target.tameProgress = Math.max(0, target.tameProgress - 0.08);
      }

      spawnBurst(state, target.x, target.y, "spark", ELEMENT_COLORS[projectile.element]);
      projectile.life = 0;
    }
  }
  state.projectiles = state.projectiles.filter((projectile) => projectile.life > 0);
}

/** Mass scales with body area (2D cross-section) & consistency density. */
export function getSlimeMass(slime: Pick<SlimeState, "consistency" | "growth">): number {
  const growthScale = SLIME_MIN_GROWTH_SCALE + slime.growth * SLIME_GROWTH_SCALE_RANGE;
  return SLIME_BASE_MASS[slime.consistency] * growthScale * growthScale;
}

export function createInitialState(): GameState {
  const slimes: SlimeState[] = [
    // Distribute the starting crew around the whole safe clearing.
    makeSlime("col-1", "colony", "neutral", "shield", 5, 0, 0.2),
    makeSlime("col-2", "colony", "neutral", "gelatin", 1, 5.5, 1.5),
    makeSlime("col-3", "colony", "neutral", "slippery", -6, 3, 3.1, true),

    // Wild colonies across the vast 152x112 world!
    makeSlime("wild-fire-1", "wild", "fire", "gelatin", -49, -21, 0.7),
    makeSlime("wild-fire-2", "wild", "fire", "slippery", -53, -18, 2.4),
    makeSlime("wild-fire-3", "wild", "fire", "shield", -46, -24, 4.1),

    makeSlime("wild-ice-1", "wild", "ice", "shield", 40, -19, 0.3),
    makeSlime("wild-ice-2", "wild", "ice", "gelatin", 50, -25, 1.9),
    makeSlime("wild-ice-3", "wild", "ice", "slippery", 46, -16, 3.7),

    makeSlime("wild-glow-1", "wild", "glow", "slippery", 39, 22, 1.2),
    makeSlime("wild-glow-2", "wild", "glow", "gelatin", 49, 28, 2.8),
    makeSlime("wild-glow-3", "wild", "glow", "slippery", 37, 30, 4.5),

    makeSlime("wild-acid-1", "wild", "acid", "slippery", -36, 22, 0.9),
    makeSlime("wild-acid-2", "wild", "acid", "gelatin", -46, 28, 2.2),
    makeSlime("wild-acid-3", "wild", "acid", "shield", -40, 32, 3.9),

    // Friendly nearby scouts along the outward passes to discover early!
    makeSlime("wild-near-1", "wild", "fire", "gelatin", -11, -7.2, 1.1),
    makeSlime("wild-near-2", "wild", "glow", "slippery", 19, 9, 2.6),
  ];

  const state: GameState = {
    slimes,
    domes: [
      { id: "dome-meadow", biomeId: "meadow", name: "Biocúpola Central", x: -1.5, y: -1.2, radius: 3.1, built: true, buildProgress: 1, costMinerals: 0 },
      { id: "dome-ember", biomeId: "ember", name: "Biocúpola Volcánica", x: -50, y: -21, radius: 3.0, built: false, buildProgress: 0, costMinerals: DOME_BUILD_COST_MINERALS },
      { id: "dome-frost", biomeId: "frost", name: "Biocúpola Glacial", x: 50, y: -24, radius: 3.0, built: false, buildProgress: 0, costMinerals: DOME_BUILD_COST_MINERALS },
      { id: "dome-glow", biomeId: "glow-caves", name: "Biocúpola de la Gruta", x: 48, y: 26, radius: 3.0, built: false, buildProgress: 0, costMinerals: DOME_BUILD_COST_MINERALS },
      { id: "dome-swamp", biomeId: "swamp", name: "Biocúpola del Pantano", x: -50, y: 28, radius: 3.0, built: false, buildProgress: 0, costMinerals: DOME_BUILD_COST_MINERALS },
    ],
    cliffs: [
      // Continuous canyon ridge separating Meadow from Glacier (NE), ONE ice-walled gap at (23, -12)
      { id: "c-ne-1", ax: 6, ay: -54, bx: 19.5, by: -16.5, thickness: 2.0 },
      { id: "c-ne-2", ax: 26.5, ay: -8.0, bx: 72, by: -1.5, thickness: 2.0 },
      // Continuous canyon ridge separating Meadow from Swamp (SW), ONE rock-walled gap at (-21, 14)
      { id: "c-sw-1", ax: -72, ay: 6.0, bx: -25.5, by: 12.2, thickness: 2.0 },
      { id: "c-sw-2", ax: -16.5, ay: 16.5, bx: -5, by: 54, thickness: 2.0 },
    ],
    barriers: [
      { id: "ice-wall-1", name: "Muro de Hielo (usa Fuego/Magma)", kind: "ice-wall", x: 23, y: -12, radius: 3.4, integrity: 1, cleared: false },
      { id: "rock-wall-1", name: "Derrumbe Mineral (usa Ácido/Magma)", kind: "rock-wall", x: -21, y: 14, radius: 3.3, integrity: 1, cleared: false },
    ],
    foodNodes: [
      { id: "food-1", kind: "nectar", x: -7.5, y: 4.0, amount: 45, maxAmount: 45, regrows: false },
      { id: "food-2", kind: "protein-mushroom", x: 5.5, y: 4.8, amount: 45, maxAmount: 45, regrows: false },
      { id: "food-3", kind: "nectar", x: -28, y: 2, amount: 100, maxAmount: 100, regrows: true },
      { id: "food-4", kind: "protein-mushroom", x: -42, y: -18, amount: 100, maxAmount: 100, regrows: true },
      { id: "food-5", kind: "nectar", x: 43, y: -18, amount: 100, maxAmount: 100, regrows: true },
      { id: "food-6", kind: "protein-mushroom", x: 44, y: 23, amount: 100, maxAmount: 100, regrows: true },
      { id: "food-7", kind: "nectar", x: -46, y: 31, amount: 100, maxAmount: 100, regrows: true },
      { id: "food-8", kind: "protein-mushroom", x: 52, y: -30, amount: 100, maxAmount: 100, regrows: true },
      { id: "food-9", kind: "nectar", x: 54, y: 32, amount: 100, maxAmount: 100, regrows: true },
      { id: "food-10", kind: "protein-mushroom", x: -56, y: -26, amount: 100, maxAmount: 100, regrows: true },
    ],
    mineralVeins: [
      { id: "vein-1", name: "Veta de Cuarzo", x: -10, y: 8, amount: 34, maxAmount: 34, depleted: false },
      { id: "vein-2", name: "Veta de Azufre", x: -34, y: 21, amount: 110, maxAmount: 110, depleted: false },
      { id: "vein-3", name: "Veta de Obsidiana", x: -52, y: -14, amount: 120, maxAmount: 120, depleted: false },
      { id: "vein-4", name: "Veta Glacial", x: 36, y: -28, amount: 100, maxAmount: 100, depleted: false },
      { id: "vein-5", name: "Veta Bioluminiscente", x: 50, y: 18, amount: 105, maxAmount: 105, depleted: false },
      { id: "vein-6", name: "Veta Central de Cuarzo", x: 14, y: 16, amount: 90, maxAmount: 90, depleted: false },
    ],
    patches: [],
    bursts: [],
    projectiles: [],
    droppedFood: [],
    explored: new Uint8Array(FOG_COLS * FOG_ROWS),
    exploredCount: 0,
    recruitmentTargetId: null,
    commandMode: "command",
    minerals: 8,
    nutrients: 18,
    fusionsCount: 0,
    tamedCount: 0,
    divisionsCount: 0,
    elapsedSeconds: 0,
    message: "Expedición de campo: recluta el Fuego cercano antes de entrar en la Caldera; deja a dos slimes en el refugio.",
    messageTimeRemaining: 7,
    journal: [],
    discoveredLaws: [],
    discoveredLocations: [],
    speciesRegistry: [],
    completedGoals: [],
    establishedBiomes: [],
    victoryAchieved: false,
    sequence: 100,
  };

  scaleInitialWorld(state);

  // Reveal starting clearing around initial biocúpola
  revealFog(state, -1.5, -1.2, 27.5);
  return state;
}

function scaleInitialWorld(state: GameState): void {
  const scalePoint = (point: WorldPoint): void => {
    point.x *= WORLD_CONTENT_SCALE;
    point.y *= WORLD_CONTENT_SCALE;
  };
  for (const slime of state.slimes) {
    scalePoint(slime);
    slime.targetX *= WORLD_CONTENT_SCALE;
    slime.targetY *= WORLD_CONTENT_SCALE;
    slime.homeX *= WORLD_CONTENT_SCALE;
    slime.homeY *= WORLD_CONTENT_SCALE;
    slime.moveTargetX *= WORLD_CONTENT_SCALE;
    slime.moveTargetY *= WORLD_CONTENT_SCALE;
  }
  for (const dome of state.domes) {
    scalePoint(dome);
    dome.radius *= WORLD_CONTENT_SCALE;
  }
  for (const cliff of state.cliffs) {
    cliff.ax *= WORLD_CONTENT_SCALE;
    cliff.ay *= WORLD_CONTENT_SCALE;
    cliff.bx *= WORLD_CONTENT_SCALE;
    cliff.by *= WORLD_CONTENT_SCALE;
    cliff.thickness *= WORLD_CONTENT_SCALE;
  }
  for (const barrier of state.barriers) {
    scalePoint(barrier);
    barrier.radius *= WORLD_CONTENT_SCALE;
  }
  for (const point of [...state.foodNodes, ...state.mineralVeins]) scalePoint(point);
}

export function updateSimulation(
  state: GameState,
  input: GameInput,
  deltaSeconds: number,
): void {
  const delta = Number.isFinite(deltaSeconds)
    ? Math.max(0, Math.min(deltaSeconds, 0.1))
    : 0;
  state.elapsedSeconds += delta;
  state.messageTimeRemaining = Math.max(0, state.messageTimeRemaining - delta);
  if (state.messageTimeRemaining === 0) state.message = "";

  handleInput(state, input);
  updateEnvironmentPatches(state, delta);
  updateBursts(state, delta);
  updateFoodNodes(state, delta);
  updateSlimes(state, delta);
  updateCombatProjectiles(state, delta);
  evaluateGoals(state);
}

function handleInput(state: GameState, input: GameInput): void {
  if (input.modeSelected) {
    state.commandMode = input.modeSelected;
  }

  if (input.breedSelected) {
    breedSelectedSlime(state);
  }

  if (input.retreatAll) {
    retreatColony(state);
  }

  if (input.triggerFuse) {
    triggerFusionPair(state);
  }

  if (input.selectIds) {
    const idSet = new Set(input.selectIds);
    if (input.selectionMode !== "add" && input.selectionMode !== "toggle") {
      for (const s of state.slimes) {
        if (s.faction === "colony") s.selected = false;
      }
    }
    for (const s of state.slimes) {
      if (s.faction !== "colony" || !idSet.has(s.id)) continue;
      s.selected = input.selectionMode === "toggle" ? !s.selected : true;
    }
  }

  if (input.selectAt) {
    const clicked = isExploredAt(state, input.selectAt)
      ? findClosestSlime(state, input.selectAt, "colony")
      : null;
    if (input.selectionMode === "replace" || !input.selectionMode) {
      for (const s of state.slimes) {
        if (s.faction === "colony") s.selected = false;
      }
    }
    if (clicked) {
      clicked.selected = input.selectionMode === "toggle" ? !clicked.selected : true;
    }
  }

  if (input.rightClickAt) {
    issueContextualOrder(state, clampPoint(input.rightClickAt));
  }

  if (input.leftActionAt) {
    const pt = clampPoint(input.leftActionAt);
    if (state.commandMode === "feed") {
      dropFood(state, pt);
    } else if (state.commandMode === "build-dome") {
      tryBuildDomeAt(state, pt);
    } else {
      issueContextualOrder(state, pt);
    }
  }
}

function issueContextualOrder(state: GameState, pt: WorldPoint): void {
  const selected = state.slimes.filter((s) => s.faction === "colony" && s.selected);
  if (selected.length === 0) {
    notify(state, "Selecciona al menos un slime de colonia antes de asignar una orden.");
    return;
  }

  // Resolve equally close world targets without letting a nearby slime steal a resource click.
  const clickedWild = findClosestSlime(state, pt, "wild", 1.25);
  const baitedWild = state.slimes
    .filter((slime) =>
      slime.faction === "wild" &&
      slime.baitCalmRemaining > 0 &&
      dist(slime.x, slime.y, pt.x, pt.y) <= RECRUITMENT_BOND_RANGE,
    )
    .sort((a, b) => dist(a.x, a.y, pt.x, pt.y) - dist(b.x, b.y, pt.x, pt.y))[0] ?? null;
  const wild = baitedWild && (!clickedWild || baitedWild.id === clickedWild.id ||
    dist(baitedWild.x, baitedWild.y, pt.x, pt.y) < dist(clickedWild.x, clickedWild.y, pt.x, pt.y))
    ? baitedWild
    : clickedWild;
  const prioritizeBaitedWild = !!baitedWild && wild?.id === baitedWild.id &&
    dist(baitedWild.x, baitedWild.y, pt.x, pt.y) <= RECRUITMENT_BOND_RANGE;
  const clickedDome = [...state.domes]
    .sort((a, b) => dist(a.x, a.y, pt.x, pt.y) - dist(b.x, b.y, pt.x, pt.y))[0];
  const domeDistance = clickedDome ? dist(clickedDome.x, clickedDome.y, pt.x, pt.y) : Number.POSITIVE_INFINITY;
  const wildDistance = wild ? dist(wild.x, wild.y, pt.x, pt.y) : Number.POSITIVE_INFINITY;
  const foodDistance = state.foodNodes
    .filter((food) => food.amount > 5 && isExploredAt(state, food))
    .reduce((nearest, food) => Math.min(nearest, dist(food.x, food.y, pt.x, pt.y)), Number.POSITIVE_INFINITY);
  const veinDistance = state.mineralVeins
    .filter((vein) => !vein.depleted && isExploredAt(state, vein))
    .reduce((nearest, vein) => Math.min(nearest, dist(vein.x, vein.y, pt.x, pt.y)), Number.POSITIVE_INFINITY);
  const resourceDistance = Math.min(foodDistance, veinDistance);
  const prioritizeResource = !prioritizeBaitedWild && resourceDistance <= 2.5 && resourceDistance <= wildDistance && resourceDistance <= domeDistance;
  const prioritizeDome = !prioritizeBaitedWild && !!clickedDome && domeDistance <= clickedDome.radius + 3.2 &&
    domeDistance <= wildDistance && domeDistance <= resourceDistance;

  if (wild && !prioritizeDome && !prioritizeResource) {
    state.recruitmentTargetId = wild.id;
    const baited = wild.baitCalmRemaining > 0 || state.droppedFood.some((food) =>
      food.targetSlimeId === wild.id && food.amount > 0,
    );
    const readyRecruiter = baited
      ? selected
        .filter((slime) => dist(slime.x, slime.y, wild.x, wild.y) <= RECRUITMENT_BAIT_APPROACH_RANGE)
        .sort((a, b) => b.energy - a.energy || dist(a.x, a.y, wild.x, wild.y) - dist(b.x, b.y, wild.x, wild.y))[0]
      : null;
    if (!baited || !readyRecruiter) {
      const standoffDistance = getWildStandoffDistance(wild.element);
      for (let i = 0; i < selected.length; i += 1) {
        const slime = selected[i];
        const dx = slime.x - wild.x;
        const dy = slime.y - wild.y;
        const distance = Math.hypot(dx, dy);
        const angle = distance > 0.01 ? Math.atan2(dy, dx) : (i / selected.length) * Math.PI * 2;
        const targetX = distance > standoffDistance
          ? clamp(wild.x + Math.cos(angle) * standoffDistance, -WORLD_X_LIMIT, WORLD_X_LIMIT)
          : slime.x;
        const targetY = distance > standoffDistance
          ? clamp(wild.y + Math.sin(angle) * standoffDistance, -WORLD_Y_LIMIT, WORLD_Y_LIMIT)
          : slime.y;
        slime.order = "move";
        slime.orderTargetId = null;
        slime.targetX = targetX;
        slime.targetY = targetY;
        slime.moveTargetX = targetX;
        slime.moveTargetY = targetY;
        slime.reaction = "curious";
        slime.reactionTime = 0.8;
      }
      spawnBurst(state, wild.x, wild.y, "order", ELEMENT_COLORS[wild.element]);
      notify(state, baited
        ? `El reclutador aún está lejos de ${wild.label}; acércate antes de vincular.`
        : `Aproximación segura a ${wild.label}; cuando el scout esté cerca, pulsa 2 y vuelve a hacer clic en el slime.`);
      return;
    }

    readyRecruiter.order = "seek-slime";
    readyRecruiter.orderTargetId = wild.id;
    readyRecruiter.targetX = wild.x;
    readyRecruiter.targetY = wild.y;
    readyRecruiter.reaction = "curious";
    readyRecruiter.reactionTime = 1.4;
    spawnBurst(state, wild.x, wild.y, "order", ELEMENT_COLORS[wild.element]);
    notify(state, `Reclutador asignado a ${wild.label}; el resto de la cuadrilla permanece a salvo.`);
    return;
  }

  if (prioritizeDome && clickedDome && !prioritizeResource) {
    for (let i = 0; i < selected.length; i += 1) {
      const slime = selected[i];
      const angle = (i / Math.max(1, selected.length)) * Math.PI * 2;
      const spread = selected.length > 1 ? 0.95 : 0;
      slime.order = "move";
      slime.orderTargetId = null;
      slime.targetX = clickedDome.x + Math.cos(angle) * spread;
      slime.targetY = clickedDome.y + Math.sin(angle) * spread;
      slime.moveTargetX = slime.targetX;
      slime.moveTargetY = slime.targetY;
      slime.reaction = "curious";
      slime.reactionTime = 0.8;
    }
    spawnBurst(state, clickedDome.x, clickedDome.y, "order", 0x6dffb8);
    notify(state, clickedDome.built
      ? `Orden: reúne a la cuadrilla en ${clickedDome.name}.`
      : `Orden: explora la plaza de ${clickedDome.name}.`);
    return;
  }

  // Check if right-clicking a food node
  const food = state.foodNodes.find(
    (f) => f.amount > 5 && isExploredAt(state, f) && dist(f.x, f.y, pt.x, pt.y) <= 2.3,
  );
  if (food) {
    for (let i = 0; i < selected.length; i += 1) {
      const s = selected[i];
      s.order = "harvest-food";
      s.orderTargetId = food.id;
      s.targetX = food.x + Math.cos(i * 1.4) * 0.9;
      s.targetY = food.y + Math.sin(i * 1.4) * 0.9;
      s.reaction = "curious";
      s.reactionTime = 1.0;
    }
    spawnBurst(state, food.x, food.y, "order", 0x8ef584);
    notify(state, `Orden: recolectar ${food.kind === "nectar" ? "néctar" : "hongos nutritivos"}.`);
    return;
  }

  // Check if right-clicking a mineral vein
  const vein = state.mineralVeins.find(
    (v) => !v.depleted && isExploredAt(state, v) && dist(v.x, v.y, pt.x, pt.y) <= 2.5,
  );
  if (vein) {
    for (let i = 0; i < selected.length; i += 1) {
      const s = selected[i];
      s.order = "mine-vein";
      s.orderTargetId = vein.id;
      s.targetX = vein.x + Math.cos(i * 1.5) * 1.0;
      s.targetY = vein.y + Math.sin(i * 1.5) * 1.0;
      s.reaction = "curious";
      s.reactionTime = 1.0;
    }
    spawnBurst(state, vein.x, vein.y, "order", 0xf5d062);
    notify(state, `Orden: extraer ${vein.name}.`);
    return;
  }

  // Otherwise: move & explore!
  for (let i = 0; i < selected.length; i += 1) {
    const s = selected[i];
    const angle = (i / Math.max(1, selected.length)) * Math.PI * 2;
    const spread = selected.length > 1 ? 0.95 : 0;
    s.order = "move";
    s.orderTargetId = null;
    s.targetX = clamp(pt.x + Math.cos(angle) * spread, -WORLD_X_LIMIT, WORLD_X_LIMIT);
    s.targetY = clamp(pt.y + Math.sin(angle) * spread, -WORLD_Y_LIMIT, WORLD_Y_LIMIT);
    s.moveTargetX = s.targetX;
    s.moveTargetY = s.targetY;
    s.reaction = "curious";
    s.reactionTime = 0.8;
  }
  spawnBurst(state, pt.x, pt.y, "order", 0x6dffb8);
}

function dropFood(state: GameState, pt: WorldPoint): void {
  if (state.nutrients < FEED_COST_NUTRIENTS) {
    notify(state, `Necesitas ${FEED_COST_NUTRIENTS} nutrientes. Recolecta en los arbustos.`);
    return;
  }
  const activeWildId = state.slimes.find((slime) =>
    slime.faction === "colony" && slime.selected && slime.order === "seek-slime",
  )?.orderTargetId;
  const activeWild = state.slimes.find((slime) => slime.id === activeWildId && slime.faction === "wild");
  const missionWild = state.slimes.find((slime) =>
    slime.id === state.recruitmentTargetId &&
    slime.faction === "wild" &&
    dist(slime.x, slime.y, pt.x, pt.y) <= RECRUITMENT_BAIT_APPROACH_RANGE,
  );
  const nearbyWild = activeWild ?? missionWild ?? findClosestSlime(state, pt, "wild", RECRUITMENT_BAIT_APPROACH_RANGE);
  const dropPoint = nearbyWild ? { x: nearbyWild.x, y: nearbyWild.y } : pt;
  state.nutrients -= FEED_COST_NUTRIENTS;
  state.sequence += 1;
  if (state.droppedFood.length >= MAX_DROPPED_FOOD) state.droppedFood.shift();
  state.droppedFood.push({
    id: `drop-${state.sequence}`,
    x: dropPoint.x,
    y: dropPoint.y,
    amount: RECRUITMENT_BAIT_AMOUNT,
    targetSlimeId: nearbyWild?.id,
  });
  if (nearbyWild) {
    state.recruitmentTargetId = nearbyWild.id;
    nearbyWild.baitCalmRemaining = Math.max(nearbyWild.baitCalmRemaining, RECRUITMENT_BAIT_CALM_SECONDS);
    nearbyWild.reactionTime = Math.max(nearbyWild.reactionTime, 6);
    nearbyWild.reaction = "eating";
    nearbyWild.agitation = Math.min(nearbyWild.agitation, 0.25);
  }
  spawnBurst(state, dropPoint.x, dropPoint.y, "order", 0xffd266);
  notify(state, nearbyWild
    ? `Néctar junto a ${nearbyWild.label}; calma durante ${RECRUITMENT_BAIT_CALM_SECONDS} s. Clic derecho sobre él para iniciar el vínculo.`
    : "Néctar colocado en el terreno; atraerá al salvaje observado más cercano.");
  state.commandMode = "command";
}

function tryBuildDomeAt(state: GameState, pt: WorldPoint): void {
  const site = state.domes.find(
    (d) => !d.built && isExploredAt(state, d) && dist(d.x, d.y, pt.x, pt.y) <= d.radius + 3.2,
  );
  if (!site) {
    notify(state, "Explora una plaza de biocúpola antes de construir el refugio.");
    return;
  }
  const crewCount = state.slimes.filter((slime) =>
    slime.faction === "colony" && dist(slime.x, slime.y, site.x, site.y) <= DOME_BUILD_CREW_RADIUS,
  ).length;
  if (crewCount < DOME_BUILD_CREW_SIZE) {
    notify(state, `Cuadrilla incompleta: reúne ${DOME_BUILD_CREW_SIZE} slimes en la plaza (hay ${crewCount}).`);
    return;
  }
  if (state.minerals < site.costMinerals) {
    notify(state, `Necesitas ${site.costMinerals} minerales (tienes ${Math.floor(state.minerals)}).`);
    return;
  }
  state.minerals -= site.costMinerals;
  site.built = true;
  site.buildProgress = 1;
  for (const slime of state.slimes.filter((candidate) => candidate.order === "return-home")) {
    const refuge = state.domes
      .filter((dome) => dome.built)
      .sort((a, b) => dist(slime.x, slime.y, a.x, a.y) - dist(slime.x, slime.y, b.x, b.y))[0];
    if (refuge) slime.orderTargetId = refuge.id;
  }
  revealFog(state, site.x, site.y, 13 * WORLD_CONTENT_SCALE);
  spawnBurst(state, site.x, site.y, "fusion", 0x7effcf);
  logLaw(
    state,
    `dome-${site.id}`,
    `¡${site.name} construida! El equipo ha asegurado un refugio en terreno hostil.`,
    { category: "logistics", location: site },
  );
  state.commandMode = "command";
}

function retreatColony(state: GameState): void {
  const colony = state.slimes.filter((s) => s.faction === "colony");
  if (colony.length === 0) return;
  for (let i = 0; i < colony.length; i += 1) {
    const s = colony[i];
    const anchor = state.domes
      .filter((d) => d.built)
      .sort((a, b) => dist(s.x, s.y, a.x, a.y) - dist(s.x, s.y, b.x, b.y))[0];
    if (!anchor) continue;
    const angle = Math.atan2(s.y - anchor.y, s.x - anchor.x);
    s.order = "return-home";
    s.orderTargetId = anchor.id;
    s.targetX = anchor.x + Math.cos(angle) * (anchor.radius + 1.4);
    s.targetY = anchor.y + Math.sin(angle) * (anchor.radius + 1.4);
    s.reaction = "curious";
    s.reactionTime = 1.0;
  }
  state.commandMode = "command";
  notify(state, `Retirada ordenada: ${colony.length} slimes regresan a su biocúpula más cercana.`);
}

function sendSlimeHome(state: GameState, slime: SlimeState): void {
  const anchor = state.domes
    .filter((dome) => dome.built)
    .sort((a, b) => dist(slime.x, slime.y, a.x, a.y) - dist(slime.x, slime.y, b.x, b.y))[0];
  if (!anchor) {
    slime.order = "idle";
    slime.orderTargetId = null;
    return;
  }
  const angle = Math.atan2(slime.y - anchor.y, slime.x - anchor.x);
  slime.order = "return-home";
  slime.orderTargetId = anchor.id;
  slime.targetX = anchor.x + Math.cos(angle) * (anchor.radius + 1.4);
  slime.targetY = anchor.y + Math.sin(angle) * (anchor.radius + 1.4);
}

function deliverMineralCargo(state: GameState, slime: SlimeState): void {
  if (slime.order === "mine-vein") return;
  const refuge = state.domes.find((dome) =>
    dome.built && dist(slime.x, slime.y, dome.x, dome.y) <= DOME_SAFE_RADIUS,
  );
  if (!refuge) return;

  if (slime.cargoMinerals > 0) {
    const delivered = slime.cargoMinerals;
    state.minerals += delivered;
    slime.cargoMinerals = 0;
    notify(state, `${slime.label} entrega ${Math.floor(delivered)} minerales en ${refuge.name}.`);
    appendJournalEntry(state, `${slime.label} asegura ${Math.floor(delivered)} minerales al volver a ${refuge.name}.`, {
      category: "logistics",
      location: refuge,
      specimenId: slime.id,
      speciesId: slime.speciesId,
    });
  }
  slime.homeX = refuge.x;
  slime.homeY = refuge.y;
  if (slime.order === "return-home") {
    slime.order = "idle";
    slime.orderTargetId = null;
    slime.targetX = slime.x;
    slime.targetY = slime.y;
  }
}

function triggerFusionPair(state: GameState): void {
  const parents = state.slimes.filter((slime) => slime.faction === "colony" && slime.selected).slice(0, 2);
  if (parents.length < 2) {
    notify(state, "Selecciona dos slimes de colonia para cruzar sus genomas.");
    return;
  }
  if (state.slimes.filter((slime) => slime.faction === "colony").length >= MAX_SLIMES) {
    notify(state, "La colonia alcanzó su capacidad máxima.");
    return;
  }
  if (state.nutrients < CROSS_COST_NUTRIENTS) {
    notify(state, `Necesitas ${CROSS_COST_NUTRIENTS} nutrientes para incubar un cruce genético.`);
    return;
  }

  const [a, b] = parents;
  state.nutrients -= CROSS_COST_NUTRIENTS;
  state.sequence += 1;
  const seed = state.sequence + a.id.length * 31 + b.id.length * 67;
  const isMagma = (a.element === "fire" && b.element === "neutral" && b.consistency === "shield")
    || (b.element === "fire" && a.element === "neutral" && a.consistency === "shield");
  const isFlash = (a.element === "glow" && b.element === "neutral" && b.consistency === "slippery")
    || (b.element === "glow" && a.element === "neutral" && a.consistency === "slippery");
  const element = isMagma ? "magma" : isFlash ? "flash" : deterministic(a.id, seed) < 0.5 ? a.element : b.element;
  const consistency = isMagma ? "shield" : isFlash ? "slippery" : deterministic(b.id, seed) < 0.5 ? a.consistency : b.consistency;
  const x = (a.x + b.x) / 2;
  const y = (a.y + b.y) / 2;
  for (const [parent, partner] of [[a, b], [b, a]] as const) {
    parent.reaction = "fusing";
    parent.reactionTime = SLIME_REPRODUCTIVE_ANIMATION_SECONDS;
    parent.socialCooldown = Math.max(parent.socialCooldown, SLIME_REPRODUCTIVE_ANIMATION_SECONDS);
    parent.birthOffsetX = partner.x - parent.x;
    parent.birthOffsetY = partner.y - parent.y;
  }
  const child = makeSlime(`col-x${state.sequence}`, "colony", element, consistency, x, y, seed, false);
  child.genome = mixGenomes(a.genome, b.genome, seed);
  child.speciesId = getSpeciesId(child.element, child.consistency, child.genome);
  child.parentSpeciesIds = [...new Set([a.speciesId, b.speciesId])];
  child.generation = Math.max(a.generation, b.generation) + 1;
  child.growth = 0;
  child.reaction = "hatching";
  child.reactionTime = SLIME_REPRODUCTIVE_ANIMATION_SECONDS;
  child.socialCooldown = SLIME_REPRODUCTIVE_ANIMATION_SECONDS;
  child.decisionTimer = SLIME_REPRODUCTIVE_ANIMATION_SECONDS + 0.1;
  state.slimes.push(child);
  state.fusionsCount += 1;
  spawnBurst(state, x, y, "fusion", ELEMENT_COLORS[element]);
  if (isExploredAt(state, child) && registerSpeciesSpecimen(state, child)) {
    logLaw(
      state,
      `cross-${child.speciesId}`,
      `Nuevo genoma registrado: ${ELEMENT_LABELS[element]} · ${getGenomeTraits(child.genome).join(" / ")}.`,
      { category: "species", location: child, specimenId: child.id, speciesId: child.speciesId },
    );
  }
  notify(state, `Cruce incubado: ${a.label} × ${b.label} → ${ELEMENT_LABELS[element]}. Los progenitores permanecen en la colonia.`);
}

function evaluateGoals(state: GameState): void {
  const explorePct = Math.round((state.exploredCount / (FOG_COLS * FOG_ROWS)) * 100);

  const grant = (id: string, text: string, bonusMinerals = 0, bonusNutrients = 0) => {
    if (state.completedGoals.includes(id)) return;
    state.completedGoals.push(id);
    state.minerals += bonusMinerals;
    state.nutrients += bonusNutrients;
    logLaw(state, `goal-${id}`, text, { category: "research" });
  };

  if (explorePct >= 20) {
    grant("explore-20", "¡Meta 1 lista! Exploraste el 20% del mapa (+12 nutrientes).", 0, 12);
  }
  if (state.tamedCount >= 1) {
    grant("tame-1", "¡Meta 2 lista! Reclutaste tu primer slime salvaje (+12 minerales).", 12, 0);
  }

  const settlementStatuses = getBiomeSettlementStatuses(state);
  for (const status of settlementStatuses) {
    if (!status.established || state.establishedBiomes.includes(status.biomeId)) continue;
    state.establishedBiomes.push(status.biomeId);
    grant(
      `settle-${status.biomeId}`,
      `¡Puesto autónomo establecido en ${status.name}! La colonia ya puede sostenerse aquí.`,
      8,
      8,
    );
  }

  if (getFieldResearchStatus(state).complete && !state.victoryAchieved) {
    state.victoryAchieved = true;
    grant(
      "victory",
      "¡ATLAS DE CAMPO COMPLETO! Has documentado las especies nativas, asegurado sus hábitats y registrado un cruce genético. Puedes seguir explorando en modo libre.",
      25,
      25,
    );
  }
}

function breedSelectedSlime(state: GameState): void {
  const colony = state.slimes.filter((s) => s.faction === "colony");
  if (colony.length >= MAX_SLIMES) {
    notify(state, "La colonia alcanzó su capacidad máxima.");
    return;
  }
  const parent = colony.find((s) => s.selected) ?? colony[0];
  if (!parent) return;
  if (state.nutrients < BREED_COST_NUTRIENTS) {
    notify(state, `Necesitas ${BREED_COST_NUTRIENTS} nutrientes para criar un slime.`);
    return;
  }
  state.nutrients -= BREED_COST_NUTRIENTS;
  state.sequence += 1;
  state.divisionsCount += 1;
  const angle = (state.sequence * 2.399) % (Math.PI * 2);
  parent.reaction = "dividing";
  parent.reactionTime = SLIME_REPRODUCTIVE_ANIMATION_SECONDS;
  parent.socialCooldown = Math.max(parent.socialCooldown, SLIME_REPRODUCTIVE_ANIMATION_SECONDS);
  const child = makeSlime(
    `col-b${state.sequence}`,
    "colony",
    parent.element,
    parent.consistency,
    clamp(parent.x + Math.cos(angle) * 1.35, -WORLD_X_LIMIT, WORLD_X_LIMIT),
    clamp(parent.y + Math.sin(angle) * 1.35, -WORLD_Y_LIMIT, WORLD_Y_LIMIT),
    angle,
    false,
  );
  child.genome = mixGenomes(parent.genome, parent.genome, state.sequence);
  child.speciesId = getSpeciesId(child.element, child.consistency, child.genome);
  child.parentSpeciesIds = [parent.speciesId];
  child.generation = parent.generation + 1;
  child.growth = 0;
  child.reaction = "hatching";
  child.reactionTime = SLIME_REPRODUCTIVE_ANIMATION_SECONDS;
  child.socialCooldown = SLIME_REPRODUCTIVE_ANIMATION_SECONDS;
  child.decisionTimer = SLIME_REPRODUCTIVE_ANIMATION_SECONDS + 0.1;
  child.birthOffsetX = child.x - parent.x;
  child.birthOffsetY = child.y - parent.y;
  const separationLength = Math.hypot(child.birthOffsetX, child.birthOffsetY) || 1;
  child.velocityX = (child.birthOffsetX / separationLength) * 1.1;
  child.velocityY = (child.birthOffsetY / separationLength) * 1.1;
  parent.velocityX -= (child.birthOffsetX / separationLength) * 0.24;
  parent.velocityY -= (child.birthOffsetY / separationLength) * 0.24;
  state.slimes.push(child);
  if (isExploredAt(state, child) && registerSpeciesSpecimen(state, child)) {
    logLaw(
      state,
      `breed-${child.speciesId}`,
      `Mutación registrada: ${getGenomeTraits(child.genome).join(" / ")}.`,
      { category: "species", location: child, specimenId: child.id, speciesId: child.speciesId },
    );
  }
  spawnBurst(state, parent.x, parent.y, "divide", ELEMENT_COLORS[parent.element]);
  logLaw(
    state,
    `breed-${state.divisionsCount}`,
    `¡Cría! ${parent.label} produce un nuevo individuo con mutaciones heredables.`,
    { category: "species", location: child, specimenId: child.id, speciesId: child.speciesId },
  );
}

function updateSlimes(state: GameState, delta: number): void {
  for (const s of state.slimes) {
    s.localTempC = sampleTemp(state, s.x, s.y);
    s.viscosity = getSlimeViscosity(s);
    s.reactionTime = Math.max(0, s.reactionTime - delta);
    s.socialCooldown = Math.max(0, s.socialCooldown - delta);
    s.baitCalmRemaining = Math.max(0, s.baitCalmRemaining - delta);
    s.patchCooldown = Math.max(0, s.patchCooldown - delta);
    s.impact *= Math.exp(-5 * delta);
    s.agitation *= Math.exp(-0.7 * delta);
    s.solidification = Math.max(0, s.solidification - 0.14 * delta);
    s.liquefaction = Math.max(0, s.liquefaction - 0.22 * delta);
    s.energy = Math.max(0.08, s.energy - 0.0014 * delta);
    s.growth = Math.min(1, s.growth + SLIME_GROWTH_RATE * delta);

    const speed = Math.hypot(s.velocityX, s.velocityY);
    const freq = 1.5 + (1 - s.viscosity) * 1.4 + speed * 0.35;
    s.pulsePhase = (s.pulsePhase + delta * freq * Math.PI * 2) % (Math.PI * 2);

    if (s.reactionTime === 0 && s.reaction !== "calm") s.reaction = "calm";
    const reproductiveReaction = s.reaction;
    const reproductiveReactionTime = s.reactionTime;

    // Reveal fog of war for colony slimes (Glow slimes illuminate MUCH wider; cave dims normal slimes!)
    if (s.faction === "colony") {
      const inDarkCave = dist(s.x, s.y, GLOW_CAVE.x, GLOW_CAVE.y) < GLOW_CAVE.radius * 0.82;
      const vision = inDarkCave
        ? 3.5 + s.genome.luminescence * 9.2
        : 10 + s.genome.luminescence * 8.3;
      revealFog(state, s.x, s.y, vision);
    }

    // Extremophile biology: real survival advantages & thermal/pH stress!
    const nearBuiltDome = state.domes.some(
      (d) => d.built && dist(s.x, s.y, d.x, d.y) < DOME_SAFE_RADIUS,
    );
    if (nearBuiltDome) {
      s.energy = Math.min(1, s.energy + DOME_RECOVERY_RATE * delta);
    } else {
      let stress = s.faction === "colony" ? EXPEDITION_ENERGY_DRAIN : 0;
      stress += getSlimeThermalStress(s);
      if (s.localTempC > 38) {
        if (s.genome.heatTolerance < 0.55) {
          s.reaction = "steaming";
          s.reactionTime = 0.4;
        }
      } else if (s.localTempC < 4) {
        if (s.genome.coldTolerance < 0.55) {
          s.reaction = "chilled";
          s.reactionTime = 0.4;
        }
      }
      const acidExposure = clamp(
        1 - dist(s.x, s.y, ACID_SWAMP.x, ACID_SWAMP.y) / (ACID_SWAMP.radius * 0.82),
        0,
        1,
      );
      stress += acidExposure * (0.0008 + (1 - s.genome.acidTolerance) * 0.0042);
      s.energy = Math.max(0.08, s.energy - stress * delta);
    }

    // Real elemental environment effects!!
    applyElementalGroundEffect(state, s, delta);
    if (isReproductiveAnimation(reproductiveReaction)) {
      s.reaction = reproductiveReaction;
      s.reactionTime = reproductiveReactionTime;
    }

    // Execute behavior / orders
    if (!isReproductiveAnimation(s.reaction)) updateSlimeAI(state, s, delta);
    moveSlime(state, s, delta);
    deliverMineralCargo(state, s);
    consumeDroppedFood(state, s, delta);
  }

  // Real slime-to-slime collisions, steam reactions, recruitment & fusions!
  for (let iter = 0; iter < 6; iter += 1) {
    for (let i = 0; i < state.slimes.length; i += 1) {
      const a = state.slimes[i];
      for (let j = i + 1; j < state.slimes.length; j += 1) {
        const b = state.slimes[j];
        resolvePairCollision(state, a, b);
      }
      resolveObstacleCollisions(state, a);
    }
  }
}

function applyElementalGroundEffect(state: GameState, s: SlimeState, delta: number): void {
  const slimeRadius = getSlimeRadius(s);
  const riverDistance = Math.abs(s.x - getRiverCenterX(s.y));
  const waterDepth = clamp((RIVER_HALF_WIDTH + slimeRadius - riverDistance) / (slimeRadius * 2), 0, 1);
  const inWater = waterDepth > 0;
  const frozenUnderfoot = state.patches.some((p) => p.type === "frost" && dist(p.x, p.y, s.x, s.y) < p.radius);
  const fluidity = getSlimeFluidity(s);

  // Fire & Magma: scorch ground, melt frost, steam in water!
  if (s.element === "fire" || s.element === "magma") {
    if (inWater && !frozenUnderfoot) {
      if (s.patchCooldown <= 0) {
        const heatIntensity = clamp(
          (s.element === "magma" ? 1.1 : 0.9) + (0.5 - s.viscosity) * 0.45 - s.solidification * 0.2,
          0.55,
          1.35,
        );
        addPatch(state, "steam", s.x, s.y, 1.1 + fluidity * 0.55, 3.4 + fluidity * 1.6);
        spawnBurst(state, s.x, s.y, "steam", 0xe8f6ff, clamp(heatIntensity, 0.3, 1.2));
        s.patchCooldown = 0.55 + s.viscosity * 0.12;
        s.reaction = "steaming";
        s.reactionTime = 1.0;
        logLaw(state, "fire-water-steam", "¡El slime de Fuego evapora el agua creando columnas de vapor!", {
          category: "ecology",
          location: s,
          specimenId: s.id,
          speciesId: s.speciesId,
        });
      }
      s.energy = Math.max(0.1, s.energy - 0.03 * delta);
    } else if (s.patchCooldown <= 0) {
      addPatch(state, "scorch", s.x, s.y, s.element === "magma" ? 1.35 : 1.05, 11);
      s.patchCooldown = 0.8;
    }

    // Melt nearby frost patches into steam!
    for (const p of state.patches) {
      if (p.type === "frost" && dist(p.x, p.y, s.x, s.y) < p.radius + 1.1) {
        p.timeRemaining -= delta * 3.5;
        if (Math.random() < delta * 1.2) {
          addPatch(state, "steam", p.x, p.y, 1.2, 3.5);
          logLaw(state, "fire-melts-frost", "¡El calor del slime de Fuego derrite el hielo cercano!", {
            category: "ecology",
            location: s,
            specimenId: s.id,
            speciesId: s.speciesId,
          });
        }
      }
    }
  }

  // Ice: leaves frost patches & freezes river crossings!
  if (s.element === "ice" && s.patchCooldown <= 0) {
    const freezingPower = clamp(
      0.85 + s.solidification * 0.45 - s.liquefaction * 0.3 + (s.consistency === "shield" ? 0.2 : 0),
      0.55,
      1.35,
    );
    addPatch(state, "frost", s.x, s.y, inWater ? 1.25 + freezingPower * 0.5 : 1.25, 10 + freezingPower * 4);
    s.patchCooldown = inWater ? 0.5 + s.viscosity * 0.12 : 0.9;
    if (inWater) {
      logLaw(state, "ice-freezes-river", "¡El slime de Hielo congela el río formando hielo caminable!", {
        category: "ecology",
        location: s,
        specimenId: s.id,
        speciesId: s.speciesId,
      });
    }
  }

  // Acid: leaves bubbling lime pools
  if (s.element === "acid" && s.patchCooldown <= 0) {
    addPatch(state, "acid-pool", s.x, s.y, 1.1, 10);
    s.patchCooldown = 0.95;
  }

  // Elemental terraforming of physical barriers!
  for (const b of state.barriers) {
    if (b.cleared) continue;
    const d = dist(s.x, s.y, b.x, b.y);
    if (d > b.radius + getSlimeRadius(s) + 1.6) continue;

    if (b.kind === "ice-wall" && (s.element === "fire" || s.element === "magma")) {
      b.integrity = Math.max(0, b.integrity - delta * 0.28);
      if (Math.random() < delta * 2.5) {
        addPatch(state, "steam", b.x + (Math.random() - 0.5) * 1.6, b.y + (Math.random() - 0.5) * 1.6, 1.4, 3.2);
      }
      if (b.integrity <= 0.01) {
        b.cleared = true;
        spawnBurst(state, b.x, b.y, "steam", 0xffffff);
        logLaw(state, "melt-ice-wall", "¡Paso despejado! Tu slime de Fuego derritió el Muro de Hielo.", {
          category: "logistics",
          location: b,
          specimenId: s.id,
          speciesId: s.speciesId,
        });
      }
    } else if (b.kind === "rock-wall") {
      const elementalDissolution = s.element === "acid" || s.element === "magma";
      const erosionRate = elementalDissolution ? 0.35 : s.consistency === "shield" ? 0.2 : 0.14;
      b.integrity = Math.max(0, b.integrity - delta * erosionRate);
      if (Math.random() < delta * (elementalDissolution ? 2.2 : 1)) {
        const color = elementalDissolution ? 0xc8f542 : 0xb1a995;
        spawnBurst(state, b.x + (Math.random() - 0.5) * 1.6, b.y + (Math.random() - 0.5) * 1.6, "spark", color);
      }
      if (b.integrity <= 0.01) {
        b.cleared = true;
        state.minerals += 20;
        logLaw(state, "dissolve-rock-wall", "¡Derrumbe despejado! Obtienes +20 minerales y abres paso al Pantano.", {
          category: "logistics",
          location: b,
          specimenId: s.id,
          speciesId: s.speciesId,
        });
      }
    }
  }

  // Glow/Flash: leaves luminous spores
  if ((s.element === "glow" || s.element === "flash") && s.patchCooldown <= 0) {
    addPatch(state, "glow-spore", s.x, s.y, 0.95, 8);
    s.patchCooldown = 0.85;
  }

  // River current carries slimes according to their water response unless frozen underfoot!
  if (inWater && !frozenUnderfoot) {
    const flowResponse = getSlimeCurrentResponse(s);
    const riverSlope = (getRiverCenterX(s.y + 1) - getRiverCenterX(s.y - 1)) * 0.5;
    const riverLength = Math.hypot(riverSlope, 1);
    const waterDrag = Math.exp(-delta * waterDepth * (0.9 + s.viscosity * 1.1));
    s.velocityX *= waterDrag;
    s.velocityY *= waterDrag;
    const currentStrength = (0.28 + flowResponse * 1.05) * waterDepth;
    s.velocityX += (riverSlope / riverLength) * currentStrength * delta;
    s.velocityY += (1 / riverLength) * currentStrength * delta;

    if (s.consistency === "shield") {
      s.solidification = Math.min(1, s.solidification + delta * 0.45);
    }

    if (s.patchCooldown <= 0) {
      const splashIntensity = clamp(0.15 + flowResponse * 0.55 + waterDepth * 0.25, 0.15, 1.1);
      spawnBurst(state, s.x, s.y, "splash", 0x7deaff, splashIntensity);
      s.patchCooldown = 0.45 + s.viscosity * 0.2 + (1 - waterDepth) * 0.18;
    }
  }
}

function getReturnRouteWaypoint(
  state: GameState,
  slime: SlimeState,
  target: WorldPoint,
): WorldPoint | null {
  const corridors = [
    { barrierId: "rock-wall-1", cliffIds: ["c-sw-1", "c-sw-2"] },
    { barrierId: "ice-wall-1", cliffIds: ["c-ne-1", "c-ne-2"] },
  ] as const;

  for (const corridor of corridors) {
    const barrier = state.barriers.find((candidate) => candidate.id === corridor.barrierId);
    if (!barrier) continue;
    const cliffs = state.cliffs.filter((cliff) => corridor.cliffIds.some((id) => id === cliff.id));
    const slimeRadius = getSlimeRadius(slime);
    const crossesCliff = cliffs.some((cliff) =>
      segmentDistance(slime, target, { x: cliff.ax, y: cliff.ay }, { x: cliff.bx, y: cliff.by }) <=
      cliff.thickness + slimeRadius,
    );
    const crossesClosedBarrier = !barrier.cleared && segmentDistance(
      slime,
      target,
      barrier,
      barrier,
    ) <= barrier.radius + slimeRadius;
    if ((!crossesCliff || cliffs.length === 0) && !crossesClosedBarrier) continue;
    if (!barrier.cleared) return { x: barrier.x, y: barrier.y };

    const gapEndpointYs = cliffs.flatMap((cliff) => [
      { y: cliff.ay, distance: dist(barrier.x, barrier.y, cliff.ax, cliff.ay) },
      { y: cliff.by, distance: dist(barrier.x, barrier.y, cliff.bx, cliff.by) },
    ]).sort((a, b) => a.distance - b.distance).slice(0, 2).map((endpoint) => endpoint.y);
    const entryDirection = slime.y >= target.y ? "higher-y" : "lower-y";
    const exitDirection = entryDirection === "higher-y" ? "lower-y" : "higher-y";
    const entryY = entryDirection === "lower-y"
      ? Math.min(...gapEndpointYs) - 4
      : Math.max(...gapEndpointYs) + 4;
    const exitY = exitDirection === "lower-y"
      ? Math.min(...gapEndpointYs) - 4
      : Math.max(...gapEndpointYs) + 4;
    const entry = { x: barrier.x, y: entryY };
    const exit = { x: barrier.x, y: exitY };
    const passedEntry = entryDirection === "lower-y"
      ? slime.y > entry.y - 0.6
      : slime.y < entry.y + 0.6;
    if (!passedEntry) return entry;
    if (dist(slime.x, slime.y, exit.x, exit.y) > 4) return exit;
  }

  return null;
}

function segmentDistance(start: WorldPoint, end: WorldPoint, otherStart: WorldPoint, otherEnd: WorldPoint): number {
  const cross = (a: WorldPoint, b: WorldPoint, c: WorldPoint): number =>
    (b.x - a.x) * (c.y - a.y) - (b.y - a.y) * (c.x - a.x);
  const onSegment = (a: WorldPoint, b: WorldPoint, point: WorldPoint): boolean =>
    point.x >= Math.min(a.x, b.x) - 1e-8 && point.x <= Math.max(a.x, b.x) + 1e-8 &&
    point.y >= Math.min(a.y, b.y) - 1e-8 && point.y <= Math.max(a.y, b.y) + 1e-8;
  const orientations = [
    cross(start, end, otherStart),
    cross(start, end, otherEnd),
    cross(otherStart, otherEnd, start),
    cross(otherStart, otherEnd, end),
  ];
  const signs = orientations.map((value) => Math.abs(value) < 1e-8 ? 0 : Math.sign(value));
  if (
    (signs[0] !== signs[1] && signs[2] !== signs[3]) ||
    (signs[0] === 0 && onSegment(start, end, otherStart)) ||
    (signs[1] === 0 && onSegment(start, end, otherEnd)) ||
    (signs[2] === 0 && onSegment(otherStart, otherEnd, start)) ||
    (signs[3] === 0 && onSegment(otherStart, otherEnd, end))
  ) return 0;

  const pointToSegment = (point: WorldPoint, a: WorldPoint, b: WorldPoint): number => {
    const dx = b.x - a.x;
    const dy = b.y - a.y;
    const lengthSq = dx * dx + dy * dy;
    const projection = lengthSq === 0
      ? 0
      : clamp(((point.x - a.x) * dx + (point.y - a.y) * dy) / lengthSq, 0, 1);
    return dist(point.x, point.y, a.x + dx * projection, a.y + dy * projection);
  };
  return Math.min(
    pointToSegment(start, otherStart, otherEnd),
    pointToSegment(end, otherStart, otherEnd),
    pointToSegment(otherStart, start, end),
    pointToSegment(otherEnd, start, end),
  );
}

function updateSlimeAI(state: GameState, s: SlimeState, delta: number): void {
  if (s.order === "return-home") {
    const destination = state.domes.find((dome) => dome.id === s.orderTargetId && dome.built);
    if (!destination) {
      s.order = "idle";
      s.orderTargetId = null;
      return;
    }
    const angle = Math.atan2(s.y - destination.y, s.x - destination.x);
    const homeTarget = {
      x: destination.x + Math.cos(angle) * (destination.radius + 1.4),
      y: destination.y + Math.sin(angle) * (destination.radius + 1.4),
    };
    const waypoint = getReturnRouteWaypoint(state, s, homeTarget);
    s.targetX = waypoint?.x ?? homeTarget.x;
    s.targetY = waypoint?.y ?? homeTarget.y;
    return;
  }

  if (s.faction === "wild" && s.baitCalmRemaining > 0) {
    const bait = state.droppedFood.find((food) => food.targetSlimeId === s.id && food.amount > 0);
    s.order = bait ? "wander" : "idle";
    s.orderTargetId = null;
    s.targetX = bait?.x ?? s.x;
    s.targetY = bait?.y ?? s.y;
    return;
  }

  if (s.faction === "wild" && s.socialCooldown <= 0) {
    const challenger = state.slimes
      .filter((slime) =>
        slime.faction === "colony" &&
        !isWildCalmedBy(state, s, slime) &&
        !getReturnRouteWaypoint(state, slime, s) &&
        dist(slime.x, slime.y, s.x, s.y) < getWildAttackRange(s, slime),
      )
      .sort((a, b) => dist(a.x, a.y, s.x, s.y) - dist(b.x, b.y, s.x, s.y))[0];
    if (challenger) defendWildSlime(state, challenger, s, delta);
  }

  if (s.order === "move") {
    const destination = { x: s.moveTargetX, y: s.moveTargetY };
    const waypoint = getReturnRouteWaypoint(state, s, destination);
    if (waypoint) {
      s.targetX = waypoint.x;
      s.targetY = waypoint.y;
      return;
    }
    s.targetX = destination.x;
    s.targetY = destination.y;
  }

  // Handle active food harvesting
  if (s.order === "harvest-food" && s.orderTargetId) {
    const node = state.foodNodes.find((f) => f.id === s.orderTargetId);
    if (!node || node.amount <= 1) {
      s.order = "idle";
      s.orderTargetId = null;
    } else if (dist(s.x, s.y, node.x, node.y) < 1.9) {
      const rate = 14 * (0.35 + 0.65 * s.energy);
      const taken = Math.min(node.amount, rate * delta);
      node.amount -= taken;
      state.nutrients += taken * 0.55;
      s.growth = Math.min(1, s.growth + delta * 0.02);
      s.reaction = "eating";
      s.reactionTime = 0.5;
      s.velocityX *= Math.exp(-5 * delta);
      s.velocityY *= Math.exp(-5 * delta);
      return;
    } else {
      s.targetX = node.x;
      s.targetY = node.y;
    }
  }

  // Handle active mineral mining
  if (s.order === "mine-vein" && s.orderTargetId) {
    const vein = state.mineralVeins.find((v) => v.id === s.orderTargetId);
    const cargoCanFundOutpost = (): boolean => state.domes.some((dome) =>
      !dome.built &&
      state.minerals < dome.costMinerals &&
      state.minerals + s.cargoMinerals >= dome.costMinerals,
    );
    if (!vein || vein.depleted) {
      if (s.cargoMinerals > 0) sendSlimeHome(state, s);
      else {
        s.order = "idle";
        s.orderTargetId = null;
      }
    } else if (s.cargoMinerals >= SLIME_CARGO_MINERALS || cargoCanFundOutpost()) {
      sendSlimeHome(state, s);
      notify(state, `${s.label} lleva suficientes minerales para el siguiente puesto. Regresa al refugio para entregarlos.`);
    } else if (dist(s.x, s.y, vein.x, vein.y) < 2.2) {
      // Acid & Magma dissolve rock MUCH faster!
      const speedMult = s.element === "acid" ? 3.0 : s.element === "magma" ? 2.4 : s.element === "fire" ? 1.5 : 1.0;
      const mined = Math.min(
        vein.amount,
        SLIME_CARGO_MINERALS - s.cargoMinerals,
        8 * speedMult * (0.35 + 0.65 * s.energy) * delta,
      );
      vein.amount -= mined;
      s.cargoMinerals += mined;
      s.reaction = "eating";
      s.reactionTime = 0.5;
      s.agitation = Math.min(1, s.agitation + delta * 0.2);
      if (Math.random() < delta * 2) {
        spawnBurst(state, vein.x, vein.y, "spark", 0xf2e066);
      }
      if (vein.amount <= 0.1) {
        vein.depleted = true;
        vein.amount = 0;
        if (s.cargoMinerals > 0) {
          sendSlimeHome(state, s);
          notify(state, `${vein.name} agotada. ${s.label} vuelve con ${Math.floor(s.cargoMinerals)} minerales.`);
        }
      } else if (s.cargoMinerals >= SLIME_CARGO_MINERALS || cargoCanFundOutpost()) {
        sendSlimeHome(state, s);
        notify(state, `${s.label} reunió suficientes minerales para el siguiente puesto. Regresa al refugio para asegurarlos.`);
      }
      s.velocityX *= Math.exp(-5 * delta);
      s.velocityY *= Math.exp(-5 * delta);
      return;
    } else {
      s.targetX = vein.x;
      s.targetY = vein.y;
    }
  }

  // Handle seeking a wild slime: wild slimes RESIST, FLEE or CHARGE unless calmed with food or neutralized!
  if (s.order === "seek-slime" && s.orderTargetId) {
    const target = state.slimes.find((o) => o.id === s.orderTargetId);
    if (!target || target.faction === "colony") {
      s.order = "idle";
      s.orderTargetId = null;
    } else {
      if ((s.reaction !== "hurt" && s.reaction !== "chilled") || s.reactionTime <= 0) {
        const d = dist(s.x, s.y, target.x, target.y);
        const fedNearby = state.droppedFood.some((f) =>
          f.amount > 0 && (!f.targetSlimeId || f.targetSlimeId === target.id) &&
          dist(f.x, f.y, target.x, target.y) < RECRUITMENT_BAIT_APPROACH_RANGE,
        );
        const calmedByBait = target.baitCalmRemaining > 0;
        const calmedByElement = (target.element === "fire" && s.element === "ice")
          || (target.element === "acid" && s.consistency === "shield");

        const hasRangedAttack = target.element !== "neutral";
        const attackRange = getWildAttackRange(target, s);
        const waypoint = getReturnRouteWaypoint(state, s, target);
        const hostile = !fedNearby && !calmedByBait && !calmedByElement;
        if (hostile && d < attackRange && !waypoint) {
          const dx = s.x - target.x;
          const dy = s.y - target.y;
          const invDistance = 1 / Math.max(d, 0.001);
          const standOff = hasRangedAttack
            ? attackRange * 0.68
            : getSlimeRadius(s) + getSlimeRadius(target) - 0.04;
          s.targetX = target.x + dx * invDistance * standOff;
          s.targetY = target.y + dy * invDistance * standOff;
          if (d <= standOff + 0.25) {
            s.targetX = s.x;
            s.targetY = s.y;
          }
        } else if (waypoint) {
          s.targetX = waypoint.x;
          s.targetY = waypoint.y;
        } else {
          s.targetX = target.x;
          s.targetY = target.y;
        }
        if (d < attackRange && !waypoint && !fedNearby && !calmedByBait && !calmedByElement) {
          if (target.socialCooldown <= 0) {
            defendWildSlime(state, s, target, delta);
          }
          target.tameProgress = Math.max(0, target.tameProgress - delta * 0.015);
        } else if (!waypoint && d < (fedNearby || calmedByBait ? RECRUITMENT_BOND_RANGE : 3.4) && (fedNearby || calmedByBait || calmedByElement)) {
          // A wild slime bonds only with a colony member actively assigned to recruit it.
          const previousTameProgress = target.tameProgress;
          target.tameProgress = Math.min(1, target.tameProgress + delta * (fedNearby ? 0.42 : 0.48));
          target.reaction = "playful";
          target.reactionTime = 0.6;
          if (previousTameProgress <= 0 && target.tameProgress > 0) {
            notify(state, `¡${target.label} empieza a confiar! Si se aleja antes de unirse, acércate y deja otra ración.`);
          } else if (Math.floor(previousTameProgress * 4) < Math.floor(target.tameProgress * 4)) {
            notify(state, `Confianza de ${target.label}: ${Math.round(target.tameProgress * 100)}%.`);
          }
          if (target.tameProgress >= 1) {
            tameSlime(state, target);
            s.order = "idle";
            s.orderTargetId = null;
          }
        }
      }
    }
  }

  if (s.faction === "wild" && (s.order === "idle" || s.order === "wander")) {
    const bait = state.droppedFood
      .filter((food) =>
        food.amount > 0 && (!food.targetSlimeId || food.targetSlimeId === s.id) && dist(food.x, food.y, s.x, s.y) < 12,
      )
      .sort((a, b) => dist(a.x, a.y, s.x, s.y) - dist(b.x, b.y, s.x, s.y))[0];
    if (bait) {
      s.order = "wander";
      s.orderTargetId = null;
      s.targetX = bait.x;
      s.targetY = bait.y;
      s.decisionTimer = 0.35;
    }
  }

  // Check if reached move order destination
  if (s.order === "move" && dist(s.x, s.y, s.targetX, s.targetY) < 0.9) {
    s.homeX = s.targetX;
    s.homeY = s.targetY;
    s.order = "idle";
    s.decisionTimer = Math.max(s.decisionTimer, 30);
  }

  // Autonomous life when idle!
  s.decisionTimer -= delta;
  if (s.decisionTimer <= 0 && (s.order === "idle" || s.order === "wander")) {
    s.decisionCount += 1;
    // Check nearby dropped food
    const food = state.droppedFood
      .filter((f) =>
        f.amount > 0 && (!f.targetSlimeId || f.targetSlimeId === s.id) && dist(f.x, f.y, s.x, s.y) < 9.5,
      )
      .sort((a, b) => dist(a.x, a.y, s.x, s.y) - dist(b.x, b.y, s.x, s.y))[0];
    if (food) {
      s.order = "wander";
      s.targetX = food.x;
      s.targetY = food.y;
      s.decisionTimer = 0.6;
      return;
    }

    const angle = deterministic(s.id, s.decisionCount) * Math.PI * 2;
    const radius = s.faction === "wild" ? 7.2 : 4.2;
    s.order = "wander";
    s.targetX = clamp(s.homeX + Math.cos(angle) * radius, -WORLD_X_LIMIT, WORLD_X_LIMIT);
    s.targetY = clamp(s.homeY + Math.sin(angle) * radius, -WORLD_Y_LIMIT, WORLD_Y_LIMIT);
    s.decisionTimer = 1.6 + deterministic(s.id, s.decisionCount + 9) * 2.2;
  }
}

function moveSlime(state: GameState, s: SlimeState, delta: number): void {
  const dx = s.targetX - s.x;
  const dy = s.targetY - s.y;
  const d = Math.hypot(dx, dy);

  // Real ground friction: frost/ice is slippery (low friction), scorch/mud has higher drag!
  const onFrost = state.patches.some((p) => p.type === "frost" && dist(p.x, p.y, s.x, s.y) < p.radius);
  const inWater = isInRiver(s.x, s.y);
  const drag = (1.1 + s.viscosity * 5.2) * (1 + s.solidification * 0.8 - s.liquefaction * 0.45);
  const friction = onFrost ? drag * 0.32 : inWater ? drag * 0.68 : drag;

  if (d < 0.45) {
    const damping = Math.exp(-friction * (1 + s.solidification * 0.8 - s.liquefaction * 0.25) * delta);
    s.velocityX *= damping;
    s.velocityY *= damping;
  } else {
    const peristalsis = 0.8 + 0.36 * Math.max(0, Math.sin(s.pulsePhase));
    const speedBase = (s.order === "move" || s.order === "return-home" || s.order === "seek-slime" || s.order === "harvest-food" || s.order === "mine-vein")
      ? 3.4
      : 1.8;
    const energyFactor = s.order === "return-home"
      ? 0.82 + 0.18 * s.energy
      : 0.45 + 0.55 * s.energy;
    const speed = speedBase * (1.2 - s.viscosity * 0.48) * peristalsis
      * (1 - s.solidification * 0.28) * energyFactor * (0.82 + s.genome.mobility * 0.36);
    const tvx = (dx / d) * speed;
    const tvy = (dy / d) * speed;
    // Lower traction on frost -> realistic sliding inertia!
    const traction = (onFrost ? 0.72 : (1.55 + s.viscosity * 2.35) * (inWater ? 0.78 : 1))
      * (1 + s.solidification * 0.8 - s.liquefaction * 0.25)
      * (0.8 + clamp(s.genome.mobility, 0, 1) * 0.4);
    const blend = Math.min(1, delta * traction);
    s.velocityX += (tvx - s.velocityX) * blend;
    s.velocityY += (tvy - s.velocityY) * blend;
  }
  s.x = clamp(s.x + s.velocityX * delta, -WORLD_X_LIMIT, WORLD_X_LIMIT);
  s.y = clamp(s.y + s.velocityY * delta, -WORLD_Y_LIMIT, WORLD_Y_LIMIT);
}

function consumeDroppedFood(state: GameState, s: SlimeState, delta: number): void {
  for (const food of state.droppedFood) {
    if (food.amount <= 0 || (food.targetSlimeId && food.targetSlimeId !== s.id) || dist(food.x, food.y, s.x, s.y) > 1.35) continue;
    const eat = Math.min(food.amount, 12 * delta);
    food.amount -= eat;
    s.growth = Math.min(1, s.growth + delta * 0.03);
    if (!isReproductiveAnimation(s.reaction) && (s.reaction !== "tamed" || s.reactionTime <= 0)) {
      s.reaction = "eating";
      s.reactionTime = 0.6;
    }
  }
  state.droppedFood = state.droppedFood.filter((f) => f.amount > 0.5);
}

function resolveObstacleCollisions(state: GameState, s: SlimeState): void {
  const r = getSlimeRadius(s);

  for (const tree of MEADOW_TREES) {
    pushOutOfCircle(s, tree.x, tree.y, MEADOW_TREE_TRUNK_RADIUS + r, 0.12);
  }

  // Built Biocúpolas are solid glass habitats (push slimes cleanly outside the rim)
  for (const dome of state.domes) {
    if (!dome.built) continue;
    pushOutOfCircle(s, dome.x, dome.y, dome.radius * 0.96 + r, 0.25);
  }

  // Mineral veins are solid rock crystal clusters
  for (const vein of state.mineralVeins) {
    if (vein.depleted) continue;
    const veinScale = Math.max(0.2, vein.amount / vein.maxAmount);
    pushOutOfCircle(s, vein.x, vein.y, 0.92 * veinScale + r, 0.3);
  }

  // Food bushes have soft physical bodies
  for (const food of state.foodNodes) {
    const foodScale = Math.max(0.22, food.amount / food.maxAmount);
    pushOutOfCircle(s, food.x, food.y, 0.72 * foodScale + r, 0.15);
  }

  // Elemental barriers physically block passage until melted or dissolved!
  for (const b of state.barriers) {
    if (b.cleared) continue;
    pushOutOfCircle(s, b.x, b.y, b.radius * (0.45 + b.integrity * 0.55) + r, 0.25);
  }

  // Continuous impassable canyon cliff segments (no walking around barriers!)
  for (const c of state.cliffs) {
    const gateId = CLIFF_PASSAGE_BARRIERS[c.id];
    const gate = gateId
      ? state.barriers.find((barrier) => barrier.id === gateId && barrier.cleared)
      : undefined;
    if (gate && dist(s.x, s.y, gate.x, gate.y) < gate.radius + 4) continue;
    pushOutOfSegment(s, c.ax, c.ay, c.bx, c.by, c.thickness + r, 0.25);
  }

  s.x = clamp(s.x, -WORLD_X_LIMIT + r, WORLD_X_LIMIT - r);
  s.y = clamp(s.y, -WORLD_Y_LIMIT + r, WORLD_Y_LIMIT - r);
}

function pushOutOfSegment(
  s: SlimeState,
  ax: number,
  ay: number,
  bx: number,
  by: number,
  minDist: number,
  restitution: number,
): void {
  const abx = bx - ax;
  const aby = by - ay;
  const lenSq = abx * abx + aby * aby;
  if (lenSq < 0.0001) return;
  const t = clamp(((s.x - ax) * abx + (s.y - ay) * aby) / lenSq, 0, 1);
  const cx = ax + abx * t;
  const cy = ay + aby * t;
  pushOutOfCircle(s, cx, cy, minDist, restitution);
}

function pushOutOfCircle(
  s: SlimeState,
  cx: number,
  cy: number,
  minDist: number,
  restitution: number,
): void {
  const dx = s.x - cx;
  const dy = s.y - cy;
  const d = Math.hypot(dx, dy);
  if (d >= minDist) return;

  const nx = d > 0.0001 ? dx / d : 1;
  const ny = d > 0.0001 ? dy / d : 0;
  s.x = cx + nx * minDist;
  s.y = cy + ny * minDist;

  const vn = s.velocityX * nx + s.velocityY * ny;
  if (vn < 0) {
    const impactRestitution = Math.sqrt(getSlimeRestitution(s) * restitution);
    s.velocityX -= (1 + impactRestitution) * vn * nx;
    s.velocityY -= (1 + impactRestitution) * vn * ny;
    const tangentialVelocity = -s.velocityX * ny + s.velocityY * nx;
    const surfaceFriction = getSlimeContactFriction(s, s);
    s.velocityX += tangentialVelocity * ny * surfaceFriction;
    s.velocityY -= tangentialVelocity * nx * surfaceFriction;
    s.impact = Math.min(1, s.impact + Math.min(0.6, Math.abs(vn) * 0.22));
    s.impactX = nx;
    s.impactY = ny;
  }
}

function resolvePairCollision(
  state: GameState,
  a: SlimeState,
  b: SlimeState,
): void {
  const dx = b.x - a.x;
  const dy = b.y - a.y;
  const d = Math.hypot(dx, dy);
  const minDist = getSlimeRadius(a) + getSlimeRadius(b);
  if (d >= minDist) return;

  // REAL ELEMENTAL REACTION: Fire + Ice -> STEAM EXPLOSION & recoil!
  const pairFireIce = (a.element === "fire" && b.element === "ice") || (a.element === "ice" && b.element === "fire");
  if (pairFireIce && a.socialCooldown <= 0) {
    const mx = (a.x + b.x) / 2;
    const my = (a.y + b.y) / 2;
    addPatch(state, "steam", mx, my, 2.2, 5);
    spawnBurst(state, mx, my, "steam", 0xffffff);
    a.reaction = "steaming";
    b.reaction = "chilled";
    a.reactionTime = 1.4;
    b.reactionTime = 1.4;
    a.socialCooldown = 3.0;
    b.socialCooldown = 3.0;
    logLaw(state, "fire-ice-steam", "¡Choque térmico! Fuego + Hielo producen una nube de vapor.", {
      category: "ecology",
      location: { x: mx, y: my },
    });
  }

  // Solid positional separation & real momentum conservation (mass scales with size!)
  const nx = d > 0.001 ? dx / d : 1;
  const ny = d > 0.001 ? dy / d : 0;
  const invA = 1 / (getSlimeMass(a) * (1 + a.solidification * 0.45));
  const invB = 1 / (getSlimeMass(b) * (1 + b.solidification * 0.45));
  const pen = minDist - d;
  a.x -= nx * pen * (invA / (invA + invB));
  a.y -= ny * pen * (invA / (invA + invB));
  b.x += nx * pen * (invB / (invA + invB));
  b.y += ny * pen * (invB / (invA + invB));

  const rvx = b.velocityX - a.velocityX;
  const rvy = b.velocityY - a.velocityY;
  const vn = rvx * nx + rvy * ny;
  if (vn < 0) {
    const e = (getSlimeRestitution(a) + getSlimeRestitution(b)) / 2;
    const j = -(1 + e) * vn / (invA + invB);
    a.velocityX -= j * invA * nx;
    a.velocityY -= j * invA * ny;
    b.velocityX += j * invB * nx;
    b.velocityY += j * invB * ny;
    const tangentX = rvx - vn * nx;
    const tangentY = rvy - vn * ny;
    const tangentLength = Math.hypot(tangentX, tangentY);
    if (tangentLength > 0.0001) {
      const tx = tangentX / tangentLength;
      const ty = tangentY / tangentLength;
      const frictionLimit = getSlimeContactFriction(a, b) * j;
      const jt = clamp(-tangentLength / (invA + invB), -frictionLimit, frictionLimit);
      a.velocityX -= jt * invA * tx;
      a.velocityY -= jt * invA * ty;
      b.velocityX += jt * invB * tx;
      b.velocityY += jt * invB * ty;
    }
    const impactMag = Math.min(0.85, Math.abs(vn) * 0.35);
    a.impact = Math.min(1, Math.max(a.impact, impactMag));
    b.impact = Math.min(1, Math.max(b.impact, impactMag));
    a.impactX = -nx;
    a.impactY = -ny;
    b.impactX = nx;
    b.impactY = ny;
  }

  // Friendly playful bump
  if (a.socialCooldown <= 0 && b.socialCooldown <= 0 && a.faction === b.faction) {
    a.reaction = "playful";
    b.reaction = "playful";
    a.reactionTime = 1.0;
    b.reactionTime = 1.0;
    a.socialCooldown = 5.0;
    b.socialCooldown = 5.0;
  }
}

function tameSlime(state: GameState, wild: SlimeState): void {
  if (wild.faction === "colony") return;
  if (state.recruitmentTargetId === wild.id) state.recruitmentTargetId = null;
  wild.faction = "colony";
  wild.tameProgress = 1;
  wild.reaction = "tamed";
  wild.reactionTime = 2.0;
  state.droppedFood = state.droppedFood.filter((food) => food.targetSlimeId !== wild.id);
  const refuge = state.domes
    .filter((dome) => dome.built)
    .sort((a, b) => dist(wild.x, wild.y, a.x, a.y) - dist(wild.x, wild.y, b.x, b.y))[0];
  const regrouping = refuge !== undefined && dist(wild.x, wild.y, refuge.x, refuge.y) > DOME_SAFE_RADIUS;
  if (regrouping) {
    wild.homeX = refuge.x;
    wild.homeY = refuge.y;
    sendSlimeHome(state, wild);
  } else {
    wild.order = "idle";
    wild.orderTargetId = null;
    wild.homeX = refuge?.x ?? wild.x;
    wild.homeY = refuge?.y ?? wild.y;
  }
  state.tamedCount += 1;
  revealFog(state, wild.x, wild.y, wild.element === "glow" ? 12 : 8.5);
  spawnBurst(state, wild.x, wild.y, "tame", ELEMENT_COLORS[wild.element]);
  logLaw(
    state,
    `tame-${wild.element}`,
    regrouping
      ? `¡${wild.label} se une y se repliega hacia la biocúpula para integrarse!`
      : `¡Un slime salvaje de ${wild.label} se ha unido a tu colonia!`,
    {
      category: "recruitment",
      location: wild,
      specimenId: wild.id,
      speciesId: wild.speciesId,
      repeatInJournal: true,
    },
  );
}

function addPatch(state: GameState, type: PatchType, x: number, y: number, radius: number, duration: number): void {
  if (state.patches.length >= MAX_PATCHES) state.patches.shift();
  state.sequence += 1;
  state.patches.push({
    id: `p-${state.sequence}`,
    type,
    x,
    y,
    radius,
    intensity: 1,
    timeRemaining: duration,
    duration,
  });
}

function spawnBurst(
  state: GameState,
  x: number,
  y: number,
  kind: GameState["bursts"][number]["kind"],
  color: number,
  intensity = 1,
): void {
  state.sequence += 1;
  const duration = kind === "order"
    ? 0.7
    : kind === "divide" || kind === "fusion"
      ? SLIME_REPRODUCTIVE_ANIMATION_SECONDS
      : 1.15;
  state.bursts.push({
    id: `b-${state.sequence}`,
    x,
    y,
    kind,
    color,
    intensity,
    timeRemaining: duration,
    duration,
  });
}

function updateEnvironmentPatches(state: GameState, delta: number): void {
  for (const p of state.patches) {
    p.timeRemaining -= delta;
    p.intensity = clamp(p.timeRemaining / Math.max(0.5, p.duration * 0.45), 0, 1);
  }
  state.patches = state.patches.filter((p) => p.timeRemaining > 0);
}

function updateBursts(state: GameState, delta: number): void {
  for (const b of state.bursts) b.timeRemaining -= delta;
  state.bursts = state.bursts.filter((b) => b.timeRemaining > 0);
}

function isReproductiveAnimation(reaction: SlimeState["reaction"]): boolean {
  return reaction === "dividing" || reaction === "fusing" || reaction === "hatching";
}

function updateFoodNodes(state: GameState, delta: number): void {
  for (const node of state.foodNodes) {
    if (node.regrows && node.amount < node.maxAmount) {
      node.amount = Math.min(node.maxAmount, node.amount + 2.2 * delta);
    }
  }
}

function sampleTemp(state: GameState, x: number, y: number): number {
  let temp = 21;
  for (const b of BIOME_ZONES) {
    const d = dist(x, y, b.x, b.y);
    const w = Math.max(0, 1 - d / (b.radius * 1.4));
    temp += (b.baseTempC - 21) * w * 0.9;
  }
  for (const s of state.slimes) {
    const d = dist(x, y, s.x, s.y);
    if (d < 0.01 || d > 4) continue;
    const w = 1 - d / 4;
    if (s.element === "fire" || s.element === "magma") temp += 14 * w;
    else if (s.element === "ice") temp -= 14 * w;
  }
  return clamp(temp, -25, 75);
}

function revealFog(state: GameState, x: number, y: number, radius: number): void {
  const cellW = (WORLD_X_LIMIT * 2) / FOG_COLS;
  const cellH = (WORLD_Y_LIMIT * 2) / FOG_ROWS;
  const rCols = Math.ceil(radius / cellW);
  const rRows = Math.ceil(radius / cellH);
  const center = worldToFogIndex(x, y);
  let newlyRevealed = false;

  for (let dr = -rRows; dr <= rRows; dr += 1) {
    for (let dc = -rCols; dc <= rCols; dc += 1) {
      const c = center.col + dc;
      const r = center.row + dr;
      if (c < 0 || c >= FOG_COLS || r < 0 || r >= FOG_ROWS) continue;
      const wx = -WORLD_X_LIMIT + (c + 0.5) * cellW;
      const wy = -WORLD_Y_LIMIT + (r + 0.5) * cellH;
      if (dist(x, y, wx, wy) <= radius) {
        const idx = r * FOG_COLS + c;
        if (state.explored[idx] === 0) {
          state.explored[idx] = 1;
          state.exploredCount += 1;
          newlyRevealed = true;
        }

      }
    }
  }
  if (newlyRevealed) recordVisibleDiscoveries(state);
  recordNearbySiteDiscoveries(state);
}

function recordVisibleDiscoveries(state: GameState): void {
  const record = (
    key: string,
    text: string,
    category: JournalCategory,
    location: WorldPoint,
    specimenId?: string,
    speciesId?: string,
  ): void => {
    if (state.discoveredLocations.includes(key)) return;
    state.discoveredLocations.push(key);
    appendJournalEntry(state, text, { category, location, specimenId, speciesId });
    notify(state, text);
  };

  for (const vein of state.mineralVeins) {
    if (isExploredAt(state, vein)) {
      record(`vein-${vein.id}`, `Veta descubierta: ${vein.name}. El depósito es finito.`, "location", vein);
    }
  }
  for (const food of state.foodNodes) {
    if (!isExploredAt(state, food)) continue;
    const biome = nearestBiome(food);
    const foodName = food.kind === "nectar" ? "néctar" : "hongos proteicos";
    record(
      `food-${biome.id}-${food.kind}`,
      `${biome.name}: fuente de ${foodName} ${food.regrows ? "renovable" : "limitada"} detectada.`,
      "location",
      food,
    );
  }
  for (const dome of state.domes) {
    if (!dome.built && isSiteDiscovered(state, dome)) recordSiteDiscovery(state, dome);
  }
  for (const slime of state.slimes) {
    if (slime.faction !== "wild" || !isExploredAt(state, slime)) continue;
    const biome = nearestBiome(slime);
    record(
      `wild-${biome.id}-${slime.element}`,
      `Vida salvaje detectada en ${biome.name}: afinidad ${ELEMENT_LABELS[slime.element]}.`,
      "location",
      slime,
      slime.id,
      slime.speciesId,
    );
  }
  for (const slime of state.slimes) {
    if (!isExploredAt(state, slime)) continue;
    if (registerSpeciesSpecimen(state, slime)) {
      record(
        `species-${slime.speciesId}`,
        `Registro biológico: especie ${ELEMENT_LABELS[slime.element]} de tipo ${CONSISTENCY_LABELS[slime.consistency]}.`,
        "species",
        slime,
        slime.id,
        slime.speciesId,
      );
    }
  }
}

function isSiteDiscovered(state: GameState, dome: WorldPoint): boolean {
  return isExploredAt(state, dome) || state.slimes.some((slime) =>
    slime.faction === "colony" && dist(slime.x, slime.y, dome.x, dome.y) <= DOME_SAFE_RADIUS,
  );
}

function recordNearbySiteDiscoveries(state: GameState): void {
  for (const dome of state.domes) {
    if (dome.built || state.discoveredLocations.includes(`site-${dome.id}`)) continue;
    if (isSiteDiscovered(state, dome)) recordSiteDiscovery(state, dome);
  }
}

function recordSiteDiscovery(state: GameState, dome: GameState["domes"][number]): void {
  const key = `site-${dome.id}`;
  if (state.discoveredLocations.includes(key)) return;
  state.discoveredLocations.push(key);
  const biome = BIOME_ZONES.find((candidate) => candidate.id === dome.biomeId);
  const text = `Plaza descubierta: ${dome.name}. ${biome ? describeBiomeThreat(biome) : ""}`;
  appendJournalEntry(state, text, { category: "location", location: dome });
  notify(state, text);
}

function registerSpeciesSpecimen(state: GameState, slime: SlimeState): boolean {
  let record = state.speciesRegistry.find((species) => species.id === slime.speciesId);
  const isNewSpecies = !record;
  if (!record) {
    const newRecord: SlimeSpeciesRecord = {
      id: slime.speciesId,
      element: slime.element,
      consistency: slime.consistency,
      genome: { ...slime.genome },
      specimenIds: [],
      habitats: [],
      parentSpeciesIds: [...slime.parentSpeciesIds],
      generation: slime.generation,
      firstObservedAt: state.elapsedSeconds,
    };
    state.speciesRegistry.push(newRecord);
    record = newRecord;
  }
  record.generation = Math.max(record.generation, slime.generation);
  if (!record.specimenIds.includes(slime.id)) record.specimenIds.push(slime.id);
  const habitat = nearestBiome(slime).name;
  if (!record.habitats.includes(habitat)) record.habitats.push(habitat);
  return isNewSpecies;
}

function nearestBiome(point: WorldPoint): (typeof BIOME_ZONES)[number] {
  return BIOME_ZONES.reduce((closest, biome) =>
    dist(point.x, point.y, biome.x, biome.y) < dist(point.x, point.y, closest.x, closest.y)
      ? biome
      : closest,
  );
}

function describeBiomeThreat(biome: (typeof BIOME_ZONES)[number]): string {
  switch (biome.hazard) {
    case "heat": return `Calor extremo (${Math.round(biome.baseTempC)}°C).`;
    case "cold": return `Frío extremo (${Math.round(biome.baseTempC)}°C).`;
    case "acid": return "Charcas ácidas.";
    case "darkness": return "Visibilidad reducida.";
    case "none": return "Terreno templado.";
  }
}

function isExploredAt(state: GameState, point: WorldPoint): boolean {
  return state.explored[worldToFogIndex(point.x, point.y).index] === 1;
}

function findClosestSlime(state: GameState, pt: WorldPoint, faction: SlimeFaction, maxDistOverride?: number): SlimeState | null {
  let best: SlimeState | null = null;
  let bestD = Infinity;
  for (const s of state.slimes) {
    if (s.faction !== faction) continue;
    const d = dist(s.x, s.y, pt.x, pt.y);
    const hitRadius = maxDistOverride ?? (getSlimeRadius(s) + 0.35);
    if (d <= hitRadius && d < bestD) {
      bestD = d;
      best = s;
    }
  }
  return best;
}

export function getWildStandoffDistance(element: SlimeElement): number {
  if (element === "fire" || element === "magma") return 10.5;
  if (element === "acid" || element === "glow" || element === "flash") return 9;
  if (element === "ice") return 7.5;
  return RECRUITMENT_BOND_RANGE + 1.5;
}

function makeSlime(
  id: string,
  faction: SlimeFaction,
  element: SlimeElement,
  consistency: SlimeConsistency,
  x: number,
  y: number,
  phase: number,
  selected = false,
): SlimeState {
  const genome = createBaseGenome(element, consistency);
  return {
    id,
    label: ELEMENT_LABELS[element],
    faction,
    element,
    consistency,
    genome,
    speciesId: getSpeciesId(element, consistency, genome),
    parentSpeciesIds: [],
    x,
    y,
    velocityX: 0,
    velocityY: 0,
    targetX: x,
    targetY: y,
    homeX: x,
    homeY: y,
    moveTargetX: x,
    moveTargetY: y,
    order: "idle",
    orderTargetId: null,
    reaction: "calm",
    reactionTime: 0,
    energy: faction === "colony" ? 0.85 : 0.72,
    cargoMinerals: 0,
    growth: faction === "colony" ? 0.45 : 0.35,
    birthOffsetX: 0,
    birthOffsetY: 0,
    tameProgress: faction === "colony" ? 1 : 0,
    viscosity: BASE_VISCOSITY[consistency],
    localTempC: 21,
    solidification: 0,
    liquefaction: 0,
    agitation: 0,
    impact: 0,
    impactX: 0,
    impactY: 1,
    pulsePhase: phase,
    decisionTimer: 0.4 + (phase % 1.2),
    decisionCount: 0,
    socialCooldown: 0,
    baitCalmRemaining: 0,
    patchCooldown: 0,
    selected,
    generation: 1,
  };
}

function appendJournalEntry(
  state: GameState,
  text: string,
  metadata: Omit<Partial<JournalEntry>, "id" | "text" | "seconds"> = {},
): void {
  state.sequence += 1;
  const entry: JournalEntry = {
    id: `j-${state.sequence}`,
    text,
    seconds: state.elapsedSeconds,
    category: metadata.category ?? "ecology",
  };
  if (metadata.location) entry.location = { ...metadata.location };
  if (metadata.specimenId) entry.specimenId = metadata.specimenId;
  if (metadata.speciesId) entry.speciesId = metadata.speciesId;
  state.journal.push(entry);
}

function logLaw(
  state: GameState,
  key: string,
  text: string,
  metadata: Omit<Partial<JournalEntry>, "id" | "text" | "seconds"> & { repeatInJournal?: boolean } = {},
): void {
  const known = state.discoveredLaws.includes(key);
  if (!known) state.discoveredLaws.push(key);
  if (!known || metadata.repeatInJournal) {
    const { repeatInJournal: _repeatInJournal, ...journalMetadata } = metadata;
    appendJournalEntry(state, text, journalMetadata);
  }
  notify(state, text);
}

function notify(state: GameState, text: string): void {
  state.message = text;
  state.messageTimeRemaining = 3.8;
}

function clampPoint(p: WorldPoint): WorldPoint {
  return {
    x: clamp(p.x, -WORLD_X_LIMIT, WORLD_X_LIMIT),
    y: clamp(p.y, -WORLD_Y_LIMIT, WORLD_Y_LIMIT),
  };
}

function deterministic(id: string, n: number): number {
  let s = n * 127.1;
  for (const ch of id) s += ch.charCodeAt(0) * 311.7;
  const v = Math.sin(s) * 43758.5453;
  return v - Math.floor(v);
}

function dist(ax: number, ay: number, bx: number, by: number): number {
  return Math.hypot(ax - bx, ay - by);
}

function clamp(v: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, v));
}
