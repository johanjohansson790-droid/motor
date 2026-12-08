import type {
  BlockMaterialId,
  CamProfileId,
  CombustionCycleType,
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
  /** Normalized 1st-order crank-harmonic unbalance index (0 = fully balanced forces & couples) */
  primaryUnbalance: number;
  /** Normalized 2nd-order crank-harmonic unbalance index (0 = fully balanced forces & couples) */
  secondaryUnbalance: number;
  /** True for layouts needing balance shaft(s) to damp primary/secondary shaking forces or couples */
  requiresBalanceShaft: boolean;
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
    // 120-deg crank throws cancel 1st/2nd forces but produce strong end-to-end rocking couples
    primaryUnbalance: 0.85,
    secondaryUnbalance: 0.85,
    requiresBalanceShaft: true,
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
    // Flat-plane 180-deg I4 cancels primary forces/couples but has full 4*lambda secondary vertical shaking force
    primaryUnbalance: 0.0,
    secondaryUnbalance: 1.0,
    requiresBalanceShaft: true,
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
    // 72-deg crank throws cancel primary & secondary forces with modest rocking couples
    primaryUnbalance: 0.22,
    secondaryUnbalance: 0.35,
    requiresBalanceShaft: false,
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
    // Mirror-symmetric 120-deg throws: inherently perfect primary & secondary force and couple balance
    primaryUnbalance: 0.0,
    secondaryUnbalance: 0.0,
    requiresBalanceShaft: false,
    firingOrder: [1, 5, 3, 6, 2, 4],
    heavyDutyPrimary: true,
  },
  V6: {
    id: 'V6',
    defaultCylinders: 6,
    allowedCylinders: [6],
    defaultBankAngleDeg: 60,
    banks: 2,
    blockMassFactor: 1.02,
    frictionLayoutFactor: 1.03,
    // Compact 60-deg even-fire V6 cancels forces but retains primary/secondary rocking couples
    primaryUnbalance: 0.45,
    secondaryUnbalance: 0.25,
    requiresBalanceShaft: true,
    firingOrder: [1, 4, 2, 5, 3, 6],
    heavyDutyPrimary: false,
  },
  V8: {
    id: 'V8',
    defaultCylinders: 8,
    allowedCylinders: [8],
    defaultBankAngleDeg: 90,
    banks: 2,
    blockMassFactor: 1.01,
    frictionLayoutFactor: 1.02,
    // 90-deg cross-plane V8: balanced primary/secondary forces with counterweighted primary couple
    primaryUnbalance: 0.0,
    secondaryUnbalance: 0.0,
    requiresBalanceShaft: false,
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
    blockMassFactor: 1.03,
    frictionLayoutFactor: 1.04,
    // 72-deg V10 cancels primary & secondary forces with minor rocking couples
    primaryUnbalance: 0.18,
    secondaryUnbalance: 0.22,
    requiresBalanceShaft: false,
    firingOrder: [1, 6, 5, 10, 2, 7, 3, 8, 4, 9],
    heavyDutyPrimary: false,
  },
  V12: {
    id: 'V12',
    defaultCylinders: 12,
    allowedCylinders: [12],
    defaultBankAngleDeg: 60,
    banks: 2,
    blockMassFactor: 1.04,
    frictionLayoutFactor: 1.03,
    // Two coupled I6 banks at 60 deg: inherently perfect primary & secondary balance
    primaryUnbalance: 0.0,
    secondaryUnbalance: 0.0,
    requiresBalanceShaft: false,
    firingOrder: [1, 7, 5, 11, 3, 9, 6, 12, 2, 8, 4, 10],
    heavyDutyPrimary: false,
  },
  BOXER: {
    id: 'BOXER',
    defaultCylinders: 6,
    allowedCylinders: [4, 6],
    defaultBankAngleDeg: 180,
    banks: 2,
    blockMassFactor: 1.06,
    frictionLayoutFactor: 1.04,
    // Opposed 180-deg Boxer-6 has perfect primary & secondary balance (Boxer-4 carries minor secondary yaw couple)
    primaryUnbalance: 0.0,
    secondaryUnbalance: 0.0,
    requiresBalanceShaft: false,
    firingOrder: [1, 6, 2, 4, 3, 5],
    heavyDutyPrimary: false,
  },
};

export interface FuelSpec {
  id: ImplementedFuelType;
  cycleType: CombustionCycleType;
  /** Lower Heating Value in J/kg */
  lhvJKg: number;
  /** Liquid, cryogenic, or compressed reference density in kg/m^3 */
  densityKgM3: number;
  /** Stoichiometric air-fuel ratio (kg air / kg fuel) */
  stoichAfr: number;
  /** Tank-to-wheel CO2 factor (kg CO2 / kg fuel burned) */
  co2KgPerKgFuel: number;
  /** Combustion rate factor influencing constant-volume heat release share */
  burnRateFactor: number;
  /** Relative soot/smoke propensity (CI fuels) */
  smokeFactor: number;
  /** Effective polytropic exponent shift */
  gammaShift: number;
  /** Research Octane Number (RON) for SI knock resistance (0 for CI diesel) */
  octaneRon: number;
  /** Latent heat of vaporization in J/kg (evaporative charge cooling for SI liquid fuels) */
  latentHeatJKg: number;
  /** Fraction of intake air displaced by gaseous fuel in port-injected SI engines (0 for DI/liquid) */
  intakeDisplacementFraction: number;
  /** Optimal MBT spark advance at low/mid speed for SI (deg BTDC) or reference SOI for CI */
  nominalTimingDegBTDC: number;
  /** Fuel-specific wall heat loss multiplier (1.0 baseline; ~1.12 for H2 due to short ~0.64 mm quenching distance) */
  wallHeatLossMultiplier?: number;
  /** Safe compression ratio range for this fuel */
  crBounds: { min: number; max: number };
}

export const FUEL_SPECS: Record<ImplementedFuelType, FuelSpec> = {
  // EN 590 / ECE R24 Annex 6 heavy-duty diesel (verified against Scania data sheet)
  diesel: {
    id: 'diesel',
    cycleType: 'compression_ignition',
    lhvJKg: 42.7e6,
    densityKgM3: 840,
    stoichAfr: 14.5,
    co2KgPerKgFuel: 3.16,
    burnRateFactor: 1.0,
    smokeFactor: 1.0,
    gammaShift: 0.0,
    octaneRon: 0,
    latentHeatJKg: 250_000,
    intakeDisplacementFraction: 0,
    nominalTimingDegBTDC: 6.0,
    wallHeatLossMultiplier: 1.0,
    crBounds: { min: 13.0, max: 23.0 },
  },
  // Pure methane / LNG properties (blended with diesel pilot in fuelModel.ts for HPDI)
  lng_dual_fuel: {
    id: 'lng_dual_fuel',
    cycleType: 'compression_ignition',
    lhvJKg: 50.0e6,
    densityKgM3: 430, // cryogenic LNG liquid density
    stoichAfr: 17.2,
    co2KgPerKgFuel: 2.75, // CH4 stoichiometric CO2: 44.01 / 16.04 = 2.744 kg/kg
    burnRateFactor: 0.96,
    smokeFactor: 0.55,
    gammaShift: -0.006,
    octaneRon: 120,
    latentHeatJKg: 510_000,
    intakeDisplacementFraction: 0, // high-pressure direct injection after IVC -> zero air displacement
    nominalTimingDegBTDC: 5.5,
    wallHeatLossMultiplier: 1.0,
    crBounds: { min: 13.5, max: 21.0 },
  },
  // European 98 RON unleaded gasoline (Heywood Ch. 3 & Appendix D)
  gasoline: {
    id: 'gasoline',
    cycleType: 'spark_ignition',
    lhvJKg: 43.4e6,
    densityKgM3: 745,
    stoichAfr: 14.7,
    co2KgPerKgFuel: 3.12,
    burnRateFactor: 1.18, // premixed turbulent flame front burns faster near TDC than diesel diffusion
    smokeFactor: 0.25,
    gammaShift: -0.014, // hotter stoichiometric burned gas has slightly lower gamma
    octaneRon: 98,
    latentHeatJKg: 350_000,
    intakeDisplacementFraction: 0.015,
    nominalTimingDegBTDC: 18.0,
    wallHeatLossMultiplier: 1.0,
    crBounds: { min: 7.5, max: 14.5 },
  },
  // E85 Bioethanol blend (85% ethanol / 15% gasoline): high octane + strong evaporative cooling
  ethanol_e85: {
    id: 'ethanol_e85',
    cycleType: 'spark_ignition',
    lhvJKg: 29.2e6,
    densityKgM3: 785,
    stoichAfr: 9.8,
    co2KgPerKgFuel: 2.09, // tank-to-wheel stoichiometry (biogenic well-to-wheel much lower)
    burnRateFactor: 1.24, // faster laminar/turbulent flame speed than gasoline
    smokeFactor: 0.12,
    gammaShift: -0.010,
    octaneRon: 105,
    latentHeatJKg: 841_000, // ~2.4x gasoline -> strong intake charge cooling!
    intakeDisplacementFraction: 0.01,
    nominalTimingDegBTDC: 20.0,
    wallHeatLossMultiplier: 1.0,
    crBounds: { min: 8.5, max: 15.5 },
  },
  // Spark-ignited port-injected CNG (Compressed Natural Gas, stoichiometric/lean-burn)
  cng: {
    id: 'cng',
    cycleType: 'spark_ignition',
    lhvJKg: 50.0e6,
    densityKgM3: 175, // compressed ~200 bar tank equivalent density for volumetric flow
    stoichAfr: 17.2,
    co2KgPerKgFuel: 2.75,
    burnRateFactor: 0.94, // methane has slightly slower laminar flame speed -> needs slightly more advance
    smokeFactor: 0.08,
    gammaShift: -0.008,
    octaneRon: 120, // very high knock resistance allows CR 12-13.5:1!
    latentHeatJKg: 0, // already gaseous -> zero evaporative cooling
    intakeDisplacementFraction: 0.092, // gaseous CH4 displaces ~9.2% intake air volume (Heywood)
    nominalTimingDegBTDC: 23.0,
    wallHeatLossMultiplier: 1.0,
    crBounds: { min: 9.0, max: 15.5 },
  },
  // Ultra-lean spark-ignited Hydrogen (H2-ICE; Ref: Verhelst & Wallner, Prog. Energy Combust. Sci. 35(6), 2009)
  hydrogen: {
    id: 'hydrogen',
    cycleType: 'spark_ignition',
    lhvJKg: 120.0e6, // 120.0 MJ/kg lower heating value
    densityKgM3: 40.0, // 700 bar compressed gaseous H2 tank reference at 298 K
    stoichAfr: 34.3, // kg air / kg H2
    co2KgPerKgFuel: 0.0, // zero tank-to-wheel CO2 (trace lube oil omitted)
    burnRateFactor: 1.42, // very fast laminar/turbulent flame speed near TDC
    smokeFactor: 0.0, // carbon-free -> zero soot
    gammaShift: 0.012, // ultra-lean diatomic air-rich charge raises effective gamma
    octaneRon: 130, // high end-gas autoignition resistance (surface pre-ignition modeled separately)
    latentHeatJKg: 0, // gaseous -> zero evaporative cooling
    intakeDisplacementFraction: 0, // dynamic in fuelModel.ts: 0 for DI (>=20 bar), molar 1/(1+2.387*lambda) for PFI
    nominalTimingDegBTDC: 10.0, // fast flame requires much less spark advance than gasoline/CNG
    wallHeatLossMultiplier: 1.12, // short ~0.64 mm flame quenching distance raises wall heat flux ~12%
    crBounds: { min: 9.0, max: 14.0 },
  },
};

export interface BlockMaterialSpec {
  id: BlockMaterialId;
  massMultiplier: number;
  maxCylinderPressurePa: number;
  wallHeatLossFactor: number;
  /** Effective thermal conductivity scaling for internal liner-to-coolant heat conductance */
  thermalConductivityFactor: number;
  costMultiplier: number;
}

export const BLOCK_MATERIALS: Record<BlockMaterialId, BlockMaterialSpec> = {
  cast_iron: {
    id: 'cast_iron',
    massMultiplier: 1.05,
    maxCylinderPressurePa: 215e5, // 215 bar
    wallHeatLossFactor: 1.0,
    thermalConductivityFactor: 1.0,
    costMultiplier: 1.0,
  },
  cgi: {
    // Compacted Graphite Iron — modern heavy-duty Euro 6 standard (Volvo D13/D17, Scania DC16)
    id: 'cgi',
    massMultiplier: 0.96,
    maxCylinderPressurePa: 255e5, // 255 bar
    wallHeatLossFactor: 0.98,
    thermalConductivityFactor: 0.92,
    costMultiplier: 1.22,
  },
  aluminum: {
    id: 'aluminum',
    massMultiplier: 0.68,
    maxCylinderPressurePa: 165e5, // 165 bar (lower fatigue limit for HD diesel)
    wallHeatLossFactor: 1.06,
    thermalConductivityFactor: 1.42,
    costMultiplier: 1.35,
  },
};

export interface HeadMaterialSpec {
  id: HeadMaterialId;
  massMultiplier: number;
  maxCylinderPressurePa: number;
  maxExhaustTempK: number;
  wallHeatLossFactor: number;
  /** Effective thermal conductivity scaling for head-to-coolant / head-to-block heat conductance */
  thermalConductivityFactor: number;
  costMultiplier: number;
}

export const HEAD_MATERIALS: Record<HeadMaterialId, HeadMaterialSpec> = {
  cast_iron: {
    id: 'cast_iron',
    massMultiplier: 1.04,
    maxCylinderPressurePa: 225e5,
    maxExhaustTempK: 1033.15, // 760 C
    wallHeatLossFactor: 1.0,
    thermalConductivityFactor: 1.0,
    costMultiplier: 1.0,
  },
  cgi: {
    id: 'cgi',
    massMultiplier: 0.98,
    maxCylinderPressurePa: 260e5,
    maxExhaustTempK: 1063.15, // 790 C
    wallHeatLossFactor: 0.98,
    thermalConductivityFactor: 0.94,
    costMultiplier: 1.25,
  },
  aluminum: {
    id: 'aluminum',
    massMultiplier: 0.65,
    maxCylinderPressurePa: 185e5,
    maxExhaustTempK: 973.15, // 700 C (note: SI gasoline exhaust valves handle hotter brief peaks with cooled aluminum head)
    wallHeatLossFactor: 1.05,
    thermalConductivityFactor: 1.48,
    costMultiplier: 1.28,
  },
};

export interface PistonMaterialSpec {
  id: PistonMaterialId;
  reciprocatingMassFactor: number;
  maxCylinderPressurePa: number;
  maxMeanPistonSpeedMs: number;
  wallHeatLossFactor: number;
  /** Effective thermal conductivity scaling for piston crown-to-oil/liner conductance */
  thermalConductivityFactor: number;
  costMultiplier: number;
}

export const PISTON_MATERIALS: Record<PistonMaterialId, PistonMaterialSpec> = {
  forged_steel: {
    // Monotherm forged steel pistons: standard in modern HD Euro 6 diesels (>220 bar PCP)
    id: 'forged_steel',
    reciprocatingMassFactor: 1.0,
    maxCylinderPressurePa: 260e5,
    maxMeanPistonSpeedMs: 12.2,
    wallHeatLossFactor: 0.96,
    thermalConductivityFactor: 1.0,
    costMultiplier: 1.18,
  },
  forged_aluminum: {
    id: 'forged_aluminum',
    reciprocatingMassFactor: 0.76,
    maxCylinderPressurePa: 190e5,
    maxMeanPistonSpeedMs: 13.5,
    wallHeatLossFactor: 1.04,
    thermalConductivityFactor: 1.38,
    costMultiplier: 1.0,
  },
};

export interface CamProfileSpec {
  id: CamProfileId;
  /** Peak volumetric efficiency tuning piston speed (m/s) */
  optimalPistonSpeedMs: number;
  /** Peak breathing factor anchored continuously at optimalPistonSpeedMs */
  peakBreathingFactor: number;
  /** Asymmetric Gaussian decay constant below optimalPistonSpeedMs */
  lowSpeedDecay: number;
  /** Asymmetric Gaussian decay constant above optimalPistonSpeedMs */
  highSpeedDecay: number;
  /** Valve-overlap scavenging / reversion sensitivity to exhaust-to-intake backpressure ratio */
  overlapScavengingFactor: number;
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
    peakBreathingFactor: 1.015,
    lowSpeedDecay: 0.10,
    highSpeedDecay: 0.36,
    overlapScavengingFactor: 0.85,
    lowSpeedFactor: 1.03,
    highSpeedFactor: 0.94,
    effectiveAreaMultiplier: 0.96,
    valvetrainFrictionBar: 0.08,
  },
  balanced: {
    id: 'balanced',
    optimalPistonSpeedMs: 7.4,
    peakBreathingFactor: 1.005,
    lowSpeedDecay: 0.12,
    highSpeedDecay: 0.10,
    overlapScavengingFactor: 1.0,
    lowSpeedFactor: 1.0,
    highSpeedFactor: 1.0,
    effectiveAreaMultiplier: 1.0,
    valvetrainFrictionBar: 0.11,
  },
  high_output: {
    id: 'high_output',
    optimalPistonSpeedMs: 9.0,
    peakBreathingFactor: 1.045,
    lowSpeedDecay: 0.28,
    highSpeedDecay: 0.08,
    overlapScavengingFactor: 1.25,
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
  /** Piston under-crown oil-jet cooling conductance multiplier (high_pressure_hd = 1.25x) */
  pistonJetFactor: number;
  massKg: number;
  costEur: number;
}

export const LUBRICATION_SYSTEMS: Record<LubricationSystemId, LubricationSpec> = {
  standard: {
    id: 'standard',
    parasiticFmepBar: 0.11,
    frictionMultiplier: 1.0,
    nominalOilPressurePa: 4.2e5,
    pistonJetFactor: 1.0,
    massKg: 24,
    costEur: 600,
  },
  high_pressure_hd: {
    id: 'high_pressure_hd',
    parasiticFmepBar: 0.14,
    frictionMultiplier: 0.98,
    nominalOilPressurePa: 5.2e5,
    pistonJetFactor: 1.25,
    massKg: 32,
    costEur: 1_150,
  },
  variable_displacement: {
    id: 'variable_displacement',
    parasiticFmepBar: 0.07,
    frictionMultiplier: 0.95,
    nominalOilPressurePa: 4.6e5,
    pistonJetFactor: 1.04,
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
  compressionRatio: { min: 7.5, max: 23.0 }, // fuel-specific sub-bounds enforced in sanitizeEngineConfig
  injectionPressurePa: { min: 3e5, max: 300e6 }, // 3 bar PFI SI up to 3000 bar HD diesel
  injectionTimingDegBTDC: { min: 0, max: 38 }, // CI 0-16 deg, SI 0-38 deg
  maxFuelPerCycleKg: { min: 5e-6, max: 520e-6 }, // 5 - 520 mg/stroke (5 mg supports ultra-lean H2)
  minLambda: { min: 0.78, max: 3.8 }, // SI WOT 0.82-1.0, CI smoke floor 1.12-1.8, H2 ultra-lean 1.3-3.8
  targetBoostPa: { min: 0, max: 3.4e5 }, // 0 - 3.4 bar gauge (4.4 bar abs)
  turboSizeFactor: { min: 0.65, max: 1.55 },
  intercoolerEfficiency: { min: 0, max: 0.9 },
  exhaustRestrictionFactor: { min: 0.75, max: 1.45 },
  idleRpm: { min: 450, max: 1000 },
  redlineRpm: { min: 1600, max: 6500 },
  pilotFuelEnergyShare: { min: 0.04, max: 0.25 },
} as const;
