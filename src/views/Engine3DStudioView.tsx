import React, { Suspense, useEffect, useMemo, useRef, useState } from 'react';
import { ProceduralEngineAudio } from '../audio/ProceduralEngineAudio';
import { AudioControlBar } from '../components/AudioControlBar';
import { PrecisionSlider } from '../components/PrecisionSlider';
import type { Dict } from '../i18n';
import { detectGraphicsCapabilities } from '../renderer/graphicsCapabilities';
import type { EngineViewMode3D } from '../renderer/three/engineBuilder';
import type { CameraPreset3D } from '../renderer/three/EngineScene3D';
import {
  computeGeometry,
  computeProceduralAudioParams,
  estimateSteadyThermalNodes,
  evaluateInstantDamageRates,
  evaluateOperatingPoint,
  sanitizeWearState,
  toAudioSnapshot,
} from '../sim';
import type { ComponentWearState, EngineConfig } from '../sim/types';
import {
  formatHours,
  formatPowerDual,
  formatPressure,
  formatTempC,
  Units,
  type UnitPreferences,
} from '../utils/units';

const LazyEngineScene3D = React.lazy(
  () => import('../renderer/three/EngineScene3D'),
);

export interface Engine3DStudioViewProps {
  dict: Dict;
  units: UnitPreferences;
  allEngines: EngineConfig[];
  activeEngine: EngineConfig;
  wearState?: ComponentWearState;
  onSelectEngine: (engine: EngineConfig) => void;
}

export const Engine3DStudioView: React.FC<Engine3DStudioViewProps> = ({
  dict,
  units,
  allEngines,
  activeEngine,
  wearState,
  onSelectEngine,
}) => {
  const [viewMode, setViewMode] = useState<EngineViewMode3D>('cutaway');
  const [cameraPreset, setCameraPreset] = useState<CameraPreset3D>('iso');
  const [cameraTrigger, setCameraTrigger] = useState<number>(0);
  const [explodeFactor, setExplodeFactor] = useState<number>(0.72);
  const [slowMoFactor, setSlowMoFactor] = useState<number>(0.075);

  const [rpm, setRpm] = useState<number>(() =>
    Math.min(activeEngine.redlineRpm, Math.max(activeEngine.idleRpm, 1150)),
  );
  const [throttlePct, setThrottlePct] = useState<number>(65);
  const [engineBrakeActive, setEngineBrakeActive] = useState<boolean>(false);
  const [audioActive, setAudioActive] = useState<boolean>(false);
  const [audioVolume, setAudioVolume] = useState<number>(0.55);

  const audioRef = useRef<ProceduralEngineAudio | null>(null);
  const blipRafRef = useRef<number>(0);

  const gfxCaps = useMemo(() => detectGraphicsCapabilities(), []);
  const geometry = useMemo(() => computeGeometry(activeEngine), [activeEngine]);

  // Keep RPM cleanly clamped when switching between diesel (2300 rpm) and SI (5500 rpm) engines
  useEffect(() => {
    setRpm((prev) =>
      Math.min(activeEngine.redlineRpm, Math.max(activeEngine.idleRpm, prev)),
    );
  }, [activeEngine.id, activeEngine.idleRpm, activeEngine.redlineRpm]);

  const op = useMemo(
    () =>
      evaluateOperatingPoint(
        activeEngine,
        rpm,
        engineBrakeActive ? 0 : throttlePct / 100,
        undefined,
        geometry,
        { engineBrakeActive },
      ),
    [activeEngine, rpm, throttlePct, engineBrakeActive, geometry],
  );

  const thermalNodes = useMemo(() => estimateSteadyThermalNodes(op), [op]);
  const sanitizedWear = useMemo(() => sanitizeWearState(wearState), [wearState]);
  const instantDamage = useMemo(
    () => evaluateInstantDamageRates(activeEngine, geometry, op, thermalNodes),
    [activeEngine, geometry, op, thermalNodes],
  );

  const audioParams = useMemo(() => {
    const snap = toAudioSnapshot(
      op,
      activeEngine.layout,
      geometry.cylinders,
      geometry.firingOrder,
      activeEngine.fuelType,
      geometry.totalDisplacementM3,
      activeEngine.injectionPressurePa,
    );
    return computeProceduralAudioParams(snap);
  }, [op, activeEngine, geometry]);

  // Feed live physical acoustic parameters into Web Audio synthesizer whenever state updates
  useEffect(() => {
    if (audioActive && audioRef.current) {
      audioRef.current.update(audioParams);
    }
  }, [audioActive, audioParams]);

  // Clean disposal of Web Audio context & blip animation when leaving 3D Studio
  useEffect(() => {
    return () => {
      cancelAnimationFrame(blipRafRef.current);
      audioRef.current?.dispose();
      audioRef.current = null;
    };
  }, []);

  const handleToggleAudio = async () => {
    if (!audioRef.current) {
      audioRef.current = new ProceduralEngineAudio();
      audioRef.current.setVolume(audioVolume);
    }
    if (audioActive) {
      audioRef.current.stop();
      setAudioActive(false);
    } else {
      const ok = await audioRef.current.start(audioParams);
      setAudioActive(ok);
    }
  };

  const handleVolumeChange = (vol: number) => {
    setAudioVolume(vol);
    audioRef.current?.setVolume(vol);
  };

  const handleSelectCamera = (preset: CameraPreset3D) => {
    setCameraPreset(preset);
    setCameraTrigger((c) => c + 1);
  };

  const handleIdlePreset = () => {
    cancelAnimationFrame(blipRafRef.current);
    setEngineBrakeActive(false);
    setThrottlePct(12);
    setRpm(activeEngine.idleRpm);
  };

  const handleEngineBrakePreset = () => {
    cancelAnimationFrame(blipRafRef.current);
    setEngineBrakeActive(true);
    setThrottlePct(0);
    setRpm(Math.round(activeEngine.redlineRpm * 0.88));
  };

  // Interactive WOT tip-in rev blip animation (rises briskly then decelerates smoothly)
  const handleTipInBlip = () => {
    cancelAnimationFrame(blipRafRef.current);
    setEngineBrakeActive(false);
    const startRpm = Math.max(activeEngine.idleRpm, Math.min(rpm, activeEngine.governedPeakPowerRpm * 0.72));
    const peakRpm = Math.round(activeEngine.redlineRpm * 0.92);
    const t0 = performance.now();
    const riseMs = 1150;
    const holdMs = 450;
    const fallMs = 1500;

    const animate = (now: number) => {
      const elapsed = now - t0;
      if (elapsed < riseMs) {
        const u = elapsed / riseMs;
        const eased = 1 - Math.pow(1 - u, 2.2);
        setThrottlePct(100);
        setRpm(Math.round(startRpm + (peakRpm - startRpm) * eased));
        blipRafRef.current = requestAnimationFrame(animate);
      } else if (elapsed < riseMs + holdMs) {
        setThrottlePct(100);
        setRpm(peakRpm);
        blipRafRef.current = requestAnimationFrame(animate);
      } else if (elapsed < riseMs + holdMs + fallMs) {
        const u = (elapsed - riseMs - holdMs) / fallMs;
        const eased = 1 - Math.pow(1 - u, 1.8);
        setThrottlePct(15);
        setRpm(Math.round(peakRpm - (peakRpm - startRpm) * eased));
        blipRafRef.current = requestAnimationFrame(animate);
      } else {
        setThrottlePct(25);
        setRpm(Math.round(startRpm));
      }
    };
    blipRafRef.current = requestAnimationFrame(animate);
  };

  const wearSubsystems = [
    { key: 'bearings' as const, ratio: sanitizedWear.bearingFatigueRatio },
    { key: 'pistons' as const, ratio: sanitizedWear.pistonThermalFatigueRatio },
    { key: 'headGasket' as const, ratio: sanitizedWear.headGasketStressRatio },
    {
      key: 'turbo' as const,
      ratio: activeEngine.aspiration === 'naturally_aspirated' ? 0 : sanitizedWear.turboOverspeedDamageRatio,
      na: activeEngine.aspiration === 'naturally_aspirated',
    },
    { key: 'valvetrain' as const, ratio: sanitizedWear.valvetrainOverspeedRatio },
  ];

  const wearClass = (ratio: number) =>
    ratio >= 1 ? 'failed' : ratio >= 0.8 ? 'critical' : ratio >= 0.45 ? 'worn' : 'healthy';

  return (
    <div>
      <div className="page-header">
        <div>
          <h1 className="page-title">{dict.studio3d.title}</h1>
          <p className="page-subtitle">{dict.studio3d.subtitle}</p>
        </div>

        <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8, alignItems: 'center' }}>
          <span className="pill" data-testid="studio3d-gfx-badge">
            {gfxCaps.rendererLabel}
          </span>
          {gfxCaps.webgpu && (
            <span className="pill" style={{ color: 'var(--accent-emerald)' }}>
              WebGPU Ready
            </span>
          )}
        </div>
      </div>

      <div className="ecu-layout">
        {/* LEFT: Interactive Three.js 3D Stage */}
        <div className="panel" style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
          {/* View Mode & Camera Presets Toolbar */}
          <div
            style={{
              display: 'flex',
              flexWrap: 'wrap',
              justifyContent: 'space-between',
              gap: 10,
              alignItems: 'center',
            }}
          >
            <div className="segmented" role="tablist" aria-label="3D View Mode">
              {(
                [
                  ['assembled', dict.studio3d.modes.assembled],
                  ['cutaway', dict.studio3d.modes.cutaway],
                  ['exploded', dict.studio3d.modes.exploded],
                  ['thermal', dict.studio3d.modes.thermal],
                  ['wear', dict.studio3d.modes.wear],
                ] as const
              ).map(([modeId, label]) => (
                <button
                  key={modeId}
                  type="button"
                  id={`btn-3d-mode-${modeId}`}
                  role="tab"
                  aria-selected={viewMode === modeId}
                  className={`segmented-btn ${viewMode === modeId ? 'active' : ''}`}
                  onClick={() => setViewMode(modeId)}
                >
                  {label}
                </button>
              ))}
            </div>

            <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6 }}>
              {(
                [
                  ['iso', dict.studio3d.cameras.iso],
                  ['front', dict.studio3d.cameras.front],
                  ['side', dict.studio3d.cameras.side],
                  ['top', dict.studio3d.cameras.top],
                  ['closeup', dict.studio3d.cameras.closeup],
                ] as const
              ).map(([camId, label]) => (
                <button
                  key={camId}
                  type="button"
                  id={`btn-3d-cam-${camId}`}
                  className={`btn btn-sm ${cameraPreset === camId ? 'btn-secondary' : ''}`}
                  onClick={() => handleSelectCamera(camId)}
                >
                  {label}
                </button>
              ))}
            </div>
          </div>

          {/* Lazy-Loaded Three.js 3D Viewport */}
          <Suspense
            fallback={
              <div
                style={{
                  height: 460,
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'center',
                  background: '#07090c',
                  borderRadius: 'var(--radius-sm)',
                  border: '1px solid var(--border-subtle)',
                }}
                className="mono"
              >
                {dict.studio3d.loading3d}
              </div>
            }
          >
            <LazyEngineScene3D
              config={activeEngine}
              rpm={rpm}
              throttle={engineBrakeActive ? 0 : throttlePct / 100}
              operatingPoint={op}
              thermalNodes={thermalNodes}
              wearState={sanitizedWear}
              viewMode={viewMode}
              explodeFactor={explodeFactor}
              cameraPreset={cameraPreset}
              cameraPresetTrigger={cameraTrigger}
              slowMotionFactor={slowMoFactor}
              heightPx={460}
            />
          </Suspense>

          {/* Explode Factor Slider (when in Exploded mode) & Thermal / Wear Scale Legend */}
          {viewMode === 'exploded' && (
            <PrecisionSlider
              id="slider-3d-explode"
              label={dict.studio3d.explodeSlider}
              value={explodeFactor * 100}
              min={0}
              max={100}
              step={5}
              unit="%"
              onChange={(v) => setExplodeFactor(v / 100)}
            />
          )}

          {viewMode === 'thermal' && (
            <div
              className="mono"
              style={{
                display: 'flex',
                flexWrap: 'wrap',
                alignItems: 'center',
                justifyContent: 'space-between',
                gap: 10,
                padding: '8px 12px',
                borderRadius: 'var(--radius-sm)',
                background: 'var(--surface-inset)',
                border: '1px solid var(--border-subtle)',
                fontSize: 11.5,
              }}
            >
              <span style={{ color: '#60a5fa' }}>−15 °C</span>
              <span
                style={{
                  flex: '1 1 200px',
                  height: 10,
                  borderRadius: 5,
                  background:
                    'linear-gradient(90deg, #1f57e0 0%, #14add9 18%, #12bd85 36%, #ebd21f 58%, #f56b14 78%, #f52929 100%)',
                }}
              />
              <span style={{ color: '#f87171' }}>800 °C+</span>
              <span style={{ color: 'var(--ink-secondary)' }}>
                Piston {formatTempC(thermalNodes.pistonTempK)} · EGT {formatTempC(thermalNodes.exhaustSystemTempK)} · Turbo {formatTempC(thermalNodes.turboHousingTempK)}
              </span>
            </div>
          )}

          {viewMode === 'wear' && (
            <div
              className="mono"
              style={{
                display: 'flex',
                flexWrap: 'wrap',
                alignItems: 'center',
                justifyContent: 'space-between',
                gap: 10,
                padding: '8px 12px',
                borderRadius: 'var(--radius-sm)',
                background: 'var(--surface-inset)',
                border: '1px solid var(--border-subtle)',
                fontSize: 11.5,
              }}
            >
              <span style={{ color: 'var(--accent-emerald)' }}>0% {dict.durability.statuses.healthy}</span>
              <span
                style={{
                  flex: '1 1 180px',
                  height: 10,
                  borderRadius: 5,
                  background:
                    'linear-gradient(90deg, #10b981 0%, #47cc6b 30%, #f59e0b 55%, #f97316 82%, #ef4444 100%)',
                }}
              />
              <span style={{ color: 'var(--accent-red)' }}>100% {dict.durability.statuses.failed}</span>
              <span style={{ color: 'var(--ink-secondary)' }}>
                {dict.durability.labels.overallHealth}: {(sanitizedWear.overallHealthRatio * 100).toFixed(0)}% · {formatHours(sanitizedWear.operatingHours)}
              </span>
            </div>
          )}

          <div
            style={{
              display: 'flex',
              flexWrap: 'wrap',
              justifyContent: 'space-between',
              alignItems: 'center',
              gap: 10,
            }}
          >
            <span className="field-hint">{dict.studio3d.orbitHint}</span>
            <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
              <span style={{ fontSize: 12, color: 'var(--ink-secondary)' }}>
                {dict.studio3d.slowMoLabel}:
              </span>
              {(
                [
                  [0.03, '1:33'],
                  [0.075, '1:13'],
                  [0.18, '1:5'],
                ] as const
              ).map(([factor, lbl]) => (
                <button
                  key={lbl}
                  type="button"
                  className={`btn btn-sm ${slowMoFactor === factor ? 'btn-primary' : ''}`}
                  onClick={() => setSlowMoFactor(factor)}
                >
                  {lbl}
                </button>
              ))}
            </div>
          </div>
        </div>

        {/* RIGHT: Live Test Stand, Procedural Web Audio Console & Telemetry */}
        <div style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
          <div className="panel" style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
            <div className="panel-header" style={{ marginBottom: 0 }}>
              <h2 className="panel-title">{dict.studio3d.standTitle}</h2>
              <span className="mono" style={{ fontSize: 12, color: 'var(--accent-amber)' }}>
                {activeEngine.layout} · {Units.m3ToLiters(geometry.totalDisplacementM3).toFixed(2)} L
              </span>
            </div>

            <div className="field-group" style={{ marginBottom: 0 }}>
              <label htmlFor="select-3d-engine" className="field-label">
                {dict.studio3d.selectEngine}
              </label>
              <select
                id="select-3d-engine"
                className="select-input"
                value={activeEngine.id}
                onChange={(e) => {
                  const found = allEngines.find((x) => x.id === e.target.value);
                  if (found) onSelectEngine(found);
                }}
              >
                {allEngines.map((eng) => (
                  <option key={eng.id} value={eng.id}>
                    {eng.name} ({eng.layout} · {dict.designer.aspirations[eng.aspiration]})
                  </option>
                ))}
              </select>
            </div>

            {/* Tactile Procedural Web Audio Console */}
            <AudioControlBar
              active={audioActive}
              volume={audioVolume}
              audioParams={audioParams}
              labelOn={dict.studio3d.audioOn}
              labelOff={dict.studio3d.audioOff}
              volumeLabel={dict.studio3d.volume}
              onToggle={handleToggleAudio}
              onVolumeChange={handleVolumeChange}
            />

            {/* Quick Action Stand Presets */}
            <div className="btn-row">
              <button
                type="button"
                id="btn-3d-idle"
                className="btn btn-sm"
                onClick={handleIdlePreset}
              >
                {dict.studio3d.presetIdle}
              </button>
              <button
                type="button"
                id="btn-3d-blip"
                className="btn btn-sm btn-primary"
                onClick={handleTipInBlip}
              >
                {dict.studio3d.presetBlip}
              </button>
              <button
                type="button"
                id="btn-3d-brake"
                className={`btn btn-sm ${engineBrakeActive ? 'btn-danger' : 'btn-secondary'}`}
                onClick={handleEngineBrakePreset}
              >
                {dict.studio3d.presetBrake}
              </button>
            </div>

            <PrecisionSlider
              id="slider-3d-rpm"
              label={dict.studio3d.rpmLabel}
              value={rpm}
              min={activeEngine.idleRpm}
              max={activeEngine.redlineRpm}
              step={25}
              unit="rpm"
              onChange={setRpm}
            />

            <PrecisionSlider
              id="slider-3d-throttle"
              label={dict.studio3d.throttleLabel}
              value={engineBrakeActive ? 0 : throttlePct}
              min={0}
              max={100}
              step={5}
              unit="%"
              onChange={(v) => {
                setEngineBrakeActive(false);
                setThrottlePct(v);
              }}
            />
          </div>

          {/* Live Physics & Thermal Telemetry Strip */}
          <div className="panel">
            <div className="two-col-grid" style={{ gap: 10 }}>
              <div className="kpi-card">
                <span className="kpi-label">{dict.common.metrics.power}</span>
                <span className="kpi-value" style={{ color: 'var(--accent-cyan)', fontSize: 18 }}>
                  {formatPowerDual(op.brakePowerW, units.power)}
                </span>
                <span className="kpi-sub mono">{rpm} rpm</span>
              </div>
              <div className="kpi-card">
                <span className="kpi-label">{dict.common.metrics.torque}</span>
                <span className="kpi-value" style={{ color: 'var(--accent-amber)', fontSize: 18 }}>
                  {op.torqueNm.toFixed(0)} Nm
                </span>
                <span className="kpi-sub mono">
                  BMEP {formatPressure(op.bmepPa, units.pressure, 1)}
                </span>
              </div>
              <div className="kpi-card">
                <span className="kpi-label">{dict.common.metrics.boost}</span>
                <span className="kpi-value" style={{ fontSize: 18 }}>
                  {formatPressure(op.boostGaugePa, units.pressure, 2)}
                </span>
                <span className="kpi-sub mono">
                  Turbo {(op.compressor.turboSpeedRpm / 1000).toFixed(1)}k rpm
                </span>
              </div>
              <div className="kpi-card">
                <span className="kpi-label">{dict.common.metrics.peakPcp}</span>
                <span className="kpi-value" style={{ fontSize: 18 }}>
                  {formatPressure(op.peakCylinderPressurePa, units.pressure, 0)}
                </span>
                <span className="kpi-sub mono">
                  EGT {formatTempC(op.exhaustTempK)}
                </span>
              </div>
            </div>
          </div>

          {/* Compact Read-Only Component Health & Instant B10 Card */}
          <div className="panel" data-testid="studio3d-wear-health-card">
            <div className="panel-header" style={{ marginBottom: 8 }}>
              <h2 className="panel-title">{dict.studio3d.wearHealthTitle}</h2>
              <span
                className={`pill ${
                  sanitizedWear.status === 'failed' || sanitizedWear.status === 'critical'
                    ? 'pill-critical'
                    : sanitizedWear.status === 'worn'
                      ? 'pill-warning'
                      : 'pill-ok'
                }`}
              >
                {(sanitizedWear.overallHealthRatio * 100).toFixed(0)}% ·{' '}
                {dict.durability.statuses[sanitizedWear.status]}
              </span>
            </div>

            <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
              {wearSubsystems.map((sub) => (
                <div
                  key={sub.key}
                  style={{ display: 'flex', alignItems: 'center', gap: 8, fontSize: 12 }}
                >
                  <span
                    style={{
                      width: 112,
                      color: 'var(--ink-secondary)',
                      whiteSpace: 'nowrap',
                      overflow: 'hidden',
                      textOverflow: 'ellipsis',
                    }}
                  >
                    {dict.durability.subsystems[sub.key]}
                  </span>
                  <div className="wear-bar" style={{ flex: 1 }}>
                    <div
                      className={`wear-fill ${wearClass(sub.ratio)}`}
                      style={{ width: `${Math.min(100, Math.max(0, sub.ratio * 100))}%` }}
                    />
                  </div>
                  <span className="mono" style={{ width: 46, textAlign: 'right', fontSize: 11.5 }}>
                    {sub.na ? 'NA' : `${(sub.ratio * 100).toFixed(0)}%`}
                  </span>
                </div>
              ))}
            </div>

            <div
              className="mono"
              style={{
                display: 'flex',
                justifyContent: 'space-between',
                alignItems: 'center',
                gap: 8,
                marginTop: 10,
                paddingTop: 8,
                borderTop: '1px solid var(--border-subtle)',
                fontSize: 11.5,
                color: 'var(--ink-secondary)',
              }}
            >
              <span>{dict.studio3d.instantB10}:</span>
              <strong style={{ color: 'var(--accent-cyan)' }}>
                {formatHours(instantDamage.instantB10LifeHours)} (
                {dict.durability.subsystems[instantDamage.limitingComponent]})
              </strong>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
};
