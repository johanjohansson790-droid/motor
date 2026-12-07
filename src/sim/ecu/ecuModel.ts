import type { EffectiveFuelProperties } from '../combustion/fuelModel';
import type { EngineConfig } from '../types';

export interface EcuFuelCommand {
  fuelMassPerCylKg: number;
  smokeLimited: boolean;
  governorLimited: boolean;
}

/**
 * Level 1 Heavy-Duty Diesel / Dual-Fuel ECU Fueling Controller.
 *
 * Determines injected fuel mass per cylinder per cycle based on:
 * 1. Driver/Dyno throttle demand (0..1)
 * 2. Injector hydraulic capacity scaling with sqrt(injectionPressure)
 * 3. Speed governor & heavy-duty flat-power-band fuel shaping between governedPeakPowerRpm and redlineRpm
 * 4. Smoke limiter enforcing lambda >= config.minLambda based on real trapped air mass
 *
 * Note: Phase 2 extends this with user-editable 2D/3D ECU calibration tables.
 */
export function computeEcuFuelCommand(
  config: EngineConfig,
  rpm: number,
  throttle: number,
  airMassPerCylKg: number,
  fuel: EffectiveFuelProperties,
): EcuFuelCommand {
  const safeThrottle = Math.min(1, Math.max(0, throttle));
  if (safeThrottle <= 1e-4 || rpm <= 10) {
    return {
      fuelMassPerCylKg: 0,
      smokeLimited: false,
      governorLimited: false,
    };
  }

  // Hydraulic injector delivery scales physically with sqrt(P_inj / P_ref) (Bernoulli orifice law)
  // Reference rail pressure = 2200 bar (220 MPa); lower pressure limits maximum delivered mass in fixed window.
  const railScale = Math.min(1.06, Math.sqrt(config.injectionPressurePa / 220e6));
  const maxHydraulicFuelKg = config.maxFuelPerCycleKg * railScale;

  // Heavy-duty diesel torque-shaping & speed governor (authentic European truck ECU strategy):
  // 1. Idle -> powerKneeRpm (~80% of governedPeakPowerRpm): full torque plateau fueling (1.0)
  // 2. powerKneeRpm -> governedPeakPowerRpm: constant-power fuel-rate plateau (m_f_cyl scales ~ 1/rpm^0.92),
  //    producing the flat rated-power band advertised on Volvo/Scania heavy-duty engines.
  // 3. governedPeakPowerRpm -> redlineRpm: smooth governor roll-off down to ~50% fueling at redline.
  // 4. Above redlineRpm: steep overrun cutoff.
  const powerKneeRpm = Math.max(
    config.idleRpm + 450,
    Math.round(config.governedPeakPowerRpm * 0.84),
  );
  const plateauFactorAtRated = Math.pow(powerKneeRpm / Math.max(1, config.governedPeakPowerRpm), 0.88);

  let governorFactor = 1.0;
  let governorLimited = false;

  if (rpm > config.redlineRpm) {
    // Hard governor overrun cutoff over 120 rpm band
    const overrun = (rpm - config.redlineRpm) / 120;
    governorFactor = Math.max(0, plateauFactorAtRated * 0.58 * (1 - overrun));
    governorLimited = true;
  } else if (rpm > config.governedPeakPowerRpm) {
    // Smooth governor roll-off toward redline
    const band = Math.max(150, config.redlineRpm - config.governedPeakPowerRpm);
    const frac = (rpm - config.governedPeakPowerRpm) / band;
    governorFactor = plateauFactorAtRated * (1 - 0.42 * Math.pow(frac, 1.25));
    governorLimited = true;
  } else if (rpm > powerKneeRpm) {
    // Constant-power plateau: fuel per stroke tapers ~ inversely with speed to hold constant fuel power
    governorFactor = Math.pow(powerKneeRpm / rpm, 0.88);
  }

  // Nonlinear pedal/throttle progression for finer low-load dyno control
  const demandedFuelKg = maxHydraulicFuelKg * Math.pow(safeThrottle, 1.08) * governorFactor;

  // Smoke limit: m_f_max = m_a / (lambda_min * AFR_stoich)
  const smokeLimitFuelKg =
    airMassPerCylKg > 0 ? airMassPerCylKg / (config.minLambda * fuel.stoichAfr) : 0;

  if (demandedFuelKg > smokeLimitFuelKg) {
    return {
      fuelMassPerCylKg: Math.max(0, smokeLimitFuelKg),
      smokeLimited: true,
      governorLimited,
    };
  }

  return {
    fuelMassPerCylKg: Math.max(0, demandedFuelKg),
    smokeLimited: false,
    governorLimited,
  };
}
