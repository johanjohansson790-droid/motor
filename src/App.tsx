import React, { Suspense, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { KeyboardHelpModal } from './components/KeyboardHelpModal';
import { NAV_SHORTCUT_ORDER, useGlobalShortcuts } from './hooks/useGlobalShortcuts';
import { getDictionary } from './i18n';
import { mergeWearDelta, sanitizeWearState } from './sim/durability/wearModel';
import { runWotSweep } from './sim/dyno/dynamometer';
import {
  createCustomEngineFromPreset,
  REFERENCE_ENGINES,
} from './sim/presets/referenceEngines';
import type {
  ChallengeEvaluation,
  ComponentWearDelta,
  ComponentWearState,
  DynoTestRun,
  EngineConfig,
  RouteId,
  VehicleConfig,
  VehicleRunOptions,
  VehicleRunRecord,
  VehicleRunResult,
} from './sim/types';
import { simClient } from './sim/worker/simClient';
import {
  clearAllSavedData,
  DEFAULT_SETTINGS,
  deleteDynoRun,
  deleteSavedEngine,
  deleteVehicleRun,
  exportFullBackup,
  importFullBackup,
  listChallengeResults,
  listDynoRuns,
  listEngineWearRecords,
  listSavedEngines,
  listVehicleRuns,
  loadSettings,
  overhaulEngineWear,
  saveChallengeResult,
  saveDynoRun,
  saveEngine,
  saveEngineWear,
  saveSettings,
  saveVehicleRun,
  type AppSettings,
} from './storage/database';
import { downloadTextFile } from './utils/download';
import { formatPowerPrimary, Units } from './utils/units';
import { HomeView, type NavSection } from './views/HomeView';

// Route-level code splitting: HomeView stays eager; all other 9 views load on demand
const loadEngineDesignerView = () =>
  import('./views/EngineDesignerView').then((m) => ({ default: m.EngineDesignerView }));
const loadEngine3DStudioView = () =>
  import('./views/Engine3DStudioView').then((m) => ({ default: m.Engine3DStudioView }));
const loadEcuTuningView = () =>
  import('./views/EcuTuningView').then((m) => ({ default: m.EcuTuningView }));
const loadEngineLibraryView = () =>
  import('./views/EngineLibraryView').then((m) => ({ default: m.EngineLibraryView }));
const loadDynoLabView = () =>
  import('./views/DynoLabView').then((m) => ({ default: m.DynoLabView }));
const loadVehicleTestView = () =>
  import('./views/VehicleTestView').then((m) => ({ default: m.VehicleTestView }));
const loadComparisonView = () =>
  import('./views/ComparisonView').then((m) => ({ default: m.ComparisonView }));
const loadChallengesView = () =>
  import('./views/ChallengesView').then((m) => ({ default: m.ChallengesView }));
const loadSettingsView = () =>
  import('./views/SettingsView').then((m) => ({ default: m.SettingsView }));

const EngineDesignerView = React.lazy(loadEngineDesignerView);
const Engine3DStudioView = React.lazy(loadEngine3DStudioView);
const EcuTuningView = React.lazy(loadEcuTuningView);
const EngineLibraryView = React.lazy(loadEngineLibraryView);
const DynoLabView = React.lazy(loadDynoLabView);
const VehicleTestView = React.lazy(loadVehicleTestView);
const ComparisonView = React.lazy(loadComparisonView);
const ChallengesView = React.lazy(loadChallengesView);
const SettingsView = React.lazy(loadSettingsView);

const NAV_ICONS: Record<NavSection, React.ReactNode> = {
  home: (
    <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
      <path d="M3 10.5L12 3l9 7.5V20a1 1 0 0 1-1 1h-5.5v-6.5h-5V21H4a1 1 0 0 1-1-1v-9.5Z" />
    </svg>
  ),
  designer: (
    <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
      <rect x="4" y="5" width="16" height="14" rx="2" />
      <path d="M9 5v14M15 5v14M4 12h16" />
    </svg>
  ),
  studio3d: (
    <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
      <path d="M12 2.5L20.5 7v10L12 21.5 3.5 17V7L12 2.5Z" />
      <path d="M12 12l8.5-5M12 12v9.5M12 12L3.5 7" />
    </svg>
  ),
  ecu: (
    <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
      <rect x="6" y="6" width="12" height="12" rx="2" />
      <path d="M9 1v3m6-3v3M9 20v3m6-3v3M1 9h3m-3 6h3m16-6h3m-3 6h3M10 10h4v4h-4z" />
    </svg>
  ),
  library: (
    <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
      <path d="M4 6h16M4 12h16M4 18h10" />
    </svg>
  ),
  dyno: (
    <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
      <path d="M4 19h16M6 15l4-5 4 3 4-7" />
    </svg>
  ),
  vehicle: (
    <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
      <path d="M2 7h12v9H2z" />
      <path d="M14 10h4.5L22 13.5V16h-8" />
      <circle cx="6.5" cy="17.5" r="2" />
      <circle cx="17.5" cy="17.5" r="2" />
    </svg>
  ),
  compare: (
    <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
      <path d="M4 18V8m6 10V5m6 13v-7m4 7v-4" />
    </svg>
  ),
  challenges: (
    <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
      <path d="M8 21h8m-4-4v4m-5-17h10v5a5 5 0 0 1-10 0V4Zm-3 2h3m10 0h3" />
    </svg>
  ),
  settings: (
    <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
      <circle cx="12" cy="12" r="3" />
      <path d="M19.4 15a1.65 1.65 0 0 0 .33 1.82l.06.06a2 2 0 1 1-2.83 2.83l-.06-.06a1.65 1.65 0 0 0-1.82-.33 1.65 1.65 0 0 0-1 1.51V21a2 2 0 1 1-4 0v-.09a1.65 1.65 0 0 0-1-1.51 1.65 1.65 0 0 0-1.82.33l-.06.06a2 2 0 1 1-2.83-2.83l.06-.06a1.65 1.65 0 0 0 .33-1.82 1.65 1.65 0 0 0-1.51-1H3a2 2 0 1 1 0-4h.09a1.65 1.65 0 0 0 1.51-1 1.65 1.65 0 0 0-.33-1.82l-.06-.06a2 2 0 1 1 2.83-2.83l.06.06a1.65 1.65 0 0 0 1.82.33h.01a1.65 1.65 0 0 0 1-1.51V3a2 2 0 1 1 4 0v.09a1.65 1.65 0 0 0 1 1.51 1.65 1.65 0 0 0 1.82-.33l.06-.06a2 2 0 1 1 2.83 2.83l-.06.06a1.65 1.65 0 0 0-.33 1.82v.01a1.65 1.65 0 0 0 1.51 1H21a2 2 0 1 1 0 4h-.09a1.65 1.65 0 0 0-1.51 1Z" />
    </svg>
  ),
};

export interface AppProps {
  swReady: boolean;
}

function buildWearMap(
  records: Array<{ engineId: string; wear: ComponentWearState }>,
): Record<string, ComponentWearState> {
  const map: Record<string, ComponentWearState> = {};
  for (const rec of records) {
    map[rec.engineId] = sanitizeWearState(rec.wear);
  }
  return map;
}

function isQuotaError(err: unknown): boolean {
  if (!(err instanceof Error)) return false;
  return (
    err.name === 'QuotaExceededError' ||
    err.name === 'NS_ERROR_DOM_QUOTA_REACHED' ||
    err.message.toLowerCase().includes('quota')
  );
}

const ViewLoadingFallback: React.FC<{ label: string }> = ({ label }) => (
  <div
    className="panel"
    role="status"
    aria-live="polite"
    style={{
      minHeight: 220,
      display: 'flex',
      flexDirection: 'column',
      alignItems: 'center',
      justifyContent: 'center',
      gap: 12,
      background: 'var(--surface-panel)',
      borderColor: 'var(--border-subtle)',
    }}
  >
    <div
      style={{
        width: 36,
        height: 36,
        borderRadius: '50%',
        border: '3px solid rgba(56, 189, 248, 0.2)',
        borderTopColor: 'var(--accent-cyan)',
        borderRightColor: 'var(--accent-amber)',
      }}
    />
    <span className="mono" style={{ fontSize: 13, color: 'var(--ink-secondary)' }}>
      {label}
    </span>
  </div>
);

export const App: React.FC<AppProps> = ({ swReady }) => {
  const [nav, setNav] = useState<NavSection>('home');
  const [settings, setSettings] = useState<AppSettings>(DEFAULT_SETTINGS);
  const [savedEngines, setSavedEngines] = useState<EngineConfig[]>([]);
  const [savedRuns, setSavedRuns] = useState<DynoTestRun[]>([]);
  const [vehicleRuns, setVehicleRuns] = useState<VehicleRunRecord[]>([]);
  const [engineWearMap, setEngineWearMap] = useState<Record<string, ComponentWearState>>({});
  const [challengeResults, setChallengeResults] = useState<ChallengeEvaluation[]>([]);
  const [activeEngine, setActiveEngine] = useState<EngineConfig>(() =>
    createCustomEngineFromPreset(REFERENCE_ENGINES[2]!, 'Custom HD-13 Diesel'),
  );
  const [hasUnsavedChanges, setHasUnsavedChanges] = useState<boolean>(false);
  const [compareIds, setCompareIds] = useState<string[]>(['ref-hd13-i6', 'ref-v8-16']);
  const [selectedDynoRunId, setSelectedDynoRunId] = useState<string | null>(null);
  const [selectedVehicleRunId, setSelectedVehicleRunId] = useState<string | null>(null);
  const [shortcutsOpen, setShortcutsOpen] = useState<boolean>(false);
  const [isOffline, setIsOffline] = useState<boolean>(
    typeof navigator !== 'undefined' ? !navigator.onLine : false,
  );
  const [toast, setToast] = useState<string | null>(null);

  const toastTimerRef = useRef<number | null>(null);
  const engineWearMapRef = useRef<Record<string, ComponentWearState>>({});
  engineWearMapRef.current = engineWearMap;

  const notify = useCallback((message: string) => {
    if (toastTimerRef.current !== null) {
      window.clearTimeout(toastTimerRef.current);
      toastTimerRef.current = null;
    }
    setToast(message);
    toastTimerRef.current = window.setTimeout(() => {
      setToast(null);
      toastTimerRef.current = null;
    }, 3000);
  }, []);

  useEffect(() => {
    return () => {
      if (toastTimerRef.current !== null) {
        window.clearTimeout(toastTimerRef.current);
        toastTimerRef.current = null;
      }
    };
  }, []);

  // Idle-prefetch EngineDesignerView after initial render so opening Designer feels instant
  useEffect(() => {
    if (typeof window === 'undefined') return;
    const win = window as Window & {
      requestIdleCallback?: (cb: () => void, opts?: { timeout?: number }) => number;
      cancelIdleCallback?: (id: number) => void;
    };
    if (typeof win.requestIdleCallback === 'function') {
      const idleId = win.requestIdleCallback(
        () => {
          void loadEngineDesignerView();
        },
        { timeout: 1500 },
      );
      return () => {
        win.cancelIdleCallback?.(idleId);
      };
    }
    const timerId = window.setTimeout(() => {
      void loadEngineDesignerView();
    }, 700);
    return () => {
      window.clearTimeout(timerId);
    };
  }, []);

  // Hydrate persisted state from IndexedDB on startup
  useEffect(() => {
    let mounted = true;
    Promise.all([
      loadSettings(),
      listSavedEngines(),
      listDynoRuns(),
      listChallengeResults(),
      listEngineWearRecords(),
      listVehicleRuns(),
    ])
      .then(([loadedSettings, engines, runs, challenges, wearRecords, vehRuns]) => {
        if (!mounted) return;
        setSettings(loadedSettings);
        setSavedEngines(engines);
        setSavedRuns(runs);
        setChallengeResults(challenges);
        const wearMap = buildWearMap(wearRecords);
        engineWearMapRef.current = wearMap;
        setEngineWearMap(wearMap);
        setVehicleRuns(vehRuns);

        if (loadedSettings.activeEngineId) {
          const all = [...engines, ...REFERENCE_ENGINES];
          const found = all.find((e) => e.id === loadedSettings.activeEngineId);
          if (found) {
            setActiveEngine(found);
          }
        } else if (engines.length > 0) {
          setActiveEngine(engines[0]!);
        }
      })
      .catch(() => {
        // Fallback to in-memory defaults if IndexedDB is blocked
      });

    return () => {
      mounted = false;
    };
  }, []);

  // Track online/offline status cleanly
  useEffect(() => {
    const onOnline = () => setIsOffline(false);
    const onOffline = () => setIsOffline(true);
    window.addEventListener('online', onOnline);
    window.addEventListener('offline', onOffline);
    return () => {
      window.removeEventListener('online', onOnline);
      window.removeEventListener('offline', onOffline);
    };
  }, []);

  const dict = useMemo(() => getDictionary(settings.language), [settings.language]);

  const notifyStorageError = useCallback(
    (err: unknown) => {
      notify(isQuotaError(err) ? dict.toasts.storageQuotaExceeded : dict.toasts.storageError);
    },
    [dict.toasts.storageError, dict.toasts.storageQuotaExceeded, notify],
  );

  const allEngines = useMemo(
    () => [...savedEngines, ...REFERENCE_ENGINES],
    [savedEngines],
  );

  const savedBaseline = useMemo<EngineConfig | undefined>(() => {
    const savedMatch = savedEngines.find((e) => e.id === activeEngine.id);
    if (savedMatch) return savedMatch;
    const presetMatch = REFERENCE_ENGINES.find((e) => e.id === activeEngine.id);
    return presetMatch;
  }, [savedEngines, activeEngine.id]);

  // Instant deterministic Level 1 WOT sweep for active engine
  const activeSweep = useMemo(() => runWotSweep(activeEngine), [activeEngine]);

  const handleUpdateSettings = useCallback(
    async (next: AppSettings) => {
      setSettings(next);
      try {
        await saveSettings(next);
      } catch (err) {
        notifyStorageError(err);
      }
    },
    [notifyStorageError],
  );

  const handleSelectEngine = useCallback(
    (engine: EngineConfig, openIn?: NavSection) => {
      setActiveEngine(engine);
      setHasUnsavedChanges(false);
      setSelectedDynoRunId(null);
      setSelectedVehicleRunId(null);
      void handleUpdateSettings({ ...settings, activeEngineId: engine.id });
      if (openIn) setNav(openIn);
    },
    [handleUpdateSettings, settings],
  );

  const handleCloneToDesigner = useCallback((presetOrEngine: EngineConfig) => {
    const cloned = createCustomEngineFromPreset(
      presetOrEngine,
      `${presetOrEngine.name} Mod`,
    );
    setActiveEngine(cloned);
    setHasUnsavedChanges(true);
    setNav('designer');
  }, []);

  const handleCreateBlankEngine = useCallback(() => {
    const blank = createCustomEngineFromPreset(
      REFERENCE_ENGINES[2]!,
      dict.app.newBlankEngineName,
    );
    setActiveEngine(blank);
    setHasUnsavedChanges(true);
    setNav('designer');
  }, [dict.app.newBlankEngineName]);

  const handleSaveEngine = useCallback(async () => {
    try {
      const target = activeEngine.isPreset
        ? createCustomEngineFromPreset(activeEngine, `${activeEngine.name} Custom`)
        : activeEngine;
      const saved = await saveEngine(target);
      setActiveEngine(saved);
      setHasUnsavedChanges(false);
      const updatedList = await listSavedEngines();
      setSavedEngines(updatedList);
      await handleUpdateSettings({ ...settings, activeEngineId: saved.id });
      notify(`${dict.app.saved}: ${saved.name}`);
    } catch (err) {
      notifyStorageError(err);
    }
  }, [activeEngine, dict.app.saved, handleUpdateSettings, notify, notifyStorageError, settings]);

  const handleSaveAsCopy = useCallback(async () => {
    try {
      const copy = createCustomEngineFromPreset(activeEngine, `${activeEngine.name} v2`);
      const saved = await saveEngine(copy);
      setActiveEngine(saved);
      setHasUnsavedChanges(false);
      setSavedEngines(await listSavedEngines());
      await handleUpdateSettings({ ...settings, activeEngineId: saved.id });
      notify(`${dict.app.saved}: ${saved.name}`);
    } catch (err) {
      notifyStorageError(err);
    }
  }, [activeEngine, dict.app.saved, handleUpdateSettings, notify, notifyStorageError, settings]);

  const handleDeleteSavedEngine = useCallback(
    async (id: string) => {
      try {
        await deleteSavedEngine(id);
        const updated = await listSavedEngines();
        setSavedEngines(updated);
        setEngineWearMap((prev) => {
          const next = { ...prev };
          delete next[id];
          engineWearMapRef.current = next;
          return next;
        });
        setCompareIds((prev) => prev.filter((x) => x !== id));
        if (activeEngine.id === id) {
          setActiveEngine(updated[0] ?? REFERENCE_ENGINES[2]!);
          setHasUnsavedChanges(false);
        }
      } catch (err) {
        notifyStorageError(err);
      }
    },
    [activeEngine.id, notifyStorageError],
  );

  const handleApplyWearDelta = useCallback(
    (engineId: string, delta: ComponentWearDelta) => {
      const merged = mergeWearDelta(engineWearMapRef.current[engineId], delta);
      engineWearMapRef.current = { ...engineWearMapRef.current, [engineId]: merged };
      setEngineWearMap((prev) => ({
        ...prev,
        [engineId]: mergeWearDelta(prev[engineId], delta),
      }));
      void saveEngineWear(engineId, merged).catch((err) => {
        notifyStorageError(err);
      });
    },
    [notifyStorageError],
  );

  const handleSetWearState = useCallback(
    (engineId: string, nextWear: ComponentWearState) => {
      const sanitized = sanitizeWearState(nextWear);
      engineWearMapRef.current = { ...engineWearMapRef.current, [engineId]: sanitized };
      setEngineWearMap((prev) => ({ ...prev, [engineId]: sanitized }));
      void saveEngineWear(engineId, sanitized).catch((err) => {
        notifyStorageError(err);
      });
    },
    [notifyStorageError],
  );

  const handleOverhaulEngine = useCallback(
    async (engineId: string) => {
      try {
        const updatedRecord = await overhaulEngineWear(engineId);
        engineWearMapRef.current = {
          ...engineWearMapRef.current,
          [engineId]: updatedRecord.wear,
        };
        setEngineWearMap((prev) => ({ ...prev, [engineId]: updatedRecord.wear }));
        notify(dict.durability.labels.overhaulDone);
      } catch (err) {
        notifyStorageError(err);
      }
    },
    [dict.durability.labels.overhaulDone, notify, notifyStorageError],
  );

  const handleSaveDynoRun = useCallback(
    async (run: DynoTestRun) => {
      try {
        await saveDynoRun(run);
        setSavedRuns(await listDynoRuns());
        notify(`${dict.app.saved}: ${run.engineName}`);
      } catch (err) {
        notifyStorageError(err);
      }
    },
    [dict.app.saved, notify, notifyStorageError],
  );

  const handleDeleteDynoRun = useCallback(
    async (id: string) => {
      try {
        await deleteDynoRun(id);
        setSavedRuns(await listDynoRuns());
        setSelectedDynoRunId((prev) => (prev === id ? null : prev));
      } catch (err) {
        notifyStorageError(err);
      }
    },
    [notifyStorageError],
  );

  const handleRunVehicleSim = useCallback(
    async (
      engine: EngineConfig,
      vehicle: VehicleConfig,
      routeId: RouteId,
      options: VehicleRunOptions,
      recordWear = false,
    ): Promise<VehicleRunResult> => {
      const { onPhysicsStep: _unused, ...workerOpts } = options;
      const result = await simClient.runVehicleTestAsync(engine, vehicle, routeId, workerOpts);
      if (recordWear && result.wearDelta) {
        handleApplyWearDelta(engine.id, result.wearDelta);
      }
      return result;
    },
    [handleApplyWearDelta],
  );

  const handleSaveVehicleRun = useCallback(
    async (run: VehicleRunRecord) => {
      try {
        await saveVehicleRun(run);
        setVehicleRuns(await listVehicleRuns());
        notify(`${dict.toasts.vehicleRunSaved}: ${run.engineName}`);
      } catch (err) {
        notifyStorageError(err);
      }
    },
    [dict.toasts.vehicleRunSaved, notify, notifyStorageError],
  );

  const handleDeleteVehicleRun = useCallback(
    async (id: string) => {
      try {
        await deleteVehicleRun(id);
        setVehicleRuns(await listVehicleRuns());
        setSelectedVehicleRunId((prev) => (prev === id ? null : prev));
      } catch (err) {
        notifyStorageError(err);
      }
    },
    [notifyStorageError],
  );

  const handleRecordChallenge = useCallback(
    async (evaluation: ChallengeEvaluation) => {
      try {
        await saveChallengeResult(evaluation);
        setChallengeResults(await listChallengeResults());
      } catch (err) {
        notifyStorageError(err);
      }
    },
    [notifyStorageError],
  );

  const handleOpenDynoRun = useCallback(
    (run: DynoTestRun) => {
      const match = allEngines.find((e) => e.id === run.engineId);
      if (match) {
        setActiveEngine(match);
        setHasUnsavedChanges(false);
        void handleUpdateSettings({ ...settings, activeEngineId: match.id });
      }
      setSelectedDynoRunId(run.id);
      setNav('dyno');
    },
    [allEngines, handleUpdateSettings, settings],
  );

  const handleOpenVehicleRun = useCallback(
    (run: VehicleRunRecord) => {
      const match = allEngines.find((e) => e.id === run.engineId);
      if (match) {
        setActiveEngine(match);
        setHasUnsavedChanges(false);
        void handleUpdateSettings({ ...settings, activeEngineId: match.id });
      }
      setSelectedVehicleRunId(run.id);
      setNav('vehicle');
    },
    [allEngines, handleUpdateSettings, settings],
  );

  const handleToggleCompare = useCallback((id: string) => {
    setCompareIds((prev) => {
      if (prev.includes(id)) return prev.filter((x) => x !== id);
      if (prev.length >= 4) return prev;
      return [...prev, id];
    });
  }, []);

  const handleExportBackup = useCallback(async () => {
    try {
      const json = await exportFullBackup();
      downloadTextFile(
        `engine-works-backup-${new Date().toISOString().slice(0, 10)}.json`,
        json,
        'application/json',
      );
      notify(dict.toasts.backupExported);
    } catch (err) {
      notifyStorageError(err);
    }
  }, [dict.toasts.backupExported, notify, notifyStorageError]);

  const handleImportBackup = useCallback(
    async (jsonText: string) => {
      try {
        const summary = await importFullBackup(jsonText);
        const [engines, runs, challenges, wearRecords, vehRuns, loadedSettings] =
          await Promise.all([
            listSavedEngines(),
            listDynoRuns(),
            listChallengeResults(),
            listEngineWearRecords(),
            listVehicleRuns(),
            loadSettings(),
          ]);
        setSavedEngines(engines);
        setSavedRuns(runs);
        setChallengeResults(challenges);
        const wearMap = buildWearMap(wearRecords);
        engineWearMapRef.current = wearMap;
        setEngineWearMap(wearMap);
        setVehicleRuns(vehRuns);
        setSettings(loadedSettings);

        const allRestored = [...engines, ...REFERENCE_ENGINES];
        const nextActive =
          engines.find((e) => e.id === activeEngine.id) ??
          (loadedSettings.activeEngineId
            ? allRestored.find((e) => e.id === loadedSettings.activeEngineId)
            : undefined) ??
          allRestored.find((e) => e.id === activeEngine.id) ??
          engines[0] ??
          REFERENCE_ENGINES[2]!;
        setActiveEngine(nextActive);
        setHasUnsavedChanges(false);

        const restoredDict = getDictionary(loadedSettings.language);
        const importedMsg = restoredDict.toasts.backupImported
          .replace('{engines}', String(summary.enginesImported))
          .replace('{dynoRuns}', String(summary.dynoRunsImported))
          .replace('{vehicleRuns}', String(summary.vehicleRunsImported));
        notify(importedMsg);
      } catch (err) {
        if (isQuotaError(err)) {
          notify(dict.toasts.storageQuotaExceeded);
        } else {
          notify(dict.toasts.backupInvalid);
        }
      }
    },
    [activeEngine.id, dict.toasts.backupInvalid, dict.toasts.storageQuotaExceeded, notify],
  );

  const handleClearAll = useCallback(async () => {
    try {
      await clearAllSavedData();
      setSavedEngines([]);
      setSavedRuns([]);
      setVehicleRuns([]);
      engineWearMapRef.current = {};
      setEngineWearMap({});
      setChallengeResults([]);
      setSelectedDynoRunId(null);
      setSelectedVehicleRunId(null);
      setSettings(DEFAULT_SETTINGS);
      setActiveEngine(
        createCustomEngineFromPreset(REFERENCE_ENGINES[2]!, 'Custom HD-13 Diesel'),
      );
      setHasUnsavedChanges(false);
      notify(dict.toasts.allCleared);
    } catch (err) {
      notifyStorageError(err);
    }
  }, [dict.toasts.allCleared, notify, notifyStorageError]);

  useGlobalShortcuts({
    onNavigate: setNav,
    onSave: () => {
      void handleSaveEngine();
    },
    onToggleHelp: () => setShortcutsOpen((prev) => !prev),
    onCloseHelp: () => setShortcutsOpen(false),
    isHelpOpen: shortcutsOpen,
  });

  const loadingLabel =
    settings.language === 'sv' ? 'Laddar vy…' : 'Loading view…';

  return (
    <div className="app-shell">
      {/* Left Navigation Rail */}
      <aside className="nav-rail" aria-label="Main Navigation">
        <div className="brand-lockup">
          <img
            src="/icons/icon.svg"
            alt="Engine Works"
            className="brand-mark"
            width={36}
            height={36}
          />
          <div className="brand-text">
            <span className="brand-title">{dict.app.name}</span>
            <span className="brand-edition">{dict.app.edition}</span>
          </div>
        </div>

        <nav className="nav-items">
          {NAV_SHORTCUT_ORDER.map((id) => (
            <button
              key={id}
              type="button"
              id={`nav-${id}`}
              className={`nav-btn ${nav === id ? 'active' : ''}`}
              aria-current={nav === id ? 'page' : undefined}
              onClick={() => setNav(id)}
            >
              <span className="nav-icon">{NAV_ICONS[id]}</span>
              <span className="nav-label">{dict.nav[id]}</span>
            </button>
          ))}
        </nav>

        <div className="nav-footer">
          <span
            className={`badge ${
              isOffline ? 'badge-amber' : swReady ? 'badge-ok' : 'badge-neutral'
            }`}
          >
            {isOffline
              ? dict.app.offlineMode
              : swReady
                ? dict.app.offlineReady
                : dict.app.onlineMode}
          </span>
        </div>
      </aside>

      {/* Top Instrumentation Status Bar */}
      <header className="topbar">
        <div className="topbar-engine">
          <span className="topbar-engine-name" data-testid="topbar-engine-name">
            {activeEngine.name}
          </span>
          <div className="topbar-specs mono">
            <span className="spec-chip">
              {activeEngine.layout} ·{' '}
              <strong>
                {Units.m3ToLiters(activeSweep.geometry.totalDisplacementM3).toFixed(2)} L
              </strong>
            </span>
            <span className="spec-chip">
              P:{' '}
              <strong style={{ color: 'var(--accent-cyan)' }}>
                {formatPowerPrimary(activeSweep.peakPower.powerW, settings.units.power)}
              </strong>
            </span>
            <span className="spec-chip">
              T:{' '}
              <strong style={{ color: 'var(--accent-amber)' }}>
                {activeSweep.peakTorque.torqueNm.toFixed(0)} Nm
              </strong>
            </span>
          </div>
        </div>

        <div className="topbar-actions">
          {hasUnsavedChanges && (
            <>
              <span className="badge badge-amber" data-testid="topbar-unsaved-badge">
                {dict.app.unsavedChanges}
              </span>
              <button
                type="button"
                id="btn-topbar-save"
                className="btn btn-sm btn-primary"
                onClick={() => {
                  void handleSaveEngine();
                }}
              >
                {dict.designer.saveEngine}
              </button>
            </>
          )}
          <button
            type="button"
            id="btn-shortcuts-help"
            className="btn btn-sm mono"
            onClick={() => setShortcutsOpen((prev) => !prev)}
            aria-label={
              settings.language === 'sv'
                ? 'Tangentbordsgenvägar (?)'
                : 'Keyboard Shortcuts (?)'
            }
            aria-haspopup="dialog"
            aria-expanded={shortcutsOpen}
            style={{ minWidth: 44, padding: '0 10px' }}
          >
            ?
          </button>
          <button
            type="button"
            id="btn-quick-lang"
            className="btn btn-sm"
            onClick={() =>
              void handleUpdateSettings({
                ...settings,
                language: settings.language === 'sv' ? 'en' : 'sv',
              })
            }
          >
            {settings.language.toUpperCase()}
          </button>
        </div>
      </header>

      {/* Main Workspace */}
      <main className="main-stage">
        {nav === 'home' ? (
          <HomeView
            dict={dict}
            units={settings.units}
            activeEngine={activeEngine}
            activeSweep={activeSweep}
            savedEngines={savedEngines}
            challengeResults={challengeResults}
            wearState={engineWearMap[activeEngine.id]}
            savedRuns={savedRuns}
            vehicleRuns={vehicleRuns}
            onNavigate={setNav}
            onSelectEngine={handleSelectEngine}
            onCreateBlankEngine={handleCreateBlankEngine}
            onOpenDynoRun={handleOpenDynoRun}
            onOpenVehicleRun={handleOpenVehicleRun}
          />
        ) : (
          <Suspense fallback={<ViewLoadingFallback label={loadingLabel} />}>
            {nav === 'designer' && (
              <EngineDesignerView
                lang={settings.language}
                dict={dict}
                units={settings.units}
                config={activeEngine}
                sweep={activeSweep}
                savedBaseline={savedBaseline}
                hasUnsavedChanges={hasUnsavedChanges}
                onChange={(next) => {
                  setActiveEngine(next);
                  setHasUnsavedChanges(true);
                }}
                onSave={() => {
                  void handleSaveEngine();
                }}
                onSaveAsCopy={() => {
                  void handleSaveAsCopy();
                }}
                onSendToDyno={() => setNav('dyno')}
                onOpenEcu={() => setNav('ecu')}
                onResetNew={handleCreateBlankEngine}
              />
            )}

            {nav === 'studio3d' && (
              <Engine3DStudioView
                lang={settings.language}
                dict={dict}
                units={settings.units}
                allEngines={allEngines}
                activeEngine={activeEngine}
                wearState={engineWearMap[activeEngine.id]}
                onSelectEngine={(eng) => handleSelectEngine(eng)}
              />
            )}

            {nav === 'ecu' && (
              <EcuTuningView
                lang={settings.language}
                dict={dict}
                units={settings.units}
                config={activeEngine}
                sweep={activeSweep}
                hasUnsavedChanges={hasUnsavedChanges}
                onChange={(next) => {
                  setActiveEngine(next);
                  setHasUnsavedChanges(true);
                }}
                onSave={() => {
                  void handleSaveEngine();
                }}
              />
            )}

            {nav === 'library' && (
              <EngineLibraryView
                dict={dict}
                units={settings.units}
                savedEngines={savedEngines}
                compareIds={compareIds}
                engineWearMap={engineWearMap}
                onCloneToDesigner={handleCloneToDesigner}
                onOpenSavedInDesigner={(eng) => handleSelectEngine(eng, 'designer')}
                onOpenInDyno={(eng) => handleSelectEngine(eng, 'dyno')}
                onOpen3D={(eng) => handleSelectEngine(eng, 'studio3d')}
                onOpenVehicle={(eng) => handleSelectEngine(eng, 'vehicle')}
                onToggleCompare={handleToggleCompare}
                onDeleteSaved={(id) => {
                  void handleDeleteSavedEngine(id);
                }}
                onOverhaul={(id) => {
                  void handleOverhaulEngine(id);
                }}
                onCreateNew={handleCreateBlankEngine}
              />
            )}

            {nav === 'dyno' && (
              <DynoLabView
                lang={settings.language}
                dict={dict}
                units={settings.units}
                allEngines={allEngines}
                activeEngine={activeEngine}
                savedRuns={savedRuns}
                initialRunId={selectedDynoRunId}
                wearState={engineWearMap[activeEngine.id]}
                onSelectEngine={(eng) => handleSelectEngine(eng)}
                onSaveRun={(run) => {
                  void handleSaveDynoRun(run);
                }}
                onDeleteRun={(id) => {
                  void handleDeleteDynoRun(id);
                }}
                onApplyWearDelta={handleApplyWearDelta}
                onSetWearState={handleSetWearState}
                onOverhaul={(id) => {
                  void handleOverhaulEngine(id);
                }}
                onNotify={notify}
              />
            )}

            {nav === 'vehicle' && (
              <VehicleTestView
                lang={settings.language}
                units={settings.units}
                allEngines={allEngines}
                activeEngine={activeEngine}
                savedRuns={vehicleRuns}
                initialRunId={selectedVehicleRunId}
                onSelectEngine={(eng) => handleSelectEngine(eng)}
                onSaveRun={(run) => {
                  void handleSaveVehicleRun(run);
                }}
                onDeleteRun={(id) => {
                  void handleDeleteVehicleRun(id);
                }}
                onNotify={notify}
                onRunSimulation={handleRunVehicleSim}
              />
            )}

            {nav === 'compare' && (
              <ComparisonView
                lang={settings.language}
                dict={dict}
                units={settings.units}
                allEngines={allEngines}
                selectedIds={compareIds}
                onToggleId={handleToggleCompare}
              />
            )}

            {nav === 'challenges' && (
              <ChallengesView
                lang={settings.language}
                dict={dict}
                allEngines={allEngines}
                activeEngine={activeEngine}
                activeSweep={activeSweep}
                bestResults={challengeResults}
                onSelectEngine={(eng) => handleSelectEngine(eng)}
                onOpenInDesigner={(eng) =>
                  eng.isPreset
                    ? handleCloneToDesigner(eng)
                    : handleSelectEngine(eng, 'designer')
                }
                onRecordEvaluation={(evaluation) => {
                  void handleRecordChallenge(evaluation);
                }}
              />
            )}

            {nav === 'settings' && (
              <SettingsView
                dict={dict}
                settings={settings}
                isOffline={isOffline}
                swReady={swReady}
                onUpdateSettings={(next) => {
                  void handleUpdateSettings(next);
                }}
                onExportBackup={() => {
                  void handleExportBackup();
                }}
                onImportBackup={(json) => {
                  void handleImportBackup(json);
                }}
                onClearAll={() => {
                  void handleClearAll();
                }}
              />
            )}
          </Suspense>
        )}
      </main>

      <KeyboardHelpModal
        isOpen={shortcutsOpen}
        lang={settings.language}
        dict={dict}
        onClose={() => setShortcutsOpen(false)}
      />

      {/* Persistently mounted ARIA live region for screen-reader toast announcements */}
      <div role="status" aria-live="polite" aria-atomic="true">
        {toast && <div className="toast">{toast}</div>}
      </div>
    </div>
  );
};
