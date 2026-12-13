import { BASE_VISCOSITY } from "./gameConfig";
import type { SlimeState } from "./model";

const CONSISTENCY_SOFTNESS: Readonly<Record<SlimeState["consistency"], number>> = {
  shield: 0.5,
  slippery: 0.82,
  gelatin: 1,
};

type ContactMaterial = Pick<SlimeState, "viscosity" | "solidification" | "liquefaction">;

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