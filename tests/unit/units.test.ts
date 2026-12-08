import { describe, expect, it } from 'vitest';
import {
  buildSvgPath,
  buildSvgStepPath,
  SERIES_COLORS,
} from '../../src/components/charts/chartUtils';
import {
  DEFAULT_UNIT_PREFERENCES,
  formatBsfc,
  formatDurationMmSs,
  formatFuelEconomy,
  formatHours,
  formatKm,
  formatPowerDual,
  formatPowerPrimary,
  formatPressure,
  formatSignedPowerDelta,
  formatSignedPressureDelta,
  formatTempC,
  isGaseousFuel,
  jPerMToKwhPer100Km,
  kgPerMToGramsPerKm,
  kgPerMToKgPer100Km,
  m3PerMToLitersPer100Km,
  msToKmh,
  mToKm,
  paToDisplayPressure,
  powerUnitLabel,
  pressureUnitLabel,
  Units,
  wattsToDisplayPower,
} from '../../src/utils/units';

describe('SI-to-Display Unit Conversions & Formatters (units.ts)', () => {
  it('converts lengths, speeds, volumes, pressures, temperatures, power, mass, and BSFC accurately', () => {
    expect(DEFAULT_UNIT_PREFERENCES).toEqual({ power: 'hk', pressure: 'bar' });

    expect(msToKmh(25)).toBeCloseTo(90, 6);
    expect(mToKm(12_500)).toBeCloseTo(12.5, 6);
    expect(m3PerMToLitersPer100Km(3.2e-7)).toBeCloseTo(32, 6);
    expect(kgPerMToKgPer100Km(2.4e-4)).toBeCloseTo(24, 6);
    expect(kgPerMToGramsPerKm(7.6e-4)).toBeCloseTo(760, 6);
    expect(jPerMToKwhPer100Km(10_800)).toBeCloseTo(300, 6);

    expect(Units.mToMm(0.131)).toBeCloseTo(131, 6);
    expect(Units.mmToM(158)).toBeCloseTo(0.158, 6);
    expect(Units.m3ToLiters(0.0128)).toBeCloseTo(12.8, 6);
    expect(Units.paToBar(2.5e5)).toBeCloseTo(2.5, 6);
    expect(Units.barToPa(2.5)).toBeCloseTo(2.5e5, 6);
    expect(Units.paToMPa(220e6)).toBeCloseTo(220, 6);
    expect(Units.mpaToPa(18.5)).toBeCloseTo(18.5e6, 6);
    expect(Units.kelvinToCelsius(298.15)).toBeCloseTo(25, 6);
    expect(Units.celsiusToKelvin(90)).toBeCloseTo(363.15, 6);
    expect(Units.wattsToKw(368_000)).toBeCloseTo(368, 6);
    expect(Units.wattsToMetricHp(367_749.375)).toBeCloseTo(500, 4);
    expect(Units.kgPerSToKgPerH(0.01)).toBeCloseTo(36, 6);
    expect(Units.m3PerSToLitersPerH(1e-5)).toBeCloseTo(36, 6);
    expect(Units.kgToMg(260e-6)).toBeCloseTo(260, 6);
    expect(Units.mgToKg(260)).toBeCloseTo(260e-6, 9);

    // BSFC & Specific CO2
    expect(Units.bsfcKgPerJToGkWh(5.0e-8)).toBeCloseTo(180, 6);
    expect(Units.bsfcKgPerJToGkWh(null)).toBeNull();
    expect(Units.bsfcKgPerJToGkWh(Number.NaN)).toBeNull();
    expect(Units.bsfcKgPerJToGkWh(Number.POSITIVE_INFINITY)).toBeNull();
    expect(Units.specificCo2KgPerJToGkWh(1.6e-7)).toBeCloseTo(576, 6);
    expect(Units.specificCo2KgPerJToGkWh(null)).toBeNull();
  });

  it('converts and formats display pressure (bar / MPa) and power (hk / kW)', () => {
    expect(pressureUnitLabel('bar')).toBe('bar');
    expect(pressureUnitLabel('MPa')).toBe('MPa');
    expect(paToDisplayPressure(25e5, 'bar')).toBeCloseTo(25, 6);
    expect(paToDisplayPressure(25e5, 'MPa')).toBeCloseTo(2.5, 6);

    expect(powerUnitLabel('hk')).toBe('hk');
    expect(powerUnitLabel('kW')).toBe('kW');
    expect(wattsToDisplayPower(368_000, 'kW')).toBeCloseTo(368, 6);
    expect(wattsToDisplayPower(367_749.375, 'hk')).toBeCloseTo(500, 4);

    expect(formatPowerPrimary(368_000, 'kW')).toBe('368 kW');
    expect(formatPowerPrimary(367_749.375, 'hk')).toBe('500 hk');
    expect(formatPowerPrimary(Number.NaN, 'hk')).toBe('—');

    expect(formatPowerDual(368_000, 'kW')).toBe('368 kW (500 hk)');
    expect(formatPowerDual(368_000, 'hk')).toBe('500 hk (368 kW)');
    expect(formatPowerDual(Number.POSITIVE_INFINITY, 'kW')).toBe('—');

    expect(formatPressure(2.35e5, 'bar', 2)).toBe('2.35 bar');
    expect(formatPressure(220e5, 'bar', 0)).toBe('220 bar');
    expect(formatPressure(220e5, 'MPa', 0)).toBe('22.00 MPa'); // enforces >= 2 decimals for MPa
    expect(formatPressure(220e5, 'MPa', 3)).toBe('22.000 MPa');
    expect(formatPressure(Number.NaN, 'bar')).toBe('—');

    expect(formatTempC(363.15)).toBe('90 °C');
    expect(formatTempC(363.65, 1)).toBe('90.5 °C');
    expect(formatTempC(Number.NaN)).toBe('—');

    expect(formatBsfc(5.0e-8)).toBe('180.0 g/kWh');
    expect(formatBsfc(null)).toBe('—');
    expect(formatBsfc(Number.NaN)).toBe('—');
  });

  it('formats signed power and pressure deltas without -0 artifacts and handles non-finite inputs', () => {
    expect(formatSignedPowerDelta(25_000, 'kW')).toBe('+25 kW');
    expect(formatSignedPowerDelta(-15_000, 'kW')).toBe('-15 kW');
    expect(formatSignedPowerDelta(0, 'kW')).toBe('0 kW');
    expect(formatSignedPowerDelta(-10, 'kW', 0)).toBe('0 kW'); // rounds to 0, no "-0 kW"
    expect(formatSignedPowerDelta(7354.9875, 'hk')).toBe('+10 hk');
    expect(formatSignedPowerDelta(-7354.9875, 'hk', 1)).toBe('-10.0 hk');
    expect(formatSignedPowerDelta(Number.NaN, 'hk')).toBe('—');

    expect(formatSignedPressureDelta(1.5e5, 'bar', 1)).toBe('+1.5 bar');
    expect(formatSignedPressureDelta(-0.4e5, 'bar', 1)).toBe('-0.4 bar');
    expect(formatSignedPressureDelta(-10, 'bar', 1)).toBe('0.0 bar');
    expect(formatSignedPressureDelta(2.5e5, 'MPa', 1)).toBe('+0.25 MPa');
    expect(formatSignedPressureDelta(-12.5e5, 'MPa', 2)).toBe('-1.25 MPa');
    expect(formatSignedPressureDelta(0, 'MPa', 1)).toBe('0.00 MPa');
    expect(formatSignedPressureDelta(Number.NEGATIVE_INFINITY, 'MPa')).toBe('—');
  });

  it('classifies gaseous vs liquid fuels and formats L/100 km vs kg/100 km cleanly', () => {
    expect(isGaseousFuel('diesel')).toBe(false);
    expect(isGaseousFuel('gasoline')).toBe(false);
    expect(isGaseousFuel('ethanol_e85')).toBe(false);
    expect(isGaseousFuel('lng_dual_fuel')).toBe(true);
    expect(isGaseousFuel('cng')).toBe(true);
    expect(isGaseousFuel('hydrogen')).toBe(true);

    expect(formatFuelEconomy(2.88e-7, 2.42e-4, 'diesel')).toBe('28.8 L/100 km');
    expect(formatFuelEconomy(3.5e-7, 2.6e-4, 'gasoline', 2)).toBe('35.00 L/100 km');
    expect(formatFuelEconomy(5.0e-7, 2.15e-4, 'lng_dual_fuel')).toBe('21.5 kg/100 km');
    expect(formatFuelEconomy(8.0e-7, 9.2e-5, 'hydrogen')).toBe('9.2 kg/100 km');

    // Negative & non-finite guards
    expect(formatFuelEconomy(-1, 0, 'diesel')).toBe('—');
    expect(formatFuelEconomy(Number.NaN, 0, 'diesel')).toBe('—');
    expect(formatFuelEconomy(0, -1, 'cng')).toBe('—');
    expect(formatFuelEconomy(0, Number.POSITIVE_INFINITY, 'hydrogen')).toBe('—');
  });

  it('formats operating hours, distances (formatKm), and mm:ss durations across all ranges & guards', () => {
    // formatHours
    expect(formatHours(null)).toBe('—');
    expect(formatHours(undefined)).toBe('—');
    expect(formatHours(Number.NaN)).toBe('—');
    expect(formatHours(-5)).toBe('—');
    expect(formatHours(0)).toBe('0 h');
    expect(formatHours(15 / 3600)).toBe('15 s');
    expect(formatHours(0.00001)).toBe('1 s');
    expect(formatHours(42 / 60)).toBe('42 min');
    expect(formatHours(2.34)).toBe('2.3 h');
    expect(formatHours(10)).toBe('10 h');
    expect(formatHours(18_955)).toBe('18 955 h');

    // formatKm
    expect(formatKm(null)).toBe('—');
    expect(formatKm(undefined)).toBe('—');
    expect(formatKm(Number.NaN)).toBe('—');
    expect(formatKm(-10)).toBe('—');
    expect(formatKm(0)).toBe('0 km');
    expect(formatKm(42.64)).toBe('42.6 km');
    expect(formatKm(12_450)).toBe('12 450 km');
    expect(formatKm(1_250_000)).toBe('1.25 M km');

    // formatDurationMmSs
    expect(formatDurationMmSs(0)).toBe('0:00');
    expect(formatDurationMmSs(5)).toBe('0:05');
    expect(formatDurationMmSs(65)).toBe('1:05');
    expect(formatDurationMmSs(2300)).toBe('38:20');
    expect(formatDurationMmSs(-12)).toBe('0:00');
    expect(formatDurationMmSs(Number.NaN)).toBe('—');
  });

  it('exposes shared chart utilities (buildSvgPath, buildSvgStepPath, SERIES_COLORS)', () => {
    expect(SERIES_COLORS).toEqual(['#f59e0b', '#38bdf8', '#10b981', '#f43f5e']);
    expect(buildSvgPath([])).toBe('');
    expect(buildSvgPath([{ x: 10.12, y: 20.56 }, { x: 30, y: 40 }])).toBe('M10.1,20.6 L30.0,40.0');
    expect(buildSvgPath([{ x: Number.NaN, y: 10 }, { x: 5, y: 15 }])).toBe('M5.0,15.0');
    expect(buildSvgStepPath([{ x: 0, y: 10 }, { x: 20, y: 30 }])).toBe('M0.0,10.0 L20.0,10.0 L20.0,30.0');
  });
});
