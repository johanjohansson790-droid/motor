import { beforeAll, describe, expect, it } from 'vitest';
import { computeGeometry, DEFAULT_AMBIENT, REFERENCE_ENGINES } from '../../src/sim';
import {
  computeCruiseRpmAtSpeed,
  computeEffectivePayloadKg,
  getTransmissionSpec,
  getVehiclePreset,
  REFERENCE_ENGINE_DRY_MASS_KG,
  sanitizeVehicleConfig,
} from '../../src/sim/vehicle/drivetrain';
import {
  computeBarometricPressurePa,
  computeIsaTemperatureK,
  computeRouteAmbient,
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
import type { VehicleRunResult } from '../../src/sim/vehicle/vehicleTypes';

describe('Heavy-Duty Vehicle & Drivetrain Simulation (Phase 4 & v0.5.0)', () => {
  const hd11 = REFERENCE_ENGINES.find((e) => e.id === 'ref-hd11-i6')!;
  const hd13 = REFERENCE_ENGINES.find((e) => e.id === 'ref-hd13-i6')!;
  const hd16 = REFERENCE_ENGINES.find((e) => e.id === 'ref-hd16-i6')!;
  const hd9 = REFERENCE_ENGINES.find((e) => e.id === 'ref-hd9-i6')!;
  const v816 = REFERENCE_ENGINES.find((e) => e.id === 'ref-v8-16')!;

  const v40 = getVehiclePreset('eu_40t_semi');
  const v64 = getVehiclePreset('nordic_64t_modular');
  const v74 = getVehiclePreset('nordic_74t_hct');

  // Shared cached heavy route runs to avoid redundant multi-route integration across tests
  let runEco40Hd13: VehicleRunResult;
  let eco40HookCalls = 0;
  let eco40HookDistanceM = 0;
  let runEco64Hd16: VehicleRunResult;
  let runEco74Hd16: VehicleRunResult;
  let runTimber74Hd16: VehicleRunResult;
  let runTimber74Hd13: VehicleRunResult;
  let runAlpine64VebOn: VehicleRunResult;
  let runAlpine64VebOff: VehicleRunResult;
  let runRegionalColdHd9: VehicleRunResult;

  beforeAll(() => {
    runEco40Hd13 = runVehicleSimulation(hd13, v40, 'eu_highway_ecoloop', {
      dtS: 0.05,
      sampleIntervalS: 0.5,
      createdAt: 1_700_000_000_000,
      runId: 'veh-det-1',
      onPhysicsStep: ({ distanceDeltaM }) => {
        eco40HookCalls++;
        eco40HookDistanceM += distanceDeltaM;
      },
    });
    runEco64Hd16 = runVehicleSimulation(hd16, v64, 'eu_highway_ecoloop', {
      sampleIntervalS: 2.0,
      createdAt: 1000,
      runId: 'eco-64',
    });
    runEco74Hd16 = runVehicleSimulation(hd16, v74, 'eu_highway_ecoloop', {
      sampleIntervalS: 2.0,
      createdAt: 1000,
      runId: 'eco-74',
    });
    runTimber74Hd16 = runVehicleSimulation(hd16, v74, 'nordic_timber_hct', {
      sampleIntervalS: 1.0,
      createdAt: 1000,
      runId: 'timber-74-hd16',
    });
    runTimber74Hd13 = runVehicleSimulation(hd13, v74, 'nordic_timber_hct', {
      sampleIntervalS: 1.0,
      createdAt: 1000,
      runId: 'timber-74-hd13',
    });
    runAlpine64VebOn = runVehicleSimulation(
      hd16,
      { ...v64, engineBrakeMode: 'veb_plus' },
      'alpine_pass_veb',
      {
        sampleIntervalS: 0.5,
        createdAt: 1_700_000_000_000,
        runId: 'alpine-64-veb-on',
      },
    );
    runAlpine64VebOff = runVehicleSimulation(
      hd16,
      { ...v64, engineBrakeMode: 'off' },
      'alpine_pass_veb',
      {
        sampleIntervalS: 1.0,
        createdAt: 1_700_000_000_000,
        runId: 'alpine-64-veb-off',
      },
    );
    runRegionalColdHd9 = runVehicleSimulation(hd9, v40, 'regional_distribution', {
      coldStart: true,
      sampleIntervalS: 1.0,
      createdAt: 1000,
      runId: 'regional-cold-hd9',
    });
  }, 30_000);

  it('computes accurate cruise RPMs, preset tare/payloads, smooth route elevations, and ISA altitude temperature lapse', () => {
    expect(computeCruiseRpmAtSpeed(v40, 80 / 3.6)).toBeGreaterThan(1020);
    expect(computeCruiseRpmAtSpeed(v40, 80 / 3.6)).toBeLessThan(1100);
    expect(computeCruiseRpmAtSpeed(v64, 80 / 3.6)).toBeGreaterThan(1080);
    expect(computeCruiseRpmAtSpeed(v64, 80 / 3.6)).toBeLessThan(1150);
    expect(computeCruiseRpmAtSpeed(v74, 80 / 3.6)).toBeGreaterThan(1130);
    expect(computeCruiseRpmAtSpeed(v74, 80 / 3.6)).toBeLessThan(1200);

    // Preset tare & payload masses
    expect(v40.tareMassKg).toBe(14_500);
    expect(v40.payloadMassKg).toBe(25_500);
    expect(v64.tareMassKg).toBe(21_500);
    expect(v64.payloadMassKg).toBe(42_500);
    expect(v74.tareMassKg).toBe(24_000);
    expect(v74.payloadMassKg).toBe(50_000);

    // EcoLoop must have exact net zero elevation change
    const ecoLoop = getRouteProfile('eu_highway_ecoloop');
    const startSample = sampleRouteAtDistance(ecoLoop, 0);
    const endSample = sampleRouteAtDistance(ecoLoop, ecoLoop.totalDistanceM);
    expect(Math.abs(endSample.elevationM - startSample.elevationM)).toBeLessThan(1e-6);

    // Smooth grade blend across segment boundary at 2500 m (0% -> +0.8%)
    const midJoint = sampleRouteAtDistance(ecoLoop, 2_500);
    expect(midJoint.gradePercent).toBeCloseTo(0.4, 3);

    // Barometric pressure & ISA temperature (-0.0065 K/m from sea level) drop at altitude on Alpine Pass
    const alpine = getRouteProfile('alpine_pass_veb');
    const alpineStartAmb = computeRouteAmbient(alpine, alpine.startElevationM, DEFAULT_AMBIENT);
    expect(alpineStartAmb.temperatureK).toBeCloseTo(
      DEFAULT_AMBIENT.temperatureK - 0.0065 * 1050,
      3,
    );
    expect(computeIsaTemperatureK(298.15, 1050)).toBeCloseTo(291.325, 3);

    const summit = sampleRouteAtDistance(alpine, 4_600);
    const summitAmb = computeRouteAmbient(alpine, summit.elevationM, DEFAULT_AMBIENT);
    expect(summit.elevationM).toBeGreaterThan(1280);
    expect(summit.ambientPressurePa).toBeLessThan(90_000);
    expect(summitAmb.temperatureK).toBeLessThan(alpineStartAmb.temperatureK);
    expect(computeBarometricPressurePa(101_325, 0)).toBeCloseTo(101_325, 1);

    // Sanitizer clamps invalid values cleanly (including cruiseSpeedCapMs & shiftRpmOffset)
    const bad = sanitizeVehicleConfig({
      ...v40,
      grossMassKg: 999_999,
      axleCount: 1,
      axleRatio: 10,
      wheelRadiusM: NaN,
      cruiseSpeedCapMs: 50,
      shiftRpmOffset: 999,
    });
    expect(bad.grossMassKg).toBe(90_000);
    expect(bad.axleCount).toBe(2);
    expect(bad.axleRatio).toBe(3.73);
    expect(bad.wheelRadiusM).toBe(0.42);
    expect(bad.cruiseSpeedCapMs).toBe(30);
    expect(bad.shiftRpmOffset).toBe(300);

    const lowClamped = sanitizeVehicleConfig({
      ...v40,
      cruiseSpeedCapMs: 5,
      shiftRpmOffset: -999,
    });
    expect(lowClamped.cruiseSpeedCapMs).toBe(15);
    expect(lowClamped.shiftRpmOffset).toBe(-250);
  });

  it('produces bit-identical deterministic results and sampleIntervalS invariance', () => {
    const detOpts = {
      dtS: 0.05,
      sampleIntervalS: 0.5,
      maxSimTimeS: 120,
      createdAt: 1_700_000_000_000,
      runId: 'veh-det-short',
    };
    const runDetA = runVehicleSimulation(hd13, v40, 'eu_highway_ecoloop', detOpts);
    const runDetB = runVehicleSimulation(hd13, v40, 'eu_highway_ecoloop', detOpts);
    expect(runDetA).toEqual(runDetB);

    // Full-route recording cadence must not alter physics integration, freight KPIs, or accel benchmarks
    const runCoarse = runVehicleSimulation(hd13, v40, 'eu_highway_ecoloop', {
      dtS: 0.05,
      sampleIntervalS: 2.0,
      createdAt: 1_700_000_000_000,
      runId: 'veh-det-1',
    });

    expect(runEco40Hd13.summary).toEqual(runCoarse.summary);
    expect(runEco40Hd13.energySummary).toEqual(runCoarse.energySummary);
    expect(runEco40Hd13.samples.length).toBeGreaterThan(runCoarse.samples.length * 3);
  });

  it('preserves strict First-Law engine energy balance (< 1e-6) and wheel-to-road closure (< 0.02) across all routes', () => {
    expect(runEco40Hd13.completed).toBe(true);
    expect(runEco40Hd13.energySummary.maxFirstLawRelativeError).toBeLessThan(1e-6);
    expect(runEco40Hd13.energySummary.totalFuelEnergyJ).toBeGreaterThan(1e8);
    expect(runEco40Hd13.energySummary.wheelTractionWorkJ).toBeGreaterThan(0);
    expect(eco40HookCalls).toBeGreaterThan(5_000);
    expect(eco40HookDistanceM).toBeGreaterThan(19_900);

    // Wheel-to-road mechanical energy closure residual < 0.02 on every route
    for (const run of [
      runEco40Hd13,
      runTimber74Hd16,
      runAlpine64VebOn,
      runRegionalColdHd9,
    ]) {
      expect(run.energySummary.roadEnergyClosureError).toBeDefined();
      expect(run.energySummary.roadEnergyClosureError!).toBeLessThan(0.02);
      expect(run.energySummary.maxFirstLawRelativeError).toBeLessThan(1e-6);
    }
  });

  it('delivers realistic EU VECTO / Nordic HCT fuel economy (40t < 64t < 74t) and proves 74t HCT emits less g CO2/(t*km) than 40t Semi', () => {
    expect(runEco40Hd13.completed).toBe(true);
    expect(runEco64Hd16.completed).toBe(true);
    expect(runEco74Hd16.completed).toBe(true);

    const l100_40 = runEco40Hd13.summary.fuelVolumePerM * 1e8;
    const l100_64 = runEco64Hd16.summary.fuelVolumePerM * 1e8;
    const l100_74 = runEco74Hd16.summary.fuelVolumePerM * 1e8;

    expect(l100_40).toBeGreaterThan(24);
    expect(l100_40).toBeLessThan(38);
    expect(l100_64).toBeGreaterThan(38);
    expect(l100_64).toBeLessThan(58);
    expect(l100_74).toBeGreaterThan(46);
    expect(l100_74).toBeLessThan(70);

    expect(l100_40).toBeLessThan(l100_64);
    expect(l100_64).toBeLessThan(l100_74);

    // Pure SI payload-normalized CO2 (kg/(kg*m) * 1e9 = g CO2 / (t*km)):
    // 74 t Nordic HCT carries ~50 t vs ~25.5 t on 40 t Semi -> lower freight CO2 intensity!
    const co2PerTonneKm40 = (runEco40Hd13.summary.co2MassPerKgM ?? 0) * 1e9;
    const co2PerTonneKm74 = (runEco74Hd16.summary.co2MassPerKgM ?? 0) * 1e9;
    expect(co2PerTonneKm40).toBeGreaterThan(20);
    expect(co2PerTonneKm74).toBeGreaterThan(15);
    expect(co2PerTonneKm74).toBeLessThan(co2PerTonneKm40);

    // Direct-drive 12th gear vs Overdrive efficiency comparison at identical 40t chassis
    const v40Od = {
      ...v40,
      transmissionId: 'amt12_overdrive' as const,
      axleRatio: 3.08, // Similar cruise RPM (~1030 rpm) in 12th OD (0.78)
    };
    const runOd = runVehicleSimulation(hd13, v40Od, 'eu_highway_ecoloop', {
      sampleIntervalS: 2.0,
      createdAt: 1000,
    });
    expect(runEco40Hd13.summary.fuelVolumePerM).toBeLessThan(runOd.summary.fuelVolumePerM * 1.03);
  });

  it('couples engine dry-mass delta vs 1,195 kg reference into legal freight payload', () => {
    const geom11 = computeGeometry(hd11);
    const geom13 = computeGeometry(hd13);
    const geom16 = computeGeometry(hd16);
    const geomV8 = computeGeometry(v816);

    const p11 = computeEffectivePayloadKg(v40, geom11.estimatedDryMassKg);
    const p13 = computeEffectivePayloadKg(v40, geom13.estimatedDryMassKg);
    const p16 = computeEffectivePayloadKg(v40, geom16.estimatedDryMassKg);
    const pV8 = computeEffectivePayloadKg(v40, geomV8.estimatedDryMassKg);

    // Heavier engine increases tare and reduces legal payload at fixed 40 t GVW
    expect(geom16.estimatedDryMassKg).toBeGreaterThan(geom11.estimatedDryMassKg + 200);
    expect(p16.tareMassKg).toBeGreaterThan(p11.tareMassKg + 200);
    expect(p16.payloadMassKg).toBeLessThan(p11.payloadMassKg - 200);
    expect(pV8.payloadMassKg).toBeLessThan(p13.payloadMassKg);
    expect(p11.tareMassKg + p11.payloadMassKg).toBeCloseTo(v40.grossMassKg, 4);

    // Exact reference engine mass matches preset baseline tare/payload
    const pRef = computeEffectivePayloadKg(v40, REFERENCE_ENGINE_DRY_MASS_KG);
    expect(pRef.tareMassKg).toBe(14_500);
    expect(pRef.payloadMassKg).toBe(25_500);

    // VehicleRunResult summary reports engine-coupled payload
    expect(runEco40Hd13.summary.payloadMassKg).toBeCloseTo(p13.payloadMassKg, 2);
  });

  it('models +10 m/s headwind fuel penalty monotonically, records 0-50 / 0-80 / 40-80 km/h accel benchmarks, and obeys cruiseSpeedCapMs & shiftRpmOffset', () => {
    const runHead10 = runVehicleSimulation(hd13, v40, 'eu_highway_ecoloop', {
      sampleIntervalS: 2.0,
      headwindMs: 10,
      createdAt: 1000,
    });
    const runTail10 = runVehicleSimulation(hd13, v40, 'eu_highway_ecoloop', {
      sampleIntervalS: 2.0,
      headwindMs: -10,
      createdAt: 1000,
    });

    expect(runHead10.completed).toBe(true);
    expect(runTail10.completed).toBe(true);
    expect(runHead10.headwindMs).toBe(10);
    expect(runTail10.headwindMs).toBe(-10);

    // Monotonic aerodynamic headwind impact: tailwind < calm < headwind
    expect(runTail10.summary.fuelVolumePerM).toBeLessThan(runEco40Hd13.summary.fuelVolumePerM);
    expect(runHead10.summary.fuelVolumePerM).toBeGreaterThan(runEco40Hd13.summary.fuelVolumePerM * 1.15);
    expect(runHead10.energySummary.roadEnergyClosureError!).toBeLessThan(0.02);

    // Deterministic launch & passing acceleration benchmarks recorded on 80 km/h highway
    expect(runEco40Hd13.summary.time0To50KmhS).not.toBeNull();
    expect(runEco40Hd13.summary.time0To80KmhS).not.toBeNull();
    expect(runEco40Hd13.summary.time40To80KmhS).not.toBeNull();
    expect(runEco40Hd13.summary.time0To50KmhS!).toBeGreaterThan(10);
    expect(runEco40Hd13.summary.time0To50KmhS!).toBeLessThan(40);
    expect(runEco40Hd13.summary.time0To80KmhS!).toBeGreaterThan(runEco40Hd13.summary.time0To50KmhS!);
    expect(runEco40Hd13.summary.time0To80KmhS!).toBeLessThan(75);
    expect(runEco40Hd13.summary.time40To80KmhS!).toBeGreaterThan(10);
    expect(runEco40Hd13.summary.time40To80KmhS!).toBeLessThan(runEco40Hd13.summary.time0To80KmhS!);

    // Headwind slows 0-80 km/h acceleration vs calm
    expect(runHead10.summary.time0To80KmhS!).toBeGreaterThan(runEco40Hd13.summary.time0To80KmhS!);

    // Cruise speed cap (75 km/h) reduces fuel, caps speed, and leaves 0-80 benchmark null
    const runCap75 = runVehicleSimulation(
      hd13,
      { ...v40, cruiseSpeedCapMs: 75 / 3.6 },
      'eu_highway_ecoloop',
      { sampleIntervalS: 2.0, createdAt: 1000 },
    );
    expect(runCap75.completed).toBe(true);
    expect(runCap75.summary.maxSpeedMs * 3.6).toBeLessThan(76.0);
    expect(runCap75.summary.fuelVolumePerM).toBeLessThan(runEco40Hd13.summary.fuelVolumePerM);
    expect(runCap75.summary.time0To50KmhS).not.toBeNull();
    expect(runCap75.summary.time0To80KmhS).toBeNull();

    // Positive shiftRpmOffset holds gears to higher RPM during locked-gear acceleration (10..45 s)
    const runShiftLate = runVehicleSimulation(
      hd13,
      { ...v40, shiftRpmOffset: 250 },
      'eu_highway_ecoloop',
      { sampleIntervalS: 0.5, maxSimTimeS: 55, createdAt: 1000 },
    );
    const runShiftEarly = runVehicleSimulation(
      hd13,
      { ...v40, shiftRpmOffset: -200 },
      'eu_highway_ecoloop',
      { sampleIntervalS: 0.5, maxSimTimeS: 55, createdAt: 1000 },
    );
    const latePull = runShiftLate.samples.filter((s) => s.timeS >= 10 && s.timeS <= 45);
    const earlyPull = runShiftEarly.samples.filter((s) => s.timeS >= 10 && s.timeS <= 45);
    const avgRpmLate = latePull.reduce((acc, s) => acc + s.engineRpm, 0) / latePull.length;
    const avgRpmEarly = earlyPull.reduce((acc, s) => acc + s.engineRpm, 0) / earlyPull.length;
    expect(avgRpmLate).toBeGreaterThan(avgRpmEarly + 200);
    expect(runShiftLate.summary.time0To80KmhS!).toBeLessThan(runShiftEarly.summary.time0To80KmhS!);
  });

  it('sustains >= 45 km/h on 74t Nordic Timber +4.5% climb with HD-16 and beats HD-13 by > 10 km/h', () => {
    expect(runTimber74Hd16.completed).toBe(true);
    expect(runTimber74Hd13.completed).toBe(true);
    expect(runTimber74Hd16.summary.minClimbSpeedMs).not.toBeNull();
    expect(runTimber74Hd13.summary.minClimbSpeedMs).not.toBeNull();

    const climb16Kmh = (runTimber74Hd16.summary.minClimbSpeedMs ?? 0) * 3.6;
    const climb13Kmh = (runTimber74Hd13.summary.minClimbSpeedMs ?? 0) * 3.6;
    expect(climb16Kmh).toBeGreaterThan(44.5);
    expect(climb16Kmh).toBeGreaterThan(climb13Kmh + 10);
  });

  it('prevents Alpine brake fade with VEB+ ON, triggers critical fade (> 450 C) with VEB OFF, and strictly separates active VEB from passive retarding', () => {
    expect(runAlpine64VebOn.completed).toBe(true);
    expect(runAlpine64VebOff.completed).toBe(true);

    const peakOnC = runAlpine64VebOn.summary.peakServiceBrakeTempK - 273.15;
    const peakOffC = runAlpine64VebOff.summary.peakServiceBrakeTempK - 273.15;

    // VEB+ ON prevents fade and achieves >= 55% active VEB share
    expect(peakOnC).toBeLessThan(350);
    expect(runAlpine64VebOn.brakeFadeOccurred).toBe(false);
    expect(runAlpine64VebOn.summary.vebBrakingShare).toBeGreaterThanOrEqual(0.55);
    expect(runAlpine64VebOn.summary.peakVebPowerW).toBeGreaterThan(250_000);
    expect(runAlpine64VebOn.samples.some((s) => s.activeVebPowerW > 200_000)).toBe(true);

    // VEB OFF triggers critical fade and reports strictly 0 active VEB power/work/share
    expect(peakOffC).toBeGreaterThan(450);
    expect(runAlpine64VebOff.brakeFadeOccurred).toBe(true);
    expect(peakOffC).toBeGreaterThan(peakOnC + 150);
    expect(runAlpine64VebOff.summary.peakVebPowerW).toBe(0);
    expect(runAlpine64VebOff.summary.vebBrakingShare).toBe(0);
    expect(runAlpine64VebOff.energySummary.vebRetardingWorkJ).toBe(0);
    expect(runAlpine64VebOff.energySummary.passiveEngineRetardingWorkJ).toBeGreaterThan(0);
    expect(runAlpine64VebOff.samples.every((s) => s.activeVebPowerW === 0)).toBe(true);
  });

  it('handles stop-and-go Regional Distribution with cold start (-15 C)', () => {
    expect(runRegionalColdHd9.completed).toBe(true);
    expect(runRegionalColdHd9.summary.shiftCount).toBeGreaterThan(15);
    expect(runRegionalColdHd9.samples[0]!.oilTempK).toBeCloseTo(258.15, 1);
    expect(
      runRegionalColdHd9.samples[runRegionalColdHd9.samples.length - 1]!.oilTempK,
    ).toBeGreaterThan(310);
  });

  it('terminates cleanly with stalledOnGrade for severely underpowered build on steep hill', () => {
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
      ...v74,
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
    expect(Number.isFinite(run.energySummary.roadEnergyClosureError)).toBe(true);
  });

  it('exports NaN-free CSV, schemaVersion 3 JSON with freightMetrics, peak-preserving persistable record, and shift-aware audio snapshots', () => {
    const csv = exportVehicleRunToCsv(runAlpine64VebOn);
    const lines = csv.trim().split('\n');
    expect(lines.length).toBe(runAlpine64VebOn.samples.length + 1);
    expect(lines[0]).toContain('brake_temp_C');
    expect(lines[0]).toContain('veb_pct');
    expect(csv).not.toContain('NaN');
    expect(csv).not.toContain('Infinity');

    const json = exportVehicleRunToJson(runEco40Hd13);
    expect(json).not.toContain('NaN');
    const parsed = JSON.parse(json) as {
      schemaVersion: number;
      samples: unknown[];
      freightMetrics: {
        payloadMassKg: number;
        co2GPerTonneKm: number;
        time0To50KmhS: number;
        time0To80KmhS: number;
        roadEnergyClosureError: number;
      };
    };
    expect(parsed.schemaVersion).toBe(3);
    expect(parsed.samples.length).toBe(runEco40Hd13.samples.length);
    expect(parsed.freightMetrics.payloadMassKg).toBeGreaterThan(24_000);
    expect(parsed.freightMetrics.co2GPerTonneKm).toBeGreaterThan(20);
    expect(parsed.freightMetrics.time0To50KmhS).toBeGreaterThan(10);
    expect(parsed.freightMetrics.time0To80KmhS).toBeGreaterThan(25);
    expect(parsed.freightMetrics.roadEnergyClosureError).toBeLessThan(0.02);

    // Downsample preserves endpoints and peak brake temp
    const persisted = createPersistableVehicleRun(runAlpine64VebOn, 180);
    expect(persisted.samples.length).toBeLessThanOrEqual(180);
    expect(persisted.originalSampleCount).toBe(runAlpine64VebOn.samples.length);
    const persistedPeakBrakeK = Math.max(...persisted.samples.map((s) => s.serviceBrakeTempK));
    const rawPeakBrakeK = Math.max(...runAlpine64VebOn.samples.map((s) => s.serviceBrakeTempK));
    expect(persistedPeakBrakeK).toBeCloseTo(rawPeakBrakeK, 6);

    // Shift-aware audio snapshot bridge passes isShifting, activeGear, aspiration, exhaustRestrictionFactor
    const geom = computeGeometry(hd16);
    const midSample = runAlpine64VebOn.samples[Math.floor(runAlpine64VebOn.samples.length / 2)]!;
    const snap = vehicleSampleToAudioSnapshot(midSample, hd16, geom);
    expect(snap.cylinders).toBe(6);
    expect(snap.rpm).toBeGreaterThan(500);
    expect(snap.activeGear).toBe(midSample.gear);
    expect(snap.isShifting).toBe(midSample.isShifting);
    expect(snap.aspiration).toBe(hd16.aspiration);
    expect(snap.exhaustRestrictionFactor).toBe(hd16.exhaustRestrictionFactor);

    const shiftingSample = runAlpine64VebOn.samples.find((s) => s.isShifting);
    if (shiftingSample) {
      const shiftSnap = vehicleSampleToAudioSnapshot(shiftingSample, hd16, geom);
      expect(shiftSnap.isShifting).toBe(true);
      expect(shiftSnap.activeGear).toBe(shiftingSample.gear);
    }

    expect(getTransmissionSpec('split16_range').gears).toBe(16);
  });

  it('generates distinct default runIds for different engines on the same route and weight', () => {
    const sharedCreatedAt = 1_700_000_000_000;
    const runA = runVehicleSimulation(hd13, v40, 'eu_highway_ecoloop', {
      createdAt: sharedCreatedAt,
      maxSimTimeS: 60,
      sampleIntervalS: 2.0,
    });
    const runB = runVehicleSimulation(hd16, v40, 'eu_highway_ecoloop', {
      createdAt: sharedCreatedAt,
      maxSimTimeS: 60,
      sampleIntervalS: 2.0,
    });

    expect(runA.id).not.toBe(runB.id);
    expect(runA.id).toContain(hd13.id);
    expect(runB.id).toContain(hd16.id);
    expect(runA.id).toContain(String(sharedCreatedAt));
    expect(runB.id).toContain(String(sharedCreatedAt));
  });
});
