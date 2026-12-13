import { BIOME_ZONES } from "./gameConfig";
import type { GameState } from "./model";
import { getBiomeSettlementStatuses } from "./restoration";

export interface HabitatResearchStatus {
  biomeId: Exclude<GameState["domes"][number]["biomeId"], "meadow">;
  name: string;
  nativeRecorded: boolean;
  nativeSpeciesId: string | null;
  outpostEstablished: boolean;
}

export interface FieldResearchStatus {
  habitats: HabitatResearchStatus[];
  recordedHabitats: number;
  hasHybrid: boolean;
  complete: boolean;
}

export function getFieldResearchStatus(state: GameState): FieldResearchStatus {
  const settlements = getBiomeSettlementStatuses(state);
  const habitats = state.domes
    .filter((dome) => dome.biomeId !== "meadow")
    .map((dome) => {
      const biome = BIOME_ZONES.find((candidate) => candidate.id === dome.biomeId);
      if (!biome) return null;
      const nativeRecord = state.speciesRegistry.find((species) =>
        biome.nativeElements.includes(species.element) && species.habitats.includes(biome.name),
      );
      return {
        biomeId: dome.biomeId as Exclude<GameState["domes"][number]["biomeId"], "meadow">,
        name: biome.name,
        nativeRecorded: Boolean(nativeRecord),
        nativeSpeciesId: nativeRecord?.id ?? null,
        outpostEstablished: settlements.find((status) => status.biomeId === dome.biomeId)?.established ?? false,
      };
    })
    .filter((status): status is HabitatResearchStatus => status !== null);
  const recordedHabitats = habitats.filter((habitat) => habitat.nativeRecorded).length;
  const hasHybrid = state.speciesRegistry.some((species) =>
    species.parentSpeciesIds.length >= 2 && species.specimenIds.length > 0,
  );

  return {
    habitats,
    recordedHabitats,
    hasHybrid,
    complete: habitats.length > 0 &&
      habitats.every((habitat) => habitat.nativeRecorded && habitat.outpostEstablished) &&
      hasHybrid,
  };
}