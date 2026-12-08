import { computeGeometry, sanitizeEngineConfig } from '../design/geometry';
import {
  createWearAccumulator,
  finalizeWearDelta,
  recordWearStep,
} from '../durability/wearModel';
import { evaluateEcuMapSetpoints } from '../ecu/ecuMaps';
import {
  createColdThermalState,
  createWarmThermalState,
  stepThermalState,
} from '../thermal/thermalModel';
import { DEFAULT_AMBIENT, evaluateOperatingPoint } from '../thermodynamics/cycleModel';
import {
  createInitialTurboDynamicState,
  stepTurboDynamicState,
} from '../turbo/compressorMap';
import type {
  AmbientConditions,
  DynoSweepResult,
  DynoTestMode,
  DynoTestRun,
  DynoTimeSeriesSample,
  EngineConfig,
  LimitSeverity,
  OperatingPointResult,
} from '../types';

/**
 * Deterministic Full-Throttle (WOT) Dynamometer Sweep across the full RPM band.
 * Completely independent of UI framerate or wall-clock time.
 */
export function runWotSweep(
  rawConfig: EngineConfig,
  ambient: AmbientConditions = DEFAULT_AMBIENT,
  stepRpm = 50,
): DynoSweepResult {
  const config = sanitizeEngineConfig(rawConfig);
  const geometry = computeGeometry(config);
  const safeStep = Math.max(10, Math.min(200, Math.round(stepRpm)));

  const points: OperatingPointResult[] = [];
  const startRpm = Math.round(config.idleRpm);
  const endRpm = Math.round(config.redlineRpm);

  for (let rpm = startRpm; rpm <= endRpm; rpm += safeStep) {
    points.push(evaluateOperatingPoint(config, rpm, 1.0, ambient, geometry));
  }
  if (points.length === 0 || points[points.length - 1]!.rpm < endRpm) {
    points.push(evaluateOperatingPoint(config, endRpm, 1.0, ambient, geometry));
  }

  let peakPowerPoint = points[0]!;
  let peakTorquePoint = points[0]!;
  let bestBsfcPoint: OperatingPointResult | null = null;
  let maxPeakCylinderPressurePa = 0;
  let maxMeanPistonSpeedMs = 0;
  let maxExhaustTempK = 0;
  let maxKnockIndex = 0;
  let hasCompressorSurge = false;
  let hasCompressorChoke = false;
  let hasTurboOverspeed = false;
  let overallStatus: LimitSeverity = 'ok';

  for (const pt of points) {
    if (pt.brakePowerW > peakPowerPoint.brakePowerW) peakPowerPoint = pt;
    if (pt.torqueNm > peakTorquePoint.torqueNm) peakTorquePoint = pt;
    if (
      pt.bsfcKgPerJ !== null &&
      (bestBsfcPoint === null || pt.bsfcKgPerJ < bestBsfcPoint.bsfcKgPerJ!)
    ) {
      bestBsfcPoint = pt;
    }
    if (pt.peakCylinderPressurePa > maxPeakCylinderPressurePa) {
      maxPeakCylinderPressurePa = pt.peakCylinderPressurePa;
    }
    if (pt.meanPistonSpeedMs > maxMeanPistonSpeedMs) {
      maxMeanPistonSpeedMs = pt.meanPistonSpeedMs;
    }
    if (pt.exhaustTempK > maxExhaustTempK) {
      maxExhaustTempK = pt.exhaustTempK;
    }
    if (pt.knockIndex > maxKnockIndex) {
      maxKnockIndex = pt.knockIndex;
    }
    if (pt.compressor.isSurge) hasCompressorSurge = true;
    if (pt.compressor.isChoke) hasCompressorChoke = true;
    if (pt.compressor.isOverspeed) hasTurboOverspeed = true;

    if (pt.overallStatus === 'critical') {
      overallStatus = 'critical';
    } else if (pt.overallStatus === 'warning' && overallStatus !== 'critical') {
      overallStatus = 'warning';
    }
  }

  const plateauThreshold = peakTorquePoint.torqueNm * 0.95;
  let bestSpan = 0;
  let spanStart: number | null = null;
  for (const pt of points) {
    if (pt.torqueNm >= plateauThreshold && pt.torqueNm > 0) {
      if (spanStart === null) spanStart = pt.rpm;
      bestSpan = Math.max(bestSpan, pt.rpm - spanStart);
    } else {
      spanStart = null;
    }
  }

  const fallbackBsfc = bestBsfcPoint ?? peakPowerPoint;

  return {
    engineId: config.id,
    engineName: config.name,
    ambient,
    geometry,
    points,
    peakPower: {
      powerW: peakPowerPoint.brakePowerW,
      rpm: peakPowerPoint.rpm,
      torqueNm: peakPowerPoint.torqueNm,
      bmepPa: peakPowerPoint.bmepPa,
    },
    peakTorque: {
      torqueNm: peakTorquePoint.torqueNm,
      rpm: peakTorquePoint.rpm,
      powerW: peakTorquePoint.brakePowerW,
      bmepPa: peakTorquePoint.bmepPa,
    },
    bestBsfc: {
      bsfcKgPerJ: fallbackBsfc.bsfcKgPerJ ?? 0,
      rpm: fallbackBsfc.rpm,
      brakeThermalEfficiency: fallbackBsfc.brakeThermalEfficiency,
      powerW: fallbackBsfc.brakePowerW,
    },
    torquePlateauSpanRpm: bestSpan,
    maxPeakCylinderPressurePa,
    maxMeanPistonSpeedMs,
    maxExhaustTempK,
    maxKnockIndex,
    hasCompressorSurge,
    hasCompressorChoke,
    hasTurboOverspeed,
    overallStatus,
  };
}

export interface DynoRunOptions {
  mode: DynoTestMode;
  ambient?: AmbientConditions;
  /** Fixed simulation timestep in seconds (default 0.01 s = 100 Hz). */
  dtS?: number;
  /** Test duration in seconds (default depends on mode). */
  durationS?: number;
  /** Sample recording interval in seconds (default 0.1 s). */
  sampleIntervalS?: number;
  /** Target RPM for steady-state / step-load / transient / constant-torque / constant-power. */
  targetRpm?: number;
  /** Throttle setting (0..1) for steady-state. */
  throttle?: number;
  /** Target dyno load torque (Nm) for constant-torque mode. */
  targetTorqueNm?: number;
  /** Target dyno load power (W) for constant-power mode. */
  targetPowerW?: number;
  /** Optional deterministic timestamp override (for bit-exact tests). */
  createdAt?: number;
  /** Optional deterministic run ID override. */
  runId?: string;
}

/**
 * Deterministic Fixed-Timestep Level 2 Dynamic Dynamometer Test Runner.
 *
 * Integrates simultaneously at fixed dt (100 Hz default):
 * 1. Crankshaft rotational dynamics: J_eng * d(omega)/dt = T_eng - T_dyno
 * 2. Level 2 Turbocharger shaft inertia & intake plenum filling:
 *    J_tc * d(omega_tc)/dt = eta_m * M_turb - M_comp - B * omega_tc
 * 3. 8-Node coupled thermal network (piston, head, block, coolant, oil, exhaust, turbo, charge air)
 *    with cold-oil viscosity FMEP and ECU thermal derating.
 *
 * 100% deterministic and completely independent of UI framerate or sampling interval.
 */
export function runDynamometerTest(
  rawConfig: EngineConfig,
  options: DynoRunOptions,
): DynoTestRun {
  const config = sanitizeEngineConfig(rawConfig);
  const geometry = computeGeometry(config);

  // Cold start defaults to -15 C test cell if ambient was not explicitly set colder
  const ambient: AmbientConditions =
    options.mode === 'cold_start' && !options.ambient
      ? { pressurePa: 101_325, temperatureK: 258.15 } // -15 C Nordic winter cold-soak
      : options.ambient ?? DEFAULT_AMBIENT;

  const dtS = Math.max(0.002, Math.min(0.05, options.dtS ?? 0.01));
  const durationS =
    options.durationS ??
    (options.mode === 'wot_sweep'
      ? 14
      : options.mode === 'step_load'
        ? 18
        : options.mode === 'transient_tip_in'
          ? 8
          : options.mode === 'cold_start'
            ? 24
            : options.mode === 'endurance_full_load' || options.mode === 'durability_test'
              ? 30
              : 12);

  const sampleIntervalS = Math.max(dtS, options.sampleIntervalS ?? 0.1);
  const sampleEverySteps = Math.max(1, Math.round(sampleIntervalS / dtS));
  const totalSteps = Math.max(1, Math.round(durationS / dtS));

  const targetRpm = Math.max(
    config.idleRpm,
    Math.min(
      config.redlineRpm,
      options.targetRpm ??
        Math.round((config.idleRpm + config.governedPeakPowerRpm) * 0.58),
    ),
  );

  // Initial speed depends on test mode
  const initialRpm =
    options.mode === 'wot_sweep' || options.mode === 'cold_start' || options.mode === 'warm_start'
      ? config.idleRpm
      : options.mode === 'engine_brake'
        ? config.redlineRpm
        : targetRpm;

  let omega = (initialRpm * 2 * Math.PI) / 60;
  let thermal =
    options.mode === 'cold_start'
      ? createColdThermalState(config, ambient)
      : createWarmThermalState(config, ambient);

  // Level 2 dynamic turbo initial state
  const useDynamicTurbo = config.aspiration !== 'naturally_aspirated';
  const initialBoostPa =
    options.mode === 'transient_tip_in'
      ? config.targetBoostPa * 0.14
      : options.mode === 'steady_state' ||
          options.mode === 'endurance_full_load' ||
          options.mode === 'durability_test'
        ? config.targetBoostPa * Math.pow(options.throttle ?? 0.9, 1.3)
        : 0;

  let turboDyn = createInitialTurboDynamicState(
    config,
    geometry,
    ambient,
    initialBoostPa,
  );

  const samples: DynoTimeSeriesSample[] = [];
  const wearAcc = createWearAccumulator();
  let dynoIntegral = 0;

  const omegaIdle = (config.idleRpm * 2 * Math.PI) / 60;
  const omegaRedline = (config.redlineRpm * 2 * Math.PI) / 60;
  const sweepRampTimeS = Math.max(4, durationS - 1.5);

  let peakPowerW = -Infinity;
  let peakPowerRpm = config.idleRpm;
  let peakTorqueNm = -Infinity;
  let peakTorqueRpm = config.idleRpm;
  let minBsfcKgPerJ: number | null = null;
  let maxCoolantTempK = 0;
  let maxOilTempK = 0;
  let maxExhaustTempK = 0;
  let maxPistonTempK = 0;
  let maxTurboHousingTempK = 0;
  let maxCylinderPressurePa = 0;
  let maxTurboSpeedRpm = 0;
  let peakBrakingPowerW: number | null = null;
  let surgeEvents = 0;
  let chokeEvents = 0;
  let overallStatus: LimitSeverity = 'ok';

  // Transient tip-in boost rise tracking (step occurs at t = 1.0 s)
  const tipInTimeS = 1.0;
  let tipInStartBoostPa: number | null = null;
  let tipInPeakBoostPa = 0;
  const tipInBoostTrace: Array<{ t: number; boostPa: number }> = [];

  for (let step = 0; step <= totalSteps; step++) {
    const t = step * dtS;
    const currentRpm = (omega * 60) / (2 * Math.PI);

    let throttle = 1.0;
    let absorberTorqueNm = 0;
    let speedHoldTargetOmega: number | null = null;
    let engineBrakeActive = false;

    if (options.mode === 'wot_sweep') {
      throttle = t < 0.4 ? 0.4 + 1.5 * t : 1.0;
      const rampFrac = Math.min(1, Math.max(0, (t - 0.5) / sweepRampTimeS));
      speedHoldTargetOmega = omegaIdle + (omegaRedline - omegaIdle) * rampFrac;
    } else if (options.mode === 'steady_state') {
      throttle = Math.min(1, Math.max(0, options.throttle ?? 0.8));
      speedHoldTargetOmega = (targetRpm * 2 * Math.PI) / 60;
    } else if (options.mode === 'step_load') {
      const phase = Math.min(3, Math.floor((t / durationS) * 4));
      throttle = [0.25, 0.5, 0.75, 1.0][phase]!;
      speedHoldTargetOmega = (targetRpm * 2 * Math.PI) / 60;
    } else if (options.mode === 'constant_torque') {
      const desiredTorque = Math.max(0, options.targetTorqueNm ?? 1500);
      const wotOp = evaluateOperatingPoint(config, currentRpm, 1.0, ambient, geometry);
      throttle =
        wotOp.torqueNm > 10
          ? Math.min(1, Math.max(0.08, desiredTorque / wotOp.torqueNm))
          : 1.0;
      absorberTorqueNm = desiredTorque;
    } else if (options.mode === 'constant_power') {
      const desiredPowerW = Math.max(10_000, options.targetPowerW ?? 250_000);
      const requiredTorque = desiredPowerW / Math.max(30, omega);
      const wotOp = evaluateOperatingPoint(config, currentRpm, 1.0, ambient, geometry);
      throttle =
        wotOp.torqueNm > 10
          ? Math.min(1, Math.max(0.08, requiredTorque / wotOp.torqueNm))
          : 1.0;
      absorberTorqueNm = requiredTorque;
    } else if (options.mode === 'transient_tip_in') {
      // Hold steady light cruise (20% throttle) for 1.0 s, then snap to 100% WOT at fixed RPM to measure turbo lag!
      throttle = t < tipInTimeS ? 0.2 : 1.0;
      speedHoldTargetOmega = (targetRpm * 2 * Math.PI) / 60;
    } else if (options.mode === 'cold_start') {
      // Cold idle warm-up (0..6 s), then gentle medium load (55% throttle @ 1150 rpm) to observe oil viscosity drop & warm-up
      throttle = t < 6 ? 0.16 : 0.55;
      const coldTargetRpm = t < 6 ? config.idleRpm + 100 : Math.min(config.redlineRpm - 300, 1200);
      speedHoldTargetOmega = (coldTargetRpm * 2 * Math.PI) / 60;
    } else if (options.mode === 'warm_start') {
      // Warm idle stability check (0..3 s) -> rapid blip to 75% load
      throttle = t < 3 ? 0.14 : 0.75;
      const warmTargetRpm = t < 3 ? config.idleRpm : targetRpm;
      speedHoldTargetOmega = (warmTargetRpm * 2 * Math.PI) / 60;
    } else if (options.mode === 'endurance_full_load' || options.mode === 'durability_test') {
      // Sustained 100% WOT full-load thermal soak at rated power speed
      throttle = 1.0;
      speedHoldTargetOmega = (config.governedPeakPowerRpm * 2 * Math.PI) / 60;
    } else if (options.mode === 'engine_brake') {
      // Zero-fuel motored coast-down sweep from redline down to idle with engine brake active!
      throttle = 0;
      engineBrakeActive = true;
      const rampFrac = Math.min(1, Math.max(0, t / Math.max(2, durationS)));
      speedHoldTargetOmega = omegaRedline - (omegaRedline - omegaIdle) * rampFrac;
    }

    const dynamicTurboRpm = (turboDyn.turboOmegaRadS * 60) / (2 * Math.PI);
    const op = evaluateOperatingPoint(config, currentRpm, throttle, ambient, geometry, {
      dynamicIntakePressurePa: useDynamicTurbo ? turboDyn.intakePressurePa : undefined,
      dynamicTurboSpeedRpm: useDynamicTurbo ? dynamicTurboRpm : undefined,
      oilViscosityFmepFactor: thermal.oilViscosityFmepFactor,
      thermalNodes: thermal,
      engineBrakeActive,
    });

    if (speedHoldTargetOmega !== null) {
      const omegaErr = omega - speedHoldTargetOmega;
      dynoIntegral = Math.max(-500, Math.min(500, dynoIntegral + omegaErr * dtS));
      absorberTorqueNm = Math.max(
        -2200,
        op.torqueNm + 120 * omegaErr + 40 * dynoIntegral,
      );
    }

    // Track transient boost rise
    if (options.mode === 'transient_tip_in') {
      if (t >= tipInTimeS - 0.02 && tipInStartBoostPa === null) {
        tipInStartBoostPa = op.boostGaugePa;
      }
      if (t >= tipInTimeS) {
        if (op.boostGaugePa > tipInPeakBoostPa) tipInPeakBoostPa = op.boostGaugePa;
        tipInBoostTrace.push({ t: t - tipInTimeS, boostPa: op.boostGaugePa });
      }
    }

    // Track summary peaks
    if (op.brakePowerW > peakPowerW) {
      peakPowerW = op.brakePowerW;
      peakPowerRpm = op.rpm;
    }
    if (op.torqueNm > peakTorqueNm) {
      peakTorqueNm = op.torqueNm;
      peakTorqueRpm = op.rpm;
    }
    if (op.brakePowerW < 0) {
      const magW = -op.brakePowerW;
      if (peakBrakingPowerW === null || magW > peakBrakingPowerW) {
        peakBrakingPowerW = magW;
      }
    }
    if (op.bsfcKgPerJ !== null && (minBsfcKgPerJ === null || op.bsfcKgPerJ < minBsfcKgPerJ)) {
      minBsfcKgPerJ = op.bsfcKgPerJ;
    }
    if (thermal.coolantTempK > maxCoolantTempK) maxCoolantTempK = thermal.coolantTempK;
    if (thermal.oilTempK > maxOilTempK) maxOilTempK = thermal.oilTempK;
    if (thermal.exhaustSystemTempK > maxExhaustTempK) maxExhaustTempK = thermal.exhaustSystemTempK;
    if (thermal.pistonTempK > maxPistonTempK) maxPistonTempK = thermal.pistonTempK;
    if (thermal.turboHousingTempK > maxTurboHousingTempK) {
      maxTurboHousingTempK = thermal.turboHousingTempK;
    }
    if (op.peakCylinderPressurePa > maxCylinderPressurePa) {
      maxCylinderPressurePa = op.peakCylinderPressurePa;
    }
    if (op.compressor.turboSpeedRpm > maxTurboSpeedRpm) {
      maxTurboSpeedRpm = op.compressor.turboSpeedRpm;
    }
    if (op.compressor.isSurge) surgeEvents++;
    if (op.compressor.isChoke) chokeEvents++;

    if (op.overallStatus === 'critical') {
      overallStatus = 'critical';
    } else if (op.overallStatus === 'warning' && overallStatus !== 'critical') {
      overallStatus = 'warning';
    }

    if (step % sampleEverySteps === 0 || step === totalSteps) {
      samples.push({
        timeS: Number(t.toFixed(3)),
        rpm: op.rpm,
        throttle: op.throttle,
        loadTorqueNm: absorberTorqueNm,
        turboSpeedRpm: op.compressor.turboSpeedRpm,
        operatingPoint: op,
        thermal: { ...thermal },
      });
    }

    // Advance crankshaft rotational dynamics, Level 2 turbo rotor/plenum, 8-node thermal state, and wear observer
    if (step < totalSteps) {
      recordWearStep(wearAcc, config, geometry, op, thermal, dtS, 0);

      const netTorqueNm = op.torqueNm - absorberTorqueNm;
      const dOmega = (netTorqueNm / geometry.rotationalInertiaKgM2) * dtS;
      const minOmega = (Math.max(300, config.idleRpm - 150) * 2 * Math.PI) / 60;
      const maxOmega = ((config.redlineRpm + 250) * 2 * Math.PI) / 60;
      omega = Math.min(maxOmega, Math.max(minOmega, omega + dOmega));

      if (useDynamicTurbo) {
        const ecuSp = evaluateEcuMapSetpoints(config, currentRpm, throttle, thermal);
        const targetBoostForStep = ecuSp.active
          ? ecuSp.targetBoostPa
          : config.targetBoostPa * Math.pow(throttle, 1.3);
        turboDyn = stepTurboDynamicState(
          turboDyn,
          config,
          geometry,
          targetBoostForStep,
          op.airMassFlowKgS,
          op.airMassFlowKgS + op.fuelMassFlowKgS,
          op.exhaustTempK,
          op.exhaustPressurePa,
          op.intakeTempK,
          ambient,
          dtS,
        );
      }

      thermal = stepThermalState(thermal, config, geometry, op, ambient, dtS);
    }
  }

  // Compute exact 10% -> 90% boost rise time for transient_tip_in
  let boostRiseTime10To90S: number | null = null;
  if (
    options.mode === 'transient_tip_in' &&
    tipInStartBoostPa !== null &&
    tipInPeakBoostPa - tipInStartBoostPa > 0.25e5
  ) {
    const delta = tipInPeakBoostPa - tipInStartBoostPa;
    const p10 = tipInStartBoostPa + 0.1 * delta;
    const p90 = tipInStartBoostPa + 0.9 * delta;
    let t10: number | null = null;
    let t90: number | null = null;
    for (const pt of tipInBoostTrace) {
      if (t10 === null && pt.boostPa >= p10) t10 = pt.t;
      if (t90 === null && pt.boostPa >= p90) {
        t90 = pt.t;
        break;
      }
    }
    if (t10 !== null && t90 !== null && t90 >= t10) {
      boostRiseTime10To90S = Number((t90 - t10).toFixed(3));
    }
  }

  return {
    id: options.runId ?? `dyno-${config.id}-${options.mode}-${options.createdAt ?? Date.now()}`,
    engineId: config.id,
    engineName: config.name,
    mode: options.mode,
    createdAt: options.createdAt ?? Date.now(),
    dtS,
    durationS,
    ambient,
    samples,
    wearDelta: finalizeWearDelta(wearAcc),
    summary: {
      peakPowerW: Number.isFinite(peakPowerW) ? peakPowerW : 0,
      peakPowerRpm,
      peakTorqueNm: Number.isFinite(peakTorqueNm) ? peakTorqueNm : 0,
      peakTorqueRpm,
      minBsfcKgPerJ,
      maxCoolantTempK,
      maxOilTempK,
      maxExhaustTempK,
      maxPistonTempK,
      maxTurboHousingTempK,
      maxCylinderPressurePa,
      maxTurboSpeedRpm,
      boostRiseTime10To90S,
      peakBrakingPowerW,
      surgeEvents,
      chokeEvents,
      overallStatus,
    },
  };
}

/** Exports a DynoTestRun as RFC 4180 CSV with full Phase 2 turbo, knock, and 8-node thermal telemetry. */
export function exportDynoRunToCsv(run: DynoTestRun): string {
  const headers = [
    'time_s',
    'rpm',
    'throttle_pct',
    'torque_Nm',
    'power_kW',
    'power_hk',
    'bmep_bar',
    'imep_gross_bar',
    'fmep_bar',
    'pmep_bar',
    'boost_gauge_bar',
    'turbo_rpm',
    'compressor_eff_pct',
    'peak_cyl_pressure_bar',
    'knock_index',
    'air_mass_flow_kg_s',
    'fuel_flow_kg_h',
    'bsfc_g_kWh',
    'brake_thermal_eff_pct',
    'exhaust_temp_C',
    'piston_temp_C',
    'head_temp_C',
    'block_temp_C',
    'coolant_temp_C',
    'oil_temp_C',
    'turbo_temp_C',
    'charge_air_temp_C',
    'oil_pressure_bar',
    'mean_piston_speed_m_s',
    'lambda',
  ];

  const rows = run.samples.map((s) => {
    const op = s.operatingPoint;
    const bsfcGkWh = op.bsfcKgPerJ !== null ? (op.bsfcKgPerJ * 3.6e9).toFixed(2) : '';
    return [
      s.timeS.toFixed(2),
      op.rpm.toFixed(1),
      (op.throttle * 100).toFixed(1),
      op.torqueNm.toFixed(1),
      (op.brakePowerW / 1000).toFixed(2),
      (op.brakePowerW / 735.49875).toFixed(1),
      (op.bmepPa / 1e5).toFixed(2),
      (op.imepGrossPa / 1e5).toFixed(2),
      (op.fmepPa / 1e5).toFixed(2),
      (op.pmepPa / 1e5).toFixed(2),
      (op.boostGaugePa / 1e5).toFixed(2),
      op.compressor.turboSpeedRpm.toFixed(0),
      (op.compressor.isentropicEfficiency * 100).toFixed(1),
      (op.peakCylinderPressurePa / 1e5).toFixed(1),
      op.knockIndex.toFixed(2),
      op.airMassFlowKgS.toFixed(4),
      (op.fuelMassFlowKgS * 3600).toFixed(2),
      bsfcGkWh,
      (op.brakeThermalEfficiency * 100).toFixed(2),
      (s.thermal.exhaustSystemTempK - 273.15).toFixed(1),
      (s.thermal.pistonTempK - 273.15).toFixed(1),
      (s.thermal.headTempK - 273.15).toFixed(1),
      (s.thermal.blockTempK - 273.15).toFixed(1),
      (s.thermal.coolantTempK - 273.15).toFixed(1),
      (s.thermal.oilTempK - 273.15).toFixed(1),
      (s.thermal.turboHousingTempK - 273.15).toFixed(1),
      (s.thermal.chargeAirTempK - 273.15).toFixed(1),
      (s.thermal.oilPressurePa / 1e5).toFixed(2),
      op.meanPistonSpeedMs.toFixed(2),
      op.lambda.toFixed(2),
    ].join(',');
  });

  return [headers.join(','), ...rows].join('\n');
}

/** Exports a DynoTestRun as structured JSON. */
export function exportDynoRunToJson(run: DynoTestRun): string {
  return JSON.stringify(
    {
      schemaVersion: 2,
      simulator: 'Engine Works Level 2',
      ...run,
    },
    null,
    2,
  );
}
