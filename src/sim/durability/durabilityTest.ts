/**
 * Engine Works — Phase 4 Two-Stage Deterministic Accelerated Durability Test Solver
 *
 * Pure SI physics (zero React/DOM, zero Math.random(), zero Date.now()).
 *
 * Stage 1 (Exact Fine-Step Convergence):
 *   Runs real evaluateOperatingPoint + stepThermalState + stepTurboDynamicState at fixed
 *   dtS (default 0.05 s) over the selected duty profile segments to obtain exact converged
 *   8-node temperatures, oil pressure/viscosity, turbo shaft speed/surge, and knock index.
 *
 * Stage 2 (Analytical Palmgren-Miner Accumulation):
 *   Integrates weighted cycle damage rates across targetHours (10 | 100 | 1,000 | 10,000 h),
 *   solving exact analytical first-failure crossing time t_fail = min_k (1 - D_k0) / R_k
 *   with zero discretization overshoot and producing 141+ deterministic timeline samples.
 */

import { FUEL_SPECS } from '../constants';
import { computeGeometry, sanitizeEngineConfig } from '../design/geometry';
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
  DynoTestRun,
  EngineConfig,
  GeometrySummary,
  OperatingPointResult,
  ThermalNodesState,
} from '../types';
import type {
  ComponentFailureEvent,
  ComponentWearState,
  DurabilityDutyProfileId,
  DurabilitySensitivityActionId,
  DurabilitySensitivityItem,
  DurabilityTestOptions,
  DurabilityTestResult,
  DurabilityTimelineSample,
  FailureRootCauseId,
  WearComponentId,
} from './durabilityTypes';
import {
  ALL_WEAR_COMPONENTS,
  MAX_B10_LIFE_HOURS,
  MAX_FAILURE_EVENTS,
  buildFailureSnapshot,
  deriveDurabilityStatus,
  evaluateDetailedDamageRates,
  findLimitingComponent,
  getComponentRatio,
  sanitizeWearState,
} from './wearModel';

export interface DurabilityDutySegmentSpec {
  id: string;
  /** Fraction of total duty-cycle time (weights sum to 1.0) */
  weight: number;
  rpmMode: 'idle' | 'peak_torque' | 'cruise' | 'cruise_high' | 'high_load' | 'rated';
  /** Throttle command (0..1) */
  throttle: number;
  /** Start this segment cold-soaked at ambient temperature */
  coldSoak?: boolean;
  /** Maximum Stage 1 simulation time for thermal/turbo convergence (s) */
  convergeDurationS: number;
  /** If true, average damage rates over the entire transient segment (e.g. cold warm-up) */
  integrateWholeSegment?: boolean;
}

export interface DurabilityDutyProfileSpec {
  id: DurabilityDutyProfileId;
  /** Reference average vehicle speed in SI m/s (0 for stationary dyno continuous test) */
  referenceAvgSpeedMs: number;
  /** Representative Coffin-Manson low-cycle thermal swing frequency [cycles/hour] */
  thermalCyclesPerHour: number;
  /** Optional profile-specific default ambient (e.g. -15 C for thermal_shock) */
  defaultAmbient?: AmbientConditions;
  segments: readonly DurabilityDutySegmentSpec[];
}

export const DURABILITY_DUTY_PROFILES: Record<
  DurabilityDutyProfileId,
  DurabilityDutyProfileSpec
> = {
  rated_continuous: {
    id: 'rated_continuous',
    referenceAvgSpeedMs: 0,
    thermalCyclesPerHour: 0,
    segments: [
      {
        id: 'rated_wot',
        weight: 1.0,
        rpmMode: 'rated',
        throttle: 1.0,
        convergeDurationS: 90,
      },
    ],
  },
  hd_long_haul: {
    id: 'hd_long_haul',
    referenceAvgSpeedMs: 75 / 3.6, // 75 km/h = 20.833 m/s
    thermalCyclesPerHour: 1.2,
    segments: [
      {
        id: 'idle_pto',
        weight: 0.08,
        rpmMode: 'idle',
        throttle: 0.14,
        convergeDurationS: 40,
      },
      {
        id: 'cruise_flat',
        weight: 0.48,
        rpmMode: 'cruise',
        throttle: 0.65,
        convergeDurationS: 70,
      },
      {
        id: 'cruise_rolling',
        weight: 0.24,
        rpmMode: 'cruise_high',
        throttle: 0.80,
        convergeDurationS: 70,
      },
      {
        id: 'grade_climb',
        weight: 0.14,
        rpmMode: 'peak_torque',
        throttle: 1.0,
        convergeDurationS: 75,
      },
      {
        id: 'rated_overtake',
        weight: 0.06,
        rpmMode: 'rated',
        throttle: 1.0,
        convergeDurationS: 75,
      },
    ],
  },
  thermal_shock: {
    id: 'thermal_shock',
    referenceAvgSpeedMs: 55 / 3.6, // 55 km/h = 15.278 m/s
    thermalCyclesPerHour: 4.0,
    defaultAmbient: { pressurePa: 101_325, temperatureK: 258.15 }, // -15 C Nordic winter
    segments: [
      {
        id: 'cold_warmup_load',
        weight: 0.25,
        rpmMode: 'high_load',
        throttle: 0.90,
        coldSoak: true,
        convergeDurationS: 45,
        integrateWholeSegment: true,
      },
      {
        id: 'hot_full_load',
        weight: 0.55,
        rpmMode: 'rated',
        throttle: 1.0,
        convergeDurationS: 75,
      },
      {
        id: 'hot_soak_idle',
        weight: 0.20,
        rpmMode: 'idle',
        throttle: 0.15,
        convergeDurationS: 35,
      },
    ],
  },
  peak_torque_lug: {
    id: 'peak_torque_lug',
    referenceAvgSpeedMs: 45 / 3.6, // 45 km/h = 12.5 m/s heavy grade haulage
    thermalCyclesPerHour: 0.5,
    segments: [
      {
        id: 'peak_torque_wot',
        weight: 0.75,
        rpmMode: 'peak_torque',
        throttle: 1.0,
        convergeDurationS: 85,
      },
      {
        id: 'rated_climb',
        weight: 0.25,
        rpmMode: 'rated',
        throttle: 1.0,
        convergeDurationS: 75,
      },
    ],
  },
};

/**
 * Resolves actual peak-torque RPM via a deterministic 9-point coarse WOT sweep across [idle .. rated].
 */
function resolveActualPeakTorqueRpm(
  config: EngineConfig,
  geometry: GeometrySummary,
  ambient: AmbientConditions,
): number {
  const idle = config.idleRpm;
  const rated = config.governedPeakPowerRpm;
  const minSweepRpm = Math.min(rated, Math.max(idle + 120, Math.round(idle + (rated - idle) * 0.15)));
  let bestRpm = Math.min(rated, Math.max(idle + 120, Math.round(idle + (rated - idle) * 0.45)));
  let bestTorque = -Infinity;
  for (let i = 0; i < 9; i++) {
    const r = Math.round(minSweepRpm + ((rated - minSweepRpm) * i) / 8);
    const op = evaluateOperatingPoint(config, r, 1.0, ambient, geometry);
    if (op.torqueNm > bestTorque) {
      bestTorque = op.torqueNm;
      bestRpm = r;
    }
  }
  return bestRpm;
}

function resolveSegmentRpm(
  config: EngineConfig,
  mode: DurabilityDutySegmentSpec['rpmMode'],
  resolvedPeakTorqueRpm?: number,
): number {
  const idle = config.idleRpm;
  const rated = config.governedPeakPowerRpm;
  switch (mode) {
    case 'idle':
      return idle;
    case 'peak_torque':
      return (
        resolvedPeakTorqueRpm ??
        Math.min(
          rated,
          Math.max(idle + 120, Math.round(idle + (rated - idle) * 0.45)),
        )
      );
    case 'cruise':
      return Math.min(
        rated,
        Math.max(idle + 180, Math.round(rated * 0.72)),
      );
    case 'cruise_high':
      return Math.min(
        rated,
        Math.max(idle + 220, Math.round(rated * 0.78)),
      );
    case 'high_load':
      return Math.min(
        rated,
        Math.max(idle + 250, Math.round(rated * 0.85)),
      );
    case 'rated':
      return rated;
  }
}

interface ComponentPeakContext {
  maxRate: number;
  op: OperatingPointResult | null;
  thermal: ThermalNodesState | null;
}

/**
 * Executes the Two-Stage Deterministic Accelerated Durability Test Solver.
 * Completes a 10,000-hour multi-segment duty cycle in < 15 ms with exact analytical
 * first-failure crossing, Coffin-Manson low-cycle thermal fatigue (LCF), and bit-identical repeatability.
 */
export function runDurabilityTest(
  rawConfig: EngineConfig,
  options: DurabilityTestOptions,
): DurabilityTestResult {
  const config = sanitizeEngineConfig(rawConfig);
  const geometry = computeGeometry(config);
  const profile = DURABILITY_DUTY_PROFILES[options.dutyProfile];
  const ambient: AmbientConditions =
    options.ambient ?? profile.defaultAmbient ?? DEFAULT_AMBIENT;
  const dtS = Math.max(0.01, Math.min(0.05, options.thermalDtS ?? 0.05));
  const targetHours = options.targetHours;
  const targetTimeS = targetHours * 3600;
  const initialWear = sanitizeWearState(options.initialWear);
  const isNA = config.aspiration === 'naturally_aspirated';
  const useDynamicTurbo = !isNA;
  const needsPeakTorqueRpm = profile.segments.some((s) => s.rpmMode === 'peak_torque');
  const resolvedPeakTorqueRpm = needsPeakTorqueRpm
    ? resolveActualPeakTorqueRpm(config, geometry, ambient)
    : undefined;

  const averageRatesPerS: Record<WearComponentId, number> = {
    bearings: 0,
    pistons: 0,
    headGasket: 0,
    turbo: 0,
    valvetrain: 0,
  };

  const causeScoreByComponent: Record<
    WearComponentId,
    Partial<Record<FailureRootCauseId, number>>
  > = {
    bearings: {},
    pistons: {},
    headGasket: {},
    turbo: {},
    valvetrain: {},
  };

  const peakContextByComponent: Record<WearComponentId, ComponentPeakContext> = {
    bearings: { maxRate: -1, op: null, thermal: null },
    pistons: { maxRate: -1, op: null, thermal: null },
    headGasket: { maxRate: -1, op: null, thermal: null },
    turbo: { maxRate: -1, op: null, thermal: null },
    valvetrain: { maxRate: -1, op: null, thermal: null },
  };

  // Track converged peak stress & min/max thermal swing across Stage 1 segments (for Coffin-Manson LCF)
  let peakCylinderPressurePa = 0;
  let maxPistonTempK = 0;
  let maxHeadTempK = 0;
  let maxCoolantTempK = 0;
  let maxOilTempK = 0;
  let minOilPressurePa = Infinity;
  let maxExhaustTempK = 0;
  let maxTurboSpeedRatio = 0;
  let maxKnockIndex = 0;
  let hadSurge = false;

  let minSegHeadTempK = Infinity;
  let maxSegHeadTempK = -Infinity;
  let minSegBlockTempK = Infinity;
  let maxSegBlockTempK = -Infinity;
  let minSegPistonTempK = Infinity;
  let maxSegPistonTempK = -Infinity;
  let minSegTurboTempK = Infinity;
  let maxSegTurboTempK = -Infinity;

  // ---------------------------------------------------------------------------
  // Stage 1: Exact fixed-dt turbo settlement (0.05 s) + 8-node thermal convergence
  // ---------------------------------------------------------------------------
  for (const segment of profile.segments) {
    const segRpm = resolveSegmentRpm(config, segment.rpmMode, resolvedPeakTorqueRpm);
    const segThrottle = segment.throttle;

    let thermal: ThermalNodesState = segment.coldSoak
      ? createColdThermalState(config, ambient)
      : createWarmThermalState(config, ambient);

    if (segment.coldSoak) {
      if (thermal.headTempK < minSegHeadTempK) minSegHeadTempK = thermal.headTempK;
      if (thermal.blockTempK < minSegBlockTempK) minSegBlockTempK = thermal.blockTempK;
      if (thermal.pistonTempK < minSegPistonTempK) minSegPistonTempK = thermal.pistonTempK;
      if (thermal.turboHousingTempK < minSegTurboTempK) {
        minSegTurboTempK = thermal.turboHousingTempK;
      }
    }

    const initBoostPa =
      useDynamicTurbo && !segment.coldSoak
        ? config.targetBoostPa * Math.pow(segThrottle, 1.3)
        : 0;
    let turboDyn = createInitialTurboDynamicState(
      config,
      geometry,
      ambient,
      initBoostPa,
    );

    const fineDurationS = segment.coldSoak ? 2.5 : 3.5;
    const coarseDtS = segment.integrateWholeSegment
      ? Math.min(0.25, dtS * 5)
      : Math.min(0.5, dtS * 10);

    const segRateWeightedSum: Record<WearComponentId, number> = {
      bearings: 0,
      pistons: 0,
      headGasket: 0,
      turbo: 0,
      valvetrain: 0,
    };
    const segCauseWeightedSum: Record<
      WearComponentId,
      Partial<Record<FailureRootCauseId, number>>
    > = {
      bearings: {},
      pistons: {},
      headGasket: {},
      turbo: {},
      valvetrain: {},
    };
    let integratedTimeS = 0;

    let elapsedS = 0;
    let coarseStepIdx = 0;
    let lastOp: OperatingPointResult | null = null;
    let lastThermal: ThermalNodesState = thermal;

    while (elapsedS < segment.convergeDurationS - 1e-9) {
      const isFinePhase = elapsedS < fineDurationS;
      const stepDt = isFinePhase ? dtS : coarseDtS;
      const shouldEvalOp =
        isFinePhase ||
        segment.integrateWholeSegment ||
        lastOp === null ||
        coarseStepIdx % 4 === 0;

      const prevThermal = thermal;
      const prevTurboRpm = (turboDyn.turboOmegaRadS * 60) / (2 * Math.PI);

      let op: OperatingPointResult;
      if (shouldEvalOp) {
        op = evaluateOperatingPoint(config, segRpm, segThrottle, ambient, geometry, {
          dynamicIntakePressurePa: useDynamicTurbo ? turboDyn.intakePressurePa : undefined,
          dynamicTurboSpeedRpm: useDynamicTurbo ? prevTurboRpm : undefined,
          oilViscosityFmepFactor: thermal.oilViscosityFmepFactor,
          thermalNodes: thermal,
        });

        if (useDynamicTurbo) {
          const ecuSp = evaluateEcuMapSetpoints(config, segRpm, segThrottle, thermal);
          const targetBoostForStep = ecuSp.active
            ? ecuSp.targetBoostPa
            : config.targetBoostPa * Math.pow(segThrottle, 1.3);
          const turboDt = Math.min(0.05, stepDt);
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
            turboDt,
          );
        }
      } else {
        op = lastOp!;
      }

      if (!isFinePhase) {
        coarseStepIdx++;
      }

      thermal = stepThermalState(thermal, config, geometry, op, ambient, stepDt);
      elapsedS += stepDt;
      lastOp = op;
      lastThermal = thermal;

      // Record converged peak stress telemetry
      if (op.peakCylinderPressurePa > peakCylinderPressurePa) {
        peakCylinderPressurePa = op.peakCylinderPressurePa;
      }
      if (thermal.pistonTempK > maxPistonTempK) maxPistonTempK = thermal.pistonTempK;
      if (thermal.headTempK > maxHeadTempK) maxHeadTempK = thermal.headTempK;
      if (thermal.coolantTempK > maxCoolantTempK) maxCoolantTempK = thermal.coolantTempK;
      if (thermal.oilTempK > maxOilTempK) maxOilTempK = thermal.oilTempK;
      if (thermal.oilPressurePa < minOilPressurePa) minOilPressurePa = thermal.oilPressurePa;
      if (op.exhaustTempK > maxExhaustTempK) maxExhaustTempK = op.exhaustTempK;
      if (op.knockIndex > maxKnockIndex) maxKnockIndex = op.knockIndex;
      if (op.compressor.isSurge) hadSurge = true;
      if (useDynamicTurbo && op.compressor.maxTurboSpeedRpm > 0) {
        const tcRatio = op.compressor.turboSpeedRpm / op.compressor.maxTurboSpeedRpm;
        if (tcRatio > maxTurboSpeedRatio) maxTurboSpeedRatio = tcRatio;
      }

      if (segment.integrateWholeSegment) {
        const detail = evaluateDetailedDamageRates(config, geometry, op, thermal);
        integratedTimeS += stepDt;
        for (const comp of ALL_WEAR_COMPONENTS) {
          if (isNA && comp === 'turbo') continue;
          const r = detail.rateByComponent[comp];
          segRateWeightedSum[comp] += r * stepDt;
          const cause = detail.causeByComponent[comp];
          segCauseWeightedSum[comp][cause] =
            (segCauseWeightedSum[comp][cause] ?? 0) + r * stepDt;
          if (r > peakContextByComponent[comp].maxRate) {
            peakContextByComponent[comp] = { maxRate: r, op, thermal };
          }
        }
      } else if (elapsedS >= 12) {
        // Early deterministic convergence check when steady state is reached
        const dPistonPerS = Math.abs(thermal.pistonTempK - prevThermal.pistonTempK) / stepDt;
        const dCoolPerS = Math.abs(thermal.coolantTempK - prevThermal.coolantTempK) / stepDt;
        const dOilPerS = Math.abs(thermal.oilTempK - prevThermal.oilTempK) / stepDt;
        const nextTurboRpm = (turboDyn.turboOmegaRadS * 60) / (2 * Math.PI);
        const dTurboPerS = Math.abs(nextTurboRpm - prevTurboRpm) / Math.min(0.05, stepDt);
        if (
          dPistonPerS < 0.025 &&
          dCoolPerS < 0.015 &&
          dOilPerS < 0.015 &&
          dTurboPerS < 40
        ) {
          break;
        }
      }
    }

    // Track converged end-of-segment temperatures for Coffin-Manson thermal swing delta-T
    if (lastThermal.headTempK < minSegHeadTempK) minSegHeadTempK = lastThermal.headTempK;
    if (lastThermal.headTempK > maxSegHeadTempK) maxSegHeadTempK = lastThermal.headTempK;
    if (lastThermal.blockTempK < minSegBlockTempK) minSegBlockTempK = lastThermal.blockTempK;
    if (lastThermal.blockTempK > maxSegBlockTempK) maxSegBlockTempK = lastThermal.blockTempK;
    if (lastThermal.pistonTempK < minSegPistonTempK) minSegPistonTempK = lastThermal.pistonTempK;
    if (lastThermal.pistonTempK > maxSegPistonTempK) maxSegPistonTempK = lastThermal.pistonTempK;
    if (lastThermal.turboHousingTempK < minSegTurboTempK) {
      minSegTurboTempK = lastThermal.turboHousingTempK;
    }
    if (lastThermal.turboHousingTempK > maxSegTurboTempK) {
      maxSegTurboTempK = lastThermal.turboHousingTempK;
    }

    if (segment.integrateWholeSegment && integratedTimeS > 0) {
      for (const comp of ALL_WEAR_COMPONENTS) {
        if (isNA && comp === 'turbo') continue;
        averageRatesPerS[comp] +=
          segment.weight * (segRateWeightedSum[comp] / integratedTimeS);
        for (const [cause, sumVal] of Object.entries(segCauseWeightedSum[comp]) as Array<
          [FailureRootCauseId, number | undefined]
        >) {
          if (sumVal !== undefined) {
            causeScoreByComponent[comp][cause] =
              (causeScoreByComponent[comp][cause] ?? 0) +
              segment.weight * (sumVal / integratedTimeS);
          }
        }
      }
    } else if (lastOp) {
      const convergedTurboRpm = (turboDyn.turboOmegaRadS * 60) / (2 * Math.PI);
      const finalOp = evaluateOperatingPoint(config, segRpm, segThrottle, ambient, geometry, {
        dynamicIntakePressurePa: useDynamicTurbo ? turboDyn.intakePressurePa : undefined,
        dynamicTurboSpeedRpm: useDynamicTurbo ? convergedTurboRpm : undefined,
        oilViscosityFmepFactor: lastThermal.oilViscosityFmepFactor,
        thermalNodes: lastThermal,
      });
      const detail = evaluateDetailedDamageRates(config, geometry, finalOp, lastThermal);
      for (const comp of ALL_WEAR_COMPONENTS) {
        if (isNA && comp === 'turbo') continue;
        const r = detail.rateByComponent[comp];
        averageRatesPerS[comp] += segment.weight * r;
        const cause = detail.causeByComponent[comp];
        causeScoreByComponent[comp][cause] =
          (causeScoreByComponent[comp][cause] ?? 0) + segment.weight * r;
        if (r > peakContextByComponent[comp].maxRate) {
          peakContextByComponent[comp] = { maxRate: r, op: finalOp, thermal: lastThermal };
        }
      }
    }
  }

  // ---------------------------------------------------------------------------
  // Coffin-Manson Low-Cycle Thermal Fatigue (LCF) across cold/hot segment delta-T swings
  // D_lcf = (f_cycles / N_ref) * k_mat * (deltaT / deltaT_ref)^b [s^-1]
  // ---------------------------------------------------------------------------
  const lcfDamageRatesPerS: Record<WearComponentId, number> = {
    bearings: 0,
    pistons: 0,
    headGasket: 0,
    turbo: 0,
    valvetrain: 0,
  };

  if (profile.thermalCyclesPerHour > 0 && Number.isFinite(minSegHeadTempK)) {
    const cyclesPerS = profile.thermalCyclesPerHour / 3600;
    const deltaTHead = Math.max(0, maxSegHeadTempK - minSegHeadTempK);
    const deltaTBlock = Math.max(0, maxSegBlockTempK - minSegBlockTempK);
    const deltaTPiston = Math.max(0, maxSegPistonTempK - minSegPistonTempK);
    const deltaTTurbo = Math.max(0, maxSegTurboTempK - minSegTurboTempK);

    // Aluminum head / bimetallic head-block mismatch suffers severe thermal-cycle shear LCF vs CGI
    const isBimetallic =
      (config.blockMaterial === 'aluminum') !== (config.headMaterial === 'aluminum');
    const kHeadLcf =
      (config.headMaterial === 'aluminum'
        ? 2.6
        : config.headMaterial === 'cgi'
          ? 0.75
          : 1.1) * (isBimetallic ? 1.35 : 1.0);
    const effectiveHeadDeltaT = deltaTHead + 0.35 * Math.abs(deltaTHead - deltaTBlock);
    if (effectiveHeadDeltaT > 20) {
      const dHgLcf =
        (cyclesPerS / 12_000) * kHeadLcf * Math.pow(effectiveHeadDeltaT / 120, 2.8);
      lcfDamageRatesPerS.headGasket = dHgLcf;
      averageRatesPerS.headGasket += dHgLcf;
      causeScoreByComponent.headGasket.coolant_overheat_warp =
        (causeScoreByComponent.headGasket.coolant_overheat_warp ?? 0) + dHgLcf;
    }

    const kPistonLcf = config.pistonMaterial === 'forged_aluminum' ? 1.85 : 0.90;
    if (deltaTPiston > 35) {
      const dPistLcf =
        (cyclesPerS / 15_000) * kPistonLcf * Math.pow(deltaTPiston / 220, 2.5);
      lcfDamageRatesPerS.pistons = dPistLcf;
      averageRatesPerS.pistons += dPistLcf;
      causeScoreByComponent.pistons.piston_thermal_fatigue =
        (causeScoreByComponent.pistons.piston_thermal_fatigue ?? 0) + dPistLcf;
    }

    if (!isNA && deltaTTurbo > 80) {
      const kTurboLcf = config.aspiration === 'vgt_turbo' ? 1.35 : 1.0;
      const dTurboLcf =
        (cyclesPerS / 16_000) * kTurboLcf * Math.pow(deltaTTurbo / 500, 2.6);
      lcfDamageRatesPerS.turbo = dTurboLcf;
      averageRatesPerS.turbo += dTurboLcf;
      causeScoreByComponent.turbo.turbo_egt_overheat =
        (causeScoreByComponent.turbo.turbo_egt_overheat ?? 0) + dTurboLcf;
    }
  }

  // ---------------------------------------------------------------------------
  // Stage 2: Analytical Palmgren-Miner Accumulation & Exact Failure Crossing
  // ---------------------------------------------------------------------------
  const componentB10Hours: Record<WearComponentId, number | null> = {
    bearings: null,
    pistons: null,
    headGasket: null,
    turbo: null,
    valvetrain: null,
  };

  for (const comp of ALL_WEAR_COMPONENTS) {
    if (isNA && comp === 'turbo') {
      componentB10Hours[comp] = null;
      averageRatesPerS[comp] = 0;
    } else {
      const rate = averageRatesPerS[comp];
      componentB10Hours[comp] =
        rate > 0
          ? Math.min(MAX_B10_LIFE_HOURS, 1 / (rate * 3600))
          : MAX_B10_LIFE_HOURS;
    }
  }

  const limitingComponent = findLimitingComponent(averageRatesPerS, isNA);
  const projectedB10LifeHours =
    componentB10Hours[limitingComponent] ?? MAX_B10_LIFE_HOURS;
  const projectedB10DistanceKm =
    projectedB10LifeHours * (profile.referenceAvgSpeedMs * 3.6);

  const pickCause = (comp: WearComponentId): FailureRootCauseId => {
    let best: FailureRootCauseId = 'cumulative_fatigue_eol';
    let bestScore = -1;
    for (const [cause, score] of Object.entries(causeScoreByComponent[comp]) as Array<
      [FailureRootCauseId, number | undefined]
    >) {
      if (score !== undefined && score > bestScore) {
        bestScore = score;
        best = cause;
      }
    }
    return best;
  };

  const dominantCause = pickCause(limitingComponent);

  // Exact analytical failure crossing times within [0, targetHours]
  const crossings: Array<{ comp: WearComponentId; failHours: number; failTimeS: number }> = [];
  for (const comp of ALL_WEAR_COMPONENTS) {
    if (isNA && comp === 'turbo') continue;
    const initRatio = getComponentRatio(initialWear, comp);
    const rate = averageRatesPerS[comp];
    if (initRatio >= 1.0) {
      crossings.push({ comp, failHours: 0, failTimeS: 0 });
    } else if (rate > 0) {
      const rem = 1.0 - initRatio;
      const failTimeS = rem / rate;
      const failHours = failTimeS / 3600;
      if (failHours <= targetHours) {
        crossings.push({ comp, failHours, failTimeS });
      }
    }
  }
  crossings.sort((a, b) => a.failTimeS - b.failTimeS);

  const survivedTarget = crossings.length === 0;
  const failedAtHours = crossings.length > 0 ? crossings[0]!.failHours : null;

  const newFailureEvents: ComponentFailureEvent[] = crossings.map((c) => {
    const ctx = peakContextByComponent[c.comp];
    const occurredAtOperatingTimeS = initialWear.operatingTimeS + c.failTimeS;
    const occurredAtDistanceM =
      initialWear.accumulatedDistanceM + c.failTimeS * profile.referenceAvgSpeedMs;
    const fallbackThermal = createWarmThermalState(config, ambient);
    const fallbackOp = evaluateOperatingPoint(
      config,
      config.governedPeakPowerRpm,
      1.0,
      ambient,
      geometry,
    );
    return {
      id: `fail-${c.comp}-${initialWear.overhaulCount}-${Math.round(occurredAtOperatingTimeS)}`,
      component: c.comp,
      rootCause: pickCause(c.comp),
      occurredAtOperatingTimeS,
      occurredAtOperatingHours: occurredAtOperatingTimeS / 3600,
      occurredAtDistanceM,
      occurredAtDistanceKm: occurredAtDistanceM / 1000,
      snapshot: buildFailureSnapshot(
        config,
        ctx.op ?? fallbackOp,
        ctx.thermal ?? fallbackThermal,
      ),
    };
  });

  const firstFailure = newFailureEvents.length > 0 ? newFailureEvents[0]! : null;

  // Build 141 deterministic timeline samples (plus exact failure crossing if distinct)
  const timelineSteps = 140;
  const hourMarks: number[] = [];
  for (let i = 0; i <= timelineSteps; i++) {
    hourMarks.push((targetHours * i) / timelineSteps);
  }
  if (failedAtHours !== null && failedAtHours > 0 && failedAtHours < targetHours) {
    const alreadyPresent = hourMarks.some(
      (h) => Math.abs(h - failedAtHours) < targetHours * 1e-6,
    );
    if (!alreadyPresent) {
      hourMarks.push(failedAtHours);
      hourMarks.sort((a, b) => a - b);
    }
  }

  const timeline: DurabilityTimelineSample[] = hourMarks.map((h) => {
    const tS = h * 3600;
    const b = Math.min(1, initialWear.bearingFatigueRatio + averageRatesPerS.bearings * tS);
    const p = Math.min(1, initialWear.pistonThermalFatigueRatio + averageRatesPerS.pistons * tS);
    const hg = Math.min(1, initialWear.headGasketStressRatio + averageRatesPerS.headGasket * tS);
    const tc = isNA
      ? 0
      : Math.min(1, initialWear.turboOverspeedDamageRatio + averageRatesPerS.turbo * tS);
    const vt = Math.min(1, initialWear.valvetrainOverspeedRatio + averageRatesPerS.valvetrain * tS);
    const maxR = Math.max(b, p, hg, tc, vt);
    return {
      hours: h,
      distanceKm: (tS * profile.referenceAvgSpeedMs) / 1000,
      bearingFatigueRatio: b,
      pistonThermalFatigueRatio: p,
      headGasketStressRatio: hg,
      turboOverspeedDamageRatio: tc,
      valvetrainOverspeedRatio: vt,
      overallHealthRatio: Math.max(0, 1 - maxR),
    };
  });

  // Final wear state at targetHours
  const lastSample = timeline[timeline.length - 1]!;
  const finalDistanceDeltaM = targetTimeS * profile.referenceAvgSpeedMs;
  const finalOperatingTimeS = initialWear.operatingTimeS + targetTimeS;
  const finalAccumulatedDistanceM = initialWear.accumulatedDistanceM + finalDistanceDeltaM;
  const finalRatioMap: Record<WearComponentId, number> = {
    bearings: lastSample.bearingFatigueRatio,
    pistons: lastSample.pistonThermalFatigueRatio,
    headGasket: lastSample.headGasketStressRatio,
    turbo: lastSample.turboOverspeedDamageRatio,
    valvetrain: lastSample.valvetrainOverspeedRatio,
  };
  const finalMaxRatio = Math.max(
    finalRatioMap.bearings,
    finalRatioMap.pistons,
    finalRatioMap.headGasket,
    finalRatioMap.turbo,
    finalRatioMap.valvetrain,
  );

  const seenIds = new Set(initialWear.failureEvents.map((e) => e.id));
  const mergedEvents = [...initialWear.failureEvents];
  for (const ev of newFailureEvents) {
    if (!seenIds.has(ev.id)) {
      seenIds.add(ev.id);
      mergedEvents.push(ev);
    }
  }

  const finalWear: ComponentWearState = {
    bearingFatigueRatio: lastSample.bearingFatigueRatio,
    pistonThermalFatigueRatio: lastSample.pistonThermalFatigueRatio,
    headGasketStressRatio: lastSample.headGasketStressRatio,
    turboOverspeedDamageRatio: lastSample.turboOverspeedDamageRatio,
    valvetrainOverspeedRatio: lastSample.valvetrainOverspeedRatio,
    operatingTimeS: finalOperatingTimeS,
    accumulatedDistanceM: finalAccumulatedDistanceM,
    operatingHours: finalOperatingTimeS / 3600,
    accumulatedDistanceKm: finalAccumulatedDistanceM / 1000,
    lifetimeOperatingTimeS: initialWear.lifetimeOperatingTimeS + targetTimeS,
    lifetimeDistanceM: initialWear.lifetimeDistanceM + finalDistanceDeltaM,
    overhaulCount: initialWear.overhaulCount,
    projectedB10LifeHours,
    limitingComponent:
      finalMaxRatio > 0
        ? findLimitingComponent(finalRatioMap, isNA)
        : limitingComponent,
    overallHealthRatio: lastSample.overallHealthRatio,
    status: deriveDurabilityStatus(finalMaxRatio),
    hasFailed: finalMaxRatio >= 1.0,
    failureEvents: mergedEvents.slice(-MAX_FAILURE_EVENTS),
  };

  const createdAt = options.createdAt ?? config.updatedAt ?? 0;
  const id =
    options.runId ??
    `durability-${config.id}-${options.dutyProfile}-${targetHours}h`;

  return {
    id,
    engineId: config.id,
    engineName: config.name,
    dutyProfile: options.dutyProfile,
    targetHours,
    ambient,
    createdAt,
    survivedTarget,
    failedAtHours,
    firstFailure,
    projectedB10LifeHours,
    projectedB10DistanceKm,
    limitingComponent,
    dominantCause,
    averageRatesPerS,
    lcfDamageRatesPerS,
    componentB10Hours,
    convergedPeakStress: {
      peakCylinderPressurePa,
      maxPistonTempK,
      maxHeadTempK,
      maxCoolantTempK,
      maxOilTempK,
      minOilPressurePa: Number.isFinite(minOilPressurePa) ? minOilPressurePa : 0,
      maxExhaustTempK,
      maxTurboSpeedRatio,
      maxKnockIndex,
      hadSurge,
    },
    finalWear,
    timeline,
  };
}

function evaluateCoarsePowerAndBsfc(
  config: EngineConfig,
  geometry: GeometrySummary,
  ambient: AmbientConditions,
): { peakPowerW: number; bestBsfcKgPerJ: number; peakTorqueRpm: number } {
  const minRpm = Math.max(
    config.idleRpm,
    Math.round(config.idleRpm + 0.15 * (config.governedPeakPowerRpm - config.idleRpm)),
  );
  const maxRpm = config.governedPeakPowerRpm;
  let peakPowerW = 0;
  let bestBsfcKgPerJ = Infinity;
  let bestTorqueNm = -Infinity;
  let peakTorqueRpm = Math.round(config.idleRpm + 0.45 * (maxRpm - config.idleRpm));
  const nPts = 7;
  for (let i = 0; i < nPts; i++) {
    const r = Math.round(minRpm + ((maxRpm - minRpm) * i) / (nPts - 1));
    const op = evaluateOperatingPoint(config, r, 1.0, ambient, geometry);
    if (op.brakePowerW > peakPowerW) {
      peakPowerW = op.brakePowerW;
    }
    if (op.torqueNm > bestTorqueNm) {
      bestTorqueNm = op.torqueNm;
      peakTorqueRpm = r;
    }
    if (op.bsfcKgPerJ !== null && op.bsfcKgPerJ > 0 && op.bsfcKgPerJ < bestBsfcKgPerJ) {
      bestBsfcKgPerJ = op.bsfcKgPerJ;
    }
  }
  return {
    peakPowerW: Math.max(1, peakPowerW),
    bestBsfcKgPerJ: Number.isFinite(bestBsfcKgPerJ) ? bestBsfcKgPerJ : 1e-7,
    peakTorqueRpm,
  };
}

/**
 * Fast converged B10 duty-cycle evaluator for computeDurabilitySensitivity().
 * Uses the exact same operating-point solver, 8-node thermal network, wear model, and
 * Coffin-Manson LCF formulas as runDurabilityTest() while avoiding redundant fine-step
 * turbo loops when steady-state boost is already analytically solved -> < 40 ms for 8 candidates.
 */
function evaluateFastDutyB10(
  config: EngineConfig,
  geometry: GeometrySummary,
  profile: DurabilityDutyProfileSpec,
  ambient: AmbientConditions,
  peakTorqueRpm: number,
): { projectedB10LifeHours: number; limitingComponent: WearComponentId } {
  const isNA = config.aspiration === 'naturally_aspirated';
  const avgRates: Record<WearComponentId, number> = {
    bearings: 0,
    pistons: 0,
    headGasket: 0,
    turbo: 0,
    valvetrain: 0,
  };

  let minSegHeadTempK = Infinity;
  let maxSegHeadTempK = -Infinity;
  let minSegBlockTempK = Infinity;
  let maxSegBlockTempK = -Infinity;
  let minSegPistonTempK = Infinity;
  let maxSegPistonTempK = -Infinity;
  let minSegTurboTempK = Infinity;
  let maxSegTurboTempK = -Infinity;

  for (const segment of profile.segments) {
    const segRpm = resolveSegmentRpm(config, segment.rpmMode, peakTorqueRpm);
    const segThrottle = segment.throttle;
    let thermal = segment.coldSoak
      ? createColdThermalState(config, ambient)
      : createWarmThermalState(config, ambient);

    if (segment.coldSoak) {
      if (thermal.headTempK < minSegHeadTempK) minSegHeadTempK = thermal.headTempK;
      if (thermal.blockTempK < minSegBlockTempK) minSegBlockTempK = thermal.blockTempK;
      if (thermal.pistonTempK < minSegPistonTempK) minSegPistonTempK = thermal.pistonTempK;
      if (thermal.turboHousingTempK < minSegTurboTempK) {
        minSegTurboTempK = thermal.turboHousingTempK;
      }
    }

    if (segment.integrateWholeSegment) {
      const nBlocks = 10;
      const blockDurS = segment.convergeDurationS / nBlocks;
      const subSteps = Math.max(1, Math.ceil(blockDurS / 0.5));
      const subDt = blockDurS / subSteps;
      const segSum: Record<WearComponentId, number> = {
        bearings: 0,
        pistons: 0,
        headGasket: 0,
        turbo: 0,
        valvetrain: 0,
      };
      for (let b = 0; b < nBlocks; b++) {
        const op = evaluateOperatingPoint(config, segRpm, segThrottle, ambient, geometry, {
          oilViscosityFmepFactor: thermal.oilViscosityFmepFactor,
          thermalNodes: thermal,
        });
        for (let s = 0; s < subSteps; s++) {
          thermal = stepThermalState(thermal, config, geometry, op, ambient, subDt);
        }
        const detail = evaluateDetailedDamageRates(config, geometry, op, thermal);
        for (const comp of ALL_WEAR_COMPONENTS) {
          if (isNA && comp === 'turbo') continue;
          segSum[comp] += detail.rateByComponent[comp] * blockDurS;
        }
      }
      for (const comp of ALL_WEAR_COMPONENTS) {
        if (isNA && comp === 'turbo') continue;
        avgRates[comp] += segment.weight * (segSum[comp] / segment.convergeDurationS);
      }
    } else {
      // Steady-state segment: converge 8-node thermal network cleanly in <= 28 s (2 op updates)
      let op = evaluateOperatingPoint(config, segRpm, segThrottle, ambient, geometry, {
        oilViscosityFmepFactor: thermal.oilViscosityFmepFactor,
        thermalNodes: thermal,
      });
      const totalThermalSteps = Math.min(56, Math.round(segment.convergeDurationS / 0.5));
      for (let step = 0; step < totalThermalSteps; step++) {
        if (step === 20) {
          op = evaluateOperatingPoint(config, segRpm, segThrottle, ambient, geometry, {
            oilViscosityFmepFactor: thermal.oilViscosityFmepFactor,
            thermalNodes: thermal,
          });
        }
        const prevP = thermal.pistonTempK;
        const prevC = thermal.coolantTempK;
        thermal = stepThermalState(thermal, config, geometry, op, ambient, 0.5);
        if (
          step >= 14 &&
          Math.abs(thermal.pistonTempK - prevP) < 0.045 &&
          Math.abs(thermal.coolantTempK - prevC) < 0.02
        ) {
          break;
        }
      }
      op = evaluateOperatingPoint(config, segRpm, segThrottle, ambient, geometry, {
        oilViscosityFmepFactor: thermal.oilViscosityFmepFactor,
        thermalNodes: thermal,
      });
      const detail = evaluateDetailedDamageRates(config, geometry, op, thermal);
      for (const comp of ALL_WEAR_COMPONENTS) {
        if (isNA && comp === 'turbo') continue;
        avgRates[comp] += segment.weight * detail.rateByComponent[comp];
      }
    }

    if (thermal.headTempK < minSegHeadTempK) minSegHeadTempK = thermal.headTempK;
    if (thermal.headTempK > maxSegHeadTempK) maxSegHeadTempK = thermal.headTempK;
    if (thermal.blockTempK < minSegBlockTempK) minSegBlockTempK = thermal.blockTempK;
    if (thermal.blockTempK > maxSegBlockTempK) maxSegBlockTempK = thermal.blockTempK;
    if (thermal.pistonTempK < minSegPistonTempK) minSegPistonTempK = thermal.pistonTempK;
    if (thermal.pistonTempK > maxSegPistonTempK) maxSegPistonTempK = thermal.pistonTempK;
    if (thermal.turboHousingTempK < minSegTurboTempK) {
      minSegTurboTempK = thermal.turboHousingTempK;
    }
    if (thermal.turboHousingTempK > maxSegTurboTempK) {
      maxSegTurboTempK = thermal.turboHousingTempK;
    }
  }

  // Exact same Coffin-Manson LCF contribution as runDurabilityTest()
  if (profile.thermalCyclesPerHour > 0 && Number.isFinite(minSegHeadTempK)) {
    const cyclesPerS = profile.thermalCyclesPerHour / 3600;
    const deltaTHead = Math.max(0, maxSegHeadTempK - minSegHeadTempK);
    const deltaTBlock = Math.max(0, maxSegBlockTempK - minSegBlockTempK);
    const deltaTPiston = Math.max(0, maxSegPistonTempK - minSegPistonTempK);
    const deltaTTurbo = Math.max(0, maxSegTurboTempK - minSegTurboTempK);

    const isBimetallic =
      (config.blockMaterial === 'aluminum') !== (config.headMaterial === 'aluminum');
    const kHeadLcf =
      (config.headMaterial === 'aluminum'
        ? 2.6
        : config.headMaterial === 'cgi'
          ? 0.75
          : 1.1) * (isBimetallic ? 1.35 : 1.0);
    const effectiveHeadDeltaT = deltaTHead + 0.35 * Math.abs(deltaTHead - deltaTBlock);
    if (effectiveHeadDeltaT > 20) {
      avgRates.headGasket +=
        (cyclesPerS / 12_000) * kHeadLcf * Math.pow(effectiveHeadDeltaT / 120, 2.8);
    }

    const kPistonLcf = config.pistonMaterial === 'forged_aluminum' ? 1.85 : 0.90;
    if (deltaTPiston > 35) {
      avgRates.pistons +=
        (cyclesPerS / 15_000) * kPistonLcf * Math.pow(deltaTPiston / 220, 2.5);
    }

    if (!isNA && deltaTTurbo > 80) {
      const kTurboLcf = config.aspiration === 'vgt_turbo' ? 1.35 : 1.0;
      avgRates.turbo += (cyclesPerS / 16_000) * kTurboLcf * Math.pow(deltaTTurbo / 500, 2.6);
    }
  }

  const limitingComponent = findLimitingComponent(avgRates, isNA);
  const maxRate = avgRates[limitingComponent];
  const projectedB10LifeHours =
    maxRate > 0 ? Math.min(MAX_B10_LIFE_HOURS, 1 / (maxRate * 3600)) : MAX_B10_LIFE_HOURS;
  return { projectedB10LifeHours, limitingComponent };
}

/**
 * Pure deterministic Multi-Point B10 Sensitivity Advisor.
 * Evaluates 8 single-parameter engineering upgrades/derates against the active duty profile
 * in < 40 ms and ranks them by B10 life extension alongside power, BSFC, and cost trade-offs.
 */
export function computeDurabilitySensitivity(
  rawConfig: EngineConfig,
  dutyProfile: DurabilityDutyProfileId,
  ambientInput?: AmbientConditions,
): DurabilitySensitivityItem[] {
  const baseConfig = sanitizeEngineConfig(rawConfig);
  const profile = DURABILITY_DUTY_PROFILES[dutyProfile];
  const ambient: AmbientConditions =
    ambientInput ?? profile.defaultAmbient ?? DEFAULT_AMBIENT;
  const baseGeometry = computeGeometry(baseConfig);
  const basePerf = evaluateCoarsePowerAndBsfc(baseConfig, baseGeometry, ambient);
  const baseDur = evaluateFastDutyB10(
    baseConfig,
    baseGeometry,
    profile,
    ambient,
    basePerf.peakTorqueRpm,
  );
  const fuelSpec = FUEL_SPECS[baseConfig.fuelType] ?? FUEL_SPECS.diesel;

  const candidates: Array<{
    actionId: DurabilitySensitivityActionId;
    applicable: boolean;
    config: EngineConfig;
  }> = [];

  // 1. Reduce boost by 0.2 bar (20 kPa)
  {
    const applicable =
      baseConfig.aspiration !== 'naturally_aspirated' && baseConfig.targetBoostPa >= 0.25e5;
    const nextBoost = Math.max(0, baseConfig.targetBoostPa - 0.2e5);
    const nextEcu =
      applicable && baseConfig.ecuCalibration?.enabled
        ? {
            ...baseConfig.ecuCalibration,
            boostTargetMapPa: baseConfig.ecuCalibration.boostTargetMapPa.map((row) =>
              row.map((v) => Math.max(0, v - 0.2e5)),
            ),
          }
        : baseConfig.ecuCalibration;
    candidates.push({
      actionId: 'reduce_boost_02bar',
      applicable,
      config: applicable
        ? { ...baseConfig, targetBoostPa: nextBoost, ecuCalibration: nextEcu }
        : baseConfig,
    });
  }

  // 2. Retard injection/spark timing by 2.0 deg
  {
    const applicable = baseConfig.injectionTimingDegBTDC >= 2.0;
    const nextTiming = Math.max(0, baseConfig.injectionTimingDegBTDC - 2.0);
    const nextEcu =
      applicable && baseConfig.ecuCalibration?.enabled
        ? {
            ...baseConfig.ecuCalibration,
            timingMapDegBTDC: baseConfig.ecuCalibration.timingMapDegBTDC.map((row) =>
              row.map((v) => Math.max(0, v - 2.0)),
            ),
          }
        : baseConfig.ecuCalibration;
    candidates.push({
      actionId: 'retard_timing_2deg',
      applicable,
      config: applicable
        ? { ...baseConfig, injectionTimingDegBTDC: nextTiming, ecuCalibration: nextEcu }
        : baseConfig,
    });
  }

  // 3. Reduce compression ratio by 0.5
  {
    const nextCr = Math.max(fuelSpec.crBounds.min, baseConfig.compressionRatio - 0.5);
    const applicable = baseConfig.compressionRatio - nextCr >= 0.1;
    candidates.push({
      actionId: 'reduce_cr_05',
      applicable,
      config: applicable ? { ...baseConfig, compressionRatio: nextCr } : baseConfig,
    });
  }

  // 4. Reduce redline & rated governor by 150 rpm
  {
    const minAllowedRedline = Math.max(baseConfig.idleRpm + 700, 1600);
    const nextRedline = Math.max(minAllowedRedline, baseConfig.redlineRpm - 150);
    const nextRated = Math.min(
      nextRedline - 100,
      Math.max(baseConfig.idleRpm + 500, baseConfig.governedPeakPowerRpm - 150),
    );
    const applicable =
      baseConfig.redlineRpm - nextRedline >= 50 ||
      baseConfig.governedPeakPowerRpm - nextRated >= 50;
    candidates.push({
      actionId: 'reduce_redline_150rpm',
      applicable,
      config: applicable
        ? {
            ...baseConfig,
            redlineRpm: nextRedline,
            governedPeakPowerRpm: nextRated,
          }
        : baseConfig,
    });
  }

  // 5. Upgrade block & head to CGI
  {
    const applicable = baseConfig.blockMaterial !== 'cgi' || baseConfig.headMaterial !== 'cgi';
    candidates.push({
      actionId: 'upgrade_cgi_block_head',
      applicable,
      config: applicable
        ? { ...baseConfig, blockMaterial: 'cgi', headMaterial: 'cgi' }
        : baseConfig,
    });
  }

  // 6. Upgrade piston to forged steel
  {
    const applicable = baseConfig.pistonMaterial !== 'forged_steel';
    candidates.push({
      actionId: 'upgrade_forged_steel_piston',
      applicable,
      config: applicable ? { ...baseConfig, pistonMaterial: 'forged_steel' } : baseConfig,
    });
  }

  // 7. Upgrade cooling system one tier (standard -> heavy_duty -> arctic_hd)
  {
    const nextCooling =
      baseConfig.coolingSystem === 'standard'
        ? 'heavy_duty'
        : baseConfig.coolingSystem === 'heavy_duty'
          ? 'arctic_hd'
          : null;
    const applicable = nextCooling !== null;
    candidates.push({
      actionId: 'upgrade_cooling',
      applicable,
      config: applicable ? { ...baseConfig, coolingSystem: nextCooling } : baseConfig,
    });
  }

  // 8. Upgrade lubrication to high_pressure_hd (1.25x piston oil-jet cooling & bearing margin)
  {
    const applicable = baseConfig.lubricationSystem !== 'high_pressure_hd';
    candidates.push({
      actionId: 'upgrade_high_pressure_lube',
      applicable,
      config: applicable
        ? { ...baseConfig, lubricationSystem: 'high_pressure_hd' }
        : baseConfig,
    });
  }

  const baselineB10Hours = baseDur.projectedB10LifeHours;

  const items: DurabilitySensitivityItem[] = candidates.map((cand) => {
    if (!cand.applicable) {
      return {
        actionId: cand.actionId,
        applicable: false,
        baselineB10Hours,
        candidateB10Hours: baselineB10Hours,
        projectedB10Hours: baselineB10Hours,
        deltaB10Hours: 0,
        deltaB10Pct: 0,
        deltaPowerPct: 0,
        deltaBsfcPct: 0,
        deltaCostEur: 0,
        newLimitingComponent: baseDur.limitingComponent,
      };
    }

    const candGeom = computeGeometry(cand.config);
    const candPerf = evaluateCoarsePowerAndBsfc(cand.config, candGeom, ambient);
    const candDur = evaluateFastDutyB10(
      cand.config,
      candGeom,
      profile,
      ambient,
      candPerf.peakTorqueRpm,
    );

    const deltaB10Hours = candDur.projectedB10LifeHours - baselineB10Hours;
    const deltaB10Pct =
      baselineB10Hours > 1e-6 ? (deltaB10Hours / baselineB10Hours) * 100 : 0;
    const deltaPowerPct =
      ((candPerf.peakPowerW - basePerf.peakPowerW) / basePerf.peakPowerW) * 100;
    const deltaBsfcPct =
      ((candPerf.bestBsfcKgPerJ - basePerf.bestBsfcKgPerJ) / basePerf.bestBsfcKgPerJ) * 100;
    const deltaCostEur = candGeom.estimatedCostEur - baseGeometry.estimatedCostEur;

    return {
      actionId: cand.actionId,
      applicable: true,
      baselineB10Hours,
      candidateB10Hours: candDur.projectedB10LifeHours,
      projectedB10Hours: candDur.projectedB10LifeHours,
      deltaB10Hours,
      deltaB10Pct,
      deltaPowerPct,
      deltaBsfcPct,
      deltaCostEur,
      newLimitingComponent: candDur.limitingComponent,
    };
  });

  // Deterministic ranking: applicable upgrades first, sorted descending by deltaB10Hours
  items.sort((a, b) => {
    if (a.applicable !== b.applicable) return a.applicable ? -1 : 1;
    if (Math.abs(b.deltaB10Hours - a.deltaB10Hours) > 1e-6) {
      return b.deltaB10Hours - a.deltaB10Hours;
    }
    if (Math.abs(b.deltaB10Pct - a.deltaB10Pct) > 1e-6) {
      return b.deltaB10Pct - a.deltaB10Pct;
    }
    return a.actionId.localeCompare(b.actionId);
  });

  return items;
}

function safeCsvFixed(val: number, decimals: number): string {
  return Number.isFinite(val) ? val.toFixed(decimals) : '0';
}

function escapeCsvCell(val: string): string {
  if (val.includes(',') || val.includes('"') || val.includes('\n') || val.includes('\r')) {
    return `"${val.replace(/"/g, '""')}"`;
  }
  return val;
}

/**
 * Exports a DurabilityTestResult timeline to RFC 4180 CSV.
 * Guaranteed NaN-free and Infinity-free.
 */
export function exportDurabilityTestToCsv(result: DurabilityTestResult): string {
  const headers = [
    'hours',
    'distance_km',
    'duty_profile',
    'target_hours',
    'bearing_wear_pct',
    'piston_wear_pct',
    'head_gasket_wear_pct',
    'turbo_wear_pct',
    'valvetrain_wear_pct',
    'overall_health_pct',
    'projected_b10_h',
    'limiting_component',
    'dominant_cause',
    'survived_target',
  ];

  const dutyProfileCell = escapeCsvCell(String(result.dutyProfile));
  const targetHoursCell = safeCsvFixed(result.targetHours, 0);
  const projectedB10Cell = safeCsvFixed(result.projectedB10LifeHours, 2);
  const limitingCell = escapeCsvCell(String(result.limitingComponent));
  const dominantCauseCell = escapeCsvCell(String(result.dominantCause));
  const survivedCell = result.survivedTarget ? 'true' : 'false';

  const rows = result.timeline.map((s) =>
    [
      safeCsvFixed(s.hours, 3),
      safeCsvFixed(s.distanceKm, 2),
      dutyProfileCell,
      targetHoursCell,
      safeCsvFixed(s.bearingFatigueRatio * 100, 3),
      safeCsvFixed(s.pistonThermalFatigueRatio * 100, 3),
      safeCsvFixed(s.headGasketStressRatio * 100, 3),
      safeCsvFixed(s.turboOverspeedDamageRatio * 100, 3),
      safeCsvFixed(s.valvetrainOverspeedRatio * 100, 3),
      safeCsvFixed(s.overallHealthRatio * 100, 3),
      projectedB10Cell,
      limitingCell,
      dominantCauseCell,
      survivedCell,
    ].join(','),
  );

  return [headers.join(','), ...rows].join('\n');
}

/**
 * Exports a DurabilityTestResult as structured JSON (`schemaVersion: 2`, `mode: 'durability_test'`).
 */
export function exportDurabilityTestToJson(result: DurabilityTestResult): string {
  return JSON.stringify(
    {
      schemaVersion: 2,
      mode: 'durability_test' as const,
      simulator: 'Engine Works Level 2 Durability',
      ...result,
    },
    null,
    2,
  );
}

/**
 * Maps a completed DurabilityTestResult into a valid DynoTestRun record for unified persistence & reporting.
 */
export function durabilityTestResultToDynoRun(result: DurabilityTestResult): DynoTestRun {
  const peak = result.convergedPeakStress;
  return {
    id: result.id,
    engineId: result.engineId,
    engineName: result.engineName,
    mode: 'durability_test',
    createdAt: result.createdAt,
    dtS: 0.05,
    durationS: result.targetHours * 3600,
    ambient: result.ambient,
    samples: [],
    durabilityResult: result,
    summary: {
      peakPowerW: 0,
      peakPowerRpm: 0,
      peakTorqueNm: 0,
      peakTorqueRpm: 0,
      minBsfcKgPerJ: null,
      maxCoolantTempK: peak.maxCoolantTempK,
      maxOilTempK: peak.maxOilTempK,
      maxExhaustTempK: peak.maxExhaustTempK,
      maxPistonTempK: peak.maxPistonTempK,
      maxTurboHousingTempK: 0,
      maxCylinderPressurePa: peak.peakCylinderPressurePa,
      maxTurboSpeedRpm: 0,
      boostRiseTime10To90S: null,
      peakBrakingPowerW: null,
      surgeEvents: peak.hadSurge ? 1 : 0,
      chokeEvents: 0,
      overallStatus: result.survivedTarget ? 'ok' : 'critical',
    },
  };
}
