import { describe, expect, it } from 'vitest';
import {
  computeGeometry,
  DEFAULT_AMBIENT,
  evaluateOperatingPoint,
  generateDefaultEcuCalibration,
  REFERENCE_ENGINES,
  sampleMap2D,
  sanitizeEcuCalibration,
  sanitizeEngineConfig,
  scaleMap2D,
  smoothMap2D,
  type EngineConfig,
} from '../../src/sim';
import { createWarmThermalState } from '../../src/sim/thermal/thermalModel';

describe('Phase 2 2D/3D ECU Calibration Maps & Engineering Consequences', () => {
  const hd13 = REFERENCE_ENGINES.find((e) => e.id === 'ref-hd13-i6')!;

  it('generates default 8x6 ECU maps smoothly matching baseline stock performance across all 8 presets & loads', () => {
    for (const preset of REFERENCE_ENGINES) {
      const ecuCal = { ...generateDefaultEcuCalibration(preset), enabled: true };
      const mappedCfg = { ...preset, ecuCalibration: ecuCal };

      expect(ecuCal.rpmAxis).toHaveLength(8);
      expect(ecuCal.loadAxis).toHaveLength(6);

      const testRpms = [
        Math.round(preset.idleRpm + 0.4 * (preset.redlineRpm - preset.idleRpm)),
        Math.round(preset.governedPeakPowerRpm * 0.9),
        preset.governedPeakPowerRpm,
      ];
      for (const rpm of testRpms) {
        for (const load of [0.3, 0.5, 1.0]) {
          const baseOp = evaluateOperatingPoint(preset, rpm, load);
          const mappedOp = evaluateOperatingPoint(mappedCfg, rpm, load);

          const torqueRelErr =
            Math.abs(mappedOp.torqueNm - baseOp.torqueNm) /
            Math.max(50, Math.abs(baseOp.torqueNm));
          const boostRelErr =
            Math.abs(mappedOp.boostGaugePa - baseOp.boostGaugePa) /
            Math.max(1e4, baseOp.boostGaugePa + 1e5);

          expect(
            torqueRelErr,
            `${preset.id} @ ${rpm} rpm, load ${load}: stock=${baseOp.torqueNm.toFixed(1)} vs ecu=${mappedOp.torqueNm.toFixed(1)}`,
          ).toBeLessThan(0.015);
          expect(boostRelErr).toBeLessThan(0.015);
          expect(mappedOp.energyBalance.relativeError).toBeLessThan(1e-6);
        }
      }
    }

    // Verify SI Gasoline / E85 / CNG do NOT inherit CI 0.84 power-knee cut
    const hd11 = REFERENCE_ENGINES.find((e) => e.id === 'ref-hd11-i6')!;
    for (const fuelType of ['gasoline', 'ethanol_e85', 'cng'] as const) {
      const siCfg: EngineConfig = {
        ...hd11,
        fuelType,
        compressionRatio: 10.5,
        targetBoostPa: 1.0e5,
        injectionPressurePa: 25e6,
        injectionTimingDegBTDC: 16,
        minLambda: 0.92,
        redlineRpm: 3400,
        governedPeakPowerRpm: 2800,
      };
      const mappedSi = {
        ...siCfg,
        ecuCalibration: { ...generateDefaultEcuCalibration(siCfg), enabled: true },
      };
      for (const rpm of [1600, 2800, 3200]) {
        for (const load of [0.3, 0.5, 1.0]) {
          const baseOp = evaluateOperatingPoint(siCfg, rpm, load);
          const mappedOp = evaluateOperatingPoint(mappedSi, rpm, load);
          expect(
            Math.abs(mappedOp.torqueNm - baseOp.torqueNm) /
              Math.max(50, Math.abs(baseOp.torqueNm)),
          ).toBeLessThan(0.015);
        }
      }
    }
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

    // 2. Tight torque limiter converges within < 0.2% of target via secant/bisection while conserving First-Law
    const limitedCal = {
      ...baseCal,
      torqueLimitNm: baseCal.torqueLimitNm.map(() => 1800),
    };
    const limOp = evaluateOperatingPoint({ ...hd13, ecuCalibration: limitedCal }, 1300, 1.0);
    expect(limOp.torqueLimited).toBe(true);
    expect(Math.abs(limOp.torqueNm - 1800) / 1800).toBeLessThan(0.002);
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

  it('sanitizes corrupted enum fields and malformed ECU calibrations without throwing TypeError', () => {
    const corrupted = {
      ...hd13,
      layout: 'W16',
      fuelType: 'fusion',
      blockMaterial: 'toString',
      headMaterial: 'constructor',
      pistonMaterial: '__proto__',
      camProfile: 'ultra_broken',
      coolingSystem: 'liquid_helium',
      lubricationSystem: 'butter',
      aspiration: 'quad_warp',
      ecuCalibration: {
        enabled: true,
        rpmAxis: [Number.NaN, -50, 99999],
        loadAxis: 'corrupted',
        fuelMapKg: [[Number.POSITIVE_INFINITY, -10]],
        boostTargetMapPa: null,
        timingMapDegBTDC: [[999]],
        railPressureMapPa: [[-100]],
        lambdaTargetMap: [[0.01]],
        torqueLimitNm: [Number.NaN],
        throttleResponseCurve: [5],
        engineBrakeMapFraction: [-2],
        thermalDerating: 'not-an-object',
      },
    } as unknown as EngineConfig;

    const clean = sanitizeEngineConfig(corrupted);
    expect(clean.layout).toBe('I6');
    expect(clean.fuelType).toBe('diesel');
    expect(clean.blockMaterial).toBe('cgi');
    expect(clean.headMaterial).toBe('cgi');
    expect(clean.pistonMaterial).toBe('forged_steel');
    expect(clean.camProfile).toBe('balanced');
    expect(clean.coolingSystem).toBe('heavy_duty');
    expect(clean.lubricationSystem).toBe('standard');
    expect(clean.aspiration).toBe('single_turbo');

    const geom = computeGeometry(clean);
    expect(Number.isFinite(geom.estimatedDryMassKg)).toBe(true);
    expect(geom.estimatedDryMassKg).toBeGreaterThan(200);

    const op = evaluateOperatingPoint(clean, 1400, 0.8);
    expect(Number.isFinite(op.torqueNm)).toBe(true);
    expect(op.energyBalance.relativeError).toBeLessThan(1e-6);

    // Direct sanitizeEcuCalibration checks on invalid/junk payloads
    expect(sanitizeEcuCalibration(null, hd13)).toBeUndefined();
    expect(sanitizeEcuCalibration('corrupted', hd13)).toBeUndefined();
    expect(sanitizeEcuCalibration([1, 2, 3], hd13)).toBeUndefined();
    expect(sanitizeEcuCalibration({ unrelated: true }, hd13)).toBeUndefined();
    const repaired = sanitizeEcuCalibration(corrupted.ecuCalibration, hd13);
    expect(repaired).toBeDefined();
    expect(repaired!.rpmAxis.length).toBeGreaterThanOrEqual(2);
    expect(repaired!.loadAxis.length).toBeGreaterThanOrEqual(2);
    expect(repaired!.fuelMapKg.length).toBe(repaired!.rpmAxis.length);
    expect(repaired!.fuelMapKg[0]!.length).toBe(repaired!.loadAxis.length);
  });
});
