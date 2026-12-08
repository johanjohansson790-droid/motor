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

  it('holds target RPM and load accurately in constant_torque and constant_power modes without stalling', () => {
    const ctRun = runDynamometerTest(hd13, {
      mode: 'constant_torque',
      durationS: 8,
      targetRpm: 1400,
      targetTorqueNm: 1800,
      sampleIntervalS: 0.2,
    });
    const cpRun = runDynamometerTest(hd13, {
      mode: 'constant_power',
      durationS: 8,
      targetRpm: 1400,
      targetPowerW: 260_000,
      sampleIntervalS: 0.2,
    });

    // Neither mode ever stalls toward 450 rpm
    for (const s of ctRun.samples) {
      expect(s.rpm).toBeGreaterThan(1340);
      expect(s.rpm).toBeLessThan(1460);
    }
    for (const s of cpRun.samples) {
      expect(s.rpm).toBeGreaterThan(1340);
      expect(s.rpm).toBeLessThan(1460);
    }

    // Converged steady tail hits target torque and power within ±2%
    const ctEnd = ctRun.samples[ctRun.samples.length - 1]!;
    expect(Math.abs(ctEnd.rpm - 1400) / 1400).toBeLessThan(0.02);
    expect(Math.abs(ctEnd.operatingPoint.torqueNm - 1800) / 1800).toBeLessThan(0.02);

    const cpEnd = cpRun.samples[cpRun.samples.length - 1]!;
    expect(Math.abs(cpEnd.rpm - 1400) / 1400).toBeLessThan(0.02);
    expect(Math.abs(cpEnd.operatingPoint.brakePowerW - 260_000) / 260_000).toBeLessThan(0.02);
  });

  it('cranks cold_start from 0 rpm to catch-fire, produces >2x VEB+ braking vs exhaust_brake, and runs 240s endurance soak', () => {
    const coldRun = runDynamometerTest(hd13, {
      mode: 'cold_start',
      durationS: 20,
      sampleIntervalS: 0.2,
    });
    expect(coldRun.samples[0]!.rpm).toBe(0);
    expect(coldRun.summary.crankTimeToFireS).not.toBeNull();
    expect(coldRun.summary.crankTimeToFireS!).toBeGreaterThan(0.8);
    expect(coldRun.summary.crankTimeToFireS!).toBeLessThan(4.0);
    expect(coldRun.summary.peakColdFmepPa).not.toBeNull();
    expect(coldRun.summary.peakColdFmepPa!).toBeGreaterThan(1.4e5);
    expect(coldRun.samples[coldRun.samples.length - 1]!.rpm).toBeGreaterThan(900);

    // Warm start cranks faster than arctic cold start and executes a snap blip returning to idle
    const warmRun = runDynamometerTest(hd13, { mode: 'warm_start', sampleIntervalS: 0.2 });
    expect(warmRun.samples[0]!.rpm).toBe(0);
    expect(warmRun.summary.crankTimeToFireS!).toBeLessThan(coldRun.summary.crankTimeToFireS!);
    expect(Math.max(...warmRun.samples.map((s) => s.rpm))).toBeGreaterThan(hd13.idleRpm + 500);
    expect(warmRun.samples[warmRun.samples.length - 1]!.rpm).toBeLessThan(hd13.idleRpm + 100);

    // Engine brake: VEB+ delivers > 2x retarding power of standard exhaust brake
    const exhRun = runDynamometerTest(hd13, {
      mode: 'engine_brake',
      durationS: 6,
      sampleIntervalS: 0.2,
      engineBrakeType: 'exhaust_brake',
    });
    const vebRun = runDynamometerTest(hd13, {
      mode: 'engine_brake',
      durationS: 6,
      sampleIntervalS: 0.2,
      engineBrakeType: 'veb_plus',
    });
    expect(vebRun.summary.peakBrakingPowerW!).toBeGreaterThan(
      exhRun.summary.peakBrakingPowerW! * 2.0,
    );

    // Endurance full-load defaults to 240 s soak and tracks torque rise on transient_tip_in
    const enduranceRun = runDynamometerTest(hd13, { mode: 'endurance_full_load' });
    expect(enduranceRun.durationS).toBe(240);
    expect(enduranceRun.samples.length).toBeGreaterThan(200);

    const tipInRun = runDynamometerTest(hd13, {
      mode: 'transient_tip_in',
      targetRpm: 1250,
      durationS: 8,
    });
    expect(tipInRun.summary.boostRiseTime10To90S).not.toBeNull();
    expect(tipInRun.summary.torqueRiseTime10To90S).not.toBeNull();
    expect(tipInRun.summary.torqueRiseTime10To90S!).toBeGreaterThan(0.1);
  });
});
