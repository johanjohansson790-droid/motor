import { PHYSICS } from '../constants';
import type {
  AmbientConditions,
  CompressorMapGeometry,
  CompressorOperatingPoint,
  EngineConfig,
  GeometrySummary,
} from '../types';

/**
 * Engine Works — Phase 2 Synthetic Physics-Based Compressor Map & Dynamic Turbo Shaft Model
 *
 * Scientific Transparency Notice:
 * Compressor maps in Engine Works are explicitly labeled SYNTHETIC (`isSyntheticMap: true`),
 * parameterized from dimensionless turbomachinery principles (Jensen & Kristensen;
 * Moraal & Kolmanovsky; SAE J1826 corrected mass flow and corrected rotor speed).
 * They are NOT OEM-specific Garrett/Holset/BorgWarner test-bench lookup tables.
 */

export interface TurboSizingParameters {
  activeUnitsMax: number;
  designMassFlowPerUnitKgS: number;
  maxPressureRatio: number;
  maxTurboSpeedRpm: number;
  rotorInertiaKgM2: number;
  plenumVolumeM3: number;
  peakEfficiency: number;
}

/**
 * Derives physically consistent turbocharger frame sizing (design mass flow, max rotor speed,
 * polar rotor inertia J_tc, and intake plenum volume) from engine displacement, layout,
 * aspiration topology, and user-selectable turboSizeFactor.
 */
export function computeTurboSizing(
  config: EngineConfig,
  geometry: GeometrySummary,
): TurboSizingParameters {
  const sizeFactor = Math.min(1.55, Math.max(0.65, config.turboSizeFactor ?? 1.0));
  const dispM3 = geometry.totalDisplacementM3;
  const dispL = dispM3 * 1000;

  // Baseline rated airflow for a turbocharged engine scales with Vd * N_ref / 120 * nominal_density (~3.15 kg/m^3)
  // Using blended rated/redline speed prevents stock OEM turbos from choking before redline while
  // keeping undersized wheels (sizeFactor < 0.8) firmly in choke at high RPM.
  const refFlowRpm = 0.35 * config.governedPeakPowerRpm + 0.65 * config.redlineRpm;
  const nominalRatedFlowKgS = Math.max(
    0.08,
    dispM3 * (refFlowRpm / 120) * 3.15 * 0.9,
  );

  const activeUnitsMax =
    config.aspiration === 'twin_turbo' || config.aspiration === 'sequential_turbo'
      ? 2
      : 1;

  // Center the compressor map sweet spot at ~88% of rated flow per active unit, scaled by turboSizeFactor
  const designMassFlowPerUnitKgS =
    (nominalRatedFlowKgS / activeUnitsMax) * 0.88 * sizeFactor;

  // Smaller wheels spin faster with much lower polar inertia (J ~ D^4, N_max ~ 1/D, flow ~ D^2):
  // Reference: 13 L HD diesel single turbo (design flow ~0.56 kg/s) has wheel D ~ 92 mm,
  // N_max ~ 118,000 rpm, J_tc ~ 5.0e-4 kg*m^2.
  const flowRatio = designMassFlowPerUnitKgS / 0.56;
  const wheelScale = Math.pow(Math.max(0.15, flowRatio), 0.5); // D / D_ref

  const maxTurboSpeedRpm = Math.round(
    Math.min(220_000, Math.max(75_000, 118_000 / wheelScale)),
  );

  // Polar inertia scales strongly with wheel diameter (~D^4 empirically across cast/forged wheels)
  const rotorInertiaKgM2 = Math.max(
    1.8e-5,
    Math.min(2.8e-3, 5.0e-4 * Math.pow(wheelScale, 4.0)),
  );

  // Intake charge-air piping + intercooler + plenum volume (typically ~1.6x engine displacement for HD trucks)
  const plenumVolumeM3 = Math.max(0.004, dispL * 0.0016);

  const peakEfficiency =
    config.aspiration === 'compound_turbo'
      ? 0.78
      : config.aspiration === 'twin_turbo'
        ? 0.775
        : config.aspiration === 'single_turbo'
          ? 0.77
          : config.aspiration === 'sequential_turbo'
            ? 0.765
            : 0.76; // VGT

  return {
    activeUnitsMax,
    designMassFlowPerUnitKgS,
    maxPressureRatio: 4.5,
    maxTurboSpeedRpm,
    rotorInertiaKgM2,
    plenumVolumeM3,
    peakEfficiency,
  };
}

/** Surge line flow per compressor unit (kg/s corrected) as a function of pressure ratio PR >= 1. */
export function surgeFlowPerUnit(pr: number, designFlowKgS: number): number {
  const dPr = Math.max(0, pr - 1);
  // Heavy-duty ported-shroud compressor surge curve (~0.26 mDesign at PR=2.0, ~0.48 mDesign at PR=3.0)
  return designFlowKgS * (0.085 + 0.175 * Math.pow(dPr, 1.18));
}

/** Choke line flow per compressor unit (kg/s corrected) as a function of pressure ratio PR >= 1. */
export function chokeFlowPerUnit(pr: number, designFlowKgS: number): number {
  const dPr = Math.max(0, pr - 1);
  return Math.max(
    designFlowKgS * 0.55,
    designFlowKgS * (1.56 - 0.065 * Math.pow(dPr, 1.55)),
  );
}

/**
 * Evaluates a synthetic physics-based compressor operating point (efficiency, rotor speed,
 * surge margin, choke, overspeed) from total engine air mass flow and pressure ratio.
 */
export function evaluateCompressorMapPoint(
  config: EngineConfig,
  geometry: GeometrySummary,
  airMassFlowKgS: number,
  pressureRatioInput: number,
  ambient: AmbientConditions,
  overrideTurboSpeedRpm?: number,
): CompressorOperatingPoint {
  const sizing = computeTurboSizing(config, geometry);
  const pr = Math.max(1.0, Number.isFinite(pressureRatioInput) ? pressureRatioInput : 1.0);
  const pRef = PHYSICS.STANDARD_PRESSURE_PA;
  const tRef = PHYSICS.STANDARD_TEMP_K;

  // SAE J1826 corrected total mass flow
  const totalCorrectedMassFlowKgS =
    Math.max(0, airMassFlowKgS) *
    (Math.sqrt(Math.max(200, ambient.temperatureK) / tRef) /
      (Math.max(50_000, ambient.pressurePa) / pRef));

  if (config.aspiration === 'naturally_aspirated') {
    return {
      isSyntheticMap: true,
      activeUnits: 0,
      correctedMassFlowKgS: 0,
      totalCorrectedMassFlowKgS,
      pressureRatio: 1.0,
      isentropicEfficiency: 1.0,
      turboSpeedRpm: 0,
      maxTurboSpeedRpm: 0,
      surgeMargin: 1.0,
      isSurge: false,
      isChoke: false,
      isOverspeed: false,
      rotorInertiaKgM2: 0,
    };
  }

  let activeUnits = sizing.activeUnitsMax;
  if (config.aspiration === 'sequential_turbo') {
    const stageOnFlow = sizing.designMassFlowPerUnitKgS * 0.82;
    const stageFullFlow = sizing.designMassFlowPerUnitKgS * 1.18;
    if (totalCorrectedMassFlowKgS <= stageOnFlow) {
      activeUnits = 1;
    } else if (totalCorrectedMassFlowKgS >= stageFullFlow) {
      activeUnits = 2;
    } else {
      activeUnits =
        1 +
        (totalCorrectedMassFlowKgS - stageOnFlow) /
          Math.max(1e-5, stageFullFlow - stageOnFlow);
    }
  }

  const flowPerUnit = totalCorrectedMassFlowKgS / Math.max(1, activeUnits);
  const mDesign = sizing.designMassFlowPerUnitKgS;

  const mSurge = surgeFlowPerUnit(pr, mDesign);
  const mChoke = chokeFlowPerUnit(pr, mDesign);

  const surgeMargin =
    pr > 1.25 && flowPerUnit > 1e-4
      ? (flowPerUnit - mSurge) / flowPerUnit
      : 1.0;

  const isSurge = pr > 1.32 && flowPerUnit < mSurge * 0.98;
  const isChoke = pr > 1.15 && flowPerUnit > mChoke * 0.98;

  // Elliptical efficiency island centered around (0.84 * mDesign, PR = 2.45)
  const centerFlow = mDesign * 0.84;
  const centerPr = 2.45;
  const uFlow = (flowPerUnit - centerFlow) / Math.max(1e-4, mDesign * 0.65);
  const uPr = (pr - centerPr) / 1.9;
  const ridgeDistSq =
    0.85 * Math.pow(uFlow - 0.22 * uPr, 2) + 0.65 * uPr * uPr;

  let isentropicEfficiency = sizing.peakEfficiency - 0.13 * ridgeDistSq;

  if (flowPerUnit > mChoke * 0.92) {
    const overChoke = (flowPerUnit - mChoke * 0.92) / Math.max(1e-4, mDesign * 0.25);
    isentropicEfficiency -= 0.18 * overChoke * overChoke;
  }
  if (isSurge) {
    isentropicEfficiency -= 0.12;
  }

  isentropicEfficiency = Math.min(0.80, Math.max(0.42, isentropicEfficiency));

  // Quasi-steady corrected rotor speed: 100% max speed aligns with PR ~4.05 (headTerm ~0.50 -> norm 0.60)
  const gammaExp = (PHYSICS.GAMMA_AIR_COLD - 1) / PHYSICS.GAMMA_AIR_COLD;
  const headTerm = Math.max(0, Math.pow(pr, gammaExp) - 1);
  const flowSpeedBump =
    1 + 0.09 * Math.max(0, (flowPerUnit - centerFlow) / Math.max(1e-4, mDesign));
  const quasiSteadySpeedFrac = Math.min(
    1.18,
    0.16 + 0.90 * Math.sqrt(headTerm / 0.60) * flowSpeedBump,
  );
  const quasiSteadyRpm = sizing.maxTurboSpeedRpm * quasiSteadySpeedFrac;
  const turboSpeedRpm =
    overrideTurboSpeedRpm !== undefined && Number.isFinite(overrideTurboSpeedRpm)
      ? Math.max(0, overrideTurboSpeedRpm)
      : quasiSteadyRpm;

  const isOverspeed = turboSpeedRpm > sizing.maxTurboSpeedRpm;

  return {
    isSyntheticMap: true,
    activeUnits,
    correctedMassFlowKgS: flowPerUnit,
    totalCorrectedMassFlowKgS,
    pressureRatio: pr,
    isentropicEfficiency,
    turboSpeedRpm,
    maxTurboSpeedRpm: sizing.maxTurboSpeedRpm,
    surgeMargin,
    isSurge,
    isChoke,
    isOverspeed,
    rotorInertiaKgM2: sizing.rotorInertiaKgM2,
  };
}

/**
 * Generates visual compressor map geometry (surge line, choke line, speed lines,
 * and efficiency contour ellipses) for SVG/Canvas rendering.
 */
export function generateCompressorMapGeometry(
  config: EngineConfig,
  geometry: GeometrySummary,
): CompressorMapGeometry {
  const sizing = computeTurboSizing(config, geometry);
  const mDesign = sizing.designMassFlowPerUnitKgS;

  const surgeLine: Array<{ flowKgS: number; pr: number }> = [];
  const chokeLine: Array<{ flowKgS: number; pr: number }> = [];
  for (let i = 0; i <= 24; i++) {
    const pr = 1.1 + (sizing.maxPressureRatio - 1.1) * (i / 24);
    surgeLine.push({ flowKgS: surgeFlowPerUnit(pr, mDesign), pr });
    chokeLine.push({ flowKgS: chokeFlowPerUnit(pr, mDesign), pr });
  }

  const speedFractions = [0.45, 0.62, 0.78, 0.90, 1.0];
  const speedLines = speedFractions.map((sf) => {
    const headPeak = 0.60 * Math.pow((sf - 0.16) / 0.90, 2);
    const prPeak = Math.min(sizing.maxPressureRatio, Math.pow(1 + Math.max(0.02, headPeak), 3.5));
    const fMin = surgeFlowPerUnit(prPeak, mDesign);
    const fMax = chokeFlowPerUnit(Math.max(1.05, prPeak * 0.72), mDesign) * Math.min(1, sf + 0.08);
    const points: Array<{ flowKgS: number; pr: number }> = [];
    for (let j = 0; j <= 16; j++) {
      const frac = j / 16;
      const flow = fMin + (Math.max(fMin + 0.02, fMax) - fMin) * frac;
      const droop = Math.pow(frac, 2.3) * (prPeak - 1.05) * 0.38;
      points.push({ flowKgS: flow, pr: Math.max(1.04, prPeak - droop) });
    }
    return {
      speedFraction: sf,
      rpm: Math.round(sizing.maxTurboSpeedRpm * sf),
      points,
    };
  });

  const effLevels = [0.75, 0.72, 0.66, 0.58].filter((e) => e < sizing.peakEfficiency);
  const centerFlow = mDesign * 0.84;
  const centerPr = 2.45;
  const efficiencyIslands = effLevels.map((eff) => {
    const rSq = Math.max(0.02, (sizing.peakEfficiency - eff) / 0.13);
    const points: Array<{ flowKgS: number; pr: number }> = [];
    for (let k = 0; k <= 36; k++) {
      const ang = (k / 36) * Math.PI * 2;
      const uPr = Math.sqrt(rSq / 0.65) * Math.sin(ang);
      const uFlow = Math.sqrt(rSq / 0.85) * Math.cos(ang) + 0.22 * uPr;
      const pr = Math.min(sizing.maxPressureRatio - 0.1, Math.max(1.12, centerPr + uPr * 1.9));
      const flow = Math.max(
        surgeFlowPerUnit(pr, mDesign) * 1.02,
        Math.min(chokeFlowPerUnit(pr, mDesign) * 0.98, centerFlow + uFlow * mDesign * 0.65),
      );
      points.push({ flowKgS: flow, pr });
    }
    return { eff, points };
  });

  return {
    isSyntheticMap: true,
    designMassFlowPerUnitKgS: mDesign,
    maxPressureRatio: sizing.maxPressureRatio,
    maxTurboSpeedRpm: sizing.maxTurboSpeedRpm,
    activeUnitsMax: sizing.activeUnitsMax,
    rotorInertiaKgM2: sizing.rotorInertiaKgM2,
    surgeLine,
    chokeLine,
    speedLines,
    efficiencyIslands,
  };
}

/**
 * Level 2 Dynamic Turbocharger & Intake Plenum State (integrated at fixed dt = 10 ms in Dyno Lab).
 */
export interface TurboDynamicState {
  turboOmegaRadS: number;
  intakePressurePa: number;
  wastegateBypassFraction: number; // 0 = closed (full spool), 1 = open (bypass)
  piIntegral: number;
  /** Secondary turbocharger rotor angular velocity (rad/s) for sequential_turbo changeover dynamics */
  secondaryTurboOmegaRadS?: number;
  /** Dynamic Stodola pre-turbine exhaust manifold pressure (Pa abs) fed back to PMEP & scavenging */
  dynamicExhaustPressurePa?: number;
}

export function createInitialTurboDynamicState(
  config: EngineConfig,
  geometry: GeometrySummary,
  ambient: AmbientConditions,
  initialBoostPa = 0,
): TurboDynamicState {
  const sizing = computeTurboSizing(config, geometry);
  const pInt = Math.max(ambient.pressurePa, ambient.pressurePa + initialBoostPa);
  const pr = pInt / Math.max(50_000, ambient.pressurePa);
  const gammaExp = (PHYSICS.GAMMA_AIR_COLD - 1) / PHYSICS.GAMMA_AIR_COLD;
  const headTerm = Math.max(0, Math.pow(pr, gammaExp) - 1);
  const initRpm =
    config.aspiration === 'naturally_aspirated'
      ? 0
      : sizing.maxTurboSpeedRpm * Math.min(1.0, 0.16 + 0.90 * Math.sqrt(headTerm / 0.60));
  const initOmega = (initRpm * 2 * Math.PI) / 60;
  const minSecondaryOmega =
    config.aspiration === 'sequential_turbo'
      ? (sizing.maxTurboSpeedRpm * 0.16 * 2 * Math.PI) / 60
      : undefined;

  return {
    turboOmegaRadS: initOmega,
    intakePressurePa: pInt,
    wastegateBypassFraction: 0,
    piIntegral: 0,
    secondaryTurboOmegaRadS:
      config.aspiration === 'sequential_turbo'
        ? initialBoostPa > config.targetBoostPa * 0.55
          ? initOmega
          : minSecondaryOmega
        : undefined,
    dynamicExhaustPressurePa: undefined,
  };
}

/**
 * Steps Level 2 dynamic turbocharger rotor inertia, Stodola pre-turbine exhaust backpressure
 * (including downstream aftertreatment drop from exhaustRestrictionFactor), sequential secondary
 * stage changeover inertia, and intake manifold plenum pressure over fixed timestep dtS:
 *   J_tc * d(omega_tc)/dt = eta_m * M_turb - M_comp - B_bearing * omega_tc
 *   dp_int/dt = (R * T_int / V_plenum) * (m_dot_comp - m_dot_eng)
 */
export function stepTurboDynamicState(
  state: TurboDynamicState,
  config: EngineConfig,
  geometry: GeometrySummary,
  targetBoostGaugePa: number,
  engineAirMassFlowKgS: number,
  exhaustMassFlowKgS: number,
  exhaustTempK: number,
  exhaustPressurePa: number,
  intakeTempK: number,
  ambient: AmbientConditions,
  dtS: number,
): TurboDynamicState {
  if (config.aspiration === 'naturally_aspirated') {
    return {
      turboOmegaRadS: 0,
      intakePressurePa: ambient.pressurePa,
      wastegateBypassFraction: 0,
      piIntegral: 0,
      secondaryTurboOmegaRadS: undefined,
      dynamicExhaustPressurePa: undefined,
    };
  }

  const dt = Math.max(0.001, Math.min(0.05, dtS));
  const sizing = computeTurboSizing(config, geometry);
  const p0 = Math.max(50_000, ambient.pressurePa);
  const t0 = Math.max(200, ambient.temperatureK);
  const targetAbsPa = p0 + Math.max(0, targetBoostGaugePa);

  // Wastegate / VGT PI boost controller
  const pErrBar = (state.intakePressurePa - targetAbsPa) / 1e5;
  const piIntegral = Math.max(-0.85, Math.min(0.85, state.piIntegral + pErrBar * dt * 1.2));
  const piControl = 0.55 * pErrBar + piIntegral;
  const wastegateBypassFraction = Math.min(0.88, Math.max(0, piControl));

  const minOmega = (sizing.maxTurboSpeedRpm * 0.14 * 2 * Math.PI) / 60;
  const maxOmega = (sizing.maxTurboSpeedRpm * 1.18 * 2 * Math.PI) / 60;
  const omega = Math.max(minOmega, state.turboOmegaRadS);
  const speedFrac = omega / ((sizing.maxTurboSpeedRpm * 2 * Math.PI) / 60);

  // Compressor capable pressure ratio at current rotor speed
  const gammaExp = (PHYSICS.GAMMA_AIR_COLD - 1) / PHYSICS.GAMMA_AIR_COLD;
  const headAvailable = 0.60 * Math.pow(Math.max(0, (speedFrac - 0.16) / 0.90), 2);
  const compressorCapablePr = Math.min(
    sizing.maxPressureRatio,
    Math.pow(1 + headAvailable, 1 / gammaExp),
  );

  const currentPr = Math.max(1.0, state.intakePressurePa / p0);
  const compPt = evaluateCompressorMapPoint(
    config,
    geometry,
    engineAirMassFlowKgS,
    currentPr,
    ambient,
    (omega * 60) / (2 * Math.PI),
  );

  // Sequential turbocharger secondary stage dynamics (changeover valve opens as activeUnits 1 -> 2)
  const isSequential = config.aspiration === 'sequential_turbo';
  const stageBlend = isSequential ? Math.min(1, Math.max(0, compPt.activeUnits - 1)) : 0;
  const prevSecondaryOmega = isSequential
    ? Math.max(minOmega, state.secondaryTurboOmegaRadS ?? minOmega)
    : undefined;

  let effectiveCapablePr = compressorCapablePr;
  let nextSecondaryOmega: number | undefined = prevSecondaryOmega;

  if (isSequential && prevSecondaryOmega !== undefined && stageBlend > 0.02) {
    const secSpeedFrac = prevSecondaryOmega / ((sizing.maxTurboSpeedRpm * 2 * Math.PI) / 60);
    const secHead = 0.60 * Math.pow(Math.max(0, (secSpeedFrac - 0.16) / 0.90), 2);
    const secCapablePr = Math.min(
      sizing.maxPressureRatio,
      Math.pow(1 + secHead, 1 / gammaExp),
    );
    // While secondary compressor catches up during changeover, opening the secondary scroll
    // momentarily dips net manifold delivery before dual-stage airflow takes over cleanly.
    const speedLagDeficit = Math.max(0, 1 - prevSecondaryOmega / Math.max(minOmega, omega));
    const changeoverDipFactor = 1 - 0.14 * stageBlend * speedLagDeficit;
    const blendedPr =
      compressorCapablePr * (1 - 0.35 * stageBlend) + secCapablePr * (0.35 * stageBlend);
    effectiveCapablePr = Math.max(1.0, blendedPr * changeoverDipFactor);
  }
  const compressorDeliveryPressurePa = p0 * effectiveCapablePr;

  // Compressor shaft load torque per active unit against actual/delivery pressure ratio
  const flowPerUnit = Math.max(0.01, compPt.correctedMassFlowKgS);
  const loadPr = Math.max(1.0, 0.5 * currentPr + 0.5 * effectiveCapablePr);
  const compPowerPerUnitW =
    flowPerUnit *
    PHYSICS.CP_AIR_J_KG_K *
    t0 *
    (Math.pow(loadPr, gammaExp) - 1) /
    Math.max(0.42, compPt.isentropicEfficiency);
  const compTorqueNm = compPowerPerUnitW / Math.max(100, omega);

  // Downstream aftertreatment backpressure (DPF + SCR) scaled by exhaustRestrictionFactor
  const refTotalFlowKgS = Math.max(0.08, sizing.designMassFlowPerUnitKgS * sizing.activeUnitsMax);
  const exhFlowRatio = Math.min(2.2, Math.max(0, exhaustMassFlowKgS) / refTotalFlowKgS);
  const aftertreatmentDropPa =
    (4_000 + 16_000 * Math.pow(exhFlowRatio, 1.8)) * config.exhaustRestrictionFactor;
  const pDownPa = p0 + aftertreatmentDropPa;

  // Physical Stodola turbine nozzle expansion ratio:
  // Exhaust volumetric enthalpy flow (m_dot * sqrt(T_exh)) forced through the turbine nozzle
  // immediately builds pre-turbine pressure above pDownPa during tip-in even before boost rises!
  // Exact mass-conserving split: primary receives 1/activeUnits, secondary receives (activeUnits-1)/activeUnits.
  const totalTurbineFlowKgS = Math.max(0.01, exhaustMassFlowKgS) * (1 - wastegateBypassFraction);
  const turbineFlowPerUnitKgS = totalTurbineFlowKgS / Math.max(1, compPt.activeUnits);

  const normalizedNozzleFlow =
    (turbineFlowPerUnitKgS / Math.max(0.05, sizing.designMassFlowPerUnitKgS)) *
    Math.sqrt(Math.max(300, exhaustTempK) / 800);

  // VGT closes nozzle vanes via PI boost deficit (shrinking effective A_nozzle -> rapid spool & backpressure spike
  // without steady-state droop); sequential turbo routes all exhaust through one small primary scroll at low flow.
  const vgtAreaFactor =
    config.aspiration === 'vgt_turbo'
      ? Math.max(0.54, 1 - Math.max(0, -piControl) * 0.52)
      : isSequential && compPt.activeUnits < 1.3
        ? 0.70
        : config.aspiration === 'twin_turbo'
          ? 0.86
          : 1.0;

  // Heavy-duty turbine housing A/R builds pre-turbine pressure delta above downstream aftertreatment pressure.
  // Raising exhaustRestrictionFactor raises pDownPa -> reduces PR = pPreTurb / pDownPa -> slower spool!
  const nozzleDeltaPPa =
    p0 * 2.45 * Math.pow(normalizedNozzleFlow / vgtAreaFactor, 1.65);
  const pStodolaTargetPa = Math.min(pDownPa * 4.2, pDownPa + nozzleDeltaPPa);

  const prevExhPa =
    state.dynamicExhaustPressurePa !== undefined &&
    Number.isFinite(state.dynamicExhaustPressurePa)
      ? state.dynamicExhaustPressurePa
      : Math.max(pDownPa, exhaustPressurePa);
  const alphaExh = 1 - Math.exp(-dt / 0.045);
  const nextDynamicExhaustPressurePa = Math.max(
    pDownPa,
    Math.min(pDownPa * 4.2, prevExhPa + (pStodolaTargetPa - prevExhPa) * alphaExh),
  );

  const turbineExpansionRatio = Math.min(
    4.2,
    Math.max(1.02, nextDynamicExhaustPressurePa / pDownPa),
  );

  const gammaExhExp = 0.242;
  const turbineIsentropicEff = config.aspiration === 'vgt_turbo' ? 0.72 : 0.74;
  const turbinePowerPerUnitW =
    turbineFlowPerUnitKgS *
    PHYSICS.CP_EXHAUST_J_KG_K *
    Math.max(320, exhaustTempK) *
    turbineIsentropicEff *
    (1 - Math.pow(turbineExpansionRatio, -gammaExhExp));

  const turbineTorqueNm = turbinePowerPerUnitW / Math.max(100, omega);
  const mechEffTurbo = 0.96;
  // Hydrodynamic floating-ring journal bearing viscous drag (~500-900 W at 100 000 rpm)
  const bearingDragNm = 8e-6 * omega;

  // Dynamic shaft inertia equation: J_tc * d(omega_tc)/dt = eta_m * M_t - M_c - M_bearing
  // Larger wheels have higher J_tc (~D^4), giving naturally slower spool than smaller / VGT / twin wheels!
  const netTorqueNm = mechEffTurbo * turbineTorqueNm - compTorqueNm - bearingDragNm;
  const dOmega = (netTorqueNm / sizing.rotorInertiaKgM2) * dt;
  const nextOmega = Math.min(maxOmega, Math.max(minOmega, omega + dOmega));

  // Integrate secondary rotor speed for sequential_turbo using exact complementary exhaust share
  if (isSequential && prevSecondaryOmega !== undefined) {
    if (stageBlend > 0.02) {
      const secFlowKgS =
        totalTurbineFlowKgS * (stageBlend / Math.max(1, compPt.activeUnits));
      const secTurbPowerW =
        secFlowKgS *
        PHYSICS.CP_EXHAUST_J_KG_K *
        Math.max(320, exhaustTempK) *
        turbineIsentropicEff *
        (1 - Math.pow(turbineExpansionRatio, -gammaExhExp));
      const secTurbTorqueNm = secTurbPowerW / Math.max(100, prevSecondaryOmega);
      const secSpeedFrac = prevSecondaryOmega / ((sizing.maxTurboSpeedRpm * 2 * Math.PI) / 60);
      const secHead = 0.60 * Math.pow(Math.max(0, (secSpeedFrac - 0.16) / 0.90), 2);
      const secPr = Math.min(sizing.maxPressureRatio, Math.pow(1 + secHead, 1 / gammaExp));
      const secCompPowerW =
        flowPerUnit *
        stageBlend *
        PHYSICS.CP_AIR_J_KG_K *
        t0 *
        (Math.pow(Math.max(1.0, 0.5 * currentPr + 0.5 * secPr), gammaExp) - 1) /
        Math.max(0.42, compPt.isentropicEfficiency);
      const secCompTorqueNm = secCompPowerW / Math.max(100, prevSecondaryOmega);
      const secBearingNm = 8e-6 * prevSecondaryOmega;
      const secNetTorqueNm = mechEffTurbo * secTurbTorqueNm - secCompTorqueNm - secBearingNm;
      nextSecondaryOmega = Math.min(
        maxOmega,
        Math.max(minOmega, prevSecondaryOmega + (secNetTorqueNm / sizing.rotorInertiaKgM2) * dt),
      );
    } else {
      // Secondary valve closed: rotor coasts down smoothly toward idle speed
      const coastAlpha = 1 - Math.exp(-dt / 1.4);
      nextSecondaryOmega = prevSecondaryOmega + (minOmega - prevSecondaryOmega) * coastAlpha;
    }
  }

  // Intake plenum filling-and-emptying dynamics
  const plenumTauS = Math.max(
    0.045,
    (sizing.plenumVolumeM3 * state.intakePressurePa) /
      Math.max(
        1500,
        PHYSICS.R_AIR_J_KG_K *
          Math.max(250, intakeTempK) *
          Math.max(0.05, engineAirMassFlowKgS),
      ),
  );
  const alphaPlenum = 1 - Math.exp(-dt / Math.min(0.45, plenumTauS));
  const nextIntakePressurePa = Math.max(
    p0 * 0.92,
    Math.min(
      p0 * sizing.maxPressureRatio,
      state.intakePressurePa + (compressorDeliveryPressurePa - state.intakePressurePa) * alphaPlenum,
    ),
  );

  return {
    turboOmegaRadS: nextOmega,
    intakePressurePa: nextIntakePressurePa,
    wastegateBypassFraction,
    piIntegral,
    secondaryTurboOmegaRadS: nextSecondaryOmega,
    dynamicExhaustPressurePa: nextDynamicExhaustPressurePa,
  };
}
