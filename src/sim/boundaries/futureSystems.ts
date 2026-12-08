/**
 * Engine Works — Explicit Architectural Boundaries for Phases 2–5
 *
 * These interfaces lock in clean, decoupled contracts between the Simulation Core
 * and upcoming systems without implementing fake or placeholder UI features in Phase 1.
 */

import type {
  AspirationType,
  EngineLayout,
  FuelType,
  OperatingPointResult,
} from '../types';

/** Starter cranking / catch-fire phase for procedural audio synthesis */
export type StarterPhase = 'none' | 'cranking' | 'catch_fire';

/** Phase 3: Procedural Web Audio Synthesis Parameter Snapshot */
export interface EngineAudioSnapshot {
  layout: EngineLayout;
  cylinders: number;
  firingOrder: number[];
  fuelType: FuelType;
  displacementM3: number;
  rpm: number;
  loadRatio: number;
  boostGaugePa: number;
  exhaustPressurePa: number;
  isEngineBraking: boolean;
  turboSpeedRpm?: number;
  isSurge?: boolean;
  knockIndex?: number;
  peakCylinderPressurePa?: number;
  meanPistonSpeedMs?: number;
  injectionPressurePa?: number;
  /** Rate of throttle change (d(throttle)/dt in 1/s); negative on rapid lift-off */
  throttleDeltaPerS?: number;
  /** True while an automated manual transmission (AMT) shift torque-cut is active */
  isShifting?: boolean;
  /** Active transmission gear (1-based) during vehicle playback */
  activeGear?: number;
  /** Starter motor cranking / catch-fire transient phase */
  starterPhase?: StarterPhase;
  /** Relative exhaust aftertreatment/muffler restriction factor (0.75 free-flow .. 1.40 heavy DPF+SCR) */
  exhaustRestrictionFactor?: number;
  /** Engine aspiration architecture for exhaust damping & wastegate flutter gating */
  aspiration?: AspirationType;
}

/** Phase 4: Component Wear & Fatigue Accumulator Contract (single source of truth in durabilityTypes.ts) */
export type { ComponentWearState } from '../durability/durabilityTypes';

/** Phase 5: Career & Economy Domain Contract */
export interface CompanyStateContract {
  year: number; // 1980..2050
  cashEur: number;
  reputationScore: number;
  activeContractIds: string[];
  unlockedTechIds: string[];
}

export type EngineAudioSnapshotExtras = Partial<
  Pick<
    EngineAudioSnapshot,
    | 'throttleDeltaPerS'
    | 'isShifting'
    | 'activeGear'
    | 'starterPhase'
    | 'exhaustRestrictionFactor'
    | 'aspiration'
  >
>;

/** Helper to project an OperatingPointResult into the Phase 3 procedural audio snapshot. */
export function toAudioSnapshot(
  op: OperatingPointResult,
  layout: EngineLayout,
  cylinders: number,
  firingOrder: number[],
  fuelType: FuelType,
  displacementM3: number,
  injectionPressurePa?: number,
  extras?: EngineAudioSnapshotExtras,
): EngineAudioSnapshot {
  return {
    layout,
    cylinders,
    firingOrder,
    fuelType,
    displacementM3,
    rpm: op.rpm,
    loadRatio: op.throttle,
    boostGaugePa: op.boostGaugePa,
    exhaustPressurePa: op.exhaustPressurePa,
    isEngineBraking: op.torqueNm < 0,
    turboSpeedRpm: op.compressor.turboSpeedRpm,
    isSurge: op.compressor.isSurge,
    knockIndex: op.knockIndex,
    peakCylinderPressurePa: op.peakCylinderPressurePa,
    meanPistonSpeedMs: op.meanPistonSpeedMs,
    injectionPressurePa,
    ...extras,
  };
}
