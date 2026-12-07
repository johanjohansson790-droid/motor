import 'fake-indexeddb/auto';
import { beforeEach, describe, expect, it } from 'vitest';
import {
  createCustomEngineFromPreset,
  ENGINEERING_CHALLENGES,
  REFERENCE_ENGINES,
  runDynamometerTest,
  runWotSweep,
} from '../../src/sim';
import {
  clearAllSavedData,
  deleteSavedEngine,
  exportFullBackup,
  importFullBackup,
  listChallengeResults,
  listDynoRuns,
  listSavedEngines,
  loadSettings,
  saveChallengeResult,
  saveDynoRun,
  saveEngine,
  saveSettings,
} from '../../src/storage/database';

describe('IndexedDB Persistence & Backup Serialization', () => {
  beforeEach(async () => {
    await clearAllSavedData();
  });

  it('saves, reads, updates, and deletes custom engines cleanly', async () => {
    const custom = createCustomEngineFromPreset(REFERENCE_ENGINES[2]!, 'Test 13L Build');
    await saveEngine(custom);

    const list1 = await listSavedEngines();
    expect(list1).toHaveLength(1);
    expect(list1[0]!.name).toBe('Test 13L Build');
    expect(list1[0]!.boreM).toBeCloseTo(0.131, 6);

    await deleteSavedEngine(custom.id);
    const list2 = await listSavedEngines();
    expect(list2).toHaveLength(0);
  });

  it('round-trips full JSON backup including engines, dyno runs, challenge medals, and settings', async () => {
    const custom = createCustomEngineFromPreset(REFERENCE_ENGINES[4]!, 'Export V8');
    await saveEngine(custom);

    const dyno = runDynamometerTest(custom, { mode: 'wot_sweep', durationS: 4 });
    await saveDynoRun(dyno);

    const evaluation = ENGINEERING_CHALLENGES[0]!.evaluate(
      REFERENCE_ENGINES[2]!,
      runWotSweep(REFERENCE_ENGINES[2]!),
    );
    await saveChallengeResult(evaluation);

    await saveSettings({
      id: 'user-settings',
      language: 'en',
      units: { power: 'kW', pressure: 'MPa' },
      activeEngineId: custom.id,
    });

    const json = await exportFullBackup();
    await clearAllSavedData();
    expect(await listSavedEngines()).toHaveLength(0);

    const summary = await importFullBackup(json);
    expect(summary.enginesImported).toBe(1);
    expect(summary.dynoRunsImported).toBe(1);
    expect(summary.challengesImported).toBe(1);

    const settings = await loadSettings();
    expect(settings.language).toBe('en');
    expect(settings.units.power).toBe('kW');
    expect((await listDynoRuns()).length).toBe(1);
    expect((await listChallengeResults()).length).toBe(1);
  });

  it('rejects corrupted backup payloads safely', async () => {
    await expect(importFullBackup('not valid json')).rejects.toThrow();
    await expect(importFullBackup(JSON.stringify({ schemaVersion: 999 }))).rejects.toThrow();
  });
});
