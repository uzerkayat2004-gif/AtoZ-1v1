import { beforeEach, describe, expect, it, vi } from 'vitest';
import {
  readCustomChallengeIdFromPostData,
  resolveCustomChallengeIdForPost,
  resolveInitialScreenForInit,
} from '../src/shared/challengeRouting';
import { buildCustomChallengeView, getCustomChallengeRule } from '../src/shared/customChallenge';
import { buildCustomChallengeSharePayload } from '../src/shared/shareLinks';
import type { CustomChallenge } from '../src/shared/types';

const kvStore = new Map<string, string>();
const zsetStore = new Map<string, Map<string, number>>();
const submitCustomPostMock = vi.fn();

vi.mock('@devvit/web/server', () => ({
  context: {
    appName: 'atoz-1v1',
    subredditName: 'atoz_1v1_dev',
  },
  reddit: {
    submitCustomPost: (...args: unknown[]) => submitCustomPostMock(...args),
    submitComment: vi.fn(),
    getCurrentUsername: vi.fn(async () => 'uzkay2525'),
  },
  redis: {
    get: vi.fn(async (k: string) => kvStore.get(k) ?? null),
    set: vi.fn(async (k: string, v: string) => {
      kvStore.set(k, String(v));
      return 'OK';
    }),
    del: vi.fn(async (k: string) => (kvStore.delete(k) ? 1 : 0)),
    incrBy: vi.fn(async (k: string, delta: number) => {
      const next = Number(kvStore.get(k) ?? '0') + delta;
      kvStore.set(k, String(next));
      return next;
    }),
    expire: vi.fn(async () => 1),
    zAdd: vi.fn(async (k: string, ...entries: Array<{ member: string; score: number }>) => {
      const m = zsetStore.get(k) ?? new Map<string, number>();
      for (const e of entries) m.set(e.member, e.score);
      zsetStore.set(k, m);
      return entries.length;
    }),
    zRange: vi.fn(async () => []),
    zRem: vi.fn(async () => 0),
    hGet: vi.fn(async () => undefined),
    hSet: vi.fn(async () => 1),
    hGetAll: vi.fn(async () => ({})),
  },
}));

function makeSampleChallenge(overrides?: Partial<CustomChallenge>): CustomChallenge {
  const now = Date.UTC(2026, 11, 2, 6, 0, 0);
  const rule = getCustomChallengeRule('classic');
  return {
    id: 'cc_direct_001',
    joinCode: 'K7QX2M',
    postId: 't3_chal987',
    postUrl: 'https://www.reddit.com/r/atoz_1v1_dev/comments/chal987/',
    dayKey: '2026-12-02',
    hostUserId: 't2_host',
    hostUsername: 'uzkay2525',
    hostSnoovatarUrl: null,
    hostCountryCode: 'PK',
    mode: 'ghost',
    ruleId: rule.id,
    canonicalRuleId: rule.canonicalRuleId,
    explainerClipId: rule.explainerClipId,
    ruleLabel: rule.label,
    ruleDescription: rule.description,
    sequence: 'ABCDEFGHIJKLMNOPQRSTUVWXYZ'.split(''),
    limitMs: rule.limitMs,
    clickOnly: false,
    suddenDeath: false,
    blackoutImmediate: false,
    mirrored: false,
    playerLimit: 10,
    durationMs: 24 * 3_600_000,
    approveJoiners: false,
    createdAt: now,
    expiresAt: now + 24 * 3_600_000,
    closedAt: null,
    quotaCounted: true,
    status: 'open',
    hostTimeMs: 7420,
    hostGhost: {
      userId: 't2_host',
      username: 'uzkay2525',
      snoovatarUrl: null,
      totalMs: 7420,
      offsetsMs: Array.from({ length: 26 }, (_, i) => (i + 1) * 285),
      isBot: false,
    },
    hostLastActiveAt: now,
    participants: {
      t2_host: {
        userId: 't2_host',
        username: 'uzkay2525',
        snoovatarUrl: null,
        countryCode: 'PK',
        status: 'approved',
        requestedAt: now,
      },
    },
    entries: [
      {
        userId: 't2_host',
        username: 'uzkay2525',
        snoovatarUrl: null,
        countryCode: 'PK',
        bestTimeMs: 7420,
        completed: true,
        beatHost: false,
        accuracyPct: 100,
        updatedAt: now,
      },
    ],
    liveInviteRoomByUser: {},
    ...overrides,
  };
}

describe('AtoZ v0.0.21 — Direct Custom Challenge Post Routing & Dedicated Post Creation', () => {
  beforeEach(() => {
    kvStore.clear();
    zsetStore.clear();
    submitCustomPostMock.mockReset();
  });

  it('loads the challenge view (NOT home) when a post has postData.customChallengeId', async () => {
    const ch = makeSampleChallenge();
    const resolvedId = await resolveCustomChallengeIdForPost({
      postData: { customChallengeId: ch.id },
      postId: 't3_chal987',
      readPostMapping: async () => null,
    });
    expect(resolvedId).toBe('cc_direct_001');
    expect(readCustomChallengeIdFromPostData({ customChallengeId: ch.id })).toBe('cc_direct_001');

    const nonHostView = buildCustomChallengeView({
      challenge: ch,
      viewerUserId: 't2_challenger',
      remainingDailyQuota: 3,
      nowMs: ch.createdAt + 60_000,
    });

    const route = resolveInitialScreenForInit({
      init: {
        postCustomChallengeId: resolvedId,
        customChallenge: nonHostView,
      },
    });

    expect(route.screen).toBe('custom-challenge');
    expect(route.challengeId).toBe('cc_direct_001');
    expect(route.view?.challenge.id).toBe('cc_direct_001');
    expect(route.missingChallenge).toBe(false);
    expect(route.focusResults).toBe(false);

    // Clicking "Start challenge" from Splash for Ghost mode sets autoStartGhost=true
    const splashStartGhost = resolveInitialScreenForInit({
      init: {
        postCustomChallengeId: resolvedId,
        customChallenge: nonHostView,
      },
      autoStartChallenge: true,
    });
    expect(splashStartGhost.screen).toBe('custom-challenge');
    expect(splashStartGhost.autoStartGhost).toBe(true);
    expect(splashStartGhost.autoJoinLive).toBe(false);
  });

  it('resolves post:{postId}:customChallengeId from Redis (raw, bare, or t3_-prefixed) and handles Live, Closed, Full, and Expired posts without falling back to home', async () => {
    const redisMap = new Map<string, string>([['t3_bare777', 'cc_live_777']]);
    const fromBarePostId = await resolveCustomChallengeIdForPost({
      postData: undefined,
      postId: 'bare777',
      readPostMapping: async (id) => redisMap.get(id) ?? null,
    });
    expect(fromBarePostId).toBe('cc_live_777');

    // Live challenge routes to challenge view with autoJoinLive=true when launched from Splash
    const liveCh = makeSampleChallenge({ id: 'cc_live_777', mode: 'live' });
    const liveView = buildCustomChallengeView({
      challenge: liveCh,
      viewerUserId: 't2_challenger',
      remainingDailyQuota: 3,
      nowMs: liveCh.createdAt + 10_000,
    });
    const liveRoute = resolveInitialScreenForInit({
      init: { postCustomChallengeId: fromBarePostId, customChallenge: liveView },
      autoStartChallenge: true,
    });
    expect(liveRoute.screen).toBe('custom-challenge');
    expect(liveRoute.autoJoinLive).toBe(true);
    expect(liveRoute.autoStartGhost).toBe(false);

    // Closed challenge routes to challenge view with focusResults=true, never home
    const closedCh = makeSampleChallenge({ status: 'closed', closedAt: Date.UTC(2026, 11, 2, 7, 0, 0) });
    const closedView = buildCustomChallengeView({
      challenge: closedCh,
      viewerUserId: 't2_challenger',
      remainingDailyQuota: 3,
      nowMs: closedCh.createdAt + 3_700_000,
    });
    const closedRoute = resolveInitialScreenForInit({
      init: { postCustomChallengeId: closedCh.id, customChallenge: closedView },
      autoStartChallenge: true,
    });
    expect(closedRoute.screen).toBe('custom-challenge');
    expect(closedRoute.focusResults).toBe(true);
    expect(closedRoute.autoStartGhost).toBe(false);

    // Missing/expired Redis record on a challenge post still stays out of home
    const missingRoute = resolveInitialScreenForInit({
      init: { postCustomChallengeId: 'cc_gone_999', customChallenge: null },
    });
    expect(missingRoute.screen).toBe('custom-challenge');
    expect(missingRoute.missingChallenge).toBe(true);

    // Normal daily post without customChallengeId routes to home
    const dailyRoute = resolveInitialScreenForInit({
      init: { postCustomChallengeId: null, customChallenge: null },
    });
    expect(dailyRoute.screen).toBe('home');
  });

  it('gives every new challenge its own Reddit post with postData.customChallengeId + Redis mapping, so Copy Link and Share point to the challenge post (never the daily post)', async () => {
    const { ensureCustomChallengePost } = await import('../src/server/core/post');
    const { REDIS_KEYS } = await import('../src/server/core/redisStore');

    const unposted = makeSampleChallenge({
      id: 'cc_brand_new',
      postId: null,
      postUrl: null,
    });

    submitCustomPostMock.mockResolvedValueOnce({
      id: 't3_ownpost42',
      authorName: 'atoz-1v1',
    });

    const result = await ensureCustomChallengePost({
      challenge: unposted,
      allowRunAsUser: false,
      subredditNameOverride: 'atoz_1v1_dev',
    });

    expect(submitCustomPostMock).toHaveBeenCalledTimes(1);
    const callArg = submitCustomPostMock.mock.calls[0]?.[0] as {
      subredditName: string;
      postData: { customChallengeId: string };
    };
    expect(callArg.subredditName).toBe('atoz_1v1_dev');
    expect(callArg.postData).toEqual({ customChallengeId: 'cc_brand_new' });

    expect(result.postId).toBe('t3_ownpost42');
    expect(result.postUrl).toBe('https://www.reddit.com/r/atoz_1v1_dev/comments/ownpost42/');

    // Redis post->challenge mappings written for both t3_ and bare post IDs
    expect(kvStore.get(REDIS_KEYS.postCustomChallenge('t3_ownpost42'))).toBe('cc_brand_new');
    expect(kvStore.get(REDIS_KEYS.postCustomChallenge('ownpost42'))).toBe('cc_brand_new');
    expect(kvStore.get(REDIS_KEYS.challengePost('cc_brand_new'))).toBe('t3_ownpost42');

    // Copy Link and Share use the challenge's OWN Reddit post, NOT the daily post
    const share = buildCustomChallengeSharePayload({
      title: 'u/uzkay2525 challenges you: Classic A→Z',
      ruleLabel: unposted.ruleLabel,
      hostUsername: unposted.hostUsername,
      hostTimeMs: unposted.hostTimeMs,
      timeLeftLabel: '24h left',
      postId: unposted.postId,
      postUrl: unposted.postUrl,
      joinCode: unposted.joinCode,
      mainPostUrl: 'https://www.reddit.com/r/atoz_1v1_dev/comments/daily999/',
      subredditName: 'atoz_1v1_dev',
    });

    expect(share.isPostPermalink).toBe(true);
    expect(share.copyLink).toBe('https://www.reddit.com/r/atoz_1v1_dev/comments/ownpost42/');
    expect(share.url).toBe('https://www.reddit.com/r/atoz_1v1_dev/comments/ownpost42/');
    expect(share.copyLink).not.toContain('daily999');
  });
});
