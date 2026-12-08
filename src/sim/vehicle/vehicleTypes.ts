/**
 * Engine Works — Phase 4 Heavy-Duty Vehicle & Drivetrain Simulation Types (Internal SI Units)
 *
 * All physical quantities strictly use SI units internally:
 * - Length / Distance / Elevation / Radius: m
 * - Area: m^2
 * - Volume: m^3
 * - Mass: kg
 * - Time: s
 * - Velocity: m/s
 * - Acceleration: m/s^2
 * - Force: N
 * - Torque: N*m
 * - Power: W
 * - Energy / Work: J
 * - Pressure: Pa
 * - Temperature: K
 * - Specific fuel / CO2 consumption: kg/m, m^3/m, J/m, kg/J (converted to L/100km, kg/100km, g/km in src/utils/units.ts)
 */

import type { ComponentWearDelta } from '../durability/durabilityTypes';
import type {
  AmbientConditions,
  FuelType,
  LimitSeverity,
  OperatingPointResult,
  ProvenanceTag,
  ThermalNodesState,
} from '../types';

export type VehiclePresetId = 'eu_40t_semi' | 'nordic_64t_modular' | 'nordic_74t_hct' | 'custom';
export type TransmissionId = 'amt12_direct' | 'amt12_overdrive' | 'split16_range';
export type ShiftStrategyId = 'eco' | 'balanced' | 'power';
export type EngineBrakeMode = 'veb_plus' | 'exhaust_brake' | 'off';
export type RouteId =
  | 'eu_highway_ecoloop'
  | 'nordic_timber_hct'
  | 'alpine_pass_veb'
  | 'regional_distribution';

export interface TransmissionSpec {
  id: TransmissionId;
  /** Number of forward gears (12 or 16) */
  gears: number;
  /** Ascending gear 1..N (descending gear ratio) */
  ratios: readonly number[];
  /** Gear-mesh efficiency eta_trans(g) (direct 1.00:1 gear highest) */
  efficiencyByGear: readonly number[];
  /** Main/range shift torque-interrupt duration in s (e.g. 0.70 s AMT, 0.95 s 16-spd) */
  shiftDurationMainS: number;
  /** Splitter shift duration in s (e.g. 0.70 s AMT, 0.55 s 16-spd half-step) */
  shiftDurationSplitS: number;
  /** Propshaft + output shaft reflected rotational inertia in kg*m^2 */
  drivelineInertiaKgM2: number;
  /** 1-based gear index with 1.00:1 direct ratio */
  directGearIndex: number;
  provenanceTag: ProvenanceTag;
}

export interface VehicleConfig {
  presetId: VehiclePresetId;
  /** Gross combination mass in kg (clamped 12_000 .. 90_000 kg) */
  grossMassKg: number;
  /** Total axle count (clamped 2 .. 10; e.g. 5 = 40 t, 7 = 64 t, 9 = 74 t) */
  axleCount: number;
  /** Aerodynamic drag coefficient Cd (0.45 .. 0.85) */
  dragCoefficient: number;
  /** Frontal area A in m^2 (6.0 .. 12.0 m^2); Cd*A = dragCoefficient * frontalAreaM2 */
  frontalAreaM2: number;
  /** Rolling resistance coefficient Crr (0.0040 .. 0.0120) */
  rollingResistanceCoeff: number;
  /** Dynamic loaded wheel rolling radius in m (0.42 .. 0.58 m) */
  wheelRadiusM: number;
  transmissionId: TransmissionId;
  /** Final drive / rear axle ratio i_a (2.31 .. 3.73) */
  axleRatio: number;
  shiftStrategy: ShiftStrategyId;
  engineBrakeMode: EngineBrakeMode;
  /** Chassis auxiliary load (alternator/air comp/HVAC, default 3_500 W; excludes engine water/oil pumps already in FMEP) */
  auxiliaryPowerW: number;
  /** Empty tractor + trailer tare mass in kg at 1,195 kg reference engine mass */
  tareMassKg?: number;
  /** Legal freight payload mass in kg: max(0, grossMassKg - effectiveTareMassKg) */
  payloadMassKg?: number;
  /** Optional vehicle cruise speed cap / road speed limiter in SI m/s (clamped 15..30 m/s, e.g. 75-90 km/h) */
  cruiseSpeedCapMs?: number;
  /** Optional shift schedule RPM offset applied to upshift/downshift thresholds (-250..+300 rpm) */
  shiftRpmOffset?: number;
}

export interface RouteSegment {
  startM: number;
  endM: number;
  /** Grade in percent (+ uphill, - downhill; smooth 100 m blend at segment joints) */
  gradePercent: number;
  /** Posted target speed limit in SI m/s (e.g. 80/3.6 = 22.222 m/s) */
  speedLimitMs: number;
  /** Optional surface Crr multiplier (default 1.0, e.g. 1.08 Nordic gravel/forest road) */
  surfaceCrrMultiplier?: number;
  /** Full 0 m/s delivery stop before next segment */
  stopAtEnd?: boolean;
  /** Idle dwell duration at stop in s (e.g. 4.0 s) */
  stopDwellS?: number;
  labelKey?: string;
}

export interface RouteProfile {
  id: RouteId;
  titleKey: string;
  subtitleKey: string;
  totalDistanceM: number;
  /** Starting elevation in SI m ASL (drives barometric p_amb(z)) */
  startElevationM: number;
  useAltitudePressure: boolean;
  maxGradePercent: number;
  minGradePercent: number;
  recommendedVehiclePresetId: VehiclePresetId;
  segments: readonly RouteSegment[];
}

export interface ServiceBrakeThermalState {
  /** Lumped rotor/drum temperature in K */
  tempK: number;
  /** Instantaneous service brake thermal dissipation in W */
  heatInputW: number;
  /** Convective + radiative cooling power in W */
  coolingPowerW: number;
  /** Fade factor: 1.0 (<= 450 C) ramping down to 0.35 (>= 670 C) */
  fadeFactor: number;
  /** Thermal status: ok < 350 C, warning 350-450 C, critical >= 450 C */
  status: LimitSeverity;
}

export interface VehicleRunOptions {
  /** Ambient sea-level/start reference conditions (default ISO 1585: 101_325 Pa, 298.15 K) */
  ambient?: AmbientConditions;
  /** Longitudinal headwind velocity in SI m/s (clamped -25..+25 m/s; positive = headwind, negative = tailwind) */
  headwindMs?: number;
  /** Uses createColdThermalState (default -15 C if ambient unset) */
  coldStart?: boolean;
  /** Fixed physics timestep in s (default 0.05 s = 20 Hz) */
  dtS?: number;
  /** Telemetry recording cadence in s (default 0.5 s; invariant to physics) */
  sampleIntervalS?: number;
  /** Safety ceiling for simulation time in s (default 3600 s) */
  maxSimTimeS?: number;
  /** Deterministic timestamp override for unit tests */
  createdAt?: number;
  /** Deterministic run ID override for unit tests */
  runId?: string;
  /** Pure decoupling hook for Phase 4 Pillar 2 durability accumulation */
  onPhysicsStep?: (step: {
    dtS: number;
    distanceDeltaM: number;
    op: OperatingPointResult;
    thermal: ThermalNodesState;
  }) => void;
}

export interface VehicleTelemetrySample {
  timeS: number;
  distanceM: number;
  elevationM: number;
  gradePercent: number;
  speedMs: number;
  targetSpeedMs: number;
  accelerationMs2: number;
  /** Active gear 1..N */
  gear: number;
  isShifting: boolean;
  clutchState: 'locked' | 'slipping' | 'open';
  /** Clutch slip ratio (0..1) */
  clutchSlipRatio: number;
  engineRpm: number;
  /** Throttle command (0..1) */
  throttle: number;
  /** Engine brake command (0..1) */
  engineBrakeCommand: number;
  engineTorqueNm: number;
  enginePowerW: number;
  wheelTractiveForceN: number;
  /** Active engine braking (VEB+ / exhaust brake) retarding power at wheels in W (0 when engine brake inactive) */
  activeVebPowerW: number;
  serviceBrakePowerW: number;
  serviceBrakeTempK: number;
  serviceBrakeFadeFactor: number;
  boostGaugePa: number;
  exhaustPressurePa: number;
  turboSpeedRpm: number;
  isSurge: boolean;
  knockIndex: number;
  peakCylinderPressurePa: number;
  meanPistonSpeedMs: number;
  fuelMassFlowKgS: number;
  fuelVolumeFlowM3S: number;
  co2MassFlowKgS: number;
  bsfcKgPerJ: number | null;
  cumulativeFuelKg: number;
  cumulativeFuelM3: number;
  cumulativeCo2Kg: number;
  coolantTempK: number;
  oilTempK: number;
  exhaustTempK: number;
  pistonTempK: number;
  turboHousingTempK: number;
  overallStatus: LimitSeverity;
}

export interface VehicleEnergySummary {
  totalFuelEnergyJ: number;
  engineBrakeWorkJ: number;
  engineFrictionWorkJ: number;
  enginePumpingWorkJ: number;
  engineCoolantHeatJ: number;
  engineExhaustHeatJ: number;
  engineUnburnedJ: number;
  /** Guaranteed < 1e-6 on all driven steps */
  maxFirstLawRelativeError: number;
  auxiliaryWorkJ: number;
  drivelineLossJ: number;
  clutchSlipLossJ: number;
  wheelTractionWorkJ: number;
  rollingLossJ: number;
  aeroLossJ: number;
  /** Active engine-brake (VEB+ / exhaust brake) retarding work absorbed at wheels (J) */
  vebRetardingWorkJ: number;
  /** Passive coast/motoring driveline retarding work absorbed at wheels when engine brake is inactive (J) */
  passiveEngineRetardingWorkJ: number;
  serviceBrakeHeatJ: number;
  deltaPotentialEnergyJ: number;
  deltaKineticEnergyJ: number;
  /** Dimensionless wheel-to-road mechanical energy closure residual (target < 0.02) */
  roadEnergyClosureError?: number;
}

export interface VehicleRunResult {
  id: string;
  engineId: string;
  engineName: string;
  fuelType: FuelType;
  vehicle: VehicleConfig;
  routeId: RouteId;
  ambient: AmbientConditions;
  /** Longitudinal headwind velocity used for this run in SI m/s (0 when calm) */
  headwindMs?: number;
  createdAt: number;
  dtS: number;
  completed: boolean;
  stalledOnGrade: boolean;
  brakeFadeOccurred: boolean;
  brakeRunawayOccurred: boolean;
  samples: VehicleTelemetrySample[];
  energySummary: VehicleEnergySummary;
  /** Optional additive component wear increment produced during this route run */
  wearDelta?: ComponentWearDelta;
  summary: {
    distanceM: number;
    elapsedTimeS: number;
    avgSpeedMs: number;
    maxSpeedMs: number;
    /** Minimum sustained speed on grade >= 3% after launch (m/s), or null if no steep climb */
    minClimbSpeedMs: number | null;
    totalFuelMassKg: number;
    totalFuelVolumeM3: number;
    totalCo2MassKg: number;
    /** SI kg/m (-> kg/100km in units.ts) */
    fuelMassPerM: number;
    /** SI m^3/m (-> L/100km in units.ts) */
    fuelVolumePerM: number;
    /** SI kg/m (-> g CO2/km in units.ts) */
    co2MassPerM: number;
    /** SI J/m (-> kWh/100km in units.ts) */
    fuelEnergyPerM: number;
    /** Effective combination tare mass including engine dry-mass delta vs 1,195 kg reference (kg) */
    tareMassKg?: number;
    /** Effective legal freight payload mass: max(0, grossMassKg - effectiveTareMassKg) (kg) */
    payloadMassKg?: number;
    /** Payload-normalized fuel mass per distance in pure SI kg/(kg*m) */
    fuelMassPerKgM?: number;
    /** Payload-normalized fuel volume per distance in pure SI m^3/(kg*m) (* 1e11 = L/(100 t*km)) */
    fuelVolumePerKgM?: number;
    /** Payload-normalized CO2 mass per distance in pure SI kg/(kg*m) (* 1e9 = g CO2/(t*km)) */
    co2MassPerKgM?: number;
    /** Payload-normalized fuel energy per distance in pure SI J/(kg*m) */
    fuelEnergyPerKgM?: number;
    /** Deterministic 0 -> 50 km/h (13.889 m/s) launch acceleration time in s, or null if not reached */
    time0To50KmhS?: number | null;
    /** Deterministic 0 -> 80 km/h highway acceleration time in s, or null if not reached */
    time0To80KmhS?: number | null;
    /** Deterministic 40 -> 80 km/h passing/pull acceleration time in s, or null if not reached */
    time40To80KmhS?: number | null;
    tripAvgBsfcKgPerJ: number | null;
    tripAvgBte: number;
    shiftCount: number;
    /** vebRetardingWorkJ / (vebRetardingWorkJ + passiveEngineRetardingWorkJ + serviceBrakeHeatJ), 0..1 */
    vebBrakingShare: number;
    peakServiceBrakeTempK: number;
    peakServiceBrakePowerW: number;
    peakVebPowerW: number;
    maxCoolantTempK: number;
    maxOilTempK: number;
    maxPistonTempK: number;
    maxExhaustTempK: number;
    maxCylinderPressurePa: number;
    surgeEvents: number;
    brakeStatus: LimitSeverity;
    engineStatus: LimitSeverity;
    overallStatus: LimitSeverity;
  };
}

/** IndexedDB record for STORE_VEHICLE_RUNS (`keyPath: 'id'`, optionally downsampled samples). */
export interface VehicleRunRecord extends VehicleRunResult {
  /** Original pre-downsampling sample count when compressed for storage */
  originalSampleCount?: number;
}
