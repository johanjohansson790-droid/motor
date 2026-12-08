import { FUEL_SPECS } from '../constants';
import type { EngineAudioSnapshot } from '../boundaries/futureSystems';
import type { EngineLayout } from '../types';

/**
 * Engine Works — Phase 3 Pure Physics-Driven Procedural Acoustic Parameter Model
 *
 * Strictly independent of Web Audio API / browser globals so every firing frequency,
 * layout harmonic signature (I6 vs 90° cross-plane V8 vs I5/Boxer/V12), diesel clatter,
 * turbo blade whistle, surge flutter, and engine-brake bark can be verified deterministically in Node.
 */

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

/**
 * Projects a physics EngineAudioSnapshot into real-time Web Audio synthesizer parameters.
 */
export function computeProceduralAudioParams(
  snapshot: EngineAudioSnapshot,
): ProceduralAudioParams {
  const rpm = clamp(snapshot.rpm, 350, 8000);
  const cylinders = Math.max(1, Math.round(snapshot.cylinders));
  const load = clamp(snapshot.loadRatio, 0, 1);
  const dispL = clamp(snapshot.displacementM3 * 1000, 0.5, 30);

  const crankFreqHz = rpm / 60;
  const firingFreqHz = crankFreqHz * (cylinders / 2);

  const profile = LAYOUT_PROFILES[snapshot.layout] ?? LAYOUT_PROFILES.I6;
  const fuelSpec = FUEL_SPECS[snapshot.fuelType] ?? FUEL_SPECS.diesel;
  const isCI = fuelSpec.cycleType === 'compression_ignition';
  const isHydrogen = snapshot.fuelType === 'hydrogen';

  // Larger displacement engines have deeper resonant exhaust chambers (lower cutoff frequency)
  const sizeDepthFactor = clamp(Math.pow(12.8 / dispL, 0.25), 0.72, 1.45);
  const exhaustCutoffHz = clamp(
    (155 + firingFreqHz * (2.6 + 2.8 * load) + (isCI ? -35 : isHydrogen ? 120 : 95)) * sizeDepthFactor,
    130,
    3600,
  );
  const exhaustFilterQ = clamp(
    1.2 + 1.8 * load + (snapshot.layout === 'V8' ? 0.5 : 0) + (isHydrogen ? 0.25 : 0),
    1.0,
    4.5,
  );

  const isBraking = Boolean(snapshot.isEngineBraking);

  // Combustion voice fades back when engine brake cuts fuel; rises smoothly with load & speed
  const rpmPresence = clamp(0.45 + 0.55 * ((rpm - 500) / 1800), 0.4, 1.0);
  const combustionGain = isBraking
    ? 0.14
    : clamp((0.36 + 0.56 * Math.pow(load, 0.7)) * rpmPresence, 0.15, 0.95);

  // Authentic high-pressure CI Diesel injection clatter (strongest at idle/low-mid RPM & high rail pressure)
  const railBar = (snapshot.injectionPressurePa ?? 180e6) / 1e5;
  const pcpBar = (snapshot.peakCylinderPressurePa ?? 120e5) / 1e5;
  const lowRpmDieselDominance = clamp(1.25 - (rpm - 600) / 2400, 0.35, 1.1);
  const dieselClatterGain =
    isCI && !isBraking
      ? clamp(
          (0.14 + 0.16 * (railBar / 2400) + 0.10 * (pcpBar / 220)) *
            lowRpmDieselDominance *
            (snapshot.fuelType === 'lng_dual_fuel' ? 0.72 : 1.0),
          0.05,
          0.42,
        )
      : 0;
  const dieselClatterCenterHz = clamp(1150 + 0.35 * rpm + 0.18 * railBar, 1050, 2600);

  // SI metallic knock ping when detonation margin exceeded
  const knockIdx = snapshot.knockIndex ?? 0;
  const siKnockPingGain =
    !isCI && !isBraking && knockIdx > 0.92
      ? clamp((knockIdx - 0.92) * 1.4, 0, 0.38)
      : 0;

  // Turbocharger compressor blade-pass whine scaled cleanly from actual Level 2 turboSpeedRpm
  const turboRpm = Math.max(0, snapshot.turboSpeedRpm ?? 0);
  const boostBar = Math.max(0, snapshot.boostGaugePa / 1e5);
  // Real 12-blade wheel at 100k rpm = 20 kHz fundamental; audible sub-harmonic blade-pass sits cleanly in 1.2..6.5 kHz
  const turboWhineHz =
    turboRpm > 8_000
      ? clamp(850 + (turboRpm / 120_000) * 4900, 900, 6800)
      : 0;
  const turboWhineGain =
    turboRpm > 8_000 && boostBar > 0.15
      ? clamp(Math.pow(boostBar / 2.6, 0.9) * (0.06 + 0.14 * load), 0, 0.24)
      : 0;

  // Compressor surge rhythmic flutter ("chu-chu-chu")
  const isSurge = Boolean(snapshot.isSurge);
  const surgeFlutterRateHz = isSurge ? clamp(7.5 + 3.5 * boostBar, 7.5, 14.0) : 0;
  const surgeFlutterGain = isSurge ? clamp(0.18 + 0.12 * boostBar, 0.15, 0.35) : 0;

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
  };
}
