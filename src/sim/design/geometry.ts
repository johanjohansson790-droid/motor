import {
  BLOCK_MATERIALS,
  CAM_PROFILES,
  COOLING_SYSTEMS,
  FUEL_SPECS,
  HEAD_MATERIALS,
  LAYOUT_SPECS,
  LUBRICATION_SYSTEMS,
  PARAM_LIMITS,
  PISTON_MATERIALS,
} from '../constants';
import type {
  CrankKinematicsSample,
  EngineConfig,
  GeometrySummary,
} from '../types';

export function clamp(value: number, min: number, max: number): number {
  if (!Number.isFinite(value)) return min;
  if (value < min) return min;
  if (value > max) return max;
  return value;
}

/**
 * Sanitizes and clamps any EngineConfig into a physically valid, numerically safe domain.
 * Prevents NaN, Infinity, zero/negative dimensions, or geometrically impossible rod lengths.
 * Fuel-aware for both CI (Diesel / HPDI LNG) and SI (Gasoline / E85 / CNG) bounds.
 */
export function sanitizeEngineConfig(input: EngineConfig): EngineConfig {
  const layoutSpec = LAYOUT_SPECS[input.layout] ?? LAYOUT_SPECS.I6;
  const fuelSpec = FUEL_SPECS[input.fuelType] ?? FUEL_SPECS.diesel;
  const isSI = fuelSpec.cycleType === 'spark_ignition';

  const cylinders = layoutSpec.allowedCylinders.includes(input.cylinders)
    ? input.cylinders
    : layoutSpec.defaultCylinders;

  const boreM = clamp(input.boreM, PARAM_LIMITS.boreM.min, PARAM_LIMITS.boreM.max);
  const strokeM = clamp(input.strokeM, PARAM_LIMITS.strokeM.min, PARAM_LIMITS.strokeM.max);

  const minRodM = strokeM * PARAM_LIMITS.minRodToStrokeRatio;
  const maxRodM = strokeM * PARAM_LIMITS.maxRodToStrokeRatio;
  const conRodLengthM = clamp(input.conRodLengthM, minRodM, maxRodM);

  const compressionRatio = clamp(
    input.compressionRatio,
    fuelSpec.crBounds.min,
    fuelSpec.crBounds.max,
  );

  const idleRpm = clamp(input.idleRpm, PARAM_LIMITS.idleRpm.min, PARAM_LIMITS.idleRpm.max);
  const maxRedlineForCycle = isSI ? PARAM_LIMITS.redlineRpm.max : 3600;
  const redlineRpm = clamp(
    input.redlineRpm,
    Math.max(idleRpm + 700, PARAM_LIMITS.redlineRpm.min),
    maxRedlineForCycle,
  );
  const governedPeakPowerRpm = clamp(
    input.governedPeakPowerRpm,
    idleRpm + 500,
    redlineRpm - 100,
  );

  const targetBoostPa =
    input.aspiration === 'naturally_aspirated'
      ? 0
      : clamp(
          input.targetBoostPa,
          PARAM_LIMITS.targetBoostPa.min,
          PARAM_LIMITS.targetBoostPa.max,
        );

  const turboSizeFactor = clamp(
    input.turboSizeFactor ?? 1.0,
    PARAM_LIMITS.turboSizeFactor.min,
    PARAM_LIMITS.turboSizeFactor.max,
  );

  const pilotFuelEnergyShare =
    input.fuelType === 'lng_dual_fuel'
      ? clamp(
          input.pilotFuelEnergyShare,
          PARAM_LIMITS.pilotFuelEnergyShare.min,
          PARAM_LIMITS.pilotFuelEnergyShare.max,
        )
      : 0;

  const isHydrogen = fuelSpec.id === 'hydrogen';
  const minInjPa = isSI ? 3e5 : 80e6;
  const maxInjPa = isHydrogen ? 40e6 : isSI ? 35e6 : PARAM_LIMITS.injectionPressurePa.max;
  const maxTimingDeg = isSI ? 38 : 16;
  const minLambdaMin = isHydrogen ? 1.30 : isSI ? 0.78 : 1.08;
  const maxLambdaMax = isHydrogen ? 3.80 : isSI ? 1.35 : 1.8;

  return {
    ...input,
    layout: layoutSpec.id,
    fuelType: fuelSpec.id,
    cylinders,
    bankAngleDeg: layoutSpec.defaultBankAngleDeg,
    boreM,
    strokeM,
    conRodLengthM,
    compressionRatio,
    valvesPerCylinder: input.valvesPerCylinder === 2 ? 2 : 4,
    pilotFuelEnergyShare,
    injectionPressurePa: clamp(input.injectionPressurePa, minInjPa, maxInjPa),
    injectionTimingDegBTDC: clamp(input.injectionTimingDegBTDC, 0, maxTimingDeg),
    maxFuelPerCycleKg: clamp(
      input.maxFuelPerCycleKg,
      PARAM_LIMITS.maxFuelPerCycleKg.min,
      PARAM_LIMITS.maxFuelPerCycleKg.max,
    ),
    minLambda: clamp(input.minLambda, minLambdaMin, maxLambdaMax),
    targetBoostPa,
    turboSizeFactor,
    intercoolerEfficiency:
      input.aspiration === 'naturally_aspirated'
        ? 0
        : clamp(
            input.intercoolerEfficiency,
            PARAM_LIMITS.intercoolerEfficiency.min,
            PARAM_LIMITS.intercoolerEfficiency.max,
          ),
    exhaustRestrictionFactor: clamp(
      input.exhaustRestrictionFactor,
      PARAM_LIMITS.exhaustRestrictionFactor.min,
      PARAM_LIMITS.exhaustRestrictionFactor.max,
    ),
    idleRpm,
    governedPeakPowerRpm,
    redlineRpm,
  };
}

/**
 * Computes exact displacement, crank-slider ratios, effective intake valve area,
 * firing order, dry mass, rotational inertia, and estimated manufacturing cost.
 */
export function computeGeometry(rawConfig: EngineConfig): GeometrySummary {
  const config = sanitizeEngineConfig(rawConfig);
  const layoutSpec = LAYOUT_SPECS[config.layout];
  const blockMat = BLOCK_MATERIALS[config.blockMaterial];
  const headMat = HEAD_MATERIALS[config.headMaterial];
  const pistonMat = PISTON_MATERIALS[config.pistonMaterial];
  const camSpec = CAM_PROFILES[config.camProfile];
  const coolingSpec = COOLING_SYSTEMS[config.coolingSystem];
  const lubeSpec = LUBRICATION_SYSTEMS[config.lubricationSystem];

  const pistonAreaM2 = (Math.PI / 4) * config.boreM * config.boreM;
  const cylinderDisplacementM3 = pistonAreaM2 * config.strokeM;
  const totalDisplacementM3 = cylinderDisplacementM3 * config.cylinders;
  const clearanceVolumeM3 = cylinderDisplacementM3 / (config.compressionRatio - 1);

  const crankRadiusM = config.strokeM / 2;
  const rodRatioLambda = crankRadiusM / config.conRodLengthM;
  const rodToStrokeRatio = config.conRodLengthM / config.strokeM;
  const boreToStrokeRatio = config.boreM / config.strokeM;

  // Effective intake valve geometric area (Heywood Ch. 6)
  const intakeValveCount = config.valvesPerCylinder === 4 ? 2 : 1;
  const valveDiameterRatio = config.valvesPerCylinder === 4 ? 0.34 : 0.43;
  const valveDiameterM = config.boreM * valveDiameterRatio;
  const singleValveAreaM2 = (Math.PI / 4) * valveDiameterM * valveDiameterM;
  const meanDischargeCoeff = config.valvesPerCylinder === 4 ? 0.56 : 0.52;
  const effectiveIntakeValveAreaM2 =
    intakeValveCount * singleValveAreaM2 * meanDischargeCoeff * camSpec.effectiveAreaMultiplier;

  const firingOrder =
    config.layout === 'BOXER' && config.cylinders === 4
      ? [1, 3, 2, 4]
      : [...layoutSpec.firingOrder];

  const boreRefRatio = config.boreM / 0.131;
  const reciprocatingMassPerCylKg =
    4.35 * Math.pow(boreRefRatio, 2.35) * pistonMat.reciprocatingMassFactor;

  // Dry mass model (calibrated to verified HD diesel benchmarks: ~1195 kg for 12.8L CGI I6)
  const dispLiters = totalDisplacementM3 * 1000;
  const structuralMassKg =
    150 +
    70 *
      dispLiters *
      layoutSpec.blockMassFactor *
      (0.55 * blockMat.massMultiplier +
        0.27 * headMat.massMultiplier +
        0.18 * pistonMat.reciprocatingMassFactor);

  const turboSizeMassMod = 0.85 + 0.15 * (config.turboSizeFactor ?? 1.0);
  const aspirationMassKg =
    config.aspiration === 'naturally_aspirated'
      ? 12
      : config.aspiration === 'single_turbo'
        ? 46 * turboSizeMassMod
        : config.aspiration === 'vgt_turbo'
          ? 56 * turboSizeMassMod
          : config.aspiration === 'twin_turbo'
            ? 68 * turboSizeMassMod
            : config.aspiration === 'sequential_turbo'
              ? 76 * turboSizeMassMod
              : 78 * turboSizeMassMod; // compound_turbo

  const fuelHardwareMassKg =
    config.fuelType === 'lng_dual_fuel'
      ? 28
      : config.fuelType === 'hydrogen'
        ? 24
        : config.fuelType === 'cng'
          ? 18
          : 0;

  const estimatedDryMassKg =
    structuralMassKg +
    aspirationMassKg +
    fuelHardwareMassKg +
    coolingSpec.massKg +
    lubeSpec.massKg;

  // Rotational inertia (crankshaft + heavy-duty flywheel + damper)
  const rotationalInertiaKgM2 = 0.75 + 0.165 * dispLiters;

  // Manufacturing cost estimate (EUR)
  const baseCostEur =
    5_800 +
    dispLiters *
      740 *
      (0.45 * blockMat.costMultiplier +
        0.30 * headMat.costMultiplier +
        0.25 * pistonMat.costMultiplier) +
    config.cylinders * (config.valvesPerCylinder === 4 ? 320 : 190);

  const injectionCostEur = 950 + (config.injectionPressurePa / 1e8) * 680;
  const turboCostEur =
    config.aspiration === 'naturally_aspirated'
      ? 0
      : config.aspiration === 'single_turbo'
        ? 1_850
        : config.aspiration === 'vgt_turbo'
          ? 3_100
          : config.aspiration === 'twin_turbo'
            ? 3_550
            : config.aspiration === 'sequential_turbo'
              ? 4_400
              : 4_800; // compound_turbo
  const fuelSystemCostEur =
    config.fuelType === 'lng_dual_fuel'
      ? 4_600
      : config.fuelType === 'hydrogen'
        ? 4_200
        : config.fuelType === 'cng'
          ? 2_200
          : config.fuelType === 'ethanol_e85'
            ? 650
            : 0;

  const estimatedCostEur = Math.round(
    baseCostEur +
      injectionCostEur +
      turboCostEur +
      fuelSystemCostEur +
      coolingSpec.costEur +
      lubeSpec.costEur,
  );

  return {
    cylinders: config.cylinders,
    cylinderDisplacementM3,
    totalDisplacementM3,
    clearanceVolumeM3,
    boreToStrokeRatio,
    crankRadiusM,
    rodRatioLambda,
    rodToStrokeRatio,
    pistonAreaM2,
    effectiveIntakeValveAreaM2,
    firingOrder,
    estimatedDryMassKg,
    estimatedCostEur,
    rotationalInertiaKgM2,
    reciprocatingMassPerCylKg,
  };
}

/**
 * Exact slider-crank kinematics at crank angle theta (0 deg = TDC, 180 deg = BDC).
 * Reference: Heywood, Internal Combustion Engine Fundamentals, Ch. 2.2.
 */
export function sampleCrankKinematics(
  geometry: GeometrySummary,
  rpm: number,
  crankAngleDeg: number,
): CrankKinematicsSample {
  const safeRpm = Math.max(0, Number.isFinite(rpm) ? rpm : 0);
  const omega = (2 * Math.PI * safeRpm) / 60;
  const theta = (crankAngleDeg * Math.PI) / 180;
  const sinT = Math.sin(theta);
  const cosT = Math.cos(theta);
  const lam = geometry.rodRatioLambda;
  const R = geometry.crankRadiusM;

  const radical = Math.sqrt(Math.max(1e-6, 1 - lam * lam * sinT * sinT));

  const pistonPositionFromTdcM = R * (1 - cosT + (1 / lam) * (1 - radical));
  const pistonVelocityMs = omega * R * (sinT + (lam * sinT * cosT) / radical);

  const cos2T = cosT * cosT - sinT * sinT;
  const sin2T = 2 * sinT * cosT;
  const d2Term =
    cosT +
    (lam * cos2T) / radical +
    (Math.pow(lam, 3) * sin2T * sin2T) / (4 * Math.pow(radical, 3));
  const pistonAccelerationMs2 = omega * omega * R * d2Term;

  const cylinderVolumeM3 =
    geometry.clearanceVolumeM3 + geometry.pistonAreaM2 * pistonPositionFromTdcM;

  const inertialForceN = geometry.reciprocatingMassPerCylKg * Math.abs(pistonAccelerationMs2);

  return {
    crankAngleDeg,
    pistonPositionFromTdcM,
    pistonVelocityMs,
    pistonAccelerationMs2,
    cylinderVolumeM3,
    inertialForceN,
  };
}

/** Mean piston speed S_p = 2 * S * N / 60 (m/s). */
export function computeMeanPistonSpeed(strokeM: number, rpm: number): number {
  const safeRpm = Math.max(0, Number.isFinite(rpm) ? rpm : 0);
  return 2 * strokeM * (safeRpm / 60);
}

/** Peak piston acceleration occurs at TDC (theta = 0): a_max = omega^2 * R * (1 + lambda). */
export function computePeakPistonAcceleration(geometry: GeometrySummary, rpm: number): number {
  const safeRpm = Math.max(0, Number.isFinite(rpm) ? rpm : 0);
  const omega = (2 * Math.PI * safeRpm) / 60;
  return omega * omega * geometry.crankRadiusM * (1 + geometry.rodRatioLambda);
}

/** Generates a full 360-degree crank kinematics trace for charts and verification. */
export function generateKinematicsCurve(
  geometry: GeometrySummary,
  rpm: number,
  stepDeg = 5,
): CrankKinematicsSample[] {
  const samples: CrankKinematicsSample[] = [];
  const safeStep = Math.max(1, stepDeg);
  for (let deg = 0; deg <= 360; deg += safeStep) {
    samples.push(sampleCrankKinematics(geometry, rpm, deg));
  }
  return samples;
}
