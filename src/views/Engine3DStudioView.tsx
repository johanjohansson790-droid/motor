import React, { Suspense, useEffect, useMemo, useRef, useState } from 'react';
import {
  ProceduralEngineAudio,
  type AudioPerspective,
} from '../audio/ProceduralEngineAudio';
import { AudioControlBar } from '../components/AudioControlBar';
import { PrecisionSlider } from '../components/PrecisionSlider';
import type { Dict } from '../i18n';
import { detectGraphicsCapabilities } from '../renderer/graphicsCapabilities';
import type { EngineViewMode3D } from '../renderer/three/engineBuilder';
import type {
  CameraPreset3D,
  EnginePartId3D,
} from '../renderer/three/EngineScene3D';
import { computeProceduralAudioParams } from '../sim/audio/audioParams';
import {
  toAudioSnapshot,
  type StarterPhase,
} from '../sim/boundaries/futureSystems';
import { computeGeometry } from '../sim/design/geometry';
import {
  evaluateInstantDamageRates,
  sanitizeWearState,
} from '../sim/durability/wearModel';
import { evaluateOperatingPoint } from '../sim/thermodynamics/cycleModel';
import { estimateSteadyThermalNodes } from '../sim/visual/visualModel';
import type {
  ComponentWearState,
  EngineConfig,
  OperatingPointResult,
  ThermalNodesState,
} from '../sim/types';
import type { LanguageCode } from '../storage/database';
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
  lang?: LanguageCode;
}

interface InspectedPartTelemetry {
  title: string;
  material: string;
  tempK: number;
  wearRatio: number;
  wearNA: boolean;
  primaryLabel: string;
  primaryValue: string;
  secondaryLabel: string;
  secondaryValue: string;
}

function wearClass(ratio: number): 'failed' | 'critical' | 'worn' | 'healthy' {
  return ratio >= 1 ? 'failed' : ratio >= 0.8 ? 'critical' : ratio >= 0.45 ? 'worn' : 'healthy';
}

function buildPartTelemetry(
  partId: EnginePartId3D,
  config: EngineConfig,
  op: OperatingPointResult,
  thermal: ThermalNodesState,
  wear: ComponentWearState,
  dict: Dict,
  units: UnitPreferences,
  isSv: boolean,
): InspectedPartTelemetry {
  const isNA = config.aspiration === 'naturally_aspirated';
  switch (partId) {
    case 'block':
      return {
        title: isSv ? 'Motorblock' : 'Engine Block',
        material: dict.designer.materials[config.blockMaterial],
        tempK: thermal.blockTempK,
        wearRatio: wear.bearingFatigueRatio,
        wearNA: false,
        primaryLabel: 'PCP',
        primaryValue: formatPressure(op.peakCylinderPressurePa, units.pressure, 0),
        secondaryLabel: dict.dyno.instruments.coolant,
        secondaryValue: formatTempC(thermal.coolantTempK),
      };
    case 'head':
      return {
        title: isSv ? 'Topplock' : 'Cylinder Head',
        material: dict.designer.materials[config.headMaterial],
        tempK: thermal.headTempK,
        wearRatio: wear.headGasketStressRatio,
        wearNA: false,
        primaryLabel: 'PCP',
        primaryValue: formatPressure(op.peakCylinderPressurePa, units.pressure, 0),
        secondaryLabel: dict.dyno.instruments.coolant,
        secondaryValue: formatTempC(thermal.coolantTempK),
      };
    case 'piston':
      return {
        title: isSv ? 'Kolvar & Kolvringar' : 'Pistons & Rings',
        material: dict.designer.materials[config.pistonMaterial],
        tempK: thermal.pistonTempK,
        wearRatio: wear.pistonThermalFatigueRatio,
        wearNA: false,
        primaryLabel: 'PCP',
        primaryValue: formatPressure(op.peakCylinderPressurePa, units.pressure, 0),
        secondaryLabel: dict.dyno.instruments.pistonSpeed,
        secondaryValue: `${op.meanPistonSpeedMs.toFixed(1)} m/s`,
      };
    case 'crank':
      return {
        title: isSv ? 'Vevaxel & Ramlager' : 'Crankshaft & Bearings',
        material: isSv ? 'Smitt CrMo-stål (42CrMo4)' : 'Forged Cr-Mo Steel (42CrMo4)',
        tempK: thermal.oilTempK,
        wearRatio: wear.bearingFatigueRatio,
        wearNA: false,
        primaryLabel: dict.dyno.instruments.oilPress,
        primaryValue: formatPressure(thermal.oilPressurePa, units.pressure, 1),
        secondaryLabel: dict.common.metrics.torque,
        secondaryValue: `${op.torqueNm.toFixed(0)} Nm`,
      };
    case 'valvetrain':
      return {
        title: isSv ? 'Ventilmekanism & Kamaxel' : 'Valvetrain & Camshaft',
        material: `${config.valvesPerCylinder}V · ${dict.designer.cams[config.camProfile]}`,
        tempK: thermal.headTempK,
        wearRatio: wear.valvetrainOverspeedRatio,
        wearNA: false,
        primaryLabel: dict.dyno.instruments.rpm,
        primaryValue: `${Math.round(op.rpm)} / ${config.redlineRpm} rpm`,
        secondaryLabel: dict.dyno.instruments.oilPress,
        secondaryValue: formatPressure(thermal.oilPressurePa, units.pressure, 1),
      };
    case 'exhaust':
      return {
        title: isSv ? 'Avgasgrenrör & Efterbehandling' : 'Exhaust Manifold & DPF/SCR',
        material: isSv ? 'Värmetåligt SiMo-segjärn' : 'High-Temp SiMo Ductile Iron',
        tempK: thermal.exhaustSystemTempK,
        wearRatio: isNA ? wear.headGasketStressRatio : wear.turboOverspeedDamageRatio,
        wearNA: false,
        primaryLabel: 'EGT',
        primaryValue: formatTempC(op.exhaustTempK),
        secondaryLabel: isSv ? 'Mottryck' : 'Backpressure',
        secondaryValue: formatPressure(op.exhaustPressurePa, units.pressure, 2),
      };
    case 'turbo':
      return {
        title: isSv ? 'Turboaggregat' : 'Turbocharger',
        material: dict.designer.aspirations[config.aspiration],
        tempK: thermal.turboHousingTempK,
        wearRatio: isNA ? 0 : wear.turboOverspeedDamageRatio,
        wearNA: isNA,
        primaryLabel: dict.dyno.instruments.turboRpm,
        primaryValue: isNA
          ? 'NA'
          : `${(op.compressor.turboSpeedRpm / 1000).toFixed(1)}k rpm`,
        secondaryLabel: dict.common.metrics.boost,
        secondaryValue: formatPressure(op.boostGaugePa, units.pressure, 2),
      };
    case 'intercooler':
      return {
        title: isSv ? 'Laddluftkylare (CAC)' : 'Charge Air Cooler (CAC)',
        material: isSv ? 'Lött aluminiumpaket' : 'Brazed Aluminum Core',
        tempK: thermal.chargeAirTempK,
        wearRatio: isNA ? 0 : wear.turboOverspeedDamageRatio,
        wearNA: isNA,
        primaryLabel: dict.common.metrics.boost,
        primaryValue: formatPressure(op.boostGaugePa, units.pressure, 2),
        secondaryLabel: isSv ? 'Verkningsgrad' : 'Effectiveness',
        secondaryValue: `${Math.round(config.intercoolerEfficiency * 100)} %`,
      };
    case 'oilPan':
      return {
        title: isSv ? 'Oljetråg & Smörjsystem' : 'Oil Sump & Lubrication',
        material: dict.designer.lube[config.lubricationSystem],
        tempK: thermal.oilTempK,
        wearRatio: wear.bearingFatigueRatio,
        wearNA: false,
        primaryLabel: dict.dyno.instruments.oilPress,
        primaryValue: formatPressure(thermal.oilPressurePa, units.pressure, 1),
        secondaryLabel: isSv ? 'Viskositet' : 'Viscosity Factor',
        secondaryValue: `${thermal.oilViscosityFmepFactor.toFixed(2)}×`,
      };
  }
}

export const Engine3DStudioView: React.FC<Engine3DStudioViewProps> = ({
  dict,
  units,
  allEngines,
  activeEngine,
  wearState,
  onSelectEngine,
  lang,
}) => {
  const effectiveLang: LanguageCode =
    lang ?? (dict.app.saved === 'Sparad' ? 'sv' : 'en');
  const isSv = effectiveLang === 'sv';

  const [viewMode, setViewMode] = useState<EngineViewMode3D>('cutaway');
  const [cameraPreset, setCameraPreset] = useState<CameraPreset3D>('iso');
  const [cameraTrigger, setCameraTrigger] = useState<number>(0);
  const [explodeFactor, setExplodeFactor] = useState<number>(0.72);
  const [clipZPct, setClipZPct] = useState<number>(100);
  const [slowMoFactor, setSlowMoFactor] = useState<number>(0.075);
  const [inspectedPart, setInspectedPart] = useState<EnginePartId3D | null>(null);

  const [rpm, setRpm] = useState<number>(() =>
    Math.min(activeEngine.redlineRpm, Math.max(activeEngine.idleRpm, 1150)),
  );
  const [throttlePct, setThrottlePct] = useState<number>(65);
  const [throttleDeltaPerS, setThrottleDeltaPerS] = useState<number>(0);
  const [starterPhase, setStarterPhase] = useState<StarterPhase>('none');
  const [engineBrakeActive, setEngineBrakeActive] = useState<boolean>(false);

  const [audioActive, setAudioActive] = useState<boolean>(false);
  const [audioVolume, setAudioVolume] = useState<number>(0.55);
  const [audioPerspective, setAudioPerspective] =
    useState<AudioPerspective>('exterior');

  const audioRef = useRef<ProceduralEngineAudio | null>(null);
  const animRafRef = useRef<number>(0);
  const prevThrottleRef = useRef<{ val: number; ts: number }>({
    val: 0.65,
    ts: 0,
  });
  const throttleDecayTimerRef = useRef<ReturnType<typeof setTimeout> | null>(
    null,
  );

  const gfxCaps = useMemo(() => detectGraphicsCapabilities(), []);
  const geometry = useMemo(() => computeGeometry(activeEngine), [activeEngine]);

  const cancelActiveAnimations = () => {
    cancelAnimationFrame(animRafRef.current);
    animRafRef.current = 0;
    if (throttleDecayTimerRef.current !== null) {
      clearTimeout(throttleDecayTimerRef.current);
      throttleDecayTimerRef.current = null;
    }
  };

  // Keep RPM clamped & reset transient sequences when switching engines
  useEffect(() => {
    cancelActiveAnimations();
    setStarterPhase('none');
    setThrottleDeltaPerS(0);
    setRpm((prev) =>
      Math.min(activeEngine.redlineRpm, Math.max(activeEngine.idleRpm, prev)),
    );
    if (activeEngine.aspiration === 'naturally_aspirated') {
      setInspectedPart((prev) => (prev === 'turbo' ? null : prev));
    }
  }, [activeEngine.id, activeEngine.idleRpm, activeEngine.redlineRpm, activeEngine.aspiration]);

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

  const sceneOp = useMemo(
    () => (starterPhase === 'cranking' && rpm < 100 ? { ...op, rpm } : op),
    [op, starterPhase, rpm],
  );

  const thermalNodes = useMemo(() => estimateSteadyThermalNodes(op), [op]);
  const sanitizedWear = useMemo(() => sanitizeWearState(wearState), [wearState]);
  const instantDamage = useMemo(
    () => evaluateInstantDamageRates(activeEngine, geometry, op, thermalNodes),
    [activeEngine, geometry, op, thermalNodes],
  );

  const audioParams = useMemo(() => {
    const baseSnap = toAudioSnapshot(
      op,
      activeEngine.layout,
      geometry.cylinders,
      geometry.firingOrder,
      activeEngine.fuelType,
      geometry.totalDisplacementM3,
      activeEngine.injectionPressurePa,
      {
        throttleDeltaPerS,
        starterPhase,
        exhaustRestrictionFactor: activeEngine.exhaustRestrictionFactor,
        aspiration: activeEngine.aspiration,
      },
    );
    const snap =
      starterPhase === 'cranking'
        ? { ...baseSnap, rpm: Math.max(60, rpm) }
        : baseSnap;
    return computeProceduralAudioParams(snap);
  }, [op, activeEngine, geometry, throttleDeltaPerS, starterPhase, rpm]);

  // Feed live physical acoustic parameters into Web Audio synthesizer whenever state updates
  useEffect(() => {
    if (audioActive && audioRef.current) {
      audioRef.current.update(audioParams);
    }
  }, [audioActive, audioParams]);

  // Clean disposal of Web Audio context & running RAF animations when leaving 3D Studio
  useEffect(() => {
    return () => {
      cancelActiveAnimations();
      audioRef.current?.dispose();
      audioRef.current = null;
    };
  }, []);

  const handleToggleAudio = async () => {
    if (!audioRef.current) {
      audioRef.current = new ProceduralEngineAudio();
      audioRef.current.setVolume(audioVolume);
      audioRef.current.setPerspective(audioPerspective);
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

  const handlePerspectiveChange = (mode: AudioPerspective) => {
    setAudioPerspective(mode);
    audioRef.current?.setPerspective(mode);
  };

  const handleSelectCamera = (preset: CameraPreset3D) => {
    setCameraPreset(preset);
    setCameraTrigger((c) => c + 1);
  };

  const handleIdlePreset = () => {
    cancelActiveAnimations();
    setStarterPhase('none');
    setThrottleDeltaPerS(0);
    setEngineBrakeActive(false);
    setThrottlePct(12);
    setRpm(activeEngine.idleRpm);
  };

  const handleEngineBrakePreset = () => {
    cancelActiveAnimations();
    setStarterPhase('none');
    setThrottleDeltaPerS(0);
    setEngineBrakeActive(true);
    setThrottlePct(0);
    setRpm(Math.round(activeEngine.redlineRpm * 0.88));
  };

  // Realistic ~2.6 s Starter Cranking (0 -> 210 rpm) -> Catch-Fire Flare (~1100 rpm) -> Steady Idle
  const handleStarterCrankPreset = () => {
    cancelActiveAnimations();
    setEngineBrakeActive(false);
    setThrottleDeltaPerS(0);
    setThrottlePct(0);
    setStarterPhase('cranking');
    setRpm(0);

    const idleRpm = activeEngine.idleRpm;
    const flareRpm = Math.min(
      activeEngine.redlineRpm,
      Math.max(idleRpm + 450, 1100),
    );
    const crankMs = 1500;
    const flareMs = 550;
    const settleMs = 550;
    const t0 = performance.now();

    const animate = (now: number) => {
      const elapsed = now - t0;
      if (elapsed < crankMs) {
        const ramp = Math.min(1, elapsed / 450);
        const chug = elapsed > 140 ? Math.sin(elapsed * 0.022) * 18 : 0;
        const crankRpm = Math.max(0, Math.round(210 * ramp + chug));
        setStarterPhase('cranking');
        setThrottlePct(0);
        setRpm(crankRpm);
        animRafRef.current = requestAnimationFrame(animate);
      } else if (elapsed < crankMs + flareMs) {
        const u = (elapsed - crankMs) / flareMs;
        const eased = 1 - Math.pow(1 - u, 2.2);
        setStarterPhase('catch_fire');
        setThrottlePct(36);
        setRpm(Math.round(210 + (flareRpm - 210) * eased));
        animRafRef.current = requestAnimationFrame(animate);
      } else if (elapsed < crankMs + flareMs + settleMs) {
        const u = (elapsed - crankMs - flareMs) / settleMs;
        const eased = 1 - Math.pow(1 - u, 1.8);
        setStarterPhase('none');
        setThrottlePct(12);
        setRpm(Math.round(flareRpm - (flareRpm - idleRpm) * eased));
        animRafRef.current = requestAnimationFrame(animate);
      } else {
        setStarterPhase('none');
        setThrottlePct(12);
        setRpm(idleRpm);
        animRafRef.current = 0;
      }
    };
    animRafRef.current = requestAnimationFrame(animate);
  };

  // Interactive WOT tip-in rev blip with rapid throttle lift-off tracking for authentic BOV/wastegate flutter
  const handleTipInBlip = () => {
    cancelActiveAnimations();
    setStarterPhase('none');
    setEngineBrakeActive(false);
    setThrottleDeltaPerS(0);

    const startRpm = Math.max(
      activeEngine.idleRpm,
      Math.min(rpm, activeEngine.governedPeakPowerRpm * 0.72),
    );
    const peakRpm = Math.round(activeEngine.redlineRpm * 0.92);
    const t0 = performance.now();
    const riseMs = 1100;
    const holdMs = 420;
    const liftMs = 340;
    const fallMs = 1350;

    const animate = (now: number) => {
      const elapsed = now - t0;
      if (elapsed < riseMs) {
        const u = elapsed / riseMs;
        const eased = 1 - Math.pow(1 - u, 2.2);
        setThrottlePct(100);
        setThrottleDeltaPerS(0);
        setRpm(Math.round(startRpm + (peakRpm - startRpm) * eased));
        animRafRef.current = requestAnimationFrame(animate);
      } else if (elapsed < riseMs + holdMs) {
        setThrottlePct(100);
        setThrottleDeltaPerS(0);
        setRpm(peakRpm);
        animRafRef.current = requestAnimationFrame(animate);
      } else if (elapsed < riseMs + holdMs + liftMs) {
        // Rapid throttle snap-shut under high boost -> negative throttleDeltaPerS triggers wastegate/BOV flutter
        const u = (elapsed - riseMs - holdMs) / liftMs;
        const curThrottle = Math.round(100 - 85 * u);
        setThrottlePct(curThrottle);
        setThrottleDeltaPerS(-3.2);
        setRpm(Math.round(peakRpm - (peakRpm - startRpm) * 0.12 * u));
        animRafRef.current = requestAnimationFrame(animate);
      } else if (elapsed < riseMs + holdMs + liftMs + fallMs) {
        const u = (elapsed - riseMs - holdMs - liftMs) / fallMs;
        const eased = 1 - Math.pow(1 - u, 1.8);
        setThrottlePct(15);
        setThrottleDeltaPerS(0);
        const postLiftRpm = peakRpm - (peakRpm - startRpm) * 0.12;
        setRpm(Math.round(postLiftRpm - (postLiftRpm - startRpm) * eased));
        animRafRef.current = requestAnimationFrame(animate);
      } else {
        setThrottlePct(25);
        setThrottleDeltaPerS(0);
        setRpm(Math.round(startRpm));
        animRafRef.current = 0;
      }
    };
    animRafRef.current = requestAnimationFrame(animate);
  };

  const handleManualRpmChange = (nextRpm: number) => {
    cancelActiveAnimations();
    setStarterPhase('none');
    setThrottleDeltaPerS(0);
    setRpm(nextRpm);
  };

  const handleManualThrottleChange = (nextPct: number) => {
    cancelActiveAnimations();
    setStarterPhase('none');
    setEngineBrakeActive(false);

    const now = performance.now();
    const prev = prevThrottleRef.current;
    const nextFrac = nextPct / 100;
    const dtS = prev.ts > 0 ? Math.max(0.05, (now - prev.ts) / 1000) : 0.25;
    const rate = (nextFrac - prev.val) / dtS;
    prevThrottleRef.current = { val: nextFrac, ts: now };

    if (rate < -1.2) {
      setThrottleDeltaPerS(Math.max(-6, rate));
      throttleDecayTimerRef.current = setTimeout(() => {
        setThrottleDeltaPerS(0);
        throttleDecayTimerRef.current = null;
      }, 340);
    } else {
      setThrottleDeltaPerS(0);
    }
    setThrottlePct(nextPct);
  };

  const inspectedTelemetry = useMemo(
    () =>
      inspectedPart
        ? buildPartTelemetry(
            inspectedPart,
            activeEngine,
            op,
            thermalNodes,
            sanitizedWear,
            dict,
            units,
            isSv,
          )
        : null,
    [inspectedPart, activeEngine, op, thermalNodes, sanitizedWear, dict, units, isSv],
  );

  const wearSubsystems = [
    { key: 'bearings' as const, ratio: sanitizedWear.bearingFatigueRatio },
    { key: 'pistons' as const, ratio: sanitizedWear.pistonThermalFatigueRatio },
    { key: 'headGasket' as const, ratio: sanitizedWear.headGasketStressRatio },
    {
      key: 'turbo' as const,
      ratio:
        activeEngine.aspiration === 'naturally_aspirated'
          ? 0
          : sanitizedWear.turboOverspeedDamageRatio,
      na: activeEngine.aspiration === 'naturally_aspirated',
    },
    { key: 'valvetrain' as const, ratio: sanitizedWear.valvetrainOverspeedRatio },
  ];

  const clipSliderLabel = isSv
    ? 'Genomskärningsplan (Z-snitt)'
    : 'Cutaway Section Plane (Z-Clip)';
  const crankBtnLabel = isSv ? 'Starta / Veva' : 'Crank / Start';
  const exteriorLabel = isSv ? 'Utvändigt' : 'Exterior';
  const cabLabel = isSv ? 'Hytt' : 'Cab';
  const inspectTapHint = isSv
    ? 'Tryck på en del i 3D för live-telemetri'
    : 'Tap any 3D component for live telemetry';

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
            <span className="pill pill-ok">{dict.studio3d.webgpuReady}</span>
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
            <div
              className="segmented"
              role="tablist"
              aria-label={isSv ? '3D-visningsläge' : '3D View Mode'}
            >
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
                  style={{ minHeight: 44, minWidth: 44 }}
                  onClick={() => handleSelectCamera(camId)}
                >
                  {label}
                </button>
              ))}
            </div>
          </div>

          {/* Lazy-Loaded Three.js 3D Viewport with Tap-to-Inspect OLED Telemetry HUD */}
          <div style={{ position: 'relative' }}>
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
                operatingPoint={sceneOp}
                thermalNodes={thermalNodes}
                wearState={sanitizedWear}
                viewMode={viewMode}
                explodeFactor={explodeFactor}
                clipZRatio={viewMode === 'cutaway' ? clipZPct / 100 : 1}
                cameraPreset={cameraPreset}
                cameraPresetTrigger={cameraTrigger}
                slowMotionFactor={slowMoFactor}
                heightPx={460}
                onInspectPart={setInspectedPart}
              />
            </Suspense>

            {/* Dismissible OLED Glass Component Inspection HUD */}
            {inspectedTelemetry && (
              <div
                data-testid="studio3d-inspect-hud"
                role="region"
                aria-label={inspectedTelemetry.title}
                style={{
                  position: 'absolute',
                  top: 12,
                  right: 12,
                  zIndex: 6,
                  width: 'min(290px, calc(100% - 24px))',
                  padding: '10px 12px',
                  borderRadius: 'var(--radius-sm)',
                  background: 'rgba(9, 13, 19, 0.90)',
                  backdropFilter: 'blur(12px)',
                  WebkitBackdropFilter: 'blur(12px)',
                  border: '1px solid rgba(56, 189, 248, 0.42)',
                  boxShadow: '0 10px 28px rgba(0, 0, 0, 0.65)',
                  display: 'flex',
                  flexDirection: 'column',
                  gap: 8,
                }}
              >
                <div
                  style={{
                    display: 'flex',
                    alignItems: 'flex-start',
                    justifyContent: 'space-between',
                    gap: 8,
                  }}
                >
                  <div style={{ minWidth: 0 }}>
                    <div
                      style={{
                        fontSize: 13.5,
                        fontWeight: 700,
                        color: 'var(--ink-primary)',
                        lineHeight: 1.25,
                      }}
                    >
                      {inspectedTelemetry.title}
                    </div>
                    <div
                      style={{
                        fontSize: 11.5,
                        color: 'var(--ink-secondary)',
                        marginTop: 2,
                      }}
                    >
                      {inspectedTelemetry.material}
                    </div>
                  </div>
                  <button
                    type="button"
                    id="btn-3d-inspect-close"
                    className="btn btn-sm"
                    aria-label={isSv ? 'Stäng komponenttelemetri' : 'Dismiss component telemetry'}
                    style={{
                      minWidth: 44,
                      minHeight: 44,
                      padding: 0,
                      flexShrink: 0,
                    }}
                    onClick={() => setInspectedPart(null)}
                  >
                    ×
                  </button>
                </div>

                <div
                  className="mono"
                  style={{
                    display: 'grid',
                    gridTemplateColumns: 'repeat(2, minmax(0, 1fr))',
                    gap: 6,
                    fontSize: 11.5,
                  }}
                >
                  <div
                    style={{
                      padding: '6px 8px',
                      borderRadius: 6,
                      background: 'rgba(15, 23, 35, 0.82)',
                      border: '1px solid var(--border-subtle)',
                    }}
                  >
                    <div style={{ color: 'var(--ink-muted)', fontSize: 10 }}>
                      {isSv ? 'Temperatur' : 'Live Temp'}
                    </div>
                    <div style={{ color: 'var(--accent-amber)', fontWeight: 700 }}>
                      {formatTempC(inspectedTelemetry.tempK)}
                    </div>
                  </div>
                  <div
                    style={{
                      padding: '6px 8px',
                      borderRadius: 6,
                      background: 'rgba(15, 23, 35, 0.82)',
                      border: '1px solid var(--border-subtle)',
                    }}
                  >
                    <div style={{ color: 'var(--ink-muted)', fontSize: 10 }}>
                      {dict.durability.labels.wear}
                    </div>
                    <div
                      style={{
                        color: inspectedTelemetry.wearNA
                          ? 'var(--ink-secondary)'
                          : inspectedTelemetry.wearRatio >= 0.8
                            ? 'var(--accent-critical)'
                            : inspectedTelemetry.wearRatio >= 0.45
                              ? 'var(--accent-amber)'
                              : 'var(--accent-emerald)',
                        fontWeight: 700,
                      }}
                    >
                      {inspectedTelemetry.wearNA
                        ? 'NA'
                        : `${(inspectedTelemetry.wearRatio * 100).toFixed(1)} %`}
                    </div>
                  </div>
                  <div
                    style={{
                      padding: '6px 8px',
                      borderRadius: 6,
                      background: 'rgba(15, 23, 35, 0.82)',
                      border: '1px solid var(--border-subtle)',
                    }}
                  >
                    <div style={{ color: 'var(--ink-muted)', fontSize: 10 }}>
                      {inspectedTelemetry.primaryLabel}
                    </div>
                    <div style={{ color: 'var(--accent-cyan)', fontWeight: 700 }}>
                      {inspectedTelemetry.primaryValue}
                    </div>
                  </div>
                  <div
                    style={{
                      padding: '6px 8px',
                      borderRadius: 6,
                      background: 'rgba(15, 23, 35, 0.82)',
                      border: '1px solid var(--border-subtle)',
                    }}
                  >
                    <div style={{ color: 'var(--ink-muted)', fontSize: 10 }}>
                      {inspectedTelemetry.secondaryLabel}
                    </div>
                    <div style={{ color: 'var(--ink-primary)', fontWeight: 700 }}>
                      {inspectedTelemetry.secondaryValue}
                    </div>
                  </div>
                </div>
              </div>
            )}
          </div>

          {/* Cutaway Z-Clipping Plane Slider (shown in Cutaway mode) */}
          {viewMode === 'cutaway' && (
            <PrecisionSlider
              id="slider-3d-clip"
              label={clipSliderLabel}
              value={clipZPct}
              min={15}
              max={100}
              step={5}
              unit="%"
              onChange={setClipZPct}
            />
          )}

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
                {dict.studio3d.thermalPiston} {formatTempC(thermalNodes.pistonTempK)} ·{' '}
                {dict.studio3d.thermalEgt} {formatTempC(thermalNodes.exhaustSystemTempK)} ·{' '}
                {dict.studio3d.thermalTurbo} {formatTempC(thermalNodes.turboHousingTempK)}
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
              <span style={{ color: 'var(--accent-emerald)' }}>
                {dict.studio3d.wearScaleHealthy}
              </span>
              <span
                style={{
                  flex: '1 1 180px',
                  height: 10,
                  borderRadius: 5,
                  background:
                    'linear-gradient(90deg, #10b981 0%, #47cc6b 30%, #f59e0b 55%, #f97316 82%, #ef4444 100%)',
                }}
              />
              <span style={{ color: 'var(--accent-critical)' }}>
                {dict.studio3d.wearScaleFailed}
              </span>
              <span style={{ color: 'var(--ink-secondary)' }}>
                {dict.studio3d.totalHealth}: {(sanitizedWear.overallHealthRatio * 100).toFixed(0)}% ·{' '}
                {formatHours(sanitizedWear.operatingHours)}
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
            <span className="field-hint">
              {dict.studio3d.orbitHint} · {inspectTapHint}
            </span>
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
                  style={{ minHeight: 44, minWidth: 44 }}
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
              {(() => {
                const matchedSaved = allEngines.find((eng) => eng.id === activeEngine.id);
                const isCustomOrModified =
                  !matchedSaved ||
                  matchedSaved.name !== activeEngine.name ||
                  matchedSaved.layout !== activeEngine.layout ||
                  matchedSaved.aspiration !== activeEngine.aspiration;
                const activeOptionValue = matchedSaved
                  ? `__active__:${activeEngine.id}`
                  : activeEngine.id;
                const selectValue = isCustomOrModified ? activeOptionValue : activeEngine.id;
                return (
                  <select
                    id="select-3d-engine"
                    className="select-input"
                    value={selectValue}
                    onChange={(e) => {
                      if (e.target.value === activeOptionValue && isCustomOrModified) {
                        onSelectEngine(activeEngine);
                        return;
                      }
                      const found = allEngines.find((x) => x.id === e.target.value);
                      if (found) onSelectEngine(found);
                    }}
                  >
                    {isCustomOrModified && (
                      <option key={activeOptionValue} value={activeOptionValue}>
                        {activeEngine.name} ({activeEngine.layout} ·{' '}
                        {dict.designer.aspirations[activeEngine.aspiration]})
                      </option>
                    )}
                    {allEngines.map((eng) => (
                      <option key={eng.id} value={eng.id}>
                        {eng.name} ({eng.layout} · {dict.designer.aspirations[eng.aspiration]})
                      </option>
                    ))}
                  </select>
                );
              })()}
            </div>

            {/* Tactile Procedural Web Audio Console with Exterior/Cab Perspective & Live FFT/OSC Scope */}
            <AudioControlBar
              active={audioActive}
              volume={audioVolume}
              audioParams={audioParams}
              labelOn={dict.studio3d.audioOn}
              labelOff={dict.studio3d.audioOff}
              volumeLabel={dict.studio3d.volume}
              onToggle={handleToggleAudio}
              onVolumeChange={handleVolumeChange}
              audioEngine={audioRef.current}
              getAnalyser={() => audioRef.current?.getAnalyser() ?? null}
              perspective={audioPerspective}
              onPerspectiveChange={handlePerspectiveChange}
              exteriorLabel={exteriorLabel}
              cabLabel={cabLabel}
              scopeLabel="FFT"
            />

            {/* Quick Action Stand Presets (all >= 44px touch targets) */}
            <div className="btn-row">
              <button
                type="button"
                id="btn-3d-crank"
                className={`btn btn-sm ${starterPhase !== 'none' ? 'btn-primary' : 'btn-secondary'}`}
                style={{ minHeight: 44 }}
                onClick={handleStarterCrankPreset}
              >
                {crankBtnLabel}
              </button>
              <button
                type="button"
                id="btn-3d-idle"
                className="btn btn-sm"
                style={{ minHeight: 44 }}
                onClick={handleIdlePreset}
              >
                {dict.studio3d.presetIdle}
              </button>
              <button
                type="button"
                id="btn-3d-blip"
                className="btn btn-sm btn-primary"
                style={{ minHeight: 44 }}
                onClick={handleTipInBlip}
              >
                {dict.studio3d.presetBlip}
              </button>
              <button
                type="button"
                id="btn-3d-brake"
                className={`btn btn-sm ${engineBrakeActive ? 'btn-danger' : 'btn-secondary'}`}
                style={{ minHeight: 44 }}
                onClick={handleEngineBrakePreset}
              >
                {dict.studio3d.presetBrake}
              </button>
            </div>

            <PrecisionSlider
              id="slider-3d-rpm"
              label={dict.studio3d.rpmLabel}
              value={rpm}
              min={starterPhase === 'cranking' ? 0 : activeEngine.idleRpm}
              max={activeEngine.redlineRpm}
              step={25}
              unit="rpm"
              onChange={handleManualRpmChange}
            />

            <PrecisionSlider
              id="slider-3d-throttle"
              label={dict.studio3d.throttleLabel}
              value={engineBrakeActive ? 0 : throttlePct}
              min={0}
              max={100}
              step={5}
              unit="%"
              onChange={handleManualThrottleChange}
            />
          </div>

          {/* Live Physics & Thermal Telemetry Strip */}
          <div className="panel">
            <div className="panel-header" style={{ marginBottom: 8 }}>
              <h2 className="panel-title">{dict.studio3d.liveTelemetryTitle}</h2>
              <span className="mono" style={{ fontSize: 11.5, color: 'var(--ink-secondary)' }}>
                {dict.dyno.instruments.oilPress}{' '}
                {formatPressure(thermalNodes.oilPressurePa, units.pressure, 1)}
              </span>
            </div>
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
                  {dict.common.metrics.bmep} {formatPressure(op.bmepPa, units.pressure, 1)}
                </span>
              </div>
              <div className="kpi-card">
                <span className="kpi-label">{dict.common.metrics.boost}</span>
                <span className="kpi-value" style={{ fontSize: 18 }}>
                  {formatPressure(op.boostGaugePa, units.pressure, 2)}
                </span>
                <span className="kpi-sub mono">
                  {dict.studio3d.thermalTurbo} {(op.compressor.turboSpeedRpm / 1000).toFixed(1)}k rpm
                </span>
              </div>
              <div className="kpi-card">
                <span className="kpi-label">{dict.common.metrics.peakPcp}</span>
                <span className="kpi-value" style={{ fontSize: 18 }}>
                  {formatPressure(op.peakCylinderPressurePa, units.pressure, 0)}
                </span>
                <span className="kpi-sub mono">
                  {dict.studio3d.thermalEgt} {formatTempC(op.exhaustTempK)}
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
              <span>{dict.studio3d.instantB10Label}:</span>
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
