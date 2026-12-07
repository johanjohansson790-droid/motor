import { computeGeometry, sanitizeEngineConfig } from '../design/geometry';
import { createWarmThermalState, stepThermalState } from '../thermal/thermalModel';
import { DEFAULT_AMBIENT, evaluateOperatingPoint } from '../thermodynamics/cycleModel';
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
    if (pt.overallStatus === 'critical') {
      overallStatus = 'critical';
    } else if (pt.overallStatus === 'warning' && overallStatus !== 'critical') {
      overallStatus = 'warning';
    }
  }

  // Compute widest continuous RPM span with torque >= 95% of peak torque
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
  /** Target RPM for steady-state / step-load / constant-torque / constant-power. */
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
 * Deterministic Fixed-Timestep Dynamometer Test Runner.
 *
 * Integrates crankshaft rotational dynamics:
 *   J_eng * d(omega)/dt = T_eng(omega, throttle) - T_dyno_absorber(omega, t)
 * together with lumped thermal dynamics (coolant, oil, exhaust manifold) at a fixed dt.
 *
 * Because dt is fixed and independent of display refresh rate, results are 100% reproducible.
 */
export function runDynamometerTest(
  rawConfig: EngineConfig,
  options: DynoRunOptions,
): DynoTestRun {
  const config = sanitizeEngineConfig(rawConfig);
  const geometry = computeGeometry(config);
  const ambient = options.ambient ?? DEFAULT_AMBIENT;
  const dtS = Math.max(0.002, Math.min(0.05, options.dtS ?? 0.01));
  const durationS =
    options.durationS ??
    (options.mode === 'wot_sweep'
      ? 14
      : options.mode === 'step_load'
        ? 18
        : 12);
  const sampleIntervalS = Math.max(dtS, options.sampleIntervalS ?? 0.1);
  const sampleEverySteps = Math.max(1, Math.round(sampleIntervalS / dtS));
  const totalSteps = Math.max(1, Math.round(durationS / dtS));

  const targetRpm = Math.max(
    config.idleRpm,
    Math.min(config.redlineRpm, options.targetRpm ?? Math.round((config.idleRpm + config.governedPeakPowerRpm) * 0.55)),
  );

  // Initial speed depends on test mode
  let omega =
    ((options.mode === 'wot_sweep' ? config.idleRpm : targetRpm) * 2 * Math.PI) / 60;
  let thermal = createWarmThermalState(config, ambient);
  const samples: DynoTimeSeriesSample[] = [];

  // Eddy-current / hydraulic dynamometer proportional-integral speed controller state
  let dynoIntegral = 0;

  // Sweep rate for WOT dyno sweep (rad/s per second)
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
  let maxCylinderPressurePa = 0;
  let overallStatus: LimitSeverity = 'ok';

  for (let step = 0; step <= totalSteps; step++) {
    const t = step * dtS;
    const currentRpm = (omega * 60) / (2 * Math.PI);

    // Determine command throttle and dyno absorber target according to test mode
    let throttle = 1.0;
    let absorberTorqueNm = 0;
    let speedHoldTargetOmega: number | null = null;

    if (options.mode === 'wot_sweep') {
      // Hold briefly at idle+100 rpm (0.5 s), then ramp linearly to redline at WOT
      throttle = t < 0.4 ? 0.4 + 1.5 * t : 1.0;
      const rampFrac = Math.min(1, Math.max(0, (t - 0.5) / sweepRampTimeS));
      speedHoldTargetOmega = omegaIdle + (omegaRedline - omegaIdle) * rampFrac;
    } else if (options.mode === 'steady_state') {
      throttle = Math.min(1, Math.max(0, options.throttle ?? 0.8));
      speedHoldTargetOmega = (targetRpm * 2 * Math.PI) / 60;
    } else if (options.mode === 'step_load') {
      // 4 load steps: 25% -> 50% -> 75% -> 100% throttle at fixed dyno RPM
      const phase = Math.min(3, Math.floor((t / durationS) * 4));
      throttle = [0.25, 0.5, 0.75, 1.0][phase]!;
      speedHoldTargetOmega = (targetRpm * 2 * Math.PI) / 60;
    } else if (options.mode === 'constant_torque') {
      // Apply requested load torque while ECU/throttle tracks target RPM
      const desiredTorque = Math.max(0, options.targetTorqueNm ?? 1500);
      const wotOp = evaluateOperatingPoint(config, currentRpm, 1.0, ambient, geometry);
      // Simple feed-forward throttle to match load torque
      throttle = wotOp.torqueNm > 10 ? Math.min(1, Math.max(0.08, desiredTorque / wotOp.torqueNm)) : 1.0;
      absorberTorqueNm = desiredTorque;
    } else if (options.mode === 'constant_power') {
      // Apply load torque T = P_target / omega while holding target RPM
      const desiredPowerW = Math.max(10_000, options.targetPowerW ?? 250_000);
      const requiredTorque = desiredPowerW / Math.max(30, omega);
      const wotOp = evaluateOperatingPoint(config, currentRpm, 1.0, ambient, geometry);
      throttle = wotOp.torqueNm > 10 ? Math.min(1, Math.max(0.08, requiredTorque / wotOp.torqueNm)) : 1.0;
      absorberTorqueNm = requiredTorque;
    }

    const op = evaluateOperatingPoint(config, currentRpm, throttle, ambient, geometry);

    if (speedHoldTargetOmega !== null) {
      // Closed-loop dynamometer speed absorber holds crankshaft on target RPM profile
      const omegaErr = omega - speedHoldTargetOmega;
      dynoIntegral = Math.max(-500, Math.min(500, dynoIntegral + omegaErr * dtS));
      absorberTorqueNm = Math.max(
        -400,
        op.torqueNm + 120 * omegaErr + 40 * dynoIntegral,
      );
    }

    // Track peaks
    if (op.brakePowerW > peakPowerW) {
      peakPowerW = op.brakePowerW;
      peakPowerRpm = op.rpm;
    }
    if (op.torqueNm > peakTorqueNm) {
      peakTorqueNm = op.torqueNm;
      peakTorqueRpm = op.rpm;
    }
    if (op.bsfcKgPerJ !== null && (minBsfcKgPerJ === null || op.bsfcKgPerJ < minBsfcKgPerJ)) {
      minBsfcKgPerJ = op.bsfcKgPerJ;
    }
    if (thermal.coolantTempK > maxCoolantTempK) maxCoolantTempK = thermal.coolantTempK;
    if (thermal.oilTempK > maxOilTempK) maxOilTempK = thermal.oilTempK;
    if (thermal.exhaustManifoldTempK > maxExhaustTempK) {
      maxExhaustTempK = thermal.exhaustManifoldTempK;
    }
    if (op.peakCylinderPressurePa > maxCylinderPressurePa) {
      maxCylinderPressurePa = op.peakCylinderPressurePa;
    }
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
        operatingPoint: op,
        thermal: { ...thermal },
      });
    }

    // Advance rotational dynamics & thermal state for next step
    if (step < totalSteps) {
      const netTorqueNm = op.torqueNm - absorberTorqueNm;
      const dOmega = (netTorqueNm / geometry.rotationalInertiaKgM2) * dtS;
      const minOmega = (Math.max(300, config.idleRpm - 150) * 2 * Math.PI) / 60;
      const maxOmega = ((config.redlineRpm + 250) * 2 * Math.PI) / 60;
      omega = Math.min(maxOmega, Math.max(minOmega, omega + dOmega));
      thermal = stepThermalState(thermal, config, geometry, op, ambient, dtS);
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
    summary: {
      peakPowerW: Number.isFinite(peakPowerW) ? peakPowerW : 0,
      peakPowerRpm,
      peakTorqueNm: Number.isFinite(peakTorqueNm) ? peakTorqueNm : 0,
      peakTorqueRpm,
      minBsfcKgPerJ,
      maxCoolantTempK,
      maxOilTempK,
      maxExhaustTempK,
      maxCylinderPressurePa,
      overallStatus,
    },
  };
}

/** Exports a DynoTestRun as RFC 4180 CSV with SI and standard presentation columns. */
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
    'peak_cyl_pressure_bar',
    'air_mass_flow_kg_s',
    'fuel_flow_kg_h',
    'bsfc_g_kWh',
    'brake_thermal_eff_pct',
    'exhaust_temp_C',
    'coolant_temp_C',
    'oil_temp_C',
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
      (op.peakCylinderPressurePa / 1e5).toFixed(1),
      op.airMassFlowKgS.toFixed(4),
      (op.fuelMassFlowKgS * 3600).toFixed(2),
      bsfcGkWh,
      (op.brakeThermalEfficiency * 100).toFixed(2),
      (op.exhaustTempK - 273.15).toFixed(1),
      (s.thermal.coolantTempK - 273.15).toFixed(1),
      (s.thermal.oilTempK - 273.15).toFixed(1),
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
      schemaVersion: 1,
      simulator: 'Engine Works Level 1',
      ...run,
    },
    null,
    2,
  );
}
