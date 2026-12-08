/**
 * Engine Works — Explicit Architectural Boundaries for Phases 2–5
 *
 * These interfaces lock in clean, decoupled contracts between the Simulation Core
 * and upcoming systems without implementing fake or placeholder UI features in Phase 1.
 */

import type { EngineLayout, FuelType, OperatingPointResult } from '../types';

/** Phase 2: Dynamic Level 2 Compressor Map & Turbo Shaft Inertia Contract */
export interface CompressorMapPoint {
  correctedMassFlowKgS: number;
  pressureRatio: number;
  isentropicEfficiency: number;
  turboSpeedRpm: number;
  isSurge: boolean;
  isChoke: boolean;
}

export interface EcuMap2D {
  id: string;
  rpmAxis: number[];
  loadAxis: number[];
  values: number[][];
  unit: string;
}

/** Phase 3: 3D Renderer Synchronization Snapshot (Three.js WebGL 2 / optional WebGPU) */
export interface EngineVisualSnapshot {
  layout: EngineLayout;
  cylinders: number;
  bankAngleDeg: number;
  boreM: number;
  strokeM: number;
  conRodLengthM: number;
  crankAngleDeg: number;
  rpm: number;
  throttle: number;
  exhaustTempK: number;
  coolantTempK: number;
  boostGaugePa: number;
  firingOrder: number[];
}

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
}

/** Phase 4: Component Wear & Fatigue Accumulator Contract */
export interface ComponentWearState {
  bearingFatigueRatio: number; // 0..1 (1 = failure)
  pistonThermalFatigueRatio: number;
  headGasketStressRatio: number;
  turboOverspeedDamageRatio: number;
  operatingHours: number;
}

/** Phase 5: Career & Economy Domain Contract */
export interface CompanyStateContract {
  year: number; // 1980..2050
  cashEur: number;
  reputationScore: number;
  activeContractIds: string[];
  unlockedTechIds: string[];
}

/** Helper to project an OperatingPointResult into the Phase 3 procedural audio snapshot. */
export function toAudioSnapshot(
  op: OperatingPointResult,
  layout: EngineLayout,
  cylinders: number,
  firingOrder: number[],
  fuelType: FuelType,
  displacementM3: number,
  injectionPressurePa?: number,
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
  };
}
