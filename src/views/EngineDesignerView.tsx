import React, { Suspense, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { BsfcContourChart } from '../components/charts/BsfcContourChart';
import { CompressorMapChart } from '../components/charts/CompressorMapChart';
import {
  BsfcEfficiencyChart,
  DualCyclePVChart,
  EnergyBalanceCard,
  MepBreakdownChart,
  PowerTorqueChart,
  WiebeCycleChart,
} from '../components/charts/PerformanceCharts';
import { EngineCrossSectionCanvas } from '../components/EngineCrossSectionCanvas';
import { PrecisionSlider } from '../components/PrecisionSlider';
import type { Dict } from '../i18n';
import { FUEL_SPECS, LAYOUT_SPECS, PARAM_LIMITS } from '../sim/constants';
import { evaluateInstantDamageRates } from '../sim/durability/wearModel';
import { runWotSweep } from '../sim/dyno/dynamometer';
import type {
  AspirationType,
  BlockMaterialId,
  BsfcContourMap,
  CamProfileId,
  CoolingSystemId,
  DynoSweepResult,
  EngineConfig,
  EngineLayout,
  FuelType,
  HeadMaterialId,
  LimitCheck,
  LubricationSystemId,
  PistonMaterialId,
  WiebeCycleResult,
} from '../sim/types';
import { estimateSteadyThermalNodes } from '../sim/visual/visualModel';
import { SimAbortError, simClient } from '../sim/worker/simClient';
import {
  formatBsfc,
  formatHours,
  formatPowerDual,
  formatPowerPrimary,
  formatPressure,
  formatSignedPowerDelta,
  formatSignedPressureDelta,
  formatTempC,
  Units,
  type UnitPreferences,
} from '../utils/units';

const LazyEngineScene3D = React.lazy(
  () => import('../renderer/three/EngineScene3D'),
);

type DesignerParamTab = 'geometry' | 'valvetrain' | 'fuel' | 'induction';
type DesignerChartTab =
  | 'power'
  | 'bsfc'
  | 'bsfcContour'
  | 'compressor'
  | 'mep'
  | 'energy'
  | 'pv';

export interface EngineDesignerViewProps {
  lang?: 'sv' | 'en';
  dict: Dict;
  units: UnitPreferences;
  config: EngineConfig;
  sweep: DynoSweepResult;
  savedBaseline?: EngineConfig;
  hasUnsavedChanges: boolean;
  onChange: (next: EngineConfig) => void;
  onSave: () => void;
  onSaveAsCopy: () => void;
  onSendToDyno: () => void;
  onOpenEcu: () => void;
  onResetNew: () => void;
}

const ALL_LAYOUTS: EngineLayout[] = [
  'I6',
  'V8',
  'I5',
  'I4',
  'I3',
  'V6',
  'V10',
  'V12',
  'BOXER',
];

const MAX_HISTORY = 50;
const HISTORY_COALESCE_MS = 350;
const WORKER_DEBOUNCE_MS = 140;

const DESIGNER_UX_COPY = {
  sv: {
    undo: 'Ångra',
    redo: 'Gör om',
    pinBaseline: 'Lås baslinje',
    baselinePinned: 'Baslinje låst',
    savedBaselineLabel: 'Sparad baslinje',
    pinnedBaselineLabel: 'Låst baslinje',
    instantB10Prefix: 'B10',
    limitOfMax: 'av gräns',
    drillDownCue: 'Justera',
    drillTargets: {
      peak_cylinder_pressure: 'SOI / Tidpunkt',
      mean_piston_speed: 'Slaglängd',
      exhaust_temperature: 'Lambda λ',
      thermal_rejection: 'Kylsystem',
      conrod_inertia: 'Maxvarvtal',
      smoke_lambda: 'Min Lambda λ',
      turbo_limits: 'Turbostorlek',
      knock_margin: 'Tändtidpunkt',
    },
  },
  en: {
    undo: 'Undo',
    redo: 'Redo',
    pinBaseline: 'Pin Baseline',
    baselinePinned: 'Baseline Pinned',
    savedBaselineLabel: 'Saved Baseline',
    pinnedBaselineLabel: 'Pinned Baseline',
    instantB10Prefix: 'B10',
    limitOfMax: 'of limit',
    drillDownCue: 'Adjust',
    drillTargets: {
      peak_cylinder_pressure: 'SOI / Timing',
      mean_piston_speed: 'Stroke',
      exhaust_temperature: 'Lambda λ',
      thermal_rejection: 'Cooling Pack',
      conrod_inertia: 'Redline RPM',
      smoke_lambda: 'Min Lambda λ',
      turbo_limits: 'Turbo Size',
      knock_margin: 'Spark Timing',
    },
  },
} as const;

type DeltaTone = 'good' | 'warn' | 'bad' | 'neutral';

function getDeltaPillStyle(tone: DeltaTone): React.CSSProperties {
  if (tone === 'good') {
    return {
      display: 'inline-flex',
      alignItems: 'center',
      padding: '2px 7px',
      borderRadius: 5,
      fontSize: 11,
      fontWeight: 700,
      background: 'var(--accent-emerald-soft)',
      color: '#6ee7b7',
      border: '1px solid rgba(16, 185, 129, 0.34)',
      whiteSpace: 'nowrap',
    };
  }
  if (tone === 'bad') {
    return {
      display: 'inline-flex',
      alignItems: 'center',
      padding: '2px 7px',
      borderRadius: 5,
      fontSize: 11,
      fontWeight: 700,
      background: 'var(--accent-critical-soft)',
      color: '#fca5a5',
      border: '1px solid rgba(239, 68, 68, 0.4)',
      whiteSpace: 'nowrap',
    };
  }
  if (tone === 'warn') {
    return {
      display: 'inline-flex',
      alignItems: 'center',
      padding: '2px 7px',
      borderRadius: 5,
      fontSize: 11,
      fontWeight: 700,
      background: 'var(--accent-amber-soft)',
      color: '#fcd34d',
      border: '1px solid rgba(245, 158, 11, 0.36)',
      whiteSpace: 'nowrap',
    };
  }
  return {
    display: 'inline-flex',
    alignItems: 'center',
    padding: '2px 7px',
    borderRadius: 5,
    fontSize: 11,
    fontWeight: 700,
    background: 'var(--accent-cyan-soft)',
    color: '#7dd3fc',
    border: '1px solid rgba(56, 189, 248, 0.3)',
    whiteSpace: 'nowrap',
  };
}

function isTextEditingTarget(target: EventTarget | null): boolean {
  if (!(target instanceof HTMLElement)) return false;
  if (target.isContentEditable) return true;
  if (target.tagName === 'TEXTAREA') return true;
  if (target.tagName === 'INPUT') {
    const inputType = (target as HTMLInputElement).type.toLowerCase();
    return !['range', 'button', 'checkbox', 'radio', 'submit', 'reset'].includes(inputType);
  }
  return false;
}

function resolveLimitDrillTarget(
  limitId: LimitCheck['id'],
  aspiration: AspirationType,
): { tab: DesignerParamTab; controlId: string } {
  switch (limitId) {
    case 'peak_cylinder_pressure':
      return { tab: 'fuel', controlId: 'slider-soi' };
    case 'mean_piston_speed':
      return { tab: 'geometry', controlId: 'slider-stroke' };
    case 'exhaust_temperature':
      return { tab: 'fuel', controlId: 'slider-min-lambda' };
    case 'thermal_rejection':
      return { tab: 'induction', controlId: 'select-cooling' };
    case 'conrod_inertia':
      return { tab: 'geometry', controlId: 'slider-redline' };
    case 'smoke_lambda':
      return { tab: 'fuel', controlId: 'slider-min-lambda' };
    case 'turbo_limits':
      return {
        tab: 'induction',
        controlId: aspiration === 'naturally_aspirated' ? 'select-aspiration' : 'slider-turbo-size',
      };
    case 'knock_margin':
      return { tab: 'fuel', controlId: 'slider-soi' };
  }
}

export const EngineDesignerView: React.FC<EngineDesignerViewProps> = ({
  lang,
  dict,
  units,
  config,
  sweep,
  savedBaseline,
  hasUnsavedChanges,
  onChange,
  onSave,
  onSaveAsCopy,
  onSendToDyno,
  onOpenEcu,
  onResetNew,
}) => {
  const resolvedLang: 'sv' | 'en' =
    lang ?? (dict.designer.title === 'Engine Designer' ? 'en' : 'sv');
  const copy = DESIGNER_UX_COPY[resolvedLang];

  const [paramTab, setParamTab] = useState<DesignerParamTab>('geometry');
  const [chartTab, setChartTab] = useState<DesignerChartTab>('power');
  const [visualMode, setVisualMode] = useState<'2d' | '3d'>('2d');
  const [previewRpm, setPreviewRpm] = useState<number>(1200);
  const [bsfcMap, setBsfcMap] = useState<BsfcContourMap | null>(null);
  const [bsfcLoading, setBsfcLoading] = useState<boolean>(false);
  const [pvMode, setPvMode] = useState<'l1' | 'l3'>('l1');
  const [wiebePointMode, setWiebePointMode] = useState<'power' | 'torque'>('power');
  const [wiebeResult, setWiebeResult] = useState<WiebeCycleResult | null>(null);
  const [wiebeLoading, setWiebeLoading] = useState<boolean>(false);

  // Baseline snapshot (auto-captured per config.id or overridden via Pin Baseline / savedBaseline prop)
  const [initialSnapshot, setInitialSnapshot] = useState<{
    id: string;
    config: EngineConfig;
  }>(() => ({ id: config.id, config }));
  const [pinnedBaseline, setPinnedBaseline] = useState<EngineConfig | null>(null);

  // Undo / Redo history stacks with ~350 ms rapid-drag coalescing
  const [undoStack, setUndoStack] = useState<EngineConfig[]>([]);
  const [redoStack, setRedoStack] = useState<EngineConfig[]>([]);
  const lastEditRef = useRef<{ key: string; ts: number } | null>(null);
  const prevConfigIdRef = useRef<string>(config.id);

  // Limit drill-down focus + visual highlight state
  const [highlightedControlId, setHighlightedControlId] = useState<string | null>(null);
  const [focusRequest, setFocusRequest] = useState<{ controlId: string; seq: number } | null>(
    null,
  );
  const highlightTimerRef = useRef<number | null>(null);

  // Reset history & baseline snapshot cleanly when switching to a different engine ID
  useEffect(() => {
    if (prevConfigIdRef.current !== config.id) {
      prevConfigIdRef.current = config.id;
      setInitialSnapshot({ id: config.id, config });
      setPinnedBaseline(null);
      setUndoStack([]);
      setRedoStack([]);
      lastEditRef.current = null;
    }
  }, [config]);

  // Cancel any active designer worker slots & highlight timers on unmount
  useEffect(() => {
    return () => {
      simClient.cancelSlot('designer-bsfc');
      simClient.cancelSlot('designer-wiebe');
      if (highlightTimerRef.current !== null) {
        window.clearTimeout(highlightTimerRef.current);
      }
    };
  }, []);

  // Scroll & focus the corrective control after switching tab via Limit Drill-Down
  useEffect(() => {
    if (!focusRequest) return;
    const targetId = focusRequest.controlId;
    const rafId = window.requestAnimationFrame(() => {
      const el = document.getElementById(targetId);
      if (!el) return;
      const prefersReducedMotion =
        typeof window.matchMedia === 'function' &&
        window.matchMedia('(prefers-reduced-motion: reduce)').matches;
      el.scrollIntoView({
        behavior: prefersReducedMotion ? 'auto' : 'smooth',
        block: 'center',
      });
      el.focus({ preventScroll: true });
    });
    return () => window.cancelAnimationFrame(rafId);
  }, [paramTab, focusRequest]);

  const fuelSpec = FUEL_SPECS[config.fuelType] ?? FUEL_SPECS.diesel;
  const isSI = fuelSpec.cycleType === 'spark_ignition';
  const isH2 = config.fuelType === 'hydrogen';

  const applyConfigChange = useCallback(
    (next: EngineConfig, editKey: string, coalesce = true) => {
      const now = Date.now();
      const last = lastEditRef.current;
      const shouldCoalesce =
        coalesce &&
        last !== null &&
        last.key === editKey &&
        now - last.ts <= HISTORY_COALESCE_MS;

      if (!shouldCoalesce) {
        setUndoStack((prev) => [...prev.slice(-(MAX_HISTORY - 1)), config]);
      }
      setRedoStack([]);
      lastEditRef.current = coalesce ? { key: editKey, ts: now } : null;
      onChange(next);
    },
    [config, onChange],
  );

  const handleUndo = useCallback(() => {
    if (undoStack.length === 0) return;
    const previous = undoStack[undoStack.length - 1]!;
    setUndoStack((prev) => prev.slice(0, -1));
    setRedoStack((prev) => [...prev.slice(-(MAX_HISTORY - 1)), config]);
    lastEditRef.current = null;
    onChange(previous);
  }, [undoStack, config, onChange]);

  const handleRedo = useCallback(() => {
    if (redoStack.length === 0) return;
    const next = redoStack[redoStack.length - 1]!;
    setRedoStack((prev) => prev.slice(0, -1));
    setUndoStack((prev) => [...prev.slice(-(MAX_HISTORY - 1)), config]);
    lastEditRef.current = null;
    onChange(next);
  }, [redoStack, config, onChange]);

  // Global keyboard shortcuts for Undo (Ctrl/Cmd+Z) & Redo (Ctrl/Cmd+Y or Ctrl/Cmd+Shift+Z)
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (!(e.ctrlKey || e.metaKey) || e.altKey) return;
      if (isTextEditingTarget(e.target)) return;
      const key = e.key.toLowerCase();
      if (key === 'z' && !e.shiftKey) {
        if (undoStack.length > 0) {
          e.preventDefault();
          handleUndo();
        }
      } else if (key === 'y' || (key === 'z' && e.shiftKey)) {
        if (redoStack.length > 0) {
          e.preventDefault();
          handleRedo();
        }
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [undoStack.length, redoStack.length, handleUndo, handleRedo]);

  // Compute 2D BSFC contour map off-main-thread (debounced 140 ms + single-flight slot)
  useEffect(() => {
    if (chartTab !== 'bsfcContour') {
      simClient.cancelSlot('designer-bsfc');
      return;
    }
    let cancelled = false;
    setBsfcLoading(true);
    const timer = window.setTimeout(() => {
      simClient
        .generateBsfcMapAsync(config, undefined, undefined, undefined, {
          slot: 'designer-bsfc',
        })
        .then((m) => {
          if (!cancelled) {
            setBsfcMap(m);
            setBsfcLoading(false);
          }
        })
        .catch((err) => {
          if (cancelled || err instanceof SimAbortError) return;
          setBsfcLoading(false);
        });
    }, WORKER_DEBOUNCE_MS);
    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
  }, [chartTab, config]);

  // Compute opt-in Level 3 0D Wiebe cycle off-main-thread (debounced 140 ms + single-flight slot)
  useEffect(() => {
    if (chartTab !== 'pv' || pvMode !== 'l3') {
      simClient.cancelSlot('designer-wiebe');
      return;
    }
    let cancelled = false;
    const targetRpm =
      wiebePointMode === 'torque' ? sweep.peakTorque.rpm : sweep.peakPower.rpm;
    setWiebeLoading(true);
    const timer = window.setTimeout(() => {
      simClient
        .runWiebeCycleAsync(config, targetRpm, 1.0, undefined, undefined, {
          slot: 'designer-wiebe',
        })
        .then((res) => {
          if (!cancelled) {
            setWiebeResult(res);
            setWiebeLoading(false);
          }
        })
        .catch((err) => {
          if (cancelled || err instanceof SimAbortError) return;
          setWiebeLoading(false);
        });
    }, WORKER_DEBOUNCE_MS);
    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
  }, [chartTab, pvMode, wiebePointMode, config, sweep.peakPower.rpm, sweep.peakTorque.rpm]);

  const patch = (
    partial: Partial<EngineConfig>,
    editKey = 'patch',
    coalesce = true,
  ) => {
    applyConfigChange(
      {
        ...config,
        ...partial,
        updatedAt: Date.now(),
      },
      editKey,
      coalesce,
    );
  };

  const handleLayoutChange = (layout: EngineLayout) => {
    const spec = LAYOUT_SPECS[layout];
    patch(
      {
        layout,
        cylinders: spec.defaultCylinders,
        bankAngleDeg: spec.defaultBankAngleDeg,
      },
      'layout',
      false,
    );
  };

  const handleFuelChange = (nextFuel: FuelType) => {
    const nextSpec = FUEL_SPECS[nextFuel] ?? FUEL_SPECS.diesel;
    const nextIsSI = nextSpec.cycleType === 'spark_ignition';
    const wasSI = isSI;

    if (nextFuel === 'hydrogen') {
      // Ultra-lean heavy-duty H2-ICE LP-DI starting calibration
      patch(
        {
          fuelType: 'hydrogen',
          pilotFuelEnergyShare: 0,
          compressionRatio: 11.5,
          injectionPressurePa: 40e5, // 40 bar LP-DI (zero intake air displacement)
          injectionTimingDegBTDC: 10.0,
          minLambda: 2.25,
          targetBoostPa:
            config.aspiration === 'naturally_aspirated'
              ? 0
              : Math.min(Math.max(config.targetBoostPa, 2.0e5), 2.5e5),
          governedPeakPowerRpm: Math.min(Math.max(config.governedPeakPowerRpm, 1500), 2200),
          redlineRpm: Math.min(Math.max(config.redlineRpm, 2200), 2800),
        },
        'fuelType',
        false,
      );
    } else if (nextIsSI && !wasSI) {
      // Transition CI -> SI with physically sound starting calibration
      const defaultCr =
        nextFuel === 'cng' ? 12.4 : nextFuel === 'ethanol_e85' ? 11.2 : 9.8;
      patch(
        {
          fuelType: nextFuel,
          pilotFuelEnergyShare: 0,
          compressionRatio: defaultCr,
          injectionPressurePa: nextFuel === 'cng' ? 12e5 : 30e6,
          injectionTimingDegBTDC: nextSpec.nominalTimingDegBTDC - 2,
          minLambda: 0.92,
          targetBoostPa: Math.min(config.targetBoostPa, 1.1e5),
          governedPeakPowerRpm: Math.max(config.governedPeakPowerRpm, 2400),
          redlineRpm: Math.max(config.redlineRpm, 3200),
        },
        'fuelType',
        false,
      );
    } else if (!nextIsSI && wasSI) {
      // Transition SI -> CI (Diesel / HPDI LNG)
      patch(
        {
          fuelType: nextFuel,
          pilotFuelEnergyShare: nextFuel === 'lng_dual_fuel' ? 0.08 : 0,
          compressionRatio: 17.8,
          injectionPressurePa: 200e6,
          injectionTimingDegBTDC: 6.0,
          minLambda: 1.32,
          targetBoostPa:
            config.aspiration === 'naturally_aspirated'
              ? 0
              : Math.max(config.targetBoostPa, 2.2e5),
          governedPeakPowerRpm: Math.min(config.governedPeakPowerRpm, 1800),
          redlineRpm: Math.min(config.redlineRpm, 2300),
        },
        'fuelType',
        false,
      );
    } else {
      // Same combustion family switch (e.g., Gasoline -> E85 -> CNG, H2 -> CNG, or Diesel -> LNG)
      const clampedCr = Math.min(
        nextSpec.crBounds.max,
        Math.max(nextSpec.crBounds.min, config.compressionRatio),
      );
      patch(
        {
          fuelType: nextFuel,
          pilotFuelEnergyShare: nextFuel === 'lng_dual_fuel' ? 0.08 : 0,
          compressionRatio: clampedCr,
          minLambda:
            config.fuelType === 'hydrogen' && nextIsSI ? 0.94 : config.minLambda,
        },
        'fuelType',
        false,
      );
    }
  };

  const handleStrokeChangeMm = (strokeMm: number) => {
    const strokeM = Units.mmToM(strokeMm);
    const minRod = strokeM * PARAM_LIMITS.minRodToStrokeRatio;
    const maxRod = strokeM * PARAM_LIMITS.maxRodToStrokeRatio;
    const clampedRod = Math.min(maxRod, Math.max(minRod, config.conRodLengthM));
    patch({ strokeM, conRodLengthM: clampedRod }, 'strokeM');
  };

  const handlePinBaseline = () => {
    setPinnedBaseline({ ...config });
  };

  const handleLimitDrillDown = (limitId: LimitCheck['id']) => {
    const target = resolveLimitDrillTarget(limitId, config.aspiration);
    setParamTab(target.tab);
    setHighlightedControlId(target.controlId);
    setFocusRequest((prev) => ({
      controlId: target.controlId,
      seq: (prev?.seq ?? 0) + 1,
    }));
    if (highlightTimerRef.current !== null) {
      window.clearTimeout(highlightTimerRef.current);
    }
    highlightTimerRef.current = window.setTimeout(() => {
      setHighlightedControlId(null);
      highlightTimerRef.current = null;
    }, 2200);
  };

  const highlightWrapperStyle = (controlId: string): React.CSSProperties | undefined =>
    highlightedControlId === controlId
      ? {
          borderRadius: 'var(--radius-sm)',
          boxShadow: '0 0 0 2px var(--accent-amber), 0 0 18px rgba(245, 158, 11, 0.25)',
          transition: 'box-shadow var(--transition-fast)',
        }
      : undefined;

  // Baseline comparison sweep (recomputed only when baseline changes, never on slider drags)
  const effectiveSnapshot =
    initialSnapshot.id === config.id ? initialSnapshot.config : config;
  const baselineConfig: EngineConfig =
    pinnedBaseline ??
    (savedBaseline && savedBaseline.id === config.id ? savedBaseline : effectiveSnapshot);

  const baselineSweep = useMemo<DynoSweepResult>(
    () => runWotSweep(baselineConfig),
    [baselineConfig],
  );

  // Pick worst utilization per limit across full WOT sweep for honest engineering status
  const worstLimits = useMemo(() => {
    const map = new Map<string, (typeof sweep.points)[number]['limits'][number]>();
    for (const pt of sweep.points) {
      for (const lim of pt.limits) {
        const prev = map.get(lim.id);
        if (!prev || lim.utilizationRatio > prev.utilizationRatio) {
          map.set(lim.id, lim);
        }
      }
    }
    return Array.from(map.values());
  }, [sweep]);

  const peakPowerPoint = useMemo(() => {
    return (
      sweep.points.find((p) => p.rpm === sweep.peakPower.rpm) ??
      sweep.points[Math.floor(sweep.points.length / 2)]!
    );
  }, [sweep]);

  const previewOperatingPoint = useMemo(() => {
    if (sweep.points.length === 0) return undefined;
    let best = sweep.points[0]!;
    let bestDiff = Math.abs(best.rpm - previewRpm);
    for (let i = 1; i < sweep.points.length; i++) {
      const pt = sweep.points[i]!;
      const diff = Math.abs(pt.rpm - previewRpm);
      if (diff < bestDiff) {
        best = pt;
        bestDiff = diff;
      }
    }
    return best;
  }, [sweep.points, previewRpm]);

  // Instantaneous rated-point B10 life indicator for the Limits panel header
  const ratedInstantDamage = useMemo(() => {
    const thermal = estimateSteadyThermalNodes(peakPowerPoint);
    return evaluateInstantDamageRates(config, sweep.geometry, peakPowerPoint, thermal);
  }, [config, sweep.geometry, peakPowerPoint]);

  const pcpLimitCheck = worstLimits.find((l) => l.id === 'peak_cylinder_pressure');

  // Before-vs-After live deltas comparing current design to baseline
  const deltaPowerW = sweep.peakPower.powerW - baselineSweep.peakPower.powerW;
  const deltaTorqueNm = sweep.peakTorque.torqueNm - baselineSweep.peakTorque.torqueNm;
  const curBsfcGkWh = Units.bsfcKgPerJToGkWh(sweep.bestBsfc.bsfcKgPerJ) ?? 0;
  const baseBsfcGkWh = Units.bsfcKgPerJToGkWh(baselineSweep.bestBsfc.bsfcKgPerJ) ?? 0;
  const deltaBsfcGkWh = curBsfcGkWh - baseBsfcGkWh;
  const deltaPcpPa =
    sweep.maxPeakCylinderPressurePa - baselineSweep.maxPeakCylinderPressurePa;
  const deltaDispL = Units.m3ToLiters(
    sweep.geometry.totalDisplacementM3 - baselineSweep.geometry.totalDisplacementM3,
  );
  const deltaMassKg =
    sweep.geometry.estimatedDryMassKg - baselineSweep.geometry.estimatedDryMassKg;
  const deltaCostEur =
    sweep.geometry.estimatedCostEur - baselineSweep.geometry.estimatedCostEur;

  const hasBaselineDiff =
    Math.abs(deltaPowerW) >= 100 ||
    Math.abs(deltaTorqueNm) >= 1 ||
    Math.abs(deltaBsfcGkWh) >= 0.05 ||
    Math.abs(deltaPcpPa) >= 0.5e5 ||
    Math.abs(deltaDispL) >= 0.005 ||
    Math.abs(deltaMassKg) >= 0.5 ||
    Math.abs(deltaCostEur) >= 5;

  const chartBaselineSweep = useMemo<DynoSweepResult | null>(() => {
    if (!hasBaselineDiff) return null;
    return {
      ...baselineSweep,
      engineName: pinnedBaseline ? copy.pinnedBaselineLabel : copy.savedBaselineLabel,
    };
  }, [
    hasBaselineDiff,
    baselineSweep,
    pinnedBaseline,
    copy.pinnedBaselineLabel,
    copy.savedBaselineLabel,
  ]);

  const statusBadgeClass =
    sweep.overallStatus === 'critical'
      ? 'badge-critical'
      : sweep.overallStatus === 'warning'
        ? 'badge-warning'
        : 'badge-ok';

  const statusText =
    sweep.overallStatus === 'critical'
      ? dict.designer.statusCritical
      : sweep.overallStatus === 'warning'
        ? dict.designer.statusWarning
        : dict.designer.statusOk;

  const b10Hours = ratedInstantDamage.instantB10LifeHours;
  const b10PillClass =
    b10Hours === null || b10Hours >= 10_000
      ? 'pill pill-ok'
      : b10Hours >= 3_000
        ? 'pill pill-warning'
        : 'pill pill-critical';

  const minRodMm = Math.ceil(Units.mToMm(config.strokeM * PARAM_LIMITS.minRodToStrokeRatio));
  const maxRodMm = Math.floor(Units.mToMm(config.strokeM * PARAM_LIMITS.maxRodToStrokeRatio));

  const isMpa = units.pressure === 'MPa';
  const railPressDisplay = isMpa
    ? Units.paToMPa(config.injectionPressurePa)
    : Units.paToBar(config.injectionPressurePa);
  const railPressMin = isMpa ? (isH2 ? 0.3 : isSI ? 0.5 : 80) : isH2 ? 3 : isSI ? 5 : 800;
  const railPressMax = isMpa ? (isH2 ? 6.0 : isSI ? 40 : 300) : isH2 ? 60 : isSI ? 400 : 3000;
  const railPressStep = isMpa ? (isH2 ? 0.1 : isSI ? 1 : 5) : isH2 ? 1 : isSI ? 10 : 50;
  const railPressDecimals = isMpa ? (isH2 || isSI ? 1 : 0) : 0;

  const boostDisplay = isMpa
    ? Units.paToMPa(config.targetBoostPa)
    : Units.paToBar(config.targetBoostPa);

  const clampedPreviewRpm = Math.min(config.redlineRpm, Math.max(config.idleRpm, previewRpm));

  return (
    <div>
      <div className="page-header">
        <div>
          <h1 className="page-title">{dict.designer.title}</h1>
          <p className="page-subtitle">
            {config.layout} · {Units.m3ToLiters(sweep.geometry.totalDisplacementM3).toFixed(2)} L ·{' '}
            {dict.designer.fuels[config.fuelType]} · {dict.common.metrics.firingOrder}:{' '}
            <span className="mono">{sweep.geometry.firingOrder.join('-')}</span>
          </p>
        </div>

        <div className="btn-row">
          <button
            type="button"
            id="btn-designer-undo"
            className="btn btn-sm"
            disabled={undoStack.length === 0}
            onClick={handleUndo}
            aria-label={copy.undo}
          >
            ↶ {copy.undo}
          </button>
          <button
            type="button"
            id="btn-designer-redo"
            className="btn btn-sm"
            disabled={redoStack.length === 0}
            onClick={handleRedo}
            aria-label={copy.redo}
          >
            ↷ {copy.redo}
          </button>
          <button
            type="button"
            id="btn-designer-pin-baseline"
            className={`btn btn-sm ${pinnedBaseline && !hasBaselineDiff ? 'btn-secondary' : ''}`}
            onClick={handlePinBaseline}
          >
            {pinnedBaseline && !hasBaselineDiff ? `✓ ${copy.baselinePinned}` : `◎ ${copy.pinBaseline}`}
          </button>
          <button
            type="button"
            id="btn-designer-new"
            className="btn"
            onClick={onResetNew}
          >
            {dict.designer.resetPreset}
          </button>
          <button
            type="button"
            id="btn-designer-save"
            className="btn btn-primary"
            onClick={onSave}
          >
            {dict.designer.saveEngine}
            {hasUnsavedChanges ? ' *' : ''}
          </button>
          <button
            type="button"
            id="btn-designer-copy"
            className="btn"
            onClick={onSaveAsCopy}
          >
            {dict.designer.saveAsCopy}
          </button>
          <button
            type="button"
            id="btn-designer-ecu"
            className="btn"
            onClick={onOpenEcu}
          >
            {dict.designer.openEcu}
          </button>
          <button
            type="button"
            id="btn-designer-dyno"
            className="btn btn-secondary"
            onClick={onSendToDyno}
          >
            {dict.designer.sendToDyno}
          </button>
        </div>
      </div>

      <div className="designer-grid">
        {/* LEFT COLUMN: Engineering Parameters */}
        <div className="panel" style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
          <div className="field-group" style={{ marginBottom: 0 }}>
            <input
              id="input-engine-name"
              type="text"
              className="text-input"
              value={config.name}
              placeholder={dict.designer.engineNamePlaceholder}
              onChange={(e) => patch({ name: e.target.value }, 'name')}
              aria-label="Engine Name"
            />
          </div>

          <div className="segmented" role="tablist" aria-label="Parameter Categories">
            {(
              [
                ['geometry', dict.designer.tabs.geometry],
                ['valvetrain', dict.designer.tabs.valvetrain],
                ['fuel', dict.designer.tabs.fuel],
                ['induction', dict.designer.tabs.induction],
              ] as const
            ).map(([tabId, label]) => (
              <button
                key={tabId}
                type="button"
                role="tab"
                id={`tab-param-${tabId}`}
                aria-selected={paramTab === tabId}
                className={`segmented-btn ${paramTab === tabId ? 'active' : ''}`}
                onClick={() => setParamTab(tabId)}
              >
                {label}
              </button>
            ))}
          </div>

          {paramTab === 'geometry' && (
            <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
              <div className="field-group" style={{ marginBottom: 0 }}>
                <span className="field-label">
                  <span>{dict.designer.fields.layout}</span>
                  <span className="mono" style={{ color: 'var(--accent-amber)' }}>
                    {config.cylinders} cyl · {config.bankAngleDeg}°
                  </span>
                </span>
                <div style={{ display: 'grid', gridTemplateColumns: 'repeat(3, 1fr)', gap: 6 }}>
                  {ALL_LAYOUTS.map((lay) => {
                    const isPrimary = LAYOUT_SPECS[lay].heavyDutyPrimary;
                    return (
                      <button
                        key={lay}
                        type="button"
                        id={`btn-layout-${lay}`}
                        className={`btn btn-sm ${config.layout === lay ? 'btn-primary' : ''}`}
                        onClick={() => handleLayoutChange(lay)}
                      >
                        {lay}
                        {isPrimary ? ' ★' : ''}
                      </button>
                    );
                  })}
                </div>
                <p className="field-hint">{dict.designer.fields.layoutHint}</p>
              </div>

              <div style={highlightWrapperStyle('slider-bore')}>
                <PrecisionSlider
                  id="slider-bore"
                  label={dict.designer.fields.bore}
                  value={Units.mToMm(config.boreM)}
                  min={70}
                  max={175}
                  step={1}
                  unit="mm"
                  onChange={(v) => patch({ boreM: Units.mmToM(v) }, 'boreM')}
                />
              </div>

              <div style={highlightWrapperStyle('slider-stroke')}>
                <PrecisionSlider
                  id="slider-stroke"
                  label={dict.designer.fields.stroke}
                  value={Units.mToMm(config.strokeM)}
                  min={70}
                  max={195}
                  step={1}
                  unit="mm"
                  onChange={handleStrokeChangeMm}
                />
              </div>

              <div style={highlightWrapperStyle('slider-conrod')}>
                <PrecisionSlider
                  id="slider-conrod"
                  label={dict.designer.fields.conRod}
                  value={Units.mToMm(config.conRodLengthM)}
                  min={minRodMm}
                  max={maxRodMm}
                  step={2}
                  unit="mm"
                  hint={`L/S = ${sweep.geometry.rodToStrokeRatio.toFixed(2)} · λ = ${sweep.geometry.rodRatioLambda.toFixed(3)}`}
                  onChange={(v) => patch({ conRodLengthM: Units.mmToM(v) }, 'conRodLengthM')}
                />
              </div>

              <div style={highlightWrapperStyle('slider-cr')}>
                <PrecisionSlider
                  id="slider-cr"
                  label={dict.designer.fields.compressionRatio}
                  value={config.compressionRatio}
                  min={fuelSpec.crBounds.min}
                  max={fuelSpec.crBounds.max}
                  step={0.1}
                  decimals={1}
                  unit=":1"
                  onChange={(v) => patch({ compressionRatio: v }, 'compressionRatio')}
                />
              </div>

              <div style={highlightWrapperStyle('slider-rated-rpm')}>
                <PrecisionSlider
                  id="slider-rated-rpm"
                  label={dict.designer.fields.governedPowerRpm}
                  value={config.governedPeakPowerRpm}
                  min={1200}
                  max={Math.max(1300, config.redlineRpm - 150)}
                  step={25}
                  unit="rpm"
                  onChange={(v) => patch({ governedPeakPowerRpm: v }, 'governedPeakPowerRpm')}
                />
              </div>

              <div style={highlightWrapperStyle('slider-redline')}>
                <PrecisionSlider
                  id="slider-redline"
                  label={dict.designer.fields.redlineRpm}
                  value={config.redlineRpm}
                  min={1600}
                  max={isSI ? 7200 : 3400}
                  step={50}
                  unit="rpm"
                  onChange={(v) =>
                    patch(
                      {
                        redlineRpm: v,
                        governedPeakPowerRpm: Math.min(config.governedPeakPowerRpm, v - 150),
                      },
                      'redlineRpm',
                    )
                  }
                />
              </div>
            </div>
          )}

          {paramTab === 'valvetrain' && (
            <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
              <div className="field-group" style={{ marginBottom: 0 }}>
                <label htmlFor="select-block-mat" className="field-label">
                  {dict.designer.fields.blockMaterial}
                </label>
                <select
                  id="select-block-mat"
                  className="select-input"
                  value={config.blockMaterial}
                  onChange={(e) =>
                    patch({ blockMaterial: e.target.value as BlockMaterialId }, 'blockMaterial', false)
                  }
                >
                  <option value="cast_iron">{dict.designer.materials.cast_iron}</option>
                  <option value="cgi">{dict.designer.materials.cgi}</option>
                  <option value="aluminum">{dict.designer.materials.aluminum}</option>
                </select>
              </div>

              <div className="field-group" style={{ marginBottom: 0 }}>
                <label htmlFor="select-head-mat" className="field-label">
                  {dict.designer.fields.headMaterial}
                </label>
                <select
                  id="select-head-mat"
                  className="select-input"
                  value={config.headMaterial}
                  onChange={(e) =>
                    patch({ headMaterial: e.target.value as HeadMaterialId }, 'headMaterial', false)
                  }
                >
                  <option value="cast_iron">{dict.designer.materials.cast_iron}</option>
                  <option value="cgi">{dict.designer.materials.cgi}</option>
                  <option value="aluminum">{dict.designer.materials.aluminum}</option>
                </select>
              </div>

              <div className="field-group" style={{ marginBottom: 0 }}>
                <label htmlFor="select-piston-mat" className="field-label">
                  {dict.designer.fields.pistonMaterial}
                </label>
                <select
                  id="select-piston-mat"
                  className="select-input"
                  value={config.pistonMaterial}
                  onChange={(e) =>
                    patch(
                      { pistonMaterial: e.target.value as PistonMaterialId },
                      'pistonMaterial',
                      false,
                    )
                  }
                >
                  <option value="forged_steel">{dict.designer.materials.forged_steel}</option>
                  <option value="forged_aluminum">{dict.designer.materials.forged_aluminum}</option>
                </select>
              </div>

              <div className="field-group" style={{ marginBottom: 0 }}>
                <span className="field-label">{dict.designer.fields.valvesPerCyl}</span>
                <div className="segmented">
                  {([2, 4] as const).map((v) => (
                    <button
                      key={v}
                      type="button"
                      className={`segmented-btn ${config.valvesPerCylinder === v ? 'active' : ''}`}
                      onClick={() => patch({ valvesPerCylinder: v }, 'valvesPerCylinder', false)}
                    >
                      {v} V / cyl
                    </button>
                  ))}
                </div>
              </div>

              <div className="field-group" style={{ marginBottom: 0 }}>
                <label htmlFor="select-cam" className="field-label">
                  {dict.designer.fields.camProfile}
                </label>
                <select
                  id="select-cam"
                  className="select-input"
                  value={config.camProfile}
                  onChange={(e) =>
                    patch({ camProfile: e.target.value as CamProfileId }, 'camProfile', false)
                  }
                >
                  <option value="economy">{dict.designer.cams.economy}</option>
                  <option value="balanced">{dict.designer.cams.balanced}</option>
                  <option value="high_output">{dict.designer.cams.high_output}</option>
                </select>
              </div>
            </div>
          )}

          {paramTab === 'fuel' && (
            <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
              <div className="field-group" style={{ marginBottom: 0 }}>
                <label htmlFor="select-fuel" className="field-label">
                  {dict.designer.fields.fuelType}
                </label>
                <select
                  id="select-fuel"
                  className="select-input"
                  value={config.fuelType}
                  onChange={(e) => handleFuelChange(e.target.value as FuelType)}
                >
                  <option value="diesel">{dict.designer.fuels.diesel}</option>
                  <option value="lng_dual_fuel">{dict.designer.fuels.lng_dual_fuel}</option>
                  <option value="gasoline">{dict.designer.fuels.gasoline}</option>
                  <option value="ethanol_e85">{dict.designer.fuels.ethanol_e85}</option>
                  <option value="cng">{dict.designer.fuels.cng}</option>
                  <option value="hydrogen">{dict.designer.fuels.hydrogen}</option>
                </select>
                <p className="field-hint mono">
                  LHV {(fuelSpec.lhvJKg / 1e6).toFixed(1)} MJ/kg · AFR {fuelSpec.stoichAfr.toFixed(1)}:1
                  {fuelSpec.octaneRon ? ` · ${fuelSpec.octaneRon} RON` : ''}
                </p>
              </div>

              {config.fuelType === 'lng_dual_fuel' && (
                <PrecisionSlider
                  id="slider-pilot-share"
                  label={dict.designer.fields.pilotShare}
                  value={config.pilotFuelEnergyShare * 100}
                  min={4}
                  max={25}
                  step={1}
                  unit="%"
                  onChange={(v) => patch({ pilotFuelEnergyShare: v / 100 }, 'pilotFuelEnergyShare')}
                />
              )}

              {isH2 && (
                <div className="field-group" style={{ marginBottom: 0 }}>
                  <div className="segmented" role="group" aria-label="H2 Injection Mode">
                    <button
                      type="button"
                      id="btn-h2-pfi"
                      className={`segmented-btn ${config.injectionPressurePa < 20e5 ? 'active' : ''}`}
                      onClick={() => patch({ injectionPressurePa: 6e5 }, 'h2Mode', false)}
                    >
                      {isMpa
                        ? `PFI ${formatPressure(6e5, units.pressure, 1)}`
                        : dict.wiebe.h2Injection.pfiPreset}
                    </button>
                    <button
                      type="button"
                      id="btn-h2-di"
                      className={`segmented-btn ${config.injectionPressurePa >= 20e5 ? 'active' : ''}`}
                      onClick={() => patch({ injectionPressurePa: 40e5 }, 'h2Mode', false)}
                    >
                      {isMpa
                        ? `DI ${formatPressure(40e5, units.pressure, 1)}`
                        : dict.wiebe.h2Injection.diPreset}
                    </button>
                  </div>
                  <p className="field-hint">
                    {config.injectionPressurePa >= 20e5
                      ? dict.wiebe.h2Injection.modeDi
                      : dict.wiebe.h2Injection.modePfi}
                  </p>
                </div>
              )}

              <div style={highlightWrapperStyle('slider-rail-press')}>
                <PrecisionSlider
                  id="slider-rail-press"
                  label={dict.designer.fields.injectionPressure}
                  value={railPressDisplay}
                  min={railPressMin}
                  max={railPressMax}
                  step={railPressStep}
                  decimals={railPressDecimals}
                  unit={units.pressure}
                  onChange={(v) =>
                    patch(
                      {
                        injectionPressurePa: isMpa ? Units.mpaToPa(v) : Units.barToPa(v),
                      },
                      'injectionPressurePa',
                    )
                  }
                />
              </div>

              <div style={highlightWrapperStyle('slider-soi')}>
                <PrecisionSlider
                  id="slider-soi"
                  label={
                    isSI
                      ? dict.designer.fields.sparkTiming
                      : dict.designer.fields.injectionTiming
                  }
                  value={config.injectionTimingDegBTDC}
                  min={0}
                  max={isSI ? 36 : 14}
                  step={0.5}
                  decimals={1}
                  unit="° BTDC"
                  onChange={(v) =>
                    patch({ injectionTimingDegBTDC: v }, 'injectionTimingDegBTDC')
                  }
                />
              </div>

              {!isSI && (
                <div style={highlightWrapperStyle('slider-max-fuel')}>
                  <PrecisionSlider
                    id="slider-max-fuel"
                    label={dict.designer.fields.maxFuelPerCycle}
                    value={Units.kgToMg(config.maxFuelPerCycleKg)}
                    min={60}
                    max={480}
                    step={4}
                    unit="mg"
                    onChange={(v) =>
                      patch({ maxFuelPerCycleKg: Units.mgToKg(v) }, 'maxFuelPerCycleKg')
                    }
                  />
                </div>
              )}

              <div style={highlightWrapperStyle('slider-min-lambda')}>
                <PrecisionSlider
                  id="slider-min-lambda"
                  label={
                    isSI
                      ? dict.designer.fields.targetLambda
                      : dict.designer.fields.minLambda
                  }
                  value={config.minLambda}
                  min={isH2 ? 1.3 : isSI ? 0.78 : 1.12}
                  max={isH2 ? 3.8 : isSI ? 1.25 : 1.75}
                  step={isH2 ? 0.05 : 0.02}
                  decimals={2}
                  unit="λ"
                  onChange={(v) => patch({ minLambda: v }, 'minLambda')}
                />
              </div>
            </div>
          )}

          {paramTab === 'induction' && (
            <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
              <div
                className="field-group"
                style={{ marginBottom: 0, ...highlightWrapperStyle('select-aspiration') }}
              >
                <label htmlFor="select-aspiration" className="field-label">
                  {dict.designer.fields.aspiration}
                </label>
                <select
                  id="select-aspiration"
                  className="select-input"
                  value={config.aspiration}
                  onChange={(e) => {
                    const asp = e.target.value as AspirationType;
                    patch(
                      {
                        aspiration: asp,
                        targetBoostPa:
                          asp === 'naturally_aspirated'
                            ? 0
                            : Math.max(isSI ? 0.8e5 : 1.5e5, config.targetBoostPa),
                        intercoolerEfficiency:
                          asp === 'naturally_aspirated'
                            ? 0
                            : Math.max(0.75, config.intercoolerEfficiency),
                      },
                      'aspiration',
                      false,
                    );
                  }}
                >
                  <option value="naturally_aspirated">
                    {dict.designer.aspirations.naturally_aspirated}
                  </option>
                  <option value="single_turbo">{dict.designer.aspirations.single_turbo}</option>
                  <option value="twin_turbo">{dict.designer.aspirations.twin_turbo}</option>
                  <option value="sequential_turbo">
                    {dict.designer.aspirations.sequential_turbo}
                  </option>
                  <option value="vgt_turbo">{dict.designer.aspirations.vgt_turbo}</option>
                  <option value="compound_turbo">
                    {dict.designer.aspirations.compound_turbo}
                  </option>
                </select>
              </div>

              {config.aspiration !== 'naturally_aspirated' && (
                <>
                  <div style={highlightWrapperStyle('slider-turbo-size')}>
                    <PrecisionSlider
                      id="slider-turbo-size"
                      label={dict.designer.fields.turboSize}
                      value={config.turboSizeFactor ?? 1.0}
                      min={0.65}
                      max={1.55}
                      step={0.05}
                      decimals={2}
                      unit="×"
                      onChange={(v) => patch({ turboSizeFactor: v }, 'turboSizeFactor')}
                    />
                  </div>

                  <div style={highlightWrapperStyle('slider-boost')}>
                    <PrecisionSlider
                      id="slider-boost"
                      label={dict.designer.fields.targetBoost}
                      value={boostDisplay}
                      min={isMpa ? 0.02 : 0.2}
                      max={isMpa ? 0.32 : 3.2}
                      step={isMpa ? 0.005 : 0.05}
                      decimals={isMpa ? 3 : 2}
                      unit={units.pressure}
                      onChange={(v) =>
                        patch(
                          { targetBoostPa: isMpa ? Units.mpaToPa(v) : Units.barToPa(v) },
                          'targetBoostPa',
                        )
                      }
                    />
                  </div>

                  <div style={highlightWrapperStyle('slider-intercooler')}>
                    <PrecisionSlider
                      id="slider-intercooler"
                      label={dict.designer.fields.intercoolerEff}
                      value={config.intercoolerEfficiency * 100}
                      min={0}
                      max={90}
                      step={2}
                      unit="%"
                      onChange={(v) =>
                        patch({ intercoolerEfficiency: v / 100 }, 'intercoolerEfficiency')
                      }
                    />
                  </div>
                </>
              )}

              <PrecisionSlider
                id="slider-exhaust-rest"
                label={dict.designer.fields.exhaustRestriction}
                value={config.exhaustRestrictionFactor}
                min={0.75}
                max={1.4}
                step={0.05}
                decimals={2}
                unit="×"
                onChange={(v) =>
                  patch({ exhaustRestrictionFactor: v }, 'exhaustRestrictionFactor')
                }
              />

              <div
                className="field-group"
                style={{ marginBottom: 0, ...highlightWrapperStyle('select-cooling') }}
              >
                <label htmlFor="select-cooling" className="field-label">
                  {dict.designer.fields.coolingSystem}
                </label>
                <select
                  id="select-cooling"
                  className="select-input"
                  value={config.coolingSystem}
                  onChange={(e) =>
                    patch(
                      { coolingSystem: e.target.value as CoolingSystemId },
                      'coolingSystem',
                      false,
                    )
                  }
                >
                  <option value="standard">{dict.designer.cooling.standard}</option>
                  <option value="heavy_duty">{dict.designer.cooling.heavy_duty}</option>
                  <option value="arctic_hd">{dict.designer.cooling.arctic_hd}</option>
                </select>
              </div>

              <div className="field-group" style={{ marginBottom: 0 }}>
                <label htmlFor="select-lube" className="field-label">
                  {dict.designer.fields.lubricationSystem}
                </label>
                <select
                  id="select-lube"
                  className="select-input"
                  value={config.lubricationSystem}
                  onChange={(e) =>
                    patch(
                      { lubricationSystem: e.target.value as LubricationSystemId },
                      'lubricationSystem',
                      false,
                    )
                  }
                >
                  <option value="standard">{dict.designer.lube.standard}</option>
                  <option value="high_pressure_hd">{dict.designer.lube.high_pressure_hd}</option>
                  <option value="variable_displacement">
                    {dict.designer.lube.variable_displacement}
                  </option>
                </select>
              </div>
            </div>
          )}
        </div>

        {/* RIGHT COLUMN: Live KPIs + Deltas, CAD, Charts & Interactive Limit Drill-Down */}
        <div style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
          {/* 4 Main Performance KPI Cards with Live Before-vs-After Delta Pills */}
          <div className="kpi-strip">
            <div className="kpi-card">
              <div
                style={{
                  display: 'flex',
                  flexWrap: 'wrap',
                  justifyContent: 'space-between',
                  alignItems: 'center',
                  columnGap: 6,
                  rowGap: 4,
                }}
              >
                <span className="kpi-label">{dict.common.metrics.power}</span>
                {Math.abs(deltaPowerW) >= 100 && (
                  <span
                    className="mono"
                    data-testid="kpi-delta-power"
                    style={getDeltaPillStyle(
                      deltaPowerW > 0
                        ? 'good'
                        : deltaPowerW < -baselineSweep.peakPower.powerW * 0.05
                          ? 'bad'
                          : 'warn',
                    )}
                  >
                    {formatSignedPowerDelta(deltaPowerW, units.power, 0)}
                  </span>
                )}
              </div>
              <span
                className="kpi-value"
                style={{ color: 'var(--accent-cyan)' }}
                data-testid="kpi-peak-power"
              >
                {formatPowerPrimary(sweep.peakPower.powerW, units.power)}
              </span>
              <span className="kpi-sub">
                {formatPowerDual(sweep.peakPower.powerW, units.power)} @ {sweep.peakPower.rpm} rpm
              </span>
            </div>

            <div className="kpi-card">
              <div
                style={{
                  display: 'flex',
                  flexWrap: 'wrap',
                  justifyContent: 'space-between',
                  alignItems: 'center',
                  columnGap: 6,
                  rowGap: 4,
                }}
              >
                <span className="kpi-label">{dict.common.metrics.torque}</span>
                {Math.abs(deltaTorqueNm) >= 1 && (
                  <span
                    className="mono"
                    data-testid="kpi-delta-torque"
                    style={getDeltaPillStyle(
                      deltaTorqueNm > 0
                        ? 'good'
                        : deltaTorqueNm < -baselineSweep.peakTorque.torqueNm * 0.05
                          ? 'bad'
                          : 'warn',
                    )}
                  >
                    {deltaTorqueNm > 0 ? '+' : ''}
                    {Math.round(deltaTorqueNm)} Nm
                  </span>
                )}
              </div>
              <span
                className="kpi-value"
                style={{ color: 'var(--accent-amber)' }}
                data-testid="kpi-peak-torque"
              >
                {sweep.peakTorque.torqueNm.toFixed(0)} Nm
              </span>
              <span className="kpi-sub">
                @ {sweep.peakTorque.rpm} rpm · BMEP{' '}
                {formatPressure(sweep.peakTorque.bmepPa, units.pressure)}
              </span>
            </div>

            <div className="kpi-card">
              <div
                style={{
                  display: 'flex',
                  flexWrap: 'wrap',
                  justifyContent: 'space-between',
                  alignItems: 'center',
                  columnGap: 6,
                  rowGap: 4,
                }}
              >
                <span className="kpi-label">{dict.common.metrics.bsfc}</span>
                {Math.abs(deltaBsfcGkWh) >= 0.05 && (
                  <span
                    className="mono"
                    data-testid="kpi-delta-bsfc"
                    style={getDeltaPillStyle(
                      deltaBsfcGkWh < 0 ? 'good' : deltaBsfcGkWh > 5 ? 'bad' : 'warn',
                    )}
                  >
                    {deltaBsfcGkWh > 0 ? '+' : ''}
                    {deltaBsfcGkWh.toFixed(1)} g/kWh
                  </span>
                )}
              </div>
              <span
                className="kpi-value"
                style={{ color: 'var(--accent-emerald)' }}
                data-testid="kpi-best-bsfc"
              >
                {formatBsfc(sweep.bestBsfc.bsfcKgPerJ)}
              </span>
              <span className="kpi-sub">
                BTE {(sweep.bestBsfc.brakeThermalEfficiency * 100).toFixed(1)} % @{' '}
                {sweep.bestBsfc.rpm} rpm
              </span>
            </div>

            <div className="kpi-card">
              <div
                style={{
                  display: 'flex',
                  flexWrap: 'wrap',
                  justifyContent: 'space-between',
                  alignItems: 'center',
                  columnGap: 6,
                  rowGap: 4,
                }}
              >
                <span className="kpi-label">{dict.common.metrics.peakPcp}</span>
                {Math.abs(deltaPcpPa) >= 0.5e5 && (
                  <span
                    className="mono"
                    data-testid="kpi-delta-pcp"
                    style={getDeltaPillStyle(
                      deltaPcpPa < 0
                        ? 'good'
                        : pcpLimitCheck?.severity === 'critical' || deltaPcpPa > 15e5
                          ? 'bad'
                          : 'warn',
                    )}
                  >
                    {formatSignedPressureDelta(deltaPcpPa, units.pressure, 1)}
                  </span>
                )}
              </div>
              <span
                className="kpi-value"
                data-testid="kpi-peak-pcp"
                style={{
                  color:
                    pcpLimitCheck?.severity === 'critical'
                      ? 'var(--accent-critical)'
                      : pcpLimitCheck?.severity === 'warning'
                        ? 'var(--accent-warning)'
                        : 'var(--ink-primary)',
                }}
              >
                {formatPressure(sweep.maxPeakCylinderPressurePa, units.pressure, 0)}
              </span>
              <span className="kpi-sub">
                {pcpLimitCheck
                  ? `${Math.round(pcpLimitCheck.utilizationRatio * 100)}% ${copy.limitOfMax} (${formatPressure(pcpLimitCheck.limit, units.pressure, 0)})`
                  : `${config.layout} · ${config.compressionRatio.toFixed(1)}:1`}
              </span>
            </div>
          </div>

          {/* Compact Displacement, Dry Mass & Build Cost Strip with Baseline Deltas */}
          <div
            style={{
              display: 'grid',
              gridTemplateColumns: 'repeat(auto-fit, minmax(175px, 1fr))',
              gap: 10,
            }}
          >
            <div className="kpi-card" style={{ padding: '9px 12px' }}>
              <div
                style={{
                  display: 'flex',
                  flexWrap: 'wrap',
                  justifyContent: 'space-between',
                  alignItems: 'center',
                  columnGap: 6,
                  rowGap: 4,
                }}
              >
                <span className="kpi-label">{dict.common.metrics.displacement}</span>
                {Math.abs(deltaDispL) >= 0.01 && (
                  <span className="mono" style={getDeltaPillStyle('neutral')}>
                    {deltaDispL > 0 ? '+' : ''}
                    {deltaDispL.toFixed(2)} L
                  </span>
                )}
              </div>
              <span className="kpi-value" style={{ fontSize: 16 }} data-testid="kpi-displacement">
                {Units.m3ToLiters(sweep.geometry.totalDisplacementM3).toFixed(2)} L
              </span>
            </div>

            <div className="kpi-card" style={{ padding: '9px 12px' }}>
              <div
                style={{
                  display: 'flex',
                  flexWrap: 'wrap',
                  justifyContent: 'space-between',
                  alignItems: 'center',
                  columnGap: 6,
                  rowGap: 4,
                }}
              >
                <span className="kpi-label">{dict.common.metrics.dryMass}</span>
                {Math.abs(deltaMassKg) >= 1 && (
                  <span
                    className="mono"
                    data-testid="kpi-delta-mass"
                    style={getDeltaPillStyle(
                      deltaMassKg < 0 ? 'good' : deltaMassKg > 80 ? 'bad' : 'warn',
                    )}
                  >
                    {deltaMassKg > 0 ? '+' : ''}
                    {Math.round(deltaMassKg)} kg
                  </span>
                )}
              </div>
              <span className="kpi-value" style={{ fontSize: 16 }} data-testid="kpi-dry-mass">
                {Math.round(sweep.geometry.estimatedDryMassKg)} kg
              </span>
            </div>

            <div className="kpi-card" style={{ padding: '9px 12px' }}>
              <div
                style={{
                  display: 'flex',
                  flexWrap: 'wrap',
                  justifyContent: 'space-between',
                  alignItems: 'center',
                  columnGap: 6,
                  rowGap: 4,
                }}
              >
                <span className="kpi-label">{dict.common.metrics.cost}</span>
                {Math.abs(deltaCostEur) >= 5 && (
                  <span
                    className="mono"
                    data-testid="kpi-delta-cost"
                    style={getDeltaPillStyle(
                      deltaCostEur < 0 ? 'good' : deltaCostEur > 3000 ? 'bad' : 'warn',
                    )}
                  >
                    {deltaCostEur > 0 ? '+€' : '-€'}
                    {Math.abs(Math.round(deltaCostEur)).toLocaleString('en-US')}
                  </span>
                )}
              </div>
              <span className="kpi-value" style={{ fontSize: 16 }} data-testid="kpi-build-cost">
                €{sweep.geometry.estimatedCostEur.toLocaleString('en-US')}
              </span>
            </div>
          </div>

          {/* 2D CAD / Live 3D Kinematics Visualizer */}
          <div className="panel">
            <div className="panel-header">
              <h2 className="panel-title">{dict.designer.cadCaption}</h2>
              <div style={{ display: 'flex', alignItems: 'center', gap: 10, flexWrap: 'wrap' }}>
                <div className="segmented" style={{ padding: 2 }}>
                  <button
                    type="button"
                    id="btn-designer-view-2d"
                    className={`segmented-btn ${visualMode === '2d' ? 'active' : ''}`}
                    onClick={() => setVisualMode('2d')}
                  >
                    {dict.studio3d.view2dCad}
                  </button>
                  <button
                    type="button"
                    id="btn-designer-view-3d"
                    className={`segmented-btn ${visualMode === '3d' ? 'active' : ''}`}
                    onClick={() => setVisualMode('3d')}
                  >
                    {dict.studio3d.view3dLive}
                  </button>
                </div>
                <span className="mono" style={{ fontSize: 12, color: 'var(--ink-secondary)' }}>
                  {dict.designer.cadRpmLabel}: {clampedPreviewRpm} rpm
                </span>
                <input
                  type="range"
                  className="range-input"
                  min={config.idleRpm}
                  max={config.redlineRpm}
                  step={50}
                  value={clampedPreviewRpm}
                  onChange={(e) => setPreviewRpm(Number(e.target.value))}
                  style={{ width: 132 }}
                  aria-label="CAD preview RPM"
                />
              </div>
            </div>
            {visualMode === '2d' ? (
              <EngineCrossSectionCanvas
                config={config}
                previewRpm={clampedPreviewRpm}
                operatingPoint={previewOperatingPoint}
                units={units}
              />
            ) : (
              <Suspense
                fallback={
                  <div
                    style={{
                      height: 290,
                      display: 'flex',
                      alignItems: 'center',
                      justifyContent: 'center',
                      background: '#07090c',
                      borderRadius: 'var(--radius-sm)',
                    }}
                    className="mono"
                  >
                    {dict.studio3d.loading3d}
                  </div>
                }
              >
                <LazyEngineScene3D
                  config={config}
                  rpm={clampedPreviewRpm}
                  throttle={0.75}
                  viewMode="cutaway"
                  heightPx={290}
                />
              </Suspense>
            )}
          </div>

          {/* Interactive Telemetry Charts (Phase 1 + Phase 2 Compressor Map & 2D BSFC Contour + L3 Wiebe) */}
          <div className="panel">
            <div
              className="segmented"
              style={{ marginBottom: 12 }}
              role="tablist"
              aria-label="Telemetry Charts"
            >
              {(
                [
                  ['power', dict.designer.charts.powerTorque],
                  ['bsfc', dict.designer.charts.bsfcEfficiency],
                  ['bsfcContour', dict.designer.charts.bsfcContour],
                  ['compressor', dict.designer.charts.compressorMap],
                  ['mep', dict.designer.charts.mepBreakdown],
                  ['energy', dict.designer.charts.energyBalance],
                  ['pv', dict.designer.charts.pvKinematics],
                ] as const
              ).map(([tabId, label]) => (
                <button
                  key={tabId}
                  type="button"
                  role="tab"
                  id={`tab-chart-${tabId}`}
                  aria-selected={chartTab === tabId}
                  className={`segmented-btn ${chartTab === tabId ? 'active' : ''}`}
                  onClick={() => setChartTab(tabId)}
                >
                  {label}
                </button>
              ))}
            </div>

            {chartTab === 'power' && (
              <PowerTorqueChart
                sweep={sweep}
                baselineSweep={chartBaselineSweep}
                units={units}
                lang={resolvedLang}
                dict={dict}
              />
            )}
            {chartTab === 'bsfc' && (
              <BsfcEfficiencyChart
                sweep={sweep}
                baselineSweep={chartBaselineSweep}
                lang={resolvedLang}
                dict={dict}
              />
            )}
            {chartTab === 'bsfcContour' && (
              <BsfcContourChart
                map={bsfcMap}
                loading={bsfcLoading}
                loadingLabel={dict.designer.bsfcLoading}
                lang={resolvedLang}
                dict={dict}
                units={units}
              />
            )}
            {chartTab === 'compressor' && (
              <CompressorMapChart
                config={config}
                geometry={sweep.geometry}
                operatingPoints={sweep.points}
                syntheticBadgeLabel={dict.designer.syntheticMapBadge}
                lang={resolvedLang}
                dict={dict}
              />
            )}
            {chartTab === 'mep' && (
              <MepBreakdownChart
                sweep={sweep}
                units={units}
                lang={resolvedLang}
                dict={dict}
              />
            )}
            {chartTab === 'energy' && (
              <EnergyBalanceCard
                point={peakPowerPoint}
                units={units}
                lang={resolvedLang}
                dict={dict}
              />
            )}
            {chartTab === 'pv' && (
              <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
                <div
                  style={{
                    display: 'flex',
                    flexWrap: 'wrap',
                    justifyContent: 'space-between',
                    alignItems: 'center',
                    gap: 8,
                  }}
                >
                  <div className="segmented" role="group" aria-label="Cycle Model Level">
                    <button
                      type="button"
                      id="btn-wiebe-toggle-l1"
                      className={`segmented-btn ${pvMode === 'l1' ? 'active' : ''}`}
                      onClick={() => setPvMode('l1')}
                    >
                      {dict.wiebe.modeLevel1}
                    </button>
                    <button
                      type="button"
                      id="btn-wiebe-toggle-l3"
                      className={`segmented-btn ${pvMode === 'l3' ? 'active' : ''}`}
                      onClick={() => setPvMode('l3')}
                    >
                      {dict.wiebe.modeLevel3}
                    </button>
                  </div>

                  {pvMode === 'l3' && (
                    <div className="segmented" role="group" aria-label="Wiebe Operating Point">
                      <button
                        type="button"
                        id="btn-wiebe-pt-torque"
                        className={`segmented-btn ${wiebePointMode === 'torque' ? 'active' : ''}`}
                        onClick={() => setWiebePointMode('torque')}
                      >
                        {dict.wiebe.points.peakTorqueRpm} ({sweep.peakTorque.rpm})
                      </button>
                      <button
                        type="button"
                        id="btn-wiebe-pt-power"
                        className={`segmented-btn ${wiebePointMode === 'power' ? 'active' : ''}`}
                        onClick={() => setWiebePointMode('power')}
                      >
                        {dict.wiebe.points.peakPowerRpm} ({sweep.peakPower.rpm})
                      </button>
                    </div>
                  )}
                </div>

                {pvMode === 'l1' ? (
                  <DualCyclePVChart
                    point={peakPowerPoint}
                    units={units}
                    lang={resolvedLang}
                    dict={dict}
                  />
                ) : wiebeLoading || !wiebeResult ? (
                  <div
                    className="mono"
                    style={{
                      padding: '48px 16px',
                      textAlign: 'center',
                      color: 'var(--ink-secondary)',
                      background: 'var(--surface-inset)',
                      borderRadius: 'var(--radius-sm)',
                    }}
                  >
                    {dict.wiebe.loading}
                  </div>
                ) : (
                  <WiebeCycleChart
                    result={wiebeResult}
                    units={units}
                    lang={resolvedLang}
                    dict={dict}
                  />
                )}
              </div>
            )}
          </div>

          {/* Interactive Mechanical, Thermal, Turbo & Knock Stress Limits with Drill-Down + Instant B10 */}
          <div className="panel">
            <div className="panel-header">
              <h2 className="panel-title">{dict.designer.limitsTitle}</h2>
              <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: 8 }}>
                <span className={b10PillClass} data-testid="designer-instant-b10">
                  {copy.instantB10Prefix} @ {peakPowerPoint.rpm} rpm:{' '}
                  {formatHours(b10Hours)} ·{' '}
                  {dict.durability.subsystems[ratedInstantDamage.limitingComponent]}
                </span>
                <span className={`badge ${statusBadgeClass}`}>{statusText}</span>
              </div>
            </div>
            <div className="two-col-grid" style={{ gap: 10 }}>
              {worstLimits.map((lim) => {
                const pct = Math.min(100, Math.round(lim.utilizationRatio * 100));
                let actualStr = '';
                let limitStr = '';
                if (lim.id === 'peak_cylinder_pressure') {
                  actualStr = formatPressure(lim.value, units.pressure, 0);
                  limitStr = formatPressure(lim.limit, units.pressure, 0);
                } else if (lim.id === 'mean_piston_speed') {
                  actualStr = `${lim.value.toFixed(2)} m/s`;
                  limitStr = `${lim.limit.toFixed(1)} m/s`;
                } else if (lim.id === 'exhaust_temperature') {
                  actualStr = formatTempC(lim.value);
                  limitStr = formatTempC(lim.limit);
                } else if (lim.id === 'thermal_rejection') {
                  actualStr = formatPowerPrimary(lim.value, units.power);
                  limitStr = formatPowerPrimary(lim.limit, units.power);
                } else if (lim.id === 'conrod_inertia') {
                  actualStr = `${(lim.value / 1000).toFixed(1)} kN`;
                  limitStr = `${(lim.limit / 1000).toFixed(0)} kN`;
                } else if (lim.id === 'turbo_limits') {
                  actualStr = `${(lim.value / 1000).toFixed(1)}k rpm`;
                  limitStr = `${(lim.limit / 1000).toFixed(0)}k rpm`;
                } else if (lim.id === 'knock_margin') {
                  actualStr = `Knock ${lim.value.toFixed(2)}`;
                  limitStr = `< ${lim.limit.toFixed(2)}`;
                } else {
                  actualStr = `λ ${lim.value.toFixed(2)}`;
                  limitStr = `${isSI ? '≈' : '≥'} ${lim.limit.toFixed(2)}`;
                }

                const borderTint =
                  lim.severity === 'critical'
                    ? 'rgba(239, 68, 68, 0.45)'
                    : lim.severity === 'warning'
                      ? 'rgba(249, 115, 22, 0.42)'
                      : 'var(--border-subtle)';
                const targetLabel = copy.drillTargets[lim.id];

                return (
                  <button
                    key={lim.id}
                    type="button"
                    id={`btn-limit-${lim.id}`}
                    className="limit-row"
                    onClick={() => handleLimitDrillDown(lim.id)}
                    style={{
                      width: '100%',
                      minHeight: 54,
                      padding: '10px 12px',
                      borderRadius: 'var(--radius-sm)',
                      background: 'var(--surface-inset)',
                      border: `1px solid ${borderTint}`,
                      textAlign: 'left',
                      cursor: 'pointer',
                    }}
                  >
                    <div className="limit-row-head" style={{ width: '100%', gap: 8 }}>
                      <span style={{ color: 'var(--ink-primary)', fontWeight: 600 }}>
                        {dict.designer.limitLabels[lim.id]}
                      </span>
                      <span className="mono" style={{ fontSize: 12, color: 'var(--ink-secondary)' }}>
                        <strong style={{ color: 'var(--ink-primary)' }}>{actualStr}</strong> /{' '}
                        {limitStr}
                      </span>
                    </div>
                    <div className="limit-bar-track" style={{ width: '100%' }}>
                      <div
                        className={`limit-bar-fill ${lim.severity}`}
                        style={{ width: `${pct}%` }}
                      />
                    </div>
                    <div
                      style={{
                        display: 'flex',
                        justifyContent: 'space-between',
                        alignItems: 'center',
                        width: '100%',
                        fontSize: 11,
                        color:
                          lim.severity === 'critical'
                            ? '#fca5a5'
                            : lim.severity === 'warning'
                              ? '#fdba74'
                              : 'var(--ink-muted)',
                      }}
                    >
                      <span className="mono">{pct}%</span>
                      <span style={{ fontWeight: 600 }}>
                        {copy.drillDownCue}: {targetLabel} →
                      </span>
                    </div>
                  </button>
                );
              })}
            </div>
          </div>
        </div>
      </div>
    </div>
  );
};
