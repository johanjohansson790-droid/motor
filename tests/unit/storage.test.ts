import 'fake-indexeddb/auto';
import { beforeEach, describe, expect, it } from 'vitest';
import {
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
});
