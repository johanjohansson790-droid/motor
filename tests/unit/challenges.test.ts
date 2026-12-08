import { beforeAll, describe, expect, it } from 'vitest';
import {
  ENGINEERING_CHALLENGES,
  evaluateChallenge,
  evaluateHeavyTruckGrade,
  HEAVY_TRUCK_74T_GRADE_SCENARIO,
  REFERENCE_ENGINES,
  runWotSweep,
} from '../../src/sim';
import type { ChallengeEvaluation, DynoSweepResult, EngineConfig } from '../../src/sim';

describe('Heavy Truck Grade Physics & Engineering Challenges', () => {
  const DETERMINISTIC_TS = 1_765_500_000_000;
  const sweepCache = new Map<string, DynoSweepResult>();
  const presetEvalCache = new Map<string, ChallengeEvaluation>();

  function getPreset(id: string): EngineConfig {
    const found = REFERENCE_ENGINES.find((e) => e.id === id);
    if (!found) throw new Error(`Missing preset ${id}`);
    return found;
  }

  function getCachedSweep(engine: EngineConfig): DynoSweepResult {
    const existing = sweepCache.get(engine.id);
    if (existing) return existing;
    const sweep = runWotSweep(engine);
    sweepCache.set(engine.id, sweep);
    return sweep;
  }

  beforeAll(() => {
    // Evaluate every challenge once against its recommended preset and cache results
    for (const challenge of ENGINEERING_CHALLENGES) {
      const preset = getPreset(challenge.recommendedPresetId);
      const sweep = getCachedSweep(preset);
      presetEvalCache.set(
        challenge.id,
        evaluateChallenge(challenge.id, preset, sweep, { evaluatedAt: DETERMINISTIC_TS }),
      );
    }
  });

  it('computes physically consistent longitudinal resistance for a 74-tonne truck on a 4.5% grade', () => {
    const res500 = evaluateHeavyTruckGrade(368_000, HEAVY_TRUCK_74T_GRADE_SCENARIO);
    const res750 = evaluateHeavyTruckGrade(551_000, HEAVY_TRUCK_74T_GRADE_SCENARIO);

    // Grade force ~ 74000 * 9.80665 * sin(atan(0.045)) ~= 32,620 N
    expect(res500.gradeResistanceN).toBeGreaterThan(32_000);
    expect(res500.gradeResistanceN).toBeLessThan(33_200);
    // Rolling force ~ 0.0065 * 74000 * 9.80665 ~= 4,712 N
    expect(res500.rollingResistanceN).toBeGreaterThan(4_600);
    expect(res500.rollingResistanceN).toBeLessThan(4_850);

    expect(res500.canMaintainSpeed).toBe(false);
    expect(res750.canMaintainSpeed).toBe(true);
    expect(res750.maxSustainableSpeedMs).toBeGreaterThan(res500.maxSustainableSpeedMs);
  });

  it('evaluates all 10 challenges with valid criteria, deterministic timestamps, and passing solutions', () => {
    expect(ENGINEERING_CHALLENGES.length).toBe(10);

    for (const challenge of ENGINEERING_CHALLENGES) {
      const evaluation = presetEvalCache.get(challenge.id)!;
      expect(evaluation).toBeDefined();
      expect(evaluation.criteria.length).toBeGreaterThanOrEqual(4);
      expect(evaluation.totalScore).toBeGreaterThanOrEqual(0);
      expect(evaluation.totalScore).toBeLessThanOrEqual(100);
      expect(evaluation.evaluatedAt).toBe(DETERMINISTIC_TS);
    }

    // All 8 stock-compatible challenges pass directly with their unmodified recommendedPresetId
    const stockPassIds = [
      'challenge-euro6-13l',
      'challenge-economy-11l',
      'challenge-timber-74t',
      'challenge-budget-9l',
      'challenge-green-lng',
      'challenge-transient-response',
      'challenge-eu40t-ecoloop',
      'challenge-alpine-veb-descent',
    ];
    for (const id of stockPassIds) {
      const ev = presetEvalCache.get(id)!;
      expect(ev.allRequiredPassed, `Expected ${id} to pass with recommended preset`).toBe(true);
      expect(ev.medal, `Expected medal on ${id}`).not.toBe('none');
    }

    // Challenge 5 (Master Flagship V8 — zero warnings): solvable from ref-v8-16 via redline/boost refinement
    const v8Preset = getPreset('ref-v8-16');
    const stockV8Eval = presetEvalCache.get('challenge-flagship-v8')!;
    if (!stockV8Eval.allRequiredPassed) {
      const flagshipV8Build: EngineConfig = {
        ...v8Preset,
        id: 'test-flagship-v8-clean',
        redlineRpm: 2040,
        targetBoostPa: Math.max(v8Preset.targetBoostPa, 2.45e5),
        maxFuelPerCycleKg: Math.max(v8Preset.maxFuelPerCycleKg, 304e-6),
      };
      const eval5 = evaluateChallenge(
        'challenge-flagship-v8',
        flagshipV8Build,
        runWotSweep(flagshipV8Build),
        { evaluatedAt: DETERMINISTIC_TS },
      );
      expect(eval5.allRequiredPassed).toBe(true);
      expect(eval5.medal).not.toBe('none');
    }

    // Challenge 8 (Master High-CR Spark Ignition E85/CNG): solvable knock-free from ref-hd11-i6
    const hd11 = getPreset('ref-hd11-i6');
    const e85Build: EngineConfig = {
      ...hd11,
      id: 'test-si-e85-build',
      fuelType: 'ethanol_e85',
      compressionRatio: 11.2,
      targetBoostPa: 1.0e5,
      injectionTimingDegBTDC: 13,
      injectionPressurePa: 35e6,
      redlineRpm: 3200,
      governedPeakPowerRpm: 2500,
    };
    const eval8 = evaluateChallenge('challenge-si-e85-cng', e85Build, runWotSweep(e85Build), {
      evaluatedAt: DETERMINISTIC_TS,
    });
    expect(eval8.allRequiredPassed).toBe(true);
    expect(eval8.medal).not.toBe('none');
  });

  it('evaluates challenge-economy-11l fairly at fixed 130 kW @ 1200 rpm road load and rejects builds unable to reach 130 kW', () => {
    const hd11 = getPreset('ref-hd11-i6');
    const evalStock = presetEvalCache.get('challenge-economy-11l')!;
    const cruiseCrit = evalStock.criteria.find((c) => c.id === 'cruise_bsfc')!;
    expect(cruiseCrit.passed).toBe(true);
    expect(cruiseCrit.targetDisplay).toContain('130 kW');
    expect(cruiseCrit.targetDisplay).toContain('1200 rpm');

    // Raising WOT maxFuelPerCycleKg cap (higher WOT headroom) must not unfairly skew 130 kW cruise BSFC
    const higherHeadroom11: EngineConfig = {
      ...hd11,
      id: 'test-hd11-headroom',
      maxFuelPerCycleKg: hd11.maxFuelPerCycleKg * 1.15,
    };
    const evalHeadroom = evaluateChallenge(
      'challenge-economy-11l',
      higherHeadroom11,
      runWotSweep(higherHeadroom11),
      { evaluatedAt: DETERMINISTIC_TS },
    );
    const bsfcStock = Number.parseFloat(cruiseCrit.actualDisplay);
    const bsfcHeadroom = Number.parseFloat(
      evalHeadroom.criteria.find((c) => c.id === 'cruise_bsfc')!.actualDisplay,
    );
    // At equal 130 kW road-load power, cruise BSFC stays virtually identical (within 2 g/kWh)
    expect(Math.abs(bsfcHeadroom - bsfcStock)).toBeLessThan(2.0);

    // An underpowered engine unable to produce 130 kW at 1200 rpm must fail cruise_bsfc cleanly
    const weakBuild: EngineConfig = {
      ...hd11,
      id: 'test-hd11-weak',
      maxFuelPerCycleKg: 85e-6,
      aspiration: 'naturally_aspirated',
      targetBoostPa: 0,
    };
    const evalWeak = evaluateChallenge('challenge-economy-11l', weakBuild, runWotSweep(weakBuild), {
      evaluatedAt: DETERMINISTIC_TS,
    });
    const weakCruise = evalWeak.criteria.find((c) => c.id === 'cruise_bsfc')!;
    expect(weakCruise.passed).toBe(false);
    expect(weakCruise.score).toBe(0);
  });

  it('evaluates challenge-timber-74t via gear-aware grade check and supports deterministic evaluatedAt override', () => {
    const hd16 = getPreset('ref-hd16-i6');
    const hd13 = getPreset('ref-hd13-i6');
    const eval16A = presetEvalCache.get('challenge-timber-74t')!;
    const eval16B = evaluateChallenge(
      'challenge-timber-74t',
      hd16,
      getCachedSweep(hd16),
      { evaluatedAt: DETERMINISTIC_TS },
    );
    expect(eval16A).toEqual(eval16B);
    expect(eval16A.allRequiredPassed).toBe(true);
    const climbCrit16 = eval16A.criteria.find((c) => c.id === 'grade_climb')!;
    expect(climbCrit16.passed).toBe(true);
    expect(climbCrit16.actualDisplay).toMatch(/\(G\d+\)/);

    // 500 hk HD-13 fails the 74 t @ 4.5% >= 46 km/h gear-aware climb criterion
    const eval13 = evaluateChallenge('challenge-timber-74t', hd13, getCachedSweep(hd13), {
      evaluatedAt: DETERMINISTIC_TS,
    });
    expect(eval13.criteria.find((c) => c.id === 'grade_climb')!.passed).toBe(false);
    expect(eval13.allRequiredPassed).toBe(false);
  });
});
