import { describe, expect, it } from "vitest";
import { BIOME_ZONES, DOME_SAFE_RADIUS, worldToFogIndex } from "./gameConfig";
import { createInitialState } from "./simulation";
import { getCampaignObjective } from "./objectives";
import { getBiomeSettlementStatuses } from "./restoration";

describe("opening campaign objective", () => {
  it("starts with a nearby native specimen to recruit before entering a hostile habitat", () => {
    const state = createInitialState();
    const wildFire = state.slimes.find((slime) => slime.id === "wild-near-1")!;
    const objective = getCampaignObjective(state);

    expect(state.explored[worldToFogIndex(wildFire.x, wildFire.y).index]).toBe(1);
    expect(objective.stage).toBe("recruit");
    expect(objective.targetPoint).toEqual({ x: wildFire.x, y: wildFire.y });
    expect(objective.guidance).toContain("aproximarte sin entrar en su alcance");
    expect(objective.guidance).toContain("pulsa 2");
    expect(objective.guidance).toContain("vuelve a hacer clic derecho");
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

  it("keeps the explicitly approached wild as the objective when another same-element wild is closer", () => {
    const state = createInitialState();
    const approached = state.slimes.find((slime) => slime.id === "wild-near-1")!;
    const closer = state.slimes.find((slime) => slime.id === "wild-fire-1")!;
    state.recruitmentTargetId = approached.id;
    state.explored[worldToFogIndex(approached.x, approached.y).index] = 1;
    state.explored[worldToFogIndex(closer.x, closer.y).index] = 1;

    const objective = getCampaignObjective(state);

    expect(objective.stage).toBe("recruit");
    expect(objective.targetPoint).toEqual({ x: approached.x, y: approached.y });
  });

  it("keeps the baited native as the objective when another same-element wild is closer to its outpost", () => {
    const state = createInitialState();
    const baited = state.slimes.find((slime) => slime.id === "wild-near-1")!;
    const nearby = state.slimes.find((slime) => slime.id === "wild-fire-1")!;
    state.explored[worldToFogIndex(baited.x, baited.y).index] = 1;
    state.explored[worldToFogIndex(nearby.x, nearby.y).index] = 1;
    baited.baitCalmRemaining = 6;

    const objective = getCampaignObjective(state);

    expect(objective.stage).toBe("recruit");
    expect(objective.targetPoint).toEqual({ x: baited.x, y: baited.y });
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

  it("continues the campaign while an exhausted slime is already returning home", () => {
    const state = createInitialState();
    const recruit = state.slimes.find((slime) => slime.id === "wild-near-1")!;
    const refuge = state.domes.find((dome) => dome.built)!;
    recruit.faction = "colony";
    recruit.energy = 0.3;
    recruit.x = refuge.x + 20;
    recruit.y = refuge.y;
    recruit.order = "return-home";
    recruit.orderTargetId = refuge.id;

    expect(getCampaignObjective(state).stage).toBe("mine");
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
    const siteFogIndex = worldToFogIndex(dome.x, dome.y).index;
    state.explored[siteFogIndex] = 0;
    const wildFire = state.slimes.find((slime) => slime.id === "wild-fire-1")!;
    wildFire.faction = "colony";
    state.slimes.filter((slime) => slime.faction === "colony").slice(0, 2).forEach((slime, index) => {
      slime.x = dome.x + index * 2;
      slime.y = dome.y;
    });

    const objective = getCampaignObjective(state);

    expect(objective.stage).toBe("build");
    expect(state.explored[siteFogIndex]).toBe(0);
    expect(objective.targetPoint).toEqual({ x: dome.x, y: dome.y });
  });

  it("keeps an affordable outpost build objective when the gathered crew is low on energy", () => {
    const state = createInitialState();
    state.minerals = 25;
    const dome = state.domes.find((candidate) => candidate.biomeId === "ember")!;
    state.explored[worldToFogIndex(dome.x, dome.y).index] = 1;
    const tiredScout = state.slimes.find((slime) => slime.id === "col-1")!;
    tiredScout.x = dome.x;
    tiredScout.y = dome.y;
    tiredScout.energy = 0.3;
    const fire = state.slimes.find((slime) => slime.id === "wild-fire-1")!;
    fire.faction = "colony";
    fire.x = dome.x + 2;
    fire.y = dome.y;

    expect(getCampaignObjective(state).stage).toBe("build");
  });

  it("counts a crew standing near the visible edge of a plaza ring", () => {
    const state = createInitialState();
    state.minerals = 25;
    const dome = state.domes.find((candidate) => candidate.biomeId === "ember")!;
    state.explored[worldToFogIndex(dome.x, dome.y).index] = 1;
    const fire = state.slimes.find((slime) => slime.id === "wild-fire-1")!;
    fire.faction = "colony";
    const crew = state.slimes.filter((slime) => slime.faction === "colony").slice(0, 2);
    crew[0].x = dome.x + 9.5;
    crew[1].x = dome.x + 10.5;
    crew.forEach((slime) => { slime.y = dome.y; });

    expect(getCampaignObjective(state).stage).toBe("build");
  });

  it("explains how to bring a recruited native into its built biome outpost", () => {
    const state = createInitialState();
    const dome = state.domes.find((candidate) => candidate.biomeId === "ember")!;
    dome.built = true;
    dome.buildProgress = 1;
    state.explored[worldToFogIndex(dome.x, dome.y).index] = 1;
    const fire = state.slimes.find((slime) => slime.id === "wild-fire-1")!;
    fire.faction = "colony";
    fire.x = dome.x + DOME_SAFE_RADIUS + 2;
    fire.y = dome.y;

    const objective = getCampaignObjective(state);

    expect(objective.stage).toBe("escort");
    expect(objective.guidance.toLowerCase()).toContain("haz clic derecho");
    expect(objective.guidance).toContain(dome.name);
    expect(objective.guidance).toContain("más cercano");
  });

  it("keeps an established biome adapted after its native slime leaves on an expedition", () => {
    const state = createInitialState();
    const dome = state.domes.find((candidate) => candidate.biomeId === "ember")!;
    dome.built = true;
    dome.buildProgress = 1;
    state.establishedBiomes.push("ember");
    state.explored[worldToFogIndex(dome.x, dome.y).index] = 1;
    const fire = state.slimes.find((slime) => slime.id === "wild-fire-1")!;
    fire.faction = "colony";
    fire.x = dome.x + DOME_SAFE_RADIUS + 20;
    fire.y = dome.y;

    const status = getBiomeSettlementStatuses(state).find((candidate) => candidate.biomeId === "ember")!;

    expect(status.adaptedColony).toBe(true);
    expect(status.established).toBe(true);
    expect(getCampaignObjective(state).stage).not.toBe("escort");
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

  it("mines from a vein near the active outpost instead of backtracking to the central refuge", () => {
    const state = createInitialState();
    const ember = state.domes.find((candidate) => candidate.biomeId === "ember")!;
    const fireRecord = state.speciesRegistry.find((species) => species.element === "fire")!;
    ember.built = true;
    ember.buildProgress = 1;
    fireRecord.habitats = [...fireRecord.habitats, BIOME_ZONES.find((biome) => biome.id === "ember")!.name];
    state.establishedBiomes.push("ember");
    state.minerals = 0;
    const fire = state.slimes.find((slime) => slime.id === "wild-fire-1")!;
    fire.faction = "colony";
    const acid = state.slimes.find((slime) => slime.id === "wild-acid-1")!;
    acid.faction = "colony";
    state.slimes.filter((slime) => slime.faction === "colony").forEach((slime) => {
      slime.x = ember.x;
      slime.y = ember.y;
      slime.selected = true;
    });

    const objective = getCampaignObjective(state);

    expect(objective.stage).toBe("mine");
    expect(objective.targetLabel).toBe("Veta de Obsidiana");
  });
});