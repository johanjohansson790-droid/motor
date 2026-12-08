import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { ProceduralEngineAudio } from '../audio/ProceduralEngineAudio';
import {
  VehicleBrakesThermalChart,
  VehicleDrivetrainChart,
  VehicleEnergyChart,
  VehicleRouteSpeedChart,
} from '../components/charts/VehicleCharts';
import { PrecisionSlider } from '../components/PrecisionSlider';
import { getDictionary, type Dict } from '../i18n';
import { computeProceduralAudioParams } from '../sim/audio/audioParams';
import { computeGeometry } from '../sim/design/geometry';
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
  computeEffectivePayloadKg,
  getVehiclePreset,
  sanitizeVehicleConfig,
} from '../sim/vehicle/drivetrain';
import { getRouteProfile, ROUTE_LIST } from '../sim/vehicle/routes';
import {
  createPersistableVehicleRun,
  exportVehicleRunToCsv,
  exportVehicleRunToJson,
} from '../sim/vehicle/vehicleExport';
import { vehicleSampleToAudioSnapshot } from '../sim/vehicle/vehicleSim';
import { SimAbortError, simClient } from '../sim/worker/simClient';
import { downloadTextFile } from '../utils/download';
import {
  formatBsfc,
  formatDurationMmSs,
  formatPowerPrimary,
  formatPressure,
  formatTempC,
  isGaseousFuel,
  Units,
  type UnitPreferences,
} from '../utils/units';

type VehicleChartTab = 'route_speed' | 'drivetrain' | 'brakes_thermal' | 'energy';
type PlaybackRate = 1 | 4 | 10;

const SLOT_VEHICLE_SIM = 'vehicle-sim';
const CRUISE_CAP_PRESETS_KMH = [null, 75, 80, 85, 90] as const;

export interface VehicleTestViewProps {
  lang?: 'sv' | 'en';
  dict?: Dict;
  units: UnitPreferences;
  allEngines: EngineConfig[];
  activeEngine: EngineConfig;
  savedRuns: VehicleRunRecord[];
  initialRunId?: string | null;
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

/** Localized labels for Phase 4+ controls & freight/acceleration KPIs not yet in dict.vehicle. */
const PHASE4_ROAD_COPY: Record<
  'sv' | 'en',
  {
    headwind: string;
    headwindHintHead: string;
    headwindHintTail: string;
    headwindHintCalm: string;
    cruiseSpeedCap: string;
    cruiseCapOff: string;
    shiftRpmOffset: string;
    payloadKpi: string;
    tareShort: string;
    freightFuelKpi: string;
    freightCo2Kpi: string;
    accelKpi: string;
    windShort: string;
  }
> = {
  sv: {
    headwind: 'Motvind / Medvind',
    headwindHintHead: 'Motvind (+ luftmotstånd & kylning)',
    headwindHintTail: 'Medvind (− luftmotstånd)',
    headwindHintCalm: 'Vindstilla (0 m/s)',
    cruiseSpeedCap: 'Farthållargräns (km/h)',
    cruiseCapOff: 'Av',
    shiftRpmOffset: 'Växlings-offset (RPM)',
    payloadKpi: 'Nyttolast',
    tareShort: 'Tjänstevikt',
    freightFuelKpi: 'Fraktförbrukning',
    freightCo2Kpi: 'Frakt-CO₂',
    accelKpi: 'Acceleration 0–50 / 0–80',
    windShort: 'Vind',
  },
  en: {
    headwind: 'Headwind / Tailwind',
    headwindHintHead: 'Headwind (+ aero drag & ram-air)',
    headwindHintTail: 'Tailwind (− aero drag)',
    headwindHintCalm: 'Calm wind (0 m/s)',
    cruiseSpeedCap: 'Cruise Speed Cap (km/h)',
    cruiseCapOff: 'Off',
    shiftRpmOffset: 'Shift RPM Offset',
    payloadKpi: 'Payload',
    tareShort: 'Tare',
    freightFuelKpi: 'Freight Fuel',
    freightCo2Kpi: 'Freight CO₂',
    accelKpi: 'Accel 0–50 / 0–80',
    windShort: 'Wind',
  },
};

function kgToTonnes(kg: number): number {
  return kg / 1000;
}

function kmhToMs(kmh: number): number {
  return kmh / Units.msToKmh(1);
}

function formatTripFuelPrimary(
  fuelVolumePerM: number,
  fuelMassPerM: number,
  fuelType: FuelType,
): { primary: string; secondary: string } {
  const lPer100Km = Units.m3PerMToLitersPer100Km(fuelVolumePerM);
  const kgPer100Km = Units.kgPerMToKgPer100Km(fuelMassPerM);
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

export const VehicleTestView: React.FC<VehicleTestViewProps> = ({
  lang = 'sv',
  dict,
  units,
  allEngines,
  activeEngine,
  savedRuns,
  initialRunId,
  onSelectEngine,
  onSaveRun,
  onDeleteRun,
  onNotify,
  onRunSimulation,
}) => {
  const d = dict ?? getDictionary(lang);
  const v = d.vehicle;
  const roadCopy = PHASE4_ROAD_COPY[lang];

  const [vehicle, setVehicle] = useState<VehicleConfig>(() => getVehiclePreset('eu_40t_semi'));
  const [routeId, setRouteId] = useState<RouteId>('eu_highway_ecoloop');
  const [ambientTempC, setAmbientTempC] = useState<number>(25);
  const [headwindMs, setHeadwindMs] = useState<number>(0);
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
  const activeRunTokenRef = useRef(0);
  const mountedRef = useRef(true);
  const appliedInitialRunIdRef = useRef<string | null>(null);
  const prevEngineIdRef = useRef<string>(activeEngine.id);

  const activeGeometry = useMemo(() => computeGeometry(activeEngine), [activeEngine]);
  const activeCruiseRefKmh = useMemo(
    () =>
      vehicle.cruiseSpeedCapMs !== undefined
        ? Math.round(Units.msToKmh(vehicle.cruiseSpeedCapMs))
        : 80,
    [vehicle.cruiseSpeedCapMs],
  );
  const cruiseRpm = useMemo(
    () => computeCruiseRpmAtSpeed(vehicle, kmhToMs(activeCruiseRefKmh)),
    [vehicle, activeCruiseRefKmh],
  );
  const activeRoute = useMemo(() => getRouteProfile(routeId), [routeId]);

  const buildRunOptions = useCallback(
    (
      eng: EngineConfig,
      veh: VehicleConfig,
      rId: RouteId,
      ambC: number,
      isCold: boolean,
      windMs: number,
    ): Omit<VehicleRunOptions, 'onPhysicsStep'> => {
      const now = Date.now();
      return {
        ambient: {
          pressurePa: 101_325,
          temperatureK: Units.celsiusToKelvin(isCold ? -15 : ambC),
        },
        headwindMs: windMs,
        coldStart: isCold,
        dtS: 0.05,
        sampleIntervalS: 0.5,
        createdAt: now,
        runId: `veh-${eng.id}-${rId}-${veh.presetId}-${Math.round(kgToTonnes(veh.grossMassKg))}t-${now}-${++runSeqRef.current}`,
      };
    },
    [],
  );

  const loadSavedRun = useCallback((run: VehicleRunRecord) => {
    activeRunTokenRef.current += 1;
    simClient.cancelSlot(SLOT_VEHICLE_SIM);
    setIsRunning(false);
    setActiveRun(run);
    setRouteId(run.routeId);
    setVehicle(sanitizeVehicleConfig(run.vehicle));
    if (run.headwindMs !== undefined && Number.isFinite(run.headwindMs)) {
      setHeadwindMs(Math.round(run.headwindMs));
    }
    setSampleIdx(Math.floor(run.samples.length * 0.5));
  }, []);

  // Track mount lifecycle and cancel in-flight worker jobs & audio on unmount
  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      activeRunTokenRef.current += 1;
      simClient.cancelSlot(SLOT_VEHICLE_SIM);
      audioRef.current?.dispose();
      audioRef.current = null;
    };
  }, []);

  // Load saved run when `initialRunId` is provided and present in `savedRuns`
  useEffect(() => {
    if (!initialRunId) {
      appliedInitialRunIdRef.current = null;
      return;
    }
    if (appliedInitialRunIdRef.current === initialRunId) return;
    const found = savedRuns.find((r) => r.id === initialRunId);
    if (!found) return;
    appliedInitialRunIdRef.current = initialRunId;
    loadSavedRun(found);
  }, [initialRunId, savedRuns, loadSavedRun]);

  // Run an initial preview simulation when switching active engine so instruments are immediately alive
  useEffect(() => {
    const engineSwitched = prevEngineIdRef.current !== activeEngine.id;
    prevEngineIdRef.current = activeEngine.id;

    // On initial mount with a valid `initialRunId`, let the saved run load instead of overwriting it
    if (
      !engineSwitched &&
      initialRunId &&
      savedRuns.some((r) => r.id === initialRunId)
    ) {
      return;
    }

    let cancelled = false;
    const token = ++activeRunTokenRef.current;
    setIsRunning(true);
    const opts = buildRunOptions(activeEngine, vehicle, routeId, ambientTempC, coldStart, headwindMs);

    simClient
      .runVehicleTestAsync(activeEngine, vehicle, routeId, opts, { slot: SLOT_VEHICLE_SIM })
      .then((res) => {
        if (!cancelled && mountedRef.current && activeRunTokenRef.current === token) {
          setActiveRun(res);
          setSampleIdx(Math.floor(res.samples.length * 0.5));
          setIsRunning(false);
        }
      })
      .catch((err) => {
        if (err instanceof SimAbortError) return;
        if (!cancelled && mountedRef.current && activeRunTokenRef.current === token) {
          setIsRunning(false);
        }
      });

    return () => {
      cancelled = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [activeEngine.id]);

  // Stop playback when run or engine changes
  useEffect(() => {
    setIsPlaying(false);
    audioRef.current?.stop();
  }, [activeRun?.id, activeEngine.id]);

  // Playback loop (1x with live ProceduralEngineAudio + throttleDeltaPerS flutter; 4x/10x silent fast scrub)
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
        const prev = nextIdx > 0 ? samples[nextIdx - 1]! : cur;
        const dt = cur.timeS - prev.timeS;
        const throttleDeltaPerS = dt > 1e-4 ? (cur.throttle - prev.throttle) / dt : 0;
        const snap = {
          ...vehicleSampleToAudioSnapshot(cur, activeEngine, activeGeometry),
          throttleDeltaPerS,
        };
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
    setVehicle((prev) =>
      sanitizeVehicleConfig({
        ...next,
        shiftStrategy: prev.shiftStrategy,
        shiftRpmOffset: prev.shiftRpmOffset,
        cruiseSpeedCapMs: prev.cruiseSpeedCapMs,
        engineBrakeMode: prev.engineBrakeMode,
      }),
    );
  };

  const updateVehicle = (patch: Partial<VehicleConfig>) => {
    setVehicle((prev) => sanitizeVehicleConfig({ ...prev, ...patch }));
  };

  const handleRunTest = async () => {
    const token = ++activeRunTokenRef.current;
    const runEngine = activeEngine;
    const runVehicle = vehicle;
    const runRouteId = routeId;
    const opts = buildRunOptions(
      runEngine,
      runVehicle,
      runRouteId,
      ambientTempC,
      coldStart,
      headwindMs,
    );

    // Abort any lingering preview run in the vehicle-sim slot
    simClient.cancelSlot(SLOT_VEHICLE_SIM);
    setIsRunning(true);

    try {
      const res = onRunSimulation
        ? await onRunSimulation(runEngine, runVehicle, runRouteId, opts, true)
        : await simClient.runVehicleTestAsync(runEngine, runVehicle, runRouteId, opts, {
            slot: SLOT_VEHICLE_SIM,
          });
      if (!mountedRef.current || activeRunTokenRef.current !== token) return;

      setActiveRun(res);
      // Jump crosshair to peak brake temp on Alpine Pass, else midpoint
      if (runRouteId === 'alpine_pass_veb' && res.samples.length > 0) {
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
    } catch (err) {
      if (err instanceof SimAbortError) return;
      console.error('[VehicleTestView] Simulation failed:', err);
    } finally {
      if (mountedRef.current && activeRunTokenRef.current === token) {
        setIsRunning(false);
      }
    }
  };

  const handleSaveRun = () => {
    if (!activeRun) return;
    const persistable = createPersistableVehicleRun(activeRun, 320);
    onSaveRun(persistable);
    onNotify(d.toasts.vehicleRunSaved);
  };

  const handleExportCsv = () => {
    if (!activeRun) return;
    const csv = exportVehicleRunToCsv(activeRun);
    downloadTextFile(
      `${activeRun.engineName.replace(/\s+/g, '_')}_${activeRun.routeId}.csv`,
      csv,
      'text/csv;charset=utf-8',
    );
    onNotify(d.toasts.csvExported);
  };

  const handleExportJson = () => {
    if (!activeRun) return;
    const json = exportVehicleRunToJson(activeRun);
    downloadTextFile(
      `${activeRun.engineName.replace(/\s+/g, '_')}_${activeRun.routeId}.json`,
      json,
      'application/json',
    );
    onNotify(d.toasts.jsonExported);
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
      const cur = activeRun.samples[startIdx]!;
      const prev = startIdx > 0 ? activeRun.samples[startIdx - 1]! : cur;
      const dt = cur.timeS - prev.timeS;
      const throttleDeltaPerS = dt > 1e-4 ? (cur.throttle - prev.throttle) / dt : 0;
      const snap = {
        ...vehicleSampleToAudioSnapshot(cur, activeEngine, activeGeometry),
        throttleDeltaPerS,
      };
      await audioRef.current.start(computeProceduralAudioParams(snap));
    }
    setIsPlaying(true);
  };

  const selectedSample =
    activeRun && activeRun.samples.length > 0
      ? activeRun.samples[Math.min(activeRun.samples.length - 1, Math.max(0, sampleIdx))]!
      : null;

  const headwindHint =
    headwindMs > 0
      ? roadCopy.headwindHintHead
      : headwindMs < 0
        ? roadCopy.headwindHintTail
        : roadCopy.headwindHintCalm;

  const selectedCruiseCapKmh =
    vehicle.cruiseSpeedCapMs !== undefined
      ? Math.round(Units.msToKmh(vehicle.cruiseSpeedCapMs))
      : null;

  return (
    <div>
      <div className="page-header">
        <div>
          <h1 className="page-title">{v.title}</h1>
          <p className="page-subtitle">{v.subtitle}</p>
        </div>

        <div className="btn-row">
          <button
            type="button"
            id="btn-vehicle-run"
            className="btn btn-primary"
            disabled={isRunning}
            onClick={handleRunTest}
          >
            {isRunning ? v.controls.running : v.controls.runTest}
          </button>
          <button
            type="button"
            id="btn-vehicle-save"
            className="btn"
            disabled={!activeRun}
            onClick={handleSaveRun}
          >
            {v.controls.saveRun}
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
                {v.selectEngine}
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
                <span>{v.vehiclePreset}</span>
                <span className="mono">
                  {kgToTonnes(vehicle.grossMassKg).toFixed(0)} t · {vehicle.axleCount} {v.axlesShort}
                </span>
              </span>
              <div className="segmented" role="group" aria-label={v.vehiclePreset}>
                {(
                  [
                    ['eu_40t_semi', v.presets.eu_40t_semi],
                    ['nordic_64t_modular', v.presets.nordic_64t_modular],
                    ['nordic_74t_hct', v.presets.nordic_74t_hct],
                    ['custom', v.presets.custom],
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
                {v.transmission}
              </label>
              <select
                id="select-vehicle-transmission"
                className="select-input"
                value={vehicle.transmissionId}
                onChange={(e) =>
                  updateVehicle({ transmissionId: e.target.value as TransmissionId })
                }
              >
                <option value="amt12_direct">{v.transmissions.amt12_direct}</option>
                <option value="amt12_overdrive">{v.transmissions.amt12_overdrive}</option>
                <option value="split16_range">{v.transmissions.split16_range}</option>
              </select>
            </div>

            {/* Axle Ratio + Live Cruise RPM */}
            <div className="field-group" style={{ marginBottom: 0 }}>
              <div className="field-label">
                <span>{v.axleRatio}</span>
                <span className="pill mono" data-testid="vehicle-cruise-rpm">
                  {Math.round(cruiseRpm)} rpm @ {activeCruiseRefKmh} km/h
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
                label={v.fineAxleRatio}
                value={vehicle.axleRatio}
                min={2.31}
                max={3.73}
                step={0.02}
                decimals={2}
                unit=":1"
                onChange={(val) => updateVehicle({ axleRatio: val })}
              />
            </div>

            {/* Shift Strategy & Shift RPM Offset */}
            <div className="field-group" style={{ marginBottom: 0 }}>
              <span className="field-label">{v.shiftStrategy}</span>
              <div className="segmented" role="group" aria-label={v.shiftStrategy}>
                {(
                  [
                    ['eco', v.shiftStrategies.eco],
                    ['balanced', v.shiftStrategies.balanced],
                    ['power', v.shiftStrategies.power],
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
              <PrecisionSlider
                id="slider-vehicle-shift-offset"
                label={roadCopy.shiftRpmOffset}
                value={vehicle.shiftRpmOffset ?? 0}
                min={-200}
                max={250}
                step={25}
                unit="rpm"
                onChange={(val) => updateVehicle({ shiftRpmOffset: val })}
              />
            </div>

            {/* Cruise Speed Cap */}
            <div className="field-group" style={{ marginBottom: 0 }}>
              <span className="field-label">{roadCopy.cruiseSpeedCap}</span>
              <div className="segmented" role="group" aria-label={roadCopy.cruiseSpeedCap}>
                {CRUISE_CAP_PRESETS_KMH.map((capKmh) => {
                  const active = selectedCruiseCapKmh === capKmh;
                  const idSuffix = capKmh === null ? 'off' : String(capKmh);
                  return (
                    <button
                      key={idSuffix}
                      type="button"
                      id={`btn-cruise-cap-${idSuffix}`}
                      className={`segmented-btn ${active ? 'active' : ''}`}
                      style={{ minHeight: 44, minWidth: 44 }}
                      onClick={() =>
                        updateVehicle({
                          cruiseSpeedCapMs: capKmh === null ? undefined : kmhToMs(capKmh),
                        })
                      }
                    >
                      {capKmh === null ? roadCopy.cruiseCapOff : `${capKmh}`}
                    </button>
                  );
                })}
              </div>
            </div>

            {/* Engine Brake Mode */}
            <div className="field-group" style={{ marginBottom: 0 }}>
              <span className="field-label">{v.engineBrake}</span>
              <div className="segmented" role="group" aria-label={v.engineBrake}>
                {(
                  [
                    ['veb_plus', v.engineBrakeModes.veb_plus],
                    ['exhaust_brake', v.engineBrakeModes.exhaust_brake],
                    ['off', v.engineBrakeModes.offServiceOnly],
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

            {/* Headwind, Ambient & Cold Start */}
            <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
              <PrecisionSlider
                id="slider-vehicle-headwind"
                label={roadCopy.headwind}
                value={headwindMs}
                min={-20}
                max={20}
                step={2}
                unit="m/s"
                hint={headwindHint}
                onChange={setHeadwindMs}
              />
              <PrecisionSlider
                id="slider-vehicle-ambient"
                label={v.fields.ambientTemp}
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
                aria-pressed={coldStart}
                onClick={() => setColdStart((prev) => !prev)}
              >
                {coldStart ? v.coldStartActive : v.coldStartEnable}
              </button>
            </div>

            {/* Expandable Custom Chassis Sliders */}
            {(showCustomChassis || vehicle.presetId === 'custom') && (
              <div style={{ display: 'flex', flexDirection: 'column', gap: 8, paddingTop: 4 }}>
                <PrecisionSlider
                  id="slider-vehicle-mass"
                  label={v.fields.grossMass}
                  value={kgToTonnes(vehicle.grossMassKg)}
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
                  label={v.fields.dragCoeff}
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
                  label={v.fields.rollingResistance}
                  value={vehicle.rollingResistanceCoeff * 1000}
                  min={4.0}
                  max={12.0}
                  step={0.5}
                  decimals={1}
                  unit="‰"
                  onChange={(val) =>
                    updateVehicle({ presetId: 'custom', rollingResistanceCoeff: val / 1000 })
                  }
                />
                <PrecisionSlider
                  id="slider-vehicle-wheel"
                  label={v.fields.wheelRadius}
                  value={Units.mToMm(vehicle.wheelRadiusM)}
                  min={420}
                  max={580}
                  step={5}
                  unit="mm"
                  onChange={(mm) =>
                    updateVehicle({ presetId: 'custom', wheelRadiusM: Units.mmToM(mm) })
                  }
                />
              </div>
            )}
          </div>

          {/* 4 European/Nordic Route Cards */}
          <div className="panel" style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
            <div className="panel-header" style={{ marginBottom: 4 }}>
              <h2 className="panel-title">{v.routesTitle}</h2>
              <span className="mono" style={{ fontSize: 12, color: 'var(--ink-secondary)' }}>
                {Units.mToKm(activeRoute.totalDistanceM).toFixed(0)} km
              </span>
            </div>
            {ROUTE_LIST.map((r) => {
              const selected = r.id === routeId;
              const routeCopy = v.routes[r.id];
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
                    <span style={{ fontWeight: 700, fontSize: 13 }}>{routeCopy.title}</span>
                    <span className="mono" style={{ fontSize: 11, color: 'var(--accent-cyan)' }}>
                      +{r.maxGradePercent.toFixed(1)}% / {r.minGradePercent.toFixed(1)}%
                    </span>
                  </div>
                  <span style={{ fontSize: 11, color: 'var(--ink-secondary)' }}>
                    {routeCopy.subtitle}
                  </span>
                </button>
              );
            })}
          </div>

          {/* Saved Vehicle Runs */}
          <div className="panel">
            <div className="panel-header">
              <h2 className="panel-title">{v.controls.savedRuns}</h2>
              <span className="mono" style={{ fontSize: 12, color: 'var(--ink-muted)' }}>
                {savedRuns.length}
              </span>
            </div>
            {savedRuns.length === 0 ? (
              <p className="field-hint">{v.controls.noSavedRuns}</p>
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
                  const isLoaded = activeRun?.id === run.id;
                  const routeTitle = v.routes[run.routeId]?.title ?? run.routeId;
                  return (
                    <div
                      key={run.id}
                      aria-current={isLoaded ? 'true' : undefined}
                      style={{
                        display: 'flex',
                        justifyContent: 'space-between',
                        alignItems: 'center',
                        gap: 8,
                        padding: '8px 10px',
                        borderRadius: 8,
                        background: isLoaded
                          ? 'rgba(245, 158, 11, 0.12)'
                          : 'var(--surface-inset)',
                        border: isLoaded
                          ? '1px solid var(--accent-amber)'
                          : '1px solid var(--border-subtle)',
                      }}
                    >
                      <div style={{ minWidth: 0 }}>
                        <div style={{ fontWeight: 700, fontSize: 13 }}>
                          {run.engineName} · {kgToTonnes(run.vehicle.grossMassKg).toFixed(0)} t
                        </div>
                        <div className="mono" style={{ fontSize: 11, color: 'var(--ink-secondary)' }}>
                          {routeTitle} · {fuelFmt.primary}
                        </div>
                      </div>
                      <div style={{ display: 'flex', gap: 6 }}>
                        <button
                          type="button"
                          className={`btn btn-sm ${isLoaded ? 'btn-secondary' : ''}`}
                          onClick={() => loadSavedRun(run)}
                        >
                          {v.controls.loadRun}
                        </button>
                        <button
                          type="button"
                          className="btn btn-sm btn-danger"
                          style={{ minWidth: 44 }}
                          aria-label={v.deleteRunAria}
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
          {activeRun && selectedSample ? (
            <>
              {/* 12-Card Trip, Freight Efficiency & Acceleration KPI Summary Strip */}
              <div className="panel">
                <div className="panel-header">
                  <h2 className="panel-title">
                    {activeRun.engineName} — {v.routes[activeRun.routeId]?.title ?? activeRun.routeId}
                  </h2>
                  <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
                    {isRunning && (
                      <span className="badge badge-amber" data-testid="vehicle-simulating-badge">
                        {v.controls.running}
                      </span>
                    )}
                    {activeRun.stalledOnGrade && (
                      <span className="badge badge-critical">{v.badges.stalledOnGrade}</span>
                    )}
                    {activeRun.brakeFadeOccurred ? (
                      <span
                        className="badge badge-critical brake-fade-badge"
                        data-testid="vehicle-brake-fade-badge"
                      >
                        {activeRun.brakeRunawayOccurred
                          ? v.badges.brakeFadeRunaway
                          : v.badges.brakeFadeAbove450}
                      </span>
                    ) : (
                      <span
                        className={`badge ${
                          activeRun.summary.brakeStatus === 'warning' ? 'badge-warning' : 'badge-ok'
                        }`}
                        data-testid="vehicle-brake-fade-badge"
                      >
                        {v.badges.brakeOk}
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
                    const sum = activeRun.summary;
                    const fuelFmt = formatTripFuelPrimary(
                      sum.fuelVolumePerM,
                      sum.fuelMassPerM,
                      activeRun.fuelType,
                    );
                    const co2GKm = Units.kgPerMToGramsPerKm(sum.co2MassPerM);
                    const peakBrakeC = Units.kelvinToCelsius(sum.peakServiceBrakeTempK);
                    const fallbackMass = computeEffectivePayloadKg(
                      activeRun.vehicle,
                      activeGeometry.estimatedDryMassKg,
                    );
                    const tareKg = sum.tareMassKg ?? fallbackMass.tareMassKg;
                    const payloadKg = sum.payloadMassKg ?? fallbackMass.payloadMassKg;
                    const payloadTonnes = kgToTonnes(payloadKg);
                    const safeTonnes = Math.max(0.001, payloadTonnes);

                    const freightCo2GTkm =
                      sum.co2MassPerKgM !== undefined && Number.isFinite(sum.co2MassPerKgM)
                        ? Units.kgPerMToGramsPerKm(sum.co2MassPerKgM * 1000)
                        : payloadTonnes > 0
                          ? co2GKm / safeTonnes
                          : 0;

                    const isGas = isGaseousFuel(activeRun.fuelType);
                    const freightFuelVal = isGas
                      ? sum.fuelMassPerKgM !== undefined && Number.isFinite(sum.fuelMassPerKgM)
                        ? Units.kgPerMToKgPer100Km(sum.fuelMassPerKgM * 1000)
                        : payloadTonnes > 0
                          ? Units.kgPerMToKgPer100Km(sum.fuelMassPerM) / safeTonnes
                          : 0
                      : sum.fuelVolumePerKgM !== undefined && Number.isFinite(sum.fuelVolumePerKgM)
                        ? Units.m3PerMToLitersPer100Km(sum.fuelVolumePerKgM * 1000)
                        : payloadTonnes > 0
                          ? Units.m3PerMToLitersPer100Km(sum.fuelVolumePerM) / safeTonnes
                          : 0;
                    const freightFuelPrimary = isGas
                      ? `${freightFuelVal.toFixed(2)} kg/(100 t·km)`
                      : `${freightFuelVal.toFixed(2)} L/(100 t·km)`;

                    const freightEnergyKwh =
                      sum.fuelEnergyPerKgM !== undefined && Number.isFinite(sum.fuelEnergyPerKgM)
                        ? Units.jPerMToKwhPer100Km(sum.fuelEnergyPerKgM * 1000)
                        : payloadTonnes > 0
                          ? Units.jPerMToKwhPer100Km(sum.fuelEnergyPerM) / safeTonnes
                          : 0;

                    const time0To50 =
                      sum.time0To50KmhS !== undefined && sum.time0To50KmhS !== null
                        ? sum.time0To50KmhS
                        : null;
                    const time0To80 =
                      sum.time0To80KmhS !== undefined && sum.time0To80KmhS !== null
                        ? sum.time0To80KmhS
                        : null;
                    const time40To80 =
                      sum.time40To80KmhS !== undefined && sum.time40To80KmhS !== null
                        ? sum.time40To80KmhS
                        : null;

                    const runHeadwind = activeRun.headwindMs ?? 0;

                    return (
                      <>
                        <div className="kpi-card">
                          <span className="kpi-label">{v.kpis.fuelEconomy}</span>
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
                          <span className="kpi-label">{v.kpis.co2PerKm}</span>
                          <span
                            className="kpi-value"
                            style={{
                              color: co2GKm === 0 ? 'var(--accent-emerald)' : 'var(--ink-primary)',
                            }}
                          >
                            {co2GKm.toFixed(0)} g/km
                          </span>
                          <span className="kpi-sub">
                            {sum.totalCo2MassKg.toFixed(1)} kg {v.totalSuffix}
                          </span>
                        </div>

                        <div className="kpi-card">
                          <span className="kpi-label">{v.kpis.avgSpeedAndTime}</span>
                          <span className="kpi-value">
                            {Units.msToKmh(sum.avgSpeedMs).toFixed(1)} km/h
                          </span>
                          <span className="kpi-sub">
                            {formatDurationMmSs(sum.elapsedTimeS)} ·{' '}
                            {Units.mToKm(sum.distanceM).toFixed(1)} km
                          </span>
                        </div>

                        <div className="kpi-card">
                          <span className="kpi-label">{v.kpis.minClimbGrade}</span>
                          <span className="kpi-value" style={{ color: 'var(--accent-amber)' }}>
                            {sum.minClimbSpeedMs !== null
                              ? `${Units.msToKmh(sum.minClimbSpeedMs).toFixed(1)} km/h`
                              : '—'}
                          </span>
                          <span className="kpi-sub">
                            Max {Units.msToKmh(sum.maxSpeedMs).toFixed(0)} km/h
                          </span>
                        </div>

                        <div className="kpi-card">
                          <span className="kpi-label">{v.kpis.peakBrakeTemp}</span>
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
                            {formatTempC(sum.peakServiceBrakeTempK, 0)}
                          </span>
                          <span className="kpi-sub">
                            VEB {(sum.vebBrakingShare * 100).toFixed(0)}% ·{' '}
                            {formatPowerPrimary(sum.peakVebPowerW, units.power)}
                          </span>
                        </div>

                        <div className="kpi-card">
                          <span className="kpi-label">{v.kpis.shiftsAndBsfc}</span>
                          <span className="kpi-value" style={{ color: 'var(--accent-emerald)' }}>
                            {formatBsfc(sum.tripAvgBsfcKgPerJ)}
                          </span>
                          <span className="kpi-sub">
                            {sum.shiftCount} {v.shiftsSuffix} · BTE {(sum.tripAvgBte * 100).toFixed(1)}%
                          </span>
                        </div>

                        <div className="kpi-card">
                          <span className="kpi-label">{v.kpis.peakCoolOil}</span>
                          <span className="kpi-value">{formatTempC(sum.maxCoolantTempK, 0)}</span>
                          <span className="kpi-sub">
                            {v.oilShort} {formatTempC(sum.maxOilTempK, 0)} · {v.pistonShort}{' '}
                            {formatTempC(sum.maxPistonTempK, 0)}
                          </span>
                        </div>

                        <div className="kpi-card">
                          <span className="kpi-label">{v.kpis.energyAndStatus}</span>
                          <span className="kpi-value">
                            {Units.jPerMToKwhPer100Km(sum.fuelEnergyPerM).toFixed(0)} kWh
                          </span>
                          <span className="kpi-sub">
                            / 100 km · PCP {formatPressure(sum.maxCylinderPressurePa, units.pressure, 0)}
                          </span>
                        </div>

                        {/* Phase 4+ Freight Efficiency & Acceleration KPIs */}
                        <div className="kpi-card">
                          <span className="kpi-label">{roadCopy.payloadKpi}</span>
                          <span className="kpi-value" data-testid="vehicle-kpi-payload">
                            {payloadTonnes.toFixed(1)} t
                          </span>
                          <span className="kpi-sub">
                            GCW {kgToTonnes(activeRun.vehicle.grossMassKg).toFixed(0)} t ·{' '}
                            {roadCopy.tareShort} {kgToTonnes(tareKg).toFixed(1)} t
                          </span>
                        </div>

                        <div className="kpi-card">
                          <span className="kpi-label">{roadCopy.freightFuelKpi}</span>
                          <span
                            className="kpi-value"
                            style={{ color: 'var(--accent-cyan)', fontSize: 16 }}
                            data-testid="vehicle-kpi-freight-fuel"
                          >
                            {freightFuelPrimary}
                          </span>
                          <span className="kpi-sub">
                            {freightEnergyKwh.toFixed(1)} kWh/(100 t·km)
                          </span>
                        </div>

                        <div className="kpi-card">
                          <span className="kpi-label">{roadCopy.freightCo2Kpi}</span>
                          <span
                            className="kpi-value"
                            style={{
                              color:
                                freightCo2GTkm === 0
                                  ? 'var(--accent-emerald)'
                                  : 'var(--ink-primary)',
                              fontSize: 16,
                            }}
                            data-testid="vehicle-kpi-freight-co2"
                          >
                            {freightCo2GTkm.toFixed(1)} g CO₂/(t·km)
                          </span>
                          <span className="kpi-sub">
                            {runHeadwind !== 0
                              ? `${roadCopy.windShort} ${runHeadwind > 0 ? '+' : ''}${runHeadwind.toFixed(0)} m/s`
                              : `${co2GKm.toFixed(0)} g/km`}
                          </span>
                        </div>

                        <div className="kpi-card">
                          <span className="kpi-label">{roadCopy.accelKpi}</span>
                          <span
                            className="kpi-value"
                            style={{ color: 'var(--accent-amber)', fontSize: 16 }}
                            data-testid="vehicle-kpi-accel"
                          >
                            {time0To50 !== null
                              ? `0–50: ${time0To50.toFixed(1)} s`
                              : `Max ${Units.msToKmh(sum.maxSpeedMs).toFixed(0)} km/h`}
                          </span>
                          <span className="kpi-sub">
                            {time0To80 !== null
                              ? `0–80: ${time0To80.toFixed(1)} s${time40To80 !== null ? ` · 40–80: ${time40To80.toFixed(1)} s` : ''}`
                              : `Max ${Units.msToKmh(sum.maxSpeedMs).toFixed(0)} km/h`}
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
                  <h2 className="panel-title">{v.liveTelemetryTitle}</h2>
                  <span className="mono" style={{ fontSize: 12, color: 'var(--ink-secondary)' }}>
                    t = {selectedSample.timeS.toFixed(1)} s ·{' '}
                    {Units.mToKm(selectedSample.distanceM).toFixed(2)} km ·{' '}
                    {selectedSample.elevationM.toFixed(0)} m ASL
                  </span>
                </div>
                <div className="thermal-node-grid">
                  <div className="thermal-node-card">
                    <span style={{ fontSize: 11, color: 'var(--ink-secondary)' }}>
                      {v.liveLabels.speedGear}
                    </span>
                    <span className="mono" style={{ fontSize: 14, fontWeight: 700, color: '#38bdf8' }}>
                      {Units.msToKmh(selectedSample.speedMs).toFixed(1)} km/h · G{selectedSample.gear}
                    </span>
                  </div>
                  <div className="thermal-node-card">
                    <span style={{ fontSize: 11, color: 'var(--ink-secondary)' }}>
                      {v.liveLabels.rpmBoost}
                    </span>
                    <span className="mono" style={{ fontSize: 14, fontWeight: 700, color: '#f59e0b' }}>
                      {selectedSample.engineRpm.toFixed(0)} ·{' '}
                      {formatPressure(selectedSample.boostGaugePa, units.pressure, 2)}
                    </span>
                  </div>
                  <div className="thermal-node-card">
                    <span style={{ fontSize: 11, color: 'var(--ink-secondary)' }}>
                      {v.liveLabels.throttleVeb}
                    </span>
                    <span className="mono" style={{ fontSize: 14, fontWeight: 700, color: '#10b981' }}>
                      {(selectedSample.throttle * 100).toFixed(0)}% /{' '}
                      {(selectedSample.engineBrakeCommand * 100).toFixed(0)}%
                    </span>
                  </div>
                  <div className="thermal-node-card">
                    <span style={{ fontSize: 11, color: 'var(--ink-secondary)' }}>
                      {v.liveLabels.brakeGrade}
                    </span>
                    <span
                      className="mono"
                      style={{
                        fontSize: 14,
                        fontWeight: 700,
                        color:
                          Units.kelvinToCelsius(selectedSample.serviceBrakeTempK) >= 450
                            ? '#ef4444'
                            : '#f97316',
                      }}
                    >
                      {formatTempC(selectedSample.serviceBrakeTempK, 0)} ·{' '}
                      {selectedSample.gradePercent >= 0 ? '+' : ''}
                      {selectedSample.gradePercent.toFixed(1)}%
                    </span>
                  </div>
                </div>
              </div>

              {/* 4 Interactive Touch-Scrubbed Telemetry Charts + 1x/4x/10x Audio Playback */}
              <div className="panel" style={{ position: 'relative' }}>
                <div
                  className="segmented"
                  style={{ marginBottom: 12 }}
                  role="tablist"
                  aria-label={v.title}
                >
                  {(
                    [
                      ['route_speed', v.tabs.route_speed],
                      ['drivetrain', v.tabs.drivetrain],
                      ['brakes_thermal', v.tabs.brakes_thermal],
                      ['energy', v.tabs.energy],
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

                <div
                  style={{
                    position: 'relative',
                    opacity: isRunning ? 0.72 : 1,
                    transition: 'opacity 140ms ease',
                  }}
                >
                  {isRunning && (
                    <div
                      style={{
                        position: 'absolute',
                        top: 8,
                        right: 8,
                        zIndex: 2,
                        pointerEvents: 'none',
                      }}
                    >
                      <span className="badge badge-amber">{v.controls.running}</span>
                    </div>
                  )}

                  {chartTab === 'route_speed' && (
                    <VehicleRouteSpeedChart
                      run={activeRun}
                      selectedIndex={sampleIdx}
                      onSelectIndex={setSampleIdx}
                      units={units}
                      lang={lang}
                      dict={d}
                    />
                  )}
                  {chartTab === 'drivetrain' && (
                    <VehicleDrivetrainChart
                      run={activeRun}
                      selectedIndex={sampleIdx}
                      onSelectIndex={setSampleIdx}
                      units={units}
                      lang={lang}
                      dict={d}
                    />
                  )}
                  {chartTab === 'brakes_thermal' && (
                    <VehicleBrakesThermalChart
                      run={activeRun}
                      selectedIndex={sampleIdx}
                      onSelectIndex={setSampleIdx}
                      units={units}
                      lang={lang}
                      dict={d}
                    />
                  )}
                  {chartTab === 'energy' && (
                    <VehicleEnergyChart
                      run={activeRun}
                      selectedIndex={sampleIdx}
                      onSelectIndex={setSampleIdx}
                      units={units}
                      lang={lang}
                      dict={d}
                    />
                  )}
                </div>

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
                      ? v.controls.pause
                      : playbackRate === 1
                        ? v.controls.play1x
                        : `${v.playRatePrefix} ${playbackRate}×`}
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
                    aria-label={v.timelineScrubberAria}
                  />
                </div>
              </div>
            </>
          ) : (
            <div className="panel" style={{ textAlign: 'center', padding: '32px 16px' }}>
              <p className="field-hint">
                {isRunning ? v.controls.running : v.emptyState}
              </p>
            </div>
          )}
        </div>
      </div>
    </div>
  );
};

