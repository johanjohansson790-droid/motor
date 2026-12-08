/**
 * Engine Works — Phase 4 Cumulative Component Wear, Fatigue & Durability Physics Model
 *
 * Strictly pure SI units internally (s, m, Pa, K, N, m/s, s^-1) with zero React/DOM,
 * zero Math.random(), and zero Date.now() calls.
 *
 * Scientific Transparency:
 * Deterministic Palmgren-Miner linear cumulative fatigue + Arrhenius thermal creep B10
 * equivalent model calibrated to heavy-duty OEM life envelopes (12,000–25,000 h at rated
 * continuous load for stock Euro 6 diesel/LNG engines). This is a pure downstream observer
 * of OperatingPointResult + ThermalNodesState — it NEVER alters torque, power, or First-Law
 * energy balance, and is NOT 3D FEA or stochastic Weibull reliability modeling.
 */

import { getEffectiveFuelProperties } from '../combustion/fuelModel';
import {
  BLOCK_MATERIALS,
  CAM_PROFILES,
  HEAD_MATERIALS,
  LAYOUT_SPECS,
  PISTON_MATERIALS,
} from '../constants';
import type {
  EngineConfig,
  GeometrySummary,
  OperatingPointResult,
  ThermalNodesState,
} from '../types';
import type {
  ComponentDamageRates,
  ComponentFailureEvent,
  ComponentWearDelta,
  ComponentWearState,
  DurabilityHealthStatus,
  FailureRootCauseId,
  WearComponentId,
} from './durabilityTypes';

export const MAX_B10_LIFE_HOURS = 200_000;
export const MAX_B10_LIFE_S = MAX_B10_LIFE_HOURS * 3600;
export const MAX_FAILURE_EVENTS = 50;

export const ALL_WEAR_COMPONENTS: readonly WearComponentId[] = [
  'bearings',
  'pistons',
  'headGasket',
  'turbo',
  'valvetrain',
] as const;

const VALID_COMPONENT_SET = new Set<string>(ALL_WEAR_COMPONENTS);

function clamp01(value: unknown): number {
  if (typeof value !== 'number' || !Number.isFinite(value)) return 0;
  return Math.min(1, Math.max(0, value));
}

function clampNonNeg(value: unknown): number {
  if (typeof value !== 'number' || !Number.isFinite(value)) return 0;
  return Math.max(0, value);
}

export function deriveDurabilityStatus(maxRatio: number): DurabilityHealthStatus {
  if (maxRatio >= 1.0) return 'failed';
  if (maxRatio >= 0.80) return 'critical';
  if (maxRatio >= 0.45) return 'worn';
  return 'healthy';
}

export function getComponentRatio(
  state: Pick<
    ComponentWearState,
    | 'bearingFatigueRatio'
    | 'pistonThermalFatigueRatio'
    | 'headGasketStressRatio'
    | 'turboOverspeedDamageRatio'
    | 'valvetrainOverspeedRatio'
  >,
  component: WearComponentId,
): number {
  switch (component) {
    case 'bearings':
      return state.bearingFatigueRatio;
    case 'pistons':
      return state.pistonThermalFatigueRatio;
    case 'headGasket':
      return state.headGasketStressRatio;
    case 'turbo':
      return state.turboOverspeedDamageRatio;
    case 'valvetrain':
      return state.valvetrainOverspeedRatio;
  }
}

export function findLimitingComponent(
  values: Record<WearComponentId, number>,
  excludeTurbo = false,
): WearComponentId {
  let best: WearComponentId = 'bearings';
  let bestVal = -1;
  for (const comp of ALL_WEAR_COMPONENTS) {
    if (excludeTurbo && comp === 'turbo') continue;
    const v = values[comp];
    if (v > bestVal) {
      bestVal = v;
      best = comp;
    }
  }
  return best;
}

/** Creates a brand-new, zero-wear engine durability state. */
export function createFreshWearState(): ComponentWearState {
  return {
    bearingFatigueRatio: 0,
    pistonThermalFatigueRatio: 0,
    headGasketStressRatio: 0,
    turboOverspeedDamageRatio: 0,
    valvetrainOverspeedRatio: 0,
    operatingTimeS: 0,
    accumulatedDistanceM: 0,
    operatingHours: 0,
    accumulatedDistanceKm: 0,
    lifetimeOperatingTimeS: 0,
    lifetimeDistanceM: 0,
    overhaulCount: 0,
    projectedB10LifeHours: null,
    limitingComponent: 'bearings',
    overallHealthRatio: 1,
    status: 'healthy',
    hasFailed: false,
    failureEvents: [],
  };
}

function isValidFailureEvent(item: unknown): item is ComponentFailureEvent {
  if (!item || typeof item !== 'object') return false;
  const ev = item as Partial<ComponentFailureEvent>;
  return (
    typeof ev.id === 'string' &&
    typeof ev.component === 'string' &&
    VALID_COMPONENT_SET.has(ev.component) &&
    typeof ev.rootCause === 'string' &&
    typeof ev.occurredAtOperatingTimeS === 'number' &&
    Number.isFinite(ev.occurredAtOperatingTimeS) &&
    ev.snapshot !== undefined &&
    typeof ev.snapshot === 'object'
  );
}

/**
 * Sanitizes a raw or legacy Phase 1–3 partial wear state into a complete, finite,
 * bounds-clamped Phase 4 ComponentWearState. Backwards-compatible with 5-field objects.
 */
export function sanitizeWearState(
  raw: Partial<ComponentWearState> | undefined,
): ComponentWearState {
  if (!raw || typeof raw !== 'object') {
    return createFreshWearState();
  }

  const bearingFatigueRatio = clamp01(raw.bearingFatigueRatio);
  const pistonThermalFatigueRatio = clamp01(raw.pistonThermalFatigueRatio);
  const headGasketStressRatio = clamp01(raw.headGasketStressRatio);
  const turboOverspeedDamageRatio = clamp01(raw.turboOverspeedDamageRatio);
  const valvetrainOverspeedRatio = clamp01(raw.valvetrainOverspeedRatio);

  const operatingTimeS =
    typeof raw.operatingTimeS === 'number' && Number.isFinite(raw.operatingTimeS)
      ? Math.max(0, raw.operatingTimeS)
      : typeof raw.operatingHours === 'number' && Number.isFinite(raw.operatingHours)
        ? Math.max(0, raw.operatingHours * 3600)
        : 0;

  const accumulatedDistanceM =
    typeof raw.accumulatedDistanceM === 'number' && Number.isFinite(raw.accumulatedDistanceM)
      ? Math.max(0, raw.accumulatedDistanceM)
      : typeof raw.accumulatedDistanceKm === 'number' && Number.isFinite(raw.accumulatedDistanceKm)
        ? Math.max(0, raw.accumulatedDistanceKm * 1000)
        : 0;

  const lifetimeOperatingTimeS = Math.max(
    operatingTimeS,
    clampNonNeg(raw.lifetimeOperatingTimeS),
  );
  const lifetimeDistanceM = Math.max(
    accumulatedDistanceM,
    clampNonNeg(raw.lifetimeDistanceM),
  );

  const overhaulCount =
    typeof raw.overhaulCount === 'number' && Number.isFinite(raw.overhaulCount)
      ? Math.max(0, Math.floor(raw.overhaulCount))
      : 0;

  const projectedB10LifeHours =
    typeof raw.projectedB10LifeHours === 'number' &&
    Number.isFinite(raw.projectedB10LifeHours) &&
    raw.projectedB10LifeHours > 0
      ? Math.min(MAX_B10_LIFE_HOURS, raw.projectedB10LifeHours)
      : null;

  const ratioMap: Record<WearComponentId, number> = {
    bearings: bearingFatigueRatio,
    pistons: pistonThermalFatigueRatio,
    headGasket: headGasketStressRatio,
    turbo: turboOverspeedDamageRatio,
    valvetrain: valvetrainOverspeedRatio,
  };

  const maxRatio = Math.max(
    bearingFatigueRatio,
    pistonThermalFatigueRatio,
    headGasketStressRatio,
    turboOverspeedDamageRatio,
    valvetrainOverspeedRatio,
  );

  const limitingComponent: WearComponentId =
    maxRatio > 0
      ? findLimitingComponent(ratioMap, false)
      : typeof raw.limitingComponent === 'string' && VALID_COMPONENT_SET.has(raw.limitingComponent)
        ? (raw.limitingComponent as WearComponentId)
        : 'bearings';

  const rawEvents = Array.isArray(raw.failureEvents) ? raw.failureEvents : [];
  const failureEvents = rawEvents
    .filter(isValidFailureEvent)
    .slice(-MAX_FAILURE_EVENTS);

  return {
    bearingFatigueRatio,
    pistonThermalFatigueRatio,
    headGasketStressRatio,
    turboOverspeedDamageRatio,
    valvetrainOverspeedRatio,
    operatingTimeS,
    accumulatedDistanceM,
    operatingHours: operatingTimeS / 3600,
    accumulatedDistanceKm: accumulatedDistanceM / 1000,
    lifetimeOperatingTimeS,
    lifetimeDistanceM,
    overhaulCount,
    projectedB10LifeHours,
    limitingComponent,
    overallHealthRatio: clamp01(1 - maxRatio),
    status: deriveDurabilityStatus(maxRatio),
    hasFailed: maxRatio >= 1.0,
    failureEvents,
  };
}

/** Detailed internal rate breakdown including per-component deterministic root causes. */
export interface DetailedDamageEvaluation {
  rates: ComponentDamageRates;
  rateByComponent: Record<WearComponentId, number>;
  causeByComponent: Record<WearComponentId, FailureRootCauseId>;
}

/**
 * Evaluates instantaneous deterministic Palmgren-Miner / Arrhenius damage rates [s^-1]
 * and per-component physical root causes across all 5 engine subsystems.
 */
export function evaluateDetailedDamageRates(
  config: EngineConfig,
  geometry: GeometrySummary,
  op: OperatingPointResult,
  thermal: ThermalNodesState,
): DetailedDamageEvaluation {
  const rpm = Number.isFinite(op.rpm) ? Math.max(0, op.rpm) : 0;
  const isNA = config.aspiration === 'naturally_aspirated';

  if (rpm < 10) {
    const zeroMap: Record<WearComponentId, number> = {
      bearings: 0,
      pistons: 0,
      headGasket: 0,
      turbo: 0,
      valvetrain: 0,
    };
    const zeroCauses: Record<WearComponentId, FailureRootCauseId> = {
      bearings: 'cumulative_fatigue_eol',
      pistons: 'cumulative_fatigue_eol',
      headGasket: 'cumulative_fatigue_eol',
      turbo: 'cumulative_fatigue_eol',
      valvetrain: 'cumulative_fatigue_eol',
    };
    return {
      rates: {
        bearingRatePerS: 0,
        pistonRatePerS: 0,
        headGasketRatePerS: 0,
        turboRatePerS: 0,
        valvetrainRatePerS: 0,
        limitingComponent: 'bearings',
        instantB10LifeS: null,
        instantB10LifeHours: null,
        dominantCause: 'cumulative_fatigue_eol',
      },
      rateByComponent: zeroMap,
      causeByComponent: zeroCauses,
    };
  }

  const blockMat = BLOCK_MATERIALS[config.blockMaterial];
  const headMat = HEAD_MATERIALS[config.headMaterial];
  const pistonMat = PISTON_MATERIALS[config.pistonMaterial];
  const camSpec = CAM_PROFILES[config.camProfile];
  const layoutSpec = LAYOUT_SPECS[config.layout];
  const fuel = getEffectiveFuelProperties(config);
  const isSI = fuel.cycleType === 'spark_ignition';

  // Shared kinematic & lubrication film factors
  const fCyc = Math.max(0.5, rpm / 120); // firing cycle frequency [Hz]
  const fInertLim = 145_000 * Math.pow(config.boreM / 0.131, 2); // matches cycleModel.ts
  const rInert = Math.max(0, op.peakReciprocatingForceN) / Math.max(1, fInertLim);
  const pMax = Math.max(0, op.peakCylinderPressurePa);
  const nRated = Math.max(1, config.governedPeakPowerRpm);
  const knockIndex = Math.max(0, Number.isFinite(op.knockIndex) ? op.knockIndex : 0);

  // Required hydrodynamic oil supply pressure [Pa]
  const pOilMin =
    1.2e5 +
    1.4e5 * Math.min(1.3, rpm / nRated) +
    0.6e5 * (pMax / 220e5);
  const pOil = Math.max(0, Number.isFinite(thermal.oilPressurePa) ? thermal.oilPressurePa : pOilMin);
  const deltaP = Math.max(0, (pOilMin - pOil) / Math.max(1, pOilMin));
  const fOilP = 1 + 80 * Math.pow(deltaP, 2.2);

  // Hot-oil viscosity thinning above 120 C (393.15 K)
  const oilTempK = Number.isFinite(thermal.oilTempK) ? thermal.oilTempK : 363.15;
  const fHotOil = Math.exp(Math.max(0, oilTempK - 393.15) / 14.0);

  // Cold-oil gallery starvation excess (baseline warm = 1.0, onset > 1.12 below ~45 C)
  const oilVisc = Number.isFinite(thermal.oilViscosityFmepFactor)
    ? thermal.oilViscosityFmepFactor
    : 1.0;
  const cCold = Math.max(0, oilVisc - 1.12);

  // ---------------------------------------------------------------------------
  // Subsystem 1 — Main & Connecting-Rod Bearings
  // ---------------------------------------------------------------------------
  const kLube =
    config.lubricationSystem === 'standard'
      ? 0.96
      : config.lubricationSystem === 'high_pressure_hd'
        ? 1.04
        : 1.0;
  // V-bank engines share each crankpin journal across two side-by-side con-rods (+6% bearing load factor)
  const kVSharedJournal = layoutSpec.banks === 2 && config.layout !== 'BOXER' ? 1.06 : 1.0;
  const pBearingLim = Math.min(blockMat.maxCylinderPressurePa, 255e5) * kLube;
  const rBearingPcp = pMax / Math.max(1, pBearingLim);
  const rBearing = Math.sqrt(
    rBearingPcp * rBearingPcp + Math.pow(0.65 * rInert, 2),
  );
  const bearingOverloadBoost = 1 + 65 * Math.pow(Math.max(0, rBearing - 1), 2.2);
  const sBearing = Math.pow(rBearing, 3.33) * bearingOverloadBoost;
  const fColdBearing =
    1 + 55 * Math.pow(cCold, 1.8) * Math.pow(Math.max(0.15, rBearing), 2.0);
  const fKnockBearing = 1 + 140 * Math.pow(Math.max(0, knockIndex - 0.95), 2.5);
  const bearingRatePerS =
    (fCyc / 5.2e8) * sBearing * kVSharedJournal * fOilP * fHotOil * fColdBearing * fKnockBearing;

  let bearingCause: FailureRootCauseId = 'cumulative_fatigue_eol';
  {
    const factors: Array<{ score: number; cause: FailureRootCauseId }> = [
      { score: fKnockBearing, cause: 'si_detonation' },
      { score: fOilP, cause: 'oil_pressure_starvation' },
      { score: fHotOil, cause: 'oil_overheat_thinning' },
      { score: fColdBearing, cause: 'cold_oil_high_load' },
      {
        score: bearingOverloadBoost,
        cause: 0.65 * rInert > rBearingPcp ? 'conrod_inertia_overload' : 'bearing_pcp_overload',
      },
    ];
    let topScore = 1.5;
    for (const f of factors) {
      if (f.score > topScore) {
        topScore = f.score;
        bearingCause = f.cause;
      }
    }
    if (bearingCause === 'cumulative_fatigue_eol' && rBearing > 1.0) {
      bearingCause =
        0.65 * rInert > rBearingPcp ? 'conrod_inertia_overload' : 'bearing_pcp_overload';
    }
  }

  // ---------------------------------------------------------------------------
  // Subsystem 2 — Pistons & Compression Rings
  // ---------------------------------------------------------------------------
  // Bulk crown creep ceiling aligned with calibrated ~255-275 C HD-13 piston equilibrium:
  // forged_steel ~345 C (618.15 K), forged_aluminum ~280 C (553.15 K)
  const tPistonMax = config.pistonMaterial === 'forged_steel' ? 618.15 : 553.15;
  const rPistPcp = pMax / Math.max(1, pistonMat.maxCylinderPressurePa);
  const rSp = Math.max(0, op.meanPistonSpeedMs) / Math.max(0.1, pistonMat.maxMeanPistonSpeedMs);
  const pistPcpOver = 55 * Math.pow(Math.max(0, rPistPcp - 1), 2.3);
  const pistSpOver = 65 * Math.pow(Math.max(0, rSp - 1), 2.4);
  const sPist =
    0.55 * Math.pow(rPistPcp, 3.5) +
    0.45 * Math.pow(rSp, 3.2) +
    pistPcpOver +
    pistSpOver;
  // Shorter con-rod (higher lambda = R/L) increases piston skirt lateral side-thrust wear
  const rodLambda = Number.isFinite(geometry.rodRatioLambda) ? geometry.rodRatioLambda : 0.295;
  const fSkirtThrust = Math.max(0.85, Math.min(1.25, 1 + 1.2 * (rodLambda - 0.295)));
  const fColdRing = 1 + 30 * Math.pow(cCold, 1.6) * Math.pow(Math.max(0.2, rSp), 1.5);
  const dPistMech = (fCyc / 4.2e8) * sPist * fSkirtThrust * fColdRing * Math.sqrt(fHotOil);

  const tPiston = Number.isFinite(thermal.pistonTempK) ? thermal.pistonTempK : 420;
  const dPistTherm =
    2.8e-7 * Math.exp(26_000 * (1 / tPistonMax - 1 / Math.max(220, tPiston)));
  const dPistKnock =
    knockIndex > 0.90 ? (fCyc / 4.5e4) * Math.pow(knockIndex - 0.90, 3.8) : 0;
  const pistonRatePerS = dPistMech + dPistTherm + dPistKnock;

  let pistonCause: FailureRootCauseId = 'cumulative_fatigue_eol';
  if (dPistKnock > 0 && dPistKnock >= dPistTherm && dPistKnock >= dPistMech) {
    pistonCause = 'si_detonation';
  } else if (tPiston >= tPistonMax - 20 && dPistTherm >= dPistMech) {
    pistonCause = 'piston_thermal_fatigue';
  } else if (rSp > 1.0 && pistSpOver >= pistPcpOver) {
    pistonCause = 'piston_speed_scuffing';
  } else if (rPistPcp > 1.0) {
    pistonCause = 'bearing_pcp_overload';
  } else if (fColdRing > 2.0 && dPistMech >= dPistTherm) {
    pistonCause = 'cold_oil_high_load';
  }

  // ---------------------------------------------------------------------------
  // Subsystem 3 — Head Gasket & Head Bolts
  // ---------------------------------------------------------------------------
  const pClamp = Math.min(blockMat.maxCylinderPressurePa, headMat.maxCylinderPressurePa);
  const rHg = pMax / Math.max(1, pClamp);
  const isBimetallic =
    (config.blockMaterial === 'aluminum') !== (config.headMaterial === 'aluminum');
  const kBi = isBimetallic ? 1.25 : 1.0;
  const sHg = Math.pow(rHg, 4.2) * (1 + 95 * Math.pow(Math.max(0, rHg - 1), 2.3));
  const fKnockHg = 1 + 60 * Math.pow(Math.max(0, knockIndex - 1.0), 2.2);
  const dHgMech = (fCyc / 4.0e8) * kBi * sHg * fKnockHg;

  const kWarp =
    config.headMaterial === 'aluminum'
      ? 1.8
      : config.headMaterial === 'cgi'
        ? 0.85
        : 1.0;
  const coolantTempK = Number.isFinite(thermal.coolantTempK) ? thermal.coolantTempK : 358.15;
  const headTempK = Number.isFinite(thermal.headTempK) ? thermal.headTempK : 370;
  const blockTempK = Number.isFinite(thermal.blockTempK) ? thermal.blockTempK : 362;
  const dTCool = Math.max(0, coolantTempK - 375.15);
  const dTGrad = Math.max(0, headTempK - blockTempK - 35);
  const dHgOverheat =
    kWarp *
    (2.2e-6 * Math.pow(dTCool / 13.0, 3.2) + 5.0e-7 * Math.pow(dTGrad / 25.0, 2.5));
  const headGasketRatePerS = dHgMech + dHgOverheat;

  let headGasketCause: FailureRootCauseId = 'cumulative_fatigue_eol';
  if (dHgOverheat > dHgMech && dHgOverheat > 1e-7) {
    headGasketCause = 'coolant_overheat_warp';
  } else if (fKnockHg > 2.0 && rHg <= 1.05) {
    headGasketCause = 'si_detonation';
  } else if (rHg > 1.0) {
    headGasketCause = 'head_gasket_pcp_blowout';
  }

  // ---------------------------------------------------------------------------
  // Subsystem 4 — Turbocharger Bearings, Shaft & Wheel
  // ---------------------------------------------------------------------------
  let turboRatePerS = 0;
  let turboCause: FailureRootCauseId = 'cumulative_fatigue_eol';
  if (!isNA) {
    const maxTcRpm = Math.max(1, op.compressor.maxTurboSpeedRpm);
    const rTc = Math.max(0, op.compressor.turboSpeedRpm) / maxTcRpm;
    const sTc = Math.pow(rTc, 5.5) * (1 + 12_000 * Math.pow(Math.max(0, rTc - 1), 1.9));
    const fTcCold =
      1 + 75 * Math.pow(cCold, 1.8) * Math.pow(Math.max(0, rTc - 0.30), 2.0);
    const fTcLube = fOilP * fHotOil * fTcCold;
    const dTcMech = 2.2e-8 * sTc * fTcLube;

    const turboHousingTempK = Number.isFinite(thermal.turboHousingTempK)
      ? thermal.turboHousingTempK
      : 700;
    const exhaustTempK = Number.isFinite(op.exhaustTempK) ? op.exhaustTempK : 750;
    const tTurbEff = 0.65 * exhaustTempK + 0.35 * turboHousingTempK;
    const tTurbLim = isSI
      ? 1223.15
      : config.aspiration === 'vgt_turbo'
        ? 1033.15
        : 1073.15;
    const dTcEgt =
      1.8e-6 * Math.exp(18_000 * (1 / tTurbLim - 1 / Math.max(250, tTurbEff)));

    const dTcSurge = op.compressor.isSurge
      ? 2.0e-4 * Math.pow(Math.max(0.2, op.compressor.pressureRatio - 1.2), 1.6)
      : 0;

    turboRatePerS = dTcMech + dTcEgt + dTcSurge;

    if (dTcSurge > 0 && dTcSurge >= dTcMech && dTcSurge >= dTcEgt) {
      turboCause = 'compressor_surge';
    } else if (rTc > 1.0 && dTcMech >= dTcEgt) {
      turboCause = 'turbo_overspeed';
    } else if (dTcEgt >= dTcMech && tTurbEff >= tTurbLim - 30) {
      turboCause = 'turbo_egt_overheat';
    } else if (fTcCold > 1.8 && fTcCold >= fOilP && fTcCold >= fHotOil) {
      turboCause = 'turbo_cold_oil_starvation';
    } else if (fOilP > 1.8 && fOilP >= fHotOil) {
      turboCause = 'oil_pressure_starvation';
    } else if (fHotOil > 1.8) {
      turboCause = 'oil_overheat_thinning';
    }
  }

  // ---------------------------------------------------------------------------
  // Subsystem 5 — Valvetrain & Bottom-End Overspeed
  // ---------------------------------------------------------------------------
  const kCam = camSpec.valvetrainFrictionBar / 0.11;
  const fColdVt =
    1 + 25 * Math.pow(cCold, 1.5) * Math.pow(Math.max(0.15, rpm / nRated), 1.5);
  const dVtNorm =
    (fCyc / 9.5e8) *
    kCam *
    (0.45 + 0.55 * Math.pow(rInert, 3.5)) *
    fOilP *
    fHotOil *
    fColdVt;
  const oRpm = Math.max(0, rpm / Math.max(1, config.redlineRpm) - 1);
  const dVtOver =
    oRpm > 0
      ? 4.5 * Math.pow(oRpm, 3.0) * (1 + 2.0 * Math.max(0, rInert - 0.85))
      : 0;
  const valvetrainRatePerS = dVtNorm + dVtOver;

  let valvetrainCause: FailureRootCauseId = 'cumulative_fatigue_eol';
  if (dVtOver > 0 && dVtOver >= dVtNorm) {
    valvetrainCause = 'valvetrain_rpm_overspeed';
  } else if (rInert > 1.0) {
    valvetrainCause = 'conrod_inertia_overload';
  } else if (fOilP > 1.8 && fOilP >= fHotOil && fOilP >= fColdVt) {
    valvetrainCause = 'oil_pressure_starvation';
  } else if (fHotOil > 1.8 && fHotOil >= fColdVt) {
    valvetrainCause = 'oil_overheat_thinning';
  } else if (fColdVt > 1.8) {
    valvetrainCause = 'cold_oil_high_load';
  }

  const rateByComponent: Record<WearComponentId, number> = {
    bearings: clampNonNeg(bearingRatePerS),
    pistons: clampNonNeg(pistonRatePerS),
    headGasket: clampNonNeg(headGasketRatePerS),
    turbo: isNA ? 0 : clampNonNeg(turboRatePerS),
    valvetrain: clampNonNeg(valvetrainRatePerS),
  };

  const causeByComponent: Record<WearComponentId, FailureRootCauseId> = {
    bearings: bearingCause,
    pistons: pistonCause,
    headGasket: headGasketCause,
    turbo: turboCause,
    valvetrain: valvetrainCause,
  };

  const limitingComponent = findLimitingComponent(rateByComponent, isNA);
  const maxRate = rateByComponent[limitingComponent];
  const instantB10LifeS =
    maxRate > 0 ? Math.min(MAX_B10_LIFE_S, 1 / maxRate) : MAX_B10_LIFE_S;

  return {
    rates: {
      bearingRatePerS: rateByComponent.bearings,
      pistonRatePerS: rateByComponent.pistons,
      headGasketRatePerS: rateByComponent.headGasket,
      turboRatePerS: rateByComponent.turbo,
      valvetrainRatePerS: rateByComponent.valvetrain,
      limitingComponent,
      instantB10LifeS,
      instantB10LifeHours: instantB10LifeS / 3600,
      dominantCause: causeByComponent[limitingComponent],
    },
    rateByComponent,
    causeByComponent,
  };
}

/**
 * Evaluates instantaneous deterministic Palmgren-Miner / Arrhenius damage rates [s^-1]
 * across all 5 subsystems at a single engine operating point + thermal state.
 */
export function evaluateInstantDamageRates(
  config: EngineConfig,
  geometry: GeometrySummary,
  op: OperatingPointResult,
  thermal: ThermalNodesState,
): ComponentDamageRates {
  return evaluateDetailedDamageRates(config, geometry, op, thermal).rates;
}

/** Builds a deterministic SI telemetry snapshot for a component failure event. */
export function buildFailureSnapshot(
  config: EngineConfig,
  op: OperatingPointResult,
  thermal: ThermalNodesState,
): ComponentFailureEvent['snapshot'] {
  const pcpLimitPa = Math.min(
    BLOCK_MATERIALS[config.blockMaterial].maxCylinderPressurePa,
    HEAD_MATERIALS[config.headMaterial].maxCylinderPressurePa,
    PISTON_MATERIALS[config.pistonMaterial].maxCylinderPressurePa,
  );
  const turboSpeedRatio =
    config.aspiration !== 'naturally_aspirated' && op.compressor.maxTurboSpeedRpm > 0
      ? op.compressor.turboSpeedRpm / op.compressor.maxTurboSpeedRpm
      : 0;

  return {
    rpm: op.rpm,
    redlineRpm: config.redlineRpm,
    peakCylinderPressurePa: op.peakCylinderPressurePa,
    pcpLimitPa,
    meanPistonSpeedMs: op.meanPistonSpeedMs,
    pistonTempK: thermal.pistonTempK,
    headTempK: thermal.headTempK,
    coolantTempK: thermal.coolantTempK,
    oilTempK: thermal.oilTempK,
    oilPressurePa: thermal.oilPressurePa,
    oilViscosityFmepFactor: thermal.oilViscosityFmepFactor,
    exhaustTempK: op.exhaustTempK,
    turboHousingTempK: thermal.turboHousingTempK,
    turboSpeedRatio,
    isCompressorSurge: op.compressor.isSurge,
    knockIndex: op.knockIndex,
  };
}

/**
 * Advances cumulative component wear deterministically over fixed timestep dtS (and
 * optional vehicle distance increment deltaDistanceM) using Palmgren-Miner integration.
 */
export function stepComponentWear(
  state: ComponentWearState,
  config: EngineConfig,
  geometry: GeometrySummary,
  op: OperatingPointResult,
  thermal: ThermalNodesState,
  dtS: number,
  deltaDistanceM = 0,
  precomputedEval?: DetailedDamageEvaluation,
): {
  next: ComponentWearState;
  rates: ComponentDamageRates;
  newFailures: ComponentFailureEvent[];
} {
  const dt = clampNonNeg(dtS);
  const distM = clampNonNeg(deltaDistanceM);
  const isNA = config.aspiration === 'naturally_aspirated';

  const evalDetail =
    precomputedEval ?? evaluateDetailedDamageRates(config, geometry, op, thermal);
  const { rates, rateByComponent, causeByComponent } = evalDetail;

  const prevRatios: Record<WearComponentId, number> = {
    bearings: clamp01(state.bearingFatigueRatio),
    pistons: clamp01(state.pistonThermalFatigueRatio),
    headGasket: clamp01(state.headGasketStressRatio),
    turbo: isNA ? 0 : clamp01(state.turboOverspeedDamageRatio),
    valvetrain: clamp01(state.valvetrainOverspeedRatio),
  };

  const nextRatios: Record<WearComponentId, number> = {
    bearings: Math.min(1, prevRatios.bearings + rateByComponent.bearings * dt),
    pistons: Math.min(1, prevRatios.pistons + rateByComponent.pistons * dt),
    headGasket: Math.min(1, prevRatios.headGasket + rateByComponent.headGasket * dt),
    turbo: isNA ? 0 : Math.min(1, prevRatios.turbo + rateByComponent.turbo * dt),
    valvetrain: Math.min(1, prevRatios.valvetrain + rateByComponent.valvetrain * dt),
  };

  const newFailures: ComponentFailureEvent[] = [];
  for (const comp of ALL_WEAR_COMPONENTS) {
    if (isNA && comp === 'turbo') continue;
    if (prevRatios[comp] < 1.0 && nextRatios[comp] >= 1.0) {
      const rate = rateByComponent[comp];
      const frac =
        rate > 0 && dt > 0
          ? Math.min(1, Math.max(0, (1 - prevRatios[comp]) / (rate * dt)))
          : 1;
      const occurredAtOperatingTimeS = state.operatingTimeS + frac * dt;
      const occurredAtDistanceM = state.accumulatedDistanceM + frac * distM;
      newFailures.push({
        id: `fail-${comp}-${state.overhaulCount}-${Math.round(occurredAtOperatingTimeS)}`,
        component: comp,
        rootCause: causeByComponent[comp],
        occurredAtOperatingTimeS,
        occurredAtOperatingHours: occurredAtOperatingTimeS / 3600,
        occurredAtDistanceM,
        occurredAtDistanceKm: occurredAtDistanceM / 1000,
        snapshot: buildFailureSnapshot(config, op, thermal),
      });
    }
  }

  const operatingTimeS = state.operatingTimeS + dt;
  const accumulatedDistanceM = state.accumulatedDistanceM + distM;
  const lifetimeOperatingTimeS = state.lifetimeOperatingTimeS + dt;
  const lifetimeDistanceM = state.lifetimeDistanceM + distM;

  const maxRatio = Math.max(
    nextRatios.bearings,
    nextRatios.pistons,
    nextRatios.headGasket,
    nextRatios.turbo,
    nextRatios.valvetrain,
  );
  const limitingComponent =
    maxRatio > 0
      ? findLimitingComponent(nextRatios, isNA)
      : rates.limitingComponent;

  const failureEvents =
    newFailures.length > 0
      ? [...state.failureEvents, ...newFailures].slice(-MAX_FAILURE_EVENTS)
      : state.failureEvents;

  const next: ComponentWearState = {
    bearingFatigueRatio: nextRatios.bearings,
    pistonThermalFatigueRatio: nextRatios.pistons,
    headGasketStressRatio: nextRatios.headGasket,
    turboOverspeedDamageRatio: nextRatios.turbo,
    valvetrainOverspeedRatio: nextRatios.valvetrain,
    operatingTimeS,
    accumulatedDistanceM,
    operatingHours: operatingTimeS / 3600,
    accumulatedDistanceKm: accumulatedDistanceM / 1000,
    lifetimeOperatingTimeS,
    lifetimeDistanceM,
    overhaulCount: state.overhaulCount,
    projectedB10LifeHours: rates.instantB10LifeHours ?? state.projectedB10LifeHours,
    limitingComponent,
    overallHealthRatio: clamp01(1 - maxRatio),
    status: deriveDurabilityStatus(maxRatio),
    hasFailed: maxRatio >= 1.0,
    failureEvents,
  };

  return { next, rates, newFailures };
}

/** Mutable accumulator for collecting a ComponentWearDelta over a Dyno or Vehicle run. */
export interface WearAccumulator {
  state: ComponentWearState;
  deltaBearing: number;
  deltaPiston: number;
  deltaHeadGasket: number;
  deltaTurbo: number;
  deltaValvetrain: number;
  deltaOperatingTimeS: number;
  deltaDistanceM: number;
  peakRates: ComponentDamageRates | null;
  peakLimitingRate: number;
  causeDamageSum: Record<WearComponentId, Partial<Record<FailureRootCauseId, number>>>;
  isNaturallyAspirated: boolean;
  newFailures: ComponentFailureEvent[];
}

export function createWearAccumulator(
  baseState?: Partial<ComponentWearState>,
): WearAccumulator {
  return {
    state: sanitizeWearState(baseState),
    deltaBearing: 0,
    deltaPiston: 0,
    deltaHeadGasket: 0,
    deltaTurbo: 0,
    deltaValvetrain: 0,
    deltaOperatingTimeS: 0,
    deltaDistanceM: 0,
    peakRates: null,
    peakLimitingRate: -1,
    causeDamageSum: {
      bearings: {},
      pistons: {},
      headGasket: {},
      turbo: {},
      valvetrain: {},
    },
    isNaturallyAspirated: false,
    newFailures: [],
  };
}

export function recordWearStep(
  acc: WearAccumulator,
  config: EngineConfig,
  geometry: GeometrySummary,
  op: OperatingPointResult,
  thermal: ThermalNodesState,
  dtS: number,
  deltaDistanceM = 0,
): { rates: ComponentDamageRates; newFailures: ComponentFailureEvent[] } {
  const dt = clampNonNeg(dtS);
  const distM = clampNonNeg(deltaDistanceM);
  acc.isNaturallyAspirated = config.aspiration === 'naturally_aspirated';

  const evalDetail = evaluateDetailedDamageRates(config, geometry, op, thermal);
  const stepResult = stepComponentWear(
    acc.state,
    config,
    geometry,
    op,
    thermal,
    dt,
    distM,
    evalDetail,
  );
  acc.state = stepResult.next;

  const { rateByComponent, causeByComponent, rates } = evalDetail;
  acc.deltaBearing += rateByComponent.bearings * dt;
  acc.deltaPiston += rateByComponent.pistons * dt;
  acc.deltaHeadGasket += rateByComponent.headGasket * dt;
  acc.deltaTurbo += acc.isNaturallyAspirated ? 0 : rateByComponent.turbo * dt;
  acc.deltaValvetrain += rateByComponent.valvetrain * dt;
  acc.deltaOperatingTimeS += dt;
  acc.deltaDistanceM += distM;

  for (const comp of ALL_WEAR_COMPONENTS) {
    if (acc.isNaturallyAspirated && comp === 'turbo') continue;
    const d = rateByComponent[comp] * dt;
    if (d > 0) {
      const cause = causeByComponent[comp];
      const bucket = acc.causeDamageSum[comp];
      bucket[cause] = (bucket[cause] ?? 0) + d;
    }
  }

  const stepLimitingRate = rateByComponent[rates.limitingComponent];
  if (stepLimitingRate > acc.peakLimitingRate) {
    acc.peakLimitingRate = stepLimitingRate;
    acc.peakRates = rates;
  }

  if (stepResult.newFailures.length > 0) {
    acc.newFailures.push(...stepResult.newFailures);
  }

  return { rates, newFailures: stepResult.newFailures };
}

function pickDominantCause(
  bucket: Partial<Record<FailureRootCauseId, number>>,
): FailureRootCauseId {
  let bestCause: FailureRootCauseId = 'cumulative_fatigue_eol';
  let bestWeight = -1;
  for (const [cause, weight] of Object.entries(bucket) as Array<
    [FailureRootCauseId, number | undefined]
  >) {
    if (weight !== undefined && weight > bestWeight) {
      bestWeight = weight;
      bestCause = cause;
    }
  }
  return bestCause;
}

export function finalizeWearDelta(acc: WearAccumulator): ComponentWearDelta {
  const zeroRates: ComponentDamageRates = {
    bearingRatePerS: 0,
    pistonRatePerS: 0,
    headGasketRatePerS: 0,
    turboRatePerS: 0,
    valvetrainRatePerS: 0,
    limitingComponent: 'bearings',
    instantB10LifeS: null,
    instantB10LifeHours: null,
    dominantCause: 'cumulative_fatigue_eol',
  };

  if (acc.deltaOperatingTimeS <= 0) {
    return {
      deltaBearing: 0,
      deltaPiston: 0,
      deltaHeadGasket: 0,
      deltaTurbo: 0,
      deltaValvetrain: 0,
      deltaOperatingTimeS: 0,
      deltaDistanceM: 0,
      runProjectedB10LifeHours: null,
      limitingComponent: 'bearings',
      dominantCause: 'cumulative_fatigue_eol',
      peakRates: acc.peakRates ?? zeroRates,
      newFailures: [],
    };
  }

  const meanRates: Record<WearComponentId, number> = {
    bearings: acc.deltaBearing / acc.deltaOperatingTimeS,
    pistons: acc.deltaPiston / acc.deltaOperatingTimeS,
    headGasket: acc.deltaHeadGasket / acc.deltaOperatingTimeS,
    turbo: acc.isNaturallyAspirated ? 0 : acc.deltaTurbo / acc.deltaOperatingTimeS,
    valvetrain: acc.deltaValvetrain / acc.deltaOperatingTimeS,
  };

  const limitingComponent = findLimitingComponent(meanRates, acc.isNaturallyAspirated);
  const maxMeanRate = meanRates[limitingComponent];
  const runProjectedB10LifeHours =
    maxMeanRate > 0
      ? Math.min(MAX_B10_LIFE_HOURS, 1 / (maxMeanRate * 3600))
      : MAX_B10_LIFE_HOURS;
  const dominantCause = pickDominantCause(acc.causeDamageSum[limitingComponent]);

  return {
    deltaBearing: acc.deltaBearing,
    deltaPiston: acc.deltaPiston,
    deltaHeadGasket: acc.deltaHeadGasket,
    deltaTurbo: acc.isNaturallyAspirated ? 0 : acc.deltaTurbo,
    deltaValvetrain: acc.deltaValvetrain,
    deltaOperatingTimeS: acc.deltaOperatingTimeS,
    deltaDistanceM: acc.deltaDistanceM,
    runProjectedB10LifeHours,
    limitingComponent,
    dominantCause,
    peakRates: acc.peakRates ?? zeroRates,
    newFailures: acc.newFailures.slice(0, MAX_FAILURE_EVENTS),
  };
}

/** Merges an additive ComponentWearDelta into an engine's persisted ComponentWearState. */
export function mergeWearDelta(
  base: Partial<ComponentWearState> | undefined,
  delta: ComponentWearDelta,
): ComponentWearState {
  const s = sanitizeWearState(base);
  const bearingFatigueRatio = clamp01(s.bearingFatigueRatio + clampNonNeg(delta.deltaBearing));
  const pistonThermalFatigueRatio = clamp01(
    s.pistonThermalFatigueRatio + clampNonNeg(delta.deltaPiston),
  );
  const headGasketStressRatio = clamp01(
    s.headGasketStressRatio + clampNonNeg(delta.deltaHeadGasket),
  );
  const turboOverspeedDamageRatio = clamp01(
    s.turboOverspeedDamageRatio + clampNonNeg(delta.deltaTurbo),
  );
  const valvetrainOverspeedRatio = clamp01(
    s.valvetrainOverspeedRatio + clampNonNeg(delta.deltaValvetrain),
  );

  const dt = clampNonNeg(delta.deltaOperatingTimeS);
  const distM = clampNonNeg(delta.deltaDistanceM);
  const operatingTimeS = s.operatingTimeS + dt;
  const accumulatedDistanceM = s.accumulatedDistanceM + distM;
  const lifetimeOperatingTimeS = s.lifetimeOperatingTimeS + dt;
  const lifetimeDistanceM = s.lifetimeDistanceM + distM;

  const ratioMap: Record<WearComponentId, number> = {
    bearings: bearingFatigueRatio,
    pistons: pistonThermalFatigueRatio,
    headGasket: headGasketStressRatio,
    turbo: turboOverspeedDamageRatio,
    valvetrain: valvetrainOverspeedRatio,
  };
  const maxRatio = Math.max(
    bearingFatigueRatio,
    pistonThermalFatigueRatio,
    headGasketStressRatio,
    turboOverspeedDamageRatio,
    valvetrainOverspeedRatio,
  );
  const limitingComponent =
    maxRatio > 0 ? findLimitingComponent(ratioMap, false) : delta.limitingComponent;

  const seenIds = new Set(s.failureEvents.map((e) => e.id));
  const mergedEvents = [...s.failureEvents];
  for (const ev of delta.newFailures) {
    if (!seenIds.has(ev.id)) {
      seenIds.add(ev.id);
      mergedEvents.push(ev);
    }
  }

  return {
    bearingFatigueRatio,
    pistonThermalFatigueRatio,
    headGasketStressRatio,
    turboOverspeedDamageRatio,
    valvetrainOverspeedRatio,
    operatingTimeS,
    accumulatedDistanceM,
    operatingHours: operatingTimeS / 3600,
    accumulatedDistanceKm: accumulatedDistanceM / 1000,
    lifetimeOperatingTimeS,
    lifetimeDistanceM,
    overhaulCount: s.overhaulCount,
    projectedB10LifeHours: delta.runProjectedB10LifeHours ?? s.projectedB10LifeHours,
    limitingComponent,
    overallHealthRatio: clamp01(1 - maxRatio),
    status: deriveDurabilityStatus(maxRatio),
    hasFailed: maxRatio >= 1.0,
    failureEvents: mergedEvents.slice(-MAX_FAILURE_EVENTS),
  };
}

/**
 * Performs a full mechanical overhaul: resets all 5 component wear ratios, interval
 * operating time/distance, and failure flags/log to fresh values while incrementing
 * overhaulCount and preserving lifetime operating totals.
 */
export function overhaulWearState(
  state: Partial<ComponentWearState> | undefined,
): ComponentWearState {
  const s = sanitizeWearState(state);
  return {
    bearingFatigueRatio: 0,
    pistonThermalFatigueRatio: 0,
    headGasketStressRatio: 0,
    turboOverspeedDamageRatio: 0,
    valvetrainOverspeedRatio: 0,
    operatingTimeS: 0,
    accumulatedDistanceM: 0,
    operatingHours: 0,
    accumulatedDistanceKm: 0,
    lifetimeOperatingTimeS: s.lifetimeOperatingTimeS,
    lifetimeDistanceM: s.lifetimeDistanceM,
    overhaulCount: s.overhaulCount + 1,
    projectedB10LifeHours: null,
    limitingComponent: 'bearings',
    overallHealthRatio: 1,
    status: 'healthy',
    hasFailed: false,
    failureEvents: [],
  };
}
