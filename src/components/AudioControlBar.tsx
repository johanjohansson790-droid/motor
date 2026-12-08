import React, { useEffect, useRef, useState } from 'react';
import type {
  AudioPerspective,
  ProceduralEngineAudio,
} from '../audio/ProceduralEngineAudio';
import type { ProceduralAudioParams } from '../sim/audio/audioParams';

export type AudioScopeMode = 'fft' | 'osc';

export interface AudioControlBarProps {
  active: boolean;
  volume: number;
  audioParams: ProceduralAudioParams;
  labelOn: string;
  labelOff: string;
  volumeLabel: string;
  onToggle: () => void;
  onVolumeChange: (vol: number) => void;
  /** Optional controlled acoustic perspective ('exterior' | 'cab') */
  perspective?: AudioPerspective;
  /** Optional callback when user switches Exterior / Cab perspective */
  onPerspectiveChange?: (mode: AudioPerspective) => void;
  /** Optional direct AnalyserNode for live FFT / Oscilloscope visualization */
  analyser?: AnalyserNode | null;
  /** Optional lazy getter for AnalyserNode (e.g. () => audioRef.current?.getAnalyser() ?? null) */
  getAnalyser?: () => AnalyserNode | null;
  /** Optional engine audio instance (convenience alternative to passing getAnalyser + onPerspectiveChange) */
  audioEngine?: ProceduralEngineAudio | null;
  /** Optional localized button labels */
  exteriorLabel?: string;
  cabLabel?: string;
  scopeLabel?: string;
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
  perspective,
  onPerspectiveChange,
  analyser,
  getAnalyser,
  audioEngine,
  exteriorLabel = 'Exterior',
  cabLabel = 'Cab',
  scopeLabel = 'FFT',
}) => {
  const [localPerspective, setLocalPerspective] = useState<AudioPerspective>(
    perspective ?? audioEngine?.getPerspective() ?? 'exterior',
  );
  const [scopeOpen, setScopeOpen] = useState<boolean>(false);
  const [scopeMode, setScopeMode] = useState<AudioScopeMode>('fft');
  const [docHidden, setDocHidden] = useState<boolean>(() =>
    typeof document !== 'undefined' ? document.hidden : false,
  );

  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const paramsRef = useRef<ProceduralAudioParams>(audioParams);
  paramsRef.current = audioParams;

  const effectivePerspective: AudioPerspective = perspective ?? localPerspective;

  useEffect(() => {
    if (perspective !== undefined) {
      setLocalPerspective(perspective);
    }
  }, [perspective]);

  useEffect(() => {
    if (typeof document === 'undefined') return;
    const onVis = () => setDocHidden(document.hidden);
    document.addEventListener('visibilitychange', onVis);
    return () => document.removeEventListener('visibilitychange', onVis);
  }, []);

  const handleTogglePerspective = () => {
    const next: AudioPerspective =
      effectivePerspective === 'exterior' ? 'cab' : 'exterior';
    setLocalPerspective(next);
    audioEngine?.setPerspective(next);
    onPerspectiveChange?.(next);
  };

  // Live OLED FFT Spectrum / Oscilloscope renderer (runs RAF ONLY when scopeOpen && active && !docHidden)
  useEffect(() => {
    if (!scopeOpen) return;
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx2d = canvas.getContext('2d');
    if (!ctx2d) return;

    const resolveAnalyser = (): AnalyserNode | null =>
      analyser ?? getAnalyser?.() ?? audioEngine?.getAnalyser() ?? null;

    const dpr =
      typeof window !== 'undefined'
        ? Math.min(2, Math.max(1, window.devicePixelRatio || 1))
        : 1;
    const cssWidth = Math.max(220, Math.round(canvas.clientWidth || 320));
    const cssHeight = 92;
    if (
      canvas.width !== Math.round(cssWidth * dpr) ||
      canvas.height !== Math.round(cssHeight * dpr)
    ) {
      canvas.width = Math.round(cssWidth * dpr);
      canvas.height = Math.round(cssHeight * dpr);
    }

    const reducedMotion =
      typeof window !== 'undefined' &&
      typeof window.matchMedia === 'function' &&
      window.matchMedia('(prefers-reduced-motion: reduce)').matches;

    let freqBuf: Uint8Array<ArrayBuffer> | null = null;
    let timeBuf: Uint8Array<ArrayBuffer> | null = null;

    const drawGrid = (w: number, h: number) => {
      ctx2d.fillStyle = '#080c11';
      ctx2d.fillRect(0, 0, w, h);

      ctx2d.strokeStyle = 'rgba(148, 163, 184, 0.14)';
      ctx2d.lineWidth = 1;
      for (let row = 1; row <= 3; row++) {
        const y = Math.round((h * row) / 4) + 0.5;
        ctx2d.beginPath();
        ctx2d.moveTo(0, y);
        ctx2d.lineTo(w, y);
        ctx2d.stroke();
      }
      for (let col = 1; col <= 3; col++) {
        const x = Math.round((w * col) / 4) + 0.5;
        ctx2d.beginPath();
        ctx2d.moveTo(x, 0);
        ctx2d.lineTo(x, h);
        ctx2d.stroke();
      }
    };

    const drawFrame = () => {
      const w = cssWidth;
      const h = cssHeight;
      ctx2d.save();
      ctx2d.scale(dpr, dpr);
      drawGrid(w, h);

      const p = paramsRef.current;
      const node = active ? resolveAnalyser() : null;

      if (!active) {
        // Standby baseline (zero animation)
        ctx2d.strokeStyle = 'rgba(148, 163, 184, 0.35)';
        ctx2d.lineWidth = 1.2;
        ctx2d.beginPath();
        ctx2d.moveTo(0, h * 0.5);
        ctx2d.lineTo(w, h * 0.5);
        ctx2d.stroke();

        ctx2d.fillStyle = '#94a3b8';
        ctx2d.font = '11px ui-monospace, SFMono-Regular, Menlo, monospace';
        ctx2d.textAlign = 'center';
        ctx2d.fillText('STANDBY · START AUDIO FOR LIVE FFT', w * 0.5, h * 0.5 - 8);
        ctx2d.restore();
        return;
      }

      if (node) {
        const binCount = node.frequencyBinCount;
        const fftLen = node.fftSize;
        if (!freqBuf || freqBuf.length !== binCount) {
          freqBuf = new Uint8Array(new ArrayBuffer(binCount));
        }
        if (!timeBuf || timeBuf.length !== fftLen) {
          timeBuf = new Uint8Array(new ArrayBuffer(fftLen));
        }

        if (scopeMode === 'fft') {
          node.getByteFrequencyData(freqBuf);
          // Display lower 64 bins (~0..12 kHz @ 48 kHz) where engine fundamentals, formants & turbo live
          const displayBins = Math.min(binCount, 64);
          const barW = Math.max(2, w / displayBins - 1.2);
          const nyquist = (node.context.sampleRate || 48_000) * 0.5;
          const hzPerBin = nyquist / Math.max(1, binCount);

          for (let i = 0; i < displayBins; i++) {
            const norm = (freqBuf[i] ?? 0) / 255;
            const barH = Math.max(1.5, norm * (h - 14));
            const x = (i / displayBins) * w;
            const binHz = i * hzPerBin;
            // Industrial OLED coding: amber for exhaust fundamentals/formants, cyan for upper/turbo band
            ctx2d.fillStyle =
              binHz < 1200
                ? norm > 0.78
                  ? '#f97316'
                  : '#f59e0b'
                : '#22d3ee';
            ctx2d.fillRect(x, h - barH, barW, barH);
          }

          // Mark 3-band exhaust formant reference ticks
          const maxDisplayHz = displayBins * hzPerBin;
          ctx2d.strokeStyle = 'rgba(20, 184, 166, 0.55)';
          ctx2d.setLineDash([2, 2]);
          for (const fHz of p.exhaustFormantsHz) {
            if (fHz > 0 && fHz < maxDisplayHz) {
              const fx = (fHz / maxDisplayHz) * w;
              ctx2d.beginPath();
              ctx2d.moveTo(fx, 10);
              ctx2d.lineTo(fx, h);
              ctx2d.stroke();
            }
          }
          ctx2d.setLineDash([]);
        } else {
          node.getByteTimeDomainData(timeBuf);
          // Upward zero-crossing trigger lock for steady oscilloscope trace
          let triggerIdx = 0;
          const searchLimit = Math.floor(timeBuf.length * 0.5);
          for (let i = 1; i < searchLimit; i++) {
            if ((timeBuf[i - 1] ?? 128) < 128 && (timeBuf[i] ?? 128) >= 128) {
              triggerIdx = i;
              break;
            }
          }
          const drawSamples = Math.min(128, timeBuf.length - triggerIdx);

          ctx2d.strokeStyle = '#22d3ee';
          ctx2d.lineWidth = 1.8;
          ctx2d.beginPath();
          for (let i = 0; i < drawSamples; i++) {
            const v = ((timeBuf[triggerIdx + i] ?? 128) - 128) / 128;
            const x = (i / Math.max(1, drawSamples - 1)) * w;
            const y = h * 0.5 - v * (h * 0.44);
            if (i === 0) ctx2d.moveTo(x, y);
            else ctx2d.lineTo(x, y);
          }
          ctx2d.stroke();
        }
      } else {
        // Fallback analytical harmonic bar preview when active without an attached AnalyserNode
        const maxHz = Math.max(1800, p.exhaustFormantsHz[2] * 1.4, p.turboWhineHz * 1.15);
        for (let i = 0; i < 4; i++) {
          const hz = p.firingFreqHz * (p.harmonicRatios[i] ?? 1);
          const gain = (p.harmonicGains[i] ?? 0.3) * p.combustionGain;
          const x = Math.min(w - 8, Math.max(4, (hz / maxHz) * w));
          const barH = Math.max(4, Math.min(h - 16, gain * (h - 14)));
          ctx2d.fillStyle = '#f59e0b';
          ctx2d.fillRect(x, h - barH, 6, barH);
        }
        if (p.turboWhineGain > 0.01 && p.turboWhineHz > 0) {
          const tx = Math.min(w - 8, Math.max(4, (p.turboWhineHz / maxHz) * w));
          const th = Math.max(6, Math.min(h - 18, p.turboWhineGain * 2.5 * (h - 14)));
          ctx2d.fillStyle = '#22d3ee';
          ctx2d.fillRect(tx, h - th, 5, th);
        }
      }

      // Compact top HUD readout inside OLED canvas
      ctx2d.fillStyle = '#cbd5e1';
      ctx2d.font = '10px ui-monospace, SFMono-Regular, Menlo, monospace';
      ctx2d.textAlign = 'left';
      const [f1, f2, f3] = p.exhaustFormantsHz;
      ctx2d.fillText(
        `${scopeMode === 'fft' ? 'FFT' : 'OSC'} · ${node ? 'LIVE' : 'MODEL'} · F1/F2/F3 ${Math.round(f1)}/${Math.round(f2)}/${Math.round(f3)} Hz`,
        6,
        12,
      );
      ctx2d.restore();
    };

    // Draw once immediately (handles stopped standby state with zero RAF loop)
    drawFrame();

    if (!active || docHidden) {
      return;
    }

    let rafId = 0;
    let lastTs = 0;
    const minFrameMs = reducedMotion ? 160 : 32;

    const tick = (ts: number) => {
      if (ts - lastTs >= minFrameMs) {
        lastTs = ts;
        drawFrame();
      }
      rafId = requestAnimationFrame(tick);
    };

    rafId = requestAnimationFrame(tick);
    return () => {
      cancelAnimationFrame(rafId);
    };
  }, [scopeOpen, scopeMode, active, docHidden, analyser, getAnalyser, audioEngine]);

  return (
    <div
      style={{
        display: 'flex',
        flexDirection: 'column',
        gap: 10,
        padding: '10px 12px',
        borderRadius: 'var(--radius-sm)',
        background: 'var(--surface-inset)',
        border: '1px solid var(--border-subtle)',
      }}
    >
      <div
        style={{
          display: 'flex',
          flexWrap: 'wrap',
          alignItems: 'center',
          gap: 8,
        }}
      >
        <button
          type="button"
          id="btn-audio-toggle"
          className={`btn btn-sm ${active ? 'btn-primary' : ''}`}
          style={{ minHeight: 44, minWidth: 44 }}
          onClick={onToggle}
        >
          <svg
            width="16"
            height="16"
            viewBox="0 0 24 24"
            fill="none"
            stroke="currentColor"
            strokeWidth="2.2"
          >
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

        {/* Exterior Dyno Cell / Cab Interior Acoustic Perspective Toggle (>= 44x44 px) */}
        <button
          type="button"
          id="btn-audio-perspective"
          className={`btn btn-sm ${effectivePerspective === 'cab' ? 'btn-primary' : ''}`}
          style={{ minHeight: 44, minWidth: 44 }}
          aria-pressed={effectivePerspective === 'cab'}
          aria-label={`Audio Perspective: ${effectivePerspective === 'cab' ? cabLabel : exteriorLabel}`}
          onClick={handleTogglePerspective}
        >
          <svg
            width="15"
            height="15"
            viewBox="0 0 24 24"
            fill="none"
            stroke="currentColor"
            strokeWidth="2.1"
          >
            {effectivePerspective === 'cab' ? (
              <>
                <rect x="3" y="6" width="18" height="12" rx="2" />
                <path d="M7 10h10M7 14h6" />
              </>
            ) : (
              <>
                <circle cx="12" cy="12" r="3" />
                <path d="M6.3 6.3a8 8 0 0 0 0 11.4M17.7 6.3a8 8 0 0 1 0 11.4" />
              </>
            )}
          </svg>
          {effectivePerspective === 'cab' ? cabLabel : exteriorLabel}
        </button>

        {/* Toggleable Live OLED FFT Spectrum / Oscilloscope (>= 44x44 px) */}
        <button
          type="button"
          id="btn-audio-scope"
          className={`btn btn-sm ${scopeOpen ? 'btn-primary' : ''}`}
          style={{ minHeight: 44, minWidth: 44 }}
          aria-pressed={scopeOpen}
          aria-label="Toggle Live FFT Spectrum / Oscilloscope"
          onClick={() => setScopeOpen((prev) => !prev)}
        >
          <svg
            width="15"
            height="15"
            viewBox="0 0 24 24"
            fill="none"
            stroke="currentColor"
            strokeWidth="2.1"
          >
            <path d="M3 16v-4m4 4V8m4 8V5m4 11v-7m4 7v-3" />
          </svg>
          {scopeLabel}
        </button>

        <div
          style={{
            display: 'flex',
            alignItems: 'center',
            gap: 8,
            flex: '1 1 130px',
            minWidth: 120,
          }}
        >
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
      </div>

      {/* Compact Live OLED FFT / Oscilloscope Drawer (zero CPU when closed or stopped) */}
      {scopeOpen && (
        <div
          style={{
            display: 'flex',
            flexDirection: 'column',
            gap: 6,
            padding: 8,
            borderRadius: 'var(--radius-sm)',
            background: '#080c11',
            border: '1px solid var(--border-subtle)',
          }}
        >
          <div
            style={{
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'space-between',
              gap: 8,
            }}
          >
            <span className="mono" style={{ fontSize: 11, color: 'var(--ink-secondary)' }}>
              {scopeMode === 'fft' ? 'SPECTRUM 0–12 kHz' : 'WAVEFORM OSCILLOSCOPE'}
            </span>
            <div className="segmented" role="tablist" aria-label="Audio Scope Mode">
              <button
                type="button"
                id="btn-audio-scope-fft"
                role="tab"
                aria-selected={scopeMode === 'fft'}
                className={`segmented-btn ${scopeMode === 'fft' ? 'active' : ''}`}
                style={{ minHeight: 44, minWidth: 52 }}
                onClick={() => setScopeMode('fft')}
              >
                FFT
              </button>
              <button
                type="button"
                id="btn-audio-scope-osc"
                role="tab"
                aria-selected={scopeMode === 'osc'}
                className={`segmented-btn ${scopeMode === 'osc' ? 'active' : ''}`}
                style={{ minHeight: 44, minWidth: 52 }}
                onClick={() => setScopeMode('osc')}
              >
                OSC
              </button>
            </div>
          </div>
          <canvas
            ref={canvasRef}
            aria-label="Live Engine Audio FFT Spectrum and Oscilloscope"
            style={{
              width: '100%',
              height: 92,
              display: 'block',
              borderRadius: 4,
            }}
          />
        </div>
      )}

      {/* Live Acoustic Telemetry Pills */}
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
        {audioParams.wastegateFlutterGain > 0.05 && (
          <span className="pill" style={{ color: 'var(--accent-cyan)' }}>
            BOV FLUTTER
          </span>
        )}
        {audioParams.starterCrankGain > 0.05 && (
          <span className="pill pill-warning">CRANKING</span>
        )}
        {audioParams.shiftHissGain > 0.05 && (
          <span className="pill" style={{ color: 'var(--accent-amber)' }}>
            AMT SHIFT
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
