import { describe, expect, it } from 'vitest';
import { computeGeometry, REFERENCE_ENGINES } from '../../src/sim';
import {
  computeCruiseRpmAtSpeed,
  getTransmissionSpec,
  getVehiclePreset,
  sanitizeVehicleConfig,
} from '../../src/sim/vehicle/drivetrain';
import {
  computeBarometricPressurePa,
  getRouteProfile,
  sampleRouteAtDistance,
} from '../../src/sim/vehicle/routes';
import {
  createPersistableVehicleRun,
  exportVehicleRunToCsv,
  exportVehicleRunToJson,
} from '../../src/sim/vehicle/vehicleExport';
import {
  runVehicleSimulation,
  vehicleSampleToAudioSnapshot,
} from '../../src/sim/vehicle/vehicleSim';

describe('Heavy-Duty Vehicle & Drivetrain Simulation (Phase 4)', () => {
  const hd13 = REFERENCE_ENGINES.find((e) => e.id === 'ref-hd13-i6')!;
  const hd16 = REFERENCE_ENGINES.find((e) => e.id === 'ref-hd16-i6')!;
  const hd9 = REFERENCE_ENGINES.find((e) => e.id === 'ref-hd9-i6')!;

  it('computes accurate cruise RPMs and smooth route elevations', () => {
    const v40 = getVehiclePreset('eu_40t_semi');
    const v64 = getVehiclePreset('nordic_64t_modular');
    const v74 = getVehiclePreset('nordic_74t_hct');

    expect(computeCruiseRpmAtSpeed(v40, 80 / 3.6)).toBeGreaterThan(1020);
    expect(computeCruiseRpmAtSpeed(v40, 80 / 3.6)).toBeLessThan(1100);
    expect(computeCruiseRpmAtSpeed(v64, 80 / 3.6)).toBeGreaterThan(1080);
    expect(computeCruiseRpmAtSpeed(v64, 80 / 3.6)).toBeLessThan(1150);
    expect(computeCruiseRpmAtSpeed(v74, 80 / 3.6)).toBeGreaterThan(1130);
    expect(computeCruiseRpmAtSpeed(v74, 80 / 3.6)).toBeLessThan(1200);

    // EcoLoop must have exact net zero elevation change
    const ecoLoop = getRouteProfile('eu_highway_ecoloop');
    const startSample = sampleRouteAtDistance(ecoLoop, 0);
    const endSample = sampleRouteAtDistance(ecoLoop, ecoLoop.totalDistanceM);
    expect(Math.abs(endSample.elevationM - startSample.elevationM)).toBeLessThan(1e-6);

    // Smooth grade blend across segment boundary at 2500 m (0% -> +0.8%)
    const midJoint = sampleRouteAtDistance(ecoLoop, 2_500);
    expect(midJoint.gradePercent).toBeCloseTo(0.4, 3);

    // Barometric pressure drops with altitude on Alpine Pass
    const alpine = getRouteProfile('alpine_pass_veb');
    const summit = sampleRouteAtDistance(alpine, 4_600);
    expect(summit.elevationM).toBeGreaterThan(1280);
    expect(summit.ambientPressurePa).toBeLessThan(90_000);
    expect(computeBarometricPressurePa(101_325, 0)).toBeCloseTo(101_325, 1);

    // Sanitizer clamps invalid values cleanly
    const bad = sanitizeVehicleConfig({
      ...v40,
      grossMassKg: 999_999,
      axleCount: 1,
      axleRatio: 10,
      wheelRadiusM: NaN,
    });
    expect(bad.grossMassKg).toBe(90_000);
    expect(bad.axleCount).toBe(2);
    expect(bad.axleRatio).toBe(3.73);
    expect(bad.wheelRadiusM).toBe(0.42);
  });

  it('produces bit-identical deterministic results and sampleIntervalS invariance', () => {
    const v40 = getVehiclePreset('eu_40t_semi');
    const optsA = {
      dtS: 0.05,
      sampleIntervalS: 0.5,
      createdAt: 1_700_000_000_000,
      runId: 'veh-det-1',
    };
    const runA = runVehicleSimulation(hd13, v40, 'eu_highway_ecoloop', optsA);
    const runB = runVehicleSimulation(hd13, v40, 'eu_highway_ecoloop', optsA);
    expect(runA).toEqual(runB);

    // Recording cadence must not alter physics integration
    const runDense = runVehicleSimulation(hd13, v40, 'eu_highway_ecoloop', {
      dtS: 0.05,
      sampleIntervalS: 0.25,
      createdAt: 1_700_000_000_000,
      runId: 'veh-det-1',
    });
    const runCoarse = runVehicleSimulation(hd13, v40, 'eu_highway_ecoloop', {
      dtS: 0.05,
      sampleIntervalS: 2.0,
      createdAt: 1_700_000_000_000,
      runId: 'veh-det-1',
    });

    expect(runDense.summary).toEqual(runCoarse.summary);
    expect(runDense.energySummary).toEqual(runCoarse.energySummary);
    expect(runDense.samples.length).toBeGreaterThan(runCoarse.samples.length * 4);
  });

  it('preserves strict First-Law engine energy balance (< 1e-6) over full 20 km trip', () => {
    const v40 = getVehiclePreset('eu_40t_semi');
    let hookCalls = 0;
    let hookDistanceM = 0;

    const run = runVehicleSimulation(hd13, v40, 'eu_highway_ecoloop', {
      createdAt: 1000,
      runId: 'first-law-1',
      onPhysicsStep: ({ distanceDeltaM }) => {
        hookCalls++;
        hookDistanceM += distanceDeltaM;
      },
    });

    expect(run.completed).toBe(true);
    expect(run.energySummary.maxFirstLawRelativeError).toBeLessThan(1e-6);
    expect(run.energySummary.totalFuelEnergyJ).toBeGreaterThan(1e8);
    expect(run.energySummary.wheelTractionWorkJ).toBeGreaterThan(0);
    expect(hookCalls).toBeGreaterThan(5_000);
    expect(hookDistanceM).toBeGreaterThan(19_900);
  });

  it('delivers realistic EU VECTO / Nordic HCT fuel economy: 40t < 64t < 74t on EcoLoop', () => {
    const run40 = runVehicleSimulation(hd13, getVehiclePreset('eu_40t_semi'), 'eu_highway_ecoloop', {
      createdAt: 1000,
      runId: 'eco-40',
    });
    const run64 = runVehicleSimulation(hd16, getVehiclePreset('nordic_64t_modular'), 'eu_highway_ecoloop', {
      createdAt: 1000,
      runId: 'eco-64',
    });
    const run74 = runVehicleSimulation(hd16, getVehiclePreset('nordic_74t_hct'), 'eu_highway_ecoloop', {
      createdAt: 1000,
      runId: 'eco-74',
    });

    expect(run40.completed).toBe(true);
    expect(run64.completed).toBe(true);
    expect(run74.completed).toBe(true);

    const l100_40 = run40.summary.fuelVolumePerM * 1e8;
    const l100_64 = run64.summary.fuelVolumePerM * 1e8;
    const l100_74 = run74.summary.fuelVolumePerM * 1e8;

    expect(l100_40).toBeGreaterThan(24);
    expect(l100_40).toBeLessThan(38);
    expect(l100_64).toBeGreaterThan(38);
    expect(l100_64).toBeLessThan(58);
    expect(l100_74).toBeGreaterThan(46);
    expect(l100_74).toBeLessThan(70);

    expect(l100_40).toBeLessThan(l100_64);
    expect(l100_64).toBeLessThan(l100_74);

    // Direct-drive 12th gear vs Overdrive efficiency comparison at identical 40t chassis
    const v40Direct = getVehiclePreset('eu_40t_semi');
    const v40Od = {
      ...v40Direct,
      transmissionId: 'amt12_overdrive' as const,
      axleRatio: 3.08, // Similar cruise RPM (~1030 rpm) in 12th OD (0.78)
    };
    const runDirect = runVehicleSimulation(hd13, v40Direct, 'eu_highway_ecoloop');
    const runOd = runVehicleSimulation(hd13, v40Od, 'eu_highway_ecoloop');
    expect(runDirect.summary.fuelVolumePerM).toBeLessThan(runOd.summary.fuelVolumePerM * 1.03);
  });

  it('sustains >= 46 km/h on 74t Nordic Timber +4.5% climb with HD-16 and faster than HD-13', () => {
    const v74 = getVehiclePreset('nordic_74t_hct');
    const run74Hd16 = runVehicleSimulation(hd16, v74, 'nordic_timber_hct');
    const run74Hd13 = runVehicleSimulation(hd13, v74, 'nordic_timber_hct');

    expect(run74Hd16.completed).toBe(true);
    expect(run74Hd13.completed).toBe(true);
    expect(run74Hd16.summary.minClimbSpeedMs).not.toBeNull();
    expect(run74Hd13.summary.minClimbSpeedMs).not.toBeNull();

    const climb16Kmh = (run74Hd16.summary.minClimbSpeedMs ?? 0) * 3.6;
    const climb13Kmh = (run74Hd13.summary.minClimbSpeedMs ?? 0) * 3.6;
    expect(climb16Kmh).toBeGreaterThan(44);
    expect(climb16Kmh).toBeGreaterThan(climb13Kmh + 6);
  });

  it('prevents Alpine brake fade with VEB+ ON and triggers critical fade (> 450 C) with VEB OFF', () => {
    const v64VebOn = {
      ...getVehiclePreset('nordic_64t_modular'),
      engineBrakeMode: 'veb_plus' as const,
    };
    const v64VebOff = {
      ...v64VebOn,
      engineBrakeMode: 'off' as const,
    };

    const runOn = runVehicleSimulation(hd16, v64VebOn, 'alpine_pass_veb');
    const runOff = runVehicleSimulation(hd16, v64VebOff, 'alpine_pass_veb');

    expect(runOn.completed).toBe(true);
    expect(runOff.completed).toBe(true);

    const peakOnC = runOn.summary.peakServiceBrakeTempK - 273.15;
    const peakOffC = runOff.summary.peakServiceBrakeTempK - 273.15;

    expect(peakOnC).toBeLessThan(350);
    expect(runOn.brakeFadeOccurred).toBe(false);
    expect(runOn.summary.vebBrakingShare).toBeGreaterThan(0.55);

    expect(peakOffC).toBeGreaterThan(450);
    expect(runOff.brakeFadeOccurred).toBe(true);
    expect(peakOffC).toBeGreaterThan(peakOnC + 150);
  });

  it('handles stop-and-go Regional Distribution with cold start (-15 C)', () => {
    const v40 = getVehiclePreset('eu_40t_semi');
    const run = runVehicleSimulation(hd9, v40, 'regional_distribution', {
      coldStart: true,
    });
    expect(run.completed).toBe(true);
    expect(run.summary.shiftCount).toBeGreaterThan(15);
    expect(run.samples[0]!.oilTempK).toBeCloseTo(258.15, 1);
    expect(run.samples[run.samples.length - 1]!.oilTempK).toBeGreaterThan(310);
  });

  it('terminates cleanly with stalledOnGrade for severely underpowered build on steep hill', () => {
    // Severely underpowered engine (~140 Nm) attempting 90t launch on +5.5% Alpine ascent
    const tinyEngine = {
      ...hd9,
      boreM: 0.08,
      strokeM: 0.085,
      conRodLengthM: 0.145,
      aspiration: 'naturally_aspirated' as const,
      targetBoostPa: 0,
      maxFuelPerCycleKg: 45e-6,
    };
    const heavyTruck = {
      ...getVehiclePreset('nordic_74t_hct'),
      grossMassKg: 90_000,
      axleRatio: 2.31,
      transmissionId: 'amt12_overdrive' as const,
    };

    const run = runVehicleSimulation(tinyEngine, heavyTruck, 'alpine_pass_veb', {
      maxSimTimeS: 60,
    });

    expect(run.stalledOnGrade).toBe(true);
    expect(run.completed).toBe(false);
    expect(run.summary.overallStatus).toBe('critical');
    expect(run.summary.elapsedTimeS).toBeLessThan(20);
    expect(Number.isFinite(run.summary.fuelVolumePerM)).toBe(true);
  });

  it('exports NaN-free CSV, schemaVersion 3 JSON, peak-preserving persistable record, and audio snapshots', () => {
    const v40 = getVehiclePreset('eu_40t_semi');
    const run = runVehicleSimulation(hd13, v40, 'alpine_pass_veb', {
      sampleIntervalS: 0.5,
      createdAt: 1_700_000_000_000,
      runId: 'export-test-1',
    });

    const csv = exportVehicleRunToCsv(run);
    const lines = csv.trim().split('\n');
    expect(lines.length).toBe(run.samples.length + 1);
    expect(lines[0]).toContain('brake_temp_C');
    expect(lines[0]).toContain('veb_pct');
    expect(csv).not.toContain('NaN');
    expect(csv).not.toContain('Infinity');

    const json = exportVehicleRunToJson(run);
    const parsed = JSON.parse(json) as { schemaVersion: number; samples: unknown[] };
    expect(parsed.schemaVersion).toBe(3);
    expect(parsed.samples.length).toBe(run.samples.length);

    // Downsample preserves endpoints and peak brake temp
    const persisted = createPersistableVehicleRun(run, 180);
    expect(persisted.samples.length).toBeLessThanOrEqual(180);
    expect(persisted.originalSampleCount).toBe(run.samples.length);
    const persistedPeakBrakeK = Math.max(...persisted.samples.map((s) => s.serviceBrakeTempK));
    const rawPeakBrakeK = Math.max(...run.samples.map((s) => s.serviceBrakeTempK));
    expect(persistedPeakBrakeK).toBeCloseTo(rawPeakBrakeK, 6);

    // Audio snapshot mapping
    const geom = computeGeometry(hd13);
    const snap = vehicleSampleToAudioSnapshot(run.samples[Math.floor(run.samples.length / 2)]!, hd13, geom);
    expect(snap.cylinders).toBe(6);
    expect(snap.rpm).toBeGreaterThan(500);
    expect(getTransmissionSpec('split16_range').gears).toBe(16);
  });

  it('generates distinct default runIds for different engines on the same route and weight', () => {
    const v40 = getVehiclePreset('eu_40t_semi');
    const sharedCreatedAt = 1_700_000_000_000;
    const runA = runVehicleSimulation(hd13, v40, 'eu_highway_ecoloop', {
      createdAt: sharedCreatedAt,
      maxSimTimeS: 90,
    });
    const runB = runVehicleSimulation(hd16, v40, 'eu_highway_ecoloop', {
      createdAt: sharedCreatedAt,
      maxSimTimeS: 90,
    });

    expect(runA.id).not.toBe(runB.id);
    expect(runA.id).toContain(hd13.id);
    expect(runB.id).toContain(hd16.id);
    expect(runA.id).toContain(String(sharedCreatedAt));
    expect(runB.id).toContain(String(sharedCreatedAt));
  });

  it('strictly separates active VEB braking from passive driveline retarding on Alpine Pass 64t', () => {
    const v64VebOff = {
      ...getVehiclePreset('nordic_64t_modular'),
      engineBrakeMode: 'off' as const,
    };
    const v64VebPlus = {
      ...v64VebOff,
      engineBrakeMode: 'veb_plus' as const,
    };

    const runOff = runVehicleSimulation(hd16, v64VebOff, 'alpine_pass_veb', {
      createdAt: 1_700_000_000_000,
    });
    const runPlus = runVehicleSimulation(hd16, v64VebPlus, 'alpine_pass_veb', {
      createdAt: 1_700_000_000_000,
    });

    // With VEB off, active VEB power, work, and share must be strictly 0 while passive engine retarding > 0
    expect(runOff.summary.peakVebPowerW).toBe(0);
    expect(runOff.summary.vebBrakingShare).toBe(0);
    expect(runOff.energySummary.vebRetardingWorkJ).toBe(0);
    expect(runOff.energySummary.passiveEngineRetardingWorkJ).toBeGreaterThan(0);
    expect(runOff.samples.every((s) => s.activeVebPowerW === 0)).toBe(true);

    // With VEB+ on, active VEB delivers > 250 kW, >= 55% braking share, and keeps service brakes < 350 C
    expect(runPlus.summary.peakVebPowerW).toBeGreaterThan(250_000);
    expect(runPlus.summary.vebBrakingShare).toBeGreaterThanOrEqual(0.55);
    expect(runPlus.summary.peakServiceBrakeTempK - 273.15).toBeLessThan(350);
    expect(runPlus.samples.some((s) => s.activeVebPowerW > 200_000)).toBe(true);
  });
});
