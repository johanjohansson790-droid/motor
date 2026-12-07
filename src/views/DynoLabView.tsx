import React, { useEffect, useState } from 'react';
import {
  DynoTimeSeriesChart,
  EnergyBalanceCard,
  PowerTorqueChart,
} from '../components/charts/PerformanceCharts';
import { PrecisionSlider } from '../components/PrecisionSlider';
import type { Dict } from '../i18n';
import {
  exportDynoRunToCsv,
  exportDynoRunToJson,
  runWotSweep,
} from '../sim';
import type { DynoTestMode, DynoTestRun, EngineConfig } from '../sim/types';
import { simClient } from '../sim/worker/simClient';
import {
  formatBsfc,
  formatPowerDual,
  formatPressure,
  formatTempC,
  Units,
  type UnitPreferences,
} from '../utils/units';

export interface DynoLabViewProps {
  dict: Dict;
  units: UnitPreferences;
  allEngines: EngineConfig[];
  activeEngine: EngineConfig;
  savedRuns: DynoTestRun[];
  onSelectEngine: (engine: EngineConfig) => void;
  onSaveRun: (run: DynoTestRun) => void;
  onDeleteRun: (runId: string) => void;
  onNotify: (msg: string) => void;
}

function downloadTextFile(filename: string, content: string, mime: string): void {
  const blob = new Blob([content], { type: mime });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 500);
}

export const DynoLabView: React.FC<DynoLabViewProps> = ({
  dict,
  units,
  allEngines,
  activeEngine,
  savedRuns,
  onSelectEngine,
  onSaveRun,
  onDeleteRun,
  onNotify,
}) => {
  const [mode, setMode] = useState<DynoTestMode>('wot_sweep');
  const [targetRpm, setTargetRpm] = useState<number>(1300);
  const [throttlePct, setThrottlePct] = useState<number>(85);
  const [targetTorqueNm, setTargetTorqueNm] = useState<number>(2000);
  const [targetPowerKw, setTargetPowerKw] = useState<number>(300);
  const [ambientTempC, setAmbientTempC] = useState<number>(25);
  const [durationS, setDurationS] = useState<number>(12);
  const [isRunning, setIsRunning] = useState<boolean>(false);
  const [activeRun, setActiveRun] = useState<DynoTestRun | null>(null);
  const [sampleIdx, setSampleIdx] = useState<number>(0);

  // Auto-run an initial WOT sweep when entering Dyno Lab or switching engine so instruments are immediately alive
  useEffect(() => {
    let cancelled = false;
    setIsRunning(true);
    simClient
      .runDynoTestAsync(activeEngine, {
        mode: 'wot_sweep',
        durationS: 10,
        sampleIntervalS: 0.1,
        ambient: {
          pressurePa: 101_325,
          temperatureK: Units.celsiusToKelvin(ambientTempC),
        },
      })
      .then((run) => {
        if (!cancelled) {
          setActiveRun(run);
          setSampleIdx(Math.floor(run.samples.length * 0.6));
          setIsRunning(false);
        }
      });
    return () => {
      cancelled = true;
    };
  }, [activeEngine.id]);

  const handleRunTest = async () => {
    setIsRunning(true);
    try {
      const run = await simClient.runDynoTestAsync(activeEngine, {
        mode,
        durationS,
        sampleIntervalS: 0.1,
        targetRpm,
        throttle: throttlePct / 100,
        targetTorqueNm,
        targetPowerW: targetPowerKw * 1000,
        ambient: {
          pressurePa: 101_325,
          temperatureK: Units.celsiusToKelvin(ambientTempC),
        },
      });
      setActiveRun(run);
      setSampleIdx(Math.floor(run.samples.length * 0.65));
    } finally {
      setIsRunning(false);
    }
  };

  const handleExportCsv = () => {
    if (!activeRun) return;
    const csv = exportDynoRunToCsv(activeRun);
    downloadTextFile(`${activeRun.engineName.replace(/\s+/g, '_')}_${activeRun.mode}.csv`, csv, 'text/csv;charset=utf-8');
    onNotify('CSV exported');
  };

  const handleExportJson = () => {
    if (!activeRun) return;
    const json = exportDynoRunToJson(activeRun);
    downloadTextFile(`${activeRun.engineName.replace(/\s+/g, '_')}_${activeRun.mode}.json`, json, 'application/json');
    onNotify('JSON exported');
  };

  const selectedSample =
    activeRun && activeRun.samples.length > 0
      ? activeRun.samples[Math.min(activeRun.samples.length - 1, Math.max(0, sampleIdx))]!
      : null;

  const wotSweepReference = runWotSweep(activeEngine, {
    pressurePa: 101_325,
    temperatureK: Units.celsiusToKelvin(ambientTempC),
  });

  return (
    <div>
      <div className="page-header">
        <div>
          <h1 className="page-title">{dict.dyno.title}</h1>
          <p className="page-subtitle">{dict.dyno.subtitle}</p>
        </div>

        <div className="btn-row">
          <button
            type="button"
            id="btn-dyno-run"
            className="btn btn-primary"
            disabled={isRunning}
            onClick={handleRunTest}
          >
            {isRunning ? dict.dyno.controls.running : dict.dyno.controls.runTest}
          </button>
          <button
            type="button"
            id="btn-dyno-save"
            className="btn"
            disabled={!activeRun}
            onClick={() => activeRun && onSaveRun(activeRun)}
          >
            {dict.dyno.controls.saveRun}
          </button>
          <button
            type="button"
            id="btn-dyno-csv"
            className="btn"
            disabled={!activeRun}
            onClick={handleExportCsv}
          >
            {dict.dyno.controls.exportCsv}
          </button>
          <button
            type="button"
            id="btn-dyno-json"
            className="btn"
            disabled={!activeRun}
            onClick={handleExportJson}
          >
            {dict.dyno.controls.exportJson}
          </button>
        </div>
      </div>

      <div className="dyno-grid">
        {/* LEFT CONTROL CONSOLE */}
        <div style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
          <div className="panel" style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
            <div className="field-group" style={{ marginBottom: 0 }}>
              <label htmlFor="select-dyno-engine" className="field-label">
                {dict.dyno.selectEngine}
              </label>
              <select
                id="select-dyno-engine"
                className="select-input"
                value={activeEngine.id}
                onChange={(e) => {
                  const found = allEngines.find((x) => x.id === e.target.value);
                  if (found) onSelectEngine(found);
                }}
              >
                {allEngines.map((eng) => (
                  <option key={eng.id} value={eng.id}>
                    {eng.name} ({eng.layout})
                  </option>
                ))}
              </select>
            </div>

            <div className="field-group" style={{ marginBottom: 0 }}>
              <label htmlFor="select-dyno-mode" className="field-label">
                {dict.dyno.testMode}
              </label>
              <select
                id="select-dyno-mode"
                className="select-input"
                value={mode}
                onChange={(e) => setMode(e.target.value as DynoTestMode)}
              >
                <option value="wot_sweep">{dict.dyno.modes.wot_sweep}</option>
                <option value="steady_state">{dict.dyno.modes.steady_state}</option>
                <option value="step_load">{dict.dyno.modes.step_load}</option>
                <option value="constant_torque">{dict.dyno.modes.constant_torque}</option>
                <option value="constant_power">{dict.dyno.modes.constant_power}</option>
              </select>
            </div>

            {(mode === 'steady_state' || mode === 'step_load') && (
              <PrecisionSlider
                id="slider-dyno-rpm"
                label={dict.dyno.controls.targetRpm}
                value={targetRpm}
                min={activeEngine.idleRpm}
                max={activeEngine.redlineRpm}
                step={50}
                unit="rpm"
                onChange={setTargetRpm}
              />
            )}

            {mode === 'steady_state' && (
              <PrecisionSlider
                id="slider-dyno-throttle"
                label={dict.dyno.controls.throttle}
                value={throttlePct}
                min={0}
                max={100}
                step={5}
                unit="%"
                onChange={setThrottlePct}
              />
            )}

            {mode === 'constant_torque' && (
              <PrecisionSlider
                id="slider-dyno-torque"
                label={dict.dyno.controls.targetTorque}
                value={targetTorqueNm}
                min={400}
                max={4200}
                step={100}
                unit="Nm"
                onChange={setTargetTorqueNm}
              />
            )}

            {mode === 'constant_power' && (
              <PrecisionSlider
                id="slider-dyno-power"
                label={dict.dyno.controls.targetPower}
                value={targetPowerKw}
                min={50}
                max={650}
                step={10}
                unit="kW"
                onChange={setTargetPowerKw}
              />
            )}

            <PrecisionSlider
              id="slider-dyno-ambient"
              label={dict.dyno.controls.ambientTemp}
              value={ambientTempC}
              min={-20}
              max={45}
              step={5}
              unit="°C"
              onChange={setAmbientTempC}
            />

            <PrecisionSlider
              id="slider-dyno-duration"
              label={dict.dyno.controls.duration}
              value={durationS}
              min={6}
              max={30}
              step={2}
              unit="s"
              onChange={setDurationS}
            />
          </div>

          {/* Saved Runs */}
          <div className="panel">
            <div className="panel-header">
              <h2 className="panel-title">{dict.dyno.savedRuns}</h2>
              <span className="mono" style={{ fontSize: 12, color: 'var(--ink-muted)' }}>
                {savedRuns.length}
              </span>
            </div>
            {savedRuns.length === 0 ? (
              <p className="field-hint">{dict.dyno.noSavedRuns}</p>
            ) : (
              <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
                {savedRuns.slice(0, 6).map((run) => (
                  <div
                    key={run.id}
                    style={{
                      display: 'flex',
                      justifyContent: 'space-between',
                      alignItems: 'center',
                      gap: 8,
                      padding: '8px 10px',
                      borderRadius: 8,
                      background: 'var(--surface-inset)',
                      border: '1px solid var(--border-subtle)',
                    }}
                  >
                    <div style={{ minWidth: 0 }}>
                      <div style={{ fontWeight: 700, fontSize: 13 }}>{run.engineName}</div>
                      <div className="mono" style={{ fontSize: 11, color: 'var(--ink-secondary)' }}>
                        {dict.dyno.modes[run.mode]} · {formatPowerDual(run.summary.peakPowerW, units.power)}
                      </div>
                    </div>
                    <div style={{ display: 'flex', gap: 6 }}>
                      <button
                        type="button"
                        className="btn btn-sm"
                        onClick={() => {
                          setActiveRun(run);
                          setSampleIdx(Math.floor(run.samples.length * 0.6));
                        }}
                      >
                        {dict.dyno.loadRun}
                      </button>
                      <button
                        type="button"
                        className="btn btn-sm btn-danger"
                        onClick={() => onDeleteRun(run.id)}
                      >
                        ×
                      </button>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>

        {/* RIGHT INSTRUMENTATION & CHARTS */}
        <div style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
          {selectedSample && activeRun && (
            <>
              {/* 16 Live Digital Telemetry Instruments */}
              <div className="panel">
                <div className="panel-header">
                  <h2 className="panel-title">
                    {dict.dyno.liveInspect} — {activeRun.engineName} ({dict.dyno.modes[activeRun.mode]})
                  </h2>
                  <span
                    className={`badge ${
                      selectedSample.operatingPoint.overallStatus === 'critical'
                        ? 'badge-critical'
                        : selectedSample.operatingPoint.overallStatus === 'warning'
                          ? 'badge-warning'
                          : 'badge-ok'
                    }`}
                  >
                    t = {selectedSample.timeS.toFixed(1)} s
                  </span>
                </div>

                <div className="gauge-grid" data-testid="dyno-gauge-grid">
                  <div className="kpi-card">
                    <span className="kpi-label">{dict.dyno.instruments.rpm}</span>
                    <span className="kpi-value">{selectedSample.rpm.toFixed(0)}</span>
                    <span className="kpi-sub">rpm</span>
                  </div>
                  <div className="kpi-card">
                    <span className="kpi-label">{dict.dyno.instruments.torque}</span>
                    <span className="kpi-value" style={{ color: 'var(--accent-amber)' }}>
                      {selectedSample.operatingPoint.torqueNm.toFixed(0)}
                    </span>
                    <span className="kpi-sub">Nm</span>
                  </div>
                  <div className="kpi-card">
                    <span className="kpi-label">{dict.dyno.instruments.power}</span>
                    <span className="kpi-value" style={{ color: 'var(--accent-cyan)' }}>
                      {(selectedSample.operatingPoint.brakePowerW / 1000).toFixed(0)} kW
                    </span>
                    <span className="kpi-sub">
                      {Units.wattsToMetricHp(selectedSample.operatingPoint.brakePowerW).toFixed(0)} hk
                    </span>
                  </div>
                  <div className="kpi-card">
                    <span className="kpi-label">{dict.dyno.instruments.boost}</span>
                    <span className="kpi-value">
                      {formatPressure(selectedSample.operatingPoint.boostGaugePa, units.pressure, 2)}
                    </span>
                    <span className="kpi-sub">
                      T_int {formatTempC(selectedSample.operatingPoint.intakeTempK)}
                    </span>
                  </div>
                  <div className="kpi-card">
                    <span className="kpi-label">{dict.dyno.instruments.bmep}</span>
                    <span className="kpi-value">
                      {formatPressure(selectedSample.operatingPoint.bmepPa, units.pressure, 1)}
                    </span>
                    <span className="kpi-sub">
                      FMEP {formatPressure(selectedSample.operatingPoint.fmepPa, units.pressure, 2)}
                    </span>
                  </div>
                  <div className="kpi-card">
                    <span className="kpi-label">{dict.dyno.instruments.pcp}</span>
                    <span className="kpi-value">
                      {formatPressure(selectedSample.operatingPoint.peakCylinderPressurePa, units.pressure, 0)}
                    </span>
                    <span className="kpi-sub">Peak cyl</span>
                  </div>
                  <div className="kpi-card">
                    <span className="kpi-label">{dict.dyno.instruments.bsfc}</span>
                    <span className="kpi-value" style={{ color: 'var(--accent-emerald)' }}>
                      {formatBsfc(selectedSample.operatingPoint.bsfcKgPerJ)}
                    </span>
                    <span className="kpi-sub">
                      BTE {(selectedSample.operatingPoint.brakeThermalEfficiency * 100).toFixed(1)}%
                    </span>
                  </div>
                  <div className="kpi-card">
                    <span className="kpi-label">{dict.dyno.instruments.fuelFlow}</span>
                    <span className="kpi-value">
                      {Units.kgPerSToKgPerH(selectedSample.operatingPoint.fuelMassFlowKgS).toFixed(1)}
                    </span>
                    <span className="kpi-sub">
                      kg/h · {Units.m3PerSToLitersPerH(selectedSample.operatingPoint.fuelVolumeFlowM3S).toFixed(1)} l/h
                    </span>
                  </div>
                  <div className="kpi-card">
                    <span className="kpi-label">{dict.dyno.instruments.airFlow}</span>
                    <span className="kpi-value">
                      {selectedSample.operatingPoint.airMassFlowKgS.toFixed(3)}
                    </span>
                    <span className="kpi-sub">
                      kg/s · ηv {(selectedSample.operatingPoint.volumetricEfficiency * 100).toFixed(0)}%
                    </span>
                  </div>
                  <div className="kpi-card">
                    <span className="kpi-label">{dict.dyno.instruments.egt}</span>
                    <span className="kpi-value">
                      {formatTempC(selectedSample.thermal.exhaustManifoldTempK)}
                    </span>
                    <span className="kpi-sub">
                      Gas {formatTempC(selectedSample.operatingPoint.exhaustTempK)}
                    </span>
                  </div>
                  <div className="kpi-card">
                    <span className="kpi-label">{dict.dyno.instruments.coolant}</span>
                    <span className="kpi-value">
                      {formatTempC(selectedSample.thermal.coolantTempK, 1)}
                    </span>
                    <span className="kpi-sub">
                      Oil {formatTempC(selectedSample.thermal.oilTempK, 1)}
                    </span>
                  </div>
                  <div className="kpi-card">
                    <span className="kpi-label">{dict.dyno.instruments.oilPress}</span>
                    <span className="kpi-value">
                      {formatPressure(selectedSample.thermal.oilPressurePa, units.pressure, 2)}
                    </span>
                    <span className="kpi-sub">
                      Sp {selectedSample.operatingPoint.meanPistonSpeedMs.toFixed(1)} m/s · λ {selectedSample.operatingPoint.lambda.toFixed(2)}
                    </span>
                  </div>
                </div>
              </div>

              {/* Interactive Time-Series Chart */}
              <div className="panel">
                <div className="panel-header">
                  <h2 className="panel-title">{dict.dyno.modes[activeRun.mode]}</h2>
                  <span className="field-hint">{dict.dyno.scrubHint}</span>
                </div>
                <DynoTimeSeriesChart
                  run={activeRun}
                  selectedIndex={sampleIdx}
                  onSelectIndex={setSampleIdx}
                  units={units}
                />
                <div style={{ marginTop: 10 }}>
                  <input
                    type="range"
                    className="range-input"
                    min={0}
                    max={Math.max(0, activeRun.samples.length - 1)}
                    value={sampleIdx}
                    onChange={(e) => setSampleIdx(Number(e.target.value))}
                    aria-label="Dyno Timeline Scrubber"
                  />
                </div>
              </div>

              {/* First-Law Energy Balance at Selected Sample */}
              <div className="panel">
                <div className="panel-header">
                  <h2 className="panel-title">{dict.designer.charts.energyBalance}</h2>
                </div>
                <EnergyBalanceCard point={selectedSample.operatingPoint} />
              </div>
            </>
          )}

          {/* Full WOT Reference Curve for the Active Engine */}
          <div className="panel">
            <div className="panel-header">
              <h2 className="panel-title">{dict.designer.charts.powerTorque} (WOT Referens)</h2>
            </div>
            <PowerTorqueChart sweep={wotSweepReference} units={units} />
          </div>
        </div>
      </div>
    </div>
  );
};
