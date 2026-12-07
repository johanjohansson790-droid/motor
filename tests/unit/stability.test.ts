import { describe, expect, it } from 'vitest';
import {
  evaluateOperatingPoint,
  LAYOUT_SPECS,
  REFERENCE_ENGINES,
  runWotSweep,
  sanitizeEngineConfig,
  type EngineConfig,
  type EngineLayout,
} from '../../src/sim';

describe('Numerical Stability, Extreme & Invalid Inputs', () => {
  const base = REFERENCE_ENGINES[2]!;

  it('prevents NaN, Infinity, negative absolute temperatures, and negative absolute pressures on garbage inputs', () => {
    const pathologicalCases: Partial<EngineConfig>[] = [
      { boreM: 0, strokeM: -0.5, conRodLengthM: NaN, compressionRatio: 1 },
      { boreM: Infinity, strokeM: Infinity, compressionRatio: 999, targetBoostPa: 9e9 },
      { maxFuelPerCycleKg: -10, minLambda: 0, injectionPressurePa: -500 },
      { idleRpm: -100, redlineRpm: 50, governedPeakPowerRpm: NaN },
      { intercoolerEfficiency: 5.0, exhaustRestrictionFactor: -3 },
      { fuelType: 'lng_dual_fuel', pilotFuelEnergyShare: -0.5 },
      { fuelType: 'lng_dual_fuel', pilotFuelEnergyShare: 2.0 },
    ];

    for (const badPatch of pathologicalCases) {
      const cfg = sanitizeEngineConfig({ ...base, ...badPatch });
      const sweep = runWotSweep(cfg, { pressurePa: -100, temperatureK: -50 }, 150);

      expect(sweep.points.length).toBeGreaterThan(2);
      for (const pt of sweep.points) {
        expect(Number.isFinite(pt.torqueNm)).toBe(true);
        expect(Number.isFinite(pt.brakePowerW)).toBe(true);
        expect(Number.isFinite(pt.bmepPa)).toBe(true);
        expect(Number.isFinite(pt.fmepPa)).toBe(true);
        expect(Number.isFinite(pt.pmepPa)).toBe(true);
        expect(Number.isFinite(pt.brakeThermalEfficiency)).toBe(true);
        expect(pt.intakePressurePa).toBeGreaterThan(0);
        expect(pt.exhaustPressurePa).toBeGreaterThan(0);
        expect(pt.peakCylinderPressurePa).toBeGreaterThan(0);
        expect(pt.intakeTempK).toBeGreaterThan(150);
        expect(pt.exhaustTempK).toBeGreaterThan(150);
        expect(pt.peakCombustionTempK).toBeGreaterThan(150);
        expect(pt.brakeThermalEfficiency).toBeLessThan(0.65);
        expect(pt.energyBalance.relativeError).toBeLessThan(1e-5);
      }
    }
  });

  it('handles extreme RPM and throttle values safely', () => {
    const extremeRpms = [-500, 0, 1, 50, 50000, NaN, Infinity];
    const extremeThrottles = [-1, 0, 0.0001, 0.5, 1, 5, NaN];
    for (const rpm of extremeRpms) {
      for (const thr of extremeThrottles) {
        const op = evaluateOperatingPoint(base, rpm, thr);
        expect(Number.isFinite(op.torqueNm)).toBe(true);
        expect(Number.isFinite(op.brakePowerW)).toBe(true);
        expect(op.intakeTempK).toBeGreaterThan(0);
        expect(op.intakePressurePa).toBeGreaterThan(0);
      }
    }
  });

  it('simulates all 9 supported engine architectures (I3–V12 & Boxer) cleanly', () => {
    const layouts = Object.keys(LAYOUT_SPECS) as EngineLayout[];
    expect(layouts).toHaveLength(9);

    for (const layout of layouts) {
      const cfg = sanitizeEngineConfig({
        ...base,
        layout,
        cylinders: LAYOUT_SPECS[layout].defaultCylinders,
      });
      const sweep = runWotSweep(cfg, undefined, 150);
      expect(sweep.geometry.cylinders).toBe(LAYOUT_SPECS[layout].defaultCylinders);
      expect(sweep.peakPower.powerW).toBeGreaterThan(80_000);
      expect(sweep.peakTorque.torqueNm).toBeGreaterThan(500);
      expect(sweep.bestBsfc.brakeThermalEfficiency).toBeGreaterThan(0.32);
      expect(sweep.bestBsfc.brakeThermalEfficiency).toBeLessThan(0.55);
    }
  });
});
