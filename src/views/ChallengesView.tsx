import React, { useMemo, useState } from 'react';
import { tKey, type Dict } from '../i18n';
import { ENGINEERING_CHALLENGES, REFERENCE_ENGINES, runWotSweep } from '../sim';
import type { ChallengeEvaluation, EngineConfig } from '../sim/types';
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

  const selectedChallenge =
    ENGINEERING_CHALLENGES.find((c) => c.id === selectedChallengeId) ??
    ENGINEERING_CHALLENGES[0]!;

  const activeSweep = useMemo(() => runWotSweep(activeEngine), [activeEngine]);
  const livePreviewEval = useMemo(
    () => selectedChallenge.evaluate(activeEngine, activeSweep),
    [selectedChallenge, activeEngine, activeSweep],
  );

  const bestForSelected = bestResults.find((r) => r.challengeId === selectedChallenge.id);

  const handleEvaluateSubmit = () => {
    const result = selectedChallenge.evaluate(activeEngine, activeSweep);
    setLastEval(result);
    onRecordEvaluation(result);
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
        {/* LEFT: Challenge List (6 Engineering Challenges) */}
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
                onClick={handleEvaluateSubmit}
              >
                {dict.challenges.evaluateBtn}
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
                  {livePreviewEval.totalScore}
                  <span style={{ fontSize: 13, color: 'var(--ink-muted)' }}>/100</span>
                </span>
                <span className={`badge ${medalBadgeClass(livePreviewEval.medal)}`} data-testid="challenge-medal-badge">
                  {livePreviewEval.allRequiredPassed
                    ? `${dict.challenges.passed} · ${dict.challenges.medals[livePreviewEval.medal]}`
                    : dict.challenges.failed}
                </span>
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
                  {livePreviewEval.criteria.map((c) => (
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
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
};
