import type {
  BlockMaterialId,
  CamProfileId,
  CoolingSystemId,
  EngineLayout,
  HeadMaterialId,
  ImplementedFuelType,
  LubricationSystemId,
  PistonMaterialId,
} from './types';

/** Physical constants (SI) */
export const PHYSICS = {
  STANDARD_PRESSURE_PA: 101_325,
  STANDARD_TEMP_K: 298.15, // 25 C (ISO 1585 / ECE R24 test cell reference)
  GRAVITY_MS2: 9.80665,
  R_AIR_J_KG_K: 287.05,
  GAMMA_AIR_COLD: 1.4,
  CP_AIR_J_KG_K: 1005,
  CP_EXHAUST_J_KG_K: 1120,
  METRIC_HP_WATTS: 735.49875,
} as const;

export interface LayoutSpec {
  id: EngineLayout;
  defaultCylinders: number;
  allowedCylinders: readonly number[];
  defaultBankAngleDeg: number;
  banks: 1 | 2;
  blockMassFactor: number; // relative to I6 baseline
  frictionLayoutFactor: number; // bearing count / balance factor
  firingOrder: readonly number[];
  heavyDutyPrimary: boolean;
}

export const LAYOUT_SPECS: Record<EngineLayout, LayoutSpec> = {
  I3: {
    id: 'I3',
    defaultCylinders: 3,
    allowedCylinders: [3],
    defaultBankAngleDeg: 0,
    banks: 1,
    blockMassFactor: 0.96,
    frictionLayoutFactor: 1.04,
    firingOrder: [1, 2, 3],
    heavyDutyPrimary: false,
  },
  I4: {
    id: 'I4',
    defaultCylinders: 4,
    allowedCylinders: [4],
    defaultBankAngleDeg: 0,
    banks: 1,
    blockMassFactor: 0.98,
    frictionLayoutFactor: 1.02,
    firingOrder: [1, 3, 4, 2],
    heavyDutyPrimary: false,
  },
  I5: {
    id: 'I5',
    defaultCylinders: 5,
    allowedCylinders: [5],
    defaultBankAngleDeg: 0,
    banks: 1,
    blockMassFactor: 1.0,
    frictionLayoutFactor: 1.01,
    firingOrder: [1, 2, 4, 5, 3],
    heavyDutyPrimary: false,
  },
  I6: {
    id: 'I6',
    defaultCylinders: 6,
    allowedCylinders: [6],
    defaultBankAngleDeg: 0,
    banks: 1,
    blockMassFactor: 1.0,
    frictionLayoutFactor: 1.0,
    firingOrder: [1, 5, 3, 6, 2, 4],
    heavyDutyPrimary: true,
  },
  V6: {
    id: 'V6',
    defaultCylinders: 6,
    allowedCylinders: [6],
    defaultBankAngleDeg: 60,
    banks: 2,
    blockMassFactor: 1.05,
    frictionLayoutFactor: 1.03,
    firingOrder: [1, 4, 2, 5, 3, 6],
    heavyDutyPrimary: false,
  },
  V8: {
    id: 'V8',
    defaultCylinders: 8,
    allowedCylinders: [8],
    defaultBankAngleDeg: 90,
    banks: 2,
    blockMassFactor: 1.04,
    frictionLayoutFactor: 1.02,
    // Scania heavy-duty V8 firing order
    firingOrder: [1, 5, 4, 2, 6, 3, 7, 8],
    heavyDutyPrimary: true,
  },
  V10: {
    id: 'V10',
    defaultCylinders: 10,
    allowedCylinders: [10],
    defaultBankAngleDeg: 72,
    banks: 2,
    blockMassFactor: 1.06,
    frictionLayoutFactor: 1.04,
    firingOrder: [1, 6, 5, 10, 2, 7, 3, 8, 4, 9],
    heavyDutyPrimary: false,
  },
  V12: {
    id: 'V12',
    defaultCylinders: 12,
    allowedCylinders: [12],
    defaultBankAngleDeg: 60,
    banks: 2,
    blockMassFactor: 1.07,
    frictionLayoutFactor: 1.03,
    firingOrder: [1, 7, 5, 11, 3, 9, 6, 12, 2, 8, 4, 10],
    heavyDutyPrimary: false,
  },
  BOXER: {
    id: 'BOXER',
    defaultCylinders: 6,
    allowedCylinders: [4, 6],
    defaultBankAngleDeg: 180,
    banks: 2,
    blockMassFactor: 1.08,
    frictionLayoutFactor: 1.04,
    firingOrder: [1, 6, 2, 4, 3, 5],
    heavyDutyPrimary: false,
  },
};

export interface FuelSpec {
  id: ImplementedFuelType;
  /** Lower Heating Value in J/kg */
  lhvJKg: number;
  /** Liquid or cryogenic liquid density in kg/m^3 */
  densityKgM3: number;
  /** Stoichiometric air-fuel ratio (kg air / kg fuel) */
  stoichAfr: number;
  /** Tank-to-wheel CO2 factor (kg CO2 / kg fuel burned) */
  co2KgPerKgFuel: number;
  /** Combustion rate factor influencing constant-volume heat release share */
  burnRateFactor: number;
  /** Relative soot/smoke propensity (lower allows richer operation without heavy soot) */
  smokeFactor: number;
  /** Typical effective polytropic exponent shift */
  gammaShift: number;
}

export const FUEL_SPECS: Record<ImplementedFuelType, FuelSpec> = {
  // EN 590 / ECE R24 Annex 6 heavy-duty diesel (verified against Scania data sheet)
  diesel: {
    id: 'diesel',
    lhvJKg: 42.7e6,
    densityKgM3: 840,
    stoichAfr: 14.5,
    co2KgPerKgFuel: 3.16,
    burnRateFactor: 1.0,
    smokeFactor: 1.0,
    gammaShift: 0.0,
  },
  // Pure methane / LNG properties (blended with diesel pilot in fuelModel.ts for HPDI)
  lng_dual_fuel: {
    id: 'lng_dual_fuel',
    lhvJKg: 50.0e6,
    densityKgM3: 430, // cryogenic LNG liquid density
    stoichAfr: 17.2,
    co2KgPerKgFuel: 2.75, // CH4 stoichiometric CO2: 44.01 / 16.04 = 2.744 kg/kg
    burnRateFactor: 0.96,
    smokeFactor: 0.55, // much lower soot formation than diesel
    gammaShift: -0.006,
  },
};

export interface BlockMaterialSpec {
  id: BlockMaterialId;
  massMultiplier: number;
  maxCylinderPressurePa: number;
  wallHeatLossFactor: number;
  costMultiplier: number;
}

export const BLOCK_MATERIALS: Record<BlockMaterialId, BlockMaterialSpec> = {
  cast_iron: {
    id: 'cast_iron',
    massMultiplier: 1.05,
    maxCylinderPressurePa: 215e5, // 215 bar
    wallHeatLossFactor: 1.0,
    costMultiplier: 1.0,
  },
  cgi: {
    // Compacted Graphite Iron — modern heavy-duty Euro 6 standard (Volvo D13/D17, Scania DC16)
    id: 'cgi',
    massMultiplier: 0.96,
    maxCylinderPressurePa: 255e5, // 255 bar
    wallHeatLossFactor: 0.98,
    costMultiplier: 1.22,
  },
  aluminum: {
    id: 'aluminum',
    massMultiplier: 0.68,
    maxCylinderPressurePa: 165e5, // 165 bar (lower fatigue limit for HD diesel)
    wallHeatLossFactor: 1.06,
    costMultiplier: 1.35,
  },
};

export interface HeadMaterialSpec {
  id: HeadMaterialId;
  massMultiplier: number;
  maxCylinderPressurePa: number;
  maxExhaustTempK: number;
  wallHeatLossFactor: number;
  costMultiplier: number;
}

export const HEAD_MATERIALS: Record<HeadMaterialId, HeadMaterialSpec> = {
  cast_iron: {
    id: 'cast_iron',
    massMultiplier: 1.04,
    maxCylinderPressurePa: 225e5,
    maxExhaustTempK: 1033.15, // 760 C
    wallHeatLossFactor: 1.0,
    costMultiplier: 1.0,
  },
  cgi: {
    id: 'cgi',
    massMultiplier: 0.98,
    maxCylinderPressurePa: 260e5,
    maxExhaustTempK: 1063.15, // 790 C
    wallHeatLossFactor: 0.98,
    costMultiplier: 1.25,
  },
  aluminum: {
    id: 'aluminum',
    massMultiplier: 0.65,
    maxCylinderPressurePa: 185e5,
    maxExhaustTempK: 973.15, // 700 C
    wallHeatLossFactor: 1.05,
    costMultiplier: 1.28,
  },
};

export interface PistonMaterialSpec {
  id: PistonMaterialId;
  reciprocatingMassFactor: number;
  maxCylinderPressurePa: number;
  maxMeanPistonSpeedMs: number;
  wallHeatLossFactor: number;
  costMultiplier: number;
}

export const PISTON_MATERIALS: Record<PistonMaterialId, PistonMaterialSpec> = {
  forged_steel: {
    // Monotherm forged steel pistons: standard in modern HD Euro 6 diesels (>220 bar PCP)
    id: 'forged_steel',
    reciprocatingMassFactor: 1.0,
    maxCylinderPressurePa: 260e5,
    maxMeanPistonSpeedMs: 12.2,
    wallHeatLossFactor: 0.96, // lower thermal conductivity retains combustion heat
    costMultiplier: 1.18,
  },
  forged_aluminum: {
    id: 'forged_aluminum',
    reciprocatingMassFactor: 0.76,
    maxCylinderPressurePa: 190e5,
    maxMeanPistonSpeedMs: 13.5,
    wallHeatLossFactor: 1.04,
    costMultiplier: 1.0,
  },
};

export interface CamProfileSpec {
  id: CamProfileId;
  /** Peak volumetric efficiency tuning piston speed (m/s) */
  optimalPistonSpeedMs: number;
  /** Low-speed breathing factor */
  lowSpeedFactor: number;
  /** High-speed breathing retention */
  highSpeedFactor: number;
  /** Valve area multiplier (lift / duration effective area) */
  effectiveAreaMultiplier: number;
  /** Friction adjustment (spring load) */
  valvetrainFrictionBar: number;
}

export const CAM_PROFILES: Record<CamProfileId, CamProfileSpec> = {
  economy: {
    id: 'economy',
    optimalPistonSpeedMs: 6.2,
    lowSpeedFactor: 1.03,
    highSpeedFactor: 0.94,
    effectiveAreaMultiplier: 0.96,
    valvetrainFrictionBar: 0.08,
  },
  balanced: {
    id: 'balanced',
    optimalPistonSpeedMs: 7.4,
    lowSpeedFactor: 1.0,
    highSpeedFactor: 1.0,
    effectiveAreaMultiplier: 1.0,
    valvetrainFrictionBar: 0.11,
  },
  high_output: {
    id: 'high_output',
    optimalPistonSpeedMs: 9.0,
    lowSpeedFactor: 0.95,
    highSpeedFactor: 1.06,
    effectiveAreaMultiplier: 1.07,
    valvetrainFrictionBar: 0.15,
  },
};

export interface CoolingSpec {
  id: CoolingSystemId;
  heatRejectionCapacityWK: number; // W per K above ambient
  parasiticFmepBar: number;
  massKg: number;
  costEur: number;
}

export const COOLING_SYSTEMS: Record<CoolingSystemId, CoolingSpec> = {
  standard: {
    id: 'standard',
    heatRejectionCapacityWK: 4_800,
    parasiticFmepBar: 0.09,
    massKg: 42,
    costEur: 850,
  },
  heavy_duty: {
    id: 'heavy_duty',
    heatRejectionCapacityWK: 6_800,
    parasiticFmepBar: 0.13,
    massKg: 62,
    costEur: 1_550,
  },
  arctic_hd: {
    id: 'arctic_hd',
    heatRejectionCapacityWK: 8_800,
    parasiticFmepBar: 0.17,
    massKg: 82,
    costEur: 2_350,
  },
};

export interface LubricationSpec {
  id: LubricationSystemId;
  parasiticFmepBar: number;
  frictionMultiplier: number;
  nominalOilPressurePa: number;
  massKg: number;
  costEur: number;
}

export const LUBRICATION_SYSTEMS: Record<LubricationSystemId, LubricationSpec> = {
  standard: {
    id: 'standard',
    parasiticFmepBar: 0.11,
    frictionMultiplier: 1.0,
    nominalOilPressurePa: 4.2e5,
    massKg: 24,
    costEur: 600,
  },
  high_pressure_hd: {
    id: 'high_pressure_hd',
    parasiticFmepBar: 0.14,
    frictionMultiplier: 0.98,
    nominalOilPressurePa: 5.2e5,
    massKg: 32,
    costEur: 1_150,
  },
  variable_displacement: {
    id: 'variable_displacement',
    parasiticFmepBar: 0.07,
    frictionMultiplier: 0.95,
    nominalOilPressurePa: 4.6e5,
    massKg: 29,
    costEur: 1_650,
  },
};

/** Safe physical parameter bounds to guarantee numerical stability & physical sanity */
export const PARAM_LIMITS = {
  boreM: { min: 0.07, max: 0.175 }, // 70 mm - 175 mm
  strokeM: { min: 0.07, max: 0.195 }, // 70 mm - 195 mm
  minRodToStrokeRatio: 1.45,
  maxRodToStrokeRatio: 2.35,
  compressionRatio: { min: 13.0, max: 23.0 }, // compression-ignition range
  injectionPressurePa: { min: 80e6, max: 300e6 }, // 800 - 3000 bar
  injectionTimingDegBTDC: { min: 0, max: 16 },
  maxFuelPerCycleKg: { min: 30e-6, max: 520e-6 }, // 30 - 520 mg/stroke
  minLambda: { min: 1.08, max: 1.8 },
  targetBoostPa: { min: 0, max: 3.4e5 }, // 0 - 3.4 bar gauge (4.4 bar abs)
  intercoolerEfficiency: { min: 0, max: 0.9 },
  exhaustRestrictionFactor: { min: 0.75, max: 1.45 },
  idleRpm: { min: 450, max: 900 },
  redlineRpm: { min: 1600, max: 3600 },
  pilotFuelEnergyShare: { min: 0.04, max: 0.25 },
} as const;
