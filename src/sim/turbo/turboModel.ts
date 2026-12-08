import { CAM_PROFILES, FUEL_SPECS, PHYSICS } from '../constants';
import { computeMeanPistonSpeed } from '../design/geometry';
import { computeTurboSizing, evaluateCompressorMapPoint } from './compressorMap';
import type {
  AmbientConditions,
  CompressorOperatingPoint,
  EngineConfig,
  GeometrySummary,
} from '../types';

export interface VolumetricEfficiencyResult {
  volumetricEfficiency: number;
  intakeMachIndex: number;
  camTuningFactor: number;
  scavengingFactor: number;
}

/**
 * C1-smooth Volumetric Efficiency model (Heywood Ch. 6 Mach-index breathing +
 * asymmetric Gaussian cam profile + valve-overlap scavenging sensitivity to backpressureRatio +
 * gaseous port fuel displacement).
 *
 * Strictly C1-continuous across optimalPistonSpeedMs (left & right value = peakBreathingFactor,
 * left & right first derivative = 0).
 */
export function computeVolumetricEfficiency(
  config: EngineConfig,
  geometry: GeometrySummary,
  meanPistonSpeedMs: number,
  effectiveIntakeTempK: number,
  intakePressurePa: number,
  exhaustPressurePa: number,
  intakeDispFraction: number,
): VolumetricEfficiencyResult {
  const camSpec = CAM_PROFILES[config.camProfile];
  const speedOfSoundIntakeMs = Math.sqrt(
    PHYSICS.GAMMA_AIR_COLD * PHYSICS.R_AIR_J_KG_K * Math.max(180, effectiveIntakeTempK),
  );
  const intakeMachIndex =
    (geometry.pistonAreaM2 * meanPistonSpeedMs) /
    (Math.max(1e-6, geometry.effectiveIntakeValveAreaM2) * speedOfSoundIntakeMs);

  // C1-smooth asymmetric Gaussian breathing curve anchored continuously at optimalPistonSpeedMs
  const speedDelta =
    (meanPistonSpeedMs - camSpec.optimalPistonSpeedMs) /
    Math.max(3, camSpec.optimalPistonSpeedMs);
  const decay = speedDelta < 0 ? camSpec.lowSpeedDecay : camSpec.highSpeedDecay;
  const camTuningFactor = camSpec.peakBreathingFactor * Math.exp(-decay * speedDelta * speedDelta);

  const machChokeDrop =
    intakeMachIndex > 0.35 ? 0.36 * Math.pow(intakeMachIndex - 0.35, 1.85) : 0;

  // Valve-overlap scavenging / exhaust-reversion sensitivity to p_exh / p_int
  const backpressureRatio = exhaustPressurePa / Math.max(28_000, intakePressurePa);
  const clearanceResidualScale = (0.14 / Math.max(8, config.compressionRatio - 1)) * 12;
  const overlapFactor = camSpec.overlapScavengingFactor;
  const bpDelta = backpressureRatio - 1.0;
  const scavengingFactor =
    bpDelta >= 0
      ? Math.max(0.72, 1 - bpDelta * clearanceResidualScale * overlapFactor)
      : Math.min(1.04, 1 - bpDelta * clearanceResidualScale * 0.35 * overlapFactor);

  const gaseousDisplacementFactor = 1 - Math.min(0.45, Math.max(0, intakeDispFraction));
  const baseEtaV = config.valvesPerCylinder === 4 ? 0.935 : 0.875;
  const volumetricEfficiency = Math.min(
    0.99,
    Math.max(
      0.46,
      (baseEtaV * camTuningFactor * scavengingFactor - machChokeDrop) *
        gaseousDisplacementFactor,
    ),
  );

  return {
    volumetricEfficiency,
    intakeMachIndex,
    camTuningFactor,
    scavengingFactor,
  };
}

export interface TurboEvaluationExtras {
  /** Evaporative intake charge cooling (K) for liquid SI fuels */
  evapCoolingK?: number;
  /** Port gaseous fuel air displacement fraction (CNG / H2 PFI) */
  intakeDispFraction?: number;
  /** Dynamic pre-turbine exhaust manifold pressure (Pa abs) from Level 2 Stodola integrator */
  dynamicExhaustPressurePa?: number;
}

export interface TurboOperatingState {
  intakePressurePa: number;
  boostGaugePa: number;
  compressorPressureRatio: number;
  compressorEfficiency: number;
  compressorOutletTempK: number;
  intakeTempK: number;
  intakeAirDensityKgM3: number;
  volumetricEfficiency: number;
  intakeMachIndex: number;
  airMassFlowKgS: number;
  exhaustPressurePa: number;
  aftertreatmentDropPa: number;
  /** Downstream mechanical power-turbine expansion ratio (compound_turbo only; 1.0 otherwise) */
  powerTurbinePressureRatio: number;
  /** Indicative post-turbo recovery fraction (kept for diagnostics; actual power derived from PR_pt) */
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
 * Couples true C1-smooth volumetric efficiency, H2 quality-governed minimal throttling,
 * SI evaporative charge cooling, and gaseous air displacement directly into compressor airflow.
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
  extras?: TurboEvaluationExtras,
): TurboOperatingState {
  const p0 = Math.max(50_000, ambient.pressurePa);
  const t0 = Math.max(200, ambient.temperatureK);
  const safeThrottle = Math.min(1, Math.max(0, throttle));
  const fuelSpec = FUEL_SPECS[config.fuelType] ?? FUEL_SPECS.diesel;
  const isSI = fuelSpec.cycleType === 'spark_ignition';
  const isHydrogen = fuelSpec.id === 'hydrogen';
  const evapCoolingK = Math.max(0, extras?.evapCoolingK ?? 0);
  const intakeDispFraction = Math.max(
    0,
    extras?.intakeDispFraction ?? fuelSpec.intakeDisplacementFraction,
  );
  const dynamicExhaustPressurePa =
    extras?.dynamicExhaustPressurePa !== undefined &&
    Number.isFinite(extras.dynamicExhaustPressurePa)
      ? extras.dynamicExhaustPressurePa
      : undefined;

  const meanPistonSpeedMs = computeMeanPistonSpeed(config.strokeM, rpm);
  const cyclesPerSec = rpm / 120;

  const effectiveTargetBoostPa =
    targetBoostOverridePa !== undefined
      ? Math.max(0, targetBoostOverridePa)
      : config.targetBoostPa;

  if (
    config.aspiration === 'naturally_aspirated' ||
    (effectiveTargetBoostPa <= 0 && dynamicIntakePressurePa === undefined)
  ) {
    // H2-ICE is quality-governed ultra-lean (minimal throttling ONLY below 25% load);
    // conventional SI pulls full-range throttle vacuum; CI diesel is unthrottled.
    const throttleVacuumPa = isHydrogen
      ? Math.max(0, 0.25 - safeThrottle) * 0.72 * p0
      : isSI
        ? (1 - safeThrottle) * 0.62 * p0
        : 0;
    const filterDropPa =
      1_800 + 2_200 * safeThrottle * Math.pow(rpm / Math.max(1, config.redlineRpm), 1.6);
    const intakePressurePa = Math.max(28_000, p0 - filterDropPa - throttleVacuumPa);
    const intakeTempK = Math.max(t0 - 12, t0 + 6 - evapCoolingK);
    const intakeAirDensityKgM3 = intakePressurePa / (PHYSICS.R_AIR_J_KG_K * intakeTempK);
    const aftertreatmentDropPa =
      (3_500 + 9_000 * Math.pow(rpm / Math.max(1, config.redlineRpm), 1.8)) *
      config.exhaustRestrictionFactor;
    const exhaustPressurePa = p0 + aftertreatmentDropPa;

    const ve = computeVolumetricEfficiency(
      config,
      geometry,
      meanPistonSpeedMs,
      intakeTempK,
      intakePressurePa,
      exhaustPressurePa,
      intakeDispFraction,
    );
    const airMassFlowKgS =
      ve.volumetricEfficiency * intakeAirDensityKgM3 * geometry.totalDisplacementM3 * cyclesPerSec;
    const compressor = evaluateCompressorMapPoint(config, geometry, airMassFlowKgS, 1.0, ambient, 0);

    return {
      intakePressurePa,
      boostGaugePa: Math.max(0, intakePressurePa - p0),
      compressorPressureRatio: Math.max(1.0, intakePressurePa / p0),
      compressorEfficiency: 1.0,
      compressorOutletTempK: t0,
      intakeTempK,
      intakeAirDensityKgM3,
      volumetricEfficiency: ve.volumetricEfficiency,
      intakeMachIndex: ve.intakeMachIndex,
      airMassFlowKgS,
      exhaustPressurePa,
      aftertreatmentDropPa,
      powerTurbinePressureRatio: 1.0,
      compoundRecoveryFraction: 0,
      compressor,
    };
  }

  const sizeFactor = Math.min(1.55, Math.max(0.65, config.turboSizeFactor ?? 1.0));
  const sizing = computeTurboSizing(config, geometry);
  const rpmSpan = Math.max(400, config.redlineRpm - config.idleRpm);
  const speedNorm = Math.max(0, (rpm - config.idleRpm) / rpmSpan);

  // Larger turboSizeFactor delays spool slightly; smaller spools earlier
  const sizeSpoolShift = (sizeFactor - 1.0) * 0.14;

  let spoolRpmFactor: number;
  let turbineEff: number;
  let extraBackpressurePa: number;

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
    // Primary turbine wastegate/housing drop; downstream power-turbine delta-p is added physically below
    extraBackpressurePa = 8_000 * speedNorm;
  } else {
    // single_turbo (wastegated fixed geometry)
    spoolRpmFactor = 1 / (1 + Math.exp(-8.5 * (speedNorm - (0.25 + sizeSpoolShift))));
    turbineEff = 0.74;
    extraBackpressurePa = 8_000 * speedNorm;
  }

  // When ECU maps supply targetBoostOverridePa, load shaping is already baked into the 2D table:
  // apply ONLY spoolRpmFactor * overspeedTaper (no second load^1.35 penalty!).
  const loadFactor =
    targetBoostOverridePa !== undefined ? 1.0 : Math.pow(safeThrottle, 1.35);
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
  if (dynamicIntakePressurePa !== undefined && Number.isFinite(dynamicIntakePressurePa)) {
    compressorOutletPressurePa = Math.max(p0, dynamicIntakePressurePa);
  } else {
    const steadyBoostPa = effectiveTargetBoostPa * spoolRpmFactor * loadFactor * overspeedTaper;
    compressorOutletPressurePa = p0 + steadyBoostPa;
  }

  // H2-ICE uses quality-governed minimal throttling (< 25% load only);
  // conventional SI throttles across full load range; CI diesel is unthrottled.
  const throttleDropPa = isHydrogen
    ? Math.max(0, 0.25 - safeThrottle) * 0.72 * p0
    : isSI
      ? (1 - safeThrottle) * 0.58 * p0
      : 0;
  const intakePressurePa = Math.max(28_000, compressorOutletPressurePa - throttleDropPa);
  const boostGaugePa = Math.max(0, intakePressurePa - p0);
  const compressorPressureRatio = Math.max(1.0, compressorOutletPressurePa / p0);

  const aftertreatmentDropPa =
    (4_000 +
      14_000 *
        Math.pow(rpm / Math.max(1, config.redlineRpm), 1.8) *
        (0.35 + 0.65 * safeThrottle)) *
    config.exhaustRestrictionFactor;
  const pAftertreatmentPa = p0 + aftertreatmentDropPa;

  const turbineSizeRestriction = Math.pow(1 / sizeFactor, 1.35);
  const gammaExp = (PHYSICS.GAMMA_AIR_COLD - 1) / PHYSICS.GAMMA_AIR_COLD;
  const gammaExhExp = 0.242;
  const nominalPreTurbTempK = t0 + 180 + 360 * safeThrottle;

  // Fixed-point coupling across compressor efficiency, charge density, volumetric efficiency,
  // actual engine airflow, choke/compound backpressure, and scavenging.
  let compEff = 0.74;
  let compressorOutletTempK = t0;
  let intakeTempK = t0;
  let intakeAirDensityKgM3 = intakePressurePa / (PHYSICS.R_AIR_J_KG_K * t0);
  let exhaustPressurePa =
    dynamicExhaustPressurePa !== undefined
      ? Math.max(pAftertreatmentPa, dynamicExhaustPressurePa)
      : pAftertreatmentPa * Math.max(1.02, compressorPressureRatio * 1.05);
  let powerTurbinePressureRatio = 1.0;
  let ve: VolumetricEfficiencyResult = {
    volumetricEfficiency: 0.9,
    intakeMachIndex: 0.2,
    camTuningFactor: 1.0,
    scavengingFactor: 1.0,
  };
  let airMassFlowKgS = 0;
  let compressor: CompressorOperatingPoint;

  for (let iter = 0; iter < 3; iter++) {
    const isentropicFactor = Math.pow(compressorPressureRatio, gammaExp) - 1;
    compressorOutletTempK = t0 * (1 + isentropicFactor / Math.max(0.42, compEff));
    const postIntercoolerTempK =
      compressorOutletTempK - config.intercoolerEfficiency * (compressorOutletTempK - t0);
    intakeTempK = Math.max(t0 - 12, postIntercoolerTempK - evapCoolingK);
    intakeAirDensityKgM3 = intakePressurePa / (PHYSICS.R_AIR_J_KG_K * intakeTempK);

    ve = computeVolumetricEfficiency(
      config,
      geometry,
      meanPistonSpeedMs,
      intakeTempK,
      intakePressurePa,
      exhaustPressurePa,
      intakeDispFraction,
    );
    airMassFlowKgS =
      ve.volumetricEfficiency * intakeAirDensityKgM3 * geometry.totalDisplacementM3 * cyclesPerSec;

    compressor = evaluateCompressorMapPoint(
      config,
      geometry,
      airMassFlowKgS,
      compressorPressureRatio,
      ambient,
      dynamicTurboSpeedRpm,
    );
    compEff = compressor.isentropicEfficiency;

    // Primary turbocharger turbine power balance
    const compTempRiseK = compressorOutletTempK - t0;
    const requiredTurbineWorkRatio =
      (PHYSICS.CP_AIR_J_KG_K * compTempRiseK) /
      (PHYSICS.CP_EXHAUST_J_KG_K * nominalPreTurbTempK * turbineEff * 0.96);
    const clampedWorkRatio = Math.min(0.62, Math.max(0, requiredTurbineWorkRatio));
    const turbinePR = Math.pow(1 - clampedWorkRatio, -1 / gammaExhExp);
    const chokeBackpressurePa = compressor.isChoke ? 28_000 : 0;

    // Downstream power-turbine expansion ratio for compound_turbo:
    // Raising exhaustRestrictionFactor raises pAftertreatmentPa -> lowers PR_pt -> lowers compoundPowerW!
    let powerTurbineDeltaPPa = 0;
    if (config.aspiration === 'compound_turbo' && safeThrottle > 1e-4) {
      const normExhFlow = Math.min(
        1.6,
        Math.max(0.05, airMassFlowKgS / Math.max(0.08, sizing.designMassFlowPerUnitKgS)),
      );
      powerTurbineDeltaPPa =
        48_000 * Math.pow(normExhFlow, 1.35) * (0.20 + 0.80 * safeThrottle);
      powerTurbinePressureRatio =
        (pAftertreatmentPa + powerTurbineDeltaPPa) / pAftertreatmentPa;
    } else {
      powerTurbinePressureRatio = 1.0;
    }

    const pPostPrimaryPa = pAftertreatmentPa + powerTurbineDeltaPPa;
    const steadyExhaustPressurePa =
      pPostPrimaryPa * turbinePR +
      extraBackpressurePa * safeThrottle * turbineSizeRestriction +
      chokeBackpressurePa;

    exhaustPressurePa =
      dynamicExhaustPressurePa !== undefined
        ? Math.max(pAftertreatmentPa, dynamicExhaustPressurePa)
        : steadyExhaustPressurePa;
  }

  // Final consistent evaluation after fixed-point convergence so compressor airflow matches airMassFlowKgS exactly
  const isentropicFactor = Math.pow(compressorPressureRatio, gammaExp) - 1;
  compressorOutletTempK = t0 * (1 + isentropicFactor / Math.max(0.42, compEff));
  const postIntercoolerTempK =
    compressorOutletTempK - config.intercoolerEfficiency * (compressorOutletTempK - t0);
  intakeTempK = Math.max(t0 - 12, postIntercoolerTempK - evapCoolingK);
  intakeAirDensityKgM3 = intakePressurePa / (PHYSICS.R_AIR_J_KG_K * intakeTempK);
  ve = computeVolumetricEfficiency(
    config,
    geometry,
    meanPistonSpeedMs,
    intakeTempK,
    intakePressurePa,
    exhaustPressurePa,
    intakeDispFraction,
  );
  airMassFlowKgS =
    ve.volumetricEfficiency * intakeAirDensityKgM3 * geometry.totalDisplacementM3 * cyclesPerSec;
  compressor = evaluateCompressorMapPoint(
    config,
    geometry,
    airMassFlowKgS,
    compressorPressureRatio,
    ambient,
    dynamicTurboSpeedRpm,
  );

  const compoundRecoveryFraction =
    config.aspiration === 'compound_turbo' && powerTurbinePressureRatio > 1.0
      ? 0.78 * 0.94 * (1 - Math.pow(powerTurbinePressureRatio, -gammaExhExp))
      : 0;

  return {
    intakePressurePa,
    boostGaugePa,
    compressorPressureRatio,
    compressorEfficiency: compressor.isentropicEfficiency,
    compressorOutletTempK,
    intakeTempK,
    intakeAirDensityKgM3,
    volumetricEfficiency: ve.volumetricEfficiency,
    intakeMachIndex: ve.intakeMachIndex,
    airMassFlowKgS,
    exhaustPressurePa,
    aftertreatmentDropPa,
    powerTurbinePressureRatio,
    compoundRecoveryFraction,
    compressor,
  };
}
