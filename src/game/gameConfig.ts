import type { BiomeZone, SlimeConsistency, SlimeElement } from "./model";

export const WORLD_X_LIMIT = 140;
export const WORLD_Y_LIMIT = 105;
export const WORLD_CONTENT_SCALE = 1.35;

export const MEADOW_TREE_TRUNK_RADIUS = 0.75;
export const MEADOW_TREE_CROWN_RADIUS = 1.15;
export const MEADOW_TREES: readonly { x: number; y: number }[] = [
  { x: -9, y: -11 }, { x: -11, y: -18 }, { x: 11, y: -10 }, { x: -11, y: 1 }, { x: -8, y: 8 },
  { x: -3, y: 12 }, { x: 6, y: 12 }, { x: 18, y: -5 }, { x: -14, y: -14 }, { x: 12, y: 18 },
];

export const FOG_COLS = 78;
export const FOG_ROWS = 58;

export const MAX_SLIMES = 42;
export const MAX_PATCHES = 110;
export const MAX_DROPPED_FOOD = 16;
export const SLIME_CRITICAL_ENERGY = 0.45;

export const FEED_COST_NUTRIENTS = 6;
export const RECRUITMENT_BAIT_AMOUNT = 48;
export const RECRUITMENT_BAIT_CALM_SECONDS = 20;
export const RECRUITMENT_BAIT_APPROACH_RANGE = 12;
export const RECRUITMENT_BOND_RANGE = 6;
export const BREED_COST_NUTRIENTS = 15;
export const CROSS_COST_NUTRIENTS = 10;
export const DOME_BUILD_COST_MINERALS = 25;
export const DOME_SAFE_RADIUS = 10 * WORLD_CONTENT_SCALE;
export const DOME_RECOVERY_RATE = 0.12;
export const DOME_BUILD_CREW_SIZE = 2;
export const DOME_BUILD_CREW_RADIUS = 11;
export const SLIME_CARGO_MINERALS = 18;
export const EXPEDITION_ENERGY_DRAIN = 0.006;
export const SLIME_MIN_GROWTH_SCALE = 0.66;
export const SLIME_GROWTH_SCALE_RANGE = 0.68;
export const SLIME_GROWTH_RATE = 1 / 240;
export const SLIME_REPRODUCTIVE_ANIMATION_SECONDS = 1.4;

export const BASE_VISCOSITY: Readonly<Record<SlimeConsistency, number>> = {
  shield: 0.84,
  slippery: 0.34,
  gelatin: 0.62,
};

export const ELEMENT_LABELS: Readonly<Record<SlimeElement, string>> = {
  neutral: "Gelatina",
  fire: "Fuego",
  ice: "Hielo",
  glow: "Luz Fría",
  acid: "Ácido",
  magma: "Magma",
  flash: "Destello",
};

export const CONSISTENCY_LABELS: Readonly<Record<SlimeConsistency, string>> = {
  shield: "acorazado",
  slippery: "ágil",
  gelatin: "gelatinoso",
};

export const ELEMENT_COLORS: Readonly<Record<SlimeElement, number>> = {
  neutral: 0x62db8a,
  fire: 0xff5a1f,
  ice: 0x73dcff,
  glow: 0x2ff5ba,
  acid: 0xa7f52f,
  magma: 0xff3b0d,
  flash: 0xa970ff,
};

const BASE_BIOME_ZONES: readonly BiomeZone[] = [
  {
    id: "meadow",
    name: "Claro de la Biocúpola",
    x: 0,
    y: 0,
    radius: 24,
    baseTempC: 21,
    nativeElements: ["neutral"],
    hazard: "none",
    color: 0x71cc7c,
    groundColor: 0x4b6e41,
  },
  {
    id: "ember",
    name: "Caldera Volcánica",
    x: -62,
    y: -26,
    radius: 28,
    baseTempC: 54,
    nativeElements: ["fire", "magma"],
    hazard: "heat",
    color: 0xff6b2c,
    groundColor: 0x65463a,
  },
  {
    id: "frost",
    name: "Glaciar de Escarcha",
    x: 62,
    y: -30,
    radius: 28,
    baseTempC: -16,
    nativeElements: ["ice"],
    hazard: "cold",
    color: 0x8ce6ff,
    groundColor: 0xc2e2ee,
  },
  {
    id: "glow-caves",
    name: "Gruta Bioluminiscente",
    x: 58,
    y: 34,
    radius: 27,
    baseTempC: 15,
    nativeElements: ["glow", "flash"],
    hazard: "darkness",
    color: 0x34f5b8,
    groundColor: 0x1a282e,
  },
  {
    id: "swamp",
    name: "Pantano Ácido",
    x: -58,
    y: 34,
    radius: 27,
    baseTempC: 27,
    nativeElements: ["acid"],
    hazard: "acid",
    color: 0xa8f030,
    groundColor: 0x364428,
  },
];

export const BIOME_ZONES: readonly BiomeZone[] = BASE_BIOME_ZONES.map((biome) => ({
  ...biome,
  x: biome.x * WORLD_CONTENT_SCALE,
  y: biome.y * WORLD_CONTENT_SCALE,
  radius: biome.radius * WORLD_CONTENT_SCALE,
}));

// Diagonal winding river through the expanded world.
export function getRiverCenterX(y: number): number {
  const sourceY = y / WORLD_CONTENT_SCALE;
  return (Math.sin(sourceY * 0.065) * 12.5 + sourceY * 0.24 + 10) * WORLD_CONTENT_SCALE;
}

export const RIVER_HALF_WIDTH = 3.8 * WORLD_CONTENT_SCALE;

export function isInRiver(x: number, y: number): boolean {
  return Math.abs(x - getRiverCenterX(y)) < RIVER_HALF_WIDTH;
}

export function worldToFogIndex(x: number, y: number): { col: number; row: number; index: number } {
  const col = Math.max(0, Math.min(FOG_COLS - 1, Math.floor(((x + WORLD_X_LIMIT) / (WORLD_X_LIMIT * 2)) * FOG_COLS)));
  const row = Math.max(0, Math.min(FOG_ROWS - 1, Math.floor(((y + WORLD_Y_LIMIT) / (WORLD_Y_LIMIT * 2)) * FOG_ROWS)));
  return { col, row, index: row * FOG_COLS + col };
}
