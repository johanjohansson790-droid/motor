/**
 * Engine Works — Phase 4 Cumulative Component Wear, Fatigue & Durability Types (Internal SI Units)
 *
 * All physical quantities strictly use SI units internally:
 * - Time: s (operatingTimeS, instantB10LifeS, damage rates in s^-1)
 * - Distance: m (accumulatedDistanceM, deltaDistanceM)
 * - Pressure: Pa
 * - Temperature: K
 * - Velocity: m/s
 *
 * Domain-standard derived mirrors (`operatingHours = operatingTimeS / 3600`,
 * `accumulatedDistanceKm = accumulatedDistanceM / 1000`, `projectedB10LifeHours`)
 * are stored alongside SI accumulators for lossless persistence and UI display.
 *
 * Pure deterministic Palmgren-Miner / Arrhenius B10 equivalent model — NOT 3D FEA or stochastic Weibull.
 */

import type { AmbientConditions } from '../types';

export type WearComponentId =
  | 'bearings'
  | 'pistons'
  | 'headGasket'
  | 'turbo'
  | 'valvetrain';

export type FailureRootCauseId =
  | 'bearing_pcp_overload'
  | 'oil_pressure_starvation'
  | 'oil_overheat_thinning'
  | 'cold_oil_high_load'
  | 'piston_thermal_fatigue'
  | 'piston_speed_scuffing'
  | 'si_detonation'
  | 'head_gasket_pcp_blowout'
  | 'coolant_overheat_warp'
  | 'turbo_overspeed'
  | 'turbo_egt_overheat'
  | 'compressor_surge'
  | 'turbo_cold_oil_starvation'
  | 'valvetrain_rpm_overspeed'
  | 'conrod_inertia_overload'
  | 'cumulative_fatigue_eol';

export type DurabilityHealthStatus = 'healthy' | 'worn' | 'critical' | 'failed';

/** Instantaneous deterministic damage rates in SI [s^-1] (fraction of B10 life consumed per second). */
export interface ComponentDamageRates {
  bearingRatePerS: number;
  pistonRatePerS: number;
  headGasketRatePerS: number;
  turboRatePerS: number;
  valvetrainRatePerS: number;
  /** Component with highest instantaneous damage rate (excludes turbo if NA). */
  limitingComponent: WearComponentId;
  /** Instantaneous projected B10 life in SI seconds (capped at 7.2e8 s = 200,000 h; null if stopped). */
  instantB10LifeS: number | null;
  /** Derived instantB10LifeS / 3600 (capped at 200,000 h; null if stopped). */
  instantB10LifeHours: number | null;
  /** Dominant physical cause for the limiting component at this operating point. */
  dominantCause: FailureRootCauseId;
}

/** Deterministic telemetry snapshot captured at the exact simulation instant a component crosses D >= 1.0. */
export interface ComponentFailureEvent {
  /** Deterministic ID (no wall-clock/RNG): e.g. `fail-${component}-${overhaulCount}-${Math.round(occurredAtOperatingTimeS)}` */
  id: string;
  component: WearComponentId;
  rootCause: FailureRootCauseId;
  /** Simulation time within current overhaul interval (SI s) & derived hours */
  occurredAtOperatingTimeS: number;
  occurredAtOperatingHours: number;
  occurredAtDistanceM: number;
  occurredAtDistanceKm: number;
  /** SI telemetry snapshot explaining the failure */
  snapshot: {
    rpm: number;
    redlineRpm: number;
    peakCylinderPressurePa: number;
    pcpLimitPa: number;
    meanPistonSpeedMs: number;
    pistonTempK: number;
    headTempK: number;
    coolantTempK: number;
    oilTempK: number;
    oilPressurePa: number;
    oilViscosityFmepFactor: number;
    exhaustTempK: number;
    turboHousingTempK: number;
    turboSpeedRatio: number;
    isCompressorSurge: boolean;
    knockIndex: number;
  };
}

/** Expanded Phase 4 Cumulative Component Wear State (preserves all 5 Phase 1-3 fields). */
export interface ComponentWearState {
  /** 0..1 deterministic B10 damage fractions (1.0 = failure) */
  bearingFatigueRatio: number;
  pistonThermalFatigueRatio: number;
  headGasketStressRatio: number;
  turboOverspeedDamageRatio: number;
  valvetrainOverspeedRatio: number;

  /** SI accumulators for current overhaul interval (prevent floating-point drift at dt=10 ms) */
  operatingTimeS: number;
  accumulatedDistanceM: number;
  /** Derived domain-standard mirrors (exact operatingTimeS / 3600 and accumulatedDistanceM / 1000) */
  operatingHours: number;
  accumulatedDistanceKm: number;

  /** Lifetime totals across overhauls (SI) */
  lifetimeOperatingTimeS: number;
  lifetimeDistanceM: number;
  overhaulCount: number;

  /** Latest deterministic B10 projection (hours, null until tested; capped at 200,000 h) */
  projectedB10LifeHours: number | null;
  limitingComponent: WearComponentId;
  /** 1 - max(componentRatios), 0..1 */
  overallHealthRatio: number;
  status: DurabilityHealthStatus;
  hasFailed: boolean;

  /** Deterministic failure log (chronological, capped at 50 entries; zero wall-clock timestamps) */
  failureEvents: ComponentFailureEvent[];
}

/** Additive wear increment produced by a single DynoTestRun or VehicleRunResult. */
export interface ComponentWearDelta {
  deltaBearing: number;
  deltaPiston: number;
  deltaHeadGasket: number;
  deltaTurbo: number;
  deltaValvetrain: number;
  deltaOperatingTimeS: number;
  deltaDistanceM: number;
  /** Mean damage rates over the run -> duty-cycle B10 projection (null if duration = 0). */
  runProjectedB10LifeHours: number | null;
  limitingComponent: WearComponentId;
  dominantCause: FailureRootCauseId;
  peakRates: ComponentDamageRates;
  newFailures: ComponentFailureEvent[];
}

export type DurabilityDutyProfileId =
  | 'rated_continuous'
  | 'hd_long_haul'
  | 'thermal_shock'
  | 'peak_torque_lug';

export type DurabilityTestHorizonHours = 10 | 100 | 1000 | 10000;

export interface DurabilityTestOptions {
  dutyProfile: DurabilityDutyProfileId;
  targetHours: DurabilityTestHorizonHours;
  ambient?: AmbientConditions;
  /** Optional starting wear state (defaults to fresh engine if omitted). */
  initialWear?: ComponentWearState;
  /** Fixed fine-step dtS for Stage 1 thermal/turbo convergence (default 0.05 s). */
  thermalDtS?: number;
  /** Deterministic ID/timestamp overrides for Vitest bit-exactness. */
  runId?: string;
  createdAt?: number;
}

export interface DurabilityTimelineSample {
  hours: number;
  distanceKm: number;
  bearingFatigueRatio: number;
  pistonThermalFatigueRatio: number;
  headGasketStressRatio: number;
  turboOverspeedDamageRatio: number;
  valvetrainOverspeedRatio: number;
  overallHealthRatio: number;
}

export interface DurabilityTestResult {
  id: string;
  engineId: string;
  engineName: string;
  dutyProfile: DurabilityDutyProfileId;
  targetHours: DurabilityTestHorizonHours;
  ambient: AmbientConditions;
  createdAt: number;
  /** True if all 5 components remained < 1.0 through targetHours. */
  survivedTarget: boolean;
  /** Exact analytical/integrated hour of first component reaching 1.0, or null if survived. */
  failedAtHours: number | null;
  firstFailure: ComponentFailureEvent | null;
  /** Duty-cycle weighted B10 projected life in hours (capped at 200,000 h). */
  projectedB10LifeHours: number;
  /** Projected B10 distance in km using profile reference average speed (0 for stationary rated_continuous, 75 km/h for hd_long_haul). */
  projectedB10DistanceKm: number;
  limitingComponent: WearComponentId;
  dominantCause: FailureRootCauseId;
  /** Average cycle-weighted damage rates [s^-1] and per-component projected B10 hours. */
  averageRatesPerS: Record<WearComponentId, number>;
  /** Coffin-Manson low-cycle thermal fatigue (LCF) contribution included in averageRatesPerS [s^-1]. */
  lcfDamageRatesPerS?: Record<WearComponentId, number>;
  componentB10Hours: Record<WearComponentId, number | null>;
  /** Converged peak thermal & mechanical stress observed in Stage 1. */
  convergedPeakStress: {
    peakCylinderPressurePa: number;
    maxPistonTempK: number;
    maxHeadTempK: number;
    maxCoolantTempK: number;
    maxOilTempK: number;
    minOilPressurePa: number;
    maxExhaustTempK: number;
    maxTurboSpeedRatio: number;
    maxKnockIndex: number;
    hadSurge: boolean;
  };
  finalWear: ComponentWearState;
  timeline: DurabilityTimelineSample[];
}

export type DurabilitySensitivityActionId =
  | 'reduce_boost_02bar'
  | 'retard_timing_2deg'
  | 'reduce_cr_05'
  | 'reduce_redline_150rpm'
  | 'upgrade_cgi_block_head'
  | 'upgrade_forged_steel_piston'
  | 'upgrade_cooling'
  | 'upgrade_high_pressure_lube';

/** Single-parameter engineering trade-off entry returned by computeDurabilitySensitivity(). */
export interface DurabilitySensitivityItem {
  actionId: DurabilitySensitivityActionId;
  /** False when the engine already has this upgrade or is already at the parameter floor. */
  applicable: boolean;
  baselineB10Hours: number;
  candidateB10Hours: number;
  /** Alias mirroring candidateB10Hours for UI table compatibility */
  projectedB10Hours: number;
  deltaB10Hours: number;
  deltaB10Pct: number;
  deltaPowerPct: number;
  deltaBsfcPct: number;
  deltaCostEur: number;
  newLimitingComponent: WearComponentId;
}

/** IndexedDB record for STORE_ENGINE_WEAR (`keyPath: 'engineId'`). */
export interface EngineWearRecord {
  engineId: string;
  wear: ComponentWearState;
  updatedAt: number;
}
