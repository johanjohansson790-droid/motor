import { describe, expect, it } from 'vitest';
import {
  computeGeometry,
  generateBsfcContourMap,
  generateCompressorMapGeometry,
  REFERENCE_ENGINES,
  runDynamometerTest,
  runWotSweep,
  type AspirationType,
} from '../../src/sim';

describe('Phase 2 Level 2 Turbocharger Maps, Lag & BSFC Contour Grid', () => {
  const hd13 = REFERENCE_ENGINES.find((e) => e.id === 'ref-hd13-i6')!;

  it('generates clearly labeled synthetic compressor maps for all 6 aspiration topologies', () => {
    const types: AspirationType[] = [
      'naturally_aspirated',
      'single_turbo',
      'twin_turbo',
      'sequential_turbo',
      'vgt_turbo',
      'compound_turbo',
    ];

    for (const asp of types) {
      const cfg = { ...hd13, aspiration: asp };
      const geom = computeGeometry(cfg);
      const mapGeo = generateCompressorMapGeometry(cfg, geom);
      expect(mapGeo.isSyntheticMap).toBe(true);
      expect(mapGeo.surgeLine.length).toBeGreaterThan(10);
      expect(mapGeo.chokeLine.length).toBeGreaterThan(10);
      expect(mapGeo.speedLines.length).toBe(5);
      expect(mapGeo.efficiencyIslands.length).toBeGreaterThanOrEqual(3);

      const sweep = runWotSweep(cfg, undefined, 100);
      expect(sweep.peakPower.powerW).toBeGreaterThan(90_000);
      for (const pt of sweep.points) {
        expect(pt.compressor.isSyntheticMap).toBe(true);
        expect(pt.energyBalance.relativeError).toBeLessThan(1e-6);
      }
    }
  });

  it('detects choke on severely undersized turbo and surge on heavily oversized high-boost turbo', () => {
    const tinyTurbo = {
      ...hd13,
      aspiration: 'single_turbo' as const,
      turboSizeFactor: 0.65,
      targetBoostPa: 2.8e5,
      redlineRpm: 2500,
    };
    const tinySweep = runWotSweep(tinyTurbo, undefined, 50);
    expect(tinySweep.hasCompressorChoke).toBe(true);

    const hugeTurbo = {
      ...hd13,
      aspiration: 'vgt_turbo' as const,
      turboSizeFactor: 1.55,
      targetBoostPa: 3.1e5,
    };
    const hugeSweep = runWotSweep(hugeTurbo, undefined, 50);
    // Low-speed high-PR point on oversized compressor enters surge region
    expect(hugeSweep.hasCompressorSurge).toBe(true);
  });

  it('models physically realistic turbo lag where larger inertia / single turbo lags more than smaller / VGT', () => {
    const singleBig = {
      ...hd13,
      aspiration: 'single_turbo' as const,
      turboSizeFactor: 1.30,
    };
    const vgtMatched = {
      ...hd13,
      aspiration: 'vgt_turbo' as const,
      turboSizeFactor: 0.90,
    };

    const runBig = runDynamometerTest(singleBig, {
      mode: 'transient_tip_in',
      durationS: 8,
      targetRpm: 1250,
    });
    const runVgt = runDynamometerTest(vgtMatched, {
      mode: 'transient_tip_in',
      durationS: 8,
      targetRpm: 1250,
    });

    expect(runBig.summary.boostRiseTime10To90S).not.toBeNull();
    expect(runVgt.summary.boostRiseTime10To90S).not.toBeNull();
    expect(runBig.summary.boostRiseTime10To90S!).toBeGreaterThan(
      runVgt.summary.boostRiseTime10To90S!,
    );
    expect(runVgt.summary.maxTurboSpeedRpm).toBeGreaterThan(40_000);
  });

  it('executes cold start (-15 C) with elevated cold-oil viscosity FMEP that drops during warm-up', () => {
    const coldRun = runDynamometerTest(hd13, {
      mode: 'cold_start',
      durationS: 20,
      sampleIntervalS: 0.5,
    });

    const first = coldRun.samples[0]!;
    const last = coldRun.samples[coldRun.samples.length - 1]!;

    expect(first.thermal.oilTempK).toBeCloseTo(258.15, 1); // -15 C
    expect(first.thermal.oilViscosityFmepFactor).toBeGreaterThan(1.35);
    expect(last.thermal.oilTempK).toBeGreaterThan(first.thermal.oilTempK + 1.5);
    expect(last.thermal.pistonTempK).toBeGreaterThan(first.thermal.pistonTempK + 20);
    expect(last.thermal.pistonTempK).toBeGreaterThan(last.thermal.coolantTempK);
    expect(last.thermal.oilViscosityFmepFactor).toBeLessThan(
      first.thermal.oilViscosityFmepFactor,
    );
  });

  it('executes engine braking sweep with realistic negative retarding torque & power', () => {
    const brakeRun = runDynamometerTest(hd13, {
      mode: 'engine_brake',
      durationS: 8,
      sampleIntervalS: 0.2,
    });

    expect(brakeRun.summary.peakBrakingPowerW).not.toBeNull();
    expect(brakeRun.summary.peakBrakingPowerW!).toBeGreaterThan(100_000); // > 100 kW HD retarding power
    expect(brakeRun.samples[0]!.operatingPoint.torqueNm).toBeLessThan(-500);
  });

  it('generates a valid 2D BSFC contour map with sweet spot below WOT ceiling', () => {
    const map = generateBsfcContourMap(hd13);
    expect(map.rpmAxis.length).toBe(19);
    expect(map.bmepAxisPa.length).toBe(14);
    expect(map.minBsfc.bsfcKgPerJ).toBeGreaterThan(0);

    const minBsfcGkWh = map.minBsfc.bsfcKgPerJ * 3.6e9;
    expect(minBsfcGkWh).toBeGreaterThan(170);
    expect(minBsfcGkWh).toBeLessThan(205);
  });
});
