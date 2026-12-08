import React, { useEffect, useMemo, useRef, useState } from 'react';
import { tKey, type Dict } from '../i18n';
import { ENGINEERING_CHALLENGES, REFERENCE_ENGINES, runWotSweep } from '../sim';
import type { ChallengeEvaluation, EngineConfig } from '../sim/types';
import { simClient } from '../sim/worker/simClient';
import type { LanguageCode } from '../storage/database';

export interface ChallengesViewProps {
  lang: LanguageCode;
  dict: Dict;
  allEngines: EngineConfig[];
  activeEngine: EngineConfig;
  bestResults: ChallengeEvaluation[];
  onSelectEngine: (engine: EngineConfig) => void;
  onOpenInDesigner: (engine: EngineConfig) => void;
  onRecordEvaluation: (evaluation: ChallengeEvaluation) => void;
}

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
  bestResults,
  onSelectEngine,
  onOpenInDesigner,
  onRecordEvaluation,
}) => {
  const [selectedChallengeId, setSelectedChallengeId] = useState<string>(
    ENGINEERING_CHALLENGES[0]!.id,
  );
  const [lastEval, setLastEval] = useState<ChallengeEvaluation | null>(null);
  const evalCacheRef = useRef<Map<string, ChallengeEvaluation>>(new Map());

  const selectedChallenge =
    ENGINEERING_CHALLENGES.find((c) => c.id === selectedChallengeId) ??
    ENGINEERING_CHALLENGES[0]!;

  const activeSweep = useMemo(() => runWotSweep(activeEngine), [activeEngine]);
  const cacheKey = useMemo(
    () => `${selectedChallenge.id}|${JSON.stringify(activeEngine)}`,
    [selectedChallenge.id, activeEngine],
  );

  const [livePreviewEval, setLivePreviewEval] = useState<ChallengeEvaluation | null>(
    () => evalCacheRef.current.get(cacheKey) ?? null,
  );
  const [isEvaluating, setIsEvaluating] = useState<boolean>(false);

  useEffect(() => {
    const cached = evalCacheRef.current.get(cacheKey);
    if (cached) {
      setLivePreviewEval(cached);
      setIsEvaluating(false);
      return;
    }

    let cancelled = false;
    setIsEvaluating(true);

    simClient
      .evaluateChallengeAsync(selectedChallenge.id, activeEngine, activeSweep)
      .then((result) => {
        evalCacheRef.current.set(cacheKey, result);
        if (!cancelled) {
          setLivePreviewEval(result);
          setIsEvaluating(false);
        }
      })
      .catch(() => {
        if (!cancelled) {
          setIsEvaluating(false);
        }
      });

    return () => {
      cancelled = true;
    };
  }, [cacheKey, selectedChallenge.id, activeEngine, activeSweep]);

  const displayedEval =
    livePreviewEval &&
    livePreviewEval.challengeId === selectedChallenge.id &&
    livePreviewEval.engineId === activeEngine.id
      ? livePreviewEval
      : null;

  const bestForSelected = bestResults.find((r) => r.challengeId === selectedChallenge.id);

  const handleEvaluateSubmit = async () => {
    const cached = evalCacheRef.current.get(cacheKey);
    if (cached) {
      const result: ChallengeEvaluation = { ...cached, evaluatedAt: Date.now() };
      setLastEval(result);
      onRecordEvaluation(result);
      return;
    }

    setIsEvaluating(true);
    try {
      const computed = await simClient.evaluateChallengeAsync(
        selectedChallenge.id,
        activeEngine,
        activeSweep,
      );
      evalCacheRef.current.set(cacheKey, computed);
      const result: ChallengeEvaluation = { ...computed, evaluatedAt: Date.now() };
      setLivePreviewEval(computed);
      setLastEval(result);
      onRecordEvaluation(result);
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

      <div className="designer-grid">
        {/* LEFT: Challenge List */}
        <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
          {ENGINEERING_CHALLENGES.map((ch) => {
            const best = bestResults.find((r) => r.challengeId === ch.id);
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
          })}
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
                  ? lang === 'sv'
                    ? 'Utvärderar…'
                    : 'Evaluating…'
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
                {bestForSelected && (
                  <span style={{ fontSize: 12, color: 'var(--ink-muted)' }}>
                    {dict.challenges.bestResult}: {bestForSelected.totalScore}/100 ({dict.challenges.medals[bestForSelected.medal]})
                  </span>
                )}
              </div>
              <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
                <span className="mono" style={{ fontSize: 26, fontWeight: 800 }}>
                  {displayedEval ? displayedEval.totalScore : '—'}
                  <span style={{ fontSize: 13, color: 'var(--ink-muted)' }}>/100</span>
                </span>
                {isEvaluating && !displayedEval ? (
                  <span className="badge badge-info" data-testid="challenge-medal-badge">
                    {lang === 'sv' ? 'Utvärderar…' : 'Evaluating…'}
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
                    <th>{lang === 'sv' ? 'Krav' : 'Criterion'}</th>
                    <th>{lang === 'sv' ? 'Uppmätt' : 'Measured'}</th>
                    <th>{lang === 'sv' ? 'Mål' : 'Target'}</th>
                    <th>{lang === 'sv' ? 'Poäng' : 'Score'}</th>
                    <th>Status</th>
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
                        {lang === 'sv'
                          ? 'Simulerar utmaning i bakgrunden…'
                          : 'Simulating challenge in background…'}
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
