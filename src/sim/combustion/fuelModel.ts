import { FUEL_SPECS, PHYSICS } from '../constants';
import type { CombustionCycleType, EngineConfig } from '../types';

export interface EffectiveFuelProperties {
  cycleType: CombustionCycleType;
  /** Effective Lower Heating Value of fuel / fuel blend (J/kg) */
  lhvJKg: number;
  /** Effective density for volumetric flow display (kg/m^3) */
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
  /** Mass fraction of diesel pilot (1 for pure diesel, ~0.06-0.18 for HPDI LNG, 0 for SI) */
  pilotMassFraction: number;
  /** Research Octane Number (RON) for SI knock resistance */
  octaneRon: number;
  /** Latent heat of vaporization (J/kg) */
  latentHeatJKg: number;
  /** Intake air volume displaced by gaseous port fuel (0 for DI/liquid, ~0.092 for port CNG) */
  intakeDisplacementFraction: number;
  /** Nominal optimal timing reference (deg BTDC) */
  nominalTimingDegBTDC: number;
}

/**
 * Computes exact physical fuel properties for all 5 Phase 2 fuels:
 * - CI: Diesel (EN 590), HPDI LNG Dual-Fuel (methane + diesel pilot)
 * - SI: Gasoline (98 RON), Ethanol (E85), CNG (spark-ignited port injection)
 */
export function getEffectiveFuelProperties(config: EngineConfig): EffectiveFuelProperties {
  if (config.fuelType === 'lng_dual_fuel') {
    const diesel = FUEL_SPECS.diesel;
    const lng = FUEL_SPECS.lng_dual_fuel;
    const ePilot = Math.min(0.25, Math.max(0.04, config.pilotFuelEnergyShare));
    const eGas = 1 - ePilot;

    const relMassPilot = ePilot / diesel.lhvJKg;
    const relMassGas = eGas / lng.lhvJKg;
    const totalRelMass = relMassPilot + relMassGas;
    const wPilot = relMassPilot / totalRelMass;
    const wGas = relMassGas / totalRelMass;

    return {
      cycleType: 'compression_ignition',
      lhvJKg: wPilot * diesel.lhvJKg + wGas * lng.lhvJKg,
      densityKgM3: 1 / (wPilot / diesel.densityKgM3 + wGas / lng.densityKgM3),
      stoichAfr: wPilot * diesel.stoichAfr + wGas * lng.stoichAfr,
      co2KgPerKgFuel: wPilot * diesel.co2KgPerKgFuel + wGas * lng.co2KgPerKgFuel,
      burnRateFactor: wPilot * diesel.burnRateFactor + wGas * lng.burnRateFactor,
      smokeFactor: wPilot * diesel.smokeFactor + wGas * lng.smokeFactor,
      gammaShift: wPilot * diesel.gammaShift + wGas * lng.gammaShift,
      pilotMassFraction: wPilot,
      octaneRon: lng.octaneRon,
      latentHeatJKg: 0,
      intakeDisplacementFraction: 0,
      nominalTimingDegBTDC: lng.nominalTimingDegBTDC,
    };
  }

  const spec = FUEL_SPECS[config.fuelType] ?? FUEL_SPECS.diesel;
  return {
    cycleType: spec.cycleType,
    lhvJKg: spec.lhvJKg,
    densityKgM3: spec.densityKgM3,
    stoichAfr: spec.stoichAfr,
    co2KgPerKgFuel: spec.co2KgPerKgFuel,
    burnRateFactor: spec.burnRateFactor,
    smokeFactor: spec.smokeFactor,
    gammaShift: spec.gammaShift,
    pilotMassFraction: spec.id === 'diesel' ? 1.0 : 0.0,
    octaneRon: spec.octaneRon,
    latentHeatJKg: spec.latentHeatJKg,
    intakeDisplacementFraction: spec.intakeDisplacementFraction,
    nominalTimingDegBTDC: spec.nominalTimingDegBTDC,
  };
}

/**
 * Evaporative intake charge cooling delta-T (K, positive magnitude subtracted from intake air temp)
 * for liquid spark-ignition fuels (Gasoline ~350 kJ/kg, E85 ~841 kJ/kg).
 * Reference: Heywood Ch. 6 & Leone et al. (2015) ethanol charge cooling.
 */
export function computeEvaporativeChargeCoolingK(
  fuel: EffectiveFuelProperties,
  lambda: number,
  throttle: number,
): number {
  if (fuel.cycleType !== 'spark_ignition' || fuel.latentHeatJKg <= 0 || throttle <= 0.02) {
    return 0;
  }
  const safeLambda = Math.max(0.75, Math.min(1.5, lambda));
  const fuelAirRatio = 1 / (safeLambda * fuel.stoichAfr);
  // Roughly 55% of vaporization energy cools the intake air (remainder drawn from port/piston walls)
  const effectiveCoolingFraction = 0.55;
  const deltaTK =
    (fuelAirRatio * fuel.latentHeatJKg * effectiveCoolingFraction) / PHYSICS.CP_AIR_J_KG_K;
  return Math.min(28, Math.max(0, deltaTK * Math.min(1, throttle * 1.15)));
}

/**
 * Combustion efficiency eta_c for CI (Diesel/HPDI) and SI (Gasoline/E85/CNG).
 * Reference: Heywood Ch. 3.5 & Ch. 9–10.
 */
export function computeCombustionEfficiency(
  lambda: number,
  injectionPressurePa: number,
  fuel: EffectiveFuelProperties,
): number {
  if (!Number.isFinite(lambda) || lambda <= 0) return 0.82;

  if (fuel.cycleType === 'spark_ignition') {
    // Premixed SI combustion: ~0.96-0.98 at stoichiometric (lambda ~1.0);
    // drops sharply when rich (lambda < 1, excess fuel cannot oxidize -> CO/HC)
    // and misfires when excessively lean (lambda > 1.35).
    if (lambda >= 1.0 && lambda <= 1.25) {
      return 0.975 - 0.025 * Math.pow((lambda - 1.04) / 0.25, 2);
    }
    if (lambda < 1.0) {
      // Rich combustion completeness ~ proportional to available oxygen (lambda)
      return Math.max(0.55, 0.975 * Math.pow(lambda, 1.12));
    }
    // Lean misfire roll-off above lambda 1.25
    const leanExcess = (lambda - 1.25) / 0.35;
    return Math.max(0.55, 0.96 - 0.25 * leanExcess * leanExcess);
  }

  // Compression-Ignition (Diesel / HPDI LNG)
  const railBar = injectionPressurePa / 1e5;
  const atomizationFactor = Math.min(1.0, 0.968 + 0.026 * (1 - Math.exp(-railBar / 950)));

  let airCompleteness: number;
  if (lambda >= 1.35) {
    airCompleteness = 0.996;
  } else if (lambda >= 1.0) {
    const deficit = (1.35 - lambda) / 0.35;
    airCompleteness = 0.996 - 0.055 * fuel.smokeFactor * deficit * deficit;
  } else {
    airCompleteness = Math.max(0.55, 0.94 * lambda);
  }

  const methaneSlipPenalty = fuel.pilotMassFraction < 0.99 ? 0.005 : 0;
  return Math.min(0.995, Math.max(0.5, atomizationFactor * airCompleteness - methaneSlipPenalty));
}

/**
 * Spark-Ignition End-Gas Autoignition / Knock Index (Heywood Ch. 9.6 Douaud-Eyzat inspired scaling).
 *
 * Returns 0 for CI engines (Diesel / HPDI LNG).
 * For SI engines (Gasoline, E85, CNG):
 * - < 0.85: Safe knock margin (OK)
 * - 0.85..0.99: Borderline detonation (WARNING)
 * - >= 1.00: Active knocking combustion (CRITICAL)
 *
 * Driven physically by end-of-compression temperature T2, pressure p2, bore flame path length,
 * spark advance beyond knock-safe timing, mixture enrichment cooling, engine speed (less residence
 * time at high RPM reduces knock!), and fuel Research Octane Number (RON).
 */
export function computeSiKnockIndex(
  fuel: EffectiveFuelProperties,
  t2K: number,
  p2Pa: number,
  sparkAdvanceDegBTDC: number,
  lambda: number,
  rpm: number,
  boreM: number,
  throttle: number,
): number {
  if (fuel.cycleType !== 'spark_ignition' || throttle < 0.15) {
    return 0;
  }

  // Octane threshold: 98 RON gasoline tolerates ~690 K / ~26 bar end-of-compression at 18 deg SA;
  // 105 RON E85 (+ evaporative cooling already in T2!) tolerates substantially higher pressure/CR;
  // 120 RON CNG tolerates CR 12-13.5:1 cleanly!
  const ronAllowance = 1.0 + (fuel.octaneRon - 98) * 0.036;

  const p2Bar = Math.max(1, p2Pa / 1e5);
  const tempFactor = Math.pow(Math.max(400, t2K) / 705, 2.35);
  const pressFactor = Math.pow(p2Bar / 27, 0.72);
  const timingFactor = 1 + 0.028 * (sparkAdvanceDegBTDC - 16);
  // Larger bore = longer flame travel distance = more time for end-gas autoignition!
  const boreFactor = Math.pow(boreM / 0.105, 0.35);
  // Higher RPM shortens absolute residence time for pre-flame chemistry
  const speedRelief = Math.pow(2000 / Math.max(700, rpm), 0.22);
  // Rich mixture (lambda < 0.95) cools end-gas and slows autoignition slightly
  const enrichRelief = lambda < 0.98 ? Math.max(0.84, 1 - (0.98 - lambda) * 0.85) : 1.0;

  const rawIndex =
    (0.76 * tempFactor * pressFactor * Math.max(0.65, timingFactor) * boreFactor * speedRelief * enrichRelief) /
    Math.max(0.75, ronAllowance);

  return Math.max(0, Math.min(2.5, rawIndex));
}
