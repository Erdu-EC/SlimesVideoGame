import { describe, expect, it } from "vitest";
import { BIOME_ZONES } from "./gameConfig";
import { createInitialState } from "./simulation";
import { getFieldResearchStatus } from "./research";

describe("field atlas completion", () => {
  it("requires native records, sustainable outposts and a two-parent hybrid", () => {
    const state = createInitialState();
    expect(getFieldResearchStatus(state).complete).toBe(false);

    const nativeSpeciesIds: string[] = [];
    for (const dome of state.domes.filter((candidate) => candidate.biomeId !== "meadow")) {
      const biome = BIOME_ZONES.find((candidate) => candidate.id === dome.biomeId)!;
      const native = state.slimes.find((slime) =>
        slime.faction === "wild" && biome.nativeElements.includes(slime.element),
      )!;
      dome.built = true;
      native.faction = "colony";
      native.x = dome.x + 2;
      native.y = dome.y;
      native.homeX = native.x;
      native.homeY = native.y;
      state.foodNodes.push({
        id: `test-food-${dome.id}`,
        kind: "nectar",
        x: dome.x + 6,
        y: dome.y,
        amount: 20,
        maxAmount: 20,
        regrows: true,
      });
      const speciesId = `native-${dome.biomeId}`;
      nativeSpeciesIds.push(speciesId);
      state.speciesRegistry.push({
        id: speciesId,
        element: native.element,
        consistency: native.consistency,
        genome: { ...native.genome },
        specimenIds: [native.id],
        habitats: [biome.name],
        parentSpeciesIds: [],
        generation: 1,
        firstObservedAt: 0,
      });
    }

    expect(getFieldResearchStatus(state).complete).toBe(false);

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

    expect(getFieldResearchStatus(state).complete).toBe(true);
  });
});