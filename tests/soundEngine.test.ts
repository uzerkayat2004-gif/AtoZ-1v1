import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { resolveWebviewAssetUrl, SoundEngine, type VoiceCategory } from '../src/client/engine/soundEngine';

type MockAudioBuffer = {
  length: number;
  numberOfChannels: number;
  sampleRate: number;
  getChannelData: (ch: number) => Float32Array;
  copyToChannel: (src: Float32Array, ch: number, offset: number) => void;
};

function makeBuffer(sampleValue = 0.2): MockAudioBuffer {
  const data = new Float32Array([sampleValue, sampleValue, sampleValue, sampleValue]);
  return {
    length: data.length,
    numberOfChannels: 1,
    sampleRate: 44100,
    getChannelData: () => data,
    copyToChannel: () => undefined,
  };
}

class MockAudioContext {
  state: AudioContextState = 'suspended';
  sampleRate = 44100;
  currentTime = 0;
  destination = {} as AudioDestinationNode;
  resumeCalls = 0;
  startedSources: Array<{ stateAtStart: AudioContextState }> = [];
  decodedCount = 0;

  constructor(_opts?: AudioContextOptions) {}

  createGain() {
    return {
      connect: vi.fn(),
      gain: { setTargetAtTime: vi.fn() },
    };
  }

  createBuffer(channels: number, length: number, sampleRate: number): MockAudioBuffer {
    const data = new Float32Array(length);
    return {
      length,
      numberOfChannels: channels,
      sampleRate,
      getChannelData: () => data,
      copyToChannel: () => undefined,
    };
  }

  createBufferSource() {
    const src = {
      buffer: null as AudioBuffer | null,
      playbackRate: { value: 1 },
      connect: vi.fn(),
      stop: vi.fn(),
      disconnect: vi.fn(),
      start: vi.fn(() => {
        this.startedSources.push({ stateAtStart: this.state });
      }),
    };
    return src;
  }

  async resume(): Promise<void> {
    this.resumeCalls += 1;
    this.state = 'running';
  }

  async decodeAudioData(_buf: ArrayBuffer): Promise<MockAudioBuffer> {
    this.decodedCount += 1;
    return makeBuffer(0.25);
  }
}

const SAMPLE_MANIFEST = {
  entries: [
    { category: 'taunt_start', file: 'audio/voice/taunt_start_1.mp3', caption: 'Go fast.', available: true },
    { category: 'roast_solo_fail', file: 'audio/voice/roast_solo_fail_1.mp3', caption: 'Too slow.', available: true },
    { category: 'roast_lost_bot', file: 'audio/voice/roast_lost_bot_1.mp3', caption: 'Bot smoked you.', available: true },
    { category: 'roast_lost_player', file: 'audio/voice/roast_lost_player_1.mp3', caption: 'Out-typed.', available: true },
    { category: 'hype_win', file: 'audio/voice/hype_win_1.mp3', caption: 'Clean dub.', available: true },
    { category: 'hype_pb', file: 'audio/voice/hype_pb_1.mp3', caption: 'New PB!', available: true },
  ],
};

async function flushMicrotasks(ticks = 6): Promise<void> {
  for (let i = 0; i < ticks; i++) {
    await Promise.resolve();
  }
}

describe('soundEngine WebView audio routing and playback', () => {
  let contexts: MockAudioContext[] = [];
  let fetchedUrls: string[] = [];

  beforeEach(() => {
    contexts = [];
    fetchedUrls = [];

    class TrackedAudioContext extends MockAudioContext {
      constructor(opts?: AudioContextOptions) {
        super(opts);
        contexts.push(this);
      }
    }

    vi.stubGlobal('document', {
      baseURI: 'https://atoz.devvit.net/webview/build-42/game.html',
    });
    vi.stubGlobal('window', {
      AudioContext: TrackedAudioContext,
      setTimeout: globalThis.setTimeout,
      location: { href: 'https://atoz.devvit.net/webview/build-42/game.html' },
    });
    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: RequestInfo | URL) => {
        const url = String(input);
        fetchedUrls.push(url);
        if (url.endsWith('audio/voice/manifest.json')) {
          return {
            ok: true,
            status: 200,
            json: async () => SAMPLE_MANIFEST,
          } as Response;
        }
        return {
          ok: true,
          status: 200,
          arrayBuffer: async () => new Uint8Array([1, 2, 3, 4]).buffer,
        } as Response;
      })
    );
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  it('resolves asset paths relative to document.baseURI without root-anchoring', () => {
    expect(resolveWebviewAssetUrl('audio/voice/manifest.json')).toBe(
      'https://atoz.devvit.net/webview/build-42/audio/voice/manifest.json'
    );
    expect(resolveWebviewAssetUrl('/audio/voice/hype_win_1.mp3')).toBe(
      'https://atoz.devvit.net/webview/build-42/audio/voice/hype_win_1.mp3'
    );
  });

  it('preloads voice manifest and clips immediately on unlockFromGesture', async () => {
    const engine = new SoundEngine();
    engine.unlockFromGesture();
    await flushMicrotasks(12);

    expect(fetchedUrls).toContain('https://atoz.devvit.net/webview/build-42/audio/voice/manifest.json');
    expect(fetchedUrls).toContain('https://atoz.devvit.net/webview/build-42/audio/voice/roast_solo_fail_1.mp3');
    expect(fetchedUrls).toContain('https://atoz.devvit.net/webview/build-42/audio/voice/hype_win_1.mp3');
    expect(contexts[0]?.decodedCount).toBeGreaterThanOrEqual(6);
  });

  it('awaits ctx.resume() when suspended before starting playback and logs voice line info', async () => {
    const infoSpy = vi.spyOn(console, 'info').mockImplementation(() => undefined);
    const engine = new SoundEngine();
    const res = await engine.playVoiceLine('hype_win');

    expect(res.ok).toBe(true);
    expect(res.category).toBe('hype_win');
    expect(res.file).toBe('audio/voice/hype_win_1.mp3');

    const ctx = contexts[0];
    expect(ctx?.resumeCalls).toBeGreaterThanOrEqual(1);
    expect(ctx?.startedSources).toEqual([{ stateAtStart: 'running' }]);
    expect(infoSpy).toHaveBeenCalledWith(
      '[voice] category=hype_win file=audio/voice/hype_win_1.mp3 ok=true'
    );
  });

  it('logs clear HTTP error when voice asset returns 404', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: RequestInfo | URL) => {
        const url = String(input);
        if (url.endsWith('audio/voice/manifest.json')) {
          return { ok: true, status: 200, json: async () => SAMPLE_MANIFEST } as Response;
        }
        return { ok: false, status: 404 } as Response;
      })
    );
    const infoSpy = vi.spyOn(console, 'info').mockImplementation(() => undefined);
    const engine = new SoundEngine();
    const res = await engine.playVoiceLine('roast_solo_fail');

    expect(res.ok).toBe(false);
    expect(res.error).toBe('HTTP 404');
    expect(infoSpy).toHaveBeenCalledWith(
      '[voice] category=roast_solo_fail file=audio/voice/roast_solo_fail_1.mp3 ok=false error=HTTP 404'
    );
  });

  it.each<{
    label: string;
    params: Parameters<SoundEngine['triggerResultVoice']>[0];
    expectedCategory: VoiceCategory;
  }>([
    { label: 'failed solo', params: { soloFailed: true }, expectedCategory: 'roast_solo_fail' },
    { label: 'lost 1v1 human', params: { lostToHuman: true }, expectedCategory: 'roast_lost_player' },
    { label: 'lost bot match', params: { lostToBot: true }, expectedCategory: 'roast_lost_bot' },
    { label: 'duel win', params: { wonDuel: true }, expectedCategory: 'hype_win' },
    { label: 'personal best', params: { isNewPb: true }, expectedCategory: 'hype_pb' },
  ])('triggers $expectedCategory for $label', async ({ params, expectedCategory }) => {
    const engine = new SoundEngine();
    const spy = vi.spyOn(engine, 'playVoiceLine');
    engine.triggerResultVoice(params);
    await flushMicrotasks(8);

    expect(spy).toHaveBeenCalledWith(expectedCategory);
  });
});
