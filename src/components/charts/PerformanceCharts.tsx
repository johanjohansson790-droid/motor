import React, { useState } from 'react';
import type {
  DynoSweepResult,
  DynoTestRun,
  OperatingPointResult,
} from '../../sim/types';
import {
  formatBsfc,
  formatPowerDual,
  formatPressure,
  formatTempC,
  Units,
  type UnitPreferences,
} from '../../utils/units';

const VB_W = 680;
const VB_H = 296;
const PAD = { top: 28, right: 62, bottom: 38, left: 62 };
const PLOT_W = VB_W - PAD.left - PAD.right;
const PLOT_H = VB_H - PAD.top - PAD.bottom;

function buildPath(pts: Array<{ x: number; y: number }>): string {
  if (pts.length === 0) return '';
  return pts
    .map((p, i) => `${i === 0 ? 'M' : 'L'}${p.x.toFixed(1)},${p.y.toFixed(1)}`)
    .join(' ');
}

function getPointerIndex(
  e: React.PointerEvent<SVGSVGElement>,
  count: number,
): number {
  if (count <= 1) return 0;
  const rect = e.currentTarget.getBoundingClientRect();
  const relX = ((e.clientX - rect.left) / Math.max(1, rect.width)) * VB_W;
  const frac = Math.min(1, Math.max(0, (relX - PAD.left) / PLOT_W));
  return Math.round(frac * (count - 1));
}

/* ============================================================================
 * 1. Power & Torque Curve (with Touch Crosshair)
 * ============================================================================ */
export const PowerTorqueChart: React.FC<{
  sweep: DynoSweepResult;
  units: UnitPreferences;
}> = ({ sweep, units }) => {
  const pts = sweep.points;
  const [activeIdx, setActiveIdx] = useState<number>(() =>
    Math.floor(pts.length * 0.65),
  );
  if (pts.length === 0) return null;

  const safeIdx = Math.min(pts.length - 1, Math.max(0, activeIdx));
  const selected = pts[safeIdx]!;

  const minRpm = pts[0]!.rpm;
  const maxRpm = pts[pts.length - 1]!.rpm;
  const rpmSpan = Math.max(100, maxRpm - minRpm);

  const powerValue = (w: number) =>
    units.power === 'kW' ? Units.wattsToKw(w) : Units.wattsToMetricHp(w);

  const maxTorque = Math.max(500, Math.ceil((sweep.peakTorque.torqueNm * 1.14) / 250) * 250);
  const maxPower = Math.max(
    100,
    Math.ceil((powerValue(sweep.peakPower.powerW) * 1.14) / 50) * 50,
  );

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
        onPointerDown={(e) => setActiveIdx(getPointerIndex(e, pts.length))}
        onPointerMove={(e) => {
          if (e.buttons > 0 || e.pointerType === 'mouse') {
            setActiveIdx(getPointerIndex(e, pts.length));
          }
        }}
        role="img"
        aria-label="Power and Torque Curve"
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
          {units.power}
        </text>

        {/* Curves */}
        <path
          d={buildPath(torqueCoords)}
          fill="none"
          stroke="#f59e0b"
          strokeWidth="2.8"
          strokeLinejoin="round"
        />
        <path
          d={buildPath(powerCoords)}
          fill="none"
          stroke="#38bdf8"
          strokeWidth="2.8"
          strokeLinejoin="round"
        />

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
          Vridmoment (Nm)
        </span>
        <span className="legend-item">
          <span className="legend-swatch" style={{ background: '#38bdf8' }} />
          Effekt ({units.power})
        </span>
      </div>
    </div>
  );
};

/* ============================================================================
 * 2. BSFC & Brake Thermal Efficiency Chart
 * ============================================================================ */
export const BsfcEfficiencyChart: React.FC<{ sweep: DynoSweepResult }> = ({ sweep }) => {
  const pts = sweep.points.filter((p) => p.bsfcKgPerJ !== null);
  const [activeIdx, setActiveIdx] = useState<number>(() => Math.floor(pts.length * 0.45));
  if (pts.length === 0) return null;

  const safeIdx = Math.min(pts.length - 1, Math.max(0, activeIdx));
  const selected = pts[safeIdx]!;
  const minRpm = pts[0]!.rpm;
  const maxRpm = pts[pts.length - 1]!.rpm;
  const rpmSpan = Math.max(100, maxRpm - minRpm);

  const bsfcVals = pts
    .map((p) => Units.bsfcKgPerJToGkWh(p.bsfcKgPerJ))
    .filter((v): v is number => v !== null && Number.isFinite(v));
  const rawMinBsfc = bsfcVals.length > 0 ? Math.min(...bsfcVals) : 160;
  const rawMaxBsfc = bsfcVals.length > 0 ? Math.max(...bsfcVals) : 240;
  const padBsfc = Math.max(12, (rawMaxBsfc - rawMinBsfc) * 0.18);
  const minBsfc = Math.max(40, Math.floor((rawMinBsfc - padBsfc) / 10) * 10);
  const maxBsfc = Math.max(minBsfc + 40, Math.ceil((rawMaxBsfc + padBsfc) / 10) * 10);
  const minBte = 20;
  const maxBte = 55;

  const xOf = (rpm: number) => PAD.left + ((rpm - minRpm) / rpmSpan) * PLOT_W;
  const yBsfc = (g: number) =>
    PAD.top + PLOT_H - ((Math.min(maxBsfc, Math.max(minBsfc, g)) - minBsfc) / (maxBsfc - minBsfc)) * PLOT_H;
  const yBte = (pct: number) =>
    PAD.top + PLOT_H - ((Math.min(maxBte, Math.max(minBte, pct)) - minBte) / (maxBte - minBte)) * PLOT_H;

  const bsfcCoords = pts.map((p) => ({
    x: xOf(p.rpm),
    y: yBsfc(Units.bsfcKgPerJToGkWh(p.bsfcKgPerJ) ?? maxBsfc),
  }));
  const bteCoords = pts.map((p) => ({
    x: xOf(p.rpm),
    y: yBte(p.brakeThermalEfficiency * 100),
  }));
  const selX = xOf(selected.rpm);

  return (
    <div className="chart-stage">
      <div
        style={{ display: 'flex', flexWrap: 'wrap', justifyContent: 'space-between', gap: 8, marginBottom: 8, fontSize: 13 }}
        className="mono"
      >
        <span style={{ color: 'var(--ink-secondary)' }}>{selected.rpm} rpm</span>
        <span style={{ color: 'var(--accent-emerald)', fontWeight: 700 }}>
          BSFC: {formatBsfc(selected.bsfcKgPerJ)}
        </span>
        <span style={{ color: 'var(--accent-cyan)', fontWeight: 700 }}>
          BTE: {(selected.brakeThermalEfficiency * 100).toFixed(1)} %
        </span>
        <span style={{ color: 'var(--ink-secondary)' }}>
          λ: {selected.lambda.toFixed(2)}
        </span>
      </div>

      <svg
        viewBox={`0 0 ${VB_W} ${VB_H}`}
        className="chart-svg"
        onPointerDown={(e) => setActiveIdx(getPointerIndex(e, pts.length))}
        onPointerMove={(e) => {
          if (e.buttons > 0 || e.pointerType === 'mouse') {
            setActiveIdx(getPointerIndex(e, pts.length));
          }
        }}
        role="img"
        aria-label="BSFC and Thermal Efficiency Chart"
      >
        {[0, 0.25, 0.5, 0.75, 1].map((f) => {
          const y = PAD.top + PLOT_H * (1 - f);
          return (
            <g key={f}>
              <line x1={PAD.left} y1={y} x2={VB_W - PAD.right} y2={y} stroke="rgba(148,163,184,0.12)" strokeDasharray="3 4" />
              <text x={PAD.left - 8} y={y + 4} textAnchor="end" fill="#10b981" fontSize="11" fontFamily="var(--font-mono)">
                {Math.round(minBsfc + (maxBsfc - minBsfc) * f)}
              </text>
              <text x={VB_W - PAD.right + 8} y={y + 4} textAnchor="start" fill="#38bdf8" fontSize="11" fontFamily="var(--font-mono)">
                {Math.round(minBte + (maxBte - minBte) * f)}%
              </text>
            </g>
          );
        })}

        {[0, 0.25, 0.5, 0.75, 1].map((f) => {
          const rpmTick = Math.round(minRpm + rpmSpan * f);
          return (
            <text key={f} x={xOf(rpmTick)} y={VB_H - 12} textAnchor="middle" fill="#94a3b8" fontSize="11" fontFamily="var(--font-mono)">
              {rpmTick}
            </text>
          );
        })}

        <text x={10} y={14} fill="#10b981" fontSize="11" fontWeight="700">g/kWh</text>
        <text x={VB_W - 10} y={14} textAnchor="end" fill="#38bdf8" fontSize="11" fontWeight="700">BTE %</text>

        <path d={buildPath(bsfcCoords)} fill="none" stroke="#10b981" strokeWidth="2.6" />
        <path d={buildPath(bteCoords)} fill="none" stroke="#38bdf8" strokeWidth="2.6" />

        <line x1={selX} y1={PAD.top} x2={selX} y2={PAD.top + PLOT_H} stroke="rgba(241,245,249,0.35)" />
        <circle cx={selX} cy={yBsfc(Units.bsfcKgPerJToGkWh(selected.bsfcKgPerJ) ?? maxBsfc)} r="5" fill="#10b981" stroke="#07090c" strokeWidth="2" />
        <circle cx={selX} cy={yBte(selected.brakeThermalEfficiency * 100)} r="5" fill="#38bdf8" stroke="#07090c" strokeWidth="2" />
      </svg>

      <div className="chart-legend">
        <span className="legend-item"><span className="legend-swatch" style={{ background: '#10b981' }} />BSFC (g/kWh)</span>
        <span className="legend-item"><span className="legend-swatch" style={{ background: '#38bdf8' }} />Bromsad termisk verkningsgrad (%)</span>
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
}> = ({ sweep, units }) => {
  const pts = sweep.points;
  const [activeIdx, setActiveIdx] = useState<number>(() => Math.floor(pts.length * 0.45));
  if (pts.length === 0) return null;

  const safeIdx = Math.min(pts.length - 1, Math.max(0, activeIdx));
  const selected = pts[safeIdx]!;
  const minRpm = pts[0]!.rpm;
  const maxRpm = pts[pts.length - 1]!.rpm;
  const rpmSpan = Math.max(100, maxRpm - minRpm);

  const maxMepBar = Math.max(
    18,
    Math.ceil(Math.max(...pts.map((p) => p.imepGrossPa / 1e5)) * 1.15),
  );
  const xOf = (rpm: number) => PAD.left + ((rpm - minRpm) / rpmSpan) * PLOT_W;
  const yOf = (pa: number) => PAD.top + PLOT_H - (Math.max(0, pa / 1e5) / maxMepBar) * PLOT_H;
  const selX = xOf(selected.rpm);

  return (
    <div className="chart-stage">
      <div
        style={{ display: 'flex', flexWrap: 'wrap', justifyContent: 'space-between', gap: 8, marginBottom: 8, fontSize: 12 }}
        className="mono"
      >
        <span>{selected.rpm} rpm</span>
        <span style={{ color: '#38bdf8' }}>IMEPg: {formatPressure(selected.imepGrossPa, units.pressure)}</span>
        <span style={{ color: '#f59e0b', fontWeight: 700 }}>BMEP: {formatPressure(selected.bmepPa, units.pressure)}</span>
        <span style={{ color: '#ef4444' }}>FMEP: {formatPressure(selected.fmepPa, units.pressure)}</span>
        <span style={{ color: '#94a3b8' }}>PMEP: {formatPressure(selected.pmepPa, units.pressure)}</span>
        <span style={{ color: '#fbbf24' }}>PCP: {formatPressure(selected.peakCylinderPressurePa, units.pressure, 0)}</span>
      </div>

      <svg
        viewBox={`0 0 ${VB_W} ${VB_H}`}
        className="chart-svg"
        onPointerDown={(e) => setActiveIdx(getPointerIndex(e, pts.length))}
        onPointerMove={(e) => {
          if (e.buttons > 0 || e.pointerType === 'mouse') {
            setActiveIdx(getPointerIndex(e, pts.length));
          }
        }}
        role="img"
        aria-label="Mean Effective Pressure Breakdown"
      >
        {[0, 0.25, 0.5, 0.75, 1].map((f) => {
          const y = PAD.top + PLOT_H * (1 - f);
          const barVal = maxMepBar * f;
          const label = units.pressure === 'MPa' ? (barVal / 10).toFixed(1) : Math.round(barVal).toString();
          return (
            <g key={f}>
              <line x1={PAD.left} y1={y} x2={VB_W - PAD.right} y2={y} stroke="rgba(148,163,184,0.12)" strokeDasharray="3 4" />
              <text x={PAD.left - 8} y={y + 4} textAnchor="end" fill="#94a3b8" fontSize="11" fontFamily="var(--font-mono)">
                {label}
              </text>
            </g>
          );
        })}

        {[0, 0.25, 0.5, 0.75, 1].map((f) => {
          const rpmTick = Math.round(minRpm + rpmSpan * f);
          return (
            <text key={f} x={xOf(rpmTick)} y={VB_H - 12} textAnchor="middle" fill="#94a3b8" fontSize="11" fontFamily="var(--font-mono)">
              {rpmTick}
            </text>
          );
        })}

        <text x={10} y={14} fill="#94a3b8" fontSize="11" fontWeight="700">{units.pressure}</text>

        <path d={buildPath(pts.map((p) => ({ x: xOf(p.rpm), y: yOf(p.imepGrossPa) })))} fill="none" stroke="#38bdf8" strokeWidth="2.2" strokeDasharray="5 3" />
        <path d={buildPath(pts.map((p) => ({ x: xOf(p.rpm), y: yOf(p.bmepPa) })))} fill="none" stroke="#f59e0b" strokeWidth="2.8" />
        <path d={buildPath(pts.map((p) => ({ x: xOf(p.rpm), y: yOf(p.fmepPa) })))} fill="none" stroke="#ef4444" strokeWidth="2.0" />
        <path d={buildPath(pts.map((p) => ({ x: xOf(p.rpm), y: yOf(p.pmepPa) })))} fill="none" stroke="#94a3b8" strokeWidth="1.8" />

        <line x1={selX} y1={PAD.top} x2={selX} y2={PAD.top + PLOT_H} stroke="rgba(241,245,249,0.35)" />
        <circle cx={selX} cy={yOf(selected.bmepPa)} r="4.5" fill="#f59e0b" stroke="#07090c" strokeWidth="2" />
      </svg>

      <div className="chart-legend">
        <span className="legend-item"><span className="legend-swatch" style={{ background: '#38bdf8' }} />IMEP gross</span>
        <span className="legend-item"><span className="legend-swatch" style={{ background: '#f59e0b' }} />BMEP (härledd)</span>
        <span className="legend-item"><span className="legend-swatch" style={{ background: '#ef4444' }} />FMEP (Chen-Flynn)</span>
        <span className="legend-item"><span className="legend-swatch" style={{ background: '#94a3b8' }} />PMEP (Pumpförlust)</span>
      </div>
    </div>
  );
};

/* ============================================================================
 * 4. First-Law Energy Balance Visualization
 * ============================================================================ */
export const EnergyBalanceCard: React.FC<{ point: OperatingPointResult }> = ({ point }) => {
  const eb = point.energyBalance;
  const total = Math.max(1, eb.fuelPowerW);

  const buckets = [
    { key: 'brake', label: 'Axelarbete (Pb)', watts: eb.brakePowerW, color: '#10b981' },
    { key: 'exhaust', label: 'Avgasentalpi', watts: eb.exhaustEnthalpyPowerW, color: '#f97316' },
    { key: 'coolant', label: 'Kylning / Väggvärme', watts: eb.coolantHeatPowerW, color: '#38bdf8' },
    { key: 'friction', label: 'Friktion (FMEP)', watts: eb.frictionPowerW, color: '#ef4444' },
    { key: 'pumping', label: 'Pumpning (PMEP)', watts: eb.pumpingPowerW, color: '#94a3b8' },
    { key: 'unburned', label: 'Oförbränt', watts: eb.unburnedFuelPowerW, color: '#64748b' },
  ];

  return (
    <div className="chart-stage">
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'baseline', flexWrap: 'wrap', gap: 8 }}>
        <span style={{ fontSize: 13, fontWeight: 700 }}>
          Tillförd bränsleeffekt @ {point.rpm} rpm:{' '}
          <span className="mono" style={{ color: 'var(--accent-amber)' }}>
            {(eb.fuelPowerW / 1000).toFixed(1)} kW
          </span>
        </span>
        <span className="badge badge-ok mono">
          Σ-fel: {(eb.relativeError * 100).toFixed(4)} %
        </span>
      </div>

      <div className="energy-bar" aria-label="First-Law Energy Balance Bar">
        {buckets.map((b) => {
          const pct = (b.watts / total) * 100;
          return (
            <div
              key={b.key}
              className="energy-segment"
              style={{ width: `${Math.max(0, pct)}%`, background: b.color }}
              title={`${b.label}: ${(b.watts / 1000).toFixed(1)} kW (${pct.toFixed(1)}%)`}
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
                <span className="legend-swatch" style={{ background: b.color, height: 8, width: 8, borderRadius: 2 }} />
                {b.label}
              </span>
              <span className="mono" style={{ color: 'var(--ink-primary)', fontWeight: 700 }}>
                {pct.toFixed(1)}% ({(b.watts / 1000).toFixed(0)} kW)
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
}> = ({ point, units }) => {
  const pv = point.pvDiagram;
  if (pv.length < 5) return null;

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
      <div style={{ display: 'flex', justifyContent: 'space-between', flexWrap: 'wrap', gap: 8, marginBottom: 6, fontSize: 12 }}>
        <span style={{ color: 'var(--ink-secondary)' }}>
          Level 1 Seiliger/Dual-cykel @ {point.rpm} rpm (idealiserad cykelmodell, ej 1D CFD)
        </span>
        <span className="mono" style={{ color: 'var(--accent-amber)', fontWeight: 700 }}>
          P_max: {formatPressure(point.peakCylinderPressurePa, units.pressure, 0)} · T_peak: {formatTempC(point.peakCombustionTempK)}
        </span>
      </div>

      <svg viewBox={`0 0 ${VB_W} ${VB_H}`} className="chart-svg" role="img" aria-label="Dual-Cycle p-V Diagram">
        {[0, 0.25, 0.5, 0.75, 1].map((f) => {
          const y = PAD.top + PLOT_H * (1 - f);
          const pa = maxP * f;
          const lbl = units.pressure === 'MPa' ? (pa / 1e6).toFixed(1) : Math.round(pa / 1e5).toString();
          return (
            <g key={f}>
              <line x1={PAD.left} y1={y} x2={VB_W - PAD.right} y2={y} stroke="rgba(148,163,184,0.12)" strokeDasharray="3 4" />
              <text x={PAD.left - 8} y={y + 4} textAnchor="end" fill="#94a3b8" fontSize="11" fontFamily="var(--font-mono)">
                {lbl}
              </text>
            </g>
          );
        })}

        <text x={10} y={14} fill="#f59e0b" fontSize="11" fontWeight="700">{units.pressure}</text>
        <text x={VB_W - PAD.right} y={VB_H - 10} textAnchor="end" fill="#94a3b8" fontSize="11" fontFamily="var(--font-mono)">
          Cylindervolym: {(s2.volumeM3 * 1000).toFixed(2)} L (TDC) → {(s1.volumeM3 * 1000).toFixed(2)} L (BDC)
        </text>

        <path d={buildPath(curvePts)} fill="rgba(245, 158, 11, 0.14)" stroke="#f59e0b" strokeWidth="2.4" />
        {[s1, s2, s3, s4, s5].map((st) => (
          <circle key={st.label} cx={xOf(st.volumeM3)} cy={yOf(st.pressurePa)} r="4" fill="#38bdf8" stroke="#07090c" strokeWidth="1.5" />
        ))}
      </svg>
    </div>
  );
};

/* ============================================================================
 * 6. Multi-Engine Overlay Comparison Chart
 * ============================================================================ */
const SERIES_COLORS = ['#f59e0b', '#38bdf8', '#10b981', '#f43f5e'];

export const ComparisonOverlayChart: React.FC<{
  sweeps: DynoSweepResult[];
  metric: 'torque' | 'power' | 'bsfc';
  units: UnitPreferences;
}> = ({ sweeps, metric, units }) => {
  if (sweeps.length === 0) return null;

  const allPts = sweeps.flatMap((s) => s.points);
  const minRpm = Math.min(...allPts.map((p) => p.rpm));
  const maxRpm = Math.max(...allPts.map((p) => p.rpm));
  const rpmSpan = Math.max(100, maxRpm - minRpm);

  const getVal = (p: OperatingPointResult): number => {
    if (metric === 'torque') return p.torqueNm;
    if (metric === 'power') {
      return units.power === 'kW'
        ? Units.wattsToKw(p.brakePowerW)
        : Units.wattsToMetricHp(p.brakePowerW);
    }
    return Units.bsfcKgPerJToGkWh(p.bsfcKgPerJ) ?? 260;
  };

  const vals = allPts.map(getVal).filter((v) => Number.isFinite(v));
  const minY = metric === 'bsfc' ? Math.max(130, Math.floor(Math.min(...vals) / 10) * 10 - 10) : 0;
  const maxY =
    metric === 'bsfc'
      ? Math.min(280, Math.ceil(Math.max(...vals) / 10) * 10 + 10)
      : Math.max(100, Math.ceil((Math.max(...vals) * 1.12) / 50) * 50);

  const xOf = (rpm: number) => PAD.left + ((rpm - minRpm) / rpmSpan) * PLOT_W;
  const yOf = (v: number) =>
    PAD.top + PLOT_H - ((Math.min(maxY, Math.max(minY, v)) - minY) / Math.max(1, maxY - minY)) * PLOT_H;

  const unitLabel =
    metric === 'torque' ? 'Nm' : metric === 'power' ? units.power : 'g/kWh';

  return (
    <div className="chart-stage">
      <svg viewBox={`0 0 ${VB_W} ${VB_H}`} className="chart-svg" role="img" aria-label={`Engine Comparison ${metric}`}>
        {[0, 0.25, 0.5, 0.75, 1].map((f) => {
          const y = PAD.top + PLOT_H * (1 - f);
          return (
            <g key={f}>
              <line x1={PAD.left} y1={y} x2={VB_W - PAD.right} y2={y} stroke="rgba(148,163,184,0.12)" strokeDasharray="3 4" />
              <text x={PAD.left - 8} y={y + 4} textAnchor="end" fill="#94a3b8" fontSize="11" fontFamily="var(--font-mono)">
                {Math.round(minY + (maxY - minY) * f)}
              </text>
            </g>
          );
        })}

        {[0, 0.25, 0.5, 0.75, 1].map((f) => {
          const rpmTick = Math.round(minRpm + rpmSpan * f);
          return (
            <text key={f} x={xOf(rpmTick)} y={VB_H - 12} textAnchor="middle" fill="#94a3b8" fontSize="11" fontFamily="var(--font-mono)">
              {rpmTick}
            </text>
          );
        })}

        <text x={10} y={14} fill="#94a3b8" fontSize="11" fontWeight="700">{unitLabel}</text>

        {sweeps.map((sw, idx) => {
          const color = SERIES_COLORS[idx % SERIES_COLORS.length]!;
          const coords = sw.points
            .filter((p) => (metric === 'bsfc' ? p.bsfcKgPerJ !== null : true))
            .map((p) => ({ x: xOf(p.rpm), y: yOf(getVal(p)) }));
          return (
            <path
              key={sw.engineId}
              d={buildPath(coords)}
              fill="none"
              stroke={color}
              strokeWidth="2.7"
              strokeLinejoin="round"
            />
          );
        })}
      </svg>

      <div className="chart-legend">
        {sweeps.map((sw, idx) => (
          <span key={sw.engineId} className="legend-item">
            <span className="legend-swatch" style={{ background: SERIES_COLORS[idx % SERIES_COLORS.length] }} />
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
}> = ({ run, selectedIndex, onSelectIndex, units }) => {
  const samples = run.samples;
  if (samples.length === 0) return null;

  const safeIdx = Math.min(samples.length - 1, Math.max(0, selectedIndex));
  const sel = samples[safeIdx]!;
  const maxTime = Math.max(1, run.durationS);
  const powerVal = (w: number) =>
    units.power === 'kW' ? Units.wattsToKw(w) : Units.wattsToMetricHp(w);

  const isBrakingMode = run.mode === 'engine_brake';
  const maxTorque = isBrakingMode
    ? Math.max(
        400,
        Math.ceil((Math.max(...samples.map((s) => Math.abs(s.operatingPoint.torqueNm))) * 1.15) / 200) * 200,
      )
    : Math.max(500, Math.ceil((run.summary.peakTorqueNm * 1.15) / 250) * 250);
  const maxPower = isBrakingMode
    ? Math.max(
        100,
        Math.ceil((Math.max(...samples.map((s) => Math.abs(powerVal(s.operatingPoint.brakePowerW)))) * 1.15) / 50) * 50,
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
        onPointerDown={(e) => onSelectIndex(getPointerIndex(e, samples.length))}
        onPointerMove={(e) => {
          if (e.buttons > 0 || e.pointerType === 'mouse') {
            onSelectIndex(getPointerIndex(e, samples.length));
          }
        }}
        role="img"
        aria-label="Dynamometer Time Series"
      >
        {[0, 0.25, 0.5, 0.75, 1].map((f) => {
          const y = PAD.top + PLOT_H * (1 - f);
          return (
            <g key={f}>
              <line x1={PAD.left} y1={y} x2={VB_W - PAD.right} y2={y} stroke="rgba(148,163,184,0.12)" strokeDasharray="3 4" />
              <text x={PAD.left - 8} y={y + 4} textAnchor="end" fill="#f59e0b" fontSize="11" fontFamily="var(--font-mono)">
                {isBrakingMode && f > 0 ? '-' : ''}{Math.round(maxTorque * f)}
              </text>
              <text x={VB_W - PAD.right + 8} y={y + 4} textAnchor="start" fill="#38bdf8" fontSize="11" fontFamily="var(--font-mono)">
                {isBrakingMode && f > 0 ? '-' : ''}{Math.round(maxPower * f)}
              </text>
            </g>
          );
        })}

        {[0, 0.25, 0.5, 0.75, 1].map((f) => {
          const tTick = maxTime * f;
          return (
            <text key={f} x={xOf(tTick)} y={VB_H - 12} textAnchor="middle" fill="#94a3b8" fontSize="11" fontFamily="var(--font-mono)">
              {tTick.toFixed(1)}s
            </text>
          );
        })}

        <text x={14} y={14} fill="#f59e0b" fontSize="11" fontWeight="700">Nm</text>
        <text x={VB_W - 14} y={14} textAnchor="end" fill="#38bdf8" fontSize="11" fontWeight="700">{units.power}</text>

        <path
          d={buildPath(samples.map((s) => ({ x: xOf(s.timeS), y: yTorque(s.operatingPoint.torqueNm) })))}
          fill="none"
          stroke="#f59e0b"
          strokeWidth="2.6"
        />
        <path
          d={buildPath(samples.map((s) => ({ x: xOf(s.timeS), y: yPower(s.operatingPoint.brakePowerW) })))}
          fill="none"
          stroke="#38bdf8"
          strokeWidth="2.6"
        />

        <line x1={selX} y1={PAD.top} x2={selX} y2={PAD.top + PLOT_H} stroke="#f1f5f9" strokeWidth="1.5" strokeOpacity="0.6" />
        <circle cx={selX} cy={yTorque(sel.operatingPoint.torqueNm)} r="5" fill="#f59e0b" stroke="#07090c" strokeWidth="2" />
        <circle cx={selX} cy={yPower(sel.operatingPoint.brakePowerW)} r="5" fill="#38bdf8" stroke="#07090c" strokeWidth="2" />
      </svg>

      <div className="chart-legend">
        <span className="legend-item"><span className="legend-swatch" style={{ background: '#f59e0b' }} />{isBrakingMode ? 'Bromsmoment (Nm)' : 'Vridmoment (Nm)'}</span>
        <span className="legend-item"><span className="legend-swatch" style={{ background: '#38bdf8' }} />{isBrakingMode ? `Bromseffekt (${units.power})` : `Effekt (${units.power})`}</span>
        <span className="mono" style={{ marginLeft: 'auto', color: 'var(--ink-primary)' }}>
          t = {sel.timeS.toFixed(2)} s · {sel.rpm.toFixed(0)} rpm · Gas {(sel.throttle * 100).toFixed(0)}%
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
}> = ({ run, selectedIndex, onSelectIndex }) => {
  const samples = run.samples;
  if (samples.length === 0) return null;

  const safeIdx = Math.min(samples.length - 1, Math.max(0, selectedIndex));
  const sel = samples[safeIdx]!;
  const maxTime = Math.max(1, run.durationS);
  const maxBoostBar = Math.max(
    1.5,
    Math.ceil(Math.max(...samples.map((s) => s.operatingPoint.boostGaugePa / 1e5)) * 1.15 * 2) / 2,
  );
  const maxTurboKrpm = Math.max(
    40,
    Math.ceil((Math.max(run.summary.maxTurboSpeedRpm, 10_000) / 1000) * 1.15 / 10) * 10,
  );

  const xOf = (t: number) => PAD.left + (t / maxTime) * PLOT_W;
  const yBoost = (bar: number) => PAD.top + PLOT_H - (Math.max(0, bar) / maxBoostBar) * PLOT_H;
  const yTurbo = (krpm: number) => PAD.top + PLOT_H - (Math.max(0, krpm) / maxTurboKrpm) * PLOT_H;
  const selX = xOf(sel.timeS);

  return (
    <div className="chart-stage">
      <svg
        viewBox={`0 0 ${VB_W} ${VB_H}`}
        className="chart-svg"
        onPointerDown={(e) => onSelectIndex(getPointerIndex(e, samples.length))}
        onPointerMove={(e) => {
          if (e.buttons > 0 || e.pointerType === 'mouse') {
            onSelectIndex(getPointerIndex(e, samples.length));
          }
        }}
        role="img"
        aria-label="Boost and Turbocharger Speed Over Time"
      >
        {[0, 0.25, 0.5, 0.75, 1].map((f) => {
          const y = PAD.top + PLOT_H * (1 - f);
          return (
            <g key={f}>
              <line x1={PAD.left} y1={y} x2={VB_W - PAD.right} y2={y} stroke="rgba(148,163,184,0.12)" strokeDasharray="3 4" />
              <text x={PAD.left - 8} y={y + 4} textAnchor="end" fill="#10b981" fontSize="11" fontFamily="var(--font-mono)">
                {(maxBoostBar * f).toFixed(1)}
              </text>
              <text x={VB_W - PAD.right + 8} y={y + 4} textAnchor="start" fill="#f59e0b" fontSize="11" fontFamily="var(--font-mono)">
                {Math.round(maxTurboKrpm * f)}k
              </text>
            </g>
          );
        })}

        {[0, 0.25, 0.5, 0.75, 1].map((f) => {
          const tTick = maxTime * f;
          return (
            <text key={f} x={xOf(tTick)} y={VB_H - 12} textAnchor="middle" fill="#94a3b8" fontSize="11" fontFamily="var(--font-mono)">
              {tTick.toFixed(1)}s
            </text>
          );
        })}

        <text x={14} y={14} fill="#10b981" fontSize="11" fontWeight="700">bar</text>
        <text x={VB_W - 14} y={14} textAnchor="end" fill="#f59e0b" fontSize="11" fontWeight="700">Turbo rpm</text>

        <path
          d={buildPath(samples.map((s) => ({ x: xOf(s.timeS), y: yBoost(s.operatingPoint.boostGaugePa / 1e5) })))}
          fill="none"
          stroke="#10b981"
          strokeWidth="2.6"
        />
        <path
          d={buildPath(samples.map((s) => ({ x: xOf(s.timeS), y: yTurbo(s.turboSpeedRpm / 1000) })))}
          fill="none"
          stroke="#f59e0b"
          strokeWidth="2.4"
          strokeDasharray="6 3"
        />

        <line x1={selX} y1={PAD.top} x2={selX} y2={PAD.top + PLOT_H} stroke="#f1f5f9" strokeWidth="1.5" strokeOpacity="0.6" />
        <circle cx={selX} cy={yBoost(sel.operatingPoint.boostGaugePa / 1e5)} r="5" fill="#10b981" stroke="#07090c" strokeWidth="2" />
        <circle cx={selX} cy={yTurbo(sel.turboSpeedRpm / 1000)} r="5" fill="#f59e0b" stroke="#07090c" strokeWidth="2" />
      </svg>

      <div className="chart-legend">
        <span className="legend-item"><span className="legend-swatch" style={{ background: '#10b981' }} />Boost: {(sel.operatingPoint.boostGaugePa / 1e5).toFixed(2)} bar</span>
        <span className="legend-item"><span className="legend-swatch" style={{ background: '#f59e0b' }} />Turbo: {(sel.turboSpeedRpm / 1000).toFixed(1)}k rpm</span>
        {run.summary.boostRiseTime10To90S !== null && (
          <span className="mono" style={{ marginLeft: 'auto', color: 'var(--accent-cyan)', fontWeight: 700 }}>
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
}> = ({ run, selectedIndex, onSelectIndex }) => {
  const samples = run.samples;
  if (samples.length === 0) return null;

  const safeIdx = Math.min(samples.length - 1, Math.max(0, selectedIndex));
  const sel = samples[safeIdx]!;
  const maxTime = Math.max(1, run.durationS);

  const series = [
    { key: 'exhaustSystemTempK' as const, label: 'EGT', color: '#ef4444' },
    { key: 'turboHousingTempK' as const, label: 'Turbo', color: '#f97316' },
    { key: 'pistonTempK' as const, label: 'Piston', color: '#f59e0b' },
    { key: 'headTempK' as const, label: 'Head', color: '#eab308' },
    { key: 'oilTempK' as const, label: 'Oil', color: '#10b981' },
    { key: 'coolantTempK' as const, label: 'Coolant', color: '#38bdf8' },
    { key: 'chargeAirTempK' as const, label: 'Charge', color: '#94a3b8' },
  ];

  const allTempsC = samples.flatMap((s) =>
    series.map((ser) => s.thermal[ser.key] - 273.15),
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
        onPointerDown={(e) => onSelectIndex(getPointerIndex(e, samples.length))}
        onPointerMove={(e) => {
          if (e.buttons > 0 || e.pointerType === 'mouse') {
            onSelectIndex(getPointerIndex(e, samples.length));
          }
        }}
        role="img"
        aria-label="8-Node Thermal History Over Time"
      >
        {[0, 0.25, 0.5, 0.75, 1].map((f) => {
          const val = minTempC + spanC * f;
          const y = yOf(val);
          return (
            <g key={f}>
              <line x1={PAD.left} y1={y} x2={VB_W - PAD.right} y2={y} stroke="rgba(148,163,184,0.12)" strokeDasharray="3 4" />
              <text x={PAD.left - 8} y={y + 4} textAnchor="end" fill="#94a3b8" fontSize="11" fontFamily="var(--font-mono)">
                {Math.round(val)}°
              </text>
            </g>
          );
        })}

        {[0, 0.25, 0.5, 0.75, 1].map((f) => {
          const tTick = maxTime * f;
          return (
            <text key={f} x={xOf(tTick)} y={VB_H - 12} textAnchor="middle" fill="#94a3b8" fontSize="11" fontFamily="var(--font-mono)">
              {tTick.toFixed(1)}s
            </text>
          );
        })}

        <text x={14} y={14} fill="#94a3b8" fontSize="11" fontWeight="700">°C</text>

        {series.map((ser) => (
          <path
            key={ser.key}
            d={buildPath(samples.map((s) => ({ x: xOf(s.timeS), y: yOf(s.thermal[ser.key] - 273.15) })))}
            fill="none"
            stroke={ser.color}
            strokeWidth="2.1"
          />
        ))}

        <line x1={selX} y1={PAD.top} x2={selX} y2={PAD.top + PLOT_H} stroke="#f1f5f9" strokeWidth="1.5" strokeOpacity="0.6" />
        {series.map((ser) => (
          <circle
            key={ser.key}
            cx={selX}
            cy={yOf(sel.thermal[ser.key] - 273.15)}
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

