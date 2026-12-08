import React, { useMemo, useRef } from 'react';
import type { Dict } from '../i18n';
import { detectGraphicsCapabilities } from '../renderer/graphicsCapabilities';
import type { AppSettings, LanguageCode } from '../storage/database';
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
      }
    };
    reader.readAsText(file);
    e.target.value = '';
  };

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
                hk (Metrisk hästkraft)
              </button>
              <button
                type="button"
                className={`segmented-btn ${settings.units.power === 'kW' ? 'active' : ''}`}
                onClick={() => setPowerUnit('kW')}
              >
                kW (Kilowatt)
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
                bar
              </button>
              <button
                type="button"
                className={`segmented-btn ${settings.units.pressure === 'MPa' ? 'active' : ''}`}
                onClick={() => setPressureUnit('MPa')}
              >
                MPa
              </button>
            </div>
          </div>
        </div>

        {/* PWA & Storage Backup */}
        <div className="panel" style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
          <div>
            <div className="panel-header">
              <h2 className="panel-title">{dict.settings.pwaTitle}</h2>
              <div style={{ display: 'flex', gap: 6 }}>
                <span className={`badge ${swReady ? 'badge-ok' : 'badge-neutral'}`}>
                  {swReady ? dict.app.offlineReady : 'SW'}
                </span>
                <span className={`badge ${isOffline ? 'badge-amber' : 'badge-info'}`}>
                  {isOffline ? dict.app.offlineMode : dict.app.onlineMode}
                </span>
              </div>
            </div>
            <p style={{ margin: 0, fontSize: 13, color: 'var(--ink-secondary)' }}>
              {dict.settings.pwaBody}
            </p>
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
              <button
                type="button"
                className="btn btn-danger"
                onClick={() => {
                  if (window.confirm(dict.settings.confirmClear)) {
                    onClearAll();
                  }
                }}
              >
                {dict.settings.clearData}
              </button>
            </div>
          </div>
        </div>
      </div>

      {/* 3D Graphics & Procedural Audio Hardware Status */}
      <div className="panel">
        <div className="panel-header">
          <h2 className="panel-title">{dict.settings.graphicsTitle}</h2>
          <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
            <span className={`badge ${gfxCaps.webgl2 ? 'badge-ok' : 'badge-warning'}`}>
              {gfxCaps.rendererLabel}
            </span>
            <span className={`badge ${gfxCaps.webgpu ? 'badge-info' : 'badge-neutral'}`}>
              {gfxCaps.webgpu ? 'WebGPU API Detected' : 'WebGL 2 Primary'}
            </span>
            <span className="badge badge-info">Web Audio Procedural</span>
          </div>
        </div>
      </div>

      {/* Model Scope & Limitations */}
      <div className="panel" data-testid="model-limitations-panel">
        <div className="panel-header">
          <h2 className="panel-title">{dict.settings.limitationsTitle}</h2>
          <span className="badge badge-amber">Transparens · Level 1 + 2</span>
        </div>
        <ul style={{ margin: 0, paddingLeft: 20, display: 'flex', flexDirection: 'column', gap: 8, color: 'var(--ink-secondary)', fontSize: 14 }}>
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
        <ul style={{ margin: 0, paddingLeft: 20, display: 'flex', flexDirection: 'column', gap: 8, color: 'var(--ink-secondary)', fontSize: 14 }}>
          {dict.settings.roadmapItems.map((item, idx) => (
            <li key={idx}>{item}</li>
          ))}
        </ul>
      </div>
    </div>
  );
};
