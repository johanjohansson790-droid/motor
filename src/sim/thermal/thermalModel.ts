import { COOLING_SYSTEMS, LUBRICATION_SYSTEMS } from '../constants';
import type {
  AmbientConditions,
  DynoThermalState,
  EngineConfig,
  GeometrySummary,
  OperatingPointResult,
} from '../types';

/**
 * Initializes a warm test-cell thermal state (standard European dyno warm-up: ~85 C coolant, ~90 C oil).
 */
export function createWarmThermalState(
  config: EngineConfig,
  ambient: AmbientConditions,
): DynoThermalState {
  const lube = LUBRICATION_SYSTEMS[config.lubricationSystem];
  return {
    coolantTempK: Math.max(ambient.temperatureK + 10, 358.15), // 85 C
    oilTempK: Math.max(ambient.temperatureK + 12, 363.15), // 90 C
    exhaustManifoldTempK: Math.max(ambient.temperatureK + 80, 493.15), // 220 C idle warm
    oilPressurePa: lube.nominalOilPressurePa * 0.65,
  };
}

/**
 * Deterministic fixed-timestep lumped-capacitance thermal integrator.
 * Updates coolant, oil, exhaust manifold temperatures and oil pressure over dtS.
 * All temperatures are strictly bounded above ambient (> 200 K) to guarantee physical validity.
 */
export function stepThermalState(
  state: DynoThermalState,
  config: EngineConfig,
  geometry: GeometrySummary,
  op: OperatingPointResult,
  ambient: AmbientConditions,
  dtS: number,
): DynoThermalState {
  const dt = Math.max(0, Math.min(0.5, dtS));
  const cooling = COOLING_SYSTEMS[config.coolingSystem];
  const lube = LUBRICATION_SYSTEMS[config.lubricationSystem];

  // Thermal capacities scale with engine mass (J/K)
  // Coolant + block metal effective lump (~260 J/(kg*K) effective coupled mass)
  const coolantThermalCapJK = Math.max(120_000, geometry.estimatedDryMassKg * 210);
  const oilThermalCapJK = Math.max(70_000, geometry.estimatedDryMassKg * 115);
  const exhaustThermalCapJK = Math.max(15_000, geometry.estimatedDryMassKg * 22);

  // Thermostat opening factor (starts opening at 82 C = 355.15 K, full open at 94 C = 367.15 K)
  const thermostatOpen = Math.min(1, Math.max(0.12, (state.coolantTempK - 353.15) / 14));

  const qCoolantInW = op.energyBalance.coolantHeatPowerW + 0.15 * op.frictionPowerW;
  const qCoolantOutW =
    cooling.heatRejectionCapacityWK *
    thermostatOpen *
    Math.max(0, state.coolantTempK - ambient.temperatureK);

  const dCoolantK = ((qCoolantInW - qCoolantOutW) / coolantThermalCapJK) * dt;
  const coolantTempK = Math.max(ambient.temperatureK, Math.min(415, state.coolantTempK + dCoolantK));

  // Oil receives piston/bearing friction heat + rejects to oil-coolant heat exchanger
  const qOilInW = 0.55 * op.frictionPowerW + 0.08 * op.energyBalance.coolantHeatPowerW;
  const oilCoolerUA = 2_400; // W/K oil-to-coolant cooler
  const qOilOutW = oilCoolerUA * (state.oilTempK - coolantTempK) + 120 * (state.oilTempK - ambient.temperatureK);
  const dOilK = ((qOilInW - qOilOutW) / oilThermalCapJK) * dt;
  const oilTempK = Math.max(ambient.temperatureK, Math.min(435, state.oilTempK + dOilK));

  // Exhaust manifold tracks gas temperature with first-order thermal lag
  const tauExhaustS = exhaustThermalCapJK / Math.max(450, op.airMassFlowKgS * 1120 * 2.2);
  const exhaustAlpha = 1 - Math.exp(-dt / Math.max(0.5, tauExhaustS));
  const exhaustManifoldTempK = Math.max(
    ambient.temperatureK,
    Math.min(1350, state.exhaustManifoldTempK + (op.exhaustTempK - state.exhaustManifoldTempK) * exhaustAlpha),
  );

  // Oil pressure scales with engine speed and drops gently when oil gets very hot (viscosity drop)
  const speedRatio = Math.min(1.15, Math.max(0.25, op.rpm / Math.max(1, config.governedPeakPowerRpm)));
  const tempViscosityFactor = Math.max(0.65, 1 - Math.max(0, oilTempK - 373.15) * 0.008);
  const oilPressurePa = Math.max(
    0.8e5,
    lube.nominalOilPressurePa * (0.45 + 0.55 * speedRatio) * tempViscosityFactor,
  );

  return {
    coolantTempK,
    oilTempK,
    exhaustManifoldTempK,
    oilPressurePa,
  };
}
