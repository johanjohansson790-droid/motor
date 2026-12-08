import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { getDictionary } from './i18n';
import {
  createCustomEngineFromPreset,
  mergeWearDelta,
  REFERENCE_ENGINES,
  runWotSweep,
  sanitizeWearState,
} from './sim';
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
import { formatPowerPrimary, Units } from './utils/units';
import { ChallengesView } from './views/ChallengesView';
import { ComparisonView } from './views/ComparisonView';
import { DynoLabView } from './views/DynoLabView';
import { EcuTuningView } from './views/EcuTuningView';
import { Engine3DStudioView } from './views/Engine3DStudioView';
import { EngineDesignerView } from './views/EngineDesignerView';
import { EngineLibraryView } from './views/EngineLibraryView';
import { HomeView, type NavSection } from './views/HomeView';
import { SettingsView } from './views/SettingsView';
import { VehicleTestView } from './views/VehicleTestView';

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
  const [compareIds, setCompareIds] = useState<string[]>([
    'ref-hd13-i6',
    'ref-v8-16',
  ]);
  const [isOffline, setIsOffline] = useState<boolean>(
    typeof navigator !== 'undefined' ? !navigator.onLine : false,
  );
  const [toast, setToast] = useState<string | null>(null);

  const notify = useCallback((message: string) => {
    setToast(message);
    window.setTimeout(() => {
      setToast((prev) => (prev === message ? null : prev));
    }, 2800);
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
        setEngineWearMap(buildWearMap(wearRecords));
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

  const allEngines = useMemo(
    () => [...savedEngines, ...REFERENCE_ENGINES],
    [savedEngines],
  );

  // Instant deterministic Level 1 WOT sweep for active engine
  const activeSweep = useMemo(() => runWotSweep(activeEngine), [activeEngine]);

  const handleUpdateSettings = async (next: AppSettings) => {
    setSettings(next);
    try {
      await saveSettings(next);
    } catch {
      // ignore storage errors
    }
  };

  const handleSelectEngine = (engine: EngineConfig, openIn?: NavSection) => {
    setActiveEngine(engine);
    setHasUnsavedChanges(false);
    handleUpdateSettings({ ...settings, activeEngineId: engine.id });
    if (openIn) setNav(openIn);
  };

  const handleCloneToDesigner = (presetOrEngine: EngineConfig) => {
    const cloned = createCustomEngineFromPreset(
      presetOrEngine,
      `${presetOrEngine.name} Mod`,
    );
    setActiveEngine(cloned);
    setHasUnsavedChanges(true);
    setNav('designer');
  };

  const handleCreateBlankEngine = () => {
    const blank = createCustomEngineFromPreset(
      REFERENCE_ENGINES[2]!,
      settings.language === 'sv' ? 'Ny HD-Diesel' : 'New HD Diesel',
    );
    setActiveEngine(blank);
    setHasUnsavedChanges(true);
    setNav('designer');
  };

  const handleSaveEngine = async () => {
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
  };

  const handleSaveAsCopy = async () => {
    const copy = createCustomEngineFromPreset(activeEngine, `${activeEngine.name} v2`);
    const saved = await saveEngine(copy);
    setActiveEngine(saved);
    setHasUnsavedChanges(false);
    setSavedEngines(await listSavedEngines());
    await handleUpdateSettings({ ...settings, activeEngineId: saved.id });
    notify(`${dict.app.saved}: ${saved.name}`);
  };

  const handleDeleteSavedEngine = async (id: string) => {
    await deleteSavedEngine(id);
    const updated = await listSavedEngines();
    setSavedEngines(updated);
    setEngineWearMap((prev) => {
      const next = { ...prev };
      delete next[id];
      return next;
    });
    setCompareIds((prev) => prev.filter((x) => x !== id));
    if (activeEngine.id === id) {
      setActiveEngine(updated[0] ?? REFERENCE_ENGINES[2]!);
    }
  };

  const handleApplyWearDelta = useCallback(
    (engineId: string, delta: ComponentWearDelta) => {
      setEngineWearMap((prev) => {
        const merged = mergeWearDelta(prev[engineId], delta);
        saveEngineWear(engineId, merged).catch(() => {
          // ignore storage errors
        });
        return { ...prev, [engineId]: merged };
      });
    },
    [],
  );

  const handleSetWearState = useCallback(
    (engineId: string, nextWear: ComponentWearState) => {
      const sanitized = sanitizeWearState(nextWear);
      setEngineWearMap((prev) => ({ ...prev, [engineId]: sanitized }));
      saveEngineWear(engineId, sanitized).catch(() => {
        // ignore storage errors
      });
    },
    [],
  );

  const handleOverhaulEngine = useCallback(
    async (engineId: string) => {
      try {
        const updatedRecord = await overhaulEngineWear(engineId);
        setEngineWearMap((prev) => ({ ...prev, [engineId]: updatedRecord.wear }));
        notify(dict.durability.labels.overhaulDone);
      } catch {
        // ignore storage errors
      }
    },
    [dict.durability.labels.overhaulDone, notify],
  );

  const handleSaveDynoRun = async (run: DynoTestRun) => {
    await saveDynoRun(run);
    setSavedRuns(await listDynoRuns());
    notify(`${dict.app.saved}: ${run.engineName}`);
  };

  const handleDeleteDynoRun = async (id: string) => {
    await deleteDynoRun(id);
    setSavedRuns(await listDynoRuns());
  };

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

  const handleSaveVehicleRun = async (run: VehicleRunRecord) => {
    await saveVehicleRun(run);
    setVehicleRuns(await listVehicleRuns());
    notify(`${dict.app.saved}: ${run.engineName}`);
  };

  const handleDeleteVehicleRun = async (id: string) => {
    await deleteVehicleRun(id);
    setVehicleRuns(await listVehicleRuns());
  };

  const handleRecordChallenge = async (evaluation: ChallengeEvaluation) => {
    await saveChallengeResult(evaluation);
    setChallengeResults(await listChallengeResults());
  };

  const handleToggleCompare = (id: string) => {
    setCompareIds((prev) => {
      if (prev.includes(id)) return prev.filter((x) => x !== id);
      if (prev.length >= 4) return prev;
      return [...prev, id];
    });
  };

  const handleExportBackup = async () => {
    const json = await exportFullBackup();
    const blob = new Blob([json], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `engine-works-backup-${new Date().toISOString().slice(0, 10)}.json`;
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 500);
    notify('Backup exported');
  };

  const handleImportBackup = async (jsonText: string) => {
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
      setEngineWearMap(buildWearMap(wearRecords));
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

      notify(
        `Imported ${summary.enginesImported} engines, ${summary.dynoRunsImported} dyno runs, ${summary.vehicleRunsImported} vehicle runs`,
      );
    } catch {
      notify('Invalid backup file');
    }
  };

  const handleClearAll = async () => {
    await clearAllSavedData();
    setSavedEngines([]);
    setSavedRuns([]);
    setVehicleRuns([]);
    setEngineWearMap({});
    setChallengeResults([]);
    setSettings(DEFAULT_SETTINGS);
    setActiveEngine(createCustomEngineFromPreset(REFERENCE_ENGINES[2]!, 'Custom HD-13 Diesel'));
    setHasUnsavedChanges(false);
    notify('All saved data cleared');
  };

  const navOrder: NavSection[] = [
    'home',
    'designer',
    'studio3d',
    'ecu',
    'library',
    'dyno',
    'vehicle',
    'compare',
    'challenges',
    'settings',
  ];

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
          {navOrder.map((id) => (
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
          <span className={`badge ${isOffline ? 'badge-amber' : swReady ? 'badge-ok' : 'badge-neutral'}`}>
            {isOffline ? dict.app.offlineMode : swReady ? dict.app.offlineReady : dict.app.onlineMode}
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
          <button
            type="button"
            id="btn-quick-lang"
            className="btn btn-sm"
            onClick={() =>
              handleUpdateSettings({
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
        {nav === 'home' && (
          <HomeView
            dict={dict}
            units={settings.units}
            activeEngine={activeEngine}
            activeSweep={activeSweep}
            savedEngines={savedEngines}
            challengeResults={challengeResults}
            onNavigate={setNav}
            onSelectEngine={handleSelectEngine}
            onCreateBlankEngine={handleCreateBlankEngine}
          />
        )}

        {nav === 'designer' && (
          <EngineDesignerView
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
            onSave={handleSaveEngine}
            onSaveAsCopy={handleSaveAsCopy}
            onSendToDyno={() => setNav('dyno')}
            onOpenEcu={() => setNav('ecu')}
            onResetNew={handleCreateBlankEngine}
          />
        )}

        {nav === 'studio3d' && (
          <Engine3DStudioView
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
            dict={dict}
            units={settings.units}
            config={activeEngine}
            sweep={activeSweep}
            hasUnsavedChanges={hasUnsavedChanges}
            onChange={(next) => {
              setActiveEngine(next);
              setHasUnsavedChanges(true);
            }}
            onSave={handleSaveEngine}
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
            onToggleCompare={handleToggleCompare}
            onDeleteSaved={handleDeleteSavedEngine}
            onOverhaul={handleOverhaulEngine}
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
            wearState={engineWearMap[activeEngine.id]}
            onSelectEngine={(eng) => handleSelectEngine(eng)}
            onSaveRun={handleSaveDynoRun}
            onDeleteRun={handleDeleteDynoRun}
            onApplyWearDelta={handleApplyWearDelta}
            onSetWearState={handleSetWearState}
            onOverhaul={handleOverhaulEngine}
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
            onSelectEngine={(eng) => handleSelectEngine(eng)}
            onSaveRun={handleSaveVehicleRun}
            onDeleteRun={handleDeleteVehicleRun}
            onNotify={notify}
            onRunSimulation={handleRunVehicleSim}
          />
        )}

        {nav === 'compare' && (
          <ComparisonView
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
            bestResults={challengeResults}
            onSelectEngine={(eng) => handleSelectEngine(eng)}
            onOpenInDesigner={(eng) =>
              eng.isPreset ? handleCloneToDesigner(eng) : handleSelectEngine(eng, 'designer')
            }
            onRecordEvaluation={handleRecordChallenge}
          />
        )}

        {nav === 'settings' && (
          <SettingsView
            dict={dict}
            settings={settings}
            isOffline={isOffline}
            swReady={swReady}
            onUpdateSettings={handleUpdateSettings}
            onExportBackup={handleExportBackup}
            onImportBackup={handleImportBackup}
            onClearAll={handleClearAll}
          />
        )}
      </main>

      {toast && (
        <div className="toast" role="status" aria-live="polite">
          {toast}
        </div>
      )}
    </div>
  );
};
