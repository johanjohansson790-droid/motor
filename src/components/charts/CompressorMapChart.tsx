import React, { useMemo, useState } from 'react';
import { generateCompressorMapGeometry } from '../../sim/turbo/compressorMap';
import type {
  EngineConfig,
  GeometrySummary,
  OperatingPointResult,
} from '../../sim/types';

const VB_W = 680;
const VB_H = 316;
const PAD = { top: 30, right: 32, bottom: 42, left: 58 };
const PLOT_W = VB_W - PAD.left - PAD.right;
const PLOT_H = VB_H - PAD.top - PAD.bottom;

function toPath(pts: Array<{ x: number; y: number }>, closed = false): string {
  if (pts.length === 0) return '';
  const body = pts
    .map((p, i) => `${i === 0 ? 'M' : 'L'}${p.x.toFixed(1)},${p.y.toFixed(1)}`)
    .join(' ');
  return closed ? `${body} Z` : body;
}

export const CompressorMapChart: React.FC<{
  config: EngineConfig;
  geometry: GeometrySummary;
  operatingPoints: OperatingPointResult[];
  syntheticBadgeLabel: string;
  highlightIndex?: number;
}> = ({
  config,
  geometry,
  operatingPoints,
  syntheticBadgeLabel,
  highlightIndex,
}) => {
  const mapGeo = useMemo(
    () => generateCompressorMapGeometry(config, geometry),
    [config, geometry],
  );

  const [manualIdx, setManualIdx] = useState<number>(() =>
    Math.floor(Math.max(0, operatingPoints.length - 1) * 0.6),
  );

  if (config.aspiration === 'naturally_aspirated') {
    return (
      <div className="chart-stage" style={{ padding: 24, textAlign: 'center' }}>
        <div className="mono" style={{ color: 'var(--ink-secondary)', fontSize: 14 }}>
          NA (PR = 1.00) — {syntheticBadgeLabel}
        </div>
      </div>
    );
  }

  const maxFlow = Math.max(
    0.2,
    mapGeo.designMassFlowPerUnitKgS * 1.72,
    ...operatingPoints.map((p) => p.compressor.correctedMassFlowKgS * 1.12),
  );
  const maxPr = Math.max(4.5, mapGeo.maxPressureRatio);
  const minPr = 1.0;

  const xOf = (flow: number) =>
    PAD.left + (Math.min(maxFlow, Math.max(0, flow)) / maxFlow) * PLOT_W;
  const yOf = (pr: number) =>
    PAD.top +
    PLOT_H -
    ((Math.min(maxPr, Math.max(minPr, pr)) - minPr) / (maxPr - minPr)) * PLOT_H;

  const activeIdx =
    highlightIndex !== undefined
      ? Math.min(operatingPoints.length - 1, Math.max(0, highlightIndex))
      : Math.min(operatingPoints.length - 1, Math.max(0, manualIdx));
  const selected = operatingPoints[activeIdx];

  // Surge zone polygon (left of surge line)
  const surgePts = mapGeo.surgeLine.map((p) => ({ x: xOf(p.flowKgS), y: yOf(p.pr) }));
  const surgeZonePoly =
    surgePts.length > 0
      ? [
          { x: PAD.left, y: yOf(minPr) },
          ...surgePts,
          { x: PAD.left, y: PAD.top },
        ]
      : [];

  // Choke zone polygon (right of choke line)
  const chokePts = mapGeo.chokeLine.map((p) => ({ x: xOf(p.flowKgS), y: yOf(p.pr) }));
  const chokeZonePoly =
    chokePts.length > 0
      ? [
          { x: VB_W - PAD.right, y: yOf(minPr) },
          ...chokePts,
          { x: VB_W - PAD.right, y: PAD.top },
        ]
      : [];

  const trajPts = operatingPoints.map((op) => ({
    x: xOf(op.compressor.correctedMassFlowKgS),
    y: yOf(op.compressor.pressureRatio),
    op,
  }));

  const pickClosest = (e: React.PointerEvent<SVGSVGElement>) => {
    if (highlightIndex !== undefined || trajPts.length === 0) return;
    const rect = e.currentTarget.getBoundingClientRect();
    const sx = ((e.clientX - rect.left) / Math.max(1, rect.width)) * VB_W;
    const sy = ((e.clientY - rect.top) / Math.max(1, rect.height)) * VB_H;
    let bestI = 0;
    let bestD = Infinity;
    for (let i = 0; i < trajPts.length; i++) {
      const dx = trajPts[i]!.x - sx;
      const dy = trajPts[i]!.y - sy;
      const d = dx * dx + dy * dy;
      if (d < bestD) {
        bestD = d;
        bestI = i;
      }
    }
    setManualIdx(bestI);
  };

  return (
    <div className="chart-stage">
      {/* Top telemetry bar + mandatory scientific transparency badge */}
      <div
        style={{
          display: 'flex',
          flexWrap: 'wrap',
          justifyContent: 'space-between',
          alignItems: 'center',
          gap: 8,
          marginBottom: 8,
          fontSize: 12,
        }}
        className="mono"
      >
        <div style={{ display: 'flex', flexWrap: 'wrap', gap: 12 }}>
          {selected && (
            <>
              <span style={{ color: 'var(--ink-primary)', fontWeight: 700 }}>
                {selected.rpm.toFixed(0)} rpm
              </span>
              <span style={{ color: 'var(--accent-amber)', fontWeight: 700 }}>
                PR {selected.compressor.pressureRatio.toFixed(2)}
              </span>
              <span style={{ color: 'var(--accent-cyan)' }}>
                ṁ {selected.compressor.correctedMassFlowKgS.toFixed(3)} kg/s
                {mapGeo.activeUnitsMax > 1 ? '/unit' : ''}
              </span>
              <span style={{ color: 'var(--accent-emerald)' }}>
                ηc {(selected.compressor.isentropicEfficiency * 100).toFixed(1)}%
              </span>
              <span
                style={{
                  color: selected.compressor.isOverspeed
                    ? 'var(--accent-critical)'
                    : 'var(--ink-secondary)',
                }}
              >
                {(selected.compressor.turboSpeedRpm / 1000).toFixed(1)}k /{' '}
                {(mapGeo.maxTurboSpeedRpm / 1000).toFixed(0)}k rpm
              </span>
              {selected.compressor.isSurge && (
                <span className="pill pill-critical">SURGE</span>
              )}
              {selected.compressor.isChoke && (
                <span className="pill pill-warning">CHOKE</span>
              )}
              {selected.compressor.isOverspeed && (
                <span className="pill pill-critical">OVERSPEED</span>
              )}
            </>
          )}
        </div>
        <span
          className="pill"
          style={{
            background: 'rgba(56, 189, 248, 0.12)',
            borderColor: 'rgba(56, 189, 248, 0.35)',
            color: '#7dd3fc',
            fontSize: 11,
          }}
        >
          {syntheticBadgeLabel}
        </span>
      </div>

      <svg
        viewBox={`0 0 ${VB_W} ${VB_H}`}
        className="chart-svg"
        onPointerDown={pickClosest}
        onPointerMove={(e) => {
          if (e.buttons > 0 || e.pointerType === 'mouse') pickClosest(e);
        }}
        role="img"
        aria-label="Synthetic Compressor Map"
      >
        <defs>
          <clipPath id="comp-plot-clip">
            <rect x={PAD.left} y={PAD.top} width={PLOT_W} height={PLOT_H} />
          </clipPath>
        </defs>

        {/* Background Grid */}
        {[1.0, 1.5, 2.0, 2.5, 3.0, 3.5, 4.0, 4.5].map((prTick) => {
          const y = yOf(prTick);
          return (
            <g key={prTick}>
              <line
                x1={PAD.left}
                y1={y}
                x2={VB_W - PAD.right}
                y2={y}
                stroke="rgba(148,163,184,0.12)"
                strokeDasharray={prTick === 1.0 ? undefined : '3 4'}
              />
              <text
                x={PAD.left - 8}
                y={y + 4}
                textAnchor="end"
                fill="var(--ink-secondary)"
                fontSize="11"
                fontFamily="var(--font-mono)"
              >
                {prTick.toFixed(1)}
              </text>
            </g>
          );
        })}

        {[0, 0.25, 0.5, 0.75, 1.0].map((frac) => {
          const flowVal = maxFlow * frac;
          const x = xOf(flowVal);
          return (
            <g key={frac}>
              <line
                x1={x}
                y1={PAD.top}
                x2={x}
                y2={PAD.top + PLOT_H}
                stroke="rgba(148,163,184,0.10)"
                strokeDasharray={frac === 0 ? undefined : '3 4'}
              />
              <text
                x={x}
                y={VB_H - 18}
                textAnchor="middle"
                fill="var(--ink-secondary)"
                fontSize="11"
                fontFamily="var(--font-mono)"
              >
                {flowVal.toFixed(2)}
              </text>
            </g>
          );
        })}

        {/* Axis labels */}
        <text
          x={PAD.left + PLOT_W / 2}
          y={VB_H - 4}
          textAnchor="middle"
          fill="var(--ink-muted)"
          fontSize="11"
          fontFamily="var(--font-mono)"
        >
          Corrected Mass Flow (kg/s{mapGeo.activeUnitsMax > 1 ? ' per unit' : ''})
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
          Pressure Ratio (PR)
        </text>

        <g clipPath="url(#comp-plot-clip)">
          {/* Surge & Choke shaded warning regions */}
          <path d={toPath(surgeZonePoly, true)} fill="rgba(239, 68, 68, 0.14)" />
          <path d={toPath(chokeZonePoly, true)} fill="rgba(249, 115, 22, 0.12)" />

          {/* Efficiency contour islands (outermost to innermost) */}
          {[...mapGeo.efficiencyIslands]
            .sort((a, b) => a.eff - b.eff)
            .map((island, idx) => {
              const pts = island.points.map((p) => ({ x: xOf(p.flowKgS), y: yOf(p.pr) }));
              const topPt = pts.reduce((best, p) => (p.y < best.y ? p : best), pts[0]!);
              return (
                <g key={island.eff}>
                  <path
                    d={toPath(pts, true)}
                    fill={`rgba(16, 185, 129, ${(0.07 + idx * 0.05).toFixed(2)})`}
                    stroke="rgba(16, 185, 129, 0.45)"
                    strokeWidth="1.2"
                  />
                  <text
                    x={topPt.x}
                    y={Math.max(PAD.top + 12, topPt.y + 11)}
                    textAnchor="middle"
                    fill="#34d399"
                    fontSize="10"
                    fontFamily="var(--font-mono)"
                  >
                    {Math.round(island.eff * 100)}%
                  </text>
                </g>
              );
            })}

          {/* Constant Turbo Speed Lines */}
          {mapGeo.speedLines.map((line) => {
            const pts = line.points.map((p) => ({ x: xOf(p.flowKgS), y: yOf(p.pr) }));
            const end = pts[pts.length - 1]!;
            return (
              <g key={line.speedFraction}>
                <path
                  d={toPath(pts)}
                  fill="none"
                  stroke={
                    line.speedFraction >= 1.0
                      ? 'rgba(239, 68, 68, 0.7)'
                      : 'rgba(148, 163, 184, 0.45)'
                  }
                  strokeWidth={line.speedFraction >= 1.0 ? 1.5 : 1.1}
                  strokeDasharray={line.speedFraction >= 1.0 ? '4 3' : undefined}
                />
                <text
                  x={Math.min(VB_W - PAD.right - 22, end.x + 4)}
                  y={end.y + 3}
                  fill={line.speedFraction >= 1.0 ? '#fca5a5' : 'var(--ink-muted)'}
                  fontSize="9.5"
                  fontFamily="var(--font-mono)"
                >
                  {(line.rpm / 1000).toFixed(0)}k
                </text>
              </g>
            );
          })}

          {/* Surge & Choke Boundary Lines */}
          <path
            d={toPath(surgePts)}
            fill="none"
            stroke="#ef4444"
            strokeWidth="2.2"
            strokeDasharray="6 4"
          />
          <text
            x={PAD.left + 8}
            y={PAD.top + 18}
            fill="#fca5a5"
            fontSize="11"
            fontWeight="700"
            fontFamily="var(--font-mono)"
          >
            SURGE
          </text>

          <path
            d={toPath(chokePts)}
            fill="none"
            stroke="#f97316"
            strokeWidth="2.0"
            strokeDasharray="6 4"
          />
          <text
            x={VB_W - PAD.right - 8}
            y={PAD.top + 18}
            textAnchor="end"
            fill="#fdba74"
            fontSize="11"
            fontWeight="700"
            fontFamily="var(--font-mono)"
          >
            CHOKE
          </text>

          {/* Engine Operating Line */}
          <path
            d={toPath(trajPts)}
            fill="none"
            stroke="#f59e0b"
            strokeWidth="2.8"
            strokeLinejoin="round"
            strokeLinecap="round"
          />

          {/* Flagged surge/choke/overspeed points */}
          {trajPts.map((pt, i) => {
            const c = pt.op.compressor;
            if (!c.isSurge && !c.isChoke && !c.isOverspeed) return null;
            return (
              <circle
                key={i}
                cx={pt.x}
                cy={pt.y}
                r={3.5}
                fill={c.isSurge || c.isOverspeed ? '#ef4444' : '#f97316'}
              />
            );
          })}

          {/* Active selected crosshair */}
          {selected && trajPts[activeIdx] && (
            <g>
              <line
                x1={trajPts[activeIdx]!.x}
                y1={PAD.top}
                x2={trajPts[activeIdx]!.x}
                y2={PAD.top + PLOT_H}
                stroke="rgba(241, 245, 249, 0.3)"
                strokeDasharray="3 3"
              />
              <line
                x1={PAD.left}
                y1={trajPts[activeIdx]!.y}
                x2={VB_W - PAD.right}
                y2={trajPts[activeIdx]!.y}
                stroke="rgba(241, 245, 249, 0.3)"
                strokeDasharray="3 3"
              />
              <circle
                cx={trajPts[activeIdx]!.x}
                cy={trajPts[activeIdx]!.y}
                r={6}
                fill="#07090c"
                stroke="#f59e0b"
                strokeWidth="2.6"
              />
            </g>
          )}
        </g>

        {/* Frame outline */}
        <rect
          x={PAD.left}
          y={PAD.top}
          width={PLOT_W}
          height={PLOT_H}
          fill="none"
          stroke="rgba(226, 232, 240, 0.14)"
        />
      </svg>
    </div>
  );
};
