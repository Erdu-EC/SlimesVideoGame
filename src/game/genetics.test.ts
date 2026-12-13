import { describe, expect, it } from "vitest";
import { createBaseGenome, getSpeciesId, getGenomeTraits, mixGenomes } from "./genetics";

describe("heritable slime genomes", () => {
  it("creates deterministic, bounded mutations with distinct species signatures", () => {
    const parentA = createBaseGenome("fire", "gelatin");
    const parentB = createBaseGenome("neutral", "shield");
    const first = mixGenomes(parentA, parentB, 147);

    expect(mixGenomes(parentA, parentB, 147)).toEqual(first);
    for (const value of Object.values(first)) expect(value).toBeGreaterThanOrEqual(0);
    for (const value of Object.values(first)) expect(value).toBeLessThanOrEqual(1);
    expect(getSpeciesId("fire", "gelatin", first)).not.toBe(getSpeciesId("fire", "gelatin", parentA));
    expect(getGenomeTraits(first).length).toBeGreaterThan(0);
  });

  it("produces a large range of reproducible variants from the same parents", () => {
    const parent = createBaseGenome("neutral", "gelatin");
    const species = new Set(
      Array.from({ length: 256 }, (_, seed) => getSpeciesId("neutral", "gelatin", mixGenomes(parent, parent, seed))),
    );

    expect(species.size).toBeGreaterThan(200);
  });
});