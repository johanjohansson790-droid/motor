import { describe, expect, it } from 'vitest';
import {
  computeGeometry,
  createColdThermalState,
  createWarmThermalState,
  DEFAULT_AMBIENT,
  evaluateOperatingPoint,
  REFERENCE_ENGINES,
} from '../../src/sim';
import {
  computeDurabilitySensitivity,
  DURABILITY_DUTY_PROFILES,
  durabilityTestResultToDynoRun,
  exportDurabilityTestToCsv,
  exportDurabilityTestToJson,
  runDurabilityTest,
} from '../../src/sim/durability/durabilityTest';
import { simClient } from '../../src/sim/worker/simClient';
import {
  createFreshWearState,
  createWearAccumulator,
  evaluateInstantDamageRates,
  finalizeWearDelta,
  mergeWearDelta,
  overhaulWearState,
  recordWearStep,
  sanitizeWearState,
  stepComponentWear,
} from '../../src/sim/durability/wearModel';
import type { EngineConfig, OperatingPointResult, ThermalNodesState } from '../../src/sim/types';

function getPreset(id: string): EngineConfig {
  const found = REFERENCE_ENGINES.find((e) => e.id === id);
  if (!found) throw new Error(`Missing preset ${id}`);
  return found;
}

describe('Phase 4 Cumulative Component Wear, Fatigue & Accelerated Durability', () => {
  it('guarantees bit-exact determinism across repeated durability tests and wear steps', () => {
    const hd13 = getPreset('ref-hd13-i6');
    const runA = runDurabilityTest(hd13, {
      dutyProfile: 'hd_long_haul',
      targetHours: 10000,
    });
    const runB = runDurabilityTest(hd13, {
      dutyProfile: 'hd_long_haul',
      targetHours: 10000,
    });

    expect(runA).toEqual(runB);
    expect(runA.timeline.length).toBeGreaterThanOrEqual(120);
    expect(runA.timeline.length).toBeLessThanOrEqual(160);
    expect(Object.keys(DURABILITY_DUTY_PROFILES)).toEqual([
      'rated_continuous',
      'hd_long_haul',
      'thermal_shock',
      'peak_torque_lug',
    ]);

    // Step-level bit-exactness
    const geom = computeGeometry(hd13);
    const op = evaluateOperatingPoint(hd13, hd13.governedPeakPowerRpm, 1.0, DEFAULT_AMBIENT, geom);
    const thermal = createWarmThermalState(hd13, DEFAULT_AMBIENT);
    const stepA = stepComponentWear(createFreshWearState(), hd13, geom, op, thermal, 0.05, 1.0);
    const stepB = stepComponentWear(createFreshWearState(), hd13, geom, op, thermal, 0.05, 1.0);
    expect(stepA).toEqual(stepB);
  });

  it('calibrates stock HD-13 rated B10 within [12,000, 25,000] h and all stock presets > 10,000 h', () => {
    const hd13 = getPreset('ref-hd13-i6');
    const hd13Rated = runDurabilityTest(hd13, {
      dutyProfile: 'rated_continuous',
      targetHours: 10000,
    });

    expect(hd13Rated.projectedB10LifeHours).toBeGreaterThanOrEqual(12_000);
    expect(hd13Rated.projectedB10LifeHours).toBeLessThanOrEqual(25_000);
    expect(hd13Rated.survivedTarget).toBe(true);
    expect(hd13Rated.failedAtHours).toBeNull();
    expect(hd13Rated.firstFailure).toBeNull();
    expect(hd13Rated.projectedB10DistanceKm).toBe(0);
    expect(hd13Rated.dominantCause).toBe('cumulative_fatigue_eol');

    for (const preset of REFERENCE_ENGINES) {
      const res = runDurabilityTest(preset, {
        dutyProfile: 'rated_continuous',
        targetHours: 10000,
      });
      expect(
        res.projectedB10LifeHours,
        `${preset.id} rated B10 should exceed 10,000 h`,
      ).toBeGreaterThan(10_000);
      expect(res.survivedTarget, `${preset.id} should survive 10,000 h rated test`).toBe(true);
    }
  });

  it('produces longer B10 life under cruise / long-haul duty than 100% rated continuous load', () => {
    const hd13 = getPreset('ref-hd13-i6');
    const rated = runDurabilityTest(hd13, {
      dutyProfile: 'rated_continuous',
      targetHours: 10000,
    });
    const longHaul = runDurabilityTest(hd13, {
      dutyProfile: 'hd_long_haul',
      targetHours: 10000,
    });

    expect(longHaul.projectedB10LifeHours).toBeGreaterThan(rated.projectedB10LifeHours);
    expect(longHaul.projectedB10DistanceKm).toBeGreaterThan(1_000_000);

    // Direct operating point check: 65% cruise vs 100% rated
    const geom = computeGeometry(hd13);
    const thermal = createWarmThermalState(hd13, DEFAULT_AMBIENT);
    const opRated = evaluateOperatingPoint(hd13, 1700, 1.0, DEFAULT_AMBIENT, geom);
    const opCruise = evaluateOperatingPoint(hd13, 1224, 0.65, DEFAULT_AMBIENT, geom);
    const rRated = evaluateInstantDamageRates(hd13, geom, opRated, thermal);
    const rCruise = evaluateInstantDamageRates(hd13, geom, opCruise, thermal);
    expect(rCruise.instantB10LifeHours!).toBeGreaterThan(rRated.instantB10LifeHours! * 1.4);
  });

  it('triggers deterministic head gasket PCP blowout on an over-boosted aluminum build', () => {
    const hd13 = getPreset('ref-hd13-i6');
    const overboostedAl: EngineConfig = {
      ...hd13,
      id: 'test-overboost-al',
      blockMaterial: 'aluminum',
      headMaterial: 'aluminum',
      compressionRatio: 19.5,
      targetBoostPa: 3.3e5,
      maxFuelPerCycleKg: 420e-6,
      minLambda: 1.15,
    };

    const res = runDurabilityTest(overboostedAl, {
      dutyProfile: 'rated_continuous',
      targetHours: 100,
    });

    expect(res.survivedTarget).toBe(false);
    expect(res.failedAtHours).not.toBeNull();
    expect(res.failedAtHours!).toBeLessThan(10);
    expect(res.limitingComponent).toBe('headGasket');
    expect(res.firstFailure).not.toBeNull();
    expect(res.firstFailure!.component).toBe('headGasket');
    expect(res.firstFailure!.rootCause).toBe('head_gasket_pcp_blowout');
    expect(res.finalWear.hasFailed).toBe(true);
    expect(res.finalWear.status).toBe('failed');
  });

  it('triggers deterministic piston SI detonation failure under severe spark-ignition knock', () => {
    const hd9 = getPreset('ref-hd9-i6');
    const knockingSi: EngineConfig = {
      ...hd9,
      id: 'test-si-knock',
      fuelType: 'gasoline',
      compressionRatio: 12.0,
      targetBoostPa: 1.8e5,
      injectionTimingDegBTDC: 30,
      injectionPressurePa: 25e6,
      minLambda: 1.0,
      pistonMaterial: 'forged_aluminum',
    };

    const res = runDurabilityTest(knockingSi, {
      dutyProfile: 'rated_continuous',
      targetHours: 10,
    });

    expect(res.convergedPeakStress.maxKnockIndex).toBeGreaterThan(1.3);
    expect(res.survivedTarget).toBe(false);
    expect(res.failedAtHours!).toBeLessThan(5);
    expect(res.limitingComponent).toBe('pistons');
    expect(res.firstFailure!.component).toBe('pistons');
    expect(res.firstFailure!.rootCause).toBe('si_detonation');
  });

  it('triggers deterministic turbo failures for both compressor surge and rotor overspeed', () => {
    const hd13 = getPreset('ref-hd13-i6');
    const geom = computeGeometry(hd13);
    const thermal = createWarmThermalState(hd13, DEFAULT_AMBIENT);
    const baseOp = evaluateOperatingPoint(hd13, 1700, 1.0, DEFAULT_AMBIENT, geom);

    // 1. Continuous compressor surge
    const surgeOp: OperatingPointResult = {
      ...baseOp,
      rpm: 950,
      compressor: {
        ...baseOp.compressor,
        pressureRatio: 3.6,
        surgeMargin: -0.25,
        isSurge: true,
        isOverspeed: false,
      },
    };
    const surgeRates = evaluateInstantDamageRates(hd13, geom, surgeOp, thermal);
    expect(surgeRates.limitingComponent).toBe('turbo');
    expect(surgeRates.dominantCause).toBe('compressor_surge');
    expect(surgeRates.instantB10LifeHours!).toBeLessThan(5);

    // 2. Turbocharger overspeed (112% max rotor speed)
    const overspeedOp: OperatingPointResult = {
      ...baseOp,
      compressor: {
        ...baseOp.compressor,
        turboSpeedRpm: baseOp.compressor.maxTurboSpeedRpm * 1.12,
        isOverspeed: true,
        isSurge: false,
      },
    };
    const overspeedRates = evaluateInstantDamageRates(hd13, geom, overspeedOp, thermal);
    expect(overspeedRates.limitingComponent).toBe('turbo');
    expect(overspeedRates.dominantCause).toBe('turbo_overspeed');
    expect(overspeedRates.instantB10LifeHours!).toBeLessThan(50);
  });

  it('penalizes cold WOT abuse vs gentle cold idle (> 5x bearing wear rate at -15 C)', () => {
    const hd13 = getPreset('ref-hd13-i6');
    const geom = computeGeometry(hd13);
    const arcticAmbient = { pressurePa: 101_325, temperatureK: 258.15 }; // -15 C
    const coldThermal = createColdThermalState(hd13, arcticAmbient);

    const coldIdleOp = evaluateOperatingPoint(hd13, 700, 0.16, arcticAmbient, geom, {
      oilViscosityFmepFactor: coldThermal.oilViscosityFmepFactor,
      thermalNodes: coldThermal,
    });
    const coldWotOp = evaluateOperatingPoint(hd13, 1700, 1.0, arcticAmbient, geom, {
      oilViscosityFmepFactor: coldThermal.oilViscosityFmepFactor,
      thermalNodes: coldThermal,
    });

    const idleRates = evaluateInstantDamageRates(hd13, geom, coldIdleOp, coldThermal);
    const wotRates = evaluateInstantDamageRates(hd13, geom, coldWotOp, coldThermal);

    expect(wotRates.bearingRatePerS / idleRates.bearingRatePerS).toBeGreaterThan(5);
    expect(wotRates.limitingComponent).toBe('bearings');
    expect(wotRates.dominantCause).toBe('cold_oil_high_load');
    expect(idleRates.instantB10LifeHours!).toBeGreaterThan(20_000);
    expect(wotRates.instantB10LifeHours!).toBeLessThan(4_000);
  });

  it('triggers deterministic valvetrain overspeed failure above redline RPM', () => {
    const hd13 = getPreset('ref-hd13-i6');
    const geom = computeGeometry(hd13);
    const thermal = createWarmThermalState(hd13, DEFAULT_AMBIENT);
    const overRevRpm = 2450; // +16.7% above 2100 redline
    const overRevOp = evaluateOperatingPoint(hd13, overRevRpm, 0.0, DEFAULT_AMBIENT, geom);

    const rates = evaluateInstantDamageRates(hd13, geom, overRevOp, thermal);
    expect(rates.limitingComponent).toBe('valvetrain');
    expect(rates.dominantCause).toBe('valvetrain_rpm_overspeed');
    expect(rates.instantB10LifeS!).toBeLessThan(120);

    // Stepping 60 seconds at 2450 rpm crosses D = 1.0 deterministically
    let state = createFreshWearState();
    let failedEvent = null;
    for (let i = 0; i < 1200; i++) {
      const step = stepComponentWear(state, hd13, geom, overRevOp, thermal, 0.05, 0);
      state = step.next;
      if (step.newFailures.length > 0 && !failedEvent) {
        failedEvent = step.newFailures[0]!;
      }
    }
    expect(state.hasFailed).toBe(true);
    expect(failedEvent).not.toBeNull();
    expect(failedEvent!.component).toBe('valvetrain');
    expect(failedEvent!.rootCause).toBe('valvetrain_rpm_overspeed');
  });

  it('triggers coolant overheat warp on head gasket and shows aluminum head warps faster than CGI', () => {
    const hd13 = getPreset('ref-hd13-i6');
    const alHead: EngineConfig = { ...hd13, id: 'hd13-al-head', headMaterial: 'aluminum' };
    const geom = computeGeometry(hd13);
    const op = evaluateOperatingPoint(hd13, 1400, 0.75, DEFAULT_AMBIENT, geom);
    const baseThermal = createWarmThermalState(hd13, DEFAULT_AMBIENT);
    const overheatedThermal: ThermalNodesState = {
      ...baseThermal,
      coolantTempK: 395.15, // 122 C
      headTempK: 438.15,
      blockTempK: 395.15,
      oilTempK: 418.15, // 145 C
      oilPressurePa: 2.1e5,
    };

    const cgiRates = evaluateInstantDamageRates(hd13, geom, op, overheatedThermal);
    const alRates = evaluateInstantDamageRates(alHead, geom, op, overheatedThermal);

    expect(cgiRates.limitingComponent).toBe('headGasket');
    expect(cgiRates.dominantCause).toBe('coolant_overheat_warp');
    expect(alRates.limitingComponent).toBe('headGasket');
    expect(alRates.dominantCause).toBe('coolant_overheat_warp');
    expect(alRates.headGasketRatePerS).toBeGreaterThan(cgiRates.headGasketRatePerS * 1.8);
    expect(alRates.instantB10LifeHours!).toBeLessThan(25);
  });

  it('strictly excludes turbocharger damage on naturally aspirated engines', () => {
    const hd9 = getPreset('ref-hd9-i6');
    const naEngine: EngineConfig = {
      ...hd9,
      id: 'test-na-i6',
      aspiration: 'naturally_aspirated',
      targetBoostPa: 0,
    };
    const geom = computeGeometry(naEngine);
    const op = evaluateOperatingPoint(naEngine, naEngine.governedPeakPowerRpm, 1.0, DEFAULT_AMBIENT, geom);
    const thermal = createWarmThermalState(naEngine, DEFAULT_AMBIENT);

    const rates = evaluateInstantDamageRates(naEngine, geom, op, thermal);
    expect(rates.turboRatePerS).toBe(0);
    expect(rates.limitingComponent).not.toBe('turbo');

    const dur = runDurabilityTest(naEngine, {
      dutyProfile: 'rated_continuous',
      targetHours: 1000,
    });
    expect(dur.averageRatesPerS.turbo).toBe(0);
    expect(dur.componentB10Hours.turbo).toBeNull();
    expect(dur.finalWear.turboOverspeedDamageRatio).toBe(0);
    expect(dur.limitingComponent).not.toBe('turbo');
  });

  it('sanitizes legacy 5-field wear states, accumulates deltas, and overhauls cleanly preserving lifetime totals', () => {
    // Legacy Phase 1-3 5-field object with out-of-range / NaN fields
    const legacy = sanitizeWearState({
      bearingFatigueRatio: 0.35,
      pistonThermalFatigueRatio: Number.NaN,
      headGasketStressRatio: 1.4,
      turboOverspeedDamageRatio: -0.2,
      valvetrainOverspeedRatio: 0.1,
    });
    expect(legacy.bearingFatigueRatio).toBeCloseTo(0.35, 8);
    expect(legacy.pistonThermalFatigueRatio).toBe(0);
    expect(legacy.headGasketStressRatio).toBe(1);
    expect(legacy.turboOverspeedDamageRatio).toBe(0);
    expect(legacy.valvetrainOverspeedRatio).toBeCloseTo(0.1, 8);
    expect(legacy.hasFailed).toBe(true);
    expect(legacy.status).toBe('failed');
    expect(legacy.overallHealthRatio).toBe(0);

    // Accumulator + merge + overhaul
    const hd13 = getPreset('ref-hd13-i6');
    const geom = computeGeometry(hd13);
    const op = evaluateOperatingPoint(hd13, 1700, 1.0, DEFAULT_AMBIENT, geom);
    const thermal = createWarmThermalState(hd13, DEFAULT_AMBIENT);

    const acc = createWearAccumulator();
    for (let i = 0; i < 200; i++) {
      recordWearStep(acc, hd13, geom, op, thermal, 0.05, 1.04);
    }
    const delta = finalizeWearDelta(acc);
    expect(delta.deltaOperatingTimeS).toBeCloseTo(10, 6);
    expect(delta.deltaDistanceM).toBeCloseTo(208, 6);
    expect(delta.runProjectedB10LifeHours).not.toBeNull();

    const merged = mergeWearDelta(createFreshWearState(), delta);
    expect(merged.operatingTimeS).toBeCloseTo(10, 6);
    expect(merged.accumulatedDistanceM).toBeCloseTo(208, 6);
    expect(merged.lifetimeOperatingTimeS).toBeCloseTo(10, 6);
    expect(merged.lifetimeDistanceM).toBeCloseTo(208, 6);

    // Simulate failed state then overhaul
    const damaged: typeof merged = {
      ...merged,
      headGasketStressRatio: 1.0,
      hasFailed: true,
      status: 'failed',
      overallHealthRatio: 0,
    };
    const overhauled = overhaulWearState(damaged);
    expect(overhauled.bearingFatigueRatio).toBe(0);
    expect(overhauled.pistonThermalFatigueRatio).toBe(0);
    expect(overhauled.headGasketStressRatio).toBe(0);
    expect(overhauled.turboOverspeedDamageRatio).toBe(0);
    expect(overhauled.valvetrainOverspeedRatio).toBe(0);
    expect(overhauled.operatingTimeS).toBe(0);
    expect(overhauled.operatingHours).toBe(0);
    expect(overhauled.accumulatedDistanceM).toBe(0);
    expect(overhauled.accumulatedDistanceKm).toBe(0);
    expect(overhauled.hasFailed).toBe(false);
    expect(overhauled.status).toBe('healthy');
    expect(overhauled.overallHealthRatio).toBe(1);
    expect(overhauled.failureEvents).toHaveLength(0);
    expect(overhauled.overhaulCount).toBe(1);
    expect(overhauled.lifetimeOperatingTimeS).toBeCloseTo(10, 6);
    expect(overhauled.lifetimeDistanceM).toBeCloseTo(208, 6);
  });

  it('exports NaN-free CSV, schemaVersion 2 JSON, and valid DynoTestRun from DurabilityTestResult', () => {
    const hd13 = getPreset('ref-hd13-i6');
    const result = runDurabilityTest(hd13, {
      dutyProfile: 'hd_long_haul',
      targetHours: 10000,
      createdAt: 1_700_000_000_000,
    });

    // CSV export
    const csv = exportDurabilityTestToCsv(result);
    const lines = csv.trim().split('\n');
    expect(lines.length).toBe(result.timeline.length + 1);
    expect(lines[0]).toBe(
      'hours,distance_km,duty_profile,target_hours,bearing_wear_pct,piston_wear_pct,head_gasket_wear_pct,turbo_wear_pct,valvetrain_wear_pct,overall_health_pct,projected_b10_h,limiting_component,dominant_cause,survived_target',
    );
    expect(csv).not.toContain('NaN');
    expect(csv).not.toContain('Infinity');

    // JSON export
    const json = exportDurabilityTestToJson(result);
    expect(json).not.toContain('NaN');
    expect(json).not.toContain('Infinity');
    const parsed = JSON.parse(json) as {
      schemaVersion: number;
      mode: string;
      simulator: string;
      targetHours: number;
      timeline: unknown[];
    };
    expect(parsed.schemaVersion).toBe(2);
    expect(parsed.mode).toBe('durability_test');
    expect(parsed.simulator).toBe('Engine Works Level 2 Durability');
    expect(parsed.targetHours).toBe(10000);
    expect(parsed.timeline.length).toBe(result.timeline.length);

    // DynoTestRun mapping (survived case)
    const dynoRun = durabilityTestResultToDynoRun(result);
    expect(dynoRun.id).toBe(result.id);
    expect(dynoRun.engineId).toBe(result.engineId);
    expect(dynoRun.engineName).toBe(result.engineName);
    expect(dynoRun.mode).toBe('durability_test');
    expect(dynoRun.createdAt).toBe(result.createdAt);
    expect(dynoRun.dtS).toBe(0.05);
    expect(dynoRun.durationS).toBe(10000 * 3600);
    expect(dynoRun.ambient).toEqual(result.ambient);
    expect(dynoRun.samples).toEqual([]);
    expect(dynoRun.durabilityResult).toBe(result);
    expect(dynoRun.summary.maxCylinderPressurePa).toBe(
      result.convergedPeakStress.peakCylinderPressurePa,
    );
    expect(dynoRun.summary.maxCoolantTempK).toBe(result.convergedPeakStress.maxCoolantTempK);
    expect(dynoRun.summary.maxOilTempK).toBe(result.convergedPeakStress.maxOilTempK);
    expect(dynoRun.summary.maxExhaustTempK).toBe(result.convergedPeakStress.maxExhaustTempK);
    expect(dynoRun.summary.maxPistonTempK).toBe(result.convergedPeakStress.maxPistonTempK);
    expect(dynoRun.summary.overallStatus).toBe('ok');

    // DynoTestRun mapping (failed case -> overallStatus: 'critical')
    const failedResult = { ...result, survivedTarget: false };
    const failedRun = durabilityTestResultToDynoRun(failedResult);
    expect(failedRun.summary.overallStatus).toBe('critical');
  });

  it('applies Coffin-Manson low-cycle thermal fatigue (LCF) on thermal_shock punishing aluminum-head bimetallic swings > CGI', () => {
    const hd13Cgi = getPreset('ref-hd13-i6');
    const hd13AlHead: EngineConfig = {
      ...hd13Cgi,
      id: 'hd13-al-head-lcf',
      headMaterial: 'aluminum',
    };

    const cgiShock = runDurabilityTest(hd13Cgi, {
      dutyProfile: 'thermal_shock',
      targetHours: 10000,
    });
    const alShock = runDurabilityTest(hd13AlHead, {
      dutyProfile: 'thermal_shock',
      targetHours: 10000,
    });

    expect(cgiShock.lcfDamageRatesPerS).toBeDefined();
    expect(alShock.lcfDamageRatesPerS).toBeDefined();
    expect(cgiShock.lcfDamageRatesPerS!.headGasket).toBeGreaterThan(0);
    expect(alShock.lcfDamageRatesPerS!.headGasket).toBeGreaterThan(
      cgiShock.lcfDamageRatesPerS!.headGasket * 3.0,
    );
    expect(alShock.projectedB10LifeHours).toBeLessThan(cgiShock.projectedB10LifeHours * 0.5);
  });

  it('couples rodRatioLambda skirt wear and V-bank shared-journal bearing factor (1.06)', () => {
    const hd13 = getPreset('ref-hd13-i6');
    const thermal = createWarmThermalState(hd13, DEFAULT_AMBIENT);

    // Shorter connecting rod (higher lambda) raises piston skirt wear rate
    const shortRodCfg: EngineConfig = { ...hd13, conRodLengthM: hd13.strokeM * 1.48 };
    const longRodCfg: EngineConfig = { ...hd13, conRodLengthM: hd13.strokeM * 2.30 };
    const gShort = computeGeometry(shortRodCfg);
    const gLong = computeGeometry(longRodCfg);
    const op = evaluateOperatingPoint(hd13, 1700, 1.0, DEFAULT_AMBIENT);
    const rShort = evaluateInstantDamageRates(shortRodCfg, gShort, op, thermal);
    const rLong = evaluateInstantDamageRates(longRodCfg, gLong, op, thermal);
    expect(rShort.pistonRatePerS).toBeGreaterThan(rLong.pistonRatePerS * 1.1);

    // V-bank shared crankpin journal raises bearing fatigue rate by 1.06x vs inline at identical op
    const v6Cfg: EngineConfig = { ...hd13, layout: 'V6', cylinders: 6, bankAngleDeg: 60 };
    const rI6 = evaluateInstantDamageRates(hd13, computeGeometry(hd13), op, thermal);
    const rV6 = evaluateInstantDamageRates(v6Cfg, computeGeometry(v6Cfg), op, thermal);
    expect(rV6.bearingRatePerS / rI6.bearingRatePerS).toBeCloseTo(1.06, 4);
  });

  it('ranks single-parameter B10 upgrades deterministically via computeDurabilitySensitivity and simClient async worker fallback', async () => {
    const hd13 = getPreset('ref-hd13-i6');
    const overboostedAl: EngineConfig = {
      ...hd13,
      id: 'sens-overboost-al',
      blockMaterial: 'aluminum',
      headMaterial: 'aluminum',
      compressionRatio: 19.5,
      targetBoostPa: 3.3e5,
      maxFuelPerCycleKg: 420e-6,
      minLambda: 1.15,
    };

    const sensA = computeDurabilitySensitivity(overboostedAl, 'rated_continuous');
    const sensB = computeDurabilitySensitivity(overboostedAl, 'rated_continuous');

    expect(sensA).toEqual(sensB);
    expect(sensA).toHaveLength(8);
    // On an over-boosted aluminum build, upgrading block/head to CGI must rank #1 with massive B10 gain
    expect(sensA[0]!.actionId).toBe('upgrade_cgi_block_head');
    expect(sensA[0]!.applicable).toBe(true);
    expect(sensA[0]!.deltaB10Hours).toBeGreaterThan(200);
    expect(sensA[0]!.deltaB10Pct).toBeGreaterThan(500);
    expect(Number.isFinite(sensA[0]!.deltaPowerPct)).toBe(true);
    expect(Number.isFinite(sensA[0]!.deltaBsfcPct)).toBe(true);
    expect(Number.isFinite(sensA[0]!.deltaCostEur)).toBe(true);

    // Async simClient dynamic-import fallback matches synchronous computation identically
    const asyncSens = await simClient.computeDurabilitySensitivityAsync(
      overboostedAl,
      'rated_continuous',
      undefined,
      'durability-sensitivity-test',
    );
    expect(asyncSens).toEqual(sensA);
  });
});
