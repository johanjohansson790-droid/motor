/**
 * Engine Works — Vehicle Run CSV / JSON Export & IndexedDB Downsampling Helpers
 *
 * Pure TypeScript, zero React/DOM imports.
 */

import type { VehicleRunRecord, VehicleRunResult, VehicleTelemetrySample } from './vehicleTypes';

function safeFixed(val: number, decimals: number): string {
  return Number.isFinite(val) ? val.toFixed(decimals) : '0';
}

/**
 * Exports a VehicleRunResult to RFC 4180 CSV with human-friendly engineering columns.
 * Guaranteed NaN-free and Infinity-free.
 */
export function exportVehicleRunToCsv(run: VehicleRunResult): string {
  const headers = [
    'time_s',
    'distance_km',
    'elevation_m',
    'grade_pct',
    'speed_kmh',
    'limit_kmh',
    'gear',
    'shifting',
    'clutch_slip_pct',
    'rpm',
    'throttle_pct',
    'veb_pct',
    'torque_Nm',
    'power_kW',
    'boost_bar',
    'turbo_rpm',
    'fuel_kg_h',
    'fuel_L_h',
    'cum_fuel_kg',
    'cum_fuel_L',
    'co2_g_s',
    'service_brake_kW',
    'brake_temp_C',
    'brake_fade',
    'coolant_C',
    'oil_C',
    'egt_C',
    'piston_C',
  ];

  const rows = run.samples.map((s) =>
    [
      safeFixed(s.timeS, 2),
      safeFixed(s.distanceM / 1000, 4),
      safeFixed(s.elevationM, 2),
      safeFixed(s.gradePercent, 2),
      safeFixed(s.speedMs * 3.6, 2),
      safeFixed(s.targetSpeedMs * 3.6, 2),
      String(Math.round(s.gear)),
      s.isShifting ? '1' : '0',
      safeFixed(s.clutchSlipRatio * 100, 1),
      safeFixed(s.engineRpm, 1),
      safeFixed(s.throttle * 100, 1),
      safeFixed(s.engineBrakeCommand * 100, 1),
      safeFixed(s.engineTorqueNm, 1),
      safeFixed(s.enginePowerW / 1000, 2),
      safeFixed(s.boostGaugePa / 1e5, 2),
      safeFixed(s.turboSpeedRpm, 0),
      safeFixed(s.fuelMassFlowKgS * 3600, 2),
      safeFixed(s.fuelVolumeFlowM3S * 3.6e6, 2),
      safeFixed(s.cumulativeFuelKg, 4),
      safeFixed(s.cumulativeFuelM3 * 1000, 4),
      safeFixed(s.co2MassFlowKgS * 1000, 2),
      safeFixed(s.serviceBrakePowerW / 1000, 2),
      safeFixed(s.serviceBrakeTempK - 273.15, 1),
      safeFixed(s.serviceBrakeFadeFactor, 3),
      safeFixed(s.coolantTempK - 273.15, 1),
      safeFixed(s.oilTempK - 273.15, 1),
      safeFixed(s.exhaustTempK - 273.15, 1),
      safeFixed(s.pistonTempK - 273.15, 1),
    ].join(','),
  );

  return [headers.join(','), ...rows].join('\n');
}

function safeRounded(val: number | null | undefined, decimals: number): number | null {
  if (val === undefined || val === null || !Number.isFinite(val)) return null;
  return Number(val.toFixed(decimals));
}

/**
 * Exports a VehicleRunResult as structured JSON (`schemaVersion: 3`),
 * including payload-normalized freight metrics, acceleration benchmarks,
 * headwind, and wheel-to-road mechanical energy closure.
 */
export function exportVehicleRunToJson(run: VehicleRunResult): string {
  const tareMassKg =
    run.summary.tareMassKg ??
    run.vehicle.tareMassKg ??
    Math.max(0, run.vehicle.grossMassKg - (run.summary.payloadMassKg ?? run.vehicle.payloadMassKg ?? 0));
  const payloadMassKg =
    run.summary.payloadMassKg ??
    run.vehicle.payloadMassKg ??
    Math.max(0, run.vehicle.grossMassKg - tareMassKg);

  const fuelVolumePerKgM = run.summary.fuelVolumePerKgM ?? null;
  const co2MassPerKgM = run.summary.co2MassPerKgM ?? null;
  const fuelEnergyPerKgM = run.summary.fuelEnergyPerKgM ?? null;

  const freightMetrics = {
    grossMassKg: run.vehicle.grossMassKg,
    tareMassKg,
    payloadMassKg,
    headwindMs: run.headwindMs ?? 0,
    fuelMassPerKgM: run.summary.fuelMassPerKgM ?? null,
    fuelVolumePerKgM,
    co2MassPerKgM,
    fuelEnergyPerKgM,
    fuelLPer100TonneKm:
      fuelVolumePerKgM !== null ? safeRounded(fuelVolumePerKgM * 1e11, 4) : null,
    co2GPerTonneKm:
      co2MassPerKgM !== null ? safeRounded(co2MassPerKgM * 1e9, 3) : null,
    energyKwhPer100TonneKm:
      fuelEnergyPerKgM !== null ? safeRounded((fuelEnergyPerKgM * 1e8) / 3.6e6, 3) : null,
    time0To50KmhS: safeRounded(run.summary.time0To50KmhS, 3),
    time0To80KmhS: safeRounded(run.summary.time0To80KmhS, 3),
    time40To80KmhS: safeRounded(run.summary.time40To80KmhS, 3),
    roadEnergyClosureError: safeRounded(run.energySummary.roadEnergyClosureError, 6),
  };

  return JSON.stringify(
    {
      schemaVersion: 3,
      simulator: 'Engine Works Phase 4 Vehicle Sim',
      ...run,
      freightMetrics,
    },
    null,
    2,
  );
}

/**
 * Downsamples a VehicleRunResult for lightweight IndexedDB storage (< 180 KB)
 * while strictly preserving first sample, last sample, and peak service-brake temperature index.
 */
export function createPersistableVehicleRun(
  run: VehicleRunResult,
  maxSamples = 320,
): VehicleRunRecord {
  const safeMax = Math.max(16, Math.round(maxSamples));
  const src = run.samples;
  if (src.length <= safeMax) {
    return {
      ...run,
      samples: src.map((s) => ({ ...s })),
      originalSampleCount: src.length,
    };
  }

  // Locate peak brake temperature index so critical thermal peaks are never lost on downsample
  let peakBrakeIdx = 0;
  let peakBrakeTemp = -Infinity;
  for (let i = 0; i < src.length; i++) {
    if (src[i]!.serviceBrakeTempK > peakBrakeTemp) {
      peakBrakeTemp = src[i]!.serviceBrakeTempK;
      peakBrakeIdx = i;
    }
  }

  const chosenIndices = new Set<number>();
  chosenIndices.add(0);
  chosenIndices.add(src.length - 1);
  chosenIndices.add(peakBrakeIdx);

  const slots = safeMax - chosenIndices.size;
  for (let k = 1; k <= slots; k++) {
    const idx = Math.round((k / (slots + 1)) * (src.length - 1));
    chosenIndices.add(idx);
  }

  const sortedIndices = Array.from(chosenIndices).sort((a, b) => a - b);
  const downsampled: VehicleTelemetrySample[] = sortedIndices.map((idx) => ({ ...src[idx]! }));

  return {
    ...run,
    samples: downsampled,
    originalSampleCount: src.length,
  };
}
