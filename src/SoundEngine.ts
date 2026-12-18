import { GameSettings } from './types';

export class SoundEngine {
  private ctx: AudioContext | null = null;
  private masterGain: GainNode | null = null;
  private engineBusGain: GainNode | null = null;
  private sfxBusGain: GainNode | null = null;

  // Engine continuous nodes
  private motorOsc1: OscillatorNode | null = null;
  private motorOsc2: OscillatorNode | null = null;
  private turbineOsc: OscillatorNode | null = null;
  private motorFilter: BiquadFilterNode | null = null;
  private motorGain: GainNode | null = null;
  private turbineGain: GainNode | null = null;

  // Wind / lateral strafe noise nodes
  private noiseSource: AudioBufferSourceNode | null = null;
  private noiseFilter: BiquadFilterNode | null = null;
  private noiseGain: GainNode | null = null;
  private noiseBuffer: AudioBuffer | null = null;

  private masterVol = 0.75;
  private engineVol = 0.7;
  private sfxVol = 0.85;
  private flightActive = false;
  private initialized = false;
  private disposed = false;

  constructor(initialSettings?: Pick<GameSettings, 'masterVolume' | 'engineVolume' | 'sfxVolume'>) {
    if (initialSettings) {
      this.masterVol = initialSettings.masterVolume;
      this.engineVol = initialSettings.engineVolume;
      this.sfxVol = initialSettings.sfxVolume;
    }
  }

  public unlock(): void {
    if (this.disposed) return;

    if (!this.ctx) {
      const AudioCtx =
        window.AudioContext ||
        (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
      if (!AudioCtx) return;

      this.ctx = new AudioCtx();
      this.setupGraph();
      this.initialized = true;
    }

    if (this.ctx && this.ctx.state === 'suspended') {
      this.ctx.resume().catch(() => {});
    }
  }

  private setupGraph(): void {
    if (!this.ctx) return;
    const now = this.ctx.currentTime;

    this.masterGain = this.ctx.createGain();
    this.masterGain.gain.setValueAtTime(this.masterVol, now);
    this.masterGain.connect(this.ctx.destination);

    this.engineBusGain = this.ctx.createGain();
    this.engineBusGain.gain.setValueAtTime(this.engineVol, now);
    this.engineBusGain.connect(this.masterGain);

    this.sfxBusGain = this.ctx.createGain();
    this.sfxBusGain.gain.setValueAtTime(this.sfxVol, now);
    this.sfxBusGain.connect(this.masterGain);

    // Continuous quadcopter motor synthesis (dual detuned oscillators + low-pass)
    this.motorFilter = this.ctx.createBiquadFilter();
    this.motorFilter.type = 'lowpass';
    this.motorFilter.frequency.setValueAtTime(220, now);
    this.motorFilter.Q.setValueAtTime(2.4, now);

    this.motorGain = this.ctx.createGain();
    this.motorGain.gain.setValueAtTime(0.0001, now);

    this.motorOsc1 = this.ctx.createOscillator();
    this.motorOsc1.type = 'sawtooth';
    this.motorOsc1.frequency.setValueAtTime(92, now);

    this.motorOsc2 = this.ctx.createOscillator();
    this.motorOsc2.type = 'triangle';
    this.motorOsc2.frequency.setValueAtTime(184.5, now);

    const osc1Mix = this.ctx.createGain();
    osc1Mix.gain.setValueAtTime(0.38, now);
    const osc2Mix = this.ctx.createGain();
    osc2Mix.gain.setValueAtTime(0.55, now);

    this.motorOsc1.connect(osc1Mix);
    this.motorOsc2.connect(osc2Mix);
    osc1Mix.connect(this.motorFilter);
    osc2Mix.connect(this.motorFilter);
    this.motorFilter.connect(this.motorGain);
    this.motorGain.connect(this.engineBusGain);

    // Boost turbine layer
    this.turbineOsc = this.ctx.createOscillator();
    this.turbineOsc.type = 'sine';
    this.turbineOsc.frequency.setValueAtTime(340, now);

    this.turbineGain = this.ctx.createGain();
    this.turbineGain.gain.setValueAtTime(0.0001, now);

    this.turbineOsc.connect(this.turbineGain);
    this.turbineGain.connect(this.engineBusGain);

    this.motorOsc1.start(now);
    this.motorOsc2.start(now);
    this.turbineOsc.start(now);

    // Procedural white-noise buffer for lateral strafe & wind whoosh
    const sampleRate = this.ctx.sampleRate;
    const length = sampleRate * 2;
    this.noiseBuffer = this.ctx.createBuffer(1, length, sampleRate);
    const data = this.noiseBuffer.getChannelData(0);
    for (let i = 0; i < length; i++) {
      data[i] = Math.random() * 2 - 1;
    }

    this.noiseSource = this.ctx.createBufferSource();
    this.noiseSource.buffer = this.noiseBuffer;
    this.noiseSource.loop = true;

    this.noiseFilter = this.ctx.createBiquadFilter();
    this.noiseFilter.type = 'bandpass';
    this.noiseFilter.frequency.setValueAtTime(420, now);
    this.noiseFilter.Q.setValueAtTime(1.8, now);

    this.noiseGain = this.ctx.createGain();
    this.noiseGain.gain.setValueAtTime(0.0001, now);

    this.noiseSource.connect(this.noiseFilter);
    this.noiseFilter.connect(this.noiseGain);
    this.noiseGain.connect(this.engineBusGain);
    this.noiseSource.start(now);
  }

  public setVolumes(master: number, engine: number, sfx: number): void {
    this.masterVol = master;
    this.engineVol = engine;
    this.sfxVol = sfx;

    if (!this.ctx || !this.masterGain || !this.engineBusGain || !this.sfxBusGain) return;
    const now = this.ctx.currentTime;
    this.masterGain.gain.setTargetAtTime(master, now, 0.04);
    this.engineBusGain.gain.setTargetAtTime(engine, now, 0.04);
    this.sfxBusGain.gain.setTargetAtTime(sfx, now, 0.04);
  }

  public setFlightActive(active: boolean): void {
    this.flightActive = active;
    if (!active && this.ctx && this.motorGain && this.noiseGain && this.turbineGain) {
      const now = this.ctx.currentTime;
      this.motorGain.gain.setTargetAtTime(0.0001, now, 0.08);
      this.noiseGain.gain.setTargetAtTime(0.0001, now, 0.08);
      this.turbineGain.gain.setTargetAtTime(0.0001, now, 0.08);
    }
  }

  /**
   * Real-time motor & strafe wind synthesis driven by flight telemetry.
   * @param speedNorm 0..1 normalized forward/total speed
   * @param lateralNorm 0..1 normalized lateral/strafe speed
   * @param verticalNorm 0..1 normalized climb effort
   * @param boosting true when Turbo is active
   */
  public updateFlightAudio(
    speedNorm: number,
    lateralNorm: number,
    verticalNorm: number,
    boosting: boolean
  ): void {
    if (!this.initialized || !this.ctx || this.ctx.state !== 'running') return;
    if (!this.motorOsc1 || !this.motorOsc2 || !this.motorFilter || !this.motorGain) return;
    if (!this.noiseFilter || !this.noiseGain || !this.turbineOsc || !this.turbineGain) return;

    const now = this.ctx.currentTime;
    if (!this.flightActive) {
      this.motorGain.gain.setTargetAtTime(0.0001, now, 0.08);
      this.noiseGain.gain.setTargetAtTime(0.0001, now, 0.08);
      this.turbineGain.gain.setTargetAtTime(0.0001, now, 0.08);
      return;
    }

    const throttleLoad = Math.min(1.4, speedNorm * 0.8 + verticalNorm * 0.35 + (boosting ? 0.45 : 0));

    // Rotor fundamental frequency & overtone
    const baseFreq = 86 + throttleLoad * 95 + (boosting ? 32 : 0);
    this.motorOsc1.frequency.setTargetAtTime(baseFreq, now, 0.06);
    this.motorOsc2.frequency.setTargetAtTime(baseFreq * 2.01, now, 0.06);

    // Low-pass cutoff opens up with speed & turbo
    const cutoff = 210 + throttleLoad * 520 + (boosting ? 420 : 0);
    this.motorFilter.frequency.setTargetAtTime(cutoff, now, 0.06);

    const targetMotorGain = 0.09 + Math.min(0.14, throttleLoad * 0.11);
    this.motorGain.gain.setTargetAtTime(targetMotorGain, now, 0.06);

    // Boost turbine whine
    const turbineFreq = 320 + speedNorm * 240 + (boosting ? 260 : 0);
    this.turbineOsc.frequency.setTargetAtTime(turbineFreq, now, 0.07);
    this.turbineGain.gain.setTargetAtTime(boosting ? 0.075 : 0.0001, now, 0.08);

    // Lateral strafe & aerodynamic wind band-pass noise
    const strafeEnergy = Math.min(1, lateralNorm * 1.15 + speedNorm * 0.25);
    const windFreq = 360 + strafeEnergy * 1150 + (boosting ? 350 : 0);
    const windGain = 0.008 + lateralNorm * 0.13 + (boosting ? 0.06 : 0);
    this.noiseFilter.frequency.setTargetAtTime(windFreq, now, 0.05);
    this.noiseFilter.Q.setTargetAtTime(1.4 + lateralNorm * 2.2, now, 0.05);
    this.noiseGain.gain.setTargetAtTime(windGain, now, 0.05);
  }

  /** Dynamic whoosh burst when executing a 360° Barrel Roll / Flip */
  public playManeuverWhoosh(): void {
    this.unlock();
    if (!this.ctx || !this.sfxBusGain || !this.noiseBuffer) return;
    const now = this.ctx.currentTime;

    const src = this.ctx.createBufferSource();
    src.buffer = this.noiseBuffer;

    const filter = this.ctx.createBiquadFilter();
    filter.type = 'bandpass';
    filter.Q.setValueAtTime(2.6, now);
    filter.frequency.setValueAtTime(260, now);
    filter.frequency.exponentialRampToValueAtTime(1900, now + 0.16);
    filter.frequency.exponentialRampToValueAtTime(340, now + 0.44);

    const gain = this.ctx.createGain();
    gain.gain.setValueAtTime(0.001, now);
    gain.gain.linearRampToValueAtTime(0.32, now + 0.12);
    gain.gain.exponentialRampToValueAtTime(0.001, now + 0.46);

    src.connect(filter);
    filter.connect(gain);
    gain.connect(this.sfxBusGain);

    src.start(now);
    src.stop(now + 0.48);
  }

  /** Harmonic arpeggio whose pitch climbs with current combo (x1..x5) */
  public playRingPass(
    combo: number,
    isSpecial: boolean,
    hasManeuverBonus: boolean,
    isFinish: boolean
  ): void {
    this.unlock();
    if (!this.ctx || !this.sfxBusGain) return;
    const now = this.ctx.currentTime;

    // Semitone transpose based on combo level (x1 -> +0, x2 -> +2, x3 -> +4, x4 -> +7, x5 -> +9)
    const comboSemitones = [0, 0, 2, 4, 7, 9][Math.min(5, Math.max(1, combo))] ?? 0;
    const rootHz = 392.0 * Math.pow(2, comboSemitones / 12); // G4 base

    let ratios: number[];
    if (isFinish) {
      ratios = [1, 1.25, 1.5, 2.0, 2.5];
    } else if (isSpecial) {
      ratios = [1, 1.25, 1.5, 1.875, 2.0];
    } else {
      ratios = [1, 1.25, 1.5, 2.0];
    }

    if (hasManeuverBonus && !isFinish) {
      ratios = [...ratios, 2.5];
    }

    const stepDelay = isFinish ? 0.075 : 0.055;

    ratios.forEach((ratio, idx) => {
      if (!this.ctx || !this.sfxBusGain) return;
      const start = now + idx * stepDelay;
      const osc = this.ctx.createOscillator();
      const gain = this.ctx.createGain();

      osc.type = isSpecial || isFinish ? 'triangle' : 'sine';
      osc.frequency.setValueAtTime(rootHz * ratio, start);

      const peak = isSpecial || isFinish ? 0.22 : 0.18;
      const dur = idx === ratios.length - 1 ? 0.42 : 0.22;

      gain.gain.setValueAtTime(0.0001, start);
      gain.gain.linearRampToValueAtTime(peak, start + 0.015);
      gain.gain.exponentialRampToValueAtTime(0.0001, start + dur);

      osc.connect(gain);
      gain.connect(this.sfxBusGain);

      osc.start(start);
      osc.stop(start + dur + 0.02);
    });
  }

  /** Deep synthetic bass impact on obstacle/terrain bounce */
  public playCollision(intensity = 1): void {
    this.unlock();
    if (!this.ctx || !this.sfxBusGain) return;
    const now = this.ctx.currentTime;
    const strength = Math.min(1, Math.max(0.35, intensity));

    // Sub-bass thump
    const osc = this.ctx.createOscillator();
    osc.type = 'sine';
    osc.frequency.setValueAtTime(125, now);
    osc.frequency.exponentialRampToValueAtTime(34, now + 0.24);

    const oscGain = this.ctx.createGain();
    oscGain.gain.setValueAtTime(0.45 * strength, now);
    oscGain.gain.exponentialRampToValueAtTime(0.001, now + 0.28);

    osc.connect(oscGain);
    oscGain.connect(this.sfxBusGain);
    osc.start(now);
    osc.stop(now + 0.3);

    // Filtered impact crunch
    if (this.noiseBuffer) {
      const noise = this.ctx.createBufferSource();
      noise.buffer = this.noiseBuffer;

      const filter = this.ctx.createBiquadFilter();
      filter.type = 'lowpass';
      filter.frequency.setValueAtTime(650, now);
      filter.frequency.exponentialRampToValueAtTime(120, now + 0.18);

      const nGain = this.ctx.createGain();
      nGain.gain.setValueAtTime(0.24 * strength, now);
      nGain.gain.exponentialRampToValueAtTime(0.001, now + 0.2);

      noise.connect(filter);
      filter.connect(nGain);
      nGain.connect(this.sfxBusGain);
      noise.start(now);
      noise.stop(now + 0.22);
    }
  }

  public playMenuFocus(): void {
    this.unlock();
    if (!this.ctx || !this.sfxBusGain) return;
    const now = this.ctx.currentTime;

    const osc = this.ctx.createOscillator();
    osc.type = 'sine';
    osc.frequency.setValueAtTime(660, now);
    osc.frequency.exponentialRampToValueAtTime(780, now + 0.045);

    const gain = this.ctx.createGain();
    gain.gain.setValueAtTime(0.0001, now);
    gain.gain.linearRampToValueAtTime(0.08, now + 0.008);
    gain.gain.exponentialRampToValueAtTime(0.0001, now + 0.055);

    osc.connect(gain);
    gain.connect(this.sfxBusGain);
    osc.start(now);
    osc.stop(now + 0.06);
  }

  public playMenuConfirm(): void {
    this.unlock();
    if (!this.ctx || !this.sfxBusGain) return;
    const now = this.ctx.currentTime;

    [523.25, 783.99].forEach((freq, i) => {
      if (!this.ctx || !this.sfxBusGain) return;
      const start = now + i * 0.055;
      const osc = this.ctx.createOscillator();
      osc.type = 'triangle';
      osc.frequency.setValueAtTime(freq, start);

      const gain = this.ctx.createGain();
      gain.gain.setValueAtTime(0.0001, start);
      gain.gain.linearRampToValueAtTime(0.14, start + 0.01);
      gain.gain.exponentialRampToValueAtTime(0.0001, start + 0.14);

      osc.connect(gain);
      gain.connect(this.sfxBusGain);
      osc.start(start);
      osc.stop(start + 0.16);
    });
  }

  public playMenuBack(): void {
    this.unlock();
    if (!this.ctx || !this.sfxBusGain) return;
    const now = this.ctx.currentTime;

    const osc = this.ctx.createOscillator();
    osc.type = 'triangle';
    osc.frequency.setValueAtTime(420, now);
    osc.frequency.exponentialRampToValueAtTime(280, now + 0.11);

    const gain = this.ctx.createGain();
    gain.gain.setValueAtTime(0.0001, now);
    gain.gain.linearRampToValueAtTime(0.11, now + 0.01);
    gain.gain.exponentialRampToValueAtTime(0.0001, now + 0.12);

    osc.connect(gain);
    gain.connect(this.sfxBusGain);
    osc.start(now);
    osc.stop(now + 0.14);
  }

  public playCameraSwitch(): void {
    this.unlock();
    if (!this.ctx || !this.sfxBusGain) return;
    const now = this.ctx.currentTime;

    const osc = this.ctx.createOscillator();
    osc.type = 'sine';
    osc.frequency.setValueAtTime(480, now);
    osc.frequency.exponentialRampToValueAtTime(920, now + 0.07);

    const gain = this.ctx.createGain();
    gain.gain.setValueAtTime(0.0001, now);
    gain.gain.linearRampToValueAtTime(0.1, now + 0.01);
    gain.gain.exponentialRampToValueAtTime(0.0001, now + 0.085);

    osc.connect(gain);
    gain.connect(this.sfxBusGain);
    osc.start(now);
    osc.stop(now + 0.1);
  }

  public dispose(): void {
    this.disposed = true;
    try {
      this.motorOsc1?.stop();
      this.motorOsc2?.stop();
      this.turbineOsc?.stop();
      this.noiseSource?.stop();
    } catch {
      // Ignore already-stopped nodes
    }
    if (this.ctx) {
      this.ctx.close().catch(() => {});
      this.ctx = null;
    }
  }
}
