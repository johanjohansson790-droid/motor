import React, { useEffect, useMemo, useRef, useState } from 'react';
import { ProceduralEngineAudio } from '../audio/ProceduralEngineAudio';
import {
  VehicleBrakesThermalChart,
  VehicleDrivetrainChart,
  VehicleEnergyChart,
  VehicleRouteSpeedChart,
} from '../components/charts/VehicleCharts';
import { PrecisionSlider } from '../components/PrecisionSlider';
import { computeGeometry } from '../sim/design/geometry';
import { computeProceduralAudioParams } from '../sim/audio/audioParams';
import type {
  EngineBrakeMode,
  EngineConfig,
  FuelType,
  RouteId,
  ShiftStrategyId,
  TransmissionId,
  VehicleConfig,
  VehiclePresetId,
  VehicleRunOptions,
  VehicleRunRecord,
  VehicleRunResult,
} from '../sim/types';
import {
  AXLE_RATIO_PRESETS,
  computeCruiseRpmAtSpeed,
  getVehiclePreset,
  sanitizeVehicleConfig,
} from '../sim/vehicle/drivetrain';
import { getRouteProfile, ROUTE_LIST } from '../sim/vehicle/routes';
import {
  createPersistableVehicleRun,
  exportVehicleRunToCsv,
  exportVehicleRunToJson,
} from '../sim/vehicle/vehicleExport';
import {
  runVehicleSimulation,
  vehicleSampleToAudioSnapshot,
} from '../sim/vehicle/vehicleSim';
import {
  formatBsfc,
  formatPressure,
  formatTempC,
  Units,
  type UnitPreferences,
} from '../utils/units';

type VehicleChartTab = 'route_speed' | 'drivetrain' | 'brakes_thermal' | 'energy';
type PlaybackRate = 1 | 4 | 10;

export interface VehicleTestViewProps {
  lang?: 'sv' | 'en';
  units: UnitPreferences;
  allEngines: EngineConfig[];
  activeEngine: EngineConfig;
  savedRuns: VehicleRunRecord[];
  onSelectEngine: (engine: EngineConfig) => void;
  onSaveRun: (run: VehicleRunRecord) => void;
  onDeleteRun: (runId: string) => void;
  onNotify: (msg: string) => void;
  onRunSimulation?: (
    engine: EngineConfig,
    vehicle: VehicleConfig,
    routeId: RouteId,
    options: VehicleRunOptions,
    recordWear?: boolean,
  ) => Promise<VehicleRunResult>;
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

function isGaseousFuel(fuelType: FuelType): boolean {
  return fuelType === 'lng_dual_fuel' || fuelType === 'cng' || fuelType === 'hydrogen';
}

function formatDurationMmSs(seconds: number): string {
  const safe = Math.max(0, Math.round(seconds));
  const mins = Math.floor(safe / 60);
  const secs = safe % 60;
  return `${mins}:${secs.toString().padStart(2, '0')}`;
}

function formatTripFuelPrimary(
  fuelVolumePerM: number,
  fuelMassPerM: number,
  fuelType: FuelType,
): { primary: string; secondary: string } {
  const lPer100Km = fuelVolumePerM * 1e8;
  const kgPer100Km = fuelMassPerM * 1e5;
  if (isGaseousFuel(fuelType)) {
    return {
      primary: `${kgPer100Km.toFixed(1)} kg/100 km`,
      secondary: fuelType === 'hydrogen' ? 'H₂-ICE (0 CO₂)' : `${lPer100Km.toFixed(1)} L/100 km`,
    };
  }
  return {
    primary: `${lPer100Km.toFixed(1)} L/100 km`,
    secondary: `${kgPer100Km.toFixed(1)} kg/100 km`,
  };
}

const ROUTE_LABELS: Record<
  RouteId,
  { sv: { title: string; desc: string }; en: { title: string; desc: string } }
> = {
  eu_highway_ecoloop: {
    sv: {
      title: 'EU Motorväg EcoLoop',
      desc: '20 km · ±1,4% · Net Δh = 0 m · VECTO-fjärrtrafik 80 km/h',
    },
    en: {
      title: 'EU Highway EcoLoop',
      desc: '20 km · ±1.4% · Net Δh = 0 m · VECTO long-haul 80 km/h',
    },
  },
  nordic_timber_hct: {
    sv: {
      title: 'Nordisk Timmer HCT',
      desc: '18 km · Skogsväg + 2,5 km +4,5% Hallandsåsen-stigning',
    },
    en: {
      title: 'Nordic Timber HCT',
      desc: '18 km · Forest road + 2.5 km +4.5% Hallandsåsen climb',
    },
  },
  alpine_pass_veb: {
    sv: {
      title: 'Alppass VEB+ Nedfart',
      desc: '16 km · +5,5% klättring + 8,5 km -6,5/-7,5% utför · Höjdläges-p(z)',
    },
    en: {
      title: 'Alpine Pass VEB+ Descent',
      desc: '16 km · +5.5% ascent + 8.5 km -6.5/-7.5% descent · Barometric p(z)',
    },
  },
  regional_distribution: {
    sv: {
      title: 'Regional Distribution',
      desc: '12 km · 4 fulla stopp & starter · Turbolagg, kopplingsslir & ramp',
    },
    en: {
      title: 'Regional Distribution',
      desc: '12 km · 4 full stops & launches · Turbo lag, clutch slip & ramps',
    },
  },
};

export const VehicleTestView: React.FC<VehicleTestViewProps> = ({
  lang = 'sv',
  units,
  allEngines,
  activeEngine,
  savedRuns,
  onSelectEngine,
  onSaveRun,
  onDeleteRun,
  onNotify,
  onRunSimulation,
}) => {
  const [vehicle, setVehicle] = useState<VehicleConfig>(() => getVehiclePreset('eu_40t_semi'));
  const [routeId, setRouteId] = useState<RouteId>('eu_highway_ecoloop');
  const [ambientTempC, setAmbientTempC] = useState<number>(25);
  const [coldStart, setColdStart] = useState<boolean>(false);
  const [showCustomChassis, setShowCustomChassis] = useState<boolean>(false);

  const [chartTab, setChartTab] = useState<VehicleChartTab>('route_speed');
  const [isRunning, setIsRunning] = useState<boolean>(false);
  const [activeRun, setActiveRun] = useState<VehicleRunResult | null>(null);
  const [sampleIdx, setSampleIdx] = useState<number>(0);

  const [isPlaying, setIsPlaying] = useState<boolean>(false);
  const [playbackRate, setPlaybackRate] = useState<PlaybackRate>(1);
  const audioRef = useRef<ProceduralEngineAudio | null>(null);
  const runSeqRef = useRef(0);

  const activeGeometry = useMemo(() => computeGeometry(activeEngine), [activeEngine]);
  const cruiseRpm80 = useMemo(
    () => computeCruiseRpmAtSpeed(vehicle, 80 / 3.6),
    [vehicle],
  );
  const activeRoute = useMemo(() => getRouteProfile(routeId), [routeId]);

  const executeRun = async (
    eng: EngineConfig,
    veh: VehicleConfig,
    rId: RouteId,
    ambC: number,
    isCold: boolean,
    recordWear: boolean,
  ): Promise<VehicleRunResult> => {
    const now = Date.now();
    const opts: VehicleRunOptions = {
      ambient: {
        pressurePa: 101_325,
        temperatureK: Units.celsiusToKelvin(isCold ? -15 : ambC),
      },
      coldStart: isCold,
      dtS: 0.05,
      sampleIntervalS: 0.5,
      createdAt: now,
      runId: `veh-${eng.id}-${rId}-${veh.presetId}-${Math.round(veh.grossMassKg / 1000)}t-${now}-${++runSeqRef.current}`,
    };
    if (onRunSimulation) {
      return onRunSimulation(eng, veh, rId, opts, recordWear);
    }
    return runVehicleSimulation(eng, veh, rId, opts);
  };

  // Run an initial simulation when switching active engine so instruments are immediately alive
  useEffect(() => {
    let cancelled = false;
    setIsRunning(true);
    executeRun(activeEngine, vehicle, routeId, ambientTempC, coldStart, false)
      .then((res) => {
        if (!cancelled) {
          setActiveRun(res);
          setSampleIdx(Math.floor(res.samples.length * 0.5));
          setIsRunning(false);
        }
      })
      .catch(() => {
        if (!cancelled) setIsRunning(false);
      });
    return () => {
      cancelled = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [activeEngine.id]);

  // Clean up procedural audio on unmount
  useEffect(() => {
    return () => {
      audioRef.current?.dispose();
      audioRef.current = null;
    };
  }, []);

  // Stop playback when run or engine changes
  useEffect(() => {
    setIsPlaying(false);
    audioRef.current?.stop();
  }, [activeRun?.id, activeEngine.id]);

  // Playback loop (1x with live ProceduralEngineAudio; 4x/10x silent fast scrub)
  useEffect(() => {
    if (!isPlaying || !activeRun || activeRun.samples.length < 2) return;
    let rafId = 0;
    const startSample = activeRun.samples[sampleIdx] ?? activeRun.samples[0]!;
    const startSimTimeS = startSample.timeS;
    const wallStart = performance.now();

    if (playbackRate !== 1) {
      audioRef.current?.stop();
    }

    const tick = (now: number) => {
      const targetSimT = startSimTimeS + ((now - wallStart) / 1000) * playbackRate;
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
      if (playbackRate === 1 && audioRef.current?.isRunning()) {
        const snap = vehicleSampleToAudioSnapshot(cur, activeEngine, activeGeometry);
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
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isPlaying, playbackRate, activeRun, activeEngine, activeGeometry]);

  const handleSelectPreset = (presetId: VehiclePresetId) => {
    if (presetId === 'custom') {
      setShowCustomChassis(true);
      setVehicle((prev) => ({ ...prev, presetId: 'custom' }));
      return;
    }
    setShowCustomChassis(false);
    const next = getVehiclePreset(presetId);
    setVehicle((prev) => ({
      ...next,
      shiftStrategy: prev.shiftStrategy,
      engineBrakeMode: prev.engineBrakeMode,
    }));
  };

  const updateVehicle = (patch: Partial<VehicleConfig>) => {
    setVehicle((prev) => sanitizeVehicleConfig({ ...prev, ...patch }));
  };

  const handleRunTest = async () => {
    setIsRunning(true);
    try {
      const res = await executeRun(activeEngine, vehicle, routeId, ambientTempC, coldStart, true);
      setActiveRun(res);
      // Jump crosshair to peak brake temp on Alpine Pass, else midpoint
      if (routeId === 'alpine_pass_veb' && res.samples.length > 0) {
        let peakIdx = 0;
        let peakK = -Infinity;
        for (let i = 0; i < res.samples.length; i++) {
          if (res.samples[i]!.serviceBrakeTempK > peakK) {
            peakK = res.samples[i]!.serviceBrakeTempK;
            peakIdx = i;
          }
        }
        setSampleIdx(peakIdx);
        setChartTab('brakes_thermal');
      } else {
        setSampleIdx(Math.floor(res.samples.length * 0.55));
      }
    } finally {
      setIsRunning(false);
    }
  };

  const handleSaveRun = () => {
    if (!activeRun) return;
    const persistable = createPersistableVehicleRun(activeRun, 320);
    onSaveRun(persistable);
    onNotify(lang === 'sv' ? 'Fordonstest sparat' : 'Vehicle run saved');
  };

  const handleExportCsv = () => {
    if (!activeRun) return;
    const csv = exportVehicleRunToCsv(activeRun);
    downloadTextFile(
      `${activeRun.engineName.replace(/\s+/g, '_')}_${activeRun.routeId}.csv`,
      csv,
      'text/csv;charset=utf-8',
    );
    onNotify(lang === 'sv' ? 'CSV exporterad' : 'CSV exported');
  };

  const handleExportJson = () => {
    if (!activeRun) return;
    const json = exportVehicleRunToJson(activeRun);
    downloadTextFile(
      `${activeRun.engineName.replace(/\s+/g, '_')}_${activeRun.routeId}.json`,
      json,
      'application/json',
    );
    onNotify(lang === 'sv' ? 'JSON exporterad' : 'JSON exported');
  };

  const handleTogglePlayback = async () => {
    if (!activeRun || activeRun.samples.length < 2) return;
    if (isPlaying) {
      setIsPlaying(false);
      audioRef.current?.stop();
      return;
    }
    const startIdx = sampleIdx >= activeRun.samples.length - 1 ? 0 : sampleIdx;
    if (startIdx !== sampleIdx) setSampleIdx(startIdx);

    if (playbackRate === 1) {
      if (!audioRef.current) {
        audioRef.current = new ProceduralEngineAudio();
        audioRef.current.setVolume(0.5);
      }
      const snap = vehicleSampleToAudioSnapshot(
        activeRun.samples[startIdx]!,
        activeEngine,
        activeGeometry,
      );
      await audioRef.current.start(computeProceduralAudioParams(snap));
    }
    setIsPlaying(true);
  };

  const selectedSample =
    activeRun && activeRun.samples.length > 0
      ? activeRun.samples[Math.min(activeRun.samples.length - 1, Math.max(0, sampleIdx))]!
      : null;

  const sv = lang === 'sv';

  return (
    <div>
      <div className="page-header">
        <div>
          <h1 className="page-title">
            {sv ? 'Fordonstest & Drivlina' : 'Vehicle & Drivetrain Test'}
          </h1>
          <p className="page-subtitle">
            {sv
              ? 'Kopplad längsdynamik (40–74 t), 12/16-växlade växellådor, VEB+ motorbroms och termisk färdbromsmodell på europeiska testrutter.'
              : 'Coupled heavy-duty longitudinal dynamics (40–74 t), 12/16-speed gearboxes, VEB+ engine braking, and thermal service brake ODE on European test routes.'}
          </p>
        </div>

        <div className="btn-row">
          <button
            type="button"
            id="btn-vehicle-run"
            className="btn btn-primary"
            disabled={isRunning}
            onClick={handleRunTest}
          >
            {isRunning
              ? sv
                ? 'Simulerar…'
                : 'Simulating…'
              : sv
                ? 'Kör fordonstest'
                : 'Run Vehicle Test'}
          </button>
          <button
            type="button"
            id="btn-vehicle-save"
            className="btn"
            disabled={!activeRun}
            onClick={handleSaveRun}
          >
            {sv ? 'Spara körning' : 'Save Run'}
          </button>
          <button
            type="button"
            id="btn-vehicle-csv"
            className="btn"
            disabled={!activeRun}
            onClick={handleExportCsv}
          >
            CSV
          </button>
          <button
            type="button"
            id="btn-vehicle-json"
            className="btn"
            disabled={!activeRun}
            onClick={handleExportJson}
          >
            JSON
          </button>
        </div>
      </div>

      <div className="dyno-grid">
        {/* LEFT CONTROL CONSOLE */}
        <div style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
          <div className="panel" style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
            {/* Engine Selector */}
            <div className="field-group" style={{ marginBottom: 0 }}>
              <label htmlFor="select-vehicle-engine" className="field-label">
                {sv ? 'Aktiv motor' : 'Active Engine'}
              </label>
              <select
                id="select-vehicle-engine"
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

            {/* Vehicle Class Presets */}
            <div className="field-group" style={{ marginBottom: 0 }}>
              <span className="field-label">
                <span>{sv ? 'Fordonskombination' : 'Vehicle Combination'}</span>
                <span className="mono">{(vehicle.grossMassKg / 1000).toFixed(0)} t · {vehicle.axleCount} ax</span>
              </span>
              <div className="segmented" role="group" aria-label="Vehicle Preset">
                {(
                  [
                    ['eu_40t_semi', '40 t EU'],
                    ['nordic_64t_modular', '64 t Nordic'],
                    ['nordic_74t_hct', '74 t HCT'],
                    ['custom', sv ? 'Egen' : 'Custom'],
                  ] as const
                ).map(([pid, label]) => (
                  <button
                    key={pid}
                    type="button"
                    id={`btn-preset-${pid}`}
                    className={`segmented-btn ${vehicle.presetId === pid ? 'active' : ''}`}
                    onClick={() => handleSelectPreset(pid)}
                  >
                    {label}
                  </button>
                ))}
              </div>
            </div>

            {/* Transmission */}
            <div className="field-group" style={{ marginBottom: 0 }}>
              <label htmlFor="select-vehicle-transmission" className="field-label">
                {sv ? 'Växellåda' : 'Transmission'}
              </label>
              <select
                id="select-vehicle-transmission"
                className="select-input"
                value={vehicle.transmissionId}
                onChange={(e) =>
                  updateVehicle({ transmissionId: e.target.value as TransmissionId })
                }
              >
                <option value="amt12_direct">
                  {sv ? '12-vxl AMT Direkt (1,00:1)' : '12-spd AMT Direct (1.00:1)'}
                </option>
                <option value="amt12_overdrive">
                  {sv ? '12-vxl AMT Overdrive (0,78:1)' : '12-spd AMT Overdrive (0.78:1)'}
                </option>
                <option value="split16_range">
                  {sv ? '16-vxl Split/Range Tung (0,84:1)' : '16-spd Split/Range HD (0.84:1)'}
                </option>
              </select>
            </div>

            {/* Axle Ratio + Live Cruise RPM @ 80 km/h */}
            <div className="field-group" style={{ marginBottom: 0 }}>
              <div className="field-label">
                <span>{sv ? 'Bakaxelutväxling' : 'Rear Axle Ratio'}</span>
                <span className="pill mono" data-testid="vehicle-cruise-rpm">
                  {Math.round(cruiseRpm80)} rpm @ 80 km/h
                </span>
              </div>
              <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6 }}>
                {AXLE_RATIO_PRESETS.map((r) => (
                  <button
                    key={r}
                    type="button"
                    className={`btn btn-sm ${Math.abs(vehicle.axleRatio - r) < 0.01 ? 'btn-secondary' : ''}`}
                    style={{ flex: '1 1 62px', padding: '0 8px' }}
                    onClick={() => updateVehicle({ axleRatio: r })}
                  >
                    {r.toFixed(2)}
                  </button>
                ))}
              </div>
              <PrecisionSlider
                id="slider-vehicle-axle"
                label={sv ? 'Finjustera bakaxel' : 'Fine Axle Ratio'}
                value={vehicle.axleRatio}
                min={2.31}
                max={3.73}
                step={0.02}
                decimals={2}
                unit=":1"
                onChange={(v) => updateVehicle({ axleRatio: v })}
              />
            </div>

            {/* Shift Strategy */}
            <div className="field-group" style={{ marginBottom: 0 }}>
              <span className="field-label">{sv ? 'Växlingsstrategi' : 'Shift Strategy'}</span>
              <div className="segmented" role="group" aria-label="Shift Strategy">
                {(
                  [
                    ['eco', 'Eco'],
                    ['balanced', sv ? 'Balanserad' : 'Balanced'],
                    ['power', 'Power'],
                  ] as readonly [ShiftStrategyId, string][]
                ).map(([sid, label]) => (
                  <button
                    key={sid}
                    type="button"
                    id={`btn-shift-${sid}`}
                    className={`segmented-btn ${vehicle.shiftStrategy === sid ? 'active' : ''}`}
                    onClick={() => updateVehicle({ shiftStrategy: sid })}
                  >
                    {label}
                  </button>
                ))}
              </div>
            </div>

            {/* Engine Brake Mode */}
            <div className="field-group" style={{ marginBottom: 0 }}>
              <span className="field-label">{sv ? 'Motorbroms / VEB+' : 'Engine Brake / VEB+'}</span>
              <div className="segmented" role="group" aria-label="Engine Brake Mode">
                {(
                  [
                    ['veb_plus', 'VEB+'],
                    ['exhaust_brake', sv ? 'Avgasbroms' : 'Exhaust'],
                    ['off', sv ? 'Av (Endast färdbroms)' : 'Off (Service Only)'],
                  ] as readonly [EngineBrakeMode, string][]
                ).map(([bid, label]) => (
                  <button
                    key={bid}
                    type="button"
                    id={`btn-veb-${bid}`}
                    className={`segmented-btn ${vehicle.engineBrakeMode === bid ? 'active' : ''}`}
                    onClick={() => updateVehicle({ engineBrakeMode: bid })}
                  >
                    {label}
                  </button>
                ))}
              </div>
            </div>

            {/* Ambient & Cold Start */}
            <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
              <PrecisionSlider
                id="slider-vehicle-ambient"
                label={sv ? 'Omgivningstemperatur' : 'Ambient Temp'}
                value={coldStart ? -15 : ambientTempC}
                min={-20}
                max={40}
                step={5}
                unit="°C"
                disabled={coldStart}
                onChange={setAmbientTempC}
              />
              <button
                type="button"
                id="btn-vehicle-coldstart"
                className={`btn btn-sm ${coldStart ? 'btn-secondary' : ''}`}
                onClick={() => setColdStart((v) => !v)}
              >
                {coldStart
                  ? sv
                    ? '✓ Kallstart -15 °C aktiv'
                    : '✓ Cold Start -15 °C Active'
                  : sv
                    ? 'Aktivera kallstart (-15 °C)'
                    : 'Enable Cold Start (-15 °C)'}
              </button>
            </div>

            {/* Expandable Custom Chassis Sliders */}
            {(showCustomChassis || vehicle.presetId === 'custom') && (
              <div style={{ display: 'flex', flexDirection: 'column', gap: 8, paddingTop: 4 }}>
                <PrecisionSlider
                  id="slider-vehicle-mass"
                  label={sv ? 'Bruttovikt (GCW)' : 'Gross Mass (GCW)'}
                  value={vehicle.grossMassKg / 1000}
                  min={12}
                  max={90}
                  step={2}
                  unit="t"
                  onChange={(t) =>
                    updateVehicle({
                      presetId: 'custom',
                      grossMassKg: t * 1000,
                      axleCount: Math.max(2, Math.min(10, Math.round(t / 8))),
                    })
                  }
                />
                <PrecisionSlider
                  id="slider-vehicle-cd"
                  label={sv ? 'Luftmotstånd Cd' : 'Drag Coeff Cd'}
                  value={vehicle.dragCoefficient}
                  min={0.45}
                  max={0.85}
                  step={0.02}
                  decimals={2}
                  unit=""
                  onChange={(cd) => updateVehicle({ presetId: 'custom', dragCoefficient: cd })}
                />
                <PrecisionSlider
                  id="slider-vehicle-crr"
                  label={sv ? 'Rullmotstånd Crr' : 'Rolling Resist Crr'}
                  value={vehicle.rollingResistanceCoeff * 1000}
                  min={4.0}
                  max={12.0}
                  step={0.5}
                  decimals={1}
                  unit="‰"
                  onChange={(v) =>
                    updateVehicle({ presetId: 'custom', rollingResistanceCoeff: v / 1000 })
                  }
                />
                <PrecisionSlider
                  id="slider-vehicle-wheel"
                  label={sv ? 'Hjulradie r_w' : 'Wheel Radius r_w'}
                  value={vehicle.wheelRadiusM * 1000}
                  min={420}
                  max={580}
                  step={5}
                  unit="mm"
                  onChange={(mm) => updateVehicle({ presetId: 'custom', wheelRadiusM: mm / 1000 })}
                />
              </div>
            )}
          </div>

          {/* 4 European/Nordic Route Cards */}
          <div className="panel" style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
            <div className="panel-header" style={{ marginBottom: 4 }}>
              <h2 className="panel-title">{sv ? 'Testrutter' : 'Test Routes'}</h2>
              <span className="mono" style={{ fontSize: 12, color: 'var(--ink-secondary)' }}>
                {(activeRoute.totalDistanceM / 1000).toFixed(0)} km
              </span>
            </div>
            {ROUTE_LIST.map((r) => {
              const selected = r.id === routeId;
              const txt = ROUTE_LABELS[r.id][lang];
              return (
                <button
                  key={r.id}
                  type="button"
                  id={`btn-route-${r.id}`}
                  onClick={() => setRouteId(r.id)}
                  style={{
                    minHeight: 54,
                    textAlign: 'left',
                    padding: '10px 12px',
                    borderRadius: 8,
                    border: selected
                      ? '1px solid var(--accent-amber)'
                      : '1px solid var(--border-subtle)',
                    background: selected
                      ? 'rgba(245, 158, 11, 0.12)'
                      : 'var(--surface-inset)',
                    color: 'var(--ink-primary)',
                    cursor: 'pointer',
                    display: 'flex',
                    flexDirection: 'column',
                    gap: 3,
                  }}
                >
                  <div
                    style={{
                      display: 'flex',
                      justifyContent: 'space-between',
                      alignItems: 'center',
                      gap: 8,
                      width: '100%',
                    }}
                  >
                    <span style={{ fontWeight: 700, fontSize: 13 }}>{txt.title}</span>
                    <span className="mono" style={{ fontSize: 11, color: 'var(--accent-cyan)' }}>
                      +{(r.maxGradePercent).toFixed(1)}% / {r.minGradePercent.toFixed(1)}%
                    </span>
                  </div>
                  <span style={{ fontSize: 11, color: 'var(--ink-secondary)' }}>{txt.desc}</span>
                </button>
              );
            })}
          </div>

          {/* Saved Vehicle Runs */}
          <div className="panel">
            <div className="panel-header">
              <h2 className="panel-title">{sv ? 'Sparade körningar' : 'Saved Runs'}</h2>
              <span className="mono" style={{ fontSize: 12, color: 'var(--ink-muted)' }}>
                {savedRuns.length}
              </span>
            </div>
            {savedRuns.length === 0 ? (
              <p className="field-hint">
                {sv
                  ? 'Inga sparade fordonstest än. Klicka Spara körning.'
                  : 'No saved vehicle runs yet. Tap Save Run.'}
              </p>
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
                {savedRuns.map((run) => {
                  const fuelFmt = formatTripFuelPrimary(
                    run.summary.fuelVolumePerM,
                    run.summary.fuelMassPerM,
                    run.fuelType,
                  );
                  return (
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
                        <div style={{ fontWeight: 700, fontSize: 13 }}>
                          {run.engineName} · {(run.vehicle.grossMassKg / 1000).toFixed(0)} t
                        </div>
                        <div className="mono" style={{ fontSize: 11, color: 'var(--ink-secondary)' }}>
                          {ROUTE_LABELS[run.routeId]?.[lang].title ?? run.routeId} · {fuelFmt.primary}
                        </div>
                      </div>
                      <div style={{ display: 'flex', gap: 6 }}>
                        <button
                          type="button"
                          className="btn btn-sm"
                          onClick={() => {
                            setActiveRun(run);
                            setSampleIdx(Math.floor(run.samples.length * 0.5));
                          }}
                        >
                          {sv ? 'Ladda' : 'Load'}
                        </button>
                        <button
                          type="button"
                          className="btn btn-sm btn-danger"
                          aria-label={sv ? 'Radera körning' : 'Delete run'}
                          onClick={() => onDeleteRun(run.id)}
                        >
                          ×
                        </button>
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        </div>

        {/* RIGHT INSTRUMENTATION, KPI STRIP & CHARTS */}
        <div style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
          {activeRun && selectedSample && (
            <>
              {/* 8-Card Trip KPI Summary Strip */}
              <div className="panel">
                <div className="panel-header">
                  <h2 className="panel-title">
                    {activeRun.engineName} — {ROUTE_LABELS[activeRun.routeId]?.[lang].title}
                  </h2>
                  <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
                    {activeRun.stalledOnGrade && (
                      <span className="badge badge-critical">
                        {sv ? 'STOPP I BACKEN' : 'STALLED ON GRADE'}
                      </span>
                    )}
                    {activeRun.brakeFadeOccurred && (
                      <span
                        className="badge badge-critical brake-fade-badge"
                        data-testid="vehicle-brake-fade-badge"
                      >
                        {activeRun.brakeRunawayOccurred
                          ? sv
                            ? 'BROMSSVIKT / SKENING'
                            : 'BRAKE FADE / RUNAWAY'
                          : sv
                            ? 'BROMSSVIKT (>450 °C)'
                            : 'BRAKE FADE (>450 °C)'}
                      </span>
                    )}
                    {!activeRun.brakeFadeOccurred && (
                      <span
                        className={`badge ${
                          activeRun.summary.brakeStatus === 'warning' ? 'badge-warning' : 'badge-ok'
                        }`}
                        data-testid="vehicle-brake-fade-badge"
                      >
                        {sv ? 'Broms OK' : 'Brakes OK'}
                      </span>
                    )}
                    <span
                      className={`badge ${
                        activeRun.summary.overallStatus === 'critical'
                          ? 'badge-critical'
                          : activeRun.summary.overallStatus === 'warning'
                            ? 'badge-warning'
                            : 'badge-ok'
                      }`}
                    >
                      {activeRun.summary.overallStatus.toUpperCase()}
                    </span>
                  </div>
                </div>

                <div className="gauge-grid" data-testid="vehicle-kpi-grid">
                  {(() => {
                    const fuelFmt = formatTripFuelPrimary(
                      activeRun.summary.fuelVolumePerM,
                      activeRun.summary.fuelMassPerM,
                      activeRun.fuelType,
                    );
                    const co2GKm = activeRun.summary.co2MassPerM * 1e6;
                    const peakBrakeC = activeRun.summary.peakServiceBrakeTempK - 273.15;
                    return (
                      <>
                        <div className="kpi-card">
                          <span className="kpi-label">{sv ? 'Förbrukning' : 'Fuel Economy'}</span>
                          <span
                            className="kpi-value"
                            style={{ color: 'var(--accent-cyan)' }}
                            data-testid="vehicle-kpi-fuel"
                          >
                            {fuelFmt.primary}
                          </span>
                          <span className="kpi-sub">{fuelFmt.secondary}</span>
                        </div>

                        <div className="kpi-card">
                          <span className="kpi-label">CO₂</span>
                          <span
                            className="kpi-value"
                            style={{ color: co2GKm === 0 ? 'var(--accent-emerald)' : 'var(--ink-primary)' }}
                          >
                            {co2GKm.toFixed(0)} g/km
                          </span>
                          <span className="kpi-sub">
                            {activeRun.summary.totalCo2MassKg.toFixed(1)} kg {sv ? 'totalt' : 'total'}
                          </span>
                        </div>

                        <div className="kpi-card">
                          <span className="kpi-label">{sv ? 'Medelfart & Tid' : 'Avg Speed & Time'}</span>
                          <span className="kpi-value">
                            {(activeRun.summary.avgSpeedMs * 3.6).toFixed(1)} km/h
                          </span>
                          <span className="kpi-sub">
                            {formatDurationMmSs(activeRun.summary.elapsedTimeS)} ·{' '}
                            {(activeRun.summary.distanceM / 1000).toFixed(1)} km
                          </span>
                        </div>

                        <div className="kpi-card">
                          <span className="kpi-label">{sv ? 'Min backfart (≥3%)' : 'Min Climb (≥3%)'}</span>
                          <span className="kpi-value" style={{ color: 'var(--accent-amber)' }}>
                            {activeRun.summary.minClimbSpeedMs !== null
                              ? `${(activeRun.summary.minClimbSpeedMs * 3.6).toFixed(1)} km/h`
                              : '—'}
                          </span>
                          <span className="kpi-sub">
                            Max {(activeRun.summary.maxSpeedMs * 3.6).toFixed(0)} km/h
                          </span>
                        </div>

                        <div className="kpi-card">
                          <span className="kpi-label">{sv ? 'Max bromstemp' : 'Peak Brake Temp'}</span>
                          <span
                            className="kpi-value"
                            data-testid="vehicle-kpi-brake-temp"
                            style={{
                              color:
                                peakBrakeC >= 450
                                  ? '#ef4444'
                                  : peakBrakeC >= 350
                                    ? '#f59e0b'
                                    : '#10b981',
                            }}
                          >
                            {peakBrakeC.toFixed(0)} °C
                          </span>
                          <span className="kpi-sub">
                            VEB {(activeRun.summary.vebBrakingShare * 100).toFixed(0)}% ·{' '}
                            {(activeRun.summary.peakVebPowerW / 1000).toFixed(0)} kW
                          </span>
                        </div>

                        <div className="kpi-card">
                          <span className="kpi-label">{sv ? 'Växlingar & BSFC' : 'Shifts & BSFC'}</span>
                          <span className="kpi-value" style={{ color: 'var(--accent-emerald)' }}>
                            {formatBsfc(activeRun.summary.tripAvgBsfcKgPerJ)}
                          </span>
                          <span className="kpi-sub">
                            {activeRun.summary.shiftCount} {sv ? 'växlingar' : 'shifts'} · BTE{' '}
                            {(activeRun.summary.tripAvgBte * 100).toFixed(1)}%
                          </span>
                        </div>

                        <div className="kpi-card">
                          <span className="kpi-label">{sv ? 'Max kylv / olja' : 'Peak Cool / Oil'}</span>
                          <span className="kpi-value">
                            {formatTempC(activeRun.summary.maxCoolantTempK, 0)}
                          </span>
                          <span className="kpi-sub">
                            {sv ? 'Olja' : 'Oil'} {formatTempC(activeRun.summary.maxOilTempK, 0)} ·{' '}
                            {sv ? 'Kolv' : 'Pist'} {formatTempC(activeRun.summary.maxPistonTempK, 0)}
                          </span>
                        </div>

                        <div className="kpi-card">
                          <span className="kpi-label">{sv ? 'Energi & Status' : 'Energy & Status'}</span>
                          <span className="kpi-value">
                            {((activeRun.summary.fuelEnergyPerM * 1e5) / 3.6e6).toFixed(0)} kWh
                          </span>
                          <span className="kpi-sub">
                            / 100 km · PCP {formatPressure(activeRun.summary.maxCylinderPressurePa, units.pressure, 0)}
                          </span>
                        </div>
                      </>
                    );
                  })()}
                </div>
              </div>

              {/* Live Scrubbed Telemetry Strip */}
              <div className="panel" data-testid="vehicle-live-strip">
                <div className="panel-header" style={{ marginBottom: 8 }}>
                  <h2 className="panel-title">
                    {sv ? 'Live-telemetri vid markör' : 'Live Scrubbed Telemetry'}
                  </h2>
                  <span className="mono" style={{ fontSize: 12, color: 'var(--ink-secondary)' }}>
                    t = {selectedSample.timeS.toFixed(1)} s · {(selectedSample.distanceM / 1000).toFixed(2)} km ·{' '}
                    {selectedSample.elevationM.toFixed(0)} m ASL
                  </span>
                </div>
                <div className="thermal-node-grid">
                  <div className="thermal-node-card">
                    <span style={{ fontSize: 11, color: 'var(--ink-secondary)' }}>
                      {sv ? 'Fart / Växel' : 'Speed / Gear'}
                    </span>
                    <span className="mono" style={{ fontSize: 14, fontWeight: 700, color: '#38bdf8' }}>
                      {(selectedSample.speedMs * 3.6).toFixed(1)} km/h · G{selectedSample.gear}
                    </span>
                  </div>
                  <div className="thermal-node-card">
                    <span style={{ fontSize: 11, color: 'var(--ink-secondary)' }}>RPM / Boost</span>
                    <span className="mono" style={{ fontSize: 14, fontWeight: 700, color: '#f59e0b' }}>
                      {selectedSample.engineRpm.toFixed(0)} · {(selectedSample.boostGaugePa / 1e5).toFixed(2)} bar
                    </span>
                  </div>
                  <div className="thermal-node-card">
                    <span style={{ fontSize: 11, color: 'var(--ink-secondary)' }}>
                      {sv ? 'Gas / VEB+' : 'Throttle / VEB+'}
                    </span>
                    <span className="mono" style={{ fontSize: 14, fontWeight: 700, color: '#10b981' }}>
                      {(selectedSample.throttle * 100).toFixed(0)}% / {(selectedSample.engineBrakeCommand * 100).toFixed(0)}%
                    </span>
                  </div>
                  <div className="thermal-node-card">
                    <span style={{ fontSize: 11, color: 'var(--ink-secondary)' }}>
                      {sv ? 'Broms / Lutning' : 'Brake / Grade'}
                    </span>
                    <span
                      className="mono"
                      style={{
                        fontSize: 14,
                        fontWeight: 700,
                        color:
                          selectedSample.serviceBrakeTempK >= 723.15
                            ? '#ef4444'
                            : '#f97316',
                      }}
                    >
                      {(selectedSample.serviceBrakeTempK - 273.15).toFixed(0)} °C ·{' '}
                      {selectedSample.gradePercent >= 0 ? '+' : ''}
                      {selectedSample.gradePercent.toFixed(1)}%
                    </span>
                  </div>
                </div>
              </div>

              {/* 4 Interactive Touch-Scrubbed Telemetry Charts + 1x/4x/10x Audio Playback */}
              <div className="panel">
                <div className="segmented" style={{ marginBottom: 12 }} role="tablist" aria-label="Vehicle Charts">
                  {(
                    [
                      ['route_speed', sv ? 'Rutt & Hastighet' : 'Route & Speed'],
                      ['drivetrain', sv ? 'Drivlina & Ladd' : 'Drivetrain & Boost'],
                      ['brakes_thermal', sv ? 'Broms & Termik' : 'Brakes & Thermal'],
                      ['energy', sv ? 'Bränsle & Energi' : 'Fuel & Energy'],
                    ] as const
                  ).map(([tabId, label]) => (
                    <button
                      key={tabId}
                      type="button"
                      role="tab"
                      id={`tab-vehicle-${tabId}`}
                      aria-selected={chartTab === tabId}
                      className={`segmented-btn ${chartTab === tabId ? 'active' : ''}`}
                      onClick={() => setChartTab(tabId)}
                    >
                      {label}
                    </button>
                  ))}
                </div>

                {chartTab === 'route_speed' && (
                  <VehicleRouteSpeedChart
                    run={activeRun}
                    selectedIndex={sampleIdx}
                    onSelectIndex={setSampleIdx}
                    units={units}
                    lang={lang}
                  />
                )}
                {chartTab === 'drivetrain' && (
                  <VehicleDrivetrainChart
                    run={activeRun}
                    selectedIndex={sampleIdx}
                    onSelectIndex={setSampleIdx}
                    units={units}
                    lang={lang}
                  />
                )}
                {chartTab === 'brakes_thermal' && (
                  <VehicleBrakesThermalChart
                    run={activeRun}
                    selectedIndex={sampleIdx}
                    onSelectIndex={setSampleIdx}
                    units={units}
                    lang={lang}
                  />
                )}
                {chartTab === 'energy' && (
                  <VehicleEnergyChart
                    run={activeRun}
                    selectedIndex={sampleIdx}
                    onSelectIndex={setSampleIdx}
                    units={units}
                    lang={lang}
                  />
                )}

                {/* Playback & Scrubbing Controls */}
                <div
                  style={{
                    marginTop: 12,
                    display: 'flex',
                    alignItems: 'center',
                    gap: 8,
                    flexWrap: 'wrap',
                  }}
                >
                  <button
                    type="button"
                    id="btn-vehicle-play"
                    className={`btn btn-sm ${isPlaying ? 'btn-primary' : 'btn-secondary'}`}
                    onClick={handleTogglePlayback}
                  >
                    {isPlaying
                      ? sv
                        ? 'Pausa'
                        : 'Pause'
                      : playbackRate === 1
                        ? sv
                          ? 'Spela 1× + Ljud'
                          : 'Play 1× + Audio'
                        : sv
                          ? `Spela ${playbackRate}×`
                          : `Play ${playbackRate}×`}
                  </button>

                  {([1, 4, 10] as const).map((rate) => (
                    <button
                      key={rate}
                      type="button"
                      id={`btn-vehicle-speed-${rate}x`}
                      className={`btn btn-sm ${playbackRate === rate ? 'btn-secondary' : ''}`}
                      onClick={() => {
                        setPlaybackRate(rate);
                        if (rate !== 1) audioRef.current?.stop();
                      }}
                    >
                      {rate}×
                    </button>
                  ))}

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
                    aria-label="Vehicle Route Timeline Scrubber"
                  />
                </div>
              </div>
            </>
          )}
        </div>
      </div>
    </div>
  );
};
