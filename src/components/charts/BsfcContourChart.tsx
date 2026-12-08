import React, { useState } from 'react';
import type { BsfcContourCell, BsfcContourMap } from '../../sim/types';

const VB_W = 680;
const VB_H = 310;
const PAD = { top: 26, right: 24, bottom: 42, left: 56 };
const PLOT_W = VB_W - PAD.left - PAD.right;
const PLOT_H = VB_H - PAD.top - PAD.bottom;

/** Maps BSFC relative to map minimum (ratio = bsfc / minBsfc) into an OLED thermal-efficiency color ramp. */
function bsfcColor(bsfcKgPerJ: number, minBsfcKgPerJ: number): string {
  const ratio = bsfcKgPerJ / Math.max(1e-9, minBsfcKgPerJ);
  if (ratio <= 1.03) return '#059669'; // Deep emerald sweet spot
  if (ratio <= 1.07) return '#10b981'; // Emerald
  if (ratio <= 1.12) return '#14b8a6'; // Teal
  if (ratio <= 1.19) return '#0ea5e9'; // Sky cyan
  if (ratio <= 1.28) return '#eab308'; // Gold
  if (ratio <= 1.42) return '#f97316'; // Orange
  return '#dc2626'; // High specific fuel consumption (light load)
}

export const BsfcContourChart: React.FC<{
  map: BsfcContourMap | null;
  loading?: boolean;
  loadingLabel?: string;
}> = ({ map, loading, loadingLabel }) => {
  const [selectedCell, setSelectedCell] = useState<BsfcContourCell | null>(null);

  if (loading || !map) {
    return (
      <div className="chart-stage" style={{ padding: 28, textAlign: 'center' }}>
        <span className="mono" style={{ color: 'var(--ink-secondary)', fontSize: 13 }}>
          {loadingLabel ?? 'Computing 2D BSFC map...'}
        </span>
      </div>
    );
  }

  const nCols = map.rpmAxis.length;
  const nRows = map.bmepAxisPa.length;
  const minRpm = map.rpmAxis[0] ?? 600;
  const maxRpm = map.rpmAxis[nCols - 1] ?? 2400;
  const maxBmepBar = (map.bmepAxisPa[nRows - 1] ?? 25e5) / 1e5;
  const cellW = PLOT_W / Math.max(1, nCols);
  const cellH = PLOT_H / Math.max(1, nRows);

  const xOfRpm = (rpm: number) =>
    PAD.left + ((rpm - minRpm) / Math.max(1, maxRpm - minRpm)) * PLOT_W;
  const yOfBmepBar = (bar: number) =>
    PAD.top + PLOT_H - (Math.min(maxBmepBar, Math.max(0, bar)) / Math.max(1, maxBmepBar)) * PLOT_H;

  const wotPath = map.wotBmepPa
    .map(
      (bmepPa, i) =>
        `${i === 0 ? 'M' : 'L'}${xOfRpm(map.rpmAxis[i] ?? minRpm).toFixed(1)},${yOfBmepBar(bmepPa / 1e5).toFixed(1)}`,
    )
    .join(' ');

  const minBsfcGkWh = map.minBsfc.bsfcKgPerJ * 3.6e9;
  const inspect = selectedCell;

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
            ★ Min BSFC: {minBsfcGkWh.toFixed(1)} g/kWh @ {Math.round(map.minBsfc.rpm)} rpm ·{' '}
            {(map.minBsfc.bmepPa / 1e5).toFixed(1)} bar
          </span>
          {inspect && inspect.bsfcKgPerJ !== null && (
            <span style={{ color: 'var(--accent-amber)', fontWeight: 700 }}>
              Cell: {Math.round(inspect.rpm)} rpm · {(inspect.bmepPa / 1e5).toFixed(1)} bar →{' '}
              {(inspect.bsfcKgPerJ * 3.6e9).toFixed(1)} g/kWh ({(inspect.brakeThermalEfficiency * 100).toFixed(1)}% BTE)
            </span>
          )}
        </div>
        {/* Compact color legend */}
        <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
          <span style={{ color: '#34d399' }}>Low</span>
          <span
            style={{
              display: 'inline-block',
              width: 72,
              height: 8,
              borderRadius: 4,
              background:
                'linear-gradient(90deg, #059669 0%, #14b8a6 28%, #0ea5e9 52%, #eab308 74%, #dc2626 100%)',
            }}
          />
          <span style={{ color: '#f87171' }}>High g/kWh</span>
        </div>
      </div>

      <svg
        viewBox={`0 0 ${VB_W} ${VB_H}`}
        className="chart-svg"
        role="img"
        aria-label="2D BSFC Contour Map"
      >
        {/* Heatmap cells */}
        {map.grid.map((row, ri) =>
          row.map((cell, ci) => {
            if (cell.bsfcKgPerJ === null) return null;
            const x = PAD.left + ci * cellW;
            // Row 0 is lowest BMEP (bottom), Row nRows-1 is highest BMEP (top)
            const y = PAD.top + (nRows - 1 - ri) * cellH;
            const isSel =
              selectedCell &&
              selectedCell.rpm === cell.rpm &&
              selectedCell.bmepPa === cell.bmepPa;
            const gkwh = Math.round(cell.bsfcKgPerJ * 3.6e9);

            return (
              <g
                key={`${ri}-${ci}`}
                onClick={() => setSelectedCell(cell)}
                style={{ cursor: 'pointer' }}
              >
                <rect
                  x={x + 0.5}
                  y={y + 0.5}
                  width={Math.max(1, cellW - 1)}
                  height={Math.max(1, cellH - 1)}
                  rx={2}
                  fill={bsfcColor(cell.bsfcKgPerJ, map.minBsfc.bsfcKgPerJ)}
                  fillOpacity={isSel ? 1 : 0.82}
                  stroke={isSel ? '#ffffff' : 'rgba(7,9,12,0.45)'}
                  strokeWidth={isSel ? 1.8 : 0.6}
                />
                {ci % 2 === 0 && ri % 2 === 0 && (
                  <text
                    x={x + cellW / 2}
                    y={y + cellH / 2 + 3}
                    textAnchor="middle"
                    fill="#07090c"
                    fontSize="8.5"
                    fontWeight="700"
                    fontFamily="var(--font-mono)"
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
        />

        {/* Sweet-spot star indicator */}
        <g
          transform={`translate(${xOfRpm(map.minBsfc.rpm).toFixed(1)}, ${yOfBmepBar(
            map.minBsfc.bmepPa / 1e5,
          ).toFixed(1)})`}
        >
          <circle r={7} fill="#07090c" stroke="#f59e0b" strokeWidth="2.2" />
          <circle r={2.5} fill="#f59e0b" />
        </g>

        {/* Y Axis (BMEP bar) */}
        {[0, 0.25, 0.5, 0.75, 1.0].map((f) => {
          const val = maxBmepBar * f;
          const y = yOfBmepBar(val);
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
              {val.toFixed(0)}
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
          Engine Speed (RPM) — WOT Ceiling (White)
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
          BMEP (bar)
        </text>

        <rect
          x={PAD.left}
          y={PAD.top}
          width={PLOT_W}
          height={PLOT_H}
          fill="none"
          stroke="rgba(226, 232, 240, 0.16)"
        />
      </svg>
    </div>
  );
};
