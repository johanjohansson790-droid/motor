import { sanitizeEngineConfig } from '../sim/design/geometry';
import type {
  ChallengeEvaluation,
  DynoTestRun,
  EngineConfig,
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
  schemaVersion: 1;
  exportedAt: number;
  engines: EngineConfig[];
  dynoRuns: DynoTestRun[];
  challengeResults: ChallengeEvaluation[];
  settings: AppSettings;
}

const DB_NAME = 'engine-works-db';
const DB_VERSION = 1;
const STORE_ENGINES = 'engines';
const STORE_DYNO_RUNS = 'dynoRuns';
const STORE_CHALLENGES = 'challengeResults';
const STORE_SETTINGS = 'settings';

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
    const tx = db.transaction(STORE_ENGINES, 'readwrite');
    await txRequest(tx.objectStore(STORE_ENGINES).delete(id));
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

export async function loadSettings(): Promise<AppSettings> {
  const db = await openDatabase();
  try {
    const tx = db.transaction(STORE_SETTINGS, 'readonly');
    const record = (await txRequest(
      tx.objectStore(STORE_SETTINGS).get('user-settings'),
    )) as AppSettings | undefined;
    return record ?? DEFAULT_SETTINGS;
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
  const [engines, dynoRuns, challengeResults, settings] = await Promise.all([
    listSavedEngines(),
    listDynoRuns(),
    listChallengeResults(),
    loadSettings(),
  ]);

  const payload: SaveBackupPayload = {
    schemaVersion: 1,
    exportedAt: Date.now(),
    engines,
    dynoRuns,
    challengeResults,
    settings,
  };
  return JSON.stringify(payload, null, 2);
}

export async function importFullBackup(jsonText: string): Promise<{
  enginesImported: number;
  dynoRunsImported: number;
  challengesImported: number;
}> {
  const parsed = JSON.parse(jsonText) as Partial<SaveBackupPayload>;
  if (!parsed || parsed.schemaVersion !== 1) {
    throw new Error('Unsupported or corrupted backup schemaVersion.');
  }

  const engines = Array.isArray(parsed.engines) ? parsed.engines : [];
  const dynoRuns = Array.isArray(parsed.dynoRuns) ? parsed.dynoRuns : [];
  const challengeResults = Array.isArray(parsed.challengeResults)
    ? parsed.challengeResults
    : [];

  let enginesImported = 0;
  for (const engine of engines) {
    if (engine && typeof engine.id === 'string' && typeof engine.name === 'string') {
      await saveEngine(engine);
      enginesImported++;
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

  if (parsed.settings && parsed.settings.id === 'user-settings') {
    await saveSettings(parsed.settings);
  }

  return { enginesImported, dynoRunsImported, challengesImported };
}

export async function clearAllSavedData(): Promise<void> {
  const db = await openDatabase();
  try {
    const tx = db.transaction(
      [STORE_ENGINES, STORE_DYNO_RUNS, STORE_CHALLENGES, STORE_SETTINGS],
      'readwrite',
    );
    await Promise.all([
      txRequest(tx.objectStore(STORE_ENGINES).clear()),
      txRequest(tx.objectStore(STORE_DYNO_RUNS).clear()),
      txRequest(tx.objectStore(STORE_CHALLENGES).clear()),
      txRequest(tx.objectStore(STORE_SETTINGS).clear()),
    ]);
  } finally {
    db.close();
  }
}
