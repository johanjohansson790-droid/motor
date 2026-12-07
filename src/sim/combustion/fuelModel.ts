import { FUEL_SPECS } from '../constants';
import type { EngineConfig } from '../types';

export interface EffectiveFuelProperties {
  /** Effective Lower Heating Value of fuel / fuel blend (J/kg) */
  lhvJKg: number;
  /** Effective liquid/cryogenic density for volumetric flow display (kg/m^3) */
  densityKgM3: number;
  /** Effective stoichiometric air-fuel ratio (kg air / kg fuel) */
  stoichAfr: number;
  /** Effective tank-to-wheel CO2 factor (kg CO2 / kg fuel) */
  co2KgPerKgFuel: number;
  /** Effective combustion rate factor */
  burnRateFactor: number;
  /** Effective smoke propensity factor */
  smokeFactor: number;
  /** Effective polytropic exponent shift */
  gammaShift: number;
  /** Mass fraction of diesel pilot (1 for pure diesel, ~0.06-0.18 for HPDI LNG) */
  pilotMassFraction: number;
}

/**
 * Computes exact mass-weighted blend properties for Diesel or HPDI LNG Dual-Fuel.
 * For LNG Dual-Fuel, pilotFuelEnergyShare specifies the fraction of total fuel chemical
 * energy supplied by the compression-ignition diesel pilot injection.
 */
export function getEffectiveFuelProperties(config: EngineConfig): EffectiveFuelProperties {
  const diesel = FUEL_SPECS.diesel;
  if (config.fuelType === 'diesel') {
    return {
      lhvJKg: diesel.lhvJKg,
      densityKgM3: diesel.densityKgM3,
      stoichAfr: diesel.stoichAfr,
      co2KgPerKgFuel: diesel.co2KgPerKgFuel,
      burnRateFactor: diesel.burnRateFactor,
      smokeFactor: diesel.smokeFactor,
      gammaShift: diesel.gammaShift,
      pilotMassFraction: 1.0,
    };
  }

  // HPDI LNG Dual-Fuel: diesel pilot initiates ignition of high-pressure direct-injected CH4
  const lng = FUEL_SPECS.lng_dual_fuel;
  const ePilot = Math.min(0.25, Math.max(0.04, config.pilotFuelEnergyShare));
  const eGas = 1 - ePilot;

  // Convert energy fractions to mass fractions: m_i = E_i / LHV_i
  const relMassPilot = ePilot / diesel.lhvJKg;
  const relMassGas = eGas / lng.lhvJKg;
  const totalRelMass = relMassPilot + relMassGas;
  const wPilot = relMassPilot / totalRelMass;
  const wGas = relMassGas / totalRelMass;

  const lhvJKg = wPilot * diesel.lhvJKg + wGas * lng.lhvJKg;
  const stoichAfr = wPilot * diesel.stoichAfr + wGas * lng.stoichAfr;
  const co2KgPerKgFuel = wPilot * diesel.co2KgPerKgFuel + wGas * lng.co2KgPerKgFuel;
  // Volume-harmonic density of the two tanks combined on mass basis
  const densityKgM3 = 1 / (wPilot / diesel.densityKgM3 + wGas / lng.densityKgM3);

  return {
    lhvJKg,
    densityKgM3,
    stoichAfr,
    co2KgPerKgFuel,
    burnRateFactor: wPilot * diesel.burnRateFactor + wGas * lng.burnRateFactor,
    smokeFactor: wPilot * diesel.smokeFactor + wGas * lng.smokeFactor,
    gammaShift: wPilot * diesel.gammaShift + wGas * lng.gammaShift,
    pilotMassFraction: wPilot,
  };
}

/**
 * Combustion efficiency eta_c as a function of excess air ratio lambda,
 * injection pressure (atomization), and fuel smoke/mixing characteristics.
 * Reference: Heywood Ch. 3.5 & Ch. 10 (diesel diffusion combustion completeness).
 */
export function computeCombustionEfficiency(
  lambda: number,
  injectionPressurePa: number,
  fuel: EffectiveFuelProperties,
): number {
  if (!Number.isFinite(lambda) || lambda <= 0) return 0.85;

  // Modern high-pressure common rail (>1800 bar) achieves ~0.992 combustion completeness when lean.
  const railBar = injectionPressurePa / 1e5;
  const atomizationFactor = Math.min(1.0, 0.968 + 0.026 * (1 - Math.exp(-railBar / 950)));

  // Excess air completeness: drops when approaching stoichiometric (soot / incomplete oxidation)
  let airCompleteness: number;
  if (lambda >= 1.35) {
    airCompleteness = 0.996;
  } else if (lambda >= 1.0) {
    const deficit = (1.35 - lambda) / 0.35;
    airCompleteness = 0.996 - 0.055 * fuel.smokeFactor * deficit * deficit;
  } else {
    // Rich diesel/dual-fuel operation: steep drop as oxygen runs out
    airCompleteness = Math.max(0.55, 0.94 * lambda);
  }

  // HPDI methane slip at ultra-lean/low-load reduces completeness slightly (~0.5%)
  const methaneSlipPenalty = fuel.pilotMassFraction < 0.99 ? 0.005 : 0;

  return Math.min(0.995, Math.max(0.5, atomizationFactor * airCompleteness - methaneSlipPenalty));
}
