import type {
  FiringEventAcoustic,
  ProceduralAudioParams,
} from '../sim/audio/audioParams';

export type AudioPerspective = 'exterior' | 'cab';

const WORKLET_PROCESSOR_NAME = 'engine-crank-synth';

/**
 * Self-contained inline AudioWorkletProcessor (100% offline, zero external files).
 *
 * Advances exact 4-stroke crankAngle720 on the dedicated audio render thread (128-sample
 * quantum, zero inner-loop allocations) to synthesize:
 * - Output 0 (Exhaust/Manifold bus): Bank 0 + acoustically delayed Bank 1 shaped blowdown
 *   pressure pulses per cylinder firing event with ~2% organic idle roughness, firing-synced
 *   VEB/Jacobs compression-release exhaust bark, and starter compression-stroke chug.
 * - Output 1 (Engine Block / Top-End bus): Firing-synced CI diesel injection clatter bursts
 *   and firing-gated stochastic SI metallic detonation/knock pings.
 */
const WORKLET_PROCESSOR_SOURCE = `
class EngineCrankSynthProcessor extends AudioWorkletProcessor {
  constructor() {
    super();
    this.crankAngle720 = 0;
    this.rngState = 0x12345678;

    // Target parameters updated via port messages
    this.target = {
      crankFreqHz: 15,
      firingFreqHz: 45,
      combustionGain: 0.35,
      combustPulseSharpness: 0.72,
      dieselClatterGain: 0,
      dieselClatterCenterHz: 1450,
      siKnockPingGain: 0,
      engineBrakeBarkGain: 0,
      engineBrakeBarkHz: 90,
      starterCrankGain: 0,
      starterCatchFlare: 0,
      shiftCutFactor: 1,
      bankDelayMs: 2.1,
    };

    // Smoothed live parameters
    this.cur = Object.assign({}, this.target);

    // Firing events [{ angleDeg, bank, weight, jitterDeg }]
    this.events = [
      { angleDeg: 0, bank: 0, weight: 1, jitterDeg: 0 },
      { angleDeg: 120, bank: 0, weight: 1, jitterDeg: 0 },
      { angleDeg: 240, bank: 0, weight: 1, jitterDeg: 0 },
      { angleDeg: 360, bank: 0, weight: 1, jitterDeg: 0 },
      { angleDeg: 480, bank: 0, weight: 1, jitterDeg: 0 },
      { angleDeg: 600, bank: 0, weight: 1, jitterDeg: 0 },
    ];

    // Pre-allocated pool of overlapping combustion blowdown pulses (zero GC)
    this.pulsePool = [];
    for (let i = 0; i < 10; i++) {
      this.pulsePool.push({
        active: false,
        bank: 0,
        amp: 0,
        atkRem: 1,
        atkStep: 0.99,
        decEnv: 0,
        decStep: 0.999,
        ph0: 0,
        ph1: 0,
        ph2: 0,
        ph3: 0,
        inc0: 0,
        inc1: 0,
        inc2: 0,
        inc3: 0,
        sharp: 0.5,
      });
    }
    this.nextPulseSlot = 0;

    // Bank 1 crossover propagation delay line (512 samples ~10.6 ms @ 48 kHz)
    this.delayBuf = new Float32Array(512);
    this.delayIdx = 0;

    // Firing-synced CI diesel injection clatter SVF + envelope
    this.clatterEnv = 0;
    this.clatterLow = 0;
    this.clatterBand = 0;

    // Firing-synced VEB compression-release exhaust bark SVF + chest thump
    this.vebEnv = 0;
    this.vebPhase = 0;
    this.vebFreq = 120;
    this.vebLow = 0;
    this.vebBand = 0;

    // Firing-gated SI metallic detonation/knock ping dual-mode resonator
    this.knockEnv = 0;
    this.knockPh1 = 0;
    this.knockPh2 = 0;
    this.knockInc1 = (2 * Math.PI * 5720) / sampleRate;
    this.knockInc2 = (2 * Math.PI * 7140) / sampleRate;

    // Starter compression-stroke chug
    this.chugEnv = 0;
    this.chugPhase = 0;

    this.port.onmessage = (ev) => {
      const msg = ev.data;
      if (!msg || typeof msg !== 'object') return;
      if (msg.type === 'params') {
        const p = msg.payload;
        if (typeof p.crankFreqHz === 'number') this.target.crankFreqHz = p.crankFreqHz;
        if (typeof p.firingFreqHz === 'number') this.target.firingFreqHz = p.firingFreqHz;
        if (typeof p.combustionGain === 'number') this.target.combustionGain = p.combustionGain;
        if (typeof p.combustPulseSharpness === 'number') this.target.combustPulseSharpness = p.combustPulseSharpness;
        if (typeof p.dieselClatterGain === 'number') this.target.dieselClatterGain = p.dieselClatterGain;
        if (typeof p.dieselClatterCenterHz === 'number') this.target.dieselClatterCenterHz = p.dieselClatterCenterHz;
        if (typeof p.siKnockPingGain === 'number') this.target.siKnockPingGain = p.siKnockPingGain;
        if (typeof p.engineBrakeBarkGain === 'number') this.target.engineBrakeBarkGain = p.engineBrakeBarkGain;
        if (typeof p.engineBrakeBarkHz === 'number') this.target.engineBrakeBarkHz = p.engineBrakeBarkHz;
        if (typeof p.starterCrankGain === 'number') this.target.starterCrankGain = p.starterCrankGain;
        if (typeof p.starterCatchFlare === 'number') this.target.starterCatchFlare = p.starterCatchFlare;
        if (typeof p.shiftCutFactor === 'number') this.target.shiftCutFactor = p.shiftCutFactor;
        if (typeof p.bankDelayMs === 'number') this.target.bankDelayMs = p.bankDelayMs;
      } else if (msg.type === 'events' && Array.isArray(msg.events) && msg.events.length > 0) {
        this.events = msg.events.map((e) => ({
          angleDeg: Number(e.angleDeg) || 0,
          bank: e.bank === 1 ? 1 : 0,
          weight: Number(e.weight) || 1,
          jitterDeg: 0,
        }));
      }
    };
  }

  nextRand() {
    let x = this.rngState | 0;
    x ^= x << 13;
    x ^= x >>> 17;
    x ^= x << 5;
    this.rngState = x;
    return ((x >>> 0) / 4294967296);
  }

  triggerFiringEvent(ev) {
    const sr = sampleRate;
    const invSr = 1 / sr;
    const TWO_PI = 6.283185307179586;
    const nCyl = Math.max(1, this.events.length);

    // ~2.2% organic cycle-to-cycle roughness at idle, smoothing at higher speed
    const rpmApprox = this.cur.crankFreqHz * 60;
    const idleRough = Math.max(0.008, Math.min(0.032, 0.026 * (1 - (rpmApprox - 600) / 2600)));
    const ampJitter = 1 + (this.nextRand() * 2 - 1) * idleRough;

    const firingHz = Math.max(4, this.cur.firingFreqHz);
    const periodS = Math.max(0.004, Math.min(0.16, 1 / firingHz));
    const sharp = Math.max(0.25, Math.min(0.98, this.cur.combustPulseSharpness));

    // 1. Shaped combustion / exhaust blowdown pressure pulse
    const effectiveCombGain =
      this.cur.combustionGain *
      this.cur.shiftCutFactor *
      (1 + 0.35 * this.cur.starterCatchFlare);

    if (effectiveCombGain > 0.01) {
      const slot = this.pulsePool[this.nextPulseSlot];
      this.nextPulseSlot = (this.nextPulseSlot + 1) % this.pulsePool.length;

      const tauAtk = Math.max(0.00045, 0.0022 - 0.00155 * sharp);
      const tauDec = Math.max(0.0036, Math.min(0.038, periodS * (0.76 - 0.20 * sharp)));

      const f0 = Math.max(30, Math.min(460, firingHz * (1.12 + 0.36 * sharp) + 26));
      const cylNorm = 1 / Math.sqrt(Math.max(1, nCyl / 4));

      slot.active = true;
      slot.bank = ev.bank;
      slot.amp = ev.weight * ampJitter * effectiveCombGain * cylNorm * 0.72;
      slot.atkRem = 1.0;
      slot.atkStep = Math.exp(-invSr / tauAtk);
      slot.decEnv = 1.0;
      slot.decStep = Math.exp(-invSr / tauDec);
      slot.ph0 = 0;
      slot.ph1 = 0;
      slot.ph2 = 0.35;
      slot.ph3 = 0.95;
      slot.inc0 = TWO_PI * (f0 * 0.5) * invSr;
      slot.inc1 = TWO_PI * f0 * invSr;
      slot.inc2 = TWO_PI * (f0 * 2.02) * invSr;
      slot.inc3 = TWO_PI * (f0 * 3.06) * invSr;
      slot.sharp = sharp;
    }

    // 2. Firing-synced CI diesel injection clatter burst
    if (this.cur.dieselClatterGain > 0.005) {
      const burst = (0.82 + 0.32 * this.nextRand()) * ev.weight;
      this.clatterEnv = Math.min(1.5, this.clatterEnv + burst);
    }

    // 3. Firing-synced VEB / Jacobs compression-release exhaust bark
    if (this.cur.engineBrakeBarkGain > 0.005) {
      const burst = (0.85 + 0.25 * this.nextRand()) * ev.weight;
      this.vebEnv = Math.min(1.5, this.vebEnv + burst);
      this.vebPhase = 0;
      this.vebFreq = Math.max(40, Math.min(480, this.cur.engineBrakeBarkHz * 1.48));
    }

    // 4. Firing-gated SI metallic detonation/knock ping (stochastic per firing stroke)
    if (this.cur.siKnockPingGain > 0.005) {
      const prob = Math.min(0.95, 0.50 + this.cur.siKnockPingGain * 1.4);
      if (this.nextRand() < prob) {
        this.knockEnv = Math.min(1.4, this.knockEnv + (0.65 + 0.55 * this.nextRand()));
        const f1 = 5550 + (this.nextRand() - 0.5) * 480;
        const f2 = 7080 + (this.nextRand() - 0.5) * 580;
        this.knockInc1 = TWO_PI * f1 * invSr;
        this.knockInc2 = TWO_PI * f2 * invSr;
      }
    }

    // 5. Starter compression-stroke chug
    if (this.cur.starterCrankGain > 0.25) {
      this.chugEnv = Math.min(1.3, this.chugEnv + (0.85 + 0.22 * this.nextRand()) * ev.weight);
      this.chugPhase = 0;
    }
  }

  process(_inputs, outputs) {
    const outExhaust = outputs[0] && outputs[0][0];
    const outTopEnd = outputs[1] && outputs[1][0];
    if (!outExhaust) return true;

    const frames = outExhaust.length;
    const sr = sampleRate;
    const invSr = 1 / sr;
    const TWO_PI = 6.283185307179586;

    // Block-level smooth slewing
    const slew = 0.16;
    const keys = [
      'firingFreqHz',
      'combustionGain',
      'combustPulseSharpness',
      'dieselClatterGain',
      'dieselClatterCenterHz',
      'siKnockPingGain',
      'engineBrakeBarkGain',
      'engineBrakeBarkHz',
      'starterCrankGain',
      'starterCatchFlare',
      'shiftCutFactor',
      'bankDelayMs',
    ];
    for (let k = 0; k < keys.length; k++) {
      const key = keys[k];
      this.cur[key] += (this.target[key] - this.cur[key]) * slew;
    }

    const nEvents = this.events.length;
    const bankDelaySamples = Math.max(
      1,
      Math.min(480, Math.round(sr * (this.cur.bankDelayMs * 0.001))),
    );

    // SVF coefficients (unconditionally stable for fc <= 0.22 * sr)
    const clatterFc = Math.max(400, Math.min(sr * 0.22, this.cur.dieselClatterCenterHz));
    const clatterF = Math.min(0.62, 2 * Math.sin((Math.PI * clatterFc) * invSr));
    const clatterQInv = 1 / 3.1;
    const clatterDec = Math.exp(-invSr / 0.0038);

    const vebFc = Math.max(160, Math.min(sr * 0.22, this.cur.engineBrakeBarkHz * 2.4 + 90));
    const vebF = Math.min(0.62, 2 * Math.sin((Math.PI * vebFc) * invSr));
    const vebQInv = 1 / 1.55;
    const vebTau = Math.max(0.0055, Math.min(0.020, 0.68 / Math.max(20, this.cur.firingFreqHz)));
    const vebDec = Math.exp(-invSr / vebTau);
    const vebPitchDec = Math.exp(-invSr / 0.009);

    const knockDec = Math.exp(-invSr / 0.0055);
    const chugDec = Math.exp(-invSr / 0.042);

    const crankFreqStep = (this.target.crankFreqHz - this.cur.crankFreqHz) / frames;
    const isCranking = this.cur.starterCrankGain > 0.30;
    const rpmApprox = this.cur.crankFreqHz * 60;
    const timingJitterMax = Math.max(0.08, Math.min(0.65, 0.55 * (1 - (rpmApprox - 600) / 2500)));

    for (let i = 0; i < frames; i++) {
      this.cur.crankFreqHz += crankFreqStep;
      let instCrankHz = Math.max(1.0, this.cur.crankFreqHz);

      // Slow uneven compression-stroke resistance modulation while cranking on starter
      if (isCranking) {
        const compWave = Math.sin((this.crankAngle720 * nEvents * Math.PI) / 360);
        instCrankHz *= 1 - 0.20 * compWave;
      }

      const prevAngle = this.crankAngle720;
      const dTheta = instCrankHz * 360 * invSr;
      let nextAngle = prevAngle + dTheta;
      const wrapped = nextAngle >= 720;
      if (wrapped) nextAngle -= 720;

      // Check firing events crossed during [prevAngle, prevAngle + dTheta)
      for (let e = 0; e < nEvents; e++) {
        const ev = this.events[e];
        let trig = ev.angleDeg + ev.jitterDeg;
        if (trig < 0) trig += 720;
        else if (trig >= 720) trig -= 720;

        const hit = wrapped
          ? (trig >= prevAngle || trig < nextAngle)
          : (trig >= prevAngle && trig < nextAngle);

        if (hit) {
          this.triggerFiringEvent(ev);
          ev.jitterDeg = (this.nextRand() * 2 - 1) * timingJitterMax;
        }
      }
      this.crankAngle720 = nextAngle;

      // Sum overlapping combustion blowdown pulses by bank
      let bank0 = 0;
      let bank1 = 0;
      for (let p = 0; p < this.pulsePool.length; p++) {
        const slot = this.pulsePool[p];
        if (!slot.active) continue;

        slot.atkRem *= slot.atkStep;
        slot.decEnv *= slot.decStep;
        if (slot.decEnv < 0.0005) {
          slot.active = false;
          continue;
        }

        slot.ph0 += slot.inc0;
        slot.ph1 += slot.inc1;
        slot.ph2 += slot.inc2;
        slot.ph3 += slot.inc3;

        const env = (1 - slot.atkRem) * slot.decEnv * slot.amp;
        const body =
          0.32 * Math.cos(slot.ph0) +
          0.54 * Math.sin(slot.ph1) +
          (0.22 + 0.12 * slot.sharp) * Math.sin(slot.ph2) +
          (0.07 + 0.13 * slot.sharp) * Math.sin(slot.ph3);
        const sample = env * body;

        if (slot.bank === 0) bank0 += sample;
        else bank1 += sample;
      }

      // Bank 1 crossover propagation delay
      this.delayBuf[this.delayIdx] = bank1;
      const readIdx = (this.delayIdx - bankDelaySamples) & 511;
      const delayedBank1 = this.delayBuf[readIdx];
      this.delayIdx = (this.delayIdx + 1) & 511;

      let exhaustSample = bank0 + 0.92 * delayedBank1;

      // Shared white noise for this sample
      const white = this.nextRand() * 2 - 1;

      // Firing-synced VEB compression-release exhaust bark
      if (this.vebEnv > 0.0005 && this.cur.engineBrakeBarkGain > 0.003) {
        this.vebEnv *= vebDec;
        const targetFloor = Math.max(32, this.cur.engineBrakeBarkHz * 0.72);
        this.vebFreq = targetFloor + (this.vebFreq - targetFloor) * vebPitchDec;
        this.vebPhase += TWO_PI * this.vebFreq * invSr;
        if (this.vebPhase > TWO_PI) this.vebPhase -= TWO_PI;

        const vebIn = white * this.vebEnv;
        this.vebLow += vebF * this.vebBand;
        const vebHigh = vebIn - this.vebLow - vebQInv * this.vebBand;
        this.vebBand += vebF * vebHigh;

        const chestThump = Math.sin(this.vebPhase) * this.vebEnv;
        exhaustSample +=
          (0.54 * chestThump + 0.62 * this.vebBand) *
          this.cur.engineBrakeBarkGain *
          0.88;
      }

      // Starter compression-stroke air chug
      if (this.chugEnv > 0.0005 && this.cur.starterCrankGain > 0.05) {
        this.chugEnv *= chugDec;
        this.chugPhase += TWO_PI * 92 * invSr;
        const chugThump = (0.65 * Math.sin(this.chugPhase) + 0.35 * white * 0.35) * this.chugEnv;
        exhaustSample += chugThump * this.cur.starterCrankGain * 0.55;
      }

      outExhaust[i] = Number.isFinite(exhaustSample) ? Math.max(-2.5, Math.min(2.5, exhaustSample)) : 0;

      // Output 1: Top-end firing-synced CI diesel clatter + firing-gated SI metallic knock
      if (outTopEnd) {
        let topSample = 0;

        if (this.clatterEnv > 0.0005 && this.cur.dieselClatterGain > 0.003) {
          this.clatterEnv *= clatterDec;
          const cIn = white * this.clatterEnv;
          this.clatterLow += clatterF * this.clatterBand;
          const cHigh = cIn - this.clatterLow - clatterQInv * this.clatterBand;
          this.clatterBand += clatterF * cHigh;
          topSample += this.clatterBand * this.cur.dieselClatterGain * 1.15;
        }

        if (this.knockEnv > 0.0005 && this.cur.siKnockPingGain > 0.003) {
          this.knockEnv *= knockDec;
          this.knockPh1 += this.knockInc1;
          this.knockPh2 += this.knockInc2;
          const ping = (0.64 * Math.sin(this.knockPh1) + 0.36 * Math.sin(this.knockPh2)) * this.knockEnv;
          topSample += ping * this.cur.siKnockPingGain * 0.52;
        }

        outTopEnd[i] = Number.isFinite(topSample) ? Math.max(-2.0, Math.min(2.0, topSample)) : 0;
      }
    }

    return true;
  }
}

registerProcessor('${WORKLET_PROCESSOR_NAME}', EngineCrankSynthProcessor);
`;

function clamp(v: number, min: number, max: number): number {
  if (!Number.isFinite(v)) return min;
  return Math.min(max, Math.max(min, v));
}

function eventSignature(events: readonly FiringEventAcoustic[]): string {
  return events
    .map((e) => `${e.angleDeg.toFixed(1)}:${e.bank}:${e.weight.toFixed(2)}`)
    .join('|');
}

/**
 * Engine Works — v0.5 Crank-Angle Firing-Order Procedural Web Audio Engine Synthesizer
 *
 * Zero static pitch-shifted WAV/MP3 loops (100% offline procedural synthesis).
 * Uses an inline-Blob AudioWorkletProcessor (with automatic graceful fallback to a
 * PeriodicWave + dual-bank AM Web Audio graph when audioWorklet is unavailable) routed
 * through a 3-band exhaust formant EQ, Exterior/Cab perspective filter, 24 Hz DC-blocker
 * HPF, true peak master limiter, and live AnalyserNode (fftSize = 256).
 *
 * iPadOS Safari compliant: AudioContext is created and resumed inside user gestures,
 * recovers from 'interrupted' state on resume/focus/touch, and auto-silences on tab hide.
 */
export class ProceduralEngineAudio {
  private ctx: AudioContext | null = null;
  private cabLowpass: BiquadFilterNode | null = null;
  private cabBoomEq: BiquadFilterNode | null = null;
  private cabHighShelf: BiquadFilterNode | null = null;
  private analyser: AnalyserNode | null = null;
  private masterGain: GainNode | null = null;

  // Shared exhaust shaping & 3-band formant EQ
  private exhaustFilter: BiquadFilterNode | null = null;
  private formantFilters: BiquadFilterNode[] = [];
  private combustionGain: GainNode | null = null;

  // AudioWorklet voice + crossfade gates
  private workletNode: AudioWorkletNode | null = null;
  private workletExhaustGain: GainNode | null = null;
  private workletTopEndGain: GainNode | null = null;
  private workletActive = false;
  private workletAttempted = false;
  private lastEventsSig = '';

  // Enhanced PeriodicWave + dual-bank AM fallback voice
  private fallbackExhaustGain: GainNode | null = null;
  private fallbackTopEndGain: GainNode | null = null;
  private oscNodes: OscillatorNode[] = [];
  private oscGains: GainNode[] = [];
  private bankAmLfo: OscillatorNode | null = null;
  private bankAmDepth: GainNode | null = null;

  // Fallback top-end & VEB nodes (silenced automatically when AudioWorklet takes over)
  private clatterFilter: BiquadFilterNode | null = null;
  private clatterGain: GainNode | null = null;
  private clatterLfo: OscillatorNode | null = null;
  private clatterLfoDepth: GainNode | null = null;

  private knockOsc: OscillatorNode | null = null;
  private knockGain: GainNode | null = null;
  private knockGateLfo: OscillatorNode | null = null;

  private brakeOsc: OscillatorNode | null = null;
  private brakeGain: GainNode | null = null;
  private brakeFilter: BiquadFilterNode | null = null;
  private brakeNoiseGain: GainNode | null = null;

  // Always-active auxiliary aerodynamic / mechanical / transient voices
  private turboOsc: OscillatorNode | null = null;
  private turboHarmOsc: OscillatorNode | null = null;
  private turboFilter: BiquadFilterNode | null = null;
  private turboGain: GainNode | null = null;
  private turboAirFilter: BiquadFilterNode | null = null;
  private turboAirGain: GainNode | null = null;

  private surgeLfo: OscillatorNode | null = null;
  private surgeLfoGain: GainNode | null = null;
  private surgeNoiseGain: GainNode | null = null;

  private wastegateFilter: BiquadFilterNode | null = null;
  private wastegateLfo: OscillatorNode | null = null;
  private wastegateLfoDepth: GainNode | null = null;
  private wastegateGain: GainNode | null = null;

  private starterOsc1: OscillatorNode | null = null;
  private starterOsc2: OscillatorNode | null = null;
  private starterFilter: BiquadFilterNode | null = null;
  private starterModLfo: OscillatorNode | null = null;
  private starterGain: GainNode | null = null;

  private shiftHissGain: GainNode | null = null;
  private mechNoiseGain: GainNode | null = null;

  private running = false;
  private muted = false;
  private volume = 0.55;
  private perspective: AudioPerspective = 'exterior';
  private disposed = false;
  private lastParams: ProceduralAudioParams | null = null;

  private visibilityHandler: (() => void) | null = null;
  private focusHandler: (() => void) | null = null;
  private resumeGestureHandler: (() => void) | null = null;
  private stateChangeHandler: (() => void) | null = null;

  public isRunning(): boolean {
    return this.running;
  }

  public isMuted(): boolean {
    return this.muted;
  }

  public getVolume(): number {
    return this.volume;
  }

  public getPerspective(): AudioPerspective {
    return this.perspective;
  }

  public setPerspective(mode: AudioPerspective): void {
    this.perspective = mode === 'cab' ? 'cab' : 'exterior';
    this.applyPerspectiveFilter(0.06);
  }

  public getAnalyser(): AnalyserNode | null {
    return this.analyser;
  }

  public isUsingWorklet(): boolean {
    return this.workletActive;
  }

  /** Creates a soft warm clipping saturation curve for realistic exhaust harmonic richness. */
  private static createSaturationCurve(drive = 2.4): Float32Array<ArrayBuffer> {
    const samples = 256;
    const curve = new Float32Array(new ArrayBuffer(samples * 4));
    for (let i = 0; i < samples; i++) {
      const x = (i * 2) / samples - 1;
      curve[i] = Math.tanh(x * drive) / Math.tanh(drive);
    }
    return curve;
  }

  /** Creates a warm asymmetric combustion blowdown PeriodicWave for fallback synthesis. */
  private static createCombustionWave(ctx: AudioContext): PeriodicWave {
    const real = new Float32Array([0, 0.18, 0.12, 0.06, 0.03, 0.015, 0.008]);
    const imag = new Float32Array([0, 1.0, 0.54, 0.28, 0.16, 0.08, 0.04]);
    return ctx.createPeriodicWave(real, imag, { disableNormalization: false });
  }

  /** Generates a 2-second looping broadband noise AudioBuffer (zero external assets). */
  private static createNoiseBuffer(ctx: AudioContext): AudioBuffer {
    const length = Math.max(1024, Math.round(ctx.sampleRate * 2));
    const buffer = ctx.createBuffer(1, length, ctx.sampleRate);
    const data = buffer.getChannelData(0);
    let last = 0;
    for (let i = 0; i < length; i++) {
      const white = Math.random() * 2 - 1;
      last = 0.70 * last + 0.30 * white;
      data[i] = Math.max(-1, Math.min(1, last * 1.8));
    }
    return buffer;
  }

  private getTargetMasterGain(): number {
    if (!this.running || this.muted) return 0;
    if (typeof document !== 'undefined' && document.hidden) return 0;
    return this.volume * 0.52;
  }

  private isContextSuspendedOrInterrupted(): boolean {
    if (!this.ctx) return false;
    const st = this.ctx.state as string;
    return st === 'suspended' || st === 'interrupted';
  }

  private async ensureContextRunning(): Promise<void> {
    if (!this.ctx || this.disposed) return;
    if (this.isContextSuspendedOrInterrupted()) {
      try {
        await this.ctx.resume();
      } catch {
        // iPadOS Safari may require the next direct user touch to unlock
      }
    }
    if (this.masterGain && this.ctx) {
      this.masterGain.gain.setTargetAtTime(
        this.getTargetMasterGain(),
        this.ctx.currentTime,
        0.04,
      );
    }
  }

  private applyPerspectiveFilter(tau = 0.06): void {
    if (!this.ctx || !this.cabLowpass || !this.cabBoomEq || !this.cabHighShelf) return;
    const now = this.ctx.currentTime;
    const isCab = this.perspective === 'cab';
    this.cabLowpass.frequency.setTargetAtTime(isCab ? 1150 : 14_500, now, tau);
    this.cabLowpass.Q.setTargetAtTime(isCab ? 0.85 : 0.7, now, tau);
    this.cabBoomEq.gain.setTargetAtTime(isCab ? 5.0 : 0, now, tau);
    this.cabHighShelf.gain.setTargetAtTime(isCab ? -7.5 : 1.5, now, tau);
  }

  private async tryAttachAudioWorklet(): Promise<void> {
    if (this.workletAttempted || this.disposed || !this.ctx) return;
    this.workletAttempted = true;

    const ctx = this.ctx;
    if (
      typeof AudioWorkletNode === 'undefined' ||
      !ctx.audioWorklet ||
      typeof ctx.audioWorklet.addModule !== 'function' ||
      typeof Blob === 'undefined' ||
      typeof URL === 'undefined' ||
      typeof URL.createObjectURL !== 'function'
    ) {
      return;
    }

    let blobUrl: string | null = null;
    try {
      const blob = new Blob([WORKLET_PROCESSOR_SOURCE], {
        type: 'application/javascript',
      });
      blobUrl = URL.createObjectURL(blob);
      await ctx.audioWorklet.addModule(blobUrl);

      if (this.disposed || this.ctx !== ctx) return;

      const node = new AudioWorkletNode(ctx, WORKLET_PROCESSOR_NAME, {
        numberOfInputs: 0,
        numberOfOutputs: 2,
        outputChannelCount: [1, 1],
      });

      if (this.workletExhaustGain && this.workletTopEndGain) {
        node.connect(this.workletExhaustGain, 0);
        node.connect(this.workletTopEndGain, 1);
      }

      this.workletNode = node;
      this.workletActive = true;
      this.lastEventsSig = '';

      if (this.lastParams) {
        this.pushParamsToWorklet(this.lastParams);
      }

      // Smooth 30 ms crossfade from fallback synthesis -> crank-angle AudioWorklet
      const now = ctx.currentTime;
      this.workletExhaustGain?.gain.setTargetAtTime(1.0, now, 0.03);
      this.workletTopEndGain?.gain.setTargetAtTime(1.0, now, 0.03);
      this.fallbackExhaustGain?.gain.setTargetAtTime(0, now, 0.03);
      this.fallbackTopEndGain?.gain.setTargetAtTime(0, now, 0.03);
    } catch {
      // Automatic graceful fallback: PeriodicWave + dual-bank AM graph stays active seamlessly
      this.workletActive = false;
    } finally {
      if (blobUrl) {
        try {
          URL.revokeObjectURL(blobUrl);
        } catch {
          // ignore revoke errors
        }
      }
    }
  }

  private pushParamsToWorklet(p: ProceduralAudioParams): void {
    if (!this.workletNode || !this.workletActive) return;

    const sig = eventSignature(p.firingEventsDeg);
    if (sig !== this.lastEventsSig && p.firingEventsDeg.length > 0) {
      this.lastEventsSig = sig;
      this.workletNode.port.postMessage({
        type: 'events',
        events: p.firingEventsDeg,
      });
    }

    const hasDualBank = p.firingEventsDeg.some((e) => e.bank === 1);
    const bankDelayMs = hasDualBank
      ? p.acousticProfileTag.includes('Boxer')
        ? 2.8
        : p.acousticProfileTag.includes('V8')
          ? 2.3
          : 1.7
      : 0.4;

    this.workletNode.port.postMessage({
      type: 'params',
      payload: {
        crankFreqHz: p.crankFreqHz,
        firingFreqHz: p.firingFreqHz,
        combustionGain: p.combustionGain,
        combustPulseSharpness: p.combustPulseSharpness,
        dieselClatterGain: p.dieselClatterGain,
        dieselClatterCenterHz: p.dieselClatterCenterHz,
        siKnockPingGain: p.siKnockPingGain,
        engineBrakeBarkGain: p.engineBrakeBarkGain,
        engineBrakeBarkHz: p.engineBrakeBarkHz,
        starterCrankGain: p.starterCrankGain,
        starterCatchFlare: p.starterCatchFlare,
        shiftCutFactor: p.shiftCutFactor,
        bankDelayMs,
      },
    });
  }

  /** Must be called from a direct user click/tap gesture (iPadOS Safari requirement). */
  public async start(initialParams?: ProceduralAudioParams): Promise<boolean> {
    if (typeof window === 'undefined') return false;
    const AudioCtxCtor =
      window.AudioContext ||
      (window as unknown as { webkitAudioContext?: typeof AudioContext })
        .webkitAudioContext;
    if (!AudioCtxCtor) return false;

    this.disposed = false;

    if (!this.ctx) {
      const ctx = new AudioCtxCtor();
      this.ctx = ctx;

      /* Master Conditioning Chain:
       * preMixBus -> 24 Hz DC-Blocker HPF -> Perspective (Cab LP / Boom / HighShelf)
       *           -> True Peak Limiter (-2 dB, 20:1) -> Analyser (256) -> masterGain -> speakers */
      const preMixBus = ctx.createGain();
      preMixBus.gain.value = 1.0;

      const dcBlocker = ctx.createBiquadFilter();
      dcBlocker.type = 'highpass';
      dcBlocker.frequency.value = 24;
      dcBlocker.Q.value = 0.707;

      const cabLowpass = ctx.createBiquadFilter();
      cabLowpass.type = 'lowpass';
      cabLowpass.frequency.value = this.perspective === 'cab' ? 1150 : 14_500;
      cabLowpass.Q.value = this.perspective === 'cab' ? 0.85 : 0.7;

      const cabBoomEq = ctx.createBiquadFilter();
      cabBoomEq.type = 'peaking';
      cabBoomEq.frequency.value = 92;
      cabBoomEq.Q.value = 1.4;
      cabBoomEq.gain.value = this.perspective === 'cab' ? 5.0 : 0;

      const cabHighShelf = ctx.createBiquadFilter();
      cabHighShelf.type = 'highshelf';
      cabHighShelf.frequency.value = 2400;
      cabHighShelf.gain.value = this.perspective === 'cab' ? -7.5 : 1.5;

      const limiter = ctx.createDynamicsCompressor();
      limiter.threshold.value = -2;
      limiter.knee.value = 4;
      limiter.ratio.value = 20;
      limiter.attack.value = 0.002;
      limiter.release.value = 0.08;

      const analyser = ctx.createAnalyser();
      analyser.fftSize = 256;
      analyser.smoothingTimeConstant = 0.78;

      const masterGain = ctx.createGain();
      masterGain.gain.value = 0;

      preMixBus.connect(dcBlocker);
      dcBlocker.connect(cabLowpass);
      cabLowpass.connect(cabBoomEq);
      cabBoomEq.connect(cabHighShelf);
      cabHighShelf.connect(limiter);
      limiter.connect(analyser);
      analyser.connect(masterGain);
      masterGain.connect(ctx.destination);

      this.cabLowpass = cabLowpass;
      this.cabBoomEq = cabBoomEq;
      this.cabHighShelf = cabHighShelf;
      this.analyser = analyser;
      this.masterGain = masterGain;

      /* Shared Exhaust Manifold -> Waveshaper -> LP -> 3-Band Exhaust Formant Peaking EQ */
      const shaper = ctx.createWaveShaper();
      shaper.curve = ProceduralEngineAudio.createSaturationCurve(2.35);
      shaper.oversample = '2x';

      const exhaustFilter = ctx.createBiquadFilter();
      exhaustFilter.type = 'lowpass';
      exhaustFilter.frequency.value = 340;
      exhaustFilter.Q.value = 1.8;

      const f1 = ctx.createBiquadFilter();
      f1.type = 'peaking';
      f1.frequency.value = 108;
      f1.Q.value = 2.4;
      f1.gain.value = 4.5;

      const f2 = ctx.createBiquadFilter();
      f2.type = 'peaking';
      f2.frequency.value = 325;
      f2.Q.value = 2.0;
      f2.gain.value = 3.2;

      const f3 = ctx.createBiquadFilter();
      f3.type = 'peaking';
      f3.frequency.value = 980;
      f3.Q.value = 2.4;
      f3.gain.value = 2.0;

      const combustionGain = ctx.createGain();
      combustionGain.gain.value = 0.65;

      shaper.connect(exhaustFilter);
      exhaustFilter.connect(f1);
      f1.connect(f2);
      f2.connect(f3);
      f3.connect(combustionGain);
      combustionGain.connect(preMixBus);

      this.exhaustFilter = exhaustFilter;
      this.formantFilters = [f1, f2, f3];
      this.combustionGain = combustionGain;

      /* AudioWorklet Crossfade Gates (0 until worklet module loads) */
      const workletExhaustGain = ctx.createGain();
      workletExhaustGain.gain.value = 0;
      workletExhaustGain.connect(shaper);
      this.workletExhaustGain = workletExhaustGain;

      const workletTopEndGain = ctx.createGain();
      workletTopEndGain.gain.value = 0;
      workletTopEndGain.connect(preMixBus);
      this.workletTopEndGain = workletTopEndGain;

      /* Fallback Crossfade Gates (1 immediately; smoothly fades to 0 once Worklet activates) */
      const fallbackExhaustGain = ctx.createGain();
      fallbackExhaustGain.gain.value = 1.0;
      fallbackExhaustGain.connect(shaper);
      this.fallbackExhaustGain = fallbackExhaustGain;

      const fallbackTopEndGain = ctx.createGain();
      fallbackTopEndGain.gain.value = 1.0;
      fallbackTopEndGain.connect(preMixBus);
      this.fallbackTopEndGain = fallbackTopEndGain;

      /* 1. Fallback Firing Harmonic Voice (PeriodicWave + Dual-Bank AM) */
      const blowdownWave = ProceduralEngineAudio.createCombustionWave(ctx);
      const bankAmModGain = ctx.createGain();
      bankAmModGain.gain.value = 0.85;
      bankAmModGain.connect(fallbackExhaustGain);

      const bankAmLfo = ctx.createOscillator();
      bankAmLfo.type = 'sine';
      bankAmLfo.frequency.value = 15;
      const bankAmDepth = ctx.createGain();
      bankAmDepth.gain.value = 0.14;
      bankAmLfo.connect(bankAmDepth);
      bankAmDepth.connect(bankAmModGain.gain);
      bankAmLfo.start();
      this.bankAmLfo = bankAmLfo;
      this.bankAmDepth = bankAmDepth;

      this.oscNodes = [];
      this.oscGains = [];
      for (let i = 0; i < 4; i++) {
        const osc = ctx.createOscillator();
        osc.setPeriodicWave(blowdownWave);
        osc.frequency.value = 60 * (i === 0 ? 0.5 : i);
        const g = ctx.createGain();
        g.gain.value = 0.22;
        osc.connect(g);
        g.connect(bankAmModGain);
        osc.start();
        this.oscNodes.push(osc);
        this.oscGains.push(g);
      }

      /* Shared looping broadband noise generator (zero external assets) */
      const noiseBuf = ProceduralEngineAudio.createNoiseBuffer(ctx);
      const makeNoiseSource = () => {
        const src = ctx.createBufferSource();
        src.buffer = noiseBuf;
        src.loop = true;
        src.start();
        return src;
      };

      /* 2. Fallback CI Diesel Clatter (pulsed bandpass noise) */
      const clatterSrc = makeNoiseSource();
      const clatterFilter = ctx.createBiquadFilter();
      clatterFilter.type = 'bandpass';
      clatterFilter.frequency.value = 1450;
      clatterFilter.Q.value = 2.8;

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
      clatterGain.connect(fallbackTopEndGain);

      this.clatterFilter = clatterFilter;
      this.clatterGain = clatterGain;
      this.clatterLfo = clatterLfo;
      this.clatterLfoDepth = clatterLfoDepth;

      /* 3. Fallback SI Metallic Knock Ping (firing-modulated high-Q ping) */
      const knockOsc = ctx.createOscillator();
      knockOsc.type = 'sine';
      knockOsc.frequency.value = 5750;
      const knockModGain = ctx.createGain();
      knockModGain.gain.value = 0.5;
      const knockGateLfo = ctx.createOscillator();
      knockGateLfo.type = 'sawtooth';
      knockGateLfo.frequency.value = 30;
      const knockGateDepth = ctx.createGain();
      knockGateDepth.gain.value = 0.48;
      knockGateLfo.connect(knockGateDepth);
      knockGateDepth.connect(knockModGain.gain);
      knockGateLfo.start();
      const knockGain = ctx.createGain();
      knockGain.gain.value = 0;
      knockOsc.connect(knockModGain);
      knockModGain.connect(knockGain);
      knockGain.connect(fallbackTopEndGain);
      knockOsc.start();
      this.knockOsc = knockOsc;
      this.knockGain = knockGain;
      this.knockGateLfo = knockGateLfo;

      /* 4. Fallback VEB / Compression-Release Exhaust Bark (warm pulsed sawtooth + air puff) */
      const brakeOsc = ctx.createOscillator();
      brakeOsc.type = 'sawtooth';
      brakeOsc.frequency.value = 105;
      const brakeNoiseSrc = makeNoiseSource();
      const brakeNoiseGain = ctx.createGain();
      brakeNoiseGain.gain.value = 0.35;
      const brakeFilter = ctx.createBiquadFilter();
      brakeFilter.type = 'bandpass';
      brakeFilter.frequency.value = 260;
      brakeFilter.Q.value = 1.6;
      const brakeGain = ctx.createGain();
      brakeGain.gain.value = 0;
      brakeOsc.connect(brakeFilter);
      brakeNoiseSrc.connect(brakeNoiseGain);
      brakeNoiseGain.connect(brakeFilter);
      brakeFilter.connect(brakeGain);
      brakeGain.connect(fallbackExhaustGain);
      brakeOsc.start();
      this.brakeOsc = brakeOsc;
      this.brakeFilter = brakeFilter;
      this.brakeGain = brakeGain;
      this.brakeNoiseGain = brakeNoiseGain;

      /* 5. Turbocharger Blade-Pass Whine (DYNAMIC tracking bandpass!) + Aerodynamic Air-Rush */
      const turboOsc = ctx.createOscillator();
      turboOsc.type = 'sine';
      turboOsc.frequency.value = 2400;
      const turboHarmOsc = ctx.createOscillator();
      turboHarmOsc.type = 'triangle';
      turboHarmOsc.frequency.value = 4800;
      const turboHarmGain = ctx.createGain();
      turboHarmGain.gain.value = 0.16;

      const turboFilter = ctx.createBiquadFilter();
      turboFilter.type = 'bandpass';
      turboFilter.frequency.value = 2400;
      turboFilter.Q.value = 1.6;

      const turboGain = ctx.createGain();
      turboGain.gain.value = 0;

      turboOsc.connect(turboFilter);
      turboHarmOsc.connect(turboHarmGain);
      turboHarmGain.connect(turboFilter);
      turboFilter.connect(turboGain);
      turboGain.connect(preMixBus);
      turboOsc.start();
      turboHarmOsc.start();

      const turboAirSrc = makeNoiseSource();
      const turboAirFilter = ctx.createBiquadFilter();
      turboAirFilter.type = 'bandpass';
      turboAirFilter.frequency.value = 1900;
      turboAirFilter.Q.value = 1.1;
      const turboAirGain = ctx.createGain();
      turboAirGain.gain.value = 0;
      turboAirSrc.connect(turboAirFilter);
      turboAirFilter.connect(turboAirGain);
      turboAirGain.connect(preMixBus);

      this.turboOsc = turboOsc;
      this.turboHarmOsc = turboHarmOsc;
      this.turboFilter = turboFilter;
      this.turboGain = turboGain;
      this.turboAirFilter = turboAirFilter;
      this.turboAirGain = turboAirGain;

      /* 6. Compressor Surge Flutter ("chu-chu-chu") */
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
      surgeNoiseGain.connect(preMixBus);
      this.surgeLfo = surgeLfo;
      this.surgeLfoGain = surgeLfoGain;
      this.surgeNoiseGain = surgeNoiseGain;

      /* 7. Wastegate / BOV Lift-Off Flutter ("stu-tu-tu") */
      const wastegateSrc = makeNoiseSource();
      const wastegateFilter = ctx.createBiquadFilter();
      wastegateFilter.type = 'bandpass';
      wastegateFilter.frequency.value = 1750;
      wastegateFilter.Q.value = 2.6;
      const wastegateMod = ctx.createGain();
      wastegateMod.gain.value = 0.52;
      const wastegateLfo = ctx.createOscillator();
      wastegateLfo.type = 'triangle';
      wastegateLfo.frequency.value = 15;
      const wastegateLfoDepth = ctx.createGain();
      wastegateLfoDepth.gain.value = 0.48;
      wastegateLfo.connect(wastegateLfoDepth);
      wastegateLfoDepth.connect(wastegateMod.gain);
      wastegateLfo.start();
      const wastegateGain = ctx.createGain();
      wastegateGain.gain.value = 0;
      wastegateSrc.connect(wastegateFilter);
      wastegateFilter.connect(wastegateMod);
      wastegateMod.connect(wastegateGain);
      wastegateGain.connect(preMixBus);
      this.wastegateFilter = wastegateFilter;
      this.wastegateLfo = wastegateLfo;
      this.wastegateLfoDepth = wastegateLfoDepth;
      this.wastegateGain = wastegateGain;

      /* 8. 24V Starter Motor Planetary Gear-Mesh Whine (compression-modulated) */
      const starterOsc1 = ctx.createOscillator();
      starterOsc1.type = 'sawtooth';
      starterOsc1.frequency.value = 540;
      const starterOsc2 = ctx.createOscillator();
      starterOsc2.type = 'triangle';
      starterOsc2.frequency.value = 1085;
      const starterHarm2Gain = ctx.createGain();
      starterHarm2Gain.gain.value = 0.35;

      const starterFilter = ctx.createBiquadFilter();
      starterFilter.type = 'bandpass';
      starterFilter.frequency.value = 680;
      starterFilter.Q.value = 2.2;

      const starterModGain = ctx.createGain();
      starterModGain.gain.value = 0.72;
      const starterModLfo = ctx.createOscillator();
      starterModLfo.type = 'sine';
      starterModLfo.frequency.value = 9;
      const starterModDepth = ctx.createGain();
      starterModDepth.gain.value = 0.28;
      starterModLfo.connect(starterModDepth);
      starterModDepth.connect(starterModGain.gain);
      starterModLfo.start();

      const starterGain = ctx.createGain();
      starterGain.gain.value = 0;

      starterOsc1.connect(starterFilter);
      starterOsc2.connect(starterHarm2Gain);
      starterHarm2Gain.connect(starterFilter);
      starterFilter.connect(starterModGain);
      starterModGain.connect(starterGain);
      starterGain.connect(preMixBus);
      starterOsc1.start();
      starterOsc2.start();

      this.starterOsc1 = starterOsc1;
      this.starterOsc2 = starterOsc2;
      this.starterFilter = starterFilter;
      this.starterModLfo = starterModLfo;
      this.starterGain = starterGain;

      /* 9. Pneumatic AMT Gear-Shift Air-Valve & Charge-Bleed Hiss */
      const shiftHissSrc = makeNoiseSource();
      const shiftHissFilter = ctx.createBiquadFilter();
      shiftHissFilter.type = 'highpass';
      shiftHissFilter.frequency.value = 2900;
      shiftHissFilter.Q.value = 0.8;
      const shiftHissGain = ctx.createGain();
      shiftHissGain.gain.value = 0;
      shiftHissSrc.connect(shiftHissFilter);
      shiftHissFilter.connect(shiftHissGain);
      shiftHissGain.connect(preMixBus);
      this.shiftHissGain = shiftHissGain;

      /* 10. Intake Induction & Valvetrain Broadband Air Flow */
      const mechSrc = makeNoiseSource();
      const mechFilter = ctx.createBiquadFilter();
      mechFilter.type = 'bandpass';
      mechFilter.frequency.value = 680;
      mechFilter.Q.value = 0.85;
      const mechNoiseGain = ctx.createGain();
      mechNoiseGain.gain.value = 0.04;
      mechSrc.connect(mechFilter);
      mechFilter.connect(mechNoiseGain);
      mechNoiseGain.connect(preMixBus);
      this.mechNoiseGain = mechNoiseGain;

      /* iPadOS Safari 'interrupted' state recovery + visibilitychange background auto-mute */
      this.visibilityHandler = () => {
        if (!this.ctx || !this.masterGain) return;
        if (document.hidden) {
          this.masterGain.gain.setTargetAtTime(0, this.ctx.currentTime, 0.03);
        } else if (this.running && !this.muted) {
          void this.ensureContextRunning();
        }
      };
      this.focusHandler = () => {
        if (this.running && !this.muted && !document.hidden) {
          void this.ensureContextRunning();
        }
      };
      this.resumeGestureHandler = () => {
        if (
          this.running &&
          !this.muted &&
          this.isContextSuspendedOrInterrupted()
        ) {
          void this.ensureContextRunning();
        }
      };
      this.stateChangeHandler = () => {
        if (
          this.running &&
          !this.muted &&
          !document.hidden &&
          (this.ctx?.state as string) === 'interrupted'
        ) {
          void this.ensureContextRunning();
        }
      };

      document.addEventListener('visibilitychange', this.visibilityHandler);
      window.addEventListener('focus', this.focusHandler);
      window.addEventListener('pointerdown', this.resumeGestureHandler, {
        passive: true,
      });
      ctx.addEventListener('statechange', this.stateChangeHandler);

      // Kick off inline-Blob AudioWorklet load without blocking user-gesture unlock
      void this.tryAttachAudioWorklet();
    }

    this.running = true;
    this.muted = false;
    await this.ensureContextRunning();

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
    this.volume = clamp(vol, 0, 1);
    if (this.masterGain && this.ctx && this.running && !this.muted) {
      this.masterGain.gain.setTargetAtTime(
        this.getTargetMasterGain(),
        this.ctx.currentTime,
        0.04,
      );
    }
  }

  public setMuted(muted: boolean): void {
    this.muted = muted;
    if (this.masterGain && this.ctx) {
      this.masterGain.gain.setTargetAtTime(
        this.getTargetMasterGain(),
        this.ctx.currentTime,
        0.03,
      );
    }
  }

  public update(p: ProceduralAudioParams): void {
    this.lastParams = p;
    if (!this.ctx || !this.running) return;

    // Recover gracefully if iPadOS Safari transitioned AudioContext to 'interrupted'
    if (
      !this.muted &&
      typeof document !== 'undefined' &&
      !document.hidden &&
      (this.ctx.state as string) === 'interrupted'
    ) {
      void this.ensureContextRunning();
    }

    const now = this.ctx.currentTime;
    const tau = 0.035;

    // 1. Push crank-angle firing events & synthesis params to AudioWorklet when active
    if (this.workletActive) {
      this.pushParamsToWorklet(p);
    }

    // 2. Shared exhaust LP filter + 3-band exhaust formant peaking EQ
    this.exhaustFilter?.frequency.setTargetAtTime(
      clamp(p.exhaustCutoffHz, 90, 4800),
      now,
      tau,
    );
    this.exhaustFilter?.Q.setTargetAtTime(clamp(p.exhaustFilterQ, 0.7, 5.0), now, tau);

    const formants = p.exhaustFormantsHz;
    if (this.formantFilters.length === 3 && formants) {
      this.formantFilters[0]!.frequency.setTargetAtTime(clamp(formants[0], 55, 320), now, tau);
      this.formantFilters[1]!.frequency.setTargetAtTime(clamp(formants[1], 160, 950), now, tau);
      this.formantFilters[2]!.frequency.setTargetAtTime(clamp(formants[2], 450, 2800), now, tau);
      // Modulate upper formant crispness with combustion pulse sharpness
      this.formantFilters[2]!.gain.setTargetAtTime(
        1.2 + 2.4 * clamp(p.combustPulseSharpness, 0, 1),
        now,
        tau,
      );
    }

    // Keep master combustion bus level balanced (worklet handles its own shiftCut/combGain)
    const masterCombLevel = this.workletActive
      ? 0.92
      : clamp(p.combustionGain * p.shiftCutFactor * 0.74, 0, 1.0);
    this.combustionGain?.gain.setTargetAtTime(masterCombLevel, now, tau);

    // 3. Fallback synthesis updates (only audible when AudioWorklet isn't active)
    if (!this.workletActive) {
      for (let i = 0; i < 4; i++) {
        const osc = this.oscNodes[i];
        const g = this.oscGains[i];
        const ratio = p.harmonicRatios[i] ?? 1;
        const weight = p.harmonicGains[i] ?? 0.25;
        if (osc) {
          osc.frequency.setTargetAtTime(
            clamp(p.firingFreqHz * ratio, 16, 2200),
            now,
            tau,
          );
        }
        if (g) {
          g.gain.setTargetAtTime(weight * 0.27, now, tau);
        }
      }
      const hasUnevenBurble = p.harmonicGains[0] >= 0.45;
      this.bankAmLfo?.frequency.setTargetAtTime(
        clamp(p.crankFreqHz * 0.5, 4, 80),
        now,
        tau,
      );
      this.bankAmDepth?.gain.setTargetAtTime(hasUnevenBurble ? 0.24 : 0.06, now, tau);

      this.clatterFilter?.frequency.setTargetAtTime(p.dieselClatterCenterHz, now, tau);
      this.clatterLfo?.frequency.setTargetAtTime(Math.max(8, p.firingFreqHz), now, tau);
      this.clatterLfoDepth?.gain.setTargetAtTime(0.45, now, tau);
      this.clatterGain?.gain.setTargetAtTime(p.dieselClatterGain * 0.52, now, tau);

      this.knockOsc?.frequency.setTargetAtTime(5600 + p.firingFreqHz * 2.4, now, tau);
      this.knockGateLfo?.frequency.setTargetAtTime(
        clamp(p.firingFreqHz * 0.65, 8, 120),
        now,
        tau,
      );
      this.knockGain?.gain.setTargetAtTime(p.siKnockPingGain * 0.24, now, tau);

      this.brakeOsc?.frequency.setTargetAtTime(clamp(p.engineBrakeBarkHz, 22, 420), now, tau);
      this.brakeFilter?.frequency.setTargetAtTime(
        clamp(p.engineBrakeBarkHz * 2.5, 160, 1200),
        now,
        tau,
      );
      this.brakeNoiseGain?.gain.setTargetAtTime(
        p.engineBrakeBarkGain > 0 ? 0.42 : 0,
        now,
        tau,
      );
      this.brakeGain?.gain.setTargetAtTime(p.engineBrakeBarkGain * 0.44, now, tau);
    }

    // 4. Turbocharger blade-pass whine (with DYNAMIC tracking bandpass!) + compressor air-rush
    if (p.turboWhineHz > 0) {
      const whineHz = clamp(p.turboWhineHz, 450, 9500);
      this.turboOsc?.frequency.setTargetAtTime(whineHz, now, tau);
      this.turboHarmOsc?.frequency.setTargetAtTime(
        Math.min(12_000, whineHz * 2.0),
        now,
        tau,
      );
      this.turboFilter?.frequency.setTargetAtTime(whineHz, now, tau);
      this.turboAirFilter?.frequency.setTargetAtTime(
        clamp(whineHz * 0.72, 650, 5200),
        now,
        tau,
      );
    }
    this.turboGain?.gain.setTargetAtTime(p.turboWhineGain * 0.34, now, tau);
    this.turboAirGain?.gain.setTargetAtTime(p.turboWhineGain * 0.44, now, tau);

    // 5. Compressor surge rhythmic flutter
    if (p.surgeFlutterRateHz > 0) {
      this.surgeLfo?.frequency.setTargetAtTime(p.surgeFlutterRateHz, now, tau);
    }
    this.surgeLfoGain?.gain.setTargetAtTime(0.46, now, tau);
    this.surgeNoiseGain?.gain.setTargetAtTime(p.surgeFlutterGain * 0.50, now, tau);

    // 6. Crisp wastegate / BOV lift-off flutter
    if (p.wastegateFlutterHz > 0) {
      this.wastegateLfo?.frequency.setTargetAtTime(
        clamp(p.wastegateFlutterHz, 8, 26),
        now,
        0.02,
      );
      this.wastegateFilter?.frequency.setTargetAtTime(
        clamp(1450 + p.wastegateFlutterHz * 42, 1300, 2600),
        now,
        0.025,
      );
    }
    this.wastegateLfoDepth?.gain.setTargetAtTime(0.48, now, 0.02);
    this.wastegateGain?.gain.setTargetAtTime(
      clamp(p.wastegateFlutterGain * 0.48, 0, 0.46),
      now,
      0.022,
    );

    // 7. 24V Starter motor gear-mesh whine + compression cadence
    if (p.starterMotorHz > 0) {
      const mHz = clamp(p.starterMotorHz, 260, 1400);
      this.starterOsc1?.frequency.setTargetAtTime(mHz, now, 0.03);
      this.starterOsc2?.frequency.setTargetAtTime(mHz * 2.02, now, 0.03);
      this.starterFilter?.frequency.setTargetAtTime(mHz * 1.15, now, 0.03);
      this.starterModLfo?.frequency.setTargetAtTime(
        clamp(p.firingFreqHz, 3, 40),
        now,
        0.03,
      );
    }
    this.starterGain?.gain.setTargetAtTime(
      clamp(p.starterCrankGain * 0.28, 0, 0.30),
      now,
      0.03,
    );

    // 8. Pneumatic AMT shift air-bleed hiss
    this.shiftHissGain?.gain.setTargetAtTime(
      clamp(p.shiftHissGain * 0.34, 0, 0.28),
      now,
      0.022,
    );

    // 9. Intake induction & valvetrain broadband mechanical air flow
    this.mechNoiseGain?.gain.setTargetAtTime(p.mechanicalNoiseGain * 0.44, now, tau);
  }

  public dispose(): void {
    this.disposed = true;
    this.stop();

    if (this.visibilityHandler && typeof document !== 'undefined') {
      document.removeEventListener('visibilitychange', this.visibilityHandler);
      this.visibilityHandler = null;
    }
    if (this.focusHandler && typeof window !== 'undefined') {
      window.removeEventListener('focus', this.focusHandler);
      this.focusHandler = null;
    }
    if (this.resumeGestureHandler && typeof window !== 'undefined') {
      window.removeEventListener('pointerdown', this.resumeGestureHandler);
      this.resumeGestureHandler = null;
    }
    if (this.stateChangeHandler && this.ctx) {
      this.ctx.removeEventListener('statechange', this.stateChangeHandler);
      this.stateChangeHandler = null;
    }

    if (this.workletNode) {
      try {
        this.workletNode.port.onmessage = null;
        this.workletNode.disconnect();
      } catch {
        // ignore disconnect errors
      }
      this.workletNode = null;
    }
    this.workletActive = false;
    this.workletAttempted = false;

    if (this.ctx) {
      this.ctx.close().catch(() => {
        // ignore close errors
      });
      this.ctx = null;
    }

    this.cabLowpass = null;
    this.cabBoomEq = null;
    this.cabHighShelf = null;
    this.analyser = null;
    this.masterGain = null;
    this.exhaustFilter = null;
    this.formantFilters = [];
    this.combustionGain = null;
    this.workletExhaustGain = null;
    this.workletTopEndGain = null;
    this.fallbackExhaustGain = null;
    this.fallbackTopEndGain = null;
    this.oscNodes = [];
    this.oscGains = [];
    this.bankAmLfo = null;
    this.bankAmDepth = null;
    this.clatterFilter = null;
    this.clatterGain = null;
    this.clatterLfo = null;
    this.clatterLfoDepth = null;
    this.knockOsc = null;
    this.knockGain = null;
    this.knockGateLfo = null;
    this.brakeOsc = null;
    this.brakeGain = null;
    this.brakeFilter = null;
    this.brakeNoiseGain = null;
    this.turboOsc = null;
    this.turboHarmOsc = null;
    this.turboFilter = null;
    this.turboGain = null;
    this.turboAirFilter = null;
    this.turboAirGain = null;
    this.surgeLfo = null;
    this.surgeLfoGain = null;
    this.surgeNoiseGain = null;
    this.wastegateFilter = null;
    this.wastegateLfo = null;
    this.wastegateLfoDepth = null;
    this.wastegateGain = null;
    this.starterOsc1 = null;
    this.starterOsc2 = null;
    this.starterFilter = null;
    this.starterModLfo = null;
    this.starterGain = null;
    this.shiftHissGain = null;
    this.mechNoiseGain = null;
  }
}
