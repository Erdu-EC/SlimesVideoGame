import { describe, expect, it } from "vitest";
import type { SlimeState } from "./model";
import { getSlimeContactFriction, getSlimeFluidity, getSlimeSoftness, getSlimeViscosity } from "./slimePhysics";

const material = (overrides: Partial<Pick<SlimeState, "consistency" | "localTempC" | "solidification" | "liquefaction" | "viscosity" | "genome">> = {}) => ({
  consistency: "gelatin" as const,
  localTempC: 21,
  solidification: 0,
  liquefaction: 0,
  viscosity: 0.62,
  genome: {
    mobility: 0.5,
    heatTolerance: 0.5,
    coldTolerance: 0.5,
    acidTolerance: 0.5,
    luminescence: 0.5,
  },
  ...overrides,
});

describe("slime physical properties", () => {
  it("adjusts viscosity for individual mobility and local temperature", () => {
    const slow = material({ genome: { ...material().genome, mobility: 0.1 } });
    const agile = material({ genome: { ...material().genome, mobility: 0.9 } });

    expect(getSlimeViscosity(agile)).toBeLessThan(getSlimeViscosity(slow));
    expect(getSlimeViscosity({ ...agile, localTempC: -10 })).toBeGreaterThan(getSlimeViscosity(agile));
    expect(getSlimeViscosity({ ...agile, localTempC: 50 })).toBeLessThan(getSlimeViscosity(agile));
  });

  it("makes liquefied slime flow more and solidified slime deform less", () => {
    const fluid = material({ liquefaction: 0.8 });
    const hardened = material({ solidification: 0.8 });

    expect(getSlimeFluidity(fluid)).toBeGreaterThan(getSlimeFluidity(material()));
    expect(getSlimeSoftness(hardened)).toBeLessThan(getSlimeSoftness(material()));
  });

  it("gives gelatinous and mobile individuals a softer response than shielded ones", () => {
    const gelatin = material({ genome: { ...material().genome, mobility: 0.9 } });
    const shield = material({ consistency: "shield", genome: { ...material().genome, mobility: 0.9 } });

    expect(getSlimeSoftness(gelatin)).toBeGreaterThan(getSlimeSoftness(shield));
  });

  it("dampens contact sliding according to viscosity and solidification", () => {
    const sticky = { viscosity: 0.9, solidification: 0.5, liquefaction: 0 };
    const fluid = { viscosity: 0.2, solidification: 0, liquefaction: 0.6 };

    expect(getSlimeContactFriction(sticky, sticky)).toBeGreaterThan(getSlimeContactFriction(fluid, fluid));
  });
});