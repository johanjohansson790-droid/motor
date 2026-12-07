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
  });
});
