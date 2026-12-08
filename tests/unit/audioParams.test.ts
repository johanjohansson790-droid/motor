import { describe, expect, it } from 'vitest';
import {
  computeGeometry,
  computeProceduralAudioParams,
  evaluateOperatingPoint,
  REFERENCE_ENGINES,
  toAudioSnapshot,
} from '../../src/sim';

describe('Phase 3 Procedural Physics-Driven Engine Audio Parameters', () => {
  const hd13 = REFERENCE_ENGINES.find((e) => e.id === 'ref-hd13-i6')!;
  const v8_16 = REFERENCE_ENGINES.find((e) => e.id === 'ref-v8-16')!;

  it('computes exact four-stroke firing frequency f_fire = (rpm/60)*(cyl/2) and distinct I6 vs 90-deg V8 harmonic spectra', () => {
    const g6 = computeGeometry(hd13);
    const op6 = evaluateOperatingPoint(hd13, 1200, 0.85, undefined, g6);
    const snap6 = toAudioSnapshot(
      op6,
      hd13.layout,
      g6.cylinders,
      g6.firingOrder,
      hd13.fuelType,
      g6.totalDisplacementM3,
      hd13.injectionPressurePa,
    );
    const aud6 = computeProceduralAudioParams(snap6);

    const g8 = computeGeometry(v8_16);
    const op8 = evaluateOperatingPoint(v8_16, 1200, 0.85, undefined, g8);
    const snap8 = toAudioSnapshot(
      op8,
      v8_16.layout,
      g8.cylinders,
      g8.firingOrder,
      v8_16.fuelType,
      g8.totalDisplacementM3,
      v8_16.injectionPressurePa,
    );
    const aud8 = computeProceduralAudioParams(snap8);

    // Exact firing frequencies at 1200 rpm: I6 = 60 Hz, V8 = 80 Hz
    expect(aud6.firingFreqHz).toBeCloseTo(60, 4);
    expect(aud8.firingFreqHz).toBeCloseTo(80, 4);

    // 90° Cross-plane V8 must have dramatically stronger 0.5x sub-harmonic burble than balanced I6
    expect(aud8.harmonicGains[0]).toBeGreaterThan(aud6.harmonicGains[0] * 4);
    expect(aud8.acousticProfileTag).toContain('V8');
    expect(aud6.acousticProfileTag).toContain('I6');
  });

  it('differentiates CI diesel clatter from SI gasoline and activates SI knock ping above knock threshold', () => {
    const g = computeGeometry(hd13);
    const dieselOp = evaluateOperatingPoint(hd13, 900, 0.7, undefined, g);
    const dieselAud = computeProceduralAudioParams(
      toAudioSnapshot(
        dieselOp,
        hd13.layout,
        g.cylinders,
        g.firingOrder,
        'diesel',
        g.totalDisplacementM3,
        hd13.injectionPressurePa,
      ),
    );

    const gasAudClean = computeProceduralAudioParams({
      layout: 'I6',
      cylinders: 6,
      firingOrder: g.firingOrder,
      fuelType: 'gasoline',
      displacementM3: 0.003,
      rpm: 900,
      loadRatio: 0.7,
      boostGaugePa: 0,
      exhaustPressurePa: 108_000,
      isEngineBraking: false,
      knockIndex: 0.65,
    });

    const gasAudKnocking = computeProceduralAudioParams({
      layout: 'I6',
      cylinders: 6,
      firingOrder: g.firingOrder,
      fuelType: 'gasoline',
      displacementM3: 0.003,
      rpm: 1500,
      loadRatio: 1.0,
      boostGaugePa: 1.4e5,
      exhaustPressurePa: 180_000,
      isEngineBraking: false,
      knockIndex: 1.15,
    });

    expect(dieselAud.dieselClatterGain).toBeGreaterThan(0.12);
    expect(gasAudClean.dieselClatterGain).toBe(0);
    expect(gasAudClean.siKnockPingGain).toBe(0);
    expect(gasAudKnocking.siKnockPingGain).toBeGreaterThan(0.1);
  });

  it('scales turbo blade whine with turbo RPM, triggers surge flutter on surge, and activates engine brake bark when retarding', () => {
    const lowTurbo = computeProceduralAudioParams({
      layout: 'I6',
      cylinders: 6,
      firingOrder: [1, 5, 3, 6, 2, 4],
      fuelType: 'diesel',
      displacementM3: 0.0128,
      rpm: 1000,
      loadRatio: 0.3,
      boostGaugePa: 0.4e5,
      exhaustPressurePa: 130_000,
      isEngineBraking: false,
      turboSpeedRpm: 35_000,
      isSurge: false,
    });

    const highTurboSurge = computeProceduralAudioParams({
      layout: 'I6',
      cylinders: 6,
      firingOrder: [1, 5, 3, 6, 2, 4],
      fuelType: 'diesel',
      displacementM3: 0.0128,
      rpm: 1500,
      loadRatio: 1.0,
      boostGaugePa: 2.5e5,
      exhaustPressurePa: 310_000,
      isEngineBraking: false,
      turboSpeedRpm: 112_000,
      isSurge: true,
    });

    const engineBrake = computeProceduralAudioParams({
      layout: 'I6',
      cylinders: 6,
      firingOrder: [1, 5, 3, 6, 2, 4],
      fuelType: 'diesel',
      displacementM3: 0.0128,
      rpm: 2100,
      loadRatio: 0,
      boostGaugePa: 0.2e5,
      exhaustPressurePa: 480_000,
      isEngineBraking: true,
      turboSpeedRpm: 45_000,
    });

    expect(highTurboSurge.turboWhineHz).toBeGreaterThan(lowTurbo.turboWhineHz + 2000);
    expect(highTurboSurge.turboWhineGain).toBeGreaterThan(lowTurbo.turboWhineGain);
    expect(highTurboSurge.surgeFlutterRateHz).toBeGreaterThan(7);
    expect(highTurboSurge.surgeFlutterGain).toBeGreaterThan(0.15);

    expect(engineBrake.engineBrakeBarkGain).toBeGreaterThan(0.5);
    expect(engineBrake.combustionGain).toBeLessThan(0.2);
    expect(engineBrake.dieselClatterGain).toBe(0);
  });
});
