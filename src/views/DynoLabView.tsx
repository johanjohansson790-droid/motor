import React, { useEffect, useMemo, useRef, useState } from 'react';
import { ProceduralEngineAudio } from '../audio/ProceduralEngineAudio';
import { BsfcContourChart } from '../components/charts/BsfcContourChart';
import { CompressorMapChart } from '../components/charts/CompressorMapChart';
import {
  DynoBoostTurboChart,
  DynoThermalNodesChart,
  DynoTimeSeriesChart,
  EnergyBalanceCard,
  PowerTorqueChart,
  WiebeCycleChart,
} from '../components/charts/PerformanceCharts';
import { DurabilityPanel } from '../components/DurabilityPanel';
import { PrecisionSlider } from '../components/PrecisionSlider';
import type { Dict } from '../i18n';
import {
  computeGeometry,
  computeProceduralAudioParams,
  durabilityTestResultToDynoRun,
  exportDurabilityTestToCsv,
  exportDurabilityTestToJson,
  exportDynoRunToCsv,
  exportDynoRunToJson,
  runWotSweep,
  sanitizeWearState,
  toAudioSnapshot,
} from '../sim';
import type {
  BsfcContourMap,
  ComponentWearDelta,
  ComponentWearState,
  DurabilityDutyProfileId,
  DurabilityTestHorizonHours,
  DurabilityTestResult,
  DynoTestMode,
  DynoTestRun,
  EngineConfig,
  WiebeCycleResult,
} from '../sim/types';
import { simClient } from '../sim/worker/simClient';
import {
  formatBsfc,
  formatPowerDual,
  formatPressure,
  formatTempC,
  Units,
  type UnitPreferences,
} from '../utils/units';

type DynoChartTab = 'power' | 'boost' | 'thermal' | 'compressor' | 'bsfc' | 'durability';

export interface DynoLabViewProps {
  lang?: 'sv' | 'en';
  dict: Dict;
  units: UnitPreferences;
  allEngines: EngineConfig[];
  activeEngine: EngineConfig;
  savedRuns: DynoTestRun[];
  wearState?: ComponentWearState;
  onSelectEngine: (engine: EngineConfig) => void;
  onSaveRun: (run: DynoTestRun) => void;
  onDeleteRun: (runId: string) => void;
  onApplyWearDelta?: (engineId: string, delta: ComponentWearDelta) => void;
  onSetWearState?: (engineId: string, wear: ComponentWearState) => void;
  onOverhaul?: (engineId: string) => void;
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
  lang = 'sv',
  dict,
  units,
  allEngines,
  activeEngine,
  savedRuns,
  wearState,
  onSelectEngine,
  onSaveRun,
  onDeleteRun,
  onApplyWearDelta,
  onSetWearState,
  onOverhaul,
  onNotify,
}) => {
  const [mode, setMode] = useState<DynoTestMode>('wot_sweep');
  const [chartTab, setChartTab] = useState<DynoChartTab>('power');
  const [targetRpm, setTargetRpm] = useState<number>(1300);
  const [throttlePct, setThrottlePct] = useState<number>(85);
  const [targetTorqueNm, setTargetTorqueNm] = useState<number>(2000);
  const [targetPowerKw, setTargetPowerKw] = useState<number>(300);
  const [ambientTempC, setAmbientTempC] = useState<number>(25);
  const [durationS, setDurationS] = useState<number>(12);
  const [durabilityHorizon, setDurabilityHorizon] = useState<DurabilityTestHorizonHours>(1000);
  const [durabilityProfile, setDurabilityProfile] =
    useState<DurabilityDutyProfileId>('hd_long_haul');
  const [applyDurabilityWear, setApplyDurabilityWear] = useState<boolean>(false);
  const [durabilityResult, setDurabilityResult] = useState<DurabilityTestResult | null>(null);
  const [activeResultKind, setActiveResultKind] = useState<'dyno' | 'durability'>('dyno');
  const [isRunning, setIsRunning] = useState<boolean>(false);
  const [activeRun, setActiveRun] = useState<DynoTestRun | null>(null);
  const [sampleIdx, setSampleIdx] = useState<number>(0);
  const [bsfcMap, setBsfcMap] = useState<BsfcContourMap | null>(null);
  const [bsfcLoading, setBsfcLoading] = useState<boolean>(false);
  const [isPlaying, setIsPlaying] = useState<boolean>(false);
  const [showDynoWiebe, setShowDynoWiebe] = useState<boolean>(false);
  const [dynoWiebeResult, setDynoWiebeResult] = useState<WiebeCycleResult | null>(null);
  const [dynoWiebeLoading, setDynoWiebeLoading] = useState<boolean>(false);

  const audioRef = useRef<ProceduralEngineAudio | null>(null);
  const runSeqRef = useRef(0);
  const activeGeometry = useMemo(() => computeGeometry(activeEngine), [activeEngine]);
  const sanitizedWear = useMemo(() => sanitizeWearState(wearState), [wearState]);

  // Auto-run an initial WOT sweep when entering Dyno Lab or switching engine so instruments are immediately alive
  useEffect(() => {
    let cancelled = false;
    setIsRunning(true);
    setDurabilityResult(null);
    setActiveResultKind('dyno');
    setShowDynoWiebe(false);
    setDynoWiebeResult(null);
    const now = Date.now();
    simClient
      .runDynoTestAsync(activeEngine, {
        mode: 'wot_sweep',
        durationS: 10,
        sampleIntervalS: 0.1,
        ambient: {
          pressurePa: 101_325,
          temperatureK: Units.celsiusToKelvin(ambientTempC),
        },
        createdAt: now,
        runId: `dyno-${activeEngine.id}-wot_sweep-${now}-${++runSeqRef.current}`,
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

  // Lazy-compute 2D BSFC map off-main-thread when BSFC tab is opened
  useEffect(() => {
    if (chartTab !== 'bsfc') return;
    let cancelled = false;
    setBsfcLoading(true);
    simClient
      .generateBsfcMapAsync(activeEngine, {
        pressurePa: 101_325,
        temperatureK: Units.celsiusToKelvin(ambientTempC),
      })
      .then((map) => {
        if (!cancelled) {
          setBsfcMap(map);
          setBsfcLoading(false);
        }
      })
      .catch(() => {
        if (!cancelled) setBsfcLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [chartTab, activeEngine, ambientTempC]);

  const handleModeChange = (nextMode: DynoTestMode) => {
    setMode(nextMode);
    if (nextMode === 'cold_start') {
      setAmbientTempC(-15);
      setDurationS(24);
      setChartTab('thermal');
    } else if (nextMode === 'transient_tip_in') {
      setAmbientTempC(25);
      setDurationS(8);
      setChartTab('boost');
    } else if (nextMode === 'endurance_full_load') {
      setDurationS(30);
      setChartTab('thermal');
    } else if (nextMode === 'engine_brake') {
      setDurationS(10);
      setChartTab('power');
    } else if (nextMode === 'durability_test') {
      setChartTab('durability');
    }
  };

  const handleRunTest = async () => {
    setIsRunning(true);
    try {
      const now = Date.now();
      const ambient = {
        pressurePa: 101_325,
        temperatureK: Units.celsiusToKelvin(ambientTempC),
      };
      if (mode === 'durability_test') {
        const res = await simClient.runDurabilityTestAsync(activeEngine, {
          targetHours: durabilityHorizon,
          dutyProfile: durabilityProfile,
          ambient,
          initialWear: applyDurabilityWear ? sanitizedWear : undefined,
          createdAt: now,
          runId: `durability-${activeEngine.id}-${durabilityProfile}-${durabilityHorizon}h-${now}-${++runSeqRef.current}`,
        });
        setDurabilityResult(res);
        setActiveResultKind('durability');
        setChartTab('durability');
        if (applyDurabilityWear) {
          onSetWearState?.(activeEngine.id, res.finalWear);
        }
        return;
      }

      const run = await simClient.runDynoTestAsync(activeEngine, {
        mode,
        durationS,
        sampleIntervalS: 0.1,
        targetRpm,
        throttle: throttlePct / 100,
        targetTorqueNm,
        targetPowerW: targetPowerKw * 1000,
        ambient,
        createdAt: now,
        runId: `dyno-${activeEngine.id}-${mode}-${now}-${++runSeqRef.current}`,
      });
      setActiveRun(run);
      setActiveResultKind('dyno');
      setSampleIdx(Math.floor(run.samples.length * 0.65));
      if (run.wearDelta) {
        onApplyWearDelta?.(activeEngine.id, run.wearDelta);
      }
    } finally {
      setIsRunning(false);
    }
  };

  const isDurabilityActionContext = mode === 'durability_test' || activeResultKind === 'durability';
  const canSaveOrExport = isDurabilityActionContext
    ? Boolean(durabilityResult)
    : Boolean(activeRun);

  const handleSaveRun = () => {
    if (isDurabilityActionContext) {
      if (!durabilityResult) return;
      onSaveRun(durabilityTestResultToDynoRun(durabilityResult));
      return;
    }
    if (!activeRun) return;
    onSaveRun(activeRun);
  };

  const handleExportCsv = () => {
    if (isDurabilityActionContext) {
      if (!durabilityResult) return;
      const csv = exportDurabilityTestToCsv(durabilityResult);
      downloadTextFile(
        `${durabilityResult.engineName.replace(/\s+/g, '_')}_durability_${durabilityResult.targetHours}h.csv`,
        csv,
        'text/csv;charset=utf-8',
      );
      onNotify('CSV exported');
      return;
    }
    if (!activeRun) return;
    const csv = exportDynoRunToCsv(activeRun);
    downloadTextFile(`${activeRun.engineName.replace(/\s+/g, '_')}_${activeRun.mode}.csv`, csv, 'text/csv;charset=utf-8');
    onNotify('CSV exported');
  };

  const handleExportJson = () => {
    if (isDurabilityActionContext) {
      if (!durabilityResult) return;
      const json = exportDurabilityTestToJson(durabilityResult);
      downloadTextFile(
        `${durabilityResult.engineName.replace(/\s+/g, '_')}_durability_${durabilityResult.targetHours}h.json`,
        json,
        'application/json',
      );
      onNotify('JSON exported');
      return;
    }
    if (!activeRun) return;
    const json = exportDynoRunToJson(activeRun);
    downloadTextFile(`${activeRun.engineName.replace(/\s+/g, '_')}_${activeRun.mode}.json`, json, 'application/json');
    onNotify('JSON exported');
  };

  const selectedSample =
    activeRun && activeRun.samples.length > 0
      ? activeRun.samples[Math.min(activeRun.samples.length - 1, Math.max(0, sampleIdx))]!
      : null;

  // On-demand Level 3 0D Wiebe calculation for the scrubbed Dyno sample
  useEffect(() => {
    if (!showDynoWiebe || !selectedSample || !activeRun) return;
    let cancelled = false;
    setDynoWiebeLoading(true);
    simClient
      .runWiebeCycleAsync(
        activeEngine,
        selectedSample.rpm,
        Math.max(0.05, selectedSample.throttle),
        activeRun.ambient,
        { thermalNodes: selectedSample.thermal },
      )
      .then((res) => {
        if (!cancelled) {
          setDynoWiebeResult(res);
          setDynoWiebeLoading(false);
        }
      })
      .catch(() => {
        if (!cancelled) setDynoWiebeLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [showDynoWiebe, selectedSample, activeRun, activeEngine]);

  // Clean up procedural audio when unmounting Dyno Lab
  useEffect(() => {
    return () => {
      audioRef.current?.dispose();
      audioRef.current = null;
    };
  }, []);

  // Stop playback when switching test runs or engines
  useEffect(() => {
    setIsPlaying(false);
    audioRef.current?.stop();
  }, [activeRun?.id, activeEngine.id]);

  // Real-time 1x Dyno playback stepping sampleIdx cleanly from sample timestamps
  useEffect(() => {
    if (!isPlaying || !activeRun || activeRun.samples.length < 2) return;
    let rafId = 0;
    const startSample = activeRun.samples[sampleIdx] ?? activeRun.samples[0]!;
    const startSimTimeS = startSample.timeS;
    const wallStart = performance.now();

    const tick = (now: number) => {
      const targetSimT = startSimTimeS + (now - wallStart) / 1000;
      const samples = activeRun.samples;
      let nextIdx = samples.length - 1;
      for (let i = 0; i < samples.length; i++) {
        if (samples[i]!.timeS >= targetSimT) {
          nextIdx = i;
          break;
        }
      }
      setSampleIdx(nextIdx);
      const cur = samples[nextIdx]!;
      if (audioRef.current?.isRunning()) {
        const snap = toAudioSnapshot(
          cur.operatingPoint,
          activeEngine.layout,
          activeGeometry.cylinders,
          activeGeometry.firingOrder,
          activeEngine.fuelType,
          activeGeometry.totalDisplacementM3,
          activeEngine.injectionPressurePa,
        );
        audioRef.current.update(computeProceduralAudioParams(snap));
      }

      if (nextIdx >= samples.length - 1) {
        setIsPlaying(false);
        audioRef.current?.stop();
        return;
      }
      rafId = requestAnimationFrame(tick);
    };

    rafId = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(rafId);
  }, [isPlaying, activeRun, activeEngine, activeGeometry]);

  const handleTogglePlayback = async () => {
    if (!activeRun || activeRun.samples.length < 2) return;
    if (isPlaying) {
      setIsPlaying(false);
      audioRef.current?.stop();
      return;
    }
    if (sampleIdx >= activeRun.samples.length - 1) {
      setSampleIdx(0);
    }
    if (!audioRef.current) {
      audioRef.current = new ProceduralEngineAudio();
      audioRef.current.setVolume(0.5);
    }
    const first = activeRun.samples[sampleIdx >= activeRun.samples.length - 1 ? 0 : sampleIdx]!;
    const initSnap = toAudioSnapshot(
      first.operatingPoint,
      activeEngine.layout,
      activeGeometry.cylinders,
      activeGeometry.firingOrder,
      activeEngine.fuelType,
      activeGeometry.totalDisplacementM3,
      activeEngine.injectionPressurePa,
    );
    await audioRef.current.start(computeProceduralAudioParams(initSnap));
    setIsPlaying(true);
  };

  const wotSweepReference = useMemo(
    () =>
      runWotSweep(activeEngine, {
        pressurePa: 101_325,
        temperatureK: Units.celsiusToKelvin(ambientTempC),
      }),
    [activeEngine, ambientTempC],
  );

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
            disabled={!canSaveOrExport}
            onClick={handleSaveRun}
          >
            {dict.dyno.controls.saveRun}
          </button>
          <button
            type="button"
            id="btn-dyno-csv"
            className="btn"
            disabled={!canSaveOrExport}
            onClick={handleExportCsv}
          >
            {dict.dyno.controls.exportCsv}
          </button>
          <button
            type="button"
            id="btn-dyno-json"
            className="btn"
            disabled={!canSaveOrExport}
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
                onChange={(e) => handleModeChange(e.target.value as DynoTestMode)}
              >
                <option value="wot_sweep">{dict.dyno.modes.wot_sweep}</option>
                <option value="transient_tip_in">{dict.dyno.modes.transient_tip_in}</option>
                <option value="cold_start">{dict.dyno.modes.cold_start}</option>
                <option value="warm_start">{dict.dyno.modes.warm_start}</option>
                <option value="endurance_full_load">{dict.dyno.modes.endurance_full_load}</option>
                <option value="durability_test">{dict.dyno.modes.durability_test}</option>
                <option value="engine_brake">{dict.dyno.modes.engine_brake}</option>
                <option value="steady_state">{dict.dyno.modes.steady_state}</option>
                <option value="step_load">{dict.dyno.modes.step_load}</option>
                <option value="constant_torque">{dict.dyno.modes.constant_torque}</option>
                <option value="constant_power">{dict.dyno.modes.constant_power}</option>
              </select>
            </div>

            {(mode === 'steady_state' ||
              mode === 'step_load' ||
              mode === 'transient_tip_in' ||
              mode === 'warm_start') && (
              <PrecisionSlider
                id="slider-dyno-rpm"
                label={dict.dyno.controls.targetRpm}
                value={Math.min(activeEngine.redlineRpm, Math.max(activeEngine.idleRpm, targetRpm))}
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

            {mode === 'durability_test' ? (
              <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
                <div className="field-group" style={{ marginBottom: 0 }}>
                  <span className="field-label">{dict.durability.labels.horizon}</span>
                  <div className="segmented" role="group" aria-label="Durability Horizon">
                    {([10, 100, 1000, 10000] as const).map((h) => (
                      <button
                        key={h}
                        type="button"
                        id={`btn-dur-horizon-${h}`}
                        className={`segmented-btn ${durabilityHorizon === h ? 'active' : ''}`}
                        onClick={() => setDurabilityHorizon(h)}
                      >
                        {h >= 1000 ? `${h / 1000}k h` : `${h} h`}
                      </button>
                    ))}
                  </div>
                </div>

                <div className="field-group" style={{ marginBottom: 0 }}>
                  <label htmlFor="select-durability-profile" className="field-label">
                    {dict.durability.labels.dutyProfile}
                  </label>
                  <select
                    id="select-durability-profile"
                    className="select-input"
                    value={durabilityProfile}
                    onChange={(e) =>
                      setDurabilityProfile(e.target.value as DurabilityDutyProfileId)
                    }
                  >
                    <option value="hd_long_haul">{dict.durability.dutyProfiles.hd_long_haul}</option>
                    <option value="rated_continuous">
                      {dict.durability.dutyProfiles.rated_continuous}
                    </option>
                    <option value="thermal_shock">{dict.durability.dutyProfiles.thermal_shock}</option>
                    <option value="peak_torque_lug">
                      {dict.durability.dutyProfiles.peak_torque_lug}
                    </option>
                  </select>
                </div>

                <button
                  type="button"
                  id="btn-durability-apply-wear"
                  className={`btn btn-sm ${applyDurabilityWear ? 'btn-primary' : ''}`}
                  aria-pressed={applyDurabilityWear}
                  onClick={() => setApplyDurabilityWear((v) => !v)}
                  style={{ justifyContent: 'space-between' }}
                >
                  <span>{dict.durability.labels.applyWearToggle}</span>
                  <span className="mono">{applyDurabilityWear ? 'ON' : 'OFF'}</span>
                </button>
              </div>
            ) : (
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
            )}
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
              <div
                style={{
                  display: 'flex',
                  flexDirection: 'column',
                  gap: 8,
                  maxHeight: 280,
                  overflowY: 'auto',
                }}
              >
                {savedRuns.map((run) => (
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
                        {run.mode === 'durability_test' && run.durabilityResult
                          ? `${dict.dyno.modes[run.mode]} · ${run.durabilityResult.targetHours} h · B10 ${Math.round(run.durabilityResult.projectedB10LifeHours).toLocaleString()} h`
                          : `${dict.dyno.modes[run.mode]} · ${formatPowerDual(run.summary.peakPowerW, units.power)}`}
                      </div>
                    </div>
                    <div style={{ display: 'flex', gap: 6 }}>
                      <button
                        type="button"
                        className="btn btn-sm"
                        onClick={() => {
                          if (run.mode === 'durability_test' && run.durabilityResult) {
                            setDurabilityResult(run.durabilityResult);
                            setMode('durability_test');
                            setDurabilityHorizon(run.durabilityResult.targetHours);
                            setDurabilityProfile(run.durabilityResult.dutyProfile);
                            setActiveResultKind('durability');
                            setChartTab('durability');
                            return;
                          }
                          setActiveRun(run);
                          setActiveResultKind('dyno');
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

        {/* RIGHT INSTRUMENTATION, 8-NODE THERMAL MATRIX & CHARTS */}
        <div style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
          {selectedSample && activeRun && (
            <>
              {/* Live Digital Telemetry Instruments */}
              <div className="panel">
                <div className="panel-header">
                  <h2 className="panel-title">
                    {dict.dyno.liveInspect} — {activeRun.engineName} ({dict.dyno.modes[activeRun.mode]})
                  </h2>
                  <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                    {activeRun.summary.boostRiseTime10To90S !== null && (
                      <span className="pill" data-testid="dyno-boost-lag-pill">
                        {dict.dyno.instruments.boostLag}: {activeRun.summary.boostRiseTime10To90S.toFixed(2)} s
                      </span>
                    )}
                    {activeRun.summary.peakBrakingPowerW !== null && activeRun.mode === 'engine_brake' && (
                      <span className="pill">
                        {dict.dyno.instruments.brakingPower}: {(activeRun.summary.peakBrakingPowerW / 1000).toFixed(0)} kW
                      </span>
                    )}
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
                      PR {selectedSample.operatingPoint.compressor.pressureRatio.toFixed(2)}
                    </span>
                  </div>
                  <div className="kpi-card">
                    <span className="kpi-label">{dict.dyno.instruments.turboRpm}</span>
                    <span className="kpi-value" data-testid="dyno-turbo-rpm">
                      {(selectedSample.turboSpeedRpm / 1000).toFixed(1)}k
                    </span>
                    <span className="kpi-sub">
                      ηc {(selectedSample.operatingPoint.compressor.isentropicEfficiency * 100).toFixed(0)}%
                      {selectedSample.operatingPoint.compressor.isSurge ? ' · SURGE' : ''}
                      {selectedSample.operatingPoint.compressor.isChoke ? ' · CHOKE' : ''}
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
                    <span className="kpi-sub">
                      {dict.dyno.instruments.knockIndex}: {selectedSample.operatingPoint.knockIndex.toFixed(2)}
                    </span>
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
                    <span className="kpi-label">{dict.dyno.instruments.oilPress}</span>
                    <span className="kpi-value">
                      {formatPressure(selectedSample.thermal.oilPressurePa, units.pressure, 2)}
                    </span>
                    <span className="kpi-sub">
                      Visc ×{selectedSample.thermal.oilViscosityFmepFactor.toFixed(2)}
                    </span>
                  </div>
                  <div className="kpi-card">
                    <span className="kpi-label">{dict.dyno.instruments.lambda}</span>
                    <span className="kpi-value">
                      {selectedSample.operatingPoint.lambda.toFixed(2)}
                    </span>
                    <span className="kpi-sub">
                      Sp {selectedSample.operatingPoint.meanPistonSpeedMs.toFixed(1)} m/s
                    </span>
                  </div>
                </div>
              </div>

              {/* 8-Node Dynamic Thermal Matrix */}
              <div className="panel" data-testid="dyno-thermal-matrix">
                <div className="panel-header">
                  <h2 className="panel-title">{dict.dyno.thermalMatrixTitle}</h2>
                  <span className="mono" style={{ fontSize: 12, color: 'var(--ink-secondary)' }}>
                    Ambient {formatTempC(activeRun.ambient.temperatureK)}
                  </span>
                </div>
                <div className="thermal-node-grid">
                  {(
                    [
                      [dict.dyno.instruments.pistonTemp, selectedSample.thermal.pistonTempK, '#f59e0b'],
                      [dict.dyno.instruments.headTemp, selectedSample.thermal.headTempK, '#eab308'],
                      [dict.dyno.instruments.blockTemp, selectedSample.thermal.blockTempK, '#cbd5e1'],
                      [dict.dyno.instruments.oilTemp, selectedSample.thermal.oilTempK, '#10b981'],
                      [dict.dyno.instruments.coolant, selectedSample.thermal.coolantTempK, '#38bdf8'],
                      [dict.dyno.instruments.turboTemp, selectedSample.thermal.turboHousingTempK, '#f97316'],
                      [dict.dyno.instruments.egt, selectedSample.thermal.exhaustSystemTempK, '#ef4444'],
                      [dict.dyno.instruments.chargeAirTemp, selectedSample.thermal.chargeAirTempK, '#94a3b8'],
                    ] as const
                  ).map(([label, tempK, color]) => (
                    <div key={label} className="thermal-node-card">
                      <span style={{ fontSize: 11, color: 'var(--ink-secondary)', fontWeight: 600 }}>
                        {label}
                      </span>
                      <span className="mono" style={{ fontSize: 15, fontWeight: 700, color }}>
                        {formatTempC(tempK, 1)}
                      </span>
                    </div>
                  ))}
                </div>
              </div>

              {/* Interactive Multi-Tab Dyno Lab Telemetry Charts */}
              <div className="panel">
                <div className="panel-header">
                  <h2 className="panel-title">
                    {chartTab === 'durability'
                      ? dict.durability.title
                      : dict.dyno.modes[activeRun.mode]}
                  </h2>
                  <span className="field-hint">{dict.dyno.scrubHint}</span>
                </div>

                <div className="segmented" style={{ marginBottom: 12 }} role="tablist" aria-label="Dyno Charts">
                  {(
                    [
                      ['power', dict.dyno.tabs.powerTorque],
                      ['boost', dict.dyno.tabs.boostTurbo],
                      ['thermal', dict.dyno.tabs.thermalNodes],
                      ['compressor', dict.dyno.tabs.compressorMap],
                      ['bsfc', dict.dyno.tabs.bsfcContour],
                      ['durability', dict.dyno.tabs.durability],
                    ] as const
                  ).map(([tabId, label]) => (
                    <button
                      key={tabId}
                      type="button"
                      role="tab"
                      id={`tab-dyno-${tabId}`}
                      aria-selected={chartTab === tabId}
                      className={`segmented-btn ${chartTab === tabId ? 'active' : ''}`}
                      onClick={() => setChartTab(tabId)}
                    >
                      {label}
                    </button>
                  ))}
                </div>

                {chartTab === 'power' && (
                  <DynoTimeSeriesChart
                    run={activeRun}
                    selectedIndex={sampleIdx}
                    onSelectIndex={setSampleIdx}
                    units={units}
                  />
                )}
                {chartTab === 'boost' && (
                  <DynoBoostTurboChart
                    run={activeRun}
                    selectedIndex={sampleIdx}
                    onSelectIndex={setSampleIdx}
                  />
                )}
                {chartTab === 'thermal' && (
                  <DynoThermalNodesChart
                    run={activeRun}
                    selectedIndex={sampleIdx}
                    onSelectIndex={setSampleIdx}
                  />
                )}
                {chartTab === 'compressor' && (
                  <CompressorMapChart
                    config={activeEngine}
                    geometry={activeGeometry}
                    operatingPoints={activeRun.samples.map((s) => s.operatingPoint)}
                    syntheticBadgeLabel={dict.designer.syntheticMapBadge}
                    highlightIndex={sampleIdx}
                  />
                )}
                {chartTab === 'bsfc' && (
                  <BsfcContourChart
                    map={bsfcMap}
                    loading={bsfcLoading}
                    loadingLabel={dict.designer.bsfcLoading}
                  />
                )}
                {chartTab === 'durability' && (
                  <DurabilityPanel
                    lang={lang}
                    engineName={activeEngine.name}
                    aspiration={activeEngine.aspiration}
                    wearState={sanitizedWear}
                    testResult={durabilityResult}
                    units={units}
                    onOverhaul={onOverhaul ? () => onOverhaul(activeEngine.id) : undefined}
                  />
                )}

                {chartTab !== 'bsfc' && chartTab !== 'durability' && (
                  <div
                    style={{
                      marginTop: 10,
                      display: 'flex',
                      alignItems: 'center',
                      gap: 10,
                      flexWrap: 'wrap',
                    }}
                  >
                    <button
                      type="button"
                      id="btn-dyno-play"
                      className={`btn btn-sm ${isPlaying ? 'btn-primary' : 'btn-secondary'}`}
                      onClick={handleTogglePlayback}
                    >
                      {isPlaying ? dict.studio3d.pauseDyno : dict.studio3d.playDyno}
                    </button>
                    <input
                      type="range"
                      className="range-input"
                      style={{ flex: '1 1 200px' }}
                      min={0}
                      max={Math.max(0, activeRun.samples.length - 1)}
                      value={sampleIdx}
                      onChange={(e) => {
                        setIsPlaying(false);
                        audioRef.current?.stop();
                        setSampleIdx(Number(e.target.value));
                      }}
                      aria-label="Dyno Timeline Scrubber"
                    />
                    <button
                      type="button"
                      id="btn-dyno-wiebe"
                      className={`btn btn-sm ${showDynoWiebe ? 'btn-primary' : ''}`}
                      onClick={() => setShowDynoWiebe((v) => !v)}
                    >
                      0D Wiebe @ t={selectedSample.timeS.toFixed(1)}s
                    </button>
                  </div>
                )}

                {showDynoWiebe && chartTab !== 'durability' && (
                  <div style={{ marginTop: 14 }}>
                    {dynoWiebeLoading || !dynoWiebeResult ? (
                      <div
                        className="mono"
                        style={{
                          padding: '32px 16px',
                          textAlign: 'center',
                          color: 'var(--ink-secondary)',
                          background: 'var(--surface-inset)',
                          borderRadius: 'var(--radius-sm)',
                        }}
                      >
                        {dict.wiebe.loading}
                      </div>
                    ) : (
                      <WiebeCycleChart result={dynoWiebeResult} units={units} lang={lang} />
                    )}
                  </div>
                )}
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
