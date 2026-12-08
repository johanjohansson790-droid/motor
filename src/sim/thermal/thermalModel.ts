import { COOLING_SYSTEMS, LUBRICATION_SYSTEMS } from '../constants';
import type {
  AmbientConditions,
  EngineConfig,
  GeometrySummary,
  OperatingPointResult,
  ThermalNodesState,
} from '../types';

/**
 * Computes oil-viscosity friction multiplier relative to warm 90 C (363.15 K) operating oil.
 * Cold motor oil (-15 C to +40 C) increases hydrodynamic shear friction significantly until warmed up.
 */
export function computeOilViscosityFmepFactor(oilTempK: number): number {
  const oilC = oilTempK - 273.15;
  if (oilC >= 85) {
    return Math.max(0.94, 1.0 - (oilC - 85) * 0.0012);
  }
  const coldDelta = Math.max(0, 85 - oilC);
  // Smooth Vogel-inspired rise: ~1.0 at 85 C, ~1.22 at 20 C, ~1.58 at -15 C
  return Math.min(1.85, 1.0 + 0.0018 * coldDelta + 0.000042 * coldDelta * coldDelta);
}

/**
 * Initializes a warm test-cell 8-node thermal state (~85 C coolant, ~90 C oil).
 */
export function createWarmThermalState(
  config: EngineConfig,
  ambient: AmbientConditions,
): ThermalNodesState {
  const lube = LUBRICATION_SYSTEMS[config.lubricationSystem];
  const oilTempK = Math.max(ambient.temperatureK + 12, 363.15); // 90 C
  const coolantTempK = Math.max(ambient.temperatureK + 10, 358.15); // 85 C
  const exhaustSystemTempK = Math.max(ambient.temperatureK + 80, 493.15); // 220 C
  return {
    blockTempK: coolantTempK + 4,
    headTempK: coolantTempK + 11,
    pistonTempK: coolantTempK + 48,
    oilTempK,
    coolantTempK,
    turboHousingTempK:
      config.aspiration === 'naturally_aspirated'
        ? ambient.temperatureK + 20
        : exhaustSystemTempK - 35,
    exhaustSystemTempK,
    chargeAirTempK: ambient.temperatureK + 12,
    exhaustManifoldTempK: exhaustSystemTempK,
    oilPressurePa: lube.nominalOilPressurePa * 0.65,
    oilViscosityFmepFactor: computeOilViscosityFmepFactor(oilTempK),
  };
}

/**
 * Initializes a cold-soaked 8-node thermal state equal to test-cell ambient temperature (e.g. -15 C).
 */
export function createColdThermalState(
  config: EngineConfig,
  ambient: AmbientConditions,
): ThermalNodesState {
  const lube = LUBRICATION_SYSTEMS[config.lubricationSystem];
  const t0 = Math.max(220, ambient.temperatureK);
  const oilVisc = computeOilViscosityFmepFactor(t0);
  return {
    blockTempK: t0,
    headTempK: t0,
    pistonTempK: t0,
    oilTempK: t0,
    coolantTempK: t0,
    turboHousingTempK: t0,
    exhaustSystemTempK: t0,
    chargeAirTempK: t0,
    exhaustManifoldTempK: t0,
    // Cold viscous oil produces elevated relief-limited initial oil pressure
    oilPressurePa: Math.min(7.5e5, lube.nominalOilPressurePa * Math.min(1.45, oilVisc * 0.85)),
    oilViscosityFmepFactor: oilVisc,
  };
}

/**
 * Deterministic fixed-timestep 8-Node Coupled Thermal Network Integrator.
 *
 * Nodes:
 * 1. Piston crown (high combustion heat flux -> oil jets + cylinder liner)
 * 2. Cylinder head (combustion + exhaust port heat -> coolant)
 * 3. Engine block (liner + friction -> coolant + ambient convection)
 * 4. Coolant (thermostat-regulated radiator to ambient)
 * 5. Engine oil (bearing/ring friction + piston cooling -> oil-to-coolant heat exchanger)
 * 6. Exhaust system (tracks gas enthalpy with thermal mass lag)
 * 7. Turbocharger housing (exhaust gas + oil/water cooling)
 * 8. Charge air (post-intercooler plenum temperature with thermal inertia)
 */
export function stepThermalState(
  state: ThermalNodesState,
  config: EngineConfig,
  geometry: GeometrySummary,
  op: OperatingPointResult,
  ambient: AmbientConditions,
  dtS: number,
): ThermalNodesState {
  const dt = Math.max(0, Math.min(0.5, dtS));
  const cooling = COOLING_SYSTEMS[config.coolingSystem];
  const lube = LUBRICATION_SYSTEMS[config.lubricationSystem];
  const tAmb = Math.max(210, ambient.temperatureK);
  const mass = Math.max(150, geometry.estimatedDryMassKg);

  // Thermal capacitances (J/K) scaled with engine mass
  const capPiston = Math.max(4_500, mass * 7.5);
  const capHead = Math.max(38_000, mass * 58);
  const capBlock = Math.max(85_000, mass * 135);
  const capCoolant = Math.max(70_000, mass * 95);
  const capOil = Math.max(55_000, mass * 85);
  const capExhaust = Math.max(14_000, mass * 20);
  const capTurbo = Math.max(6_500, mass * 9);

  const qWallTotalW = op.energyBalance.coolantHeatPowerW;
  const qFricW = op.frictionPowerW;
  // Motored compression-release engine braking (VEB+ / exhaust brake) transfers part of compression work to head/coolant
  const qMotoredBrakeHeatW =
    op.fuelMassFlowKgS === 0 && op.pumpingPowerW > 20_000
      ? 0.22 * op.pumpingPowerW
      : 0;

  // 1. Piston crown (~28% of combustion wall heat + 25% ring friction -> oil jets + block liner)
  const qPistonInW = 0.28 * qWallTotalW + 0.25 * qFricW;
  const qPistonToOilW = 340 * (state.pistonTempK - state.oilTempK);
  const qPistonToBlockW = 240 * (state.pistonTempK - state.blockTempK);
  const pistonTempK = Math.max(
    tAmb,
    Math.min(760, state.pistonTempK + ((qPistonInW - qPistonToOilW - qPistonToBlockW) / capPiston) * dt),
  );

  // 2. Cylinder head (~46% of combustion wall heat + motored VEB compression heat -> coolant + conduction to block)
  const qHeadInW =
    0.46 * qWallTotalW +
    0.08 * op.energyBalance.exhaustEnthalpyPowerW * 0.15 +
    qMotoredBrakeHeatW;
  const qHeadToCoolantW = 2_400 * (state.headTempK - state.coolantTempK);
  const qHeadToBlockW = 550 * (state.headTempK - state.blockTempK);
  const headTempK = Math.max(
    tAmb,
    Math.min(580, state.headTempK + ((qHeadInW - qHeadToCoolantW - qHeadToBlockW) / capHead) * dt),
  );

  // 3. Engine block (~26% of combustion wall heat + piston/head conduction + 25% friction -> coolant + ambient)
  const qBlockInW = 0.26 * qWallTotalW + 0.25 * qFricW + qPistonToBlockW + qHeadToBlockW;
  const qBlockToCoolantW = 2_800 * (state.blockTempK - state.coolantTempK);
  const qBlockToAmbW = 140 * (state.blockTempK - tAmb);
  const blockTempK = Math.max(
    tAmb,
    Math.min(480, state.blockTempK + ((qBlockInW - qBlockToCoolantW - qBlockToAmbW) / capBlock) * dt),
  );

  // 4. Engine oil (50% bearing/valvetrain friction + piston cooling jet heat -> oil-to-coolant heat exchanger)
  const qOilInW = 0.50 * qFricW + qPistonToOilW;
  const qOilToCoolantW = 2_500 * (state.oilTempK - state.coolantTempK);
  const qOilToAmbW = 90 * (state.oilTempK - tAmb);
  const oilTempK = Math.max(
    tAmb,
    Math.min(445, state.oilTempK + ((qOilInW - qOilToCoolantW - qOilToAmbW) / capOil) * dt),
  );

  // 5. Coolant (receives heat from head + block + oil cooler -> thermostat-controlled radiator)
  const thermostatOpen = Math.min(1, Math.max(0.06, (state.coolantTempK - 353.15) / 14));
  const qCoolantInW = qHeadToCoolantW + qBlockToCoolantW + qOilToCoolantW;
  const qRadiatorOutW =
    cooling.heatRejectionCapacityWK *
    thermostatOpen *
    Math.max(0, state.coolantTempK - tAmb);
  const coolantTempK = Math.max(
    tAmb,
    Math.min(415, state.coolantTempK + ((qCoolantInW - qRadiatorOutW) / capCoolant) * dt),
  );

  // 6. Exhaust system temperature (first-order tracking toward exhaust gas temp)
  const tauExhaustS = capExhaust / Math.max(450, op.airMassFlowKgS * 1120 * 2.1);
  const exhaustAlpha = 1 - Math.exp(-dt / Math.max(0.45, tauExhaustS));
  const exhaustSystemTempK = Math.max(
    tAmb,
    Math.min(1360, state.exhaustSystemTempK + (op.exhaustTempK - state.exhaustSystemTempK) * exhaustAlpha),
  );

  // 7. Turbocharger housing temperature
  let turboHousingTempK = tAmb + 15;
  if (config.aspiration !== 'naturally_aspirated') {
    const turboTargetK = 0.72 * exhaustSystemTempK + 0.28 * state.coolantTempK;
    const tauTurboS = capTurbo / Math.max(260, op.airMassFlowKgS * 900);
    const turboAlpha = 1 - Math.exp(-dt / Math.max(0.8, tauTurboS));
    turboHousingTempK = Math.max(
      tAmb,
      Math.min(1260, state.turboHousingTempK + (turboTargetK - state.turboHousingTempK) * turboAlpha),
    );
  }

  // 8. Charge air temperature (post-intercooler thermal inertia ~0.6 s)
  const chargeAlpha = 1 - Math.exp(-dt / 0.65);
  const chargeAirTempK = Math.max(
    tAmb - 15,
    Math.min(490, state.chargeAirTempK + (op.intakeTempK - state.chargeAirTempK) * chargeAlpha),
  );

  // Oil viscosity & pressure
  const oilViscosityFmepFactor = computeOilViscosityFmepFactor(oilTempK);
  const speedRatio = Math.min(
    1.18,
    Math.max(0.25, op.rpm / Math.max(1, config.governedPeakPowerRpm)),
  );
  const hotTempViscosityDrop = Math.max(0.62, 1 - Math.max(0, oilTempK - 373.15) * 0.008);
  const coldPressureBoost = Math.min(1.4, 0.9 + 0.1 * oilViscosityFmepFactor);
  const oilPressurePa = Math.max(
    0.8e5,
    Math.min(
      7.8e5,
      lube.nominalOilPressurePa * (0.45 + 0.55 * speedRatio) * hotTempViscosityDrop * coldPressureBoost,
    ),
  );

  return {
    blockTempK,
    headTempK,
    pistonTempK,
    oilTempK,
    coolantTempK,
    turboHousingTempK,
    exhaustSystemTempK,
    chargeAirTempK,
    exhaustManifoldTempK: exhaustSystemTempK,
    oilPressurePa,
    oilViscosityFmepFactor,
  };
}
