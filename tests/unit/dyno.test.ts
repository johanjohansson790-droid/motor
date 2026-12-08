import { describe, expect, it } from 'vitest';
import {
  exportDynoRunToCsv,
  exportDynoRunToJson,
  REFERENCE_ENGINES,
  runDynamometerTest,
  type DynoTestMode,
} from '../../src/sim';

describe('Deterministic Dynamometer & Export', () => {
  const hd13 = REFERENCE_ENGINES.find((e) => e.id === 'ref-hd13-i6')!;

  it('produces bit-identical results across repeated runs (strict determinism)', () => {
    const opts = {
      mode: 'wot_sweep' as const,
      dtS: 0.01,
      durationS: 8,
      sampleIntervalS: 0.2,
      createdAt: 1_700_000_000_000,
      runId: 'det-run-1',
    };

    const runA = runDynamometerTest(hd13, opts);
    const runB = runDynamometerTest(hd13, opts);

    expect(runA).toEqual(runB);
    expect(runA.samples.length).toBeGreaterThan(20);
  });

  it('remains independent of UI sampling interval (framerate invariance)', () => {
    // Same physics dt (0.01 s), different recording/UI sampling rates (0.1 s vs 0.5 s)
    const runFastUi = runDynamometerTest(hd13, {
      mode: 'steady_state',
      dtS: 0.01,
      durationS: 5,
      sampleIntervalS: 0.1,
      targetRpm: 1400,
      throttle: 0.9,
      createdAt: 1000,
      runId: 'inv-1',
    });

    const runSlowUi = runDynamometerTest(hd13, {
      mode: 'steady_state',
      dtS: 0.01,
      durationS: 5,
      sampleIntervalS: 0.5,
      targetRpm: 1400,
      throttle: 0.9,
      createdAt: 1000,
      runId: 'inv-1',
    });

    // Final thermal & mechanical state at t=5.0 s must be bit-identical
    const lastFast = runFastUi.samples[runFastUi.samples.length - 1]!;
    const lastSlow = runSlowUi.samples[runSlowUi.samples.length - 1]!;
    expect(lastFast.timeS).toBe(lastSlow.timeS);
    expect(lastFast.rpm).toBe(lastSlow.rpm);
    expect(lastFast.operatingPoint.torqueNm).toBe(lastSlow.operatingPoint.torqueNm);
    expect(lastFast.thermal.coolantTempK).toBe(lastSlow.thermal.coolantTempK);
    expect(lastFast.thermal.oilTempK).toBe(lastSlow.thermal.oilTempK);
    expect(runFastUi.summary.maxCoolantTempK).toBe(runSlowUi.summary.maxCoolantTempK);
  });

  it('executes all 5 Phase 1 dynamometer test modes with valid thermal rise', () => {
    const modes: DynoTestMode[] = [
      'wot_sweep',
      'steady_state',
      'step_load',
      'constant_torque',
      'constant_power',
    ];

    for (const mode of modes) {
      const run = runDynamometerTest(hd13, {
        mode,
        durationS: 6,
        targetRpm: 1400,
        throttle: 0.85,
        targetTorqueNm: 1800,
        targetPowerW: 260_000,
      });

      expect(run.samples.length).toBeGreaterThan(10);
      expect(run.summary.peakPowerW).toBeGreaterThan(100_000);
      expect(run.summary.peakTorqueNm).toBeGreaterThan(800);
      expect(run.summary.maxCoolantTempK).toBeGreaterThan(350);
      expect(run.summary.maxExhaustTempK).toBeGreaterThan(450);
    }
  });

  it('exports valid CSV and JSON with no NaN tokens', () => {
    const run = runDynamometerTest(hd13, {
      mode: 'wot_sweep',
      durationS: 6,
      sampleIntervalS: 0.25,
    });

    const csv = exportDynoRunToCsv(run);
    const lines = csv.trim().split('\n');
    expect(lines.length).toBe(run.samples.length + 1);
    expect(lines[0]).toContain('turbo_rpm');
    expect(lines[0]).toContain('piston_temp_C');
    expect(csv).not.toContain('NaN');
    expect(csv).not.toContain('Infinity');

    const json = exportDynoRunToJson(run);
    const parsed = JSON.parse(json) as { schemaVersion: number; samples: unknown[] };
    expect(parsed.schemaVersion).toBe(2);
    expect(parsed.samples.length).toBe(run.samples.length);
  });
});
