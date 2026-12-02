/**
 * Procedural audio — every sound is synthesized with WebAudio, no assets.
 * The AudioContext is created lazily on the first user gesture (browser policy).
 */

type Ctx = AudioContext;

export class AudioEngine {
  private ctx: Ctx | null = null;
  private master: GainNode | null = null;
  private noiseBuf: AudioBuffer | null = null;
  private hum: { osc: OscillatorNode; gain: GainNode; started: number } | null = null;
  private chargeHum: { osc: OscillatorNode; gain: GainNode } | null = null;
  enabled = true;

  /** Must be called from a user gesture handler (mousedown/keydown). */
  unlock(): void {
    if (this.ctx) {
      if (this.ctx.state === 'suspended') void this.ctx.resume();
      return;
    }
    try {
      const AC: typeof AudioContext =
        window.AudioContext ?? (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
      this.ctx = new AC();
      const comp = this.ctx.createDynamicsCompressor();
      comp.threshold.value = -18;
      comp.ratio.value = 8;
      this.master = this.ctx.createGain();
      this.master.gain.value = 0.55;
      this.master.connect(comp);
      comp.connect(this.ctx.destination);
      // pre-render 1s of white noise
      const len = this.ctx.sampleRate;
      const buf = this.ctx.createBuffer(1, len, this.ctx.sampleRate);
      const data = buf.getChannelData(0);
      for (let i = 0; i < len; i++) data[i] = Math.random() * 2 - 1;
      this.noiseBuf = buf;
    } catch {
      this.ctx = null;
    }
  }

  private now(): number {
    return this.ctx ? this.ctx.currentTime : 0;
  }

  private noise(dur: number, gainVal: number, filterType: BiquadFilterType, f0: number, f1: number, when = 0): void {
    if (!this.ctx || !this.master || !this.noiseBuf || !this.enabled) return;
    const t = this.now() + when;
    const src = this.ctx.createBufferSource();
    src.buffer = this.noiseBuf;
    src.loop = true;
    const flt = this.ctx.createBiquadFilter();
    flt.type = filterType;
    flt.frequency.setValueAtTime(f0, t);
    flt.frequency.exponentialRampToValueAtTime(Math.max(f1, 30), t + dur);
    flt.Q.value = 1.1;
    const g = this.ctx.createGain();
    g.gain.setValueAtTime(0, t);
    g.gain.linearRampToValueAtTime(gainVal, t + dur * 0.12);
    g.gain.exponentialRampToValueAtTime(0.001, t + dur);
    src.connect(flt);
    flt.connect(g);
    g.connect(this.master);
    src.start(t);
    src.stop(t + dur + 0.05);
  }

  private tone(
    freq0: number,
    freq1: number,
    dur: number,
    gainVal: number,
    type: OscillatorType = 'sine',
    when = 0
  ): void {
    if (!this.ctx || !this.master || !this.enabled) return;
    const t = this.now() + when;
    const osc = this.ctx.createOscillator();
    osc.type = type;
    osc.frequency.setValueAtTime(freq0, t);
    osc.frequency.exponentialRampToValueAtTime(Math.max(freq1, 20), t + dur);
    const g = this.ctx.createGain();
    g.gain.setValueAtTime(0, t);
    g.gain.linearRampToValueAtTime(gainVal, t + 0.01);
    g.gain.exponentialRampToValueAtTime(0.001, t + dur);
    osc.connect(g);
    g.connect(this.master);
    osc.start(t);
    osc.stop(t + dur + 0.05);
  }

  // ---------- SFX ----------

  /** Player melee swing. */
  swing(): void {
    this.noise(0.16, 0.16, 'bandpass', 2400, 500);
    this.tone(320, 160, 0.12, 0.05, 'triangle');
  }

  /** Daggers: quick light cut. */
  swingLight(): void {
    this.noise(0.09, 0.11, 'bandpass', 3400, 900);
    this.tone(520, 260, 0.06, 0.04, 'triangle');
  }

  /** Greatsword: heavy whoosh. */
  swingHeavy(): void {
    this.noise(0.3, 0.24, 'bandpass', 900, 160);
    this.tone(150, 60, 0.26, 0.16, 'sawtooth');
  }

  /** Player attack lands on the enemy. */
  hitEnemy(): void {
    this.tone(180, 55, 0.16, 0.5, 'sine');
    this.noise(0.08, 0.28, 'lowpass', 900, 300);
    this.tone(1050, 700, 0.05, 0.1, 'square');
  }

  /** Player whiffs. */
  whiff(): void {
    this.noise(0.1, 0.05, 'bandpass', 1600, 700);
  }

  /** Dodge movement (whoosh). */
  dodge(): void {
    this.noise(0.22, 0.13, 'bandpass', 900, 2600);
  }

  /** Monster leaps (slam takeoff). */
  leap(): void {
    this.noise(0.3, 0.18, 'bandpass', 500, 2400);
    this.tone(180, 320, 0.24, 0.1, 'triangle');
  }

  /** Greatsword charge: rising hum. */
  chargeStart(): void {
    if (!this.ctx || !this.master || !this.enabled) return;
    this.chargeStop();
    const t = this.now();
    const osc = this.ctx.createOscillator();
    osc.type = 'triangle';
    osc.frequency.setValueAtTime(90, t);
    const flt = this.ctx.createBiquadFilter();
    flt.type = 'lowpass';
    flt.frequency.value = 900;
    flt.Q.value = 4;
    const gain = this.ctx.createGain();
    gain.gain.setValueAtTime(0.0001, t);
    osc.connect(flt);
    flt.connect(gain);
    gain.connect(this.master);
    osc.start(t);
    this.chargeHum = { osc, gain };
  }

  chargeProgress(frac: number): void {
    if (!this.chargeHum || !this.ctx) return;
    const t = this.now();
    this.chargeHum.osc.frequency.setTargetAtTime(90 + 330 * frac, t, 0.05);
    this.chargeHum.gain.gain.setTargetAtTime(0.03 + 0.1 * frac, t, 0.05);
  }

  chargeStop(): void {
    if (!this.chargeHum) return;
    try {
      const t = this.now();
      this.chargeHum.gain.gain.cancelScheduledValues(t);
      this.chargeHum.gain.gain.setTargetAtTime(0.0001, t, 0.03);
      this.chargeHum.osc.stop(t + 0.15);
    } catch {
      /* already stopped */
    }
    this.chargeHum = null;
  }

  /** Charge reached full power. */
  chargeReady(): void {
    this.tone(880, 880, 0.12, 0.18, 'sine');
    this.tone(1320, 1320, 0.18, 0.12, 'sine', 0.05);
  }

  /** Enemy attack winds connect with the player. */
  hurt(): void {
    this.tone(140, 48, 0.22, 0.5, 'sine');
    this.noise(0.12, 0.2, 'lowpass', 700, 200);
  }

  /** PERFECT DODGE — bright chime + slow-motion whoosh. */
  perfect(): void {
    this.tone(880, 880, 0.4, 0.22, 'sine');
    this.tone(1318.5, 1318.5, 0.5, 0.16, 'sine', 0.03);
    this.tone(1760, 1760, 0.34, 0.07, 'sine', 0.06);
    this.noise(0.6, 0.1, 'lowpass', 3000, 220); // time-slow woosh
  }

  /** Enemy sweep execution. */
  sweep(): void {
    this.noise(0.3, 0.2, 'bandpass', 700, 2000);
  }

  /** Enemy lunge execution. */
  lunge(): void {
    this.noise(0.26, 0.22, 'bandpass', 500, 1800);
    this.tone(220, 90, 0.2, 0.18, 'sawtooth');
  }

  /** Ground slam impact. */
  slam(): void {
    this.tone(90, 32, 0.5, 0.6, 'sine');
    this.tone(160, 50, 0.3, 0.22, 'triangle');
    this.noise(0.45, 0.3, 'lowpass', 500, 90);
  }

  /** Enemy staggered — the meter breaks. */
  staggerBreak(): void {
    this.tone(520, 180, 0.3, 0.3, 'square');
    this.tone(180, 60, 0.5, 0.4, 'sine');
    this.noise(0.3, 0.2, 'highpass', 2000, 6000);
  }

  /** Counterattack window opens. */
  counter(): void {
    this.tone(660, 990, 0.22, 0.14, 'triangle');
  }

  /** Telegraph hum — starts during windup, intensity ramps with progress [0..1]. */
  telegraphStart(): void {
    if (!this.ctx || !this.master || !this.enabled) return;
    this.telegraphStop();
    const t = this.now();
    const osc = this.ctx.createOscillator();
    osc.type = 'sawtooth';
    osc.frequency.setValueAtTime(70, t);
    const flt = this.ctx.createBiquadFilter();
    flt.type = 'lowpass';
    flt.frequency.value = 640;
    flt.Q.value = 6;
    const gain = this.ctx.createGain();
    gain.gain.setValueAtTime(0.0001, t);
    osc.connect(flt);
    flt.connect(gain);
    gain.connect(this.master);
    osc.start(t);
    this.hum = { osc, gain, started: performance.now() };
  }

  telegraphProgress(p: number): void {
    if (!this.hum || !this.ctx) return;
    const t = this.now();
    this.hum.osc.frequency.setTargetAtTime(70 + 260 * p, t, 0.05);
    this.hum.gain.gain.setTargetAtTime(0.02 + 0.1 * p, t, 0.05);
  }

  telegraphStop(): void {
    if (!this.hum) return;
    try {
      const t = this.now();
      this.hum.gain.gain.cancelScheduledValues(t);
      this.hum.gain.gain.setTargetAtTime(0.0001, t, 0.03);
      this.hum.osc.stop(t + 0.15);
    } catch {
      /* already stopped */
    }
    this.hum = null;
  }

  victory(): void {
    this.tone(523, 523, 0.16, 0.2, 'triangle');
    this.tone(659, 659, 0.16, 0.2, 'triangle', 0.14);
    this.tone(784, 784, 0.3, 0.22, 'triangle', 0.28);
  }

  defeat(): void {
    this.tone(330, 330, 0.2, 0.2, 'triangle');
    this.tone(247, 247, 0.2, 0.2, 'triangle', 0.18);
    this.tone(165, 165, 0.5, 0.22, 'triangle', 0.36);
  }
}
