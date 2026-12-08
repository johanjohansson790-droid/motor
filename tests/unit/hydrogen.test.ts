import { describe, expect, it } from 'vitest';
import {
  computeGeometry,
  computeProceduralAudioParams,
  DEFAULT_AMBIENT,
  evaluateOperatingPoint,
  FUEL_SPECS,
  generateDefaultEcuCalibration,
  REFERENCE_ENGINES,
  runWotSweep,
  sanitizeEngineConfig,
  type EngineConfig,
} from '../../src/sim';
import {
  computeHydrogenIntakeDisplacement,
  getEffectiveFuelProperties,
} from '../../src/sim/combustion/fuelModel';
import {
  createWarmThermalState,
  stepThermalState,
} from '../../src/sim/thermal/thermalModel';

describe('Phase 4 Hydrogen (H2-ICE) Combustion, Induction, Pre-Ignition & VEB+ Support', () => {
  const h13 = REFERENCE_ENGINES[7]!;
  const hd13 = REFERENCE_ENGINES[2]!;

  it('exposes verified SI properties for FUEL_SPECS.hydrogen and appends ref-h13-h2 at index 7', () => {
    expect(h13.id).toBe('ref-h13-h2');
    expect(h13.fuelType).toBe('hydrogen');
    expect(FUEL_SPECS.hydrogen.lhvJKg).toBe(120.0e6);
    expect(FUEL_SPECS.hydrogen.stoichAfr).toBe(34.3);
    expect(FUEL_SPECS.hydrogen.co2KgPerKgFuel).toBe(0);
    expect(FUEL_SPECS.hydrogen.wallHeatLossMultiplier).toBe(1.12);
    expect(FUEL_SPECS.hydrogen.crBounds).toEqual({ min: 9.0, max: 14.0 });
  });

  it('preserves ultra-lean H2 minLambda [1.30, 3.80] and 5 mg fuel floor in sanitizeEngineConfig', () => {
    const sanitized = sanitizeEngineConfig({
      ...h13,
      minLambda: 2.6,
      maxFuelPerCycleKg: 8e-6,
    });
    expect(sanitized.minLambda).toBeCloseTo(2.6, 5);
    expect(sanitized.maxFuelPerCycleKg).toBeCloseTo(8e-6, 9);

    const lowClamp = sanitizeEngineConfig({ ...h13, minLambda: 0.9 });
    expect(lowClamp.minLambda).toBe(1.3);

    const highClamp = sanitizeEngineConfig({ ...h13, minLambda: 5.0 });
    expect(highClamp.minLambda).toBe(3.8);

    // Hardware mass (+24 kg) and cost (+4200 EUR) delta relative to identical diesel block
    const gH2 = computeGeometry({ ...hd13, fuelType: 'hydrogen', injectionPressurePa: 40e5 });
    const gDieselSameRail = computeGeometry({ ...hd13, fuelType: 'diesel', injectionPressurePa: 80e6 });
    expect(gH2.estimatedDryMassKg - gDieselSameRail.estimatedDryMassKg).toBeCloseTo(24, 1);
  });

  it('reports exact zero CO2 (0 g/kWh, not null!) and exact First-Law balance (< 1e-6) across H2 WOT sweep', () => {
    const sweep = runWotSweep(h13, DEFAULT_AMBIENT, 50);
    expect(sweep.overallStatus).not.toBe('critical');

    for (const pt of sweep.points) {
      expect(pt.co2MassFlowKgS).toBe(0);
      if (pt.brakePowerW > 100 && pt.fuelMassFlowKgS > 0) {
        expect(pt.specificCo2KgPerJ).toBe(0);
        expect(pt.energyBalance.relativeError).toBeLessThan(1e-6);
        expect(pt.brakeThermalEfficiency).toBeGreaterThan(0.25);
        expect(pt.brakeThermalEfficiency).toBeLessThan(0.52);
      }
    }

    // Motoring still returns null for specificCo2KgPerJ
    const motor = evaluateOperatingPoint(h13, 1500, 0);
    expect(motor.specificCo2KgPerJ).toBeNull();
  });

  it('models exact molar air displacement for H2 PFI (< 20 bar) vs zero displacement for H2 DI (>= 20 bar)', () => {
    expect(computeHydrogenIntakeDisplacement(2.0, true)).toBe(0);
    expect(computeHydrogenIntakeDisplacement(1.0, false)).toBeCloseTo(1 / (1 + 2.387), 5);
    expect(computeHydrogenIntakeDisplacement(2.0, false)).toBeCloseTo(1 / (1 + 4.774), 5);

    const diConfig: EngineConfig = { ...h13, injectionPressurePa: 40e5 };
    const pfiConfig: EngineConfig = { ...h13, injectionPressurePa: 6e5 };

    expect(getEffectiveFuelProperties(diConfig).isDirectInjection).toBe(true);
    expect(getEffectiveFuelProperties(pfiConfig).isDirectInjection).toBe(false);

    const diOp = evaluateOperatingPoint(diConfig, 1400, 1.0);
    const pfiOp = evaluateOperatingPoint(pfiConfig, 1400, 1.0);

    // DI after IVC eliminates gaseous air displacement -> significantly higher volumetric efficiency & BMEP
    expect(diOp.volumetricEfficiency).toBeGreaterThan(pfiOp.volumetricEfficiency + 0.10);
    expect(diOp.bmepPa).toBeGreaterThan(pfiOp.bmepPa * 1.12);
  });

  it('triggers H2 pre-ignition/backfire critical limits when enriched below safe ultra-lean lambda or run PFI rich', () => {
    const safeDi = evaluateOperatingPoint(h13, 1400, 1.0);
    expect(safeDi.knockIndex).toBeLessThan(0.85);
    expect(safeDi.overallStatus).toBe('ok');

    // Enriching DI to lambda 1.60 -> triggers pre-ignition & smoke_lambda critical
    const richDi = evaluateOperatingPoint({ ...h13, minLambda: 1.60, maxFuelPerCycleKg: 160e-6 }, 1400, 1.0);
    expect(richDi.knockIndex).toBeGreaterThanOrEqual(1.0);
    const smokeLimit = richDi.limits.find((l) => l.id === 'smoke_lambda');
    expect(smokeLimit?.severity).toBe('critical');
    expect(richDi.overallStatus).toBe('critical');

    // PFI at lambda 1.80 carries backfire risk multiplier (1.35x)
    const pfiRich = evaluateOperatingPoint(
      { ...h13, injectionPressurePa: 6e5, minLambda: 1.80, maxFuelPerCycleKg: 140e-6 },
      1400,
      1.0,
    );
    expect(pfiRich.knockIndex).toBeGreaterThan(safeDi.knockIndex * 1.5);
    expect(pfiRich.knockIndex).toBeGreaterThanOrEqual(1.0);
  });

  it('runs quality-governed ultra-lean part-load with low PMEP and monotonic torque vs throttle', () => {
    const throttles = [0.15, 0.30, 0.50, 0.75, 1.0];
    const ops = throttles.map((t) => evaluateOperatingPoint(h13, 1300, t));

    // Monotonic torque increase with throttle
    for (let i = 1; i < ops.length; i++) {
      expect(ops[i]!.torqueNm).toBeGreaterThan(ops[i - 1]!.torqueNm);
    }

    // At 50% load, H2 is unthrottled (minimal throttling only < 25% load) and ultra-lean
    const halfLoadH2 = ops[2]!;
    expect(halfLoadH2.lambda).toBeGreaterThan(3.0);
    expect(halfLoadH2.intakePressurePa).toBeGreaterThanOrEqual(DEFAULT_AMBIENT.pressurePa - 5_000);

    // Compare part-load PMEP at 40% throttle on NA H2 vs NA Gasoline
    const naH2 = evaluateOperatingPoint(
      { ...h13, aspiration: 'naturally_aspirated', targetBoostPa: 0 },
      1400,
      0.40,
    );
    const naGas = evaluateOperatingPoint(
      { ...h13, fuelType: 'gasoline', minLambda: 0.92, aspiration: 'naturally_aspirated', targetBoostPa: 0 },
      1400,
      0.40,
    );
    expect(naH2.pmepPa).toBeLessThan(naGas.pmepPa - 20_000);
  });

  it('generates and evaluates ultra-lean H2 2D ECU calibration maps cleanly without clamping lambda <= 1.0', () => {
    const cal = { ...generateDefaultEcuCalibration(h13), enabled: true };
    const mappedCfg = { ...h13, ecuCalibration: cal };

    // WOT lambda cell matches minLambda (~2.25); 10% load cell goes ultra-lean (~4.6)
    expect(cal.lambdaTargetMap[3]![5]).toBeCloseTo(2.25, 1);
    expect(cal.lambdaTargetMap[3]![0]).toBeGreaterThan(4.0);

    const wotMapped = evaluateOperatingPoint(mappedCfg, 1400, 1.0);
    const partMapped = evaluateOperatingPoint(mappedCfg, 1400, 0.35);
    expect(wotMapped.lambda).toBeGreaterThan(2.0);
    expect(partMapped.lambda).toBeGreaterThan(3.5);
    expect(wotMapped.energyBalance.relativeError).toBeLessThan(1e-6);

    // H2 stock vs default ECU torque parity across part-load & governed WOT (< 1.5%)
    for (const rpm of [1300, 1600, 1800]) {
      for (const load of [0.3, 0.5, 1.0]) {
        const stock = evaluateOperatingPoint(h13, rpm, load);
        const mapped = evaluateOperatingPoint(mappedCfg, rpm, load);
        expect(
          Math.abs(mapped.torqueNm - stock.torqueNm) / Math.max(50, Math.abs(stock.torqueNm)),
        ).toBeLessThan(0.015);
      }
    }

    // H2 part-load compressor airflow parity: compressor SAE flow matches trapped airMassFlowKgS (< 2.5%)
    for (const load of [0.26, 0.40, 0.60, 1.0]) {
      const op = evaluateOperatingPoint(h13, 1300, load, DEFAULT_AMBIENT);
      const flowRelErr =
        Math.abs(op.compressor.totalCorrectedMassFlowKgS - op.airMassFlowKgS) /
        Math.max(1e-5, op.airMassFlowKgS);
      expect(flowRelErr, `H13 load=${load} airflow mismatch`).toBeLessThan(0.025);
    }
  });

  it('produces distinct crisp lean-burn acoustic parameters for Hydrogen', () => {
    const baseSnapshot = {
      rpm: 1500,
      cylinders: 6,
      layout: 'I6' as const,
      firingOrder: [1, 5, 3, 6, 2, 4],
      displacementM3: 0.01278,
      loadRatio: 0.85,
      boostGaugePa: 2.0e5,
      exhaustPressurePa: 2.4e5,
      turboSpeedRpm: 88_000,
      meanPistonSpeedMs: 7.9,
      isEngineBraking: false,
    };
    const h2Audio = computeProceduralAudioParams({ ...baseSnapshot, fuelType: 'hydrogen' });
    const gasAudio = computeProceduralAudioParams({ ...baseSnapshot, fuelType: 'gasoline' });
    const dieselAudio = computeProceduralAudioParams({ ...baseSnapshot, fuelType: 'diesel' });

    expect(h2Audio.dieselClatterGain).toBe(0);
    expect(h2Audio.exhaustCutoffHz).toBeGreaterThan(gasAudio.exhaustCutoffHz);
    expect(h2Audio.exhaustCutoffHz).toBeGreaterThan(dieselAudio.exhaustCutoffHz + 100);
    expect(h2Audio.exhaustFilterQ).toBeCloseTo(gasAudio.exhaustFilterQ + 0.25, 4);
    expect(h2Audio.mechanicalNoiseGain).toBeCloseTo(gasAudio.mechanicalNoiseGain + 0.025, 4);
  });

  it('supports Phase 4 VEB+ compression-release braking & motored head compression-heating without altering exhaust_brake', () => {
    const exhaustBrakeOp = evaluateOperatingPoint(hd13, 2100, 0, DEFAULT_AMBIENT, undefined, {
      engineBrakeActive: true,
    });
    const vebFullOp = evaluateOperatingPoint(hd13, 2100, 0, DEFAULT_AMBIENT, undefined, {
      engineBrakeActive: true,
      engineBrakeType: 'veb_plus',
      engineBrakeCommand: 1.0,
    });
    const vebHalfOp = evaluateOperatingPoint(hd13, 2100, 0, DEFAULT_AMBIENT, undefined, {
      engineBrakeActive: true,
      engineBrakeType: 'veb_plus',
      engineBrakeCommand: 0.5,
    });

    // VEB+ on 4V HD-13 @ 2100 rpm produces ~310-345 kW flywheel retarding power (negative brakePowerW)
    expect(-vebFullOp.brakePowerW).toBeGreaterThan(300_000);
    expect(-vebFullOp.brakePowerW).toBeLessThan(350_000);
    expect(-vebFullOp.brakePowerW).toBeGreaterThan(-exhaustBrakeOp.brakePowerW * 1.8);
    expect(-vebHalfOp.brakePowerW).toBeLessThan(-vebFullOp.brakePowerW);
    expect(-vebHalfOp.brakePowerW).toBeGreaterThan(150_000);

    // Thermal model adds motored VEB compression-heating into head/coolant vs zero-brake coasting
    const geom = computeGeometry(hd13);
    const coastOp = evaluateOperatingPoint(hd13, 2100, 0);
    let thermalVeb = createWarmThermalState(hd13, DEFAULT_AMBIENT);
    let thermalCoast = createWarmThermalState(hd13, DEFAULT_AMBIENT);
    for (let i = 0; i < 60; i++) {
      thermalVeb = stepThermalState(thermalVeb, hd13, geom, vebFullOp, DEFAULT_AMBIENT, 0.5);
      thermalCoast = stepThermalState(thermalCoast, hd13, geom, coastOp, DEFAULT_AMBIENT, 0.5);
    }
    expect(thermalVeb.headTempK).toBeGreaterThan(thermalCoast.headTempK + 3);
    expect(thermalVeb.coolantTempK).toBeGreaterThan(thermalCoast.coolantTempK + 1);
  });
});
