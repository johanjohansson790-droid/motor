import { describe, expect, it } from 'vitest';
import {
  DEFAULT_AMBIENT,
  evaluateOperatingPoint,
  REFERENCE_ENGINES,
  runWotSweep,
  type EngineConfig,
  type FuelType,
} from '../../src/sim';

describe('Phase 2/4 Multi-Fuel Combustion Models (Diesel, HPDI LNG, Gasoline, E85, CNG, Hydrogen)', () => {
  const baseSi: EngineConfig = {
    ...REFERENCE_ENGINES[0]!, // 9.36 L I6 base
    id: 'test-si',
    name: 'Test SI I6',
    boreM: 0.105,
    strokeM: 0.115,
    conRodLengthM: 0.195,
    compressionRatio: 10.5,
    blockMaterial: 'aluminum',
    headMaterial: 'aluminum',
    pistonMaterial: 'forged_aluminum',
    fuelType: 'gasoline',
    injectionPressurePa: 15e6,
    injectionTimingDegBTDC: 18,
    maxFuelPerCycleKg: 140e-6,
    minLambda: 0.90,
    aspiration: 'single_turbo',
    targetBoostPa: 1.0e5,
    intercoolerEfficiency: 0.80,
    idleRpm: 750,
    governedPeakPowerRpm: 4500,
    redlineRpm: 5400,
  };

  it('strictly obeys First-Law energy balance (< 1e-6) across all 6 fuels', () => {
    const fuels: FuelType[] = ['diesel', 'lng_dual_fuel', 'gasoline', 'ethanol_e85', 'cng', 'hydrogen'];
    for (const fuelType of fuels) {
      const cfg: EngineConfig =
        fuelType === 'diesel' || fuelType === 'lng_dual_fuel'
          ? { ...REFERENCE_ENGINES[2]!, fuelType, pilotFuelEnergyShare: fuelType === 'lng_dual_fuel' ? 0.08 : 0 }
          : fuelType === 'hydrogen'
            ? { ...REFERENCE_ENGINES[7]! }
            : { ...baseSi, fuelType };

      const sweep = runWotSweep(cfg, DEFAULT_AMBIENT, 200);
      expect(sweep.peakPower.powerW).toBeGreaterThan(80_000);
      for (const pt of sweep.points) {
        if (pt.energyBalance.fuelPowerW > 0 && pt.brakePowerW >= 0) {
          expect(pt.energyBalance.relativeError).toBeLessThan(1e-6);
          expect(pt.brakeThermalEfficiency).toBeLessThan(0.56);
        }
      }
    }
  });

  it('gives E85 stronger evaporative charge cooling, lower knock, and higher fuel mass flow than Gasoline', () => {
    const highBoostGas: EngineConfig = {
      ...baseSi,
      fuelType: 'gasoline',
      compressionRatio: 11.2,
      targetBoostPa: 1.35e5,
      injectionTimingDegBTDC: 22,
    };
    const highBoostE85: EngineConfig = {
      ...highBoostGas,
      fuelType: 'ethanol_e85',
    };

    const opGas = evaluateOperatingPoint(highBoostGas, 3000, 1.0);
    const opE85 = evaluateOperatingPoint(highBoostE85, 3000, 1.0);

    // E85 latent heat (~841 kJ/kg) cools intake air noticeably more than gasoline (~350 kJ/kg)
    expect(opE85.intakeTempK).toBeLessThan(opGas.intakeTempK - 5);
    // Higher octane + cooler intake gives E85 dramatically better knock resistance
    expect(opE85.knockIndex).toBeLessThan(opGas.knockIndex * 0.8);
    // Stoichiometric AFR 9.8 vs 14.7 means E85 consumes substantially more fuel mass flow
    expect(opE85.fuelMassFlowKgS).toBeGreaterThan(opGas.fuelMassFlowKgS * 1.35);
  });

  it('models gaseous port displacement for CNG and high octane tolerance at CR 13:1', () => {
    const gasOp = evaluateOperatingPoint({ ...baseSi, fuelType: 'gasoline', compressionRatio: 10.5 }, 3000, 1.0);
    const cngOp = evaluateOperatingPoint({ ...baseSi, fuelType: 'cng', compressionRatio: 13.0, injectionTimingDegBTDC: 20 }, 3000, 1.0);

    // Port-injected gaseous CNG displaces ~9% air -> lower volumetric efficiency than liquid gasoline
    expect(cngOp.volumetricEfficiency).toBeLessThan(gasOp.volumetricEfficiency - 0.05);
    // 120 RON CNG stays knock-free even at CR 13.0:1 under 1.0 bar boost!
    expect(cngOp.knockIndex).toBeLessThan(0.95);
  });

  it('models real throttle-plate pumping loss (higher PMEP at part load) on SI Gasoline vs unthrottled CI Diesel', () => {
    const dieselPart = evaluateOperatingPoint(REFERENCE_ENGINES[0]!, 1500, 0.25);
    const gasPart = evaluateOperatingPoint({ ...baseSi, aspiration: 'naturally_aspirated', targetBoostPa: 0 }, 1500, 0.25);

    // Throttled SI pulls intake vacuum -> substantially higher part-load PMEP than unthrottled CI diesel!
    expect(gasPart.intakePressurePa).toBeLessThan(75_000);
    expect(gasPart.pmepPa).toBeGreaterThan(dieselPart.pmepPa + 20_000);
  });
});
