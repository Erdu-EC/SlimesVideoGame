import { BASE_VISCOSITY } from "./gameConfig";
import type { SlimeState } from "./model";

const CONSISTENCY_SOFTNESS: Readonly<Record<SlimeState["consistency"], number>> = {
  shield: 0.5,
  slippery: 0.82,
  gelatin: 1,
};

const CONSISTENCY_RESTITUTION: Readonly<Record<SlimeState["consistency"], number>> = {
  shield: 0.72,
  slippery: 0.28,
  gelatin: 0.62,
};

const THERMAL_STRESS_BASE = 0.0005;
const THERMAL_STRESS_MAX = 0.0035;
const THERMAL_STRESS_RANGE_C = 28;
const THERMAL_TOLERANCE_FACTOR = 0.8;

type ContactMaterial = Pick<SlimeState, "viscosity" | "solidification" | "liquefaction">;
type WaterMaterial = Pick<SlimeState, "consistency" | "viscosity" | "solidification" | "liquefaction">;
type ImpactMaterial = Pick<SlimeState, "consistency" | "viscosity" | "solidification" | "liquefaction">;

export function getSlimeThermalStress(slime: Pick<SlimeState, "genome" | "localTempC">): number {
  const { localTempC, genome } = slime;
  const isHot = localTempC > 38;
  const isCold = localTempC < 4;
  if (!isHot && !isCold) return 0;

  const tolerance = isHot ? genome.heatTolerance : genome.coldTolerance;
  const exposure = isHot ? localTempC - 38 : 4 - localTempC;
  const severity = clamp(exposure / THERMAL_STRESS_RANGE_C, 0, 1);
  return (THERMAL_STRESS_BASE + severity * THERMAL_STRESS_MAX)
    * (1 - clamp(tolerance, 0, 1) * THERMAL_TOLERANCE_FACTOR);
}

export function getSlimeRestitution(slime: ImpactMaterial): number {
  return clamp(
    CONSISTENCY_RESTITUTION[slime.consistency]
      * (1 - clamp(slime.viscosity, 0.06, 1) * 0.3)
      * (1 + clamp(slime.solidification, 0, 1) * 0.35 - clamp(slime.liquefaction, 0, 1) * 0.45),
    0.05,
    0.9,
  );
}

export function getSlimeWaterBuoyancy(
  slime: Pick<SlimeState, "element" | "localTempC" | "solidification" | "liquefaction">,
): number {
  const coldness = clamp((18 - slime.localTempC) / 36, 0, 1);
  return clamp(
    0.7 + coldness * 0.1 + (slime.element === "ice" ? 0.16 : 0)
      + slime.liquefaction * 0.08 - slime.solidification * 0.15,
    0.5,
    1,
  );
}

export function getSlimeCurrentResponse(slime: WaterMaterial): number {
  const consistencyResponse = slime.consistency === "shield" ? 0.32 : slime.consistency === "slippery" ? 1.15 : 0.78;
  return clamp(
    getSlimeFluidity(slime)
      * consistencyResponse
      * (1 + slime.liquefaction * 0.4 - slime.solidification * 0.25),
    0.08,
    1.3,
  );
}

export function getSlimeViscosity(
  slime: Pick<SlimeState, "consistency" | "genome" | "localTempC" | "solidification" | "liquefaction">,
): number {
  const mobility = clamp(slime.genome.mobility, 0, 1);
  return clamp(
    BASE_VISCOSITY[slime.consistency]
      - (slime.localTempC - 21) * 0.01
      - (mobility - 0.5) * 0.22
      + slime.solidification * 0.4
      - slime.liquefaction * 0.32,
    0.06,
    1,
  );
}

export function getSlimeFluidity(slime: ContactMaterial): number {
  return clamp(
    1 - clamp(slime.viscosity, 0.06, 1) * 0.55
      - clamp(slime.solidification, 0, 1) * 0.24
      + clamp(slime.liquefaction, 0, 1) * 0.35,
    0.08,
    1.15,
  );
}

export function getSlimeSoftness(
  slime: Pick<SlimeState, "consistency" | "genome" | "solidification" | "liquefaction">,
): number {
  return clamp(
    CONSISTENCY_SOFTNESS[slime.consistency]
      * (0.72 + clamp(slime.genome.mobility, 0, 1) * 0.28)
      * (1 - clamp(slime.solidification, 0, 1) * 0.72)
      * (1 + clamp(slime.liquefaction, 0, 1) * 0.18),
    0.08,
    1.15,
  );
}

export function getSlimeContactFriction(a: ContactMaterial, b: ContactMaterial): number {
  const viscosity = (clamp(a.viscosity, 0.06, 1) + clamp(b.viscosity, 0.06, 1)) * 0.5;
  const solidification = (clamp(a.solidification, 0, 1) + clamp(b.solidification, 0, 1)) * 0.5;
  const liquefaction = (clamp(a.liquefaction, 0, 1) + clamp(b.liquefaction, 0, 1)) * 0.5;
  return clamp(viscosity * 0.28 + solidification * 0.12 - liquefaction * 0.1, 0.02, 0.42);
}

function clamp(value: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, value));
}