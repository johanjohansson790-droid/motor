/**
 * Engine Works — Heavy-Duty Transmissions, Axle Ratios & Vehicle Chassis Presets (Strict SI)
 *
 * Provenance:
 * Transmission ratio spreads, efficiencies, and truck chassis parameters are tagged `calibrated`
 * against public European heavy-duty truck families (Volvo I-Shift / Scania Opticruise / ZF 16S
 * and EU VECTO / Nordic HCT 40t, 64t, 74t combinations).
 */

import { clamp } from '../design/geometry';
import type {
  EngineBrakeMode,
  ShiftStrategyId,
  TransmissionId,
  TransmissionSpec,
  VehicleConfig,
  VehiclePresetId,
} from './vehicleTypes';

export const TRANSMISSION_SPECS: Record<TransmissionId, TransmissionSpec> = {
  amt12_direct: {
    id: 'amt12_direct',
    gears: 12,
    ratios: [14.94, 11.73, 9.04, 7.09, 5.54, 4.35, 3.44, 2.70, 2.08, 1.63, 1.27, 1.00],
    efficiencyByGear: [
      0.945, 0.945, 0.945, 0.945, 0.945, 0.945,
      0.960, 0.960, 0.960, 0.960, 0.960, 0.985,
    ],
    shiftDurationMainS: 0.70,
    shiftDurationSplitS: 0.70,
    drivelineInertiaKgM2: 0.85,
    directGearIndex: 12,
    provenanceTag: 'calibrated',
  },
  amt12_overdrive: {
    id: 'amt12_overdrive',
    gears: 12,
    ratios: [11.73, 9.21, 7.09, 5.57, 4.35, 3.41, 2.70, 2.12, 1.63, 1.28, 1.00, 0.78],
    efficiencyByGear: [
      0.945, 0.945, 0.945, 0.945, 0.945, 0.945,
      0.960, 0.960, 0.960, 0.960, 0.985, 0.968,
    ],
    shiftDurationMainS: 0.70,
    shiftDurationSplitS: 0.70,
    drivelineInertiaKgM2: 0.85,
    directGearIndex: 11,
    provenanceTag: 'calibrated',
  },
  split16_range: {
    id: 'split16_range',
    gears: 16,
    ratios: [
      13.80, 11.54, 9.49, 7.93, 6.53, 5.46, 4.57, 3.82,
      3.02, 2.53, 2.08, 1.74, 1.43, 1.20, 1.00, 0.84,
    ],
    efficiencyByGear: [
      0.940, 0.940, 0.940, 0.940, 0.940, 0.940, 0.940, 0.940,
      0.955, 0.955, 0.955, 0.955, 0.955, 0.955, 0.982, 0.965,
    ],
    shiftDurationMainS: 0.95,
    shiftDurationSplitS: 0.55,
    drivelineInertiaKgM2: 0.95,
    directGearIndex: 15,
    provenanceTag: 'calibrated',
  },
};

export const AXLE_RATIO_PRESETS = [2.31, 2.47, 2.64, 2.85, 3.08, 3.40, 3.73] as const;

export const VEHICLE_PRESETS: Record<Exclude<VehiclePresetId, 'custom'>, VehicleConfig> = {
  eu_40t_semi: {
    presetId: 'eu_40t_semi',
    grossMassKg: 40_000,
    axleCount: 5,
    dragCoefficient: 0.56,
    frontalAreaM2: 9.4, // Cd*A = 5.264 m^2
    rollingResistanceCoeff: 0.0055,
    wheelRadiusM: 0.495, // 315/70 R22.5 loaded rolling radius
    transmissionId: 'amt12_direct',
    axleRatio: 2.47, // ~1059 rpm @ 80 km/h
    shiftStrategy: 'balanced',
    engineBrakeMode: 'veb_plus',
    auxiliaryPowerW: 3_500,
  },
  nordic_64t_modular: {
    presetId: 'nordic_64t_modular',
    grossMassKg: 64_000,
    axleCount: 7,
    dragCoefficient: 0.60,
    frontalAreaM2: 10.0, // Cd*A = 6.00 m^2
    rollingResistanceCoeff: 0.0060,
    wheelRadiusM: 0.506, // 295/80 R22.5
    transmissionId: 'amt12_overdrive',
    axleRatio: 3.40, // ~1112 rpm @ 80 km/h
    shiftStrategy: 'balanced',
    engineBrakeMode: 'veb_plus',
    auxiliaryPowerW: 3_500,
  },
  nordic_74t_hct: {
    presetId: 'nordic_74t_hct',
    grossMassKg: 74_000,
    axleCount: 9,
    dragCoefficient: 0.62,
    frontalAreaM2: 10.2, // Cd*A = 6.324 m^2 (matches gradeCheck.ts)
    rollingResistanceCoeff: 0.0065,
    wheelRadiusM: 0.520, // 315/80 R22.5
    transmissionId: 'split16_range',
    axleRatio: 3.40, // ~1165 rpm @ 80 km/h
    shiftStrategy: 'balanced',
    engineBrakeMode: 'veb_plus',
    auxiliaryPowerW: 3_500,
  },
};

const VALID_SHIFT_STRATEGIES: readonly ShiftStrategyId[] = ['eco', 'balanced', 'power'];
const VALID_ENGINE_BRAKE_MODES: readonly EngineBrakeMode[] = ['veb_plus', 'exhaust_brake', 'off'];

/** Returns the transmission specification for a given ID (falls back to amt12_direct). */
export function getTransmissionSpec(id: TransmissionId): TransmissionSpec {
  return TRANSMISSION_SPECS[id] ?? TRANSMISSION_SPECS.amt12_direct;
}

/**
 * Rear axle mechanical efficiency:
 * - Single-reduction hypoid (< 3.40): 96.5%
 * - Heavy hub-reduction planetary (>= 3.40): 95.5%
 */
export function getAxleEfficiency(axleRatio: number): number {
  return axleRatio >= 3.40 ? 0.955 : 0.965;
}

/** Combined transmission + rear axle mechanical efficiency for 1-based gear index g. */
export function getDrivelineEfficiency(
  spec: TransmissionSpec,
  gear: number,
  axleRatio: number,
): number {
  const idx = Math.min(spec.gears - 1, Math.max(0, Math.round(gear) - 1));
  const etaTrans = spec.efficiencyByGear[idx] ?? 0.95;
  return etaTrans * getAxleEfficiency(axleRatio);
}

/** Returns a fresh clone of a vehicle preset configuration. */
export function getVehiclePreset(id: VehiclePresetId): VehicleConfig {
  if (id === 'custom') {
    return { ...VEHICLE_PRESETS.eu_40t_semi, presetId: 'custom' };
  }
  const preset = VEHICLE_PRESETS[id] ?? VEHICLE_PRESETS.eu_40t_semi;
  return { ...preset };
}

/** Clamps and validates any VehicleConfig into physically safe SI bounds. */
export function sanitizeVehicleConfig(raw: VehicleConfig): VehicleConfig {
  const transmissionId: TransmissionId =
    raw.transmissionId in TRANSMISSION_SPECS ? raw.transmissionId : 'amt12_direct';
  const shiftStrategy: ShiftStrategyId = VALID_SHIFT_STRATEGIES.includes(raw.shiftStrategy)
    ? raw.shiftStrategy
    : 'balanced';
  const engineBrakeMode: EngineBrakeMode = VALID_ENGINE_BRAKE_MODES.includes(raw.engineBrakeMode)
    ? raw.engineBrakeMode
    : 'veb_plus';
  const presetId: VehiclePresetId =
    raw.presetId === 'eu_40t_semi' ||
    raw.presetId === 'nordic_64t_modular' ||
    raw.presetId === 'nordic_74t_hct' ||
    raw.presetId === 'custom'
      ? raw.presetId
      : 'custom';

  return {
    presetId,
    grossMassKg: clamp(raw.grossMassKg, 12_000, 90_000),
    axleCount: Math.round(clamp(raw.axleCount, 2, 10)),
    dragCoefficient: clamp(raw.dragCoefficient, 0.45, 0.85),
    frontalAreaM2: clamp(raw.frontalAreaM2, 6.0, 12.0),
    rollingResistanceCoeff: clamp(raw.rollingResistanceCoeff, 0.0040, 0.0120),
    wheelRadiusM: clamp(raw.wheelRadiusM, 0.42, 0.58),
    transmissionId,
    axleRatio: clamp(raw.axleRatio, 2.31, 3.73),
    shiftStrategy,
    engineBrakeMode,
    auxiliaryPowerW: clamp(
      Number.isFinite(raw.auxiliaryPowerW) ? raw.auxiliaryPowerW : 3_500,
      0,
      20_000,
    ),
  };
}

/**
 * Computes engine speed (rpm) at a given vehicle speed (SI m/s, default 80 km/h = 22.222 m/s)
 * in the specified 1-based gear (defaults to top gear).
 */
export function computeCruiseRpmAtSpeed(
  rawVehicle: VehicleConfig,
  speedMs = 80 / 3.6,
  gear?: number,
): number {
  const vehicle = sanitizeVehicleConfig(rawVehicle);
  const spec = getTransmissionSpec(vehicle.transmissionId);
  const gearIdx =
    gear !== undefined
      ? Math.min(spec.gears - 1, Math.max(0, Math.round(gear) - 1))
      : spec.gears - 1;
  const ratio = spec.ratios[gearIdx] ?? 1.0;
  const safeSpeedMs = Math.max(0, Number.isFinite(speedMs) ? speedMs : 0);
  const wheelOmegaRadS = safeSpeedMs / vehicle.wheelRadiusM;
  const engineOmegaRadS = wheelOmegaRadS * ratio * vehicle.axleRatio;
  return (engineOmegaRadS * 60) / (2 * Math.PI);
}
