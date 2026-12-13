import { BIOME_ZONES, DOME_SAFE_RADIUS } from "./gameConfig";
import type { BiomeId, GameState, SlimeElement } from "./model";

export const SETTLEMENT_BIOME_IDS: readonly Exclude<BiomeId, "meadow">[] = BIOME_ZONES
  .filter((biome) => biome.id !== "meadow")
  .map((biome) => biome.id) as Exclude<BiomeId, "meadow">[];

export type SettlementBiomeId = (typeof SETTLEMENT_BIOME_IDS)[number];

export const BIOME_NATIVE_ELEMENTS: Readonly<Record<SettlementBiomeId, readonly SlimeElement[]>> =
  Object.fromEntries(
    BIOME_ZONES
      .filter((biome) => biome.id !== "meadow")
      .map((biome) => [biome.id, biome.nativeElements]),
  ) as Record<SettlementBiomeId, readonly SlimeElement[]>;

export interface BiomeSettlementStatus {
  biomeId: SettlementBiomeId;
  name: string;
  domeBuilt: boolean;
  adaptedColony: boolean;
  regenerativeFood: boolean;
  established: boolean;
}

export function getBiomeSettlementStatuses(state: GameState): BiomeSettlementStatus[] {
  return state.domes
    .filter((dome) => dome.biomeId !== "meadow")
    .map((dome) => {
      const biome = BIOME_ZONES.find((zone) => zone.id === dome.biomeId);
      if (!biome) return null;
      const permanentlyEstablished = state.establishedBiomes.includes(dome.biomeId as SettlementBiomeId);
      const adaptedColony = permanentlyEstablished || state.slimes.some((slime) =>
        slime.faction === "colony" &&
        biome.nativeElements.includes(slime.element) &&
        Math.hypot(slime.x - dome.x, slime.y - dome.y) <= DOME_SAFE_RADIUS,
      );
      const foodRange = Math.max(DOME_SAFE_RADIUS * 1.6, biome.radius * 0.55);
      const regenerativeFood = state.foodNodes.some((food) =>
        food.regrows &&
        food.amount > 0 &&
        Math.hypot(food.x - dome.x, food.y - dome.y) <= foodRange,
      );

      return {
        biomeId: dome.biomeId as SettlementBiomeId,
        name: biome.name,
        domeBuilt: dome.built,
        adaptedColony,
        regenerativeFood,
        established: permanentlyEstablished || dome.built && adaptedColony && regenerativeFood,
      };
    })
    .filter((status): status is BiomeSettlementStatus => status !== null);
}