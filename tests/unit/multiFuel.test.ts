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

  it('models fuel-specific cold-wall vaporization & enrichment at -15 C (E85 > Gasoline > CNG/H2) within First-Law < 1e-6', () => {
    const coldAmbient = { pressurePa: 101_325, temperatureK: 258.15 };
    const coldThermal = {
      blockTempK: 258.15,
      headTempK: 258.15,
      pistonTempK: 258.15,
      oilTempK: 258.15,
      coolantTempK: 258.15,
      turboHousingTempK: 258.15,
      exhaustSystemTempK: 258.15,
      chargeAirTempK: 258.15,
      exhaustManifoldTempK: 258.15,
      oilPressurePa: 5.0e5,
      oilViscosityFmepFactor: 1.58,
    };
    const warmThermal = {
      ...coldThermal,
      blockTempK: 363.15,
      headTempK: 373.15,
      pistonTempK: 495.15,
      oilTempK: 363.15,
      coolantTempK: 358.15,
      chargeAirTempK: 258.15,
      oilViscosityFmepFactor: 1.0,
    };

    const e85Cfg: EngineConfig = { ...baseSi, fuelType: 'ethanol_e85' };
    const gasCfg: EngineConfig = { ...baseSi, fuelType: 'gasoline' };
    const cngCfg: EngineConfig = { ...baseSi, fuelType: 'cng', compressionRatio: 12.5 };
    const h2Cfg = REFERENCE_ENGINES[7]!;

    const ratioFuel = (cfg: EngineConfig) => {
      const cold = evaluateOperatingPoint(cfg, 1400, 0.5, coldAmbient, undefined, {
        thermalNodes: coldThermal,
        oilViscosityFmepFactor: coldThermal.oilViscosityFmepFactor,
      });
      const warm = evaluateOperatingPoint(cfg, 1400, 0.5, coldAmbient, undefined, {
        thermalNodes: warmThermal,
        oilViscosityFmepFactor: warmThermal.oilViscosityFmepFactor,
      });
      expect(cold.energyBalance.relativeError).toBeLessThan(1e-6);
      expect(warm.energyBalance.relativeError).toBeLessThan(1e-6);
      return {
        enrichmentRatio: cold.fuelMassPerCylKg / warm.fuelMassPerCylKg,
        combDrop: warm.combustionEfficiency - cold.combustionEfficiency,
      };
    };

    const rE85 = ratioFuel(e85Cfg);
    const rGas = ratioFuel(gasCfg);
    const rCng = ratioFuel(cngCfg);
    const rH2 = ratioFuel(h2Cfg);

    // E85 cold-wall enrichment & vaporization penalty exceed Gasoline, which exceeds gaseous CNG / H2
    expect(rE85.enrichmentRatio).toBeGreaterThan(rGas.enrichmentRatio + 0.08);
    expect(rGas.enrichmentRatio).toBeGreaterThan(rCng.enrichmentRatio + 0.10);
    expect(rCng.enrichmentRatio).toBeCloseTo(1.0, 2);
    expect(rH2.enrichmentRatio).toBeCloseTo(1.0, 2);
    expect(rE85.combDrop).toBeGreaterThan(rGas.combDrop);
    expect(rH2.combDrop).toBeCloseTo(0, 3);
  });

  it('couples hot piston crown temperatures into SI knock & Hydrogen surface pre-ignition and enforces HPDI light-load pilot floor', () => {
    const h13 = REFERENCE_ENGINES[7]!;
    const normalThermal = {
      blockTempK: 365,
      headTempK: 385,
      pistonTempK: 510, // ~237 C normal
      oilTempK: 370,
      coolantTempK: 360,
      turboHousingTempK: 720,
      exhaustSystemTempK: 760,
      chargeAirTempK: 325,
      exhaustManifoldTempK: 760,
      oilPressurePa: 4.5e5,
      oilViscosityFmepFactor: 1.0,
    };
    const hotPistonThermal = {
      ...normalThermal,
      pistonTempK: 645, // ~372 C severely overheated piston crown
    };

    const h2Cool = evaluateOperatingPoint(h13, 1400, 1.0, DEFAULT_AMBIENT, undefined, {
      thermalNodes: normalThermal,
    });
    const h2Hot = evaluateOperatingPoint(h13, 1400, 1.0, DEFAULT_AMBIENT, undefined, {
      thermalNodes: hotPistonThermal,
    });
    expect(h2Hot.knockIndex).toBeGreaterThan(h2Cool.knockIndex * 1.4);
    expect(h2Hot.knockIndex).toBeGreaterThanOrEqual(1.0);

    // HPDI LNG light-load pilot floor: specific CO2/kg-fuel rises at light load as diesel pilot share increases
    const g13 = REFERENCE_ENGINES[6]!;
    const wotLng = evaluateOperatingPoint(g13, 1400, 1.0, DEFAULT_AMBIENT);
    const lightLng = evaluateOperatingPoint(g13, 1400, 0.15, DEFAULT_AMBIENT);
    const co2PerKgWot = wotLng.co2MassFlowKgS / wotLng.fuelMassFlowKgS;
    const co2PerKgLight = lightLng.co2MassFlowKgS / lightLng.fuelMassFlowKgS;
    expect(co2PerKgLight).toBeGreaterThan(co2PerKgWot + 0.04);
    expect(lightLng.energyBalance.relativeError).toBeLessThan(1e-6);
  });
});
