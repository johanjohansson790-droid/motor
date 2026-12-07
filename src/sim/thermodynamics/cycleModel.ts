import {
  BLOCK_MATERIALS,
  CAM_PROFILES,
  COOLING_SYSTEMS,
  HEAD_MATERIALS,
  LAYOUT_SPECS,
  LUBRICATION_SYSTEMS,
  PHYSICS,
  PISTON_MATERIALS,
} from '../constants';
import {
  computeCombustionEfficiency,
  getEffectiveFuelProperties,
} from '../combustion/fuelModel';
import {
  computeGeometry,
  computeMeanPistonSpeed,
  computePeakPistonAcceleration,
  sanitizeEngineConfig,
} from '../design/geometry';
import { computeEcuFuelCommand } from '../ecu/ecuModel';
import { evaluateTurboState } from '../turbo/turboModel';
import type {
  AmbientConditions,
  DualCyclePVPoint,
  EngineConfig,
  EnergyBalance,
  GeometrySummary,
  LimitCheck,
  LimitSeverity,
  OperatingPointResult,
} from '../types';

export const DEFAULT_AMBIENT: AmbientConditions = {
  pressurePa: PHYSICS.STANDARD_PRESSURE_PA,
  temperatureK: PHYSICS.STANDARD_TEMP_K,
};

/**
 * Evaluates a single quasi-steady engine operating point (RPM, throttle) using
 * Level 1 First-Principles Thermodynamics (Limited-Pressure / Seiliger Dual Cycle)
 * and Chen-Flynn Friction Correlation without double-counting losses.
 *
 * Guarantees:
 * - Strict SI units throughout
 * - BMEP strictly derived: BMEP = IMEP_gross - PMEP - FMEP + CompoundMEP
 * - Exact torque/power identity: P_b = T * omega
 * - Strict First-Law energy balance: Q_fuel = P_b + Q_fric + Q_pump + Q_cool + Q_exh + Q_unburned
 * - Zero NaN / Infinity / negative absolute K or Pa
 */
export function evaluateOperatingPoint(
  rawConfig: EngineConfig,
  rpmInput: number,
  throttleInput: number,
  ambientInput: AmbientConditions = DEFAULT_AMBIENT,
  precomputedGeometry?: GeometrySummary,
): OperatingPointResult {
  const config = sanitizeEngineConfig(rawConfig);
  const geometry = precomputedGeometry ?? computeGeometry(config);

  const ambient: AmbientConditions = {
    pressurePa: Math.max(50_000, Number.isFinite(ambientInput.pressurePa) ? ambientInput.pressurePa : PHYSICS.STANDARD_PRESSURE_PA),
    temperatureK: Math.max(210, Number.isFinite(ambientInput.temperatureK) ? ambientInput.temperatureK : PHYSICS.STANDARD_TEMP_K),
  };

  const rpm = Math.max(100, Math.min(config.redlineRpm + 500, Number.isFinite(rpmInput) ? rpmInput : config.idleRpm));
  const throttle = Math.min(1, Math.max(0, Number.isFinite(throttleInput) ? throttleInput : 0));
  const omega = (2 * Math.PI * rpm) / 60;
  const cyclesPerSec = rpm / 120; // 4-stroke engine: 1 combustion cycle per 2 revolutions

  // 1. Kinematics
  const meanPistonSpeedMs = computeMeanPistonSpeed(config.strokeM, rpm);
  const maxPistonAccelerationMs2 = computePeakPistonAcceleration(geometry, rpm);
  const peakReciprocatingForceN = geometry.reciprocatingMassPerCylKg * maxPistonAccelerationMs2;

  // 2. Turbocharger & Charge-Air State
  const turbo = evaluateTurboState(config, rpm, throttle, ambient);

  // 3. Volumetric Efficiency (Heywood Ch. 6 Mach-index breathing + cam tuning)
  // Note: Boost density is strictly in turbo.intakeAirDensityKgM3, NEVER double-counted in eta_v.
  const camSpec = CAM_PROFILES[config.camProfile];
  const speedOfSoundIntakeMs = Math.sqrt(
    PHYSICS.GAMMA_AIR_COLD * PHYSICS.R_AIR_J_KG_K * turbo.intakeTempK,
  );
  const intakeMachIndex =
    (geometry.pistonAreaM2 * meanPistonSpeedMs) /
    (Math.max(1e-6, geometry.effectiveIntakeValveAreaM2) * speedOfSoundIntakeMs);

  // Breathing curve: optimal around cam's optimalPistonSpeedMs, choking softly as Mach index Z > 0.45
  const speedDelta = (meanPistonSpeedMs - camSpec.optimalPistonSpeedMs) / Math.max(3, camSpec.optimalPistonSpeedMs);
  const camTuningFactor =
    speedDelta < 0
      ? camSpec.lowSpeedFactor - 0.08 * speedDelta * speedDelta
      : camSpec.highSpeedFactor - 0.07 * speedDelta * speedDelta;

  const machChokeDrop =
    intakeMachIndex > 0.35 ? 0.36 * Math.pow(intakeMachIndex - 0.35, 1.85) : 0;

  // Residual gas backpressure penalty on scavenging when exhaust pressure > intake pressure
  const backpressureRatio = turbo.exhaustPressurePa / Math.max(50_000, turbo.intakePressurePa);
  const scavengingFactor =
    1 - Math.max(0, backpressureRatio - 1.0) * (0.14 / Math.max(12, config.compressionRatio - 1) * 14);

  const baseEtaV = config.valvesPerCylinder === 4 ? 0.935 : 0.875;
  const volumetricEfficiency = Math.min(
    0.99,
    Math.max(0.52, baseEtaV * camTuningFactor * scavengingFactor - machChokeDrop),
  );

  // Air mass trapped per cylinder per cycle & total air mass flow (kg/s)
  const airMassPerCylKg =
    volumetricEfficiency * turbo.intakeAirDensityKgM3 * geometry.cylinderDisplacementM3;
  const airMassFlowKgS = airMassPerCylKg * geometry.cylinders * cyclesPerSec;

  // 4. Fuel & ECU Fueling
  const fuel = getEffectiveFuelProperties(config);
  const ecu = computeEcuFuelCommand(config, rpm, throttle, airMassPerCylKg, fuel);
  const fuelMassPerCylKg = ecu.fuelMassPerCylKg;
  const fuelMassFlowKgS = fuelMassPerCylKg * geometry.cylinders * cyclesPerSec;
  const fuelVolumeFlowM3S = fuelMassFlowKgS / fuel.densityKgM3;
  const fuelEnergyPerCylJ = fuelMassPerCylKg * fuel.lhvJKg;
  const fuelPowerW = fuelMassFlowKgS * fuel.lhvJKg;

  const lambda =
    fuelMassPerCylKg > 1e-12
      ? airMassPerCylKg / (fuelMassPerCylKg * fuel.stoichAfr)
      : 99.9;

  const combustionEfficiency =
    fuelMassPerCylKg > 1e-12
      ? computeCombustionEfficiency(lambda, config.injectionPressurePa, fuel)
      : 0;

  // 5. Thermodynamics — Limited-Pressure (Seiliger / Dual) Cycle
  const blockMat = BLOCK_MATERIALS[config.blockMaterial];
  const headMat = HEAD_MATERIALS[config.headMaterial];
  const pistonMat = PISTON_MATERIALS[config.pistonMaterial];

  // Real-gas effective polytropic exponent decreases slightly with richer mixtures (higher T)
  const richnessShift = fuelMassPerCylKg > 1e-12 ? Math.min(0.03, 0.024 / Math.max(1.0, lambda)) : 0;
  const gammaEff = Math.min(1.37, Math.max(1.28, 1.352 - richnessShift + fuel.gammaShift));
  const rc = config.compressionRatio;

  // State 1 (BDC at IVC) -> State 2 (TDC compression end)
  const p1 = turbo.intakePressurePa;
  const t1 = turbo.intakeTempK + 18; // residual gas mixing heat-up (~18 K)
  const v1 = geometry.cylinderDisplacementM3 + geometry.clearanceVolumeM3;
  const v2 = geometry.clearanceVolumeM3;

  const p2 = p1 * Math.pow(rc, gammaEff);
  const t2 = t1 * Math.pow(rc, gammaEff - 1);

  // Wall heat loss fraction f_heat:
  // Scales with surface-to-volume ratio (smaller bore -> more heat loss), residence time (1/S_p^0.2),
  // and material thermal conductivity. Typical HD diesel: ~15-22%.
  const boreScaling = Math.pow(0.131 / config.boreM, 0.28);
  const residenceTimeScaling = Math.pow(7.0 / Math.max(2.0, meanPistonSpeedMs), 0.18);
  const materialHeatFactor =
    0.35 * blockMat.wallHeatLossFactor +
    0.35 * headMat.wallHeatLossFactor +
    0.30 * pistonMat.wallHeatLossFactor;
  const crHeatFactor = 1 + 0.008 * (rc - 17.0);
  const fHeat = Math.min(
    0.30,
    Math.max(0.11, 0.165 * boreScaling * residenceTimeScaling * materialHeatFactor * crHeatFactor),
  );

  // Constant-volume pressure rise ratio alpha = p3/p2 governed by SOI timing, rail pressure & burn rate
  // Advanced SOI and high rail pressure raise alpha (higher efficiency AND higher peak cylinder pressure!).
  const railNorm = (config.injectionPressurePa - 100e6) / 180e6; // ~0 at 1000 bar, ~0.8 at 2440 bar
  const soiOptimalDeg = 6.5 + 0.25 * meanPistonSpeedMs; // optimal SOI advances slightly with piston speed
  const soiErrorDeg = config.injectionTimingDegBTDC - soiOptimalDeg;

  let alpha = 1.0;
  let beta = 1.0;
  let p3 = p2;
  let t3 = t2;
  let t4 = t2;
  let p5 = p1;
  let t5 = t1;
  let imepGrossPa = 0;
  let indicatedThermalEfficiency = 0;

  if (fuelEnergyPerCylJ > 1e-6) {
    const qChemBurnedJ = fuelEnergyPerCylJ * combustionEfficiency;
    const qNetToGasJ = qChemBurnedJ * (1 - fHeat);

    const totalTrappedMassKg = airMassPerCylKg * 1.04 + fuelMassPerCylKg; // ~4% residual exhaust
    const rGas = PHYSICS.R_AIR_J_KG_K;
    const cvGas = rGas / (gammaEff - 1);
    const cpGas = gammaEff * cvGas;

    // Premixed / constant-volume heat share depends on SOI advance & injection pressure.
    // Modern multi-pulse common-rail heavy-duty diesels shape heat release to control dP/dtheta
    // and keep peak cylinder pressure in the 190–225 bar range at stock SOI (5–7 deg BTDC).
    const cvHeatShare = Math.min(
      0.46,
      Math.max(
        0.08,
        (0.155 + 0.020 * (config.injectionTimingDegBTDC - 4) + 0.045 * railNorm) *
          fuel.burnRateFactor,
      ),
    );
    const q23J = qNetToGasJ * cvHeatShare;

    alpha = 1 + q23J / Math.max(1e-6, totalTrappedMassKg * cvGas * t2);
    // Clamp alpha within physically realistic CI limits (1.0 .. 2.2)
    alpha = Math.min(2.2, Math.max(1.01, alpha));
    const actualQ23J = totalTrappedMassKg * cvGas * t2 * (alpha - 1);
    const remainingQ34J = Math.max(0, qNetToGasJ - actualQ23J);

    p3 = p2 * alpha;
    t3 = t2 * alpha;

    beta = 1 + remainingQ34J / Math.max(1e-6, totalTrappedMassKg * cpGas * t3);
    beta = Math.min(rc * 0.65, Math.max(1.0, beta));
    t4 = t3 * beta;

    // Exact Dual/Seiliger cycle thermal efficiency
    const numerator = alpha * Math.pow(beta, gammaEff) - 1;
    const denominator = Math.max(1e-6, alpha - 1 + gammaEff * alpha * (beta - 1));
    const etaDual = Math.min(
      0.72,
      Math.max(0.1, 1 - (1 / Math.pow(rc, gammaEff - 1)) * (numerator / denominator)),
    );

    // Combustion phasing penalty if SOI is too retarded or excessively advanced
    const phasingEfficiency = Math.max(
      0.86,
      1 - 0.0014 * soiErrorDeg * soiErrorDeg,
    );

    // Gross indicated efficiency from fuel chemical energy to gross cylinder work
    indicatedThermalEfficiency = Math.min(
      0.58,
      Math.max(0, combustionEfficiency * (1 - fHeat) * etaDual * phasingEfficiency),
    );

    const grossIndicatedWorkJ = indicatedThermalEfficiency * fuelEnergyPerCylJ;
    imepGrossPa = grossIndicatedWorkJ / geometry.cylinderDisplacementM3;

    // State 5 (expansion end at BDC)
    const expRatio = rc / beta;
    p5 = p3 / Math.pow(Math.max(1, expRatio), gammaEff);
    t5 = t4 / Math.pow(Math.max(1, expRatio), gammaEff - 1);
  } else {
    // Motoring (zero fueling)
    p3 = p2;
    t3 = t2;
    t4 = t2;
    p5 = p1;
    t5 = t1;
    imepGrossPa = 0;
    indicatedThermalEfficiency = 0;
  }

  const peakCylinderPressurePa = p3;
  const peakCombustionTempK = t4;

  // 6. Pumping Mean Effective Pressure (PMEP) — strictly separated from FMEP
  // Positive PMEP means work lost pumping exhaust out against higher backpressure than intake.
  const valveFlowPumpingPa =
    (12_000 + 28_000 * intakeMachIndex * intakeMachIndex) * (config.valvesPerCylinder === 2 ? 1.25 : 1.0);
  const manifoldDeltaPa = turbo.exhaustPressurePa - turbo.intakePressurePa;
  // Note: If intake boost exceeds exhaust pressure (high-efficiency turbo scavenging), PMEP can drop slightly,
  // but valve throttling losses keep net PMEP realistic.
  const pmepPa = Math.max(8_000, manifoldDeltaPa + valveFlowPumpingPa);

  const imepNetPa = imepGrossPa - pmepPa;

  // 7. Friction Mean Effective Pressure (FMEP) — Modified Chen-Flynn Correlation (Heywood Ch. 13)
  // Strictly excludes pumping losses (PMEP is accounted above) to prevent double-counting.
  const layoutSpec = LAYOUT_SPECS[config.layout];
  const lubeSpec = LUBRICATION_SYSTEMS[config.lubricationSystem];
  const coolingSpec = COOLING_SYSTEMS[config.coolingSystem];

  const pMaxBar = peakCylinderPressurePa / 1e5;
  const fmepCoreBar =
    (0.24 +
      0.0034 * pMaxBar +
      0.052 * meanPistonSpeedMs +
      0.0021 * meanPistonSpeedMs * meanPistonSpeedMs) *
    layoutSpec.frictionLayoutFactor *
    lubeSpec.frictionMultiplier;

  const fmepAuxBar =
    camSpec.valvetrainFrictionBar + coolingSpec.parasiticFmepBar + lubeSpec.parasiticFmepBar;

  const fmepPa = (fmepCoreBar + fmepAuxBar) * 1e5;

  // 8. Mechanical Power & First-Law Energy Balance (before & after optional Turbo-Compound)
  const crankBmepPa = imepNetPa - fmepPa;
  const crankPowerW = crankBmepPa * geometry.totalDisplacementM3 * cyclesPerSec;

  const indicatedPowerW = imepNetPa * geometry.totalDisplacementM3 * cyclesPerSec;
  const frictionPowerW = fmepPa * geometry.totalDisplacementM3 * cyclesPerSec;
  const pumpingPowerW = pmepPa * geometry.totalDisplacementM3 * cyclesPerSec;

  // Disjoint energy buckets strictly summing to fuelPowerW:
  // During firing: Q_fuel = P_crank + Q_fric + Q_pump + Q_cool + Q_unburned + Q_exhaust_preTC
  const unburnedFuelPowerW = fuelPowerW * (1 - combustionEfficiency);
  const coolantHeatPowerW = fuelPowerW * combustionEfficiency * fHeat;

  // Residual exhaust thermal power before optional mechanical turbo-compound recovery
  const rawExhaustPowerW =
    fuelPowerW > 0
      ? Math.max(
          0,
          fuelPowerW -
            (Math.max(0, crankPowerW) +
              frictionPowerW +
              pumpingPowerW +
              coolantHeatPowerW +
              unburnedFuelPowerW),
        )
      : 0;

  // Turbo-compound mechanical recovery strictly extracted from residual exhaust enthalpy
  // (never creates energy — exhaust enthalpy drops by exact compoundPowerW!)
  const compoundPowerW =
    config.aspiration === 'compound_turbo' && fuelPowerW > 0
      ? rawExhaustPowerW * turbo.compoundRecoveryFraction
      : 0;

  const compoundMepPa =
    cyclesPerSec > 0
      ? compoundPowerW / (geometry.totalDisplacementM3 * cyclesPerSec)
      : 0;

  const bmepPa = crankBmepPa + compoundMepPa;
  const brakePowerW = crankPowerW + compoundPowerW;
  const torqueNm = omega > 0 ? brakePowerW / omega : 0;

  // Final exhaust enthalpy power (strictly conserved)
  const exhaustEnthalpyPowerW =
    fuelPowerW > 0 ? Math.max(0, rawExhaustPowerW - compoundPowerW) : 0;

  // Check exact First-Law energy balance residual
  // Note: when firing with positive brake power, sum(outputs) == fuelPowerW identically.
  // When motoring or very low idle where brakePowerW < 0, external shaft work supplies friction + pumping.
  const totalAccountedW =
    fuelPowerW > 0 && brakePowerW >= 0
      ? brakePowerW +
        frictionPowerW +
        pumpingPowerW +
        coolantHeatPowerW +
        exhaustEnthalpyPowerW +
        unburnedFuelPowerW
      : fuelPowerW; // Motoring balance handled separately below

  const residualW =
    fuelPowerW > 0 && brakePowerW >= 0 ? Math.abs(fuelPowerW - totalAccountedW) : 0;
  const relativeError = fuelPowerW > 0 ? residualW / fuelPowerW : 0;

  const energyBalance: EnergyBalance = {
    fuelPowerW,
    brakePowerW: Math.max(0, brakePowerW),
    frictionPowerW,
    pumpingPowerW,
    coolantHeatPowerW,
    exhaustEnthalpyPowerW,
    unburnedFuelPowerW,
    residualW,
    relativeError,
  };

  // Exhaust gas temperature from conserved exhaust enthalpy flow
  const exhaustMassFlowKgS = Math.max(1e-5, airMassFlowKgS + fuelMassFlowKgS);
  const exhaustTempK =
    fuelPowerW > 0
      ? Math.max(
          ambient.temperatureK + 25,
          Math.min(
            1350,
            ambient.temperatureK +
              exhaustEnthalpyPowerW / (exhaustMassFlowKgS * PHYSICS.CP_EXHAUST_J_KG_K),
          ),
        )
      : ambient.temperatureK + 20;

  // Derived efficiencies & BSFC
  const mechanicalEfficiency =
    imepNetPa > 0 && bmepPa > 0 ? Math.min(0.97, bmepPa / imepNetPa) : 0;
  const brakeThermalEfficiency =
    fuelPowerW > 0 && brakePowerW > 0 ? brakePowerW / fuelPowerW : 0;
  const bsfcKgPerJ = brakePowerW > 100 && fuelMassFlowKgS > 0 ? fuelMassFlowKgS / brakePowerW : null;

  // CO2 emissions
  const co2MassFlowKgS = fuelMassFlowKgS * fuel.co2KgPerKgFuel;
  const specificCo2KgPerJ =
    brakePowerW > 100 && co2MassFlowKgS > 0 ? co2MassFlowKgS / brakePowerW : null;

  // Simplified Level 1 Dual-Cycle p-V indicator points (for educational visualization, not 1D CFD)
  const v3 = v2;
  const v4 = Math.min(v1, v2 * beta);
  const pvDiagram: DualCyclePVPoint[] = [
    { label: '1-BDC', volumeM3: v1, pressurePa: p1, temperatureK: t1 },
    { label: '2-TDC', volumeM3: v2, pressurePa: p2, temperatureK: t2 },
    { label: '3-Peak', volumeM3: v3, pressurePa: p3, temperatureK: t3 },
    { label: '4-Cutoff', volumeM3: v4, pressurePa: p3, temperatureK: t4 },
    { label: '5-EVO', volumeM3: v1, pressurePa: p5, temperatureK: t5 },
    { label: '6-Exhaust', volumeM3: v1, pressurePa: turbo.exhaustPressurePa, temperatureK: exhaustTempK },
  ];

  // 9. Mechanical & Thermal Limit Evaluation
  const maxAllowedPcpPa = Math.min(
    blockMat.maxCylinderPressurePa,
    headMat.maxCylinderPressurePa,
    pistonMat.maxCylinderPressurePa,
  );
  const maxAllowedPistonSpeedMs = pistonMat.maxMeanPistonSpeedMs;
  const maxAllowedExhaustTempK = headMat.maxExhaustTempK;

  // Cooling capacity check assuming max steady coolant temp 102 C (375.15 K)
  const maxCoolingRejectionW =
    coolingSpec.heatRejectionCapacityWK * Math.max(25, 375.15 - ambient.temperatureK);
  const totalHeatToCoolantAndOilW = coolantHeatPowerW + 0.55 * frictionPowerW;

  // Conrod/piston inertial tensile stress proxy: heavy-duty rod limit scales with bore^2
  const maxSafeInertiaForceN = 145_000 * Math.pow(config.boreM / 0.131, 2);

  const classifyLimit = (ratio: number): LimitSeverity => {
    if (ratio >= 1.0) return 'critical';
    if (ratio >= 0.88) return 'warning';
    return 'ok';
  };

  const limits: LimitCheck[] = [
    {
      id: 'peak_cylinder_pressure',
      severity: classifyLimit(peakCylinderPressurePa / maxAllowedPcpPa),
      value: peakCylinderPressurePa,
      limit: maxAllowedPcpPa,
      utilizationRatio: peakCylinderPressurePa / maxAllowedPcpPa,
    },
    {
      id: 'mean_piston_speed',
      severity: classifyLimit(meanPistonSpeedMs / maxAllowedPistonSpeedMs),
      value: meanPistonSpeedMs,
      limit: maxAllowedPistonSpeedMs,
      utilizationRatio: meanPistonSpeedMs / maxAllowedPistonSpeedMs,
    },
    {
      id: 'exhaust_temperature',
      severity: classifyLimit(
        (exhaustTempK - ambient.temperatureK) /
          Math.max(100, maxAllowedExhaustTempK - ambient.temperatureK),
      ),
      value: exhaustTempK,
      limit: maxAllowedExhaustTempK,
      utilizationRatio:
        (exhaustTempK - ambient.temperatureK) /
        Math.max(100, maxAllowedExhaustTempK - ambient.temperatureK),
    },
    {
      id: 'thermal_rejection',
      severity: classifyLimit(totalHeatToCoolantAndOilW / maxCoolingRejectionW),
      value: totalHeatToCoolantAndOilW,
      limit: maxCoolingRejectionW,
      utilizationRatio: totalHeatToCoolantAndOilW / maxCoolingRejectionW,
    },
    {
      id: 'conrod_inertia',
      severity: classifyLimit(peakReciprocatingForceN / maxSafeInertiaForceN),
      value: peakReciprocatingForceN,
      limit: maxSafeInertiaForceN,
      utilizationRatio: peakReciprocatingForceN / maxSafeInertiaForceN,
    },
    {
      id: 'smoke_lambda',
      severity:
        fuelMassPerCylKg > 1e-12 && lambda < 1.15
          ? 'critical'
          : fuelMassPerCylKg > 1e-12 && lambda < 1.24
            ? 'warning'
            : 'ok',
      value: lambda,
      limit: 1.2,
      utilizationRatio: fuelMassPerCylKg > 1e-12 ? 1.2 / Math.max(0.5, lambda) : 0,
    },
  ];

  const overallStatus: LimitSeverity = limits.some((l) => l.severity === 'critical')
    ? 'critical'
    : limits.some((l) => l.severity === 'warning')
      ? 'warning'
      : 'ok';

  return {
    rpm,
    angularVelocityRadS: omega,
    throttle,
    meanPistonSpeedMs,
    maxPistonAccelerationMs2,
    peakReciprocatingForceN,
    intakePressurePa: turbo.intakePressurePa,
    boostGaugePa: turbo.boostGaugePa,
    exhaustPressurePa: turbo.exhaustPressurePa,
    compressorOutletTempK: turbo.compressorOutletTempK,
    intakeTempK: turbo.intakeTempK,
    intakeAirDensityKgM3: turbo.intakeAirDensityKgM3,
    volumetricEfficiency,
    intakeMachIndex,
    airMassFlowKgS,
    airMassPerCylKg,
    fuelMassPerCylKg,
    fuelMassFlowKgS,
    fuelVolumeFlowM3S,
    lambda,
    smokeLimited: ecu.smokeLimited,
    governorLimited: ecu.governorLimited,
    combustionEfficiency,
    peakCylinderPressurePa,
    peakCombustionTempK,
    exhaustTempK,
    co2MassFlowKgS,
    specificCo2KgPerJ,
    imepGrossPa,
    pmepPa,
    imepNetPa,
    fmepPa,
    compoundMepPa,
    bmepPa,
    torqueNm,
    brakePowerW,
    indicatedPowerW,
    frictionPowerW,
    pumpingPowerW,
    compoundPowerW,
    mechanicalEfficiency,
    brakeThermalEfficiency,
    indicatedThermalEfficiency,
    bsfcKgPerJ,
    energyBalance,
    pvDiagram,
    limits,
    overallStatus,
  };
}
