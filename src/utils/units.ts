import { PHYSICS } from '../sim/constants';
import type { FuelType } from '../sim/types';

export type PowerUnitPreference = 'hk' | 'kW';
export type PressureUnitPreference = 'bar' | 'MPa';

export interface UnitPreferences {
  power: PowerUnitPreference;
  pressure: PressureUnitPreference;
}

export const DEFAULT_UNIT_PREFERENCES: UnitPreferences = {
  power: 'hk',
  pressure: 'bar',
};

export function msToKmh(ms: number): number {
  return ms * 3.6;
}

export function mToKm(m: number): number {
  return m / 1000;
}

export function m3PerMToLitersPer100Km(m3PerM: number): number {
  return m3PerM * 1e8;
}

export function kgPerMToKgPer100Km(kgPerM: number): number {
  return kgPerM * 1e5;
}

export function kgPerMToGramsPerKm(kgPerM: number): number {
  return kgPerM * 1e6;
}

export function jPerMToKwhPer100Km(jPerM: number): number {
  return (jPerM * 1e5) / 3.6e6;
}

/** Exact SI-to-presentation conversion helpers (never used inside src/sim/). */
export const Units = {
  mToMm: (m: number): number => m * 1000,
  mmToM: (mm: number): number => mm / 1000,
  mToKm,
  msToKmh,
  m3ToLiters: (m3: number): number => m3 * 1000,
  m3PerMToLitersPer100Km,
  kgPerMToKgPer100Km,
  kgPerMToGramsPerKm,
  jPerMToKwhPer100Km,
  paToBar: (pa: number): number => pa / 1e5,
  barToPa: (bar: number): number => bar * 1e5,
  paToMPa: (pa: number): number => pa / 1e6,
  mpaToPa: (mpa: number): number => mpa * 1e6,
  kelvinToCelsius: (k: number): number => k - 273.15,
  celsiusToKelvin: (c: number): number => c + 273.15,
  wattsToKw: (w: number): number => w / 1000,
  wattsToMetricHp: (w: number): number => w / PHYSICS.METRIC_HP_WATTS,
  bsfcKgPerJToGkWh: (kgPerJ: number | null): number | null =>
    kgPerJ !== null && Number.isFinite(kgPerJ) ? kgPerJ * 3.6e9 : null,
  kgPerSToKgPerH: (kgS: number): number => kgS * 3600,
  m3PerSToLitersPerH: (m3S: number): number => m3S * 3.6e6,
  kgToMg: (kg: number): number => kg * 1e6,
  mgToKg: (mg: number): number => mg / 1e6,
  specificCo2KgPerJToGkWh: (kgPerJ: number | null): number | null =>
    kgPerJ !== null && Number.isFinite(kgPerJ) ? kgPerJ * 3.6e9 : null,
};

export function formatPowerPrimary(watts: number, pref: PowerUnitPreference): string {
  if (pref === 'kW') {
    return `${Units.wattsToKw(watts).toFixed(0)} kW`;
  }
  return `${Units.wattsToMetricHp(watts).toFixed(0)} hk`;
}

export function formatPowerDual(watts: number, pref: PowerUnitPreference): string {
  const kw = Units.wattsToKw(watts).toFixed(0);
  const hk = Units.wattsToMetricHp(watts).toFixed(0);
  return pref === 'kW' ? `${kw} kW (${hk} hk)` : `${hk} hk (${kw} kW)`;
}

export function formatPressure(pa: number, pref: PressureUnitPreference, decimals = 1): string {
  if (pref === 'MPa') {
    return `${Units.paToMPa(pa).toFixed(Math.max(2, decimals))} MPa`;
  }
  return `${Units.paToBar(pa).toFixed(decimals)} bar`;
}

export function formatTempC(kelvin: number, decimals = 0): string {
  return `${Units.kelvinToCelsius(kelvin).toFixed(decimals)} °C`;
}

export function formatBsfc(kgPerJ: number | null): string {
  const val = Units.bsfcKgPerJToGkWh(kgPerJ);
  if (val === null) return '—';
  return `${val.toFixed(1)} g/kWh`;
}

const GASEOUS_FUELS: ReadonlySet<FuelType> = new Set(['lng_dual_fuel', 'cng', 'hydrogen']);

/**
 * Formats vehicle fuel economy in domain-appropriate primary units:
 * - Gaseous fuels (LNG Dual-Fuel, CNG, Hydrogen): kg/100 km
 * - Liquid fuels (Diesel, Gasoline, E85): L/100 km
 */
export function formatFuelEconomy(
  fuelVolumePerM: number,
  fuelMassPerM: number,
  fuelType: FuelType,
  decimals = 1
): string {
  if (GASEOUS_FUELS.has(fuelType)) {
    if (!Number.isFinite(fuelMassPerM) || fuelMassPerM < 0) return '—';
    return `${kgPerMToKgPer100Km(fuelMassPerM).toFixed(decimals)} kg/100 km`;
  }
  if (!Number.isFinite(fuelVolumePerM) || fuelVolumePerM < 0) return '—';
  return `${m3PerMToLitersPer100Km(fuelVolumePerM).toFixed(decimals)} L/100 km`;
}

function formatSpacedInt(value: number): string {
  return Math.round(value)
    .toString()
    .replace(/\B(?=(\d{3})+(?!\d))/g, ' ');
}

/**
 * Formats operating or B10 durability hours cleanly:
 * - null / non-finite / negative -> '—'
 * - 0 -> '0 h'
 * - < 1 min -> '<N> s'
 * - < 1 h -> '<N> min' (e.g. '42 min')
 * - 1..99.9 h -> integer or 1-decimal h (e.g. '2.3 h', '10 h')
 * - >= 100 h -> space-grouped integer h (e.g. '18 955 h')
 */
export function formatHours(hours: number | null): string {
  if (hours === null || !Number.isFinite(hours) || hours < 0) return '—';
  if (hours === 0) return '0 h';
  if (hours < 1 / 60) {
    return `${Math.max(1, Math.round(hours * 3600))} s`;
  }
  if (hours < 1) {
    return `${Math.max(1, Math.round(hours * 60))} min`;
  }
  if (hours < 100) {
    const rounded = Math.round(hours * 10) / 10;
    return Number.isInteger(rounded) ? `${rounded} h` : `${rounded.toFixed(1)} h`;
  }
  return `${formatSpacedInt(hours)} h`;
}
