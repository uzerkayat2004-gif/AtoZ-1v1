import { beforeEach, describe, expect, it, vi } from 'vitest';

const kvStore = new Map<string, string>();
const hashStore = new Map<string, Record<string, string>>();
const zsetStore = new Map<string, Map<string, number>>();
const mockState = {
  userId: 't2_host' as string | undefined,
  username: 'uzkay2525' as string | undefined,
  subredditPosts: [] as Array<{
    id: string;
    title?: string;
    authorId?: string;
    authorName?: string;
    subredditName?: string;
    createdAt?: Date;
    getPostData?: () => Promise<Record<string, unknown> | undefined>;
  }>,
  userPosts: [] as Array<{
    id: string;
    title?: string;
    authorId?: string;
    authorName?: string;
    subredditName?: string;
    createdAt?: Date;
    getPostData?: () => Promise<Record<string, unknown> | undefined>;
  }>,
  userComments: [] as Array<{
    body?: string;
  }>,
};

const delMock = vi.fn(async (k: string) => {
  const existed = kvStore.delete(k) ? 1 : 0;
  hashStore.delete(k);
  zsetStore.delete(k);
  return existed;
});

const getNewPostsMock = vi.fn(() => ({
  all: async () => mockState.subredditPosts,
}));

const getPostsByUserMock = vi.fn(() => ({
  all: async () => mockState.userPosts,
}));

const getCommentsByUserMock = vi.fn(() => ({
  all: async () => mockState.userComments,
}));

vi.mock('@devvit/web/server', () => ({
  context: {
    appName: 'atoz-1v1',
    subredditName: 'atoz_1v1_dev',
    get userId() {
      return mockState.userId;
    },
    get username() {
      return mockState.username;
    },
  },
  media: {
    upload: vi.fn(),
  },
  realtime: {
    send: vi.fn(async () => undefined),
  },
  reddit: {
    submitCustomPost: vi.fn(),
    submitComment: vi.fn(),
    getCurrentUsername: vi.fn(async () => mockState.username),
    getSnoovatarUrl: vi.fn(async () => undefined),
    getCurrentUser: vi.fn(async () => undefined),
    getNewPosts: getNewPostsMock,
    getPostsByUser: getPostsByUserMock,
    getCommentsByUser: getCommentsByUserMock,
    getPostData: vi.fn(async () => undefined),
  },
  redis: {
    get: vi.fn(async (k: string) => kvStore.get(k) ?? null),
    set: vi.fn(async (k: string, v: string) => {
      kvStore.set(k, String(v));
      return 'OK';
    }),
    del: delMock,
    incrBy: vi.fn(async (k: string, delta: number) => {
      const next = Number(kvStore.get(k) ?? '0') + delta;
      kvStore.set(k, String(next));
      return next;
    }),
    hGet: vi.fn(async (k: string, f: string) => hashStore.get(k)?.[f] ?? undefined),
    hSet: vi.fn(async (k: string, obj: Record<string, string>) => {
      const cur = hashStore.get(k) ?? {};
      hashStore.set(k, { ...cur, ...obj });
      return Object.keys(obj).length;
    }),
    hGetAll: vi.fn(async (k: string) => hashStore.get(k) ?? {}),
    expire: vi.fn(async () => 1),
    zAdd: vi.fn(async (k: string, ...entries: Array<{ member: string; score: number }>) => {
      const m = zsetStore.get(k) ?? new Map<string, number>();
      for (const e of entries) {
        m.set(e.member, e.score);
      }
      zsetStore.set(k, m);
      return entries.length;
    }),
    zRange: vi.fn(
      async (
        k: string,
        start: number,
        stop: number,
        opts?: { by?: string; reverse?: boolean }
      ) => {
        const m = zsetStore.get(k);
        if (!m) return [];
        const sorted = Array.from(m.entries()).sort((a, b) =>
          opts?.reverse ? b[1] - a[1] : a[1] - b[1]
        );
        const end = stop < 0 ? sorted.length : stop + 1;
        return sorted.slice(start, end).map(([member, score]) => ({ member, score }));
      }
    ),
    zRem: vi.fn(async (k: string, members: string[]) => {
      const m = zsetStore.get(k);
      if (!m) return 0;
      let removed = 0;
      for (const mem of members) {
        if (m.delete(mem)) removed++;
      }
      return removed;
    }),
    zScore: vi.fn(async () => undefined),
    zCard: vi.fn(async () => 0),
    zRevRank: vi.fn(async () => undefined),
  },
}));

describe('My Challenges legacy backfill & /custom/my endpoint (v0.0.19)', () => {
  beforeEach(() => {
    kvStore.clear();
    hashStore.clear();
    zsetStore.clear();
    delMock.mockClear();
    getNewPostsMock.mockClear();
    getPostsByUserMock.mockClear();
    mockState.userId = 't2_host';
    mockState.username = 'uzkay2525';
    mockState.subredditPosts = [];
    mockState.userPosts = [];
    mockState.userComments = [];
  });

  it('backfills pre-v0.0.18 active and finished challenges into custom:made and custom:joined once without deleting data', async () => {
    const { backfillLegacyCustomChallenges, getMyChallenges } = await import(
      '../src/server/core/customChallengeStore'
    );
    const { REDIS_KEYS } = await import('../src/server/core/redisStore');

    const nowMs = Date.UTC(2026, 11, 1, 16, 0, 0);

    // Seed TWO legacy pre-v0.0.18 challenge records directly in Redis
    // (no joinCode, no custom:made:*, no custom:joined:*, no custom:all)
    const legacyActive = {
      id: 'cc_legacy_active',
      postId: 't3_oldactive1',
      postUrl: 'https://www.reddit.com/r/atoz_1v1_dev/comments/oldactive1',
      dayKey: '2026-12-01',
      hostUserId: 't2_host',
      hostUsername: 'uzkay2525',
      hostSnoovatarUrl: null,
      hostCountryCode: 'IN',
      mode: 'ghost',
      ruleId: 'classic',
      canonicalRuleId: 'custom:classic',
      explainerClipId: 'explain_custom_classic',
      ruleLabel: 'Classic A→Z',
      ruleDescription: 'Type A to Z.',
      sequence: 'ABCDEFGHIJKLMNOPQRSTUVWXYZ'.split(''),
      limitMs: 30000,
      clickOnly: false,
      suddenDeath: false,
      blackoutImmediate: false,
      mirrored: false,
      playerLimit: 10,
      durationMs: 24 * 3600_000,
      approveJoiners: false,
      createdAt: nowMs - 3600_000,
      expiresAt: nowMs + 20 * 3600_000,
      status: 'open',
      hostTimeMs: 8800,
      hostGhost: null,
      hostLastActiveAt: nowMs - 3600_000,
      participants: {
        t2_host: {
          userId: 't2_host',
          username: 'uzkay2525',
          snoovatarUrl: null,
          countryCode: 'IN',
          status: 'approved',
          requestedAt: nowMs - 3600_000,
        },
        t2_friend: {
          userId: 't2_friend',
          username: 'FastFriend',
          snoovatarUrl: null,
          countryCode: 'US',
          status: 'approved',
          requestedAt: nowMs - 1800_000,
        },
      },
      entries: [
        {
          userId: 't2_host',
          username: 'uzkay2525',
          snoovatarUrl: null,
          countryCode: 'IN',
          bestTimeMs: 8800,
          completed: true,
          beatHost: false,
          accuracyPct: 100,
          updatedAt: nowMs - 3500_000,
        },
        {
          userId: 't2_friend',
          username: 'FastFriend',
          snoovatarUrl: null,
          countryCode: 'US',
          bestTimeMs: 8400,
          completed: true,
          beatHost: true,
          accuracyPct: 99,
          updatedAt: nowMs - 1200_000,
        },
      ],
    };

    const legacyFinished = {
      ...legacyActive,
      id: 'cc_legacy_finished',
      postId: null,
      postUrl: null,
      ruleId: 'reverse',
      ruleLabel: 'Reverse Z→A',
      createdAt: nowMs - 48 * 3600_000,
      expiresAt: nowMs - 24 * 3600_000, // already expired
      status: 'open',
    };

    kvStore.set(REDIS_KEYS.customChallenge(legacyActive.id), JSON.stringify(legacyActive));
    kvStore.set(REDIS_KEYS.customChallenge(legacyFinished.id), JSON.stringify(legacyFinished));
    // Old Redis post mapping for legacyActive
    kvStore.set(REDIS_KEYS.postCustomChallenge('t3_oldactive1'), legacyActive.id);

    // Subreddit posts discover legacyActive via Redis mapping and legacyFinished via postData
    mockState.subredditPosts = [
      { id: 't3_oldactive1', subredditName: 'atoz_1v1_dev' },
      {
        id: 't3_oldfin2',
        subredditName: 'atoz_1v1_dev',
        getPostData: async () => ({ customChallengeId: legacyFinished.id }),
      },
    ];

    // Confirm user sorted sets start completely empty before backfill
    expect(zsetStore.get(REDIS_KEYS.userChallengesMade('t2_host'))).toBeUndefined();
    expect(zsetStore.get(REDIS_KEYS.userChallengesJoined('t2_friend'))).toBeUndefined();

    // Calling getMyChallenges triggers the one-time backfill automatically
    const hostResult = await getMyChallenges('t2_host', nowMs, {
      subredditName: 'atoz_1v1_dev',
      username: 'uzkay2525',
    });

    expect(hostResult.active).toHaveLength(1);
    expect(hostResult.active[0]?.challengeId).toBe('cc_legacy_active');
    expect(hostResult.active[0]?.leaderUsername).toBe('FastFriend');

    expect(hostResult.finished).toHaveLength(1);
    expect(hostResult.finished[0]?.challengeId).toBe('cc_legacy_finished');
    expect(hostResult.finished[0]?.postId).toBe('t3_oldfin2');
    expect(hostResult.finished[0]?.postUrl).toBe(
      'https://www.reddit.com/r/atoz_1v1_dev/comments/oldfin2/'
    );

    // Friend who joined before v0.0.18 also has both challenges rebuilt in custom:joined
    const friendResult = await getMyChallenges('t2_friend', nowMs, {
      subredditName: 'atoz_1v1_dev',
      username: 'FastFriend',
    });
    expect(friendResult.joined).toHaveLength(1);
    expect(friendResult.joined[0]?.challengeId).toBe('cc_legacy_active');
    expect(friendResult.joined[0]?.myTimeMs).toBe(8400);
    expect(friendResult.joined[0]?.myRank).toBe(1);
    expect(friendResult.finished).toHaveLength(1);
    expect(friendResult.finished[0]?.challengeId).toBe('cc_legacy_finished');

    // Never deleted any Redis data
    expect(delMock).not.toHaveBeenCalled();

    // Existing challenge records remain intact in Redis
    expect(kvStore.has(REDIS_KEYS.customChallenge('cc_legacy_active'))).toBe(true);
    expect(kvStore.has(REDIS_KEYS.customChallenge('cc_legacy_finished'))).toBe(true);

    // Second backfill call for the same user is an idempotent no-op
    const secondRun = await backfillLegacyCustomChallenges({
      subredditName: 'atoz_1v1_dev',
      userId: 't2_host',
      username: 'uzkay2525',
      nowMs,
    });
    expect(secondRun.alreadyRan).toBe(true);
  });

  it('serves GET /custom/my with 401 when logged out, empty arrays when none exist, and backfilled items when present', async () => {
    const { v14Routes } = await import('../src/server/routes/v14Routes');
    const { REDIS_KEYS } = await import('../src/server/core/redisStore');

    // 1. Logged out -> 401
    mockState.userId = undefined;
    mockState.username = undefined;
    const unauthRes = await v14Routes.request('/custom/my');
    expect(unauthRes.status).toBe(401);

    // 2. Logged in with zero challenges -> 200 with empty active/joined/finished arrays
    mockState.userId = 't2_empty_user';
    mockState.username = 'FreshPlayer';
    const emptyRes = await v14Routes.request('/custom/my');
    expect(emptyRes.status).toBe(200);
    const emptyJson = (await emptyRes.json()) as {
      active: unknown[];
      joined: unknown[];
      finished: unknown[];
    };
    expect(emptyJson).toEqual({ active: [], joined: [], finished: [] });

    // 3. Logged in user with an existing legacy challenge discovered from user posts -> returned in /custom/my
    const nowMs = Date.now();
    const userLegacy = {
      id: 'cc_from_user_post',
      postId: 't3_userpost9',
      postUrl: 'https://www.reddit.com/r/atoz_1v1_dev/comments/userpost9/',
      dayKey: '2026-12-01',
      hostUserId: 't2_host',
      hostUsername: 'uzkay2525',
      hostSnoovatarUrl: null,
      hostCountryCode: 'IN',
      mode: 'ghost',
      ruleId: 'classic',
      canonicalRuleId: 'custom:classic',
      explainerClipId: 'explain_custom_classic',
      ruleLabel: 'Classic A→Z',
      ruleDescription: 'Type A to Z.',
      sequence: 'ABCDEFGHIJKLMNOPQRSTUVWXYZ'.split(''),
      limitMs: 30000,
      clickOnly: false,
      suddenDeath: false,
      blackoutImmediate: false,
      mirrored: false,
      playerLimit: 5,
      durationMs: 24 * 3600_000,
      approveJoiners: false,
      createdAt: nowMs - 1000,
      expiresAt: nowMs + 10 * 3600_000,
      status: 'open',
      hostTimeMs: 9100,
      hostGhost: null,
      hostLastActiveAt: nowMs - 1000,
      participants: {
        t2_host: {
          userId: 't2_host',
          username: 'uzkay2525',
          snoovatarUrl: null,
          countryCode: 'IN',
          status: 'approved',
          requestedAt: nowMs - 1000,
        },
      },
      entries: [
        {
          userId: 't2_host',
          username: 'uzkay2525',
          snoovatarUrl: null,
          countryCode: 'IN',
          bestTimeMs: 9100,
          completed: true,
          beatHost: false,
          accuracyPct: 100,
          updatedAt: nowMs - 1000,
        },
      ],
    };

    kvStore.set(REDIS_KEYS.customChallenge(userLegacy.id), JSON.stringify(userLegacy));
    kvStore.set(REDIS_KEYS.postCustomChallenge('t3_userpost9'), userLegacy.id);

    mockState.userId = 't2_host';
    mockState.username = 'uzkay2525';
    mockState.userPosts = [{ id: 't3_userpost9', subredditName: 'atoz_1v1_dev' }];

    const populatedRes = await v14Routes.request('/custom/my');
    expect(populatedRes.status).toBe(200);
    const populatedJson = (await populatedRes.json()) as {
      active: Array<{ challengeId: string }>;
      joined: unknown[];
      finished: unknown[];
    };
    expect(populatedJson.active).toHaveLength(1);
    expect(populatedJson.active[0]?.challengeId).toBe('cc_from_user_post');
  });

  it('reconstructs expired pre-v0.0.18 challenge posts into Finished and recovers cc_* links from comments without deleting data', async () => {
    const { getMyChallenges } = await import('../src/server/core/customChallengeStore');
    const { REDIS_KEYS } = await import('../src/server/core/redisStore');

    const nowMs = Date.UTC(2026, 11, 1, 18, 0, 0);

    // 1. Old Reddit challenge post whose custom:challenge:* Redis key already expired under v0.0.14-v0.0.17 short TTL
    mockState.subredditPosts = [
      {
        id: 't3_exp999',
        title: 'u/uzkay2525 challenges you: Reverse Z→A',
        authorId: 't2_host',
        authorName: 'uzkay2525',
        subredditName: 'atoz_1v1_dev',
        createdAt: new Date(nowMs - 72 * 3600_000),
      },
    ];

    // 2. Link-only challenge still in Redis whose ID was pasted in a user comment (and stored with bare hostUserId 'host' instead of 't2_host')
    const commentChallenge = {
      id: 'cc_comment_found_1',
      postId: null,
      postUrl: null,
      dayKey: '2026-12-01',
      hostUserId: 'host', // bare userId without t2_ prefix
      hostUsername: 'uzkay2525',
      hostSnoovatarUrl: null,
      hostCountryCode: 'IN',
      mode: 'ghost',
      ruleId: 'skip',
      canonicalRuleId: 'custom:skip',
      explainerClipId: 'explain_custom_skip',
      ruleLabel: 'Skip 1',
      ruleDescription: 'Every other letter.',
      sequence: 'ACEGIKMOQSUWY'.split(''),
      limitMs: 25000,
      clickOnly: false,
      suddenDeath: false,
      blackoutImmediate: false,
      mirrored: false,
      playerLimit: 10,
      durationMs: 24 * 3600_000,
      approveJoiners: false,
      createdAt: nowMs - 1800_000,
      expiresAt: nowMs + 22 * 3600_000,
      status: 'open',
      hostTimeMs: 6400,
      hostGhost: null,
      hostLastActiveAt: nowMs - 1800_000,
      participants: {
        host: {
          userId: 'host',
          username: 'uzkay2525',
          snoovatarUrl: null,
          countryCode: 'IN',
          status: 'approved',
          requestedAt: nowMs - 1800_000,
        },
      },
      entries: [],
    };
    kvStore.set(REDIS_KEYS.customChallenge(commentChallenge.id), JSON.stringify(commentChallenge));
    mockState.userComments = [
      { body: 'Try my run! challenge=cc_comment_found_1' },
    ];

    const res = await getMyChallenges('t2_host', nowMs, {
      subredditName: 'atoz_1v1_dev',
      username: 'uzkay2525',
    });

    // Active recovers the comment-linked challenge even with bare userId format
    expect(res.active).toHaveLength(1);
    expect(res.active[0]?.challengeId).toBe('cc_comment_found_1');
    expect(res.active[0]?.ruleLabel).toBe('Skip 1');

    // Finished recovers the expired pre-v0.0.18 Reddit challenge post
    expect(res.finished).toHaveLength(1);
    expect(res.finished[0]?.postId).toBe('t3_exp999');
    expect(res.finished[0]?.postUrl).toBe('https://www.reddit.com/r/atoz_1v1_dev/comments/exp999/');
    expect(res.finished[0]?.ruleLabel).toBe('Z–A');

    // Zero deletions
    expect(delMock).not.toHaveBeenCalled();
  });
});
