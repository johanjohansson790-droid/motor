/**
 * Engine Works — Core Simulation Types (Internal SI Units)
 *
 * All physical values inside src/sim/ strictly use SI units:
 * - Length: m
 * - Volume: m^3
 * - Mass: kg
 * - Time: s
 * - Pressure: Pa (absolute unless explicitly named Gauge / Drop / MEP)
 * - Temperature: K
 * - Energy: J
 * - Power: W
 * - Torque: N*m
 * - Angular speed: rad/s (with rpm stored explicitly where domain-standard)
 * - Specific fuel consumption: kg/J (converted to g/kWh only in UI layer)
 */

import type {
  ComponentWearDelta,
  DurabilityTestResult,
} from './durability/durabilityTypes';

export type EngineLayout =
  | 'I3'
  | 'I4'
  | 'I5'
  | 'I6'
  | 'V6'
  | 'V8'
  | 'V10'
  | 'V12'
  | 'BOXER';

export type ImplementedFuelType =
  | 'diesel'
  | 'lng_dual_fuel'
  | 'gasoline'
  | 'ethanol_e85'
  | 'cng'
  | 'hydrogen';

export type FutureFuelType = never;

export type FuelType = ImplementedFuelType;

export type CombustionCycleType = 'compression_ignition' | 'spark_ignition';

export type BlockMaterialId = 'cast_iron' | 'cgi' | 'aluminum';
export type HeadMaterialId = 'cast_iron' | 'cgi' | 'aluminum';
export type PistonMaterialId = 'forged_steel' | 'forged_aluminum';

export type CamProfileId = 'economy' | 'balanced' | 'high_output';

export type AspirationType =
  | 'naturally_aspirated'
  | 'single_turbo'
  | 'twin_turbo'
  | 'sequential_turbo'
  | 'vgt_turbo'
  | 'compound_turbo';

export type CoolingSystemId = 'standard' | 'heavy_duty' | 'arctic_hd';
export type LubricationSystemId = 'standard' | 'high_pressure_hd' | 'variable_displacement';

export type ProvenanceTag = 'verified' | 'calculated' | 'calibrated' | 'estimated';

export interface EngineProvenance {
  inspiration: string;
  sourceNotes: string;
  targetPowerKw?: number;
  targetTorqueNm?: number;
  targetDisplacementL?: number;
  fieldTags: {
    geometry: ProvenanceTag;
    compressionRatio: ProvenanceTag;
    outputTarget: ProvenanceTag;
    internalParameters: ProvenanceTag;
  };
}

/** Phase 2: Editable 2D/1D ECU Calibration Maps (stored in SI units internally). */
export interface EcuThermalDeratingConfig {
  enabled: boolean;
  coolantStartK: number; // e.g. 375.15 K (102 C)
  coolantFullCutK: number; // e.g. 388.15 K (115 C)
  coolantMaxCutFraction: number; // e.g. 0.45 (up to 45% torque cut)
  egtStartK: number; // e.g. 1013.15 K (740 C)
  egtFullCutK: number; // e.g. 1093.15 K (820 C)
  egtMaxCutFraction: number; // e.g. 0.40
}

export interface EcuCalibration {
  enabled: boolean;
  /** 8 ascending RPM breakpoints */
  rpmAxis: number[];
  /** 6 ascending load/pedal breakpoints (0.10 .. 1.00) */
  loadAxis: number[];
  /** [rpmIdx][loadIdx] Fuel mass per cylinder per cycle in kg (CI primary / SI cap) */
  fuelMapKg: number[][];
  /** [rpmIdx][loadIdx] Target boost gauge pressure in Pa */
  boostTargetMapPa: number[][];
  /** [rpmIdx][loadIdx] Injection SOI (CI) or spark advance (SI) in deg BTDC */
  timingMapDegBTDC: number[][];
  /** [rpmIdx][loadIdx] Injection rail pressure in Pa */
  railPressureMapPa: number[][];
  /** [rpmIdx][loadIdx] Target air-fuel excess ratio lambda (CI smoke floor / SI target) */
  lambdaTargetMap: number[][];
  /** [rpmIdx] Maximum permitted brake torque ceiling in Nm */
  torqueLimitNm: number[];
  /** [loadIdx] Pedal-to-demanded-load mapping (0..1) */
  throttleResponseCurve: number[];
  /** [rpmIdx] Engine braking activation fraction (0..1) */
  engineBrakeMapFraction: number[];
  /** Thermal protection derating */
  thermalDerating: EcuThermalDeratingConfig;
}

export interface EngineConfig {
  id: string;
  name: string;
  description: string;
  createdAt: number;
  updatedAt: number;
  isPreset?: boolean;
  provenance?: EngineProvenance;

  // Architecture & Geometry (SI)
  layout: EngineLayout;
  cylinders: number;
  bankAngleDeg: number; // 0 for inline, 90 for HD V8, 60 for V6/V12, 180 for boxer
  boreM: number;
  strokeM: number;
  conRodLengthM: number;
  compressionRatio: number;

  // Materials
  blockMaterial: BlockMaterialId;
  headMaterial: HeadMaterialId;
  pistonMaterial: PistonMaterialId;

  // Valvetrain
  valvesPerCylinder: 2 | 4;
  camProfile: CamProfileId;

  // Fuel & Injection (SI)
  fuelType: FuelType;
  /** Fraction of total fuel energy from diesel pilot (0 for non-dual-fuel, ~0.05-0.15 for HPDI LNG). */
  pilotFuelEnergyShare: number;
  injectionPressurePa: number;
  /** Start of injection (CI) or Spark Advance (SI) in degrees before TDC. */
  injectionTimingDegBTDC: number;
  /** Maximum injected fuel mass per cylinder per cycle in kg (e.g. 260e-6 kg = 260 mg). */
  maxFuelPerCycleKg: number;
  /** Minimum allowable excess air ratio lambda (CI smoke limit / SI WOT lambda target). */
  minLambda: number;

  // Induction & Exhaust (SI)
  aspiration: AspirationType;
  /** Target gauge boost pressure in Pa (0 for NA). */
  targetBoostPa: number;
  /** Phase 2: Compressor/turbine sizing factor relative to displacement-matched baseline (0.65..1.55, default 1.0). */
  turboSizeFactor?: number;
  /** Intercooler thermal effectiveness (0 - 0.90). */
  intercoolerEfficiency: number;
  /** Relative exhaust backpressure factor (0.75 free-flow to 1.40 heavy DPF+SCR). */
  exhaustRestrictionFactor: number;

  // Auxiliary systems
  coolingSystem: CoolingSystemId;
  lubricationSystem: LubricationSystemId;

  // Speed governor (rpm)
  idleRpm: number;
  governedPeakPowerRpm: number;
  redlineRpm: number;

  // Phase 2: Optional 2D/3D ECU Calibration (auto-generated cleanly when absent)
  ecuCalibration?: EcuCalibration;
}

export interface AmbientConditions {
  pressurePa: number; // default 101325 Pa
  temperatureK: number; // default 298.15 K (25 C ISO 1585)
}

export interface GeometrySummary {
  cylinders: number;
  cylinderDisplacementM3: number;
  totalDisplacementM3: number;
  clearanceVolumeM3: number;
  boreToStrokeRatio: number;
  crankRadiusM: number;
  rodRatioLambda: number; // R / L_rod
  rodToStrokeRatio: number; // L_rod / S
  pistonAreaM2: number;
  effectiveIntakeValveAreaM2: number;
  firingOrder: number[];
  estimatedDryMassKg: number;
  estimatedCostEur: number;
  rotationalInertiaKgM2: number;
  reciprocatingMassPerCylKg: number;
  /** Normalized 1st-order crank-harmonic unbalance amplitude index (0 = fully balanced) */
  primaryUnbalance: number;
  /** Normalized 2nd-order crank-harmonic unbalance amplitude index (0 = fully balanced) */
  secondaryUnbalance: number;
  /** True when the engine layout requires balance shaft(s) for primary/secondary damping */
  requiresBalanceShaft: boolean;
}

export interface CrankKinematicsSample {
  crankAngleDeg: number;
  pistonPositionFromTdcM: number;
  pistonVelocityMs: number;
  pistonAccelerationMs2: number;
  cylinderVolumeM3: number;
  inertialForceN: number;
}

export interface EnergyBalance {
  fuelPowerW: number;
  brakePowerW: number;
  frictionPowerW: number;
  pumpingPowerW: number;
  coolantHeatPowerW: number;
  exhaustEnthalpyPowerW: number;
  unburnedFuelPowerW: number;
  /** Absolute residual |fuelPower - sum(outputs)| in W (must be ~0). */
  residualW: number;
  /** Relative balance error (0 when fuelPower = 0). */
  relativeError: number;
}

export interface DualCyclePVPoint {
  label: '1-BDC' | '2-TDC' | '3-Peak' | '4-Cutoff' | '5-EVO' | '6-Exhaust';
  volumeM3: number;
  pressurePa: number;
  temperatureK: number;
}

export type LimitSeverity = 'ok' | 'warning' | 'critical';

export interface LimitCheck {
  id:
    | 'peak_cylinder_pressure'
    | 'mean_piston_speed'
    | 'exhaust_temperature'
    | 'thermal_rejection'
    | 'smoke_lambda'
    | 'conrod_inertia'
    | 'knock_margin'
    | 'turbo_limits';
  severity: LimitSeverity;
  value: number;
  limit: number;
  utilizationRatio: number; // value / limit
}

/** Phase 2: Synthetic Physics-Based Compressor Map Evaluation Point */
export interface CompressorOperatingPoint {
  /** Synthetic map provenance tag (always explicitly labeled synthetic) */
  isSyntheticMap: true;
  /** Active compressor unit count (1 for single/vgt/compound, 2 for twin, 1-2 for sequential) */
  activeUnits: number;
  /** Corrected mass flow per active compressor unit (kg/s) */
  correctedMassFlowKgS: number;
  /** Total engine corrected mass flow (kg/s) */
  totalCorrectedMassFlowKgS: number;
  /** Compressor pressure ratio p_out / p_in */
  pressureRatio: number;
  /** Isentropic compressor efficiency (0.40 .. 0.80) */
  isentropicEfficiency: number;
  /** Estimated compressor/turbine rotor speed (rpm) */
  turboSpeedRpm: number;
  /** Maximum safe rotor speed (rpm) */
  maxTurboSpeedRpm: number;
  /** Surge margin fraction: (m_corr - m_surge) / m_corr (< 0 means surge!) */
  surgeMargin: number;
  isSurge: boolean;
  isChoke: boolean;
  isOverspeed: boolean;
  /** Polar moment of inertia per turbo shaft (kg*m^2) */
  rotorInertiaKgM2: number;
}

export interface CompressorMapGeometry {
  isSyntheticMap: true;
  designMassFlowPerUnitKgS: number;
  maxPressureRatio: number;
  maxTurboSpeedRpm: number;
  activeUnitsMax: number;
  rotorInertiaKgM2: number;
  surgeLine: Array<{ flowKgS: number; pr: number }>;
  chokeLine: Array<{ flowKgS: number; pr: number }>;
  speedLines: Array<{ speedFraction: number; rpm: number; points: Array<{ flowKgS: number; pr: number }> }>;
  efficiencyIslands: Array<{ eff: number; points: Array<{ flowKgS: number; pr: number }> }>;
}

/** Optional overrides passed from Level 2 dynamic dyno / vehicle integrator into operating point solver */
export interface OperatingPointOverrides {
  /** Dynamic intake manifold pressure (Pa abs) from Level 2 turbo/plenum integrator */
  dynamicIntakePressurePa?: number;
  /** Dynamic turbo shaft speed (rpm) from Level 2 rotor inertia integrator */
  dynamicTurboSpeedRpm?: number;
  /** Dynamic pre-turbine exhaust manifold pressure (Pa abs) from Level 2 Stodola integrator */
  dynamicExhaustPressurePa?: number;
  /** Cold/hot oil viscosity friction multiplier (1.0 at warm 90 C oil, >1.0 cold) */
  oilViscosityFmepFactor?: number;
  /** Active thermal state for ECU thermal derating evaluation */
  thermalNodes?: ThermalNodesState;
  /** Engine brake activation flag when coasting/braking */
  engineBrakeActive?: boolean;
  /** Engine brake command fraction (0..1; defaults to 1.0 when engineBrakeActive is true) */
  engineBrakeCommand?: number;
  /** Engine brake hardware mode ('exhaust_brake' default; 'veb_plus' for 4-valve CI compression release) */
  engineBrakeType?: 'exhaust_brake' | 'veb_plus';
}

export interface OperatingPointResult {
  rpm: number;
  angularVelocityRadS: number;
  throttle: number; // 0..1

  // Kinematics
  meanPistonSpeedMs: number;
  maxPistonAccelerationMs2: number;
  peakReciprocatingForceN: number;

  // Air & Boost (SI)
  intakePressurePa: number;
  boostGaugePa: number;
  exhaustPressurePa: number;
  compressorOutletTempK: number;
  intakeTempK: number;
  intakeAirDensityKgM3: number;
  volumetricEfficiency: number;
  intakeMachIndex: number;
  airMassFlowKgS: number;
  airMassPerCylKg: number;

  // Phase 2: Compressor & Turbo Telemetry
  compressor: CompressorOperatingPoint;

  // Fuel & Combustion (SI)
  fuelMassPerCylKg: number;
  fuelMassFlowKgS: number;
  fuelVolumeFlowM3S: number;
  lambda: number;
  smokeLimited: boolean;
  governorLimited: boolean;
  torqueLimited: boolean;
  thermalDerateFactor: number; // 1.0 = no derate, <1.0 = thermal cut active
  knockIndex: number; // 0 for CI diesel/HPDI; >= 1.0 indicates knock for SI fuels
  combustionEfficiency: number;
  peakCylinderPressurePa: number;
  peakCombustionTempK: number;
  exhaustTempK: number;
  co2MassFlowKgS: number;
  specificCo2KgPerJ: number | null;

  // Mean Effective Pressures (Pa, strictly non-overlapping)
  imepGrossPa: number;
  pmepPa: number;
  imepNetPa: number;
  fmepPa: number;
  compoundMepPa: number;
  bmepPa: number;

  // Output & Efficiency (SI)
  torqueNm: number;
  brakePowerW: number;
  indicatedPowerW: number;
  frictionPowerW: number;
  pumpingPowerW: number;
  compoundPowerW: number;
  mechanicalEfficiency: number;
  brakeThermalEfficiency: number;
  indicatedThermalEfficiency: number;
  /** kg/J when brakePowerW > 0, else null (motoring). */
  bsfcKgPerJ: number | null;

  // First-Law Energy Balance
  energyBalance: EnergyBalance;

  // Simplified Level 1 Dual-Cycle p-V points (explicitly NOT 1D CFD)
  pvDiagram: DualCyclePVPoint[];

  // Thermal & Mechanical Stress Evaluation
  limits: LimitCheck[];
  overallStatus: LimitSeverity;
}

export interface DynoSweepResult {
  engineId: string;
  engineName: string;
  ambient: AmbientConditions;
  geometry: GeometrySummary;
  points: OperatingPointResult[];
  peakPower: {
    powerW: number;
    rpm: number;
    torqueNm: number;
    bmepPa: number;
  };
  peakTorque: {
    torqueNm: number;
    rpm: number;
    powerW: number;
    bmepPa: number;
  };
  bestBsfc: {
    bsfcKgPerJ: number;
    rpm: number;
    brakeThermalEfficiency: number;
    powerW: number;
  };
  /** Widest RPM span where torque >= 95% of peak torque. */
  torquePlateauSpanRpm: number;
  maxPeakCylinderPressurePa: number;
  maxMeanPistonSpeedMs: number;
  maxExhaustTempK: number;
  maxKnockIndex: number;
  hasCompressorSurge: boolean;
  hasCompressorChoke: boolean;
  hasTurboOverspeed: boolean;
  overallStatus: LimitSeverity;
}

/** Phase 2: 2D BSFC Contour Map over RPM x BMEP */
export interface BsfcContourCell {
  rpm: number;
  bmepPa: number;
  torqueNm: number;
  brakePowerW: number;
  bsfcKgPerJ: number | null;
  brakeThermalEfficiency: number;
  aboveWot: boolean;
}

export interface BsfcContourMap {
  engineId: string;
  rpmAxis: number[];
  bmepAxisPa: number[];
  wotBmepPa: number[];
  /** [bmepIdx][rpmIdx] */
  grid: BsfcContourCell[][];
  minBsfc: {
    bsfcKgPerJ: number;
    rpm: number;
    bmepPa: number;
    brakeThermalEfficiency: number;
  };
}

export type DynoTestMode =
  | 'wot_sweep'
  | 'steady_state'
  | 'step_load'
  | 'constant_torque'
  | 'constant_power'
  | 'transient_tip_in'
  | 'cold_start'
  | 'warm_start'
  | 'endurance_full_load'
  | 'engine_brake'
  | 'durability_test';

/** Phase 2: 8-Node Dynamic Thermal Model State (all K, Pa) */
export interface ThermalNodesState {
  blockTempK: number;
  headTempK: number;
  pistonTempK: number;
  oilTempK: number;
  coolantTempK: number;
  turboHousingTempK: number;
  exhaustSystemTempK: number;
  chargeAirTempK: number;
  /** Compatibility alias mirroring exhaustSystemTempK */
  exhaustManifoldTempK: number;
  oilPressurePa: number;
  /** Friction viscosity multiplier (1.0 at warm 90 C oil, >1.0 when cold) */
  oilViscosityFmepFactor: number;
}

/** Backwards-compatible alias for Phase 1 consumers */
export type DynoThermalState = ThermalNodesState;

export interface DynoTimeSeriesSample {
  timeS: number;
  rpm: number;
  throttle: number;
  loadTorqueNm: number;
  turboSpeedRpm: number;
  operatingPoint: OperatingPointResult;
  thermal: ThermalNodesState;
}

export interface DynoTestRun {
  id: string;
  engineId: string;
  engineName: string;
  mode: DynoTestMode;
  createdAt: number;
  dtS: number;
  durationS: number;
  ambient: AmbientConditions;
  samples: DynoTimeSeriesSample[];
  /** Optional additive component wear increment produced during this dyno test */
  wearDelta?: ComponentWearDelta;
  /** Optional full accelerated durability test result when mode === 'durability_test' */
  durabilityResult?: DurabilityTestResult;
  summary: {
    peakPowerW: number;
    peakPowerRpm: number;
    peakTorqueNm: number;
    peakTorqueRpm: number;
    minBsfcKgPerJ: number | null;
    maxCoolantTempK: number;
    maxOilTempK: number;
    maxExhaustTempK: number;
    maxPistonTempK: number;
    maxTurboHousingTempK: number;
    maxCylinderPressurePa: number;
    maxTurboSpeedRpm: number;
    /** 10% -> 90% boost rise time (s) measured during transient_tip_in tests */
    boostRiseTime10To90S: number | null;
    /** 10% -> 90% brake torque rise time (s) measured during transient_tip_in tests */
    torqueRiseTime10To90S?: number | null;
    /** Peak retarding power (W, positive magnitude) during engine_brake test */
    peakBrakingPowerW: number | null;
    /** Starter cranking duration from 0 rpm to catch-fire (s) during cold_start / warm_start */
    crankTimeToFireS?: number | null;
    /** Peak cold-oil friction MEP (Pa) recorded during cold_start */
    peakColdFmepPa?: number | null;
    /** First timestamp (s) at which ECU thermal derating activated during the test */
    timeToThermalDerateS?: number | null;
    surgeEvents: number;
    chokeEvents: number;
    overallStatus: LimitSeverity;
  };
}

export interface GradeTestParams {
  grossMassKg: number; // e.g. 40000, 64000, 74000
  gradePercent: number; // e.g. 4.5 (%)
  targetSpeedMs: number; // e.g. 12.78 m/s (46 km/h)
  frontalAreaM2: number; // e.g. 10.2 m^2
  dragCoefficient: number; // e.g. 0.62
  rollingResistanceCoeff: number; // e.g. 0.0065
  drivelineEfficiency: number; // e.g. 0.91
  airDensityKgM3: number; // e.g. 1.20
}

export interface GradeTestResult {
  requiredWheelPowerW: number;
  requiredEnginePowerW: number;
  availableEnginePowerW: number;
  rollingResistanceN: number;
  aeroDragN: number;
  gradeResistanceN: number;
  totalResistanceN: number;
  powerMarginW: number;
  canMaintainSpeed: boolean;
  maxSustainableSpeedMs: number;
}

export type ChallengeMedal = 'none' | 'bronze' | 'silver' | 'gold';

export interface ChallengeCriterionResult {
  id: string;
  labelKey: string;
  passed: boolean;
  actualDisplay: string;
  targetDisplay: string;
  score: number; // 0..100 for this criterion
  weight: number;
}

export interface ChallengeEvaluation {
  challengeId: string;
  engineId: string;
  engineName: string;
  allRequiredPassed: boolean;
  totalScore: number; // 0..100
  medal: ChallengeMedal;
  criteria: ChallengeCriterionResult[];
  evaluatedAt: number;
}

export interface ChallengeDefinition {
  id: string;
  titleKey: string;
  subtitleKey: string;
  descriptionKey: string;
  difficulty: 'standard' | 'advanced' | 'master';
  category:
    | 'long_haul'
    | 'economy'
    | 'heavy_haul'
    | 'distribution'
    | 'high_output'
    | 'low_carbon'
    | 'transient'
    | 'spark_efficiency';
  recommendedPresetId: string;
  evaluate: (config: EngineConfig, sweep: DynoSweepResult) => ChallengeEvaluation;
}

// Phase 4 domain type re-exports
export * from './vehicle/vehicleTypes';
export * from './durability/durabilityTypes';
export * from './thermodynamics/wiebeTypes';

