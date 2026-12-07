import { PHYSICS } from '../sim/constants';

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

/** Exact SI-to-presentation conversion helpers (never used inside src/sim/). */
export const Units = {
  mToMm: (m: number): number => m * 1000,
  mmToM: (mm: number): number => mm / 1000,
  m3ToLiters: (m3: number): number => m3 * 1000,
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
