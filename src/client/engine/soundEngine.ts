import type { AudioProfile, GameSettings, TierName } from '../../shared/types';

export type VoiceCategory =
  | 'taunt_start'
  | 'roast_solo_fail'
  | 'roast_lost_bot'
  | 'roast_lost_player'
  | 'hype_win'
  | 'hype_pb'
  | 'hype_top5'
  | 'hype_rank1'
  | 'hype_streak'
  | 'rank_up'
  | 'rank_down';

export type VoiceManifestEntry = {
  category: VoiceCategory;
  file: string;
  caption: string;
  model?: string | undefined;
  gender?: string | undefined;
  available?: boolean | undefined;
};

export type ActiveVoiceCaption = {
  id: number;
  category: VoiceCategory;
  caption: string;
};

type AudioMixSettings = Pick<
  GameSettings,
  'sfxVolume' | 'voiceVolume' | 'musicVolume' | 'masterMuted' | 'voiceEnabled' | 'captionsEnabled'
>;

const DEFAULT_MIX: AudioMixSettings = {
  sfxVolume: 0.85,
  voiceVolume: 0.9,
  musicVolume: 0.75,
  masterMuted: false,
  voiceEnabled: true,
  captionsEnabled: true,
};

const SFX_FILES: Record<string, string> = {
  key_correct_1: 'audio/sfx/key_correct_1.mp3',
  key_correct_2: 'audio/sfx/key_correct_2.mp3',
  key_correct_3: 'audio/sfx/key_correct_3.mp3',
  key_wrong: 'audio/sfx/key_wrong.mp3',
  combo_tick: 'audio/sfx/combo_tick.mp3',
  countdown: 'audio/sfx/countdown.mp3',
  countdown_go: 'audio/sfx/countdown_go.mp3',
  tick_last5: 'audio/sfx/tick_last5.mp3',
  finish: 'audio/sfx/finish.mp3',
  elo_up: 'audio/sfx/elo_up.mp3',
  elo_down: 'audio/sfx/elo_down.mp3',
  rank_up: 'audio/sfx/rank_up.mp3',
  rank_down: 'audio/sfx/rank_down.mp3',
};

const MUSIC_FILES: Record<'win' | 'lose' | 'pb', string> = {
  win: 'audio/music/win.mp3',
  lose: 'audio/music/lose.mp3',
  pb: 'audio/music/pb.mp3',
};

const VOICE_MANIFEST_REL = 'audio/voice/manifest.json';

export function resolveWebviewAssetUrl(relativePath: string): string {
  const cleaned = relativePath.replace(/^\/+/, '');
  const base =
    typeof document !== 'undefined' && document.baseURI
      ? document.baseURI
      : typeof window !== 'undefined' && window.location?.href
        ? window.location.href
        : 'http://localhost/';
  return new URL(cleaned, base).toString();
}

function trimSilentStart(ctx: AudioContext, buf: AudioBuffer, threshold = 0.003): AudioBuffer {
  if (buf.length === 0 || buf.numberOfChannels === 0) return buf;
  const ch0 = buf.getChannelData(0);
  let firstNonZero = 0;
  while (firstNonZero < ch0.length && Math.abs(ch0[firstNonZero] ?? 0) < threshold) {
    firstNonZero++;
  }
  if (firstNonZero <= 0 || firstNonZero >= ch0.length) return buf;

  const trimmedLen = Math.max(1, ch0.length - firstNonZero);
  const out = ctx.createBuffer(buf.numberOfChannels, trimmedLen, buf.sampleRate);
  for (let c = 0; c < buf.numberOfChannels; c++) {
    out.copyToChannel(buf.getChannelData(c).subarray(firstNonZero), c, 0);
  }
  return out;
}

export class SoundEngine {
  private ctx: AudioContext | null = null;
  private sfxGain: GainNode | null = null;
  private voiceGain: GainNode | null = null;
  private musicGain: GainNode | null = null;
  private sfxBuffers = new Map<string, AudioBuffer>();
  private musicBuffers = new Map<string, AudioBuffer>();
  private voiceBuffers = new Map<string, AudioBuffer>();
  private fallbackClickBuf: AudioBuffer | null = null;
  private unlocked = false;
  private sfxPreloading = false;
  private musicPreloading = false;
  private voicePreloading = false;
  private voiceManifest: VoiceManifestEntry[] | null = null;
  private voiceLoadPromise: Promise<void> | null = null;
  private lastVoiceFileByCategory = new Map<string, string>();
  private currentMusicSource: AudioBufferSourceNode | null = null;
  private currentVoiceSource: AudioBufferSourceNode | null = null;
  private captionSeq = 0;
  private captionListeners = new Set<(caption: ActiveVoiceCaption | null) => void>();
  private mix: AudioMixSettings = { ...DEFAULT_MIX };

  configureMix(mix: AudioMixSettings): void {
    this.mix = { ...mix };
    this.syncGains();
  }

  subscribeCaptions(fn: (caption: ActiveVoiceCaption | null) => void): () => void {
    this.captionListeners.add(fn);
    return () => {
      this.captionListeners.delete(fn);
    };
  }

  private emitCaption(category: VoiceCategory, caption: string): void {
    if (!this.mix.captionsEnabled) return;
    const seq = ++this.captionSeq;
    const payload: ActiveVoiceCaption = { id: seq, category, caption };
    for (const fn of this.captionListeners) {
      fn(payload);
    }
    window.setTimeout(() => {
      if (this.captionSeq === seq) {
        for (const fn of this.captionListeners) {
          fn(null);
        }
      }
    }, 2000);
  }

  /**
   * Unlocks AudioContext synchronously on user tap/keypress and starts decoding
   * all SFX, music, and voice manifest clips immediately.
   */
  unlockFromGesture(): void {
    this.unlocked = true;
    const ctx = this.ensureContext();
    if (!ctx) return;

    if (!this.sfxPreloading) {
      this.sfxPreloading = true;
      void this.preloadAllSfx(ctx);
    }
    if (!this.musicPreloading) {
      this.musicPreloading = true;
      void this.preloadAllMusic(ctx);
    }
    if (!this.voicePreloading) {
      this.voicePreloading = true;
      void this.preloadAllVoices(ctx);
    }
  }

  preloadAfterFirstRace(): void {
    const ctx = this.ensureContext();
    if (ctx) {
      if (!this.musicPreloading) {
        this.musicPreloading = true;
        void this.preloadAllMusic(ctx);
      }
      if (!this.voicePreloading) {
        this.voicePreloading = true;
        void this.preloadAllVoices(ctx);
      }
    } else {
      void this.ensureVoiceManifestLoaded();
    }
  }

  private syncGains(): void {
    if (!this.ctx) return;
    const muteMult = this.mix.masterMuted ? 0 : 1;
    const now = this.ctx.currentTime;
    if (this.sfxGain) {
      this.sfxGain.gain.setTargetAtTime(
        Math.max(0, Math.min(1, this.mix.sfxVolume)) * muteMult,
        now,
        0.01
      );
    }
    if (this.voiceGain) {
      const v = this.mix.voiceEnabled ? this.mix.voiceVolume : 0;
      this.voiceGain.gain.setTargetAtTime(Math.max(0, Math.min(1, v)) * muteMult, now, 0.01);
    }
    if (this.musicGain) {
      this.musicGain.gain.setTargetAtTime(
        Math.max(0, Math.min(1, this.mix.musicVolume)) * muteMult,
        now,
        0.01
      );
    }
  }

  private ensureContext(allowAutoCreate = false): AudioContext | null {
    if (typeof window === 'undefined') return null;
    if (!this.unlocked && !allowAutoCreate) return null;
    const AudioCtx = window.AudioContext;
    if (!AudioCtx) return null;

    if (!this.ctx) {
      this.ctx = new AudioCtx({ latencyHint: 'interactive' });
      this.sfxGain = this.ctx.createGain();
      this.voiceGain = this.ctx.createGain();
      this.musicGain = this.ctx.createGain();
      this.sfxGain.connect(this.ctx.destination);
      this.voiceGain.connect(this.ctx.destination);
      this.musicGain.connect(this.ctx.destination);
      this.buildInstantFallbackClick(this.ctx);
      this.syncGains();
    }

    if (this.ctx.state === 'suspended') {
      void this.ctx.resume().catch(() => undefined);
    }
    return this.ctx;
  }

  private async ensureResumedContext(): Promise<AudioContext | null> {
    const ctx = this.ensureContext(true);
    if (!ctx) return null;
    if (ctx.state === 'suspended') {
      try {
        await ctx.resume();
      } catch {
        return null;
      }
    }
    return ctx.state === 'running' ? ctx : null;
  }

  private buildInstantFallbackClick(ctx: AudioContext): void {
    if (this.fallbackClickBuf) return;
    const sr = ctx.sampleRate;
    const len = Math.floor(sr * 0.04);
    const buf = ctx.createBuffer(1, len, sr);
    const data = buf.getChannelData(0);
    for (let i = 0; i < len; i++) {
      const t = i / sr;
      const imp = i < 14 ? (1 - i / 14) * 0.85 : 0;
      const tone = Math.sin(2 * Math.PI * 190 * t) * Math.exp(-t / 0.01) * 0.55;
      data[i] = Math.max(-1, Math.min(1, imp + tone));
    }
    this.fallbackClickBuf = buf;
  }

  private async fetchDecodeBuffer(
    ctx: AudioContext,
    relPath: string,
    trimSilence = true
  ): Promise<{ buffer: AudioBuffer | null; error?: string | undefined }> {
    try {
      const resolvedUrl = resolveWebviewAssetUrl(relPath);
      const res = await fetch(resolvedUrl);
      if (!res.ok) {
        return { buffer: null, error: `HTTP ${res.status}` };
      }
      const arr = await res.arrayBuffer();
      const decoded = await ctx.decodeAudioData(arr);
      return { buffer: trimSilence ? trimSilentStart(ctx, decoded) : decoded };
    } catch (err) {
      return {
        buffer: null,
        error: err instanceof Error ? err.message : 'fetch/decode failure',
      };
    }
  }

  private async preloadAllSfx(ctx: AudioContext): Promise<void> {
    await Promise.all(
      Object.entries(SFX_FILES).map(async ([key, relPath]) => {
        if (this.sfxBuffers.has(key)) return;
        const res = await this.fetchDecodeBuffer(ctx, relPath, true);
        if (res.buffer) this.sfxBuffers.set(key, res.buffer);
      })
    );
  }

  private async preloadAllMusic(ctx: AudioContext): Promise<void> {
    await Promise.all(
      Object.entries(MUSIC_FILES).map(async ([key, relPath]) => {
        if (this.musicBuffers.has(key)) return;
        const res = await this.fetchDecodeBuffer(ctx, relPath, false);
        if (res.buffer) this.musicBuffers.set(key, res.buffer);
      })
    );
  }

  private async preloadAllVoices(ctx: AudioContext): Promise<void> {
    const entries = await this.ensureVoiceManifestLoaded();
    const avail = entries.filter((e) => e.available);
    const batchSize = 6;
    for (let i = 0; i < avail.length; i += batchSize) {
      await Promise.all(
        avail.slice(i, i + batchSize).map(async (entry) => {
          if (this.voiceBuffers.has(entry.file)) return;
          const res = await this.fetchDecodeBuffer(ctx, entry.file, true);
          if (res.buffer) {
            this.voiceBuffers.set(entry.file, res.buffer);
          }
        })
      );
    }
  }

  private playSfxBuffer(key: string, playbackRate = 1, gainScale = 1): boolean {
    const ctx = this.ensureContext();
    if (!ctx || !this.sfxGain || this.mix.masterMuted) return false;
    const buf = this.sfxBuffers.get(key);
    if (!buf) return false;

    const src = ctx.createBufferSource();
    src.buffer = buf;
    src.playbackRate.value = playbackRate;
    if (gainScale !== 1) {
      const localGain = ctx.createGain();
      localGain.gain.value = gainScale;
      src.connect(localGain);
      localGain.connect(this.sfxGain);
    } else {
      src.connect(this.sfxGain);
    }
    src.start(0);
    return true;
  }

  playKeyHit(index: number, profile: AudioProfile, keyDownTsPerf?: number): void {
    if (profile === 'mute' || this.mix.masterMuted) return;
    this.unlockFromGesture();
    const ctx = this.ensureContext();
    if (!ctx || !this.sfxGain) return;

    const variant = (Math.floor(Math.random() * 3) + 1) as 1 | 2 | 3;
    const keyName = `key_correct_${variant}`;
    const baseRate = profile === 'thock' ? 0.92 : profile === 'clicky' ? 1.18 : 1.05;
    const curve = 0.96 + ((index % 6) / 6) * 0.09;
    const rate = baseRate * curve;

    const played = this.playSfxBuffer(keyName, rate, 0.95);
    if (!played && this.fallbackClickBuf) {
      const src = ctx.createBufferSource();
      src.buffer = this.fallbackClickBuf;
      src.playbackRate.value = rate;
      src.connect(this.sfxGain);
      src.start(0);
    }

    const isDev = (import.meta as unknown as { env?: { DEV?: boolean } }).env?.DEV;
    if (isDev && keyDownTsPerf !== undefined) {
      const elapsed = performance.now() - keyDownTsPerf;
      console.debug(`[soundEngine] key->audio schedule latency: ${elapsed.toFixed(2)}ms`);
    }
  }

  playKeyUp(profile: AudioProfile): void {
    if (profile === 'mute' || this.mix.masterMuted) return;
    this.playSfxBuffer('key_correct_1', profile === 'clicky' ? 1.35 : 1.18, 0.22);
  }

  playStun(profile: AudioProfile): void {
    if (profile === 'mute' || this.mix.masterMuted) return;
    if (!this.playSfxBuffer('key_wrong', 1, 0.9)) {
      const ctx = this.ensureContext();
      if (!ctx || !this.sfxGain) return;
      const now = ctx.currentTime;
      const osc = ctx.createOscillator();
      const g = ctx.createGain();
      osc.type = 'sawtooth';
      osc.frequency.setValueAtTime(150, now);
      osc.frequency.linearRampToValueAtTime(95, now + 0.1);
      g.gain.setValueAtTime(0.3, now);
      g.gain.exponentialRampToValueAtTime(0.001, now + 0.11);
      osc.connect(g);
      g.connect(this.sfxGain);
      osc.start(now);
      osc.stop(now + 0.12);
    }
  }

  playFalseStart(profile: AudioProfile): void {
    this.playStun(profile);
  }

  playComboTick(comboCount: number, profile: AudioProfile): void {
    if (profile === 'mute' || this.mix.masterMuted) return;
    const step = Math.min(12, Math.max(0, comboCount - 5));
    const rate = 1 + step * 0.045;
    this.playSfxBuffer('combo_tick', rate, 0.65);
  }

  playLast5Tick(profile: AudioProfile): void {
    if (profile === 'mute' || this.mix.masterMuted) return;
    this.playSfxBuffer('tick_last5', 1, 0.72);
  }

  playCountdownTick(stepRemaining: number, profile: AudioProfile): void {
    if (profile === 'mute' || this.mix.masterMuted) return;
    if (stepRemaining === 0) {
      if (!this.playSfxBuffer('countdown_go', 1, 0.95)) {
        const ctx = this.ensureContext();
        if (!ctx || !this.sfxGain) return;
        const now = ctx.currentTime;
        const osc = ctx.createOscillator();
        const g = ctx.createGain();
        osc.type = 'sine';
        osc.frequency.setValueAtTime(523, now);
        osc.frequency.exponentialRampToValueAtTime(1046, now + 0.18);
        g.gain.setValueAtTime(0.35, now);
        g.gain.exponentialRampToValueAtTime(0.001, now + 0.24);
        osc.connect(g);
        g.connect(this.sfxGain);
        osc.start(now);
        osc.stop(now + 0.25);
      }
      return;
    }

    const rateMap: Record<number, number> = {
      5: 0.84,
      4: 0.92,
      3: 1.0,
      2: 1.12,
      1: 1.25,
    };
    const rate = rateMap[stepRemaining] ?? 1;
    if (!this.playSfxBuffer('countdown', rate, 0.85)) {
      const ctx = this.ensureContext();
      if (!ctx || !this.sfxGain) return;
      const now = ctx.currentTime;
      const osc = ctx.createOscillator();
      const g = ctx.createGain();
      osc.type = 'sine';
      osc.frequency.setValueAtTime(420 * rate, now);
      osc.frequency.exponentialRampToValueAtTime(560 * rate, now + 0.1);
      g.gain.setValueAtTime(0.28, now);
      g.gain.exponentialRampToValueAtTime(0.001, now + 0.12);
      osc.connect(g);
      g.connect(this.sfxGain);
      osc.start(now);
      osc.stop(now + 0.13);
    }
  }

  playFinish(profile: AudioProfile): void {
    if (profile === 'mute' || this.mix.masterMuted) return;
    this.playSfxBuffer('finish', 1, 0.9);
  }

  playEloDelta(delta: number, profile: AudioProfile): void {
    if (profile === 'mute' || this.mix.masterMuted || delta === 0) return;
    this.playSfxBuffer(delta > 0 ? 'elo_up' : 'elo_down', 1, 0.85);
  }

  playRankChange(promoted: boolean, profile: AudioProfile): void {
    if (profile === 'mute' || this.mix.masterMuted) return;
    this.playSfxBuffer(promoted ? 'rank_up' : 'rank_down', 1, 0.92);
  }

  playQueueTick(profile: AudioProfile): void {
    if (profile === 'mute' || this.mix.masterMuted) return;
    this.playSfxBuffer('tick_last5', 0.9, 0.4);
  }

  playMatchFound(profile: AudioProfile): void {
    if (profile === 'mute' || this.mix.masterMuted) return;
    this.playSfxBuffer('elo_up', 1.05, 0.85);
  }

  playRoundEnd(won: boolean, profile: AudioProfile): void {
    if (profile === 'mute' || this.mix.masterMuted) return;
    this.playSfxBuffer(won ? 'finish' : 'elo_down', 1, 0.78);
  }

  playMatchEnd(won: boolean, profile: AudioProfile): void {
    if (profile === 'mute' || this.mix.masterMuted) return;
    this.playSfxBuffer('finish', 1, 0.75);
    void this.playMusicJingle(won ? 'win' : 'lose');
  }

  async playMusicJingle(kind: 'win' | 'lose' | 'pb'): Promise<void> {
    if (this.mix.masterMuted || this.mix.musicVolume <= 0.01) return;
    const ctx = await this.ensureResumedContext();
    if (!ctx || !this.musicGain) return;

    try {
      if (this.currentMusicSource) {
        this.currentMusicSource.stop();
        this.currentMusicSource.disconnect();
      }
    } catch {
      // Ignore already stopped source
    }

    let buf = this.musicBuffers.get(kind) ?? null;
    if (!buf) {
      const res = await this.fetchDecodeBuffer(ctx, MUSIC_FILES[kind], true);
      buf = res.buffer;
      if (buf) this.musicBuffers.set(kind, buf);
    }
    if (!buf || !this.musicGain) return;

    const src = ctx.createBufferSource();
    src.buffer = buf;
    src.connect(this.musicGain);
    this.currentMusicSource = src;
    src.start(0);
  }

  private async ensureVoiceManifestLoaded(): Promise<VoiceManifestEntry[]> {
    if (this.voiceManifest) return this.voiceManifest;
    if (!this.voiceLoadPromise) {
      const manifestUrl = resolveWebviewAssetUrl(VOICE_MANIFEST_REL);
      this.voiceLoadPromise = fetch(manifestUrl)
        .then(async (res) => {
          if (!res.ok) {
            console.info(`[voice] manifest url=${manifestUrl} ok=false error=HTTP_${res.status}`);
            this.voiceManifest = [];
            return;
          }
          const json = (await res.json()) as { entries?: VoiceManifestEntry[] };
          this.voiceManifest = Array.isArray(json.entries)
            ? json.entries.map((entry) => ({
                ...entry,
                file: entry.file.replace(/^\/+/, ''),
              }))
            : [];
        })
        .catch((err) => {
          const msg = err instanceof Error ? err.message : 'manifest fetch failed';
          console.info(`[voice] manifest url=${manifestUrl} ok=false error=${msg}`);
          this.voiceManifest = [];
        });
    }
    await this.voiceLoadPromise;
    return this.voiceManifest ?? [];
  }

  async playVoiceLine(
    category: VoiceCategory,
    opts?: { promotedTier?: TierName | undefined }
  ): Promise<{ ok: boolean; category: VoiceCategory; file: string; caption?: string; error?: string }> {
    if (!this.mix.voiceEnabled && !this.mix.captionsEnabled) {
      console.info(`[voice] category=${category} file=none ok=false error=voice_and_captions_disabled`);
      return { ok: false, category, file: 'none', error: 'voice_and_captions_disabled' };
    }

    const entries = await this.ensureVoiceManifestLoaded();
    let pool = entries.filter((e) => e.category === category);
    if (pool.length === 0) {
      console.info(`[voice] category=${category} file=none ok=false error=no_manifest_entries`);
      return { ok: false, category, file: 'none', error: 'no_manifest_entries' };
    }

    const spokenPool = pool.filter((e) => e.available);
    if (spokenPool.length > 0 && this.mix.voiceEnabled && !this.mix.masterMuted) {
      pool = spokenPool;
    }

    if (category === 'rank_up' && opts?.promotedTier) {
      const needle = opts.promotedTier.toLowerCase();
      const matched = pool.filter((e) => e.caption.toLowerCase().includes(needle));
      if (matched.length > 0) pool = matched;
    }

    const lastFile = this.lastVoiceFileByCategory.get(category);
    const filtered = pool.length > 1 ? pool.filter((e) => e.file !== lastFile) : pool;
    const pick = filtered[Math.floor(Math.random() * filtered.length)] ?? pool[0];
    if (!pick) {
      console.info(`[voice] category=${category} file=none ok=false error=empty_pick`);
      return { ok: false, category, file: 'none', error: 'empty_pick' };
    }

    this.lastVoiceFileByCategory.set(category, pick.file);
    this.emitCaption(category, pick.caption);

    if (!this.mix.voiceEnabled) {
      console.info(`[voice] category=${category} file=${pick.file} ok=false error=voice_toggle_off`);
      return { ok: false, category, file: pick.file, caption: pick.caption, error: 'voice_toggle_off' };
    }
    if (this.mix.masterMuted || this.mix.voiceVolume <= 0.01) {
      console.info(`[voice] category=${category} file=${pick.file} ok=false error=muted_or_zero_volume`);
      return { ok: false, category, file: pick.file, caption: pick.caption, error: 'muted_or_zero_volume' };
    }
    if (!pick.available) {
      console.info(`[voice] category=${category} file=${pick.file} ok=false error=clip_unavailable`);
      return { ok: false, category, file: pick.file, caption: pick.caption, error: 'clip_unavailable' };
    }

    const ctx = await this.ensureResumedContext();
    if (!ctx || !this.voiceGain) {
      console.info(`[voice] category=${category} file=${pick.file} ok=false error=audiocontext_locked`);
      return { ok: false, category, file: pick.file, caption: pick.caption, error: 'audiocontext_locked' };
    }

    let buf = this.voiceBuffers.get(pick.file) ?? null;
    if (!buf) {
      const res = await this.fetchDecodeBuffer(ctx, pick.file, true);
      buf = res.buffer;
      if (buf) {
        this.voiceBuffers.set(pick.file, buf);
      } else {
        const errMsg = res.error ?? 'decode_failed';
        console.info(`[voice] category=${category} file=${pick.file} ok=false error=${errMsg}`);
        return { ok: false, category, file: pick.file, caption: pick.caption, error: errMsg };
      }
    }

    try {
      if (this.currentVoiceSource) {
        this.currentVoiceSource.stop();
        this.currentVoiceSource.disconnect();
      }
    } catch {
      // Ignore already stopped voice source
    }

    const src = ctx.createBufferSource();
    src.buffer = buf;
    src.connect(this.voiceGain);
    this.currentVoiceSource = src;
    src.start(0);
    console.info(`[voice] category=${category} file=${pick.file} ok=true`);
    return { ok: true, category, file: pick.file, caption: pick.caption };
  }

  async playTestVoice(): Promise<{
    ok: boolean;
    category: VoiceCategory;
    file: string;
    caption?: string;
    error?: string;
  }> {
    this.unlockFromGesture();
    const entries = await this.ensureVoiceManifestLoaded();
    const spoken = entries.filter((e) => e.available);
    const pool = spoken.length > 0 ? spoken : entries;
    const pick = pool[Math.floor(Math.random() * pool.length)];
    const cat: VoiceCategory = pick?.category ?? 'taunt_start';
    return this.playVoiceLine(cat);
  }

  /**
   * Enforces strict single-line voice priority per match/race outcome:
   * rank_up / rank_down > hype_rank1 > hype_top5 > hype_pb > hype_win / roast > hype_streak
   */
  triggerResultVoice(params: {
    promotedTier?: TierName | undefined;
    demoted?: boolean | undefined;
    tookRank1?: boolean | undefined;
    enteredTop5?: boolean | undefined;
    isNewPb?: boolean | undefined;
    wonDuel?: boolean | undefined;
    lostToBot?: boolean | undefined;
    lostToHuman?: boolean | undefined;
    soloFailed?: boolean | undefined;
    keptStreak?: number | undefined;
  }): void {
    this.preloadAfterFirstRace();
    if (params.promotedTier) {
      void this.playVoiceLine('rank_up', { promotedTier: params.promotedTier });
      return;
    }
    if (params.demoted) {
      void this.playVoiceLine('rank_down');
      return;
    }
    if (params.tookRank1) {
      void this.playVoiceLine('hype_rank1');
      return;
    }
    if (params.enteredTop5) {
      void this.playVoiceLine('hype_top5');
      return;
    }
    if (params.isNewPb) {
      void this.playVoiceLine('hype_pb');
      return;
    }
    if (params.wonDuel) {
      void this.playVoiceLine('hype_win');
      return;
    }
    if (params.soloFailed) {
      void this.playVoiceLine('roast_solo_fail');
      return;
    }
    if (params.lostToBot) {
      void this.playVoiceLine('roast_lost_bot');
      return;
    }
    if (params.lostToHuman) {
      void this.playVoiceLine('roast_lost_player');
      return;
    }
    if ((params.keptStreak ?? 0) >= 3) {
      void this.playVoiceLine('hype_streak');
    }
  }
}

export const soundEngine = new SoundEngine();
