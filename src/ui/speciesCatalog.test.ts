import { describe, expect, it } from "vitest";
import type { SlimeSpeciesRecord } from "../game/model";
import { filterSpeciesRecords } from "./speciesCatalog";

const acidSpecies: SlimeSpeciesRecord = {
  id: "acid-shield",
  element: "acid",
  consistency: "shield",
  genome: {
    mobility: 0.6,
    heatTolerance: 0.5,
    coldTolerance: 0.4,
    acidTolerance: 0.9,
    luminescence: 0.3,
  },
  specimenIds: ["acid-1"],
  habitats: ["Pantano Ácido"],
  parentSpeciesIds: [],
  generation: 2,
  firstObservedAt: 1,
};

const fireSpecies: SlimeSpeciesRecord = {
  ...acidSpecies,
  id: "fire-gelatin",
  element: "fire",
  genome: { ...acidSpecies.genome, acidTolerance: 0.1 },
  consistency: "gelatin",
  habitats: ["Caldera Volcánica"],
  generation: 1,
  firstObservedAt: 2,
};

describe("filterSpeciesRecords", () => {
  it("searches species by element and habitat without requiring accents", () => {
    expect(filterSpeciesRecords([acidSpecies, fireSpecies], "fuego", null)).toEqual([fireSpecies]);
    expect(filterSpeciesRecords([acidSpecies, fireSpecies], "pantano acido", null)).toEqual([acidSpecies]);
    expect(filterSpeciesRecords([acidSpecies, fireSpecies], "caldera volcanica", null)).toEqual([fireSpecies]);
  });

  it("searches distinctive genetic traits and applies the selected element filter", () => {
    expect(filterSpeciesRecords([acidSpecies, fireSpecies], "acidorresistente", "acid")).toEqual([acidSpecies]);
    expect(filterSpeciesRecords([acidSpecies, fireSpecies], "caldera", "acid")).toEqual([]);
  });

  it("returns all records for an empty query and no element filter", () => {
    expect(filterSpeciesRecords([acidSpecies, fireSpecies], "  ", null)).toEqual([acidSpecies, fireSpecies]);
  });
});