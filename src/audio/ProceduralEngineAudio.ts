import type { ProceduralAudioParams } from '../sim/audio/audioParams';

/**
 * Engine Works — Phase 3 Procedural Physics-Driven Web Audio Engine Synthesizer
 *
 * Zero static pitch-shifted WAV/MP3 loops. Synthesizes real-time combustion harmonics,
 * diesel injection clatter, SI knock ping, turbocharger blade whine, compressor surge
 * flutter, mechanical/intake air flow, and heavy-duty engine-brake bark directly from
 * ProceduralAudioParams.
 *
 * iPadOS Safari compliant: AudioContext is created and resumed exclusively inside
 * an explicit user gesture (start()).
 */
export class ProceduralEngineAudio {
  private ctx: AudioContext | null = null;
  private masterGain: GainNode | null = null;
  private combustionGain: GainNode | null = null;
  private exhaustFilter: BiquadFilterNode | null = null;
  private oscNodes: OscillatorNode[] = [];
  private oscGains: GainNode[] = [];

  private clatterFilter: BiquadFilterNode | null = null;
  private clatterGain: GainNode | null = null;
  private clatterLfo: OscillatorNode | null = null;
  private clatterLfoDepth: GainNode | null = null;

  private knockOsc: OscillatorNode | null = null;
  private knockGain: GainNode | null = null;

  private turboOsc: OscillatorNode | null = null;
  private turboGain: GainNode | null = null;

  private surgeLfo: OscillatorNode | null = null;
  private surgeLfoGain: GainNode | null = null;
  private surgeNoiseGain: GainNode | null = null;

  private brakeOsc: OscillatorNode | null = null;
  private brakeGain: GainNode | null = null;
  private brakeFilter: BiquadFilterNode | null = null;

  private mechNoiseGain: GainNode | null = null;

  private running = false;
  private muted = false;
  private volume = 0.55;
  private visibilityHandler: (() => void) | null = null;

  public isRunning(): boolean {
    return this.running;
  }

  public isMuted(): boolean {
    return this.muted;
  }

  public getVolume(): number {
    return this.volume;
  }

  /** Creates a soft warm clipping saturation curve for realistic exhaust harmonic richness. */
  private static createSaturationCurve(drive = 2.6): Float32Array<ArrayBuffer> {
    const samples = 256;
    const curve = new Float32Array(new ArrayBuffer(samples * 4));
    for (let i = 0; i < samples; i++) {
      const x = (i * 2) / samples - 1;
      curve[i] = Math.tanh(x * drive) / Math.tanh(drive);
    }
    return curve;
  }

  /** Generates a 2-second looping broadband noise AudioBuffer (zero external assets). */
  private static createNoiseBuffer(ctx: AudioContext): AudioBuffer {
    const length = ctx.sampleRate * 2;
    const buffer = ctx.createBuffer(1, length, ctx.sampleRate);
    const data = buffer.getChannelData(0);
    let last = 0;
    for (let i = 0; i < length; i++) {
      const white = Math.random() * 2 - 1;
      // Slightly pink-tilted broadband noise
      last = 0.72 * last + 0.28 * white;
      data[i] = Math.max(-1, Math.min(1, last * 1.8));
    }
    return buffer;
  }

  /** Must be called from a direct user click/tap gesture (iPadOS Safari requirement). */
  public async start(initialParams?: ProceduralAudioParams): Promise<boolean> {
    if (typeof window === 'undefined') return false;
    const AudioCtxCtor =
      window.AudioContext ||
      (window as unknown as { webkitAudioContext?: typeof AudioContext })
        .webkitAudioContext;
    if (!AudioCtxCtor) return false;

    if (!this.ctx) {
      const ctx = new AudioCtxCtor();
      this.ctx = ctx;

      // Master safety dynamics compressor -> master volume -> speakers
      const limiter = ctx.createDynamicsCompressor();
      limiter.threshold.value = -10;
      limiter.knee.value = 18;
      limiter.ratio.value = 6;
      limiter.attack.value = 0.004;
      limiter.release.value = 0.12;

      const masterGain = ctx.createGain();
      masterGain.gain.value = this.muted ? 0 : this.volume * 0.48;
      limiter.connect(masterGain);
      masterGain.connect(ctx.destination);
      this.masterGain = masterGain;

      /* 1. Firing Harmonic Voice (4 phase-locked layout oscillators -> waveshaper -> exhaust LP) */
      const shaper = ctx.createWaveShaper();
      shaper.curve = ProceduralEngineAudio.createSaturationCurve(2.4);
      shaper.oversample = '2x';

      const exhaustFilter = ctx.createBiquadFilter();
      exhaustFilter.type = 'lowpass';
      exhaustFilter.frequency.value = 340;
      exhaustFilter.Q.value = 1.8;

      const combustionGain = ctx.createGain();
      combustionGain.gain.value = 0.35;

      shaper.connect(exhaustFilter);
      exhaustFilter.connect(combustionGain);
      combustionGain.connect(limiter);
      this.exhaustFilter = exhaustFilter;
      this.combustionGain = combustionGain;

      const oscTypes: OscillatorType[] = ['triangle', 'sawtooth', 'sawtooth', 'triangle'];
      this.oscNodes = [];
      this.oscGains = [];
      for (let i = 0; i < 4; i++) {
        const osc = ctx.createOscillator();
        osc.type = oscTypes[i]!;
        osc.frequency.value = 60 * (i === 0 ? 0.5 : i);
        const g = ctx.createGain();
        g.gain.value = 0.25;
        osc.connect(g);
        g.connect(shaper);
        osc.start();
        this.oscNodes.push(osc);
        this.oscGains.push(g);
      }

      /* Shared noise generator for diesel clatter, surge flutter & mechanical air flow */
      const noiseBuf = ProceduralEngineAudio.createNoiseBuffer(ctx);
      const makeNoiseSource = () => {
        const src = ctx.createBufferSource();
        src.buffer = noiseBuf;
        src.loop = true;
        src.start();
        return src;
      };

      /* 2. High-Pressure CI Diesel Injection Clatter (pulsed bandpass noise) */
      const clatterSrc = makeNoiseSource();
      const clatterFilter = ctx.createBiquadFilter();
      clatterFilter.type = 'bandpass';
      clatterFilter.frequency.value = 1450;
      clatterFilter.Q.value = 2.6;

      const clatterPulseGain = ctx.createGain();
      clatterPulseGain.gain.value = 0.5;
      const clatterLfo = ctx.createOscillator();
      clatterLfo.type = 'sawtooth';
      clatterLfo.frequency.value = 45;
      const clatterLfoDepth = ctx.createGain();
      clatterLfoDepth.gain.value = 0.45;
      clatterLfo.connect(clatterLfoDepth);
      clatterLfoDepth.connect(clatterPulseGain.gain);
      clatterLfo.start();

      const clatterGain = ctx.createGain();
      clatterGain.gain.value = 0;

      clatterSrc.connect(clatterFilter);
      clatterFilter.connect(clatterPulseGain);
      clatterPulseGain.connect(clatterGain);
      clatterGain.connect(limiter);

      this.clatterFilter = clatterFilter;
      this.clatterGain = clatterGain;
      this.clatterLfo = clatterLfo;
      this.clatterLfoDepth = clatterLfoDepth;

      /* 3. Spark-Ignition Metallic Knock Ping (~5.8 kHz ring) */
      const knockOsc = ctx.createOscillator();
      knockOsc.type = 'sine';
      knockOsc.frequency.value = 5850;
      const knockGain = ctx.createGain();
      knockGain.gain.value = 0;
      knockOsc.connect(knockGain);
      knockGain.connect(limiter);
      knockOsc.start();
      this.knockOsc = knockOsc;
      this.knockGain = knockGain;

      /* 4. Turbocharger Compressor Blade-Pass Whine */
      const turboOsc = ctx.createOscillator();
      turboOsc.type = 'sine';
      turboOsc.frequency.value = 2400;
      const turboFilter = ctx.createBiquadFilter();
      turboFilter.type = 'bandpass';
      turboFilter.frequency.value = 2800;
      turboFilter.Q.value = 1.6;
      const turboGain = ctx.createGain();
      turboGain.gain.value = 0;
      turboOsc.connect(turboFilter);
      turboFilter.connect(turboGain);
      turboGain.connect(limiter);
      turboOsc.start();
      this.turboOsc = turboOsc;
      this.turboGain = turboGain;

      /* 5. Compressor Surge Flutter ("chu-chu-chu") */
      const surgeSrc = makeNoiseSource();
      const surgeFilter = ctx.createBiquadFilter();
      surgeFilter.type = 'bandpass';
      surgeFilter.frequency.value = 1150;
      surgeFilter.Q.value = 2.4;
      const surgeMod = ctx.createGain();
      surgeMod.gain.value = 0.5;
      const surgeLfo = ctx.createOscillator();
      surgeLfo.type = 'sine';
      surgeLfo.frequency.value = 9.5;
      const surgeLfoGain = ctx.createGain();
      surgeLfoGain.gain.value = 0.45;
      surgeLfo.connect(surgeLfoGain);
      surgeLfoGain.connect(surgeMod.gain);
      surgeLfo.start();
      const surgeNoiseGain = ctx.createGain();
      surgeNoiseGain.gain.value = 0;
      surgeSrc.connect(surgeFilter);
      surgeFilter.connect(surgeMod);
      surgeMod.connect(surgeNoiseGain);
      surgeNoiseGain.connect(limiter);
      this.surgeLfo = surgeLfo;
      this.surgeLfoGain = surgeLfoGain;
      this.surgeNoiseGain = surgeNoiseGain;

      /* 6. Heavy-Duty Engine Brake Bark (VEB / Exhaust Brake) */
      const brakeOsc = ctx.createOscillator();
      brakeOsc.type = 'square';
      brakeOsc.frequency.value = 105;
      const brakeFilter = ctx.createBiquadFilter();
      brakeFilter.type = 'bandpass';
      brakeFilter.frequency.value = 260;
      brakeFilter.Q.value = 1.4;
      const brakeGain = ctx.createGain();
      brakeGain.gain.value = 0;
      brakeOsc.connect(brakeFilter);
      brakeFilter.connect(brakeGain);
      brakeGain.connect(limiter);
      brakeOsc.start();
      this.brakeOsc = brakeOsc;
      this.brakeFilter = brakeFilter;
      this.brakeGain = brakeGain;

      /* 7. Intake Induction & Valvetrain Broadband Air Flow */
      const mechSrc = makeNoiseSource();
      const mechFilter = ctx.createBiquadFilter();
      mechFilter.type = 'bandpass';
      mechFilter.frequency.value = 680;
      mechFilter.Q.value = 0.85;
      const mechNoiseGain = ctx.createGain();
      mechNoiseGain.gain.value = 0.04;
      mechSrc.connect(mechFilter);
      mechFilter.connect(mechNoiseGain);
      mechNoiseGain.connect(limiter);
      this.mechNoiseGain = mechNoiseGain;

      // Auto-silence cleanly when iPad app / browser tab moves to background
      this.visibilityHandler = () => {
        if (!this.ctx || !this.masterGain) return;
        if (document.hidden) {
          this.masterGain.gain.setTargetAtTime(0, this.ctx.currentTime, 0.03);
        } else if (this.running && !this.muted) {
          this.masterGain.gain.setTargetAtTime(
            this.volume * 0.48,
            this.ctx.currentTime,
            0.05,
          );
        }
      };
      document.addEventListener('visibilitychange', this.visibilityHandler);
    }

    if (this.ctx.state === 'suspended') {
      await this.ctx.resume();
    }

    this.running = true;
    this.muted = false;
    if (this.masterGain && this.ctx) {
      this.masterGain.gain.setTargetAtTime(
        this.volume * 0.48,
        this.ctx.currentTime,
        0.05,
      );
    }
    if (initialParams) {
      this.update(initialParams);
    }
    return true;
  }

  public stop(): void {
    this.running = false;
    if (this.masterGain && this.ctx) {
      this.masterGain.gain.setTargetAtTime(0, this.ctx.currentTime, 0.04);
    }
  }

  public setVolume(vol: number): void {
    this.volume = Math.max(0, Math.min(1, vol));
    if (this.masterGain && this.ctx && this.running && !this.muted) {
      this.masterGain.gain.setTargetAtTime(
        this.volume * 0.48,
        this.ctx.currentTime,
        0.04,
      );
    }
  }

  public setMuted(muted: boolean): void {
    this.muted = muted;
    if (this.masterGain && this.ctx) {
      const target = this.running && !muted ? this.volume * 0.48 : 0;
      this.masterGain.gain.setTargetAtTime(target, this.ctx.currentTime, 0.03);
    }
  }

  public update(p: ProceduralAudioParams): void {
    if (!this.ctx || !this.running) return;
    const now = this.ctx.currentTime;
    const tau = 0.038;

    for (let i = 0; i < 4; i++) {
      const osc = this.oscNodes[i];
      const g = this.oscGains[i];
      const ratio = p.harmonicRatios[i] ?? 1;
      const weight = p.harmonicGains[i] ?? 0.25;
      if (osc) {
        osc.frequency.setTargetAtTime(
          Math.max(16, Math.min(2000, p.firingFreqHz * ratio)),
          now,
          tau,
        );
      }
      if (g) {
        g.gain.setTargetAtTime(weight * 0.28, now, tau);
      }
    }

    this.exhaustFilter?.frequency.setTargetAtTime(p.exhaustCutoffHz, now, tau);
    this.exhaustFilter?.Q.setTargetAtTime(p.exhaustFilterQ, now, tau);
    this.combustionGain?.gain.setTargetAtTime(p.combustionGain * 0.68, now, tau);

    this.clatterFilter?.frequency.setTargetAtTime(p.dieselClatterCenterHz, now, tau);
    this.clatterLfo?.frequency.setTargetAtTime(Math.max(12, p.firingFreqHz), now, tau);
    this.clatterLfoDepth?.gain.setTargetAtTime(0.45, now, tau);
    this.clatterGain?.gain.setTargetAtTime(p.dieselClatterGain * 0.55, now, tau);

    this.knockOsc?.frequency.setTargetAtTime(5600 + p.firingFreqHz * 2.5, now, tau);
    this.knockGain?.gain.setTargetAtTime(p.siKnockPingGain * 0.22, now, tau);

    if (p.turboWhineHz > 0) {
      this.turboOsc?.frequency.setTargetAtTime(p.turboWhineHz, now, tau);
    }
    this.turboGain?.gain.setTargetAtTime(p.turboWhineGain * 0.32, now, tau);

    if (p.surgeFlutterRateHz > 0) {
      this.surgeLfo?.frequency.setTargetAtTime(p.surgeFlutterRateHz, now, tau);
    }
    this.surgeLfoGain?.gain.setTargetAtTime(0.45, now, tau);
    this.surgeNoiseGain?.gain.setTargetAtTime(p.surgeFlutterGain * 0.5, now, tau);

    this.brakeOsc?.frequency.setTargetAtTime(p.engineBrakeBarkHz, now, tau);
    this.brakeFilter?.frequency.setTargetAtTime(
      Math.max(160, p.engineBrakeBarkHz * 2.8),
      now,
      tau,
    );
    this.brakeGain?.gain.setTargetAtTime(p.engineBrakeBarkGain * 0.42, now, tau);

    this.mechNoiseGain?.gain.setTargetAtTime(p.mechanicalNoiseGain * 0.45, now, tau);
  }

  public dispose(): void {
    this.stop();
    if (this.visibilityHandler && typeof document !== 'undefined') {
      document.removeEventListener('visibilitychange', this.visibilityHandler);
      this.visibilityHandler = null;
    }
    if (this.ctx) {
      this.ctx.close().catch(() => {
        // ignore close errors
      });
      this.ctx = null;
    }
    this.oscNodes = [];
    this.oscGains = [];
  }
}
