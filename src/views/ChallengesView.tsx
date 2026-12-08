import React, { useEffect, useMemo, useRef, useState } from 'react';
import { tKey, type Dict } from '../i18n';
import { ENGINEERING_CHALLENGES } from '../sim/challenges/challenges';
import { runWotSweep } from '../sim/dyno/dynamometer';
import { REFERENCE_ENGINES } from '../sim/presets/referenceEngines';
import type {
  ChallengeEvaluation,
  DynoSweepResult,
  EngineConfig,
} from '../sim/types';
import { SimAbortError, simClient } from '../sim/worker/simClient';
import type { LanguageCode } from '../storage/database';

export interface ChallengesViewProps {
  lang: LanguageCode;
  dict: Dict;
  allEngines: EngineConfig[];
  activeEngine: EngineConfig;
  activeSweep?: DynoSweepResult;
  bestResults: ChallengeEvaluation[];
  onSelectEngine: (engine: EngineConfig) => void;
  onOpenInDesigner: (engine: EngineConfig) => void;
  onRecordEvaluation: (evaluation: ChallengeEvaluation) => void;
}

type ChallengeFilter = 'all' | 'incomplete' | 'passed';

function medalBadgeClass(medal: ChallengeEvaluation['medal']): string {
  if (medal === 'gold') return 'badge-amber';
  if (medal === 'silver') return 'badge-info';
  if (medal === 'bronze') return 'badge-ok';
  return 'badge-critical';
}

export const ChallengesView: React.FC<ChallengesViewProps> = ({
  lang,
  dict,
  allEngines,
  activeEngine,
  activeSweep: activeSweepProp,
  bestResults,
  onSelectEngine,
  onOpenInDesigner,
  onRecordEvaluation,
}) => {
  const [selectedChallengeId, setSelectedChallengeId] = useState<string>(
    ENGINEERING_CHALLENGES[0]!.id,
  );
  const [filter, setFilter] = useState<ChallengeFilter>('all');
  const [lastEval, setLastEval] = useState<ChallengeEvaluation | null>(null);
  const evalCacheRef = useRef<Map<string, ChallengeEvaluation>>(new Map());

  const bestByChallengeId = useMemo(() => {
    const map = new Map<string, ChallengeEvaluation>();
    for (const res of bestResults) {
      map.set(res.challengeId, res);
    }
    return map;
  }, [bestResults]);

  const summary = useMemo(() => {
    let passed = 0;
    let gold = 0;
    let silver = 0;
    let bronze = 0;
    for (const ch of ENGINEERING_CHALLENGES) {
      const best = bestByChallengeId.get(ch.id);
      if (best && best.allRequiredPassed) {
        passed += 1;
        if (best.medal === 'gold') gold += 1;
        else if (best.medal === 'silver') silver += 1;
        else if (best.medal === 'bronze') bronze += 1;
      }
    }
    const total = ENGINEERING_CHALLENGES.length;
    return {
      passed,
      incomplete: total - passed,
      total,
      gold,
      silver,
      bronze,
      progressPct: total > 0 ? (passed / total) * 100 : 0,
    };
  }, [bestByChallengeId]);

  const filteredChallenges = useMemo(() => {
    if (filter === 'all') return ENGINEERING_CHALLENGES;
    return ENGINEERING_CHALLENGES.filter((ch) => {
      const best = bestByChallengeId.get(ch.id);
      const isPassed = Boolean(best && best.allRequiredPassed);
      return filter === 'passed' ? isPassed : !isPassed;
    });
  }, [filter, bestByChallengeId]);

  const selectedChallenge =
    ENGINEERING_CHALLENGES.find((c) => c.id === selectedChallengeId) ??
    ENGINEERING_CHALLENGES[0]!;

  // Reuse precomputed sweep from App when available & matching active engine to eliminate duplicate sync sweeps
  const resolvedSweep = useMemo(
    () =>
      activeSweepProp && activeSweepProp.engineId === activeEngine.id
        ? activeSweepProp
        : runWotSweep(activeEngine),
    [activeSweepProp, activeEngine],
  );

  const cacheKey = useMemo(
    () => `${selectedChallenge.id}|${JSON.stringify(activeEngine)}`,
    [selectedChallenge.id, activeEngine],
  );

  const [livePreviewEval, setLivePreviewEval] = useState<ChallengeEvaluation | null>(
    () => evalCacheRef.current.get(cacheKey) ?? null,
  );
  const [isEvaluating, setIsEvaluating] = useState<boolean>(false);
  const [servedFromCache, setServedFromCache] = useState<boolean>(() =>
    evalCacheRef.current.has(cacheKey),
  );

  useEffect(() => {
    const cached = evalCacheRef.current.get(cacheKey);
    if (cached) {
      setLivePreviewEval(cached);
      setIsEvaluating(false);
      setServedFromCache(true);
      return;
    }

    let cancelled = false;
    setIsEvaluating(true);
    setServedFromCache(false);

    simClient
      .evaluateChallengeAsync(selectedChallenge.id, activeEngine, resolvedSweep, {
        slot: 'challenge-eval',
      })
      .then((result) => {
        evalCacheRef.current.set(cacheKey, result);
        if (!cancelled) {
          setLivePreviewEval(result);
          setIsEvaluating(false);
          setServedFromCache(false);
        }
      })
      .catch((err) => {
        if (err instanceof SimAbortError) {
          return;
        }
        if (!cancelled) {
          setIsEvaluating(false);
        }
      });

    return () => {
      cancelled = true;
      simClient.cancelSlot('challenge-eval');
    };
  }, [cacheKey, selectedChallenge.id, activeEngine, resolvedSweep]);

  const displayedEval =
    livePreviewEval &&
    livePreviewEval.challengeId === selectedChallenge.id &&
    livePreviewEval.engineId === activeEngine.id
      ? livePreviewEval
      : null;

  const bestForSelected = bestByChallengeId.get(selectedChallenge.id);

  const handleEvaluateSubmit = async () => {
    const cached = evalCacheRef.current.get(cacheKey);
    if (cached) {
      const result: ChallengeEvaluation = { ...cached, evaluatedAt: Date.now() };
      setLastEval(result);
      setServedFromCache(true);
      onRecordEvaluation(result);
      return;
    }

    setIsEvaluating(true);
    try {
      const computed = await simClient.evaluateChallengeAsync(
        selectedChallenge.id,
        activeEngine,
        resolvedSweep,
        { slot: 'challenge-eval' },
      );
      evalCacheRef.current.set(cacheKey, computed);
      const result: ChallengeEvaluation = { ...computed, evaluatedAt: Date.now() };
      setLivePreviewEval(computed);
      setLastEval(result);
      setServedFromCache(false);
      onRecordEvaluation(result);
    } catch (err) {
      if (err instanceof SimAbortError) {
        return;
      }
    } finally {
      setIsEvaluating(false);
    }
  };

  const handleLoadStarter = () => {
    const preset = REFERENCE_ENGINES.find(
      (p) => p.id === selectedChallenge.recommendedPresetId,
    );
    if (preset) {
      onOpenInDesigner(preset);
    }
  };

  return (
    <div>
      <div className="page-header">
        <div>
          <h1 className="page-title">{dict.challenges.title}</h1>
          <p className="page-subtitle">{dict.challenges.subtitle}</p>
        </div>
      </div>

      {/* Medal Summary Strip & >= 44px Filter Pills */}
      <div
        className="panel"
        data-testid="challenges-summary-strip"
        style={{
          marginBottom: 16,
          display: 'flex',
          flexDirection: 'column',
          gap: 12,
        }}
      >
        <div
          style={{
            display: 'flex',
            flexWrap: 'wrap',
            alignItems: 'center',
            justifyContent: 'space-between',
            gap: 12,
          }}
        >
          <div style={{ display: 'flex', flexDirection: 'column', gap: 6, flex: '1 1 240px' }}>
            <div
              style={{
                display: 'flex',
                alignItems: 'baseline',
                justifyContent: 'space-between',
                gap: 10,
              }}
            >
              <span className="panel-title">{dict.challenges.passedCount}</span>
              <span className="mono" style={{ fontSize: 14, fontWeight: 700, color: 'var(--ink-primary)' }}>
                {summary.passed}/{summary.total}
              </span>
            </div>
            <div
              role="progressbar"
              aria-valuenow={summary.passed}
              aria-valuemin={0}
              aria-valuemax={summary.total}
              aria-label={dict.challenges.passedCount}
              style={{
                width: '100%',
                height: 8,
                borderRadius: 4,
                background: 'var(--surface-inset)',
                border: '1px solid var(--border-subtle)',
                overflow: 'hidden',
              }}
            >
              <div
                style={{
                  width: `${summary.progressPct}%`,
                  height: '100%',
                  borderRadius: 3,
                  background:
                    summary.passed === summary.total
                      ? 'var(--accent-emerald)'
                      : 'linear-gradient(90deg, #f59e0b 0%, #10b981 100%)',
                  transition: 'width 200ms ease',
                }}
              />
            </div>
          </div>

          {/* Gold / Silver / Bronze Medal Counts */}
          <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8, alignItems: 'center' }}>
            <span className="badge badge-amber mono" data-testid="challenges-gold-count">
              {dict.challenges.medals.gold}: {summary.gold}
            </span>
            <span className="badge badge-info mono" data-testid="challenges-silver-count">
              {dict.challenges.medals.silver}: {summary.silver}
            </span>
            <span className="badge badge-ok mono" data-testid="challenges-bronze-count">
              {dict.challenges.medals.bronze}: {summary.bronze}
            </span>
          </div>

          {/* >= 44px Filter Segmented Pills */}
          <div
            className="segmented"
            role="tablist"
            aria-label={dict.challenges.title}
          >
            {(
              [
                ['all', dict.challenges.filterAll, summary.total],
                ['incomplete', dict.challenges.filterIncomplete, summary.incomplete],
                ['passed', dict.challenges.filterPassed, summary.passed],
              ] as const
            ).map(([filterId, label, count]) => (
              <button
                key={filterId}
                type="button"
                id={`btn-challenge-filter-${filterId}`}
                role="tab"
                aria-selected={filter === filterId}
                className={`segmented-btn ${filter === filterId ? 'active' : ''}`}
                style={{ minHeight: 44 }}
                onClick={() => setFilter(filterId)}
              >
                {label} ({count})
              </button>
            ))}
          </div>
        </div>
      </div>

      <div className="designer-grid">
        {/* LEFT: Challenge List */}
        <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
          {filteredChallenges.length === 0 ? (
            <div className="panel" style={{ color: 'var(--ink-secondary)', fontSize: 13 }}>
              {dict.challenges.passedCount}: {summary.passed}/{summary.total}
            </div>
          ) : (
            filteredChallenges.map((ch) => {
              const best = bestByChallengeId.get(ch.id);
              const isSelected = ch.id === selectedChallenge.id;
              return (
                <button
                  key={ch.id}
                  type="button"
                  id={`challenge-card-${ch.id}`}
                  onClick={() => {
                    setSelectedChallengeId(ch.id);
                    setLastEval(null);
                  }}
                  className="panel"
                  style={{
                    textAlign: 'left',
                    cursor: 'pointer',
                    minHeight: 44,
                    borderColor: isSelected ? 'var(--accent-amber)' : 'var(--border-subtle)',
                    display: 'flex',
                    flexDirection: 'column',
                    gap: 6,
                  }}
                >
                  <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 8 }}>
                    <span style={{ fontWeight: 700, fontSize: 15, color: 'var(--ink-primary)' }}>
                      {tKey(lang, ch.titleKey)}
                    </span>
                    {best && best.allRequiredPassed ? (
                      <span className={`badge ${medalBadgeClass(best.medal)}`}>
                        {dict.challenges.medals[best.medal]} · {best.totalScore}
                      </span>
                    ) : (
                      <span className="badge badge-neutral">
                        {dict.challenges.difficulty[ch.difficulty]}
                      </span>
                    )}
                  </div>
                  <span style={{ fontSize: 12, color: 'var(--ink-secondary)' }}>
                    {tKey(lang, ch.subtitleKey)}
                  </span>
                </button>
              );
            })
          )}
        </div>

        {/* RIGHT: Active Challenge Briefing & Live Multi-Criteria Evaluation */}
        <div style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
          <div className="panel">
            <div className="panel-header">
              <div>
                <h2 style={{ margin: 0, fontSize: 20, fontWeight: 700 }}>
                  {tKey(lang, selectedChallenge.titleKey)}
                </h2>
                <p style={{ margin: '4px 0 0', fontSize: 13, color: 'var(--accent-amber)' }}>
                  {tKey(lang, selectedChallenge.subtitleKey)}
                </p>
              </div>
              <span className="badge badge-info">
                {dict.challenges.difficulty[selectedChallenge.difficulty]}
              </span>
            </div>

            <p style={{ color: 'var(--ink-secondary)', margin: '0 0 16px', fontSize: 14 }}>
              {tKey(lang, selectedChallenge.descriptionKey)}
            </p>

            <div className="field-group">
              <label htmlFor="select-challenge-engine" className="field-label">
                {dict.challenges.selectEngine}
              </label>
              <select
                id="select-challenge-engine"
                className="select-input"
                value={activeEngine.id}
                onChange={(e) => {
                  const found = allEngines.find((x) => x.id === e.target.value);
                  if (found) onSelectEngine(found);
                }}
              >
                {allEngines.map((eng) => (
                  <option key={eng.id} value={eng.id}>
                    {eng.name} ({eng.layout})
                  </option>
                ))}
              </select>
            </div>

            <div className="btn-row">
              <button
                type="button"
                id="btn-evaluate-challenge"
                className="btn btn-primary"
                disabled={isEvaluating}
                onClick={handleEvaluateSubmit}
              >
                {isEvaluating
                  ? dict.challenges.evaluating
                  : dict.challenges.evaluateBtn}
              </button>
              <button
                type="button"
                className="btn btn-secondary"
                onClick={() => onOpenInDesigner(activeEngine)}
              >
                {dict.challenges.openInDesigner}
              </button>
              <button
                type="button"
                className="btn"
                onClick={handleLoadStarter}
              >
                {dict.challenges.loadRecommended}
              </button>
            </div>
          </div>

          {/* Score Summary & Criteria Breakdown */}
          <div className="panel" data-testid="challenge-evaluation-panel">
            <div className="panel-header">
              <div>
                <h3 className="panel-title">
                  {activeEngine.name} — {dict.challenges.score}
                </h3>
                <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8, alignItems: 'center', marginTop: 4 }}>
                  {bestForSelected && (
                    <span style={{ fontSize: 12, color: 'var(--ink-muted)' }}>
                      {dict.challenges.bestResult}: {bestForSelected.totalScore}/100 ({dict.challenges.medals[bestForSelected.medal]})
                    </span>
                  )}
                  {servedFromCache && !isEvaluating && displayedEval && (
                    <span className="pill" style={{ fontSize: 10.5, padding: '2px 7px' }}>
                      {dict.challenges.evaluateCached}
                    </span>
                  )}
                </div>
              </div>
              <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
                <span className="mono" style={{ fontSize: 26, fontWeight: 800 }}>
                  {displayedEval ? displayedEval.totalScore : '—'}
                  <span style={{ fontSize: 13, color: 'var(--ink-muted)' }}>/100</span>
                </span>
                {isEvaluating && !displayedEval ? (
                  <span className="badge badge-info" data-testid="challenge-medal-badge">
                    {dict.challenges.evaluating}
                  </span>
                ) : displayedEval ? (
                  <span className={`badge ${medalBadgeClass(displayedEval.medal)}`} data-testid="challenge-medal-badge">
                    {displayedEval.allRequiredPassed
                      ? `${dict.challenges.passed} · ${dict.challenges.medals[displayedEval.medal]}`
                      : dict.challenges.failed}
                  </span>
                ) : null}
              </div>
            </div>

            {lastEval && (
              <div
                style={{
                  padding: '8px 12px',
                  borderRadius: 8,
                  marginBottom: 12,
                  background: lastEval.allRequiredPassed
                    ? 'var(--accent-emerald-soft)'
                    : 'var(--accent-warning-soft)',
                  border: `1px solid ${
                    lastEval.allRequiredPassed
                      ? 'rgba(16, 185, 129, 0.35)'
                      : 'rgba(249, 115, 22, 0.35)'
                  }`,
                  fontSize: 13,
                  fontWeight: 600,
                }}
              >
                {lastEval.allRequiredPassed
                  ? `${dict.challenges.passed}: ${lastEval.totalScore}/100 (${dict.challenges.medals[lastEval.medal]})`
                  : `${dict.challenges.failed}: ${lastEval.totalScore}/100`}
              </div>
            )}

            <div className="data-table-wrap">
              <table className="data-table">
                <thead>
                  <tr>
                    <th>{dict.challenges.colCriterion}</th>
                    <th>{dict.challenges.colMeasured}</th>
                    <th>{dict.challenges.colTarget}</th>
                    <th>{dict.challenges.colScore}</th>
                    <th>{dict.challenges.colStatus}</th>
                  </tr>
                </thead>
                <tbody>
                  {displayedEval ? (
                    displayedEval.criteria.map((c) => (
                      <tr key={c.id}>
                        <td>{tKey(lang, c.labelKey)}</td>
                        <td className="mono-cell" style={{ fontWeight: 700 }}>
                          {c.actualDisplay}
                        </td>
                        <td className="mono-cell" style={{ color: 'var(--ink-secondary)' }}>
                          {c.targetDisplay}
                        </td>
                        <td className="mono-cell">{Math.round(c.score)}/100</td>
                        <td>
                          <span className={`badge ${c.passed ? 'badge-ok' : 'badge-critical'}`}>
                            {c.passed ? 'OK' : 'MISS'}
                          </span>
                        </td>
                      </tr>
                    ))
                  ) : (
                    <tr>
                      <td
                        colSpan={5}
                        style={{
                          textAlign: 'center',
                          padding: '20px 12px',
                          color: 'var(--ink-secondary)',
                        }}
                      >
                        {dict.challenges.simulatingBackground}
                      </td>
                    </tr>
                  )}
                </tbody>
              </table>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
};
