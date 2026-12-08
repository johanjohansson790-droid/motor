import React, { useMemo, useState } from 'react';
import type { Dict } from '../i18n';
import { sanitizeWearState } from '../sim/durability/wearModel';
import { runWotSweep } from '../sim/dyno/dynamometer';
import { REFERENCE_ENGINES } from '../sim/presets/referenceEngines';
import type {
  ComponentWearState,
  DynoSweepResult,
  EngineConfig,
  EngineLayout,
  FuelType,
  ProvenanceTag,
} from '../sim/types';
import {
  formatBsfc,
  formatHours,
  formatKm,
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
  onOpen3D?: (engine: EngineConfig) => void;
  onOpenVehicle?: (engine: EngineConfig) => void;
  onToggleCompare: (engineId: string) => void;
  onDeleteSaved: (engineId: string) => void;
  onOverhaul?: (engineId: string) => void;
  onCreateNew: () => void;
}

type SourceFilter = 'all' | 'custom' | 'reference';
type SortKey = 'default' | 'power' | 'torque' | 'bsfc' | 'weight';

interface EngineSweepEntry {
  eng: EngineConfig;
  sweep: DynoSweepResult;
}

const FUEL_OPTIONS: readonly FuelType[] = [
  'diesel',
  'lng_dual_fuel',
  'gasoline',
  'ethanol_e85',
  'cng',
  'hydrogen',
] as const;

/**
 * Module-level cache for the 8 immutable Heavy Duty reference engine WOT sweeps.
 * Prevents redundant synchronous sweep recalculations on every mount.
 */
let cachedPresetSweeps: readonly EngineSweepEntry[] | null = null;

function getCachedPresetSweeps(): readonly EngineSweepEntry[] {
  if (!cachedPresetSweeps) {
    cachedPresetSweeps = REFERENCE_ENGINES.map((eng) => ({
      eng,
      sweep: runWotSweep(eng),
    }));
  }
  return cachedPresetSweeps;
}

function provenanceBadgeClass(tag: ProvenanceTag): string {
  if (tag === 'verified') return 'badge-ok';
  if (tag === 'calibrated') return 'badge-info';
  if (tag === 'calculated') return 'badge-amber';
  return 'badge-neutral';
}

type PresetCopyKey = keyof Dict['library']['presets'];

function getLocalizedPresetCopy(
  dict: Dict,
  id: string,
): { description: string; inspiration: string } | null {
  if (Object.prototype.hasOwnProperty.call(dict.library.presets, id)) {
    return dict.library.presets[id as PresetCopyKey];
  }
  return null;
}

function sortEntries(entries: EngineSweepEntry[], sortKey: SortKey): EngineSweepEntry[] {
  if (sortKey === 'default') return entries;
  return [...entries].sort((a, b) => {
    switch (sortKey) {
      case 'power':
        return b.sweep.peakPower.powerW - a.sweep.peakPower.powerW;
      case 'torque':
        return b.sweep.peakTorque.torqueNm - a.sweep.peakTorque.torqueNm;
      case 'bsfc': {
        const aVal = a.sweep.bestBsfc.bsfcKgPerJ ?? Number.POSITIVE_INFINITY;
        const bVal = b.sweep.bestBsfc.bsfcKgPerJ ?? Number.POSITIVE_INFINITY;
        return aVal - bVal;
      }
      case 'weight':
        return a.sweep.geometry.estimatedDryMassKg - b.sweep.geometry.estimatedDryMassKg;
    }
  });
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
  onOpen3D,
  onOpenVehicle,
  onToggleCompare,
  onDeleteSaved,
  onOverhaul,
  onCreateNew,
}) => {
  const [searchQuery, setSearchQuery] = useState<string>('');
  const [sourceFilter, setSourceFilter] = useState<SourceFilter>('all');
  const [fuelFilter, setFuelFilter] = useState<FuelType | 'all'>('all');
  const [layoutFilter, setLayoutFilter] = useState<EngineLayout | 'all'>('all');
  const [sortBy, setSortBy] = useState<SortKey>('default');
  const [pendingDeleteId, setPendingDeleteId] = useState<string | null>(null);

  const isSv = dict.nav.home === 'Verkstad';

  const presetSweeps = useMemo(() => getCachedPresetSweeps(), []);

  const savedSweeps = useMemo(
    () => savedEngines.map((eng) => ({ eng, sweep: runWotSweep(eng) })),
    [savedEngines],
  );

  const availableLayouts = useMemo(() => {
    const set = new Set<EngineLayout>(['I6', 'V8']);
    for (const eng of savedEngines) {
      set.add(eng.layout);
    }
    return Array.from(set);
  }, [savedEngines]);

  const matchesFilters = (entry: EngineSweepEntry): boolean => {
    const { eng } = entry;
    if (fuelFilter !== 'all' && eng.fuelType !== fuelFilter) return false;
    if (layoutFilter !== 'all' && eng.layout !== layoutFilter) return false;

    const q = searchQuery.trim().toLowerCase();
    if (!q) return true;

    const localized = getLocalizedPresetCopy(dict, eng.id);
    const haystack = [
      eng.name,
      eng.layout,
      dict.designer.fuels[eng.fuelType],
      dict.designer.aspirations[eng.aspiration],
      localized?.description ?? eng.description,
      localized?.inspiration ?? eng.provenance?.inspiration ?? '',
    ]
      .join(' ')
      .toLowerCase();
    return haystack.includes(q);
  };

  const filteredSaved = useMemo(() => {
    if (sourceFilter === 'reference') return [];
    return sortEntries(savedSweeps.filter(matchesFilters), sortBy);
  }, [savedSweeps, sourceFilter, fuelFilter, layoutFilter, searchQuery, sortBy, dict]);

  const filteredPresets = useMemo(() => {
    if (sourceFilter === 'custom') return [];
    return sortEntries(presetSweeps.filter(matchesFilters), sortBy);
  }, [presetSweeps, sourceFilter, fuelFilter, layoutFilter, searchQuery, sortBy, dict]);

  const hasActiveFilters =
    searchQuery.trim().length > 0 ||
    sourceFilter !== 'all' ||
    fuelFilter !== 'all' ||
    layoutFilter !== 'all' ||
    sortBy !== 'default';

  const handleResetFilters = () => {
    setSearchQuery('');
    setSourceFilter('all');
    setFuelFilter('all');
    setLayoutFilter('all');
    setSortBy('default');
  };

  const renderDurabilityStrip = (eng: EngineConfig) => {
    const wear = sanitizeWearState(engineWearMap[eng.id]);
    const healthPct = Math.round(wear.overallHealthRatio * 100);
    const maxWear = 1 - wear.overallHealthRatio;
    const fillClass = wear.hasFailed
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
                  ? 'var(--accent-critical)'
                  : fillClass === 'critical'
                    ? 'var(--accent-critical)'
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
                ? ` · ${formatKm(wear.accumulatedDistanceKm)}`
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

      {/* Search, Touch Filters & Sort Console */}
      <div
        className="panel"
        style={{
          marginBottom: 18,
          display: 'flex',
          flexDirection: 'column',
          gap: 12,
        }}
      >
        <div
          style={{
            display: 'flex',
            flexWrap: 'wrap',
            gap: 10,
            alignItems: 'center',
          }}
        >
          <div style={{ display: 'flex', gap: 6, alignItems: 'center', flex: '1 1 240px', minWidth: 0 }}>
            <input
              id="input-library-search"
              type="search"
              className="text-input"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder={
                isSv
                  ? 'Sök namn, bränsle, konfiguration...'
                  : 'Search name, fuel, configuration...'
              }
              aria-label={isSv ? 'Sök motorer' : 'Search engines'}
            />
            {searchQuery.length > 0 && (
              <button
                type="button"
                id="btn-library-search-clear"
                className="btn btn-sm"
                onClick={() => setSearchQuery('')}
                aria-label={isSv ? 'Rensa sökning' : 'Clear search'}
                style={{ minWidth: 44 }}
              >
                ×
              </button>
            )}
          </div>

          <select
            id="select-library-sort"
            className="select-input"
            value={sortBy}
            onChange={(e) => setSortBy(e.target.value as SortKey)}
            aria-label={isSv ? 'Sortera motorer' : 'Sort engines'}
            style={{ flex: '0 1 230px', minWidth: 180, width: 'auto' }}
          >
            <option value="default">
              {isSv ? 'Sortering: Standard' : 'Sort: Default'}
            </option>
            <option value="power">
              {isSv ? `Sortering: ${dict.common.metrics.power}` : `Sort: ${dict.common.metrics.power}`}
            </option>
            <option value="torque">
              {isSv ? `Sortering: ${dict.common.metrics.torque}` : `Sort: ${dict.common.metrics.torque}`}
            </option>
            <option value="bsfc">
              {isSv ? `Sortering: ${dict.common.metrics.bsfc}` : `Sort: ${dict.common.metrics.bsfc}`}
            </option>
            <option value="weight">
              {isSv
                ? `Sortering: ${dict.common.metrics.dryMass}`
                : `Sort: ${dict.common.metrics.dryMass}`}
            </option>
          </select>
        </div>

        {/* Source Filter Chips */}
        <div
          style={{
            display: 'flex',
            flexWrap: 'wrap',
            gap: 10,
            alignItems: 'center',
            justifyContent: 'space-between',
          }}
        >
          <div className="segmented" role="group" aria-label={isSv ? 'Motorkälla' : 'Engine source'}>
            <button
              type="button"
              id="btn-lib-source-all"
              className={`segmented-btn ${sourceFilter === 'all' ? 'active' : ''}`}
              onClick={() => setSourceFilter('all')}
            >
              {dict.challenges.filterAll} ({savedEngines.length + REFERENCE_ENGINES.length})
            </button>
            <button
              type="button"
              id="btn-lib-source-custom"
              className={`segmented-btn ${sourceFilter === 'custom' ? 'active' : ''}`}
              onClick={() => setSourceFilter('custom')}
            >
              {dict.home.quickStats.savedBuilds} ({savedEngines.length})
            </button>
            <button
              type="button"
              id="btn-lib-source-reference"
              className={`segmented-btn ${sourceFilter === 'reference' ? 'active' : ''}`}
              onClick={() => setSourceFilter('reference')}
            >
              {dict.home.quickStats.presets} ({REFERENCE_ENGINES.length})
            </button>
          </div>

          <div className="segmented" role="group" aria-label={dict.compare.layout}>
            <button
              type="button"
              id="btn-lib-layout-all"
              className={`segmented-btn ${layoutFilter === 'all' ? 'active' : ''}`}
              onClick={() => setLayoutFilter('all')}
            >
              {dict.compare.layout}: {dict.challenges.filterAll}
            </button>
            {availableLayouts.map((layout) => (
              <button
                key={layout}
                type="button"
                id={`btn-lib-layout-${layout}`}
                className={`segmented-btn ${layoutFilter === layout ? 'active' : ''}`}
                onClick={() => setLayoutFilter(layout)}
              >
                {layout}
              </button>
            ))}
          </div>
        </div>

        {/* Fuel Filter Chips */}
        <div
          style={{
            display: 'flex',
            flexWrap: 'wrap',
            gap: 8,
            alignItems: 'center',
            justifyContent: 'space-between',
          }}
        >
          <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6 }} role="group" aria-label={dict.compare.fuel}>
            <button
              type="button"
              id="btn-lib-fuel-all"
              className={`btn btn-sm ${fuelFilter === 'all' ? 'btn-secondary' : ''}`}
              onClick={() => setFuelFilter('all')}
            >
              {dict.compare.fuel}: {dict.challenges.filterAll}
            </button>
            {FUEL_OPTIONS.map((fuel) => (
              <button
                key={fuel}
                type="button"
                id={`btn-lib-fuel-${fuel}`}
                className={`btn btn-sm ${fuelFilter === fuel ? 'btn-secondary' : ''}`}
                onClick={() => setFuelFilter(fuel)}
              >
                {dict.designer.fuels[fuel].split(' (')[0]}
              </button>
            ))}
          </div>

          {hasActiveFilters && (
            <button
              type="button"
              id="btn-lib-reset-filters"
              className="btn btn-sm"
              onClick={handleResetFilters}
            >
              {isSv ? 'Återställ filter' : 'Reset Filters'}
            </button>
          )}
        </div>
      </div>

      {/* Custom Saved Builds */}
      {sourceFilter !== 'reference' && (
        <>
          <h2 className="panel-title" style={{ marginBottom: 10 }}>
            {dict.library.customHeading} ({filteredSaved.length})
          </h2>
          {filteredSaved.length === 0 ? (
            <div className="panel" style={{ marginBottom: 22 }}>
              <p style={{ margin: 0, color: 'var(--ink-secondary)', fontSize: 14 }}>
                {savedEngines.length === 0
                  ? dict.home.noSavedEngines
                  : isSv
                    ? 'Inga sparade motorer matchar valda filter.'
                    : 'No saved engines match the selected filters.'}
              </p>
            </div>
          ) : (
            <div className="cards-grid" style={{ marginBottom: 24 }}>
              {filteredSaved.map(({ eng, sweep }) => {
                const inCompare = compareIds.includes(eng.id);
                const isConfirmingDelete = pendingDeleteId === eng.id;
                const statusLabel =
                  sweep.overallStatus === 'critical'
                    ? dict.designer.statusCritical
                    : sweep.overallStatus === 'warning'
                      ? dict.designer.statusWarning
                      : dict.designer.statusOk;
                return (
                  <article
                    key={eng.id}
                    className="panel"
                    style={{ display: 'flex', flexDirection: 'column', gap: 10 }}
                  >
                    <div
                      style={{
                        display: 'flex',
                        justifyContent: 'space-between',
                        alignItems: 'flex-start',
                        gap: 8,
                      }}
                    >
                      <div>
                        <h3 style={{ margin: 0, fontSize: 16, fontWeight: 700 }}>{eng.name}</h3>
                        <span className="mono" style={{ fontSize: 12, color: 'var(--ink-secondary)' }}>
                          {eng.layout} · {Units.m3ToLiters(sweep.geometry.totalDisplacementM3).toFixed(2)} L ·{' '}
                          {sweep.geometry.estimatedDryMassKg.toFixed(0)} kg
                        </span>
                      </div>
                      <span
                        className={`badge ${
                          sweep.overallStatus === 'critical'
                            ? 'badge-critical'
                            : sweep.overallStatus === 'warning'
                              ? 'badge-warning'
                              : 'badge-ok'
                        }`}
                      >
                        {statusLabel}
                      </span>
                    </div>

                    <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6 }}>
                      <span className="badge badge-info">
                        {dict.designer.fuels[eng.fuelType].split(' (')[0]}
                      </span>
                      <span className="badge badge-neutral">
                        {dict.designer.aspirations[eng.aspiration].split(' (')[0]}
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
                      {onOpen3D && (
                        <button
                          type="button"
                          className="btn btn-sm"
                          onClick={() => onOpen3D(eng)}
                        >
                          {dict.nav.studio3d}
                        </button>
                      )}
                      {onOpenVehicle && (
                        <button
                          type="button"
                          className="btn btn-sm"
                          onClick={() => onOpenVehicle(eng)}
                        >
                          {dict.nav.vehicle}
                        </button>
                      )}
                      <button
                        type="button"
                        className={`btn btn-sm ${inCompare ? 'btn-secondary' : ''}`}
                        onClick={() => onToggleCompare(eng.id)}
                      >
                        {inCompare ? dict.library.inCompare : dict.library.addToCompare}
                      </button>

                      {isConfirmingDelete ? (
                        <>
                          <button
                            type="button"
                            id={`btn-library-delete-confirm-${eng.id}`}
                            className="btn btn-sm btn-danger"
                            onClick={() => {
                              setPendingDeleteId(null);
                              onDeleteSaved(eng.id);
                            }}
                          >
                            {dict.library.confirmDelete}
                          </button>
                          <button
                            type="button"
                            id={`btn-library-delete-cancel-${eng.id}`}
                            className="btn btn-sm"
                            onClick={() => setPendingDeleteId(null)}
                          >
                            {dict.library.cancelDelete}
                          </button>
                        </>
                      ) : (
                        <button
                          type="button"
                          id={`btn-library-delete-${eng.id}`}
                          className="btn btn-sm btn-danger"
                          onClick={() => setPendingDeleteId(eng.id)}
                        >
                          {dict.library.delete}
                        </button>
                      )}
                    </div>
                  </article>
                );
              })}
            </div>
          )}
        </>
      )}

      {/* 8 Heavy Duty Reference Engines */}
      {sourceFilter !== 'custom' && (
        <>
          <h2 className="panel-title" style={{ marginBottom: 10 }}>
            {dict.library.presetsHeading} ({filteredPresets.length}/{REFERENCE_ENGINES.length})
          </h2>
          {filteredPresets.length === 0 ? (
            <div className="panel">
              <p style={{ margin: 0, color: 'var(--ink-secondary)', fontSize: 14 }}>
                {isSv
                  ? 'Inga referensmotorer matchar valda filter.'
                  : 'No reference engines match the selected filters.'}
              </p>
            </div>
          ) : (
            <div className="cards-grid">
              {filteredPresets.map(({ eng, sweep }) => {
                const inCompare = compareIds.includes(eng.id);
                const prov = eng.provenance;
                const localized = getLocalizedPresetCopy(dict, eng.id);
                const descriptionText = localized?.description ?? eng.description;
                const inspirationText = localized?.inspiration ?? prov?.inspiration ?? '';

                return (
                  <article
                    key={eng.id}
                    className="panel"
                    style={{ display: 'flex', flexDirection: 'column', gap: 10 }}
                  >
                    <div
                      style={{
                        display: 'flex',
                        justifyContent: 'space-between',
                        alignItems: 'flex-start',
                        gap: 8,
                      }}
                    >
                      <div>
                        <h3 style={{ margin: 0, fontSize: 16, fontWeight: 700 }}>{eng.name}</h3>
                        <span className="mono" style={{ fontSize: 12, color: 'var(--ink-secondary)' }}>
                          {eng.layout} · {Units.m3ToLiters(sweep.geometry.totalDisplacementM3).toFixed(2)} L ·{' '}
                          {Units.mToMm(eng.boreM).toFixed(0)}×{Units.mToMm(eng.strokeM).toFixed(0)} mm · CR{' '}
                          {eng.compressionRatio.toFixed(1)}:1 · {sweep.geometry.estimatedDryMassKg.toFixed(0)} kg
                        </span>
                      </div>
                      <span className="badge badge-amber">{eng.layout}</span>
                    </div>

                    <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6 }}>
                      <span className="badge badge-info">
                        {dict.designer.fuels[eng.fuelType].split(' (')[0]}
                      </span>
                      <span className="badge badge-neutral">
                        {dict.designer.aspirations[eng.aspiration].split(' (')[0]}
                      </span>
                    </div>

                    <p style={{ margin: 0, fontSize: 13, color: 'var(--ink-secondary)' }}>
                      {descriptionText}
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
                      <div
                        style={{
                          fontSize: 12,
                          color: 'var(--ink-muted)',
                          display: 'flex',
                          flexDirection: 'column',
                          gap: 6,
                        }}
                      >
                        <div>
                          <strong style={{ color: 'var(--ink-secondary)' }}>{inspirationText}</strong>
                        </div>
                        <div style={{ display: 'flex', flexWrap: 'wrap', gap: 5 }}>
                          <span className={`badge ${provenanceBadgeClass(prov.fieldTags.geometry)}`}>
                            {dict.library.provenanceFields.geometry}:{' '}
                            {dict.library.provenanceLabels[prov.fieldTags.geometry]}
                          </span>
                          <span
                            className={`badge ${provenanceBadgeClass(prov.fieldTags.outputTarget)}`}
                          >
                            {dict.library.provenanceFields.outputTarget}:{' '}
                            {dict.library.provenanceLabels[prov.fieldTags.outputTarget]}
                          </span>
                          <span
                            className={`badge ${provenanceBadgeClass(prov.fieldTags.internalParameters)}`}
                          >
                            {dict.library.provenanceFields.internalParameters}:{' '}
                            {dict.library.provenanceLabels[prov.fieldTags.internalParameters]}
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
                      {onOpen3D && (
                        <button
                          type="button"
                          className="btn btn-sm"
                          onClick={() => onOpen3D(eng)}
                        >
                          {dict.nav.studio3d}
                        </button>
                      )}
                      {onOpenVehicle && (
                        <button
                          type="button"
                          className="btn btn-sm"
                          onClick={() => onOpenVehicle(eng)}
                        >
                          {dict.nav.vehicle}
                        </button>
                      )}
                      <button
                        type="button"
                        className={`btn btn-sm ${inCompare ? 'btn-secondary' : ''}`}
                        onClick={() => onToggleCompare(eng.id)}
                      >
                        {inCompare ? dict.library.inCompare : dict.library.addToCompare}
                      </button>
                    </div>
                  </article>
                );
              })}
            </div>
          )}
        </>
      )}
    </div>
  );
};
