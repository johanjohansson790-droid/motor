import { FUEL_SPECS } from '../constants';
import {
  clamp,
  computeGeometry,
  sanitizeEcuCalibrationCore,
  sanitizeEngineConfig,
} from '../design/geometry';
import type {
  EcuCalibration,
  EngineConfig,
  ThermalNodesState,
} from '../types';

export const ECU_DEFAULT_LOAD_AXIS = [0.1, 0.25, 0.45, 0.65, 0.85, 1.0];

/**
 * Validates and sanitizes an untrusted/imported ECU calibration object against an EngineConfig.
 * Clamps axis lengths, enforces strictly ascending breakpoints, rejects non-finite numbers,
 * and falls back cleanly without throwing on corrupted backups.
 */
export function sanitizeEcuCalibration(
  raw: unknown,
  config: EngineConfig,
): EcuCalibration | undefined {
  const safeConfig = sanitizeEngineConfig({ ...config, ecuCalibration: undefined });
  return sanitizeEcuCalibrationCore(raw, safeConfig);
}

/**
 * Helper to build 8 strictly ascending RPM breakpoints that land cleanly on
 * CI / H2 governor knees (`powerKneeRpm`, `governedPeakPowerRpm`) when present.
 */
function buildDefaultRpmAxis(
  idleRpm: number,
  governedPeakPowerRpm: number,
  redlineRpm: number,
  powerKneeRpm: number | null,
): number[] {
  if (
    powerKneeRpm !== null &&
    powerKneeRpm > idleRpm + 120 &&
    governedPeakPowerRpm > powerKneeRpm + 40 &&
    redlineRpm > governedPeakPowerRpm + 20
  ) {
    const lowSpan = powerKneeRpm - idleRpm;
    const rawAxis = [
      Math.round(idleRpm),
      Math.round((idleRpm + lowSpan * 0.25) / 5) * 5,
      Math.round((idleRpm + lowSpan * 0.5) / 5) * 5,
      Math.round((idleRpm + lowSpan * 0.75) / 5) * 5,
      Math.round(powerKneeRpm),
      Math.round((powerKneeRpm + governedPeakPowerRpm) * 0.5),
      Math.round(governedPeakPowerRpm),
      Math.round(redlineRpm),
    ];
    // Guarantee strictly ascending
    for (let i = 1; i < rawAxis.length; i++) {
      if (rawAxis[i]! <= rawAxis[i - 1]!) {
        rawAxis[i] = rawAxis[i - 1]! + 10;
      }
    }
    return rawAxis;
  }

  const rpmAxis: number[] = [];
  const rpmCount = 8;
  for (let i = 0; i < rpmCount; i++) {
    const frac = i / (rpmCount - 1);
    const val = Math.round((idleRpm + (redlineRpm - idleRpm) * frac) / 25) * 25;
    rpmAxis.push(i === 0 ? val : Math.max(rpmAxis[i - 1]! + 25, val));
  }
  return rpmAxis;
}

/**
 * Generates a physically coherent default 8x6 RPM x Load ECU calibration directly
 * from an engine's scalar design parameters. Enabling ECU Tuning therefore starts
 * smoothly at the engine's exact stock tune (< 1% delta across RPM & load) without sudden jumps.
 */
export function generateDefaultEcuCalibration(rawConfig: EngineConfig): EcuCalibration {
  const config = sanitizeEngineConfig(rawConfig);
  const fuelSpec = FUEL_SPECS[config.fuelType] ?? FUEL_SPECS.diesel;
  const isSI = fuelSpec.cycleType === 'spark_ignition';
  const isHydrogen = fuelSpec.id === 'hydrogen';
  const geom = computeGeometry(config);

  const ciPowerKneeRpm = Math.max(
    config.idleRpm + 450,
    Math.round(config.governedPeakPowerRpm * 0.84),
  );
  const h2PowerKneeRpm = Math.max(
    config.idleRpm + 450,
    Math.round(config.governedPeakPowerRpm * 0.80),
  );
  const activeKneeRpm = isHydrogen ? h2PowerKneeRpm : isSI ? null : ciPowerKneeRpm;

  const rpmAxis = buildDefaultRpmAxis(
    config.idleRpm,
    config.governedPeakPowerRpm,
    config.redlineRpm,
    activeKneeRpm,
  );

  // For H2 ultra-lean quality-governed engines, place breakpoints cleanly across part-load & lambda knee
  // so 2D interpolation tracks stock boost & fueling within < 1.0% across [0.1, 1.0].
  let loadAxis: number[];
  if (isHydrogen) {
    const h2LambdaKnee = Number(
      clamp(Math.pow(config.minLambda / 4.55, 1 / 0.78), 0.34, 0.50).toFixed(2),
    );
    loadAxis = [0.1, 0.3, h2LambdaKnee, 0.55, 0.78, 1.0];
  } else {
    loadAxis = [...ECU_DEFAULT_LOAD_AXIS];
  }

  const ciPlateauAtRated = Math.pow(
    ciPowerKneeRpm / Math.max(1, config.governedPeakPowerRpm),
    0.88,
  );
  const h2PlateauAtRated = Math.pow(
    h2PowerKneeRpm / Math.max(1, config.governedPeakPowerRpm),
    0.85,
  );
  const ciRailScale = Math.min(1.06, Math.sqrt(config.injectionPressurePa / 220e6));
  const siRailScale = clamp(Math.sqrt(config.injectionPressurePa / 10e6), 0.65, 1.35);

  const fuelMapKg: number[][] = [];
  const boostTargetMapPa: number[][] = [];
  const timingMapDegBTDC: number[][] = [];
  const railPressureMapPa: number[][] = [];
  const lambdaTargetMap: number[][] = [];
  const torqueLimitNm: number[] = [];
  const engineBrakeMapFraction: number[] = [];

  // Generous stock torque ceiling (~36 bar BMEP) so unmodified stock maps never clip prematurely
  const nominalTorqueCeiling =
    Math.round(((36e5 * geom.totalDisplacementM3) / (4 * Math.PI)) / 50) * 50;

  for (let r = 0; r < rpmAxis.length; r++) {
    const rpm = rpmAxis[r]!;
    const speedFrac = (rpm - config.idleRpm) / Math.max(400, config.redlineRpm - config.idleRpm);

    // Match exact fuel-specific stock governor shape in ecuModel.ts:
    // - CI: 0.84 power knee + rated overrun taper
    // - H2: 0.80 power knee + rated overrun taper
    // - SI (Gasoline / E85 / CNG): flat 1.0 up to redline (no CI 0.84 knee!)
    let govFactor = 1.0;
    if (isHydrogen) {
      if (rpm > config.governedPeakPowerRpm) {
        const band = Math.max(150, config.redlineRpm - config.governedPeakPowerRpm);
        const frac = Math.min(1, (rpm - config.governedPeakPowerRpm) / band);
        govFactor = h2PlateauAtRated * (1 - 0.40 * Math.pow(frac, 1.2));
      } else if (rpm > h2PowerKneeRpm) {
        govFactor = Math.pow(h2PowerKneeRpm / rpm, 0.85);
      }
    } else if (!isSI) {
      if (rpm > config.governedPeakPowerRpm) {
        const band = Math.max(150, config.redlineRpm - config.governedPeakPowerRpm);
        const frac = Math.min(1, (rpm - config.governedPeakPowerRpm) / band);
        govFactor = ciPlateauAtRated * (1 - 0.42 * Math.pow(frac, 1.25));
      } else if (rpm > ciPowerKneeRpm) {
        govFactor = Math.pow(ciPowerKneeRpm / rpm, 0.88);
      }
    }

    const fuelRow: number[] = [];
    const boostRow: number[] = [];
    const timingRow: number[] = [];
    const railRow: number[] = [];
    const lambdaRow: number[] = [];

    for (let l = 0; l < loadAxis.length; l++) {
      const load = loadAxis[l]!;

      // Fuel mass per cylinder (kg):
      // - CI: exact stock fuel demand with railScale baked in
      // - H2: injector cap tapered by H2 powerKneeRpm governor
      // - SI non-H2: injector hydraulic capacity cap (no CI knee)
      const fuelKg = isHydrogen
        ? config.maxFuelPerCycleKg * govFactor
        : isSI
          ? config.maxFuelPerCycleKg * 1.35 * siRailScale
          : config.maxFuelPerCycleKg * ciRailScale * Math.pow(load, 1.08) * govFactor;
      fuelRow.push(Number(fuelKg.toPrecision(5)));

      // Boost target map (Pa gauge) already includes load^1.35 shaping;
      // turboModel applies spoolRpmFactor * overspeedTaper without a second load^1.35 pass.
      const boostPa =
        config.aspiration === 'naturally_aspirated'
          ? 0
          : config.targetBoostPa * Math.pow(load, 1.35);
      boostRow.push(Math.round(boostPa));

      // Anchor default stock timing & rail pressure cleanly to engine design scalars
      timingRow.push(Number(config.injectionTimingDegBTDC.toFixed(1)));
      railRow.push(Math.round(config.injectionPressurePa));

      // Lambda target:
      // - H2-ICE: ultra-lean quality-governed with H2 powerKneeRpm governor baked into lambda target
      // - SI (Gasoline/E85/CNG): stoichiometric (1.00) at cruise, WOT enrichment >= 85% load
      // - CI: smoke floor matching config.minLambda at WOT, slightly leaner margin at light load
      const lambdaVal = isHydrogen
        ? clamp(
            Math.min(4.55, config.minLambda / Math.max(0.20, Math.pow(load, 0.78))) /
              Math.max(0.35, govFactor),
            1.30,
            6.0,
          )
        : isSI
          ? load >= 0.85
            ? clamp(config.minLambda, 0.82, 1.0)
            : 1.0
          : clamp(config.minLambda + (1 - load) * 0.15, 1.08, 2.2);
      lambdaRow.push(Number(lambdaVal.toFixed(3)));
    }

    fuelMapKg.push(fuelRow);
    boostTargetMapPa.push(boostRow);
    timingMapDegBTDC.push(timingRow);
    railPressureMapPa.push(railRow);
    lambdaTargetMap.push(lambdaRow);

    torqueLimitNm.push(
      Math.max(
        600,
        Math.round(nominalTorqueCeiling * (0.88 + 0.12 * Math.min(1, speedFrac * 2.2))),
      ),
    );
    engineBrakeMapFraction.push(Number(clamp(0.2 + 0.8 * speedFrac, 0, 1).toFixed(2)));
  }

  return {
    enabled: false,
    rpmAxis,
    loadAxis,
    fuelMapKg,
    boostTargetMapPa,
    timingMapDegBTDC,
    railPressureMapPa,
    lambdaTargetMap,
    torqueLimitNm,
    throttleResponseCurve: [...loadAxis],
    engineBrakeMapFraction,
    thermalDerating: {
      enabled: true,
      coolantStartK: 375.15, // 102 C
      coolantFullCutK: 389.15, // 116 C
      coolantMaxCutFraction: 0.45,
      egtStartK: isSI ? 1123.15 : 1013.15, // 850 C SI / 740 C CI
      egtFullCutK: isSI ? 1213.15 : 1093.15, // 940 C SI / 820 C CI
      egtMaxCutFraction: 0.40,
    },
  };
}

/** 1D piecewise-linear interpolation along an ascending axis. */
export function sampleCurve1D(axis: number[], values: number[], x: number): number {
  if (axis.length === 0 || values.length === 0) return 0;
  const n = Math.min(axis.length, values.length);
  if (x <= axis[0]!) return values[0]!;
  if (x >= axis[n - 1]!) return values[n - 1]!;
  for (let i = 0; i < n - 1; i++) {
    const x0 = axis[i]!;
    const x1 = axis[i + 1]!;
    if (x >= x0 && x <= x1) {
      const t = (x - x0) / Math.max(1e-9, x1 - x0);
      return values[i]! + (values[i + 1]! - values[i]!) * t;
    }
  }
  return values[n - 1]!;
}

/** 2D bilinear interpolation on [rpmIdx][loadIdx]. */
export function sampleMap2D(
  rpmAxis: number[],
  loadAxis: number[],
  table: number[][],
  rpm: number,
  load: number,
): number {
  const nR = Math.min(rpmAxis.length, table.length);
  const nL = loadAxis.length;
  if (nR === 0 || nL === 0) return 0;

  let r0 = 0;
  let r1 = 0;
  let tr = 0;
  if (rpm <= rpmAxis[0]!) {
    r0 = 0;
    r1 = 0;
  } else if (rpm >= rpmAxis[nR - 1]!) {
    r0 = nR - 1;
    r1 = nR - 1;
  } else {
    for (let i = 0; i < nR - 1; i++) {
      if (rpm >= rpmAxis[i]! && rpm <= rpmAxis[i + 1]!) {
        r0 = i;
        r1 = i + 1;
        tr = (rpm - rpmAxis[i]!) / Math.max(1e-9, rpmAxis[i + 1]! - rpmAxis[i]!);
        break;
      }
    }
  }

  let l0 = 0;
  let l1 = 0;
  let tl = 0;
  if (load <= loadAxis[0]!) {
    l0 = 0;
    l1 = 0;
  } else if (load >= loadAxis[nL - 1]!) {
    l0 = nL - 1;
    l1 = nL - 1;
  } else {
    for (let j = 0; j < nL - 1; j++) {
      if (load >= loadAxis[j]! && load <= loadAxis[j + 1]!) {
        l0 = j;
        l1 = j + 1;
        tl = (load - loadAxis[j]!) / Math.max(1e-9, loadAxis[j + 1]! - loadAxis[j]!);
        break;
      }
    }
  }

  const row0 = table[r0]!;
  const row1 = table[r1]!;
  const v00 = row0[l0] ?? 0;
  const v01 = row0[l1] ?? v00;
  const v10 = row1[l0] ?? v00;
  const v11 = row1[l1] ?? v10;

  const top = v00 + (v01 - v00) * tl;
  const bot = v10 + (v11 - v10) * tl;
  return top + (bot - top) * tr;
}

/**
 * Harmonic 2D interpolation (linear in equivalence ratio phi = 1 / lambda) for wide-range
 * ultra-lean H2 lambda maps: exact at every grid node and linear in fuel/air mass ratio between nodes.
 */
function sampleHarmonicMap2D(
  rpmAxis: number[],
  loadAxis: number[],
  table: number[][],
  rpm: number,
  load: number,
): number {
  const nR = Math.min(rpmAxis.length, table.length);
  const nL = loadAxis.length;
  if (nR === 0 || nL === 0) return 1.0;

  let r0 = 0;
  let r1 = 0;
  let tr = 0;
  if (rpm <= rpmAxis[0]!) {
    r0 = 0;
    r1 = 0;
  } else if (rpm >= rpmAxis[nR - 1]!) {
    r0 = nR - 1;
    r1 = nR - 1;
  } else {
    for (let i = 0; i < nR - 1; i++) {
      if (rpm >= rpmAxis[i]! && rpm <= rpmAxis[i + 1]!) {
        r0 = i;
        r1 = i + 1;
        tr = (rpm - rpmAxis[i]!) / Math.max(1e-9, rpmAxis[i + 1]! - rpmAxis[i]!);
        break;
      }
    }
  }

  let l0 = 0;
  let l1 = 0;
  let tl = 0;
  if (load <= loadAxis[0]!) {
    l0 = 0;
    l1 = 0;
  } else if (load >= loadAxis[nL - 1]!) {
    l0 = nL - 1;
    l1 = nL - 1;
  } else {
    for (let j = 0; j < nL - 1; j++) {
      if (load >= loadAxis[j]! && load <= loadAxis[j + 1]!) {
        l0 = j;
        l1 = j + 1;
        tl = (load - loadAxis[j]!) / Math.max(1e-9, loadAxis[j + 1]! - loadAxis[j]!);
        break;
      }
    }
  }

  const row0 = table[r0]!;
  const row1 = table[r1]!;
  const inv00 = 1 / Math.max(0.5, row0[l0] ?? 1.0);
  const inv01 = 1 / Math.max(0.5, row0[l1] ?? row0[l0] ?? 1.0);
  const inv10 = 1 / Math.max(0.5, row1[l0] ?? row0[l0] ?? 1.0);
  const inv11 = 1 / Math.max(0.5, row1[l1] ?? row1[l0] ?? 1.0);

  const top = inv00 + (inv01 - inv00) * tl;
  const bot = inv10 + (inv11 - inv10) * tl;
  const phi = top + (bot - top) * tr;
  return 1 / Math.max(1e-4, phi);
}

export interface EvaluatedEcuMapSetpoint {
  active: boolean;
  effectiveThrottle: number;
  demandedFuelPerCylKg: number;
  targetBoostPa: number;
  timingDegBTDC: number;
  railPressurePa: number;
  lambdaTarget: number;
  torqueLimitNm: number;
  engineBrakeFraction: number;
  thermalDerateFactor: number;
}

/**
 * Evaluates active 2D/1D ECU calibration tables + thermal derating at (rpm, pedal, thermalNodes).
 */
export function evaluateEcuMapSetpoints(
  config: EngineConfig,
  rpm: number,
  pedal: number,
  thermalNodes?: ThermalNodesState,
): EvaluatedEcuMapSetpoint {
  const safePedal = clamp(pedal, 0, 1);
  const cal = config.ecuCalibration;

  if (
    !cal ||
    !cal.enabled ||
    !Array.isArray(cal.rpmAxis) ||
    cal.rpmAxis.length === 0 ||
    !Array.isArray(cal.loadAxis) ||
    cal.loadAxis.length === 0
  ) {
    return {
      active: false,
      effectiveThrottle: safePedal,
      demandedFuelPerCylKg: config.maxFuelPerCycleKg,
      targetBoostPa: config.targetBoostPa,
      timingDegBTDC: config.injectionTimingDegBTDC,
      railPressurePa: config.injectionPressurePa,
      lambdaTarget: config.minLambda,
      torqueLimitNm: Infinity,
      engineBrakeFraction: 0.75,
      thermalDerateFactor: 1.0,
    };
  }

  // Pedal-to-load throttle response curve (interpolates smoothly down to 0 below loadAxis[0])
  const firstLoad = cal.loadAxis[0]!;
  const effectiveThrottle =
    safePedal <= 1e-4
      ? 0
      : safePedal < firstLoad && firstLoad > 1e-4
        ? clamp(
            (safePedal / firstLoad) * (cal.throttleResponseCurve[0] ?? firstLoad),
            0,
            1,
          )
        : clamp(sampleCurve1D(cal.loadAxis, cal.throttleResponseCurve, safePedal), 0, 1);

  // Thermal protection derating (coolant & exhaust manifold temperature)
  let thermalDerateFactor = 1.0;
  if (cal.thermalDerating?.enabled && thermalNodes) {
    const td = cal.thermalDerating;
    if (thermalNodes.coolantTempK > td.coolantStartK) {
      const frac = clamp(
        (thermalNodes.coolantTempK - td.coolantStartK) /
          Math.max(1, td.coolantFullCutK - td.coolantStartK),
        0,
        1,
      );
      thermalDerateFactor = Math.min(
        thermalDerateFactor,
        1 - frac * td.coolantMaxCutFraction,
      );
    }
    if (thermalNodes.exhaustSystemTempK > td.egtStartK) {
      const frac = clamp(
        (thermalNodes.exhaustSystemTempK - td.egtStartK) /
          Math.max(1, td.egtFullCutK - td.egtStartK),
        0,
        1,
      );
      thermalDerateFactor = Math.min(
        thermalDerateFactor,
        1 - frac * td.egtMaxCutFraction,
      );
    }
  }

  const demandedFuelPerCylKg =
    safePedal <= 1e-4
      ? 0
      : Math.max(
          0,
          sampleMap2D(cal.rpmAxis, cal.loadAxis, cal.fuelMapKg, rpm, effectiveThrottle) *
            thermalDerateFactor,
        );

  const targetBoostPa =
    config.aspiration === 'naturally_aspirated'
      ? 0
      : Math.max(
          0,
          sampleMap2D(
            cal.rpmAxis,
            cal.loadAxis,
            cal.boostTargetMapPa,
            rpm,
            effectiveThrottle,
          ) * thermalDerateFactor,
        );

  const timingDegBTDC = sampleMap2D(
    cal.rpmAxis,
    cal.loadAxis,
    cal.timingMapDegBTDC,
    rpm,
    effectiveThrottle,
  );

  const railPressurePa = Math.max(
    3e5,
    sampleMap2D(
      cal.rpmAxis,
      cal.loadAxis,
      cal.railPressureMapPa,
      rpm,
      effectiveThrottle,
    ),
  );

  const isHydrogen = config.fuelType === 'hydrogen';
  const rawLambdaTarget = isHydrogen
    ? sampleHarmonicMap2D(
        cal.rpmAxis,
        cal.loadAxis,
        cal.lambdaTargetMap,
        rpm,
        effectiveThrottle,
      )
    : sampleMap2D(
        cal.rpmAxis,
        cal.loadAxis,
        cal.lambdaTargetMap,
        rpm,
        effectiveThrottle,
      );
  const lambdaTarget = clamp(rawLambdaTarget, 0.75, isHydrogen ? 6.0 : 5.0);

  const torqueLimitNm = Math.max(
    100,
    sampleCurve1D(cal.rpmAxis, cal.torqueLimitNm, rpm) * thermalDerateFactor,
  );

  const engineBrakeFraction = clamp(
    sampleCurve1D(cal.rpmAxis, cal.engineBrakeMapFraction, rpm),
    0,
    1,
  );

  return {
    active: true,
    effectiveThrottle,
    demandedFuelPerCylKg,
    targetBoostPa,
    timingDegBTDC,
    railPressurePa,
    lambdaTarget,
    torqueLimitNm,
    engineBrakeFraction,
    thermalDerateFactor,
  };
}

/** Applies a smooth 3x3 weighted filter to a 2D ECU table while preserving physical bounds. */
export function smoothMap2D(
  table: number[][],
  minVal: number,
  maxVal: number,
): number[][] {
  const rows = table.length;
  const cols = table[0]?.length ?? 0;
  const out: number[][] = [];
  for (let r = 0; r < rows; r++) {
    const row: number[] = [];
    for (let c = 0; c < cols; c++) {
      let sum = 0;
      let weight = 0;
      for (let dr = -1; dr <= 1; dr++) {
        for (let dc = -1; dc <= 1; dc++) {
          const nr = r + dr;
          const nc = c + dc;
          if (nr >= 0 && nr < rows && nc >= 0 && nc < cols) {
            const w = dr === 0 && dc === 0 ? 4 : dr === 0 || dc === 0 ? 2 : 1;
            sum += (table[nr]![nc] ?? 0) * w;
            weight += w;
          }
        }
      }
      row.push(clamp(sum / Math.max(1, weight), minVal, maxVal));
    }
    out.push(row);
  }
  return out;
}

/** Scales an entire 2D ECU table by a multiplier (e.g. 1.05 = +5%) within safe limits. */
export function scaleMap2D(
  table: number[][],
  factor: number,
  minVal: number,
  maxVal: number,
): number[][] {
  return table.map((row) =>
    row.map((val) => clamp(val * factor, minVal, maxVal)),
  );
}
