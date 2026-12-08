import {
  BLOCK_MATERIALS,
  CAM_PROFILES,
  COOLING_SYSTEMS,
  FUEL_SPECS,
  HEAD_MATERIALS,
  LAYOUT_SPECS,
  LUBRICATION_SYSTEMS,
  PISTON_MATERIALS,
} from '../sim/constants';
import { clamp, sanitizeEngineConfig } from '../sim/design/geometry';
import {
  createFreshWearState,
  overhaulWearState,
  sanitizeWearState,
} from '../sim/durability/wearModel';
import type {
  AspirationType,
  BlockMaterialId,
  CamProfileId,
  ChallengeEvaluation,
  ChallengeMedal,
  ComponentWearState,
  CoolingSystemId,
  DynoTestMode,
  DynoTestRun,
  DynoTimeSeriesSample,
  EcuCalibration,
  EngineConfig,
  EngineLayout,
  EngineWearRecord,
  FuelType,
  HeadMaterialId,
  LimitSeverity,
  LubricationSystemId,
  PistonMaterialId,
  VehicleRunRecord,
} from '../sim/types';
import {
  DEFAULT_UNIT_PREFERENCES,
  type UnitPreferences,
} from '../utils/units';

export type LanguageCode = 'sv' | 'en';

export interface AppSettings {
  id: 'user-settings';
  language: LanguageCode;
  units: UnitPreferences;
  activeEngineId: string | null;
}

export interface SaveBackupPayload {
  schemaVersion: 1 | 2;
  exportedAt: number;
  engines: EngineConfig[];
  dynoRuns: DynoTestRun[];
  challengeResults: ChallengeEvaluation[];
  settings: AppSettings;
  engineWear?: EngineWearRecord[];
  vehicleRuns?: VehicleRunRecord[];
}

export interface StorageEstimate {
  usageBytes: number;
  quotaBytes: number;
}

const DB_NAME = 'engine-works-db';
const DB_VERSION = 2;
const STORE_ENGINES = 'engines';
const STORE_DYNO_RUNS = 'dynoRuns';
const STORE_CHALLENGES = 'challengeResults';
const STORE_SETTINGS = 'settings';
const STORE_ENGINE_WEAR = 'engineWear';
const STORE_VEHICLE_RUNS = 'vehicleRuns';

const ALL_STORES = [
  STORE_ENGINES,
  STORE_DYNO_RUNS,
  STORE_CHALLENGES,
  STORE_SETTINGS,
  STORE_ENGINE_WEAR,
  STORE_VEHICLE_RUNS,
] as const;

const MAX_STORED_DYNO_SAMPLES = 200;
const MAX_STORED_VEHICLE_SAMPLES = 400;

const VALID_ASPIRATIONS: ReadonlySet<AspirationType> = new Set([
  'naturally_aspirated',
  'single_turbo',
  'twin_turbo',
  'sequential_turbo',
  'vgt_turbo',
  'compound_turbo',
]);

const VALID_DYNO_MODES: ReadonlySet<DynoTestMode> = new Set([
  'wot_sweep',
  'steady_state',
  'step_load',
  'constant_torque',
  'constant_power',
  'transient_tip_in',
  'cold_start',
  'warm_start',
  'endurance_full_load',
  'engine_brake',
  'durability_test',
]);

const VALID_SEVERITIES: ReadonlySet<LimitSeverity> = new Set(['ok', 'warning', 'critical']);
const VALID_MEDALS: ReadonlySet<ChallengeMedal> = new Set(['none', 'bronze', 'silver', 'gold']);

export const DEFAULT_SETTINGS: AppSettings = {
  id: 'user-settings',
  language: 'sv',
  units: DEFAULT_UNIT_PREFERENCES,
  activeEngineId: null,
};

let cachedDbPromise: Promise<IDBDatabase> | null = null;

function hasOwn(obj: object, key: unknown): key is string {
  return typeof key === 'string' && Object.prototype.hasOwnProperty.call(obj, key);
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function finiteOr(value: unknown, fallback: number): number {
  return typeof value === 'number' && Number.isFinite(value) ? value : fallback;
}

function resetCachedDb(expected?: Promise<IDBDatabase>): void {
  if (!expected || cachedDbPromise === expected) {
    cachedDbPromise = null;
  }
}

function openDatabase(): Promise<IDBDatabase> {
  if (cachedDbPromise) {
    return cachedDbPromise;
  }
  const promise = new Promise<IDBDatabase>((resolve, reject) => {
    if (typeof indexedDB === 'undefined') {
      reject(new Error('IndexedDB is unavailable in this environment.'));
      return;
    }
    let request: IDBOpenDBRequest;
    try {
      request = indexedDB.open(DB_NAME, DB_VERSION);
    } catch (err) {
      reject(err instanceof Error ? err : new Error('Failed to open IndexedDB.'));
      return;
    }
    request.onupgradeneeded = () => {
      const db = request.result;
      if (!db.objectStoreNames.contains(STORE_ENGINES)) {
        db.createObjectStore(STORE_ENGINES, { keyPath: 'id' });
      }
      if (!db.objectStoreNames.contains(STORE_DYNO_RUNS)) {
        db.createObjectStore(STORE_DYNO_RUNS, { keyPath: 'id' });
      }
      if (!db.objectStoreNames.contains(STORE_CHALLENGES)) {
        db.createObjectStore(STORE_CHALLENGES, { keyPath: 'challengeId' });
      }
      if (!db.objectStoreNames.contains(STORE_SETTINGS)) {
        db.createObjectStore(STORE_SETTINGS, { keyPath: 'id' });
      }
      if (!db.objectStoreNames.contains(STORE_ENGINE_WEAR)) {
        db.createObjectStore(STORE_ENGINE_WEAR, { keyPath: 'engineId' });
      }
      if (!db.objectStoreNames.contains(STORE_VEHICLE_RUNS)) {
        db.createObjectStore(STORE_VEHICLE_RUNS, { keyPath: 'id' });
      }
    };
    request.onblocked = () => {
      resetCachedDb(promise);
      reject(new Error('IndexedDB open blocked by another connection.'));
    };
    request.onsuccess = () => {
      const db = request.result;
      db.onversionchange = () => {
        resetCachedDb(promise);
        try {
          db.close();
        } catch {
          // Ignore close errors
        }
      };
      db.onclose = () => {
        resetCachedDb(promise);
      };
      resolve(db);
    };
    request.onerror = () => {
      resetCachedDb(promise);
      reject(request.error ?? new Error('Failed to open IndexedDB.'));
    };
  });

  promise.catch(() => {
    resetCachedDb(promise);
  });
  cachedDbPromise = promise;
  return promise;
}

async function withDatabase<T>(fn: (db: IDBDatabase) => Promise<T>): Promise<T> {
  const db = await openDatabase();
  try {
    return await fn(db);
  } catch (err) {
    if (
      err &&
      typeof err === 'object' &&
      'name' in err &&
      (err as { name?: string }).name === 'InvalidStateError'
    ) {
      resetCachedDb();
      const freshDb = await openDatabase();
      return await fn(freshDb);
    }
    throw err;
  }
}

function txRequest<T>(request: IDBRequest<T>): Promise<T> {
  return new Promise((resolve, reject) => {
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error ?? new Error('IndexedDB transaction failed.'));
  });
}

function txComplete(tx: IDBTransaction): Promise<void> {
  return new Promise((resolve, reject) => {
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error ?? new Error('IndexedDB transaction failed.'));
    tx.onabort = () => reject(tx.error ?? new Error('IndexedDB transaction aborted.'));
  });
}

function sanitizeEcuCalibration(raw: unknown): EcuCalibration | undefined {
  if (!isPlainObject(raw)) return undefined;

  const rawRpmAxis = raw.rpmAxis;
  const rawLoadAxis = raw.loadAxis;
  if (!Array.isArray(rawRpmAxis) || rawRpmAxis.length < 2) return undefined;
  if (!Array.isArray(rawLoadAxis) || rawLoadAxis.length < 2) return undefined;

  const rpmAxis = rawRpmAxis.map((v) => (typeof v === 'number' && Number.isFinite(v) ? v : NaN));
  const loadAxis = rawLoadAxis.map((v) => (typeof v === 'number' && Number.isFinite(v) ? v : NaN));
  if (rpmAxis.some((v) => !Number.isFinite(v) || v <= 0)) return undefined;
  if (loadAxis.some((v) => !Number.isFinite(v) || v < 0 || v > 1.05)) return undefined;
  for (let i = 1; i < rpmAxis.length; i++) {
    if (rpmAxis[i]! <= rpmAxis[i - 1]!) return undefined;
  }
  for (let i = 1; i < loadAxis.length; i++) {
    if (loadAxis[i]! <= loadAxis[i - 1]!) return undefined;
  }

  const nR = rpmAxis.length;
  const nL = loadAxis.length;

  const sanitizeTable2D = (
    table: unknown,
    minVal: number,
    maxVal: number,
  ): number[][] | null => {
    if (!Array.isArray(table) || table.length !== nR) return null;
    const out: number[][] = [];
    for (let r = 0; r < nR; r++) {
      const row = table[r];
      if (!Array.isArray(row) || row.length !== nL) return null;
      const cleanRow: number[] = [];
      for (let l = 0; l < nL; l++) {
        const cell = row[l];
        if (typeof cell !== 'number' || !Number.isFinite(cell)) return null;
        cleanRow.push(clamp(cell, minVal, maxVal));
      }
      out.push(cleanRow);
    }
    return out;
  };

  const sanitizeArray1D = (
    arr: unknown,
    expectedLen: number,
    minVal: number,
    maxVal: number,
  ): number[] | null => {
    if (!Array.isArray(arr) || arr.length !== expectedLen) return null;
    const out: number[] = [];
    for (let i = 0; i < expectedLen; i++) {
      const cell = arr[i];
      if (typeof cell !== 'number' || !Number.isFinite(cell)) return null;
      out.push(clamp(cell, minVal, maxVal));
    }
    return out;
  };

  const fuelMapKg = sanitizeTable2D(raw.fuelMapKg, 0, 1e-3);
  const boostTargetMapPa = sanitizeTable2D(raw.boostTargetMapPa, 0, 5e5);
  const timingMapDegBTDC = sanitizeTable2D(raw.timingMapDegBTDC, -10, 45);
  const railPressureMapPa = sanitizeTable2D(raw.railPressureMapPa, 1e5, 350e6);
  const lambdaTargetMap = sanitizeTable2D(raw.lambdaTargetMap, 0.65, 6.0);
  const torqueLimitNm = sanitizeArray1D(raw.torqueLimitNm, nR, 50, 20_000);
  const throttleResponseCurve = sanitizeArray1D(raw.throttleResponseCurve, nL, 0, 1);
  const engineBrakeMapFraction = sanitizeArray1D(raw.engineBrakeMapFraction, nR, 0, 1);

  if (
    !fuelMapKg ||
    !boostTargetMapPa ||
    !timingMapDegBTDC ||
    !railPressureMapPa ||
    !lambdaTargetMap ||
    !torqueLimitNm ||
    !throttleResponseCurve ||
    !engineBrakeMapFraction
  ) {
    return undefined;
  }

  const td = isPlainObject(raw.thermalDerating) ? raw.thermalDerating : null;
  const coolantStartK = clamp(finiteOr(td?.coolantStartK, 375.15), 340, 420);
  const coolantFullCutK = clamp(
    finiteOr(td?.coolantFullCutK, 389.15),
    coolantStartK + 2,
    440,
  );
  const egtStartK = clamp(finiteOr(td?.egtStartK, 1013.15), 650, 1350);
  const egtFullCutK = clamp(finiteOr(td?.egtFullCutK, 1093.15), egtStartK + 10, 1450);

  return {
    enabled: Boolean(raw.enabled),
    rpmAxis,
    loadAxis: loadAxis.map((v) => clamp(v, 0.05, 1.0)),
    fuelMapKg,
    boostTargetMapPa,
    timingMapDegBTDC,
    railPressureMapPa,
    lambdaTargetMap,
    torqueLimitNm,
    throttleResponseCurve,
    engineBrakeMapFraction,
    thermalDerating: {
      enabled: td ? Boolean(td.enabled) : true,
      coolantStartK,
      coolantFullCutK,
      coolantMaxCutFraction: clamp(finiteOr(td?.coolantMaxCutFraction, 0.45), 0, 0.9),
      egtStartK,
      egtFullCutK,
      egtMaxCutFraction: clamp(finiteOr(td?.egtMaxCutFraction, 0.4), 0, 0.9),
    },
  };
}

/**
 * Strictly validates and sanitizes an untrusted or persisted EngineConfig so
 * invalid enum tables, prototype keys, NaN numbers, or corrupted ECU maps
 * can never crash computeGeometry() or startup hydration.
 */
function sanitizePersistedEngine(raw: unknown): EngineConfig | null {
  if (!isPlainObject(raw)) return null;
  if (typeof raw.id !== 'string' || raw.id.trim().length === 0) return null;
  if (typeof raw.name !== 'string' || raw.name.trim().length === 0) return null;

  const now = Date.now();
  const layout: EngineLayout = hasOwn(LAYOUT_SPECS, raw.layout)
    ? (raw.layout as EngineLayout)
    : 'I6';
  const fuelType: FuelType = hasOwn(FUEL_SPECS, raw.fuelType)
    ? (raw.fuelType as FuelType)
    : 'diesel';
  const blockMaterial: BlockMaterialId = hasOwn(BLOCK_MATERIALS, raw.blockMaterial)
    ? (raw.blockMaterial as BlockMaterialId)
    : 'cgi';
  const headMaterial: HeadMaterialId = hasOwn(HEAD_MATERIALS, raw.headMaterial)
    ? (raw.headMaterial as HeadMaterialId)
    : 'cgi';
  const pistonMaterial: PistonMaterialId = hasOwn(PISTON_MATERIALS, raw.pistonMaterial)
    ? (raw.pistonMaterial as PistonMaterialId)
    : 'forged_steel';
  const camProfile: CamProfileId = hasOwn(CAM_PROFILES, raw.camProfile)
    ? (raw.camProfile as CamProfileId)
    : 'balanced';
  const coolingSystem: CoolingSystemId = hasOwn(COOLING_SYSTEMS, raw.coolingSystem)
    ? (raw.coolingSystem as CoolingSystemId)
    : 'heavy_duty';
  const lubricationSystem: LubricationSystemId = hasOwn(
    LUBRICATION_SYSTEMS,
    raw.lubricationSystem,
  )
    ? (raw.lubricationSystem as LubricationSystemId)
    : 'standard';
  const aspiration: AspirationType =
    typeof raw.aspiration === 'string' && VALID_ASPIRATIONS.has(raw.aspiration as AspirationType)
      ? (raw.aspiration as AspirationType)
      : 'single_turbo';

  const ecuCalibration = sanitizeEcuCalibration(raw.ecuCalibration);

  const candidate: EngineConfig = {
    id: raw.id,
    name: raw.name,
    description: typeof raw.description === 'string' ? raw.description : '',
    createdAt: finiteOr(raw.createdAt, now),
    updatedAt: finiteOr(raw.updatedAt, now),
    isPreset: false,
    layout,
    cylinders: finiteOr(raw.cylinders, LAYOUT_SPECS[layout].defaultCylinders),
    bankAngleDeg: finiteOr(raw.bankAngleDeg, LAYOUT_SPECS[layout].defaultBankAngleDeg),
    boreM: finiteOr(raw.boreM, 0.131),
    strokeM: finiteOr(raw.strokeM, 0.158),
    conRodLengthM: finiteOr(raw.conRodLengthM, 0.26),
    compressionRatio: finiteOr(raw.compressionRatio, 17.0),
    blockMaterial,
    headMaterial,
    pistonMaterial,
    valvesPerCylinder: raw.valvesPerCylinder === 2 ? 2 : 4,
    camProfile,
    fuelType,
    pilotFuelEnergyShare: finiteOr(raw.pilotFuelEnergyShare, 0.08),
    injectionPressurePa: finiteOr(raw.injectionPressurePa, 220e6),
    injectionTimingDegBTDC: finiteOr(raw.injectionTimingDegBTDC, 6),
    maxFuelPerCycleKg: finiteOr(raw.maxFuelPerCycleKg, 240e-6),
    minLambda: finiteOr(raw.minLambda, 1.25),
    aspiration,
    targetBoostPa: finiteOr(raw.targetBoostPa, 2.0e5),
    turboSizeFactor: finiteOr(raw.turboSizeFactor, 1.0),
    intercoolerEfficiency: finiteOr(raw.intercoolerEfficiency, 0.8),
    exhaustRestrictionFactor: finiteOr(raw.exhaustRestrictionFactor, 1.0),
    coolingSystem,
    lubricationSystem,
    idleRpm: finiteOr(raw.idleRpm, 600),
    governedPeakPowerRpm: finiteOr(raw.governedPeakPowerRpm, 1800),
    redlineRpm: finiteOr(raw.redlineRpm, 2200),
    ...(ecuCalibration ? { ecuCalibration } : {}),
  };

  return sanitizeEngineConfig(candidate);
}

function stripDynoSampleBloat(sample: DynoTimeSeriesSample): DynoTimeSeriesSample {
  const op = sample.operatingPoint;
  if (!op) return sample;
  if (
    Array.isArray(op.pvDiagram) &&
    op.pvDiagram.length === 0 &&
    Array.isArray(op.limits) &&
    op.limits.length === 0
  ) {
    return sample;
  }
  return {
    ...sample,
    operatingPoint: {
      ...op,
      pvDiagram: [],
      limits: [],
    },
  };
}

/**
 * Compacts a DynoTestRun for IndexedDB persistence:
 * - Preserves `durability_test` runs (and empty-sample runs) completely intact.
 * - Strips heavy unused per-sample `operatingPoint.pvDiagram` and `operatingPoint.limits`.
 * - Downsamples telemetry arrays to <= 200 points while preserving endpoints and peak
 *   power, torque, temperature (coolant/oil/exhaust/piston/turbo), boost, PCP, and turbo speed samples.
 */
export function compactDynoRun(run: DynoTestRun): DynoTestRun {
  if (
    run.mode === 'durability_test' ||
    !Array.isArray(run.samples) ||
    run.samples.length === 0
  ) {
    return run;
  }

  const samples = run.samples;
  const n = samples.length;

  if (n <= MAX_STORED_DYNO_SAMPLES) {
    return {
      ...run,
      samples: samples.map(stripDynoSampleBloat),
    };
  }

  // Track critical peak anchor indices so downsampling never clips extrema
  let maxPowerIdx = 0;
  let maxAbsPowerIdx = 0;
  let maxTorqueIdx = 0;
  let maxAbsTorqueIdx = 0;
  let maxCoolantIdx = 0;
  let maxOilIdx = 0;
  let maxExhaustIdx = 0;
  let maxPistonIdx = 0;
  let maxTurboTempIdx = 0;
  let maxBoostIdx = 0;
  let maxPcpIdx = 0;
  let maxTurboRpmIdx = 0;

  let maxPowerVal = -Infinity;
  let maxAbsPowerVal = -Infinity;
  let maxTorqueVal = -Infinity;
  let maxAbsTorqueVal = -Infinity;
  let maxCoolantVal = -Infinity;
  let maxOilVal = -Infinity;
  let maxExhaustVal = -Infinity;
  let maxPistonVal = -Infinity;
  let maxTurboTempVal = -Infinity;
  let maxBoostVal = -Infinity;
  let maxPcpVal = -Infinity;
  let maxTurboRpmVal = -Infinity;

  for (let i = 0; i < n; i++) {
    const s = samples[i]!;
    const op = s.operatingPoint;
    const th = s.thermal;

    if (op.brakePowerW > maxPowerVal) {
      maxPowerVal = op.brakePowerW;
      maxPowerIdx = i;
    }
    if (Math.abs(op.brakePowerW) > maxAbsPowerVal) {
      maxAbsPowerVal = Math.abs(op.brakePowerW);
      maxAbsPowerIdx = i;
    }
    if (op.torqueNm > maxTorqueVal) {
      maxTorqueVal = op.torqueNm;
      maxTorqueIdx = i;
    }
    if (Math.abs(op.torqueNm) > maxAbsTorqueVal) {
      maxAbsTorqueVal = Math.abs(op.torqueNm);
      maxAbsTorqueIdx = i;
    }
    if (th.coolantTempK > maxCoolantVal) {
      maxCoolantVal = th.coolantTempK;
      maxCoolantIdx = i;
    }
    if (th.oilTempK > maxOilVal) {
      maxOilVal = th.oilTempK;
      maxOilIdx = i;
    }
    const exh = Math.max(th.exhaustSystemTempK, op.exhaustTempK);
    if (exh > maxExhaustVal) {
      maxExhaustVal = exh;
      maxExhaustIdx = i;
    }
    if (th.pistonTempK > maxPistonVal) {
      maxPistonVal = th.pistonTempK;
      maxPistonIdx = i;
    }
    if (th.turboHousingTempK > maxTurboTempVal) {
      maxTurboTempVal = th.turboHousingTempK;
      maxTurboTempIdx = i;
    }
    if (op.boostGaugePa > maxBoostVal) {
      maxBoostVal = op.boostGaugePa;
      maxBoostIdx = i;
    }
    if (op.peakCylinderPressurePa > maxPcpVal) {
      maxPcpVal = op.peakCylinderPressurePa;
      maxPcpIdx = i;
    }
    if (s.turboSpeedRpm > maxTurboRpmVal) {
      maxTurboRpmVal = s.turboSpeedRpm;
      maxTurboRpmIdx = i;
    }
  }

  const anchors = new Set<number>([
    0,
    n - 1,
    maxPowerIdx,
    maxAbsPowerIdx,
    maxTorqueIdx,
    maxAbsTorqueIdx,
    maxCoolantIdx,
    maxOilIdx,
    maxExhaustIdx,
    maxPistonIdx,
    maxTurboTempIdx,
    maxBoostIdx,
    maxPcpIdx,
    maxTurboRpmIdx,
  ]);

  const target = MAX_STORED_DYNO_SAMPLES;
  const selected = new Set<number>();
  for (let i = 0; i < target; i++) {
    const idx = Math.min(n - 1, Math.round((i / (target - 1)) * (n - 1)));
    selected.add(idx);
  }

  // Snap missing anchors in by replacing the nearest non-anchor sample
  for (const anchor of anchors) {
    if (selected.has(anchor)) continue;
    if (selected.size < target) {
      selected.add(anchor);
      continue;
    }
    let bestReplace: number | null = null;
    let bestDist = Infinity;
    for (const candidate of selected) {
      if (anchors.has(candidate)) continue;
      const dist = Math.abs(candidate - anchor);
      if (dist < bestDist) {
        bestDist = dist;
        bestReplace = candidate;
      }
    }
    if (bestReplace !== null) {
      selected.delete(bestReplace);
      selected.add(anchor);
    }
  }

  const sortedIndices = Array.from(selected).sort((a, b) => a - b);
  return {
    ...run,
    samples: sortedIndices.map((idx) => stripDynoSampleBloat(samples[idx]!)),
  };
}

function isValidDynoSample(raw: unknown): raw is DynoTimeSeriesSample {
  if (!isPlainObject(raw)) return false;
  if (
    typeof raw.timeS !== 'number' ||
    !Number.isFinite(raw.timeS) ||
    typeof raw.rpm !== 'number' ||
    !Number.isFinite(raw.rpm) ||
    typeof raw.throttle !== 'number' ||
    !Number.isFinite(raw.throttle)
  ) {
    return false;
  }
  const op = raw.operatingPoint;
  const th = raw.thermal;
  if (!isPlainObject(op) || !isPlainObject(th)) return false;
  if (
    typeof op.rpm !== 'number' ||
    !Number.isFinite(op.rpm) ||
    typeof op.torqueNm !== 'number' ||
    !Number.isFinite(op.torqueNm) ||
    typeof op.brakePowerW !== 'number' ||
    !Number.isFinite(op.brakePowerW) ||
    typeof op.boostGaugePa !== 'number' ||
    !Number.isFinite(op.boostGaugePa) ||
    typeof op.peakCylinderPressurePa !== 'number' ||
    !Number.isFinite(op.peakCylinderPressurePa) ||
    !isPlainObject(op.compressor) ||
    !isPlainObject(op.energyBalance)
  ) {
    return false;
  }
  if (
    typeof th.coolantTempK !== 'number' ||
    !Number.isFinite(th.coolantTempK) ||
    typeof th.oilTempK !== 'number' ||
    !Number.isFinite(th.oilTempK) ||
    typeof th.pistonTempK !== 'number' ||
    !Number.isFinite(th.pistonTempK) ||
    typeof th.headTempK !== 'number' ||
    !Number.isFinite(th.headTempK) ||
    typeof th.blockTempK !== 'number' ||
    !Number.isFinite(th.blockTempK) ||
    typeof th.turboHousingTempK !== 'number' ||
    !Number.isFinite(th.turboHousingTempK) ||
    typeof th.exhaustSystemTempK !== 'number' ||
    !Number.isFinite(th.exhaustSystemTempK) ||
    typeof th.chargeAirTempK !== 'number' ||
    !Number.isFinite(th.chargeAirTempK) ||
    typeof th.oilPressurePa !== 'number' ||
    !Number.isFinite(th.oilPressurePa) ||
    typeof th.oilViscosityFmepFactor !== 'number' ||
    !Number.isFinite(th.oilViscosityFmepFactor)
  ) {
    return false;
  }
  return true;
}

function sanitizeImportedDynoRun(raw: unknown): DynoTestRun | null {
  if (!isPlainObject(raw)) return null;
  if (typeof raw.id !== 'string' || raw.id.trim().length === 0) return null;
  if (typeof raw.engineId !== 'string' || raw.engineId.trim().length === 0) return null;
  if (typeof raw.engineName !== 'string') return null;
  if (typeof raw.mode !== 'string' || !VALID_DYNO_MODES.has(raw.mode as DynoTestMode)) {
    return null;
  }
  if (!Array.isArray(raw.samples)) return null;
  if (!isPlainObject(raw.ambient) || !isPlainObject(raw.summary)) return null;

  const pressurePa = raw.ambient.pressurePa;
  const temperatureK = raw.ambient.temperatureK;
  if (
    typeof pressurePa !== 'number' ||
    !Number.isFinite(pressurePa) ||
    pressurePa <= 0 ||
    typeof temperatureK !== 'number' ||
    !Number.isFinite(temperatureK) ||
    temperatureK <= 0
  ) {
    return null;
  }

  const createdAt = finiteOr(raw.createdAt, 0);
  const dtS = finiteOr(raw.dtS, 0.05);
  const durationS = finiteOr(raw.durationS, 0);
  if (dtS <= 0 || durationS < 0) return null;

  const summary = raw.summary;
  const overallStatus: LimitSeverity =
    typeof summary.overallStatus === 'string' &&
    VALID_SEVERITIES.has(summary.overallStatus as LimitSeverity)
      ? (summary.overallStatus as LimitSeverity)
      : 'ok';

  if (raw.mode === 'durability_test') {
    if (!isPlainObject(raw.durabilityResult)) return null;
    if (
      typeof raw.durabilityResult.targetHours !== 'number' ||
      !Number.isFinite(raw.durabilityResult.targetHours) ||
      typeof raw.durabilityResult.projectedB10LifeHours !== 'number' ||
      !Number.isFinite(raw.durabilityResult.projectedB10LifeHours)
    ) {
      return null;
    }
    return {
      ...(raw as unknown as DynoTestRun),
      createdAt,
      dtS,
      durationS,
      samples: [],
      summary: {
        ...(summary as unknown as DynoTestRun['summary']),
        overallStatus,
      },
    };
  }

  const validSamples = raw.samples.filter(isValidDynoSample);
  if (raw.samples.length > 0 && validSamples.length === 0) {
    return null;
  }

  const sanitized: DynoTestRun = {
    ...(raw as unknown as DynoTestRun),
    createdAt,
    dtS,
    durationS,
    samples: validSamples,
    summary: {
      ...(summary as unknown as DynoTestRun['summary']),
      peakPowerW: finiteOr(summary.peakPowerW, 0),
      peakPowerRpm: finiteOr(summary.peakPowerRpm, 0),
      peakTorqueNm: finiteOr(summary.peakTorqueNm, 0),
      peakTorqueRpm: finiteOr(summary.peakTorqueRpm, 0),
      minBsfcKgPerJ:
        summary.minBsfcKgPerJ === null
          ? null
          : typeof summary.minBsfcKgPerJ === 'number' && Number.isFinite(summary.minBsfcKgPerJ)
            ? summary.minBsfcKgPerJ
            : null,
      maxCoolantTempK: finiteOr(summary.maxCoolantTempK, 298.15),
      maxOilTempK: finiteOr(summary.maxOilTempK, 298.15),
      maxExhaustTempK: finiteOr(summary.maxExhaustTempK, 298.15),
      maxPistonTempK: finiteOr(summary.maxPistonTempK, 298.15),
      maxTurboHousingTempK: finiteOr(summary.maxTurboHousingTempK, 298.15),
      maxCylinderPressurePa: finiteOr(summary.maxCylinderPressurePa, 0),
      maxTurboSpeedRpm: finiteOr(summary.maxTurboSpeedRpm, 0),
      boostRiseTime10To90S:
        summary.boostRiseTime10To90S === null
          ? null
          : typeof summary.boostRiseTime10To90S === 'number' &&
              Number.isFinite(summary.boostRiseTime10To90S)
            ? summary.boostRiseTime10To90S
            : null,
      peakBrakingPowerW:
        summary.peakBrakingPowerW === null
          ? null
          : typeof summary.peakBrakingPowerW === 'number' &&
              Number.isFinite(summary.peakBrakingPowerW)
            ? summary.peakBrakingPowerW
            : null,
      surgeEvents: Math.max(0, Math.round(finiteOr(summary.surgeEvents, 0))),
      chokeEvents: Math.max(0, Math.round(finiteOr(summary.chokeEvents, 0))),
      overallStatus,
    },
  };

  return compactDynoRun(sanitized);
}

function downsampleVehicleRun(run: VehicleRunRecord): VehicleRunRecord {
  if (!Array.isArray(run.samples) || run.samples.length <= MAX_STORED_VEHICLE_SAMPLES) {
    return run;
  }
  const originalCount = run.originalSampleCount ?? run.samples.length;
  const target = MAX_STORED_VEHICLE_SAMPLES;
  const sampled = [];
  for (let i = 0; i < target; i++) {
    const idx = Math.min(
      run.samples.length - 1,
      Math.round((i / (target - 1)) * (run.samples.length - 1)),
    );
    sampled.push(run.samples[idx]!);
  }
  return {
    ...run,
    samples: sampled,
    originalSampleCount: originalCount,
  };
}

function isValidVehicleSample(raw: unknown): boolean {
  if (!isPlainObject(raw)) return false;
  return (
    typeof raw.timeS === 'number' &&
    Number.isFinite(raw.timeS) &&
    typeof raw.distanceM === 'number' &&
    Number.isFinite(raw.distanceM) &&
    typeof raw.speedMs === 'number' &&
    Number.isFinite(raw.speedMs) &&
    typeof raw.engineRpm === 'number' &&
    Number.isFinite(raw.engineRpm) &&
    typeof raw.engineTorqueNm === 'number' &&
    Number.isFinite(raw.engineTorqueNm) &&
    typeof raw.enginePowerW === 'number' &&
    Number.isFinite(raw.enginePowerW)
  );
}

function sanitizeImportedVehicleRun(raw: unknown): VehicleRunRecord | null {
  if (!isPlainObject(raw)) return null;
  if (typeof raw.id !== 'string' || raw.id.trim().length === 0) return null;
  if (typeof raw.engineId !== 'string' || raw.engineId.trim().length === 0) return null;
  if (typeof raw.engineName !== 'string') return null;
  if (typeof raw.routeId !== 'string' || raw.routeId.trim().length === 0) return null;
  if (!hasOwn(FUEL_SPECS, raw.fuelType)) return null;
  if (!isPlainObject(raw.vehicle) || !isPlainObject(raw.ambient)) return null;
  if (!isPlainObject(raw.summary) || !isPlainObject(raw.energySummary)) return null;
  if (!Array.isArray(raw.samples)) return null;

  if (
    typeof raw.vehicle.grossMassKg !== 'number' ||
    !Number.isFinite(raw.vehicle.grossMassKg) ||
    raw.vehicle.grossMassKg <= 0 ||
    typeof raw.vehicle.wheelRadiusM !== 'number' ||
    !Number.isFinite(raw.vehicle.wheelRadiusM) ||
    raw.vehicle.wheelRadiusM <= 0 ||
    typeof raw.vehicle.axleRatio !== 'number' ||
    !Number.isFinite(raw.vehicle.axleRatio) ||
    raw.vehicle.axleRatio <= 0
  ) {
    return null;
  }

  const validSamples = raw.samples.filter(isValidVehicleSample);
  if (raw.samples.length > 0 && validSamples.length === 0) {
    return null;
  }

  const candidate: VehicleRunRecord = {
    ...(raw as unknown as VehicleRunRecord),
    createdAt: finiteOr(raw.createdAt, 0),
    samples: validSamples as VehicleRunRecord['samples'],
  };
  return downsampleVehicleRun(candidate);
}

function sanitizeImportedChallenge(raw: unknown): ChallengeEvaluation | null {
  if (!isPlainObject(raw)) return null;
  if (typeof raw.challengeId !== 'string' || raw.challengeId.trim().length === 0) return null;
  if (typeof raw.engineId !== 'string' || typeof raw.engineName !== 'string') return null;
  if (!Array.isArray(raw.criteria)) return null;

  const medal: ChallengeMedal =
    typeof raw.medal === 'string' && VALID_MEDALS.has(raw.medal as ChallengeMedal)
      ? (raw.medal as ChallengeMedal)
      : 'none';

  const criteria = raw.criteria
    .filter((c): c is Record<string, unknown> => isPlainObject(c))
    .filter(
      (c) =>
        typeof c.id === 'string' &&
        typeof c.labelKey === 'string' &&
        typeof c.passed === 'boolean',
    )
    .map((c) => ({
      id: c.id as string,
      labelKey: c.labelKey as string,
      passed: c.passed as boolean,
      actualDisplay: typeof c.actualDisplay === 'string' ? c.actualDisplay : '',
      targetDisplay: typeof c.targetDisplay === 'string' ? c.targetDisplay : '',
      score: clamp(finiteOr(c.score, 0), 0, 100),
      weight: Math.max(0, finiteOr(c.weight, 1)),
    }));

  return {
    challengeId: raw.challengeId,
    engineId: raw.engineId,
    engineName: raw.engineName,
    allRequiredPassed: Boolean(raw.allRequiredPassed),
    totalScore: clamp(finiteOr(raw.totalScore, 0), 0, 100),
    medal,
    criteria,
    evaluatedAt: finiteOr(raw.evaluatedAt, Date.now()),
  };
}

function sanitizeImportedWearRecord(raw: unknown): EngineWearRecord | null {
  if (!isPlainObject(raw)) return null;
  if (typeof raw.engineId !== 'string' || raw.engineId.trim().length === 0) return null;
  if (!isPlainObject(raw.wear)) return null;

  return {
    engineId: raw.engineId,
    wear: sanitizeWearState(raw.wear as Partial<ComponentWearState>),
    updatedAt: finiteOr(raw.updatedAt, Date.now()),
  };
}

function sanitizeAppSettings(raw: unknown): AppSettings {
  if (!isPlainObject(raw)) return { ...DEFAULT_SETTINGS, units: { ...DEFAULT_UNIT_PREFERENCES } };

  const language: LanguageCode = raw.language === 'en' || raw.language === 'sv'
    ? raw.language
    : DEFAULT_SETTINGS.language;

  const rawUnits = isPlainObject(raw.units) ? raw.units : {};
  const power =
    rawUnits.power === 'kW' || rawUnits.power === 'hk'
      ? rawUnits.power
      : DEFAULT_UNIT_PREFERENCES.power;
  const pressure =
    rawUnits.pressure === 'MPa' || rawUnits.pressure === 'bar'
      ? rawUnits.pressure
      : DEFAULT_UNIT_PREFERENCES.pressure;

  const activeEngineId =
    typeof raw.activeEngineId === 'string' && raw.activeEngineId.trim().length > 0
      ? raw.activeEngineId
      : null;

  return {
    id: 'user-settings',
    language,
    units: { power, pressure },
    activeEngineId,
  };
}

function shouldReplaceChallenge(
  incoming: ChallengeEvaluation,
  existing: ChallengeEvaluation | undefined,
): boolean {
  return (
    !existing ||
    (incoming.allRequiredPassed && !existing.allRequiredPassed) ||
    (incoming.allRequiredPassed === existing.allRequiredPassed &&
      incoming.totalScore >= existing.totalScore)
  );
}

/**
 * Returns browser storage usage & quota via the StorageManager API,
 * or `null` in environments without `navigator.storage.estimate()` (e.g. Node / private mode).
 */
export async function getStorageEstimate(): Promise<StorageEstimate | null> {
  if (
    typeof navigator === 'undefined' ||
    !navigator.storage ||
    typeof navigator.storage.estimate !== 'function'
  ) {
    return null;
  }
  try {
    const estimate = await navigator.storage.estimate();
    if (
      typeof estimate.usage !== 'number' ||
      typeof estimate.quota !== 'number' ||
      !Number.isFinite(estimate.usage) ||
      !Number.isFinite(estimate.quota)
    ) {
      return null;
    }
    return {
      usageBytes: Math.max(0, estimate.usage),
      quotaBytes: Math.max(0, estimate.quota),
    };
  } catch {
    return null;
  }
}

export async function listSavedEngines(): Promise<EngineConfig[]> {
  return withDatabase(async (db) => {
    const tx = db.transaction(STORE_ENGINES, 'readonly');
    const items = (await txRequest(tx.objectStore(STORE_ENGINES).getAll())) as unknown[];
    const sanitized: EngineConfig[] = [];
    for (const item of items) {
      const clean = sanitizePersistedEngine(item);
      if (clean) sanitized.push(clean);
    }
    return sanitized.sort((a, b) => b.updatedAt - a.updatedAt);
  });
}

export async function saveEngine(engine: EngineConfig): Promise<EngineConfig> {
  const sanitized =
    sanitizePersistedEngine({
      ...engine,
      isPreset: false,
      updatedAt: Date.now(),
    }) ??
    sanitizeEngineConfig({
      ...engine,
      isPreset: false,
      updatedAt: Date.now(),
    });

  return withDatabase(async (db) => {
    const tx = db.transaction(STORE_ENGINES, 'readwrite');
    const done = txComplete(tx);
    await txRequest(tx.objectStore(STORE_ENGINES).put(sanitized));
    await done;
    return sanitized;
  });
}

export async function deleteSavedEngine(id: string): Promise<void> {
  return withDatabase(async (db) => {
    const tx = db.transaction([STORE_ENGINES, STORE_ENGINE_WEAR], 'readwrite');
    const done = txComplete(tx);
    await Promise.all([
      txRequest(tx.objectStore(STORE_ENGINES).delete(id)),
      txRequest(tx.objectStore(STORE_ENGINE_WEAR).delete(id)),
    ]);
    await done;
  });
}

export async function listDynoRuns(): Promise<DynoTestRun[]> {
  return withDatabase(async (db) => {
    const tx = db.transaction(STORE_DYNO_RUNS, 'readonly');
    const items = (await txRequest(tx.objectStore(STORE_DYNO_RUNS).getAll())) as DynoTestRun[];
    return items.sort((a, b) => b.createdAt - a.createdAt);
  });
}

export async function saveDynoRun(run: DynoTestRun): Promise<void> {
  const compacted = compactDynoRun(run);
  return withDatabase(async (db) => {
    const tx = db.transaction(STORE_DYNO_RUNS, 'readwrite');
    const done = txComplete(tx);
    await txRequest(tx.objectStore(STORE_DYNO_RUNS).put(compacted));
    await done;
  });
}

export async function deleteDynoRun(id: string): Promise<void> {
  return withDatabase(async (db) => {
    const tx = db.transaction(STORE_DYNO_RUNS, 'readwrite');
    const done = txComplete(tx);
    await txRequest(tx.objectStore(STORE_DYNO_RUNS).delete(id));
    await done;
  });
}

export async function listChallengeResults(): Promise<ChallengeEvaluation[]> {
  return withDatabase(async (db) => {
    const tx = db.transaction(STORE_CHALLENGES, 'readonly');
    return (await txRequest(
      tx.objectStore(STORE_CHALLENGES).getAll(),
    )) as ChallengeEvaluation[];
  });
}

export async function saveChallengeResult(
  evaluation: ChallengeEvaluation,
): Promise<ChallengeEvaluation> {
  return withDatabase(async (db) => {
    const tx = db.transaction(STORE_CHALLENGES, 'readwrite');
    const done = txComplete(tx);
    const store = tx.objectStore(STORE_CHALLENGES);

    const record = await new Promise<ChallengeEvaluation>((resolve, reject) => {
      const getReq = store.get(evaluation.challengeId);
      getReq.onerror = () =>
        reject(getReq.error ?? new Error('Failed to read existing challenge result.'));
      getReq.onsuccess = () => {
        const existing = getReq.result as ChallengeEvaluation | undefined;
        const winner = shouldReplaceChallenge(evaluation, existing) ? evaluation : existing!;
        const putReq = store.put(winner);
        putReq.onerror = () =>
          reject(putReq.error ?? new Error('Failed to save challenge result.'));
        putReq.onsuccess = () => resolve(winner);
      };
    });

    await done;
    return record;
  });
}

export async function listEngineWearRecords(): Promise<EngineWearRecord[]> {
  return withDatabase(async (db) => {
    const tx = db.transaction(STORE_ENGINE_WEAR, 'readonly');
    const items = (await txRequest(
      tx.objectStore(STORE_ENGINE_WEAR).getAll(),
    )) as EngineWearRecord[];
    return items
      .filter((r) => r && typeof r.engineId === 'string')
      .map((r) => ({
        engineId: r.engineId,
        wear: sanitizeWearState(r.wear),
        updatedAt: Number.isFinite(r.updatedAt) ? r.updatedAt : 0,
      }))
      .sort((a, b) => b.updatedAt - a.updatedAt);
  });
}

export async function getEngineWear(engineId: string): Promise<EngineWearRecord | null> {
  return withDatabase(async (db) => {
    const tx = db.transaction(STORE_ENGINE_WEAR, 'readonly');
    const record = (await txRequest(
      tx.objectStore(STORE_ENGINE_WEAR).get(engineId),
    )) as EngineWearRecord | undefined;
    if (!record) return null;
    return {
      engineId: record.engineId,
      wear: sanitizeWearState(record.wear),
      updatedAt: Number.isFinite(record.updatedAt) ? record.updatedAt : 0,
    };
  });
}

export async function saveEngineWear(
  engineId: string,
  wear: Partial<ComponentWearState>,
): Promise<EngineWearRecord> {
  const record: EngineWearRecord = {
    engineId,
    wear: sanitizeWearState(wear),
    updatedAt: Date.now(),
  };
  return withDatabase(async (db) => {
    const tx = db.transaction(STORE_ENGINE_WEAR, 'readwrite');
    const done = txComplete(tx);
    await txRequest(tx.objectStore(STORE_ENGINE_WEAR).put(record));
    await done;
    return record;
  });
}

export async function overhaulEngineWear(engineId: string): Promise<EngineWearRecord> {
  const existing = await getEngineWear(engineId);
  const baseWear = existing ? existing.wear : createFreshWearState();
  const overhauled = overhaulWearState(baseWear);
  return saveEngineWear(engineId, overhauled);
}

export async function listVehicleRuns(): Promise<VehicleRunRecord[]> {
  return withDatabase(async (db) => {
    const tx = db.transaction(STORE_VEHICLE_RUNS, 'readonly');
    const items = (await txRequest(
      tx.objectStore(STORE_VEHICLE_RUNS).getAll(),
    )) as VehicleRunRecord[];
    return items.sort((a, b) => b.createdAt - a.createdAt);
  });
}

export async function saveVehicleRun(run: VehicleRunRecord): Promise<void> {
  const compact = downsampleVehicleRun(run);
  return withDatabase(async (db) => {
    const tx = db.transaction(STORE_VEHICLE_RUNS, 'readwrite');
    const done = txComplete(tx);
    await txRequest(tx.objectStore(STORE_VEHICLE_RUNS).put(compact));
    await done;
  });
}

export async function deleteVehicleRun(id: string): Promise<void> {
  return withDatabase(async (db) => {
    const tx = db.transaction(STORE_VEHICLE_RUNS, 'readwrite');
    const done = txComplete(tx);
    await txRequest(tx.objectStore(STORE_VEHICLE_RUNS).delete(id));
    await done;
  });
}

export async function loadSettings(): Promise<AppSettings> {
  return withDatabase(async (db) => {
    const tx = db.transaction(STORE_SETTINGS, 'readonly');
    const record = (await txRequest(
      tx.objectStore(STORE_SETTINGS).get('user-settings'),
    )) as unknown;
    return sanitizeAppSettings(record);
  });
}

export async function saveSettings(settings: AppSettings): Promise<void> {
  const sanitized = sanitizeAppSettings(settings);
  return withDatabase(async (db) => {
    const tx = db.transaction(STORE_SETTINGS, 'readwrite');
    const done = txComplete(tx);
    await txRequest(tx.objectStore(STORE_SETTINGS).put(sanitized));
    await done;
  });
}

export async function exportFullBackup(): Promise<string> {
  const [engines, dynoRuns, challengeResults, settings, engineWear, vehicleRuns] =
    await Promise.all([
      listSavedEngines(),
      listDynoRuns(),
      listChallengeResults(),
      loadSettings(),
      listEngineWearRecords(),
      listVehicleRuns(),
    ]);

  const payload: SaveBackupPayload = {
    schemaVersion: 2,
    exportedAt: Date.now(),
    engines,
    dynoRuns,
    challengeResults,
    settings,
    engineWear,
    vehicleRuns,
  };
  return JSON.stringify(payload, null, 2);
}

export async function importFullBackup(jsonText: string): Promise<{
  enginesImported: number;
  dynoRunsImported: number;
  challengesImported: number;
  engineWearImported: number;
  vehicleRunsImported: number;
  importedEngineIds: string[];
}> {
  const parsed: unknown = JSON.parse(jsonText);
  if (
    !isPlainObject(parsed) ||
    (parsed.schemaVersion !== 1 && parsed.schemaVersion !== 2)
  ) {
    throw new Error('Unsupported or corrupted backup schemaVersion.');
  }

  // Pre-validate and pre-sanitize all records in memory BEFORE opening the write transaction
  const rawEngines = Array.isArray(parsed.engines) ? parsed.engines : [];
  const rawDynoRuns = Array.isArray(parsed.dynoRuns) ? parsed.dynoRuns : [];
  const rawChallenges = Array.isArray(parsed.challengeResults) ? parsed.challengeResults : [];
  const rawWear = Array.isArray(parsed.engineWear) ? parsed.engineWear : [];
  const rawVehicleRuns = Array.isArray(parsed.vehicleRuns) ? parsed.vehicleRuns : [];

  const sanitizedEngines: EngineConfig[] = [];
  for (const item of rawEngines) {
    const clean = sanitizePersistedEngine(item);
    if (clean) {
      sanitizedEngines.push(clean);
    }
  }

  const sanitizedDynoRuns: DynoTestRun[] = [];
  for (const item of rawDynoRuns) {
    const clean = sanitizeImportedDynoRun(item);
    if (clean) {
      sanitizedDynoRuns.push(clean);
    }
  }

  const sanitizedChallengesMap = new Map<string, ChallengeEvaluation>();
  for (const item of rawChallenges) {
    const clean = sanitizeImportedChallenge(item);
    if (clean) {
      const prev = sanitizedChallengesMap.get(clean.challengeId);
      if (shouldReplaceChallenge(clean, prev)) {
        sanitizedChallengesMap.set(clean.challengeId, clean);
      }
    }
  }
  const sanitizedChallenges = Array.from(sanitizedChallengesMap.values());

  const sanitizedWear: EngineWearRecord[] = [];
  for (const item of rawWear) {
    const clean = sanitizeImportedWearRecord(item);
    if (clean) {
      sanitizedWear.push(clean);
    }
  }

  const sanitizedVehicleRuns: VehicleRunRecord[] = [];
  for (const item of rawVehicleRuns) {
    const clean = sanitizeImportedVehicleRun(item);
    if (clean) {
      sanitizedVehicleRuns.push(clean);
    }
  }

  const sanitizedSettings =
    isPlainObject(parsed.settings) && parsed.settings.id === 'user-settings'
      ? sanitizeAppSettings(parsed.settings)
      : null;

  // Commit EVERY store inside ONE atomic multi-store readwrite transaction
  await withDatabase(async (db) => {
    const tx = db.transaction([...ALL_STORES], 'readwrite');
    const done = txComplete(tx);

    const engineStore = tx.objectStore(STORE_ENGINES);
    for (const engine of sanitizedEngines) {
      engineStore.put(engine);
    }

    const dynoStore = tx.objectStore(STORE_DYNO_RUNS);
    for (const run of sanitizedDynoRuns) {
      dynoStore.put(run);
    }

    const challengeStore = tx.objectStore(STORE_CHALLENGES);
    for (const evalItem of sanitizedChallenges) {
      const getReq = challengeStore.get(evalItem.challengeId);
      getReq.onsuccess = () => {
        const existing = getReq.result as ChallengeEvaluation | undefined;
        const winner = shouldReplaceChallenge(evalItem, existing) ? evalItem : existing!;
        challengeStore.put(winner);
      };
    }

    const wearStore = tx.objectStore(STORE_ENGINE_WEAR);
    for (const wearRec of sanitizedWear) {
      wearStore.put(wearRec);
    }

    const vehicleStore = tx.objectStore(STORE_VEHICLE_RUNS);
    for (const vRun of sanitizedVehicleRuns) {
      vehicleStore.put(vRun);
    }

    if (sanitizedSettings) {
      tx.objectStore(STORE_SETTINGS).put(sanitizedSettings);
    }

    await done;
  });

  return {
    enginesImported: sanitizedEngines.length,
    dynoRunsImported: sanitizedDynoRuns.length,
    challengesImported: sanitizedChallenges.length,
    engineWearImported: sanitizedWear.length,
    vehicleRunsImported: sanitizedVehicleRuns.length,
    importedEngineIds: sanitizedEngines.map((e) => e.id),
  };
}

export async function clearAllSavedData(): Promise<void> {
  return withDatabase(async (db) => {
    const tx = db.transaction([...ALL_STORES], 'readwrite');
    const done = txComplete(tx);
    await Promise.all(
      ALL_STORES.map((storeName) => txRequest(tx.objectStore(storeName).clear())),
    );
    await done;
  });
}
