import { sampleCrankKinematics } from '../design/geometry';
import type {
  AspirationType,
  CamProfileId,
  ComponentWearState,
  EngineConfig,
  FuelType,
  GeometrySummary,
  OperatingPointResult,
  ThermalNodesState,
} from '../types';

/**
 * Engine Works — Phase 3/5 Pure 3D Kinematic, Layout, Plumbing & Thermal Visual Model (SI Units)
 *
 * Strictly independent of Three.js, React, and DOM APIs so every cylinder placement,
 * crank throw, crank-web clearance, turbo mount clearance, valve lift curve,
 * blackbody EGT glow, fuel flame RGB, and 8-node thermal color mapping can be unit-tested in Node.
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

export interface EngineBlockMetrics {
  boreM: number;
  strokeM: number;
  crankRadiusM: number;
  conRodLengthM: number;
  clearanceHeightM: number;
  pistonCrownHeightM: number;
  deckHeightM: number;
  headHeightM: number;
  valveCoverHeightM: number;
  borePitchM: number;
  bankStaggerM: number;
  pairsCount: number;
  blockLengthM: number;
  crankcaseWidthM: number;
  crankcaseHeightM: number;
  oilPanHeightM: number;
  oilPanBottomYM: number;
  flywheelZM: number;
  flywheelRadiusM: number;
  pulleyZM: number;
  isSingleBank: boolean;
  isBoxer: boolean;
  isV: boolean;
  halfBankRad: number;
}

export interface CrankWebPlacement3D {
  zPosM: number;
  thicknessM: number;
  throwDeg: number;
  isCenterFlyingWeb: boolean;
}

export interface CrankPinPlacement3D {
  cylinderNumbers: number[];
  zCenterM: number;
  lengthM: number;
  throwDeg: number;
  isSharedPin: boolean;
}

export interface CrankGeometrySpec3D {
  pins: CrankPinPlacement3D[];
  webs: CrankWebPlacement3D[];
  mainCapZPositionsM: number[];
  conRodBigEndWidthM: number;
  webThicknessM: number;
  centerWebThicknessM: number;
}

export type TurboUnitRole =
  | 'primary'
  | 'secondary'
  | 'bank_left'
  | 'bank_right'
  | 'power_turbine';

export interface TurboUnitMount {
  id: string;
  role: TurboUnitRole;
  /** 'turbocharger' has turbine + CHRA + compressor; 'power_turbine' is turbine-only mechanical flywheel drive (compound_turbo) */
  kind: 'turbocharger' | 'power_turbine';
  /** Which cylinder bank(s) supply exhaust gas to this unit */
  exhaustSourceBank: 0 | 1 | 'both';
  /** World-space housing center [x, y, z] in meters */
  positionM: [number, number, number];
  /** Conservative outer housing envelope radius (m) for clearance verification */
  envelopeRadiusM: number;
  /** Visual scale multiplier relative to boreM */
  scaleMultiplier: number;
  /** Exploded-view displacement vector [x, y, z] in meters */
  explodeOffsetM: [number, number, number];
  /** Rear flywheel gear-coupling target [x, y, z] for compound power_turbine */
  gearDriveTargetM?: [number, number, number];
  /** Hot-side turbine scroll facing direction along Z (-1 = rear turbine / front compressor) */
  turbineZSign: 1 | -1;
}

export interface IntercoolerMount {
  positionM: [number, number, number];
  widthM: number;
  heightM: number;
  depthM: number;
  finCount: number;
  explodeOffsetM: [number, number, number];
}

export interface TurboMountLayout {
  aspiration: AspirationType;
  mountingStyle: 'none' | 'inline_side' | 'v_valley' | 'v_outer' | 'boxer_rear_low';
  units: TurboUnitMount[];
  intercooler: IntercoolerMount | null;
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
  /** Connecting rod tilt angle around +Z in bank frame (rad) locking small end to wrist pin. */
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
  /** Live blackbody incandescence RGB [0..1] for exhaust manifolds & downpipe */
  exhaustGlowRgb: [number, number, number];
  /** Live blackbody incandescence RGB [0..1] for hot turbocharger turbine scroll */
  turboGlowRgb: [number, number, number];
  /** Fuel-specific combustion flame RGB [0..1] */
  combustionFlameRgb: [number, number, number];
}

function normDeg(deg: number, mod: number): number {
  const r = deg % mod;
  return r < 0 ? r + mod : r;
}

function angularDiffDeg(a: number, b: number): number {
  const d = Math.abs(normDeg(a - b + 180, 360) - 180);
  return d;
}

/**
 * Computes consistent parametric SI block, head, crankcase, oil pan, and flywheel metrics
 * shared across kinematics, collision clearance checks, and the 3D geometry builder.
 */
export function computeEngineBlockMetrics(
  config: EngineConfig,
  geometry: GeometrySummary,
): EngineBlockMetrics {
  const boreM = config.boreM;
  const strokeM = config.strokeM;
  const crankRadiusM = geometry.crankRadiusM;
  const conRodLengthM = config.conRodLengthM;
  const clearanceHeightM = strokeM / Math.max(6, config.compressionRatio - 1);
  const pistonCrownHeightM = boreM * 0.44;
  const deckHeightM = crankRadiusM + conRodLengthM + pistonCrownHeightM * 0.55 + clearanceHeightM;
  const headHeightM = boreM * 0.72;
  const valveCoverHeightM = boreM * 0.48;

  const isSingleBank = config.bankAngleDeg === 0;
  const isBoxer = config.bankAngleDeg === 180;
  const isV = !isSingleBank && !isBoxer;
  const halfBankRad = ((config.bankAngleDeg * Math.PI) / 180) * 0.5;

  // Multi-bank engines use 1.32*B pitch & 0.34*B bank stagger so split/shared crankpins,
  // flanking webs, center flying webs, and main bearing journals never interpenetrate.
  const borePitchM = isSingleBank ? boreM * 1.22 : boreM * 1.32;
  const bankStaggerM = isSingleBank ? 0 : boreM * 0.34;
  const pairsCount = isSingleBank ? geometry.cylinders : Math.ceil(geometry.cylinders / 2);
  const blockLengthM = pairsCount * borePitchM + boreM * (isSingleBank ? 0.52 : 0.62);

  const crankcaseWidthM = isBoxer ? boreM * 2.2 : isSingleBank ? boreM * 1.68 : boreM * 2.25;
  const crankcaseHeightM = crankRadiusM * 1.85 + boreM * 0.38;
  const oilPanHeightM = boreM * 0.82;
  const oilPanCenterY = -(crankcaseHeightM * 0.5 + oilPanHeightM * 0.5 + crankRadiusM * 0.1);
  // Deep rear sump extends an additional 0.65 * oilPanHeightM downward
  const oilPanBottomYM = oilPanCenterY - oilPanHeightM * 0.975;

  const flywheelZM = -(blockLengthM * 0.5 + boreM * 0.42);
  const flywheelRadiusM = boreM * 1.48;
  const pulleyZM = blockLengthM * 0.5 + boreM * 0.38;

  return {
    boreM,
    strokeM,
    crankRadiusM,
    conRodLengthM,
    clearanceHeightM,
    pistonCrownHeightM,
    deckHeightM,
    headHeightM,
    valveCoverHeightM,
    borePitchM,
    bankStaggerM,
    pairsCount,
    blockLengthM,
    crankcaseWidthM,
    crankcaseHeightM,
    oilPanHeightM,
    oilPanBottomYM,
    flywheelZM,
    flywheelRadiusM,
    pulleyZM,
    isSingleBank,
    isBoxer,
    isV,
    halfBankRad,
  };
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
  const m = computeEngineBlockMetrics(config, geometry);

  // Map cylinder number -> firing sequence index (0 .. n-1)
  const orderIdxByCyl = new Map<number, number>();
  geometry.firingOrder.forEach((cylNum, idx) => {
    orderIdxByCyl.set(cylNum, idx);
  });

  const layouts: CylinderLayout3D[] = [];

  for (let cyl = 1; cyl <= n; cyl++) {
    const firingIdx = orderIdxByCyl.get(cyl) ?? cyl - 1;
    const firingOffsetDeg = normDeg((firingIdx * 720) / n, 720);

    let bankIndex: 0 | 1 = 0;
    let bankTiltRad = 0;
    let zPosM = 0;

    if (m.isSingleBank) {
      bankIndex = 0;
      bankTiltRad = 0;
      zPosM = (cyl - 1 - (n - 1) / 2) * m.borePitchM;
    } else {
      const pairIdx = Math.floor((cyl - 1) / 2);
      bankIndex = cyl % 2 === 1 ? 0 : 1;
      // Bank 0 (odd cylinders): tilted -halfBankRad; Bank 1 (even cylinders): tilted +halfBankRad
      bankTiltRad = bankIndex === 0 ? -m.halfBankRad : m.halfBankRad;
      const baseZ = (pairIdx - (m.pairsCount - 1) / 2) * m.borePitchM;
      zPosM = baseZ + (bankIndex === 0 ? -m.bankStaggerM * 0.5 : m.bankStaggerM * 0.5);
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
 * Computes collision-free axial crankshaft layout (crankpins, outer webs, center flying webs
 * for split-pin V/Boxer throws, and main bearing caps) so webs never slice through adjacent
 * crankpins or connecting-rod big ends on any of the 9 architectures.
 */
export function computeCrankGeometrySpec(
  config: EngineConfig,
  geometry: GeometrySummary,
  cachedLayouts?: readonly CylinderLayout3D[],
): CrankGeometrySpec3D {
  const m = computeEngineBlockMetrics(config, geometry);
  const layouts =
    cachedLayouts && cachedLayouts.length === geometry.cylinders
      ? cachedLayouts
      : computeCylinderLayouts(config, geometry);

  const B = m.boreM;
  const webThicknessM = B * 0.13;
  const centerWebThicknessM = B * 0.10;
  const conRodBigEndWidthM = m.isSingleBank ? B * 0.24 : B * 0.17;
  const pins: CrankPinPlacement3D[] = [];
  const webs: CrankWebPlacement3D[] = [];
  const mainCapZPositionsM: number[] = [];

  if (m.isSingleBank) {
    const pinLenM = B * 0.34;
    for (let i = 0; i < layouts.length; i++) {
      const lay = layouts[i]!;
      pins.push({
        cylinderNumbers: [lay.cylinderNumber],
        zCenterM: lay.zPosM,
        lengthM: pinLenM,
        throwDeg: lay.crankThrowDeg,
        isSharedPin: false,
      });
      const webOff = pinLenM * 0.5 + webThicknessM * 0.5;
      webs.push(
        {
          zPosM: lay.zPosM - webOff,
          thicknessM: webThicknessM,
          throwDeg: lay.crankThrowDeg,
          isCenterFlyingWeb: false,
        },
        {
          zPosM: lay.zPosM + webOff,
          thicknessM: webThicknessM,
          throwDeg: lay.crankThrowDeg,
          isCenterFlyingWeb: false,
        },
      );
    }
    // N + 1 main bearing caps between cylinder bays and at front/rear bulkheads
    for (let i = 0; i <= m.pairsCount; i++) {
      const zCap = (i - m.pairsCount / 2) * m.borePitchM;
      mainCapZPositionsM.push(zCap);
    }
  } else {
    const singlePinLenM = B * 0.22;
    for (let pairIdx = 0; pairIdx < m.pairsCount; pairIdx++) {
      const c0 = layouts[pairIdx * 2];
      const c1 = layouts[pairIdx * 2 + 1];
      if (!c0) continue;

      if (!c1) {
        // Fallback if odd cylinder count ever occurs
        pins.push({
          cylinderNumbers: [c0.cylinderNumber],
          zCenterM: c0.zPosM,
          lengthM: singlePinLenM,
          throwDeg: c0.crankThrowDeg,
          isSharedPin: false,
        });
        const webOff = singlePinLenM * 0.5 + webThicknessM * 0.5;
        webs.push(
          {
            zPosM: c0.zPosM - webOff,
            thicknessM: webThicknessM,
            throwDeg: c0.crankThrowDeg,
            isCenterFlyingWeb: false,
          },
          {
            zPosM: c0.zPosM + webOff,
            thicknessM: webThicknessM,
            throwDeg: c0.crankThrowDeg,
            isCenterFlyingWeb: false,
          },
        );
        continue;
      }

      const pairCenterZ = (c0.zPosM + c1.zPosM) * 0.5;
      const isShared = angularDiffDeg(c0.crankThrowDeg, c1.crankThrowDeg) < 2.0;

      if (isShared) {
        // Shared wide V-bank crankpin carrying side-by-side connecting rods with no inner web
        const sharedLen = Math.abs(c1.zPosM - c0.zPosM) + singlePinLenM;
        pins.push({
          cylinderNumbers: [c0.cylinderNumber, c1.cylinderNumber],
          zCenterM: pairCenterZ,
          lengthM: sharedLen,
          throwDeg: c0.crankThrowDeg,
          isSharedPin: true,
        });
        const outerOff = sharedLen * 0.5 + webThicknessM * 0.5;
        webs.push(
          {
            zPosM: pairCenterZ - outerOff,
            thicknessM: webThicknessM,
            throwDeg: c0.crankThrowDeg,
            isCenterFlyingWeb: false,
          },
          {
            zPosM: pairCenterZ + outerOff,
            thicknessM: webThicknessM,
            throwDeg: c1.crankThrowDeg,
            isCenterFlyingWeb: false,
          },
        );
      } else {
        // Split-pin V or opposed Boxer: two distinct crankpins separated by one thin center flying web
        pins.push(
          {
            cylinderNumbers: [c0.cylinderNumber],
            zCenterM: c0.zPosM,
            lengthM: singlePinLenM,
            throwDeg: c0.crankThrowDeg,
            isSharedPin: false,
          },
          {
            cylinderNumbers: [c1.cylinderNumber],
            zCenterM: c1.zPosM,
            lengthM: singlePinLenM,
            throwDeg: c1.crankThrowDeg,
            isSharedPin: false,
          },
        );
        const outerWebOff = singlePinLenM * 0.5 + webThicknessM * 0.5;
        // Center flying web sits strictly between [c0.zPosM + 0.11B] and [c1.zPosM - 0.11B]
        // Gap is bankStaggerM - singlePinLenM = 0.34B - 0.22B = 0.12B > centerWebThicknessM (0.10B)
        const midThrow = normDeg(
          c0.crankThrowDeg + (((c1.crankThrowDeg - c0.crankThrowDeg + 540) % 360) - 180) * 0.5,
          360,
        );
        webs.push(
          {
            zPosM: c0.zPosM - outerWebOff,
            thicknessM: webThicknessM,
            throwDeg: c0.crankThrowDeg,
            isCenterFlyingWeb: false,
          },
          {
            zPosM: pairCenterZ,
            thicknessM: centerWebThicknessM,
            throwDeg: midThrow,
            isCenterFlyingWeb: true,
          },
          {
            zPosM: c1.zPosM + outerWebOff,
            thicknessM: webThicknessM,
            throwDeg: c1.crankThrowDeg,
            isCenterFlyingWeb: false,
          },
        );
      }
    }

    for (let i = 0; i <= m.pairsCount; i++) {
      const zCap = (i - m.pairsCount / 2) * m.borePitchM;
      mainCapZPositionsM.push(zCap);
    }
  }

  return {
    pins,
    webs,
    mainCapZPositionsM,
    conRodBigEndWidthM,
    webThicknessM,
    centerWebThicknessM,
  };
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

  // Exhaust lobe: EVO ~142 deg -> EVC ~374 deg (peak at 258 deg)
  const evo = 142 - durBonus * 0.5;
  const evc = 374 + durBonus * 0.5;
  let exhaustLift = 0;
  if (a >= evo && a <= evc) {
    const u = (a - evo) / (evc - evo);
    exhaustLift = 0.5 * (1 - Math.cos(2 * Math.PI * u));
  }

  // Intake lobe: IVO ~348 deg -> IVC ~578 deg (peak at 463 deg)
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
 * Pure blackbody incandescence RGB ramp [r, g, b] in [0..1] for glowing exhaust manifolds
 * and turbocharger turbine housings:
 * - <= 480 C (753.15 K): [0, 0, 0] (below Draper point, no visible thermal emission)
 * - 540 C: dull cherry red
 * - 680 C: glowing crimson-red
 * - 800 C+: bright incandescent orange
 */
export function computeExhaustGlowRgb(tempK: number): [number, number, number] {
  if (!Number.isFinite(tempK)) return [0, 0, 0];
  const tempC = tempK - 273.15;
  if (tempC <= 480) return [0, 0, 0];

  const stops: ReadonlyArray<{ c: number; r: number; g: number; b: number }> = [
    { c: 480, r: 0.0, g: 0.0, b: 0.0 },
    { c: 540, r: 0.24, g: 0.02, b: 0.0 },
    { c: 640, r: 0.62, g: 0.11, b: 0.01 },
    { c: 740, r: 0.92, g: 0.29, b: 0.03 },
    { c: 820, r: 1.0, g: 0.50, b: 0.09 },
    { c: 960, r: 1.0, g: 0.74, b: 0.26 },
  ];

  for (let i = 0; i < stops.length - 1; i++) {
    const s0 = stops[i]!;
    const s1 = stops[i + 1]!;
    if (tempC <= s1.c) {
      const t = (tempC - s0.c) / Math.max(1e-6, s1.c - s0.c);
      return [
        s0.r + (s1.r - s0.r) * t,
        s0.g + (s1.g - s0.g) * t,
        s0.b + (s1.b - s0.b) * t,
      ];
    }
  }
  const last = stops[stops.length - 1]!;
  return [last.r, last.g, last.b];
}

/**
 * Pure physically-inspired combustion flame color RGB [r, g, b] in [0..1] per fuel type:
 * - diesel: luminous soot-amber diffusion flame
 * - gasoline / ethanol_e85: warm golden-yellow premixed SI flame
 * - cng / lng_dual_fuel: vivid cobalt-blue methane flame
 * - hydrogen: pale cyan-violet lean H2 flame
 */
export function getCombustionFlameRgb(fuelType: FuelType): [number, number, number] {
  switch (fuelType) {
    case 'diesel':
      return [1.0, 0.54, 0.08];
    case 'gasoline':
      return [1.0, 0.78, 0.24];
    case 'ethanol_e85':
      return [0.96, 0.80, 0.34];
    case 'cng':
      return [0.16, 0.52, 1.0];
    case 'lng_dual_fuel':
      return [0.24, 0.58, 1.0];
    case 'hydrogen':
      return [0.68, 0.80, 1.0];
    default:
      return [1.0, 0.54, 0.08];
  }
}

/**
 * Distance from point (px, py, pz) to axis-aligned box [minX..maxX, minY..maxY, minZ..maxZ].
 * Returns positive distance outside box, 0 on surface, or negative penetration depth inside box.
 */
function signedDistPointToAabb(
  px: number,
  py: number,
  pz: number,
  minX: number,
  maxX: number,
  minY: number,
  maxY: number,
  minZ: number,
  maxZ: number,
): number {
  const dx = Math.max(minX - px, 0, px - maxX);
  const dy = Math.max(minY - py, 0, py - maxY);
  const dz = Math.max(minZ - pz, 0, pz - maxZ);
  if (dx > 0 || dy > 0 || dz > 0) {
    return Math.hypot(dx, dy, dz);
  }
  // Inside box: return negative distance to nearest face
  const insideX = Math.min(px - minX, maxX - px);
  const insideY = Math.min(py - minY, maxY - py);
  const insideZ = Math.min(pz - minZ, maxZ - pz);
  return -Math.min(insideX, insideY, insideZ);
}

/**
 * Computes exact signed minimum 3D clearance (m) between a sphere (centerM, radiusM) and
 * all structural engine solid volumes (crankcase, oil pan, tilted bank block jackets,
 * cylinder heads, and valve covers). Strictly > 0 means zero collision!
 */
export function computeSphereToEngineClearanceM(
  centerM: readonly [number, number, number],
  radiusM: number,
  config: EngineConfig,
  geometry: GeometrySummary,
): number {
  const m = computeEngineBlockMetrics(config, geometry);
  const layouts = computeCylinderLayouts(config, geometry);
  const B = m.boreM;
  const [cx, cy, cz] = centerM;

  let minSignedClearance = Number.POSITIVE_INFINITY;

  // 1. Crankcase lower skirt (world-aligned AABB)
  const ccCenterY = -m.crankRadiusM * 0.12;
  const dCrankcase =
    signedDistPointToAabb(
      cx,
      cy,
      cz,
      -m.crankcaseWidthM * 0.5,
      m.crankcaseWidthM * 0.5,
      ccCenterY - m.crankcaseHeightM * 0.5,
      ccCenterY + m.crankcaseHeightM * 0.5,
      -m.blockLengthM * 0.5,
      m.blockLengthM * 0.5,
    ) - radiusM;
  minSignedClearance = Math.min(minSignedClearance, dCrankcase);

  // 2. Oil pan + sump (world-aligned AABB)
  const dOilPan =
    signedDistPointToAabb(
      cx,
      cy,
      cz,
      -m.crankcaseWidthM * 0.47,
      m.crankcaseWidthM * 0.47,
      m.oilPanBottomYM,
      ccCenterY - m.crankcaseHeightM * 0.5,
      -m.blockLengthM * 0.48,
      m.blockLengthM * 0.48,
    ) - radiusM;
  minSignedClearance = Math.min(minSignedClearance, dOilPan);

  // 3. Per-bank OBBs (block jacket, cylinder head, valve cover) transformed into each bank's frame
  const bankIndices: ReadonlyArray<0 | 1> = m.isSingleBank ? [0] : [0, 1];
  for (const bIdx of bankIndices) {
    const bankCyls = layouts.filter((c) => c.bankIndex === bIdx);
    if (bankCyls.length === 0) continue;
    const tiltRad = bankCyls[0]!.bankTiltRad;
    const bankZMin = Math.min(...bankCyls.map((c) => c.zPosM));
    const bankZMax = Math.max(...bankCyls.map((c) => c.zPosM));
    const bankCenterZ = (bankZMin + bankZMax) * 0.5;
    const bankLenZ = Math.max(B * 1.5, bankZMax - bankZMin + B * 1.45);

    // Transform world point (cx, cy) into bankRoot local frame (inverse of bankRoot.rotation.z = -tiltRad)
    const cosT = Math.cos(tiltRad);
    const sinT = Math.sin(tiltRad);
    const lx = cx * cosT - cy * sinT;
    const ly = cx * sinT + cy * cosT;
    const lz = cz;

    const jacketH = Math.max(B * 0.8, m.deckHeightM - m.crankRadiusM * 0.95);
    const dJacket =
      signedDistPointToAabb(
        lx,
        ly,
        lz,
        -B * 0.72,
        B * 0.72,
        m.deckHeightM - jacketH,
        m.deckHeightM,
        bankCenterZ - bankLenZ * 0.5,
        bankCenterZ + bankLenZ * 0.5,
      ) - radiusM;
    minSignedClearance = Math.min(minSignedClearance, dJacket);

    const dHead =
      signedDistPointToAabb(
        lx,
        ly,
        lz,
        -B * 0.76,
        B * 0.76,
        m.deckHeightM,
        m.deckHeightM + m.headHeightM,
        bankCenterZ - bankLenZ * 0.505,
        bankCenterZ + bankLenZ * 0.505,
      ) - radiusM;
    minSignedClearance = Math.min(minSignedClearance, dHead);

    const dCover =
      signedDistPointToAabb(
        lx,
        ly,
        lz,
        -B * 0.66,
        B * 0.66,
        m.deckHeightM + m.headHeightM,
        m.deckHeightM + m.headHeightM + m.valveCoverHeightM,
        bankCenterZ - bankLenZ * 0.48,
        bankCenterZ + bankLenZ * 0.48,
      ) - radiusM;
    minSignedClearance = Math.min(minSignedClearance, dCover);
  }

  return minSignedClearance;
}

/**
 * Pure parametric turbocharger, compound power-turbine, and front intercooler mounting solver.
 * Guarantees collision-free clearance against cylinder heads, valve covers, block jackets,
 * crankcase, and oil pan across ALL 9 engine layouts × 6 aspirations (incl. turbine-only
 * rear flywheel power-turbine gear drive for `compound_turbo`).
 */
export function computeTurboMountLayout(
  config: EngineConfig,
  geometry: GeometrySummary,
): TurboMountLayout {
  const m = computeEngineBlockMetrics(config, geometry);
  const B = m.boreM;
  const sizeMod = Math.pow(Math.max(0.5, config.turboSizeFactor ?? 1.0), 0.45);
  const envRadius = (scale: number, isPowerTurbine = false) =>
    B * scale * sizeMod * (isPowerTurbine ? 0.76 : 0.86);

  if (config.aspiration === 'naturally_aspirated') {
    return {
      aspiration: config.aspiration,
      mountingStyle: 'none',
      units: [],
      intercooler: null,
    };
  }

  const units: TurboUnitMount[] = [];
  let mountingStyle: TurboMountLayout['mountingStyle'] = 'inline_side';

  // Exact bank Z bounds for clean rear placement on Boxer & compound V-engines
  const layouts = computeCylinderLayouts(config, geometry);
  let minBankZ = -m.blockLengthM * 0.5;
  for (const bIdx of m.isSingleBank ? [0 as const] : [0 as const, 1 as const]) {
    const bankCyls = layouts.filter((c) => c.bankIndex === bIdx);
    if (bankCyls.length === 0) continue;
    const zMin = Math.min(...bankCyls.map((c) => c.zPosM));
    const zMax = Math.max(...bankCyls.map((c) => c.zPosM));
    const bankCenterZ = (zMin + zMax) * 0.5;
    const bankLenZ = Math.max(B * 1.5, zMax - zMin + B * 1.45);
    minBankZ = Math.min(minBankZ, bankCenterZ - bankLenZ * 0.505);
  }

  const topLocalY = m.deckHeightM + m.headHeightM + m.valveCoverHeightM;

  if (m.isSingleBank) {
    /* -------------------- INLINE (I3, I4, I5, I6): OUTER HOT-SIDE (+X) -------------------- */
    mountingStyle = 'inline_side';
    const turboY = m.deckHeightM + m.headHeightM * 0.32;

    if (config.aspiration === 'twin_turbo') {
      const sc = 0.86;
      const r = envRadius(sc);
      const sideX = B * 0.76 + r + B * 0.62;
      const zOff = Math.max(m.blockLengthM * 0.24, r * 1.15);
      units.push(
        {
          id: 'turbo-front',
          role: 'primary',
          kind: 'turbocharger',
          exhaustSourceBank: 0,
          positionM: [sideX, turboY, zOff],
          envelopeRadiusM: r,
          scaleMultiplier: sc,
          explodeOffsetM: [B * 2.2, B * 0.75, B * 0.65],
          turbineZSign: -1,
        },
        {
          id: 'turbo-rear',
          role: 'secondary',
          kind: 'turbocharger',
          exhaustSourceBank: 0,
          positionM: [sideX, turboY, -zOff],
          envelopeRadiusM: r,
          scaleMultiplier: sc,
          explodeOffsetM: [B * 2.2, B * 0.75, -B * 0.65],
          turbineZSign: -1,
        },
      );
    } else if (config.aspiration === 'sequential_turbo') {
      const sc1 = 0.76;
      const sc2 = 1.04;
      const r1 = envRadius(sc1);
      const r2 = envRadius(sc2);
      const sideX1 = B * 0.76 + r1 + B * 0.58;
      const sideX2 = B * 0.76 + r2 + B * 0.64;
      const zOff = Math.max(m.blockLengthM * 0.22, (r1 + r2) * 0.62);
      units.push(
        {
          id: 'turbo-seq-hp',
          role: 'primary',
          kind: 'turbocharger',
          exhaustSourceBank: 0,
          positionM: [sideX1, turboY + B * 0.22, zOff],
          envelopeRadiusM: r1,
          scaleMultiplier: sc1,
          explodeOffsetM: [B * 2.1, B * 0.9, B * 0.65],
          turbineZSign: -1,
        },
        {
          id: 'turbo-seq-lp',
          role: 'secondary',
          kind: 'turbocharger',
          exhaustSourceBank: 0,
          positionM: [sideX2, turboY - B * 0.16, -zOff],
          envelopeRadiusM: r2,
          scaleMultiplier: sc2,
          explodeOffsetM: [B * 2.4, B * 0.55, -B * 0.65],
          turbineZSign: -1,
        },
      );
    } else if (config.aspiration === 'compound_turbo') {
      const scPrim = 1.06;
      const rPrim = envRadius(scPrim);
      const sideX = B * 0.76 + rPrim + B * 0.62;
      const scPt = 0.80;
      const rPt = envRadius(scPt, true);
      const ptX = Math.max(
        m.crankcaseWidthM * 0.5 + rPt + B * 0.48,
        m.flywheelRadiusM + rPt + B * 0.24,
      );
      const ptY = Math.max(B * 0.15, m.crankRadiusM * 0.55);
      const ptZ = -(m.blockLengthM * 0.5 + B * 0.08);
      units.push(
        {
          id: 'turbo-compound-primary',
          role: 'primary',
          kind: 'turbocharger',
          exhaustSourceBank: 0,
          positionM: [sideX, turboY + B * 0.12, m.blockLengthM * 0.16],
          envelopeRadiusM: rPrim,
          scaleMultiplier: scPrim,
          explodeOffsetM: [B * 2.3, B * 0.85, B * 0.45],
          turbineZSign: -1,
        },
        {
          id: 'power-turbine-compound',
          role: 'power_turbine',
          kind: 'power_turbine',
          exhaustSourceBank: 0,
          positionM: [ptX, ptY, ptZ],
          envelopeRadiusM: rPt,
          scaleMultiplier: scPt,
          explodeOffsetM: [B * 2.0, -B * 0.3, -B * 1.1],
          gearDriveTargetM: [0, 0, m.flywheelZM],
          turbineZSign: -1,
        },
      );
    } else {
      // single_turbo or vgt_turbo
      const sc = 1.12;
      const r = envRadius(sc);
      const sideX = B * 0.76 + r + B * 0.62;
      units.push({
        id: config.aspiration === 'vgt_turbo' ? 'turbo-vgt' : 'turbo-single',
        role: 'primary',
        kind: 'turbocharger',
        exhaustSourceBank: 0,
        positionM: [sideX, turboY, 0],
        envelopeRadiusM: r,
        scaleMultiplier: sc,
        explodeOffsetM: [B * 2.3, B * 0.85, 0],
        turbineZSign: -1,
      });
    }
  } else if (m.isBoxer) {
    /* -------------------- BOXER (180°): REAR-LOW BEHIND BANKS -------------------- */
    mountingStyle = 'boxer_rear_low';

    if (config.aspiration === 'twin_turbo') {
      const sc = 0.86;
      const r = envRadius(sc);
      const sideX = Math.max(B * 2.2, m.flywheelRadiusM + r + B * 0.34);
      const rearZ = minBankZ - r - B * 0.32;
      units.push(
        {
          id: 'turbo-boxer-left',
          role: 'bank_left',
          kind: 'turbocharger',
          exhaustSourceBank: 0,
          positionM: [-sideX, -B * 0.34, rearZ],
          envelopeRadiusM: r,
          scaleMultiplier: sc,
          explodeOffsetM: [-B * 1.8, -B * 0.5, -B * 1.5],
          turbineZSign: -1,
        },
        {
          id: 'turbo-boxer-right',
          role: 'bank_right',
          kind: 'turbocharger',
          exhaustSourceBank: 1,
          positionM: [sideX, -B * 0.34, rearZ],
          envelopeRadiusM: r,
          scaleMultiplier: sc,
          explodeOffsetM: [B * 1.8, -B * 0.5, -B * 1.5],
          turbineZSign: -1,
        },
      );
    } else if (config.aspiration === 'sequential_turbo') {
      const sc1 = 0.76;
      const sc2 = 1.00;
      const r1 = envRadius(sc1);
      const r2 = envRadius(sc2);
      const leftX = Math.max(B * 2.1, m.flywheelRadiusM + r1 + B * 0.34);
      const rightX = Math.max(B * 2.25, m.flywheelRadiusM + r2 + B * 0.36);
      const rearZ1 = minBankZ - r1 - B * 0.32;
      const rearZ2 = minBankZ - r2 - B * 0.34;
      units.push(
        {
          id: 'turbo-boxer-seq-hp',
          role: 'primary',
          kind: 'turbocharger',
          exhaustSourceBank: 0,
          positionM: [-leftX, -B * 0.25, rearZ1],
          envelopeRadiusM: r1,
          scaleMultiplier: sc1,
          explodeOffsetM: [-B * 1.8, -B * 0.4, -B * 1.5],
          turbineZSign: -1,
        },
        {
          id: 'turbo-boxer-seq-lp',
          role: 'secondary',
          kind: 'turbocharger',
          exhaustSourceBank: 1,
          positionM: [rightX, -B * 0.35, rearZ2],
          envelopeRadiusM: r2,
          scaleMultiplier: sc2,
          explodeOffsetM: [B * 1.9, -B * 0.5, -B * 1.6],
          turbineZSign: -1,
        },
      );
    } else if (config.aspiration === 'compound_turbo') {
      const scPrim = 1.02;
      const rPrim = envRadius(scPrim);
      const scPt = 0.80;
      const rPt = envRadius(scPt, true);
      const rightX = Math.max(B * 2.25, m.flywheelRadiusM + rPrim + B * 0.36);
      const leftX = Math.max(B * 2.0, m.flywheelRadiusM + rPt + B * 0.32);
      const rearZPrim = minBankZ - rPrim - B * 0.32;
      const rearZPt = minBankZ - rPt - B * 0.30;
      units.push(
        {
          id: 'turbo-boxer-compound-primary',
          role: 'primary',
          kind: 'turbocharger',
          exhaustSourceBank: 'both',
          positionM: [rightX, -B * 0.28, rearZPrim],
          envelopeRadiusM: rPrim,
          scaleMultiplier: scPrim,
          explodeOffsetM: [B * 1.9, -B * 0.45, -B * 1.5],
          turbineZSign: -1,
        },
        {
          id: 'power-turbine-boxer-compound',
          role: 'power_turbine',
          kind: 'power_turbine',
          exhaustSourceBank: 'both',
          positionM: [-leftX, -B * 0.10, rearZPt],
          envelopeRadiusM: rPt,
          scaleMultiplier: scPt,
          explodeOffsetM: [-B * 1.7, -B * 0.35, -B * 1.5],
          gearDriveTargetM: [0, 0, m.flywheelZM],
          turbineZSign: -1,
        },
      );
    } else {
      // single_turbo / vgt_turbo
      const sc = 1.06;
      const r = envRadius(sc);
      const sideX = Math.max(B * 2.25, m.flywheelRadiusM + r + B * 0.36);
      const rearZ = minBankZ - r - B * 0.34;
      units.push({
        id: config.aspiration === 'vgt_turbo' ? 'turbo-boxer-vgt' : 'turbo-boxer-single',
        role: 'primary',
        kind: 'turbocharger',
        exhaustSourceBank: 'both',
        positionM: [sideX, -B * 0.28, rearZ],
        envelopeRadiusM: r,
        scaleMultiplier: sc,
        explodeOffsetM: [B * 1.9, -B * 0.45, -B * 1.5],
        turbineZSign: -1,
      });
    }
  } else {
    /* -------------------- V-ENGINES (V6 60°, V8 90°, V10 72°, V12 60°) -------------------- */
    const cosH = Math.cos(m.halfBankRad);
    const sinH = Math.sin(m.halfBankRad);
    // Highest world-Y point of the tilted valve covers
    const maxCoverWorldY = B * 0.66 * sinH + topLocalY * cosH;

    // Analytical high-valley Y clearing both tilted banks' inner walls (lx = -0.76*B) and cover tops
    const computeValleyClearY = (r: number) => {
      const innerWallClearY = (B * 0.76 + r + B * 0.34) / Math.max(0.35, sinH);
      const overTopClearY = maxCoverWorldY + r + B * 0.28;
      return Math.min(overTopClearY, Math.max(m.deckHeightM * cosH * 0.95, innerWallClearY));
    };

    if (config.aspiration === 'twin_turbo') {
      // Symmetric outer-bank twin turbos tucked right outside each bank's exhaust collector
      mountingStyle = 'v_outer';
      const sc = 0.88;
      const r = envRadius(sc);
      const localLx = B * 0.76 + r + B * 0.42;
      const localLy = m.deckHeightM * 0.94;
      const worldX = localLx * cosH + localLy * sinH;
      const worldY = Math.max(m.crankRadiusM * 0.6, -localLx * sinH + localLy * cosH);

      units.push(
        {
          id: 'turbo-v-left',
          role: 'bank_left',
          kind: 'turbocharger',
          exhaustSourceBank: 0,
          positionM: [-worldX, worldY, 0],
          envelopeRadiusM: r,
          scaleMultiplier: sc,
          explodeOffsetM: [-B * 2.3, B * 0.75, 0],
          turbineZSign: -1,
        },
        {
          id: 'turbo-v-right',
          role: 'bank_right',
          kind: 'turbocharger',
          exhaustSourceBank: 1,
          positionM: [worldX, worldY, 0],
          envelopeRadiusM: r,
          scaleMultiplier: sc,
          explodeOffsetM: [B * 2.3, B * 0.75, 0],
          turbineZSign: -1,
        },
      );
    } else if (config.aspiration === 'sequential_turbo') {
      // High-V tandem sequential pair above the V-valley clearing both banks
      mountingStyle = 'v_valley';
      const sc1 = 0.76;
      const sc2 = 1.02;
      const r1 = envRadius(sc1);
      const r2 = envRadius(sc2);
      const y1 = computeValleyClearY(r1);
      const y2 = computeValleyClearY(r2);
      const zOff = Math.max(m.blockLengthM * 0.22, (r1 + r2) * 0.62);

      units.push(
        {
          id: 'turbo-v-seq-hp',
          role: 'primary',
          kind: 'turbocharger',
          exhaustSourceBank: 'both',
          positionM: [0, y1, zOff],
          envelopeRadiusM: r1,
          scaleMultiplier: sc1,
          explodeOffsetM: [0, B * 2.4, B * 0.75],
          turbineZSign: -1,
        },
        {
          id: 'turbo-v-seq-lp',
          role: 'secondary',
          kind: 'turbocharger',
          exhaustSourceBank: 'both',
          positionM: [0, y2, -zOff],
          envelopeRadiusM: r2,
          scaleMultiplier: sc2,
          explodeOffsetM: [0, B * 2.6, -B * 0.75],
          turbineZSign: -1,
        },
      );
    } else if (config.aspiration === 'compound_turbo') {
      // High-V primary turbocharger + true turbine-only rear flywheel mechanical power turbine
      mountingStyle = 'v_valley';
      const scPrim = 1.08;
      const rPrim = envRadius(scPrim);
      const yPrim = computeValleyClearY(rPrim);
      const scPt = 0.80;
      const rPt = envRadius(scPt, true);
      const ptX = Math.max(
        m.crankcaseWidthM * 0.5 + rPt + B * 0.42,
        m.flywheelRadiusM + rPt + B * 0.24,
      );
      const ptY = Math.max(B * 0.15, m.crankRadiusM * 0.45);
      const ptZ = minBankZ - rPt - B * 0.26;

      units.push(
        {
          id: 'turbo-v-compound-primary',
          role: 'primary',
          kind: 'turbocharger',
          exhaustSourceBank: 'both',
          positionM: [0, yPrim, m.blockLengthM * 0.08],
          envelopeRadiusM: rPrim,
          scaleMultiplier: scPrim,
          explodeOffsetM: [0, B * 2.5, B * 0.4],
          turbineZSign: -1,
        },
        {
          id: 'power-turbine-v-compound',
          role: 'power_turbine',
          kind: 'power_turbine',
          exhaustSourceBank: 'both',
          positionM: [ptX, ptY, ptZ],
          envelopeRadiusM: rPt,
          scaleMultiplier: scPt,
          explodeOffsetM: [B * 1.9, -B * 0.25, -B * 1.4],
          gearDriveTargetM: [0, 0, m.flywheelZM],
          turbineZSign: -1,
        },
      );
    } else {
      // Single / VGT high-valley mount (Scania V8 style)
      mountingStyle = 'v_valley';
      const sc = 1.12;
      const r = envRadius(sc);
      const yVal = computeValleyClearY(r);
      units.push({
        id: config.aspiration === 'vgt_turbo' ? 'turbo-v-vgt' : 'turbo-v-single',
        role: 'primary',
        kind: 'turbocharger',
        exhaustSourceBank: 'both',
        positionM: [0, yVal, -m.blockLengthM * 0.12],
        envelopeRadiusM: r,
        scaleMultiplier: sc,
        explodeOffsetM: [0, B * 2.5, -B * 0.4],
        turbineZSign: -1,
      });
    }
  }

  // Front air-to-air intercooler mounted cleanly ahead of the front damper pulley (+Z)
  const icEff = Math.max(0, Math.min(0.95, config.intercoolerEfficiency ?? 0));
  let intercooler: IntercoolerMount | null = null;
  if (icEff > 0.05) {
    const effScale = 0.72 + 0.42 * icEff;
    const widthM = (m.isBoxer ? B * 3.8 : m.isSingleBank ? B * 2.4 : B * 3.3) * effScale;
    const heightM = B * (1.55 + 0.95 * icEff);
    const depthM = B * (0.28 + 0.30 * icEff);
    const pulleyFrontZ = m.pulleyZM + B * 0.22;
    const icZ = pulleyFrontZ + depthM * 0.5 + B * 0.72;
    const icY = m.isBoxer ? B * 0.20 : m.deckHeightM * 0.46;
    const finCount = Math.max(10, Math.min(24, Math.round(10 + 14 * icEff)));
    intercooler = {
      positionM: [0, icY, icZ],
      widthM,
      heightM,
      depthM,
      finCount,
      explodeOffsetM: [0, 0, B * 2.2],
    };
  }

  return {
    aspiration: config.aspiration,
    mountingStyle,
    units,
    intercooler,
  };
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
 * turbo rotor velocity, live EGT blackbody glow, fuel flame color, and 8-node thermal palette.
 * Accepts optional precomputed `cachedLayouts` to eliminate 60-120 Hz per-frame layout allocations.
 */
export function evaluateEngineVisualFrame(
  config: EngineConfig,
  geometry: GeometrySummary,
  crankAngle720Deg: number,
  op: OperatingPointResult,
  thermalNodes?: ThermalNodesState,
  cachedLayouts?: readonly CylinderLayout3D[],
): EngineVisualFrame {
  const layouts =
    cachedLayouts && cachedLayouts.length === geometry.cylinders
      ? cachedLayouts
      : computeCylinderLayouts(config, geometry);
  const m = computeEngineBlockMetrics(config, geometry);
  const theta720 = normDeg(crankAngle720Deg, 720);
  const R = m.crankRadiusM;
  const L = m.conRodLengthM;

  const isCombusting = op.fuelMassFlowKgS > 1e-6 && op.torqueNm > -50;
  const loadFlashScale = isCombusting ? Math.min(1, 0.28 + 0.72 * op.throttle) : 0;

  const cylinders: CylinderDynamicVisualState[] = new Array(layouts.length);
  for (let i = 0; i < layouts.length; i++) {
    const lay = layouts[i]!;
    const cylAngle720 = normDeg(theta720 - lay.firingOffsetDeg, 720);
    const cylAngle360 = cylAngle720 % 360;
    const strokePhase = Math.min(3, Math.floor(cylAngle720 / 180)) as 0 | 1 | 2 | 3;
    const kin = sampleCrankKinematics(geometry, op.rpm, cylAngle360);

    const phiRad = (cylAngle360 * Math.PI) / 180;
    const crankPinLocalXM = R * Math.sin(phiRad);
    const crankPinLocalYM = R * Math.cos(phiRad);
    const wristPinRadiusM = R + L - kin.pistonPositionFromTdcM;
    // Positive Z rotation maps local +Y vector (0, L) to (-L*sin(a), L*cos(a)),
    // locking the small end onto (0, wristPinRadiusM) from crankpin (crankPinLocalXM, crankPinLocalYM).
    const conRodAngleRad = Math.atan2(
      crankPinLocalXM,
      Math.max(1e-5, wristPinRadiusM - crankPinLocalYM),
    );

    const { intakeLift, exhaustLift } = computeValveLiftFraction(
      cylAngle720,
      config.camProfile,
    );

    // Combustion flame flash peaks ~16 deg ATDC and decays smoothly by 95 deg ATDC
    let combustionFlash = 0;
    if (loadFlashScale > 0 && cylAngle720 >= 0 && cylAngle720 <= 95) {
      if (cylAngle720 < 16) {
        combustionFlash = (cylAngle720 / 16) * loadFlashScale;
      } else {
        combustionFlash = Math.pow(1 - (cylAngle720 - 16) / 79, 1.8) * loadFlashScale;
      }
    }

    cylinders[i] = {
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
  }

  const thermal = thermalNodes ?? estimateSteadyThermalNodes(op);

  return {
    crankAngle720Deg: theta720,
    camAngleDeg: normDeg(theta720 * 0.5, 360),
    borePitchM: m.borePitchM,
    blockLengthM: m.blockLengthM,
    deckHeightM: m.deckHeightM,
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
    exhaustGlowRgb: computeExhaustGlowRgb(thermal.exhaustSystemTempK),
    turboGlowRgb: computeExhaustGlowRgb(thermal.turboHousingTempK),
    combustionFlameRgb: getCombustionFlameRgb(config.fuelType),
  };
}
