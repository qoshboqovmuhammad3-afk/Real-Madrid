export type CrowdMood = 'calm' | 'tense' | 'roar' | 'gasp' | 'quiet';

class SoundEngine {
  private ctx: AudioContext | null = null;
  private enabled = true;
  private noiseBuffer: AudioBuffer | null = null;
  private pinkNoiseBuffer: AudioBuffer | null = null;
  private reverbNode: ConvolverNode | null = null;
  private reverbSend: GainNode | null = null;
  private masterGain: GainNode | null = null;

  // Gentle, fresh open-air stadium atmosphere nodes (no creepy voices or dark drones)
  private crowdStarted = false;
  private crowdBedGain: GainNode | null = null;
  private crowdCheerGain: GainNode | null = null;
  private crowdBedFilter: BiquadFilterNode | null = null;
  private crowdMood: CrowdMood = 'calm';
  private clapTimer: number | null = null;

  public setEnabled(enabled: boolean): void {
    this.enabled = enabled;
    if (!this.ctx || !this.masterGain) return;
    const now = this.ctx.currentTime;
    this.masterGain.gain.cancelScheduledValues(now);
    this.masterGain.gain.setTargetAtTime(enabled ? 1.0 : 0.0, now, 0.08);
    if (!enabled) {
      this.stopClapPulse();
    } else if (this.crowdStarted) {
      this.setCrowdMood(this.crowdMood);
      this.startClapPulse();
    }
  }

  public isEnabled(): boolean {
    return this.enabled;
  }

  private ensureContext(): AudioContext | null {
    if (!this.enabled) return null;
    if (typeof window === 'undefined') return null;

    if (!this.ctx) {
      const AudioCtx =
        window.AudioContext ||
        (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
      if (!AudioCtx) return null;
      this.ctx = new AudioCtx();

      this.masterGain = this.ctx.createGain();
      this.masterGain.gain.value = this.enabled ? 1.0 : 0.0;
      this.masterGain.connect(this.ctx.destination);

      // Clean open-air stadium reverb (~1.05s crisp tail)
      this.reverbNode = this.createStadiumReverb(this.ctx);
      this.reverbSend = this.ctx.createGain();
      this.reverbSend.gain.value = 0.24;
      this.reverbSend.connect(this.reverbNode);
      this.reverbNode.connect(this.masterGain);

      this.noiseBuffer = this.createWhiteNoiseBuffer(this.ctx, 2.0);
      this.pinkNoiseBuffer = this.createPinkNoiseBuffer(this.ctx, 4.0);
    }

    if (this.ctx.state === 'suspended') {
      this.ctx.resume().catch(() => {});
    }

    if (!this.crowdStarted && this.ctx.state !== 'closed') {
      this.initCrowdAmbience(this.ctx);
    }

    return this.ctx;
  }

  private createWhiteNoiseBuffer(ctx: AudioContext, seconds: number): AudioBuffer {
    const length = Math.floor(ctx.sampleRate * seconds);
    const buffer = ctx.createBuffer(1, length, ctx.sampleRate);
    const data = buffer.getChannelData(0);
    for (let i = 0; i < length; i++) {
      data[i] = Math.random() * 2 - 1;
    }
    return buffer;
  }

  private createPinkNoiseBuffer(ctx: AudioContext, seconds: number): AudioBuffer {
    const length = Math.floor(ctx.sampleRate * seconds);
    const buffer = ctx.createBuffer(2, length, ctx.sampleRate);
    for (let ch = 0; ch < 2; ch++) {
      const data = buffer.getChannelData(ch);
      let b0 = 0;
      let b1 = 0;
      let b2 = 0;
      let b3 = 0;
      let b4 = 0;
      let b5 = 0;
      let b6 = 0;
      for (let i = 0; i < length; i++) {
        const white = Math.random() * 2 - 1;
        b0 = 0.99886 * b0 + white * 0.0555179;
        b1 = 0.99332 * b1 + white * 0.0750759;
        b2 = 0.969 * b2 + white * 0.153852;
        b3 = 0.8665 * b3 + white * 0.3104856;
        b4 = 0.55 * b4 + white * 0.5329522;
        b5 = -0.7616 * b5 - white * 0.016898;
        data[i] = (b0 + b1 + b2 + b3 + b4 + b5 + b6 + white * 0.5362) * 0.08;
        b6 = white * 0.115926;
      }
      const fade = Math.min(2048, Math.floor(length * 0.05));
      for (let i = 0; i < fade; i++) {
        const w = i / fade;
        data[i] = data[i] * w + data[length - fade + i] * (1 - w);
      }
    }
    return buffer;
  }

  private createStadiumReverb(ctx: AudioContext): ConvolverNode {
    const conv = ctx.createConvolver();
    const len = Math.floor(ctx.sampleRate * 1.05);
    const impulse = ctx.createBuffer(2, len, ctx.sampleRate);
    for (let ch = 0; ch < 2; ch++) {
      const data = impulse.getChannelData(ch);
      for (let i = 0; i < len; i++) {
        const t = i / len;
        const env = Math.pow(1 - t, 3.1) * (i < 260 ? i / 260 : 1);
        data[i] = (Math.random() * 2 - 1) * env * 0.42;
      }
    }
    conv.buffer = impulse;
    return conv;
  }

  private initCrowdAmbience(ctx: AudioContext): void {
    if (!this.pinkNoiseBuffer || !this.masterGain) return;
    this.crowdStarted = true;

    // Light warm stereo stadium air bed (soft & spacious, never eerie)
    const bedSrc = ctx.createBufferSource();
    bedSrc.buffer = this.pinkNoiseBuffer;
    bedSrc.loop = true;

    this.crowdBedFilter = ctx.createBiquadFilter();
    this.crowdBedFilter.type = 'bandpass';
    this.crowdBedFilter.frequency.value = 640;
    this.crowdBedFilter.Q.value = 0.65;

    this.crowdBedGain = ctx.createGain();
    this.crowdBedGain.gain.value = 0.001;

    bedSrc.connect(this.crowdBedFilter);
    this.crowdBedFilter.connect(this.crowdBedGain);
    this.crowdBedGain.connect(this.masterGain);
    bedSrc.start();

    // Bright upper-tier applause shimmer that lifts smoothly during celebrations
    const cheerSrc = ctx.createBufferSource();
    cheerSrc.buffer = this.pinkNoiseBuffer;
    cheerSrc.loop = true;
    cheerSrc.playbackRate.value = 1.25;

    const cheerFilter = ctx.createBiquadFilter();
    cheerFilter.type = 'bandpass';
    cheerFilter.frequency.value = 1550;
    cheerFilter.Q.value = 0.9;

    this.crowdCheerGain = ctx.createGain();
    this.crowdCheerGain.gain.value = 0.001;

    cheerSrc.connect(cheerFilter);
    cheerFilter.connect(this.crowdCheerGain);
    this.crowdCheerGain.connect(this.masterGain);
    cheerSrc.start();

    this.setCrowdMood(this.crowdMood);
    this.startClapPulse();
  }

  private triggerSingleClap(time: number, freq: number, vol: number, panValue: number, dur = 0.065): void {
    if (!this.ctx || !this.masterGain || !this.noiseBuffer) return;
    const src = this.ctx.createBufferSource();
    src.buffer = this.noiseBuffer;

    const filter = this.ctx.createBiquadFilter();
    filter.type = 'bandpass';
    filter.frequency.value = freq;
    filter.Q.value = 1.7;

    const gain = this.ctx.createGain();
    gain.gain.setValueAtTime(0.001, time);
    gain.gain.linearRampToValueAtTime(vol, time + 0.004);
    gain.gain.exponentialRampToValueAtTime(0.001, time + dur);

    src.connect(filter);
    filter.connect(gain);

    if (typeof this.ctx.createStereoPanner === 'function') {
      const pan = this.ctx.createStereoPanner();
      pan.pan.value = panValue;
      gain.connect(pan);
      pan.connect(this.masterGain);
    } else {
      gain.connect(this.masterGain);
    }

    const offset = Math.random() * 1.4;
    src.start(time, offset, dur + 0.02);
    src.stop(time + dur + 0.03);
  }

  private startClapPulse(): void {
    if (this.clapTimer !== null || typeof window === 'undefined') return;
    // Light rhythmic stadium hand-clap groove while playing (upbeat & clean)
    this.clapTimer = window.setInterval(() => {
      if (!this.enabled || !this.ctx || !this.masterGain || this.ctx.state !== 'running') return;
      if (this.crowdMood !== 'calm' && this.crowdMood !== 'tense') return;
      if (Math.random() > (this.crowdMood === 'tense' ? 0.85 : 0.55)) return;

      const now = this.ctx.currentTime;
      const baseVol = this.crowdMood === 'tense' ? 0.018 : 0.012;
      this.triggerSingleClap(now, 1450 + Math.random() * 350, baseVol, -0.35 + Math.random() * 0.7, 0.055);
      this.triggerSingleClap(now + 0.025, 1750 + Math.random() * 380, baseVol * 0.8, -0.5 + Math.random(), 0.05);
    }, 950);
  }

  private stopClapPulse(): void {
    if (this.clapTimer !== null) {
      window.clearInterval(this.clapTimer);
      this.clapTimer = null;
    }
  }

  /**
   * Bright, energetic wide-stereo stadium applause wave (layered hand-claps + warm bright cheer swell).
   */
  private playStadiumApplause(durationSec: number, intensity = 1.0, count = 42): void {
    const ctx = this.ctx;
    if (!ctx || !this.masterGain || !this.noiseBuffer) return;
    const now = ctx.currentTime;

    // 1. Wide bright applause cushion (sounds crisp & joyful, never eerie)
    const bed = ctx.createBufferSource();
    bed.buffer = this.pinkNoiseBuffer ?? this.noiseBuffer;
    const bp = ctx.createBiquadFilter();
    bp.type = 'bandpass';
    bp.frequency.setValueAtTime(1180, now);
    bp.frequency.linearRampToValueAtTime(1580, now + durationSec * 0.25);
    bp.frequency.linearRampToValueAtTime(1050, now + durationSec);
    bp.Q.value = 0.75;

    const bg = ctx.createGain();
    bg.gain.setValueAtTime(0.001, now);
    bg.gain.linearRampToValueAtTime(0.2 * intensity, now + 0.09);
    bg.gain.setValueAtTime(0.18 * intensity, now + durationSec * 0.42);
    bg.gain.exponentialRampToValueAtTime(0.001, now + durationSec);

    bed.connect(bp);
    bp.connect(bg);
    bg.connect(this.masterGain);
    if (this.reverbSend) bg.connect(this.reverbSend);
    bed.start(now);
    bed.stop(now + durationSec + 0.05);

    // 2. Crisp randomized stereo hand-clap transients across the stadium stands
    for (let i = 0; i < count; i++) {
      const progress = i / count;
      // Denser right at peak celebration, tapering naturally toward the end
      const t = now + Math.pow(progress, 0.85) * durationSec * 0.88 + Math.random() * 0.08;
      const env = progress < 0.2 ? 0.65 + progress * 1.8 : Math.max(0.2, 1 - (progress - 0.2) * 0.95);
      const freq = 1100 + Math.random() * 1450;
      const vol = (0.045 + Math.random() * 0.032) * intensity * env;
      const pan = Math.random() * 1.7 - 0.85;
      this.triggerSingleClap(t, freq, vol, pan, 0.042 + Math.random() * 0.035);
    }
  }

  /**
   * Bright, joyful European football stadium celebration horn & upbeat chime sting.
   */
  private playGoalHorn(isBonus = false): void {
    const ctx = this.ctx;
    if (!ctx || !this.masterGain) return;
    const now = ctx.currentTime;

    const playChord = (start: number, dur: number, freqs: number[], gainLevel: number) => {
      freqs.forEach((hz) => {
        const osc = ctx.createOscillator();
        const osc2 = ctx.createOscillator();
        const filter = ctx.createBiquadFilter();
        const gain = ctx.createGain();

        osc.type = 'sawtooth';
        osc2.type = 'triangle';
        osc.frequency.setValueAtTime(hz, start);
        osc2.frequency.setValueAtTime(hz * 1.004, start);

        filter.type = 'lowpass';
        filter.frequency.setValueAtTime(1650, start);
        filter.frequency.exponentialRampToValueAtTime(2200, start + 0.08);
        filter.frequency.exponentialRampToValueAtTime(980, start + dur);

        gain.gain.setValueAtTime(0.001, start);
        gain.gain.linearRampToValueAtTime(gainLevel, start + 0.032);
        gain.gain.setValueAtTime(gainLevel * 0.85, start + dur - 0.14);
        gain.gain.exponentialRampToValueAtTime(0.001, start + dur);

        osc.connect(filter);
        osc2.connect(filter);
        filter.connect(gain);
        gain.connect(this.masterGain!);
        if (this.reverbSend) gain.connect(this.reverbSend);

        osc.start(start);
        osc2.start(start);
        osc.stop(start + dur + 0.04);
        osc2.stop(start + dur + 0.04);
      });
    };

    // Classic upbeat stadium two-hit celebration blast (C major -> bright lift)
    if (isBonus) {
      playChord(now, 0.24, [261.63, 329.63, 392.0], 0.055);
      playChord(now + 0.22, 0.68, [329.63, 392.0, 523.25, 659.25], 0.052);
    } else {
      playChord(now, 0.22, [261.63, 329.63, 392.0], 0.05);
      playChord(now + 0.2, 0.56, [261.63, 329.63, 523.25], 0.048);
    }

    // Crisp sparkle bell accent for instant positive dopamine
    const bells = isBonus ? [523.25, 659.25, 783.99, 1046.5] : [523.25, 659.25, 783.99];
    bells.forEach((f, idx) => {
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = 'sine';
      const t = now + idx * 0.055;
      osc.frequency.setValueAtTime(f, t);
      gain.gain.setValueAtTime(0.001, t);
      gain.gain.linearRampToValueAtTime(isBonus ? 0.065 : 0.048, t + 0.015);
      gain.gain.exponentialRampToValueAtTime(0.001, t + 0.48);
      osc.connect(gain);
      gain.connect(this.masterGain!);
      if (this.reverbSend) gain.connect(this.reverbSend);
      osc.start(t);
      osc.stop(t + 0.5);
    });
  }

  /**
   * Clean, sporty descending 2-note broadcast sting for misses/saves (friendly, never scary).
   */
  private playMissAccent(soft = false): void {
    const ctx = this.ctx;
    if (!ctx || !this.masterGain) return;
    const now = ctx.currentTime;
    const notes = soft ? [349.23, 277.18] : [329.63, 246.94];
    notes.forEach((freq, i) => {
      const osc = ctx.createOscillator();
      const filter = ctx.createBiquadFilter();
      const gain = ctx.createGain();
      osc.type = 'triangle';
      const t = now + i * 0.11;
      osc.frequency.setValueAtTime(freq, t);
      osc.frequency.exponentialRampToValueAtTime(freq * 0.94, t + 0.24);
      filter.type = 'lowpass';
      filter.frequency.value = 1100;
      gain.gain.setValueAtTime(0.001, t);
      gain.gain.linearRampToValueAtTime(soft ? 0.06 : 0.075, t + 0.02);
      gain.gain.exponentialRampToValueAtTime(0.001, t + 0.28);
      osc.connect(filter);
      filter.connect(gain);
      gain.connect(this.masterGain!);
      if (this.reverbSend) gain.connect(this.reverbSend);
      osc.start(t);
      osc.stop(t + 0.3);
    });
  }

  public setCrowdMood(mood: CrowdMood): void {
    this.crowdMood = mood;
    if (!this.ctx || !this.crowdBedGain || !this.crowdCheerGain || !this.crowdBedFilter) return;
    const now = this.ctx.currentTime;

    if (mood === 'quiet') {
      this.crowdBedGain.gain.setTargetAtTime(0.022, now, 0.35);
      this.crowdCheerGain.gain.setTargetAtTime(0.004, now, 0.25);
      this.crowdBedFilter.frequency.setTargetAtTime(520, now, 0.4);
    } else if (mood === 'calm') {
      this.crowdBedGain.gain.setTargetAtTime(0.055, now, 0.5);
      this.crowdCheerGain.gain.setTargetAtTime(0.015, now, 0.45);
      this.crowdBedFilter.frequency.setTargetAtTime(640, now, 0.45);
    } else if (mood === 'tense') {
      this.crowdBedGain.gain.setTargetAtTime(0.078, now, 0.28);
      this.crowdCheerGain.gain.setTargetAtTime(0.028, now, 0.28);
      this.crowdBedFilter.frequency.setTargetAtTime(780, now, 0.3);
    } else if (mood === 'roar') {
      this.crowdBedGain.gain.setTargetAtTime(0.14, now, 0.12);
      this.crowdCheerGain.gain.setTargetAtTime(0.11, now, 0.14);
      this.crowdBedFilter.frequency.setTargetAtTime(1120, now, 0.2);
      this.crowdBedGain.gain.setTargetAtTime(0.06, now + 1.8, 0.7);
      this.crowdCheerGain.gain.setTargetAtTime(0.016, now + 1.6, 0.65);
      this.crowdBedFilter.frequency.setTargetAtTime(640, now + 1.7, 0.7);
    } else if (mood === 'gasp') {
      this.crowdBedGain.gain.setTargetAtTime(0.1, now, 0.08);
      this.crowdCheerGain.gain.setTargetAtTime(0.055, now, 0.09);
      this.crowdBedFilter.frequency.setTargetAtTime(920, now, 0.08);
      this.crowdBedGain.gain.setTargetAtTime(0.055, now + 0.85, 0.45);
      this.crowdCheerGain.gain.setTargetAtTime(0.015, now + 0.8, 0.4);
      this.crowdBedFilter.frequency.setTargetAtTime(640, now + 0.85, 0.45);
    }
  }

  public unlock(): void {
    this.ensureContext();
  }

  public playClick(): void {
    const ctx = this.ensureContext();
    if (!ctx || !this.masterGain) return;
    const now = ctx.currentTime;
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = 'triangle';
    osc.frequency.setValueAtTime(560, now);
    osc.frequency.exponentialRampToValueAtTime(320, now + 0.045);
    gain.gain.setValueAtTime(0.075, now);
    gain.gain.exponentialRampToValueAtTime(0.001, now + 0.05);
    osc.connect(gain);
    gain.connect(this.masterGain);
    osc.start(now);
    osc.stop(now + 0.055);
  }

  public playFeintTick(): void {
    const ctx = this.ensureContext();
    if (!ctx || !this.masterGain) return;
    const now = ctx.currentTime;
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = 'sine';
    osc.frequency.setValueAtTime(640, now);
    osc.frequency.exponentialRampToValueAtTime(920, now + 0.055);
    gain.gain.setValueAtTime(0.075, now);
    gain.gain.exponentialRampToValueAtTime(0.001, now + 0.08);
    osc.connect(gain);
    gain.connect(this.masterGain);
    osc.start(now);
    osc.stop(now + 0.085);
  }

  public playWhistle(double = false): void {
    const ctx = this.ensureContext();
    if (!ctx || !this.masterGain) return;
    const now = ctx.currentTime;

    const triggerTone = (start: number, dur: number, freq: number) => {
      const osc = ctx.createOscillator();
      const lfo = ctx.createOscillator();
      const lfoGain = ctx.createGain();
      const gain = ctx.createGain();

      osc.type = 'sine';
      osc.frequency.setValueAtTime(freq, start);

      lfo.type = 'sine';
      lfo.frequency.setValueAtTime(36, start);
      lfoGain.gain.setValueAtTime(88, start);
      lfo.connect(lfoGain);
      lfoGain.connect(osc.frequency);

      gain.gain.setValueAtTime(0.001, start);
      gain.gain.linearRampToValueAtTime(0.11, start + 0.02);
      gain.gain.setValueAtTime(0.11, start + dur - 0.035);
      gain.gain.exponentialRampToValueAtTime(0.001, start + dur);

      osc.connect(gain);
      gain.connect(this.masterGain!);
      if (this.reverbSend) gain.connect(this.reverbSend);

      osc.start(start);
      lfo.start(start);
      osc.stop(start + dur + 0.02);
      lfo.stop(start + dur + 0.02);
    };

    if (double) {
      triggerTone(now, 0.17, 2680);
      triggerTone(now + 0.24, 0.36, 2560);
    } else {
      triggerTone(now, 0.24, 2720);
    }
  }

  public playKick(power = 0.8): void {
    const ctx = this.ensureContext();
    if (!ctx || !this.masterGain) return;
    const now = ctx.currentTime;
    const p = Math.min(1, Math.max(0.3, power));

    // Punchy leather boom
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = 'sine';
    osc.frequency.setValueAtTime(155 + p * 60, now);
    osc.frequency.exponentialRampToValueAtTime(42, now + 0.13);
    gain.gain.setValueAtTime(0.36 * p + 0.12, now);
    gain.gain.exponentialRampToValueAtTime(0.001, now + 0.15);
    osc.connect(gain);
    gain.connect(this.masterGain);
    if (this.reverbSend) gain.connect(this.reverbSend);
    osc.start(now);
    osc.stop(now + 0.16);

    // Crisp boot-on-leather snap + light whoosh
    if (this.noiseBuffer) {
      const snap = ctx.createBufferSource();
      snap.buffer = this.noiseBuffer;
      const filter = ctx.createBiquadFilter();
      filter.type = 'bandpass';
      filter.frequency.setValueAtTime(980 + p * 780, now);
      filter.Q.setValueAtTime(1.5, now);
      const nGain = ctx.createGain();
      nGain.gain.setValueAtTime(0.22 * p, now);
      nGain.gain.exponentialRampToValueAtTime(0.001, now + 0.065);
      snap.connect(filter);
      filter.connect(nGain);
      nGain.connect(this.masterGain);
      if (this.reverbSend) nGain.connect(this.reverbSend);
      snap.start(now);
      snap.stop(now + 0.075);

      if (p > 0.62) {
        const whoosh = ctx.createBufferSource();
        whoosh.buffer = this.noiseBuffer;
        const wf = ctx.createBiquadFilter();
        wf.type = 'bandpass';
        wf.frequency.setValueAtTime(640, now + 0.03);
        wf.frequency.exponentialRampToValueAtTime(280, now + 0.32);
        wf.Q.value = 1.2;
        const wg = ctx.createGain();
        wg.gain.setValueAtTime(0.001, now + 0.03);
        wg.gain.linearRampToValueAtTime(0.085 * p, now + 0.08);
        wg.gain.exponentialRampToValueAtTime(0.001, now + 0.34);
        whoosh.connect(wf);
        wf.connect(wg);
        wg.connect(this.masterGain);
        whoosh.start(now + 0.03);
        whoosh.stop(now + 0.36);
      }
    }
  }

  public playSlide(): void {
    const ctx = this.ensureContext();
    if (!ctx || !this.masterGain || !this.noiseBuffer) return;
    const now = ctx.currentTime;
    const src = ctx.createBufferSource();
    src.buffer = this.noiseBuffer;
    const filter = ctx.createBiquadFilter();
    filter.type = 'bandpass';
    filter.frequency.setValueAtTime(2100, now);
    filter.frequency.exponentialRampToValueAtTime(1250, now + 0.55);
    filter.Q.value = 0.85;
    const gain = ctx.createGain();
    gain.gain.setValueAtTime(0.001, now);
    gain.gain.linearRampToValueAtTime(0.055, now + 0.08);
    gain.gain.exponentialRampToValueAtTime(0.001, now + 0.62);
    src.connect(filter);
    filter.connect(gain);
    gain.connect(this.masterGain);
    src.start(now);
    src.stop(now + 0.64);
  }

  public playCrowdMiss(): void {
    const ctx = this.ensureContext();
    if (!ctx || !this.masterGain) return;
    const now = ctx.currentTime;

    // Soft bright air exhale sweep (natural & clean)
    if (this.pinkNoiseBuffer) {
      const air = ctx.createBufferSource();
      air.buffer = this.pinkNoiseBuffer;
      const f = ctx.createBiquadFilter();
      f.type = 'bandpass';
      f.frequency.setValueAtTime(980, now);
      f.frequency.exponentialRampToValueAtTime(480, now + 0.65);
      f.Q.value = 1.0;
      const g = ctx.createGain();
      g.gain.setValueAtTime(0.001, now);
      g.gain.linearRampToValueAtTime(0.14, now + 0.07);
      g.gain.exponentialRampToValueAtTime(0.001, now + 0.72);
      air.connect(f);
      f.connect(g);
      g.connect(this.masterGain);
      air.start(now);
      air.stop(now + 0.75);
    }

    this.setCrowdMood('gasp');
    this.playMissAccent(true);
  }

  public playPostClang(skipReaction = false): void {
    const ctx = this.ensureContext();
    if (!ctx || !this.masterGain) return;
    const now = ctx.currentTime;

    // Crisp hollow brushed-aluminum goalpost ping
    const partials = [
      { f: 420, vol: 0.28, dur: 0.56, type: 'triangle' as OscillatorType },
      { f: 642, vol: 0.16, dur: 0.48, type: 'sine' as OscillatorType },
      { f: 990, vol: 0.1, dur: 0.36, type: 'sine' as OscillatorType },
      { f: 1460, vol: 0.05, dur: 0.22, type: 'sine' as OscillatorType },
    ];
    partials.forEach((p) => {
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = p.type;
      osc.frequency.setValueAtTime(p.f, now);
      osc.frequency.exponentialRampToValueAtTime(p.f * 0.97, now + p.dur);
      gain.gain.setValueAtTime(p.vol, now);
      gain.gain.exponentialRampToValueAtTime(0.001, now + p.dur);
      osc.connect(gain);
      gain.connect(this.masterGain!);
      if (this.reverbSend) gain.connect(this.reverbSend);
      osc.start(now);
      osc.stop(now + p.dur + 0.02);
    });

    if (!skipReaction) {
      this.setCrowdMood('gasp');
      this.playStadiumApplause(1.05, 0.48, 16);
      this.playMissAccent(false);
    }
  }

  public playGloveSave(): void {
    const ctx = this.ensureContext();
    if (!ctx || !this.masterGain) return;
    const now = ctx.currentTime;

    // Crisp latex glove palm thwack
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = 'sine';
    osc.frequency.setValueAtTime(220, now);
    osc.frequency.exponentialRampToValueAtTime(64, now + 0.095);
    gain.gain.setValueAtTime(0.28, now);
    gain.gain.exponentialRampToValueAtTime(0.001, now + 0.115);
    osc.connect(gain);
    gain.connect(this.masterGain);
    if (this.reverbSend) gain.connect(this.reverbSend);
    osc.start(now);
    osc.stop(now + 0.125);

    if (this.noiseBuffer) {
      const slap = ctx.createBufferSource();
      slap.buffer = this.noiseBuffer;
      const sf = ctx.createBiquadFilter();
      sf.type = 'bandpass';
      sf.frequency.value = 1320;
      sf.Q.value = 1.4;
      const sg = ctx.createGain();
      sg.gain.setValueAtTime(0.18, now);
      sg.gain.exponentialRampToValueAtTime(0.001, now + 0.055);
      slap.connect(sf);
      sf.connect(sg);
      sg.connect(this.masterGain);
      slap.start(now);
      slap.stop(now + 0.06);
    }

    // Exciting crowd applause for a clutch save + clean sporty accent
    this.setCrowdMood('gasp');
    this.playStadiumApplause(1.35, 0.72, 24);
    this.playMissAccent(true);
  }

  public playGoal(isBonus = false): void {
    const ctx = this.ensureContext();
    if (!ctx || !this.masterGain) return;
    const now = ctx.currentTime;

    // Crisp tight nylon net swish & whip
    if (this.noiseBuffer) {
      const swish = ctx.createBufferSource();
      swish.buffer = this.noiseBuffer;
      const sFilter = ctx.createBiquadFilter();
      sFilter.type = 'highpass';
      sFilter.frequency.setValueAtTime(1650, now);
      const sGain = ctx.createGain();
      sGain.gain.setValueAtTime(0.15, now);
      sGain.gain.exponentialRampToValueAtTime(0.001, now + 0.28);
      swish.connect(sFilter);
      sFilter.connect(sGain);
      sGain.connect(this.masterGain);
      if (this.reverbSend) sGain.connect(this.reverbSend);
      swish.start(now);
      swish.stop(now + 0.3);
    }

    // Joyful, energetic wide-stereo stadium applause + classic goal horn!
    this.setCrowdMood('roar');
    this.playStadiumApplause(isBonus ? 2.55 : 2.15, isBonus ? 1.15 : 0.98, isBonus ? 52 : 42);
    this.playGoalHorn(isBonus);
  }

  public playVictory(): void {
    const ctx = this.ensureContext();
    if (!ctx || !this.masterGain) return;
    const now = ctx.currentTime;
    this.setCrowdMood('roar');
    this.playStadiumApplause(2.9, 1.18, 56);

    const fanfare = [392.0, 523.25, 659.25, 783.99];
    fanfare.forEach((freq, i) => {
      const osc = ctx.createOscillator();
      const filter = ctx.createBiquadFilter();
      const gain = ctx.createGain();
      osc.type = 'triangle';
      const t = now + i * 0.095;
      osc.frequency.setValueAtTime(freq, t);
      filter.type = 'lowpass';
      filter.frequency.value = 2400;
      gain.gain.setValueAtTime(0.001, t);
      gain.gain.linearRampToValueAtTime(0.12, t + 0.025);
      gain.gain.exponentialRampToValueAtTime(0.001, t + 0.78);
      osc.connect(filter);
      filter.connect(gain);
      gain.connect(this.masterGain!);
      if (this.reverbSend) gain.connect(this.reverbSend);
      osc.start(t);
      osc.stop(t + 0.8);
    });
  }
}

export const soundEngine = new SoundEngine();
