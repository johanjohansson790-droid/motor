import React, { useMemo, useState } from 'react';
import type { WiebeCycleResult, WiebeCycleSample } from '../../sim/thermodynamics/wiebeTypes';
import {
  formatPressure,
  formatTempC,
  Units,
  type UnitPreferences,
} from '../../utils/units';

export interface WiebeCycleChartProps {
  result: WiebeCycleResult;
  units: UnitPreferences;
  lang: 'sv' | 'en';
}

const VB_W = 680;
const VB_H = 310;
const PAD = { top: 28, right: 64, bottom: 40, left: 64 };
const PLOT_W = VB_W - PAD.left - PAD.right;
const PLOT_H = VB_H - PAD.top - PAD.bottom;

const COPY = {
  sv: {
    tabTheta: 'p(θ) & HRR',
    tabPv: 'p–V Diagram',
    zoomBurn: '-90°..+120°',
    zoomFull: '720° Hel cykel',
    scaleLinear: 'Linjär',
    scaleLog: 'Log-p / Log-V',
    overlayL1: 'Level 1 Dual-Cycle',
    modeSingle: 'Enkel Wiebe (SI)',
    modeDouble: 'Dubbel Wiebe (CI)',
    pressure: 'Cylindertryck p(θ)',
    hrrGross: 'Värmefrigörelse dQ/dθ',
    wallLoss: 'Väggförlust dQw/dθ',
    closedLoop: 'Kompression & Expansion (-180..+180°)',
    pumpingLoop: 'Gasväxling / PMEP',
    l1Dual: 'Level 1 Seiliger-referens',
    ca50: 'CA50',
    burnDur: 'CA10–90',
    dpMax: 'dp/dθ max',
    imepPmep: 'IMEPg / PMEP',
    qWall: 'Q_vägg',
    firstLaw: '1:a huvudsatsen Σ-fel',
    honestyBanner:
      'Level 3 0D vevaxelvinkelupplöst Wiebe + Woschni (1° CA) — ej 1D gasdynamik/CFD',
    ariaTheta: 'Cylindertryck och värmefrigörelse över vevaxelvinkel',
    ariaPv: 'Level 3 0D p-V indikatordiagram',
  },
  en: {
    tabTheta: 'p(θ) & HRR',
    tabPv: 'p–V Diagram',
    zoomBurn: '-90°..+120°',
    zoomFull: '720° Full Cycle',
    scaleLinear: 'Linear',
    scaleLog: 'Log-p / Log-V',
    overlayL1: 'Level 1 Dual-Cycle',
    modeSingle: 'Single Wiebe (SI)',
    modeDouble: 'Double Wiebe (CI)',
    pressure: 'Cylinder Pressure p(θ)',
    hrrGross: 'Heat Release dQ/dθ',
    wallLoss: 'Wall Loss dQw/dθ',
    closedLoop: 'Compression & Expansion (-180..+180°)',
    pumpingLoop: 'Gas Exchange / PMEP',
    l1Dual: 'Level 1 Seiliger Reference',
    ca50: 'CA50',
    burnDur: 'CA10–90',
    dpMax: 'dp/dθ max',
    imepPmep: 'IMEPg / PMEP',
    qWall: 'Q_wall',
    firstLaw: 'First-Law Σ-error',
    honestyBanner:
      'Level 3 0D Crank-Angle Wiebe + Woschni (1° CA) — not 1D gas dynamics/CFD',
    ariaTheta: 'In-cylinder pressure and heat release rate vs crank angle',
    ariaPv: 'Level 3 0D p-V indicator diagram',
  },
} as const;

function buildPath(pts: Array<{ x: number; y: number }>, close = false): string {
  if (pts.length === 0) return '';
  const body = pts
    .map((p, i) => `${i === 0 ? 'M' : 'L'}${p.x.toFixed(1)},${p.y.toFixed(1)}`)
    .join(' ');
  return close ? `${body} Z` : body;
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
}) => {
  const copy = COPY[lang] ?? COPY.sv;
  const [subView, setSubView] = useState<'theta' | 'pv'>('theta');
  const [zoomMode, setZoomMode] = useState<'burn' | 'full'>('burn');
  const [pvScale, setPvScale] = useState<'linear' | 'log'>('linear');
  const [showL1Overlay, setShowL1Overlay] = useState<boolean>(true);
  const [scrubAngleDeg, setScrubAngleDeg] = useState<number>(() =>
    Math.round(result.peakPressureAngleDeg),
  );

  const visibleSamples = useMemo<WiebeCycleSample[]>(() => {
    if (subView === 'pv' || zoomMode === 'full') return result.samples;
    return result.samples.filter(
      (s) => s.crankAngleDeg >= -90 && s.crankAngleDeg <= 120,
    );
  }, [result.samples, subView, zoomMode]);

  if (result.samples.length === 0) return null;

  // Locate closest sample to scrubbed crank angle
  const activeSample = useMemo(() => {
    const list = subView === 'theta' ? visibleSamples : result.samples;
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

  const pressVal = (pa: number) =>
    units.pressure === 'MPa' ? Units.paToMPa(pa) : Units.paToBar(pa);
  const pressUnit = units.pressure === 'MPa' ? 'MPa' : 'bar';

  const maxPBar = Math.max(
    20,
    Math.ceil(
      (Math.max(
        result.peakCylinderPressurePa,
        result.level1Reference.peakCylinderPressurePa,
      ) /
        1e5) *
        1.12 /
        20,
    ) * 20,
  );
  const maxPDisplay = units.pressure === 'MPa' ? maxPBar / 10 : maxPBar;

  // Peak HRR across visible samples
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

  // p(theta) & HRR view scales
  const minDeg = zoomMode === 'burn' ? -90 : -360;
  const maxDeg = zoomMode === 'burn' ? 120 : 360;
  const degSpan = Math.max(1, maxDeg - minDeg);
  const xTheta = (deg: number) => PAD.left + ((deg - minDeg) / degSpan) * PLOT_W;
  const yPress = (pa: number) =>
    PAD.top + PLOT_H - (Math.min(maxPDisplay, Math.max(0, pressVal(pa))) / maxPDisplay) * PLOT_H;
  const yHrr = (jDeg: number) =>
    PAD.top + PLOT_H - (Math.min(maxHrr, Math.max(0, jDeg)) / maxHrr) * PLOT_H;

  // p-V view scales (Linear & Log10-p vs Log10-V)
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
    return {
      vMin: Math.max(1e-6, vMin * 0.94),
      vMax: Math.max(2e-6, vMax * 1.04),
      pMin: Math.max(15_000, pMin * 0.8),
      pMax: Math.max(25e5, pMax * 1.12),
    };
  }, [result.samples, result.level1Reference.pvDiagram]);

  const xPv = (vM3: number) => {
    if (pvScale === 'log') {
      const lMin = Math.log10(pvBounds.vMin);
      const lMax = Math.log10(pvBounds.vMax);
      return PAD.left + ((Math.log10(Math.max(pvBounds.vMin, vM3)) - lMin) / Math.max(1e-6, lMax - lMin)) * PLOT_W;
    }
    return PAD.left + ((vM3 - pvBounds.vMin) / Math.max(1e-9, pvBounds.vMax - pvBounds.vMin)) * PLOT_W;
  };
  const yPv = (pPa: number) => {
    if (pvScale === 'log') {
      const lMin = Math.log10(pvBounds.pMin);
      const lMax = Math.log10(pvBounds.pMax);
      const frac = (Math.log10(Math.max(pvBounds.pMin, pPa)) - lMin) / Math.max(1e-6, lMax - lMin);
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

  const thetaTicks =
    zoomMode === 'burn'
      ? [-90, -60, -30, 0, 30, 60, 90, 120]
      : [-360, -180, 0, 180, 360];

  const closedSamples = useMemo(
    () => result.samples.filter((s) => s.crankAngleDeg >= -180 && s.crankAngleDeg <= 180),
    [result.samples],
  );
  const exhaustSamples = useMemo(
    () => result.samples.filter((s) => s.crankAngleDeg >= 180),
    [result.samples],
  );
  const intakeSamples = useMemo(
    () => result.samples.filter((s) => s.crankAngleDeg <= -180),
    [result.samples],
  );

  const l1PvCoords = useMemo(
    () =>
      result.level1Reference.pvDiagram.map((p) => ({
        x: xPv(p.volumeM3),
        y: yPv(p.pressurePa),
      })),
    [result.level1Reference.pvDiagram, pvScale, pvBounds],
  );

  const isFueled = result.cycleEnergyJ.fuelEnergyJ > 1e-6;
  const firstLawPct = result.cycleEnergyJ.relativeError * 100;
  const dpMaxBarPerDeg = result.maxPressureRiseRatePaPerDeg / 1e5;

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
        <div className="segmented" role="tablist" aria-label="Wiebe sub-views">
          <button
            type="button"
            id="btn-wiebe-view-theta"
            className={subView === 'theta' ? 'active' : ''}
            onClick={() => setSubView('theta')}
            style={{ minHeight: 44 }}
          >
            {copy.tabTheta}
          </button>
          <button
            type="button"
            id="btn-wiebe-view-pv"
            className={subView === 'pv' ? 'active' : ''}
            onClick={() => setSubView('pv')}
            style={{ minHeight: 44 }}
          >
            {copy.tabPv}
          </button>
        </div>

        <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: 8 }}>
          {subView === 'theta' ? (
            <div className="segmented">
              <button
                type="button"
                id="btn-wiebe-zoom-burn"
                className={zoomMode === 'burn' ? 'active' : ''}
                onClick={() => setZoomMode('burn')}
                style={{ minHeight: 44 }}
              >
                {copy.zoomBurn}
              </button>
              <button
                type="button"
                id="btn-wiebe-zoom-full"
                className={zoomMode === 'full' ? 'active' : ''}
                onClick={() => setZoomMode('full')}
                style={{ minHeight: 44 }}
              >
                {copy.zoomFull}
              </button>
            </div>
          ) : (
            <>
              <div className="segmented">
                <button
                  type="button"
                  id="btn-wiebe-pv-linear"
                  className={pvScale === 'linear' ? 'active' : ''}
                  onClick={() => setPvScale('linear')}
                  style={{ minHeight: 44 }}
                >
                  {copy.scaleLinear}
                </button>
                <button
                  type="button"
                  id="btn-wiebe-pv-log"
                  className={pvScale === 'log' ? 'active' : ''}
                  onClick={() => setPvScale('log')}
                  style={{ minHeight: 44 }}
                >
                  {copy.scaleLog}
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
                {copy.overlayL1}
              </button>
            </>
          )}
          <span className="badge" style={{ fontSize: 11 }}>
            {result.wiebeMode === 'double' ? copy.modeDouble : copy.modeSingle}
          </span>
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
        <span style={{ color: '#fb923c' }}>
          T: {formatTempC(activeSample.temperatureK, 0)}
        </span>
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
        onPointerDown={handlePointerScrub}
        onPointerMove={(e) => {
          if (e.buttons > 0 || e.pointerType === 'mouse') {
            handlePointerScrub(e);
          }
        }}
        role="img"
        aria-label={subView === 'theta' ? copy.ariaTheta : copy.ariaPv}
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

            {/* Combustion Milestone Markers: CA10 / CA50 / CA90 */}
            {isFueled &&
              [
                { label: 'CA10', deg: result.ca10Deg, color: '#34d399' },
                { label: 'CA50', deg: result.ca50Deg, color: '#38bdf8' },
                { label: 'CA90', deg: result.ca90Deg, color: '#a78bfa' },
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

            {/* Wall Heat Loss Curve dQw/dtheta */}
            <path
              d={buildPath(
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
              d={buildPath(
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
              d={buildPath(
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
                      ? Units.paToMPa(pTickPa).toFixed(2)
                      : Units.paToBar(pTickPa).toFixed(pTickPa < 10e5 ? 1 : 0)}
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
                    {(vTickM3 * 1000).toFixed(2)} L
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
                d={buildPath(l1PvCoords, true)}
                fill="none"
                stroke="#38bdf8"
                strokeWidth="1.8"
                strokeDasharray="5 4"
                strokeOpacity="0.72"
              />
            )}

            {/* Gas-Exchange Pumping Loop (Exhaust + Intake) */}
            <path
              d={buildPath(
                exhaustSamples.map((s) => ({ x: xPv(s.volumeM3), y: yPv(s.pressurePa) })),
              )}
              fill="none"
              stroke="#94a3b8"
              strokeWidth="2.0"
            />
            <path
              d={buildPath(
                intakeSamples.map((s) => ({ x: xPv(s.volumeM3), y: yPv(s.pressurePa) })),
              )}
              fill="none"
              stroke="#64748b"
              strokeWidth="2.0"
              strokeDasharray="3 2"
            />

            {/* Closed Firing Loop (-180..+180 deg) */}
            <path
              d={buildPath(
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
              {copy.pressure}
            </span>
            <span className="legend-item">
              <span className="legend-swatch" style={{ background: '#38bdf8' }} />
              {copy.hrrGross}
            </span>
            <span className="legend-item">
              <span className="legend-swatch" style={{ background: '#fb7185' }} />
              {copy.wallLoss}
            </span>
          </>
        ) : (
          <>
            <span className="legend-item">
              <span className="legend-swatch" style={{ background: '#f59e0b' }} />
              {copy.closedLoop}
            </span>
            <span className="legend-item">
              <span className="legend-swatch" style={{ background: '#94a3b8' }} />
              {copy.pumpingLoop}
            </span>
            {showL1Overlay && (
              <span className="legend-item">
                <span className="legend-swatch" style={{ background: '#38bdf8' }} />
                {copy.l1Dual}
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
          <div style={{ color: 'var(--ink-muted)', fontSize: 10.5 }}>PCP @ θ_PCP</div>
          <div style={{ color: '#f59e0b', fontWeight: 700 }}>
            {formatPressure(result.peakCylinderPressurePa, units.pressure, 1)} @{' '}
            {result.peakPressureAngleDeg >= 0 ? '+' : ''}
            {result.peakPressureAngleDeg.toFixed(0)}°
          </div>
        </div>
        <div>
          <div style={{ color: 'var(--ink-muted)', fontSize: 10.5 }}>{copy.ca50}</div>
          <div style={{ color: '#38bdf8', fontWeight: 700 }}>
            {isFueled ? `${result.ca50Deg >= 0 ? '+' : ''}${result.ca50Deg.toFixed(1)}° ATDC` : '—'}
          </div>
        </div>
        <div>
          <div style={{ color: 'var(--ink-muted)', fontSize: 10.5 }}>{copy.burnDur}</div>
          <div style={{ color: 'var(--ink-primary)', fontWeight: 700 }}>
            {isFueled ? `${result.burnDuration10To90Deg.toFixed(1)}° CA` : '—'}
          </div>
        </div>
        <div>
          <div style={{ color: 'var(--ink-muted)', fontSize: 10.5 }}>{copy.dpMax}</div>
          <div style={{ color: 'var(--ink-primary)', fontWeight: 700 }}>
            {dpMaxBarPerDeg.toFixed(1)} bar/°
          </div>
        </div>
        <div>
          <div style={{ color: 'var(--ink-muted)', fontSize: 10.5 }}>{copy.imepPmep}</div>
          <div style={{ color: 'var(--ink-primary)', fontWeight: 700 }}>
            {Units.paToBar(result.imepGrossPa).toFixed(1)} /{' '}
            {Units.paToBar(result.pmepPa).toFixed(2)} bar
          </div>
        </div>
        <div>
          <div style={{ color: 'var(--ink-muted)', fontSize: 10.5 }}>{copy.qWall}</div>
          <div style={{ color: '#fb7185', fontWeight: 700 }}>
            {isFueled ? `${(result.cycleEnergyJ.wallHeatLossFraction * 100).toFixed(1)}%` : '0.0%'}
          </div>
        </div>
        <div>
          <div style={{ color: 'var(--ink-muted)', fontSize: 10.5 }}>{copy.firstLaw}</div>
          <div style={{ color: '#34d399', fontWeight: 700 }}>
            {firstLawPct < 0.0001 ? '< 0.0001%' : `${firstLawPct.toFixed(5)}%`}
          </div>
        </div>
      </div>

      {/* Explicit Scientific Honesty Banner */}
      <div
        data-testid="wiebe-honesty-banner"
        style={{
          marginTop: 8,
          padding: '8px 12px',
          borderRadius: 8,
          background: 'rgba(56, 189, 248, 0.08)',
          border: '1px solid rgba(56, 189, 248, 0.22)',
          color: 'var(--ink-secondary)',
          fontSize: 11.5,
          lineHeight: 1.4,
        }}
      >
        {copy.honestyBanner}
      </div>
    </div>
  );
};
