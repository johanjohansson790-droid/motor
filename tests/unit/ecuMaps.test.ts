import { describe, expect, it } from 'vitest';
import {
  DEFAULT_AMBIENT,
  evaluateOperatingPoint,
  generateDefaultEcuCalibration,
  REFERENCE_ENGINES,
  sampleMap2D,
  scaleMap2D,
  smoothMap2D,
} from '../../src/sim';
import { createWarmThermalState } from '../../src/sim/thermal/thermalModel';

describe('Phase 2 2D/3D ECU Calibration Maps & Engineering Consequences', () => {
  const hd13 = REFERENCE_ENGINES.find((e) => e.id === 'ref-hd13-i6')!;

  it('generates default 8x6 ECU maps smoothly matching baseline stock performance', () => {
    const baseOp = evaluateOperatingPoint(hd13, 1300, 1.0);
    const ecuCal = { ...generateDefaultEcuCalibration(hd13), enabled: true };
    const mappedCfg = { ...hd13, ecuCalibration: ecuCal };
    const mappedOp = evaluateOperatingPoint(mappedCfg, 1300, 1.0);

    expect(ecuCal.rpmAxis).toHaveLength(8);
    expect(ecuCal.loadAxis).toHaveLength(6);
    expect(Math.abs(mappedOp.torqueNm - baseOp.torqueNm) / baseOp.torqueNm).toBeLessThan(0.06);
    expect(mappedOp.energyBalance.relativeError).toBeLessThan(1e-6);
  });

  it('enforces real negative consequences when over-fueling, advancing SOI aggressively, or hitting torque limits', () => {
    const baseCal = { ...generateDefaultEcuCalibration(hd13), enabled: true };

    // 1. Advancing SOI aggressively raises peak cylinder pressure significantly
    const advCal = {
      ...baseCal,
      timingMapDegBTDC: baseCal.timingMapDegBTDC.map((row) => row.map((v) => v + 6.5)),
    };
    const stockOp = evaluateOperatingPoint({ ...hd13, ecuCalibration: baseCal }, 1300, 1.0);
    const advOp = evaluateOperatingPoint({ ...hd13, ecuCalibration: advCal }, 1300, 1.0);
    expect(advOp.peakCylinderPressurePa).toBeGreaterThan(stockOp.peakCylinderPressurePa + 15e5);

    // 2. Tight torque limiter cuts fuel cleanly while conserving First-Law energy balance
    const limitedCal = {
      ...baseCal,
      torqueLimitNm: baseCal.torqueLimitNm.map(() => 1800),
    };
    const limOp = evaluateOperatingPoint({ ...hd13, ecuCalibration: limitedCal }, 1300, 1.0);
    expect(limOp.torqueLimited).toBe(true);
    expect(limOp.torqueNm).toBeLessThan(1880);
    expect(limOp.energyBalance.relativeError).toBeLessThan(1e-6);

    // 3. Thermal derating cuts power when coolant overheats above threshold
    const hotThermal = {
      ...createWarmThermalState(hd13, DEFAULT_AMBIENT),
      coolantTempK: 386.15, // 113 C overheat
    };
    const deratedOp = evaluateOperatingPoint(
      { ...hd13, ecuCalibration: baseCal },
      1300,
      1.0,
      DEFAULT_AMBIENT,
      undefined,
      { thermalNodes: hotThermal },
    );
    expect(deratedOp.thermalDerateFactor).toBeLessThan(0.8);
    expect(deratedOp.torqueNm).toBeLessThan(stockOp.torqueNm * 0.85);
  });

  it('interpolates 2D tables accurately and smooths/scales within bounds', () => {
    const axisR = [1000, 2000];
    const axisL = [0, 1];
    const tbl = [
      [10, 20],
      [30, 40],
    ];
    expect(sampleMap2D(axisR, axisL, tbl, 1500, 0.5)).toBeCloseTo(25, 6);

    const scaled = scaleMap2D(tbl, 1.1, 0, 100);
    expect(scaled[0]![0]).toBeCloseTo(11, 6);

    const smoothed = smoothMap2D(tbl, 0, 100);
    expect(smoothed[0]![0]).toBeGreaterThan(10);
    expect(smoothed[1]![1]).toBeLessThan(40);
  });
});
