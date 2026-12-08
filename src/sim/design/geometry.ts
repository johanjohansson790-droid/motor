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
  AspirationType,
  BlockMaterialId,
  CamProfileId,
  CoolingSystemId,
  CrankKinematicsSample,
  EcuCalibration,
  EngineConfig,
  GeometrySummary,
  HeadMaterialId,
  LubricationSystemId,
  PistonMaterialId,
} from '../types';

const VALID_ASPIRATIONS: ReadonlySet<AspirationType> = new Set([
  'naturally_aspirated',
  'single_turbo',
  'twin_turbo',
  'sequential_turbo',
  'vgt_turbo',
  'compound_turbo',
]);

function hasOwnKey<T extends object>(obj: T, key: unknown): key is keyof T {
  return typeof key === 'string' && Object.prototype.hasOwnProperty.call(obj, key);
}

export function clamp(value: number, min: number, max: number): number {
  if (!Number.isFinite(value)) return min;
  if (value < min) return min;
  if (value > max) return max;
  return value;
}

/**
 * Pure internal ECU calibration sanitizer (zero dependency on computeGeometry to avoid circular imports).
 * Validates axis lengths, strictly ascending breakpoints, finite numbers, and physical SI bounds.
 */
export function sanitizeEcuCalibrationCore(
  raw: unknown,
  config: EngineConfig,
): EcuCalibration | undefined {
  if (raw === null || raw === undefined || typeof raw !== 'object' || Array.isArray(raw)) {
    return undefined;
  }

  const obj = raw as Record<string, unknown>;
  const hasRecognizedKey =
    'enabled' in obj ||
    'rpmAxis' in obj ||
    'loadAxis' in obj ||
    'fuelMapKg' in obj ||
    'boostTargetMapPa' in obj ||
    'timingMapDegBTDC' in obj ||
    'railPressureMapPa' in obj ||
    'lambdaTargetMap' in obj ||
    'torqueLimitNm' in obj;
  if (!hasRecognizedKey) {
    return undefined;
  }

  const fuelSpec = hasOwnKey(FUEL_SPECS, config.fuelType)
    ? FUEL_SPECS[config.fuelType]
    : FUEL_SPECS.diesel;
  const isSI = fuelSpec.cycleType === 'spark_ignition';
  const isHydrogen = fuelSpec.id === 'hydrogen';

  const defaultRpmAxis: number[] = [];
  for (let i = 0; i < 8; i++) {
    defaultRpmAxis.push(
      Math.round((config.idleRpm + (config.redlineRpm - config.idleRpm) * (i / 7)) / 25) * 25,
    );
  }
  const defaultLoadAxis = [0.1, 0.25, 0.45, 0.65, 0.85, 1.0];

  const sanitizeAxis = (
    rawAxis: unknown,
    fallback: number[],
    minLen: number,
    maxLen: number,
    minVal: number,
    maxVal: number,
    minStep: number,
  ): number[] => {
    if (!Array.isArray(rawAxis) || rawAxis.length < minLen) {
      return [...fallback];
    }
    const sliced = rawAxis.slice(0, maxLen);
    const out: number[] = [];
    for (let i = 0; i < sliced.length; i++) {
      const candidate = typeof sliced[i] === 'number' ? sliced[i] : Number.NaN;
      const fb = fallback[Math.min(i, fallback.length - 1)] ?? minVal;
      const rawVal = Number.isFinite(candidate) ? clamp(candidate, minVal, maxVal) : clamp(fb, minVal, maxVal);
      if (i === 0) {
        out.push(rawVal);
      } else {
        const prev = out[i - 1]!;
        const nextVal = rawVal <= prev ? Math.min(maxVal, prev + minStep) : rawVal;
        out.push(nextVal);
      }
    }
    // Ensure strictly ascending even if clamped against maxVal at upper end
    if (out.length >= 2 && out[out.length - 1]! <= out[0]!) {
      return [...fallback];
    }
    return out;
  };

  const rpmAxis = sanitizeAxis(
    obj.rpmAxis,
    defaultRpmAxis,
    2,
    16,
    PARAM_LIMITS.idleRpm.min,
    PARAM_LIMITS.redlineRpm.max + 500,
    10,
  );
  const loadAxis = sanitizeAxis(
    obj.loadAxis,
    defaultLoadAxis,
    2,
    12,
    0.02,
    1.0,
    0.01,
  );

  const nR = rpmAxis.length;
  const nL = loadAxis.length;

  const sanitizeTable2D = (
    rawTable: unknown,
    minVal: number,
    maxVal: number,
    fallbackFn: (r: number, l: number) => number,
  ): number[][] => {
    const out: number[][] = [];
    const tableArr = Array.isArray(rawTable) ? rawTable : null;
    for (let r = 0; r < nR; r++) {
      const rawRow = tableArr && Array.isArray(tableArr[r]) ? (tableArr[r] as unknown[]) : null;
      const row: number[] = [];
      for (let l = 0; l < nL; l++) {
        const rawCell = rawRow && typeof rawRow[l] === 'number' ? (rawRow[l] as number) : Number.NaN;
        const val = Number.isFinite(rawCell) ? clamp(rawCell, minVal, maxVal) : clamp(fallbackFn(r, l), minVal, maxVal);
        row.push(val);
      }
      out.push(row);
    }
    return out;
  };

  const sanitizeCurve1D = (
    rawCurve: unknown,
    len: number,
    minVal: number,
    maxVal: number,
    fallbackFn: (i: number) => number,
  ): number[] => {
    const arr = Array.isArray(rawCurve) ? rawCurve : null;
    const out: number[] = [];
    for (let i = 0; i < len; i++) {
      const rawCell = arr && typeof arr[i] === 'number' ? (arr[i] as number) : Number.NaN;
      out.push(
        Number.isFinite(rawCell) ? clamp(rawCell, minVal, maxVal) : clamp(fallbackFn(i), minVal, maxVal),
      );
    }
    return out;
  };

  const maxFuelUpper = PARAM_LIMITS.maxFuelPerCycleKg.max * 1.6;
  const maxBoostUpper =
    config.aspiration === 'naturally_aspirated' ? 0 : PARAM_LIMITS.targetBoostPa.max * 1.15;
  const maxTimingUpper = isSI ? 42 : 20;
  const maxRailUpper = isHydrogen ? 45e6 : isSI ? 40e6 : 320e6;
  const maxLambdaUpper = isHydrogen ? 6.0 : 2.5;

  const fuelMapKg = sanitizeTable2D(
    obj.fuelMapKg,
    0,
    maxFuelUpper,
    (_r, l) => config.maxFuelPerCycleKg * Math.pow(loadAxis[l]!, 1.08),
  );
  const boostTargetMapPa = sanitizeTable2D(
    obj.boostTargetMapPa,
    0,
    maxBoostUpper,
    (_r, l) =>
      config.aspiration === 'naturally_aspirated'
        ? 0
        : Math.round(config.targetBoostPa * Math.pow(loadAxis[l]!, 1.35)),
  );
  const timingMapDegBTDC = sanitizeTable2D(
    obj.timingMapDegBTDC,
    0,
    maxTimingUpper,
    () => config.injectionTimingDegBTDC,
  );
  const railPressureMapPa = sanitizeTable2D(
    obj.railPressureMapPa,
    3e5,
    maxRailUpper,
    () => config.injectionPressurePa,
  );
  const lambdaTargetMap = sanitizeTable2D(
    obj.lambdaTargetMap,
    0.75,
    maxLambdaUpper,
    (_r, l) =>
      isHydrogen
        ? clamp(config.minLambda / Math.max(0.2, Math.pow(loadAxis[l]!, 0.78)), 1.3, 4.55)
        : isSI
          ? loadAxis[l]! >= 0.85
            ? clamp(config.minLambda, 0.82, 1.0)
            : 1.0
          : clamp(config.minLambda, 1.08, 2.2),
  );

  const torqueLimitNm = sanitizeCurve1D(obj.torqueLimitNm, nR, 100, 15_000, () => 4500);
  const throttleResponseCurve = sanitizeCurve1D(
    obj.throttleResponseCurve,
    nL,
    0,
    1,
    (i) => loadAxis[i]!,
  );
  const engineBrakeMapFraction = sanitizeCurve1D(
    obj.engineBrakeMapFraction,
    nR,
    0,
    1,
    (i) => 0.2 + 0.8 * (i / Math.max(1, nR - 1)),
  );

  const rawTd =
    obj.thermalDerating && typeof obj.thermalDerating === 'object' && !Array.isArray(obj.thermalDerating)
      ? (obj.thermalDerating as Record<string, unknown>)
      : {};
  const coolantStartK = clamp(
    typeof rawTd.coolantStartK === 'number' ? rawTd.coolantStartK : 375.15,
    330,
    400,
  );
  const coolantFullCutK = clamp(
    typeof rawTd.coolantFullCutK === 'number' ? rawTd.coolantFullCutK : 389.15,
    coolantStartK + 2,
    420,
  );
  const coolantMaxCutFraction = clamp(
    typeof rawTd.coolantMaxCutFraction === 'number' ? rawTd.coolantMaxCutFraction : 0.45,
    0,
    0.85,
  );
  const defaultEgtStartK = isSI ? 1123.15 : 1013.15;
  const defaultEgtFullK = isSI ? 1213.15 : 1093.15;
  const egtStartK = clamp(
    typeof rawTd.egtStartK === 'number' ? rawTd.egtStartK : defaultEgtStartK,
    700,
    1300,
  );
  const egtFullCutK = clamp(
    typeof rawTd.egtFullCutK === 'number' ? rawTd.egtFullCutK : defaultEgtFullK,
    egtStartK + 10,
    1400,
  );
  const egtMaxCutFraction = clamp(
    typeof rawTd.egtMaxCutFraction === 'number' ? rawTd.egtMaxCutFraction : 0.4,
    0,
    0.85,
  );

  return {
    enabled: Boolean(obj.enabled),
    rpmAxis,
    loadAxis,
    fuelMapKg,
    boostTargetMapPa,
    timingMapDegBTDC,
    railPressureMapPa,
    lambdaTargetMap,
    torqueLimitNm,
    throttleResponseCurve,
    engineBrakeMapFraction,
    thermalDerating: {
      enabled: rawTd.enabled === undefined ? true : Boolean(rawTd.enabled),
      coolantStartK,
      coolantFullCutK,
      coolantMaxCutFraction,
      egtStartK,
      egtFullCutK,
      egtMaxCutFraction,
    },
  };
}

/**
 * Sanitizes and clamps any EngineConfig into a physically valid, numerically safe domain.
 * Prevents NaN, Infinity, zero/negative dimensions, geometrically impossible rod lengths,
 * or corrupted enum/ECU fields from crashing downstream solvers.
 * Fuel-aware for both CI (Diesel / HPDI LNG) and SI (Gasoline / E85 / CNG / Hydrogen) bounds.
 */
export function sanitizeEngineConfig(input: EngineConfig): EngineConfig {
  const safeInput =
    input && typeof input === 'object' ? input : ({} as EngineConfig);

  const layoutKey = hasOwnKey(LAYOUT_SPECS, safeInput.layout) ? safeInput.layout : 'I6';
  const fuelKey = hasOwnKey(FUEL_SPECS, safeInput.fuelType) ? safeInput.fuelType : 'diesel';
  const blockMaterial: BlockMaterialId = hasOwnKey(BLOCK_MATERIALS, safeInput.blockMaterial)
    ? safeInput.blockMaterial
    : 'cgi';
  const headMaterial: HeadMaterialId = hasOwnKey(HEAD_MATERIALS, safeInput.headMaterial)
    ? safeInput.headMaterial
    : 'cgi';
  const pistonMaterial: PistonMaterialId = hasOwnKey(PISTON_MATERIALS, safeInput.pistonMaterial)
    ? safeInput.pistonMaterial
    : 'forged_steel';
  const camProfile: CamProfileId = hasOwnKey(CAM_PROFILES, safeInput.camProfile)
    ? safeInput.camProfile
    : 'balanced';
  const coolingSystem: CoolingSystemId = hasOwnKey(COOLING_SYSTEMS, safeInput.coolingSystem)
    ? safeInput.coolingSystem
    : 'heavy_duty';
  const lubricationSystem: LubricationSystemId = hasOwnKey(
    LUBRICATION_SYSTEMS,
    safeInput.lubricationSystem,
  )
    ? safeInput.lubricationSystem
    : 'standard';
  const aspiration: AspirationType =
    typeof safeInput.aspiration === 'string' &&
    VALID_ASPIRATIONS.has(safeInput.aspiration as AspirationType)
      ? (safeInput.aspiration as AspirationType)
      : 'single_turbo';

  const layoutSpec = LAYOUT_SPECS[layoutKey];
  const fuelSpec = FUEL_SPECS[fuelKey];
  const isSI = fuelSpec.cycleType === 'spark_ignition';

  const cylinders =
    typeof safeInput.cylinders === 'number' &&
    layoutSpec.allowedCylinders.includes(safeInput.cylinders)
      ? safeInput.cylinders
      : layoutSpec.defaultCylinders;

  const boreM = clamp(safeInput.boreM, PARAM_LIMITS.boreM.min, PARAM_LIMITS.boreM.max);
  const strokeM = clamp(safeInput.strokeM, PARAM_LIMITS.strokeM.min, PARAM_LIMITS.strokeM.max);

  const minRodM = strokeM * PARAM_LIMITS.minRodToStrokeRatio;
  const maxRodM = strokeM * PARAM_LIMITS.maxRodToStrokeRatio;
  const conRodLengthM = clamp(safeInput.conRodLengthM, minRodM, maxRodM);

  const compressionRatio = clamp(
    safeInput.compressionRatio,
    fuelSpec.crBounds.min,
    fuelSpec.crBounds.max,
  );

  const idleRpm = clamp(safeInput.idleRpm, PARAM_LIMITS.idleRpm.min, PARAM_LIMITS.idleRpm.max);
  const maxRedlineForCycle = isSI ? PARAM_LIMITS.redlineRpm.max : 3600;
  const redlineRpm = clamp(
    safeInput.redlineRpm,
    Math.max(idleRpm + 700, PARAM_LIMITS.redlineRpm.min),
    maxRedlineForCycle,
  );
  const governedPeakPowerRpm = clamp(
    safeInput.governedPeakPowerRpm,
    idleRpm + 500,
    redlineRpm - 100,
  );

  const targetBoostPa =
    aspiration === 'naturally_aspirated'
      ? 0
      : clamp(
          safeInput.targetBoostPa,
          PARAM_LIMITS.targetBoostPa.min,
          PARAM_LIMITS.targetBoostPa.max,
        );

  const turboSizeFactor = clamp(
    safeInput.turboSizeFactor ?? 1.0,
    PARAM_LIMITS.turboSizeFactor.min,
    PARAM_LIMITS.turboSizeFactor.max,
  );

  const pilotFuelEnergyShare =
    fuelSpec.id === 'lng_dual_fuel'
      ? clamp(
          safeInput.pilotFuelEnergyShare,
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

  const baseSanitized: EngineConfig = {
    ...safeInput,
    id: typeof safeInput.id === 'string' && safeInput.id.length > 0 ? safeInput.id : 'eng-sanitized',
    name: typeof safeInput.name === 'string' && safeInput.name.length > 0 ? safeInput.name : 'Engine',
    description: typeof safeInput.description === 'string' ? safeInput.description : '',
    createdAt: Number.isFinite(safeInput.createdAt) ? safeInput.createdAt : 0,
    updatedAt: Number.isFinite(safeInput.updatedAt) ? safeInput.updatedAt : 0,
    layout: layoutSpec.id,
    fuelType: fuelSpec.id,
    blockMaterial,
    headMaterial,
    pistonMaterial,
    camProfile,
    coolingSystem,
    lubricationSystem,
    aspiration,
    cylinders,
    bankAngleDeg: layoutSpec.defaultBankAngleDeg,
    boreM,
    strokeM,
    conRodLengthM,
    compressionRatio,
    valvesPerCylinder: safeInput.valvesPerCylinder === 2 ? 2 : 4,
    pilotFuelEnergyShare,
    injectionPressurePa: clamp(safeInput.injectionPressurePa, minInjPa, maxInjPa),
    injectionTimingDegBTDC: clamp(safeInput.injectionTimingDegBTDC, 0, maxTimingDeg),
    maxFuelPerCycleKg: clamp(
      safeInput.maxFuelPerCycleKg,
      PARAM_LIMITS.maxFuelPerCycleKg.min,
      PARAM_LIMITS.maxFuelPerCycleKg.max,
    ),
    minLambda: clamp(safeInput.minLambda, minLambdaMin, maxLambdaMax),
    targetBoostPa,
    turboSizeFactor,
    intercoolerEfficiency:
      aspiration === 'naturally_aspirated'
        ? 0
        : clamp(
            safeInput.intercoolerEfficiency,
            PARAM_LIMITS.intercoolerEfficiency.min,
            PARAM_LIMITS.intercoolerEfficiency.max,
          ),
    exhaustRestrictionFactor: clamp(
      safeInput.exhaustRestrictionFactor,
      PARAM_LIMITS.exhaustRestrictionFactor.min,
      PARAM_LIMITS.exhaustRestrictionFactor.max,
    ),
    idleRpm,
    governedPeakPowerRpm,
    redlineRpm,
    ecuCalibration: undefined,
  };

  if (safeInput.ecuCalibration !== undefined) {
    baseSanitized.ecuCalibration = sanitizeEcuCalibrationCore(
      safeInput.ecuCalibration,
      baseSanitized,
    );
  }

  return baseSanitized;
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

  const isBoxer4 = config.layout === 'BOXER' && config.cylinders === 4;
  const primaryUnbalance = isBoxer4 ? 0.0 : layoutSpec.primaryUnbalance;
  const secondaryUnbalance = isBoxer4 ? 0.22 : layoutSpec.secondaryUnbalance;
  const requiresBalanceShaft = isBoxer4 ? false : layoutSpec.requiresBalanceShaft;

  // Smooth power-law dry mass scaling anchored to verified HD-13 benchmark (~1195 kg @ 12.78 L CGI I6)
  // while scaling 1-3 L light-duty aluminum builds realistically (~90-175 kg).
  const dispLiters = totalDisplacementM3 * 1000;
  const dispScale = Math.max(0.04, dispLiters / 12.78);
  const auxScale = Math.pow(dispScale, 0.72);
  const structuralMassKg =
    1008 *
    Math.pow(dispScale, 0.92) *
    layoutSpec.blockMassFactor *
    (0.55 * blockMat.massMultiplier +
      0.27 * headMat.massMultiplier +
      0.18 * pistonMat.reciprocatingMassFactor);

  const turboSizeMassMod = 0.85 + 0.15 * (config.turboSizeFactor ?? 1.0);
  const baseAspirationMassKg =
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
  const aspirationMassKg = baseAspirationMassKg * auxScale;

  // Charge-air intercooler & exhaust aftertreatment (DPF/SCR) mass trade-offs
  const intercoolerMassKg =
    config.aspiration === 'naturally_aspirated' || config.intercoolerEfficiency <= 0
      ? 0
      : (10 + 22 * Math.pow(config.intercoolerEfficiency / 0.85, 1.4)) * auxScale;
  const aftertreatmentMassKg =
    (12 + 24 * Math.pow(Math.max(0.5, config.exhaustRestrictionFactor), 1.5)) * auxScale;
  const balanceShaftMassKg = requiresBalanceShaft ? 16 * auxScale : 0;

  const baseFuelHardwareMassKg =
    config.fuelType === 'lng_dual_fuel'
      ? 28
      : config.fuelType === 'hydrogen'
        ? 24
        : config.fuelType === 'cng'
          ? 18
          : 0;
  const fuelHardwareMassKg = baseFuelHardwareMassKg * (0.5 + 0.5 * auxScale);

  const estimatedDryMassKg =
    structuralMassKg +
    aspirationMassKg +
    intercoolerMassKg +
    aftertreatmentMassKg +
    balanceShaftMassKg +
    fuelHardwareMassKg +
    coolingSpec.massKg * auxScale +
    lubeSpec.massKg * auxScale;

  // Power-law rotational inertia (crankshaft + flywheel + damper): ~2.86 kg*m^2 @ 12.8 L, ~0.18-0.32 kg*m^2 @ 1.4-2.2 L
  const rotationalInertiaKgM2 =
    2.86 * Math.pow(dispScale, 1.22) * (0.88 + 0.12 * pistonMat.reciprocatingMassFactor);

  // Manufacturing cost estimate (EUR) — intercooler & aftertreatment costs are broken out explicitly below
  const baseCostEur =
    2_400 * (0.35 + 0.65 * auxScale) +
    dispLiters *
      690 *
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
  const intercoolerCostEur =
    config.aspiration === 'naturally_aspirated' || config.intercoolerEfficiency <= 0
      ? 0
      : (450 + 1_450 * Math.pow(config.intercoolerEfficiency / 0.85, 1.6)) *
        (0.45 + 0.55 * auxScale);
  const aftertreatmentCostEur =
    (600 + 2_200 * Math.pow(Math.max(0.5, config.exhaustRestrictionFactor), 1.6)) *
    (0.45 + 0.55 * auxScale);
  const balanceShaftCostEur = requiresBalanceShaft ? 580 * (0.5 + 0.5 * auxScale) : 0;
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
      intercoolerCostEur +
      aftertreatmentCostEur +
      balanceShaftCostEur +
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
    primaryUnbalance,
    secondaryUnbalance,
    requiresBalanceShaft,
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
