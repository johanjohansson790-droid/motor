import React from 'react';
import type { FuelType, VehicleRunResult } from '../../sim/types';
import { formatBsfc, formatTempC, Units, type UnitPreferences } from '../../utils/units';

const VB_W = 680;
const VB_H = 300;
const PAD = { top: 26, right: 62, bottom: 38, left: 60 };
const PLOT_W = VB_W - PAD.left - PAD.right;
const PLOT_H = VB_H - PAD.top - PAD.bottom;

export interface VehicleChartProps {
  run: VehicleRunResult;
  selectedIndex: number;
  onSelectIndex: (idx: number) => void;
  units: UnitPreferences;
  lang?: 'sv' | 'en';
}

function buildPath(pts: Array<{ x: number; y: number }>): string {
  if (pts.length === 0) return '';
  return pts
    .map((p, i) => `${i === 0 ? 'M' : 'L'}${p.x.toFixed(1)},${p.y.toFixed(1)}`)
    .join(' ');
}

function buildStepPath(pts: Array<{ x: number; y: number }>): string {
  if (pts.length === 0) return '';
  let d = `M${pts[0]!.x.toFixed(1)},${pts[0]!.y.toFixed(1)}`;
  for (let i = 1; i < pts.length; i++) {
    const prev = pts[i - 1]!;
    const cur = pts[i]!;
    d += ` L${cur.x.toFixed(1)},${prev.y.toFixed(1)} L${cur.x.toFixed(1)},${cur.y.toFixed(1)}`;
  }
  return d;
}

function isGaseousFuel(fuelType: FuelType): boolean {
  return fuelType === 'lng_dual_fuel' || fuelType === 'cng' || fuelType === 'hydrogen';
}

function getPointerSampleIndex(
  e: React.PointerEvent<SVGSVGElement>,
  run: VehicleRunResult,
): number {
  const samples = run.samples;
  if (samples.length <= 1) return 0;
  const rect = e.currentTarget.getBoundingClientRect();
  const relX = ((e.clientX - rect.left) / Math.max(1, rect.width)) * VB_W;
  const frac = Math.min(1, Math.max(0, (relX - PAD.left) / PLOT_W));
  const maxDist = Math.max(1, samples[samples.length - 1]!.distanceM);
  const targetDist = frac * maxDist;

  // Binary search nearest distance sample
  let lo = 0;
  let hi = samples.length - 1;
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    if (samples[mid]!.distanceM < targetDist) {
      lo = mid + 1;
    } else {
      hi = mid;
    }
  }
  if (lo > 0) {
    const dLo = Math.abs(samples[lo]!.distanceM - targetDist);
    const dPrev = Math.abs(samples[lo - 1]!.distanceM - targetDist);
    if (dPrev < dLo) return lo - 1;
  }
  return lo;
}

function gradeHeatColor(gradePct: number): string {
  if (gradePct >= 4.0) return '#ef4444';
  if (gradePct >= 1.8) return '#f59e0b';
  if (gradePct >= 0.4) return '#eab308';
  if (gradePct <= -4.5) return '#06b6d4';
  if (gradePct <= -1.5) return '#10b981';
  return '#475569';
}

/* ============================================================================
 * 1. Route Elevation, Grade, Speed & Gear Chart
 * ============================================================================ */
export const VehicleRouteSpeedChart: React.FC<VehicleChartProps> = ({
  run,
  selectedIndex,
  onSelectIndex,
  lang = 'sv',
}) => {
  const samples = run.samples;
  if (samples.length === 0) return null;

  const safeIdx = Math.min(samples.length - 1, Math.max(0, selectedIndex));
  const sel = samples[safeIdx]!;
  const maxDistM = Math.max(100, samples[samples.length - 1]!.distanceM);
  const maxGear = Math.max(12, ...samples.map((s) => s.gear));

  let minElev = Infinity;
  let maxElev = -Infinity;
  let maxSpeedKmh = 90;
  for (const s of samples) {
    if (s.elevationM < minElev) minElev = s.elevationM;
    if (s.elevationM > maxElev) maxElev = s.elevationM;
    const sp = Math.max(s.speedMs, s.targetSpeedMs) * 3.6;
    if (sp > maxSpeedKmh) maxSpeedKmh = sp;
  }
  maxSpeedKmh = Math.ceil((maxSpeedKmh * 1.08) / 10) * 10;
  const elevSpan = Math.max(20, maxElev - minElev);

  const xOf = (distM: number) => PAD.left + (distM / maxDistM) * PLOT_W;
  const ySpeed = (kmh: number) =>
    PAD.top + PLOT_H - (Math.max(0, kmh) / maxSpeedKmh) * PLOT_H;
  const yGear = (g: number) =>
    PAD.top + PLOT_H - (Math.max(0, g) / maxGear) * PLOT_H;
  const yElev = (z: number) =>
    PAD.top + PLOT_H - ((z - minElev) / elevSpan) * (PLOT_H * 0.45);

  const speedPts = samples.map((s) => ({ x: xOf(s.distanceM), y: ySpeed(s.speedMs * 3.6) }));
  const limitPts = samples.map((s) => ({ x: xOf(s.distanceM), y: ySpeed(s.targetSpeedMs * 3.6) }));
  const gearPts = samples.map((s) => ({ x: xOf(s.distanceM), y: yGear(s.gear) }));
  const elevPts = samples.map((s) => ({ x: xOf(s.distanceM), y: yElev(s.elevationM) }));

  const elevAreaPath =
    elevPts.length > 1
      ? `${buildPath(elevPts)} L${elevPts[elevPts.length - 1]!.x.toFixed(1)},${(PAD.top + PLOT_H).toFixed(1)} L${elevPts[0]!.x.toFixed(1)},${(PAD.top + PLOT_H).toFixed(1)} Z`
      : '';

  const selX = xOf(sel.distanceM);

  // Sample ~60 grade heat blocks along bottom strip
  const heatBlocks = 60;
  const heatRects: Array<{ x: number; w: number; color: string }> = [];
  for (let b = 0; b < heatBlocks; b++) {
    const idx = Math.min(samples.length - 1, Math.floor((b / heatBlocks) * samples.length));
    const s = samples[idx]!;
    const x = PAD.left + (b / heatBlocks) * PLOT_W;
    const w = PLOT_W / heatBlocks + 0.5;
    heatRects.push({ x, w, color: gradeHeatColor(s.gradePercent) });
  }

  return (
    <div className="chart-stage">
      <div
        className="mono"
        style={{
          display: 'flex',
          flexWrap: 'wrap',
          justifyContent: 'space-between',
          gap: 8,
          marginBottom: 8,
          fontSize: 12,
        }}
      >
        <span style={{ color: 'var(--ink-secondary)' }}>
          {(sel.distanceM / 1000).toFixed(2)} km · {sel.elevationM.toFixed(0)} m
        </span>
        <span style={{ color: gradeHeatColor(sel.gradePercent), fontWeight: 700 }}>
          {sel.gradePercent >= 0 ? '+' : ''}
          {sel.gradePercent.toFixed(1)}%
        </span>
        <span style={{ color: '#38bdf8', fontWeight: 700 }}>
          {(sel.speedMs * 3.6).toFixed(1)} km/h
        </span>
        <span style={{ color: '#94a3b8' }}>
          {lang === 'sv' ? 'Gräns' : 'Limit'} {(sel.targetSpeedMs * 3.6).toFixed(0)} km/h
        </span>
        <span style={{ color: '#f59e0b', fontWeight: 700 }}>
          G{sel.gear}
          {sel.isShifting ? ' (SHIFT)' : ''}
        </span>
      </div>

      <svg
        viewBox={`0 0 ${VB_W} ${VB_H}`}
        className="chart-svg"
        style={{ touchAction: 'none' }}
        onPointerDown={(e) => {
          e.currentTarget.setPointerCapture?.(e.pointerId);
          onSelectIndex(getPointerSampleIndex(e, run));
        }}
        onPointerMove={(e) => {
          if (e.buttons > 0 || e.pointerType === 'touch' || e.pointerType === 'pen') {
            onSelectIndex(getPointerSampleIndex(e, run));
          }
        }}
        role="img"
        aria-label={lang === 'sv' ? 'Rutt, hastighet och växel' : 'Route, Speed and Gear'}
      >
        <defs>
          <linearGradient id="vehElevGrad" x1="0" y1="0" x2="0" y2="1">
            <stop offset="0%" stopColor="#94a3b8" stopOpacity="0.28" />
            <stop offset="100%" stopColor="#94a3b8" stopOpacity="0.03" />
          </linearGradient>
        </defs>

        {/* Horizontal grid */}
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
                fill="#38bdf8"
                fontSize="11"
                fontFamily="var(--font-mono)"
              >
                {Math.round(maxSpeedKmh * f)}
              </text>
              <text
                x={VB_W - PAD.right + 8}
                y={y + 4}
                textAnchor="start"
                fill="#f59e0b"
                fontSize="11"
                fontFamily="var(--font-mono)"
              >
                G{Math.max(1, Math.round(maxGear * f))}
              </text>
            </g>
          );
        })}

        {/* Distance X ticks */}
        {[0, 0.25, 0.5, 0.75, 1].map((f) => {
          const km = ((maxDistM * f) / 1000).toFixed(1);
          const x = PAD.left + PLOT_W * f;
          return (
            <text
              key={f}
              x={x}
              y={VB_H - 10}
              textAnchor="middle"
              fill="#94a3b8"
              fontSize="11"
              fontFamily="var(--font-mono)"
            >
              {km} km
            </text>
          );
        })}

        <text x={14} y={14} fill="#38bdf8" fontSize="11" fontWeight="700">
          km/h
        </text>
        <text x={VB_W - 14} y={14} textAnchor="end" fill="#f59e0b" fontSize="11" fontWeight="700">
          {lang === 'sv' ? 'Växel' : 'Gear'}
        </text>

        {/* Elevation terrain fill */}
        {elevAreaPath && <path d={elevAreaPath} fill="url(#vehElevGrad)" />}
        <path d={buildPath(elevPts)} fill="none" stroke="rgba(148,163,184,0.4)" strokeWidth="1.2" />

        {/* Grade heat strip */}
        {heatRects.map((r, i) => (
          <rect
            key={i}
            x={r.x}
            y={PAD.top + PLOT_H + 2}
            width={r.w}
            height={5}
            fill={r.color}
            opacity="0.85"
          />
        ))}

        {/* Target Speed Limit */}
        <path
          d={buildPath(limitPts)}
          fill="none"
          stroke="rgba(148,163,184,0.55)"
          strokeWidth="1.5"
          strokeDasharray="5 4"
        />

        {/* Gear step line */}
        <path
          d={buildStepPath(gearPts)}
          fill="none"
          stroke="#f59e0b"
          strokeWidth="1.8"
          opacity="0.85"
        />

        {/* Actual Vehicle Speed */}
        <path
          d={buildPath(speedPts)}
          fill="none"
          stroke="#38bdf8"
          strokeWidth="2.6"
          strokeLinejoin="round"
        />

        {/* Crosshair */}
        <line
          x1={selX}
          y1={PAD.top}
          x2={selX}
          y2={PAD.top + PLOT_H}
          stroke="rgba(241,245,249,0.45)"
          strokeWidth="1.2"
        />
        <circle cx={selX} cy={ySpeed(sel.speedMs * 3.6)} r="5" fill="#38bdf8" stroke="#07090c" strokeWidth="2" />
        <circle cx={selX} cy={yGear(sel.gear)} r="4" fill="#f59e0b" stroke="#07090c" strokeWidth="1.5" />
      </svg>

      <div className="chart-legend">
        <span className="legend-item">
          <span className="legend-swatch" style={{ background: '#38bdf8' }} />
          {lang === 'sv' ? 'Hastighet (km/h)' : 'Speed (km/h)'}
        </span>
        <span className="legend-item">
          <span className="legend-swatch" style={{ background: '#94a3b8' }} />
          {lang === 'sv' ? 'Målhastighet & höjdprofil' : 'Target Speed & Elevation'}
        </span>
        <span className="legend-item">
          <span className="legend-swatch" style={{ background: '#f59e0b' }} />
          {lang === 'sv' ? 'Växel (G1–G16)' : 'Gear (G1–G16)'}
        </span>
      </div>
    </div>
  );
};

/* ============================================================================
 * 2. Drivetrain RPM, Boost, Throttle & VEB+ Chart
 * ============================================================================ */
export const VehicleDrivetrainChart: React.FC<VehicleChartProps> = ({
  run,
  selectedIndex,
  onSelectIndex,
  units,
  lang = 'sv',
}) => {
  const samples = run.samples;
  if (samples.length === 0) return null;

  const safeIdx = Math.min(samples.length - 1, Math.max(0, selectedIndex));
  const sel = samples[safeIdx]!;
  const maxDistM = Math.max(100, samples[samples.length - 1]!.distanceM);

  const maxRpm = Math.max(
    2200,
    Math.ceil((Math.max(...samples.map((s) => s.engineRpm)) * 1.1) / 200) * 200,
  );
  const maxBoostBar = Math.max(
    2.5,
    Math.ceil(Math.max(...samples.map((s) => s.boostGaugePa / 1e5)) * 1.15 * 2) / 2,
  );

  const xOf = (distM: number) => PAD.left + (distM / maxDistM) * PLOT_W;
  const yRpm = (rpm: number) => PAD.top + PLOT_H - (Math.max(0, rpm) / maxRpm) * PLOT_H;
  const yBoost = (bar: number) =>
    PAD.top + PLOT_H - (Math.max(0, bar) / maxBoostBar) * PLOT_H;
  const yPct = (pct: number) => PAD.top + PLOT_H - Math.min(1, Math.max(0, pct)) * PLOT_H;

  const rpmPts = samples.map((s) => ({ x: xOf(s.distanceM), y: yRpm(s.engineRpm) }));
  const boostPts = samples.map((s) => ({ x: xOf(s.distanceM), y: yBoost(s.boostGaugePa / 1e5) }));
  const throtPts = samples.map((s) => ({ x: xOf(s.distanceM), y: yPct(s.throttle) }));
  const vebPts = samples.map((s) => ({ x: xOf(s.distanceM), y: yPct(s.engineBrakeCommand) }));

  const selX = xOf(sel.distanceM);

  return (
    <div className="chart-stage">
      <div
        className="mono"
        style={{
          display: 'flex',
          flexWrap: 'wrap',
          justifyContent: 'space-between',
          gap: 8,
          marginBottom: 8,
          fontSize: 12,
        }}
      >
        <span style={{ color: '#38bdf8', fontWeight: 700 }}>
          {sel.engineRpm.toFixed(0)} rpm (G{sel.gear})
        </span>
        <span style={{ color: '#f59e0b', fontWeight: 700 }}>
          Boost {(sel.boostGaugePa / 1e5).toFixed(2)} bar
        </span>
        <span style={{ color: '#10b981' }}>
          {lang === 'sv' ? 'Gas' : 'Throt'} {(sel.throttle * 100).toFixed(0)}%
        </span>
        <span style={{ color: '#f97316' }}>
          VEB {(sel.engineBrakeCommand * 100).toFixed(0)}%
        </span>
        <span style={{ color: 'var(--ink-secondary)' }}>
          {sel.engineTorqueNm.toFixed(0)} Nm ·{' '}
          {units.power === 'kW'
            ? `${(sel.enginePowerW / 1000).toFixed(0)} kW`
            : `${Units.wattsToMetricHp(sel.enginePowerW).toFixed(0)} hk`}
        </span>
      </div>

      <svg
        viewBox={`0 0 ${VB_W} ${VB_H}`}
        className="chart-svg"
        style={{ touchAction: 'none' }}
        onPointerDown={(e) => {
          e.currentTarget.setPointerCapture?.(e.pointerId);
          onSelectIndex(getPointerSampleIndex(e, run));
        }}
        onPointerMove={(e) => {
          if (e.buttons > 0 || e.pointerType === 'touch' || e.pointerType === 'pen') {
            onSelectIndex(getPointerSampleIndex(e, run));
          }
        }}
        role="img"
        aria-label={lang === 'sv' ? 'Drivlina varvtal, laddtryck och gas' : 'Drivetrain RPM, Boost and Throttle'}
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
                strokeDasharray={f === 0 ? undefined : '3 4'}
              />
              <text
                x={PAD.left - 8}
                y={y + 4}
                textAnchor="end"
                fill="#38bdf8"
                fontSize="11"
                fontFamily="var(--font-mono)"
              >
                {Math.round(maxRpm * f)}
              </text>
              <text
                x={VB_W - PAD.right + 8}
                y={y + 4}
                textAnchor="start"
                fill="#f59e0b"
                fontSize="11"
                fontFamily="var(--font-mono)"
              >
                {(maxBoostBar * f).toFixed(1)}
              </text>
            </g>
          );
        })}

        {[0, 0.25, 0.5, 0.75, 1].map((f) => (
          <text
            key={f}
            x={PAD.left + PLOT_W * f}
            y={VB_H - 10}
            textAnchor="middle"
            fill="#94a3b8"
            fontSize="11"
            fontFamily="var(--font-mono)"
          >
            {((maxDistM * f) / 1000).toFixed(1)} km
          </text>
        ))}

        <text x={14} y={14} fill="#38bdf8" fontSize="11" fontWeight="700">
          rpm
        </text>
        <text x={VB_W - 14} y={14} textAnchor="end" fill="#f59e0b" fontSize="11" fontWeight="700">
          bar
        </text>

        <path d={buildPath(throtPts)} fill="none" stroke="rgba(16,185,129,0.5)" strokeWidth="1.5" />
        <path d={buildPath(vebPts)} fill="none" stroke="rgba(249,115,22,0.75)" strokeWidth="1.8" />
        <path d={buildPath(boostPts)} fill="none" stroke="#f59e0b" strokeWidth="2.0" />
        <path d={buildPath(rpmPts)} fill="none" stroke="#38bdf8" strokeWidth="2.4" />

        <line
          x1={selX}
          y1={PAD.top}
          x2={selX}
          y2={PAD.top + PLOT_H}
          stroke="rgba(241,245,249,0.45)"
          strokeWidth="1.2"
        />
        <circle cx={selX} cy={yRpm(sel.engineRpm)} r="5" fill="#38bdf8" stroke="#07090c" strokeWidth="2" />
        <circle cx={selX} cy={yBoost(sel.boostGaugePa / 1e5)} r="4" fill="#f59e0b" stroke="#07090c" strokeWidth="1.5" />
      </svg>

      <div className="chart-legend">
        <span className="legend-item">
          <span className="legend-swatch" style={{ background: '#38bdf8' }} />
          RPM
        </span>
        <span className="legend-item">
          <span className="legend-swatch" style={{ background: '#f59e0b' }} />
          {lang === 'sv' ? 'Laddtryck (bar)' : 'Boost (bar)'}
        </span>
        <span className="legend-item">
          <span className="legend-swatch" style={{ background: '#10b981' }} />
          {lang === 'sv' ? 'Gaspådrag (%)' : 'Throttle (%)'}
        </span>
        <span className="legend-item">
          <span className="legend-swatch" style={{ background: '#f97316' }} />
          {lang === 'sv' ? 'Motorbroms / VEB (%)' : 'Engine Brake / VEB (%)'}
        </span>
      </div>
    </div>
  );
};

/* ============================================================================
 * 3. Service Brakes Thermal ODE (350 C Warn / 450 C Fade) & VEB vs Brake Power
 * ============================================================================ */
export const VehicleBrakesThermalChart: React.FC<VehicleChartProps> = ({
  run,
  selectedIndex,
  onSelectIndex,
  lang = 'sv',
}) => {
  const samples = run.samples;
  if (samples.length === 0) return null;

  const safeIdx = Math.min(samples.length - 1, Math.max(0, selectedIndex));
  const sel = samples[safeIdx]!;
  const maxDistM = Math.max(100, samples[samples.length - 1]!.distanceM);

  const peakBrakeC = Math.max(...samples.map((s) => s.serviceBrakeTempK - 273.15));
  const maxTempC = Math.max(520, Math.ceil((peakBrakeC * 1.12) / 50) * 50);

  const vebKwOf = (s: VehicleRunResult['samples'][number]) =>
    typeof s.activeVebPowerW === 'number'
      ? s.activeVebPowerW / 1000
      : s.engineBrakeCommand > 0 && s.wheelTractiveForceN < 0
        ? Math.abs(s.wheelTractiveForceN * s.speedMs) / 1000
        : 0;

  const maxBrakeKw = Math.max(
    400,
    Math.ceil(
      (Math.max(
        ...samples.map((s) => Math.max(s.serviceBrakePowerW / 1000, vebKwOf(s))),
      ) *
        1.15) /
        50,
    ) * 50,
  );

  const xOf = (distM: number) => PAD.left + (distM / maxDistM) * PLOT_W;
  const yTemp = (c: number) => PAD.top + PLOT_H - (Math.max(0, c) / maxTempC) * PLOT_H;
  const yKw = (kw: number) => PAD.top + PLOT_H - (Math.max(0, kw) / maxBrakeKw) * PLOT_H;

  const brakeTempPts = samples.map((s) => ({
    x: xOf(s.distanceM),
    y: yTemp(s.serviceBrakeTempK - 273.15),
  }));
  const coolantPts = samples.map((s) => ({
    x: xOf(s.distanceM),
    y: yTemp(s.coolantTempK - 273.15),
  }));
  const oilPts = samples.map((s) => ({
    x: xOf(s.distanceM),
    y: yTemp(s.oilTempK - 273.15),
  }));
  const vebKwPts = samples.map((s) => ({ x: xOf(s.distanceM), y: yKw(vebKwOf(s)) }));
  const svcKwPts = samples.map((s) => ({
    x: xOf(s.distanceM),
    y: yKw(s.serviceBrakePowerW / 1000),
  }));

  const yWarn350 = yTemp(350);
  const yFade450 = yTemp(450);
  const selX = xOf(sel.distanceM);
  const selBrakeC = sel.serviceBrakeTempK - 273.15;

  return (
    <div className="chart-stage">
      <div
        className="mono"
        style={{
          display: 'flex',
          flexWrap: 'wrap',
          justifyContent: 'space-between',
          gap: 8,
          marginBottom: 8,
          fontSize: 12,
        }}
      >
        <span
          style={{
            color: selBrakeC >= 450 ? '#ef4444' : selBrakeC >= 350 ? '#f59e0b' : '#f97316',
            fontWeight: 700,
          }}
        >
          {lang === 'sv' ? 'Bromstemp' : 'Brake'}: {selBrakeC.toFixed(0)} °C (
          {(sel.serviceBrakeFadeFactor * 100).toFixed(0)}%)
        </span>
        <span style={{ color: '#a855f7', fontWeight: 700 }}>
          VEB: {vebKwOf(sel).toFixed(0)} kW
        </span>
        <span style={{ color: '#fb923c', fontWeight: 700 }}>
          {lang === 'sv' ? 'Färdbroms' : 'Service'}: {(sel.serviceBrakePowerW / 1000).toFixed(0)} kW
        </span>
        <span style={{ color: '#38bdf8' }}>
          {lang === 'sv' ? 'Kylv' : 'Cool'}: {formatTempC(sel.coolantTempK, 0)}
        </span>
        <span style={{ color: '#10b981' }}>
          {lang === 'sv' ? 'Olja' : 'Oil'}: {formatTempC(sel.oilTempK, 0)}
        </span>
      </div>

      <svg
        viewBox={`0 0 ${VB_W} ${VB_H}`}
        className="chart-svg"
        style={{ touchAction: 'none' }}
        onPointerDown={(e) => {
          e.currentTarget.setPointerCapture?.(e.pointerId);
          onSelectIndex(getPointerSampleIndex(e, run));
        }}
        onPointerMove={(e) => {
          if (e.buttons > 0 || e.pointerType === 'touch' || e.pointerType === 'pen') {
            onSelectIndex(getPointerSampleIndex(e, run));
          }
        }}
        role="img"
        aria-label={lang === 'sv' ? 'Bromstemperatur och motorbromseffekt' : 'Brake Temperature and Retarding Power'}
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
                strokeDasharray={f === 0 ? undefined : '3 4'}
              />
              <text
                x={PAD.left - 8}
                y={y + 4}
                textAnchor="end"
                fill="#ef4444"
                fontSize="11"
                fontFamily="var(--font-mono)"
              >
                {Math.round(maxTempC * f)}°
              </text>
              <text
                x={VB_W - PAD.right + 8}
                y={y + 4}
                textAnchor="start"
                fill="#a855f7"
                fontSize="11"
                fontFamily="var(--font-mono)"
              >
                {Math.round(maxBrakeKw * f)}
              </text>
            </g>
          );
        })}

        {[0, 0.25, 0.5, 0.75, 1].map((f) => (
          <text
            key={f}
            x={PAD.left + PLOT_W * f}
            y={VB_H - 10}
            textAnchor="middle"
            fill="#94a3b8"
            fontSize="11"
            fontFamily="var(--font-mono)"
          >
            {((maxDistM * f) / 1000).toFixed(1)} km
          </text>
        ))}

        {/* 350 C Warning & 450 C Fade threshold lines */}
        <line
          x1={PAD.left}
          y1={yWarn350}
          x2={VB_W - PAD.right}
          y2={yWarn350}
          stroke="#f59e0b"
          strokeWidth="1.2"
          strokeDasharray="6 4"
        />
        <text
          x={PAD.left + 6}
          y={yWarn350 - 4}
          fill="#f59e0b"
          fontSize="10"
          fontWeight="700"
          fontFamily="var(--font-mono)"
        >
          350 °C {lang === 'sv' ? 'VARNING' : 'WARN'}
        </text>

        <line
          x1={PAD.left}
          y1={yFade450}
          x2={VB_W - PAD.right}
          y2={yFade450}
          stroke="#ef4444"
          strokeWidth="1.4"
          strokeDasharray="6 3"
        />
        <text
          x={PAD.left + 6}
          y={yFade450 - 4}
          fill="#ef4444"
          fontSize="10"
          fontWeight="700"
          fontFamily="var(--font-mono)"
        >
          450 °C {lang === 'sv' ? 'FADE / BROMSSVIKT' : 'BRAKE FADE'}
        </text>

        <text x={14} y={14} fill="#ef4444" fontSize="11" fontWeight="700">
          °C
        </text>
        <text x={VB_W - 14} y={14} textAnchor="end" fill="#a855f7" fontSize="11" fontWeight="700">
          kW
        </text>

        {/* VEB & Service brake power curves */}
        <path d={buildPath(vebKwPts)} fill="none" stroke="rgba(168,85,247,0.8)" strokeWidth="1.8" />
        <path d={buildPath(svcKwPts)} fill="none" stroke="rgba(251,146,60,0.75)" strokeWidth="1.8" />

        {/* Engine thermal & Brake temperature curves */}
        <path d={buildPath(coolantPts)} fill="none" stroke="#38bdf8" strokeWidth="1.5" opacity="0.85" />
        <path d={buildPath(oilPts)} fill="none" stroke="#10b981" strokeWidth="1.5" opacity="0.85" />
        <path d={buildPath(brakeTempPts)} fill="none" stroke="#ef4444" strokeWidth="2.8" />

        {/* Crosshair */}
        <line
          x1={selX}
          y1={PAD.top}
          x2={selX}
          y2={PAD.top + PLOT_H}
          stroke="rgba(241,245,249,0.45)"
          strokeWidth="1.2"
        />
        <circle cx={selX} cy={yTemp(selBrakeC)} r="5" fill="#ef4444" stroke="#07090c" strokeWidth="2" />
      </svg>

      <div className="chart-legend">
        <span className="legend-item">
          <span className="legend-swatch" style={{ background: '#ef4444' }} />
          {lang === 'sv' ? 'Bromstemperatur (°C)' : 'Brake Temp (°C)'}
        </span>
        <span className="legend-item">
          <span className="legend-swatch" style={{ background: '#a855f7' }} />
          {lang === 'sv' ? 'VEB+ bromseffekt (kW)' : 'VEB+ Retarding (kW)'}
        </span>
        <span className="legend-item">
          <span className="legend-swatch" style={{ background: '#fb923c' }} />
          {lang === 'sv' ? 'Färdbromseffekt (kW)' : 'Service Brake (kW)'}
        </span>
        <span className="legend-item">
          <span className="legend-swatch" style={{ background: '#38bdf8' }} />
          {lang === 'sv' ? 'Kylvätska / Olja' : 'Coolant / Oil'}
        </span>
      </div>
    </div>
  );
};

/* ============================================================================
 * 4. Cumulative Fuel, BSFC & First-Law / Vehicle Mechanical Energy Breakdown
 * ============================================================================ */
export const VehicleEnergyChart: React.FC<VehicleChartProps> = ({
  run,
  selectedIndex,
  onSelectIndex,
  lang = 'sv',
}) => {
  const samples = run.samples;
  if (samples.length === 0) return null;

  const safeIdx = Math.min(samples.length - 1, Math.max(0, selectedIndex));
  const sel = samples[safeIdx]!;
  const maxDistM = Math.max(100, samples[samples.length - 1]!.distanceM);
  const gaseous = isGaseousFuel(run.fuelType);

  const fuelVal = (s: VehicleRunResult['samples'][number]) =>
    gaseous ? s.cumulativeFuelKg : s.cumulativeFuelM3 * 1000;
  const fuelUnit = gaseous ? 'kg' : 'L';

  const maxFuel = Math.max(1, Math.ceil(fuelVal(samples[samples.length - 1]!) * 1.12));
  const maxBsfcGkWh = 320;

  const xOf = (distM: number) => PAD.left + (distM / maxDistM) * PLOT_W;
  const yFuel = (v: number) => PAD.top + PLOT_H - (Math.max(0, v) / maxFuel) * PLOT_H;
  const yBsfc = (g: number) =>
    PAD.top + PLOT_H - (Math.min(maxBsfcGkWh, Math.max(0, g)) / maxBsfcGkWh) * PLOT_H;

  const fuelPts = samples.map((s) => ({ x: xOf(s.distanceM), y: yFuel(fuelVal(s)) }));
  const bsfcPts = samples
    .filter((s) => s.bsfcKgPerJ !== null && s.bsfcKgPerJ * 3.6e9 < 420)
    .map((s) => ({ x: xOf(s.distanceM), y: yBsfc((s.bsfcKgPerJ ?? 0) * 3.6e9) }));

  const selX = xOf(sel.distanceM);

  const e = run.energySummary;
  const totalQ = Math.max(1, e.totalFuelEnergyJ);
  const engineBars = [
    {
      label: lang === 'sv' ? 'Bromsarbete (BTE)' : 'Brake Work (BTE)',
      j: e.engineBrakeWorkJ,
      color: '#10b981',
    },
    {
      label: lang === 'sv' ? 'Kylvärme' : 'Coolant Heat',
      j: e.engineCoolantHeatJ,
      color: '#38bdf8',
    },
    {
      label: lang === 'sv' ? 'Avgasentalpi' : 'Exhaust Heat',
      j: e.engineExhaustHeatJ,
      color: '#ef4444',
    },
    {
      label: lang === 'sv' ? 'Friktion + Pump' : 'Friction + Pumping',
      j: e.engineFrictionWorkJ + e.enginePumpingWorkJ,
      color: '#f59e0b',
    },
    {
      label: lang === 'sv' ? 'Oförbränt' : 'Unburned',
      j: e.engineUnburnedJ,
      color: '#64748b',
    },
  ];

  const passiveEngineRetardingWorkJ = e.passiveEngineRetardingWorkJ ?? 0;
  const totalRoadSinkJ = Math.max(
    1,
    e.rollingLossJ +
      e.aeroLossJ +
      e.drivelineLossJ +
      e.clutchSlipLossJ +
      e.auxiliaryWorkJ +
      e.vebRetardingWorkJ +
      passiveEngineRetardingWorkJ +
      e.serviceBrakeHeatJ +
      Math.max(0, e.deltaPotentialEnergyJ),
  );
  const vehicleBars = [
    { label: lang === 'sv' ? 'Rullmotstånd' : 'Rolling', j: e.rollingLossJ, color: '#38bdf8' },
    { label: lang === 'sv' ? 'Luftmotstånd' : 'Aero Drag', j: e.aeroLossJ, color: '#0ea5e9' },
    { label: 'VEB+', j: e.vebRetardingWorkJ, color: '#a855f7' },
    {
      label: lang === 'sv' ? 'Passiv motorbroms' : 'Passive Engine Drag',
      j: passiveEngineRetardingWorkJ,
      color: '#64748b',
    },
    { label: lang === 'sv' ? 'Färdbroms' : 'Service Brake', j: e.serviceBrakeHeatJ, color: '#ef4444' },
    {
      label: lang === 'sv' ? 'Drivlina + Koppling + Aux' : 'Driveline + Clutch + Aux',
      j: e.drivelineLossJ + e.clutchSlipLossJ + e.auxiliaryWorkJ,
      color: '#f59e0b',
    },
  ];

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
      <div className="chart-stage">
        <div
          className="mono"
          style={{
            display: 'flex',
            flexWrap: 'wrap',
            justifyContent: 'space-between',
            gap: 8,
            marginBottom: 8,
            fontSize: 12,
          }}
        >
          <span style={{ color: '#38bdf8', fontWeight: 700 }}>
            {lang === 'sv' ? 'Förbrukat' : 'Consumed'}: {fuelVal(sel).toFixed(2)} {fuelUnit}
          </span>
          <span style={{ color: '#10b981', fontWeight: 700 }}>
            BSFC: {formatBsfc(sel.bsfcKgPerJ)}
          </span>
          <span style={{ color: 'var(--ink-secondary)' }}>
            CO₂: {sel.cumulativeCo2Kg.toFixed(1)} kg
          </span>
          <span style={{ color: '#94a3b8' }}>
            1st-Law Err: {e.maxFirstLawRelativeError.toExponential(1)}
          </span>
        </div>

        <svg
          viewBox={`0 0 ${VB_W} ${VB_H}`}
          className="chart-svg"
          style={{ touchAction: 'none' }}
          onPointerDown={(e) => {
            e.currentTarget.setPointerCapture?.(e.pointerId);
            onSelectIndex(getPointerSampleIndex(e, run));
          }}
          onPointerMove={(e) => {
            if (e.buttons > 0 || e.pointerType === 'touch' || e.pointerType === 'pen') {
              onSelectIndex(getPointerSampleIndex(e, run));
            }
          }}
          role="img"
          aria-label={lang === 'sv' ? 'Bränsleförbrukning och BSFC' : 'Fuel Consumption and BSFC'}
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
                  strokeDasharray={f === 0 ? undefined : '3 4'}
                />
                <text
                  x={PAD.left - 8}
                  y={y + 4}
                  textAnchor="end"
                  fill="#38bdf8"
                  fontSize="11"
                  fontFamily="var(--font-mono)"
                >
                  {(maxFuel * f).toFixed(1)}
                </text>
                <text
                  x={VB_W - PAD.right + 8}
                  y={y + 4}
                  textAnchor="start"
                  fill="#10b981"
                  fontSize="11"
                  fontFamily="var(--font-mono)"
                >
                  {Math.round(maxBsfcGkWh * f)}
                </text>
              </g>
            );
          })}

          {[0, 0.25, 0.5, 0.75, 1].map((f) => (
            <text
              key={f}
              x={PAD.left + PLOT_W * f}
              y={VB_H - 10}
              textAnchor="middle"
              fill="#94a3b8"
              fontSize="11"
              fontFamily="var(--font-mono)"
            >
              {((maxDistM * f) / 1000).toFixed(1)} km
            </text>
          ))}

          <text x={14} y={14} fill="#38bdf8" fontSize="11" fontWeight="700">
            {fuelUnit}
          </text>
          <text x={VB_W - 14} y={14} textAnchor="end" fill="#10b981" fontSize="11" fontWeight="700">
            g/kWh
          </text>

          <path d={buildPath(bsfcPts)} fill="none" stroke="rgba(16,185,129,0.75)" strokeWidth="1.6" />
          <path d={buildPath(fuelPts)} fill="none" stroke="#38bdf8" strokeWidth="2.6" />

          <line
            x1={selX}
            y1={PAD.top}
            x2={selX}
            y2={PAD.top + PLOT_H}
            stroke="rgba(241,245,249,0.45)"
            strokeWidth="1.2"
          />
          <circle cx={selX} cy={yFuel(fuelVal(sel))} r="5" fill="#38bdf8" stroke="#07090c" strokeWidth="2" />
        </svg>
      </div>

      {/* First-Law Engine Energy Breakdown */}
      <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
        <div className="field-label">
          <span>{lang === 'sv' ? '1:a huvudsatsen — Bränsleenergi' : 'First-Law Fuel Energy Balance'}</span>
          <span className="mono">{(totalQ / 3.6e6).toFixed(1)} kWh</span>
        </div>
        <div
          style={{
            display: 'flex',
            height: 16,
            borderRadius: 6,
            overflow: 'hidden',
            background: 'var(--surface-inset)',
            border: '1px solid var(--border-subtle)',
          }}
        >
          {engineBars.map((b) => (
            <div
              key={b.label}
              title={`${b.label}: ${((b.j / totalQ) * 100).toFixed(1)}%`}
              style={{
                width: `${Math.max(0, (b.j / totalQ) * 100)}%`,
                background: b.color,
              }}
            />
          ))}
        </div>
        <div className="chart-legend">
          {engineBars.map((b) => (
            <span key={b.label} className="legend-item mono" style={{ fontSize: 11 }}>
              <span className="legend-swatch" style={{ background: b.color }} />
              {b.label} {((b.j / totalQ) * 100).toFixed(1)}%
            </span>
          ))}
        </div>

        <div className="field-label" style={{ marginTop: 6 }}>
          <span>{lang === 'sv' ? 'Fordonsförluster & bromsenergi' : 'Vehicle Loads & Retarding Energy'}</span>
          <span className="mono">{(totalRoadSinkJ / 3.6e6).toFixed(1)} kWh</span>
        </div>
        <div
          style={{
            display: 'flex',
            height: 16,
            borderRadius: 6,
            overflow: 'hidden',
            background: 'var(--surface-inset)',
            border: '1px solid var(--border-subtle)',
          }}
        >
          {vehicleBars.map((b) => (
            <div
              key={b.label}
              title={`${b.label}: ${(b.j / 3.6e6).toFixed(1)} kWh`}
              style={{
                width: `${Math.max(0, (b.j / totalRoadSinkJ) * 100)}%`,
                background: b.color,
              }}
            />
          ))}
        </div>
        <div className="chart-legend">
          {vehicleBars.map((b) => (
            <span key={b.label} className="legend-item mono" style={{ fontSize: 11 }}>
              <span className="legend-swatch" style={{ background: b.color }} />
              {b.label} {(b.j / 3.6e6).toFixed(1)} kWh
            </span>
          ))}
        </div>
      </div>
    </div>
  );
};
