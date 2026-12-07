import { PHYSICS } from '../constants';
import type { AmbientConditions, EngineConfig } from '../types';

export interface TurboOperatingState {
  intakePressurePa: number;
  boostGaugePa: number;
  compressorPressureRatio: number;
  compressorEfficiency: number;
  compressorOutletTempK: number;
  intakeTempK: number;
  intakeAirDensityKgM3: number;
  exhaustPressurePa: number;
  /** Fraction of post-turbo residual exhaust enthalpy recovered mechanically (compound turbo only) */
  compoundRecoveryFraction: number;
}

/**
 * Level 1 Quasi-Steady Turbocharger & Intercooler Model.
 *
 * Models boost build-up across the RPM/load envelope, isentropic compressor temperature rise,
 * charge-air intercooling, and physically consistent exhaust manifold backpressure needed
 * to drive the turbine (energy balance across turbocharger shaft).
 *
 * Note: Level 2 (Phase 2) replaces this quasi-steady spool curve with dynamic compressor maps,
 * shaft inertia (J_turbo * d(omega_t)/dt), surge/choke limits, and transient turbo lag.
 */
export function evaluateTurboState(
  config: EngineConfig,
  rpm: number,
  throttle: number,
  ambient: AmbientConditions,
): TurboOperatingState {
  const p0 = Math.max(50_000, ambient.pressurePa);
  const t0 = Math.max(200, ambient.temperatureK);
  const safeThrottle = Math.min(1, Math.max(0, throttle));

  if (config.aspiration === 'naturally_aspirated' || config.targetBoostPa <= 0) {
    // Minor air filter + manifold pressure drop at full load
    const intakeDropPa = 1_800 + 2_200 * safeThrottle * Math.pow(rpm / Math.max(1, config.redlineRpm), 1.6);
    const intakePressurePa = Math.max(50_000, p0 - intakeDropPa);
    const intakeTempK = t0 + 6; // slight manifold heat soak
    const intakeAirDensityKgM3 = intakePressurePa / (PHYSICS.R_AIR_J_KG_K * intakeTempK);
    const exhaustPressurePa =
      p0 + (3_500 + 9_000 * Math.pow(rpm / Math.max(1, config.redlineRpm), 1.8)) * config.exhaustRestrictionFactor;

    return {
      intakePressurePa,
      boostGaugePa: Math.max(0, intakePressurePa - p0),
      compressorPressureRatio: intakePressurePa / p0,
      compressorEfficiency: 1.0,
      compressorOutletTempK: t0,
      intakeTempK,
      intakeAirDensityKgM3,
      exhaustPressurePa,
      compoundRecoveryFraction: 0,
    };
  }

  // Normalized engine speed across operating range
  const rpmSpan = Math.max(400, config.redlineRpm - config.idleRpm);
  const speedNorm = Math.max(0, (rpm - config.idleRpm) / rpmSpan);

  // Spool profile depends on turbo hardware:
  // - VGT closes vanes at low RPM to build boost earlier (strong torque at 900-1150 rpm)
  // - Single fixed-geometry turbo builds boost slightly later with lower high-RPM backpressure
  // - Compound turbo pairs a high-flow primary turbo with a downstream mechanical power turbine
  let spoolRpmFactor: number;
  let baseCompressorEff: number;
  let turbineEff: number;
  let extraBackpressurePa: number;
  let compoundRecoveryFraction = 0;

  if (config.aspiration === 'vgt_turbo') {
    // Rapid low-end spool via variable nozzle vanes
    spoolRpmFactor = 1 / (1 + Math.exp(-10.5 * (speedNorm - 0.16)));
    baseCompressorEff = 0.74;
    turbineEff = 0.72;
    extraBackpressurePa = 14_000 * (0.4 + 0.6 * speedNorm);
  } else if (config.aspiration === 'compound_turbo') {
    spoolRpmFactor = 1 / (1 + Math.exp(-9.0 * (speedNorm - 0.2)));
    baseCompressorEff = 0.76;
    turbineEff = 0.74;
    // Secondary mechanical power turbine creates extra exhaust expansion pressure drop
    extraBackpressurePa = 24_000 * (0.45 + 0.55 * speedNorm);
    // Mechanical power turbine recovers a fraction of post-primary exhaust enthalpy
    // Peak effectiveness in heavy-duty cruising/mid-high load band
    compoundRecoveryFraction = 0.085 * safeThrottle * (0.55 + 0.45 * Math.sin(Math.min(1, speedNorm) * Math.PI * 0.85));
  } else {
    // single_turbo (wastegated fixed geometry)
    spoolRpmFactor = 1 / (1 + Math.exp(-8.5 * (speedNorm - 0.25)));
    baseCompressorEff = 0.75;
    turbineEff = 0.74;
    extraBackpressurePa = 8_000 * speedNorm;
  }

  // Load coupling: turbo needs exhaust enthalpy to spin, so boost scales nonlinearly with throttle
  const loadFactor = Math.pow(safeThrottle, 1.35);

  // Above governed peak power RPM, wastegate/VGT smoothly tapers excess boost slightly
  const overspeedTaper =
    rpm > config.governedPeakPowerRpm
      ? Math.max(0.84, 1 - 0.25 * ((rpm - config.governedPeakPowerRpm) / Math.max(200, config.redlineRpm - config.governedPeakPowerRpm)))
      : 1.0;

  const boostGaugePa = config.targetBoostPa * spoolRpmFactor * loadFactor * overspeedTaper;
  const intakePressurePa = p0 + boostGaugePa;
  const compressorPressureRatio = intakePressurePa / p0;

  // Slight efficiency drop at very high pressure ratios (>3.6) or very low flow
  const prPenalty = Math.max(0, compressorPressureRatio - 3.4) * 0.05;
  const compressorEfficiency = Math.max(0.55, Math.min(0.82, baseCompressorEff - prPenalty));

  // Isentropic compression temperature rise: T_2 = T_0 * (1 + (PR^((gamma-1)/gamma) - 1) / eta_c)
  const gammaExp = (PHYSICS.GAMMA_AIR_COLD - 1) / PHYSICS.GAMMA_AIR_COLD;
  const isentropicFactor = Math.pow(compressorPressureRatio, gammaExp) - 1;
  const compressorOutletTempK = t0 * (1 + isentropicFactor / compressorEfficiency);

  // Charge-air intercooler heat exchange
  const intakeTempK =
    compressorOutletTempK - config.intercoolerEfficiency * (compressorOutletTempK - t0);

  // Charge air density (ideal gas law)
  const intakeAirDensityKgM3 = intakePressurePa / (PHYSICS.R_AIR_J_KG_K * intakeTempK);

  // Physically consistent exhaust backpressure derived from turbocharger power balance:
  // Required turbine specific work w_t = w_c / eta_mech_turbo.
  // Assuming nominal pre-turbine exhaust temperature T_exh_est ~ 780 K at full load,
  // higher compressor PR and lower turbine efficiency require higher exhaust manifold pressure.
  const compTempRiseK = compressorOutletTempK - t0;
  const nominalPreTurbTempK = t0 + 180 + 360 * safeThrottle;
  const requiredTurbineWorkRatio =
    (PHYSICS.CP_AIR_J_KG_K * compTempRiseK) /
    (PHYSICS.CP_EXHAUST_J_KG_K * nominalPreTurbTempK * turbineEff * 0.96);

  // Approximate turbine pressure ratio needed: 1 - (1/PR_t)^((gamma_e-1)/gamma_e) = workRatio
  const gammaExhExp = 0.242; // (1.32 - 1) / 1.32
  const clampedWorkRatio = Math.min(0.62, Math.max(0, requiredTurbineWorkRatio));
  const turbinePR = Math.pow(1 - clampedWorkRatio, -1 / gammaExhExp);

  // Downstream DPF/SCR + muffler backpressure
  const aftertreatmentDropPa =
    (4_000 + 14_000 * Math.pow(rpm / Math.max(1, config.redlineRpm), 1.8) * (0.35 + 0.65 * safeThrottle)) *
    config.exhaustRestrictionFactor;

  const exhaustPressurePa =
    (p0 + aftertreatmentDropPa) * turbinePR + extraBackpressurePa * safeThrottle;

  return {
    intakePressurePa,
    boostGaugePa,
    compressorPressureRatio,
    compressorEfficiency,
    compressorOutletTempK,
    intakeTempK,
    intakeAirDensityKgM3,
    exhaustPressurePa,
    compoundRecoveryFraction,
  };
}
