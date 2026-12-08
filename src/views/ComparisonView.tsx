import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { SERIES_COLORS } from '../components/charts/chartUtils';
import {
  ComparisonOverlayChart,
  type ComparisonChartMetric,
} from '../components/charts/PerformanceCharts';
import type { Dict } from '../i18n';
import { runWotSweep } from '../sim/dyno/dynamometer';
import type {
  DurabilityTestResult,
  EngineConfig,
  RouteId,
  VehiclePresetId,
  VehicleRunResult,
} from '../sim/types';
import { getVehiclePreset } from '../sim/vehicle/drivetrain';
import { SimAbortError, simClient } from '../sim/worker/simClient';
import type { LanguageCode } from '../storage/database';
import {
  formatBsfc,
  formatFuelEconomy,
  formatHours,
  formatKm,
  formatPowerDual,
  formatPressure,
  formatTempC,
  powerUnitLabel,
  pressureUnitLabel,
  Units,
  wattsToDisplayPower,
  type UnitPreferences,
} from '../utils/units';

export interface ComparisonViewProps {
  dict: Dict;
  units: UnitPreferences;
  allEngines: EngineConfig[];
  selectedIds: string[];
  onToggleId: (id: string) => void;
  lang?: LanguageCode;
}

type BenchRouteKey = 'ecoloop' | 'timber' | 'alpine';

interface TurboLagBenchResult {
  isNa: boolean;
  lagS: number | null;
  surgeEvents: number;
}

interface BenchRouteSpec {
  key: BenchRouteKey;
  presetId: Exclude<VehiclePresetId, 'custom'>;
  routeId: RouteId;
  labelSv: string;
  labelEn: string;
}

const BENCH_ROUTES: readonly BenchRouteSpec[] = [
  {
    key: 'ecoloop',
    presetId: 'eu_40t_semi',
    routeId: 'eu_highway_ecoloop',
    labelSv: '40 t Eco-Loop',
    labelEn: '40 t Eco-Loop',
  },
  {
    key: 'timber',
    presetId: 'nordic_74t_hct',
    routeId: 'nordic_timber_hct',
    labelSv: '74 t Timmerbacke',
    labelEn: '74 t Timber Climb',
  },
  {
    key: 'alpine',
    presetId: 'nordic_64t_modular',
    routeId: 'alpine_pass_veb',
    labelSv: '64 t Alppass VEB+',
    labelEn: '64 t Alpine VEB+',
  },
] as const;

function engineFingerprint(eng: EngineConfig): string {
  return `${eng.id}|${JSON.stringify(eng)}`;
}

/**
 * Returns the set of winning engine IDs for a quantitative row.
 * Returns an empty set when fewer than 2 valid values exist or all engines tie identically.
 */
function findBestIds(
  entries: ReadonlyArray<{ id: string; value: number | null | undefined }>,
  mode: 'max' | 'min',
): Set<string> {
  const valid = entries.filter(
    (e): e is { id: string; value: number } =>
      e.value !== null && e.value !== undefined && Number.isFinite(e.value),
  );
  if (valid.length < 2) return new Set();

  let minVal = valid[0]!.value;
  let maxVal = valid[0]!.value;
  for (const item of valid) {
    if (item.value < minVal) minVal = item.value;
    if (item.value > maxVal) maxVal = item.value;
  }

  const spread = maxVal - minVal;
  const tol = Math.max(1e-6, Math.abs(maxVal) * 1e-4);
  if (spread <= tol) return new Set();

  const target = mode === 'max' ? maxVal : minVal;
  const winners = new Set<string>();
  for (const item of valid) {
    if (Math.abs(item.value - target) <= tol) {
      winners.add(item.id);
    }
  }
  return winners;
}

const WINNER_CELL_STYLE: React.CSSProperties = {
  background: 'rgba(16, 185, 129, 0.09)',
  boxShadow: 'inset 2px 0 0 rgba(16, 185, 129, 0.55)',
};

export const ComparisonView: React.FC<ComparisonViewProps> = ({
  dict,
  units,
  allEngines,
  selectedIds,
  onToggleId,
  lang,
}) => {
  const effectiveLang: LanguageCode =
    lang ?? (dict.app.saved === 'Sparad' ? 'sv' : 'en');
  const isSv = effectiveLang === 'sv';

  const [chartMetric, setChartMetric] = useState<ComparisonChartMetric>('torque');
  const [benchRoute, setBenchRoute] = useState<BenchRouteKey>('ecoloop');
  const [benchEnabled, setBenchEnabled] = useState<boolean>(false);
  const [benchRunning, setBenchRunning] = useState<boolean>(false);
  const [benchProgress, setBenchProgress] = useState<{ done: number; total: number }>({
    done: 0,
    total: 0,
  });
  const [cacheTick, setCacheTick] = useState<number>(0);

  const durabilityCacheRef = useRef<Map<string, DurabilityTestResult>>(new Map());
  const turboCacheRef = useRef<Map<string, TurboLagBenchResult>>(new Map());
  const vehicleCacheRef = useRef<Map<string, VehicleRunResult>>(new Map());
  const abortRef = useRef<AbortController | null>(null);
  const runTokenRef = useRef<number>(0);

  const selectedEngines = useMemo(
    () =>
      selectedIds
        .map((id) => allEngines.find((e) => e.id === id))
        .filter((e): e is EngineConfig => Boolean(e)),
    [allEngines, selectedIds],
  );

  const sweeps = useMemo(
    () =>
      selectedEngines.map((eng) => {
        const sweep = runWotSweep(eng);
        const bestPt =
          sweep.points.find((p) => p.rpm === sweep.bestBsfc.rpm) ??
          sweep.points[0];
        const specificCo2GkWh = bestPt
          ? Units.specificCo2KgPerJToGkWh(bestPt.specificCo2KgPerJ)
          : null;
        const dispL = Units.m3ToLiters(sweep.geometry.totalDisplacementM3);
        const displayPower = wattsToDisplayPower(sweep.peakPower.powerW, units.power);
        const specificPower = dispL > 0 ? displayPower / dispL : 0;
        const powerToWeight =
          sweep.geometry.estimatedDryMassKg > 0
            ? displayPower / sweep.geometry.estimatedDryMassKg
            : 0;
        return {
          eng,
          fp: engineFingerprint(eng),
          sweep,
          specificCo2GkWh,
          specificPower,
          powerToWeight,
        };
      }),
    [selectedEngines, units.power],
  );

  const executeBenchmarks = useCallback(
    async (engines: EngineConfig[], routeKey: BenchRouteKey) => {
      if (engines.length < 2) return;

      const routeSpec =
        BENCH_ROUTES.find((r) => r.key === routeKey) ?? BENCH_ROUTES[0]!;

      // Cancel any in-flight benchmark sequence before launching a new one
      abortRef.current?.abort();
      simClient.cancelSlot('compare-bench');
      const controller = new AbortController();
      abortRef.current = controller;
      const myToken = ++runTokenRef.current;

      const fps = engines.map((e) => engineFingerprint(e));
      let totalJobs = 0;
      for (let i = 0; i < engines.length; i++) {
        const eng = engines[i]!;
        const fp = fps[i]!;
        if (!durabilityCacheRef.current.has(fp)) totalJobs += 1;
        if (!turboCacheRef.current.has(fp) && eng.aspiration !== 'naturally_aspirated') {
          totalJobs += 1;
        }
        if (!vehicleCacheRef.current.has(`${fp}|${routeKey}`)) totalJobs += 1;
      }

      if (totalJobs === 0) {
        setBenchRunning(false);
        setBenchProgress({ done: 0, total: 0 });
        return;
      }

      let doneJobs = 0;
      setBenchRunning(true);
      setBenchProgress({ done: 0, total: totalJobs });

      try {
        for (let i = 0; i < engines.length; i++) {
          if (controller.signal.aborted || runTokenRef.current !== myToken) return;
          const eng = engines[i]!;
          const fp = fps[i]!;

          // 1. Durability: hd_long_haul B10 Life
          if (!durabilityCacheRef.current.has(fp)) {
            const durRes = await simClient.runDurabilityTestAsync(
              eng,
              {
                dutyProfile: 'hd_long_haul',
                targetHours: 10000,
                createdAt: 0,
                runId: `cmp-dur-${eng.id}`,
              },
              { slot: 'compare-bench', signal: controller.signal },
            );
            if (controller.signal.aborted || runTokenRef.current !== myToken) return;
            durabilityCacheRef.current.set(fp, durRes);
            doneJobs += 1;
            setBenchProgress({ done: doneJobs, total: totalJobs });
            setCacheTick((t) => t + 1);
          }

          // 2. Turbo: Transient 10->90% boost lag
          if (!turboCacheRef.current.has(fp)) {
            if (eng.aspiration === 'naturally_aspirated') {
              turboCacheRef.current.set(fp, {
                isNa: true,
                lagS: null,
                surgeEvents: 0,
              });
              setCacheTick((t) => t + 1);
            } else {
              const tipInRun = await simClient.runDynoTestAsync(
                eng,
                {
                  mode: 'transient_tip_in',
                  durationS: 6,
                  dtS: 0.01,
                  sampleIntervalS: 0.1,
                  targetRpm: Math.round(
                    (eng.idleRpm + eng.governedPeakPowerRpm) * 0.58,
                  ),
                },
                { slot: 'compare-bench', signal: controller.signal },
              );
              if (controller.signal.aborted || runTokenRef.current !== myToken) return;
              turboCacheRef.current.set(fp, {
                isNa: false,
                lagS: tipInRun.summary.boostRiseTime10To90S,
                surgeEvents: tipInRun.summary.surgeEvents,
              });
              doneJobs += 1;
              setBenchProgress({ done: doneJobs, total: totalJobs });
              setCacheTick((t) => t + 1);
            }
          }

          // 3. Selected Vehicle Route Benchmark
          const vehCacheKey = `${fp}|${routeKey}`;
          if (!vehicleCacheRef.current.has(vehCacheKey)) {
            const vehicle = getVehiclePreset(routeSpec.presetId);
            const vehRes = await simClient.runVehicleTestAsync(
              eng,
              vehicle,
              routeSpec.routeId,
              {
                dtS: 0.05,
                sampleIntervalS: 2.0,
                createdAt: 0,
                runId: `cmp-${routeKey}-${eng.id}`,
              },
              { slot: 'compare-bench', signal: controller.signal },
            );
            if (controller.signal.aborted || runTokenRef.current !== myToken) return;
            vehicleCacheRef.current.set(vehCacheKey, vehRes);
            doneJobs += 1;
            setBenchProgress({ done: doneJobs, total: totalJobs });
            setCacheTick((t) => t + 1);
          }
        }
      } catch (err) {
        if (err instanceof SimAbortError || controller.signal.aborted) {
          return;
        }
      } finally {
        if (runTokenRef.current === myToken) {
          setBenchRunning(false);
        }
      }
    },
    [],
  );

  // Once user enables benchmarks, keep them seamlessly refreshed when switching routes or selected engines
  useEffect(() => {
    if (!benchEnabled || selectedEngines.length < 2) {
      abortRef.current?.abort();
      simClient.cancelSlot('compare-bench');
      setBenchRunning(false);
      return;
    }
    void executeBenchmarks(selectedEngines, benchRoute);
  }, [benchEnabled, selectedEngines, benchRoute, executeBenchmarks]);

  // Clean up any active worker slot on unmount
  useEffect(() => {
    return () => {
      abortRef.current?.abort();
      simClient.cancelSlot('compare-bench');
    };
  }, []);

  // Winner sets for main specification table
  const winners = useMemo(() => {
    return {
      peakPower: findBestIds(
        sweeps.map((s) => ({ id: s.eng.id, value: s.sweep.peakPower.powerW })),
        'max',
      ),
      specificPower: findBestIds(
        sweeps.map((s) => ({ id: s.eng.id, value: s.specificPower })),
        'max',
      ),
      peakTorque: findBestIds(
        sweeps.map((s) => ({ id: s.eng.id, value: s.sweep.peakTorque.torqueNm })),
        'max',
      ),
      peakBmep: findBestIds(
        sweeps.map((s) => ({ id: s.eng.id, value: s.sweep.peakTorque.bmepPa })),
        'max',
      ),
      torquePlateau: findBestIds(
        sweeps.map((s) => ({ id: s.eng.id, value: s.sweep.torquePlateauSpanRpm })),
        'max',
      ),
      bestBsfc: findBestIds(
        sweeps.map((s) => ({ id: s.eng.id, value: s.sweep.bestBsfc.bsfcKgPerJ })),
        'min',
      ),
      bestBte: findBestIds(
        sweeps.map((s) => ({
          id: s.eng.id,
          value: s.sweep.bestBsfc.brakeThermalEfficiency,
        })),
        'max',
      ),
      co2: findBestIds(
        sweeps.map((s) => ({ id: s.eng.id, value: s.specificCo2GkWh })),
        'min',
      ),
      dryMass: findBestIds(
        sweeps.map((s) => ({
          id: s.eng.id,
          value: s.sweep.geometry.estimatedDryMassKg,
        })),
        'min',
      ),
      powerToWeight: findBestIds(
        sweeps.map((s) => ({ id: s.eng.id, value: s.powerToWeight })),
        'max',
      ),
      estCost: findBestIds(
        sweeps.map((s) => ({
          id: s.eng.id,
          value: s.sweep.geometry.estimatedCostEur,
        })),
        'min',
      ),
    };
  }, [sweeps]);

  // Snapshot cached benchmark rows (re-derived whenever cacheTick updates)
  const benchRows = useMemo(() => {
    void cacheTick;
    return sweeps.map(({ eng, fp }) => ({
      eng,
      durability: durabilityCacheRef.current.get(fp) ?? null,
      turbo: turboCacheRef.current.get(fp) ?? null,
      vehicle: vehicleCacheRef.current.get(`${fp}|${benchRoute}`) ?? null,
    }));
  }, [sweeps, benchRoute, cacheTick]);

  const benchWinners = useMemo(() => {
    return {
      b10: findBestIds(
        benchRows.map((r) => ({
          id: r.eng.id,
          value: r.durability?.projectedB10LifeHours ?? null,
        })),
        'max',
      ),
      turboLag: findBestIds(
        benchRows.map((r) => ({
          id: r.eng.id,
          value: r.turbo && !r.turbo.isNa ? r.turbo.lagS : null,
        })),
        'min',
      ),
      ecoEnergy: findBestIds(
        benchRows.map((r) => ({
          id: r.eng.id,
          value:
            r.vehicle && r.vehicle.completed
              ? r.vehicle.summary.fuelEnergyPerM
              : null,
        })),
        'min',
      ),
      ecoCo2Km: findBestIds(
        benchRows.map((r) => ({
          id: r.eng.id,
          value:
            r.vehicle && r.vehicle.completed
              ? r.vehicle.summary.co2MassPerM
              : null,
        })),
        'min',
      ),
      ecoCo2TKm: findBestIds(
        benchRows.map((r) => ({
          id: r.eng.id,
          value:
            r.vehicle && r.vehicle.completed
              ? (r.vehicle.summary.co2MassPerKgM ?? null)
              : null,
        })),
        'min',
      ),
      timberClimb: findBestIds(
        benchRows.map((r) => ({
          id: r.eng.id,
          value:
            r.vehicle && r.vehicle.completed && !r.vehicle.stalledOnGrade
              ? r.vehicle.summary.minClimbSpeedMs
              : null,
        })),
        'max',
      ),
      alpineBrakeTemp: findBestIds(
        benchRows.map((r) => ({
          id: r.eng.id,
          value:
            r.vehicle && r.vehicle.completed
              ? r.vehicle.summary.peakServiceBrakeTempK
              : null,
        })),
        'min',
      ),
      alpineVebShare: findBestIds(
        benchRows.map((r) => ({
          id: r.eng.id,
          value:
            r.vehicle && r.vehicle.completed
              ? r.vehicle.summary.vebBrakingShare
              : null,
        })),
        'max',
      ),
    };
  }, [benchRows]);

  const pwrUnit = powerUnitLabel(units.power);
  const pressUnit = pressureUnitLabel(units.pressure);
  const bestLabel = isSv ? 'BÄST' : 'BEST';

  const renderWinnerPill = (isWinner: boolean) =>
    isWinner ? (
      <span
        className="pill pill-ok"
        style={{
          fontSize: 10,
          padding: '1px 6px',
          marginLeft: 6,
          verticalAlign: 'middle',
        }}
      >
        {bestLabel}
      </span>
    ) : null;

  const hasAnyBenchData = benchRows.some(
    (r) => r.durability !== null || r.turbo !== null || r.vehicle !== null,
  );

  const metricTabs: ReadonlyArray<{ id: ComparisonChartMetric; label: string }> = [
    { id: 'torque', label: `${dict.common.metrics.torque} (Nm)` },
    { id: 'power', label: `${dict.common.metrics.power} (${pwrUnit})` },
    { id: 'bsfc', label: `${dict.common.metrics.bsfc} (g/kWh)` },
    { id: 'bte', label: `${dict.common.metrics.thermalEff} (%)` },
    { id: 'boost', label: `${dict.common.metrics.boost} (${pressUnit})` },
    { id: 'pcp', label: `${dict.common.metrics.peakPcp} (${pressUnit})` },
  ];

  return (
    <div>
      <div className="page-header">
        <div>
          <h1 className="page-title">{dict.compare.title}</h1>
          <p className="page-subtitle">{dict.compare.subtitle}</p>
        </div>
      </div>

      {/* Engine selector chips */}
      <div className="panel" style={{ marginBottom: 16 }}>
        <div className="panel-header">
          <h2 className="panel-title">{dict.compare.selectPrompt}</h2>
          <span className="mono" style={{ fontSize: 12, color: 'var(--ink-secondary)' }}>
            {selectedEngines.length} / 4
          </span>
        </div>
        <div className="btn-row">
          {allEngines.map((eng) => {
            const idx = selectedIds.indexOf(eng.id);
            const active = idx >= 0;
            const color = active ? SERIES_COLORS[idx % SERIES_COLORS.length] : undefined;
            return (
              <button
                key={eng.id}
                type="button"
                className={`btn btn-sm ${active ? 'btn-primary' : ''}`}
                style={
                  active && color
                    ? {
                        background: 'var(--surface-machined)',
                        color: 'var(--ink-primary)',
                        borderColor: color,
                        minHeight: 44,
                      }
                    : { minHeight: 44 }
                }
                disabled={!active && selectedIds.length >= 4}
                onClick={() => onToggleId(eng.id)}
              >
                {active && (
                  <span
                    style={{
                      width: 10,
                      height: 10,
                      borderRadius: '50%',
                      background: color,
                      display: 'inline-block',
                    }}
                  />
                )}
                {eng.name}
              </button>
            );
          })}
        </div>
      </div>

      {sweeps.length < 2 ? (
        <div className="panel">
          <p style={{ margin: 0, color: 'var(--ink-secondary)' }}>{dict.compare.needTwo}</p>
        </div>
      ) : (
        <div style={{ display: 'flex', flexDirection: 'column', gap: 16 }}>
          {/* 6-Metric Overlay Chart with Simultaneous RPM Crosshair */}
          <div className="panel">
            <div
              className="segmented"
              role="tablist"
              aria-label={dict.compare.title}
              style={{ marginBottom: 12 }}
            >
              {metricTabs.map((tab) => (
                <button
                  key={tab.id}
                  type="button"
                  id={`btn-compare-metric-${tab.id}`}
                  role="tab"
                  aria-selected={chartMetric === tab.id}
                  className={`segmented-btn ${chartMetric === tab.id ? 'active' : ''}`}
                  onClick={() => setChartMetric(tab.id)}
                >
                  {tab.label}
                </button>
              ))}
            </div>

            <ComparisonOverlayChart
              sweeps={sweeps.map((s) => s.sweep)}
              metric={chartMetric}
              units={units}
              lang={effectiveLang}
              dict={dict}
            />
          </div>

          {/* Core Specification Table with Best-in-Row Winner Badges */}
          <div className="panel">
            <div className="data-table-wrap">
              <table className="data-table" data-testid="comparison-table">
                <thead>
                  <tr>
                    <th>{dict.compare.metric}</th>
                    {sweeps.map(({ eng }, idx) => (
                      <th key={eng.id} style={{ color: SERIES_COLORS[idx % SERIES_COLORS.length] }}>
                        {eng.name}
                      </th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  <tr>
                    <td>{dict.compare.layout}</td>
                    {sweeps.map(({ eng }) => (
                      <td key={eng.id} className="mono-cell">
                        {eng.layout} ({eng.cylinders} cyl)
                      </td>
                    ))}
                  </tr>
                  <tr>
                    <td>{dict.compare.displacement}</td>
                    {sweeps.map(({ eng, sweep }) => (
                      <td key={eng.id} className="mono-cell">
                        {Units.m3ToLiters(sweep.geometry.totalDisplacementM3).toFixed(2)} L
                      </td>
                    ))}
                  </tr>
                  <tr>
                    <td>{dict.compare.fuel}</td>
                    {sweeps.map(({ eng }) => (
                      <td key={eng.id}>{dict.designer.fuels[eng.fuelType]}</td>
                    ))}
                  </tr>
                  <tr>
                    <td>{dict.compare.peakPower}</td>
                    {sweeps.map(({ eng, sweep }) => {
                      const win = winners.peakPower.has(eng.id);
                      return (
                        <td
                          key={eng.id}
                          className="mono-cell"
                          style={{
                            ...(win ? WINNER_CELL_STYLE : undefined),
                            color: 'var(--accent-cyan)',
                            fontWeight: 700,
                          }}
                        >
                          {formatPowerDual(sweep.peakPower.powerW, units.power)} @ {sweep.peakPower.rpm}
                          {renderWinnerPill(win)}
                        </td>
                      );
                    })}
                  </tr>
                  <tr>
                    <td>{dict.compare.specificPower}</td>
                    {sweeps.map(({ eng, specificPower }) => {
                      const win = winners.specificPower.has(eng.id);
                      return (
                        <td
                          key={eng.id}
                          className="mono-cell"
                          style={win ? WINNER_CELL_STYLE : undefined}
                        >
                          {specificPower.toFixed(1)} {pwrUnit}/L
                          {renderWinnerPill(win)}
                        </td>
                      );
                    })}
                  </tr>
                  <tr>
                    <td>{dict.compare.peakTorque}</td>
                    {sweeps.map(({ eng, sweep }) => {
                      const win = winners.peakTorque.has(eng.id);
                      return (
                        <td
                          key={eng.id}
                          className="mono-cell"
                          style={{
                            ...(win ? WINNER_CELL_STYLE : undefined),
                            color: 'var(--accent-amber)',
                            fontWeight: 700,
                          }}
                        >
                          {sweep.peakTorque.torqueNm.toFixed(0)} Nm @ {sweep.peakTorque.rpm}
                          {renderWinnerPill(win)}
                        </td>
                      );
                    })}
                  </tr>
                  <tr>
                    <td>{dict.compare.peakBmep}</td>
                    {sweeps.map(({ eng, sweep }) => {
                      const win = winners.peakBmep.has(eng.id);
                      return (
                        <td
                          key={eng.id}
                          className="mono-cell"
                          style={win ? WINNER_CELL_STYLE : undefined}
                        >
                          {formatPressure(sweep.peakTorque.bmepPa, units.pressure)}
                          {renderWinnerPill(win)}
                        </td>
                      );
                    })}
                  </tr>
                  <tr>
                    <td>{dict.compare.torquePlateau}</td>
                    {sweeps.map(({ eng, sweep }) => {
                      const win = winners.torquePlateau.has(eng.id);
                      return (
                        <td
                          key={eng.id}
                          className="mono-cell"
                          style={win ? WINNER_CELL_STYLE : undefined}
                        >
                          {sweep.torquePlateauSpanRpm.toFixed(0)} rpm
                          {renderWinnerPill(win)}
                        </td>
                      );
                    })}
                  </tr>
                  <tr>
                    <td>{dict.compare.bestBsfc}</td>
                    {sweeps.map(({ eng, sweep }) => {
                      const win = winners.bestBsfc.has(eng.id);
                      return (
                        <td
                          key={eng.id}
                          className="mono-cell"
                          style={{
                            ...(win ? WINNER_CELL_STYLE : undefined),
                            color: 'var(--accent-emerald)',
                            fontWeight: 700,
                          }}
                        >
                          {formatBsfc(sweep.bestBsfc.bsfcKgPerJ)}
                          {renderWinnerPill(win)}
                        </td>
                      );
                    })}
                  </tr>
                  <tr>
                    <td>{dict.compare.bestBte}</td>
                    {sweeps.map(({ eng, sweep }) => {
                      const win = winners.bestBte.has(eng.id);
                      return (
                        <td
                          key={eng.id}
                          className="mono-cell"
                          style={win ? WINNER_CELL_STYLE : undefined}
                        >
                          {(sweep.bestBsfc.brakeThermalEfficiency * 100).toFixed(1)} %
                          {renderWinnerPill(win)}
                        </td>
                      );
                    })}
                  </tr>
                  <tr>
                    <td>{dict.common.metrics.co2}</td>
                    {sweeps.map(({ eng, specificCo2GkWh }) => {
                      const win = winners.co2.has(eng.id);
                      return (
                        <td
                          key={eng.id}
                          className="mono-cell"
                          style={win ? WINNER_CELL_STYLE : undefined}
                        >
                          {specificCo2GkWh !== null
                            ? `${specificCo2GkWh.toFixed(0)} g/kWh`
                            : '—'}
                          {renderWinnerPill(win)}
                        </td>
                      );
                    })}
                  </tr>
                  <tr>
                    <td>{dict.compare.dryMass}</td>
                    {sweeps.map(({ eng, sweep }) => {
                      const win = winners.dryMass.has(eng.id);
                      return (
                        <td
                          key={eng.id}
                          className="mono-cell"
                          style={win ? WINNER_CELL_STYLE : undefined}
                        >
                          {Math.round(sweep.geometry.estimatedDryMassKg)} kg
                          {renderWinnerPill(win)}
                        </td>
                      );
                    })}
                  </tr>
                  <tr>
                    <td>{dict.compare.powerToWeight}</td>
                    {sweeps.map(({ eng, powerToWeight }) => {
                      const win = winners.powerToWeight.has(eng.id);
                      return (
                        <td
                          key={eng.id}
                          className="mono-cell"
                          style={win ? WINNER_CELL_STYLE : undefined}
                        >
                          {powerToWeight.toFixed(3)} {pwrUnit}/kg
                          {renderWinnerPill(win)}
                        </td>
                      );
                    })}
                  </tr>
                  <tr>
                    <td>{dict.compare.maxPcp}</td>
                    {sweeps.map(({ eng, sweep }) => (
                      <td key={eng.id} className="mono-cell">
                        {formatPressure(sweep.maxPeakCylinderPressurePa, units.pressure, 0)}
                      </td>
                    ))}
                  </tr>
                  <tr>
                    <td>{dict.compare.estCost}</td>
                    {sweeps.map(({ eng, sweep }) => {
                      const win = winners.estCost.has(eng.id);
                      return (
                        <td
                          key={eng.id}
                          className="mono-cell"
                          style={win ? WINNER_CELL_STYLE : undefined}
                        >
                          €{sweep.geometry.estimatedCostEur.toLocaleString('en-US')}
                          {renderWinnerPill(win)}
                        </td>
                      );
                    })}
                  </tr>
                  <tr>
                    <td>{dict.compare.safetyStatus}</td>
                    {sweeps.map(({ eng, sweep }) => (
                      <td key={eng.id}>
                        <span
                          className={`badge ${
                            sweep.overallStatus === 'critical'
                              ? 'badge-critical'
                              : sweep.overallStatus === 'warning'
                                ? 'badge-warning'
                                : 'badge-ok'
                          }`}
                        >
                          {sweep.overallStatus}
                        </span>
                      </td>
                    ))}
                  </tr>
                </tbody>
              </table>
            </div>
          </div>

          {/* On-Demand Cached Phase 2–4 Benchmark Comparison Card */}
          <div className="panel" data-testid="comparison-benchmark-card">
            <div className="panel-header">
              <div>
                <h2 className="panel-title">
                  {isSv
                    ? 'Fas 2–4 Benchmarksvit (Hållbarhet B10, Turbo & Fordonsrutt)'
                    : 'Phase 2–4 Benchmark Suite (B10 Durability, Turbo & Vehicle Route)'}
                </h2>
                <p style={{ margin: '4px 0 0', fontSize: 12.5, color: 'var(--ink-secondary)' }}>
                  {isSv
                    ? 'Beräknas asynkront i Web Worker och cachas per motor och rutt.'
                    : 'Computed off-main-thread in the Web Worker and cached per engine and route.'}
                </p>
              </div>
              <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
                {benchRunning && (
                  <span className="pill" style={{ color: 'var(--accent-cyan)' }}>
                    {isSv ? 'Simulerar' : 'Simulating'} {benchProgress.done}/{benchProgress.total}…
                  </span>
                )}
                <button
                  type="button"
                  id="btn-compare-run-bench"
                  className="btn btn-primary btn-sm"
                  style={{ minHeight: 44 }}
                  disabled={benchRunning}
                  onClick={() => {
                    if (!benchEnabled) {
                      setBenchEnabled(true);
                    } else {
                      void executeBenchmarks(selectedEngines, benchRoute);
                    }
                  }}
                >
                  {benchRunning
                    ? isSv
                      ? 'Beräknar…'
                      : 'Computing…'
                    : hasAnyBenchData
                      ? isSv
                        ? 'Uppdatera benchmark'
                        : 'Refresh Benchmark'
                      : isSv
                        ? 'Kör Fas 2–4 Benchmark'
                        : 'Run Phase 2–4 Benchmark'}
                </button>
              </div>
            </div>

            {/* Selectable Vehicle Route Benchmark Switcher (>= 44px touch targets) */}
            <div
              className="segmented"
              role="tablist"
              aria-label={isSv ? 'Fordonsrutt för benchmark' : 'Vehicle Benchmark Route'}
              style={{ marginBottom: 12 }}
            >
              {BENCH_ROUTES.map((r) => (
                <button
                  key={r.key}
                  type="button"
                  id={`btn-compare-route-${r.key}`}
                  role="tab"
                  aria-selected={benchRoute === r.key}
                  className={`segmented-btn ${benchRoute === r.key ? 'active' : ''}`}
                  onClick={() => setBenchRoute(r.key)}
                >
                  {isSv ? r.labelSv : r.labelEn}
                </button>
              ))}
            </div>

            {!benchEnabled && !hasAnyBenchData ? (
              <div
                style={{
                  padding: '16px 14px',
                  borderRadius: 'var(--radius-sm)',
                  background: 'var(--surface-inset)',
                  border: '1px solid var(--border-subtle)',
                  color: 'var(--ink-secondary)',
                  fontSize: 13,
                }}
              >
                {isSv
                  ? 'Tryck på "Kör Fas 2–4 Benchmark" för att jämföra B10-livslängd (HD Fjärrtransport), transient turbolag (10→90 %) samt vald fordonsrutt sida vid sida.'
                  : 'Tap "Run Phase 2–4 Benchmark" to compare HD Long-Haul B10 life, transient 10→90% turbo lag, and the selected heavy-truck route side by side.'}
              </div>
            ) : (
              <div className="data-table-wrap">
                <table className="data-table" data-testid="comparison-benchmark-table">
                  <thead>
                    <tr>
                      <th>{dict.compare.metric}</th>
                      {benchRows.map(({ eng }, idx) => (
                        <th key={eng.id} style={{ color: SERIES_COLORS[idx % SERIES_COLORS.length] }}>
                          {eng.name}
                        </th>
                      ))}
                    </tr>
                  </thead>
                  <tbody>
                    {/* Durability: hd_long_haul B10 Life */}
                    <tr>
                      <td>
                        {dict.durability.labels.projectedB10} ({dict.durability.dutyProfiles.hd_long_haul})
                      </td>
                      {benchRows.map(({ eng, durability }) => {
                        const win = benchWinners.b10.has(eng.id);
                        return (
                          <td
                            key={eng.id}
                            className="mono-cell"
                            style={win ? WINNER_CELL_STYLE : undefined}
                          >
                            {durability ? (
                              <div>
                                <strong style={{ color: 'var(--accent-cyan)' }}>
                                  {formatHours(durability.projectedB10LifeHours)}
                                </strong>{' '}
                                <span style={{ color: 'var(--ink-secondary)' }}>
                                  ({formatKm(durability.projectedB10DistanceKm)})
                                </span>
                                {renderWinnerPill(win)}
                                <div style={{ fontSize: 11, color: 'var(--ink-muted)', marginTop: 2 }}>
                                  {dict.durability.labels.limitingSubsystem}:{' '}
                                  {dict.durability.subsystems[durability.limitingComponent]}
                                </div>
                              </div>
                            ) : (
                              <span style={{ color: 'var(--ink-muted)' }}>…</span>
                            )}
                          </td>
                        );
                      })}
                    </tr>

                    {/* Turbo: Transient 10->90% Lag */}
                    <tr>
                      <td>{dict.dyno.instruments.boostLag}</td>
                      {benchRows.map(({ eng, turbo }) => {
                        const win = benchWinners.turboLag.has(eng.id);
                        return (
                          <td
                            key={eng.id}
                            className="mono-cell"
                            style={win ? WINNER_CELL_STYLE : undefined}
                          >
                            {turbo ? (
                              turbo.isNa ? (
                                <span style={{ color: 'var(--ink-secondary)' }}>NA</span>
                              ) : (
                                <>
                                  {turbo.lagS !== null ? `${turbo.lagS.toFixed(2)} s` : '—'}
                                  {renderWinnerPill(win)}
                                  {turbo.surgeEvents > 0 && (
                                    <span
                                      className="pill pill-critical"
                                      style={{ fontSize: 10, padding: '1px 6px', marginLeft: 6 }}
                                    >
                                      SURGE
                                    </span>
                                  )}
                                </>
                              )
                            ) : (
                              <span style={{ color: 'var(--ink-muted)' }}>…</span>
                            )}
                          </td>
                        );
                      })}
                    </tr>

                    {/* Route-Specific Vehicle Benchmark Rows */}
                    {benchRoute === 'ecoloop' && (
                      <>
                        <tr>
                          <td>
                            40 t Eco-Loop · {dict.vehicle.kpis.fuelEconomy}
                          </td>
                          {benchRows.map(({ eng, vehicle }) => {
                            const win = benchWinners.ecoEnergy.has(eng.id);
                            return (
                              <td
                                key={eng.id}
                                className="mono-cell"
                                style={win ? WINNER_CELL_STYLE : undefined}
                              >
                                {vehicle ? (
                                  vehicle.completed ? (
                                    <div>
                                      <strong>
                                        {formatFuelEconomy(
                                          vehicle.summary.fuelVolumePerM,
                                          vehicle.summary.fuelMassPerM,
                                          vehicle.fuelType,
                                        )}
                                      </strong>
                                      {renderWinnerPill(win)}
                                      <div style={{ fontSize: 11, color: 'var(--ink-muted)', marginTop: 2 }}>
                                        {Units.jPerMToKwhPer100Km(vehicle.summary.fuelEnergyPerM).toFixed(0)} kWh/100 km
                                      </div>
                                    </div>
                                  ) : (
                                    <span className="badge badge-critical">
                                      {dict.vehicle.badges.stalledOnGrade}
                                    </span>
                                  )
                                ) : (
                                  <span style={{ color: 'var(--ink-muted)' }}>…</span>
                                )}
                              </td>
                            );
                          })}
                        </tr>
                        <tr>
                          <td>40 t Eco-Loop · {dict.vehicle.kpis.co2PerKm} (g/km)</td>
                          {benchRows.map(({ eng, vehicle }) => {
                            const win = benchWinners.ecoCo2Km.has(eng.id);
                            return (
                              <td
                                key={eng.id}
                                className="mono-cell"
                                style={win ? WINNER_CELL_STYLE : undefined}
                              >
                                {vehicle ? (
                                  vehicle.completed ? (
                                    <>
                                      {Units.kgPerMToGramsPerKm(vehicle.summary.co2MassPerM).toFixed(0)} g CO₂/km
                                      {renderWinnerPill(win)}
                                    </>
                                  ) : (
                                    '—'
                                  )
                                ) : (
                                  <span style={{ color: 'var(--ink-muted)' }}>…</span>
                                )}
                              </td>
                            );
                          })}
                        </tr>
                        <tr>
                          <td>
                            40 t Eco-Loop · {isSv ? 'Frakt-CO₂' : 'Freight CO₂'} (g/(t·km))
                          </td>
                          {benchRows.map(({ eng, vehicle }) => {
                            const win = benchWinners.ecoCo2TKm.has(eng.id);
                            const gPerTKm =
                              vehicle && vehicle.completed && vehicle.summary.co2MassPerKgM !== undefined
                                ? Units.kgPerMToGramsPerKm(vehicle.summary.co2MassPerKgM * 1000)
                                : null;
                            return (
                              <td
                                key={eng.id}
                                className="mono-cell"
                                style={win ? WINNER_CELL_STYLE : undefined}
                              >
                                {vehicle ? (
                                  gPerTKm !== null ? (
                                    <>
                                      {gPerTKm.toFixed(1)} g CO₂/(t·km)
                                      {renderWinnerPill(win)}
                                    </>
                                  ) : (
                                    '—'
                                  )
                                ) : (
                                  <span style={{ color: 'var(--ink-muted)' }}>…</span>
                                )}
                              </td>
                            );
                          })}
                        </tr>
                      </>
                    )}

                    {benchRoute === 'timber' && (
                      <>
                        <tr>
                          <td>
                            74 t {isSv ? 'Timmerbacke' : 'Timber Climb'} · {dict.vehicle.kpis.minClimbSpeed}
                          </td>
                          {benchRows.map(({ eng, vehicle }) => {
                            const win = benchWinners.timberClimb.has(eng.id);
                            return (
                              <td
                                key={eng.id}
                                className="mono-cell"
                                style={win ? WINNER_CELL_STYLE : undefined}
                              >
                                {vehicle ? (
                                  vehicle.completed && !vehicle.stalledOnGrade && vehicle.summary.minClimbSpeedMs !== null ? (
                                    <>
                                      <strong style={{ color: 'var(--accent-amber)' }}>
                                        {Units.msToKmh(vehicle.summary.minClimbSpeedMs).toFixed(1)} km/h
                                      </strong>
                                      {renderWinnerPill(win)}
                                    </>
                                  ) : (
                                    <span className="badge badge-critical">
                                      {dict.vehicle.badges.stalledOnGrade}
                                    </span>
                                  )
                                ) : (
                                  <span style={{ color: 'var(--ink-muted)' }}>…</span>
                                )}
                              </td>
                            );
                          })}
                        </tr>
                        <tr>
                          <td>
                            74 t {isSv ? 'Timmerbacke' : 'Timber Climb'} · {dict.vehicle.kpis.avgSpeed}
                          </td>
                          {benchRows.map(({ eng, vehicle }) => (
                            <td key={eng.id} className="mono-cell">
                              {vehicle ? (
                                vehicle.completed ? (
                                  `${Units.msToKmh(vehicle.summary.avgSpeedMs).toFixed(1)} km/h`
                                ) : (
                                  '—'
                                )
                              ) : (
                                <span style={{ color: 'var(--ink-muted)' }}>…</span>
                              )}
                            </td>
                          ))}
                        </tr>
                      </>
                    )}

                    {benchRoute === 'alpine' && (
                      <>
                        <tr>
                          <td>
                            64 t {isSv ? 'Alppass VEB+' : 'Alpine VEB+'} · {dict.vehicle.kpis.peakBrakeTemp}
                          </td>
                          {benchRows.map(({ eng, vehicle }) => {
                            const win = benchWinners.alpineBrakeTemp.has(eng.id);
                            const tempC = vehicle
                              ? Units.kelvinToCelsius(vehicle.summary.peakServiceBrakeTempK)
                              : null;
                            return (
                              <td
                                key={eng.id}
                                className="mono-cell"
                                style={win ? WINNER_CELL_STYLE : undefined}
                              >
                                {vehicle ? (
                                  vehicle.completed ? (
                                    <>
                                      <strong
                                        style={{
                                          color:
                                            tempC !== null && tempC >= 450
                                              ? 'var(--accent-critical)'
                                              : tempC !== null && tempC >= 350
                                                ? 'var(--accent-amber)'
                                                : 'var(--accent-emerald)',
                                        }}
                                      >
                                        {formatTempC(vehicle.summary.peakServiceBrakeTempK)}
                                      </strong>
                                      {renderWinnerPill(win)}
                                      {vehicle.brakeFadeOccurred && (
                                        <span
                                          className="pill pill-critical"
                                          style={{ fontSize: 10, padding: '1px 6px', marginLeft: 6 }}
                                        >
                                          FADE
                                        </span>
                                      )}
                                    </>
                                  ) : (
                                    <span className="badge badge-critical">
                                      {dict.vehicle.badges.stalledOnGrade}
                                    </span>
                                  )
                                ) : (
                                  <span style={{ color: 'var(--ink-muted)' }}>…</span>
                                )}
                              </td>
                            );
                          })}
                        </tr>
                        <tr>
                          <td>
                            64 t {isSv ? 'Alppass VEB+' : 'Alpine VEB+'} · {dict.vehicle.kpis.vebShare}
                          </td>
                          {benchRows.map(({ eng, vehicle }) => {
                            const win = benchWinners.alpineVebShare.has(eng.id);
                            return (
                              <td
                                key={eng.id}
                                className="mono-cell"
                                style={win ? WINNER_CELL_STYLE : undefined}
                              >
                                {vehicle ? (
                                  vehicle.completed ? (
                                    <>
                                      {(vehicle.summary.vebBrakingShare * 100).toFixed(0)} %
                                      {renderWinnerPill(win)}
                                    </>
                                  ) : (
                                    '—'
                                  )
                                ) : (
                                  <span style={{ color: 'var(--ink-muted)' }}>…</span>
                                )}
                              </td>
                            );
                          })}
                        </tr>
                      </>
                    )}
                  </tbody>
                </table>
              </div>
            )}
          </div>
        </div>
      )}
    </div>
  );
};
