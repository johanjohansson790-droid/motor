import { FUEL_SPECS } from '../constants';
import { clamp, computeGeometry, sanitizeEngineConfig } from '../design/geometry';
import type {
  EcuCalibration,
  EngineConfig,
  ThermalNodesState,
} from '../types';

export const ECU_DEFAULT_LOAD_AXIS = [0.1, 0.25, 0.45, 0.65, 0.85, 1.0];

/**
 * Generates a physically coherent default 8x6 RPM x Load ECU calibration directly
 * from an engine's scalar design parameters. Enabling ECU Tuning therefore starts
 * smoothly at the engine's exact stock tune without sudden jumps.
 */
export function generateDefaultEcuCalibration(rawConfig: EngineConfig): EcuCalibration {
  const config = sanitizeEngineConfig(rawConfig);
  const fuelSpec = FUEL_SPECS[config.fuelType] ?? FUEL_SPECS.diesel;
  const isSI = fuelSpec.cycleType === 'spark_ignition';
  const geom = computeGeometry(config);

  const rpmAxis: number[] = [];
  const rpmCount = 8;
  for (let i = 0; i < rpmCount; i++) {
    const frac = i / (rpmCount - 1);
    rpmAxis.push(
      Math.round((config.idleRpm + (config.redlineRpm - config.idleRpm) * frac) / 25) * 25,
    );
  }

  const loadAxis = [...ECU_DEFAULT_LOAD_AXIS];
  const powerKneeRpm = Math.max(
    config.idleRpm + 450,
    Math.round(config.governedPeakPowerRpm * 0.84),
  );
  const plateauAtRated = Math.pow(
    powerKneeRpm / Math.max(1, config.governedPeakPowerRpm),
    0.88,
  );

  const fuelMapKg: number[][] = [];
  const boostTargetMapPa: number[][] = [];
  const timingMapDegBTDC: number[][] = [];
  const railPressureMapPa: number[][] = [];
  const lambdaTargetMap: number[][] = [];
  const torqueLimitNm: number[] = [];
  const engineBrakeMapFraction: number[] = [];

  // Generous stock torque ceiling (approx 1.35x nominal heavy-duty BMEP ~32 bar) so stock maps don't clip unnecessarily
  const nominalTorqueCeiling = Math.round(
    (32e5 * geom.totalDisplacementM3) / (4 * Math.PI) / 50,
  ) * 50;

  for (let r = 0; r < rpmAxis.length; r++) {
    const rpm = rpmAxis[r]!;
    const speedFrac = (rpm - config.idleRpm) / Math.max(400, config.redlineRpm - config.idleRpm);

    // Match default governor shape in ecuModel.ts
    let govFactor = 1.0;
    if (rpm > config.governedPeakPowerRpm) {
      const band = Math.max(150, config.redlineRpm - config.governedPeakPowerRpm);
      const frac = Math.min(1, (rpm - config.governedPeakPowerRpm) / band);
      govFactor = plateauAtRated * (1 - 0.42 * Math.pow(frac, 1.25));
    } else if (rpm > powerKneeRpm) {
      govFactor = Math.pow(powerKneeRpm / rpm, 0.88);
    }

    const fuelRow: number[] = [];
    const boostRow: number[] = [];
    const timingRow: number[] = [];
    const railRow: number[] = [];
    const lambdaRow: number[] = [];

    for (let l = 0; l < loadAxis.length; l++) {
      const load = loadAxis[l]!;

      // Fuel mass per cylinder (kg)
      const fuelKg = config.maxFuelPerCycleKg * Math.pow(load, 1.08) * govFactor;
      fuelRow.push(Number(fuelKg.toPrecision(5)));

      // Boost target map (Pa gauge)
      const boostPa =
        config.aspiration === 'naturally_aspirated'
          ? 0
          : config.targetBoostPa * Math.pow(load, 1.15) * (0.45 + 0.55 * Math.min(1, speedFrac * 1.45));
      boostRow.push(Math.round(boostPa));

      // Timing map (deg BTDC): advances gently with RPM, retards slightly at high boost/load to protect PCP/knock
      const baseTiming = config.injectionTimingDegBTDC;
      const isHydrogen = config.fuelType === 'hydrogen';
      const timingDeg = isHydrogen
        ? clamp(baseTiming + 5 * speedFrac - 3 * Math.max(0, load - 0.5), 2, 24)
        : isSI
          ? clamp(baseTiming + 8 * speedFrac - 6 * Math.max(0, load - 0.5), 2, 36)
          : clamp(baseTiming + 2.5 * speedFrac - 1.2 * Math.max(0, load - 0.7), 0, 15);
      timingRow.push(Number(timingDeg.toFixed(1)));

      // Injection rail pressure scales smoothly with load and speed
      const railFrac = isSI ? 0.55 + 0.45 * load : 0.35 + 0.50 * load + 0.15 * speedFrac;
      railRow.push(Math.round(config.injectionPressurePa * Math.min(1, railFrac)));

      // Lambda target:
      // H2-ICE: ultra-lean quality-governed (minLambda at WOT -> up to 4.6 at 10% load)
      // CI: leaner at part load, down to config.minLambda smoke floor at WOT
      // SI (Gasoline/E85/CNG): stoichiometric (1.00) at cruise, slight enrichment (~0.88-0.94) at WOT
      const lambdaVal = isHydrogen
        ? clamp(config.minLambda / Math.max(0.20, Math.pow(load, 0.78)), 1.30, 4.60)
        : isSI
          ? load >= 0.85
            ? clamp(config.minLambda, 0.82, 1.0)
            : 1.0
          : clamp(config.minLambda + (1 - load) * 0.45, 1.12, 2.2);
      lambdaRow.push(Number(lambdaVal.toFixed(2)));
    }

    fuelMapKg.push(fuelRow);
    boostTargetMapPa.push(boostRow);
    timingMapDegBTDC.push(timingRow);
    railPressureMapPa.push(railRow);
    lambdaTargetMap.push(lambdaRow);

    torqueLimitNm.push(Math.max(600, Math.round(nominalTorqueCeiling * (0.75 + 0.25 * Math.min(1, speedFrac * 2.2)))));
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
    throttleResponseCurve: [0.08, 0.22, 0.43, 0.65, 0.85, 1.0],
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

  if (!cal || !cal.enabled) {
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

  // Pedal-to-load throttle response curve
  const effectiveThrottle =
    safePedal <= 1e-4
      ? 0
      : clamp(sampleCurve1D(cal.loadAxis, cal.throttleResponseCurve, safePedal), 0, 1);

  // Thermal protection derating (coolant & exhaust manifold temperature)
  let thermalDerateFactor = 1.0;
  if (cal.thermalDerating.enabled && thermalNodes) {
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

  const lambdaTarget = clamp(
    sampleMap2D(cal.rpmAxis, cal.loadAxis, cal.lambdaTargetMap, rpm, effectiveThrottle),
    0.75,
    5.0,
  );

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
