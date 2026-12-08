import {
  BLOCK_MATERIALS,
  COOLING_SYSTEMS,
  HEAD_MATERIALS,
  LUBRICATION_SYSTEMS,
  PISTON_MATERIALS,
} from '../constants';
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
 * All 6 internal thermal conductances scale geometrically by (V_d / 0.0128)^(2/3),
 * material thermal conductivity factors (Cast Iron / CGI / Aluminum / Forged Steel),
 * and lubrication piston oil-jet factor (high_pressure_hd = 1.25x), calibrating HD-13
 * WOT piston crown equilibrium to ~255-275 C consistently across 1.4 L I3 to 24 L V12 builds.
 *
 * Optional 7th parameter `vehicleSpeedMs` modulates radiator rejection via ram-air airflow
 * `(0.72 + 0.28 * clamp(v / 22.2, 0, 1.3))` (defaults to 1.0 on stationary dyno cells).
 */
export function stepThermalState(
  state: ThermalNodesState,
  config: EngineConfig,
  geometry: GeometrySummary,
  op: OperatingPointResult,
  ambient: AmbientConditions,
  dtS: number,
  vehicleSpeedMs?: number,
): ThermalNodesState {
  const dt = Math.max(0, Math.min(0.5, dtS));
  const cooling = COOLING_SYSTEMS[config.coolingSystem];
  const lube = LUBRICATION_SYSTEMS[config.lubricationSystem];
  const blockMat = BLOCK_MATERIALS[config.blockMaterial];
  const headMat = HEAD_MATERIALS[config.headMaterial];
  const pistonMat = PISTON_MATERIALS[config.pistonMaterial];
  const tAmb = Math.max(210, ambient.temperatureK);
  const mass = Math.max(45, geometry.estimatedDryMassKg);

  // Surface-area geometric conductance scaling (V_d / 12.8 L)^(2/3)
  const dispScale = Math.max(0.05, geometry.totalDisplacementM3 / 0.0128);
  const areaScale = Math.pow(dispScale, 2 / 3);

  // Thermal capacitances (J/K) scaled with engine mass (safe for 1 L to 32 L builds)
  const capPiston = Math.max(550, mass * 7.5);
  const capHead = Math.max(4_000, mass * 58);
  const capBlock = Math.max(9_500, mass * 135);
  const capCoolant = Math.max(7_000, mass * 95);
  const capOil = Math.max(6_000, mass * 85);
  const capExhaust = Math.max(1_600, mass * 20);
  const capTurbo = Math.max(850, mass * 9);

  // Size-, material-, and oil-jet-scaled internal conductances (W/K)
  const gPistonToOil =
    185 * areaScale * pistonMat.thermalConductivityFactor * lube.pistonJetFactor;
  const gPistonToBlock =
    113 *
    areaScale *
    0.5 *
    (pistonMat.thermalConductivityFactor + blockMat.thermalConductivityFactor);
  const gHeadToCoolant = 2_400 * areaScale * headMat.thermalConductivityFactor;
  const gHeadToBlock =
    550 *
    areaScale *
    0.5 *
    (headMat.thermalConductivityFactor + blockMat.thermalConductivityFactor);
  const gBlockToCoolant = 2_800 * areaScale * blockMat.thermalConductivityFactor;
  const gBlockToAmb = 140 * areaScale;
  const gOilToCoolant = 2_500 * areaScale;
  const gOilToAmb = 90 * areaScale;

  const qWallTotalW = op.energyBalance.coolantHeatPowerW;
  const qFricW = op.frictionPowerW;
  // Motored compression-release engine braking (VEB+ / exhaust brake) transfers part of compression work to head/coolant
  const qMotoredBrakeHeatW =
    op.fuelMassFlowKgS === 0 && op.pumpingPowerW > 20_000
      ? 0.22 * op.pumpingPowerW
      : 0;

  // Instantaneous inter-node heat flows from current state (conserved across connected nodes)
  const qPistonToOilW = gPistonToOil * (state.pistonTempK - state.oilTempK);
  const qPistonToBlockW = gPistonToBlock * (state.pistonTempK - state.blockTempK);
  const qHeadToCoolantW = gHeadToCoolant * (state.headTempK - state.coolantTempK);
  const qHeadToBlockW = gHeadToBlock * (state.headTempK - state.blockTempK);
  const qBlockToCoolantW = gBlockToCoolant * (state.blockTempK - state.coolantTempK);
  const qOilToCoolantW = gOilToCoolant * (state.oilTempK - state.coolantTempK);

  // Semi-implicit update per node guarantees unconditional numerical stability across all displacements & dt <= 0.5 s
  // 1. Piston crown (~28% combustion wall heat + 25% ring friction -> oil jets + cylinder liner)
  const qPistonInW = 0.28 * qWallTotalW + 0.25 * qFricW;
  const pistonDenom = 1 + ((gPistonToOil + gPistonToBlock) / capPiston) * dt;
  const pistonTempK = Math.max(
    tAmb,
    Math.min(
      760,
      (state.pistonTempK +
        ((qPistonInW + gPistonToOil * state.oilTempK + gPistonToBlock * state.blockTempK) /
          capPiston) *
          dt) /
        pistonDenom,
    ),
  );

  // 2. Cylinder head (~46% combustion wall heat + exhaust port + motored VEB heat -> coolant + block)
  const qHeadInW =
    0.46 * qWallTotalW +
    0.08 * op.energyBalance.exhaustEnthalpyPowerW * 0.15 +
    qMotoredBrakeHeatW;
  const headDenom = 1 + ((gHeadToCoolant + gHeadToBlock) / capHead) * dt;
  const headTempK = Math.max(
    tAmb,
    Math.min(
      580,
      (state.headTempK +
        ((qHeadInW + gHeadToCoolant * state.coolantTempK + gHeadToBlock * state.blockTempK) /
          capHead) *
          dt) /
        headDenom,
    ),
  );

  // 3. Engine block (~26% wall heat + 25% friction + piston/head conduction -> coolant + ambient)
  const qBlockInW = 0.26 * qWallTotalW + 0.25 * qFricW + qPistonToBlockW + qHeadToBlockW;
  const blockDenom = 1 + ((gBlockToCoolant + gBlockToAmb) / capBlock) * dt;
  const blockTempK = Math.max(
    tAmb,
    Math.min(
      480,
      (state.blockTempK +
        ((qBlockInW + gBlockToCoolant * state.coolantTempK + gBlockToAmb * tAmb) / capBlock) *
          dt) /
        blockDenom,
    ),
  );

  // 4. Engine oil (50% bearing/valvetrain friction + piston cooling jet heat -> oil-to-coolant cooler + sump)
  const qOilInW = 0.50 * qFricW + qPistonToOilW;
  const oilDenom = 1 + ((gOilToCoolant + gOilToAmb) / capOil) * dt;
  const oilTempK = Math.max(
    tAmb,
    Math.min(
      445,
      (state.oilTempK +
        ((qOilInW + gOilToCoolant * state.coolantTempK + gOilToAmb * tAmb) / capOil) * dt) /
        oilDenom,
    ),
  );

  // 5. Coolant (head + block + oil cooler -> thermostat & ram-air modulated radiator to ambient)
  const minBypass = Math.min(0.06, 0.06 * areaScale);
  const thermostatOpen = Math.min(1, Math.max(minBypass, (state.coolantTempK - 353.15) / 14));
  const ramAirFactor =
    vehicleSpeedMs !== undefined && Number.isFinite(vehicleSpeedMs)
      ? 0.72 + 0.28 * Math.min(1.3, Math.max(0, vehicleSpeedMs / 22.2))
      : 1.0;
  const gRadiator = cooling.heatRejectionCapacityWK * ramAirFactor * thermostatOpen;
  const qCoolantInW = qHeadToCoolantW + qBlockToCoolantW + qOilToCoolantW;
  const coolantDenom = 1 + (gRadiator / capCoolant) * dt;
  const coolantTempK = Math.max(
    tAmb,
    Math.min(
      415,
      (state.coolantTempK + ((qCoolantInW + gRadiator * tAmb) / capCoolant) * dt) /
        coolantDenom,
    ),
  );

  // 6. Exhaust system temperature (first-order tracking toward exhaust gas temp)
  const tauExhaustS =
    capExhaust / Math.max(120 * areaScale, op.airMassFlowKgS * 1120 * 2.1);
  const exhaustAlpha = 1 - Math.exp(-dt / Math.max(0.45, tauExhaustS));
  const exhaustSystemTempK = Math.max(
    tAmb,
    Math.min(
      1360,
      state.exhaustSystemTempK + (op.exhaustTempK - state.exhaustSystemTempK) * exhaustAlpha,
    ),
  );

  // 7. Turbocharger housing temperature
  let turboHousingTempK = tAmb + 15;
  if (config.aspiration !== 'naturally_aspirated') {
    const turboTargetK = 0.72 * exhaustSystemTempK + 0.28 * state.coolantTempK;
    const tauTurboS = capTurbo / Math.max(75 * areaScale, op.airMassFlowKgS * 900);
    const turboAlpha = 1 - Math.exp(-dt / Math.max(0.8, tauTurboS));
    turboHousingTempK = Math.max(
      tAmb,
      Math.min(
        1260,
        state.turboHousingTempK + (turboTargetK - state.turboHousingTempK) * turboAlpha,
      ),
    );
  }

  // 8. Charge air temperature (post-intercooler plenum thermal inertia + low-flow under-hood heat soak)
  const ratedFlowRef = Math.max(
    0.04,
    geometry.totalDisplacementM3 * (config.governedPeakPowerRpm / 120) * 1.4,
  );
  const airFlowNorm = Math.min(1.5, Math.max(0, op.airMassFlowKgS / ratedFlowRef));
  const underhoodSoakK = Math.max(
    0,
    Math.min(18, (state.blockTempK - op.intakeTempK) * (0.045 / Math.max(0.18, airFlowNorm))),
  );
  const chargeTargetK = op.intakeTempK + underhoodSoakK;
  const chargeAlpha = 1 - Math.exp(-dt / 0.65);
  const chargeAirTempK = Math.max(
    tAmb - 15,
    Math.min(490, state.chargeAirTempK + (chargeTargetK - state.chargeAirTempK) * chargeAlpha),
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
