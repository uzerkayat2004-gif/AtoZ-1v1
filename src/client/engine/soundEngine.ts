import type { AudioProfile } from '@/shared/types';

/**
 * Physical Mechanical Keyboard Acoustic Synthesizer:
 * Models real custom mechanical keyboard switch acoustics (key downstroke + key release):
 * 1. Stem-to-housing POM strike click transient (0-6ms crisp broadband snap)
 * 2. Sculpted PBT/ABS keycap cavity resonance ("creamy thock" / "crisp clack" dual formant)
 * 3. Gasket/plate bottom-out mechanical thump (rapidly damped low-frequency impulse, zero musical pitch)
 * 4. Physical keyup / stem top-out return tick (real key release sound!)
 */
class SoundEngine {
  private ctx: AudioContext | null = null;
  private transientBuf: AudioBuffer | null = null;
  private cavityBuf: AudioBuffer | null = null;

  private ensureContext(): AudioContext | null {
    if (typeof window === 'undefined') return null;
    const AudioCtx =
      window.AudioContext ||
      (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
    if (!AudioCtx) return null;

    if (!this.ctx) {
      this.ctx = new AudioCtx();
    }
    if (this.ctx.state === 'suspended') {
      void this.ctx.resume();
    }

    if (this.ctx && !this.transientBuf) {
      const sr = this.ctx.sampleRate;

      // Crisp 14ms unattenuated white/impulse burst (shaped by GainNode per hit for full punch)
      const tLen = Math.floor(sr * 0.014);
      const tBuf = this.ctx.createBuffer(1, tLen, sr);
      const tData = tBuf.getChannelData(0);
      for (let i = 0; i < tLen; i++) {
        const impulse = i < 18 ? (1 - i / 18) * 0.9 : 0;
        const shaped = (Math.random() * 2 - 1) * Math.exp(-i / (sr * 0.0032));
        tData[i] = Math.max(-1, Math.min(1, impulse + shaped * 0.85));
      }
      this.transientBuf = tBuf;

      // Warm 45ms pinked plastic chamber buffer for PBT/ABS keycap shell resonance
      const cLen = Math.floor(sr * 0.045);
      const cBuf = this.ctx.createBuffer(1, cLen, sr);
      const cData = cBuf.getChannelData(0);
      let b0 = 0;
      let b1 = 0;
      for (let i = 0; i < cLen; i++) {
        const white = Math.random() * 2 - 1;
        b0 = 0.72 * b0 + 0.28 * white;
        b1 = 0.55 * b1 + 0.45 * b0;
        const env = Math.exp(-i / (sr * 0.013));
        cData[i] = Math.max(-1, Math.min(1, b1 * 2.1 * env));
      }
      this.cavityBuf = cBuf;
    }

    return this.ctx;
  }

  playKeyHit(index: number, profile: AudioProfile): void {
    if (profile === 'mute') return;
    const ctx = this.ensureContext();
    if (!ctx) return;

    const now = ctx.currentTime;
    // Subtle per-switch & per-row acoustic variation like real R1-R4 keycap profiles
    const jitter = 0.94 + Math.random() * 0.12;
    const rowFormant = 0.94 + ((index % 6) / 6) * 0.13;

    if (profile === 'thock') {
      // Layer 1: Deep PBT Keycap Cavity "Thock" Formant (~660Hz)
      if (this.cavityBuf) {
        const lowShell = ctx.createBufferSource();
        lowShell.buffer = this.cavityBuf;
        lowShell.playbackRate.value = jitter * rowFormant;

        const bpLow = ctx.createBiquadFilter();
        bpLow.type = 'bandpass';
        bpLow.frequency.value = 660 * jitter * rowFormant;
        bpLow.Q.value = 1.9;

        const gLow = ctx.createGain();
        gLow.gain.setValueAtTime(0.68, now);
        gLow.gain.exponentialRampToValueAtTime(0.001, now + 0.038);

        lowShell.connect(bpLow);
        bpLow.connect(gLow);
        gLow.connect(ctx.destination);
        lowShell.start(now);

        // Layer 2: Upper Plastic Wall Clack (~1580Hz) for crisp definition on laptop speakers
        const hiShell = ctx.createBufferSource();
        hiShell.buffer = this.cavityBuf;
        hiShell.playbackRate.value = 1.08 * jitter;

        const bpHi = ctx.createBiquadFilter();
        bpHi.type = 'bandpass';
        bpHi.frequency.value = 1580 * jitter;
        bpHi.Q.value = 1.5;

        const gHi = ctx.createGain();
        gHi.gain.setValueAtTime(0.42, now);
        gHi.gain.exponentialRampToValueAtTime(0.001, now + 0.022);

        hiShell.connect(bpHi);
        bpHi.connect(gHi);
        gHi.connect(ctx.destination);
        hiShell.start(now);
      }

      // Layer 3: POM Stem Bottom-Out Snap (~2850Hz)
      if (this.transientBuf) {
        const snap = ctx.createBufferSource();
        snap.buffer = this.transientBuf;
        snap.playbackRate.value = jitter;

        const snapBp = ctx.createBiquadFilter();
        snapBp.type = 'bandpass';
        snapBp.frequency.value = 2850 * jitter;
        snapBp.Q.value = 1.1;

        const snapGain = ctx.createGain();
        snapGain.gain.setValueAtTime(0.46, now);
        snapGain.gain.exponentialRampToValueAtTime(0.001, now + 0.011);

        snap.connect(snapBp);
        snapBp.connect(snapGain);
        snapGain.connect(ctx.destination);
        snap.start(now);
      }

      // Layer 4: Gasket Plate Mechanical Thump (165Hz -> 46Hz in 22ms, non-tonal)
      const thump = ctx.createOscillator();
      const thumpGain = ctx.createGain();
      thump.type = 'triangle';
      thump.frequency.setValueAtTime(165 * jitter, now);
      thump.frequency.exponentialRampToValueAtTime(46, now + 0.022);
      thumpGain.gain.setValueAtTime(0.26, now);
      thumpGain.gain.exponentialRampToValueAtTime(0.001, now + 0.026);
      thump.connect(thumpGain);
      thumpGain.connect(ctx.destination);
      thump.start(now);
      thump.stop(now + 0.028);
      return;
    }

    if (profile === 'clicky') {
      // Crisp Click-Jacket / Click-Bar Switch (MX Blue / Kailh Box White feel)
      if (this.transientBuf) {
        const click = ctx.createBufferSource();
        click.buffer = this.transientBuf;
        click.playbackRate.value = 1.22 * jitter;

        const bp = ctx.createBiquadFilter();
        bp.type = 'bandpass';
        bp.frequency.value = 3950 * jitter;
        bp.Q.value = 1.7;

        const cGain = ctx.createGain();
        cGain.gain.setValueAtTime(0.56, now);
        cGain.gain.exponentialRampToValueAtTime(0.001, now + 0.009);

        click.connect(bp);
        bp.connect(cGain);
        cGain.connect(ctx.destination);
        click.start(now);
      }

      if (this.cavityBuf) {
        const clack = ctx.createBufferSource();
        clack.buffer = this.cavityBuf;
        clack.playbackRate.value = jitter * rowFormant;

        const bp2 = ctx.createBiquadFilter();
        bp2.type = 'bandpass';
        bp2.frequency.value = 1320 * jitter;
        bp2.Q.value = 1.8;

        const bGain = ctx.createGain();
        bGain.gain.setValueAtTime(0.48, now + 0.002);
        bGain.gain.exponentialRampToValueAtTime(0.001, now + 0.028);

        clack.connect(bp2);
        bp2.connect(bGain);
        bGain.connect(ctx.destination);
        clack.start(now + 0.002);
      }

      const tap = ctx.createOscillator();
      const tapGain = ctx.createGain();
      tap.type = 'triangle';
      tap.frequency.setValueAtTime(210 * jitter, now);
      tap.frequency.exponentialRampToValueAtTime(60, now + 0.018);
      tapGain.gain.setValueAtTime(0.18, now);
      tapGain.gain.exponentialRampToValueAtTime(0.001, now + 0.021);
      tap.connect(tapGain);
      tapGain.connect(ctx.destination);
      tap.start(now);
      tap.stop(now + 0.023);
      return;
    }

    // Optional Arcade Synth mode
    const ratio = Math.min(1, Math.max(0, index / 25));
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = 'sine';
    const freq = 340 + ratio * 480;
    osc.frequency.setValueAtTime(freq, now);
    osc.frequency.exponentialRampToValueAtTime(freq * 1.06, now + 0.06);
    gain.gain.setValueAtTime(0.09, now);
    gain.gain.exponentialRampToValueAtTime(0.001, now + 0.07);
    osc.connect(gain);
    gain.connect(ctx.destination);
    osc.start(now);
    osc.stop(now + 0.075);
  }

  /** Subtle mechanical stem top-out return tick when physical key is released */
  playKeyUp(profile: AudioProfile): void {
    if (profile === 'mute' || profile === 'synth') return;
    const ctx = this.ensureContext();
    if (!ctx || !this.transientBuf) return;

    const now = ctx.currentTime;
    const jitter = 0.95 + Math.random() * 0.12;

    const up = ctx.createBufferSource();
    up.buffer = this.transientBuf;
    up.playbackRate.value = 1.18 * jitter;

    const filter = ctx.createBiquadFilter();
    filter.type = 'bandpass';
    filter.frequency.value = (profile === 'clicky' ? 3400 : 2250) * jitter;
    filter.Q.value = 1.5;

    const gain = ctx.createGain();
    gain.gain.setValueAtTime(profile === 'clicky' ? 0.16 : 0.13, now);
    gain.gain.exponentialRampToValueAtTime(0.001, now + 0.01);

    up.connect(filter);
    filter.connect(gain);
    gain.connect(ctx.destination);
    up.start(now);
  }

  playStun(profile: AudioProfile): void {
    if (profile === 'mute') return;
    const ctx = this.ensureContext();
    if (!ctx) return;

    const now = ctx.currentTime;
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = 'sawtooth';
    osc.frequency.setValueAtTime(155, now);
    osc.frequency.exponentialRampToValueAtTime(88, now + 0.15);
    gain.gain.setValueAtTime(0.09, now);
    gain.gain.exponentialRampToValueAtTime(0.001, now + 0.17);
    osc.connect(gain);
    gain.connect(ctx.destination);
    osc.start(now);
    osc.stop(now + 0.18);
  }

  playFalseStart(profile: AudioProfile): void {
    if (profile === 'mute') return;
    const ctx = this.ensureContext();
    if (!ctx) return;

    const now = ctx.currentTime;
    [180, 125].forEach((freq, idx) => {
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = 'sawtooth';
      osc.frequency.setValueAtTime(freq, now + idx * 0.08);
      gain.gain.setValueAtTime(0.08, now + idx * 0.08);
      gain.gain.exponentialRampToValueAtTime(0.001, now + idx * 0.08 + 0.1);
      osc.connect(gain);
      gain.connect(ctx.destination);
      osc.start(now + idx * 0.08);
      osc.stop(now + idx * 0.08 + 0.11);
    });
  }

  playCountdownTick(step: number, profile: AudioProfile): void {
    if (profile === 'mute') return;
    const ctx = this.ensureContext();
    if (!ctx) return;

    const now = ctx.currentTime;
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = step === 0 ? 'triangle' : 'sine';
    const freq = step === 0 ? 880 : 440;
    const dur = step === 0 ? 0.18 : 0.09;
    osc.frequency.setValueAtTime(freq, now);
    gain.gain.setValueAtTime(step === 0 ? 0.11 : 0.07, now);
    gain.gain.exponentialRampToValueAtTime(0.001, now + dur);
    osc.connect(gain);
    gain.connect(ctx.destination);
    osc.start(now);
    osc.stop(now + dur + 0.01);
  }

  playRoundEnd(won: boolean, profile: AudioProfile): void {
    if (profile === 'mute') return;
    const ctx = this.ensureContext();
    if (!ctx) return;

    const now = ctx.currentTime;
    const notes = won ? [523.25, 659.25, 783.99] : [311.13, 246.94];
    notes.forEach((freq, i) => {
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = won ? 'triangle' : 'sawtooth';
      osc.frequency.setValueAtTime(freq, now + i * 0.06);
      gain.gain.setValueAtTime(0.08, now + i * 0.06);
      gain.gain.exponentialRampToValueAtTime(0.001, now + i * 0.06 + 0.22);
      osc.connect(gain);
      gain.connect(ctx.destination);
      osc.start(now + i * 0.06);
      osc.stop(now + i * 0.06 + 0.24);
    });
  }

  playMatchEnd(won: boolean, profile: AudioProfile): void {
    if (profile === 'mute') return;
    const ctx = this.ensureContext();
    if (!ctx) return;

    const now = ctx.currentTime;
    const chord = won ? [523.25, 659.25, 783.99, 1046.5] : [293.66, 233.08, 174.61];
    chord.forEach((freq, i) => {
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = won ? 'triangle' : 'sawtooth';
      osc.frequency.setValueAtTime(freq, now + i * 0.08);
      gain.gain.setValueAtTime(0.085, now + i * 0.08);
      gain.gain.exponentialRampToValueAtTime(0.001, now + i * 0.08 + 0.36);
      osc.connect(gain);
      gain.connect(ctx.destination);
      osc.start(now + i * 0.08);
      osc.stop(now + i * 0.08 + 0.38);
    });
  }

  /** Subtle sonar pulse while matchmaking queue searches for an opponent */
  playQueueTick(profile: AudioProfile): void {
    if (profile === 'mute') return;
    const ctx = this.ensureContext();
    if (!ctx) return;

    const now = ctx.currentTime;
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = 'sine';
    osc.frequency.setValueAtTime(587.33, now);
    osc.frequency.exponentialRampToValueAtTime(659.25, now + 0.07);
    gain.gain.setValueAtTime(0.045, now);
    gain.gain.exponentialRampToValueAtTime(0.001, now + 0.09);
    osc.connect(gain);
    gain.connect(ctx.destination);
    osc.start(now);
    osc.stop(now + 0.1);
  }

  /** Competitive stinger when a 1v1 rival locks in */
  playMatchFound(profile: AudioProfile): void {
    if (profile === 'mute') return;
    const ctx = this.ensureContext();
    if (!ctx) return;

    const now = ctx.currentTime;
    [440, 554.37, 880].forEach((freq, idx) => {
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = 'triangle';
      const t = now + idx * 0.065;
      osc.frequency.setValueAtTime(freq, t);
      gain.gain.setValueAtTime(0.11, t);
      gain.gain.exponentialRampToValueAtTime(0.001, t + 0.24);
      osc.connect(gain);
      gain.connect(ctx.destination);
      osc.start(t);
      osc.stop(t + 0.26);
    });
  }
}

export const soundEngine = new SoundEngine();
