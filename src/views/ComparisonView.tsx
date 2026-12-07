import React, { useMemo, useState } from 'react';
import { ComparisonOverlayChart } from '../components/charts/PerformanceCharts';
import type { Dict } from '../i18n';
import { runWotSweep } from '../sim';
import type { EngineConfig } from '../sim/types';
import {
  formatBsfc,
  formatPowerDual,
  formatPressure,
  Units,
  type UnitPreferences,
} from '../utils/units';

export interface ComparisonViewProps {
  dict: Dict;
  units: UnitPreferences;
  allEngines: EngineConfig[];
  selectedIds: string[];
  onToggleId: (id: string) => void;
}

const SERIES_COLORS = ['#f59e0b', '#38bdf8', '#10b981', '#f43f5e'];

export const ComparisonView: React.FC<ComparisonViewProps> = ({
  dict,
  units,
  allEngines,
  selectedIds,
  onToggleId,
}) => {
  const [chartMetric, setChartMetric] = useState<'torque' | 'power' | 'bsfc'>('torque');

  const selectedEngines = useMemo(
    () =>
      selectedIds
        .map((id) => allEngines.find((e) => e.id === id))
        .filter((e): e is EngineConfig => Boolean(e)),
    [allEngines, selectedIds],
  );

  const sweeps = useMemo(
    () => selectedEngines.map((eng) => ({ eng, sweep: runWotSweep(eng) })),
    [selectedEngines],
  );

  return (
    <div>
      <div className="page-header">
        <div>
          <h1 className="page-title">{dict.compare.title}</h1>
          <p className="page-subtitle">{dict.compare.subtitle}</p>
        </div>
      </div>

      {/* Engine selector chips */}
      <div className="panel" style={{ marginBottom: 16 }}>
        <div className="panel-header">
          <h2 className="panel-title">{dict.compare.selectPrompt}</h2>
          <span className="mono" style={{ fontSize: 12, color: 'var(--ink-secondary)' }}>
            {selectedEngines.length} / 4
          </span>
        </div>
        <div className="btn-row">
          {allEngines.map((eng) => {
            const idx = selectedIds.indexOf(eng.id);
            const active = idx >= 0;
            const color = active ? SERIES_COLORS[idx % SERIES_COLORS.length] : undefined;
            return (
              <button
                key={eng.id}
                type="button"
                className={`btn btn-sm ${active ? 'btn-primary' : ''}`}
                style={
                  active && color
                    ? {
                        background: 'var(--surface-machined)',
                        color: 'var(--ink-primary)',
                        borderColor: color,
                      }
                    : undefined
                }
                disabled={!active && selectedIds.length >= 4}
                onClick={() => onToggleId(eng.id)}
              >
                {active && (
                  <span
                    style={{
                      width: 10,
                      height: 10,
                      borderRadius: '50%',
                      background: color,
                      display: 'inline-block',
                    }}
                  />
                )}
                {eng.name}
              </button>
            );
          })}
        </div>
      </div>

      {sweeps.length < 2 ? (
        <div className="panel">
          <p style={{ margin: 0, color: 'var(--ink-secondary)' }}>{dict.compare.needTwo}</p>
        </div>
      ) : (
        <div style={{ display: 'flex', flexDirection: 'column', gap: 16 }}>
          <div className="panel">
            <div className="segmented" style={{ marginBottom: 12 }}>
              <button
                type="button"
                className={`segmented-btn ${chartMetric === 'torque' ? 'active' : ''}`}
                onClick={() => setChartMetric('torque')}
              >
                {dict.common.metrics.torque} (Nm)
              </button>
              <button
                type="button"
                className={`segmented-btn ${chartMetric === 'power' ? 'active' : ''}`}
                onClick={() => setChartMetric('power')}
              >
                {dict.common.metrics.power} ({units.power})
              </button>
              <button
                type="button"
                className={`segmented-btn ${chartMetric === 'bsfc' ? 'active' : ''}`}
                onClick={() => setChartMetric('bsfc')}
              >
                {dict.common.metrics.bsfc} (g/kWh)
              </button>
            </div>

            <ComparisonOverlayChart
              sweeps={sweeps.map((s) => s.sweep)}
              metric={chartMetric}
              units={units}
            />
          </div>

          <div className="panel">
            <div className="data-table-wrap">
              <table className="data-table" data-testid="comparison-table">
                <thead>
                  <tr>
                    <th>{dict.compare.metric}</th>
                    {sweeps.map(({ eng }, idx) => (
                      <th key={eng.id} style={{ color: SERIES_COLORS[idx % SERIES_COLORS.length] }}>
                        {eng.name}
                      </th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  <tr>
                    <td>{dict.compare.layout}</td>
                    {sweeps.map(({ eng }) => (
                      <td key={eng.id} className="mono-cell">
                        {eng.layout} ({eng.cylinders} cyl)
                      </td>
                    ))}
                  </tr>
                  <tr>
                    <td>{dict.compare.displacement}</td>
                    {sweeps.map(({ eng, sweep }) => (
                      <td key={eng.id} className="mono-cell">
                        {Units.m3ToLiters(sweep.geometry.totalDisplacementM3).toFixed(2)} L
                      </td>
                    ))}
                  </tr>
                  <tr>
                    <td>{dict.compare.fuel}</td>
                    {sweeps.map(({ eng }) => (
                      <td key={eng.id}>{dict.designer.fuels[eng.fuelType]}</td>
                    ))}
                  </tr>
                  <tr>
                    <td>{dict.compare.peakPower}</td>
                    {sweeps.map(({ eng, sweep }) => (
                      <td key={eng.id} className="mono-cell" style={{ color: 'var(--accent-cyan)', fontWeight: 700 }}>
                        {formatPowerDual(sweep.peakPower.powerW, units.power)} @ {sweep.peakPower.rpm}
                      </td>
                    ))}
                  </tr>
                  <tr>
                    <td>{dict.compare.specificPower}</td>
                    {sweeps.map(({ eng, sweep }) => {
                      const kwPerL =
                        sweep.peakPower.powerW / 1000 / (sweep.geometry.totalDisplacementM3 * 1000);
                      return (
                        <td key={eng.id} className="mono-cell">
                          {kwPerL.toFixed(1)} kW/L
                        </td>
                      );
                    })}
                  </tr>
                  <tr>
                    <td>{dict.compare.peakTorque}</td>
                    {sweeps.map(({ eng, sweep }) => (
                      <td key={eng.id} className="mono-cell" style={{ color: 'var(--accent-amber)', fontWeight: 700 }}>
                        {sweep.peakTorque.torqueNm.toFixed(0)} Nm @ {sweep.peakTorque.rpm}
                      </td>
                    ))}
                  </tr>
                  <tr>
                    <td>{dict.compare.peakBmep}</td>
                    {sweeps.map(({ eng, sweep }) => (
                      <td key={eng.id} className="mono-cell">
                        {formatPressure(sweep.peakTorque.bmepPa, units.pressure)}
                      </td>
                    ))}
                  </tr>
                  <tr>
                    <td>{dict.compare.torquePlateau}</td>
                    {sweeps.map(({ eng, sweep }) => (
                      <td key={eng.id} className="mono-cell">
                        {sweep.torquePlateauSpanRpm.toFixed(0)} rpm
                      </td>
                    ))}
                  </tr>
                  <tr>
                    <td>{dict.compare.bestBsfc}</td>
                    {sweeps.map(({ eng, sweep }) => (
                      <td key={eng.id} className="mono-cell" style={{ color: 'var(--accent-emerald)', fontWeight: 700 }}>
                        {formatBsfc(sweep.bestBsfc.bsfcKgPerJ)}
                      </td>
                    ))}
                  </tr>
                  <tr>
                    <td>{dict.compare.bestBte}</td>
                    {sweeps.map(({ eng, sweep }) => (
                      <td key={eng.id} className="mono-cell">
                        {(sweep.bestBsfc.brakeThermalEfficiency * 100).toFixed(1)} %
                      </td>
                    ))}
                  </tr>
                  <tr>
                    <td>{dict.compare.dryMass}</td>
                    {sweeps.map(({ eng, sweep }) => (
                      <td key={eng.id} className="mono-cell">
                        {Math.round(sweep.geometry.estimatedDryMassKg)} kg
                      </td>
                    ))}
                  </tr>
                  <tr>
                    <td>{dict.compare.powerToWeight}</td>
                    {sweeps.map(({ eng, sweep }) => (
                      <td key={eng.id} className="mono-cell">
                        {(sweep.peakPower.powerW / 1000 / sweep.geometry.estimatedDryMassKg).toFixed(3)} kW/kg
                      </td>
                    ))}
                  </tr>
                  <tr>
                    <td>{dict.compare.maxPcp}</td>
                    {sweeps.map(({ eng, sweep }) => (
                      <td key={eng.id} className="mono-cell">
                        {formatPressure(sweep.maxPeakCylinderPressurePa, units.pressure, 0)}
                      </td>
                    ))}
                  </tr>
                  <tr>
                    <td>{dict.compare.estCost}</td>
                    {sweeps.map(({ eng, sweep }) => (
                      <td key={eng.id} className="mono-cell">
                        €{sweep.geometry.estimatedCostEur.toLocaleString('en-US')}
                      </td>
                    ))}
                  </tr>
                  <tr>
                    <td>{dict.compare.safetyStatus}</td>
                    {sweeps.map(({ eng, sweep }) => (
                      <td key={eng.id}>
                        <span
                          className={`badge ${
                            sweep.overallStatus === 'critical'
                              ? 'badge-critical'
                              : sweep.overallStatus === 'warning'
                                ? 'badge-warning'
                                : 'badge-ok'
                          }`}
                        >
                          {sweep.overallStatus}
                        </span>
                      </td>
                    ))}
                  </tr>
                </tbody>
              </table>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
