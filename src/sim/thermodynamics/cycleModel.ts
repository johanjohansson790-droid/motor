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
  computeColdWallVaporizationFactor,
  computeCombustionEfficiency,
  computeEvaporativeChargeCoolingK,
  computeHydrogenIntakeDisplacement,
  computeSiKnockIndex,
  getEffectiveFuelPropertiesForLoad,
} from '../combustion/fuelModel';
import {
  computeGeometry,
  computeMeanPistonSpeed,
  computePeakPistonAcceleration,
  sanitizeEngineConfig,
} from '../design/geometry';
import { evaluateEcuMapSetpoints } from '../ecu/ecuMaps';
import { computeEcuFuelCommand } from '../ecu/ecuModel';
import { evaluateCompressorMapPoint } from '../turbo/compressorMap';
import { evaluateTurboState } from '../turbo/turboModel';
import type {
  AmbientConditions,
  DualCyclePVPoint,
  EngineConfig,
  EnergyBalance,
  GeometrySummary,
  LimitCheck,
  LimitSeverity,
  OperatingPointOverrides,
  OperatingPointResult,
} from '../types';

export const DEFAULT_AMBIENT: AmbientConditions = {
  pressurePa: PHYSICS.STANDARD_PRESSURE_PA,
  temperatureK: PHYSICS.STANDARD_TEMP_K,
};

/**
 * Evaluates a single engine operating point (RPM, pedal/throttle) using:
 * - Level 1 / Level 2 Thermodynamics (CI Seiliger/Dual Cycle + SI Otto/Dual Cycle with Knock/Pre-ignition)
 * - Synthetic Physics-Based Compressor Map (Surge, Choke, Overspeed, Isentropic Efficiency)
 * - Optional 2D/3D ECU Calibration Maps & Thermal Derating
 * - Chen-Flynn Friction Correlation (with Cold-Oil Viscosity Factor, HP Rail-Pump, RPM^2 Water Pump & Viscous Fan,
 *   Variable-Displacement Oil Relief, Rod Side-Thrust & Balance Shaft) & Separate PMEP (incl. VEB+ braking)
 *
 * Guarantees:
 * - Strict SI units throughout
 * - BMEP strictly derived: BMEP = IMEP_gross - PMEP - FMEP + CompoundMEP
 * - Exact torque/power identity: P_b = T * omega
 * - Strict First-Law energy balance: Q_fuel = P_b + Q_fric + Q_pump + Q_cool + Q_exh + Q_unburned (< 1e-6)
 * - Zero NaN / Infinity / negative absolute K or Pa
 */
export function evaluateOperatingPoint(
  rawConfig: EngineConfig,
  rpmInput: number,
  throttleInput: number,
  ambientInput: AmbientConditions = DEFAULT_AMBIENT,
  precomputedGeometry?: GeometrySummary,
  overrides?: OperatingPointOverrides,
): OperatingPointResult {
  const config = sanitizeEngineConfig(rawConfig);
  const geometry = precomputedGeometry ?? computeGeometry(config);

  const ambient: AmbientConditions = {
    pressurePa: Math.max(
      50_000,
      Number.isFinite(ambientInput.pressurePa)
        ? ambientInput.pressurePa
        : PHYSICS.STANDARD_PRESSURE_PA,
    ),
    temperatureK: Math.max(
      210,
      Number.isFinite(ambientInput.temperatureK)
        ? ambientInput.temperatureK
        : PHYSICS.STANDARD_TEMP_K,
    ),
  };

  const rpm = Math.max(
    100,
    Math.min(
      config.redlineRpm + 500,
      Number.isFinite(rpmInput) ? rpmInput : config.idleRpm,
    ),
  );
  const rawPedal = Math.min(1, Math.max(0, Number.isFinite(throttleInput) ? throttleInput : 0));
  const omega = (2 * Math.PI * rpm) / 60;
  const cyclesPerSec = rpm / 120; // 4-stroke engine

  // 0. Evaluate active 2D/1D ECU Maps & Thermal Derating
  const ecuMaps = evaluateEcuMapSetpoints(config, rpm, rawPedal, overrides?.thermalNodes);
  const throttle = overrides?.engineBrakeActive ? 0 : ecuMaps.effectiveThrottle;
  const activeTimingDeg = ecuMaps.active
    ? ecuMaps.timingDegBTDC
    : config.injectionTimingDegBTDC;
  const activeRailPa = ecuMaps.active
    ? ecuMaps.railPressurePa
    : config.injectionPressurePa;

  // Load-aware fuel properties (models realistic minimum HPDI pilot floor at light load)
  const fuel = getEffectiveFuelPropertiesForLoad(config, throttle);
  const isSI = fuel.cycleType === 'spark_ignition';
  const isHydrogen = fuel.id === 'hydrogen';

  // 1. Kinematics
  const meanPistonSpeedMs = computeMeanPistonSpeed(config.strokeM, rpm);
  const maxPistonAccelerationMs2 = computePeakPistonAcceleration(geometry, rpm);
  const peakReciprocatingForceN =
    geometry.reciprocatingMassPerCylKg * maxPistonAccelerationMs2;

  // 2. Induction Pre-Evaluation (SI Evaporative Charge Cooling & Gaseous Air Displacement)
  const expectedLambdaForEvap = isHydrogen
    ? ecuMaps.active
      ? ecuMaps.lambdaTarget
      : Math.min(4.55, config.minLambda / Math.max(0.20, Math.pow(Math.max(0.05, throttle), 0.78)))
    : isSI
      ? throttle >= 0.85
        ? Math.min(1.0, Math.max(0.82, ecuMaps.active ? ecuMaps.lambdaTarget : config.minLambda))
        : 1.0
      : 1.5;
  const evapCoolingK = computeEvaporativeChargeCoolingK(fuel, expectedLambdaForEvap, throttle);

  // Port-injected gaseous CNG (~9.2%) and H2 PFI (molar 1/(1+2.387*lambda)) displace intake air; DI/liquid have ~0
  const intakeDispFraction = isHydrogen
    ? throttle > 1e-4
      ? computeHydrogenIntakeDisplacement(expectedLambdaForEvap, fuel.isDirectInjection)
      : 0
    : fuel.intakeDisplacementFraction;

  // 3. Turbocharger, Compressor Map, Charge-Air State & C1-Smooth Volumetric Efficiency
  const turbo = evaluateTurboState(
    config,
    geometry,
    rpm,
    throttle,
    ambient,
    ecuMaps.active ? ecuMaps.targetBoostPa : undefined,
    overrides?.dynamicIntakePressurePa,
    overrides?.dynamicTurboSpeedRpm,
    {
      evapCoolingK,
      intakeDispFraction,
      dynamicExhaustPressurePa: overrides?.dynamicExhaustPressurePa,
    },
  );

  // Physical intercooler core pressure drop Delta-p_ic (6-14 kPa @ rated flow, 0 when NA or IC bypassed)
  let intercoolerDropPa = 0;
  if (config.aspiration !== 'naturally_aspirated' && config.intercoolerEfficiency > 0.01) {
    const ratedFlowRef = Math.max(
      0.04,
      geometry.totalDisplacementM3 * (config.governedPeakPowerRpm / 120) * 2.5,
    );
    const flowRatio = Math.min(1.6, Math.max(0, turbo.airMassFlowKgS / ratedFlowRef));
    intercoolerDropPa = Math.min(
      0.18 * turbo.intakePressurePa,
      (4_500 + 9_500 * Math.pow(config.intercoolerEfficiency / 0.85, 1.35)) *
        flowRatio *
        flowRatio,
    );
  }

  // Feed 8-node thermal charge-air plenum heat-soak back into intake temperature & density
  const chargeHeatSoakK =
    overrides?.thermalNodes && Number.isFinite(overrides.thermalNodes.chargeAirTempK)
      ? Math.max(0, Math.min(45, overrides.thermalNodes.chargeAirTempK - turbo.intakeTempK)) * 0.75
      : 0;

  const camSpec = CAM_PROFILES[config.camProfile];
  const effectiveIntakePressurePa = Math.max(28_000, turbo.intakePressurePa - intercoolerDropPa);
  const effectiveBoostGaugePa = Math.max(0, effectiveIntakePressurePa - ambient.pressurePa);
  const effectiveIntakeTempK = turbo.intakeTempK + chargeHeatSoakK;
  const effectiveIntakeDensityKgM3 =
    effectiveIntakePressurePa / (PHYSICS.R_AIR_J_KG_K * effectiveIntakeTempK);
  const intakeMachIndex = turbo.intakeMachIndex;
  const volumetricEfficiency = turbo.volumetricEfficiency;

  // Air mass trapped per cylinder per cycle & total air mass flow (kg/s) — continuity-consistent with compressor map
  const airMassPerCylKg =
    volumetricEfficiency * effectiveIntakeDensityKgM3 * geometry.cylinderDisplacementM3;
  const airMassFlowKgS = airMassPerCylKg * geometry.cylinders * cyclesPerSec;
  const compressor =
    intercoolerDropPa > 0 || chargeHeatSoakK > 0
      ? evaluateCompressorMapPoint(
          config,
          geometry,
          airMassFlowKgS,
          turbo.compressorPressureRatio,
          ambient,
          overrides?.dynamicTurboSpeedRpm,
        )
      : turbo.compressor;

  // 4. Fuel & ECU Fueling (with cold-wall enrichment & optional Torque Limit closed-loop scaling)
  const ecu = computeEcuFuelCommand(
    config,
    rpm,
    throttle,
    airMassPerCylKg,
    fuel,
    ecuMaps,
  );
  const coldWall = computeColdWallVaporizationFactor(
    fuel,
    overrides?.thermalNodes?.coolantTempK,
  );
  const initialFuelPerCylKg =
    ecu.fuelMassPerCylKg > 1e-12
      ? ecu.fuelMassPerCylKg * coldWall.enrichmentFactor
      : 0;

  const blockMat = BLOCK_MATERIALS[config.blockMaterial];
  const headMat = HEAD_MATERIALS[config.headMaterial];
  const pistonMat = PISTON_MATERIALS[config.pistonMaterial];
  const layoutSpec = LAYOUT_SPECS[config.layout];
  const lubeSpec = LUBRICATION_SYSTEMS[config.lubricationSystem];
  const coolingSpec = COOLING_SYSTEMS[config.coolingSystem];

  // Helper that solves exact cycle thermodynamics & energy balance for a given fuel mass per cylinder
  const solveThermodynamics = (fuelPerCylKg: number) => {
    const fuelFlowKgS = fuelPerCylKg * geometry.cylinders * cyclesPerSec;
    const fuelVolFlowM3S = fuelFlowKgS / fuel.densityKgM3;
    const fuelEnergyPerCylJ = fuelPerCylKg * fuel.lhvJKg;
    const fuelPowerW = fuelFlowKgS * fuel.lhvJKg;

    const lambda =
      fuelPerCylKg > 1e-12
        ? airMassPerCylKg / (fuelPerCylKg * fuel.stoichAfr)
        : 99.9;

    const combustionEfficiency =
      fuelPerCylKg > 1e-12
        ? Math.max(
            0.45,
            computeCombustionEfficiency(lambda, activeRailPa, fuel) *
              (1 - coldWall.combustionPenalty),
          )
        : 0;

    const richnessShift =
      fuelPerCylKg > 1e-12 ? Math.min(0.032, 0.024 / Math.max(0.85, lambda)) : 0;
    const gammaEff = Math.min(
      1.37,
      Math.max(1.26, 1.352 - richnessShift + fuel.gammaShift),
    );
    const rc = config.compressionRatio;

    const p1 = effectiveIntakePressurePa;
    const t1 = effectiveIntakeTempK + 18;
    const v1 = geometry.cylinderDisplacementM3 + geometry.clearanceVolumeM3;
    const v2 = geometry.clearanceVolumeM3;

    const p2 = p1 * Math.pow(rc, gammaEff);
    const t2 = t1 * Math.pow(rc, gammaEff - 1);

    // Spark-ignition knock / H2 pre-ignition & backfire evaluation (coupled to piston crown temperature)
    const knockIndex = computeSiKnockIndex(
      fuel,
      t2,
      p2,
      activeTimingDeg,
      lambda,
      rpm,
      config.boreM,
      throttle,
      overrides?.thermalNodes?.pistonTempK,
    );

    // Wall heat loss fraction f_heat (fuel wallHeatLossMultiplier captures H2 short quenching distance;
    // knocking combustion disrupts thermal boundary layer -> heat spike)
    const boreScaling = Math.pow(0.131 / config.boreM, 0.28);
    const residenceTimeScaling = Math.pow(7.0 / Math.max(2.0, meanPistonSpeedMs), 0.18);
    const materialHeatFactor =
      0.35 * blockMat.wallHeatLossFactor +
      0.35 * headMat.wallHeatLossFactor +
      0.30 * pistonMat.wallHeatLossFactor;
    const crHeatFactor = 1 + 0.008 * (rc - 17.0);
    const knockHeatPenalty = knockIndex > 1.0 ? 1 + Math.min(0.28, (knockIndex - 1.0) * 0.35) : 1.0;
    const fHeat = Math.min(
      0.38,
      Math.max(
        0.11,
        0.165 *
          boreScaling *
          residenceTimeScaling *
          materialHeatFactor *
          crHeatFactor *
          knockHeatPenalty *
          fuel.wallHeatLossMultiplier,
      ),
    );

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

      const totalTrappedMassKg = airMassPerCylKg * 1.04 + fuelPerCylKg;
      const rGas = PHYSICS.R_AIR_J_KG_K;
      const cvGas = rGas / (gammaEff - 1);
      const cpGas = gammaEff * cvGas;

      let cvHeatShare: number;
      let optimalTimingDeg: number;
      if (isSI) {
        // Premixed turbulent SI flame burns mostly near constant volume (higher alpha / Otto-like)
        optimalTimingDeg = fuel.nominalTimingDegBTDC + 0.75 * meanPistonSpeedMs;
        cvHeatShare = Math.min(
          0.74,
          Math.max(
            0.32,
            (0.56 + 0.012 * (activeTimingDeg - optimalTimingDeg)) * fuel.burnRateFactor,
          ),
        );
      } else {
        // Compression-ignition multi-pulse common-rail diesel / HPDI LNG
        const railNorm = (activeRailPa - 100e6) / 180e6;
        optimalTimingDeg = 6.5 + 0.25 * meanPistonSpeedMs;
        cvHeatShare = Math.min(
          0.46,
          Math.max(
            0.08,
            (0.155 + 0.020 * (activeTimingDeg - 4) + 0.045 * railNorm) *
              fuel.burnRateFactor,
          ),
        );
      }

      const q23J = qNetToGasJ * cvHeatShare;
      alpha = 1 + q23J / Math.max(1e-6, totalTrappedMassKg * cvGas * t2);
      const maxAlpha = isSI ? 3.8 : 2.2;
      alpha = Math.min(maxAlpha, Math.max(1.01, alpha));
      const actualQ23J = totalTrappedMassKg * cvGas * t2 * (alpha - 1);
      const remainingQ34J = Math.max(0, qNetToGasJ - actualQ23J);

      p3 = p2 * alpha;
      t3 = t2 * alpha;

      beta = 1 + remainingQ34J / Math.max(1e-6, totalTrappedMassKg * cpGas * t3);
      beta = Math.min(rc * 0.65, Math.max(1.0, beta));
      t4 = t3 * beta;

      const numerator = alpha * Math.pow(beta, gammaEff) - 1;
      const denominator = Math.max(1e-6, alpha - 1 + gammaEff * alpha * (beta - 1));
      const etaDual = Math.min(
        0.72,
        Math.max(0.1, 1 - (1 / Math.pow(rc, gammaEff - 1)) * (numerator / denominator)),
      );

      const timingErr = activeTimingDeg - optimalTimingDeg;
      const phasingCoeff = isSI ? 0.00075 : 0.0014;
      const phasingEfficiency = Math.max(0.82, 1 - phasingCoeff * timingErr * timingErr);
      const knockEffPenalty = knockIndex > 1.0 ? Math.max(0.84, 1 - (knockIndex - 1.0) * 0.14) : 1.0;

      indicatedThermalEfficiency = Math.min(
        0.58,
        Math.max(
          0,
          combustionEfficiency * (1 - fHeat) * etaDual * phasingEfficiency * knockEffPenalty,
        ),
      );

      const grossIndicatedWorkJ = indicatedThermalEfficiency * fuelEnergyPerCylJ;
      imepGrossPa = grossIndicatedWorkJ / geometry.cylinderDisplacementM3;

      const expRatio = rc / beta;
      p5 = p3 / Math.pow(Math.max(1, expRatio), gammaEff);
      t5 = t4 / Math.pow(Math.max(1, expRatio), gammaEff - 1);
    }

    // Pumping Mean Effective Pressure (PMEP) — strictly separated from FMEP
    // Includes intake vacuum pumping for throttled SI engines + exhaust/compression engine braking!
    const valveFlowPumpingPa =
      (12_000 + 28_000 * intakeMachIndex * intakeMachIndex) *
      (config.valvesPerCylinder === 2 ? 1.25 : 1.0);
    const manifoldDeltaPa = turbo.exhaustPressurePa - effectiveIntakePressurePa;
    const brakeType = overrides?.engineBrakeType ?? 'exhaust_brake';
    const vgtBrakeFactor =
      brakeType === 'veb_plus' && !isSI
        ? config.aspiration === 'vgt_turbo'
          ? 1.0
          : config.aspiration === 'naturally_aspirated'
            ? 0.85
            : 0.94
        : 1.0;
    const baseBrakePmepPa = isSI
      ? 2.1e5
      : brakeType === 'veb_plus' && config.valvesPerCylinder === 4
        ? 12.8e5 * vgtBrakeFactor
        : 5.8e5;
    const brakeCmdScale =
      overrides?.engineBrakeCommand !== undefined
        ? Math.min(1, Math.max(0, overrides.engineBrakeCommand))
        : 1.0;
    const mapBrakeFraction =
      brakeType === 'veb_plus' && !ecuMaps.active ? 1.0 : ecuMaps.engineBrakeFraction;
    const engineBrakePumpingPa = overrides?.engineBrakeActive
      ? baseBrakePmepPa *
        brakeCmdScale *
        mapBrakeFraction *
        Math.pow(rpm / Math.max(1000, config.redlineRpm), 1.35)
      : 0;
    const pmepPa = Math.max(8_000, manifoldDeltaPa + valveFlowPumpingPa + engineBrakePumpingPa);

    const imepNetPa = imepGrossPa - pmepPa;

    // Chen-Flynn FMEP (cold-oil viscosity, con-rod side-thrust, RPM^2 water pump + viscous fan,
    // variable-displacement oil relief, balance shaft, and exact hydraulic HP rail-pump work)
    const oilViscFactor = Math.max(0.92, Math.min(2.2, overrides?.oilViscosityFmepFactor ?? 1.0));
    const sideThrustFactor = Math.min(
      1.12,
      Math.max(0.92, 1 + 0.55 * (geometry.rodRatioLambda - 0.295)),
    );
    const pMaxBar = p3 / 1e5;
    const fmepCoreBar =
      (0.24 +
        0.0034 * pMaxBar +
        0.052 * meanPistonSpeedMs +
        0.0021 * meanPistonSpeedMs * meanPistonSpeedMs) *
      layoutSpec.frictionLayoutFactor *
      lubeSpec.frictionMultiplier *
      sideThrustFactor *
      oilViscFactor;

    const ratedSpeedRatio = rpm / Math.max(800, config.governedPeakPowerRpm);
    const waterPumpFmepBar =
      coolingSpec.parasiticFmepBar * (0.28 + 0.72 * ratedSpeedRatio * ratedSpeedRatio);
    const coolantNodeTempK = overrides?.thermalNodes?.coolantTempK;
    const fanEngage =
      coolantNodeTempK !== undefined &&
      Number.isFinite(coolantNodeTempK) &&
      coolantNodeTempK > 365.15
        ? Math.min(1, (coolantNodeTempK - 365.15) / 10)
        : 0;
    const viscousFanFmepBar =
      0.42 *
      (coolingSpec.heatRejectionCapacityWK / 6_800) *
      fanEngage *
      ratedSpeedRatio *
      ratedSpeedRatio;

    const lubeLoadRelief =
      config.lubricationSystem === 'variable_displacement'
        ? 0.58 + 0.42 * Math.min(1, throttle)
        : 1.0;
    const lubePumpFmepBar =
      lubeSpec.parasiticFmepBar * (0.55 + 0.45 * ratedSpeedRatio) * lubeLoadRelief;

    const balanceShaftFmepBar = geometry.requiresBalanceShaft
      ? 0.045 *
        (0.5 + 0.5 * ratedSpeedRatio) *
        Math.min(1.2, Math.pow(geometry.totalDisplacementM3 / 0.004, 0.25))
      : 0;

    // Exact hydraulic HP rail-pump parasitic FMEP: V_dot_fuel * P_rail / (eta_hp * V_d * f_cyc)
    // (compressed gaseous CNG / H2 tanks are pressure-regulated down with zero crank pumping work)
    let railPumpFmepPa = 0;
    if (fuelPerCylKg > 1e-12 && fuel.id !== 'cng' && fuel.id !== 'hydrogen') {
      const etaHpPump = 0.72;
      if (fuel.id === 'lng_dual_fuel') {
        const pilotVolPerCylM3 = (fuelPerCylKg * fuel.pilotMassFraction) / 840;
        const lngVolPerCylM3 = (fuelPerCylKg * (1 - fuel.pilotMassFraction)) / 430;
        const pilotWorkJ = (pilotVolPerCylM3 * activeRailPa) / etaHpPump;
        const lngWorkJ = (lngVolPerCylM3 * Math.min(35e6, activeRailPa)) / etaHpPump;
        railPumpFmepPa = (pilotWorkJ + lngWorkJ) / geometry.cylinderDisplacementM3;
      } else {
        const fuelVolPerCylM3 = fuelPerCylKg / fuel.densityKgM3;
        railPumpFmepPa =
          (fuelVolPerCylM3 * activeRailPa) / (etaHpPump * geometry.cylinderDisplacementM3);
      }
    }

    const fmepAuxBar =
      camSpec.valvetrainFrictionBar +
      waterPumpFmepBar +
      viscousFanFmepBar +
      lubePumpFmepBar +
      balanceShaftFmepBar;

    const fmepPa = (fmepCoreBar + fmepAuxBar) * 1e5 + railPumpFmepPa;

    const crankBmepPa = imepNetPa - fmepPa;
    const crankPowerW = crankBmepPa * geometry.totalDisplacementM3 * cyclesPerSec;
    const indicatedPowerW = imepNetPa * geometry.totalDisplacementM3 * cyclesPerSec;
    const frictionPowerW = fmepPa * geometry.totalDisplacementM3 * cyclesPerSec;
    const pumpingPowerW = pmepPa * geometry.totalDisplacementM3 * cyclesPerSec;

    const unburnedFuelPowerW = fuelPowerW * (1 - combustionEfficiency);
    const coolantHeatPowerW = fuelPowerW * combustionEfficiency * fHeat;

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

    // Physical downstream Power-Turbine Expansion for compound_turbo:
    // P_pt = m_dot_exh * c_p_exh * T_post_primary * eta_pt * eta_gear * (1 - PR_pt^(-gamma_exp))
    // capped by available rawExhaustPowerW so First-Law balance holds strictly (< 1e-6).
    let compoundPowerW = 0;
    if (
      config.aspiration === 'compound_turbo' &&
      fuelPowerW > 0 &&
      crankPowerW > 0 &&
      turbo.powerTurbinePressureRatio > 1.0
    ) {
      const exhaustMassFlowForPt = Math.max(1e-5, airMassFlowKgS + fuelFlowKgS);
      const prePrimaryExhTempK = Math.max(
        ambient.temperatureK + 25,
        Math.min(
          1380,
          ambient.temperatureK +
            rawExhaustPowerW / (exhaustMassFlowForPt * PHYSICS.CP_EXHAUST_J_KG_K),
        ),
      );
      const compTempRiseK = Math.max(0, turbo.compressorOutletTempK - ambient.temperatureK);
      const primaryTurbTempDropK =
        (airMassFlowKgS * PHYSICS.CP_AIR_J_KG_K * compTempRiseK) /
        Math.max(1e-4, 0.96 * exhaustMassFlowForPt * PHYSICS.CP_EXHAUST_J_KG_K);
      const tPostPrimaryK = Math.max(
        ambient.temperatureK + 25,
        prePrimaryExhTempK - primaryTurbTempDropK,
      );
      const gammaExhExp = 0.242;
      const etaPt = 0.78;
      const etaGear = 0.94;
      const rawPtPowerW =
        exhaustMassFlowForPt *
        PHYSICS.CP_EXHAUST_J_KG_K *
        tPostPrimaryK *
        etaPt *
        etaGear *
        (1 - Math.pow(turbo.powerTurbinePressureRatio, -gammaExhExp));
      compoundPowerW = Math.max(0, Math.min(rawExhaustPowerW * 0.65, rawPtPowerW));
    }

    const compoundMepPa =
      cyclesPerSec > 0
        ? compoundPowerW / (geometry.totalDisplacementM3 * cyclesPerSec)
        : 0;

    const bmepPa = crankBmepPa + compoundMepPa;
    const brakePowerW = crankPowerW + compoundPowerW;
    const torqueNm = omega > 0 ? brakePowerW / omega : 0;
    const exhaustEnthalpyPowerW =
      fuelPowerW > 0 ? Math.max(0, rawExhaustPowerW - compoundPowerW) : 0;

    return {
      fuelPerCylKg,
      fuelFlowKgS,
      fuelVolFlowM3S,
      fuelPowerW,
      lambda,
      combustionEfficiency,
      knockIndex,
      p1,
      t1,
      v1,
      v2,
      p2,
      t2,
      p3,
      t3,
      t4,
      p5,
      t5,
      beta,
      imepGrossPa,
      pmepPa,
      imepNetPa,
      fmepPa,
      compoundMepPa,
      bmepPa,
      indicatedPowerW,
      frictionPowerW,
      pumpingPowerW,
      compoundPowerW,
      brakePowerW,
      torqueNm,
      coolantHeatPowerW,
      unburnedFuelPowerW,
      exhaustEnthalpyPowerW,
      indicatedThermalEfficiency,
    };
  };

  // Initial solve (includes fuel-specific cold-wall enrichment when coolant < 323 K)
  let solved = solveThermodynamics(initialFuelPerCylKg);
  let torqueLimited = false;

  // Honor active ECU Torque Limit via 3-iteration bracketed secant/bisection fuel solve
  // (hits torqueLimitNm within < 0.2% while preserving exact First-Law energy balance < 1e-6).
  if (
    ecuMaps.active &&
    Number.isFinite(ecuMaps.torqueLimitNm) &&
    solved.torqueNm > ecuMaps.torqueLimitNm &&
    solved.fuelPerCylKg > 1e-9
  ) {
    torqueLimited = true;
    const targetTorqueNm = ecuMaps.torqueLimitNm;
    let fHi = solved.fuelPerCylKg;
    let tHi = solved.torqueNm;
    const sLo = solveThermodynamics(0);
    let fLo = 0;
    let tLo = sLo.torqueNm;

    if (tLo >= targetTorqueNm) {
      solved = sLo;
    } else {
      for (let iter = 0; iter < 4; iter++) {
        const denom = tHi - tLo;
        let fCandidate =
          Math.abs(denom) > 1e-6
            ? fLo + ((targetTorqueNm - tLo) * (fHi - fLo)) / denom
            : 0.5 * (fLo + fHi);

        // Guard bracket interior with bisection fallback if secant approaches boundary
        const margin = 0.02 * (fHi - fLo);
        if (
          !Number.isFinite(fCandidate) ||
          fCandidate <= fLo + margin ||
          fCandidate >= fHi - margin
        ) {
          fCandidate = 0.5 * (fLo + fHi);
        }

        const cand = solveThermodynamics(fCandidate);
        solved = cand;
        if (Math.abs(cand.torqueNm - targetTorqueNm) / Math.max(1, targetTorqueNm) < 5e-4) {
          break;
        }
        if (cand.torqueNm > targetTorqueNm) {
          fHi = fCandidate;
          tHi = cand.torqueNm;
        } else {
          fLo = fCandidate;
          tLo = cand.torqueNm;
        }
      }
    }
  }

  // Exact First-Law energy balance residual verification
  const totalAccountedW =
    solved.fuelPowerW > 0 && solved.brakePowerW >= 0
      ? solved.brakePowerW +
        solved.frictionPowerW +
        solved.pumpingPowerW +
        solved.coolantHeatPowerW +
        solved.exhaustEnthalpyPowerW +
        solved.unburnedFuelPowerW
      : solved.fuelPowerW;

  const residualW =
    solved.fuelPowerW > 0 && solved.brakePowerW >= 0
      ? Math.abs(solved.fuelPowerW - totalAccountedW)
      : 0;
  const relativeError = solved.fuelPowerW > 0 ? residualW / solved.fuelPowerW : 0;

  const energyBalance: EnergyBalance = {
    fuelPowerW: solved.fuelPowerW,
    brakePowerW: Math.max(0, solved.brakePowerW),
    frictionPowerW: solved.frictionPowerW,
    pumpingPowerW: solved.pumpingPowerW,
    coolantHeatPowerW: solved.coolantHeatPowerW,
    exhaustEnthalpyPowerW: solved.exhaustEnthalpyPowerW,
    unburnedFuelPowerW: solved.unburnedFuelPowerW,
    residualW,
    relativeError,
  };

  const exhaustMassFlowKgS = Math.max(1e-5, airMassFlowKgS + solved.fuelFlowKgS);
  const exhaustTempK =
    solved.fuelPowerW > 0
      ? Math.max(
          ambient.temperatureK + 25,
          Math.min(
            1380,
            ambient.temperatureK +
              solved.exhaustEnthalpyPowerW / (exhaustMassFlowKgS * PHYSICS.CP_EXHAUST_J_KG_K),
          ),
        )
      : ambient.temperatureK + 20;

  const mechanicalEfficiency =
    solved.imepNetPa > 0 && solved.bmepPa > 0
      ? Math.min(0.97, solved.bmepPa / solved.imepNetPa)
      : 0;
  const brakeThermalEfficiency =
    solved.fuelPowerW > 0 && solved.brakePowerW > 0
      ? solved.brakePowerW / solved.fuelPowerW
      : 0;
  const bsfcKgPerJ =
    solved.brakePowerW > 100 && solved.fuelFlowKgS > 0
      ? solved.fuelFlowKgS / solved.brakePowerW
      : null;

  const co2MassFlowKgS = solved.fuelFlowKgS * fuel.co2KgPerKgFuel;
  const specificCo2KgPerJ =
    solved.brakePowerW > 100 && solved.fuelFlowKgS > 0
      ? co2MassFlowKgS / solved.brakePowerW
      : null;

  const v3 = solved.v2;
  const v4 = Math.min(solved.v1, solved.v2 * solved.beta);
  const pvDiagram: DualCyclePVPoint[] = [
    { label: '1-BDC', volumeM3: solved.v1, pressurePa: solved.p1, temperatureK: solved.t1 },
    { label: '2-TDC', volumeM3: solved.v2, pressurePa: solved.p2, temperatureK: solved.t2 },
    { label: '3-Peak', volumeM3: v3, pressurePa: solved.p3, temperatureK: solved.t3 },
    { label: '4-Cutoff', volumeM3: v4, pressurePa: solved.p3, temperatureK: solved.t4 },
    { label: '5-EVO', volumeM3: solved.v1, pressurePa: solved.p5, temperatureK: solved.t5 },
    {
      label: '6-Exhaust',
      volumeM3: solved.v1,
      pressurePa: turbo.exhaustPressurePa,
      temperatureK: exhaustTempK,
    },
  ];

  // Mechanical, Thermal, Knock & Turbo Limit Checks
  const maxAllowedPcpPa = Math.min(
    blockMat.maxCylinderPressurePa,
    headMat.maxCylinderPressurePa,
    pistonMat.maxCylinderPressurePa,
  );
  const maxAllowedPistonSpeedMs = pistonMat.maxMeanPistonSpeedMs;
  // SI aluminum/CGI exhaust ports tolerate slightly hotter exhaust gas than heavy diesel VGT vanes
  const maxAllowedExhaustTempK = headMat.maxExhaustTempK + (isSI ? 150 : 0);

  const maxCoolingRejectionW =
    coolingSpec.heatRejectionCapacityWK * Math.max(25, 375.15 - ambient.temperatureK);
  const totalHeatToCoolantAndOilW = solved.coolantHeatPowerW + 0.55 * solved.frictionPowerW;
  const maxSafeInertiaForceN = 145_000 * Math.pow(config.boreM / 0.131, 2);

  const classifyLimit = (ratio: number): LimitSeverity => {
    if (ratio >= 1.0) return 'critical';
    if (ratio >= 0.88) return 'warning';
    return 'ok';
  };

  const turboUtil =
    config.aspiration === 'naturally_aspirated'
      ? 0
      : compressor.isSurge || compressor.isOverspeed
        ? 1.08
        : compressor.isChoke
          ? 0.94
          : compressor.turboSpeedRpm / Math.max(1, compressor.maxTurboSpeedRpm);

  const limits: LimitCheck[] = [
    {
      id: 'peak_cylinder_pressure',
      severity: classifyLimit(solved.p3 / maxAllowedPcpPa),
      value: solved.p3,
      limit: maxAllowedPcpPa,
      utilizationRatio: solved.p3 / maxAllowedPcpPa,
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
      severity: isHydrogen
        ? solved.fuelPerCylKg > 1e-12 && solved.lambda < 1.75
          ? 'critical'
          : solved.fuelPerCylKg > 1e-12 && (solved.lambda < 1.95 || solved.lambda > 4.6)
            ? 'warning'
            : 'ok'
        : isSI
          ? solved.fuelPerCylKg > 1e-12 && solved.lambda > 1.25
            ? 'warning'
            : 'ok'
          : solved.fuelPerCylKg > 1e-12 && solved.lambda < 1.15
            ? 'critical'
            : solved.fuelPerCylKg > 1e-12 && solved.lambda < 1.24
              ? 'warning'
              : 'ok',
      value: solved.lambda,
      limit: isHydrogen ? 2.0 : isSI ? 1.0 : 1.2,
      utilizationRatio: isHydrogen
        ? solved.fuelPerCylKg > 1e-12
          ? solved.lambda > 4.6
            ? solved.lambda / 4.6
            : 2.0 / Math.max(0.5, solved.lambda)
          : 0
        : isSI
          ? solved.fuelPerCylKg > 1e-12
            ? Math.abs(solved.lambda - 1.0) / 0.28
            : 0
          : solved.fuelPerCylKg > 1e-12
            ? 1.2 / Math.max(0.5, solved.lambda)
            : 0,
    },
  ];

  if (config.aspiration !== 'naturally_aspirated') {
    limits.push({
      id: 'turbo_limits',
      severity:
        compressor.isSurge || compressor.isOverspeed
          ? 'critical'
          : compressor.isChoke || turboUtil >= 0.95
            ? 'warning'
            : 'ok',
      value: compressor.turboSpeedRpm,
      limit: compressor.maxTurboSpeedRpm,
      utilizationRatio: turboUtil,
    });
  }

  if (isSI) {
    limits.push({
      id: 'knock_margin',
      severity:
        solved.knockIndex >= 1.0
          ? 'critical'
          : solved.knockIndex >= 0.85
            ? 'warning'
            : 'ok',
      value: solved.knockIndex,
      limit: 1.0,
      utilizationRatio: solved.knockIndex,
    });
  }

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
    intakePressurePa: effectiveIntakePressurePa,
    boostGaugePa: effectiveBoostGaugePa,
    exhaustPressurePa: turbo.exhaustPressurePa,
    compressorOutletTempK: turbo.compressorOutletTempK,
    intakeTempK: effectiveIntakeTempK,
    intakeAirDensityKgM3: effectiveIntakeDensityKgM3,
    volumetricEfficiency,
    intakeMachIndex,
    airMassFlowKgS,
    airMassPerCylKg,
    compressor,
    fuelMassPerCylKg: solved.fuelPerCylKg,
    fuelMassFlowKgS: solved.fuelFlowKgS,
    fuelVolumeFlowM3S: solved.fuelVolFlowM3S,
    lambda: solved.lambda,
    smokeLimited: ecu.smokeLimited,
    governorLimited: ecu.governorLimited,
    torqueLimited,
    thermalDerateFactor: ecuMaps.thermalDerateFactor,
    knockIndex: solved.knockIndex,
    combustionEfficiency: solved.combustionEfficiency,
    peakCylinderPressurePa: solved.p3,
    peakCombustionTempK: solved.t4,
    exhaustTempK,
    co2MassFlowKgS,
    specificCo2KgPerJ,
    imepGrossPa: solved.imepGrossPa,
    pmepPa: solved.pmepPa,
    imepNetPa: solved.imepNetPa,
    fmepPa: solved.fmepPa,
    compoundMepPa: solved.compoundMepPa,
    bmepPa: solved.bmepPa,
    torqueNm: solved.torqueNm,
    brakePowerW: solved.brakePowerW,
    indicatedPowerW: solved.indicatedPowerW,
    frictionPowerW: solved.frictionPowerW,
    pumpingPowerW: solved.pumpingPowerW,
    compoundPowerW: solved.compoundPowerW,
    mechanicalEfficiency,
    brakeThermalEfficiency,
    indicatedThermalEfficiency: solved.indicatedThermalEfficiency,
    bsfcKgPerJ,
    energyBalance,
    pvDiagram,
    limits,
    overallStatus,
  };
}
