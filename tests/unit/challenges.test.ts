import { describe, expect, it } from 'vitest';
import {
  ENGINEERING_CHALLENGES,
  evaluateHeavyTruckGrade,
  HEAVY_TRUCK_74T_GRADE_SCENARIO,
  REFERENCE_ENGINES,
  runWotSweep,
} from '../../src/sim';

describe('Heavy Truck Grade Physics & Engineering Challenges', () => {
  it('computes physically consistent longitudinal resistance for a 74-tonne truck on a 4.5% grade', () => {
    // A 368 kW (500 hk) 13L engine cannot hold 46 km/h with 74 tonnes on a 4.5% incline,
    // whereas a 551 kW (750 hk) 16L engine maintains > 46 km/h cleanly.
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

  it('includes at least 5 (actually 6) playable multi-criteria challenges that are solvable', () => {
    expect(ENGINEERING_CHALLENGES.length).toBeGreaterThanOrEqual(6);

    for (const challenge of ENGINEERING_CHALLENGES) {
      const preset = REFERENCE_ENGINES.find((e) => e.id === challenge.recommendedPresetId)!;
      expect(preset).toBeDefined();
      const sweep = runWotSweep(preset);
      const evaluation = challenge.evaluate(preset, sweep);

      expect(evaluation.criteria.length).toBeGreaterThanOrEqual(4);
      expect(evaluation.totalScore).toBeGreaterThanOrEqual(0);
      expect(evaluation.totalScore).toBeLessThanOrEqual(100);
    }

    // Specifically verify our 13L reference engine passes Challenge 1 (Euro 6 13L)
    const ch1 = ENGINEERING_CHALLENGES[0]!;
    const hd13 = REFERENCE_ENGINES.find((e) => e.id === 'ref-hd13-i6')!;
    const eval1 = ch1.evaluate(hd13, runWotSweep(hd13));
    expect(eval1.allRequiredPassed).toBe(true);
    expect(eval1.medal).not.toBe('none');

    // Verify LNG reference engine passes Challenge 6 (Green LNG)
    const ch6 = ENGINEERING_CHALLENGES[5]!;
    const lng13 = REFERENCE_ENGINES.find((e) => e.id === 'ref-g13-lng')!;
    const eval6 = ch6.evaluate(lng13, runWotSweep(lng13));
    expect(eval6.allRequiredPassed).toBe(true);

    // Phase 4: Verify 10 total challenges and that Challenge 7 (Transient Response) is solvable
    expect(ENGINEERING_CHALLENGES.length).toBe(10);
    const ch7 = ENGINEERING_CHALLENGES[6]!;
    const eval7 = ch7.evaluate(hd13, runWotSweep(hd13));
    expect(eval7.allRequiredPassed).toBe(true);

    // Phase 2: Verify Challenge 8 (High-CR Spark Ignition E85/CNG) is solvable knock-free
    const ch8 = ENGINEERING_CHALLENGES[7]!;
    const hd11 = REFERENCE_ENGINES.find((e) => e.id === 'ref-hd11-i6')!;
    const e85Build = {
      ...hd11,
      fuelType: 'ethanol_e85' as const,
      compressionRatio: 11.2,
      targetBoostPa: 1.0e5,
      injectionTimingDegBTDC: 13,
      injectionPressurePa: 35e6,
      redlineRpm: 3200,
      governedPeakPowerRpm: 2500,
    };
    const eval8 = ch8.evaluate(e85Build, runWotSweep(e85Build));
    expect(eval8.allRequiredPassed).toBe(true);

    // Phase 4: Verify Challenge 9 (EU 40t Eco-Loop) passes with HD-13
    const ch9 = ENGINEERING_CHALLENGES[8]!;
    expect(ch9.id).toBe('challenge-eu40t-ecoloop');
    const eval9 = ch9.evaluate(hd13, runWotSweep(hd13));
    expect(eval9.allRequiredPassed).toBe(true);
    expect(eval9.medal).not.toBe('none');

    // Phase 4: Verify Challenge 10 (Alpine Pass 64t VEB+ Descent) passes with HD-16
    const ch10 = ENGINEERING_CHALLENGES[9]!;
    expect(ch10.id).toBe('challenge-alpine-veb-descent');
    const hd16 = REFERENCE_ENGINES.find((e) => e.id === 'ref-hd16-i6')!;
    const eval10 = ch10.evaluate(hd16, runWotSweep(hd16));
    expect(eval10.allRequiredPassed).toBe(true);
    expect(eval10.medal).not.toBe('none');
  });
});
