import React, { useMemo, useState } from 'react';
import { EcuSurface3DCanvas } from '../components/charts/EcuSurface3DCanvas';
import { PowerTorqueChart } from '../components/charts/PerformanceCharts';
import { PrecisionSlider } from '../components/PrecisionSlider';
import type { Dict } from '../i18n';
import {
  FUEL_SPECS,
  generateDefaultEcuCalibration,
  runWotSweep,
  scaleMap2D,
  smoothMap2D,
} from '../sim';
import type {
  DynoSweepResult,
  EcuCalibration,
  EngineConfig,
} from '../sim/types';
import {
  formatBsfc,
  formatPowerDual,
  formatPressure,
  formatTempC,
  Units,
  type UnitPreferences,
} from '../utils/units';

type EcuMapKey =
  | 'fuelMap'
  | 'boostMap'
  | 'timingMap'
  | 'railPressureMap'
  | 'lambdaMap'
  | 'torqueLimit'
  | 'throttleResponse'
  | 'engineBrake'
  | 'thermalDerating';

export interface EcuTuningViewProps {
  dict: Dict;
  units: UnitPreferences;
  config: EngineConfig;
  sweep: DynoSweepResult;
  hasUnsavedChanges: boolean;
  onChange: (next: EngineConfig) => void;
  onSave: () => void;
}

interface Map2DMeta {
  field:
    | 'fuelMapKg'
    | 'boostTargetMapPa'
    | 'timingMapDegBTDC'
    | 'railPressureMapPa'
    | 'lambdaTargetMap';
  unit: string;
  minSi: number;
  maxSi: number;
  toDisplay: (si: number) => number;
  format: (si: number) => string;
  stepDelta: (si: number, pct: number) => number;
}

function getMap2DMeta(key: EcuMapKey, config: EngineConfig): Map2DMeta | null {
  const isSI = (FUEL_SPECS[config.fuelType] ?? FUEL_SPECS.diesel).cycleType === 'spark_ignition';
  switch (key) {
    case 'fuelMap':
      return {
        field: 'fuelMapKg',
        unit: 'mg',
        minSi: 0.000005,
        maxSi: 0.00062,
        toDisplay: (si) => Units.kgToMg(si),
        format: (si) => Units.kgToMg(si).toFixed(0),
        stepDelta: (si, pct) => Math.max(0.000005, si * (1 + pct)),
      };
    case 'boostMap':
      return {
        field: 'boostTargetMapPa',
        unit: 'bar',
        minSi: 0,
        maxSi: 3.6e5,
        toDisplay: (si) => Units.paToBar(si),
        format: (si) => Units.paToBar(si).toFixed(2),
        stepDelta: (si, pct) => Math.max(0, si === 0 && pct > 0 ? 0.1e5 : si * (1 + pct)),
      };
    case 'timingMap':
      return {
        field: 'timingMapDegBTDC',
        unit: '°',
        minSi: -4,
        maxSi: isSI ? 40 : 18,
        toDisplay: (si) => si,
        format: (si) => si.toFixed(1),
        stepDelta: (si, pct) => si + (pct > 0 ? (Math.abs(pct) >= 0.04 ? 1.0 : 0.5) : Math.abs(pct) >= 0.04 ? -1.0 : -0.5),
      };
    case 'railPressureMap':
      return {
        field: 'railPressureMapPa',
        unit: 'bar',
        minSi: isSI ? 3e5 : 400e5,
        maxSi: isSI ? 500e5 : 3200e5,
        toDisplay: (si) => Units.paToBar(si),
        format: (si) => Units.paToBar(si).toFixed(0),
        stepDelta: (si, pct) => si * (1 + pct),
      };
    case 'lambdaMap': {
      const isH2 = config.fuelType === 'hydrogen';
      return {
        field: 'lambdaTargetMap',
        unit: 'λ',
        minSi: isH2 ? 1.2 : isSI ? 0.72 : 1.05,
        maxSi: isH2 ? 4.8 : isSI ? 1.35 : 2.6,
        toDisplay: (si) => si,
        format: (si) => si.toFixed(2),
        stepDelta: (si, pct) => si + (pct > 0 ? (Math.abs(pct) >= 0.04 ? 0.05 : 0.02) : Math.abs(pct) >= 0.04 ? -0.05 : -0.02),
      };
    }
    default:
      return null;
  }
}

function heatTint(val: number, min: number, max: number): string {
  const t = Math.min(1, Math.max(0, (val - min) / Math.max(1e-9, max - min)));
  if (t < 0.35) return `rgba(14, 116, 144, ${(0.22 + t * 0.6).toFixed(2)})`;
  if (t < 0.7) return `rgba(16, 185, 129, ${(0.2 + (t - 0.35) * 0.7).toFixed(2)})`;
  return `rgba(245, 158, 11, ${(0.22 + (t - 0.7) * 0.9).toFixed(2)})`;
}

export const EcuTuningView: React.FC<EcuTuningViewProps> = ({
  dict,
  units,
  config,
  sweep,
  hasUnsavedChanges,
  onChange,
  onSave,
}) => {
  const [selectedMap, setSelectedMap] = useState<EcuMapKey>('fuelMap');
  const [viewMode, setViewMode] = useState<'2d' | '3d'>('2d');
  const [selectedCell, setSelectedCell] = useState<{ r: number; c: number }>({ r: 4, c: 5 });

  // Active calibration (shows generated stock preview even while disabled so user can inspect maps immediately)
  const ecu: EcuCalibration = useMemo(
    () => config.ecuCalibration ?? generateDefaultEcuCalibration(config),
    [config],
  );

  // Stock baseline sweep (same hardware, ECU maps disabled) for live engineering delta panel
  const stockSweep = useMemo(() => {
    if (!config.ecuCalibration?.enabled) return sweep;
    return runWotSweep({
      ...config,
      ecuCalibration: { ...config.ecuCalibration, enabled: false },
    });
  }, [config, sweep]);

  const commitEcu = (nextEcu: EcuCalibration) => {
    onChange({
      ...config,
      ecuCalibration: nextEcu,
      updatedAt: Date.now(),
    });
  };

  const handleToggleEnabled = () => {
    const base = config.ecuCalibration ?? generateDefaultEcuCalibration(config);
    commitEcu({ ...base, enabled: !base.enabled });
  };

  const handleResetStock = () => {
    const fresh = generateDefaultEcuCalibration(config);
    commitEcu({ ...fresh, enabled: ecu.enabled });
  };

  const meta2d = getMap2DMeta(selectedMap, config);
  const current2DGrid = meta2d ? ecu[meta2d.field] : null;

  const gridRange = useMemo(() => {
    if (!current2DGrid) return { min: 0, max: 1 };
    let mn = Infinity;
    let mx = -Infinity;
    for (const row of current2DGrid) {
      for (const v of row) {
        if (v < mn) mn = v;
        if (v > mx) mx = v;
      }
    }
    return { min: mn, max: mx };
  }, [current2DGrid]);

  const mutateSelectedCell = (pct: number) => {
    if (!meta2d || !current2DGrid) return;
    const baseEcu = config.ecuCalibration ?? generateDefaultEcuCalibration(config);
    const nextGrid = current2DGrid.map((row, ri) =>
      row.map((val, ci) => {
        if (ri !== selectedCell.r || ci !== selectedCell.c) return val;
        const proposed = meta2d.stepDelta(val, pct);
        return Math.min(meta2d.maxSi, Math.max(meta2d.minSi, proposed));
      }),
    );
    commitEcu({
      ...baseEcu,
      enabled: true,
      [meta2d.field]: nextGrid,
    });
  };

  const mutateWholeMap = (action: 'smooth' | 'scaleUp' | 'scaleDown') => {
    if (!meta2d || !current2DGrid) return;
    const baseEcu = config.ecuCalibration ?? generateDefaultEcuCalibration(config);
    const nextGrid =
      action === 'smooth'
        ? smoothMap2D(current2DGrid, meta2d.minSi, meta2d.maxSi)
        : scaleMap2D(
            current2DGrid,
            action === 'scaleUp' ? 1.05 : 0.95,
            meta2d.minSi,
            meta2d.maxSi,
          );
    commitEcu({
      ...baseEcu,
      enabled: true,
      [meta2d.field]: nextGrid,
    });
  };

  const mutateCurve1D = (
    field: 'torqueLimitNm' | 'throttleResponseCurve' | 'engineBrakeMapFraction',
    index: number,
    value: number,
  ) => {
    const baseEcu = config.ecuCalibration ?? generateDefaultEcuCalibration(config);
    const arr = [...baseEcu[field]];
    arr[index] = value;
    commitEcu({
      ...baseEcu,
      enabled: true,
      [field]: arr,
    });
  };

  const selectedRawVal =
    current2DGrid?.[selectedCell.r]?.[selectedCell.c] ?? 0;

  const deltaPowerW = sweep.peakPower.powerW - stockSweep.peakPower.powerW;
  const deltaTorqueNm = sweep.peakTorque.torqueNm - stockSweep.peakTorque.torqueNm;
  const deltaBsfcGkWh =
    (sweep.bestBsfc.bsfcKgPerJ - stockSweep.bestBsfc.bsfcKgPerJ) * 3.6e9;
  const deltaPcpBar =
    (sweep.maxPeakCylinderPressurePa - stockSweep.maxPeakCylinderPressurePa) / 1e5;
  const deltaEgtK = sweep.maxExhaustTempK - stockSweep.maxExhaustTempK;

  const formatSigned = (v: number, dec = 0, unit = '') =>
    `${v >= 0 ? '+' : ''}${v.toFixed(dec)}${unit ? ` ${unit}` : ''}`;

  const turboHealthLabel =
    sweep.hasCompressorSurge
      ? 'SURGE'
      : sweep.hasTurboOverspeed
        ? 'OVERSPEED'
        : sweep.hasCompressorChoke
          ? 'CHOKE'
          : 'OK';

  return (
    <div>
      <div className="page-header">
        <div>
          <h1 className="page-title">{dict.ecu.title}</h1>
          <p className="page-subtitle">
            {dict.ecu.subtitle} · <strong>{config.name}</strong>
          </p>
        </div>

        <div className="btn-row">
          <button
            type="button"
            id="btn-ecu-toggle"
            className={`btn ${ecu.enabled ? 'btn-primary' : ''}`}
            onClick={handleToggleEnabled}
          >
            {ecu.enabled ? dict.ecu.enabledBadge : dict.ecu.enableCustom}
          </button>
          <button
            type="button"
            id="btn-ecu-reset"
            className="btn"
            onClick={handleResetStock}
          >
            {dict.ecu.resetStock}
          </button>
          <button
            type="button"
            id="btn-ecu-save"
            className="btn btn-secondary"
            onClick={onSave}
          >
            {dict.ecu.saveEngine}
            {hasUnsavedChanges ? ' *' : ''}
          </button>
        </div>
      </div>

      <div className="ecu-layout">
        {/* LEFT: Map Selector + 2D Table / 3D Surface Editor */}
        <div className="panel" style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
          <div
            style={{
              display: 'flex',
              flexWrap: 'wrap',
              justifyContent: 'space-between',
              alignItems: 'center',
              gap: 10,
            }}
          >
            <div style={{ flex: '1 1 260px' }}>
              <label htmlFor="select-ecu-map" className="field-label" style={{ marginBottom: 4 }}>
                {dict.ecu.selectMap}
              </label>
              <select
                id="select-ecu-map"
                className="select-input"
                value={selectedMap}
                onChange={(e) => setSelectedMap(e.target.value as EcuMapKey)}
              >
                <option value="fuelMap">{dict.ecu.maps.fuelMap}</option>
                <option value="boostMap">{dict.ecu.maps.boostMap}</option>
                <option value="timingMap">{dict.ecu.maps.timingMap}</option>
                <option value="railPressureMap">{dict.ecu.maps.railPressureMap}</option>
                <option value="lambdaMap">{dict.ecu.maps.lambdaMap}</option>
                <option value="torqueLimit">{dict.ecu.maps.torqueLimit}</option>
                <option value="throttleResponse">{dict.ecu.maps.throttleResponse}</option>
                <option value="engineBrake">{dict.ecu.maps.engineBrake}</option>
                <option value="thermalDerating">{dict.ecu.maps.thermalDerating}</option>
              </select>
            </div>

            {meta2d && (
              <div className="segmented" style={{ alignSelf: 'flex-end' }}>
                <button
                  type="button"
                  id="btn-ecu-view-2d"
                  className={`segmented-btn ${viewMode === '2d' ? 'active' : ''}`}
                  onClick={() => setViewMode('2d')}
                >
                  {dict.ecu.view2d}
                </button>
                <button
                  type="button"
                  id="btn-ecu-view-3d"
                  className={`segmented-btn ${viewMode === '3d' ? 'active' : ''}`}
                  onClick={() => setViewMode('3d')}
                >
                  {dict.ecu.view3d}
                </button>
              </div>
            )}
          </div>

          {/* 2D TABLE OR 3D SURFACE */}
          {meta2d && current2DGrid && (
            <>
              {viewMode === '2d' ? (
                <div className="ecu-table-wrap">
                  <table className="ecu-table" data-testid="ecu-2d-table">
                    <thead>
                      <tr>
                        <th>RPM \ Load</th>
                        {ecu.loadAxis.map((ld, ci) => (
                          <th key={ci}>{Math.round(ld * 100)}%</th>
                        ))}
                      </tr>
                    </thead>
                    <tbody>
                      {ecu.rpmAxis.map((rpm, ri) => (
                        <tr key={ri}>
                          <td className="ecu-rpm-cell">{rpm}</td>
                          {ecu.loadAxis.map((_, ci) => {
                            const rawVal = current2DGrid[ri]?.[ci] ?? 0;
                            const isSel = selectedCell.r === ri && selectedCell.c === ci;
                            return (
                              <td key={ci}>
                                <button
                                  type="button"
                                  data-testid={`ecu-cell-${ri}-${ci}`}
                                  className={`ecu-cell-btn ${isSel ? 'selected' : ''}`}
                                  style={{
                                    background: heatTint(rawVal, gridRange.min, gridRange.max),
                                  }}
                                  onClick={() => setSelectedCell({ r: ri, c: ci })}
                                >
                                  {meta2d.format(rawVal)}
                                </button>
                              </td>
                            );
                          })}
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              ) : (
                <EcuSurface3DCanvas
                  rpmAxis={ecu.rpmAxis}
                  loadAxis={ecu.loadAxis}
                  values={current2DGrid}
                  unit={meta2d.unit}
                  formatValue={meta2d.format}
                  selectedCell={selectedCell}
                  onSelectCell={(r, c) => setSelectedCell({ r, c })}
                  dragHint={dict.ecu.dragHint3d}
                />
              )}

              {/* Selected Cell Precision Editor Toolbar (works seamlessly for both 2D & 3D views) */}
              <div
                style={{
                  padding: 12,
                  borderRadius: 'var(--radius-sm)',
                  background: 'var(--surface-inset)',
                  border: '1px solid var(--border-subtle)',
                  display: 'flex',
                  flexDirection: 'column',
                  gap: 10,
                }}
              >
                <div
                  className="mono"
                  style={{
                    display: 'flex',
                    flexWrap: 'wrap',
                    justifyContent: 'space-between',
                    gap: 8,
                    fontSize: 13,
                  }}
                >
                  <span>
                    {dict.ecu.cellEditor.selectedCell}:{' '}
                    <strong style={{ color: 'var(--accent-amber)' }}>
                      {ecu.rpmAxis[selectedCell.r]} rpm ·{' '}
                      {Math.round((ecu.loadAxis[selectedCell.c] ?? 1) * 100)}%
                    </strong>
                  </span>
                  <span data-testid="ecu-selected-cell-value">
                    {dict.ecu.cellEditor.valueLabel}:{' '}
                    <strong style={{ color: 'var(--accent-cyan)' }}>
                      {meta2d.format(selectedRawVal)} {meta2d.unit}
                    </strong>
                  </span>
                </div>

                <div className="btn-row">
                  <button
                    type="button"
                    id="btn-ecu-cell-down-5"
                    className="btn btn-sm"
                    onClick={() => mutateSelectedCell(-0.05)}
                  >
                    −5 %
                  </button>
                  <button
                    type="button"
                    id="btn-ecu-cell-down-1"
                    className="btn btn-sm"
                    onClick={() => mutateSelectedCell(-0.01)}
                  >
                    −1 %
                  </button>
                  <button
                    type="button"
                    id="btn-ecu-cell-up-1"
                    className="btn btn-sm"
                    onClick={() => mutateSelectedCell(0.01)}
                  >
                    +1 %
                  </button>
                  <button
                    type="button"
                    id="btn-ecu-cell-up-5"
                    className="btn btn-sm btn-primary"
                    onClick={() => mutateSelectedCell(0.05)}
                  >
                    +5 %
                  </button>
                  <button
                    type="button"
                    id="btn-ecu-smooth"
                    className="btn btn-sm"
                    onClick={() => mutateWholeMap('smooth')}
                  >
                    {dict.ecu.cellEditor.smoothMap}
                  </button>
                  <button
                    type="button"
                    id="btn-ecu-scale-down"
                    className="btn btn-sm"
                    onClick={() => mutateWholeMap('scaleDown')}
                  >
                    {dict.ecu.cellEditor.scaleDown}
                  </button>
                  <button
                    type="button"
                    id="btn-ecu-scale-up"
                    className="btn btn-sm"
                    onClick={() => mutateWholeMap('scaleUp')}
                  >
                    {dict.ecu.cellEditor.scaleUp}
                  </button>
                </div>
              </div>
            </>
          )}

          {/* 1D CURVES: TORQUE LIMITER */}
          {selectedMap === 'torqueLimit' && (
            <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
              {ecu.rpmAxis.map((rpm, i) => (
                <PrecisionSlider
                  key={rpm}
                  id={`ecu-tqlim-${i}`}
                  label={`${rpm} rpm`}
                  value={ecu.torqueLimitNm[i] ?? 2500}
                  min={400}
                  max={6000}
                  step={50}
                  unit="Nm"
                  onChange={(v) => mutateCurve1D('torqueLimitNm', i, v)}
                />
              ))}
            </div>
          )}

          {/* 1D CURVES: THROTTLE RESPONSE */}
          {selectedMap === 'throttleResponse' && (
            <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
              {ecu.loadAxis.map((pedal, i) => (
                <PrecisionSlider
                  key={pedal}
                  id={`ecu-throt-${i}`}
                  label={`Pedal ${Math.round(pedal * 100)}%`}
                  value={(ecu.throttleResponseCurve[i] ?? pedal) * 100}
                  min={0}
                  max={100}
                  step={2}
                  unit="%"
                  onChange={(v) => mutateCurve1D('throttleResponseCurve', i, v / 100)}
                />
              ))}
            </div>
          )}

          {/* 1D CURVES: ENGINE BRAKE */}
          {selectedMap === 'engineBrake' && (
            <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
              {ecu.rpmAxis.map((rpm, i) => (
                <PrecisionSlider
                  key={rpm}
                  id={`ecu-brake-${i}`}
                  label={`${rpm} rpm`}
                  value={(ecu.engineBrakeMapFraction[i] ?? 0.8) * 100}
                  min={0}
                  max={100}
                  step={5}
                  unit="%"
                  onChange={(v) => mutateCurve1D('engineBrakeMapFraction', i, v / 100)}
                />
              ))}
            </div>
          )}

          {/* THERMAL PROTECTION DERATING */}
          {selectedMap === 'thermalDerating' && (
            <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
              <button
                type="button"
                id="btn-ecu-derate-toggle"
                className={`btn ${ecu.thermalDerating.enabled ? 'btn-primary' : ''}`}
                onClick={() =>
                  commitEcu({
                    ...ecu,
                    enabled: true,
                    thermalDerating: {
                      ...ecu.thermalDerating,
                      enabled: !ecu.thermalDerating.enabled,
                    },
                  })
                }
              >
                {dict.ecu.derating.enabled}: {ecu.thermalDerating.enabled ? 'ON' : 'OFF'}
              </button>

              <PrecisionSlider
                id="slider-derate-coolant-start"
                label={dict.ecu.derating.coolantStart}
                value={ecu.thermalDerating.coolantStartK - 273.15}
                min={90}
                max={115}
                step={1}
                unit="°C"
                onChange={(v) =>
                  commitEcu({
                    ...ecu,
                    enabled: true,
                    thermalDerating: {
                      ...ecu.thermalDerating,
                      coolantStartK: v + 273.15,
                    },
                  })
                }
              />

              <PrecisionSlider
                id="slider-derate-coolant-max"
                label={dict.ecu.derating.coolantMax}
                value={ecu.thermalDerating.coolantFullCutK - 273.15}
                min={102}
                max={130}
                step={1}
                unit="°C"
                onChange={(v) =>
                  commitEcu({
                    ...ecu,
                    enabled: true,
                    thermalDerating: {
                      ...ecu.thermalDerating,
                      coolantFullCutK: Math.max(ecu.thermalDerating.coolantStartK + 4, v + 273.15),
                    },
                  })
                }
              />

              <PrecisionSlider
                id="slider-derate-egt-start"
                label={dict.ecu.derating.egtStart}
                value={ecu.thermalDerating.egtStartK - 273.15}
                min={650}
                max={980}
                step={10}
                unit="°C"
                onChange={(v) =>
                  commitEcu({
                    ...ecu,
                    enabled: true,
                    thermalDerating: {
                      ...ecu.thermalDerating,
                      egtStartK: v + 273.15,
                    },
                  })
                }
              />

              <PrecisionSlider
                id="slider-derate-min-factor"
                label={dict.ecu.derating.minFactor}
                value={(1 - ecu.thermalDerating.coolantMaxCutFraction) * 100}
                min={35}
                max={90}
                step={5}
                unit="%"
                onChange={(v) =>
                  commitEcu({
                    ...ecu,
                    enabled: true,
                    thermalDerating: {
                      ...ecu.thermalDerating,
                      coolantMaxCutFraction: Math.max(0.1, Math.min(0.65, 1 - v / 100)),
                      egtMaxCutFraction: Math.max(0.1, Math.min(0.65, 1 - v / 100)),
                    },
                  })
                }
              />
            </div>
          )}
        </div>

        {/* RIGHT: Live Engineering Consequence Panel */}
        <div style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
          <div className="panel">
            <div className="panel-header">
              <h2 className="panel-title">{dict.ecu.impact.title}</h2>
              <span
                className={`badge ${
                  sweep.overallStatus === 'critical'
                    ? 'badge-critical'
                    : sweep.overallStatus === 'warning'
                      ? 'badge-warning'
                      : 'badge-ok'
                }`}
              >
                {sweep.overallStatus.toUpperCase()}
              </span>
            </div>

            <div className="two-col-grid" style={{ gap: 10 }}>
              <div className="kpi-card">
                <span className="kpi-label">{dict.ecu.impact.peakPower}</span>
                <span className="kpi-value" style={{ color: 'var(--accent-cyan)', fontSize: 18 }}>
                  {formatPowerDual(sweep.peakPower.powerW, units.power)}
                </span>
                <span className="kpi-sub mono">
                  Δ {formatSigned(deltaPowerW / 1000, 1, 'kW')}
                </span>
              </div>

              <div className="kpi-card">
                <span className="kpi-label">{dict.ecu.impact.peakTorque}</span>
                <span className="kpi-value" style={{ color: 'var(--accent-amber)', fontSize: 18 }}>
                  {sweep.peakTorque.torqueNm.toFixed(0)} Nm
                </span>
                <span className="kpi-sub mono">
                  Δ {formatSigned(deltaTorqueNm, 0, 'Nm')}
                </span>
              </div>

              <div className="kpi-card">
                <span className="kpi-label">{dict.ecu.impact.bestBsfc}</span>
                <span className="kpi-value" style={{ color: 'var(--accent-emerald)', fontSize: 18 }}>
                  {formatBsfc(sweep.bestBsfc.bsfcKgPerJ)}
                </span>
                <span className="kpi-sub mono">
                  Δ {formatSigned(deltaBsfcGkWh, 1, 'g/kWh')}
                </span>
              </div>

              <div className="kpi-card">
                <span className="kpi-label">{dict.ecu.impact.maxPcp}</span>
                <span className="kpi-value" style={{ fontSize: 18 }}>
                  {formatPressure(sweep.maxPeakCylinderPressurePa, units.pressure, 0)}
                </span>
                <span className="kpi-sub mono">
                  Δ {formatSigned(deltaPcpBar, 1, 'bar')}
                </span>
              </div>

              <div className="kpi-card">
                <span className="kpi-label">{dict.ecu.impact.maxEgt}</span>
                <span className="kpi-value" style={{ fontSize: 18 }}>
                  {formatTempC(sweep.maxExhaustTempK)}
                </span>
                <span className="kpi-sub mono">
                  Δ {formatSigned(deltaEgtK, 0, '°C')}
                </span>
              </div>

              <div className="kpi-card">
                <span className="kpi-label">{dict.ecu.impact.turboHealth}</span>
                <span
                  className="kpi-value"
                  style={{
                    fontSize: 18,
                    color:
                      turboHealthLabel === 'OK'
                        ? 'var(--accent-emerald)'
                        : turboHealthLabel === 'CHOKE'
                          ? 'var(--accent-warning)'
                          : 'var(--accent-critical)',
                  }}
                >
                  {turboHealthLabel}
                </span>
                <span className="kpi-sub mono">
                  {dict.ecu.impact.knockIndex}: {sweep.maxKnockIndex.toFixed(2)}
                </span>
              </div>
            </div>

            <p className="field-hint" style={{ marginTop: 10 }}>
              {dict.ecu.impact.warningNote}
            </p>
          </div>

          <div className="panel">
            <div className="panel-header">
              <h2 className="panel-title">{dict.designer.charts.powerTorque}</h2>
              <span className="badge badge-neutral">
                {ecu.enabled ? dict.ecu.enabledBadge : dict.ecu.stockBadge}
              </span>
            </div>
            <PowerTorqueChart sweep={sweep} units={units} />
          </div>
        </div>
      </div>
    </div>
  );
};
