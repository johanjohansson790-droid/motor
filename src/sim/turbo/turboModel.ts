import { FUEL_SPECS, PHYSICS } from '../constants';
import {
  evaluateCompressorMapPoint,
} from './compressorMap';
import type {
  AmbientConditions,
  CompressorOperatingPoint,
  EngineConfig,
  GeometrySummary,
} from '../types';

export interface TurboOperatingState {
  intakePressurePa: number;
  boostGaugePa: number;
  compressorPressureRatio: number;
  compressorEfficiency: number;
  compressorOutletTempK: number;
  intakeTempK: number;
  intakeAirDensityKgM3: number;
  exhaustPressurePa: number;
  /** Fraction of post-turbo residual exhaust enthalpy recovered mechanically (compound turbo only) */
  compoundRecoveryFraction: number;
  compressor: CompressorOperatingPoint;
}

/**
 * Turbocharger & Intercooler Thermodynamic Evaluation (Level 1 Quasi-Steady + Level 2 Map & Dynamic Override).
 *
 * Supports all 6 aspiration topologies:
 * - naturally_aspirated
 * - single_turbo (fixed geometry wastegate)
 * - twin_turbo (parallel dual units: half flow per unit, faster spool)
 * - sequential_turbo (staged small-to-dual transition: crisp low-RPM boost + high-RPM flow headroom)
 * - vgt_turbo (variable geometry nozzle vanes)
 * - compound_turbo (primary turbo + downstream mechanical power turbine)
 *
 * When `dynamicIntakePressurePa` is supplied (from Level 2 dyno shaft inertia integrator),
 * actual boost reflects real turbo lag and plenum filling rather than steady-state target boost.
 */
export function evaluateTurboState(
  config: EngineConfig,
  geometry: GeometrySummary,
  rpm: number,
  throttle: number,
  ambient: AmbientConditions,
  targetBoostOverridePa?: number,
  dynamicIntakePressurePa?: number,
  dynamicTurboSpeedRpm?: number,
): TurboOperatingState {
  const p0 = Math.max(50_000, ambient.pressurePa);
  const t0 = Math.max(200, ambient.temperatureK);
  const safeThrottle = Math.min(1, Math.max(0, throttle));
  const fuelSpec = FUEL_SPECS[config.fuelType] ?? FUEL_SPECS.diesel;
  const isSI = fuelSpec.cycleType === 'spark_ignition';

  const effectiveTargetBoostPa =
    targetBoostOverridePa !== undefined
      ? Math.max(0, targetBoostOverridePa)
      : config.targetBoostPa;

  if (config.aspiration === 'naturally_aspirated' || (effectiveTargetBoostPa <= 0 && dynamicIntakePressurePa === undefined)) {
    // SI throttle plate creates intake manifold vacuum at part load (key physical difference from unthrottled CI diesel!)
    const throttleVacuumPa = isSI
      ? (1 - safeThrottle) * 0.62 * p0
      : 0;
    const filterDropPa =
      1_800 + 2_200 * safeThrottle * Math.pow(rpm / Math.max(1, config.redlineRpm), 1.6);
    const intakePressurePa = Math.max(28_000, p0 - filterDropPa - throttleVacuumPa);
    const intakeTempK = t0 + 6;
    const intakeAirDensityKgM3 = intakePressurePa / (PHYSICS.R_AIR_J_KG_K * intakeTempK);
    const exhaustPressurePa =
      p0 +
      (3_500 + 9_000 * Math.pow(rpm / Math.max(1, config.redlineRpm), 1.8)) *
        config.exhaustRestrictionFactor;

    const estAirFlow = 0.88 * intakeAirDensityKgM3 * geometry.totalDisplacementM3 * (rpm / 120);
    const compressor = evaluateCompressorMapPoint(config, geometry, estAirFlow, 1.0, ambient, 0);

    return {
      intakePressurePa,
      boostGaugePa: Math.max(0, intakePressurePa - p0),
      compressorPressureRatio: Math.max(1.0, intakePressurePa / p0),
      compressorEfficiency: 1.0,
      compressorOutletTempK: t0,
      intakeTempK,
      intakeAirDensityKgM3,
      exhaustPressurePa,
      compoundRecoveryFraction: 0,
      compressor,
    };
  }

  const sizeFactor = Math.min(1.55, Math.max(0.65, config.turboSizeFactor ?? 1.0));
  const rpmSpan = Math.max(400, config.redlineRpm - config.idleRpm);
  const speedNorm = Math.max(0, (rpm - config.idleRpm) / rpmSpan);

  // Larger turboSizeFactor delays spool slightly; smaller spools earlier
  const sizeSpoolShift = (sizeFactor - 1.0) * 0.14;

  let spoolRpmFactor: number;
  let turbineEff: number;
  let extraBackpressurePa: number;
  let compoundRecoveryFraction = 0;

  if (config.aspiration === 'vgt_turbo') {
    spoolRpmFactor = 1 / (1 + Math.exp(-10.5 * (speedNorm - (0.16 + sizeSpoolShift * 0.55))));
    turbineEff = 0.72;
    extraBackpressurePa = 14_000 * (0.4 + 0.6 * speedNorm);
  } else if (config.aspiration === 'sequential_turbo') {
    // Small primary stage spools very early; secondary engages smoothly at higher flow
    spoolRpmFactor = 1 / (1 + Math.exp(-11.5 * (speedNorm - (0.12 + sizeSpoolShift * 0.7))));
    turbineEff = 0.73;
    extraBackpressurePa = 13_000 * (0.35 + 0.65 * speedNorm);
  } else if (config.aspiration === 'twin_turbo') {
    // Two smaller parallel units spool quicker than an equivalent single turbo with lower high-RPM backpressure
    spoolRpmFactor = 1 / (1 + Math.exp(-9.8 * (speedNorm - (0.19 + sizeSpoolShift * 0.85))));
    turbineEff = 0.75;
    extraBackpressurePa = 7_500 * speedNorm;
  } else if (config.aspiration === 'compound_turbo') {
    spoolRpmFactor = 1 / (1 + Math.exp(-9.0 * (speedNorm - (0.20 + sizeSpoolShift))));
    turbineEff = 0.74;
    extraBackpressurePa = 24_000 * (0.45 + 0.55 * speedNorm);
    compoundRecoveryFraction =
      0.085 * safeThrottle * (0.55 + 0.45 * Math.sin(Math.min(1, speedNorm) * Math.PI * 0.85));
  } else {
    // single_turbo (wastegated fixed geometry)
    spoolRpmFactor = 1 / (1 + Math.exp(-8.5 * (speedNorm - (0.25 + sizeSpoolShift))));
    turbineEff = 0.74;
    extraBackpressurePa = 8_000 * speedNorm;
  }

  const loadFactor = Math.pow(safeThrottle, 1.35);
  const overspeedTaper =
    rpm > config.governedPeakPowerRpm
      ? Math.max(
          0.84,
          1 -
            0.25 *
              ((rpm - config.governedPeakPowerRpm) /
                Math.max(200, config.redlineRpm - config.governedPeakPowerRpm)),
        )
      : 1.0;

  let compressorOutletPressurePa: number;
  let intakePressurePa: number;

  if (dynamicIntakePressurePa !== undefined && Number.isFinite(dynamicIntakePressurePa)) {
    compressorOutletPressurePa = Math.max(p0, dynamicIntakePressurePa);
    // For SI throttled engines, intake plenum downstream of throttle can pull vacuum at low throttle
    const siThrottleDropPa = isSI ? (1 - safeThrottle) * 0.58 * p0 : 0;
    intakePressurePa = Math.max(28_000, compressorOutletPressurePa - siThrottleDropPa);
  } else {
    const steadyBoostPa = effectiveTargetBoostPa * spoolRpmFactor * loadFactor * overspeedTaper;
    compressorOutletPressurePa = p0 + steadyBoostPa;
    const siThrottleDropPa = isSI ? (1 - safeThrottle) * 0.58 * p0 : 0;
    intakePressurePa = Math.max(28_000, compressorOutletPressurePa - siThrottleDropPa);
  }

  const boostGaugePa = Math.max(0, intakePressurePa - p0);
  const compressorPressureRatio = Math.max(1.0, compressorOutletPressurePa / p0);

  // Two-pass fixed-point evaluation for exact consistency between airflow, density, and compressor map efficiency
  const gammaExp = (PHYSICS.GAMMA_AIR_COLD - 1) / PHYSICS.GAMMA_AIR_COLD;
  let compEff = 0.74;
  let compressorOutletTempK = t0;
  let intakeTempK = t0;
  let intakeAirDensityKgM3 = intakePressurePa / (PHYSICS.R_AIR_J_KG_K * t0);
  let compressor: CompressorOperatingPoint;

  for (let iter = 0; iter < 2; iter++) {
    const isentropicFactor = Math.pow(compressorPressureRatio, gammaExp) - 1;
    compressorOutletTempK = t0 * (1 + isentropicFactor / Math.max(0.42, compEff));
    intakeTempK =
      compressorOutletTempK - config.intercoolerEfficiency * (compressorOutletTempK - t0);
    intakeAirDensityKgM3 = intakePressurePa / (PHYSICS.R_AIR_J_KG_K * intakeTempK);

    // Approximate engine airflow into compressor map (nominal eta_v ~ 0.90)
    const approxAirFlowKgS =
      0.90 * intakeAirDensityKgM3 * geometry.totalDisplacementM3 * (rpm / 120);
    compressor = evaluateCompressorMapPoint(
      config,
      geometry,
      approxAirFlowKgS,
      compressorPressureRatio,
      ambient,
      dynamicTurboSpeedRpm,
    );
    compEff = compressor.isentropicEfficiency;
  }

  // Re-evaluate final temps & density with converged compressor map efficiency
  const isentropicFactor = Math.pow(compressorPressureRatio, gammaExp) - 1;
  compressorOutletTempK = t0 * (1 + isentropicFactor / Math.max(0.42, compEff));
  intakeTempK =
    compressorOutletTempK - config.intercoolerEfficiency * (compressorOutletTempK - t0);
  intakeAirDensityKgM3 = intakePressurePa / (PHYSICS.R_AIR_J_KG_K * intakeTempK);
  compressor = evaluateCompressorMapPoint(
    config,
    geometry,
    0.90 * intakeAirDensityKgM3 * geometry.totalDisplacementM3 * (rpm / 120),
    compressorPressureRatio,
    ambient,
    dynamicTurboSpeedRpm,
  );

  // Exhaust manifold backpressure from turbocharger power balance
  const compTempRiseK = compressorOutletTempK - t0;
  const nominalPreTurbTempK = t0 + 180 + 360 * safeThrottle;
  const requiredTurbineWorkRatio =
    (PHYSICS.CP_AIR_J_KG_K * compTempRiseK) /
    (PHYSICS.CP_EXHAUST_J_KG_K * nominalPreTurbTempK * turbineEff * 0.96);

  const gammaExhExp = 0.242;
  const clampedWorkRatio = Math.min(0.62, Math.max(0, requiredTurbineWorkRatio));
  const turbinePR = Math.pow(1 - clampedWorkRatio, -1 / gammaExhExp);

  // Smaller turbo (sizeFactor < 1) adds exhaust restriction at high RPM; choke also spikes backpressure
  const turbineSizeRestriction = Math.pow(1 / sizeFactor, 1.35);
  const chokeBackpressurePa = compressor.isChoke ? 28_000 : 0;

  const aftertreatmentDropPa =
    (4_000 +
      14_000 *
        Math.pow(rpm / Math.max(1, config.redlineRpm), 1.8) *
        (0.35 + 0.65 * safeThrottle)) *
    config.exhaustRestrictionFactor;

  const exhaustPressurePa =
    (p0 + aftertreatmentDropPa) * turbinePR +
    extraBackpressurePa * safeThrottle * turbineSizeRestriction +
    chokeBackpressurePa;

  return {
    intakePressurePa,
    boostGaugePa,
    compressorPressureRatio,
    compressorEfficiency: compEff,
    compressorOutletTempK,
    intakeTempK,
    intakeAirDensityKgM3,
    exhaustPressurePa,
    compoundRecoveryFraction,
    compressor,
  };
}
