import { PHYSICS } from '../constants';
import { clamp, computeGeometry, sanitizeEngineConfig } from '../design/geometry';
import { DEFAULT_AMBIENT, evaluateOperatingPoint } from '../thermodynamics/cycleModel';
import type {
  AmbientConditions,
  EngineConfig,
  GradeTestParams,
  GradeTestResult,
} from '../types';
import {
  getDrivelineEfficiency,
  getTransmissionSpec,
  sanitizeVehicleConfig,
} from './drivetrain';
import type { VehicleConfig } from './vehicleTypes';

export interface ExtendedGradeTestParams extends GradeTestParams {
  /** Optional chassis auxiliary power draw subtracted from available engine power (W; default 0) */
  auxiliaryPowerW?: number;
  /** Optional longitudinal headwind speed (SI m/s, clamped -25..+25; positive = headwind, default 0) */
  headwindMs?: number;
  /** Optional local ambient conditions; derives air density rho = p / (R_air * T) when provided */
  ambient?: AmbientConditions;
}

export interface GearGradeCandidate {
  gear: number;
  maxSpeedMs: number;
  engineRpm: number;
  enginePowerW: number;
  engineTorqueNm: number;
  drivelineEfficiency: number;
  canClimb: boolean;
}

export interface GearAwareGradeResult extends GradeTestResult {
  /** Optimal 1-based gear achieving maximum sustained climb speed (0 if cannot climb in gear 1) */
  bestGear: number;
  /** Engine speed (rpm) at sustained climb equilibrium in bestGear */
  engineRpm: number;
  /** Engine brake torque (N*m) at sustained climb equilibrium in bestGear */
  engineTorqueNm: number;
  /** Engine brake power (W) at sustained climb equilibrium in bestGear */
  enginePowerW: number;
  /** Combined transmission + rear axle mechanical efficiency for bestGear */
  drivelineEfficiency: number;
  /** Local ambient conditions used for air density and engine evaluation */
  ambient: AmbientConditions;
  /** Longitudinal headwind velocity used (SI m/s) */
  headwindMs: number;
  /** Per-gear climb capability breakdown */
  gearCandidates: GearGradeCandidate[];
}

export const HEAVY_TRUCK_74T_GRADE_SCENARIO: GradeTestParams = {
  grossMassKg: 74_000, // Nordic 74-tonne timber/heavy combination
  gradePercent: 4.5, // Steep sustained Nordic highway incline (4.5%)
  targetSpeedMs: 46 / 3.6, // 46 km/h sustained climb speed (~533 kW / 725 hp required)
  frontalAreaM2: 10.2,
  dragCoefficient: 0.62,
  rollingResistanceCoeff: 0.0065,
  drivelineEfficiency: 0.91,
  airDensityKgM3: 1.2,
};

/**
 * Evaluates heavy-duty truck longitudinal resistance forces and required engine power
 * on an incline, plus computes maximum sustainable climb speed via deterministic bisection.
 *
 * Equations (SI):
 * - Slope angle: alpha = atan(gradePercent / 100)
 * - Rolling resistance: F_roll = C_rr * m * g * cos(alpha)
 * - Grade resistance: F_grade = m * g * sin(alpha)
 * - Aerodynamic drag: F_aero = 0.5 * rho * C_d * A * (v + v_w) * |v + v_w|
 * - Required wheel power: P_wheel = (F_roll + F_grade + F_aero) * v
 * - Required engine power: P_eng = P_wheel / eta_driveline + P_aux
 *
 * 100% backwards-compatible when auxiliaryPowerW, headwindMs, and ambient are omitted.
 */
export function evaluateHeavyTruckGrade(
  availableEnginePowerW: number,
  params: ExtendedGradeTestParams = HEAVY_TRUCK_74T_GRADE_SCENARIO,
): GradeTestResult {
  const safePowerW = Math.max(0, Number.isFinite(availableEnginePowerW) ? availableEnginePowerW : 0);
  const safeMassKg = Math.max(1_000, params.grossMassKg);
  const safeSpeedMs = Math.max(0.1, params.targetSpeedMs);
  const safeEta = Math.min(0.99, Math.max(0.5, params.drivelineEfficiency));
  const safeAuxW = Math.max(
    0,
    params.auxiliaryPowerW !== undefined && Number.isFinite(params.auxiliaryPowerW)
      ? params.auxiliaryPowerW
      : 0,
  );
  const safeHeadwindMs =
    params.headwindMs !== undefined && Number.isFinite(params.headwindMs)
      ? clamp(params.headwindMs, -25, 25)
      : 0;
  const rhoAir = params.ambient
    ? params.ambient.pressurePa / (PHYSICS.R_AIR_J_KG_K * Math.max(200, params.ambient.temperatureK))
    : params.airDensityKgM3;

  const slopeAngleRad = Math.atan(params.gradePercent / 100);
  const rollingResistanceN =
    params.rollingResistanceCoeff * safeMassKg * PHYSICS.GRAVITY_MS2 * Math.cos(slopeAngleRad);
  const gradeResistanceN = safeMassKg * PHYSICS.GRAVITY_MS2 * Math.sin(slopeAngleRad);

  const calcAeroDragN = (v: number) => {
    const vRel = v + safeHeadwindMs;
    return 0.5 * rhoAir * params.dragCoefficient * params.frontalAreaM2 * vRel * Math.abs(vRel);
  };

  const aeroDragN = calcAeroDragN(safeSpeedMs);
  const totalResistanceN = rollingResistanceN + gradeResistanceN + aeroDragN;
  const requiredWheelPowerW = totalResistanceN * safeSpeedMs;
  const requiredEnginePowerW = requiredWheelPowerW / safeEta + safeAuxW;
  const powerMarginW = safePowerW - requiredEnginePowerW;

  // Deterministic bisection for maximum sustainable climb speed (0..45 m/s = 0..162 km/h)
  const availableWheelPowerW = Math.max(0, safePowerW - safeAuxW) * safeEta;
  let lo = 0;
  let hi = 45;
  for (let i = 0; i < 42; i++) {
    const mid = 0.5 * (lo + hi);
    const pReq = (rollingResistanceN + gradeResistanceN + calcAeroDragN(mid)) * mid;
    if (pReq <= availableWheelPowerW) {
      lo = mid;
    } else {
      hi = mid;
    }
  }

  return {
    requiredWheelPowerW,
    requiredEnginePowerW,
    availableEnginePowerW: safePowerW,
    rollingResistanceN,
    aeroDragN,
    gradeResistanceN,
    totalResistanceN,
    powerMarginW,
    canMaintainSpeed: powerMarginW >= 0,
    maxSustainableSpeedMs: lo,
  };
}

/**
 * Gear-aware steady-state gradeability solver sharing `getDrivelineEfficiency`,
 * chassis `auxiliaryPowerW`, ISA air density `p / (R_air * T)`, aerodynamic headwind,
 * and `evaluateOperatingPoint` with `vehicleSim.ts`.
 *
 * Evaluates every discrete forward gear g = 1..N across the sustained locked-clutch RPM band
 * and finds the exact equilibrium climb speed where WOT wheel tractive force equals longitudinal
 * road resistance, matching `vehicleSim.ts` sustained climb speed within +/- 0.8 km/h.
 */
export function evaluateGearAwareGrade(
  rawConfig: EngineConfig,
  rawVehicle: VehicleConfig,
  gradePercent: number,
  ambient: AmbientConditions = DEFAULT_AMBIENT,
  headwindMs = 0,
  targetSpeedMs: number = HEAVY_TRUCK_74T_GRADE_SCENARIO.targetSpeedMs,
): GearAwareGradeResult {
  const config = sanitizeEngineConfig(rawConfig);
  const geometry = computeGeometry(config);
  const vehicle = sanitizeVehicleConfig(rawVehicle);
  const trans = getTransmissionSpec(vehicle.transmissionId);

  const safeGradePercent = clamp(Number.isFinite(gradePercent) ? gradePercent : 0, -20, 30);
  const safeHeadwindMs = clamp(Number.isFinite(headwindMs) ? headwindMs : 0, -25, 25);
  const safeTargetSpeedMs = Math.max(
    0.1,
    Number.isFinite(targetSpeedMs) ? targetSpeedMs : HEAVY_TRUCK_74T_GRADE_SCENARIO.targetSpeedMs,
  );
  const safeAmbient: AmbientConditions = {
    pressurePa: Math.max(50_000, Number.isFinite(ambient.pressurePa) ? ambient.pressurePa : DEFAULT_AMBIENT.pressurePa),
    temperatureK: Math.max(200, Number.isFinite(ambient.temperatureK) ? ambient.temperatureK : DEFAULT_AMBIENT.temperatureK),
  };

  const rhoAir = safeAmbient.pressurePa / (PHYSICS.R_AIR_J_KG_K * safeAmbient.temperatureK);
  const slopeAngleRad = Math.atan(safeGradePercent / 100);
  const rollingResistanceN =
    vehicle.rollingResistanceCoeff *
    vehicle.grossMassKg *
    PHYSICS.GRAVITY_MS2 *
    Math.cos(slopeAngleRad);
  const gradeResistanceN = vehicle.grossMassKg * PHYSICS.GRAVITY_MS2 * Math.sin(slopeAngleRad);

  const calcAeroDragN = (v: number) => {
    const vRel = v + safeHeadwindMs;
    return 0.5 * rhoAir * vehicle.dragCoefficient * vehicle.frontalAreaM2 * vRel * Math.abs(vRel);
  };

  const omegaIdle = (config.idleRpm * 2 * Math.PI) / 60;
  const rpmMin = Math.max(config.idleRpm + 120, config.idleRpm * 1.15);
  const rpmMax = Math.max(rpmMin + 100, config.redlineRpm * 0.96);

  // Precompute shared WOT operating-point curve once across [rpmMin, rpmMax]
  const gridCount = 25;
  const wotGrid: Array<{ rpm: number; omegaRadS: number; torqueNm: number; powerW: number }> = [];
  for (let i = 0; i < gridCount; i++) {
    const frac = i / (gridCount - 1);
    const rpm = rpmMin + frac * (rpmMax - rpmMin);
    const op = evaluateOperatingPoint(config, rpm, 1.0, safeAmbient, geometry);
    wotGrid.push({
      rpm,
      omegaRadS: op.angularVelocityRadS,
      torqueNm: op.torqueNm,
      powerW: op.brakePowerW,
    });
  }

  const gearCandidates: GearGradeCandidate[] = [];
  let best: GearGradeCandidate | null = null;

  for (let g = 1; g <= trans.gears; g++) {
    const ratio = trans.ratios[g - 1]!;
    const totalRatio = ratio * vehicle.axleRatio;
    const etaDl = getDrivelineEfficiency(trans, g, vehicle.axleRatio);

    const speedFromRpm = (rpm: number) =>
      (((rpm * 2 * Math.PI) / 60) * vehicle.wheelRadiusM) / totalRatio;

    const netMarginN = (rpm: number, torqueNm: number, omegaRadS: number) => {
      const v = speedFromRpm(rpm);
      const tAuxNm = vehicle.auxiliaryPowerW / Math.max(omegaIdle, omegaRadS);
      const fDriveN = ((torqueNm - tAuxNm) * totalRatio * etaDl) / vehicle.wheelRadiusM;
      const fResN = rollingResistanceN + gradeResistanceN + calcAeroDragN(v);
      return fDriveN - fResN;
    };

    // Scan from highest RPM down to find highest sustained speed equilibrium in gear g
    let positiveIdx = -1;
    for (let i = gridCount - 1; i >= 0; i--) {
      const pt = wotGrid[i]!;
      if (netMarginN(pt.rpm, pt.torqueNm, pt.omegaRadS) >= 0) {
        positiveIdx = i;
        break;
      }
    }

    if (positiveIdx < 0) {
      gearCandidates.push({
        gear: g,
        maxSpeedMs: 0,
        engineRpm: rpmMin,
        enginePowerW: 0,
        engineTorqueNm: 0,
        drivelineEfficiency: etaDl,
        canClimb: false,
      });
      continue;
    }

    let eqRpm: number;
    let eqPowerW: number;
    let eqTorqueNm: number;

    if (positiveIdx === gridCount - 1) {
      // Redline-limited in this gear
      const top = wotGrid[gridCount - 1]!;
      eqRpm = top.rpm;
      eqPowerW = top.powerW;
      eqTorqueNm = top.torqueNm;
    } else {
      // Exact bisection on [wotGrid[positiveIdx].rpm, wotGrid[positiveIdx + 1].rpm]
      let loRpm = wotGrid[positiveIdx]!.rpm;
      let hiRpm = wotGrid[positiveIdx + 1]!.rpm;
      for (let iter = 0; iter < 12; iter++) {
        const midRpm = 0.5 * (loRpm + hiRpm);
        const opMid = evaluateOperatingPoint(config, midRpm, 1.0, safeAmbient, geometry);
        if (netMarginN(midRpm, opMid.torqueNm, opMid.angularVelocityRadS) >= 0) {
          loRpm = midRpm;
        } else {
          hiRpm = midRpm;
        }
      }
      eqRpm = loRpm;
      const eqOp = evaluateOperatingPoint(config, eqRpm, 1.0, safeAmbient, geometry);
      eqPowerW = eqOp.brakePowerW;
      eqTorqueNm = eqOp.torqueNm;
    }

    const cand: GearGradeCandidate = {
      gear: g,
      maxSpeedMs: speedFromRpm(eqRpm),
      engineRpm: eqRpm,
      enginePowerW: eqPowerW,
      engineTorqueNm: eqTorqueNm,
      drivelineEfficiency: etaDl,
      canClimb: true,
    };
    gearCandidates.push(cand);

    if (best === null || cand.maxSpeedMs > best.maxSpeedMs) {
      best = cand;
    }
  }

  const fallbackEta = getDrivelineEfficiency(trans, 1, vehicle.axleRatio);
  const bestEta = best ? best.drivelineEfficiency : fallbackEta;
  const aeroDragN = calcAeroDragN(safeTargetSpeedMs);
  const totalResistanceN = rollingResistanceN + gradeResistanceN + aeroDragN;
  const requiredWheelPowerW = totalResistanceN * safeTargetSpeedMs;
  const requiredEnginePowerW = requiredWheelPowerW / bestEta + vehicle.auxiliaryPowerW;
  const availableEnginePowerW = best ? Math.max(0, best.enginePowerW) : 0;
  const maxSustainableSpeedMs = best ? best.maxSpeedMs : 0;
  const canMaintainSpeed = best !== null && maxSustainableSpeedMs >= safeTargetSpeedMs;
  const powerMarginW = availableEnginePowerW - requiredEnginePowerW;

  return {
    requiredWheelPowerW,
    requiredEnginePowerW,
    availableEnginePowerW,
    rollingResistanceN,
    aeroDragN,
    gradeResistanceN,
    totalResistanceN,
    powerMarginW,
    canMaintainSpeed,
    maxSustainableSpeedMs,
    bestGear: best ? best.gear : 0,
    engineRpm: best ? best.engineRpm : rpmMin,
    engineTorqueNm: best ? best.engineTorqueNm : 0,
    enginePowerW: availableEnginePowerW,
    drivelineEfficiency: bestEta,
    ambient: safeAmbient,
    headwindMs: safeHeadwindMs,
    gearCandidates,
  };
}
