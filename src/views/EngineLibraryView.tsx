import React, { useMemo } from 'react';
import type { Dict } from '../i18n';
import { REFERENCE_ENGINES, runWotSweep, sanitizeWearState } from '../sim';
import type { ComponentWearState, EngineConfig, ProvenanceTag } from '../sim/types';
import {
  formatBsfc,
  formatHours,
  formatPowerDual,
  Units,
  type UnitPreferences,
} from '../utils/units';

export interface EngineLibraryViewProps {
  dict: Dict;
  units: UnitPreferences;
  savedEngines: EngineConfig[];
  compareIds: string[];
  engineWearMap?: Record<string, ComponentWearState>;
  onCloneToDesigner: (engine: EngineConfig) => void;
  onOpenSavedInDesigner: (engine: EngineConfig) => void;
  onOpenInDyno: (engine: EngineConfig) => void;
  onToggleCompare: (engineId: string) => void;
  onDeleteSaved: (engineId: string) => void;
  onOverhaul?: (engineId: string) => void;
  onCreateNew: () => void;
}

function provenanceBadgeClass(tag: ProvenanceTag): string {
  if (tag === 'verified') return 'badge-ok';
  if (tag === 'calibrated') return 'badge-info';
  if (tag === 'calculated') return 'badge-amber';
  return 'badge-neutral';
}

export const EngineLibraryView: React.FC<EngineLibraryViewProps> = ({
  dict,
  units,
  savedEngines,
  compareIds,
  engineWearMap = {},
  onCloneToDesigner,
  onOpenSavedInDesigner,
  onOpenInDyno,
  onToggleCompare,
  onDeleteSaved,
  onOverhaul,
  onCreateNew,
}) => {
  const presetSweeps = useMemo(
    () => REFERENCE_ENGINES.map((eng) => ({ eng, sweep: runWotSweep(eng) })),
    [],
  );

  const savedSweeps = useMemo(
    () => savedEngines.map((eng) => ({ eng, sweep: runWotSweep(eng) })),
    [savedEngines],
  );

  const renderDurabilityStrip = (eng: EngineConfig) => {
    const wear = sanitizeWearState(engineWearMap[eng.id]);
    const healthPct = Math.round(wear.overallHealthRatio * 100);
    const maxWear = 1 - wear.overallHealthRatio;
    const fillClass =
      wear.hasFailed
        ? 'failed'
        : maxWear >= 0.8
          ? 'critical'
          : maxWear >= 0.45
            ? 'worn'
            : 'healthy';
    const showOverhaul =
      Boolean(onOverhaul) && (wear.hasFailed || maxWear >= 0.005 || wear.operatingTimeS > 0);

    return (
      <div
        data-testid={`library-wear-${eng.id}`}
        style={{
          display: 'flex',
          flexDirection: 'column',
          gap: 6,
          padding: '8px 10px',
          borderRadius: 8,
          background: 'var(--surface-inset)',
          border: `1px solid ${wear.hasFailed ? 'rgba(239,68,68,0.45)' : 'var(--border-subtle)'}`,
        }}
      >
        <div
          className="mono"
          style={{
            display: 'flex',
            justifyContent: 'space-between',
            alignItems: 'center',
            gap: 8,
            fontSize: 11.5,
          }}
        >
          <span style={{ color: 'var(--ink-secondary)' }}>
            {dict.durability.labels.overallHealth}:{' '}
            <strong
              style={{
                color: wear.hasFailed
                  ? 'var(--accent-red)'
                  : fillClass === 'critical'
                    ? 'var(--accent-red)'
                    : fillClass === 'worn'
                      ? 'var(--accent-amber)'
                      : 'var(--accent-emerald)',
              }}
            >
              {healthPct}%
            </strong>
          </span>
          <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
            <span style={{ color: 'var(--ink-muted)' }}>
              {formatHours(wear.operatingHours)}
              {wear.accumulatedDistanceKm >= 0.1
                ? ` · ${wear.accumulatedDistanceKm.toFixed(0)} km`
                : ''}
            </span>
            {wear.hasFailed && (
              <span className="badge badge-critical">{dict.durability.statuses.failed}</span>
            )}
          </div>
        </div>
        <div className="wear-bar">
          <div
            className={`wear-fill ${fillClass}`}
            style={{ width: `${Math.min(100, Math.max(0, healthPct))}%` }}
          />
        </div>
        {showOverhaul && (
          <div style={{ display: 'flex', justifyContent: 'flex-end' }}>
            <button
              type="button"
              id={`btn-library-overhaul-${eng.id}`}
              className="btn btn-sm btn-secondary"
              onClick={() => onOverhaul?.(eng.id)}
            >
              {dict.durability.labels.overhaulBtn}
            </button>
          </div>
        )}
      </div>
    );
  };

  return (
    <div>
      <div className="page-header">
        <div>
          <h1 className="page-title">{dict.library.title}</h1>
          <p className="page-subtitle">{dict.library.presetsSub}</p>
        </div>
        <button type="button" className="btn btn-primary" onClick={onCreateNew}>
          {dict.library.createNew}
        </button>
      </div>

      {/* Custom Saved Builds */}
      <h2 className="panel-title" style={{ marginBottom: 10 }}>
        {dict.library.customHeading} ({savedEngines.length})
      </h2>
      {savedSweeps.length === 0 ? (
        <div className="panel" style={{ marginBottom: 22 }}>
          <p style={{ margin: 0, color: 'var(--ink-secondary)', fontSize: 14 }}>
            {dict.home.noSavedEngines}
          </p>
        </div>
      ) : (
        <div className="cards-grid" style={{ marginBottom: 24 }}>
          {savedSweeps.map(({ eng, sweep }) => {
            const inCompare = compareIds.includes(eng.id);
            return (
              <article key={eng.id} className="panel" style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', gap: 8 }}>
                  <div>
                    <h3 style={{ margin: 0, fontSize: 16, fontWeight: 700 }}>{eng.name}</h3>
                    <span className="mono" style={{ fontSize: 12, color: 'var(--ink-secondary)' }}>
                      {eng.layout} · {Units.m3ToLiters(sweep.geometry.totalDisplacementM3).toFixed(2)} L ·{' '}
                      {dict.designer.fuels[eng.fuelType]}
                    </span>
                  </div>
                  <span className={`badge ${sweep.overallStatus === 'critical' ? 'badge-critical' : sweep.overallStatus === 'warning' ? 'badge-warning' : 'badge-ok'}`}>
                    {sweep.overallStatus}
                  </span>
                </div>

                <div
                  className="mono"
                  style={{
                    display: 'grid',
                    gridTemplateColumns: 'repeat(3, 1fr)',
                    gap: 8,
                    padding: '10px',
                    borderRadius: 8,
                    background: 'var(--surface-inset)',
                    fontSize: 12,
                  }}
                >
                  <div>
                    <div className="kpi-label">{dict.common.metrics.power}</div>
                    <div style={{ color: 'var(--accent-cyan)', fontWeight: 700 }}>
                      {formatPowerDual(sweep.peakPower.powerW, units.power)}
                    </div>
                  </div>
                  <div>
                    <div className="kpi-label">{dict.common.metrics.torque}</div>
                    <div style={{ color: 'var(--accent-amber)', fontWeight: 700 }}>
                      {sweep.peakTorque.torqueNm.toFixed(0)} Nm
                    </div>
                  </div>
                  <div>
                    <div className="kpi-label">{dict.common.metrics.bsfc}</div>
                    <div style={{ color: 'var(--accent-emerald)', fontWeight: 700 }}>
                      {formatBsfc(sweep.bestBsfc.bsfcKgPerJ)}
                    </div>
                  </div>
                </div>

                {renderDurabilityStrip(eng)}

                <div className="btn-row" style={{ marginTop: 'auto' }}>
                  <button
                    type="button"
                    className="btn btn-sm btn-primary"
                    onClick={() => onOpenSavedInDesigner(eng)}
                  >
                    {dict.library.loadInDesigner}
                  </button>
                  <button
                    type="button"
                    className="btn btn-sm btn-secondary"
                    onClick={() => onOpenInDyno(eng)}
                  >
                    {dict.library.openInDyno}
                  </button>
                  <button
                    type="button"
                    className={`btn btn-sm ${inCompare ? 'btn-primary' : ''}`}
                    onClick={() => onToggleCompare(eng.id)}
                  >
                    {inCompare ? dict.library.inCompare : dict.library.addToCompare}
                  </button>
                  <button
                    type="button"
                    className="btn btn-sm btn-danger"
                    onClick={() => onDeleteSaved(eng.id)}
                  >
                    {dict.library.delete}
                  </button>
                </div>
              </article>
            );
          })}
        </div>
      )}

      {/* 8 Heavy Duty Reference Engines */}
      <h2 className="panel-title" style={{ marginBottom: 10 }}>
        {dict.library.presetsHeading}
      </h2>
      <div className="cards-grid">
        {presetSweeps.map(({ eng, sweep }) => {
          const inCompare = compareIds.includes(eng.id);
          const prov = eng.provenance;
          return (
            <article key={eng.id} className="panel" style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', gap: 8 }}>
                <div>
                  <h3 style={{ margin: 0, fontSize: 16, fontWeight: 700 }}>{eng.name}</h3>
                  <span className="mono" style={{ fontSize: 12, color: 'var(--ink-secondary)' }}>
                    {eng.layout} · {Units.m3ToLiters(sweep.geometry.totalDisplacementM3).toFixed(2)} L ·{' '}
                    {(eng.boreM * 1000).toFixed(0)}×{(eng.strokeM * 1000).toFixed(0)} mm · CR {eng.compressionRatio.toFixed(1)}:1
                  </span>
                </div>
                <span className="badge badge-amber">{eng.layout}</span>
              </div>

              <p style={{ margin: 0, fontSize: 13, color: 'var(--ink-secondary)' }}>
                {eng.description}
              </p>

              <div
                className="mono"
                style={{
                  display: 'grid',
                  gridTemplateColumns: 'repeat(3, 1fr)',
                  gap: 8,
                  padding: '10px',
                  borderRadius: 8,
                  background: 'var(--surface-inset)',
                  fontSize: 12,
                }}
              >
                <div>
                  <div className="kpi-label">{dict.common.metrics.power}</div>
                  <div style={{ color: 'var(--accent-cyan)', fontWeight: 700 }}>
                    {formatPowerDual(sweep.peakPower.powerW, units.power)}
                  </div>
                </div>
                <div>
                  <div className="kpi-label">{dict.common.metrics.torque}</div>
                  <div style={{ color: 'var(--accent-amber)', fontWeight: 700 }}>
                    {sweep.peakTorque.torqueNm.toFixed(0)} Nm
                  </div>
                </div>
                <div>
                  <div className="kpi-label">{dict.common.metrics.bsfc}</div>
                  <div style={{ color: 'var(--accent-emerald)', fontWeight: 700 }}>
                    {formatBsfc(sweep.bestBsfc.bsfcKgPerJ)}
                  </div>
                </div>
              </div>

              {renderDurabilityStrip(eng)}

              {prov && (
                <div style={{ fontSize: 12, color: 'var(--ink-muted)', display: 'flex', flexDirection: 'column', gap: 6 }}>
                  <div>
                    <strong style={{ color: 'var(--ink-secondary)' }}>{prov.inspiration}</strong>
                  </div>
                  <div style={{ display: 'flex', flexWrap: 'wrap', gap: 5 }}>
                    <span className={`badge ${provenanceBadgeClass(prov.fieldTags.geometry)}`}>
                      {dict.library.provenanceFields.geometry}: {dict.library.provenanceLabels[prov.fieldTags.geometry]}
                    </span>
                    <span className={`badge ${provenanceBadgeClass(prov.fieldTags.outputTarget)}`}>
                      {dict.library.provenanceFields.outputTarget}: {dict.library.provenanceLabels[prov.fieldTags.outputTarget]}
                    </span>
                    <span className={`badge ${provenanceBadgeClass(prov.fieldTags.internalParameters)}`}>
                      {dict.library.provenanceFields.internalParameters}: {dict.library.provenanceLabels[prov.fieldTags.internalParameters]}
                    </span>
                  </div>
                </div>
              )}

              <div className="btn-row" style={{ marginTop: 'auto' }}>
                <button
                  type="button"
                  className="btn btn-sm btn-primary"
                  onClick={() => onCloneToDesigner(eng)}
                >
                  {dict.library.cloneToDesigner}
                </button>
                <button
                  type="button"
                  className="btn btn-sm btn-secondary"
                  onClick={() => onOpenInDyno(eng)}
                >
                  {dict.library.openInDyno}
                </button>
                <button
                  type="button"
                  className={`btn btn-sm ${inCompare ? 'btn-primary' : ''}`}
                  onClick={() => onToggleCompare(eng.id)}
                >
                  {inCompare ? dict.library.inCompare : dict.library.addToCompare}
                </button>
              </div>
            </article>
          );
        })}
      </div>
    </div>
  );
};
