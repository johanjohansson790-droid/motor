/**
 * Engine Works — Phase 4 Heavy-Duty Vehicle & Drivetrain Longitudinal Simulation (Strict SI)
 *
 * Couples the existing engine physics core (`evaluateOperatingPoint`, `stepTurboDynamicState`,
 * `stepThermalState`) to a deterministic heavy-duty truck longitudinal & drivetrain model:
 * - Exact reflected rotational inertia m_eff(g) (wheels + driveline + locked engine)
 * - Directional driveline mechanical efficiency (propulsion vs retarding, zero double-counting)
 * - Chassis auxiliary load T_aux = P_aux / omega (excludes engine pumps already inside FMEP)
 * - Singularity-free launch clutch slip & steep-grade stall guard
 * - Engine-band normalized AMT / 16-speed gear-shift controller with hysteresis, skip-shifting,
 *   grade-aware upshift reserve, downhill VEB+ downshift, and real torque-interrupt shift phases
 * - Predictive 250 m lookahead speed controller prioritizing VEB+ / exhaust brake over service brakes
 * - Lumped cast-iron service brake thermal ODE with convection, radiation, and thermal fade (>450 C)
 * - Fixed dtS = 0.05 s (20 Hz), 2x 0.025 s turbo sub-steps, strict First-Law tracking (< 1e-6)
 *
 * Pure TypeScript, zero React/DOM/window/performance.now, zero Math.random().
 */

import type { EngineAudioSnapshot } from '../boundaries/futureSystems';
import { PHYSICS } from '../constants';
import { clamp, computeGeometry, sanitizeEngineConfig } from '../design/geometry';
import { evaluateEcuMapSetpoints } from '../ecu/ecuMaps';
import {
  createWearAccumulator,
  finalizeWearDelta,
  recordWearStep,
} from '../durability/wearModel';
import {
  createColdThermalState,
  createWarmThermalState,
  stepThermalState,
} from '../thermal/thermalModel';
import { DEFAULT_AMBIENT, evaluateOperatingPoint } from '../thermodynamics/cycleModel';
import {
  createInitialTurboDynamicState,
  stepTurboDynamicState,
} from '../turbo/compressorMap';
import type {
  AmbientConditions,
  EngineConfig,
  GeometrySummary,
  LimitSeverity,
  OperatingPointResult,
} from '../types';
import {
  computeEffectivePayloadKg,
  getDrivelineEfficiency,
  getTransmissionSpec,
  sanitizeVehicleConfig,
} from './drivetrain';
import {
  computeLookaheadTargetSpeedMs,
  computeRouteAmbient,
  getRouteProfile,
  sampleRouteAtDistance,
} from './routes';
import type {
  RouteId,
  ServiceBrakeThermalState,
  ShiftStrategyId,
  TransmissionSpec,
  VehicleConfig,
  VehicleEnergySummary,
  VehicleRunOptions,
  VehicleRunResult,
  VehicleTelemetrySample,
} from './vehicleTypes';

const STEFAN_BOLTZMANN = 5.670374419e-8; // W / (m^2 * K^4)
const BRAKE_WARN_K = 623.15; // 350 C
const BRAKE_FADE_START_K = 723.15; // 450 C
const BRAKE_FADE_END_K = 943.15; // 670 C
const BRAKE_MAX_TEMP_K = 1173.15; // 900 C physical cap
const WHEEL_INERTIA_PER_AXLE_KG_M2 = 42.0; // Heavy 22.5" dual wheel/hub assembly per axle
const BRAKE_HEAT_CAP_PER_AXLE_JK = 36_480; // 2 * 38 kg cast iron * 480 J/(kg*K)
const SPEED_40_KMH_MS = 40 / 3.6;
const SPEED_50_KMH_MS = 50 / 3.6;
/** Settling threshold (79.5 km/h) so 80 km/h cruise-governed routes record true pull time rather than PI creep */
const SPEED_80_BENCH_MS = 79.5 / 3.6;

function rpmToRadS(rpm: number): number {
  return (rpm * 2 * Math.PI) / 60;
}

function radSToRpm(omega: number): number {
  return (omega * 60) / (2 * Math.PI);
}

/**
 * Computes service brake fade factor and thermal severity from lumped rotor/drum temperature (K).
 * - <= 450 C (723.15 K): fadeFactor = 1.0
 * - 450..670 C: linear fade down to 0.35
 * - >= 670 C (943.15 K): fadeFactor = 0.35
 */
export function evaluateServiceBrakeFade(tempK: number): {
  fadeFactor: number;
  status: LimitSeverity;
} {
  let fadeFactor = 1.0;
  if (tempK > BRAKE_FADE_START_K) {
    const frac = clamp(
      (tempK - BRAKE_FADE_START_K) / (BRAKE_FADE_END_K - BRAKE_FADE_START_K),
      0,
      1,
    );
    fadeFactor = 1.0 - 0.65 * frac;
  }
  const status: LimitSeverity =
    tempK >= BRAKE_FADE_START_K ? 'critical' : tempK >= BRAKE_WARN_K ? 'warning' : 'ok';
  return { fadeFactor, status };
}

/**
 * Steps the lumped cast-iron service brake thermal ODE over dtS:
 *   C_brk * dT/dt = P_brk - Q_conv - Q_rad
 */
function stepServiceBrakeThermal(
  tempK: number,
  heatInputW: number,
  speedMs: number,
  ambientTempK: number,
  axleCount: number,
  dtS: number,
): ServiceBrakeThermalState {
  const cBrkJK = Math.max(1, axleCount) * BRAKE_HEAT_CAP_PER_AXLE_JK;
  const tAmb = Math.max(210, ambientTempK);
  const deltaT = Math.max(0, tempK - tAmb);
  const qConvW = axleCount * (22.0 + 2.8 * Math.max(0, speedMs)) * deltaT;
  const t4 = tempK * tempK * tempK * tempK;
  const tAmb4 = tAmb * tAmb * tAmb * tAmb;
  const qRadW = 0.72 * STEFAN_BOLTZMANN * (0.48 * axleCount) * Math.max(0, t4 - tAmb4);
  const coolingPowerW = qConvW + qRadW;

  const nextTempK = clamp(
    tempK + ((Math.max(0, heatInputW) - coolingPowerW) / cBrkJK) * dtS,
    tAmb,
    BRAKE_MAX_TEMP_K,
  );
  const { fadeFactor, status } = evaluateServiceBrakeFade(nextTempK);
  return {
    tempK: nextTempK,
    heatInputW: Math.max(0, heatInputW),
    coolingPowerW,
    fadeFactor,
    status,
  };
}

interface WotLookup {
  rpms: number[];
  torquesNm: number[];
  peakTorqueNm: number;
  basePressurePa: number;
}

function buildWotLookup(
  config: EngineConfig,
  geometry: GeometrySummary,
  ambient: AmbientConditions,
): WotLookup {
  const samples = 21;
  const rpms: number[] = [];
  const torquesNm: number[] = [];
  let peakTorqueNm = 0;

  for (let i = 0; i < samples; i++) {
    const frac = i / (samples - 1);
    const rpm = config.idleRpm + frac * (config.redlineRpm - config.idleRpm);
    const op = evaluateOperatingPoint(config, rpm, 1.0, ambient, geometry);
    rpms.push(rpm);
    torquesNm.push(Math.max(0, op.torqueNm));
    if (op.torqueNm > peakTorqueNm) peakTorqueNm = op.torqueNm;
  }

  return {
    rpms,
    torquesNm,
    peakTorqueNm: Math.max(100, peakTorqueNm),
    basePressurePa: ambient.pressurePa,
  };
}

function estimateWotTorqueNm(
  lookup: WotLookup,
  rpm: number,
  localPressurePa: number,
  isTurbocharged: boolean,
): number {
  const { rpms, torquesNm } = lookup;
  const n = rpms.length;
  const rawRatio = clamp(localPressurePa / Math.max(50_000, lookup.basePressurePa), 0.55, 1.15);
  // Turbocharged engines (especially VGT) compensate much of barometric altitude drop
  const pScale = isTurbocharged ? Math.pow(rawRatio, 0.35) : rawRatio;
  if (rpm <= rpms[0]!) return torquesNm[0]! * pScale;
  if (rpm >= rpms[n - 1]!) return torquesNm[n - 1]! * pScale;

  for (let i = 0; i < n - 1; i++) {
    const r0 = rpms[i]!;
    const r1 = rpms[i + 1]!;
    if (rpm >= r0 && rpm <= r1) {
      const f = (rpm - r0) / Math.max(1e-6, r1 - r0);
      return (torquesNm[i]! + f * (torquesNm[i + 1]! - torquesNm[i]!)) * pScale;
    }
  }
  return torquesNm[n - 1]! * pScale;
}

function computeShiftThresholds(
  config: EngineConfig,
  strategy: ShiftStrategyId,
  load: number,
  shiftRpmOffset = 0,
): { nUp: number; nDn: number } {
  const safeLoad = clamp(load, 0, 1);
  const deltaN = Math.max(400, config.governedPeakPowerRpm - config.idleRpm);
  const safeOffset = clamp(Number.isFinite(shiftRpmOffset) ? shiftRpmOffset : 0, -250, 300);

  let upFrac: number;
  let dnFrac: number;
  if (strategy === 'eco') {
    upFrac = 0.56 + 0.30 * safeLoad;
    dnFrac = 0.28 + 0.24 * safeLoad;
  } else if (strategy === 'power') {
    upFrac = 0.74 + 0.28 * safeLoad;
    dnFrac = 0.42 + 0.26 * safeLoad;
  } else {
    // balanced
    upFrac = 0.64 + 0.30 * safeLoad;
    dnFrac = 0.34 + 0.26 * safeLoad;
  }

  const baseNUp = config.idleRpm + upFrac * deltaN + safeOffset;
  const baseNDn = config.idleRpm + dnFrac * deltaN + safeOffset * 0.75;

  const nUp = Math.max(
    config.idleRpm + 200,
    Math.min(config.redlineRpm * 0.96, baseNUp),
  );
  const nDn = Math.max(
    config.idleRpm + 140,
    Math.min(nUp - 160, baseNDn),
  );
  return { nUp, nDn };
}

function chooseLaunchGear(
  vehicle: VehicleConfig,
  trans: TransmissionSpec,
  peakTorqueNm: number,
  gradePercent: number,
  surfaceCrrMultiplier: number,
  pressureRatio: number,
  isTurbocharged: boolean,
): number {
  const alpha = Math.atan(gradePercent / 100);
  const fGrade = vehicle.grossMassKg * PHYSICS.GRAVITY_MS2 * Math.sin(alpha);
  const fRollStatic =
    vehicle.rollingResistanceCoeff *
    surfaceCrrMultiplier *
    vehicle.grossMassKg *
    PHYSICS.GRAVITY_MS2 *
    Math.cos(alpha);
  const requiredForceN = Math.max(0, fGrade) + fRollStatic + 0.35 * vehicle.grossMassKg;
  const maxLaunchGear =
    gradePercent >= 3.0 ? Math.min(2, trans.gears) : Math.min(5, trans.gears);
  // Off-idle unboosted launch torque before turbo spools (~42% of peak boosted torque; ~70% for NA)
  const launchTorqueFrac = isTurbocharged ? 0.42 : 0.70;
  const availTorque = peakTorqueNm * launchTorqueFrac * pressureRatio;

  let chosen = 1;
  for (let g = 1; g <= maxLaunchGear; g++) {
    const ratio = trans.ratios[g - 1]!;
    const etaDl = getDrivelineEfficiency(trans, g, vehicle.axleRatio);
    const wheelForceN = (availTorque * ratio * vehicle.axleRatio * etaDl) / vehicle.wheelRadiusM;
    if (wheelForceN >= requiredForceN) {
      chosen = g;
    } else {
      break;
    }
  }
  return chosen;
}

function getShiftDurationS(trans: TransmissionSpec, fromGear: number, toGear: number): number {
  if (
    trans.id === 'split16_range' &&
    Math.abs(toGear - fromGear) === 1 &&
    Math.floor((fromGear - 1) / 2) === Math.floor((toGear - 1) / 2)
  ) {
    return trans.shiftDurationSplitS;
  }
  return trans.shiftDurationMainS;
}

function worstStatus(a: LimitSeverity, b: LimitSeverity): LimitSeverity {
  if (a === 'critical' || b === 'critical') return 'critical';
  if (a === 'warning' || b === 'warning') return 'warning';
  return 'ok';
}

/**
 * Extended vehicle audio snapshot gracefully compatible with EngineAudioSnapshot
 * both before and after optional transient shift/aspiration fields are present on the base interface.
 */
export type VehicleAudioSnapshot = EngineAudioSnapshot & {
  isShifting?: boolean;
  activeGear?: number;
  aspiration?: EngineConfig['aspiration'];
  exhaustRestrictionFactor?: number;
};

/**
 * Projects a single VehicleTelemetrySample into an EngineAudioSnapshot
 * so VehicleTestView can drive ProceduralEngineAudio at 1x real-time playback
 * with authentic AMT gear-shift fuel cuts, air-hiss, and turbo flutter.
 */
export function vehicleSampleToAudioSnapshot(
  sample: VehicleTelemetrySample,
  config: EngineConfig,
  geometry: GeometrySummary,
): VehicleAudioSnapshot {
  return {
    layout: config.layout,
    cylinders: geometry.cylinders,
    firingOrder: geometry.firingOrder,
    fuelType: config.fuelType,
    displacementM3: geometry.totalDisplacementM3,
    rpm: sample.engineRpm,
    loadRatio: sample.throttle,
    boostGaugePa: sample.boostGaugePa,
    exhaustPressurePa: sample.exhaustPressurePa,
    isEngineBraking: sample.engineBrakeCommand > 0.05,
    turboSpeedRpm: sample.turboSpeedRpm,
    isSurge: sample.isSurge,
    knockIndex: sample.knockIndex,
    peakCylinderPressurePa: sample.peakCylinderPressurePa,
    meanPistonSpeedMs: sample.meanPistonSpeedMs,
    injectionPressurePa: config.injectionPressurePa,
    isShifting: sample.isShifting,
    activeGear: sample.gear,
    aspiration: config.aspiration,
    exhaustRestrictionFactor: config.exhaustRestrictionFactor,
  };
}

/**
 * Deterministic Fixed-Timestep Heavy-Duty Vehicle & Drivetrain Simulation.
 *
 * Physics guarantees:
 * - Strict SI units throughout
 * - Identical physics regardless of `sampleIntervalS` (telemetry sampling is purely observational)
 * - Exact First-Law engine energy conservation (`maxFirstLawRelativeError < 1e-6`)
 * - Zero double-counting between engine FMEP/PMEP and chassis auxiliary / driveline / road losses
 * - 100% deterministic (zero Math.random(), zero wall-clock dependencies)
 */
export function runVehicleSimulation(
  rawConfig: EngineConfig,
  rawVehicle: VehicleConfig,
  routeId: RouteId,
  options?: VehicleRunOptions,
): VehicleRunResult {
  const config = sanitizeEngineConfig(rawConfig);
  const sanitizedVehicle = sanitizeVehicleConfig(rawVehicle);
  const geometry = computeGeometry(config);
  const { tareMassKg, payloadMassKg } = computeEffectivePayloadKg(
    sanitizedVehicle,
    geometry.estimatedDryMassKg,
  );
  const vehicle: VehicleConfig = {
    ...sanitizedVehicle,
    tareMassKg,
    payloadMassKg,
  };
  const trans = getTransmissionSpec(vehicle.transmissionId);
  const route = getRouteProfile(routeId);

  const baseAmbient: AmbientConditions =
    options?.coldStart && !options?.ambient
      ? { pressurePa: 101_325, temperatureK: 258.15 } // -15 C Nordic winter cold-soak
      : options?.ambient ?? DEFAULT_AMBIENT;

  const headwindMs =
    options?.headwindMs !== undefined && Number.isFinite(options.headwindMs)
      ? clamp(options.headwindMs, -25, 25)
      : 0;
  const dtS = clamp(options?.dtS ?? 0.05, 0.01, 0.1);
  const sampleIntervalS = Math.max(dtS, options?.sampleIntervalS ?? 0.5);
  const sampleEverySteps = Math.max(1, Math.round(sampleIntervalS / dtS));
  const maxSimTimeS = Math.max(60, options?.maxSimTimeS ?? 3_600);
  const maxSteps = Math.ceil(maxSimTimeS / dtS);

  const startRouteSample = sampleRouteAtDistance(route, 0, baseAmbient.pressurePa);
  const startAmbient = computeRouteAmbient(route, startRouteSample.elevationM, baseAmbient);

  // Precompute steady WOT torque map & max redline VEB retarding torque for fast shift decisions
  const wotLookup = buildWotLookup(config, geometry, baseAmbient);
  const redlineVebOp =
    vehicle.engineBrakeMode !== 'off'
      ? evaluateOperatingPoint(config, config.redlineRpm, 0, baseAmbient, geometry, {
          engineBrakeActive: true,
          engineBrakeCommand: 1.0,
          engineBrakeType: vehicle.engineBrakeMode === 'veb_plus' ? 'veb_plus' : 'exhaust_brake',
        })
      : null;
  const redlineMotorOp = evaluateOperatingPoint(config, config.redlineRpm, 0, baseAmbient, geometry);
  const redlineMaxVebTorqueAbsNm = redlineVebOp ? Math.max(0, -redlineVebOp.torqueNm) : 0;
  const redlineBaseMotorTorqueAbsNm = Math.max(0, -redlineMotorOp.torqueNm);

  const useDynamicTurbo = config.aspiration !== 'naturally_aspirated';

  // Dynamic states
  let distanceM = 0;
  let speedMs = 0;
  let gear = chooseLaunchGear(
    vehicle,
    trans,
    wotLookup.peakTorqueNm,
    startRouteSample.gradePercent,
    startRouteSample.surfaceCrrMultiplier,
    startAmbient.pressurePa / baseAmbient.pressurePa,
    useDynamicTurbo,
  );
  let clutchState: 'locked' | 'slipping' | 'open' = 'slipping';
  let engineOmega = rpmToRadS(config.idleRpm);
  const initialEngineOmega = engineOmega;
  let thermal = options?.coldStart
    ? createColdThermalState(config, baseAmbient)
    : createWarmThermalState(config, baseAmbient);

  let turboDyn = createInitialTurboDynamicState(config, geometry, startAmbient, 0);

  let serviceBrakeTempK = startAmbient.temperatureK;
  let brakeFadeOccurred = false;
  let brakeRunawayOccurred = false;

  // Shift state machine
  let isShifting = false;
  let shiftRemainingS = 0;
  let shiftTotalS = trans.shiftDurationMainS;
  let shiftTargetGear = gear;
  let shiftStartOmega = engineOmega;
  let timeSinceShiftS = 2.0; // Allow initial shift as soon as speed demands
  let shiftCount = 0;

  // Stop dwell & stall guard state
  const completedStopSegs = new Set<number>();
  let dwellRemainingS = 0;
  let stallTimerS = 0;
  let stalledOnGrade = false;
  let completed = false;
  let speedPiIntegral = 0;

  // Inertia constants
  const jWheels = vehicle.axleCount * WHEEL_INERTIA_PER_AXLE_KG_M2;
  const jDriveline = trans.drivelineInertiaKgM2;
  const jEng = geometry.rotationalInertiaKgM2;
  const rW = vehicle.wheelRadiusM;
  const rW2 = rW * rW;
  const iA = vehicle.axleRatio;
  const baseWheelEquivMassKg =
    vehicle.grossMassKg + jWheels / rW2 + (jDriveline * iA * iA) / rW2;

  const omegaIdle = rpmToRadS(config.idleRpm);
  const omegaRedline = rpmToRadS(config.redlineRpm);
  const omegaLaunchTarget = rpmToRadS(
    Math.min(config.idleRpm + 350, 0.55 * config.governedPeakPowerRpm),
  );
  const kClutch = Math.max(
    wotLookup.peakTorqueNm / Math.max(15, omegaLaunchTarget - omegaIdle),
    65,
  );
  const maxClutchTorqueNm = Math.max(1.35 * wotLookup.peakTorqueNm, 2_800);

  // Cumulative energy & fuel integrators (strict SI)
  let totalFuelMassKg = 0;
  let totalFuelVolumeM3 = 0;
  let totalCo2MassKg = 0;
  let totalFuelEnergyJ = 0;
  let engineBrakeWorkJ = 0;
  let engineFrictionWorkJ = 0;
  let enginePumpingWorkJ = 0;
  let engineCoolantHeatJ = 0;
  let engineExhaustHeatJ = 0;
  let engineUnburnedJ = 0;
  let maxFirstLawRelativeError = 0;
  let auxiliaryWorkJ = 0;
  let drivelineLossJ = 0;
  let clutchSlipLossJ = 0;
  let wheelTractionWorkJ = 0;
  let rollingLossJ = 0;
  let aeroLossJ = 0;
  let vebRetardingWorkJ = 0;
  let passiveEngineRetardingWorkJ = 0;
  let serviceBrakeHeatJ = 0;

  // Summary & deterministic acceleration benchmark trackers
  let maxSpeedMs = 0;
  let minClimbSpeedMs: number | null = null;
  let time0To50KmhS: number | null = null;
  let time0To80KmhS: number | null = null;
  let time40To80KmhS: number | null = null;
  let lastCross40S: number | null = null;
  let peakServiceBrakeTempK = serviceBrakeTempK;
  let peakServiceBrakePowerW = 0;
  let peakVebPowerW = 0;
  let maxCoolantTempK = thermal.coolantTempK;
  let maxOilTempK = thermal.oilTempK;
  let maxPistonTempK = thermal.pistonTempK;
  let maxExhaustTempK = thermal.exhaustSystemTempK;
  let maxCylinderPressurePa = 0;
  let surgeEvents = 0;
  let brakeStatus: LimitSeverity = 'ok';
  let engineStatus: LimitSeverity = 'ok';
  let elapsedTimeS = 0;
  let finalElevationM = startRouteSample.elevationM;

  const samples: VehicleTelemetrySample[] = [];
  const wearAcc = createWearAccumulator();
  let lastRecordedStep = -1;

  for (let step = 0; step <= maxSteps; step++) {
    const t = step * dtS;
    elapsedTimeS = t;

    const routeSample = sampleRouteAtDistance(route, distanceM, baseAmbient.pressurePa);
    finalElevationM = routeSample.elevationM;
    const localAmbient = computeRouteAmbient(route, routeSample.elevationM, baseAmbient);
    const pRatio = localAmbient.pressurePa / Math.max(50_000, baseAmbient.pressurePa);

    // 1. Lookahead target speed (with optional cruiseSpeedCapMs limiter) & delivery stop arrival check
    const lookahead = computeLookaheadTargetSpeedMs(route, distanceM, completedStopSegs, 250, 0.75);
    let targetSpeedMs =
      vehicle.cruiseSpeedCapMs !== undefined
        ? Math.min(lookahead.targetSpeedMs, vehicle.cruiseSpeedCapMs)
        : lookahead.targetSpeedMs;

    // 2. Longitudinal road resistance forces (strict SI, including signed headwind)
    const alpha = Math.atan(routeSample.gradePercent / 100);
    const rhoAir = localAmbient.pressurePa / (PHYSICS.R_AIR_J_KG_K * localAmbient.temperatureK);
    const vRelAirMs = speedMs + headwindMs;
    const fAeroN =
      0.5 * rhoAir * vehicle.dragCoefficient * vehicle.frontalAreaM2 * vRelAirMs * Math.abs(vRelAirMs);
    const fRollN =
      vehicle.rollingResistanceCoeff *
      routeSample.surfaceCrrMultiplier *
      vehicle.grossMassKg *
      PHYSICS.GRAVITY_MS2 *
      Math.cos(alpha) *
      Math.tanh(speedMs / 0.15);
    const fGradeN = vehicle.grossMassKg * PHYSICS.GRAVITY_MS2 * Math.sin(alpha);
    const fResN = fAeroN + fRollN + fGradeN;

    // 3. Drivetrain kinematic quantities for current gear
    const gearRatio = trans.ratios[gear - 1]!;
    const totalRatio = gearRatio * iA;
    const etaDl = getDrivelineEfficiency(trans, gear, iA);
    const wheelOmega = speedMs / rW;
    const transInputOmega = wheelOmega * totalRatio;

    if (clutchState === 'locked' && !isShifting) {
      engineOmega = Math.max(omegaIdle * 0.85, transInputOmega);
    }
    const currentRpm = clamp(radSToRpm(engineOmega), config.idleRpm * 0.75, config.redlineRpm + 400);

    // Real-world AMT Downhill Brake Cruise (e.g. Volvo I-Shift VEB+ Downhill Speed Control):
    // Purely a function of route grade, speed limit, transmission ratios, and engine redline
    // (strictly independent of current instantaneous gear -> zero shift hunting!).
    // On steep descents (<= -4.5%) with VEB+/Exhaust enabled, if the gear that fits speedLimitMs
    // below 94% redline cannot absorb at least 75% of gravity push, select the next lower VEB gear
    // whose 93% redline speed is >= 78% of speedLimitMs and hold that safe VEB+ descent speed.
    if (
      vehicle.engineBrakeMode !== 'off' &&
      routeSample.gradePercent <= -4.5 &&
      dwellRemainingS <= 0 &&
      !completed
    ) {
      const limitMs =
        vehicle.cruiseSpeedCapMs !== undefined
          ? Math.min(lookahead.currentLimitMs, vehicle.cruiseSpeedCapMs)
          : lookahead.currentLimitMs;
      const tAuxEst = vehicle.auxiliaryPowerW / Math.max(omegaIdle, rpmToRadS(config.redlineRpm * 0.9));
      // Find lowest gear that stays <= 94% redline at full posted speed limit
      let limitGear = trans.gears;
      for (let g = 1; g <= trans.gears; g++) {
        const rpmAtLimit = radSToRpm((limitMs / rW) * trans.ratios[g - 1]! * iA);
        if (rpmAtLimit <= 0.94 * config.redlineRpm) {
          limitGear = g;
          break;
        }
      }
      const limitRatio = trans.ratios[limitGear - 1]!;
      const limitRpm = radSToRpm((limitMs / rW) * limitRatio * iA);
      const limitEta = getDrivelineEfficiency(trans, limitGear, iA);
      const limitVebWheelN =
        ((redlineMaxVebTorqueAbsNm * Math.pow(limitRpm / Math.max(1000, config.redlineRpm), 1.35) +
          tAuxEst) *
          limitRatio *
          iA) /
        (rW * limitEta);

      if (limitVebWheelN < Math.abs(fResN) * 0.85 && limitGear > 1) {
        const vebGear = limitGear - 1;
        const vebRatio = trans.ratios[vebGear - 1]!;
        const vVebSafeMs = (rpmToRadS(0.93 * config.redlineRpm) / (vebRatio * iA)) * rW;
        if (vVebSafeMs >= 0.78 * limitMs) {
          targetSpeedMs = Math.min(targetSpeedMs, vVebSafeMs);
        }
      }
    }

    if (
      dwellRemainingS <= 0 &&
      lookahead.upcomingStopDistM !== null &&
      lookahead.upcomingStopSegIndex !== null &&
      lookahead.upcomingStopDistM <= 2.5 &&
      speedMs <= 0.45
    ) {
      const stopSeg = route.segments[lookahead.upcomingStopSegIndex]!;
      completedStopSegs.add(lookahead.upcomingStopSegIndex);
      speedMs = 0;
      if (distanceM >= route.totalDistanceM - 3.0) {
        distanceM = route.totalDistanceM;
        completed = true;
      } else {
        dwellRemainingS = Math.max(0, stopSeg.stopDwellS ?? 0);
        if (dwellRemainingS > 0) {
          clutchState = 'open';
          isShifting = false;
          speedPiIntegral = 0;
        }
      }
    }

    const phiLock = clutchState === 'locked' && !isShifting ? 1 : 0;
    const mEffKg = baseWheelEquivMassKg + (phiLock * jEng * totalRatio * totalRatio) / rW2;

    // Chassis auxiliary torque (excludes engine oil/water pumps already inside FMEP!)
    const tAuxNm = vehicle.auxiliaryPowerW / Math.max(omegaIdle, engineOmega);

    // 4. Driver Speed Controller (Propulsion vs VEB+ Priority 1 vs Service Brakes Priority 2)
    let throttleCmd = 0;
    let engineBrakeCmd = 0;
    let serviceBrakeReqN = 0;

    if (dwellRemainingS > 0 || completed) {
      // Stationary idle dwell at delivery stop
      targetSpeedMs = 0;
      throttleCmd = 0.06; // Idle governing fuel
      engineBrakeCmd = 0;
      serviceBrakeReqN = Math.max(0, Math.abs(fGradeN) + 2_000);
    } else if (isShifting) {
      // Shift torque interrupt: clutch open, fuel cut; apply service brake if needed to hold downhill speed
      throttleCmd = 0;
      engineBrakeCmd = 0;
      if (fResN < -500 && speedMs > targetSpeedMs + 0.3) {
        const aHold = clamp(0.6 * (targetSpeedMs - speedMs), -2.5, 0);
        serviceBrakeReqN = Math.max(0, -(fResN + mEffKg * aHold));
      }
    } else {
      const vErr = targetSpeedMs - speedMs;
      const aDes =
        vErr >= 0
          ? clamp(0.65 * vErr, 0, 0.9)
          : clamp(0.85 * vErr, -2.5, 0);
      const fNetReqN = fResN + mEffKg * aDes;

      if (fNetReqN > 0 && targetSpeedMs > 0.1) {
        // Propulsion mode
        engineBrakeCmd = 0;
        serviceBrakeReqN = 0;

        if (clutchState === 'open' && speedMs < 0.5) {
          gear = chooseLaunchGear(
            vehicle,
            trans,
            wotLookup.peakTorqueNm,
            routeSample.gradePercent,
            routeSample.surfaceCrrMultiplier,
            pRatio,
            useDynamicTurbo,
          );
          clutchState = 'slipping';
        }

        const tTransNeededNm = (fNetReqN * rW) / Math.max(1e-4, totalRatio * etaDl);
        const tWotNm = Math.max(
          200,
          estimateWotTorqueNm(wotLookup, currentRpm, localAmbient.pressurePa, useDynamicTurbo),
        );
        const rawFeedforward = (tTransNeededNm + tAuxNm) / tWotNm;

        // Anti-windup integral trim during steady cruise
        const tentativeThrottle = rawFeedforward + 0.08 * vErr + speedPiIntegral;
        if (tentativeThrottle > 0.05 && tentativeThrottle < 0.98 && Math.abs(vErr) < 2.0) {
          speedPiIntegral = clamp(speedPiIntegral + 0.06 * vErr * dtS, -0.18, 0.18);
        }

        throttleCmd = clamp(rawFeedforward + 0.08 * vErr + speedPiIntegral, 0.02, 1.0);

        // Ensure responsive launch torque from v = 0 (especially on +5.5% Alpine incline)
        if (clutchState === 'slipping') {
          const minLaunchThrottle = clamp(0.42 + Math.max(0, routeSample.gradePercent) * 0.08, 0.42, 1.0);
          throttleCmd = Math.max(throttleCmd, minLaunchThrottle);
        }
        // Full power demand when below speed limit on climbs/acceleration
        if (vErr > 0.8) {
          throttleCmd = Math.max(throttleCmd, clamp(0.55 + 0.35 * vErr, 0.55, 1.0));
        }
      } else {
        // Retarding / coast / braking mode — fuel cut!
        throttleCmd = 0;
        speedPiIntegral *= 0.92;
        const fRetReqN = Math.max(0, -fNetReqN);

        if (vehicle.engineBrakeMode !== 'off' && clutchState === 'locked' && speedMs > 1.5) {
          const rpmRatio = Math.pow(currentRpm / Math.max(1000, config.redlineRpm), 1.35);
          const estBaseMotorNm = redlineBaseMotorTorqueAbsNm * Math.max(0.25, rpmRatio);
          const estMaxVebNm = Math.max(estBaseMotorNm, redlineMaxVebTorqueAbsNm * rpmRatio);
          const fBaseMotorWheelN = ((estBaseMotorNm + tAuxNm) * totalRatio) / (rW * etaDl);
          const fMaxVebWheelN = ((estMaxVebNm + tAuxNm) * totalRatio) / (rW * etaDl);

          if (fRetReqN > fBaseMotorWheelN) {
            engineBrakeCmd = clamp(
              (fRetReqN - fBaseMotorWheelN) / Math.max(400, fMaxVebWheelN - fBaseMotorWheelN),
              0,
              1,
            );
          } else {
            engineBrakeCmd = 0;
          }
        } else {
          engineBrakeCmd = 0;
        }
        // Residual serviceBrakeReqN will be computed exactly right after evaluateOperatingPoint!
        serviceBrakeReqN = fRetReqN;
      }
    }

    // 5. Evaluate Engine Physics Operating Point (strictly via cycleModel.ts)
    const dynamicTurboRpm = radSToRpm(turboDyn.turboOmegaRadS);
    const engineBrakeActive =
      engineBrakeCmd > 0.01 &&
      vehicle.engineBrakeMode !== 'off' &&
      !isShifting &&
      clutchState === 'locked';

    const op: OperatingPointResult = evaluateOperatingPoint(
      config,
      currentRpm,
      throttleCmd,
      localAmbient,
      geometry,
      {
        dynamicIntakePressurePa: useDynamicTurbo ? turboDyn.intakePressurePa : undefined,
        dynamicTurboSpeedRpm: useDynamicTurbo ? dynamicTurboRpm : undefined,
        oilViscosityFmepFactor: thermal.oilViscosityFmepFactor,
        thermalNodes: thermal,
        engineBrakeActive,
        engineBrakeCommand: engineBrakeActive ? engineBrakeCmd : 0,
        engineBrakeType: vehicle.engineBrakeMode === 'veb_plus' ? 'veb_plus' : 'exhaust_brake',
      },
    );

    if (op.energyBalance.fuelPowerW > 0 && op.brakePowerW >= 0) {
      if (op.energyBalance.relativeError > maxFirstLawRelativeError) {
        maxFirstLawRelativeError = op.energyBalance.relativeError;
      }
    }

    // 6. Compute Transmitted Torque, Directional Wheel Force, and Exact Residual Service Braking
    let tTransInNm = 0;
    let clutchSlipRatio = 0;
    let pClutchSlipW = 0;

    if (dwellRemainingS > 0 || completed || isShifting || clutchState === 'open') {
      tTransInNm = 0;
      clutchSlipRatio = isShifting || clutchState === 'open' ? 1 : 0;
    } else if (clutchState === 'slipping') {
      const slipTorqueNm = clamp(
        kClutch * Math.max(0, engineOmega - 0.92 * omegaIdle) * Math.max(0.35, throttleCmd),
        0,
        maxClutchTorqueNm,
      );
      tTransInNm = slipTorqueNm;
      const slipDelta = Math.max(0, engineOmega - transInputOmega);
      clutchSlipRatio = engineOmega > 1 ? clamp(slipDelta / engineOmega, 0, 1) : 0;
      pClutchSlipW = slipTorqueNm * slipDelta;
    } else {
      // Locked clutch: flywheel net torque after chassis auxiliary load
      tTransInNm = op.torqueNm - tAuxNm;
      clutchSlipRatio = 0;
    }

    // Directional driveline efficiency (propulsion vs retarding)
    let fDriveN = 0;
    let pDrivelineLossW = 0;
    let pVebWheelW = 0;
    const isActiveEngineBraking =
      engineBrakeActive && engineBrakeCmd > 0 && vehicle.engineBrakeMode !== 'off';

    if (tTransInNm >= 0) {
      fDriveN = (tTransInNm * totalRatio * etaDl) / rW;
      pDrivelineLossW = tTransInNm * transInputOmega * (1 - etaDl);
    } else {
      // Wheels drive engine: driveline friction assists retarding (1 / etaDl)!
      fDriveN = (tTransInNm * totalRatio) / (rW * etaDl);
      const wheelRetardPowerW = Math.abs(fDriveN * speedMs);
      const shaftRetardPowerW = Math.abs(tTransInNm * transInputOmega);
      pDrivelineLossW = Math.max(0, wheelRetardPowerW - shaftRetardPowerW);
      if (isActiveEngineBraking) {
        pVebWheelW = wheelRetardPowerW;
      } else {
        pVebWheelW = 0;
      }
    }

    // Priority 2: Service brake ONLY supplies exact residual retarding force not covered by engine brake!
    let actualServiceBrakeReqN = 0;
    if (dwellRemainingS > 0 || completed) {
      actualServiceBrakeReqN = serviceBrakeReqN;
    } else if (throttleCmd === 0 && serviceBrakeReqN > 0) {
      const engineRetardForceN = Math.max(0, -fDriveN);
      actualServiceBrakeReqN = Math.max(0, serviceBrakeReqN - engineRetardForceN);
    }

    const brakeFadeNow = evaluateServiceBrakeFade(serviceBrakeTempK);
    const fServiceMaxN = 0.65 * vehicle.grossMassKg * PHYSICS.GRAVITY_MS2 * brakeFadeNow.fadeFactor;
    const fServiceBrkN = Math.min(actualServiceBrakeReqN, fServiceMaxN);
    const pServiceBrkW = fServiceBrkN * speedMs;

    // Longitudinal acceleration with hill-hold clamp at standstill
    let accelMs2 = 0;
    if (dwellRemainingS > 0 || completed) {
      accelMs2 = 0;
    } else {
      const netForceN = fDriveN - fServiceBrkN - fResN;
      if (speedMs <= 1e-4 && netForceN <= 0) {
        accelMs2 = 0; // Hill-hold prevents rolling backward
      } else {
        accelMs2 = netForceN / Math.max(1_000, mEffKg);
      }
    }

    // Update statuses & summary peaks
    const currentBrakeStatus = brakeFadeNow.status;
    brakeStatus = worstStatus(brakeStatus, currentBrakeStatus);
    engineStatus = worstStatus(engineStatus, op.overallStatus);
    const stepOverallStatus = worstStatus(op.overallStatus, currentBrakeStatus);

    if (speedMs > maxSpeedMs) maxSpeedMs = speedMs;
    if (
      routeSample.gradePercent >= 3.0 &&
      distanceM >= 500 &&
      clutchState === 'locked' &&
      dwellRemainingS <= 0 &&
      (lookahead.upcomingStopDistM === null || lookahead.upcomingStopDistM > 150) &&
      speedMs > 0.1
    ) {
      if (minClimbSpeedMs === null || speedMs < minClimbSpeedMs) {
        minClimbSpeedMs = speedMs;
      }
    }
    if (serviceBrakeTempK > peakServiceBrakeTempK) peakServiceBrakeTempK = serviceBrakeTempK;
    if (pServiceBrkW > peakServiceBrakePowerW) peakServiceBrakePowerW = pServiceBrkW;
    if (pVebWheelW > peakVebPowerW) peakVebPowerW = pVebWheelW;
    if (thermal.coolantTempK > maxCoolantTempK) maxCoolantTempK = thermal.coolantTempK;
    if (thermal.oilTempK > maxOilTempK) maxOilTempK = thermal.oilTempK;
    if (thermal.pistonTempK > maxPistonTempK) maxPistonTempK = thermal.pistonTempK;
    if (thermal.exhaustSystemTempK > maxExhaustTempK) maxExhaustTempK = thermal.exhaustSystemTempK;
    if (op.peakCylinderPressurePa > maxCylinderPressurePa) {
      maxCylinderPressurePa = op.peakCylinderPressurePa;
    }
    if (op.compressor.isSurge) surgeEvents++;
    if (serviceBrakeTempK >= BRAKE_FADE_START_K) {
      brakeFadeOccurred = true;
      if (speedMs > targetSpeedMs + 3.0 && fServiceReqExceedsAvailable(actualServiceBrakeReqN, fServiceMaxN)) {
        brakeRunawayOccurred = true;
      }
    }

    // Record telemetry sample at exact cadence (purely observational — invariant to physics!)
    if (step % sampleEverySteps === 0 || completed) {
      samples.push({
        timeS: Number(t.toFixed(3)),
        distanceM,
        elevationM: routeSample.elevationM,
        gradePercent: routeSample.gradePercent,
        speedMs,
        targetSpeedMs,
        accelerationMs2: accelMs2,
        gear,
        isShifting,
        clutchState,
        clutchSlipRatio,
        engineRpm: op.rpm,
        throttle: op.throttle,
        engineBrakeCommand: engineBrakeActive ? engineBrakeCmd : 0,
        engineTorqueNm: op.torqueNm,
        enginePowerW: op.brakePowerW,
        wheelTractiveForceN: fDriveN,
        activeVebPowerW: pVebWheelW,
        serviceBrakePowerW: pServiceBrkW,
        serviceBrakeTempK,
        serviceBrakeFadeFactor: brakeFadeNow.fadeFactor,
        boostGaugePa: op.boostGaugePa,
        exhaustPressurePa: op.exhaustPressurePa,
        turboSpeedRpm: op.compressor.turboSpeedRpm,
        isSurge: op.compressor.isSurge,
        knockIndex: op.knockIndex,
        peakCylinderPressurePa: op.peakCylinderPressurePa,
        meanPistonSpeedMs: op.meanPistonSpeedMs,
        fuelMassFlowKgS: op.fuelMassFlowKgS,
        fuelVolumeFlowM3S: op.fuelVolumeFlowM3S,
        co2MassFlowKgS: op.co2MassFlowKgS,
        bsfcKgPerJ: op.bsfcKgPerJ,
        cumulativeFuelKg: totalFuelMassKg,
        cumulativeFuelM3: totalFuelVolumeM3,
        cumulativeCo2Kg: totalCo2MassKg,
        coolantTempK: thermal.coolantTempK,
        oilTempK: thermal.oilTempK,
        exhaustTempK: thermal.exhaustSystemTempK,
        pistonTempK: thermal.pistonTempK,
        turboHousingTempK: thermal.turboHousingTempK,
        overallStatus: stepOverallStatus,
      });
      lastRecordedStep = step;
    }

    if (completed || step === maxSteps) {
      break;
    }

    // 7. Integrate Energy, Fuel, CO2 & Optional Durability Hook over dtS
    const nextSpeedMs = Math.max(0, speedMs + accelMs2 * dtS);
    const avgStepSpeedMs = 0.5 * (speedMs + nextSpeedMs);
    const distanceDeltaM = avgStepSpeedMs * dtS;

    totalFuelMassKg += op.fuelMassFlowKgS * dtS;
    totalFuelVolumeM3 += op.fuelVolumeFlowM3S * dtS;
    totalCo2MassKg += op.co2MassFlowKgS * dtS;
    totalFuelEnergyJ += op.energyBalance.fuelPowerW * dtS;
    engineBrakeWorkJ += op.energyBalance.brakePowerW * dtS;
    engineFrictionWorkJ += op.energyBalance.frictionPowerW * dtS;
    enginePumpingWorkJ += op.energyBalance.pumpingPowerW * dtS;
    engineCoolantHeatJ += op.energyBalance.coolantHeatPowerW * dtS;
    engineExhaustHeatJ += op.energyBalance.exhaustEnthalpyPowerW * dtS;
    engineUnburnedJ += op.energyBalance.unburnedFuelPowerW * dtS;

    auxiliaryWorkJ += vehicle.auxiliaryPowerW * dtS;
    drivelineLossJ += pDrivelineLossW * dtS;
    clutchSlipLossJ += pClutchSlipW * dtS;
    if (fDriveN > 0) {
      wheelTractionWorkJ += fDriveN * avgStepSpeedMs * dtS;
    } else if (fDriveN < 0) {
      if (isActiveEngineBraking) {
        vebRetardingWorkJ += Math.abs(fDriveN) * avgStepSpeedMs * dtS;
      } else {
        passiveEngineRetardingWorkJ += Math.abs(fDriveN) * avgStepSpeedMs * dtS;
      }
    }
    rollingLossJ += Math.max(0, fRollN) * avgStepSpeedMs * dtS;
    aeroLossJ += fAeroN * avgStepSpeedMs * dtS;
    serviceBrakeHeatJ += fServiceBrkN * avgStepSpeedMs * dtS;

    // Deterministic sub-step interpolated acceleration benchmarks (invariant to sampleIntervalS)
    if (nextSpeedMs > speedMs) {
      const dv = nextSpeedMs - speedMs;
      if (time40To80KmhS === null && speedMs < SPEED_40_KMH_MS && nextSpeedMs >= SPEED_40_KMH_MS) {
        lastCross40S = t + dtS * ((SPEED_40_KMH_MS - speedMs) / dv);
      }
      if (time0To50KmhS === null && nextSpeedMs >= SPEED_50_KMH_MS) {
        const t50 = t + dtS * ((SPEED_50_KMH_MS - speedMs) / dv);
        time0To50KmhS = Number(Math.max(0, t50).toFixed(3));
      }
      if (time0To80KmhS === null && nextSpeedMs >= SPEED_80_BENCH_MS) {
        const t80 = t + dtS * ((SPEED_80_BENCH_MS - speedMs) / dv);
        time0To80KmhS = Number(Math.max(0, t80).toFixed(3));
        if (lastCross40S !== null) {
          time40To80KmhS = Number(Math.max(0, t80 - lastCross40S).toFixed(3));
        }
      }
    }

    recordWearStep(wearAcc, config, geometry, op, thermal, dtS, distanceDeltaM);

    if (options?.onPhysicsStep) {
      options.onPhysicsStep({
        dtS,
        distanceDeltaM,
        op,
        thermal,
      });
    }

    // 8. Advance Vehicle Kinematics, Clutch State, Shift State Machine & Stall Guard
    speedMs = nextSpeedMs;
    distanceM += distanceDeltaM;

    if (distanceM >= route.totalDistanceM) {
      distanceM = route.totalDistanceM;
      completed = true;
    }

    if (dwellRemainingS > 0) {
      dwellRemainingS = Math.max(0, dwellRemainingS - dtS);
      engineOmega += (omegaIdle - engineOmega) * (1 - Math.exp(-dtS / 0.25));
      if (dwellRemainingS <= 0) {
        gear = chooseLaunchGear(
          vehicle,
          trans,
          wotLookup.peakTorqueNm,
          routeSample.gradePercent,
          routeSample.surfaceCrrMultiplier,
          pRatio,
          useDynamicTurbo,
        );
        clutchState = 'slipping';
      }
    } else if (isShifting) {
      shiftRemainingS -= dtS;
      const targetRatio = trans.ratios[shiftTargetGear - 1]!;
      const targetOmega = clamp(
        (speedMs / rW) * targetRatio * iA,
        omegaIdle,
        omegaRedline * 1.02,
      );
      const frac = clamp(1 - shiftRemainingS / Math.max(0.05, shiftTotalS), 0, 1);
      engineOmega = shiftStartOmega + (targetOmega - shiftStartOmega) * frac;

      if (shiftRemainingS <= 0) {
        gear = shiftTargetGear;
        isShifting = false;
        clutchState = 'locked';
        engineOmega = targetOmega;
        timeSinceShiftS = 0;
        shiftCount++;
      }
    } else {
      timeSinceShiftS += dtS;
      const nextTransInputOmega = (speedMs / rW) * totalRatio;

      if (clutchState === 'slipping') {
        const dOmegaEng = ((op.torqueNm - tAuxNm - tTransInNm) / Math.max(0.1, jEng)) * dtS;
        engineOmega = clamp(engineOmega + dOmegaEng, 0.85 * omegaIdle, omegaRedline * 1.02);

        if (
          (nextTransInputOmega >= 0.985 * engineOmega && nextTransInputOmega >= 0.92 * omegaIdle) ||
          (speedMs > 0.5 && nextTransInputOmega >= engineOmega)
        ) {
          clutchState = 'locked';
          engineOmega = Math.max(omegaIdle * 0.9, nextTransInputOmega);
        }
      } else if (clutchState === 'locked') {
        engineOmega = Math.max(omegaIdle * 0.85, nextTransInputOmega);
        if (gear === 1 && nextTransInputOmega < 1.05 * omegaIdle && targetSpeedMs < 1.5) {
          clutchState = 'open';
        }
      } else {
        // Open clutch coasting to stop
        engineOmega += (omegaIdle - engineOmega) * (1 - Math.exp(-dtS / 0.25));
      }

      // Stall guard: in gear 1 at WOT with zero forward progress for > 4.0 s
      if (gear === 1 && throttleCmd >= 0.95 && speedMs < 0.05 && fDriveN <= fResN) {
        stallTimerS += dtS;
        if (stallTimerS >= 4.0) {
          stalledOnGrade = true;
          break;
        }
      } else {
        stallTimerS = Math.max(0, stallTimerS - 2 * dtS);
      }

      // 9. Gear-Shift Controller (only when clutch locked and not already shifting)
      if (!completed && clutchState === 'locked') {
        const rpmNow = radSToRpm(engineOmega);
        const { nUp, nDn } = computeShiftThresholds(
          config,
          vehicle.shiftStrategy,
          throttleCmd,
          vehicle.shiftRpmOffset ?? 0,
        );
        const emergencyShift = rpmNow > 0.98 * config.redlineRpm || rpmNow < 1.12 * config.idleRpm;
        const canShift = timeSinceShiftS >= 1.6 || emergencyShift;

        if (canShift) {
          let desiredGear = gear;

          // A. Downhill VEB+ Downshift (maximize engine braking before service brake heat builds)
          const isDownhillRetarding =
            vehicle.engineBrakeMode !== 'off' &&
            fResN < -1_500 &&
            speedMs >= targetSpeedMs - 0.5 &&
            throttleCmd === 0;

          if (
            isDownhillRetarding &&
            Math.abs(fDriveN) < Math.abs(fResN) * 0.98 &&
            rpmNow < 0.88 * config.redlineRpm &&
            gear > 1
          ) {
            for (let cand = Math.max(1, gear - 3); cand < gear; cand++) {
              const nAfter = rpmNow * (trans.ratios[cand - 1]! / gearRatio);
              if (nAfter <= 0.96 * config.redlineRpm) {
                desiredGear = cand;
                break;
              }
            }
          } else if (throttleCmd > 0.05 && rpmNow >= nUp && gear < trans.gears) {
            // B. Upshift (with skip-shifting on light/flat acceleration & grade-aware torque reserve)
            const allowSkip = gear <= 8 && fResN / vehicle.grossMassKg < 0.15;
            const maxJump = allowSkip ? (trans.gears >= 16 ? 3 : 2) : 1;
            const maxCand = Math.min(trans.gears, gear + maxJump);

            for (let cand = maxCand; cand > gear; cand--) {
              const candRatio = trans.ratios[cand - 1]!;
              const nAfter = rpmNow * (candRatio / gearRatio);
              if (nAfter < nDn + 75 || nAfter < config.idleRpm + 160) continue;

              const candEta = getDrivelineEfficiency(trans, cand, iA);
              const candWotTorque = estimateWotTorqueNm(
                wotLookup,
                nAfter,
                localAmbient.pressurePa,
                useDynamicTurbo,
              );
              const candWheelForceN =
                (Math.max(0, candWotTorque - tAuxNm) * candRatio * iA * candEta) / rW;

              // Near/past rated power speed, allow upshift whenever next gear holds positive margin over resistance
              const reserveAccel =
                cand === gear + 1 && rpmNow >= config.governedPeakPowerRpm * 1.03 ? 0.015 : 0.06;
              if (
                candWheelForceN > fResN + reserveAccel * vehicle.grossMassKg ||
                (cand === gear + 1 && rpmNow > 0.98 * config.redlineRpm)
              ) {
                desiredGear = cand;
                break;
              }
            }
          } else if (
            gear > 1 &&
            (rpmNow <= nDn ||
              (throttleCmd >= 0.95 &&
                rpmNow < config.governedPeakPowerRpm * 0.90 &&
                (fDriveN < fResN - 0.015 * vehicle.grossMassKg ||
                  (routeSample.gradePercent >= 2.5 &&
                    speedMs < targetSpeedMs - 1.5 &&
                    fDriveN < fResN + 0.005 * vehicle.grossMassKg))))
          ) {
            // C. Downshift (climb peak-power pull or deceleration, up to 3-gear skip)
            const isSteepClimbPull =
              throttleCmd >= 0.95 &&
              (fDriveN < fResN - 0.015 * vehicle.grossMassKg ||
                (routeSample.gradePercent >= 2.5 &&
                  speedMs < targetSpeedMs - 1.5 &&
                  fDriveN < fResN + 0.005 * vehicle.grossMassKg));
            const minCand = Math.max(1, gear - 3);
            const targetMaxRpm =
              rpmNow < 1.12 * config.idleRpm
                ? 0.92 * config.redlineRpm
                : isSteepClimbPull
                  ? Math.min(0.94 * config.redlineRpm, 1.01 * config.governedPeakPowerRpm)
                  : 0.88 * config.governedPeakPowerRpm;

            for (let cand = minCand; cand < gear; cand++) {
              const candRatio = trans.ratios[cand - 1]!;
              const nAfter = rpmNow * (candRatio / gearRatio);
              if (nAfter > targetMaxRpm) continue;

              if (isSteepClimbPull) {
                const candEta = getDrivelineEfficiency(trans, cand, iA);
                const candWotTorque = estimateWotTorqueNm(
                  wotLookup,
                  nAfter,
                  localAmbient.pressurePa,
                  useDynamicTurbo,
                );
                const candWheelForceN =
                  (Math.max(0, candWotTorque - tAuxNm) * candRatio * iA * candEta) / rW;
                if (candWheelForceN <= fDriveN * 1.03) continue;
              }

              desiredGear = cand;
              break;
            }
            if (desiredGear === gear && rpmNow < 1.12 * config.idleRpm) {
              desiredGear = gear - 1;
            }
          }

          if (desiredGear !== gear) {
            isShifting = true;
            shiftTargetGear = desiredGear;
            shiftTotalS = getShiftDurationS(trans, gear, desiredGear);
            shiftRemainingS = shiftTotalS;
            shiftStartOmega = engineOmega;
            clutchState = 'open';
          }
        }
      }
    }

    // 10. Advance Service Brake Thermal ODE, 2x Turbo Dynamic Sub-Steps, and 8-Node Thermal State
    const nextBrakeState = stepServiceBrakeThermal(
      serviceBrakeTempK,
      pServiceBrkW,
      speedMs,
      localAmbient.temperatureK,
      vehicle.axleCount,
      dtS,
    );
    serviceBrakeTempK = nextBrakeState.tempK;

    if (useDynamicTurbo) {
      const ecuSp = evaluateEcuMapSetpoints(config, op.rpm, throttleCmd, thermal);
      const targetBoostForStep = ecuSp.active
        ? ecuSp.targetBoostPa
        : config.targetBoostPa * Math.pow(throttleCmd, 1.3);
      const subDt = dtS * 0.5;
      for (let sub = 0; sub < 2; sub++) {
        turboDyn = stepTurboDynamicState(
          turboDyn,
          config,
          geometry,
          targetBoostForStep,
          op.airMassFlowKgS,
          op.airMassFlowKgS + op.fuelMassFlowKgS,
          op.exhaustTempK,
          op.exhaustPressurePa,
          op.intakeTempK,
          localAmbient,
          subDt,
        );
      }
    }

    thermal = stepThermalState(
      thermal,
      config,
      geometry,
      op,
      localAmbient,
      dtS,
      Math.max(0, speedMs + headwindMs),
    );
  }

  // Ensure final state is captured if loop ended on an unrecorded step (e.g. stall or timeout)
  if (lastRecordedStep !== Math.round(elapsedTimeS / dtS) && samples.length > 0) {
    const endSample = sampleRouteAtDistance(route, distanceM, baseAmbient.pressurePa);
    const endFade = evaluateServiceBrakeFade(serviceBrakeTempK);
    const prev = samples[samples.length - 1]!;
    samples.push({
      ...prev,
      timeS: Number(elapsedTimeS.toFixed(3)),
      distanceM,
      elevationM: endSample.elevationM,
      gradePercent: endSample.gradePercent,
      speedMs,
      gear,
      isShifting,
      clutchState,
      engineRpm: radSToRpm(engineOmega),
      serviceBrakeTempK,
      serviceBrakeFadeFactor: endFade.fadeFactor,
      cumulativeFuelKg: totalFuelMassKg,
      cumulativeFuelM3: totalFuelVolumeM3,
      cumulativeCo2Kg: totalCo2MassKg,
      coolantTempK: thermal.coolantTempK,
      oilTempK: thermal.oilTempK,
      exhaustTempK: thermal.exhaustSystemTempK,
      pistonTempK: thermal.pistonTempK,
      turboHousingTempK: thermal.turboHousingTempK,
      overallStatus: worstStatus(engineStatus, endFade.status),
    });
  }

  const finalDistanceM = Math.max(1, distanceM);
  const finalTimeS = Math.max(dtS, elapsedTimeS);

  const deltaPotentialEnergyJ =
    vehicle.grossMassKg * PHYSICS.GRAVITY_MS2 * (finalElevationM - startRouteSample.elevationM);
  const deltaKineticEnergyJ =
    0.5 * baseWheelEquivMassKg * speedMs * speedMs +
    0.5 * jEng * (engineOmega * engineOmega - initialEngineOmega * initialEngineOmega);

  const roadWorkOutJ =
    rollingLossJ +
    aeroLossJ +
    vebRetardingWorkJ +
    passiveEngineRetardingWorkJ +
    serviceBrakeHeatJ +
    deltaPotentialEnergyJ +
    deltaKineticEnergyJ;
  const roadEnergyScaleJ = Math.max(
    1_000,
    wheelTractionWorkJ + Math.max(0, -deltaPotentialEnergyJ),
  );
  const roadEnergyClosureError = Math.abs(wheelTractionWorkJ - roadWorkOutJ) / roadEnergyScaleJ;

  const energySummary: VehicleEnergySummary = {
    totalFuelEnergyJ,
    engineBrakeWorkJ,
    engineFrictionWorkJ,
    enginePumpingWorkJ,
    engineCoolantHeatJ,
    engineExhaustHeatJ,
    engineUnburnedJ,
    maxFirstLawRelativeError,
    auxiliaryWorkJ,
    drivelineLossJ,
    clutchSlipLossJ,
    wheelTractionWorkJ,
    rollingLossJ,
    aeroLossJ,
    vebRetardingWorkJ,
    passiveEngineRetardingWorkJ,
    serviceBrakeHeatJ,
    deltaPotentialEnergyJ,
    deltaKineticEnergyJ,
    roadEnergyClosureError,
  };

  const totalBrakingEnergyJ =
    vebRetardingWorkJ + passiveEngineRetardingWorkJ + serviceBrakeHeatJ;
  const vebBrakingShare =
    totalBrakingEnergyJ > 1_000 ? clamp(vebRetardingWorkJ / totalBrakingEnergyJ, 0, 1) : 0;

  const tripAvgBsfcKgPerJ =
    engineBrakeWorkJ > 10_000 && totalFuelMassKg > 0
      ? totalFuelMassKg / engineBrakeWorkJ
      : null;
  const tripAvgBte =
    totalFuelEnergyJ > 10_000 ? clamp(engineBrakeWorkJ / totalFuelEnergyJ, 0, 0.65) : 0;

  // Payload-normalized freight metrics in strict SI (kg/(kg*m), m^3/(kg*m), J/(kg*m))
  const payloadDistanceKgM = payloadMassKg > 0 ? payloadMassKg * finalDistanceM : 0;
  const fuelMassPerKgM = payloadDistanceKgM > 0 ? totalFuelMassKg / payloadDistanceKgM : 0;
  const fuelVolumePerKgM = payloadDistanceKgM > 0 ? totalFuelVolumeM3 / payloadDistanceKgM : 0;
  const co2MassPerKgM = payloadDistanceKgM > 0 ? totalCo2MassKg / payloadDistanceKgM : 0;
  const fuelEnergyPerKgM = payloadDistanceKgM > 0 ? totalFuelEnergyJ / payloadDistanceKgM : 0;

  let overallStatus = worstStatus(engineStatus, brakeStatus);
  if (stalledOnGrade || brakeRunawayOccurred) {
    overallStatus = 'critical';
  }

  const createdAt = options?.createdAt ?? Date.now();
  const runId =
    options?.runId ??
    `veh-${config.id}-${routeId}-${vehicle.presetId}-${Math.round(vehicle.grossMassKg / 1000)}t-${createdAt}`;

  return {
    id: runId,
    engineId: config.id,
    engineName: config.name,
    fuelType: config.fuelType,
    vehicle,
    routeId,
    ambient: baseAmbient,
    headwindMs,
    createdAt,
    dtS,
    completed,
    stalledOnGrade,
    brakeFadeOccurred,
    brakeRunawayOccurred,
    samples,
    energySummary,
    wearDelta: finalizeWearDelta(wearAcc),
    summary: {
      distanceM,
      elapsedTimeS,
      avgSpeedMs: distanceM / finalTimeS,
      maxSpeedMs,
      minClimbSpeedMs,
      totalFuelMassKg,
      totalFuelVolumeM3,
      totalCo2MassKg,
      fuelMassPerM: totalFuelMassKg / finalDistanceM,
      fuelVolumePerM: totalFuelVolumeM3 / finalDistanceM,
      co2MassPerM: totalCo2MassKg / finalDistanceM,
      fuelEnergyPerM: totalFuelEnergyJ / finalDistanceM,
      tareMassKg,
      payloadMassKg,
      fuelMassPerKgM,
      fuelVolumePerKgM,
      co2MassPerKgM,
      fuelEnergyPerKgM,
      time0To50KmhS,
      time0To80KmhS,
      time40To80KmhS,
      tripAvgBsfcKgPerJ,
      tripAvgBte,
      shiftCount,
      vebBrakingShare,
      peakServiceBrakeTempK,
      peakServiceBrakePowerW,
      peakVebPowerW,
      maxCoolantTempK,
      maxOilTempK,
      maxPistonTempK,
      maxExhaustTempK,
      maxCylinderPressurePa,
      surgeEvents,
      brakeStatus,
      engineStatus,
      overallStatus,
    },
  };
}

function fServiceReqExceedsAvailable(reqN: number, availN: number): boolean {
  return reqN > availN * 1.02;
}
