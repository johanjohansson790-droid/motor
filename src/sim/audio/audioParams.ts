import { FUEL_SPECS, LAYOUT_SPECS } from '../constants';
import type { EngineAudioSnapshot, StarterPhase } from '../boundaries/futureSystems';
import type { EngineLayout } from '../types';

/**
 * Engine Works — Phase 3/v0.5 Pure Physics-Driven Procedural Acoustic Parameter Model
 *
 * Strictly independent of Web Audio API / browser globals so every firing frequency,
 * crank-angle firing sequence, layout harmonic signature (I6 vs 90° cross-plane V8 vs
 * I5/Boxer/V10/V12), 3-band exhaust formants, diesel clatter, turbo blade whistle,
 * wastegate lift-off flutter, starter cranking, AMT shift cut/hiss, and engine-brake
 * bark can be verified deterministically in Node.
 */

export interface FiringEventAcoustic {
  /** Crank angle (0..720 deg) when this cylinder's blowdown/combustion pulse arrives */
  angleDeg: number;
  /** Cylinder bank index (0 = inline / bank A, 1 = bank B) */
  bank: 0 | 1;
  /** Relative acoustic pulse weight / collector impedance asymmetry (0.7..1.25) */
  weight: number;
}

export interface ProceduralAudioParams {
  /** Fundamental firing frequency f_fire = (rpm / 60) * (cylinders / 2) in Hz */
  firingFreqHz: number;
  /** Crankshaft rotation frequency f_crank = rpm / 60 in Hz */
  crankFreqHz: number;
  /** Harmonic oscillator frequency multipliers relative to firingFreqHz */
  harmonicRatios: [number, number, number, number];
  /** Relative gain weights for the 4 firing oscillators (0..1) */
  harmonicGains: [number, number, number, number];
  /** Human-readable acoustic layout profile label */
  acousticProfileTag: string;
  /** Low-pass exhaust resonant filter cutoff (Hz) */
  exhaustCutoffHz: number;
  /** Low-pass exhaust filter Q resonance */
  exhaustFilterQ: number;
  /** Main combustion pulse amplitude (0..1) */
  combustionGain: number;
  /** High-pressure CI diesel injection clatter gain (0..1) */
  dieselClatterGain: number;
  /** Diesel clatter center frequency (Hz) */
  dieselClatterCenterHz: number;
  /** Spark-ignition metallic detonation/knock ping gain (0..1, >0 only when knockIndex > 0.92) */
  siKnockPingGain: number;
  /** Audible turbocharger compressor/turbine blade-pass whine frequency (Hz) */
  turboWhineHz: number;
  /** Turbo whine gain (0..1) */
  turboWhineGain: number;
  /** Compressor surge flutter LFO rate (Hz); 0 when not surging */
  surgeFlutterRateHz: number;
  /** Compressor surge flutter depth (0..1) */
  surgeFlutterGain: number;
  /** Compression-release / exhaust engine-brake bark gain (0..1) */
  engineBrakeBarkGain: number;
  /** Engine-brake bark fundamental frequency (Hz) */
  engineBrakeBarkHz: number;
  /** Broadband intake air & mechanical valvetrain noise gain (0..1) */
  mechanicalNoiseGain: number;
  /** Crank-angle ordered firing events over the 720 deg 4-stroke cycle */
  firingEventsDeg: FiringEventAcoustic[];
  /** Combustion pressure-rise sharpness (0..1: crisp CI diesel > fast H2 > smooth SI) */
  combustPulseSharpness: number;
  /** 3-band exhaust muffler / collector / tailpipe resonant formant frequencies [f1, f2, f3] in Hz */
  exhaustFormantsHz: [number, number, number];
  /** Lift-off wastegate / compressor flutter gain (0..1) on rapid throttle lift under boost */
  wastegateFlutterGain: number;
  /** Lift-off wastegate / BOV flutter rate (Hz); 0 when inactive */
  wastegateFlutterHz: number;
  /** 24V starter motor whine & slow compression-stroke cranking gain (0..1) */
  starterCrankGain: number;
  /** Starter motor gear-mesh frequency (Hz); 0 when inactive */
  starterMotorHz: number;
  /** Catch-fire initial combustion bark flare (0..1) during starterPhase === 'catch_fire' */
  starterCatchFlare: number;
  /** AMT shift torque/fuel-cut multiplier (1.0 normal, ~0.20..0.32 while shifting) */
  shiftCutFactor: number;
  /** Pneumatic AMT shift & charge-air dump hiss gain (0..1) */
  shiftHissGain: number;
}

interface LayoutAcousticProfile {
  ratios: [number, number, number, number];
  gains: [number, number, number, number];
  tag: string;
}

/**
 * Physically distinct harmonic templates per engine architecture:
 * - I6: Smooth, even 120° firing — clean fundamental (1.0x) + strong 2.0x & 3.0x baritone overtones.
 * - 90° Cross-Plane V8: Uneven bank-to-bank firing cadence produces unmistakable 0.5x & 1.5x sub-harmonics ("V8 burble").
 * - I5: Distinct 0.4x / 0.8x / 1.0x / 2.0x five-cylinder warble.
 * - BOXER: Deep opposed-bank 0.5x & 1.0x pulse.
 * - V10 / V12: High-order harmonic shimmer with strong upper harmonics.
 */
const LAYOUT_PROFILES: Record<EngineLayout, LayoutAcousticProfile> = {
  I3: {
    ratios: [0.667, 1.0, 2.0, 3.0],
    gains: [0.36, 0.95, 0.52, 0.24],
    tag: 'I3 240° Thrum',
  },
  I4: {
    ratios: [0.5, 1.0, 2.0, 3.0],
    gains: [0.22, 0.95, 0.58, 0.30],
    tag: 'I4 180° Pulse',
  },
  I5: {
    ratios: [0.4, 0.8, 1.0, 2.0],
    gains: [0.34, 0.52, 0.92, 0.46],
    tag: 'I5 144° Warble',
  },
  I6: {
    ratios: [0.5, 1.0, 2.0, 3.0],
    gains: [0.10, 1.0, 0.56, 0.32],
    tag: 'I6 120° Heavy Baritone',
  },
  V6: {
    ratios: [0.5, 1.0, 1.5, 2.0],
    gains: [0.26, 0.92, 0.44, 0.42],
    tag: '60° V6 Growl',
  },
  V8: {
    ratios: [0.5, 1.0, 1.5, 2.0],
    gains: [0.62, 0.90, 0.48, 0.38],
    tag: '90° V8 Cross-Plane Rumble',
  },
  V10: {
    ratios: [0.5, 1.0, 1.5, 2.5],
    gains: [0.30, 0.94, 0.54, 0.44],
    tag: 'V10 Odd-Bank Howl',
  },
  V12: {
    ratios: [0.5, 1.0, 2.0, 3.0],
    gains: [0.14, 0.96, 0.62, 0.42],
    tag: 'V12 60° Turbine Smooth',
  },
  BOXER: {
    ratios: [0.5, 1.0, 1.5, 2.0],
    gains: [0.54, 0.92, 0.34, 0.38],
    tag: '180° Boxer Pulse',
  },
};

function clamp(v: number, min: number, max: number): number {
  if (!Number.isFinite(v)) return min;
  return Math.min(max, Math.max(min, v));
}

function norm720(angleDeg: number): number {
  const r = angleDeg % 720;
  return r < 0 ? r + 720 : r;
}

/**
 * Checks whether a bank-partitioning predicate produces a genuine 90° cross-plane V8
 * per-bank cadence (cyclic bank intervals spanning both 90° consecutive hits and 270° gaps).
 */
function hasCrossPlaneBankSignature(
  order: readonly number[],
  bankFn: (cyl: number) => 0 | 1,
): boolean {
  if (order.length !== 8) return false;
  const b0Angles: number[] = [];
  const b1Angles: number[] = [];
  for (let i = 0; i < 8; i++) {
    const a = i * 90;
    if (bankFn(order[i]!) === 0) b0Angles.push(a);
    else b1Angles.push(a);
  }
  if (b0Angles.length !== 4 || b1Angles.length !== 4) return false;

  const checkIntervals = (angles: number[]): boolean => {
    let has90 = false;
    let has270 = false;
    for (let i = 0; i < angles.length; i++) {
      const next = angles[(i + 1) % angles.length]!;
      const cur = angles[i]!;
      const gap = norm720(next - cur);
      if (Math.abs(gap - 90) < 1) has90 = true;
      if (Math.abs(gap - 270) < 1) has270 = true;
    }
    return has90 && has270;
  };
  return checkIntervals(b0Angles) && checkIntervals(b1Angles);
}

/**
 * Derives crank-angle ordered firing events (angleDeg, bank, weight) over 0..720 deg
 * from architecture layout, cylinder count, and firing order.
 *
 * Captures:
 * - True uneven 90° cross-plane V8 bank intervals (180°-90°-180°-270° per bank + consecutive-hit collector boost)
 * - Smooth balanced 120° I6 single-bank baritone
 * - Unequal-length (UEL) Boxer header pulse cadence (flat-4 & flat-6)
 * - 144° I5 five-cylinder warble with scavenging pulse modulation
 * - 72° V10 dual interlocking 5-cylinder bank howl & 60° V12 turbine smoothness
 */
export function buildFiringEventsDeg(
  layout: EngineLayout,
  cylinders: number,
  firingOrder: readonly number[],
): FiringEventAcoustic[] {
  const n = Math.max(1, Math.round(cylinders));
  const layoutSpec = LAYOUT_SPECS[layout] ?? LAYOUT_SPECS.I6;
  const isSingleBank = layoutSpec.banks === 1;

  // Sanitize firing order length to match cylinder count
  let order: number[];
  if (
    firingOrder.length === n &&
    firingOrder.every((c) => Number.isFinite(c) && c >= 1)
  ) {
    order = [...firingOrder];
  } else if (layout === 'BOXER' && n === 4) {
    order = [1, 3, 2, 4];
  } else if (layoutSpec.firingOrder.length === n) {
    order = [...layoutSpec.firingOrder];
  } else {
    order = Array.from({ length: n }, (_, i) => i + 1);
  }

  const half = Math.ceil(n / 2);
  const byHalf = (cyl: number): 0 | 1 => (cyl <= half ? 0 : 1);
  const byParity = (cyl: number): 0 | 1 => (cyl % 2 === 1 ? 0 : 1);

  let bankResolver: (cyl: number) => 0 | 1;
  if (isSingleBank) {
    bankResolver = () => 0;
  } else if (layout === 'V8') {
    // Support both European/Scania bank numbering (1..4 / 5..8) and US odd/even numbering
    if (hasCrossPlaneBankSignature(order, byHalf)) {
      bankResolver = byHalf;
    } else if (hasCrossPlaneBankSignature(order, byParity)) {
      bankResolver = byParity;
    } else {
      bankResolver = byHalf;
    }
  } else if (layout === 'BOXER' && n === 4) {
    // Flat-4 [1, 3, 2, 4]: right bank {1, 3} -> 0, left bank {2, 4} -> 1 (bank-paired chop)
    bankResolver = byParity;
  } else {
    // V6, V10, V12, Boxer-6 follow front-to-back bank numbering (1..N/2, N/2+1..N)
    bankResolver = byHalf;
  }

  const stepDeg = 720 / n;
  const rawEvents: Array<{ angleDeg: number; bank: 0 | 1; idx: number }> = [];

  for (let idx = 0; idx < n; idx++) {
    const cyl = order[idx]!;
    const bank = bankResolver(cyl);
    let angleDeg = norm720(idx * stepDeg);

    // Unequal-length (UEL) Boxer exhaust header shifts Bank 1 pulse arrival asymmetrically
    if (layout === 'BOXER' && bank === 1) {
      const uelOffsetDeg = n === 4 ? 18 : 14;
      angleDeg = norm720(angleDeg + uelOffsetDeg);
    }

    rawEvents.push({ angleDeg, bank, idx });
  }

  // Compute previous same-bank angular gap to weight collector pressure reinforcement
  const lastAngleByBank: [number[], number[]] = [[], []];
  for (const ev of rawEvents) {
    lastAngleByBank[ev.bank].push(ev.angleDeg);
  }
  lastAngleByBank[0].sort((a, b) => a - b);
  lastAngleByBank[1].sort((a, b) => a - b);

  const prevSameBankGap = (bank: 0 | 1, angleDeg: number): number => {
    const arr = lastAngleByBank[bank];
    if (arr.length <= 1) return 720;
    const pos = arr.indexOf(angleDeg);
    const prev = arr[(pos - 1 + arr.length) % arr.length]!;
    return norm720(angleDeg - prev);
  };

  const i5Weights = [1.06, 0.94, 1.03, 0.95, 1.07];
  const i6Weights = [1.01, 0.99, 1.0, 1.01, 0.99, 1.0];

  const events: FiringEventAcoustic[] = rawEvents.map((ev) => {
    let weight = 1.0;

    if (layout === 'V8') {
      const bankGap = prevSameBankGap(ev.bank, ev.angleDeg);
      if (bankGap < 120) {
        // 90° consecutive same-bank firing reinforces collector pressure pulse (signature V8 lope)
        weight = 1.18;
      } else if (bankGap > 220) {
        // Post-270° lull pulse arrives into emptied collector
        weight = 0.88;
      } else {
        weight = ev.bank === 0 ? 1.02 : 0.96;
      }
    } else if (layout === 'BOXER') {
      weight = ev.bank === 0 ? 1.08 : 0.90;
    } else if (layout === 'I5') {
      weight = i5Weights[ev.idx % i5Weights.length]!;
    } else if (layout === 'I6') {
      weight = i6Weights[ev.idx % i6Weights.length]!;
    } else if (layout === 'V10') {
      // Interlocking twin I5 banks with subtle odd-bank collector impedance asymmetry
      const bankLocalIdx = Math.floor(ev.idx / 2) % i5Weights.length;
      const baseW = 0.96 + (i5Weights[bankLocalIdx]! - 1.0) * 0.6;
      weight = ev.bank === 0 ? baseW + 0.05 : baseW - 0.03;
    } else if (layout === 'V6') {
      weight = ev.bank === 0 ? 1.05 : 0.95;
    } else if (layout === 'V12') {
      weight = ev.bank === 0 ? 1.01 : 0.99;
    } else if (layout === 'I3') {
      weight = ev.idx === 1 ? 1.04 : 0.98;
    } else if (layout === 'I4') {
      weight = ev.idx === 0 || ev.idx === 3 ? 1.02 : 0.97;
    }

    return {
      angleDeg: Math.round(ev.angleDeg * 100) / 100,
      bank: ev.bank,
      weight: clamp(weight, 0.7, 1.25),
    };
  });

  events.sort((a, b) => a.angleDeg - b.angleDeg);
  return events;
}

/**
 * Projects a physics EngineAudioSnapshot into real-time Web Audio synthesizer parameters.
 */
export function computeProceduralAudioParams(
  snapshot: EngineAudioSnapshot,
): ProceduralAudioParams {
  const starterPhase: StarterPhase = snapshot.starterPhase ?? 'none';
  const isCranking = starterPhase === 'cranking';
  const isCatchFire = starterPhase === 'catch_fire';

  // Preserve 350 rpm floor during normal operation; allow slow 60..350 rpm during starter cranking
  const rpm = isCranking
    ? clamp(snapshot.rpm, 60, 8000)
    : clamp(snapshot.rpm, 350, 8000);
  const cylinders = Math.max(1, Math.round(snapshot.cylinders));
  const load = clamp(snapshot.loadRatio, 0, 1);
  const dispL = clamp(snapshot.displacementM3 * 1000, 0.5, 30);

  const crankFreqHz = rpm / 60;
  const firingFreqHz = crankFreqHz * (cylinders / 2);

  const profile = LAYOUT_PROFILES[snapshot.layout] ?? LAYOUT_PROFILES.I6;
  const fuelSpec = FUEL_SPECS[snapshot.fuelType] ?? FUEL_SPECS.diesel;
  const isCI = fuelSpec.cycleType === 'compression_ignition';
  const isHydrogen = snapshot.fuelType === 'hydrogen';
  const isNA = snapshot.aspiration === 'naturally_aspirated';

  const restrictionFactor = clamp(snapshot.exhaustRestrictionFactor ?? 1.0, 0.65, 1.6);
  const restrictionCutoffScale = Math.pow(1.0 / restrictionFactor, 0.22);

  // Larger displacement engines have deeper resonant exhaust chambers (lower cutoff frequency)
  const sizeDepthFactor = clamp(Math.pow(12.8 / dispL, 0.25), 0.72, 1.45);
  const starterCatchFlare = isCatchFire
    ? clamp(0.72 + 0.24 * load, 0.65, 0.96)
    : 0;

  const exhaustCutoffHz = clamp(
    (155 + firingFreqHz * (2.6 + 2.8 * load) + (isCI ? -35 : isHydrogen ? 120 : 95)) *
      sizeDepthFactor *
      restrictionCutoffScale *
      (1 + 0.18 * starterCatchFlare),
    130,
    3600,
  );
  const exhaustFilterQ = clamp(
    1.2 + 1.8 * load + (snapshot.layout === 'V8' ? 0.5 : 0) + (isHydrogen ? 0.25 : 0),
    1.0,
    4.5,
  );

  // 3-band exhaust manifold / muffler / tailpipe resonant formants (Hz)
  const formantSizeFactor = clamp(Math.pow(12.8 / dispL, 0.28), 0.68, 1.55);
  const formantRestShift = clamp(Math.pow(1.0 / restrictionFactor, 0.30), 0.82, 1.18);
  const aspFormantScale = isNA
    ? 1.12
    : snapshot.aspiration === 'compound_turbo'
      ? 0.88
      : 1.0;
  const exhaustTempSpeedScale = 0.94 + 0.14 * load;
  const f1 = clamp(
    108 * formantSizeFactor * (0.92 + 0.16 * formantRestShift) * exhaustTempSpeedScale,
    62,
    240,
  );
  const f2 = clamp(
    325 * formantSizeFactor * formantRestShift * aspFormantScale * exhaustTempSpeedScale,
    190,
    780,
  );
  const f3 = clamp(
    980 *
      formantSizeFactor *
      formantRestShift *
      aspFormantScale *
      (0.92 + 0.18 * load) *
      (isCI ? 0.92 : isHydrogen ? 1.14 : 1.05),
    550,
    2400,
  );
  const exhaustFormantsHz: [number, number, number] = [f1, f2, f3];

  const isBraking = Boolean(snapshot.isEngineBraking);

  // Combustion voice fades back when engine brake cuts fuel or while starter is still cranking
  const rpmPresence = clamp(0.45 + 0.55 * ((rpm - 500) / 1800), 0.4, 1.0);
  const combustionGain = isCranking
    ? 0.18
    : isBraking
      ? 0.14
      : clamp(
          (0.36 + 0.56 * Math.pow(load, 0.7)) * rpmPresence * (1 + 0.18 * starterCatchFlare),
          0.15,
          0.95,
        );

  // Authentic high-pressure CI Diesel injection clatter (strongest at idle/low-mid RPM & high rail pressure)
  const railBar = (snapshot.injectionPressurePa ?? 180e6) / 1e5;
  const pcpBar = (snapshot.peakCylinderPressurePa ?? 120e5) / 1e5;
  const lowRpmDieselDominance = clamp(1.25 - (rpm - 600) / 2400, 0.35, 1.1);
  const dieselClatterGain =
    isCI && !isBraking
      ? clamp(
          (0.14 + 0.16 * (railBar / 2400) + 0.10 * (pcpBar / 220)) *
            lowRpmDieselDominance *
            (snapshot.fuelType === 'lng_dual_fuel' ? 0.72 : 1.0) *
            (isCranking ? 0.28 : 1.0),
          isCranking ? 0.02 : 0.05,
          0.42,
        )
      : 0;
  const dieselClatterCenterHz = clamp(1150 + 0.35 * rpm + 0.18 * railBar, 1050, 2600);

  // Combustion pulse pressure-rise sharpness (CI diesel crisp > fast H2 > smooth SI)
  const combustPulseSharpness =
    snapshot.fuelType === 'diesel'
      ? clamp(0.78 + 0.08 * (pcpBar / 220) + 0.06 * (railBar / 2400), 0.74, 0.96)
      : snapshot.fuelType === 'lng_dual_fuel'
        ? clamp(0.66 + 0.08 * (pcpBar / 220), 0.62, 0.84)
        : isHydrogen
          ? clamp(0.65 + 0.10 * load, 0.62, 0.80)
          : clamp(
              0.38 + 0.14 * load + (snapshot.fuelType === 'ethanol_e85' ? 0.05 : 0),
              0.34,
              0.58,
            );

  // SI metallic knock ping when detonation margin exceeded
  const knockIdx = snapshot.knockIndex ?? 0;
  const siKnockPingGain =
    !isCI && !isBraking && !isCranking && knockIdx > 0.92
      ? clamp((knockIdx - 0.92) * 1.4, 0, 0.38)
      : 0;

  // Turbocharger compressor blade-pass whine scaled cleanly from actual Level 2 turboSpeedRpm
  const turboRpm = Math.max(0, snapshot.turboSpeedRpm ?? 0);
  const boostBar = Math.max(0, snapshot.boostGaugePa / 1e5);
  // Real 12-blade wheel at 100k rpm = 20 kHz fundamental; audible sub-harmonic blade-pass sits cleanly in 1.2..6.5 kHz
  const turboWhineHz =
    !isNA && turboRpm > 8_000
      ? clamp(850 + (turboRpm / 120_000) * 4900, 900, 6800)
      : 0;
  const turboWhineGain =
    !isNA && turboRpm > 8_000 && boostBar > 0.15
      ? clamp(Math.pow(boostBar / 2.6, 0.9) * (0.06 + 0.14 * load), 0, 0.24)
      : 0;

  // Compressor surge rhythmic flutter ("chu-chu-chu")
  const isSurge = Boolean(snapshot.isSurge);
  const surgeFlutterRateHz = isSurge ? clamp(7.5 + 3.5 * boostBar, 7.5, 14.0) : 0;
  const surgeFlutterGain = isSurge ? clamp(0.18 + 0.12 * boostBar, 0.15, 0.35) : 0;

  // Lift-off wastegate / compressor flutter on rapid throttle close under boost (or AMT shift under boost)
  const throttleDelta = Number.isFinite(snapshot.throttleDeltaPerS)
    ? (snapshot.throttleDeltaPerS as number)
    : 0;
  const isShifting = Boolean(snapshot.isShifting);
  let wastegateFlutterGain = 0;
  let wastegateFlutterHz = 0;
  if (!isNA && throttleDelta < -1.5 && snapshot.boostGaugePa > 0.35e5) {
    const liftStrength = clamp((-throttleDelta - 1.5) / 3.5, 0.18, 1.0);
    const boostStrength = clamp((boostBar - 0.35) / 1.8, 0.18, 1.0);
    wastegateFlutterGain = clamp(0.24 + 0.62 * liftStrength * boostStrength, 0.20, 0.88);
    wastegateFlutterHz = clamp(11.5 + 4.5 * boostBar + 1.5 * liftStrength, 11.0, 22.0);
  } else if (!isNA && isShifting && snapshot.boostGaugePa > 0.35e5) {
    const boostStrength = clamp((boostBar - 0.35) / 1.8, 0.15, 1.0);
    wastegateFlutterGain = clamp(0.18 + 0.32 * boostStrength, 0.16, 0.52);
    wastegateFlutterHz = clamp(12.5 + 3.8 * boostBar, 12.0, 20.5);
  }

  // Starter cranking (24V heavy-duty planetary gear whine + slow uneven compression chug)
  let starterCrankGain = 0;
  let starterMotorHz = 0;
  if (isCranking) {
    const coldHeaviness = 1 - clamp((rpm - 100) / 220, 0, 1);
    starterCrankGain = clamp(0.68 + 0.22 * coldHeaviness, 0.55, 0.92);
    starterMotorHz = clamp(320 + rpm * 1.65, 360, 920);
  } else if (isCatchFire) {
    starterCrankGain = 0.20;
    starterMotorHz = clamp(420 + rpm * 1.2, 480, 1050);
  }

  // AMT gear-shift fuel/torque cut and pneumatic actuator/air-bleed hiss
  const activeGear = clamp(snapshot.activeGear ?? 5, 1, 16);
  const shiftCutFactor = isShifting
    ? clamp(0.20 + 0.01 * (activeGear - 1), 0.20, 0.32)
    : 1.0;
  const shiftHissGain = isShifting
    ? clamp(
        0.28 + 0.22 * clamp(boostBar / 2.2, 0, 1) + 0.14 * clamp(rpm / 2200, 0, 1),
        0.26,
        0.68,
      )
    : 0;

  // Heavy-duty compression-release / exhaust engine brake bark (VEB / Jacobs)
  const engineBrakeBarkGain = isBraking
    ? clamp(0.45 + 0.45 * ((rpm - 600) / 1800), 0.35, 0.92)
    : 0;
  const engineBrakeBarkHz = clamp(firingFreqHz * 1.0, 28, 360);

  // Broadband intake induction & valvetrain mechanical whir
  const pistonSpeed = snapshot.meanPistonSpeedMs ?? 6;
  const mechanicalNoiseGain = clamp(
    0.04 +
      0.06 * load +
      0.05 * (pistonSpeed / 11) +
      (isBraking ? 0.08 : 0) +
      (isHydrogen ? 0.025 : 0),
    0.03,
    0.26,
  );

  const firingEventsDeg = buildFiringEventsDeg(
    snapshot.layout,
    cylinders,
    snapshot.firingOrder,
  );

  return {
    firingFreqHz,
    crankFreqHz,
    harmonicRatios: profile.ratios,
    harmonicGains: profile.gains,
    acousticProfileTag: profile.tag,
    exhaustCutoffHz,
    exhaustFilterQ,
    combustionGain,
    dieselClatterGain,
    dieselClatterCenterHz,
    siKnockPingGain,
    turboWhineHz,
    turboWhineGain,
    surgeFlutterRateHz,
    surgeFlutterGain,
    engineBrakeBarkGain,
    engineBrakeBarkHz,
    mechanicalNoiseGain,
    firingEventsDeg,
    combustPulseSharpness,
    exhaustFormantsHz,
    wastegateFlutterGain,
    wastegateFlutterHz,
    starterCrankGain,
    starterMotorHz,
    starterCatchFlare,
    shiftCutFactor,
    shiftHissGain,
  };
}
