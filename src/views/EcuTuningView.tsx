import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { EcuSurface3DCanvas } from '../components/charts/EcuSurface3DCanvas';
import { PowerTorqueChart } from '../components/charts/PerformanceCharts';
import { PrecisionSlider } from '../components/PrecisionSlider';
import type { Dict } from '../i18n';
import { FUEL_SPECS } from '../sim/constants';
import { evaluateInstantDamageRates } from '../sim/durability/wearModel';
import { runWotSweep } from '../sim/dyno/dynamometer';
import {
  generateDefaultEcuCalibration,
  scaleMap2D,
  smoothMap2D,
} from '../sim/ecu/ecuMaps';
import type {
  DynoSweepResult,
  EcuCalibration,
  EngineConfig,
} from '../sim/types';
import { estimateSteadyThermalNodes } from '../sim/visual/visualModel';
import {
  formatBsfc,
  formatHours,
  formatPowerDual,
  formatPressure,
  formatSignedPowerDelta,
  formatSignedPressureDelta,
  formatTempC,
  paToDisplayPressure,
  pressureUnitLabel,
  Units,
  type PressureUnitPreference,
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

type CellCoord = { r: number; c: number };

type SelectionMode =
  | { kind: 'cell'; r: number; c: number }
  | { kind: 'row'; r: number }
  | { kind: 'col'; c: number }
  | { kind: 'all' };

export interface EcuTuningViewProps {
  lang?: 'sv' | 'en';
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
  modifiedEpsilon: number;
  isAdditive: boolean;
  steps: {
    coarseDown: string;
    fineDown: string;
    fineUp: string;
    coarseUp: string;
    allDown: string;
    allUp: string;
  };
  toDisplay: (si: number) => number;
  format: (si: number) => string;
  formatDelta: (deltaSi: number) => string;
  stepDelta: (si: number, step: number) => number;
}

const MAX_ECU_UNDO = 40;
const ECU_SLIDER_COALESCE_MS = 350;

const ECU_UX_COPY = {
  sv: {
    undo: 'Ångra',
    resetMap: 'Återställ karta',
    resetAll: 'Återställ alla',
    confirmResetAll: 'Bekräfta återställ alla',
    cancel: 'Avbryt',
    modeAbsolute: 'Absolut',
    modeDelta: 'Δ mot Standard',
    selectAllAria: 'Markera hela tabellen',
    selectRowAria: 'Markera rad',
    selectColAria: 'Markera kolumn',
    rowSelection: 'Rad',
    colSelection: 'Kolumn',
    allSelection: 'Hela tabellen',
    cellsSuffix: 'celler',
    modifiedCount: 'ändrade',
    stockRef: 'Standard',
    smoothCell: 'Jämna cell',
    smoothSel: 'Jämna urval',
    resetSel: 'Återställ urval',
    allPrefix: 'Hela',
    kbHint: 'Piltangenter navigerar · +/− justerar (Shift = grovt) · Ctrl+Z ångrar',
    b10DeltaLabel: 'mot standard',
    b10NoChange: 'Δ 0 h (oförändrad)',
    turboOk: 'OK',
  },
  en: {
    undo: 'Undo',
    resetMap: 'Reset Map',
    resetAll: 'Reset All',
    confirmResetAll: 'Confirm Reset All',
    cancel: 'Cancel',
    modeAbsolute: 'Absolute',
    modeDelta: 'Δ vs Stock',
    selectAllAria: 'Select entire table',
    selectRowAria: 'Select row',
    selectColAria: 'Select column',
    rowSelection: 'Row',
    colSelection: 'Column',
    allSelection: 'All Cells',
    cellsSuffix: 'cells',
    modifiedCount: 'modified',
    stockRef: 'Stock',
    smoothCell: 'Smooth Cell',
    smoothSel: 'Smooth Sel',
    resetSel: 'Reset Sel',
    allPrefix: 'All',
    kbHint: 'Arrows navigate · +/− adjusts (Shift = coarse) · Ctrl+Z undoes',
    b10DeltaLabel: 'vs stock',
    b10NoChange: 'Δ 0 h (unchanged)',
    turboOk: 'OK',
  },
} as const;

function getMap2DMeta(
  key: EcuMapKey,
  config: EngineConfig,
  pressurePref: PressureUnitPreference,
  allPrefix: string,
): Map2DMeta | null {
  const isSI =
    (FUEL_SPECS[config.fuelType] ?? FUEL_SPECS.diesel).cycleType === 'spark_ignition';
  const isMpa = pressurePref === 'MPa';
  const pUnit = pressureUnitLabel(pressurePref);

  switch (key) {
    case 'fuelMap':
      return {
        field: 'fuelMapKg',
        unit: 'mg',
        minSi: 0.000005,
        maxSi: 0.00062,
        modifiedEpsilon: 1e-7,
        isAdditive: false,
        steps: {
          coarseDown: '−5%',
          fineDown: '−1%',
          fineUp: '+1%',
          coarseUp: '+5%',
          allDown: `${allPrefix} −5%`,
          allUp: `${allPrefix} +5%`,
        },
        toDisplay: (si) => Units.kgToMg(si),
        format: (si) => Units.kgToMg(si).toFixed(0),
        formatDelta: (dSi) => {
          const v = Units.kgToMg(dSi);
          return `${v >= 0 ? '+' : ''}${v.toFixed(0)}`;
        },
        stepDelta: (si, pct) => Math.max(0.000005, si * (1 + pct)),
      };
    case 'boostMap':
      return {
        field: 'boostTargetMapPa',
        unit: pUnit,
        minSi: 0,
        maxSi: 3.6e5,
        modifiedEpsilon: 500,
        isAdditive: false,
        steps: {
          coarseDown: '−5%',
          fineDown: '−1%',
          fineUp: '+1%',
          coarseUp: '+5%',
          allDown: `${allPrefix} −5%`,
          allUp: `${allPrefix} +5%`,
        },
        toDisplay: (si) => paToDisplayPressure(si, pressurePref),
        format: (si) =>
          isMpa ? Units.paToMPa(si).toFixed(3) : Units.paToBar(si).toFixed(2),
        formatDelta: (dSi) => {
          const v = paToDisplayPressure(dSi, pressurePref);
          return `${v >= 0 ? '+' : ''}${v.toFixed(isMpa ? 3 : 2)}`;
        },
        stepDelta: (si, pct) =>
          Math.max(0, si === 0 && pct > 0 ? 0.1e5 : si * (1 + pct)),
      };
    case 'timingMap':
      return {
        field: 'timingMapDegBTDC',
        unit: '°',
        minSi: -4,
        maxSi: isSI ? 40 : 18,
        modifiedEpsilon: 0.04,
        isAdditive: true,
        steps: {
          coarseDown: '−1.0°',
          fineDown: '−0.5°',
          fineUp: '+0.5°',
          coarseUp: '+1.0°',
          allDown: `${allPrefix} −1.0°`,
          allUp: `${allPrefix} +1.0°`,
        },
        toDisplay: (si) => si,
        format: (si) => si.toFixed(1),
        formatDelta: (dSi) => `${dSi >= 0 ? '+' : ''}${dSi.toFixed(1)}`,
        stepDelta: (si, pct) =>
          si +
          (pct > 0
            ? Math.abs(pct) >= 0.04
              ? 1.0
              : 0.5
            : Math.abs(pct) >= 0.04
              ? -1.0
              : -0.5),
      };
    case 'railPressureMap':
      return {
        field: 'railPressureMapPa',
        unit: pUnit,
        minSi: isSI ? 3e5 : 400e5,
        maxSi: isSI ? 500e5 : 3200e5,
        modifiedEpsilon: 5e3,
        isAdditive: false,
        steps: {
          coarseDown: '−5%',
          fineDown: '−1%',
          fineUp: '+1%',
          coarseUp: '+5%',
          allDown: `${allPrefix} −5%`,
          allUp: `${allPrefix} +5%`,
        },
        toDisplay: (si) => paToDisplayPressure(si, pressurePref),
        format: (si) =>
          isMpa ? Units.paToMPa(si).toFixed(1) : Units.paToBar(si).toFixed(0),
        formatDelta: (dSi) => {
          const v = paToDisplayPressure(dSi, pressurePref);
          return `${v >= 0 ? '+' : ''}${v.toFixed(isMpa ? 1 : 0)}`;
        },
        stepDelta: (si, pct) => si * (1 + pct),
      };
    case 'lambdaMap': {
      const isH2 = config.fuelType === 'hydrogen';
      return {
        field: 'lambdaTargetMap',
        unit: 'λ',
        minSi: isH2 ? 1.2 : isSI ? 0.72 : 1.05,
        maxSi: isH2 ? 4.8 : isSI ? 1.35 : 2.6,
        modifiedEpsilon: 0.004,
        isAdditive: true,
        steps: {
          coarseDown: '−0.05 λ',
          fineDown: '−0.02 λ',
          fineUp: '+0.02 λ',
          coarseUp: '+0.05 λ',
          allDown: `${allPrefix} −0.05 λ`,
          allUp: `${allPrefix} +0.05 λ`,
        },
        toDisplay: (si) => si,
        format: (si) => si.toFixed(2),
        formatDelta: (dSi) => `${dSi >= 0 ? '+' : ''}${dSi.toFixed(2)}`,
        stepDelta: (si, pct) =>
          si +
          (pct > 0
            ? Math.abs(pct) >= 0.04
              ? 0.05
              : 0.02
            : Math.abs(pct) >= 0.04
              ? -0.05
              : -0.02),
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

function deltaTint(deltaSi: number, maxAbsDelta: number, eps: number): string {
  if (Math.abs(deltaSi) <= eps) {
    return 'rgba(148, 163, 184, 0.08)';
  }
  const norm = Math.min(1, Math.abs(deltaSi) / Math.max(eps * 2, maxAbsDelta));
  const alpha = (0.2 + norm * 0.42).toFixed(2);
  if (deltaSi > 0) {
    return `rgba(245, 158, 11, ${alpha})`;
  }
  return `rgba(56, 189, 248, ${alpha})`;
}

function isEditableFormControl(target: EventTarget | null): boolean {
  if (!(target instanceof HTMLElement)) return false;
  if (target.isContentEditable) return true;
  return (
    target.tagName === 'INPUT' ||
    target.tagName === 'TEXTAREA' ||
    target.tagName === 'SELECT'
  );
}

export const EcuTuningView: React.FC<EcuTuningViewProps> = ({
  lang,
  dict,
  units,
  config,
  sweep,
  hasUnsavedChanges,
  onChange,
  onSave,
}) => {
  const resolvedLang: 'sv' | 'en' =
    lang ?? (dict.ecu.view2d === '2D Table' ? 'en' : 'sv');
  const copy = ECU_UX_COPY[resolvedLang];

  const [selectedMap, setSelectedMap] = useState<EcuMapKey>('fuelMap');
  const [viewMode, setViewMode] = useState<'2d' | '3d'>('2d');
  const [cellDisplayMode, setCellDisplayMode] = useState<'absolute' | 'delta'>('absolute');
  const [activeCell, setActiveCell] = useState<CellCoord>({ r: 4, c: 5 });
  const [selection, setSelection] = useState<SelectionMode>({ kind: 'cell', r: 4, c: 5 });

  // Undo history & inline 2-tap Reset All confirmation (zero window.confirm)
  const [undoStack, setUndoStack] = useState<Array<EcuCalibration | undefined>>([]);
  const [confirmResetAll, setConfirmResetAll] = useState<boolean>(false);
  const lastEditRef = useRef<{ key: string; ts: number } | null>(null);
  const prevEngineIdRef = useRef<string>(config.id);

  // Reset Undo & confirm state when user switches active engine
  useEffect(() => {
    if (prevEngineIdRef.current !== config.id) {
      prevEngineIdRef.current = config.id;
      setUndoStack([]);
      setConfirmResetAll(false);
      lastEditRef.current = null;
    }
  }, [config.id]);

  // Stock default ECU calibration for this exact hardware config
  const stockEcu: EcuCalibration = useMemo(
    () => generateDefaultEcuCalibration(config),
    [config],
  );

  // Active calibration (shows generated stock preview even while disabled so user can inspect maps immediately)
  const ecu: EcuCalibration = useMemo(
    () => config.ecuCalibration ?? stockEcu,
    [config.ecuCalibration, stockEcu],
  );

  // Stock baseline sweep (same hardware, ECU maps disabled) for live engineering delta panel & ghost curve
  const stockConfig = useMemo<EngineConfig>(
    () => ({
      ...config,
      ecuCalibration: config.ecuCalibration
        ? { ...config.ecuCalibration, enabled: false }
        : undefined,
    }),
    [config],
  );

  const stockSweep = useMemo(() => {
    if (!config.ecuCalibration?.enabled) return sweep;
    return runWotSweep(stockConfig);
  }, [config.ecuCalibration?.enabled, stockConfig, sweep]);

  const stockChartBaseline = useMemo<DynoSweepResult | null>(() => {
    if (!ecu.enabled) return null;
    return {
      ...stockSweep,
      engineName: dict.ecu.stockBadge,
    };
  }, [ecu.enabled, stockSweep, dict.ecu.stockBadge]);

  const commitEcu = useCallback(
    (nextEcu: EcuCalibration, editKey?: string) => {
      const now = Date.now();
      const last = lastEditRef.current;
      const shouldCoalesce =
        Boolean(editKey) &&
        last !== null &&
        last.key === editKey &&
        now - last.ts <= ECU_SLIDER_COALESCE_MS;

      if (!shouldCoalesce) {
        setUndoStack((prev) => [
          ...prev.slice(-(MAX_ECU_UNDO - 1)),
          config.ecuCalibration,
        ]);
      }
      lastEditRef.current = editKey ? { key: editKey, ts: now } : null;
      setConfirmResetAll(false);

      onChange({
        ...config,
        ecuCalibration: nextEcu,
        updatedAt: Date.now(),
      });
    },
    [config, onChange],
  );

  const handleUndo = useCallback(() => {
    if (undoStack.length === 0) return;
    const prevEcu = undoStack[undoStack.length - 1];
    setUndoStack((prev) => prev.slice(0, -1));
    lastEditRef.current = null;
    setConfirmResetAll(false);
    onChange({
      ...config,
      ecuCalibration: prevEcu,
      updatedAt: Date.now(),
    });
  }, [undoStack, config, onChange]);

  const handleToggleEnabled = () => {
    const base = config.ecuCalibration ?? stockEcu;
    commitEcu({ ...base, enabled: !base.enabled });
  };

  const handleResetActiveMap = () => {
    const base = config.ecuCalibration ?? stockEcu;
    const fresh = generateDefaultEcuCalibration(config);
    switch (selectedMap) {
      case 'fuelMap':
        commitEcu({ ...base, fuelMapKg: fresh.fuelMapKg });
        break;
      case 'boostMap':
        commitEcu({ ...base, boostTargetMapPa: fresh.boostTargetMapPa });
        break;
      case 'timingMap':
        commitEcu({ ...base, timingMapDegBTDC: fresh.timingMapDegBTDC });
        break;
      case 'railPressureMap':
        commitEcu({ ...base, railPressureMapPa: fresh.railPressureMapPa });
        break;
      case 'lambdaMap':
        commitEcu({ ...base, lambdaTargetMap: fresh.lambdaTargetMap });
        break;
      case 'torqueLimit':
        commitEcu({ ...base, torqueLimitNm: fresh.torqueLimitNm });
        break;
      case 'throttleResponse':
        commitEcu({ ...base, throttleResponseCurve: fresh.throttleResponseCurve });
        break;
      case 'engineBrake':
        commitEcu({ ...base, engineBrakeMapFraction: fresh.engineBrakeMapFraction });
        break;
      case 'thermalDerating':
        commitEcu({ ...base, thermalDerating: fresh.thermalDerating });
        break;
    }
  };

  const handleResetAllClick = () => {
    if (!confirmResetAll) {
      setConfirmResetAll(true);
      return;
    }
    const fresh = generateDefaultEcuCalibration(config);
    commitEcu({ ...fresh, enabled: ecu.enabled });
    setConfirmResetAll(false);
  };

  const meta2d = useMemo(
    () => getMap2DMeta(selectedMap, config, units.pressure, copy.allPrefix),
    [selectedMap, config, units.pressure, copy.allPrefix],
  );
  const current2DGrid = meta2d ? ecu[meta2d.field] : null;
  const stock2DGrid = meta2d ? stockEcu[meta2d.field] : null;

  const nRows = ecu.rpmAxis.length;
  const nCols = ecu.loadAxis.length;

  const isCellSelected = useCallback(
    (r: number, c: number): boolean => {
      switch (selection.kind) {
        case 'cell':
          return selection.r === r && selection.c === c;
        case 'row':
          return selection.r === r;
        case 'col':
          return selection.c === c;
        case 'all':
          return true;
      }
    },
    [selection],
  );

  const selectedCount = useMemo(() => {
    switch (selection.kind) {
      case 'cell':
        return 1;
      case 'row':
        return nCols;
      case 'col':
        return nRows;
      case 'all':
        return nRows * nCols;
    }
  }, [selection.kind, nRows, nCols]);

  const selectSingleCell = useCallback((r: number, c: number) => {
    setActiveCell({ r, c });
    setSelection({ kind: 'cell', r, c });
  }, []);

  const selectRow = useCallback((r: number) => {
    setActiveCell((prev) => ({ r, c: Math.min(nCols - 1, Math.max(0, prev.c)) }));
    setSelection({ kind: 'row', r });
  }, [nCols]);

  const selectCol = useCallback((c: number) => {
    setActiveCell((prev) => ({ r: Math.min(nRows - 1, Math.max(0, prev.r)), c }));
    setSelection({ kind: 'col', c });
  }, [nRows]);

  const toggleSelectAll = useCallback(() => {
    setSelection((prev) =>
      prev.kind === 'all'
        ? { kind: 'cell', r: activeCell.r, c: activeCell.c }
        : { kind: 'all' },
    );
  }, [activeCell.r, activeCell.c]);

  const gridStats = useMemo(() => {
    if (!current2DGrid || !meta2d) {
      return {
        min: 0,
        max: 1,
        maxAbsDelta: 1,
        modifiedCount: 0,
        selectedHasModified: false,
      };
    }
    let mn = Infinity;
    let mx = -Infinity;
    let maxAbsDelta = 0;
    let modifiedCount = 0;
    let selectedHasModified = false;

    for (let ri = 0; ri < current2DGrid.length; ri++) {
      const row = current2DGrid[ri]!;
      for (let ci = 0; ci < row.length; ci++) {
        const v = row[ci] ?? 0;
        if (v < mn) mn = v;
        if (v > mx) mx = v;
        const sv = stock2DGrid?.[ri]?.[ci] ?? v;
        const d = Math.abs(v - sv);
        if (d > maxAbsDelta) maxAbsDelta = d;
        if (d > meta2d.modifiedEpsilon) {
          modifiedCount += 1;
          if (isCellSelected(ri, ci)) {
            selectedHasModified = true;
          }
        }
      }
    }
    return {
      min: Number.isFinite(mn) ? mn : 0,
      max: Number.isFinite(mx) ? mx : 1,
      maxAbsDelta: Math.max(meta2d.modifiedEpsilon * 2, maxAbsDelta),
      modifiedCount,
      selectedHasModified,
    };
  }, [current2DGrid, stock2DGrid, meta2d, isCellSelected]);

  const mutateSelectedCells = useCallback(
    (pct: number) => {
      if (!meta2d || !current2DGrid) return;
      const baseEcu = config.ecuCalibration ?? stockEcu;
      const nextGrid = current2DGrid.map((row, ri) =>
        row.map((val, ci) => {
          if (!isCellSelected(ri, ci)) return val;
          const proposed = meta2d.stepDelta(val, pct);
          return Math.min(meta2d.maxSi, Math.max(meta2d.minSi, proposed));
        }),
      );
      commitEcu({
        ...baseEcu,
        enabled: true,
        [meta2d.field]: nextGrid,
      });
    },
    [meta2d, current2DGrid, config.ecuCalibration, stockEcu, isCellSelected, commitEcu],
  );

  const smoothSelectedCells = useCallback(() => {
    if (!meta2d || !current2DGrid) return;
    const baseEcu = config.ecuCalibration ?? stockEcu;
    const smoothedAll = smoothMap2D(current2DGrid, meta2d.minSi, meta2d.maxSi);
    const nextGrid = current2DGrid.map((row, ri) =>
      row.map((val, ci) =>
        isCellSelected(ri, ci) ? (smoothedAll[ri]?.[ci] ?? val) : val,
      ),
    );
    commitEcu({
      ...baseEcu,
      enabled: true,
      [meta2d.field]: nextGrid,
    });
  }, [meta2d, current2DGrid, config.ecuCalibration, stockEcu, isCellSelected, commitEcu]);

  const resetSelectedCells = useCallback(() => {
    if (!meta2d || !current2DGrid || !stock2DGrid) return;
    const baseEcu = config.ecuCalibration ?? stockEcu;
    const nextGrid = current2DGrid.map((row, ri) =>
      row.map((val, ci) =>
        isCellSelected(ri, ci) ? (stock2DGrid[ri]?.[ci] ?? val) : val,
      ),
    );
    commitEcu({
      ...baseEcu,
      enabled: true,
      [meta2d.field]: nextGrid,
    });
  }, [meta2d, current2DGrid, stock2DGrid, config.ecuCalibration, stockEcu, isCellSelected, commitEcu]);

  const scaleWholeMap = useCallback(
    (direction: 'up' | 'down') => {
      if (!meta2d || !current2DGrid) return;
      const baseEcu = config.ecuCalibration ?? stockEcu;
      let nextGrid: number[][];
      if (meta2d.isAdditive) {
        const step = direction === 'up' ? 0.05 : -0.05;
        nextGrid = current2DGrid.map((row) =>
          row.map((val) =>
            Math.min(meta2d.maxSi, Math.max(meta2d.minSi, meta2d.stepDelta(val, step))),
          ),
        );
      } else {
        nextGrid = scaleMap2D(
          current2DGrid,
          direction === 'up' ? 1.05 : 0.95,
          meta2d.minSi,
          meta2d.maxSi,
        );
      }
      commitEcu({
        ...baseEcu,
        enabled: true,
        [meta2d.field]: nextGrid,
      });
    },
    [meta2d, current2DGrid, config.ecuCalibration, stockEcu, commitEcu],
  );

  // Keyboard support: Ctrl/Cmd+Z undo, Arrow-key cell navigation, +/- cell adjustment
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (isEditableFormControl(e.target)) return;

      if ((e.ctrlKey || e.metaKey) && !e.altKey && e.key.toLowerCase() === 'z' && !e.shiftKey) {
        if (undoStack.length > 0) {
          e.preventDefault();
          handleUndo();
        }
        return;
      }

      if (!meta2d || e.ctrlKey || e.metaKey || e.altKey) return;

      if (
        e.key === 'ArrowUp' ||
        e.key === 'ArrowDown' ||
        e.key === 'ArrowLeft' ||
        e.key === 'ArrowRight'
      ) {
        e.preventDefault();
        const dr = e.key === 'ArrowUp' ? -1 : e.key === 'ArrowDown' ? 1 : 0;
        const dc = e.key === 'ArrowLeft' ? -1 : e.key === 'ArrowRight' ? 1 : 0;
        const nextR = Math.min(nRows - 1, Math.max(0, activeCell.r + dr));
        const nextC = Math.min(nCols - 1, Math.max(0, activeCell.c + dc));
        selectSingleCell(nextR, nextC);
        if (viewMode === '2d') {
          window.requestAnimationFrame(() => {
            const btn = document.querySelector<HTMLButtonElement>(
              `[data-testid="ecu-cell-${nextR}-${nextC}"]`,
            );
            btn?.focus({ preventScroll: true });
          });
        }
        return;
      }

      if (e.key === '+' || e.key === '=') {
        e.preventDefault();
        mutateSelectedCells(e.shiftKey ? 0.05 : 0.01);
      } else if (e.key === '-' || e.key === '_') {
        e.preventDefault();
        mutateSelectedCells(e.shiftKey ? -0.05 : -0.01);
      }
    };

    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [
    undoStack.length,
    handleUndo,
    meta2d,
    nRows,
    nCols,
    activeCell.r,
    activeCell.c,
    selectSingleCell,
    viewMode,
    mutateSelectedCells,
  ]);

  const mutateCurve1D = (
    field: 'torqueLimitNm' | 'throttleResponseCurve' | 'engineBrakeMapFraction',
    index: number,
    value: number,
  ) => {
    const baseEcu = config.ecuCalibration ?? stockEcu;
    const arr = [...baseEcu[field]];
    arr[index] = value;
    commitEcu(
      {
        ...baseEcu,
        enabled: true,
        [field]: arr,
      },
      `${field}-${index}`,
    );
  };

  const clampedActiveR = Math.min(Math.max(0, nRows - 1), Math.max(0, activeCell.r));
  const clampedActiveC = Math.min(Math.max(0, nCols - 1), Math.max(0, activeCell.c));
  const selectedRawVal = current2DGrid?.[clampedActiveR]?.[clampedActiveC] ?? 0;
  const selectedStockVal = stock2DGrid?.[clampedActiveR]?.[clampedActiveC] ?? selectedRawVal;
  const selectedDeltaSi = selectedRawVal - selectedStockVal;

  // Live Consequence Metrics (strictly unit-aware via src/utils/units.ts)
  const deltaPowerW = sweep.peakPower.powerW - stockSweep.peakPower.powerW;
  const deltaTorqueNm = sweep.peakTorque.torqueNm - stockSweep.peakTorque.torqueNm;
  const curBsfcGkWh = Units.bsfcKgPerJToGkWh(sweep.bestBsfc.bsfcKgPerJ) ?? 0;
  const stockBsfcGkWh = Units.bsfcKgPerJToGkWh(stockSweep.bestBsfc.bsfcKgPerJ) ?? 0;
  const deltaBsfcGkWh = curBsfcGkWh - stockBsfcGkWh;
  const deltaPcpPa =
    sweep.maxPeakCylinderPressurePa - stockSweep.maxPeakCylinderPressurePa;
  const deltaEgtK = sweep.maxExhaustTempK - stockSweep.maxExhaustTempK;

  // Projected Instant B10 Life comparison (Tuned vs Stock at rated power load)
  const b10Comparison = useMemo(() => {
    const tunedOp =
      sweep.points.find((p) => p.rpm === sweep.peakPower.rpm) ??
      sweep.points[Math.floor(sweep.points.length / 2)]!;
    const stockOp =
      stockSweep.points.find((p) => p.rpm === stockSweep.peakPower.rpm) ??
      stockSweep.points[Math.floor(stockSweep.points.length / 2)]!;

    const tunedRates = evaluateInstantDamageRates(
      config,
      sweep.geometry,
      tunedOp,
      estimateSteadyThermalNodes(tunedOp),
    );
    const stockRates = evaluateInstantDamageRates(
      stockConfig,
      stockSweep.geometry,
      stockOp,
      estimateSteadyThermalNodes(stockOp),
    );

    const tunedH = tunedRates.instantB10LifeHours;
    const stockH = stockRates.instantB10LifeHours;
    const deltaH = tunedH !== null && stockH !== null ? tunedH - stockH : null;
    const pctDelta =
      deltaH !== null && stockH !== null && stockH > 0 ? (deltaH / stockH) * 100 : null;

    return {
      tunedH,
      stockH,
      deltaH,
      pctDelta,
      limitingComponent: tunedRates.limitingComponent,
    };
  }, [config, stockConfig, sweep, stockSweep]);

  const formatSigned = (v: number, dec = 0, unit = '') =>
    `${v >= 0 ? '+' : ''}${v.toFixed(dec)}${unit ? ` ${unit}` : ''}`;

  const turboHealthLabel =
    sweep.hasCompressorSurge
      ? 'SURGE'
      : sweep.hasTurboOverspeed
        ? 'OVERSPEED'
        : sweep.hasCompressorChoke
          ? 'CHOKE'
          : copy.turboOk;

  const formatMapOptionLabel = (rawLabel: string) =>
    units.pressure === 'MPa' ? rawLabel.replace('(bar)', '(MPa)') : rawLabel;

  const selectionSummaryLabel = useMemo(() => {
    if (selection.kind === 'row') {
      return `${copy.rowSelection} ${ecu.rpmAxis[selection.r]} rpm (${nCols} ${copy.cellsSuffix})`;
    }
    if (selection.kind === 'col') {
      return `${copy.colSelection} ${Math.round((ecu.loadAxis[selection.c] ?? 1) * 100)}% (${nRows} ${copy.cellsSuffix})`;
    }
    if (selection.kind === 'all') {
      return `${copy.allSelection} (${nRows * nCols} ${copy.cellsSuffix})`;
    }
    return `${ecu.rpmAxis[clampedActiveR]} rpm · ${Math.round((ecu.loadAxis[clampedActiveC] ?? 1) * 100)}%`;
  }, [
    selection,
    copy.rowSelection,
    copy.colSelection,
    copy.allSelection,
    copy.cellsSuffix,
    ecu.rpmAxis,
    ecu.loadAxis,
    nRows,
    nCols,
    clampedActiveR,
    clampedActiveC,
  ]);

  const smoothButtonLabel =
    selection.kind === 'all'
      ? dict.ecu.cellEditor.smoothMap
      : selection.kind === 'cell'
        ? copy.smoothCell
        : `${copy.smoothSel} (${selectedCount})`;

  const b10ValueColor =
    b10Comparison.tunedH === null || b10Comparison.tunedH >= 10_000
      ? 'var(--accent-emerald)'
      : b10Comparison.tunedH >= 3_000
        ? 'var(--accent-warning)'
        : 'var(--accent-critical)';

  const b10DeltaColor =
    b10Comparison.deltaH === null || Math.abs(b10Comparison.deltaH) < 1
      ? 'var(--ink-secondary)'
      : b10Comparison.deltaH > 0
        ? '#6ee7b7'
        : b10Comparison.pctDelta !== null && b10Comparison.pctDelta < -25
          ? '#fca5a5'
          : '#fcd34d';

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
            id="btn-ecu-undo"
            className="btn btn-sm"
            disabled={undoStack.length === 0}
            onClick={handleUndo}
            aria-label={copy.undo}
          >
            ↶ {copy.undo}
          </button>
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
            id="btn-ecu-reset-map"
            className="btn btn-sm"
            onClick={handleResetActiveMap}
          >
            {copy.resetMap}
          </button>
          <button
            type="button"
            id="btn-ecu-reset"
            className={`btn btn-sm ${confirmResetAll ? 'btn-danger' : ''}`}
            onClick={handleResetAllClick}
          >
            {confirmResetAll ? copy.confirmResetAll : copy.resetAll}
          </button>
          {confirmResetAll && (
            <button
              type="button"
              id="btn-ecu-reset-cancel"
              className="btn btn-sm"
              onClick={() => setConfirmResetAll(false)}
            >
              {copy.cancel}
            </button>
          )}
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
              alignItems: 'flex-end',
              gap: 10,
            }}
          >
            <div style={{ flex: '1 1 240px' }}>
              <label htmlFor="select-ecu-map" className="field-label" style={{ marginBottom: 4 }}>
                <span>{dict.ecu.selectMap}</span>
                {meta2d && gridStats.modifiedCount > 0 && (
                  <span className="mono" style={{ color: 'var(--accent-amber)', fontSize: 11 }}>
                    ● {gridStats.modifiedCount} {copy.modifiedCount}
                  </span>
                )}
              </label>
              <select
                id="select-ecu-map"
                className="select-input"
                value={selectedMap}
                onChange={(e) => setSelectedMap(e.target.value as EcuMapKey)}
              >
                <option value="fuelMap">{dict.ecu.maps.fuelMap}</option>
                <option value="boostMap">{formatMapOptionLabel(dict.ecu.maps.boostMap)}</option>
                <option value="timingMap">{dict.ecu.maps.timingMap}</option>
                <option value="railPressureMap">
                  {formatMapOptionLabel(dict.ecu.maps.railPressureMap)}
                </option>
                <option value="lambdaMap">{dict.ecu.maps.lambdaMap}</option>
                <option value="torqueLimit">{dict.ecu.maps.torqueLimit}</option>
                <option value="throttleResponse">{dict.ecu.maps.throttleResponse}</option>
                <option value="engineBrake">{dict.ecu.maps.engineBrake}</option>
                <option value="thermalDerating">{dict.ecu.maps.thermalDerating}</option>
              </select>
            </div>

            {meta2d && (
              <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8 }}>
                <div className="segmented" role="group" aria-label="Cell Value Display Mode">
                  <button
                    type="button"
                    id="btn-ecu-mode-abs"
                    className={`segmented-btn ${cellDisplayMode === 'absolute' ? 'active' : ''}`}
                    onClick={() => setCellDisplayMode('absolute')}
                  >
                    {copy.modeAbsolute}
                  </button>
                  <button
                    type="button"
                    id="btn-ecu-mode-delta"
                    className={`segmented-btn ${cellDisplayMode === 'delta' ? 'active' : ''}`}
                    onClick={() => setCellDisplayMode('delta')}
                  >
                    {copy.modeDelta}
                  </button>
                </div>

                <div className="segmented" role="group" aria-label="Map View Mode">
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
                        <th>
                          <button
                            type="button"
                            id="btn-ecu-select-all"
                            aria-label={copy.selectAllAria}
                            onClick={toggleSelectAll}
                            style={{
                              width: '100%',
                              minWidth: 56,
                              minHeight: 44,
                              padding: '4px 6px',
                              borderRadius: 6,
                              border:
                                selection.kind === 'all'
                                  ? '1px solid var(--accent-amber)'
                                  : '1px solid var(--border-subtle)',
                              background:
                                selection.kind === 'all'
                                  ? 'var(--accent-amber-soft)'
                                  : 'var(--surface-inset)',
                              color:
                                selection.kind === 'all'
                                  ? '#fcd34d'
                                  : 'var(--ink-secondary)',
                              fontFamily: 'var(--font-mono)',
                              fontSize: 11,
                              fontWeight: 700,
                              cursor: 'pointer',
                              whiteSpace: 'nowrap',
                            }}
                          >
                            RPM \ %
                          </button>
                        </th>
                        {ecu.loadAxis.map((ld, ci) => {
                          const isColSel = selection.kind === 'col' && selection.c === ci;
                          const pctLoad = Math.round(ld * 100);
                          return (
                            <th key={ci}>
                              <button
                                type="button"
                                id={`btn-ecu-col-${ci}`}
                                aria-label={`${copy.selectColAria} ${pctLoad}%`}
                                aria-pressed={isColSel}
                                onClick={() => selectCol(ci)}
                                style={{
                                  width: '100%',
                                  minWidth: 54,
                                  minHeight: 44,
                                  padding: '4px 6px',
                                  borderRadius: 6,
                                  border: isColSel
                                    ? '1px solid var(--accent-amber)'
                                    : '1px solid var(--border-subtle)',
                                  background: isColSel
                                    ? 'var(--accent-amber-soft)'
                                    : 'var(--surface-inset)',
                                  color: isColSel ? '#fcd34d' : 'var(--ink-secondary)',
                                  fontFamily: 'var(--font-mono)',
                                  fontSize: 11.5,
                                  fontWeight: 700,
                                  cursor: 'pointer',
                                  whiteSpace: 'nowrap',
                                }}
                              >
                                {pctLoad}%
                              </button>
                            </th>
                          );
                        })}
                      </tr>
                    </thead>
                    <tbody>
                      {ecu.rpmAxis.map((rpm, ri) => {
                        const isRowSel = selection.kind === 'row' && selection.r === ri;
                        return (
                          <tr key={ri}>
                            <td className="ecu-rpm-cell" style={{ padding: 0 }}>
                              <button
                                type="button"
                                id={`btn-ecu-row-${ri}`}
                                aria-label={`${copy.selectRowAria} ${rpm} rpm`}
                                aria-pressed={isRowSel}
                                onClick={() => selectRow(ri)}
                                style={{
                                  width: '100%',
                                  minWidth: 56,
                                  minHeight: 44,
                                  padding: '4px 8px',
                                  borderRadius: 6,
                                  border: isRowSel
                                    ? '1px solid var(--accent-amber)'
                                    : '1px solid var(--border-subtle)',
                                  background: isRowSel
                                    ? 'var(--accent-amber-soft)'
                                    : 'var(--surface-inset)',
                                  color: isRowSel ? '#fcd34d' : 'var(--ink-secondary)',
                                  fontFamily: 'var(--font-mono)',
                                  fontSize: 12,
                                  fontWeight: 700,
                                  cursor: 'pointer',
                                  whiteSpace: 'nowrap',
                                }}
                              >
                                {rpm}
                              </button>
                            </td>
                            {ecu.loadAxis.map((_, ci) => {
                              const rawVal = current2DGrid[ri]?.[ci] ?? 0;
                              const stockVal = stock2DGrid?.[ri]?.[ci] ?? rawVal;
                              const deltaSi = rawVal - stockVal;
                              const isModified = Math.abs(deltaSi) > meta2d.modifiedEpsilon;
                              const isSel = isCellSelected(ri, ci);

                              const bgColor =
                                cellDisplayMode === 'delta'
                                  ? deltaTint(
                                      deltaSi,
                                      gridStats.maxAbsDelta,
                                      meta2d.modifiedEpsilon,
                                    )
                                  : heatTint(rawVal, gridStats.min, gridStats.max);

                              const cellText =
                                cellDisplayMode === 'delta'
                                  ? isModified
                                    ? meta2d.formatDelta(deltaSi)
                                    : '0'
                                  : meta2d.format(rawVal);

                              return (
                                <td key={ci}>
                                  <button
                                    type="button"
                                    data-testid={`ecu-cell-${ri}-${ci}`}
                                    data-modified={isModified ? 'true' : 'false'}
                                    className={`ecu-cell-btn ${isSel ? 'selected' : ''}`}
                                    style={{
                                      position: 'relative',
                                      background: bgColor,
                                      color:
                                        cellDisplayMode === 'delta' && !isModified
                                          ? 'var(--ink-muted)'
                                          : 'var(--ink-primary)',
                                    }}
                                    onClick={() => selectSingleCell(ri, ci)}
                                  >
                                    {cellText}
                                    {isModified && (
                                      <span
                                        aria-hidden="true"
                                        style={{
                                          position: 'absolute',
                                          top: 4,
                                          right: 4,
                                          width: 5,
                                          height: 5,
                                          borderRadius: '50%',
                                          background:
                                            deltaSi > 0
                                              ? 'var(--accent-amber)'
                                              : 'var(--accent-cyan)',
                                        }}
                                      />
                                    )}
                                  </button>
                                </td>
                              );
                            })}
                          </tr>
                        );
                      })}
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
                  selectedCell={{ r: clampedActiveR, c: clampedActiveC }}
                  onSelectCell={(r, c) => selectSingleCell(r, c)}
                  dragHint={dict.ecu.dragHint3d}
                />
              )}

              {/* Selected Cell / Multi-Cell Precision Editor Toolbar */}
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
                    <strong style={{ color: 'var(--accent-amber)' }} data-testid="ecu-selection-label">
                      {selectionSummaryLabel}
                    </strong>
                  </span>
                  <span data-testid="ecu-selected-cell-value">
                    {dict.ecu.cellEditor.valueLabel}:{' '}
                    <strong style={{ color: 'var(--accent-cyan)' }}>
                      {meta2d.format(selectedRawVal)} {meta2d.unit}
                    </strong>
                    {Math.abs(selectedDeltaSi) > meta2d.modifiedEpsilon && (
                      <span
                        style={{
                          marginLeft: 8,
                          fontSize: 12,
                          color:
                            selectedDeltaSi > 0 ? '#fcd34d' : '#7dd3fc',
                        }}
                      >
                        (Δ {meta2d.formatDelta(selectedDeltaSi)} {meta2d.unit} · {copy.stockRef}{' '}
                        {meta2d.format(selectedStockVal)})
                      </span>
                    )}
                  </span>
                </div>

                <div className="btn-row">
                  <button
                    type="button"
                    id="btn-ecu-cell-down-5"
                    className="btn btn-sm"
                    onClick={() => mutateSelectedCells(-0.05)}
                  >
                    {meta2d.steps.coarseDown}
                  </button>
                  <button
                    type="button"
                    id="btn-ecu-cell-down-1"
                    className="btn btn-sm"
                    onClick={() => mutateSelectedCells(-0.01)}
                  >
                    {meta2d.steps.fineDown}
                  </button>
                  <button
                    type="button"
                    id="btn-ecu-cell-up-1"
                    className="btn btn-sm"
                    onClick={() => mutateSelectedCells(0.01)}
                  >
                    {meta2d.steps.fineUp}
                  </button>
                  <button
                    type="button"
                    id="btn-ecu-cell-up-5"
                    className="btn btn-sm btn-primary"
                    onClick={() => mutateSelectedCells(0.05)}
                  >
                    {meta2d.steps.coarseUp}
                  </button>
                  <button
                    type="button"
                    id="btn-ecu-smooth"
                    className="btn btn-sm"
                    onClick={smoothSelectedCells}
                  >
                    {smoothButtonLabel}
                  </button>
                  <button
                    type="button"
                    id="btn-ecu-reset-selection"
                    className="btn btn-sm"
                    disabled={!gridStats.selectedHasModified}
                    onClick={resetSelectedCells}
                  >
                    {copy.resetSel}
                  </button>
                  <button
                    type="button"
                    id="btn-ecu-scale-down"
                    className="btn btn-sm"
                    onClick={() => scaleWholeMap('down')}
                  >
                    {meta2d.steps.allDown}
                  </button>
                  <button
                    type="button"
                    id="btn-ecu-scale-up"
                    className="btn btn-sm"
                    onClick={() => scaleWholeMap('up')}
                  >
                    {meta2d.steps.allUp}
                  </button>
                </div>

                <p className="field-hint">{copy.kbHint}</p>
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
                {dict.ecu.derating.enabled}:{' '}
                {ecu.thermalDerating.enabled ? dict.dyno.stateOn : dict.dyno.stateOff}
              </button>

              <PrecisionSlider
                id="slider-derate-coolant-start"
                label={dict.ecu.derating.coolantStart}
                value={Units.kelvinToCelsius(ecu.thermalDerating.coolantStartK)}
                min={90}
                max={115}
                step={1}
                unit="°C"
                onChange={(v) =>
                  commitEcu(
                    {
                      ...ecu,
                      enabled: true,
                      thermalDerating: {
                        ...ecu.thermalDerating,
                        coolantStartK: Units.celsiusToKelvin(v),
                      },
                    },
                    'derate-coolant-start',
                  )
                }
              />

              <PrecisionSlider
                id="slider-derate-coolant-max"
                label={dict.ecu.derating.coolantMax}
                value={Units.kelvinToCelsius(ecu.thermalDerating.coolantFullCutK)}
                min={102}
                max={130}
                step={1}
                unit="°C"
                onChange={(v) =>
                  commitEcu(
                    {
                      ...ecu,
                      enabled: true,
                      thermalDerating: {
                        ...ecu.thermalDerating,
                        coolantFullCutK: Math.max(
                          ecu.thermalDerating.coolantStartK + 4,
                          Units.celsiusToKelvin(v),
                        ),
                      },
                    },
                    'derate-coolant-max',
                  )
                }
              />

              <PrecisionSlider
                id="slider-derate-egt-start"
                label={dict.ecu.derating.egtStart}
                value={Units.kelvinToCelsius(ecu.thermalDerating.egtStartK)}
                min={650}
                max={980}
                step={10}
                unit="°C"
                onChange={(v) =>
                  commitEcu(
                    {
                      ...ecu,
                      enabled: true,
                      thermalDerating: {
                        ...ecu.thermalDerating,
                        egtStartK: Units.celsiusToKelvin(v),
                      },
                    },
                    'derate-egt-start',
                  )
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
                  commitEcu(
                    {
                      ...ecu,
                      enabled: true,
                      thermalDerating: {
                        ...ecu.thermalDerating,
                        coolantMaxCutFraction: Math.max(0.1, Math.min(0.65, 1 - v / 100)),
                        egtMaxCutFraction: Math.max(0.1, Math.min(0.65, 1 - v / 100)),
                      },
                    },
                    'derate-min-factor',
                  )
                }
              />
            </div>
          )}
        </div>

        {/* RIGHT: Live Engineering Consequence Panel & Ghost-Baseline Curve */}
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
                <span className="kpi-value" style={{ color: 'var(--accent-cyan)', fontSize: 17 }}>
                  {formatPowerDual(sweep.peakPower.powerW, units.power)}
                </span>
                <span className="kpi-sub mono" data-testid="ecu-delta-power">
                  Δ {formatSignedPowerDelta(deltaPowerW, units.power, 1)}
                </span>
              </div>

              <div className="kpi-card">
                <span className="kpi-label">{dict.ecu.impact.peakTorque}</span>
                <span className="kpi-value" style={{ color: 'var(--accent-amber)', fontSize: 17 }}>
                  {sweep.peakTorque.torqueNm.toFixed(0)} Nm
                </span>
                <span className="kpi-sub mono">
                  Δ {formatSigned(deltaTorqueNm, 0, 'Nm')}
                </span>
              </div>

              <div className="kpi-card">
                <span className="kpi-label">{dict.ecu.impact.bestBsfc}</span>
                <span
                  className="kpi-value"
                  style={{ color: 'var(--accent-emerald)', fontSize: 17 }}
                >
                  {formatBsfc(sweep.bestBsfc.bsfcKgPerJ)}
                </span>
                <span className="kpi-sub mono">
                  Δ {formatSigned(deltaBsfcGkWh, 1, 'g/kWh')}
                </span>
              </div>

              <div className="kpi-card">
                <span className="kpi-label">{dict.ecu.impact.maxPcp}</span>
                <span className="kpi-value" style={{ fontSize: 17 }}>
                  {formatPressure(sweep.maxPeakCylinderPressurePa, units.pressure, 0)}
                </span>
                <span className="kpi-sub mono" data-testid="ecu-delta-pcp">
                  Δ {formatSignedPressureDelta(deltaPcpPa, units.pressure, 1)}
                </span>
              </div>

              <div className="kpi-card">
                <span className="kpi-label">{dict.ecu.impact.maxEgt}</span>
                <span className="kpi-value" style={{ fontSize: 17 }}>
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
                    fontSize: 17,
                    color:
                      turboHealthLabel === copy.turboOk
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

              {/* Projected B10 Life Delta Card (Tuned vs Stock at Rated Load) */}
              <div
                className="kpi-card"
                data-testid="ecu-b10-card"
                style={{
                  gridColumn: '1 / -1',
                  display: 'flex',
                  flexDirection: 'row',
                  flexWrap: 'wrap',
                  justifyContent: 'space-between',
                  alignItems: 'center',
                  gap: 10,
                }}
              >
                <div style={{ display: 'flex', flexDirection: 'column', gap: 2 }}>
                  <span className="kpi-label">{dict.durability.labels.projectedB10}</span>
                  <span className="kpi-value" style={{ fontSize: 18, color: b10ValueColor }}>
                    {formatHours(b10Comparison.tunedH)}
                  </span>
                </div>

                <div
                  style={{
                    display: 'flex',
                    flexDirection: 'column',
                    alignItems: 'flex-end',
                    gap: 3,
                  }}
                >
                  <span
                    className="mono"
                    data-testid="ecu-b10-delta"
                    style={{ fontSize: 13, fontWeight: 700, color: b10DeltaColor }}
                  >
                    {b10Comparison.deltaH === null || Math.abs(b10Comparison.deltaH) < 1
                      ? copy.b10NoChange
                      : `Δ ${b10Comparison.deltaH > 0 ? '+' : '−'}${formatHours(Math.abs(b10Comparison.deltaH))}${
                          b10Comparison.pctDelta !== null
                            ? ` (${b10Comparison.pctDelta >= 0 ? '+' : ''}${b10Comparison.pctDelta.toFixed(0)}%)`
                            : ''
                        } ${copy.b10DeltaLabel}`}
                  </span>
                  <span className="kpi-sub">
                    {dict.durability.labels.limitingSubsystem}:{' '}
                    <strong style={{ color: 'var(--ink-primary)' }}>
                      {dict.durability.subsystems[b10Comparison.limitingComponent]}
                    </strong>
                  </span>
                </div>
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
            <PowerTorqueChart
              sweep={sweep}
              baselineSweep={stockChartBaseline}
              units={units}
              lang={resolvedLang}
              dict={dict}
            />
          </div>
        </div>
      </div>
    </div>
  );
};
