import React, { useMemo, useState } from 'react';
import { getDictionary, type Dict } from '../i18n';
import type {
  AspirationType,
  ComponentFailureEvent,
  ComponentWearState,
  DurabilityHealthStatus,
  DurabilityTestResult,
  DurabilityTimelineSample,
  FailureRootCauseId,
  WearComponentId,
} from '../sim/types';
import {
  DEFAULT_UNIT_PREFERENCES,
  formatHours,
  formatKm,
  formatPressure,
  formatTempC,
  type UnitPreferences,
} from '../utils/units';
import { buildSvgPath } from './charts/chartUtils';

/** Structural contract compatible with Del 3A `computeDurabilitySensitivity` results. */
export interface DurabilitySensitivityItem {
  actionId: string;
  label?: string;
  deltaB10Hours: number;
  deltaB10Pct: number;
  deltaPowerPct: number;
  deltaBsfcPct: number;
  deltaCostEur: number;
  projectedB10Hours?: number;
}

export interface DurabilityPanelProps {
  lang: 'sv' | 'en';
  dict?: Dict;
  engineName: string;
  aspiration: AspirationType;
  wearState: ComponentWearState;
  testResult?: DurabilityTestResult | null;
  units?: UnitPreferences;
  onOverhaul?: () => void;
  isOverhauling?: boolean;
  sensitivityItems?: DurabilitySensitivityItem[] | null;
}

const COMPONENT_ORDER: readonly WearComponentId[] = [
  'bearings',
  'pistons',
  'headGasket',
  'turbo',
  'valvetrain',
];

const SUBSYSTEM_COLORS: Record<WearComponentId, string> = {
  bearings: '#f59e0b',
  pistons: '#38bdf8',
  headGasket: '#ef4444',
  turbo: '#10b981',
  valvetrain: '#cbd5e1',
};

function badgeClassForStatus(status: DurabilityHealthStatus): string {
  switch (status) {
    case 'healthy':
      return 'badge badge-ok';
    case 'worn':
      return 'badge badge-amber';
    case 'critical':
      return 'badge badge-warning';
    case 'failed':
      return 'badge badge-critical';
  }
}

function barClassForWear(ratio: number): string {
  if (ratio >= 0.8) return 'critical';
  if (ratio >= 0.45) return 'warning';
  return 'ok';
}

function ratioFromState(state: ComponentWearState, comp: WearComponentId): number {
  switch (comp) {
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

function ratioFromSample(sample: DurabilityTimelineSample, comp: WearComponentId): number {
  switch (comp) {
    case 'bearings':
      return sample.bearingFatigueRatio;
    case 'pistons':
      return sample.pistonThermalFatigueRatio;
    case 'headGasket':
      return sample.headGasketStressRatio;
    case 'turbo':
      return sample.turboOverspeedDamageRatio;
    case 'valvetrain':
      return sample.valvetrainOverspeedRatio;
  }
}

function formatSensitivityActionLabel(item: DurabilitySensitivityItem): string {
  if (item.label && item.label.trim().length > 0) return item.label;
  return item.actionId
    .replace(/[_-]+/g, ' ')
    .replace(/\b\w/g, (ch) => ch.toUpperCase());
}

function formatSignedDeltaHours(deltaH: number): string {
  if (!Number.isFinite(deltaH) || Math.abs(deltaH) < 1e-6) return '0 h';
  return deltaH > 0 ? `+${formatHours(deltaH)}` : `-${formatHours(Math.abs(deltaH))}`;
}

function formatSignedPct(val: number, decimals = 1): string {
  if (!Number.isFinite(val)) return '—';
  const rounded = Number(val.toFixed(decimals));
  if (rounded === 0) return `${(0).toFixed(decimals)}%`;
  return `${rounded > 0 ? '+' : ''}${rounded.toFixed(decimals)}%`;
}

function formatSignedEur(deltaEur: number): string {
  if (!Number.isFinite(deltaEur)) return '—';
  const rounded = Math.round(deltaEur);
  if (rounded === 0) return '€0';
  const abs = Math.abs(rounded)
    .toString()
    .replace(/\B(?=(\d{3})+(?!\d))/g, ' ');
  return `${rounded > 0 ? '+' : '-'}€${abs}`;
}

export const DurabilityPanel: React.FC<DurabilityPanelProps> = ({
  lang,
  dict,
  engineName,
  aspiration,
  wearState,
  testResult = null,
  units = DEFAULT_UNIT_PREFERENCES,
  onOverhaul,
  isOverhauling = false,
  sensitivityItems = null,
}) => {
  const [confirmingOverhaul, setConfirmingOverhaul] = useState(false);
  const [scrubIdx, setScrubIdx] = useState<number | null>(null);

  const d = dict ?? getDictionary(lang);
  const dur = d.durability;
  const isNA = aspiration === 'naturally_aspirated';

  const displayedB10Hours =
    testResult?.projectedB10LifeHours ?? wearState.projectedB10LifeHours;
  const displayedB10Km =
    testResult !== null
      ? testResult.projectedB10DistanceKm
      : displayedB10Hours !== null
        ? displayedB10Hours * 75
        : 0;

  const displayedLimiting = testResult?.limitingComponent ?? wearState.limitingComponent;
  const displayedCause: FailureRootCauseId =
    testResult?.firstFailure?.rootCause ??
    testResult?.dominantCause ??
    wearState.failureEvents[wearState.failureEvents.length - 1]?.rootCause ??
    'cumulative_fatigue_eol';

  const activeFailure: ComponentFailureEvent | null =
    testResult?.firstFailure ??
    (wearState.failureEvents.length > 0
      ? wearState.failureEvents[wearState.failureEvents.length - 1]!
      : null);

  const visibleEvents = useMemo(() => {
    if (testResult && testResult.finalWear.failureEvents.length > 0) {
      return testResult.finalWear.failureEvents;
    }
    return wearState.failureEvents;
  }, [testResult, wearState.failureEvents]);

  const activeSubsystems = useMemo(
    () => COMPONENT_ORDER.filter((c) => !(isNA && c === 'turbo')),
    [isNA],
  );

  // SVG Timeline Geometry
  const chartW = 680;
  const chartH = 240;
  const padL = 52;
  const padR = 20;
  const padT = 18;
  const padB = 34;
  const plotW = chartW - padL - padR;
  const plotH = chartH - padT - padB;

  const timelinePaths = useMemo(() => {
    if (!testResult || testResult.timeline.length < 2) return null;
    const maxHours = Math.max(0.01, testResult.targetHours);
    const toX = (h: number) => padL + (Math.min(maxHours, Math.max(0, h)) / maxHours) * plotW;
    const toY = (ratio: number) =>
      padT + plotH * (1 - Math.min(1.05, Math.max(0, ratio)) / 1.05);

    const series = activeSubsystems.map((comp) => {
      const dPath = buildSvgPath(
        testResult.timeline.map((pt) => ({
          x: toX(pt.hours),
          y: toY(ratioFromSample(pt, comp)),
        })),
      );
      return { comp, d: dPath, color: SUBSYSTEM_COLORS[comp] };
    });

    const failX =
      testResult.failedAtHours !== null && testResult.failedAtHours <= maxHours
        ? toX(testResult.failedAtHours)
        : null;

    return {
      series,
      maxHours,
      toX,
      toY,
      y100: toY(1.0),
      y50: toY(0.5),
      y0: toY(0),
      failX,
    };
  }, [testResult, activeSubsystems, padL, padT, plotH, plotW]);

  const defaultScrubIdx = useMemo(() => {
    if (!testResult || testResult.timeline.length === 0) return 0;
    if (testResult.failedAtHours !== null) {
      let bestI = 0;
      let bestD = Infinity;
      for (let i = 0; i < testResult.timeline.length; i++) {
        const dist = Math.abs(testResult.timeline[i]!.hours - testResult.failedAtHours);
        if (dist < bestD) {
          bestD = dist;
          bestI = i;
        }
      }
      return bestI;
    }
    return testResult.timeline.length - 1;
  }, [testResult]);

  const activeScrubIdx =
    testResult && testResult.timeline.length > 0
      ? Math.min(
          testResult.timeline.length - 1,
          Math.max(0, scrubIdx ?? defaultScrubIdx),
        )
      : 0;

  const scrubSample =
    testResult && testResult.timeline.length > 0
      ? testResult.timeline[activeScrubIdx]!
      : null;

  const pickScrubIndexFromPointer = (e: React.PointerEvent<SVGSVGElement>): number => {
    if (!testResult || testResult.timeline.length <= 1) return 0;
    const rect = e.currentTarget.getBoundingClientRect();
    const relX = ((e.clientX - rect.left) / Math.max(1, rect.width)) * chartW;
    const frac = Math.min(1, Math.max(0, (relX - padL) / plotW));
    const targetH = frac * Math.max(0.01, testResult.targetHours);
    let bestI = 0;
    let bestD = Infinity;
    for (let i = 0; i < testResult.timeline.length; i++) {
      const dist = Math.abs(testResult.timeline[i]!.hours - targetH);
      if (dist < bestD) {
        bestD = dist;
        bestI = i;
      }
    }
    return bestI;
  };

  const handleTimelineKeyDown = (e: React.KeyboardEvent<SVGSVGElement>) => {
    if (!testResult || testResult.timeline.length <= 1) return;
    if (e.key !== 'ArrowLeft' && e.key !== 'ArrowRight') return;
    e.preventDefault();
    const step = e.shiftKey ? 5 : 1;
    const next = Math.min(
      testResult.timeline.length - 1,
      Math.max(0, activeScrubIdx + (e.key === 'ArrowRight' ? step : -step)),
    );
    setScrubIdx(next);
  };

  const handleConfirmOverhaul = () => {
    setConfirmingOverhaul(false);
    onOverhaul?.();
  };

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
      {/* Header Row */}
      <div className="panel-header" style={{ marginBottom: 0 }}>
        <div style={{ display: 'flex', alignItems: 'center', gap: 10, flexWrap: 'wrap' }}>
          <h3 className="panel-title">{dur.title}</h3>
          <span className="pill">{engineName}</span>
          <span className={badgeClassForStatus(wearState.status)}>
            {dur.statuses[wearState.status]}
          </span>
          {testResult && (
            <span
              className={
                testResult.survivedTarget ? 'badge badge-ok' : 'badge badge-critical'
              }
            >
              {testResult.survivedTarget
                ? `${dur.labels.survivedPrefix} ${formatHours(testResult.targetHours)}`
                : `${dur.labels.failedAtPrefix} ${formatHours(testResult.failedAtHours ?? 0)}`}
            </span>
          )}
        </div>

        {/* Inline 2-Tap Overhaul Control (No window.confirm, >= 44px touch target) */}
        {onOverhaul && (
          <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
            {!confirmingOverhaul ? (
              <button
                id="btn-durability-overhaul"
                type="button"
                className="btn btn-sm"
                style={{ minHeight: 44 }}
                disabled={isOverhauling}
                onClick={() => setConfirmingOverhaul(true)}
              >
                {dur.labels.overhaulBtn}
              </button>
            ) : (
              <>
                <button
                  id="btn-durability-overhaul"
                  type="button"
                  className="btn btn-sm btn-danger"
                  style={{ minHeight: 44 }}
                  disabled={isOverhauling}
                  onClick={handleConfirmOverhaul}
                >
                  {dur.labels.overhaulConfirm}
                </button>
                <button
                  id="btn-durability-overhaul-cancel"
                  type="button"
                  className="btn btn-sm"
                  style={{ minHeight: 44 }}
                  disabled={isOverhauling}
                  onClick={() => setConfirmingOverhaul(false)}
                >
                  {dur.labels.overhaulCancel}
                </button>
              </>
            )}
          </div>
        )}
      </div>

      {/* KPI Strip */}
      <div
        style={{
          display: 'grid',
          gridTemplateColumns: 'repeat(auto-fit, minmax(150px, 1fr))',
          gap: 10,
        }}
      >
        <div className="kpi-card">
          <span className="kpi-label">{dur.labels.projectedB10}</span>
          <span className="kpi-value">{formatHours(displayedB10Hours)}</span>
          <span className="kpi-sub">
            {displayedB10Km > 0 ? `≈ ${formatKm(displayedB10Km)}` : dur.labels.stationaryNote}
          </span>
        </div>

        <div className="kpi-card">
          <span className="kpi-label">{dur.labels.overallHealth}</span>
          <span className="kpi-value">{(wearState.overallHealthRatio * 100).toFixed(1)}%</span>
          <span className="kpi-sub">
            {dur.labels.overhaulCount}: {wearState.overhaulCount}
          </span>
        </div>

        <div className="kpi-card">
          <span className="kpi-label">{dur.labels.limitingSubsystem}</span>
          <span className="kpi-value" style={{ fontSize: 15 }}>
            {dur.subsystems[displayedLimiting]}
          </span>
          <span className="kpi-sub">
            {testResult
              ? `${dur.labels.b10Short}: ${formatHours(testResult.componentB10Hours[displayedLimiting])}`
              : `${dur.labels.wear}: ${(ratioFromState(wearState, displayedLimiting) * 100).toFixed(1)}%`}
          </span>
        </div>

        <div className="kpi-card">
          <span className="kpi-label">{dur.labels.intervalRuntime}</span>
          <span className="kpi-value">{formatHours(wearState.operatingHours)}</span>
          <span className="kpi-sub">
            {formatKm(wearState.accumulatedDistanceKm)} · {dur.labels.lifetimeTotal}:{' '}
            {formatHours(wearState.lifetimeOperatingTimeS / 3600)}
          </span>
        </div>
      </div>

      {/* 5 Subsystem Health Bars (strictly 5 .limit-row items) */}
      <div
        style={{
          background: 'var(--surface-inset)',
          border: '1px solid var(--border-subtle)',
          borderRadius: 'var(--radius-sm)',
          padding: '10px 14px',
        }}
      >
        <div
          className="kpi-label"
          style={{ marginBottom: 6, color: 'var(--ink-secondary)' }}
        >
          {dur.labels.subsystemsTitle}
        </div>
        {COMPONENT_ORDER.map((comp) => {
          const isTurboNa = isNA && comp === 'turbo';
          const wearRatio = isTurboNa ? 0 : ratioFromState(wearState, comp);
          const healthPct = Math.max(0, (1 - wearRatio) * 100);
          const wearPct = Math.min(100, wearRatio * 100);
          const compB10 = testResult?.componentB10Hours[comp] ?? null;
          const isLimiting = !isTurboNa && comp === displayedLimiting;

          return (
            <div key={comp} className="limit-row">
              <div className="limit-row-head">
                <span
                  style={{
                    display: 'inline-flex',
                    alignItems: 'center',
                    gap: 8,
                    fontWeight: isLimiting ? 700 : 600,
                    color: isTurboNa ? 'var(--ink-muted)' : 'var(--ink-primary)',
                  }}
                >
                  <span
                    className="legend-swatch"
                    style={{
                      background: isTurboNa ? '#334155' : SUBSYSTEM_COLORS[comp],
                      height: 8,
                      width: 8,
                      borderRadius: '50%',
                    }}
                  />
                  {dur.subsystems[comp]}
                  {isLimiting && (
                    <span className="badge badge-amber" style={{ padding: '1px 6px' }}>
                      {dur.labels.b10Short}
                    </span>
                  )}
                </span>

                <span className="mono" style={{ fontSize: 12.5, color: 'var(--ink-secondary)' }}>
                  {isTurboNa ? (
                    dur.labels.naBadge
                  ) : (
                    <>
                      {dur.labels.health}: {healthPct.toFixed(1)}% · {dur.labels.wear}:{' '}
                      {wearPct.toFixed(1)}%
                      {compB10 !== null ? ` · ${dur.labels.b10Short} ${formatHours(compB10)}` : ''}
                    </>
                  )}
                </span>
              </div>
              <div className="limit-bar-track">
                <div
                  className={`limit-bar-fill ${isTurboNa ? 'ok' : barClassForWear(wearRatio)}`}
                  style={{
                    width: `${isTurboNa ? 0 : Math.max(wearPct > 0 ? 1 : 0, wearPct)}%`,
                  }}
                />
              </div>
            </div>
          );
        })}
      </div>

      {/* SVG Wear-vs-Hours Timeline Chart with Interactive Touch-Scrubbing Crosshair */}
      <div className="chart-stage">
        <div
          className="kpi-label"
          style={{ marginBottom: 6, color: 'var(--ink-secondary)' }}
        >
          {dur.labels.timelineTitle}
        </div>
        {timelinePaths && scrubSample ? (
          <>
            {/* Scrubbed Hour & Exact Subsystem Wear % Readout */}
            <div
              className="mono"
              data-testid="durability-scrub-readout"
              style={{
                display: 'flex',
                flexWrap: 'wrap',
                alignItems: 'center',
                gap: '6px 12px',
                marginBottom: 8,
                fontSize: 11.5,
              }}
            >
              <span style={{ color: 'var(--ink-primary)', fontWeight: 700 }}>
                {formatHours(scrubSample.hours)}
                {scrubSample.distanceKm > 0 ? ` · ${formatKm(scrubSample.distanceKm)}` : ''}
              </span>
              {activeSubsystems.map((comp) => {
                const pct = Math.min(100, ratioFromSample(scrubSample, comp) * 100);
                return (
                  <span
                    key={comp}
                    style={{
                      display: 'inline-flex',
                      alignItems: 'center',
                      gap: 5,
                      color: SUBSYSTEM_COLORS[comp],
                      fontWeight: 700,
                    }}
                  >
                    <span
                      className="legend-swatch"
                      style={{
                        background: SUBSYSTEM_COLORS[comp],
                        width: 7,
                        height: 7,
                        borderRadius: '50%',
                      }}
                    />
                    <span style={{ color: 'var(--ink-secondary)', fontWeight: 500 }}>
                      {dur.subsystems[comp]}:
                    </span>
                    {pct.toFixed(1)}%
                  </span>
                );
              })}
            </div>

            <svg
              className="chart-svg"
              viewBox={`0 0 ${chartW} ${chartH}`}
              style={{ touchAction: 'none', cursor: 'crosshair' }}
              tabIndex={0}
              onKeyDown={handleTimelineKeyDown}
              onPointerDown={(e) => {
                e.currentTarget.setPointerCapture?.(e.pointerId);
                setScrubIdx(pickScrubIndexFromPointer(e));
              }}
              onPointerMove={(e) => {
                if (
                  e.buttons > 0 ||
                  e.pointerType === 'mouse' ||
                  e.pointerType === 'touch' ||
                  e.pointerType === 'pen'
                ) {
                  setScrubIdx(pickScrubIndexFromPointer(e));
                }
              }}
              role="img"
              aria-label={dur.labels.timelineTitle}
            >
              {/* Horizontal grid lines */}
              <line
                x1={padL}
                y1={timelinePaths.y0}
                x2={chartW - padR}
                y2={timelinePaths.y0}
                stroke="rgba(148,163,184,0.22)"
                strokeWidth="1"
              />
              <line
                x1={padL}
                y1={timelinePaths.y50}
                x2={chartW - padR}
                y2={timelinePaths.y50}
                stroke="rgba(148,163,184,0.14)"
                strokeDasharray="4 4"
                strokeWidth="1"
              />
              {/* 100% B10 failure line */}
              <line
                x1={padL}
                y1={timelinePaths.y100}
                x2={chartW - padR}
                y2={timelinePaths.y100}
                stroke="#ef4444"
                strokeDasharray="6 4"
                strokeWidth="1.4"
              />
              <text
                x={chartW - padR - 4}
                y={timelinePaths.y100 - 5}
                textAnchor="end"
                fill="#fca5a5"
                fontSize="10.5"
                fontFamily="var(--font-mono)"
              >
                {dur.labels.failureThreshold}
              </text>

              {/* Y-axis ticks */}
              <text
                x={padL - 8}
                y={timelinePaths.y100 + 4}
                textAnchor="end"
                fill="#94a3b8"
                fontSize="10.5"
                fontFamily="var(--font-mono)"
              >
                100%
              </text>
              <text
                x={padL - 8}
                y={timelinePaths.y50 + 4}
                textAnchor="end"
                fill="#94a3b8"
                fontSize="10.5"
                fontFamily="var(--font-mono)"
              >
                50%
              </text>
              <text
                x={padL - 8}
                y={timelinePaths.y0 + 4}
                textAnchor="end"
                fill="#94a3b8"
                fontSize="10.5"
                fontFamily="var(--font-mono)"
              >
                0%
              </text>

              {/* X-axis ticks */}
              {[0, 0.25, 0.5, 0.75, 1].map((frac) => {
                const x = padL + plotW * frac;
                const h = timelinePaths.maxHours * frac;
                return (
                  <g key={frac}>
                    <line
                      x1={x}
                      y1={padT}
                      x2={x}
                      y2={timelinePaths.y0}
                      stroke="rgba(148,163,184,0.08)"
                      strokeWidth="1"
                    />
                    <text
                      x={x}
                      y={chartH - 10}
                      textAnchor="middle"
                      fill="#94a3b8"
                      fontSize="10.5"
                      fontFamily="var(--font-mono)"
                    >
                      {formatHours(h)}
                    </text>
                  </g>
                );
              })}

              {/* Exact analytical failure vertical marker */}
              {timelinePaths.failX !== null && (
                <g>
                  <line
                    x1={timelinePaths.failX}
                    y1={padT}
                    x2={timelinePaths.failX}
                    y2={timelinePaths.y0}
                    stroke="#ef4444"
                    strokeWidth="1.5"
                    strokeDasharray="3 3"
                  />
                  <circle
                    cx={timelinePaths.failX}
                    cy={timelinePaths.y100}
                    r="4.5"
                    fill="#ef4444"
                    stroke="#07090c"
                    strokeWidth="1.5"
                  />
                </g>
              )}

              {/* Component wear curves */}
              {timelinePaths.series.map((s) => (
                <path
                  key={s.comp}
                  d={s.d}
                  fill="none"
                  stroke={s.color}
                  strokeWidth="2.1"
                  strokeLinejoin="round"
                  strokeLinecap="round"
                />
              ))}

              {/* Interactive Vertical Crosshair & Subsystem Markers */}
              <g pointerEvents="none">
                <line
                  x1={timelinePaths.toX(scrubSample.hours)}
                  y1={padT}
                  x2={timelinePaths.toX(scrubSample.hours)}
                  y2={timelinePaths.y0}
                  stroke="rgba(241,245,249,0.55)"
                  strokeWidth="1.3"
                />
                {activeSubsystems.map((comp) => (
                  <circle
                    key={comp}
                    cx={timelinePaths.toX(scrubSample.hours)}
                    cy={timelinePaths.toY(ratioFromSample(scrubSample, comp))}
                    r="4"
                    fill={SUBSYSTEM_COLORS[comp]}
                    stroke="#07090c"
                    strokeWidth="1.5"
                  />
                ))}
              </g>
            </svg>

            <div className="chart-legend">
              {activeSubsystems.map((comp) => (
                <span key={comp} className="legend-item">
                  <span
                    className="legend-swatch"
                    style={{ background: SUBSYSTEM_COLORS[comp] }}
                  />
                  {dur.subsystems[comp]}
                </span>
              ))}
            </div>
          </>
        ) : (
          <p className="field-hint" style={{ padding: '14px 4px' }}>
            {dur.labels.timelineEmpty}
          </p>
        )}
      </div>

      {/* Optional Del 3 B10 Life Sensitivity Advisor Card */}
      {sensitivityItems && sensitivityItems.length > 0 && (
        <div
          data-testid="durability-sensitivity-card"
          style={{
            background: 'var(--surface-inset)',
            border: '1px solid var(--border-subtle)',
            borderRadius: 'var(--radius-sm)',
            padding: '10px 14px',
          }}
        >
          <div
            className="kpi-label"
            style={{ marginBottom: 8, color: 'var(--ink-secondary)' }}
          >
            {dur.labels.projectedB10} — Δ {dur.labels.b10Short} Sensitivity
          </div>
          <div className="data-table-wrap">
            <table className="data-table">
              <thead>
                <tr>
                  <th>{d.compare.metric}</th>
                  <th>Δ {dur.labels.b10Short}</th>
                  <th>Δ {d.common.metrics.power}</th>
                  <th>Δ {d.common.metrics.bsfc}</th>
                  <th>Δ {d.common.metrics.cost}</th>
                </tr>
              </thead>
              <tbody>
                {sensitivityItems.map((item) => {
                  const b10Color =
                    item.deltaB10Hours > 0
                      ? 'var(--accent-emerald)'
                      : item.deltaB10Hours < 0
                        ? 'var(--accent-critical)'
                        : 'var(--ink-secondary)';
                  const bsfcColor =
                    item.deltaBsfcPct < -0.05
                      ? 'var(--accent-emerald)'
                      : item.deltaBsfcPct > 0.05
                        ? 'var(--accent-amber)'
                        : 'var(--ink-secondary)';
                  return (
                    <tr key={item.actionId}>
                      <td style={{ fontWeight: 600 }}>
                        {formatSensitivityActionLabel(item)}
                      </td>
                      <td className="mono-cell" style={{ color: b10Color, fontWeight: 700 }}>
                        {formatSignedDeltaHours(item.deltaB10Hours)} (
                        {formatSignedPct(item.deltaB10Pct, 0)})
                      </td>
                      <td className="mono-cell">{formatSignedPct(item.deltaPowerPct, 1)}</td>
                      <td className="mono-cell" style={{ color: bsfcColor }}>
                        {formatSignedPct(item.deltaBsfcPct, 1)}
                      </td>
                      <td className="mono-cell">{formatSignedEur(item.deltaCostEur)}</td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* Root-Cause Diagnosis Card */}
      <div
        style={{
          background: activeFailure
            ? 'rgba(239, 68, 68, 0.08)'
            : 'var(--surface-inset)',
          border: activeFailure
            ? '1px solid rgba(239, 68, 68, 0.35)'
            : '1px solid var(--border-subtle)',
          borderRadius: 'var(--radius-sm)',
          padding: '12px 14px',
        }}
      >
        <div
          className="kpi-label"
          style={{
            marginBottom: 6,
            color: activeFailure ? '#fca5a5' : 'var(--ink-secondary)',
          }}
        >
          {dur.labels.diagnosisTitle}
        </div>
        {activeFailure ? (
          <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
            <div style={{ fontWeight: 700, fontSize: 14, color: '#fecaca' }}>
              {dur.subsystems[activeFailure.component]} —{' '}
              {dur.rootCauses[activeFailure.rootCause]}
            </div>
            <div className="thermal-node-grid">
              <div className="thermal-node-card">
                <span className="kpi-label">{dur.snapshot.rpm}</span>
                <span className="mono" style={{ fontWeight: 700, fontSize: 13 }}>
                  {Math.round(activeFailure.snapshot.rpm)} /{' '}
                  {Math.round(activeFailure.snapshot.redlineRpm)} rpm
                </span>
              </div>
              <div className="thermal-node-card">
                <span className="kpi-label">{dur.snapshot.pcp}</span>
                <span className="mono" style={{ fontWeight: 700, fontSize: 13 }}>
                  {formatPressure(activeFailure.snapshot.peakCylinderPressurePa, units.pressure, 0)}{' '}
                  / {formatPressure(activeFailure.snapshot.pcpLimitPa, units.pressure, 0)}
                </span>
              </div>
              <div className="thermal-node-card">
                <span className="kpi-label">{dur.snapshot.pistonTemp}</span>
                <span className="mono" style={{ fontWeight: 700, fontSize: 13 }}>
                  {formatTempC(activeFailure.snapshot.pistonTempK, 0)}
                </span>
              </div>
              <div className="thermal-node-card">
                <span className="kpi-label">{dur.snapshot.coolantTemp}</span>
                <span className="mono" style={{ fontWeight: 700, fontSize: 13 }}>
                  {formatTempC(activeFailure.snapshot.coolantTempK, 0)}
                </span>
              </div>
              <div className="thermal-node-card">
                <span className="kpi-label">{dur.snapshot.oilTemp}</span>
                <span className="mono" style={{ fontWeight: 700, fontSize: 13 }}>
                  {formatTempC(activeFailure.snapshot.oilTempK, 0)}
                </span>
              </div>
              <div className="thermal-node-card">
                <span className="kpi-label">{dur.snapshot.oilPressure}</span>
                <span className="mono" style={{ fontWeight: 700, fontSize: 13 }}>
                  {formatPressure(activeFailure.snapshot.oilPressurePa, units.pressure, 1)}
                </span>
              </div>
              <div className="thermal-node-card">
                <span className="kpi-label">{dur.snapshot.exhaustTemp}</span>
                <span className="mono" style={{ fontWeight: 700, fontSize: 13 }}>
                  {formatTempC(activeFailure.snapshot.exhaustTempK, 0)}
                </span>
              </div>
              <div className="thermal-node-card">
                <span className="kpi-label">
                  {activeFailure.snapshot.knockIndex > 0.5
                    ? dur.snapshot.knock
                    : dur.snapshot.turboSpeed}
                </span>
                <span className="mono" style={{ fontWeight: 700, fontSize: 13 }}>
                  {activeFailure.snapshot.knockIndex > 0.5
                    ? activeFailure.snapshot.knockIndex.toFixed(2)
                    : `${(activeFailure.snapshot.turboSpeedRatio * 100).toFixed(0)}%${
                        activeFailure.snapshot.isCompressorSurge
                          ? ` · ${dur.snapshot.surge}`
                          : ''
                      }`}
                </span>
              </div>
            </div>
          </div>
        ) : (
          <div style={{ display: 'flex', flexDirection: 'column', gap: 4 }}>
            <div style={{ fontWeight: 600, fontSize: 13.5, color: '#6ee7b7' }}>
              {dur.labels.noFailureTitle}
            </div>
            <div style={{ fontSize: 13, color: 'var(--ink-secondary)' }}>
              {dur.labels.noFailureDesc}{' '}
              <strong style={{ color: 'var(--ink-primary)' }}>
                {dur.rootCauses[displayedCause]}
              </strong>
            </div>
          </div>
        )}
      </div>

      {/* Failure Log */}
      <div
        style={{
          background: 'var(--surface-inset)',
          border: '1px solid var(--border-subtle)',
          borderRadius: 'var(--radius-sm)',
          padding: '10px 14px',
        }}
      >
        <div
          className="kpi-label"
          style={{ marginBottom: 6, color: 'var(--ink-secondary)' }}
        >
          {dur.labels.failureLog} ({visibleEvents.length})
        </div>
        {visibleEvents.length === 0 ? (
          <p className="field-hint">{dur.labels.noEvents}</p>
        ) : (
          <div className="data-table-wrap">
            <table className="data-table">
              <thead>
                <tr>
                  <th>{dur.labels.limitingSubsystem}</th>
                  <th>{dur.labels.diagnosisTitle}</th>
                  <th>{dur.labels.intervalRuntime}</th>
                  <th>km</th>
                </tr>
              </thead>
              <tbody>
                {visibleEvents.map((ev) => (
                  <tr key={ev.id}>
                    <td>{dur.subsystems[ev.component]}</td>
                    <td>{dur.rootCauses[ev.rootCause]}</td>
                    <td className="mono-cell">{formatHours(ev.occurredAtOperatingHours)}</td>
                    <td className="mono-cell">{formatKm(ev.occurredAtDistanceKm)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>

      {/* Explicit Scientific Honesty Notice */}
      <div
        style={{
          background: 'rgba(148, 163, 184, 0.06)',
          border: '1px solid var(--border-subtle)',
          borderRadius: 'var(--radius-sm)',
          padding: '10px 14px',
          fontSize: 12,
          color: 'var(--ink-secondary)',
          lineHeight: 1.5,
        }}
      >
        <strong style={{ color: 'var(--ink-primary)' }}>{dur.labels.honestyTitle}: </strong>
        {dur.honestyNotice}
      </div>
    </div>
  );
};
