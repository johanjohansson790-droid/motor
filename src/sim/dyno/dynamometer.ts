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
  /** Fixed simulation timestep in seconds (default 0.01 s = 100 Hz; 0.05 s for long endurance soaks). */
  dtS?: number;
  /** Test duration in seconds (default depends on mode; 240 s for endurance_full_load). */
  durationS?: number;
  /** Sample recording interval in seconds (default 0.1 s; 1.0 s for long endurance soaks). */
  sampleIntervalS?: number;
  /** Target RPM for steady-state / step-load / transient / constant-torque / constant-power. */
  targetRpm?: number;
  /** Throttle setting (0..1) for steady-state. */
  throttle?: number;
  /** Target dyno load torque (Nm) for constant-torque mode. */
  targetTorqueNm?: number;
  /** Target dyno load power (W) for constant-power mode. */
  targetPowerW?: number;
  /** Engine brake hardware mode for engine_brake test ('exhaust_brake' default; 'veb_plus' for 4V CI compression release). */
  engineBrakeType?: 'exhaust_brake' | 'veb_plus';
  /** Optional deterministic timestamp override (for bit-exact tests). */
  createdAt?: number;
  /** Optional deterministic run ID override. */
  runId?: string;
}

/**
 * Deterministic Fixed-Timestep Level 2 Dynamic Dynamometer Test Runner.
 *
 * Integrates simultaneously at fixed dt (100 Hz default; 20 Hz for 240 s endurance thermal soak):
 * 1. Crankshaft rotational dynamics: J_eng * d(omega)/dt = T_eng - T_dyno
 * 2. Level 2 Turbocharger shaft inertia, Stodola pre-turbine backpressure & intake plenum filling:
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
            : options.mode === 'endurance_full_load'
              ? 240
              : options.mode === 'durability_test'
                ? 30
                : 12);

  const defaultDtS =
    options.mode === 'endurance_full_load' && durationS >= 60 ? 0.05 : 0.01;
  const dtS = Math.max(0.002, Math.min(0.05, options.dtS ?? defaultDtS));

  const defaultSampleIntervalS =
    options.mode === 'endurance_full_load' && durationS >= 60 ? 1.0 : 0.1;
  const sampleIntervalS = Math.max(dtS, options.sampleIntervalS ?? defaultSampleIntervalS);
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

  // Initial speed depends on test mode (cold_start & warm_start crank realistically from 0 rpm!)
  const isCrankingMode = options.mode === 'cold_start' || options.mode === 'warm_start';
  const initialRpm = isCrankingMode
    ? 0
    : options.mode === 'wot_sweep'
      ? config.idleRpm
      : options.mode === 'engine_brake'
        ? config.redlineRpm
        : options.mode === 'endurance_full_load' || options.mode === 'durability_test'
          ? config.governedPeakPowerRpm
          : targetRpm;

  let omega = (initialRpm * 2 * Math.PI) / 60;
  let thermal =
    options.mode === 'cold_start'
      ? createColdThermalState(config, ambient)
      : createWarmThermalState(config, ambient);

  if (options.mode === 'warm_start') {
    // Hot-soak restart condition: elevated intake charge-air and coolant soak temperatures
    thermal = {
      ...thermal,
      coolantTempK: Math.max(thermal.coolantTempK, 361.15), // 88 C hot soak
      chargeAirTempK: Math.max(thermal.chargeAirTempK, ambient.temperatureK + 28),
    };
  }

  // Level 2 dynamic turbo initial state
  const useDynamicTurbo = config.aspiration !== 'naturally_aspirated';
  const initialBoostPa =
    options.mode === 'transient_tip_in'
      ? config.targetBoostPa * 0.14
      : options.mode === 'steady_state' ||
          options.mode === 'endurance_full_load' ||
          options.mode === 'durability_test'
        ? config.targetBoostPa * Math.pow(options.throttle ?? 0.9, 1.35)
        : options.mode === 'constant_torque' || options.mode === 'constant_power'
          ? config.targetBoostPa * 0.5
          : 0;

  let turboDyn = createInitialTurboDynamicState(
    config,
    geometry,
    ambient,
    initialBoostPa,
  );

  // Closed-loop throttle PI controller state for constant_torque & constant_power modes
  const targetOmega = (targetRpm * 2 * Math.PI) / 60;
  const wotRefAtTarget =
    options.mode === 'constant_torque' || options.mode === 'constant_power'
      ? Math.max(
          100,
          evaluateOperatingPoint(config, targetRpm, 1.0, ambient, geometry).torqueNm,
        )
      : 1000;
  const initialDesiredTorqueNm =
    options.mode === 'constant_torque'
      ? Math.max(50, options.targetTorqueNm ?? 1500)
      : options.mode === 'constant_power'
        ? Math.max(10_000, options.targetPowerW ?? 250_000) / Math.max(30, targetOmega)
        : 0;
  let throttlePiIntegral = Math.min(
    0.96,
    Math.max(0.12, (initialDesiredTorqueNm / Math.max(100, wotRefAtTarget)) * 0.95),
  );
  let lastMeasuredTorqueNm = initialDesiredTorqueNm;

  // Starter-motor cranking state for cold_start & warm_start
  const starterStallTorqueNm = Math.max(180, geometry.totalDisplacementM3 * 1000 * 68);
  const starterFreeRpm = 290;
  const isCI = config.fuelType === 'diesel' || config.fuelType === 'lng_dual_fuel';
  const crankFireRpm = options.mode === 'cold_start' ? (isCI ? 155 : 135) : 140;
  const minCrankTimeS =
    options.mode === 'cold_start'
      ? 0.65 + Math.max(0, (293.15 - ambient.temperatureK) / 35) * 1.15
      : 0.35;
  let hasFired = !isCrankingMode;
  let crankTimeToFireS: number | null = null;
  let peakColdFmepPa: number | null = options.mode === 'cold_start' ? 0 : null;
  let timeToThermalDerateS: number | null = null;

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

  // Transient tip-in boost & torque rise tracking (step occurs at t = 1.0 s)
  const tipInTimeS = 1.0;
  let tipInStartBoostPa: number | null = null;
  let tipInPeakBoostPa = 0;
  const tipInBoostTrace: Array<{ t: number; boostPa: number }> = [];
  let tipInStartTorqueNm: number | null = null;
  let tipInPeakTorqueNm = -Infinity;
  const tipInTorqueTrace: Array<{ t: number; torqueNm: number }> = [];

  for (let step = 0; step <= totalSteps; step++) {
    const t = step * dtS;
    const currentRpm = (omega * 60) / (2 * Math.PI);

    let throttle = 1.0;
    let absorberTorqueNm = 0;
    let speedHoldTargetOmega: number | null = null;
    let engineBrakeActive = false;
    let starterTorqueNm = 0;

    if (options.mode === 'wot_sweep') {
      throttle = t < 0.4 ? 0.4 + 1.5 * t : 1.0;
      const rampFrac = Math.min(1, Math.max(0, (t - 0.5) / sweepRampTimeS));
      speedHoldTargetOmega = omegaIdle + (omegaRedline - omegaIdle) * rampFrac;
    } else if (options.mode === 'steady_state') {
      throttle = Math.min(1, Math.max(0, options.throttle ?? 0.8));
      speedHoldTargetOmega = targetOmega;
    } else if (options.mode === 'step_load') {
      const phase = Math.min(3, Math.floor((t / durationS) * 4));
      throttle = [0.25, 0.5, 0.75, 1.0][phase]!;
      speedHoldTargetOmega = targetOmega;
    } else if (options.mode === 'constant_torque' || options.mode === 'constant_power') {
      // Closed-loop AVL/Horiba test-cell control:
      // - Dyno absorber holds targetRpm cleanly (n-mode), never stalling to 450 rpm
      // - Throttle PI controller with anti-windup tracks target torque / power
      const desiredTorqueNm =
        options.mode === 'constant_torque'
          ? Math.max(50, options.targetTorqueNm ?? 1500)
          : Math.max(10_000, options.targetPowerW ?? 250_000) / Math.max(30, omega);

      if (step === 0) {
        throttle = throttlePiIntegral;
      } else {
        const tErrNorm = (desiredTorqueNm - lastMeasuredTorqueNm) / Math.max(200, wotRefAtTarget);
        const kp = 0.45;
        const ki = 1.8;
        const uUnsat = throttlePiIntegral + kp * tErrNorm;
        throttle = Math.min(1.0, Math.max(0.02, uUnsat));
        const saturatedHigh = throttle >= 1.0 && tErrNorm > 0;
        const saturatedLow = throttle <= 0.02 && tErrNorm < 0;
        if (!saturatedHigh && !saturatedLow) {
          throttlePiIntegral = Math.min(
            1.0,
            Math.max(0.02, throttlePiIntegral + ki * tErrNorm * dtS),
          );
        }
      }
      speedHoldTargetOmega = targetOmega;
    } else if (options.mode === 'transient_tip_in') {
      // Hold steady light cruise (20% throttle) for 1.0 s, then snap to 100% WOT at fixed RPM to measure turbo lag!
      throttle = t < tipInTimeS ? 0.2 : 1.0;
      speedHoldTargetOmega = targetOmega;
    } else if (options.mode === 'cold_start') {
      if (!hasFired) {
        if (currentRpm >= crankFireRpm && t >= minCrankTimeS) {
          hasFired = true;
          crankTimeToFireS = Number(t.toFixed(3));
        }
      }
      if (!hasFired) {
        // Starter-motor cranking phase against cold-oil viscosity FMEP & compression drag
        throttle = 0;
        starterTorqueNm =
          starterStallTorqueNm * Math.max(0, 1 - currentRpm / starterFreeRpm);
        absorberTorqueNm = -starterTorqueNm;
      } else {
        const tSinceFire = t - (crankTimeToFireS ?? 0);
        if (tSinceFire < 1.5) {
          // Catch-fire speed flare settling into elevated cold fast-idle
          const flareFrac = tSinceFire / 1.5;
          throttle = 0.38 - 0.16 * flareFrac;
          const flareRpm = config.idleRpm + 210 - 100 * flareFrac;
          speedHoldTargetOmega = (flareRpm * 2 * Math.PI) / 60;
        } else if (tSinceFire < 5.0) {
          // Cold fast-idle warm-up
          throttle = 0.20;
          speedHoldTargetOmega = ((config.idleRpm + 110) * 2 * Math.PI) / 60;
        } else {
          // Gentle warm-up load to bring oil & piston temperatures up cleanly
          throttle = 0.58;
          const warmLoadRpm = Math.min(config.redlineRpm - 300, 1220);
          speedHoldTargetOmega = (warmLoadRpm * 2 * Math.PI) / 60;
        }
      }
    } else if (options.mode === 'warm_start') {
      // Hot-Soak Restart + Snap Blip: crisp warm crank -> idle stability -> snap throttle blip -> coast to idle
      if (!hasFired) {
        if (currentRpm >= crankFireRpm && t >= minCrankTimeS) {
          hasFired = true;
          crankTimeToFireS = Number(t.toFixed(3));
        }
      }
      if (!hasFired) {
        throttle = 0;
        starterTorqueNm =
          starterStallTorqueNm * Math.max(0, 1 - currentRpm / starterFreeRpm);
        absorberTorqueNm = -starterTorqueNm;
      } else {
        const tSinceFire = t - (crankTimeToFireS ?? 0);
        if (tSinceFire < 0.8) {
          // Crisp warm catch-fire flare to idle
          const frac = tSinceFire / 0.8;
          throttle = 0.26 - 0.14 * frac;
          speedHoldTargetOmega = ((config.idleRpm + 130 * (1 - frac)) * 2 * Math.PI) / 60;
        } else if (t < 4.0) {
          // Warm idle stability hold
          throttle = 0.12;
          speedHoldTargetOmega = omegaIdle;
        } else if (t < 5.4) {
          // Snap-throttle blip up toward mid/high RPM
          const blipFrac = (t - 4.0) / 1.4;
          const blipPeakRpm = Math.min(
            config.redlineRpm - 250,
            Math.max(targetRpm, config.idleRpm + 850),
          );
          throttle = 0.85;
          speedHoldTargetOmega =
            ((config.idleRpm + (blipPeakRpm - config.idleRpm) * blipFrac) * 2 * Math.PI) / 60;
        } else {
          // Closed-throttle decel & smooth settle back to warm idle
          const decelFrac = Math.min(1, (t - 5.4) / 2.2);
          const blipPeakRpm = Math.min(
            config.redlineRpm - 250,
            Math.max(targetRpm, config.idleRpm + 850),
          );
          throttle = decelFrac < 0.6 ? 0.04 : 0.12;
          const decelTargetRpm = blipPeakRpm - (blipPeakRpm - config.idleRpm) * decelFrac;
          speedHoldTargetOmega = (decelTargetRpm * 2 * Math.PI) / 60;
        }
      }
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
    const evalRpm = Math.max(100, currentRpm);
    const rawOp = evaluateOperatingPoint(config, evalRpm, throttle, ambient, geometry, {
      dynamicIntakePressurePa: useDynamicTurbo ? turboDyn.intakePressurePa : undefined,
      dynamicTurboSpeedRpm: useDynamicTurbo ? dynamicTurboRpm : undefined,
      dynamicExhaustPressurePa: useDynamicTurbo ? turboDyn.dynamicExhaustPressurePa : undefined,
      oilViscosityFmepFactor: thermal.oilViscosityFmepFactor,
      thermalNodes: thermal,
      engineBrakeActive,
      engineBrakeType: options.engineBrakeType,
    });

    // Preserve exact true cranking RPM (0..100 rpm) and exact P = T * omega during starter cranking
    const op: OperatingPointResult =
      !hasFired && currentRpm < 100
        ? {
            ...rawOp,
            rpm: currentRpm,
            angularVelocityRadS: omega,
            brakePowerW: rawOp.torqueNm * omega,
          }
        : rawOp;

    lastMeasuredTorqueNm = op.torqueNm;

    if (options.mode === 'cold_start') {
      peakColdFmepPa = Math.max(peakColdFmepPa ?? 0, op.fmepPa);
    }
    if (timeToThermalDerateS === null && op.thermalDerateFactor < 0.999) {
      timeToThermalDerateS = Number(t.toFixed(3));
    }

    if (speedHoldTargetOmega !== null) {
      const omegaErr = omega - speedHoldTargetOmega;
      dynoIntegral = Math.max(-500, Math.min(500, dynoIntegral + omegaErr * dtS));
      absorberTorqueNm = Math.max(
        -5000,
        op.torqueNm + 120 * omegaErr + 40 * dynoIntegral,
      );
    }

    // Track transient boost & torque rise
    if (options.mode === 'transient_tip_in') {
      if (t >= tipInTimeS - 0.02 && tipInStartBoostPa === null) {
        tipInStartBoostPa = op.boostGaugePa;
      }
      if (t >= tipInTimeS - 0.02 && tipInStartTorqueNm === null) {
        tipInStartTorqueNm = op.torqueNm;
      }
      if (t >= tipInTimeS) {
        if (op.boostGaugePa > tipInPeakBoostPa) tipInPeakBoostPa = op.boostGaugePa;
        tipInBoostTrace.push({ t: t - tipInTimeS, boostPa: op.boostGaugePa });
        if (op.torqueNm > tipInPeakTorqueNm) tipInPeakTorqueNm = op.torqueNm;
        tipInTorqueTrace.push({ t: t - tipInTimeS, torqueNm: op.torqueNm });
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
      if (hasFired) {
        recordWearStep(wearAcc, config, geometry, op, thermal, dtS, 0);
      }

      const netTorqueNm = op.torqueNm - absorberTorqueNm;
      const dOmega = (netTorqueNm / geometry.rotationalInertiaKgM2) * dtS;
      const runningMinOmega = (Math.max(300, config.idleRpm - 150) * 2 * Math.PI) / 60;
      const postFireRamp =
        isCrankingMode && crankTimeToFireS !== null
          ? Math.min(1, Math.max(0, (t - crankTimeToFireS) / 1.0))
          : 1;
      const minOmega = !hasFired ? 0 : runningMinOmega * postFireRamp;
      const maxOmega = ((config.redlineRpm + 250) * 2 * Math.PI) / 60;
      omega = Math.min(maxOmega, Math.max(minOmega, omega + dOmega));

      if (useDynamicTurbo) {
        const ecuSp = evaluateEcuMapSetpoints(config, evalRpm, throttle, thermal);
        const targetBoostForStep = ecuSp.active
          ? ecuSp.targetBoostPa
          : config.targetBoostPa * Math.pow(throttle, 1.35);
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

  // Compute exact 10% -> 90% torque rise time for transient_tip_in
  let torqueRiseTime10To90S: number | null = null;
  if (
    options.mode === 'transient_tip_in' &&
    tipInStartTorqueNm !== null &&
    tipInPeakTorqueNm - tipInStartTorqueNm > 100
  ) {
    const deltaT = tipInPeakTorqueNm - tipInStartTorqueNm;
    const trq10 = tipInStartTorqueNm + 0.1 * deltaT;
    const trq90 = tipInStartTorqueNm + 0.9 * deltaT;
    let t10: number | null = null;
    let t90: number | null = null;
    for (const pt of tipInTorqueTrace) {
      if (t10 === null && pt.torqueNm >= trq10) t10 = pt.t;
      if (t90 === null && pt.torqueNm >= trq90) {
        t90 = pt.t;
        break;
      }
    }
    if (t10 !== null && t90 !== null && t90 >= t10) {
      torqueRiseTime10To90S = Number((t90 - t10).toFixed(3));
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
      torqueRiseTime10To90S,
      peakBrakingPowerW,
      crankTimeToFireS,
      peakColdFmepPa,
      timeToThermalDerateS,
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
