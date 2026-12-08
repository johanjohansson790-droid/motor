import React from 'react';
import type { ProceduralAudioParams } from '../sim/audio/audioParams';

export interface AudioControlBarProps {
  active: boolean;
  volume: number;
  audioParams: ProceduralAudioParams;
  labelOn: string;
  labelOff: string;
  volumeLabel: string;
  onToggle: () => void;
  onVolumeChange: (vol: number) => void;
}

export const AudioControlBar: React.FC<AudioControlBarProps> = ({
  active,
  volume,
  audioParams,
  labelOn,
  labelOff,
  volumeLabel,
  onToggle,
  onVolumeChange,
}) => {
  return (
    <div
      style={{
        display: 'flex',
        flexWrap: 'wrap',
        alignItems: 'center',
        gap: 10,
        padding: '10px 12px',
        borderRadius: 'var(--radius-sm)',
        background: 'var(--surface-inset)',
        border: '1px solid var(--border-subtle)',
      }}
    >
      <button
        type="button"
        id="btn-audio-toggle"
        className={`btn btn-sm ${active ? 'btn-primary' : ''}`}
        onClick={onToggle}
      >
        <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2">
          <path d="M11 5L6 9H2v6h4l5 4V5Z" />
          {active ? (
            <>
              <path d="M15.5 8.5a5 5 0 0 1 0 7" />
              <path d="M18.8 5.2a9.5 9.5 0 0 1 0 13.6" />
            </>
          ) : (
            <path d="M22 9l-6 6m0-6l6 6" />
          )}
        </svg>
        {active ? labelOn : labelOff}
      </button>

      <div style={{ display: 'flex', alignItems: 'center', gap: 8, flex: '1 1 130px', minWidth: 120 }}>
        <span style={{ fontSize: 12, color: 'var(--ink-secondary)', whiteSpace: 'nowrap' }}>
          {volumeLabel}
        </span>
        <input
          type="range"
          min={0}
          max={100}
          step={5}
          value={Math.round(volume * 100)}
          onChange={(e) => onVolumeChange(Number(e.target.value) / 100)}
          className="range-input"
          aria-label="Master Engine Audio Volume"
        />
        <span className="mono" style={{ fontSize: 12, width: 34, textAlign: 'right' }}>
          {Math.round(volume * 100)}%
        </span>
      </div>

      <div
        className="mono"
        style={{
          display: 'flex',
          flexWrap: 'wrap',
          gap: 6,
          alignItems: 'center',
          fontSize: 11,
        }}
      >
        <span className="pill">{audioParams.acousticProfileTag}</span>
        <span className="pill">f_fire {audioParams.firingFreqHz.toFixed(0)} Hz</span>
        {audioParams.turboWhineGain > 0.01 && (
          <span className="pill" style={{ color: 'var(--accent-cyan)' }}>
            Turbo {(audioParams.turboWhineHz / 1000).toFixed(1)} kHz
          </span>
        )}
        {audioParams.surgeFlutterGain > 0 && (
          <span className="pill pill-critical">SURGE FLUTTER</span>
        )}
        {audioParams.engineBrakeBarkGain > 0 && (
          <span className="pill pill-warning">VEB BRAKE</span>
        )}
      </div>
    </div>
  );
};
