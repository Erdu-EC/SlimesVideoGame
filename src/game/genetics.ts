import type { SlimeConsistency, SlimeElement, SlimeGenome } from "./model";

const GENOME_KEYS: readonly (keyof SlimeGenome)[] = [
  "mobility",
  "heatTolerance",
  "coldTolerance",
  "acidTolerance",
  "luminescence",
];

export function createBaseGenome(element: SlimeElement, consistency: SlimeConsistency): SlimeGenome {
  return {
    mobility: consistency === "slippery" ? 0.82 : consistency === "shield" ? 0.36 : 0.56,
    heatTolerance: element === "fire" || element === "magma" ? 0.9 : 0.28,
    coldTolerance: element === "ice" ? 0.9 : 0.28,
    acidTolerance: element === "acid" ? 0.9 : 0.32,
    luminescence: element === "glow" || element === "flash" ? 0.92 : 0.18,
  };
}

export function mixGenomes(first: SlimeGenome, second: SlimeGenome, seed: number): SlimeGenome {
  const mixed = {} as SlimeGenome;
  GENOME_KEYS.forEach((key, index) => {
    const average = (first[key] + second[key]) / 2;
    mixed[key] = clamp(average + (random01(seed, index) - 0.5) * 0.16, 0, 1);
  });
  return mixed;
}

export function getSpeciesId(element: SlimeElement, consistency: SlimeConsistency, genome: SlimeGenome): string {
  const signature = GENOME_KEYS.map((key) => Math.round(genome[key] * 100).toString().padStart(2, "0")).join("");
  return `${element}-${consistency}-${signature}`;
}

export function getGenomeTraits(genome: SlimeGenome): string[] {
  const traits: string[] = [];
  if (genome.mobility >= 0.72) traits.push("Ágil");
  else if (genome.mobility <= 0.38) traits.push("Robusto");
  if (genome.heatTolerance >= 0.7) traits.push("Termorresistente");
  if (genome.coldTolerance >= 0.7) traits.push("Criorresistente");
  if (genome.acidTolerance >= 0.7) traits.push("Acidorresistente");
  if (genome.luminescence >= 0.68) traits.push("Bioluminiscente");
  return traits.length > 0 ? traits : ["Generalista"];
}

function random01(seed: number, salt: number): number {
  let value = (Math.trunc(seed) + 1 + Math.imul(salt + 1, 0x9e3779b1)) >>> 0;
  value ^= value >>> 16;
  value = Math.imul(value, 0x7feb352d);
  value ^= value >>> 15;
  value = Math.imul(value, 0x846ca68b);
  value ^= value >>> 16;
  return (value >>> 0) / 0xffffffff;
}

function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value));
}