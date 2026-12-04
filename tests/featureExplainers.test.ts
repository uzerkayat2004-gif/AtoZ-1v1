import fs from 'node:fs';
import path from 'node:path';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import {
  FEATURE_EXPLAINERS,
  FEATURE_EXPLAINER_IDS,
  getFeatureExplainerById,
  persistFeatureExplainerSeenLocal,
  readSeenFeatureExplainers,
  resolveFeatureExplainerInteraction,
  type FeatureExplainerId,
  type MinimalStorage,
} from '../src/shared/featureExplainers';
import { DAILY_ANNOUNCER_IDS } from '../src/shared/voices';
import { SoundEngine } from '../src/client/engine/soundEngine';

const kvStore = new Map<string, string>();
const kvExpirations = new Map<string, unknown>();

vi.mock('@devvit/web/server', () => ({
  context: {
    appName: 'atoz-1v1',
    subredditName: 'atoz_1v1_dev',
  },
  reddit: {
    getCurrentUsername: vi.fn(async () => 'tester'),
  },
  redis: {
    get: vi.fn(async (k: string) => kvStore.get(k) ?? null),
    set: vi.fn(async (k: string, v: string, opts?: { expiration?: unknown }) => {
      kvStore.set(k, String(v));
      kvExpirations.set(k, opts?.expiration);
      return 'OK';
    }),
    del: vi.fn(async (k: string) => (kvStore.delete(k) ? 1 : 0)),
  },
}));

function makeMemoryStorage(): MinimalStorage & { dump(): Record<string, string> } {
  const map = new Map<string, string>();
  return {
    getItem: (k: string) => map.get(k) ?? null,
    setItem: (k: string, v: string) => {
      map.set(k, v);
    },
    dump: () => Object.fromEntries(map.entries()),
  };
}

describe('AtoZ v0.0.30 — First-tap feature explainers & cleaner Home', () => {
  beforeEach(() => {
    kvStore.clear();
    kvExpirations.clear();
  });

  it('shows explainer card on first tap only and skips it on subsequent taps', () => {
    const storage = makeMemoryStorage();
    const initialSeen = readSeenFeatureExplainers({ storage, userId: 'u_1' });
    expect(initialSeen.dojo).toBe(false);

    // First tap EVER: shows card, plays audio, marks seen
    const firstTap = resolveFeatureExplainerInteraction({
      featureId: 'dojo',
      seenMap: initialSeen,
      soundMuted: false,
    });
    expect(firstTap.showCard).toBe(true);
    expect(firstTap.playAudio).toBe(true);
    expect(firstTap.markSeen).toBe(true);
    expect(firstTap.feature.name).toBe('Bot Dojo');

    // Persist seen state
    persistFeatureExplainerSeenLocal('dojo', storage, 'u_1');
    const afterSeen = readSeenFeatureExplainers({ storage, userId: 'u_1' });
    expect(afterSeen.dojo).toBe(true);

    // Second tap: does NOT show card again, does NOT play audio
    const secondTap = resolveFeatureExplainerInteraction({
      featureId: 'dojo',
      seenMap: afterSeen,
      soundMuted: false,
    });
    expect(secondTap.showCard).toBe(false);
    expect(secondTap.playAudio).toBe(false);
    expect(secondTap.markSeen).toBe(false);
  });

  it('replays explainer any time via "?" button even after seen', () => {
    const seenMap: Record<FeatureExplainerId, boolean> = {
      ranked: true,
      invite: true,
      challenges: true,
      dojo: true,
      sprint: true,
      cup: true,
      rankings: true,
      career: true,
    };

    const replay = resolveFeatureExplainerInteraction({
      featureId: 'ranked',
      seenMap,
      soundMuted: false,
      isReplay: true,
    });
    expect(replay.showCard).toBe(true);
    expect(replay.playAudio).toBe(true);
    expect(replay.markSeen).toBe(false);
    expect(replay.feature.explainerClipId).toBe('explain_feature_ranked');
  });

  it('persists seen state permanently in Redis per user and falls back to localStorage for guests', async () => {
    const {
      REDIS_KEYS,
      getVoiceSessionState,
      markVoiceFeatureExplainerSeen,
    } = await import('../src/server/core/redisStore');

    // Logged-in user: initially unseen across all 8 features
    const before = await getVoiceSessionState('t2_alice', '2026-12-03', []);
    expect(before.seenFeatureExplainers?.ranked).toBe(false);
    expect(before.seenFeatureExplainers?.cup).toBe(false);

    // Mark permanent seen in Redis (no expiration / TTL)
    await markVoiceFeatureExplainerSeen('t2_alice', 'ranked');
    const redisKey = REDIS_KEYS.voiceFeatureExplainerSeen('t2_alice', 'ranked');
    expect(kvStore.get(redisKey)).toBe('1');
    expect(kvExpirations.get(redisKey)).toBeUndefined();

    // Still seen on a future day (permanent, NOT per day)
    const nextDay = await getVoiceSessionState('t2_alice', '2026-12-09', []);
    expect(nextDay.seenFeatureExplainers?.ranked).toBe(true);
    expect(nextDay.seenFeatureExplainers?.invite).toBe(false);

    // Separate user unaffected
    const bob = await getVoiceSessionState('t2_bob', '2026-12-09', []);
    expect(bob.seenFeatureExplainers?.ranked).toBe(false);

    // Logged-out guest fallback via localStorage
    const guestStorage = makeMemoryStorage();
    persistFeatureExplainerSeenLocal('career', guestStorage, null);
    const guestSeen = readSeenFeatureExplainers({
      serverSeen: undefined,
      storage: guestStorage,
      userId: null,
    });
    expect(guestSeen.career).toBe(true);
    expect(guestSeen.rankings).toBe(false);
  });

  it('shows card with text only (no voice playback) when sound is muted', async () => {
    const mutedDecision = resolveFeatureExplainerInteraction({
      featureId: 'sprint',
      seenMap: {},
      soundMuted: true,
    });
    expect(mutedDecision.showCard).toBe(true);
    expect(mutedDecision.playAudio).toBe(false);
    expect(mutedDecision.markSeen).toBe(true);
    expect(mutedDecision.feature.explainerScript).toContain('Solo Sprint');

    const mutedReplay = resolveFeatureExplainerInteraction({
      featureId: 'sprint',
      seenMap: { sprint: true },
      soundMuted: true,
      isReplay: true,
    });
    expect(mutedReplay.showCard).toBe(true);
    expect(mutedReplay.playAudio).toBe(false);

    // SoundEngine also refuses audio playback when masterMuted is true
    const engine = new SoundEngine();
    engine.configureMix({
      masterMuted: true,
      musicEnabled: false,
      voiceEnabled: true,
      captionsEnabled: true,
    });
    const outcome = await engine.playFeatureExplainer('sprint');
    expect(outcome.ok).toBe(false);
    expect(outcome.error).toBe('muted');
    expect(outcome.caption).toBe(getFeatureExplainerById('sprint')!.explainerScript);
  });

  it('reuses explain_cup_daily for Daily Cup and verifies all 8 features in manifest.json under 10s', () => {
    expect(FEATURE_EXPLAINERS).toHaveLength(8);
    expect(FEATURE_EXPLAINER_IDS).toEqual([
      'ranked',
      'invite',
      'challenges',
      'dojo',
      'sprint',
      'cup',
      'rankings',
      'career',
    ]);

    const cup = getFeatureExplainerById('cup');
    expect(cup).toBeDefined();
    expect(cup!.explainerClipId).toBe('explain_cup_daily');
    expect(cup!.reusesRuleClip).toBe(true);

    const manifestPath = path.resolve(process.cwd(), 'public', 'audio', 'voice', 'manifest.json');
    const manifest = JSON.parse(fs.readFileSync(manifestPath, 'utf8')) as {
      entries: Array<{
        characterId: string;
        category: string;
        caption: string;
        durationMs: number;
        available: boolean;
      }>;
    };

    for (const feature of FEATURE_EXPLAINERS) {
      for (const charId of DAILY_ANNOUNCER_IDS) {
        const hit = manifest.entries.find(
          (e) =>
            e.characterId === charId &&
            e.category === feature.explainerClipId &&
            e.available
        );
        expect(hit, `Missing ${feature.explainerClipId} for ${charId}`).toBeDefined();
        expect(hit!.caption).toBe(feature.explainerScript);
        expect(hit!.durationMs).toBeLessThanOrEqual(10_000);
      }
    }
  });

  it('keeps Home daily boards upfront to 1v1 and Solo with Twist, Troll and Cup collapsed in More', () => {
    const homeSource = fs.readFileSync(
      path.resolve(process.cwd(), 'src', 'client', 'views', 'HomeView.tsx'),
      'utf8'
    );
    expect(homeSource).toContain("const [moreOpen, setMoreOpen] = useState(false)");
    expect(homeSource).toContain('data-testid="home-more-toggle"');
    expect(homeSource).toContain('data-testid="home-more-content"');
    expect(homeSource).toContain('data-testid="today-podium-switch"');
    expect(homeSource).toContain('Twist, Troll &amp; Daily Cup');
  });
});
