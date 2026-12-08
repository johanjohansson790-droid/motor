import React, { useState } from 'react';
import { getDictionary, type Dict } from '../../i18n';
import type { BsfcContourCell, BsfcContourMap } from '../../sim/types';
import {
  DEFAULT_UNIT_PREFERENCES,
  formatBsfc,
  formatPressure,
  paToDisplayPressure,
  pressureUnitLabel,
  Units,
  type UnitPreferences,
} from '../../utils/units';
import { buildSvgPath } from './chartUtils';

const VB_W = 680;
const VB_H = 310;
const PAD = { top: 26, right: 24, bottom: 42, left: 56 };
const PLOT_W = VB_W - PAD.left - PAD.right;
const PLOT_H = VB_H - PAD.top - PAD.bottom;

/**
 * Maps BSFC relative to map minimum (ratio = bsfc / minBsfc) into a high-contrast
 * industrial OLED thermal-efficiency ramp calibrated for crisp #f8fafc text legibility.
 */
function bsfcColor(bsfcKgPerJ: number, minBsfcKgPerJ: number): string {
  const ratio = bsfcKgPerJ / Math.max(1e-9, minBsfcKgPerJ);
  if (ratio <= 1.03) return '#047857'; // Deep emerald sweet spot
  if (ratio <= 1.07) return '#059669'; // Emerald
  if (ratio <= 1.12) return '#0d9488'; // Industrial teal
  if (ratio <= 1.19) return '#0284c7'; // Sky cyan
  if (ratio <= 1.28) return '#b45309'; // Industrial amber
  if (ratio <= 1.42) return '#c2410c'; // Deep orange
  return '#b91c1c'; // High specific fuel consumption (light load)
}

export const BsfcContourChart: React.FC<{
  map: BsfcContourMap | null;
  loading?: boolean;
  loadingLabel?: string;
  lang?: 'sv' | 'en';
  dict?: Dict;
  units?: UnitPreferences;
}> = ({
  map,
  loading,
  loadingLabel,
  lang = 'sv',
  dict,
  units = DEFAULT_UNIT_PREFERENCES,
}) => {
  const [selectedCoords, setSelectedCoords] = useState<{ ri: number; ci: number } | null>(null);

  const d = dict ?? getDictionary(lang);
  const bc = d.charts.bsfc;

  if (loading || !map) {
    return (
      <div className="chart-stage" style={{ padding: 28, textAlign: 'center' }}>
        <span className="mono" style={{ color: 'var(--ink-secondary)', fontSize: 13 }}>
          {loadingLabel ?? d.designer.bsfcLoading}
        </span>
      </div>
    );
  }

  const nCols = map.rpmAxis.length;
  const nRows = map.bmepAxisPa.length;
  const minRpm = map.rpmAxis[0] ?? 600;
  const maxRpm = map.rpmAxis[nCols - 1] ?? 2400;
  const maxBmepPa = map.bmepAxisPa[nRows - 1] ?? 25e5;
  const maxBmepDisplay = paToDisplayPressure(maxBmepPa, units.pressure);
  const pressUnit = pressureUnitLabel(units.pressure);
  const cellW = PLOT_W / Math.max(1, nCols);
  const cellH = PLOT_H / Math.max(1, nRows);

  const xOfRpm = (rpm: number) =>
    PAD.left + ((rpm - minRpm) / Math.max(1, maxRpm - minRpm)) * PLOT_W;
  const yOfBmepPa = (pa: number) =>
    PAD.top +
    PLOT_H -
    (Math.min(maxBmepPa, Math.max(0, pa)) / Math.max(1, maxBmepPa)) * PLOT_H;

  const wotPath = buildSvgPath(
    map.wotBmepPa.map((bmepPa, i) => ({
      x: xOfRpm(map.rpmAxis[i] ?? minRpm),
      y: yOfBmepPa(bmepPa),
    })),
  );

  const resolveValidCell = (riRaw: number, ciRaw: number): { ri: number; ci: number } | null => {
    if (nCols === 0 || nRows === 0) return null;
    const ci = Math.min(nCols - 1, Math.max(0, ciRaw));
    const riClamped = Math.min(nRows - 1, Math.max(0, riRaw));
    const direct = map.grid[riClamped]?.[ci];
    if (direct && direct.bsfcKgPerJ !== null) {
      return { ri: riClamped, ci };
    }
    // If above WOT ceiling, snap downward to highest valid operating cell in this RPM column
    for (let r = riClamped - 1; r >= 0; r--) {
      if (map.grid[r]?.[ci]?.bsfcKgPerJ !== null) {
        return { ri: r, ci };
      }
    }
    // Fallback upward search
    for (let r = riClamped + 1; r < nRows; r++) {
      if (map.grid[r]?.[ci]?.bsfcKgPerJ !== null) {
        return { ri: r, ci };
      }
    }
    return null;
  };

  const scrubAtPointer = (e: React.PointerEvent<SVGSVGElement>) => {
    const rect = e.currentTarget.getBoundingClientRect();
    const sx = ((e.clientX - rect.left) / Math.max(1, rect.width)) * VB_W;
    const sy = ((e.clientY - rect.top) / Math.max(1, rect.height)) * VB_H;
    const ci = Math.floor((sx - PAD.left) / Math.max(1e-6, cellW));
    const ri = nRows - 1 - Math.floor((sy - PAD.top) / Math.max(1e-6, cellH));
    const resolved = resolveValidCell(ri, ci);
    if (resolved) setSelectedCoords(resolved);
  };

  const handleKeyDown = (e: React.KeyboardEvent<SVGSVGElement>) => {
    if (
      e.key !== 'ArrowLeft' &&
      e.key !== 'ArrowRight' &&
      e.key !== 'ArrowUp' &&
      e.key !== 'ArrowDown'
    ) {
      return;
    }
    e.preventDefault();
    const base = selectedCoords ?? { ri: Math.floor(nRows / 2), ci: Math.floor(nCols / 2) };
    const nextCi =
      e.key === 'ArrowLeft' ? base.ci - 1 : e.key === 'ArrowRight' ? base.ci + 1 : base.ci;
    const nextRi =
      e.key === 'ArrowDown' ? base.ri - 1 : e.key === 'ArrowUp' ? base.ri + 1 : base.ri;
    const resolved = resolveValidCell(nextRi, nextCi);
    if (resolved) setSelectedCoords(resolved);
  };

  const inspect: BsfcContourCell | null =
    selectedCoords !== null ? (map.grid[selectedCoords.ri]?.[selectedCoords.ci] ?? null) : null;

  return (
    <div className="chart-stage">
      {/* Telemetry Header */}
      <div
        style={{
          display: 'flex',
          flexWrap: 'wrap',
          justifyContent: 'space-between',
          gap: 10,
          marginBottom: 8,
          fontSize: 12,
        }}
        className="mono"
      >
        <div style={{ display: 'flex', flexWrap: 'wrap', gap: 12 }}>
          <span style={{ color: 'var(--accent-emerald)', fontWeight: 700 }}>
            ★ {bc.minBsfc}: {formatBsfc(map.minBsfc.bsfcKgPerJ)} @ {Math.round(map.minBsfc.rpm)} rpm
            · {formatPressure(map.minBsfc.bmepPa, units.pressure, 1)}
          </span>
          {inspect && inspect.bsfcKgPerJ !== null ? (
            <span style={{ color: 'var(--accent-amber)', fontWeight: 700 }}>
              {bc.cellLabel}: {Math.round(inspect.rpm)} rpm ·{' '}
              {formatPressure(inspect.bmepPa, units.pressure, 1)} →{' '}
              {formatBsfc(inspect.bsfcKgPerJ)} ({(inspect.brakeThermalEfficiency * 100).toFixed(1)}%
              BTE)
            </span>
          ) : (
            <span style={{ color: 'var(--ink-muted)' }}>{bc.tapCellHint}</span>
          )}
        </div>
        {/* Compact color legend */}
        <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
          <span style={{ color: '#34d399' }}>{bc.lowLabel}</span>
          <span
            style={{
              display: 'inline-block',
              width: 72,
              height: 8,
              borderRadius: 4,
              background:
                'linear-gradient(90deg, #047857 0%, #0d9488 28%, #0284c7 52%, #b45309 74%, #b91c1c 100%)',
            }}
          />
          <span style={{ color: '#f87171' }}>{bc.highLabel}</span>
        </div>
      </div>

      <svg
        viewBox={`0 0 ${VB_W} ${VB_H}`}
        className="chart-svg"
        style={{ touchAction: 'none', cursor: 'crosshair' }}
        tabIndex={0}
        onKeyDown={handleKeyDown}
        onPointerDown={(e) => {
          e.currentTarget.setPointerCapture?.(e.pointerId);
          scrubAtPointer(e);
        }}
        onPointerMove={(e) => {
          if (e.buttons > 0 || e.pointerType === 'touch' || e.pointerType === 'pen') {
            scrubAtPointer(e);
          }
        }}
        role="img"
        aria-label={bc.ariaLabel}
      >
        {/* Heatmap cells */}
        {map.grid.map((row, ri) =>
          row.map((cell, ci) => {
            if (cell.bsfcKgPerJ === null) return null;
            const x = PAD.left + ci * cellW;
            // Row 0 is lowest BMEP (bottom), Row nRows-1 is highest BMEP (top)
            const y = PAD.top + (nRows - 1 - ri) * cellH;
            const isSel = selectedCoords?.ri === ri && selectedCoords?.ci === ci;
            const gkwhVal = Units.bsfcKgPerJToGkWh(cell.bsfcKgPerJ);
            const gkwh = gkwhVal !== null ? Math.round(gkwhVal) : 0;

            return (
              <g key={`${ri}-${ci}`}>
                <rect
                  x={x + 0.5}
                  y={y + 0.5}
                  width={Math.max(1, cellW - 1)}
                  height={Math.max(1, cellH - 1)}
                  rx={2}
                  fill={bsfcColor(cell.bsfcKgPerJ, map.minBsfc.bsfcKgPerJ)}
                  fillOpacity={isSel ? 1 : 0.88}
                  stroke={isSel ? '#f8fafc' : 'rgba(7,9,12,0.5)'}
                  strokeWidth={isSel ? 2.0 : 0.6}
                />
                {ci % 2 === 0 && ri % 2 === 0 && (
                  <text
                    x={x + cellW / 2}
                    y={y + cellH / 2 + 3.2}
                    textAnchor="middle"
                    fill="#f8fafc"
                    fontSize="9.5"
                    fontWeight="700"
                    fontFamily="var(--font-mono)"
                    stroke="rgba(7,9,12,0.62)"
                    strokeWidth="2"
                    paintOrder="stroke"
                    pointerEvents="none"
                  >
                    {gkwh}
                  </text>
                )}
              </g>
            );
          }),
        )}

        {/* WOT BMEP ceiling curve */}
        <path
          d={wotPath}
          fill="none"
          stroke="#f8fafc"
          strokeWidth="2.4"
          strokeLinejoin="round"
          pointerEvents="none"
        />

        {/* Sweet-spot star indicator */}
        <g
          transform={`translate(${xOfRpm(map.minBsfc.rpm).toFixed(1)}, ${yOfBmepPa(
            map.minBsfc.bmepPa,
          ).toFixed(1)})`}
          pointerEvents="none"
        >
          <circle r={7} fill="#07090c" stroke="#f59e0b" strokeWidth="2.2" />
          <circle r={2.5} fill="#f59e0b" />
        </g>

        {/* Active scrubbed crosshair highlight */}
        {selectedCoords && inspect && inspect.bsfcKgPerJ !== null && (
          <g pointerEvents="none">
            <line
              x1={PAD.left + (selectedCoords.ci + 0.5) * cellW}
              y1={PAD.top}
              x2={PAD.left + (selectedCoords.ci + 0.5) * cellW}
              y2={PAD.top + PLOT_H}
              stroke="rgba(248,250,252,0.35)"
              strokeDasharray="3 3"
            />
            <line
              x1={PAD.left}
              y1={PAD.top + (nRows - 1 - selectedCoords.ri + 0.5) * cellH}
              x2={VB_W - PAD.right}
              y2={PAD.top + (nRows - 1 - selectedCoords.ri + 0.5) * cellH}
              stroke="rgba(248,250,252,0.35)"
              strokeDasharray="3 3"
            />
          </g>
        )}

        {/* Y Axis (BMEP bar / MPa) */}
        {[0, 0.25, 0.5, 0.75, 1.0].map((f) => {
          const paVal = maxBmepPa * f;
          const displayVal = maxBmepDisplay * f;
          const y = yOfBmepPa(paVal);
          return (
            <text
              key={f}
              x={PAD.left - 8}
              y={y + 4}
              textAnchor="end"
              fill="var(--ink-secondary)"
              fontSize="11"
              fontFamily="var(--font-mono)"
            >
              {units.pressure === 'MPa' ? displayVal.toFixed(1) : displayVal.toFixed(0)}
            </text>
          );
        })}

        {/* X Axis (RPM) */}
        {[0, 0.25, 0.5, 0.75, 1.0].map((f) => {
          const rpm = minRpm + (maxRpm - minRpm) * f;
          const x = xOfRpm(rpm);
          return (
            <text
              key={f}
              x={x}
              y={VB_H - 18}
              textAnchor="middle"
              fill="var(--ink-secondary)"
              fontSize="11"
              fontFamily="var(--font-mono)"
            >
              {Math.round(rpm)}
            </text>
          );
        })}

        <text
          x={PAD.left + PLOT_W / 2}
          y={VB_H - 4}
          textAnchor="middle"
          fill="var(--ink-muted)"
          fontSize="11"
          fontFamily="var(--font-mono)"
        >
          {bc.rpmAxisLabel} — {bc.wotCeiling}
        </text>
        <text
          x={14}
          y={PAD.top + PLOT_H / 2}
          textAnchor="middle"
          fill="var(--ink-muted)"
          fontSize="11"
          fontFamily="var(--font-mono)"
          transform={`rotate(-90, 14, ${PAD.top + PLOT_H / 2})`}
        >
          {bc.bmepLabel} ({pressUnit})
        </text>

        <rect
          x={PAD.left}
          y={PAD.top}
          width={PLOT_W}
          height={PLOT_H}
          fill="none"
          stroke="rgba(226, 232, 240, 0.16)"
          pointerEvents="none"
        />
      </svg>
    </div>
  );
};
