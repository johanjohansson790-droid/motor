import React from 'react';
import { EngineCrossSectionCanvas } from '../components/EngineCrossSectionCanvas';
import type { Dict } from '../i18n';
import { ENGINEERING_CHALLENGES, REFERENCE_ENGINES } from '../sim';
import type {
  ChallengeEvaluation,
  DynoSweepResult,
  EngineConfig,
} from '../sim/types';
import {
  formatBsfc,
  formatPowerDual,
  Units,
  type UnitPreferences,
} from '../utils/units';

export type NavSection =
  | 'home'
  | 'designer'
  | 'studio3d'
  | 'ecu'
  | 'library'
  | 'dyno'
  | 'vehicle'
  | 'compare'
  | 'challenges'
  | 'settings';

export interface HomeViewProps {
  dict: Dict;
  units: UnitPreferences;
  activeEngine: EngineConfig;
  activeSweep: DynoSweepResult;
  savedEngines: EngineConfig[];
  challengeResults: ChallengeEvaluation[];
  onNavigate: (section: NavSection) => void;
  onSelectEngine: (engine: EngineConfig, openIn?: NavSection) => void;
  onCreateBlankEngine: () => void;
}

export const HomeView: React.FC<HomeViewProps> = ({
  dict,
  units,
  activeEngine,
  activeSweep,
  savedEngines,
  challengeResults,
  onNavigate,
  onSelectEngine,
  onCreateBlankEngine,
}) => {
  const passedChallenges = challengeResults.filter((r) => r.allRequiredPassed).length;

  return (
    <div>
      <section className="hero-panel">
        <div>
          <h1 className="hero-headline">{dict.home.heroTitle}</h1>
          <p className="hero-copy">{dict.home.heroBody}</p>
          <div className="btn-row">
            <button
              type="button"
              id="btn-home-designer"
              className="btn btn-primary"
              onClick={() => onNavigate('designer')}
            >
              {dict.home.startSandbox}
            </button>
            <button
              type="button"
              id="btn-home-studio3d"
              className="btn btn-secondary"
              onClick={() => onNavigate('studio3d')}
            >
              {dict.home.openStudio3d}
            </button>
            <button
              type="button"
              id="btn-home-new-engine"
              className="btn"
              onClick={onCreateBlankEngine}
            >
              {dict.home.newFromScratch}
            </button>
            <button
              type="button"
              id="btn-home-ecu"
              className="btn"
              onClick={() => onNavigate('ecu')}
            >
              {dict.home.openEcu}
            </button>
            <button
              type="button"
              id="btn-home-dyno"
              className="btn"
              onClick={() => onNavigate('dyno')}
            >
              {dict.home.openDyno}
            </button>
            <button
              type="button"
              id="btn-home-vehicle"
              className="btn"
              onClick={() => onNavigate('vehicle')}
            >
              {dict.home.openVehicle}
            </button>
            <button
              type="button"
              id="btn-home-challenges"
              className="btn"
              onClick={() => onNavigate('challenges')}
            >
              {dict.home.openChallenges}
            </button>
          </div>
        </div>

        <div>
          <div
            style={{
              display: 'flex',
              justifyContent: 'space-between',
              alignItems: 'center',
              marginBottom: 8,
            }}
          >
            <span className="kpi-label">{dict.home.activeEngineLabel}</span>
            <span className="badge badge-amber">{activeEngine.name}</span>
          </div>
          <EngineCrossSectionCanvas config={activeEngine} previewRpm={1100} />
          <div
            className="mono"
            style={{
              display: 'flex',
              justifyContent: 'space-between',
              marginTop: 8,
              fontSize: 13,
              color: 'var(--ink-secondary)',
            }}
          >
            <span>
              {Units.m3ToLiters(activeSweep.geometry.totalDisplacementM3).toFixed(2)} L ·{' '}
              {activeEngine.layout}
            </span>
            <span style={{ color: 'var(--accent-cyan)', fontWeight: 700 }}>
              {formatPowerDual(activeSweep.peakPower.powerW, units.power)}
            </span>
            <span style={{ color: 'var(--accent-amber)', fontWeight: 700 }}>
              {activeSweep.peakTorque.torqueNm.toFixed(0)} Nm
            </span>
          </div>
        </div>
      </section>

      <div className="kpi-strip" style={{ marginBottom: 18 }}>
        <div className="kpi-card">
          <span className="kpi-label">{dict.home.quickStats.presets}</span>
          <span className="kpi-value">{REFERENCE_ENGINES.length}</span>
          <span className="kpi-sub">9 L – 17 L · 6 Bränslen / Fuels</span>
        </div>
        <div className="kpi-card">
          <span className="kpi-label">{dict.home.quickStats.challenges}</span>
          <span className="kpi-value">{ENGINEERING_CHALLENGES.length}</span>
          <span className="kpi-sub">
            {dict.home.quickStats.medals}: {passedChallenges}/{ENGINEERING_CHALLENGES.length}
          </span>
        </div>
        <div className="kpi-card">
          <span className="kpi-label">{dict.home.quickStats.savedBuilds}</span>
          <span className="kpi-value">{savedEngines.length}</span>
          <span className="kpi-sub">IndexedDB · Offline</span>
        </div>
        <div className="kpi-card">
          <span className="kpi-label">{dict.common.metrics.bsfc}</span>
          <span className="kpi-value">
            {formatBsfc(activeSweep.bestBsfc.bsfcKgPerJ)}
          </span>
          <span className="kpi-sub">
            BTE {(activeSweep.bestBsfc.brakeThermalEfficiency * 100).toFixed(1)} %
          </span>
        </div>
      </div>

      <div className="two-col-grid">
        <div className="panel">
          <div className="panel-header">
            <h2 className="panel-title">{dict.home.recentEnginesTitle}</h2>
            <button
              type="button"
              className="btn btn-sm"
              onClick={() => onNavigate('library')}
            >
              {dict.home.browsePresets}
            </button>
          </div>
          {savedEngines.length === 0 ? (
            <p style={{ color: 'var(--ink-secondary)', margin: '8px 0 0', fontSize: 14 }}>
              {dict.home.noSavedEngines}
            </p>
          ) : (
            <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
              {savedEngines.slice(0, 5).map((eng) => (
                <div
                  key={eng.id}
                  style={{
                    display: 'flex',
                    justifyContent: 'space-between',
                    alignItems: 'center',
                    gap: 10,
                    padding: '10px 12px',
                    borderRadius: 8,
                    background: 'var(--surface-inset)',
                    border: '1px solid var(--border-subtle)',
                  }}
                >
                  <div>
                    <div style={{ fontWeight: 700, fontSize: 14 }}>{eng.name}</div>
                    <div className="mono" style={{ fontSize: 12, color: 'var(--ink-secondary)' }}>
                      {eng.layout} · {(eng.boreM * 1000).toFixed(0)}×{(eng.strokeM * 1000).toFixed(0)} mm ·{' '}
                      CR {eng.compressionRatio.toFixed(1)}:1
                    </div>
                  </div>
                  <div style={{ display: 'flex', gap: 6 }}>
                    <button
                      type="button"
                      className="btn btn-sm"
                      onClick={() => onSelectEngine(eng, 'designer')}
                    >
                      {dict.nav.designer}
                    </button>
                    <button
                      type="button"
                      className="btn btn-sm btn-secondary"
                      onClick={() => onSelectEngine(eng, 'dyno')}
                    >
                      Dyno
                    </button>
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>

        <div className="panel">
          <div className="panel-header">
            <h2 className="panel-title">{dict.home.roadmapNoticeTitle}</h2>
            <span className="badge badge-info">Level 2 SI</span>
          </div>
          <p style={{ color: 'var(--ink-secondary)', fontSize: 14, margin: '0 0 12px' }}>
            {dict.home.roadmapNoticeBody}
          </p>
          <button
            type="button"
            className="btn btn-sm"
            onClick={() => onNavigate('settings')}
          >
            {dict.settings.limitationsTitle}
          </button>
        </div>
      </div>
    </div>
  );
};
