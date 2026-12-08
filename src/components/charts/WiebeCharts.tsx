import React, { useMemo, useState } from 'react';
import { getDictionary, type Dict } from '../../i18n';
import type { WiebeCycleResult, WiebeCycleSample } from '../../sim/thermodynamics/wiebeTypes';
import {
  formatPressure,
  formatTempC,
  paToDisplayPressure,
  pressureUnitLabel,
  Units,
  type UnitPreferences,
} from '../../utils/units';
import { buildSvgPath } from './chartUtils';

export interface WiebeCycleChartProps {
  result: WiebeCycleResult;
  units: UnitPreferences;
  lang: 'sv' | 'en';
  dict?: Dict;
}

type WiebeSampleExt = WiebeCycleSample & {
  motoredPressurePa?: number;
  dpDThetaPaPerDeg?: number;
};

type WiebeResultExt = WiebeCycleResult & {
  ringingIntensityWM2?: number;
  wiebeKnockIntegral?: number;
  knockOnsetAngleDeg?: number | null;
};

const VB_W = 680;
const VB_H = 310;
const PAD = { top: 28, right: 64, bottom: 40, left: 64 };
const PLOT_W = VB_W - PAD.left - PAD.right;
const PLOT_H = VB_H - PAD.top - PAD.bottom;

function buildClosedSvgPath(pts: Array<{ x: number; y: number }>): string {
  const body = buildSvgPath(pts);
  return body ? `${body} Z` : '';
}

function getPointerFrac(e: React.PointerEvent<SVGSVGElement>): number {
  const rect = e.currentTarget.getBoundingClientRect();
  const relX = ((e.clientX - rect.left) / Math.max(1, rect.width)) * VB_W;
  return Math.min(1, Math.max(0, (relX - PAD.left) / PLOT_W));
}

export const WiebeCycleChart: React.FC<WiebeCycleChartProps> = ({
  result,
  units,
  lang,
  dict,
}) => {
  const w = (dict ?? getDictionary(lang)).wiebe;
  const extResult = result as WiebeResultExt;
  const [subView, setSubView] = useState<'theta' | 'pv'>('theta');
  const [zoomMode, setZoomMode] = useState<'burn' | 'full'>('burn');
  const [pvScale, setPvScale] = useState<'linear' | 'log'>('linear');
  const [showL1Overlay, setShowL1Overlay] = useState<boolean>(true);
  const [scrubAngleDeg, setScrubAngleDeg] = useState<number>(() =>
    Math.round(result.peakPressureAngleDeg),
  );

  const visibleSamples = useMemo<WiebeSampleExt[]>(() => {
    const all = result.samples as WiebeSampleExt[];
    if (subView === 'pv' || zoomMode === 'full') return all;
    return all.filter((s) => s.crankAngleDeg >= -90 && s.crankAngleDeg <= 120);
  }, [result.samples, subView, zoomMode]);

  // Locate closest sample to scrubbed crank angle (always runs before any early return)
  const activeSample = useMemo<WiebeSampleExt | null>(() => {
    const list = subView === 'theta' ? visibleSamples : (result.samples as WiebeSampleExt[]);
    if (list.length === 0) return null;
    let best = list[0]!;
    let bestDist = Math.abs(best.crankAngleDeg - scrubAngleDeg);
    for (let i = 1; i < list.length; i++) {
      const d = Math.abs(list[i]!.crankAngleDeg - scrubAngleDeg);
      if (d < bestDist) {
        bestDist = d;
        best = list[i]!;
      }
    }
    return best;
  }, [visibleSamples, result.samples, subView, scrubAngleDeg]);

  // Peak HRR across all samples
  const maxHrr = useMemo(() => {
    let peak = 25;
    for (const s of result.samples) {
      if (s.heatReleaseRateJPerDeg > peak) peak = s.heatReleaseRateJPerDeg;
      if (Math.abs(s.wallHeatLossRateJPerDeg) > peak) {
        peak = Math.abs(s.wallHeatLossRateJPerDeg);
      }
    }
    return Math.ceil((peak * 1.15) / 25) * 25;
  }, [result.samples]);

  // p-V view bounds (Linear & Log10-p vs Log10-V)
  const pvBounds = useMemo(() => {
    let vMin = Infinity;
    let vMax = 0;
    let pMin = Infinity;
    let pMax = 0;
    for (const s of result.samples) {
      if (s.volumeM3 < vMin) vMin = s.volumeM3;
      if (s.volumeM3 > vMax) vMax = s.volumeM3;
      if (s.pressurePa < pMin) pMin = s.pressurePa;
      if (s.pressurePa > pMax) pMax = s.pressurePa;
    }
    for (const pt of result.level1Reference.pvDiagram) {
      if (pt.volumeM3 < vMin) vMin = pt.volumeM3;
      if (pt.volumeM3 > vMax) vMax = pt.volumeM3;
      if (pt.pressurePa < pMin) pMin = pt.pressurePa;
      if (pt.pressurePa > pMax) pMax = pt.pressurePa;
    }
    if (!Number.isFinite(vMin) || !Number.isFinite(pMin) || vMax <= 0) {
      return { vMin: 1e-4, vMax: 2e-3, pMin: 50_000, pMax: 25e5 };
    }
    return {
      vMin: Math.max(1e-6, vMin * 0.94),
      vMax: Math.max(2e-6, vMax * 1.04),
      pMin: Math.max(15_000, pMin * 0.8),
      pMax: Math.max(25e5, pMax * 1.12),
    };
  }, [result.samples, result.level1Reference.pvDiagram]);

  const closedSamples = useMemo<WiebeSampleExt[]>(
    () =>
      (result.samples as WiebeSampleExt[]).filter(
        (s) => s.crankAngleDeg >= -180 && s.crankAngleDeg <= 180,
      ),
    [result.samples],
  );
  const exhaustSamples = useMemo<WiebeSampleExt[]>(
    () => (result.samples as WiebeSampleExt[]).filter((s) => s.crankAngleDeg >= 180),
    [result.samples],
  );
  const intakeSamples = useMemo<WiebeSampleExt[]>(
    () => (result.samples as WiebeSampleExt[]).filter((s) => s.crankAngleDeg <= -180),
    [result.samples],
  );

  const l1PvCoords = useMemo(() => {
    const mapX = (vM3: number) => {
      if (pvScale === 'log') {
        const lMin = Math.log10(pvBounds.vMin);
        const lMax = Math.log10(pvBounds.vMax);
        return (
          PAD.left +
          ((Math.log10(Math.max(pvBounds.vMin, vM3)) - lMin) / Math.max(1e-6, lMax - lMin)) *
            PLOT_W
        );
      }
      return (
        PAD.left +
        ((vM3 - pvBounds.vMin) / Math.max(1e-9, pvBounds.vMax - pvBounds.vMin)) * PLOT_W
      );
    };
    const mapY = (pPa: number) => {
      if (pvScale === 'log') {
        const lMin = Math.log10(pvBounds.pMin);
        const lMax = Math.log10(pvBounds.pMax);
        const frac =
          (Math.log10(Math.max(pvBounds.pMin, pPa)) - lMin) / Math.max(1e-6, lMax - lMin);
        return PAD.top + PLOT_H - Math.min(1, Math.max(0, frac)) * PLOT_H;
      }
      return PAD.top + PLOT_H - (Math.min(pvBounds.pMax, Math.max(0, pPa)) / pvBounds.pMax) * PLOT_H;
    };
    return result.level1Reference.pvDiagram.map((p) => ({
      x: mapX(p.volumeM3),
      y: mapY(p.pressurePa),
    }));
  }, [result.level1Reference.pvDiagram, pvScale, pvBounds]);

  const hasMotoredTrace = useMemo(
    () =>
      visibleSamples.some(
        (s) => typeof s.motoredPressurePa === 'number' && Number.isFinite(s.motoredPressurePa),
      ),
    [visibleSamples],
  );

  // Guard strictly AFTER all React hooks (Rules of Hooks compliance)
  if (result.samples.length === 0 || !activeSample) return null;

  const pressVal = (pa: number) => paToDisplayPressure(pa, units.pressure);
  const pressUnit = pressureUnitLabel(units.pressure);

  const peakPa = Math.max(
    result.peakCylinderPressurePa,
    result.level1Reference.peakCylinderPressurePa,
  );
  const maxPDisplay =
    units.pressure === 'MPa'
      ? Math.max(2, Math.ceil((paToDisplayPressure(peakPa, 'MPa') * 1.12) / 2) * 2)
      : Math.max(20, Math.ceil((paToDisplayPressure(peakPa, 'bar') * 1.12) / 20) * 20);

  // p(theta) & HRR view scales
  const minDeg = zoomMode === 'burn' ? -90 : -360;
  const maxDeg = zoomMode === 'burn' ? 120 : 360;
  const degSpan = Math.max(1, maxDeg - minDeg);
  const xTheta = (deg: number) => PAD.left + ((deg - minDeg) / degSpan) * PLOT_W;
  const yPress = (pa: number) =>
    PAD.top + PLOT_H - (Math.min(maxPDisplay, Math.max(0, pressVal(pa))) / maxPDisplay) * PLOT_H;
  const yHrr = (jDeg: number) =>
    PAD.top + PLOT_H - (Math.min(maxHrr, Math.max(0, jDeg)) / maxHrr) * PLOT_H;

  const xPv = (vM3: number) => {
    if (pvScale === 'log') {
      const lMin = Math.log10(pvBounds.vMin);
      const lMax = Math.log10(pvBounds.vMax);
      return (
        PAD.left +
        ((Math.log10(Math.max(pvBounds.vMin, vM3)) - lMin) / Math.max(1e-6, lMax - lMin)) * PLOT_W
      );
    }
    return (
      PAD.left + ((vM3 - pvBounds.vMin) / Math.max(1e-9, pvBounds.vMax - pvBounds.vMin)) * PLOT_W
    );
  };
  const yPv = (pPa: number) => {
    if (pvScale === 'log') {
      const lMin = Math.log10(pvBounds.pMin);
      const lMax = Math.log10(pvBounds.pMax);
      const frac =
        (Math.log10(Math.max(pvBounds.pMin, pPa)) - lMin) / Math.max(1e-6, lMax - lMin);
      return PAD.top + PLOT_H - Math.min(1, Math.max(0, frac)) * PLOT_H;
    }
    return PAD.top + PLOT_H - (Math.min(pvBounds.pMax, Math.max(0, pPa)) / pvBounds.pMax) * PLOT_H;
  };

  const handlePointerScrub = (e: React.PointerEvent<SVGSVGElement>) => {
    const frac = getPointerFrac(e);
    if (subView === 'theta') {
      setScrubAngleDeg(Math.round(minDeg + frac * degSpan));
    } else {
      setScrubAngleDeg(Math.round(-360 + frac * 720));
    }
  };

  const handleKeyDown = (e: React.KeyboardEvent<SVGSVGElement>) => {
    if (e.key !== 'ArrowLeft' && e.key !== 'ArrowRight') return;
    e.preventDefault();
    const step = e.shiftKey ? 5 : 1;
    const lo = subView === 'theta' ? minDeg : -360;
    const hi = subView === 'theta' ? maxDeg : 360;
    setScrubAngleDeg((prev) =>
      Math.min(hi, Math.max(lo, prev + (e.key === 'ArrowRight' ? step : -step))),
    );
  };

  const thetaTicks =
    zoomMode === 'burn' ? [-90, -60, -30, 0, 30, 60, 90, 120] : [-360, -180, 0, 180, 360];

  const isFueled = result.cycleEnergyJ.fuelEnergyJ > 1e-6;
  const firstLawPct = result.cycleEnergyJ.relativeError * 100;
  const dpMaxDisplay = paToDisplayPressure(result.maxPressureRiseRatePaPerDeg, units.pressure);
  const imepDisplay = paToDisplayPressure(result.imepGrossPa, units.pressure);
  const pmepDisplay = paToDisplayPressure(result.pmepPa, units.pressure);

  // Optional Del 3 Level 3 diagnostics (Ringing Intensity & Livengood-Wu Knock Integral)
  const ringingWM2 =
    typeof extResult.ringingIntensityWM2 === 'number' &&
    Number.isFinite(extResult.ringingIntensityWM2)
      ? extResult.ringingIntensityWM2
      : null;
  const ringingMWm2 = ringingWM2 !== null ? ringingWM2 * 1e-6 : null;

  const knockIntegral =
    typeof extResult.wiebeKnockIntegral === 'number' &&
    Number.isFinite(extResult.wiebeKnockIntegral) &&
    (result.wiebeMode === 'single' || extResult.wiebeKnockIntegral > 0)
      ? extResult.wiebeKnockIntegral
      : null;
  const knockOnsetDeg =
    typeof extResult.knockOnsetAngleDeg === 'number' &&
    Number.isFinite(extResult.knockOnsetAngleDeg)
      ? extResult.knockOnsetAngleDeg
      : null;

  const activeMotoredPa =
    typeof activeSample.motoredPressurePa === 'number' &&
    Number.isFinite(activeSample.motoredPressurePa)
      ? activeSample.motoredPressurePa
      : null;

  return (
    <div className="chart-stage" data-testid="wiebe-cycle-chart">
      {/* Control Strip (all >= 44px touch targets) */}
      <div
        style={{
          display: 'flex',
          flexWrap: 'wrap',
          alignItems: 'center',
          justifyContent: 'space-between',
          gap: 8,
          marginBottom: 10,
        }}
      >
        <div className="segmented" role="tablist" aria-label={w.modeLevel3}>
          <button
            type="button"
            role="tab"
            aria-selected={subView === 'theta'}
            id="btn-wiebe-view-theta"
            className={`segmented-btn ${subView === 'theta' ? 'active' : ''}`}
            onClick={() => setSubView('theta')}
            style={{ minHeight: 44 }}
          >
            {w.views.tabTheta}
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={subView === 'pv'}
            id="btn-wiebe-view-pv"
            className={`segmented-btn ${subView === 'pv' ? 'active' : ''}`}
            onClick={() => setSubView('pv')}
            style={{ minHeight: 44 }}
          >
            {w.views.tabPv}
          </button>
        </div>

        <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: 8 }}>
          {subView === 'theta' ? (
            <div className="segmented">
              <button
                type="button"
                id="btn-wiebe-zoom-burn"
                className={`segmented-btn ${zoomMode === 'burn' ? 'active' : ''}`}
                onClick={() => setZoomMode('burn')}
                style={{ minHeight: 44 }}
              >
                {w.views.zoomBurnShort}
              </button>
              <button
                type="button"
                id="btn-wiebe-zoom-full"
                className={`segmented-btn ${zoomMode === 'full' ? 'active' : ''}`}
                onClick={() => setZoomMode('full')}
                style={{ minHeight: 44 }}
              >
                {w.views.zoomFullShort}
              </button>
            </div>
          ) : (
            <>
              <div className="segmented">
                <button
                  type="button"
                  id="btn-wiebe-pv-linear"
                  className={`segmented-btn ${pvScale === 'linear' ? 'active' : ''}`}
                  onClick={() => setPvScale('linear')}
                  style={{ minHeight: 44 }}
                >
                  {w.views.linearScale}
                </button>
                <button
                  type="button"
                  id="btn-wiebe-pv-log"
                  className={`segmented-btn ${pvScale === 'log' ? 'active' : ''}`}
                  onClick={() => setPvScale('log')}
                  style={{ minHeight: 44 }}
                >
                  {w.views.logScale}
                </button>
              </div>
              <button
                type="button"
                id="btn-wiebe-l1-overlay"
                className={`btn btn-secondary ${showL1Overlay ? 'active' : ''}`}
                onClick={() => setShowL1Overlay((v) => !v)}
                style={{
                  minHeight: 44,
                  padding: '0 12px',
                  fontSize: 12,
                  borderColor: showL1Overlay ? 'var(--accent-cyan)' : undefined,
                  color: showL1Overlay ? 'var(--accent-cyan)' : undefined,
                }}
              >
                {w.views.overlayL1}
              </button>
            </>
          )}

          <span className="badge" style={{ fontSize: 11 }}>
            {result.wiebeMode === 'double' ? w.modes.double : w.modes.single}
          </span>

          {ringingMWm2 !== null && (
            <span
              className={`badge mono ${
                ringingMWm2 >= 5
                  ? 'badge-critical'
                  : ringingMWm2 >= 2
                    ? 'badge-warning'
                    : 'badge-ok'
              }`}
              style={{ fontSize: 11 }}
              data-testid="wiebe-ringing-badge"
            >
              RI {ringingMWm2.toFixed(2)} MW/m²
            </span>
          )}

          {knockIntegral !== null && (
            <span
              className={`badge mono ${
                knockIntegral >= 1.0
                  ? 'badge-critical'
                  : knockIntegral >= 0.75
                    ? 'badge-warning'
                    : 'badge-ok'
              }`}
              style={{ fontSize: 11 }}
              data-testid="wiebe-knock-badge"
            >
              LW ∫ {knockIntegral.toFixed(2)}
              {knockOnsetDeg !== null
                ? ` @ ${knockOnsetDeg >= 0 ? '+' : ''}${knockOnsetDeg.toFixed(0)}°`
                : ''}
            </span>
          )}
        </div>
      </div>

      {/* Live Scrubbed Sample Readout */}
      <div
        className="mono"
        style={{
          display: 'flex',
          flexWrap: 'wrap',
          justifyContent: 'space-between',
          gap: 8,
          marginBottom: 8,
          fontSize: 12.5,
        }}
      >
        <span style={{ color: 'var(--ink-secondary)' }}>
          θ: {activeSample.crankAngleDeg >= 0 ? '+' : ''}
          {activeSample.crankAngleDeg.toFixed(0)}° CA
        </span>
        <span style={{ color: '#f59e0b', fontWeight: 700 }}>
          p: {formatPressure(activeSample.pressurePa, units.pressure, 1)}
        </span>
        {activeMotoredPa !== null && (
          <span style={{ color: '#14b8a6' }}>
            p_mot: {formatPressure(activeMotoredPa, units.pressure, 1)}
          </span>
        )}
        <span style={{ color: '#fb923c' }}>T: {formatTempC(activeSample.temperatureK, 0)}</span>
        <span style={{ color: '#38bdf8', fontWeight: 700 }}>
          dQ/dθ: {activeSample.heatReleaseRateJPerDeg.toFixed(1)} J/°
        </span>
        <span style={{ color: '#fb7185' }}>
          dQw/dθ: {activeSample.wallHeatLossRateJPerDeg.toFixed(1)} J/°
        </span>
        <span style={{ color: '#34d399' }}>
          x_b: {(activeSample.burnFraction * 100).toFixed(0)}%
        </span>
      </div>

      {/* Main Interactive SVG */}
      <svg
        viewBox={`0 0 ${VB_W} ${VB_H}`}
        className="chart-svg"
        style={{ touchAction: 'none' }}
        tabIndex={0}
        onKeyDown={handleKeyDown}
        onPointerDown={(e) => {
          e.currentTarget.setPointerCapture?.(e.pointerId);
          handlePointerScrub(e);
        }}
        onPointerMove={(e) => {
          if (
            e.buttons > 0 ||
            e.pointerType === 'mouse' ||
            e.pointerType === 'touch' ||
            e.pointerType === 'pen'
          ) {
            handlePointerScrub(e);
          }
        }}
        role="img"
        aria-label={subView === 'theta' ? w.aria.theta : w.aria.pv}
      >
        {subView === 'theta' ? (
          <>
            {/* Horizontal Gridlines & Dual Y-Axis Labels */}
            {[0, 0.25, 0.5, 0.75, 1].map((f) => {
              const y = PAD.top + PLOT_H * (1 - f);
              return (
                <g key={f}>
                  <line
                    x1={PAD.left}
                    y1={y}
                    x2={VB_W - PAD.right}
                    y2={y}
                    stroke="rgba(148,163,184,0.12)"
                    strokeDasharray={f === 0 ? undefined : '3 4'}
                  />
                  <text
                    x={PAD.left - 8}
                    y={y + 4}
                    textAnchor="end"
                    fill="#f59e0b"
                    fontSize="11"
                    fontFamily="var(--font-mono)"
                  >
                    {units.pressure === 'MPa'
                      ? (maxPDisplay * f).toFixed(1)
                      : Math.round(maxPDisplay * f)}
                  </text>
                  <text
                    x={VB_W - PAD.right + 8}
                    y={y + 4}
                    textAnchor="start"
                    fill="#38bdf8"
                    fontSize="11"
                    fontFamily="var(--font-mono)"
                  >
                    {Math.round(maxHrr * f)}
                  </text>
                </g>
              );
            })}

            {/* X-Axis Crank Angle Ticks */}
            {thetaTicks.map((deg) => {
              const x = xTheta(deg);
              return (
                <g key={deg}>
                  <line
                    x1={x}
                    y1={PAD.top}
                    x2={x}
                    y2={PAD.top + PLOT_H}
                    stroke={deg === 0 ? 'rgba(241,245,249,0.28)' : 'rgba(148,163,184,0.08)'}
                    strokeDasharray={deg === 0 ? '4 3' : undefined}
                  />
                  <text
                    x={x}
                    y={VB_H - 12}
                    textAnchor="middle"
                    fill={deg === 0 ? '#f1f5f9' : '#94a3b8'}
                    fontSize="11"
                    fontFamily="var(--font-mono)"
                  >
                    {deg === 0 ? 'TDC' : `${deg > 0 ? '+' : ''}${deg}°`}
                  </text>
                </g>
              );
            })}

            {/* Axis Titles */}
            <text x={12} y={15} fill="#f59e0b" fontSize="11" fontWeight="700">
              {pressUnit}
            </text>
            <text
              x={VB_W - 12}
              y={15}
              textAnchor="end"
              fill="#38bdf8"
              fontSize="11"
              fontWeight="700"
            >
              J/° CA
            </text>

            {/* Combustion Milestone Markers: CA10 / CA50 / CA90 (Industrial OLED palette) */}
            {isFueled &&
              [
                { label: w.metrics.ca10, deg: result.ca10Deg, color: '#34d399' },
                { label: w.metrics.ca50, deg: result.ca50Deg, color: '#38bdf8' },
                { label: w.metrics.ca90, deg: result.ca90Deg, color: '#f43f5e' },
              ]
                .filter((m) => m.deg >= minDeg && m.deg <= maxDeg)
                .map((m) => {
                  const mx = xTheta(m.deg);
                  return (
                    <g key={m.label}>
                      <line
                        x1={mx}
                        y1={PAD.top + 10}
                        x2={mx}
                        y2={PAD.top + PLOT_H}
                        stroke={m.color}
                        strokeOpacity="0.45"
                        strokeDasharray="2 3"
                      />
                      <text
                        x={mx}
                        y={PAD.top + 8}
                        textAnchor="middle"
                        fill={m.color}
                        fontSize="9.5"
                        fontWeight="700"
                        fontFamily="var(--font-mono)"
                      >
                        {m.label}
                      </text>
                    </g>
                  );
                })}

            {/* Optional Del 3 Motored Pressure Reference Trace */}
            {hasMotoredTrace && (
              <path
                d={buildSvgPath(
                  visibleSamples
                    .filter(
                      (s): s is WiebeSampleExt & { motoredPressurePa: number } =>
                        typeof s.motoredPressurePa === 'number' &&
                        Number.isFinite(s.motoredPressurePa),
                    )
                    .map((s) => ({
                      x: xTheta(s.crankAngleDeg),
                      y: yPress(s.motoredPressurePa),
                    })),
                )}
                fill="none"
                stroke="#14b8a6"
                strokeWidth="1.6"
                strokeDasharray="5 4"
                strokeOpacity="0.82"
              />
            )}

            {/* Wall Heat Loss Curve dQw/dtheta */}
            <path
              d={buildSvgPath(
                visibleSamples.map((s) => ({
                  x: xTheta(s.crankAngleDeg),
                  y: yHrr(Math.max(0, s.wallHeatLossRateJPerDeg)),
                })),
              )}
              fill="none"
              stroke="#fb7185"
              strokeWidth="1.6"
              strokeDasharray="4 3"
              strokeOpacity="0.85"
            />

            {/* Gross Heat Release Rate dQ/dtheta */}
            <path
              d={buildSvgPath(
                visibleSamples.map((s) => ({
                  x: xTheta(s.crankAngleDeg),
                  y: yHrr(s.heatReleaseRateJPerDeg),
                })),
              )}
              fill="none"
              stroke="#38bdf8"
              strokeWidth="2.4"
              strokeLinejoin="round"
            />

            {/* In-Cylinder Pressure p(theta) */}
            <path
              d={buildSvgPath(
                visibleSamples.map((s) => ({
                  x: xTheta(s.crankAngleDeg),
                  y: yPress(s.pressurePa),
                })),
              )}
              fill="none"
              stroke="#f59e0b"
              strokeWidth="2.8"
              strokeLinejoin="round"
            />

            {/* Interactive Scrub Crosshair */}
            <line
              x1={xTheta(activeSample.crankAngleDeg)}
              y1={PAD.top}
              x2={xTheta(activeSample.crankAngleDeg)}
              y2={PAD.top + PLOT_H}
              stroke="rgba(241,245,249,0.4)"
              strokeWidth="1.2"
            />
            {activeMotoredPa !== null && (
              <circle
                cx={xTheta(activeSample.crankAngleDeg)}
                cy={yPress(activeMotoredPa)}
                r="3.8"
                fill="#14b8a6"
                stroke="#07090c"
                strokeWidth="1.6"
              />
            )}
            <circle
              cx={xTheta(activeSample.crankAngleDeg)}
              cy={yPress(activeSample.pressurePa)}
              r="5"
              fill="#f59e0b"
              stroke="#07090c"
              strokeWidth="2"
            />
            <circle
              cx={xTheta(activeSample.crankAngleDeg)}
              cy={yHrr(activeSample.heatReleaseRateJPerDeg)}
              r="4.5"
              fill="#38bdf8"
              stroke="#07090c"
              strokeWidth="2"
            />
          </>
        ) : (
          <>
            {/* p-V Horizontal Gridlines */}
            {[0, 0.25, 0.5, 0.75, 1].map((f) => {
              const y = PAD.top + PLOT_H * (1 - f);
              const pTickPa =
                pvScale === 'log'
                  ? Math.pow(
                      10,
                      Math.log10(pvBounds.pMin) +
                        f * (Math.log10(pvBounds.pMax) - Math.log10(pvBounds.pMin)),
                    )
                  : pvBounds.pMax * f;
              return (
                <g key={f}>
                  <line
                    x1={PAD.left}
                    y1={y}
                    x2={VB_W - PAD.right}
                    y2={y}
                    stroke="rgba(148,163,184,0.12)"
                    strokeDasharray={f === 0 ? undefined : '3 4'}
                  />
                  <text
                    x={PAD.left - 8}
                    y={y + 4}
                    textAnchor="end"
                    fill="#f59e0b"
                    fontSize="11"
                    fontFamily="var(--font-mono)"
                  >
                    {units.pressure === 'MPa'
                      ? paToDisplayPressure(pTickPa, 'MPa').toFixed(2)
                      : paToDisplayPressure(pTickPa, 'bar').toFixed(pTickPa < 10e5 ? 1 : 0)}
                  </text>
                </g>
              );
            })}

            {/* p-V Volume X-Axis Ticks (L per cylinder) */}
            {[0, 0.25, 0.5, 0.75, 1].map((f) => {
              const vTickM3 =
                pvScale === 'log'
                  ? Math.pow(
                      10,
                      Math.log10(pvBounds.vMin) +
                        f * (Math.log10(pvBounds.vMax) - Math.log10(pvBounds.vMin)),
                    )
                  : pvBounds.vMin + f * (pvBounds.vMax - pvBounds.vMin);
              const x = PAD.left + f * PLOT_W;
              return (
                <g key={f}>
                  <line
                    x1={x}
                    y1={PAD.top}
                    x2={x}
                    y2={PAD.top + PLOT_H}
                    stroke="rgba(148,163,184,0.08)"
                  />
                  <text
                    x={x}
                    y={VB_H - 12}
                    textAnchor="middle"
                    fill="#94a3b8"
                    fontSize="11"
                    fontFamily="var(--font-mono)"
                  >
                    {Units.m3ToLiters(vTickM3).toFixed(2)} L
                  </text>
                </g>
              );
            })}

            {/* Axis Titles */}
            <text x={12} y={15} fill="#f59e0b" fontSize="11" fontWeight="700">
              {pvScale === 'log' ? `log(${pressUnit})` : pressUnit}
            </text>
            <text
              x={VB_W - 12}
              y={15}
              textAnchor="end"
              fill="#94a3b8"
              fontSize="11"
              fontWeight="700"
            >
              {pvScale === 'log' ? 'log(V cyl)' : 'V cyl (L)'}
            </text>

            {/* Optional Level 1 Seiliger Dual-Cycle Dashed Overlay */}
            {showL1Overlay && l1PvCoords.length > 2 && (
              <path
                d={buildClosedSvgPath(l1PvCoords)}
                fill="none"
                stroke="#38bdf8"
                strokeWidth="1.8"
                strokeDasharray="5 4"
                strokeOpacity="0.72"
              />
            )}

            {/* Optional Motored p-V Curve */}
            {hasMotoredTrace && (
              <path
                d={buildSvgPath(
                  closedSamples
                    .filter(
                      (s): s is WiebeSampleExt & { motoredPressurePa: number } =>
                        typeof s.motoredPressurePa === 'number' &&
                        Number.isFinite(s.motoredPressurePa),
                    )
                    .map((s) => ({ x: xPv(s.volumeM3), y: yPv(s.motoredPressurePa) })),
                )}
                fill="none"
                stroke="#14b8a6"
                strokeWidth="1.5"
                strokeDasharray="4 4"
                strokeOpacity="0.75"
              />
            )}

            {/* Gas-Exchange Pumping Loop (Exhaust + Intake) */}
            <path
              d={buildSvgPath(
                exhaustSamples.map((s) => ({ x: xPv(s.volumeM3), y: yPv(s.pressurePa) })),
              )}
              fill="none"
              stroke="#94a3b8"
              strokeWidth="2.0"
            />
            <path
              d={buildSvgPath(
                intakeSamples.map((s) => ({ x: xPv(s.volumeM3), y: yPv(s.pressurePa) })),
              )}
              fill="none"
              stroke="#64748b"
              strokeWidth="2.0"
              strokeDasharray="3 2"
            />

            {/* Closed Firing Loop (-180..+180 deg) */}
            <path
              d={buildSvgPath(
                closedSamples.map((s) => ({ x: xPv(s.volumeM3), y: yPv(s.pressurePa) })),
              )}
              fill="rgba(245,158,11,0.08)"
              stroke="#f59e0b"
              strokeWidth="2.8"
              strokeLinejoin="round"
            />

            {/* Scrubbed Crank-Angle Marker on p-V Loop */}
            <circle
              cx={xPv(activeSample.volumeM3)}
              cy={yPv(activeSample.pressurePa)}
              r="5.5"
              fill="#f59e0b"
              stroke="#07090c"
              strokeWidth="2"
            />
          </>
        )}
      </svg>

      {/* Legend */}
      <div className="chart-legend" style={{ marginBottom: 10 }}>
        {subView === 'theta' ? (
          <>
            <span className="legend-item">
              <span className="legend-swatch" style={{ background: '#f59e0b' }} />
              {w.legend.pressure}
            </span>
            {hasMotoredTrace && (
              <span className="legend-item">
                <span className="legend-swatch" style={{ background: '#14b8a6' }} />
                p_mot(θ)
              </span>
            )}
            <span className="legend-item">
              <span className="legend-swatch" style={{ background: '#38bdf8' }} />
              {w.legend.hrrGross}
            </span>
            <span className="legend-item">
              <span className="legend-swatch" style={{ background: '#fb7185' }} />
              {w.legend.wallLoss}
            </span>
          </>
        ) : (
          <>
            <span className="legend-item">
              <span className="legend-swatch" style={{ background: '#f59e0b' }} />
              {w.legend.closedLoop}
            </span>
            <span className="legend-item">
              <span className="legend-swatch" style={{ background: '#94a3b8' }} />
              {w.legend.pumpingLoop}
            </span>
            {hasMotoredTrace && (
              <span className="legend-item">
                <span className="legend-swatch" style={{ background: '#14b8a6' }} />
                p_mot(V)
              </span>
            )}
            {showL1Overlay && (
              <span className="legend-item">
                <span className="legend-swatch" style={{ background: '#38bdf8' }} />
                {w.legend.l1Dual}
              </span>
            )}
          </>
        )}
      </div>

      {/* Compact Cycle Telemetry Ribbon */}
      <div
        className="mono"
        style={{
          display: 'grid',
          gridTemplateColumns: 'repeat(auto-fit, minmax(128px, 1fr))',
          gap: 8,
          padding: '10px 12px',
          borderRadius: 10,
          background: 'rgba(15, 23, 42, 0.65)',
          border: '1px solid rgba(148, 163, 184, 0.14)',
          fontSize: 12,
        }}
      >
        <div>
          <div style={{ color: 'var(--ink-muted)', fontSize: 10.5 }}>{w.metrics.pcpAtAngle}</div>
          <div style={{ color: '#f59e0b', fontWeight: 700 }}>
            {formatPressure(result.peakCylinderPressurePa, units.pressure, 1)} @{' '}
            {result.peakPressureAngleDeg >= 0 ? '+' : ''}
            {result.peakPressureAngleDeg.toFixed(0)}°
          </div>
        </div>
        <div>
          <div style={{ color: 'var(--ink-muted)', fontSize: 10.5 }}>{w.metrics.ca50}</div>
          <div style={{ color: '#38bdf8', fontWeight: 700 }}>
            {isFueled ? `${result.ca50Deg >= 0 ? '+' : ''}${result.ca50Deg.toFixed(1)}° ATDC` : '—'}
          </div>
        </div>
        <div>
          <div style={{ color: 'var(--ink-muted)', fontSize: 10.5 }}>{w.metrics.burnDuration}</div>
          <div style={{ color: 'var(--ink-primary)', fontWeight: 700 }}>
            {isFueled ? `${result.burnDuration10To90Deg.toFixed(1)}° CA` : '—'}
          </div>
        </div>
        <div>
          <div style={{ color: 'var(--ink-muted)', fontSize: 10.5 }}>{w.metrics.maxDpDtheta}</div>
          <div style={{ color: 'var(--ink-primary)', fontWeight: 700 }}>
            {dpMaxDisplay.toFixed(units.pressure === 'MPa' ? 2 : 1)} {pressUnit}/°
          </div>
        </div>
        <div>
          <div style={{ color: 'var(--ink-muted)', fontSize: 10.5 }}>{w.metrics.imepPmep}</div>
          <div style={{ color: 'var(--ink-primary)', fontWeight: 700 }}>
            {imepDisplay.toFixed(units.pressure === 'MPa' ? 2 : 1)} /{' '}
            {pmepDisplay.toFixed(units.pressure === 'MPa' ? 3 : 2)} {pressUnit}
          </div>
        </div>
        <div>
          <div style={{ color: 'var(--ink-muted)', fontSize: 10.5 }}>{w.metrics.qWallShort}</div>
          <div style={{ color: '#fb7185', fontWeight: 700 }}>
            {isFueled ? `${(result.cycleEnergyJ.wallHeatLossFraction * 100).toFixed(1)}%` : '0.0%'}
          </div>
        </div>
        <div>
          <div style={{ color: 'var(--ink-muted)', fontSize: 10.5 }}>{w.metrics.firstLawError}</div>
          <div style={{ color: '#34d399', fontWeight: 700 }}>
            {firstLawPct < 0.0001 ? '< 0.0001%' : `${firstLawPct.toFixed(5)}%`}
          </div>
        </div>
      </div>

      {/* Explicit Scientific Honesty Banner */}
      <div
        className="wiebe-disclaimer"
        data-testid="wiebe-honesty-banner"
        style={{ marginTop: 8 }}
      >
        {w.disclaimer}
      </div>
    </div>
  );
};
