import React, { useState } from 'react';
import { getDictionary, type Dict } from '../../i18n';
import type {
  DynoSweepResult,
  DynoTestRun,
  OperatingPointResult,
} from '../../sim/types';
import {
  DEFAULT_UNIT_PREFERENCES,
  formatBsfc,
  formatPowerDual,
  formatPowerPrimary,
  formatPressure,
  formatTempC,
  paToDisplayPressure,
  powerUnitLabel,
  pressureUnitLabel,
  Units,
  wattsToDisplayPower,
  type UnitPreferences,
} from '../../utils/units';
import { buildSvgPath, SERIES_COLORS } from './chartUtils';

const VB_W = 680;
const VB_H = 296;
const PAD = { top: 28, right: 62, bottom: 38, left: 62 };
const PLOT_W = VB_W - PAD.left - PAD.right;
const PLOT_H = VB_H - PAD.top - PAD.bottom;

function getPointerFrac(e: React.PointerEvent<SVGSVGElement>): number {
  const rect = e.currentTarget.getBoundingClientRect();
  const relX = ((e.clientX - rect.left) / Math.max(1, rect.width)) * VB_W;
  return Math.min(1, Math.max(0, (relX - PAD.left) / PLOT_W));
}

function getPointerIndex(
  e: React.PointerEvent<SVGSVGElement>,
  count: number,
): number {
  if (count <= 1) return 0;
  return Math.round(getPointerFrac(e) * (count - 1));
}

function handleKeyIndexScrub(
  e: React.KeyboardEvent<SVGSVGElement>,
  currentIdx: number,
  total: number,
  onSelect: (idx: number) => void,
): void {
  if (e.key !== 'ArrowLeft' && e.key !== 'ArrowRight') return;
  e.preventDefault();
  const step = e.shiftKey ? 5 : 1;
  const next = Math.min(
    Math.max(0, total - 1),
    Math.max(0, currentIdx + (e.key === 'ArrowRight' ? step : -step)),
  );
  onSelect(next);
}

function resolvePeakLabelPos(
  x: number,
  y: number,
  preferAbove = true,
): { tx: number; ty: number; anchor: 'start' | 'end' } {
  const nearRight = x > VB_W - PAD.right - 108;
  const anchor: 'start' | 'end' = nearRight ? 'end' : 'start';
  const tx = nearRight ? x - 8 : x + 8;
  const rawTy = preferAbove ? y - 8 : y + 14;
  const ty = Math.min(PAD.top + PLOT_H - 6, Math.max(PAD.top + 11, rawTy));
  return { tx, ty, anchor };
}

/* ============================================================================
 * 1. Power & Torque Curve (with Touch Crosshair, Peak Markers & Ghost Baseline)
 * ============================================================================ */
export interface PowerTorqueChartProps {
  sweep: DynoSweepResult;
  units: UnitPreferences;
  lang?: 'sv' | 'en';
  dict?: Dict;
  baselineSweep?: DynoSweepResult | null;
}

export const PowerTorqueChart: React.FC<PowerTorqueChartProps> = ({
  sweep,
  units,
  lang = 'sv',
  dict,
  baselineSweep = null,
}) => {
  const pts = sweep.points;
  const [activeIdx, setActiveIdx] = useState<number>(() =>
    Math.floor(pts.length * 0.65),
  );
  if (pts.length === 0) return null;

  const c = (dict ?? getDictionary(lang)).dyno.charts;
  const pwrUnit = powerUnitLabel(units.power);
  const safeIdx = Math.min(pts.length - 1, Math.max(0, activeIdx));
  const selected = pts[safeIdx]!;

  const basePts = baselineSweep?.points ?? [];
  const hasBaseline = basePts.length > 1;

  const minRpm = hasBaseline
    ? Math.min(pts[0]!.rpm, basePts[0]!.rpm)
    : pts[0]!.rpm;
  const maxRpm = hasBaseline
    ? Math.max(pts[pts.length - 1]!.rpm, basePts[basePts.length - 1]!.rpm)
    : pts[pts.length - 1]!.rpm;
  const rpmSpan = Math.max(100, maxRpm - minRpm);

  const powerValue = (w: number) => wattsToDisplayPower(w, units.power);

  const peakTorqueMaxNm = Math.max(
    sweep.peakTorque.torqueNm,
    baselineSweep?.peakTorque.torqueNm ?? 0,
  );
  const peakPowerMaxDisplay = Math.max(
    powerValue(sweep.peakPower.powerW),
    baselineSweep ? powerValue(baselineSweep.peakPower.powerW) : 0,
  );

  const maxTorque = Math.max(500, Math.ceil((peakTorqueMaxNm * 1.16) / 250) * 250);
  const maxPower = Math.max(100, Math.ceil((peakPowerMaxDisplay * 1.16) / 50) * 50);

  const xOf = (rpm: number) => PAD.left + ((rpm - minRpm) / rpmSpan) * PLOT_W;
  const yTorque = (nm: number) =>
    PAD.top + PLOT_H - (Math.max(0, nm) / maxTorque) * PLOT_H;
  const yPower = (p: number) =>
    PAD.top + PLOT_H - (Math.max(0, p) / maxPower) * PLOT_H;

  const torqueCoords = pts.map((p) => ({ x: xOf(p.rpm), y: yTorque(p.torqueNm) }));
  const powerCoords = pts.map((p) => ({
    x: xOf(p.rpm),
    y: yPower(powerValue(p.brakePowerW)),
  }));

  const baseTorqueCoords = hasBaseline
    ? basePts.map((p) => ({ x: xOf(p.rpm), y: yTorque(p.torqueNm) }))
    : [];
  const basePowerCoords = hasBaseline
    ? basePts.map((p) => ({ x: xOf(p.rpm), y: yPower(powerValue(p.brakePowerW)) }))
    : [];

  const peakTx = xOf(sweep.peakTorque.rpm);
  const peakTy = yTorque(sweep.peakTorque.torqueNm);
  const peakPx = xOf(sweep.peakPower.rpm);
  const peakPy = yPower(powerValue(sweep.peakPower.powerW));

  const peakTLabel = resolvePeakLabelPos(peakTx, peakTy, true);
  const peakPLabelOverlap =
    Math.abs(peakPx - peakTx) < 95 && Math.abs(peakPy - peakTy) < 22;
  const peakPLabel = resolvePeakLabelPos(peakPx, peakPy, !peakPLabelOverlap);

  const selX = xOf(selected.rpm);

  return (
    <div className="chart-stage">
      <div
        style={{
          display: 'flex',
          flexWrap: 'wrap',
          justifyContent: 'space-between',
          gap: 8,
          marginBottom: 8,
          fontSize: 13,
        }}
        className="mono"
      >
        <span style={{ color: 'var(--ink-secondary)' }}>
          {selected.rpm} rpm
        </span>
        <span style={{ color: 'var(--accent-amber)', fontWeight: 700 }}>
          T: {selected.torqueNm.toFixed(0)} Nm
        </span>
        <span style={{ color: 'var(--accent-cyan)', fontWeight: 700 }}>
          P: {formatPowerDual(selected.brakePowerW, units.power)}
        </span>
        <span style={{ color: 'var(--accent-emerald)' }}>
          BSFC: {formatBsfc(selected.bsfcKgPerJ)}
        </span>
      </div>

      <svg
        viewBox={`0 0 ${VB_W} ${VB_H}`}
        className="chart-svg"
        style={{ touchAction: 'none' }}
        tabIndex={0}
        onKeyDown={(e) => handleKeyIndexScrub(e, safeIdx, pts.length, setActiveIdx)}
        onPointerDown={(e) => {
          e.currentTarget.setPointerCapture?.(e.pointerId);
          setActiveIdx(getPointerIndex(e, pts.length));
        }}
        onPointerMove={(e) => {
          if (
            e.buttons > 0 ||
            e.pointerType === 'mouse' ||
            e.pointerType === 'touch' ||
            e.pointerType === 'pen'
          ) {
            setActiveIdx(getPointerIndex(e, pts.length));
          }
        }}
        role="img"
        aria-label={c.aria.powerTorque}
      >
        {/* Horizontal gridlines */}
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
                {Math.round(maxTorque * f)}
              </text>
              <text
                x={VB_W - PAD.right + 8}
                y={y + 4}
                textAnchor="start"
                fill="#38bdf8"
                fontSize="11"
                fontFamily="var(--font-mono)"
              >
                {Math.round(maxPower * f)}
              </text>
            </g>
          );
        })}

        {/* X axis ticks */}
        {[0, 0.25, 0.5, 0.75, 1].map((f) => {
          const rpmTick = Math.round(minRpm + rpmSpan * f);
          const x = xOf(rpmTick);
          return (
            <text
              key={f}
              x={x}
              y={VB_H - 12}
              textAnchor="middle"
              fill="#94a3b8"
              fontSize="11"
              fontFamily="var(--font-mono)"
            >
              {rpmTick}
            </text>
          );
        })}

        {/* Axis labels */}
        <text x={14} y={14} fill="#f59e0b" fontSize="11" fontWeight="700">
          Nm
        </text>
        <text x={VB_W - 14} y={14} textAnchor="end" fill="#38bdf8" fontSize="11" fontWeight="700">
          {pwrUnit}
        </text>

        {/* Optional Dashed Baseline Ghost Overlay (Designer / ECU Tuning) */}
        {hasBaseline && (
          <>
            <path
              d={buildSvgPath(baseTorqueCoords)}
              fill="none"
              stroke="#f59e0b"
              strokeOpacity="0.4"
              strokeWidth="1.8"
              strokeDasharray="5 4"
              strokeLinejoin="round"
            />
            <path
              d={buildSvgPath(basePowerCoords)}
              fill="none"
              stroke="#38bdf8"
              strokeOpacity="0.4"
              strokeWidth="1.8"
              strokeDasharray="5 4"
              strokeLinejoin="round"
            />
          </>
        )}

        {/* Active Curves */}
        <path
          d={buildSvgPath(torqueCoords)}
          fill="none"
          stroke="#f59e0b"
          strokeWidth="2.8"
          strokeLinejoin="round"
        />
        <path
          d={buildSvgPath(powerCoords)}
          fill="none"
          stroke="#38bdf8"
          strokeWidth="2.8"
          strokeLinejoin="round"
        />

        {/* Crisp Peak T & Peak P Markers */}
        <g pointerEvents="none">
          <circle
            cx={peakTx}
            cy={peakTy}
            r="4.2"
            fill="#07090c"
            stroke="#fbbf24"
            strokeWidth="2"
          />
          <text
            x={peakTLabel.tx}
            y={peakTLabel.ty}
            textAnchor={peakTLabel.anchor}
            fill="#fbbf24"
            fontSize="10"
            fontWeight="700"
            fontFamily="var(--font-mono)"
            stroke="#07090c"
            strokeWidth="2.5"
            paintOrder="stroke"
          >
            Peak T {Math.round(sweep.peakTorque.torqueNm)}
          </text>

          <circle
            cx={peakPx}
            cy={peakPy}
            r="4.2"
            fill="#07090c"
            stroke="#7dd3fc"
            strokeWidth="2"
          />
          <text
            x={peakPLabel.tx}
            y={peakPLabel.ty}
            textAnchor={peakPLabel.anchor}
            fill="#7dd3fc"
            fontSize="10"
            fontWeight="700"
            fontFamily="var(--font-mono)"
            stroke="#07090c"
            strokeWidth="2.5"
            paintOrder="stroke"
          >
            Peak P {Math.round(powerValue(sweep.peakPower.powerW))} {pwrUnit}
          </text>
        </g>

        {/* Interactive Crosshair */}
        <line
          x1={selX}
          y1={PAD.top}
          x2={selX}
          y2={PAD.top + PLOT_H}
          stroke="rgba(241,245,249,0.35)"
          strokeWidth="1"
        />
        <circle
          cx={selX}
          cy={yTorque(selected.torqueNm)}
          r="5"
          fill="#f59e0b"
          stroke="#07090c"
          strokeWidth="2"
        />
        <circle
          cx={selX}
          cy={yPower(powerValue(selected.brakePowerW))}
          r="5"
          fill="#38bdf8"
          stroke="#07090c"
          strokeWidth="2"
        />
      </svg>

      <div className="chart-legend">
        <span className="legend-item">
          <span className="legend-swatch" style={{ background: '#f59e0b' }} />
          {c.torqueLegend}
        </span>
        <span className="legend-item">
          <span className="legend-swatch" style={{ background: '#38bdf8' }} />
          {c.powerLegend} ({pwrUnit})
        </span>
        {hasBaseline && baselineSweep && (
          <span className="legend-item" style={{ color: 'var(--ink-muted)' }}>
            <span
              className="legend-swatch"
              style={{
                background: 'transparent',
                borderTop: '2px dashed #94a3b8',
                height: 0,
              }}
            />
            {baselineSweep.engineName}
          </span>
        )}
      </div>
    </div>
  );
};

/* ============================================================================
 * 2. BSFC & Brake Thermal Efficiency Chart (with Min BSFC Marker)
 * ============================================================================ */
export const BsfcEfficiencyChart: React.FC<{
  sweep: DynoSweepResult;
  lang?: 'sv' | 'en';
  dict?: Dict;
  baselineSweep?: DynoSweepResult | null;
}> = ({ sweep, lang = 'sv', dict, baselineSweep = null }) => {
  const pts = sweep.points.filter((p) => p.bsfcKgPerJ !== null);
  const [activeIdx, setActiveIdx] = useState<number>(() => Math.floor(pts.length * 0.45));
  if (pts.length === 0) return null;

  const c = (dict ?? getDictionary(lang)).dyno.charts;
  const safeIdx = Math.min(pts.length - 1, Math.max(0, activeIdx));
  const selected = pts[safeIdx]!;
  const basePts = (baselineSweep?.points ?? []).filter((p) => p.bsfcKgPerJ !== null);
  const hasBaseline = basePts.length > 1;

  const minRpm = hasBaseline ? Math.min(pts[0]!.rpm, basePts[0]!.rpm) : pts[0]!.rpm;
  const maxRpm = hasBaseline
    ? Math.max(pts[pts.length - 1]!.rpm, basePts[basePts.length - 1]!.rpm)
    : pts[pts.length - 1]!.rpm;
  const rpmSpan = Math.max(100, maxRpm - minRpm);

  const allBsfcVals = [...pts, ...basePts]
    .map((p) => Units.bsfcKgPerJToGkWh(p.bsfcKgPerJ))
    .filter((v): v is number => v !== null && Number.isFinite(v));
  const rawMinBsfc = allBsfcVals.length > 0 ? Math.min(...allBsfcVals) : 160;
  const rawMaxBsfc = allBsfcVals.length > 0 ? Math.max(...allBsfcVals) : 240;
  const padBsfc = Math.max(12, (rawMaxBsfc - rawMinBsfc) * 0.18);
  const minBsfc = Math.max(40, Math.floor((rawMinBsfc - padBsfc) / 10) * 10);
  const maxBsfc = Math.max(minBsfc + 40, Math.ceil((rawMaxBsfc + padBsfc) / 10) * 10);
  const minBte = 20;
  const maxBte = 55;

  const xOf = (rpm: number) => PAD.left + ((rpm - minRpm) / rpmSpan) * PLOT_W;
  const yBsfc = (g: number) =>
    PAD.top +
    PLOT_H -
    ((Math.min(maxBsfc, Math.max(minBsfc, g)) - minBsfc) / (maxBsfc - minBsfc)) * PLOT_H;
  const yBte = (pct: number) =>
    PAD.top +
    PLOT_H -
    ((Math.min(maxBte, Math.max(minBte, pct)) - minBte) / (maxBte - minBte)) * PLOT_H;

  const bsfcCoords = pts.map((p) => ({
    x: xOf(p.rpm),
    y: yBsfc(Units.bsfcKgPerJToGkWh(p.bsfcKgPerJ) ?? maxBsfc),
  }));
  const bteCoords = pts.map((p) => ({
    x: xOf(p.rpm),
    y: yBte(p.brakeThermalEfficiency * 100),
  }));

  // Locate exact minimum BSFC point for marker
  let minBsfcPt = pts[0]!;
  let minBsfcVal = Units.bsfcKgPerJToGkWh(minBsfcPt.bsfcKgPerJ) ?? Infinity;
  for (const p of pts) {
    const v = Units.bsfcKgPerJToGkWh(p.bsfcKgPerJ);
    if (v !== null && v < minBsfcVal) {
      minBsfcVal = v;
      minBsfcPt = p;
    }
  }
  const minBx = xOf(minBsfcPt.rpm);
  const minBy = yBsfc(minBsfcVal);
  const minBsfcLabel = resolvePeakLabelPos(minBx, minBy, false);

  const selX = xOf(selected.rpm);

  return (
    <div className="chart-stage">
      <div
        style={{
          display: 'flex',
          flexWrap: 'wrap',
          justifyContent: 'space-between',
          gap: 8,
          marginBottom: 8,
          fontSize: 13,
        }}
        className="mono"
      >
        <span style={{ color: 'var(--ink-secondary)' }}>{selected.rpm} rpm</span>
        <span style={{ color: 'var(--accent-emerald)', fontWeight: 700 }}>
          BSFC: {formatBsfc(selected.bsfcKgPerJ)}
        </span>
        <span style={{ color: 'var(--accent-cyan)', fontWeight: 700 }}>
          BTE: {(selected.brakeThermalEfficiency * 100).toFixed(1)} %
        </span>
        <span style={{ color: 'var(--ink-secondary)' }}>λ: {selected.lambda.toFixed(2)}</span>
      </div>

      <svg
        viewBox={`0 0 ${VB_W} ${VB_H}`}
        className="chart-svg"
        style={{ touchAction: 'none' }}
        tabIndex={0}
        onKeyDown={(e) => handleKeyIndexScrub(e, safeIdx, pts.length, setActiveIdx)}
        onPointerDown={(e) => {
          e.currentTarget.setPointerCapture?.(e.pointerId);
          setActiveIdx(getPointerIndex(e, pts.length));
        }}
        onPointerMove={(e) => {
          if (
            e.buttons > 0 ||
            e.pointerType === 'mouse' ||
            e.pointerType === 'touch' ||
            e.pointerType === 'pen'
          ) {
            setActiveIdx(getPointerIndex(e, pts.length));
          }
        }}
        role="img"
        aria-label={c.aria.bsfcEfficiency}
      >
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
                strokeDasharray="3 4"
              />
              <text
                x={PAD.left - 8}
                y={y + 4}
                textAnchor="end"
                fill="#10b981"
                fontSize="11"
                fontFamily="var(--font-mono)"
              >
                {Math.round(minBsfc + (maxBsfc - minBsfc) * f)}
              </text>
              <text
                x={VB_W - PAD.right + 8}
                y={y + 4}
                textAnchor="start"
                fill="#38bdf8"
                fontSize="11"
                fontFamily="var(--font-mono)"
              >
                {Math.round(minBte + (maxBte - minBte) * f)}%
              </text>
            </g>
          );
        })}

        {[0, 0.25, 0.5, 0.75, 1].map((f) => {
          const rpmTick = Math.round(minRpm + rpmSpan * f);
          return (
            <text
              key={f}
              x={xOf(rpmTick)}
              y={VB_H - 12}
              textAnchor="middle"
              fill="#94a3b8"
              fontSize="11"
              fontFamily="var(--font-mono)"
            >
              {rpmTick}
            </text>
          );
        })}

        <text x={10} y={14} fill="#10b981" fontSize="11" fontWeight="700">
          g/kWh
        </text>
        <text x={VB_W - 10} y={14} textAnchor="end" fill="#38bdf8" fontSize="11" fontWeight="700">
          BTE %
        </text>

        {hasBaseline && (
          <>
            <path
              d={buildSvgPath(
                basePts.map((p) => ({
                  x: xOf(p.rpm),
                  y: yBsfc(Units.bsfcKgPerJToGkWh(p.bsfcKgPerJ) ?? maxBsfc),
                })),
              )}
              fill="none"
              stroke="#10b981"
              strokeOpacity="0.4"
              strokeWidth="1.6"
              strokeDasharray="5 4"
            />
            <path
              d={buildSvgPath(
                basePts.map((p) => ({
                  x: xOf(p.rpm),
                  y: yBte(p.brakeThermalEfficiency * 100),
                })),
              )}
              fill="none"
              stroke="#38bdf8"
              strokeOpacity="0.4"
              strokeWidth="1.6"
              strokeDasharray="5 4"
            />
          </>
        )}

        <path d={buildSvgPath(bsfcCoords)} fill="none" stroke="#10b981" strokeWidth="2.6" />
        <path d={buildSvgPath(bteCoords)} fill="none" stroke="#38bdf8" strokeWidth="2.6" />

        {/* Crisp Min BSFC Marker */}
        {Number.isFinite(minBsfcVal) && (
          <g pointerEvents="none">
            <circle
              cx={minBx}
              cy={minBy}
              r="4.5"
              fill="#07090c"
              stroke="#34d399"
              strokeWidth="2"
            />
            <text
              x={minBsfcLabel.tx}
              y={minBsfcLabel.ty}
              textAnchor={minBsfcLabel.anchor}
              fill="#34d399"
              fontSize="10"
              fontWeight="700"
              fontFamily="var(--font-mono)"
              stroke="#07090c"
              strokeWidth="2.5"
              paintOrder="stroke"
            >
              Min BSFC {minBsfcVal.toFixed(1)}
            </text>
          </g>
        )}

        <line
          x1={selX}
          y1={PAD.top}
          x2={selX}
          y2={PAD.top + PLOT_H}
          stroke="rgba(241,245,249,0.35)"
        />
        <circle
          cx={selX}
          cy={yBsfc(Units.bsfcKgPerJToGkWh(selected.bsfcKgPerJ) ?? maxBsfc)}
          r="5"
          fill="#10b981"
          stroke="#07090c"
          strokeWidth="2"
        />
        <circle
          cx={selX}
          cy={yBte(selected.brakeThermalEfficiency * 100)}
          r="5"
          fill="#38bdf8"
          stroke="#07090c"
          strokeWidth="2"
        />
      </svg>

      <div className="chart-legend">
        <span className="legend-item">
          <span className="legend-swatch" style={{ background: '#10b981' }} />
          {c.bsfcLegend}
        </span>
        <span className="legend-item">
          <span className="legend-swatch" style={{ background: '#38bdf8' }} />
          {c.bteLegend}
        </span>
      </div>
    </div>
  );
};

/* ============================================================================
 * 3. MEP Breakdown Chart (IMEP_gross, BMEP, FMEP, PMEP)
 * ============================================================================ */
export const MepBreakdownChart: React.FC<{
  sweep: DynoSweepResult;
  units: UnitPreferences;
  lang?: 'sv' | 'en';
  dict?: Dict;
}> = ({ sweep, units, lang = 'sv', dict }) => {
  const pts = sweep.points;
  const [activeIdx, setActiveIdx] = useState<number>(() => Math.floor(pts.length * 0.45));
  if (pts.length === 0) return null;

  const c = (dict ?? getDictionary(lang)).dyno.charts;
  const pressUnit = pressureUnitLabel(units.pressure);
  const safeIdx = Math.min(pts.length - 1, Math.max(0, activeIdx));
  const selected = pts[safeIdx]!;
  const minRpm = pts[0]!.rpm;
  const maxRpm = pts[pts.length - 1]!.rpm;
  const rpmSpan = Math.max(100, maxRpm - minRpm);

  const rawMaxMep = Math.max(
    ...pts.map((p) => paToDisplayPressure(p.imepGrossPa, units.pressure)),
  );
  const maxMepDisplay =
    units.pressure === 'MPa'
      ? Math.max(1.8, Math.ceil(rawMaxMep * 1.15 * 5) / 5)
      : Math.max(18, Math.ceil(rawMaxMep * 1.15));

  const xOf = (rpm: number) => PAD.left + ((rpm - minRpm) / rpmSpan) * PLOT_W;
  const yOf = (pa: number) =>
    PAD.top +
    PLOT_H -
    (Math.max(0, paToDisplayPressure(pa, units.pressure)) / maxMepDisplay) * PLOT_H;
  const selX = xOf(selected.rpm);

  return (
    <div className="chart-stage">
      <div
        style={{
          display: 'flex',
          flexWrap: 'wrap',
          justifyContent: 'space-between',
          gap: 8,
          marginBottom: 8,
          fontSize: 12,
        }}
        className="mono"
      >
        <span>{selected.rpm} rpm</span>
        <span style={{ color: '#38bdf8' }}>
          IMEPg: {formatPressure(selected.imepGrossPa, units.pressure)}
        </span>
        <span style={{ color: '#f59e0b', fontWeight: 700 }}>
          BMEP: {formatPressure(selected.bmepPa, units.pressure)}
        </span>
        <span style={{ color: '#ef4444' }}>
          FMEP: {formatPressure(selected.fmepPa, units.pressure)}
        </span>
        <span style={{ color: '#94a3b8' }}>
          PMEP: {formatPressure(selected.pmepPa, units.pressure)}
        </span>
        <span style={{ color: '#fbbf24' }}>
          PCP: {formatPressure(selected.peakCylinderPressurePa, units.pressure, 0)}
        </span>
      </div>

      <svg
        viewBox={`0 0 ${VB_W} ${VB_H}`}
        className="chart-svg"
        style={{ touchAction: 'none' }}
        tabIndex={0}
        onKeyDown={(e) => handleKeyIndexScrub(e, safeIdx, pts.length, setActiveIdx)}
        onPointerDown={(e) => {
          e.currentTarget.setPointerCapture?.(e.pointerId);
          setActiveIdx(getPointerIndex(e, pts.length));
        }}
        onPointerMove={(e) => {
          if (
            e.buttons > 0 ||
            e.pointerType === 'mouse' ||
            e.pointerType === 'touch' ||
            e.pointerType === 'pen'
          ) {
            setActiveIdx(getPointerIndex(e, pts.length));
          }
        }}
        role="img"
        aria-label={c.aria.mepBreakdown}
      >
        {[0, 0.25, 0.5, 0.75, 1].map((f) => {
          const y = PAD.top + PLOT_H * (1 - f);
          const val = maxMepDisplay * f;
          const label =
            units.pressure === 'MPa' ? val.toFixed(1) : Math.round(val).toString();
          return (
            <g key={f}>
              <line
                x1={PAD.left}
                y1={y}
                x2={VB_W - PAD.right}
                y2={y}
                stroke="rgba(148,163,184,0.12)"
                strokeDasharray="3 4"
              />
              <text
                x={PAD.left - 8}
                y={y + 4}
                textAnchor="end"
                fill="#94a3b8"
                fontSize="11"
                fontFamily="var(--font-mono)"
              >
                {label}
              </text>
            </g>
          );
        })}

        {[0, 0.25, 0.5, 0.75, 1].map((f) => {
          const rpmTick = Math.round(minRpm + rpmSpan * f);
          return (
            <text
              key={f}
              x={xOf(rpmTick)}
              y={VB_H - 12}
              textAnchor="middle"
              fill="#94a3b8"
              fontSize="11"
              fontFamily="var(--font-mono)"
            >
              {rpmTick}
            </text>
          );
        })}

        <text x={10} y={14} fill="#94a3b8" fontSize="11" fontWeight="700">
          {pressUnit}
        </text>

        <path
          d={buildSvgPath(pts.map((p) => ({ x: xOf(p.rpm), y: yOf(p.imepGrossPa) })))}
          fill="none"
          stroke="#38bdf8"
          strokeWidth="2.2"
          strokeDasharray="5 3"
        />
        <path
          d={buildSvgPath(pts.map((p) => ({ x: xOf(p.rpm), y: yOf(p.bmepPa) })))}
          fill="none"
          stroke="#f59e0b"
          strokeWidth="2.8"
        />
        <path
          d={buildSvgPath(pts.map((p) => ({ x: xOf(p.rpm), y: yOf(p.fmepPa) })))}
          fill="none"
          stroke="#ef4444"
          strokeWidth="2.0"
        />
        <path
          d={buildSvgPath(pts.map((p) => ({ x: xOf(p.rpm), y: yOf(p.pmepPa) })))}
          fill="none"
          stroke="#94a3b8"
          strokeWidth="1.8"
        />

        <line
          x1={selX}
          y1={PAD.top}
          x2={selX}
          y2={PAD.top + PLOT_H}
          stroke="rgba(241,245,249,0.35)"
        />
        <circle
          cx={selX}
          cy={yOf(selected.bmepPa)}
          r="4.5"
          fill="#f59e0b"
          stroke="#07090c"
          strokeWidth="2"
        />
      </svg>

      <div className="chart-legend">
        <span className="legend-item">
          <span className="legend-swatch" style={{ background: '#38bdf8' }} />
          {c.imepGross}
        </span>
        <span className="legend-item">
          <span className="legend-swatch" style={{ background: '#f59e0b' }} />
          {c.bmepDerived}
        </span>
        <span className="legend-item">
          <span className="legend-swatch" style={{ background: '#ef4444' }} />
          {c.fmepChenFlynn}
        </span>
        <span className="legend-item">
          <span className="legend-swatch" style={{ background: '#94a3b8' }} />
          {c.pmepPumping}
        </span>
      </div>
    </div>
  );
};

/* ============================================================================
 * 4. First-Law Energy Balance Visualization
 * ============================================================================ */
export const EnergyBalanceCard: React.FC<{
  point: OperatingPointResult;
  units?: UnitPreferences;
  lang?: 'sv' | 'en';
  dict?: Dict;
}> = ({ point, units = DEFAULT_UNIT_PREFERENCES, lang = 'sv', dict }) => {
  const c = (dict ?? getDictionary(lang)).dyno.charts;
  const pwrUnit = powerUnitLabel(units.power);
  const eb = point.energyBalance;
  const total = Math.max(1, eb.fuelPowerW);

  const buckets = [
    { key: 'brake', label: c.energyBrake, watts: eb.brakePowerW, color: '#10b981' },
    { key: 'exhaust', label: c.energyExhaust, watts: eb.exhaustEnthalpyPowerW, color: '#f97316' },
    { key: 'coolant', label: c.energyCoolant, watts: eb.coolantHeatPowerW, color: '#38bdf8' },
    { key: 'friction', label: c.energyFriction, watts: eb.frictionPowerW, color: '#ef4444' },
    { key: 'pumping', label: c.energyPumping, watts: eb.pumpingPowerW, color: '#94a3b8' },
    { key: 'unburned', label: c.energyUnburned, watts: eb.unburnedFuelPowerW, color: '#64748b' },
  ];

  return (
    <div className="chart-stage">
      <div
        style={{
          display: 'flex',
          justifyContent: 'space-between',
          alignItems: 'baseline',
          flexWrap: 'wrap',
          gap: 8,
        }}
      >
        <span style={{ fontSize: 13, fontWeight: 700 }}>
          {c.energyInput} @ {point.rpm} rpm:{' '}
          <span className="mono" style={{ color: 'var(--accent-amber)' }}>
            {wattsToDisplayPower(eb.fuelPowerW, units.power).toFixed(1)} {pwrUnit}
          </span>
        </span>
        <span className="badge badge-ok mono">
          {c.energySigmaError}: {(eb.relativeError * 100).toFixed(4)} %
        </span>
      </div>

      <div className="energy-bar" role="img" aria-label={c.aria.energyBalance}>
        {buckets.map((b) => {
          const pct = (b.watts / total) * 100;
          return (
            <div
              key={b.key}
              className="energy-segment"
              style={{ width: `${Math.max(0, pct)}%`, background: b.color }}
            />
          );
        })}
      </div>

      <div
        style={{
          display: 'grid',
          gridTemplateColumns: 'repeat(auto-fit, minmax(175px, 1fr))',
          gap: 8,
          marginTop: 10,
        }}
      >
        {buckets.map((b) => {
          const pct = (b.watts / total) * 100;
          return (
            <div
              key={b.key}
              style={{
                display: 'flex',
                justifyContent: 'space-between',
                alignItems: 'center',
                padding: '6px 10px',
                borderRadius: 6,
                background: 'rgba(15, 20, 28, 0.8)',
                border: '1px solid var(--border-subtle)',
                fontSize: 12,
              }}
            >
              <span className="legend-item">
                <span
                  className="legend-swatch"
                  style={{ background: b.color, height: 8, width: 8, borderRadius: 2 }}
                />
                {b.label}
              </span>
              <span className="mono" style={{ color: 'var(--ink-primary)', fontWeight: 700 }}>
                {pct.toFixed(1)}% ({formatPowerPrimary(b.watts, units.power)})
              </span>
            </div>
          );
        })}
      </div>
    </div>
  );
};

/* ============================================================================
 * 5. Level 1 Dual-Cycle p-V Indicator Diagram
 * ============================================================================ */
export const DualCyclePVChart: React.FC<{
  point: OperatingPointResult;
  units: UnitPreferences;
  lang?: 'sv' | 'en';
  dict?: Dict;
}> = ({ point, units, lang = 'sv', dict }) => {
  const pv = point.pvDiagram;
  if (pv.length < 5) return null;

  const c = (dict ?? getDictionary(lang)).dyno.charts;
  const pressUnit = pressureUnitLabel(units.pressure);

  const maxV = Math.max(...pv.map((p) => p.volumeM3));
  const minV = Math.min(...pv.map((p) => p.volumeM3)) * 0.85;
  const maxP = Math.max(...pv.map((p) => p.pressurePa)) * 1.12;

  const xOf = (v: number) => PAD.left + ((v - minV) / Math.max(1e-9, maxV - minV)) * PLOT_W;
  const yOf = (p: number) => PAD.top + PLOT_H - (p / Math.max(1, maxP)) * PLOT_H;

  // Build smooth polytropic compression (1->2) and expansion (4->5) paths for clearer visual shape
  const s1 = pv[0]!;
  const s2 = pv[1]!;
  const s3 = pv[2]!;
  const s4 = pv[3]!;
  const s5 = pv[4]!;

  const curvePts: Array<{ x: number; y: number }> = [];
  const steps = 16;
  // 1 -> 2 compression
  for (let i = 0; i <= steps; i++) {
    const t = i / steps;
    const v = s1.volumeM3 + (s2.volumeM3 - s1.volumeM3) * t;
    const p = s1.pressurePa * Math.pow(s1.volumeM3 / v, 1.33);
    curvePts.push({ x: xOf(v), y: yOf(Math.min(s2.pressurePa, p)) });
  }
  // 2 -> 3 constant volume
  curvePts.push({ x: xOf(s3.volumeM3), y: yOf(s3.pressurePa) });
  // 3 -> 4 constant pressure
  curvePts.push({ x: xOf(s4.volumeM3), y: yOf(s4.pressurePa) });
  // 4 -> 5 expansion
  for (let i = 1; i <= steps; i++) {
    const t = i / steps;
    const v = s4.volumeM3 + (s5.volumeM3 - s4.volumeM3) * t;
    const p = s4.pressurePa * Math.pow(s4.volumeM3 / v, 1.32);
    curvePts.push({ x: xOf(v), y: yOf(Math.max(s5.pressurePa, p)) });
  }
  // 5 -> 1 blowdown
  curvePts.push({ x: xOf(s1.volumeM3), y: yOf(s1.pressurePa) });

  return (
    <div className="chart-stage">
      <div
        style={{
          display: 'flex',
          justifyContent: 'space-between',
          flexWrap: 'wrap',
          gap: 8,
          marginBottom: 6,
          fontSize: 12,
        }}
      >
        <span style={{ color: 'var(--ink-secondary)' }}>
          {c.pvCycleLabel} @ {point.rpm} rpm ({c.pvCycleDisclaimer})
        </span>
        <span className="mono" style={{ color: 'var(--accent-amber)', fontWeight: 700 }}>
          P_max: {formatPressure(point.peakCylinderPressurePa, units.pressure, 0)} · T_peak:{' '}
          {formatTempC(point.peakCombustionTempK)}
        </span>
      </div>

      <svg
        viewBox={`0 0 ${VB_W} ${VB_H}`}
        className="chart-svg"
        role="img"
        aria-label={c.aria.pvDiagram}
      >
        {[0, 0.25, 0.5, 0.75, 1].map((f) => {
          const y = PAD.top + PLOT_H * (1 - f);
          const pa = maxP * f;
          const val = paToDisplayPressure(pa, units.pressure);
          const lbl = units.pressure === 'MPa' ? val.toFixed(1) : Math.round(val).toString();
          return (
            <g key={f}>
              <line
                x1={PAD.left}
                y1={y}
                x2={VB_W - PAD.right}
                y2={y}
                stroke="rgba(148,163,184,0.12)"
                strokeDasharray="3 4"
              />
              <text
                x={PAD.left - 8}
                y={y + 4}
                textAnchor="end"
                fill="#94a3b8"
                fontSize="11"
                fontFamily="var(--font-mono)"
              >
                {lbl}
              </text>
            </g>
          );
        })}

        <text x={10} y={14} fill="#f59e0b" fontSize="11" fontWeight="700">
          {pressUnit}
        </text>
        <text
          x={VB_W - PAD.right}
          y={VB_H - 10}
          textAnchor="end"
          fill="#94a3b8"
          fontSize="11"
          fontFamily="var(--font-mono)"
        >
          {c.cylinderVolume}: {Units.m3ToLiters(s2.volumeM3).toFixed(2)} L (TDC) →{' '}
          {Units.m3ToLiters(s1.volumeM3).toFixed(2)} L (BDC)
        </text>

        <path
          d={buildSvgPath(curvePts)}
          fill="rgba(245, 158, 11, 0.14)"
          stroke="#f59e0b"
          strokeWidth="2.4"
        />
        {[s1, s2, s3, s4, s5].map((st) => (
          <circle
            key={st.label}
            cx={xOf(st.volumeM3)}
            cy={yOf(st.pressurePa)}
            r="4"
            fill="#38bdf8"
            stroke="#07090c"
            strokeWidth="1.5"
          />
        ))}
      </svg>
    </div>
  );
};

/* ============================================================================
 * 6. Multi-Engine Overlay Comparison Chart (with Simultaneous RPM Crosshair)
 * ============================================================================ */
export type ComparisonChartMetric = 'torque' | 'power' | 'bsfc' | 'bte' | 'boost' | 'pcp';

function interpolateMetricAtRpm(
  points: OperatingPointResult[],
  targetRpm: number,
  getVal: (p: OperatingPointResult) => number | null,
): number | null {
  const valid = points
    .map((p) => ({ rpm: p.rpm, v: getVal(p) }))
    .filter((item): item is { rpm: number; v: number } => item.v !== null && Number.isFinite(item.v));
  if (valid.length === 0) return null;
  if (targetRpm < valid[0]!.rpm - 1 || targetRpm > valid[valid.length - 1]!.rpm + 1) {
    return null;
  }
  if (targetRpm <= valid[0]!.rpm) return valid[0]!.v;
  if (targetRpm >= valid[valid.length - 1]!.rpm) return valid[valid.length - 1]!.v;
  for (let i = 1; i < valid.length; i++) {
    const a = valid[i - 1]!;
    const b = valid[i]!;
    if (targetRpm <= b.rpm) {
      const span = Math.max(1e-6, b.rpm - a.rpm);
      const frac = (targetRpm - a.rpm) / span;
      return a.v + (b.v - a.v) * frac;
    }
  }
  return valid[valid.length - 1]!.v;
}

export const ComparisonOverlayChart: React.FC<{
  sweeps: DynoSweepResult[];
  metric: ComparisonChartMetric;
  units: UnitPreferences;
  lang?: 'sv' | 'en';
  dict?: Dict;
}> = ({ sweeps, metric, units, lang = 'sv', dict }) => {
  const [scrubRpm, setScrubRpm] = useState<number | null>(null);

  if (sweeps.length === 0) return null;

  const d = dict ?? getDictionary(lang);
  const pwrUnit = powerUnitLabel(units.power);
  const pressUnit = pressureUnitLabel(units.pressure);

  const allPts = sweeps.flatMap((s) => s.points);
  if (allPts.length === 0) return null;

  const minRpm = Math.min(...allPts.map((p) => p.rpm));
  const maxRpm = Math.max(...allPts.map((p) => p.rpm));
  const rpmSpan = Math.max(100, maxRpm - minRpm);
  const effectiveRpm =
    scrubRpm !== null
      ? Math.min(maxRpm, Math.max(minRpm, scrubRpm))
      : Math.round(minRpm + rpmSpan * 0.55);

  const getVal = (p: OperatingPointResult): number | null => {
    switch (metric) {
      case 'torque':
        return p.torqueNm;
      case 'power':
        return wattsToDisplayPower(p.brakePowerW, units.power);
      case 'bsfc':
        return Units.bsfcKgPerJToGkWh(p.bsfcKgPerJ);
      case 'bte':
        return p.brakeThermalEfficiency * 100;
      case 'boost':
        return paToDisplayPressure(p.boostGaugePa, units.pressure);
      case 'pcp':
        return paToDisplayPressure(p.peakCylinderPressurePa, units.pressure);
    }
  };

  const vals = allPts
    .map(getVal)
    .filter((v): v is number => v !== null && Number.isFinite(v));
  const rawMin = vals.length > 0 ? Math.min(...vals) : 0;
  const rawMax = vals.length > 0 ? Math.max(...vals) : 100;

  let minY = 0;
  let maxY = 100;
  if (metric === 'bsfc') {
    const pad = Math.max(10, (rawMax - rawMin) * 0.16);
    minY = Math.max(40, Math.floor((rawMin - pad) / 10) * 10);
    maxY = Math.max(minY + 40, Math.ceil((rawMax + pad) / 10) * 10);
  } else if (metric === 'bte') {
    minY = Math.max(0, Math.floor((rawMin - 5) / 5) * 5);
    maxY = Math.min(65, Math.max(minY + 15, Math.ceil((rawMax + 5) / 5) * 5));
  } else if (metric === 'boost') {
    minY = 0;
    maxY =
      units.pressure === 'MPa'
        ? Math.max(0.2, Math.ceil(rawMax * 1.15 * 20) / 20)
        : Math.max(1.5, Math.ceil(rawMax * 1.15 * 2) / 2);
  } else if (metric === 'pcp') {
    minY = 0;
    maxY =
      units.pressure === 'MPa'
        ? Math.max(10, Math.ceil((rawMax * 1.12) / 2) * 2)
        : Math.max(100, Math.ceil((rawMax * 1.12) / 20) * 20);
  } else {
    minY = 0;
    maxY = Math.max(100, Math.ceil((rawMax * 1.12) / 50) * 50);
  }

  const xOf = (rpm: number) => PAD.left + ((rpm - minRpm) / rpmSpan) * PLOT_W;
  const yOf = (v: number) =>
    PAD.top +
    PLOT_H -
    ((Math.min(maxY, Math.max(minY, v)) - minY) / Math.max(1e-6, maxY - minY)) * PLOT_H;

  const unitLabel =
    metric === 'torque'
      ? 'Nm'
      : metric === 'power'
        ? pwrUnit
        : metric === 'bsfc'
          ? 'g/kWh'
          : metric === 'bte'
            ? '%'
            : pressUnit;

  const formatYTick = (v: number): string => {
    if (metric === 'boost') return v.toFixed(units.pressure === 'MPa' ? 2 : 1);
    if (metric === 'pcp' && units.pressure === 'MPa') return v.toFixed(1);
    if (metric === 'bte') return `${Math.round(v)}%`;
    return Math.round(v).toString();
  };

  const formatReadout = (v: number | null): string => {
    if (v === null || !Number.isFinite(v)) return '—';
    switch (metric) {
      case 'torque':
        return `${Math.round(v)} Nm`;
      case 'power':
        return `${Math.round(v)} ${pwrUnit}`;
      case 'bsfc':
        return `${v.toFixed(1)} g/kWh`;
      case 'bte':
        return `${v.toFixed(1)}%`;
      case 'boost':
        return `${v.toFixed(2)} ${pressUnit}`;
      case 'pcp':
        return `${v.toFixed(units.pressure === 'MPa' ? 1 : 0)} ${pressUnit}`;
    }
  };

  const handlePointerScrub = (e: React.PointerEvent<SVGSVGElement>) => {
    const frac = getPointerFrac(e);
    setScrubRpm(Math.round(minRpm + frac * rpmSpan));
  };

  const handleKeyDown = (e: React.KeyboardEvent<SVGSVGElement>) => {
    if (e.key !== 'ArrowLeft' && e.key !== 'ArrowRight') return;
    e.preventDefault();
    const step = e.shiftKey ? 100 : 25;
    setScrubRpm(
      Math.min(
        maxRpm,
        Math.max(minRpm, effectiveRpm + (e.key === 'ArrowRight' ? step : -step)),
      ),
    );
  };

  const crossX = xOf(effectiveRpm);
  const scrubbedReadings = sweeps.map((sw, idx) => ({
    engineId: sw.engineId,
    engineName: sw.engineName,
    color: SERIES_COLORS[idx % SERIES_COLORS.length]!,
    value: interpolateMetricAtRpm(sw.points, effectiveRpm, getVal),
  }));

  const metricTitle =
    metric === 'torque'
      ? d.common.metrics.torque
      : metric === 'power'
        ? d.common.metrics.power
        : metric === 'bsfc'
          ? d.common.metrics.bsfc
          : metric === 'bte'
            ? d.common.metrics.thermalEff
            : metric === 'boost'
              ? d.common.metrics.boost
              : d.common.metrics.peakPcp;

  return (
    <div className="chart-stage">
      {/* Simultaneous Multi-Engine Scrubbed Readout Bar */}
      <div
        className="mono"
        style={{
          display: 'flex',
          flexWrap: 'wrap',
          alignItems: 'center',
          gap: '6px 14px',
          marginBottom: 8,
          fontSize: 12,
        }}
      >
        <span style={{ color: 'var(--ink-primary)', fontWeight: 700 }}>
          {Math.round(effectiveRpm)} rpm
        </span>
        {scrubbedReadings.map((r) => (
          <span
            key={r.engineId}
            style={{
              display: 'inline-flex',
              alignItems: 'center',
              gap: 6,
              color: r.color,
              fontWeight: 700,
            }}
          >
            <span
              className="legend-swatch"
              style={{ background: r.color, width: 8, height: 8, borderRadius: '50%' }}
            />
            <span style={{ color: 'var(--ink-secondary)', fontWeight: 500 }}>
              {r.engineName}:
            </span>
            {formatReadout(r.value)}
          </span>
        ))}
      </div>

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
        aria-label={`${d.compare.title} — ${metricTitle}`}
      >
        {[0, 0.25, 0.5, 0.75, 1].map((f) => {
          const y = PAD.top + PLOT_H * (1 - f);
          const vTick = minY + (maxY - minY) * f;
          return (
            <g key={f}>
              <line
                x1={PAD.left}
                y1={y}
                x2={VB_W - PAD.right}
                y2={y}
                stroke="rgba(148,163,184,0.12)"
                strokeDasharray="3 4"
              />
              <text
                x={PAD.left - 8}
                y={y + 4}
                textAnchor="end"
                fill="#94a3b8"
                fontSize="11"
                fontFamily="var(--font-mono)"
              >
                {formatYTick(vTick)}
              </text>
            </g>
          );
        })}

        {[0, 0.25, 0.5, 0.75, 1].map((f) => {
          const rpmTick = Math.round(minRpm + rpmSpan * f);
          return (
            <text
              key={f}
              x={xOf(rpmTick)}
              y={VB_H - 12}
              textAnchor="middle"
              fill="#94a3b8"
              fontSize="11"
              fontFamily="var(--font-mono)"
            >
              {rpmTick}
            </text>
          );
        })}

        <text x={10} y={14} fill="#94a3b8" fontSize="11" fontWeight="700">
          {unitLabel}
        </text>

        {sweeps.map((sw, idx) => {
          const color = SERIES_COLORS[idx % SERIES_COLORS.length]!;
          const coords = sw.points
            .map((p) => ({ rpm: p.rpm, v: getVal(p) }))
            .filter(
              (pt): pt is { rpm: number; v: number } =>
                pt.v !== null && Number.isFinite(pt.v),
            )
            .map((pt) => ({ x: xOf(pt.rpm), y: yOf(pt.v) }));
          return (
            <path
              key={sw.engineId}
              d={buildSvgPath(coords)}
              fill="none"
              stroke={color}
              strokeWidth="2.7"
              strokeLinejoin="round"
            />
          );
        })}

        {/* Vertical Simultaneous Crosshair */}
        <line
          x1={crossX}
          y1={PAD.top}
          x2={crossX}
          y2={PAD.top + PLOT_H}
          stroke="rgba(241,245,249,0.45)"
          strokeWidth="1.2"
        />
        {scrubbedReadings.map((r) =>
          r.value !== null ? (
            <circle
              key={r.engineId}
              cx={crossX}
              cy={yOf(r.value)}
              r="4.8"
              fill={r.color}
              stroke="#07090c"
              strokeWidth="2"
            />
          ) : null,
        )}
      </svg>

      <div className="chart-legend">
        {sweeps.map((sw, idx) => (
          <span key={sw.engineId} className="legend-item">
            <span
              className="legend-swatch"
              style={{ background: SERIES_COLORS[idx % SERIES_COLORS.length] }}
            />
            {sw.engineName}
          </span>
        ))}
      </div>
    </div>
  );
};

/* ============================================================================
 * 7. Dyno Lab Time-Series Chart with Interactive Scrubber
 * ============================================================================ */
export const DynoTimeSeriesChart: React.FC<{
  run: DynoTestRun;
  selectedIndex: number;
  onSelectIndex: (idx: number) => void;
  units: UnitPreferences;
  lang?: 'sv' | 'en';
  dict?: Dict;
}> = ({ run, selectedIndex, onSelectIndex, units, lang = 'sv', dict }) => {
  const samples = run.samples;
  if (samples.length === 0) return null;

  const c = (dict ?? getDictionary(lang)).dyno.charts;
  const pwrUnit = powerUnitLabel(units.power);
  const safeIdx = Math.min(samples.length - 1, Math.max(0, selectedIndex));
  const sel = samples[safeIdx]!;
  const maxTime = Math.max(1, run.durationS);
  const powerVal = (w: number) => wattsToDisplayPower(w, units.power);

  const isBrakingMode = run.mode === 'engine_brake';
  const maxTorque = isBrakingMode
    ? Math.max(
        400,
        Math.ceil(
          (Math.max(...samples.map((s) => Math.abs(s.operatingPoint.torqueNm))) * 1.15) / 200,
        ) * 200,
      )
    : Math.max(500, Math.ceil((run.summary.peakTorqueNm * 1.15) / 250) * 250);
  const maxPower = isBrakingMode
    ? Math.max(
        100,
        Math.ceil(
          (Math.max(...samples.map((s) => Math.abs(powerVal(s.operatingPoint.brakePowerW)))) *
            1.15) /
            50,
        ) * 50,
      )
    : Math.max(100, Math.ceil((powerVal(run.summary.peakPowerW) * 1.15) / 50) * 50);

  const displayTorque = (nm: number) => (isBrakingMode ? Math.abs(nm) : Math.max(0, nm));
  const displayPower = (w: number) =>
    isBrakingMode ? Math.abs(powerVal(w)) : Math.max(0, powerVal(w));

  const xOf = (t: number) => PAD.left + (t / maxTime) * PLOT_W;
  const yTorque = (nm: number) => PAD.top + PLOT_H - (displayTorque(nm) / maxTorque) * PLOT_H;
  const yPower = (w: number) => PAD.top + PLOT_H - (displayPower(w) / maxPower) * PLOT_H;

  const selX = xOf(sel.timeS);

  return (
    <div className="chart-stage">
      <svg
        viewBox={`0 0 ${VB_W} ${VB_H}`}
        className="chart-svg"
        style={{ touchAction: 'none' }}
        tabIndex={0}
        onKeyDown={(e) => handleKeyIndexScrub(e, safeIdx, samples.length, onSelectIndex)}
        onPointerDown={(e) => {
          e.currentTarget.setPointerCapture?.(e.pointerId);
          onSelectIndex(getPointerIndex(e, samples.length));
        }}
        onPointerMove={(e) => {
          if (
            e.buttons > 0 ||
            e.pointerType === 'mouse' ||
            e.pointerType === 'touch' ||
            e.pointerType === 'pen'
          ) {
            onSelectIndex(getPointerIndex(e, samples.length));
          }
        }}
        role="img"
        aria-label={c.aria.timeSeries}
      >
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
                strokeDasharray="3 4"
              />
              <text
                x={PAD.left - 8}
                y={y + 4}
                textAnchor="end"
                fill="#f59e0b"
                fontSize="11"
                fontFamily="var(--font-mono)"
              >
                {isBrakingMode && f > 0 ? '-' : ''}
                {Math.round(maxTorque * f)}
              </text>
              <text
                x={VB_W - PAD.right + 8}
                y={y + 4}
                textAnchor="start"
                fill="#38bdf8"
                fontSize="11"
                fontFamily="var(--font-mono)"
              >
                {isBrakingMode && f > 0 ? '-' : ''}
                {Math.round(maxPower * f)}
              </text>
            </g>
          );
        })}

        {[0, 0.25, 0.5, 0.75, 1].map((f) => {
          const tTick = maxTime * f;
          return (
            <text
              key={f}
              x={xOf(tTick)}
              y={VB_H - 12}
              textAnchor="middle"
              fill="#94a3b8"
              fontSize="11"
              fontFamily="var(--font-mono)"
            >
              {tTick.toFixed(1)}s
            </text>
          );
        })}

        <text x={14} y={14} fill="#f59e0b" fontSize="11" fontWeight="700">
          Nm
        </text>
        <text x={VB_W - 14} y={14} textAnchor="end" fill="#38bdf8" fontSize="11" fontWeight="700">
          {pwrUnit}
        </text>

        <path
          d={buildSvgPath(
            samples.map((s) => ({ x: xOf(s.timeS), y: yTorque(s.operatingPoint.torqueNm) })),
          )}
          fill="none"
          stroke="#f59e0b"
          strokeWidth="2.6"
        />
        <path
          d={buildSvgPath(
            samples.map((s) => ({ x: xOf(s.timeS), y: yPower(s.operatingPoint.brakePowerW) })),
          )}
          fill="none"
          stroke="#38bdf8"
          strokeWidth="2.6"
        />

        <line
          x1={selX}
          y1={PAD.top}
          x2={selX}
          y2={PAD.top + PLOT_H}
          stroke="#f1f5f9"
          strokeWidth="1.5"
          strokeOpacity="0.6"
        />
        <circle
          cx={selX}
          cy={yTorque(sel.operatingPoint.torqueNm)}
          r="5"
          fill="#f59e0b"
          stroke="#07090c"
          strokeWidth="2"
        />
        <circle
          cx={selX}
          cy={yPower(sel.operatingPoint.brakePowerW)}
          r="5"
          fill="#38bdf8"
          stroke="#07090c"
          strokeWidth="2"
        />
      </svg>

      <div className="chart-legend">
        <span className="legend-item">
          <span className="legend-swatch" style={{ background: '#f59e0b' }} />
          {isBrakingMode ? c.retardingTorqueLegend : c.torqueLegend}
        </span>
        <span className="legend-item">
          <span className="legend-swatch" style={{ background: '#38bdf8' }} />
          {isBrakingMode ? c.retardingPowerLegend : c.powerLegend} ({pwrUnit})
        </span>
        <span className="mono" style={{ marginLeft: 'auto', color: 'var(--ink-primary)' }}>
          t = {sel.timeS.toFixed(2)} s · {sel.rpm.toFixed(0)} rpm · {c.throttleShort}{' '}
          {(sel.throttle * 100).toFixed(0)}%
        </span>
      </div>
    </div>
  );
};

/* ============================================================================
 * 8. Dyno Lab Boost Pressure & Dynamic Turbo Shaft Speed (Turbo Lag Chart)
 * ============================================================================ */
export const DynoBoostTurboChart: React.FC<{
  run: DynoTestRun;
  selectedIndex: number;
  onSelectIndex: (idx: number) => void;
  units?: UnitPreferences;
  lang?: 'sv' | 'en';
  dict?: Dict;
}> = ({
  run,
  selectedIndex,
  onSelectIndex,
  units = DEFAULT_UNIT_PREFERENCES,
  lang = 'sv',
  dict,
}) => {
  const samples = run.samples;
  if (samples.length === 0) return null;

  const c = (dict ?? getDictionary(lang)).dyno.charts;
  const pressUnit = pressureUnitLabel(units.pressure);
  const safeIdx = Math.min(samples.length - 1, Math.max(0, selectedIndex));
  const sel = samples[safeIdx]!;
  const maxTime = Math.max(1, run.durationS);

  const rawMaxBoost = Math.max(
    ...samples.map((s) => paToDisplayPressure(s.operatingPoint.boostGaugePa, units.pressure)),
  );
  const maxBoostDisplay =
    units.pressure === 'MPa'
      ? Math.max(0.15, Math.ceil(rawMaxBoost * 1.15 * 20) / 20)
      : Math.max(1.5, Math.ceil(rawMaxBoost * 1.15 * 2) / 2);

  const maxTurboKrpm = Math.max(
    40,
    Math.ceil(((Math.max(run.summary.maxTurboSpeedRpm, 10_000) / 1000) * 1.15) / 10) * 10,
  );

  const xOf = (t: number) => PAD.left + (t / maxTime) * PLOT_W;
  const yBoost = (pa: number) =>
    PAD.top +
    PLOT_H -
    (Math.max(0, paToDisplayPressure(pa, units.pressure)) / maxBoostDisplay) * PLOT_H;
  const yTurbo = (krpm: number) => PAD.top + PLOT_H - (Math.max(0, krpm) / maxTurboKrpm) * PLOT_H;
  const selX = xOf(sel.timeS);

  return (
    <div className="chart-stage">
      <svg
        viewBox={`0 0 ${VB_W} ${VB_H}`}
        className="chart-svg"
        style={{ touchAction: 'none' }}
        tabIndex={0}
        onKeyDown={(e) => handleKeyIndexScrub(e, safeIdx, samples.length, onSelectIndex)}
        onPointerDown={(e) => {
          e.currentTarget.setPointerCapture?.(e.pointerId);
          onSelectIndex(getPointerIndex(e, samples.length));
        }}
        onPointerMove={(e) => {
          if (
            e.buttons > 0 ||
            e.pointerType === 'mouse' ||
            e.pointerType === 'touch' ||
            e.pointerType === 'pen'
          ) {
            onSelectIndex(getPointerIndex(e, samples.length));
          }
        }}
        role="img"
        aria-label={c.aria.boostTurbo}
      >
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
                strokeDasharray="3 4"
              />
              <text
                x={PAD.left - 8}
                y={y + 4}
                textAnchor="end"
                fill="#10b981"
                fontSize="11"
                fontFamily="var(--font-mono)"
              >
                {(maxBoostDisplay * f).toFixed(units.pressure === 'MPa' ? 2 : 1)}
              </text>
              <text
                x={VB_W - PAD.right + 8}
                y={y + 4}
                textAnchor="start"
                fill="#f59e0b"
                fontSize="11"
                fontFamily="var(--font-mono)"
              >
                {Math.round(maxTurboKrpm * f)}k
              </text>
            </g>
          );
        })}

        {[0, 0.25, 0.5, 0.75, 1].map((f) => {
          const tTick = maxTime * f;
          return (
            <text
              key={f}
              x={xOf(tTick)}
              y={VB_H - 12}
              textAnchor="middle"
              fill="#94a3b8"
              fontSize="11"
              fontFamily="var(--font-mono)"
            >
              {tTick.toFixed(1)}s
            </text>
          );
        })}

        <text x={14} y={14} fill="#10b981" fontSize="11" fontWeight="700">
          {pressUnit}
        </text>
        <text x={VB_W - 14} y={14} textAnchor="end" fill="#f59e0b" fontSize="11" fontWeight="700">
          {c.turboRpmAxis}
        </text>

        <path
          d={buildSvgPath(
            samples.map((s) => ({ x: xOf(s.timeS), y: yBoost(s.operatingPoint.boostGaugePa) })),
          )}
          fill="none"
          stroke="#10b981"
          strokeWidth="2.6"
        />
        <path
          d={buildSvgPath(
            samples.map((s) => ({ x: xOf(s.timeS), y: yTurbo(s.turboSpeedRpm / 1000) })),
          )}
          fill="none"
          stroke="#f59e0b"
          strokeWidth="2.4"
          strokeDasharray="6 3"
        />

        <line
          x1={selX}
          y1={PAD.top}
          x2={selX}
          y2={PAD.top + PLOT_H}
          stroke="#f1f5f9"
          strokeWidth="1.5"
          strokeOpacity="0.6"
        />
        <circle
          cx={selX}
          cy={yBoost(sel.operatingPoint.boostGaugePa)}
          r="5"
          fill="#10b981"
          stroke="#07090c"
          strokeWidth="2"
        />
        <circle
          cx={selX}
          cy={yTurbo(sel.turboSpeedRpm / 1000)}
          r="5"
          fill="#f59e0b"
          stroke="#07090c"
          strokeWidth="2"
        />
      </svg>

      <div className="chart-legend">
        <span className="legend-item">
          <span className="legend-swatch" style={{ background: '#10b981' }} />
          {c.boostLabel}: {formatPressure(sel.operatingPoint.boostGaugePa, units.pressure, 2)}
        </span>
        <span className="legend-item">
          <span className="legend-swatch" style={{ background: '#f59e0b' }} />
          {c.turboLabel}: {(sel.turboSpeedRpm / 1000).toFixed(1)}k rpm
        </span>
        {run.summary.boostRiseTime10To90S !== null && (
          <span
            className="mono"
            style={{ marginLeft: 'auto', color: 'var(--accent-cyan)', fontWeight: 700 }}
          >
            t(10→90%): {run.summary.boostRiseTime10To90S.toFixed(2)} s
          </span>
        )}
      </div>
    </div>
  );
};

/* ============================================================================
 * 9. Dyno Lab 8-Node Thermal History Over Time
 * ============================================================================ */
export const DynoThermalNodesChart: React.FC<{
  run: DynoTestRun;
  selectedIndex: number;
  onSelectIndex: (idx: number) => void;
  lang?: 'sv' | 'en';
  dict?: Dict;
}> = ({ run, selectedIndex, onSelectIndex, lang = 'sv', dict }) => {
  const samples = run.samples;
  if (samples.length === 0) return null;

  const c = (dict ?? getDictionary(lang)).dyno.charts;
  const safeIdx = Math.min(samples.length - 1, Math.max(0, selectedIndex));
  const sel = samples[safeIdx]!;
  const maxTime = Math.max(1, run.durationS);

  const series = [
    { key: 'exhaustSystemTempK' as const, label: c.thermalNodes.egt, color: '#ef4444' },
    { key: 'turboHousingTempK' as const, label: c.thermalNodes.turbo, color: '#f97316' },
    { key: 'pistonTempK' as const, label: c.thermalNodes.piston, color: '#f59e0b' },
    { key: 'headTempK' as const, label: c.thermalNodes.head, color: '#eab308' },
    { key: 'oilTempK' as const, label: c.thermalNodes.oil, color: '#10b981' },
    { key: 'coolantTempK' as const, label: c.thermalNodes.coolant, color: '#38bdf8' },
    { key: 'chargeAirTempK' as const, label: c.thermalNodes.charge, color: '#94a3b8' },
  ];

  const allTempsC = samples.flatMap((s) =>
    series.map((ser) => Units.kelvinToCelsius(s.thermal[ser.key])),
  );
  const minTempC = Math.floor(Math.min(-20, ...allTempsC) / 25) * 25;
  const maxTempC = Math.max(150, Math.ceil(Math.max(...allTempsC) / 100) * 100);
  const spanC = Math.max(50, maxTempC - minTempC);

  const xOf = (t: number) => PAD.left + (t / maxTime) * PLOT_W;
  const yOf = (tempC: number) => PAD.top + PLOT_H - ((tempC - minTempC) / spanC) * PLOT_H;
  const selX = xOf(sel.timeS);

  return (
    <div className="chart-stage">
      <svg
        viewBox={`0 0 ${VB_W} ${VB_H}`}
        className="chart-svg"
        style={{ touchAction: 'none' }}
        tabIndex={0}
        onKeyDown={(e) => handleKeyIndexScrub(e, safeIdx, samples.length, onSelectIndex)}
        onPointerDown={(e) => {
          e.currentTarget.setPointerCapture?.(e.pointerId);
          onSelectIndex(getPointerIndex(e, samples.length));
        }}
        onPointerMove={(e) => {
          if (
            e.buttons > 0 ||
            e.pointerType === 'mouse' ||
            e.pointerType === 'touch' ||
            e.pointerType === 'pen'
          ) {
            onSelectIndex(getPointerIndex(e, samples.length));
          }
        }}
        role="img"
        aria-label={c.aria.thermalHistory}
      >
        {[0, 0.25, 0.5, 0.75, 1].map((f) => {
          const val = minTempC + spanC * f;
          const y = yOf(val);
          return (
            <g key={f}>
              <line
                x1={PAD.left}
                y1={y}
                x2={VB_W - PAD.right}
                y2={y}
                stroke="rgba(148,163,184,0.12)"
                strokeDasharray="3 4"
              />
              <text
                x={PAD.left - 8}
                y={y + 4}
                textAnchor="end"
                fill="#94a3b8"
                fontSize="11"
                fontFamily="var(--font-mono)"
              >
                {Math.round(val)}°
              </text>
            </g>
          );
        })}

        {[0, 0.25, 0.5, 0.75, 1].map((f) => {
          const tTick = maxTime * f;
          return (
            <text
              key={f}
              x={xOf(tTick)}
              y={VB_H - 12}
              textAnchor="middle"
              fill="#94a3b8"
              fontSize="11"
              fontFamily="var(--font-mono)"
            >
              {tTick.toFixed(1)}s
            </text>
          );
        })}

        <text x={14} y={14} fill="#94a3b8" fontSize="11" fontWeight="700">
          °C
        </text>

        {series.map((ser) => (
          <path
            key={ser.key}
            d={buildSvgPath(
              samples.map((s) => ({
                x: xOf(s.timeS),
                y: yOf(Units.kelvinToCelsius(s.thermal[ser.key])),
              })),
            )}
            fill="none"
            stroke={ser.color}
            strokeWidth="2.1"
          />
        ))}

        <line
          x1={selX}
          y1={PAD.top}
          x2={selX}
          y2={PAD.top + PLOT_H}
          stroke="#f1f5f9"
          strokeWidth="1.5"
          strokeOpacity="0.6"
        />
        {series.map((ser) => (
          <circle
            key={ser.key}
            cx={selX}
            cy={yOf(Units.kelvinToCelsius(sel.thermal[ser.key]))}
            r="3.8"
            fill={ser.color}
            stroke="#07090c"
            strokeWidth="1.4"
          />
        ))}
      </svg>

      <div className="chart-legend" style={{ flexWrap: 'wrap', gap: '6px 14px' }}>
        {series.map((ser) => (
          <span key={ser.key} className="legend-item mono" style={{ fontSize: 11.5 }}>
            <span className="legend-swatch" style={{ background: ser.color }} />
            {ser.label}: {formatTempC(sel.thermal[ser.key])}
          </span>
        ))}
      </div>
    </div>
  );
};

export { WiebeCycleChart } from './WiebeCharts';
