import { sampleCrankKinematics } from '../design/geometry';
import type {
  CamProfileId,
  ComponentWearState,
  EngineConfig,
  GeometrySummary,
  OperatingPointResult,
  ThermalNodesState,
} from '../types';

/**
 * Engine Works — Phase 3 Pure 3D Kinematic & Thermal Visual Projection (SI Units)
 *
 * Strictly independent of Three.js, React, and DOM APIs so every cylinder placement,
 * crank throw, valve lift curve, and 8-node thermal color mapping can be unit-tested in Node.
 */

export interface CylinderLayout3D {
  cylinderNumber: number; // 1-based
  bankIndex: 0 | 1;
  /** Signed tilt angle of cylinder centerline around +Z axis (rad). 0 for inline, ±halfBank for V/Boxer. */
  bankTiltRad: number;
  /** Longitudinal position along crankshaft Z axis (m), centered around 0. */
  zPosM: number;
  /** Firing TDC offset in 0..720 deg four-stroke cycle. */
  firingOffsetDeg: number;
  /** Fixed angular throw of this cylinder's crankpin on the crankshaft (deg, 0..360). */
  crankThrowDeg: number;
}

export interface CylinderDynamicVisualState {
  cylinderNumber: number;
  bankIndex: 0 | 1;
  bankTiltRad: number;
  zPosM: number;
  cycleAngle720Deg: number;
  /** 0 = Power, 1 = Exhaust, 2 = Intake, 3 = Compression */
  strokePhase: 0 | 1 | 2 | 3;
  /** Distance from crankshaft centerline to piston wrist pin along bank centerline (m). */
  wristPinRadiusM: number;
  /** Crankpin local coordinates in bank frame (m): x lateral, y along cylinder centerline. */
  crankPinLocalXM: number;
  crankPinLocalYM: number;
  /** Connecting rod tilt angle in bank frame (rad). */
  conRodAngleRad: number;
  /** Normalized intake & exhaust valve lift (0 = closed, 1 = max lift). */
  intakeValveLiftFrac: number;
  exhaustValveLiftFrac: number;
  /** Combustion flame glow intensity (0..1) active during early power stroke. */
  combustionFlash: number;
}

export interface RgbColor {
  r: number; // 0..1
  g: number; // 0..1
  b: number; // 0..1
}

export interface ThermalColorMap {
  piston: RgbColor;
  head: RgbColor;
  block: RgbColor;
  oil: RgbColor;
  coolant: RgbColor;
  turboHousing: RgbColor;
  exhaustSystem: RgbColor;
  chargeAir: RgbColor;
}

export interface EngineVisualFrame {
  crankAngle720Deg: number;
  camAngleDeg: number;
  borePitchM: number;
  blockLengthM: number;
  deckHeightM: number;
  cylinders: CylinderDynamicVisualState[];
  turboAngularVelRadS: number;
  thermalColors: ThermalColorMap;
}

function normDeg(deg: number, mod: number): number {
  const r = deg % mod;
  return r < 0 ? r + mod : r;
}

/**
 * Computes exact parametric 3D cylinder placements, bank angles, firing offsets,
 * and rigidly locked crankpin throw angles for all 9 supported engine architectures.
 */
export function computeCylinderLayouts(
  config: EngineConfig,
  geometry: GeometrySummary,
): CylinderLayout3D[] {
  const n = geometry.cylinders;
  const isSingleBank = config.bankAngleDeg === 0;
  const halfBankRad = ((config.bankAngleDeg * Math.PI) / 180) * 0.5;
  const borePitchM = config.boreM * 1.22;
  const bankStaggerM = isSingleBank ? 0 : config.boreM * 0.24;

  // Map cylinder number -> firing sequence index (0 .. n-1)
  const orderIdxByCyl = new Map<number, number>();
  geometry.firingOrder.forEach((cylNum, idx) => {
    orderIdxByCyl.set(cylNum, idx);
  });

  const pairsCount = isSingleBank ? n : Math.ceil(n / 2);
  const layouts: CylinderLayout3D[] = [];

  for (let cyl = 1; cyl <= n; cyl++) {
    const firingIdx = orderIdxByCyl.get(cyl) ?? cyl - 1;
    const firingOffsetDeg = normDeg((firingIdx * 720) / n, 720);

    let bankIndex: 0 | 1 = 0;
    let bankTiltRad = 0;
    let zPosM = 0;

    if (isSingleBank) {
      bankIndex = 0;
      bankTiltRad = 0;
      zPosM = (cyl - 1 - (n - 1) / 2) * borePitchM;
    } else {
      const pairIdx = Math.floor((cyl - 1) / 2);
      bankIndex = cyl % 2 === 1 ? 0 : 1;
      // Bank 0 (odd cylinders): tilted -halfBankRad; Bank 1 (even cylinders): tilted +halfBankRad
      bankTiltRad = bankIndex === 0 ? -halfBankRad : halfBankRad;
      const baseZ = (pairIdx - (pairsCount - 1) / 2) * borePitchM;
      zPosM = baseZ + (bankIndex === 0 ? -bankStaggerM * 0.5 : bankStaggerM * 0.5);
    }

    // Rigid crankpin throw angle so crankpin meets TDC at theta === firingOffsetDeg
    const bankTiltDeg = (bankTiltRad * 180) / Math.PI;
    const crankThrowDeg = normDeg(bankTiltDeg - firingOffsetDeg, 360);

    layouts.push({
      cylinderNumber: cyl,
      bankIndex,
      bankTiltRad,
      zPosM,
      firingOffsetDeg,
      crankThrowDeg,
    });
  }

  return layouts;
}

/**
 * Smooth C1 raised-cosine valve lift profile on the 0..720 deg four-stroke cycle.
 * 0 deg = Firing TDC, 180 deg = BDC Power/Exhaust, 360 deg = TDC Overlap, 540 deg = BDC Intake/Comp.
 */
export function computeValveLiftFraction(
  cycleAngle720Deg: number,
  camProfile: CamProfileId,
): { intakeLift: number; exhaustLift: number } {
  const a = normDeg(cycleAngle720Deg, 720);
  const durBonus =
    camProfile === 'high_output' ? 14 : camProfile === 'economy' ? -8 : 0;

  // Exhaust lobe: EVO ~142 deg -> EVC ~374 deg
  const evo = 142 - durBonus * 0.5;
  const evc = 374 + durBonus * 0.5;
  let exhaustLift = 0;
  if (a >= evo && a <= evc) {
    const u = (a - evo) / (evc - evo);
    exhaustLift = 0.5 * (1 - Math.cos(2 * Math.PI * u));
  }

  // Intake lobe: IVO ~348 deg -> IVC ~578 deg
  const ivo = 348 - durBonus * 0.5;
  const ivc = 578 + durBonus * 0.5;
  let intakeLift = 0;
  if (a >= ivo && a <= ivc) {
    const u = (a - ivo) / (ivc - ivo);
    intakeLift = 0.5 * (1 - Math.cos(2 * Math.PI * u));
  }

  return { intakeLift, exhaustLift };
}

/**
 * Maps an engineering temperature (K) into a high-contrast OLED scientific thermal ramp:
 * -15 C (258 K) deep cobalt -> 85 C (358 K) emerald -> 250 C (523 K) amber -> 550 C (823 K) orange -> 800 C+ (1073 K) crimson/white-hot.
 */
export function thermalTempToRgb(tempK: number): RgbColor {
  const c = Math.max(-20, Math.min(950, (Number.isFinite(tempK) ? tempK : 298.15) - 273.15));

  const stops: Array<{ c: number; r: number; g: number; b: number }> = [
    { c: -20, r: 0.12, g: 0.34, b: 0.88 }, // Arctic cobalt blue
    { c: 40, r: 0.08, g: 0.68, b: 0.85 },  // Cool cyan
    { c: 95, r: 0.07, g: 0.74, b: 0.52 },  // Optimal warm emerald
    { c: 220, r: 0.92, g: 0.76, b: 0.12 }, // Hot gold / piston crown
    { c: 480, r: 0.96, g: 0.42, b: 0.08 }, // Intense orange
    { c: 760, r: 0.96, g: 0.16, b: 0.16 }, // Glowing exhaust red
    { c: 950, r: 1.0, g: 0.62, b: 0.42 },  // Incandescent over-temp
  ];

  for (let i = 0; i < stops.length - 1; i++) {
    const s0 = stops[i]!;
    const s1 = stops[i + 1]!;
    if (c <= s1.c) {
      const t = (c - s0.c) / Math.max(1e-6, s1.c - s0.c);
      return {
        r: s0.r + (s1.r - s0.r) * t,
        g: s0.g + (s1.g - s0.g) * t,
        b: s0.b + (s1.b - s0.b) * t,
      };
    }
  }
  const last = stops[stops.length - 1]!;
  return { r: last.r, g: last.g, b: last.b };
}

export interface WearColorMap {
  bearings: RgbColor;
  pistons: RgbColor;
  headGasket: RgbColor;
  turbo: RgbColor;
  valvetrain: RgbColor;
}

/**
 * Maps a cumulative wear ratio [0..1] into a high-contrast OLED health-to-failure ramp:
 * 0.00 emerald healthy -> 0.45 amber worn -> 0.80 orange critical -> 1.00 crimson failed.
 */
export function wearRatioToRgb(ratio: number): RgbColor {
  const w = Math.max(0, Math.min(1, Number.isFinite(ratio) ? ratio : 0));

  const stops: Array<{ w: number; r: number; g: number; b: number }> = [
    { w: 0.0, r: 0.06, g: 0.72, b: 0.50 },  // Healthy emerald (#10b981)
    { w: 0.30, r: 0.28, g: 0.80, b: 0.42 }, // Good green
    { w: 0.55, r: 0.96, g: 0.65, b: 0.08 }, // Worn amber (#f59e0b)
    { w: 0.82, r: 0.98, g: 0.36, b: 0.12 }, // Critical orange-red
    { w: 1.0, r: 0.94, g: 0.14, b: 0.22 },  // Failed crimson (#ef4444)
  ];

  for (let i = 0; i < stops.length - 1; i++) {
    const s0 = stops[i]!;
    const s1 = stops[i + 1]!;
    if (w <= s1.w) {
      const t = (w - s0.w) / Math.max(1e-6, s1.w - s0.w);
      return {
        r: s0.r + (s1.r - s0.r) * t,
        g: s0.g + (s1.g - s0.g) * t,
        b: s0.b + (s1.b - s0.b) * t,
      };
    }
  }
  const last = stops[stops.length - 1]!;
  return { r: last.r, g: last.g, b: last.b };
}

/**
 * Maps a 5-subsystem ComponentWearState into RGB wear-map colors (zero Three/React deps).
 */
export function computeWearColorMap(wear?: Partial<ComponentWearState>): WearColorMap {
  return {
    bearings: wearRatioToRgb(wear?.bearingFatigueRatio ?? 0),
    pistons: wearRatioToRgb(wear?.pistonThermalFatigueRatio ?? 0),
    headGasket: wearRatioToRgb(wear?.headGasketStressRatio ?? 0),
    turbo: wearRatioToRgb(wear?.turboOverspeedDamageRatio ?? 0),
    valvetrain: wearRatioToRgb(wear?.valvetrainOverspeedRatio ?? 0),
  };
}

/**
 * Estimates steady-state 8-node thermal temperatures from an OperatingPointResult
 * when inspecting in 3D Studio or Designer (outside a time-integrated Dyno run).
 */
export function estimateSteadyThermalNodes(
  op: OperatingPointResult,
  ambientTempK = 298.15,
): ThermalNodesState {
  const load = Math.min(1, Math.max(0, op.throttle));
  const coolantTempK = 357.15 + 14 * load; // 84..98 C
  const oilTempK = 363.15 + 22 * load; // 90..112 C
  const blockTempK = coolantTempK + 6 + 8 * load;
  const headTempK = coolantTempK + 18 + 38 * load;
  const pistonTempK = coolantTempK + 75 + 155 * load;
  const exhaustSystemTempK = op.exhaustTempK;
  const turboHousingTempK =
    op.compressor.activeUnits > 0
      ? 0.72 * exhaustSystemTempK + 0.28 * coolantTempK
      : ambientTempK + 25;

  return {
    blockTempK,
    headTempK,
    pistonTempK,
    oilTempK,
    coolantTempK,
    turboHousingTempK,
    exhaustSystemTempK,
    chargeAirTempK: op.intakeTempK,
    exhaustManifoldTempK: exhaustSystemTempK,
    oilPressurePa: 4.2e5,
    oilViscosityFmepFactor: 1.0,
  };
}

/**
 * Evaluates a complete deterministic 3D animation frame for all cylinders, valves,
 * turbo rotor velocity, and 8-node thermal color palette.
 */
export function evaluateEngineVisualFrame(
  config: EngineConfig,
  geometry: GeometrySummary,
  crankAngle720Deg: number,
  op: OperatingPointResult,
  thermalNodes?: ThermalNodesState,
): EngineVisualFrame {
  const layouts = computeCylinderLayouts(config, geometry);
  const theta720 = normDeg(crankAngle720Deg, 720);
  const R = geometry.crankRadiusM;
  const L = config.conRodLengthM;
  const clearanceH = config.strokeM / Math.max(6, config.compressionRatio - 1);
  const pistonCrownH = config.boreM * 0.44;
  const deckHeightM = R + L + pistonCrownH * 0.55 + clearanceH;

  const isSingleBank = config.bankAngleDeg === 0;
  const borePitchM = config.boreM * 1.22;
  const pairsCount = isSingleBank ? geometry.cylinders : Math.ceil(geometry.cylinders / 2);
  const blockLengthM = pairsCount * borePitchM + config.boreM * 0.55;

  const isCombusting = op.fuelMassFlowKgS > 1e-6 && op.torqueNm > -50;
  const loadFlashScale = isCombusting ? Math.min(1, 0.28 + 0.72 * op.throttle) : 0;

  const cylinders: CylinderDynamicVisualState[] = layouts.map((lay) => {
    const cylAngle720 = normDeg(theta720 - lay.firingOffsetDeg, 720);
    const cylAngle360 = cylAngle720 % 360;
    const strokePhase = Math.min(3, Math.floor(cylAngle720 / 180)) as 0 | 1 | 2 | 3;
    const kin = sampleCrankKinematics(geometry, op.rpm, cylAngle360);

    const phiRad = (cylAngle360 * Math.PI) / 180;
    const crankPinLocalXM = R * Math.sin(phiRad);
    const crankPinLocalYM = R * Math.cos(phiRad);
    const wristPinRadiusM = R + L - kin.pistonPositionFromTdcM;
    const conRodAngleRad = Math.atan2(
      -crankPinLocalXM,
      Math.max(1e-5, wristPinRadiusM - crankPinLocalYM),
    );

    const { intakeLift, exhaustLift } = computeValveLiftFraction(
      cylAngle720,
      config.camProfile,
    );

    // Combustion flame flash peaks ~18 deg ATDC and decays smoothly by 95 deg ATDC
    let combustionFlash = 0;
    if (loadFlashScale > 0 && cylAngle720 >= 0 && cylAngle720 <= 95) {
      if (cylAngle720 < 16) {
        combustionFlash = (cylAngle720 / 16) * loadFlashScale;
      } else {
        combustionFlash = Math.pow(1 - (cylAngle720 - 16) / 79, 1.8) * loadFlashScale;
      }
    }

    return {
      cylinderNumber: lay.cylinderNumber,
      bankIndex: lay.bankIndex,
      bankTiltRad: lay.bankTiltRad,
      zPosM: lay.zPosM,
      cycleAngle720Deg: cylAngle720,
      strokePhase,
      wristPinRadiusM,
      crankPinLocalXM,
      crankPinLocalYM,
      conRodAngleRad,
      intakeValveLiftFrac: intakeLift,
      exhaustValveLiftFrac: exhaustLift,
      combustionFlash,
    };
  });

  const thermal = thermalNodes ?? estimateSteadyThermalNodes(op);

  return {
    crankAngle720Deg: theta720,
    camAngleDeg: normDeg(theta720 * 0.5, 360),
    borePitchM,
    blockLengthM,
    deckHeightM,
    cylinders,
    turboAngularVelRadS: (op.compressor.turboSpeedRpm * 2 * Math.PI) / 60,
    thermalColors: {
      piston: thermalTempToRgb(thermal.pistonTempK),
      head: thermalTempToRgb(thermal.headTempK),
      block: thermalTempToRgb(thermal.blockTempK),
      oil: thermalTempToRgb(thermal.oilTempK),
      coolant: thermalTempToRgb(thermal.coolantTempK),
      turboHousing: thermalTempToRgb(thermal.turboHousingTempK),
      exhaustSystem: thermalTempToRgb(thermal.exhaustSystemTempK),
      chargeAir: thermalTempToRgb(thermal.chargeAirTempK),
    },
  };
}
