import 'fake-indexeddb/auto';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import {
  computeGeometry,
  createCustomEngineFromPreset,
  ENGINEERING_CHALLENGES,
  REFERENCE_ENGINES,
  runDurabilityTest,
  runDynamometerTest,
  runWotSweep,
} from '../../src/sim';
import { createFreshWearState } from '../../src/sim/durability/wearModel';
import type { DynoTestRun, VehicleRunRecord } from '../../src/sim/types';
import {
  clearAllSavedData,
  deleteSavedEngine,
  deleteVehicleRun,
  exportFullBackup,
  getEngineWear,
  getStorageEstimate,
  importFullBackup,
  listChallengeResults,
  listDynoRuns,
  listEngineWearRecords,
  listSavedEngines,
  listVehicleRuns,
  loadSettings,
  overhaulEngineWear,
  saveChallengeResult,
  saveDynoRun,
  saveEngine,
  saveEngineWear,
  saveSettings,
  saveVehicleRun,
} from '../../src/storage/database';

function createSampleVehicleRun(
  id: string,
  engineId: string,
  sampleCount = 12,
  overrides?: Partial<Pick<VehicleRunRecord, 'routeId' | 'createdAt' | 'engineName'>> & {
    vehicle?: Partial<VehicleRunRecord['vehicle']>;
  },
): VehicleRunRecord {
  const samples = Array.from({ length: sampleCount }, (_, i) => ({
    timeS: i * 1.0,
    distanceM: i * 20,
    elevationM: 100,
    gradePercent: 0,
    speedMs: 20,
    targetSpeedMs: 22.2,
    accelerationMs2: 0,
    gear: 12,
    isShifting: false,
    clutchState: 'locked' as const,
    clutchSlipRatio: 0,
    engineRpm: 1220,
    throttle: 0.65,
    engineBrakeCommand: 0,
    engineTorqueNm: 1650,
    enginePowerW: 210_000,
    wheelTractiveForceN: 9500,
    activeVebPowerW: 0,
    serviceBrakePowerW: 0,
    serviceBrakeTempK: 310,
    serviceBrakeFadeFactor: 1.0,
    boostGaugePa: 1.3e5,
    exhaustPressurePa: 2.1e5,
    turboSpeedRpm: 72_000,
    isSurge: false,
    knockIndex: 0,
    peakCylinderPressurePa: 145e5,
    meanPistonSpeedMs: 6.4,
    fuelMassFlowKgS: 0.011,
    fuelVolumeFlowM3S: 1.31e-5,
    co2MassFlowKgS: 0.0348,
    bsfcKgPerJ: 5.2e-8,
    cumulativeFuelKg: i * 0.011,
    cumulativeFuelM3: i * 1.31e-5,
    cumulativeCo2Kg: i * 0.0348,
    coolantTempK: 358,
    oilTempK: 365,
    exhaustTempK: 680,
    pistonTempK: 420,
    turboHousingTempK: 610,
    overallStatus: 'ok' as const,
  }));

  return {
    id,
    engineId,
    engineName: overrides?.engineName ?? 'NordicPower HD-13 I6',
    fuelType: 'diesel',
    vehicle: {
      presetId: 'eu_40t_semi',
      grossMassKg: 40_000,
      axleCount: 5,
      dragCoefficient: 0.58,
      frontalAreaM2: 10.0,
      rollingResistanceCoeff: 0.006,
      wheelRadiusM: 0.505,
      transmissionId: 'amt12_direct',
      axleRatio: 2.64,
      shiftStrategy: 'eco',
      engineBrakeMode: 'veb_plus',
      auxiliaryPowerW: 3_500,
      ...overrides?.vehicle,
    },
    routeId: overrides?.routeId ?? 'eu_highway_ecoloop',
    ambient: { pressurePa: 101_325, temperatureK: 298.15 },
    createdAt: overrides?.createdAt ?? 1_765_200_000_000,
    dtS: 0.05,
    completed: true,
    stalledOnGrade: false,
    brakeFadeOccurred: false,
    brakeRunawayOccurred: false,
    samples,
    energySummary: {
      totalFuelEnergyJ: 5e7,
      engineBrakeWorkJ: 2.2e7,
      engineFrictionWorkJ: 2e6,
      enginePumpingWorkJ: 1e6,
      engineCoolantHeatJ: 1.1e7,
      engineExhaustHeatJ: 1.38e7,
      engineUnburnedJ: 2e5,
      maxFirstLawRelativeError: 1e-12,
      auxiliaryWorkJ: 3.5e5,
      drivelineLossJ: 1.2e6,
      clutchSlipLossJ: 5e4,
      wheelTractionWorkJ: 2.04e7,
      rollingLossJ: 9e6,
      aeroLossJ: 1.14e7,
      vebRetardingWorkJ: 0,
      passiveEngineRetardingWorkJ: 0,
      serviceBrakeHeatJ: 0,
      deltaPotentialEnergyJ: 0,
      deltaKineticEnergyJ: 0,
    },
    summary: {
      distanceM: 50_000,
      elapsedTimeS: 2300,
      avgSpeedMs: 21.7,
      maxSpeedMs: 22.2,
      minClimbSpeedMs: 18.5,
      totalFuelMassKg: 12.1,
      totalFuelVolumeM3: 0.0144,
      totalCo2MassKg: 38.2,
      fuelMassPerM: 0.000242,
      fuelVolumePerM: 2.88e-7,
      co2MassPerM: 0.000764,
      fuelEnergyPerM: 10_330,
      tripAvgBsfcKgPerJ: 5.35e-8,
      tripAvgBte: 0.438,
      shiftCount: 18,
      vebBrakingShare: 0.92,
      peakServiceBrakeTempK: 340,
      peakServiceBrakePowerW: 40_000,
      peakVebPowerW: 320_000,
      maxCoolantTempK: 361,
      maxOilTempK: 371,
      maxPistonTempK: 452,
      maxExhaustTempK: 760,
      maxCylinderPressurePa: 198e5,
      surgeEvents: 0,
      brakeStatus: 'ok',
      engineStatus: 'ok',
      overallStatus: 'ok',
    },
  };
}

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
    const parsedBackup = JSON.parse(json) as { schemaVersion: number };
    expect(parsedBackup.schemaVersion).toBe(2);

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

  it('supports engineWear CRUD, overhaul preserving lifetime totals, and cascade delete on engine deletion', async () => {
    const custom = createCustomEngineFromPreset(REFERENCE_ENGINES[2]!, 'Wear Tracked HD-13');
    await saveEngine(custom);

    expect(await getEngineWear(custom.id)).toBeNull();

    const savedWear = await saveEngineWear(custom.id, {
      ...createFreshWearState(),
      bearingFatigueRatio: 0.42,
      headGasketStressRatio: 1.0,
      operatingTimeS: 36_000,
      accumulatedDistanceM: 750_000,
      lifetimeOperatingTimeS: 72_000,
      lifetimeDistanceM: 1_500_000,
      overhaulCount: 1,
    });
    expect(savedWear.wear.hasFailed).toBe(true);
    expect(savedWear.wear.operatingHours).toBeCloseTo(10, 6);
    expect(savedWear.wear.accumulatedDistanceKm).toBeCloseTo(750, 6);

    const allWear = await listEngineWearRecords();
    expect(allWear).toHaveLength(1);

    const overhauled = await overhaulEngineWear(custom.id);
    expect(overhauled.wear.bearingFatigueRatio).toBe(0);
    expect(overhauled.wear.headGasketStressRatio).toBe(0);
    expect(overhauled.wear.hasFailed).toBe(false);
    expect(overhauled.wear.operatingTimeS).toBe(0);
    expect(overhauled.wear.accumulatedDistanceM).toBe(0);
    expect(overhauled.wear.overhaulCount).toBe(2);
    expect(overhauled.wear.lifetimeOperatingTimeS).toBeCloseTo(72_000, 6);
    expect(overhauled.wear.lifetimeDistanceM).toBeCloseTo(1_500_000, 6);

    // Cascade delete when engine is deleted
    await deleteSavedEngine(custom.id);
    expect(await getEngineWear(custom.id)).toBeNull();
    expect(await listEngineWearRecords()).toHaveLength(0);
  });

  it('supports vehicleRuns CRUD and compacts oversized telemetry arrays cleanly', async () => {
    const run = createSampleVehicleRun('veh-run-1', 'ref-hd13-i6', 650);
    await saveVehicleRun(run);

    const runs = await listVehicleRuns();
    expect(runs).toHaveLength(1);
    expect(runs[0]!.id).toBe('veh-run-1');
    expect(runs[0]!.samples.length).toBeLessThanOrEqual(400);
    expect(runs[0]!.originalSampleCount).toBe(650);

    await deleteVehicleRun('veh-run-1');
    expect(await listVehicleRuns()).toHaveLength(0);
  });

  it('imports frozen Phase 3 schemaVersion 1 backups into DB v2 and round-trips schemaVersion 2 backups', async () => {
    const custom = createCustomEngineFromPreset(REFERENCE_ENGINES[2]!, 'Legacy Phase 3 Build');
    const dyno = runDynamometerTest(custom, { mode: 'wot_sweep', durationS: 3 });
    const evaluation = ENGINEERING_CHALLENGES[0]!.evaluate(
      REFERENCE_ENGINES[2]!,
      runWotSweep(REFERENCE_ENGINES[2]!),
    );

    // Frozen Phase 3 schemaVersion: 1 JSON payload (no engineWear or vehicleRuns keys)
    const phase3Json = JSON.stringify({
      schemaVersion: 1,
      exportedAt: 1_765_000_000_000,
      engines: [custom],
      dynoRuns: [dyno],
      challengeResults: [evaluation],
      settings: {
        id: 'user-settings',
        language: 'sv',
        units: { power: 'hk', pressure: 'bar' },
        activeEngineId: custom.id,
      },
    });

    const v1Summary = await importFullBackup(phase3Json);
    expect(v1Summary.enginesImported).toBe(1);
    expect(v1Summary.dynoRunsImported).toBe(1);
    expect(v1Summary.challengesImported).toBe(1);
    expect(v1Summary.engineWearImported).toBe(0);
    expect(v1Summary.vehicleRunsImported).toBe(0);

    // Now add Phase 4 wear & vehicle run and round-trip schemaVersion: 2
    await saveEngineWear(custom.id, {
      ...createFreshWearState(),
      bearingFatigueRatio: 0.28,
      operatingTimeS: 18_000,
      lifetimeOperatingTimeS: 18_000,
    });
    await saveVehicleRun(createSampleVehicleRun('veh-v2-1', custom.id, 15));

    const v2Json = await exportFullBackup();
    await clearAllSavedData();
    expect(await listEngineWearRecords()).toHaveLength(0);
    expect(await listVehicleRuns()).toHaveLength(0);

    const v2Summary = await importFullBackup(v2Json);
    expect(v2Summary.enginesImported).toBe(1);
    expect(v2Summary.engineWearImported).toBe(1);
    expect(v2Summary.vehicleRunsImported).toBe(1);

    const restoredWear = await getEngineWear(custom.id);
    expect(restoredWear).not.toBeNull();
    expect(restoredWear!.wear.bearingFatigueRatio).toBeCloseTo(0.28, 6);
    expect((await listVehicleRuns())[0]!.id).toBe('veh-v2-1');
  });

  it('Finding #1: keeps both Alpine Pass 64t vehicle runs for two identically-configured engines with different engineIds', async () => {
    const engineA = createCustomEngineFromPreset(REFERENCE_ENGINES[2]!, 'Alpine HD-13 A');
    const engineB = createCustomEngineFromPreset(REFERENCE_ENGINES[2]!, 'Alpine HD-13 B');
    expect(engineA.id).not.toBe(engineB.id);

    const alpine64tOverrides = {
      routeId: 'alpine_pass_veb' as const,
      vehicle: {
        presetId: 'nordic_64t_modular' as const,
        grossMassKg: 64_000,
        axleCount: 7,
      },
    };

    const runA = createSampleVehicleRun(
      `veh-${engineA.id}-alpine_pass_veb-nordic_64t_modular-64t-1765200001000-1`,
      engineA.id,
      20,
      { ...alpine64tOverrides, engineName: engineA.name, createdAt: 1_765_200_001_000 },
    );
    const runB = createSampleVehicleRun(
      `veh-${engineB.id}-alpine_pass_veb-nordic_64t_modular-64t-1765200002000-2`,
      engineB.id,
      20,
      { ...alpine64tOverrides, engineName: engineB.name, createdAt: 1_765_200_002_000 },
    );

    await saveVehicleRun(runA);
    await saveVehicleRun(runB);

    const runs = await listVehicleRuns();
    expect(runs).toHaveLength(2);
    expect(runs.map((r) => r.engineId).sort()).toEqual([engineA.id, engineB.id].sort());
    expect(runs.every((r) => r.routeId === 'alpine_pass_veb' && r.vehicle.grossMassKg === 64_000)).toBe(true);
  });

  it('Finding #2: importFullBackup restores version A over modified version B and returns importedEngineIds', async () => {
    const engineVersionA = createCustomEngineFromPreset(REFERENCE_ENGINES[2]!, 'HD-13 Backup Version A');
    const savedA = await saveEngine(engineVersionA);
    const backupA = await exportFullBackup();

    // Modify and save the same engine ID as version B
    await saveEngine({
      ...savedA,
      name: 'HD-13 Modified Version B',
      boreM: 0.135,
    });
    const beforeRestore = await listSavedEngines();
    expect(beforeRestore).toHaveLength(1);
    expect(beforeRestore[0]!.name).toBe('HD-13 Modified Version B');
    expect(beforeRestore[0]!.boreM).toBeCloseTo(0.135, 6);

    // Import backup A and verify version A is restored and tracked in importedEngineIds
    const importSummary = await importFullBackup(backupA);
    expect(importSummary.enginesImported).toBe(1);
    expect(importSummary.importedEngineIds).toEqual([savedA.id]);

    const afterRestore = await listSavedEngines();
    expect(afterRestore).toHaveLength(1);
    expect(afterRestore[0]!.id).toBe(savedA.id);
    expect(afterRestore[0]!.name).toBe('HD-13 Backup Version A');
    expect(afterRestore[0]!.boreM).toBeCloseTo(savedA.boreM, 6);
  });

  it('Finding #3: preserves durability_test DynoTestRun with empty samples and durabilityResult across backup round-trip', async () => {
    const custom = createCustomEngineFromPreset(REFERENCE_ENGINES[2]!, 'Durability Backup HD-13');
    await saveEngine(custom);

    const durabilityResult = runDurabilityTest(custom, {
      dutyProfile: 'hd_long_haul',
      targetHours: 10000,
    });

    const durabilityRun: DynoTestRun = {
      id: durabilityResult.id,
      engineId: custom.id,
      engineName: custom.name,
      mode: 'durability_test',
      createdAt: durabilityResult.createdAt,
      dtS: 0.05,
      durationS: durabilityResult.targetHours * 3600,
      ambient: durabilityResult.ambient,
      samples: [],
      durabilityResult,
      summary: {
        peakPowerW: 0,
        peakPowerRpm: 0,
        peakTorqueNm: 0,
        peakTorqueRpm: 0,
        minBsfcKgPerJ: null,
        maxCoolantTempK: durabilityResult.convergedPeakStress.maxCoolantTempK,
        maxOilTempK: durabilityResult.convergedPeakStress.maxOilTempK,
        maxExhaustTempK: durabilityResult.convergedPeakStress.maxExhaustTempK,
        maxPistonTempK: durabilityResult.convergedPeakStress.maxPistonTempK,
        maxTurboHousingTempK: 0,
        maxCylinderPressurePa: durabilityResult.convergedPeakStress.peakCylinderPressurePa,
        maxTurboSpeedRpm: 0,
        boostRiseTime10To90S: null,
        peakBrakingPowerW: null,
        surgeEvents: durabilityResult.convergedPeakStress.hadSurge ? 1 : 0,
        chokeEvents: 0,
        overallStatus: durabilityResult.survivedTarget ? 'ok' : 'critical',
      },
    };

    await saveDynoRun(durabilityRun);
    const backupJson = await exportFullBackup();

    await clearAllSavedData();
    expect(await listDynoRuns()).toHaveLength(0);

    const importSummary = await importFullBackup(backupJson);
    expect(importSummary.dynoRunsImported).toBe(1);

    const restoredRuns = await listDynoRuns();
    expect(restoredRuns).toHaveLength(1);
    expect(restoredRuns[0]!.mode).toBe('durability_test');
    expect(restoredRuns[0]!.samples).toEqual([]);
    expect(restoredRuns[0]!.durabilityResult).toBeDefined();
    expect(restoredRuns[0]!.durabilityResult!.targetHours).toBe(10000);
    expect(restoredRuns[0]!.durabilityResult!.projectedB10LifeHours).toBeCloseTo(
      durabilityResult.projectedB10LifeHours,
      6,
    );
  });

  it('compacts oversized DynoTestRun (30s / 301 samples) while preserving endpoints, peak extrema, and stripping pvDiagram/limits', async () => {
    const engine = createCustomEngineFromPreset(REFERENCE_ENGINES[2]!, 'Compaction HD-13');
    const rawRun = runDynamometerTest(engine, {
      mode: 'endurance_full_load',
      durationS: 30,
      sampleIntervalS: 0.1,
    });
    expect(rawRun.samples.length).toBeGreaterThan(250);
    expect(rawRun.samples[0]!.operatingPoint.pvDiagram.length).toBeGreaterThan(0);
    expect(rawRun.samples[0]!.operatingPoint.limits.length).toBeGreaterThan(0);

    const rawBytes = JSON.stringify(rawRun).length;
    await saveDynoRun(rawRun);

    const [stored] = await listDynoRuns();
    expect(stored).toBeDefined();
    expect(stored!.samples.length).toBeLessThanOrEqual(200);
    expect(stored!.samples.length).toBe(200);

    // Every sample has pvDiagram & limits stripped cleanly to empty arrays
    for (const s of stored!.samples) {
      expect(s.operatingPoint.pvDiagram).toEqual([]);
      expect(s.operatingPoint.limits).toEqual([]);
    }

    // Endpoints preserved
    expect(stored!.samples[0]!.timeS).toBeCloseTo(rawRun.samples[0]!.timeS, 6);
    expect(stored!.samples[stored!.samples.length - 1]!.timeS).toBeCloseTo(
      rawRun.samples[rawRun.samples.length - 1]!.timeS,
      6,
    );

    // Peak extrema preserved across downsampling
    const maxOf = <T,>(arr: T[], fn: (x: T) => number) =>
      arr.reduce((best, item) => Math.max(best, fn(item)), -Infinity);

    expect(maxOf(stored!.samples, (s) => s.operatingPoint.brakePowerW)).toBeCloseTo(
      maxOf(rawRun.samples, (s) => s.operatingPoint.brakePowerW),
      4,
    );
    expect(maxOf(stored!.samples, (s) => s.operatingPoint.torqueNm)).toBeCloseTo(
      maxOf(rawRun.samples, (s) => s.operatingPoint.torqueNm),
      4,
    );
    expect(maxOf(stored!.samples, (s) => s.thermal.coolantTempK)).toBeCloseTo(
      maxOf(rawRun.samples, (s) => s.thermal.coolantTempK),
      4,
    );
    expect(maxOf(stored!.samples, (s) => s.thermal.oilTempK)).toBeCloseTo(
      maxOf(rawRun.samples, (s) => s.thermal.oilTempK),
      4,
    );
    expect(maxOf(stored!.samples, (s) => s.thermal.pistonTempK)).toBeCloseTo(
      maxOf(rawRun.samples, (s) => s.thermal.pistonTempK),
      4,
    );
    expect(maxOf(stored!.samples, (s) => s.operatingPoint.boostGaugePa)).toBeCloseTo(
      maxOf(rawRun.samples, (s) => s.operatingPoint.boostGaugePa),
      4,
    );
    expect(maxOf(stored!.samples, (s) => s.operatingPoint.peakCylinderPressurePa)).toBeCloseTo(
      maxOf(rawRun.samples, (s) => s.operatingPoint.peakCylinderPressurePa),
      4,
    );

    // Verify substantial storage compaction (>50% smaller than raw 30s / 301-sample run)
    const compactBytes = JSON.stringify(stored).length;
    expect(compactBytes).toBeLessThan(rawBytes * 0.5);
  });

  it('executes importFullBackup in one atomic multi-store readwrite transaction and rolls back cleanly on abort', async () => {
    const existingEngine = createCustomEngineFromPreset(REFERENCE_ENGINES[0]!, 'Pre-Existing Engine');
    await saveEngine(existingEngine);

    const incomingEngine = createCustomEngineFromPreset(REFERENCE_ENGINES[2]!, 'Atomic Import Engine');
    const incomingDyno = runDynamometerTest(incomingEngine, { mode: 'wot_sweep', durationS: 3 });
    const incomingEval = ENGINEERING_CHALLENGES[0]!.evaluate(
      REFERENCE_ENGINES[2]!,
      runWotSweep(REFERENCE_ENGINES[2]!),
    );
    const incomingVeh = createSampleVehicleRun('atomic-veh-1', incomingEngine.id, 10);

    const backupJson = JSON.stringify({
      schemaVersion: 2,
      exportedAt: Date.now(),
      engines: [incomingEngine],
      dynoRuns: [incomingDyno],
      challengeResults: [incomingEval],
      engineWear: [
        {
          engineId: incomingEngine.id,
          wear: { ...createFreshWearState(), bearingFatigueRatio: 0.15 },
          updatedAt: Date.now(),
        },
      ],
      vehicleRuns: [incomingVeh],
      settings: {
        id: 'user-settings',
        language: 'en',
        units: { power: 'kW', pressure: 'MPa' },
        activeEngineId: incomingEngine.id,
      },
    });

    // Spy on IDBDatabase.prototype.transaction to assert single atomic multi-store transaction
    const txSpy = vi.spyOn(IDBDatabase.prototype, 'transaction');
    const summary = await importFullBackup(backupJson);
    const rwCalls = txSpy.mock.calls.filter(([, mode]) => mode === 'readwrite');
    expect(rwCalls).toHaveLength(1);
    const storeNamesArg = rwCalls[0]![0];
    expect(Array.isArray(storeNamesArg)).toBe(true);
    expect(storeNamesArg).toHaveLength(6);
    txSpy.mockRestore();

    expect(summary.enginesImported).toBe(1);
    expect(summary.dynoRunsImported).toBe(1);
    expect(summary.challengesImported).toBe(1);
    expect(summary.engineWearImported).toBe(1);
    expect(summary.vehicleRunsImported).toBe(1);

    // Now simulate an abort mid-transaction (e.g. QuotaExceededError) and verify zero partial writes
    const abortEngine = createCustomEngineFromPreset(REFERENCE_ENGINES[4]!, 'Should Roll Back');
    const abortBackup = JSON.stringify({
      schemaVersion: 2,
      exportedAt: Date.now(),
      engines: [abortEngine],
      settings: {
        id: 'user-settings',
        language: 'sv',
        units: { power: 'hk', pressure: 'bar' },
        activeEngineId: abortEngine.id,
      },
    });

    const origTx = IDBDatabase.prototype.transaction;
    const abortSpy = vi
      .spyOn(IDBDatabase.prototype, 'transaction')
      .mockImplementation(function (this: IDBDatabase, storeNames, mode) {
        const tx = origTx.call(this, storeNames, mode);
        if (mode === 'readwrite') {
          queueMicrotask(() => {
            try {
              tx.abort();
            } catch {
              // ignore if already finished
            }
          });
        }
        return tx;
      });

    await expect(importFullBackup(abortBackup)).rejects.toThrow();
    abortSpy.mockRestore();

    // Neither abortEngine nor reverted settings should have been committed
    const enginesAfterAbort = await listSavedEngines();
    expect(enginesAfterAbort.find((e) => e.id === abortEngine.id)).toBeUndefined();
    const settingsAfterAbort = await loadSettings();
    expect(settingsAfterAbort.language).toBe('en');
  });

  it('fuzz-sanitizes corrupted backup payloads with invalid enum materials, aspiration, NaN values, and malformed ECU maps without crashing', async () => {
    const corruptedBackup = JSON.stringify({
      schemaVersion: 2,
      exportedAt: Date.now(),
      engines: [
        {
          id: 'fuzz-engine-1',
          name: 'Corrupted Fuzz Engine',
          description: 12345,
          createdAt: 'not-a-timestamp',
          updatedAt: null,
          layout: 'W16_INVALID',
          cylinders: -99,
          bankAngleDeg: 'ninety',
          boreM: null,
          strokeM: 'bad-number',
          conRodLengthM: -5,
          compressionRatio: 9999,
          blockMaterial: 'unobtainium',
          headMaterial: 'toString',
          pistonMaterial: '__proto__',
          valvesPerCylinder: 7,
          camProfile: 'warp_drive',
          fuelType: 'rocket_fuel',
          pilotFuelEnergyShare: 99,
          injectionPressurePa: -100,
          injectionTimingDegBTDC: 500,
          maxFuelPerCycleKg: 'lots',
          minLambda: 0,
          aspiration: 'flux_capacitor',
          targetBoostPa: 999e5,
          turboSizeFactor: -4,
          intercoolerEfficiency: 5.5,
          exhaustRestrictionFactor: 0,
          coolingSystem: 'liquid_nitrogen',
          lubricationSystem: 'constructor',
          idleRpm: -100,
          governedPeakPowerRpm: 999999,
          redlineRpm: 10,
          ecuCalibration: {
            enabled: true,
            rpmAxis: [2000, 1000], // invalid descending order
            loadAxis: [0.1, 1.0],
            fuelMapKg: 'corrupted',
          },
        },
        null,
        42,
        { id: '', name: 'Empty Id Should Skip' },
      ],
      dynoRuns: [
        { id: 'bad-dyno', engineId: 'x', engineName: 'Bad', mode: 'invalid_mode', samples: [] },
        { id: 'bad-dyno-2', engineId: 'x', engineName: 'Bad2', mode: 'wot_sweep', samples: [{ corrupt: true }] },
        null,
      ],
      challengeResults: [
        { challengeId: 'bad-c', engineId: 123, criteria: 'nope' },
      ],
      engineWear: [
        {
          engineId: 'fuzz-engine-1',
          wear: {
            bearingFatigueRatio: 'NaN',
            pistonThermalFatigueRatio: 999,
            operatingTimeS: -50,
          },
          updatedAt: 'invalid',
        },
        null,
      ],
      vehicleRuns: [
        { id: 'bad-veh', engineId: 'x', engineName: 'Bad', fuelType: 'plutonium', samples: [] },
      ],
      settings: {
        id: 'user-settings',
        language: 'klingon',
        units: { power: 'GW', pressure: 'psi' },
        activeEngineId: 98765,
      },
    });

    const summary = await importFullBackup(corruptedBackup);
    expect(summary.enginesImported).toBe(1);
    expect(summary.dynoRunsImported).toBe(0);
    expect(summary.challengesImported).toBe(0);
    expect(summary.engineWearImported).toBe(1);
    expect(summary.vehicleRunsImported).toBe(0);

    const [restoredEngine] = await listSavedEngines();
    expect(restoredEngine).toBeDefined();
    expect(restoredEngine!.blockMaterial).toBe('cgi');
    expect(restoredEngine!.headMaterial).toBe('cgi');
    expect(restoredEngine!.pistonMaterial).toBe('forged_steel');
    expect(restoredEngine!.camProfile).toBe('balanced');
    expect(restoredEngine!.coolingSystem).toBe('heavy_duty');
    expect(restoredEngine!.lubricationSystem).toBe('standard');
    expect(restoredEngine!.aspiration).toBe('single_turbo');
    expect(restoredEngine!.layout).toBe('I6');
    expect(restoredEngine!.fuelType).toBe('diesel');
    expect(restoredEngine!.ecuCalibration).toBeUndefined();

    // Critical check: restored engine must run through computeGeometry & runWotSweep cleanly without crashing
    const geom = computeGeometry(restoredEngine!);
    expect(Number.isFinite(geom.totalDisplacementM3)).toBe(true);
    expect(geom.estimatedDryMassKg).toBeGreaterThan(0);

    const sweep = runWotSweep(restoredEngine!);
    expect(sweep.points.length).toBeGreaterThan(5);
    expect(Number.isFinite(sweep.peakPower.powerW)).toBe(true);
    expect(sweep.peakPower.powerW).toBeGreaterThan(0);

    const settings = await loadSettings();
    expect(settings.language).toBe('sv');
    expect(settings.units.power).toBe('hk');
    expect(settings.units.pressure).toBe('bar');
    expect(settings.activeEngineId).toBeNull();
  });

  it('reuses cached singleton IndexedDB connection across calls and exposes getStorageEstimate()', async () => {
    const openSpy = vi.spyOn(indexedDB, 'open');
    await listSavedEngines();
    await listDynoRuns();
    await loadSettings();
    // Connection was already opened in beforeEach, so subsequent calls reuse singleton without re-opening
    expect(openSpy.mock.calls.length).toBe(0);
    openSpy.mockRestore();

    // In Node without navigator.storage, getStorageEstimate returns null cleanly
    const origNav = globalThis.navigator;
    const nodeEst = await getStorageEstimate();
    if (!origNav?.storage?.estimate) {
      expect(nodeEst).toBeNull();
    }

    // With mocked navigator.storage.estimate, returns sanitized usage & quota bytes
    Object.defineProperty(globalThis, 'navigator', {
      configurable: true,
      value: {
        ...origNav,
        storage: {
          estimate: async () => ({ usage: 1_234_567, quota: 50_000_000 }),
        },
      },
    });
    try {
      const mocked = await getStorageEstimate();
      expect(mocked).toEqual({ usageBytes: 1_234_567, quotaBytes: 50_000_000 });
    } finally {
      Object.defineProperty(globalThis, 'navigator', {
        configurable: true,
        value: origNav,
      });
    }
  });
});
