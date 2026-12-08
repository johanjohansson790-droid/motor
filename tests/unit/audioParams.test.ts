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

  it('derives accurate firingEventsDeg across V8 cross-plane, I6, Boxer UEL, I5 warble, and V10 howl', () => {
    const cyclicGaps = (angles: number[]): number[] => {
      const sorted = [...angles].sort((a, b) => a - b);
      return sorted
        .map((a, i) => {
          const next = sorted[(i + 1) % sorted.length]!;
          const diff = (next - a + 720) % 720;
          return Math.round(diff * 100) / 100;
        })
        .sort((a, b) => a - b);
    };

    // 1. 90° Cross-Plane V8 (Scania [1,5,4,2,6,3,7,8]): uneven 90°/180°/180°/270° per-bank intervals
    const v8Aud = computeProceduralAudioParams({
      layout: 'V8',
      cylinders: 8,
      firingOrder: [1, 5, 4, 2, 6, 3, 7, 8],
      fuelType: 'diesel',
      displacementM3: 0.0164,
      rpm: 1200,
      loadRatio: 0.8,
      boostGaugePa: 1.8e5,
      exhaustPressurePa: 220_000,
      isEngineBraking: false,
    });
    expect(v8Aud.firingEventsDeg).toHaveLength(8);
    const v8Bank0 = v8Aud.firingEventsDeg.filter((e) => e.bank === 0).map((e) => e.angleDeg);
    const v8Bank1 = v8Aud.firingEventsDeg.filter((e) => e.bank === 1).map((e) => e.angleDeg);
    expect(v8Bank0).toHaveLength(4);
    expect(v8Bank1).toHaveLength(4);
    expect(cyclicGaps(v8Bank0)).toEqual([90, 180, 180, 270]);
    expect(cyclicGaps(v8Bank1)).toEqual([90, 180, 180, 270]);
    // Consecutive 90° same-bank pulses get reinforced collector weight > 1.1
    expect(Math.max(...v8Aud.firingEventsDeg.map((e) => e.weight))).toBeGreaterThan(1.1);

    // Classic US cross-plane V8 firing order [1,8,4,3,6,5,7,2] also yields true uneven bank intervals
    const usV8Aud = computeProceduralAudioParams({
      layout: 'V8',
      cylinders: 8,
      firingOrder: [1, 8, 4, 3, 6, 5, 7, 2],
      fuelType: 'gasoline',
      displacementM3: 0.0062,
      rpm: 1400,
      loadRatio: 0.7,
      boostGaugePa: 0,
      exhaustPressurePa: 112_000,
      isEngineBraking: false,
    });
    const usBank0 = usV8Aud.firingEventsDeg.filter((e) => e.bank === 0).map((e) => e.angleDeg);
    expect(cyclicGaps(usBank0)).toEqual([90, 180, 180, 270]);

    // 2. Balanced I6 ([1,5,3,6,2,4]): single bank, strictly uniform 120° intervals
    const i6Aud = computeProceduralAudioParams({
      layout: 'I6',
      cylinders: 6,
      firingOrder: [1, 5, 3, 6, 2, 4],
      fuelType: 'diesel',
      displacementM3: 0.0128,
      rpm: 1200,
      loadRatio: 0.8,
      boostGaugePa: 1.8e5,
      exhaustPressurePa: 220_000,
      isEngineBraking: false,
    });
    expect(i6Aud.firingEventsDeg).toHaveLength(6);
    expect(i6Aud.firingEventsDeg.every((e) => e.bank === 0)).toBe(true);
    expect(cyclicGaps(i6Aud.firingEventsDeg.map((e) => e.angleDeg))).toEqual([
      120, 120, 120, 120, 120, 120,
    ]);

    // 3. Boxer (flat-6 & flat-4): dual-bank unequal-length header pulse asymmetry
    const boxer6Aud = computeProceduralAudioParams({
      layout: 'BOXER',
      cylinders: 6,
      firingOrder: [1, 6, 2, 4, 3, 5],
      fuelType: 'gasoline',
      displacementM3: 0.0036,
      rpm: 2200,
      loadRatio: 0.75,
      boostGaugePa: 0.8e5,
      exhaustPressurePa: 150_000,
      isEngineBraking: false,
    });
    expect(boxer6Aud.firingEventsDeg).toHaveLength(6);
    const boxer6Gaps = cyclicGaps(boxer6Aud.firingEventsDeg.map((e) => e.angleDeg));
    expect(Math.max(...boxer6Gaps)).toBeGreaterThan(Math.min(...boxer6Gaps) + 15);
    expect(boxer6Aud.firingEventsDeg.filter((e) => e.bank === 1)).toHaveLength(3);

    const boxer4Aud = computeProceduralAudioParams({
      layout: 'BOXER',
      cylinders: 4,
      firingOrder: [1, 3, 2, 4],
      fuelType: 'gasoline',
      displacementM3: 0.0025,
      rpm: 2400,
      loadRatio: 0.8,
      boostGaugePa: 1.1e5,
      exhaustPressurePa: 165_000,
      isEngineBraking: false,
    });
    expect(boxer4Aud.firingEventsDeg).toHaveLength(4);
    expect(boxer4Aud.firingEventsDeg.map((e) => e.bank)).toEqual([0, 0, 1, 1]);

    // 4. I5 ([1,2,4,5,3]): 5 single-bank events spaced 144° for unmistakable I5 warble
    const i5Aud = computeProceduralAudioParams({
      layout: 'I5',
      cylinders: 5,
      firingOrder: [1, 2, 4, 5, 3],
      fuelType: 'gasoline',
      displacementM3: 0.0025,
      rpm: 3000,
      loadRatio: 0.85,
      boostGaugePa: 1.2e5,
      exhaustPressurePa: 175_000,
      isEngineBraking: false,
    });
    expect(i5Aud.firingEventsDeg).toHaveLength(5);
    expect(i5Aud.firingEventsDeg.every((e) => e.bank === 0)).toBe(true);
    expect(cyclicGaps(i5Aud.firingEventsDeg.map((e) => e.angleDeg))).toEqual([
      144, 144, 144, 144, 144,
    ]);

    // 5. V10 ([1,6,5,10,2,7,3,8,4,9]): 10 events, alternating twin I5 banks at 72° total / 144° per bank
    const v10Aud = computeProceduralAudioParams({
      layout: 'V10',
      cylinders: 10,
      firingOrder: [1, 6, 5, 10, 2, 7, 3, 8, 4, 9],
      fuelType: 'gasoline',
      displacementM3: 0.0052,
      rpm: 5000,
      loadRatio: 0.9,
      boostGaugePa: 0,
      exhaustPressurePa: 125_000,
      isEngineBraking: false,
    });
    expect(v10Aud.firingEventsDeg).toHaveLength(10);
    expect(v10Aud.firingEventsDeg.map((e) => e.bank)).toEqual([0, 1, 0, 1, 0, 1, 0, 1, 0, 1]);
    const v10Bank0 = v10Aud.firingEventsDeg.filter((e) => e.bank === 0).map((e) => e.angleDeg);
    expect(cyclicGaps(v10Bank0)).toEqual([144, 144, 144, 144, 144]);
  });

  it('scales 3-band exhaustFormantsHz with displacement and exhaustRestrictionFactor, and orders combustPulseSharpness by fuel', () => {
    const smallFreeFlow = computeProceduralAudioParams({
      layout: 'I4',
      cylinders: 4,
      firingOrder: [1, 3, 4, 2],
      fuelType: 'gasoline',
      displacementM3: 0.002,
      rpm: 2000,
      loadRatio: 0.75,
      boostGaugePa: 0,
      exhaustPressurePa: 112_000,
      isEngineBraking: false,
      exhaustRestrictionFactor: 0.75,
      aspiration: 'naturally_aspirated',
    });

    const largeFreeFlow = computeProceduralAudioParams({
      layout: 'I6',
      cylinders: 6,
      firingOrder: [1, 5, 3, 6, 2, 4],
      fuelType: 'diesel',
      displacementM3: 0.016,
      rpm: 1500,
      loadRatio: 0.75,
      boostGaugePa: 1.8e5,
      exhaustPressurePa: 230_000,
      isEngineBraking: false,
      exhaustRestrictionFactor: 0.75,
      aspiration: 'single_turbo',
    });

    const largeRestricted = computeProceduralAudioParams({
      layout: 'I6',
      cylinders: 6,
      firingOrder: [1, 5, 3, 6, 2, 4],
      fuelType: 'diesel',
      displacementM3: 0.016,
      rpm: 1500,
      loadRatio: 0.75,
      boostGaugePa: 1.8e5,
      exhaustPressurePa: 290_000,
      isEngineBraking: false,
      exhaustRestrictionFactor: 1.4,
      aspiration: 'single_turbo',
    });

    const h2Same = computeProceduralAudioParams({
      layout: 'I6',
      cylinders: 6,
      firingOrder: [1, 5, 3, 6, 2, 4],
      fuelType: 'hydrogen',
      displacementM3: 0.0128,
      rpm: 1500,
      loadRatio: 0.75,
      boostGaugePa: 1.8e5,
      exhaustPressurePa: 220_000,
      isEngineBraking: false,
    });

    // Strict formant ordering f1 < f2 < f3
    expect(smallFreeFlow.exhaustFormantsHz[0]).toBeLessThan(smallFreeFlow.exhaustFormantsHz[1]);
    expect(smallFreeFlow.exhaustFormantsHz[1]).toBeLessThan(smallFreeFlow.exhaustFormantsHz[2]);

    // Larger displacement lowers all 3 exhaust resonant formants
    for (let i = 0; i < 3; i++) {
      expect(largeFreeFlow.exhaustFormantsHz[i]!).toBeLessThan(
        smallFreeFlow.exhaustFormantsHz[i]!,
      );
      // Higher exhaustRestrictionFactor (DPF+SCR muffler) shifts formants lower vs free-flow
      expect(largeRestricted.exhaustFormantsHz[i]!).toBeLessThan(
        largeFreeFlow.exhaustFormantsHz[i]!,
      );
    }

    // Combustion pulse sharpness ordering: crisp CI diesel > fast H2 > smooth SI gasoline
    expect(largeFreeFlow.combustPulseSharpness).toBeGreaterThan(h2Same.combustPulseSharpness);
    expect(h2Same.combustPulseSharpness).toBeGreaterThan(smallFreeFlow.combustPulseSharpness);
  });

  it('triggers wastegate lift-off flutter on rapid throttle lift under boost and stays silent otherwise', () => {
    const baseBoosted = {
      layout: 'I6' as const,
      cylinders: 6,
      firingOrder: [1, 5, 3, 6, 2, 4],
      fuelType: 'diesel' as const,
      displacementM3: 0.0128,
      rpm: 1650,
      loadRatio: 0.2,
      boostGaugePa: 1.7e5,
      exhaustPressurePa: 210_000,
      isEngineBraking: false,
      turboSpeedRpm: 94_000,
      aspiration: 'vgt_turbo' as const,
    };

    const rapidLift = computeProceduralAudioParams({
      ...baseBoosted,
      throttleDeltaPerS: -3.8,
    });
    const steadyThrottle = computeProceduralAudioParams({
      ...baseBoosted,
      throttleDeltaPerS: 0,
    });
    const lowBoostLift = computeProceduralAudioParams({
      ...baseBoosted,
      boostGaugePa: 0.18e5,
      throttleDeltaPerS: -4.0,
    });
    const naLift = computeProceduralAudioParams({
      ...baseBoosted,
      aspiration: 'naturally_aspirated',
      throttleDeltaPerS: -4.0,
    });

    expect(rapidLift.wastegateFlutterGain).toBeGreaterThan(0.35);
    expect(rapidLift.wastegateFlutterHz).toBeGreaterThanOrEqual(11);
    expect(rapidLift.wastegateFlutterHz).toBeLessThanOrEqual(22);

    expect(steadyThrottle.wastegateFlutterGain).toBe(0);
    expect(steadyThrottle.wastegateFlutterHz).toBe(0);
    expect(lowBoostLift.wastegateFlutterGain).toBe(0);
    expect(naLift.wastegateFlutterGain).toBe(0);
  });

  it('synthesizes starter cranking and catch-fire flare parameters from starterPhase', () => {
    const base = {
      layout: 'I6' as const,
      cylinders: 6,
      firingOrder: [1, 5, 3, 6, 2, 4],
      fuelType: 'diesel' as const,
      displacementM3: 0.0128,
      loadRatio: 0.3,
      boostGaugePa: 0,
      exhaustPressurePa: 103_000,
      isEngineBraking: false,
    };

    const cranking = computeProceduralAudioParams({
      ...base,
      rpm: 180,
      starterPhase: 'cranking',
    });
    const catchFire = computeProceduralAudioParams({
      ...base,
      rpm: 680,
      starterPhase: 'catch_fire',
    });
    const running = computeProceduralAudioParams({
      ...base,
      rpm: 680,
      starterPhase: 'none',
    });

    // Cranking honors slow 180 rpm -> 9 Hz compression cadence & strong 24V starter whine
    expect(cranking.firingFreqHz).toBeCloseTo(9, 4);
    expect(cranking.starterCrankGain).toBeGreaterThan(0.6);
    expect(cranking.starterMotorHz).toBeGreaterThan(450);
    expect(cranking.starterCatchFlare).toBe(0);

    // Catch-fire flares combustion bark while starter disengages
    expect(catchFire.starterCatchFlare).toBeGreaterThan(0.65);
    expect(catchFire.starterCrankGain).toBeLessThan(cranking.starterCrankGain);
    expect(catchFire.exhaustCutoffHz).toBeGreaterThan(running.exhaustCutoffHz);

    // Normal running has zero starter audio
    expect(running.starterCrankGain).toBe(0);
    expect(running.starterMotorHz).toBe(0);
    expect(running.starterCatchFlare).toBe(0);
  });

  it('produces AMT shift torque-cut, pneumatic hiss, and boost dump flutter when isShifting is active', () => {
    const g = computeGeometry(hd13);
    const op = evaluateOperatingPoint(hd13, 1500, 0.85, undefined, g);

    const normalSnap = toAudioSnapshot(
      op,
      hd13.layout,
      g.cylinders,
      g.firingOrder,
      hd13.fuelType,
      g.totalDisplacementM3,
      hd13.injectionPressurePa,
      {
        isShifting: false,
        activeGear: 6,
        aspiration: hd13.aspiration,
        exhaustRestrictionFactor: hd13.exhaustRestrictionFactor,
      },
    );
    const shiftingSnap = toAudioSnapshot(
      op,
      hd13.layout,
      g.cylinders,
      g.firingOrder,
      hd13.fuelType,
      g.totalDisplacementM3,
      hd13.injectionPressurePa,
      {
        isShifting: true,
        activeGear: 6,
        aspiration: hd13.aspiration,
        exhaustRestrictionFactor: hd13.exhaustRestrictionFactor,
      },
    );

    const normalAud = computeProceduralAudioParams(normalSnap);
    const shiftingAud = computeProceduralAudioParams(shiftingSnap);

    expect(normalAud.shiftCutFactor).toBe(1);
    expect(normalAud.shiftHissGain).toBe(0);

    expect(shiftingAud.shiftCutFactor).toBeGreaterThan(0.15);
    expect(shiftingAud.shiftCutFactor).toBeLessThan(0.35);
    expect(shiftingAud.shiftHissGain).toBeGreaterThan(0.3);
    // Shifting under boost also triggers crisp boost dump flutter
    expect(shiftingAud.wastegateFlutterGain).toBeGreaterThan(0.15);
  });
});
