import { PHYSICS } from '../constants';
import type { GradeTestParams, GradeTestResult } from '../types';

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
 * - Aerodynamic drag: F_aero = 0.5 * rho * C_d * A * v^2
 * - Required wheel power: P_wheel = (F_roll + F_grade + F_aero) * v
 * - Required engine power: P_eng = P_wheel / eta_driveline
 *
 * Foundation for full Vehicle Simulation & Gearboxes in Phase 4.
 */
export function evaluateHeavyTruckGrade(
  availableEnginePowerW: number,
  params: GradeTestParams = HEAVY_TRUCK_74T_GRADE_SCENARIO,
): GradeTestResult {
  const safePowerW = Math.max(0, Number.isFinite(availableEnginePowerW) ? availableEnginePowerW : 0);
  const safeMassKg = Math.max(1_000, params.grossMassKg);
  const safeSpeedMs = Math.max(0.1, params.targetSpeedMs);
  const safeEta = Math.min(0.99, Math.max(0.5, params.drivelineEfficiency));

  const slopeAngleRad = Math.atan(params.gradePercent / 100);
  const rollingResistanceN =
    params.rollingResistanceCoeff * safeMassKg * PHYSICS.GRAVITY_MS2 * Math.cos(slopeAngleRad);
  const gradeResistanceN = safeMassKg * PHYSICS.GRAVITY_MS2 * Math.sin(slopeAngleRad);

  const calcAeroDragN = (v: number) =>
    0.5 * params.airDensityKgM3 * params.dragCoefficient * params.frontalAreaM2 * v * v;

  const aeroDragN = calcAeroDragN(safeSpeedMs);
  const totalResistanceN = rollingResistanceN + gradeResistanceN + aeroDragN;
  const requiredWheelPowerW = totalResistanceN * safeSpeedMs;
  const requiredEnginePowerW = requiredWheelPowerW / safeEta;
  const powerMarginW = safePowerW - requiredEnginePowerW;

  // Deterministic bisection for maximum sustainable climb speed (0..35 m/s = 0..126 km/h)
  const availableWheelPowerW = safePowerW * safeEta;
  let lo = 0;
  let hi = 35;
  for (let i = 0; i < 40; i++) {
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
