import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { Dict } from '../i18n';
import { detectGraphicsCapabilities } from '../renderer/graphicsCapabilities';
import { simClient } from '../sim/worker/simClient';
import {
  getStorageEstimate,
  type AppSettings,
  type LanguageCode,
  type StorageEstimate,
} from '../storage/database';
import type { PowerUnitPreference, PressureUnitPreference } from '../utils/units';

export interface SettingsViewProps {
  dict: Dict;
  settings: AppSettings;
  isOffline: boolean;
  swReady: boolean;
  onUpdateSettings: (next: AppSettings) => void;
  onExportBackup: () => void;
  onImportBackup: (jsonText: string) => void;
  onClearAll: () => void;
}

function formatStorageBytes(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes < 0) return '—';
  if (bytes < 1024) return `${Math.round(bytes)} B`;
  const kb = bytes / 1024;
  if (kb < 1024) return `${kb.toFixed(1)} KB`;
  const mb = kb / 1024;
  if (mb < 1024) return `${mb.toFixed(2)} MB`;
  const gb = mb / 1024;
  return `${gb.toFixed(2)} GB`;
}

export const SettingsView: React.FC<SettingsViewProps> = ({
  dict,
  settings,
  isOffline,
  swReady,
  onUpdateSettings,
  onExportBackup,
  onImportBackup,
  onClearAll,
}) => {
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const gfxCaps = useMemo(() => detectGraphicsCapabilities(), []);
  const [confirmingClear, setConfirmingClear] = useState<boolean>(false);
  const [storageEstimate, setStorageEstimate] = useState<StorageEstimate | null>(null);

  const workerActive = simClient.isUsingWorker();

  const refreshStorageEstimate = useCallback(() => {
    let active = true;
    void getStorageEstimate().then((estimate) => {
      if (active) {
        setStorageEstimate(estimate);
      }
    });
    return () => {
      active = false;
    };
  }, []);

  useEffect(() => {
    return refreshStorageEstimate();
  }, [refreshStorageEstimate]);

  const setLang = (language: LanguageCode) => {
    onUpdateSettings({ ...settings, language });
  };

  const setPowerUnit = (power: PowerUnitPreference) => {
    onUpdateSettings({ ...settings, units: { ...settings.units, power } });
  };

  const setPressureUnit = (pressure: PressureUnitPreference) => {
    onUpdateSettings({ ...settings, units: { ...settings.units, pressure } });
  };

  const handleFileChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    const reader = new FileReader();
    reader.onload = () => {
      if (typeof reader.result === 'string') {
        onImportBackup(reader.result);
        window.setTimeout(() => {
          void getStorageEstimate().then(setStorageEstimate);
        }, 300);
      }
    };
    reader.readAsText(file);
    e.target.value = '';
  };

  const handleConfirmClearAll = () => {
    setConfirmingClear(false);
    onClearAll();
    window.setTimeout(() => {
      void getStorageEstimate().then(setStorageEstimate);
    }, 300);
  };

  const storageUsagePct =
    storageEstimate && storageEstimate.quotaBytes > 0
      ? Math.min(100, (storageEstimate.usageBytes / storageEstimate.quotaBytes) * 100)
      : 0;
  const storageFillClass =
    storageUsagePct >= 90 ? 'critical' : storageUsagePct >= 70 ? 'warning' : 'ok';

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 16 }}>
      <div className="page-header">
        <div>
          <h1 className="page-title">{dict.settings.title}</h1>
        </div>
      </div>

      <div className="two-col-grid">
        {/* Preferences */}
        <div className="panel" style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
          <div className="field-group" style={{ marginBottom: 0 }}>
            <span className="field-label">{dict.settings.language}</span>
            <div className="segmented">
              <button
                type="button"
                id="btn-lang-sv"
                className={`segmented-btn ${settings.language === 'sv' ? 'active' : ''}`}
                onClick={() => setLang('sv')}
              >
                Svenska (SV)
              </button>
              <button
                type="button"
                id="btn-lang-en"
                className={`segmented-btn ${settings.language === 'en' ? 'active' : ''}`}
                onClick={() => setLang('en')}
              >
                English (EN)
              </button>
            </div>
          </div>

          <div className="field-group" style={{ marginBottom: 0 }}>
            <span className="field-label">{dict.settings.powerUnit}</span>
            <div className="segmented">
              <button
                type="button"
                className={`segmented-btn ${settings.units.power === 'hk' ? 'active' : ''}`}
                onClick={() => setPowerUnit('hk')}
              >
                {dict.settings.powerUnitHk}
              </button>
              <button
                type="button"
                className={`segmented-btn ${settings.units.power === 'kW' ? 'active' : ''}`}
                onClick={() => setPowerUnit('kW')}
              >
                {dict.settings.powerUnitKw}
              </button>
            </div>
          </div>

          <div className="field-group" style={{ marginBottom: 0 }}>
            <span className="field-label">{dict.settings.pressureUnit}</span>
            <div className="segmented">
              <button
                type="button"
                className={`segmented-btn ${settings.units.pressure === 'bar' ? 'active' : ''}`}
                onClick={() => setPressureUnit('bar')}
              >
                {dict.settings.pressureUnitBar}
              </button>
              <button
                type="button"
                className={`segmented-btn ${settings.units.pressure === 'MPa' ? 'active' : ''}`}
                onClick={() => setPressureUnit('MPa')}
              >
                {dict.settings.pressureUnitMpa}
              </button>
            </div>
          </div>
        </div>

        {/* PWA & Storage Backup */}
        <div className="panel" style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
          <div>
            <div className="panel-header">
              <h2 className="panel-title">{dict.settings.pwaTitle}</h2>
              <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
                <span className={`badge ${swReady ? 'badge-ok' : 'badge-neutral'}`}>
                  {swReady ? dict.app.offlineReady : 'SW'}
                </span>
                <span className={`badge ${isOffline ? 'badge-amber' : 'badge-info'}`}>
                  {isOffline ? dict.app.offlineMode : dict.app.onlineMode}
                </span>
                <span
                  data-testid="settings-worker-badge"
                  className={`badge ${workerActive ? 'badge-ok' : 'badge-neutral'}`}
                >
                  {workerActive ? dict.settings.workerStatusActive : dict.settings.workerStatusSync}
                </span>
              </div>
            </div>
            <p style={{ margin: 0, fontSize: 13, color: 'var(--ink-secondary)' }}>
              {dict.settings.pwaBody}
            </p>
          </div>

          {/* IndexedDB Storage Usage Meter */}
          <div
            data-testid="settings-storage-meter"
            style={{
              display: 'flex',
              flexDirection: 'column',
              gap: 6,
              padding: '10px 12px',
              borderRadius: 'var(--radius-sm)',
              background: 'var(--surface-inset)',
              border: '1px solid var(--border-subtle)',
            }}
          >
            <div
              style={{
                display: 'flex',
                justifyContent: 'space-between',
                alignItems: 'center',
                gap: 8,
                flexWrap: 'wrap',
              }}
            >
              <span className="kpi-label">{dict.settings.storageTitle}</span>
              <span className="mono" style={{ fontSize: 12, color: 'var(--ink-secondary)' }}>
                {dict.settings.storageUsed}:{' '}
                <strong style={{ color: 'var(--ink-primary)' }}>
                  {storageEstimate
                    ? `${formatStorageBytes(storageEstimate.usageBytes)} / ${formatStorageBytes(storageEstimate.quotaBytes)}`
                    : '—'}
                </strong>
                {storageEstimate && storageEstimate.quotaBytes > 0
                  ? ` (${storageUsagePct < 0.1 && storageEstimate.usageBytes > 0 ? '<0.1' : storageUsagePct.toFixed(1)}%)`
                  : ''}
              </span>
            </div>
            <div className="limit-bar-track">
              <div
                className={`limit-bar-fill ${storageFillClass}`}
                style={{
                  width: `${
                    storageEstimate && storageEstimate.usageBytes > 0
                      ? Math.max(2, storageUsagePct)
                      : 0
                  }%`,
                }}
              />
            </div>
          </div>

          <div style={{ borderTop: '1px solid var(--border-subtle)', paddingTop: 12 }}>
            <h2 className="panel-title" style={{ marginBottom: 10 }}>
              {dict.settings.backupTitle}
            </h2>
            <div className="btn-row">
              <button type="button" className="btn btn-secondary" onClick={onExportBackup}>
                {dict.settings.exportBackup}
              </button>
              <button
                type="button"
                className="btn"
                onClick={() => fileInputRef.current?.click()}
              >
                {dict.settings.importBackup}
              </button>
              <input
                ref={fileInputRef}
                type="file"
                accept="application/json,.json"
                style={{ display: 'none' }}
                onChange={handleFileChange}
              />
              {!confirmingClear && (
                <button
                  type="button"
                  id="btn-clear-data"
                  className="btn btn-danger"
                  onClick={() => setConfirmingClear(true)}
                >
                  {dict.settings.clearData}
                </button>
              )}
            </div>

            {confirmingClear && (
              <div
                role="alert"
                style={{
                  marginTop: 12,
                  padding: '12px',
                  borderRadius: 'var(--radius-sm)',
                  background: 'var(--accent-critical-soft)',
                  border: '1px solid rgba(239, 68, 68, 0.45)',
                  display: 'flex',
                  flexDirection: 'column',
                  gap: 10,
                }}
              >
                <div style={{ fontSize: 13, fontWeight: 700, color: '#fca5a5' }}>
                  {dict.settings.clearConfirmPrompt}
                </div>
                <div style={{ fontSize: 12.5, color: 'var(--ink-secondary)' }}>
                  {dict.settings.confirmClear}
                </div>
                <div className="btn-row">
                  <button
                    type="button"
                    id="btn-clear-data-confirm"
                    className="btn btn-danger"
                    onClick={handleConfirmClearAll}
                  >
                    {dict.settings.clearConfirmYes}
                  </button>
                  <button
                    type="button"
                    id="btn-clear-data-cancel"
                    className="btn"
                    onClick={() => setConfirmingClear(false)}
                  >
                    {dict.settings.clearConfirmCancel}
                  </button>
                </div>
              </div>
            )}
          </div>
        </div>
      </div>

      {/* 3D Graphics & Procedural Audio Hardware Status */}
      <div className="panel">
        <div className="panel-header" style={{ marginBottom: 0 }}>
          <h2 className="panel-title">{dict.settings.graphicsTitle}</h2>
          <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
            <span className={`badge ${gfxCaps.webgl2 ? 'badge-ok' : 'badge-warning'}`}>
              {gfxCaps.rendererLabel}
            </span>
            <span className={`badge ${gfxCaps.webgpu ? 'badge-info' : 'badge-neutral'}`}>
              {gfxCaps.webgpu ? dict.settings.webgpuDetected : dict.settings.webgl2Primary}
            </span>
            <span className="badge badge-info">{dict.settings.webAudioProcedural}</span>
            <span className={`badge ${workerActive ? 'badge-ok' : 'badge-neutral'}`}>
              {workerActive ? dict.settings.workerStatusActive : dict.settings.workerStatusSync}
            </span>
          </div>
        </div>
      </div>

      {/* Model Scope & Limitations */}
      <div className="panel" data-testid="model-limitations-panel">
        <div className="panel-header">
          <h2 className="panel-title">{dict.settings.limitationsTitle}</h2>
          <span className="badge badge-amber">{dict.settings.transparencyBadge}</span>
        </div>
        <ul
          style={{
            margin: 0,
            paddingLeft: 20,
            display: 'flex',
            flexDirection: 'column',
            gap: 8,
            color: 'var(--ink-secondary)',
            fontSize: 14,
          }}
        >
          {dict.settings.limitationsList.map((item, idx) => (
            <li key={idx}>{item}</li>
          ))}
        </ul>
      </div>

      {/* Transparent Roadmap (Phases 2–5) */}
      <div className="panel">
        <div className="panel-header">
          <h2 className="panel-title">{dict.settings.roadmapTitle}</h2>
          <span className="badge badge-info">ROADMAP.md</span>
        </div>
        <ul
          style={{
            margin: 0,
            paddingLeft: 20,
            display: 'flex',
            flexDirection: 'column',
            gap: 8,
            color: 'var(--ink-secondary)',
            fontSize: 14,
          }}
        >
          {dict.settings.roadmapItems.map((item, idx) => (
            <li key={idx}>{item}</li>
          ))}
        </ul>
      </div>
    </div>
  );
};
