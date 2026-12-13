import { describe, expect, it } from "vitest";
import { worldToFogIndex } from "./gameConfig";
import { createInitialState } from "./simulation";
import { getCampaignObjective } from "./objectives";

describe("opening campaign objective", () => {
  it("starts with a nearby native specimen to recruit before entering a hostile habitat", () => {
    const state = createInitialState();
    const wildFire = state.slimes.find((slime) => slime.id === "wild-near-1")!;
    const objective = getCampaignObjective(state);

    expect(state.explored[worldToFogIndex(wildFire.x, wildFire.y).index]).toBe(1);
    expect(objective.stage).toBe("recruit");
    expect(objective.targetPoint).toEqual({ x: wildFire.x, y: wildFire.y });
    expect(objective.guidance).toContain("Pulsa 2");
    expect(objective.guidance).toContain("calmarlo");
    expect(objective.guidance).toContain("Retira con 5");
  });

  it("keeps the recruitment objective when the observed specimen moves beyond explored fog", () => {
    const state = createInitialState();
    const wildFire = state.slimes.find((slime) => slime.id === "wild-near-1")!;
    wildFire.x = 100;
    wildFire.y = 70;

    const objective = getCampaignObjective(state);

    expect(objective.stage).toBe("recruit");
    expect(objective.targetPoint).toEqual({ x: wildFire.x, y: wildFire.y });
  });

  it("prioritizes a safe retreat when the selected expedition is exhausted", () => {
    const state = createInitialState();
    const scout = state.slimes.find((slime) => slime.selected)!;
    const refuge = state.domes.find((dome) => dome.built)!;
    scout.x = refuge.x + 20;
    scout.y = refuge.y;
    scout.energy = 0.3;

    const objective = getCampaignObjective(state);

    expect(objective.stage).toBe("retreat");
    expect(objective.targetPoint).toEqual({ x: refuge.x, y: refuge.y });
  });

  it("prioritizes rescue when an unselected colony member is stranded", () => {
    const state = createInitialState();
    const stranded = state.slimes.find((slime) => slime.id === "col-2")!;
    const refuge = state.domes.find((dome) => dome.built)!;
    stranded.selected = false;
    stranded.x = refuge.x + 20;
    stranded.y = refuge.y;
    stranded.energy = 0.2;

    const objective = getCampaignObjective(state);

    expect(objective.stage).toBe("retreat");
    expect(objective.targetPoint).toEqual({ x: refuge.x, y: refuge.y });
  });

  it("starts with a nearby mineral target and an achievable supply goal", () => {
    const state = createInitialState();
    state.slimes.find((slime) => slime.id === "wild-near-1")!.faction = "colony";
    const objective = getCampaignObjective(state);

    expect(objective.stage).toBe("mine");
    expect(objective.current).toBe(state.minerals);
    expect(objective.target).toBe(25);
    expect(objective.targetPoint).toEqual({ x: state.mineralVeins[0].x, y: state.mineralVeins[0].y });
    expect(state.explored[worldToFogIndex(objective.targetPoint!.x, objective.targetPoint!.y).index]).toBe(1);
  });

  it("asks the player to secure cargo instead of counting unbanked minerals as spendable", () => {
    const state = createInitialState();
    state.slimes.find((slime) => slime.id === "wild-near-1")!.faction = "colony";
    state.slimes.find((slime) => slime.selected)!.cargoMinerals = 17;

    const objective = getCampaignObjective(state);

    expect(objective.stage).toBe("deliver");
    expect(objective.current).toBe(state.minerals);
    expect(objective.target).toBe(25);
    expect(objective.targetLabel).toBe(state.domes.find((dome) => dome.built)!.name);
  });

  it("sends the player to scout the first biome after collecting enough minerals", () => {
    const state = createInitialState();
    state.minerals = 25;
    state.slimes.find((slime) => slime.id === "wild-near-1")!.faction = "colony";

    const objective = getCampaignObjective(state);
    const dome = state.domes.find((candidate) => candidate.biomeId === "ember")!;

    expect(objective.stage).toBe("explore-biome");
    expect(objective.targetPoint).toEqual({ x: dome.x, y: dome.y });
  });

  it("directs the player to recruit the native slime after revealing the first site", () => {
    const state = createInitialState();
    state.minerals = 25;
    const dome = state.domes.find((candidate) => candidate.biomeId === "ember")!;
    state.explored[worldToFogIndex(dome.x, dome.y).index] = 1;
    const wildFire = state.slimes.find((slime) => slime.id === "wild-fire-1")!;
    state.explored[worldToFogIndex(wildFire.x, wildFire.y).index] = 1;
    const nearbyFire = state.slimes.find((slime) => slime.id === "wild-near-1")!;
    nearbyFire.faction = "colony";
    nearbyFire.element = "neutral";

    const objective = getCampaignObjective(state);

    expect(objective.stage).toBe("recruit");
    expect(objective.targetPoint).toEqual({ x: wildFire.x, y: wildFire.y });
  });

  it("unlocks construction after a native slime joins the colony", () => {
    const state = createInitialState();
    state.minerals = 25;
    const dome = state.domes.find((candidate) => candidate.biomeId === "ember")!;
    state.explored[worldToFogIndex(dome.x, dome.y).index] = 1;
    const wildFire = state.slimes.find((slime) => slime.id === "wild-fire-1")!;
    wildFire.faction = "colony";
    state.slimes.filter((slime) => slime.faction === "colony").slice(0, 2).forEach((slime, index) => {
      slime.x = dome.x + index * 2;
      slime.y = dome.y;
    });

    const objective = getCampaignObjective(state);

    expect(objective.stage).toBe("build");
    expect(objective.targetPoint).toEqual({ x: dome.x, y: dome.y });
  });

  it("selects a different nearest outpost when the world layout changes", () => {
    const state = createInitialState();
    state.minerals = 25;
    const nearbySite = state.domes.find((candidate) => candidate.biomeId === "glow-caves")!;
    nearbySite.x = 4;
    nearbySite.y = 0;

    const objective = getCampaignObjective(state);

    expect(objective.stage).toBe("explore-biome");
    expect(objective.targetPoint).toEqual({ x: nearbySite.x, y: nearbySite.y });
  });
});