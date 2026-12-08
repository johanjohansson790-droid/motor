import { FUEL_SPECS, PHYSICS } from '../constants';
import type { CombustionCycleType, EngineConfig, FuelType } from '../types';

export interface EffectiveFuelProperties {
  id: FuelType;
  cycleType: CombustionCycleType;
  /** True for CI direct injection, H2 DI (>= 20 bar after IVC), or high-pressure liquid DI */
  isDirectInjection: boolean;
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
  /** Mass fraction of diesel pilot (1 for pure diesel, ~0.06-0.45 for HPDI LNG, 0 for SI) */
  pilotMassFraction: number;
  /** Energy fraction of diesel pilot (1 for diesel, active HPDI pilot share for LNG, 0 for SI) */
  pilotEnergyShare: number;
  /** Research Octane Number (RON) for SI knock resistance */
  octaneRon: number;
  /** Latent heat of vaporization (J/kg) */
  latentHeatJKg: number;
  /** Intake air volume displaced by gaseous port fuel (0 for DI/liquid, ~0.092 for port CNG, molar for H2 PFI) */
  intakeDisplacementFraction: number;
  /** Nominal optimal timing reference (deg BTDC) */
  nominalTimingDegBTDC: number;
  /** Fuel-specific wall heat loss multiplier (1.0 baseline; 1.12 for H2 short quenching distance) */
  wallHeatLossMultiplier: number;
}

/**
 * Exact molar-volume intake air displacement fraction for gaseous Hydrogen (H2):
 * - DI after IVC (>= 20 bar): 0 air displacement (full volumetric efficiency)
 * - PFI (< 20 bar): y_H2 = 1 / (1 + lambda * 34.3 * (2.016 / 28.97)) = 1 / (1 + 2.387 * lambda)
 * Reference: Verhelst & Wallner, Prog. Energy Combust. Sci. 35(6), 2009.
 */
export function computeHydrogenIntakeDisplacement(
  lambda: number,
  isDirectInjection: boolean,
): number {
  if (isDirectInjection) return 0;
  const safeLambda = Math.max(0.8, Number.isFinite(lambda) ? lambda : 2.0);
  return 1 / (1 + 2.387 * safeLambda);
}

/**
 * Computes exact physical fuel properties for all 6 fuels at a given load/throttle fraction.
 * For HPDI LNG Dual-Fuel, models realistic minimum diesel pilot injector ballistics at light load
 * (pilot energy share rises smoothly at low throttle while matching config.pilotFuelEnergyShare at WOT).
 */
export function getEffectiveFuelPropertiesForLoad(
  config: EngineConfig,
  throttle = 1.0,
): EffectiveFuelProperties {
  if (config.fuelType === 'lng_dual_fuel') {
    const diesel = FUEL_SPECS.diesel;
    const lng = FUEL_SPECS.lng_dual_fuel;
    const basePilot = Math.min(0.25, Math.max(0.04, config.pilotFuelEnergyShare));
    const safeThrottle = Math.min(1.0, Math.max(0.05, Number.isFinite(throttle) ? throttle : 1.0));
    // Minimum HPDI diesel pilot injector floor raises pilot energy share at idle / light load
    const ePilot = Math.min(0.45, Math.max(basePilot, basePilot / Math.pow(safeThrottle, 0.72)));
    const eGas = 1 - ePilot;

    const relMassPilot = ePilot / diesel.lhvJKg;
    const relMassGas = eGas / lng.lhvJKg;
    const totalRelMass = relMassPilot + relMassGas;
    const wPilot = relMassPilot / totalRelMass;
    const wGas = relMassGas / totalRelMass;

    return {
      id: 'lng_dual_fuel',
      cycleType: 'compression_ignition',
      isDirectInjection: true,
      lhvJKg: wPilot * diesel.lhvJKg + wGas * lng.lhvJKg,
      densityKgM3: 1 / (wPilot / diesel.densityKgM3 + wGas / lng.densityKgM3),
      stoichAfr: wPilot * diesel.stoichAfr + wGas * lng.stoichAfr,
      co2KgPerKgFuel: wPilot * diesel.co2KgPerKgFuel + wGas * lng.co2KgPerKgFuel,
      burnRateFactor: wPilot * diesel.burnRateFactor + wGas * lng.burnRateFactor,
      smokeFactor: wPilot * diesel.smokeFactor + wGas * lng.smokeFactor,
      gammaShift: wPilot * diesel.gammaShift + wGas * lng.gammaShift,
      pilotMassFraction: wPilot,
      pilotEnergyShare: ePilot,
      octaneRon: lng.octaneRon,
      latentHeatJKg: 0,
      intakeDisplacementFraction: 0,
      nominalTimingDegBTDC: lng.nominalTimingDegBTDC,
      wallHeatLossMultiplier: 1.0,
    };
  }

  const spec = FUEL_SPECS[config.fuelType] ?? FUEL_SPECS.diesel;
  const isDirectInjection =
    spec.cycleType === 'compression_ignition'
      ? true
      : spec.id === 'hydrogen'
        ? config.injectionPressurePa >= 20e5
        : spec.id !== 'cng' && config.injectionPressurePa >= 35e5;

  const intakeDisplacementFraction =
    spec.id === 'hydrogen'
      ? computeHydrogenIntakeDisplacement(config.minLambda, isDirectInjection)
      : spec.intakeDisplacementFraction;

  return {
    id: spec.id,
    cycleType: spec.cycleType,
    isDirectInjection,
    lhvJKg: spec.lhvJKg,
    densityKgM3: spec.densityKgM3,
    stoichAfr: spec.stoichAfr,
    co2KgPerKgFuel: spec.co2KgPerKgFuel,
    burnRateFactor: spec.burnRateFactor,
    smokeFactor: spec.smokeFactor,
    gammaShift: spec.gammaShift,
    pilotMassFraction: spec.id === 'diesel' ? 1.0 : 0.0,
    pilotEnergyShare: spec.id === 'diesel' ? 1.0 : 0.0,
    octaneRon: spec.octaneRon,
    latentHeatJKg: spec.latentHeatJKg,
    intakeDisplacementFraction,
    nominalTimingDegBTDC: spec.nominalTimingDegBTDC,
    wallHeatLossMultiplier: spec.wallHeatLossMultiplier ?? 1.0,
  };
}

/**
 * Computes exact physical fuel properties at full load for all 6 Phase 4 fuels:
 * - CI: Diesel (EN 590), HPDI LNG Dual-Fuel (methane + diesel pilot)
 * - SI: Gasoline (98 RON), Ethanol (E85), CNG (port injection), Hydrogen (H2-ICE PFI/DI)
 */
export function getEffectiveFuelProperties(config: EngineConfig): EffectiveFuelProperties {
  return getEffectiveFuelPropertiesForLoad(config, 1.0);
}

export interface ColdWallVaporizationResult {
  /** Cold-start fuel enrichment multiplier (>= 1.0) compensating for port/liner wall-wetting */
  enrichmentFactor: number;
  /** Fractional reduction in combustion completeness due to incomplete cold-wall evaporation (0..0.2) */
  combustionPenalty: number;
}

/**
 * Fuel-specific cold-wall vaporization & enrichment factor when coolantTempK < 323.15 K (50 C).
 * - Strongest on E85 (high latent heat / low cold volatility), moderate on Gasoline & Diesel,
 *   near-zero on already-gaseous CNG and Hydrogen.
 * - Unburned fraction enters `unburnedFuelPowerW`, strictly preserving First-Law energy balance (< 1e-6).
 */
export function computeColdWallVaporizationFactor(
  fuel: EffectiveFuelProperties,
  coolantTempK?: number,
): ColdWallVaporizationResult {
  if (coolantTempK === undefined || !Number.isFinite(coolantTempK) || coolantTempK >= 323.15) {
    return { enrichmentFactor: 1.0, combustionPenalty: 0 };
  }
  // 0 at 50 C (323.15 K), 1.0 at -15 C (258.15 K)
  const coldFrac = Math.min(1.15, Math.max(0, (323.15 - coolantTempK) / 65));
  switch (fuel.id) {
    case 'ethanol_e85':
      return {
        enrichmentFactor: 1 + 0.28 * coldFrac,
        combustionPenalty: 0.14 * coldFrac,
      };
    case 'gasoline':
      return {
        enrichmentFactor: 1 + 0.16 * coldFrac,
        combustionPenalty: 0.07 * coldFrac,
      };
    case 'diesel':
      return {
        enrichmentFactor: 1 + 0.06 * coldFrac,
        combustionPenalty: 0.05 * coldFrac,
      };
    case 'lng_dual_fuel':
      return {
        enrichmentFactor: 1 + 0.02 * coldFrac,
        combustionPenalty: 0.025 * coldFrac,
      };
    case 'cng':
      return {
        enrichmentFactor: 1.0,
        combustionPenalty: 0.004 * coldFrac,
      };
    case 'hydrogen':
      return {
        enrichmentFactor: 1.0,
        combustionPenalty: 0,
      };
  }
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
 * Combustion efficiency eta_c for CI (Diesel/HPDI) and SI (Gasoline/E85/CNG/Hydrogen).
 * Reference: Heywood Ch. 3.5 & Ch. 9–10; Verhelst & Wallner (2009) for ultra-lean H2.
 */
export function computeCombustionEfficiency(
  lambda: number,
  injectionPressurePa: number,
  fuel: EffectiveFuelProperties,
): number {
  if (!Number.isFinite(lambda) || lambda <= 0) return 0.82;

  if (fuel.id === 'hydrogen') {
    // Wide flammability limits (lambda 1.2..3.8+) sustain very complete H2 oxidation
    if (lambda >= 1.2 && lambda <= 3.8) {
      return 0.990 - 0.008 * Math.pow((lambda - 2.3) / 1.8, 2);
    }
    if (lambda < 1.2) {
      if (lambda >= 1.0) {
        return 0.987 - 0.006 * (1.2 - lambda);
      }
      return Math.max(0.55, 0.985 * Math.pow(lambda, 1.12));
    }
    // Smooth ultra-lean flame-quench roll-off above lambda 3.8
    const leanExcess = lambda - 3.8;
    return Math.max(0.55, 0.984 - 0.12 * leanExcess * leanExcess);
  }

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
 * Spark-Ignition End-Gas Autoignition / Knock & H2 Pre-Ignition/Backfire Index.
 *
 * Returns 0 for CI engines (Diesel / HPDI LNG).
 * For SI engines (Gasoline, E85, CNG, Hydrogen):
 * - < 0.85: Safe margin (OK)
 * - 0.85..0.99: Borderline detonation / pre-ignition (WARNING)
 * - >= 1.00: Active knocking combustion / H2 pre-ignition or PFI backfire (CRITICAL)
 *
 * Optional `pistonTempK` couples combustion-chamber hot-spot temperatures into SI knock
 * and Hydrogen surface pre-ignition when thermal nodes overheat.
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
  pistonTempK?: number,
): number {
  if (fuel.cycleType !== 'spark_ignition' || throttle < 0.15) {
    return 0;
  }

  const p2Bar = Math.max(1, p2Pa / 1e5);

  if (fuel.id === 'hydrogen') {
    const lambdaFactor = Math.pow(2.05 / Math.max(0.8, lambda), 2.15);
    const tempFactor = Math.pow(Math.max(400, t2K) / 790, 2.1);
    const pressFactor = Math.pow(p2Bar / 80, 0.55);
    const timingFactor = Math.max(0.65, 1 + 0.032 * (sparkAdvanceDegBTDC - 10));
    // PFI (< 20 bar) carries intake-manifold backfire risk; DI after IVC eliminates backfire
    const injFactor = fuel.isDirectInjection ? 1.0 : 1.35;
    // Hot piston crown (> 252 C) sharply raises H2 surface pre-ignition risk (low 0.02 mJ MIE)
    let hotPistonFactor = 1.0;
    if (pistonTempK !== undefined && Number.isFinite(pistonTempK)) {
      const hotExcessK = Math.max(0, pistonTempK - 525);
      const coldReliefK = Math.max(0, 420 - pistonTempK);
      hotPistonFactor = Math.max(
        0.86,
        1 + 0.0055 * hotExcessK + 0.000045 * hotExcessK * hotExcessK - 0.0012 * coldReliefK,
      );
    }

    const rawIndex =
      0.62 * lambdaFactor * tempFactor * pressFactor * timingFactor * injFactor * hotPistonFactor;
    return Math.max(0, Math.min(2.5, rawIndex));
  }

  // Octane threshold: 98 RON gasoline tolerates ~690 K / ~26 bar end-of-compression at 18 deg SA;
  // 105 RON E85 (+ evaporative cooling already in T2!) tolerates substantially higher pressure/CR;
  // 120 RON CNG tolerates CR 12-13.5:1 cleanly!
  const ronAllowance = 1.0 + (fuel.octaneRon - 98) * 0.036;

  const tempFactor = Math.pow(Math.max(400, t2K) / 705, 2.35);
  const pressFactor = Math.pow(p2Bar / 27, 0.72);
  const timingFactor = 1 + 0.028 * (sparkAdvanceDegBTDC - 16);
  // Larger bore = longer flame travel distance = more time for end-gas autoignition!
  const boreFactor = Math.pow(boreM / 0.105, 0.35);
  // Higher RPM shortens absolute residence time for pre-flame chemistry
  const speedRelief = Math.pow(2000 / Math.max(700, rpm), 0.22);
  // Rich mixture (lambda < 0.95) cools end-gas and slows autoignition slightly
  const enrichRelief = lambda < 0.98 ? Math.max(0.84, 1 - (0.98 - lambda) * 0.85) : 1.0;
  // Hot piston crown (> 242 C) increases end-gas boundary heating & knock propensity
  let hotPistonFactor = 1.0;
  if (pistonTempK !== undefined && Number.isFinite(pistonTempK)) {
    const hotExcessK = Math.max(0, pistonTempK - 515);
    const coldReliefK = Math.max(0, 420 - pistonTempK);
    hotPistonFactor = Math.max(
      0.88,
      1 + 0.0038 * hotExcessK + 0.000025 * hotExcessK * hotExcessK - 0.0010 * coldReliefK,
    );
  }

  const rawIndex =
    (0.76 *
      tempFactor *
      pressFactor *
      Math.max(0.65, timingFactor) *
      boreFactor *
      speedRelief *
      enrichRelief *
      hotPistonFactor) /
    Math.max(0.75, ronAllowance);

  return Math.max(0, Math.min(2.5, rawIndex));
}
