import { beforeAll, describe, expect, it } from 'vitest';
import {
  computeRouteAmbient,
  DEFAULT_AMBIENT,
  evaluateGearAwareGrade,
  evaluateHeavyTruckGrade,
  getRouteProfile,
  getVehiclePreset,
  HEAVY_TRUCK_74T_GRADE_SCENARIO,
  REFERENCE_ENGINES,
  runVehicleSimulation,
  runWotSweep,
} from '../../src/sim';
import type { VehicleRunResult } from '../../src/sim/vehicle/vehicleTypes';

describe('Heavy Truck Gradeability & VehicleSim Reconciliation (gradeCheck.ts)', () => {
  const hd13 = REFERENCE_ENGINES.find((e) => e.id === 'ref-hd13-i6')!;
  const hd16 = REFERENCE_ENGINES.find((e) => e.id === 'ref-hd16-i6')!;
  const v74 = getVehiclePreset('nordic_74t_hct');
  const v64 = getVehiclePreset('nordic_64t_modular');

  let runTimberHd16: VehicleRunResult;
  let runTimberHd13: VehicleRunResult;
  let runAlpineHd16: VehicleRunResult;

  beforeAll(() => {
    // Stop cleanly right after each climb summit (~8 km Timber, ~4.5 km Alpine) for fast reconciliation
    runTimberHd16 = runVehicleSimulation(hd16, v74, 'nordic_timber_hct', {
      sampleIntervalS: 1.0,
      maxSimTimeS: 540,
      createdAt: 0,
      runId: 'grade-reconcile-74-hd16',
    });
    runTimberHd13 = runVehicleSimulation(hd13, v74, 'nordic_timber_hct', {
      sampleIntervalS: 1.0,
      maxSimTimeS: 640,
      createdAt: 0,
      runId: 'grade-reconcile-74-hd13',
    });
    runAlpineHd16 = runVehicleSimulation(hd16, v64, 'alpine_pass_veb', {
      sampleIntervalS: 1.0,
      maxSimTimeS: 440,
      createdAt: 0,
      runId: 'grade-reconcile-alpine-hd16',
    });
  });

  it('keeps evaluateHeavyTruckGrade 100% backwards-compatible and accounts for optional auxiliaryPowerW, headwindMs, and ambient', () => {
    const base = evaluateHeavyTruckGrade(551_000, HEAVY_TRUCK_74T_GRADE_SCENARIO);
    expect(base.canMaintainSpeed).toBe(true);
    expect(base.gradeResistanceN).toBeGreaterThan(32_000);
    expect(base.gradeResistanceN).toBeLessThan(33_200);
    expect(base.rollingResistanceN).toBeGreaterThan(4_600);
    expect(base.rollingResistanceN).toBeLessThan(4_850);

    // Adding chassis auxiliary load strictly raises requiredEnginePowerW by exact aux power and reduces climb speed
    const withAux = evaluateHeavyTruckGrade(551_000, {
      ...HEAVY_TRUCK_74T_GRADE_SCENARIO,
      auxiliaryPowerW: 3_500,
    });
    expect(withAux.requiredEnginePowerW - base.requiredEnginePowerW).toBeCloseTo(3_500, 3);
    expect(withAux.maxSustainableSpeedMs).toBeLessThan(base.maxSustainableSpeedMs);

    // Positive headwind increases aero drag and reduces sustainable climb speed; tailwind increases it
    const withHeadwind = evaluateHeavyTruckGrade(551_000, {
      ...HEAVY_TRUCK_74T_GRADE_SCENARIO,
      auxiliaryPowerW: 3_500,
      headwindMs: 12,
    });
    const withTailwind = evaluateHeavyTruckGrade(551_000, {
      ...HEAVY_TRUCK_74T_GRADE_SCENARIO,
      auxiliaryPowerW: 3_500,
      headwindMs: -12,
    });
    expect(withHeadwind.aeroDragN).toBeGreaterThan(withAux.aeroDragN);
    expect(withHeadwind.maxSustainableSpeedMs).toBeLessThan(withAux.maxSustainableSpeedMs);
    expect(withTailwind.maxSustainableSpeedMs).toBeGreaterThan(withAux.maxSustainableSpeedMs);

    // High-altitude lower air density reduces aero drag relative to sea level
    const highAlt = evaluateHeavyTruckGrade(551_000, {
      ...HEAVY_TRUCK_74T_GRADE_SCENARIO,
      ambient: { pressurePa: 85_000, temperatureK: 288.15 },
    });
    expect(highAlt.aeroDragN).toBeLessThan(base.aeroDragN);
  });

  it('aligns evaluateGearAwareGrade with vehicleSim sustained climb speed within +/- 1.0 km/h on 74t +4.5% for both HD-16 and HD-13', () => {
    const timberRoute = getRouteProfile('nordic_timber_hct');
    const summitAmb = computeRouteAmbient(timberRoute, 240, DEFAULT_AMBIENT);

    // Sustained steady-state climb near end of the 2.5 km +4.5% Hallandsasen climb (6.8..7.9 km)
    const steady16Samples = runTimberHd16.samples.filter(
      (s) => s.distanceM >= 6_800 && s.distanceM <= 7_900,
    );
    const steady13Samples = runTimberHd13.samples.filter(
      (s) => s.distanceM >= 6_800 && s.distanceM <= 7_900,
    );
    expect(steady16Samples.length).toBeGreaterThan(5);
    expect(steady13Samples.length).toBeGreaterThan(5);

    const simSteady16Kmh = steady16Samples[steady16Samples.length - 1]!.speedMs * 3.6;
    const simSteady13Kmh = steady13Samples[steady13Samples.length - 1]!.speedMs * 3.6;

    const grade16Alt = evaluateGearAwareGrade(hd16, v74, 4.5, summitAmb, 0);
    const grade13Alt = evaluateGearAwareGrade(hd13, v74, 4.5, summitAmb, 0);
    const grade16Sea = evaluateGearAwareGrade(hd16, v74, 4.5, DEFAULT_AMBIENT, 0);

    expect(grade16Alt.bestGear).toBeGreaterThanOrEqual(8);
    expect(grade13Alt.bestGear).toBeGreaterThanOrEqual(7);
    expect(grade16Alt.gearCandidates).toHaveLength(16);

    // Reconciled within +/- 0.8 km/h (strictly < 1.0 km/h) vs full dynamic vehicle simulation
    expect(Math.abs(grade16Alt.maxSustainableSpeedMs * 3.6 - simSteady16Kmh)).toBeLessThan(0.8);
    expect(Math.abs(grade13Alt.maxSustainableSpeedMs * 3.6 - simSteady13Kmh)).toBeLessThan(0.8);
    expect(Math.abs(grade16Sea.maxSustainableSpeedMs * 3.6 - simSteady16Kmh)).toBeLessThan(1.0);

    // Static continuous-power gradeCheck overstates vs discrete gear + aux-coupled gradeCheck
    const sweep16 = runWotSweep(hd16);
    const legacyStatic = evaluateHeavyTruckGrade(sweep16.peakPower.powerW, HEAVY_TRUCK_74T_GRADE_SCENARIO);
    expect(legacyStatic.maxSustainableSpeedMs).toBeGreaterThan(grade16Alt.maxSustainableSpeedMs);

    // HD-16 beats HD-13 by a decisive margin on 74t +4.5%
    expect(grade16Alt.maxSustainableSpeedMs * 3.6).toBeGreaterThan(
      grade13Alt.maxSustainableSpeedMs * 3.6 + 10,
    );
  });

  it('aligns evaluateGearAwareGrade with Alpine Pass +5.5% 64t climb at 1280 m ASL within +/- 1.0 km/h', () => {
    const alpineRoute = getRouteProfile('alpine_pass_veb');
    const alpineClimbAmb = computeRouteAmbient(alpineRoute, 1_280, DEFAULT_AMBIENT);
    const alpineSamples = runAlpineHd16.samples.filter(
      (s) => s.distanceM >= 3_500 && s.distanceM <= 4_400,
    );
    expect(alpineSamples.length).toBeGreaterThan(5);

    const simAlpineSteadyKmh = alpineSamples[alpineSamples.length - 1]!.speedMs * 3.6;
    const gradeAlpine = evaluateGearAwareGrade(hd16, v64, 5.5, alpineClimbAmb, 0, 40 / 3.6);

    expect(gradeAlpine.canMaintainSpeed).toBe(true);
    expect(Math.abs(gradeAlpine.maxSustainableSpeedMs * 3.6 - simAlpineSteadyKmh)).toBeLessThan(1.0);

    // Headwind monotonically lowers gear-aware climb speed
    const gradeHeadwind = evaluateGearAwareGrade(hd16, v64, 5.5, alpineClimbAmb, 15, 40 / 3.6);
    expect(gradeHeadwind.maxSustainableSpeedMs).toBeLessThan(gradeAlpine.maxSustainableSpeedMs);
  });

  it('handles severely underpowered engine cleanly without NaN or stall crash', () => {
    const tiny = {
      ...hd13,
      boreM: 0.08,
      strokeM: 0.085,
      conRodLengthM: 0.145,
      aspiration: 'naturally_aspirated' as const,
      targetBoostPa: 0,
      maxFuelPerCycleKg: 35e-6,
    };
    const res = evaluateGearAwareGrade(tiny, { ...v74, grossMassKg: 90_000 }, 10.0);
    expect(res.canMaintainSpeed).toBe(false);
    expect(res.bestGear).toBe(0);
    expect(res.maxSustainableSpeedMs).toBe(0);
    expect(Number.isFinite(res.powerMarginW)).toBe(true);
  });
});
