import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const kvStore = new Map<string, string>();
const hashStore = new Map<string, Record<string, string>>();

type MockPost = {
  id: string;
  authorName: string;
  sticky: ReturnType<typeof vi.fn>;
  unsticky: ReturnType<typeof vi.fn>;
};

const postsById = new Map<string, MockPost>();
let nextSubmitPost: MockPost | null = null;
let currentMockUser: { id: string; username: string; isMod: boolean } | null = {
  id: 't2_mod',
  username: 'sub_mod',
  isMod: true,
};

function createMockPost(
  id: string,
  overrides?: {
    stickyImpl?: (pos?: 1 | 2 | 3 | 4) => Promise<void>;
    unstickyImpl?: () => Promise<void>;
  }
): MockPost {
  const post: MockPost = {
    id,
    authorName: 'atoz-1v1',
    sticky: vi.fn(overrides?.stickyImpl ?? (async () => {})),
    unsticky: vi.fn(overrides?.unstickyImpl ?? (async () => {})),
  };
  postsById.set(id, post);
  return post;
}

const getPostByIdMock = vi.fn(async (id: string) => {
  const found = postsById.get(id);
  if (!found) {
    throw new Error(`Post not found: ${id}`);
  }
  return found;
});

const submitCommentMock = vi.fn(async () => ({
  id: 't1_pinned_results',
  distinguish: vi.fn(async () => {}),
}));

const submitCustomPostMock = vi.fn(async () => {
  if (nextSubmitPost) {
    const p = nextSubmitPost;
    nextSubmitPost = null;
    return p;
  }
  return createMockPost('t3_auto1');
});

vi.mock('@devvit/web/server', () => ({
  context: {
    subredditName: 'atoz_1v1_dev',
    postId: 't3_ctx',
    get userId() {
      return currentMockUser?.id;
    },
    get username() {
      return currentMockUser?.username;
    },
  },
  reddit: {
    submitCustomPost: submitCustomPostMock,
    getPostById: getPostByIdMock,
    getComments: vi.fn(() => ({
      all: vi.fn(async () => []),
    })),
    submitComment: submitCommentMock,
    getCurrentUser: vi.fn(async () => {
      if (!currentMockUser) return null;
      return {
        id: currentMockUser.id,
        username: currentMockUser.username,
        getModPermissionsForSubreddit: async () => (currentMockUser?.isMod ? ['all'] : []),
      };
    }),
  },
  redis: {
    get: vi.fn(async (key: string) => kvStore.get(key)),
    set: vi.fn(async (key: string, val: string) => {
      kvStore.set(key, val);
      return 'OK';
    }),
    del: vi.fn(async (...keys: string[]) => {
      for (const k of keys) {
        kvStore.delete(k);
        hashStore.delete(k);
      }
      return keys.length;
    }),
    expire: vi.fn(async () => 1),
    incrBy: vi.fn(async (key: string, delta: number) => {
      const cur = Number.parseInt(kvStore.get(key) ?? '0', 10) || 0;
      const next = cur + delta;
      kvStore.set(key, String(next));
      return next;
    }),
    hGetAll: vi.fn(async (key: string) => hashStore.get(key) ?? {}),
    hSet: vi.fn(async (key: string, fields: Record<string, string>) => {
      hashStore.set(key, { ...(hashStore.get(key) ?? {}), ...fields });
      return Object.keys(fields).length;
    }),
  },
}));

describe('Auto-pin daily post (sticky slot 1, app-only unpin, retry, mod menu)', () => {
  beforeEach(() => {
    kvStore.clear();
    hashStore.clear();
    postsById.clear();
    nextSubmitPost = null;
    currentMockUser = { id: 't2_mod', username: 'sub_mod', isMod: true };
    getPostByIdMock.mockClear();
    submitCustomPostMock.mockClear();
    vi.restoreAllMocks();
  });

  it('pins a newly created daily post immediately in sticky slot 1 and records its ID in Redis', async () => {
    const { ensureTodaysDailyPost, getAppPinnedDailyPostIds } = await import(
      '../src/server/core/post'
    );

    const day1Post = createMockPost('t3_day1post');
    nextSubmitPost = day1Post;

    const result = await ensureTodaysDailyPost({
      dayKey: '2026-12-03',
      subredditName: 'atoz_1v1_dev',
      pinRetryDelayMs: 0,
    });

    expect(result.created).toBe(true);
    expect(result.postId).toBe('t3_day1post');
    expect(result.pinned).toBe(true);
    expect(day1Post.sticky).toHaveBeenCalledTimes(1);
    expect(day1Post.sticky).toHaveBeenCalledWith(1);
    expect(await getAppPinnedDailyPostIds()).toEqual(['t3_day1post']);
  });

  it('unpins yesterday’s app-pinned daily post and pins today’s new post in slot 1', async () => {
    const { ensureTodaysDailyPost, getAppPinnedDailyPostIds } = await import(
      '../src/server/core/post'
    );

    // Day 1 created and pinned by the app
    const day1Post = createMockPost('t3_day1app');
    nextSubmitPost = day1Post;
    await ensureTodaysDailyPost({
      dayKey: '2026-12-03',
      subredditName: 'atoz_1v1_dev',
      pinRetryDelayMs: 0,
    });
    expect(await getAppPinnedDailyPostIds()).toEqual(['t3_day1app']);

    // Day 2 creates a new daily post -> must unpin Day 1 and pin Day 2 in slot 1
    const day2Post = createMockPost('t3_day2app');
    nextSubmitPost = day2Post;
    const res2 = await ensureTodaysDailyPost({
      dayKey: '2026-12-04',
      subredditName: 'atoz_1v1_dev',
      pinRetryDelayMs: 0,
    });

    expect(res2.created).toBe(true);
    expect(res2.pinned).toBe(true);
    expect(day1Post.unsticky).toHaveBeenCalledTimes(1);
    expect(day2Post.sticky).toHaveBeenCalledTimes(1);
    expect(day2Post.sticky).toHaveBeenCalledWith(1);
    expect(await getAppPinnedDailyPostIds()).toEqual(['t3_day2app']);
  });

  it('never unpins mod-pinned posts (such as a hub post in slot 2) or untracked posts', async () => {
    const { ensureTodaysDailyPost, getAppPinnedDailyPostIds } = await import(
      '../src/server/core/post'
    );
    const { REDIS_KEYS } = await import('../src/server/core/redisStore');

    // A hub post pinned by hand by a mod in slot 2, plus an older daily post NOT pinned by the app
    const modHubPost = createMockPost('t3_modhub2');
    const modPinnedDaily = createMockPost('t3_moddaily');
    kvStore.set(REDIS_KEYS.dailyPost('2026-12-03'), modPinnedDaily.id);

    // Only t3_appprev is in appPinnedDailyPosts
    const appPrevPost = createMockPost('t3_appprev');
    kvStore.set(REDIS_KEYS.appPinnedDailyPosts, JSON.stringify([appPrevPost.id]));

    const todayPost = createMockPost('t3_day4new');
    nextSubmitPost = todayPost;
    const res = await ensureTodaysDailyPost({
      dayKey: '2026-12-04',
      subredditName: 'atoz_1v1_dev',
      pinRetryDelayMs: 0,
    });

    expect(res.pinned).toBe(true);
    expect(appPrevPost.unsticky).toHaveBeenCalledTimes(1);
    expect(modHubPost.unsticky).not.toHaveBeenCalled();
    expect(modPinnedDaily.unsticky).not.toHaveBeenCalled();
    expect(getPostByIdMock).not.toHaveBeenCalledWith('t3_modhub2');
    expect(getPostByIdMock).not.toHaveBeenCalledWith('t3_moddaily');
    expect(todayPost.sticky).toHaveBeenCalledWith(1);
    expect(await getAppPinnedDailyPostIds()).toEqual(['t3_day4new']);
  });

  it('retries once and succeeds when pinning fails transiently on the first attempt', async () => {
    const { ensureTodaysDailyPost, getAppPinnedDailyPostIds } = await import(
      '../src/server/core/post'
    );
    const warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => {});

    let calls = 0;
    const flakyPost = createMockPost('t3_flaky1', {
      stickyImpl: async () => {
        calls++;
        if (calls === 1) {
          throw new Error('429 Too Many Requests');
        }
      },
    });
    nextSubmitPost = flakyPost;

    const res = await ensureTodaysDailyPost({
      dayKey: '2026-12-05',
      subredditName: 'atoz_1v1_dev',
      pinRetryDelayMs: 0,
    });

    expect(res.created).toBe(true);
    expect(res.pinned).toBe(true);
    expect(flakyPost.sticky).toHaveBeenCalledTimes(2);
    expect(flakyPost.sticky).toHaveBeenNthCalledWith(1, 1);
    expect(flakyPost.sticky).toHaveBeenNthCalledWith(2, 1);
    expect(warnSpy).toHaveBeenCalled();
    expect(await getAppPinnedDailyPostIds()).toEqual(['t3_flaky1']);
  });

  it('logs and never crashes the daily post job when pinning or unpinning fails permanently', async () => {
    const { ensureTodaysDailyPost, getAppPinnedDailyPostIds } = await import(
      '../src/server/core/post'
    );
    const { REDIS_KEYS } = await import('../src/server/core/redisStore');
    const warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const errSpy = vi.spyOn(console, 'error').mockImplementation(() => {});

    // Previous app-pinned post fails to unsticky (e.g., deleted or permissions error)
    const brokenOld = createMockPost('t3_oldbroken', {
      unstickyImpl: async () => {
        throw new Error('403 Forbidden: missing modposts permission');
      },
    });
    kvStore.set(REDIS_KEYS.appPinnedDailyPosts, JSON.stringify([brokenOld.id]));

    // New daily post fails to sticky on BOTH attempts
    const unpinnable = createMockPost('t3_noperm1', {
      stickyImpl: async () => {
        throw new Error('403 Forbidden: missing modposts permission');
      },
    });
    nextSubmitPost = unpinnable;

    // Must NOT throw or crash the daily post job!
    const res = await ensureTodaysDailyPost({
      dayKey: '2026-12-06',
      subredditName: 'atoz_1v1_dev',
      pinRetryDelayMs: 0,
    });

    expect(res.created).toBe(true);
    expect(res.postId).toBe('t3_noperm1');
    expect(res.pinned).toBe(false);
    expect(brokenOld.unsticky).toHaveBeenCalledTimes(1);
    expect(unpinnable.sticky).toHaveBeenCalledTimes(2);
    expect(warnSpy).toHaveBeenCalled();
    expect(errSpy).toHaveBeenCalled();
    // Unpinned new post is NOT recorded as pinned; failed-to-unpin old post stays tracked for manual retry
    expect(await getAppPinnedDailyPostIds()).toEqual(['t3_oldbroken']);
  });

  it('exposes mod-only menu item "AtoZ: pin today\'s post" to manually retry pinning today\'s post', async () => {
    const devvitJson = JSON.parse(
      readFileSync(resolve(__dirname, '..', 'devvit.json'), 'utf8')
    ) as {
      menu: { items: Array<{ label: string; endpoint: string; forUserType: string }> };
    };
    const pinItem = devvitJson.menu.items.find((i) => i.label === "AtoZ: pin today's post");
    expect(pinItem).toBeDefined();
    expect(pinItem?.forUserType).toBe('moderator');
    expect(pinItem?.endpoint).toBe('/internal/menu/pin-today');

    const { menu } = await import('../src/server/routes/menu');
    const { getAppPinnedDailyPostIds } = await import('../src/server/core/post');
    const { REDIS_KEYS } = await import('../src/server/core/redisStore');
    const { getUtcDayKey } = await import('../src/shared/calendar');

    const todayKey = getUtcDayKey();
    const oldPinned = createMockPost('t3_oldday');
    const todayPost = createMockPost('t3_todaymanual');
    kvStore.set(REDIS_KEYS.appPinnedDailyPosts, JSON.stringify([oldPinned.id]));
    kvStore.set(REDIS_KEYS.dailyPost(todayKey), todayPost.id);

    // Non-moderator is rejected with 403
    currentMockUser = { id: 't2_regular', username: 'regular_u', isMod: false };
    const forbiddenRes = await menu.request('/pin-today', { method: 'POST' });
    expect(forbiddenRes.status).toBe(403);
    expect(todayPost.sticky).not.toHaveBeenCalled();

    // Moderator triggers manual retry -> unpins old app post and pins today's post in slot 1
    currentMockUser = { id: 't2_mod', username: 'sub_mod', isMod: true };
    const okRes = await menu.request('/pin-today', { method: 'POST' });
    expect(okRes.status).toBe(200);
    const body = (await okRes.json()) as {
      showToast?: { appearance?: string; text?: string };
      navigateTo?: string;
    };
    expect(body.showToast?.appearance).toBe('success');
    expect(body.navigateTo).toBe('https://reddit.com/r/atoz_1v1_dev/comments/todaymanual');
    expect(oldPinned.unsticky).toHaveBeenCalledTimes(1);
    expect(todayPost.sticky).toHaveBeenCalledWith(1);
    expect(await getAppPinnedDailyPostIds()).toEqual(['t3_todaymanual']);
  });

  it('still creates the daily post when pinning, cup sync, results comment, and flair cleanup all throw', async () => {
    const { runDailyPostJob } = await import('../src/server/core/dailyPostJob');
    const redditHelpers = await import('../src/server/core/redditHelpers');
    const warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const errSpy = vi.spyOn(console, 'error').mockImplementation(() => {});

    // 1. Pin throws on every attempt
    const doomedPinPost = createMockPost('t3_resilient1', {
      stickyImpl: async () => {
        throw new Error('pin explosion');
      },
    });
    nextSubmitPost = doomedPinPost;

    // 2. Results comment throws
    submitCommentMock.mockRejectedValueOnce(new Error('results comment explosion'));

    // 3. Flair cleanup throws
    vi.spyOn(redditHelpers, 'clearChampionsFlairForDay').mockRejectedValueOnce(
      new Error('flair cleanup explosion')
    );

    // 4. Cup sync & decay both throw
    const failingCupSync = vi.fn(async () => {
      throw new Error('cup sync explosion');
    });
    const failingDecay = vi.fn(async () => {
      throw new Error('decay explosion');
    });

    const jobResult = await runDailyPostJob({
      dayKey: '2026-12-07',
      subredditName: 'atoz_1v1_dev',
      pinRetryDelayMs: 0,
      deps: {
        syncCup: failingCupSync,
        applyDecay: failingDecay,
      },
    });

    // Post MUST still be created and returned cleanly despite every secondary step throwing!
    expect(jobResult.post.created).toBe(true);
    expect(jobResult.post.postId).toBe('t3_resilient1');
    expect(jobResult.post.pinned).toBe(false);
    expect(jobResult.yesterdayCupOk).toBe(false);
    expect(jobResult.todayCupOk).toBe(false);
    expect(jobResult.decayOk).toBe(false);
    expect(failingCupSync).toHaveBeenCalledTimes(2);
    expect(failingDecay).toHaveBeenCalledTimes(1);
    expect(warnSpy).toHaveBeenCalled();
    expect(errSpy).toHaveBeenCalled();

    // Backup scheduler task at 00:15 UTC exists and does not collide with the moderator menu route
    const devvitJson = JSON.parse(
      readFileSync(resolve(__dirname, '..', 'devvit.json'), 'utf8')
    ) as {
      scheduler: { tasks: Record<string, { endpoint: string; cron: string }> };
      menu: { items: Array<{ label: string; endpoint: string }> };
    };
    expect(devvitJson.scheduler.tasks['daily-post']).toEqual({
      endpoint: '/internal/daily-post',
      cron: '0 0 * * *',
    });
    expect(devvitJson.scheduler.tasks['daily-post-backup']).toEqual({
      endpoint: '/internal/daily-post',
      cron: '15 0 * * *',
    });
    const createMenu = devvitJson.menu.items.find((i) => i.label === "AtoZ: create today's post");
    expect(createMenu?.endpoint).toBe('/internal/menu/create-today');
  });
});
