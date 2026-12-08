import React, { useMemo, useState } from 'react';
import type {
  AspirationType,
  ComponentFailureEvent,
  ComponentWearState,
  DurabilityHealthStatus,
  DurabilityTestResult,
  FailureRootCauseId,
  WearComponentId,
} from '../sim/types';
import {
  DEFAULT_UNIT_PREFERENCES,
  formatPressure,
  formatTempC,
  type UnitPreferences,
} from '../utils/units';

export interface DurabilityPanelProps {
  lang: 'sv' | 'en';
  engineName: string;
  aspiration: AspirationType;
  wearState: ComponentWearState;
  testResult?: DurabilityTestResult | null;
  units?: UnitPreferences;
  onOverhaul?: () => void;
  isOverhauling?: boolean;
}

interface PanelCopy {
  title: string;
  overhaulBtn: string;
  confirmOverhaulBtn: string;
  cancelBtn: string;
  b10ProjectedLabel: string;
  overallHealthLabel: string;
  limitingCompLabel: string;
  operatingTotalsLabel: string;
  overhaulsLabel: string;
  lifetimeLabel: string;
  subsystemsTitle: string;
  wearLabel: string;
  healthLabel: string;
  b10Short: string;
  naLabel: string;
  timelineTitle: string;
  timelineEmpty: string;
  failureThresholdLabel: string;
  diagnosisTitle: string;
  noFailureTitle: string;
  noFailureDesc: string;
  failureLogTitle: string;
  noEventsText: string;
  survivedBadge: (h: number) => string;
  failedAtBadge: (h: number) => string;
  equivKm: (km: number) => string;
  stationaryNote: string;
  honestyTitle: string;
  honestyBody: string;
  statusLabels: Record<DurabilityHealthStatus, string>;
  componentLabels: Record<WearComponentId, string>;
  rootCauseLabels: Record<FailureRootCauseId, string>;
  snapshotLabels: {
    rpm: string;
    pcp: string;
    pistonTemp: string;
    coolantTemp: string;
    oilTemp: string;
    oilPressure: string;
    exhaustTemp: string;
    turboSpeed: string;
    knock: string;
    surge: string;
    yes: string;
    no: string;
  };
}

const COPY: Record<'sv' | 'en', PanelCopy> = {
  sv: {
    title: 'Komponentslitage & B10-livslängd',
    overhaulBtn: 'Motorrenovering',
    confirmOverhaulBtn: 'Bekräfta renovering',
    cancelBtn: 'Avbryt',
    b10ProjectedLabel: 'Beräknad B10-livslängd',
    overallHealthLabel: 'Total hälsa',
    limitingCompLabel: 'Begränsande delsystem',
    operatingTotalsLabel: 'Driftstid (intervall)',
    overhaulsLabel: 'Renoveringar',
    lifetimeLabel: 'Total livstid',
    subsystemsTitle: 'Delsystemens kondition (5 moduler)',
    wearLabel: 'Slitage',
    healthLabel: 'Hälsa',
    b10Short: 'B10',
    naLabel: 'Ej monterad (sugmotor)',
    timelineTitle: 'Slitageutveckling över tid (Palmgren–Miner)',
    timelineEmpty:
      'Kör ett accelererat hållbarhetstest i Dyno Lab för att beräkna B10-kurva över 10 – 10 000 h.',
    failureThresholdLabel: '100 % B10-gräns',
    diagnosisTitle: 'Deterministisk grundorsaksanalys',
    noFailureTitle: 'Inget komponenthaveri registrerat',
    noFailureDesc: 'Dominerande belastningsmekanism vid nuvarande driftprofil:',
    failureLogTitle: 'Haverilogg',
    noEventsText: 'Inga haverihändelser i aktuellt renoveringsintervall.',
    survivedBadge: (h) => `GODKÄND ${formatHours(h)}`,
    failedAtBadge: (h) => `HAVERI VID ${formatHours(h)}`,
    equivKm: (km) => `≈ ${formatKm(km)}`,
    stationaryNote: 'Stationär drift (0 km/h)',
    honestyTitle: 'Vetenskaplig modelltransparens',
    honestyBody:
      'Deterministisk Palmgren–Miner linjär utmattningsackumulering och Arrhenius termisk krypning (ekvivalent B10-livslängd). Detta är INTE 3D-FEM (FEA) eller stokastisk Weibull-tillförlitlighetsanalys.',
    statusLabels: {
      healthy: 'Frisk',
      worn: 'Sliten',
      critical: 'Kritisk',
      failed: 'Havererad',
    },
    componentLabels: {
      bearings: 'Ramlager & vevstakslager',
      pistons: 'Kolvar & kolvringar',
      headGasket: 'Topplockspackning & bultar',
      turbo: 'Turboaggregat',
      valvetrain: 'Ventilmekanism & kam',
    },
    rootCauseLabels: {
      bearing_pcp_overload: 'Lageröverbelastning p.g.a. högt topptryck (PCP)',
      oil_pressure_starvation: 'Otillräckligt oljetryck / bristande hydrodynamisk oljefilm',
      oil_overheat_thinning: 'Varm olja (>120 °C) — viskositetsfall & filmgenombrott',
      cold_oil_high_load: 'Kall tjock olja under hög last (kallstartsmissbruk)',
      piston_thermal_fatigue: 'Termisk kolvkrypning & kronutmattning',
      piston_speed_scuffing: 'Hög medelkolvhastighet — ringskärning',
      si_detonation: 'Tändknackning / detonation (SI-överbelastning)',
      head_gasket_pcp_blowout: 'Topplockspackningshaveri p.g.a. överskriden PCP-gräns',
      coolant_overheat_warp: 'Kylvätskeöverhettning & skevhet i topplock',
      turbo_overspeed: 'Turboövervarvning över max rotorvarvtal',
      turbo_egt_overheat: 'Termisk utmattning i turbin / VGT p.g.a. hög EGT',
      compressor_surge: 'Kompressorsurge — axiell lagerchock',
      turbo_cold_oil_starvation: 'Kall olja i turbolager under högt laddtryck',
      valvetrain_rpm_overspeed: 'Ventilflyt & övervarvning över rödmarkering',
      conrod_inertia_overload: 'Tröghetsöverbelastning i vevstake vid högt varvtal',
      cumulative_fatigue_eol: 'Normal ackumulerad B10-utmattning (livslängdsslut)',
    },
    snapshotLabels: {
      rpm: 'Varvtal',
      pcp: 'Topptryck (PCP)',
      pistonTemp: 'Kolvtemp',
      coolantTemp: 'Kylvätska',
      oilTemp: 'Oljetemp',
      oilPressure: 'Oljetryck',
      exhaustTemp: 'Avgastemp (EGT)',
      turboSpeed: 'Turbovarv',
      knock: 'Knackindex',
      surge: 'Surge',
      yes: 'JA',
      no: 'Nej',
    },
  },
  en: {
    title: 'Component Wear & B10 Durability',
    overhaulBtn: 'Engine Overhaul',
    confirmOverhaulBtn: 'Confirm Overhaul',
    cancelBtn: 'Cancel',
    b10ProjectedLabel: 'Projected B10 Life',
    overallHealthLabel: 'Overall Health',
    limitingCompLabel: 'Limiting Subsystem',
    operatingTotalsLabel: 'Interval Runtime',
    overhaulsLabel: 'Overhauls',
    lifetimeLabel: 'Lifetime Total',
    subsystemsTitle: 'Subsystem Health (5 Modules)',
    wearLabel: 'Wear',
    healthLabel: 'Health',
    b10Short: 'B10',
    naLabel: 'Not fitted (NA)',
    timelineTitle: 'Cumulative Wear vs. Hours (Palmgren–Miner)',
    timelineEmpty:
      'Run an Accelerated Durability Test in Dyno Lab to plot B10 progression across 10 – 10,000 h.',
    failureThresholdLabel: '100% B10 Limit',
    diagnosisTitle: 'Deterministic Root-Cause Diagnosis',
    noFailureTitle: 'No Component Failure Recorded',
    noFailureDesc: 'Dominant wear mechanism under current operating profile:',
    failureLogTitle: 'Failure Event Log',
    noEventsText: 'No failure events recorded in current overhaul interval.',
    survivedBadge: (h) => `PASSED ${formatHours(h)}`,
    failedAtBadge: (h) => `FAILED AT ${formatHours(h)}`,
    equivKm: (km) => `≈ ${formatKm(km)}`,
    stationaryNote: 'Stationary test cell (0 km/h)',
    honestyTitle: 'Scientific Model Transparency',
    honestyBody:
      'Deterministic Palmgren–Miner linear cumulative fatigue and Arrhenius thermal creep (equivalent B10 life). This is NOT 3D FEA or stochastic Weibull reliability modeling.',
    statusLabels: {
      healthy: 'Healthy',
      worn: 'Worn',
      critical: 'Critical',
      failed: 'Failed',
    },
    componentLabels: {
      bearings: 'Main & Rod Bearings',
      pistons: 'Pistons & Rings',
      headGasket: 'Head Gasket & Bolts',
      turbo: 'Turbocharger',
      valvetrain: 'Valvetrain & Cam',
    },
    rootCauseLabels: {
      bearing_pcp_overload: 'Bearing overload from excessive peak cylinder pressure (PCP)',
      oil_pressure_starvation: 'Oil pressure starvation / hydrodynamic film collapse',
      oil_overheat_thinning: 'Overheated oil (>120 °C) — viscosity thinning & film breakdown',
      cold_oil_high_load: 'Cold viscous oil under high load (cold-start abuse)',
      piston_thermal_fatigue: 'Piston crown thermal creep & fatigue',
      piston_speed_scuffing: 'Excessive mean piston speed — ring scuffing',
      si_detonation: 'Spark-ignition detonation / knocking impulse damage',
      head_gasket_pcp_blowout: 'Head gasket blowout exceeding clamping PCP limit',
      coolant_overheat_warp: 'Coolant overheating & cylinder head thermal warp',
      turbo_overspeed: 'Turbocharger rotor overspeed above max shaft limit',
      turbo_egt_overheat: 'Turbine / VGT thermal fatigue from excessive EGT',
      compressor_surge: 'Compressor surge — axial thrust-bearing shock',
      turbo_cold_oil_starvation: 'Cold-oil turbo bearing starvation under boost',
      valvetrain_rpm_overspeed: 'Valvetrain float & overspeed beyond redline',
      conrod_inertia_overload: 'Connecting-rod reciprocating inertia overload',
      cumulative_fatigue_eol: 'Normal cumulative B10 fatigue (end of design life)',
    },
    snapshotLabels: {
      rpm: 'Speed',
      pcp: 'Peak Cyl. Pressure',
      pistonTemp: 'Piston Temp',
      coolantTemp: 'Coolant',
      oilTemp: 'Oil Temp',
      oilPressure: 'Oil Pressure',
      exhaustTemp: 'Exhaust (EGT)',
      turboSpeed: 'Turbo Speed',
      knock: 'Knock Index',
      surge: 'Surge',
      yes: 'YES',
      no: 'No',
    },
  },
};

const COMPONENT_ORDER: readonly WearComponentId[] = [
  'bearings',
  'pistons',
  'headGasket',
  'turbo',
  'valvetrain',
];

const SERIES_COLORS: Record<WearComponentId, string> = {
  bearings: '#f59e0b',
  pistons: '#38bdf8',
  headGasket: '#ef4444',
  turbo: '#10b981',
  valvetrain: '#cbd5e1',
};

function formatHours(hours: number | null | undefined): string {
  if (hours === null || hours === undefined || !Number.isFinite(hours)) return '—';
  if (hours >= 1000) return `${Math.round(hours).toLocaleString('en-US')} h`;
  if (hours >= 10) return `${hours.toFixed(1)} h`;
  if (hours >= 0.1) return `${hours.toFixed(2)} h`;
  return `${Math.max(1, Math.round(hours * 3600))} s`;
}

function formatKm(km: number): string {
  if (!Number.isFinite(km) || km <= 0) return '0 km';
  if (km >= 1_000_000) return `${(km / 1_000_000).toFixed(2)} M km`;
  if (km >= 1_000) return `${Math.round(km).toLocaleString('en-US')} km`;
  return `${km.toFixed(1)} km`;
}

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

export const DurabilityPanel: React.FC<DurabilityPanelProps> = ({
  lang,
  engineName,
  aspiration,
  wearState,
  testResult = null,
  units = DEFAULT_UNIT_PREFERENCES,
  onOverhaul,
  isOverhauling = false,
}) => {
  const [confirmingOverhaul, setConfirmingOverhaul] = useState(false);
  const copy = COPY[lang];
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
      const d = testResult.timeline
        .map((pt, idx) => {
          const r =
            comp === 'bearings'
              ? pt.bearingFatigueRatio
              : comp === 'pistons'
                ? pt.pistonThermalFatigueRatio
                : comp === 'headGasket'
                  ? pt.headGasketStressRatio
                  : comp === 'turbo'
                    ? pt.turboOverspeedDamageRatio
                    : pt.valvetrainOverspeedRatio;
          const x = toX(pt.hours).toFixed(1);
          const y = toY(r).toFixed(1);
          return `${idx === 0 ? 'M' : 'L'}${x},${y}`;
        })
        .join(' ');
      return { comp, d, color: SERIES_COLORS[comp] };
    });

    const failX =
      testResult.failedAtHours !== null && testResult.failedAtHours <= maxHours
        ? toX(testResult.failedAtHours)
        : null;

    return {
      series,
      maxHours,
      y100: toY(1.0),
      y50: toY(0.5),
      y0: toY(0),
      failX,
    };
  }, [testResult, activeSubsystems, padL, padT, plotH, plotW]);

  const handleConfirmOverhaul = () => {
    setConfirmingOverhaul(false);
    onOverhaul?.();
  };

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
      {/* Header Row */}
      <div className="panel-header" style={{ marginBottom: 0 }}>
        <div style={{ display: 'flex', alignItems: 'center', gap: 10, flexWrap: 'wrap' }}>
          <h3 className="panel-title">{copy.title}</h3>
          <span className="pill">{engineName}</span>
          <span className={badgeClassForStatus(wearState.status)}>
            {copy.statusLabels[wearState.status]}
          </span>
          {testResult && (
            <span
              className={
                testResult.survivedTarget ? 'badge badge-ok' : 'badge badge-critical'
              }
            >
              {testResult.survivedTarget
                ? copy.survivedBadge(testResult.targetHours)
                : copy.failedAtBadge(testResult.failedAtHours ?? 0)}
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
                {copy.overhaulBtn}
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
                  {copy.confirmOverhaulBtn}
                </button>
                <button
                  id="btn-durability-overhaul-cancel"
                  type="button"
                  className="btn btn-sm"
                  style={{ minHeight: 44 }}
                  disabled={isOverhauling}
                  onClick={() => setConfirmingOverhaul(false)}
                >
                  {copy.cancelBtn}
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
          <span className="kpi-label">{copy.b10ProjectedLabel}</span>
          <span className="kpi-value">{formatHours(displayedB10Hours)}</span>
          <span className="kpi-sub">
            {displayedB10Km > 0 ? copy.equivKm(displayedB10Km) : copy.stationaryNote}
          </span>
        </div>

        <div className="kpi-card">
          <span className="kpi-label">{copy.overallHealthLabel}</span>
          <span className="kpi-value">
            {(wearState.overallHealthRatio * 100).toFixed(1)}%
          </span>
          <span className="kpi-sub">
            {copy.overhaulsLabel}: {wearState.overhaulCount}
          </span>
        </div>

        <div className="kpi-card">
          <span className="kpi-label">{copy.limitingCompLabel}</span>
          <span className="kpi-value" style={{ fontSize: 15 }}>
            {copy.componentLabels[displayedLimiting]}
          </span>
          <span className="kpi-sub">
            {testResult
              ? `${copy.b10Short}: ${formatHours(testResult.componentB10Hours[displayedLimiting])}`
              : `${copy.wearLabel}: ${(ratioFromState(wearState, displayedLimiting) * 100).toFixed(1)}%`}
          </span>
        </div>

        <div className="kpi-card">
          <span className="kpi-label">{copy.operatingTotalsLabel}</span>
          <span className="kpi-value">{formatHours(wearState.operatingHours)}</span>
          <span className="kpi-sub">
            {formatKm(wearState.accumulatedDistanceKm)} · {copy.lifetimeLabel}:{' '}
            {formatHours(wearState.lifetimeOperatingTimeS / 3600)}
          </span>
        </div>
      </div>

      {/* 5 Subsystem Health Bars */}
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
          {copy.subsystemsTitle}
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
                      background: isTurboNa ? '#334155' : SERIES_COLORS[comp],
                      height: 8,
                      width: 8,
                      borderRadius: '50%',
                    }}
                  />
                  {copy.componentLabels[comp]}
                  {isLimiting && (
                    <span className="badge badge-amber" style={{ padding: '1px 6px' }}>
                      {copy.b10Short}
                    </span>
                  )}
                </span>

                <span className="mono" style={{ fontSize: 12.5, color: 'var(--ink-secondary)' }}>
                  {isTurboNa ? (
                    copy.naLabel
                  ) : (
                    <>
                      {copy.healthLabel}: {healthPct.toFixed(1)}% · {copy.wearLabel}:{' '}
                      {wearPct.toFixed(1)}%
                      {compB10 !== null ? ` · ${copy.b10Short} ${formatHours(compB10)}` : ''}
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

      {/* SVG Wear-vs-Hours Timeline Chart */}
      <div className="chart-stage">
        <div
          className="kpi-label"
          style={{ marginBottom: 8, color: 'var(--ink-secondary)' }}
        >
          {copy.timelineTitle}
        </div>
        {timelinePaths ? (
          <>
            <svg
              className="chart-svg"
              viewBox={`0 0 ${chartW} ${chartH}`}
              role="img"
              aria-label={copy.timelineTitle}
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
                {copy.failureThresholdLabel}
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
            </svg>

            <div className="chart-legend">
              {activeSubsystems.map((comp) => (
                <span key={comp} className="legend-item">
                  <span
                    className="legend-swatch"
                    style={{ background: SERIES_COLORS[comp] }}
                  />
                  {copy.componentLabels[comp]}
                </span>
              ))}
            </div>
          </>
        ) : (
          <p className="field-hint" style={{ padding: '14px 4px' }}>
            {copy.timelineEmpty}
          </p>
        )}
      </div>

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
          {copy.diagnosisTitle}
        </div>
        {activeFailure ? (
          <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
            <div style={{ fontWeight: 700, fontSize: 14, color: '#fecaca' }}>
              {copy.componentLabels[activeFailure.component]} —{' '}
              {copy.rootCauseLabels[activeFailure.rootCause]}
            </div>
            <div className="thermal-node-grid">
              <div className="thermal-node-card">
                <span className="kpi-label">{copy.snapshotLabels.rpm}</span>
                <span className="mono" style={{ fontWeight: 700, fontSize: 13 }}>
                  {Math.round(activeFailure.snapshot.rpm)} /{' '}
                  {Math.round(activeFailure.snapshot.redlineRpm)} rpm
                </span>
              </div>
              <div className="thermal-node-card">
                <span className="kpi-label">{copy.snapshotLabels.pcp}</span>
                <span className="mono" style={{ fontWeight: 700, fontSize: 13 }}>
                  {formatPressure(activeFailure.snapshot.peakCylinderPressurePa, units.pressure, 0)} /{' '}
                  {formatPressure(activeFailure.snapshot.pcpLimitPa, units.pressure, 0)}
                </span>
              </div>
              <div className="thermal-node-card">
                <span className="kpi-label">{copy.snapshotLabels.pistonTemp}</span>
                <span className="mono" style={{ fontWeight: 700, fontSize: 13 }}>
                  {formatTempC(activeFailure.snapshot.pistonTempK, 0)}
                </span>
              </div>
              <div className="thermal-node-card">
                <span className="kpi-label">{copy.snapshotLabels.coolantTemp}</span>
                <span className="mono" style={{ fontWeight: 700, fontSize: 13 }}>
                  {formatTempC(activeFailure.snapshot.coolantTempK, 0)}
                </span>
              </div>
              <div className="thermal-node-card">
                <span className="kpi-label">{copy.snapshotLabels.oilTemp}</span>
                <span className="mono" style={{ fontWeight: 700, fontSize: 13 }}>
                  {formatTempC(activeFailure.snapshot.oilTempK, 0)}
                </span>
              </div>
              <div className="thermal-node-card">
                <span className="kpi-label">{copy.snapshotLabels.oilPressure}</span>
                <span className="mono" style={{ fontWeight: 700, fontSize: 13 }}>
                  {formatPressure(activeFailure.snapshot.oilPressurePa, units.pressure, 1)}
                </span>
              </div>
              <div className="thermal-node-card">
                <span className="kpi-label">{copy.snapshotLabels.exhaustTemp}</span>
                <span className="mono" style={{ fontWeight: 700, fontSize: 13 }}>
                  {formatTempC(activeFailure.snapshot.exhaustTempK, 0)}
                </span>
              </div>
              <div className="thermal-node-card">
                <span className="kpi-label">
                  {activeFailure.snapshot.knockIndex > 0.5
                    ? copy.snapshotLabels.knock
                    : copy.snapshotLabels.turboSpeed}
                </span>
                <span className="mono" style={{ fontWeight: 700, fontSize: 13 }}>
                  {activeFailure.snapshot.knockIndex > 0.5
                    ? activeFailure.snapshot.knockIndex.toFixed(2)
                    : `${(activeFailure.snapshot.turboSpeedRatio * 100).toFixed(0)}%${
                        activeFailure.snapshot.isCompressorSurge
                          ? ` · ${copy.snapshotLabels.surge}`
                          : ''
                      }`}
                </span>
              </div>
            </div>
          </div>
        ) : (
          <div style={{ display: 'flex', flexDirection: 'column', gap: 4 }}>
            <div style={{ fontWeight: 600, fontSize: 13.5, color: '#6ee7b7' }}>
              {copy.noFailureTitle}
            </div>
            <div style={{ fontSize: 13, color: 'var(--ink-secondary)' }}>
              {copy.noFailureDesc}{' '}
              <strong style={{ color: 'var(--ink-primary)' }}>
                {copy.rootCauseLabels[displayedCause]}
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
          {copy.failureLogTitle} ({visibleEvents.length})
        </div>
        {visibleEvents.length === 0 ? (
          <p className="field-hint">{copy.noEventsText}</p>
        ) : (
          <div className="data-table-wrap">
            <table className="data-table">
              <thead>
                <tr>
                  <th>{copy.limitingCompLabel}</th>
                  <th>{copy.diagnosisTitle}</th>
                  <th>{copy.operatingTotalsLabel}</th>
                  <th>km</th>
                </tr>
              </thead>
              <tbody>
                {visibleEvents.map((ev) => (
                  <tr key={ev.id}>
                    <td>{copy.componentLabels[ev.component]}</td>
                    <td>{copy.rootCauseLabels[ev.rootCause]}</td>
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
        <strong style={{ color: 'var(--ink-primary)' }}>{copy.honestyTitle}: </strong>
        {copy.honestyBody}
      </div>
    </div>
  );
};
