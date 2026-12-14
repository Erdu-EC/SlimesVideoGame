import { describe, expect, it } from "vitest";
import {
  createInitialState,
  getSlimeMass,
  getSlimeRadius,
  updateSimulation,
  type GameInput,
} from "./simulation";
import {
  BIOME_ZONES,
  DOME_SAFE_RADIUS,
  getRiverCenterX,
  isInRiver,
  MEADOW_TREE_CROWN_RADIUS,
  MEADOW_TREES,
  MEADOW_TREE_TRUNK_RADIUS,
  RIVER_HALF_WIDTH,
  RECRUITMENT_BAIT_AMOUNT,
  RECRUITMENT_BAIT_CALM_SECONDS,
  RECRUITMENT_BOND_RANGE,
  SLIME_CARGO_MINERALS,
  SLIME_CRITICAL_ENERGY,
  worldToFogIndex,
} from "./gameConfig";
import { BIOME_NATIVE_ELEMENTS, getBiomeSettlementStatuses, SETTLEMENT_BIOME_IDS } from "./restoration";
import { createBaseGenome } from "./genetics";

const idle: GameInput = {
  modeSelected: null,
  selectionMode: null,
  selectIds: null,
  selectAt: null,
  rightClickAt: null,
  leftActionAt: null,
  breedSelected: false,
  triggerFuse: false,
  retreatAll: false,
};

const DT = 1 / 60;

describe("Biosfera Viscosa open-world simulation", () => {
  it("starts small with 3 colony slimes and wild slimes across the map", () => {
    const state = createInitialState();
    const colony = state.slimes.filter((s) => s.faction === "colony");
    const wild = state.slimes.filter((s) => s.faction === "wild");
    expect(colony).toHaveLength(3);
    expect(wild.length).toBeGreaterThanOrEqual(10);
    expect(state.exploredCount).toBeGreaterThan(0);
    expect(colony.filter((slime) => slime.selected).map((slime) => slime.id)).toEqual(["col-3"]);
    const starterRefuge = state.domes.find((dome) => dome.built)!;
    expect(colony.every((slime) =>
      Math.hypot(slime.x - starterRefuge.x, slime.y - starterRefuge.y) < DOME_SAFE_RADIUS - 1,
    )).toBe(true);
    const starterDistances = colony.flatMap((slime, index) =>
      colony.slice(index + 1).map((other) => Math.hypot(slime.x - other.x, slime.y - other.y)),
    );
    expect(Math.min(...starterDistances)).toBeGreaterThan(7.5);
    const starterFire = state.slimes.find((slime) => slime.id === "wild-near-1")!;
    expect(Math.hypot(starterFire.x - starterRefuge.x, starterFire.y - starterRefuge.y)).toBeGreaterThan(DOME_SAFE_RADIUS + 1.5);
    expect(state.explored[worldToFogIndex(starterFire.x, starterFire.y).index]).toBe(1);
    const starterScout = state.slimes.find((slime) => slime.id === "col-3")!;
    for (let step = 0; step <= 8; step += 1) {
      const progress = step / 8;
      const x = starterScout.x + (starterFire.x - starterScout.x) * progress;
      const y = starterScout.y + (starterFire.y - starterScout.y) * progress;
      expect(isInRiver(x, y)).toBe(false);
      expect(Math.hypot(x - starterRefuge.x, y - starterRefuge.y)).toBeGreaterThan(starterRefuge.radius + getSlimeRadius(starterScout));
    }
    expect(state.journal.some((entry) => entry.text.includes("Veta de Cuarzo"))).toBe(true);
    expect(state.speciesRegistry.length).toBeGreaterThan(0);
    const registeredIds = state.speciesRegistry.flatMap((record) => record.specimenIds);
    expect(registeredIds).not.toContain("wild-fire-1");
    for (const id of registeredIds) {
      const specimen = state.slimes.find((slime) => slime.id === id)!;
      expect(state.explored[worldToFogIndex(specimen.x, specimen.y).index]).toBe(1);
    }
  });

  it("keeps the starter colony visibly wandering inside the meadow clearing", () => {
    const state = createInitialState();
    const starterCrew = state.slimes.filter((slime) => slime.faction === "colony");
    const starts = starterCrew.map((slime) => ({ x: slime.x, y: slime.y }));

    for (let step = 0; step < 480; step += 1) updateSimulation(state, idle, DT);

    const movedCount = starterCrew.filter((slime, index) =>
      Math.hypot(slime.x - starts[index].x, slime.y - starts[index].y) > 2,
    ).length;
    expect(movedCount).toBeGreaterThanOrEqual(2);
  });

  it("lets nearby wild slimes wander during the opening minutes", () => {
    const state = createInitialState();
    const wilds = state.slimes.filter((slime) => slime.id.startsWith("wild-near-"));
    const starts = wilds.map((slime) => ({ x: slime.x, y: slime.y }));
    const farthestDisplacements = wilds.map(() => 0);

    for (let step = 0; step < 900; step += 1) {
      updateSimulation(state, idle, DT);
      wilds.forEach((slime, index) => {
        farthestDisplacements[index] = Math.max(
          farthestDisplacements[index],
          Math.hypot(slime.x - starts[index].x, slime.y - starts[index].y),
        );
      });
    }

    expect(farthestDisplacements.every((distance) => distance > 4)).toBe(true);
  });

  it("preserves wild slime energy until a colony member starts an expedition", () => {
    const state = createInitialState();
    const wildGlow = state.slimes.find((slime) => slime.id === "wild-near-2")!;
    state.slimes = [wildGlow];
    wildGlow.element = "neutral";
    wildGlow.x = 0;
    wildGlow.y = 25;
    wildGlow.homeX = 0;
    wildGlow.homeY = 25;
    wildGlow.targetX = 0;
    wildGlow.targetY = 25;
    wildGlow.decisionTimer = 100;
    const initialEnergy = wildGlow.energy;

    for (let step = 0; step < 10; step += 1) updateSimulation(state, idle, 0.1);

    expect(wildGlow.energy).toBeGreaterThan(initialEnergy - 0.002);
  });

  it("returns an exhausted colony slime to its refuge when retreat is ordered", () => {
    const state = createInitialState();
    const scout = state.slimes.find((slime) => slime.id === "col-1")!;
    const refuge = state.domes.find((dome) => dome.built)!;
    scout.x = refuge.x - 18;
    scout.y = refuge.y + 1;
    scout.homeX = scout.x;
    scout.homeY = scout.y;
    scout.targetX = scout.x;
    scout.targetY = scout.y;
    scout.order = "idle";
    scout.energy = 0.4;

    updateSimulation(state, { ...idle, retreatAll: true }, DT);
    expect(scout.order).toBe("return-home");
    expect(scout.orderTargetId).toBe(refuge.id);

    for (let step = 0; step < 900; step += 1) updateSimulation(state, idle, DT);

    expect(Math.hypot(scout.x - refuge.x, scout.y - refuge.y)).toBeLessThan(DOME_SAFE_RADIUS);
    expect(scout.energy).toBeGreaterThan(0.2);
  });

  it("gets an exhausted acid expedition into refuge before its energy reserve is stranded", () => {
    const state = createInitialState();
    const scout = state.slimes.find((slime) => slime.id === "col-1")!;
    const swamp = BIOME_ZONES.find((biome) => biome.id === "swamp")!;
    const refuge = state.domes.find((dome) => dome.biomeId === "ember")!;
    state.barriers.find((barrier) => barrier.kind === "rock-wall")!.cleared = true;
    refuge.built = true;
    refuge.buildProgress = 1;
    state.slimes = [scout];
    scout.x = swamp.x;
    scout.y = swamp.y;
    scout.targetX = refuge.x;
    scout.targetY = refuge.y;
    scout.energy = 0.1;
    scout.order = "return-home";
    scout.orderTargetId = refuge.id;

    for (let step = 0; step < 4800; step += 1) updateSimulation(state, idle, DT);

    expect(Math.hypot(scout.x - refuge.x, scout.y - refuge.y)).toBeLessThan(DOME_SAFE_RADIUS);
    expect(scout.energy).toBeGreaterThan(0.08);
  });

  it("reroutes a returning slime when a new local refuge is completed", () => {
    const state = createInitialState();
    state.minerals = 25;
    const scout = state.slimes.find((slime) => slime.id === "col-1")!;
    const builders = state.slimes.filter((slime) => slime.id === "col-2" || slime.id === "col-3");
    const central = state.domes.find((dome) => dome.biomeId === "meadow")!;
    const newRefuge = state.domes.find((dome) => dome.biomeId === "swamp")!;
    state.explored[worldToFogIndex(newRefuge.x, newRefuge.y).index] = 1;
    scout.x = newRefuge.x + 20;
    scout.y = newRefuge.y;
    scout.energy = 0.1;
    scout.order = "return-home";
    scout.orderTargetId = central.id;
    builders.forEach((slime, index) => {
      slime.x = newRefuge.x + (index === 0 ? -2 : 2);
      slime.y = newRefuge.y;
      slime.order = "idle";
    });

    updateSimulation(state, {
      ...idle,
      modeSelected: "build-dome",
      leftActionAt: { x: newRefuge.x, y: newRefuge.y },
    }, DT);

    expect(newRefuge.built).toBe(true);
    expect(scout.orderTargetId).toBe(newRefuge.id);
  });

  it("lets a neutral crew slowly erode the rock pass to the acid marsh", () => {
    const state = createInitialState();
    const wall = state.barriers.find((barrier) => barrier.kind === "rock-wall")!;
    const crew = state.slimes.filter((slime) => slime.faction === "colony").slice(0, 2);
    state.slimes = crew;

    crew.forEach((slime, index) => {
      slime.x = wall.x + (index === 0 ? 6.2 : -6.2);
      slime.y = wall.y;
      slime.targetX = slime.x;
      slime.targetY = slime.y;
      slime.order = "idle";
      slime.decisionTimer = 100;
    });

    for (let step = 0; step < 600; step += 1) updateSimulation(state, idle, DT);

    expect(wall.cleared).toBe(true);
    expect(state.minerals).toBeGreaterThan(8);
  });

  it("lets one ordinary slime clear the rock pass within a short approach window", () => {
    const state = createInitialState();
    const wall = state.barriers.find((barrier) => barrier.kind === "rock-wall")!;
    const slime = state.slimes.find((candidate) => candidate.id === "col-3")!;
    state.slimes = [slime];
    slime.x = wall.x + wall.radius + 1;
    slime.y = wall.y;
    slime.targetX = slime.x;
    slime.targetY = slime.y;
    slime.homeX = slime.x;
    slime.homeY = slime.y;
    slime.order = "idle";
    slime.decisionTimer = 100;

    for (let step = 0; step < 600 && !wall.cleared; step += 1) updateSimulation(state, idle, DT);

    expect(wall.cleared).toBe(true);
  });

  it("keeps field discoveries linked to their map location and observed specimen", () => {
    const state = createInitialState();
    const quartz = state.mineralVeins.find((vein) => vein.name === "Veta de Cuarzo")!;
    const veinEntry = state.journal.find((entry) => entry.text.includes("Veta de Cuarzo"));
    const speciesEntry = state.journal.find((entry) => entry.category === "species");

    expect(veinEntry).toMatchObject({
      category: "location",
      location: { x: quartz.x, y: quartz.y },
    });
    expect(speciesEntry).toMatchObject({
      category: "species",
      specimenId: expect.any(String),
      speciesId: expect.any(String),
      location: { x: expect.any(Number), y: expect.any(Number) },
      text: expect.stringContaining("de tipo"),
    });
  });

  it("keeps every return-to-refuge delivery in the field journal", () => {
    const state = createInitialState();
    const slime = state.slimes.find((candidate) => candidate.faction === "colony")!;
    const refuge = state.domes.find((dome) => dome.built)!;

    for (let delivery = 0; delivery < 30; delivery += 1) {
      slime.x = refuge.x;
      slime.y = refuge.y;
      slime.velocityX = 0;
      slime.velocityY = 0;
      slime.cargoMinerals = 1;
      slime.order = "return-home";
      updateSimulation(state, idle, DT);
    }

    expect(state.journal.filter((entry) => entry.category === "logistics" && entry.specimenId === slime.id))
      .toHaveLength(30);
  });

  it("updates viscosity per slime using its inherited mobility trait", () => {
    const state = createInitialState();
    const [slow, agile] = state.slimes;
    state.slimes = [slow, agile];

    for (const slime of state.slimes) {
      slime.consistency = "gelatin";
      slime.element = "neutral";
      slime.x = 0;
      slime.y = 0;
      slime.targetX = 0;
      slime.targetY = 0;
      slime.order = "idle";
      slime.decisionTimer = 100;
      slime.solidification = 0;
      slime.liquefaction = 0;
    }
    slow.genome.mobility = 0.1;
    agile.genome.mobility = 0.9;

    updateSimulation(state, idle, DT);

    expect(agile.viscosity).toBeLessThan(slow.viscosity);
  });

  it("reveals fog of war when colony slimes explore via right-click order", () => {
    const state = createInitialState();
    const before = state.exploredCount;
    updateSimulation(state, { ...idle, rightClickAt: { x: 60, y: 0 } }, DT);
    for (let i = 0; i < 900; i += 1) {
      updateSimulation(state, idle, DT);
    }
    expect(state.exploredCount).toBeGreaterThan(before);
  });

  it("reaches the starter quartz vein and turns the first supply run into cargo", () => {
    const state = createInitialState();
    const scout = state.slimes.find((slime) => slime.selected)!;
    const vein = state.mineralVeins[0];

    updateSimulation(state, { ...idle, rightClickAt: { x: vein.x, y: vein.y } }, DT);
    for (let i = 0; i < 900 && scout.order === "mine-vein"; i += 1) {
      updateSimulation(state, idle, DT);
    }

    expect(scout.cargoMinerals).toBeGreaterThanOrEqual(17);
    expect(state.minerals).toBe(8);
    expect(scout.order).toBe("return-home");
  });

  it("moves to an unbuilt dome plaza when its center is clicked next to a wild slime", () => {
    const state = createInitialState();
    const wild = state.slimes.find((slime) => slime.id === "wild-fire-1")!;
    const scout = state.slimes.find((slime) => slime.selected)!;
    const dome = state.domes.find((candidate) => candidate.biomeId === "ember")!;
    const plazaFogIndex = worldToFogIndex(dome.x, dome.y).index;
    state.explored[worldToFogIndex(wild.x, wild.y).index] = 1;
    state.explored[plazaFogIndex] = 0;
    expect(state.explored[plazaFogIndex]).toBe(0);

    updateSimulation(state, { ...idle, rightClickAt: { x: dome.x, y: dome.y } }, DT);

    expect(scout.order).toBe("move");
    expect(scout.orderTargetId).toBeNull();
    expect(scout.targetX).toBeCloseTo(dome.x);
    expect(scout.targetY).toBeCloseTo(dome.y);
    expect(wild.faction).toBe("wild");
    expect(dome.built).toBe(false);
  });

  it("moves to a safe standoff when a wild is clicked before being calmed", () => {
    const state = createInitialState();
    const wild = state.slimes.find((slime) => slime.id === "wild-fire-1")!;
    const scout = state.slimes.find((slime) => slime.selected)!;
    state.explored[worldToFogIndex(wild.x, wild.y).index] = 1;

    updateSimulation(state, { ...idle, rightClickAt: { x: wild.x, y: wild.y } }, DT);

    expect(scout.order).toBe("move");
    expect(scout.orderTargetId).toBeNull();
    expect(Math.hypot(scout.moveTargetX - wild.x, scout.moveTargetY - wild.y)).toBeCloseTo(10.5);
  });

  it("reaches the fire standoff after a contextual approach order", () => {
    const state = createInitialState();
    const scout = state.slimes.find((slime) => slime.id === "col-3")!;
    const wild = state.slimes.find((slime) => slime.id === "wild-near-1")!;
    state.slimes = [scout, wild];
    wild.decisionTimer = 100;

    updateSimulation(state, { ...idle, rightClickAt: { x: wild.x, y: wild.y } }, DT);
    for (let step = 0; step < 300; step += 1) updateSimulation(state, idle, DT);

    expect(Math.hypot(scout.x - wild.x, scout.y - wild.y)).toBeLessThan(11);
    expect(state.projectiles).toHaveLength(0);
    expect(scout.energy).toBeGreaterThan(0.9);
  });

  it("allows a direct order on a visible wild before its fog cell is recorded", () => {
    const state = createInitialState();
    const wild = state.slimes.find((slime) => slime.id === "wild-ice-1")!;
    const scout = state.slimes.find((slime) => slime.selected)!;
    wild.x = scout.x + 2;
    wild.y = scout.y;
    state.explored[worldToFogIndex(wild.x, wild.y).index] = 0;

    updateSimulation(state, { ...idle, rightClickAt: { x: wild.x, y: wild.y } }, DT);

    expect(scout.order).toBe("idle");
    expect(scout.orderTargetId).toBeNull();
    expect(Math.hypot(scout.x - wild.x, scout.y - wild.y)).toBeCloseTo(2, 2);
  });

  it("keeps a ground approach order when a wild slime is outside its direct hitbox", () => {
    const state = createInitialState();
    const scout = state.slimes.find((slime) => slime.id === "col-3")!;
    const wild = state.slimes.find((slime) => slime.id === "wild-ice-1")!;
    state.slimes = [scout, wild];
    scout.x = 40;
    scout.y = 40;
    wild.x = scout.x + 3;
    wild.y = scout.y;
    const groundPoint = { x: scout.x - 6, y: scout.y };

    updateSimulation(state, { ...idle, rightClickAt: groundPoint }, DT);

    expect(scout.order).toBe("move");
    expect(scout.orderTargetId).toBeNull();
    expect(wild.faction).toBe("wild");
  });

  it("assigns the recently baited wild when it has moved away from its original hitbox", () => {
    const state = createInitialState();
    const scout = state.slimes.find((slime) => slime.id === "col-3")!;
    const wild = state.slimes.find((slime) => slime.id === "wild-near-1")!;
    const baitPoint = { x: wild.x, y: wild.y };
    scout.x = wild.x + 5;
    scout.y = wild.y;

    updateSimulation(state, {
      ...idle,
      modeSelected: "feed",
      leftActionAt: baitPoint,
    }, DT);
    wild.x += 5;
    wild.targetX = wild.x;

    updateSimulation(state, { ...idle, rightClickAt: baitPoint }, DT);

    expect(scout.order).toBe("seek-slime");
    expect(scout.orderTargetId).toBe(wild.id);
  });

  it("keeps a calm wild ahead of a nearby dome after its nectar is gone", () => {
    const state = createInitialState();
    const scout = state.slimes.find((slime) => slime.id === "col-3")!;
    const wild = state.slimes.find((slime) => slime.id === "wild-ice-1")!;
    const dome = state.domes.find((candidate) => candidate.biomeId === "frost")!;
    state.slimes = [scout, wild];
    wild.x = dome.x + 2;
    wild.y = dome.y;
    scout.x = wild.x + 5;
    scout.y = wild.y;

    updateSimulation(state, {
      ...idle,
      modeSelected: "feed",
      leftActionAt: { x: wild.x, y: wild.y },
    }, DT);
    wild.x += 5;
    wild.targetX = wild.x;
    state.droppedFood = [];
    updateSimulation(state, { ...idle, rightClickAt: { x: dome.x + 5, y: dome.y } }, DT);

    expect(scout.order).toBe("seek-slime");
    expect(scout.orderTargetId).toBe(wild.id);
  });

  it("assigns only the nearest healthy selected slime to a calm wild", () => {
    const state = createInitialState();
    const recruiter = state.slimes.find((slime) => slime.id === "col-3")!;
    const reserve = state.slimes.find((slime) => slime.id === "col-1")!;
    const wild = state.slimes.find((slime) => slime.id === "wild-near-1")!;
    state.slimes = [recruiter, reserve, wild];
    recruiter.selected = true;
    reserve.selected = true;
    recruiter.x = wild.x + 5;
    recruiter.y = wild.y;
    reserve.x = wild.x + 40;
    reserve.y = wild.y;
    wild.baitCalmRemaining = RECRUITMENT_BAIT_CALM_SECONDS;

    updateSimulation(state, { ...idle, rightClickAt: { x: wild.x, y: wild.y } }, DT);

    expect(recruiter.order).toBe("seek-slime");
    expect(recruiter.orderTargetId).toBe(wild.id);
    expect(reserve.order).toBe("idle");
  });

  it("moves to a built refuge when its center is clicked beside a wild slime", () => {
    const state = createInitialState();
    const dome = state.domes.find((candidate) => candidate.built)!;
    const wild = state.slimes.find((slime) => slime.id === "wild-near-1")!;
    const scout = state.slimes.find((slime) => slime.selected)!;
    wild.x = dome.x + 2;
    wild.y = dome.y;
    state.explored[worldToFogIndex(wild.x, wild.y).index] = 1;

    updateSimulation(state, { ...idle, rightClickAt: { x: dome.x, y: dome.y } }, DT);

    expect(scout.order).toBe("move");
    expect(scout.orderTargetId).toBeNull();
    expect(scout.targetX).toBeCloseTo(dome.x);
    expect(wild.faction).toBe("wild");
  });

  it("harvests a food node when a wild slime is closer to the same click", () => {
    const state = createInitialState();
    const scout = state.slimes.find((slime) => slime.id === "col-3")!;
    const wild = state.slimes.find((slime) => slime.id === "wild-near-1")!;
    const refuge = state.domes.find((dome) => dome.built)!;
    const food = state.foodNodes[0];
    state.slimes = [scout, wild];
    food.x = refuge.x + 2;
    food.y = refuge.y + 2;
    wild.x = food.x + 1;
    wild.y = food.y;
    state.explored[worldToFogIndex(food.x, food.y).index] = 1;

    updateSimulation(state, { ...idle, rightClickAt: { x: food.x, y: food.y } }, DT);

    expect(scout.order).toBe("harvest-food");
    expect(scout.orderTargetId).toBe(food.id);
    expect(wild.faction).toBe("wild");
  });

  it("moves a plaza-bound slime through the rock gate and discovers the outpost", () => {
    const state = createInitialState();
    const scout = state.slimes.find((slime) => slime.id === "col-3")!;
    const home = state.domes.find((dome) => dome.biomeId === "meadow")!;
    const swamp = state.domes.find((dome) => dome.biomeId === "swamp")!;
    const wall = state.barriers.find((barrier) => barrier.kind === "rock-wall")!;
    const plazaIndex = worldToFogIndex(swamp.x, swamp.y).index;
    state.explored[plazaIndex] = 0;
    state.slimes = [scout];
    scout.x = home.x - 6;
    scout.y = home.y + 2;
    scout.homeX = scout.x;
    scout.homeY = scout.y;
    scout.energy = 1;

    updateSimulation(state, { ...idle, rightClickAt: { x: swamp.x, y: swamp.y } }, DT);
    expect(scout.order).toBe("move");
    expect(scout.moveTargetX).toBeCloseTo(swamp.x);
    expect(scout.moveTargetY).toBeCloseTo(swamp.y);
    expect(scout.targetX).toBeCloseTo(wall.x);
    expect(scout.targetY).toBeCloseTo(wall.y);
    for (let step = 0; step < 3000; step += 1) updateSimulation(state, idle, DT);

    expect(Math.hypot(scout.x - swamp.x, scout.y - swamp.y)).toBeLessThan(DOME_SAFE_RADIUS);
    expect(state.explored[plazaIndex]).toBe(1);
    expect(scout.energy).toBeGreaterThan(0.3);
    expect(state.discoveredLocations).toContain("site-dome-swamp");
  });

  it("approaches a wild through the rock gate before using a brief ration to recruit it", () => {
    const state = createInitialState();
    const scout = state.slimes.find((slime) => slime.id === "col-3")!;
    const wild = state.slimes.find((slime) => slime.id === "wild-acid-1")!;
    const wall = state.barriers.find((barrier) => barrier.kind === "rock-wall")!;
    state.slimes = [scout, wild];
    scout.x = wall.x + 10;
    scout.y = wall.y - 5;
    wild.x = wall.x - 11;
    wild.y = wall.y + 5;
    wild.targetX = wild.x;
    wild.targetY = wild.y;
    wild.decisionTimer = 100;
    scout.order = "move";
    scout.moveTargetX = wild.x + 4;
    scout.moveTargetY = wild.y;
    scout.targetX = scout.moveTargetX;
    scout.targetY = scout.moveTargetY;

    updateSimulation(state, idle, DT);
    expect(scout.targetX).toBeCloseTo(wall.x);
    expect(scout.targetY).toBeCloseTo(wall.y);
    for (let step = 0; step < 1800 && Math.hypot(scout.x - wild.x, scout.y - wild.y) > 5; step += 1) {
      updateSimulation(state, idle, DT);
    }

    expect(wall.cleared).toBe(true);
    expect(Math.hypot(scout.x - wild.x, scout.y - wild.y)).toBeLessThan(5);
    updateSimulation(state, {
      ...idle,
      modeSelected: "feed",
      leftActionAt: { x: wild.x + 2, y: wild.y + 2 },
    }, DT);
    updateSimulation(state, { ...idle, rightClickAt: { x: wild.x, y: wild.y } }, DT);
    for (let step = 0; step < 240; step += 1) updateSimulation(state, idle, DT);

    expect(wild.faction).toBe("colony");
    expect(state.projectiles).toHaveLength(0);
    expect(state.recruitmentTargetId).toBeNull();
  });

  it("allows orders for a catalogued wild slime after it moves beyond explored fog", () => {
    const state = createInitialState();
    const wild = state.slimes.find((slime) => slime.id === "wild-near-1")!;
    const scout = state.slimes.find((slime) => slime.selected)!;
    wild.x = 100;
    wild.y = 70;
    expect(state.explored[worldToFogIndex(wild.x, wild.y).index]).toBe(0);

    updateSimulation(state, { ...idle, rightClickAt: { x: wild.x, y: wild.y } }, DT);

    expect(scout.order).toBe("move");
    expect(scout.orderTargetId).toBeNull();
    expect(Math.hypot(scout.moveTargetX - wild.x, scout.moveTargetY - wild.y)).toBeCloseTo(10.5);
  });

  it("crosses two selected slimes into a registered offspring without consuming its parents", () => {
    const state = createInitialState();
    const parents = state.slimes.filter((slime) => slime.faction === "colony").slice(0, 2);
    state.slimes.forEach((slime) => { slime.selected = parents.includes(slime); });
    const parentIds = parents.map((parent) => parent.id);
    const nutrientsBefore = state.nutrients;

    updateSimulation(state, { ...idle, triggerFuse: true }, DT);

    const child = state.slimes.find((slime) => slime.id.startsWith("col-x"))!;
    expect(state.slimes.filter((slime) => parentIds.includes(slime.id))).toHaveLength(2);
    expect(child.parentSpeciesIds).toEqual(parents.map((parent) => parent.speciesId));
    expect(child.generation).toBe(2);
    expect(child.growth).toBeLessThan(0.01);
    expect(parents.every((parent) => parent.reaction === "fusing")).toBe(true);
    expect(child.reaction).toBe("hatching");
    expect(state.nutrients).toBe(nutrientsBefore - 10);
    expect(state.speciesRegistry.some((record) => record.id === child.speciesId)).toBe(true);
  });

  it("breeds Magma and Flash from their affinity-specific parent pairs", () => {
    const pairings = [
      { fireId: "wild-near-1", neutralId: "col-1", element: "magma", consistency: "shield" },
      { fireId: "wild-near-2", neutralId: "col-3", element: "flash", consistency: "slippery" },
    ] as const;

    for (const pairing of pairings) {
      const state = createInitialState();
      const elementalParent = state.slimes.find((slime) => slime.id === pairing.fireId)!;
      const neutralParent = state.slimes.find((slime) => slime.id === pairing.neutralId)!;
      elementalParent.faction = "colony";
      state.slimes.forEach((slime) => {
        slime.selected = slime === elementalParent || slime === neutralParent;
      });

      updateSimulation(state, { ...idle, triggerFuse: true }, DT);

      const offspring = state.slimes[state.slimes.length - 1];
      expect(offspring.element).toBe(pairing.element);
      expect(offspring.consistency).toBe(pairing.consistency);
      expect(offspring.parentSpeciesIds).toContain(elementalParent.speciesId);
      expect(offspring.parentSpeciesIds).toContain(neutralParent.speciesId);
      expect(state.speciesRegistry.some((species) => species.id === offspring.speciesId)).toBe(true);
    }
  });

  it("does not consume a slime through an unrequested collision fusion", () => {
    const state = createInitialState();
    const colony = state.slimes.filter((slime) => slime.faction === "colony");
    const fire = colony[0];
    const shield = colony[1];
    fire.element = "fire";
    shield.consistency = "shield";
    fire.x = shield.x;
    fire.y = shield.y;
    const countBefore = state.slimes.length;

    updateSimulation(state, idle, DT);

    expect(state.slimes).toHaveLength(countBefore);
    expect(state.slimes.some((slime) => slime.id === shield.id)).toBe(true);
  });

  it("adds and toggles individual colony slimes in a multi-selection", () => {
    const state = createInitialState();
    const [first, second] = state.slimes.filter((s) => s.faction === "colony");
    for (const slime of state.slimes) slime.selected = false;

    updateSimulation(state, {
      ...idle,
      selectAt: { x: first.x, y: first.y },
      selectionMode: "replace",
    }, DT);
    updateSimulation(state, {
      ...idle,
      selectAt: { x: second.x, y: second.y },
      selectionMode: "add",
    }, DT);

    expect(first.selected).toBe(true);
    expect(second.selected).toBe(true);

    updateSimulation(state, {
      ...idle,
      selectAt: { x: second.x, y: second.y },
      selectionMode: "toggle",
    }, DT);

    expect(first.selected).toBe(true);
    expect(second.selected).toBe(false);
  });

  it("toggles roster selections without clearing the rest of the squad", () => {
    const state = createInitialState();
    const colony = state.slimes.filter((slime) => slime.faction === "colony");
    colony[0].selected = true;
    colony[1].selected = true;

    updateSimulation(state, {
      ...idle,
      selectIds: [colony[0].id],
      selectionMode: "toggle",
    }, DT);

    expect(colony[0].selected).toBe(false);
    expect(colony[1].selected).toBe(true);
  });

  it("drains expedition energy outside safety and recovers it at a biocúpula", () => {
    const prepareSlimeAtCaldera = (element: "neutral" | "fire") => {
      const state = createInitialState();
      const slime = state.slimes[0];
      const caldera = BIOME_ZONES.find((biome) => biome.id === "ember")!;
      state.slimes = [slime];
      slime.element = element;
      slime.genome = createBaseGenome(element, slime.consistency);
      slime.x = caldera.x;
      slime.y = caldera.y;
      slime.targetX = slime.x;
      slime.targetY = slime.y;
      slime.homeX = slime.x;
      slime.homeY = slime.y;
      slime.order = "idle";
      slime.decisionTimer = 100;
      slime.energy = 0.8;
      return { state, slime };
    };

    const neutralTrip = prepareSlimeAtCaldera("neutral");
    const fireTrip = prepareSlimeAtCaldera("fire");
    for (let i = 0; i < 120; i += 1) {
      updateSimulation(neutralTrip.state, idle, 0.1);
      updateSimulation(fireTrip.state, idle, 0.1);
    }

    expect(neutralTrip.slime.energy).toBeLessThan(0.8);
    expect(fireTrip.slime.energy).toBeLessThan(0.8);
    expect(fireTrip.slime.energy).toBeGreaterThan(neutralTrip.slime.energy);

    const safeState = createInitialState();
    const restingSlime = safeState.slimes[0];
    const startingDome = safeState.domes.find((dome) => dome.built)!;
    restingSlime.x = startingDome.x + startingDome.radius + 2;
    restingSlime.y = startingDome.y;
    restingSlime.targetX = restingSlime.x;
    restingSlime.targetY = restingSlime.y;
    restingSlime.order = "idle";
    restingSlime.decisionTimer = 100;
    restingSlime.energy = 0.4;
    updateSimulation(safeState, idle, 0.1);

    expect(restingSlime.energy).toBeGreaterThan(0.4);
  });

  it("keeps mined minerals in a slime's cargo until it returns to a refuge", () => {
    const state = createInitialState();
    const scout = state.slimes.find((slime) => slime.id === "col-3")!;
    const vein = state.mineralVeins[0];
    const stockBefore = state.minerals;
    scout.x = vein.x + 1.8;
    scout.y = vein.y;
    scout.targetX = scout.x;
    scout.targetY = scout.y;
    scout.order = "mine-vein";
    scout.orderTargetId = vein.id;

    for (let i = 0; i < 60; i += 1) updateSimulation(state, idle, DT);

    expect(scout.cargoMinerals).toBeGreaterThan(0);
    expect(state.minerals).toBe(stockBefore);

    updateSimulation(state, { ...idle, retreatAll: true }, DT);
    for (let i = 0; i < 1200; i += 1) updateSimulation(state, idle, DT);

    expect(scout.cargoMinerals).toBe(0);
    expect(state.minerals).toBeGreaterThan(stockBefore);
  });

  it("keeps sub-unit cargo with an active miner inside a refuge instead of journal-spamming deliveries", () => {
    const state = createInitialState();
    const scout = state.slimes.find((slime) => slime.id === "col-3")!;
    const refuge = state.domes.find((dome) => dome.built)!;
    const vein = state.mineralVeins[0];
    state.minerals = 0;
    vein.x = refuge.x + 1.5;
    vein.y = refuge.y;
    scout.x = vein.x + 1.8;
    scout.y = vein.y;
    scout.targetX = scout.x;
    scout.targetY = scout.y;
    scout.order = "mine-vein";
    scout.orderTargetId = vein.id;

    for (let step = 0; step < 3; step += 1) updateSimulation(state, idle, DT);

    expect(scout.cargoMinerals).toBeGreaterThan(0);
    expect(state.minerals).toBe(0);
    expect(state.journal.some((entry) => entry.text.includes("asegura") && entry.specimenId === scout.id)).toBe(false);
  });

  it("returns and deposits a full mineral load automatically", () => {
    const state = createInitialState();
    state.minerals = 0;
    const scout = state.slimes.find((slime) => slime.id === "col-3")!;
    const vein = state.mineralVeins[0];
    scout.x = vein.x + 1.8;
    scout.y = vein.y;
    scout.targetX = scout.x;
    scout.targetY = scout.y;
    scout.order = "mine-vein";
    scout.orderTargetId = vein.id;

    for (let i = 0; i < 1800; i += 1) updateSimulation(state, idle, DT);

    expect(scout.cargoMinerals).toBe(0);
    expect(state.minerals).toBeGreaterThanOrEqual(SLIME_CARGO_MINERALS);
    expect(scout.order).not.toBe("return-home");
  });

  it("returns early when the carried minerals are enough to fund the next post", () => {
    const state = createInitialState();
    state.minerals = 20;
    const scout = state.slimes.find((slime) => slime.id === "col-3")!;
    const vein = state.mineralVeins[0];
    scout.x = vein.x + 1.8;
    scout.y = vein.y;
    scout.targetX = scout.x;
    scout.targetY = scout.y;
    scout.order = "mine-vein";
    scout.orderTargetId = vein.id;

    for (let i = 0; i < 120; i += 1) updateSimulation(state, idle, DT);

    expect(scout.cargoMinerals).toBe(0);
    expect(state.minerals).toBeGreaterThanOrEqual(25);
    expect(Math.hypot(scout.x - state.domes[0].x, scout.y - state.domes[0].y)).toBeLessThanOrEqual(DOME_SAFE_RADIUS);

    for (let i = 0; i < 1200; i += 1) updateSimulation(state, idle, DT);

    expect(scout.cargoMinerals).toBe(0);
    expect(state.minerals).toBeGreaterThanOrEqual(25);
  });

  it("makes exhausted slimes slower and sends the colony to its nearest shelters", () => {
    const makeTraveler = (energy: number) => {
      const state = createInitialState();
      const slime = state.slimes[0];
      state.slimes = [slime];
      slime.x = 20;
      slime.y = 0;
      slime.targetX = 40;
      slime.targetY = 0;
      slime.moveTargetX = 40;
      slime.moveTargetY = 0;
      slime.homeX = slime.x;
      slime.homeY = slime.y;
      slime.order = "move";
      slime.decisionTimer = 100;
      slime.energy = energy;
      return { state, slime };
    };
    const rested = makeTraveler(0.9);
    const exhausted = makeTraveler(0.08);
    for (let i = 0; i < 60; i += 1) {
      updateSimulation(rested.state, idle, 0.1);
      updateSimulation(exhausted.state, idle, 0.1);
    }

    expect(rested.slime.x).toBeGreaterThan(exhausted.slime.x);

    const state = createInitialState();
    const colony = state.slimes.filter((slime) => slime.faction === "colony");
    const frostDome = state.domes.find((dome) => dome.biomeId === "frost")!;
    const glowDome = state.domes.find((dome) => dome.biomeId === "glow-caves")!;
    frostDome.built = true;
    glowDome.built = true;
    colony[0].x = frostDome.x + 18;
    colony[0].y = frostDome.y;
    colony[1].x = glowDome.x + 18;
    colony[1].y = glowDome.y;
    updateSimulation(state, { ...idle, retreatAll: true }, DT);

    expect(Math.hypot(colony[0].targetX - frostDome.x, colony[0].targetY - frostDome.y))
      .toBeCloseTo(frostDome.radius + 1.4);
    expect(Math.hypot(colony[1].targetX - glowDome.x, colony[1].targetY - glowDome.y))
      .toBeCloseTo(glowDome.radius + 1.4);
  });

  it("creates scorch patches from fire slimes and steam when touching ice", () => {
    const state = createInitialState();
    const fire = state.slimes.find((s) => s.element === "fire")!;
    const ice = state.slimes.find((s) => s.element === "ice")!;
    ice.x = fire.x + 0.4;
    ice.y = fire.y;

    for (let i = 0; i < 60; i += 1) {
      updateSimulation(state, idle, DT);
    }

    expect(state.patches.some((p) => p.type === "scorch")).toBe(true);
    expect(state.patches.some((p) => p.type === "steam")).toBe(true);
    expect(state.discoveredLaws).toContain("fire-ice-steam");
  });

  it("breeds a new colony slime when nutrients are sufficient", () => {
    const state = createInitialState();
    const before = state.slimes.filter((s) => s.faction === "colony").length;
    const parent = state.slimes.find((slime) => slime.selected)!;
    parent.growth = 0;
    updateSimulation(state, { ...idle, breedSelected: true }, DT);
    const after = state.slimes.filter((s) => s.faction === "colony").length;
    const child = state.slimes.find((slime) => slime.id.startsWith("col-b"))!;
    expect(after).toBe(before + 1);
    expect(child.growth).toBeLessThan(0.01);
    expect(parent.reaction).toBe("dividing");
    expect(child.reaction).toBe("hatching");
  });

  it("matures gradually over time without making growth a reproduction requirement", () => {
    const state = createInitialState();
    const slime = state.slimes.find((candidate) => candidate.selected)!;
    slime.growth = 0;
    slime.decisionTimer = 100;

    for (let i = 0; i < 60; i += 1) updateSimulation(state, idle, 0.1);

    expect(slime.growth).toBeGreaterThan(0);
    expect(slime.growth).toBeLessThan(0.1);
    const babyRadius = getSlimeRadius({ consistency: slime.consistency, growth: 0 });
    const adultRadius = getSlimeRadius({ consistency: slime.consistency, growth: 1 });
    expect(babyRadius / adultRadius).toBeCloseTo(0.5, 1);
  });

  it("grows faster while consuming dropped food", () => {
    const makeState = (feed: boolean) => {
      const state = createInitialState();
      const slime = state.slimes[0];
      state.slimes = [slime];
      slime.growth = 0;
      slime.decisionTimer = 100;
      if (feed) state.droppedFood.push({ id: "growth-food", x: slime.x, y: slime.y, amount: 100 });
      return state;
    };
    const fed = makeState(true);
    const unfed = makeState(false);

    for (let i = 0; i < 60; i += 1) {
      updateSimulation(fed, idle, 0.1);
      updateSimulation(unfed, idle, 0.1);
    }

    expect(fed.slimes[0].growth).toBeGreaterThan(unfed.slimes[0].growth);
  });

  it("requires an assigned recruiter before nearby bait can recruit a non-counter wild slime", () => {
    const state = createInitialState();
    const challenger = state.slimes.find((s) => s.id === "col-1")!;
    const wild = state.slimes.find((s) => s.id === "wild-fire-1")!;
    state.slimes = [challenger, wild];
    challenger.x = 18;
    challenger.y = 10;
    challenger.targetX = challenger.x;
    challenger.targetY = challenger.y;
    challenger.order = "idle";
    challenger.orderTargetId = null;
    wild.x = 20;
    wild.y = 10;
    wild.energy = SLIME_CRITICAL_ENERGY - 0.2;
    wild.homeX = wild.x;
    wild.homeY = wild.y;
    wild.targetX = wild.x;
    wild.targetY = wild.y;
    wild.order = "idle";
    wild.decisionTimer = 100;
    state.droppedFood.push({ id: "food-test-1", x: wild.x, y: wild.y, amount: 35 });

    for (let i = 0; i < 60; i += 1) {
      updateSimulation(state, idle, DT);
    }

    expect(wild.faction).toBe("wild");
    expect(wild.tameProgress).toBe(0);

    challenger.order = "seek-slime";
    challenger.orderTargetId = wild.id;
    state.droppedFood.push({ id: "food-test-2", x: wild.x, y: wild.y, amount: 180 });
    for (let i = 0; i < 180; i += 1) updateSimulation(state, idle, DT);

    expect(wild.faction).toBe("colony");
    expect(state.tamedCount).toBeGreaterThanOrEqual(1);
    expect(wild.tameProgress).toBe(1);
    expect(wild.order).toBe("return-home");
    expect(wild.orderTargetId).toBe(state.domes.find((dome) => dome.built)!.id);
    const recruitEntry = state.journal.find((entry) => entry.category === "recruitment" && entry.specimenId === wild.id);
    expect(recruitEntry).toMatchObject({
      category: "recruitment",
      specimenId: wild.id,
      speciesId: wild.speciesId,
      location: { x: expect.any(Number), y: expect.any(Number) },
    });
  });

  it("keeps an assigned recruiter safe when bait is placed before approaching a wild slime", () => {
    const state = createInitialState();
    const recruiter = state.slimes.find((slime) => slime.id === "col-1")!;
    const wild = state.slimes.find((slime) => slime.id === "wild-fire-1")!;
    state.slimes = [recruiter, wild];
    recruiter.x = 2;
    recruiter.y = 10;
    recruiter.targetX = recruiter.x;
    recruiter.targetY = recruiter.y;
    recruiter.order = "seek-slime";
    recruiter.orderTargetId = wild.id;
    wild.x = 4;
    wild.y = 10;
    wild.homeX = wild.x;
    wild.homeY = wild.y;
    wild.targetX = wild.x;
    wild.targetY = wild.y;
    wild.decisionTimer = 100;
    state.droppedFood.push({ id: "food-first", x: wild.x, y: wild.y, amount: 35 });

    for (let i = 0; i < 60; i += 1) updateSimulation(state, idle, DT);

    expect(state.projectiles).toHaveLength(0);
    expect(wild.tameProgress).toBeGreaterThan(0);
  });

  it("approaches first, then recruits with one small ration and a short calm window", () => {
    const state = createInitialState();
    const scout = state.slimes.find((slime) => slime.id === "col-3")!;
    const wild = state.slimes.find((slime) => slime.id === "wild-near-1")!;
    state.slimes = [scout, wild];
    wild.decisionTimer = 100;
    scout.x = wild.x + 12;
    scout.y = wild.y;
    scout.order = "move";
    scout.moveTargetX = wild.x + 5;
    scout.moveTargetY = wild.y;
    scout.targetX = scout.moveTargetX;
    scout.targetY = scout.moveTargetY;

    for (let i = 0; i < 180; i += 1) updateSimulation(state, idle, DT);

    expect(Math.hypot(scout.x - wild.x, scout.y - wild.y)).toBeLessThan(6);
    const target = { x: wild.x, y: wild.y };
    const groundPoint = { x: wild.x + 2, y: wild.y + 2 };
    const nutrientsBefore = state.nutrients;

    updateSimulation(state, { ...idle, modeSelected: "feed", leftActionAt: groundPoint }, DT);
    expect(state.droppedFood.length).toBeGreaterThan(0);
    expect(state.nutrients).toBe(nutrientsBefore - 6);
    expect(state.droppedFood[0].amount).toBeCloseTo(RECRUITMENT_BAIT_AMOUNT - 12 * DT, 1);
    expect(state.droppedFood[0].x).toBeCloseTo(wild.x);
    expect(state.droppedFood[0].y).toBeCloseTo(wild.y);
    expect(wild.baitCalmRemaining).toBeGreaterThanOrEqual(RECRUITMENT_BAIT_CALM_SECONDS - DT);
    expect(state.message).toContain(`calma durante ${RECRUITMENT_BAIT_CALM_SECONDS} s`);

    updateSimulation(state, { ...idle, rightClickAt: target }, DT);
    expect(scout.order).toBe("seek-slime");
    expect(scout.orderTargetId).toBe(wild.id);

    for (let i = 0; i < 240; i += 1) updateSimulation(state, idle, DT);

    expect(wild.faction).toBe("colony");
    expect(state.projectiles).toHaveLength(0);
  });

  it("continues bonding after the bait is eaten while the target remains calm", () => {
    const state = createInitialState();
    const scout = state.slimes.find((slime) => slime.id === "col-3")!;
    const wild = state.slimes.find((slime) => slime.id === "wild-near-1")!;
    state.slimes = [scout, wild];
    scout.x = wild.x + RECRUITMENT_BOND_RANGE - 2;
    scout.y = wild.y;
    scout.order = "seek-slime";
    scout.orderTargetId = wild.id;
    scout.targetX = wild.x;
    scout.targetY = wild.y;
    wild.tameProgress = 0.45;
    wild.baitCalmRemaining = RECRUITMENT_BAIT_CALM_SECONDS;
    wild.decisionTimer = 100;

    for (let step = 0; step < 60; step += 1) updateSimulation(state, idle, DT);

    expect(wild.tameProgress).toBeGreaterThan(0.45);
    expect(state.projectiles).toHaveLength(0);
  });

  it("routes a healthy new recruit to the nearest refuge before it can wander", () => {
    const state = createInitialState();
    const recruiter = state.slimes.find((slime) => slime.id === "col-3")!;
    const wild = state.slimes.find((slime) => slime.id === "wild-near-1")!;
    const refuge = state.domes.find((dome) => dome.built)!;
    state.slimes = [recruiter, wild];
    recruiter.x = wild.x + 2;
    recruiter.y = wild.y;
    recruiter.targetX = recruiter.x;
    recruiter.targetY = recruiter.y;
    recruiter.order = "seek-slime";
    recruiter.orderTargetId = wild.id;
    wild.energy = 0.72;
    wild.targetX = wild.x;
    wild.targetY = wild.y;
    wild.homeX = wild.x;
    wild.homeY = wild.y;
    wild.decisionTimer = 100;
    state.droppedFood.push({ id: "recruit-bait", x: wild.x, y: wild.y, amount: 180, targetSlimeId: wild.id });

    for (let step = 0; step < 180; step += 1) updateSimulation(state, idle, DT);

    expect(wild.faction).toBe("colony");
    expect(wild.order).toBe("return-home");
    expect(wild.orderTargetId).toBe(refuge.id);
    expect(state.droppedFood.some((food) => food.targetSlimeId === wild.id)).toBe(false);
    for (let step = 0; step < 900; step += 1) updateSimulation(state, idle, DT);
    expect(Math.hypot(wild.x - refuge.x, wild.y - refuge.y)).toBeLessThan(DOME_SAFE_RADIUS);
    expect(wild.energy).toBeGreaterThan(0.7);
  });

  it("completes the starter fire recruitment with one well-placed ration", () => {
    const state = createInitialState();
    const scout = state.slimes.find((slime) => slime.id === "col-3")!;
    const wild = state.slimes.find((slime) => slime.id === "wild-near-1")!;
    scout.x = wild.x + 4;
    scout.y = wild.y;

    updateSimulation(state, {
      ...idle,
      modeSelected: "feed",
      leftActionAt: { x: wild.x + 3, y: wild.y + 3 },
    }, DT);
    updateSimulation(state, { ...idle, rightClickAt: { x: wild.x, y: wild.y } }, DT);
    for (let step = 0; step < 1800; step += 1) updateSimulation(state, idle, DT);

    expect(wild.faction).toBe("colony");
    expect(state.tamedCount).toBeGreaterThanOrEqual(1);
    expect(scout.energy).toBeGreaterThan(SLIME_CRITICAL_ENERGY);
  });

  it("reserves recruitment bait for the selected wild slime", () => {
    const state = createInitialState();
    const colony = state.slimes.find((slime) => slime.id === "col-1")!;
    const wild = state.slimes.find((slime) => slime.id === "wild-near-1")!;
    state.slimes = [colony, wild];
    colony.x = wild.x = 20;
    colony.y = wild.y = 10;
    colony.targetX = wild.targetX = 20;
    colony.targetY = wild.targetY = 10;
    colony.decisionTimer = wild.decisionTimer = 100;

    updateSimulation(state, {
      ...idle,
      modeSelected: "feed",
      leftActionAt: { x: 20, y: 10 },
    }, DT);

    expect(state.droppedFood[0].targetSlimeId).toBe(wild.id);
    expect(state.droppedFood[0].amount).toBeCloseTo(RECRUITMENT_BAIT_AMOUNT - 12 * DT, 1);
  });

  it("draws a wild slime to dropped nectar before its idle decision timer expires", () => {
    const state = createInitialState();
    const wild = state.slimes.find((s) => s.faction === "wild")!;
    state.slimes = [wild];
    wild.x = 0;
    wild.y = 10;
    wild.targetX = wild.x;
    wild.targetY = wild.y;
    wild.homeX = wild.x;
    wild.homeY = wild.y;
    wild.order = "idle";
    wild.decisionTimer = 100;
    state.droppedFood.push({ id: "bait-test", x: 4, y: 10, amount: 35 });

    for (let i = 0; i < 480; i += 1) {
      updateSimulation(state, idle, DT);
    }

    expect(wild.tameProgress).toBe(0);
    expect(wild.faction).toBe("wild");
  });

  it("does not allow remote construction or recruit local wild slimes automatically", () => {
    const state = createInitialState();
    const site = state.domes.find((d) => !d.built)!;
    state.minerals = site.costMinerals + 10;
    state.explored[worldToFogIndex(site.x, site.y).index] = 1;
    const wild = state.slimes.find((slime) => slime.id === "wild-fire-1")!;
    const mineralsBefore = state.minerals;

    updateSimulation(state, { ...idle, modeSelected: "build-dome", leftActionAt: { x: site.x, y: site.y } }, DT);

    expect(site.built).toBe(false);
    expect(state.minerals).toBe(mineralsBefore);
    expect(wild.faction).toBe("wild");
  });

  it("builds a new biocúpola only when a local crew is present", () => {
    const state = createInitialState();
    const site = state.domes.find((d) => !d.built)!;
    const crew = state.slimes.filter((slime) => slime.faction === "colony").slice(0, 2);
    state.minerals = site.costMinerals + 10;
    state.explored[worldToFogIndex(site.x, site.y).index] = 1;
    crew.forEach((slime, index) => {
      slime.x = site.x + index * 2;
      slime.y = site.y;
      slime.targetX = slime.x;
      slime.targetY = slime.y;
      slime.homeX = slime.x;
      slime.homeY = slime.y;
    });

    updateSimulation(state, { ...idle, modeSelected: "build-dome", leftActionAt: { x: site.x, y: site.y } }, DT);

    expect(site.built).toBe(true);
    expect(state.slimes.find((slime) => slime.id === "wild-fire-1")?.faction).toBe("wild");
  });

  it("exposes a neutral scout to real heat stress at the volcanic outpost", () => {
    const state = createInitialState();
    const scout = state.slimes.find((slime) => slime.id === "col-1")!;
    const control = state.slimes.find((slime) => slime.id === "col-2")!;
    const site = state.domes.find((dome) => dome.biomeId === "ember")!;
    state.slimes = [scout, control];
    const genome = { ...scout.genome, heatTolerance: 0.5, coldTolerance: 0.5 };
    for (const [slime, x, y] of [[scout, site.x, site.y], [control, 20, 20]] as const) {
      slime.element = "neutral";
      slime.consistency = "gelatin";
      slime.genome = { ...genome };
      slime.x = x;
      slime.y = y;
      slime.targetX = x;
      slime.targetY = y;
      slime.homeX = x;
      slime.homeY = y;
      slime.energy = 0.8;
      slime.order = "idle";
      slime.decisionTimer = 100;
    }

    for (let i = 0; i < 600; i += 1) updateSimulation(state, idle, DT);

    expect(scout.localTempC).toBeGreaterThan(38);
    expect(control.localTempC).toBeLessThan(38);
    expect(scout.energy).toBeLessThan(control.energy - 0.004);
  });

  it("scales heat stress with exposure severity within the same biome", () => {
    const state = createInitialState();
    const hotScout = state.slimes.find((slime) => slime.id === "col-1")!;
    const warmScout = state.slimes.find((slime) => slime.id === "col-2")!;
    const caldera = BIOME_ZONES.find((biome) => biome.id === "ember")!;
    state.slimes = [hotScout, warmScout];

    for (const [scout, x] of [[hotScout, caldera.x], [warmScout, caldera.x + caldera.radius * 0.5]] as const) {
      scout.element = "neutral";
      scout.consistency = "gelatin";
      scout.genome = { ...hotScout.genome };
      scout.x = x;
      scout.y = caldera.y;
      scout.targetX = x;
      scout.targetY = caldera.y;
      scout.homeX = x;
      scout.homeY = caldera.y;
      scout.energy = 0.8;
      scout.decisionTimer = 100;
    }

    for (let step = 0; step < 60; step += 1) updateSimulation(state, idle, DT);

    expect(hotScout.localTempC).toBeGreaterThan(warmScout.localTempC);
    expect(hotScout.energy).toBeLessThan(warmScout.energy);
  });

  it("keeps acid exposure gradual while preserving the native tolerance advantage", () => {
    const state = createInitialState();
    const common = state.slimes.find((slime) => slime.id === "col-1")!;
    const native = state.slimes.find((slime) => slime.id === "col-2")!;
    const control = state.slimes.find((slime) => slime.id === "col-3")!;
    const swamp = BIOME_ZONES.find((biome) => biome.id === "swamp")!;
    state.slimes = [common, native, control];

    for (const [slime, element, acidTolerance, x, y] of [
      [common, "neutral", 0.32, swamp.x, swamp.y],
      [native, "acid", 0.9, swamp.x, swamp.y],
      [control, "neutral", 0.32, 25, 25],
    ] as const) {
      slime.element = element;
      slime.genome = { ...createBaseGenome(element, "gelatin"), acidTolerance };
      slime.consistency = "gelatin";
      slime.x = x;
      slime.y = y;
      slime.homeX = x;
      slime.homeY = y;
      slime.targetX = x;
      slime.targetY = y;
      slime.energy = 0.8;
      slime.order = "idle";
      slime.decisionTimer = 100;
    }

    for (let step = 0; step < 600; step += 1) updateSimulation(state, idle, DT);

    expect(common.energy).toBeLessThan(native.energy);
    expect(control.energy - common.energy).toBeLessThan(0.06);
  });

  it("scales hitbox radius and mass dynamically with growth", () => {
    const state = createInitialState();
    const a = state.slimes[0];
    const smallR = getSlimeRadius(a);
    const smallM = getSlimeMass(a);
    a.growth = 1.0;
    expect(getSlimeRadius(a)).toBeGreaterThan(smallR);
    expect(getSlimeMass(a)).toBeGreaterThan(smallM);
  });

  it("keeps slimes outside solid built biocúpolas and mineral veins", () => {
    const state = createInitialState();
    const slime = state.slimes[0];
    const dome = state.domes.find((d) => d.built)!;
    slime.x = dome.x + 0.5;
    slime.y = dome.y;

    updateSimulation(state, idle, DT);

    const distToDome = Math.hypot(slime.x - dome.x, slime.y - dome.y);
    expect(distToDome).toBeGreaterThanOrEqual(dome.radius * 0.96 + getSlimeRadius(slime) - 0.01);
  });

  it("does not complete the settlement network by building every biocúpola alone", () => {
    const state = createInitialState();
    for (const dome of state.domes) dome.built = true;

    updateSimulation(state, idle, 0);

    expect(state.victoryAchieved).toBe(false);
    expect(state.completedGoals).not.toContain("victory");
  });

  it("completes the atlas only after documenting habitats, sustaining outposts and breeding a hybrid", () => {
    const state = createInitialState();
    const nativeSpeciesIds: string[] = [];

    for (const { biomeId } of getBiomeSettlementStatuses(state)) {
      const dome = state.domes.find((candidate) => candidate.biomeId === biomeId)!;
      const biome = BIOME_ZONES.find((candidate) => candidate.id === biomeId)!;
      dome.built = true;
      const slime = state.slimes.find((candidate) =>
        candidate.faction === "wild" && BIOME_NATIVE_ELEMENTS[biomeId].includes(candidate.element),
      )!;
      slime.faction = "colony";
      slime.x = dome.x + dome.radius + 1;
      slime.y = dome.y;
      slime.homeX = slime.x;
      slime.homeY = slime.y;
      slime.targetX = slime.x;
      slime.targetY = slime.y;
      const speciesId = `native-${biomeId}`;
      nativeSpeciesIds.push(speciesId);
      state.speciesRegistry.push({
        id: speciesId,
        element: slime.element,
        consistency: slime.consistency,
        genome: { ...slime.genome },
        specimenIds: [slime.id],
        habitats: [biome.name],
        parentSpeciesIds: [],
        generation: 1,
        firstObservedAt: 0,
      });
    }
    state.speciesRegistry.push({
      id: "hybrid-test",
      element: "fire",
      consistency: "gelatin",
      genome: { mobility: 0.6, heatTolerance: 0.7, coldTolerance: 0.4, acidTolerance: 0.5, luminescence: 0.3 },
      specimenIds: ["hybrid-test-slime"],
      habitats: ["Claro de la Biocúpola"],
      parentSpeciesIds: nativeSpeciesIds.slice(0, 2),
      generation: 2,
      firstObservedAt: 1,
    });

    updateSimulation(state, idle, 0);

    expect(state.establishedBiomes).toEqual(SETTLEMENT_BIOME_IDS);
    expect(state.victoryAchieved).toBe(true);
    expect(state.completedGoals).toContain("victory");
  });

  it("does not establish an outpost without local regenerative food", () => {
    const state = createInitialState();
    const biomeId = SETTLEMENT_BIOME_IDS[0];
    const biome = BIOME_ZONES.find((zone) => zone.id === biomeId)!;
    const dome = state.domes.find((candidate) => candidate.biomeId === biomeId)!;
    dome.built = true;
    const fireSlime = state.slimes.find((candidate) => candidate.id === "wild-fire-1")!;
    fireSlime.faction = "colony";
    fireSlime.x = dome.x + dome.radius + 1;
    fireSlime.y = dome.y;
    state.foodNodes = state.foodNodes.filter((food) =>
      Math.hypot(food.x - dome.x, food.y - dome.y) > Math.max(13.5 * 1.6, biome.radius * 0.55),
    );

    updateSimulation(state, idle, 0);

    expect(getBiomeSettlementStatuses(state).find((status) => status.biomeId === biomeId)?.established).toBe(false);
    expect(state.establishedBiomes).not.toContain(biomeId);
  });

  it("grants the recruitment milestone after a deliberate bonding order", () => {
    const state = createInitialState();
    const mineralsBefore = state.minerals;
    const recruiter = state.slimes.find((s) => s.id === "col-1")!;
    const wild = state.slimes.find((s) => s.id === "wild-fire-1")!;
    state.slimes = [recruiter, wild];
    recruiter.x = 2;
    recruiter.y = 10;
    recruiter.targetX = recruiter.x;
    recruiter.targetY = recruiter.y;
    recruiter.order = "seek-slime";
    recruiter.orderTargetId = wild.id;
    wild.x = 4;
    wild.y = 10;
    wild.homeX = wild.x;
    wild.homeY = wild.y;
    wild.targetX = wild.x;
    wild.targetY = wild.y;
    wild.decisionTimer = 100;
    state.droppedFood.push({ id: "food-goal-1", x: wild.x, y: wild.y, amount: 35 });
    for (let i = 0; i < 180; i += 1) {
      updateSimulation(state, idle, DT);
    }
    state.droppedFood.push({ id: "food-goal-2", x: wild.x, y: wild.y, amount: 35 });
    for (let i = 0; i < 180; i += 1) updateSimulation(state, idle, DT);
    expect(state.completedGoals).toContain("tame-1");
    expect(state.minerals).toBeGreaterThan(mineralsBefore);
  });

  it("blocks slimes physically against continuous canyon cliffs", () => {
    const state = createInitialState();
    const slime = state.slimes[0];
    const cliff = state.cliffs[0];
    const mx = (cliff.ax + cliff.bx) / 2;
    const my = (cliff.ay + cliff.by) / 2;
    slime.x = mx;
    slime.y = my;

    updateSimulation(state, idle, DT);

    const d = Math.hypot(slime.x - mx, slime.y - my);
    expect(d).toBeGreaterThanOrEqual(cliff.thickness + getSlimeRadius(slime) - 0.05);
  });

  it("blocks slimes against meadow tree trunks", () => {
    const state = createInitialState();
    const slime = state.slimes[0];
    state.slimes = [slime];
    const tree = MEADOW_TREES[0];
    slime.x = tree.x;
    slime.y = tree.y;
    slime.targetX = slime.x;
    slime.targetY = slime.y;
    slime.homeX = slime.x;
    slime.homeY = slime.y;
    slime.decisionTimer = 100;

    updateSimulation(state, idle, DT);

    expect(Math.hypot(slime.x - tree.x, slime.y - tree.y))
      .toBeGreaterThanOrEqual(getSlimeRadius(slime) + MEADOW_TREE_TRUNK_RADIUS);
  });

  it("makes firmer slimes rebound more strongly from tree trunks", () => {
    const getTreeBounce = (consistency: "shield" | "slippery", collide: boolean) => {
      const state = createInitialState();
      const slime = state.slimes[0];
      state.slimes = [slime];
      slime.consistency = consistency;
      const tree = MEADOW_TREES[0];
      slime.x = tree.x + MEADOW_TREE_TRUNK_RADIUS + getSlimeRadius(slime) + 0.01;
      slime.y = tree.y + (collide ? 0 : 3);
      slime.targetX = slime.x;
      slime.targetY = slime.y;
      slime.homeX = slime.x;
      slime.homeY = slime.y;
      slime.velocityX = -2;
      slime.velocityY = 0;
      slime.decisionTimer = 100;

      updateSimulation(state, idle, DT);

      return Math.abs(slime.velocityX);
    };

    const shieldRebound = getTreeBounce("shield", true) / getTreeBounce("shield", false);
    const slipperyRebound = getTreeBounce("slippery", true) / getTreeBounce("slippery", false);
    expect(shieldRebound).toBeGreaterThan(slipperyRebound);
  });

  it("keeps meadow tree crowns clear of the river", () => {
    for (const tree of MEADOW_TREES) {
      for (let step = 0; step <= 80; step += 1) {
        const offsetY = (step / 80) * MEADOW_TREE_CROWN_RADIUS * 2 - MEADOW_TREE_CROWN_RADIUS;
        const crownReach = Math.sqrt(MEADOW_TREE_CROWN_RADIUS ** 2 - offsetY ** 2);
        const riverDistance = Math.abs(tree.x - getRiverCenterX(tree.y + offsetY));

        expect(riverDistance).toBeGreaterThanOrEqual(RIVER_HALF_WIDTH + crownReach);
      }
    }
  });

  it("creates a visible reaction when a slime enters the river", () => {
    const state = createInitialState();
    const slime = state.slimes[0];
    state.slimes = [slime];
    slime.x = getRiverCenterX(0) + RIVER_HALF_WIDTH + getSlimeRadius(slime) * 0.5;
    slime.y = 0;
    slime.targetX = slime.x;
    slime.targetY = slime.y;
    slime.homeX = slime.x;
    slime.homeY = slime.y;
    slime.decisionTimer = 100;

    updateSimulation(state, idle, DT);

    expect(state.bursts.length).toBeGreaterThan(0);
  });

  it("lets more fluid slimes drift faster with the river current", () => {
    const getRiverDrift = (consistency: "shield" | "slippery") => {
      const state = createInitialState();
      const slime = state.slimes[0];
      state.slimes = [slime];
      slime.consistency = consistency;
      slime.x = getRiverCenterX(0);
      slime.y = 0;
      slime.targetX = slime.x;
      slime.targetY = slime.y;
      slime.homeX = slime.x;
      slime.homeY = slime.y;
      slime.decisionTimer = 100;
      updateSimulation(state, idle, DT);
      return Math.hypot(slime.velocityX, slime.velocityY);
    };

    expect(getRiverDrift("slippery")).toBeGreaterThan(getRiverDrift("shield"));
  });

  it("evaporates more water around a more fluid fire slime", () => {
    const makeWaterContact = (consistency: "shield" | "slippery") => {
      const state = createInitialState();
      const slime = state.slimes.find((candidate) => candidate.element === "fire")!;
      state.slimes = [slime];
      slime.consistency = consistency;
      slime.x = getRiverCenterX(0);
      slime.y = 0;
      slime.targetX = slime.x;
      slime.targetY = slime.y;
      slime.homeX = slime.x;
      slime.homeY = slime.y;
      slime.decisionTimer = 100;
      updateSimulation(state, idle, DT);
      return state.patches.find((patch) => patch.type === "steam")!;
    };

    expect(makeWaterContact("slippery").radius).toBeGreaterThan(makeWaterContact("shield").radius);
  });

  it("lets a wild fire slime shoot a fireball before it reaches the colony slime", () => {
    const state = createInitialState();
    const challenger = state.slimes.find((s) => s.faction === "colony")!;
    const wild = state.slimes.find((s) => s.id === "wild-near-1")!;
    state.slimes = [challenger, wild];
    challenger.x = 0;
    challenger.y = 30;
    challenger.consistency = "gelatin";
    challenger.order = "seek-slime";
    challenger.orderTargetId = wild.id;
    wild.x = 7.5;
    wild.y = 30;
    wild.homeX = wild.x;
    wild.homeY = wild.y;
    wild.targetX = wild.x;
    wild.targetY = wild.y;
    wild.element = "fire";
    wild.socialCooldown = 0;
    const initialEnergy = challenger.energy;

    updateSimulation(state, idle, DT);

    expect(wild.reaction).toBe("attacking");
    expect(state.projectiles).toHaveLength(1);
    expect(state.projectiles[0].element).toBe("fire");
    expect(wild.solidification).toBeGreaterThan(0);
    expect(state.bursts.some((burst) => burst.kind === "spark")).toBe(true);

    for (let i = 0; i < 60 && state.projectiles.length > 0; i += 1) {
      updateSimulation(state, idle, DT);
    }

    expect(state.projectiles).toHaveLength(0);
    expect(challenger.energy).toBeLessThan(initialEnergy);
    expect(state.patches.some((patch) => patch.type === "scorch")).toBe(true);
    expect(Math.hypot(challenger.x - wild.x, challenger.y - wild.y)).toBeGreaterThan(5);
  });

  it("makes an uncalmed wild slime defend itself as a colony slime approaches", () => {
    const state = createInitialState();
    const challenger = state.slimes.find((slime) => slime.faction === "colony")!;
    const wild = state.slimes.find((slime) => slime.id === "wild-near-1")!;
    state.slimes = [challenger, wild];
    challenger.x = 0;
    challenger.y = 30;
    challenger.order = "move";
    challenger.moveTargetX = 7;
    challenger.moveTargetY = 30;
    challenger.targetX = challenger.moveTargetX;
    challenger.targetY = challenger.moveTargetY;
    challenger.decisionTimer = 100;
    wild.x = 11;
    wild.y = 30;
    wild.element = "fire";
    wild.targetX = wild.x;
    wild.targetY = wild.y;
    wild.decisionTimer = 100;

    for (let step = 0; step < 300 && state.projectiles.length === 0; step += 1) {
      updateSimulation(state, idle, DT);
    }

    expect(wild.reaction).toBe("attacking");
    expect(state.projectiles).toHaveLength(1);
    expect(state.projectiles[0].targetId).toBe(challenger.id);
  });

  it("keeps a nearby wild slime calm when bait or a counter-element is present", () => {
    const state = createInitialState();
    const challenger = state.slimes.find((slime) => slime.faction === "colony")!;
    const wild = state.slimes.find((slime) => slime.id === "wild-near-1")!;
    state.slimes = [challenger, wild];
    challenger.x = 0;
    challenger.y = 30;
    challenger.order = "idle";
    challenger.decisionTimer = 100;
    wild.x = 7.5;
    wild.y = 30;
    wild.element = "fire";
    wild.targetX = wild.x;
    wild.targetY = wild.y;
    wild.decisionTimer = 100;
    wild.baitCalmRemaining = 10;

    updateSimulation(state, idle, DT);

    expect(state.projectiles).toHaveLength(0);

    wild.baitCalmRemaining = 0;
    challenger.element = "ice";
    updateSimulation(state, idle, DT);

    expect(wild.reaction).not.toBe("attacking");
    expect(state.projectiles).toHaveLength(0);
  });

  it("keeps a neutral wild slime from landing melee hits before making contact", () => {
    const state = createInitialState();
    const challenger = state.slimes.find((s) => s.faction === "colony")!;
    const wild = state.slimes.find((s) => s.id === "wild-near-1")!;
    state.slimes = [challenger, wild];
    challenger.x = 0;
    challenger.y = 10;
    challenger.order = "seek-slime";
    challenger.orderTargetId = wild.id;
    challenger.energy = 0.85;
    wild.x = 4;
    wild.y = 10;
    wild.element = "neutral";
    wild.targetX = wild.x;
    wild.targetY = wild.y;
    wild.order = "idle";
    wild.decisionTimer = 100;
    wild.socialCooldown = 0;

    updateSimulation(state, idle, DT);

    expect(challenger.reaction).not.toBe("hurt");
    expect(challenger.energy).toBeGreaterThan(0.84);
  });

  it("makes a neutral wild slime counter-charge when a colony slime closes to melee range", () => {
    const state = createInitialState();
    const challenger = state.slimes.find((s) => s.faction === "colony")!;
    const wild = state.slimes.find((s) => s.id === "wild-near-1")!;
    state.slimes = [challenger, wild];
    challenger.x = 0;
    challenger.y = 10;
    challenger.order = "seek-slime";
    challenger.orderTargetId = wild.id;
    wild.x = getSlimeRadius(challenger) + getSlimeRadius(wild) + 0.04;
    wild.y = 10;
    wild.element = "neutral";
    wild.targetX = wild.x;
    wild.targetY = wild.y;
    wild.order = "idle";
    wild.decisionTimer = 100;
    wild.socialCooldown = 0;

    updateSimulation(state, idle, DT);

    expect(wild.reaction).toBe("attacking");
    expect(challenger.reaction).toBe("hurt");
    expect(wild.velocityX).toBeLessThan(0);
    expect(wild.targetX).toBeLessThan(wild.x);
  });

  it("applies acid and ice effects when their elemental shots hit", () => {
    const state = createInitialState();
    const challenger = state.slimes.find((s) => s.faction === "colony")!;
    const wild = state.slimes.find((s) => s.id === "wild-near-1")!;
    state.slimes = [challenger, wild];
    challenger.x = 0;
    challenger.y = 10;
    challenger.consistency = "gelatin";
    challenger.order = "seek-slime";
    challenger.orderTargetId = wild.id;
    wild.x = 2.5;
    wild.y = 10;
    wild.element = "acid";
    wild.socialCooldown = 0;
    wild.patchCooldown = 100;

    updateSimulation(state, idle, DT);
    expect(state.projectiles).toHaveLength(1);
    for (let i = 0; i < 20 && state.projectiles.length > 0; i += 1) {
      updateSimulation(state, idle, DT);
    }
    expect(state.projectiles).toHaveLength(0);
    expect(state.patches.some((patch) => patch.type === "acid-pool")).toBe(true);
    expect(challenger.liquefaction).toBeGreaterThan(0);

    challenger.x = 0;
    challenger.y = 10;
    challenger.reaction = "calm";
    challenger.reactionTime = 0;
    challenger.order = "seek-slime";
    challenger.orderTargetId = wild.id;
    wild.x = 2.5;
    wild.y = 10;
    wild.element = "ice";
    wild.socialCooldown = 0;
    wild.patchCooldown = 100;
    challenger.solidification = 0;

    updateSimulation(state, idle, DT);
    for (let i = 0; i < 20 && state.projectiles.length > 0; i += 1) {
      updateSimulation(state, idle, DT);
    }
    expect(state.projectiles).toHaveLength(0);
    expect(challenger.solidification).toBeGreaterThan(0);
    expect(state.patches.some((patch) => patch.type === "frost")).toBe(true);
  });
});
