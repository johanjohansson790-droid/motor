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

export type ImplementedFuelType = 'diesel' | 'lng_dual_fuel';

export type FutureFuelType = 'gasoline' | 'cng' | 'ethanol' | 'hydrogen';

export type FuelType = ImplementedFuelType;

export type BlockMaterialId = 'cast_iron' | 'cgi' | 'aluminum';
export type HeadMaterialId = 'cast_iron' | 'cgi' | 'aluminum';
export type PistonMaterialId = 'forged_steel' | 'forged_aluminum';

export type CamProfileId = 'economy' | 'balanced' | 'high_output';

export type AspirationType =
  | 'naturally_aspirated'
  | 'single_turbo'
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
  /** Fraction of total fuel energy from diesel pilot (0 for pure diesel, ~0.05-0.15 for HPDI LNG). */
  pilotFuelEnergyShare: number;
  injectionPressurePa: number;
  /** Start of injection in degrees before TDC (typical HD diesel: 2 - 14 deg BTDC). */
  injectionTimingDegBTDC: number;
  /** Maximum injected fuel mass per cylinder per cycle in kg (e.g. 260e-6 kg = 260 mg). */
  maxFuelPerCycleKg: number;
  /** Minimum allowable excess air ratio lambda (smoke limit, typical Euro 6 diesel: 1.25 - 1.45). */
  minLambda: number;

  // Induction & Exhaust (SI)
  aspiration: AspirationType;
  /** Target gauge boost pressure in Pa (0 for NA). */
  targetBoostPa: number;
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
    | 'conrod_inertia';
  severity: LimitSeverity;
  value: number;
  limit: number;
  utilizationRatio: number; // value / limit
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

  // Fuel & Combustion (SI)
  fuelMassPerCylKg: number;
  fuelMassFlowKgS: number;
  fuelVolumeFlowM3S: number;
  lambda: number;
  smokeLimited: boolean;
  governorLimited: boolean;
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
  overallStatus: LimitSeverity;
}

export type DynoTestMode =
  | 'wot_sweep'
  | 'steady_state'
  | 'step_load'
  | 'constant_torque'
  | 'constant_power';

export interface DynoThermalState {
  coolantTempK: number;
  oilTempK: number;
  exhaustManifoldTempK: number;
  oilPressurePa: number;
}

export interface DynoTimeSeriesSample {
  timeS: number;
  rpm: number;
  throttle: number;
  loadTorqueNm: number;
  operatingPoint: OperatingPointResult;
  thermal: DynoThermalState;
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
  summary: {
    peakPowerW: number;
    peakPowerRpm: number;
    peakTorqueNm: number;
    peakTorqueRpm: number;
    minBsfcKgPerJ: number | null;
    maxCoolantTempK: number;
    maxOilTempK: number;
    maxExhaustTempK: number;
    maxCylinderPressurePa: number;
    overallStatus: LimitSeverity;
  };
}

export interface GradeTestParams {
  grossMassKg: number; // e.g. 40000, 64000, 74000
  gradePercent: number; // e.g. 6 (%)
  targetSpeedMs: number; // e.g. 16.67 m/s (60 km/h)
  frontalAreaM2: number; // e.g. 10.0 m^2
  dragCoefficient: number; // e.g. 0.58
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
  category: 'long_haul' | 'economy' | 'heavy_haul' | 'distribution' | 'high_output' | 'low_carbon';
  recommendedPresetId: string;
  evaluate: (config: EngineConfig, sweep: DynoSweepResult) => ChallengeEvaluation;
}
