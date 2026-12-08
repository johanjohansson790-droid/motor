import React, { useMemo } from 'react';
import { EngineCrossSectionCanvas } from '../components/EngineCrossSectionCanvas';
import type { Dict } from '../i18n';
import { computeGeometry } from '../sim/design/geometry';
import { evaluateInstantDamageRates, sanitizeWearState } from '../sim/durability/wearModel';
import { REFERENCE_ENGINES } from '../sim/presets/referenceEngines';
import { createWarmThermalState } from '../sim/thermal/thermalModel';
import { DEFAULT_AMBIENT, evaluateOperatingPoint } from '../sim/thermodynamics/cycleModel';
import type {
  ChallengeEvaluation,
  ComponentWearState,
  DynoSweepResult,
  DynoTestRun,
  EngineConfig,
  VehicleRunRecord,
} from '../sim/types';
import {
  formatBsfc,
  formatDurationMmSs,
  formatFuelEconomy,
  formatHours,
  formatKm,
  formatPowerDual,
  formatPowerPrimary,
  Units,
  type UnitPreferences,
} from '../utils/units';

export type NavSection =
  | 'home'
  | 'designer'
  | 'studio3d'
  | 'ecu'
  | 'library'
  | 'dyno'
  | 'vehicle'
  | 'compare'
  | 'challenges'
  | 'settings';

const TOTAL_CHALLENGES = 10;

export interface HomeViewProps {
  dict: Dict;
  units: UnitPreferences;
  activeEngine: EngineConfig;
  activeSweep: DynoSweepResult;
  savedEngines: EngineConfig[];
  challengeResults: ChallengeEvaluation[];
  wearState?: ComponentWearState;
  savedRuns?: DynoTestRun[];
  vehicleRuns?: VehicleRunRecord[];
  onNavigate: (section: NavSection) => void;
  onSelectEngine: (engine: EngineConfig, openIn?: NavSection) => void;
  onCreateBlankEngine: () => void;
  onOpenDynoRun?: (run: DynoTestRun) => void;
  onOpenVehicleRun?: (run: VehicleRunRecord) => void;
}

type RecentRunItem =
  | { kind: 'dyno'; createdAt: number; run: DynoTestRun }
  | { kind: 'vehicle'; createdAt: number; run: VehicleRunRecord };

export const HomeView: React.FC<HomeViewProps> = ({
  dict,
  units,
  activeEngine,
  activeSweep,
  savedEngines,
  challengeResults,
  wearState,
  savedRuns = [],
  vehicleRuns = [],
  onNavigate,
  onSelectEngine,
  onCreateBlankEngine,
  onOpenDynoRun,
  onOpenVehicleRun,
}) => {
  const passedChallenges = challengeResults.filter((r) => r.allRequiredPassed).length;
  const goldCount = challengeResults.filter((r) => r.allRequiredPassed && r.medal === 'gold').length;
  const silverCount = challengeResults.filter(
    (r) => r.allRequiredPassed && r.medal === 'silver',
  ).length;
  const bronzeCount = challengeResults.filter(
    (r) => r.allRequiredPassed && r.medal === 'bronze',
  ).length;
  const challengePct = Math.min(100, Math.round((passedChallenges / TOTAL_CHALLENGES) * 100));

  const previewRpm = Math.max(activeEngine.idleRpm, Math.min(activeEngine.redlineRpm, 1100));

  const previewOperatingPoint = useMemo(
    () =>
      evaluateOperatingPoint(
        activeEngine,
        previewRpm,
        1.0,
        DEFAULT_AMBIENT,
        activeSweep.geometry,
      ),
    [activeEngine, activeSweep.geometry, previewRpm],
  );

  const wear = useMemo(() => sanitizeWearState(wearState), [wearState]);

  const projectedB10Hours = useMemo(() => {
    if (wear.projectedB10LifeHours !== null && Number.isFinite(wear.projectedB10LifeHours)) {
      return wear.projectedB10LifeHours;
    }
    const peakPowerOp =
      activeSweep.points.find((p) => p.rpm === activeSweep.peakPower.rpm) ??
      evaluateOperatingPoint(
        activeEngine,
        activeSweep.peakPower.rpm,
        1.0,
        DEFAULT_AMBIENT,
        activeSweep.geometry,
      );
    const warmThermal = createWarmThermalState(activeEngine, DEFAULT_AMBIENT);
    const rates = evaluateInstantDamageRates(
      activeEngine,
      activeSweep.geometry,
      peakPowerOp,
      warmThermal,
    );
    return rates.instantB10LifeHours;
  }, [
    activeEngine,
    activeSweep.geometry,
    activeSweep.peakPower.rpm,
    activeSweep.points,
    wear.projectedB10LifeHours,
  ]);

  const healthPct = Math.round(wear.overallHealthRatio * 100);
  const maxWear = 1 - wear.overallHealthRatio;
  const healthFillClass = wear.hasFailed
    ? 'failed'
    : maxWear >= 0.8
      ? 'critical'
      : maxWear >= 0.45
        ? 'worn'
        : 'healthy';
  const healthColor = wear.hasFailed
    ? 'var(--accent-critical)'
    : healthFillClass === 'critical'
      ? 'var(--accent-warning)'
      : healthFillClass === 'worn'
        ? 'var(--accent-amber)'
        : 'var(--accent-emerald)';
  const needsMaintenance = wear.hasFailed || wear.status === 'critical' || wear.status === 'worn';

  const sweepStatusLabel =
    activeSweep.overallStatus === 'critical'
      ? dict.designer.statusCritical
      : activeSweep.overallStatus === 'warning'
        ? dict.designer.statusWarning
        : dict.designer.statusOk;
  const sweepBadgeClass =
    activeSweep.overallStatus === 'critical'
      ? 'badge-critical'
      : activeSweep.overallStatus === 'warning'
        ? 'badge-warning'
        : 'badge-ok';

  const recentRuns = useMemo<RecentRunItem[]>(() => {
    const items: RecentRunItem[] = [
      ...savedRuns.map((run) => ({ kind: 'dyno' as const, createdAt: run.createdAt, run })),
      ...vehicleRuns.map((run) => ({ kind: 'vehicle' as const, createdAt: run.createdAt, run })),
    ];
    items.sort((a, b) => b.createdAt - a.createdAt);
    return items.slice(0, 5);
  }, [savedRuns, vehicleRuns]);

  const savedEngineDisplacements = useMemo(() => {
    const map = new Map<string, number>();
    for (const eng of savedEngines.slice(0, 5)) {
      map.set(eng.id, computeGeometry(eng).totalDisplacementM3);
    }
    return map;
  }, [savedEngines]);

  return (
    <div>
      <section className="hero-panel">
        <div>
          <h1 className="hero-headline">{dict.home.heroTitle}</h1>
          <p className="hero-copy">{dict.home.heroBody}</p>
          <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
            <div className="btn-row">
              <button
                type="button"
                id="btn-home-designer"
                className="btn btn-primary"
                onClick={() => onNavigate('designer')}
              >
                {dict.home.startSandbox}
              </button>
              <button
                type="button"
                id="btn-home-studio3d"
                className="btn btn-secondary"
                onClick={() => onNavigate('studio3d')}
              >
                {dict.home.openStudio3d}
              </button>
              <button
                type="button"
                id="btn-home-dyno"
                className="btn"
                onClick={() => onNavigate('dyno')}
              >
                {dict.home.openDyno}
              </button>
              <button
                type="button"
                id="btn-home-vehicle"
                className="btn"
                onClick={() => onNavigate('vehicle')}
              >
                {dict.home.openVehicle}
              </button>
            </div>
            <div className="btn-row">
              <button
                type="button"
                id="btn-home-ecu"
                className="btn btn-sm"
                onClick={() => onNavigate('ecu')}
              >
                {dict.home.openEcu}
              </button>
              <button
                type="button"
                id="btn-home-challenges"
                className="btn btn-sm"
                onClick={() => onNavigate('challenges')}
              >
                {dict.home.openChallenges}
              </button>
              <button
                type="button"
                id="btn-home-new-engine"
                className="btn btn-sm"
                onClick={onCreateBlankEngine}
              >
                {dict.home.newFromScratch}
              </button>
            </div>
          </div>
        </div>

        <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
          <div
            style={{
              display: 'flex',
              justifyContent: 'space-between',
              alignItems: 'center',
              gap: 8,
              flexWrap: 'wrap',
            }}
          >
            <span className="kpi-label">{dict.home.activeEngineLabel}</span>
            <div style={{ display: 'flex', alignItems: 'center', gap: 6, flexWrap: 'wrap' }}>
              <span className="badge badge-amber">{activeEngine.name}</span>
              <span className={`badge ${sweepBadgeClass}`}>{sweepStatusLabel}</span>
            </div>
          </div>

          <EngineCrossSectionCanvas
            config={activeEngine}
            previewRpm={previewRpm}
            operatingPoint={previewOperatingPoint}
            units={units}
          />

          <div
            className="mono"
            style={{
              display: 'flex',
              justifyContent: 'space-between',
              gap: 8,
              flexWrap: 'wrap',
              fontSize: 13,
              color: 'var(--ink-secondary)',
            }}
          >
            <span>
              {Units.m3ToLiters(activeSweep.geometry.totalDisplacementM3).toFixed(2)} L ·{' '}
              {activeEngine.layout}
            </span>
            <span style={{ color: 'var(--accent-cyan)', fontWeight: 700 }}>
              {formatPowerDual(activeSweep.peakPower.powerW, units.power)}
            </span>
            <span style={{ color: 'var(--accent-amber)', fontWeight: 700 }}>
              {activeSweep.peakTorque.torqueNm.toFixed(0)} Nm
            </span>
          </div>

          {/* Active Engine Health / B10 Gauge + Status Card */}
          <div
            data-testid="home-health-card"
            style={{
              display: 'flex',
              flexDirection: 'column',
              gap: 8,
              padding: '10px 12px',
              borderRadius: 'var(--radius-sm)',
              background: 'var(--surface-inset)',
              border: `1px solid ${
                wear.hasFailed
                  ? 'rgba(239, 68, 68, 0.5)'
                  : needsMaintenance
                    ? 'rgba(245, 158, 11, 0.4)'
                    : 'var(--border-subtle)'
              }`,
            }}
          >
            <div
              style={{
                display: 'flex',
                justifyContent: 'space-between',
                alignItems: 'center',
                gap: 8,
                flexWrap: 'wrap',
              }}
            >
              <span className="kpi-label">{dict.home.healthTitle}</span>
              <span
                className={`badge ${
                  wear.hasFailed
                    ? 'badge-critical'
                    : wear.status === 'critical'
                      ? 'badge-warning'
                      : wear.status === 'worn'
                        ? 'badge-amber'
                        : 'badge-ok'
                }`}
              >
                {dict.durability.statuses[wear.status]}
              </span>
            </div>

            <div className="wear-bar" aria-hidden="true">
              <div
                className={`wear-fill ${healthFillClass}`}
                style={{ width: `${Math.min(100, Math.max(0, healthPct))}%` }}
              />
            </div>

            <div
              className="mono"
              style={{
                display: 'flex',
                justifyContent: 'space-between',
                alignItems: 'center',
                gap: 8,
                flexWrap: 'wrap',
                fontSize: 12,
                color: 'var(--ink-secondary)',
              }}
            >
              <span>
                {dict.durability.labels.health}:{' '}
                <strong style={{ color: healthColor }}>{healthPct}%</strong>
              </span>
              <span>
                {dict.durability.labels.b10Short}:{' '}
                <strong style={{ color: 'var(--ink-primary)' }}>
                  {formatHours(projectedB10Hours)}
                </strong>
              </span>
              <span>
                {formatHours(wear.operatingHours)}
                {wear.accumulatedDistanceKm >= 0.1
                  ? ` · ${formatKm(wear.accumulatedDistanceKm)}`
                  : ''}
              </span>
            </div>

            {needsMaintenance && (
              <button
                type="button"
                id="btn-home-durability-jump"
                className={`btn btn-sm ${wear.hasFailed ? 'btn-danger' : 'btn-secondary'}`}
                onClick={() => onNavigate('dyno')}
                style={{ width: '100%' }}
              >
                {dict.durability.labels.overhaulBtn} → {dict.dyno.tabs.durability}
              </button>
            )}
          </div>
        </div>
      </section>

      <div className="kpi-strip" style={{ marginBottom: 18 }}>
        <div className="kpi-card">
          <span className="kpi-label">{dict.home.quickStats.presets}</span>
          <span className="kpi-value">{REFERENCE_ENGINES.length}</span>
          <span className="kpi-sub">{dict.home.fuelSummary}</span>
        </div>
        <div className="kpi-card">
          <span className="kpi-label">{dict.home.quickStats.challenges}</span>
          <span className="kpi-value">
            {passedChallenges}/{TOTAL_CHALLENGES}
          </span>
          <span className="kpi-sub">
            {dict.home.quickStats.medals} · {challengePct}%
          </span>
        </div>
        <div className="kpi-card">
          <span className="kpi-label">{dict.home.quickStats.savedBuilds}</span>
          <span className="kpi-value">{savedEngines.length}</span>
          <span className="kpi-sub">IndexedDB · Offline</span>
        </div>
        <div className="kpi-card">
          <span className="kpi-label">{dict.common.metrics.bsfc}</span>
          <span className="kpi-value">{formatBsfc(activeSweep.bestBsfc.bsfcKgPerJ)}</span>
          <span className="kpi-sub">
            BTE {(activeSweep.bestBsfc.brakeThermalEfficiency * 100).toFixed(1)} %
          </span>
        </div>
      </div>

      {/* Engineering Command Center Row: Challenge Progress & Recent Runs */}
      <div className="two-col-grid" style={{ marginBottom: 16 }}>
        <div className="panel" data-testid="home-challenge-progress">
          <div className="panel-header">
            <h2 className="panel-title">{dict.home.challengeProgress}</h2>
            <span className={`badge ${passedChallenges === TOTAL_CHALLENGES ? 'badge-ok' : 'badge-amber'}`}>
              {passedChallenges}/{TOTAL_CHALLENGES}
            </span>
          </div>

          <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
            <div className="limit-bar-track" style={{ height: 10 }}>
              <div
                className={`limit-bar-fill ${passedChallenges === TOTAL_CHALLENGES ? 'ok' : ''}`}
                style={{
                  width: `${challengePct}%`,
                  background:
                    passedChallenges === TOTAL_CHALLENGES
                      ? 'var(--accent-emerald)'
                      : 'var(--accent-amber)',
                }}
              />
            </div>

            <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8 }}>
              <span className="badge badge-amber mono">
                {dict.challenges.medals.gold}: {goldCount}
              </span>
              <span className="badge badge-info mono">
                {dict.challenges.medals.silver}: {silverCount}
              </span>
              <span className="badge badge-ok mono">
                {dict.challenges.medals.bronze}: {bronzeCount}
              </span>
            </div>

            <div className="btn-row">
              <button
                type="button"
                id="btn-home-next-challenge"
                className="btn btn-sm btn-secondary"
                onClick={() => onNavigate('challenges')}
              >
                {dict.home.openChallenges}
              </button>
            </div>
          </div>
        </div>

        <div className="panel" data-testid="home-recent-runs">
          <div className="panel-header">
            <h2 className="panel-title">{dict.home.recentRunsTitle}</h2>
            <span className="badge badge-neutral mono">
              {savedRuns.length + vehicleRuns.length}
            </span>
          </div>

          {recentRuns.length === 0 ? (
            <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
              <p style={{ margin: 0, fontSize: 13, color: 'var(--ink-secondary)' }}>
                {dict.dyno.noSavedRuns}
              </p>
              <div className="btn-row">
                <button
                  type="button"
                  className="btn btn-sm"
                  onClick={() => onNavigate('dyno')}
                >
                  {dict.home.openDyno}
                </button>
                <button
                  type="button"
                  className="btn btn-sm"
                  onClick={() => onNavigate('vehicle')}
                >
                  {dict.home.openVehicle}
                </button>
              </div>
            </div>
          ) : (
            <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
              {recentRuns.map((item) => {
                if (item.kind === 'dyno') {
                  const run = item.run;
                  const modeLabel = dict.dyno.modes[run.mode] ?? run.mode;
                  const metricText =
                    run.mode === 'durability_test' && run.durabilityResult
                      ? `${dict.durability.labels.b10Short} ${formatHours(
                          run.durabilityResult.projectedB10LifeHours,
                        )}`
                      : `${formatPowerPrimary(run.summary.peakPowerW, units.power)} · ${run.summary.peakTorqueNm.toFixed(0)} Nm`;
                  return (
                    <button
                      key={`dyno-${run.id}`}
                      type="button"
                      className="btn btn-sm"
                      onClick={() =>
                        onOpenDynoRun ? onOpenDynoRun(run) : onNavigate('dyno')
                      }
                      style={{
                        width: '100%',
                        justifyContent: 'space-between',
                        textAlign: 'left',
                        padding: '8px 12px',
                        minHeight: 48,
                        background: 'var(--surface-inset)',
                        borderColor: 'var(--border-subtle)',
                      }}
                    >
                      <span
                        style={{
                          display: 'flex',
                          alignItems: 'center',
                          gap: 8,
                          minWidth: 0,
                          overflow: 'hidden',
                        }}
                      >
                        <span className="badge badge-amber">{dict.nav.dyno}</span>
                        <span
                          style={{
                            overflow: 'hidden',
                            textOverflow: 'ellipsis',
                            whiteSpace: 'nowrap',
                          }}
                        >
                          {run.engineName} ·{' '}
                          <span style={{ color: 'var(--ink-secondary)', fontWeight: 500 }}>
                            {modeLabel}
                          </span>
                        </span>
                      </span>
                      <span
                        className="mono"
                        style={{ fontSize: 12, color: 'var(--accent-cyan)', flexShrink: 0 }}
                      >
                        {metricText}
                      </span>
                    </button>
                  );
                }

                const vRun = item.run;
                const routeTitle = dict.vehicle.routes[vRun.routeId]?.title ?? vRun.routeId;
                const fuelText = formatFuelEconomy(
                  vRun.summary.fuelVolumePerM,
                  vRun.summary.fuelMassPerM,
                  vRun.fuelType,
                );
                return (
                  <button
                    key={`vehicle-${vRun.id}`}
                    type="button"
                    className="btn btn-sm"
                    onClick={() =>
                      onOpenVehicleRun ? onOpenVehicleRun(vRun) : onNavigate('vehicle')
                    }
                    style={{
                      width: '100%',
                      justifyContent: 'space-between',
                      textAlign: 'left',
                      padding: '8px 12px',
                      minHeight: 48,
                      background: 'var(--surface-inset)',
                      borderColor: 'var(--border-subtle)',
                    }}
                  >
                    <span
                      style={{
                        display: 'flex',
                        alignItems: 'center',
                        gap: 8,
                        minWidth: 0,
                        overflow: 'hidden',
                      }}
                    >
                      <span className="badge badge-info">{dict.nav.vehicle}</span>
                      <span
                        style={{
                          overflow: 'hidden',
                          textOverflow: 'ellipsis',
                          whiteSpace: 'nowrap',
                        }}
                      >
                        {vRun.engineName} ·{' '}
                        <span style={{ color: 'var(--ink-secondary)', fontWeight: 500 }}>
                          {routeTitle}
                        </span>
                      </span>
                    </span>
                    <span
                      className="mono"
                      style={{ fontSize: 12, color: 'var(--accent-emerald)', flexShrink: 0 }}
                    >
                      {fuelText} · {formatDurationMmSs(vRun.summary.elapsedTimeS)}
                    </span>
                  </button>
                );
              })}
            </div>
          )}
        </div>
      </div>

      <div className="two-col-grid">
        <div className="panel">
          <div className="panel-header">
            <h2 className="panel-title">{dict.home.recentEnginesTitle}</h2>
            <button
              type="button"
              className="btn btn-sm"
              onClick={() => onNavigate('library')}
            >
              {dict.home.browsePresets}
            </button>
          </div>
          {savedEngines.length === 0 ? (
            <p style={{ color: 'var(--ink-secondary)', margin: '8px 0 0', fontSize: 14 }}>
              {dict.home.noSavedEngines}
            </p>
          ) : (
            <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
              {savedEngines.slice(0, 5).map((eng) => {
                const dispM3 = savedEngineDisplacements.get(eng.id);
                return (
                  <div
                    key={eng.id}
                    style={{
                      display: 'flex',
                      justifyContent: 'space-between',
                      alignItems: 'center',
                      gap: 10,
                      flexWrap: 'wrap',
                      padding: '10px 12px',
                      borderRadius: 8,
                      background: 'var(--surface-inset)',
                      border: '1px solid var(--border-subtle)',
                    }}
                  >
                    <div>
                      <div style={{ fontWeight: 700, fontSize: 14 }}>{eng.name}</div>
                      <div className="mono" style={{ fontSize: 12, color: 'var(--ink-secondary)' }}>
                        {eng.layout}
                        {dispM3 !== undefined ? ` · ${Units.m3ToLiters(dispM3).toFixed(2)} L` : ''} ·{' '}
                        {Units.mToMm(eng.boreM).toFixed(0)}×{Units.mToMm(eng.strokeM).toFixed(0)} mm ·{' '}
                        CR {eng.compressionRatio.toFixed(1)}:1
                      </div>
                    </div>
                    <div style={{ display: 'flex', gap: 6 }}>
                      <button
                        type="button"
                        className="btn btn-sm"
                        onClick={() => onSelectEngine(eng, 'designer')}
                      >
                        {dict.nav.designer}
                      </button>
                      <button
                        type="button"
                        className="btn btn-sm btn-secondary"
                        onClick={() => onSelectEngine(eng, 'dyno')}
                      >
                        {dict.nav.dyno}
                      </button>
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </div>

        <div className="panel">
          <div className="panel-header">
            <h2 className="panel-title">{dict.home.roadmapNoticeTitle}</h2>
            <span className="badge badge-info">{dict.home.editionBadge}</span>
          </div>
          <p style={{ color: 'var(--ink-secondary)', fontSize: 14, margin: '0 0 12px' }}>
            {dict.home.roadmapNoticeBody}
          </p>
          <button
            type="button"
            className="btn btn-sm"
            onClick={() => onNavigate('settings')}
          >
            {dict.settings.limitationsTitle}
          </button>
        </div>
      </div>
    </div>
  );
};
