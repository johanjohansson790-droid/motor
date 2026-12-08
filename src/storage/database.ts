import { sanitizeEngineConfig } from '../sim/design/geometry';
import {
  createFreshWearState,
  overhaulWearState,
  sanitizeWearState,
} from '../sim/durability/wearModel';
import type {
  ChallengeEvaluation,
  ComponentWearState,
  DynoTestRun,
  EngineConfig,
  EngineWearRecord,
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

const DB_NAME = 'engine-works-db';
const DB_VERSION = 2;
const STORE_ENGINES = 'engines';
const STORE_DYNO_RUNS = 'dynoRuns';
const STORE_CHALLENGES = 'challengeResults';
const STORE_SETTINGS = 'settings';
const STORE_ENGINE_WEAR = 'engineWear';
const STORE_VEHICLE_RUNS = 'vehicleRuns';

const MAX_STORED_VEHICLE_SAMPLES = 400;

export const DEFAULT_SETTINGS: AppSettings = {
  id: 'user-settings',
  language: 'sv',
  units: DEFAULT_UNIT_PREFERENCES,
  activeEngineId: null,
};

function openDatabase(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    if (typeof indexedDB === 'undefined') {
      reject(new Error('IndexedDB is unavailable in this environment.'));
      return;
    }
    const request = indexedDB.open(DB_NAME, DB_VERSION);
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
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error ?? new Error('Failed to open IndexedDB.'));
  });
}

function txRequest<T>(request: IDBRequest<T>): Promise<T> {
  return new Promise((resolve, reject) => {
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error ?? new Error('IndexedDB transaction failed.'));
  });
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

export async function listSavedEngines(): Promise<EngineConfig[]> {
  const db = await openDatabase();
  try {
    const tx = db.transaction(STORE_ENGINES, 'readonly');
    const items = (await txRequest(tx.objectStore(STORE_ENGINES).getAll())) as EngineConfig[];
    return items
      .map((e) => sanitizeEngineConfig(e))
      .sort((a, b) => b.updatedAt - a.updatedAt);
  } finally {
    db.close();
  }
}

export async function saveEngine(engine: EngineConfig): Promise<EngineConfig> {
  const sanitized = sanitizeEngineConfig({
    ...engine,
    isPreset: false,
    updatedAt: Date.now(),
  });
  const db = await openDatabase();
  try {
    const tx = db.transaction(STORE_ENGINES, 'readwrite');
    await txRequest(tx.objectStore(STORE_ENGINES).put(sanitized));
    return sanitized;
  } finally {
    db.close();
  }
}

export async function deleteSavedEngine(id: string): Promise<void> {
  const db = await openDatabase();
  try {
    const tx = db.transaction([STORE_ENGINES, STORE_ENGINE_WEAR], 'readwrite');
    await Promise.all([
      txRequest(tx.objectStore(STORE_ENGINES).delete(id)),
      txRequest(tx.objectStore(STORE_ENGINE_WEAR).delete(id)),
    ]);
  } finally {
    db.close();
  }
}

export async function listDynoRuns(): Promise<DynoTestRun[]> {
  const db = await openDatabase();
  try {
    const tx = db.transaction(STORE_DYNO_RUNS, 'readonly');
    const items = (await txRequest(tx.objectStore(STORE_DYNO_RUNS).getAll())) as DynoTestRun[];
    return items.sort((a, b) => b.createdAt - a.createdAt);
  } finally {
    db.close();
  }
}

export async function saveDynoRun(run: DynoTestRun): Promise<void> {
  const db = await openDatabase();
  try {
    const tx = db.transaction(STORE_DYNO_RUNS, 'readwrite');
    await txRequest(tx.objectStore(STORE_DYNO_RUNS).put(run));
  } finally {
    db.close();
  }
}

export async function deleteDynoRun(id: string): Promise<void> {
  const db = await openDatabase();
  try {
    const tx = db.transaction(STORE_DYNO_RUNS, 'readwrite');
    await txRequest(tx.objectStore(STORE_DYNO_RUNS).delete(id));
  } finally {
    db.close();
  }
}

export async function listChallengeResults(): Promise<ChallengeEvaluation[]> {
  const db = await openDatabase();
  try {
    const tx = db.transaction(STORE_CHALLENGES, 'readonly');
    return (await txRequest(
      tx.objectStore(STORE_CHALLENGES).getAll(),
    )) as ChallengeEvaluation[];
  } finally {
    db.close();
  }
}

export async function saveChallengeResult(
  evaluation: ChallengeEvaluation,
): Promise<ChallengeEvaluation> {
  const db = await openDatabase();
  try {
    const readTx = db.transaction(STORE_CHALLENGES, 'readonly');
    const existing = (await txRequest(
      readTx.objectStore(STORE_CHALLENGES).get(evaluation.challengeId),
    )) as ChallengeEvaluation | undefined;

    // Keep highest-scoring passing evaluation (or replace failing with higher score / passing)
    const shouldReplace =
      !existing ||
      (evaluation.allRequiredPassed && !existing.allRequiredPassed) ||
      (evaluation.allRequiredPassed === existing.allRequiredPassed &&
        evaluation.totalScore >= existing.totalScore);

    const record = shouldReplace ? evaluation : existing;
    const writeTx = db.transaction(STORE_CHALLENGES, 'readwrite');
    await txRequest(writeTx.objectStore(STORE_CHALLENGES).put(record));
    return record;
  } finally {
    db.close();
  }
}

export async function listEngineWearRecords(): Promise<EngineWearRecord[]> {
  const db = await openDatabase();
  try {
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
  } finally {
    db.close();
  }
}

export async function getEngineWear(engineId: string): Promise<EngineWearRecord | null> {
  const db = await openDatabase();
  try {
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
  } finally {
    db.close();
  }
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
  const db = await openDatabase();
  try {
    const tx = db.transaction(STORE_ENGINE_WEAR, 'readwrite');
    await txRequest(tx.objectStore(STORE_ENGINE_WEAR).put(record));
    return record;
  } finally {
    db.close();
  }
}

export async function overhaulEngineWear(engineId: string): Promise<EngineWearRecord> {
  const existing = await getEngineWear(engineId);
  const baseWear = existing ? existing.wear : createFreshWearState();
  const overhauled = overhaulWearState(baseWear);
  return saveEngineWear(engineId, overhauled);
}

export async function listVehicleRuns(): Promise<VehicleRunRecord[]> {
  const db = await openDatabase();
  try {
    const tx = db.transaction(STORE_VEHICLE_RUNS, 'readonly');
    const items = (await txRequest(
      tx.objectStore(STORE_VEHICLE_RUNS).getAll(),
    )) as VehicleRunRecord[];
    return items.sort((a, b) => b.createdAt - a.createdAt);
  } finally {
    db.close();
  }
}

export async function saveVehicleRun(run: VehicleRunRecord): Promise<void> {
  const compact = downsampleVehicleRun(run);
  const db = await openDatabase();
  try {
    const tx = db.transaction(STORE_VEHICLE_RUNS, 'readwrite');
    await txRequest(tx.objectStore(STORE_VEHICLE_RUNS).put(compact));
  } finally {
    db.close();
  }
}

export async function deleteVehicleRun(id: string): Promise<void> {
  const db = await openDatabase();
  try {
    const tx = db.transaction(STORE_VEHICLE_RUNS, 'readwrite');
    await txRequest(tx.objectStore(STORE_VEHICLE_RUNS).delete(id));
  } finally {
    db.close();
  }
}

export async function loadSettings(): Promise<AppSettings> {
  const db = await openDatabase();
  try {
    const tx = db.transaction(STORE_SETTINGS, 'readonly');
    const record = (await txRequest(
      tx.objectStore(STORE_SETTINGS).get('user-settings'),
    )) as Partial<AppSettings> | undefined;
    if (!record) return DEFAULT_SETTINGS;
    return {
      ...DEFAULT_SETTINGS,
      ...record,
      id: 'user-settings',
      units: {
        ...DEFAULT_UNIT_PREFERENCES,
        ...record.units,
      },
    };
  } finally {
    db.close();
  }
}

export async function saveSettings(settings: AppSettings): Promise<void> {
  const db = await openDatabase();
  try {
    const tx = db.transaction(STORE_SETTINGS, 'readwrite');
    await txRequest(tx.objectStore(STORE_SETTINGS).put(settings));
  } finally {
    db.close();
  }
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
  const parsed = JSON.parse(jsonText) as Partial<SaveBackupPayload>;
  if (!parsed || (parsed.schemaVersion !== 1 && parsed.schemaVersion !== 2)) {
    throw new Error('Unsupported or corrupted backup schemaVersion.');
  }

  const engines = Array.isArray(parsed.engines) ? parsed.engines : [];
  const dynoRuns = Array.isArray(parsed.dynoRuns) ? parsed.dynoRuns : [];
  const challengeResults = Array.isArray(parsed.challengeResults)
    ? parsed.challengeResults
    : [];
  const engineWear = Array.isArray(parsed.engineWear) ? parsed.engineWear : [];
  const vehicleRuns = Array.isArray(parsed.vehicleRuns) ? parsed.vehicleRuns : [];

  let enginesImported = 0;
  const importedEngineIds: string[] = [];
  for (const engine of engines) {
    if (engine && typeof engine.id === 'string' && typeof engine.name === 'string') {
      await saveEngine(engine);
      enginesImported++;
      importedEngineIds.push(engine.id);
    }
  }

  let dynoRunsImported = 0;
  for (const run of dynoRuns) {
    if (run && typeof run.id === 'string' && Array.isArray(run.samples)) {
      await saveDynoRun(run);
      dynoRunsImported++;
    }
  }

  let challengesImported = 0;
  for (const evalItem of challengeResults) {
    if (evalItem && typeof evalItem.challengeId === 'string') {
      await saveChallengeResult(evalItem);
      challengesImported++;
    }
  }

  let engineWearImported = 0;
  for (const wearRec of engineWear) {
    if (wearRec && typeof wearRec.engineId === 'string' && wearRec.wear) {
      await saveEngineWear(wearRec.engineId, sanitizeWearState(wearRec.wear));
      engineWearImported++;
    }
  }

  let vehicleRunsImported = 0;
  for (const vRun of vehicleRuns) {
    if (vRun && typeof vRun.id === 'string' && Array.isArray(vRun.samples)) {
      await saveVehicleRun(vRun);
      vehicleRunsImported++;
    }
  }

  if (parsed.settings && parsed.settings.id === 'user-settings') {
    await saveSettings({
      ...DEFAULT_SETTINGS,
      ...parsed.settings,
      id: 'user-settings',
      units: {
        ...DEFAULT_UNIT_PREFERENCES,
        ...parsed.settings.units,
      },
    });
  }

  return {
    enginesImported,
    dynoRunsImported,
    challengesImported,
    engineWearImported,
    vehicleRunsImported,
    importedEngineIds,
  };
}

export async function clearAllSavedData(): Promise<void> {
  const db = await openDatabase();
  try {
    const tx = db.transaction(
      [
        STORE_ENGINES,
        STORE_DYNO_RUNS,
        STORE_CHALLENGES,
        STORE_SETTINGS,
        STORE_ENGINE_WEAR,
        STORE_VEHICLE_RUNS,
      ],
      'readwrite',
    );
    await Promise.all([
      txRequest(tx.objectStore(STORE_ENGINES).clear()),
      txRequest(tx.objectStore(STORE_DYNO_RUNS).clear()),
      txRequest(tx.objectStore(STORE_CHALLENGES).clear()),
      txRequest(tx.objectStore(STORE_SETTINGS).clear()),
      txRequest(tx.objectStore(STORE_ENGINE_WEAR).clear()),
      txRequest(tx.objectStore(STORE_VEHICLE_RUNS).clear()),
    ]);
  } finally {
    db.close();
  }
}
