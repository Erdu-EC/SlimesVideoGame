import { describe, expect, it } from "vitest";
import type { SlimeState } from "./model";
import {
  getSlimeContactFriction,
  getSlimeCurrentResponse,
  getSlimeFluidity,
  getSlimeRestitution,
  getSlimeSoftness,
  getSlimeThermalStress,
  getSlimeViscosity,
  getSlimeWaterBuoyancy,
} from "./slimePhysics";

const material = (overrides: Partial<Pick<SlimeState, "consistency" | "localTempC" | "solidification" | "liquefaction" | "viscosity" | "genome">> = {}) => ({
  element: "neutral" as const,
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

  it("scales thermal stress with exposure severity and inherited tolerance", () => {
    const warm = material({ localTempC: 40 });
    const hot = material({ localTempC: 54 });
    const heatResistant = material({
      localTempC: 54,
      genome: { ...material().genome, heatTolerance: 0.9 },
    });
    const cold = material({ localTempC: 3 });
    const frozen = material({ localTempC: -16 });
    const coldResistant = material({
      localTempC: -16,
      genome: { ...material().genome, coldTolerance: 0.9 },
    });

    expect(getSlimeThermalStress(material())).toBe(0);
    expect(getSlimeThermalStress(warm)).toBeLessThan(getSlimeThermalStress(hot));
    expect(getSlimeThermalStress(heatResistant)).toBeLessThan(getSlimeThermalStress(hot));
    expect(getSlimeThermalStress(cold)).toBeLessThan(getSlimeThermalStress(frozen));
    expect(getSlimeThermalStress(coldResistant)).toBeLessThan(getSlimeThermalStress(frozen));
    expect(getSlimeThermalStress(material({
      localTempC: 54,
      genome: { ...material().genome, heatTolerance: 0.28 },
    }))).toBeLessThanOrEqual(0.0022);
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

  it("damps rebound in viscous or liquefied material and restores it when solidified", () => {
    const gelatin = material();
    const solid = { ...gelatin, solidification: 0.8 };
    const liquid = { ...gelatin, liquefaction: 0.8 };

    expect(getSlimeRestitution(solid)).toBeGreaterThan(getSlimeRestitution(gelatin));
    expect(getSlimeRestitution(liquid)).toBeLessThan(getSlimeRestitution(gelatin));
    expect(getSlimeRestitution({ ...gelatin, viscosity: 0.9 }))
      .toBeLessThan(getSlimeRestitution({ ...gelatin, viscosity: 0.2 }));
  });

  it("keeps ordinary slimes buoyant and gives cold slimes extra lift", () => {
    const ordinary = material();
    const cold = { ...ordinary, element: "ice" as const, localTempC: -8 };

    expect(getSlimeWaterBuoyancy(ordinary)).toBeGreaterThan(0.5);
    expect(getSlimeWaterBuoyancy(cold)).toBeGreaterThan(getSlimeWaterBuoyancy(ordinary));
  });

  it("lets slippery slimes respond more strongly to river currents than shielded slimes", () => {
    const slippery = { ...material({ consistency: "slippery" }), consistency: "slippery" as const };
    const shield = { ...material({ consistency: "shield" }), consistency: "shield" as const };

    expect(getSlimeCurrentResponse(slippery)).toBeGreaterThan(getSlimeCurrentResponse(shield));
  });
});