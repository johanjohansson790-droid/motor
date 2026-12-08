import type { EffectiveFuelProperties } from '../combustion/fuelModel';
import type { EngineConfig } from '../types';
import type { EvaluatedEcuMapSetpoint } from './ecuMaps';

export interface EcuFuelCommand {
  fuelMassPerCylKg: number;
  smokeLimited: boolean;
  governorLimited: boolean;
}

/**
 * Heavy-Duty CI & Spark-Ignition SI ECU Fueling Controller (Level 1 + Phase 2 2D Maps).
 *
 * - For CI engines (Diesel / HPDI LNG): fuel-metered torque control with European truck
 *   constant-power governor shaping, hydraulic injector scaling sqrt(P_inj), and smoke limiter (lambda >= lambda_min).
 * - For SI engines (Gasoline / E85 / CNG): air-metered via throttle plate, dosing fuel to track
 *   target lambda (stoichiometric 1.0 at cruise, slight enrichment at WOT), capped by injector capacity.
 * - When `ecuSetpoints.active === true`, 2D calibrated fuel, rail pressure, and lambda maps drive delivery directly!
 */
export function computeEcuFuelCommand(
  config: EngineConfig,
  rpm: number,
  throttle: number,
  airMassPerCylKg: number,
  fuel: EffectiveFuelProperties,
  ecuSetpoints?: EvaluatedEcuMapSetpoint,
): EcuFuelCommand {
  const safeThrottle = Math.min(1, Math.max(0, throttle));
  if (safeThrottle <= 1e-4 || rpm <= 10) {
    return {
      fuelMassPerCylKg: 0,
      smokeLimited: false,
      governorLimited: false,
    };
  }

  const effectiveRailPa = ecuSetpoints?.active
    ? ecuSetpoints.railPressurePa
    : config.injectionPressurePa;

  // Spark-Ignition (Gasoline / E85 / CNG / Hydrogen)
  if (fuel.cycleType === 'spark_ignition') {
    const isHydrogen = fuel.id === 'hydrogen';

    let governorFactor = 1.0;
    let governorLimited = false;
    if (rpm > config.redlineRpm) {
      const overrun = (rpm - config.redlineRpm) / 140;
      governorFactor = Math.max(0, 1 - overrun);
      governorLimited = true;
    } else if (isHydrogen && !ecuSetpoints?.active) {
      // Heavy-duty quality-governed H2-ICE tapers fuel cleanly above power knee / rated speed
      const powerKneeRpm = Math.max(
        config.idleRpm + 450,
        Math.round(config.governedPeakPowerRpm * 0.80),
      );
      const plateauAtRated = Math.pow(
        powerKneeRpm / Math.max(1, config.governedPeakPowerRpm),
        0.85,
      );
      if (rpm > config.governedPeakPowerRpm) {
        const band = Math.max(150, config.redlineRpm - config.governedPeakPowerRpm);
        const frac = (rpm - config.governedPeakPowerRpm) / band;
        governorFactor = plateauAtRated * (1 - 0.40 * Math.pow(frac, 1.2));
        governorLimited = true;
      } else if (rpm > powerKneeRpm) {
        governorFactor = Math.pow(powerKneeRpm / rpm, 0.85);
      }
    }

    const targetLambda = ecuSetpoints?.active
      ? isHydrogen
        ? Math.min(6.0, Math.max(1.0, ecuSetpoints.lambdaTarget))
        : ecuSetpoints.lambdaTarget
      : isHydrogen
        ? Math.min(4.55, config.minLambda / Math.max(0.20, Math.pow(safeThrottle, 0.78)))
        : safeThrottle >= 0.85
          ? Math.min(1.0, Math.max(0.82, config.minLambda))
          : 1.0;

    // Exact stoichiometric / ultra-lean target-lambda fuel mass for trapped cylinder air
    const lambdaFuelKg =
      airMassPerCylKg > 0
        ? (airMassPerCylKg / (targetLambda * fuel.stoichAfr)) *
          governorFactor *
          (ecuSetpoints?.thermalDerateFactor ?? 1.0)
        : 0;

    if (isHydrogen) {
      // H2 gaseous injector ceiling: when ECU maps are active, fuelMapKg already encodes
      // the H2 governor taper and thermal derating; redline overrun cut still applies.
      const h2MaxCapKg = ecuSetpoints?.active
        ? ecuSetpoints.demandedFuelPerCylKg * (rpm > config.redlineRpm ? governorFactor : 1.0)
        : config.maxFuelPerCycleKg * governorFactor;
      const fuelOutKg = Math.max(0, Math.min(lambdaFuelKg, h2MaxCapKg));
      return {
        fuelMassPerCylKg: fuelOutKg,
        smokeLimited: false,
        governorLimited,
      };
    }

    // Injector hydraulic capacity cap (for SI, E85 requires ~35% more mass flow than gasoline!)
    const railRefPa = 10e6; // 100 bar DI / PFI normalized
    const railScale = Math.min(1.35, Math.max(0.65, Math.sqrt(effectiveRailPa / railRefPa)));
    const maxCapKg =
      ecuSetpoints?.active
        ? ecuSetpoints.demandedFuelPerCylKg * (rpm > config.redlineRpm ? governorFactor : 1.0)
        : config.maxFuelPerCycleKg * 1.35 * railScale;

    return {
      fuelMassPerCylKg: Math.max(0, Math.min(lambdaFuelKg, maxCapKg)),
      smokeLimited: false,
      governorLimited,
    };
  }

  // Compression-Ignition (Diesel / HPDI LNG Dual-Fuel)
  const railScale = Math.min(1.06, Math.sqrt(effectiveRailPa / 220e6));
  const powerKneeRpm = Math.max(
    config.idleRpm + 450,
    Math.round(config.governedPeakPowerRpm * 0.84),
  );
  const plateauFactorAtRated = Math.pow(
    powerKneeRpm / Math.max(1, config.governedPeakPowerRpm),
    0.88,
  );

  let governorFactor = 1.0;
  let governorLimited = false;

  if (rpm > config.redlineRpm) {
    const overrun = (rpm - config.redlineRpm) / 120;
    governorFactor = Math.max(0, plateauFactorAtRated * 0.58 * (1 - overrun));
    governorLimited = true;
  } else if (!ecuSetpoints?.active) {
    // Stock Level 1 European heavy-duty truck governor shaping
    if (rpm > config.governedPeakPowerRpm) {
      const band = Math.max(150, config.redlineRpm - config.governedPeakPowerRpm);
      const frac = (rpm - config.governedPeakPowerRpm) / band;
      governorFactor = plateauFactorAtRated * (1 - 0.42 * Math.pow(frac, 1.25));
      governorLimited = true;
    } else if (rpm > powerKneeRpm) {
      governorFactor = Math.pow(powerKneeRpm / rpm, 0.88);
    }
  }

  const demandedFuelKg = ecuSetpoints?.active
    ? ecuSetpoints.demandedFuelPerCylKg * (rpm > config.redlineRpm ? governorFactor : 1.0)
    : config.maxFuelPerCycleKg * railScale * Math.pow(safeThrottle, 1.08) * governorFactor;

  const activeMinLambda = ecuSetpoints?.active
    ? Math.max(1.02, ecuSetpoints.lambdaTarget)
    : config.minLambda;

  // Smoke limit: m_f_max = m_a / (lambda_min * AFR_stoich)
  const smokeLimitFuelKg =
    airMassPerCylKg > 0 ? airMassPerCylKg / (activeMinLambda * fuel.stoichAfr) : 0;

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
